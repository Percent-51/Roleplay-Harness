import { createServer, request as httpRequest } from 'node:http';
import { randomBytes } from 'node:crypto';
import { realpath, stat } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const fail = (code, message) => Object.assign(new Error(message), { code });
const opaque = () => randomBytes(32).toString('base64url');
const sessionCookie = 'rph02_gateway_session';
const hopHeaders = new Set(['connection', 'proxy-connection', 'keep-alive', 'transfer-encoding', 'te', 'trailer', 'upgrade', 'proxy-authorization', 'proxy-authenticate']);
function cleanHeaders(headers, upgrade = false) {
  const named = new Set(String(headers.connection ?? '').toLowerCase().split(',').map(value => value.trim()));
  return Object.fromEntries(Object.entries(headers).filter(([key]) => !hopHeaders.has(key) && !named.has(key) ||
    upgrade && ['connection', 'upgrade'].includes(key)));
}
function cookieMap(header = '') {
  return String(header).split(';').map(part => part.trim()).filter(Boolean).map(part => {
    const split = part.indexOf('='); return [part.slice(0, split), part.slice(split + 1)];
  });
}
function ancestorOrigin(value) {
  const origin = new URL(value);
  if (origin.protocol !== 'https:' || origin.origin !== value) throw fail('GATEWAY_CONFIG', 'frame ancestor 必须是精确可信 HTTPS origin');
  return origin.origin;
}

/** Browser requests stay in the authenticated mount; external destinations are left to upstream policy. */
export function installGatewayBrowser(window, prefix) {
  const map = input => {
    const url = new window.URL(input, window.location.href);
    if (url.host === window.location.host && url.pathname !== prefix && !url.pathname.startsWith(prefix + '/'))
      url.pathname = prefix + url.pathname;
    return url.href;
  };
  const fetch = window.fetch.bind(window);
  window.fetch = (input, init) => fetch(input instanceof window.Request ? new window.Request(map(input.url), input) : map(input), init);
  const open = window.XMLHttpRequest.prototype.open;
  window.XMLHttpRequest.prototype.open = function (method, url, ...args) { return open.call(this, method, map(url), ...args); };
  const WebSocket = window.WebSocket;
  window.WebSocket = class extends WebSocket { constructor(url, protocols) { super(map(url), ...(protocols === undefined ? [] : [protocols])); } };
  const set = window.Element.prototype.setAttribute;
  window.Element.prototype.setAttribute = function (name, value) {
    return set.call(this, name, /^(src|href|action)$/i.test(name) && value && !String(value).startsWith('#') ? map(value) : value);
  };
  for (const [type, property] of [[window.HTMLImageElement, 'src'], [window.HTMLScriptElement, 'src'],
    [window.HTMLLinkElement, 'href'], [window.HTMLMediaElement, 'src'], [window.HTMLIFrameElement, 'src']]) {
    const descriptor = Object.getOwnPropertyDescriptor(type.prototype, property);
    if (descriptor?.set) Object.defineProperty(type.prototype, property, { ...descriptor, set(value) { descriptor.set.call(this, map(value)); } });
  }
}

/** Owns only its loopback server and connections, never the upstream service lifecycle. */
export function createUnifiedSameOriginGateway({ routes, port = 0, ticketTtlMs = 60_000, sessionTtlMs = 8 * 60 * 60_000,
  drainTimeoutMs = 5_000, frameAncestors = [], mount } = {}) {
  if (!Array.isArray(routes) || !routes.length || !Number.isInteger(port) || port < 0 || port > 65535 ||
    [ticketTtlMs, sessionTtlMs, drainTimeoutMs].some(value => !Number.isSafeInteger(value) || value <= 0))
    throw fail('GATEWAY_CONFIG', '须提供挂载与有效端口、票据和排空期限');
  if (mount && (typeof mount.origin !== 'string' || typeof mount.authenticate !== 'function' || !mount.server))
    throw fail('GATEWAY_CONFIG', '挂载须使用真实宿主与原认证边界');
  if (mount && !/^http:\/\/127\.0\.0\.1:\d+$/.test(mount.origin)) throw fail('GATEWAY_CONFIG', '挂载宿主须为精确loopback origin');
  const ancestors = mount ? [mount.origin, 'dsh-app://app', ...frameAncestors.map(ancestorOrigin)] : frameAncestors.map(ancestorOrigin), catalogue = new Map();
  const registerRoute = input => {
    if (!input || !/^[a-z][a-z0-9-]{0,47}$/.test(input.id) || catalogue.has(input.id) ||
      input.prefix !== (mount ? `/gw/${input.id}` : input.id === 'app' ? '/app' : `/rt/${input.id}`)) throw fail('GATEWAY_CONFIG', '挂载 ID 与前缀无效或重复');
    const target = new URL(input.target);
    if (target.protocol !== 'http:' || target.hostname !== '127.0.0.1' || !target.port || target.username || target.password ||
      target.pathname !== '/' || target.search || target.hash) throw fail('GATEWAY_CONFIG', '上游须为无凭据的精确 loopback HTTP origin');
    catalogue.set(input.id, Object.freeze({ id: input.id, prefix: input.prefix, target: target.origin }));
  };
  for (const input of routes) registerRoute(input);
  const tickets = new Map(), sessions = new Map(), sockets = new Set(), wsPairs = new Set(), pending = new Set(), upstreams = new Set();
  let origin = mount?.origin, listening, closing = false, shutdown;
  const securityHeaders = (upstream = {}) => {
    const headers = cleanHeaders(upstream);
    delete headers['access-control-allow-origin']; delete headers['access-control-allow-credentials'];
    delete headers['content-security-policy-report-only'];
    const prior = String(headers['content-security-policy'] ?? '').split(';').map(x => x.trim())
      .filter(x => x && !/^(frame-ancestors|base-uri|object-src)(?:\s|$)/i.test(x));
    headers['content-security-policy'] = [...prior, `frame-ancestors 'self'${ancestors.length ? ' ' + ancestors.join(' ') : ''}`, "base-uri 'self'", "object-src 'none'"].join('; ');
    if (ancestors.length) delete headers['x-frame-options']; else headers['x-frame-options'] = 'SAMEORIGIN';
    headers['x-content-type-options'] = 'nosniff'; headers['referrer-policy'] = 'same-origin';
    return headers;
  };
  const respond = (res, status, code, headers = {}) => {
    res.writeHead(status, { ...securityHeaders(), 'content-type': 'application/json', 'cache-control': 'no-store', ...headers });
    res.end(JSON.stringify({ ok: status < 400, ...(code ? { code } : {}) }));
  };
  const rejectSocket = (socket, status) => {
    socket.end(`HTTP/1.1 ${status} Rejected\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  };
  const verifyOrigin = req => {
    if (closing) throw fail('503', '网关关闭中');
    if (!origin || req.headers.host !== new URL(origin).host) throw fail('403', 'Host 不属于网关');
    if (req.headers.origin !== undefined && req.headers.origin !== origin ||
      ['cross-site', 'same-site'].includes(req.headers['sec-fetch-site'])) throw fail('403', '请求不同源');
  };
  const routeFor = req => {
    // Do not let encoded separators, dot segments or backslashes change mount ownership after normalization.
    if (!req.url?.startsWith('/') || req.url.startsWith('//')) throw fail('400', '无效请求路径');
    const path = req.url.split('?')[0]; let decoded;
    try { decoded = decodeURIComponent(path); } catch { throw fail('400', '无效路径编码'); }
    if (/[\\\0]/.test(decoded) || /%[0-9a-f]{2}/i.test(decoded) || /%2f|%5c/i.test(path) ||
      decoded.split('/').some(x => x === '.' || x === '..')) throw fail('400', '路由路径须使用规范字面前缀');
    const route = [...catalogue.values()].find(row => path === row.prefix || path.startsWith(row.prefix + '/'));
    if (!route) throw fail('404', '挂载未开放');
    return route;
  };
  const authenticate = req => {
    if (mount) {
      if (mount.authenticate(req) !== true) throw fail('401', '宿主认证失效');
      return { token: null, routes: [...catalogue.keys()] };
    }
    const values = cookieMap(req.headers.cookie).filter(([key]) => key === sessionCookie);
    if (values.length !== 1) throw fail('401', '须认证');
    const session = sessions.get(values[0][1]);
    if (!session || session.expires <= Date.now()) { sessions.delete(values[0][1]); throw fail('401', '会话失效'); }
    return { ...session, token: values[0][1] };
  };
  const admit = req => {
    verifyOrigin(req); const route = routeFor(req), session = authenticate(req);
    if (!session.routes.includes(route.id)) throw fail('403', '会话未获该挂载授权');
    return { route, session };
  };
  const requestOptions = (req, route, upgrade = false) => {
    const headers = cleanHeaders(req.headers, upgrade);
    for (const key of Object.keys(headers)) if (key === 'x-gateway-ticket' || key.startsWith('x-forwarded-') || key === 'forwarded') delete headers[key];
    const cookies = mount ? [] : cookieMap(headers.cookie).filter(([key]) => key !== sessionCookie).map(([key, value]) => `${key}=${value}`);
    if (cookies.length) headers.cookie = cookies.join('; '); else delete headers.cookie;
    const target = new URL(route.target); headers.host = target.host;
    if (mount) { headers['accept-encoding'] = 'identity'; headers['sec-fetch-site'] = 'same-origin'; }
    if (headers.origin !== undefined) headers.origin = route.target;
    if (headers.referer !== undefined) {
      try { const ref = new URL(headers.referer); headers.referer = ref.origin === origin && ref.pathname.startsWith(route.prefix + '/')
        ? route.target + ref.pathname.slice(route.prefix.length) + ref.search : route.target + '/'; }
      catch { delete headers.referer; }
    }
    const suffix = req.url.slice(route.prefix.length);
    return { hostname: target.hostname, port: target.port, path: suffix.startsWith('/') ? suffix : '/' + suffix, method: req.method, headers };
  };
  const responseHeaders = (upstream, route, path) => {
    const headers = securityHeaders(upstream);
    if (headers['set-cookie']) {
      if (mount) delete headers['set-cookie'];
      else {
      const rows = Array.isArray(headers['set-cookie']) ? headers['set-cookie'] : [headers['set-cookie']];
      headers['set-cookie'] = rows.flatMap(row => {
        const parts = row.split(';').map(x => x.trim()), name = parts[0].split('=')[0];
        if (name === sessionCookie || name.startsWith('__Host-')) return [];
        const oldPath = parts.find(x => /^path=/i.test(x))?.slice(5) ?? '/';
        const safePath = oldPath.startsWith('/') && !/[;\\\r\n]/.test(oldPath) && !oldPath.split('/').some(x => x === '..' || x === '.') ? oldPath : '/';
        return [[parts[0], ...parts.slice(1).filter(x => !/^(domain|path)=/i.test(x)), `Path=${route.prefix}${safePath}`].join('; ')];
      });
      }
    }
    if (headers.location) {
      const location = new URL(headers.location, route.target + path);
      if (location.origin !== route.target) throw fail('GATEWAY_REDIRECT', '上游重定向离开当前挂载');
      headers.location = route.prefix + location.pathname + location.search + location.hash;
    }
    return headers;
  };
  const transform = (text, type, route, path) => {
    text = text.replaceAll(route.target, origin + route.prefix);
    // Stock ticket bootstraps must recognize the outer mount too, not prepend their own prefix twice.
    text = text.replace(/(["'])\/(__(?:rph|managed)\/[^"']*)\1/g, (_, quote, path) => `${quote}${route.prefix}/${path}${quote}`);
    if (/text\/html/.test(type)) {
      text = text.replace(/\b(src|href|action)=(['"])\/(?!\/|gw\/)([^'"]*)\2/gi,
        (_, name, quote, path) => `${name}=${quote}${route.prefix}/${path}${quote}`);
      const bootstrap = `<script src="${route.prefix}/__gateway-bootstrap.js"></script>`;
      text = /<head\b/i.test(text) ? text.replace(/<head([^>]*)>/i, `<head$1>${bootstrap}`)
        : bootstrap + text;
    }
    if (/javascript/.test(type)) text = text.replace(/((?:\bfrom\s*|\bimport\s*\(?\s*)['"])\/(?!\/|gw\/)/g, `$1${route.prefix}/`);
    if (route.id === 'st' && ['/__managed/bootstrap.js', '/__managed/bridge.js'].includes(path.split('?')[0])) {
      // Its native mutation classifier sees native paths, while originalFetch still uses the outer gateway mapper.
      for (const name of ['url', 'target']) text = text.replace(new RegExp(`(const ${name} = new URL\\([^;]+;)`, 'g'),
        `$1\nif (${name}.pathname.startsWith(${JSON.stringify(route.prefix + '/')})) ${name}.pathname = ${name}.pathname.slice(${route.prefix.length});`);
    }
    if (/text\/css/.test(type)) text = text.replace(/(url\(\s*['"]?)\/(?!\/|gw\/)/gi, `$1${route.prefix}/`);
    return text;
  };
  const track = request => { upstreams.add(request); request.on('close', () => upstreams.delete(request)); return request; };
  const handle = (req, res) => {
    try {
      verifyOrigin(req);
      if (!mount && req.url === '/auth/redeem') {
        if (req.method !== 'POST') { respond(res, 405, 'GATEWAY_METHOD'); return; }
        const ticket = req.headers['x-gateway-ticket'], row = tickets.get(ticket);
        if (!row || row.expires <= Date.now()) { tickets.delete(ticket); respond(res, 401, 'GATEWAY_TICKET'); return; }
        tickets.delete(ticket); const token = opaque(); sessions.set(token, { subject: row.subject, routes: row.routes, expires: Date.now() + sessionTtlMs });
        req.resume(); respond(res, 200, undefined, { 'set-cookie': `${sessionCookie}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${Math.floor(sessionTtlMs / 1000)}` }); return;
      }
      const { route } = admit(req);
      if (mount && req.url === route.prefix + '/__gateway-bootstrap.js' && req.method === 'GET') {
        res.writeHead(200, { ...securityHeaders(), 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' });
        res.end(`(${installGatewayBrowser.toString()})(window,${JSON.stringify(route.prefix)});`); return;
      }
      let finish; const completion = new Promise(resolveDone => { finish = resolveDone; }); pending.add(completion);
      let done = false;
      const complete = () => { if (done) return; done = true; pending.delete(completion); finish(); };
      const options = requestOptions(req, route);
      const proxy = track(httpRequest(options, upstream => {
        let headers;
        try { headers = responseHeaders(upstream.headers, route, options.path); }
        catch { upstream.destroy(); respond(res, 502, 'GATEWAY_REDIRECT'); return; }
        upstream.on('error', () => res.destroy());
        const type = String(headers['content-type'] ?? '');
        if (mount && /text\/html|javascript|text\/css/.test(type) && !headers['content-encoding']) {
          const chunks = []; let size = 0;
          upstream.on('data', chunk => { size += chunk.length; if (size > 16 * 1024 * 1024) { upstream.destroy(); res.destroy(); } else chunks.push(chunk); });
          upstream.on('end', () => {
            const body = Buffer.from(transform(Buffer.concat(chunks).toString('utf8'), type, route, options.path));
            delete headers.etag; delete headers['content-md5']; headers['content-length'] = body.length;
            res.writeHead(upstream.statusCode, headers); res.end(body);
          });
        } else { res.writeHead(upstream.statusCode, headers); upstream.pipe(res); }
      }));
      res.on('finish', complete); res.on('close', () => { proxy.destroy(); complete(); });
      req.on('aborted', () => proxy.destroy());
      proxy.on('error', () => { if (!res.headersSent) respond(res, 502, 'GATEWAY_UPSTREAM'); else res.destroy(); });
      req.pipe(proxy);
    } catch (error) { respond(res, Number(error.code) || 400, 'GATEWAY_REJECTED'); }
  };
  const server = mount?.server ?? createServer(handle);
  if (!mount) server.on('connection', socket => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)); });
  const upgrade = (req, socket, head) => {
    if (mount && !req.url?.startsWith('/gw/')) return;
    let route, session;
    try { ({ route, session } = admit(req)); if (req.headers.upgrade?.toLowerCase() !== 'websocket') throw fail('400', '升级类型未开放'); }
    catch (error) { rejectSocket(socket, Number(error.code) || 400); return; }
    const proxy = track(httpRequest(requestOptions(req, route, true)));
    socket.once('close', () => proxy.destroy());
    proxy.on('upgrade', (upstream, peer, upstreamHead) => {
      if (closing || socket.destroyed || !mount && !sessions.has(session.token)) { peer.destroy(); socket.destroy(); return; }
      let headers; try { headers = responseHeaders(upstream.headers, route, requestOptions(req, route, true).path); } catch { peer.destroy(); rejectSocket(socket, 502); return; }
      headers.connection = 'Upgrade'; headers.upgrade = 'websocket';
      const row = { socket, peer, token: session.token }; wsPairs.add(row);
      const end = () => { wsPairs.delete(row); socket.destroy(); peer.destroy(); };
      socket.on('error', end); peer.on('error', end); socket.on('close', end); peer.on('close', end);
      socket.write(`HTTP/1.1 101 Switching Protocols\r\n${Object.entries(headers).flatMap(([key, value]) =>
        (Array.isArray(value) ? value : [value]).map(item => `${key}: ${item}\r\n`)).join('')}\r\n`);
      if (upstreamHead.length) socket.write(upstreamHead); if (head.length) peer.write(head);
      socket.pipe(peer); peer.pipe(socket);
    });
    proxy.on('response', upstream => { upstream.resume(); rejectSocket(socket, upstream.statusCode); });
    proxy.on('error', () => { if (!socket.destroyed) rejectSocket(socket, 502); }); proxy.end();
  };
  server.on('upgrade', upgrade);
  return Object.freeze({
    handle,
    registerRoute(input) {
      if (closing) throw fail('GATEWAY_CLOSED', '网关已关闭');
      registerRoute(input);
    },
    unregisterRoute(id) { catalogue.delete(id); },
    get origin() { return origin; },
    listen() {
      if (closing) return Promise.reject(fail('GATEWAY_CLOSED', '网关已关闭'));
      if (listening) return listening;
      if (mount) return Promise.resolve(origin);
      listening = new Promise((yes, no) => {
        const error = err => { server.off('listening', ready); listening = undefined; no(err); };
        const ready = () => { server.off('error', error); origin = `http://127.0.0.1:${server.address().port}`; yes(origin); };
        server.once('error', error); server.once('listening', ready); server.listen(port, '127.0.0.1');
      }); return listening;
    },
    issueTicket({ subject, routes: permitted } = {}) {
      if (closing || typeof subject !== 'string' || !subject || !Array.isArray(permitted) || !permitted.length ||
        permitted.some(id => !catalogue.has(id))) throw fail('GATEWAY_TICKET', '须绑定可信主体与已注册挂载');
      for (const [key, row] of tickets) if (row.expires <= Date.now()) tickets.delete(key);
      const ticket = opaque(); tickets.set(ticket, { subject, routes: [...new Set(permitted)], expires: Date.now() + ticketTtlMs }); return ticket;
    },
    revokeSubject(subject) {
      for (const [key, row] of tickets) if (row.subject === subject) tickets.delete(key);
      for (const [key, row] of sessions) if (row.subject === subject) {
        sessions.delete(key); for (const pair of wsPairs) if (pair.token === key) { pair.socket.destroy(); pair.peer.destroy(); }
      }
    },
    diagnostics: () => ({ sockets: sockets.size, webSockets: wsPairs.size, pendingHttp: pending.size, upstreamRequests: upstreams.size, closing }),
    close() {
      if (shutdown) return shutdown; closing = true; tickets.clear(); sessions.clear();
      shutdown = (async () => {
        if (listening) await listening.catch(() => {});
        server.off('upgrade', upgrade);
        const closed = !mount && server.listening ? new Promise((yes, no) => server.close(error => error ? no(error) : yes())) : Promise.resolve();
        const ownedSockets = [...sockets, ...[...wsPairs].map(row => row.peer)];
        const ends = ownedSockets.map(socket => socket.destroyed ? Promise.resolve() : new Promise(yes => socket.once('close', yes)));
        for (const pair of wsPairs) { pair.socket.destroy(); pair.peer.destroy(); }
        if (mount) for (const request of upstreams) request.destroy();
        const timer = setTimeout(() => { for (const request of upstreams) request.destroy(); for (const socket of sockets) socket.destroy(); }, drainTimeoutMs);
        try { await Promise.all([...pending]); if (!mount) server.closeIdleConnections(); await closed; await Promise.all(ends); }
        finally { clearTimeout(timer); }
      })(); return shutdown;
    },
  });
}

const runFile = promisify(execFile);
/** Resolve only packaged standard Node; no Electron/PATH fallback. Probe is side-effect-free. */
export async function resolveBundledNode({ bundleRoot, candidates, platform = process.platform, probe } = {}) {
  if (typeof bundleRoot !== 'string' || !isAbsolute(bundleRoot)) throw fail('BUNDLED_NODE_CONFIG', 'bundleRoot 须为绝对路径');
  const root = await realpath(bundleRoot);
  const paths = candidates ?? (platform === 'win32' ? ['runtime/node/node.exe', 'node/node.exe'] : ['runtime/node/bin/node', 'node/bin/node']);
  if (!Array.isArray(paths) || !paths.length) throw fail('BUNDLED_NODE_CONFIG', '须指定随包 Node 相对路径');
  for (const entry of paths) {
    if (typeof entry !== 'string' || isAbsolute(entry)) throw fail('BUNDLED_NODE_CONFIG', '候选须在包根内');
    let executable;
    try { executable = await realpath(resolve(root, entry)); }
    catch (error) { if (error.code === 'ENOENT') continue; throw error; }
    const within = relative(root, executable);
    if (within === '..' || within.startsWith('..' + sep) || isAbsolute(within)) throw fail('BUNDLED_NODE_CONFIG', '随包 Node 不得通过链接越出包根');
    if (!(await stat(executable)).isFile() || /electron|\.asar(?:$|[\/\\])/i.test(within)) continue;
    const source = "const c=require('node:crypto'); console.log(JSON.stringify({node:process.versions.node,electron:process.versions.electron??null,openssl:process.versions.openssl,shake256:c.getHashes().includes('shake256')&&c.createHash('shake256',{outputLength:32}).update('probe').digest().length===32}));";
    const metadata = probe ? await probe(executable) : JSON.parse((await runFile(executable, ['-e', source], { windowsHide: true, timeout: 10_000,
      maxBuffer: 8192, env: { ...process.env, NODE_OPTIONS: '', NODE_PATH: '' } })).stdout);
    if (metadata?.node && !metadata.electron && metadata.openssl && metadata.shake256 === true)
      return Object.freeze({ executable, nodeVersion: metadata.node, opensslVersion: metadata.openssl, kind: 'bundled-standard-node' });
  }
  throw fail('BUNDLED_NODE_UNAVAILABLE', '包内无合格标准 Node；不会使用 Electron 或 PATH');
}

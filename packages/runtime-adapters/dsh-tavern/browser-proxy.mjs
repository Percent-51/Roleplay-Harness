import http from 'node:http';

const PREFIX = '/__rph/';
const error = (code, message) => Object.assign(new Error(message), { code });

// DSH's /plugins/?? batch route is an opaque query, not form parameters.
// Remove browser-supplied launch tokens without reserializing other bytes.
function removeBrowserToken(url) {
  if (!url.searchParams.has('token')) return;
  const search = url.search.slice(1).split('&').filter(part => !new URLSearchParams(part).has('token')).join('&');
  url.search = search ? '?' + search : '';
}

// All same-origin browser traffic retains the ticket in its URL path, including
// module imports and WebSocket upgrades; no third-party browser cookie is needed.
export function installDshProxyBrowser(window, prefix) {
  const map = input => {
    const url = new window.URL(input, window.location.href);
    if (url.host === window.location.host && !url.pathname.startsWith(prefix)) url.pathname = prefix.slice(0, -1) + url.pathname;
    return url.href;
  };
  const fetch = window.fetch.bind(window);
  window.fetch = (input, init) => fetch(input instanceof window.Request ? new window.Request(map(input.url), input) : map(input), init);
  const open = window.XMLHttpRequest.prototype.open;
  window.XMLHttpRequest.prototype.open = function (method, url, ...args) { return open.call(this, method, map(url), ...args); };
  const WebSocket = window.WebSocket;
  window.WebSocket = class extends WebSocket {
    constructor(url, protocols) { super(map(url), ...(protocols === undefined ? [] : [protocols])); }
  };
  const set = window.Element.prototype.setAttribute;
  window.Element.prototype.setAttribute = function (name, value) {
    return set.call(this, name, /^(src|href|action)$/i.test(name) && value && !String(value).startsWith('#') ? map(value) : value);
  };
  for (const [type, property] of [[window.HTMLImageElement, 'src'], [window.HTMLScriptElement, 'src'],
    [window.HTMLLinkElement, 'href'], [window.HTMLMediaElement, 'src'], [window.HTMLIFrameElement, 'src']]) {
    const descriptor = Object.getOwnPropertyDescriptor(type.prototype, property);
    if (descriptor?.set) Object.defineProperty(type.prototype, property, { ...descriptor,
      set(value) { descriptor.set.call(this, map(value)); } });
  }
}

/** One managed listener, independent signed upstream session per issued ticket. */
export function createDshBrowserProxy({ getUpstreamUrl, desktopParentOrigin, request = fetch }) {
  if (desktopParentOrigin !== 'dsh-app://app') throw new TypeError('Invalid managed DSH desktop parent origin');
  const sessions = new Map();
  const retired = new Set();
  let server, origin, starting;
  const collect = (session, response) => {
    for (const cookie of response.headers.getSetCookie?.() ?? []) {
      const [pair, ...attributes] = cookie.split(';'), at = pair.indexOf('=');
      if (at < 1) continue;
      const name = pair.slice(0, at), value = pair.slice(at + 1);
      if (attributes.some(value => /^\s*max-age=0\s*$/i.test(value))) session.cookies.delete(name);
      else session.cookies.set(name, value);
    }
  };
  const cookies = session => [...session.cookies].map(([key, value]) => `${key}=${value}`).join('; ');
  const current = session => !session.revoked && sessions.get(session.ticket) === session && getUpstreamUrl() === session.entry;
  async function authenticate(session) {
    let url = new URL(session.entry);
    for (let redirects = 0; redirects <= 4; redirects++) {
      if (!current(session)) throw error('DSHT_PROXY_REVOKED', 'DSH browser ticket was revoked');
      const response = await request(url, { redirect: 'manual', headers: { Cookie: cookies(session) }, signal: AbortSignal.timeout(10000) });
      await response.body?.cancel();
      if (!current(session)) throw error('DSHT_PROXY_REVOKED', 'DSH browser ticket was revoked');
      collect(session, response);
      if (response.status >= 300 && response.status < 400) {
        const next = new URL(response.headers.get('location'), url);
        if (next.origin !== session.upstream) throw error('DSHT_AUTH_REDIRECT', 'DSH authentication changed origin');
        url = next; continue;
      }
      if (!response.ok) throw error('DSHT_AUTH', `DSH authentication HTTP ${response.status}`);
      return;
    }
    throw error('DSHT_AUTH_REDIRECT', 'DSH authentication did not finish');
  }
  function route(req) {
    if (req.headers.host !== new URL(origin).host) return null;
    if (req.headers.origin && req.headers.origin !== origin && req.headers.origin !== desktopParentOrigin) return null;
    const url = new URL(req.url, origin), match = /^\/__rph\/([\da-f-]{36})\/(.*)$/i.exec(url.pathname);
    const session = match && sessions.get(match[1]);
    if (!session || !current(session)) return null;
    url.pathname = '/' + match[2]; removeBrowserToken(url);
    return { session, url, prefix: `${PREFIX}${session.ticket}/` };
  }
  function headers(req, session) {
    const value = { ...req.headers, host: new URL(session.upstream).host, cookie: cookies(session), 'accept-encoding': 'identity', 'sec-fetch-site': 'same-origin' };
    if (value.origin) value.origin = session.upstream;
    delete value.referer;
    return value;
  }
  function responseHeaders(raw, prefix, session) {
    const value = { ...raw };
    delete value['set-cookie']; delete value['x-frame-options'];
    const csp = String(value['content-security-policy'] ?? '').replace(/(?:^|;)\s*frame-ancestors[^;]*/gi, '');
    value['content-security-policy'] = `${csp}${csp ? '; ' : ''}frame-ancestors 'self' ${desktopParentOrigin}`;
    value['referrer-policy'] = 'no-referrer';
    if (value.location) {
      const target = new URL(value.location, session.upstream);
      if (target.origin !== session.upstream) throw error('DSHT_AUTH_REDIRECT', 'DSH browser redirect changed origin');
      removeBrowserToken(target);
      value.location = prefix.slice(0, -1) + target.pathname + target.search + target.hash;
    }
    return value;
  }
  function transform(text, type, prefix) {
    if (type.includes('text/html')) {
      text = text.replace(/<base\b[^>]*>/gi, '').replace(/\b(src|href|action)=(['"])\/(?!\/)([^'"]*)\2/gi,
        (_, name, quote, path) => `${name}=${quote}${prefix}${path}${quote}`);
      const bootstrap = `<base href="${prefix}"><script src="${prefix}__rph-bootstrap.js"></script>`;
      // Official work surfaces omit <head>; bootstrap must precede their modules too.
      return /<head\b/i.test(text) ? text.replace(/<head([^>]*)>/i, `<head$1>${bootstrap}`)
        : text.replace(/<html([^>]*)>/i, `<html$1><head>${bootstrap}</head>`);
    }
    if (/javascript/.test(type)) return text.replace(/((?:\bfrom\s*|\bimport\s*\(?\s*)['"])\/(?!\/)/g, `$1${prefix}`);
    if (/text\/css/.test(type)) return text.replace(/(url\(\s*['"]?)\/(?!\/)/gi, `$1${prefix}`);
    return text;
  }
  async function handle(req, res) {
    const routed = route(req);
    if (!routed) { res.writeHead(401).end('DSHT_PROXY_TICKET_REQUIRED'); return; }
    const { session, url, prefix } = routed;
    try {
      await session.ready;
      if (!current(session)) { res.writeHead(401).end('DSHT_PROXY_TICKET_REVOKED'); return; }
      if (url.pathname === '/__rph-bootstrap.js' && req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(`(${installDshProxyBrowser.toString()})(window,${JSON.stringify(prefix)});`); return;
      }
      let finish;
      const done = new Promise(resolve => { finish = resolve; });
      let nativeResponse;
      const complete = () => { session.pending.delete(done); finish(); };
      const cancel = () => { nativeResponse?.destroy(); upstream.destroy(); res.destroy(); };
      const upstream = http.request(session.upstream + url.pathname + url.search, { method: req.method, headers: headers(req, session) }, native => {
        nativeResponse = native;
        if (!current(session)) { cancel(); return; }
        const received = new Headers();
        for (const cookie of native.headers['set-cookie'] ?? []) received.append('set-cookie', cookie);
        if (current(session)) collect(session, { headers: received });
        let output;
        try { output = responseHeaders(native.headers, prefix, session); }
        catch { native.resume(); res.writeHead(502).end('DSHT_PROXY_REDIRECT'); native.once('end', complete); return; }
        const type = String(output['content-type'] ?? '');
        native.once('end', complete); native.once('error', complete); native.once('aborted', complete);
        native.once('error', () => res.destroy()); native.once('aborted', () => res.destroy());
        if (/text\/html|javascript|text\/css/.test(type)) {
          const chunks = []; native.on('data', chunk => chunks.push(chunk));
          native.once('end', () => {
            if (!current(session) || res.destroyed) return;
            delete output['content-length']; delete output.etag;
            res.writeHead(native.statusCode, output).end(transform(Buffer.concat(chunks).toString('utf8'), type, prefix));
          });
        } else { res.writeHead(native.statusCode, output); native.pipe(res); }
      });
      session.pending.set(done, cancel);
      upstream.once('close', complete);
      req.once('aborted', cancel);
      res.once('close', () => { if (!res.writableFinished) cancel(); });
      upstream.once('error', () => { complete(); if (!res.headersSent) res.writeHead(502); res.end('DSHT_PROXY_UPSTREAM'); });
      req.pipe(upstream);
    } catch { if (!res.headersSent) res.writeHead(502); res.end('DSHT_PROXY_AUTH'); }
  }
  async function upgrade(req, socket, head) {
    const routed = route(req);
    if (!routed) { socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n'); return; }
    const { session, url, prefix } = routed;
    try {
      await session.ready;
      if (!current(session)) { socket.destroy(); return; }
      const upstream = http.request(session.upstream + url.pathname + url.search, { headers: headers(req, session) });
      upstream.once('upgrade', (response, nativeSocket, nativeHead) => {
        if (!current(session)) { nativeSocket.destroy(); socket.destroy(); return; }
        const output = responseHeaders(response.headers, prefix, session);
        socket.write('HTTP/1.1 101 Switching Protocols\r\n' + Object.entries(output).map(([key, value]) => `${key}: ${value}\r\n`).join('') + '\r\n');
        session.sockets.add(socket); session.sockets.add(nativeSocket);
        const close = () => { session.sockets.delete(socket); session.sockets.delete(nativeSocket); socket.destroy(); nativeSocket.destroy(); };
        socket.once('close', close); nativeSocket.once('close', close);
        socket.on('error', close); nativeSocket.on('error', close);
        if (nativeHead.length) socket.write(nativeHead); if (head.length) nativeSocket.write(head);
        socket.pipe(nativeSocket); nativeSocket.pipe(socket);
      });
      upstream.once('response', response => { response.resume(); socket.end(`HTTP/1.1 ${response.statusCode} Rejected\r\nConnection: close\r\n\r\n`); });
      upstream.once('error', () => socket.destroy()); upstream.end();
    } catch { socket.destroy(); }
  }
  async function start() {
    if (starting) return starting;
    server = http.createServer(handle); server.on('upgrade', upgrade);
    starting = new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', () => {
      origin = `http://127.0.0.1:${server.address().port}`; resolve();
    }); });
    return starting;
  }
  function revoke(ticket) {
    if (typeof ticket === 'string') retired.add(ticket);
    const session = sessions.get(ticket);
    if (!session) return Promise.resolve();
    sessions.delete(ticket); session.revoked = true; session.cookies.clear();
    for (const socket of session.sockets) socket.destroy(); session.sockets.clear();
    // /plugins/events stays open for the page lifetime; retirement must close
    // owned HTTP streams rather than wait for their upstream to end naturally.
    const pending = [...session.pending];
    for (const [, cancel] of pending) cancel();
    return Promise.allSettled(pending.map(([done]) => done)).then(() => undefined);
  }
  return {
    async issue(ticket) {
      if (typeof ticket !== 'string' || !/^[\da-f-]{36}$/i.test(ticket)) throw error('DSHT_NATIVE_REPLY', 'Invalid native browser ticket');
      if (retired.has(ticket)) throw error('DSHT_PROXY_REVOKED', 'DSH browser ticket was revoked');
      await start();
      if (retired.has(ticket)) throw error('DSHT_PROXY_REVOKED', 'DSH browser ticket was revoked');
      let session = sessions.get(ticket);
      if (!session) {
        const entry = getUpstreamUrl(), upstream = new URL(entry);
        if (upstream.protocol !== 'http:' || upstream.hostname !== '127.0.0.1') throw error('DSHT_START_URL', 'DSH proxy requires its owned loopback upstream');
        session = { ticket, entry, upstream: upstream.origin, cookies: new Map(), pending: new Map(), sockets: new Set(), revoked: false };
        sessions.set(ticket, session);
        session.ready = authenticate(session).catch(failure => { revoke(ticket); throw failure; });
      }
      await session.ready;
      if (!current(session)) throw error('DSHT_PROXY_REVOKED', 'DSH browser ticket was revoked');
      return `${origin}${PREFIX}${ticket}/#harness-view=${ticket}`;
    },
    revoke,
    async close() {
      await Promise.all([...sessions.keys()].map(revoke));
      if (server) await new Promise(resolve => server.close(resolve));
      server = undefined; starting = undefined; origin = undefined;
      retired.clear();
    },
    get sessionCount() { return sessions.size; },
  };
}

import * as nativeFs from 'node:fs/promises';
import { createServer as createHttpServer } from 'node:http';
import { isAbsolute, join } from 'node:path';

const FORMAT = 'desktop-author-storage-origin@1';
const PROTECTED = [4680, 59410, 64720];
const fail = (code, message) => Object.assign(new Error(message), { code });
const closed = () => fail('DESKTOP_AUTHOR_LISTENER_CLOSED', '作者来源正在关闭或已关闭');
const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const prefixPattern = new RegExp(`^/author/${uuid}/$`, 'i');
const routePattern = new RegExp(`^(/author/${uuid}/)`, 'i');
function originPort(value, saved = false) {
  let url;
  try { url = new URL(value); } catch { /* Explicit configuration error below. */ }
  if (typeof value !== 'string' || !url || url.origin !== value || url.protocol !== 'http:'
    || !(saved ? ['127.0.0.1'] : ['127.0.0.1', 'localhost', '[::1]']).includes(url.hostname)
    || !url.port || url.username || url.password) throw fail('DESKTOP_AUTHOR_LISTENER_CONFIG', '需要完整HTTP loopback origin');
  return Number(url.port);
}
function identity(value, label) {
  if (!value || Object.getPrototypeOf(value) !== Object.prototype || !Object.keys(value).length
    || Object.values(value).some(part => typeof part !== 'string' || !part)) {
    throw fail('DESKTOP_AUTHOR_LISTENER_CONFIG', `${label}需要非空string身份记录`);
  }
  return Object.freeze({ ...value });
}
const scopeKey = scope => JSON.stringify(Object.keys(scope).sort().map(key => [key, scope[key]]));
function pathname(value, origin) {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//') || /[\\?#]/u.test(value)) return null;
  try { const url = new URL(value, origin); return url.origin === origin && url.pathname === value ? value : null; }
  catch { return null; }
}
function listen(server, port) {
  return new Promise((resolve, reject) => {
    const done = () => { server.removeListener('error', onError); server.removeListener('listening', onListening); };
    const onError = error => { done(); reject(error); };
    const onListening = () => { done(); resolve(); };
    server.once('error', onError); server.once('listening', onListening);
    try { server.listen({ host: '127.0.0.1', port }); } catch (error) { onError(error); }
  });
}
function closeServer(server) {
  return new Promise((resolve, reject) => {
    try { server.close(error => error ? reject(error) : resolve()); } catch (error) { reject(error); }
  });
}
async function drained(operations) {
  const results = await Promise.allSettled([...operations]);
  const errors = results.filter(row => row.status === 'rejected').map(row => row.reason);
  if (errors.length === 1) throw errors[0];
  if (errors.length) throw new AggregateError(errors, '作者来源在途请求失败');
}

/** Stable per-installation origin; business admission and real guest destruction stay with their owners. */
export async function startDesktopAuthorStorageListener({ controlRoot, forbiddenOrigins = [], protectedPorts = [] } = {},
  { fileSystem: fs = nativeFs, createServer = createHttpServer, probe = server => server.address() } = {}) {
  if (typeof controlRoot !== 'string' || !isAbsolute(controlRoot) || !Array.isArray(forbiddenOrigins)
    || !Array.isArray(protectedPorts) || protectedPorts.some(port => !Number.isInteger(port) || port < 1 || port > 65535)
    || typeof createServer !== 'function' || typeof probe !== 'function') throw fail('DESKTOP_AUTHOR_LISTENER_CONFIG', '作者稳定listener配置无效');
  const forbidden = new Set([...PROTECTED, ...protectedPorts, ...forbiddenOrigins.map(value => originPort(value))]);
  await fs.mkdir(controlRoot, { recursive: true, mode: 0o700 });
  const root = await fs.realpath(controlRoot), recordFile = join(root, 'author-storage-origin.json');
  let saved;
  try {
    const stat = await fs.lstat(recordFile);
    if (!stat.isFile() || stat.isSymbolicLink()) throw fail('DESKTOP_AUTHOR_LISTENER_CONFIG', 'origin记录不是普通文件');
    saved = JSON.parse(await fs.readFile(recordFile, 'utf8'));
    if (saved?.format !== FORMAT || Object.keys(saved).some(key => !['format', 'origin'].includes(key))) throw fail('DESKTOP_AUTHOR_LISTENER_CONFIG', 'origin记录身份无效');
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
  const savedPort = saved ? originPort(saved.origin, true) : 0;
  if (forbidden.has(savedPort)) throw fail('DESKTOP_AUTHOR_LISTENER_CONFIG', '原origin端口属于保护或禁止范围');
  const scopes = new Map(), routes = new Map(), aliases = new Map();
  let stopping = false, closePromise, origin, host;
  const respond = (response, status, body) => {
    response.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    response.end(body);
  };
  const dispatch = (request, response) => {
    if (stopping) { respond(response, 503, '作者来源正在关闭'); return; }
    if (request.headers?.host !== host) { respond(response, 403, '不允许的作者来源主机头'); return; }
    const path = pathname(request.url, origin);
    if (!path) { respond(response, 404, '未获准的作者路由'); return; }
    const alias = request.method === 'GET' ? aliases.get(path) : null;
    if (alias && [...alias.owners].some(owner => !owner.closing)) {
      response.writeHead(200, { 'Content-Type': alias.type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      response.end(Buffer.from(alias.body)); return;
    }
    const record = routes.get(routePattern.exec(path)?.[1]);
    if (!record) { respond(response, 404, '未获准的作者路由'); return; }
    if (record.closing) { respond(response, 503, '作者文档正在关闭'); return; }
    // Admit synchronously, before handler execution; close sees every accepted Promise.
    const operation = Promise.resolve().then(() => record.handler(request, response));
    record.operations.add(operation);
    operation.then(() => record.operations.delete(operation), error => {
      record.operations.delete(operation); response.destroy(error);
    });
  };
  const server = createServer(dispatch);
  let bound = false;
  try {
    await listen(server, savedPort); bound = true;
    const address = await probe(server);
    if (!address || address.address !== '127.0.0.1' || !Number.isInteger(address.port) || address.port < 1 || address.port > 65535
      || forbidden.has(address.port) || saved && address.port !== savedPort) throw fail('DESKTOP_AUTHOR_LISTENER_CONFIG', 'bind结果与稳定origin不符');
    origin = `http://127.0.0.1:${address.port}`; host = `127.0.0.1:${address.port}`;
    if (!saved) {
      const file = await fs.open(recordFile, 'wx', 0o600);
      let failure;
      try { await file.writeFile(JSON.stringify({ format: FORMAT, origin }) + '\n', 'utf8'); await file.sync(); }
      catch (error) { failure = error; throw error; }
      finally { try { await file.close(); } catch (error) { if (failure) failure.recordCloseError = error; else throw error; } }
    }
  } catch (error) {
    stopping = true;
    if (bound) { try { await closeServer(server); } catch (secondary) { error.serverCloseError = secondary; } }
    server.removeListener('request', dispatch);
    throw error;
  }

  function allocate({ scope, document } = {}) {
    if (stopping) throw closed();
    const managedRealm = Object.freeze({ scope: identity(scope, 'scope'), document: identity(document, 'document') });
    const key = scopeKey(managedRealm.scope);
    if (scopes.has(key)) throw fail('DESKTOP_AUTHOR_SCOPE_ACTIVE', '同scope仍有active作者文档');
    const record = { managedRealm, closing: false, handler: null, prefix: null, aliases: new Map(), operations: new Set(), closePromise: null };
    scopes.set(key, record);
    const allocation = Object.freeze({ origin, managedRealm,
      mount(handler, { prefix, aliases: inputAliases = new Map() } = {}) {
        if (stopping || record.closing) throw closed();
        if (typeof handler !== 'function' || typeof prefix !== 'string' || !prefixPattern.test(prefix) || !(inputAliases instanceof Map)) {
          throw fail('DESKTOP_AUTHOR_LISTENER_MOUNT', 'mount需要准确handler、/author/UUID/与aliases Map');
        }
        const nextAliases = new Map();
        for (const [path, value] of inputAliases) {
          if (pathname(path, origin) !== path || !value || typeof value.type !== 'string' || !value.type || /[\r\n]/u.test(value.type)
            || !(typeof value.body === 'string' || value.body instanceof Uint8Array)) throw fail('DESKTOP_AUTHOR_LISTENER_MOUNT', 'alias需要准确pathname、媒体类型和固定字节');
          const body = Buffer.from(value.body), prior = aliases.get(path);
          if (path.startsWith(prefix) || [...routes.keys()].some(route => path.startsWith(route))
            || prior && (prior.type !== value.type || !prior.body.equals(body))) throw fail('DESKTOP_AUTHOR_ALIAS_CONFLICT', '固定alias或prefix冲突：' + path);
          nextAliases.set(path, { type: value.type, body });
        }
        if (record.handler) {
          if (record.handler !== handler || record.prefix !== prefix || record.aliases.size !== nextAliases.size
            || [...nextAliases].some(([path, value]) => !record.aliases.has(path) || record.aliases.get(path).type !== value.type
              || !record.aliases.get(path).body.equals(value.body))) throw fail('DESKTOP_AUTHOR_LISTENER_MOUNT', '当前allocation已挂载另一份路由');
          return;
        }
        if (routes.has(prefix) || [...aliases.keys()].some(path => path.startsWith(prefix))) throw fail('DESKTOP_AUTHOR_ALIAS_CONFLICT', '作者prefix已被占用');
        // All checks complete before committing any route or shared alias.
        record.handler = handler; record.prefix = prefix; record.aliases = nextAliases;
        routes.set(prefix, record);
        for (const [path, value] of nextAliases) {
          const prior = aliases.get(path);
          if (prior) prior.owners.add(record); else aliases.set(path, { ...value, owners: new Set([record]) });
        }
      },
      close() {
        if (record.closePromise) return record.closePromise;
        record.closing = true;
        record.closePromise = (async () => {
          await drained(record.operations);
          if (record.prefix) routes.delete(record.prefix);
          for (const path of record.aliases.keys()) { const alias = aliases.get(path); alias.owners.delete(record); if (!alias.owners.size) aliases.delete(path); }
          if (scopes.get(key) === record) scopes.delete(key);
        })();
        return record.closePromise;
      },
    });
    record.allocation = allocation;
    return allocation;
  }
  function close() {
    if (closePromise) return closePromise;
    stopping = true;
    closePromise = (async () => {
      const results = await Promise.allSettled([...scopes.values()].map(record => record.allocation.close()));
      const errors = results.filter(row => row.status === 'rejected').map(row => row.reason);
      try { await closeServer(server); } catch (error) { errors.push(error); }
      if (!errors.length) server.removeListener('request', dispatch);
      if (errors.length === 1) throw errors[0];
      if (errors.length) throw new AggregateError(errors, '关闭作者listener失败');
    })();
    return closePromise;
  }
  return Object.freeze({ origin, allocate, close });
}

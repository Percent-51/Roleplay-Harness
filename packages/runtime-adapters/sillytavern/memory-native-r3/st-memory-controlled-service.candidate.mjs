import http from 'node:http';
import { gunzipSync } from 'node:zlib';

const route = '/api/backends/chat-completions/generate';
const fail = (code, message) => Object.assign(new Error(message), { code });

export function stNativeTransportStopped(status, body, stream) {
  if (status < 200 || status >= 300) return false;
  try {
    if (!stream) { const reply = JSON.parse(body); return !reply.error && reply.choices?.[0]?.finish_reason === 'stop'; }
    let stopped = false, done = false;
    for (const line of body.split(/\r?\n/)) {
      if (line === 'data: [DONE]') { done = true; continue; }
      if (!line.startsWith('data: ')) continue;
      const reply = JSON.parse(line.slice(6));
      if (reply.error) return false;
      if (reply.choices?.[0]?.finish_reason === 'stop') stopped = true;
    }
    return stopped && done;
  } catch { return false; }
}

/** Decorate only a new opt-in service's original generate proxy. Ordinary handle,
 * native lifecycle, save drain, cookies and upstream selection are left intact.
 * assertDocument MUST be the owning host's synchronous lease check. */
export function wrapStControlledNativeDispatchServiceFactory({ binding, assertDocument, serviceFactory,
  requestImpl = http.request } = {}) {
  if (!binding?.enabled || [serviceFactory, requestImpl].some(fn => typeof fn !== 'function') ||
      (assertDocument !== undefined && typeof assertDocument !== 'function')) {
    throw fail('ST_MEMORY_BINDING', '需要新冷serviceFactory、原文档同步租约和可信原run binding');
  }
  return options => {
    const assertLease = assertDocument ?? options.assertMemoryDocument;
    if (typeof assertLease !== 'function') throw fail('ST_MEMORY_BINDING', '原native adapter未提供同步文档租约');
    const service = serviceFactory(options), originalHandle = service.handle.bind(service);
    service.handle = async function(request, response) {
      const url = new URL(request.url, this.baseUrl);
      if (request.method !== 'POST' || url.pathname !== route) return originalHandle(request, response);
      if (request.headers.host !== `127.0.0.1:${this.port}`) { response.writeHead(403).end(); return; }
      try {
        if (!await this.beforeProxy(request, response, url)) return;
        const token = request.headers['x-st-memory-run'], documentId = request.headers['x-managed-document'];
        const identity = binding.identityForDispatch(token, documentId);
        async function guard() {
          if (request.aborted || response.destroyed) throw fail('ST_MEMORY_DOCUMENT_REVOKED', '原请求已取消或文档已撤');
          let status = 200, output = '';
          const probe = { setHeader() {}, writeHead(value) { status = value; return this; }, end(value = '') { output += value; return this; } };
          if (!await service.beforeProxy(request, probe, url)) throw fail('ST_MEMORY_DOCUMENT_REVOKED', '原native API gate已拒绝');
          const authRequest = Object.create(request);
          Object.defineProperty(authRequest, 'method', { value: 'GET' });
          await service.onBridge(authRequest, probe, new URL('/__managed/command', service.baseUrl));
          if (status !== 200) throw fail('ST_MEMORY_DOCUMENT_REVOKED', '原command gate已拒绝');
          const command = JSON.parse(output);
          if (command?.operation !== 'open' || command.workId !== identity.workId || command.sessionId !== identity.sessionId) {
            throw fail('ST_MEMORY_IDENTITY', '原command与本轮派发的准确作品/会话不同');
          }
          assertLease(identity);
        }
        const chunks = [];
        for await (const chunk of request) chunks.push(Buffer.from(chunk));
        const originalBody = Buffer.concat(chunks);
        const body = JSON.parse((request.headers['content-encoding'] === 'gzip' ? gunzipSync(originalBody) : originalBody).toString('utf8'));
        if (!Array.isArray(body?.messages)) throw fail('ST_MEMORY_NATIVE_BODY', '原完整generate请求缺messages');
        await binding.dispatch({ token, identity, body, guard,
          assertLive() { assertLease(identity); if (request.aborted || response.destroyed) throw fail('ST_MEMORY_DOCUMENT_REVOKED', '原派发已取消'); },
          start() {
            // Same native URL/cookie translation and full original encoded bytes.
            // No external credential/config lookup or selected-provider change.
            const headers = { ...request.headers, host: `127.0.0.1:${service.nativePort}`, 'accept-encoding': 'identity',
              cookie: service.cookies.upstream(request.headers.cookie) };
            delete headers['x-st-memory-run'];
            const { promise: terminal, resolve } = Promise.withResolvers();
            const upstream = requestImpl(`${service.nativeUrl}${request.url}`, { method: request.method, headers }, result => {
              const observed = [], replyHeaders = { ...result.headers };
              if (replyHeaders['set-cookie']) replyHeaders['set-cookie'] = service.cookies.browser(replyHeaders['set-cookie']);
              delete replyHeaders['x-frame-options'];
              delete replyHeaders['cross-origin-embedder-policy']; delete replyHeaders['cross-origin-opener-policy']; delete replyHeaders['cross-origin-resource-policy'];
              replyHeaders['content-security-policy'] = "frame-ancestors 'self' http://127.0.0.1:* http://localhost:*";
              replyHeaders['referrer-policy'] = 'no-referrer';
              result.on('data', chunk => observed.push(Buffer.from(chunk)));
              result.once('end', () => resolve(stNativeTransportStopped(result.statusCode, Buffer.concat(observed).toString('utf8'), body.stream)));
              result.once('error', () => resolve(false)); result.once('aborted', () => resolve(false));
              response.writeHead(result.statusCode, replyHeaders); result.pipe(response);
            });
            upstream.once('error', () => { resolve(false); if (!response.headersSent) response.writeHead(502); response.end('ST_NATIVE_UNAVAILABLE'); });
            request.on('aborted', () => upstream.destroy());
            response.on('close', () => { if (!response.writableEnded) upstream.destroy(); });
            upstream.end(originalBody);
            return { terminal };
          },
        });
      } catch (error) {
        if (!response.headersSent) response.writeHead(409, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        response.end(JSON.stringify({ error: { code: error.code || 'ST_MEMORY_NATIVE_DISPATCH', message: error.message } }));
      }
    };
    return service;
  };
}

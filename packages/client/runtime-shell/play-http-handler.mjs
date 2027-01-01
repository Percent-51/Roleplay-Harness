import { PLAY_METHODS } from './play-gateway.mjs';
import { readDshOpenFailure, readDshOpenCleanupError } from './play-transport.mjs';

/** 独立端点，须由现有宿主认证包装后挂载。不会启动服务或改变旧v1 handler。 */
export function createUnifiedPlayHttpHandler({ gateway, path = '/api/multi-runtime-play', maxBodyBytes = 1024 * 1024,
  allowedOrigin, onDiagnostic = () => {} } = {}) {
  if (!gateway || !Number.isInteger(maxBodyBytes) || maxBodyBytes < 1) throw new TypeError('gateway and positive body limit required');
  return async (request, response) => {
    let method, input;
    const send = (status, body) => {
      response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
      response.end(JSON.stringify(body));
    };
    const reject = (code, message, statusCode, cause) => { throw Object.assign(new Error(message, cause ? { cause } : undefined), { code, publicMessage: message, statusCode }); };
    try {
      let pathname;
      try { pathname = new URL(request.url, 'http://runtime.invalid').pathname; } catch (cause) { reject('INVALID_RUNTIME_REQUEST', '请求地址无效。', 400, cause); }
      if (pathname !== path) reject('NOT_FOUND', '未找到统一游玩接口。', 404);
      if (request.method !== 'POST') reject('METHOD_NOT_ALLOWED', '接口只接受POST。', 405);
      const headers = request.headers ?? {};
      let origin = headers.origin;
      if (origin === undefined && headers.referer !== undefined) {
        try { origin = new URL(headers.referer).origin; } catch { origin = null; }
      }
      if (headers['sec-fetch-site'] === 'cross-site') reject('ORIGIN_FORBIDDEN', '请求来源不受信任。', 403);
      if (origin !== undefined) {
        let matches = false;
        try { matches = origin !== null && origin !== 'null' && new URL(origin).origin === new URL(allowedOrigin ?? `${request.socket?.encrypted ? 'https' : 'http'}://${headers.host}`).origin; } catch { /* 无效来源拒绝。 */ }
        if (!matches) reject('ORIGIN_FORBIDDEN', '请求来源不受信任。', 403);
      }
      if (typeof headers['content-type'] !== 'string' || !/^application\/json(?:\s*;|$)/i.test(headers['content-type'])) reject('UNSUPPORTED_MEDIA_TYPE', '请求必须使用JSON。', 415);
      let size = 0; const chunks = [];
      for await (const chunk of typeof request.iterator === 'function' ? request.iterator({ destroyOnReturn: false }) : request) {
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk); size += bytes.length;
        if (size > maxBodyBytes) { request.resume?.(); reject('REQUEST_TOO_LARGE', '请求内容过大。', 413); }
        chunks.push(bytes);
      }
      let envelope;
      try { envelope = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch (cause) { reject('INVALID_RUNTIME_REQUEST', '请求格式无效。', 400, cause); }
      if (!envelope || Array.isArray(envelope) || !PLAY_METHODS.includes(envelope.method)
        || !Object.hasOwn(envelope, 'input') || Object.keys(envelope).some(key => !['method', 'input'].includes(key))) reject('INVALID_RUNTIME_REQUEST', '请求格式无效。', 400);
      method = envelope.method; input = envelope.input;
      if (typeof gateway[method] !== 'function') reject('UNIFIED_PLAY_UNSUPPORTED', '统一游玩尚未接入。', 501);
      send(200, { ok: true, value: await gateway[method](input) });
    } catch (error) {
      try { onDiagnostic({ error, operation: method ?? null, runtimeId: input?.runtimeId ?? null }); } catch { /* 观察者不改变结果。 */ }
      const status = Number.isInteger(error?.statusCode) && error.statusCode >= 400 && error.statusCode <= 599 ? error.statusCode : 500;
      const openFailure = readDshOpenFailure(method, input, error);
      const cleanupError = readDshOpenCleanupError(method, input, error);
      send(status, { ok: false, error: {
        code: typeof error?.code === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(error.code) ? error.code : 'RUNTIME_REQUEST_FAILED',
        message: typeof error?.publicMessage === 'string' && error.publicMessage.length <= 240 ? error.publicMessage : '运行系统请求失败。',
        retryable: error?.retryable === true,
        ...(openFailure ? { openFailure } : {}), ...(cleanupError ? { cleanupError } : {}),
      } });
    }
  };
}

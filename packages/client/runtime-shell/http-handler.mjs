import { RUNTIME_METHODS } from './gateway.mjs';

const DEFAULT_MAX_BODY_BYTES = 1024 * 1024;
const JSON_TYPE = /^application\/json(?:\s*;|$)/i;
const SAFE_CODE = /^[A-Z][A-Z0-9_]{0,63}$/;
const SAFE_MESSAGE = '运行系统请求失败。';

function publicError(error, method, input) {
  const candidateCode = typeof error?.code === 'string' && SAFE_CODE.test(error.code) ? error.code : 'RUNTIME_REQUEST_FAILED';
  const message = typeof error?.publicMessage === 'string' && error.publicMessage.length <= 240
    ? error.publicMessage : SAFE_MESSAGE;
  return {
    runtimeId: typeof input?.runtimeId === 'string' ? input.runtimeId : null,
    operation: typeof method === 'string' ? method : null,
    code: candidateCode,
    message,
    retryable: error?.retryable === true,
    ...(method === 'closeManager' && error?.managementReleased === true ? { managementReleased: true } : {}),
    ...(method === 'closeManager' && error?.saved === false ? { saved: false } : {}),
  };
}
function statusFor(error) {
  const status = Number(error?.statusCode);
  return Number.isInteger(status) && status >= 400 && status <= 599 ? status : 500;
}
function writeJson(response, status, value) {
  if (typeof response.writeHead === 'function') response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  response.end(JSON.stringify(value));
}
function requestOrigin(request) {
  const origin = request.headers?.origin;
  if (origin !== undefined) return origin;
  const referer = request.headers?.referer;
  if (referer !== undefined) {
    try { return new URL(referer).origin; } catch { return null; }
  }
  return undefined;
}
function expectedOrigin(request, configured) {
  if (typeof configured === 'string') return configured;
  const host = request.headers?.host;
  if (!host) return null;
  const protocol = request.socket?.encrypted ? 'https' : 'http';
  return `${protocol}://${host}`;
}
function sameOrigin(request, configured) {
  if (request.headers?.['sec-fetch-site'] === 'cross-site') return false;
  const origin = requestOrigin(request);
  // 无浏览器来源元数据的 Node 客户端仍可调用；JSON 类型要求阻止简单表单写入。
  if (origin === undefined) return true;
  if (origin === null || origin === 'null') return false;
  const expected = expectedOrigin(request, configured);
  if (!expected) return false;
  try { return new URL(origin).origin === new URL(expected).origin; } catch { return false; }
}
async function readBody(request, maxBytes) {
  let size = 0;
  const chunks = [];
  const body = typeof request.iterator === 'function' ? request.iterator({ destroyOnReturn: false }) : request;
  for await (const chunk of body) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += bytes.byteLength;
    if (size > maxBytes) {
      const error = Object.assign(new Error('Request body exceeds configured limit'), { code: 'REQUEST_TOO_LARGE', publicMessage: '请求内容过大。', statusCode: 413 });
      request.resume?.();
      throw error;
    }
    chunks.push(bytes);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * 挂载到现有 Node HTTP 服务，处理 POST /api/multi-runtime 的固定方法信封。
 * allowedOrigin 可指定代理前的公开宿主来源；默认取 socket 协议与 Host，
 * 不信任客户端可伪造的 X-Forwarded-Proto。浏览器跨站请求禁止调用。
 * onDiagnostic 接收原始错误供宿主记录；HTTP 只返回明确公开的消息。
 * 调用方应先匹配路径；本函数对未匹配路径返回 404。
 */
export function createRuntimeHttpHandler({ gateway, path = '/api/multi-runtime', maxBodyBytes = DEFAULT_MAX_BODY_BYTES,
  allowedOrigin, onDiagnostic = () => {} } = {}) {
  if (!gateway || typeof gateway !== 'object') throw new TypeError('gateway is required');
  if (!Number.isInteger(maxBodyBytes) || maxBodyBytes < 1) throw new TypeError('maxBodyBytes must be a positive integer');
  return async function runtimeHttpHandler(request, response) {
    const method = request?.method;
    let methodName;
    let input;
    try {
      let requestPath;
      try { requestPath = typeof request?.url === 'string' ? new URL(request.url, 'http://runtime-shell.invalid').pathname : ''; }
      catch (cause) {
        throw Object.assign(new Error('Invalid request URL', { cause }), { code: 'INVALID_RUNTIME_REQUEST', publicMessage: '运行系统请求地址无效。', statusCode: 400 });
      }
      if (requestPath !== path) { writeJson(response, 404, { ok: false, error: { code: 'NOT_FOUND', message: '未找到运行系统接口。', retryable: false } }); return; }
      if (method !== 'POST') { writeJson(response, 405, { ok: false, error: { code: 'METHOD_NOT_ALLOWED', message: '运行系统接口只接受 POST。', retryable: false } }); return; }
      if (!sameOrigin(request, allowedOrigin)) { writeJson(response, 403, { ok: false, error: { code: 'ORIGIN_FORBIDDEN', message: '请求来源不受信任。', retryable: false } }); return; }
      const contentType = request.headers?.['content-type'];
      if (typeof contentType !== 'string' || !JSON_TYPE.test(contentType)) { writeJson(response, 415, { ok: false, error: { code: 'UNSUPPORTED_MEDIA_TYPE', message: '请求必须使用 JSON。', retryable: false } }); return; }
      const raw = await readBody(request, maxBodyBytes);
      let envelope;
      try { envelope = JSON.parse(raw); } catch (cause) {
        throw Object.assign(new Error('Invalid JSON request', { cause }), { code: 'INVALID_RUNTIME_REQUEST', publicMessage: '运行系统请求格式无效。', statusCode: 400 });
      }
      if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope)
        || typeof envelope.method !== 'string' || !RUNTIME_METHODS.includes(envelope.method)
        || !Object.hasOwn(envelope, 'input') || Object.keys(envelope).some(key => !['method', 'input'].includes(key))) {
        const error = Object.assign(new Error('Invalid runtime request envelope'), { code: 'INVALID_RUNTIME_REQUEST', publicMessage: '运行系统请求格式无效。', statusCode: 400 });
        throw error;
      }
      methodName = envelope.method;
      input = envelope.input;
      const operation = gateway[methodName];
      if (typeof operation !== 'function') {
        const error = Object.assign(new Error('Runtime gateway method unavailable'), { code: 'RUNTIME_METHOD_UNSUPPORTED', publicMessage: '运行系统不支持此操作。', statusCode: 501 });
        throw error;
      }
      const value = await operation(input);
      writeJson(response, 200, { ok: true, value });
    } catch (error) {
      try { onDiagnostic({ error, operation: methodName ?? null, runtimeId: input?.runtimeId ?? null }); } catch { /* 诊断观察者不得改变 HTTP 结果。 */ }
      const status = statusFor(error);
      writeJson(response, status, { ok: false, error: publicError(error, methodName, input) });
    }
  };
}

export { DEFAULT_MAX_BODY_BYTES };

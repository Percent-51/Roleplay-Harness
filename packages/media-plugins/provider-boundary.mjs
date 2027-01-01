// Redaction and deadlines also run in the local audio player. Only the host reads HTTP bodies.
const sensitive = /^(?:authorization|proxy-authorization|x-api-key|xi-api-key|x-goog-api-key|ocp-apim-subscription-key|api[ _-]?key|key|(?:access[_-]?)?token|password|secret)$/i;
const hidden = '[REDACTED]';
export function redactText(text, secrets = []) {
  let value = String(text);
  for (const secret of secrets) if (typeof secret === 'string' && secret) {
    for (const token of new Set([encodeURIComponent(secret.toWellFormed()), JSON.stringify(secret).slice(1, -1), secret])) {
      value = value.replaceAll(token, hidden);
    }
  }
  return value.replace(/\bBearer[ \t]+[^\s"'`,;}&]+/gi, 'Bearer [REDACTED]')
    .replace(/((?:\b(?:authorization|proxy-authorization|x-api-key|xi-api-key|x-goog-api-key|ocp-apim-subscription-key|api[ _-]?key|access[_-]?token|password|secret)\b|[?&"'](?:token|key)\b|\b(?:key|token)(?==))["']?\s*[:=]\s*)("(?:\\.|[^"\\])*"|'[^']*'|(?:Bearer|Basic)\s+[^\s,;&}]+|[^\s,;&}]+)/gi,
      (_, label, token) => label + (token.startsWith('"') ? `"${hidden}"` : hidden));
}

// Copy errors, including non-enumerable stack/cause, without retaining the original object.
export function diagnosticCopy(value, secrets = [], seen = new WeakSet(), depth = 0) {
  if (typeof value === 'string') return redactText(value, secrets);
  if (!value || typeof value !== 'object') return value;
  if (depth >= 32) return '[Depth limit]';
  if (seen.has(value)) return '[Circular]';
  if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) return `[Binary: ${value.byteLength} bytes]`;
  seen.add(value);
  const result = Array.isArray(value) ? [] : {};
  if (value instanceof Error) {
    result.name = redactText(value.name, secrets);
    result.message = redactText(value.message, secrets);
  }
  for (const key of Object.getOwnPropertyNames(value)) {
    if (['__proto__', 'constructor', 'prototype'].includes(key) || key === 'length' && Array.isArray(value)) continue;
    const item = Object.getOwnPropertyDescriptor(value, key);
    if (item.get && key !== 'stack') continue;
    result[redactText(key, secrets)] = sensitive.test(key) ? hidden : diagnosticCopy(value[key], secrets, seen, depth + 1);
  }
  seen.delete(value);
  return result;
}

export function safeError(error, secrets = []) {
  const detail = diagnosticCopy(error, secrets);
  const safe = error instanceof SyntaxError ? new SyntaxError() : new Error();
  if (!detail || typeof detail !== 'object') return new Error(String(detail));
  Object.assign(safe, detail);
  if (error.cause instanceof SyntaxError) safe.cause = Object.assign(new SyntaxError(), detail.cause);
  return safe;
}

export async function credentialCall(operation, draft) {
  try { return await operation(); }
  catch (error) { throw safeError(error, [draft]); }
}

const failure = (code, message) => Object.assign(new Error(message), { code });

export async function withDeadline(prefix, timeoutMs, parent, run) {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2147483647) throw new TypeError('无效的请求时限');
  const controller = new AbortController(), { signal } = controller;
  const cancel = () => controller.abort(failure(`${prefix}_CANCELLED`, '操作已取消'));
  if (parent?.aborted) cancel();
  else parent?.addEventListener('abort', cancel, { once: true });
  const timer = setTimeout(() => controller.abort(failure(`${prefix}_TIMEOUT`, `操作超过 ${timeoutMs} 毫秒`)), timeoutMs);
  let rejectAbort;
  try {
    signal.throwIfAborted();
    const stopped = new Promise((_, reject) => {
      rejectAbort = () => reject(signal.reason);
      signal.addEventListener('abort', rejectAbort, { once: true });
    });
    // Dispatch synchronously so a same-turn disable can abort the already registered request.
    const operation = async () => run(signal);
    return await Promise.race([stopped, operation()]);
  } finally {
    clearTimeout(timer);
    parent?.removeEventListener('abort', cancel);
    if (rejectAbort) signal.removeEventListener('abort', rejectAbort);
  }
}

// Count decoded chunks, not just Content-Length. Cancellation must not await an uncooperative upstream.
export async function responseBytes(response, { signal, maxBytes, prefix }) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) throw new TypeError('响应体上限须为正整数');
  const limit = () => failure(`${prefix}_RESPONSE_TOO_LARGE`, `上游响应超过 ${maxBytes} 字节`);
  if (Number(response.headers?.get('content-length')) > maxBytes) {
    void response.body?.cancel().catch(() => {});
    throw limit();
  }
  const reader = response.body?.getReader();
  if (!reader) {
    // 注入式提供方可以只实现 json()；原生 Response 空正文不走此分支的解析器。
    const data = response.arrayBuffer ? Buffer.from(await response.arrayBuffer()) : Buffer.from(JSON.stringify(await response.json()));
    if (data.length > maxBytes) throw limit();
    return data;
  }
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener('abort', cancel, { once: true });
  // A byte budget must also bound the number of retained objects for tiny chunks.
  let data = Buffer.alloc(0);
  let length = 0;
  try {
    if (signal.aborted) cancel();
    for (;;) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      if (done) return data.subarray(0, length);
      const next = length + value.byteLength;
      if (next > maxBytes) { cancel(); throw limit(); }
      if (next > data.length) {
        const grown = Buffer.alloc(Math.min(maxBytes, Math.max(next, data.length * 2, 4096)));
        data.copy(grown, 0, 0, length);
        data = grown;
      }
      data.set(value, length);
      length = next;
    }
  } finally {
    signal.removeEventListener('abort', cancel);
    reader.releaseLock();
  }
}

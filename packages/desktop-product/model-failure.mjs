import { isPermanentLlmFailure } from '../dsh-harness/llm-failure.mjs';

/** Protocol/error fields only: ordinary story text is never a filtering signal. Browser-safe. */
export function isModelContentFiltered(error) {
  const signal = /(?:^|[^a-z0-9])(?:content[_ -]?filter(?:ed)?|filtered|safety)(?=$|[^a-z0-9])/i;
  const rows = [error, error?.error, error?.incomplete_details];
  return rows.some(row => row && ['code', 'type', 'message', 'publicMessage', 'reason', 'finish_reason']
    .some(key => typeof row[key] === 'string' && (signal.test(row[key]) || /内容(?:过滤|拦截)/.test(row[key]))));
}
export function normalizeModelFailure(error) {
  if (isModelContentFiltered(error)) return Object.assign(new Error('这段内容被模型服务方拦截了'), error,
    { code: 'MODEL_CONTENT_FILTERED', message: '这段内容被模型服务方拦截了', publicMessage: '这段内容被模型服务方拦截了', retryable: false });
  if (isModelReasoningUnsupported(error)) return Object.assign(new Error('这个模型不支持当前推理档位，请刷新模型能力信息或改选可用模型。'), error,
    { code: 'MODEL_REASONING_UNSUPPORTED', message: '这个模型不支持当前推理档位，请刷新模型能力信息或改选可用模型。',
      publicMessage: '这个模型不支持当前推理档位，请刷新模型能力信息或改选可用模型。', retryable: false });
  return error;
}
/** 只识别上游错误字段，不把普通叙述中的 reasoning 当作服务错误。 */
export function isModelReasoningUnsupported(error) {
  if (error?.code === 'MODEL_REASONING_UNSUPPORTED') return true;
  return [error, error?.error].some(row => {
    const text = [row?.code, row?.type, row?.message, row?.param].filter(value => typeof value === 'string').join(' ');
    return /reasoning(?:[_ -]?effort)?/i.test(text)
      && /does not support|not supported|unsupported|invalid|not allowed|must be|不支持|无效/i.test(text);
  });
}
/** Retain the provider's delay without exposing its response headers. */
export function modelRetryDelay(headers) {
  const milliseconds = Number(headers?.get?.('retry-after-ms'));
  if (Number.isFinite(milliseconds) && milliseconds > 0) return { providerRetryAfterMs: milliseconds };
  const retryAfter = headers?.get?.('retry-after');
  return retryAfter == null ? {} : { retryAfter };
}

/** Consume an unsuccessful response without publishing its raw body or credentials. */
export async function modelHttpFailure(response, fallback, observeUsage) {
  let reply, body;
  Object.assign(fallback, { status: response.status }, modelRetryDelay(response.headers));
  try { body = await response.text(); } catch { /* A dropped error stream still has its HTTP status. */ }
  if (body) {
    try { reply = JSON.parse(body); } catch { reply = body; }
  }
  observeUsage?.(reply?.usage, reply?.choices?.[0]?.finish_reason ?? reply?.incomplete_details?.reason);
  if (isPermanentLlmFailure(reply)) fallback.retryable = false;
  if (isModelContentFiltered(reply)) return normalizeModelFailure(Object.assign(fallback, { status: response.status,
    code: 'content_filter', upstream: true }));
  if (isModelReasoningUnsupported(reply)) return normalizeModelFailure(Object.assign(fallback,
    { code: 'MODEL_REASONING_UNSUPPORTED', status: response.status, upstream: true,
      cause: new Error(reply.error?.message ?? reply.message) }));
  return fallback;
}

export const COOPERATIVE_REASONING_RUNTIME_ID = 'cooperative-rp-runtime';
export const COOPERATIVE_REASONING_ENDPOINT = '/api/cooperative-reasoning';

/** 省略能力不请求；显式坏能力拒绝，不能转向任意endpoint。 */
export function createConfiguredCooperativeReasoningService(boot, options) {
  if (boot === undefined) return undefined;
  if (boot?.enabled !== true || boot.runtimeId !== COOPERATIVE_REASONING_RUNTIME_ID
    || boot.endpoint !== COOPERATIVE_REASONING_ENDPOINT) throw new TypeError('Invalid cooperative reasoning host boot capability');
  return createCooperativeReasoningHttpService(options);
}

/** 只连接宿主固定同源接口；一次明确动作一次POST，不重试set。 */
export function createCooperativeReasoningHttpService({ fetchImpl = globalThis.fetch } = {}) {
  if (typeof fetchImpl !== 'function') throw new TypeError('fetch required');
  return Object.fromEntries(['list', 'get', 'set'].map(method => [method, async input => {
    const response = await fetchImpl(COOPERATIVE_REASONING_ENDPOINT, { method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ method, input }) });
    let reply;
    try { reply = await response.json(); }
    catch (cause) { throw Object.assign(new Error('无法读取推理配置回执。', { cause }), {
      code: 'INVALID_HTTP_REPLY', publicMessage: '配置回执未确认，请重新读取当前配置。',
    }); }
    if (!response.ok || reply?.ok !== true) {
      const message = reply?.error?.message ?? `推理配置请求失败（HTTP ${response.status}）。`;
      throw Object.assign(new Error(message), { code: reply?.error?.code ?? 'RUNTIME_HTTP_ERROR',
        publicMessage: message, retryable: reply?.error?.retryable === true });
    }
    return reply.value;
  }]));
}

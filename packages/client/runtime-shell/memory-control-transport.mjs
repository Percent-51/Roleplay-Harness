export const MEMORY_CONTROL_ENDPOINT = '/api/multi-runtime-memory';

/** 只传递原公开绑定与玩家选择；授权状态、修订和来源均归原宿主。 */
export function createConfiguredMemoryControlService(
  boot = globalThis.__RPH_MEMORY_CONTROL__,
  { fetchImpl = globalThis.fetch } = {},
) {
  if (boot === undefined) return undefined;
  if (boot?.endpoint !== MEMORY_CONTROL_ENDPOINT || !Array.isArray(boot.runtimeIds) || boot.runtimeIds.length === 0
    || boot.runtimeIds.some(id => typeof id !== 'string' || id.length === 0)
    || new Set(boot.runtimeIds).size !== boot.runtimeIds.length) {
    throw new TypeError('Invalid memory control host boot capability');
  }
  if (typeof fetchImpl !== 'function') throw new TypeError('fetch required');
  const request = async (method, input, { signal } = {}) => {
    const response = await fetchImpl(MEMORY_CONTROL_ENDPOINT, {
      method: 'POST', credentials: 'same-origin', signal,
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ method, input }),
    });
    let reply;
    try { reply = await response.json(); }
    catch (cause) {
      if (cause?.name === 'AbortError') throw cause;
      const message = '无法读取记忆回执，请读取当前会话与授权状态后再选择。';
      throw Object.assign(new Error(message, { cause }), { code: 'INVALID_HTTP_REPLY', publicMessage: message });
    }
    if (!response.ok || reply?.ok !== true) {
      const message = reply?.error?.message ?? `记忆请求失败（HTTP ${response.status}）。`;
      throw Object.assign(new Error(message), {
        code: reply?.error?.code ?? 'MEMORY_CONTROL_FAILED', publicMessage: message,
        retryable: reply?.error?.retryable === true,
      });
    }
    return reply.value;
  };
  return Object.freeze({
    runtimeIds: Object.freeze([...boot.runtimeIds]),
    status: (input, options) => request('status', input, options),
    sources: (input, options) => request('sources', input, options),
    setEnabled: (input, options) => request('setEnabled', input, options),
  });
}

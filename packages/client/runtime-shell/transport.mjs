const METHODS = ['getStatus', 'listWorks', 'listSessions', 'open', 'confirmOpen', 'close', 'closeManager', 'openManager'];

/** 默认同源服务；网络错误不自动重试，尤其不能重复创建新会话。 */
export function createRuntimeHttpService({ endpoint = '/api/multi-runtime', fetchImpl = globalThis.fetch } = {}) {
  if (typeof fetchImpl !== 'function') throw new TypeError('fetch is required');
  return Object.fromEntries(METHODS.map(method => [method, async input => {
    const response = await fetchImpl(endpoint, {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ method, input }),
    });
    let reply;
    try { reply = await response.json(); }
    catch (cause) { throw Object.assign(new Error('运行系统服务返回了无法读取的响应。', { cause }), { code: 'INVALID_HTTP_REPLY' }); }
    if (!response.ok || reply?.ok !== true) {
      const message = reply?.error?.message ?? `运行系统服务请求失败（HTTP ${response.status}）。`;
      throw Object.assign(new Error(message), {
        code: reply?.error?.code ?? 'RUNTIME_HTTP_ERROR', retryable: reply?.error?.retryable === true,
        publicMessage: message,
        ...(method === 'closeManager' && reply?.error?.managementReleased === true ? { managementReleased: true } : {}),
      });
    }
    return reply.value;
  }]));
}

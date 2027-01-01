export const LOCAL_RUNTIME_CATALOG_ENDPOINT = '/api/multi-runtime-extensions/rph';

/** 明确调用才请求；GET查询，空正文POST安装，原宿主负责发行件选择和安装权限。 */
export function createConfiguredLocalRuntimeCatalogService(
  boot = globalThis.__RPH_LOCAL_RUNTIME_CATALOG__,
  { fetchImpl = globalThis.fetch } = {},
) {
  if (boot === undefined) return undefined;
  if (boot?.runtimeId !== 'rph' || boot.endpoint !== LOCAL_RUNTIME_CATALOG_ENDPOINT) {
    throw new TypeError('Invalid local runtime catalog host boot capability');
  }
  if (typeof fetchImpl !== 'function') throw new TypeError('fetch required');
  const request = async (method, { signal } = {}) => {
    const response = await fetchImpl(LOCAL_RUNTIME_CATALOG_ENDPOINT, {
      method, credentials: 'same-origin', signal,
    });
    let reply;
    try { reply = await response.json(); }
    catch (cause) {
      if (cause?.name === 'AbortError') throw cause;
      const message = '无法读取本地组件回执，请查询当前安装状态。';
      throw Object.assign(new Error(message, { cause }), {
        code: 'INVALID_HTTP_REPLY', publicMessage: message,
      });
    }
    if (!response.ok || reply?.ok !== true) {
      const message = reply?.error?.message ?? `本地组件请求失败（HTTP ${response.status}）。`;
      throw Object.assign(new Error(message), {
        code: reply?.error?.code ?? 'RUNTIME_HTTP_ERROR',
        publicMessage: message, retryable: reply?.error?.retryable === true,
      });
    }
    return reply.value;
  };
  return Object.freeze({
    runtimeId: 'rph',
    getCatalog: options => request('GET', options),
    install: options => request('POST', options),
  });
}

const pageReads = new Set(['readCardPage', 'readCardOpening', 'locateCardPageAsset', 'listCardPageAssets']);

/** Explicit native card-page reader over the already-bound document. All other
 * calls retain the supplied carrier's authority. Pass the composed function
 * through the existing Gal owner/channel, never a second save queue. */
export function createGalCardPageRpc({ window: host, sessionId, rpc: original,
  nativeHttp, request = host?.fetch?.bind(host) }) {
  const page = host?.[Symbol.for('dsh-tavern.session-patch-page')];
  if (typeof sessionId !== 'string' || !sessionId || typeof original !== 'function' ||
      typeof request !== 'function' || typeof page !== 'string' || !page ||
      typeof nativeHttp?.readTavernJsonResponse !== 'function' || typeof nativeHttp?.rpcFetchPriority !== 'function')
    throw new TypeError('DSHT_GAL_CARD_PAGE_INPUT');
  return async function rpc(method, args = {}, target = sessionId, options = {}) {
    if (!pageReads.has(method)) return original(method, args, target, options);
    if (target !== sessionId || args?.sessionId !== undefined && args.sessionId !== sessionId ||
        args?._sessionPatchPage !== undefined && args._sessionPatchPage !== page)
      throw Object.assign(new Error('卡片页面请求与原会话或原文档不符'), { code: 'DSHT_VIEW_IDENTITY' });
    if (args?.path !== undefined)
      throw Object.assign(new Error('卡片页面只读取原Session所绑定卡片'), { code: 'DSHT_GAL_SESSION_FORM_REQUIRED' });
    const { signal } = options;
    try {
      signal?.throwIfAborted();
      const response = await request(`/api/dsh-tavern/${method}`, {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...args, sessionId, _sessionPatchPage: page }),
        priority: nativeHttp.rpcFetchPriority(method),
        ...(signal ? { signal } : {}), ...(options.keepalive === true ? { keepalive: true } : {})
      });
      const result = await nativeHttp.readTavernJsonResponse(response);
      signal?.throwIfAborted();
      if (!result || !result.ok) {
        const detail = result?.error && typeof result.error === 'object' ? result.error : null;
        const error = new Error(detail?.message || result?.error || '操作失败');
        if (detail) { error.code = detail.code; error.retryable = detail.retryable === true;
          error.mayHaveCharged = detail.mayHaveCharged === true; }
        if (typeof result?.errorCode === 'string' && result.errorCode) error.code = result.errorCode;
        if (result?.errorDetails) error.details = result.errorDetails;
        if (result?.failure) error.failure = result.failure;
        throw error;
      }
      return result;
    } catch (error) { signal?.throwIfAborted(); throw error; }
  };
}

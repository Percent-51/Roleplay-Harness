const methods = new Set(['getBodyEdit', 'saveBodyEdit', 'getStoryTranscript']);

/** Use with the owner's existing scopedWriteJobs channel. One editor owns one
 * logical job: its native CAS refresh changes token/revision, not the write's
 * identity. This does not clear errors or retry anything by itself. */
export function createBodyEditorChannelRpc({ rpc, sessionId }) {
  if (typeof rpc !== 'function' || typeof sessionId !== 'string' || !sessionId)
    throw new TypeError('DSHT_BODY_EDITOR_CHANNEL_INPUT');
  const job = {};
  return (method, args = {}, target = sessionId) => {
    if (!methods.has(method) || target !== sessionId || args.sessionId !== undefined && args.sessionId !== sessionId)
      return Promise.reject(Object.assign(new Error('编辑调用与原会话或能力不符'), { code: 'DSHT_VIEW_IDENTITY' }));
    return rpc(method, args, target, { galWriteJob: job });
  };
}

/** Companion capability for the same authenticated work document. The caller
 * must pass it through its existing RPC/save channel; no token/handshake here. */
export function createBodyEditorRpc({ window: host, sessionId, nativeHttp,
  request = host?.fetch?.bind(host) }) {
  const page = host?.[Symbol.for('dsh-tavern.session-patch-page')];
  if (!sessionId || typeof sessionId !== 'string' || !/^[a-f0-9]{32}$/.test(page || '') ||
      typeof request !== 'function' || typeof nativeHttp?.readTavernJsonResponse !== 'function')
    throw new TypeError('DSHT_BODY_EDITOR_HTTP_INPUT');
  return async function rpc(method, args = {}, target = sessionId, options = {}) {
    if (!methods.has(method)) throw Object.assign(new Error(`DSHT_BODY_EDITOR_RPC_UNSUPPORTED:${method}`),
      { code: 'DSHT_BODY_EDITOR_RPC_UNSUPPORTED' });
    if (target !== sessionId || args.sessionId !== undefined && args.sessionId !== sessionId ||
        args._sessionPatchPage !== undefined && args._sessionPatchPage !== page ||
        host[Symbol.for('dsh-tavern.session-patch-page')] !== page)
      throw Object.assign(new Error('编辑请求与原会话或原文档不符'), { code: 'DSHT_VIEW_IDENTITY' });
    options.signal?.throwIfAborted();
    const response = await request(`/api/dsh-tavern/${method}`, {
      method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...args, sessionId, _sessionPatchPage: page }),
      ...(options.signal ? { signal: options.signal } : {}),
    });
    // Do not turn a received mutation reply into a cancellation on a later
    // signal: the original panel must see whether its save was queued/applied.
    const result = await nativeHttp.readTavernJsonResponse(response);
    if (!result?.ok) {
      const detail = result?.error && typeof result.error === 'object' ? result.error : null;
      const error = new Error(detail?.message || result?.error || '操作失败');
      if (detail) Object.assign(error, { code: detail.code, retryable: detail.retryable === true,
        mayHaveCharged: detail.mayHaveCharged === true });
      if (result?.errorCode) error.code = result.errorCode;
      if (result?.errorDetails) error.details = result.errorDetails;
      if (result?.failure) error.failure = result.failure;
      throw error;
    }
    return result;
  };
}

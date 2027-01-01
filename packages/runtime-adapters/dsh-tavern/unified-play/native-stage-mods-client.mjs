/** Original authenticated global read: no Session or invented empty-mod fallback. */
export function createNativeStageModsReader({ request, nativeHttp }) {
  if (typeof request !== 'function' || typeof nativeHttp?.readTavernJsonResponse !== 'function') throw new TypeError('DSHT_STAGE_MODS_READ_INPUT');
  return async ({ signal } = {}) => {
    signal?.throwIfAborted();
    const response = await request('/api/dsh-tavern/listMods', { method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' }, body: '{}', ...(signal ? { signal } : {}) });
    const result = await nativeHttp.readTavernJsonResponse(response);
    signal?.throwIfAborted();
    if (!result?.ok) {
      const detail = result?.error;
      const error = new Error(typeof detail === 'object' ? detail?.message || '操作失败' : detail || '操作失败');
      if (detail && typeof detail === 'object') { error.code = detail.code; error.retryable = detail.retryable === true; }
      if (result?.errorCode) error.code = result.errorCode;
      if (result?.errorDetails) error.details = result.errorDetails;
      if (result?.failure) error.failure = result.failure;
      throw error;
    }
    return result;
  };
}

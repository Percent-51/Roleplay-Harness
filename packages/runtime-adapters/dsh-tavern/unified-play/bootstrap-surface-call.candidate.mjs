import { createWorkSurfaceCall } from './surface-client.mjs';

/** Only the new cold Story bootstrap opts in. Legacy callers are unchanged.
 * The original patch reader/RPC shapes stay on their existing native channel. */
export function createBootstrapSurfaceCall(options = {}) {
  const pending = new Set();
  let attached = false, identity, released = false, releasing = false, started = false;
  const request = options.request ?? fetch;
  const callNative = createWorkSurfaceCall({ ...options, request: async (path, input) => {
    const body = path === '/api/roleplay-harness-play' ? JSON.parse(input.body) : null;
    let settle;
    const task = new Promise(resolve => { settle = resolve; }); pending.add(task);
    try {
      const response = await request(path, input);
      return { ok: response.ok, status: response.status, async json() {
        try {
          const result = await response.json();
          if (body?.method === 'render:attach' && response.ok && result.ok === true) {
            attached = true;
            identity = { ...identity, sessionId: result.value.sessionId, surfaceVersion: result.value.surfaceVersion };
          }
          return result;
        } finally { pending.delete(task); settle(); }
      } };
    } catch (error) { pending.delete(task); settle(); throw error; }
  } });
  async function abort(error, input = identity) {
    if (!attached || released) throw Object.assign(new Error('原初始化预留不在此文档'), { code: 'DSHT_STALE_DOCUMENT' });
    if (started) throw Object.assign(new Error('原运行已开始，不能撤销初始化'), { code: 'DSHT_BOOTSTRAP_STARTED' });
    if (releasing) throw Object.assign(new Error('原初始化正在撤销'), { code: 'DSHT_BUSY' });
    releasing = true;
    try {
      while (pending.size) await Promise.all([...pending]);
      const result = await callNative('render:abortInitialization', { ...input, keepalive: true,
        error: { code: error.code || 'DSHT_STORY', message: error.message,
          ...(Number.isInteger(error.status) ? { status: error.status } : {}),
          ...(typeof error.retryable === 'boolean' ? { retryable: error.retryable } : {}) } });
      released = result.aborted === true;
      return result;
    } finally { releasing = false; }
  }
  return async function call(method, input = {}) {
    if (released && method !== 'render:fail') throw Object.assign(new Error('原初始化文档已撤销'), { code: 'DSHT_STALE_DOCUMENT' });
    if ((releasing || !started) && method === 'workRpc')
      throw Object.assign(new Error('原运行尚未取得文档所有权'), { code: 'DSHT_BOOTSTRAP_PENDING' });
    if (releasing && ['sessionPatchRpc', 'render:readNative', 'render:startDocumentRuntime'].includes(method))
      throw Object.assign(new Error('原初始化正在撤销'), { code: 'DSHT_BUSY' });
    if (method === 'render:abortInitialization') return abort(input.error, { ...identity, ...input });
    try {
      if (method === 'render:attach') { identity = input; input = { ...input, bootstrap: true }; }
      const result = await callNative(method, input);
      if (method === 'render:startDocumentRuntime') started = result.started === true;
      return result;
    } catch (error) {
      if (method === 'render:attach' && attached) {
        try { await abort(error); } catch (abortError) { error.abortError = abortError; }
      }
      throw error;
    }
  };
}

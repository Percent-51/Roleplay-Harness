import { createWorkSurfaceCall } from './surface-client.mjs';

/** Only the new cold Story bootstrap opts in. Legacy callers are unchanged.
 * The original patch reader/RPC shapes stay on their existing native channel. */
export function createBootstrapSurfaceCall(options = {}) {
  const pending = new Set();
  let attached = false, identity, released = false, releasing = false, started = false;
  const controller = new (options.sessionPatch?.window ?? globalThis).AbortController();
  let timer;
  const stopWatching = () => { clearTimeout(timer); timer = undefined; };
  async function watch() {
    if (!attached || released || releasing || started) return;
    try {
      const state = await callNative('render:poll', identity);
      if (state.bootstrapStarted) { started = true; stopWatching(); return; }
      if (state.initializationClose) {
        controller.abort(Object.assign(new Error('玩家已请求关闭原初始化'), { code: 'DSHT_INITIALIZATION_CLOSING' }));
        return;
      }
    } catch (error) {
      // Loss of the original document stops bootstrap IO; its cleanup path
      // still owns the actual abort receipt and any original cleanup failure.
      controller.abort(error); return;
    }
    timer = setTimeout(watch, options.bootstrapPollMs ?? 100); timer.unref?.();
  }
  const request = options.request ?? fetch;
  const callNative = createWorkSurfaceCall({ ...options, request: async (path, input) => {
    const body = path === '/api/roleplay-harness-play' ? JSON.parse(input.body) : null;
    let settle;
    const task = new Promise(resolve => { settle = resolve; }); pending.add(task);
    try {
      const startupRead = !started && (path.startsWith('/api/dsh-tavern/') ||
        ['render:readNative', 'render:startDocumentRuntime'].includes(body?.method));
      let remove = () => {};
      if (startupRead) {
        const combined = new (options.sessionPatch?.window ?? globalThis).AbortController();
        const abort = event => combined.abort(event.target.reason);
        for (const signal of [controller.signal, input.signal].filter(Boolean)) {
          if (signal.aborted) combined.abort(signal.reason);
          else signal.addEventListener('abort', abort, { once: true });
        }
        const old = input.signal;
        remove = () => { controller.signal.removeEventListener('abort', abort); old?.removeEventListener('abort', abort); };
        input = { ...input, signal: combined.signal };
      }
      let response;
      try { response = await request(path, input); }
      catch (error) { remove(); throw error; }
      return { ok: response.ok, status: response.status, async json() {
        try {
          const result = await response.json();
          if (body?.method === 'render:attach' && response.ok && result.ok === true) {
            attached = true;
            identity = { ...identity, sessionId: result.value.sessionId, surfaceVersion: result.value.surfaceVersion };
            timer = setTimeout(watch, options.bootstrapPollMs ?? 100); timer.unref?.();
          }
          return result;
        } finally { remove(); pending.delete(task); settle(); }
      } };
    } catch (error) { pending.delete(task); settle(); throw error; }
  } });
  async function abort(error, input = identity) {
    if (!attached || released) throw Object.assign(new Error('原初始化预留不在此文档'), { code: 'DSHT_STALE_DOCUMENT' });
    if (started) throw Object.assign(new Error('原运行已开始，不能撤销初始化'), { code: 'DSHT_BOOTSTRAP_STARTED' });
    if (releasing) throw Object.assign(new Error('原初始化正在撤销'), { code: 'DSHT_BUSY' });
    releasing = true;
    stopWatching();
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
  const call = async function call(method, input = {}) {
    if (released && method !== 'render:fail') throw Object.assign(new Error('原初始化文档已撤销'), { code: 'DSHT_STALE_DOCUMENT' });
    if ((releasing || !started) && method === 'workRpc')
      throw Object.assign(new Error('原运行尚未取得文档所有权'), { code: 'DSHT_BOOTSTRAP_PENDING' });
    if (releasing && ['sessionPatchRpc', 'render:readNative', 'render:startDocumentRuntime'].includes(method))
      throw Object.assign(new Error('原初始化正在撤销'), { code: 'DSHT_BUSY' });
    if (method === 'render:abortInitialization') return abort(input.error, { ...identity, ...input });
    try {
      if (method === 'render:attach') { identity = input; input = { ...input, bootstrap: true }; }
      const result = await callNative(method, input);
      if (method === 'render:startDocumentRuntime') { started = result.started === true; if (started) stopWatching(); }
      return result;
    } catch (error) {
      if (method === 'render:attach' && attached) {
        try { await abort(error); } catch (abortError) { error.abortError = abortError; }
      }
      throw error;
    }
  };
  // Resource capability reads share cancellation but retain their own drain
  // and abortBootstrap receipts; the signal never stands for saved:true.
  call.bootstrapSignal = controller.signal;
  return call;
}

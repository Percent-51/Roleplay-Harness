import { createNativeApi } from './native-api.mjs';

/** Explicit enhanced use. The ordinary managed service and its original
 * shutdown channel remain unchanged; failed native save never sends shutdown. */
export function withFinalNativeShutdown(service, { api = createNativeApi({ service }), receipt } = {}) {
  if (typeof receipt !== 'function') throw new TypeError('Enhanced native shutdown requires a durable receipt callback');
  let stopping;
  const stop = () => {
    if (stopping) return stopping;
    const task = Promise.resolve().then(async () => {
      if ((await service.getStatus()).state === 'stopped') return;
      const saved = await api.bridge({ method: 'prepareShutdown' });
      if (saved?.saved !== true || saved.pendingNativeSaves !== 0)
        throw Object.assign(Error('原native最终保存未提供完整成功回执'), { code: 'DSHT_MEMORY_SHUTDOWN_REPLY' });
      await receipt(saved);
      await service.stop();
    });
    stopping = task; const clear = () => { if (stopping === task) stopping = undefined; };
    task.then(clear, clear); return task;
  };
  return new Proxy(service, { get(target, property, receiver) {
    if (property === 'stop') return stop;
    const value = Reflect.get(target, property, receiver);
    return typeof value === 'function' ? value.bind(target) : value;
  } });
}

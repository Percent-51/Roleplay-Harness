import { setTimeout as wait } from 'node:timers/promises';

// Local-only queue cancellation; never send the controller to a provider or abort an in-flight request.
export const reflectionQueue = Symbol('lwReflectionQueue');

export function dispatchPriority({ phase, role } = {}) {
  if (phase?.startsWith('chronicler:reflection:')) return 2;
  return role === 'chronicler' || phase === 'actor:offscreen' ? 1 : 0;
}

// FIFO within a lane. Re-select on each grant, including after an RPM wait.
// Without a declared provider limit, only serialize and defer optional background work.
export function createRoleDispatch({ concurrency = Infinity, rpm = Infinity, windowMs = 60000,
  now = () => performance.now(), sleep = wait } = {}) {
  const queues = [[], [], []], starts = [];
  let active = 0, background = 0, timer;
  function pump() {
    timer?.abort(); timer = undefined;
    while (active < concurrency) {
      const priority = queues.findIndex(q => q.length);
      if (priority < 0) return;
      const low = priority === 2;
      if (low && (background || active >= Math.max(1, concurrency - 1) || (!Number.isFinite(concurrency) && active))) return;
      const time = now();
      while (starts.length && starts[0] <= time - windowMs) starts.shift();
      const limit = low ? Math.max(1, rpm - 1) : rpm;
      if (starts.length >= limit) {
        const wake = timer = new AbortController();
        sleep(Math.ceil(starts[0] + windowMs - time), undefined, { signal: wake.signal }).then(() => {
          if (timer === wake) { timer = undefined; pump(); }
        }, error => { if (!wake.signal.aborted) throw error; });
        return;
      }
      const item = queues[priority].shift();
      item.batch?.waiting.delete(item);
      item.signal?.removeEventListener('abort', item.cancel);
      if (Number.isFinite(rpm)) starts.push(time);
      active++;
      if (low) background++;
      let released = false;
      item.resolve({ queueMs: Math.round(time - item.queued), release() {
        if (released) return;
        released = true;
        active--;
        if (low) background--;
        pump();
      } });
    }
  }
  return async (signal, context) => {
    signal?.throwIfAborted();
    const queue = queues[dispatchPriority(context)];
    const batch = context?.[reflectionQueue];
    if (batch?.obsolete) throw new Error('REFLECTION_COALESCED');
    const item = { ...Promise.withResolvers(), queued: now(), signal, batch };
    batch?.waiting.add(item);
    item.cancel = () => {
      batch?.waiting.delete(item);
      signal?.removeEventListener('abort', item.cancel);
      queue.splice(queue.indexOf(item), 1);
      item.reject(signal?.reason ?? new Error('REFLECTION_COALESCED'));
      pump();
    };
    queue.push(item);
    signal?.addEventListener('abort', item.cancel, { once: true });
    pump();
    return item.promise;
  };
}

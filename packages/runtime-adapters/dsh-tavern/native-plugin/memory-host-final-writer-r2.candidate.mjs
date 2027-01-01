import { isDeepStrictEqual } from 'node:util';
import { installNativeMemoryHost as installColdHost } from './memory-host-cold-r4.candidate.mjs';

const fail = (code, message) => Object.assign(new Error(message), { code });
export async function installNativeMemoryHost(ctx, config, dependencies = {}) {
  const host = await installColdHost(ctx, config, dependencies);
  if (!host) return null;
  return withFinalNativeWriters(host, { sessions: ctx.get('sessions'),
    persistence: () => ctx.get('sessionPersistence'),
    bindings: config.memory.bindings.map(row => row.scope.sessionId) });
}

/** The original factory supplies its exact disposer and acquired writer.
 * This wrapper owns only the durability gate, never the Agent driver. */
export function withFinalNativeWriters(host, { sessions, persistence, bindings = [] }) {
  const lifecycles = new Map(), writers = new Map(), completed = new Set();
  let preparing;
  function registerNativeLifecycle(session, dispose) {
    if (!host.scope(session)) return;
    if (typeof dispose !== 'function') throw new TypeError('Explicit original native disposer required');
    const prior = lifecycles.get(session.id);
    if (prior && prior.session !== session) throw fail('DSHT_MEMORY_SESSION_OWNER', '最终保存不能覆盖别人的原Session生命周期');
    lifecycles.set(session.id, { session, dispose }); completed.delete(session.id);
  }
  async function exactWriter(session, callbacks) {
    const storage = persistence(), current = session.snapshotEvents();
    if (!storage?.open || !storage.tracker?.writers) throw fail('DSHT_MEMORY_NATIVE_PERSISTENCE', '最终保存需要同实例原持久化服务');
    let handle = callbacks.handle();
    const entry = writers.get(session.id) ?? { count: 0 };
    writers.set(session.id, entry);
    if (storage.tracker.writers.get(session.id) === handle && handle) return { storage, handle, entry };
    handle = await storage.open(session.id, 'write');
    try {
      const saved = await handle.read();
      if (saved.events.length < entry.count || saved.events.length > current.length ||
          !isDeepStrictEqual(saved.events, current.slice(0, saved.events.length)))
        throw fail('DSHT_MEMORY_NATIVE_PREFIX', '最终保存的原持久化前缀与保留Session不同');
      const suffix = current.slice(saved.events.length);
      if (suffix.length) await handle.append(suffix);
      callbacks.replaceHandle(handle); return { storage, handle, entry };
    } catch (error) {
      try { await handle.close(); } catch (cleanupError) { error.nativeWriterCleanupError = cleanupError; }
      throw error;
    }
  }
  function finalizeNativeWriter(session, callbacks) {
    if (!host.scope(session)) throw fail('DSHT_MEMORY_BINDING', '最终保存只接受本host准确绑定Session');
    let acquired;
    return host.finalize(session, {
      async save() {
        if (sessions.get(session.id) !== session) throw fail('DSHT_MEMORY_SESSION_OWNER', '原Session已移交，不能签最终保存');
        if (callbacks.nativeFailures?.length === 1) throw callbacks.nativeFailures[0];
        if (callbacks.nativeFailures?.length > 1) throw new AggregateError(callbacks.nativeFailures, 'Original native lifecycle failed');
        acquired = await exactWriter(session, callbacks);
        if (!(await sessions.flush(session))) throw fail('DSHT_MEMORY_NATIVE_PERSISTENCE', '最终原保存无持久化参与者');
        acquired.entry.count = session.snapshotEvents().length;
      },
      async detach() {
        // binding.sync has also flushed this exact live writer before returning.
        acquired.entry.count = session.snapshotEvents().length;
        await acquired.handle.close();
        await callbacks.detach();
        writers.delete(session.id); lifecycles.delete(session.id); completed.add(session.id);
        return { saved: true };
      },
    });
  }
  function prepareShutdown() {
    if (preparing) return preparing;
    const task = Promise.resolve().then(async () => {
      for (const { dispose } of [...lifecycles.values()]) await dispose();
      for (const id of bindings) {
        const coldOwned = host.pendingNativeSaves().some(row => row.sessionId === id);
        if (completed.has(id) && !sessions.get(id) && !coldOwned) continue;
        if (sessions.get(id) && !coldOwned) throw fail('DSHT_MEMORY_LIFECYCLE_UNREGISTERED', '原bound Session尚有未登记生命周期，不能停止host');
        await host.saveSession(id); completed.add(id);
      }
      await host.drain();
      if (lifecycles.size || host.pendingNativeSaves().length) throw fail('DSHT_MEMORY_SHUTDOWN_PENDING', '仍有原保存生命周期，不能停止host');
      return { saved: true, sessionIds: [...completed], pendingNativeSaves: 0 };
    });
    preparing = task; const clear = () => { if (preparing === task) preparing = undefined; };
    task.then(clear, clear); return task;
  }
  return Object.freeze({ ...host, registerNativeLifecycle, finalizeNativeWriter, prepareShutdown,
    pendingFinalWriters: () => [...writers.keys()] });
}

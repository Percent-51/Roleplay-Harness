import { isDeepStrictEqual } from 'node:util';
import { installNativeMemoryHost as installMutationHost, withNativeMutationCompletion as withScopedMutation } from './memory-host-mutation-scope-startup.candidate.mjs';

const failure = (code, message) => Object.assign(new Error(message), { code });

export async function installNativeMemoryHost(ctx, config, dependencies = {}) {
  const host = await installMutationHost(ctx, config, dependencies);
  if (!host) return null;
  return withColdNativeSave(host, {
    sessions: ctx.get('sessions'), agents: ctx.get('agents'),
    persistence: () => ctx.get('sessionPersistence'),
  });
}

// The same two wrappers used by ctx installation; callers supplying a live
// Session need no cold persistence, while cold use requires the native service.
export function withNativeMutationCompletion(host, sessions, dependencies = {}) {
  return withColdNativeSave(withScopedMutation(host, sessions), { sessions,
    agents: dependencies.agents ?? { get: () => undefined },
    persistence: dependencies.persistence ?? (() => undefined) });
}

/** One temporary carrier for an exact cold archive, not an Agent/runtime.
 * Native writer locks, validators and durability callbacks remain authoritative. */
export function withColdNativeSave(host, { sessions, agents, persistence }) {
  const owned = new Map(), pending = new Map(), results = new Map();
  const idle = id => {
    const agent = agents.get(id);
    if (agent?.status === 'running' || agent?.phase?.kind === 'running' ||
        agent?.inbox?.nextTurn?.length || agent?.inbox?.nextStep?.length)
      throw failure('DSHT_BUSY', '原生执行或待处理输入尚未结束，不能保存');
    return agent;
  };
  const native = () => {
    const storage = persistence();
    if (!storage?.open || !storage.tracker?.writers)
      throw failure('DSHT_MEMORY_NATIVE_PERSISTENCE', 'cold保存需要同原实例的官方Session持久化服务');
    return storage;
  };
  async function load(id) {
    const storage = native(), handle = await storage.open(id, 'write');
    let detach;
    try {
      const saved = await handle.read();
      if (sessions.get(id) || agents.get(id))
        throw failure('DSHT_MEMORY_SESSION_OWNER', '原Session已有承载，不能用cold对象覆盖');
      const session = sessions.prepare(id, { seed: saved.events, meta: structuredClone(handle.header),
        inheritedEventCount: handle.inheritedEventCount, eventState: saved.eventState });
      const suffix = session.snapshotEvents(saved.events.length);
      if (suffix.length) await handle.append(suffix);
      // This carrier serves a save, not a newly playable Session. Avoid native
      // creation hooks; flush still uses the exact store-captured carrier.
      detach = sessions.enter(session);
      const entry = { id, session, handle, storage, detach, committedCount: saved.events.length + suffix.length };
      owned.set(id, entry);
      return entry;
    } catch (original) {
      detach?.();
      try { await handle.close(); }
      catch (cleanupError) { results.set(id + ':load-close', Promise.reject(cleanupError)); results.get(id + ':load-close').catch(() => {}); }
      throw original;
    }
  }
  async function recoverWriter(entry) {
    if (entry.storage.tracker.writers.get(entry.id) === entry.handle) return;
    const handle = await entry.storage.open(entry.id, 'write');
    try {
      const saved = await handle.read(), current = entry.session.snapshotEvents();
      if (saved.events.length < entry.committedCount || saved.events.length > current.length ||
          !isDeepStrictEqual(saved.events, current.slice(0, saved.events.length)))
        throw failure('DSHT_MEMORY_NATIVE_PREFIX', '原持久化前缀与保留Session不一致，不能覆盖或冒保存恢复');
      const suffix = current.slice(saved.events.length);
      if (suffix.length) await handle.append(suffix);
      entry.handle = handle; entry.committedCount = current.length;
    } catch (original) {
      try { await handle.close(); }
      catch (cleanupError) { results.set(entry.id + ':recover-close', Promise.reject(cleanupError)); results.get(entry.id + ':recover-close').catch(() => {}); }
      throw original;
    }
  }
  async function save(id) {
    if (!host.scope({ id })) throw failure('DSHT_MEMORY_BINDING', 'cold保存只接受同host准确绑定的Session');
    const agent = idle(id), existing = sessions.get(id);
    let entry = owned.get(id);
    if (entry && existing !== entry.session)
      throw failure('DSHT_MEMORY_SESSION_OWNER', '保存承载已变化，不能脱离或覆盖别人的Session');
    if (!entry && existing) {
      await sessions.flush(existing); await host.afterNativeSave(existing);
      return { saved: true };
    }
    if (!entry && agent) throw failure('DSHT_MEMORY_SESSION_OWNER', '原Agent已持Session，不能另建cold承载');
    if (!entry) entry = await load(id);
    else await recoverWriter(entry);
    if (entry.storage.tracker.writers.get(id) !== entry.handle)
      throw failure('DSHT_MEMORY_NATIVE_PERSISTENCE', '原cold writer未持准确Session租约，不能确认保存');
    if (!(await sessions.flush(entry.session)))
      throw failure('DSHT_MEMORY_NATIVE_PERSISTENCE', '原Session保存没有持久化参与者');
    entry.committedCount = entry.session.snapshotEvents().length;
    await host.afterNativeSave(entry.session);
    await entry.handle.close();
    entry.detach(); owned.delete(id);
    // Acquiring the exact native writer and closing it successfully proves
    // earlier setup/recovery close faults no longer retain this write lease.
    results.delete(id + ':load-close'); results.delete(id + ':recover-close');
    return { saved: true };
  }
  function saveSession(id) {
    if (pending.has(id)) return pending.get(id);
    const task = Promise.resolve().then(() => save(id));
    pending.set(id, task); results.set(id, task);
    const clear = () => { if (pending.get(id) === task) pending.delete(id); };
    task.then(clear, clear);
    return task;
  }
  async function drain() {
    const [base, saved] = await Promise.all([
      Promise.allSettled([host.drain()]), Promise.allSettled([...results.values()]),
    ]);
    const rejected = [...base, ...saved].find(outcome => outcome.status === 'rejected');
    if (rejected) throw rejected.reason;
    return base[0].value;
  }
  return Object.freeze({
    ...host, saveSession, drain,
    afterMutation: id => host.scope({ id }) ? saveSession(id) : Promise.resolve(null),
    pendingNativeSaves: () => [...owned.values()].map(entry => ({ sessionId: entry.id,
      writeOwned: entry.storage.tracker.writers.get(entry.id) === entry.handle,
      committedCount: entry.committedCount })),
    finalize(session, { save: originalSave, detach }) {
      const task = Promise.resolve().then(async () => {
        await originalSave(session); await host.afterNativeSave(session);
        return detach();
      });
      results.set(session.id, task);
      return task;
    },
  });
}

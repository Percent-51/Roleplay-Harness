import { runtimeError } from '../adapter.mjs';

/** Only remembers the snapshot actually returned by the existing play owner.
 * That owner's exclusive gate and binding remain authoritative. */
export function createPlayerMemoryControl({ runtime }) {
  let published = null, unavailable = null;
  const same = (a, b) => a?.workId === b?.workId && a?.sessionId === b?.sessionId;
  return {
    async publish({ current, native, view, rendered, snapshot }) {
      if (snapshot.readiness !== 'ready' || !view || !rendered.memoryRenderState || !rendered.memoryRenderRevision) {
        published = null;
        unavailable = runtimeError('MEMORY_CONTROL_BINDING', '请先完成当前原作品文档挂载并读取');
        return;
      }
      try {
        const value = await runtime.render('publishMemoryView', { ticket: current.rendererTicket,
          workId: current.workId, sessionId: current.sessionId, revision: snapshot.revision,
          renderRevision: rendered.memoryRenderRevision, renderState: rendered.memoryRenderState,
          events: native.opening.records.filter(row => row.type === 'event').map(row => row.event), chatRevision: view.storageRevision });
        if (typeof value?.revision !== 'string' || !value.revision) throw runtimeError('DSHT_NATIVE_REPLY', '原native没有确认玩家记忆视图修订');
        if (!published || published.revision !== value.revision || published.current !== current)
          published = { current, revision: value.revision, identity: { workId: current.workId, sessionId: current.sessionId } };
        unavailable = null; snapshot.revision = value.revision;
        snapshot.memoryControl = { state: 'ready' };
      } catch (error) {
        published = null; unavailable = error;
        snapshot.memoryControl = { state: 'unavailable', error: { code: error.code || 'MEMORY_CONTROL_FAILED', message: error.message, retryable: false } };
      }
    },
    async run(input, current, assertBinding, action) {
      if (!input || Object.keys(input).sort().join(',') !== 'revision,sessionId,workId' || typeof action !== 'function')
        throw runtimeError('DSHT_INPUT', '记忆控制需要当前作品/Session及已发布修订');
      const captured = published;
      if (!captured) throw unavailable || runtimeError('MEMORY_CONTROL_BINDING', '尚未发布当前玩家记忆视图');
      if (!same(input, captured.identity) || captured.current !== current || input.revision !== captured.revision)
        throw runtimeError('MEMORY_CONTROL_CHANGED', '玩家快照已改变，请重新读取后选择');
      let alive = true, accepting = true;
      const pending = new Set();
      const check = () => {
        if (!alive || !accepting) throw runtimeError('MEMORY_CONTROL_BINDING', '当前玩家记忆action已结束');
        assertBinding();
        if (published !== captured) throw runtimeError('MEMORY_CONTROL_CHANGED', '玩家快照已被新的原读取替代');
      };
      const control = Object.freeze(Object.fromEntries(['status', 'sources', 'setEnabled'].map(operation => [operation, (...args) => {
        const result = (async () => {
          check();
          if (args.length !== (operation === 'setEnabled' ? 1 : 0)) throw runtimeError('DSHT_INPUT', '记忆有限操作参数不符');
          const change = operation === 'setEnabled' ? structuredClone(args[0]) : {};
          const value = await runtime.render('memoryControl', { ticket: current.rendererTicket, ...captured.identity,
            revision: captured.revision, operation, change });
          // Already-issued calls drain after the action returns; only creation
          // of new calls stops then. Keep the original binding/view check.
          if (!alive) throw runtimeError('MEMORY_CONTROL_BINDING', '当前玩家记忆action已结束');
          assertBinding();
          if (published !== captured) throw runtimeError('MEMORY_CONTROL_CHANGED', '玩家快照已在记忆操作期间改变');
          return value;
        })();
        pending.add(result); result.then(() => {}, () => {}); return result;
      }])));
      try {
        check();
        let value, failure, failed = false;
        try { value = await action(control); } catch (error) { failed = true; failure = error; }
        accepting = false;
        const results = await Promise.allSettled([...pending]);
        if (failed) throw failure;
        const rejected = results.find(value => value.status === 'rejected');
        if (rejected) throw rejected.reason;
        assertBinding();
        if (published !== captured) throw runtimeError('MEMORY_CONTROL_CHANGED', '玩家快照已在记忆action期间改变');
        return value;
      } finally { accepting = false; alive = false; }
    },
  };
}

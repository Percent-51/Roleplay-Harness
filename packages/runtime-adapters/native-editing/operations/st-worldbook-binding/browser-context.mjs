const fail = (code, message) => Object.assign(new Error(message), { code });

/** Private exact-action brand, scoped to one fixed native document. */
export function createStOperationWorldbookBindingContext() {
  let active = null;
  return Object.freeze({
    async run({ name, option, enabled }, callback) {
      if (active) throw fail('ST_OPERATION_BUSY', '原全局世界书已有操作');
      const args = Object.freeze({ silent: true, state: enabled ? 'on' : 'off' });
      const marker = { args, name, option, events: [] }; active = marker;
      let value, failure;
      try {
        try { value = await callback(args); } catch (error) { failure = { error }; }
        let observed = 0;
        while (observed < marker.events.length) {
          const batch = marker.events.slice(observed); observed = marker.events.length;
          const results = await Promise.allSettled(batch);
          const rejected = results.find(result => result.status === 'rejected');
          if (rejected) failure ??= { error: rejected.reason };
        }
        if (failure) throw failure.error;
        return value;
      } finally { if (active === marker) active = null; }
    },
    describe(args) { return active?.args === args ? active : null; },
    collectSave(callback) { if (!active) return false; callback(); return true; },
    emit(callback) {
      if (!active) return false;
      const promise = Promise.resolve(callback());
      // The original EventEmitter owns listener-error semantics. Observe only
      // its actual completion and prevent a floating rejected fixture Promise.
      promise.catch(() => {}); active.events.push(promise); return true;
    },
  });
}

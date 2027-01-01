/** Observe the existing native StagePanel write queue, not a replacement
 * scheduler. The native enqueue/patch/CAS/retry code owns every job. */
export function createGalWorkbenchJobs({ report }) {
  const pending = new Set(), failed = new Map(), history = [], running = new Map();
  let state = 'open', nextId = 0, current, barrier;
  const closed = () => Object.assign(new Error('DSHT_CLOSING'), { code: 'DSHT_CLOSING' });
  function run(record) {
    if (running.has(record.id)) return running.get(record.id);
    let result;
    try { result = record.submit(record.token); } catch (error) { result = Promise.reject(error); }
    const task = Promise.resolve(result).then(value => { failed.delete(record.id); return value; }, error => {
      failed.set(record.id, { ...record, error }); history.push({ id: record.id, error });
      try { report(error); } catch {} throw error;
    }).finally(() => { pending.delete(task); running.delete(record.id); });
    // Original enqueue attaches its own recovery catch even when a React menu
    // ignores the returned Promise. Observe this wrapper the same way, while
    // returning its unchanged rejection to callers and retaining the Error.
    void task.catch(() => {});
    pending.add(task); running.set(record.id, task); return task;
  }
  const observeRecovery = task => {
    pending.add(task);
    void task.then(() => pending.delete(task), () => pending.delete(task));
  };
  return {
    admit(submit) {
      if (state !== 'open') return Promise.reject(closed());
      return run({ id: ++nextId, token: {}, submit });
    },
    async execute(token, job) {
      // The original native queue is serial. A nested write must be queued by
      // that same enqueue function, not executed concurrently here.
      if (current) throw new Error('DSHT_GAL_WRITE_QUEUE_OVERLAP');
      current = token;
      try { return await job(); } finally { current = undefined; }
    },
    token: () => current,
    isOpen: () => state === 'open',
    observeRecovery,
    quiesce() {
      if (barrier) return barrier;
      state = 'draining';
      barrier = (async () => {
        while (pending.size) await Promise.allSettled([...pending]);
        state = 'frozen';
        if (failed.size) throw failed.values().next().value.error;
        return { drained: true };
      })();
      return barrier;
    },
    resume() {
      if (state !== 'frozen') throw new Error('DSHT_GAL_WORKBENCH_NOT_FROZEN');
      state = 'open'; barrier = undefined;
    },
    retryWrite(id) {
      if (state !== 'open') return Promise.reject(closed());
      const record = failed.get(id);
      if (!record) return Promise.reject(new Error('DSHT_GAL_WORKBENCH_WRITE_ID'));
      return run(record);
    },
    retire() {
      if (state !== 'frozen' || pending.size || failed.size) throw new Error('DSHT_GAL_WORKBENCH_NOT_DRAINED');
      state = 'retired';
    },
    getSnapshot: () => ({ state, pending: pending.size, failures: [...failed.values()].map(({ id, error }) => ({ id, error })), history }),
  };
}

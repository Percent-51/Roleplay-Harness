import { createPlayAdapter } from './adapter.mjs';
import { runtimeError } from '../adapter.mjs';

/** Cold candidate: reserve close synchronously, drain actual public reads,
 * then use the original save/flush/detach transaction. Does not alter native
 * busy checks, ACKs, tickets or any original operation journal. Not installed
 * into the frozen factory until its owner confirms a normal cold boundary. */
export function createQuiescentPlayAdapter(options, createAdapter = createPlayAdapter) {
  const adapter = createAdapter(options), reads = new Set();
  let closing = false;
  const blocked = () => runtimeError('DSHT_BUSY', '第三作品正在保存关闭，请等待原操作完成');
  const wrapped = { ...adapter,
    playRead(input) {
      if (closing) return Promise.reject(blocked());
      const task = Promise.resolve().then(() => adapter.playRead(input));
      reads.add(task);
      // Use both handlers rather than an ignored finally promise: a rejected
      // read still belongs to its caller and must not create an unhandled tail.
      task.then(() => reads.delete(task), () => reads.delete(task));
      return task;
    },
    async playClose(input) {
      if (closing) throw blocked();
      closing = true;
      try {
        // No new read can enter after the reservation. Existing requests keep
        // their actual response/error and finish before the old exclusive gate.
        await Promise.allSettled([...reads]);
        return await adapter.playClose(input);
      } finally { closing = false; }
    },
  };
  for (const name of ['playOpen', 'playSubmit', 'playAction', 'playCancel']) {
    wrapped[name] = input => closing ? Promise.reject(blocked()) : adapter[name](input);
  }
  return wrapped;
}

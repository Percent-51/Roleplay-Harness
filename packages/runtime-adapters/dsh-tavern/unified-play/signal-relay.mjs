/** Carry the original native follow stream to one authenticated execution doc.
 * Only latest runtime-work signals are retained; no event/settlement is made up.
 */
export function createScriptSignalRelay({ source, identify }) {
  const entries = new Map();
  function key(input) { return JSON.stringify([input.ticket, input.surfaceId, input.documentId]); }
  function start(input, sessionId) {
    const controller = new AbortController();
    const entry = { sessionId, controller, revision: 0, connected: false, latest: new Map(), error: null, ended: false };
    entries.set(key(input), entry);
    entry.done = (async () => {
      try {
        for await (const frame of source.follow([sessionId], controller.signal)) {
          if (controller.signal.aborted) break;
          if (frame.type === 'snapshot') { entry.latest.clear(); entry.connected = true; }
          else if (frame.type !== 'delta') throw new Error('DSHT_NATIVE_SIGNAL_FRAME');
          for (const signal of frame.type === 'snapshot' ? frame.signals : [frame.signal]) {
            if (signal.sessionId !== sessionId) throw new Error('DSHT_NATIVE_SIGNAL_IDENTITY');
            if (signal.kind === 'runtime-work') entry.latest.set(signal.kind, signal);
          }
          entry.revision++;
        }
        if (!controller.signal.aborted) throw new Error('原脚本信号流意外结束');
      } catch (error) {
        if (!controller.signal.aborted) entry.error = { code: error.code || 'DSHT_SCRIPT_SIGNAL', message: error.message };
      } finally { entry.ended = true; }
    })();
    return entry;
  }
  return {
    read(input) {
      const { sessionId } = identify(input);
      if (input.surfaceId !== '@native-execution') throw new Error('DSHT_SCRIPT_SIGNAL_DOCUMENT');
      let entry = entries.get(key(input));
      // Report the failure once before opening a successor stream. Reconnect
      // supplies a real original snapshot and onConnect wake-up, not fake work.
      if (entry?.error) { const error = entry.error; entries.delete(key(input)); return { error, connected: false, signals: [] }; }
      if (!entry || entry.ended) entry = start(input, sessionId);
      if (entry.sessionId !== sessionId) throw new Error('DSHT_VIEW_IDENTITY');
      return { revision: entry.revision, connected: entry.connected, signals: [...entry.latest.values()] };
    },
    async release(ticket) {
      const retired = [];
      for (const [id, entry] of entries) if (JSON.parse(id)[0] === ticket) {
        entries.delete(id); entry.controller.abort(); retired.push(entry.done);
      }
      await Promise.all(retired);
    },
    async dispose() {
      const retired = [...entries.values()]; entries.clear();
      for (const entry of retired) entry.controller.abort();
      await Promise.all(retired.map(entry => entry.done));
    },
  };
}

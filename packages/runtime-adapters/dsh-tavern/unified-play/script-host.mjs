/** Adapt the original Slash executor's small host interface, not its parser. */
export function createWorkScriptHost({ window, runtime, rpc, bridge, sessionId, track, report = () => {} }) {
  let draft = '', running = false, stopped = false;
  const listeners = new Set(), monitors = new Set();
  const publish = value => { running = value; for (const listener of listeners) listener(); };
  const input = { state: { getSnapshot: () => ({ draft }) }, setDraft(text) {
    draft = text; track(bridge('draft', { text }), 'script-draft').catch(() => {});
  } };
  const list = { getSnapshot: () => ({ byId: { [sessionId]: { running } }, current: sessionId }),
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); } };
  async function monitor(requestId) {
    while (!stopped) {
      const snapshot = await bridge('readNative');
      const records = snapshot.opening.records;
      const user = records.find(record => record.type === 'event' && record.event.type === 'user/message' &&
        record.event.data?.source?.rpcId === requestId)?.event;
      const start = user && records.findLast(record => record.type === 'event' && record.event.type === 'turn/start' && record.event.seq < user.seq)?.event;
      if (start) {
        publish(true);
        const end = records.find(record => record.type === 'event' && record.event.type === 'turn/end' && record.event.data.turn === start.data.turn);
        if (end) { publish(false); return; }
      }
      await new Promise(resolve => window.setTimeout(resolve, 200));
    }
  }
  const session = { async prompt(content, mode, attachments, suppliedId) {
    if (mode !== 'queue' || attachments != null || !Array.isArray(content) || content.some(part => part.type !== 'text')) {
      throw new Error('DSHT_NATIVE_PROMPT_SHAPE');
    }
    const requestId = suppliedId || window.crypto.randomUUID();
    const result = await bridge('submitNative', { requestId, text: content.map(part => part.text).join('') });
    if (result.accepted !== true) throw new Error('DSHT_NATIVE_PROMPT_NOT_ACCEPTED');
    const monitoring = monitor(requestId); monitors.add(monitoring);
    monitoring.catch(report).finally(() => monitors.delete(monitoring));
    return { ok: true };
  } };
  const ctx = { sessions: { scope: id => id === sessionId ? { sessionId } : null,
    binding: id => id === sessionId ? { session } : null, list },
    get: key => key === 'conversation' ? { input: { for: () => input } } : null };
  const execute = runtime.createTavernFrameSlashExecutor(ctx, window);
  return { execute: (line, id) => {
    if (id !== sessionId) throw new Error('DSHT_VIEW_IDENTITY');
    return track(execute(line, id), `script-command:${line}`);
  }, async refresh() { draft = (await bridge('status')).draft || ''; },
  stop() { stopped = true; listeners.clear(); } };
}

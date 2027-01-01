import { randomUUID } from 'node:crypto';

export const ST_CHAT_IPC = 'st-native-chat-private@1';
const failure = (code, message) => Object.assign(new Error(message), { code });
const own = (message, generation) => message?.contract === ST_CHAT_IPC && message.generation === generation;

/** A real child_process IPC channel. No HTTP fallback or automatic resend. */
export function createStChatIpcClient({ child, generation }) {
  if (typeof child?.send !== 'function' || typeof child?.on !== 'function' || !generation) throw new TypeError('same child IPC/generation required');
  const pending = new Map(); let state = 'open';
  const rejectAll = error => { for (const record of pending.values()) record.reject(error); pending.clear(); };
  const receive = message => {
    if (!own(message, generation) || message.type !== 'reply') return;
    const record = pending.get(message.id); if (!record) return;
    pending.delete(message.id);
    if (message.ok) record.resolve(message.value);
    else record.reject(Object.assign(new Error(message.error?.message ?? '原child IPC失败'), { code: message.error?.code, remote: true }));
  };
  const disconnected = () => rejectAll(failure('ST_CHAT_IPC_DISCONNECTED', '原child私有通道已断开'));
  child.on('message', receive); child.on('disconnect', disconnected); child.on('exit', disconnected);
  return Object.freeze({
    call(action, value) {
      if (state !== 'open') throw failure('ST_CHAT_IPC_RETIRED', '原child私有准入已关闭');
      const id = randomUUID();
      let resolve, reject; const result = new Promise((yes, no) => { resolve = yes; reject = no; });
      pending.set(id, { resolve, reject, result });
      try { child.send({ contract: ST_CHAT_IPC, generation, type: 'call', id, action, value }, error => { if (error && pending.delete(id)) reject(error); }); }
      catch (error) { pending.delete(id); reject(error); }
      return result;
    },
    beginRetire() { state = 'retiring'; },
    async flush() { const settled = await Promise.allSettled([...pending.values()].map(item => item.result)); const first = settled.find(item => item.status === 'rejected'); if (first) throw first.reason; },
    async retire() { this.beginRetire(); await this.flush(); child.removeListener('message', receive); child.removeListener('disconnect', disconnected); child.removeListener('exit', disconnected); state = 'closed'; },
    inspect: () => Object.freeze({ state, pending: pending.size }),
  });
}

/** Installed only by the fixed native child bootstrap, never a renderer route. */
export function installStChatIpcReceiver({ processChannel, generation, dispatch }) {
  if (typeof processChannel?.send !== 'function' || typeof dispatch !== 'function') throw new TypeError('actual private process IPC required');
  let state = 'open'; const pending = new Set();
  const receive = message => {
    if (!own(message, generation) || message.type !== 'call' || typeof message.id !== 'string') return;
    const send = reply => processChannel.send({ contract: ST_CHAT_IPC, generation, type: 'reply', id: message.id, ...reply });
    const lifecycle = ['beginRetire', 'flush', 'retire'].includes(message.action);
    if (state === 'closed' || (state !== 'open' && !lifecycle)) { send({ ok: false, error: { code: 'ST_CHAT_IPC_RETIRED', message: '原child私有准入已关闭' } }); return; }
    // Register before dispatch's first await.
    const operation = Promise.resolve().then(() => dispatch(message.action, message.value)); if (!lifecycle) pending.add(operation);
    operation.then(value => { pending.delete(operation); send({ ok: true, value }); }, error => { pending.delete(operation); send({ ok: false, error: { code: error?.code, message: error?.message ?? String(error) } }); });
  };
  processChannel.on('message', receive);
  return Object.freeze({ beginRetire() { state = 'retiring'; }, async flush() { const results = await Promise.allSettled([...pending]); const first = results.find(item => item.status === 'rejected'); if (first) throw first.reason; }, async retire() { this.beginRetire(); await this.flush(); processChannel.removeListener('message', receive); state = 'closed'; }, inspect: () => Object.freeze({ state, pending: pending.size }) });
}

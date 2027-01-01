import { Session, appendPluginRecord } from './vendor/deepseek-harness/esm/packages/core/session/src/index.mjs';
import { ReactLoopInbox, inboxProjectionDefinition } from './vendor/deepseek-harness/esm/packages/core/agent-loop/src/inbox.mjs';

export const LIVE_CHAT_DSH_VERSION = '0.2.3-alpha.3';

/** dsh 负责操作入队与领取；房间、状态 reducer 和模型调用仍由 LC 执行。 */
export function createDshLiveChatQueue({ state, readState, saveSession, sessionFilePath }) {
  if (typeof sessionFilePath !== 'string' || !sessionFilePath.trim())
    throw Object.assign(new Error('dshRuntime on 需要 sessionFilePath'), { code: 'SOCIAL_CHAT_INPUT' });
  if (typeof saveSession !== 'function')
    throw Object.assign(new Error('dshRuntime on 需要 saveSessionToFile 存储端口'), { code: 'SOCIAL_CHAT_INPUT' });
  const session = Session.create(state.sessionId);
  appendPluginRecord(session, 'plugin:live-chat/state', state);
  let projection = inboxProjectionDefinition.init();
  let operationSeq = 0, turn = 0, draining = false;
  let drainPromise = Promise.resolve(), backgroundError = null;
  const pending = new Map();
  const applyEvent = event => { projection = inboxProjectionDefinition.apply(projection, event); };
  const append = (type, data) => {
    const event = session.append(type, data);
    applyEvent(event);
    return event;
  };
  // Inbox 每次 splice 消费 Session 真正提交的事件，投影不预测未提交变化。
  const inbox = new ReactLoopInbox(() => projection, { append }, { emit() {} });

  async function checkpoint(filePath = sessionFilePath) {
    const current = readState();
    await saveSession(filePath, current, { dshStorage: 'on' });
    appendPluginRecord(session, 'plugin:live-chat/state', current);
    return current;
  }

  async function drain() {
    while (inbox.hasPending) {
      append('turn/start', { turn: ++turn });
      const [message] = inbox.claim('next-turn', turn);
      const job = pending.get(message.id);
      pending.delete(message.id);
      append('step/start', { turn, step: 1 });
      let value, operationError;
      try { value = await job.operation(); }
      catch (error) { operationError = error; }
      let persistenceError;
      try { if (job.persist) await checkpoint(); }
      catch (error) { persistenceError = error; }
      const error = operationError && persistenceError
        ? new AggregateError([operationError, persistenceError], 'LC 操作与存档均失败')
        : operationError ?? persistenceError;
      append('step/end', { turn, step: 1 });
      append('turn/end', { turn, reason: error
        ? { kind: 'error', error: { message: String(error.message ?? error), code: error.code ?? 'UNKNOWN' } }
        : { kind: 'completed' } });
      if (error) job.reject(error);
      else job.resolve(value);
    }
    draining = false;
  }

  function enqueue(operation, persist = true) {
    const id = `lc-operation:${++operationSeq}`;
    const promise = new Promise((resolve, reject) => {
      inbox.append('next-turn', { id, role: 'user', content: [{ type: 'text', text: 'LC operation' }] });
      pending.set(id, { operation, persist, resolve, reject });
    });
    if (!draining) {
      draining = true;
      drainPromise = Promise.resolve().then(drain);
    }
    return promise;
  }

  return {
    enqueue,
    saveSessionToFile: filePath => enqueue(() => checkpoint(filePath), false),
    checkpointAfterSwitch() {
      enqueue(() => {}).then(() => { backgroundError = null; }, error => { backgroundError = error; });
    },
    async flush() {
      await drainPromise;
      if (backgroundError) throw backgroundError;
      return readState();
    },
    inspect: () => ({ version: LIVE_CHAT_DSH_VERSION, sessionId: session.id, eventCount: session.seq,
      queuedOperations: inbox.nextTurn.length, running: draining }),
  };
}

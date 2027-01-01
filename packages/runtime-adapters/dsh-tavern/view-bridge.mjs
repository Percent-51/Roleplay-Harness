import { randomUUID } from 'node:crypto';
import { runtimeError } from './adapter.mjs';

export function createViewBridge({ timeoutMs = 45000 } = {}) {
  let active = null;
  const sleep = () => new Promise(resolve => setTimeout(resolve, 25));
  function current(ticket) {
    if (!active || active.ticket !== ticket) throw runtimeError('DSHT_STALE_VIEW', '原生界面票据已过期');
    return active;
  }
  async function wait(ticket, predicate) {
    const end = Date.now() + timeoutMs;
    do {
      const view = current(ticket);
      if (view.error) throw runtimeError(view.error.code || 'DSHT_BROWSER', view.error.message || '原生浏览器操作失败', true);
      const result = predicate(view);
      if (result) return result;
      await sleep();
    } while (Date.now() < end);
    throw runtimeError('DSHT_BRIDGE_TIMEOUT', '等待原生界面回执超时；保留当前界面后可重试', true);
  }
  return {
    issue(identity) {
      const ticket = randomUUID();
      active = { ...identity, ticket, documentId: null, retired: new Set(), ready: false, error: null,
        command: { id: randomUUID(), kind: 'locate', ...identity }, acknowledged: null };
      return { ticket };
    },
    attach({ ticket, documentId }) {
      const view = current(ticket);
      if (!documentId || view.retired.has(documentId)) throw runtimeError('DSHT_STALE_DOCUMENT', '原生文档已移交到新页面');
      if (view.documentId !== documentId) {
        if (view.documentId) view.retired.add(view.documentId);
        view.documentId = documentId; view.ready = false; view.error = null; view.acknowledged = null;
        view.command = { id: randomUUID(), kind: 'locate', workId: view.workId, sessionId: view.sessionId, nativeSessionId: view.nativeSessionId, intent: view.intent };
      }
      return { ok: true };
    },
    poll({ ticket, documentId }) {
      const view = current(ticket);
      if (view.documentId !== documentId) throw runtimeError('DSHT_STALE_DOCUMENT', '原生文档已移交到新页面');
      return { command: view.acknowledged === view.command.id ? null : view.command };
    },
    acknowledge({ ticket, documentId, commandId, result, error }) {
      const view = current(ticket);
      if (view.documentId !== documentId || view.command.id !== commandId) throw runtimeError('DSHT_STALE_DOCUMENT', '拒绝过期原生文档回执');
      if (error) {
        view.error = error;
        if (error.code === 'DSHT_OPENING_CANCELLED') view.intent = 'cancelled';
        return { ok: true };
      }
      if (result?.nativeSessionId !== view.nativeSessionId || result?.workId !== view.workId) throw runtimeError('DSHT_VIEW_IDENTITY', '原生文档回执身份不匹配');
      view.acknowledged = commandId;
      if (view.command.kind === 'locate') view.ready = true;
      return { ok: true };
    },
    authorizeDetach({ ticket, documentId, commandId }) {
      const view = current(ticket);
      if (view.documentId !== documentId || view.command.id !== commandId || view.command.kind !== 'close') throw runtimeError('DSHT_STALE_DOCUMENT', '关闭等待已取消或文档已移交，不能脱离界面');
      return { allowed: true };
    },
    revoke({ ticket }) {
      const view = current(ticket);
      if (view.documentId) throw runtimeError('DSHT_VIEW_ATTACHED', '已附着原生管理必须保存脱离，不能直接撤销');
      active = null;
      return { status: 'closed' };
    },
    async confirm({ ticket }) {
      return wait(ticket, view => view.ready && { workId: view.workId, sessionId: view.sessionId, status: 'ready' });
    },
    async close({ ticket }) {
      const view = current(ticket);
      view.error = null;
      view.command = { id: randomUUID(), kind: 'close', workId: view.workId, sessionId: view.sessionId, nativeSessionId: view.nativeSessionId, intent: view.intent };
      view.acknowledged = null;
      const commandId = view.command.id;
      try { await wait(ticket, current => current.acknowledged === commandId); }
      catch (error) {
        if (active === view && view.command.id === commandId) {
          view.command = { id: randomUUID(), kind: 'hold' }; view.acknowledged = view.command.id;
        }
        throw error;
      }
      active = null;
      return { status: 'closed' };
    },
    get active() { return active ? { workId: active.workId, sessionId: active.sessionId, nativeSessionId: active.nativeSessionId, ticket: active.ticket, attached: Boolean(active.documentId) } : null; },
  };
}

import { memoryV2ScopeKey } from '../../../memory-service/v2/scope.mjs';
import { checkedSchema, fields, freeze, required, safeJson, uiError, validatePayload } from './protocol.mjs';

export function createControlledActionBridge({ scope, actions, dispatch, assertAccess, readRevision, preserveErrors = false, onDiagnostic = () => {} } = {}) {
  memoryV2ScopeKey(scope);
  if (!Array.isArray(actions) || typeof dispatch !== 'function' || typeof assertAccess !== 'function' || typeof readRevision !== 'function')
    throw uiError('CUSTOM_UI_ACTION_BINDING', '须提供声明动作、原权限与真实后台 dispatch');
  const identity = freeze(safeJson(scope, true)), catalogue = new Map(), requests = new Map(), pending = new Map(); let retired = false;
  for (const action of actions) {
    fields(action, ['id', 'label', 'inputSchema']); required(action.id, 'action.id');
    if (!/^[a-z][a-z0-9_.:-]{0,95}$/i.test(action.id) || catalogue.has(action.id)) throw uiError('CUSTOM_UI_ACTION_BINDING', '动作 ID 无效或重复');
    catalogue.set(action.id, freeze({ id: action.id, label: required(action.label, 'action.label'), inputSchema: checkedSchema(action.inputSchema) }));
  }
  const report = error => { try { onDiagnostic(error); } catch { /* Diagnostics do not determine a program action. */ } };
  return Object.freeze({
    scope: identity,
    hasAction: id => catalogue.has(id),
    declarations: () => [...catalogue.values()],
    invoke(input) {
      if (retired) throw uiError('CUSTOM_UI_RETIRED', '动作桥已撤销');
      fields(input, ['actionId', 'payload', 'requestId', 'expectedRevision', 'signal']);
      const action = catalogue.get(input.actionId); if (!action) throw uiError('CUSTOM_UI_ACTION_UNDECLARED', '动作未由宿主声明');
      const payload = validatePayload(action.inputSchema, input.payload), requestId = required(input.requestId, 'requestId');
      if (requests.has(requestId) || pending.has(requestId)) throw uiError('CUSTOM_UI_ACTION_DUPLICATE', '该动作已在途或已接纳，不自动重投');
      if (!Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0) throw uiError('CUSTOM_UI_REVISION', '动作需要当前真实 revision');
      const expectedRevision = input.expectedRevision;
      const signal = input.signal, abort = new AbortController(), forward = () => abort.abort();
      signal?.addEventListener('abort', forward, { once: true }); if (signal?.aborted) forward();
      const task = Promise.resolve().then(async () => {
        let admitted = false;
        try {
          abort.signal.throwIfAborted();
          const request = freeze({ scope: identity, actionId: action.id, payload, requestId, expectedRevision });
          let allowed;
          try { allowed = await assertAccess(request); } catch (error) { report(error); throw uiError('CUSTOM_UI_ACTION_DENIED', '原后台权限核验失败'); }
          if (allowed === false) throw uiError('CUSTOM_UI_ACTION_DENIED', '原后台未授权该动作');
          if (retired) throw uiError('CUSTOM_UI_RETIRED', '动作桥已撤销'); abort.signal.throwIfAborted();
          let revision;
          try { revision = readRevision(); } catch (error) { report(error); throw uiError('CUSTOM_UI_REVISION', '原后台当前状态读取失败'); }
          if (revision !== expectedRevision) throw uiError('CUSTOM_UI_REVISION', '状态已更新，请读取当前状态后再操作');
          requests.set(requestId, 'accepted'); admitted = true;
          let result;
          try { result = await dispatch({ ...request, signal: abort.signal }); }
          catch (error) { report(error); if (preserveErrors) throw error;
            throw Object.assign(uiError('CUSTOM_UI_ACTION_FAILED', '原动作失败，请在主界面核对结果'), { unknown: true }); }
          if (!['applied','completed'].includes(result?.status)) throw Object.assign(uiError('CUSTOM_UI_ACTION_UNKNOWN', '原后台尚未确认动作完成'), { unknown: true });
          requests.set(requestId, 'completed');
          return freeze({ requestId, status: result.status, ...(result.result === undefined ? {} : { result: safeJson(result.result) }) });
        } catch (error) {
          report(error);
          if (preserveErrors) throw error;
          if (/^CUSTOM_UI_[A-Z_]+$/.test(error?.code ?? '')) throw error;
          throw Object.assign(uiError('CUSTOM_UI_ACTION_FAILED', '原动作失败，请在主界面核对结果'), admitted || error?.unknown === true ? { unknown: true } : {});
        } finally { signal?.removeEventListener('abort', forward); pending.delete(requestId); }
      });
      pending.set(requestId, { task, abort }); void task.catch(() => {}); return task;
    },
    async retire() { retired = true; for (const row of pending.values()) row.abort.abort(); await Promise.allSettled([...pending.values()].map(row => row.task)); },
  });
}

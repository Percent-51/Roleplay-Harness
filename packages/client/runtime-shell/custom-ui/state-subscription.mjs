import { memoryV2ScopeKey } from '../../../memory-service/v2/scope.mjs';
import { fields, freeze, object, privateKey, safeJson, uiError } from './protocol.mjs';

const defaults = Object.fromEntries(['money','inventory','time','location','messages','relationships','status'].map(key => [key, [key]]));
export function createStateSubscription({ scope, readSnapshot, subscribeState, publicFields = defaults, onDiagnostic = () => {} } = {}) {
  memoryV2ScopeKey(scope);
  if (typeof readSnapshot !== 'function' || typeof subscribeState !== 'function') throw uiError('CUSTOM_UI_STATE_BINDING', '须连接原后台快照与订阅');
  const hostProjected = publicFields === 'host-projected';
  if (!hostProjected && (!object(publicFields) || Object.entries(publicFields).some(([key, path]) => privateKey(key) || !Array.isArray(path) || !path.length ||
    path.some(part => typeof part !== 'string' || !part || privateKey(part))))) throw uiError('CUSTOM_UI_STATE_BINDING', '须提供宿主受权的公开字段投影');
  const identity = freeze(safeJson(scope, true)), projection = structuredClone(publicFields), listeners = new Set();
  let snapshot = freeze({ scope: identity, revision: null, values: {} }), disposed = false, unsubscribe, connecting;
  const report = error => { try { onDiagnostic(error); } catch { /* Observer errors cannot alter committed state. */ } };
  const disconnect = () => {
    const cancel = unsubscribe; unsubscribe = undefined;
    try { cancel?.(); } catch (error) { report(error); }
  };
  const commit = input => {
    if (disposed) return;
    fields(input, ['revision', 'state']);
    if (!Number.isSafeInteger(input.revision) || input.revision < 0 || !object(input.state)) throw uiError('CUSTOM_UI_STATE_INPUT', '须提供真实提交 revision 与 state');
    if (snapshot.revision !== null && input.revision <= snapshot.revision) return;
    const values = hostProjected ? safeJson(input.state) : {};
    for (const [key, path] of hostProjected ? [] : Object.entries(projection)) {
      let value = input.state;
      for (const part of path) { value = object(value) && Object.hasOwn(value, part) ? value[part] : undefined; }
      if (value !== undefined) { const safe = safeJson(value); if (safe !== undefined) values[key] = safe; }
    }
    const set = Object.fromEntries(Object.entries(values).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(snapshot.values[key])));
    const remove = Object.keys(snapshot.values).filter(key => !Object.hasOwn(values, key)), baseRevision = snapshot.revision;
    snapshot = freeze({ scope: identity, revision: input.revision, values });
    const event = freeze({ type: 'state-update', revision: input.revision, baseRevision, set, remove });
    for (const listener of listeners) { try { listener(snapshot, event); } catch (error) { report(error); } }
  };
  return Object.freeze({
    getSnapshot: () => snapshot,
    subscribe(listener) {
      if (disposed) throw uiError('CUSTOM_UI_RETIRED', '状态订阅已撤销');
      if (typeof listener !== 'function') throw uiError('CUSTOM_UI_INPUT', '订阅须提供回调');
      listeners.add(listener); return () => listeners.delete(listener);
    },
    connect() {
      if (disposed) return Promise.reject(uiError('CUSTOM_UI_RETIRED', '状态订阅已撤销'));
      if (connecting) return connecting;
      const task = (async () => {
        try {
          const cancel = subscribeState(input => { try { commit(input); } catch (error) { report(error); } });
          if (typeof cancel !== 'function') throw uiError('CUSTOM_UI_STATE_BINDING', '后台订阅须返回解除函数');
          unsubscribe = cancel;
          const initial = await readSnapshot(); if (!disposed) commit(initial);
        } catch (error) { disconnect(); report(error); throw uiError('CUSTOM_UI_STATE_READ', '原后台状态连接失败，请检查当前连接'); }
        if (disposed) disconnect();
        return snapshot;
      })();
      connecting = task; void task.catch(() => { if (connecting === task) connecting = undefined; }); return task;
    },
    dispose() { if (disposed) return; disposed = true; listeners.clear(); disconnect(); },
  });
}

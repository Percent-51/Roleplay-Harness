const supported = new Set(['rph', 'dsh-tavern', 'sillytavern']);
const audience = 'public-narrative';
const identityKeys = ['runtimeId', 'workId', 'sessionId'];
const sameDocumentOperations = new Set(['playSubmit', 'playAction', 'playCancel']);
const hasId = value => typeof value === 'string' && Boolean(value.trim());
const sameScope = (scope, binding, branchId) => hasId(scope?.branchId)
  && identityKeys.every(key => scope[key] === binding[key]) && (branchId === undefined || scope.branchId === branchId);

function checkedReply(operation, value, binding, status) {
  if (operation === 'sources' && sameScope(value?.scope, binding, status.scope.branchId)) {
    if (value.consentRevision !== status.revision) {
      throw Object.assign(new Error('授权已改变，请读取当前会话后重新查看记忆。'), { code: 'MEMORY_CONTROL_CHANGED' });
    }
    if (Array.isArray(value.items) && value.items.every(item => sameScope(item?.ref, binding, status.scope.branchId)
      && item.active === true && item.audience === audience)) return value;
  } else if (operation !== 'sources' && sameScope(value?.scope, binding, status?.scope.branchId)
    && typeof value.enabled === 'boolean' && value.audience === (value.enabled ? audience : null)
    && Number.isSafeInteger(value.revision) && value.revision >= 0) return value;
  throw Object.assign(new Error('记忆回执不属于当前会话或格式不符，请读取当前会话。'), { code: 'INVALID_MEMORY_CONTROL_REPLY' });
}

/** 临时面板绑定；宿主仍拥有授权、来源及写入。 */
export function bindPlayerMemoryActions({ controller, service, render }) {
  if (!service?.runtimeIds.some(id => supported.has(id))) return undefined;
  let view, key, disposed = false;
  const publish = next => { view = Object.freeze(next); render(view); };
  const bindingOf = () => {
    const { play, stale, playOperation } = controller.getSnapshot();
    if (stale || (playOperation && !sameDocumentOperations.has(playOperation)) || !play || !supported.has(play.runtimeId) || !service.runtimeIds.includes(play.runtimeId)
      || play.readiness === 'mounting' || (play.runtimeId === 'dsh-tavern' && play.memoryControl?.state !== 'ready')) return null;
    const { runtimeId, workId, sessionId, revision } = play;
    if (![workId, sessionId, revision].every(hasId)) return null;
    return Object.freeze({ runtimeId, workId, sessionId, revision });
  };
  const sync = () => {
    const binding = bindingOf(), next = JSON.stringify(binding);
    if (key === next) return;
    key = next;
    publish({ binding, operation: null, status: null, sources: null, error: null });
  };
  const unsubscribe = controller.subscribe(sync);
  sync();

  const owns = expected => !disposed && view === expected && JSON.stringify(bindingOf()) === key;

  async function request(expected, operation, enabled) {
    // 同一次 pointer/click 或异步 UI 回调不能把旧会话的选择重绑到新会话。
    if (!owns(expected) || !view.binding || view.operation || view.error) return false;
    if (operation === 'sources' && view.status?.enabled !== true) return false;
    if (operation === 'setEnabled' && (!view.status || typeof enabled !== 'boolean' || view.status.enabled === enabled)) return false;
    const { binding, status } = view;
    const pending = { binding, operation, status: operation === 'sources' || operation === 'setEnabled' ? status : null, sources: null, error: null };
    publish(pending);
    if (!owns(pending)) return false;
    let value;
    try {
      value = await (operation === 'setEnabled' ? service.setEnabled({ ...binding, enabled,
        audience: enabled ? audience : null, expectedConsentRevision: status.revision }) : service[operation](binding));
      if (!owns(pending)) return false;
      value = checkedReply(operation, value, binding, operation === 'status' ? null : status);
    } catch (error) {
      if (owns(pending)) publish({ ...pending, operation: null, status: null, error });
      return false;
    }
    publish({ ...pending, operation: null, status: operation === 'sources' ? status : value,
      sources: operation === 'sources' ? value : null });
    return true;
  }

  async function readCurrent(expected) {
    if (!owns(expected) || !view.binding || view.operation || !view.error) return false;
    const pending = { ...view, operation: 'readCurrent' };
    publish(pending);
    if (!owns(pending)) return false;
    // 原 controller 拥有读取失败及换档；这里不重派授权，也不从新快照猜测玩家意图。
    const ok = await controller.read();
    if (owns(pending)) publish({ ...pending, operation: null, error: ok ? null : pending.error });
    return ok;
  }

  return {
    getSnapshot: () => view,
    read: expected => request(expected, 'status'),
    readCurrent,
    listSources: expected => request(expected, 'sources'),
    setEnabled: (expected, enabled) => request(expected, 'setEnabled', enabled),
    dispose() { disposed = true; unsubscribe(); },
  };
}

// Browser-safe interaction SDK; transport belongs to the existing authenticated host.
const fail = (code, message) => { throw Object.assign(new Error(message), { code }); };
const clone = value => structuredClone(value);
const bindingKeys = ['workId', 'workVersion', 'instanceId', 'surfaceId'];

export function createWorkUiClient({ binding, actions, views, transport, makeId = () => crypto.randomUUID() }) {
  if (!binding || bindingKeys.some(key => typeof binding[key] !== 'string' || !binding[key].trim()) || Object.keys(binding).length !== bindingKeys.length)
    fail('WORK_UI_BINDING_INVALID', '作品界面须绑定作品、版本、实例与表面');
  const fixed = clone(binding), actionIds = new Set(actions), viewIds = new Set(views);
  const pending = new Map();
  function envelope(value) {
    if (!value?.binding || Object.keys(value.binding).length !== bindingKeys.length || bindingKeys.some(key => value.binding[key] !== fixed[key]))
      fail('WORK_UI_BINDING_MISMATCH', '返回结果不属于当前作品界面');
    return value;
  }
  function reconcile(requestId, outcome) {
    envelope(outcome);
    if (outcome.requestId !== requestId || !['unknown', 'accepted', 'completed', 'failed', 'cancelled'].includes(outcome.status))
      fail('WORK_UI_OUTCOME_INVALID', '返回结果与原动作请求不一致');
    if (['completed', 'failed', 'cancelled'].includes(outcome.status)) pending.delete(requestId);
    return clone(outcome);
  }
  return {
    async read(viewId) {
      if (!viewIds.has(viewId)) fail('WORK_UI_VIEW_DENIED', '此界面没有该读面');
      const value = envelope(await transport.read({ binding: clone(fixed), viewId }));
      if (value.viewId !== viewId || !Number.isSafeInteger(value.version) || value.version < 0) fail('WORK_UI_VIEW_INVALID', '读面版本或身份不一致');
      return clone(value);
    },
    async act(actionId, args) {
      if (!actionIds.has(actionId)) fail('WORK_UI_ACTION_DENIED', '此界面没有该动作');
      // Keep the operation before transport. A lost acknowledgement never causes resubmission.
      const requestId = makeId(), operationId = makeId();
      const request = { binding: clone(fixed), requestId, operation: { id: operationId, actionId, args: clone(args) } };
      pending.set(requestId, request);
      try { return reconcile(requestId, await transport.submit(clone(request))); }
      catch (cause) {
        const error = Object.assign(new Error('动作回执未确认，请查询原请求。', { cause }), { code: 'WORK_UI_ACK_UNKNOWN', requestId, operationId });
        throw error;
      }
    },
    async recover(requestId) {
      return reconcile(requestId, await transport.readRequest({ binding: clone(fixed), requestId }));
    },
    pending: () => [...pending.values()].map(clone),
  };
}

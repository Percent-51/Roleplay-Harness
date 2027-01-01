// Read-only AG-UI event payloads; the existing authenticated host owns actions and streaming.
const copy = value => structuredClone(value);
const fail = (code, message) => { throw Object.assign(new Error(message), { code }); };
const bindingKeys = ['workId', 'workVersion', 'instanceId', 'surfaceId'];
const identity = value => typeof value === 'string' && value.trim();

export function createWorkUiEventSnapshot({ binding, client, viewIds, readPublicFrame }) {
  if (!binding || bindingKeys.some(key => !identity(binding[key])) || Object.keys(binding).length !== bindingKeys.length ||
      typeof client?.read !== 'function' || typeof readPublicFrame !== 'function' || !Array.isArray(viewIds) || !viewIds.length ||
      viewIds.some(id => !identity(id)) || new Set(viewIds).size !== viewIds.length)
    fail('WORK_UI_SNAPSHOT_INVALID', '须有固定作品表面、原获准client/view及公开头读取');
  const fixed = copy(binding), selected = [...viewIds];
  function check(value) {
    if (!value?.binding || Object.keys(value.binding).length !== bindingKeys.length || bindingKeys.some(key => value.binding[key] !== fixed[key]))
      fail('WORK_UI_BINDING_MISMATCH', '快照不属于当前作品实例和表面');
    if (!Number.isSafeInteger(value.version) || value.version < 0) fail('WORK_UI_SNAPSHOT_INVALID', '公开读取须有有效提交版本');
  }
  return { async read({ requestId } = {}) {
    if (requestId !== undefined && !identity(requestId)) fail('WORK_UI_SNAPSHOT_INVALID', '查询须保持原requestId');
    const frame = copy(await readPublicFrame());check(frame);
    if (typeof frame.openingText !== 'string' || !Array.isArray(frame.conversation)) fail('WORK_UI_SNAPSHOT_INVALID', '须为原公开首次正文和完整已提交会话');
    const messages = [{ id: JSON.stringify(['opening', fixed.workId, fixed.workVersion, fixed.instanceId]), role: 'assistant', content: frame.openingText }];
    const turns = new Set(), requests = new Set();
    for (const turn of frame.conversation) {
      if (!identity(turn?.turnId) || !identity(turn.requestId) || typeof turn.text !== 'string' || typeof turn.input?.text !== 'string' ||
          turns.has(turn.turnId) || requests.has(turn.requestId)) fail('WORK_UI_SNAPSHOT_INVALID', '公开会话须保持真实且不同的turn/request身份');
      turns.add(turn.turnId);requests.add(turn.requestId);
      messages.push({ id: JSON.stringify(['user', fixed.workId, fixed.workVersion, fixed.instanceId, turn.turnId]), role: 'user', content: turn.input.text },
        { id: JSON.stringify(['assistant', fixed.workId, fixed.workVersion, fixed.instanceId, turn.turnId]), role: 'assistant', content: turn.text });
    }
    const values = await Promise.all(selected.map(viewId => client.read(viewId)));
    for (const [index, view] of values.entries()) {
      check(view);
      if (view.viewId !== selected[index]) fail('WORK_UI_SNAPSHOT_INVALID', '返回读面与原选择不一致');
      if (view.version !== frame.version) fail('WORK_UI_SNAPSHOT_CHANGED', '正文与UI读取跨了提交头，请沿原刷新再读取，不重发动作');
    }
    const state = { binding: copy(fixed), version: frame.version, views: values.map(view => ({ viewId: view.viewId, data: copy(view.data) })) };
    return { binding: copy(fixed), version: frame.version, events: [
      { type: 'STATE_SNAPSHOT', snapshot: state },
      { type: 'MESSAGES_SNAPSHOT', messages },
      { type: 'CUSTOM', name: 'cooperative.ui.committed-snapshot', value: { binding: copy(fixed), version: frame.version,
        requestId: requestId ?? null, businessCommitted: requestId === undefined ? null : requests.has(requestId) } },
    ] };
  } };
}

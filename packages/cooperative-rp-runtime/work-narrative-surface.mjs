import { copy, fail, keys, text } from './protocol.mjs';
import { types } from 'node:util';

// Reject asynchronous callback data without leaving native rejections unhandled.
function settleInvalidPromises(value, seen = new Set()) {
  if (!value || !['object', 'function'].includes(typeof value) || seen.has(value)) return false;
  seen.add(value);
  if (types.isPromise(value)) { Promise.prototype.then.call(value, undefined, () => {});return true; }
  let found = false;
  const descriptors = Object.getOwnPropertyDescriptors(value);
  for (const key of Reflect.ownKeys(descriptors))
    if (Object.hasOwn(descriptors[key], 'value')) found = settleInvalidPromises(descriptors[key].value, seen) || found;
  return found;
}
function synchronous(value) {
  if (settleInvalidPromises(value)) fail('WORK_NARRATIVE_SURFACE_ASYNC_INVALID', '作品界面映射须同步返回JSON，不支持Promise');
  return value;
}

// Trusted host facade: UI choice -> original player input. No new world state or program execution.
export function createWorkNarrativeSurface({ runtime, surfaceId, actions, views }) {
  text(surfaceId, 'narrativeSurface.surfaceId');
  if (typeof runtime?.read !== 'function' || typeof runtime?.readPublicFrame !== 'function' ||
      typeof runtime?.submit !== 'function' || typeof runtime?.readRequests !== 'function')
    fail('WORK_NARRATIVE_SURFACE_INVALID', '须有原运行器公开读、提交和请求恢复入口');
  const identity = runtime.read();
  const binding = { workId: identity.workId, workVersion: identity.workVersion, instanceId: identity.instanceId, surfaceId };
  for (const value of Object.values(binding)) text(value, 'narrativeSurface.binding');
  const actionMap = new Map(), viewMap = new Map();
  if (!Array.isArray(actions) || !Array.isArray(views)) fail('WORK_NARRATIVE_SURFACE_INVALID', '须声明动作与公开读面');
  for (const row of actions) {
    keys(row, ['id', 'title', 'resolveInput'], 'narrativeSurface.action');text(row.id, 'action.id');text(row.title, 'action.title');
    if (actionMap.has(row.id) || typeof row.resolveInput !== 'function') fail('WORK_NARRATIVE_SURFACE_INVALID', '动作重复或缺受信输入映射');
    actionMap.set(row.id, { ...row });
  }
  for (const row of views) {
    keys(row, ['id', 'project'], 'narrativeSurface.view');text(row.id, 'view.id');
    if (viewMap.has(row.id) || typeof row.project !== 'function') fail('WORK_NARRATIVE_SURFACE_INVALID', '读面重复或缺公开投影');
    viewMap.set(row.id, { ...row });
  }
  // This new recoverable surface requires the original request journal; no second UI journal.
  runtime.readRequests();
  function checkBinding(value) {
    keys(value, Object.keys(binding), 'narrativeSurface.binding');
    if (Object.keys(value).length !== Object.keys(binding).length || Object.keys(binding).some(key => value[key] !== binding[key]))
      fail('WORK_UI_BINDING_MISMATCH', '界面不属于当前作品实例和表面');
  }
  function readPublicFrame() {
    const frame = copy(runtime.readPublicFrame());
    return { binding: copy(binding), ...frame };
  }
  const transport = {
    async read(value) {
      keys(value, ['binding', 'viewId'], 'narrativeSurface.read');checkBinding(value.binding);
      const view = viewMap.get(value.viewId);
      if (!view) fail('WORK_UI_VIEW_DENIED', '此界面没有该读面');
      const frame = readPublicFrame(), data = copy(synchronous(view.project(copy(frame))));
      return { binding: copy(binding), viewId: value.viewId, version: frame.version, data };
    },
    async submit(value) {
      keys(value, ['binding', 'requestId', 'operation'], 'narrativeSurface.submit');checkBinding(value.binding);text(value.requestId, 'requestId');
      keys(value.operation, ['id', 'actionId', 'args'], 'narrativeSurface.operation');text(value.operation.id, 'operation.id');
      const action = actionMap.get(value.operation.actionId);
      if (!action) fail('WORK_UI_ACTION_DENIED', '此界面没有该动作');
      const input = synchronous(action.resolveInput(copy(value.operation.args)));
      keys(input, ['text', 'communications'], 'narrativeSurface.input');text(input.text, 'input.text');
      const result = await runtime.submit(copy(input), { requestId: value.requestId });
      return { binding: copy(binding), requestId: value.requestId, status: 'completed', version: result.receipt.version };
    },
    async readRequest(value) {
      keys(value, ['binding', 'requestId'], 'narrativeSurface.readRequest');checkBinding(value.binding);text(value.requestId, 'requestId');
      const committed = runtime.readPublicFrame().conversation.some(row => row.requestId === value.requestId);
      const row = committed ? undefined : runtime.readRequests().requests.find(row => row.requestId === value.requestId);
      const observed = committed ? 'completed' : row?.status ?? 'unknown';
      const status = observed === 'running' ? 'accepted' : observed === 'succeeded' ? 'completed' : observed;
      return { binding: copy(binding), requestId: value.requestId, status };
    },
  };
  return { binding: copy(binding), actions: [...actionMap.keys()], views: [...viewMap.keys()], transport, readPublicFrame };
}

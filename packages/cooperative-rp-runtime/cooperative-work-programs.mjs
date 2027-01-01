import { beginWorkProgramTurn } from './engine/work-program-turn.mjs';
import { productRows, PRODUCT_REF_RULE } from './program-product-identity.mjs';
import { isDeepStrictEqual, types } from 'node:util';
import { readonlyJson } from '../../harness-v1/execution-coordinator.mjs';
import { copy, fail, ids, keys, text } from './protocol.mjs';

export const WORK_PROGRAM_ROLE = 'work-program';
export const WORK_PROGRAM_RULE = '执行当前已接纳operationId的纯程序工具；不调用模型，不提交状态。';
const HOST_RULE = 'workProgram提供本作声明的纯程序动作和获准读面。新轮初始规划可返回'
  +' {"kind":"work_program","actionId":"声明ID","args":{},"accepted":true,"basis":"原输入与当前世界允许该动作的依据"}。'
  +'UI已给operation时只能原样选actionId/args，不扩玩家授权；不能执行可给accepted:false并写basis说明原因。'
  +'自然输入按原意选择同一动作，不自行增加额外操作。程序结果未采用前不是事实；返回后按Materials安排人物反应和正文。'
  +'礼物出现不等于本人接受、知道幕后或关系升温。程序不改世界时钟或位置；这类复合行动沿原裁决链。';

function settleInvalidPromises(value, seen = new Set()) {
  if (!value || !['object', 'function'].includes(typeof value) || seen.has(value)) return false;
  seen.add(value);
  if (types.isPromise(value)) {
    Promise.prototype.then.call(value, undefined, () => {});
    return true;
  }
  let found = false;
  // Only inspect data properties; validation must not execute accessors.
  const descriptors = Object.getOwnPropertyDescriptors(value);
  for (const key of Reflect.ownKeys(descriptors)) {
    const descriptor = descriptors[key];
    if (Object.hasOwn(descriptor, 'value')) found = settleInvalidPromises(descriptor.value, seen) || found;
  }
  return found;
}

// Static trusted host composition, not a JavaScript admission boundary or another runtime.
export function createCooperativeWorkPrograms({ programs, initialState, surfaces, roleViews = {}, actorResponses = {}, lifecycle, adoptedPrograms, productOutputs, projectReceipt, contextRecall }) {
  if (!programs?.declaration || typeof programs.begin !== 'function' || typeof programs.read !== 'function' ||
      typeof projectReceipt !== 'function') fail('WORK_PROGRAM_INVALID', '缺受信作品程序或结果投影');
  const declaration = copy(programs.declaration), initial = copy(initialState);
  const actions = new Map(declaration.actions.map(row => [row.id, row]));
  const responses = new Map((declaration.responses ?? []).map(row => [row.id, row])), responders = copy(actorResponses);
  if (adoptedPrograms && (!adoptedPrograms.declaration || typeof adoptedPrograms.forActor !== 'function' ||
      typeof adoptedPrograms.validate !== 'function' || typeof adoptedPrograms.begin !== 'function'))
    fail('WORK_UPDATE_INVALID', '缺受信采用程序能力');
  keys(responders, Object.keys(responders), 'actorResponses');
  for (const selected of Object.values(responders)) {
    ids(selected, 'actorResponses');
    if (selected.some(id => !responses.has(id))) fail('WORK_PROGRAM_INVALID', '人物引用未声明的程序回应');
  }
  const views = new Set(declaration.views.map(row => row.id));
  if (!Array.isArray(surfaces)) fail('WORK_PROGRAM_INVALID', '须声明界面权限');
  const surfaceMap = new Map();
  for (const row of copy(surfaces)) {
    keys(row, ['id', 'actions', 'views'], 'workSurface'); text(row.id, 'surface.id');
    ids(row.actions, 'surface.actions'); ids(row.views, 'surface.views');
    if (surfaceMap.has(row.id) || row.actions.some(id => !actions.has(id)) || row.views.some(id => !views.has(id)))
      fail('WORK_PROGRAM_INVALID', '表面重复或引用未声明能力');
    surfaceMap.set(row.id, row);
  }
  const readers = copy(roleViews);
  keys(readers, ['host', 'adjudicate', 'narrate', 'actors'], 'roleViews');
  for (const role of ['host', 'adjudicate', 'narrate']) validateViews(readers[role] ?? []);
  keys(readers.actors ?? {}, Object.keys(readers.actors ?? {}), 'roleViews.actors');
  for (const selected of Object.values(readers.actors ?? {})) validateViews(selected);
  for (const action of actions.values()) {
    text(action.title, 'action.title'); text(action.description, 'action.description');
  }
  let cyclePolicy, onRebirth;
  if (lifecycle !== undefined) {
    keys(lifecycle, ['id', 'version', 'onRebirth'], 'workProgram.lifecycle');
    text(lifecycle.id, 'lifecycle.id');text(lifecycle.version, 'lifecycle.version');
    if (typeof lifecycle.onRebirth !== 'function') fail('WORK_PROGRAM_INVALID', '生命周期须有受信同步纯函数');
    cyclePolicy = copy({ id: lifecycle.id, version: lifecycle.version });onRebirth = lifecycle.onRebirth;
  }
  let outputs, projectOutputs;
  if (productOutputs !== undefined) {
    keys(productOutputs, ['id', 'version', 'actionIds', 'viewIds', 'project'], 'productOutputs');
    text(productOutputs.id, 'productOutputs.id'); text(productOutputs.version, 'productOutputs.version');
    ids(productOutputs.actionIds, 'productOutputs.actionIds'); validateViews(productOutputs.viewIds);
    if (!productOutputs.actionIds.length || productOutputs.actionIds.some(id => !actions.has(id)) || typeof productOutputs.project !== 'function')
      fail('WORK_PROGRAM_INVALID', '产物声明须引用实际动作并提供受信同步纯project');
    outputs = copy({ id: productOutputs.id, version: productOutputs.version, actionIds: productOutputs.actionIds, viewIds: productOutputs.viewIds });
    projectOutputs = productOutputs.project;
  }
  const binding = copy({ declaration, initialState: initial, surfaces: [...surfaceMap.values()], roleViews: readers,
    ...(responses.size ? { actorResponses: responders } : {}), ...(cyclePolicy ? { lifecycle: cyclePolicy } : {}),
    ...(adoptedPrograms ? { adoptedPrograms: copy(adoptedPrograms.declaration) } : {}),
    ...(outputs ? { productOutputs: outputs } : {}) });
  function validateViews(selected) {
    ids(selected, 'roleViews');
    if (selected.some(id => !views.has(id))) fail('WORK_PROGRAM_INVALID', '岗位引用未声明读面');
  }
  function validateOperation(value) {
    keys(value, ['id', 'actionId', 'args', 'surfaceId'], 'operation');
    text(value.id, 'operation.id'); text(value.actionId, 'operation.actionId'); text(value.surfaceId, 'operation.surfaceId');
    const action = actions.get(value.actionId), surface = surfaceMap.get(value.surfaceId);
    if (!action || !surface?.actions.includes(value.actionId)) fail('WORK_UI_ACTION_DENIED', '此表面没有该动作');
    programs.validateAction(value.actionId, value.args);
    return copy(value);
  }
  function surface(id) {
    const selected = surfaceMap.get(id);
    if (!selected) fail('WORK_UI_SURFACE_DENIED', '此作品没有该表面');
    return copy(selected);
  }
  function checkSaved(saved) {
    if (!saved || !isDeepStrictEqual(saved.binding, binding) || !Array.isArray(saved.operations) ||
        responses.size && !Array.isArray(saved.pendingResponses) || outputs && !Array.isArray(saved.products))
      fail('WORK_PROGRAM_BINDING_MISMATCH', '保存面不是当前同版程序能力');
  }
  function read(saved, surfaceId, viewId, context) {
    checkSaved(saved);
    if (!surface(surfaceId).views.includes(viewId)) fail('WORK_UI_VIEW_DENIED', '此表面没有该读面');
    return programs.read(saved.state, viewId, context);
  }
  function begin({ saved, requestId, baseVersion, input, execute }) {
    return beginWorkProgramTurn({ checkSaved, programs, readers, responses, actions, adoptedPrograms, outputs,
      projectReceipt, projectOutputs, responders, declaration, HOST_RULE, settleInvalidPromises, contextRecall },
      { saved, requestId, baseVersion, input, execute });
  }
  return { binding: readonlyJson(binding), tool: programs.tool, validateOperation, surface, read, begin,
    productRefs(saved, surfaceId, viewId, context) {
      checkSaved(saved);
      if (!surface(surfaceId).views.includes(viewId)) fail('WORK_UI_VIEW_DENIED', '此表面没有该读面');
      if (!outputs?.viewIds.includes(viewId)) return;
      return productRows(context.world, { role: 'actor', actorId: context.playerId });
    },
    reincarnate({ saved, fromCycle, toCycle }) {
      checkSaved(saved);
      if (!cyclePolicy) fail('WORK_PROGRAM_LIFECYCLE_UNSUPPORTED', '轮回程序须显式声明状态归属');
      if (!Number.isSafeInteger(fromCycle) || fromCycle < 1 || !Number.isSafeInteger(toCycle) || toCycle !== fromCycle + 1)
        fail('WORK_PROGRAM_LIFECYCLE_INVALID', '程序须随原世界进入紧邻的下一世');
      const returned = onRebirth(readonlyJson({ state: saved.state, initialState: initial, fromCycle, toCycle }));
      if (settleInvalidPromises(returned)) {
        // An invalid async implementation must not leave an unhandled rejection
        // after the original transaction has already reported failure.
        fail('WORK_PROGRAM_LIFECYCLE_INVALID', '生命周期只接受同步JSON状态，不能返回Promise');
      }
      const state = copy(returned);
      return { saved: { binding: copy(binding), state, operations: copy(saved.operations),
        ...(responses.size ? { pendingResponses: [] } : {}), ...(outputs ? { products: [] } : {}) },
        evidence: { ...copy(cyclePolicy), fromCycle, toCycle, clearedResponses: saved.pendingResponses?.length ?? 0 } };
    },
    initial: () => ({ binding: copy(binding), state: copy(initial), operations: [], ...(responses.size ? { pendingResponses: [] } : {}), ...(outputs ? { products: [] } : {}) }),
    validateWork(work) {
      if (work.rebirth && !cyclePolicy) fail('WORK_PROGRAM_LIFECYCLE_UNSUPPORTED', '轮回程序须显式声明状态归属');
      if (Object.keys(readers.actors ?? {}).some(id => !work.characters.some(actor => actor.id === id)))
        fail('WORK_PROGRAM_INVALID', '岗位读面引用非本作人物');
      if (Object.keys(responders).some(id => !work.characters.some(actor => actor.id === id)))
        fail('WORK_PROGRAM_INVALID', '程序回应引用非本作人物');
      if (adoptedPrograms && Object.keys(adoptedPrograms.declaration.actors).some(id => !work.characters.some(actor => actor.id === id)))
        fail('WORK_UPDATE_INVALID', '采用程序引用非本作人物');
    } };
}

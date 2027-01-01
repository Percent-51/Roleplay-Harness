import { ContractError, validateToolInput } from '../../harness-v1/contracts.mjs';
import { cloneJson, readonlyJson } from '../../harness-v1/execution-coordinator.mjs';
import { isDeepStrictEqual } from 'node:util';

const error = (code, message) => { throw new ContractError(code, message); };
const id = value => typeof value === 'string' && value.trim();

function assertActionSchema(schema) {
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) error('work_program_schema_invalid', '动作Schema须为对象');
  const allowed = { object: ['type','properties','required','additionalProperties','enum'],
    array: ['type','items','enum'], string: ['type','enum'], number: ['type','enum'], integer: ['type','enum'], boolean: ['type','enum'] }[schema.type];
  if (!allowed || Object.keys(schema).some(key => !allowed.includes(key)))
    error('work_program_schema_invalid', '动作Schema使用了未支持的类型或约束');
  if (schema.enum !== undefined && (!Array.isArray(schema.enum) || !schema.enum.length))
    error('work_program_schema_invalid', 'enum须为非空JSON选项数组');
  if (schema.additionalProperties !== undefined && typeof schema.additionalProperties !== 'boolean')
    error('work_program_schema_invalid', 'additionalProperties只支持布尔值');
  if (schema.required !== undefined && (!Array.isArray(schema.required) || schema.required.some(key => typeof key !== 'string') ||
      new Set(schema.required).size !== schema.required.length))
    error('work_program_schema_invalid', 'required须为不重复的字符串数组');
  if (schema.properties !== undefined) {
    if (!schema.properties || typeof schema.properties !== 'object' || Array.isArray(schema.properties)) error('work_program_schema_invalid', 'properties须为对象');
    Object.values(schema.properties).forEach(assertActionSchema);
  }
  if (schema.items !== undefined) assertActionSchema(schema.items);
}
function validateActionInput(schema, value) {
  function validate(current, item) {
    // Keep the existing primitive type rules; JSON object presence is own-property only.
    if (current.type === 'object') {
      validateToolInput({ type: 'object' }, item);
      for (const key of current.required ?? []) if (!Object.hasOwn(item, key)) error('tool_input_invalid', '动作缺少必填自有字段');
      if (current.additionalProperties === false) for (const key of Object.keys(item))
        if (!Object.hasOwn(current.properties ?? {}, key)) error('tool_input_invalid', '动作含未声明自有字段');
      for (const [key, child] of Object.entries(current.properties ?? {})) if (Object.hasOwn(item, key)) validate(child, item[key]);
    } else if (current.type === 'array') {
      validateToolInput({ type: 'array' }, item);
      if (current.items) item.forEach(child => validate(current.items, child));
    } else validateToolInput(current, item);
    if (current.enum && !current.enum.some(option => isDeepStrictEqual(option, item))) error('tool_input_invalid', '动作参数不是声明的目录选项');
  }
  validate(schema, value);
}

/** Trusted host implementations only; this descriptor is not code admission or a store. */
export function createWorkPrograms({ id: programId, version, actions, views, responses = [], implementations, viewContext, actionContext }) {
  if (actionContext !== undefined && actionContext !== 'world-time@1') error('work_program_invalid', '动作上下文只支持显式world-time@1');
  if (viewContext !== undefined && viewContext !== 'world-time@1') error('work_program_invalid', '读面上下文只支持显式world-time@1');
  if (!id(programId) || !id(version) || !Array.isArray(actions) || !Array.isArray(views) || !Array.isArray(responses))
    error('work_program_invalid', '作品程序须有稳定身份、动作和读面声明');
  const actionMap = new Map(), viewMap = new Map(), responseMap = new Map();
  for (const action of actions) {
    if (!id(action.id) || actionMap.has(action.id) || typeof implementations?.actions?.[action.id] !== 'function')
      error('work_program_invalid', '动作身份重复或缺准入实现');
    if (!action.inputSchema || typeof action.inputSchema !== 'object') error('work_program_invalid', '动作缺输入Schema');
    if (action.interaction !== undefined && action.interaction !== 'program-only')
      error('work_program_invalid', '动作interaction只支持显式program-only；省略沿原Team');
    assertActionSchema(action.inputSchema);
    actionMap.set(action.id, { ...action, inputSchema: cloneJson(action.inputSchema) });
  }
  for (const view of views) {
    if (!id(view.id) || viewMap.has(view.id) || typeof implementations?.views?.[view.id] !== 'function')
      error('work_program_invalid', '读面身份重复或缺准入实现');
    viewMap.set(view.id, { ...view });
  }
  for (const response of responses) {
    if (!id(response.id) || responseMap.has(response.id) || actionMap.has(response.id) ||
        typeof implementations?.responses?.[response.id] !== 'function' || !id(response.description) ||
        !Array.isArray(response.actionIds) || !response.actionIds.length ||
        new Set(response.actionIds).size !== response.actionIds.length || response.actionIds.some(key => !actionMap.has(key) || actionMap.get(key).interaction === 'program-only'))
      error('work_program_invalid', '回应身份重复、缺准入实现或未对应已声明动作');
    assertActionSchema(response.inputSchema);
    responseMap.set(response.id, cloneJson(response));
  }
  const tool = {
    id: 'work.program.perform', description: '计算本请求已接纳动作的候选；尚未提交世界。只传operationId，不传状态或收益。',
    inputSchema: { type: 'object', properties: { operationId: { type: 'string' } }, required: ['operationId'], additionalProperties: false },
  };

  function read(state, viewId, context) {
    if (!viewMap.has(viewId)) error('work_view_missing', '作品未声明该读面');
    if (viewContext && (!Number.isSafeInteger(context?.worldTime) || context.worldTime < 0))
      error('work_view_context_invalid', '时钟读面须由宿主提供原世界分钟');
    return cloneJson(viewContext ? implementations.views[viewId](readonlyJson(state), readonlyJson({ worldTime: context.worldTime })) :
      implementations.views[viewId](readonlyJson(state)));
  }

  function beginScope({ requestId, baseVersion, state, operation, context }, map, implementationsById) {
    if (!id(requestId) || !Number.isSafeInteger(baseVersion) || baseVersion < 0 || !id(operation?.id))
      error('work_operation_invalid', '动作须绑定请求、基准版本与operationId');
    const action = map.get(operation.actionId);
    if (!action) error('work_action_missing', '作品未声明该动作');
    validateActionInput(action.inputSchema, operation.args);
    const admitted = readonlyJson(operation), base = readonlyJson(state), evidence = context === undefined ? undefined : readonlyJson(context);
    let closed = false, receipt, next;
    const assertOpen = () => { if (closed) error('work_program_closed', '本请求程序工作面已关闭'); };
    function perform(args) {
      assertOpen(); validateToolInput(tool.inputSchema, args);
      if (args.operationId !== admitted.id) error('work_operation_mismatch', '工具只能处理本请求接纳的操作身份');
      if (receipt) return cloneJson(receipt);
      const result = implementationsById[action.id](base, admitted.args, evidence);
      if (!result || !['candidate', 'rejected'].includes(result.status)) error('work_program_result_invalid', '程序须返回candidate或rejected');
      let preparedState, preparedReceipt;
      if (result.status === 'candidate') {
        preparedState = cloneJson(result.state);
        preparedReceipt = { programId, programVersion: version, requestId, operationId: admitted.id, baseVersion,
          status: 'candidate', result: cloneJson(result.result) };
      } else {
        if (!id(result.code)) error('work_program_result_invalid', '拒绝动作须有原因码');
        preparedState = cloneJson(base);
        preparedReceipt = { programId, programVersion: version, requestId, operationId: admitted.id, baseVersion,
          status: 'rejected', code: result.code, result: cloneJson(result.result) };
      }
      // Publish only a fully valid JSON pair; a failed implementation leaves no adoptable receipt.
      const prepared = cloneJson({ state: preparedState, receipt: preparedReceipt });
      next = prepared.state; receipt = prepared.receipt;
      return cloneJson(receipt);
    }
    return {
      tool,
      perform,
      candidate() {
        assertOpen();
        if (!receipt) error('work_program_not_run', '程序尚未实际执行，不可采用');
        return { state: cloneJson(next), receipt: cloneJson(receipt) };
      },
      close() { closed = true; next = undefined; },
    };
  }
  function begin(options) {
    if (actionContext && (!Number.isSafeInteger(options.context?.worldTime) || options.context.worldTime < 0))
      error('work_action_context_invalid', '动作时钟须由宿主提供原世界分钟');
    return beginScope(actionContext ? { ...options, context: { worldTime: options.context.worldTime } } : options, actionMap, implementations.actions);
  }
  function beginResponse(options) {
    const response = responseMap.get(options?.operation?.actionId), origin = options?.context;
    if (!response || !response.actionIds.includes(origin?.actionId) || origin?.receipt?.status !== 'candidate' ||
        origin.receipt.programId !== programId || origin.receipt.programVersion !== version)
      error('work_response_invalid', '回应须绑定本程序已采用的对应原动作回执');
    return beginScope(options, responseMap, implementations.responses);
  }
  const declaration = cloneJson({ id: programId, version,
    actions: [...actionMap.values()], views: [...viewMap.values()], ...(responseMap.size ? { responses: [...responseMap.values()] } : {}),
    ...(viewContext ? { viewContext } : {}), ...(actionContext ? { actionContext } : {}) });
  return { id: programId, version, tool, begin, read, declaration, beginResponse,
    validateAction(actionId, args) {
      const action = actionMap.get(actionId);
      if (!action) error('work_action_missing', '未声明该动作');
      validateActionInput(action.inputSchema, args);
    },
    validateResponse(responseId, args) {
      const response = responseMap.get(responseId);
      if (!response) error('work_response_missing', '未声明该程序回应');
      validateActionInput(response.inputSchema, args);
    } };
}

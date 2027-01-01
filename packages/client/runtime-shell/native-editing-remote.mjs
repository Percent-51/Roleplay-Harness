import { createNativeOperationsRemote } from './native-operations-remote.mjs';

/** Browser-only public DTO boundary. Native persistence and grants stay in the host. */
export const NATIVE_EDITING_ENDPOINT = '/api/native-editing';
const SCOPE_KEYS = ['instanceId', 'runtimeId', 'kind', 'workId', 'sessionId'];
const DTO_KEYS = ['contract', 'scope', 'revision', 'fields', 'capabilities'];
const OPERATIONS = ['selectPreset', 'grantScopedRegex', 'reloadPreview'];
const COMMON_CARD = ['name', 'description', 'personality', 'first_mes', 'mes_example', 'creator_notes'];
const RPH_MODELS = ['model', 'qualityModel', 'balancedModel', 'fastModel', 'visionModel', 'uiTemplateModel'];
const ST_MODELS = ['openai_model', 'claude_model', 'google_model', 'vertexai_model', 'openrouter_model', 'custom_model', 'deepseek_model',
  'ai21_model', 'mistralai_model', 'cohere_model', 'perplexity_model', 'groq_model', 'chutes_model', 'siliconflow_model', 'minimax_model',
  'electronhub_model', 'nanogpt_model', 'aimlapi_model', 'xai_model', 'pollinations_model', 'moonshot_model', 'fireworks_model', 'cometapi_model', 'zai_model', 'workers_ai_model', 'azure_openai_model'];
const error = (code, message, properties = {}) => Object.assign(new Error(message), { code, ...properties });
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const exactKeys = (value, keys) => record(value) && Reflect.ownKeys(value).length === keys.length
  && keys.every(key => Object.hasOwn(value, key) && Object.getOwnPropertyDescriptor(value, key)?.get === undefined
    && Object.getOwnPropertyDescriptor(value, key)?.set === undefined);
const text = value => typeof value === 'string' && value.trim().length > 0;

function assertJson(value, ancestors = new Set()) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean' || typeof value === 'number' && Number.isFinite(value)) return;
  if ((!Array.isArray(value) && !record(value)) || ancestors.has(value)) throw error('NATIVE_EDIT_INPUT', '编辑值须为完整 JSON 数据');
  ancestors.add(value);
  const keys = Reflect.ownKeys(value).filter(key => !(Array.isArray(value) && key === 'length'));
  if (Array.isArray(value) && keys.length !== value.length) throw error('NATIVE_EDIT_INPUT', '编辑集合须保完整数组');
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (typeof key !== 'string' || !descriptor.enumerable || descriptor.get || descriptor.set
      || Array.isArray(value) && (!/^(0|[1-9][0-9]*)$/.test(key) || Number(key) >= value.length)) {
      throw error('NATIVE_EDIT_INPUT', '编辑值不能包含函数、访问器或非 JSON 成员');
    }
    assertJson(descriptor.value, ancestors);
  }
  ancestors.delete(value);
}

export function validateNativeEditingScope(value, instanceId) {
  if (!exactKeys(value, SCOPE_KEYS) || !text(value.instanceId) || !['rph', 'sillytavern', 'agent-tavern'].includes(value.runtimeId)
    || value.runtimeId === 'agent-tavern' && value.kind !== 'card'
    || !['settings', 'card'].includes(value.kind) || instanceId !== undefined && value.instanceId !== instanceId
    || (value.kind === 'settings' ? value.workId !== null || value.sessionId !== null
      : !text(value.workId) || value.sessionId !== null && !text(value.sessionId))) {
    throw error('NATIVE_EDIT_SCOPE', '编辑范围须明确当前 instance/runtime 及准确作品');
  }
  return Object.freeze(Object.fromEntries(SCOPE_KEYS.map(key => [key, value[key]])));
}

function definitions(scope) {
  const row = (id, type = 'string', writable = true) => ({ id, type, writable });
  const optional = id => ({ ...row(id, 'collection'), optional: true });
  if (scope.runtimeId === 'agent-tavern') return [row('name'), row('scenario'), ...['stateSchema', 'guide', 'worldbook', 'regex', 'ui'].map(id => row(id, 'collection'))];
  if (scope.kind === 'card') return [...COMMON_CARD.map(id => row(id)),
    ...(scope.runtimeId === 'sillytavern' ? [row('scenario'), row('alternateGreetings', 'collection')] : []),
    row('worldbook', 'collection'), row('regex', 'collection'),
    ...(scope.runtimeId === 'rph' ? [optional('uiTemplates')] : ['tavernHelper', 'customUi', 'legacyHelperScripts', 'legacyHelperVariables'].map(optional))];
  if (scope.runtimeId === 'rph') return [...RPH_MODELS.map(id => row(id)), row('temperature', 'number'),
    row('contextSize', 'number', false), row('stream', 'boolean', false), row('uiTemplateEnabled', 'boolean'),
    row('uiTemplateMainModelAnalysis', 'boolean'), row('presets', 'collection'), row('worldbook', 'collection'), row('regex', 'collection')];
  return [...ST_MODELS.map(id => row(id)), row('temperature', 'number'), row('contextSize', 'number'), row('maxTokens', 'number'),
    row('stream', 'boolean'), row('worldbookDepth', 'number')];
}

export function validateNativeEditingSave(value, instanceId) {
  if (!exactKeys(value, ['scope', 'revision', 'changes']) || !text(value.revision) || !Array.isArray(value.changes)) {
    throw error('NATIVE_EDIT_INPUT', '保存须含明确 scope、原 revision 和 changes 数组');
  }
  assertJson(value.changes);
  const scope = validateNativeEditingScope(value.scope, instanceId);
  const fields = new Map(definitions(scope).map(field => [field.id, field])), seen = new Set();
  const changes = value.changes.map(change => {
    if (!record(change)) throw error('NATIVE_EDIT_INPUT', '字段修改须含 value 或明确 delete:true');
    const field = fields.get(change.id);
    if (!field || seen.has(change.id) || !field.writable) throw error('NATIVE_EDIT_FIELD', '字段未支持、不可写或重复');
    seen.add(change.id);
    const deleting = change.delete === true;
    if (!exactKeys(change, deleting ? ['id', 'delete'] : ['id', 'value'])) throw error('NATIVE_EDIT_INPUT', '字段修改须含 value 或明确 delete:true');
    if (!deleting) {
      assertJson(change.value);
      if (field.type === 'collection' ? change.value === null || typeof change.value !== 'object'
        : field.type === 'number' ? typeof change.value !== 'number' || !Number.isFinite(change.value) : typeof change.value !== field.type) {
        throw error('NATIVE_EDIT_TYPE', '字段值须保持原类型');
      }
    }
    return deleting ? { id: change.id, delete: true } : { id: change.id, value: structuredClone(change.value) };
  });
  return { scope, revision: value.revision, changes };
}

export function validateNativeEditingDto(value, requestedScope) {
  try {
    const keys = [...DTO_KEYS, ...['fieldDiagnostics', 'worldbookDiagnostics', 'stateKeyDriftDiagnostics'].filter(key => Object.hasOwn(value ?? {}, key))];
    if (!exactKeys(value, keys) || value.contract !== 'native-editing@1' || !text(value.revision) || !Array.isArray(value.fields)) throw 0;
    const scope = validateNativeEditingScope(value.scope, requestedScope.instanceId);
    if (Object.hasOwn(value, 'fieldDiagnostics')) {
      if (scope.runtimeId !== 'agent-tavern' || scope.kind !== 'card') throw 0;
      assertJson(value.fieldDiagnostics);
    }
    if (Object.hasOwn(value, 'worldbookDiagnostics')) {
      if (scope.runtimeId !== 'agent-tavern' || scope.kind !== 'card' || !scope.sessionId) throw 0;
      assertJson(value.worldbookDiagnostics);
      const diagnostics = value.worldbookDiagnostics;
      if (!exactKeys(diagnostics, ['turnId', 'turnNumber', 'packVersion', 'entries']) || !text(diagnostics.turnId) ||
        !Number.isSafeInteger(diagnostics.turnNumber) || diagnostics.turnNumber < 1 || !text(diagnostics.packVersion) ||
        !Array.isArray(diagnostics.entries)) throw 0;
      for (const row of diagnostics.entries) {
        const probabilityRejected = row.reason === 'rejected-by-probability';
        if (!exactKeys(row, ['entryId', 'title', 'status', 'reason', ...(probabilityRejected ? ['probability', 'roll'] : [])]) ||
          !(text(row.entryId) || Number.isSafeInteger(row.entryId)) || !text(row.title) || !text(row.reason) ||
          !['injected', 'selected', 'not-injected'].includes(row.status) || probabilityRejected &&
          (!Number.isFinite(row.probability) || !Number.isFinite(row.roll) || row.roll < 0 || row.roll >= 1)) throw 0;
      }
    }
    if (Object.hasOwn(value, 'stateKeyDriftDiagnostics')) {
      if (scope.runtimeId !== 'agent-tavern' || scope.kind !== 'card' || !scope.sessionId) throw 0;
      assertJson(value.stateKeyDriftDiagnostics);
      const drift = value.stateKeyDriftDiagnostics;
      if (!exactKeys(drift, ['turnId', 'turnNumber', 'message', 'domains']) || !text(drift.turnId) ||
        !Number.isSafeInteger(drift.turnNumber) || drift.turnNumber < 1 || !text(drift.message) || !Array.isArray(drift.domains)) throw 0;
      for (const row of drift.domains) {
        if (!exactKeys(row, ['field', 'mode', 'beforeKeys', 'afterKeys', 'lostKeys', ...(Object.hasOwn(row, 'proposalKeys') ? ['proposalKeys'] : [])]) ||
          !text(row.field) || !['merge', 'snapshot', 'undeclared'].includes(row.mode) || !Number.isSafeInteger(row.beforeKeys) || !Number.isSafeInteger(row.afterKeys) ||
          !(Object.hasOwn(row, 'proposalKeys') ? Number.isSafeInteger(row.proposalKeys) : true) ||
          !Array.isArray(row.lostKeys) || !row.lostKeys.length || row.afterKeys >= row.beforeKeys) throw 0;
        for (const key of row.lostKeys)
          if (!exactKeys(key, ['key', 'reason']) || !text(key.key) ||
            !['merge-dropped', 'author-declared', 'model-omitted'].includes(key.reason)) throw 0;
      }
    }
    if (!SCOPE_KEYS.every(key => scope[key] === requestedScope[key])) throw 0;
    const fields = new Map(definitions(scope).map(field => [field.id, field]));
    if (value.fields.length > fields.size || !exactKeys(value.capabilities, ['fields', 'operations'])
      || !exactKeys(value.capabilities.fields, value.fields.map(field => field.id)) || !exactKeys(value.capabilities.operations, OPERATIONS)
      || OPERATIONS.some(key => value.capabilities.operations[key] !== false)) throw 0;
    const seen = new Set();
    for (const field of value.fields) {
      if (!record(field) || typeof field.present !== 'boolean' || typeof field.writable !== 'boolean'
        || !exactKeys(field, field.present ? ['id', 'present', 'value', 'writable'] : ['id', 'present', 'writable'])
        || !fields.has(field.id) || seen.has(field.id) || fields.get(field.id).writable === false && field.writable
        || value.capabilities.fields[field.id] !== field.writable) throw 0;
      seen.add(field.id);
      if (field.present) assertJson(field.value);
    }
    if ([...fields.values()].some(field => !field.optional && !seen.has(field.id))) throw 0;
    return value;
  } catch {
    throw error('NATIVE_EDIT_DTO_INVALID', '服务未返回同一编辑范围的完整 native-editing@1 数据');
  }
}


function validateConfig(config) {
  if (config === undefined || config === null) throw error('NATIVE_EDIT_MISSING', '当前宿主尚未连接原生字段编辑服务');
  if (!exactKeys(config, ['endpoint', 'instanceId', 'capabilities']) || config.endpoint !== NATIVE_EDITING_ENDPOINT
    || !text(config.instanceId) || !exactKeys(config.capabilities, ['rph', 'sillytavern'])
    || ['rph', 'sillytavern'].some(id => !exactKeys(config.capabilities[id], ['card', 'settings'])
      || ['card', 'settings'].some(kind => typeof config.capabilities[id][kind] !== 'boolean'))) throw error('NATIVE_EDIT_CONFIG', '原生字段编辑配置须来自当前宿主的公开 bootstrap');
  try { assertJson(config.capabilities); }
  catch { throw error('NATIVE_EDIT_CONFIG', '原生字段编辑 capabilities 须为公开 JSON 数据'); }
  return { endpoint: config.endpoint, instanceId: config.instanceId,
    capabilities: Object.freeze(Object.fromEntries(['rph', 'sillytavern'].map(id =>
      [id, Object.freeze({ card: config.capabilities[id].card, settings: config.capabilities[id].settings })]))) };
}

function publicError(value) {
  if (!record(value) || !text(value.code) || !text(value.message)
    || ['committed', 'unknown'].some(key => Object.hasOwn(value, key) && typeof value[key] !== 'boolean')) return null;
  // Only the host's public error contract crosses the browser boundary.
  return error(value.code, value.message, Object.fromEntries(['committed', 'unknown']
    .filter(key => Object.hasOwn(value, key)).map(key => [key, value[key]])));
}

export function createNativeEditingRemote(config, fetchImpl = globalThis.fetch) {
  const { endpoint, instanceId, capabilities } = validateConfig(config);
  if (typeof fetchImpl !== 'function') throw error('NATIVE_EDIT_MISSING', '当前环境未提供浏览器 fetch');
  const supportsRuntime = (runtimeId, kind) => capabilities[runtimeId]?.[kind] === true;
  async function request(action, input) {
    const writing = action === 'save';
    const scope = writing ? input.scope : input;
    if (!supportsRuntime(scope.runtimeId, scope.kind)) throw error('NATIVE_EDIT_PERMISSION', '本实例未提供该编辑能力');
    // Prepare and stringify before fetch: input failure cannot become an unknown write.
    const body = JSON.stringify({ action, ...(writing ? input : { scope: input }) });
    const uncertain = writing ? { unknown: true } : {};
    let response;
    try {
      response = await fetchImpl(endpoint, { method: 'POST', credentials: 'same-origin', cache: 'no-store',
        headers: { 'Content-Type': 'application/json' }, body });
    } catch {
      // A transport Error may contain native/private details; it is not a public host Error.
      throw error('NATIVE_EDIT_TRANSPORT', writing ? '保存回执未收到；请保留草稿并读取当前数据核对，不会自动重投。' : '未能读取原生字段编辑服务。', uncertain);
    }
    let reply;
    try { reply = await response.json(); }
    catch { throw error('NATIVE_EDIT_REPLY_INVALID', '无法读取原生字段编辑回执。', uncertain); }
    if (reply?.ok === false && record(reply)) {
      const original = publicError(reply.error);
      if (original) throw original;
    }
    if (response.ok !== true) throw error('NATIVE_EDIT_HTTP_ERROR', `原生字段编辑请求失败（HTTP ${response.status}）。`, uncertain);
    if (!exactKeys(reply, ['ok', 'value']) || reply.ok !== true) throw error('NATIVE_EDIT_REPLY_INVALID', '原生字段编辑回执格式无效。', uncertain);
    try { return validateNativeEditingDto(reply.value, writing ? input.scope : input); }
    catch (failure) {
      if (writing) failure.unknown = true;
      throw failure;
    }
  }
  return Object.freeze({
    read: async scope => request('read', validateNativeEditingScope(scope, instanceId)),
    save: async input => request('save', validateNativeEditingSave(input, instanceId)),
    supportsRuntime,
  });
}

/** No bootstrap means no new dependency, request or UI capability in old usage. */
export function createConfiguredNativeEditingOptions({ boot = globalThis.__RPH_NATIVE_EDITING__, fetchImpl = globalThis.fetch, operationCatalogEnabled = false } = {}) {
  if (boot === undefined || boot === null) return {};
  const service = createNativeEditingRemote(boot, fetchImpl);
  return { nativeCardEditing: { instanceId: boot.instanceId, service, ...(operationCatalogEnabled === true ? { operationsService: createNativeOperationsRemote({ instanceId: boot.instanceId, editingRemote: service, fetchImpl }) } : {}) } };
}



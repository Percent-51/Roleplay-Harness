import { isDeepStrictEqual } from 'node:util';

export const editingError = (code, message) => Object.assign(new Error(message), { code });
const scalar = (id, path, type, writable = true) => ({ id, path, type, writable });
const collection = (id, path) => ({ id, path, type: 'collection', writable: true });
const commonCard = ['name', 'description', 'personality', 'first_mes', 'mes_example', 'creator_notes'];
export function fieldDefinitions(scope, native) {
  if (scope.kind === 'card') {
    if (scope.runtimeId === 'agent-tavern') return [scalar('name', ['title'], 'string'), scalar('scenario', ['premise'], 'string'),
      collection('stateSchema', ['stateSchema']), collection('guide', ['rules']), collection('worldbook', ['worldbook']),
      collection('regex', ['displayRules']), collection('ui', ['ui'])];
    const base = scope.runtimeId === 'sillytavern' && native.data ? ['data'] : [];
    const fields = commonCard.map(id => scalar(id, [...base, id], 'string'));
    if (scope.runtimeId === 'rph') return [...fields, collection('worldbook', ['worldInfo']), collection('regex', ['regexScripts']), collection('uiTemplates', ['uiTemplates'])];
    return [...fields, scalar('scenario', [...base, 'scenario'], 'string'), collection('alternateGreetings', [...base, 'alternate_greetings']),
      collection('worldbook', [...base, 'character_book']), collection('regex', [...base, 'extensions', 'regex_scripts']),
      collection('tavernHelper', [...base, 'extensions', 'tavern_helper']), collection('customUi', [...base, 'extensions', 'custom_ui']),
      collection('legacyHelperScripts', [...base, 'extensions', 'TavernHelper_scripts']),
      collection('legacyHelperVariables', [...base, 'extensions', 'TavernHelper_characterScriptVariables'])];
  }
  // The native child also supplies this file standalone. Keep its wire namespace local.
  if (scope.runtimeId === 'rph') {
    const legacyStorageKey = (...parts) => ['rp', 'hub', ...parts].join('_');
    return [
      ...['model', 'qualityModel', 'balancedModel', 'fastModel', 'visionModel', 'uiTemplateModel'].map(id => scalar(id, [legacyStorageKey('settings'), id], 'string')),
      scalar('temperature', [legacyStorageKey('settings'), 'temperature'], 'number'), scalar('contextSize', [legacyStorageKey('settings'), 'contextSize'], 'number', false),
      scalar('stream', [legacyStorageKey('settings'), 'stream'], 'boolean', false), scalar('uiTemplateEnabled', [legacyStorageKey('settings'), 'uiTemplateEnabled'], 'boolean'),
      scalar('uiTemplateMainModelAnalysis', [legacyStorageKey('settings'), 'uiTemplateMainModelAnalysis'], 'boolean'),
      collection('presets', [legacyStorageKey('presets')]), collection('worldbook', [legacyStorageKey('global', 'worldinfo')]), collection('regex', [legacyStorageKey('global', 'regex')]) ];
  }
  const models = ['openai_model','claude_model','google_model','vertexai_model','openrouter_model','custom_model','deepseek_model',
    'ai21_model','mistralai_model','cohere_model','perplexity_model','groq_model','chutes_model','siliconflow_model','minimax_model',
    'electronhub_model','nanogpt_model','aimlapi_model','xai_model','pollinations_model','moonshot_model','fireworks_model','cometapi_model','zai_model','workers_ai_model','azure_openai_model'];
  const chatCompletion = native.main_api === 'openai' && native.oai_settings !== null
    && typeof native.oai_settings === 'object' && !Array.isArray(native.oai_settings);
  return [...models.map(id => scalar(id, ['oai_settings', id], 'string', chatCompletion)),
    scalar('temperature', ['oai_settings', 'temp_openai'], 'number', chatCompletion), scalar('contextSize', ['oai_settings', 'openai_max_context'], 'number', chatCompletion),
    scalar('maxTokens', ['oai_settings', 'openai_max_tokens'], 'number', chatCompletion), scalar('stream', ['oai_settings', 'stream_openai'], 'boolean', chatCompletion),
    scalar('worldbookDepth', ['world_info_settings', 'world_info_depth'], 'number')];
}
export function validateEditingScope(value) {
  if (!value || !['rph', 'sillytavern', 'agent-tavern'].includes(value.runtimeId) || !['settings', 'card'].includes(value.kind)
    || value.runtimeId === 'agent-tavern' && value.kind !== 'card'
    || typeof value.instanceId !== 'string' || !value.instanceId.trim()
    || (value.kind === 'card' ? typeof value.workId !== 'string' || !value.workId.trim() : value.workId !== null)
    || (value.kind === 'settings' ? value.sessionId !== null : value.sessionId !== null && (typeof value.sessionId !== 'string' || !value.sessionId.trim()))) {
    throw editingError('NATIVE_EDIT_SCOPE', '编辑范围须明确instance/runtime及准确作品');
  }
  return Object.freeze(Object.fromEntries(['instanceId','runtimeId','kind','workId','sessionId'].map(key => [key, value[key]])));
}
function at(object, path) {
  let value = object;
  for (const key of path) {
    if (!value || typeof value !== 'object' || !Object.hasOwn(value, key)) return { present: false };
    value = value[key];
  }
  return { present: true, value };
}
export function projectEditingFields(scope, native, capabilities = {}) {
  return fieldDefinitions(scope, native).map(field => {
    const selected = at(native, field.path);
    return { id: field.id, present: selected.present, ...(selected.present ? { value: structuredClone(selected.value) } : {}),
      writable: field.writable && capabilities[field.id] !== false };
  });
}
export function applyEditingChanges(scope, native, changes, capabilities = {}, cloneValue = structuredClone) {
  if (!Array.isArray(changes)) throw editingError('NATIVE_EDIT_INPUT', 'changes须为明确字段数组');
  const fields = new Map(fieldDefinitions(scope, native).map(field => [field.id, field])), seen = new Set();
  const next = structuredClone(native);
  for (const change of changes) {
    const field = fields.get(change?.id);
    if (!field || seen.has(change.id) || !field.writable || capabilities[field.id] === false) throw editingError('NATIVE_EDIT_FIELD', '字段未支持、不可写或重复');
    seen.add(change.id);
    if (Object.keys(change).some(key => !['id','value','delete','comment'].includes(key))
      || Object.hasOwn(change,'comment') && typeof change.comment !== 'string'
      || (change.delete === true ? Object.hasOwn(change,'value') : !Object.hasOwn(change,'value') || Object.hasOwn(change,'delete'))) {
      throw editingError('NATIVE_EDIT_INPUT', '字段修改须含value或明确delete:true');
    }
    if (change.delete !== true && (field.type === 'number' ? typeof change.value !== 'number' || !Number.isFinite(change.value)
      : field.type === 'collection' ? !change.value || typeof change.value !== 'object'
      : typeof change.value !== field.type)) throw editingError('NATIVE_EDIT_TYPE', '字段值须保持原类型');
    const original = at(native, field.path);
    if (change.delete !== true && field.type === 'collection' && original.present
      && Array.isArray(original.value) !== Array.isArray(change.value)) throw editingError('NATIVE_EDIT_TYPE', '原集合的数组或对象结构不能互换');
    let target = next;
    for (const key of field.path.slice(0,-1)) {
      if (!Object.hasOwn(target,key)) target[key] = {};
      if (!target[key] || typeof target[key] !== 'object' || Array.isArray(target[key])) throw editingError('NATIVE_EDIT_SHAPE', '原字段父结构不可替换');
      target = target[key];
    }
    if (change.delete === true) delete target[field.path.at(-1)];
    else target[field.path.at(-1)] = cloneValue(change.value);
    // Stock ST edit-attribute owns both the legacy display field and V2 data.
    if (scope.kind === 'card' && scope.runtimeId === 'sillytavern' && native.data
      && [...commonCard,'scenario'].includes(field.id)) {
      if (change.delete === true) delete next[field.id];
      else next[field.id] = cloneValue(change.value);
    }
  }
  return { native: next, changed: !isDeepStrictEqual(native,next) };
}

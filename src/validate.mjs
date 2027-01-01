/**
 * 零依赖契约校验器。
 *
 * JSON Schema 是文档；这里做项目内可执行的严格校验。
 * 校验只判断结构/字段，不判断世界权限；权限与事实来源仍由世界内核核实。
 */

export class ContractError extends Error {
  constructor(code, detail = '') {
    super(detail ? `${code}:${detail}` : code);
    this.name = 'ContractError';
    this.code = code;
    this.detail = detail;
  }
}

const INTENT_KINDS = new Set([
  'move', 'search', 'use', 'take', 'put', 'drop', 'give', 'consume',
  'open', 'close', 'unlock', 'read', 'hide', 'observe', 'listen',
  'talk', 'ask', 'wait', 'escape', 'eat', 'attempt', 'compound'
]);
const PLAN_KINDS = new Set([...INTENT_KINDS].filter((kind) => kind !== 'compound'));
const ACTION_TYPES = new Set([
  'move', 'journey', 'search', 'use', 'take', 'put', 'drop', 'give',
  'consume', 'open', 'close', 'unlock', 'read', 'hide', 'observe',
  'listen', 'talk', 'ask', 'wait', 'escape', 'eat', 'attempt', 'combine',
  'move_object', 'intimate'
]);
const ACCESS = new Set(['understood', 'needs_clarification', 'unsupported', 'unavailable']);
const GOAL = new Set(['not_started', 'completed', 'partial', 'blocked', 'failed']);
const COMMIT = new Set(['none', 'candidate', 'committed', 'unknown', 'rolled_back']);
const NARRATION = new Set(['pending', 'ready', 'failed']);
const CHANNELS = new Set(['sight', 'sound', 'smell', 'touch', 'missing', 'telling']);
const BELIEF_SOURCES = new Set(['observation', 'told', 'rumor', 'inference', 'assumption']);
const EFFECT_TYPES = new Set([
  'state.set', 'state.delta', 'inventory.transfer', 'inventory.consume',
  'object.contents', 'place.state', 'door.state', 'trace.add', 'noise.emit',
  'light.emit', 'perception.observe', 'belief.update', 'relationship.change',
  'social.change', 'body.strain', 'knowledge.reveal', 'intimate.change'
]);
const FORBIDDEN_RESULT_KEYS = new Set([
  'success', 'ok', 'failed', 'failure', 'verdict', 'patches', 'effects',
  'facts', 'discovered', 'result', 'narration', 'story', 'text', 'delta', 'limits'
]);
export const FORBIDDEN_SAVE_KEYS = new Set([
  'apikey', 'api_key', 'authorization', 'sessiontoken', 'session_token',
  'password', 'cookie', 'bearer', 'accesstoken', 'access_token',
  'refreshtoken', 'refresh_token', 'secretkey', 'secret_key'
]);

function fail(code, detail = '') {
  throw new ContractError(code, detail);
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function requireObject(value, code) {
  if (!isObject(value)) fail(code);
  return value;
}

function requireString(value, code, { min = 1, max = Infinity } = {}) {
  if (typeof value !== 'string' || value.length < min || value.length > max) fail(code);
  return value;
}

function optionalString(value, code, options) {
  if (value === undefined) return;
  requireString(value, code, options);
}

function requireNumber(value, code, { min = -Infinity, max = Infinity } = {}) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) fail(code);
  return value;
}

function optionalNumber(value, code, options) {
  if (value === undefined) return;
  requireNumber(value, code, options);
}

function requireInteger(value, code, options) {
  requireNumber(value, code, options);
  if (!Number.isInteger(value)) fail(code);
  return value;
}

function requireBoolean(value, code) {
  if (typeof value !== 'boolean') fail(code);
  return value;
}

function requireEnum(value, allowed, code) {
  if (!allowed.has(value)) fail(code, String(value));
  return value;
}

function requireArray(value, code, { max = Infinity } = {}) {
  if (!Array.isArray(value) || value.length > max) fail(code);
  return value;
}

function rejectUnknown(value, allowed, code) {
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) fail(`${code}_field_forbidden`, key);
  }
}

function checkNoResultKeys(value, code) {
  for (const key of Object.keys(value)) {
    if (FORBIDDEN_RESULT_KEYS.has(key)) fail(`${code}_result_forbidden`, key);
  }
}

function normalizeStringArray(value, code, max = 20) {
  requireArray(value, code, { max });
  for (const item of value) requireString(item, `${code}_item`, { max: 600 });
}

export function validateIntent(value) {
  requireObject(value, 'intent_invalid');
  checkNoResultKeys(value, 'intent');
  rejectUnknown(value, new Set([
    'version', 'kind', 'object', 'target', 'targetName', 'approach',
    'plan', 'assumptions', 'confidence', 'needsClarification'
  ]), 'intent');
  if (value.version !== 1) fail('intent_version_invalid');
  requireEnum(value.kind, INTENT_KINDS, 'intent_kind_invalid');
  optionalString(value.object, 'intent_object_invalid', { max: 160 });
  optionalString(value.target, 'intent_target_invalid', { max: 160 });
  optionalString(value.targetName, 'intent_target_name_invalid', { max: 80 });
  optionalString(value.approach, 'intent_approach_invalid', { max: 240 });
  requireNumber(value.confidence, 'intent_confidence_invalid', { min: 0, max: 1 });
  if (value.needsClarification !== undefined) requireBoolean(value.needsClarification, 'intent_needs_clarification_invalid');
  if (value.assumptions !== undefined) {
    requireArray(value.assumptions, 'intent_assumptions_invalid', { max: 3 });
    for (const item of value.assumptions) requireString(item, 'intent_assumption_invalid', { max: 160 });
  }
  if (value.plan !== undefined) {
    requireArray(value.plan, 'intent_plan_invalid', { max: 5 });
    for (const step of value.plan) {
      requireObject(step, 'intent_plan_step_invalid');
      rejectUnknown(step, new Set(['kind', 'object', 'target', 'targetName', 'approach']), 'intent_plan_step');
      requireEnum(step.kind, PLAN_KINDS, 'intent_plan_kind_invalid');
      optionalString(step.object, 'intent_plan_object_invalid', { max: 160 });
      optionalString(step.target, 'intent_plan_target_invalid', { max: 160 });
      optionalString(step.targetName, 'intent_plan_target_name_invalid', { max: 80 });
      optionalString(step.approach, 'intent_plan_approach_invalid', { max: 240 });
    }
  }
  return true;
}

export function validateResolution(value) {
  requireObject(value, 'resolution_invalid');
  rejectUnknown(value, new Set([
    'access', 'goal', 'commit', 'narration', 'reason', 'source',
    'needsUser', 'userQuestion'
  ]), 'resolution');
  requireEnum(value.access, ACCESS, 'resolution_access_invalid');
  requireEnum(value.goal, GOAL, 'resolution_goal_invalid');
  requireEnum(value.commit, COMMIT, 'resolution_commit_invalid');
  requireEnum(value.narration, NARRATION, 'resolution_narration_invalid');
  requireString(value.reason, 'resolution_reason_invalid', { max: 120 });
  requireEnum(value.source, new Set(['ai', 'local', 'rule', 'user', 'system']), 'resolution_source_invalid');
  if (value.needsUser !== undefined) requireBoolean(value.needsUser, 'resolution_needs_user_invalid');
  optionalString(value.userQuestion, 'resolution_user_question_invalid', { max: 1200 });
  return true;
}

export function validateAction(value) {
  requireObject(value, 'action_invalid');
  rejectUnknown(value, new Set([
    'type', 'actorId', 'objectId', 'targetId', 'itemId', 'from', 'to',
    'quantity', 'minutes', 'text', 'approach', 'params'
  ]), 'action');
  requireEnum(value.type, ACTION_TYPES, 'action_type_invalid');
  requireString(value.actorId, 'action_actor_invalid', { max: 80 });
  optionalString(value.objectId, 'action_object_invalid', { max: 120 });
  optionalString(value.targetId, 'action_target_invalid', { max: 120 });
  optionalString(value.itemId, 'action_item_invalid', { max: 120 });
  optionalString(value.from, 'action_from_invalid', { max: 120 });
  optionalString(value.to, 'action_to_invalid', { max: 120 });
  optionalNumber(value.quantity, 'action_quantity_invalid', { min: Number.MIN_VALUE });
  optionalNumber(value.minutes, 'action_minutes_invalid', { min: 0 });
  optionalString(value.text, 'action_text_invalid', { max: 1200 });
  optionalString(value.approach, 'action_approach_invalid', { max: 400 });
  if (value.params !== undefined) {
    requireObject(value.params, 'action_params_invalid');
    if (Object.keys(value.params).length > 8) fail('action_params_too_many');
    for (const item of Object.values(value.params)) {
      if (!['string', 'number', 'boolean'].includes(typeof item) && item !== null) fail('action_params_value_invalid');
    }
  }
  return true;
}

function validateQuantityItem(value, code) {
  requireObject(value, code);
  rejectUnknown(value, new Set(['itemId', 'quantity']), code);
  requireString(value.itemId, `${code}_item_invalid`);
  requireNumber(value.quantity, `${code}_quantity_invalid`, { min: Number.MIN_VALUE });
}

function validateTrace(value) {
  requireObject(value, 'effect_trace_invalid');
  rejectUnknown(value, new Set([
    'type', 'placeId', 'objectId', 'itemId', 'quantity', 'text',
    'clock', 'visibility', 'concealable'
  ]), 'effect_trace');
  requireString(value.type, 'effect_trace_type_invalid', { max: 40 });
  requireString(value.placeId, 'effect_trace_place_invalid');
  requireString(value.text, 'effect_trace_text_invalid', { max: 400 });
  requireInteger(value.clock, 'effect_trace_clock_invalid', { min: 0 });
  optionalString(value.objectId, 'effect_trace_object_invalid');
  optionalString(value.itemId, 'effect_trace_item_invalid');
  optionalNumber(value.quantity, 'effect_trace_quantity_invalid');
  if (value.visibility !== undefined) requireEnum(value.visibility, new Set(['visible', 'hidden', 'covered']), 'effect_trace_visibility_invalid');
  if (value.concealable !== undefined) requireBoolean(value.concealable, 'effect_trace_concealable_invalid');
}

function validateBeliefValue(value, code = 'belief_invalid') {
  requireObject(value, code);
  rejectUnknown(value, new Set([
    'id', 'holderId', 'subject', 'predicate', 'value', 'source',
    'confidence', 'clock', 'basedOn', 'sourceChain'
  ]), code);
  if (value.id !== undefined) requireString(value.id, `${code}_id_invalid`);
  if (value.holderId !== undefined) requireString(value.holderId, `${code}_holder_invalid`);
  requireString(value.subject, `${code}_subject_invalid`);
  requireString(value.predicate, `${code}_predicate_invalid`);
  requireEnum(value.source, BELIEF_SOURCES, `${code}_source_invalid`);
  requireNumber(value.confidence, `${code}_confidence_invalid`, { min: 0, max: 1 });
  if (value.clock !== undefined) requireInteger(value.clock, `${code}_clock_invalid`, { min: 0 });
  if (value.basedOn !== undefined) normalizeStringArray(value.basedOn, `${code}_based_on_invalid`);
  if (value.sourceChain !== undefined) normalizeStringArray(value.sourceChain, `${code}_source_chain_invalid`, 10);
}

export function validateEffect(value) {
  requireObject(value, 'effect_invalid');
  requireEnum(value.type, EFFECT_TYPES, 'effect_type_invalid');
  if (value.type === 'state.set') {
    rejectUnknown(value, new Set(['type', 'entityId', 'path', 'value']), 'effect_state_set');
    requireString(value.entityId, 'effect_entity_invalid');
    requireString(value.path, 'effect_path_invalid');
    if (!Object.hasOwn(value, 'value')) fail('effect_state_set_value_missing');
  } else if (value.type === 'state.delta') {
    rejectUnknown(value, new Set(['type', 'entityId', 'path', 'delta']), 'effect_state_delta');
    requireString(value.entityId, 'effect_entity_invalid');
    requireString(value.path, 'effect_path_invalid');
    requireNumber(value.delta, 'effect_delta_invalid');
  } else if (value.type === 'inventory.transfer') {
    rejectUnknown(value, new Set(['type', 'from', 'to', 'itemId', 'quantity']), 'effect_transfer');
    requireString(value.from, 'effect_from_invalid');
    requireString(value.to, 'effect_to_invalid');
    requireString(value.itemId, 'effect_item_invalid');
    requireNumber(value.quantity, 'effect_quantity_invalid', { min: Number.MIN_VALUE });
  } else if (value.type === 'inventory.consume') {
    rejectUnknown(value, new Set(['type', 'holderId', 'itemId', 'quantity']), 'effect_consume');
    requireString(value.holderId, 'effect_consume_holder_invalid');
    requireString(value.itemId, 'effect_consume_item_invalid');
    requireNumber(value.quantity, 'effect_consume_quantity_invalid', { min: Number.MIN_VALUE });
  } else if (value.type === 'object.contents') {
    rejectUnknown(value, new Set(['type', 'objectId', 'add', 'remove']), 'effect_contents');
    requireString(value.objectId, 'effect_object_invalid');
    if (value.add !== undefined) {
      requireArray(value.add, 'effect_add_invalid');
      for (const item of value.add) validateQuantityItem(item, 'effect_add_item_invalid');
    }
    if (value.remove !== undefined) {
      requireArray(value.remove, 'effect_remove_invalid');
      for (const item of value.remove) validateQuantityItem(item, 'effect_remove_item_invalid');
    }
  } else if (value.type === 'place.state') {
    rejectUnknown(value, new Set(['type', 'placeId', 'set']), 'effect_place');
    requireString(value.placeId, 'effect_place_invalid');
    requireObject(value.set, 'effect_place_set_invalid');
  } else if (value.type === 'door.state') {
    rejectUnknown(value, new Set(['type', 'objectId', 'set']), 'effect_door');
    requireString(value.objectId, 'effect_door_object_invalid');
    requireObject(value.set, 'effect_door_set_invalid');
    rejectUnknown(value.set, new Set(['closed', 'locked']), 'effect_door_set');
    if (value.set.closed !== undefined) requireBoolean(value.set.closed, 'effect_door_closed_invalid');
    if (value.set.locked !== undefined) requireBoolean(value.set.locked, 'effect_door_locked_invalid');
    if (value.set.closed === undefined && value.set.locked === undefined) fail('effect_door_set_empty');
  } else if (value.type === 'trace.add') {
    rejectUnknown(value, new Set(['type', 'trace']), 'effect_trace_add');
    validateTrace(value.trace);
  } else if (value.type === 'noise.emit') {
    rejectUnknown(value, new Set(['type', 'level', 'placeId', 'text']), 'effect_noise');
    requireInteger(value.level, 'effect_noise_level_invalid', { min: 0, max: 5 });
    requireString(value.placeId, 'effect_noise_place_invalid');
    optionalString(value.text, 'effect_noise_text_invalid', { max: 300 });
  } else if (value.type === 'light.emit') {
    rejectUnknown(value, new Set(['type', 'level', 'placeId']), 'effect_light');
    requireInteger(value.level, 'effect_light_level_invalid', { min: 0, max: 3 });
    requireString(value.placeId, 'effect_light_place_invalid');
  } else if (value.type === 'perception.observe') {
    rejectUnknown(value, new Set(['type', 'npcId', 'fact', 'confidence']), 'effect_observe');
    requireString(value.npcId, 'effect_observe_npc_invalid');
    requireString(value.fact, 'effect_observe_fact_invalid', { max: 400 });
    optionalNumber(value.confidence, 'effect_observe_confidence_invalid', { min: 0, max: 1 });
  } else if (value.type === 'belief.update') {
    rejectUnknown(value, new Set(['type', 'npcId', 'belief']), 'effect_belief');
    requireString(value.npcId, 'effect_belief_npc_invalid');
    validateBeliefValue(value.belief, 'effect_belief_value_invalid');
  } else if (value.type === 'relationship.change') {
    rejectUnknown(value, new Set(['type', 'npcId', 'targetId', 'delta']), 'effect_relationship');
    requireString(value.npcId, 'effect_relationship_npc_invalid');
    requireString(value.targetId, 'effect_relationship_target_invalid');
    requireNumber(value.delta, 'effect_relationship_delta_invalid');
  } else if (value.type === 'social.change') {
    rejectUnknown(value, new Set([
      'type', 'observerId', 'subjectId', 'kind', 'dimension', 'delta', 'reason', 'eventId'
    ]), 'effect_social');
    requireString(value.observerId, 'effect_social_observer_invalid');
    requireString(value.subjectId, 'effect_social_subject_invalid');
    if (value.observerId === value.subjectId) fail('effect_social_self');
    if (value.kind !== 'relationship' && value.kind !== 'reputation') fail('effect_social_kind_invalid');
    const dimensions = value.kind === 'relationship'
      ? new Set(['trust', 'attraction', 'tension', 'familiarity'])
      : new Set(['level']);
    if (!dimensions.has(value.dimension)) fail('effect_social_dimension_invalid');
    requireInteger(value.delta, 'effect_social_delta_invalid', { min: -20, max: 20 });
    requireString(value.reason, 'effect_social_reason_invalid', { max: 80 });
    requireString(value.eventId, 'effect_social_event_invalid');
  } else if (value.type === 'body.strain') {
    rejectUnknown(value, new Set(['type', 'actorId', 'amount', 'reason']), 'effect_strain');
    requireString(value.actorId, 'effect_strain_actor_invalid');
    requireNumber(value.amount, 'effect_strain_amount_invalid', { min: 0 });
    requireString(value.reason, 'effect_strain_reason_invalid', { max: 120 });
  } else if (value.type === 'knowledge.reveal') {
    rejectUnknown(value, new Set(['type', 'entityId', 'factId']), 'effect_knowledge');
    requireString(value.entityId, 'effect_knowledge_entity_invalid');
    requireString(value.factId, 'effect_knowledge_fact_invalid');
  } else if (value.type === 'intimate.change') {
    // 只校验结构：事件深层语义（阶段/同意/边界/隐私）由 reference/intimate.mjs 的
    // transitionIntimate 在 apply 时判定，契约层不重复实现状态机。
    rejectUnknown(value, new Set(['type', 'npcId', 'event']), 'effect_intimate');
    requireString(value.npcId, 'effect_intimate_npc_invalid', { max: 80 });
    requireObject(value.event, 'effect_intimate_event_invalid');
  }
  return true;
}

export function validateEvent(value) {
  requireObject(value, 'event_invalid');
  rejectUnknown(value, new Set([
    'id', 'clock', 'actorId', 'actionType', 'placeId', 'objectId',
    'targetId', 'effects', 'byproducts', 'witnessIds', 'source'
  ]), 'event');
  requireString(value.id, 'event_id_invalid');
  if (!/^evt-[A-Za-z0-9._-]+$/.test(value.id)) fail('event_id_format_invalid');
  requireInteger(value.clock, 'event_clock_invalid', { min: 0 });
  requireString(value.actorId, 'event_actor_invalid');
  requireString(value.actionType, 'event_action_type_invalid');
  requireString(value.placeId, 'event_place_invalid');
  optionalString(value.objectId, 'event_object_invalid');
  optionalString(value.targetId, 'event_target_invalid');
  requireArray(value.effects, 'event_effects_invalid');
  for (const effect of value.effects) validateEffect(effect);
  requireObject(value.byproducts, 'event_byproducts_invalid');
  rejectUnknown(value.byproducts, new Set(['noise', 'light', 'timeMinutes', 'traceTypes']), 'event_byproducts');
  requireInteger(value.byproducts.noise, 'event_noise_invalid', { min: 0, max: 5 });
  requireInteger(value.byproducts.light, 'event_light_invalid', { min: 0, max: 3 });
  requireNumber(value.byproducts.timeMinutes, 'event_time_invalid', { min: 0 });
  if (value.byproducts.traceTypes !== undefined) normalizeStringArray(value.byproducts.traceTypes, 'event_trace_types_invalid', 12);
  requireArray(value.witnessIds, 'event_witnesses_invalid');
  for (const id of value.witnessIds) requireString(id, 'event_witness_invalid');
  requireEnum(value.source, new Set(['action', 'npc', 'world', 'system']), 'event_source_invalid');
  return true;
}

export function validateObservation(value) {
  requireObject(value, 'observation_invalid');
  rejectUnknown(value, new Set([
    'id', 'observerId', 'channel', 'fact', 'clock', 'sourceEventId',
    'confidence', 'subjectId', 'placeId'
  ]), 'observation');
  requireString(value.id, 'observation_id_invalid');
  if (!/^obs-[A-Za-z0-9._-]+$/.test(value.id)) fail('observation_id_format_invalid');
  requireString(value.observerId, 'observation_observer_invalid');
  requireEnum(value.channel, CHANNELS, 'observation_channel_invalid');
  requireString(value.fact, 'observation_fact_invalid', { max: 400 });
  requireInteger(value.clock, 'observation_clock_invalid', { min: 0 });
  requireString(value.sourceEventId, 'observation_source_invalid');
  requireNumber(value.confidence, 'observation_confidence_invalid', { min: 0, max: 1 });
  optionalString(value.subjectId, 'observation_subject_invalid');
  optionalString(value.placeId, 'observation_place_invalid');
  return true;
}

export function validateBelief(value) {
  requireObject(value, 'belief_invalid');
  rejectUnknown(value, new Set([
    'id', 'holderId', 'subject', 'predicate', 'value', 'source',
    'confidence', 'clock', 'basedOn', 'sourceChain'
  ]), 'belief');
  requireString(value.id, 'belief_id_invalid');
  if (!/^belief-[A-Za-z0-9._-]+$/.test(value.id)) fail('belief_id_format_invalid');
  requireString(value.holderId, 'belief_holder_invalid');
  requireString(value.subject, 'belief_subject_invalid');
  requireString(value.predicate, 'belief_predicate_invalid');
  requireEnum(value.source, BELIEF_SOURCES, 'belief_source_invalid');
  requireNumber(value.confidence, 'belief_confidence_invalid', { min: 0, max: 1 });
  requireInteger(value.clock, 'belief_clock_invalid', { min: 0 });
  if (value.basedOn !== undefined) normalizeStringArray(value.basedOn, 'belief_based_on_invalid');
  if (value.sourceChain !== undefined) normalizeStringArray(value.sourceChain, 'belief_source_chain_invalid', 10);
  return true;
}

export function validateToolResult(value) {
  requireObject(value, 'tool_result_invalid');
  rejectUnknown(value, new Set([
    'access', 'goal', 'commit', 'narration', 'reason', 'tool', 'delta', 'limits'
  ]), 'tool_result');
  requireEnum(value.access, ACCESS, 'tool_result_access_invalid');
  requireEnum(value.goal, GOAL, 'tool_result_goal_invalid');
  requireEnum(value.commit, COMMIT, 'tool_result_commit_invalid');
  requireEnum(value.narration, NARRATION, 'tool_result_narration_invalid');
  requireString(value.reason, 'tool_result_reason_invalid', { max: 120 });
  requireString(value.tool, 'tool_result_tool_invalid', { max: 80 });
  requireObject(value.delta, 'tool_result_delta_invalid');
  rejectUnknown(value.delta, new Set([
    'location', 'minutes', 'noise', 'inventory', 'objects', 'places',
    'vitals', 'npc', 'flags'
  ]), 'tool_result_delta');
  optionalString(value.delta.location, 'tool_result_location_invalid');
  optionalNumber(value.delta.minutes, 'tool_result_minutes_invalid', { min: 0 });
  optionalNumber(value.delta.noise, 'tool_result_noise_invalid', { min: 0 });
  if (value.delta.inventory !== undefined) {
    requireArray(value.delta.inventory, 'tool_result_inventory_invalid');
    for (const item of value.delta.inventory) {
      requireObject(item, 'tool_result_inventory_item_invalid');
      rejectUnknown(item, new Set(['itemId', 'name', 'delta']), 'tool_result_inventory_item');
      requireString(item.itemId, 'tool_result_inventory_item_id_invalid');
      optionalString(item.name, 'tool_result_inventory_item_name_invalid');
      requireNumber(item.delta, 'tool_result_inventory_delta_invalid');
    }
  }
  for (const key of ['objects', 'places', 'npc']) {
    if (value.delta[key] === undefined) continue;
    requireArray(value.delta[key], `tool_result_${key}_invalid`);
    for (const item of value.delta[key]) {
      requireObject(item, `tool_result_${key}_item_invalid`);
      rejectUnknown(item, new Set(['id', 'state']), `tool_result_${key}_item`);
      requireString(item.id, `tool_result_${key}_id_invalid`);
      if (item.state !== undefined) requireObject(item.state, `tool_result_${key}_state_invalid`);
    }
  }
  if (value.delta.vitals !== undefined) {
    requireObject(value.delta.vitals, 'tool_result_vitals_invalid');
    for (const [key, item] of Object.entries(value.delta.vitals)) {
      requireNumber(item, `tool_result_vital_invalid_${key}`);
    }
  }
  if (value.delta.flags !== undefined) normalizeStringArray(value.delta.flags, 'tool_result_flags_invalid', 12);
  if (value.limits !== undefined) {
    requireObject(value.limits, 'tool_result_limits_invalid');
    rejectUnknown(value.limits, new Set(['canMove', 'canTake', 'canChangeNpc', 'canRevealTruth']), 'tool_result_limits');
    for (const [key, item] of Object.entries(value.limits)) requireBoolean(item, `tool_result_limit_invalid_${key}`);
  }
  return true;
}

export function validateCommitReceipt(value) {
  requireObject(value, 'commit_receipt_invalid');
  rejectUnknown(value, new Set([
    'worldId', 'branchId', 'requestId', 'segmentId',
    'stateVersionBefore', 'stateVersionAfter', 'gameMinutes',
    'action', 'result', 'costs', 'effects', 'events',
    'observations', 'rng', 'policyVersion', 'createdAt'
  ]), 'commit_receipt');
  for (const key of ['worldId', 'branchId', 'requestId', 'segmentId', 'stateVersionBefore', 'stateVersionAfter', 'policyVersion', 'createdAt']) {
    requireString(value[key], `commit_receipt_${key}_invalid`);
  }
  requireNumber(value.gameMinutes, 'commit_receipt_minutes_invalid', { min: 0 });
  validateAction(value.action);
  requireObject(value.result, 'commit_receipt_result_invalid');
  rejectUnknown(value.result, new Set(['goal', 'reason']), 'commit_receipt_result');
  requireEnum(value.result.goal, new Set(['completed', 'partial', 'blocked', 'failed']), 'commit_receipt_goal_invalid');
  requireString(value.result.reason, 'commit_receipt_reason_invalid', { max: 120 });
  requireObject(value.costs, 'commit_receipt_costs_invalid');
  rejectUnknown(value.costs, new Set(['minutes', 'noise', 'vitals']), 'commit_receipt_costs');
  optionalNumber(value.costs.minutes, 'commit_receipt_cost_minutes_invalid', { min: 0 });
  optionalNumber(value.costs.noise, 'commit_receipt_cost_noise_invalid', { min: 0 });
  if (value.costs.vitals !== undefined) {
    requireObject(value.costs.vitals, 'commit_receipt_cost_vitals_invalid');
    for (const item of Object.values(value.costs.vitals)) requireNumber(item, 'commit_receipt_cost_vital_invalid');
  }
  requireArray(value.effects, 'commit_receipt_effects_invalid');
  for (const effect of value.effects) validateEffect(effect);
  requireArray(value.events, 'commit_receipt_events_invalid');
  for (const event of value.events) validateEvent(event);
  requireArray(value.observations, 'commit_receipt_observations_invalid');
  for (const observation of value.observations) validateObservation(observation);
  if (value.rng !== undefined) {
    requireObject(value.rng, 'commit_receipt_rng_invalid');
    rejectUnknown(value.rng, new Set(['seed', 'value', 'policyVersion']), 'commit_receipt_rng');
    requireString(value.rng.seed, 'commit_receipt_rng_seed_invalid');
    requireNumber(value.rng.value, 'commit_receipt_rng_value_invalid');
    requireString(value.rng.policyVersion, 'commit_receipt_rng_policy_invalid');
  }
  return true;
}

function collectForbiddenSaveKeys(value, path = 'save') {
  if (value === null || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) collectForbiddenSaveKeys(value[i], `${path}[${i}]`);
    return;
  }
  for (const [key, item] of Object.entries(value)) {
    if (FORBIDDEN_SAVE_KEYS.has(key.toLowerCase())) fail('save_contains_secret_field', `${path}.${key}`);
    collectForbiddenSaveKeys(item, `${path}.${key}`);
  }
}

function validateContentRef(value) {
  requireObject(value, 'save_content_ref_invalid');
  if (value.kind === 'embedded') {
    rejectUnknown(value, new Set(['kind', 'id', 'version', 'data']), 'save_content_ref');
    requireString(value.id, 'save_content_ref_id_invalid');
    requireString(value.version, 'save_content_ref_version_invalid');
    requireObject(value.data, 'save_content_ref_data_invalid');
  } else if (value.kind === 'catalog') {
    rejectUnknown(value, new Set(['kind', 'id', 'version']), 'save_content_ref');
    requireString(value.id, 'save_content_ref_id_invalid');
    requireString(value.version, 'save_content_ref_version_invalid');
  } else {
    fail('save_content_ref_kind_invalid');
  }
  if (/^[A-Za-z]:[\\/]/.test(value.id) || value.id.includes('file://')) fail('save_content_ref_local_path_forbidden');
}

export function validateSaveFile(value) {
  requireObject(value, 'save_invalid');
  rejectUnknown(value, new Set([
    'format', 'saveVersion', 'protocolVersion', 'createdAt',
    'world', 'run', 'meta', 'contentRefs', 'pendingTasks',
    'randomState', 'integrity'
  ]), 'save');
  if (value.format !== 'world-runtime-save') fail('save_format_invalid');
  if (value.saveVersion !== 1) fail('save_version_invalid');
  if (!['0.1.2', '0.2.0'].includes(value.protocolVersion)) fail('save_protocol_version_invalid');
  requireString(value.createdAt, 'save_created_at_invalid');
  requireObject(value.world, 'save_world_invalid');
  requireObject(value.run, 'save_run_invalid');
  requireObject(value.meta, 'save_meta_invalid');
  requireArray(value.contentRefs, 'save_content_refs_invalid');
  for (const ref of value.contentRefs) validateContentRef(ref);
  requireArray(value.pendingTasks, 'save_pending_tasks_invalid');
  if (value.pendingTasks.length) fail('save_pending_tasks_must_be_empty');
  requireObject(value.randomState, 'save_random_state_invalid');
  rejectUnknown(value.randomState, new Set(['seed', 'rolls']), 'save_random_state');
  if (value.randomState.seed !== undefined) requireString(value.randomState.seed, 'save_random_seed_invalid');
  if (value.randomState.rolls !== undefined) {
    requireArray(value.randomState.rolls, 'save_random_rolls_invalid');
    for (const roll of value.randomState.rolls) {
      requireObject(roll, 'save_random_roll_invalid');
      rejectUnknown(roll, new Set(['id', 'value', 'policyVersion']), 'save_random_roll');
      requireString(roll.id, 'save_random_roll_id_invalid');
      requireNumber(roll.value, 'save_random_roll_value_invalid');
      requireString(roll.policyVersion, 'save_random_roll_policy_invalid');
    }
  }
  if (value.integrity !== undefined) {
    requireObject(value.integrity, 'save_integrity_invalid');
    rejectUnknown(value.integrity, new Set(['algorithm', 'digest']), 'save_integrity');
    requireEnum(value.integrity.algorithm, new Set(['sha256']), 'save_integrity_algorithm_invalid');
    requireString(value.integrity.digest, 'save_integrity_digest_invalid');
    if (!/^[a-fA-F0-9]{64}$/.test(value.integrity.digest)) fail('save_integrity_digest_format_invalid');
  }
  collectForbiddenSaveKeys(value);
  return true;
}

export const CONTRACT_LISTS = Object.freeze({
  INTENT_KINDS: [...INTENT_KINDS],
  PLAN_KINDS: [...PLAN_KINDS],
  ACTION_TYPES: [...ACTION_TYPES],
  ACCESS: [...ACCESS],
  GOAL: [...GOAL],
  COMMIT: [...COMMIT],
  NARRATION: [...NARRATION],
  EFFECT_TYPES: [...EFFECT_TYPES]
});

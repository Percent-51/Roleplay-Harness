import { validateSaveFile, ContractError } from './validate.mjs';

const SAFE_DEFAULT_PATHS = new Set([
  'run.flags',
  'run.scouting',
  'run.memories',
  'run.storyTurns',
  'meta.notebook',
  'meta.archive',
  'meta.loopMemory'
]);

function clone(value) {
  return structuredClone(value);
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isDeepEmpty(value) {
  if (value === null || value === undefined) return true;
  if (Array.isArray(value)) return value.length === 0;
  if (isObject(value)) return Object.values(value).every(isDeepEmpty);
  return false;
}

function getPath(object, path) {
  let current = object;
  for (const key of path.split('.')) {
    if (!isObject(current) || !Object.hasOwn(current, key)) return undefined;
    current = current[key];
  }
  return current;
}

function setPath(object, path, value) {
  const keys = path.split('.');
  let current = object;
  for (const key of keys.slice(0, -1)) {
    if (!isObject(current[key])) current[key] = {};
    current = current[key];
  }
  current[keys.at(-1)] = clone(value);
}

function pendingArrays(state) {
  const arrays = [];
  if (Array.isArray(state?.pendingTasks)) arrays.push(state.pendingTasks);
  if (Array.isArray(state?.run?.pendingTasks)) arrays.push(state.run.pendingTasks);
  if (Array.isArray(state?.meta?.pendingTasks)) arrays.push(state.meta.pendingTasks);
  return arrays;
}

export function extractPendingTaskIds(state) {
  const ids = new Set();
  for (const list of pendingArrays(state)) {
    for (const task of list) {
      if (typeof task === 'string') ids.add(task);
      else if (task && typeof task.id === 'string') ids.add(task.id);
    }
  }
  return [...ids];
}

export function clearPendingTasks(state) {
  if (!isObject(state)) throw new TypeError('save_state_invalid');
  if (Array.isArray(state.pendingTasks)) state.pendingTasks = [];
  if (isObject(state.run) && Array.isArray(state.run.pendingTasks)) state.run.pendingTasks = [];
  if (isObject(state.meta) && Array.isArray(state.meta.pendingTasks)) state.meta.pendingTasks = [];
  return state;
}

/**
 * 只允许补明确版本规则下可证明兼容的空结构/默认字段。
 * 路径在白名单还不够：值必须是深空（null/空数组/空对象），
 * 不能借默认值补入库存、所有权、权限、知识、伤势、能力或随机结果等权威事实。
 */
export function applySafeDefaults(state, defaults = []) {
  if (!isObject(state)) throw new TypeError('save_state_invalid');
  if (!Array.isArray(defaults)) throw new TypeError('migration_defaults_invalid');
  const next = clone(state);
  for (const item of defaults) {
    if (!isObject(item) || typeof item.path !== 'string' || !Object.hasOwn(item, 'value')) {
      throw new ContractError('migration_default_invalid');
    }
    if (!SAFE_DEFAULT_PATHS.has(item.path)) {
      throw new ContractError('migration_default_not_allowed', item.path);
    }
    if (!isDeepEmpty(item.value)) {
      throw new ContractError('migration_default_not_deep_empty', item.path);
    }
    if (getPath(next, item.path) === undefined) setPath(next, item.path, item.value);
  }
  return next;
}

/**
 * 社会状态是参考 profile 的一部分；导入候选必须在整体切换前校验，
 * 不能把畸形关系/声望数据静默接管或回落默认值。
 */
const SOCIAL_RELATIONSHIP_DIMENSIONS = new Set(['trust', 'attraction', 'tension', 'familiarity']);
const SOCIAL_REPUTATION_DIMENSIONS = new Set(['level']);
const SOCIAL_RELATIONSHIP_DEFAULTS = Object.freeze({
  trust: 10,
  attraction: 0,
  tension: 0,
  familiarity: 0
});
const SOCIAL_REPUTATION_DEFAULT = 50;

function socialRecordKey(observerId, subjectId, kind) {
  return `${observerId}\u0000${subjectId}\u0000${kind}`;
}

function socialEventKey(eventId, dimension) {
  return `${eventId}\u0000${dimension}`;
}

function socialActorExists(save, id) {
  if (typeof id !== 'string' || id.length === 0) return false;
  if (id === 'player') return true;
  return isObject(save.world?.npcs) && Object.hasOwn(save.world.npcs, id);
}

function assertSocialActor(save, id, code) {
  if (!socialActorExists(save, id)) throw new ContractError(code, String(id));
}

function isSocialScore(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100;
}

function validateSocialLastEvents(entries, dimensions, code) {
  if (!Array.isArray(entries)) throw new ContractError(`${code}_invalid`);
  if (entries.length > 20) throw new ContractError(`${code}_too_many`);
  const allowed = new Set([
    'eventId', 'dimension', 'reason', 'requestedDelta', 'appliedDelta',
    'fromScore', 'toScore', 'fromTier', 'toTier', 'clamped'
  ]);
  for (const entry of entries) {
    if (!isObject(entry)) throw new ContractError(`${code}_entry_invalid`);
    for (const key of Object.keys(entry)) {
      if (!allowed.has(key)) throw new ContractError(`${code}_field_forbidden`, key);
    }
    if (typeof entry.eventId !== 'string' || !entry.eventId.length) throw new ContractError(`${code}_event_invalid`);
    if (!dimensions.has(entry.dimension)) throw new ContractError(`${code}_dimension_invalid`);
    if (typeof entry.reason !== 'string' || entry.reason.length > 80) throw new ContractError(`${code}_reason_invalid`);
    if (typeof entry.requestedDelta !== 'number' || !Number.isFinite(entry.requestedDelta)
      || entry.requestedDelta < -20 || entry.requestedDelta > 20) {
      throw new ContractError(`${code}_requested_delta_invalid`);
    }
    if (typeof entry.appliedDelta !== 'number' || !Number.isFinite(entry.appliedDelta)) {
      throw new ContractError(`${code}_applied_delta_invalid`);
    }
    if (!isSocialScore(entry.fromScore) || !isSocialScore(entry.toScore)) {
      throw new ContractError(`${code}_score_invalid`);
    }
    if (typeof entry.fromTier !== 'string' || !entry.fromTier.length
      || typeof entry.toTier !== 'string' || !entry.toTier.length) {
      throw new ContractError(`${code}_tier_invalid`);
    }
    if (typeof entry.clamped !== 'boolean') throw new ContractError(`${code}_clamped_invalid`);
  }
}

function validateSocialAppliedEvents(entries, dimensions, code) {
  if (!Array.isArray(entries)) throw new ContractError(`${code}_invalid`);
  for (const entry of entries) {
    if (!isObject(entry)) throw new ContractError(`${code}_entry_invalid`);
    for (const key of Object.keys(entry)) {
      if (key !== 'eventId' && key !== 'dimension') {
        throw new ContractError(`${code}_field_forbidden`, key);
      }
    }
    if (typeof entry.eventId !== 'string' || !entry.eventId.length || entry.eventId === 'self') {
      throw new ContractError(`${code}_event_invalid`);
    }
    if (!dimensions.has(entry.dimension)) throw new ContractError(`${code}_dimension_invalid`);
  }
}

function validateSocialRelationshipRecord(save, observerId, subjectId, record) {
  const code = `save_social_relationship_${observerId}_${subjectId}`;
  if (!isObject(record)) throw new ContractError(`${code}_record_invalid`);
  for (const key of Object.keys(record)) {
    if (!['scores', 'lastEvents', 'appliedEvents'].includes(key)) {
      throw new ContractError(`${code}_field_forbidden`, key);
    }
  }
  if (!isObject(record.scores)) throw new ContractError(`${code}_scores_invalid`);
  for (const key of Object.keys(record.scores)) {
    if (!SOCIAL_RELATIONSHIP_DIMENSIONS.has(key)) {
      throw new ContractError(`${code}_score_field_forbidden`, key);
    }
  }
  for (const dimension of SOCIAL_RELATIONSHIP_DIMENSIONS) {
    if (!isSocialScore(record.scores[dimension])) {
      throw new ContractError(`${code}_score_invalid`, dimension);
    }
  }
  validateSocialLastEvents(record.lastEvents, SOCIAL_RELATIONSHIP_DIMENSIONS, `${code}_last_events`);
  validateSocialAppliedEvents(record.appliedEvents, SOCIAL_RELATIONSHIP_DIMENSIONS, `${code}_applied_events`);
}

function validateSocialReputationRecord(save, observerId, subjectId, record) {
  const code = `save_social_reputation_${observerId}_${subjectId}`;
  if (!isObject(record)) throw new ContractError(`${code}_record_invalid`);
  for (const key of Object.keys(record)) {
    if (!['score', 'lastEvents', 'appliedEvents'].includes(key)) {
      throw new ContractError(`${code}_field_forbidden`, key);
    }
  }
  if (!isSocialScore(record.score)) throw new ContractError(`${code}_score_invalid`);
  validateSocialLastEvents(record.lastEvents, SOCIAL_REPUTATION_DIMENSIONS, `${code}_last_events`);
  validateSocialAppliedEvents(record.appliedEvents, SOCIAL_REPUTATION_DIMENSIONS, `${code}_applied_events`);
}

function collectSocialEventKeys(save) {
  const map = new Map();
  if (!Array.isArray(save.run?.events)) return map;
  for (const event of save.run.events) {
    if (!isObject(event) || typeof event.id !== 'string' || !event.id.length) continue;
    if (!Array.isArray(event.effects)) continue;
    for (const effect of event.effects) {
      if (!isObject(effect) || effect.type !== 'social.change') continue;
      if (effect.kind !== 'relationship' && effect.kind !== 'reputation') {
        throw new ContractError('save_social_event_invalid', 'kind');
      }
      const dimensions = effect.kind === 'relationship'
        ? SOCIAL_RELATIONSHIP_DIMENSIONS
        : SOCIAL_REPUTATION_DIMENSIONS;
      if (!dimensions.has(effect.dimension)) {
        throw new ContractError('save_social_event_invalid', 'dimension');
      }
      if (typeof effect.observerId !== 'string' || !effect.observerId.length
        || typeof effect.subjectId !== 'string' || !effect.subjectId.length) {
        throw new ContractError('save_social_event_invalid', 'actor');
      }
      const eventId = effect.eventId === undefined || effect.eventId === 'self'
        ? event.id
        : effect.eventId;
      if (typeof eventId !== 'string' || !eventId.length) {
        throw new ContractError('save_social_event_invalid', 'eventId');
      }
      const key = socialRecordKey(effect.observerId, effect.subjectId, effect.kind);
      if (!map.has(key)) map.set(key, new Set());
      map.get(key).add(socialEventKey(eventId, effect.dimension));
    }
  }
  return map;
}

function normalizeSocialRecord(observerId, subjectId, kind, record, eventKeys) {
  if (!isObject(record)) return;
  const recordKey = socialRecordKey(observerId, subjectId, kind);
  const expected = eventKeys.get(recordKey) || new Set();
  const lastEvents = Array.isArray(record.lastEvents) ? record.lastEvents : null;
  const lastKeys = new Set();
  if (lastEvents) {
    for (const entry of lastEvents) {
      if (!isObject(entry)
        || typeof entry.eventId !== 'string' || !entry.eventId.length
        || typeof entry.dimension !== 'string' || !entry.dimension.length) {
        return; // 结构错误交给 validateSocialCandidate
      }
      lastKeys.add(socialEventKey(entry.eventId, entry.dimension));
    }
  }

  if (record.appliedEvents === undefined) {
    const defaultScores = kind === 'relationship'
      ? Object.entries(SOCIAL_RELATIONSHIP_DEFAULTS)
        .every(([dimension, value]) => record.scores?.[dimension] === value)
      : record.score === SOCIAL_REPUTATION_DEFAULT;
    if (lastKeys.size === 0 && defaultScores) {
      record.appliedEvents = [];
      return;
    }
    // 旧 8A 档：Event.effects 不能证明直接 applySocialChange 的记账，
    // 不尝试自动重建；已有记录但缺永久账本时明确拒绝。
    throw new ContractError('save_social_applied_events_unrecoverable', recordKey);
  }

  if (!Array.isArray(record.appliedEvents)) return; // 结构错误交给 validateSocialCandidate
  const applied = new Set();
  for (const entry of record.appliedEvents) {
    if (!isObject(entry)
      || typeof entry.eventId !== 'string' || !entry.eventId.length
      || typeof entry.dimension !== 'string' || !entry.dimension.length) {
      continue;
    }
    applied.add(socialEventKey(entry.eventId, entry.dimension));
  }
  for (const key of lastKeys) {
    if (!applied.has(key)) {
      throw new ContractError('save_social_applied_events_incomplete', recordKey);
    }
  }
  for (const key of expected) {
    if (!applied.has(key)) {
      throw new ContractError('save_social_applied_events_incomplete', recordKey);
    }
  }
}

export function normalizeSocialCandidate(save) {
  const social = save.run?.social;
  if (social === undefined || !isObject(social)) return;
  const eventKeys = collectSocialEventKeys(save);
  if (isObject(social.relationships)) {
    for (const [observerId, subjects] of Object.entries(social.relationships)) {
      if (!isObject(subjects)) continue;
      for (const [subjectId, record] of Object.entries(subjects)) {
        normalizeSocialRecord(observerId, subjectId, 'relationship', record, eventKeys);
      }
    }
  }
  if (isObject(social.reputation)) {
    for (const [observerId, subjects] of Object.entries(social.reputation)) {
      if (!isObject(subjects)) continue;
      for (const [subjectId, record] of Object.entries(subjects)) {
        normalizeSocialRecord(observerId, subjectId, 'reputation', record, eventKeys);
      }
    }
  }
}

export function validateSocialCandidate(save) {
  const social = save.run?.social;
  if (social === undefined) return; // 旧档：读取默认，不补写
  if (!isObject(social)) throw new ContractError('save_social_invalid');
  for (const key of Object.keys(social)) {
    if (key !== 'relationships' && key !== 'reputation') {
      throw new ContractError('save_social_field_forbidden', key);
    }
  }
  let relationships;
  if (Object.hasOwn(social, 'relationships')) {
    relationships = social.relationships;
    if (!isObject(relationships)) throw new ContractError('save_social_relationships_invalid');
  } else {
    relationships = {};
  }
  for (const [observerId, subjects] of Object.entries(relationships)) {
    assertSocialActor(save, observerId, 'save_social_observer_invalid');
    if (!isObject(subjects)) throw new ContractError('save_social_subjects_invalid', observerId);
    for (const [subjectId, record] of Object.entries(subjects)) {
      assertSocialActor(save, subjectId, 'save_social_subject_invalid');
      validateSocialRelationshipRecord(save, observerId, subjectId, record);
    }
  }
  let reputation;
  if (Object.hasOwn(social, 'reputation')) {
    reputation = social.reputation;
    if (!isObject(reputation)) throw new ContractError('save_social_reputation_invalid');
  } else {
    reputation = {};
  }
  for (const [observerId, subjects] of Object.entries(reputation)) {
    assertSocialActor(save, observerId, 'save_social_observer_invalid');
    if (!isObject(subjects)) throw new ContractError('save_social_subjects_invalid', observerId);
    for (const [subjectId, record] of Object.entries(subjects)) {
      assertSocialActor(save, subjectId, 'save_social_subject_invalid');
      validateSocialReputationRecord(save, observerId, subjectId, record);
    }
  }
}

/**
 * 导入预备：只读当前状态，不修改。
 * 成功返回 candidate；失败返回 current，并明确错误。
 *
 * migrate 是调用方提供的受信版本逻辑，不会自动套用 applySafeDefaults 的深空白名单；
 * 后验结构校验也不证明权威事实未被编造或既往随机结果未被改写。
 * 生产迁移器必须由版本代码维护，不能由模型在运行时临时提供。
 *
 * validateCandidate 是调用方提供的可选钩子：在通用结构校验、normalize 与 migrate
 * 都完成之后，对最终候选调用一次；抛错则本次导入失败（candidate=null，
 * current 与输入存档不变）。没有 migrate 时校验的就是原始候选。
 * 通用存档格式不知道参考运行时的 rules.time / skylight，
 * 这些额外规则由调用方（例如 reference/save-import.mjs）注入。
 */
export function prepareSaveImport(current, save, { migrate = null, validateCandidate = null } = {}) {
  try {
    const checked = clone(save);
    validateSaveFile(checked);
    normalizeSocialCandidate(checked);
    validateSocialCandidate(checked);
  } catch (error) {
    return { ok: false, error, current, candidate: null, invalidatedTaskIds: [] };
  }
  try {
    let candidate = clone(save);
    if (typeof migrate === 'function') {
      const migrated = migrate(candidate);
      if (!isObject(migrated)) throw new ContractError('migration_result_invalid');
      candidate = migrated;
    }
    validateSaveFile(candidate);
    normalizeSocialCandidate(candidate);
    validateSocialCandidate(candidate);
    if (typeof validateCandidate === 'function') validateCandidate(candidate);
    return {
      ok: true,
      error: null,
      current,
      candidate,
      invalidatedTaskIds: extractPendingTaskIds(current)
    };
  } catch (error) {
    return { ok: false, error, current, candidate: null, invalidatedTaskIds: [] };
  }
}

/**
 * 成功预备后整体切换；失败时返回原 current，不做任何替换。
 * 成功后调用方必须同时接管 randomState 和 contentRefs，不能只恢复 world/run/meta。
 */
export function applyPreparedSave(current, prepared) {
  if (!prepared?.ok || !prepared.candidate) return current;
  return {
    world: clone(prepared.candidate.world),
    run: clone(prepared.candidate.run),
    meta: clone(prepared.candidate.meta),
    randomState: clone(prepared.candidate.randomState ?? {}),
    contentRefs: clone(prepared.candidate.contentRefs ?? [])
  };
}

export function saveFileFromState(state, {
  contentRefs = [],
  randomState = {},
  createdAt = new Date().toISOString()
} = {}) {
  if (!isObject(state)) throw new TypeError('save_state_invalid');
  const run = clone(state.run ?? {});
  const meta = clone(state.meta ?? {});
  delete run.pendingTasks;
  delete meta.pendingTasks;
  const save = {
    format: 'world-runtime-save',
    saveVersion: 1,
    protocolVersion: '0.2.0',
    createdAt,
    world: clone(state.world ?? {}),
    run,
    meta,
    contentRefs: clone(contentRefs),
    pendingTasks: [],
    randomState: clone(randomState)
  };
  normalizeSocialCandidate(save);
  validateSocialCandidate(save);
  validateSaveFile(save);
  return save;
}

export { SAFE_DEFAULT_PATHS };

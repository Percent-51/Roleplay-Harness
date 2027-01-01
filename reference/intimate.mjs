/**
 * intimate 纯状态机（阶段九 9B-1）。
 *
 * 只做**数据契约 + 纯函数转移**：同意、边界、隐私、阶段、强度、事件记忆。
 * 不改引擎、不写存档、不接 effect/commit/RPH，也不生成任何内容。
 *
 * 边界：
 * - 不是权限来源：本模块只回答“记录处于什么阶段、转移是否合法”，
 *   世界事实仍由 Core 的 Action/Effect/Commit 语义决定；
 * - 不读文件、不读当前时间、不使用随机源，同一 `(record, event)` 结果恒定；
 * - 输入不修改：所有转移返回新记录（嵌套数组/对象均为副本），输入可冻结；
 * - 非法记录/事件抛 `ContractError`，不静默修正（重复项不会悄悄去掉）。
 *
 * 隐私快照（`privacy`）由调用方提供：本切片不检查门、地点是否真实存在，
 * 也不检查目击者是否真在附近；真实门/目击由 9B-2/引擎接线。
 *
 * 已拍板细节（规格未逐字规定，本实现固定为下列行为，见 `docs/conformance.md` §1.25）：
 * 1. 冲突判定为**字符串精确相等**：`scope` 中任一项等于某条 `boundary` 即冲突；
 * 2. `scope` / `boundaries` / `witnesses` / `memory.eventIds` 均要求去重，
 *    重复项按非法记录处理（`intimate_invalid`），不做静默折叠；
 *    `scope` ≤16、`boundaries` ≤32、`eventIds` ≤64；
 *    `witnesses` **没有固定上限**（由世界里实际 NPC 数自然约束），
 *    只要求数组、每项非空且 ≤120、不重复；本模块不截短、不折叠、不伪造全量见证；
 * 3. `accept` 的检查顺序：事件形状 → 撤回 → 阶段 → `scope` 结构 → `scope` 非空
 *    → 隐私 → 边界冲突；因此空 `scope` 报 `intimate_consent_required`，与是否私密无关；
 * 4. `propose`/`accept` 在 `withdrawn=true` 时先报 `intimate_consent_withdrawn`，
 *    再判阶段，保证撤回语义不会被阶段错误掩盖；
 * 5. `scene` 中**新增**边界一律立即撤回（aftercare + withdrawn），即使新边界与当前
 *    `scope` 不冲突；重复添加已存在的边界是 no-op（幂等），不改阶段；
 *    非 `scene` 阶段新增的边界若已在当前 `scope` 里 → `intimate_boundary_violation`
 *    （入库会与 scope 冲突；不删 scope、不返回坏记录）；`boundary.remove` 不改阶段；
 * 6. `scene` 中 `privacy.set` 若新快照不私密 → 写入新快照并立即撤回
 *    （aftercare + withdrawn），与 `boundary.add` 一致，不产出“scene 但非私密”的记录；
 * 7. 重复 `boundary.add` 与重复 `event.record` 幂等（不报错、不重复追加）；
 * 8. `reset` 清空 `consent` / `privacy` / `intensity`（回默认值），
 *    保留 `boundaries` 与 `memory`。
 */

import { ContractError } from '../src/validate.mjs';

export const INTIMATE_PHASES = Object.freeze([
  'none',
  'approach',
  'negotiation',
  'scene',
  'aftercare'
]);

export const INTIMATE_INTENSITIES = Object.freeze(['low', 'medium', 'high']);

const PHASE_SET = new Set(INTIMATE_PHASES);
const INTENSITY_SET = new Set(INTIMATE_INTENSITIES);

const MAX_TEXT_LENGTH = 120;
const MAX_SCOPE = 16;
const MAX_BOUNDARIES = 32;
const MAX_EVENTS = 64;

const RECORD_KEYS = new Set(['phase', 'consent', 'boundaries', 'privacy', 'intensity', 'memory']);
const CONSENT_KEYS = new Set(['given', 'scope', 'withdrawn']);
const PRIVACY_KEYS = new Set(['placeId', 'doorClosed', 'witnesses']);
const MEMORY_KEYS = new Set(['eventIds']);

const EVENT_KEYS = Object.freeze({
  approach: new Set(['type']),
  propose: new Set(['type']),
  accept: new Set(['type', 'scope']),
  withdraw: new Set(['type']),
  aftercare: new Set(['type']),
  reset: new Set(['type']),
  'boundary.add': new Set(['type', 'boundary']),
  'boundary.remove': new Set(['type', 'boundary']),
  'privacy.set': new Set(['type', 'privacy']),
  'intensity.set': new Set(['type', 'intensity']),
  'event.record': new Set(['type', 'eventId'])
});

function fail(code, detail = '') {
  throw new ContractError(code, detail);
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function rejectUnknownKeys(value, allowed, field) {
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) fail('intimate_invalid', `${field}_unknown_field:${key}`);
  }
}

function requireKey(value, key, field) {
  if (!Object.hasOwn(value, key)) fail('intimate_invalid', `${field}_missing_field:${key}`);
}

function requireText(value, field) {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_TEXT_LENGTH) {
    fail('intimate_invalid', field);
  }
  return value;
}

/**
 * 去重文本列表：每项非空且 ≤120，长度 ≤max（`max` 省略时不设长度上限）。
 * 重复项按非法记录处理（`${field}_duplicate`），不静默折叠。
 */
function requireTextList(value, field, max = Infinity) {
  if (!Array.isArray(value) || value.length > max) fail('intimate_invalid', field);
  const seen = new Set();
  for (const item of value) {
    requireText(item, `${field}_item`);
    if (seen.has(item)) fail('intimate_invalid', `${field}_duplicate:${item}`);
    seen.add(item);
  }
  return value;
}

function requirePrivacySnapshot(privacy, field = 'privacy') {
  if (!isObject(privacy)) fail('intimate_invalid', field);
  rejectUnknownKeys(privacy, PRIVACY_KEYS, field);
  for (const key of PRIVACY_KEYS) requireKey(privacy, key, field);
  if (privacy.placeId !== null) requireText(privacy.placeId, `${field}.placeId`);
  if (typeof privacy.doorClosed !== 'boolean') fail('intimate_invalid', `${field}.doorClosed`);
  // 目击者没有固定上限：世界里有几个在场 NPC 就可能有几个目击者。
  // 只要求数组、每项非空且 ≤120、不重复；不截短也不静默去重。
  requireTextList(privacy.witnesses, `${field}.witnesses`);
  return privacy;
}

/** 规格 §2.3 的私密判定：地点非空 + 门已关 + 无目击者。 */
function privacySnapshotIsPrivate(privacy) {
  return privacy.placeId !== null
    && privacy.placeId.length > 0
    && privacy.doorClosed === true
    && privacy.witnesses.length === 0;
}

function firstBoundaryConflict(scope, boundaries) {
  const boundarySet = new Set(boundaries);
  for (const item of scope) {
    if (boundarySet.has(item)) return item;
  }
  return null;
}

function cloneRecord(record) {
  return {
    phase: record.phase,
    consent: {
      given: record.consent.given,
      scope: [...record.consent.scope],
      withdrawn: record.consent.withdrawn
    },
    boundaries: [...record.boundaries],
    privacy: {
      placeId: record.privacy.placeId,
      doorClosed: record.privacy.doorClosed,
      witnesses: [...record.privacy.witnesses]
    },
    intensity: record.intensity,
    memory: { eventIds: [...record.memory.eventIds] }
  };
}

function defaultConsent() {
  return { given: false, scope: [], withdrawn: false };
}

function defaultPrivacy() {
  return { placeId: null, doorClosed: false, witnesses: [] };
}

/** 新建默认记录（阶段 none、未同意、无边界、非私密、强度 low、无事件）。 */
export function createIntimateRecord() {
  return {
    phase: 'none',
    consent: defaultConsent(),
    boundaries: [],
    privacy: defaultPrivacy(),
    intensity: 'low',
    memory: { eventIds: [] }
  };
}

/**
 * 校验一条 intimate 记录并断言其状态不变量，合法返回 `true`。
 *
 * 结构：未知/缺失字段、错误类型、超长字符串、重复项、超上限 → `intimate_invalid`；
 * 不变量：`consent.given` 仅在 `scene`、`scene` 必须私密且 `scope` 非空、
 * `scope` 与 `boundaries` 不得冲突（`intimate_boundary_violation`）、
 * `withdrawn=true` 时 `given=false` 且 `scope=[]` → 对应的 `intimate_*` 错误码。
 */
export function validateIntimateRecord(record) {
  if (!isObject(record)) fail('intimate_invalid', 'record');
  rejectUnknownKeys(record, RECORD_KEYS, 'record');
  for (const key of RECORD_KEYS) requireKey(record, key, 'record');

  if (!PHASE_SET.has(record.phase)) fail('intimate_invalid', 'phase');
  if (!INTENSITY_SET.has(record.intensity)) fail('intimate_invalid', 'intensity');

  const consent = record.consent;
  if (!isObject(consent)) fail('intimate_invalid', 'consent');
  rejectUnknownKeys(consent, CONSENT_KEYS, 'consent');
  for (const key of CONSENT_KEYS) requireKey(consent, key, 'consent');
  if (typeof consent.given !== 'boolean') fail('intimate_invalid', 'consent.given');
  if (typeof consent.withdrawn !== 'boolean') fail('intimate_invalid', 'consent.withdrawn');
  requireTextList(consent.scope, 'consent.scope', MAX_SCOPE);

  requireTextList(record.boundaries, 'boundaries', MAX_BOUNDARIES);
  requirePrivacySnapshot(record.privacy);

  if (!isObject(record.memory)) fail('intimate_invalid', 'memory');
  rejectUnknownKeys(record.memory, MEMORY_KEYS, 'memory');
  for (const key of MEMORY_KEYS) requireKey(record.memory, key, 'memory');
  requireTextList(record.memory.eventIds, 'memory.eventIds', MAX_EVENTS);

  // 状态不变量：同意只存在于 scene，且 scene 必须已同意、私密、范围非空、不越界。
  if (consent.given && record.phase !== 'scene') {
    fail('intimate_invalid', 'consent.given_outside_scene');
  }
  if (record.phase === 'scene' && consent.given !== true) {
    fail('intimate_consent_required', 'scene');
  }
  if (consent.given && consent.scope.length === 0) {
    fail('intimate_consent_required', 'consent.scope');
  }
  if (record.phase === 'scene' && !privacySnapshotIsPrivate(record.privacy)) {
    fail('intimate_privacy_required', 'scene');
  }
  const conflict = firstBoundaryConflict(consent.scope, record.boundaries);
  if (conflict !== null) fail('intimate_boundary_violation', conflict);
  if (consent.withdrawn && (consent.given || consent.scope.length > 0)) {
    fail('intimate_invalid', 'consent.withdrawn');
  }
  return true;
}

/**
 * 隐私快照是否满足规格 §2.3。
 *
 * 要求传入**合法记录**（先跑 `validateIntimateRecord`）：非法记录抛错，
 * 不返回“看似 false 的通过”。
 */
export function isIntimatePrivate(record) {
  validateIntimateRecord(record);
  return privacySnapshotIsPrivate(record.privacy);
}

function phaseInvalid(eventType, phase) {
  fail('intimate_phase_invalid', `${eventType}:${phase}`);
}

function requireEventShape(event, type) {
  if (!isObject(event)) fail('intimate_invalid', 'event');
  if (!Object.hasOwn(EVENT_KEYS, type)) fail('intimate_invalid', `event.type:${String(type)}`);
  rejectUnknownKeys(event, EVENT_KEYS[type], `event.${type}`);
}

function requireScope(event) {
  if (!Array.isArray(event.scope)) fail('intimate_invalid', 'accept.scope');
  if (event.scope.length === 0) fail('intimate_consent_required', 'accept.scope');
  return requireTextList(event.scope, 'accept.scope', MAX_SCOPE);
}

/** 撤回：立即 aftercare，清空同意范围并标记 withdrawn（需 reset 才能重新协商）。 */
function applyWithdrawal(record) {
  return {
    ...cloneRecord(record),
    phase: 'aftercare',
    consent: { given: false, scope: [], withdrawn: true }
  };
}

function applyBoundaryAdd(record, event) {
  const boundary = requireText(event.boundary, 'boundary.add.boundary');
  const next = cloneRecord(record);
  // 重复添加是 no-op（幂等）：既不入库，也不触发 scene 内的退出。
  if (next.boundaries.includes(boundary)) return next;
  if (next.boundaries.length >= MAX_BOUNDARIES) fail('intimate_invalid', 'boundaries');
  // 非 scene 且该边界已在当前同意范围里：入库就会与 scope 冲突，
  // 直接拒绝，不删 scope、也不返回一条校验不过的记录。
  // （scene 中新增边界走下方撤回，撤回会清空 scope，因此不会留下冲突记录。）
  if (record.phase !== 'scene' && record.consent.scope.includes(boundary)) {
    fail('intimate_boundary_violation', boundary);
  }
  next.boundaries.push(boundary);
  // scene 中新增边界一律立即退出，不留在 scene。
  if (record.phase === 'scene') return applyWithdrawal(next);
  return next;
}

function applyBoundaryRemove(record, event) {
  const boundary = requireText(event.boundary, 'boundary.remove.boundary');
  const next = cloneRecord(record);
  const index = next.boundaries.indexOf(boundary);
  if (index === -1) fail('intimate_invalid', `boundary.remove:${boundary}`);
  next.boundaries.splice(index, 1);
  return next;
}

function applyPrivacySet(record, event) {
  requirePrivacySnapshot(event.privacy, 'privacy.set.privacy');
  const next = cloneRecord(record);
  next.privacy = {
    placeId: event.privacy.placeId,
    doorClosed: event.privacy.doorClosed,
    witnesses: [...event.privacy.witnesses]
  };
  // scene 内隐私条件被打破：写入新快照并立即撤回，不留下“scene 但非私密”的记录。
  if (record.phase === 'scene' && !privacySnapshotIsPrivate(next.privacy)) {
    return applyWithdrawal(next);
  }
  return next;
}

function applyIntensitySet(record, event) {
  if (!INTENSITY_SET.has(event.intensity)) fail('intimate_invalid', 'intensity.set.intensity');
  const next = cloneRecord(record);
  next.intensity = event.intensity;
  return next;
}

function applyEventRecord(record, event) {
  const eventId = requireText(event.eventId, 'event.record.eventId');
  const next = cloneRecord(record);
  if (next.memory.eventIds.includes(eventId)) return next;
  if (next.memory.eventIds.length >= MAX_EVENTS) fail('intimate_invalid', 'memory.eventIds');
  next.memory.eventIds.push(eventId);
  return next;
}

/**
 * 应用一个事件，返回新记录；不修改入参。
 *
 * 事件表见 `docs/phase9b1-intimate-profile-spec.md` §3；非法事件/转移抛
 * `ContractError`（`intimate_invalid` / `intimate_phase_invalid` /
 * `intimate_consent_required` / `intimate_consent_withdrawn` /
 * `intimate_boundary_violation` / `intimate_privacy_required`）。
 */
export function transitionIntimate(record, event) {
  validateIntimateRecord(record);
  if (!isObject(event)) fail('intimate_invalid', 'event');
  const type = event.type;
  requireEventShape(event, type);
  const phase = record.phase;

  switch (type) {
    case 'approach': {
      if (phase !== 'none' && phase !== 'aftercare') phaseInvalid(type, phase);
      const next = cloneRecord(record);
      next.phase = 'approach';
      return next;
    }
    case 'propose': {
      if (record.consent.withdrawn) fail('intimate_consent_withdrawn', 'propose');
      if (phase !== 'approach') phaseInvalid(type, phase);
      const next = cloneRecord(record);
      next.phase = 'negotiation';
      return next;
    }
    case 'accept': {
      if (record.consent.withdrawn) fail('intimate_consent_withdrawn', 'accept');
      if (phase !== 'negotiation') phaseInvalid(type, phase);
      const scope = requireScope(event);
      if (!privacySnapshotIsPrivate(record.privacy)) fail('intimate_privacy_required', 'accept');
      const conflict = firstBoundaryConflict(scope, record.boundaries);
      if (conflict !== null) fail('intimate_boundary_violation', conflict);
      const next = cloneRecord(record);
      next.phase = 'scene';
      next.consent = { given: true, scope: [...scope], withdrawn: false };
      return next;
    }
    case 'withdraw': {
      if (phase === 'none') phaseInvalid(type, phase);
      return applyWithdrawal(record);
    }
    case 'aftercare': {
      if (phase !== 'negotiation' && phase !== 'scene') phaseInvalid(type, phase);
      const next = cloneRecord(record);
      next.phase = 'aftercare';
      next.consent = {
        given: false,
        scope: [],
        withdrawn: record.consent.withdrawn
      };
      return next;
    }
    case 'reset': {
      const next = cloneRecord(record);
      next.phase = 'none';
      next.consent = defaultConsent();
      next.privacy = defaultPrivacy();
      next.intensity = 'low';
      return next;
    }
    case 'boundary.add':
      return applyBoundaryAdd(record, event);
    case 'boundary.remove':
      return applyBoundaryRemove(record, event);
    case 'privacy.set':
      return applyPrivacySet(record, event);
    case 'intensity.set':
      return applyIntensitySet(record, event);
    case 'event.record':
      return applyEventRecord(record, event);
    default:
      fail('intimate_invalid', `event.type:${String(type)}`);
  }
}

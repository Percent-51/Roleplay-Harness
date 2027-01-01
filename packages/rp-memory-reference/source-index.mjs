/**
 * rp-memory-reference / source-index：输入校验、来源定位、确定性摘要。
 *
 * 本文件只做三件事：
 * 1. 把宿主给出的只读来源与显式关系规范化成不可变快照；
 * 2. 提供 sourceRef 解析（实例/分支/修订）；
 * 3. 计算 scopeHash 与内容 hash。
 *
 * 不读文件/时间/随机源，不调用模型，不写任何状态。
 */

import { createHash } from 'node:crypto';

/** 本模块的 schema 版本；参与 scopeHash。 */
export const MEMORY_SCHEMA_VERSION = 'rp-memory-reference-0.1';

/** 合同规定的错误类型：`code` 与 `detail` 都是稳定观测点。 */
export class MemoryReferenceError extends Error {
  constructor(code, detail = '') {
    super(detail ? `${code}:${detail}` : code);
    this.name = 'MemoryReferenceError';
    this.code = code;
    this.detail = detail;
  }
}

export function fail(code, detail = '') {
  throw new MemoryReferenceError(code, detail);
}

export function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function isNonEmptyString(value) {
  return typeof value === 'string' && value.length > 0;
}

export function isNonNegativeSafeInteger(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

export function compareIds(left, right) {
  if (left === right) return 0;
  return String(left) < String(right) ? -1 : 1;
}

/** 顶层 reader 输入只接受这些字段；拼错字段不得静默忽略。 */
const READER_KEYS = new Set(['instanceId', 'branchId', 'policyVersion', 'sources', 'relations']);
const SOURCE_KEYS = new Set(['sourceId', 'revision', 'text', 'clock', 'keywords', 'entities']);
const RELATIONS_KEYS = new Set(['observations', 'tellings', 'beliefs']);
const REF_KEYS = new Set(['instanceId', 'branchId', 'sourceId', 'revision']);
const OBSERVATION_KEYS = new Set(['observationId', 'observerId', 'sourceRef', 'clock']);
const TELLING_KEYS = new Set([
  'tellingId', 'tellerId', 'recipientId', 'statementSourceRef', 'aboutSourceRef', 'clock'
]);
const BELIEF_KEYS = new Set([
  'beliefId', 'holderId', 'objectSourceRef', 'basis', 'evidenceSourceRefs', 'confidence', 'clock'
]);
const BELIEF_BASES = new Set(['observation', 'told', 'inference']);

export function assertReaderInput(input) {
  if (!isPlainObject(input)) fail('memory_input_invalid', 'reader');
  for (const key of Object.keys(input)) {
    if (!READER_KEYS.has(key)) fail('memory_input_invalid', `reader.${key}`);
  }
}

function assertKeys(value, allowed, detail) {
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) fail('memory_input_invalid', `${detail}.${key}`);
  }
}

/** 递归排序对象的 canonical JSON；只接受 JSON 值。 */
export function canonicalJson(value) {
  return JSON.stringify(canonicalize(value));
}

function canonicalize(value) {
  if (Array.isArray(value)) return value.map((item) => canonicalize(item));
  if (isPlainObject(value)) {
    const out = {};
    for (const key of Object.keys(value).sort(compareIds)) out[key] = canonicalize(value[key]);
    return out;
  }
  return value;
}

export function sha256Of(text) {
  return `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
}

export function contentHashOf(value) {
  return sha256Of(canonicalJson(value));
}

function normalizeStringList(value, detail) {
  if (value === undefined) return Object.freeze([]);
  if (!Array.isArray(value)) fail('memory_input_invalid', detail);
  const seen = new Set();
  const out = [];
  for (const item of value) {
    if (!isNonEmptyString(item)) fail('memory_input_invalid', detail);
    if (seen.has(item)) continue;
    seen.add(item);
    out.push(item);
  }
  out.sort(compareIds);
  return Object.freeze(out);
}

function normalizeSources(rawSources) {
  if (!Array.isArray(rawSources)) fail('memory_input_invalid', 'sources');

  const sources = [];
  const byId = new Map();
  const seenRefs = new Map();

  for (const raw of rawSources) {
    if (!isPlainObject(raw)) fail('memory_input_invalid', 'sources');
    assertKeys(raw, SOURCE_KEYS, 'sources');
    const { sourceId, revision, text, clock, keywords, entities } = raw;
    if (!isNonEmptyString(sourceId)) fail('memory_input_invalid', 'sources.sourceId');
    if (!isNonEmptyString(revision)) fail('memory_input_invalid', 'sources.revision');
    if (!isNonEmptyString(text)) fail('memory_input_invalid', 'sources.text');
    if (clock !== undefined && !isNonNegativeSafeInteger(clock)) {
      fail('memory_input_invalid', 'sources.clock');
    }

    const contentHash = sha256Of(text);
    const refKey = `${sourceId}\u0000${revision}`;
    const prior = seenRefs.get(refKey);
    if (prior !== undefined) {
      if (prior.text === text) fail('memory_source_duplicate', `${sourceId}@${revision}`);
      fail('memory_source_conflict', `${sourceId}@${revision}`);
    }
    seenRefs.set(refKey, { text });
    if (byId.has(sourceId)) fail('memory_source_conflict', `${sourceId}:multiple-revisions`);

    const source = Object.freeze({
      sourceId,
      revision,
      text,
      contentHash,
      clock: clock === undefined ? null : clock,
      keywords: normalizeStringList(keywords, 'sources.keywords'),
      entities: normalizeStringList(entities, 'sources.entities')
    });
    byId.set(sourceId, source);
    sources.push(source);
  }

  sources.sort((left, right) => compareIds(left.sourceId, right.sourceId));
  return { sources: Object.freeze(sources), byId };
}

/** 把 ref 规范成完整四字段；缺省实例/分支由 reader 身份补齐。 */
function normalizeRef(raw, identity) {
  if (!isPlainObject(raw)) fail('memory_input_invalid', 'sourceRef');
  assertKeys(raw, REF_KEYS, 'sourceRef');
  const { instanceId, branchId, sourceId, revision } = raw;
  if (!isNonEmptyString(sourceId)) fail('memory_input_invalid', 'sourceRef.sourceId');
  if (!isNonEmptyString(revision)) fail('memory_input_invalid', 'sourceRef.revision');
  const resolvedInstanceId = instanceId === undefined ? identity.instanceId : instanceId;
  const resolvedBranchId = branchId === undefined ? identity.branchId : branchId;
  if (!isNonEmptyString(resolvedInstanceId)) fail('memory_input_invalid', 'sourceRef.instanceId');
  if (!isNonEmptyString(resolvedBranchId)) fail('memory_input_invalid', 'sourceRef.branchId');
  return { instanceId: resolvedInstanceId, branchId: resolvedBranchId, sourceId, revision };
}

/**
 * 只做 sourceRef 形状与自身 scope 校验，不查来源是否存在、不透露修订。
 * 角色 read 用它先过“自身 scope”，再由调用方判断观察者资格。
 */
export function normalizeSourceRef(raw, identity) {
  const ref = normalizeRef(raw, identity);
  if (ref.instanceId !== identity.instanceId) {
    fail('memory_reference_scope_mismatch', 'instanceId');
  }
  if (ref.branchId !== identity.branchId) {
    fail('memory_reference_scope_mismatch', 'branchId');
  }
  return Object.freeze(ref);
}

/**
 * 解析一个来源引用。
 *
 * 返回 `{ source, ref }`；sourceId 不存在时返回 `null`（由调用方决定
 * dangling 还是 not-available）。实例/分支/修订错配一律显式报错，
 * 不拿同号旧分支或旧修订凑答案。
 */
export function resolveReference(raw, identity, sourcesById) {
  const ref = normalizeSourceRef(raw, identity);
  const source = sourcesById.get(ref.sourceId);
  if (source === undefined) return null;
  if (source.revision !== ref.revision) {
    fail('memory_reference_revision_mismatch', `${ref.sourceId}@${ref.revision}`);
  }
  return {
    source,
    ref: Object.freeze({
      instanceId: ref.instanceId,
      branchId: ref.branchId,
      sourceId: ref.sourceId,
      revision: ref.revision
    })
  };
}

function refLabelFromRaw(raw) {
  if (!isPlainObject(raw)) return 'sourceRef';
  const sourceId = isNonEmptyString(raw.sourceId) ? raw.sourceId : '?';
  const revision = isNonEmptyString(raw.revision) ? raw.revision : '?';
  return `${sourceId}@${revision}`;
}

function relationClockOf(raw, detail) {
  if (!isNonNegativeSafeInteger(raw.clock)) fail('memory_relation_invalid', detail);
  return raw.clock;
}

function relationIdOf(raw, key, detail, seen) {
  const id = raw[key];
  if (!isNonEmptyString(id)) fail('memory_relation_invalid', detail);
  if (seen.has(id)) fail('memory_relation_duplicate', id);
  seen.add(id);
  return id;
}

/**
 * 规范化三类显式关系，并在此处完成引用完整性、信念授权与 basis 检查。
 * 返回冻结数组；`observedGrants/toldGrants` 供 observer-view 构建读取索引。
 */
export function normalizeRelations(rawRelations, identity, sourcesById) {
  const input = rawRelations;
  if (!isPlainObject(input)) fail('memory_input_invalid', 'relations');
  assertKeys(input, RELATIONS_KEYS, 'relations');

  const listOf = (name) => {
    if (!Object.hasOwn(input, name) || !Array.isArray(input[name])) {
      fail('memory_input_invalid', `relations.${name}`);
    }
    return input[name];
  };

  const seenRelationIds = new Set();
  const observedGrants = new Map(); // observerId -> Set<sourceId>
  const toldGrants = new Map();     // recipientId -> Set<sourceId>

  const observations = [];
  for (const raw of listOf('observations')) {
    if (!isPlainObject(raw)) fail('memory_relation_invalid', 'observation');
    assertKeys(raw, OBSERVATION_KEYS, 'observation');
    const observationId = relationIdOf(raw, 'observationId', 'observation', seenRelationIds);
    if (!isNonEmptyString(raw.observerId)) fail('memory_relation_invalid', 'observation');
    relationClockOf(raw, 'observation');
    const resolved = resolveReference(raw.sourceRef, identity, sourcesById);
    if (resolved === null) fail('memory_reference_dangling', refLabelFromRaw(raw.sourceRef));

    if (!observedGrants.has(raw.observerId)) observedGrants.set(raw.observerId, new Set());
    observedGrants.get(raw.observerId).add(resolved.ref.sourceId);
    observations.push(Object.freeze({
      observationId,
      observerId: raw.observerId,
      sourceRef: resolved.ref,
      clock: raw.clock
    }));
  }

  const tellings = [];
  for (const raw of listOf('tellings')) {
    if (!isPlainObject(raw)) fail('memory_relation_invalid', 'telling');
    assertKeys(raw, TELLING_KEYS, 'telling');
    const tellingId = relationIdOf(raw, 'tellingId', 'telling', seenRelationIds);
    if (!isNonEmptyString(raw.tellerId)) fail('memory_relation_invalid', 'telling');
    if (!isNonEmptyString(raw.recipientId)) fail('memory_relation_invalid', 'telling');
    if (raw.tellerId === raw.recipientId) fail('memory_relation_invalid', 'telling');
    relationClockOf(raw, 'telling');

    const statement = resolveReference(raw.statementSourceRef, identity, sourcesById);
    if (statement === null) fail('memory_reference_dangling', refLabelFromRaw(raw.statementSourceRef));
    let about = null;
    if (raw.aboutSourceRef !== undefined) {
      const resolvedAbout = resolveReference(raw.aboutSourceRef, identity, sourcesById);
      if (resolvedAbout === null) fail('memory_reference_dangling', refLabelFromRaw(raw.aboutSourceRef));
      about = resolvedAbout.ref;
    }

    if (!toldGrants.has(raw.recipientId)) toldGrants.set(raw.recipientId, new Set());
    toldGrants.get(raw.recipientId).add(statement.ref.sourceId);
    tellings.push(Object.freeze({
      tellingId,
      tellerId: raw.tellerId,
      recipientId: raw.recipientId,
      statementSourceRef: statement.ref,
      aboutSourceRef: about,
      clock: raw.clock
    }));
  }

  const beliefs = [];
  for (const raw of listOf('beliefs')) {
    if (!isPlainObject(raw)) fail('memory_relation_invalid', 'belief');
    assertKeys(raw, BELIEF_KEYS, 'belief');
    const beliefId = relationIdOf(raw, 'beliefId', 'belief', seenRelationIds);
    if (!isNonEmptyString(raw.holderId)) fail('memory_relation_invalid', 'belief');
    if (!BELIEF_BASES.has(raw.basis)) fail('memory_relation_invalid', 'belief');
    relationClockOf(raw, 'belief');
    if (raw.confidence !== undefined
      && (typeof raw.confidence !== 'number' || !Number.isFinite(raw.confidence)
        || raw.confidence < 0 || raw.confidence > 1)) {
      fail('memory_relation_invalid', 'belief');
    }
    if (!Array.isArray(raw.evidenceSourceRefs) || raw.evidenceSourceRefs.length === 0) {
      fail('memory_relation_invalid', 'belief');
    }

    const object = resolveReference(raw.objectSourceRef, identity, sourcesById);
    if (object === null) fail('memory_reference_dangling', refLabelFromRaw(raw.objectSourceRef));

    const observedSet = observedGrants.get(raw.holderId);
    const toldSet = toldGrants.get(raw.holderId);
    const observed = observedSet !== undefined && observedSet.has(object.ref.sourceId);
    const told = toldSet !== undefined && toldSet.has(object.ref.sourceId);
    if (!observed && !told) fail('memory_belief_access_missing', beliefId);
    if (raw.basis === 'observation' && !observed) {
      fail('memory_belief_basis_unsupported', beliefId);
    }
    if (raw.basis === 'told' && !told) {
      fail('memory_belief_basis_unsupported', beliefId);
    }

    const evidenceRefs = [];
    for (const evidenceRaw of raw.evidenceSourceRefs) {
      const evidence = resolveReference(evidenceRaw, identity, sourcesById);
      if (evidence === null) fail('memory_reference_dangling', refLabelFromRaw(evidenceRaw));
      evidenceRefs.push(evidence.ref);
    }

    const belief = {
      beliefId,
      holderId: raw.holderId,
      objectSourceRef: object.ref,
      basis: raw.basis,
      evidenceRefs: Object.freeze(evidenceRefs),
      clock: raw.clock
    };
    if (raw.confidence !== undefined) belief.confidence = raw.confidence;
    beliefs.push(Object.freeze(belief));
  }

  observations.sort((left, right) => compareIds(left.observationId, right.observationId));
  tellings.sort((left, right) => compareIds(left.tellingId, right.tellingId));
  beliefs.sort((left, right) => compareIds(left.beliefId, right.beliefId));

  return {
    observations: Object.freeze(observations),
    tellings: Object.freeze(tellings),
    beliefs: Object.freeze(beliefs),
    observedGrants,
    toldGrants
  };
}

function relationPayload(relations) {
  return {
    observations: relations.observations.map((entry) => ({
      observationId: entry.observationId,
      observerId: entry.observerId,
      sourceRef: entry.sourceRef,
      clock: entry.clock
    })),
    tellings: relations.tellings.map((entry) => ({
      tellingId: entry.tellingId,
      tellerId: entry.tellerId,
      recipientId: entry.recipientId,
      statementSourceRef: entry.statementSourceRef,
      aboutSourceRef: entry.aboutSourceRef,
      clock: entry.clock
    })),
    beliefs: relations.beliefs.map((entry) => ({
      beliefId: entry.beliefId,
      holderId: entry.holderId,
      objectSourceRef: entry.objectSourceRef,
      basis: entry.basis,
      evidenceRefs: entry.evidenceRefs,
      confidence: entry.confidence === undefined ? null : entry.confidence,
      clock: entry.clock
    }))
  };
}

export function buildScopeHash(identity, sources, relations) {
  return contentHashOf({
    schema: MEMORY_SCHEMA_VERSION,
    instanceId: identity.instanceId,
    branchId: identity.branchId,
    policyVersion: identity.policyVersion,
    sources: sources.map((source) => ({
      sourceId: source.sourceId,
      revision: source.revision,
      contentHash: source.contentHash,
      clock: source.clock,
      keywords: source.keywords,
      entities: source.entities
    })),
    relations: relationPayload(relations)
  });
}

export function normalizeIdentity(input) {
  if (!isNonEmptyString(input.instanceId)) fail('memory_input_invalid', 'instanceId');
  if (!isNonEmptyString(input.branchId)) fail('memory_input_invalid', 'branchId');
  if (!isNonEmptyString(input.policyVersion)) fail('memory_input_invalid', 'policyVersion');
  return Object.freeze({
    instanceId: input.instanceId,
    branchId: input.branchId,
    policyVersion: input.policyVersion
  });
}

/** 供 index.mjs 使用的完整快照构建。 */
export function buildSnapshot(input) {
  assertReaderInput(input);
  const identity = normalizeIdentity(input);
  const { sources, byId } = normalizeSources(input.sources);
  const relations = normalizeRelations(input.relations, identity, byId);
  const scopeHash = buildScopeHash(identity, sources, relations);
  return { identity, sources, sourcesById: byId, relations, scopeHash };
}

/**
 * rp-memory-reference / recap-cache：可弃摘要缓存的最小实现。
 *
 * 只保存派生 recap，不写 sources/relations、不调用模型、不做后台任务、
 * 不做 token 预算。所有来源关系由当前受信 `createMemoryReader` 核验。
 */

import {
  MemoryReferenceError,
  compareIds,
  contentHashOf,
  isNonEmptyString,
  isNonNegativeSafeInteger,
  isPlainObject,
  sha256Of
} from './source-index.mjs';

export const RECAP_SCHEMA_VERSION = 'rp-memory-recap-cache-0.2';
export const RECAP_AGENT_SCHEMA_VERSION = 'rp-memory-recap-cache-0.3';
export const RECAP_LEGACY_SCHEMA_VERSION = 'rp-memory-recap-cache-0.1';
export const RECAP_GENERATOR_KIND = 'simulated-manual';

const RECORD_KEYS = new Set([
  'schemaVersion', 'authority', 'synthetic', 'recapId',
  'generator', 'scope', 'dependencies', 'text', 'textHash'
]);
const GENERATOR_KEYS = new Set(['kind', 'strategyVersion']);
const PROVENANCE_KEYS = new Set(['kind', 'mode', 'agentId', 'callId', 'requestedModel', 'reportedModel']);
const AGENT_GENERATOR_KEYS = new Set([...PROVENANCE_KEYS, 'strategyVersion']);
const SCOPE_KEYS = new Set(['instanceId', 'branchId', 'policyVersion', 'observerId']);
const DEPENDENCY_KEYS = new Set(['sourceRef', 'contentHash', 'knowledge', 'knowledgeHash']);
const REF_KEYS = new Set(['instanceId', 'branchId', 'sourceId', 'revision']);
const OBSERVED_KEYS = new Set(['type', 'observationId', 'observedAt']);
const TOLD_KEYS = new Set(['type', 'tellingId', 'tellerId', 'toldAt']);
const BELIEVED_KEYS = new Set(['type', 'beliefId', 'basis', 'since', 'evidence', 'confidence']);
const KNOWLEDGE_TYPES = new Set(['observed', 'told', 'believed']);
const KNOWLEDGE_BASES = new Set(['observation', 'told', 'inference']);
const CREATE_KEYS = new Set(['recapId', 'reader', 'handle', 'sourceRefs', 'text', 'strategyVersion', 'provenance']);
const VERIFY_KEYS = new Set(['reader', 'handle', 'strategyVersion']);
const COORDINATOR_KEYS = new Set(['reader', 'handle', 'cache']);
const ADVANCE_KEYS = new Set(['reader', 'handle']);
const JOB_KEYS = new Set(['recapId', 'sourceRefs', 'text', 'strategyVersion', 'provenance']);
const CACHE_REF_RE = /^sha256:[0-9a-f]{64}$/;

/** recap 层的错误类型；code/detail 是稳定观测点。 */
export class RecapCacheError extends Error {
  constructor(code, detail = '') {
    super(detail ? `${code}:${detail}` : code);
    this.name = 'RecapCacheError';
    this.code = code;
    this.detail = detail;
  }
}

function failRecap(code, detail = '') {
  throw new RecapCacheError(code, detail);
}

function assertKeys(value, allowed, detail, code = 'recap_input_invalid') {
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) failRecap(code, `${detail}.${key}`);
  }
}

function assertObject(value, detail, code = 'recap_input_invalid') {
  if (!isPlainObject(value)) failRecap(code, detail);
}

function copy(value) {
  return structuredClone(value);
}

/** 唯一的调用来源校验；返回白名单独立对象，不保留外围执行信息。 */
export function validateRecapProvenance(value) {
  assertObject(value, 'provenance', 'recap_provenance_invalid');
  assertKeys(value, PROVENANCE_KEYS, 'provenance', 'recap_provenance_invalid');
  if (value.kind !== 'agent-call' || !['mock', 'model'].includes(value.mode)) {
    failRecap('recap_provenance_invalid', 'provenance.kind/mode');
  }
  const result = { kind: value.kind, mode: value.mode };
  for (const key of ['agentId', 'callId', 'requestedModel', 'reportedModel']) {
    if (key === 'agentId' || key === 'callId' || Object.hasOwn(value, key)) {
      if (typeof value[key] !== 'string' || value[key].trim() === '') {
        failRecap('recap_provenance_invalid', `provenance.${key}`);
      }
      result[key] = value[key];
    }
  }
  return result;
}

function assertRef(ref, detail) {
  assertObject(ref, detail, 'recap_record_invalid');
  assertKeys(ref, REF_KEYS, detail, 'recap_record_invalid');
  for (const key of REF_KEYS) {
    if (!isNonEmptyString(ref[key])) {
      failRecap('recap_record_invalid', `${detail}.${key}`);
    }
  }
}

function assertKnowledgeEntry(entry) {
  assertObject(entry, 'dependencies.knowledge', 'recap_record_invalid');
  if (!KNOWLEDGE_TYPES.has(entry.type)) {
    failRecap('recap_record_invalid', 'dependencies.knowledge.type');
  }
  if (entry.type === 'observed') {
    assertKeys(entry, OBSERVED_KEYS, 'dependencies.knowledge', 'recap_record_invalid');
    if (!isNonEmptyString(entry.observationId)
      || !isNonNegativeSafeInteger(entry.observedAt)) {
      failRecap('recap_record_invalid', 'dependencies.knowledge');
    }
    return;
  }
  if (entry.type === 'told') {
    assertKeys(entry, TOLD_KEYS, 'dependencies.knowledge', 'recap_record_invalid');
    if (!isNonEmptyString(entry.tellingId)
      || !isNonEmptyString(entry.tellerId)
      || !isNonNegativeSafeInteger(entry.toldAt)) {
      failRecap('recap_record_invalid', 'dependencies.knowledge');
    }
    return;
  }

  assertKeys(entry, BELIEVED_KEYS, 'dependencies.knowledge', 'recap_record_invalid');
  if (!isNonEmptyString(entry.beliefId)
    || !KNOWLEDGE_BASES.has(entry.basis)
    || !isNonNegativeSafeInteger(entry.since)
    || !Array.isArray(entry.evidence)) {
    failRecap('recap_record_invalid', 'dependencies.knowledge');
  }
  if (entry.confidence !== undefined
    && (typeof entry.confidence !== 'number' || !Number.isFinite(entry.confidence)
      || entry.confidence < 0 || entry.confidence > 1)) {
    failRecap('recap_record_invalid', 'dependencies.knowledge.confidence');
  }
  for (const ref of entry.evidence) {
    assertRef(ref, 'dependencies.knowledge.evidence');
  }
}

function assertKnowledge(knowledge) {
  if (!Array.isArray(knowledge) || knowledge.length === 0) {
    failRecap('recap_record_invalid', 'dependencies.knowledge');
  }
  for (const entry of knowledge) assertKnowledgeEntry(entry);
}

function assertRecordShape(record) {
  if (!isPlainObject(record)) failRecap('recap_record_invalid', 'record');
  if (record.schemaVersion === RECAP_LEGACY_SCHEMA_VERSION) {
    failRecap('recap_record_needs_rebuild', 'legacy-schema-0.1');
  }
  assertKeys(record, RECORD_KEYS, 'record', 'recap_record_invalid');
  if (record.schemaVersion !== RECAP_SCHEMA_VERSION && record.schemaVersion !== RECAP_AGENT_SCHEMA_VERSION) {
    failRecap('recap_record_invalid', 'schemaVersion');
  }
  if (record.authority !== 'recap') failRecap('recap_record_invalid', 'authority');
  if (record.synthetic !== true) failRecap('recap_record_invalid', 'synthetic');
  if (!isNonEmptyString(record.recapId)) failRecap('recap_record_invalid', 'recapId');
  if (!isNonEmptyString(record.text)) failRecap('recap_record_invalid', 'text');
  if (!CACHE_REF_RE.test(record.textHash ?? '')) failRecap('recap_record_invalid', 'textHash');

  assertObject(record.generator, 'generator', 'recap_record_invalid');
  if (record.schemaVersion === RECAP_AGENT_SCHEMA_VERSION) {
    assertKeys(record.generator, AGENT_GENERATOR_KEYS, 'generator', 'recap_record_invalid');
    const { strategyVersion, ...provenance } = record.generator;
    validateRecapProvenance(provenance);
    if (record.text.trim() === '') failRecap('recap_record_invalid', 'text');
  } else {
    assertKeys(record.generator, GENERATOR_KEYS, 'generator', 'recap_record_invalid');
    if (record.generator.kind !== RECAP_GENERATOR_KIND) {
      failRecap('recap_record_invalid', 'generator.kind');
    }
  }
  if (!isNonEmptyString(record.generator.strategyVersion)) {
    failRecap('recap_record_invalid', 'generator.strategyVersion');
  }

  assertObject(record.scope, 'scope', 'recap_record_invalid');
  assertKeys(record.scope, SCOPE_KEYS, 'scope', 'recap_record_invalid');
  for (const key of SCOPE_KEYS) {
    if (!isNonEmptyString(record.scope[key])) failRecap('recap_record_invalid', `scope.${key}`);
  }

  if (!Array.isArray(record.dependencies) || record.dependencies.length === 0) {
    failRecap('recap_record_invalid', 'dependencies');
  }
  const seen = new Set();
  for (const dependency of record.dependencies) {
    assertObject(dependency, 'dependencies', 'recap_record_invalid');
    assertKeys(dependency, DEPENDENCY_KEYS, 'dependencies', 'recap_record_invalid');
    if (!CACHE_REF_RE.test(dependency.contentHash ?? '')) {
      failRecap('recap_record_invalid', 'dependencies.contentHash');
    }
    if (dependency.knowledge === undefined || dependency.knowledgeHash === undefined) {
      failRecap('recap_record_needs_rebuild', 'knowledge-identity-missing');
    }
    if (!CACHE_REF_RE.test(dependency.knowledgeHash ?? '')) {
      failRecap('recap_record_invalid', 'dependencies.knowledgeHash');
    }
    assertRef(dependency.sourceRef, 'dependencies.sourceRef');
    assertKnowledge(dependency.knowledge);
    if (contentHashOf(dependency.knowledge) !== dependency.knowledgeHash) {
      failRecap('recap_record_invalid', 'dependencies.knowledgeHash');
    }
    if (seen.has(dependency.sourceRef.sourceId)) {
      failRecap('recap_record_invalid', 'dependencies.duplicate-source');
    }
    seen.add(dependency.sourceRef.sourceId);
  }
  return record;
}

function dependencyOf(readResult) {
  const knowledge = copy(readResult.source.knowledge);
  return {
    sourceRef: {
      instanceId: readResult.source.sourceRef.instanceId,
      branchId: readResult.source.sourceRef.branchId,
      sourceId: readResult.source.sourceRef.sourceId,
      revision: readResult.source.sourceRef.revision
    },
    contentHash: readResult.source.contentHash,
    knowledge,
    knowledgeHash: contentHashOf(knowledge)
  };
}

/**
 * 用当前受信 reader 逐项读取获准来源，生成派生 recap 记录。
 * 不写 sources/relations；依赖不可读或有权陈旧时抛 RecapCacheError。
 */
export function createRecapRecord(input) {
  assertObject(input, 'input');
  assertKeys(input, CREATE_KEYS, 'input');
  const { recapId, reader, handle, sourceRefs, text, strategyVersion } = input;
  const provenance = Object.hasOwn(input, 'provenance')
    ? validateRecapProvenance(input.provenance) : null;
  if (!isNonEmptyString(recapId)) failRecap('recap_input_invalid', 'recapId');
  if (!isNonEmptyString(text)) failRecap('recap_input_invalid', 'text');
  if (!isNonEmptyString(strategyVersion)) failRecap('recap_input_invalid', 'strategyVersion');
  if (!Array.isArray(sourceRefs) || sourceRefs.length === 0) {
    failRecap('recap_input_invalid', 'sourceRefs');
  }
  if (reader === null || typeof reader !== 'object'
    || typeof reader.read !== 'function' || typeof reader.viewId !== 'function') {
    failRecap('recap_input_invalid', 'reader');
  }

  const dependencies = [];
  const seenSourceIds = new Set();
  for (const sourceRef of sourceRefs) {
    let readResult;
    try {
      readResult = reader.read(handle, { sourceRef });
    } catch (error) {
      if (error instanceof MemoryReferenceError) {
        if (error.code === 'memory_reference_revision_mismatch') {
          failRecap('recap_dependency_stale', `${sourceRef?.sourceId}@${sourceRef?.revision}`);
        }
        if (error.code === 'memory_input_invalid'
          || error.code === 'memory_reference_scope_mismatch') {
          failRecap('recap_dependency_invalid', error.detail || error.code);
        }
        throw error;
      }
      throw error;
    }
    if (readResult.available !== true) {
      failRecap('recap_dependency_unavailable', sourceRef?.sourceId ?? 'sourceRef');
    }
    const dependency = dependencyOf(readResult);
    if (dependency.sourceRef.sourceId !== sourceRef?.sourceId
      || dependency.sourceRef.revision !== sourceRef?.revision) {
      failRecap('recap_dependency_invalid', 'sourceRef');
    }
    if (seenSourceIds.has(dependency.sourceRef.sourceId)) {
      failRecap('recap_input_invalid', 'sourceRefs.duplicate-source');
    }
    seenSourceIds.add(dependency.sourceRef.sourceId);
    dependencies.push(dependency);
  }

  dependencies.sort((left, right) => compareIds(
    left.sourceRef.sourceId,
    right.sourceRef.sourceId
  ));

  // 只确认当前句柄有效；动态可读集合不作为缓存键。
  reader.viewId(handle);
  const scope = reader.scope;
  const record = {
    schemaVersion: provenance === null ? RECAP_SCHEMA_VERSION : RECAP_AGENT_SCHEMA_VERSION,
    authority: 'recap',
    synthetic: true,
    recapId,
    generator: provenance === null ? {
      kind: RECAP_GENERATOR_KIND,
      strategyVersion
    } : { ...provenance, strategyVersion },
    scope: {
      instanceId: scope.instanceId,
      branchId: scope.branchId,
      policyVersion: scope.policyVersion,
      observerId: handle.observerId
    },
    dependencies,
    text,
    textHash: sha256Of(text)
  };
  assertRecordShape(record);
  return record;
}

const FAILABLE_DEPENDENCY_CODES = new Set([
  'recap_dependency_unavailable',
  'recap_dependency_stale'
]);

/**
 * 把明确的“依赖不可用/有权陈旧”转成可见失败状态；输入/内部错误继续抛。
 * 调用方可显式读取仍合法原文，本函数不返回旧摘要。
 */
export function attemptRecap(input) {
  try {
    return { status: 'ok', record: createRecapRecord(input) };
  } catch (error) {
    if (error instanceof RecapCacheError && FAILABLE_DEPENDENCY_CODES.has(error.code)) {
      return {
        status: 'failed',
        authority: 'recap',
        synthetic: true,
        failure: { code: error.code, detail: error.detail },
        recapId: input?.recapId ?? null,
        observerId: input?.handle?.observerId ?? null
      };
    }
    throw error;
  }
}

function reason(code, detail) {
  return { code, detail };
}

/**
 * 用当前 reader/handle/strategy 核验缓存记录。
 * 有效时返回摘要；失效时返回 reasons 且绝不返回旧摘要正文。
 */
export function verifyRecap(record, options) {
  assertRecordShape(record);
  assertObject(options, 'options');
  assertKeys(options, VERIFY_KEYS, 'options');
  const { reader, handle, strategyVersion } = options;
  if (reader === null || typeof reader !== 'object'
    || typeof reader.viewId !== 'function' || typeof reader.scope !== 'object') {
    failRecap('recap_input_invalid', 'reader');
  }
  if (!isNonEmptyString(strategyVersion)) {
    failRecap('recap_input_invalid', 'strategyVersion');
  }

  // 先让当前受信 reader 校验句柄；句柄错误按 MemoryReferenceError 抛出。
  reader.viewId(handle);
  const current = reader.scope;
  const reasons = [];

  if (record.textHash !== sha256Of(record.text)) {
    reasons.push(reason('text-integrity-failed', record.recapId));
  }
  if (record.scope.instanceId !== current.instanceId) {
    reasons.push(reason('instance-changed', record.scope.instanceId));
  }
  if (record.scope.branchId !== current.branchId) {
    reasons.push(reason('branch-changed', record.scope.branchId));
  }
  if (record.scope.observerId !== handle.observerId) {
    reasons.push(reason('observer-changed', record.scope.observerId));
  }
  if (record.scope.policyVersion !== current.policyVersion) {
    reasons.push(reason('policy-changed', record.scope.policyVersion));
  }
  if (record.generator.strategyVersion !== strategyVersion) {
    reasons.push(reason('strategy-changed', record.generator.strategyVersion));
  }

  if (reasons.length === 0) {
    const overview = reader.overview();
    const sourcesById = new Map(overview.sources.map((source) => [
      source.sourceRef.sourceId,
      source
    ]));

    for (const dependency of record.dependencies) {
      const ref = dependency.sourceRef;
      if (ref.instanceId !== current.instanceId) {
        reasons.push(reason('instance-changed', ref.instanceId));
        continue;
      }
      if (ref.branchId !== current.branchId) {
        reasons.push(reason('branch-changed', ref.branchId));
        continue;
      }
      const source = sourcesById.get(ref.sourceId);
      if (source === undefined) {
        reasons.push(reason('source-removed', ref.sourceId));
        continue;
      }
      if (source.sourceRef.revision !== ref.revision) {
        reasons.push(reason('source-revision-changed', `${ref.sourceId}@${ref.revision}`));
        continue;
      }
      if (source.contentHash !== dependency.contentHash) {
        reasons.push(reason('source-content-changed', ref.sourceId));
        continue;
      }

      // 原文/修订/内容未变：仍要用当前 reader 的实际读取结果核对知情身份。
      const currentRead = reader.read(handle, { sourceRef: ref });
      if (!currentRead.available) {
        reasons.push(reason('eligibility-revoked', ref.sourceId));
        continue;
      }
      if (contentHashOf(currentRead.source.knowledge) !== dependency.knowledgeHash) {
        reasons.push(reason('knowledge-changed', ref.sourceId));
      }
    }
  }

  reasons.sort((left, right) => {
    const codeDiff = compareIds(left.code, right.code);
    if (codeDiff !== 0) return codeDiff;
    return compareIds(left.detail, right.detail);
  });

  const checkedAgainst = {
    instanceId: current.instanceId,
    branchId: current.branchId,
    policyVersion: current.policyVersion,
    observerId: handle.observerId,
    strategyVersion
  };

  if (reasons.length > 0) {
    return {
      status: 'invalid',
      recapId: record.recapId,
      reasons,
      checkedAgainst
    };
  }

  return {
    status: 'valid',
    recapId: record.recapId,
    authority: 'recap',
    synthetic: true,
    text: record.text,
    generator: copy(record.generator),
    dependencies: copy(record.dependencies),
    checkedAgainst
  };
}

export function serializeRecapRecord(record) {
  assertRecordShape(record);
  return `${JSON.stringify(record, null, 2)}\n`;
}

export function deserializeRecapRecord(text) {
  if (typeof text !== 'string') failRecap('recap_record_invalid', 'json');
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    failRecap('recap_record_invalid', 'json');
  }
  assertRecordShape(parsed);
  return parsed;
}

/** 极小的派生缓存：只存 record；revoke 只删派生记录。 */
export function createRecapCache() {
  const records = new Map();
  return {
    put(record) {
      assertRecordShape(record);
      records.set(record.recapId, copy(record));
      return record.recapId;
    },
    get(recapId) {
      return records.has(recapId) ? copy(records.get(recapId)) : null;
    },
    revoke(recapId) {
      return records.delete(recapId);
    },
    ids() {
      return [...records.keys()].sort(compareIds);
    }
  };
}

function headOf(reader, handle, generation) {
  const scope = reader.scope;
  const headDigest = contentHashOf({
    scopeHash: scope.scopeHash,
    observerId: handle.observerId,
    generation
  });
  return Object.freeze({
    headId: `recap-head:${headDigest.slice('sha256:'.length, 'sha256:'.length + 24)}`,
    generation,
    observerId: handle.observerId,
    scopeHash: scope.scopeHash,
    instanceId: scope.instanceId,
    branchId: scope.branchId,
    policyVersion: scope.policyVersion
  });
}

/**
 * 小型受信协调对象：begin 绑定当前头，advance 切换头并递增代际，
 * complete 用 generation + observerId + scopeHash 三重真实身份拒绝迟到结果。
 * 头身份只在控制面使用，不进入角色材料。
 */
export function createRecapCoordinator(input) {
  assertObject(input, 'coordinator');
  assertKeys(input, COORDINATOR_KEYS, 'coordinator');
  const cache = input.cache === undefined ? createRecapCache() : input.cache;
  if (cache === null || typeof cache !== 'object'
    || typeof cache.put !== 'function' || typeof cache.get !== 'function') {
    failRecap('recap_input_invalid', 'cache');
  }
  input.reader.viewId(input.handle);
  let generation = 1;
  let current = {
    reader: input.reader,
    handle: input.handle,
    head: headOf(input.reader, input.handle, generation)
  };

  function getHead() {
    return {
      headId: current.head.headId,
      generation: current.head.generation,
      observerId: current.head.observerId,
      instanceId: current.head.instanceId,
      branchId: current.head.branchId,
      policyVersion: current.head.policyVersion
    };
  }

  function advance(next) {
    assertObject(next, 'advance');
    assertKeys(next, ADVANCE_KEYS, 'advance');
    next.reader.viewId(next.handle);
    generation += 1;
    current = {
      reader: next.reader,
      handle: next.handle,
      head: headOf(next.reader, next.handle, generation)
    };
    return getHead();
  }

  function begin(inputJob) {
    assertObject(inputJob, 'job');
    assertKeys(inputJob, JOB_KEYS, 'job');
    const provenance = Object.hasOwn(inputJob, 'provenance')
      ? validateRecapProvenance(inputJob.provenance) : null;
    const provenanceInput = provenance === null ? {} : { provenance };
    if (!isNonEmptyString(inputJob.recapId)) failRecap('recap_input_invalid', 'recapId');
    if (!isNonEmptyString(inputJob.text)) failRecap('recap_input_invalid', 'text');
    if (!isNonEmptyString(inputJob.strategyVersion)) {
      failRecap('recap_input_invalid', 'strategyVersion');
    }
    if (!Array.isArray(inputJob.sourceRefs) || inputJob.sourceRefs.length === 0) {
      failRecap('recap_input_invalid', 'sourceRefs');
    }
    const job = {
      jobId: `recap-job:${contentHashOf({
        head: current.head.scopeHash,
        generation: current.head.generation,
        observerId: current.head.observerId,
        recapId: inputJob.recapId,
        strategyVersion: inputJob.strategyVersion,
        text: inputJob.text,
        sourceRefs: inputJob.sourceRefs,
        ...provenanceInput
      }).slice('sha256:'.length, 'sha256:'.length + 24)}`,
      head: { ...current.head },
      input: copy({
        recapId: inputJob.recapId,
        sourceRefs: inputJob.sourceRefs,
        text: inputJob.text,
        strategyVersion: inputJob.strategyVersion,
        ...provenanceInput
      })
    };
    return job;
  }

  function complete(job) {
    assertObject(job, 'job');
    if (job.head === undefined || job.input === undefined) {
      failRecap('recap_input_invalid', 'job');
    }
    if (job.head.scopeHash !== current.head.scopeHash
      || job.head.generation !== current.head.generation
      || job.head.observerId !== current.head.observerId) {
      return {
        status: 'rejected',
        reason: 'stale-head',
        jobId: job.jobId,
        jobHeadId: job.head.headId,
        currentHeadId: current.head.headId,
        jobGeneration: job.head.generation,
        currentGeneration: current.head.generation,
        jobObserverId: job.head.observerId,
        currentObserverId: current.head.observerId
      };
    }
    const record = createRecapRecord({
      ...job.input,
      reader: current.reader,
      handle: current.handle
    });
    cache.put(record);
    return {
      status: 'published',
      headId: current.head.headId,
      generation: current.head.generation,
      observerId: current.head.observerId,
      record
    };
  }

  return {
    cache,
    getHead,
    advance,
    begin,
    complete
  };
}

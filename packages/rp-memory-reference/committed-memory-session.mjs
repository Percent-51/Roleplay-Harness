/**
 * rp-memory-reference / committed-memory-session：
 * 正式来源查询、显式刷新、幕边界 Mock 修史、迟到旧头拒绝与重开消费
 * 的组合入口。
 *
 * store 由调用方拥有；本模块不 openInstance/commit/close，不新 reader/预算。
 */

import { createMemoryReader } from './index.mjs';
import { createRecapCoordinator } from './recap-cache.mjs';
import { createRecapRunner } from './recap-runner.mjs';
import { readRecapFile as readStoredRecapFile } from './recap-file.mjs';
import { readCommittedSources } from './committed-source-adapter.mjs';
import { buildCommittedMemoryHandoff } from './committed-memory-handoff.mjs';
import { buildCommittedRoleContext } from './committed-role-context.mjs';
import { MemoryReferenceError, isNonEmptyString, isPlainObject } from './source-index.mjs';

const OPTION_KEYS = new Set([
  'store',
  'instanceId',
  'packageId',
  'packageDigest',
  'branchId',
  'policyVersion',
  'selections',
  'relations',
  'recapObserverId',
  'strategyVersion',
  'generateText'
]);
const REFRESH_KEYS = new Set([
  'selections', 'relations', 'branchId', 'policyVersion', 'strategyVersion'
]);
const QUERY_KEYS = new Set([
  'observerId', 'query', 'limit', 'recaps', 'baseContext', 'describeCandidate'
]);
const GENERATE_KEYS = new Set(['epochId', 'recapId', 'sourceRefs']);

export class CommittedMemorySessionError extends Error {
  constructor(code, detail = '') {
    super(detail ? `${code}:${detail}` : code);
    this.name = 'CommittedMemorySessionError';
    this.code = code;
    this.detail = detail;
  }
}

function fail(code, detail = '') {
  throw new CommittedMemorySessionError(code, detail);
}

function invalid(detail) {
  fail('committed_memory_session_input_invalid', detail);
}

function assertKeys(value, allowed, detail) {
  if (!isPlainObject(value)) invalid(detail);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) invalid(`${detail}.${key}`);
  }
}

function assertStore(store) {
  if (store === null || typeof store !== 'object'
    || typeof store.snapshot !== 'function'
    || typeof store.findCompleted !== 'function') {
    invalid('store');
  }
}

function assertSelections(value) {
  if (!Array.isArray(value)) invalid('selections');
  for (const selection of value) {
    if (!isPlainObject(selection)
      || !isNonEmptyString(selection.sourceId)
      || !isNonEmptyString(selection.requestId)) {
      invalid('selections[]');
    }
  }
}

function assertRelations(value) {
  if (!isPlainObject(value)) invalid('relations');
  const keys = Object.keys(value);
  for (const key of ['observations', 'tellings', 'beliefs']) {
    if (!keys.includes(key) || !Array.isArray(value[key])) invalid(`relations.${key}`);
  }
  for (const key of keys) {
    if (!['observations', 'tellings', 'beliefs'].includes(key)) invalid(`relations.${key}`);
  }
}

function assertScope(instanceId, packageId, packageDigest, branchId, policyVersion) {
  for (const [key, value] of Object.entries({ instanceId, packageId, packageDigest, branchId, policyVersion })) {
    if (!isNonEmptyString(value)) invalid(key);
  }
}

/**
 * @param {object} input 见 contract.md
 * @returns {{queryRole: Function, refresh: Function, generateRecap: Function, inspect: Function}}
 */
export function createCommittedMemorySession(input) {
  assertKeys(input, OPTION_KEYS, 'input');
  for (const key of OPTION_KEYS) {
    if (!Object.hasOwn(input, key)) invalid(`${key} missing`);
  }
  assertStore(input.store);
  assertScope(input.instanceId, input.packageId, input.packageDigest,
    input.branchId, input.policyVersion);
  assertSelections(input.selections);
  assertRelations(input.relations);
  if (!isNonEmptyString(input.recapObserverId)) invalid('recapObserverId');
  if (!isNonEmptyString(input.strategyVersion)) invalid('strategyVersion');
  if (typeof input.generateText !== 'function') invalid('generateText');
  const recapObserverId = input.recapObserverId;
  const generateText = input.generateText;

  function bindRecapObserver(nextReader) {
    try {
      return nextReader.bindObserver(recapObserverId);
    } catch (error) {
      if (error instanceof MemoryReferenceError && error.code === 'memory_observer_unknown'
        && error.detail === recapObserverId) return null;
      throw error;
    }
  }

  let projection = readCommittedSources(input.store, {
    instanceId: input.instanceId,
    packageId: input.packageId,
    packageDigest: input.packageDigest,
    branchId: input.branchId,
    policyVersion: input.policyVersion,
    sourceMode: 'committed-turn-text',
    selections: input.selections
  });
  let handoff = buildCommittedMemoryHandoff({
    sourceProjection: projection,
    relations: input.relations
  });
  let reader = createMemoryReader(handoff.readerInput);
  let handle = bindRecapObserver(reader);
  let sessionGeneration = 1;
  let coordinator = null;
  let runner = null;
  let strategyVersion = input.strategyVersion;
  let branchId = input.branchId;
  let policyVersion = input.policyVersion;
  let lastGeneration = null;

  function initializeRunner() {
    coordinator = createRecapCoordinator({ reader, handle });
    let generationAtCall = null;
    function assertCurrentGeneration() {
      if (generationAtCall !== sessionGeneration) {
        fail('committed_memory_session_generation_stale', recapObserverId);
      }
    }
    runner = createRecapRunner({
      coordinator: {
        getHead: () => coordinator.getHead(),
        advance: next => coordinator.advance(next),
        begin(job) {
          assertCurrentGeneration();
          return coordinator.begin(job);
        },
        complete(job) {
          assertCurrentGeneration();
          return coordinator.complete(job);
        }
      },
      reader, handle,
      async generateText(payload) {
        const startedGeneration = sessionGeneration;
        generationAtCall = startedGeneration;
        const generated = await generateText(payload);
        // 撤权时没有合法句柄可advance；在原runner的发布前另核session代次。
        if (startedGeneration !== sessionGeneration) {
          fail('committed_memory_session_generation_stale', recapObserverId);
        }
        return generated;
      }
    });
  }
  if (handle !== null) initializeRunner();

  function recapState() {
    return {
      available: handle !== null,
      observerId: recapObserverId,
      reason: handle === null ? 'memory_observer_unknown' : null,
      sessionGeneration
    };
  }

  function currentHead() {
    return handle === null ? null : coordinator.getHead();
  }

  function assertRecapAvailable() {
    if (handle === null) fail('committed_memory_session_recap_unavailable', recapObserverId);
  }

  function runnerStatus() {
    const status = runner === null
      ? { pending: false, pendingJob: null, head: null, last: null }
      : runner.getStatus();
    return {
      ...status,
      head: currentHead(),
      last: lastGeneration === sessionGeneration ? status.last : null
    };
  }

  function queryRole(queryInput) {
    assertKeys(queryInput, QUERY_KEYS, 'query');
    for (const key of ['observerId', 'query', 'recaps', 'baseContext', 'describeCandidate']) {
      if (!Object.hasOwn(queryInput, key)) invalid(`query.${key} missing`);
    }
    if (!Array.isArray(queryInput.recaps)) invalid('query.recaps');
    return buildCommittedRoleContext({
      handoff,
      observerId: queryInput.observerId,
      query: queryInput.query,
      ...(queryInput.limit === undefined ? {} : { limit: queryInput.limit }),
      strategyVersion,
      recaps: queryInput.recaps,
      baseContext: queryInput.baseContext,
      describeCandidate: queryInput.describeCandidate
    });
  }

  function refresh(next) {
    assertKeys(next, REFRESH_KEYS, 'refresh');
    for (const key of REFRESH_KEYS) {
      if (!Object.hasOwn(next, key)) invalid(`refresh.${key} missing`);
    }
    if (!isNonEmptyString(next.branchId) || !isNonEmptyString(next.policyVersion)) {
      invalid('refresh.scope');
    }
    if (!isNonEmptyString(next.strategyVersion)) invalid('refresh.strategyVersion');
    assertSelections(next.selections);
    assertRelations(next.relations);

    // 先构造完整新快照；任一失败不改当前 reader/handoff/head。
    const nextProjection = readCommittedSources(input.store, {
      instanceId: input.instanceId,
      packageId: input.packageId,
      packageDigest: input.packageDigest,
      branchId: next.branchId,
      policyVersion: next.policyVersion,
      sourceMode: 'committed-turn-text',
      selections: next.selections
    });
    const nextHandoff = buildCommittedMemoryHandoff({
      sourceProjection: nextProjection,
      relations: next.relations
    });
    const nextReader = createMemoryReader(nextHandoff.readerInput);
    const nextHandle = bindRecapObserver(nextReader);
    // 有真实句柄才advance；其余来源/关系错误此前已原样抛出，不改变当前状态。
    if (nextHandle !== null && runner !== null) {
      runner.advance({ reader: nextReader, handle: nextHandle });
    }

    projection = nextProjection;
    handoff = nextHandoff;
    reader = nextReader;
    handle = nextHandle;
    strategyVersion = next.strategyVersion;
    branchId = next.branchId;
    policyVersion = next.policyVersion;
    sessionGeneration += 1;
    if (handle !== null && runner === null) initializeRunner();
    return {
      head: currentHead(),
      sessionGeneration,
      recap: recapState(),
      sourceCount: handoff.provenance.sourceCount,
      sourceIds: handoff.readerInput.sources.map((source) => source.sourceId),
      provenance: structuredClone(handoff.provenance)
    };
  }

  function generateRecap(job) {
    assertKeys(job, GENERATE_KEYS, 'generate');
    for (const key of GENERATE_KEYS) {
      if (!Object.hasOwn(job, key)) invalid(`generate.${key} missing`);
    }
    if (!isNonEmptyString(job.epochId) || !isNonEmptyString(job.recapId)) {
      invalid('generate.epochId/recapId');
    }
    if (!Array.isArray(job.sourceRefs) || job.sourceRefs.length === 0) {
      invalid('generate.sourceRefs');
    }
    assertRecapAvailable();
    const startedGeneration = sessionGeneration;
    const startHead = currentHead();
    return runner.generate({
      epochId: job.epochId,
      recapId: job.recapId,
      sourceRefs: job.sourceRefs,
      strategyVersion
    }).then(result => {
      if (startedGeneration !== sessionGeneration) {
        return {
          status: 'stale-head',
          epochId: job.epochId,
          reason: 'head-changed',
          startHead,
          currentHead: currentHead(),
          startSessionGeneration: startedGeneration,
          currentSessionGeneration: sessionGeneration,
          ...(Object.hasOwn(result, 'error')
            ? { error: result.error, errorSummary: result.errorSummary } : {})
        };
      }
      if (result.status !== 'busy') lastGeneration = sessionGeneration;
      return result;
    });
  }

  function readRecap(filePath) {
    assertRecapAvailable();
    return readStoredRecapFile(filePath, {
      reader,
      handle,
      strategyVersion
    });
  }

  function inspect() {
    return structuredClone({
      instanceId: input.instanceId,
      packageId: input.packageId,
      packageDigest: input.packageDigest,
      declared: { branchId, policyVersion },
      strategyVersion,
      head: currentHead(),
      sessionGeneration,
      recap: recapState(),
      sourceCount: handoff.provenance.sourceCount,
      sourceIds: handoff.readerInput.sources.map((source) => source.sourceId),
      provenance: handoff.provenance,
      runnerStatus: runnerStatus()
    });
  }

  return Object.freeze({ queryRole, refresh, generateRecap, readRecap, inspect });
}

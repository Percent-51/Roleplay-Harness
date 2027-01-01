/**
 * rp-memory-reference / material-candidates：当次材料候选适配层。
 *
 * 只把当前受信 reader.candidates 的原文候选，与调用方显式提供且当次
 * verifyRecap 仍 valid 的 recap，整理成 role 候选 + maintainer-only 诊断。
 * 不做 prompt、预算、排序政策、模型或世界提交。
 */

import {
  compareIds,
  contentHashOf,
  isNonEmptyString,
  isPlainObject
} from './source-index.mjs';
import { verifyRecap } from './recap-cache.mjs';

const INPUT_KEYS = new Set(['reader', 'handle', 'query', 'limit', 'strategyVersion', 'recaps']);
const RECAP_INPUT_KEYS = new Set(['record', 'score']);

/** 材料候选层的输入/冲突错误；既有 recap/handle 错误原样传播。 */
export class MaterialCandidatesError extends Error {
  constructor(code, detail = '') {
    super(detail ? `${code}:${detail}` : code);
    this.name = 'MaterialCandidatesError';
    this.code = code;
    this.detail = detail;
  }
}

function failMaterial(code, detail = '') {
  throw new MaterialCandidatesError(code, detail);
}

function assertKeys(value, allowed, detail) {
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) failMaterial('material_input_invalid', `${detail}.${key}`);
  }
}

function normalizeRecapInputs(recaps) {
  if (!Array.isArray(recaps)) failMaterial('material_input_invalid', 'recaps');
  return recaps.map((entry, index) => {
    if (!isPlainObject(entry)) failMaterial('material_input_invalid', `recaps[${index}]`);
    assertKeys(entry, RECAP_INPUT_KEYS, `recaps[${index}]`);
    if (!isPlainObject(entry.record)) {
      failMaterial('material_input_invalid', `recaps[${index}].record`);
    }
    if (typeof entry.score !== 'number' || !Number.isFinite(entry.score)) {
      failMaterial('material_input_invalid', `recaps[${index}].score`);
    }
    return { record: entry.record, score: entry.score };
  });
}

function dependencyIdentity(dependencies) {
  return dependencies
    .map((dependency) => ({
      sourceRef: {
        instanceId: dependency.sourceRef.instanceId,
        branchId: dependency.sourceRef.branchId,
        sourceId: dependency.sourceRef.sourceId,
        revision: dependency.sourceRef.revision
      },
      contentHash: dependency.contentHash,
      knowledgeHash: dependency.knowledgeHash
    }))
    .sort((left, right) => compareIds(left.sourceRef.sourceId, right.sourceRef.sourceId)
      || compareIds(left.sourceRef.revision, right.sourceRef.revision));
}

function recapCandidateIdOf({ viewId, strategyVersion, text, dependencies }) {
  const digest = contentHashOf({
    schema: 'rp-memory-reference-material-recap-candidate/1',
    viewId,
    strategyVersion,
    text,
    dependencies: dependencyIdentity(dependencies)
  });
  return `recap-cand:${digest.slice('sha256:'.length, 'sha256:'.length + 24)}`;
}

/**
 * 生成当次材料候选。
 * 原文只经 reader.candidates；recaps 只经调用方显式输入 + verifyRecap。
 */
export function buildMaterialCandidates(input) {
  if (!isPlainObject(input)) failMaterial('material_input_invalid', 'input');
  assertKeys(input, INPUT_KEYS, 'input');

  const { reader, handle, query, limit, strategyVersion, recaps } = input;
  if (reader === null || typeof reader !== 'object' || typeof reader.candidates !== 'function') {
    failMaterial('material_reader_invalid', 'candidates');
  }
  if (!isNonEmptyString(strategyVersion)) {
    failMaterial('material_input_invalid', 'strategyVersion');
  }
  const recapInputs = normalizeRecapInputs(recaps);

  // 原文候选只走角色受限 candidates；不调用 overview、不读全库。
  const sourceResult = reader.candidates(handle, { query, limit });
  if (!isPlainObject(sourceResult) || !Array.isArray(sourceResult.candidates)
    || !isPlainObject(sourceResult.trace) || !isNonEmptyString(sourceResult.trace.viewId)) {
    failMaterial('material_reader_invalid', 'candidates-result');
  }
  const observerId = sourceResult.observerId;
  const viewId = sourceResult.trace.viewId;
  if (!isNonEmptyString(observerId) || !isNonEmptyString(viewId)) {
    failMaterial('material_reader_invalid', 'candidates-result');
  }
  const roleQuery = typeof query === 'string' ? query.trim() : query;

  const sourceCandidates = sourceResult.candidates.map((candidate) => ({
    ...candidate,
    kind: 'source',
    sourceType: 'source'
  }));

  const recapCandidates = [];
  const rejectedRecaps = [];
  const duplicateRecaps = [];
  const keptByCandidateId = new Map();

  for (const entry of recapInputs) {
    // 结构错/句柄错由 verifyRecap 原样抛；只有 invalid 才排除。
    const verification = verifyRecap(entry.record, {
      reader,
      handle,
      strategyVersion
    });

    if (verification.status === 'invalid') {
      rejectedRecaps.push({
        recapId: verification.recapId,
        score: entry.score,
        reasons: verification.reasons
      });
      continue;
    }

    const candidateId = recapCandidateIdOf({
      viewId,
      strategyVersion,
      text: verification.text,
      dependencies: verification.dependencies
    });
    const prior = keptByCandidateId.get(candidateId);
    if (prior !== undefined) {
      if (prior.score !== entry.score) {
        failMaterial('material_candidate_conflict', candidateId);
      }
      duplicateRecaps.push({
        candidateId,
        suppressedRecapId: entry.record.recapId,
        keptRecapId: prior.recapId,
        action: 'suppressed'
      });
      continue;
    }

    keptByCandidateId.set(candidateId, {
      score: entry.score,
      recapId: entry.record.recapId
    });
    recapCandidates.push({
      kind: 'recap',
      sourceType: 'recap',
      candidateId,
      authority: verification.authority,
      synthetic: verification.synthetic,
      text: verification.text,
      dependencies: verification.dependencies,
      score: entry.score,
      basis: {
        observerId,
        viewId,
        strategyVersion
      }
    });
  }

  const role = {
    audience: 'role',
    observerId,
    query: roleQuery,
    viewId,
    strategyVersion,
    sourceCandidates,
    recapCandidates,
    candidateCount: sourceCandidates.length + recapCandidates.length
  };

  const diagnostics = {
    audience: 'maintainer-only',
    observerId,
    query: roleQuery,
    viewId,
    strategyVersion,
    rejectedRecaps,
    duplicateRecaps,
    counts: {
      sourceCandidates: sourceCandidates.length,
      recapCandidates: recapCandidates.length,
      rejectedRecaps: rejectedRecaps.length,
      duplicateRecaps: duplicateRecaps.length
    }
  };

  return { role, diagnostics };
}

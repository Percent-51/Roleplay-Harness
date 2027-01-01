/**
 * rp-memory-reference / context-materials：把 E5 当次材料接入一次正式披露与预算。
 *
 * 只做适配：当次调用 E5，构造确定性材料正文/动态候选/L3 块，再只调用一次
 * 只读的 src/context-plan.mjs assembleContextPlan。不复制或改写其预算算法。
 */

import { assembleContextPlan } from '../../src/context-plan.mjs';
import { buildMaterialCandidates } from './material-candidates.mjs';
import { isNonEmptyString, isPlainObject } from './source-index.mjs';

const INPUT_KEYS = new Set(['materialInput', 'baseContext', 'describeCandidate']);
const CALLBACK_KEYS = new Set(['score', 'tokens', 'knowledgeClass', 'rating', 'disclosure']);
const DISCLOSURE_KEYS = new Set([
  'candidateId', 'observerId', 'allowed', 'precision', 'reason'
]);
const KNOWLEDGE_CLASSES = new Set(['public', 'npc_private', 'truth']);
const CONTENT_RATINGS = new Set(['general', 'mature', 'explicit']);
const ALLOWED_REASONS = new Set(['observed', 'told', 'public', 'permission']);
const DENIED_REASONS = new Set(['not_observed', 'rating_blocked', 'denied']);

/** E6 适配层错误；正式装配器/ E5 的错误原样传播。 */
export class ContextMaterialsError extends Error {
  constructor(code, detail = '') {
    super(detail ? `${code}:${detail}` : code);
    this.name = 'ContextMaterialsError';
    this.code = code;
    this.detail = detail;
  }
}

function failContext(code, detail = '') {
  throw new ContextMaterialsError(code, detail);
}

function assertKeys(value, allowed, detail) {
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) failContext('context_material_input_invalid', `${detail}.${key}`);
  }
}

function assertBaseContext(baseContext) {
  if (!isPlainObject(baseContext)) {
    failContext('context_material_input_invalid', 'baseContext');
  }
  if (!Array.isArray(baseContext.candidates)) {
    failContext('context_material_input_invalid', 'baseContext.candidates');
  }
  if (!Array.isArray(baseContext.decisions)) {
    failContext('context_material_input_invalid', 'baseContext.decisions');
  }
  if (!isPlainObject(baseContext.slots)) {
    failContext('context_material_input_invalid', 'baseContext.slots');
  }
  if (baseContext.slots.L3 !== undefined && !Array.isArray(baseContext.slots.L3)) {
    failContext('context_material_input_invalid', 'baseContext.slots.L3');
  }
  if (!isPlainObject(baseContext.envelope)) {
    failContext('context_material_input_invalid', 'baseContext.envelope');
  }
}

function assertDisclosure(disclosure, candidate, observerId) {
  if (!isPlainObject(disclosure)) {
    failContext('context_material_disclosure_missing', candidate.candidateId);
  }
  assertKeys(disclosure, DISCLOSURE_KEYS, 'describeCandidate.disclosure');
  if (!isNonEmptyString(disclosure.candidateId)
    || disclosure.candidateId !== candidate.candidateId) {
    failContext('context_material_disclosure_mismatch', 'candidateId');
  }
  if (!isNonEmptyString(disclosure.observerId) || disclosure.observerId !== observerId) {
    failContext('context_material_disclosure_mismatch', 'observerId');
  }
  if (typeof disclosure.allowed !== 'boolean') {
    failContext('context_material_input_invalid', 'describeCandidate.disclosure.allowed');
  }
  if (disclosure.allowed) {
    if (disclosure.precision === 'partial') {
      failContext('context_material_disclosure_partial', candidate.candidateId);
    }
    if (disclosure.precision !== 'full') {
      failContext('context_material_input_invalid', 'describeCandidate.disclosure.precision');
    }
    if (!ALLOWED_REASONS.has(disclosure.reason)) {
      failContext('context_material_input_invalid', 'describeCandidate.disclosure.reason');
    }
  } else {
    if (disclosure.precision !== 'none') {
      failContext('context_material_input_invalid', 'describeCandidate.disclosure.precision');
    }
    if (!DENIED_REASONS.has(disclosure.reason)) {
      failContext('context_material_input_invalid', 'describeCandidate.disclosure.reason');
    }
  }
  return {
    candidateId: disclosure.candidateId,
    observerId: disclosure.observerId,
    allowed: disclosure.allowed,
    precision: disclosure.precision,
    reason: disclosure.reason
  };
}

function describeOne(describeCandidate, candidate, text, observerId) {
  const result = describeCandidate({ candidate, text });
  if (!isPlainObject(result)) {
    failContext('context_material_input_invalid', 'describeCandidate.result');
  }
  assertKeys(result, CALLBACK_KEYS, 'describeCandidate.result');
  const { score, tokens, knowledgeClass, rating, disclosure } = result;
  if (typeof score !== 'number' || !Number.isFinite(score) || score < 0 || score > 1) {
    failContext('context_material_input_invalid', 'describeCandidate.result.score');
  }
  if (!Number.isSafeInteger(tokens) || tokens < 0) {
    failContext('context_material_input_invalid', 'describeCandidate.result.tokens');
  }
  if (!KNOWLEDGE_CLASSES.has(knowledgeClass)) {
    failContext('context_material_input_invalid', 'describeCandidate.result.knowledgeClass');
  }
  if (!CONTENT_RATINGS.has(rating)) {
    failContext('context_material_input_invalid', 'describeCandidate.result.rating');
  }
  return {
    score,
    tokens,
    knowledgeClass,
    rating,
    disclosure: assertDisclosure(disclosure, candidate, observerId)
  };
}

function materialTextOf(candidate) {
  if (candidate.kind === 'source') {
    return JSON.stringify({
      sourceType: 'source',
      sourceRef: candidate.sourceRef,
      text: candidate.text,
      knowledge: candidate.knowledge
    });
  }
  if (candidate.kind === 'recap') {
    return JSON.stringify({
      sourceType: 'recap',
      authority: candidate.authority,
      synthetic: candidate.synthetic,
      text: candidate.text,
      dependencies: candidate.dependencies.map((dependency) => ({
        sourceRef: dependency.sourceRef,
        contentHash: dependency.contentHash,
        knowledge: dependency.knowledge,
        knowledgeHash: dependency.knowledgeHash
      }))
    });
  }
  failContext('context_material_input_invalid', 'material.candidate.kind');
}

function collectBaseIds(baseContext) {
  const candidateIds = new Set();
  const decisionIds = new Set();
  const blockIds = new Set();
  for (const candidate of baseContext.candidates) {
    if (isPlainObject(candidate) && isNonEmptyString(candidate.id)) candidateIds.add(candidate.id);
  }
  for (const decision of baseContext.decisions) {
    if (isPlainObject(decision) && isNonEmptyString(decision.candidateId)) {
      decisionIds.add(decision.candidateId);
    }
  }
  for (const blocks of Object.values(baseContext.slots)) {
    if (!Array.isArray(blocks)) continue;
    for (const block of blocks) {
      if (isPlainObject(block) && isNonEmptyString(block.id)) blockIds.add(block.id);
    }
  }
  return { candidateIds, decisionIds, blockIds };
}

/**
 * 把 E5 当次材料与 baseContext 普通材料合并，调用一次正式装配器。
 */
export function assembleMemoryContext(input = {}) {
  if (!isPlainObject(input)) failContext('context_material_input_invalid', 'input');
  assertKeys(input, INPUT_KEYS, 'input');
  const { materialInput, baseContext, describeCandidate } = input;
  if (typeof describeCandidate !== 'function') {
    failContext('context_material_input_invalid', 'describeCandidate');
  }
  assertBaseContext(baseContext);

  // 1. 当次 E5（原文只经受限 candidates；recap 当次 verify）；错误原样抛。
  const material = buildMaterialCandidates(materialInput);
  const observerId = material.role.observerId;
  const viewId = material.role.viewId;
  if (!isNonEmptyString(observerId) || !isNonEmptyString(viewId)) {
    failContext('context_material_input_invalid', 'material.role');
  }

  // 2. 仍不猜造私有状态：actor/branch 只做一致性核对。
  const actorId = baseContext.envelope.actorId;
  if (!isNonEmptyString(actorId) || actorId !== observerId) {
    failContext('context_material_actor_mismatch', 'actorId');
  }
  const reader = materialInput === null || typeof materialInput !== 'object'
    ? undefined
    : materialInput.reader;
  const scope = reader !== null && typeof reader === 'object' ? reader.scope : undefined;
  if (!isPlainObject(scope) || !isNonEmptyString(scope.branchId)) {
    failContext('context_material_input_invalid', 'materialInput.reader.scope');
  }
  if (baseContext.envelope.branchId !== scope.branchId) {
    failContext('context_material_branch_mismatch', 'branchId');
  }

  const baseIds = collectBaseIds(baseContext);
  const memoryCandidates = [];
  const memoryDecisions = [];
  const memoryBlocks = [];
  const seenCandidateIds = new Set();
  const seenBlockIds = new Set();

  const candidates = [
    ...material.role.sourceCandidates,
    ...material.role.recapCandidates
  ];
  for (const candidate of candidates) {
    if (!isPlainObject(candidate) || !isNonEmptyString(candidate.candidateId)) {
      failContext('context_material_input_invalid', 'material.candidate');
    }
    const candidateId = candidate.candidateId;
    if (seenCandidateIds.has(candidateId)) {
      failContext('context_material_id_collision', candidateId);
    }
    if (baseIds.candidateIds.has(candidateId)
      || baseIds.decisionIds.has(candidateId)
      || baseIds.blockIds.has(candidateId)) {
      failContext('context_material_id_collision', candidateId);
    }
    seenCandidateIds.add(candidateId);

    const blockId = `mem-block:${candidateId}`;
    if (baseIds.blockIds.has(blockId)
      || baseIds.candidateIds.has(blockId)
      || baseIds.decisionIds.has(blockId)
      || seenBlockIds.has(blockId)) {
      failContext('context_material_id_collision', blockId);
    }
    seenBlockIds.add(blockId);

    const text = materialTextOf(candidate);
    const described = describeOne(describeCandidate, candidate, text, observerId);
    memoryCandidates.push({
      id: candidateId,
      kind: 'memory',
      source: 'pull',
      score: described.score,
      tokens: described.tokens,
      knowledgeClass: described.knowledgeClass,
      rating: described.rating
    });
    memoryDecisions.push({ ...described.disclosure });
    memoryBlocks.push({
      id: blockId,
      slot: 'L3',
      candidateId,
      role: 'memory',
      text,
      tokens: described.tokens,
      cacheClass: 'dynamic'
    });
  }

  // 3. 只调用一次正式装配器；普通候选与记忆共享同一 budget/排序/裁剪。
  const slots = {
    ...baseContext.slots,
    L3: [
      ...(baseContext.slots.L3 ?? []),
      ...memoryBlocks
    ]
  };
  const plan = assembleContextPlan({
    ...baseContext,
    candidates: [...baseContext.candidates, ...memoryCandidates],
    decisions: [...baseContext.decisions, ...memoryDecisions],
    slots
  });

  // 4. 角色结果只取正式 plan 最终保留的非占位 blocks；不放 audit/dropped/诊断。
  const emptyIds = new Set(plan.emptySlots.map((slot) => `slot:${slot}:empty`));
  const retained = plan.blocks.filter((block) => !emptyIds.has(block.id));
  const roleBlocks = retained.map((block) => {
    const item = { blockId: block.id, slot: block.slot, text: block.text };
    if (block.candidateId !== undefined) item.candidateId = block.candidateId;
    return item;
  });
  const role = {
    audience: 'role',
    observerId,
    viewId,
    text: roleBlocks.map((block) => block.text).join('\n\n'),
    blocks: roleBlocks
  };

  const diagnostics = {
    audience: 'maintainer-only',
    observerId,
    viewId,
    plan,
    materialRole: material.role,
    materialDiagnostics: material.diagnostics,
    note: 'maintainer-only；不得作为角色材料。plan.audit 解释预算裁剪，materialDiagnostics 解释 E5 层 invalid。'
  };

  return { role, diagnostics };
}

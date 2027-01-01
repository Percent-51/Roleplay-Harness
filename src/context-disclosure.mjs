/**
 * 9D-2a：确定性的披露门（规则 + 证据适配，纯函数）。
 *
 * 根据候选的知识分级、内容分级、观察者已有信念和显式权限，产出
 * `DisclosureDecision`，供 9D-1 的 `assembleContextPlan` 使用。
 *
 * 明确不做：
 * - 不接模型、不接工具面、不做检索（9D-2b）；
 * - 不读 Profile 文件：`ratingLimit` 由调用方传入；
 * - 不写权威状态、不追加观察/信念、不改事件；
 * - 不读观察自由文本（`observation.fact` 不作证据）——只用结构化的 `state.run.beliefs`。
 *
 * 只依赖 `./validate.mjs`（`ContractError`），不读文件/时间/随机源，
 * 不 import 引擎/存档/Profile/PlayerView/context-plan。
 *
 * 错误统一 `context_disclosure_invalid`，`detail` ∈
 * `state|observer|beliefs|candidate|ratingLimit|candidates|permissions`。
 */

import { ContractError } from './validate.mjs';

/** 内容分级，由轻到重；顺序即等级高低。 */
export const CONTENT_RATINGS = Object.freeze(['general', 'mature', 'explicit']);

const RATING_RANK = Object.freeze({ general: 0, mature: 1, explicit: 2 });
const RATING_SET = new Set(CONTENT_RATINGS);

const KNOWLEDGE_CLASSES = new Set(['public', 'npc_private', 'truth']);
const BELIEF_SOURCES = new Set(['observation', 'told', 'rumor', 'inference', 'assumption']);

/** 信念来源强度：与 `reference/engine.mjs` 的 `BELIEF_SOURCE_RANK` 同一口径。 */
const BELIEF_SOURCE_RANK = Object.freeze({
  observation: 5, told: 4, rumor: 3, inference: 2, assumption: 1
});

function fail(detail) {
  throw new ContractError('context_disclosure_invalid', detail);
}

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.length > 0;
}

/**
 * 校验一条信念并复制出证据视图（`{ subject, predicate, source, confidence, clock }`）。
 *
 * 只校验任务卡列出的五个字段（`holderId` 不在这份子集校验里：它不是证据字段，
 * 非字符串的 `holderId` 自然不匹配任何 `observerId`，会被过滤掉）。
 * `id`/`value`/`basedOn`/`sourceChain` 等其他字段参与不了披露判定，不复制。
 */
function evidenceOfBelief(raw) {
  if (!isPlainObject(raw)) fail('beliefs');
  const { subject, predicate, source, confidence, clock } = raw;
  if (!isNonEmptyString(subject)) fail('beliefs');
  if (!isNonEmptyString(predicate)) fail('beliefs');
  if (!BELIEF_SOURCES.has(source)) fail('beliefs');
  if (typeof confidence !== 'number' || !Number.isFinite(confidence) || confidence < 0 || confidence > 1) {
    fail('beliefs');
  }
  if (!Number.isSafeInteger(clock) || clock < 0) fail('beliefs');
  return { subject, predicate, source, confidence, clock };
}

/**
 * 证据适配：只读 `state.run.beliefs`，按 `holderId === observerId` 过滤。
 *
 * - `state.run.beliefs` 缺失 → 空数组（不惰性初始化 state）；
 * - 返回 `{ observerId, beliefs }`，全部新建，不与 `state` 共享引用；
 * - 非法 `state` → `context_disclosure_invalid('state')`，
 *   非法 `observerId` → `('observer')`，非法信念 → `('beliefs')`。
 */
export function disclosureEvidenceOf(state, observerId) {
  if (!isPlainObject(state) || !isPlainObject(state.run)) fail('state');
  if (!isNonEmptyString(observerId)) fail('observer');

  const rawBeliefs = state.run.beliefs;
  if (rawBeliefs !== undefined && !Array.isArray(rawBeliefs)) fail('beliefs');
  const list = rawBeliefs === undefined ? [] : rawBeliefs;

  const beliefs = [];
  for (const raw of list) {
    const evidence = evidenceOfBelief(raw);
    if (raw.holderId === observerId) beliefs.push(evidence);
  }
  return { observerId, beliefs };
}

/** 校验候选的披露相关字段；只复制这七个字段（9D-1 的 kind/score/tokens 等不参与）。 */
function normalizeCandidate(candidate) {
  if (!isPlainObject(candidate)) fail('candidate');
  const { id, knowledgeClass, rating, refId, subject, predicate, denied } = candidate;
  if (!isNonEmptyString(id)) fail('candidate');
  if (!KNOWLEDGE_CLASSES.has(knowledgeClass)) fail('candidate');
  if (!RATING_SET.has(rating)) fail('candidate');
  if (refId !== undefined && !isNonEmptyString(refId)) fail('candidate');
  if (subject !== undefined && !isNonEmptyString(subject)) fail('candidate');
  if (predicate !== undefined && !isNonEmptyString(predicate)) fail('candidate');
  if (denied !== undefined && typeof denied !== 'boolean') fail('candidate');

  const normalized = { id, knowledgeClass, rating };
  if (refId !== undefined) normalized.refId = refId;
  if (subject !== undefined) normalized.subject = subject;
  if (predicate !== undefined) normalized.predicate = predicate;
  if (denied !== undefined) normalized.denied = denied;
  return normalized;
}

function normalizeOptions(options) {
  if (!isPlainObject(options)) fail('observer');
  const { observerId, ratingLimit, beliefs, permissions } = options;

  if (!isNonEmptyString(observerId)) fail('observer');
  if (!RATING_SET.has(ratingLimit)) fail('ratingLimit');

  if (beliefs !== undefined && !Array.isArray(beliefs)) fail('beliefs');
  const evidence = (beliefs === undefined ? [] : beliefs).map(evidenceOfBelief);

  if (permissions !== undefined && !Array.isArray(permissions)) fail('permissions');
  const granted = permissions === undefined ? [] : permissions;
  for (const entry of granted) {
    if (!isNonEmptyString(entry)) fail('permissions');
  }

  return { observerId, ratingLimit, beliefs: evidence, permissions: [...granted] };
}

function decision(base, allowed, precision, reason) {
  return { candidateId: base.candidateId, observerId: base.observerId, allowed, precision, reason };
}

/**
 * 在多个 `subject` + `predicate` 都相同的信念里取“最强”的一条。
 *
 * 必须两个坐标都相同：只匹配 `subject` 会让“知道该对象的别的事”解锁任意私密条目
 * （过度披露），所以 `predicate` 是事实级坐标的一部分。
 *
 * 强度 = 来源（observation > told > rumor > inference > assumption），
 * 同级比 `confidence`（高者胜），再比 `clock`（新者胜）；全等时保留先出现的一条
 * （确定性：不依赖排序实现的稳定性）。
 */
function strongestBeliefOf(beliefs, subject, predicate) {
  let best = null;
  for (const belief of beliefs) {
    if (belief.subject !== subject || belief.predicate !== predicate) continue;
    if (best === null) {
      best = belief;
      continue;
    }
    const rankDiff = BELIEF_SOURCE_RANK[belief.source] - BELIEF_SOURCE_RANK[best.source];
    if (rankDiff > 0) {
      best = belief;
      continue;
    }
    if (rankDiff < 0) continue;
    if (belief.confidence > best.confidence) {
      best = belief;
      continue;
    }
    if (belief.confidence < best.confidence) continue;
    if (belief.clock > best.clock) best = belief;
  }
  return best;
}

function decideWithConfig(candidate, config) {
  const base = { candidateId: candidate.id, observerId: config.observerId };

  // 1. 检索期已标记不可读：优先级最高，连分级都不看。
  if (candidate.denied === true) return decision(base, false, 'none', 'denied');

  // 2. 内容分级高于观察面允许的上限。
  if (RATING_RANK[candidate.rating] > RATING_RANK[config.ratingLimit]) {
    return decision(base, false, 'none', 'rating_blocked');
  }

  // 3. 公开知识：不需要信念。
  if (candidate.knowledgeClass === 'public') return decision(base, true, 'full', 'public');

  // 4. 真相级：没有显式授权就不披露（模型/观察者不能自我批准）。
  if (candidate.knowledgeClass === 'truth') {
    const granted = config.permissions.some((entry) =>
      entry === candidate.id || (candidate.refId !== undefined && entry === candidate.refId));
    return granted ? decision(base, true, 'full', 'permission') : decision(base, false, 'none', 'denied');
  }

  // 5. NPC 私有：只能靠观察者自己的**事实级**信念（subject + predicate 都要对上），
  //    二手信息不得抬成亲见。
  //
  //    `subject` 缺省回退到 `refId`；`predicate` 没有回退——没有事实级坐标就无法证明
  //    “知道这个事实”，宁可拒绝也不过度披露。
  const subject = candidate.subject ?? candidate.refId;
  if (subject === undefined || candidate.predicate === undefined) {
    return decision(base, false, 'none', 'not_observed');
  }
  const best = strongestBeliefOf(config.beliefs, subject, candidate.predicate);
  if (best === null) return decision(base, false, 'none', 'not_observed');
  if (best.source === 'observation') return decision(base, true, 'full', 'observed');
  if (best.source === 'told' || best.source === 'rumor') return decision(base, true, 'partial', 'told');
  return decision(base, false, 'none', 'not_observed');
}

/**
 * 对单个候选产出披露决定。
 *
 * `candidate`: `{ id, knowledgeClass, rating, refId?, subject?, predicate?, denied? }`
 * （其余字段忽略）；`subject` 缺省回退到 `refId`。
 * `options`: `{ observerId, ratingLimit, beliefs? = [], permissions? = [] }`。
 * 纯函数：不修改任何入参。
 */
export function decideDisclosure(candidate, options) {
  const normalized = normalizeCandidate(candidate);
  const config = normalizeOptions(options);
  return decideWithConfig(normalized, config);
}

/**
 * 对一批候选产出披露决定，按入参顺序返回；同一 `options` 适用于全部候选。
 *
 * `candidates` 必须是数组且 `id` 唯一（否则 `context_disclosure_invalid('candidates')`）；
 * 空数组直接返回 `[]`（不校验 `options`）。纯函数：不修改候选/信念/权限数组。
 */
export function decideDisclosures(candidates, options) {
  if (!Array.isArray(candidates)) fail('candidates');
  const seen = new Set();
  for (const candidate of candidates) {
    if (!isPlainObject(candidate) || !isNonEmptyString(candidate.id) || seen.has(candidate.id)) {
      fail('candidates');
    }
    seen.add(candidate.id);
  }
  if (candidates.length === 0) return [];

  const config = normalizeOptions(options);
  return candidates.map((candidate) => decideWithConfig(normalizeCandidate(candidate), config));
}

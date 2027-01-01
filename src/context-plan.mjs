/**
 * 9D-1：确定性的上下文装配内核（纯函数）。
 *
 * 把「候选 + 披露决定 + 静态/动态块」按固定插槽 L0–L5 装配成 `ContextPlan`：
 * 固定顺序、空槽占位、披露结构检查、预算裁剪、L0–L2 前缀哈希与审计。
 *
 * 明确不做：
 * - 不接模型、不接工具面、不接引擎；披露规则（观察/告知/权限/分级）由调用方
 *   以 `DisclosureDecision` 传入，本模块只做**结构**核对；
 * - 不做幕级压缩、provider 缓存适配、RunTrace 落盘；
 * - 不读文件/时间/随机源，不 import 引擎/存档/Profile/PlayerView。
 *
 * 错误统一用 `ContractError`（与 `src/validate.mjs` 同一套 code/detail 约定）：
 * `context_plan_invalid` / `context_budget_invalid` / `context_budget_exceeded` /
 * `context_disclosure_missing` / `context_disclosure_denied`。
 *
 * 纯函数：不修改任何入参；输出全部是新对象/新数组，与入参不共享引用；
 * 同一输入重复调用深度相等。
 */

import { ContractError } from './validate.mjs';
import { contentHashOf } from './authoring.mjs';

/** 固定插槽顺序：装配、审计、前缀都按这个顺序走。 */
export const CONTEXT_SLOTS = Object.freeze(['L0', 'L1', 'L2', 'L3', 'L4', 'L5']);

/** 允许的调用面。只做枚举校验，不影响装配或前缀哈希。 */
export const CONTEXT_SURFACES = Object.freeze(['planner', 'narrator', 'npc', 'ui', 'authoring']);

const SLOT_SET = new Set(CONTEXT_SLOTS);
const SURFACE_SET = new Set(CONTEXT_SURFACES);

const CANDIDATE_KINDS = new Set([
  'lore', 'place', 'npc', 'rule', 'memory', 'state', 'event'
]);
const CANDIDATE_SOURCES = new Set(['push', 'pull']);
const KNOWLEDGE_CLASSES = new Set(['public', 'npc_private', 'truth']);
const CONTENT_RATINGS = new Set(['general', 'mature', 'explicit']);

const BLOCK_ROLES = new Set([
  'system', 'setting', 'state', 'history', 'memory', 'rule', 'style', 'input'
]);
const CACHE_CLASSES = new Set(['stable', 'scene', 'dynamic', 'never']);

/** 插槽 → 允许的 `cacheClass`（硬约束，见任务卡表格）。 */
const SLOT_CACHE_CLASSES = Object.freeze({
  L0: Object.freeze(['stable']),
  L1: Object.freeze(['stable']),
  L2: Object.freeze(['scene', 'stable']),
  L3: Object.freeze(['dynamic']),
  L4: Object.freeze(['dynamic']),
  L5: Object.freeze(['never'])
});
const SLOT_CACHE_CLASS_SETS = Object.freeze(Object.fromEntries(
  CONTEXT_SLOTS.map((slot) => [slot, new Set(SLOT_CACHE_CLASSES[slot])])
));

/** 空槽占位块的默认 `cacheClass`。 */
const SLOT_EMPTY_CACHE_CLASS = Object.freeze({
  L0: 'stable', L1: 'stable', L2: 'scene', L3: 'dynamic', L4: 'dynamic', L5: 'never'
});

/** 空槽占位块的 `role`（占位不是内容，只是让插槽位置固定）。 */
const SLOT_EMPTY_ROLE = Object.freeze({
  L0: 'system', L1: 'setting', L2: 'setting', L3: 'history', L4: 'state', L5: 'input'
});

const EMPTY_SLOT_MARKER = '[slot:empty]';

const ALLOWED_PRECISIONS = Object.freeze({
  allowed: new Set(['full', 'partial']),
  denied: new Set(['none'])
});
const ALLOWED_REASONS = Object.freeze({
  allowed: new Set(['observed', 'told', 'public', 'permission']),
  denied: new Set(['not_observed', 'rating_blocked', 'denied'])
});

const CANDIDATE_KEYS = new Set([
  'id', 'kind', 'source', 'score', 'tokens', 'knowledgeClass', 'rating',
  'refId', 'subject', 'predicate', 'denied'
]);
const DECISION_KEYS = new Set([
  'candidateId', 'observerId', 'allowed', 'precision', 'reason'
]);
const BLOCK_KEYS = new Set([
  'id', 'slot', 'candidateId', 'role', 'text', 'tokens', 'cacheClass', 'provenance'
]);
const ENVELOPE_KEYS = new Set([
  'runId', 'branchId', 'epoch', 'stateVersion', 'turn', 'actorId', 'worldId', 'profileId'
]);

/** 顶层入参只接受这七个键；其余键 → `context_plan_invalid('input')`。 */
const INPUT_KEYS = new Set([
  'surface', 'envelope', 'template', 'candidates', 'decisions', 'slots', 'budget'
]);

const TEMPLATE_KEYS = new Set(['id', 'hash']);
const BUDGET_KEYS = new Set(['maxPromptTokens', 'maxBlocks', 'overflow']);

/** `sha256:<64 位小写 hex>`（与 9A manifest / 9C-3b 内容摘要同形）。 */
const CONTENT_HASH_PATTERN = /^sha256:[a-f0-9]{64}$/;

/** 占位块 id 是装配内核的保留命名空间；真实块不得占用，否则输出会出现重复 id。 */
const RESERVED_BLOCK_ID_PATTERN = /^slot:L[0-5]:empty$/;

function fail(code, detail) {
  throw new ContractError(code, detail);
}

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.length > 0;
}

function isNonNegativeSafeInteger(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

function rejectUnknownKeys(value, allowed, code, detail) {
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) fail(code, detail);
  }
}

/**
 * 校验并复制 envelope。
 *
 * 形状与 engine 的 `contextEnvelopeOf` 一致：8 个字段 + 它顺带输出的 `surface`。
 * `surface` 不是 envelope 的一部分（`assembleContextPlan` 的单列入参才是权威）：
 * - envelope 自带 `surface` 且与顶层 `surface` **相同** → 忽略、不复制；
 * - 自带且**不同** → `context_plan_invalid('envelope')`（两份调用面不一致是结构错误，
 *   不能靠“顶层赢”悄悄掩盖）；
 * - 其余未知键一律 `context_plan_invalid('envelope')`（与 `assertContextBinding` 同风格）。
 */
function normalizeEnvelope(envelope, surface) {
  if (!isPlainObject(envelope)) fail('context_plan_invalid', 'envelope');
  for (const key of Object.keys(envelope)) {
    if (key !== 'surface' && !ENVELOPE_KEYS.has(key)) {
      fail('context_plan_invalid', 'envelope');
    }
  }
  if (envelope.surface !== undefined && envelope.surface !== surface) {
    fail('context_plan_invalid', 'envelope');
  }
  const { runId, branchId, epoch, stateVersion, turn, actorId, worldId, profileId } = envelope;

  for (const value of [runId, branchId, actorId, worldId]) {
    if (!isNonEmptyString(value)) fail('context_plan_invalid', 'envelope');
  }
  if (!Number.isSafeInteger(epoch) || epoch < 1) fail('context_plan_invalid', 'envelope');
  // `turn` 是非负**安全**整数：`2 ** 53` 之类虽然 `Number.isInteger` 为真，但不是可可靠比较的计数。
  if (!Number.isSafeInteger(turn) || turn < 0) fail('context_plan_invalid', 'envelope');
  // 与 engine 的 `normalizeStateVersion` 同口径：正整数或规范十进制字符串（无前导零）。
  const stateVersionOk = (Number.isSafeInteger(stateVersion) && stateVersion >= 1)
    || (typeof stateVersion === 'string' && /^[1-9][0-9]*$/.test(stateVersion));
  if (!stateVersionOk) fail('context_plan_invalid', 'envelope');
  if (profileId !== undefined && !isNonEmptyString(profileId)) {
    fail('context_plan_invalid', 'envelope');
  }

  const normalized = {
    runId, branchId, epoch, stateVersion, turn, actorId, worldId
  };
  if (profileId !== undefined) normalized.profileId = profileId;
  return normalized;
}

/** 校验并复制 `{ id, hash }`；只接受这两个键。 */
function normalizeTemplate(template) {
  if (!isPlainObject(template)) fail('context_plan_invalid', 'template');
  rejectUnknownKeys(template, TEMPLATE_KEYS, 'context_plan_invalid', 'template');
  const { id, hash } = template;
  if (!isNonEmptyString(id)) fail('context_plan_invalid', 'template');
  if (typeof hash !== 'string' || !CONTENT_HASH_PATTERN.test(hash)) {
    fail('context_plan_invalid', 'template');
  }
  return { id, hash };
}

/** 校验并复制候选；`id` 全局唯一。 */
function normalizeCandidates(candidates) {
  if (!Array.isArray(candidates)) fail('context_plan_invalid', 'candidates');
  const seen = new Set();
  const normalized = [];
  for (const raw of candidates) {
    if (!isPlainObject(raw)) fail('context_plan_invalid', 'candidates');
    rejectUnknownKeys(raw, CANDIDATE_KEYS, 'context_plan_invalid', 'candidates');
    const {
      id, kind, source, score, tokens, knowledgeClass, rating,
      refId, subject, predicate, denied
    } = raw;

    if (!isNonEmptyString(id) || seen.has(id)) fail('context_plan_invalid', 'candidates');
    if (!CANDIDATE_KINDS.has(kind)) fail('context_plan_invalid', 'candidates');
    if (!CANDIDATE_SOURCES.has(source)) fail('context_plan_invalid', 'candidates');
    if (typeof score !== 'number' || !Number.isFinite(score) || score < 0 || score > 1) {
      fail('context_plan_invalid', 'candidates');
    }
    if (!isNonNegativeSafeInteger(tokens)) fail('context_plan_invalid', 'candidates');
    if (!KNOWLEDGE_CLASSES.has(knowledgeClass)) fail('context_plan_invalid', 'candidates');
    if (!CONTENT_RATINGS.has(rating)) fail('context_plan_invalid', 'candidates');
    // `refId`/`subject`/`predicate` 是披露门的事实级坐标（9D-2a）；这里只做类型校验与复制，
    // 不参与装配/预算/前缀。
    for (const value of [refId, subject, predicate]) {
      if (value !== undefined && !isNonEmptyString(value)) {
        fail('context_plan_invalid', 'candidates');
      }
    }
    if (denied !== undefined && typeof denied !== 'boolean') {
      fail('context_plan_invalid', 'candidates');
    }

    seen.add(id);
    const candidate = { id, kind, source, score, tokens, knowledgeClass, rating };
    if (refId !== undefined) candidate.refId = refId;
    if (subject !== undefined) candidate.subject = subject;
    if (predicate !== undefined) candidate.predicate = predicate;
    if (denied !== undefined) candidate.denied = denied;
    normalized.push(candidate);
  }
  return normalized;
}

/**
 * 校验并复制披露决定，按 `candidateId` 建索引。
 *
 * `allowed` / `precision` / `reason` 只接受任务卡列出的组合；同一候选最多一条
 * 决定；引用未声明候选视为结构错误（决定必须来自同一份候选表）。
 */
function normalizeDecisions(decisions, candidateIds) {
  if (!Array.isArray(decisions)) fail('context_plan_invalid', 'decisions');
  const byCandidate = new Map();
  for (const raw of decisions) {
    if (!isPlainObject(raw)) fail('context_plan_invalid', 'decisions');
    rejectUnknownKeys(raw, DECISION_KEYS, 'context_plan_invalid', 'decisions');
    const { candidateId, observerId, allowed, precision, reason } = raw;

    if (!isNonEmptyString(candidateId) || byCandidate.has(candidateId)) {
      fail('context_plan_invalid', 'decisions');
    }
    if (!candidateIds.has(candidateId)) fail('context_plan_invalid', 'decisions');
    if (!isNonEmptyString(observerId)) fail('context_plan_invalid', 'decisions');
    if (typeof allowed !== 'boolean') fail('context_plan_invalid', 'decisions');

    const branch = allowed ? 'allowed' : 'denied';
    if (!ALLOWED_PRECISIONS[branch].has(precision)) fail('context_plan_invalid', 'decisions');
    if (!ALLOWED_REASONS[branch].has(reason)) fail('context_plan_invalid', 'decisions');

    byCandidate.set(candidateId, { candidateId, observerId, allowed, precision, reason });
  }
  return byCandidate;
}

/** 校验并复制块；`slot` 必须与所在键一致，`cacheClass` 必须符合插槽约束。 */
function normalizeBlocks(slots, candidateIds) {
  if (slots === undefined) return Object.fromEntries(CONTEXT_SLOTS.map((slot) => [slot, []]));
  if (!isPlainObject(slots)) fail('context_plan_invalid', 'blocks');
  for (const key of Object.keys(slots)) {
    if (!SLOT_SET.has(key)) fail('context_plan_invalid', 'blocks');
  }

  const seenIds = new Set();
  const bySlot = {};
  for (const slot of CONTEXT_SLOTS) {
    const rawList = slots[slot];
    if (rawList === undefined) {
      bySlot[slot] = [];
      continue;
    }
    if (!Array.isArray(rawList)) fail('context_plan_invalid', 'blocks');

    const list = [];
    for (const raw of rawList) {
      if (!isPlainObject(raw)) fail('context_plan_invalid', 'blocks');
      rejectUnknownKeys(raw, BLOCK_KEYS, 'context_plan_invalid', 'blocks');
      const { id, slot: blockSlot, candidateId, role, text, tokens, cacheClass, provenance } = raw;

      if (!isNonEmptyString(id) || seenIds.has(id)) fail('context_plan_invalid', 'blocks');
      // 占位块 id 由装配内核生成；真实块占用会与占位块撞 id。
      if (RESERVED_BLOCK_ID_PATTERN.test(id)) fail('context_plan_invalid', 'blocks');
      if (blockSlot !== slot) fail('context_plan_invalid', 'blocks');
      if (!BLOCK_ROLES.has(role)) fail('context_plan_invalid', 'blocks');
      if (typeof text !== 'string' || text.length === 0) fail('context_plan_invalid', 'blocks');
      if (!isNonNegativeSafeInteger(tokens)) fail('context_plan_invalid', 'blocks');
      if (!CACHE_CLASSES.has(cacheClass) || !SLOT_CACHE_CLASS_SETS[slot].has(cacheClass)) {
        fail('context_plan_invalid', 'blocks');
      }
      if (candidateId !== undefined) {
        if (!isNonEmptyString(candidateId) || !candidateIds.has(candidateId)) {
          fail('context_plan_invalid', 'blocks');
        }
      }
      if (provenance !== undefined) {
        if (!Array.isArray(provenance)) fail('context_plan_invalid', 'blocks');
        for (const entry of provenance) {
          if (!isNonEmptyString(entry)) fail('context_plan_invalid', 'blocks');
        }
      }

      seenIds.add(id);
      const block = { id, slot, role, text, tokens, cacheClass };
      if (candidateId !== undefined) block.candidateId = candidateId;
      if (provenance !== undefined) block.provenance = [...provenance];
      list.push(block);
    }
    bySlot[slot] = list;
  }
  return bySlot;
}

/**
 * 披露结构检查（只检查「决定是否允许这块内容」这一层语义，不推断观察/告知规则）。
 *
 * 顺序：先查「候选被检索期标记 denied 却没有拒绝决定」，再按 L0→L5 顺序查块。
 * 这样 `denied: true` 的候选无论有没有块都先报 `context_disclosure_denied`。
 */
function assertDisclosure(candidates, decisions, normalizedSlots) {
  for (const candidate of candidates) {
    if (candidate.denied === true) {
      const decision = decisions.get(candidate.id);
      if (!decision || decision.allowed !== false) {
        fail('context_disclosure_denied', candidate.id);
      }
    }
  }
  for (const slot of CONTEXT_SLOTS) {
    for (const block of normalizedSlots[slot]) {
      if (block.candidateId === undefined) continue;
      const decision = decisions.get(block.candidateId);
      if (!decision) fail('context_disclosure_missing', block.candidateId);
      if (!decision.allowed) fail('context_disclosure_denied', block.candidateId);
    }
  }
}

/**
 * 预算只接受三个已知键；未知键 → `context_budget_invalid(<未知键名>)`。
 * （`detail` 用键名而不是笼统的 `overflow`，便于宿主定位是哪一项写错。）
 */
function normalizeBudget(budget) {
  if (!isPlainObject(budget)) fail('context_budget_invalid', 'maxPromptTokens');
  for (const key of Object.keys(budget)) {
    if (!BUDGET_KEYS.has(key)) fail('context_budget_invalid', key);
  }
  const { maxPromptTokens, maxBlocks, overflow } = budget;

  if (!Number.isSafeInteger(maxPromptTokens) || maxPromptTokens < 1) {
    fail('context_budget_invalid', 'maxPromptTokens');
  }
  let blocksLimit = null;
  if (maxBlocks !== undefined && maxBlocks !== null) {
    if (!Number.isSafeInteger(maxBlocks) || maxBlocks < 1) {
      fail('context_budget_invalid', 'maxBlocks');
    }
    blocksLimit = maxBlocks;
  }
  let policy = 'drop_lowest';
  if (overflow !== undefined) {
    if (overflow !== 'drop_lowest' && overflow !== 'fail') {
      fail('context_budget_invalid', 'overflow');
    }
    policy = overflow;
  }
  return { maxPromptTokens, maxBlocks: blocksLimit, overflow: policy };
}

function emptyBlockOf(slot) {
  return {
    id: `slot:${slot}:empty`,
    slot,
    role: SLOT_EMPTY_ROLE[slot],
    text: EMPTY_SLOT_MARKER,
    tokens: 0,
    cacheClass: SLOT_EMPTY_CACHE_CLASS[slot]
  };
}

/** 前缀材料里的块视图（只取 L0–L2 装配材料里的确定性字段）。 */
function prefixMaterialOf(block) {
  const material = {
    id: block.id,
    slot: block.slot,
    role: block.role,
    text: block.text,
    tokens: block.tokens,
    cacheClass: block.cacheClass
  };
  if (block.candidateId !== undefined) material.candidateId = block.candidateId;
  if (block.provenance !== undefined) material.provenance = [...block.provenance];
  return material;
}

function compareDroppable(scoreOf) {
  return (left, right) => {
    const leftScore = scoreOf.get(left.candidateId);
    const rightScore = scoreOf.get(right.candidateId);
    if (leftScore !== rightScore) return leftScore < rightScore ? -1 : 1;
    if (left.id !== right.id) return left.id < right.id ? -1 : 1;
    return 0;
  };
}

/**
 * 装配一次上下文计划。
 *
 * 输入见 `docs/tasks/phase9d1-context-plan-task.md`。失败路径在任何产物生成
 * 之前抛出，不修改入参，不产生半成品 plan。
 */
export function assembleContextPlan(input) {
  const value = isPlainObject(input) ? input : {};
  const {
    surface, envelope, template, candidates, decisions, slots, budget
  } = value;

  // 1. 结构校验 -------------------------------------------------------------
  // 顶层只接受七个已知键；未知键是调用方拼错了配置，不能悄悄忽略。
  for (const key of Object.keys(value)) {
    if (!INPUT_KEYS.has(key)) fail('context_plan_invalid', 'input');
  }
  if (!SURFACE_SET.has(surface)) fail('context_plan_invalid', 'surface');
  const normalizedEnvelope = normalizeEnvelope(envelope, surface);
  const normalizedTemplate = normalizeTemplate(template);
  const normalizedCandidates = normalizeCandidates(candidates);
  const candidateIds = new Set(normalizedCandidates.map((candidate) => candidate.id));
  const decisionsByCandidate = normalizeDecisions(decisions, candidateIds);
  const normalizedSlots = normalizeBlocks(slots, candidateIds);
  const normalizedBudget = normalizeBudget(budget);

  // 2. 披露结构检查 ---------------------------------------------------------
  assertDisclosure(normalizedCandidates, decisionsByCandidate, normalizedSlots);

  // 3. 预装配：先只排真实块（占位留到裁剪后，见第 5 步） --------------------
  const realEntries = [];
  for (const slot of CONTEXT_SLOTS) {
    for (const block of normalizedSlots[slot]) realEntries.push(block);
  }

  // 4. 预算：先算总量，再按策略丢块（占位块 tokens 0 且不计入 maxBlocks） ----
  // 累加/扣减用 **BigInt**：单块 tokens 各自是安全整数，但多块之和可以超出安全范围
  // （`MAX_SAFE_INTEGER + 2` 会被静默舍入），那样「是否超预算」与「丢完是否还超」
  // 都会算错。BigInt 精确到任意位；只在裁剪结束、确认不超限后才转回 Number 输出
  // （此时必然 ≤ `maxPromptTokens`，因此是安全整数）。
  const scoreOf = new Map(normalizedCandidates.map((candidate) => [candidate.id, candidate.score]));
  let totalTokensBig = 0n;
  let blockCount = 0;
  for (const block of realEntries) {
    totalTokensBig += BigInt(block.tokens);
    blockCount += 1;
  }
  const maxPromptTokensBig = BigInt(normalizedBudget.maxPromptTokens);

  const overTokens = () => totalTokensBig > maxPromptTokensBig;
  const overBlocks = () => normalizedBudget.maxBlocks !== null
    && blockCount > normalizedBudget.maxBlocks;

  const dropped = [];
  const droppedIds = new Set();
  if (overTokens() || overBlocks()) {
    if (normalizedBudget.overflow === 'fail') {
      fail('context_budget_exceeded', overTokens() ? 'tokens' : 'blocks');
    }
    const droppable = realEntries
      .filter((block) => block.candidateId !== undefined
        && block.slot !== 'L0'
        && block.slot !== 'L1')
      .sort(compareDroppable(scoreOf));

    for (const block of droppable) {
      if (!overTokens() && !overBlocks()) break;
      droppedIds.add(block.id);
      totalTokensBig -= BigInt(block.tokens);
      blockCount -= 1;
      dropped.push({
        blockId: block.id,
        candidateId: block.candidateId,
        tokens: block.tokens,
        reason: 'budget'
      });
    }
    if (overTokens() || overBlocks()) {
      fail('context_budget_exceeded', overTokens() ? 'tokens' : 'blocks');
    }
  }

  // 裁剪结束且确认未超限：`totalTokensBig ≤ maxPromptTokens`（安全整数），转换无损。
  const totalTokens = Number(totalTokensBig);

  // 5. 按 L0–L5 重新装配：裁剪后**没有任何保留块**的槽补固定占位 ------------
  // `emptySlots` 因此表示“裁剪后实际为空的槽”，而不是“入参没给内容的槽”。
  const entries = [];
  const emptySlots = [];
  for (const slot of CONTEXT_SLOTS) {
    const kept = normalizedSlots[slot].filter((block) => !droppedIds.has(block.id));
    if (kept.length === 0) {
      emptySlots.push(slot);
      entries.push({ block: emptyBlockOf(slot), placeholder: true });
      continue;
    }
    for (const block of kept) entries.push({ block, placeholder: false });
  }

  // 占位与保留块都已在 `entries` 里；占位块 token 0 且不在 `injected`。
  const blocks = entries.map((entry) => entry.block);

  // 6. L0–L2 前缀哈希（L3–L5 变化不影响；占位参与） -------------------------
  const prefixSlots = {};
  const prefixBlockIds = [];
  for (const slot of ['L0', 'L1', 'L2']) {
    const slotBlocks = blocks.filter((block) => block.slot === slot);
    prefixBlockIds.push(...slotBlocks.map((block) => block.id));
    prefixSlots[slot] = slotBlocks.map(prefixMaterialOf);
  }
  const prefixHash = contentHashOf({
    template: { id: normalizedTemplate.id, hash: normalizedTemplate.hash },
    slots: prefixSlots
  });

  // 7. 审计 -----------------------------------------------------------------
  const considered = normalizedCandidates.map((candidate) => {
    const decision = decisionsByCandidate.get(candidate.id);
    return {
      id: candidate.id,
      source: candidate.source,
      score: candidate.score,
      decided: decision !== undefined,
      allowed: decision !== undefined ? decision.allowed : false,
      reason: decision !== undefined ? decision.reason : null
    };
  });
  const denied = normalizedCandidates
    .filter((candidate) => {
      const decision = decisionsByCandidate.get(candidate.id);
      return decision !== undefined && decision.allowed === false;
    })
    .map((candidate) => ({
      candidateId: candidate.id,
      reason: decisionsByCandidate.get(candidate.id).reason
    }));
  const injected = entries
    .filter((entry) => !entry.placeholder)
    .map((entry) => ({
      blockId: entry.block.id,
      candidateId: entry.block.candidateId ?? null,
      tokens: entry.block.tokens,
      slot: entry.block.slot
    }));

  return {
    surface,
    envelope: normalizedEnvelope,
    template: { id: normalizedTemplate.id, hash: normalizedTemplate.hash },
    blocks,
    emptySlots,
    prefix: { hash: prefixHash, blockIds: prefixBlockIds },
    totalTokens,
    audit: {
      template: { id: normalizedTemplate.id, hash: normalizedTemplate.hash },
      considered,
      injected,
      denied,
      dropped,
      budget: {
        maxPromptTokens: normalizedBudget.maxPromptTokens,
        maxBlocks: normalizedBudget.maxBlocks,
        totalTokens,
        overflow: normalizedBudget.overflow,
        satisfied: true
      },
      degraded: false
    },
    degraded: false
  };
}

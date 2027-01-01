/**
 * 9D-2c：投影守卫 + `ctx.propose`（`proposeContextPlan`，纯函数）。
 *
 * 把「候选 → 披露决定 → 块 → ContextPlan」接成**唯一安全通路**：
 *
 * - 调用方只能给 `{ candidateId, slot, reason }`，**正文由运行时自己选**；
 * - 先绑定信封、再过披露门，然后按 `precision` 取 `entry.text` / `entry.partialText`；
 * - `partial` 缺投影直接拒绝（`projection_missing`），**绝不回退全文**；
 * - 只有 L2–L5 可提案——L0/L1 是引擎协议与世界常态，不允许往系统提示里塞东西；
 * - 预算/插槽/前缀/审计全部交给 9D-1 `assembleContextPlan`，被预算丢弃的块从
 *   `plan.audit.dropped` 反查后追加到 `rejected`。
 *
 * ## 阶段 A-3：`scenePicks`（可信 Push 通道）
 *
 * 除模型给的 `picks`（Pull）外，宿主可以再传一条**自己构造**的 `scenePicks`（Push）：
 * 每项只允许 `{ candidateId, slot:'L2' }`，`reason` 由本模块固定填 `'scene'`。
 * 两路**各自先完整校验**，再做跨路去重——场景优先（同一 id 只建一个块，落 L2）。
 *
 * 三条边界：
 * 1. **模型不能声明可信**：`scenePicks` 是宿主构造的入参，模型输出 schema 里没有它；
 *    本模块只信任「调用方传进来的形状」，不信任任何自报的 `source` 字段。
 * 2. **披露语义不受污染**：`pick.reason` 是「为什么选这块」，进 `accepted` 审计；
 *    `DisclosureDecision.reason` 是「为什么能看」，受 `context-plan.mjs` 的
 *    `ALLOWED_REASONS` 约束。**两者不可混用**，`'scene'` 绝不写进 decision。
 * 3. **来源记在 `plan.audit.considered[].source`**，不往封闭的 `PromptBlock` schema
 *    里加字段。
 *
 * ## 不做：模型/向量检索/文件 I/O/网络、`ctx.state`/`ctx.history`、幕级压缩、缓存适配、
 * trace 落盘、权威状态写入。
 *
 * 依赖：`./validate.mjs`（`ContractError`）、`./context-tools.mjs`
 * （`assertContextEnvelope` / `createContextIndex`）、`./context-state.mjs`
 * （`ctxState`，只用于场景适用性复核）、`./context-disclosure.mjs`
 * （`disclosureEvidenceOf` / `decideDisclosure`）、`./context-plan.mjs`
 * （`assembleContextPlan`）、`./authoring.mjs`（`contentHashOf`，只用于 `argsHash`）。
 * 不读文件/时间/随机源，不 import 引擎/存档/Profile/PlayerView。
 */

import { ContractError } from './validate.mjs';
import { assertContextEnvelope, createContextIndex } from './context-tools.mjs';
import { ctxState } from './context-state.mjs';
import { CONTENT_RATINGS, decideDisclosure, disclosureEvidenceOf } from './context-disclosure.mjs';
import { assembleContextPlan } from './context-plan.mjs';
import { contentHashOf } from './authoring.mjs';

/** 允许被提案的槽：L0/L1 是协议/世界常态，模型不能往里塞内容。 */
const PROPOSABLE_SLOTS = Object.freeze(['L2', 'L3', 'L4', 'L5']);
const PROPOSABLE_SLOT_SET = new Set(PROPOSABLE_SLOTS);

const SURFACES = new Set(['planner', 'narrator', 'npc', 'ui', 'authoring']);
const RATING_SET = new Set(CONTENT_RATINGS);

const INPUT_KEYS = new Set([
  'index', 'state', 'envelope', 'observerId', 'ratingLimit', 'permissions',
  'surface', 'template', 'budget', 'picks', 'scenePicks'
]);
const PICK_KEYS = new Set(['candidateId', 'slot', 'reason']);
/** `scenePicks` 每项**只**允许这两个键（`reason` 由本模块固定填 `'scene'`）。 */
const SCENE_PICK_KEYS = new Set(['candidateId', 'slot']);
/** 场景块固定槽位：场景素材只进 L2（setting / cacheClass 'scene'）。 */
const SCENE_SLOT = 'L2';
/** 场景条的 `accepted.reason`。**只**进审计，不进 `DisclosureDecision`。 */
const SCENE_REASON = 'scene';

/** 槽 → 块 `role` / `cacheClass`（固定；与 9D-1 的插槽矩阵一致）。 */
const SLOT_ROLE = Object.freeze({
  L2: 'setting', L3: 'history', L4: 'state', L5: 'input'
});
const SLOT_CACHE_CLASS = Object.freeze({
  L2: 'scene', L3: 'dynamic', L4: 'dynamic', L5: 'never'
});

function fail(detail) {
  throw new ContractError('context_proposal_invalid', detail);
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
 * 校验并复制 picks。
 *
 * **空数组合法**（返回 `[]`）：模型可以如实选空（检索无命中，或候选都不相关）。
 * 这里只放行**归一化后的空数组**：`undefined` / `null` / `{}` / 字符串 `"[]"` 仍然
 * `context_proposal_invalid('picks')`——格式错不等于「合法的空选择」。
 *
 * 非空数组里仍要求每项只允许 `{ candidateId, slot, reason }`；`candidateId` 不重复、
 * `slot` ∈ L2–L5、`reason` 非空（进入 accepted 审计，不进 PromptBlock）。
 */
function normalizePicks(picks) {
  if (!Array.isArray(picks)) fail('picks');
  const seen = new Set();
  const normalized = [];
  for (const raw of picks) {
    if (!isPlainObject(raw)) fail('pick');
    for (const key of Object.keys(raw)) {
      if (!PICK_KEYS.has(key)) fail('pick');
    }
    const { candidateId, slot, reason } = raw;
    if (!isNonEmptyString(candidateId)) fail('pick');
    if (!PROPOSABLE_SLOT_SET.has(slot)) fail('slot');
    if (!isNonEmptyString(reason)) fail('pick');
    if (seen.has(candidateId)) fail('pick');
    seen.add(candidateId);
    normalized.push({ candidateId, slot, reason });
  }
  return normalized;
}

/**
 * 校验并复制 `scenePicks`（阶段 A-3 的可信 Push 通道）。
 *
 * **省略等价 `[]`**（旧调用方一行不用改）；显式 `null` / 字符串 / 对象 →
 * `context_proposal_invalid('scenePicks')`——「没传」与「传了个空数组」都是合法的
 * 「没有场景供给」，但「传了非数组」是**调用方写错了**，不能当成空。
 *
 * 每项**只**允许 `{ candidateId, slot }`：
 * - `candidateId` 非空字符串；
 * - `slot` **必须严格等于 `'L2'`**（场景素材只进场景槽，模型/宿主都不能把它挪到 L3–L5）；
 * - 多余的 `reason` / `source` / `text` / `score` / `permissions` 等**一律拒绝**——
 *   `reason` 由本模块固定填 `'scene'`，`source` 由本模块按「哪条路来的」决定。
 *   放行它们等于让调用方自称可信，那是这条通道唯一的攻击面。
 * - 同路重复 ID → `context_proposal_invalid('scenePick')`，**不静默去重**：
 *   重复多半是宿主构造逻辑出错，掩盖它只会让问题飘到更远的地方。
 *
 * 注意与 `normalizePicks` 的差别：Pull 的重复用 `('pick')`，Push 的用 `('scenePick')`，
 * 这样报错能直接指出是哪条路出了问题。
 */
function normalizeScenePicks(scenePicks) {
  if (scenePicks === undefined) return [];
  if (!Array.isArray(scenePicks)) fail('scenePicks');
  const seen = new Set();
  const normalized = [];
  for (const raw of scenePicks) {
    if (!isPlainObject(raw)) fail('scenePick');
    for (const key of Object.keys(raw)) {
      if (!SCENE_PICK_KEYS.has(key)) fail('scenePick');
    }
    const { candidateId, slot } = raw;
    if (!isNonEmptyString(candidateId)) fail('scenePick');
    if (slot !== SCENE_SLOT) fail('slot');
    if (seen.has(candidateId)) fail('scenePick');
    seen.add(candidateId);
    normalized.push({ candidateId, slot: SCENE_SLOT });
  }
  return normalized;
}

/** 校验 `template` / `budget` 的形状（语义校验仍由 9D-1 负责，这里只挡明显拼错）。 */
function assertTemplateShape(template) {
  if (!isPlainObject(template)) fail('template');
  if (!isNonEmptyString(template.id)) fail('template');
  if (typeof template.hash !== 'string') fail('template');
}

function assertBudgetShape(budget) {
  if (!isPlainObject(budget)) fail('budget');
  if (!Number.isSafeInteger(budget.maxPromptTokens) || budget.maxPromptTokens < 1) fail('budget');
  if (budget.maxBlocks !== undefined && budget.maxBlocks !== null) {
    if (!Number.isSafeInteger(budget.maxBlocks) || budget.maxBlocks < 1) fail('budget');
  }
  if (budget.overflow !== undefined && budget.overflow !== 'drop_lowest' && budget.overflow !== 'fail') {
    fail('budget');
  }
}

function normalizePermissions(permissions) {
  if (permissions === undefined) return [];
  if (!Array.isArray(permissions)) {
    throw new ContractError('context_disclosure_invalid', 'permissions');
  }
  for (const entry of permissions) {
    if (!isNonEmptyString(entry)) {
      throw new ContractError('context_disclosure_invalid', 'permissions');
    }
  }
  return [...permissions];
}

function candidateOf(entry, allowed, source) {
  const candidate = {
    id: entry.id,
    kind: entry.kind,
    // 阶段 A-3：`source` 变成参数（'push' / 'pull'）。**只有**本模块的两条内部路径
    // 能决定它——它不是模型可声明的字段。
    source,
    score: 1,
    tokens: entry.tokens,
    knowledgeClass: entry.knowledgeClass,
    rating: entry.rating
  };
  if (entry.subject !== undefined) candidate.subject = entry.subject;
  if (entry.predicate !== undefined) candidate.predicate = entry.predicate;
  if (entry.refId !== undefined) candidate.refId = entry.refId;
  candidate.denied = !allowed;
  return candidate;
}

function decisionInputOf(entry) {
  const candidate = { id: entry.id, knowledgeClass: entry.knowledgeClass, rating: entry.rating };
  if (entry.subject !== undefined) candidate.subject = entry.subject;
  if (entry.predicate !== undefined) candidate.predicate = entry.predicate;
  if (entry.refId !== undefined) candidate.refId = entry.refId;
  return candidate;
}

/**
 * 提案一份上下文计划。
 *
 * 失败路径（绑定、picks/slot/candidate/surface/template/budget 非法、9D-1 的预算或
 * 结构错误）都在产出结果之前抛出，不产生半成品；9D-1 的 `context_budget_exceeded`
 * 与 `context_plan_invalid` 原样传播。
 */
export function proposeContextPlan(input) {
  const value = isPlainObject(input) ? input : {};
  if (!isPlainObject(input)) fail('input');
  for (const key of Object.keys(value)) {
    if (!INPUT_KEYS.has(key)) fail('input');
  }

  const {
    index, state, envelope, observerId, ratingLimit, permissions,
    surface, template, budget, picks, scenePicks
  } = value;

  // 1. 入参形状 -------------------------------------------------------------
  if (!SURFACES.has(surface)) fail('surface');
  assertTemplateShape(template);
  assertBudgetShape(budget);
  if (!RATING_SET.has(ratingLimit)) {
    throw new ContractError('context_disclosure_invalid', 'ratingLimit');
  }
  const granted = normalizePermissions(permissions);
  // 两路**各自先完整校验**，谁也不为谁兜底：
  // - 旧 `picks` 仍然必填数组，非法槽/重复项/未知字段照样抛，不因为带了 `scenePicks` 就放行；
  // - `scenePicks` 省略等价 `[]`，但显式 `null`/字符串/对象是**调用方写错了**。
  // 反过来也一样：非法的 Pull 请求不会因为「反正场景会覆盖它」而被吞掉。
  const normalizedPicks = normalizePicks(picks);
  const normalizedScenePicks = normalizeScenePicks(scenePicks);

  // 2. 绑定 + observer 身份 -------------------------------------------------
  // 信封先于索引校验：绑定不成立时不该暴露索引形状。
  const normalizedEnvelope = assertContextEnvelope(state, envelope);
  if (!isNonEmptyString(observerId)) {
    throw new ContractError('context_tool_invalid', 'observer');
  }
  if (observerId !== normalizedEnvelope.actorId) {
    throw new ContractError('binding_invalid', 'actorId');
  }
  if (normalizedEnvelope.surface !== surface) fail('surface');

  // 3. 索引与候选查找（createContextIndex 的 context_tool_invalid 原样传播） ----
  const entries = createContextIndex(index);
  const entryById = new Map(entries.map((entry) => [entry.id, entry]));

  // 3a. 合流：**先 Push 后 Pull，Pull 命中已存在就 continue**。
  //
  // 「场景优先」就是那个 `continue`——不是把两个数组拼起来让装配器碰运气，
  // 也不是先装配 Pull 再追加 Push。场景先占位，Pull 同 id 不覆盖：
  // 同一条目既被场景推、又被模型选 L3 时，最终**只有** L2 / source:'push' / reason:'scene' 一个块。
  //
  // 注意 Pull 的**合法性**不受影响：非法槽、重复项、未知字段在步骤 1 已经全部抛掉了，
  // 这里的 `continue` 只影响「同一 id 由谁代表」，不会把一个坏请求变成合法请求。
  const mergedById = new Map();
  for (const pick of normalizedScenePicks) {
    mergedById.set(pick.candidateId, {
      pick: { candidateId: pick.candidateId, slot: SCENE_SLOT, reason: SCENE_REASON },
      source: 'push'
    });
  }
  for (const pick of normalizedPicks) {
    if (mergedById.has(pick.candidateId)) continue;
    mergedById.set(pick.candidateId, { pick, source: 'pull' });
  }

  const effective = [];
  for (const [candidateId, merged] of mergedById) {
    const entry = entryById.get(candidateId);
    if (entry === undefined) fail('candidate');
    // 3b. Push 通道的额外约束：场景只能推**场景条目**（`kind:'place'` 且带 `placeId`）。
    //     A-2 已经保证了这一点，这里再挡一层是因为 `scenePicks` 是宿主构造的入参，
    //     宿主构造出错时必须在这里立刻炸，而不是让它以「普通 L2 块」的身份混进 prompt。
    if (merged.source === 'push' && (entry.kind !== 'place' || entry.placeId === undefined)) {
      fail('sceneCandidate');
    }
    effective.push({ ...merged, entry });
  }

  // 3c. 场景适用性：**来源无关**。任何带 `placeId` 的条目——包括 Pull 选中的——
  //     在建候选/决定/块之前都要复核「它现在还适用吗」。
  //
  //     不能只挡 Push 让 Pull 绕过去：否则模型只要在 `picks` 里点一下那条私密场景，
  //     就能把「玩家已经离开的房间」「黑暗里看不见的描写」重新读回 prompt。
  //
  //     惰性：**没有任何带 `placeId` 的选中条目时完全不调用 `ctxState`**。这样纯 Pull
  //     的最小 state 夹具（只有 `world.id` + `run.*`，没有 places/player）行为不变。
  const sceneIds = new Set(effective.filter((item) => item.entry.placeId !== undefined)
    .map((item) => item.entry.id));
  let applicability = null;
  if (sceneIds.size > 0) {
    const placeState = ctxState({ state, envelope, observerId, kind: 'place' });
    applicability = {
      view: placeState.view,
      placeId: placeState.id ?? null
    };
  }

  // 4. 逐 pick 出决定，按 precision 选正文 ----------------------------------
  const beliefs = disclosureEvidenceOf(state, observerId).beliefs;
  const candidates = [];
  const decisions = [];
  const accepted = [];
  const rejected = [];
  const slotLists = { L2: [], L3: [], L4: [], L5: [] };

  for (const { pick, entry, source } of effective) {
    // 4a. 适用性拒绝。这是 **proposal 适用性**，不是披露决定——所以不进
    //     `candidates`/`decisions`（不进 `plan.audit.denied`），只进 `rejected`。
    //     `rejected.reason` 用的是这条通道自己的词，不扩披露枚举。
    if (entry.placeId !== undefined) {
      if (applicability === null || applicability.view === null) {
        rejected.push({ candidateId: entry.id, reason: 'scene_unavailable' });
        continue;
      }
      if (entry.placeId !== applicability.placeId) {
        rejected.push({ candidateId: entry.id, reason: 'scene_not_current' });
        continue;
      }
      if (applicability.view.lit !== true) {
        rejected.push({ candidateId: entry.id, reason: 'scene_not_visible' });
        continue;
      }
    }

    const decision = decideDisclosure(decisionInputOf(entry), {
      observerId, ratingLimit, beliefs, permissions: granted
    });
    candidates.push(candidateOf(entry, decision.allowed, source));
    decisions.push(decision);

    if (!decision.allowed) {
      rejected.push({ candidateId: entry.id, reason: decision.reason });
      continue;
    }

    let text;
    if (decision.precision === 'full') {
      text = entry.text;
    } else {
      // `partial`：只有投影可用；缺失就拒绝，**绝不**回退 `entry.text`。
      if (entry.partialText === undefined) {
        rejected.push({ candidateId: entry.id, reason: 'projection_missing' });
        continue;
      }
      text = entry.partialText;
    }

    const block = {
      id: `blk:${entry.id}`,
      slot: pick.slot,
      candidateId: entry.id,
      role: SLOT_ROLE[pick.slot],
      text,
      tokens: entry.tokens,
      cacheClass: SLOT_CACHE_CLASS[pick.slot],
      provenance: [entry.id]
    };
    slotLists[pick.slot].push(block);
    accepted.push({
      candidateId: entry.id,
      blockId: block.id,
      slot: pick.slot,
      precision: decision.precision,
      reason: pick.reason
    });
  }

  // 5. 交给 9D-1 -------------------------------------------------------------
  // 9D-2b 的规范化信封没有 `branchId`；9D-1 要求它，且不参与 9D-1 的比较，
  // 所以按 state 侧身份补上：仅 `undefined` 回退 'main'，显式 `null` 保持非法（与引擎一致）。
  const branchId = state.run.branchId === undefined ? 'main' : state.run.branchId;
  const plan = assembleContextPlan({
    surface,
    envelope: { ...normalizedEnvelope, branchId },
    template,
    candidates,
    decisions,
    slots: slotLists,
    budget
  });

  // 6. 预算丢弃 → rejected(budget)，并从 accepted 里剔除（从 9D-1 的审计反查，不自己重算）
  //
  // `accepted` 的语义是“**最终真的进了 plan 的块**”，所以被预算丢弃的块不能留在里面，
  // 否则同一个候选会同时出现在 accepted 与 rejected 里（双计）。用 `plan.blocks` 的 id
  // 过滤（占位块 id 是 `slot:*:empty`，不在 accepted 里，天然不参与）。
  const keptBlockIds = new Set(plan.blocks.map((block) => block.id));
  for (const drop of plan.audit.dropped) {
    const acceptedItem = accepted.find((item) => item.blockId === drop.blockId);
    if (acceptedItem === undefined) continue;
    rejected.push({ candidateId: acceptedItem.candidateId, reason: 'budget' });
  }
  const keptAccepted = accepted.filter((item) => keptBlockIds.has(item.blockId));

  // 7. trace ----------------------------------------------------------------
  //
  // `argsHash` 的兼容规则（任务卡要点 8 / Codex §4.6）：
  // - **省略或显式空 `scenePicks`** → hash 材料与改动前**逐字相同**，既有回放不受影响；
  // - **非空 `scenePicks`** → 追加 `scenePicks` 与合流来源，不出现「入参不同但 hash 一样」。
  //
  // 实现上用对象展开而不是改原字段：旧路径下 `hashMaterial` 与旧代码构造的对象完全同形，
  // 新路径下多两个键。`contentHashOf` 按 key 升序序列化（`authoring.mjs:89-90`），
  // 所以新增键不会扰动旧材料里的任何一项。
  const hashMaterial = {
    tool: 'propose',
    surface,
    picks: normalizedPicks.map((pick) => ({
      candidateId: pick.candidateId, slot: pick.slot, reason: pick.reason
    })),
    budget: {
      maxPromptTokens: budget.maxPromptTokens,
      maxBlocks: budget.maxBlocks === undefined ? null : budget.maxBlocks,
      overflow: budget.overflow === undefined ? 'drop_lowest' : budget.overflow
    },
    observerId,
    ratingLimit,
    permissions: [...granted].sort()
  };
  if (normalizedScenePicks.length > 0) {
    hashMaterial.scenePicks = normalizedScenePicks.map((pick) => ({
      candidateId: pick.candidateId, slot: pick.slot
    }));
    // 合流来源也进 hash：同一份 `picks` 配不同 `scenePicks` 会改变「谁代表这个 id」，
    // 那是**影响最终块**的差异，不能不进 hash。
    hashMaterial.merged = [...mergedById.entries()].map(([candidateId, merged]) => ({
      candidateId, source: merged.source, slot: merged.pick.slot, reason: merged.pick.reason
    }));
  }

  const trace = {
    tool: 'propose',
    argsHash: contentHashOf(hashMaterial),
    // `resultCount` = 真正注入的块数（与 `plan.audit.injected.length` 一致）。
    resultCount: keptAccepted.length,
    // 拒绝原因包含 `projection_missing`、`budget` 与三条场景适用性原因，
    // `denied` 这个名字不准确，因此 propose 用 `rejectedCount`
    // （search/read 的 `deniedCount` 不变）。
    rejectedCount: rejected.length,
    envelope: { ...normalizedEnvelope }
  };

  return { plan, accepted: keptAccepted, rejected, trace };
}

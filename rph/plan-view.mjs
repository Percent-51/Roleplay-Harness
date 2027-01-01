/**
 * K-03：O/K 共用的**安全知识投影**（纯函数部分）。
 *
 * ## 这个模块做什么
 *
 * 给定可信装配边界在同一时刻交来的 `plan` / `accepted` 深快照，以及调用方封存的
 * 一份 `privateBinding`（含完整摘要），它做**三件事**：
 *
 * 1. 验输入是不是当前约定的形状（顶层、envelope、template、块、accepted、占位、空槽）；
 * 2. 用所给材料**重算** `bundleDigest` 并比对，证明这份 plan/accepted/binding 是
 *    **同一批**被封存过的材料，而不是后来拼出来的；
 * 3. 按 `plan.blocks` 的真实顺序投影出**模型可见的最小字段**：
 *    `{ sourceRef, slot, role, text, precision }`。
 *
 * ## 它**不**做什么（这条界线比功能更重要）
 *
 * - 它**不是**新的披露裁决器。披露是 `decideDisclosure` 的事，预算裁剪是
 *   `assembleContextPlan` 的事——这里**不重跑**、不重新判断可见性、不重建 trace。
 * - 它**不**计算那四份资源戳（`indexDigest` / `navigationDigest` / `policyDigest` /
 *   `assemblyDigest`）。它只验形状，并验证它们随该次 bundle 一起被绑定。
 *   「这些资源现在还是不是当前的」属于 O-11 / K 会话的 freshness 边界。
 * - 它**不**创建 proof store、不做一次性消费、不扣额度、不带过期。
 *   纯函数，确定性重放不消耗任何状态。
 * - 它**不**产生 `viewId`。`viewId` 是调用者预分配的**无语义**别名，原样透传。
 *   本模块不从秘密材料或它们的 hash 派生任何公开 ID。
 *
 * ## 与 O-11 的关系
 *
 * 这是 O-11 的**共用投影**，提前交付。O-11 在同一文件增补私有证明存储、当前资源复核、
 * 最终动作请求/响应对拍、一次性消费——**不另建第二套 formatter**。
 * 本卡**不是** O-11 完成，也不能据此宣称「模型实际收到了安全上下文」。
 *
 * 依据：`docs/codex-review-o03-and-tasks-k02-k03-20261102.md` §3.2–§3.9。
 * 规格：`docs/codex-spec-orchestration-steps-20261101.md:514`（O-11）。
 */

import { ContractError } from '../src/validate.mjs';
import { contentHashOf } from '../src/authoring.mjs';
import { CONTEXT_SLOTS, CONTEXT_SURFACES } from '../src/context-plan.mjs';

/** 摘要材料的协议版本。改投影语义必须改它，别让旧摘要继续被当成「同一份东西」。 */
export const KNOWLEDGE_VIEW_BINDING_SCHEMA_VERSION = 'knowledge-view-binding-1';

/** 顶层入参：**恰有**这三个键，三个都必填。 */
const INPUT_KEYS = Object.freeze(['plan', 'accepted', 'privateBinding']);

/** `plan` 顶层：**恰有**这九个键。没有 `planHash`/`phase`/`proposalId`。 */
const PLAN_KEYS = Object.freeze([
  'surface', 'envelope', 'template', 'blocks', 'emptySlots',
  'prefix', 'totalTokens', 'audit', 'degraded'
]);

/** `plan.envelope`：七项必填 + 可选 `profileId`。**没有 `surface`**。 */
const ENVELOPE_KEYS = Object.freeze([
  'runId', 'branchId', 'epoch', 'stateVersion', 'turn', 'actorId', 'worldId'
]);

/** `plan.template`：恰有 `id` / `hash`。 */
const TEMPLATE_KEYS = Object.freeze(['id', 'hash']);

/** 真实块：恰有这八个键（`candidateId` / `provenance` 必填）。 */
const REAL_BLOCK_KEYS = Object.freeze([
  'id', 'slot', 'role', 'text', 'tokens', 'cacheClass', 'candidateId', 'provenance'
]);

/** 标准占位块：恰有这六个键，**没有** `candidateId` / `provenance` / 任何额外字段。 */
const PLACEHOLDER_KEYS = Object.freeze(['id', 'slot', 'role', 'text', 'tokens', 'cacheClass']);

/** `accepted` 每项：恰有这五个键。`reason` 非空，但**不公开**。 */
const ACCEPTED_KEYS = Object.freeze(['candidateId', 'blockId', 'slot', 'precision', 'reason']);

/** `privateBinding`：七个键全必填。 */
const PRIVATE_BINDING_KEYS = Object.freeze([
  'viewId', 'phase', 'receiverRole', 'roleBindingId', 'callSeq',
  'binding', 'resourceStamp', 'bundleDigest'
]);

/** `resourceStamp`：四个键全必填，都是规范摘要。 */
const RESOURCE_STAMP_KEYS = Object.freeze([
  'indexDigest', 'navigationDigest', 'policyDigest', 'assemblyDigest'
]);

/**
 * 槽位 → 真实块的 `role` / `cacheClass`（当前 proposal 的固定表）。
 *
 * 只有 L2–L5 能承载真实块：L0（system）与 L1（setting）是宿主/模板的静态前缀，
 * 模型既不能提案也不能在 accepted 里消费它们。所以「没有 accepted 的静态真实 L0/L1 块」
 * 在这里直接是**结构错误**，不是「跳过」。
 */
const REAL_SLOT_ROLE = Object.freeze({
  L2: 'setting', L3: 'history', L4: 'state', L5: 'input'
});
const REAL_SLOT_CACHE_CLASS = Object.freeze({
  L2: 'scene', L3: 'dynamic', L4: 'dynamic', L5: 'never'
});

/** 槽位 → 标准占位块的 `role` / `cacheClass`（与 `src/context-plan.mjs` 的表逐字一致）。 */
const EMPTY_SLOT_ROLE = Object.freeze({
  L0: 'system', L1: 'setting', L2: 'setting', L3: 'history', L4: 'state', L5: 'input'
});
const EMPTY_SLOT_CACHE_CLASS = Object.freeze({
  L0: 'stable', L1: 'stable', L2: 'scene', L3: 'dynamic', L4: 'dynamic', L5: 'never'
});

/** 标准占位块的正文标记。注意：**真实**块也可以恰好是这个字符串，那时它不豁免。 */
const EMPTY_SLOT_MARKER = '[slot:empty]';

/** 规范摘要：`sha256:` + 64 位小写十六进制。 */
const CONTENT_HASH_PATTERN = /^sha256:[a-f0-9]{64}$/;

/** `stateVersion` 与 engine 同口径：正安全整数，或规范十进制字符串（无前导零）。 */
const STATE_VERSION_STRING_PATTERN = /^[1-9][0-9]*$/;

/** 允许的精度。**只有**这两个；没有 `full` 的默认值。 */
const PRECISION_SET = new Set(['full', 'partial']);

const SLOT_SET = new Set(CONTEXT_SLOTS);
const SURFACE_SET = new Set(CONTEXT_SURFACES);

// ---------------------------------------------------------------------------
// 基础小工具
// ---------------------------------------------------------------------------

/**
 * 本模块的**唯一**错误出口。
 *
 * 所有合同失败（形状、摘要、binding、占位、匹配、precision）都归到这一个 code。
 * `detail` 只描述**结构类别**，不回显 canonical ID、正文、hash 或 getter 的异常文本——
 * 否则一条错误消息就能当成「这个隐藏条目存不存在」的探测口。
 */
function fail(detail) {
  throw new ContractError('rph_plan_view_invalid', detail);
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

function isPositiveSafeInteger(value) {
  return Number.isSafeInteger(value) && value >= 1;
}

/**
 * 深数据检查：只接受**有限、可 canonical JSON 表达**的普通数据。
 *
 * ## 为什么不直接交给 `contentHashOf`
 *
 * `contentHashOf` 已经会拒绝 `NaN`/`Infinity`/函数/symbol/非枚举/循环，但它在遍历时用
 * `value[key]` 取值——**那会执行 getter**。一个「读取时才决定返回什么」的属性可以在
 * 「验形状」与「算摘要」两次读取之间给出不同内容，那样校验的就不是同一份数据了。
 *
 * 所以这里先用**属性描述符**走一遍：任何 `get`/`set` 一律拒，且**不读值**。
 * 走完之后数据就是一张静态表，后面随便读。
 *
 * @param {unknown} value
 * @param {Set<object>} stack 当前递归路径上的对象（用于检测循环）
 */
function assertJsonData(value, stack = new Set()) {
  if (value === null) return;
  const type = typeof value;
  if (type === 'boolean' || type === 'string') return;
  if (type === 'number') {
    // `NaN` / `±Infinity` 不是 JSON 值；`JSON.stringify` 会把它们悄悄变成 `null`。
    if (!Number.isFinite(value)) fail('data');
    return;
  }
  // undefined / function / symbol / bigint 都不是 JSON 值。
  if (type !== 'object') fail('data');
  if (stack.has(value)) fail('data');

  stack.add(value);
  try {
    if (Array.isArray(value)) {
      const ownKeys = Reflect.ownKeys(value);
      let indexCount = 0;
      for (const key of ownKeys) {
        if (typeof key === 'symbol') fail('data');
        if (key === 'length') continue;
        if (!/^(?:0|[1-9][0-9]*)$/.test(key)) fail('data');
        const descriptor = Object.getOwnPropertyDescriptor(value, key);
        if (descriptor === undefined || descriptor.enumerable !== true) fail('data');
        // 数组元素也必须是数据属性：`[,]` 是空位，`get 0()` 是访问器——两种都不算 JSON。
        if (!Object.hasOwn(descriptor, 'value')) fail('data');
        indexCount += 1;
      }
      if (indexCount !== value.length) fail('data');
      for (let i = 0; i < value.length; i += 1) assertJsonData(value[i], stack);
      return;
    }

    if (!isPlainObject(value)) fail('data');
    if (Object.getOwnPropertySymbols(value).length > 0) fail('data');
    const keys = Object.keys(value);
    // 非枚举自有属性不进 JSON：会让「校验通过的内容」与「被摘要的内容」不是同一份。
    if (Reflect.ownKeys(value).length !== keys.length) fail('data');
    for (const key of keys) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (descriptor === undefined || descriptor.enumerable !== true) fail('data');
      if (!Object.hasOwn(descriptor, 'value')) fail('data');
    }
    for (const key of keys) assertJsonData(value[key], stack);
  } finally {
    stack.delete(value);
  }
}

/** 键集合必须**恰好**是 `expected`（顺序无关，成员完全一致）。 */
function assertExactKeys(value, expected, detail) {
  if (!isPlainObject(value)) fail(detail);
  const actual = Object.keys(value).sort();
  const want = [...expected].sort();
  if (actual.length !== want.length) fail(detail);
  for (let i = 0; i < want.length; i += 1) {
    if (actual[i] !== want[i]) fail(detail);
  }
}

/** 规范摘要字符串。 */
function assertHash(value, detail) {
  if (typeof value !== 'string' || !CONTENT_HASH_PATTERN.test(value)) fail(detail);
  return value;
}

/** 包装 `contentHashOf`：它的合同错误一律转成本模块的固定错误，不泄漏内部 detail。 */
function digestOf(material) {
  let digest;
  try {
    digest = contentHashOf(material);
  } catch {
    // `contentHashOf` 只因「不是可表达的 JSON」而抛。那是输入错误，不是内部故障。
    fail('data');
  }
  return digest;
}

// ---------------------------------------------------------------------------
// plan 的形状
// ---------------------------------------------------------------------------

/**
 * 验 `plan.envelope`：七项必填 + 可选 `profileId`，**没有 `surface`**。
 *
 * `stateVersion` 保留**原类型**（数字还是字符串）。这一点不是洁癖：`4` 与 `'4'`
 * 在引擎里都能表示版本，但把它们强转成同一个字符串再比，会让「本来不同的两份信封」
 * 看起来一致。
 */
function assertEnvelopeOf(envelope) {
  assertExactKeys(envelope, [
    ...ENVELOPE_KEYS, ...(Object.hasOwn(envelope, 'profileId') ? ['profileId'] : [])
  ], 'envelope');
  for (const key of ['runId', 'branchId', 'actorId', 'worldId']) {
    if (!isNonEmptyString(envelope[key])) fail('envelope');
  }
  if (!isPositiveSafeInteger(envelope.epoch)) fail('envelope');
  if (!isNonNegativeSafeInteger(envelope.turn)) fail('envelope');
  const { stateVersion } = envelope;
  const versionOk = isPositiveSafeInteger(stateVersion)
    || (typeof stateVersion === 'string' && STATE_VERSION_STRING_PATTERN.test(stateVersion));
  if (!versionOk) fail('envelope');
  if (Object.hasOwn(envelope, 'profileId') && !isNonEmptyString(envelope.profileId)) {
    fail('envelope');
  }
}

/** 验 `plan.template`：`{ id, hash }`，hash 是规范摘要。 */
function assertTemplateOf(template) {
  assertExactKeys(template, TEMPLATE_KEYS, 'template');
  if (!isNonEmptyString(template.id)) fail('template');
  assertHash(template.hash, 'template');
}

/**
 * 把 `plan.blocks` 分成「标准占位」与「真实块」，并逐块验形状。
 *
 * ## 判据是**六个字段精确匹配**，不是「看着像占位」
 *
 * 规格 §3.6 把这条写得很死：只有同时满足
 *
 * - 六个自有字段 `id`/`slot`/`role`/`text`/`tokens`/`cacheClass` 精确匹配那张表；
 * - **没有** `candidateId` / `provenance` / 任何额外字段；
 * - 该槽在 `plan.emptySlots` 里；同槽恰有这一个占位、没有真实块
 *
 * 才允许忽略。仅仅 `tokens === 0`、正文是那个标记、`id` 以 `empty` 结尾，
 * **都不能**当豁免——那会让一个真实零 token 块、或者正文恰好写成 `[slot:empty]`
 * 的候选被静默丢掉。它们必须走 accepted、正常投影。
 *
 * @returns {{placeholders: object[], real: object[]}}
 */
function classifyBlocks(blocks) {
  if (!Array.isArray(blocks)) fail('blocks');
  const placeholders = [];
  const real = [];

  for (const block of blocks) {
    if (!isPlainObject(block)) fail('blocks');
    const hasCandidate = Object.hasOwn(block, 'candidateId');
    const hasProvenance = Object.hasOwn(block, 'provenance');

    // 占位与真实块的字段集**互斥**，所以先看这两个标记位判断它自报是哪一类。
    if (!hasCandidate && !hasProvenance) {
      // 自报「占位」。那就必须是**完全**标准的占位。
      assertExactKeys(block, PLACEHOLDER_KEYS, 'placeholder');
      const { slot } = block;
      if (!SLOT_SET.has(slot)) fail('placeholder');
      if (block.id !== `slot:${slot}:empty`) fail('placeholder');
      if (block.role !== EMPTY_SLOT_ROLE[slot]) fail('placeholder');
      if (block.text !== EMPTY_SLOT_MARKER) fail('placeholder');
      if (block.tokens !== 0) fail('placeholder');
      if (block.cacheClass !== EMPTY_SLOT_CACHE_CLASS[slot]) fail('placeholder');
      placeholders.push(block);
      continue;
    }

    // 自报「真实块」。两项**都**必须有——只要一项就是四不像。
    if (!hasCandidate || !hasProvenance) fail('blocks');
    assertExactKeys(block, REAL_BLOCK_KEYS, 'blocks');
    const { slot } = block;
    if (!SLOT_SET.has(slot)) fail('blocks');
    // 真实块只能落在 L2–L5：L0/L1 是静态前缀，模型不能提案也不能消费。
    if (!Object.hasOwn(REAL_SLOT_ROLE, slot)) fail('blocks');
    if (!isNonEmptyString(block.id)) fail('blocks');
    if (!isNonEmptyString(block.candidateId)) fail('blocks');
    if (block.role !== REAL_SLOT_ROLE[slot]) fail('blocks');
    if (block.cacheClass !== REAL_SLOT_CACHE_CLASS[slot]) fail('blocks');
    if (!isNonEmptyString(block.text)) fail('blocks');
    if (!isNonNegativeSafeInteger(block.tokens)) fail('blocks');
    if (!Array.isArray(block.provenance) || block.provenance.length === 0) fail('blocks');
    for (const item of block.provenance) {
      if (!isNonEmptyString(item)) fail('blocks');
    }
    real.push(block);
  }

  return { placeholders, real };
}

/**
 * 验 `plan.emptySlots` 与占位的**双向**一致性，并确认每个 L0–L5 槽都有着落。
 *
 * 「双向」的意思是两条都要成立：
 *
 * - `emptySlots` 里每一项都对应一个真实存在的标准占位；
 * - 每一个标准占位所在的槽都在 `emptySlots` 里。
 *
 * 只查一个方向会留下一个空档：把 `emptySlots` 少写一项，占位就变成「无法解释的块」；
 * 把 `emptySlots` 多写一项，就凭空声明了一个「我知道它是空的」的槽。
 */
function assertEmptySlotsOf(emptySlots, placeholders, realBySlot) {
  if (!Array.isArray(emptySlots)) fail('emptySlots');
  const declared = new Set();
  for (const slot of emptySlots) {
    if (!SLOT_SET.has(slot)) fail('emptySlots');
    if (declared.has(slot)) fail('emptySlots');
    declared.add(slot);
  }

  const placeholderSlots = new Set(placeholders.map((block) => block.slot));
  // 每个槽至多一个占位。
  if (placeholderSlots.size !== placeholders.length) fail('placeholder');

  // 方向一：声明的空槽必须有占位。
  for (const slot of declared) {
    if (!placeholderSlots.has(slot)) fail('emptySlots');
  }
  // 方向二：占位所在的槽必须被声明。
  //
  // 报 `placeholder` 而不是 `emptySlots`：这里的问题是"有一个占位块无法解释"
  // ——块在 plan.blocks 里，却没有任何 `emptySlots` 为它背书。两个方向报不同的
  // detail，是为了让失败信息说清"是哪一侧多/少了"，而不是一律"声明有问题"。
  for (const slot of placeholderSlots) {
    if (!declared.has(slot)) fail('placeholder');
  }

  // 每个 L0–L5 槽要么有真实块，要么有它自己的标准占位；不能无解释地消失。
  for (const slot of CONTEXT_SLOTS) {
    const hasReal = (realBySlot.get(slot)?.length ?? 0) > 0;
    const hasPlaceholder = placeholderSlots.has(slot);
    if (hasReal && hasPlaceholder) fail('placeholder');
    if (!hasReal && !hasPlaceholder) fail('emptySlots');
  }
}

/** 验 `plan` 的整体形状。返回按槽分组后的真实块，供匹配阶段用。 */
function assertPlanOf(plan) {
  assertExactKeys(plan, PLAN_KEYS, 'plan');

  if (!SURFACE_SET.has(plan.surface)) fail('surface');
  assertEnvelopeOf(plan.envelope);
  assertTemplateOf(plan.template);

  if (!isNonNegativeSafeInteger(plan.totalTokens)) fail('plan');
  if (typeof plan.degraded !== 'boolean') fail('plan');
  // `prefix` / `audit` 是私有 JSON：**完整**进摘要，但这里不重新解释它们的内部裁决。
  if (!isPlainObject(plan.prefix)) fail('plan');
  if (!isPlainObject(plan.audit)) fail('plan');

  const { placeholders, real } = classifyBlocks(plan.blocks);

  const realBySlot = new Map();
  for (const slot of CONTEXT_SLOTS) realBySlot.set(slot, []);
  for (const block of real) realBySlot.get(block.slot).push(block);

  assertEmptySlotsOf(plan.emptySlots, placeholders, realBySlot);

  // 重复的块 id / 重复的真实 candidateId：两条都要查。
  //
  // 只查 id 不够——两个块可以带同一个 candidateId 却有不同的 id（那会让同一个候选
  // 在同一份计划里出现两次）；只查 candidateId 也不够——同一个 id 出现在两个槽里
  // 会让 sourceRef 的编号失去意义。所以两条独立查。
  const blockIds = new Set();
  const candidateIds = new Set();
  for (const block of real) {
    if (blockIds.has(block.id)) fail('duplicate');
    blockIds.add(block.id);
    if (candidateIds.has(block.candidateId)) fail('duplicate');
    candidateIds.add(block.candidateId);
  }

  return real;
}

// ---------------------------------------------------------------------------
// accepted 的形状
// ---------------------------------------------------------------------------

/** 验 `accepted` 数组。返回原数组（顺序不动，摘要要用原快照）。 */
function assertAcceptedOf(accepted) {
  if (!Array.isArray(accepted)) fail('accepted');
  for (const item of accepted) {
    assertExactKeys(item, ACCEPTED_KEYS, 'accepted');
    if (!isNonEmptyString(item.candidateId)) fail('accepted');
    if (!isNonEmptyString(item.blockId)) fail('accepted');
    if (!SLOT_SET.has(item.slot)) fail('accepted');
    if (!PRECISION_SET.has(item.precision)) fail('precision');
    if (!isNonEmptyString(item.reason)) fail('accepted');
  }
  return accepted;
}

// ---------------------------------------------------------------------------
// privateBinding
// ---------------------------------------------------------------------------

/** 验 `binding` 是否**逐项严格等于** `{surface: plan.surface, ...plan.envelope}`。 */
function assertBindingOf(binding, plan) {
  if (!isPlainObject(binding)) fail('binding');
  const expectedKeys = ['surface', ...Object.keys(plan.envelope)];
  assertExactKeys(binding, expectedKeys, 'binding');

  if (binding.surface !== plan.surface) fail('binding');
  for (const key of Object.keys(plan.envelope)) {
    // 严格相等：数字版本与字符串版**不**互相转换。
    if (binding[key] !== plan.envelope[key]) fail('binding');
  }
  // `profileId` 的**有无**也必须相同——`assertExactKeys` 已经保证键集合一致，
  // 所以这里不需要再单独判一次；留这条注释是为了说明它为什么没漏。
}

/** 验 `resourceStamp`：四个键全必填，都是规范摘要。 */
function assertResourceStampOf(resourceStamp) {
  assertExactKeys(resourceStamp, RESOURCE_STAMP_KEYS, 'resourceStamp');
  for (const key of RESOURCE_STAMP_KEYS) assertHash(resourceStamp[key], 'resourceStamp');
}

/** 验 `privateBinding` 的整体形状，并把它与 `plan` 的绑定关系核死。 */
function assertPrivateBindingOf(privateBinding, plan) {
  assertExactKeys(privateBinding, PRIVATE_BINDING_KEYS, 'privateBinding');

  // `viewId`：调用者预分配的**无语义**别名。1–128 个 UTF-16 code unit。
  // 本模块不产生它、不解析它、不从任何秘密材料的 hash 派生它。
  if (!isNonEmptyString(privateBinding.viewId) || privateBinding.viewId.length > 128) {
    fail('viewId');
  }
  if (!isNonEmptyString(privateBinding.phase)) fail('phase');
  if (!isNonEmptyString(privateBinding.receiverRole)) fail('receiverRole');
  if (!isNonEmptyString(privateBinding.roleBindingId)) fail('roleBindingId');
  if (!isPositiveSafeInteger(privateBinding.callSeq)) fail('callSeq');

  assertBindingOf(privateBinding.binding, plan);
  assertResourceStampOf(privateBinding.resourceStamp);
  assertHash(privateBinding.bundleDigest, 'bundleDigest');
}

// ---------------------------------------------------------------------------
// 匹配
// ---------------------------------------------------------------------------

/**
 * 把「真实块」与「accepted」一一配上。
 *
 * ## 三条硬规矩
 *
 * 1. **不能靠同序**。真实 proposal 里预算裁剪与跨槽装配会让两个数组的顺序不同，
 *    所以这里只按内容匹配，绝不按下标配。
 * 2. **不用拼出来的 tuple key**。`candidateId|blockId|slot` 这种拼接在 id 里含
 *    分隔符时会碰撞（V12 就是拿这个打）。这里用 `Map<candidateId, accepted[]>` +
 *    逐项严格比较，天然没有碰撞面。
 * 3. **找到一项就停是错的**。必须「恰好一项」：找到 0 项是悬空块，找到 2 项是重复消费。
 *    用 `.find()` 会静默忽略第二项。
 *
 * @returns {Map<object, object>} 真实块对象 → 对应的 accepted 项
 */
function matchBlocks(real, accepted) {
  const acceptedByCandidate = new Map();
  accepted.forEach((item, index) => {
    const list = acceptedByCandidate.get(item.candidateId);
    if (list === undefined) acceptedByCandidate.set(item.candidateId, [index]);
    else list.push(index);
  });

  /** 哪些 accepted 已经被某一块消费掉了。 */
  const consumed = new Array(accepted.length).fill(false);
  const pairs = new Map();

  for (const block of real) {
    const candidates = acceptedByCandidate.get(block.candidateId) ?? [];
    const hits = candidates.filter((index) => {
      const item = accepted[index];
      return item.blockId === block.id && item.slot === block.slot;
    });

    // 0 项 =「这个块没有对应的 accepted」或「三项里至少一项不等」；2 以上 = 重复消费。
    // 两种都不允许：前者会让一个未获准的块被投影出去，后者会让同一份材料被算两次。
    if (hits.length !== 1) fail('match');
    const index = hits[0];
    if (consumed[index]) fail('duplicate');
    consumed[index] = true;
    pairs.set(block, accepted[index]);
  }

  // 反向：每个 accepted 都必须被**恰好一次**消费。剩下没消费的是悬空项。
  for (let index = 0; index < accepted.length; index += 1) {
    if (!consumed[index]) fail('match');
  }

  return pairs;
}

// ---------------------------------------------------------------------------
// 唯一导出
// ---------------------------------------------------------------------------

/**
 * 构建模型可见的安全知识投影。
 *
 * @param {object} input
 * @param {object} input.plan          同一时刻的完整 `proposal.plan` 深快照
 * @param {object[]} input.accepted    同一时刻的完整 `proposal.accepted` 深快照
 * @param {object} input.privateBinding 调用方封存的私有绑定（含完整摘要）
 * @returns {{viewId: string, blocks: Array<{sourceRef: string, slot: string,
 *   role: string, text: string, precision: string}>}}
 *
 * ## 三键必填
 *
 * `accepted` **不会**被默认成 `[]`。缺一个键就是调用方没说清「这次的知识是什么」，
 * 那不该被解释成「这次没有知识」——否则一次装配失误会安静地变成一份空投影，
 * 模型看到「没有任何背景」，而实际上只是数据没传进来。
 *
 * ## 输出只有白名单五字段
 *
 * 内部字段一律不出现在返回值里：`candidateId`、`block.id`、`provenance`、`reason`、
 * `prefix.blockIds`、`audit`、`totalTokens`、完整 `planHash`、资源戳、`bundleDigest`、
 * `phase`、`roleBindingId`。这是**结构投影**保证，不是正文 DLP：作者写进
 * 已获准正文里的词，不在这里删。
 *
 * ## 纯函数
 *
 * 不修改也不冻结调用者的对象；返回的是全新的对象/数组/块对象，与输入不共享任何
 * 可变引用。确定性重放不消耗任何状态——没有过期、没有去重调用、没有额度扣减、
 * 没有一次性消费。
 */
export function buildKnowledgeModelView(input) {
  // 0. 顶层：恰有三个键，三个都必填。
  //
  //    `assertExactKeys` 只用 `Object.keys`/`Object.getPrototypeOf`，**不读值**，
  //    所以在这一步之前不会有任何 getter 被执行。
  assertExactKeys(input, INPUT_KEYS, 'input');

  // 1. 深数据检查。**必须在解构之前**：`const { plan, ... } = input` 会执行 getter，
  //    而一个「读取时才决定返回什么」的属性可以让「验形状」与「算摘要」看到两份不同的
  //    数据。这一步用属性描述符走完全树、任何 `get`/`set` 直接拒，且**不读值**；
  //    做完之后下面读到的每个值都是静态的。
  assertJsonData(input);

  const { plan, accepted, privateBinding } = input;

  // 2. plan 的形状（含占位与空槽的双向一致）。
  const real = assertPlanOf(plan);

  // 3. accepted 的形状。
  assertAcceptedOf(accepted);

  // 4. privateBinding 的形状，以及它与 plan 的绑定关系。
  assertPrivateBindingOf(privateBinding, plan);

  // 5. 重算完整摘要。
  //
  //    材料是**完整**的 plan 与**完整**的 accepted（原样、原顺序），加上 binding 的
  //    全部标量与四份资源戳。不含 `bundleDigest` 自身。这里不先剥掉内部字段再算——
  //    那样 prefix/audit 的改动就看不见了。
  //
  //    注意：这一步只证明「这份 plan/accepted/binding 是同一批被封存过的材料」。
  //    它**不是**签名，也不是权限凭证：一个能控制封存步骤的可信调用者当然可以用
  //    错误材料重算出一个自洽的摘要。本函数无法鉴别来源。
  const recomputed = digestOf({
    schemaVersion: KNOWLEDGE_VIEW_BINDING_SCHEMA_VERSION,
    viewId: privateBinding.viewId,
    phase: privateBinding.phase,
    receiverRole: privateBinding.receiverRole,
    roleBindingId: privateBinding.roleBindingId,
    callSeq: privateBinding.callSeq,
    binding: privateBinding.binding,
    resourceStamp: privateBinding.resourceStamp,
    plan,
    accepted
  });
  if (recomputed !== privateBinding.bundleDigest) fail('bundleDigest');

  // 6. 一一匹配。
  const pairs = matchBlocks(real, accepted);

  // 7. 投影。sourceRef 按 `plan.blocks` 里的**真实块顺序**从 `s.1` 连续编号；
  //    占位不占号。只在当前 viewId 内有意义。
  const blocks = [];
  const emitted = new Set();
  for (const block of plan.blocks) {
    if (!pairs.has(block)) continue; // 占位块：不占号、也不公开。
    const item = pairs.get(block);
    blocks.push({
      sourceRef: `s.${blocks.length + 1}`,
      slot: block.slot,
      role: block.role,
      text: block.text,
      // 精度**只**取同一次 accepted 的匹配项。不从知识类型猜 full，也不把已获准的
      // partial 换成全文——那两件事都会把一次正确的降级决定变成一次泄漏。
      precision: item.precision
    });
    emitted.add(block);
  }

  // 自检：每一个真实块都投影了。少一个就是刚才那段循环的 bug，不是输入的问题。
  if (emitted.size !== pairs.size) fail('blocks');

  return { viewId: privateBinding.viewId, blocks };
}

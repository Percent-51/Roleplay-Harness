/**
 * 9D-3b：上下文缓存视图（provider 无关，纯函数）。
 *
 * 根据一份**显式**的 provider cache profile，判断某个 `ContextPlan` 的稳定前缀
 * （L0–L2）是否值得交给 provider 缓存、断点在哪。
 *
 * 硬约束：
 * - 只做**描述**：不调用 provider、不测命中率、不承诺任何命中率/TTFT/成本数字；
 * - 命中率只作为 `observed: { hitRate: null, status: 'unknown' }` 占位，等宿主实测后写入；
 * - 不读环境变量、不写文件、不联网；不改变 `ContextPlan` 本身；
 * - 不做 RunTrace 聚合、幕级 `ContextPlan` 装配、命中率测量。
 *
 * 依赖只有 `./validate.mjs`（`ContractError`）与 `./authoring.mjs`（`contentHashOf`，
 * 仅用于 `profileHash`）。不 import 引擎/存档/Profile/PlayerView/`context-plan`。
 */

import { ContractError } from './validate.mjs';
import { contentHashOf } from './authoring.mjs';

/** 缓存模式：`none` 不用、`auto` 交给 provider 自动断点、`explicit` 宿主显式标点。 */
export const CACHE_MODES = Object.freeze(['none', 'auto', 'explicit']);

const MODE_SET = new Set(CACHE_MODES);
const PROFILE_KEYS = new Set(['provider', 'model', 'mode', 'minPrefixTokens', 'ttlSeconds', 'price']);
const PRICE_KEYS = new Set(['inputPerMillion', 'outputPerMillion']);

function fail(detail) {
  throw new ContractError('context_cache_invalid', detail);
}

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.length > 0;
}

function isNonNegativeFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

// --- profile ------------------------------------------------------------------

function normalizePrice(price) {
  if (price === undefined) return undefined;
  if (!isPlainObject(price)) fail('price');
  for (const key of Object.keys(price)) {
    if (!PRICE_KEYS.has(key)) fail('price');
  }
  const normalized = {};
  for (const key of PRICE_KEYS) {
    const value = price[key];
    if (value === undefined) continue;
    // 价格是“描述性数字”，允许小数（每百万 token 单价），但不允许负数/NaN/Infinity。
    if (!isNonNegativeFiniteNumber(value)) fail('price');
    normalized[key] = value;
  }
  return normalized;
}

/**
 * 校验并规范化一份 provider cache profile。
 *
 * 只描述配置，**不读取 provider 能力**：`mode:'auto'` 表示“交给 provider 自动断点”，
 * `'explicit'` 表示“宿主会在 `breakpoints` 处显式标记”。未知字段一律拒绝，避免
 * 把 provider 私有开关混进来（那会让视图看起来“支持”了其实没实现的选项）。
 */
export function createContextCacheProfile(input) {
  if (!isPlainObject(input)) fail('provider');
  for (const key of Object.keys(input)) {
    if (!PROFILE_KEYS.has(key)) fail(key);
  }

  const { provider, model, mode, minPrefixTokens = 0, ttlSeconds, price } = input;

  if (!isNonEmptyString(provider)) fail('provider');
  if (model !== undefined && !isNonEmptyString(model)) fail('model');
  if (!MODE_SET.has(mode)) fail('mode');
  if (!Number.isSafeInteger(minPrefixTokens) || minPrefixTokens < 0) fail('minPrefixTokens');
  if (ttlSeconds !== undefined && (!Number.isSafeInteger(ttlSeconds) || ttlSeconds < 1)) {
    fail('ttlSeconds');
  }
  const normalizedPrice = normalizePrice(price);

  const profile = { provider, mode, minPrefixTokens };
  if (model !== undefined) profile.model = model;
  if (ttlSeconds !== undefined) profile.ttlSeconds = ttlSeconds;
  if (normalizedPrice !== undefined) profile.price = normalizedPrice;
  profile.profileHash = contentHashOf({
    provider,
    model: model === undefined ? null : model,
    mode,
    minPrefixTokens,
    ttlSeconds: ttlSeconds === undefined ? null : ttlSeconds,
    price: normalizedPrice === undefined ? null : normalizedPrice
  });
  return profile;
}

// --- plan ---------------------------------------------------------------------

/** `cacheClass` 只认得这四类；未知值视为 plan 非法（视图不该猜）。 */
const CACHE_CLASSES = Object.freeze(['stable', 'scene', 'dynamic', 'never']);
const CACHE_CLASS_SET = new Set(CACHE_CLASSES);

/**
 * 占位块：9D-1 给**任一**空槽补的 `slot:Lx:empty`（六个槽都可能出现）。
 *
 * 它不是内容，只是保持插槽形状的填充。用 id 形状识别而不是 `tokens === 0`：
 * 真实块也可能因文本为空而算到 0 token，但占位块的 id 是 9D-1 固定的约定。
 */
const PLACEHOLDER_ID_PATTERN = /^slot:L[0-5]:empty$/;

function isPlaceholderId(blockId) {
  return PLACEHOLDER_ID_PATTERN.test(blockId);
}

/**
 * 从 `ContextPlan` 取全部块与 L0–L2 前缀。
 *
 * 形状校验覆盖**整份 plan 的每个块**，不只是会进输出的那些：
 * `cacheClass` 必须 ∈ `stable|scene|dynamic|never`。占位块、前缀外的 L3/L4/L5 块
 * 一样要校验——否则“因为不进入输出所以跳过校验”会让非法 plan 静默通过，
 * 而它的 `never`/`cacheable` 语义其实已经不可信了。
 *
 * 这里**不重算**前缀——前缀由 9D-1 负责，重算会掩盖它的问题。
 */
function readPrefix(plan) {
  if (!isPlainObject(plan)) fail('plan');
  if (!Array.isArray(plan.blocks)) fail('plan');
  if (!isPlainObject(plan.template)) fail('plan');
  if (!isPlainObject(plan.prefix)) fail('plan');
  if (!isNonEmptyString(plan.prefix.hash)) fail('plan');
  if (!Array.isArray(plan.prefix.blockIds)) fail('plan');

  const blockById = new Map();
  const cacheClassById = new Map();
  for (const block of plan.blocks) {
    if (!isPlainObject(block)) fail('plan');
    if (!isNonEmptyString(block.id)) fail('plan');
    if (!Number.isSafeInteger(block.tokens) || block.tokens < 0) fail('plan');
    if (!CACHE_CLASS_SET.has(block.cacheClass)) fail('plan');
    blockById.set(block.id, block);
    cacheClassById.set(block.id, block.cacheClass);
  }
  if (blockById.size !== plan.blocks.length) fail('plan');

  const prefixBlocks = [];
  // `prefix.blockIds` 必须唯一：重复 id 会让 tokens 求和重复计数、`cacheable` 出现
  // 重复条目，也会让 `afterBlockId` 指向有歧义的位置。
  const seenPrefixIds = new Set();
  for (const blockId of plan.prefix.blockIds) {
    if (!isNonEmptyString(blockId)) fail('plan');
    if (seenPrefixIds.has(blockId)) fail('plan');
    seenPrefixIds.add(blockId);
    const block = blockById.get(blockId);
    if (block === undefined) fail('plan');
    prefixBlocks.push(block);
  }
  return {
    hash: plan.prefix.hash,
    blockIds: [...plan.prefix.blockIds],
    blocks: [...plan.blocks],
    prefixBlocks,
    cacheClassById
  };
}

/**
 * 接受两种输入：原始 profile 参数，或 `createContextCacheProfile` 的产出。
 *
 * 产出带 `profileHash`，而原始参数不允许该键（未知字段一律拒绝），所以这里先把它
 * 摘掉再规范化；若输入自带 `profileHash`，必须与重算值一致（防止传入被篡改的 profile）。
 */
function normalizeProfileArgument(profile) {
  if (!isPlainObject(profile)) fail('provider');
  if (!Object.hasOwn(profile, 'profileHash')) return createContextCacheProfile(profile);

  const { profileHash, ...rest } = profile;
  const normalized = createContextCacheProfile(rest);
  if (!isNonEmptyString(profileHash) || profileHash !== normalized.profileHash) fail('profileHash');
  return normalized;
}

/**
 * 生成缓存视图。
 *
 * **真实内容 vs 占位**：9D-1 会给空槽补 `slot:Lx:empty` 占位块（六个槽都可能），
 * 因此 `blockIds.length > 0` 不等于“前缀有内容”。本模块先把前缀拆成
 * `realPrefixBlocks`（排除占位）与 `stableBlocks`（再筛 `cacheClass:'stable'`），
 * tokens 只在真实前缀块上求和——否则全空槽的 plan 会拿到 `eligible:true` 且占位块
 * 被当成可缓存内容，那是最糟的误导。
 *
 * `reason` 按优先级：`mode_none`（mode 为 none）→ `prefix_empty`（无真实前缀块）
 * → `no_stable_prefix`（无 stable 真实前缀块）→ `prefix_too_short`
 * （`stableTokens < minPrefixTokens`）→ `eligible`；
 * **`eligible` 当且仅当 `reason === 'eligible'`**。
 *
 * `breakpoints` 只在 `mode:'explicit'` 且 eligible 时给一个 `prefix_end`——它指向
 * **最后一个真实前缀块**（不含尾部占位块：标在占位后面没有缓存意义）。
 *
 * `cacheable` 只列**前缀内** stable 块；`never` 覆盖**整份 plan**：遍历 `plan.blocks`，
 * 跳过所有占位 id，其余非 stable 的真实块（含前缀外的 L2、以及 L3/L4/L5）按
 * `plan.blocks` 顺序进入 `never`。两个列表都可能为空，但语义不同——
 * `cacheable` 是“可以放心缓存的前缀”，`never` 是“绝不该缓存的内容”，后者必须覆盖
 * 整份 plan，否则前缀外的动态块就没有任何缓存归属。
 *
 * tokens 用 `BigInt` 求和：单块 tokens 是安全整数，但几十个块相加可能越过
 * `Number.MAX_SAFE_INTEGER`；那种 plan 本身不可信，直接 `('plan')` 而不是静默丢精度。
 */
export function contextCacheView(plan, profile) {
  const normalizedProfile = normalizeProfileArgument(profile);
  const { hash, blockIds, blocks, prefixBlocks, cacheClassById } = readPrefix(plan);

  // 拆成“真实块 / 真实 stable 块”，占位块只在 blockIds 里保留形状。
  const realPrefixBlocks = [];
  const stableBlocks = [];
  for (const block of prefixBlocks) {
    if (isPlaceholderId(block.id)) continue;
    realPrefixBlocks.push(block);
    if (cacheClassById.get(block.id) === 'stable') stableBlocks.push(block);
  }

  let tokenSum = 0n;
  for (const block of realPrefixBlocks) tokenSum += BigInt(block.tokens);
  if (tokenSum > BigInt(Number.MAX_SAFE_INTEGER)) fail('plan');
  const tokens = Number(tokenSum);

  let stableTokenSum = 0n;
  for (const block of stableBlocks) stableTokenSum += BigInt(block.tokens);
  if (stableTokenSum > BigInt(Number.MAX_SAFE_INTEGER)) fail('plan');
  const stableTokens = Number(stableTokenSum);

  const { mode, minPrefixTokens } = normalizedProfile;
  const minTokens = BigInt(minPrefixTokens);
  let reason;
  if (mode === 'none') reason = 'mode_none';
  else if (realPrefixBlocks.length === 0) reason = 'prefix_empty';
  else if (stableBlocks.length === 0) reason = 'no_stable_prefix';
  else if (stableTokenSum < minTokens) reason = 'prefix_too_short';
  else reason = 'eligible';
  const eligible = reason === 'eligible';

  // 断点落在**最后一个真实前缀块**上：尾部占位没有缓存意义。
  const breakpoints = mode === 'explicit' && eligible
    ? [{ afterBlockId: realPrefixBlocks[realPrefixBlocks.length - 1].id, reason: 'prefix_end' }]
    : [];

  const cacheable = [];
  for (const block of stableBlocks) {
    cacheable.push({ blockId: block.id, cacheClass: 'stable' });
  }

  // never 覆盖**整份 plan**（按 plan.blocks 顺序），只跳过占位 id：
  // 占位块不是内容，不该被“永不缓存”；前缀外的动态块则必须在这里有归属。
  const never = [];
  for (const block of blocks) {
    if (isPlaceholderId(block.id)) continue;
    const cacheClass = cacheClassById.get(block.id);
    if (cacheClass !== 'stable') never.push({ blockId: block.id, cacheClass });
  }

  const view = {
    provider: normalizedProfile.provider,
    mode,
    profileHash: normalizedProfile.profileHash,
    stablePrefix: { hash, blockIds, tokens, stableTokens, eligible, reason },
    breakpoints,
    cacheable,
    never,
    // 占位；本模块不测量、不估算命中率。
    observed: { hitRate: null, status: 'unknown' }
  };
  if (normalizedProfile.model !== undefined) view.model = normalizedProfile.model;
  return view;
}

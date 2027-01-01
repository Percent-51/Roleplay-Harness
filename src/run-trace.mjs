/**
 * 9D-3c：RunTrace 聚合（纯函数）。
 *
 * 把一次回合的上下文装配与工具调用聚合成一份**只读** RunTrace：
 * - 记录本回合用了哪些 `ctx.*` 工具、参数哈希、结果数、被拒数；
 * - 记录 `ContextPlan` 的注入/拒绝/预算和前缀哈希；
 * - 可选带上 9D-3b 的 cache view 与模型描述；
 * - 明确区分 `measured`（真实观测到的计数）与 `unknown`（未测量的命中率/TTFT/成本）；
 * - **不落盘、不联网、不测时间、不写权威状态**；不做命中率/TTFT/成本测量、幕级装配。
 *
 * 依赖只有 `./validate.mjs`（`ContractError`）与 `./authoring.mjs`（`contentHashOf`）。
 * 不 import 引擎/存档/Profile/PlayerView/`context-*`。
 */

import { ContractError } from './validate.mjs';
import { contentHashOf } from './authoring.mjs';

/** 本 trace 的 schema 版本。 */
export const RUN_TRACE_SCHEMA_VERSION = 'run-trace-0.1';

const SURFACES = new Set(['planner', 'narrator', 'npc', 'ui', 'authoring']);
const ENVELOPE_KEYS = new Set([
  'surface', 'runId', 'turn', 'actorId', 'stateVersion', 'epoch', 'worldId', 'profileId'
]);
const ENVELOPE_REQUIRED = Object.freeze([
  'surface', 'runId', 'turn', 'actorId', 'stateVersion', 'epoch', 'worldId'
]);
const TOOL_KEYS = new Set(['tool', 'argsHash', 'resultCount', 'deniedCount', 'envelope']);
const MODEL_KEYS = new Set(['provider', 'model', 'requestHash']);
/** `buildRunTrace` 顶层允许的键（未知键 → `('input')`）。 */
const INPUT_KEYS = new Set(['envelope', 'plan', 'tools', 'cache', 'model', 'degraded']);
const HASH_PATTERN = /^sha256:[a-f0-9]{64}$/;
const STATE_VERSION_PATTERN = /^[1-9][0-9]*$/;

/** 未测量项：固定列出，不随输入变化。 */
const TRACE_UNKNOWN = Object.freeze(['cacheHitRate', 'ttft', 'cost']);

function fail(detail) {
  throw new ContractError('run_trace_invalid', detail);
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

/**
 * 与 9D-2b 的 `normalizeStateVersion` 同口径：正整数或规范十进制字符串。
 *
 * `field` 决定错误归属：聚合信封用 `'envelope'`，工具信封用 `'tools'`
 * ——否则工具信封里写坏的 `stateVersion` 会被误报成 `('envelope')`，
 * 让调用方去查错的输入。
 */
function normalizeStateVersion(value, field = 'envelope') {
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value < 1) fail(field);
    return String(value);
  }
  if (typeof value === 'string' && STATE_VERSION_PATTERN.test(value)) return value;
  fail(field);
}

// --- 深拷贝 -------------------------------------------------------------------

/**
 * 结构化深拷贝（只接受 JSON 值）。
 *
 * `cache`/`plan.audit` 这类整块透传的内容必须与输入不共享引用；用递归重建而不是平台
 * 提供的结构化克隆（后者会保留类实例/prototype，且在本模块的依赖边界里不该出现）。
 * 非 JSON 值（函数/循环/`NaN`/类实例/symbol key/非枚举属性）→ 抛 `run_trace_invalid(字段)`。
 */
function deepCopy(value, field, stack = new Set()) {
  if (value === null) return null;
  const type = typeof value;
  if (type === 'boolean') return value;
  if (type === 'string') return value;
  if (type === 'number') {
    if (!Number.isFinite(value)) fail(field);
    return value;
  }
  if (type !== 'object') fail(field);
  if (stack.has(value)) fail(field);

  stack.add(value);
  try {
    if (Array.isArray(value)) {
      for (const key of Reflect.ownKeys(value)) {
        if (typeof key === 'symbol') fail(field);
        if (key === 'length') continue;
        if (!/^(?:0|[1-9][0-9]*)$/.test(key)) fail(field);
        const index = Number(key);
        if (!Number.isSafeInteger(index) || index >= value.length) fail(field);
        if (!Object.getOwnPropertyDescriptor(value, key)?.enumerable) fail(field);
      }
      const items = [];
      for (let i = 0; i < value.length; i += 1) {
        if (!Object.hasOwn(value, i)) fail(field);
        items.push(deepCopy(value[i], field, stack));
      }
      return items;
    }

    if (!isPlainObject(value)) fail(field);
    if (Object.getOwnPropertySymbols(value).length) fail(field);
    const keys = Object.keys(value);
    if (Reflect.ownKeys(value).length !== keys.length) fail(field);
    const copy = {};
    for (const key of keys) {
      if (!Object.getOwnPropertyDescriptor(value, key)?.enumerable) fail(field);
      // 用 `defineProperty` 写入，避免 `__proto__` 之类的键改写原型。
      Object.defineProperty(copy, key, {
        value: deepCopy(value[key], field, stack),
        enumerable: true,
        writable: true,
        configurable: true
      });
    }
    return copy;
  } finally {
    stack.delete(value);
  }
}

// --- envelope -----------------------------------------------------------------

/** 校验 9C-1 规范化信封的形状（**不**做 state 绑定，绑定已由工具面完成）。 */
function normalizeEnvelope(envelope) {
  if (!isPlainObject(envelope)) fail('envelope');
  for (const key of Object.keys(envelope)) {
    if (!ENVELOPE_KEYS.has(key)) fail('envelope');
  }
  for (const key of ENVELOPE_REQUIRED) {
    if (!Object.hasOwn(envelope, key)) fail('envelope');
  }
  if (!SURFACES.has(envelope.surface)) fail('envelope');
  for (const key of ['runId', 'actorId', 'worldId']) {
    if (!isNonEmptyString(envelope[key])) fail('envelope');
  }
  if (!isNonNegativeSafeInteger(envelope.turn)) fail('envelope');
  if (!Number.isSafeInteger(envelope.epoch) || envelope.epoch < 1) fail('envelope');
  if (envelope.profileId !== undefined && !isNonEmptyString(envelope.profileId)) fail('envelope');

  const normalized = {
    surface: envelope.surface,
    runId: envelope.runId,
    turn: envelope.turn,
    actorId: envelope.actorId,
    stateVersion: normalizeStateVersion(envelope.stateVersion),
    epoch: envelope.epoch,
    worldId: envelope.worldId
  };
  if (envelope.profileId !== undefined) normalized.profileId = envelope.profileId;
  return normalized;
}

/** 工具 envelope 只需与聚合 envelope 的身份字段逐项相等（形状已由工具面校验过）。 */
const TOOL_ENVELOPE_FIELDS = Object.freeze([
  'runId', 'turn', 'actorId', 'stateVersion', 'epoch', 'worldId'
]);

function assertToolEnvelope(toolEnvelope, aggregated) {
  if (!isPlainObject(toolEnvelope)) fail('tools');
  for (const key of TOOL_ENVELOPE_FIELDS) {
    if (!Object.hasOwn(toolEnvelope, key)) fail('tools');
  }
  if (toolEnvelope.runId !== aggregated.runId) fail('tools');
  if (toolEnvelope.turn !== aggregated.turn) fail('tools');
  if (toolEnvelope.actorId !== aggregated.actorId) fail('tools');
  if (toolEnvelope.epoch !== aggregated.epoch) fail('tools');
  if (toolEnvelope.worldId !== aggregated.worldId) fail('tools');
  // `stateVersion` 用规范化后的值比较（`7` 与 `'7'` 等价）；
  // 非法值归 `'tools'`——这一条说的是工具信封坏了，不是聚合信封坏了。
  if (normalizeStateVersion(toolEnvelope.stateVersion, 'tools') !== aggregated.stateVersion) {
    fail('tools');
  }
}

// --- tools --------------------------------------------------------------------

function normalizeTool(entry, aggregated) {
  if (!isPlainObject(entry)) fail('tools');
  for (const key of Object.keys(entry)) {
    if (!TOOL_KEYS.has(key)) fail('tools');
  }
  if (!isNonEmptyString(entry.tool)) fail('tools');
  if (typeof entry.argsHash !== 'string' || !HASH_PATTERN.test(entry.argsHash)) fail('tools');
  if (!isNonNegativeSafeInteger(entry.resultCount)) fail('tools');
  if (!isNonNegativeSafeInteger(entry.deniedCount)) fail('tools');
  assertToolEnvelope(entry.envelope, aggregated);
  // 输出里**不带**工具自己的 envelope（与聚合 envelope 相同，重复只会让 hash 噪声变大）。
  return {
    tool: entry.tool,
    argsHash: entry.argsHash,
    resultCount: entry.resultCount,
    deniedCount: entry.deniedCount
  };
}

function normalizeTools(tools, aggregated) {
  if (tools === undefined || tools === null) return [];
  if (!Array.isArray(tools)) fail('tools');
  // 顺序保持入参顺序；允许同名工具多次调用。
  return tools.map((entry) => normalizeTool(entry, aggregated));
}

// --- plan ---------------------------------------------------------------------

function normalizePlan(plan) {
  if (!isPlainObject(plan)) fail('plan');
  if (!Array.isArray(plan.blocks)) fail('plan');
  if (!isPlainObject(plan.prefix)) fail('plan');
  // `prefix.hash` 是要**直接进 trace 并参与 hash** 的摘要，必须本身就是合法摘要。
  // 这里只校验形状（不重算）——重算前缀是 9D-1 的职责。
  if (!isNonEmptyString(plan.prefix.hash) || !HASH_PATTERN.test(plan.prefix.hash)) fail('plan');
  if (!Array.isArray(plan.prefix.blockIds)) fail('plan');
  if (!isPlainObject(plan.audit)) fail('plan');
  for (const key of ['injected', 'denied', 'dropped']) {
    if (!Array.isArray(plan.audit[key])) fail('plan');
  }
  if (!isPlainObject(plan.audit.budget)) fail('plan');
  if (!isNonNegativeSafeInteger(plan.totalTokens)) fail('plan');

  // 只读透传：不重算预算/前缀。深拷贝保证输出与输入不共享引用。
  const injected = deepCopy(plan.audit.injected, 'plan');
  const denied = deepCopy(plan.audit.denied, 'plan');
  const dropped = deepCopy(plan.audit.dropped, 'plan');
  const budget = deepCopy(plan.audit.budget, 'plan');
  const blockIds = deepCopy(plan.prefix.blockIds, 'plan');

  return {
    prefixHash: plan.prefix.hash,
    blockIds,
    totalTokens: plan.totalTokens,
    injected,
    denied,
    dropped,
    budget,
    degraded: plan.degraded === true || plan.audit.degraded === true
  };
}

// --- cache / model -------------------------------------------------------------

function normalizeCache(cache) {
  if (cache === undefined || cache === null) return null;
  const copy = deepCopy(cache, 'cache');
  // `deepCopy` 已保证是 JSON 值，`contentHashOf` 应当成功；这里再做一次是为了在
  // 语义上「可规范化为 JSON」有显式的错误归属（而不是等 hash 阶段抛 authoring 错误）。
  try {
    contentHashOf(copy);
  } catch {
    fail('cache');
  }
  return copy;
}

function normalizeModel(model) {
  if (model === undefined || model === null) return null;
  if (!isPlainObject(model)) fail('model');
  for (const key of Object.keys(model)) {
    if (!MODEL_KEYS.has(key)) fail('model');
  }
  if (!isNonEmptyString(model.provider)) fail('model');
  if (!isNonEmptyString(model.model)) fail('model');
  if (model.requestHash !== undefined
    && (typeof model.requestHash !== 'string' || !HASH_PATTERN.test(model.requestHash))) {
    fail('model');
  }
  const normalized = { provider: model.provider, model: model.model };
  if (model.requestHash !== undefined) normalized.requestHash = model.requestHash;
  return normalized;
}

// --- 主入口 -------------------------------------------------------------------

/**
 * 聚合一份 RunTrace。
 *
 * `hash` 覆盖**除 `hash` 自身以外的全部字段**，因此改 envelope/tools/context/cache/model
 * 任一都会改变 hash；`unknown` 固定三项，`measured` 只放真实计数，输出里不出现任何
 * 命中率/TTFT/成本估算值。
 *
 * 顶层只允许 `envelope`/`plan`/`tools`/`cache`/`model`/`degraded` 六个键；**未知键 →
 * `('input')`**——否则调用方混进来的 `apiKey`/`providerKey` 之类会被静默忽略，
 * 让“我以为传进去了”的秘密停在调用方栈上而 trace 看起来完全正常。
 */
export function buildRunTrace(input) {
  if (!isPlainObject(input)) fail('input');
  for (const key of Object.keys(input)) {
    if (!INPUT_KEYS.has(key)) fail('input');
  }
  const { envelope, plan, tools, cache, model, degraded = false } = input;

  const normalizedEnvelope = normalizeEnvelope(envelope);
  const normalizedTools = normalizeTools(tools, normalizedEnvelope);
  const context = normalizePlan(plan);
  const normalizedCache = normalizeCache(cache);
  const normalizedModel = normalizeModel(model);
  if (typeof degraded !== 'boolean') fail('degraded');

  const isDegraded = degraded === true || context.degraded === true;

  const trace = {
    schemaVersion: RUN_TRACE_SCHEMA_VERSION,
    envelope: normalizedEnvelope,
    tools: normalizedTools,
    context,
    cache: normalizedCache,
    model: normalizedModel,
    measured: {
      toolCalls: normalizedTools.length,
      injectedBlocks: context.injected.length,
      deniedCandidates: context.denied.length
    },
    unknown: [...TRACE_UNKNOWN],
    degraded: isDegraded
  };
  trace.hash = contentHashOf(trace);
  return trace;
}

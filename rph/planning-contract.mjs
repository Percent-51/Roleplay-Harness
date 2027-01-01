/**
 * O-06：封闭 PlanningStep 与预算配置（`planning-step-1`）。
 *
 * ## 这个模块只做一件事：验协议
 *
 * 它**不读索引**、**不调用模型**、**不碰引擎**、**不改** `normalizeIntent` /
 * `normalizeAction`。它拿到的是一份"模型说它想干什么"的原始对象，输出一份
 * **封闭、规范化、可复核**的结果，或者干脆拒绝。
 *
 * ## 为什么"封闭"比"宽容"重要
 *
 * 规划模型的输出会被下游当成**意图声明**使用。一个宽容的解析器（"不认识就忽略"、
 * "缺字段就补默认"、"多余字段就丢掉"）会制造一类最难查的缺陷：模型以为它请求了
 * X，程序以为它请求了 Y，**两边都不报错**。
 *
 * 所以这里的每一个对象都是**键集合封闭**的：多一个键就是拒绝，少一个键也是拒绝。
 * 不做"宽松解析"，也不替模型删掉它写错的字段——那种"体贴"会把一次模型错误
 * 变成一次静默的行为改变。
 *
 * ## 三种分支，三套键集合
 *
 * | kind | 键集合 | 回答的问题 |
 * |---|---|---|
 * | `read` | `{kind, handle}` | 我还需要读一个已发布的叶句柄 |
 * | `ready` | `{kind, intent, goal, picks, remaining}` | 我准备结束了，这是我的动作意图 |
 * | `unable` | `{kind, reasonCode, goal, remaining}` | 我无法转化这个输入 |
 *
 * 三者的键集合**互不重叠**（除 `kind` / `goal` / `remaining`），所以"read 里混了动作"
 * 这类错误在结构上就不可能通过——不需要额外的语义检查。
 *
 * ## 三条容易做错的边界
 *
 * 1. **`ready` 不表示"有可派发动作"**，只表示"准备结束"。真正的动作仍要由
 *    `proposeAction` 收到最终 ContextPlan 与证明值后生成。本模块不产出 `action`。
 * 2. **`picks` 用的是句柄，不是 `candidateId`。** 宿主用本阶段句柄表把
 *    `{handle,slot,reason}` 翻译成旧的 `{candidateId,slot,reason}`。**接受
 *    `candidateId` 就是开旁门**——模型会绕过句柄表直接点内部条目。
 * 3. **`unable` 不能带可执行提案。** 它声明的是"这件事我做不了"，带 `picks` /
 *    `intent` / `action` 就自相矛盾；程序若"顺手用了"，等于把"我做不到"
 *    当成"我要求这么做"。
 *
 * ## 本卡不宣称的事
 *
 * 这里只定义 **`planning-step-1`**。它**不是**完整的 TranslationResult：结果性陈述、
 * process、作弊判定、完整转化层都另卡扩展**内层**版本，不改变这里的外层
 * read/ready/unable 生命周期。
 *
 * 依据：`docs/codex-spec-orchestration-steps-20261101.md` §4.1 / §4.3 / §5 O-06。
 */

import { ContractError } from '../src/validate.mjs';
import { normalizeAccessRequest } from './knowledge-access-contract.mjs';

/** 协议版本。与 `rph-host-0.1` / `run-trace-0.1` / `turn-report-0.1` 同风格，但是**另一个域**。 */
export const PLANNING_STEP_SCHEMA_VERSION = 'planning-step-1';

/** 三个分支：**封闭枚举**。未知 kind **绝不**当成 `ready`。 */
export const PLANNING_STEP_KINDS = Object.freeze(['read', 'ready', 'unable']);

/** `ready.intent` 首版只含旧的四个意图种类（不含 `query`/`reason` 的语义扩展）。 */
export const PLANNING_INTENT_KINDS = Object.freeze(['act', 'say', 'ask', 'wait']);

/** 槽位沿用 9D-2c 的 L2–L5（不含 L0/L1——那两个是宿主保留位）。 */
export const PLANNING_SLOTS = Object.freeze(['L2', 'L3', 'L4', 'L5']);

/** `unable.reasonCode`：**封闭枚举**。不允许自由文本冒充机器错误码。 */
export const UNABLE_REASON_CODES = Object.freeze([
  'insufficient_information', 'target_unresolved', 'capability_missing'
]);

/** 知识块的精度：`partial` 只能给 `partialText`，**绝不**回退全文。 */
export const PLANNING_PRECISIONS = Object.freeze(['full', 'partial']);

/** 输入投影的**固定八个字段**。多一个就是"把完整上下文 spread 进来了"。 */
export const INPUT_VIEW_KEYS = Object.freeze([
  'input', 'initialIntent', 'stateView', 'catalog',
  'knowledge', 'lastRead', 'step', 'remainingReads'
]);

/** 目录叶子的安全字段集合。**没有**分页、委派、工具扩权字段。 */
export const CATALOG_ENTRY_KEYS = Object.freeze(['handle', 'kind', 'label', 'about']);

/** 知识块的字段集合：安全正文 + **非语义**来源标记。 */
export const KNOWLEDGE_BLOCK_KEYS = Object.freeze(['handle', 'text', 'precision', 'sourceRef']);

/**
 * 任何分支都**不许**出现的键。
 *
 * 这些不是"暂时不支持"，是**语义上不该在这里**：正文、场景候选、计划证明、
 * 权限、引擎结果、可派发动作。单独列出它们是为了给出可读的诊断
 * （`rph_planning_invalid:forbidden:planHash` 比 `:keys` 有用得多）。
 */
export const FORBIDDEN_STEP_KEYS = Object.freeze([
  'text', 'narration', 'scenePicks', 'planHash', 'permissions', 'permission',
  'authorized', 'result', 'toolResult', 'receipt', 'action', 'actionType',
  'params', 'candidateId', 'state', 'index', 'envelope', 'preBinding',
  'committed', 'actorId', 'trace', 'frame'
]);

/**
 * 输出侧的具体上限。
 *
 * 规格只说"按输出预算限长"，没给具体数值。本卡把数值**显式列出来**，而不是藏进
 * 判断里：这样它们可被 review、可被测试逐项打，也可以在不改逻辑的前提下调整。
 * 聚合上限 `maxOutputChars` **不在**这里——它来自调用方的 `policy.maxOutputChars`，
 * 由 `normalizePlanningStep` 的第二个参数传入，**不给隐藏默认值**。
 */
export const PLANNING_OUTPUT_LIMITS = Object.freeze({
  maxGoalChars: 200,
  maxRemainingItems: 8,
  maxRemainingChars: 200,
  maxPicks: 8,
  maxReasonChars: 200,
  maxHandleChars: 200,
  maxReasonCodeChars: 64
});

const KIND_SET = new Set(PLANNING_STEP_KINDS);
const INTENT_KIND_SET = new Set(PLANNING_INTENT_KINDS);
const SLOT_SET = new Set(PLANNING_SLOTS);
const REASON_CODE_SET = new Set(UNABLE_REASON_CODES);
const PRECISION_SET = new Set(PLANNING_PRECISIONS);
const FORBIDDEN_SET = new Set(FORBIDDEN_STEP_KEYS);
const INPUT_VIEW_KEY_SET = new Set(INPUT_VIEW_KEYS);

/** 每种分支的**精确**键集合。 */
const STEP_KEYS = Object.freeze({
  read: Object.freeze(['kind', 'handle']),
  ready: Object.freeze(['kind', 'intent', 'goal', 'picks', 'remaining']),
  unable: Object.freeze(['kind', 'reasonCode', 'goal', 'remaining'])
});

const LAST_READ_KEYS = Object.freeze({
  available: Object.freeze(['status', 'handle', 'text', 'precision']),
  unavailable: Object.freeze(['status'])
});

/** 输入意图允许的键（与宿主 `normalizeIntent` 的输出形状一致，但**不 import 它**）。 */
const INITIAL_INTENT_KEYS = Object.freeze(['kind', 'actionType', 'query', 'reason']);

// ===========================================================================
// K-10：`planning-step-2` 的模块私有常量
// ===========================================================================
//
// ## 为什么这些是**私有**常量而不是新导出
//
// `PLANNING_STEP_SCHEMA_VERSION` / `PLANNING_STEP_KINDS` / `INPUT_VIEW_KEYS` 是已交付的
// step-1 合同，K-10 明确要求它们**逐字不变**。把旧常量改成"两版并集"是最省事、也最危险的
// 做法：那样 step-1 的封闭枚举会悄悄变宽，而所有依赖它的断言仍然通过。
//
// 所以新合同自带一套私有常量，靠 `protocol` 参数选择分支。**两版不共享任何键集合。**

/** step-1 的版本串（复用旧导出，不另写一份字面量）。 */
const STEP_ONE_PROTOCOL = PLANNING_STEP_SCHEMA_VERSION;

/** step-2 的版本串。私有：step-1 的导出值仍是 `planning-step-1`。 */
const STEP_TWO_PROTOCOL = 'planning-step-2';

/** 两版**全部**可用版本。除此之外一律 `fail('protocol')`——不做前缀匹配、不做自动探测。 */
const PROTOCOL_SET = new Set([STEP_ONE_PROTOCOL, STEP_TWO_PROTOCOL]);

/**
 * step-2 输出的三种分支。
 *
 * 与 step-1 的 `read/ready/unable` **不是**超集关系：`access` 只存在于 step-2，
 * `read` 只存在于 step-1。见 §1.4 的"两版隔离"。
 */
const STEP_TWO_KINDS = Object.freeze(['access', 'ready', 'unable']);
const STEP_TWO_KIND_SET = new Set(STEP_TWO_KINDS);

/** step-2 每种输出分支的精确键集合。 */
const STEP_TWO_STEP_KEYS = Object.freeze({
  access: Object.freeze(['kind', 'request']),
  // step-2 的 `ready` 比 step-1 多一个**必填**的 `catalogViewId`。
  ready: Object.freeze(['kind', 'catalogViewId', 'intent', 'goal', 'picks', 'remaining']),
  unable: Object.freeze(['kind', 'reasonCode', 'goal', 'remaining'])
});

/** step-2 输入投影的精确八键（旧 `lastRead`/`remainingReads` 在这里不存在）。 */
const STEP_TWO_VIEW_KEYS = Object.freeze([
  'input', 'initialIntent', 'stateView', 'catalog',
  'knowledge', 'lastAccess', 'step', 'limits'
]);

/** 目录视图。`schemaVersion` 固定，**不由调用方选择**。 */
const CATALOG_VIEW_VERSION = 'knowledge-catalog-1';
const CATALOG_VIEW_KEYS = Object.freeze(['schemaVersion', 'catalogViewId', 'panels', 'limits']);
const PANEL_KEYS = Object.freeze(['parent', 'cards']);
const PANEL_CARD_KEYS = Object.freeze(['handle', 'kind', 'label', 'about']);

/** 本次装配的知识视图。注意它**没有** handle——`sourceRef` 不是叶句柄。 */
const STEP_TWO_KNOWLEDGE_KEYS = Object.freeze(['viewId', 'blocks']);
const STEP_TWO_BLOCK_KEYS = Object.freeze(['sourceRef', 'slot', 'role', 'text', 'precision']);

/** 两处 limits 的精确键集合。 */
const CATALOG_LIMIT_KEYS = Object.freeze(['remainingExpand', 'remainingRead', 'maxHandlesPerOperation']);
const VIEW_LIMIT_KEYS = Object.freeze([
  'remainingExpand', 'remainingRead', 'remainingCalls',
  'maxFinalSelections', 'maxHandlesPerOperation'
]);

/** `lastAccess` 的六种合法形状（`null` 另算）。 */
const STEP_TWO_LAST_ACCESS_KEYS = Object.freeze({
  'expand:expanded': Object.freeze(['operation', 'status', 'handle']),
  'expand:unavailable': Object.freeze(['operation', 'status']),
  'read:available': Object.freeze(['operation', 'status', 'handle', 'sourceRef', 'precision']),
  'read:unavailable': Object.freeze(['operation', 'status']),
  'read:not_included': Object.freeze(['operation', 'status'])
});

/** step-2 的容量常量：**已评审的版本常量**，不是偷偷补的请求预算。 */
const STEP_TWO_CAPACITY = Object.freeze({
  rootCards: 16,
  cardsPerExpansion: 24,
  maxShelfDepth: 2,
  maxExpand: 2,
  maxRead: 1,
  maxPlanningCalls: 4,
  maxFinalSelections: 8,
  maxHandlesPerOperation: 1
});

/** step-2 各字段的长度上界（单位：UTF-16 code unit，即 `String#length`）。 */
const STEP_TWO_LIMITS = Object.freeze({
  maxViewIdChars: 128,
  maxCardHandleChars: 128,
  maxCardLabelChars: 128,
  maxCardKindChars: 64,
  maxCardAboutChars: 200,
  maxSourceRefChars: 64,
  maxHandleChars: 128,
  maxGoalChars: PLANNING_OUTPUT_LIMITS.maxGoalChars,
  maxReasonChars: PLANNING_OUTPUT_LIMITS.maxReasonChars,
  maxRemainingItems: PLANNING_OUTPUT_LIMITS.maxRemainingItems,
  maxRemainingChars: PLANNING_OUTPUT_LIMITS.maxRemainingChars,
  maxPicks: PLANNING_OUTPUT_LIMITS.maxPicks,
  maxReasonCodeChars: PLANNING_OUTPUT_LIMITS.maxReasonCodeChars,
  maxSteps: 4,
  maxRemainingExpand: 2,
  maxRemainingRead: 1,
  maxRemainingCalls: 4,
  maxJsonDepth: 32
});

/** `sourceRef` 的**唯一**合法形状：`s.<正整数>`。`kb:1` 是 step-1 的兼容投影，新协议不认它。 */
const STEP_TWO_REF_PATTERN = /^s\.[1-9][0-9]*$/;

/** 目录视图号与知识视图号都是 opaque 引用；本模块不解释含义、不做前缀推导。 */
function failOutput() {
  throw new ContractError('rph_planning_invalid', 'output');
}

function failInputView() {
  throw new ContractError('rph_planning_invalid', 'inputView');
}

function failPlanLimits() {
  throw new ContractError('rph_planning_invalid', 'planningLimits');
}

/**
 * 解析可信配置里的 `protocol`。
 *
 * **只有** `undefined` 回落到 step-1。`null`、空串、未知版本、大小写变体一律拒绝：
 * "没填"和"填了个空的"是两件事，把它们抹成同一件会让一份写坏的配置静默用上旧协议。
 *
 * 也**绝不**根据 `raw.kind` / `raw.schemaVersion` / 字段形状反推版本——那是模型数据，
 * 不是配置。模型自带 `protocol` 只会在精确键集合那里被拒。
 *
 * 错误 detail 是 `options` / `protocol`（任务卡 §1.7 的第一、二行），**与分支无关**：
 * 版本配置错就是版本配置错，不该因为落在 step-2 分支就被说成 `inputView`/`output`。
 * 这也是 step-1 的原有行为（`normalizePlanningStep` 一直这么报）。
 */
function resolveProtocol(options) {
  if (!isPlainObject(options)) fail('options');
  const { protocol } = options;
  if (protocol === undefined) return STEP_ONE_PROTOCOL;
  if (!PROTOCOL_SET.has(protocol)) fail('protocol');
  return protocol;
}

// ===========================================================================
// K-10：step-2 的**严格**读值原语
// ===========================================================================
//
// step-1 用的是 `Object.keys` + 点号取值。那套在**已交付**的旧分支里保持原样（不借机收紧），
// 但 step-2 是新分支，规格要求它额外挡住四类"看不见但真实存在"的输入：
//
// | 类别 | 为什么必须挡 |
// |---|---|
// | getter / setter | 调用一次就等于让不可信代码在我们的校验路径里跑，可能改状态、可能抛任意异常（TOCTOU） |
// | symbol 键 | `Object.keys` 看不见它，但它真实存在，且能承载含义 |
// | 非枚举自有键 | 同上：序列化时不出现，校验时也不该凭空存在 |
// | 稀疏 / 带附加属性的数组 | `length` 说有 n 项、实际只有 m 项，下游按下标取就会拿到 `undefined` |

/**
 * 读一个**自有、可枚举、数据**属性的值；**从不触发 getter**。
 *
 * 三种情况都抛固定的 `output`/`inputView`：缺键、accessor、非枚举。
 */
function strictValueOf(object, key, failFn) {
  const descriptor = Object.getOwnPropertyDescriptor(object, key);
  if (descriptor === undefined) failFn();
  if (!Object.hasOwn(descriptor, 'value')) failFn(); // accessor：不调用，直接拒
  if (descriptor.enumerable !== true) failFn();
  return descriptor.value;
}

/** 取全部自有键并检查"每个都是可枚举的数据属性"；symbol 键一律拒。**返回键名数组**。 */
function strictKeysOf(value, failFn) {
  const keys = [];
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key === 'symbol') failFn();
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor === undefined) failFn();
    if (!Object.hasOwn(descriptor, 'value')) failFn();
    if (descriptor.enumerable !== true) failFn();
    keys.push(key);
  }
  return keys;
}

/** 精确键集合：成员必须完全一致（顺序无关），且每个成员都得是干净的数据属性。 */
function strictExactKeys(value, expected, failFn) {
  if (!isPlainObject(value)) failFn();
  const actual = strictKeysOf(value, failFn);
  const want = [...expected];
  if (actual.length !== want.length) failFn();
  const sortedActual = [...actual].sort();
  const sortedWant = [...want].sort();
  for (let index = 0; index < sortedWant.length; index += 1) {
    if (sortedActual[index] !== sortedWant[index]) failFn();
  }
  return actual;
}

/**
 * 把数组验成"密集、只有索引、元素是数据属性"，并返回**新数组**（值已取出）。
 *
 * 与 K-02 的同名检查同一口径，但这里是**本模块自己的**实现：K-10 只被授权 import K-02 的
 * `normalizeAccessRequest` 一个符号，不能顺手把它的私有原语也搬过来当依赖。
 */
function strictArrayOf(value, failFn) {
  if (!Array.isArray(value)) failFn();
  const { length } = value;
  let indexed = 0;
  for (const key of Reflect.ownKeys(value)) {
    if (key === 'length') continue; // 数组固有属性，不是业务字段
    if (typeof key === 'symbol') failFn();
    if (!/^(?:0|[1-9][0-9]*)$/.test(key)) failFn(); // 附加属性
    const position = Number(key);
    if (!Number.isSafeInteger(position) || position >= length) failFn();
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor === undefined) failFn();
    if (!Object.hasOwn(descriptor, 'value')) failFn();
    if (descriptor.enumerable !== true) failFn();
    indexed += 1;
  }
  if (indexed !== length) failFn(); // 稀疏
  const items = [];
  for (let position = 0; position < length; position += 1) {
    items.push(strictValueOf(value, String(position), failFn));
  }
  return items;
}

/**
 * 深拷贝一份**纯 JSON 数据**，不调用 getter、不执行 `toJSON`、不持有可写别名。
 *
 * `stateView` 用它：规格要求"复制而非持有可写别名"，同时不能被一个塞了 getter 的对象
 * 在我们的拷贝过程里跑一遍代码。
 *
 * 拒绝：`undefined` / 函数 / symbol / bigint / 非有限数 / 类实例 / 循环过深。
 */
function copyStrictJson(value, failFn, depth = 0) {
  if (depth > STEP_TWO_LIMITS.maxJsonDepth) failFn();
  if (value === null) return null;
  const type = typeof value;
  if (type === 'string' || type === 'boolean') return value;
  if (type === 'number') {
    if (!Number.isFinite(value)) failFn();
    return value;
  }
  if (type !== 'object') failFn(); // undefined / function / symbol / bigint
  if (Array.isArray(value)) {
    return strictArrayOf(value, failFn).map((item) => copyStrictJson(item, failFn, depth + 1));
  }
  if (!isPlainObject(value)) failFn();
  const keys = strictKeysOf(value, failFn);
  const copy = {};
  for (const key of keys) {
    copy[key] = copyStrictJson(strictValueOf(value, key, failFn), failFn, depth + 1);
  }
  return copy;
}

/** 长度 1..max 的字符串（opaque 引用、标题、正文都用它）。 */
function strictBoundedString(value, max, failFn) {
  if (typeof value !== 'string') failFn();
  if (value.length < 1 || value.length > max) failFn();
  return value;
}

/** `s.<正整数>` 的来源别名。**不是**叶句柄，不能拿去 read。 */
function strictSourceRef(value, failFn) {
  if (typeof value !== 'string') failFn();
  if (value.length > STEP_TWO_LIMITS.maxSourceRefChars) failFn();
  if (!STEP_TWO_REF_PATTERN.test(value)) failFn();
  return value;
}

// ===========================================================================
// K-10：step-2 输出联合
// ===========================================================================

/** 逐项验 picks 的形状，**再**按 handle 去重（保留第一项的 slot/reason）。 */
function stepTwoPicksOf(raw, failFn) {
  const items = strictArrayOf(raw, failFn);
  if (items.length > STEP_TWO_LIMITS.maxPicks) failFn();

  // **先逐项验形状，再去重。**
  //
  // 顺序反了会漏掉"重复但坏掉"的项：它会被静默跳过，模型以为说了什么、程序什么都没说。
  const shaped = items.map((pick) => {
    strictExactKeys(pick, Object.freeze(['handle', 'slot', 'reason']), failFn);
    const handle = strictBoundedString(
      strictValueOf(pick, 'handle', failFn), STEP_TWO_LIMITS.maxHandleChars, failFn
    );
    const slot = strictValueOf(pick, 'slot', failFn);
    if (!SLOT_SET.has(slot)) failFn();
    const reason = strictBoundedString(
      strictValueOf(pick, 'reason', failFn), STEP_TWO_LIMITS.maxReasonChars, failFn
    );
    return { handle, slot, reason };
  });

  const seen = new Set();
  const picks = [];
  for (const pick of shaped) {
    if (seen.has(pick.handle)) continue; // 保留第一项，不合并 slot
    seen.add(pick.handle);
    picks.push(pick);
  }
  return picks;
}

/** goal / remaining 与 step-1 同一限制（`reasonCode` 也同一枚举）。 */
function stepTwoRemainingOf(raw, failFn) {
  const items = strictArrayOf(raw, failFn);
  if (items.length > STEP_TWO_LIMITS.maxRemainingItems) failFn();
  return items.map((item) => strictBoundedString(item, STEP_TWO_LIMITS.maxRemainingChars, failFn));
}

/** `intent` 精确为 `{kind}`，仍仅旧四项。不新增 assert/cheat/process。 */
function stepTwoIntentOf(raw, failFn) {
  strictExactKeys(raw, Object.freeze(['kind']), failFn);
  const kind = strictValueOf(raw, 'kind', failFn);
  if (!INTENT_KIND_SET.has(kind)) failFn();
  return { kind };
}

/**
 * step-2 输出规范化。**所有**结构/字段错误都归到恒定的 `rph_planning_invalid/output`。
 *
 * 恒定 detail 是安全要求：这条错误可能进日志、也可能被回显给上层，绝不能拼进
 * 玩家输入、句柄、正文或未知键名。
 */
function normalizeStepTwo(raw, maxOutputChars) {
  try {
    if (!isPlainObject(raw)) failOutput();
    const kind = strictValueOf(raw, 'kind', failOutput);
    if (typeof kind !== 'string' || !STEP_TWO_KIND_SET.has(kind)) failOutput();
    strictExactKeys(raw, STEP_TWO_STEP_KEYS[kind], failOutput);

    let normalized;
    if (kind === 'access') {
      // 内层**原样**交 K-02：恰好一次 read 或 expand、opaque 引用、不 trim、不去重。
      // 本模块不知道句柄是否存在/是叶还是货架/是否已发布——那是 K-09 与网关的事。
      const request = normalizeAccessRequest(strictValueOf(raw, 'request', failOutput));
      normalized = { kind: 'access', request };
    } else if (kind === 'ready') {
      const catalogViewId = strictBoundedString(
        strictValueOf(raw, 'catalogViewId', failOutput), STEP_TWO_LIMITS.maxViewIdChars, failOutput
      );
      const intent = stepTwoIntentOf(strictValueOf(raw, 'intent', failOutput), failOutput);
      const goal = strictBoundedString(
        strictValueOf(raw, 'goal', failOutput), STEP_TWO_LIMITS.maxGoalChars, failOutput
      );
      const picks = stepTwoPicksOf(strictValueOf(raw, 'picks', failOutput), failOutput);
      const remaining = stepTwoRemainingOf(strictValueOf(raw, 'remaining', failOutput), failOutput);
      normalized = { kind: 'ready', catalogViewId, intent, goal, picks, remaining };
    } else {
      const reasonCode = strictValueOf(raw, 'reasonCode', failOutput);
      if (typeof reasonCode !== 'string') failOutput();
      if (!REASON_CODE_SET.has(reasonCode)) failOutput();
      if (reasonCode.length > STEP_TWO_LIMITS.maxReasonCodeChars) failOutput();
      const goal = strictBoundedString(
        strictValueOf(raw, 'goal', failOutput), STEP_TWO_LIMITS.maxGoalChars, failOutput
      );
      const remaining = stepTwoRemainingOf(strictValueOf(raw, 'remaining', failOutput), failOutput);
      normalized = { kind: 'unable', reasonCode, goal, remaining };
    }

    // 单次合同检查：**规范化之后**的 JSON 长度（含 catalogViewId / request 的字符开销）。
    // 等于边界通过、超一字符拒绝。这里**不扣累计额度**——累计输出仍走宿主唯一账本。
    const size = JSON.stringify(normalized).length;
    if (size > maxOutputChars) fail('output_budget');

    return deepFreezePlain(normalized);
  } catch (error) {
    // K-02 抛的也是 `rph_planning_invalid/output`，直接放行；其余（含 Proxy 陷阱抛出的
    // 任意异常、可能含 canary 的 message）一律收进恒定错误。
    if (error instanceof ContractError) throw error;
    throw new ContractError('rph_planning_invalid', 'output');
  }
}

/** 只冻结**本模块自己造的**新对象，绝不喂调用者的对象。 */
function deepFreezePlain(value) {
  if (value === null || typeof value !== 'object') return value;
  if (Object.isFrozen(value)) return value;
  Object.freeze(value);
  for (const key of Object.keys(value)) deepFreezePlain(value[key]);
  return value;
}

// ===========================================================================
// K-10：step-2 输入投影
// ===========================================================================

/** `catalog`：目录视图。允许空 panels —— 空目录是**诚实结果**，不是错误。 */
function stepTwoCatalogOf(raw) {
  const failFn = failInputView;
  strictExactKeys(raw, CATALOG_VIEW_KEYS, failFn);
  const schemaVersion = strictValueOf(raw, 'schemaVersion', failFn);
  if (schemaVersion !== CATALOG_VIEW_VERSION) failFn();
  const catalogViewId = strictBoundedString(
    strictValueOf(raw, 'catalogViewId', failFn), STEP_TWO_LIMITS.maxViewIdChars, failFn
  );

  const panels = strictArrayOf(strictValueOf(raw, 'panels', failFn), failFn).map((panel) => {
    strictExactKeys(panel, PANEL_KEYS, failFn);
    const parentRaw = strictValueOf(panel, 'parent', failFn);
    const parent = parentRaw === null
      ? null
      : strictBoundedString(parentRaw, STEP_TWO_LIMITS.maxViewIdChars, failFn);
    const cards = strictArrayOf(strictValueOf(panel, 'cards', failFn), failFn).map((card) => {
      strictExactKeys(card, PANEL_CARD_KEYS, failFn);
      const handle = strictBoundedString(
        strictValueOf(card, 'handle', failFn), STEP_TWO_LIMITS.maxCardHandleChars, failFn
      );
      const kind = strictBoundedString(
        strictValueOf(card, 'kind', failFn), STEP_TWO_LIMITS.maxCardKindChars, failFn
      );
      const label = strictBoundedString(
        strictValueOf(card, 'label', failFn), STEP_TWO_LIMITS.maxCardLabelChars, failFn
      );
      // `about` **允许空字符串**：缺安全描述时用空串，不从正文自动总结。
      const about = strictValueOf(card, 'about', failFn);
      if (typeof about !== 'string') failFn();
      if (about.length > STEP_TWO_LIMITS.maxCardAboutChars) failFn();
      return { handle, kind, label, about };
    });
    return { parent, cards };
  });

  const limitsRaw = strictValueOf(raw, 'limits', failFn);
  strictExactKeys(limitsRaw, CATALOG_LIMIT_KEYS, failFn);
  const limits = {
    remainingExpand: viewCounterOf(limitsRaw, 'remainingExpand'),
    remainingRead: viewCounterOf(limitsRaw, 'remainingRead'),
    maxHandlesPerOperation: viewCounterOf(limitsRaw, 'maxHandlesPerOperation')
  };

  return { schemaVersion, catalogViewId, panels, limits };
}

function viewCounterOf(object, key) {
  const value = strictValueOf(object, key, failInputView);
  if (!isNonNegativeSafeInteger(value)) failInputView();
  return value;
}

/** `knowledge`：本次**实际装配保留**的材料。没有 handle，只有 `sourceRef` 别名。 */
function stepTwoKnowledgeOf(raw) {
  const failFn = failInputView;
  strictExactKeys(raw, STEP_TWO_KNOWLEDGE_KEYS, failFn);
  const viewId = strictBoundedString(
    strictValueOf(raw, 'viewId', failFn), STEP_TWO_LIMITS.maxViewIdChars, failFn
  );
  const blocks = strictArrayOf(strictValueOf(raw, 'blocks', failFn), failFn).map((block) => {
    strictExactKeys(block, STEP_TWO_BLOCK_KEYS, failFn);
    const sourceRef = strictSourceRef(strictValueOf(block, 'sourceRef', failFn), failFn);
    const slot = strictValueOf(block, 'slot', failFn);
    if (!SLOT_SET.has(slot)) failFn();
    const role = strictBoundedString(
      strictValueOf(block, 'role', failFn), STEP_TWO_LIMITS.maxCardKindChars, failFn
    );
    const text = strictBoundedString(
      strictValueOf(block, 'text', failFn), Number.MAX_SAFE_INTEGER, failFn
    );
    const precision = strictValueOf(block, 'precision', failFn);
    if (!PRECISION_SET.has(precision)) failFn();
    return { sourceRef, slot, role, text, precision };
  });
  return { viewId, blocks };
}

/**
 * `lastAccess`：本次核心回执，六种形状之一。
 *
 * `available` 的 `sourceRef` 必须在**本次** `knowledge.blocks` 里恰好命中一块且精度相同。
 * 这条交叉检查**不替代** K-09 对 admission/session 的权威对拍——它只保证这份 DTO
 * 自身不自相矛盾。
 */
function stepTwoLastAccessOf(raw, blocks) {
  const failFn = failInputView;
  if (raw === null) return null;
  if (!isPlainObject(raw)) failFn();

  const operation = strictValueOf(raw, 'operation', failFn);
  const status = strictValueOf(raw, 'status', failFn);
  if (typeof operation !== 'string' || typeof status !== 'string') failFn();
  const key = `${operation}:${status}`;
  if (!Object.hasOwn(STEP_TWO_LAST_ACCESS_KEYS, key)) failFn();
  strictExactKeys(raw, STEP_TWO_LAST_ACCESS_KEYS[key], failFn);

  if (status === 'expanded') {
    // 句柄不由本模块拿去查库：形状对就够了，真假归 K-06/K-09。
    const handle = strictBoundedString(
      strictValueOf(raw, 'handle', failFn), STEP_TWO_LIMITS.maxHandleChars, failFn
    );
    return { operation, status, handle };
  }

  if (status === 'available') {
    const handle = strictBoundedString(
      strictValueOf(raw, 'handle', failFn), STEP_TWO_LIMITS.maxHandleChars, failFn
    );
    const sourceRef = strictSourceRef(strictValueOf(raw, 'sourceRef', failFn), failFn);
    const precision = strictValueOf(raw, 'precision', failFn);
    if (!PRECISION_SET.has(precision)) failFn();

    const matched = blocks.filter((block) => block.sourceRef === sourceRef);
    // 0 块（没这次材料）与 >1 块（同一别名出现两次）都是技术错误；
    // **绝不**"取第一块猜"——那会把一次矛盾伪装成一次正常回执。
    if (matched.length !== 1) failFn();
    if (matched[0].precision !== precision) failFn();
    return { operation, status, handle, sourceRef, precision };
  }

  // unavailable / not_included：**不带** handle、text、reasonCode。
  return { operation, status };
}

function normalizeStepTwoView(raw) {
  try {
    const failFn = failInputView;
    strictExactKeys(raw, STEP_TWO_VIEW_KEYS, failFn);

    const input = strictBoundedString(
      strictValueOf(raw, 'input', failFn), Number.MAX_SAFE_INTEGER, failFn
    );

    // `initialIntent`：`null` 或至少带 `kind` 的旧意图；未知键拒绝。
    const initialIntentRaw = strictValueOf(raw, 'initialIntent', failFn);
    let initialIntent = null;
    if (initialIntentRaw !== null) {
      if (!isPlainObject(initialIntentRaw)) failFn();
      const keys = strictKeysOf(initialIntentRaw, failFn);
      for (const key of keys) {
        if (!INITIAL_INTENT_KEYS.includes(key)) failFn();
      }
      const kind = strictValueOf(initialIntentRaw, 'kind', failFn);
      if (!INTENT_KIND_SET.has(kind)) failFn();
      initialIntent = { kind };
      for (const key of ['actionType', 'query', 'reason']) {
        if (!keys.includes(key)) continue;
        initialIntent[key] = strictBoundedString(
          strictValueOf(initialIntentRaw, key, failFn), Number.MAX_SAFE_INTEGER, failFn
        );
      }
    }

    // `stateView`：复制而非持有别名；本模块**不看内容**（再猜一遍就是第二个披露判断点）。
    const stateViewRaw = strictValueOf(raw, 'stateView', failFn);
    if (stateViewRaw !== null && !isPlainObject(stateViewRaw)) failFn();
    const stateView = stateViewRaw === null ? null : copyStrictJson(stateViewRaw, failFn);

    const catalog = stepTwoCatalogOf(strictValueOf(raw, 'catalog', failFn));
    const knowledge = stepTwoKnowledgeOf(strictValueOf(raw, 'knowledge', failFn));
    const lastAccess = stepTwoLastAccessOf(strictValueOf(raw, 'lastAccess', failFn), knowledge.blocks);

    // `step / limits`：余额都是非负安全整数，且有**联合**上界。
    const step = strictValueOf(raw, 'step', failFn);
    if (!isPositiveSafeInteger(step)) failFn();
    if (step > STEP_TWO_LIMITS.maxSteps) failFn();

    const limitsRaw = strictValueOf(raw, 'limits', failFn);
    strictExactKeys(limitsRaw, VIEW_LIMIT_KEYS, failFn);
    const limits = {
      remainingExpand: viewCounterOf(limitsRaw, 'remainingExpand'),
      remainingRead: viewCounterOf(limitsRaw, 'remainingRead'),
      remainingCalls: viewCounterOf(limitsRaw, 'remainingCalls'),
      maxFinalSelections: viewCounterOf(limitsRaw, 'maxFinalSelections'),
      maxHandlesPerOperation: viewCounterOf(limitsRaw, 'maxHandlesPerOperation')
    };

    if (limits.remainingExpand > STEP_TWO_LIMITS.maxRemainingExpand) failFn();
    if (limits.remainingRead > STEP_TWO_LIMITS.maxRemainingRead) failFn();
    // 两个结构常量：不是可变配额，也没有"配大一点就放宽"的口子。
    if (limits.maxFinalSelections !== STEP_TWO_CAPACITY.maxFinalSelections) failFn();
    if (limits.maxHandlesPerOperation !== STEP_TWO_CAPACITY.maxHandlesPerOperation) failFn();
    // **联合边界**：各字段单独合法、合起来超总调用数的余额不许发出去。
    if (limits.remainingCalls > STEP_TWO_LIMITS.maxRemainingCalls - step) failFn();

    // 两处 limits 的同名值必须**完全一致**：不允许 parser 悄悄改成较小值，
    // 否则模型看到的目录余额与顶层余额会指向两个不同的世界。
    if (catalog.limits.remainingExpand !== limits.remainingExpand) failFn();
    if (catalog.limits.remainingRead !== limits.remainingRead) failFn();
    if (catalog.limits.maxHandlesPerOperation !== limits.maxHandlesPerOperation) failFn();

    return deepFreezePlain({
      input, initialIntent, stateView, catalog, knowledge, lastAccess, step, limits
    });
  } catch (error) {
    if (error instanceof ContractError) throw error;
    throw new ContractError('rph_planning_invalid', 'inputView');
  }
}

function fail(detail) {
  throw new ContractError('rph_planning_invalid', detail);
}

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.length > 0;
}

function isPositiveSafeInteger(value) {
  return Number.isSafeInteger(value) && value > 0;
}

function isNonNegativeSafeInteger(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

/** 先查禁用键，再查键集合——这样"写了 planHash"能被指出来，而不是含糊的 `keys`。 */
function assertNoForbiddenKeys(value) {
  for (const key of Object.keys(value)) {
    if (FORBIDDEN_SET.has(key)) fail(`forbidden:${key}`);
  }
}

/** 精确键集合校验（顺序无关，但**成员必须完全一致**）。 */
function assertExactKeys(value, expected, detail) {
  const actual = Object.keys(value).sort();
  const want = [...expected].sort();
  if (actual.length !== want.length) fail(detail);
  for (let i = 0; i < want.length; i += 1) {
    if (actual[i] !== want[i]) fail(detail);
  }
}

function assertBoundedString(value, maxChars, detail) {
  if (!isNonEmptyString(value)) fail(detail);
  if (value.length > maxChars) fail(detail);
  return value;
}

// ===========================================================================
// 预算
// ===========================================================================

/**
 * 校验并规范化 `planningBudget`。
 *
 * 规格 §4.3 要求：`maxRequestChars`、`maxTotalRequestChars` 均为**正安全整数**，
 * 且**后者不得小于前者**。没有隐藏的无限默认值——缺一个就是配置错误，不是"用默认"。
 *
 * 第三个键 `maxOutputChars` 是可选的：它是 `policy.maxOutputChars` 的镜像，
 * 放进同一个对象只是为了让调用方在一处拿全。**给了就必须合法**。
 *
 * @param {object} raw
 * @returns {object} 冻结的规范化预算（含 `maxOutputChars` 时一并给出）
 */
export function validatePlanningBudget(raw) {
  if (!isPlainObject(raw)) fail('budget');

  // 先拦禁用键（有人会想在这里顺手塞 `maxPlanningCalls` 之类的新预算）。
  for (const key of Object.keys(raw)) {
    if (!['maxRequestChars', 'maxTotalRequestChars', 'maxOutputChars'].includes(key)) {
      fail('budget');
    }
  }

  const { maxRequestChars, maxTotalRequestChars, maxOutputChars } = raw;

  if (!isPositiveSafeInteger(maxRequestChars)) fail('budget:maxRequestChars');
  if (!isPositiveSafeInteger(maxTotalRequestChars)) fail('budget:maxTotalRequestChars');
  // 累计额度小于单次额度是**无意义的配置**：单次就能超额，累计永远用不满。
  if (maxTotalRequestChars < maxRequestChars) fail('budget:maxTotalRequestChars');

  const budget = { maxRequestChars, maxTotalRequestChars };
  if (maxOutputChars !== undefined) {
    if (!isPositiveSafeInteger(maxOutputChars)) fail('budget:maxOutputChars');
    budget.maxOutputChars = maxOutputChars;
  }

  return Object.freeze(budget);
}

// ===========================================================================
// 输入投影
// ===========================================================================

/**
 * 校验并规范化**模型看到的输入投影**。
 *
 * ## 为什么这个函数存在
 *
 * 规格要求"固定内部输入投影字段……不把完整上下文任意 spread 进去"。如果调用方
 * 直接 `{...everything, input}` 建投影，模型就会看到 `state`、拒绝集、内部索引、
 * 权限来源——那是**披露越界**，而且是悄无声息的。
 *
 * 所以这里只放行**八个字段**，其余一律拒绝。缺失的数据用规定的 `null` / `[]`
 * （不是 `undefined`、不是省略键）。
 *
 * @param {object} raw
 * @param {object} [options]
 * @param {string} [options.protocol] 可信配置指定的协议版本；省略即 `planning-step-1`
 * @returns {object} 冻结的规范化投影（该版本的键**全在**）
 *
 * ## K-10 增量：按协议分支，旧行为逐字不动
 *
 * 不给 `protocol`（或给 `'planning-step-1'`）走**下面这段与 O-06 交付时完全一致**的代码。
 * 只有显式 `'planning-step-2'` 才进入新分支。**绝不**根据字段形状自动探测版本。
 */
export function normalizeInputView(raw, options = {}) {
  const protocol = resolveProtocol(options);
  if (protocol === STEP_TWO_PROTOCOL) return normalizeStepTwoView(raw);

  // ---- 以下为 step-1（O-06 原样）-----------------------------------------
  if (!isPlainObject(raw)) fail('inputView');

  // (a) 顶层键集合封闭。
  for (const key of Object.keys(raw)) {
    if (!INPUT_VIEW_KEY_SET.has(key)) fail(`inputView:${key}`);
  }
  // 八个字段**必须全给**——缺哪个都说明调用方没想清楚该放什么。
  // 「没有这个数据」的写法是显式 `null` / `[]`，不是省掉键。
  for (const key of INPUT_VIEW_KEYS) {
    if (!Object.hasOwn(raw, key)) fail(`inputView:${key}`);
  }

  const { input, initialIntent, stateView, catalog, knowledge, lastRead, step, remainingReads } = raw;

  // (b) input：原始玩家输入，非空字符串。
  if (!isNonEmptyString(input)) fail('inputView:input');

  // (c) initialIntent：`null` 或旧的四键意图形状。**不收** query 的语义扩展。
  let normalizedIntent = null;
  if (initialIntent !== null) {
    if (!isPlainObject(initialIntent)) fail('inputView:initialIntent');
    for (const key of Object.keys(initialIntent)) {
      if (!INITIAL_INTENT_KEYS.includes(key)) fail('inputView:initialIntent');
    }
    if (!INTENT_KIND_SET.has(initialIntent.kind)) fail('inputView:initialIntent');
    if (initialIntent.actionType !== undefined && !isNonEmptyString(initialIntent.actionType)) {
      fail('inputView:initialIntent');
    }
    if (initialIntent.query !== undefined && !isNonEmptyString(initialIntent.query)) {
      fail('inputView:initialIntent');
    }
    if (initialIntent.reason !== undefined && !isNonEmptyString(initialIntent.reason)) {
      fail('inputView:initialIntent');
    }
    normalizedIntent = { kind: initialIntent.kind };
    if (initialIntent.actionType !== undefined) normalizedIntent.actionType = initialIntent.actionType;
    if (initialIntent.query !== undefined) normalizedIntent.query = initialIntent.query;
    if (initialIntent.reason !== undefined) normalizedIntent.reason = initialIntent.reason;
  }

  // (d) stateView：安全投影，`null` 或普通对象。
  //
  // **这里刻意不看它的内容**。stateView 由 `buildStateView` 产出，是已经过滤好的
  // 玩家可见投影；本模块再猜一遍"里面有没有秘密"只会制造第二个披露判断点。
  if (stateView !== null && !isPlainObject(stateView)) fail('inputView:stateView');

  // (e) catalog：只允许 `{handle,kind,label,about}`。
  if (!Array.isArray(catalog)) fail('inputView:catalog');
  const normalizedCatalog = catalog.map((entry) => {
    if (!isPlainObject(entry)) fail('inputView:catalog');
    // 精确键集合就是全部约束：`label` 是**已获准**的标题，`about` 是**安全**描述，
    // 正文（`text`）根本不在这个集合里，所以不需要再套一遍输出侧的禁用键表。
    assertExactKeys(entry, CATALOG_ENTRY_KEYS, 'inputView:catalog');
    assertBoundedString(entry.handle, PLANNING_OUTPUT_LIMITS.maxHandleChars, 'inputView:catalog');
    // `kind` 是不透明字符串（条目类型），本模块不解释它的取值域——那是目录的事。
    assertBoundedString(entry.kind, PLANNING_OUTPUT_LIMITS.maxReasonCodeChars, 'inputView:catalog');
    // `label` 是已获准的标题，非空。
    assertBoundedString(entry.label, PLANNING_OUTPUT_LIMITS.maxHandleChars, 'inputView:catalog');
    // `about` 允许空字符串（"缺安全 about 时用空字符串，不从正文自动总结"）。
    if (typeof entry.about !== 'string') fail('inputView:catalog');
    if (entry.about.length > PLANNING_OUTPUT_LIMITS.maxGoalChars) fail('inputView:catalog');
    return Object.freeze({
      handle: entry.handle, kind: entry.kind, label: entry.label, about: entry.about
    });
  });

  // (f) knowledge：安全正文块 + 非语义 sourceRef。
  if (!Array.isArray(knowledge)) fail('inputView:knowledge');
  const normalizedKnowledge = knowledge.map((block) => {
    if (!isPlainObject(block)) fail('inputView:knowledge');
    // 这里**不查** `FORBIDDEN_STEP_KEYS`：`text` 在输出侧是禁键（`PlanningStep` 不能
    // 带正文），但在**输入侧**的 knowledge 块里它是正当字段——那正是模型该读到的东西。
    // 精确键集合已经把这个对象锁死成四个字段，不需要再来一道更粗的过滤。
    assertExactKeys(block, KNOWLEDGE_BLOCK_KEYS, 'inputView:knowledge');
    assertBoundedString(block.handle, PLANNING_OUTPUT_LIMITS.maxHandleChars, 'inputView:knowledge');
    if (!isNonEmptyString(block.text)) fail('inputView:knowledge');
    if (!PRECISION_SET.has(block.precision)) fail('inputView:knowledge');
    // `sourceRef` 是**非语义**标记：只允许安全字符，承载不了世界含义。
    if (!isNonEmptyString(block.sourceRef)) fail('inputView:knowledge');
    if (!/^[a-z0-9:_-]+$/.test(block.sourceRef)) fail('inputView:knowledge');
    if (block.sourceRef.length > PLANNING_OUTPUT_LIMITS.maxReasonCodeChars) {
      fail('inputView:knowledge');
    }
    return Object.freeze({
      handle: block.handle,
      text: block.text,
      precision: block.precision,
      sourceRef: block.sourceRef
    });
  });

  // (g) lastRead：`null` 或 §4.2 的两种模型结果之一。
  let normalizedLastRead = null;
  if (lastRead !== null) {
    if (!isPlainObject(lastRead)) fail('inputView:lastRead');
    const status = lastRead.status;
    if (!Object.hasOwn(LAST_READ_KEYS, status)) fail('inputView:lastRead');
    assertExactKeys(lastRead, LAST_READ_KEYS[status], 'inputView:lastRead');
    if (status === 'unavailable') {
      normalizedLastRead = Object.freeze({ status: 'unavailable' });
    } else {
      assertBoundedString(
        lastRead.handle, PLANNING_OUTPUT_LIMITS.maxHandleChars, 'inputView:lastRead'
      );
      if (!isNonEmptyString(lastRead.text)) fail('inputView:lastRead');
      if (!PRECISION_SET.has(lastRead.precision)) fail('inputView:lastRead');
      normalizedLastRead = Object.freeze({
        status: 'available',
        handle: lastRead.handle,
        text: lastRead.text,
        precision: lastRead.precision
      });
    }
  }

  // (h) step / remainingReads：整数，且**不能是负数**。
  if (!isPositiveSafeInteger(step)) fail('inputView:step');
  if (!isNonNegativeSafeInteger(remainingReads)) fail('inputView:remainingReads');

  return Object.freeze({
    input,
    initialIntent: normalizedIntent === null ? null : Object.freeze(normalizedIntent),
    stateView,
    catalog: Object.freeze(normalizedCatalog),
    knowledge: Object.freeze(normalizedKnowledge),
    lastRead: normalizedLastRead,
    step,
    remainingReads
  });
}

// ===========================================================================
// PlanningStep
// ===========================================================================

/**
 * 校验并规范化一个 `PlanningStep`。
 *
 * @param {object} raw 模型的原始输出（step-1 允许 `read`/`ready`/`unable`；step-2 允许 `access`/`ready`/`unable`）
 * @param {object} options
 * @param {number} options.maxOutputChars **必填**的聚合输出上限（来自 `policy.maxOutputChars`）
 * @param {string} [options.protocol] 可信配置指定的协议版本；省略即 `planning-step-1`
 * @returns {object} 冻结的规范化结果，键集合与分支一一对应
 *
 * ## 拒绝的三类
 *
 * 1. **结构**：不是普通对象、缺 `kind`、`kind` 不在枚举里、键集合不对、含禁用键。
 * 2. **内容**:空/超长 `goal`、非法 `reasonCode`、非法 `slot`、空 `reason`、
 *    非字符串 `remaining`、`picks` 超量。
 * 3. **预算**：规范化之后的 JSON 长度超过 `maxOutputChars`。
 *
 * ## 不做的事
 *
 * - 不补默认值（`picks` 缺了就拒，不当作 `[]`）；
 * - 不删非法字段（多一个键就拒，不"忽略"）；
 * - 不把 `candidateId` 映射成 `handle`（那是旁门）；
 * - 不把未知 `kind` 当 `ready`（那是最危险的一种"宽容"）。
 *
 * ## K-10 增量：只有**一个**外层 parser
 *
 * `protocol` 来自可信配置，**不来自模型输出**。模型自带 `protocol` / `schemaVersion`
 * 只会在精确键集合那里被拒——它没有能力选择解析器。
 *
 * 两版**互不接受对方的 kind**：step-1 收 `access` 会 `fail('kind')`，
 * step-2 收 `read` 会固定的 `output`。这就是规格要的双向隔离。
 */
export function normalizePlanningStep(raw, options = {}) {
  if (!isPlainObject(options)) fail('options');
  const protocol = resolveProtocol(options);
  const { maxOutputChars } = options;
  // **不给隐藏默认值**：上限必须由调用方显式给出（通常是 `policy.maxOutputChars`）。
  if (!isPositiveSafeInteger(maxOutputChars)) fail('maxOutputChars');

  // step-2 走**自己的**规范化函数（严格读值 + 恒定 output 错误），不在这里往下走。
  if (protocol === STEP_TWO_PROTOCOL) return normalizeStepTwo(raw, maxOutputChars);

  if (!isPlainObject(raw)) fail('step');

  // (a) 先拦禁用键——比"键集合不对"能说出更多信息。
  assertNoForbiddenKeys(raw);

  // (b) `kind` 必须在封闭枚举里。**未知 kind 绝不降级成 ready。**
  if (!isNonEmptyString(raw.kind)) fail('kind');
  if (!KIND_SET.has(raw.kind)) fail('kind');
  const kind = raw.kind;

  // (c) 该分支的**精确**键集合。
  assertExactKeys(raw, STEP_KEYS[kind], `keys:${kind}`);

  const limits = PLANNING_OUTPUT_LIMITS;
  let normalized;

  if (kind === 'read') {
    // `read` **只**带一个已发布叶句柄。无批量、无自由工具名、无路径、无权限。
    assertBoundedString(raw.handle, limits.maxHandleChars, 'handle');
    normalized = { kind: 'read', handle: raw.handle };
  } else if (kind === 'ready') {
    // `ready.intent`：**只**含 `kind`。不携带 `query`/`reason`（那会触发重跑旧检索）。
    if (!isPlainObject(raw.intent)) fail('intent');
    assertExactKeys(raw.intent, Object.freeze(['kind']), 'intent');
    if (!INTENT_KIND_SET.has(raw.intent.kind)) fail('intent');

    assertBoundedString(raw.goal, limits.maxGoalChars, 'goal');

    if (!Array.isArray(raw.picks)) fail('picks');
    if (raw.picks.length > limits.maxPicks) fail('picks');

    // **先逐项验形状，再去重**。
    //
    // 顺序反了会制造一个坑：一条"重复的但形状坏掉的" pick 会被静默跳过，
    // 模型以为它说了什么，程序什么都没说。这里坏项一律拒，哪怕它会被去重掉。
    const shaped = raw.picks.map((pick) => {
      if (!isPlainObject(pick)) fail('picks');
      assertNoForbiddenKeys(pick);
      assertExactKeys(pick, Object.freeze(['handle', 'slot', 'reason']), 'picks');
      assertBoundedString(pick.handle, limits.maxHandleChars, 'picks');
      if (!SLOT_SET.has(pick.slot)) fail('picks:slot');
      assertBoundedString(pick.reason, limits.maxReasonChars, 'picks');
      return { handle: pick.handle, slot: pick.slot, reason: pick.reason };
    });

    // 再按 `handle` 去重（**保留第一个**）。
    //
    // 与宿主 `normalizePicks` 同一条约定：重复的 `candidateId`/`handle` 是**可确定处理的
    // 输入**，不是格式错；但不合并两个 `slot`（那会让槽位取决于模型写法）。
    const seen = new Set();
    const picks = [];
    for (const pick of shaped) {
      if (seen.has(pick.handle)) continue;
      seen.add(pick.handle);
      picks.push(Object.freeze(pick));
    }

    if (!Array.isArray(raw.remaining)) fail('remaining');
    if (raw.remaining.length > limits.maxRemainingItems) fail('remaining');
    const remaining = raw.remaining.map((item) => (
      assertBoundedString(item, limits.maxRemainingChars, 'remaining')
    ));

    normalized = {
      kind: 'ready',
      intent: Object.freeze({ kind: raw.intent.kind }),
      goal: raw.goal,
      picks: Object.freeze(picks),
      remaining: Object.freeze(remaining)
    };
  } else {
    // `unable`：**不能**带可执行提案。键集合已经挡掉了 `intent`/`picks`/`action`
    // （它们在 `FORBIDDEN_STEP_KEYS` 里，会在 (a) 就被拦），这里再验内容。
    if (!isNonEmptyString(raw.reasonCode)) fail('reasonCode');
    if (!REASON_CODE_SET.has(raw.reasonCode)) fail('reasonCode');
    if (raw.reasonCode.length > limits.maxReasonCodeChars) fail('reasonCode');
    assertBoundedString(raw.goal, limits.maxGoalChars, 'goal');

    if (!Array.isArray(raw.remaining)) fail('remaining');
    if (raw.remaining.length > limits.maxRemainingItems) fail('remaining');
    const remaining = raw.remaining.map((item) => (
      assertBoundedString(item, limits.maxRemainingChars, 'remaining')
    ));

    normalized = {
      kind: 'unable',
      reasonCode: raw.reasonCode,
      goal: raw.goal,
      remaining: Object.freeze(remaining)
    };
  }

  // (d) 聚合输出预算。
  //
  // 用**规范化之后**的 JSON 长度计量（与宿主 `charge` 同一口径），而不是原始输入的
  // 长度：这样"模型靠多余空格/重复字段绕过预算"就不成立，而且计的是真正要计入
  // 累计输出账的那份东西。
  const size = JSON.stringify(normalized).length;
  if (size > maxOutputChars) fail('output_budget');

  return Object.freeze(normalized);
}

// ===========================================================================
// K-10：完整 planningLimits 组合入口
// ===========================================================================

/**
 * 把**可信配置**组合成一份完整、可被 K-05 直接消费的 `planningLimits`。
 *
 * ## 为什么需要这个入口
 *
 * 现在限额在两个地方各说各话：
 *
 * | 位置 | 它认识什么 |
 * |---|---|
 * | 旧 F0-B 文档 | `maxExpandAttempts` / `maxReadAttempts` |
 * | **已交付的 K-05** | `maxExpand` / `maxRead` |
 *
 * 这是实际命名接缝。本卡按任务卡 §1.6 的冻结裁决，把**已交付消费者**的名字
 * （`maxExpand` / `maxRead`）作为运行时配置的唯一键名，语义仍是"**尝试**上限"而不是
 * 成功次数。**不生成双别名**，也不改 K-05。
 *
 * ## 三个数值来源，各自唯一
 *
 * - 八个容量常量：本模块的**版本常量**（`STEP_TWO_CAPACITY`），已评审，不是"偷偷补的预算"；
 * - `maxRequestChars` / `maxTotalRequestChars`：`planningBudget` **显式提供**，
 *   并交给**原有**的 `validatePlanningBudget` 校验——这里不复制第二份预算验证器；
 * - `maxOutputChars`：显式传入的现有宿主限额。
 *
 * 输出**不含** `used*`、剩余字符、动态 step/余额：那些每调用一次就变，混进配置会让
 * 自己的 session 立刻 stale。
 *
 * @param {object} raw 精确三键：`{protocol, planningBudget, maxOutputChars}`
 * @returns {object} 冻结的十一键完整配置
 */
export function normalizePlanningLimits(raw) {
  try {
    const failFn = failPlanLimits;
    strictExactKeys(raw, Object.freeze(['protocol', 'planningBudget', 'maxOutputChars']), failFn);

    // `protocol` **必填且必须等于** step-2：本卡只服务 step-2，不改旧 step-1 配置来源。
    // 这里**不**接受省略——与两个 normalizer 的"省略即 step-1"刻意不同，
    // 因为那个默认值对本入口没有意义（step-1 没有这套十一键）。
    const protocol = strictValueOf(raw, 'protocol', failFn);
    if (protocol !== STEP_TWO_PROTOCOL) failFn();

    const planningBudgetRaw = strictValueOf(raw, 'planningBudget', failFn);
    if (!isPlainObject(planningBudgetRaw)) failFn();
    // `planningBudget` 精确两键：**不许**在这里再夹一个 `maxOutputChars`。
    // 输出限额只能有一个来源（宿主 policy/limits），双来源是配置漂移的常见起点。
    const budgetKeys = strictKeysOf(planningBudgetRaw, failFn);
    if (budgetKeys.length !== 2) failFn();
    for (const key of budgetKeys) {
      if (key !== 'maxRequestChars' && key !== 'maxTotalRequestChars') failFn();
    }

    const maxOutputChars = strictValueOf(raw, 'maxOutputChars', failFn);
    if (!isPositiveSafeInteger(maxOutputChars)) failFn();

    // 复用**原有**校验器：非法预算保留它的原始 code/detail（`budget:maxRequestChars` 等），
    // 不另翻译成成功默认值，也不复制一份规则。
    const budget = validatePlanningBudget({
      maxRequestChars: strictValueOf(planningBudgetRaw, 'maxRequestChars', failFn),
      maxTotalRequestChars: strictValueOf(planningBudgetRaw, 'maxTotalRequestChars', failFn)
    });

    return Object.freeze({
      rootCards: STEP_TWO_CAPACITY.rootCards,
      cardsPerExpansion: STEP_TWO_CAPACITY.cardsPerExpansion,
      maxShelfDepth: STEP_TWO_CAPACITY.maxShelfDepth,
      maxExpand: STEP_TWO_CAPACITY.maxExpand,
      maxRead: STEP_TWO_CAPACITY.maxRead,
      maxPlanningCalls: STEP_TWO_CAPACITY.maxPlanningCalls,
      maxFinalSelections: STEP_TWO_CAPACITY.maxFinalSelections,
      maxHandlesPerOperation: STEP_TWO_CAPACITY.maxHandlesPerOperation,
      maxRequestChars: budget.maxRequestChars,
      maxTotalRequestChars: budget.maxTotalRequestChars,
      maxOutputChars
    });
  } catch (error) {
    // `ContractError` 原样放行——`validatePlanningBudget` 的原始 code/detail 必须透出去。
    if (error instanceof ContractError) throw error;
    throw new ContractError('rph_planning_invalid', 'planningLimits');
  }
}

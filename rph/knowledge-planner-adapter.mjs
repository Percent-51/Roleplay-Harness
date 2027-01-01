/**
 * K-09：**共用知识核心与两版 PlanningStep 的双向安全投影**。
 *
 * ```text
 * projectPlanningInput({protocol,session,base,catalogSource,material,counterSnapshot})
 *   -> { inputView, invocation }
 * projectPlanningReply({protocol,session,invocation,normalizedStep})
 *   -> command
 * ```
 *
 * ## 这个模块只有一个职责：协议投影
 *
 * 同一份**真实的**知识读取/装配结果，投影成 step-1 或 step-2 的模型输入；
 * 同一次模型调用的**规范化**回复，投影成绑定正确视图的内部操作命令。
 *
 * 它**不**执行 read/expand，**不** seal 会话，**不**调用 `resolvePicks`，
 * 不发起模型请求、不扣账、不登记 `sent`、不形成动作证明。
 *
 * ## 为什么这一层必须是纯投影，而不是第二个 Controller
 *
 * "两版共同调用 K-07/K-08" 的正确读法是：**外层可信运行时按本卡输出路由到同一套核心**。
 * 让本模块自己去调核心会立刻长出第二个 Controller——第二个扣额点、第二个 seal 点、
 * 第二个"什么时候算发过了"的判断。所以这里的输入是**已经发生**的核心结果，
 * 输出是**还没有执行**的命令；中间那段"真正做"的权力留在 Controller。
 *
 * ```text
 * Controller（有状态、扣额、seal）
 *   |  current + open session + 真实 prepare/read/expand 结果
 *   v
 * projectPlanningInput  ->  inputView（给模型）+ invocation（只给宿主存）
 *   v
 * O-06/K-10 唯一外层解析器  ->  normalizedStep
 *   v
 * projectPlanningReply  ->  内部命令（read / expand / ready / unable）
 *   v
 * Controller 先验阶段/freshness/额度，再执行
 * ```
 *
 * ## 三件事它**刻意**不做
 *
 * 1. **不判披露、不判预算。** 那是 K-04/K-07/proposal 的事。这里看到的安全块
 *    已经是核心裁完的结果，本模块只做"同一份材料的自洽对拍"。
 * 2. **不从字符串猜身份。** step-1 的句柄必须由 `admission.candidateId` →
 *    `session.handleMap` 的已发布 entry 唯一确定；猜不到就是技术合同错误，
 *    绝不"造一个看起来对的句柄"。
 * 3. **不留缓存、不做一次性消费。** 纯函数，同输入同输出。运行时防重放是
 *    Controller/K-11 的事，本模块不声称做了。
 *
 * ## 材料必须同源
 *
 * `material` 是**本次真实核心调用**的结果，不是"上一次的 knowledge"。
 * 本模块核对 `knowledgeView` 与 `admission` 逐块对拍（数量、顺序、槽位、精度、
 * 正文摘要），核对 `admission.binding/resourceStamp` 与 session，
 * 核对 `nextSession` 与传入的 session 是同一份会话。
 *
 * 对拍失败一律是技术合同错误——**不是**"这条知识不可用"。把内部矛盾
 * 伪装成 unavailable，会让模型以为"下次预算宽松点就能读到"，然后反复重试
 * 一件永远不会成功的事。
 */

import { ContractError } from '../src/validate.mjs';
import { contentHashOf } from '../src/authoring.mjs';
import {
  PLANNING_INTENT_KINDS, PLANNING_OUTPUT_LIMITS, PLANNING_SLOTS, UNABLE_REASON_CODES
} from './planning-contract.mjs';
import { normalizeAccessRequest } from './knowledge-access-contract.mjs';

// =============================================================================
// 常量
// =============================================================================

/** 两个协议名。**显式**给出，不探测、不自动升级。 */
const PROTOCOL_STEP_ONE = 'planning-step-1';
const PROTOCOL_STEP_TWO = 'planning-step-2';
const PROTOCOLS = Object.freeze([PROTOCOL_STEP_ONE, PROTOCOL_STEP_TWO]);

/**
 * 每个协议的**总 next 数**。
 *
 * 这是协议的结构上界，不是 Controller 的实时余额：`remainingCalls` 可以更小，
 * 但绝不能大到"各字段单独合法、合起来超过总调用数"。
 */
const MAX_STEPS = Object.freeze({
  [PROTOCOL_STEP_ONE]: 2,
  [PROTOCOL_STEP_TWO]: 4
});

/** 两个协议**共用**的结构上界（与 K-02/K-08 同一口径）。 */
const MAX_FINAL_SELECTIONS = 8;
const MAX_HANDLES_PER_OPERATION = 1;
const MAX_HANDLE_LENGTH = 128;
const MAX_VIEW_ID_LENGTH = 128;

/** 目录视图的 schema 版本（镜像 K-05 的 `CATALOG_VIEW_VERSION`）。 */
const CATALOG_VIEW_VERSION = 'knowledge-catalog-1';

/** 调用关联记录版本。 */
const INVOCATION_VERSION = 'knowledge-planning-invocation-1';

/** 知识会话版本（K-05）。 */
const SESSION_SCHEMA_VERSION = 'knowledge-session-1';

/** 规范摘要形状。 */
const DIGEST_PATTERN = /^sha256:[a-f0-9]{64}$/;

/**
 * K-03 产出的 `sourceRef` 形状：`s.<n>`。
 *
 * **注意与 K-02 的不同**：K-02 的输入投影把 `sourceRef` 限成 `^[a-z0-9:_-]+$`（**不含点**），
 * 因为那条通道只承载我们自己拼的标签；而 K-03 用的是 `s.1`、`s.2`——含点。
 * 这正是卡 §1.3 第 2 条点明的接口差异：直接把 `s.1` 送进旧 schema 会报
 * `rph_planning_invalid/inputView:knowledge`。所以这里用**两条**模式：
 * 核心侧认 `s.<n>`，旧协议侧认 `kb:<n>`，转换发生在投影里，两个核心都不改。
 */
const CORE_REF_PATTERN = /^s\.[1-9][0-9]*$/;


/** step-1 的旧别名前缀。只在**一次 invocation 内**有意义。 */
const LEGACY_REF_PREFIX = 'kb:';

// --- 顶层与各分支的**封闭**键集合 -------------------------------------------

const INPUT_KEYS = Object.freeze([
  'protocol', 'session', 'base', 'catalogSource', 'material', 'counterSnapshot'
]);
const REPLY_INPUT_KEYS = Object.freeze(['protocol', 'session', 'invocation', 'normalizedStep']);

const BASE_KEYS = Object.freeze(['input', 'initialIntent', 'stateView']);
const INITIAL_INTENT_KEYS = Object.freeze(['kind', 'actionType', 'query', 'reason']);

const COUNTER_KEYS = Object.freeze([
  'step', 'remainingExpand', 'remainingRead', 'remainingCalls',
  'maxFinalSelections', 'maxHandlesPerOperation'
]);

const FLAT_CATALOG_KEYS = Object.freeze(['protocol', 'kind', 'entries']);
const PANELS_CATALOG_KEYS = Object.freeze(['protocol', 'kind', 'panels']);
const CARD_KEYS = Object.freeze(['handle', 'kind', 'label', 'about']);
const PANEL_KEYS = Object.freeze(['parent', 'cards']);

const MATERIAL_INITIAL_KEYS = Object.freeze(['kind', 'coreResult']);
const MATERIAL_EXPAND_KEYS = Object.freeze(['kind', 'coreResult', 'expansionResult']);
const MATERIAL_READ_KEYS = Object.freeze(['kind', 'coreResult']);

const INITIAL_CORE_KEYS = Object.freeze(['knowledgeView', 'admission', 'audit']);
const READ_CORE_KEYS = Object.freeze([
  'nextSession', 'modelResult', 'knowledgeView', 'admission', 'audit'
]);
const EXPANSION_KEYS = Object.freeze(['nextSession', 'catalogView', 'modelResult', 'audit']);

const KNOWLEDGE_VIEW_KEYS = Object.freeze(['viewId', 'blocks']);
const VIEW_BLOCK_KEYS = Object.freeze(['sourceRef', 'slot', 'role', 'text', 'precision']);
const ADMISSION_KEYS = Object.freeze([
  'viewId', 'callSeq', 'binding', 'resourceStamp', 'bundleDigest', 'blocks'
]);
const ADMISSION_BLOCK_KEYS = Object.freeze([
  'sourceRef', 'candidateId', 'blockId', 'slot', 'precision', 'source', 'textDigest'
]);

const STEP_ONE_VIEW_KEYS = Object.freeze([
  'input', 'initialIntent', 'stateView', 'catalog',
  'knowledge', 'lastRead', 'step', 'remainingReads'
]);
const STEP_TWO_VIEW_KEYS = Object.freeze([
  'input', 'initialIntent', 'stateView', 'catalog',
  'knowledge', 'lastAccess', 'step', 'limits'
]);

const INVOCATION_KEYS = Object.freeze([
  'schemaVersion', 'protocol',
  'namespace', 'sessionSeq', 'currentViewSeq',
  'catalogViewId', 'knowledgeViewId', 'callSeq',
  'phase', 'receiverRole', 'roleBindingId',
  'binding', 'resourceStamp',
  'inputDigest', 'sourceRefs'
]);

/** 回复 DTO：**每个分支各自的精确键集合**。 */
const STEP_ONE_REPLY_KEYS = Object.freeze({
  read: Object.freeze(['kind', 'handle']),
  ready: Object.freeze(['kind', 'intent', 'goal', 'picks', 'remaining']),
  unable: Object.freeze(['kind', 'reasonCode', 'goal', 'remaining'])
});
const STEP_TWO_REPLY_KEYS = Object.freeze({
  access: Object.freeze(['kind', 'request']),
  // step-2 的 ready 在旧 ready 基础上**多一个 catalogViewId**，必须由模型回填。
  ready: Object.freeze(['kind', 'catalogViewId', 'intent', 'goal', 'picks', 'remaining']),
  unable: Object.freeze(['kind', 'reasonCode', 'goal', 'remaining'])
});

/** 命令的精确键集合。 */
const COMMAND_KEYS = Object.freeze({
  read: Object.freeze(['kind', 'catalogViewId', 'handle']),
  expand: Object.freeze(['kind', 'catalogViewId', 'handle']),
  ready: Object.freeze(['kind', 'catalogViewId', 'intent', 'goal', 'picks', 'remaining']),
  unable: Object.freeze(['kind', 'catalogViewId', 'reasonCode', 'goal', 'remaining'])
});

const INTENT_KIND_SET = new Set(PLANNING_INTENT_KINDS);
const SLOT_SET = new Set(PLANNING_SLOTS);
const REASON_CODE_SET = new Set(UNABLE_REASON_CODES);
const PRECISION_SET = new Set(['full', 'partial']);
const PROTOCOL_SET = new Set(PROTOCOLS);

// =============================================================================
// 基础工具
// =============================================================================

/**
 * 本模块**自有**的输入/投影合同错误。
 *
 * `detail` 固定在一个小词表里，绝不拼接句柄、标题、正文、摘要或原始异常 message——
 * 那些东西会顺着诊断日志漏出去，而这条错误是可能被回显给上层的。
 */
function fail(detail) {
  throw new ContractError('rph_knowledge_adapter_invalid', detail);
}

/**
 * invocation 与当前作用域对不上。
 *
 * 用 `rph_planning_stale/invocation` 而不是 adapter_invalid：这是**过期/错配**，
 * 不是"请求写错了"。但它**不能**覆盖真实核心对 stateVersion 等维度抛的原始 stale——
 * 那个错误发生在进入本模块之前。
 */
function failInvocation() {
  throw new ContractError('rph_planning_stale', 'invocation');
}

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.length > 0;
}

function isBoundedString(value, max) {
  return typeof value === 'string' && value.length >= 1 && value.length <= max;
}

function isPositiveSafeInteger(value) {
  return Number.isSafeInteger(value) && value > 0;
}

function isNonNegativeSafeInteger(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

function isDigest(value) {
  return typeof value === 'string' && DIGEST_PATTERN.test(value);
}

/** 精确键集合：成员必须**完全一致**（顺序无关）。 */
function assertExactKeys(value, expected, detail) {
  const actual = Object.keys(value).sort();
  const want = [...expected].sort();
  if (actual.length !== want.length) fail(detail);
  for (let index = 0; index < want.length; index += 1) {
    if (actual[index] !== want[index]) fail(detail);
  }
}

/** 顶层封闭：未知键与缺键都拒，不给 `undefined` 兜底。 */
function assertClosedInput(input, allowed, detail) {
  if (!isPlainObject(input)) fail(detail);
  for (const key of Object.keys(input)) {
    if (!allowed.includes(key)) fail(detail);
  }
  for (const key of allowed) {
    if (!Object.hasOwn(input, key)) fail(detail);
  }
}

/**
 * 深拷贝纯数据，保留 null 原型。
 *
 * **所有来自调用者的对象都必须经过它**：输出要冻结，而冻结调用者的对象
 * 就是"纯函数修改了输入"（K-05 刚修过同一个坑）。所以先拷、再冻结拷贝。
 */
function deepCopy(value) {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((item) => deepCopy(item));
  const copy = Object.create(Object.getPrototypeOf(value));
  for (const key of Object.keys(value)) copy[key] = deepCopy(value[key]);
  return copy;
}

/** 深冻结**本模块自己造的**数据。绝不喂调用者的对象。 */
function deepFreeze(value) {
  if (value === null || typeof value !== 'object') return value;
  if (Object.isFrozen(value)) return value;
  Object.freeze(value);
  for (const key of Object.keys(value)) deepFreeze(value[key]);
  return value;
}

/**
 * 确定性摘要；不可摘要**本身就是**材料形状错误。
 *
 * 不把 `authoring_content_invalid` 漏到上层：那会让人以为"作者内容坏了"，
 * 而实际是"核心交来的材料不是 JSON 数据"。
 */
function digestOrFail(value, detail) {
  try {
    return contentHashOf(value);
  } catch {
    fail(detail);
    return undefined; // 不可达；让静态检查满意。
  }
}

// =============================================================================
// 协议与会话作用域
// =============================================================================

function requireProtocol(protocol) {
  if (!PROTOCOL_SET.has(protocol)) fail('protocol');
  return protocol;
}

/**
 * 读出一份**open** 会话的作用域与已发布副本。
 *
 * `sealed`/`closed` 一律拒：前者表示"ready 已被宿主接受、不再构造新请求"，
 * 后者表示"这一回合已结束"。两种都不该再产出一份模型输入——
 * 本模块**不**自行 reopen，也不生成新 session。
 */
function requireOpenSession(session) {
  if (!isPlainObject(session)) fail('session');
  if (session.schemaVersion !== SESSION_SCHEMA_VERSION) fail('session');
  if (session.status !== 'open') fail('session');

  for (const key of ['namespace', 'phase', 'receiverRole', 'roleBindingId']) {
    if (!isBoundedString(session[key], MAX_HANDLE_LENGTH)) fail('session');
  }
  if (!isPositiveSafeInteger(session.sessionSeq)) fail('session');
  if (!isPositiveSafeInteger(session.currentViewSeq)) fail('session');
  if (!isPlainObject(session.binding) || !isPlainObject(session.resourceStamp)) fail('session');
  if (!Array.isArray(session.handleMap) || !Array.isArray(session.panels)) fail('session');
  if (!isPlainObject(session.planningLimits)) fail('session');

  // 已发布卡片：从 `panels` 摊平成 handle → card。它是**已发布的权威公开副本**，
  // 不是重新投影一遍。重新投影会让"同一张卡"有两个可能漂移的来源。
  const cardByHandle = new Map();
  for (const panel of session.panels) {
    if (!isPlainObject(panel) || !Array.isArray(panel.cards)) fail('session');
    for (const card of panel.cards) {
      if (!isPlainObject(card)) fail('session');
      if (!isBoundedString(card.handle, MAX_HANDLE_LENGTH)) fail('session');
      if (cardByHandle.has(card.handle)) fail('session');
      cardByHandle.set(card.handle, deepCopy(card));
    }
  }

  // 句柄表：只关心 entry 的 canonical 归属与发布精度。
  const entryRecords = [];
  for (const record of session.handleMap) {
    if (!isPlainObject(record)) fail('session');
    if (!isBoundedString(record.handle, MAX_HANDLE_LENGTH)) fail('session');
    if (!isNonEmptyString(record.canonicalId)) fail('session');
    if (record.nodeKind !== 'shelf' && record.nodeKind !== 'entry') fail('session');
    if (record.nodeKind !== 'entry') continue;
    if (record.precision !== 'full' && record.precision !== 'partial') fail('session');
    entryRecords.push({
      handle: record.handle,
      canonicalId: record.canonicalId,
      precision: record.precision
    });
  }

  const entriesByCanonical = new Map();
  for (const record of entryRecords) {
    const list = entriesByCanonical.get(record.canonicalId);
    if (list === undefined) entriesByCanonical.set(record.canonicalId, [record]);
    else list.push(record);
  }

  /** 会话的目录视图号：**只**取三个字段，不从内容摘要生成。 */
  const catalogViewId = `k.${session.namespace}.${session.sessionSeq}.v.${session.currentViewSeq}`;
  if (catalogViewId.length > MAX_VIEW_ID_LENGTH) fail('session');

  return {
    // 原样保留一份引用，仅用于**比较**（不写、不冻结、不外发）。
    raw: session,
    namespace: session.namespace,
    sessionSeq: session.sessionSeq,
    currentViewSeq: session.currentViewSeq,
    phase: session.phase,
    receiverRole: session.receiverRole,
    roleBindingId: session.roleBindingId,
    binding: session.binding,
    resourceStamp: session.resourceStamp,
    panels: session.panels,
    cardByHandle,
    entriesByCanonical,
    catalogViewId,
    digest: digestOrFail(session, 'session')
  };
}

// =============================================================================
// base
// =============================================================================

function requireBase(base) {
  assertClosedInput(base, BASE_KEYS, 'input');

  if (!isNonEmptyString(base.input)) fail('input');

  // `initialIntent`：`null` 或旧的四键意图。**不**收语义扩展。
  //
  // `null` 是接口**已有**的兼容值：它只表示"本次没有可用意图"，投影照发。
  // 是否允许 merged 模式由外层配置/O-13 决定——本模块不能据此跳过意图调用。
  let initialIntent = null;
  if (base.initialIntent !== null) {
    const raw = base.initialIntent;
    if (!isPlainObject(raw)) fail('input');
    for (const key of Object.keys(raw)) {
      if (!INITIAL_INTENT_KEYS.includes(key)) fail('input');
    }
    if (!INTENT_KIND_SET.has(raw.kind)) fail('input');
    initialIntent = { kind: raw.kind };
    for (const key of ['actionType', 'query', 'reason']) {
      if (raw[key] === undefined) continue;
      if (!isNonEmptyString(raw[key])) fail('input');
      initialIntent[key] = raw[key];
    }
  }

  // `stateView`：可信宿主已经过滤好的玩家可见投影，`null` 或普通对象。
  //
  // **这里刻意不看内容**。再猜一遍"里面有没有秘密"就是第二个披露判断点。
  // 但同样不接受 raw state 冒充：传 `state` 进来不会有任何报错（它是普通对象），
  // 所以这条防线只能靠调用者——本模块不假装能鉴别。
  if (base.stateView !== null && !isPlainObject(base.stateView)) fail('input');

  return {
    input: base.input,
    initialIntent,
    stateView: deepCopy(base.stateView)
  };
}

// =============================================================================
// counterSnapshot
// =============================================================================

/**
 * 校验 Controller 给的**显示余额**。
 *
 * 本函数**不扣、不补、不推算**：它只回答"这份 snapshot 能不能发出去"。
 * 余额是告知模型的数字，不是工具准入——真正的配额执行者在 Controller。
 */
function requireCounters(raw, protocol) {
  assertClosedInput(raw, COUNTER_KEYS, 'counters');
  const maxSteps = MAX_STEPS[protocol];

  if (!isPositiveSafeInteger(raw.step)) fail('counters');
  // `step` 是 planner 调用次序。它和 `currentViewSeq`、`callSeq` 是**三个不同**的量，
  // 谁都不许当别名用。
  if (raw.step > maxSteps) fail('counters');

  for (const key of ['remainingExpand', 'remainingRead', 'remainingCalls']) {
    if (!isNonNegativeSafeInteger(raw[key])) fail('counters');
  }

  // 两个结构常量：不是可变 Controller 配额，也没有"配置大一点就放宽"的口子。
  if (raw.maxFinalSelections !== MAX_FINAL_SELECTIONS) fail('counters');
  if (raw.maxHandlesPerOperation !== MAX_HANDLES_PER_OPERATION) fail('counters');

  if (raw.remainingRead > 1) fail('counters');

  if (protocol === PROTOCOL_STEP_ONE) {
    // step-1 没有 expand 这回事。
    if (raw.remainingExpand !== 0) fail('counters');
  } else if (raw.remainingExpand > 2) {
    fail('counters');
  }

  // **联合边界**：各字段单独合法、合起来超总调用数的 snapshot 不许发出去。
  if (raw.remainingCalls > maxSteps - raw.step) fail('counters');

  return {
    step: raw.step,
    remainingExpand: raw.remainingExpand,
    remainingRead: raw.remainingRead,
    remainingCalls: raw.remainingCalls,
    maxFinalSelections: raw.maxFinalSelections,
    maxHandlesPerOperation: raw.maxHandlesPerOperation
  };
}

// =============================================================================
// catalogSource
// =============================================================================

/**
 * 校验并**重建成白名单副本**的目录来源。
 *
 * 两个分支的 `kind` 与 `protocol` 必须对上：拿 `published-panels` 去喂 step-1
 * 是协议混用，不是"宽容地当成扁平列表"。
 */
function requireCatalog({ catalogSource, protocol, scope }) {
  if (!isPlainObject(catalogSource)) fail('catalog');
  if (catalogSource.protocol !== protocol) fail('catalog');

  if (protocol === PROTOCOL_STEP_ONE) {
    if (catalogSource.kind !== 'flat-leaves') fail('catalog');
    assertExactKeys(catalogSource, FLAT_CATALOG_KEYS, 'catalog');
    if (!Array.isArray(catalogSource.entries)) fail('catalog');

    const seen = new Set();
    const entries = catalogSource.entries.map((entry) => {
      if (!isPlainObject(entry)) fail('catalog');
      assertExactKeys(entry, CARD_KEYS, 'catalog');
      if (!isBoundedString(entry.handle, MAX_HANDLE_LENGTH)) fail('catalog');
      if (seen.has(entry.handle)) fail('catalog');
      seen.add(entry.handle);

      // 必须是**本会话已发布的叶**。货架、别家会话的句柄、未发布的字符串一律拒——
      // 这就是"树根伪装成完整叶集合"那条失败判据的落点。判据是**句柄表**
      // （`nodeKind === 'entry'`），不是卡片上自己写的 `kind`。
      if (!isPublishedEntryHandle(scope, entry.handle)) fail('catalog');

      const published = scope.cardByHandle.get(entry.handle);
      if (published === undefined) fail('catalog');
      if (entry.kind !== published.kind) fail('catalog');
      if (entry.label !== published.label) fail('catalog');
      if (entry.about !== published.about) fail('catalog');

      return {
        handle: entry.handle,
        kind: entry.kind,
        label: entry.label,
        about: entry.about
      };
    });

    return { kind: 'flat-leaves', entries };
  }

  if (catalogSource.kind !== 'published-panels') fail('catalog');
  assertExactKeys(catalogSource, PANELS_CATALOG_KEYS, 'catalog');
  if (!Array.isArray(catalogSource.panels)) fail('catalog');

  const panels = catalogSource.panels.map((panel) => {
    if (!isPlainObject(panel)) fail('catalog');
    assertExactKeys(panel, PANEL_KEYS, 'catalog');
    if (panel.parent !== null && !isBoundedString(panel.parent, MAX_HANDLE_LENGTH)) fail('catalog');
    if (!Array.isArray(panel.cards)) fail('catalog');
    const cards = panel.cards.map((card) => {
      if (!isPlainObject(card)) fail('catalog');
      assertExactKeys(card, CARD_KEYS, 'catalog');
      if (!isBoundedString(card.handle, MAX_HANDLE_LENGTH)) fail('catalog');
      if (!isBoundedString(card.kind, PLANNING_OUTPUT_LIMITS.maxReasonCodeChars)) fail('catalog');
      if (!isBoundedString(card.label, MAX_HANDLE_LENGTH)) fail('catalog');
      if (typeof card.about !== 'string'
        || card.about.length > PLANNING_OUTPUT_LIMITS.maxGoalChars) fail('catalog');
      return { handle: card.handle, kind: card.kind, label: card.label, about: card.about };
    });
    return { parent: panel.parent, cards };
  });

  // step-2 的 panels 必须**逐字节**等于会话的已发布权威副本：不重排、不重摘要、
  // 不增删、不添加未展开叶。顺序本身就是模型的理解顺序。
  if (digestOrFail(panels, 'catalog') !== digestOrFail(scope.panels, 'catalog')) {
    fail('catalog');
  }

  return { kind: 'published-panels', panels };
}

/** 句柄是否指向**本会话已发布的叶**（不是货架）。 */
function isPublishedEntryHandle(scope, handle) {
  for (const records of scope.entriesByCanonical.values()) {
    for (const record of records) {
      if (record.handle === handle) return true;
    }
  }
  return false;
}

// =============================================================================
// material
// =============================================================================

/**
 * 校验材料并做**同源对拍**。
 *
 * 三条必须同时成立，否则是技术合同错误：
 * 1. `knowledgeView` 与 `admission` 逐块对上（数量/顺序/sourceRef/槽位/精度/正文摘要）；
 * 2. `admission` 的 binding/resourceStamp 与 session 一致；
 * 3. `nextSession`（read/expand）就是传入的那份会话。
 */
function requireMaterial({ material, protocol, scope }) {
  if (!isPlainObject(material)) fail('material');
  const kind = material.kind;

  if (kind === 'initial') {
    assertExactKeys(material, MATERIAL_INITIAL_KEYS, 'material');
    const core = material.coreResult;
    if (!isPlainObject(core)) fail('material');
    assertExactKeys(core, INITIAL_CORE_KEYS, 'material');

    const knowledgeView = requireKnowledgeView(core.knowledgeView);
    const admission = requireAdmission(core.admission, scope);
    crossCheckKnowledge(knowledgeView, admission);
    return { kind, knowledgeView, admission, lastAccess: null, expansion: null };
  }

  if (kind === 'read') {
    assertExactKeys(material, MATERIAL_READ_KEYS, 'material');
    const core = material.coreResult;
    if (!isPlainObject(core)) fail('material');
    assertExactKeys(core, READ_CORE_KEYS, 'material');

    // read 推进了 `currentViewSeq`，所以调用者必须把**推进后**的会话交进来。
    // 拿读之前的会话配这一次结果，投影出来的目录视图号会差一格。
    requireSameSession(core.nextSession, scope);

    const knowledgeView = requireKnowledgeView(core.knowledgeView);
    const admission = requireAdmission(core.admission, scope);
    crossCheckKnowledge(knowledgeView, admission);

    return {
      kind,
      knowledgeView,
      admission,
      lastAccess: requireReadReceipt(core.modelResult, { knowledgeView, admission, scope }),
      expansion: null
    };
  }

  if (kind === 'expand') {
    // step-1 没有 expand 这条通道：旧协议里没有"展开"这个动作，
    // 硬塞进来会让旧 schema 收到它不认识的回执形状。
    if (protocol === PROTOCOL_STEP_ONE) fail('material');
    assertExactKeys(material, MATERIAL_EXPAND_KEYS, 'material');

    const expansion = material.expansionResult;
    if (!isPlainObject(expansion)) fail('material');
    assertExactKeys(expansion, EXPANSION_KEYS, 'material');
    requireSameSession(expansion.nextSession, scope);

    const core = material.coreResult;
    if (!isPlainObject(core)) fail('material');
    assertExactKeys(core, INITIAL_CORE_KEYS, 'material');

    // expand **不产生新正文视图**：外层要拿推进后的 session 重新调一次
    // prepareInitialKnowledge，这里收到的就是那次的结果。
    const knowledgeView = requireKnowledgeView(core.knowledgeView);
    const admission = requireAdmission(core.admission, scope);
    crossCheckKnowledge(knowledgeView, admission);

    requireCatalogView(expansion.catalogView, scope);

    return {
      kind,
      knowledgeView,
      admission,
      lastAccess: requireExpandReceipt(expansion.modelResult, { expansion, scope }),
      expansion
    };
  }

  fail('material');
  return undefined; // 不可达。
}

/** `nextSession` 必须与传入的 session 是**同一份会话**（同值即可，不必同引用）。 */
function requireSameSession(nextSession, scope) {
  if (!isPlainObject(nextSession)) fail('session');
  if (nextSession.status !== 'open') fail('session');
  if (digestOrFail(nextSession, 'session') !== scope.digest) fail('session');
}

function requireKnowledgeView(raw) {
  if (!isPlainObject(raw)) fail('knowledge');
  assertExactKeys(raw, KNOWLEDGE_VIEW_KEYS, 'knowledge');
  if (!isBoundedString(raw.viewId, MAX_VIEW_ID_LENGTH)) fail('knowledge');
  if (!Array.isArray(raw.blocks)) fail('knowledge');

  const blocks = raw.blocks.map((block) => {
    if (!isPlainObject(block)) fail('knowledge');
    assertExactKeys(block, VIEW_BLOCK_KEYS, 'knowledge');
    if (!isBoundedString(block.sourceRef, PLANNING_OUTPUT_LIMITS.maxReasonCodeChars)) {
      fail('knowledge');
    }
    if (!CORE_REF_PATTERN.test(block.sourceRef)) fail('knowledge');
    if (!SLOT_SET.has(block.slot)) fail('knowledge');
    if (!isNonEmptyString(block.role)) fail('knowledge');
    if (!isNonEmptyString(block.text)) fail('knowledge');
    if (!PRECISION_SET.has(block.precision)) fail('knowledge');
    return {
      sourceRef: block.sourceRef,
      slot: block.slot,
      role: block.role,
      text: block.text,
      precision: block.precision
    };
  });

  return { viewId: raw.viewId, blocks };
}

function requireAdmission(raw, scope) {
  if (!isPlainObject(raw)) fail('material');
  assertExactKeys(raw, ADMISSION_KEYS, 'material');
  if (!isBoundedString(raw.viewId, MAX_VIEW_ID_LENGTH)) fail('material');
  if (!isPositiveSafeInteger(raw.callSeq)) fail('material');
  if (!isPlainObject(raw.binding) || !isPlainObject(raw.resourceStamp)) fail('material');
  if (!isDigest(raw.bundleDigest)) fail('material');
  if (!Array.isArray(raw.blocks)) fail('material');

  // admission 的私有作用域必须就是**这个 session** 的：binding 与 resourceStamp
  // 是唯一能证明"这份材料属于这次调用"的东西。
  if (digestOrFail(raw.binding, 'material') !== digestOrFail(scope.binding, 'material')) {
    fail('material');
  }
  if (digestOrFail(raw.resourceStamp, 'material') !== digestOrFail(scope.resourceStamp, 'material')) {
    fail('material');
  }

  const blocks = raw.blocks.map((block) => {
    if (!isPlainObject(block)) fail('material');
    assertExactKeys(block, ADMISSION_BLOCK_KEYS, 'material');
    if (!isBoundedString(block.sourceRef, PLANNING_OUTPUT_LIMITS.maxReasonCodeChars)) {
      fail('material');
    }
    if (!isNonEmptyString(block.candidateId)) fail('material');
    if (!isNonEmptyString(block.blockId)) fail('material');
    if (!SLOT_SET.has(block.slot)) fail('material');
    if (!PRECISION_SET.has(block.precision)) fail('material');
    if (!isNonEmptyString(block.source)) fail('material');
    if (!isDigest(block.textDigest)) fail('material');
    return {
      sourceRef: block.sourceRef,
      candidateId: block.candidateId,
      blockId: block.blockId,
      slot: block.slot,
      precision: block.precision,
      source: block.source,
      textDigest: block.textDigest
    };
  });

  // viewId 必须按 `k.<ns>.<seq>.p.<callSeq>` 成形：`callSeq` 是显式调用关联序号，
  // 不能由 `currentViewSeq` 或 step 猜出来。字符串相等也不能代替同源核对，
  // 所以下面还要逐块对拍。
  const expectedViewId = `k.${scope.namespace}.${scope.sessionSeq}.p.${raw.callSeq}`;
  if (raw.viewId !== expectedViewId) fail('material');

  return {
    viewId: raw.viewId,
    callSeq: raw.callSeq,
    binding: raw.binding,
    resourceStamp: raw.resourceStamp,
    bundleDigest: raw.bundleDigest,
    blocks
  };
}

/**
 * `knowledgeView` 与 `admission` 的**逐块**对拍。
 *
 * 缺块、多块、顺序错位、槽位/精度不一致、同 sourceRef 换正文——全部是技术合同错误。
 * 绝不"拿第一条"、绝不"回退 full"、绝不"从旧 cache 找 text"。
 */
function crossCheckKnowledge(knowledgeView, admission) {
  if (knowledgeView.viewId !== admission.viewId) fail('receipt');
  if (knowledgeView.blocks.length !== admission.blocks.length) fail('knowledge');

  for (let index = 0; index < knowledgeView.blocks.length; index += 1) {
    const view = knowledgeView.blocks[index];
    const privateBlock = admission.blocks[index];
    if (view.sourceRef !== privateBlock.sourceRef) fail('knowledge');
    if (view.slot !== privateBlock.slot) fail('knowledge');
    if (view.precision !== privateBlock.precision) fail('knowledge');
    // 正文摘要：同一个 sourceRef 换了正文，就会在这里停下。
    if (digestOrFail(view.text, 'knowledge') !== privateBlock.textDigest) fail('knowledge');
  }
}

/** expand 返回的目录视图必须属于**当前**会话（不是旧草稿）。 */
function requireCatalogView(raw, scope) {
  if (!isPlainObject(raw)) fail('receipt');
  if (raw.schemaVersion !== CATALOG_VIEW_VERSION) fail('receipt');
  if (raw.catalogViewId !== scope.catalogViewId) fail('receipt');
  if (digestOrFail(raw.panels, 'receipt') !== digestOrFail(scope.panels, 'receipt')) {
    fail('receipt');
  }
}

/**
 * read 回执 → 闭合联合。
 *
 * `available` 的 `sourceRef` 必须指向**同次**唯一的安全块；`unavailable` /
 * `not_included` 不得携带 handle、正文或内部原因。
 */
function requireReadReceipt(raw, { knowledgeView, admission, scope }) {
  if (!isPlainObject(raw)) fail('receipt');
  if (raw.operation !== 'read') fail('receipt');

  if (raw.status === 'unavailable' || raw.status === 'not_included') {
    assertExactKeys(raw, Object.freeze(['operation', 'status']), 'receipt');
    return { operation: 'read', status: raw.status };
  }
  if (raw.status !== 'available') fail('receipt');

  assertExactKeys(
    raw, Object.freeze(['operation', 'status', 'handle', 'sourceRef', 'precision']), 'receipt'
  );
  if (!isBoundedString(raw.handle, MAX_HANDLE_LENGTH)) fail('receipt');
  if (!isBoundedString(raw.sourceRef, PLANNING_OUTPUT_LIMITS.maxReasonCodeChars)) fail('receipt');
  if (!PRECISION_SET.has(raw.precision)) fail('receipt');

  // 唯一性：同一次读只能有一个块对得上这个 sourceRef。
  const matches = knowledgeView.blocks.filter((block) => block.sourceRef === raw.sourceRef);
  if (matches.length !== 1) fail('receipt');
  const block = matches[0];
  if (block.precision !== raw.precision) fail('receipt');

  // 句柄必须是**本会话已发布的叶**，且它的 canonical 就是这块正文的候选。
  const privateBlock = admission.blocks.find((item) => item.sourceRef === raw.sourceRef);
  if (privateBlock === undefined) fail('receipt');
  const records = scope.entriesByCanonical.get(privateBlock.candidateId);
  if (records === undefined || records.length !== 1) fail('receipt');
  if (records[0].handle !== raw.handle) fail('receipt');
  if (records[0].precision !== raw.precision) fail('receipt');

  return {
    operation: 'read',
    status: 'available',
    handle: raw.handle,
    sourceRef: raw.sourceRef,
    precision: raw.precision
  };
}

/** expand 回执 → 闭合联合。 */
function requireExpandReceipt(raw, { expansion, scope }) {
  if (!isPlainObject(raw)) fail('receipt');
  if (raw.operation !== 'expand') fail('receipt');

  if (raw.status === 'unavailable') {
    assertExactKeys(raw, Object.freeze(['operation', 'status']), 'receipt');
    return { operation: 'expand', status: 'unavailable' };
  }
  if (raw.status !== 'expanded') fail('receipt');

  assertExactKeys(raw, Object.freeze(['operation', 'status', 'handle']), 'receipt');
  if (!isBoundedString(raw.handle, MAX_HANDLE_LENGTH)) fail('receipt');

  // 展开的必须是一个**已发布的货架**，并且真的在本次返回的目录里开出一个面板。
  const isShelf = scope.cardByHandle.has(raw.handle)
    && !isPublishedEntryHandle(scope, raw.handle);
  if (!isShelf) fail('receipt');
  const panels = expansion.catalogView.panels;
  if (!Array.isArray(panels) || !panels.some((panel) => panel.parent === raw.handle)) {
    fail('receipt');
  }

  return { operation: 'expand', status: 'expanded', handle: raw.handle };
}

// =============================================================================
// projectPlanningInput
// =============================================================================

/**
 * 把一次**真实**核心结果投影成模型输入。
 *
 * @returns {{inputView: object, invocation: object}}
 */
export function projectPlanningInput(input) {
  assertClosedInput(input, INPUT_KEYS, 'input');
  const { protocol, session, base, catalogSource, material, counterSnapshot } = input;

  const protocolOf = requireProtocol(protocol);
  const scope = requireOpenSession(session);
  const baseOf = requireBase(base);
  const counters = requireCounters(counterSnapshot, protocolOf);
  const catalogOf = requireCatalog({ catalogSource, protocol: protocolOf, scope });
  const prepared = requireMaterial({ material, protocol: protocolOf, scope });

  const { knowledgeView, admission } = prepared;
  const catalogViewId = scope.catalogViewId;

  const built = protocolOf === PROTOCOL_STEP_ONE
    ? buildStepOneView({ base: baseOf, catalog: catalogOf, counters, knowledgeView, admission, prepared, scope })
    : buildStepTwoView({
      base: baseOf, catalog: catalogOf, counters, knowledgeView, admission, prepared, scope, catalogViewId
    });

  const invocation = {
    schemaVersion: INVOCATION_VERSION,
    protocol: protocolOf,
    namespace: scope.namespace,
    sessionSeq: scope.sessionSeq,
    currentViewSeq: scope.currentViewSeq,
    catalogViewId,
    knowledgeViewId: knowledgeView.viewId,
    callSeq: admission.callSeq,
    phase: scope.phase,
    receiverRole: scope.receiverRole,
    roleBindingId: scope.roleBindingId,
    // 只复制**已核对**的私有材料，不复制整个 admission。
    binding: deepCopy(admission.binding),
    resourceStamp: deepCopy(admission.resourceStamp),
    // 对**实际返回的** inputView 求摘要：不是 request body 摘要、不是 planHash、
    // 不是权限签名。
    inputDigest: digestOrFail(built.view, 'input'),
    sourceRefs: built.sourceRefs
  };

  // 外层一次深冻结就够：`deepFreeze` 是**递归**的，所以它连 `invocation` 一起冻上。
  // 不写 `{ inputView: deepFreeze(...), invocation: deepFreeze(...) }` 那种双层——
  // 多出来的那一层是死代码，而且会让"只冻了一层"的缺陷在变异扫描里看不出来
  // （删掉内层，外层照样把它冻住，于是变异存活，看起来像测试缺口）。
  return deepFreeze({ inputView: built.view, invocation });
}

/**
 * step-1：旧八键，**兼容而不放宽**。
 *
 * `catalog` 只取扁平叶；`knowledge` 从本次安全块**整体重建**，句柄由
 * `admission.candidateId → session.handleMap` 唯一确定；`sourceRef` 改写成
 * `kb:N` 别名（旧 schema 的 `sourceRef` 校验不接受 `s.1` 里的点）。
 */
function buildStepOneView({ base, catalog, counters, knowledgeView, admission, prepared, scope }) {
  const knowledge = [];
  const sourceRefs = [];
  const handleBySourceRef = new Map();

  for (let index = 0; index < knowledgeView.blocks.length; index += 1) {
    const block = knowledgeView.blocks[index];
    const privateBlock = admission.blocks[index];

    // 唯一确定的已发布叶：0 条（未发布）或 >1 条（多映射）都是技术合同错误。
    // **绝不**根据标题/ID 字符串"猜一个看起来对的句柄"，也绝不偷偷发布一个。
    const records = scope.entriesByCanonical.get(privateBlock.candidateId);
    if (records === undefined || records.length !== 1) fail('legacy_handle');
    const record = records[0];

    // 对拍：已发布精度与本次块精度必须一致。
    if (record.precision !== block.precision) fail('legacy_handle');

    // 句柄必须真的在这个 step-1 提供者的**完整安全叶集合**里，否则模型收到的是
    // 一个它看不见卡片的句柄。
    const card = catalog.entries.find((entry) => entry.handle === record.handle);
    if (card === undefined) fail('catalog');

    const modelRef = `${LEGACY_REF_PREFIX}${index + 1}`;
    knowledge.push({
      handle: record.handle,
      text: block.text,
      precision: block.precision,
      sourceRef: modelRef
    });
    sourceRefs.push({ coreRef: block.sourceRef, modelRef });
    handleBySourceRef.set(block.sourceRef, record.handle);
  }

  // `lastRead`：available 的正文只能来自**本次** modelResult.sourceRef 对应的唯一块。
  let lastRead = null;
  if (prepared.lastAccess !== null) {
    if (prepared.lastAccess.status === 'available') {
      const block = knowledgeView.blocks.filter(
        (item) => item.sourceRef === prepared.lastAccess.sourceRef
      );
      if (block.length !== 1) fail('receipt');
      if (block[0].precision !== prepared.lastAccess.precision) fail('receipt');
      const handle = handleBySourceRef.get(prepared.lastAccess.sourceRef);
      if (handle === undefined) fail('receipt');
      if (handle !== prepared.lastAccess.handle) fail('receipt');
      lastRead = {
        status: 'available',
        handle,
        text: block[0].text,
        precision: block[0].precision
      };
    } else {
      // 核心的 unavailable / not_included 在旧协议里合并成同一个回执，
      // 且**不带**上一次的 text/handle/内部原因。
      lastRead = { status: 'unavailable' };
    }
  }

  const view = {
    input: base.input,
    initialIntent: base.initialIntent,
    stateView: base.stateView,
    catalog: catalog.entries,
    knowledge,
    lastRead,
    step: counters.step,
    remainingReads: counters.remainingRead
  };

  return { view, sourceRefs };
}

/**
 * step-2：原生八键。
 *
 * `catalog` 是目录视图（viewId + panels + 目录侧 limits），`knowledge` 是**本次装配**
 * 的材料（viewId + blocks），`lastAccess` 是本次核心回执。三者的 identity **不要求相等**：
 * 目录视图标记"目录发布到第几页"，知识视图关联"这次装配了哪些材料"。
 */
function buildStepTwoView({
  base, catalog, counters, knowledgeView, admission, prepared, scope, catalogViewId
}) {
  const knowledge = knowledgeView.blocks.map((block) => ({
    sourceRef: block.sourceRef,
    slot: block.slot,
    role: block.role,
    text: block.text,
    precision: block.precision
  }));
  const sourceRefs = knowledgeView.blocks.map((block) => ({
    coreRef: block.sourceRef,
    modelRef: block.sourceRef
  }));

  // step-2 的 knowledge 不要求叶被登记进导航（Push 未登记也照样能投影正文），
  // 但**句柄唯一性**仍然要成立：同一 canonical 两条已发布叶，模型无法确定该引用哪一个。
  for (let index = 0; index < knowledgeView.blocks.length; index += 1) {
    const privateBlock = admission.blocks[index];
    const records = scope.entriesByCanonical.get(privateBlock.candidateId);
    if (records !== undefined && records.length > 1) fail('legacy_handle');
  }

  const view = {
    input: base.input,
    initialIntent: base.initialIntent,
    stateView: base.stateView,
    catalog: {
      schemaVersion: CATALOG_VIEW_VERSION,
      catalogViewId,
      panels: catalog.panels,
      limits: {
        remainingExpand: counters.remainingExpand,
        remainingRead: counters.remainingRead,
        maxHandlesPerOperation: counters.maxHandlesPerOperation
      }
    },
    knowledge: { viewId: knowledgeView.viewId, blocks: knowledge },
    lastAccess: prepared.lastAccess,
    step: counters.step,
    limits: {
      remainingExpand: counters.remainingExpand,
      remainingRead: counters.remainingRead,
      remainingCalls: counters.remainingCalls,
      maxFinalSelections: counters.maxFinalSelections,
      maxHandlesPerOperation: counters.maxHandlesPerOperation
    }
  };

  return { view, sourceRefs };
}

// =============================================================================
// projectPlanningReply
// =============================================================================

/**
 * 把**已经规范化**的回复投影成内部命令。
 *
 * ## 输入必须是规范化的 DTO
 *
 * `normalizedStep` 的来源是 O-06/K-10 的唯一外层 `normalizePlanningStep`（step-1）
 * 或 K-10 的 step-2 分支。本模块**不**解析 JSON、不判 token、不复刻外层 parser——
 * 那正是"第二个 step-2 解析器"的开头。它只检查**自己消费的那几个分支/键**，
 * 然后逐字段构造输出（绝不 `...normalizedStep` 透传）。
 *
 * ## 命令不等于授权
 *
 * 产出一条 `read` 命令**不**代表这个句柄可读、有额度、披露获准。Controller 还要
 * 先验阶段、freshness、剩余额度再执行；`ready` 更要先 seal、再交给同一个 K-08。
 * 本模块在原理上不执行任何工具。
 */
export function projectPlanningReply(input) {
  assertClosedInput(input, REPLY_INPUT_KEYS, 'input');
  const { protocol, session, invocation, normalizedStep } = input;

  const protocolOf = requireProtocol(protocol);
  const scope = requireOpenSession(session);
  const verified = requireInvocation(invocation, protocolOf, scope);
  const catalogViewId = verified.catalogViewId;

  if (!isPlainObject(normalizedStep)) fail('step');
  const kind = normalizedStep.kind;
  const branchKeys = protocolOf === PROTOCOL_STEP_ONE
    ? STEP_ONE_REPLY_KEYS
    : STEP_TWO_REPLY_KEYS;
  if (typeof kind !== 'string' || !Object.hasOwn(branchKeys, kind)) fail('step');
  assertExactKeys(normalizedStep, branchKeys[kind], 'step');

  if (kind === 'read') {
    const handle = requireHandle(normalizedStep.handle);
    return commandOf('read', { kind: 'read', catalogViewId, handle });
  }

  if (kind === 'expand') {
    const handle = requireHandle(normalizedStep.handle);
    return commandOf('expand', { kind: 'expand', catalogViewId, handle });
  }

  if (kind === 'access') {
    // step-2 的单操作请求：内层复用 K-02 的 `normalizeAccessRequest`（唯一实现）。
    const request = normalizeAccessRequest(normalizedStep.request);
    // 模型回填的目录视图必须**同时**等于本次 invocation 与当前 session 的目录视图。
    // 不等就拒，绝不"自动替换成当前 view"。
    if (request.catalogViewId !== catalogViewId) fail('step');
    if (request.catalogViewId !== scope.catalogViewId) fail('step');
    if (request.read.length === 1) {
      return commandOf('read', { kind: 'read', catalogViewId, handle: requireHandle(request.read[0]) });
    }
    return commandOf('expand', {
      kind: 'expand', catalogViewId, handle: requireHandle(request.expand[0])
    });
  }

  if (kind === 'ready') {
    // step-2 的 ready 由模型回填 catalogViewId；step-1 的 ready 没有这个字段，
    // 视图由宿主按 invocation 附加——不能把后者说成"模型回显证明"。
    if (protocolOf === PROTOCOL_STEP_TWO) {
      if (normalizedStep.catalogViewId !== catalogViewId) fail('step');
    }
    const intent = requireIntent(normalizedStep.intent);
    const goal = requireGoal(normalizedStep.goal);
    const picks = requirePicks(normalizedStep.picks);
    const remaining = requireRemaining(normalizedStep.remaining);
    return commandOf('ready', { kind: 'ready', catalogViewId, intent, goal, picks, remaining });
  }

  // unable：模型没有可执行提案。内部命令仍附本次 invocation 视图。
  const reasonCode = requireReasonCode(normalizedStep.reasonCode);
  const goal = requireGoal(normalizedStep.goal);
  const remaining = requireRemaining(normalizedStep.remaining);
  return commandOf('unable', { kind: 'unable', catalogViewId, reasonCode, goal, remaining });
}

/**
 * 按 `COMMAND_KEYS` **白名单构造**一条命令。
 *
 * `pool` 是本次分支算出来的全部候选字段；出去的只有声明过的那几个键。
 * 这不是"事后自检"——**键集合是唯一事实来源**，构造本身由它驱动：
 *
 * - 白名单里加一个键，而 `pool` 没给 → `fail('step')`，不是悄悄少一个字段；
 * - 白名单里删一个键 → 命令真的缺那个字段，下游立刻炸；
 * - `pool` 里多出来的东西（比如有人把 `...normalizedStep` 塞进候选）
 *   根本不会被复制出去，所以"透传"在结构上就不可能发生。
 */
function commandOf(branch, pool) {
  const command = {};
  for (const key of COMMAND_KEYS[branch]) {
    if (!Object.hasOwn(pool, key)) fail('step');
    command[key] = pool[key];
  }
  return deepFreeze(command);
}

/**
 * invocation 与当前作用域的对拍。
 *
 * 顺序是合同：先协议，再会话/角色/资源作用域，最后才是模型带来的东西。
 * 不在旧/新会话之间找"差不多"的 handle——那会把一次越权引用伪装成一次正常重试。
 */
function requireInvocation(invocation, protocol, scope) {
  assertClosedInput(invocation, INVOCATION_KEYS, 'input');
  if (invocation.schemaVersion !== INVOCATION_VERSION) fail('invocation');
  if (invocation.protocol !== protocol) failInvocation();

  if (invocation.namespace !== scope.namespace) failInvocation();
  if (invocation.sessionSeq !== scope.sessionSeq) failInvocation();
  if (invocation.currentViewSeq !== scope.currentViewSeq) failInvocation();
  if (invocation.phase !== scope.phase) failInvocation();
  if (invocation.receiverRole !== scope.receiverRole) failInvocation();
  if (invocation.roleBindingId !== scope.roleBindingId) failInvocation();

  if (!isPlainObject(invocation.binding) || !isPlainObject(invocation.resourceStamp)) {
    failInvocation();
  }
  if (digestOrFail(invocation.binding, 'invocation')
    !== digestOrFail(scope.binding, 'invocation')) failInvocation();
  if (digestOrFail(invocation.resourceStamp, 'invocation')
    !== digestOrFail(scope.resourceStamp, 'invocation')) failInvocation();

  if (invocation.catalogViewId !== scope.catalogViewId) failInvocation();

  if (!isPositiveSafeInteger(invocation.callSeq)) fail('invocation');
  if (!isBoundedString(invocation.knowledgeViewId, MAX_VIEW_ID_LENGTH)) fail('invocation');
  if (invocation.knowledgeViewId
    !== `k.${scope.namespace}.${scope.sessionSeq}.p.${invocation.callSeq}`) fail('invocation');

  if (!isDigest(invocation.inputDigest)) fail('invocation');
  if (!Array.isArray(invocation.sourceRefs)) fail('invocation');
  for (const pair of invocation.sourceRefs) {
    if (!isPlainObject(pair)) fail('invocation');
    assertExactKeys(pair, Object.freeze(['coreRef', 'modelRef']), 'invocation');
    if (!isNonEmptyString(pair.coreRef) || !isNonEmptyString(pair.modelRef)) fail('invocation');
  }

  return { catalogViewId: invocation.catalogViewId };
}

function requireHandle(value) {
  if (!isBoundedString(value, MAX_HANDLE_LENGTH)) fail('step');
  return value;
}

function requireIntent(raw) {
  if (!isPlainObject(raw)) fail('step');
  assertExactKeys(raw, Object.freeze(['kind']), 'step');
  if (!INTENT_KIND_SET.has(raw.kind)) fail('step');
  return { kind: raw.kind };
}

function requireGoal(value) {
  if (!isBoundedString(value, PLANNING_OUTPUT_LIMITS.maxGoalChars)) fail('step');
  return value;
}

function requireReasonCode(value) {
  if (!isBoundedString(value, PLANNING_OUTPUT_LIMITS.maxReasonCodeChars)) fail('step');
  if (!REASON_CODE_SET.has(value)) fail('step');
  return value;
}

function requirePicks(raw) {
  if (!Array.isArray(raw)) fail('step');
  if (raw.length > PLANNING_OUTPUT_LIMITS.maxPicks) fail('step');
  return raw.map((pick) => {
    if (!isPlainObject(pick)) fail('step');
    assertExactKeys(pick, Object.freeze(['handle', 'slot', 'reason']), 'step');
    if (!isBoundedString(pick.handle, MAX_HANDLE_LENGTH)) fail('step');
    if (!SLOT_SET.has(pick.slot)) fail('step');
    // `reason` 是**模型自由文本**：本模块原样保留，因为 K-08 会把它关进私有审计、
    // 给 proposal 的永远只有固定字面量 `planner_selected`。这里既不解释也不外发。
    if (!isBoundedString(pick.reason, PLANNING_OUTPUT_LIMITS.maxReasonChars)) fail('step');
    return { handle: pick.handle, slot: pick.slot, reason: pick.reason };
  });
}

function requireRemaining(raw) {
  if (!Array.isArray(raw)) fail('step');
  if (raw.length > PLANNING_OUTPUT_LIMITS.maxRemainingItems) fail('step');
  return raw.map((item) => {
    if (!isBoundedString(item, PLANNING_OUTPUT_LIMITS.maxRemainingChars)) fail('step');
    return item;
  });
}

/**
 * U-1a：legacy 路径的「非执行声明」纯合同。
 *
 * 依据：`docs/codex-spec-unable-exit-20261102.md` §2（设计）与 §4.1（本卡）。
 * 用户裁决：`docs/decision-log.md` D-0053。
 *
 * ## 这个模块存在的理由
 *
 * 真实模型 6 条样本里 2 条失败，根因**不是模型判断错**，而是宿主没有「我做不到」的
 * 合法出口：
 *
 * | 输入 | 模型做的事 | 当时它能报的 |
 * |---|---|---|
 * | 「我问问看守」 | 认出玄关里没有看守 | 非法动作名 |
 * | 「我把这个女人拿下了」 | 拒绝编造人物 | `none`（同样非法） |
 *
 * 这两次判断都是**对**的。缺的是一个能把"我不打算执行"说清楚的形状。本模块就定义
 * 那个形状——**只定义形状**。
 *
 * ## 只做一件事
 *
 * ```text
 * normalizeUnableExit(raw, { maxOutputChars, requireProof })
 *   -> 冻结的 { kind, reasonCode, goal, remaining, planHash? }
 * ```
 *
 * 不接宿主、不改 adapter、不碰 turn-outcome、不碰叙述、不写状态、不调内核。
 * 宿主怎么接它（U-1e）、adapter 怎么产出它（U-1b）、O-03 怎么分类它（U-1c）、
 * 反馈怎么交付（U-1d）都是别人的卡。
 *
 * ## 为什么不新增内核动作、不扩展 intent.kind
 *
 * 那两条路都会**扩大能力面**：把 `unable` 塞进动作目录等于给内核添一个动作，
 * 把 `unable` 加进 `intent.kind` 等于让一次意图分类就跳过装配。本模块两条都不走：
 * `kind:'unable'` 是**提案层的退出**，不是动作、不是意图、不产生世界效果。
 * 所以这里也读不到、写不到任何动作或意图枚举。
 *
 * ## 语义位置：时间由宿主决定（D-0053），本卡不实现也不禁止
 *
 * 这是本卡最需要说清楚的一处**规格张力**：
 *
 * - 规格 §2.5 的推荐是「零世界时间」，理由是此刻还没有建立可执行的尝试；
 * - **D-0053（用户裁决，confirmed）说的是「`unable` 消耗游戏内时间」**。
 *
 * 按最新裁决执行：**时间会走**。但本卡是纯合同、不实现时间消耗，所以本模块采取的
 * 立场是**时间中立**——
 *
 * 1. 声明里**没有**任何时间字段，也不宣称"零时间"。模型不可能借 `unable` 声明
 *    "我等了一会儿""时间没动""这一回合不算数"（那些键会被直接拒，见
 *    `UNABLE_EXIT_TIME_KEYS`）。
 * 2. 时间归属写进 `UNABLE_EXIT_SEMANTICS.elapsedTimeOwner === 'host'`：**由宿主在
 *    效果层决定**。U-1e 按 D-0053 推进时间时，不需要改这个模块。
 *
 * 换句话说：本模块**留出**了正确的语义位置（"时间是宿主的，声明里没有"），
 * 而**没有替宿主选**到底是 0 秒还是 1 回合。选哪个都不需要动合同。
 *
 * ## 语义位置：技术故障**不能**被表达成 unable（D-0053 第 2 条）
 *
 * D-0053 第 2 条允许技术故障时给固定提示。那要求两件事在数据上是分开的：
 *
 * - `reasonCode` 的三个值**全部**是"世界内做不到"（缺信息 / 目标未解决 / 能力缺口）；
 * - 技术故障（`model_error`、`timeout`、`permission_denied`、`not_found`、`none`、
 *   `wait`、HTTP 状态码……）**不是**这个枚举的成员，也进不了这个形状。
 *
 * 所以"模型说世界做不到"和"系统坏了"永远不会长得一样：前者有声明、有报告、有非空
 * 正文；后者只有技术错误码。`UNABLE_EXIT_SEMANTICS.technicalFailure` 把这条写成
 * 可读的常量，测试逐项打。
 *
 * ## 与 planning 的关系：**共用**，不复制
 *
 * 核心四字段原样交 `normalizePlanningStep`，`protocol` **写死**
 * `planning-step-1`。原因枚举、长度限制、聚合预算全部来自那个合同——
 *
 * - 枚举是**同一个冻结数组**（`UNABLE_EXIT_SEMANTICS.reasonCodes` 与
 *   `UNABLE_REASON_CODES` 是**同一引用**，不是副本）；
 * - 校验是**同一次调用**，不是第二套规则。
 *
 * 复制一份值表的后果是两份枚举慢慢漂移，而所有测试仍然通过。这里刻意让它不可能。
 *
 * ## 为什么 protocol 写死
 *
 * §4.1 明文要求"显式固定 `protocol:'planning-step-1'`"。K-10 之后 `normalizePlanningStep`
 * 的 `protocol` 省略时也是 step-1，但**依赖省略**是危险的：将来默认值一改，本模块会
 * 静默切到 step-2 的 `access/ready/unable` 联合上——那是个多出 `catalogViewId`/`request`
 * 的形状。所以这里显式传常量，并且**拒绝**调用方通过 options 选择协议
 * （`protocol` 出现在 options 里就是 `options` 错误）。
 */

import { ContractError } from '../src/validate.mjs';
import {
  normalizePlanningStep,
  PLANNING_STEP_SCHEMA_VERSION,
  UNABLE_REASON_CODES
} from './planning-contract.mjs';

// ===========================================================================
// 公开常量：给 U-1b / U-1c / U-1e 读，不给它们复制
// ===========================================================================

/**
 * 本合同的协议号。
 *
 * 只用于**可信调用参数**（U-1b 的 `decisionProtocol`、U-1d 的
 * `presentationProtocol` 是**另外**两个号，不要混）。**绝不**从模型响应或玩家输入
 * 里读它来决定用哪个解析器。
 */
export const UNABLE_EXIT_PROTOCOL = 'legacy-unable-exit-1';

/** 核心四键：**必需**，一个不能少。 */
export const UNABLE_EXIT_DECLARATION_KEYS = Object.freeze([
  'kind', 'reasonCode', 'goal', 'remaining'
]);

/**
 * 唯一允许的第五个键。
 *
 * 它是**绑定证明**，不是世界效果：宿主用它确认"这个决定绑定的是本次前置计划"。
 * 所以它不进叙述、不进世界状态，也不计入模型的输出账（见下面 `normalizeUnableExit`
 * 里关于计量单位的说明）。
 */
export const UNABLE_EXIT_PROOF_KEY = 'planHash';

/**
 * 声明里**永远**不该出现的键，以及为什么。
 *
 * 前四组是规格 §2.2 的互斥规则。后两组是本卡的**语义位置**（D-0053）：
 * 时间与效果属于宿主，模型借声明去谈它们就是把提议升级成事实。
 *
 * 这里单独列出（而不是一个泛泛的"只允许这几个键"）是为了让 U-1e 的日志诊断有话可说。
 */
export const UNABLE_EXIT_FORBIDDEN_KEYS = Object.freeze([
  // 执行提案：unable **不是**动作的别名
  'actionType', 'params', 'action', 'effects', 'result', 'toolResult',
  'receipt', 'committed', 'authorized', 'permissions', 'permission',
  'dispatch', 'state', 'index', 'envelope', 'actorId', 'trace',
  // 规划内部：分支之间不许混合
  'intent', 'picks', 'catalogViewId', 'request', 'step', 'limits',
  // 自报协议：模型没有选择解析器的能力
  'protocol', 'schemaVersion', 'kindVersion',
  // 正文：叙述是另一个组件的职责
  'text', 'narration', 'body', 'prose'
]);

/**
 * 时间/效果类键。**单独一组**，因为它们的拒绝理由和上面不同：
 *
 * 不是"越权执行"，而是"这一层不决定时间与效果"。D-0053 说 `unable` 消耗游戏内时间，
 * 那个决定发生在**宿主的效果层**；模型在声明里写 `elapsedApplied:true/false` 都会
 * 把一次声明变成一次世界断言。
 */
export const UNABLE_EXIT_TIME_KEYS = Object.freeze([
  'elapsed', 'elapsedApplied', 'elapsedSeconds', 'durationSeconds',
  'clock', 'turn', 'tick', 'worldTime', 'timeAdvanced', 'advanced'
]);

/**
 * 本合同的**语义归属表**。全部是常量，没有逻辑。
 *
 * U-1e 用它写报告（`worldReasonVerified:false`、`hostDecision`、时间处理），
 * 不必再猜一遍语义，也不必在宿主里硬写字面量。
 */
export const UNABLE_EXIT_SEMANTICS = Object.freeze({
  protocol: UNABLE_EXIT_PROTOCOL,

  /** 只表达"世界内做不到"。D-0053 第 2 条：技术故障不走这个枚举。 */
  reasonDomain: 'world',

  /** 技术故障**不是**本合同的成员，也不产生非执行声明。 */
  technicalFailure: 'not_expressible',

  /**
   * 原因枚举的**唯一来源**：与 `planning-contract.mjs` 的导出是**同一引用**。
   * 不是副本——副本会漂移。
   */
  reasonCodes: UNABLE_REASON_CODES,

  /** 模型理由是**声明**，不是世界裁决。报告里恒为 false，不因文本合理就改。 */
  worldReasonVerified: false,

  /**
   * 模型声明本身**没有**世界效果；派发与时间都由宿主决定。
   *
   * `elapsedTimeOwner:'host'` 是 D-0053 的落点：本模块不实现、也不禁止时间消耗。
   */
  dispatchOwner: 'host',
  elapsedTimeOwner: 'host'
});

/** 核心四键的集合视图（模块私有，不导出：导出集合容易被人拿去当第二份枚举用）。 */
const DECLARATION_KEY_SET = new Set(UNABLE_EXIT_DECLARATION_KEYS);
const FORBIDDEN_KEY_SET = new Set([
  ...UNABLE_EXIT_FORBIDDEN_KEYS,
  ...UNABLE_EXIT_TIME_KEYS
]);

// ===========================================================================
// 错误：每条都不拼接任何不可信文本
// ===========================================================================

const OUTPUT = 'rph_unable_invalid';
const PROOF = 'rph_plan_proof_invalid';
const TURN_FAILED = 'rph_turn_failed';

/**
 * 声明形状/内容错误。
 *
 * detail 恒为 `'output'`：**不**拼句柄、不拼原因文本、不拼未知键名。
 * 这条错误会进日志、也可能被回显，拼进模型数据就等于给它一条回显通道。
 */
function failOutput() {
  throw new ContractError(OUTPUT, 'output');
}

/** 可信 options 错误（缺失、类型错、多出未知键）。 */
function failOptions() {
  throw new ContractError(OUTPUT, 'options');
}

/**
 * 证明错误。**本模块不判断 hash 是否匹配**——预期值只有宿主有。
 * 这里只判断"该不该有一个非空字符串证明"。
 */
function failProof() {
  throw new ContractError(PROOF, 'planHash');
}

/** 单次聚合输出超限。与宿主的 `rph_turn_failed/output_budget` 同一个码。 */
function failBudget() {
  throw new ContractError(TURN_FAILED, 'output_budget');
}

// ===========================================================================
// 严格读值：不接受 JSON 里不可能出现的东西
// ===========================================================================

/**
 * 普通对象：原型是 `Object.prototype` 或 `null`，不是数组、不是类实例。
 *
 * 规格要求 raw 是"JSON 形态普通对象"。`Date`、`Map`、类实例都不是 JSON 形态，
 * 放进来只会让后面每一步都要额外防着它们。
 */
function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  if (Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isPositiveSafeInteger(value) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

/**
 * 读一个**自有、可枚举、数据**属性；**从不触发 getter**。
 *
 * 为什么不用 `object[key]`：
 *
 * | 输入 | `object[key]` 的后果 |
 * |---|---|
 * | getter | 在**我们的校验路径里**跑不可信代码，可能改状态、可能抛任意异常（TOCTOU） |
 * | 非枚举自有键 | `Object.keys` 看不见，但它真实存在且能承载含义 |
 * | 稀疏数组的洞 | 返回 `undefined`，看起来"字段在"，实际没有 |
 *
 * 缺键、accessor、非枚举三种情况统一抛固定的 output 错误。
 */
function readDataProperty(object, key, failFn) {
  const descriptor = Object.getOwnPropertyDescriptor(object, key);
  if (descriptor === undefined) failFn();
  if (!Object.hasOwn(descriptor, 'value')) failFn(); // accessor：不调用，直接拒
  if (descriptor.enumerable !== true) failFn();
  return descriptor.value;
}

/** 取全部自有键；symbol 键、accessor、非枚举一律拒。返回键名数组。 */
function ownKeysOf(value, failFn) {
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

/**
 * 把数组验成"密集、只有索引、元素是数据属性"，返回**新数组**（值已取出）。
 *
 * `remaining` 用它：既拿到深拷贝（要求"不改变输入"），又不让一个塞了 getter 的
 * 数组在我们拷贝的过程里跑一遍代码。
 */
function denseArrayOf(value, failFn) {
  if (!Array.isArray(value)) failFn();
  const { length } = value;
  let indexed = 0;
  for (const key of Reflect.ownKeys(value)) {
    if (key === 'length') continue; // 数组固有属性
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
    items.push(readDataProperty(value, String(position), failFn));
  }
  return items;
}

// ===========================================================================
// 公开入口
// ===========================================================================

/**
 * 把模型的一次「非执行声明」规范化成冻结的纯数据。
 *
 * ## 顺序（与宿主 §2.4 的接纳顺序一致）
 *
 * 1. **options**：两个都必填、都不给默认值。
 * 2. **精确形状**：普通对象、`kind` 恰为 `'unable'`、键集合 ⊆ 四核心 + `planHash`。
 *    先验形状再谈内容——"多一个键"不能靠自然语言猜意图蒙混过去。
 * 3. **证明**：`requireProof` 决定要不要有、以及非法值报哪个码。
 * 4. **核心四字段**：交 `normalizePlanningStep`（step-1，写死），共用枚举与限制。
 *
 * ## 计量单位：核心四字段，不是五键
 *
 * 聚合预算由 `normalizePlanningStep` 对**核心四字段**计算，`planHash` **不计入**。
 * 这不是漏了，是刻意的：
 *
 * - 宿主 §2.4 第 4 步是 `charge(core)`——**累计账本的计量单位就是 core**；
 * - `planHash` 是宿主提供的**逐字回显证明**，不是模型撰写的内容，扣它的字符等于
 *   对一条协议回执收费；
 * - 它的长度由**宿主侧的 proof 相等比较**约束，而不是由内容预算约束。
 *
 * 所以这里只有**一次**预算判断，且就在规划合同里——不另设第二套预算。若将来要求
 * proof 也进预算，那是规格变更，不该在实现里悄悄加一条。
 *
 * ## 不做的事
 *
 * - 不补默认 `reasonCode`：未知值就是错误，不"猜一个最接近的"；
 * - 不修剪 `goal`、不去重 `remaining`、不排序、不改写 Unicode；
 * - 不插入"目标不存在"之类的解释：那是世界断言，模型无权做，本模块更无权代做；
 * - 不比较 `planHash` 与任何预期值：预期值只有宿主有；
 * - 不读 `state` / `index` / 模型 / 文件 / 网络 / 时钟。本函数是纯的。
 *
 * @param {object} raw 模型输出：`{kind:'unable', reasonCode, goal, remaining, planHash?}`
 * @param {object} options
 * @param {number} options.maxOutputChars 单次聚合上限（正安全整数）
 * @param {boolean} options.requireProof 是否要求 own 非空 `planHash`
 * @returns {object} 冻结的 `{kind, reasonCode, goal, remaining, planHash?}`
 */
export function normalizeUnableExit(raw, options) {
  // --- 1. 可信 options ---------------------------------------------------
  //
  // 两个都**必须显式给**。不给默认值：默认值会把"调用方忘了配置"变成"用一个猜的上限"。
  if (!isPlainObject(options)) failOptions();
  const optionKeys = ownKeysOf(options, failOptions);
  // 精确两键。**多一个就拒**——特别是 `protocol`：协议由本模块写死，调用方无权选择。
  // 允许 `protocol` 从 options 进来，就等于把"用哪版解析器"变成外部输入。
  if (optionKeys.length !== 2) failOptions();
  for (const key of optionKeys) {
    if (key !== 'maxOutputChars' && key !== 'requireProof') failOptions();
  }
  const maxOutputChars = readDataProperty(options, 'maxOutputChars', failOptions);
  const requireProof = readDataProperty(options, 'requireProof', failOptions);
  if (!isPositiveSafeInteger(maxOutputChars)) failOptions();
  if (typeof requireProof !== 'boolean') failOptions();

  // --- 2. 精确形状 -------------------------------------------------------
  if (!isPlainObject(raw)) failOutput();
  const rawKeys = ownKeysOf(raw, failOutput);

  // `kind` **必须**是 `'unable'`，且必须由本模块自己判。
  //
  // 不能交给 `normalizePlanningStep`：step-1 的合法分支里还有 `read`/`ready`，
  // 一份 `{kind:'ready',...}` 在那里是**合法**的。那样 `unable` 就成了
  // "任何一种规划输出"的别名，正是规格 §3.2 第 1 条禁止的事。
  const kind = readDataProperty(raw, 'kind', failOutput);
  if (kind !== 'unable') failOutput();

  // 只允许四核心 + 可选 `planHash`。未知键**不是**"过滤掉继续"，是拒绝：
  // 静默删键会让模型以为它说了什么、程序什么都没说。
  let hasProofKey = false;
  for (const key of rawKeys) {
    if (DECLARATION_KEY_SET.has(key)) continue;
    if (key === UNABLE_EXIT_PROOF_KEY) { hasProofKey = true; continue; }
    if (FORBIDDEN_KEY_SET.has(key)) failOutput();
    failOutput();
  }
  // 四核心一个都不能少（`readDataProperty` 缺键即抛）。
  for (const key of UNABLE_EXIT_DECLARATION_KEYS) {
    readDataProperty(raw, key, failOutput);
  }

  // --- 3. 证明 -----------------------------------------------------------
  //
  // 本模块**不**判断 hash 是否匹配。它只判断"该不该有一个非空字符串"：
  //
  // | requireProof | 缺失 | 空串 | 非字符串 | 非空字符串 |
  // |---|---|---|---|---|
  // | true  | proof 错 | proof 错 | proof 错 | 通过（等价性仍归宿主） |
  // | false | 通过（输出不带该键） | 通过（原样带出，宿主报错） | **output 错** | 通过 |
  //
  // 严格模式把一切证明问题都报成 `rph_plan_proof_invalid/planHash`，因为此刻"证明"
  // 是硬性要求；宽松模式下一个非字符串只是声明形状坏了，所以报 `output`——adapter
  // 会把它收敛成 `rph_model_invalid/shape`（规格 §2.4 的映射表）。
  let proofValue;
  if (hasProofKey) {
    proofValue = readDataProperty(raw, UNABLE_EXIT_PROOF_KEY, failOutput);
    if (requireProof) {
      if (typeof proofValue !== 'string' || proofValue.length === 0) failProof();
    } else if (typeof proofValue !== 'string') {
      failOutput();
    }
  } else if (requireProof) {
    failProof();
  }

  // --- 4. 核心四字段：交共用规划合同 --------------------------------------
  //
  // `remaining` 先做严格密集拷贝：既满足"不改变输入/深拷贝"，又不执行 getter。
  // 元素类型、项数、单项长度、聚合预算全部留给 `normalizePlanningStep` 判——
  // 这里不复制任何一条规则。
  const core = {
    kind: 'unable',
    reasonCode: readDataProperty(raw, 'reasonCode', failOutput),
    goal: readDataProperty(raw, 'goal', failOutput),
    remaining: denseArrayOf(readDataProperty(raw, 'remaining', failOutput), failOutput)
  };

  let normalizedCore;
  try {
    normalizedCore = normalizePlanningStep(core, {
      // **写死** step-1，不读 options、不读模型。见文件头"为什么 protocol 写死"。
      protocol: PLANNING_STEP_SCHEMA_VERSION,
      maxOutputChars
    });
  } catch (error) {
    // 按 **code + detail** 精确分流，不靠 message 模糊匹配。
    if (error instanceof ContractError) {
      if (error.code === 'rph_planning_invalid') {
        // 只认这一条 detail：单次聚合超限要变成宿主的输出预算码，其余形状/内容
        // 错误一律收成恒定的 `rph_unable_invalid/output`。
        if (error.detail === 'output_budget') failBudget();
        failOutput();
      }
      // 其他 ContractError 理论上到不了这里（options 已经本地验过）。原样透出，
      // 不冒充成声明错误——那样会把一个实现 bug 伪装成模型输出问题。
      throw error;
    }
    failOutput();
  }

  // --- 5. 独立冻结副本 ---------------------------------------------------
  //
  // 键序固定 `{kind, reasonCode, goal, remaining, planHash?}`：报告和日志照着这个顺序
  // 读，不必再排一次。
  const normalized = {
    kind: 'unable',
    reasonCode: normalizedCore.reasonCode,
    goal: normalizedCore.goal,
    // 再拷一层：与中间结果彻底断开（字符串不可变，拷数组就够）。
    remaining: Object.freeze(normalizedCore.remaining.map((item) => item))
  };
  if (hasProofKey) normalized[UNABLE_EXIT_PROOF_KEY] = proofValue;

  return Object.freeze(normalized);
}

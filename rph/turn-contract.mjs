/**
 * O-01：最小 `TurnFrame` 与**封闭**的阶段转移。
 *
 * ## 它解决什么问题
 *
 * 现在「一个回合走到哪一步」只存在于 `runRphTurn` 的**局部变量与 `if` 顺序**里。
 * 于是「这个动作有没有被派发过」「现在还能不能重新派发」「叙述完成了没有」这些问题，
 * 只能靠读代码回答；而且**没法在事后拒绝一次非法转移**——因为根本没有一个「当前阶段」
 * 可以被拒绝。本模块把这件事抽成一个**纯数据 + 纯函数**：
 *
 * ```js
 * const frame = createTurnFrame({ mode: 'legacy', preBinding });
 * const next = transition(frame, { type: 'planning_ready' });
 * ```
 *
 * ## 三条不可让步的性质
 *
 * 1. **派发是一次性的**。`dispatch_started` 原子地把 `attempted` 置真；此后任何
 *    `dispatch_started` 都拒。**即使第一次派发失败**也不重置——引擎一旦被调用过，
 *    本回合就不能再来一次（否则 blocked 会变成"未执行所以重试"）。
 * 2. **`blocked` 不是失败**。引擎返回 `commit:'none'` 仍走 `presenting`：
 *    玩家需要知道"没拿到"，那是一次**正常结束**的回合，不是错误。
 * 3. **终态不可再转移**。`done` / `failed` 之后任何事件一律拒——包括 `stage_failed`。
 *
 * ## 两条"不伪造"的边界
 *
 * - **`committed` 只能由 `dispatch_returned` 携带的引擎回执决定**。事件里任何一个
 *   别的字段（`committed: true`、`ok`、`intent.kind`……）都进不来：事件有**逐类型的
 *   键白名单**，多余的键直接拒。这样"模型自报已提交"在结构上就不可能生效。
 * - **没有通用黑盒**。没有 `context: {}`、没有 `metadata: {}`、没有可执行队列。
 *   帧里只有下面那几个字段，每一个都有明确的写入者与消费者。
 *
 * ## 它**不**做什么（本卡不做，见任务卡 §不做）
 *
 * 不接宿主、不调用模型、不碰引擎、不做 I/O / 时间 / 随机、不存正文、不存计划。
 * 做完之后测试全绿**只证明状态机正确**，不代表编排已经在跑。
 *
 * 依据：`docs/codex-spec-orchestration-steps-20261101.md` §2.2 / §2.3（阶段与错误是两个轴），
 * 任务卡 `docs/tasks/o01-turn-frame-task.md`（阶段/事件枚举以任务卡为准）。
 */

import { ContractError } from '../src/validate.mjs';

/** 阶段：**封闭枚举**。没有「任意阶段字符串」这个口子。 */
export const TURN_PHASES = Object.freeze([
  'planning',     // 转化/规划进行中
  'action_ready', // 已有动作提案，待校验
  'authorized',   // 校验通过、授权通过，待派发
  'dispatching',  // 派发中（**一次性**，进入后 attempted 恒真）
  'presenting',   // 内核已返回（含 blocked），叙述中
  'done',         // 终态
  'failed'        // 终态
]);

/** 终态：之后任何事件都拒。 */
export const TERMINAL_PHASES = Object.freeze(['done', 'failed']);

/** 事件：**封闭枚举**。 */
export const TURN_EVENTS = Object.freeze([
  'planning_ready',
  'planning_stopped',
  'action_checked',
  'authorized',
  'dispatch_started',
  'dispatch_returned',
  'presentation_done',
  'stage_failed'
]);

/** 模式：与 `docs/codex-spec-orchestration-steps-20261101.md` §2.1 的三个名字一致（宿主侧门控是后续卡的事）。 */
export const TURN_MODES = Object.freeze(['legacy', 'controlled-legacy', 'planner-v1']);

const PHASE_SET = new Set(TURN_PHASES);
const EVENT_SET = new Set(TURN_EVENTS);
const MODE_SET = new Set(TURN_MODES);
const TERMINAL_SET = new Set(TERMINAL_PHASES);

/**
 * 转移表：`阶段 → { 事件 → 目标阶段 }`。
 *
 * 写成**数据**而不是 `switch`，是因为这张表本身就是合同：测试可以直接对着它断言
 * 「哪些格子该通、哪些该堵」，读代码的人也不用在控制流里找边界。
 *
 * 两点需要解释的取舍：
 *
 * - `action_checked` 与 `authorized` **都**从 `action_ready` 进 `authorized`。
 *   任务卡把 `action_checked` 注释成「action_ready → 待授权」，但阶段枚举里没有
 *   「待授权」这一档（只有 `authorized`）。两者其实是同一条边的两种输入：
 *   有独立校验步骤时用 `action_checked`，校验与授权一次完成时用 `authorized`。
 *   **进入 `authorized` 之后不再接受这两个事件**（没有自环），所以重复发也会被拒。
 * - 没有自环。`authorized` → `authorized` 不是"转移"，任何重放都会被拒。
 */
const TRANSITIONS = Object.freeze({
  planning: Object.freeze({
    planning_ready: 'action_ready',
    planning_stopped: 'done',
    stage_failed: 'failed'
  }),
  action_ready: Object.freeze({
    action_checked: 'authorized',
    authorized: 'authorized',
    stage_failed: 'failed'
  }),
  authorized: Object.freeze({
    dispatch_started: 'dispatching',
    stage_failed: 'failed'
  }),
  // 注意：这里**没有** `dispatch_started`。一次性派发就是靠"进入 dispatching 之后
  // 这张表里没有回到 dispatching 的边"实现的，不需要额外计数器兜底。
  dispatching: Object.freeze({
    dispatch_returned: 'presenting',
    stage_failed: 'failed'
  }),
  presenting: Object.freeze({
    presentation_done: 'done',
    stage_failed: 'failed'
  }),
  done: Object.freeze({}),
  failed: Object.freeze({})
});

/**
 * 事件的键白名单（**逐类型**）。
 *
 * 这是"不伪造 committed"的落地方式：只有 `dispatch_returned` 能带 `receipt`，
 * 其它事件连这个键都不许有。所以 `{ type:'planning_ready', committed:true }`
 * 会在**形状校验**这一步就被拒，根本走不到赋值语句。
 */
const EVENT_KEYS = Object.freeze({
  planning_ready: Object.freeze(['type']),
  planning_stopped: Object.freeze(['type']),
  action_checked: Object.freeze(['type']),
  authorized: Object.freeze(['type']),
  dispatch_started: Object.freeze(['type']),
  dispatch_returned: Object.freeze(['type', 'receipt']),
  presentation_done: Object.freeze(['type']),
  stage_failed: Object.freeze(['type', 'code', 'detail'])
});

/** 引擎回执里的两种提交结论。`blocked` 是 `none`，**不是**第三种失败。 */
const COMMIT_VALUES = Object.freeze(['committed', 'none']);

function fail(detail) {
  throw new ContractError('rph_turn_contract_invalid', detail);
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
 * 自实现深拷贝（与 `rph/host.mjs` 的同名工具同一条约定：只处理纯数据）。
 *
 * 用自己的一份而不是从 host 引：本模块必须能独立被 import（host 会随并行工作变动，
 * 而且 `turn-contract` 是比 host 更底层的合同）。
 */
function deepCopy(value) {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((item) => deepCopy(item));
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return value;
  const copy = {};
  for (const key of Object.keys(value)) copy[key] = deepCopy(value[key]);
  return copy;
}

/**
 * 建一帧。
 *
 * @param {object} input
 * @param {string} input.mode `legacy` / `controlled-legacy` / `planner-v1`
 * @param {object|null} [input.preBinding] 宿主从可信 state 取到的绑定（原样深拷贝保存）
 * @returns {object} 纯数据帧，可 `structuredClone`
 *
 * 初始阶段固定 `planning`，`attempted:false`、`committed:false`、`outcome:null`、
 * `failure:null`。**没有**任何自由字段：谁想往帧里塞计划/正文/上下文，必须先改这个文件。
 */
export function createTurnFrame({ mode, preBinding = null } = {}) {
  if (!MODE_SET.has(mode)) fail('mode');
  if (preBinding !== null && !isPlainObject(preBinding)) fail('preBinding');
  return {
    mode,
    phase: 'planning',
    preBinding: preBinding === null ? null : deepCopy(preBinding),
    // 派发机会是否已用掉。**只**由 `dispatch_started` 置真，任何事件都不会把它改回 false。
    attempted: false,
    // 引擎是否**真的**提交了。**只**由 `dispatch_returned` 的回执决定。
    committed: false,
    // `null` | `'committed'` | `'blocked'`。与 `committed` 正交：`blocked` 是一次
    // 正常结束（`committed:false` 但**不是**失败），这个字段让"结束方式"可读。
    outcome: null,
    // `null` | `{ code, detail }`。只有 `stage_failed` 会写。
    failure: null
  };
}

/** 帧形状校验：接受深拷贝回来的纯数据，但不接受"少一个字段也算帧"。 */
function assertFrame(frame) {
  if (!isPlainObject(frame)) fail('frame');
  const keys = Object.keys(frame).sort();
  const expected = ['attempted', 'committed', 'failure', 'mode', 'outcome', 'phase', 'preBinding'];
  if (keys.length !== expected.length) fail('frame');
  for (let i = 0; i < expected.length; i += 1) {
    if (keys[i] !== expected[i]) fail('frame');
  }
  if (!MODE_SET.has(frame.mode)) fail('frame');
  if (!PHASE_SET.has(frame.phase)) fail('phase');
  if (typeof frame.attempted !== 'boolean') fail('frame');
  if (typeof frame.committed !== 'boolean') fail('frame');
  if (frame.preBinding !== null && !isPlainObject(frame.preBinding)) fail('frame');
  if (frame.outcome !== null && frame.outcome !== 'committed' && frame.outcome !== 'blocked') {
    fail('frame');
  }
  if (frame.failure !== null) {
    if (!isPlainObject(frame.failure) || !isNonEmptyString(frame.failure.code)) fail('frame');
    if (frame.failure.detail !== null && !isNonEmptyString(frame.failure.detail)) fail('frame');
  }
  // 一致性：`committed` 为真时 `outcome` 必须是 `committed`；反之亦然。
  // 这条不是冗余——它挡住"手工拼一个 committed:true 但 outcome:null 的帧"。
  if (frame.committed !== (frame.outcome === 'committed')) fail('frame');
  return frame;
}

/** 事件形状校验：逐类型键白名单 + 逐类型的值校验。 */
function assertEvent(event) {
  if (!isPlainObject(event)) fail('event');
  if (!EVENT_SET.has(event.type)) fail('event');
  const allowed = EVENT_KEYS[event.type];
  for (const key of Object.keys(event)) {
    if (!allowed.includes(key)) fail('event');
  }
  if (event.type === 'dispatch_returned') {
    // 回执必须**在**，且必须有合法 `toolResult.commit`。缺了就是"不知道该判什么"，
    // 不能默认成 `blocked`，更不能默认成 `committed`。
    if (!Object.hasOwn(event, 'receipt')) fail('receipt');
    const receipt = event.receipt;
    if (!isPlainObject(receipt)) fail('receipt');
    if (!isPlainObject(receipt.toolResult)) fail('receipt');
    if (!COMMIT_VALUES.includes(receipt.toolResult.commit)) fail('receipt');
  }
  if (event.type === 'stage_failed') {
    if (!isNonEmptyString(event.code)) fail('code');
    if (event.detail !== undefined && !isNonEmptyString(event.detail)) fail('detail');
  }
  return event;
}

/**
 * 推进一帧。
 *
 * **纯函数**：返回新对象，入参 `frame` 与 `event` 都不被修改（`frame` 会被整份深拷贝，
 * 连 `preBinding` 都是新的引用——这样调用方误改新帧也不会回灌旧帧）。
 *
 * 拒绝的所有情形都抛 `ContractError('rph_turn_contract_invalid', detail)`：
 *
 * | detail | 情形 |
 * |---|---|
 * | `frame` | 不是帧 / 字段不全 / 自相矛盾（`committed` 与 `outcome` 不一致） |
 * | `phase` | 阶段值不在封闭枚举里 |
 * | `event` | 未知事件名、多余键、事件不是普通对象 |
 * | `receipt` | `dispatch_returned` 缺回执或回执里 `toolResult.commit` 非法 |
 * | `code` / `detail` | `stage_failed` 的失败码/细节非法 |
 * | `transition` | 这一步**不合法**（终态之后、跳跃、重复派发……） |
 *
 * @param {object} frame `createTurnFrame` 的产物（或其深拷贝）
 * @param {object} event `{ type, ... }`
 * @returns {object} 新帧
 */
export function transition(frame, event) {
  assertFrame(frame);
  assertEvent(event);

  const currentPhase = frame.phase;
  const allowed = TRANSITIONS[currentPhase];

  // 终态：**任何**事件都拒，包括 `stage_failed`。这是"终态不可再转移"的唯一实现点。
  if (TERMINAL_SET.has(currentPhase)) fail('transition');

  const nextPhase = allowed[event.type];
  if (nextPhase === undefined) fail('transition');

  const next = deepCopy(frame);
  next.phase = nextPhase;

  if (event.type === 'dispatch_started') {
    // **原子**标记：阶段与 `attempted` 在同一次返回里一起变。
    // 不存在"阶段进了 dispatching 但 attempted 还是 false"的中间态可被观察到。
    next.attempted = true;
  }

  if (event.type === 'dispatch_returned') {
    // `committed` **只**来自这里，且只来自引擎回执。事件上的任何其它字段都在
    // `assertEvent` 的形状校验里被拒了，走不到这一步。
    const commit = event.receipt.toolResult.commit;
    next.committed = commit === 'committed';
    next.outcome = next.committed ? 'committed' : 'blocked';
  }

  if (event.type === 'stage_failed') {
    next.failure = {
      code: event.code,
      detail: event.detail === undefined ? null : event.detail
    };
  }

  return next;
}

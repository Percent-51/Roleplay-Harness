/**
 * O-04：程序控制器 —— 把"阶段推进 + 角色调用守卫 + 一次性派发"收进一个对象，
 * 先用纯 fake 驱动。
 *
 * ## 它是什么，以及它刻意不是什么
 *
 * 它知道三件事：**现在到哪一步**（阶段）、**这一阶段谁能被调**（角色守卫）、
 * **派发机会还剩几次**（一次性）。
 *
 * 它**不知道**第四件事：**世界怎么裁决**。`dispatchOnce` 拿到 handler 就直接调，
 * 返回值它看都不看——不看 `commit`、不看 `blocked`、不看 `event`。把引擎回执翻成
 * "提交了没有"是调用方（以及 O-01 的 `transition`）的事，不是控制器的事。
 *
 * 这条界线不是洁癖。控制器一旦开始解读回执，它就会开始"根据结果决定下一步"，
 * 而本方案的整个前提是**内核是唯一裁决者**。控制器只负责让"第二次派发"在
 * 结构上不可能发生。
 *
 * ## 四条硬性性质
 *
 * 1. **`invokeRole` 不包 `async`**。它直接 `return binding.invoke(args)`。
 *    包一层会改变返回类型（同步值变 Promise），而在有 `await` 的实现里更糟：
 *    会让一次外部写入插进"授权通过"与"真正派发"之间。
 * 2. **`dispatchOnce` 先置 `attempted` 再调 handler**。置位是通过
 *    `transition(frame, {type:'dispatch_started'})` 完成的——**阶段与 attempted
 *    在同一次返回里一起变**，所以没有"检查完还没标记"的中间态。
 *    即使 handler 抛错，这次推进**已经发生**，attempted 不会被重置。
 * 3. **授权只从 `advance` 事件来**。`dispatchOnce` 判断的是帧自己的阶段
 *    （`'authorized'`），而阶段只能通过 O-01 的事件白名单进入。
 *    调用方传 `authorized: true` 一律无效（参数会被拒）。
 * 4. **`finish` 只读帧、不跑任何东西**。它不接受 trace、不调引擎、不做路由。
 *
 * ## 复用了什么
 *
 * - O-01 `transition`：阶段转移、事件白名单、`attempted` 的原子置位。
 * - O-02 `bindingOf` / `LEGACY_ROLES`：角色表与未知角色拒绝。
 *
 * 都是**调用**，不是复制。本文件不含第二套状态机。
 *
 * ## 它不做什么
 *
 * 不接宿主（那是 O-05）、不注册通用工具、不执行任意函数名、不做异步授权窗口、
 * 不懂世界裁决规则、不改任何既有文件。
 *
 * 做完之后 fake 全绿**只证明控制器本身正确**，不代表 `runRphTurn` 已经在用它。
 *
 * 依据：`docs/codex-spec-orchestration-steps-20261101.md` §5 O-04 + §2.2 / §2.3，
 * 任务卡 `docs/tasks/o04-turn-controller-task.md`。
 */

import { ContractError } from '../src/validate.mjs';
import { TURN_PHASES, transition } from './turn-contract.mjs';
import { LEGACY_ROLES, bindingOf } from './turn-bindings.mjs';
import { contentHashOf } from '../src/authoring.mjs';
import { validatePlanningBudget } from './planning-contract.mjs';

/** 报告协议版本。与 `rph-host-0.1`、`run-trace-0.1` 同风格，但是**另一个**域。 */
export const TURN_REPORT_SCHEMA_VERSION = 'turn-report-0.1';

/** 控制器认识的角色：直接复用 O-02 的封闭枚举（不含 NPC）。 */
export const CONTROLLER_ROLES = LEGACY_ROLES;

/** `finish` 接受的终局事实键（**封闭**）。 */
export const FINISH_FACT_KEYS = Object.freeze(['failure', 'outcome']);

const PHASE_SET = new Set(TURN_PHASES);
const ROLE_SET = new Set(CONTROLLER_ROLES);
const TERMINAL = new Set(['done', 'failed']);
const OUTCOMES = new Set(['committed', 'blocked']);

function fail(detail) {
  throw new ContractError('rph_controller_invalid', detail);
}

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.length > 0;
}

/** 帧形状校验（与 O-01 同口径；`turn-contract` 不导出它的 `assertFrame`，所以这里各验一份）。 */
const FRAME_KEYS = Object.freeze([
  'attempted', 'committed', 'failure', 'mode', 'outcome', 'phase', 'preBinding'
]);

/**
 * 深拷贝纯数据，**保留 null 原型**。
 *
 * 只在本模块自己确认过形状的数据上调用。绝不拿去处理调用者交进来的任意对象后
 * 又原地冻结——那是 K-05 修过的那个坑（冻结调用者的东西 ≠ 纯函数）。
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

function failPlanning(detail) {
  throw new ContractError('rph_controller_invalid', detail);
}

function isPositiveSafeInteger(value) {
  return Number.isSafeInteger(value) && value > 0;
}

function isNonNegativeSafeInteger(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

/**
 * 把一份**纯 JSON** 数据做成独立快照；不合规就拒。
 *
 * ## 为什么要自己走一遍，而不是直接 `JSON.stringify`
 *
 * `JSON.stringify` 会**静默丢东西**：`undefined`、函数、symbol 键全部消失，
 * `NaN`/`Infinity` 变 `null`，`toJSON()` 还能在序列化途中把内容换掉。
 * 对一个"这次请求到底发了什么"的账本来说，这每一条都是记账失真：
 * 计数会比实际发出的少，而摘要会对应一份从没存在过的 body。
 *
 * 所以这里先用属性描述符走完整树：accessor、symbol、函数、非有限数、环一律拒，
 * 然后才 `JSON.stringify`。**不调用任何 getter**。
 */
function failHook(detail) {
  // hook 自己的合同失败归 adapter 接头：它不是控制器配置错误。
  //
  // `detail` 刻意只用 `adapter` 这一个固定值，不把 `body.<path>` 拼进去：
  // 那条路径来自调用者的对象结构，属于可能夹带内容名的自由文本。
  void detail;
  throw new ContractError('rph_planning_failed', 'adapter');
}

function snapshotJsonBody(value, path = 'body') {
  if (value === null) return null;
  const type = typeof value;
  if (type === 'string' || type === 'boolean') return value;
  if (type === 'number') {
    if (!Number.isFinite(value)) failHook(`beforeSend:${path}`);
    return value;
  }
  if (type !== 'object') failHook(`beforeSend:${path}`);

  if (Array.isArray(value)) {
    const out = [];
    for (let index = 0; index < value.length; index += 1) {
      const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
      // 稀疏数组：`[ , 'h']` 序列化成 `[null,'h']`，长度与内容对不上。
      if (descriptor === undefined) failHook(`beforeSend:${path}`);
      if (descriptor.get !== undefined || descriptor.set !== undefined) {
        failHook(`beforeSend:${path}`);
      }
      out.push(snapshotJsonBody(descriptor.value, `${path}[]`));
    }
    return out;
  }

  if (Object.getPrototypeOf(value) !== Object.prototype
    && Object.getPrototypeOf(value) !== null) {
    failHook(`beforeSend:${path}`);
  }
  // symbol 键会被 JSON 静默丢掉，等于"发了但没记"。
  if (Object.getOwnPropertySymbols(value).length > 0) failHook(`beforeSend:${path}`);

  const out = {};
  for (const key of Object.keys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor === undefined || descriptor.get !== undefined || descriptor.set !== undefined) {
      failHook(`beforeSend:${path}`);
    }
    out[key] = snapshotJsonBody(descriptor.value, `${path}.${key}`);
  }
  return out;
}

const PLANNING_STEP_ONE = 'planning-step-1';
const PLANNING_STEP_TWO = 'planning-step-2';
const PLANNING_PROTOCOLS = Object.freeze([PLANNING_STEP_ONE, PLANNING_STEP_TWO]);

/**
 * 两个协议各自的**尝试**上界（协议常量，不是配置）。
 *
 * 三件事刻意写死在这里，而不是从网关或模型视图里读：
 *
 * - `expand` 只属于 step-2。step-1 的额度是 **0**，所以它的第一次 expand 尝试
 *   就在调用网关之前被拒——那不是"宽容地忽略一个未知操作"，是"这个协议没有这项能力"；
 * - 额度是**尝试**数，不是成功数：失败、重复、抛错都算（见 `reserveRead`/`reserveExpand`）；
 * - step-1 的两个数仍是 2 / 1，一个字节没变。
 */
const PLANNING_QUOTA = Object.freeze({
  [PLANNING_STEP_ONE]: Object.freeze({ next: 2, read: 1, expand: 0 }),
  [PLANNING_STEP_TWO]: Object.freeze({ next: 4, read: 1, expand: 2 })
});

/** 与 K-05/K-08/K-09 同一口径的两个结构常量。 */
const MAX_FINAL_SELECTIONS = 8;
const MAX_HANDLES_PER_OPERATION = 1;

const PLANNING_REPORT_VERSION = 'planning-session-report-1';

const SESSION_BASELINE_KEYS = Object.freeze([
  'namespace', 'sessionSeq', 'status', 'phase', 'receiverRole', 'roleBindingId',
  'binding', 'resourceStamp', 'currentViewSeq'
]);

/**
 * scope 的**唯一**合法状态机。
 *
 * `closed` 之后一切写操作拒绝；`failed` 与 `ready`/`unable` 都是封闭态。
 */
const SCOPE_OPEN = 'active';

/**
 * 建 planning scope 需要的键（**封闭**）。
 *
 * 刻意不含 `controller`/`state`/`frame`：scope 拿不到世界，也就写不了世界。
 */
const OPEN_PLANNING_KEYS = Object.freeze(['protocol', 'session', 'budget', 'chargeOutput']);

function assertScopeSession(session, detail) {
  if (!isPlainObject(session)) failPlanning(detail);
  if (session.schemaVersion !== 'knowledge-session-1') failPlanning(detail);
  for (const key of SESSION_BASELINE_KEYS) {
    if (!Object.hasOwn(session, key)) failPlanning(detail);
  }
  if (!isNonEmptyString(session.namespace)) failPlanning(detail);
  if (!isPositiveSafeInteger(session.sessionSeq)) failPlanning(detail);
  if (!isPositiveSafeInteger(session.currentViewSeq)) failPlanning(detail);
  if (!isPlainObject(session.binding) || !isPlainObject(session.resourceStamp)) failPlanning(detail);
  if (!Array.isArray(session.handleMap)) failPlanning(detail);
  return session;
}

/** 两份会话是不是**同一作用域的后继**（不是"另一个会话"）。 */
function assertSuccessorOf(previous, next) {
  assertScopeSession(next, 'session');
  if (next.status !== 'open') failPlanning('session');
  for (const key of [
    'namespace', 'sessionSeq', 'phase', 'receiverRole', 'roleBindingId'
  ]) {
    if (next[key] !== previous[key]) failPlanning('session');
  }
  // 绑定与资源戳必须逐字节相同：换了 actor/角色/资源就是另一份授权。
  if (contentHashOf(next.binding) !== contentHashOf(previous.binding)) failPlanning('session');
  if (contentHashOf(next.resourceStamp) !== contentHashOf(previous.resourceStamp)) {
    failPlanning('session');
  }
  // 后继必须**恰好**推进一格。退回旧视图或跳跃都不接受。
  if (next.currentViewSeq !== previous.currentViewSeq + 1) failPlanning('session');
  return next;
}

function assertFrameLike(frame) {
  if (!isPlainObject(frame)) fail('frame');
  const keys = Object.keys(frame).sort();
  if (keys.length !== FRAME_KEYS.length) fail('frame');
  for (let i = 0; i < FRAME_KEYS.length; i += 1) {
    if (keys[i] !== FRAME_KEYS[i]) fail('frame');
  }
  if (!PHASE_SET.has(frame.phase)) fail('frame');
  if (typeof frame.attempted !== 'boolean') fail('frame');
  if (typeof frame.committed !== 'boolean') fail('frame');
  if (!isNonEmptyString(frame.mode)) fail('frame');
  if (frame.outcome !== null && !OUTCOMES.has(frame.outcome)) fail('frame');
  return frame;
}

/**
 * 建一个控制器。
 *
 * @param {object} input
 * @param {object} input.frame O-01 `createTurnFrame` 的产物（或其深拷贝）
 * @param {object} input.bindings O-02 `createLegacyBindings` 的产物（四个角色必须齐）
 * @returns {{ invokeRole: Function, advance: Function, dispatchOnce: Function, finish: Function }}
 *
 * **只接受这两个键**。多传一个（例如 `authorized: true`）就拒——见约束 5：
 * 授权不能由调用方自报，那也就不能通过构造参数偷偷塞进来。
 */
export function createTurnController(input) {
  if (!isPlainObject(input)) fail('config');
  const keys = Object.keys(input).sort();
  if (keys.length !== 2 || keys[0] !== 'bindings' || keys[1] !== 'frame') fail('config');

  const { frame, bindings } = input;
  assertFrameLike(frame);
  if (!isPlainObject(bindings)) fail('bindings');
  // 四个角色都必须取得到（`bindingOf` 会对未知/缺失角色抛错，这里只是提前暴露配置问题）。
  for (const roleId of CONTROLLER_ROLES) bindingOf(bindings, roleId);

  // 控制器的内部状态。**不**向外暴露引用——`advance` 返回的是同一个冻结对象，
  // 但调用方改不动它（`Object.freeze`），所以不存在"外部偷偷把阶段改回去"。
  let current = Object.freeze({ ...frame });
  const phases = [current.phase];
  const calls = { intent: 0, picks: 0, action: 0, narrator: 0 };
  let dispatchCount = 0;
  let finished = false;
  /** 本 Controller 是否已经开过 planning scope（只允许一次）。 */
  let planningOpened = false;

  /**
   * 调一个角色。
   *
   * 守卫两条：角色名合法（`bindingOf`）、当前阶段在它的 `allowedPhases` 里。
   * 然后**原样转发**——`return binding.invoke(args)`，不是 `async`，不 catch，
   * 不 normalize、不 charge、不深拷贝。这些职责在宿主的调用点（O-02 的注释里写明了）。
   *
   * 计数在**调用之前**加：一次调用"发生过"就算一次，哪怕它抛错。
   */
  function invokeRole(roleId, args) {
    if (arguments.length > 2) fail('arguments');
    if (finished) fail('phase');

    const binding = bindingOf(bindings, roleId);
    if (!binding.allowedPhases.includes(current.phase)) {
      fail(`phase:${roleId}@${current.phase}`);
    }

    calls[roleId] += 1;
    // **原样**转发：同步值就是同步值，Promise 就是那个 Promise。
    // 不要在这里加 `async`，也不要 `.then()` 一下再返回。
    return binding.invoke(args);
  }

  /**
   * 推进一个阶段。
   *
   * 完全交给 O-01 的 `transition`：事件白名单、阶段闭环、`attempted` 原子置位、
   * 原帧不变，全都在那边。这里只做三件事：换内部引用、记阶段轨迹、拒绝非法事件。
   */
  function advance(event) {
    if (arguments.length > 1) fail('arguments');
    current = Object.freeze(transition(current, event));
    if (phases[phases.length - 1] !== current.phase) phases.push(current.phase);
    return current;
  }

  /**
   * 派发一次。**只能一次。**
   *
   * 顺序是这张卡的命门：
   *
   * 1. 先查阶段必须是 `authorized`（这就是"授权"——阶段只能由 `authorized`/
   *    `action_checked` 事件推进而来，调用方没法自报）；
   * 2. 再查 `attempted`（阶段已经是 `authorized` 时它必然为 false，但显式检查一次，
   *    好让"为什么拒"可读）；
   * 3. **先** `transition(dispatch_started)` 把 attempted 置真；
   * 4. **后**调 handler。
   *
   * 第 3 步在第 4 步之前，所以 handler 抛错也不会把机会还回来——那次推进已经落库了。
   * 反过来写（先调 handler 再置位）会让"抛错 → attempted 还是 false → 再派发一次"
   * 变成一条可达路径，那正是本卡要堵死的。
   *
   * **不看 handler 的返回值**。blocked 还是 committed 由调用方拿回执去 `advance`，
   * 控制器不解读——它不懂世界裁决规则。
   */
  function dispatchOnce(handler) {
    if (arguments.length > 1) fail('arguments');
    if (typeof handler !== 'function') fail('handler');
    if (current.phase !== 'authorized') fail('phase');
    if (current.attempted !== false) fail('dispatch');

    // 先置位（阶段 + attempted 一起变），再调用。
    current = Object.freeze(transition(current, { type: 'dispatch_started' }));
    if (phases[phases.length - 1] !== current.phase) phases.push(current.phase);
    dispatchCount += 1;

    return handler();
  }

  /**
   * 收尾：接受**已验证的**终局事实，生成一份独立报告。
   *
   * 三个"不做"：
   *
   * - **不调引擎**。这里没有任何 handler / dispatch 引用，只有计数。
   * - **不根据历史 trace 决定路由**。它连 trace 都不接受（`facts` 的键是封闭的，
   *   多一个就拒）。
   * - **不拼世界事实**。`outcome` / `failure` 若传进来，只用来**核对**帧里已经记下的
   *   那份；对不上就报错（说明有人伪造了帧或回执），不用新值覆盖。
   */
  function finish(facts = {}) {
    if (arguments.length > 1) fail('arguments');
    if (!isPlainObject(facts)) fail('facts');
    for (const key of Object.keys(facts)) {
      if (!FINISH_FACT_KEYS.includes(key)) fail('facts');
    }

    if (!TERMINAL.has(current.phase)) fail('phase');

    // 核对：调用方说的终局事实必须与帧一致。不一致 = 有人在编，不是"以调用方为准"。
    if (facts.outcome !== undefined) {
      if (facts.outcome !== null && !OUTCOMES.has(facts.outcome)) fail('outcome');
      if (facts.outcome !== current.outcome) fail('outcome');
    }
    if (facts.failure !== undefined) {
      if (facts.failure !== null) {
        if (!isPlainObject(facts.failure)) fail('failure');
        if (!isNonEmptyString(facts.failure.code)) fail('failure');
        if (facts.failure.detail !== undefined && facts.failure.detail !== null
          && !isNonEmptyString(facts.failure.detail)) {
          fail('failure');
        }
      }
      const mine = current.failure;
      const same = (facts.failure === null && mine === null)
        || (facts.failure !== null && mine !== null
          && facts.failure.code === mine.code
          && (facts.failure.detail ?? null) === (mine.detail ?? null));
      if (!same) fail('failure');
    }

    finished = true;

    // 字段白名单：只有下面这十个。没有正文、没有计划、没有 trace、没有秘密。
    return Object.freeze({
      schemaVersion: TURN_REPORT_SCHEMA_VERSION,
      mode: current.mode,
      terminalPhase: current.phase,
      // 走过的阶段名序列（只有阶段名，不含任何内容）。用于诊断"卡在哪一步"。
      phases: Object.freeze([...phases]),
      attempted: current.attempted,
      committed: current.committed,
      outcome: current.outcome,
      // 失败只留 code/detail 两个安全字段，不带 message / stack。
      failure: current.failure === null
        ? null
        : Object.freeze({ code: current.failure.code, detail: current.failure.detail }),
      // 每个角色被调了几次。**没有**参数、没有返回值、没有内容。
      calls: Object.freeze({ ...calls, total: calls.intent + calls.picks + calls.action + calls.narrator }),
      // 派发计数：`attempted` 是事实，`count` 是控制器实际发起的次数（恒为 0 或 1）。
      dispatch: Object.freeze({ attempted: current.attempted, count: dispatchCount })
    });
  }

  /**
   * 规划阶段守卫（O-08-R）。
   *
   * 只读 `current` 与 `finished`，**不改阶段、不增加角色调用数**。
   *
   * ## 为什么非要有这个方法
   *
   * O-08 原实现只能在**末尾**落终局推进时才知道阶段不对——那时代码已经跑过一次
   * `next` 了。测试因此被迫接受"非法阶段也先 next 一次"。这不是可接受的现状：
   * 一次不该发生的模型调用就是一次不该发生的曝光和计费。把只读守卫开出来之后，
   * 非法阶段在**任何副作用之前**就被拒。
   *
   * 失败是控制器自己的 typed 错误（`rph_controller_invalid/phase`），由 driver
   * 统一转换成 `rph_orchestration_invalid/phase`——两层各自说自己的话。
   */
  function assertPlanning() {
    if (arguments.length > 0) fail('arguments');
    if (finished) fail('phase');
    if (current.mode !== 'planner-v1') fail('phase');
    if (current.phase !== 'planning') fail('phase');
  }

  /**
   * 开一个**本回合唯一的** planning scope（O-08-R）。
   *
   * ## 它为什么必须住在 Controller 里
   *
   * 额度、阶段、一次性调用资格这三样东西如果由 driver 自己记，driver 就成了
   * 第二个 Controller——两个账本迟早对不上，而"到底还剩几次"这种事对不上就是
   * 安全缺口。所以 scope 由 Controller 拥有，driver 只是消费者。
   *
   * ## 旧四角色方法**不**被迫创建 scope
   *
   * `legacy` / `controlled-legacy` 的调用序列一字未变：它们根本不碰 planning scope。
   *
   * ## 每个 Controller 只开一次
   *
   * 结束、失败或已开启之后都不能再开一个新的把额度重置。新 Controller 才能重放。
   */
  function openPlanning(input) {
    if (arguments.length > 1) fail('arguments');
    assertPlanning();
    if (planningOpened) fail('scope');

    if (!isPlainObject(input)) fail('scope');
    for (const key of Object.keys(input)) {
      if (!OPEN_PLANNING_KEYS.includes(key)) fail('scope');
    }
    for (const key of OPEN_PLANNING_KEYS) {
      if (!Object.hasOwn(input, key)) fail('scope');
    }

    const { protocol, session, budget, chargeOutput } = input;

    // 协议必须是两个**已知**版本之一；未知串在**任何副作用之前**拒绝。
    //
    // K-11 起两个版本都接受（额度在下面按协议分开），这不再是"本卡只接 step-1"。
    // 但也没有"自动探测"：调用方必须**显式**给出协议，形状不匹配由它的 provider
    // 与 loop 自己对拍——Controller 不猜。
    if (!PLANNING_PROTOCOLS.includes(protocol)) fail('protocol');
    const quota = PLANNING_QUOTA[protocol];

    assertScopeSession(session, 'session');
    if (session.status !== 'open') fail('session');

    // 复用 O-06 的 `validatePlanningBudget`，再额外要求 `maxOutputChars`。
    // **没有**无限默认值：缺一个就是配置错误。
    if (!isPlainObject(budget) || !isPositiveSafeInteger(budget.maxOutputChars)) fail('budget');
    let requestBudget;
    try {
      requestBudget = validatePlanningBudget({
        maxRequestChars: budget.maxRequestChars,
        maxTotalRequestChars: budget.maxTotalRequestChars
      });
    } catch {
      fail('budget');
    }

    if (typeof chargeOutput !== 'function') fail('charge_output');

    planningOpened = true;

    // --- scope 私有状态 ----------------------------------------------------
    //
    // 一律**先深拷贝再冻结**：冻结调用者交进来的 session 就是 K-05 那个缺陷。
    let sessionState = deepFreeze(deepCopy(session));
    let status = SCOPE_OPEN;
    let reservedNext = 0;
    let nextCalls = 0;
    let readAttempts = 0;
    let readCalls = 0;
    let expandAttempts = 0;
    let expandCalls = 0;
    let callSeq = 0;
    let requestChars = 0;
    let chargedOutputChars = 0;

    /** 每次 next 的调用关联记录。 */
    const invocations = [];
    /** 每次成功 beforeSend 的**可能曝光**。注意：不是"服务端确实收到了"。 */
    const exposures = [];
    let failure = null;

    /** 当前活跃 ticket（一次 next 一个）；settle/close 之后置 null。 */
    let activeTicket = null;
    /** 已 settle 成功、尚未 charge 的调用数。 */
    let unchargedSettled = 0;


    function guardScope() {
      if (status !== SCOPE_OPEN) fail('scope');
      assertPlanning();
    }

    function getSession() {
      // 已冻结的同源对象：不可变，也不给调用者可写引用。
      return sessionState;
    }

    /**
     * 预占下一次 next 额度，返回 K-09 要的六键 counterSnapshot。
     *
     * `step` 是**预占次序**，不是 `currentViewSeq`、也不是 `callSeq`。
     * 三者含义不同，任何互相充当别名都会让"还剩几次"和"第几次调用"对不上。
     *
     * 三个余额全部由**本 scope 的已尝试次数**算出来，没有第二个来源：
     * `remainingExpand` 在 step-1 恒为 0（协议没有这项能力），在 step-2 是
     * `2 - expandAttempts`。
     */
    function reserveNext() {
      if (arguments.length > 0) fail('arguments');
      guardScope();
      if (reservedNext >= quota.next) {
        throw new ContractError('rph_planning_limit', 'next_calls');
      }
      reservedNext += 1;
      const step = reservedNext;
      // 用过 read 之后**目录探索已结束**，所以剩余展开必须显示 0——显示 1 会让模型
      // 以为自己还能展开，而那一步必被 `reserveExpand` 拒。余额是给模型看的说明，
      // 说明与执行者必须说同一件事。
      const remainingExpand = readAttempts > 0
        ? 0
        : Math.max(0, quota.expand - expandAttempts);
      return deepFreeze({
        step,
        remainingExpand,
        remainingRead: Math.max(0, quota.read - readAttempts),
        remainingCalls: quota.next - step,
        maxFinalSelections: MAX_FINAL_SELECTIONS,
        maxHandlesPerOperation: MAX_HANDLES_PER_OPERATION
      });
    }

    /**
     * 消费一次 read 尝试。
     *
     * **失败与未知 handle 都不退还**：否则模型只要让读取一直失败就能靠重试绕开上限。
     * 超限在调用 gateway **之前**终止。
     *
     * 一旦消费过 read 尝试，本 scope 的目录探索就结束了：**任何**后续 expand 尝试
     * 都会被拒（设计 §5.3 的"read 后只能 ready/unable"）。这条判据住在 Controller，
     * 因为它是额度事实，不是模型的礼貌约定。
     */
    function reserveRead() {
      if (arguments.length > 0) fail('arguments');
      guardScope();
      if (readAttempts >= quota.read) {
        throw new ContractError('rph_planning_limit', 'read_attempts');
      }
      readAttempts += 1;
      return deepFreeze({
        attempts: readAttempts, remaining: quota.read - readAttempts
      });
    }

    /**
     * 消费一次 expand 尝试。
     *
     * 三道守卫的**顺序**是合同：
     *
     * 1. step-1 根本没有 expand 能力 → `rph_planning_invalid/expand`（不是额度问题，
     *    说成 limit 会让"用错协议"看起来像"用得太多"）；
     * 2. 已经用过 read → `rph_planning_no_progress/expand`（探索阶段已结束）；
     * 3. 两次用完 → `rph_planning_limit/expand_attempts`。
     *
     * 失败、重复（同一 canonical 再展开）与抛错**都计数**：计数发生在第 1、3 步判定
     * 之后、调用网关之前。
     */
    function reserveExpand() {
      if (arguments.length > 0) fail('arguments');
      guardScope();
      if (quota.expand === 0) {
        throw new ContractError('rph_planning_invalid', 'expand');
      }
      if (readAttempts > 0) {
        throw new ContractError('rph_planning_no_progress', 'expand');
      }
      if (expandAttempts >= quota.expand) {
        throw new ContractError('rph_planning_limit', 'expand_attempts');
      }
      expandAttempts += 1;
      return deepFreeze({
        attempts: expandAttempts, remaining: quota.expand - expandAttempts
      });
    }

    /**
     * 消费一次**已预占**的 read 资格并同步调用可信闭包。
     *
     * 先守卫并增加 `readCalls`，再调用——所以"调用抛错"也能被记账，
     * 而不会变成一个既没执行也没记过的幽灵尝试。不解读正文、不自行重试。
     */
    function invokeRead(read) {
      if (arguments.length > 1) fail('arguments');
      guardScope();
      if (typeof read !== 'function') fail('read');
      if (readAttempts <= readCalls) fail('read');
      readCalls += 1;
      return read();
    }

    /** 与 `invokeRead` 同形：先记账再调用，抛错也占额度。 */
    function invokeExpand(expand) {
      if (arguments.length > 1) fail('arguments');
      guardScope();
      if (typeof expand !== 'function') fail('expand');
      if (expandAttempts <= expandCalls) fail('expand');
      expandCalls += 1;
      return expand();
    }

    /** 独立递增的**调用**序号。绝不拿目录 viewSeq 当 callSeq。 */
    function allocateView() {
      if (arguments.length > 0) fail('arguments');
      guardScope();
      callSeq += 1;
      const viewId = `k.${sessionState.namespace}.${sessionState.sessionSeq}.p.${callSeq}`;
      return deepFreeze({ callSeq, viewId });
    }

    /**
     * 接受一个**同作用域的后继**会话。
     *
     * 只接受同一 namespace/sessionSeq/角色/绑定/资源、open、且 `currentViewSeq`
     * 恰好 +1 的后继。不替换成另一会话、不退回旧视图。
     */
    function acceptSession(nextSession) {
      if (arguments.length > 1) fail('arguments');
      guardScope();
      assertSuccessorOf(sessionState, nextSession);
      sessionState = deepFreeze(deepCopy(nextSession));
      return sessionState;
    }

    /**
     * 保存一次 K-09 投影并开出**单次** ticket。
     *
     * 不发请求、不算 sent。`assertFresh` 是同步回调，只用于本次发送前现取权威复核。
     *
     * ticket 的状态机：
     *
     * ```text
     * new -> permitted -> settled
     * new -> rejected  -> settled
     * ```
     *
     * 每一条非法路径都归 `rph_planning_failed/adapter`：**不许吞错后继续**。
     */
    function openInvocation({ projection, admission, assertFresh }) {
      if (arguments.length > 1) fail('arguments');
      guardScope();
      if (activeTicket !== null) fail('ticket');

      if (!isPlainObject(projection)) fail('projection');
      if (!isPlainObject(projection.inputView) || !isPlainObject(projection.invocation)) {
        fail('projection');
      }
      if (!isPlainObject(admission) || !Array.isArray(admission.blocks)) fail('projection');
      if (typeof assertFresh !== 'function') fail('projection');

      const ticketSeq = callSeq;
      if (!isPositiveSafeInteger(ticketSeq)) fail('projection');

      // 投影、准入与 freshness 回调都**先拷贝再冻结**，不动调用者的东西。
      const view = deepFreeze(deepCopy(projection.inputView));
      const invocation = deepFreeze(deepCopy(projection.invocation));
      const admissionSnapshot = deepFreeze(deepCopy(admission));

      let state = 'new';          // new | permitted | rejected | settled
      let invoked = false;
      let bodyDigest = null;
      let bodyChars = 0;
      let closed = false;
      /**
       * hook 自己拒掉时记下的**原**错误。
       *
       * `settle` 优先抛它而不是一律 `rph_planning_failed/adapter`：
       * - adapter **吞掉** hook 错误继续返回 → 仍然是原错误（可能是 limit/stale）；
       * - adapter 让错误**传播**出去 → driver 看到的也是同一个原错误。
       *
       * 两者都不能被改写成"适配器坏了"，否则一次真实的预算/stale 会被误报成接线缺陷。
       */
      let hookError = null;

      const record = {
        callSeq: ticketSeq,
        knowledgeViewId: invocation.knowledgeViewId,
        catalogViewId: invocation.catalogViewId,
        hookStatus: 'not_called',
        requestChars: 0,
        requestDigest: null
      };
      invocations.push(record);

      function ticketFail() {
        throw new ContractError('rph_planning_failed', 'adapter');
      }

      /** 拒绝这次调用并记下**原**错误。 */
      function rejectWith(error) {
        state = 'rejected';
        record.hookStatus = 'rejected';
        if (hookError === null) {
          hookError = error instanceof ContractError
            ? error
            : new ContractError('rph_planning_failed', 'adapter');
        }
        throw hookError;
      }

      /** 每次 beforeSend 都要重新核的真实阶段 + freshness。 */
      function guardTicket() {
        if (closed) ticketFail();
        if (status !== SCOPE_OPEN) ticketFail();
        assertPlanning();
      }

      /**
       * 发送前账本。**唯一**的请求字符权威。
       *
       * 顺序是刻意的：先核 ticket 状态与真实阶段，再核 freshness，再验 body 可序列化，
       * 最后才核限额。任何一步失败都不登记"已发送"——但**失败尝试仍占调用额度**
       * （那在 `invoke` 里已经加了）。
       *
       * 它必须是**具名函数**而不是对象字面量里的方法：`invoke` 要在 `ticket` 这个
       * 绑定存在之前就把同一个引用交给 `planner.next` 的第二参数。
       */
      function hook(body) {
          if (arguments.length > 1) ticketFail();
          guardTicket();
          if (state !== 'new') {
            // 第二次调用 hook：不可恢复的 adapter 违规。第一份可能曝光的记录**保留**。
            rejectWith(new ContractError('rph_planning_failed', 'adapter'));
          }

          // 当下 freshness：不能等到 await 完才补验。
          try {
            const verdict = assertFresh();
            if (verdict !== undefined) {
              rejectWith(new ContractError('rph_planning_failed', 'freshness'));
            }
          } catch (error) {
            rejectWith(error);
          }

          let snapshot;
          try {
            snapshot = snapshotJsonBody(body, 'body');
          } catch (error) {
            rejectWith(error);
          }
          const serialized = JSON.stringify(snapshot);
          const chars = serialized.length;

          if (chars > requestBudget.maxRequestChars) {
            rejectWith(new ContractError('rph_planning_limit', 'request_chars'));
          }
          if (requestChars + chars > requestBudget.maxTotalRequestChars) {
            rejectWith(new ContractError('rph_planning_limit', 'total_request_chars'));
          }

          // 只有**成功**才加累计、登记摘要与可能曝光。
          state = 'permitted';
          record.hookStatus = 'permitted';
          requestChars += chars;
          bodyChars = chars;
          bodyDigest = contentHashOf(serialized);
          record.requestChars = chars;
          record.requestDigest = bodyDigest;
          exposures.push(deepFreeze(deepCopy({
            callSeq: ticketSeq,
            phase: sessionState.phase,
            receiverRole: sessionState.receiverRole,
            roleBindingId: sessionState.roleBindingId,
            binding: sessionState.binding,
            resourceStamp: sessionState.resourceStamp,
            blocks: admissionSnapshot.blocks.map((block) => ({
              candidateId: block.candidateId,
              coreRef: block.sourceRef,
              modelRef: mapModelRef(invocation, block.sourceRef),
              precision: block.precision,
              textDigest: block.textDigest
            }))
          })));

        // 返回**核验后的独立深冻结快照**：adapter/request 必须消费它（或 JSON 完全相同的对象）。
        return deepFreeze(snapshot);
      }

      const ticket = {
        /** 安全 inputView（冻结）。driver 只会拿它去调 planner。 */
        inputView: view,
        invocation,
        admission: admissionSnapshot,

        /**
         * 真实调用边界：`nextCalls` 在这里 +1，不在 reserveNext 那里。
         *
         * 保持同步值/Promise 原样返回——**不加 async/await**，否则会在
         * "授权通过"与"真正派发"之间插进一个异步窗口（控制器约束 1）。
         */
        invoke(planner) {
          if (arguments.length > 1) ticketFail();
          guardTicket();
          if (invoked) ticketFail();
          invoked = true;
          nextCalls += 1;
          return planner.next(view, { beforeSend: hook });
        },

        /** 对外暴露的就是上面那个具名函数（同一个引用，不是包装）。 */
        beforeSend: hook,

        /**
         * 收口一次调用。
         *
         * 三条硬规矩：
         * - 漏调 hook → 不接受返回值；
         * - hook 失败但 adapter 吞掉后继续返回 → settle 仍抛原安全错误（`rejected` 不会被覆盖）；
         * - 每个成功 settle 只能 charge 一次。
         */
        settle() {
          if (arguments.length > 0) ticketFail();
          if (closed) ticketFail();
          if (state === 'rejected') {
            // hook 已经失败过（可能被 adapter 吞掉）。这里拒绝，绝不因为
            // "结果看起来合法" 就把它当成功。抛的是**原**错误。
            state = 'settled';
            closed = true;
            if (activeTicket === ticket) activeTicket = null;
            throw hookError === null
              ? new ContractError('rph_planning_failed', 'adapter')
              : hookError;
          }
          if (state !== 'permitted') {
            // 根本没调 hook 就返回：没有 request 许可、没有曝光记录。
            state = 'settled';
            closed = true;
            if (activeTicket === ticket) activeTicket = null;
            ticketFail();
          }
          state = 'settled';
          closed = true;
          unchargedSettled += 1;
          if (activeTicket === ticket) activeTicket = null;
          return deepFreeze({
            callSeq: ticketSeq, requestChars: bodyChars, requestDigest: bodyDigest
          });
        },

        /** 使延迟持有的 hook 失效（scope 关闭 / 放弃这次调用）。 */
        close() {
          if (arguments.length > 0) ticketFail();
          closed = true;
          state = 'settled';
          if (activeTicket === ticket) activeTicket = null;
          return undefined;
        }
      };

      activeTicket = Object.freeze(ticket);
      return activeTicket;
    }

    /** 从 K-09 的 invocation 里查这次 sourceRef 对应**实际发给模型**的引用。 */
    function mapModelRef(invocation, coreRef) {
      const pairs = invocation.sourceRefs;
      if (!Array.isArray(pairs)) return coreRef;
      const hit = pairs.find((pair) => pair.coreRef === coreRef);
      // 查不到就如实退回 coreRef——**不伪造**一个 modelRef。
      return hit === undefined ? coreRef : hit.modelRef;
    }

    /**
     * 把一个已 settle 成功的规范化输出交给**宿主已有的**累计输出账。
     *
     * 本 scope **不维护第二份余额**：`chargedOutputChars` 只是"这一 scope 已成功
     * 交出去多少"的统计，不据此另扣额度。重复 charge / 无对应调用一律拒。
     */
    function chargeOutputOf(normalizedStep) {
      if (arguments.length > 1) fail('charge_output');
      guardScope();
      if (unchargedSettled <= 0) fail('charge_output');
      if (!isPlainObject(normalizedStep) || !isNonEmptyString(normalizedStep.kind)) {
        fail('charge_output');
      }
      // **唯一的**防重复凭证就是 `unchargedSettled` 这个计数：
      // 每个成功 settle +1、每个成功 charge -1，所以"多 charge 一次"在计数上
      // 直接不可能。另加一个 Set 去重是第二条真相，它永远不会先触发，
      // 也就永远不会被测到——那种代码只会让人误以为有两道独立的保护。
      //
      // 先扣内部资格再调外部：外部抛错时这次资格已经消费掉，
      // 不可能靠重试白拿一次额度。
      unchargedSettled -= 1;

      const size = JSON.stringify(normalizedStep).length;
      chargeOutput(normalizedStep);
      chargedOutputChars += size;
      return undefined;
    }

    /** 独立私有报告；失败时仍可调用。不含正文、完整请求或原始模型错误。 */
    function snapshot() {
      if (arguments.length > 0) fail('arguments');
      return deepFreeze(deepCopy({
        schemaVersion: PLANNING_REPORT_VERSION,
        protocol,
        status,
        reservedNext,
        nextCalls,
        readAttempts,
        readCalls,
        expandAttempts,
        expandCalls,
        requestChars,
        chargedOutputChars,
        invocations: invocations.map((item) => ({ ...item })),
        exposures: exposures.map((item) => deepCopy(item)),
        failure: failure === null ? null : { ...failure }
      }));
    }

    /** 封闭 scope 与所有 ticket。幂等读取报告，不重置计数、不派世界动作。 */
    function closeScope(facts = {}) {
      if (arguments.length > 1) fail('arguments');
      if (!isPlainObject(facts)) fail('close');
      for (const key of Object.keys(facts)) {
        if (key !== 'status' && key !== 'failure') fail('close');
      }
      if (!Object.hasOwn(facts, 'status')) fail('close');
      if (!['ready', 'unable', 'failed'].includes(facts.status)) fail('close');

      const statusOfClose = facts.status === 'failed' ? 'failed' : facts.status;
      if (facts.failure !== undefined && facts.failure !== null) {
        if (!isPlainObject(facts.failure)) fail('close');
        for (const key of Object.keys(facts.failure)) {
          if (!['origin', 'checkpoint', 'code', 'detail'].includes(key)) fail('close');
        }
        if (failure === null) failure = { ...facts.failure };
      }
      // 已经关过：只读报告，不改计数。
      if (status === SCOPE_OPEN) status = statusOfClose;
      if (activeTicket !== null) {
        activeTicket.close();
        activeTicket = null;
      }
      return snapshot();
    }

    return Object.freeze({
      getSession,
      reserveNext,
      reserveRead,
      reserveExpand,
      invokeRead,
      invokeExpand,
      allocateView,
      acceptSession,
      openInvocation,
      chargeOutput: chargeOutputOf,
      snapshot,
      close: closeScope
    });
  }

  return Object.freeze({
    invokeRole, advance, dispatchOnce, finish, assertPlanning, openPlanning
  });
}

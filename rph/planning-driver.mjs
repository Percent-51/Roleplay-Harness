/**
 * O-08-R + K-11：**有界**的规划驱动器，两个协议共用一个入口。
 *
 * ## 这张卡修的是什么
 *
 * 原实现有三个真洞，全都在"同一份材料"这一条上：
 *
 * 1. **被预算裁掉的 Push 会经旧 knowledge 回灌。** 第二轮请求原本是
 *    `base.knowledge + lastRead.text` 拼出来的。可是真实核心在第二次装配时
 *    已经把被预算拒绝的旧 Push 裁掉了——于是模型被告知"你还记得那份材料"，
 *    而实际上核心已经决定这次不给它。这不是显示问题，是**披露口径分裂**：
 *    模型依据一份核心认为不该再出现的正文做决策。
 * 2. **没有 beforeSend 账本。** 请求字符预算只存在于规格里，代码里没有任何
 *    地方真的量过一次真实 body。
 * 3. **非法阶段先跑一次 next 才被发现。** 一次不该发生的模型调用 = 一次不该发生的
 *    计费与潜在曝光。
 *
 * ## 修法的核心：不再自己拼请求
 *
 * 每一轮 `next` 的输入**整体**来自 K-09 的 `projectPlanningInput` 返回值，
 * 而 K-09 的输入是本次真实核心调用的完整结果。于是"模型看到的"与"核心裁定的"
 * 在结构上是同一份东西——中间没有一条可以由 driver 追加历史的小路。
 *
 * ```text
 * 真实 prepare ──▶ K-09 projectPlanningInput ──▶ next₀
 *                                                   │ read
 * 真实 read ─────▶ K-09 projectPlanningInput ──▶ next₁（整体替换，不追加）
 * ```
 *
 * ## K-11：同一个函数里多一条**显式**协议分支
 *
 * 入口先对拍 `protocol` 与 `gateway.protocol`，两个都必须**显式**给出同一个值。
 * 没有探测、没有"形状看起来像 step-2 就切过去"、没有失败后自动降级。
 *
 * | | step-1 | step-2 |
 * |---|---|---|
 * | 工具 | 单 read | 最多 2 expand + 1 read |
 * | next | 最多 2 | 最多 4 |
 * | read 之后 | 只能 ready/unable | 只能 ready/unable |
 *
 * **所有额度都由 Controller 的 scope 消费**：`reserveNext` / `reserveRead` /
 * `reserveExpand`。本模块只按规范化输出的 `kind` 决定下一步做什么，自己不记次数；
 * 循环上界只是"再也不可能多跑一轮"的**安全网**，不是第二本账。尝试计数也是
 * Controller 的事，所以失败、重复、抛错的尝试照样计数——这里没有一条"这次不算"
 * 的分支，也没有任何隐式重试或自动 ready。
 *
 * ```text
 * step-2 浅：expand ─▶ read ─▶ ready          （3 次 next）
 * step-2 深：expand ─▶ expand ─▶ read ─▶ ready（4 次 next）
 * ```
 *
 * 一旦用过 read，目录探索就结束：**再要 expand 或 read 一律拒绝**（Controller 的
 * `reserveExpand`/`reserveRead` 是这条规则的执行者），不会有"读失败后免费重读"。
 *
 * ## 八键入口
 *
 * 旧五键（`controller/planner/gateway/inputView/budget`）**在第一次 next 之前
 * 就拒绝**，不自动降级、不猜默认值。
 *
 * ## 它仍然不做的事
 *
 * 不调引擎、不派发、不 seal、不调 `resolvePicks`、不发模型请求（`planner` 是注入的）。
 * 请求字符与输出字符都记在 Controller 的 scope 上，本模块**没有第二份余额**。
 * 也不把"转化不了"包装成成功动作：`ready` 只是准备结束，最终动作仍在别处。
 */

import { ContractError } from '../src/validate.mjs';
import { normalizePlanningStep, validatePlanningBudget } from './planning-contract.mjs';
import { projectPlanningInput, projectPlanningReply } from './knowledge-planner-adapter.mjs';

// ===========================================================================
// 常量
// ===========================================================================

/** 顶层**恰好**八个键。少一个就是配置不全，多一个就是"顺手塞点别的东西进来"。 */
const SESSION_KEYS = Object.freeze([
  'controller', 'planner', 'protocol', 'gateway', 'initial', 'budget', 'chargeOutput', 'reporting'
]);

/** 两个协议名。**显式**给出，不探测、不自动升级、不在失败后降级。 */
const PROTOCOL_STEP_ONE = 'planning-step-1';
const PROTOCOL_STEP_TWO = 'planning-step-2';
const PROTOCOLS = Object.freeze([PROTOCOL_STEP_ONE, PROTOCOL_STEP_TWO]);

/**
 * 每个协议**最多**跑几轮 next。
 *
 * 这不是第二本额度账——额度权威是 Controller 的 scope（`reserveNext` 预占超限时
 * 抛 `rph_planning_limit/next_calls`）。这里只是把"循环再也不可能多转一圈"写成
 * 看得见的上界，好让"step-1 两次 next 不得变成四次"在**结构上**成立：
 * step-1 的这条分支根本进不了第 3 轮。
 */
const MAX_NEXT = Object.freeze({
  [PROTOCOL_STEP_ONE]: 2,
  [PROTOCOL_STEP_TWO]: 4
});

/** 控制器必须提供的六个函数（O-04 的四个 + 本卡的两个）。 */
const CONTROLLER_KEYS = Object.freeze([
  'invokeRole', 'advance', 'dispatchOnce', 'finish', 'assertPlanning', 'openPlanning'
]);

/**
 * 网关的成员集合**按协议**确定。
 *
 * step-1 仍是**恰好四个**成员（O-08 的冻结接口，一个字节没变）。step-2 多一个
 * `expand`：新协议要"最多两次展开"，而展开是网关能力，不是 driver 能自己合成的
 * ——driver 没有索引、没有 current、没有会话写入权。
 *
 * 反过来说，step-2 给一个四成员网关是**接头错误**，不是"少用一个能力"。
 */
const GATEWAY_KEYS = Object.freeze({
  [PROTOCOL_STEP_ONE]: Object.freeze(['protocol', 'assertFresh', 'prepare', 'read']),
  [PROTOCOL_STEP_TWO]: Object.freeze(['protocol', 'assertFresh', 'prepare', 'read', 'expand'])
});

/** `initial` 恰好三键：不是旧 `inputView`。 */
const INITIAL_KEYS = Object.freeze(['session', 'base', 'catalogSource']);

/** 报告注册器恰好一个键。 */
const REPORTING_KEYS = Object.freeze(['onScope']);

/** base 恰好三键（K-09 合同）。 */
const BASE_KEYS = Object.freeze(['input', 'initialIntent', 'stateView']);

/**
 * 允许**原样透传**的 stale detail 白名单。
 *
 * 见 O-08 原实现里那段说明：正则分不开"结构标签"与"条目 id"，
 * 所以用显式白名单。白名单外的 detail 一律换成 `freshness`——
 * 宁可少给诊断信息，也不开一个泄漏口。
 */
const SAFE_STALE_DETAILS = Object.freeze(new Set([
  'freshness', 'stateVersion', 'epoch', 'turn', 'index', 'navigation',
  'policy', 'assembly', 'binding', 'actor', 'surface', 'roleBinding', 'handle'
]));

/** `rph_planning_invalid` 的 detail 由 O-06 用固定字面量拼出，允许更宽但仍受限。 */
const CONTRACT_DETAIL_PATTERN = /^[a-zA-Z0-9:_-]{1,64}$/;

/** 报告里 `failure.origin` 的封闭枚举。 */
const FAILURE_ORIGINS = Object.freeze([
  'controller', 'gateway', 'adapter', 'model', 'budget'
]);

/** 报告里 `failure.checkpoint` 的封闭枚举。 */
const FAILURE_CHECKPOINTS = Object.freeze([
  'entry', 'prepare', 'project_input', 'before_send', 'after_await',
  'normalize_output', 'charge_output', 'project_reply', 'read', 'expand', 'finish'
]);

// ===========================================================================
// 基础工具
// ===========================================================================

function failConfig(detail) {
  throw new ContractError('rph_orchestration_invalid', detail);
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

/** 精确键集合（顺序无关，成员完全一致）。 */
function assertExactKeys(value, expected, detail) {
  const actual = Object.keys(value).sort();
  const want = [...expected].sort();
  if (actual.length !== want.length) failConfig(detail);
  for (let i = 0; i < want.length; i += 1) {
    if (actual[i] !== want[i]) failConfig(detail);
  }
}

/** 深拷贝纯数据，保留 null 原型。**先拷贝再冻结**，绝不动调用者的对象。 */
function deepCopy(value) {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((item) => deepCopy(item));
  const copy = Object.create(Object.getPrototypeOf(value));
  for (const key of Object.keys(value)) copy[key] = deepCopy(value[key]);
  return copy;
}

function deepFreeze(value) {
  if (value === null || typeof value !== 'object') return value;
  if (Object.isFrozen(value)) return value;
  Object.freeze(value);
  for (const key of Object.keys(value)) deepFreeze(value[key]);
  return value;
}

/** 取一个**安全**的 stale detail；白名单外一律 `fallback`。 */
function safeDetailOf(error, fallback) {
  if (error instanceof ContractError && typeof error.detail === 'string'
    && SAFE_STALE_DETAILS.has(error.detail)) {
    return error.detail;
  }
  return fallback;
}

/** O-06 的 detail 透传：形状受限，但仍是**我们自己的**协议标记。 */
function contractDetailOf(error, fallback) {
  if (error instanceof ContractError && typeof error.detail === 'string'
    && CONTRACT_DETAIL_PATTERN.test(error.detail)) {
    return error.detail;
  }
  return fallback;
}

// ===========================================================================
// 入参
// ===========================================================================

/**
 * 校验并拆开会话入参。
 *
 * **八键封闭**，且旧五键在这里就被拒。这不是洁癖：
 * `runPlanningSession({ ..., state })` 一旦被接受，本模块就有了一条通往世界的引用，
 * "控制失败零世界成本"就变成一句口头承诺。
 */
function sessionOf(input) {
  if (!isPlainObject(input)) failConfig('session');
  assertExactKeys(input, SESSION_KEYS, 'session');

  const {
    controller, planner, protocol, gateway, initial, budget, chargeOutput, reporting
  } = input;

  // --- controller：六个函数都在。**不看**它的内部状态——阶段由它自己管。 ---
  if (!isPlainObject(controller)) failConfig('controller');
  for (const key of CONTROLLER_KEYS) {
    if (typeof controller[key] !== 'function') failConfig('controller');
  }

  // --- protocol：显式且必须是两个已知版本之一。不探测、不自动切版本。 ---
  if (!PROTOCOLS.includes(protocol)) failConfig('protocol');

  // --- planner：只要 `next`。没有 `read`、没有 `apply`、没有工具表。 ---
  if (!isPlainObject(planner)) failConfig('planner');
  if (typeof planner.next !== 'function') failConfig('planner');

  // --- gateway：成员集合**按协议**，`protocol` 必须与驱动逐字一致。 ---
  //
  // 这两条必须在**第一次 next / 第一次工具调用之前**成立：一次"协议是 step-2
  // 但网关只会 read"的会话，如果先跑一轮模型再说，就是一次不该发生的计费。
  if (!isPlainObject(gateway)) failConfig('gateway');
  const gatewayKeys = GATEWAY_KEYS[protocol];
  for (const key of gatewayKeys) {
    if (!Object.hasOwn(gateway, key)) failConfig('gateway');
  }
  for (const key of Object.keys(gateway)) {
    if (!gatewayKeys.includes(key)) failConfig('gateway');
  }
  for (const key of gatewayKeys) {
    if (key !== 'protocol' && typeof gateway[key] !== 'function') failConfig('gateway');
  }
  if (gateway.protocol !== protocol) failConfig('gateway');

  // --- initial：恰 `{session, base, catalogSource}`，**不是**旧 `inputView`。 ---
  if (!isPlainObject(initial)) failConfig('initial');
  assertExactKeys(initial, INITIAL_KEYS, 'initial');
  if (!isPlainObject(initial.session)) failConfig('initial');
  if (initial.session.status !== 'open') failConfig('initial');
  if (!isPlainObject(initial.base)) failConfig('initial');
  for (const key of Object.keys(initial.base)) {
    if (!BASE_KEYS.includes(key)) failConfig('initial');
  }
  for (const key of BASE_KEYS) {
    if (!Object.hasOwn(initial.base, key)) failConfig('initial');
  }
  if (!isNonEmptyString(initial.base.input)) failConfig('initial');
  if (!isPlainObject(initial.catalogSource)) failConfig('initial');

  // --- budget：显式三项。复用 O-06 的 `validatePlanningBudget` 再要求 `maxOutputChars`。 ---
  if (!isPlainObject(budget)) failConfig('budget');
  assertExactKeys(budget, ['maxRequestChars', 'maxTotalRequestChars', 'maxOutputChars'], 'budget');
  if (!isPositiveSafeInteger(budget.maxOutputChars)) failConfig('budget');
  try {
    validatePlanningBudget({
      maxRequestChars: budget.maxRequestChars,
      maxTotalRequestChars: budget.maxTotalRequestChars
    });
  } catch {
    failConfig('budget');
  }

  // --- chargeOutput：同步可信函数。它接**宿主已有**的累计账，不是新额度。 ---
  if (typeof chargeOutput !== 'function') failConfig('charge_output');

  // --- reporting：恰一个同步回调。 ---
  if (!isPlainObject(reporting)) failConfig('reporting');
  assertExactKeys(reporting, REPORTING_KEYS, 'reporting');
  if (typeof reporting.onScope !== 'function') failConfig('reporting');

  return {
    controller, planner, protocol, gateway, initial, budget, chargeOutput, reporting
  };
}

// ===========================================================================
// 错误与收尾
// ===========================================================================

/**
 * 一次会话的**上下文**：把 scope、报告、当前 checkpoint 收在一处。
 *
 * 它不持有世界、不持有 stage。`finishFailure` 是唯一的出口。
 */
function contextOf({ controller, scope }) {
  let checkpoint = 'entry';
  let origin = 'controller';

  return {
    scope,
    /** 进入实际操作前设置 checkpoint（**不反查错误码猜来源**）。 */
    at(nextCheckpoint, nextOrigin) {
      checkpoint = nextCheckpoint;
      if (nextOrigin !== undefined) origin = nextOrigin;
      return { checkpoint, origin };
    },
    current() {
      return { checkpoint, origin };
    },
    /**
     * 统一收尾：先保存首个已确定的主错误与 scope 报告，**仅当 Controller 仍在
     * planning 时**写 `stage_failed`，再抛出原错误。
     *
     * 顺序是刻意的。先抛再记会让帧永远停在 `planning`——那是一个**卡住的**回合，
     * 比失败更糟。反过来，如果外部已经推进成终态，也不再强行 transition 把
     * 原来的 stale/技术错误覆盖成另一个 phase 错误。
     */
    finishFailure(error, override = {}) {
      const code = error instanceof ContractError ? error.code : 'rph_planning_failed';
      const detail = error instanceof ContractError && typeof error.detail === 'string'
        ? error.detail
        : (override.detail ?? 'model');
      const safeOrigin = FAILURE_ORIGINS.includes(override.origin ?? origin)
        ? (override.origin ?? origin)
        : 'controller';
      const safeCheckpoint = FAILURE_CHECKPOINTS.includes(override.checkpoint ?? checkpoint)
        ? (override.checkpoint ?? checkpoint)
        : 'entry';

      let closed;
      try {
        closed = scope.close({
          status: 'failed',
          failure: { origin: safeOrigin, checkpoint: safeCheckpoint, code, detail }
        });
      } catch {
        // scope 已经关过：报告只读，不改计数。
        closed = scope.snapshot();
      }

      // 只在真实 Controller 仍在 planning 时才落 stage_failed。
      let stillPlanning = true;
      try {
        controller.assertPlanning();
      } catch {
        stillPlanning = false;
      }
      if (stillPlanning) {
        try {
          controller.advance({ type: 'stage_failed', code, detail });
        } catch {
          // 推进失败不改变已经确定的主错误。
        }
      }
      void closed;
      throw error instanceof ContractError ? error : new ContractError(code, detail);
    }
  };
}

// ===========================================================================
// 新鲜度
// ===========================================================================

/**
 * 现取一次权威复核。
 *
 * K-05 原语成功返回 `undefined`、失败抛错。**任何非 `undefined` 的返回值**
 * 都是接头错误——一个"检查器多说了点什么"不能被读成"通过"。
 *
 * Promise / thenable 一律拒：本卡不在 `authorize` 到 `dispatch` 之间加异步窗口。
 */
function assertFreshNow(gateway, session) {
  let verdict;
  try {
    verdict = gateway.assertFresh({ session });
  } catch (error) {
    // typed stale 保留原 code 与安全 detail；其余归 freshness 接头失败。
    if (error instanceof ContractError
      && (error.code === 'rph_planning_stale' || error.code === 'rph_binding_stale')) {
      throw new ContractError(error.code, safeDetailOf(error, 'freshness'));
    }
    throw new ContractError('rph_planning_failed', 'freshness');
  }
  if (verdict !== undefined) {
    if (verdict !== null && typeof verdict.then === 'function') {
      throw new ContractError('rph_planning_failed', 'freshness');
    }
    throw new ContractError('rph_planning_failed', 'freshness');
  }
}

// ===========================================================================
// 唯一入口
// ===========================================================================

/**
 * 跑一次规划会话，两个协议共用一个入口。
 *
 * - `planning-step-1`：最多 1 read、最多 2 次 next（与 O-08 逐字一致）；
 * - `planning-step-2`：最多 2 expand + 1 read、最多 4 次 next。
 *
 * 协议**必须**显式给出，且必须与 `gateway.protocol` 逐字相同；两者不匹配在第一次
 * next 之前就拒绝，零模型调用、零工具调用。
 *
 * @returns {Promise<{
 *   status: 'ready'|'unable',
 *   step: object, nextCalls: number, reads: number,
 *   lastRead: object|null, phase: string,
 *   knowledgeSession: object, selectionCommand: object|null, planningReport: object
 * }>}
 */
export async function runPlanningSession(input) {
  const config = sessionOf(input);
  const {
    controller, planner, protocol, gateway, initial, budget, chargeOutput, reporting
  } = config;

  // ---- 0. 阶段守卫：**任何副作用之前** -------------------------------------
  //
  // 这是 O8-C 的修法。原实现在这里什么都没有，于是"非法阶段"要等末尾落终局
  // 推进时才发现——那时代码已经跑过一次 next 了。
  try {
    controller.assertPlanning();
  } catch {
    failConfig('phase');
  }

  // ---- 1. 开 scope，注册只读报告 -------------------------------------------
  let scope;
  try {
    scope = controller.openPlanning({
      protocol,
      session: initial.session,
      budget,
      chargeOutput
    });
  } catch (error) {
    if (error instanceof ContractError && error.code === 'rph_controller_invalid') {
      // `protocol` 与 `budget` 是配置问题，其余归 scope/phase。
      if (error.detail === 'protocol') failConfig('protocol');
      if (error.detail === 'budget') failConfig('budget');
      if (error.detail === 'scope') failConfig('phase');
      failConfig('phase');
    }
    throw error;
  }

  const ctx = contextOf({ controller, scope });

  // `onScope` 只注册一次；它拿到的是**只读快照函数**，不是可写账本。
  // 若注册回调自己抛错，在**模型调用之前**停止——不忽略观察者错误继续工作。
  try {
    reporting.onScope(() => scope.snapshot());
  } catch {
    ctx.finishFailure(new ContractError('rph_orchestration_invalid', 'reporting'));
  }

  // `initial.base` 在入口取**独立深快照**，后续不再重新读取调用者可变对象。
  //
  // `catalogSource` 分两种：
  //
  // - **step-1**：入口那份扁平叶集合就是全部目录，整个会话不会再变（read 不发布新卡），
  //   所以沿用入口深快照，行为与 O-08 一字不差；
  // - **step-2**：目录**会变**（expand 往会话里追加已发布面板）。真正的权威因此只能是
  //   会话本身，每一轮都从 `scope.getSession().panels` 现取——本模块不决定"什么被发布了"，
  //   它只是把 K-05 已经发布的那一份交给 K-09，再由 K-09 与会话逐字节对拍。
  //
  // 入口仍然校验调用者给的那份的形状，好让"协议/种类写错"是配置错误，而不是第一次
  // 投影时才炸成适配器错误。
  const base = deepFreeze(deepCopy(initial.base));
  const initialCatalogSource = deepFreeze(deepCopy(initial.catalogSource));
  if (protocol === PROTOCOL_STEP_TWO) {
    if (initialCatalogSource.protocol !== protocol) failConfig('initial');
    if (initialCatalogSource.kind !== 'published-panels') failConfig('initial');
    if (!Array.isArray(initialCatalogSource.panels)) failConfig('initial');
  }
  /** 本轮交给 K-09 的目录来源。step-2 **每轮现取**，绝不缓存上一轮的面板。 */
  const catalogSourceFor = () => (protocol === PROTOCOL_STEP_TWO
    ? {
      protocol,
      kind: 'published-panels',
      panels: deepCopy(scope.getSession().panels)
    }
    : initialCatalogSource);

  const limit = Object.freeze({ protocol, maxOutputChars: budget.maxOutputChars });
  let nextCalls = 0;
  let reads = 0;
  let lastRead = null;

  /**
   * 一轮完整的 `next`：投影 → ticket → await → 守卫/freshness → settle → 归一 → charge。
   *
   * ## await 之后的顺序是**冻结**的
   *
   * ```text
   * 真实阶段守卫 → 真实 freshness → ticket 的 hook 错误/用法
   *   → 模型抛错或成功 raw → O-06 规范化 → 共享 charge
   * ```
   *
   * raw 只暂存：在 freshness 之前**不读 kind、不展开对象、不 normalize、不 charge**。
   * 否则一次已经 stale 的输出会被当成下一步的依据。
   */
  const runTurn = async ({ session, material, counterSnapshot }) => {
    ctx.at('project_input', 'adapter');
    assertFreshNow(gateway, session);

    let projection;
    try {
      projection = projectPlanningInput({
        protocol,
        session,
        base,
        catalogSource: catalogSourceFor(),
        material,
        counterSnapshot
      });
    } catch (error) {
      // K-09 的 typed 合同失败保留 code/detail；其余是适配器接头失败。
      if (error instanceof ContractError && error.code === 'rph_knowledge_adapter_invalid') {
        ctx.finishFailure(new ContractError('rph_planning_failed', 'adapter'),
          { origin: 'adapter', checkpoint: 'project_input' });
      }
      if (error instanceof ContractError) ctx.finishFailure(error);
      ctx.finishFailure(new ContractError('rph_planning_failed', 'adapter'));
    }

    // 从这一步起，本轮请求的**唯一**来源就是 K-09 的返回值。
    // 没有任何 `base.knowledge + lastRead` 的位置。
    const ticket = scope.openInvocation({
      projection,
      // 与本次 inputView **同源**的准入记录（同一份核心结果）。
      admission: material.coreResult.admission,
      assertFresh: () => assertFreshNow(gateway, scope.getSession())
    });

    ctx.at('before_send', 'adapter');
    let raw;
    /**
     * `planner.next` 可能在 `invoke` 内部**同步**抛错。这时要区分两件事：
     *
     * - ticket 自己抛（没调 hook、重复 hook、阶段不对）→ adapter 接头失败；
     * - hook 已经放行、`planner.next` 抛 → **模型**失败。
     *
     * 两者的区别不在错误本身，而在"抛之前发生了什么"。所以这里用一层薄包装
     * 把"确实是 planner 抛的"这件事记下来，而不是事后按错误码倒猜来源。
     */
    let plannerThrew = null;
    const watched = {
      next(view, invokeContext) {
        try {
          return planner.next(view, invokeContext);
        } catch (error) {
          plannerThrew = error;
          throw error;
        }
      }
    };
    try {
      raw = ticket.invoke(watched);
    } catch (error) {
      if (plannerThrew === null) {
        // `invoke` 自己抛（ticket 状态/阶段）归 adapter 接头失败。
        ctx.finishFailure(error instanceof ContractError
          ? error
          : new ContractError('rph_planning_failed', 'adapter'),
        { origin: 'adapter', checkpoint: 'before_send' });
      }
      // 模型同步抛：走与异步 reject **完全相同**的收尾顺序。
      raw = rejectedTurn();
    }

    // ---- await -------------------------------------------------------------
    let settledRaw;
    try {
      settledRaw = await raw;
    } catch {
      rejectedTurn();
    }

    /**
     * 模型失败（同步抛或异步 reject）的统一收尾。
     *
     * 顺序与成功路径**一致**：真实阶段守卫 → 真实 freshness → ticket 的 hook 合同
     * → 才归 model 失败。reject 路径也检查——不能只有成功路径检查。
     *
     * 这也修掉了 O8-D 的一个具体形态：await 抛错时如果先归 model，就会把一次
     * 已经发生的 stale 说成"模型坏了"。
     */
    function rejectedTurn() {
      ctx.at('after_await', 'model');
      try {
        controller.assertPlanning();
      } catch {
        ctx.finishFailure(new ContractError('rph_orchestration_invalid', 'phase'),
          { origin: 'controller', checkpoint: 'after_await' });
      }
      try {
        assertFreshNow(gateway, scope.getSession());
      } catch (error) {
        ctx.finishFailure(error, { origin: 'gateway', checkpoint: 'after_await' });
      }
      try {
        ticket.settle();
      } catch (error) {
        ctx.finishFailure(error, { origin: 'adapter', checkpoint: 'after_await' });
      }
      ctx.finishFailure(new ContractError('rph_planning_failed', 'model'),
        { origin: 'model', checkpoint: 'after_await' });
    }

    // ---- await 之后：先守卫、再 freshness，最后才碰结果 ----------------------
    ctx.at('after_await', 'controller');
    try {
      controller.assertPlanning();
    } catch {
      ctx.finishFailure(new ContractError('rph_orchestration_invalid', 'phase'),
        { origin: 'controller', checkpoint: 'after_await' });
    }
    try {
      assertFreshNow(gateway, scope.getSession());
    } catch (error) {
      ctx.finishFailure(error, { origin: 'gateway', checkpoint: 'after_await' });
    }

    // ---- ticket 的 hook 合同 ------------------------------------------------
    ctx.at('after_await', 'adapter');
    try {
      ticket.settle();
    } catch (error) {
      ctx.finishFailure(error, { origin: 'adapter', checkpoint: 'before_send' });
    }

    // ---- 归一（此时才第一次读 raw）-----------------------------------------
    ctx.at('normalize_output', 'model');
    let step;
    try {
      step = normalizePlanningStep(settledRaw, limit);
    } catch (error) {
      const code = error instanceof ContractError ? error.code : 'rph_planning_invalid';
      const detail = contractDetailOf(error, 'step');
      ctx.finishFailure(new ContractError(code, detail),
        { origin: 'model', checkpoint: 'normalize_output' });
    }

    // ---- 唯一的输出累计 charge ----------------------------------------------
    ctx.at('charge_output', 'budget');
    try {
      scope.chargeOutput(step);
    } catch (error) {
      // **原错误交回宿主**：不倒猜已提交/已派发事实，也不吞成 unable。
      ctx.finishFailure(error, { origin: 'budget', checkpoint: 'charge_output' });
    }

    // ---- 投影成**内部命令**（每轮，不是只在收尾）-----------------------------
    //
    // 这一跳不是可选的装饰：两个协议的规范化输出**形状不同**。
    //
    // ```text
    // step-1  { kind: 'read',  handle }
    // step-2  { kind: 'access', request: { catalogViewId, read, expand } }
    // ```
    //
    // 循环要知道"下一步读还是展开"，只有 K-09 知道——它同时校 `catalogViewId`
    // 与已发布句柄。**驱动自己解析 `request.read[0]` 就是第二套协议实现**，
    // 而且要在这里重新做一遍视图对拍。所以每轮都投影，循环只认命令的 `kind`。
    ctx.at('project_reply', 'adapter');
    let command;
    try {
      command = projectPlanningReply({
        protocol,
        session: scope.getSession(),
        invocation: projection.invocation,
        normalizedStep: step
      });
    } catch (error) {
      ctx.finishFailure(error instanceof ContractError
        ? error
        : new ContractError('rph_planning_failed', 'adapter'),
      { origin: 'adapter', checkpoint: 'project_reply' });
    }

    return { step, command, inputView: projection.inputView };
  };

  // ---- 第 1 轮 --------------------------------------------------------------
  //
  // 两个协议在这里**完全同形**：先现场 freshness，再预占 next，再拿一次真实
  // prepare 结果，然后投影 + 发包。差异全部在下面的"拿到 kind 之后做什么"。
  ctx.at('prepare', 'gateway');
  try {
    assertFreshNow(gateway, scope.getSession());
  } catch (error) {
    ctx.finishFailure(error, { origin: 'gateway', checkpoint: 'prepare' });
  }

  let counters;
  try {
    counters = scope.reserveNext();
  } catch (error) {
    ctx.finishFailure(error, { origin: 'controller', checkpoint: 'entry' });
  }

  let view;
  let coreResult;
  ctx.at('prepare', 'gateway');
  try {
    view = scope.allocateView();
    coreResult = gateway.prepare({ session: scope.getSession(), viewContext: view });
    if (!isPlainObject(coreResult)) throw new ContractError('rph_planning_failed', 'prepare');
    if (coreResult !== null && typeof coreResult.then === 'function') {
      throw new ContractError('rph_planning_failed', 'prepare');
    }
  } catch (error) {
    ctx.finishFailure(error instanceof ContractError
      ? error
      : new ContractError('rph_planning_failed', 'prepare'), { origin: 'gateway' });
  }

  let turn = await runTurn({
    session: scope.getSession(),
    material: { kind: 'initial', coreResult },
    counterSnapshot: counters
  });
  nextCalls += 1;

  // ---- 有界循环：每圈恰好消费一次**刚拿到**的规范化输出 ----------------------
  //
  // `maxNext` 是协议的**结构上界**（step-1 = 2，step-2 = 4），不是额度账本：
  // 额度由 Controller 的 `reserveNext` 记。这个上界只保证一件事——
  // **step-1 的这条分支根本进不了第 3 圈**，不是"靠运行时不巧没有第 3 次"。
  const maxNext = MAX_NEXT[protocol];

  for (let round = 1; round <= maxNext; round += 1) {
    // 终局：ready / unable 都直接收。**没有**"再补一次工具"的余地。
    if (turn.step.kind === 'ready' || turn.step.kind === 'unable') {
      return conclude(turn);
    }

    // 还剩额度才允许再跑一轮 next。用完就交给下面的终止段：**绝不**自动 ready。
    if (round === maxNext) break;

    if (turn.command.kind === 'expand') {
      // ---- expand（只有 step-2 会到这里）-----------------------------------
      //
      // 顺序与 read 完全一致：阶段 → freshness → Controller 预占 → 工具。
      // 预占发生在**调用之前**，所以"展开失败/重复展开"也照样记一次尝试。
      ctx.at('expand', 'controller');
      try {
        controller.assertPlanning();
        assertFreshNow(gateway, scope.getSession());
        scope.reserveExpand();
      } catch (error) {
        ctx.finishFailure(error instanceof ContractError
          ? error
          : new ContractError('rph_planning_failed', 'freshness'),
        { origin: error instanceof ContractError
          && (error.code === 'rph_planning_limit' || error.code === 'rph_planning_invalid'
            || error.code === 'rph_planning_no_progress')
          ? 'controller'
          : 'gateway', checkpoint: 'expand' });
      }

      let expansion;
      try {
        expansion = scope.invokeExpand(() => gateway.expand({
          session: scope.getSession(),
          handle: turn.command.handle
        }));
        if (!isPlainObject(expansion)) {
          throw new ContractError('rph_planning_failed', 'expand');
        }
        if (expansion !== null && typeof expansion.then === 'function') {
          throw new ContractError('rph_planning_failed', 'expand');
        }
      } catch (error) {
        ctx.finishFailure(error instanceof ContractError
          ? error
          : new ContractError('rph_planning_failed', 'expand'), { origin: 'gateway' });
      }

      // 后继会话：**后续一律用它**。展开只推进一格，退回或跳跃都被 Controller 拒。
      ctx.at('expand', 'gateway');
      try {
        scope.acceptSession(expansion.nextSession);
      } catch (error) {
        ctx.finishFailure(error instanceof ContractError
          ? error
          : new ContractError('rph_planning_failed', 'expand'), { origin: 'gateway' });
      }

      // expand **不产生正文视图**：下一轮的材料必须重新 prepare 一次。
      // 这不是"再读一次"，是"目录变了，装配要跟上"。
      //
      // 访问之前先现场取一次 current：`prepare` 自己也会校 freshness，但这里**显式**
      // 再取一次，好让"每次访问前都重新取得 current"这条在调用序列上看得见。
      let prepared;
      ctx.at('prepare', 'gateway');
      try {
        assertFreshNow(gateway, scope.getSession());
        const prepareView = scope.allocateView();
        prepared = gateway.prepare({ session: scope.getSession(), viewContext: prepareView });
        if (!isPlainObject(prepared)) throw new ContractError('rph_planning_failed', 'prepare');
        if (prepared !== null && typeof prepared.then === 'function') {
          throw new ContractError('rph_planning_failed', 'prepare');
        }
      } catch (error) {
        ctx.finishFailure(error instanceof ContractError
          ? error
          : new ContractError('rph_planning_failed', 'prepare'), { origin: 'gateway' });
      }

      try {
        counters = scope.reserveNext();
      } catch (error) {
        ctx.finishFailure(error, { origin: 'controller', checkpoint: 'entry' });
      }

      turn = await runTurn({
        session: scope.getSession(),
        material: { kind: 'expand', coreResult: prepared, expansionResult: expansion },
        counterSnapshot: counters
      });
      nextCalls += 1;
      continue;
    }

    // ---- read（两个协议都有，但各至多一次）---------------------------------
    ctx.at('read', 'controller');
    try {
      controller.assertPlanning();
      assertFreshNow(gateway, scope.getSession());
      scope.reserveRead();
    } catch (error) {
      ctx.finishFailure(error instanceof ContractError
        ? error
        : new ContractError('rph_planning_failed', 'freshness'),
      { origin: error instanceof ContractError && error.code === 'rph_planning_limit'
        ? 'controller'
        : 'gateway', checkpoint: 'read' });
    }
    reads += 1;

    let readView;
    let readResult;
    try {
      readView = scope.allocateView();
      readResult = scope.invokeRead(() => gateway.read({
        session: scope.getSession(),
        handle: turn.command.handle,
        viewContext: readView
      }));
      if (!isPlainObject(readResult)) throw new ContractError('rph_planning_failed', 'read');
      if (readResult !== null && typeof readResult.then === 'function') {
        throw new ContractError('rph_planning_failed', 'read');
      }
    } catch (error) {
      // 技术失败**原样上交**：不伪造成 unavailable，不回退旧 picks，不重试。
      ctx.finishFailure(error instanceof ContractError
        ? error
        : new ContractError('rph_planning_failed', 'read'), { origin: 'gateway' });
    }

    // 后继会话：**后续检查一律使用它**。
    ctx.at('read', 'gateway');
    try {
      scope.acceptSession(readResult.nextSession);
    } catch (error) {
      ctx.finishFailure(error instanceof ContractError
        ? error
        : new ContractError('rph_planning_failed', 'read'), { origin: 'gateway' });
    }

    // ---- 读后一轮：输入**整体**来自 K-09，不追加任何历史 --------------------
    try {
      counters = scope.reserveNext();
    } catch (error) {
      ctx.finishFailure(error, { origin: 'controller', checkpoint: 'entry' });
    }

    turn = await runTurn({
      session: scope.getSession(),
      material: { kind: 'read', coreResult: readResult },
      counterSnapshot: counters
    });
    nextCalls += 1;

    // `lastRead`（step-1）与 `lastAccess`（step-2）都只取**本轮 K-09 的**回执，
    // 不从网关原始结果另造一份——两份回执迟早会漂移。
    lastRead = protocol === PROTOCOL_STEP_ONE
      ? turn.inputView.lastRead
      : turn.inputView.lastAccess;
  }

  // ---- 终止：最后一次 next 之后仍要工具 --------------------------------------
  //
  // 到这里 next 额度已经用满，**绝不再跑一轮模型**。错误由 Controller 的额度判定
  // 给出（step-1 的第二条 read 是 `read_attempts`，read 之后的 expand 是
  // `no_progress`），而不是本模块另编一个"太多次了"。
  ctx.at(turn.command.kind === 'expand' ? 'expand' : 'read', 'controller');
  try {
    if (turn.command.kind === 'expand') {
      scope.reserveExpand();
    } else {
      scope.reserveRead();
    }
  } catch (error) {
    ctx.finishFailure(error instanceof ContractError
      ? error
      : new ContractError('rph_planning_failed', 'freshness'),
    { origin: error instanceof ContractError ? 'controller' : 'gateway',
      checkpoint: turn.command.kind === 'expand' ? 'expand' : 'read' });
  }
  // 额度竟然没拦住 = 结构上界与 Controller 的额度不一致。按 next 次数终止，
  // **不**再发一次请求，也不把这次请求包装成 ready。
  ctx.finishFailure(new ContractError('rph_planning_limit', 'next_calls'),
    { origin: 'controller', checkpoint: 'entry' });

  // -------------------------------------------------------------------------
  // 收尾
  // -------------------------------------------------------------------------



  /**
   * 成功收尾：封闭 scope，交出**已经在 `runTurn` 里投影好**的内部命令。
   *
   * 命令**不是**授权：`ready` 之后 Controller 还要先校 freshness、seal、再交给
   * 同一个 K-08。本模块到此为止，不 seal、不解析选择、不派发。
   */
  function conclude({ step, command }) {
    ctx.at('finish', 'controller');
    // 阶段推进走**既有**事件：ready → `planning_ready`，unable → `planning_stopped`。
    let frame;
    try {
      frame = controller.advance({
        type: step.kind === 'ready' ? 'planning_ready' : 'planning_stopped'
      });
    } catch {
      ctx.finishFailure(new ContractError('rph_orchestration_invalid', 'phase'),
        { origin: 'controller', checkpoint: 'finish' });
    }
    if (!isPlainObject(frame) || !isNonEmptyString(frame.phase)) {
      ctx.finishFailure(new ContractError('rph_orchestration_invalid', 'phase'),
        { origin: 'controller', checkpoint: 'finish' });
    }

    const planningReport = scope.close({ status: step.kind === 'ready' ? 'ready' : 'unable' });

    return Object.freeze({
      status: step.kind === 'ready' ? 'ready' : 'unable',
      step,
      nextCalls,
      reads,
      lastRead,
      phase: frame.phase,
      // 宿主私有：当前知识会话、ready 时的 K-09 命令（其余 null）、报告。
      // **不**交给最终模型，也**不**声称是 O-11 的动作证明。
      knowledgeSession: scope.getSession(),
      selectionCommand: step.kind === 'ready' ? command : null,
      planningReport
    });
  }
}

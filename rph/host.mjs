import { ContractError } from '../src/validate.mjs';
import { contentHashOf } from '../src/authoring.mjs';
import { CONTENT_RATINGS } from '../src/context-disclosure.mjs';
import { createContextIndex, ctxSearch } from '../src/context-tools.mjs';
import { ctxState } from '../src/context-state.mjs';
import { sceneCandidates } from '../src/context-scene.mjs';
import { proposeContextPlan } from '../src/context-proposal.mjs';
import { buildRunTrace } from '../src/run-trace.mjs';
import { ACTION_DISPATCH, actionCatalogFor } from './actions.mjs';
import { assertContextBinding, contextEnvelopeOf } from '../reference/engine.mjs';
import { TURN_MODES, createTurnFrame } from './turn-contract.mjs';
import { createLegacyBindings } from './turn-bindings.mjs';
import { createTurnController } from './turn-controller.mjs';
import { runPlanningSession } from './planning-driver.mjs';
import { classifyStageOutcome, selectLegacyExit } from './turn-outcome.mjs';
import { compileKnowledgeCatalog, projectCatalog } from '../src/context-catalog.mjs';
import { assertKnowledgeFresh, createKnowledgeSession, expandCatalog } from './knowledge-session.mjs';
import {
  prepareInitialKnowledge, readKnowledge as readKnowledgeOf
} from './knowledge-gateway.mjs';
/**
 * RPH-0a：最小宿主契约与确定性回合闭环。
 *
 * 这个模块只做**编排**，不新增任何裁决语义：
 * - 引擎（`reference/engine.mjs`）是唯一提交点；
 * - 上下文（9D-1/9D-2）负责披露、投影、预算；
 * - trace（9D-3c）负责审计；
 * - 模型与授权策略由调用方注入，本模块不接网络/文件/时间/随机源。
 *
 * 四条安全边界在这里被钉死：
 * 1. **plan → action 证明**：`action.planHash` 必须等于本回合算出的 `planHash`；
 * 2. **宿主授权**：`policy.authorize` 不返回 `true` 就不调用引擎；
 * 3. **输出预算**：input / 模型输出 / 动作参数 / 叙述各有上限，超限不提交；
 * 4. **ephemeral 绑定**：每回合开始与动作提交后都从 `state` 重建 envelope。
 */

export const RPH_HOST_SCHEMA_VERSION = 'rph-host-0.1';

/** 9D-1 的 surface 枚举（宿主不自己发明新值）。 */
const SURFACES = new Set(['planner', 'narrator', 'npc', 'ui', 'authoring']);

/** 模型可返回的意图种类（只做元数据，不参与裁决）。 */
const INTENT_KINDS = new Set(['act', 'say', 'ask', 'wait']);

/** 9D-2c 允许模型填的槽位。 */
const PROPOSABLE_SLOTS = new Set(['L2', 'L3', 'L4', 'L5']);

const PICK_KEYS = new Set(['candidateId', 'slot', 'reason']);

/**
 * 动作白名单 → 引擎函数（**投影 A**）。
 *
 * RPH-0C 第 2 步起，这张表不再由宿主自己写：它是 `rph/actions.mjs` 里
 * `ACTION_REGISTRY` 的派生投影。宿主只 import 它，不再 import 任何 `apply*`——
 * 于是「宿主接了哪些动作」只有一个出处，目录（投影 B）与派发不可能漂移。
 *
 * 仍然只映射**已存在**的 `apply*`；宿主不做参数形状判断（那是引擎的职责），
 * 也不向引擎传 `authorized`（授权已在第 11 步完成，见 `runRphTurn`）。
 */
const DEFAULT_ALLOWLIST = Object.freeze(Object.keys(ACTION_DISPATCH));

/**
 * 动作**别名表**（方案 A：宿主层兜底）。
 *
 * ## 为什么放在宿主、不放在 system prompt
 *
 * 提示词是**建议**，模型完全可以不照做；宿主是**裁决点**，别名在这里做就只有一种
 * 生效路径，且能被测试逐条钉住。「看四周」是最高频的 RP 动作，不能靠模型每次都
 * 恰巧吐出 `search` 这个内部字面量。
 *
 * ## 三条硬边界
 *
 * 1. **只做同义词映射，不造动作**：目标必须已经在 `ACTION_DISPATCH` 里
 *    （模块加载时的自检循环会直接抛错，见下面 `ACTION_ALIASES` 之后那段）。
 *    `teleport` 这类词没有别名，行为与接线前**完全一致**——仍然
 *    `rph_action_unsupported('teleport')`。
 * 2. **不绕过任何一道闸**：别名在 `normalizeAction` 里、`planHash` 比对与白名单
 *    检查**之前**生效，解析后的动作照样要过 planHash、绑定复核、`policy.authorize`、
 *    白名单、参数长度预算。别名只改「叫什么」，不改「能不能做」。
 * 3. **只映射到同一件事**：`look_around`/`look`/`examine`/… 都是「在当前位置观察」，
 *    与 `applySearch` 的语义（有光看痕迹、黑暗只能摸索）一致。这里**不**做
 *    「看 → 顺便拿走」之类的复合映射，也不把 `hide` 的别名硬塞进 `search`。
 *
 * 别名解析是**幂等**的：规范名不在表里，解析结果就是它自己。
 */
const ACTION_ALIASES = Object.freeze({
  look_around: 'search',
  look: 'search',
  examine: 'search',
  inspect: 'search',
  search_around: 'search',
  look_about: 'search',
  observe_surroundings: 'search',
  // hide 的同义词：只说「躲」，不说「蹲下/躺下」这类可能另有含义的词。
  hide_self: 'hide',
  sneak_hide: 'hide'
});

/** 模块加载期自检：别名的目标必须真的是已接入的动作（别名不能造动作）。 */
for (const [alias, target] of Object.entries(ACTION_ALIASES)) {
  if (!Object.hasOwn(ACTION_DISPATCH, target)) {
    throw new Error(`rph_host_aliases_invalid:${alias}->${target}`);
  }
}

/**
 * 把模型给的动作名解析成**宿主已接入**的规范名。
 *
 * 只做同义词归一：表里没有的词**原样返回**，于是 `teleport` 仍然走到
 * `rph_action_unsupported('teleport')`——别名不会凭空造出一个动作。
 */
function canonicalActionType(actionType) {
  return Object.hasOwn(ACTION_ALIASES, actionType) ? ACTION_ALIASES[actionType] : actionType;
}

/**
 * R1-1 的默认授权来源：**不授予任何 permission**。
 *
 * 冻结的空函数——宿主拿到的 `permissionsProvider` 永远可直接调用，
 * 调用方不需要判 `null`。行为等价于 RPH-0a（`truth` 级条目恒被拒）。
 */
const NO_PERMISSIONS = () => Object.freeze([]);

/**
 * O-09：编排报告协议版本。
 *
 * 它与 `run-trace-0.1` **不是**同一个域：RunTrace 只记符合旧 schema 的工具与最终计划，
 * 它的单一 `model` 字段无法冒充本回合所有实际调用身份（规格 §2.4）。跨绑定证据以
 * 这份报告为准，**不扩 RunTrace schema**。
 */
export const ORCHESTRATION_REPORT_SCHEMA_VERSION = 'orchestration-report-0.1';

/**
 * O-09：`planner-v1` 接受的规划限额键（**封闭**）。
 *
 * 正好是 K-05 目录视图必须发布的三个上限（`rph/knowledge-session.mjs` 的 `LIMIT_KEYS`）。
 *
 * ## 输出预算**不**在这里
 *
 * 规格 §4.3 要求新 `next` 的规范化输出"沿用 `policy.maxOutputChars`，纳入累计输出预算"。
 * 既然如此，就不该再收一个 `planningLimits.maxOutputChars`——两个来源必然分叉，
 * 而分叉时没人知道该信哪一个。所以这里只收 K-05 要的那三个，
 * 输出预算一律读 `host.limits.maxOutputChars`。
 */
const PLANNING_LIMIT_KEYS = Object.freeze(['maxExpand', 'maxRead', 'maxHandlesPerOperation']);

/**
 * O-09：**知道名字但现在还不能兑现**的限额键。
 *
 * 规格 §4.3 给它们定了执行点——`invokeContext.beforeSend(body)`，属 O-10。
 * 单独列出来只为一条：调用方传了它们时能拿到 `planningLimits:deferred` 而不是
 * 一个含糊的 `planningLimits`，从而立刻知道"不是拼错了，是这张卡还没有"。
 *
 * **不把它们塞进 `PLANNING_LIMIT_KEYS` 就算通过**：那样会接受一个永远不触发的
 * 限额，等于给调用方一个假的预算承诺。
 */
const PLANNER_BUDGET_DEFERRED_KEYS = Object.freeze(['maxRequestChars', 'maxTotalRequestChars']);

/**
 * O-08-R：K-09 step-1 的协议名。
 *
 * 写成常量而不是到处重复字面量：驱动器入口会拿它与 `gateway.protocol` 逐字比对，
 * 两处漂一个字就是"接头对不上"，而那种失败很难从错误码看出来。
 */
const PLANNING_PROTOCOL = 'planning-step-1';

/**
 * O-08-R：**宿主内部**的请求字符预算。
 *
 * ## 为什么是常量而不是配置项
 *
 * 规格 §4.3 把 `maxRequestChars` / `maxTotalRequestChars` 定为 `planningBudget` 的显式
 * 配置。但 O-09 的创建期校验**明确拒绝**调用方传它们（`planningLimits:deferred`），
 * 理由写在 `PLANNER_BUDGET_DEFERRED_KEYS` 上：还没有真实请求构造，收下就是一个永远
 * 不触发的假承诺。
 *
 * 而 O-08-R 的驱动器**要求**这三项必须显式给全（不给无限默认值）。两边的交集只有
 * 一个诚实解：宿主**现在**就给一份真实生效的内部预算，并在文档里写明它来自宿主而
 * 非世界包配置。等到 O-10 真正构造请求、需要按世界调参时，再把它升级成配置项并由
 * 创建期校验接管——那时 `deferred` 才该被删掉。
 *
 * 数值取规格 §2.1 的示例量级（32k / 64k），**不是**任何 provider 的 token 承诺。
 */
const PLANNING_REQUEST_BUDGET = Object.freeze({
  maxRequestChars: 32000,
  maxTotalRequestChars: 64000
});

/**
 * O-08-R：驱动器要的三项预算。
 *
 * 输出预算**仍然只**取 `limits.maxOutputChars`（`policy` 那一份）：不新增第二份输出
 * 额度，否则两处必然分叉。
 */
function planningBudgetOf(limits) {
  return Object.freeze({
    maxRequestChars: PLANNING_REQUEST_BUDGET.maxRequestChars,
    maxTotalRequestChars: PLANNING_REQUEST_BUDGET.maxTotalRequestChars,
    maxOutputChars: limits.maxOutputChars
  });
}

const DEFAULT_LIMITS = Object.freeze({
  maxInputChars: 4000,
  maxOutputChars: 2000,
  maxActionParamsChars: 2000,
  maxNarrationChars: 4000
});

// --- 小工具 -------------------------------------------------------------------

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

/**
 * R1-2：把动作压成**可感知事实**，交给 NPC 演员。
 *
 * NPC 在同一个地点、亲眼看着这件事发生，所以它能感知到的就是
 * 「有人在这里做了什么类型的事」。它**不需要**知道：
 *
 * - 玩家的原始输入（那是玩家的措辞，可能带计划/推测）；
 * - `intent.query`（那是**规划器内部**的检索词，不是玩家说出口的话）；
 * - 动作参数（拿了哪个物件、多少数量——这些走 `ctxHistory` 的目击摘要，
 *   只给真的看见了的那几个 NPC）。
 *
 * 所以这里只拼 `动作类型 + 地点`，而且用中性词，不夹带任何玩家侧文本。
 */
const ACTION_VERBS = Object.freeze({
  take: '拿走了一些东西',
  put: '放下了一些东西',
  open: '打开了什么',
  close: '关上了什么',
  unlock: '给什么开了锁',
  move: '走动了一下',
  ask: '开口问了些什么',
  // 新增两个动作的可感知事实：NPC 只需要知道「在四处看/在躲」，不需要知道细节。
  search: '四处看了看',
  hide: '躲了起来'
});

function perceivableActionOf(actionType, placeId) {
  const verb = ACTION_VERBS[actionType] ?? '做了点什么';
  const place = isNonEmptyString(placeId) ? placeId : 'unknown';
  return `玩家在 ${place} ${verb}`;
}

/** 宿主配置错误：只在 `createRphHost` 里抛。 */
function failHost(detail) {
  throw new ContractError('rph_host_invalid', detail);
}

/**
 * 回合内中止：内部信号，由 `runRphTurn` 统一转成 `{ ok:false, error }`。
 * 用异常做控制流是为了让管线可以“就地失败”，不必层层返回 `null` 再判空。
 */
class RphAbort extends Error {
  constructor(code, detail) {
    super(`${code}:${detail}`);
    this.name = 'RphAbort';
    this.code = code;
    this.detail = detail;
  }
}

function abort(code, detail) {
  throw new RphAbort(code, detail);
}

/** 用于输出预算近似：任何值都安全取长度。 */
function jsonLength(value) {
  try {
    const text = JSON.stringify(value);
    return text === undefined ? 0 : text.length;
  } catch {
    return Infinity;
  }
}

// --- createRphHost ------------------------------------------------------------

/**
 * 校验并冻结一份宿主编排配置。
 *
 * 这里的失败是**调用方的编程错误**（不是模型错误），因此抛 `ContractError`；
 * 回合运行期的失败一律由 `runRphTurn` 转成 `{ ok:false }`，不抛给调用方。
 */
export function createRphHost(input) {
  if (!isPlainObject(input)) failHost('state');
  const {
    state, index, model, policy, template, budget,
    surface = 'planner',
    actorId = 'player',
    ratingLimit = 'general',
    contextQuery = null,
    npcActors = null,
    permissionsProvider = null,
    sceneSupply = false
  } = input;

  if (!isPlainObject(state) || !isPlainObject(state.run) || !isPlainObject(state.world)) {
    failHost('state');
  }
  // 索引交给 9D-2b 的规范化做一次早校验：坏索引在这里就变成宿主配置错误。
  if (!Array.isArray(index)) failHost('index');
  let normalizedIndex;
  try {
    normalizedIndex = createContextIndex(index);
  } catch {
    failHost('index');
  }

  // 阶段 A-4：场景供给开关 ----------------------------------------------------
  //
  // **只接受 boolean**（默认 `false`）。`'yes'` / `1` / `null` 一律拒绝：
  // 这是一个安全相关的开关（开启后场景素材会**绕过检索词**进入 prompt），
  // 宽松的真值判断会让一次笔误（`sceneSupply: 'false'` 也是真值！）静默打开它。
  if (typeof sceneSupply !== 'boolean') failHost('sceneSupply');

  // **关闭时也要校验 `placeId` 指向的地点真实存在**。
  //
  // 理由：这是**配置错误**，不是运行期状况。如果只在开启时才校验，那么一份写错
  // `placeId` 的索引会一直安静地躺在那里，直到某天有人打开开关、玩家恰好站在那个
  // 地点，才在运行时炸——而那时排查成本高得多，且可能已经写进存档/回放。
  //
  // 这一层**只做存在性**：`placeId` 的类型/归属（必须是 `kind:'place'`）已由
  // `createContextIndex`（阶段 A-1）保证。此处不判断「当前是否在该地点」，那是运行期的事。
  {
    const places = isPlainObject(state.world.places) ? state.world.places : {};
    for (const entry of normalizedIndex) {
      if (entry.placeId === undefined) continue;
      if (!Object.hasOwn(places, entry.placeId)) failHost('placeId');
    }
  }

  if (!isPlainObject(model)) failHost('model');
  for (const method of ['proposeIntent', 'proposePicks', 'proposeAction', 'narrate']) {
    if (typeof model[method] !== 'function') failHost('model');
  }
  if (model.descriptor !== undefined) {
    if (!isPlainObject(model.descriptor)) failHost('model');
    if (!isNonEmptyString(model.descriptor.provider)) failHost('model');
    if (!isNonEmptyString(model.descriptor.model)) failHost('model');
  }

  if (!isPlainObject(policy)) failHost('policy');
  if (typeof policy.authorize !== 'function') failHost('policy');

  if (!isPlainObject(template)) failHost('template');
  if (!isNonEmptyString(template.id)) failHost('template');
  if (typeof template.hash !== 'string') failHost('template');

  if (!isPlainObject(budget)) failHost('budget');
  if (!isPositiveSafeInteger(budget.maxPromptTokens)) failHost('budget');
  if (budget.maxBlocks !== undefined && budget.maxBlocks !== null) {
    if (!isPositiveSafeInteger(budget.maxBlocks)) failHost('budget');
  }
  if (budget.overflow !== undefined && budget.overflow !== 'drop_lowest' && budget.overflow !== 'fail') {
    failHost('budget');
  }

  if (!SURFACES.has(surface)) failHost('surface');
  if (!isNonEmptyString(actorId)) failHost('actorId');
  if (!CONTENT_RATINGS.includes(ratingLimit)) failHost('ratingLimit');
  if (contextQuery !== null && !isNonEmptyString(contextQuery)) failHost('contextQuery');

  // R1-1：可注入的 `permissions` 来源。
  //
  // 9D-2a 的 `permissions` 是**调用方**提供的显式授权，本身不读 state；
  // 但「谁该被授权」必须由宿主决定，不能由模型或演员声称。所以这里留一个
  // `permissionsProvider(state, actorId)` 钩子：宿主每回合调一次，把结果原样
  // 传给 `ctxSearch` / `proposeContextPlan`。
  //
  // 缺省 `null` → 归一化成 `() => []`（等价于 RPH-0a 行为：不授予任何 permission，
  // `truth` 级条目恒被拒）。传了就必须是函数。
  if (permissionsProvider !== null && typeof permissionsProvider !== 'function') {
    failHost('permissionsProvider');
  }

  // 可选的 NPC 演员表：`{ [npcId]: { act } }`。
  //
  // 只校验**形状**（每个值有 `act` 函数、key 非空），不校验它内部怎么造上下文——
  // 那是 `createNpcActor` 自己的职责。宿主与演员之间唯一的契约是
  // `await act({ state, npcId, playerAction })` → `{ npcId, text, ... }`。
  if (npcActors !== null && npcActors !== undefined) {
    if (!isPlainObject(npcActors)) failHost('npcActors');
    for (const [npcId, actor] of Object.entries(npcActors)) {
      if (!isNonEmptyString(npcId)) failHost('npcActors');
      if (!isPlainObject(actor) || typeof actor.act !== 'function') failHost('npcActors');
    }
  }

  // 上限：缺省取 DEFAULT_LIMITS，显式给了就必须是正安全整数（0 会让任何输入都失败，
  // 那是配置错误而不是“严格策略”）。
  const limits = {};
  for (const [key, fallback] of Object.entries(DEFAULT_LIMITS)) {
    const value = policy[key] === undefined ? fallback : policy[key];
    if (!isPositiveSafeInteger(value)) failHost('policy');
    limits[key] = value;
  }

  const actionAllowlist = policy.actionAllowlist === undefined
    ? [...DEFAULT_ALLOWLIST]
    : policy.actionAllowlist;
  if (!Array.isArray(actionAllowlist) || actionAllowlist.length === 0) failHost('policy');
  for (const actionType of actionAllowlist) {
    if (!isNonEmptyString(actionType)) failHost('policy');
    // 白名单只能收窄，不能扩到宿主没接的 `apply*`。
    if (!Object.hasOwn(ACTION_DISPATCH, actionType)) failHost('policy');
  }

  // 编排模式（O-05 / O-09）------------------------------------------------------
  //
  // 放在**最后**校验，是刻意的：上面每一条 `failHost` 的先后顺序都是既有行为，
  // 插在中间会让"同时配错两处"的调用方拿到不同的错误码。放在末尾，旧错误
  // 优先级逐字不变。
  const mode = input.mode === undefined ? 'legacy' : input.mode;
  if (!TURN_MODES.includes(mode)) failHost('mode');

  // O-09：`planner-v1` 正式开放。它要求四项**可信输入**，缺一项就在创建期拒绝，
  // 不在运行中自动降级——一个"选了新规划模式、实际走旧路径"的宿主比报错危险得多。
  //
  // 四项都是**宿主可信代码**提供的，模型/内容包都不能给：
  // 1. `sceneSupply: true`（规格 §2.1 明写"不静默替玩家开启开关"）；
  // 2. `planner.next` 绑定；
  // 3. 知识会话的命名空间与序号来源（K-05 明确要求它由可信启动层提供，不派生）；
  // 4. `planningLimits`——**只收本层真的会消费的那四个上限**，见下面的注释。
  const planner = input.planner === undefined ? null : input.planner;
  const knowledge = input.knowledge === undefined ? null : input.knowledge;
  const planningLimits = input.planningLimits === undefined ? null : input.planningLimits;

  if (mode === 'planner-v1') {
    if (sceneSupply !== true) failHost('orchestration');
    if (!isPlainObject(planner) || typeof planner.next !== 'function') failHost('planner');
    if (!isPlainObject(knowledge)) failHost('knowledge');
    if (typeof knowledge.namespace !== 'string' || !/^[0-9a-f]{32}$/.test(knowledge.namespace)) {
      failHost('knowledge');
    }
    if (typeof knowledge.nextSessionSeq !== 'function') failHost('knowledge');
    if (!isPlainObject(planningLimits)) failHost('planningLimits');
    // 封闭：只接受这四个键。
    //
    // ## 为什么**不接受** `maxRequestChars` / `maxTotalRequestChars`
    //
    // 规格 §4.3 要求它们"以完整规划请求的确定性 JSON 字符长度计量"，执行点是
    // O-10 的 `invokeContext.beforeSend(body)`——那里才有一个**真实**的请求体。
    // 本卡（O-09）的 planner 是注入的 fake，没有任何真实请求体。在这里接受这两个
    // 限额，就等于挂了一个**永远不会触发**的配置项，而那正是"看起来有预算、其实
    // 没预算"的假象。所以这里显式拒绝，detail 直接说明它们属于 O-10：
    // 一个不能被执行的限额，不如一个不存在的限额。
    for (const key of Object.keys(planningLimits)) {
      if (!PLANNING_LIMIT_KEYS.includes(key)) {
        failHost(PLANNER_BUDGET_DEFERRED_KEYS.includes(key) ? 'planningLimits:deferred' : 'planningLimits');
      }
    }
    for (const key of PLANNING_LIMIT_KEYS) {
      if (!isPositiveSafeInteger(planningLimits[key])) failHost('planningLimits');
    }
    // `maxRead` 首版恒为 1：O-08 的驱动器把"最多一次读取"写成了协议常量，
    // 一个 `maxRead: 2` 的配置在这里就会变成"配了但做不到"。O-12 才放宽。
    if (planningLimits.maxRead !== 1) failHost('planningLimits:maxRead');
  } else {
    // 旧两种模式**不接受**这三项。带着它们跑意味着调用方以为新路径开着，
    // 而 `mode` 说的是旧的——两份意图不一致时，报错比猜一个更安全。
    if (planner !== null) failHost('planner');
    if (knowledge !== null) failHost('knowledge');
    if (planningLimits !== null) failHost('planningLimits');
  }

  return {
    schemaVersion: RPH_HOST_SCHEMA_VERSION,
    state,
    index: normalizedIndex,
    model,
    policy,
    template: { id: template.id, hash: template.hash },
    budget: budget.maxBlocks === undefined
      ? { maxPromptTokens: budget.maxPromptTokens, ...(budget.overflow ? { overflow: budget.overflow } : {}) }
      : {
        maxPromptTokens: budget.maxPromptTokens,
        maxBlocks: budget.maxBlocks,
        ...(budget.overflow ? { overflow: budget.overflow } : {})
      },
    surface,
    actorId,
    ratingLimit,
    contextQuery,
    limits,
    actionAllowlist: [...actionAllowlist],
    // 阶段 A-4：场景供给开关。`false`（缺省）时本模块**完全不调用** `sceneCandidates`，
    // 也不做动作后重建——旧路径逐字节不变。
    sceneSupply,
    // O-05：编排模式。`legacy`（缺省）时下面所有 role wrapper 都**不启用**，
    // 四个调用点走原生 `model.xxx(...)` 表达式，逐字节等于接线前。
    mode,
    // O-09：`planner-v1` 的三项可信输入。
    //
    // **只在 `planner-v1` 出现**（条件展开），而不是"永远在、旧模式为 null"：
    // O-05 的 `12/20` 对宿主字段集合有**精确**断言（18 个键，逐字列出），
    // 而"多一个 null 键"同样是改公共形状。旧两种模式的宿主对象因此逐字节不变。
    ...(mode === 'planner-v1'
      ? {
        planner: { next: planner.next },
        knowledge: { namespace: knowledge.namespace, nextSessionSeq: knowledge.nextSessionSeq },
        planningLimits: { ...planningLimits }
      }
      : {}),
    // 可选：`{ [npcId]: { act } }`；`null` 表示本宿主不驱动 NPC（RPH-0a 行为不变）。
    npcActors: npcActors === null || npcActors === undefined ? null : { ...npcActors },
    // R1-1：归一化后的授权来源（永远可调用）。`() => []` 表示不授予任何 permission。
    permissionsProvider: permissionsProvider === null ? NO_PERMISSIONS : permissionsProvider,
    // 非权威：只放本会话的回合摘要，不参与任何语义。
    log: []
  };
}

// --- 形状校验 -----------------------------------------------------------------

function normalizeIntent(raw) {
  if (!isPlainObject(raw)) abort('rph_turn_failed', 'intent');
  for (const key of Object.keys(raw)) {
    if (!['kind', 'actionType', 'query', 'reason'].includes(key)) {
      abort('rph_turn_failed', 'intent');
    }
  }
  if (!INTENT_KINDS.has(raw.kind)) abort('rph_turn_failed', 'intent');
  if (raw.actionType !== undefined && !isNonEmptyString(raw.actionType)) {
    abort('rph_turn_failed', 'intent');
  }
  if (raw.query !== undefined && !isNonEmptyString(raw.query)) abort('rph_turn_failed', 'intent');
  if (raw.reason !== undefined && !isNonEmptyString(raw.reason)) abort('rph_turn_failed', 'intent');

  const intent = { kind: raw.kind };
  if (raw.actionType !== undefined) intent.actionType = raw.actionType;
  if (raw.query !== undefined) intent.query = raw.query;
  if (raw.reason !== undefined) intent.reason = raw.reason;
  return intent;
}

/**
 * 校验并复制 picks。
 *
 * **空数组合法**（返回 `[]`）：模型可以在「检索无命中」或「候选都不相关」时选空。
 * 这只是**形状**放行——绑定/权限/hash/授权/裁决全部照常跑，空 picks 不会让本回合
 * 提前返回成功。非数组（缺失/`null`/`{}`/`"[]"`）仍然 `rph_turn_failed('picks')`。
 *
 * **重复 `candidateId` 去重（保留第一个）**：模型对同一个候选给两次 pick（例如同时
 * 想放 L2 和 L3）是**可以确定处理的输入**，不是格式错。早先这里 `abort(...)`，等于把
 * 「模型多写了一条」升级成「整回合死、玩家什么也看不到」——20 回合真实冒烟里
 * `rph_turn_failed/picks` 出现 3 次，正是这条防御过度。
 *
 * 现在：**逐条校验照旧严格**（形状/未知键/`candidateId` 非空/`slot` ∈ L2–L5/`reason`
 * 非空 仍然一律 `rph_turn_failed('picks')`），只有「同一个 `candidateId` 又来一次」
 * 这一种情况改为**跳过后续条目**：
 *
 * - **保留第一个**，`slot`/`reason` 都用第一条的——**不合并**两个 slot（那会让
 *   计划里的槽位取决于模型写法，行为不可预测），也**不取最后一个**；
 * - 去重判断在 `seen.add` **之前**（`continue` 直接跳到下一条），不先 abort 再判；
 * - 去重只改变「进 `proposeContextPlan` 的 picks 条数」，披露门、绑定、预算、hash、
 *   授权、裁决一步都不跳过。
 */
function normalizePicks(raw) {
  if (!Array.isArray(raw)) abort('rph_turn_failed', 'picks');
  const seen = new Set();
  const picks = [];
  for (const item of raw) {
    if (!isPlainObject(item)) abort('rph_turn_failed', 'picks');
    for (const key of Object.keys(item)) {
      if (!PICK_KEYS.has(key)) abort('rph_turn_failed', 'picks');
    }
    const { candidateId, slot, reason } = item;
    if (!isNonEmptyString(candidateId)) abort('rph_turn_failed', 'picks');
    if (!PROPOSABLE_SLOTS.has(slot)) abort('rph_turn_failed', 'picks');
    if (!isNonEmptyString(reason)) abort('rph_turn_failed', 'picks');
    // 重复候选：**保留第一个，丢弃后续**。放在 `seen.add` 之前，且不 abort。
    // 注意顺序：上面三条校验先跑，所以「重复 + 本身又是坏条目」仍然按坏条目拒绝，
    // 去重不会变成绕过形状校验的后门。
    if (seen.has(candidateId)) continue;
    seen.add(candidateId);
    picks.push({ candidateId, slot, reason });
  }
  return picks;
}

/**
 * 校验并规范化模型给的动作。
 *
 * **别名在这里解析**（`canonicalActionType`）：模型可能给 `look_around` / `look` /
 * `examine`，而引擎只认 `search`。放在这里有两个理由：
 *
 * 1. 位置**在 `planHash` 比对与白名单检查之前**——于是别名不会成为绕过证明或
 *    授权的新入口：解析出来的规范名照样要过全部既有闸门；
 * 2. 之后的所有环节（`policy.authorize` 看到的 `action`、白名单比对、`host.log`、
 *    返回值、NPC 的 `playerAction` 可感知事实）都只看**规范名**，不会出现
 *    「日志里写 look_around、引擎里跑 search」这种两套名字的局面。
 *
 * 不在表里的词原样返回（`teleport` 依旧是 `teleport`），所以别名**造不出动作**。
 */
function normalizeAction(raw) {
  if (!isPlainObject(raw)) abort('rph_turn_failed', 'model');
  if (!isNonEmptyString(raw.actionType)) abort('rph_turn_failed', 'model');
  if (raw.params !== undefined && !isPlainObject(raw.params)) abort('rph_turn_failed', 'model');
  if (!Object.hasOwn(raw, 'planHash')) abort('rph_plan_proof_invalid', 'planHash');
  return {
    actionType: canonicalActionType(raw.actionType),
    params: raw.params === undefined ? {} : raw.params,
    planHash: raw.planHash
  };
}

/**
 * 把 `ctxSearch` 的 trace 适配成 9D-3c 的工具条目。
 *
 * `ctxSearch` 本来就有 `deniedCount`（被披露门拒掉的候选数），字段名与 9D-3c 一致，
 * 这里只做一次浅拷贝，避免把工具 trace 的其它内部字段带进 trace。
 */
function searchToolEntryOf(trace, fallbackEnvelope) {
  return {
    tool: trace.tool,
    argsHash: trace.argsHash,
    resultCount: trace.resultCount,
    deniedCount: trace.deniedCount,
    envelope: trace.envelope === undefined ? fallbackEnvelope : trace.envelope
  };
}

/**
 * 把 `proposeContextPlan` 的 trace 适配成 9D-3c 的工具条目。
 *
 * **`rejectedCount` → `deniedCount` 的显式映射**：9D-2c 的 `ctx.propose` trace 用
 * `rejectedCount` 而非 `deniedCount`，因为它的拒绝原因是**混合**的——既有披露门
 * 拒绝（`denied`），也有 `projection_missing`（有披露许可但拿不到二手投影）和
 * `budget`（超预算被丢）。把这些统统叫 `denied` 会误导读 trace 的人，所以 9D-2c
 * 选了更准确的名字。
 *
 * 但 9D-3c 的 `RunTrace.tools` 条目**只认** `deniedCount`（九D-3c 已收口，不改它）。
 * 因此这一层由宿主做归一化：**把 `rejectedCount` 原样当作 `deniedCount` 交给
 * `buildRunTrace`**，语义细节留在 9D-2c 自己的 trace 与文档里，聚合只承担一个计数。
 *
 * 换句话说：RunTrace 里的 `deniedCount` 对 `propose` 而言等于「被拒的候选数」（含
 * `projection_missing` / `budget`），**不是**「仅被披露门拒绝的候选数」。这个口径差
 * 异是已知的、有意的，测试里用 `plan.audit.denied.length` / `rejected.length` 对齐。
 */
function proposalToolEntryOf(trace, fallbackEnvelope) {
  return {
    tool: trace.tool,
    argsHash: trace.argsHash,
    resultCount: trace.resultCount,
    // 显式映射：propose 的 rejectedCount 就是 RunTrace 的 deniedCount。
    deniedCount: trace.rejectedCount,
    envelope: trace.envelope === undefined ? fallbackEnvelope : trace.envelope
  };
}

/**
 * 把一次场景供给（A-2 `sceneCandidates`）压成 9D-3c 的工具条目。
 *
 * `sceneCandidates` **不返回 trace**（它是纯函数，只给 `{candidates, decisions, placeId}`），
 * 所以这里由宿主自己造一个**规范化输入摘要**：只含「决定了这次供给结果」的东西
 * （观察者、分级、排序后的授权、地点、计数），**不含任何正文**。
 *
 * 为什么不直接复用 A-2 的返回值当 hash 材料：那里面有 `candidates`（含 `tokens`、
 * `knowledgeClass`），把它们塞进 RunTrace 的 `argsHash` 会让「参数摘要」变成
 * 「结果摘要」——同一份参数因为世界状态不同而有不同 hash，回放就对不上了。
 */
function sceneToolEntryOf({ observerId, ratingLimit, permissions, placeId, resultCount, deniedCount }, envelope) {
  return {
    tool: 'scene',
    argsHash: contentHashOf({
      tool: 'scene',
      observerId,
      ratingLimit,
      permissions: [...permissions].sort(),
      placeId,
      resultCount,
      deniedCount
    }),
    resultCount,
    deniedCount,
    envelope
  };
}

// --- 深拷贝与投影 -------------------------------------------------------------

/**
 * 自实现深拷贝（不用平台结构化克隆）。
 *
 * 只处理纯数据：`null` / 原始值 / 数组 / 普通对象。函数、symbol、Map/Set、类实例
 * 一律原样返回引用——那些值本来就不该出现在 plan / 引擎结果里，遇到说明上游有问题，
 * 而不是要在这里偷偷转换。9D-3c 的 `buildRunTrace` 出于同一理由也自实现深拷贝。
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
 * 交给模型的**事件字段白名单**。
 *
 * 引擎的 `event` 还带 `effects`（内部补丁）、`byproducts`、`witnessIds`（谁看见了）
 * 与 `source`。这些是裁决内部结构：`witnessIds` 尤其会泄露“现场有谁”，
 * 而 `effects` 描述的是状态补丁本身。叙述模型只需要“发生了什么”。
 */
const EVENT_FIELDS = Object.freeze([
  'id', 'clock', 'actionType', 'placeId', 'actorId', 'objectId', 'targetId'
]);

/**
 * 交给模型的**观察字段白名单**。
 *
 * 观察是“谁看到了什么”，只有 `observerId === actorId` 的那些才是玩家自己的感知。
 * NPC 的观察（谁目击了你、NPC 之间听到了什么）一律不传——那是 NPC 私密信念的原料。
 * `sourceEventId` / `id` 是内部串联用的，不传。
 */
const OBSERVATION_FIELDS = Object.freeze([
  'observerId', 'channel', 'fact', 'confidence', 'placeId', 'clock'
]);

/**
 * 交给模型的**信念字段白名单**。
 *
 * 同上，只传 `holderId === actorId` 的；`basedOn`（指向哪些观察 id）与 `id` 不传。
 */
const BELIEF_FIELDS = Object.freeze([
  'holderId', 'subject', 'predicate', 'value', 'source', 'confidence', 'clock'
]);

/**
 * 交给模型的**回执字段白名单**。
 *
 * 完整 receipt 里有 `action`（含全部参数）、`effects`、`events`、`observations`、
 * `policyVersion`、`createdAt`。叙述只需要“这一笔提交在哪个片段、版本怎么变、花了多久”。
 */
const RECEIPT_FIELDS = Object.freeze([
  'segmentId', 'stateVersionBefore', 'stateVersionAfter', 'gameMinutes', 'costs'
]);

function pickFields(source, fields) {
  const out = {};
  for (const field of fields) {
    if (source[field] !== undefined) out[field] = deepCopy(source[field]);
  }
  return out;
}

function buildStateView(state, envelope, actorId) {
  // 只取玩家可见投影：place + inventory。不含 beliefs、不含原始 world/run。
  const place = ctxState({ state, envelope, observerId: actorId, kind: 'place' });
  const inventory = ctxState({ state, envelope, observerId: actorId, kind: 'inventory' });
  return { place: place.view, inventory: inventory.view };
}

/**
 * 交给模型的**计划视图**（R1b 修正）。
 *
 * 完整 `ContextPlan` 带 `audit`，里面有：
 * - `considered`：每个被考虑候选的 `id` / `score` / `allowed` / `reason`；
 * - `denied`：被披露门拒掉的候选 `candidateId` + `reason`；
 * - `dropped`：被预算丢掉的 `candidateId` + `reason`；
 * - `budget` / `template` 的内部计数。
 *
 * `denied` 尤其是一条**侧信道**：正文确实没给，但“存在某个叫 X 的候选、它因为
 * `not_observed` 被拒”本身就泄露了存在性与知识类别。模型既然只负责“用已注入的
 * 块写动作/写叙述”，就不需要这些审计元数据。
 *
 * 因此模型只拿：`surface` / `envelope` / `template` / `blocks` / `emptySlots` /
 * `prefix` / `totalTokens` / `degraded`——**不含 `audit`**。
 *
 * 注意：`policy.authorize`、`planHash`、返回值里的 `plan`、以及 trace 仍然用**完整
 * 宿主快照**。授权策略是宿主自己的代码、要看得到“哪些候选被拒”才能做策略判断；
 * 审计也必须保留完整的 `audit`。视图只影响模型回调。
 */
function modelPlanViewOf(plan) {
  const view = {
    surface: plan.surface,
    envelope: deepCopy(plan.envelope),
    template: deepCopy(plan.template),
    blocks: deepCopy(plan.blocks),
    emptySlots: deepCopy(plan.emptySlots),
    prefix: deepCopy(plan.prefix),
    totalTokens: plan.totalTokens,
    degraded: plan.degraded
  };
  // 缺失的可选字段不补 `undefined`（那会让序列化长度失真）。
  for (const key of Object.keys(view)) {
    if (view[key] === undefined) delete view[key];
  }
  return view;
}

/**
 * 构造交给 `model.proposePicks` 的**检索视图**（R1c 修正）。
 *
 * `ctxSearch` 返回三类信息：`candidates`（含 `denied:true` 的候选，带 `id`/`kind`/
 * `score`/`tokens`/`knowledgeClass`/`rating` 元数据）、`decisions`（每个候选的
 * `allowed`/`precision`/`reason`）、`trace`（计数与 `argsHash`）。
 *
 * 把完整的这三样交给模型，等于告诉它“有一个叫 X 的候选、它因为 `not_observed` 被拒”
 * ——正文没给，但存在性、知识类别、评分都泄露了。模型这一步只负责“从我**可以用的**
 * 候选里挑块”，所以只给 allowed 的子集：
 *
 * - `candidates`：过滤 `candidate.denied === true`；
 * - `decisions`：过滤 `decision.allowed === false`；
 * - `trace`：**不删**，但改成只反映视图的计数（`resultCount` = allowed 条数、
 *   `deniedCount` = 0），`argsHash` 原样保留（它是检索参数的摘要，不含候选）。
 *
 * 宿主**内部**仍用完整 `search` —— `search.trace` 是 RunTrace 的检索条目来源，
 * 必须保留真实的 `resultCount`/`deniedCount`。
 */
function modelSearchViewOf(search) {
  const candidates = [];
  const decisions = [];
  for (let index = 0; index < search.candidates.length; index += 1) {
    const candidate = search.candidates[index];
    const decision = search.decisions[index];
    if (candidate.denied === true) continue;
    if (decision !== undefined && decision.allowed === false) continue;
    candidates.push(deepCopy(candidate));
    if (decision !== undefined) decisions.push(deepCopy(decision));
  }
  return {
    candidates,
    decisions,
    trace: {
      tool: search.trace.tool,
      argsHash: search.trace.argsHash,
      resultCount: candidates.length,
      deniedCount: 0,
      envelope: deepCopy(search.trace.envelope)
    }
  };
}

/**
 * 构造叙述用的**投影**（R1 修正）。
 *
 * 早先直接把引擎 `result` 传给 `model.narrate`，而 `result.state` 就是权威 state
 * 的同引用——模型能读整个 world/NPC 私有状态，甚至直接改背包。这里改成白名单投影：
 *
 * - `event`：只给 `{ id, clock, actionType, placeId, actorId, objectId?, targetId? }`；
 * - `observations`：只给 `observerId === actorId` 的条目，字段走 `OBSERVATION_FIELDS`；
 * - `beliefs`：只给 `holderId === actorId` 的条目，字段走 `BELIEF_FIELDS`；
 * - `toolResult` / `resolution`：安全拷贝（它们是给玩家看的裁决结论）；
 * - `receipt`：只给 `{ segmentId, stateVersionBefore, stateVersionAfter, gameMinutes, costs? }`；
 * - `stateView`：**动作后**重建的 `place` + `inventory` 副本；
 * - **绝不传 `state`**。
 */
function buildNarrationView(result, actorId, stateView) {
  const event = result.event === null || result.event === undefined
    ? null
    : pickFields(result.event, EVENT_FIELDS);

  const observations = [];
  for (const observation of result.observations ?? []) {
    if (observation.observerId !== actorId) continue;
    observations.push(pickFields(observation, OBSERVATION_FIELDS));
  }

  const beliefs = [];
  for (const belief of result.beliefs ?? []) {
    if (belief.holderId !== actorId) continue;
    beliefs.push(pickFields(belief, BELIEF_FIELDS));
  }

  const receipt = result.receipt === null || result.receipt === undefined
    ? null
    : pickFields(result.receipt, RECEIPT_FIELDS);

  return {
    event,
    observations,
    beliefs,
    toolResult: deepCopy(result.toolResult),
    resolution: deepCopy(result.resolution),
    receipt,
    stateView: deepCopy(stateView)
  };
}

// --- O-09：planner-v1 的过渡知识目录 ---------------------------------------------
//
// 规格 §4.2 允许一个**过渡提供者**：只从当前 allowed search 集合发布无语义句柄，
// 经 K-05/K-06/K-07 的正式网关读取。它只证明编排接缝，**不是**解决关键词召回的
// 方案，也不算 B 目录完成。正式 B 提供者替换这里的目录来源，不改控制器。

/** 过渡目录的货架 id。固定值：句柄由 K-05 按顺序发号，货架名不参与任何语义。 */
const TRANSITION_SHELF_ID = 'scene';

/**
 * 过渡目录的 `about`：**固定中性串**，不从正文总结。
 *
 * ## 这里与规格有一处不得不偏离的地方（已登记）
 *
 * 规格 §4.2 说"缺安全 about 时用空字符串"。K-01 的 `cardFields`
 * （`src/context-catalog.mjs:531`）要求 `label` 与 `about` **都是非空字符串**，
 * 所以空串在编译期就会被判 `context_catalog_invalid:card_about`。
 *
 * 两处都是既有合同，本卡不改 `src/`。取"固定中性串"而不是"截取正文片段"：
 * 后者就是规格明禁的"从正文自动总结"，而且会把正文长度/措辞的变化漏进目录。
 */
const TRANSITION_CARD_ABOUT = '场景材料';

/**
 * 把本次 allowed search 集合投影成一份**扁平**导航（一个货架 + 若干叶）。
 *
 * ## 只发 `full`，不发 `partial`
 *
 * 规格 §4.2：「对缺少安全 partial 目录描述的条目不发布句柄，不拿 full title 顶替」。
 * 过渡提供者手里**没有**独立的 partial 目录描述（索引只给 `title` 与 `partialText`，
 * 后者是正文，不能当目录文案）。所以这里干脆不写 `partial` 卡：
 * 一个最后被判成 `partial` 的条目会得到 `partial_metadata_missing`，**不发句柄**。
 * 这是规格要求的行为，不是能力缺失——发一句"用全文标题顶替"才是错的。
 *
 * @param {object} input
 * @param {ReadonlyArray} input.index 规范化后的索引（宿主自有，非模型输入）
 * @param {ReadonlyArray<string>} input.candidateIds **allowed** 候选的 id，顺序即发号顺序
 * @returns {object} `knowledge-navigation-1` 形状的导航
 */
function transitionNavigationOf({ index, candidateIds }) {
  const byId = new Map();
  for (const entry of index) byId.set(entry.id, entry);

  const entries = [];
  for (const id of candidateIds) {
    const entry = byId.get(id);
    // 检索给了一个索引里没有的 id：那是索引/检索不一致，不是"恰好没有卡片"。
    if (entry === undefined) failHost('knowledge');
    entries.push({
      entryId: id,
      full: {
        shelfId: TRANSITION_SHELF_ID,
        order: entries.length * 10,
        // `kind` 沿用条目类型；`KNOWLEDGE_CARD_KINDS` 的校验在 K-01 里。
        kind: entry.kind,
        // label 取**已获准的 title**：能走到这里的候选都已经过 `ctxSearch` 的披露门。
        label: entry.title,
        about: TRANSITION_CARD_ABOUT
      }
    });
  }

  return {
    schemaVersion: 'knowledge-navigation-1',
    packageId: `${TRANSITION_SHELF_ID}-transition`,
    revision: 'transition-1',
    // 零候选时**仍然给一个货架**：K-04 会把空货架裁掉，于是根投影为空、
    // 目录视图 `panels: []`。模型的第一个 next 收到的是"空目录"，这是诚实结果
    // （"当前场景没有可发布的材料"），不是错误。
    shelves: [{
      id: TRANSITION_SHELF_ID,
      parentId: null,
      order: 10,
      label: '当前场景',
      about: TRANSITION_CARD_ABOUT
    }],
    entries
  };
}

/**
 * O-08-R：step-1 的 `flat-leaves` 目录来源。
 *
 * 只发**叶**（`nodeKind === 'entry'`）：货架句柄不是可选的块，让模型能点到它只会换来
 * 一次"ready 引用了未发布句柄"，而那个错误对玩家毫无意义。零候选时返回空数组——
 * 那是诚实结果（"当前场景没有可发布的材料"），不是错误。
 *
 * 顺序取 `panels` 的发布顺序（K-01/K-04 决定的理解顺序），不重排、不补。
 */
function planningCatalogSourceOf(session) {
  const leafHandles = new Set();
  for (const record of session.handleMap) {
    if (record.nodeKind === 'entry') leafHandles.add(record.handle);
  }
  const entries = [];
  for (const panel of session.panels) {
    for (const card of panel.cards) {
      if (!leafHandles.has(card.handle)) continue;
      entries.push({
        handle: card.handle,
        kind: card.kind,
        label: card.label,
        // K-05 发布的 `about` 一定非空（K-01 的约束），这里原样转发，不补不改。
        about: card.about
      });
    }
  }
  return { protocol: PLANNING_PROTOCOL, kind: 'flat-leaves', entries };
}

/**
 * O-08-R：把一次 K-07 结果里**真的会进请求**的块抽成宿主的曝光记录。
 *
 * `only` 用于读取：只登记回执指向的那一个块。`knowledgeView` 与 `admission` 按
 * `sourceRef` 配对——这是 K-07 的既有形状，不新增第二套关联规则。
 *
 * 返回的条目**不含** `sourceRef` 标签：`kn:<n>` / `read:<n>` 由调用方按本回合的登记
 * 顺序编号（那是宿主诊断口径，与 K-09 交给模型的 `kb:<n>` 别名是两件事）。
 */
function planningExposuresOf({ coreResult, session, only = null }) {
  const handleByCanonical = new Map();
  for (const record of session.handleMap) {
    if (record.nodeKind === 'entry') handleByCanonical.set(record.canonicalId, record.handle);
  }
  const out = [];
  for (const block of coreResult.knowledgeView.blocks) {
    if (only !== null && block.sourceRef !== only) continue;
    const admitted = coreResult.admission.blocks.find(
      (item) => item.sourceRef === block.sourceRef
    );
    if (admitted === undefined) failHost('knowledge');
    const handle = handleByCanonical.get(admitted.candidateId);
    if (handle === undefined) failHost('knowledge');
    out.push({
      handle,
      precision: block.precision,
      textDigest: contentHashOf(block.text),
      candidateId: admitted.candidateId
    });
  }
  return out;
}



/**
 * 跑一个确定性回合。
 *
 * **异步（RPH-0b1 变更）**：返回 `Promise<结果>`，调用方必须 `await`。原因是真实的
 * OpenAI-compatible 客户端是 async 的，适配器只能 async；host 若保持同步就无法驱动它。
 *
 * 四个模型方法（`proposeIntent`/`proposePicks`/`proposeAction`/`narrate`）一律 `await`：
 * 同步 fake model 直接返回值也能被 `await`（等价于 `Promise.resolve(值)`），所以**现有
 * 同步 fake 不用改**。`policy.authorize` 仍然**同步**——它是宿主自己的判定，不该有 I/O。
 *
 * 引擎与 `ctx*`/`proposeContextPlan` 保持同步调用：它们是纯函数，没有 Promise 化的理由。
 *
 * **提交语义（R1 拆分）**：`committed` 只表示“引擎的 `apply*` 是否已经接受了这次
 * 提交”，与 `ok` 是两件事：
 *
 * | 阶段 | committed | ok | 回滚？ |
 * |---|---|---|---|
 * | 提交前失败（input/stateView/intent/picks/proposal/proof/authorize/params/engine） | `false` | `false` | 不需要（state 未动） |
 * | 提交后叙述失败（抛错 → `rph_narration_failed`，形状/超长/预算 → `rph_narration_invalid`） | `true` | `false` | **绝不回滚** |
 * | trace 失败（→ `rph_trace_failed` 警告） | **实际值** | `true` | 不回滚 |
 *
 * trace 失败那一行写「实际值」而不是 `true`：审计缺失不改变提交事实，但也不能把
 * 「本来没提交」（引擎 `blockedResult`，`commit:'none'`）谎报成 `committed:true`。
 *
 * 这与 README 的既有承诺一致：**已提交片段保留；正文失败只重写正文，不重执行行动**。
 * 早先那版在叙述失败时回滚 `state.run`，等于把已提交的游戏事实抹掉——那是错的。
 *
 * 成功 → `{ ok:true, committed:true, state, plan, planHash, action, result, narration, trace, envelope }`；
 * 失败 → `{ ok:false, committed, error:{ code, detail }, state, trace, ...已产出物 }`。
 * **`Promise` 本身不会 reject**——所有失败都变成 `ok:false` 的结果对象（`host` 版本不符
 * 时也一样）。调用方只需 `await`，不必再包一层 try/catch。
 */
export async function runRphTurn(host, input) {
  if (!isPlainObject(host) || host.schemaVersion !== RPH_HOST_SCHEMA_VERSION) {
    return {
      ok: false,
      committed: false,
      error: { code: 'rph_host_invalid', detail: 'host' },
      state: isPlainObject(host) ? host.state : null,
      trace: null
    };
  }

  const { state, index, model, policy, template, budget, surface, actorId, ratingLimit, limits, mode } = host;

  // 已产生的中间产物：失败时原样带回。
  let plan = null;
  let planHash = null;
  let action = null;
  let envelope = null;
  // **动作前**的信封：工具 trace 绑定的是它。动作提交后 `turn`/`stateVersion`
  // 都会变，拿动作后的信封去聚合会让 9D-3c 判定工具身份不一致（`('tools')`）。
  let traceEnvelope = null;
  let tools = [];
  let result = null;
  // `intent` 提到外层：失败返回与 `questionForNpc` 之外的路径都要读它。
  // 注意 `questionForNpc` **不**读它——R2 起问话只认事件里的已提交字段。
  let intent = null;
  let committed = false;
  let outputChars = 0;
  // RPH-0b2：NPC 演员的产物。声明在顶层，好让 `failAfterCommit`/`failBeforeCommit`
  // 也能把它们带回去（叙述失败时 NPC 台词已经产生了，扔掉可惜）。
  let npcLines = [];
  let npcFailures = [];
  let npcCalls = 0;
  // 阶段 A-4：**动作后**重建的计划与阶段上下文。
  //
  // 与 `plan` / `planHash` **完全分开**：那两个是**动作依据**（`action.planHash` 的
  // 比对目标、授权策略看到的计划），一旦被后置重建覆盖，动作证明就没有依据了。
  //
  // 只在 `sceneSupply === true` 时才有值；关闭时不附加任何字段，旧返回逐字节不变。
  let narrationPlan = null;
  let narrationContext = null;

  // O-09：`planner-v1` 的本回合知识会话与报告素材。
  //
  // 全部声明在这里而不是在分支内部：`failBeforeCommit` / `failAfterCommit` 都要把
  // 已经产出的部分带回（规划失败时"走到哪一步"是最有用的诊断），而它们在函数后半段。
  //
  // `knowledgeSession` 是**本回合**的会话：跨回合复用会让 `readAttempted` 把上一回合
  // 的读取带进来，把这一回合的合法读取误判成重复。
  let knowledgeSession = null;
  // 规划驱动器/网关的实际调用记录（只放安全标量，不放正文）。
  let planningCalls = [];
  // 最后一次规划会话的结果（`runPlanningSession` 的返回值或其失败）。
  let planningOutcome = null;
  // 本回合规划阶段的**曝光摘要**：每次实际装进 next 请求的块（canonical 引用已脱敏）。
  let exposures = [];
  // 由 ready 派生的 picks（宿主域）与它对应的 goal/remaining（**只**给宿主诊断）。
  let planningGoal = null;
  let planningRemaining = null;
  // 派发是否被真正调用过（报告里的执行事实，不是从错误码倒推的）。
  let planningDispatchAttempted = false;
  // O-03 对规划失败做的分类结论（**只在**真的失败时非 null）。
  let planningClassification = null;

  // O-05：controlled-legacy 的编排控制器。
  //
  // `legacy`（缺省）时**恒为 `null`**——下面四个调用点判空之后走的是原生
  // `model.xxx(args)` 表达式，旧路径一个字符都不经过它。这就是"默认旧路径
  // 不经过新增的 role wrapper"的落地方式：不是"用同一段代码但关掉检查"，
  // 而是**根本不进入那条分支**。
  let controller = null;
  // 控制器当前阶段的本地镜像。
  //
  // 只为两件事存在：`recordFailure` 要判断 `stage_failed` 还合不合法（终态之后不合法）；
  // 以及让"卡在哪一步"在调试时读得到。它**不**参与任何裁决——裁决在控制器自己的帧里。
  let orchestrationPhase = null;

  /**
   * O-05：推进控制器。`legacy` 时是空操作。
   *
   * 故意**不吞**异常：非法转移说明宿主自己的接线与状态机不一致，那是要暴露的
   * 接线缺陷，不是该被静默跳过的运行时状况。
   */
  const advanceOrchestration = (event) => {
    if (controller === null) return;
    orchestrationPhase = controller.advance(event).phase;
  };

  /**
   * O-05：记下"这一步失败了"这个可信事实。`legacy` 时是空操作。
   *
   * **它绝不能改变返回值**：所有异常都被吞掉，回合返回仍由原 `failBeforeCommit` /
   * `failAfterCommit` 决定。这个函数只做一件事——把"失败发生在哪个阶段"写进控制器，
   * 好让 `finish()` 的报告与真实执行对齐。记录失败事实失败（帧已终态）就跳过。
   */
  const recordFailure = (code, detail) => {
    if (controller === null) return;
    if (orchestrationPhase === 'done' || orchestrationPhase === 'failed') return;
    try {
      controller.advance({
        type: 'stage_failed',
        code,
        ...(isNonEmptyString(detail) ? { detail } : {})
      });
      orchestrationPhase = 'failed';
    } catch {
      // 帧在不接受 `stage_failed` 的位置（例如已被推进到终态）——那是接线问题，
      // 由测试去抓。这里**不**把它变成回合失败的另一个来源。
    }
  };

  const charge = (value) => {
    outputChars += jsonLength(value);
    if (outputChars > limits.maxOutputChars) abort('rph_turn_failed', 'output_budget');
  };

  /**
   * R2：这个 NPC 这一回合**被问到了什么**——只读**已提交的询问事实**。
   *
   * ## 绝不回落到 `intent.query`
   *
   * `intent.query` 是**规划器内部的检索词**（可能含被拒条目的线索、玩家计划的
   * 关键词、甚至模型凭空的猜测），玩家从没说出口。哪怕意图是 `ask`、目标也对上，
   * 它仍然只是“规划器想查什么”，不是“玩家问了什么”。把它当台词喂给 NPC，
   * 等于把内部规划泄漏给一个只能听见现场声音的角色。
   *
   * ## 只认事件里的已提交字段
   *
   * 判定顺序：
   * 1. 引擎产出了事件，且 `event.actionType === 'ask'`；
   * 2. `event.targetId === npcId`（问的是**这个** NPC）；
   * 3. `event` 上存在**明确的、已提交的**问话字段（见 `COMMITTED_ASK_FIELDS`）。
   *
   * 三条都满足才返回那个字段的文本；否则 `null`。
   *
   * ## 当前实现恒为 `null`（这是有意为之）
   *
   * 本阶段引擎的 `ask` 事件只有
   * `{ id, clock, actorId, actionType, placeId, objectId, targetId, effects,
   *    byproducts, witnessIds, source }`——**没有**任何问话正文。
   * `subject`/`predicate` 也没进事件（它们只影响 `applyAsk` 造出的观察与信念）。
   *
   * 所以每条 `ask` 都返回 `null`：NPC 只知道“有人问了我一件事”，不知道具体措辞。
   * 在信息隔离上这是**保守且正确**的——少给一句话，不会多泄漏一句内部规划。
   * 哪天引擎真的把问话写进事件（本阶段不改引擎），这里会自动用上，无需再动。
   */
  const COMMITTED_ASK_FIELDS = Object.freeze(['question', 'claim', 'subject', 'predicate']);

  const questionForNpc = (npcId) => {
    if (result === null || !isPlainObject(result.event)) return null;
    // 前两道守卫在当前引擎下**不可达**（事件里既没有问话字段，也就永远走不到
    // 取字段那一步），它们是为「将来引擎把问话写进事件」预留的正确性约束：
    // 只认 `ask`、只认被问的那个 NPC。留着是因为去掉之后，一旦事件带上问话，
    // 就会变成「任何人问任何事，所有在场 NPC 都听到原话」的静默越权。
    if (result.event.actionType !== 'ask') return null;
    if (result.event.targetId !== npcId) return null;
    for (const field of COMMITTED_ASK_FIELDS) {
      const value = result.event[field];
      if (isNonEmptyString(value)) return value;
    }
    return null;
  };

  /** 只累加、不判定：提交后的叙述预算走 `rph_narration_invalid('budget')`（见第 14 步）。 */
  const chargeQuietly = (value) => {
    outputChars += jsonLength(value);
    return outputChars > limits.maxOutputChars;
  };

  const modelDescriptor = isPlainObject(model.descriptor) ? model.descriptor : null;

  /**
   * 复核「信封是否仍绑定当前 state」（R1，P1 修正）。
   *
   * **为什么必须复核**：回合内四个模型请求是**串行**的，但串行不等于「等待期间世界不变」。
   * 一个 `await` 可能持续几秒；这期间别的执行者（另一个回合、另一个客户端、NPC 演员、
   * 后台任务）完全可能已经提交了动作，把 `stateVersion`/`turn`/`epoch` 推进了。
   * 如果把**迟到的模型结果**直接采纳，就等于让模型对着世界的一个旧快照做决定，
   * 然后又把这个决定应用到新世界上——典型的 lost-update / 越权提交。
   *
   * 因此：`await` 之后、**接受结果之前**，用对应阶段的信封调一次 `assertContextBinding`
   * （引擎的只读校验，不写 state、不涨版本、不追加事件）。过期/非法就放弃这一轮，
   * 但**绝不回滚别人已经提交的 state**——我们只是不提交自己的部分。
   *
   * @returns {{ ok:true } | { ok:false, code:string, detail:string }}
   */
  const checkBinding = (envelopeAtPhase) => {
    try {
      assertContextBinding(state, envelopeAtPhase);
      return { ok: true };
    } catch (error) {
      // `binding_stale` / `binding_invalid` 都是引擎的 `ContractError`；
      // 其它异常同样按「无法确认绑定」处理——不能因为异常类型未知就放行。
      const detail = error instanceof ContractError && isNonEmptyString(error.detail)
        ? error.detail
        : 'envelope';
      return { ok: false, code: 'rph_binding_stale', detail };
    }
  };

  /** 构造 trace；失败返回 `null`（调用方决定是警告还是静默）。 */
  const traceOf = (degraded) => {
    if (plan === null) return null;
    try {
      return buildRunTrace({
        envelope: traceEnvelope,
        plan,
        tools,
        model: modelDescriptor,
        degraded
      });
    } catch {
      return null;
    }
  };

  const committedPayload = () => {
    const payload = { committed: true, state };
    if (plan !== null) payload.plan = plan;
    if (planHash !== null) payload.planHash = planHash;
    if (action !== null) payload.action = action;
    if (result !== null) payload.result = result;
    if (envelope !== null) payload.envelope = envelope;
    return payload;
  };

  /**
   * NPC 演员的产物（RPH-0b2）——**只放在 `runRphTurn` 的返回值里**。
   *
   * ## 为什么不在 `trace` 里
   *
   * 9D-3c 的 `buildRunTrace` **不接受未知字段**（只认
   * `envelope`/`plan`/`tools`/`cache`/`model`/`degraded`），往 trace 上加
   * `npcCalls`/`npcFailures`/`npcLines` 会被它判非法。
   *
   * 想把每个 NPC 演员当成一条 tool 条目塞进 `buildRunTrace.tools` 也不行：
   * 9D-3c 要求工具条目的信封与聚合信封在 `runId`/`turn`/`actorId`/`epoch`/
   * `worldId`/`stateVersion` 上**逐字段相同**。NPC 演员的信封是
   * `surface:'npc'` + `actorId:<npcId>`——`runId`/`turn` 与聚合信封相同，
   * 但 `actorId` 不同，会被判**身份不一致**。本阶段不改 `src/`，所以
   * NPC 的覆盖信息**只在返回值里给统计**，`trace` 保持既有字段不变。
   *
   * ## 形状（接口契约，精确三项）
   *
   * ```
   * { npcLines: [{ npcId, text }], npcCalls: number, npcFailures: [{ npcId, code }] }
   * ```
   *
   * - `npcLines`：**正文**，给调用方/旁白用；
   * - `npcCalls`：实际调用了几次（含失败的）；
   * - `npcFailures`：失败清单，给调用方做诊断用。
   *
   * 关键约束：`npcCalls`/`npcFailures` 都**不含**台词正文；正文只在 `npcLines`。
   * 失败路径（`failBeforeCommit`/`failAfterCommit`）也带这三项——NPC 台词可能在
   * 叙述失败之前就已经产生了，扔掉可惜。
   */
  const npcPayload = () => ({
    npcLines: npcLines.map((line) => ({ npcId: line.npcId, text: line.text })),
    npcCalls,
    npcFailures: npcFailures.map((entry) => ({ npcId: entry.npcId, code: entry.code }))
  });

  /**
   * 阶段 A-4：动作后重建的产物（`narrationPlan` / `narrationContext`）。
   *
   * **只在 `sceneSupply === true` 时附加**。关闭时这两个键根本不存在——旧返回的
   * 键集合逐字不变（`tests/rph-secret-house.test.mjs` 有精确键集合断言）。
   *
   * 这是「后置计划不混进前置 RunTrace」的落地方式：`trace` 保持动作前那份，
   * 后置计划与它自己的 trace 走这里。
   *
   * 失败路径也要带：后置计划可能已经成功产出、然后叙述才失败——那份计划对诊断
   * 或「之后单独重写正文」仍然有用，扔掉会让人以为根本没重建过。
   */
  const narrationPayload = () => {
    if (host.sceneSupply !== true) return {};
    return { narrationPlan, narrationContext };
  };

  /**
   * O-09：`planner-v1` 的编排报告键（**只**在这个模式附带）。
   *
   * 旧两种模式**不新增返回键、不修改 `host.log`**（规格 §2.4 的明文要求）——
   * 所以这里是"模式判空 → 附加"，而不是"永远多一个 `null`"。
   */
  const orchestrationPayload = () => (
    mode === 'planner-v1' ? { orchestrationReport: orchestrationReportOf() } : {}
  );

  /**
   * O-09：编排报告（**只**在 `planner-v1` 附带）。
   *
   * ## 它是什么
   *
   * 宿主诊断，不是世界真值，不是 RunTrace。规格 §2.4 明确：报告只给宿主/调试者，
   * **不注入旁白、不作为下一回合路由依据**。
   *
   * ## 它为什么必须和 RunTrace 分开
   *
   * RunTrace 的单一 `model` 字段是一个 identity；本回合实际发生过 `intent`、若干次
   * `planner.next`、`action`、`narrator` 这么多次调用，其中 `next` 不是四角色之一。
   * 让 RunTrace 去冒充"本回合所有实际调用身份"要么扩它的 schema（本卡不改
   * `src/`），要么说谎。两条都不做——跨绑定证据以这份报告为准。
   *
   * ## 它保证不出现什么
   *
   * 没有正文、没有提示词、没有 key、没有 canonical ID、没有 NPC 私密材料。
   * 每条曝光只留 `sourceRef` / 句柄 / 精度 / 正文摘要。
   */
  const orchestrationReportOf = () => {
    const finalCandidateIds = new Set();
    if (isPlainObject(plan) && Array.isArray(plan.blocks)) {
      for (const block of plan.blocks) {
        if (Object.hasOwn(block, 'candidateId')) finalCandidateIds.add(block.candidateId);
      }
    }
    const exposed = exposures.map((item) => ({
      sourceRef: item.sourceRef,
      handle: item.handle,
      precision: item.precision,
      textDigest: item.textDigest,
      finalIncluded: finalCandidateIds.has(item.candidateId)
    }));
    const planning = planningOutcome === null
      ? { status: 'not_started', nextCalls: 0, reads: 0, lastRead: null, goal: null, remaining: null }
      : {
        status: planningOutcome.status,
        nextCalls: planningOutcome.nextCalls,
        reads: planningOutcome.reads,
        lastRead: planningOutcome.lastRead === null ? null : {
          status: planningOutcome.lastRead.status,
          ...(planningOutcome.lastRead.status === 'available'
            ? { handle: planningOutcome.lastRead.handle, precision: planningOutcome.lastRead.precision }
            : {})
        },
        goal: planningGoal,
        remaining: planningRemaining
      };
    return {
      schemaVersion: ORCHESTRATION_REPORT_SCHEMA_VERSION,
      mode,
      terminalPhase: orchestrationPhase,
      planning,
      // 每次实际调用的 phase/roleId/bindingId/序号。**没有实参、没有返回值。**
      calls: planningCalls.map((call) => ({ ...call })),
      exposures: exposed,
      // 读到过、但最终计划没收进去的块（规格 §4.3 的 `exposedButNotFinal`）。
      exposedButNotFinal: exposed.filter((item) => item.finalIncluded === false)
        .map((item) => item.sourceRef),
      execution: {
        dispatchAttempted: planningDispatchAttempted,
        committed
      },
      // O-03 的分类结论：只有规划真的失败时才有值。它记录的是"这次失败归属哪条
      // 旧出口"，**不**替代返回给调用方的 `error`（那是旧口径，一字不改）。
      classification: planningClassification === null ? null : { ...planningClassification },
      // descriptor 没提供时**明确 unknown**，不用旧 `host.model` 去补一个身份。
      descriptor: modelDescriptor === null
        ? 'unknown'
        : { provider: modelDescriptor.provider, model: modelDescriptor.model }
    };
  };

  /**
   * O-09：`planner-v1` 的选块段——把"调 proposePicks"换成"跑读反馈规划会话"。
   *
   * ## 只换这一段
   *
   * 进来之前宿主已经做完：输入校验、本回合信封、stateView、**初始 intent 调用**、
   * permissions、`ctxSearch`。出去之后宿主继续做：场景供给、`proposeContextPlan`、
   * 快照与 planHash、**真实 `proposeAction`**、证明、授权、一次派发、NPC、叙述。
   * 这一段是**唯一**被替换的地方。
   *
   * ## 三件它刻意不做的事
   *
   * 1. **不自己造阶段机**：所有阶段推进都经过 O-04 的控制器（`runPlanningSession` 里）。
   * 2. **不让模型选 `scenePicks`**：`scenePicks` 永远由宿主在第 8 步程序生成。
   * 3. **不用 ready 直接 dispatch**：`ready` 只是"准备结束"，最终动作仍由
   *    `proposeAction` 产出，仍要过证明/白名单/授权/一次派发。
   *
   * ## 失败的出口
   *
   * 一律 `abort(...)` → 旧的提交前失败出口（`failBeforeCommit`），并附独立报告。
   * **不吞掉规划错误回落旧 picks**：那会让"新路径坏了"看起来像"新路径选了空"，
   * 而这正是本卡失败判据里点名的做法。
   */
  const planWithFeedback = async (args) => {
    try {
      return await runPlannerBranch(args);
    } catch (error) {
      // ## O-03：新规划失败也走**同一条**旧出口，并且是"经分类确认"而不是"恰好如此"
      //
      // 规格 §5 O-09：「新规划失败经 O-03 分类到旧前置失败出口」。做法不是新写一个
      // 错误映射表，而是**拿真实事实过一遍分类器**，再看它选中的出口是不是
      // `before_commit`：
      //
      // - `stage:'picks'`：规划这段在旧宿主里就是"选块"，位置对应关系是事实，不是比喻；
      // - `dispatchAttempted:false` + `commit:null` + `delivery:'none'`：这段代码里
      //   **物理上**没有派发调用，也没有引擎回执，更没开始叙述——三个都是这里可断言的事实；
      // - `origin` 按失败来源分开记：模型给的输出不合法是 `model`，宿主自己的接线
      //   （会话陈旧、知识投影不一致）是 `host`。
      //
      // 分类结果**不改变**返回给调用方的 `{code detail}`——那是旧出口的既有口径。
      // 它只是把"这条失败确实归属于提交前出口"变成一次可核对的判定；如果哪天
      // 规划分支真的能在派发之后失败，这一步会当场抛 `orchestration`，
      // 而不是让 after_commit 的形状悄悄混进来。
      if (error instanceof RphAbort) {
        const isHostSide = error.code === 'rph_binding_stale' || error.code === 'rph_turn_failed';
        const classified = classifyStageOutcome({
          stage: 'picks',
          origin: isHostSide ? 'host' : 'model',
          dispatchAttempted: false,
          commit: null,
          delivery: 'none',
          error: { code: error.code, detail: error.detail ?? null }
        });
        const exit = selectLegacyExit(classified);
        // 规划失败必须是**提交前**出口。这不是"期望"，是这段代码的物理事实；
        // 判定不成立说明接线坏了，宁可当接线缺陷暴露。
        if (exit !== 'before_commit') failHost('orchestration');
        planningClassification = {
          stage: classified.stage,
          origin: classified.origin,
          execution: classified.execution,
          presentation: classified.presentation,
          audit: classified.audit,
          exit
        };
      }
      throw error;
    }
  };

  const runPlannerBranch = async ({ input: rawInput, intent: initialIntent, search, stateView, permissions, envelope: preEnvelope }) => {
    // (a) 过渡目录的候选：**allowed search** ∪ **当前场景 Push**。
    //
    // 为什么要把场景 Push 也算进来：网关的初始视图（`prepareInitialKnowledge`）会把
    // 当前场景材料作为 Push 块交付，那些块的 canonical 如果没有句柄，就无法表示成
    // O-06 的 `knowledge` 条目（它要求每个块都有 handle）。把它们一起发布，
    // 是"同一份披露结论的两种表示"，不是多给了模型任何东西——`readKnowledge` 仍会
    // 对句柄复核披露与场景适用性。
    const allowedIds = [];
    for (let at = 0; at < search.candidates.length; at += 1) {
      const candidate = search.candidates[at];
      const decision = search.decisions[at];
      if (candidate.denied === true) continue;
      if (decision !== undefined && decision.allowed === false) continue;
      allowedIds.push(candidate.id);
    }

    let scene;
    try {
      scene = sceneCandidates({
        index, state, envelope: preEnvelope, observerId: actorId, ratingLimit, permissions
      });
    } catch {
      abort('rph_turn_failed', 'model');
    }
    const sceneIds = [];
    for (let at = 0; at < scene.candidates.length; at += 1) {
      const decision = scene.decisions[at];
      if (decision !== undefined && decision.allowed === false) continue;
      sceneIds.push(scene.candidates[at].id);
    }

    const candidateIds = [];
    const seenId = new Set();
    for (const id of [...sceneIds, ...allowedIds]) {
      if (seenId.has(id)) continue;
      seenId.add(id);
      candidateIds.push(id);
    }

    const navigation = transitionNavigationOf({ index, candidateIds });

    // (b) 本回合的知识会话 `current`（K-05 的 13 键封闭形状）。
    const knowledgeCurrent = {
      state,
      envelope: preEnvelope,
      index,
      navigation,
      ratingLimit,
      permissions: [...permissions],
      template: { id: host.template.id, hash: host.template.hash },
      phaseBudget: host.budget,
      phase: 'planning-pre',
      receiverRole: 'planner',
      roleBindingId: 'planner-binding-1',
      planningLimits: host.planningLimits
    };

    let compiled;
    let rootProjection;
    let sessionSeq;
    try {
      compiled = compileKnowledgeCatalog({ index, navigation }).compiled;
      rootProjection = projectCatalog({
        compiled, index, state, envelope: preEnvelope,
        observerId: actorId, ratingLimit, permissions: [...permissions]
      });
      // 会话序号由**可信启动层**给（K-05 明写不派生）。每回合取一次，
      // 于是同一进程里两个回合不会共用 `k.<ns>.<seq>.h.1`。
      sessionSeq = host.knowledge.nextSessionSeq();
    } catch (error) {
      if (error instanceof RphAbort) throw error;
      abort('rph_turn_failed', 'model');
    }

    try {
      const created = createKnowledgeSession({
        namespace: host.knowledge.namespace,
        sessionSeq,
        current: knowledgeCurrent,
        rootProjection
      });
      knowledgeSession = created.session;

      // (c) 展开根货架：句柄是**逐页**发布的，不展开就拿不到叶句柄。
      //     一个根货架都没有（当前场景与检索都没有可发布材料）时什么都不展开，
      //     目录视图就是 `panels: []`——那是诚实结果，不是错误。
      for (const record of knowledgeSession.handleMap.slice()) {
        if (record.nodeKind !== 'shelf') continue;
        const expanded = expandCatalog({
          session: knowledgeSession, current: knowledgeCurrent, handle: record.handle
        });
        knowledgeSession = expanded.nextSession;
      }
    } catch (error) {
      if (error instanceof ContractError && error.code === 'rph_planning_stale') {
        abort('rph_binding_stale', error.detail);
      }
      abort('rph_turn_failed', 'model');
    }

    // (d) 过渡目录的已发布叶：K-09 step-1 的 `flat-leaves` 来源。
    const catalogSource = planningCatalogSourceOf(knowledgeSession);

    // (e) 网关：**恰好四个成员**，`protocol` 与驱动器逐字一致。
    //
    // `prepare` / `read` 一律返回 K-07 的**完整原结果**。宿主不再在这里拼第二份输入
    // 视图——那是 O-08-R 删掉的东西（`base.knowledge` 追加会让被预算裁掉的 Push 在
    // 第二轮回灌）。`knowledgeView` / `admission` / `audit` / `nextSession` 全部原样
    // 交给 K-09 与 Controller，由它们决定发什么、以及下一轮看什么。
    const gateway = {
      protocol: PLANNING_PROTOCOL,
      // fail-closed：K-05 成功了就返回 `undefined`，失败了就抛。契约要的就是
      // `undefined`，所以这里**原样返回**，不再把"没抛"翻译成 `true`
      // （O-08-R 明确：任何非 `undefined` 的返回值都是接头错误）。
      assertFresh: ({ session }) => {
        try {
          assertKnowledgeFresh({ session, current: knowledgeCurrent });
        } catch (error) {
          if (error instanceof ContractError && error.code === 'rph_planning_stale') throw error;
          abort('rph_binding_stale', 'freshness');
        }
        return undefined;
      },
      prepare: ({ session, viewContext }) => {
        let prepared;
        try {
          prepared = prepareInitialKnowledge({
            session, current: knowledgeCurrent, viewContext
          });
        } catch (error) {
          if (error instanceof ContractError && error.code === 'rph_planning_stale') {
            abort('rph_binding_stale', error.detail);
          }
          abort('rph_planning_failed', 'prepare');
        }
        // 曝光登记：这些块**确实**会进第一次 next 的请求。
        for (const entry of planningExposuresOf({ coreResult: prepared, session })) {
          exposures.push({ ...entry, sourceRef: `kn:${exposures.length + 1}` });
        }
        return prepared;
      },
      read: ({ session, handle, viewContext }) => {
        let result;
        try {
          result = readKnowledgeOf({ session, current: knowledgeCurrent, handle, viewContext });
        } catch (error) {
          if (error instanceof ContractError && error.code === 'rph_planning_stale') {
            abort('rph_binding_stale', error.detail);
          }
          abort('rph_planning_failed', 'read');
        }
        // 只有**真的拿到正文**才登记曝光：`not_included` / `unavailable` 都不算
        // "模型看见过这段正文"，登记它们会让报告谎报一次交付。
        if (result.modelResult.status === 'available') {
          for (const entry of planningExposuresOf({
            coreResult: result, session, only: result.modelResult.sourceRef
          })) {
            exposures.push({ ...entry, sourceRef: `read:${exposures.length + 1}` });
          }
        }
        return result;
      }
    };

    // (f) 规划输出计费：接**宿主已有的**累计账（`charge`），不建第二份余额。
    //
    // 驱动器会把非 `ContractError` 的错误归一成 `rph_planning_failed/model`——那会把
    // 一次真实的预算超限说成"模型坏了"。`charge` 抛的是 `RphAbort`，所以在这里就地
    // 转成同 code/detail 的 `ContractError`，让它原样穿过驱动器回到旧出口。
    const chargePlanningOutput = (step) => {
      try {
        charge(step);
      } catch (error) {
        if (error instanceof RphAbort) throw new ContractError(error.code, error.detail);
        throw error;
      }
    };

    // (g) 跑会话。失败一律走旧提交前出口。
    //
    // `next` 被包一层**只为了记账与发送边界**：报告里"每次实际调用的 phase/roleId/
    // 序号"必须来自真实调用点，不能事后按"应该有几次"重建。
    //
    // ## 这里的 `beforeSend` 是**占位**请求边界
    //
    // 真实适配器（O-10）自己构造完整 body 并调用 `invokeContext.beforeSend`。今天宿主
    // 侧还没有那个构造器，能如实记账的唯一一份"即将交给模型的内容"就是这次投影本身；
    // 所以由宿主代它登记，O-10 落地时把这一步移进适配器。
    //
    // 不这样做就等于**跳过**请求账本：O-08-R 之后，不调 `beforeSend` 的 `next` 会被
    // Controller 的 `settle` 直接拒掉（那是对的——一次不记账的发送不该算成功）。
    let nextSeq = 0;
    const planner = {
      next: (view, invokeContext) => {
        nextSeq += 1;
        planningCalls.push({
          phase: orchestrationPhase,
          roleId: 'planner',
          bindingId: 'planner-binding-1',
          seq: nextSeq,
          // 本次 next 的输入投影大小（**字符数**，不是 token 数，不做换算）。
          viewChars: jsonLength(view)
        });
        invokeContext.beforeSend({ plannerInput: view });
        return host.planner.next(view);
      }
    };

    let outcome;
    try {
      outcome = await runPlanningSession({
        controller,
        planner,
        protocol: PLANNING_PROTOCOL,
        gateway,
        initial: {
          session: knowledgeSession,
          base: { input: rawInput, initialIntent, stateView },
          catalogSource
        },
        budget: planningBudgetOf(limits),
        chargeOutput: chargePlanningOutput,
        // 报告只有宿主自己要读（`planningOutcome`）；这里注册一个空观察者以满足
        // 接头——契约要求恰好一个 `onScope`，少给它就是配置错误。
        reporting: { onScope: () => {} }
      });
    } catch (error) {
      if (error instanceof RphAbort) throw error;
      if (error instanceof ContractError) abort(error.code, error.detail);
      abort('rph_planning_failed', 'model');
    }

    // 控制器的真实阶段同步回本地镜像（驱动器是唯一推进者，宿主不猜）。
    if (isNonEmptyString(outcome.phase)) orchestrationPhase = outcome.phase;
    planningOutcome = outcome;
    planningGoal = outcome.step.goal;
    planningRemaining = outcome.step.remaining;

    // (h) 合法 `unable` = 未派发终止。
    if (outcome.status === 'unable') {
      abort('rph_planning_unable', outcome.step.reasonCode);
    }

    // (i) `ready`：句柄 → `candidateId`，再由宿主走**旧**装配。
    //
    // 槽位与理由原样带过来（O-06 已验过 slot ∈ L2–L5、reason 非空），这里只换 ID 域。
    const handleToCandidate = new Map();
    for (const record of outcome.knowledgeSession.handleMap) {
      if (record.nodeKind === 'entry') handleToCandidate.set(record.handle, record.canonicalId);
    }
    const readyPicks = [];
    for (const pick of outcome.step.picks) {
      const candidateId = handleToCandidate.get(pick.handle);
      // `ready` 引用了一个本会话没发布过的句柄 = 模型在猜。规格 §3.2：「ready 引用
      // 未发布句柄 → `rph_planning_invalid/handle`；不暴露内部查找细节」。
      if (candidateId === undefined) abort('rph_planning_invalid', 'handle');
      readyPicks.push({ candidateId, slot: pick.slot, reason: pick.reason });
    }

    // (j) 已校验的 `ready.intent` **可以修订**初始分类；`query`/`reason` 不带下去
    //     （规格 §4.1：不触发重跑旧检索，也不把检索词交给动作/旁白模型）。
    intent = { kind: outcome.step.intent.kind };

    // (k) 计费：那一份已经由驱动器在 `charge_output` 检查点通过 `chargeOutput` 记过了
    //     （接的是同一個 `charge` 累计账，没有第二份余额）。这里**不再**重复扣账：
    //     派生 picks 与 intent 不是模型第二次说的新话，是同一段输出的宿主侧翻译。
    return normalizePicks(readyPicks);
  };

  /**
   * 提交**前**失败：state 未变，`committed:false`。
   * 这条路径**不碰** `state.run`——没有任何东西需要回滚。
   *
   * `extra` 用于附加调用方特定的字段（例如叙述阶段绑定失效时要显式给出
   * `narration:null`，让调用方看到「没拿到正文」而不是「这个键不存在」）。
   */
  const failBeforeCommit = (code, detail, extra = {}) => {
    // O-05：这是**全部**提交前失败的唯一出口，所以可信的失败事实在这里记一次就够，
    // 不必在每个 catch 里各写一遍。`legacy` 时它是空操作。
    recordFailure(code, detail);
    host.log.push({
      turn: isPlainObject(state.run) ? state.run.turn : null,
      planHash,
      actionType: action === null ? null : action.actionType,
      ok: false,
      committed: false,
      version: isPlainObject(state.run) ? state.run.version : null,
      error: { code, detail }
    });
    return {
      ok: false,
      committed: false,
      error: { code, detail },
      state,
      trace: traceOf(true),
      ...(plan === null ? {} : { plan }),
      ...(planHash === null ? {} : { planHash }),
      ...(action === null ? {} : { action }),
      ...npcPayload(),
      ...narrationPayload(),
      ...orchestrationPayload(),
      ...extra
    };
  };

  /**
   * 提交**后**失败：引擎已经接受，`committed:true`。
   * **绝不回滚**、**绝不重派发**——只把失败告诉调用方，正文可之后单独重写。
   */
  const failAfterCommit = (code, detail, extra = {}) => {
    // 同上：提交后失败的唯一出口，失败事实在这里记一次。
    recordFailure(code, detail);
    host.log.push({
      turn: isPlainObject(state.run) ? state.run.turn : null,
      planHash,
      actionType: action === null ? null : action.actionType,
      ok: false,
      committed: true,
      version: isPlainObject(state.run) ? state.run.version : null,
      error: { code, detail }
    });
    return {
      ok: false,
      committed: true,
      error: { code, detail },
      state,
      trace: traceOf(true),
      ...committedPayload(),
      ...npcPayload(),
      ...narrationPayload(),
      ...orchestrationPayload(),
      ...extra
    };
  };

  try {
    // 1. 输入校验 ---------------------------------------------------------------
    if (typeof input !== 'string' || input.length === 0) abort('rph_input_invalid', 'input');
    if (input.length > limits.maxInputChars) abort('rph_input_invalid', 'input');

    // 2. 本回合信封 -------------------------------------------------------------
    try {
      envelope = contextEnvelopeOf(state, { surface, actorId });
    } catch {
      abort('rph_turn_failed', 'state_view');
    }
    traceEnvelope = envelope;

    // O-05：进入 controlled-legacy 时，在本回合信封就绪之后建控制器。
    //
    // 为什么放在这里而不是 `createRphHost` 里：
    //
    // - `preBinding` 必须是**本回合**的信封（`runId`/`turn`/`stateVersion`/`epoch`
    //   都会随回合变），在造宿主时拿不到；
    // - 控制器是**每回合一个**的状态机，跨回合复用会把 `attempted` 带进下一回合。
    //
    // `legacy` 时这段整块跳过，`controller` 保持 `null`。
    if (mode === 'controlled-legacy' || mode === 'planner-v1') {
      controller = createTurnController({
        frame: createTurnFrame({ mode, preBinding: deepCopy(traceEnvelope) }),
        bindings: createLegacyBindings(model)
      });
      orchestrationPhase = 'planning';
    }

    // 3. 玩家可见投影 -----------------------------------------------------------
    let stateView;
    try {
      stateView = buildStateView(state, envelope, actorId);
    } catch {
      abort('rph_turn_failed', 'state_view');
    }

    // 4. 意图 -------------------------------------------------------------------
    // 每次回调都给独立副本：模型改了自己收到的东西，不能影响宿主的后续判断。
    // `await` 同时接受同步返回值与 Promise；rejection 由这里的 catch 收成确定性别名。
    //
    // O-05：**只把调用表达式换掉**。实参在同一位置构造一次，`await`/`try`/
    // `normalizeIntent`/`charge` 一格没动。`invokeRole` 原样转发（不包 async），
    // 所以 `await` 的 tick 数与 `await model.proposeIntent(...)` 完全相同。
    try {
      const intentArgs = { input, stateView: deepCopy(stateView) };
      intent = normalizeIntent(await (controller === null
        ? model.proposeIntent(intentArgs)
        : controller.invokeRole('intent', intentArgs)));
    } catch (error) {
      if (error instanceof RphAbort) throw error;
      abort('rph_turn_failed', 'model');
    }
    charge(intent);

    // 5-6. 检索 ----------------------------------------------------------------
    const query = intent.query ?? host.contextQuery ?? input;

    // R1-1：授权来源由宿主注入。
    //
    // `permissions` 只影响 `truth` 级条目（`npc_private` 靠观察者自己的信念，
    // 传不传权限都一样）。这里每回合现算，因为 state 会变（例如玩家刚拿到某条
    // 观察）；缓存起来就会漏掉本回合的变化。
    //
    // 契约：provider 只读 state，**不得**改它的任何字段。宿主不校验这一点
    // （校验要深比较整份 state，成本高且会掩盖真实错误），但 provider 抛错或
    // 返回非数组都会让本回合**在提交前**确定性失败。
    let permissions;
    try {
      permissions = host.permissionsProvider(state, actorId);
    } catch {
      abort('rph_turn_failed', 'permissions');
    }
    if (!Array.isArray(permissions)) abort('rph_turn_failed', 'permissions');
    for (const entry of permissions) {
      if (!isNonEmptyString(entry)) abort('rph_turn_failed', 'permissions');
    }

    let search;
    try {
      search = ctxSearch({
        index, state, envelope, observerId: actorId, ratingLimit, query, permissions
      });
    } catch {
      abort('rph_turn_failed', 'model');
    }

    // 7. 选块 ------------------------------------------------------------------
    let picks;
    if (mode === 'planner-v1') {
      picks = await planWithFeedback({ input, intent, search, stateView, permissions, envelope });
    } else {
      try {
        // 给模型的是**检索视图**（`modelSearchViewOf`）：只含 allowed 候选与 allowed 决定，
        // 看不到被拒候选的 id/reason。宿主内部仍用完整 `search` 做 RunTrace。
        //
        // O-05：同 §4，只换调用表达式。实参逐字相同。
        const picksArgs = {
          input,
          intent: deepCopy(intent),
          search: modelSearchViewOf(search),
          stateView: deepCopy(stateView)
        };
        picks = normalizePicks(await (controller === null
          ? model.proposePicks(picksArgs)
          : controller.invokeRole('picks', picksArgs)));
      } catch (error) {
        if (error instanceof RphAbort) throw error;
        abort('rph_turn_failed', 'model');
      }
      charge(picks);

      // O-05：`planning` → `action_ready`。
      //
      // 位置在 `charge(picks)` 之后、场景供给之前：这一步之后旧路径要做的第一件
      // "与动作有关"的事情就是它了。控制器在这一格只关心"提案阶段结束了"。
      //
      // **planner-v1 不走这里**：新路径的 `planning_ready` 由 `runPlanningSession`
      // 在它自己的终止点落（`ready` 落 `planning_ready`），`unable` 落 `planning_stopped`）。
      // 在这里再落一次会撞上状态机，而"再落一次"本身也毫无意义。
      advanceOrchestration({ type: 'planning_ready' });
    }

    // 8. 计划 ------------------------------------------------------------------
    //
    // 阶段 A-4：动作前场景供给（`sceneSupply === true` 时才有）。
    //
    // ## 为什么在 `proposePicks` **之后**、`proposeContextPlan` **之前**
    //
    // - 在之后：场景候选**不经过模型**。模型没有机会投票、也不会因为「它没选」而被清掉
    //   （`scenePicks` 与 `picks` 是两条独立通道，见 A-3）。
    // - 在之前：它要和 `picks` 一起进同一次装配，才能共用预算、槽位规则与披露门——
    //   分两次装配就等于有两份 planHash 依据，动作证明会跟着漂。
    //
    // `permissions` 用**本阶段**已算好的那份，不重复调 `permissionsProvider`：
    // 同一回合内两次调用可能看到不同 state（provider 契约是只读，但没人保证它幂等），
    // 而「检索看到的权限」与「场景看到的权限」不一致会让同一份索引在同一回合里
    // 出现两种披露结论。
    let scenePicks = [];
    // `scene` 提到外层：工具审计（第 8b 步）要读它的 `placeId` 与计数。
    let scene = null;
    if (host.sceneSupply === true) {
      try {
        scene = sceneCandidates({
          index, state, envelope, observerId: actorId, ratingLimit, permissions
        });
      } catch {
        // 场景准备失败是**确定性失败**（索引/state/绑定坏了），不能降级成「零候选」：
        // 那会让「玩家站在暗处」与「索引写坏了」在日志里长得一样。
        abort('rph_turn_failed', 'model');
      }
      // 宿主构造 `scenePicks`：**只转形状**，不预先过滤 `denied`。
      //
      // 让被拒候选也走一遍 `proposeContextPlan`，是为了让拒绝理由（`not_observed` /
      // `rating_blocked` / 三条场景适用性）在同一条链路上产生一次，`rejected` 才不会
      // 双计、也不会漏掉。A-2 的 `rejected` 不直接拼进来。
      scenePicks = scene.candidates.map((candidate) => ({
        candidateId: candidate.id,
        slot: 'L2'
      }));
    }

    let proposal;
    try {
      proposal = proposeContextPlan({
        index, state, envelope, observerId: actorId, ratingLimit, permissions,
        surface, template, budget, picks, scenePicks
      });
    } catch {
      // 计划失败几乎总是模型选的块/槽/理由过不了披露门或被预算丢弃；
      // 宿主配置错误（template/budget 形状）也会落到这里——两者都是确定性失败。
      abort('rph_turn_failed', 'model');
    }

    // **宿主快照（R1）**：plan / accepted / rejected 全部深拷贝一份，之后算 hash、
    // 授权、返回、以及交给模型的对象都来自这份快照。模型即使把拿到的 plan 改烂，
    // 也动不了宿主认定的计划——`planHash` 不会漂移，授权看到的也还是原计划。
    plan = deepCopy(proposal.plan);
    const accepted = deepCopy(proposal.accepted);
    const rejected = deepCopy(proposal.rejected);

    tools = [
      searchToolEntryOf(search.trace, envelope),
      proposalToolEntryOf(proposal.trace, envelope)
    ];
    // 场景供给也记一条工具审计（**只**在开启时）。
    //
    // 关键约束：`envelope` 此刻还是**动作前**的信封（`envelope` 尚未重建），与
    // `traceEnvelope` 一致——9D-3c 要求工具条目与聚合信封逐项相等，动作后再重建的
    // 信封版本已经变了，混进去会被判 `('tools')`。
    if (host.sceneSupply === true) {
      tools.push(sceneToolEntryOf({
        observerId: actorId,
        ratingLimit,
        permissions,
        placeId: scene.placeId,
        resultCount: scene.candidates.length,
        deniedCount: scene.decisions.filter((decision) => decision.allowed === false).length
      }, envelope));
    }

    // 9. planHash（从**快照**算） -----------------------------------------------
    planHash = contentHashOf({
      template: { id: host.template.id, hash: host.template.hash },
      envelope: plan.envelope,
      accepted,
      rejected,
      totalTokens: plan.totalTokens,
      prefixHash: plan.prefix.hash
    });

    // 10. 动作 + 证明 -----------------------------------------------------------
    // RPH-0C §2.4：**只有**这个调用收到 `availableActions`——它是唯一决定动作的地方。
    // 意图/选块/叙述都不发（意图是分类不是动作选择；叙述不产出动作）。
    //
    // 清单在这里「现取」而不是在 `createRphHost` 里缓存一份：
    // - `actionCatalogFor` 是纯函数，输入只有已冻结的 allowlist；
    // - 每次返回**独立深拷贝**，模型回调怎么改都污染不到注册表或下一次请求
    //   （`Object.freeze` 只冻结外层，共享对象是真实风险，见规格 §2.2）。
    //
    // 位置在 planHash 算完之后：清单不参与 `planHash` 材料，前置哈希因此**逐字节不变**
    // （Codex §3.3 的兼容 oracle）。清单也不进 plan、不进 trace。
    let rawAction;
    try {
      // 给模型的是**计划视图**（`modelPlanViewOf`，不含 audit）的独立副本：
      // 它能读，但改了不会回灌宿主快照，也看不到被拒候选的 id/reason。
      //
      // O-05：同 §4，只换调用表达式。`availableActions` 仍在**同一位置**现取，
      // 仍在 planHash 之后——清单不参与前置哈希。
      const actionArgs = {
        input,
        intent: deepCopy(intent),
        plan: modelPlanViewOf(plan),
        planHash,
        stateView: deepCopy(stateView),
        availableActions: actionCatalogFor(host.actionAllowlist)
      };
      rawAction = await (controller === null
        ? model.proposeAction(actionArgs)
        : controller.invokeRole('action', actionArgs));
    } catch {
      abort('rph_turn_failed', 'model');
    }
    action = normalizeAction(rawAction);
    if (action.planHash !== planHash) abort('rph_plan_proof_invalid', 'planHash');
    if (!host.actionAllowlist.includes(action.actionType)) {
      abort('rph_action_unsupported', action.actionType);
    }
    if (jsonLength(action.params) > limits.maxActionParamsChars) {
      abort('rph_input_invalid', 'actionParams');
    }
    charge({ actionType: action.actionType, params: action.params });

    // 10b. 输出预算（动作阶段） -------------------------------------------------
    // `charge` 在授权之前跑完，所以预算超限仍然算“提交前失败”。

    // 10b. 迟到结果复核（R1）---------------------------------------------------
    // `proposeAction` 是 `await` 的，等待期间世界可能已被别人推进。在**接受这个动作之前**
    // 用本回合的『动作前 envelope』复核绑定：版本/回合/epoch 变了 → 这个动作用于旧世界，
    // 必须整轮作废（`committed:false`），且**不回滚别人已提交的 state**。
    //
    // 位置刻意选在 planHash 校验之后、`policy.authorize` 之前：
    // - 在 planHash 之后：先证明「动作绑的是本回合计划」这一更便宜的不变量；
    // - 在 authorize 之前：不让一个已经过期的动作进入授权决策（策略可能基于旧状态放行）。
    {
      const binding = checkBinding(traceEnvelope);
      if (!binding.ok) abort('rph_binding_stale', binding.detail);
    }

    // 11. 宿主授权 -------------------------------------------------------------
    let authorized;
    try {
      // 策略拿到的 plan / action 也是副本；`state` 是只读契约（授权策略是宿主自己的
      // 代码，不按不可信输入对待），但仍用副本避免它顺手改了权威 state。
      authorized = policy.authorize({
        action: deepCopy(action), intent: deepCopy(intent), plan: deepCopy(plan), state
      });
    } catch {
      // 策略自身抛错 = 拒绝；授权失败不能变成“默认放行”。
      authorized = false;
    }
    if (authorized !== true) abort('rph_host_denied', 'authorize');

    // O-05：授权**已经**按旧逻辑同步算完、且已确认放行。到这一步才推进控制器，
    // 所以"控制器说 authorized"与"策略真的返回了 true"是同一件事，不是两件。
    // `legacy` 时是空操作。
    advanceOrchestration({ type: 'authorized' });

    // 12. 派发 -----------------------------------------------------------------
    // 动作参数只取模型给的业务字段：`authorized` 绝不外传（授权已在 11 步完成），
    // `actorId` 与 `planHash` 由宿主决定——模型不能借参数冒充别的行动者。
    const { authorized: _ignored, actorId: _ignoredActor, planHash: _ignoredProof, ...businessParams } = action.params;
    const engineParams = { ...businessParams, actorId };
    const dispatch = ACTION_DISPATCH[action.actionType];

    // O-05：派发。
    //
    // `legacy` 时**原样**调用 `dispatch(state, engineParams)`（`controller === null` 分支）；
    // `controlled-legacy` 时同一个调用被包进 `dispatchOnce`——它只做三件事：查阶段、
    // 查 attempted、**先置位再调用**。两者调的是**同一个** `dispatch`、**同一组**实参，
    // 上面 proof→allowlist→charge→binding→authorize 的次序一格没动。
    // O-09：`doDispatch` 在**真的被调用**时置位。
    //
    // 位置就是这里而不是 try 之前：`controller.dispatchOnce` 可能在**调用 handler 之前**
    // 就因阶段/attempted 拒绝，那时引擎一次也没跑过。把置位放进 handler 体内，
    // "派发过"就精确等于"引擎被调用过"——报告里的执行事实不允许是一个估计。
    const doDispatch = () => {
      planningDispatchAttempted = true;
      return dispatch(state, engineParams);
    };
    try {
      result = controller === null ? doDispatch() : controller.dispatchOnce(doDispatch);
    } catch (error) {
      // 控制器自己的合同错误 = 宿主接线与状态机不一致，那是**接线缺陷**。
      // 不能把它伪装成"引擎拒绝了这次动作"（`rph_turn_failed/engine`）——原样往上抛，
      // 由本函数末尾的统一 catch 记成技术失败，缺陷因此可见而不是被吞掉。
      if (error instanceof ContractError && error.code === 'rph_controller_invalid') throw error;
      // 引擎承诺原子：抛错时 state 未被半提交。这里**不需要**回滚，
      // 但把已提交标记保持 false（走到这里说明引擎自己拒绝了这次动作）。
      result = null;
      abort('rph_turn_failed', 'engine');
    }

    // 引擎自己说“提交了”才算提交。`blockedResult` 的 `commit:'none'` 仍然是
    // 一个合法的成功回合（ok:true），但它没有提交任何游戏事实。
    committed = result.toolResult.commit === 'committed';

    // O-05：派发返回点。把**真实回执**交给控制器——`committed` 由它自己从
    // `receipt.toolResult.commit` 读出来，宿主不替它判断。
    advanceOrchestration({ type: 'dispatch_returned', receipt: result });

    // 13. 动作后重建 envelope ----------------------------------------------------
    try {
      envelope = contextEnvelopeOf(state, { surface, actorId });
    } catch {
      // 提交已发生，信封重建失败只是技术故障，不能回滚。
      if (committed) {
        return failAfterCommit('rph_turn_failed', 'state_view');
      }
      abort('rph_turn_failed', 'state_view');
    }

    // 13b. 动作后投影（叙述用） --------------------------------------------------
    let postStateView;
    try {
      postStateView = buildStateView(state, envelope, actorId);
    } catch {
      if (committed) {
        return failAfterCommit('rph_turn_failed', 'state_view');
      }
      abort('rph_turn_failed', 'state_view');
    }

    // 13c. NPC 演员（RPH-0b2，可选）---------------------------------------------
    // 位置：**动作提交之后、旁白之前**。这样 NPC 反应的是“已经发生的世界”，
    // 旁白又能拿到 NPC 的台词作为可观察结果的一部分。
    //
    // 三条硬约束：
    // 1. NPC 演员**只产出台词**——它拿到的是 state，但契约上只读；本宿主不把它
    //    的返回当动作，也不重新派发；NPC 也不能改 state（它没有引擎句柄）。
    // 2. **失败不影响已提交的动作**：每个 NPC 独立 try/catch，失败的进
    //    `npcFailures:[{ npcId, code }]`，其它的照常产出。
    // 3. **`trace` 保持不变**：9D-3c 的 `buildRunTrace` 不接受未知字段，而把 NPC
    //    当成 tool 条目又会被判 `actorId` 身份不一致（见 `npcPayload` 的说明）。
    //    所以 NPC 的覆盖信息只体现在**返回值**（`npcLines`/`npcCalls`/`npcFailures`），
    //    trace 里既没有 NPC 正文也没有 NPC 计数。
    //
    // **触发条件：引擎产出了事件**（`result.event !== null`）。这同时覆盖两种情况：
    // - 真提交（`commit:'committed'`，有 event）：NPC 反应；
    // - 引擎 blocked（`commit:'none'`，event 为 null）：**没有发生任何可观察的事**，
    //   NPC 不该凭空开口——否则就是“旁白写未发生的事”的同源错误。
    //
    // 谁在场：事件发生的**地点**（`event.placeId`）内、活着、醒着、未隐藏的 NPC。
    // 「未隐藏」的判定直接用 `state.run.npcs[id].hidden`：隐藏是 `{placeId}` 对象。
    const actorsTable = host.npcActors;
    if (actorsTable !== null && result !== null && isPlainObject(result.event)) {
      const scenePlaceId = result.event.placeId;
      for (const npcId of Object.keys(actorsTable).sort()) {
        const npc = state.run.npcs?.[npcId];
        if (!isPlainObject(npc)) continue;
        if (npc.alive === false) continue;
        if (npc.asleep === true) continue;
        // 隐藏的 NPC 不参与（它在躲着，不该当众说话）。
        if (npc.hidden !== undefined && npc.hidden !== null) continue;
        if (npc.location !== scenePlaceId) continue;

        npcCalls += 1;
        try {
          const line = await actorsTable[npcId].act({
            state,
            npcId,
            // R1-2：只给**可感知事实**（「玩家在某地做了某类事」），
            // **不传**原始 `input`——那是玩家的措辞，可能夹带计划/推测；
            // 也不传动作参数（拿了什么、多少）——那些由 `ctxHistory` 按
            // `witnessIds` 过滤后给，只出现在真的看见了的 NPC 的上下文里。
            playerAction: perceivableActionOf(action.actionType, scenePlaceId),
            // R2：`question` **只**取已提交的询问事实，且**只**给被问的那个 NPC。
            //
            // 三条都不满足就给 `null`（演员把 `null` 当“没有人问我”，
            // 见 `npc-actor` 的 `act`）。
            //
            // **`intent.query` 在这里彻底不参与**——它是规划器的检索词，
            // 不是玩家说出口的话。哪怕 `ask` 且目标匹配，透传它也等于把内部
            // 规划泄漏给一个只能听见现场声音的角色。
            //
            // 当前引擎的 `ask` 事件没有问话正文，所以这里**恒为 `null`**：
            // NPC 只知道“有人问了我一件事”。保守且正确。
            question: questionForNpc(npcId)
          });
          if (!isPlainObject(line) || !isNonEmptyString(line.text)) {
            npcFailures.push({ npcId, code: 'rph_npc_invalid' });
            continue;
          }
          // 演员自报的 npcId 必须与调用时一致，否则视为非法输出（不给它冒名机会）。
          if (line.npcId !== undefined && line.npcId !== npcId) {
            npcFailures.push({ npcId, code: 'rph_npc_invalid' });
            continue;
          }
          npcLines.push({ npcId, text: line.text });
        } catch (error) {
          // 确定性错误码优先（`rph_npc_failed` / `rph_npc_invalid`）；其它异常归 `rph_npc_failed`。
          const code = error instanceof ContractError && isNonEmptyString(error.code)
            ? error.code
            : 'rph_npc_failed';
          npcFailures.push({ npcId, code });
        }
      }
    }

    // 13d. 动作后重建（阶段 A-4，**只在提交过**且开着场景供给时） -----------------
    //
    // ## 判据是 `committed`，不是「event 非 null」
    //
    // `committed` 直接来自引擎回执（`result.toolResult.commit === 'committed'`），是
    // **唯一**权威提交标志。用 `result.event !== null` 当判据是错的：`blockedResult`
    // 的 event 也是 null，但更根本的问题是「有没有产出事件」与「有没有提交」是两件事
    // （某些动作可能提交了却不产事件）。Codex 在早期评审里明确否掉了 event 判据。
    //
    // ## 位置：NPC 演员**之后**、叙述**之前**
    //
    // NPC 演员是 `await` 的，期间世界可能被外部推进（第 14a 步会复核）。把重建放在
    // 它后面，就不会带着一个可能已过期的计划去发叙述请求；但**这不是**允许刷新掉
    // stale 错误——真过期了仍然按原绑定失败处理（见第 14a 步）。
    //
    // ## 失败不回滚
    //
    // 动作已经提交了。后置准备失败只意味着「这一句正文拿不到新场景」，不是「动作没发生」。
    // 所以一律 `failAfterCommit('rph_narration_context_failed', detail)`，
    // **保留**原 `plan` / `planHash` / `action` / `result` / `state`。
    //
    // ## 为什么不覆盖 `plan` / `planHash`
    //
    // 那两个是**动作依据**：`action.planHash` 拿它比对过、`policy.authorize` 看到的是它。
    // 一旦被后置计划覆盖，「这个动作绑的是哪个计划」就没有证据了。所以后置计划走
    // 独立局部变量 + 独立返回字段。
    if (host.sceneSupply === true && committed === true) {
      // (a) 独立的 narrator 信封。**不能**直接用 `plan.envelope`：ContextPlan 的
      //     规范化信封不带 `surface`、带 `branchId`；而 RunTrace 要 `surface`、拒绝
      //     `branchId`。两者形状不同，混用必炸。
      let narrationEnvelope;
      try {
        narrationEnvelope = contextEnvelopeOf(state, { surface: 'narrator', actorId });
      } catch {
        return failAfterCommit('rph_narration_context_failed', 'state_view');
      }

      // (b) 重新取权限：**不复制**动作前那份 grants。
      //
      // 动作可能刚刚改变了授权依据（捡到钥匙、被夺走、世界脚本登记了新观察）。
      // 沿用旧 grants 等于让「动作前能看的东西」在动作后继续能看，是典型的时间错位。
      let narrationPermissions;
      try {
        narrationPermissions = host.permissionsProvider(state, actorId);
      } catch {
        return failAfterCommit('rph_narration_context_failed', 'permissions');
      }
      if (!Array.isArray(narrationPermissions)) {
        return failAfterCommit('rph_narration_context_failed', 'permissions');
      }
      for (const entry of narrationPermissions) {
        if (!isNonEmptyString(entry)) {
          return failAfterCommit('rph_narration_context_failed', 'permissions');
        }
      }

      // (c) 后置投影。
      let narrationStateView;
      try {
        narrationStateView = buildStateView(state, narrationEnvelope, actorId);
      } catch {
        return failAfterCommit('rph_narration_context_failed', 'state_view');
      }

      // (d) 用**新 state** 重新取场景候选：玩家可能刚走进另一个房间。
      let narrationScene;
      try {
        narrationScene = sceneCandidates({
          index, state, envelope: narrationEnvelope, observerId: actorId,
          ratingLimit, permissions: narrationPermissions
        });
      } catch {
        return failAfterCommit('rph_narration_context_failed', 'scene');
      }
      const narrationScenePicks = narrationScene.candidates.map((candidate) => ({
        candidateId: candidate.id,
        slot: 'L2'
      }));

      // (e) 重新装配：正文在这个阶段**重新披露、重新读取**，不复用动作前那份
      //     `accepted` 的正文（世界变了，旧正文可能已经不适用）。
      let narrationProposal;
      try {
        narrationProposal = proposeContextPlan({
          index, state, envelope: narrationEnvelope, observerId: actorId, ratingLimit,
          permissions: narrationPermissions, surface: 'narrator', template, budget,
          picks, scenePicks: narrationScenePicks
        });
      } catch {
        return failAfterCommit('rph_narration_context_failed', 'proposal');
      }

      // 先写局部，再一次性赋值：**不发布半成品**（任何一步失败时两个字段都还是 null）。
      const nextNarrationPlan = deepCopy(narrationProposal.plan);
      const nextAccepted = deepCopy(narrationProposal.accepted);
      const nextRejected = deepCopy(narrationProposal.rejected);

      // (f) 后置摘要：**自己的**域标识，不套用动作摘要公式。
      //
      // 加 `phase:'narration'` 与 `surface:'narrator'` 是为了让「同一份 accepted/rejected
      // 在前后两个阶段」**必然**得到不同摘要。否则 blocked 前后（stateVersion 相同）
      // 两份摘要可能相等，测试就没法用「必须不同」证明重建真的发生了。
      // 这个摘要**不是授权凭据**，也不要求模型回填。
      const narrationHash = contentHashOf({
        phase: 'narration',
        surface: 'narrator',
        template: { id: host.template.id, hash: host.template.hash },
        envelope: nextNarrationPlan.envelope,
        accepted: nextAccepted,
        rejected: nextRejected,
        totalTokens: nextNarrationPlan.totalTokens,
        prefixHash: nextNarrationPlan.prefix.hash
      });

      // (g) 后置 RunTrace：**独立**聚合，绝不写进前置 trace。
      //
      // `buildRunTrace` 要求每条工具的 envelope 在 `runId`/`turn`/`actorId`/
      // `stateVersion`/`epoch`/`worldId` 上与聚合 envelope 逐项相等。这里三条**全部**
      // 用 `narrationEnvelope`（动作后版本），所以自洽；而前置 trace 用的是
      // `traceEnvelope`（动作前版本），两者永不混用。
      let narrationTrace = null;
      let narrationTraceFailed = false;
      try {
        narrationTrace = buildRunTrace({
          envelope: narrationEnvelope,
          plan: nextNarrationPlan,
          tools: [
            sceneToolEntryOf({
              observerId: actorId,
              ratingLimit,
              permissions: narrationPermissions,
              placeId: narrationScene.placeId,
              resultCount: narrationScene.candidates.length,
              deniedCount: narrationScene.decisions
                .filter((decision) => decision.allowed === false).length
            }, narrationEnvelope),
            proposalToolEntryOf(narrationProposal.trace, narrationEnvelope)
          ],
          model: modelDescriptor
        });
      } catch {
        // 后置聚合失败**不影响**提交、不影响正文：审计降级而已。
        narrationTrace = null;
        narrationTraceFailed = true;
      }

      narrationPlan = nextNarrationPlan;
      narrationContext = {
        envelope: { ...narrationEnvelope },
        planHash: narrationHash,
        // 本阶段标准化请求的深副本（`pullPicks` 是模型选的，`scenePicks` 是宿主构造的）。
        pullPicks: deepCopy(picks),
        scenePicks: deepCopy(narrationScenePicks),
        accepted: nextAccepted,
        rejected: nextRejected,
        trace: narrationTrace,
        traceFailed: narrationTraceFailed,
        // 叙述模型拿到的投影：与后置计划**同版本**，不混前后。
        stateView: narrationStateView
      };
    }

    // 14. 叙述 -----------------------------------------------------------------
    // 模型只拿到白名单投影（**不含 state**，见 `buildNarrationView`）与计划视图
    // （**不含 audit**，见 `modelPlanViewOf`）；外加 `npcLines`——**只有** `{npcId,text}`，
    // 不含 NPC 的上下文/信念/trace。
    //
    // 阶段 A-4：有后置计划时，叙述看到的是**后置**计划（新场景），而不是动作前那份。
    // 这正是「我看看四周」在走动之后能看到**新房间**的原因。
    let narration;
    try {
      // 有后置计划时：计划与投影都用**后置**那一套（同版本），正文按新场景写。
      // 没有后置计划时（关闭开关 / 未提交）：完全走旧路径。
      const narrateStateView = narrationContext === null ? postStateView : narrationContext.stateView;
      // O-05：同 §4，只换调用表达式。四个投影的构造逐字未动。
      const narrateArgs = {
        input,
        intent: deepCopy(intent),
        plan: modelPlanViewOf(narrationPlan === null ? plan : narrationPlan),
        result: buildNarrationView(result, actorId, narrateStateView),
        stateView: deepCopy(narrateStateView),
        npcLines: deepCopy(npcLines)
      };
      narration = await (controller === null
        ? model.narrate(narrateArgs)
        : controller.invokeRole('narrator', narrateArgs));
    } catch {
      if (committed) return failAfterCommit('rph_narration_failed', 'model');
      abort('rph_turn_failed', 'model');
    }

    // 14a. 迟到叙述复核（R1）---------------------------------------------------
    // `narrate` 也是 `await` 的。等待期间世界若被推进，这段正文描述的就是**旧世界**，
    // 不能交付。这里用『动作后 envelope』复核：它必须仍然等于当前 state。
    //
    // **`committed` 要按实际值分流（R2，P2 修正）**：narrate 阶段并不总是「已经提交」——
    // 引擎 `blockedResult`（例如 `take 999` 缺货）会返回 `commit:'none'`，版本/事件都没变。
    // 早先这里无条件 `failAfterCommit`，把一次**没发生**的回合谎报成 `committed:true`。
    // 现在：
    // - 真提交过 → `failAfterCommit('rph_binding_stale', detail, { narration: null })`：
    //   **不回滚**（我们的提交是合法的），**不交付正文**（过期正文会误导玩家）；
    // - 没提交（blocked）→ `failBeforeCommit('rph_binding_stale', detail, { narration: null })`：
    //   `committed:false`、`narration:null`，**也不动 state**（更不会去回滚外部变化）。
    {
      const binding = checkBinding(envelope);
      if (!binding.ok) {
        // 引擎的裁决结果（blocked 的 toolResult/resolution）已经产出，失败时照样带回，
        // 与「失败 → ...已产出物」的既有契约一致。
        const extra = { narration: null, ...(result === null ? {} : { result }) };
        return committed
          ? failAfterCommit('rph_binding_stale', binding.detail, extra)
          : failBeforeCommit('rph_binding_stale', binding.detail, extra);
      }
    }

    if (!isPlainObject(narration) || !isNonEmptyString(narration.text)) {
      if (committed) return failAfterCommit('rph_narration_invalid', 'text');
      abort('rph_narration_invalid', 'text');
    }
    if (narration.text.length > limits.maxNarrationChars) {
      if (committed) return failAfterCommit('rph_narration_invalid', 'text');
      abort('rph_narration_invalid', 'text');
    }
    // 叙述预算（`maxOutputChars` 的累计口径）：**提交后**超限归 `rph_narration_invalid('budget')`，
    // 与“叙述太长”（`('text')`）区分；**提交前**的 intent/picks/action 超限仍是
    // `rph_turn_failed('output_budget')`（见上面的 `charge`）。两阶段错误码不同是**有意**的：
    // 提交前的预算超限意味着整个回合没发生，提交后的只意味着这一句正文不能采纳。
    if (chargeQuietly({ text: narration.text })) {
      if (committed) return failAfterCommit('rph_narration_invalid', 'budget');
      abort('rph_turn_failed', 'output_budget');
    }

    // O-05：正文已通过全部校验（形状/长度/预算），这一回合的呈现阶段结束。
    // 放在这里而不是更早：这些 `return failAfterCommit(...)` 走的是失败出口，
    // 由 `recordFailure` 记，不该先报"呈现完成"。
    advanceOrchestration({ type: 'presentation_done' });

    // 15. trace ---------------------------------------------------------------
    // `tools` 的身份必须与聚合信封一致。工具是在**动作前**跑的，所以这里用
    // `traceEnvelope`（动作前信封）而不是返回值里的 `envelope`（动作后重建的）。
    // 用错的话 9D-3c 会因为 `turn`/`stateVersion` 对不上判 `('tools')`。
    //
    // **trace 失败不改变提交事实**（R1/R1d）：审计缺失只是观察能力降级，所以
    // `ok:true`、`trace:null`、`warning:{ code:'rph_trace_failed' }`。但 `committed`
    // 必须回落到**实际值**——引擎返回 `blockedResult`（`commit:'none'`，例如拿 999 个
    // 鸡蛋缺货）时这一回合本来就没提交任何游戏事实，这里写死 `true` 会谎报。
    const trace = traceOf(false);
    if (trace === null) {
      host.log.push({
        turn: isPlainObject(state.run) ? state.run.turn : null,
        planHash,
        actionType: action.actionType,
        ok: true,
        committed,
        version: isPlainObject(state.run) ? state.run.version : null,
        warning: { code: 'rph_trace_failed' }
      });
      return {
        ok: true,
        committed,
        state,
        plan,
        planHash,
        action,
        result,
        narration,
        trace: null,
        traceFailed: true,
        warning: { code: 'rph_trace_failed' },
        envelope,
        ...npcPayload(),
        ...narrationPayload(),
        ...orchestrationPayload()
      };
    }

    host.log.push({
      turn: state.run.turn,
      planHash,
      actionType: action.actionType,
      ok: true,
      committed,
      version: state.run.version,
      ...(npcCalls === 0 && npcFailures.length === 0
        ? {}
        : { npcCalls, npcFailures: npcFailures.map((entry) => ({ npcId: entry.npcId, code: entry.code })) })
    });

    return {
      ok: true,
      committed,
      state,
      plan,
      planHash,
      action,
      result,
      narration,
      trace,
      envelope,
      ...npcPayload(),
      ...narrationPayload(),
      ...orchestrationPayload()
    };
  } catch (error) {
    if (error instanceof RphAbort) {
      // 已经提交过就绝不能回滚；没提交过就是普通的前置失败。
      return committed ? failAfterCommit(error.code, error.detail) : failBeforeCommit(error.code, error.detail);
    }
    // 非预期异常一律当技术失败：不把内部错误码抛给调用方。
    return committed ? failAfterCommit('rph_turn_failed', 'model') : failBeforeCommit('rph_turn_failed', 'model');
  }
}

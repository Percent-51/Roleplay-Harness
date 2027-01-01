/**
 * O-03：失败兼容桥 —— 把"失败原因"从**一个扁平错误码**变成**分轴的内部分类**，
 * 同时**完整保留**旧的错误码与返回形状。
 *
 * ## 它只做两件事
 *
 * 1. **分类**：`classifyStageOutcome(facts)` → `LegacyOutcome`（三条正交的轴）。
 * 2. **选出口**：`selectLegacyExit(outcome)` → `'success' | 'before_commit' | 'after_commit'`。
 *
 * 它**不**拼返回对象、**不**产生错误码、**不**改任何旧行为、**不**碰 `rph/host.mjs`。
 * 真正的返回仍由宿主现有的 `failBeforeCommit` / `failAfterCommit` / 成功返回三处生成。
 *
 * ## 为什么不直接看最终错误码
 *
 * 因为 `rph_turn_failed/model` 至少覆盖三种**完全不同**的情况：
 *
 * - 直接 fake 返回非法值；
 * - 适配器解码拒绝；
 * - HTTP 503。
 *
 * 从这一个码往回猜根因，等于事后编故事。所以**根因（`origin`）必须在失败发生点由
 * 调用方传入**，本模块只负责接收并记录，绝不自己推断。传不出来就标 `'unknown'`，
 * 并**明确承认不知道**——这也是一种正确答案。
 *
 * ## 三条轴为什么必须分开
 *
 * | 轴 | 取值 | 回答的问题 |
 * |---|---|---|
 * | 执行事实 | `not_dispatched` / `blocked` / `committed` | 世界被改了吗 |
 * | 呈现 | `not_started` / `done` / `failed` / `stale` | 正文交付成功了吗 |
 * | 审计 | `complete` / `missing` | RunTrace 建出来了吗 |
 *
 * 三条轴之所以不能合成一档，是因为它们**真的会互相背离**：
 *
 * - `committed` + `failed`：动作提交了，叙述抛错了（行为 5）。
 * - `blocked` + `failed`：引擎没提交，叙述也抛错了；旧的前置失败出口走 `before_commit`（行为 6）。
 * - `committed` + `done` + `missing`：回合成功、正文交付了，但 trace 没建出来（行为 10）。
 * - `not_dispatched` + `not_started` + `missing`：早期失败，什么都还没发生（行为 1/2/3）。
 *
 * 依据：`docs/codex-spec-orchestration-steps-20261101.md` §3.1 / §5 O-03，
 * 任务卡 `docs/tasks/o03-failure-bridge-task.md`。
 */

import { ContractError } from '../src/validate.mjs';
import { TURN_PHASES } from './turn-contract.mjs';
import { UNABLE_REASON_CODES } from './planning-contract.mjs';

/**
 * 执行事实：**封闭枚举**（四个值，见下）。
 *
 * | 值 | 含义 | 判据 |
 * |---|---|---|
 * | `not_dispatched` | 引擎**没被调用过** | `dispatchAttempted === false` |
 * | `dispatch_failed` | **调用过、抛了、没拿到回执** | `attempted && commit === null && dispatchThrew` |
 * | `blocked` | 拿到回执、回执说 `commit:'none'` | `commit === 'none'` |
 * | `committed` | 拿到回执、回执说 `commit:'committed'` | `commit === 'committed'` |
 *
 * `dispatch_failed` 是 O-03 首版**漏掉**的一格。没有它的时候，"引擎抛了参数错误"
 * 会被归进 `blocked`——等于把「引擎崩了」说成「世界拒绝了你」。两者对玩家的含义、
 * 对世界的影响、对重试的允许程度**完全不同**：
 *
 * - `blocked`：引擎**运行了**，看过世界，判定"不成立"（`take 999` 缺货）。这是**世界的结果**。
 * - `dispatch_failed`：引擎**连判定都没做完**就抛了（`take -1` 参数非法）。这是**技术故障**。
 *
 * 两者的共同点只有"没提交"——所以不能用"没提交"当唯一判据。
 */
export const EXECUTION_FACTS = Object.freeze([
  'not_dispatched', 'dispatch_failed', 'blocked', 'committed'
]);

/** 呈现：**封闭枚举**。`stale` 与 `failed` 是两件事——前者是"返回了但绑定过期"，后者是"调用本身失败"。 */
export const PRESENTATION_FACTS = Object.freeze(['not_started', 'done', 'failed', 'stale']);

/** 审计：**封闭枚举**。 */
export const AUDIT_FACTS = Object.freeze(['complete', 'missing']);

/** 失败来源：**封闭枚举**。`unknown` 是"调用方也没说清"，不是"猜一个"。 */
export const ORIGINS = Object.freeze(['model', 'engine', 'policy', 'host', 'narration', 'unknown']);

/** 阶段：与 `rph/turn-contract.mjs` 的阶段对齐（这是"内部另记"的那一栏）。 */
export const OUTCOME_STAGES = Object.freeze([
  'intent', 'picks', 'action', 'authorize', 'dispatch', 'narrate'
]);

/** 出口：**只有三个**。旧宿主只有这三条成功/失败出口。 */
export const LEGACY_EXITS = Object.freeze(['success', 'before_commit', 'after_commit']);

/** 阶段 → O-01 的 phase（用于把"哪一步坏了"对到状态机的阶段上）。 */
const STAGE_PHASE = Object.freeze({
  intent: 'planning',
  picks: 'planning',
  action: 'action_ready',
  authorize: 'authorized',
  dispatch: 'dispatching',
  narrate: 'presenting'
});

const STAGE_SET = new Set(OUTCOME_STAGES);
const ORIGIN_SET = new Set(ORIGINS);
const PHASE_SET = new Set(TURN_PHASES);
const DELIVERY_SET = new Set(['none', 'done', 'failed', 'stale']);
const COMMIT_SET = new Set(['committed', 'none']);

/**
 * U-1c：`unableEvidence` 的**精确**键集合（封闭，两键）。
 *
 * 只有一个键是对的写法就够了吗？不够。`{kind, reasonCode, extra}` 这种"多带一点"
 * 必须整条拒——那份对象是宿主自己构造的，多出来的字段说明**有人往里塞了别的东西**，
 * 而分类器一旦开始挑键，就等于给"顺手透传模型对象"开了一条路。
 */
const UNABLE_EVIDENCE_KEYS = Object.freeze(['kind', 'reasonCode']);

/** U-1c：证据里唯一允许的 `kind`。**没有**第二个值——`blocked` 有自己的回执，不用这里。 */
const UNABLE_EVIDENCE_KIND = 'unable';

const UNABLE_REASON_SET = new Set(UNABLE_REASON_CODES);

function fail(detail) {
  throw new ContractError('rph_outcome_invalid', detail);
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
 * U-1c：校验宿主构造的**非执行证据**。
 *
 * ## 它为什么必须由宿主构造，而不能是模型对象的一部分
 *
 * 这份东西回答的是"**为什么允许这次没派发却有呈现**"。如果它可以从模型输出里
 * 原样捞出来，模型只要多吐一个字段就能自己给自己开一张通行证——那等于把
 * "未派发 + 已呈现" 这条旧宿主里不可能的格子，交给被审查的一方去声明。
 *
 * 所以：**输入侧只收这一个形状**，`reasonCode` 还必须落在**共用封闭枚举**里
 * （与 `planning-step` 的 `UNABLE_REASON_CODES` 是同一份，不另立第二套）。
 *
 * ## 只当校验器，不当数据搬运工
 *
 * 证据**不进输出**（§2.7：输出键不扩张），所以这里不拷贝、不冻结、不返回它。
 * 早先版本返回了一份冻结副本——那份副本没有任何读者，"复制一份免得调用方改"
 * 在这个函数里是空话：读完就扔，产出的 `outcome` 里根本没有它。
 *
 * @param {null|object} raw
 * @returns {boolean} 有合法证据时为 `true`；`null` 为 `false`
 */
function hasUnableEvidence(raw) {
  if (raw === null) return false;
  if (!isPlainObject(raw)) fail('unableEvidence');

  // ## 一次比对，而不是"先比长度、再逐位比"
  //
  // 那两道互为冗余：多一个键由逐位比对收，少一个键由长度收；删掉任何一道都有
  // 测试测不出来——那正是**死代码**。而"排序后整串比对"一条就能同时覆盖缺键、
  // 多键、错键名、错序：合法的排序结果只有 `kind|reasonCode` 这一个字符串。
  //
  // 右边用常量自己的 `join`，不是抄一个写字面量：`UNABLE_EVIDENCE_KEYS` 保持
  // 唯一事实来源，改那份声明这里跟着变。
  if (Object.keys(raw).sort().join('|') !== UNABLE_EVIDENCE_KEYS.join('|')) {
    fail('unableEvidence');
  }

  if (raw.kind !== UNABLE_EVIDENCE_KIND) fail('unableEvidence');
  if (!UNABLE_REASON_SET.has(raw.reasonCode)) fail('unableEvidence');
  return true;
}

/**
 * 把一次阶段的**已发生事实**分类成 `LegacyOutcome`。
 *
 * 入参全部是**事实**，没有一个是"猜"：
 *
 * - `stage`：坏在哪一步（闭环枚举）。
 * - `origin`：**谁**造成的——必须由失败发生点传入。传不出来就 `'unknown'`。
 * - `dispatchAttempted`：引擎**被调用过**没有。**这是判"未派发"的唯一依据**。
 *   `committed:false` 不能用来推这个——它至少来自四种情况（bad picks、授权拒绝、
 *   引擎 blocked、绑定失效）。
 * - `commit`：引擎回执怎么说。`'committed'` / `'none'` / `null`（**没有拿到回执**）。
 * - `dispatchThrew`：**派发调用抛异常了没有**（默认 `false`）。这是 O-03 修复补上的
 *   第五个事实，专门用来区分"引擎抛了"与"引擎回了 blocked"。
 *
 *   **它必须来自派发发生点**（`rph/host.mjs` 的 `try { result = dispatch(...) } catch`
 *   那个 `catch` 分支），**不能**从 `error.code/detail` 反推。理由：`rph_turn_failed/engine`
 *   这个码在别处也可能出现，靠字符串模式猜等于事后编故事。
 *
 *   `commit === null` 时**它必须为 `true`**：没拿到回执、又没观测到异常，那不是
 *   "世界拒绝了"，是"记录不完整"，分类器拒绝替你猜（见下方自洽性检查）。
 * - `delivery`：正文交付到哪了。
 * - `error`：调用点**实际抛/实际要报**的那个 `{code, detail}`；成功或 blocked 走通时是 `null`。
 *
 * 两个**可选**事实（不传就取默认，默认值都写明了）：
 *
 * - `audit`：`'complete'`（默认）| `'missing'`。**调用方在 `buildRunTrace` 返回 `null` 时
 *   必须传 `'missing'`**——默认 `'complete'` 的意思是"调用方没说就当作建出来了"，
 *   不是"分类器替你确认了"。
 * - `stale`：默认 `false`。当**叙述调用已经失败、同时**又检测到绑定时，传 `true`。
 *   见下面 `precedence` 的说明（行为 8）。
 *
 *   ⚠️ 使用约束：`staleDetected` / `precedence` **只记录调用方已有证据**。
 *   不要为了填它们而在旧路径上**新增**一次 stale 检查——那会改变旧路径的执行序列。
 *
 * @returns {object} 冻结的 `LegacyOutcome`
 */
export function classifyStageOutcome(input) {
  if (!isPlainObject(input)) fail('input');

  const {
    stage,
    origin = 'unknown',
    dispatchAttempted,
    commit = null,
    dispatchThrew = false,
    delivery = 'none',
    error = null,
    audit = 'complete',
    stale = false,
    unableEvidence = null
  } = input;

  if (!STAGE_SET.has(stage)) fail('stage');
  if (!ORIGIN_SET.has(origin)) fail('origin');
  if (typeof dispatchAttempted !== 'boolean') fail('dispatchAttempted');
  if (commit !== null && !COMMIT_SET.has(commit)) fail('commit');
  if (typeof dispatchThrew !== 'boolean') fail('dispatchThrew');
  if (!DELIVERY_SET.has(delivery)) fail('delivery');
  if (typeof stale !== 'boolean') fail('stale');
  if (!AUDIT_FACTS.includes(audit)) fail('audit');

  if (error !== null) {
    if (!isPlainObject(error)) fail('error');
    if (!isNonEmptyString(error.code)) fail('error');
    if (error.detail !== undefined && error.detail !== null && !isNonEmptyString(error.detail)) {
      fail('error');
    }
  }

  // --- U-1c：非执行证据 ------------------------------------------------------
  //
  // 证据本身先验，**再**用它决定下面第 2 条自洽性检查走哪一支。顺序是刻意的：
  // 一份畸形的证据不能因为"分支没走到"就被静默忽略。
  const unable = hasUnableEvidence(unableEvidence);

  // 有证据 = 宿主在接纳点明确说"这次是一次未执行声明"。
  //
  // ## 证据必须与"确实没派发"逐条对上
  //
  // 证据不是许可，是**事实声明**。它和输入的事实矛盾时，错的是输入，不是证据：
  //
  // - `dispatchAttempted:true` —— 派发过了，"未执行"就不成立；
  // - `commit:'none'` —— 拿到了引擎回执说 blocked，那是**世界的结果**，不是未执行；
  // - `commit:'committed'` —— 提交了，那更不是；
  // - `dispatchThrew:true` —— 引擎抛了，那是技术故障（`dispatch_failed`）。
  //
  // 这四条任一成立就拒，且**不**顺手改判成别的轴值：分类器无权把一次矛盾的记错
  // 悄悄修成某个"看起来合理"的结论。
  if (unable) {
    if (dispatchAttempted !== false) fail('unableEvidence');
    if (commit !== null) fail('unableEvidence');
    if (dispatchThrew !== false) fail('unableEvidence');
  }

  // --- 自洽性：这些组合在旧宿主里**不可能**出现，出现就是调用方记错了事实 ---
  //
  // 1. 引擎回执只可能来自一次派发。
  if (commit !== null && dispatchAttempted !== true) fail('dispatchAttempted');
  // 2. 叙述只可能在派发之后发生（旧宿主里 narrate 永远在 dispatch 之后）。
  //
  //    ## U-1c 的唯一放宽点，而且只在**这里有**一个例外
  //
  //    规格 §2.7：`unableEvidence` 合法时，"未派发 + 已呈现"是正常的——模型说做不到、
  //    宿主没调内核、但写了非执行反馈，玩家确实看到了东西。旧宿主里这一格不可能出现，
  //    所以旧分类器把它当"调用方记错了事实"直接拒。
  //
  //    没有证据时，**这一行与整改前逐字相同**：同一个 `fail('dispatchAttempted')`，
  //    同一个 detail。所谓"支持新情况"不是把检查放软，是让一个已经在上面与四条事实
  //    逐条对过账的显式声明，走一条明确命名的旁路。
  if (!unable && delivery !== 'none' && dispatchAttempted !== true) {
    fail('dispatchAttempted');
  }
  // 3. 已提交必然伴随一次派发（上面第 1 条已覆盖 `commit`，这里再钉一次布尔面）。
  if (commit === 'committed' && dispatchAttempted !== true) fail('dispatchAttempted');
  // 4. **异常只可能来自一次调用**。没派发就"抛了"是记错了事实。
  if (dispatchThrew !== false && dispatchAttempted !== true) fail('dispatchThrew');
  // 5. **有回执就是没抛**（`dispatch()` 返回了，`catch` 就没进）。
  //    这条挡住"既说拿到了工具回执、又说调用抛了"这种自相矛盾的输入。
  if (commit !== null && dispatchThrew !== false) fail('dispatchThrew');
  // 6. **派发过、没回执、又没观测到异常** —— 这不是"世界拒绝了"，是记录不完整。
  //
  //    旧宿主的派发只有两种结局：`dispatch()` 正常返回（拿到回执），或者它抛了
  //    （`try/catch` 接住，`result = null`）。所以"attempted && commit === null"
  //    必然意味着 catch 走过。缺少 `dispatchThrew` 这条事实时，分类器**不能**
  //    替调用方猜成 blocked —— 那正是 Codex 退回的那个 P1。
  if (dispatchAttempted === true && commit === null && dispatchThrew !== true) {
    fail('dispatchThrew');
  }

  // --- 轴一：执行事实 ---
  //
  // 判据顺序（每一档都有**唯一的**事实依据，不靠"没提交就猜"）：
  //
  //   1. 有回执且是 committed → committed
  //   2. 有回执且是 none      → blocked（世界拒绝了，**引擎跑完了**）
  //   3. 没回执但抛了         → dispatch_failed（引擎没跑完，**技术故障**）
  //   4. 其余                 → not_dispatched（引擎没被调用过）
  //
  // 第 2 与第 3 档的区别是本卡的重点：两者都 `committed:false`，但一个是**世界的结果**、
  // 一个是**技术故障**。合并它们等于把"引擎崩了"说成"世界拒绝了你"。
  let execution;
  if (commit === 'committed') execution = 'committed';
  else if (commit === 'none') execution = 'blocked';
  else if (dispatchAttempted === true) execution = 'dispatch_failed';
  else execution = 'not_dispatched';

  // --- 轴二：呈现 ---
  //
  // `failed` 与 `stale` 不合并：前者是"调用本身失败"，后者是"调用返回了但绑定过期"。
  // 旧宿主对这两者的错误码、`narration` 键的有无都不同，合并就抹掉了。
  let presentation;
  if (delivery === 'none') presentation = 'not_started';
  else if (delivery === 'done') presentation = 'done';
  else if (delivery === 'stale') presentation = 'stale';
  else presentation = 'failed';

  // --- 行为 8：叙述**先失败**、事后才发现过期 → 旧调用异常优先 ---
  //
  // 旧宿主在 narrate 处是先 `try { await narrate } catch { fail(...) }`，**之后**才
  // 复核绑定。所以"抛错 + 同时过期"时，报出来的是 narrate 的错，不是 stale。
  //
  // 这里不改 `presentation`（它已经是 `failed`），只把"曾经检测到过期"记在
  // `staleDetected` 上，并给出 `precedence`。**`code` 保持调用点给的**——
  // 分类器无权把它改写成 `rph_binding_stale`。
  //
  // `staleDetected` 有两个来源，合并成一个布尔：
  //   - `delivery:'stale'`：**呈现结论本身就是 stale**（返回了但绑定过期）；
  //   - `stale:true`：呈现结论是别的（通常是 `failed`），但**同时**检测到过期。
  // 分开记会让"到底过没过期"这件事在两个字段里各答一次，容易自相矛盾。
  const staleDetected = stale === true || delivery === 'stale';
  const precedence = stale === true && delivery === 'failed'
    ? 'delivery_failure_first'
    : null;

  const phase = STAGE_PHASE[stage];
  if (!PHASE_SET.has(phase)) fail('stage');

  return Object.freeze({
    // --- 三条轴 ---
    execution,
    presentation,
    audit,
    // --- 内部另记 ---
    stage,
    phase,
    origin,
    code: error === null ? null : error.code,
    detail: error === null || error.detail === undefined ? null : error.detail,
    // --- 让"事实"可以复查（不做推断，只是把输入摆出来）---
    attempted: dispatchAttempted,
    committed: execution === 'committed',
    // 派发是否抛了。与 `execution` 分开记：`dispatch_failed` 是**结论**，
    // 这里是**输入事实**。两者对不上时 `assertOutcome` 会拒（见下）。
    dispatchThrew,
    staleDetected,
    precedence
  });
}

/**
 * 选出口：这一次该走旧宿主的哪一条返回路径。
 *
 * 规则**完全照抄**现状（不是新设计）：
 *
 * | 失败码 | 提交过 | 旧出口 |
 * |---|---|---|
 * | 无 | — | `success`（`ok:true`；`committed` 可能是 `false`，那就是 blocked） |
 * | 有 | 否 | `before_commit`（`failBeforeCommit`） |
 * | 有 | 是 | `after_commit`（`failAfterCommit`） |
 *
 * 两个容易读错的格子：
 *
 * - **blocked 走 `success`**：`commit:'none'` + `attempted:true` + 无错误码 → 这是一个
 *   `ok:true` 的回合。它不是失败（行为 4）。
 * - **blocked + 叙述抛错走 `before_commit`**：虽然派发过，但旧宿主在 `committed === false`
 *   时一律走前置出口，**不返回** blocked 的 `result`（行为 6）。这是现存的、有点反直觉的
 *   行为，本模块**照抄不修**。
 *
 * @param {object} outcome `classifyStageOutcome` 的产物
 * @returns {'success'|'before_commit'|'after_commit'}
 */
export function selectLegacyExit(outcome) {
  assertOutcome(outcome);
  if (outcome.code === null) return 'success';
  return outcome.committed ? 'after_commit' : 'before_commit';
}

/**
 * 校验一个 `LegacyOutcome`（接受 `structuredClone` 回来的纯数据）。
 *
 * 为什么要校验而不是"相信调用方"：`selectLegacyExit` 的结论会决定返回形状，
 * 一个手工拼的、`execution:'committed'` 但 `committed:false` 的对象会让出口选择
 * 自相矛盾。这里把自洽性再验一遍。
 */
function assertOutcome(outcome) {
  if (!isPlainObject(outcome)) fail('outcome');
  const expected = [
    'attempted', 'audit', 'code', 'committed', 'detail', 'dispatchThrew', 'execution',
    'origin', 'phase', 'precedence', 'presentation', 'stage', 'staleDetected'
  ];
  const keys = Object.keys(outcome).sort();
  if (keys.length !== expected.length) fail('outcome');
  for (let i = 0; i < expected.length; i += 1) {
    if (keys[i] !== expected[i]) fail('outcome');
  }
  if (!EXECUTION_FACTS.includes(outcome.execution)) fail('outcome');
  if (!PRESENTATION_FACTS.includes(outcome.presentation)) fail('outcome');
  if (!AUDIT_FACTS.includes(outcome.audit)) fail('outcome');
  if (!ORIGIN_SET.has(outcome.origin)) fail('outcome');
  if (!STAGE_SET.has(outcome.stage)) fail('outcome');
  if (!PHASE_SET.has(outcome.phase)) fail('outcome');
  if (typeof outcome.attempted !== 'boolean') fail('outcome');
  if (typeof outcome.committed !== 'boolean') fail('outcome');
  if (typeof outcome.dispatchThrew !== 'boolean') fail('outcome');
  if (typeof outcome.staleDetected !== 'boolean') fail('outcome');
  if (outcome.precedence !== null && outcome.precedence !== 'delivery_failure_first') {
    fail('outcome');
  }
  // `execution:'committed'` 与布尔面必须一致，反之亦然。
  if (outcome.committed !== (outcome.execution === 'committed')) fail('outcome');
  if (outcome.execution === 'not_dispatched' && outcome.attempted !== false) fail('outcome');
  if (outcome.execution !== 'not_dispatched' && outcome.attempted !== true) fail('outcome');
  if (outcome.code !== null && !isNonEmptyString(outcome.code)) fail('outcome');
  // `dispatch_failed` 与"派发抛了"必须互相蕴含——否则手工拼一个
  // `execution:'dispatch_failed'` 但 `dispatchThrew:false` 的对象就能骗过出口选择。
  if ((outcome.execution === 'dispatch_failed') !== (outcome.dispatchThrew === true
    && outcome.committed === false && outcome.attempted === true)) {
    fail('outcome');
  }
  // `blocked` 必须**真的**有 `commit:'none'` 回执：`attempted:true` 单独不足以称 blocked。
  // 这条是 P1 修复在"下游校验"一侧的对应断言（上游判定见 `classifyStageOutcome`）。
  if (outcome.execution === 'blocked' && outcome.dispatchThrew !== false) fail('outcome');
  // `dispatchThrew` 只能来自一次**已发生**的调用：没派发就抛了不成立。
  if (outcome.dispatchThrew === true && outcome.attempted !== true) fail('outcome');
  // `not_dispatched` 不可能同时"抛了"。
  if (outcome.execution === 'not_dispatched' && outcome.dispatchThrew !== false) fail('outcome');
  return outcome;
}

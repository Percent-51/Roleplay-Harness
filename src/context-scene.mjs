/**
 * 阶段 A-2：`sceneCandidates` —— 场景供给的纯函数（Push 的取数层）。
 *
 * ## 它解决什么问题
 *
 * 修复前，「我看看四周」只能靠 `ctxSearch` 的关键词命中拿到素材。玩家说的是人话
 * （「我看看四周」），切词后整句是一个词，命中面只有 `title` + `keywords` 的子串包含，
 * 于是**结构性 0 命中**（见 `tests/rph-seam-natural-language.seam.mjs` 的 39 格矩阵：
 * 10 条人话 × 3 变体全是 `hit=0 / pick=0 / inj=0`）。
 *
 * 本函数换一条路取数：**不问玩家说了什么，只问「他在哪」**。位置绑定的场景素材
 * （`entry.placeId === 当前地点`）本来就是「他站在那儿一定看得见的东西」，不该依赖
 * 检索词是否恰好命中。
 *
 * ## 四条不可让步的边界
 *
 * 1. **位置只从 `ctxState` 取**。不读 `state.run.player.location`——那绕过信封绑定校验
 *    （`binding_stale` / `binding_invalid`），等于给「旧回合的 state」开后门。
 * 2. **必须消费 `lit`**。`ctxState` 过滤的是 `people` / `objects` 这些**结构化列表**，
 *    它**不过滤 `entry.text` 正文**——作者的秘密写进 public 段落时披露门不会删。
 *    所以黑暗必须在这里挡：`lit !== true` → 零候选。
 * 3. **不返回正文**。`candidates` 只有元数据；选 `text` / `partialText` 是
 *    `proposeContextPlan` 的事（统一到 proposal 的安全组块链，避免两处各有一套
 *    `precision` 处理）。
 * 4. **场景不是免检凭证**（D-0004）。每条绑定素材都要过 `decideDisclosure`，
 *    `placeId` 只决定「要不要考虑它」，不决定「能不能读」。
 *
 * ## 失败一律外传（fail-closed）
 *
 * 参数、索引、信念、绑定任何一处不合法都**抛**，不吞成「零候选」。理由：把错误吞成
 * `[]` 会让「这儿什么都没有」「他在黑暗里」「信封过期了」「索引写坏了」在日志里长得
 * 一模一样，而这四件事的处置完全不同。因此**所有校验都排在早返回之前**——
 * 黑暗/零候选不是跳过校验的理由（`docs/codex-design-scene-push-20261101.md` §3.3 第 2 步）。
 *
 * ## 不做
 *
 * 不选正文 / 不处理 `precision`、不做预算、不做去重、不校验 `placeId` 是否指向真实地点
 * （宿主绑定层）、不做目录/句柄（阶段 B）。不读文件/时间/随机源，不写任何状态。
 *
 * 依赖：`./validate.mjs`（`ContractError`）、`./context-disclosure.mjs`
 * （`CONTENT_RATINGS` / `disclosureEvidenceOf` / `decideDisclosure`）、
 * `./context-tools.mjs`（`createContextIndex`，复用既有规范化）、
 * `./context-state.mjs`（`ctxState`，拿当前位置与 `lit`）。
 * **不 import** engine / proposal / host（`proposal → scene` 单向，避免循环）。
 */

import { ContractError } from './validate.mjs';
import { CONTENT_RATINGS, decideDisclosure, disclosureEvidenceOf } from './context-disclosure.mjs';
import { createContextIndex } from './context-tools.mjs';
import { ctxState } from './context-state.mjs';

const RATING_SET = new Set(CONTENT_RATINGS);

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * 披露门的入参：**只**取判定需要的四个字段。
 *
 * ⚠️ 这个函数与 `src/context-tools.mjs` / `src/context-proposal.mjs` 里的同名私有函数
 * **必须逐字段一致**（含三个可选字段的**条件**复制）。它是被复制的第三份副本——
 * 因为那两个文件属于「已收口、只能调用不能改」，本卡又不允许改它们。
 *
 * 三处必须一致的理由：披露判定按 `subject + predicate` 定位事实、按 `refId` 匹配权限。
 * 任何一处少复制一个字段，同一份索引在「检索路径」与「场景路径」上会给出不同的
 * `allowed` / `precision`——那种不一致最难查，因为两条路各自看都"没毛病"。
 *
 * 已用交叉对拍验证：5 种披露情形（public / npc_private 无坐标 / npc_private 有坐标无信念 /
 * truth 无权限 / mature 超上限）+ 8 种可选字段组合，`sceneCandidates` 与 `ctxRead`、
 * `proposeContextPlan` 的结论逐项相同（见报告的实测表）。
 */
function decisionInputOf(entry) {
  const candidate = { id: entry.id, knowledgeClass: entry.knowledgeClass, rating: entry.rating };
  if (entry.subject !== undefined) candidate.subject = entry.subject;
  if (entry.predicate !== undefined) candidate.predicate = entry.predicate;
  if (entry.refId !== undefined) candidate.refId = entry.refId;
  return candidate;
}

/**
 * `permissions` 的形状校验。
 *
 * 为什么在这里再写一遍（而不是交给 `decideDisclosure`）：披露门只在**有候选时**被调用，
 * 零候选/黑暗路径根本走不到它，那样「`permissions: 'oops'` 在有素材时不报错、
 * 没素材时静默通过」——同一份调用参数会有两种命运。规则与
 * `src/context-disclosure.mjs` 的 `normalizeOptions` 完全一致（省略等价 `[]`；
 * 非数组、空串/非字符串项非法；错误码与 detail 同源）。
 */
function assertPermissionsShape(permissions) {
  if (permissions === undefined) return;
  if (!Array.isArray(permissions)) {
    throw new ContractError('context_disclosure_invalid', 'permissions');
  }
  for (const entry of permissions) {
    if (typeof entry !== 'string' || entry.length === 0) {
      throw new ContractError('context_disclosure_invalid', 'permissions');
    }
  }
}

/**
 * Push 候选：与 `ctxSearch` 的候选**同形状**，只有两个字段不同：
 * - `source: 'push'`（不是 `'pull'`）——审计要能分辨「检索来的」与「场景推的」；
 * - `score: 1`（固定）——Push 没有「相关度」概念，**不用 score 表达优先级**
 *   （`S-0006` 已撤销 tie-break）。
 *
 * `denied: !allowed` 与 `subject`/`predicate`/`refId` 的条件复制都与 `ctxSearch` 一致，
 * 这样 `proposeContextPlan` 拿到两种来源的候选时可以走同一条下游路径。
 * **没有 `text` / `partialText`**：正文只在 `proposeContextPlan` 里选。
 */
function candidateOf(entry, allowed) {
  const candidate = {
    id: entry.id,
    kind: entry.kind,
    source: 'push',
    score: 1,
    tokens: entry.tokens,
    knowledgeClass: entry.knowledgeClass,
    rating: entry.rating
  };
  if (entry.subject !== undefined) candidate.subject = entry.subject;
  if (entry.predicate !== undefined) candidate.predicate = entry.predicate;
  if (entry.refId !== undefined) candidate.refId = entry.refId;
  candidate.denied = !allowed;
  return candidate;
}

/**
 * 取「当前位置绑定的场景素材」，逐条过披露门，返回候选 + 决定。
 *
 * @param {object} input
 * @param {Array} input.index 上下文索引（会被 `createContextIndex` 规范化，可含 `placeId`）
 * @param {object} input.state 权威状态（只读）
 * @param {object} input.envelope 绑定的 `ContextEnvelope`
 * @param {string} input.observerId 观察者（必须等于 `envelope.actorId`）
 * @param {string} input.ratingLimit 内容分级上限
 * @param {string[]} [input.permissions] `truth` 级条目的显式授权（省略等价 `[]`）
 * @returns {{ candidates: object[], decisions: object[], placeId: string|null }}
 *
 * 错误一律**原样传播**：`binding_stale` / `binding_invalid` / `context_state_invalid` /
 * `context_tool_invalid('index')` / `context_disclosure_invalid`。
 * 「零候选」与「出错」是两件不同的事，不能混。
 */
export function sceneCandidates(input) {
  const value = isPlainObject(input) ? input : {};
  const {
    index, state, envelope, observerId, ratingLimit, permissions
  } = value;

  // --- 1. 参数与证据先校验，**全部排在早返回之前**（fail-closed） ---------------
  //
  // 顺序刻意是「参数 → 位置 → 索引 → 信念 → 黑暗/筛选」而不是「位置 → 黑暗 → 其余」：
  // 后者在黑暗或零候选时会跳过索引与信念校验，于是一份写坏的索引配上一个暗房间
  // 就会静默返回 `[]`，问题被推迟到「玩家开灯那一刻」才炸——那时更难定位。
  // `ratingLimit` 排在最前，是因为它是最常被写错的参数（`'safe'` 之类的笔误）。

  // 1a. 分级上限。错误码与 `decideDisclosure` 的 `ratingLimit` 分支完全一致，
  //     所以「有候选」与「没候选」时调用方看到的是同一个错误。
  if (!RATING_SET.has(ratingLimit)) {
    throw new ContractError('context_disclosure_invalid', 'ratingLimit');
  }

  // 1b. 权限列表形状（理由见 `assertPermissionsShape`）。
  assertPermissionsShape(permissions);

  // 1c. 位置只从 `ctxState` 取（不读 `state.run.player.location`）。
  //
  //     `ctxState` 自己会做 `assertContextEnvelope` + observer 身份校验；
  //     它抛什么，这里就抛什么。`placeState.id` 是**解析后的**地点 id
  //     （本函数不传 `id`，所以就是当前位置）。
  const placeState = ctxState({ state, envelope, observerId, kind: 'place' });

  // 1d. 索引规范化。复用 `createContextIndex` 而不是裸读 `index`：这样阶段 A-1 的
  //     `placeId` 类型/归属校验与字段规范化只有一份实现。索引非法时错误原样传播。
  const entries = createContextIndex(index);

  // 1e. 观察者证据。**即使后面是黑暗/零候选也先取**：`disclosureEvidenceOf` 会校验
  //     `state.run.beliefs` 的每一条记录，跳过它等于让损坏的信念数据在暗房间里静默通过。
  const beliefs = disclosureEvidenceOf(state, observerId).beliefs;

  // --- 2. 必须消费 `lit` ------------------------------------------------------
  //
  // 黑暗里看不见场景。这一条不能省：`ctxState` 只过滤 `people`/`objects` 列表，
  // **不过滤 `index` 里的正文**——作者把秘密写进 public 段落时披露门不会删，
  // 只能靠这里挡。本阶段**不**做「摸黑也能闻到/听到」之类的例外。
  //
  // `view === null` 是工具的正常「不可用」结果（不是错误）：同样返回零候选。
  // 两种情况下 `placeId` 都照常返回——审计要知道「他在哪儿」，零候选不等于「不知道位置」。
  if (placeState.view === null || placeState.view.lit !== true) {
    return { candidates: [], decisions: [], placeId: placeState.id ?? null };
  }
  const currentPlaceId = placeState.id;

  // --- 3. 只筛「显式绑定到当前地点」的素材 -------------------------------------
  //
  // 归属判定**只有一条**：`entry.placeId === currentPlaceId`。
  // 不靠 `id` 前缀猜（`place-entry` 这种命名）、不靠 `title` 匹配——那两种都是启发式，
  // 会产生「看起来属于这儿、其实不是」的泄漏。`kind === 'place'` 也一并要求，
  // 因为 A-1 只允许 place 条目带 `placeId`，这里再挡一层是防御性一致。
  const bound = entries.filter((entry) =>
    entry.kind === 'place' && entry.placeId === currentPlaceId);

  // --- 4. 逐条过披露门 --------------------------------------------------------
  const candidates = [];
  const decisions = [];
  // 按**作者写的索引顺序**输出，不重排、不按 score 排序（Push 没有相关度概念，
  // 也不采用作者输入顺序作为隐性优先级之外的任何排序）。
  for (const entry of bound) {
    const decision = decideDisclosure(decisionInputOf(entry), {
      observerId, ratingLimit, beliefs, permissions
    });
    // 被拒的候选**仍然返回**（带 `denied:true`）：审计要能看到「推了但没披露」。
    candidates.push(candidateOf(entry, decision.allowed));
    decisions.push(decision);
  }

  return { candidates, decisions, placeId: currentPlaceId };
}

import { ContractError } from '../src/validate.mjs';
import { contentHashOf } from '../src/authoring.mjs';
import { ctxRead } from '../src/context-tools.mjs';
import { sceneCandidates } from '../src/context-scene.mjs';
import { proposeContextPlan } from '../src/context-proposal.mjs';
import { assertKnowledgeFresh } from './knowledge-session.mjs';
import {
  KNOWLEDGE_VIEW_BINDING_SCHEMA_VERSION, buildKnowledgeModelView
} from './plan-view.mjs';

/**
 * O-07 / K-07：**受控知识读取与装配网关核心**；K-08 在同一文件追加 `resolvePicks`。
 *
 * ## 一个职责，三个入口，一个装配核心
 *
 * ```text
 * prepareInitialKnowledge({session,current,viewContext})  -> {knowledgeView,admission,audit}
 * readKnowledge({session,current,handle,viewContext})     -> {nextSession,modelResult,knowledgeView,admission,audit}
 * resolvePicks({session,current,picks})                   -> {picks,selectionAudit}
 * ```
 *
 * 前两个走**同一个**私有 `assemble()`。差别只有两处：临时 Pull 是空数组还是一个
 * L2 pick；read 多做一次真实 `ctxRead` 并按结果分类回执。这不是"两个网关"，也不存在
 * "legacy 一份、目录一份"的分叉。
 *
 * `resolvePicks` 是**第三种职责**，不是第三套装配：它只在 `sealed` 会话上把模型的选择
 * 句柄翻译成内部 `candidateId`，**不读正文、不装配、不颁发视图**。最终装配仍由调用方
 * 拿它的 `picks` 重新走一遍（K-11/宿主），所以它不可能绕开披露与预算。
 *
 * ## 这个模块为什么必须存在
 *
 * 裸 `ctxRead` **不能**直接外发。它自己确实有披露门（`decideDisclosure`），但它没有：
 *
 * - **场景适用性门**：异地/黑暗的 `placeId` 条目照样能从它那里读出来；
 * - **合流与预算门**：`proposeContextPlan` 才决定"这块正文在同一次装配里到底留不留"。
 *
 * 所以本模块的正文来源**只有一处**：`proposal.accepted` 对应的、真实 `plan.blocks`
 * 里的那一块。绝不拿 `read.text` / `read.partialText` 构造任何面向模型的东西——
 * 那是读取的**原材料**，不是已获准的装配结果。
 *
 * ## 三道门，各归各家
 *
 * | 门 | 归属 | 本模块做什么 |
 * |---|---|---|
 * | 披露（看不看得到） | `ctxRead` / `proposeContextPlan` | 只**读**它们的决定，不自己判 |
 * | 场景适用（这个地方此刻能不能说） | `proposeContextPlan` | 只把 `sceneCandidates` 的候选转成 Push |
 * | 预算（这次请求放不放得下） | `proposeContextPlan` | 只**看**结果，绝不"先发后撤" |
 *
 * 本模块**不**复制第三套 `decideDisclosure`、不写光照判断、不重算 token、不复制 formatter。
 *
 * ## 一次 read = 一次 ctxRead + 一次 proposal，**失败也装配**
 *
 * 即使读不到（未知句柄、披露拒绝、投影缺失、场景不适用），也照样跑那一次装配——
 * 因为本次合法的场景 Push 仍要交给模型（设计 §2.7：未知句柄返回的 knowledgeView
 * 仍可包含本次合法 Push）。把失败路径做成"零装配、空视图"会让模型猜错一个句柄之后
 * 连当前场景都看不见，那是可用性事故。
 *
 * ## 它**不**做什么
 *
 * 不建 session、不生成目录、不 expand、不解析模型协议、不做最终动作证明、不写世界、
 * 不扣 Controller 额度、不登记 sent、不调用模型、不安装依赖、不做文件/网络/时间/随机访问。
 *
 * 特别地：**读取不改 belief / observation**。AI 读到一段获准设定，不等于玩家学到了它——
 * 把读取当成"发现事件"会污染后续披露判定，那是本模块坚决不做的越界。
 */

/** 顶层参数**封闭**集合。 */
const PREPARE_INPUT_KEYS = Object.freeze(['session', 'current', 'viewContext']);
const READ_INPUT_KEYS = Object.freeze(['session', 'current', 'handle', 'viewContext']);
const VIEW_CONTEXT_KEYS = Object.freeze(['viewId', 'callSeq']);

/** 会话消费形状：缺一个就是交接缺损，不是"恰好空视图"。 */
const SESSION_KEYS = Object.freeze([
  'schemaVersion', 'namespace', 'sessionSeq', 'status', 'phase', 'receiverRole',
  'roleBindingId', 'binding', 'resourceStamp', 'ratingLimit', 'permissions',
  'planningLimits', 'currentViewSeq', 'handleMap', 'expanded',
  'readAttempted', 'admitted', 'sent', 'finalIncluded'
]);
const SESSION_COUNTER_KEYS = Object.freeze([
  'handleMap', 'expanded', 'readAttempted', 'admitted', 'sent', 'finalIncluded'
]);

/** 句柄长度上界（与 K-02 的引用字符串同一度量：UTF-16 code units）。 */
const MAX_HANDLE_LENGTH = 128;
/** `viewId` 长度上界（K-03 的 `privateBinding.viewId` 同一合同）。 */
const MAX_VIEW_ID_LENGTH = 128;

/** 场景 Push 的固定槽位（`proposeContextPlan` 的 `SCENE_SLOT` 同一值）。 */
const SCENE_SLOT = 'L2';
/**
 * 临时 Pull 的固定槽位与理由：**模型不能指定这两项**。
 *
 * 槽位写死 L2 而不是让模型挑 L3/L4/L5：`read` 的语义是"把这条获准正文放进本次请求"，
 * 放哪个历史/状态槽是实现细节。理由串 `planner_read` 只进审计，不扩披露枚举。
 */
const PULL_SLOT = 'L2';
const PULL_REASON = 'planner_read';

function failGateway(detail) {
  throw new ContractError('rph_knowledge_gateway_invalid', detail);
}

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.length > 0;
}

function isPositiveSafeInteger(value) {
  return Number.isSafeInteger(value) && value > 0;
}

/** 深拷贝纯数据（保留 `undefined` 键的**有无**，不当成 `null`）。 */
function deepCopy(value) {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((item) => deepCopy(item));
  const copy = {};
  for (const key of Object.keys(value)) copy[key] = deepCopy(value[key]);
  return copy;
}

/** 深冻结纯数据，**含 null 原型对象**。 */
function deepFreeze(value) {
  if (value === null || typeof value !== 'object') return value;
  if (Object.isFrozen(value)) return value;
  Object.freeze(value);
  for (const key of Object.keys(value)) deepFreeze(value[key]);
  return value;
}

/**
 * 封闭校验：未知键与缺键都拒，不给 `undefined` 兜底。
 *
 * `detail` 让不同层报不同 detail：顶层参数报 `input`，`viewContext` 报 `viewContext`。
 * 两层共用一个实现，是因为"封闭且必填"这条规则必须**完全一致**——分成两份代码迟早
 * 会有一边被改宽松（比如给某个字段补个默认值）。
 */
function assertClosedInput(input, allowed, detail = 'input') {
  if (!isPlainObject(input)) failGateway(detail);
  for (const key of Object.keys(input)) {
    if (!allowed.includes(key)) failGateway(detail);
  }
  for (const key of allowed) {
    if (!Object.hasOwn(input, key)) failGateway(detail);
  }
}

/**
 * `viewContext`：受信调用者预分配给**即将接收这份正文视图的那次 planning invocation**
 * 的票据。
 *
 * 两个字段都不可省：
 *
 * - `callSeq`：正安全整数。**不是** read 尝试数、也**不是**剩余额度——把它当计数器
 *   是最常见的误用，会让"第 2 次读"和"第 2 次 next"混成同一个数。
 * - `viewId`：必须是 `k.<namespace>.<sessionSeq>.p.<callSeq>`，与 session 及 callSeq
 *   精确相符。
 *
 * 为什么要校格式而不是"随便给个字符串"：`viewId` 会被写进 K-03 的 `bundleDigest`，
 * 也会被模型回填。如果它可以自由构造，"这块正文属于哪次调用"就没有可核对的身份，
 * 后续 O-11 的最终视图证明也无法与之对拍。
 *
 * **目录 view 与正文 view 不混用**：这里是 `.p.<callSeq>`，目录页号是 `.v.<viewSeq>`，
 * 两者即使数字相同也不是同一种证明。
 */
function assertViewContext(viewContext, session) {
  assertClosedInput(viewContext, VIEW_CONTEXT_KEYS, 'viewContext');
  const { viewId, callSeq } = viewContext;

  if (!isPositiveSafeInteger(callSeq)) failGateway('viewContext');
  if (!isNonEmptyString(viewId) || viewId.length > MAX_VIEW_ID_LENGTH) failGateway('viewContext');

  const expected = `k.${session.namespace}.${session.sessionSeq}.p.${callSeq}`;
  if (viewId !== expected) failGateway('viewContext');

  return { viewId, callSeq };
}

/**
 * 会话**形状**前置：只验结构，不判状态、不验 freshness。
 *
 * 抽出来是因为 read/expand（要求 `open`）与 resolvePicks（要求 `sealed`）需要**同一份**
 * 形状校验。分成两份迟早会有一边漏检一个键，然后那个缺键只在一条路径上炸。
 */
function assertSessionShape(session) {
  if (!isPlainObject(session)) failGateway('session');
  if (session.schemaVersion !== 'knowledge-session-1') failGateway('session');
  for (const key of SESSION_KEYS) {
    if (!Object.hasOwn(session, key)) failGateway('session');
  }
  for (const key of SESSION_COUNTER_KEYS) {
    if (!Array.isArray(session[key])) failGateway('session');
  }
  if (!isPlainObject(session.binding) || !isPlainObject(session.resourceStamp)) {
    failGateway('session');
  }
}

/**
 * 会话消费前置：形状 → 生命周期 → freshness。
 *
 * **顺序是合同**：生命周期最先（一个已收尾的会话不该收到资源诊断），freshness 早于
 * 任何句柄查询——否则过期快照能用来探测"某个句柄存在与否"。
 *
 * `sealed` 在这里被拒，但**不**说成 stale——它是"这一回合已收尾"，不是"你的快照过期了"。
 * 两条错误码不同，上游分流也不同：sealed 之后 K-08 还要做最终解析；stale 要求整回合停。
 */
function assertSessionUsable(session, current) {
  assertSessionShape(session);

  if (session.status !== 'open') failGateway('session_status');

  // K-05 的错误**原样传播**：不吞成 unavailable，不自动新建 session 重试。
  assertKnowledgeFresh({ session, current });
}

/**
 * 目录页号必须还能安全加一。**只**在真要推进时检查——`prepareInitialKnowledge`
 * 不推进目录序号，所以它在 seq 耗尽时仍然可用。
 */
function assertViewSeqAdvanceable(session) {
  if (!isPositiveSafeInteger(session.currentViewSeq)
    || session.currentViewSeq >= Number.MAX_SAFE_INTEGER) {
    failGateway('viewSeq');
  }
}

/**
 * 私有装配核心 —— 两个入口唯一的正文来源。
 *
 * `pullPick` 为 `null` 表示本次没有可交付的 Pull（初始准备、或读取未获交付）；
 * 否则是那个临时 `{candidateId,slot,reason}`。
 *
 * **没有第二条装配路径**：Push 与 Pull 永远在同一次 `proposeContextPlan` 里合流，
 * 所以"两套预算"这种错误在这里结构上不可能发生。
 */
function assemble({ session, current, viewContext, pullPick }) {
  // --- 1. 真实场景候选（Push 通道）------------------------------------------
  //
  // 把**全部**候选（含 denied）转成 scenePicks：denied 也要送进去，因为
  // `proposeContextPlan` 自己会复核并把它记进 `rejected`。在这里先过滤等于
  // "在网关再判一次披露"，那就是第三套裁决。
  //
  // 场景结果**没有 trace**——不伪造它不存在的字段。
  const scene = sceneCandidates({
    index: current.index,
    state: current.state,
    envelope: current.envelope,
    observerId: session.binding.actorId,
    ratingLimit: session.ratingLimit,
    permissions: [...session.permissions]
  });
  const scenePicks = scene.candidates.map((candidate) => ({
    candidateId: candidate.id,
    slot: SCENE_SLOT
  }));

  // --- 2. 一次真实 proposal --------------------------------------------------
  //
  // 这就是"最终准入门"：场景适用性、再次披露、预算三者都在它内部完成。
  // 它抛什么就原样往外抛（`context_budget_exceeded`、`context_plan_invalid`…），
  // 绝不包装成 `not_included` 或空视图——技术失败不是"没有知识"。
  const proposal = proposeContextPlan({
    index: current.index,
    state: current.state,
    envelope: current.envelope,
    observerId: session.binding.actorId,
    ratingLimit: session.ratingLimit,
    permissions: [...session.permissions],
    surface: current.envelope.surface,
    template: deepCopy(current.template),
    budget: deepCopy(current.phaseBudget),
    picks: pullPick === null ? [] : [{ ...pullPick }],
    scenePicks
  });

  // --- 3. 立即取独立深快照 -----------------------------------------------
  //
  // 之后要拿它们算 bundleDigest、做 blockId join、写私有审计。若不先快照，
  // 一个"读时才决定返回什么"的属性可以让摘要与投影看到两份不同的材料。
  const plan = deepCopy(proposal.plan);
  const accepted = deepCopy(proposal.accepted);
  const rejected = deepCopy(proposal.rejected);
  const proposalTrace = deepCopy(proposal.trace);

  // --- 4. 绑定对拍：plan 的身份必须就是会话的身份 -----------------------------
  //
  // freshness 已经比过一次 current，但这里还要比 `plan.envelope`：它是 proposal
  // **实际使用**的那份身份。两者不一致说明有人在中途换了 envelope——
  // 那正是"用旧 current 装配、用新 current 记账"的经典缺口。
  assertPlanIdentityMatchesSession(plan, session);

  // --- 5. privateBinding + bundleDigest ------------------------------------
  //
  // `binding` **逐项**取自 plan（`{surface, ...plan.envelope}`），不是从 session 拼：
  // K-03 会严格比对这两者，用 session 拼会在 `profileId` 的有无上分叉。
  const privateBinding = {
    viewId: viewContext.viewId,
    callSeq: viewContext.callSeq,
    phase: session.phase,
    receiverRole: session.receiverRole,
    roleBindingId: session.roleBindingId,
    binding: { surface: plan.surface, ...deepCopy(plan.envelope) },
    resourceStamp: deepCopy(session.resourceStamp)
  };
  privateBinding.bundleDigest = contentHashOf({
    schemaVersion: KNOWLEDGE_VIEW_BINDING_SCHEMA_VERSION,
    viewId: privateBinding.viewId,
    phase: privateBinding.phase,
    receiverRole: privateBinding.receiverRole,
    roleBindingId: privateBinding.roleBindingId,
    callSeq: privateBinding.callSeq,
    binding: privateBinding.binding,
    resourceStamp: privateBinding.resourceStamp,
    plan,
    accepted
  });

  // --- 6. 安全视图：**只**调 K-03，绝不复制 formatter ------------------------
  const knowledgeView = buildKnowledgeModelView({ plan, accepted, privateBinding });

  // --- 7. blockId join → 私有 admission ------------------------------------
  const assembled = joinAssembled(plan, accepted, knowledgeView);

  return {
    knowledgeView,
    admission: buildAdmission({ privateBinding, assembled }),
    plan,
    accepted,
    rejected,
    proposalTrace,
    scene,
    assembled
  };
}

/**
 * `plan.envelope` 与 `session.binding` 的身份对拍。
 *
 * 只比**参与身份**的那几项；`surface` 单列（它在 `plan.surface` 而不是 envelope 里）。
 * `branchId` 两侧都有，都要比。`stateVersion` 用字符串比较，因为 K-03 允许数字或
 * 字符串两种规范形式——但**不**在这里做类型转换回写，只用于比较。
 */
function assertPlanIdentityMatchesSession(plan, session) {
  if (!isPlainObject(plan) || !isPlainObject(plan.envelope)) failGateway('assembly');
  const envelope = plan.envelope;
  const recorded = session.binding;

  const pairs = [
    [envelope.runId, recorded.runId],
    [envelope.branchId, recorded.branchId],
    [envelope.actorId, recorded.actorId],
    [envelope.worldId, recorded.worldId],
    [envelope.epoch, recorded.epoch],
    [envelope.turn, recorded.turn],
    [String(envelope.stateVersion), String(recorded.stateVersion)],
    [plan.surface, recorded.surface]
  ];
  for (const [left, right] of pairs) {
    if (left !== right) failGateway('assembly');
  }
  // profileId：有无必须一致，不补 null、不做版本转换。
  const hasEnvelope = Object.hasOwn(envelope, 'profileId');
  const hasRecorded = Object.hasOwn(recorded, 'profileId');
  if (hasEnvelope !== hasRecorded) failGateway('assembly');
  if (hasEnvelope && envelope.profileId !== recorded.profileId) failGateway('assembly');
}

/**
 * 把 `accepted.blockId` 与**真实** `plan.blocks[].id` 精确 join，按 `plan.blocks`
 * 顺序与 K-03 已经排好的安全块逐项对拍。
 *
 * 三条纪律：
 *
 * 1. **不按文本相等匹配**。两段正文一模一样但 ID 不同时，文本匹配会把 sourceRef
 *    指错；G17 专门用"两条正文完全相同、ID 不同"钉这一点。
 * 2. **不截 `blk:` 前缀猜 ID**。那是 proposal 当前的实现细节，不是合同。
 * 3. **占位块不占号**。K-03 的 `sourceRef` 只在真实块上连续编号，所以这里的序号
 *    必须用同样的口径重算，否则两边会错位一格。
 *
 * 识别真实块用"**有没有 `candidateId`**"，不用 `slot:Lx:empty` 前缀——那同样是
 * 实现细节，而且前缀匹配在 id 命名空间变化时会静默失效。
 */
function joinAssembled(plan, accepted, knowledgeView) {
  const acceptedByBlockId = new Map();
  for (const item of accepted) {
    if (acceptedByBlockId.has(item.blockId)) failGateway('assembly');
    acceptedByBlockId.set(item.blockId, item);
  }

  // `source` 只来自同次 `plan.audit.considered`：实际 block 上没有这个字段，
  // `provenance` 也只是 ID 数组，不凭空读取不存在的字段。
  const sourceByCandidate = new Map();
  for (const item of plan.audit.considered) {
    if (!sourceByCandidate.has(item.id)) sourceByCandidate.set(item.id, item.source);
  }

  const joined = [];
  for (const block of plan.blocks) {
    if (!Object.hasOwn(block, 'candidateId')) continue; // 占位块：不占号、也不公开

    const item = acceptedByBlockId.get(block.id);
    if (item === undefined) failGateway('assembly');
    // accepted 与真实块的候选/槽位必须一致：不一致说明有人改了其中一个。
    if (item.candidateId !== block.candidateId) failGateway('assembly');
    if (item.slot !== block.slot) failGateway('assembly');

    const source = sourceByCandidate.get(block.candidateId);
    if (source === undefined) failGateway('assembly');

    joined.push({
      // 序号口径与 K-03 完全一致：按真实块顺序从 1 连续编号，占位不占号。
      sourceRef: `s.${joined.length + 1}`,
      candidateId: block.candidateId,
      blockId: block.id,
      slot: block.slot,
      precision: item.precision,
      source,
      textDigest: contentHashOf(block.text)
    });
  }

  // 对拍：安全视图的块数、顺序、sourceRef、槽位、精度必须与 join 结果**逐项**相同。
  // 少一块、多一块、或顺序错位都在这里停下——不发半份视图。
  if (!isPlainObject(knowledgeView) || !Array.isArray(knowledgeView.blocks)) {
    failGateway('assembly');
  }
  if (knowledgeView.blocks.length !== joined.length) failGateway('assembly');
  for (let index = 0; index < joined.length; index += 1) {
    const safe = knowledgeView.blocks[index];
    const mine = joined[index];
    if (safe.sourceRef !== mine.sourceRef) failGateway('assembly');
    if (safe.slot !== mine.slot) failGateway('assembly');
    if (safe.precision !== mine.precision) failGateway('assembly');
    // 正文摘要也对一次：证明我们记账的就是同一块文本（不改写、不拼接）。
    if (contentHashOf(safe.text) !== mine.textDigest) failGateway('assembly');
  }

  return joined;
}

/**
 * `admission`：**装配后具备发送条件**的私有回执。
 *
 * 它**不是** sent。真正的 `sent` 由 beforeSend/发包边界记，因为"准备了正文"与
 * "正文真的可能曝光"是两件事——调用方随后失败、或请求根本没发，都不该记 sent。
 * 本模块也**不**扣任何次数/字符额度。
 */
function buildAdmission({ privateBinding, assembled }) {
  return {
    viewId: privateBinding.viewId,
    callSeq: privateBinding.callSeq,
    binding: deepCopy(privateBinding.binding),
    resourceStamp: deepCopy(privateBinding.resourceStamp),
    bundleDigest: privateBinding.bundleDigest,
    blocks: assembled.map((item) => ({
      sourceRef: item.sourceRef,
      candidateId: item.candidateId,
      blockId: item.blockId,
      slot: item.slot,
      precision: item.precision,
      source: item.source,
      textDigest: item.textDigest
    }))
  };
}

/** 场景计数只来自真实 candidates/decisions，不伪造 trace。 */
function sceneCountsOf(scene) {
  let denied = 0;
  for (const decision of scene.decisions) {
    if (decision.allowed !== true) denied += 1;
  }
  return {
    placeId: scene.placeId ?? null,
    resultCount: scene.candidates.length,
    deniedCount: denied
  };
}

/** 目录视图序号推进一次（且只一次）。 */
function nextSessionOf(session, patch) {
  assertViewSeqAdvanceable(session);
  const viewSeq = session.currentViewSeq + 1;
  if (!Number.isSafeInteger(viewSeq)) failGateway('viewSeq');
  return {
    ...session,
    currentViewSeq: viewSeq,
    ...patch
  };
}

/**
 * 初始知识视图：**零 Pull**，只以当前场景 Push 构造。
 *
 * 不调用 `ctxRead`、不消费读额度、不推进目录序号、不返回 `nextSession`——
 * 它没有改变任何会话状态，为统一日志形状伪造一次"read"是错的。其 `admission`
 * 由唯一运行时调用者保管。
 */
export function prepareInitialKnowledge(input) {
  assertClosedInput(input, PREPARE_INPUT_KEYS);
  const { session, current, viewContext } = input;

  assertSessionUsable(session, current);
  const ticket = assertViewContext(viewContext, session);
  // 即使本入口**不推进**目录序号，也拒绝一个已经无法推进的会话：
  // 它此后的每一次 read 都必然失败，让它先通过只是把错误推迟到更难定位的地方。
  // 这是 fail-closed 的一致处理，不是"prepare 偷偷改序号"。
  assertViewSeqAdvanceable(session);

  const built = assemble({ session, current, viewContext: ticket, pullPick: null });

  return deepFreeze({
    knowledgeView: built.knowledgeView,
    admission: built.admission,
    // 审计的七个键与 read 完全同形（设计 §2.9），只是 read 为 null、operation 为 'initial'。
    // 统一形状让 O-08/O-11 不必按入口分支，也避免"prepare 假装读过一次"。
    audit: {
      operation: 'initial',
      requestedHandle: null,
      requestedId: null,
      read: null,
      scene: sceneCountsOf(built.scene),
      proposalTrace: built.proposalTrace,
      rejected: built.rejected
    }
  });
}

/**
 * 读取一个已发布叶句柄，返回**同次装配**后的安全正文视图。
 *
 * ## modelResult 恰是三种之一
 *
 * ```json
 * {"operation":"read","status":"available","handle":"k.…h.4","sourceRef":"s.2","precision":"partial"}
 * {"operation":"read","status":"unavailable"}
 * {"operation":"read","status":"not_included"}
 * ```
 *
 * 都不含正文、canonical ID、拒绝原因或内部摘要。
 *
 * - `available`：本次装配**保留了**这块正文，并且已通过 K-03 投影。
 * - `not_included`：曾获准、本次可读，但**预算**把它裁掉了。只有真实
 *   `rejected.reason === 'budget'` 才算。
 * - `unavailable`：未发布/非叶/披露拒绝/投影缺失/场景不适用/预算之外的任何拒绝。
 *
 * 三者都生成独立 `nextSession`，目录序号各加一次——模型拿到回执后还要继续下一次 next。
 */
export function readKnowledge(input) {
  assertClosedInput(input, READ_INPUT_KEYS);
  const { session, current, handle, viewContext } = input;

  // 1. 身份/版本/资源先于任何句柄查询（设计 §2.6 第 1 步）。
  assertSessionUsable(session, current);
  const ticket = assertViewContext(viewContext, session);
  assertViewSeqAdvanceable(session);

  // 2. 句柄**形状**（合法不代表有效）。
  //
  //    形状错误与"猜一个没发布过的字符串"是两回事：前者是调用方写错了参数类型，
  //    后者是一个**语义上诚实但无效**的请求。前者抛，后者走 unavailable。
  if (typeof handle !== 'string' || handle.length === 0 || handle.length > MAX_HANDLE_LENGTH) {
    failGateway('handle');
  }

  // 3. 只查**本会话的已发布映射**。
  //
  //    绝不拿输入字符串去全索引里找。猜一个 raw ID 在这里就是一个从未发布过的
  //    字符串，与"发布了但不是叶"归为同一类回执——两者都不回显猜测值。
  const record = session.handleMap.find((item) => item.handle === handle);
  const isPublishedEntry = record !== undefined && record.nodeKind === 'entry';

  // 4. 同一 canonical 不许重读（换别名也不行）。
  //
  //    判据是 canonical visited，不是句柄字符串：否则伪造一条指向同一 canonical
  //    的新句柄就能绕过去。
  if (isPublishedEntry && session.readAttempted.includes(record.canonicalId)) {
    throw new ContractError('rph_planning_no_progress', 'read');
  }

  // 5. 一次真实 ctxRead（**只**在解析到已发布叶时）。
  //
  //    这是**读取**，不是曝光：它返回的 `text`/`partialText` 只留在本函数内部，
  //    绝不进入 `modelResult`、`knowledgeView`、`admission` 或 `audit`。
  let readSummary = null;
  let blocked = false;

  if (isPublishedEntry) {
    const read = ctxRead({
      index: current.index,
      state: current.state,
      envelope: current.envelope,
      observerId: session.binding.actorId,
      ratingLimit: session.ratingLimit,
      permissions: [...session.permissions],
      id: record.canonicalId
    });

    // 只保留**判断所需**的字段，且**不保存 text / partialText**
    // （设计 §2.9：「read 摘要来自真实 ctxRead，但不保存其 text/partialText」）。
    readSummary = {
      id: read.id,
      allowed: read.allowed,
      precision: read.precision,
      reason: read.reason,
      projectionMissing: read.projectionMissing,
      decision: deepCopy(read.decision),
      trace: deepCopy(read.trace)
    };

    // 披露拒绝 / partial 缺正文投影：不可交付，且**绝不**回退全文。
    //
    // 注意 `resultCount` 在 projectionMissing 时仍是 1（口径是"获准读取到的条目数"），
    // 所以拿 resultCount 判"能不能交付"会在这里判错——G05 要钉的就是这一点。
    if (read.allowed !== true) blocked = true;
    else if (read.projectionMissing === true) blocked = true;
    // 发布精度与本次读取精度必须一致：不一致是**合同错误**，不择宽、不默认 full。
    else if (record.precision !== read.precision) failGateway('precision');
  } else {
    blocked = true;
  }

  // 6. 同一次装配（无论 Pull 能不能交付，都跑这一次）。
  //
  //    失败路径也装配：本次合法的场景 Push 仍要交给模型。
  const pullPick = blocked || !isPublishedEntry
    ? null
    : { candidateId: record.canonicalId, slot: PULL_SLOT, reason: PULL_REASON };

  const built = assemble({ session, current, viewContext: ticket, pullPick });

  // 7. 分类回执。
  const status = (blocked || !isPublishedEntry)
    ? 'unavailable'
    : classifyDelivered({ canonicalId: record.canonicalId, built });

  const kept = status === 'available'
    ? built.assembled.find((item) => item.candidateId === record.canonicalId)
    : undefined;

  // 装配精度与已发布精度的第三处对拍：read 与 accepted 说的一致，
  // 但 accepted 与发布的卡片还可能是两档——三处必须同档。
  if (kept !== undefined && kept.precision !== record.precision) failGateway('precision');

  const modelResult = kept === undefined
    ? { operation: 'read', status }
    : {
      operation: 'read',
      status,
      handle,
      // `sourceRef` 指向本次 knowledgeView 里的那块，只在该 viewId 下有意义；
      // 它**不是**句柄，不能拿来当下一次 read 的入参。
      sourceRef: kept.sourceRef,
      precision: kept.precision
    };

  // 8. 独立 nextSession：目录序号加一，身份/句柄/面板/expanded/status 一律不动。
  const nextSession = deepFreeze(nextSessionOf(session, {
    // 已解析到 entry 的尝试才记 canonical ID；未知句柄/非叶不把猜测字符串当 ID 记录。
    readAttempted: isPublishedEntry
      ? [...session.readAttempted, record.canonicalId]
      : session.readAttempted,
    // 私有历史索引：一次完整 admission 作为一个数组元素追加，不展平、不附正文。
    // 它是宿主的**历史**记录，不是第二套准入判定——真正的准入始终是本次 admission。
    admitted: [...session.admitted, deepCopy(built.admission)]
  }));

  return deepFreeze({
    nextSession,
    modelResult,
    knowledgeView: built.knowledgeView,
    admission: built.admission,
    audit: {
      operation: 'read',
      requestedHandle: handle,
      requestedId: isPublishedEntry ? record.canonicalId : null,
      read: readSummary,
      scene: sceneCountsOf(built.scene),
      proposalTrace: built.proposalTrace,
      rejected: built.rejected
    }
  });
}

/**
 * 分类：`available` / `not_included` / `unavailable`。
 *
 * 关键是**不能把所有拒绝都归成预算**：只有真实 `rejected.reason === 'budget'`
 * 且没有保留块时才是 `not_included`（"曾获准、本次可读，但装配后没留下"）。
 * 场景拒绝（`scene_unavailable` / `scene_not_current` / `scene_not_visible`）
 * 与 `projection_missing` 都是 `unavailable`——它们根本不是预算问题，
 * 把它们报成 `not_included` 会让模型以为"下次预算宽松点就能读到"，
 * 于是反复重试一件永远不可读的东西。
 */
function classifyDelivered({ canonicalId, built }) {
  if (built.assembled.some((item) => item.candidateId === canonicalId)) return 'available';

  const rejections = built.rejected.filter((item) => item.candidateId === canonicalId);
  if (rejections.length === 0) {
    // 既没保留、也没有任何拒绝记录：装配结果与本次请求对不上。
    // 这是技术合同错误，不能猜成 unavailable（那会把内部矛盾伪装成"模型选错了"）。
    failGateway('assembly');
  }
  if (rejections.some((item) => item.reason !== 'budget')) return 'unavailable';
  return 'not_included';
}

// =============================================================================
// K-08：sealed 会话的最终知识选择解析
// =============================================================================

/**
 * `resolvePicks` 顶层参数**封闭**集合。
 *
 * 刻意**没有** `catalogViewId` / `viewContext` / `intent` / `goal` / `remaining` /
 * `action` / `scenePicks` / `authorized`：这些要么属于协议外层（K-09/K-11，
 * 由它们的调用边界对拍 invocation 与 view），要么干脆不该由模型提供。
 * 本函数**没有**这个参数，所以它无法、也不声称验证过模型回填的 view。
 */
const RESOLVE_INPUT_KEYS = Object.freeze(['session', 'current', 'picks']);

/** 每一项 pick 的**封闭**自有数据键。 */
const RESOLVE_PICK_KEYS = Object.freeze(['handle', 'slot', 'reason']);

/**
 * 最终选择允许的槽位。
 *
 * **在本文件里重复一份**而不是 import `PLANNING_SLOTS`：本卡明确要求
 * `tests/rph-knowledge-gateway.test.mjs` 的 G30 import 白名单**保持不变**，
 * 所以不能新增一条 import。两个值必须同步，冲突会在真实 proposal 那里立刻炸
 * （proposal 自己的 `PROPOSABLE_SLOTS` 是同一个集合），不会静默放行。
 */
const RESOLVE_SLOTS = Object.freeze(['L2', 'L3', 'L4', 'L5']);

/** `reason` 的长度上限（与 O-06 的 `maxReasonChars` 同一口径）。 */
const MAX_SELECTION_REASON_LENGTH = 200;

/**
 * 最终选择的**结构**上限：8 个 canonical ID（设计 §7.2 的 `maxFinalSelections`）。
 *
 * 它是**协议固定上界**，不是另一份可变 Controller 配额：本函数不读
 * `planningLimits` 里的任何别名字段来放宽它，也不因为"配额还剩"就多收一个。
 * `planningLimits` 仍完整参与 freshness——所以"把限额配置改了"一定是 stale。
 */
const MAX_FINAL_SELECTIONS = 8;

/** 交 proposal 的 Pull 理由**固定**：模型写的 reason 绝不外流。 */
const RESOLVED_REASON = 'planner_selected';

/** `selectionAudit` 的 schema 版本。 */
const SELECTION_AUDIT_VERSION = 'knowledge-selection-audit-1';

/** 规范摘要形状（与 K-05 的 `metadataDigest` 同一口径）。 */
const DIGEST_PATTERN = /^sha256:[a-f0-9]{64}$/;

function failSelection(detail) {
  throw new ContractError('rph_planning_invalid', detail);
}

function failFinalSelections() {
  throw new ContractError('rph_planning_limit', 'final_selections');
}

/**
 * 只读**自有数据属性**，绝不执行 getter。
 *
 * 返回 `undefined` 表示"不是可用的数据属性"（缺失 / 访问器 / 继承）。调用方必须
 * 自己区分"缺键"与"值不合法"——两者都是拒绝，但诊断信息不同。
 *
 * 用描述符读而不是 `obj[key]`：后者会执行 getter，而一个"读时才决定返回什么"的
 * 属性可以让形状校验与后续消费看到两份不同的数据。本函数不做沙箱，只保证
 * **验证过程本身**不触发调用者代码。
 */
function dataPropertyOf(object, key) {
  const descriptor = Object.getOwnPropertyDescriptor(object, key);
  if (descriptor === undefined) return undefined;
  if (!Object.hasOwn(descriptor, 'value')) return undefined; // accessor
  return descriptor.value;
}

/**
 * 稠密数组：`[]` 合法；空洞、稀疏、附加自有属性、symbol 一律拒。
 *
 * `Array.isArray` 对 `[].length = 3` 造出的稀疏数组也返回真，所以必须逐索引查
 * `hasOwn`。附加自有属性（`picks.foo = 1`）在多份实现里常被静默忽略——那正是
 * "模型说了什么、程序没听见"的来源。
 */
function assertDenseArray(value, fail) {
  if (!Array.isArray(value)) fail();
  if (Object.getOwnPropertySymbols(value).length > 0) fail();
  // 自有属性名恰好是 `length` + 每个索引，一个不多一个不少。
  if (Object.getOwnPropertyNames(value).length !== value.length + 1) fail();
  for (let index = 0; index < value.length; index += 1) {
    if (!Object.hasOwn(value, index)) fail();
    const descriptor = Object.getOwnPropertyDescriptor(value, index);
    if (descriptor === undefined || !Object.hasOwn(descriptor, 'value')
      || descriptor.enumerable !== true) {
      fail();
    }
  }
}

/**
 * 读一项 pick 的三个数据键：**恰好三个自有可枚举数据属性**，普通对象或 null 原型。
 *
 * 拒绝：数组、类实例、带 symbol、带第四个自有键（含非枚举）、访问器、继承补字段。
 * 返回值是**新对象**，不与输入共享引用。
 */
function readPickOf(raw) {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) failSelection('output');
  const prototype = Object.getPrototypeOf(raw);
  if (prototype !== Object.prototype && prototype !== null) failSelection('output');
  if (Object.getOwnPropertySymbols(raw).length > 0) failSelection('output');

  const names = Object.getOwnPropertyNames(raw);
  if (names.length !== RESOLVE_PICK_KEYS.length) failSelection('output');
  for (const key of RESOLVE_PICK_KEYS) {
    if (!names.includes(key)) failSelection('output');
  }

  const pick = {};
  for (const key of RESOLVE_PICK_KEYS) {
    const descriptor = Object.getOwnPropertyDescriptor(raw, key);
    if (descriptor === undefined || !Object.hasOwn(descriptor, 'value')
      || descriptor.enumerable !== true) {
      failSelection('output');
    }
    pick[key] = descriptor.value;
  }
  return pick;
}

/** 长度 1..max 的字符串：**不** trim、**不**大小写折叠、**不**接受 boxed String。 */
function isBoundedPlainString(value, max) {
  return typeof value === 'string' && value.length >= 1 && value.length <= max;
}

/**
 * 会话的**消费形状**校验（K-08 专用）。
 *
 * 与 read/expand 的 `open`-only 检查分开：本函数只接受 `sealed`，直接复用
 * `assertSessionUsable` 会把一份合法的 sealed 会话拒掉；而把 `assertSessionUsable`
 * 改成"open 或 sealed"又会让 read/expand 在 sealed 上继续读正文——那是两种都错的解法。
 *
 * 这里**只**校验交接形状，不重新实现 K-04 的披露/光照/元数据选择，也不重编译
 * 另一份导航来扩大已发布集合。canonical 的合法来源由真实 K-05/K-06 保证。
 */
function assertSelectionSessionShape(session) {
  if (!isPlainObject(session)) failGateway('session');
  if (session.schemaVersion !== 'knowledge-session-1') failGateway('session');
  if (!isNonEmptyString(session.namespace)) failGateway('session');
  if (!isPositiveSafeInteger(session.sessionSeq)) failGateway('session');
  if (!isPositiveSafeInteger(session.currentViewSeq)) failGateway('session');
  if (!Array.isArray(session.handleMap)) failGateway('session');
  for (const key of ['phase', 'receiverRole', 'roleBindingId']) {
    if (!isNonEmptyString(dataPropertyOf(session, key))) failGateway('session');
  }
  for (const key of ['binding', 'resourceStamp']) {
    if (!isPlainObject(dataPropertyOf(session, key))) failGateway('session');
  }
}

/**
 * `handleMap` 的**记录形状**校验，并建立 `handle → 记录` 的本地 Map。
 *
 * 三条纪律：
 *
 * 1. **同一 handle 出现两条记录是技术错误**，不是"取首条"。用 `Map.set` 覆盖会让
 *    后一条静默生效，`Array.find` 取首条会让前一条静默生效——两者都在掩盖损坏。
 * 2. **`publishedInView` ≤ `currentViewSeq`**：一条"发在未来视图里"的记录说明会话
 *    状态自相矛盾，不是一条合法映射。
 * 3. **同一 canonical 的别名记录必须证据一致**：`precision` 与 `metadataDigest`
 *    对不上就是映射损坏。这不是在判断披露，只是要求同一份证据别自相矛盾。
 *
 * 缺字段归 `mapping` 而不是 `session`：`session` 的容器形状已经在上一道查过，
 * 到这里说明"容器在、某条记录坏了"——两者是不同层次的缺损。
 */
function indexSelectionMap(session) {
  const byHandle = new Map();
  const byCanonical = new Map();

  for (const entry of session.handleMap) {
    if (!isPlainObject(entry)) failGateway('mapping');

    const handle = dataPropertyOf(entry, 'handle');
    if (!isBoundedPlainString(handle, MAX_HANDLE_LENGTH)) failGateway('mapping');
    if (byHandle.has(handle)) failGateway('mapping');

    const nodeKind = dataPropertyOf(entry, 'nodeKind');
    if (nodeKind !== 'shelf' && nodeKind !== 'entry') failGateway('mapping');

    const canonicalId = dataPropertyOf(entry, 'canonicalId');
    if (!isNonEmptyString(canonicalId)) failGateway('mapping');

    const metadataDigest = dataPropertyOf(entry, 'metadataDigest');
    if (typeof metadataDigest !== 'string' || !DIGEST_PATTERN.test(metadataDigest)) {
      failGateway('mapping');
    }

    const publishedInView = dataPropertyOf(entry, 'publishedInView');
    if (!isPositiveSafeInteger(publishedInView) || publishedInView > session.currentViewSeq) {
      failGateway('mapping');
    }

    let precision;
    if (nodeKind === 'entry') {
      precision = dataPropertyOf(entry, 'precision');
      if (precision !== 'full' && precision !== 'partial') failGateway('mapping');
    } else if (Object.hasOwn(entry, 'precision')) {
      // 货架记录不该带 precision：那是叶的"这份卡片是哪一档投影"的私有证据。
      failGateway('mapping');
    }

    const record = {
      handle, nodeKind, canonicalId, metadataDigest, publishedInView,
      ...(precision === undefined ? {} : { precision })
    };
    byHandle.set(handle, record);

    // 别名证据一致性：只对叶记录比较（货架没有 precision）。
    if (nodeKind === 'entry') {
      const previous = byCanonical.get(canonicalId);
      if (previous === undefined) {
        byCanonical.set(canonicalId, record);
      } else if (previous.precision !== record.precision
        || previous.metadataDigest !== record.metadataDigest) {
        failGateway('mapping');
      }
    }
  }

  return byHandle;
}

/**
 * 解析 `ready` 里的最终选择：把模型给的**已发布叶句柄**翻译成内部 `candidateId`。
 *
 * ```text
 * resolvePicks({session, current, picks}) -> {picks, selectionAudit}
 * ```
 *
 * ## 它只在 `sealed` 上工作
 *
 * `open` 表示 ready 还没被宿主接受（模型还能继续 read/expand）；`closed` 表示这一回合
 * 已经结束（最终证明记录已建立）。两者都拒绝，且**不自动 seal**、**不重新开启**。
 *
 * `sealed` 仍然要过 `assertKnowledgeFresh`——它不是"过期"，但也**不是**"免检"。
 * 这一步**必须**排在**任何句柄存在性查询之前**：否则一份过期快照就能用来探测
 * "某个句柄在这个会话里存不存在"。空 picks 也要过，不早返回。
 *
 * ## 七个步骤的顺序是合同
 *
 * 1. 顶层 + 会话容器 + **全部** picks 的 JSON 形状（不查句柄）
 * 2. 生命周期（必须 sealed）
 * 3. freshness（原样传播 K-05 错误）
 * 4. `handleMap` 记录形状 → 本地 Map（重复 handle 是技术错误）
 * 5. 全部选择解析（每一项都必须是已发布 `entry`）
 * 6. canonical 去重（首项保留）× 上限 8（超限拒绝，不截断）
 * 7. 构造两份独立的返回材料
 *
 * 第 1 步在第 3 步之前，意味着一个"形状坏掉的 pick"会先报 `rph_planning_invalid/output`，
 * 而不是先报 stale——这**不泄露任何会话信息**（形状错误与句柄是否发布无关）。
 * 反之第 5 步必须在第 3 步之后：`rph_planning_invalid/selection` 的**存在本身**就是
 * 一条关于会话内容的断言，绝不能让过期快照拿到它。
 *
 * ## 为什么是整批拒绝
 *
 * `read` / `expand` 猜错句柄可以回 `unavailable`（模型还能换个句柄再试）。
 * **`ready` 是最终交付选择，没有下一次免费纠正**——所以这里不剔除坏项、不返回
 * 部分结果、不把 `unavailable` 当成功、不自动重读、不回退旧 picks。
 *
 * ## 它**不**做什么
 *
 * 不读正文、不装配、不生成动作、不解释目标、不授权、不 dispatch、不写状态、
 * 不 seal/close 会话、不推进视图、不消费 Controller 配额、不处理模型请求、
 * 不建 session、不做一次性令牌。
 *
 * 解析成功只表示"这是可识别的最终候选"，**不**表示预算会纳入、披露会放行、
 * 动作会被裁决。最终装配必须重新跑一遍 proposeContextPlan。
 *
 * ## 重放
 *
 * 纯函数，同输入同输出。运行时"同一 ready 至多消费一次"由 Controller/K-11 的
 * 令牌保证；本函数**无法**也不声称证明它。塞一个全局 `consumed` 计数器冒充防重放
 * 是错的：那会让确定性重放变成不确定，而真正的重复消费仍然可能发生在它被调用之前。
 */
export function resolvePicks(input) {
  // --- 1. 顶层形状 ------------------------------------------------------------
  if (!isPlainObject(input)) failGateway('input');
  for (const key of Object.keys(input)) {
    if (!RESOLVE_INPUT_KEYS.includes(key)) failGateway('input');
  }
  for (const key of RESOLVE_INPUT_KEYS) {
    if (!Object.hasOwn(input, key)) failGateway('input');
  }

  const { session, current, picks } = input;

  // --- 1a. 会话容器形状（不判状态）--------------------------------------------
  assertSelectionSessionShape(session);

  // --- 1b. **全部** picks 的 JSON 形状，逐项验完才继续 -------------------------
  //
  // 这一步**不查句柄**、**不去重**、**不判上限**。顺序反了会制造一个坑：
  // 一条"重复的但形状坏掉的" pick 会被静默跳过，模型以为它说了什么、程序什么都没说。
  assertDenseArray(picks, () => failSelection('output'));
  const shaped = picks.map((raw) => {
    const pick = readPickOf(raw);
    if (!isBoundedPlainString(pick.handle, MAX_HANDLE_LENGTH)) failSelection('output');
    if (!RESOLVE_SLOTS.includes(pick.slot)) failSelection('output');
    if (!isBoundedPlainString(pick.reason, MAX_SELECTION_REASON_LENGTH)) failSelection('output');
    return { handle: pick.handle, slot: pick.slot, reason: pick.reason };
  });

  // --- 2. 生命周期：只有 sealed -----------------------------------------------
  //
  // `open`：ready 还没被宿主接受，模型还能继续 read/expand——提前解析等于跳过反馈闭包。
  // `closed`：已进入最终证明记录，不再接受新解析。
  // 两者都报 `session_status`，**不**把 sealed 本身说成 stale。
  if (session.status !== 'sealed') failGateway('session_status');

  // --- 3. freshness（**先**于任何句柄存在性查询）-----------------------------
  //
  // 空 picks 也执行：一份过期快照连"什么都不选"都不该被接受。
  // K-05 的错误**原样传播**：不换码、不补默认 current、不自动重试。
  assertKnowledgeFresh({ session, current });

  // --- 4. handleMap 记录形状 → 本地 Map --------------------------------------
  const byHandle = indexSelectionMap(session);

  // --- 5. 全部选择解析（任一项非法即整批失败，不返回剩余合法项）---------------
  //
  // 只查**本会话已发布映射**。绝不拿输入字符串去 `current.index` 里找 canonical ID——
  // 那正是这个函数要挡住的那条旁门。未发布 / raw ID / 别的会话句柄 / 货架子叶
  // 全部归 `selection`，且**错误里不拼输入值**、不区分"是否猜中了一个隐藏项"。
  const resolved = [];
  for (let inputIndex = 0; inputIndex < shaped.length; inputIndex += 1) {
    const pick = shaped[inputIndex];
    const record = byHandle.get(pick.handle);
    if (record === undefined || record.nodeKind !== 'entry') {
      failSelection('selection');
    }
    resolved.push({
      inputIndex,
      handle: record.handle,
      canonicalId: record.canonicalId,
      slot: pick.slot,
      modelReason: pick.reason,
      precision: record.precision,
      publishedInView: record.publishedInView
    });
  }

  // --- 6. canonical 去重（首项保留），再判上限 --------------------------------
  //
  // 去重的口径是 canonicalId，不是 handle 字符串：两句柄指向同一 canonical 时
  // 只保留先出现的那一项。**先验证全批映射，再判上限**——不能因为"已经 8 个满了"
  // 就跳过后面的坏项。
  //
  // 首项的 slot 决定最终槽位；后续重复项不覆盖、不合并（合并会让槽位取决于模型写法）。
  const selectedIndexByCanonical = new Map();
  const auditEntries = [];
  const finalEntries = [];

  for (const item of resolved) {
    const existing = selectedIndexByCanonical.get(item.canonicalId);
    if (existing !== undefined) {
      auditEntries.push({
        inputIndex: item.inputIndex,
        handle: item.handle,
        canonicalId: item.canonicalId,
        slot: item.slot,
        modelReason: item.modelReason,
        precision: item.precision,
        publishedInView: item.publishedInView,
        disposition: 'duplicate',
        selectedIndex: existing
      });
      continue;
    }
    const selectedIndex = finalEntries.length;
    selectedIndexByCanonical.set(item.canonicalId, selectedIndex);
    finalEntries.push(item);
    auditEntries.push({
      inputIndex: item.inputIndex,
      handle: item.handle,
      canonicalId: item.canonicalId,
      slot: item.slot,
      modelReason: item.modelReason,
      precision: item.precision,
      publishedInView: item.publishedInView,
      disposition: 'selected',
      selectedIndex
    });
  }

  // 超限拒绝，**不截断**：截断会让模型以为第 9 个也被采纳了。
  if (finalEntries.length > MAX_FINAL_SELECTIONS) failFinalSelections();

  // --- 7. 两份独立材料 --------------------------------------------------------
  //
  // 显式构造白名单对象：不 spread session、不 spread 原 pick、不 spread index 条目。
  // `reason` 一律固定 —— 模型的原话只留在 `modelReason`，绝不进 proposal。
  const internalPicks = finalEntries.map((item) => ({
    candidateId: item.canonicalId,
    slot: item.slot,
    reason: RESOLVED_REASON
  }));

  const selectionAudit = {
    schemaVersion: SELECTION_AUDIT_VERSION,
    namespace: session.namespace,
    sessionSeq: session.sessionSeq,
    currentViewSeq: session.currentViewSeq,
    phase: session.phase,
    receiverRole: session.receiverRole,
    roleBindingId: session.roleBindingId,
    // 独立深副本：只提供本次解析的私有作用域证据。
    // 它**不是** planHash、bundleDigest 或执行凭证。
    binding: deepCopy(session.binding),
    resourceStamp: deepCopy(session.resourceStamp),
    entries: auditEntries
  };

  // 冻结的是**返回对象自己的**副本，不冻结调用者的 session/current/picks。
  return deepFreeze({ picks: internalPicks, selectionAudit });
}

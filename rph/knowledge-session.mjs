import { ContractError } from '../src/validate.mjs';
import { assertContextEnvelope, createContextIndex } from '../src/context-tools.mjs';
import {
  compileKnowledgeCatalog, knowledgeResourceDigest, projectCatalog
} from '../src/context-catalog.mjs';

/**
 * K-05 + K-06：**私有句柄会话、生命周期、freshness 与货架展开**。
 *
 * K-04 把一个编译快照投影成「这一页能看见的三字段卡片 + 一堆只有宿主能看的私有决定」。
 * 但那份东西**没有名字**：模型没法说"给我展开第 1 张"，宿主也没法说"你上次看到的是不是
 * 同一份资源"。本模块补上中间那一层——把私有投影变成**会话内可引用的句柄**，并给出一份
 * 可在每个检查点重算的 freshness 契约。
 *
 * ## 四样东西，一条边界
 *
 * ```text
 * createKnowledgeSession({namespace,sessionSeq,current,rootProjection}) -> {session,catalogView,audit}
 * assertKnowledgeFresh({session,current})                               -> undefined | 抛 typed stale
 * sealKnowledgeSession / closeKnowledgeSession({session})               -> nextSession
 * expandCatalog({session,current,handle})                               -> {nextSession,catalogView,modelResult,audit}
 * ```
 *
 * 边界是刚性的：**句柄只在宿主里**。`catalogView` 是唯一可以给模型看的东西（handle + 三字段卡），
 * `session` 与 `audit` 是宿主私产，`privateDecisions` 里的 canonical ID、精度、资源戳、
 * 披露证据**一个字节都不进** `catalogView`。
 *
 * ## 三件最容易做错的事，这里是这么处理的
 *
 * 1. **句柄不能从秘密里派生。** `k.<namespace>.<sessionSeq>.h.<ordinal>` 里只有两段公开的
 *    可信配置（namespace 由启动层给、sessionSeq 由 Controller 给）和一段**安全发布顺序**的序号。
 *    没有任何一段来自 index/navigation/正文摘要——否则"知道摘要就能推出句柄"，
 *    而句柄是可被引用的能力。资源摘要只做**比较**，绝不参与命名。
 * 2. **`sealed` 不是过期。** 生命周期（open/sealed/closed）与 freshness 是正交的两件事：
 *    `sealed` 只是禁止模型继续读/展开，它的绑定照样要能被 `assertKnowledgeFresh` 验通过，
 *    否则宿主连"对同一份 ready 做一次最终解析"都做不了。把这两个概念混起来，
 *    要么误杀合法收尾，要么放过过期会话。
 * 3. **"已用次数"不是配置。** freshness 比较的是**授权配置**（rating / permissions 集合 /
 *    planningLimits / template / phaseBudget）与**内容**（index / navigation），
 *    不是 `expanded`/`readAttempted`/`admitted` 这些计数器。计数器涨了说明你在用这个会话，
 *    不说明会话过期了。
 *
 * ## 它**不**做什么
 *
 * 不生成正文、不调 ctxRead/proposal/模型、不判披露（K-04 判过了）、不分配 sessionSeq、
 * 不保证跨进程 namespace 唯一（那是可信启动层的合同）、不假装能发现调用方在 `await`
 * 之后仍拿旧 `current` 副本——纯函数只能检查**你交给它的那一份**。
 */

/** 会话形状版本。K-06/K-07 按这个版本读，不做隐式升级。 */
export const KNOWLEDGE_SESSION_VERSION = 'knowledge-session-1';

/** 目录视图版本（给模型看的那份）。 */
const CATALOG_VIEW_VERSION = 'knowledge-catalog-1';

/** 私有审计版本（宿主私产，不进模型请求）。 */
const AUDIT_VERSION = 'knowledge-session-audit-1';

/** 生命周期三态。顺序即语义顺序：open → sealed → closed，**不可回退**。 */
const SESSION_STATUSES = Object.freeze(['open', 'sealed', 'closed']);

/** K-04 的 `privateDecisions.entries[].status` 枚举（本模块只做形状校验与搬运）。 */
const ENTRY_STATUSES = Object.freeze([
  'eligible', 'disclosure_denied', 'partial_metadata_missing',
  'partial_text_missing', 'scene_unavailable', 'scene_dark'
]);

/** K-04 `safeNodes` 允许的 kind。`shelf` 是货架，其余是叶的七种条目类型。 */
const SAFE_NODE_KINDS = Object.freeze([
  'shelf', 'lore', 'place', 'npc', 'rule', 'memory', 'state', 'event'
]);

/** 与 K-01/K-04 一致的文案长度上界（UTF-16 code units）。 */
const LABEL_MAX = 48;
const ABOUT_MAX = 160;

/** `createKnowledgeSession` 的顶层参数**封闭**集合；顺序即输出顺序。 */
const CREATE_INPUT_KEYS = Object.freeze([
  'namespace', 'sessionSeq', 'current', 'rootProjection'
]);

/** `current` 的冻结形状（设计 §6.4 / L395-401）。不为 read/expand/ready 各造一份。 */
const CURRENT_KEYS = Object.freeze([
  'state', 'envelope', 'index', 'navigation',
  'ratingLimit', 'permissions',
  'template', 'phaseBudget',
  'phase', 'receiverRole', 'roleBindingId',
  'planningLimits'
]);

/**
 * 目录视图里三个计数上限在 `planningLimits` 里的键名。
 *
 * **这是 K-05 对外部的唯一硬假设**：K-05 不知道 K-10 最终把 planningLimits 规范化成什么样，
 * 但目录视图必须发布 `{remainingExpand, remainingRead, maxHandlesPerOperation}`（设计 §4.1），
 * 所以这三个上限必须有确定来源。做法是**要求显式存在**、不许隐藏默认值，
 * 缺哪一个就在 detail 里点名（`planningLimits:maxExpand`），让配置错误一眼可诊断——
 * 而不是悄悄给个 2/1/1 让测试变绿、到了真实回合才发现读不出第三个货架。
 */
const LIMIT_KEYS = Object.freeze(['maxExpand', 'maxRead', 'maxHandlesPerOperation']);

/** sessionSeq 上界：再大就没有"下一个序号"可分配了，接受它等于默许回绕。 */
const MAX_SESSION_SEQ = Number.MAX_SAFE_INTEGER;

/** `expandCatalog` 的顶层参数**封闭**集合。 */
const EXPAND_INPUT_KEYS = Object.freeze(['session', 'current', 'handle']);

/** 句柄形状上界（与 K-02 的引用字符串同一度量：UTF-16 code units）。 */
const MAX_HANDLE_LENGTH = 128;

/**
 * 目录**结构**上界（不是 Controller 的回合额度）。
 *
 * 设计 L197：同一会话的累积目录上限是 `16 + 24 + 24 = 64` 张已发布卡片。
 * 这是"树最多两层、每层最多一页"的直接推论，属于静态结构约束；
 * 而"本回合还剩几次 expand/read"是 Controller 的运行次数，两者量级与归属都不同。
 * K-06 **不递减** Controller 的任何计数器，只在这一条上做结构保护。
 */
const CATALOG_STRUCTURE = Object.freeze({ maxPublishedCards: 64 });

function failSession(detail) {
  throw new ContractError('rph_knowledge_session_invalid', detail);
}

function failStale(dimension) {
  throw new ContractError('rph_planning_stale', dimension);
}

/** 结构容量超限：与 K-04 的每容器超限同一 code/detail（设计 §5.3 的分流表）。 */
function failCapacity() {
  throw new ContractError('rph_planning_limit', 'catalog_capacity');
}

/** 重复展开 / 无进展终止。 */
function failNoProgress(detail) {
  throw new ContractError('rph_planning_no_progress', detail);
}

/** 规范 sha256 形状（K-01 的四段戳都是这个格式）。 */
function isDigest(value) {
  return typeof value === 'string' && /^sha256:[a-f0-9]{64}$/.test(value);
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.length > 0;
}

function isPositiveSafeInteger(value) {
  return Number.isSafeInteger(value) && value > 0;
}

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/**
 * 深拷贝纯数据，**保留 null 原型**。
 *
 * 只在 `assertCanonicalizable` 通过之后调用：那时我们能确定整棵子树都是
 * 普通对象／数组／原始值，没有循环引用、没有 symbol、没有非枚举键、没有类实例，
 * 所以这里不需要再验形状，也不需要自己处理环。
 *
 * 原型用 `Object.create(Object.getPrototypeOf(value))` 而不是一律 `{}`：
 * null 原型的字典必须还是 null 原型。摘要入口对两者算同一条 canonical JSON
 * （`isPlainObject` 同时接受 `Object.prototype` 与 `null`），所以这不会改变任何摘要，
 * 但能让"拷回来的东西"和"交出去的东西"是同一种值。
 */
function deepCopy(value) {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((item) => deepCopy(item));
  const copy = Object.create(Object.getPrototypeOf(value));
  for (const key of Object.keys(value)) copy[key] = deepCopy(value[key]);
  return copy;
}

/**
 * 深冻结纯数据，**含 null 原型对象**。
 *
 * `Object.getPrototypeOf(Object.create(null))` 是 `null` 而不是 `Object.prototype`，
 * 所以只判 `!== Object.prototype` 会把这类字典整片跳过——K-01 的 P1-3 就是这么丢过一遍冻结。
 *
 * ## 前置条件：`value` 必须是**本模块自己造的**对象
 *
 * 本函数会就地冻结传入的整棵子树。对调用者交进来的数据直接调用它，等于**改写调用者的
 * 对象**：那之后调用方改自己的配置会抛 TypeError。这不是"纯函数不修改输入"。
 *
 * 所以凡是来自 `current` 的配置，一律 **`deepFreeze(deepCopy(raw))`**——
 * 先拷贝再冻结拷贝。K-05 原本的 `deepFreeze({ ...raw })` 只拷了顶层，
 * 嵌套对象仍是调用者的引用，于是递归冻结一路冻进了调用方的数据里。
 */
function deepFreeze(value) {
  if (value === null || typeof value !== 'object') return value;
  if (Object.isFrozen(value)) return value;
  Object.freeze(value);
  for (const key of Object.keys(value)) deepFreeze(value[key]);
  return value;
}

/** 顶层封闭校验：未知键与缺键都拒，不给 `undefined` 兜底。 */
function assertClosedInput(input, allowed, detail) {
  if (!isPlainObject(input)) failSession(detail);
  for (const key of Object.keys(input)) {
    if (!allowed.includes(key)) failSession(detail);
  }
  for (const key of allowed) {
    if (!Object.hasOwn(input, key)) failSession(detail);
  }
}

/**
 * 句柄格式：`k.<namespace>.<sessionSeq>.h.<ordinal>`。
 *
 * 三段全部来自**公开可信配置 + 安全发布顺序**，没有一段是内容摘要。
 * 句柄是**引用**，不是安全令牌：知道格式也只能访问本会话实际发布过的记录。
 */
function handleOf(namespace, sessionSeq, ordinal) {
  return `k.${namespace}.${sessionSeq}.h.${ordinal}`;
}

/** 目录视图号格式：`k.<namespace>.<sessionSeq>.v.<viewSeq>`。 */
function catalogViewIdOf(namespace, sessionSeq, viewSeq) {
  return `k.${namespace}.${sessionSeq}.v.${viewSeq}`;
}

/**
 * 生成给模型看的目录视图。
 *
 * **唯一来源是 `session.panels`**（已发布的权威公开副本），不再从 `handleMap` 或重新投影
 * 拼一遍——那样"同一张卡"就有两个可能漂移的来源。`limits` 每次从当前会话的
 * `planningLimits` 读，所以 expand 之后模型看到的是同一份配置，不会残留旧页的数字。
 */
function buildCatalogView(session) {
  return deepFreeze({
    schemaVersion: CATALOG_VIEW_VERSION,
    catalogViewId: catalogViewIdOf(session.namespace, session.sessionSeq, session.currentViewSeq),
    panels: session.panels.map((panel) => ({
      parent: panel.parent,
      cards: panel.cards.map((card) => ({ ...card }))
    })),
    limits: {
      remainingExpand: session.planningLimits.maxExpand,
      remainingRead: session.planningLimits.maxRead,
      maxHandlesPerOperation: session.planningLimits.maxHandlesPerOperation
    }
  });
}

/**
 * 权限按**集合**规范化：去重 + UTF-16 码元排序。
 *
 * 这既是"顺序变化不算扩权"的实现，也是 `policyDigest` 能对顺序不敏感的前提。
 * 排序用 `<` 而不是 `localeCompare`——后者会引入机器 locale 差异，
 * 会让同一份配置在两台机器上算出两个摘要（K-04 的排序踩过同一个坑）。
 */
function normalizePermissions(raw) {
  if (!Array.isArray(raw)) failSession('permissions');
  const unique = new Set();
  for (const entry of raw) {
    if (!isNonEmptyString(entry)) failSession('permissions');
    unique.add(entry);
  }
  return [...unique].sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
}

/** 把 `{template, phaseBudget}` 这类受信配置先验成"可规范化 JSON"，再交给唯一摘要入口。 */
function assertCanonicalizable(value, detail) {
  try {
    knowledgeResourceDigest(value);
  } catch {
    // 摘要入口对非 JSON（函数、Symbol、循环引用、BigInt…）会拒。这里换成点名到字段的错误，
    // 免得调用方看到一条 `authoring_content_invalid` 却不知道是 template 还是 budget 坏了。
    failSession(detail);
  }
}

/** template 至少满足现有 host 的 `{id, hash}` 合同（`rph/host.mjs:274-276` 同一口径）。 */
function normalizeTemplate(raw) {
  if (!isPlainObject(raw)) failSession('template');
  if (!isNonEmptyString(raw.id)) failSession('template');
  if (typeof raw.hash !== 'string') failSession('template');
  assertCanonicalizable(raw, 'template');
  // **先深拷贝，再冻结拷贝**：拷的是调用者的 template，冻结的必须是我们的副本。
  return deepFreeze(deepCopy(raw));
}

/** phaseBudget 采用既有 proposal budget 形状（`rph/host.mjs:278-285` 同一口径）。 */
function normalizePhaseBudget(raw) {
  if (!isPlainObject(raw)) failSession('phaseBudget');
  if (!isPositiveSafeInteger(raw.maxPromptTokens)) failSession('phaseBudget');
  if (raw.maxBlocks !== undefined && raw.maxBlocks !== null
    && !isPositiveSafeInteger(raw.maxBlocks)) {
    failSession('phaseBudget');
  }
  if (raw.overflow !== undefined && raw.overflow !== 'drop_lowest' && raw.overflow !== 'fail') {
    failSession('phaseBudget');
  }
  // 校验口径**一字未改**（仍传 `{ ...raw }`）。
  //
  // 见 `normalizePlanningLimits` 的说明：展开会丢掉顶层非枚举自有属性，所以
  // `{ ...raw }` 与 `raw` 的接受面不同。本卡只修冻结，不顺手收紧接受面。
  assertCanonicalizable({ ...raw }, 'phaseBudget');
  return deepFreeze(deepCopy(raw));
}

/**
 * planningLimits：本会话的目录容量／展开读取模型次数／最终选择数／请求与输出字符限额。
 *
 * 它由 K-10 规范化，K-05 **不**重写它的 schema，只要求它是个对象、且至少带目录视图需要的
 * 三个上限。其余键原样进 `policyDigest`——于是"限额配置变了"一定 stale，
 * 不会因为 K-05 不认识某个新键而漏判。
 */
function normalizePlanningLimits(raw) {
  if (!isPlainObject(raw)) failSession('planningLimits');
  for (const key of LIMIT_KEYS) {
    if (!isPositiveSafeInteger(raw[key])) failSession(`planningLimits:${key}`);
  }
  // 校验口径**一字未改**（仍传 `{ ...raw }`）。
  //
  // 展开运算符会**丢掉顶层非枚举自有属性**（symbol 反而会被复制，这点我一开始猜错了），
  // 所以 `{ ...raw }` 与 `raw` 的接受面确实不同。改成 `raw` 会让原本"能过"的配置
  // 变成报错——那是收紧接受面，不是本卡的事。
  assertCanonicalizable({ ...raw }, 'planningLimits');
  return deepFreeze(deepCopy(raw));
}

/**
 * 从 `current` 采集绑定与资源/策略/装配快照。
 *
 * **身份字段只用既有合同**：`assertContextEnvelope(state, envelope)` 是 `ctxSearch`/`ctxState`
 * 等工具共用的那一个入口，`runId`/`stateVersion`/`epoch`/`turn` 的缺省与规范化口径全在里面。
 * 这里不复制一份"差不多"的规则——两份规则迟早会分叉，然后"同一个回合"在两个模块里算出两个身份。
 * `branchId` 不在 envelope 里，按既有 `state.run.branchId` 读，缺省 `main`（与
 * `context-tools.mjs` 的 `currentIdentityOf` 同一口径）。
 */
function snapshotOf(current) {
  const normalizedEnvelope = assertContextEnvelope(current.state, current.envelope);

  const run = current.state.run;
  const branchId = run.branchId === undefined ? 'main' : run.branchId;
  if (!isNonEmptyString(branchId)) failSession('current');

  const binding = {
    surface: normalizedEnvelope.surface,
    runId: normalizedEnvelope.runId,
    turn: normalizedEnvelope.turn,
    actorId: normalizedEnvelope.actorId,
    stateVersion: normalizedEnvelope.stateVersion,
    epoch: normalizedEnvelope.epoch,
    worldId: normalizedEnvelope.worldId
  };
  // `profileId` 是 envelope 的可选键：有就进绑定、就参与 freshness；没有就不出现在快照里，
  // 免得"缺省"和"显式空"在比较时被抹成同一件事。
  if (normalizedEnvelope.profileId !== undefined) binding.profileId = normalizedEnvelope.profileId;
  binding.branchId = branchId;

  // 资源戳：复用 K-01 的规范化入口与唯一摘要入口，绝不另写一份 hash。
  const normalizedIndex = createContextIndex(current.index);
  const indexDigest = knowledgeResourceDigest(normalizedIndex);
  const navigationDigest = knowledgeResourceDigest(current.navigation);

  const permissions = normalizePermissions(current.permissions);
  const planningLimits = normalizePlanningLimits(current.planningLimits);
  const template = normalizeTemplate(current.template);
  const phaseBudget = normalizePhaseBudget(current.phaseBudget);

  return { normalizedEnvelope, binding, indexDigest, navigationDigest, permissions, planningLimits, template, phaseBudget };
}

/** 策略摘要：分级 + **集合化**的 permissions + 完整 planningLimits。 */
function policyDigestOf({ ratingLimit, permissions, planningLimits }) {
  return knowledgeResourceDigest({ ratingLimit, permissions, planningLimits });
}

/** 装配摘要：template + phaseBudget（mid-session 改配置一样 stale）。 */
function assemblyDigestOf({ template, phaseBudget }) {
  return knowledgeResourceDigest({ template, phaseBudget });
}

/**
 * 校验 `rootProjection` —— 一份**可信调用者交付的** K-04 安全投影。
 *
 * 它不是模型输入，所以这里不重跑披露/场景（K-04 做过了），只回答三件事：
 * 形状对不对、`nodeIndex` 与 `safeNodes` 是不是一一对应、以及**它是用同一份资源投出来的吗**。
 * 最后一条是本卡最有价值的交叉校验：`privateDecisions` 自带 `indexDigest`/`navigationDigest`，
 * 用 `current` 的同一套入口重算一遍就能发现"拿旧投影配新索引"。
 */
function assertRootProjection(rootProjection, expected) {
  if (!isPlainObject(rootProjection)) failSession('rootProjection');
  for (const key of Object.keys(rootProjection)) {
    if (key !== 'safeNodes' && key !== 'privateDecisions') failSession('rootProjection');
  }
  if (!Array.isArray(rootProjection.safeNodes)) failSession('rootProjection');

  const decisions = rootProjection.privateDecisions;
  if (!isPlainObject(decisions)) failSession('rootProjection');
  for (const key of ['parentId', 'indexDigest', 'navigationDigest', 'bindings', 'entries']) {
    if (!Object.hasOwn(decisions, key)) failSession('rootProjection');
  }
  // 根视图的 parentId 必须是 null；拿一份子页投影当根发布是调用方的错误，不是"恰好空目录"。
  if (decisions.parentId !== null) failSession('rootProjection');

  if (!Array.isArray(decisions.bindings)) failSession('rootProjection');
  if (!Array.isArray(decisions.entries)) failSession('rootProjection');

  if (decisions.indexDigest !== expected.indexDigest
    || decisions.navigationDigest !== expected.navigationDigest) {
    failSession('rootProjection:resources');
  }

  const { safeNodes } = rootProjection;
  if (decisions.bindings.length !== safeNodes.length) failSession('rootProjection:bindings');

  const bindings = [];
  for (let index = 0; index < safeNodes.length; index += 1) {
    const node = safeNodes[index];
    if (!isPlainObject(node)) failSession('rootProjection');
    const nodeKeys = Object.keys(node);
    if (nodeKeys.length !== 3 || !['kind', 'label', 'about'].every((key) => nodeKeys.includes(key))) {
      failSession('rootProjection');
    }
    if (!SAFE_NODE_KINDS.includes(node.kind)) failSession('rootProjection');
    if (!isNonEmptyString(node.label) || node.label.length > LABEL_MAX) failSession('rootProjection');
    if (!isNonEmptyString(node.about) || node.about.length > ABOUT_MAX) failSession('rootProjection');

    const binding = decisions.bindings[index];
    if (!isPlainObject(binding)) failSession('rootProjection:bindings');
    // `nodeIndex` 必须就是数组位置：一一对应是本卡与 K-06/K-07 的共同前提。
    if (binding.nodeIndex !== index) failSession('rootProjection:bindings');
    if (binding.nodeKind !== 'shelf' && binding.nodeKind !== 'entry') {
      failSession('rootProjection:bindings');
    }
    // 公开卡说自己是 shelf，映射也必须说是 shelf —— 两条腿不能各说各话。
    if ((binding.nodeKind === 'shelf') !== (node.kind === 'shelf')) {
      failSession('rootProjection:bindings');
    }
    if (!isNonEmptyString(binding.canonicalId)) failSession('rootProjection:bindings');
    if (!isDigest(binding.metadataDigest)) failSession('rootProjection:bindings');
    if (binding.nodeKind === 'entry') {
      if (binding.precision !== 'full' && binding.precision !== 'partial') {
        failSession('rootProjection:bindings');
      }
    } else if (Object.hasOwn(binding, 'precision')) {
      // 货架映射不该有 precision：那是叶的"这份卡片是哪一档投影"的私有证据。
      failSession('rootProjection:bindings');
    }

    const evidence = { nodeKind: binding.nodeKind, canonicalId: binding.canonicalId, metadataDigest: binding.metadataDigest };
    if (binding.nodeKind === 'entry') evidence.precision = binding.precision;
    bindings.push({ node, ...evidence });
  }

  const entries = [];
  for (const record of decisions.entries) {
    if (!isPlainObject(record)) failSession('rootProjection');
    if (!isNonEmptyString(record.entryId)) failSession('rootProjection');
    if (!ENTRY_STATUSES.includes(record.status)) failSession('rootProjection');
    entries.push({ entryId: record.entryId, status: record.status });
  }

  return { bindings, entries };
}

/**
 * 建立会话。
 *
 * @param {object} input 顶层字段封闭，见 `CREATE_INPUT_KEYS`。
 * @returns {{session: object, catalogView: object, audit: object}}
 */
export function createKnowledgeSession(input) {
  assertClosedInput(input, CREATE_INPUT_KEYS, 'input');
  const { namespace, sessionSeq, current, rootProjection } = input;

  // --- 命名空间：32 位小写十六进制，由可信启动层提供 ---------------------------
  //
  // 不从这里生成、不从世界名/账号/包 hash 派生——那种"派生"会让两个本该无关的实例撞名。
  if (typeof namespace !== 'string' || !/^[0-9a-f]{32}$/.test(namespace)) {
    failSession('namespace');
  }

  // --- 会话序号：正安全整数；到顶就拒，不回绕 ---------------------------------
  //
  // 回绕复用是**最坏**的一种 bug：两个不同会话共用一个 `k.<ns>.<seq>.h.1`，
  // 旧句柄会在新会话里"复活"。所以宁可拒一次分配，也不接受一个必然导致复用溢出。
  if (!isPositiveSafeInteger(sessionSeq)) failSession('sessionSeq');
  if (sessionSeq >= MAX_SESSION_SEQ) failSession('sessionSeq:exhausted');

  // --- current 形状（封闭）+ 分级 -------------------------------------------------
  if (!isPlainObject(current)) failSession('current');
  for (const key of Object.keys(current)) {
    if (!CURRENT_KEYS.includes(key)) failSession('current');
  }
  for (const key of CURRENT_KEYS) {
    if (!Object.hasOwn(current, key)) failSession('current');
  }

  const ratingLimit = current.ratingLimit;
  // 与 `context-disclosure.mjs` 的 `CONTENT_RATINGS` 同一枚举；这里不复用常量是因为
  // 该模块的枚举属于披露层，会话层只做"是不是那三个字符串"的形状判断。
  if (ratingLimit !== 'general' && ratingLimit !== 'mature' && ratingLimit !== 'explicit') {
    failSession('ratingLimit');
  }

  for (const [field, value] of [['phase', current.phase], ['receiverRole', current.receiverRole], ['roleBindingId', current.roleBindingId]]) {
    if (!isNonEmptyString(value)) failSession(field);
  }

  if (!isPlainObject(current.navigation)) failSession('navigation');

  const snapshot = snapshotOf(current);
  const { binding, indexDigest, navigationDigest, permissions, planningLimits, template, phaseBudget } = snapshot;
  const resourceStamp = {
    indexDigest,
    navigationDigest,
    policyDigest: policyDigestOf({ ratingLimit, permissions, planningLimits }),
    assemblyDigest: assemblyDigestOf({ template, phaseBudget })
  };

  const { bindings, entries } = assertRootProjection(rootProjection, { indexDigest, navigationDigest });

  // --- 分配句柄：按**安全发布顺序**，隐藏条目不占号 ---------------------------
  //
  // 序号取自 K-04 已经排好序的 safeNodes 顺序（order → 安全 label → 声明序号），
  // 所以"多了一个秘密条目"不会让公开卡片跳号——这正是 K-04 §2.8 那条
  // "增加隐藏条目不能给公开卡片留下序号空洞"在句柄层的落地。
  const currentViewSeq = 1;
  const handleMap = bindings.map((bindingItem, index) => {
    const record = {
      handle: handleOf(namespace, sessionSeq, index + 1),
      nodeKind: bindingItem.nodeKind,
      canonicalId: bindingItem.canonicalId,
      publishedInView: currentViewSeq,
      metadataDigest: bindingItem.metadataDigest
    };
    if (bindingItem.nodeKind === 'entry') record.precision = bindingItem.precision;
    return record;
  });

  // --- 给模型看的那一份 --------------------------------------------------------
  //
  // 只有 handle + kind/label/about。没有 canonical ID、没有 precision、没有资源戳、
  // 没有披露理由、没有被拒计数。空根返回 `panels: []` 而不是"一个没有卡的空面板"——
  // 后者会让模型以为"这里本来有东西只是没显示"。
  //
  // 这些 panels **留在 session 里**（K-06 起）：expand 要"保留已经发布的 panels 并新增一个"，
  // 而句柄一旦发布，它指向的那张卡就不能再变。把已发布的公开卡存成权威副本，
  // 比"每次重新投影一遍再把旧卡拼回来"更不容易被后续改动悄悄改写——
  // 后者一旦投影实现变了，旧句柄的含义就跟着变了。
  const cards = bindings.map((bindingItem, index) => ({
    handle: handleMap[index].handle,
    kind: bindingItem.node.kind,
    label: bindingItem.node.label,
    about: bindingItem.node.about
  }));
  const panels = cards.length === 0 ? [] : [{ parent: null, cards }];

  const session = deepFreeze({
    schemaVersion: KNOWLEDGE_SESSION_VERSION,
    namespace,
    sessionSeq,
    status: 'open',
    phase: current.phase,
    receiverRole: current.receiverRole,
    roleBindingId: current.roleBindingId,
    binding,
    resourceStamp,
    ratingLimit,
    permissions,
    planningLimits,
    // 装配配置本身也留一份私有快照：`resourceStamp.assemblyDigest` 只能回答"变了没有"，
    // 回答不了"是 template 变了还是 budget 变了"。而 stale 的 detail 要能指出维度——
    // 只存摘要会让诊断退化成"反正有东西变了"。
    assembly: { template, phaseBudget },
    currentViewSeq,
    handleMap,
    // 已发布的公开面板（权威副本，K-06 追加、不重写）。
    panels,
    // 计数器（**不**参与 freshness；见文件头第 3 条）。
    expanded: [],
    readAttempted: [],
    admitted: [],
    sent: [],
    finalIncluded: []
  });

  // --- 给模型看的那一份 --------------------------------------------------------
  //
  // 只有 handle + kind/label/about。没有 canonical ID、没有 precision、没有资源戳、
  // 没有披露理由、没有被拒计数。空根返回 `panels: []` 而不是"一个没有卡的空面板"——
  // 后者会让模型以为"这里本来有东西只是没显示"。
  const catalogView = buildCatalogView(session);

  // --- 宿主私产审计 ------------------------------------------------------------
  //
  // 这里**可以**有 canonical ID 与披露状态：它是给宿主/诊断看的，不是模型输入。
  // 但"可以"不等于"随便"——它仍然不含正文、不含未选中精度的卡、不含隐藏节点的名字。
  const audit = deepFreeze({
    schemaVersion: AUDIT_VERSION,
    namespace,
    sessionSeq,
    status: session.status,
    currentViewSeq,
    catalogViewId: catalogView.catalogViewId,
    published: {
      shelves: handleMap.filter((record) => record.nodeKind === 'shelf').length,
      entries: handleMap.filter((record) => record.nodeKind === 'entry').length
    },
    resourceStamp: { ...resourceStamp },
    entries: entries.map((record) => ({ ...record }))
  });

  return { session, catalogView, audit };
}

/**
 * freshness 检查：**通过返回 `undefined`，失败抛 typed stale**。
 *
 * 比较顺序是刻意的：**先验绑定，再验角色/阶段，然后策略，最后资源**。
 * 反过来的话，一个"actor 已经换了"的请求会先收到一条"索引戳不配对"的诊断——
 * 那条诊断本身就在告诉调用方"你手上的索引不是当前的"，属于先泄露诊断再谈授权。
 *
 * `sealed`/`closed` **不**是 stale 的维度：生命周期由访问函数自己判，
 * freshness 只回答"这份会话记录是不是还对得上当前这份世界"。
 */
export function assertKnowledgeFresh(input) {
  assertClosedInput(input, ['session', 'current'], 'input');
  const { session, current } = input;

  if (!isPlainObject(session)) failSession('session');
  if (session.schemaVersion !== KNOWLEDGE_SESSION_VERSION) failSession('session');
  if (!SESSION_STATUSES.includes(session.status)) failSession('session');
  if (!isPlainObject(session.binding)) failSession('session');
  if (!isPlainObject(session.resourceStamp)) failSession('session');
  if (!isPlainObject(session.assembly)) failSession('session');
  if (!isPlainObject(current)) failSession('current');
  for (const key of Object.keys(current)) {
    if (!CURRENT_KEYS.includes(key)) failSession('current');
  }
  for (const key of CURRENT_KEYS) {
    if (!Object.hasOwn(current, key)) failSession('current');
  }

  const snapshot = snapshotOf(current);
  const { binding, indexDigest, navigationDigest, permissions, planningLimits, template, phaseBudget } = snapshot;
  const recorded = session.binding;

  // --- 1. 绑定（actor 第一位）-------------------------------------------------
  const bindingDimensions = [
    ['actor', binding.actorId, recorded.actorId],
    ['surface', binding.surface, recorded.surface],
    ['runId', binding.runId, recorded.runId],
    ['turn', binding.turn, recorded.turn],
    ['epoch', binding.epoch, recorded.epoch],
    ['branch', binding.branchId, recorded.branchId],
    ['world', binding.worldId, recorded.worldId],
    ['stateVersion', binding.stateVersion, recorded.stateVersion]
  ];
  for (const [dimension, next, previous] of bindingDimensions) {
    if (next !== previous) failStale(dimension);
  }
  // profileId 是可选键：有→有（比值）、有→无 或 无→有 都算变。
  if (binding.profileId !== recorded.profileId) failStale('profile');

  // --- 2. 角色与知识阶段 ------------------------------------------------------
  if (current.phase !== session.phase) failStale('phase');
  if (current.receiverRole !== session.receiverRole) failStale('receiverRole');
  if (current.roleBindingId !== session.roleBindingId) failStale('roleBinding');

  // --- 3. 策略（分级 / permissions **集合** / planningLimits）------------------
  //
  // permissions 用集合比较：重排不算扩权，真加/减了一个值才算。这是本卡唯一
  // "同一份权限、不同写法"的例外，也是为什么 `policyDigest` 必须建立在集合化之后的数组上。
  if (current.ratingLimit !== session.ratingLimit) failStale('rating');
  const nextPermissions = permissions;
  const previousPermissions = session.permissions;
  if (nextPermissions.length !== previousPermissions.length
    || nextPermissions.some((entry, index) => entry !== previousPermissions[index])) {
    failStale('permissions');
  }
  if (knowledgeResourceDigest(planningLimits) !== knowledgeResourceDigest(session.planningLimits)) {
    failStale('planningLimits');
  }

  // --- 4. 装配（template / phaseBudget）---------------------------------------
  //
  // 两者分开比：`resourceStamp.assemblyDigest` 已经覆盖了"变没变"，但 detail 要能说出
  // **是哪一项**变了，否则调用方只知道"配置变了"，排查时还得逐项猜。
  if (knowledgeResourceDigest(template) !== knowledgeResourceDigest(session.assembly.template)) {
    failStale('template');
  }
  if (knowledgeResourceDigest(phaseBudget) !== knowledgeResourceDigest(session.assembly.phaseBudget)) {
    failStale('phaseBudget');
  }

  // --- 5. 资源（索引正文 / 导航）----------------------------------------------
  if (indexDigest !== session.resourceStamp.indexDigest) failStale('index');
  if (navigationDigest !== session.resourceStamp.navigationDigest) failStale('navigation');

  return undefined;
}

/**
 * open → sealed。宿主接受 ready 后的第一跳。
 *
 * `sealed` 之后禁止模型继续 read/expand，但**允许**宿主对同一份 ready 做一次最终解析；
 * 所以这里只改 status，不动任何绑定、句柄、计数器，也不推进 `currentViewSeq`。
 */
export function sealKnowledgeSession(input) {
  assertClosedInput(input, ['session'], 'input');
  const { session } = input;
  if (!isPlainObject(session) || session.schemaVersion !== KNOWLEDGE_SESSION_VERSION) {
    failSession('session');
  }
  // 已经 sealed 再 seal 是幂等的（宿主收到重复 ready 不该崩），但 closed 不可回退。
  if (session.status === 'sealed') return deepFreeze({ ...session });
  if (session.status !== 'open') failSession('session_status');
  return deepFreeze({ ...session, status: 'sealed' });
}

/**
 * → closed。最终安全视图与独立证明记录建立后调用；`unable` 也直接走这里。
 *
 * `closed` 不可继续解析，但它**不是**"把会话删掉"：`session` 仍是一份可审计的记录，
 * 只是任何新的访问都必须被拒。重复 close 幂等。
 */
export function closeKnowledgeSession(input) {
  assertClosedInput(input, ['session'], 'input');
  const { session } = input;
  if (!isPlainObject(session) || session.schemaVersion !== KNOWLEDGE_SESSION_VERSION) {
    failSession('session');
  }
  if (session.status === 'closed') return deepFreeze({ ...session });
  return deepFreeze({ ...session, status: 'closed' });
}

// =============================================================================
// K-06：安全货架展开与句柄追加
// =============================================================================

/** 会话里 expand 必须能读到的键（缺一个就是交接缺损，不是"恰好空目录"）。 */
const EXPAND_SESSION_KEYS = Object.freeze([
  'schemaVersion', 'namespace', 'sessionSeq', 'status', 'binding', 'resourceStamp',
  'ratingLimit', 'permissions', 'planningLimits', 'currentViewSeq', 'handleMap', 'panels', 'expanded'
]);

/** 会话内已发布映射的唯一键：**kind + canonicalId**。 */
function mappingKey(nodeKind, canonicalId) {
  return `${nodeKind}\u0000${canonicalId}`;
}

/** 已发布卡片总数（跨全部 panel）。 */
function publishedCardCount(panels) {
  return panels.reduce((total, panel) => total + panel.cards.length, 0);
}

/** 从已发布面板里按句柄取回那张卡（复用句柄时保证"含义不变"字节级成立）。 */
function publishedCardOf(panels, handle) {
  for (const panel of panels) {
    for (const card of panel.cards) {
      if (card.handle === handle) return card;
    }
  }
  return undefined;
}

/**
 * 展开一个已发布货架。
 *
 * ```text
 * expandCatalog({session,current,handle}) -> {nextSession,catalogView,modelResult,audit}
 * ```
 *
 * ## 顺序是合同的一部分
 *
 * 1. 形状 → 2. 生命周期（必须 `open`）→ 3. **freshness** → 4. 才查已发布映射。
 *
 * 第 3 步必须早于第 4 步：如果先查映射，一个"actor 已经换了"的调用会先收到
 * "这个句柄没发布过"——那条回执本身就在回答"某个句柄存在与否"，属于用过期快照探测目录。
 * 反过来先验 freshness，过期会话连"这个句柄真不真"都问不到。
 *
 * 生命周期排在最前，是因为 `sealed`/`closed` 会话不该收到资源诊断（设计 L426 把
 * "验 status 为 open"列在第 1 条）：一个已经收尾的会话，告诉它"你的索引变了"没有用处，
 * 只是多泄露一次资源状态。
 *
 * ## 三个"不发"的区别
 *
 * | 情形 | 行为 |
 * |---|---|
 * | 形状非法（handle 不是字符串/空/超长） | 抛 `rph_knowledge_session_invalid/handle` |
 * | 句柄合法但没发布过、或指向叶（含猜 raw ID） | **正常返回** `unavailable`，不回显猜测值 |
 * | 同一个货架重复展开 | 抛 `rph_planning_no_progress/expand`（按 canonical visited） |
 * | 可见卡片超过结构上界 | 抛 `rph_planning_limit/catalog_capacity`，**不发半个 panel** |
 *
 * 前三行与第四行的区别是刻意的：`unavailable` 是**模型可以继续的**正常回执（换一个句柄就行），
 * `no_progress` 与容量超限是**这一回合不能再信任当前快照**的终止条件（设计 §5.3 L365-369）。
 *
 * ## 不消费 Controller 额度
 *
 * 本函数不递减任何 Controller 计数器，也不读"本回合还剩几次"。`CATALOG_STRUCTURE` 是
 * **结构**上界（树最多两层 × 每层一页的必然结果），与"还剩两次 expand"无关。
 * 真正的次数消费属于 O-08/K-11 的循环。
 */
export function expandCatalog(input) {
  assertClosedInput(input, EXPAND_INPUT_KEYS, 'input');
  const { session, current, handle } = input;

  // --- 1. 会话形状 ------------------------------------------------------------
  if (!isPlainObject(session)) failSession('session');
  if (session.schemaVersion !== KNOWLEDGE_SESSION_VERSION) failSession('session');
  if (!SESSION_STATUSES.includes(session.status)) failSession('session');
  for (const key of EXPAND_SESSION_KEYS) {
    if (!Object.hasOwn(session, key)) failSession('session');
  }
  if (!Array.isArray(session.handleMap) || !Array.isArray(session.panels) || !Array.isArray(session.expanded)) {
    failSession('session');
  }
  if (!isPositiveSafeInteger(session.currentViewSeq)) failSession('session');

  // --- 2. 生命周期：只有 open 能展开 ------------------------------------------
  //
  // `sealed` 之后禁止模型继续读／展开（设计 L279）。这里**不**把 sealed 说成 stale：
  // 它是"这一回合已经收尾"，不是"你手上的快照过期了"——两条错误码不同，上游分流也不同。
  if (session.status !== 'open') failSession('session_status');

  // 视图序号无法安全加一：拒绝，不回绕（回绕会让旧 view 号重新变得"有效"）。
  if (session.currentViewSeq >= Number.MAX_SAFE_INTEGER) failSession('viewSeq');

  // --- 3. freshness（**先**于任何映射查询）------------------------------------
  assertKnowledgeFresh({ session, current });

  // --- 4. 用同一份规范化资源重编译 --------------------------------------------
  //
  // freshness 已经证明 current 的 indexDigest/navigationDigest 与 session 记录一致，
  // 而 `compileKnowledgeCatalog` 是纯函数，所以这里得到的 compiled 与建会话时那一份
  // 逐字节相同。再比一次戳是**防御性**的：如果哪天编译规则变了（纯函数假设被破坏），
  // 这里会立刻报 `mapping`，而不是拿一份新树去给旧句柄配新卡。
  const { compiled } = compileKnowledgeCatalog({ index: current.index, navigation: current.navigation });
  if (compiled.indexDigest !== session.resourceStamp.indexDigest
    || compiled.navigationDigest !== session.resourceStamp.navigationDigest) {
    failSession('mapping');
  }

  // --- 5. 句柄**形状**（合法不代表有效）--------------------------------------
  if (typeof handle !== 'string' || handle.length === 0 || handle.length > MAX_HANDLE_LENGTH) {
    failSession('handle');
  }

  // --- 6. 只查本会话的已发布映射 ---------------------------------------------
  //
  // 绝不拿输入字符串去全索引里找。猜一个 raw ID（`'social'`、`'lore:x'`）在这里
  // 就是一个**从未发布过的字符串**，与"发布了但类型不对"归为同一类回执。
  const record = session.handleMap.find((item) => item.handle === handle);
  if (record === undefined) return unavailableOf(session, handle, 'unpublished');
  if (record.nodeKind !== 'shelf') return unavailableOf(session, handle, 'type_mismatch');

  // --- 7. 重复展开：按 canonical visited 报 no_progress ------------------------
  if (session.expanded.includes(record.canonicalId)) failNoProgress('expand');

  // --- 8. 经 K-04 重投影**整个安全子集合** ------------------------------------
  //
  // 这一步是"以'货架已获准'放行全部子项"的唯一解药：每个孩子都要重新过披露门与场景门，
  // 拿到的是**过滤后**的 safeNodes，不是"货架可见所以孩子全可见"。
  const projection = projectCatalog({
    compiled,
    index: current.index,
    state: current.state,
    envelope: current.envelope,
    observerId: session.binding.actorId,
    ratingLimit: session.ratingLimit,
    permissions: [...session.permissions],
    parentId: record.canonicalId
  });
  const { safeNodes } = projection;
  const { bindings: privateBindings } = projection.privateDecisions;

  // 一个**已发布**的货架投影出零个孩子是不可能的：K-04 建树时就按"有可见后代"裁过空。
  // 真出现说明交接断层（比如 compiled 与 session 不是同一份），按技术错误停下，
  // 不发空 panel —— 空 panel 会让模型以为"这里本来有东西只是没显示"。
  if (safeNodes.length === 0) failSession('mapping');

  // --- 9. 发号：先过滤后发号；旧映射复用，不重编号 ----------------------------
  const reused = new Map();
  for (const item of session.handleMap) {
    reused.set(mappingKey(item.nodeKind, item.canonicalId), item.handle);
  }

  // 新序号从**当前已发布映射的末尾**继续，而不是从"这次投影的第几个"开始：
  // 隐藏条目不占号，所以序号必须与 handleMap.length 对齐。
  let nextOrdinal = session.handleMap.length + 1;
  const newRecords = [];
  const cards = [];

  for (let index = 0; index < safeNodes.length; index += 1) {
    const node = safeNodes[index];
    const privateBinding = privateBindings[index];
    if (!isPlainObject(privateBinding)) failSession('mapping');
    const key = mappingKey(privateBinding.nodeKind, privateBinding.canonicalId);

    const existingHandle = reused.get(key);
    if (existingHandle !== undefined) {
      // 同一个 canonical 再出现在另一个可见面：复用映射，**不重新命名成另一项能力**
      // （设计 L224）。卡片也直接取已发布的那一份，保证旧句柄含义字节级不变。
      const card = publishedCardOf(session.panels, existingHandle);
      if (card === undefined) failSession('mapping');
      cards.push({ ...card });
      continue;
    }

    const newHandle = handleOf(session.namespace, session.sessionSeq, nextOrdinal);
    nextOrdinal += 1;
    const newRecord = {
      handle: newHandle,
      nodeKind: privateBinding.nodeKind,
      canonicalId: privateBinding.canonicalId,
      publishedInView: session.currentViewSeq + 1,
      metadataDigest: privateBinding.metadataDigest
    };
    if (privateBinding.nodeKind === 'entry') newRecord.precision = privateBinding.precision;
    newRecords.push(newRecord);
    reused.set(key, newHandle);

    cards.push({
      handle: newHandle,
      kind: node.kind,
      label: node.label,
      about: node.about
    });
  }

  // --- 10. 结构容量：**发半个 panel** 是不允许的 ------------------------------
  //
  // 先算出"加上这一页之后总共多少张"，超了整体失败。这里不截断、不部分发布：
  // 半个 panel 会让模型以为"这个货架只有这些"，而真相是它超限了。
  if (publishedCardCount(session.panels) + cards.length > CATALOG_STRUCTURE.maxPublishedCards) {
    failCapacity();
  }

  // --- 11. 组装 nextSession ---------------------------------------------------
  const nextSession = deepFreeze({
    ...session,
    currentViewSeq: session.currentViewSeq + 1,
    handleMap: [...session.handleMap, ...newRecords],
    panels: [...session.panels, { parent: handle, cards }],
    expanded: [...session.expanded, record.canonicalId]
  });

  const catalogView = buildCatalogView(nextSession);

  const audit = deepFreeze({
    schemaVersion: AUDIT_VERSION,
    namespace: session.namespace,
    sessionSeq: session.sessionSeq,
    status: nextSession.status,
    operation: 'expand',
    currentViewSeq: nextSession.currentViewSeq,
    catalogViewId: catalogView.catalogViewId,
    // 宿主私产：模型请求过的句柄可以留在这里（它本来就是模型自己发出来的），
    // 但不能出现在 modelResult 里——不可用回执不回显猜测值。
    requestedHandle: handle,
    expandedCanonicalId: record.canonicalId,
    addedCards: newRecords.length,
    reusedCards: cards.length - newRecords.length,
    published: {
      shelves: nextSession.handleMap.filter((item) => item.nodeKind === 'shelf').length,
      entries: nextSession.handleMap.filter((item) => item.nodeKind === 'entry').length
    },
    resourceStamp: { ...session.resourceStamp }
  });

  return {
    nextSession,
    catalogView,
    // 回执只有三字段：没有 label/about、没有 canonical ID、没有正文。
    modelResult: { operation: 'expand', status: 'expanded', handle },
    audit
  };
}

/**
 * 不可用回执。**不回显**模型猜测的字符串、不透露"条目真实存在但你没权限"。
 *
 * 为什么它也生成 `nextSession`：模型拿到这条回执后还要继续下一次 next，那次请求需要一个
 * 目录视图号。只增 `currentViewSeq` 一次，`panels`/`handleMap`/`expanded` 一个字节不变——
 * "用掉一次查看"不等于"目录变了"。
 */
function unavailableOf(session, handle, reason) {
  const nextSession = deepFreeze({ ...session, currentViewSeq: session.currentViewSeq + 1 });
  const catalogView = buildCatalogView(nextSession);
  return {
    nextSession,
    catalogView,
    modelResult: { operation: 'expand', status: 'unavailable' },
    audit: deepFreeze({
      schemaVersion: AUDIT_VERSION,
      namespace: session.namespace,
      sessionSeq: session.sessionSeq,
      status: nextSession.status,
      operation: 'expand',
      currentViewSeq: nextSession.currentViewSeq,
      catalogViewId: catalogView.catalogViewId,
      requestedHandle: handle,
      // 私有原因：`unpublished`（从未发布过）与 `type_mismatch`（发布了但是叶）。
      // 这个区分只给宿主诊断，绝不进 modelResult。
      reason,
      resourceStamp: { ...session.resourceStamp }
    })
  };
}

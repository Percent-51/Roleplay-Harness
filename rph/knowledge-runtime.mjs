import { ContractError } from '../src/validate.mjs';
import { compileKnowledgeCatalog, projectCatalog } from '../src/context-catalog.mjs';
import {
  createKnowledgeSession, expandCatalog, assertKnowledgeFresh
} from './knowledge-session.mjs';
import {
  prepareInitialKnowledge, readKnowledge, resolvePicks as resolveSelections
} from './knowledge-gateway.mjs';

/**
 * K-13：正式 K1/K2 的**可信运行时提供者**。
 *
 * ```text
 * createKnowledgeRuntime({getCurrent}) -> {
 *   protocol: 'planning-step-2',
 *   publishCatalog({namespace,sessionSeq,viewContext}) -> {session,modelCatalog,privateHandleMap,
 *                                                           resourceStamp,knowledgeView,admission,audit}
 *   expand({session,handle,viewContext})               -> {expansion,coreResult,modelCatalog}
 *   read({session,handle,viewContext})                 -> {nextSession,modelResult,knowledgeView,
 *                                                          admission,audit,modelCatalog}
 *   resolvePicks({session,picks})                      -> {picks,selectionAudit}
 *   assertFresh({session})                             -> undefined | 抛 typed stale
 * }
 * ```
 *
 * ## 这个模块的全部内容就是「按顺序调用已有的纯函数」
 *
 * K-01 编译、K-04 投影、K-05 会话、K-06 展开、K-07 读取与装配、K-08 最终解析、K-09 协议投影
 * 都已经各自验收交付。它们**都是纯函数**，所以「把它们接起来」这件事本身没有被任何一张卡
 * 完成：没人负责回答「这一次发布用的是哪一份 index/navigation/角色/限额，以及谁保存那次
 * 会话」。本模块只回答这一个问题，一行披露、预算、去重或装配规则都不重写。
 *
 * | 步骤 | 归属 | 本模块做什么 |
 * |---|---|---|
 * | 编译导航 | K-01 | 传 `current.index` / `current.navigation` |
 * | 根投影（披露 + 场景 + 容量） | K-04 | 传 `current` 与 `envelope.actorId`，只取返回值 |
 * | 建会话 / 发句柄 | K-05 | 传调用者给的 namespace/sessionSeq，只取返回值 |
 * | 初始 Push 装配 | K-07 | 传刚建好的**这一份** session 与同一份 current |
 * | 展开 / 读取 / 解析 | K-06 / K-07 / K-08 | 原样转发参数，原样返回结果 |
 *
 * ## 三条刚性边界
 *
 * ### 1. 每次调用都**现取** current
 *
 * `getCurrent` 是可信闭包的引用，不是一次快照。五个方法每一次被调用都重新问它一次，
 * 而且**只问一次**：一次 `publishCatalog` 内部的编译/投影/建会话/初始装配共享同一份快照
 * （否则「只创建一次 session」就不成立——四步会看到四个世界），但**跨方法绝不缓存**。
 * 于是「修改可信来源后，下一调用立刻 stale」是结构性的，不依赖调用方守规矩。
 *
 * 本模块**不接受** `current` 参数。这不是洁癖：一个能接受 `current` 的提供者，等于允许
 * 调用方拿一份 `await` 之前的旧快照来发布或读取；那正是 O-08 整改里「用旧 current 装配、
 * 用新 current 记账」的缺口。传进来只会得到 `rph_knowledge_runtime_invalid/input`。
 *
 * ### 2. 一次 publish **只建一个** session，且一切从它派生
 *
 * `session` 是 K-05 的产物；`modelCatalog` 的 `panels`、`privateHandleMap`、`resourceStamp`
 * 全部取它自己的 `panels` / `handleMap` / `resourceStamp` 的独立深副本；`knowledgeView` /
 * `admission` / `audit` 是 K-07 在这**同一份** session 上的一次装配。没有任何一项来自
 * 第二次编译、第二次投影或第二份会话——「目录说 A、正文说 B」在这里结构上不可能发生。
 *
 * ### 3. 会话与票据都不归本模块保存
 *
 * 本模块**没有**任何状态：模块级无可变绑定，工厂返回的冻结对象只有 `protocol` 与五个方法，
 * 方法只认参数里的 `session`。namespace 与 sessionSeq 由 Controller 分配并在 publish 时
 * 传入；`viewContext`（`k.<ns>.<seq>.p.<callSeq>`）由 Controller 的 ticket 分配给**即将收到
 * 这份正文视图的那次规划调用**，本模块只做透传与转发（O-07 交接 §2.13 要求的代码间接口）。
 * 「下一次该看哪份会话」「这个回合还剩几次」「同一 ready 是否已消费」全部不是这里的事。
 *
 * > 因此本模块**不提供** `seal`：生命周期推进是 Controller 的动作。`resolvePicks` 只接受
 * > 已经 `sealed` 的会话，本模块不代它 seal，也不 reopen。
 *
 * ## 它**不**做什么
 *
 * 不调用模型、不维护循环、不扣任何额度、不登记 sent、不判披露、不重算预算、不做最终动作
 * 证明、不写世界、不拿引擎 handler、不读文件/网络/时间/随机数、不实现第二个 read gate 或
 * 第二个 Controller。也不接受任何模型工具名：五个方法的入参都是**封闭键集合**，多一个键
 * 就是错误，而不是「被忽略」。
 *
 * ## 发布结果为什么不能整体交给模型
 *
 * `publishCatalog` 的返回值是**宿主私产**：`privateHandleMap` 里有 canonical ID 与
 * metadataDigest，`audit` 里有披露判定与拒绝原因，`admission` 里有 bundleDigest。把它们
 * 整体序列化进请求就是把私有映射和审计送给模型。所以模型侧唯一可用的产物是
 * `modelCatalog`（恰好 `{protocol,kind,panels}` 三键）与 `knowledgeView`（K-03 的安全块），
 * K-09 的 step-2 投影只取这两个。本模块不提供「把发布结果转成模型文本」的入口——那正是
 * 这个错误发生的地方。
 */

// =============================================================================
// 常量
// =============================================================================

/**
 * 本提供者声明的协议。
 *
 * 显式常量、不探测：`planning-step-1` 有自己的过渡叶提供者（O-07 版本化接头），
 * 两版共用同一个核心但**不共用**这个对象。谁把 step-1 的 `flat-leaves` 喂给这里，
 * 会在 K-09 的 `catalog` 精确键集合上被拒，而不是「宽容地当成面板」。
 */
const PROTOCOL = 'planning-step-2';

/** 工厂入参：**恰好**一个 `getCurrent`。 */
const FACTORY_KEYS = Object.freeze(['getCurrent']);

/**
 * `publishCatalog` 的封闭键集合。
 *
 * `namespace` / `sessionSeq` 是 Controller 的可信分配结果（K-05 明确不从内容派生）；
 * `viewContext` 是 Controller 给**这次**初始装配分配的调用票据。
 */
const PUBLISH_KEYS = Object.freeze(['namespace', 'sessionSeq', 'viewContext']);

/** `expand` / `read` 的封闭键集合：会话 + 一个句柄 + 一次调用票据。 */
const OPERATION_KEYS = Object.freeze(['session', 'handle', 'viewContext']);

/** `resolvePicks` 的封闭键集合：模型原话只作为 `picks` 进来，**没有** view/理由/额度。 */
const RESOLVE_KEYS = Object.freeze(['session', 'picks']);

/** `assertFresh` 的封闭键集合。 */
const FRESHNESS_KEYS = Object.freeze(['session']);

/** 目录来源的 `kind`：K-09 step-2 只认这一种（`flat-leaves` 属于 step-1）。 */
const CATALOG_KIND = 'published-panels';

// =============================================================================
// 基础工具（与项目其余模块同一口径的最小集）
// =============================================================================

function failRuntime(detail) {
  throw new ContractError('rph_knowledge_runtime_invalid', detail);
}

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/**
 * 深拷贝纯数据，**保留 null 原型**。
 *
 * 用 `Object.create(Object.getPrototypeOf(value))` 而不是一律 `{}`：K-05 的
 * `planningLimits` 之类的字典可能是 null 原型，摘要入口对两者算同一条 canonical JSON，
 * 但「拷回来的东西」和「交出去的东西」应当是同一种值。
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
 * 只对**本模块自己造的**对象调用。K-05/K-07 的返回值已经冻结，所以这里总是提前返回，
 * 不会去改写调用者的东西（`Object.isFrozen` 那道判断就是这条纪律的落点）。
 */
function deepFreeze(value) {
  if (value === null || typeof value !== 'object') return value;
  if (Object.isFrozen(value)) return value;
  Object.freeze(value);
  for (const key of Object.keys(value)) deepFreeze(value[key]);
  return value;
}

/**
 * 封闭校验：未知键与缺键都**拒**。
 *
 * 这是「runtime 不接受任意模型工具名」的落点：一个 `{tool:'ctxRead'}` 或
 * `{action:'expand'}` 既不是已知键，也不是本模块会忽略的东西。**静默忽略**会让调用方
 * 以为自己说了什么、程序其实没听见——那是最难查的一类接缝缺陷。
 */
function assertClosedInput(input, allowed) {
  if (!isPlainObject(input)) failRuntime('input');
  for (const key of Object.keys(input)) {
    if (!allowed.includes(key)) failRuntime('input');
  }
  for (const key of allowed) {
    if (!Object.hasOwn(input, key)) failRuntime('input');
  }
}

// =============================================================================
// 工厂
// =============================================================================

/**
 * 建一个**无状态**的正式 K1/K2 提供者。
 *
 * @param {object} input 精确一键 `{getCurrent}`。
 *   `getCurrent()` 是可信闭包：每次返回**当前**的 `CurrentKnowledgeContext`
 *   （`state`/`envelope`/`index`/`navigation`/`ratingLimit`/`permissions`/`template`/
 *   `phaseBudget`/`phase`/`receiverRole`/`roleBindingId`/`planningLimits`）。
 *   本模块不检查「它是否真的现取」——那只能由调用方保证；本模块保证的是**每次都问**。
 * @returns {Readonly<object>} 冻结的提供者：`protocol` + 五个方法。
 */
export function createKnowledgeRuntime(input) {
  assertClosedInput(input, FACTORY_KEYS);
  const { getCurrent } = input;

  if (typeof getCurrent !== 'function') failRuntime('getCurrent');

  /**
   * 现取一份 current。
   *
   * 只在这里取——每个方法各取一次，取完就用同一份走完整条链。**没有**缓存变量，
   * 也没有「上一次的 current」可以回退：缓存一旦存在，「整回合复用一份旧快照」只是
   * 时间问题。
   *
   * 异步来源（返回 thenable）直接拒：本模块与它组合的每一个核心都是同步纯函数，
   * `await` 一个提供者等于在「取快照」和「用快照」之间开一个窗口，而那正是
   * freshness 想关掉的东西。
   */
  function currentOf() {
    const current = getCurrent();
    if (current !== null && typeof current === 'object' && typeof current.then === 'function') {
      failRuntime('current');
    }
    if (!isPlainObject(current)) failRuntime('current');
    return current;
  }

  /**
   * 目录来源：**唯一**的模型侧目录生产者。
   *
   * 只从**这份** session 的 `panels` 取：它是 K-05 的权威公开副本，K-09 的 step-2
   * `published-panels` 分支会逐字节对拍它。这里不碰 `handleMap`（那是私有映射），
   * 也不从 index/navigation 重新投影一遍——「目录生产者与正文生产者各建一套映射」
   * 说的就是这个错误：两套映射迟早漂移，而漂移时模型看到的卡片和它能读的东西不是同一批。
   */
  function modelCatalogOf(session) {
    if (!isPlainObject(session) || !Array.isArray(session.panels)) failRuntime('session');
    return {
      protocol: PROTOCOL,
      kind: CATALOG_KIND,
      panels: deepCopy(session.panels)
    };
  }

  /**
   * 发布正式目录：**一次** compile → project → session → 初始 Push。
   *
   * ## 为什么四步必须共享同一份 current
   *
   * K-05 的 `resourceStamp` 是从 `current` 算出来的 `indexDigest`/`navigationDigest`/
   * `policyDigest`/`assemblyDigest`；K-04 的根投影也带自己的资源戳并要求与 `compiled`
   * 对上。如果编译用一份 current、投影用另一份、建会话又用第三份，最坏的情况是：
   * 会话封住的是新导航，而发布出去的卡片来自旧树——两边各自都合规，合起来是错的。
   *
   * ## 返回值的私有/公开分界
   *
   * | 键 | 归属 | 能不能进请求 |
   * |---|---|---|
   * | `session` | 宿主（Controller 保存） | 绝不 |
   * | `modelCatalog` | 模型（经 K-09 投影） | 是，且只有它 |
   * | `privateHandleMap` | 宿主 | 绝不 |
   * | `resourceStamp` | 宿主 | 绝不 |
   * | `knowledgeView` | 模型（K-03 安全块） | 是 |
   * | `admission` | 宿主（blockId/摘要/绑定） | 绝不 |
   * | `audit` | 宿主（披露与拒绝证据） | 绝不 |
   */
  function publishCatalog(raw) {
    assertClosedInput(raw, PUBLISH_KEYS);
    const { namespace, sessionSeq, viewContext } = raw;

    // 一次 publish = 一份 current 快照。
    const current = currentOf();

    const compiled = compileKnowledgeCatalog({
      index: current.index,
      navigation: current.navigation
    }).compiled;

    // 观察者身份只来自可信 envelope；绝不由调用方或模型指定。
    // envelope/permissions 形状不对时**不在这里**翻译成默认值——交给 K-04 用自己的
    // typed 错误拒掉，本模块不写第二个校验器。
    const rootProjection = projectCatalog({
      compiled,
      index: current.index,
      state: current.state,
      envelope: current.envelope,
      observerId: isPlainObject(current.envelope) ? current.envelope.actorId : undefined,
      ratingLimit: current.ratingLimit,
      permissions: Array.isArray(current.permissions)
        ? [...current.permissions]
        : current.permissions
    });

    // 唯一一次建会话。namespace/sessionSeq 由调用者给，本模块**不分配、不修补、
    // 不随机化**：序号复用是可信配置的错误，随机补救只会让两个会话静默撞名。
    const created = createKnowledgeSession({ namespace, sessionSeq, current, rootProjection });
    const session = created.session;

    // 初始 Push：零 Pull，不消费读额度，不推进目录序号。
    const prepared = prepareInitialKnowledge({ session, current, viewContext });

    return deepFreeze({
      session,
      modelCatalog: modelCatalogOf(session),
      privateHandleMap: deepCopy(session.handleMap),
      resourceStamp: deepCopy(session.resourceStamp),
      knowledgeView: prepared.knowledgeView,
      admission: prepared.admission,
      audit: prepared.audit
    });
  }

  /**
   * 展开一个已发布货架。
   *
   * 返回三段，各自保持被调用核心的**原形状**（不合并、不改名）：
   *
   * ```text
   * expansion   = K-06 的 {nextSession,catalogView,modelResult,audit}      （原样）
   * coreResult  = K-07 的 {knowledgeView,admission,audit}                  （原样）
   * modelCatalog= 后继会话的已发布目录（K-09 step-2 的 catalog 来源）
   * ```
   *
   * 为什么必须在这里顺手装配一次：`expandCatalog` **不产生正文视图**。K-09 的
   * `material.kind:'expand'` 要的是「推进之后的会话 + 那次会话上的装配结果」；如果让
   * 调用方自己去调 `prepareInitialKnowledge`，提供者就不再是唯一的组合者，会话与视图
   * 可能来自不同的一次调用。两段之间唯一的耦合是「同一个 `nextSession`」——这正是
   * 本函数保证的东西。
   *
   * 两段分开命名而不是平铺，是因为 K-06 与 K-07 的 result 都有一个 `audit` 键：平铺会
   * 逼其中一个改名，而改名就是「返回原核心结果」的破口。
   */
  function expand(raw) {
    assertClosedInput(raw, OPERATION_KEYS);
    const { session, handle, viewContext } = raw;
    const current = currentOf();

    // K-06：先验生命周期与 freshness，再查映射；不读正文、不扣次数。
    const expansion = expandCatalog({ session, current, handle });

    const prepared = prepareInitialKnowledge({
      session: expansion.nextSession,
      current,
      viewContext
    });

    return deepFreeze({
      expansion: {
        nextSession: expansion.nextSession,
        catalogView: expansion.catalogView,
        modelResult: expansion.modelResult,
        audit: expansion.audit
      },
      coreResult: {
        knowledgeView: prepared.knowledgeView,
        admission: prepared.admission,
        audit: prepared.audit
      },
      modelCatalog: modelCatalogOf(expansion.nextSession)
    });
  }

  /**
   * 读取一个已发布叶句柄。
   *
   * 返回 K-07 的五个键**原样**，外加一个 `modelCatalog`（取自**后继**会话：read 会推进
   * `currentViewSeq`，下一次投影的目录来源必须与新的目录视图号同源）。
   *
   * `modelResult` 是无正文回执：`available` 时也只有 `handle`/`sourceRef`/`precision`。
   * 正文只在 `knowledgeView` 里，且只来自同一次装配。本模块没有、也不会提供
   * 「把某份 `modelResult` 的正文传进来」的口子——入参是封闭键集合，没有 `text`。
   */
  function read(raw) {
    assertClosedInput(raw, OPERATION_KEYS);
    const { session, handle, viewContext } = raw;
    const current = currentOf();

    const result = readKnowledge({ session, current, handle, viewContext });

    return deepFreeze({
      nextSession: result.nextSession,
      modelResult: result.modelResult,
      knowledgeView: result.knowledgeView,
      admission: result.admission,
      audit: result.audit,
      modelCatalog: modelCatalogOf(result.nextSession)
    });
  }

  /**
   * 解析 `ready` 里的最终选择：句柄 → 内部 canonical ID。
   *
   * 只接受**已经 `sealed`** 的会话（K-08 的合同）：本模块不 seal、不 reopen、不重放保护。
   * 返回 `{picks,selectionAudit}` 原样：`picks` 是内部 `candidateId`，`selectionAudit` 是
   * 宿主私产（模型理由只留在 `modelReason` 里，绝不进最终装配）。
   */
  function resolvePicks(raw) {
    assertClosedInput(raw, RESOLVE_KEYS);
    const { session, picks } = raw;
    const current = currentOf();

    return resolveSelections({ session, current, picks });
  }

  /**
   * 现取一次权威，复核这份会话是否还对得上当前世界。
   *
   * K-05 的合同是「成功返回 `undefined`，失败抛 typed stale」；这里**原样**返回它的值，
   * 不翻译成 `true`/`false`。驱动器的合同明确写着「任何非 `undefined` 的返回值都是接头
   * 错误」——一个把 `undefined` 包装成 `true` 的适配层会立刻被那条规则判死，而更糟的是
   * 让「检查通过」变成一个可以被伪造的布尔值。
   */
  function assertFresh(raw) {
    assertClosedInput(raw, FRESHNESS_KEYS);
    const current = currentOf();
    return assertKnowledgeFresh({ session: raw.session, current });
  }

  return Object.freeze({
    protocol: PROTOCOL,
    publishCatalog,
    expand,
    read,
    resolvePicks,
    assertFresh
  });
}

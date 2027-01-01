import { ContractError } from './validate.mjs';
import { contentHashOf } from './authoring.mjs';
import { assertContextEnvelope, createContextIndex } from './context-tools.mjs';
import { CONTENT_RATINGS, decideDisclosure, disclosureEvidenceOf } from './context-disclosure.mjs';
import { ctxState } from './context-state.mjs';

/**
 * K-01：**静态导航编译器**（按原设计恢复版）。
 *
 * 把作者手写的「导航 manifest」编译成可查询结构 + 三个确定性内容戳，供 K-04 做运行时安全投影、
 * K-05 做 freshness 配对。**本卡是纯编译，不接运行。**
 *
 * ## 为什么是这一版（而不是上一版）
 *
 * 上一版把 manifest 写成"形状由实现者定义"，结果丢掉了原设计的四条关键合同：
 * 版本化壳、`parentId` 树、**full/partial 两张独立的整卡**、七种目录 kind；长度也从
 * 48/160 漂成 80/240。这不是编译器的自由发挥空间——**partial 卡必须能独立于 full 卡**
 * 描述分类、位置、顺序与文案，否则披露降级时只能"借用 full 的文案"，也就是泄露
 * full 场景才该出现的信息。这一版把那张合同恢复回来。
 *
 * ## 三条不可让步的性质
 *
 * 1. **只保存引用，绝不复制正文。** `compiled` 里没有 `text` / `partialText` 字段；
 *    正文只在算 `indexDigest` 时被读一次（进哈希，不进产物）。
 * 2. **`label` / `about` 必须作者手写。** 本模块不生成任何文案。full 卡与 partial 卡
 *    各自写各自的，编译器不检查"是否一致"、更不互相复制。
 * 3. **摘要不是 revision 计数器。** `revision` 只是作者标识（设计 :136 明说"不授予权限、
 *    不能只比较人工 revision 字符串"）。真正的配对证据是三个内容戳（见下）。
 *
 * ## 三个戳（K-04/K-05 的配对证据，口径固定）
 *
 * ```text
 * normalizedIndex  = createContextIndex(index)          // 索引合同的唯一规范化入口
 * indexDigest      = knowledgeResourceDigest(normalizedIndex)
 * navigationDigest = knowledgeResourceDigest(compiled.navigation)
 * digest           = knowledgeResourceDigest({catalogVersion, indexDigest, navigationDigest})
 * ```
 *
 * `indexDigest` 覆盖**完整规范化 index**（含未登记条目与全部正文/披露坐标）：
 * 导航与正文必须原子替换，不能"新版导航搭旧版正文继续发句柄"。
 * `navigationDigest` 覆盖**规范化后的导航声明**（含作者声明顺序）。
 *
 * ## 结构
 *
 * ```text
 * 主题货架 (parentId: null, depth 1)
 *   └─ 子货架 (depth 2)
 * ```
 *
 * 深度上限 2。叶不是"树节点"——叶通过卡片的 `shelfId` 挂在某个货架上，
 * 所以不存在"根直属叶"（`shelfId` 不允许 null）。
 *
 * ## 静态上限不等于运行时可见容量
 *
 * 设计 §3.3 的组织容量示例是 **16 主题 × 16 子主题 × 24 叶 = 6144 个叶位**。
 * 这里的静态上限（2048 货架 / 16384 叶）只挡"明显不是内容包的东西"，
 * **不**充当运行时可见目录容量——根 16 / 展开 24 是 K-04 的披露后约束，两回事。
 *
 * ## 它**不**做什么
 *
 * 不接运行、不调用模型、不按玩家关键词筛选、不做披露/权限判断、不截断任何字段
 * （超长/非法一律报错）、不证明 `about` 不剧透（那是作者审核，编译器无法证明语义）。
 */

/** 编译产物版本。 */
export const KNOWLEDGE_CATALOG_VERSION = 'knowledge-catalog-v1';

/** manifest 版本。**严格相等**，不做前缀匹配、不兼容隐式版本。 */
export const KNOWLEDGE_NAVIGATION_VERSION = 'knowledge-navigation-1';

/**
 * 目录卡的七种 kind —— 与 `src/context-tools.mjs` 的 `ENTRY_KINDS` 同一枚举。
 *
 * 这里**重复一份字面量**而不是 import：`ENTRY_KINDS` 是那边私有的，且本模块的职责是
 * "导航卡的分类"，与"索引条目的分类"是两个字段。重复的风险用测试钉住
 * （测试 19 用真实 `createContextIndex` 逐项探针，证明这七个就是索引接受的那七个）。
 */
export const KNOWLEDGE_CARD_KINDS = Object.freeze([
  'lore', 'place', 'npc', 'rule', 'memory', 'state', 'event'
]);

/**
 * 静态资源上限。
 *
 * - `labelMax` / `aboutMax`：**原设计的固定值**（设计 :140），不是可调参数。
 * - `maxShelves` / `maxEntries`：静态保护，用来挡"误把整个语料库当导航塞进来"。
 *   取值原则——**至少要容纳已约定的合法布局**（272 货架 / 6144 叶），因此给了
 *   2048 / 16384（约 7.5× / 2.7× 余量）。它们**不**是运行时可见目录容量。
 */
export const KNOWLEDGE_CATALOG_LIMITS = Object.freeze({
  maxShelfDepth: 2,
  maxShelves: 2048,
  maxEntries: 16384,
  maxIdLength: 128,
  maxPackageIdLength: 128,
  maxRevisionLength: 128,
  labelMax: 48,   // UTF-16 code units
  aboutMax: 160   // UTF-16 code units
});

const LIMITS = KNOWLEDGE_CATALOG_LIMITS;

/** 封闭字段集。未知键一律拒绝。 */
const NAVIGATION_KEYS = Object.freeze(['schemaVersion', 'packageId', 'revision', 'shelves', 'entries']);
const SHELF_KEYS = Object.freeze(['id', 'parentId', 'order', 'label', 'about']);
const ENTRY_KEYS_REQUIRED = Object.freeze(['entryId', 'full']);
const ENTRY_KEYS_OPTIONAL = Object.freeze(['partial']);
const CARD_KEYS = Object.freeze(['shelfId', 'order', 'kind', 'label', 'about']);
const PRECISIONS = Object.freeze(['full', 'partial']);

function fail(detail) {
  throw new ContractError('context_catalog_invalid', detail);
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
 * 校验一段有长度上限的文本：非空、不超长、**不做 trim 之类的静默改写**。
 *
 * 超长**必须报错**而不是截断：截断会把作者写的 "…请参阅完整条目" 变成半句话，
 * 而且"看起来编译成功"比"明确失败"难查得多。
 */
function checkText(value, { field, max }) {
  if (!isNonEmptyString(value)) fail(`${field}:empty`);
  if (value.length > max) fail(`${field}:too_long`);
  return value;
}

/** 封闭字段集。`path` 精确到下标，作者能一眼定位。 */
function checkKeys(object, allowed, path) {
  for (const key of Object.keys(object)) {
    if (!allowed.includes(key)) fail(`unknown_key:${path}.${key}`);
  }
}

/** `order`：必填，非负安全整数。 */
function checkOrder(value, path) {
  if (!Number.isSafeInteger(value) || value < 0) fail(`order:${path}`);
  return value;
}

/** 深冻结纯数据，**含 null 原型对象**（`Object.create(null)` 建的表也要冻上）。 */
function deepFreeze(value) {
  if (value === null || typeof value !== 'object') return value;
  if (Object.isFrozen(value)) return value;
  for (const key of Object.keys(value)) deepFreeze(value[key]);
  return Object.freeze(value);
}

/**
 * 建一个**无原型**字典。
 *
 * 动态 ID 直接当键时，普通 `{}` 会被 `__proto__` 这类名字改写原型：`table['__proto__'] = x`
 * 不创建自有键，而是设置原型；`constructor` / `toString` 之类则可能被继承键骗过
 * `in` 判断。无原型字典把"键"和"原型"彻底分开——ID 是任意合法字符串，不需要禁止任何名字。
 */
function emptyDict() {
  return Object.create(null);
}

/** 规范化 index，并建 id → 条目 的查询表（用 `Map`，与字典问题同源同解）。 */
function indexById(index) {
  // 索引合同的唯一权威是 `createContextIndex`：它校验 14 个字段、枚举、重复 id 并重建
  // 条目对象。这里**不**重写一遍，否则会做出第二份会漂移的索引合同。
  // 索引本身不合法时让它的错误（`context_tool_invalid`）原样冒出去——那是上游的合同错误，
  // 不是"导航编译失败"，把它改写成 catalog 错误会掩盖真正的来源。
  const normalized = createContextIndex(index);
  const byId = new Map();
  for (const entry of normalized) byId.set(entry.id, entry);
  return { normalized, byId };
}

/** 规范化一张精度卡：恰好五个键，值域固定。 */
function normalizeCard(raw, path) {
  if (!isPlainObject(raw)) fail(`card:${path}`);
  checkKeys(raw, CARD_KEYS, path);
  for (const key of CARD_KEYS) {
    if (!Object.hasOwn(raw, key)) fail(`card_missing:${path}.${key}`);
  }
  return {
    shelfId: checkText(raw.shelfId, { field: `card_shelf_id:${path}`, max: LIMITS.maxIdLength }),
    order: checkOrder(raw.order, path),
    kind: KNOWLEDGE_CARD_KINDS.includes(raw.kind) ? raw.kind : fail(`kind:${path}`),
    label: checkText(raw.label, { field: `card_label:${path}`, max: LIMITS.labelMax }),
    about: checkText(raw.about, { field: `card_about:${path}`, max: LIMITS.aboutMax })
  };
}

/** 规范化导航壳的**形状**（唯一性/树/引用在下一阶段）。 */
function normalizeNavigationShell(navigation) {
  if (!isPlainObject(navigation)) fail('navigation');
  checkKeys(navigation, NAVIGATION_KEYS, 'navigation');
  for (const key of NAVIGATION_KEYS) {
    if (!Object.hasOwn(navigation, key)) fail(`navigation_missing:${key}`);
  }

  if (navigation.schemaVersion !== KNOWLEDGE_NAVIGATION_VERSION) fail('schema_version');
  const packageId = checkText(navigation.packageId, {
    field: 'package_id', max: LIMITS.maxPackageIdLength
  });
  const revision = checkText(navigation.revision, {
    field: 'revision', max: LIMITS.maxRevisionLength
  });

  if (!Array.isArray(navigation.shelves)) fail('shelves');
  if (!Array.isArray(navigation.entries)) fail('entries');
  if (navigation.shelves.length > LIMITS.maxShelves) fail('shelves:too_many');
  if (navigation.entries.length > LIMITS.maxEntries) fail('entries:too_many');

  const shelves = navigation.shelves.map((raw, position) => {
    const path = `shelves[${position}]`;
    if (!isPlainObject(raw)) fail(path);
    checkKeys(raw, SHELF_KEYS, path);
    for (const key of SHELF_KEYS) {
      if (!Object.hasOwn(raw, key)) fail(`shelf_missing:${path}.${key}`);
    }
    const id = checkText(raw.id, { field: `shelf_id:${path}`, max: LIMITS.maxIdLength });
    // `parentId` 必须**显式**给出：null = 根主题货架；字符串 = 父货架 id。
    // "忘了写" 与 "就是根" 是两件事，不允许一条缺省规则把它们混在一起。
    if (raw.parentId !== null && !isNonEmptyString(raw.parentId)) fail(`parent_id:${id}`);
    if (isNonEmptyString(raw.parentId) && raw.parentId.length > LIMITS.maxIdLength) fail(`parent_id:${id}`);
    return {
      id,
      parentId: raw.parentId,
      order: checkOrder(raw.order, `shelf:${id}`),
      label: checkText(raw.label, { field: `shelf_label:${id}`, max: LIMITS.labelMax }),
      about: checkText(raw.about, { field: `shelf_about:${id}`, max: LIMITS.aboutMax })
    };
  });

  const entries = navigation.entries.map((raw, position) => {
    const path = `entries[${position}]`;
    if (!isPlainObject(raw)) fail(path);
    checkKeys(raw, [...ENTRY_KEYS_REQUIRED, ...ENTRY_KEYS_OPTIONAL], path);
    for (const key of ENTRY_KEYS_REQUIRED) {
      if (!Object.hasOwn(raw, key)) fail(`entry_missing:${path}.${key}`);
    }
    const entryId = checkText(raw.entryId, { field: `entry_id:${path}`, max: LIMITS.maxIdLength });

    const entry = { entryId, full: normalizeCard(raw.full, `${path}.full`) };
    // `partial` **可选**：缺省表示"这张叶没有可发布的 partial 元数据"。
    // 显式 `null` 或残缺卡都不算缺省——那会让人分不清"没有"和"有但没写完"。
    if (Object.hasOwn(raw, 'partial')) {
      entry.partial = normalizeCard(raw.partial, `${path}.partial`);
    }
    return entry;
  });

  return { packageId, revision, shelves, entries };
}

/**
 * 解树：唯一性、父引用存在、无环、深度 ≤ 2；并解析每张卡的 `shelfId` 引用。
 *
 * 用 `Map` 建 id → 货架，动态 ID 不经过对象键。
 */
function resolveStructure(shelves, entries, indexEntries) {
  const shelfById = new Map();
  for (const shelf of shelves) {
    if (shelfById.has(shelf.id)) fail(`duplicate_shelf_id:${shelf.id}`);
    shelfById.set(shelf.id, shelf);
  }

  const seenEntries = new Set();
  for (const entry of entries) {
    if (seenEntries.has(entry.entryId)) fail(`duplicate_entry_id:${entry.entryId}`);
    seenEntries.add(entry.entryId);
    if (!indexEntries.has(entry.entryId)) fail(`dangling_entry_ref:${entry.entryId}`);
    for (const precision of PRECISIONS) {
      const card = entry[precision];
      if (card === undefined) continue;
      if (!shelfById.has(card.shelfId)) {
        fail(`dangling_shelf_ref:${entry.entryId}.${precision}->${card.shelfId}`);
      }
    }
  }

  // 深度与环：沿 parentId 往上走。走过头 = 太深；走回自己 = 有环。
  const depthOf = new Map();
  for (const shelf of shelves) {
    let current = shelf;
    let depth = 1;
    const seen = new Set([shelf.id]);
    while (current.parentId !== null) {
      if (!shelfById.has(current.parentId)) {
        fail(`dangling_parent_ref:${current.id}->${current.parentId}`);
      }
      if (seen.has(current.parentId)) fail(`cycle:${shelf.id}`);
      seen.add(current.parentId);
      current = shelfById.get(current.parentId);
      depth += 1;
      if (depth > LIMITS.maxShelfDepth) fail(`depth:${shelf.id}`);
    }
    depthOf.set(shelf.id, depth);
  }

  const rootShelfIds = shelves.filter((shelf) => shelf.parentId === null).map((shelf) => shelf.id);
  const shelfIdsByParent = emptyDict();
  for (const shelf of shelves) {
    if (shelf.parentId === null) continue;
    if (!Object.hasOwn(shelfIdsByParent, shelf.parentId)) shelfIdsByParent[shelf.parentId] = [];
    shelfIdsByParent[shelf.parentId].push(shelf.id);
  }

  return { shelfById, depthOf, rootShelfIds, shelfIdsByParent };
}

/**
 * 编译。
 *
 * @param {object} input
 * @param {Array} input.index       完整正文索引（`createContextIndex` 的输入）
 * @param {object} input.navigation 作者手写的导航 manifest（**独立于 index**）
 * @returns {{ compiled: object, authorDiagnostics: Array }}
 */
export function compileKnowledgeCatalog({ index, navigation } = {}) {
  const { normalized, byId: indexEntries } = indexById(index);
  const { packageId, revision, shelves, entries } = normalizeNavigationShell(navigation);
  const { shelfById, depthOf, rootShelfIds, shelfIdsByParent } = resolveStructure(
    shelves, entries, indexEntries
  );

  // **声明顺序**就是 `compiled.navigation` 的顺序：它是末级稳定决胜材料，
  // 因此这里**不排序**（排序会抹掉作者用来区分同 order 卡片的意图）。
  const navigationOut = {
    schemaVersion: KNOWLEDGE_NAVIGATION_VERSION,
    packageId,
    revision,
    shelves: shelves.map((shelf) => ({
      id: shelf.id,
      parentId: shelf.parentId,
      order: shelf.order,
      label: shelf.label,
      about: shelf.about
    })),
    entries: entries.map((entry) => {
      const out = {
        entryId: entry.entryId,
        full: { ...entry.full }
      };
      // 关键：**缺省时完全不加这个键**。写成 `partial: undefined` 会被 canonicalJson 判成
      // 非 JSON 值，也会让"没有 partial"与"有 partial"在序列化上变得难以区分。
      if (entry.partial !== undefined) out.partial = { ...entry.partial };
      return out;
    })
  };

  // --- 三个戳 ---------------------------------------------------------------
  const indexDigest = contentHashOf(normalized);
  const navigationDigest = contentHashOf(navigationOut);
  const digest = contentHashOf({
    catalogVersion: KNOWLEDGE_CATALOG_VERSION,
    indexDigest,
    navigationDigest
  });

  // --- 查询表（私有派生数据；无原型字典，动态 ID 不会改写原型） -----------------
  const shelfByIdDict = emptyDict();
  for (const shelf of navigationOut.shelves) shelfByIdDict[shelf.id] = shelf;
  const entryByIdDict = emptyDict();
  for (const entry of navigationOut.entries) entryByIdDict[entry.entryId] = entry;

  const entryIdsByPrecision = emptyDict();
  for (const precision of PRECISIONS) entryIdsByPrecision[precision] = emptyDict();
  for (const entry of navigationOut.entries) {
    for (const precision of PRECISIONS) {
      const card = entry[precision];
      if (card === undefined) continue;
      const table = entryIdsByPrecision[precision];
      if (!Object.hasOwn(table, card.shelfId)) table[card.shelfId] = [];
      table[card.shelfId].push(entry.entryId);
    }
  }

  const compiled = deepFreeze({
    catalogVersion: KNOWLEDGE_CATALOG_VERSION,
    navigation: navigationOut,
    indexDigest,
    navigationDigest,
    digest,
    maxShelfDepth: LIMITS.maxShelfDepth,
    counts: { shelves: shelves.length, entries: entries.length },
    // 这里**不**再套一层 `deepFreeze`：外层这一次会递归冻结所有嵌套对象（包括
    // null 原型的字典）。变异测试证实内层那一次是冗余的——删掉它没有任何测试变红，
    // 因为外层已经覆盖。留两层只会让人以为"里面有独立的一道冻结"。
    lookup: {
      shelfById: shelfByIdDict,
      entryById: entryByIdDict,
      shelfIdsByParent,
      rootShelfIds,
      entryIdsByShelf: entryIdsByPrecision
    }
  });

  // --- 作者侧诊断：index 里有、导航里没有的条目。**不报错**（纯检索条目是合法的）---
  const referenced = new Set(entries.map((entry) => entry.entryId));
  const authorDiagnostics = [...indexEntries.keys()]
    .filter((entryId) => !referenced.has(entryId))
    .sort()
    .map((entryId) => ({ code: 'unregistered_index_entry', entryId }));

  return { compiled, authorDiagnostics };
}

/**
 * 资源摘要的**唯一入口**：后续卡（K-04 配对、K-05 freshness、K-07 读取）必须用这个入口
 * 摘要同一份规范化资源，不能各写一份不兼容的 hash——那会让"同一个内容算两个摘要"
 * 变成两套失效判断。语义与 `contentHashOf` 完全一致（键升序、数组保序、无空白的 SHA-256）。
 */
export function knowledgeResourceDigest(value) {
  return contentHashOf(value);
}

// =============================================================================
// K-04：运行时安全目录投影
// =============================================================================
//
// 编译（上面）回答"作者写了什么"；投影（下面）回答"**现在**这个观察者能看到什么"。
// 两者严格分开：编译器不看 state、不看玩家、不看评级；投影不重写任何编译合同。
//
// 这一层的输出分成两半，且**永远**分成两半：
//
//   safeNodes        可以拿去给模型看的三个字段卡片（kind/label/about），**还没有 handle**
//   privateDecisions 只有宿主能看的东西：canonical ID、precision、资源戳、披露证据
//
// 中间那道墙不是"注意不要泄露"，而是**结构上**没有可泄露的东西：
// `safeNodes` 里的每一项都只有 `kind` / `label` / `about` 三个键，没有别的字段可放 ID。
// 句柄由 K-05/K-06 分配，本函数**不生成**任何 handle，也不返回 body/正文。

/** 投影结果的公开卡片字段——**只有这三个**。 */
const SAFE_NODE_KEYS = Object.freeze(['kind', 'label', 'about']);

/** 条目的私有状态。`eligible` 只表示"当前有可发布投影"，不代表它必定在本页。 */
const ENTRY_STATUSES = Object.freeze([
  'eligible',
  'disclosure_denied',
  'partial_metadata_missing',
  'partial_text_missing',
  'scene_unavailable',
  'scene_dark'
]);

/**
 * 容量：**披露后**的可见卡片数，不是全包静态数。
 *
 * 与 K-01 的 `maxShelves`/`maxEntries` 是两种完全不同的东西：
 * 那是"别把整个语料库塞进导航"，这是"一页最多给模型看多少张卡"。
 * 前者 2048/16384，后者 16/24——数字量级差两个数量级，正因为它们不是一回事。
 */
const PROJECTION_CAPACITY = Object.freeze({
  rootCards: 16,
  containerCards: 24
});

/** 投影层接受的顶层参数（**封闭**：query/input/slot/source/authorized/budget 一律拒绝）。 */
const PROJECTION_INPUT_KEYS = Object.freeze([
  'compiled', 'index', 'state', 'envelope', 'observerId', 'ratingLimit', 'permissions', 'parentId'
]);

function failCatalog(detail) {
  throw new ContractError('context_catalog_invalid', detail);
}

/** 规范 sha256 形状（三个戳都用它）。 */
function isDigest(value) {
  return typeof value === 'string' && /^sha256:[a-f0-9]{64}$/.test(value);
}

function isNonEmptyStringStrict(value) {
  return typeof value === 'string' && value.length > 0;
}

function isPlainObjectStrict(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/**
 * 交接字段校验：只验**本函数要消费**的那些。
 *
 * 不重跑编译器的树/精度卡校验——那是 K-01 的职责，重复一遍只会做出第二份会漂移的规则。
 * 这里只回答"我拿到的是不是一个能用的编译快照"。
 */
function assertCompiledShape(compiled) {
  if (!isPlainObjectStrict(compiled)) failCatalog('compiled');
  if (compiled.catalogVersion !== KNOWLEDGE_CATALOG_VERSION) failCatalog('compiled');

  const { navigation } = compiled;
  if (!isPlainObjectStrict(navigation)) failCatalog('compiled');
  if (navigation.schemaVersion !== KNOWLEDGE_NAVIGATION_VERSION) failCatalog('compiled');
  if (!isNonEmptyStringStrict(navigation.packageId)) failCatalog('compiled');
  if (!isNonEmptyStringStrict(navigation.revision)) failCatalog('compiled');
  if (!Array.isArray(navigation.shelves)) failCatalog('compiled');
  if (!Array.isArray(navigation.entries)) failCatalog('compiled');

  for (const digestKey of ['indexDigest', 'navigationDigest', 'digest']) {
    if (!isDigest(compiled[digestKey])) failCatalog('compiled');
  }

  // 货架与条目的关键字段（只读到本函数要用的深度）。
  for (const shelf of navigation.shelves) {
    if (!isPlainObjectStrict(shelf)) failCatalog('compiled');
    if (!isNonEmptyStringStrict(shelf.id)) failCatalog('compiled');
    if (shelf.parentId !== null && !isNonEmptyStringStrict(shelf.parentId)) failCatalog('compiled');
    if (!Number.isSafeInteger(shelf.order) || shelf.order < 0) failCatalog('compiled');
    if (!isNonEmptyStringStrict(shelf.label) || !isNonEmptyStringStrict(shelf.about)) failCatalog('compiled');
  }
  for (const entry of navigation.entries) {
    if (!isPlainObjectStrict(entry)) failCatalog('compiled');
    if (!isNonEmptyStringStrict(entry.entryId)) failCatalog('compiled');
    if (!isPlainObjectStrict(entry.full)) failCatalog('compiled');
    if (entry.partial !== undefined && !isPlainObjectStrict(entry.partial)) failCatalog('compiled');
  }
}

/** 一张精度卡的可投影字段。`kind` 必须来自本次**选中**的卡，不从 full 回填。 */
function cardFields(card, path) {
  const { shelfId, order, kind, label, about } = card;
  if (!isNonEmptyStringStrict(shelfId)) failCatalog(path);
  if (!Number.isSafeInteger(order) || order < 0) failCatalog(path);
  if (!KNOWLEDGE_CARD_KINDS.includes(kind)) failCatalog(path);
  if (!isNonEmptyStringStrict(label) || !isNonEmptyStringStrict(about)) failCatalog(path);
  return { shelfId, order, kind, label, about };
}

/**
 * 排序：`order` 升序 → 安全 `label` 的 UTF-16 码元序 → 稳定声明序号。
 *
 * **不用 `localeCompare`**：它会引入机器 locale 差异，同一个包在两台机器上排不同顺序，
 * 而顺序会变成句柄分配的依据。JS 的 `<` 比较字符串就是逐 UTF-16 码元比较，正是要的口径。
 */
function compareCards(left, right) {
  if (left.order !== right.order) return left.order - right.order;
  if (left.label !== right.label) return left.label < right.label ? -1 : 1;
  return left.stableIndex - right.stableIndex;
}

/**
 * K-04：把静态导航投影成一页可发布元数据。
 *
 * 同步纯函数。`{safeNodes, privateDecisions}`；失败抛 `ContractError`，**绝不**返回
 * "成功 + errors 数组"，也绝不把技术失败降级成 `unavailable` 或空目录。
 *
 * @param {object} input 见 `PROJECTION_INPUT_KEYS`；顶层字段封闭。
 * @returns {{ safeNodes: Array, privateDecisions: object }}
 */
export function projectCatalog(input) {
  // --- 1. 顶层形状（封闭字段）-------------------------------------------------
  if (!isPlainObjectStrict(input)) failCatalog('input');
  for (const key of Object.keys(input)) {
    if (!PROJECTION_INPUT_KEYS.includes(key)) failCatalog('input');
  }
  for (const key of PROJECTION_INPUT_KEYS) {
    // `parentId` 可省略；其余全必填。
    if (key === 'parentId') continue;
    if (!Object.hasOwn(input, key)) failCatalog('input');
  }

  const { compiled, index, state, envelope, observerId, ratingLimit, permissions } = input;

  // --- 2. 编译快照形状 --------------------------------------------------------
  assertCompiledShape(compiled);

  // --- 3. 绑定：envelope 校验 + observer 必须就是 actor -------------------------
  const normalizedEnvelope = assertContextEnvelope(state, envelope);

  if (!isNonEmptyStringStrict(observerId)) failCatalog('observer');
  if (observerId !== normalizedEnvelope.actorId) {
    // 与 `ctxState` 的既有口径一致：形状对但身份不符是 binding 错误，
    // 不是 catalog 错误——"你在冒充别人"和"你的请求格式坏了"不是一类事。
    throw new ContractError('binding_invalid', 'actorId');
  }

  // --- 4. 分级与权限 ----------------------------------------------------------
  if (!CONTENT_RATINGS.includes(ratingLimit)) {
    throw new ContractError('context_disclosure_invalid', 'ratingLimit');
  }
  if (!Array.isArray(permissions)) {
    throw new ContractError('context_disclosure_invalid', 'permissions');
  }
  for (const entry of permissions) {
    if (!isNonEmptyStringStrict(entry)) {
      throw new ContractError('context_disclosure_invalid', 'permissions');
    }
  }

  // 真实信念证据。**不能**用 `decideDisclosures([])` 代替——空数组会直接返回 `[]`，
  // 于是 options 的形状完全没被校验，等于跳过了这一层。
  const evidence = disclosureEvidenceOf(state, observerId);

  // --- 5. 资源配对：index / navigation / composite 三个戳都要对上 ----------------
  const normalizedIndex = createContextIndex(index);
  if (knowledgeResourceDigest(normalizedIndex) !== compiled.indexDigest) {
    failCatalog('resources');
  }
  if (knowledgeResourceDigest(compiled.navigation) !== compiled.navigationDigest) {
    failCatalog('resources');
  }
  if (knowledgeResourceDigest({
    catalogVersion: compiled.catalogVersion,
    indexDigest: compiled.indexDigest,
    navigationDigest: compiled.navigationDigest
  }) !== compiled.digest) {
    failCatalog('resources');
  }

  const { navigation } = compiled;
  const indexById = new Map();
  for (const entry of normalizedIndex) indexById.set(entry.id, entry);

  // 货架查询表（用 Map，动态 ID 不经过对象键——与 K-01 的 P1-3 同源同解）。
  const shelfById = new Map();
  const shelfOrder = new Map();
  navigation.shelves.forEach((shelf, position) => {
    shelfById.set(shelf.id, shelf);
    shelfOrder.set(shelf.id, position);
  });
  const childShelfIdsOf = new Map();
  for (const shelf of navigation.shelves) {
    if (shelf.parentId === null) continue;
    if (!shelfById.has(shelf.parentId)) failCatalog('compiled');
    if (!childShelfIdsOf.has(shelf.parentId)) childShelfIdsOf.set(shelf.parentId, []);
    childShelfIdsOf.get(shelf.parentId).push(shelf.id);
  }

  // --- 6. parentId 作用域 -----------------------------------------------------
  // 省略与显式 null 都表示根；**不接受**叶 ID 或模型 handle。
  const requestedParent = input.parentId === undefined ? null : input.parentId;
  if (requestedParent !== null) {
    if (!isNonEmptyStringStrict(requestedParent) || !shelfById.has(requestedParent)) {
      failCatalog('parentId');
    }
  }

  // --- 7. 逐叶：披露 → 选卡 → 场景 -------------------------------------------
  //
  // 场景查询按 placeId 缓存，**只活在这一次同步调用里**（没有跨回合缓存）。
  const placeStateCache = new Map();
  const sceneGate = (placeId) => {
    if (!placeStateCache.has(placeId)) {
      // 真实 `ctxState`：异地返回 `view:null`，当前地点则实际构造可见视图（含 lit）。
      placeStateCache.set(placeId, ctxState({
        state, envelope, observerId, kind: 'place', id: placeId
      }));
    }
    return placeStateCache.get(placeId);
  };

  /** 已登记的条目 → 一条私有记录 + 可能的一张可投影卡。 */
  const decisions = [];
  /** shelfId → 该货架下的 eligible 叶（已带选中卡）。 */
  const eligibleByShelf = new Map();

  navigation.entries.forEach((navEntry, position) => {
    const stableIndex = navigation.shelves.length + position;
    const { entryId } = navEntry;

    // 编译器保证"导航里的 entryId 在 index 里存在"；这里再确认一次，是因为
    // 上游可能传来一份**结构被替换过**的 compiled（三个戳会先拦住，这是第二道）。
    const indexEntry = indexById.get(entryId);
    if (indexEntry === undefined) failCatalog('compiled');

    // (1) 披露：candidate **只**由 index 的披露坐标构成。
    //     绝不用导航里的 label/about/kind 推断可知性——那是作者的展示文案，不是知识属性。
    const candidate = { id: indexEntry.id, knowledgeClass: indexEntry.knowledgeClass, rating: indexEntry.rating };
    if (indexEntry.subject !== undefined) candidate.subject = indexEntry.subject;
    if (indexEntry.predicate !== undefined) candidate.predicate = indexEntry.predicate;
    if (indexEntry.refId !== undefined) candidate.refId = indexEntry.refId;

    const disclosure = decideDisclosure(candidate, {
      observerId, ratingLimit, beliefs: evidence.beliefs, permissions
    });

    const record = { entryId, disclosure, status: 'disclosure_denied' };

    if (disclosure.allowed !== true) {
      // (2) 被拒：**不再**查场景、不补元数据——多查一次就多一次侧信道。
      decisions.push(record);
      return;
    }

    // (3) 按披露决定的精度选整卡。
    let card;
    if (disclosure.precision === 'full') {
      card = navEntry.full;
    } else if (disclosure.precision === 'partial') {
      // partial 必须有**自己的**整卡；缺了就承认缺，**绝不**回退 full——
      // 回退等于把"只知道传闻"的场景升级成"完全获知"，是泄露而不是兼容。
      if (navEntry.partial === undefined) {
        record.status = 'partial_metadata_missing';
        decisions.push(record);
        return;
      }
      // partialText 的存在性由索引提供：缺它就是"没有可发布的二手投影"。
      //
      // 用 `Object.hasOwn` 而不是读值：规格 §2.6 要求的是**存在性**检查，
      // 而且 `createContextIndex` 只在 `partialText !== undefined` 时才写这个键，
      // 所以"有自有键"与"有合法投影"是同一件事。读值没有任何用处——
      // 正文既不进产物、也不参与任何判断。
      if (!Object.hasOwn(indexEntry, 'partialText')) {
        record.status = 'partial_text_missing';
        decisions.push(record);
        return;
      }
      card = navEntry.partial;
    } else {
      // `allowed:true` 却给了 `none` 精度 —— decideDisclosure 不会这样返回；
      // 若真出现，说明上游的披露模块变了，按交接缺损处理而不是猜。
      failCatalog('compiled');
    }

    const fields = cardFields(card, 'compiled');

    // (4) 场景门：**只对带 placeId 的条目**。
    //     普通 lore 不受当前地点/光照限制——否则"在别处学到的知识"永远进不了目录。
    if (indexEntry.placeId !== undefined) {
      const placeState = sceneGate(indexEntry.placeId);
      if (placeState.view === null) {
        record.status = 'scene_unavailable';
        decisions.push(record);
        return;
      }
      if (placeState.id !== indexEntry.placeId || placeState.view.id !== indexEntry.placeId) {
        // ctxState 的 id 回显与本条目绑定的地点不一致：当成不可见，不当成"另一个地点"。
        record.status = 'scene_unavailable';
        decisions.push(record);
        return;
      }
      if (placeState.view.lit !== true) {
        // `disclosure.allowed:true` 不能代替 `lit`：看得见和看得清是两件事。
        record.status = 'scene_dark';
        decisions.push(record);
        return;
      }
    }

    record.status = 'eligible';
    decisions.push(record);

    const bucket = eligibleByShelf.get(fields.shelfId);
    const item = {
      nodeKind: 'entry',
      canonicalId: entryId,
      precision: disclosure.precision,
      card: fields,
      order: fields.order,
      label: fields.label,
      stableIndex
    };
    if (bucket === undefined) eligibleByShelf.set(fields.shelfId, [item]);
    else bucket.push(item);
  });

  // --- 8. 裁空：自下而上判定"非空" --------------------------------------------
  //
  // 货架非空 ⟺ 有 eligible 直属叶 **或** 有非空子货架。
  // 关键：只看**已过滤**的结果——不看原始 children 数、不看隐藏条目数、
  // 不看 full 的静态位置。否则"这里有隐藏项"会从结构本身泄露出去。
  const nonEmptyShelves = new Set();
  const shelfDepthOf = new Map();
  const depthOfShelf = (shelfId) => {
    if (shelfDepthOf.has(shelfId)) return shelfDepthOf.get(shelfId);
    let depth = 1;
    let current = shelfById.get(shelfId);
    while (current !== undefined && current.parentId !== null) {
      depth += 1;
      current = shelfById.get(current.parentId);
      if (depth > 64) break; // 编译器保证无环；这里只是防死循环的兜底
    }
    shelfDepthOf.set(shelfId, depth);
    return depth;
  };
  // 深度 2 的货架没有子货架（编译器限制），所以按深度降序遍历就是自下而上。
  const shelvesByDepthDesc = [...navigation.shelves].sort((left, right) => (
    depthOfShelf(right.id) - depthOfShelf(left.id)
  ));
  for (const shelf of shelvesByDepthDesc) {
    const hasOwn = (eligibleByShelf.get(shelf.id) || []).length > 0;
    const hasChild = (childShelfIdsOf.get(shelf.id) || []).some((childId) => nonEmptyShelves.has(childId));
    if (hasOwn || hasChild) nonEmptyShelves.add(shelf.id);
  }

  // --- 9. 容量预检：先过滤，再数；超限整体失败，不截断 -------------------------
  //
  // **全安全树预检**（不是"只查这一页"）：一个注定无法按约定容量展开的货架，
  // 当前这棵树整体就是不可发布的，先发布它的父级只会让模型撞上一堵后面的墙。
  const rootShelfIds = navigation.shelves
    .filter((shelf) => shelf.parentId === null && nonEmptyShelves.has(shelf.id))
    .map((shelf) => shelf.id);
  if (rootShelfIds.length > PROJECTION_CAPACITY.rootCards) {
    throw new ContractError('rph_planning_limit', 'catalog_capacity');
  }
  for (const shelf of navigation.shelves) {
    if (!nonEmptyShelves.has(shelf.id)) continue;
    const own = (eligibleByShelf.get(shelf.id) || []).length;
    const children = (childShelfIdsOf.get(shelf.id) || [])
      .filter((childId) => nonEmptyShelves.has(childId)).length;
    // 直属叶与非空子货架**合并成一个集合**计数——它们在同一页里抢同一份注意力，
    // 分成两套额度会让"24 张卡"变成"24 张叶 + 24 个货架"。
    if (own + children > PROJECTION_CAPACITY.containerCards) {
      throw new ContractError('rph_planning_limit', 'catalog_capacity');
    }
  }

  // --- 10. 只输出 parentId 所指容器的**直接孩子** ------------------------------
  const visibleCards = [];
  if (requestedParent === null) {
    // 根：只有非空主题货架（v1 不支持根直属叶）。
    for (const shelfId of rootShelfIds) {
      const shelf = shelfById.get(shelfId);
      visibleCards.push({
        nodeKind: 'shelf',
        canonicalId: shelfId,
        card: { kind: 'shelf', label: shelf.label, about: shelf.about },
        order: shelf.order,
        label: shelf.label,
        stableIndex: shelfOrder.get(shelfId)
      });
    }
  } else {
    for (const item of eligibleByShelf.get(requestedParent) || []) visibleCards.push(item);
    for (const childId of childShelfIdsOf.get(requestedParent) || []) {
      if (!nonEmptyShelves.has(childId)) continue;
      const shelf = shelfById.get(childId);
      visibleCards.push({
        nodeKind: 'shelf',
        canonicalId: childId,
        card: { kind: 'shelf', label: shelf.label, about: shelf.about },
        order: shelf.order,
        label: shelf.label,
        stableIndex: shelfOrder.get(childId)
      });
    }
  }

  visibleCards.sort(compareCards);

  // --- 11. 组装：公开侧只有三字段，私有侧才有 ID/精度/戳 -----------------------
  //
  // `nodeIndex` 就是**本次返回**的数组位置，每项重新连续编号——它不是一个 handle，
  // 也不跨调用稳定。增加隐藏条目不会给公开卡片留下序号空洞。
  const safeNodes = visibleCards.map((item) => ({
    kind: item.card.kind,
    label: item.card.label,
    about: item.card.about
  }));

  const bindings = visibleCards.map((item, nodeIndex) => {
    const binding = {
      nodeIndex,
      nodeKind: item.nodeKind,
      canonicalId: item.canonicalId,
      // 私有投影摘要：**只含本次选中的那张卡**，绝不把未选中精度的字段混进来。
      metadataDigest: knowledgeResourceDigest(item.nodeKind === 'shelf'
        ? {
          nodeKind: 'shelf',
          canonicalId: item.canonicalId,
          parentId: shelfById.get(item.canonicalId).parentId,
          order: item.order,
          kind: 'shelf',
          label: item.label,
          about: item.card.about
        }
        : {
          nodeKind: 'entry',
          canonicalId: item.canonicalId,
          precision: item.precision,
          shelfId: item.card.shelfId,
          order: item.order,
          kind: item.card.kind,
          label: item.label,
          about: item.card.about
        })
    };
    if (item.nodeKind === 'entry') binding.precision = item.precision;
    return binding;
  });

  // 私有审计：**每个已登记条目各一条**，按导航声明顺序，与本次是否可见无关。
  // 这是"我判过它、结论是这个"的证据，不是模型目录的一部分。
  const privateEntries = decisions.map((record) => ({
    entryId: record.entryId,
    disclosure: {
      candidateId: record.disclosure.candidateId,
      observerId: record.disclosure.observerId,
      allowed: record.disclosure.allowed,
      precision: record.disclosure.precision,
      reason: record.disclosure.reason
    },
    status: record.status
  }));

  return {
    safeNodes,
    privateDecisions: {
      parentId: requestedParent,
      indexDigest: compiled.indexDigest,
      navigationDigest: compiled.navigationDigest,
      bindings,
      entries: privateEntries
    }
  };
}

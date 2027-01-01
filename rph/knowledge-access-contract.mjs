import { ContractError } from '../src/validate.mjs';

/**
 * K-02：**access 内层请求合同**。
 *
 * 只做一件事：把 `PlanningStep.kind === 'access'` 里那个 **request 内层对象**验证成一份
 * 独立、可安全交给下游的 DTO。**不接整个外层**，不解析 JSON 字符串，不认识 step-1 的
 * `{kind:'read', handle:...}`，也不兼容隐式版本。
 *
 * ## 为什么这一层必须存在
 *
 * 后续的会话层 / 读取网关（K-05～K-10）需要拿着 `catalogViewId` 与句柄去查"发布过没有、
 * 是不是当前页、有没有权限"。如果这层不先把**形状**钉死，那些判断就会混进一堆
 * "输入其实是字符串 / 其实是 `undefined` / 其实是稀疏数组"的分支，最后没人说得清
 * 某次失败到底是**请求不合法**还是**知识不可访问**。
 *
 * 所以这里的分工是刚性的：
 *
 * - **K-02 只判形状。** 形状合法就通过，不管这个句柄真不真、有没有发过、是不是越过权限。
 * - **真假与权限留给下游。** 越权、旧页、跨会话、未发布，都必须在下游按既有协议返回
 *   `unavailable` / `stale`，**不能**在这里被提前判成"请求格式错"。
 *
 * 这条分工不是风格问题：如果把"形状"和"业务"混在一层，模型侧就无法区分
 * "我发的东西格式错了（该改写法）"和"这个东西现在拿不到（该换目标）"。
 *
 * ## 唯一的错误
 *
 * 任何非法 DTO 都抛 `ContractError('rph_planning_invalid', 'output')`——**code 与 detail 恒定**。
 * 固定 detail 是**安全要求**而不是偷懒：报错信息会进日志、进遥测、也可能进模型可见的失败回执，
 * 所以它绝不能回显句柄、请求片段、私有 ID。一个恒定的 `output` 做不到泄露。
 *
 * ## 不做什么
 *
 * 不 import index / state / catalog / gateway / Controller / host / model；不读文件、环境、时钟、
 * 随机源；不持有全局计数器；不调用回调；不新增 status / operation / reason / 权限 / 生命周期字段；
 * 不冻结输入，也不修改输入。
 */

/** 唯一接受的协议版本。**严格相等**，不做前缀匹配、不做隐式版本。 */
const ACCESS_SCHEMA_VERSION = 'knowledge-access-1';

/** 四个必填键，顺序即输出顺序（固定，不随输入的键插入顺序变化）。 */
const REQUIRED_KEYS = Object.freeze(['schemaVersion', 'catalogViewId', 'read', 'expand']);

/**
 * 引用字符串的长度上界，单位是 **UTF-16 code units**（也就是 JavaScript 的 `String#length`）。
 *
 * 用 UTF-16 而不是"字符数"或 token：句柄是下游自己生成的 opaque 字符串，长度就是它自己的
 * 度量；用别的度量会让"看起来一样长"的两种输入在边界上分道扬镳。测试 A06/A07 用
 * 64 个双码元字符（= 128 code units）和一个 emoji 的 65 个副本（= 130）钉住这一点。
 */
const MAX_REFERENCE_LENGTH = 128;

/** 表示"这个自有属性不存在"。用独立哨兵而不是 `undefined`：`undefined` 是合法值的一种可能。 */
const MISSING = Symbol('missing');

/** 唯一的失败通道。detail 恒为 `'output'`，永不拼接输入内容。 */
function invalid() {
  return new ContractError('rph_planning_invalid', 'output');
}

/**
 * plain object：原型是 `Object.prototype` 或 `null`。
 *
 * 数组、函数、`Date`、`Map`、类实例、Promise、boxed string、`null`、`undefined` 全都不算——
 * 这里**不做任何自动转换**，也不尝试"尽量读出来"。
 */
function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  if (Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/**
 * 读一个"自有、可枚举、数据"属性的值；**从不触发 getter**。
 *
 * 三条都必须满足：
 * - 自有：不从原型链上兜（`toString` 之类的继承键不能被当字段）；
 * - 数据属性：`get`/`set` 一律拒绝，也**不去调用**它——调用一次就等于让不可信代码在我们的
 *   校验路径里跑一次，可能改状态、可能抛异常、可能返回不同值（TOCTOU）；
 * - 可枚举：非枚举附加键在 `Object.keys` 里看不见，却是真实存在的自有键，必须拒绝。
 */
function ownDataValue(object, key) {
  const descriptor = Object.getOwnPropertyDescriptor(object, key);
  if (descriptor === MISSING || descriptor === undefined) throw invalid();
  if (!Object.hasOwn(descriptor, 'value')) throw invalid(); // accessor：不调用，直接拒
  if (descriptor.enumerable !== true) throw invalid();
  return descriptor.value;
}

/**
 * 顶层对象必须**恰好**有那四个键：symbol 键、未知字符串键、非枚举附加键全部拒绝。
 *
 * `Reflect.ownKeys` 而不是 `Object.keys`：后者只看可枚举字符串键，会漏掉 symbol 与非枚举键，
 * 而这两种正是"看不见但真实存在"的典型藏法。
 */
function assertExactKeys(object) {
  for (const key of Reflect.ownKeys(object)) {
    if (typeof key === 'symbol') throw invalid();
    if (!REQUIRED_KEYS.includes(key)) throw invalid();
  }
}

/**
 * 把 `read` / `expand` 验成"密集、只有索引、元素是数据属性"的数组，并返回**新数组**。
 *
 * 拒绝四类：
 * - **批量**：`length > 1`。这一条**必须最先判**：一次 access 只做一个操作，任何多余的元素
 *   都是非法请求；而且如果先按下标遍历再判，一个 `new Array(4294967295)` 就能让校验路径
 *   空转几十亿次（实测：先判长度 0.17 ms 拒绝，不先判就会挂住）。这是**唯一**能低成本
 *   挡住这类输入的地方——`Reflect.ownKeys` 对稀疏数组是便宜的，按下标探测不是。
 * - **稀疏数组**：`[ , 'h']` 的 `length` 是 2 但只有 1 个自有索引。它序列化成 `[null,'h']`，
 *   等于"长度说是两项、实际只有一项"，下游一旦按下标取值就会拿到 `undefined`；
 * - **额外属性**：`arr.extra = 1` 或 symbol 键——数组不是普通对象，多出来的键没有语义，
 *   出现在这里只可能是有人把别的东西伪装成数组；
 * - **accessor 元素**：同上，不调用，直接拒。
 *
 * `length` 是数组的固有属性，**不**算未知业务字段，所以显式跳过。
 * 另外要求索引**可枚举**：一个不可枚举的索引会让 `JSON.stringify` 输出 `null`，
 * 也就是"看起来密集、序列化出来却是空洞"的数组，同样在伪装。
 *
 * 长度上界由调用方保证是 1，所以下面那段按下标取描述符的循环最多跑一次——稀疏与不可枚举
 * 索引都会在那里被抓到。因此**不需要**再单独数一遍自有索引数（那样会多一条不承重的判断）。
 */
function assertDenseArray(value) {
  if (!Array.isArray(value)) throw invalid();
  const { length } = value;
  // 先判长度：既是业务规则（单操作），也是拒绝超大稀疏数组的唯一低成本路径。
  if (length > 1) throw invalid();

  for (const key of Reflect.ownKeys(value)) {
    if (key === 'length') continue;
    if (typeof key === 'symbol') throw invalid();
    if (!/^(?:0|[1-9][0-9]*)$/.test(key)) throw invalid();
    const position = Number(key);
    if (!Number.isSafeInteger(position) || position >= length) throw invalid();
  }

  const normalized = [];
  for (let position = 0; position < length; position += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(position));
    if (descriptor === undefined) throw invalid(); // 稀疏
    if (!Object.hasOwn(descriptor, 'value')) throw invalid(); // accessor
    if (descriptor.enumerable !== true) throw invalid();
    normalized.push(normalizeReference(descriptor.value));
  }
  return normalized;
}

/**
 * 一个引用字符串：**opaque**，只验类型与长度。
 *
 * 明确**不**做：不 trim（`'  '` 长度 3，合法）、不做大小写或 Unicode 归一化、不验 `k.` 前缀、
 * 不解析里面的 namespace / actor / 序号，也不拿去查库。任何"看起来能看出含义"的重写
 * 都会把一个作者写的引用**悄悄换成另一个引用**——那是最糟的一类 bug：形状对了，指向错了。
 */
function normalizeReference(value) {
  if (typeof value !== 'string') throw invalid(); // boxed String 也是 object，一并拒绝
  if (value.length < 1 || value.length > MAX_REFERENCE_LENGTH) throw invalid();
  return value;
}

/** 验 `read` / `expand`：密集、长度 0 或 1、元素是合法引用（长度上界在 `assertDenseArray` 里判）。 */
function normalizeReferenceList(value) {
  return assertDenseArray(value);
}

function normalize(raw) {
  if (!isPlainObject(raw)) throw invalid();
  assertExactKeys(raw);

  // 逐个取**描述符的值**（不触发任何 getter）。缺键 / accessor / 非枚举 都会在这里抛。
  const schemaVersion = ownDataValue(raw, 'schemaVersion');
  const catalogViewId = ownDataValue(raw, 'catalogViewId');
  const read = ownDataValue(raw, 'read');
  const expand = ownDataValue(raw, 'expand');

  // 版本：严格相等。`'knowledge-access-1.1'`、`'knowledge-access-2'`、大小写变体全部拒绝。
  if (schemaVersion !== ACCESS_SCHEMA_VERSION) throw invalid();

  const viewId = normalizeReference(catalogViewId);
  const readList = normalizeReferenceList(read);
  const expandList = normalizeReferenceList(expand);

  // **单操作不变量**：恰好一个数组有且只有一项。
  // 两空（什么也没请求）、两者非空（一次想干两件事）、任一项数 > 1（批量）全部拒绝。
  // 注意是"拒绝"而不是"取第一个"或"去重"——静默挑选会把作者写错的东西变成另一种请求。
  if (readList.length + expandList.length !== 1) throw invalid();

  // 输出：只有这四个键、顺序固定、两个数组都是新建的。字符串是 primitive，天然共享且不可变。
  return {
    schemaVersion: ACCESS_SCHEMA_VERSION,
    catalogViewId: viewId,
    read: readList,
    expand: expandList
  };
}

/**
 * 唯一导出：把 access 请求内层规范化成独立 DTO。
 *
 * 同步纯函数（不是 async）。合法 → 新对象；非法 → `ContractError('rph_planning_invalid', 'output')`。
 *
 * 外层那一步 `try/catch` 是**给不可信输入**用的：`Proxy` 的 `ownKeys` / `getPrototypeOf` /
 * `getOwnPropertyDescriptor` 陷阱都可能抛任意异常（包括把输入内容拼进 message 的异常）。
 * 本函数的错误合同是"任何非法输入都得到同一个恒定错误"，所以这里必须把那类异常也收进固定
 * error——否则一条被精心构造的请求就能让内部异常文本（可能含 canary）穿过日志。
 * 它不会把 `ContractError` 吞掉，也不会把失败变成空请求。
 */
export function normalizeAccessRequest(raw) {
  try {
    return normalize(raw);
  } catch (error) {
    if (error instanceof ContractError) throw error;
    throw invalid();
  }
}

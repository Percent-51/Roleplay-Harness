import { ContractError } from '../src/validate.mjs';
import {
  applyAsk, applyClose, applyConsume, applyHide, applyMove, applyOpen, applyPut,
  applySearch, applyTake, applyUnlock, applyUse
} from '../reference/engine.mjs';

/**
 * RPH-0C 第 1 步：**宿主动作注册表**与它的两个投影。
 *
 * ## 这一层解决什么
 *
 * 模型一直不知道宿主到底接入了哪些动作、每个动作要填什么参数——它只能猜，猜不中
 * 就是 `rph_action_unsupported`，整回合死（真实冒烟 13 次失败里 8 次是这个）。
 * 本模块是那份清单的**唯一真源**：一份注册记录，投影出两张表。
 *
 * ## 两个投影（规格 `docs/phase-rph0c-action-catalog-spec.md` §2.2）
 *
 * ```
 * ACTION_REGISTRY（唯一真源，本文件私有地构造并深冻结）
 *    ├─ 投影 A：ACTION_DISPATCH  { type → 引擎 apply* 函数 }   ← 只给宿主派发用
 *    └─ 投影 B：ACTION_CATALOG   [{ type, summary, params }]   ← 只给模型看
 * ```
 *
 * **硬边界（每一条都有测试钉住）**
 *
 * 1. **依赖方向单向**：`host → actions`。本模块**不** import host——`ACTION_DISPATCH`
 *    原先在 `rph/host.mjs` 内部，反向 import 会形成环。这里直接 import 引擎的 `apply*`，
 *    那是宿主本来就有的依赖，不新增任何边。
 * 2. **执行函数引用绝不进入模型目录**：`exec` 只出现在投影 A。投影 B 由 `catalogEntryOf`
 *    逐字段重建（不是 spread、不是删键），加载期还会再走一遍「目录里不许有函数」的检查。
 * 3. **目录是独立副本**：`ACTION_CATALOG` 自身深冻结，但 `actionCatalogFor()` 每次返回
 *    **深拷贝**。`Object.freeze` 只冻结外层数组，模型回调拿到的必须是自己的副本，
 *    否则一次篡改会污染后续请求与其它宿主。
 * 4. **固定顺序**：两个投影都按注册表顺序生成；allowlist 只做「筛」，不做「排」，
 *    所以 `['move','take']` 与 `['take','move']` 得到同一份目录。
 *
 * ## 加载期自检**不**做什么（规格 §2.3 撤回了 v1 的空承诺）
 *
 * 函数引用不提供机器可读的参数语义：`Function.length`、源码字符串、正则都推不出
 * 「真实支持哪些键、默认值是什么、有哪些嵌套约束」。所以这里**只**校验注册元数据
 * **自身结构**（唯一 type、exec 可调用、summary 非空、params 形状合法、required 与
 * default 不矛盾），**不**声称「能拒绝引擎不认识的参数名」。参数与语义的真实性由
 * 逐动作的 contract test 对接真实引擎来证明（规格 §5 第 5 步）。
 *
 * 同理，清单**不**宣传 `requestId`：宿主当前既不生成也不禁止它（Codex B2），
 * 列进清单就等于编造一条并不存在的保证。`actorId` / `authorized` / `planHash` 是
 * 宿主决定的字段，模型填了会被剥离或覆盖，因此被列为**保留名**，写进注册表即报错。
 */

/** 参数类型枚举（只描述模型该填什么，不是运行时校验器）。 */
const PARAM_TYPES = Object.freeze(['string', 'number', 'integer', 'boolean']);

/**
 * 保留参数名：由宿主决定，不进清单。
 *
 * 写进注册表就是**错误**而不是「顺手忽略」——清单一旦列出 `authorized`，
 * 就等于邀请模型伪造授权位；列出 `actorId` 就等于暗示它能挑行动者（违反 D-0001）。
 */
const RESERVED_PARAMS = Object.freeze(['actorId', 'authorized', 'planHash', 'requestId']);

/** 危险键名：会改写原型链或污染派发表，永远不许当动作名。 */
const FORBIDDEN_TYPES = Object.freeze(['__proto__', 'constructor', 'prototype']);

function failRegistry(detail) {
  throw new ContractError('rph_action_registry_invalid', detail);
}

function failCatalog(detail) {
  throw new ContractError('rph_action_catalog_invalid', detail);
}

function isPlainObject(value) {
  return value !== null
    && typeof value === 'object'
    && !Array.isArray(value)
    && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.length > 0;
}

// --- 加载期自检 ---------------------------------------------------------------

/**
 * 校验一份注册表记录的**结构**（不校验引擎参数合同，见文件开头 §不做）。
 *
 * 独立成导出函数是为了让测试**注入坏记录**验证检查器本身（规格 §4.1 末尾：
 * 不要靠改坏生产源码来充当验收）。
 *
 * 抛出的 `ContractError.code` 恒为 `rph_action_registry_invalid`，`detail` 定位到
 * `duplicate:<type>` / `exec:<type>` / `summary:<type>` / `params:<type>.<key>:<why>`。
 */
export function assertActionRegistry(records) {
  if (!Array.isArray(records) || records.length === 0) failRegistry('records');

  const seen = new Set();
  for (let index = 0; index < records.length; index += 1) {
    const record = records[index];
    if (!isPlainObject(record)) failRegistry(`record:${index}`);

    const { type } = record;
    if (!isNonEmptyString(type)) failRegistry(`type:${index}`);
    if (FORBIDDEN_TYPES.includes(type)) failRegistry(`type:${type}:reserved`);
    if (seen.has(type)) failRegistry(`duplicate:${type}`);
    seen.add(type);

    if (typeof record.exec !== 'function') failRegistry(`exec:${type}`);
    if (!isNonEmptyString(record.summary)) failRegistry(`summary:${type}`);

    if (!isPlainObject(record.params)) failRegistry(`params:${type}`);
    for (const [key, spec] of Object.entries(record.params)) {
      if (!isNonEmptyString(key)) failRegistry(`params:${type}:key`);
      if (RESERVED_PARAMS.includes(key)) failRegistry(`params:${type}.${key}:reserved`);
      if (!isPlainObject(spec)) failRegistry(`params:${type}.${key}:shape`);
      for (const field of Object.keys(spec)) {
        if (!['type', 'required', 'default', 'desc'].includes(field)) {
          failRegistry(`params:${type}.${key}:field:${field}`);
        }
      }
      if (!PARAM_TYPES.includes(spec.type)) failRegistry(`params:${type}.${key}:type`);
      if (!isNonEmptyString(spec.desc)) failRegistry(`params:${type}.${key}:desc`);
      if (spec.required !== undefined && typeof spec.required !== 'boolean') {
        failRegistry(`params:${type}.${key}:required`);
      }
      // 「`required` 引用存在」在本文里的落点：必填参数不得同时声明默认值——
      // 二者语义互斥（必填 = 模型必须给；默认值 = 可以不给）。params 是内联声明，
      // 没有可悬空的键引用，所以这条矛盾检查就是这条自检的实际内容。
      const hasDefault = Object.hasOwn(spec, 'default');
      if (spec.required === true && hasDefault) {
        failRegistry(`params:${type}.${key}:required_default`);
      }
      if (hasDefault) {
        const value = spec.default;
        const ok = spec.type === 'integer'
          ? Number.isInteger(value)
          : spec.type === 'number'
            ? typeof value === 'number' && Number.isFinite(value)
            : typeof value === spec.type;
        if (!ok) failRegistry(`params:${type}.${key}:default`);
      }
    }
  }
  return true;
}

// --- 注册表（唯一真源）--------------------------------------------------------

/**
 * 十一个已接线动作。顺序 = 原有 `DEFAULT_ALLOWLIST` 的顺序，**不改**：
 * 投影 A 的键序因此与改动前的 `ACTION_DISPATCH` 逐字一致，第 2 步替换时没有顺序漂移。
 *
 * 每条 `summary` / `desc` 都按 `reference/engine.mjs` 的真实语义写（规格 §2.1 核对表）：
 *
 * - `take` 从**来源对象的 contents** 取物，没有「地面拾取」；
 * - `put` 的 `objectId` 是**目标**，不是来源；
 * - `open`/`close`/`unlock` **只处理门**，不支持一般容器；`unlock` 不等于开门；
 * - `move` **不限相邻**，可跨多段路线；
 * - `ask.subject` 是**精确匹配的信念主题键**，不是自由问句；
 * - `search` 默认 2 分钟、`hide` 默认 1 分钟，**都推进时间**。
 */
const RECORDS = [
  {
    type: 'take',
    exec: applyTake,
    summary: '从**来源对象的 contents** 里取物品放进自己的库存。没有「地面拾取」：'
      + '必须先有一个装着它的来源对象（箱子、柜子、抽屉）。耗时 5 分钟，在场的人可能看见。'
      + '目标要**显式填**：世界配置里可能配了缺省目标（intentAlias），那是兼容行为，不要依赖。',
    params: {
      objectId: { type: 'string', required: true, desc: '来源对象 id（装着要拿的东西）' },
      itemId: { type: 'string', required: true, desc: '要拿的物品 id' },
      quantity: { type: 'number', required: false, default: 1, desc: '数量，有限正数，默认 1' }
    }
  },
  {
    type: 'put',
    exec: applyPut,
    summary: '把自己**库存里**的物品放进目标对象的 contents。`objectId` 是**目标**，不是来源。'
      + '耗时 5 分钟，在场的人可能看见。目标要**显式填**，不要依赖世界配置里的缺省目标。',
    params: {
      objectId: { type: 'string', required: true, desc: '目标对象 id（放到这里）' },
      itemId: { type: 'string', required: true, desc: '要放的物品 id' },
      quantity: { type: 'number', required: false, default: 1, desc: '数量，有限正数，默认 1' }
    }
  },
  {
    type: 'open',
    exec: applyOpen,
    summary: '打开一扇**门**（对象必须配了 door），且自己站在门连接的任一地点。'
      + '普通容器不支持；上锁的门打不开（要先 unlock）。耗时 1 分钟。',
    params: {
      objectId: { type: 'string', required: true, desc: '门对象 id' }
    }
  },
  {
    type: 'close',
    exec: applyClose,
    summary: '关上一扇**门**（对象必须配了 door），且自己在门边。普通容器不支持。耗时 1 分钟。',
    params: {
      objectId: { type: 'string', required: true, desc: '门对象 id' }
    }
  },
  {
    type: 'unlock',
    exec: applyUnlock,
    summary: '解开一扇**门**的锁；门配了钥匙时，钥匙必须在自己库存里。'
      + '**解锁不等于开门**：门仍然是关着的。耗时 1 分钟。',
    params: {
      objectId: { type: 'string', required: true, desc: '门对象 id' }
    }
  },
  {
    type: 'move',
    exec: applyMove,
    summary: '沿可通行路线前往目标地点，**不限相邻**，可以一次跨过多段路。'
      + '路上有上锁或关着的门会被挡下。耗时按路线累加。',
    params: {
      to: { type: 'string', required: true, desc: '目标地点 id（从当前可见的出口选）' }
    }
  },
  {
    type: 'ask',
    exec: applyAsk,
    summary: '向**在场的 NPC** 询问一个**信念主题键**。`subject` 不是自由问句：'
      + '它按主题键**精确匹配** NPC 已知的信念，填不中只会得到「不知道」；'
      + '匹配成功也不代表它理解了你的问法。耗时 1 分钟。',
    params: {
      targetId: { type: 'string', required: true, desc: '在场 NPC 的 id' },
      subject: { type: 'string', required: true, desc: '信念主题键（精确匹配，不是问题正文）' },
      predicate: { type: 'string', required: false, default: 'told_fact', desc: '信念谓词，默认 told_fact' }
    }
  },
  {
    type: 'search',
    exec: applySearch,
    summary: '在当前位置观察四周：有光时能看见痕迹与躲着的人，黑暗里只能摸索。'
      + '**会推进时间**，默认 2 分钟。',
    params: {
      // 类型写 `integer` 而不是规格 §2.1 的「有限非负数」：`validateAction` 确实放过
      // `minutes: 0.5`，但 `applySearch` 会把它加进 `run.clock` 并撞上事件校验的
      // `event_clock_invalid`（实测抛错，整回合 `rph_turn_failed/engine`）。
      // 也就是说**真正能成功的取值域是非负整数**；清单按真实可用的域写。
      minutes: { type: 'integer', required: false, default: 2, desc: '观察时长（分钟），非负整数，默认 2，0 合法' }
    }
  },
  {
    type: 'hide',
    exec: applyHide,
    summary: '在当前位置躲藏，默认 1 分钟，**会推进时间**。不保证成功：'
      + '在场有人能看见时会被拒绝。',
    params: {
      // 同上：`minutes: 0.5` 会被 `applyHide` 加进 clock 后撞 `event_clock_invalid`。
      minutes: { type: 'integer', required: false, default: 1, desc: '躲藏时长（分钟），非负整数，默认 1，0 合法' }
    }
  },
  {
    type: 'use',
    exec: applyUse,
    summary: '使用自己携带的一件物品，前提是它在世界里有 `use` 配置；没配就是 `not_usable`。'
      + '**不消耗物品**，也不写持续状态：只按配置产生声/光并耗时为该物品配置的分钟数。',
    params: {
      itemId: { type: 'string', required: true, desc: '自己携带的物品 id' }
    }
  },
  {
    type: 'consume',
    exec: applyConsume,
    summary: '消耗自己携带的**可消耗**物品（tags 含 `consumable`），只减少库存数量，'
      + '没有其它效果。数量必须是正整数。耗时 1 分钟。',
    params: {
      itemId: { type: 'string', required: true, desc: '自己携带的可消耗物品 id' },
      quantity: { type: 'integer', required: false, default: 1, desc: '数量，正整数，默认 1' }
    }
  }
];

// --- 深冻结与深拷贝 -----------------------------------------------------------

/**
 * 递归冻结纯数据（数组 / 普通对象）；函数与类实例原样返回、**不**冻结。
 *
 * 只冻结数据面：`exec` 是引擎函数，冻结它没有意义，还可能影响引擎内部的自身属性。
 */
function deepFreezePlain(value) {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    for (const item of value) deepFreezePlain(item);
    return Object.freeze(value);
  }
  if (Object.getPrototypeOf(value) !== Object.prototype) return value;
  for (const key of Object.keys(value)) deepFreezePlain(value[key]);
  return Object.freeze(value);
}

/** 纯数据的深拷贝（只处理 JSON 形状；遇到函数/类实例原样返回引用，与 host 的 `deepCopy` 同口径）。 */
function copyPlain(value) {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((item) => copyPlain(item));
  if (Object.getPrototypeOf(value) !== Object.prototype) return value;
  const out = {};
  for (const key of Object.keys(value)) out[key] = copyPlain(value[key]);
  return out;
}

// --- 双投影 -------------------------------------------------------------------

/**
 * 从注册表记录生成**模型目录**的一条（投影 B）。
 *
 * 逐字段重建，**不是** `{...record}` 再删 `exec`：删键式写法将来多一个内部字段就会
 * 悄悄进目录；重建式写法则多一个字段必须显式加一行。`required` 恒显式为布尔，
 * 让模型看得见「哪些必须填」而不是靠缺失推断。
 */
function catalogEntryOf(record) {
  const params = {};
  for (const [key, spec] of Object.entries(record.params)) {
    params[key] = {
      type: spec.type,
      required: spec.required === true,
      ...(Object.hasOwn(spec, 'default') ? { default: spec.default } : {}),
      desc: spec.desc
    };
  }
  return { type: record.type, summary: record.summary, params };
}

/** 目录里出现函数 = 执行函数泄漏到模型面，直接当加载期错误。 */
function assertCatalogIsPureData(value, path = '') {
  if (typeof value === 'function') failRegistry(`catalog:${path}:function`);
  if (value === null || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertCatalogIsPureData(item, `${path}[${index}]`));
    return;
  }
  for (const [key, item] of Object.entries(value)) assertCatalogIsPureData(item, `${path}.${key}`);
}

/**
 * 从一份注册表**派生**两个投影（导出是为了让测试注入坏注册表）。
 *
 * 两个投影由同一个循环生成，因此「名称与派发投影对应」是构造性的；仍保留显式的
 * 键集合/顺序断言，因为注入的坏记录（坏 type、非函数 exec）会让它们不成立。
 */
export function buildActionProjections(records) {
  assertActionRegistry(records);

  const dispatch = {};
  const catalog = [];
  for (const record of records) {
    dispatch[record.type] = record.exec;
    catalog.push(catalogEntryOf(record));
  }

  const dispatchKeys = Object.keys(dispatch);
  const catalogTypes = catalog.map((entry) => entry.type);
  if (dispatchKeys.length !== catalogTypes.length) failRegistry('projection:length');
  for (let index = 0; index < dispatchKeys.length; index += 1) {
    if (dispatchKeys[index] !== catalogTypes[index]) failRegistry(`projection:${catalogTypes[index]}`);
  }
  assertCatalogIsPureData(catalog);

  return Object.freeze({
    dispatch: Object.freeze(dispatch),
    catalog: deepFreezePlain(catalog)
  });
}

/** 唯一真源：十一个已接入动作，深冻结。 */
export const ACTION_REGISTRY = deepFreezePlain(RECORDS);

const projections = buildActionProjections(ACTION_REGISTRY);

/**
 * 投影 A：**只给宿主派发**。
 *
 * 键序 = 注册表顺序。`exec` 是本模块的私有出处，`ACTION_DISPATCH` 是它唯一被
 * 允许进入的消费面；模型拿不到它（`stripForbidden` 也会剔掉同名字段）。
 */
export const ACTION_DISPATCH = projections.dispatch;

/**
 * 投影 B：**模型目录**（纯数据、深冻结）。
 *
 * 它**不是**可以直接交给模型回调的那个对象——回调必须拿 `actionCatalogFor()` 的
 * 深拷贝（规格 §2.2「目录是独立 JSON 副本」）。
 */
export const ACTION_CATALOG = projections.catalog;

/**
 * 按 allowlist 过滤，并返回**深拷贝**的目录条目（按注册表顺序）。
 *
 * - `allowlist` 里的名字必须是已注册动作，否则 `rph_action_catalog_invalid`：
 *   宿主在 `createRphHost` 已经校验过一次，这里再拒一次是为了让任何直接调用
 *   （测试、将来的其它宿主）都不会静默拿到一份「悄悄少了几个动作」的目录。
 * - 重复名只出现一次；**输出顺序与 allowlist 的排列无关**。
 * - 返回的每个对象、每个 `params` 条目都是新对象：模型回调怎么改都污染不到
 *   `ACTION_CATALOG`、`ACTION_REGISTRY`、下一次请求或别的宿主。
 */
export function actionCatalogFor(allowlist) {
  if (!Array.isArray(allowlist)) failCatalog('allowlist');
  const allowed = new Set();
  for (const type of allowlist) {
    if (!isNonEmptyString(type)) failCatalog('allowlist:entry');
    if (!Object.hasOwn(ACTION_DISPATCH, type)) failCatalog(`allowlist:${type}`);
    allowed.add(type);
  }

  const out = [];
  for (const entry of ACTION_CATALOG) {
    if (!allowed.has(entry.type)) continue;
    out.push(copyPlain(entry));
  }
  return out;
}

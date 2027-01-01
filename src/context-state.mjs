/**
 * 9D-2d：`ctx.state` / `ctx.history` 只读状态与历史切片（纯函数）。
 *
 * 补齐只读工具面的最后两个工具：
 * - `ctxState({ kind, id? })`：返回观察者**当前可见**的状态切片（地点 / NPC / 物件 /
 *   自己的背包），不返回其他 NPC 的信念、容器内容、未探索地点或裸分数；
 * - `ctxHistory({ sinceClock?, limit? })`：返回观察者**亲历/目击**的事件元数据，
 *   不返回 `effects` 原文、私密观察或未目击事件。
 *
 * 两者都先做 `ContextEnvelope` 绑定（复用 9D-2b 的 `assertContextEnvelope`），
 * `observerId` 必须等于 `envelope.actorId`；只读、确定性、无状态写入。
 *
 * 不做：PlayerView 替代、UI、模型/向量检索、文件 I/O/网络、幕级压缩、缓存适配、
 * trace 落盘。不改任何权威状态。
 *
 * 依赖只有 `./validate.mjs`（`ContractError`）、`./context-tools.mjs`
 * （`assertContextEnvelope`）、`./authoring.mjs`（`contentHashOf`，只用于 `argsHash`）。
 * 不 import 引擎/PlayerView/存档/Profile；不读文件/时间/随机源。
 */

import { ContractError } from './validate.mjs';
import { assertContextEnvelope } from './context-tools.mjs';
import { contentHashOf } from './authoring.mjs';

/** 本模块暴露的状态切片种类（顺序即文档顺序）。 */
export const CONTEXT_STATE_KINDS = Object.freeze(['place', 'npc', 'object', 'inventory']);

const KIND_SET = new Set(CONTEXT_STATE_KINDS);
const UNKNOWN = 'unknown';
const DEFAULT_HISTORY_LIMIT = 20;
const MAX_HISTORY_LIMIT = 100;

/** `rules.time` 缺省值与引擎一致（从午夜起的分钟数）。 */
const DEFAULT_TIME_RULES = Object.freeze({
  dawnStart: 300, dayStart: 420, duskStart: 1080, nightStart: 1200
});
const TIME_RULE_KEYS = Object.freeze(Object.keys(DEFAULT_TIME_RULES));
const WEATHER_KINDS = Object.freeze(['clear', 'overcast', 'rain', 'snow', 'fog', 'storm']);
const WEATHER_SEQUENCE_LIMIT = 64;
const DEFAULT_WEATHER = Object.freeze({ kind: 'clear', intensity: 0 });

function failState(detail) {
  throw new ContractError('context_state_invalid', detail);
}

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.length > 0;
}

function compareIds(left, right) {
  if (left === right) return 0;
  return String(left) < String(right) ? -1 : 1;
}

// --- 派生值（只读，与引擎同口径；不写 state） ---------------------------------

/** `run.clock` 必须是非负整数；缺失/非法 → `context_state_invalid('state')`（同引擎 `assertClock`）。 */
function clockOf(state) {
  const { clock } = state.run;
  if (typeof clock !== 'number' || !Number.isInteger(clock) || clock < 0) {
    failState('state');
  }
  return clock;
}

/**
 * `rules.time`：整段缺失 → 引擎默认值；出现时**四个键必须齐全**、是 0–1440 的整数、
 * 且严格递增（`dawn < day < dusk < night`），否则 `context_state_invalid('state')`。
 *
 * 与引擎 `timeRulesOf` 严格同口径：不做逐键回退（那会把配置错误静默变成“某段时间”）。
 */
function timeRulesOf(world) {
  const time = world?.rules?.time;
  if (time === undefined) return DEFAULT_TIME_RULES;
  if (!isPlainObject(time)) failState('state');
  for (const key of Object.keys(time)) {
    if (!TIME_RULE_KEYS.includes(key)) failState('state');
  }
  const resolved = {};
  for (const key of TIME_RULE_KEYS) {
    const value = time[key];
    if (!Number.isInteger(value) || value < 0 || value > 1440) failState('state');
    resolved[key] = value;
  }
  if (!(resolved.dawnStart < resolved.dayStart
    && resolved.dayStart < resolved.duskStart
    && resolved.duskStart < resolved.nightStart)) {
    failState('state');
  }
  return resolved;
}

/** 时段是 `run.clock` 的纯派生值（不推进时钟）。 */
function timePeriodOf(state) {
  const { dawnStart, dayStart, duskStart, nightStart } = timeRulesOf(state.world);
  const minute = clockOf(state) % 1440;
  if (minute < dawnStart || minute >= nightStart) return 'night';
  if (minute < dayStart) return 'dawn';
  if (minute < duskStart) return 'day';
  return 'dusk';
}

/** 单个天气序列元素：与引擎 `weatherEntryOf` 同口径（字符串或 `{kind,intensity}`）。 */
function weatherEntryOf(entry) {
  if (typeof entry === 'string') {
    if (!WEATHER_KINDS.includes(entry)) failState('state');
    return { kind: entry, intensity: entry === 'clear' || entry === 'overcast' ? 0 : 1 };
  }
  if (!isPlainObject(entry)) failState('state');
  for (const key of Object.keys(entry)) {
    if (key !== 'kind' && key !== 'intensity') failState('state');
  }
  const kind = entry.kind;
  if (!WEATHER_KINDS.includes(kind)) failState('state');
  const calm = kind === 'clear' || kind === 'overcast';
  if (entry.intensity === undefined) return { kind, intensity: calm ? 0 : 1 };
  if (!Number.isInteger(entry.intensity)) failState('state');
  // 与引擎一致：calm 必须为 0，其余 1..2。
  const invalid = calm ? entry.intensity !== 0 : entry.intensity < 1 || entry.intensity > 2;
  if (invalid) failState('state');
  return { kind, intensity: entry.intensity };
}

/**
 * `rules.weather`：整段缺失 → 永远 `clear/0`；出现时只能是 `periodMinutes` +
 * `sequence`（非空、≤64 项、每项按 `weatherEntryOf` 校验），否则
 * `context_state_invalid('state')`。与引擎 `weatherRulesOf` 同口径。
 */
function weatherRulesOf(world) {
  const weather = world?.rules?.weather;
  if (weather === undefined) return null;
  if (!isPlainObject(weather)) failState('state');
  for (const key of Object.keys(weather)) {
    if (key !== 'periodMinutes' && key !== 'sequence') failState('state');
  }
  if (!Number.isInteger(weather.periodMinutes) || weather.periodMinutes <= 0) failState('state');
  const { sequence } = weather;
  if (!Array.isArray(sequence) || sequence.length === 0 || sequence.length > WEATHER_SEQUENCE_LIMIT) {
    failState('state');
  }
  return { periodMinutes: weather.periodMinutes, sequence: sequence.map(weatherEntryOf) };
}

/** 天气是 `run.clock` + `rules.weather` 的纯派生值。 */
function weatherOf(state) {
  const rules = weatherRulesOf(state.world);
  if (rules === null) return { ...DEFAULT_WEATHER };
  const index = Math.floor(clockOf(state) / rules.periodMinutes) % rules.sequence.length;
  const entry = rules.sequence[index];
  return { kind: entry.kind, intensity: entry.intensity };
}

/** 光源等级：与引擎一致，出现时必须 1..3 的整数，否则视为配置错误。 */
function lightLevelOf(value, field) {
  const level = isPlainObject(value) ? value.level : undefined;
  if (!Number.isInteger(level) || level < 1 || level > 3) {
    throw new ContractError('context_state_invalid', field ?? 'state');
  }
  return level;
}

/**
 * 地点是否有光。与引擎 `isPlaceLit` 严格同口径：
 * 露天地点白天/黄昏有环境光；否则看在场静态光源与随身光源；夜晚露天也要光源。
 *
 * 光源配置非法（`light.level` 不是 1..3 的整数）**不静默忽略**——与引擎一样视为
 * 世界配置错误，映射成 `context_state_invalid('state')`。
 */
function isPlaceLit(state, placeId, timePeriod) {
  const place = state.world.places?.[placeId];
  const skylight = place?.skylight === true;
  if (skylight) {
    if (timePeriod !== 'night') return true;
  } else if (!place?.dark) {
    return true;
  }
  for (const object of Object.values(state.world.objects || {})) {
    if (!isPlainObject(object) || object.place !== placeId) continue;
    if (object.light === undefined) continue;
    lightLevelOf(object.light, 'state');
    return true;
  }
  // 随身光源：在场玩家或 NPC 携带的物品定义带 light.level。
  const carried = [];
  if (state.run.player?.location === placeId) carried.push(state.run.inventory?.items);
  for (const npc of Object.values(state.run.npcs || {})) {
    if (isPlainObject(npc) && npc.location === placeId) carried.push(npc.inventory?.items);
  }
  for (const items of carried) {
    if (!Array.isArray(items)) continue;
    for (const item of items) {
      const entityId = item?.itemId;
      if (!isNonEmptyString(entityId)) continue;
      const light = state.world.items?.[entityId]?.light;
      if (light === undefined) continue;
      lightLevelOf(light, 'state');
      return true;
    }
  }
  return false;
}

/**
 * 门的 `closed`：未提交过时由世界包推导，**只读**。
 *
 * 与引擎 `doorStateOf` 同口径：`config.closed !== false`（缺省视为关着）；
 * 动态状态只要存在就整体采用（不逐字段回退）。
 */
function doorClosedOf(state, doorId) {
  const dynamic = state.run.objectStates?.[doorId]?.door;
  if (dynamic !== undefined) {
    if (!isPlainObject(dynamic) || typeof dynamic.closed !== 'boolean') failState('state');
    return dynamic.closed;
  }
  const config = state.world.objects?.[doorId]?.door;
  if (!isPlainObject(config)) failState('state');
  return config.closed !== false;
}

function entryEntityId(entry) {
  return entry?.itemId !== undefined ? entry.itemId : entry?.objectId;
}

function hasItemIn(items, entityId) {
  return Array.isArray(items) && items.some((entry) => entryEntityId(entry) === entityId);
}

/**
 * 直接持有者或直接所在容器（只读）。
 * `null` 表示既没人持有、也不是任何容器当前的内容，即仍在地面。
 * 与引擎一致：只认已物化的 `run.objectStates[id].contents`，不展开未物化配置。
 */
function directHolderOf(state, objectId) {
  if (hasItemIn(state.run.inventory?.items, objectId)) return 'player';
  for (const [npcId, npc] of Object.entries(state.run.npcs || {})) {
    if (isPlainObject(npc) && hasItemIn(npc.inventory?.items, objectId)) return npcId;
  }
  for (const containerId of Object.keys(state.world.objects || {})) {
    const contents = state.run.objectStates?.[containerId]?.contents;
    if (Array.isArray(contents) && contents.some((entry) => entryEntityId(entry) === objectId)) {
      return containerId;
    }
  }
  return null;
}

function objectNameOf(object, objectId) {
  return isNonEmptyString(object?.name) ? object.name : objectId;
}

function placeNameOf(place, placeId) {
  return isNonEmptyString(place?.name) ? place.name : placeId;
}

function isContainerObject(state, objectId, object) {
  if (Array.isArray(object?.initialContents)) return true;
  return Array.isArray(state.run.objectStates?.[objectId]?.contents);
}

/** 观察者当前位置：player → `run.player.location`，NPC → `run.npcs[id].location`。 */
function observerLocationOf(state, observerId) {
  const location = observerId === 'player'
    ? state.run.player?.location
    : state.run.npcs?.[observerId]?.location;
  if (!isNonEmptyString(location)) failState('state');
  return location;
}

// --- 视图 ---------------------------------------------------------------------

/** 出口：当前位置的直接连接 + 双向连接的反向；`closed` 仅在有光时可见。 */
function exitsAt(state, locationId, lit) {
  const connections = Array.isArray(state.world.connections) ? state.world.connections : [];
  const places = state.world.places || {};
  const exits = [];
  for (const connection of connections) {
    if (!isPlainObject(connection)) continue;
    let to = null;
    if (connection.from === locationId) to = connection.to;
    else if (connection.bidirectional !== false && connection.to === locationId) to = connection.from;
    if (!isNonEmptyString(to)) continue;
    const doorId = connection.doorId;
    exits.push({
      to,
      name: placeNameOf(places[to], to),
      door: isNonEmptyString(doorId)
        ? {
          id: doorId,
          name: objectNameOf(state.world.objects?.[doorId], doorId),
          closed: lit ? doorClosedOf(state, doorId) : UNKNOWN,
          locked: UNKNOWN
        }
        : null
    });
  }
  exits.sort((left, right) => compareIds(left.to, right.to) || compareIds(left.door?.id ?? '', right.door?.id ?? ''));
  return exits;
}

/**
 * NPC 是否处于隐藏状态（躲藏）。
 *
 * **必须识别对象形态**：引擎的 hide 动作把隐藏写成 `{ placeId }`
 * （`reference/engine.mjs` 的 `setHidden(..., { placeId })`），旧数据/别处也可能写
 * 布尔 `true`。所以判定是「字段存在且不是 `null`、不是 `false`」：
 *
 * - `undefined` / `null` / `false` → **可见**（`false` 是显式「没躲」，不能误伤）
 * - `true` / `{ placeId }` / 任何其它非空值 → **隐藏**
 *
 * 早先这里是 `npc.hidden === true`，对 `{ placeId }` 恒假 —— 躲在旁边的 NPC 会
 * 出现在 `people` 列表里。**不要改回 `npc.hidden != null`**：那会把 `false` 当成隐藏。
 */
function isHiddenNpc(npc) {
  return npc.hidden !== undefined && npc.hidden !== null && npc.hidden !== false;
}

/**
 * 同地点、未隐藏的 NPC；不含玩家，也不含 role/信念/态度。
 *
 * **无光时返回空数组**：看不见人，就不该给出名单（连 id 都不给）。
 */
function peopleAt(state, locationId, lit = true) {
  const people = [];
  if (!lit) return people;
  for (const [npcId, npc] of Object.entries(state.run.npcs || {})) {
    if (!isPlainObject(npc) || npc.location !== locationId) continue;
    if (isHiddenNpc(npc)) continue;
    people.push({
      id: npcId,
      name: objectNameOf(state.world.npcs?.[npcId] ?? npc, npcId),
      asleep: npc.asleep === true
    });
  }
  people.sort((left, right) => compareIds(left.id, right.id));
  return people;
}

/**
 * 地面物件：同地点、未被持有、不在容器内容里；容器只给外壳。
 *
 * **无光时返回空数组**：黑暗里看不见地上有什么。
 */
function objectsAt(state, locationId, lit = true) {
  const objects = [];
  if (!lit) return objects;
  for (const [objectId, object] of Object.entries(state.world.objects || {})) {
    if (!isPlainObject(object) || object.place !== locationId) continue;
    if (directHolderOf(state, objectId) !== null) continue;
    objects.push({
      id: objectId,
      name: objectNameOf(object, objectId),
      portable: object.portable === true,
      container: isContainerObject(state, objectId, object),
      contentsKnown: false
    });
  }
  objects.sort((left, right) => compareIds(left.id, right.id));
  return objects;
}

/**
 * 地点视图。
 *
 * **可见性**：`lit === false` 时 `people` / `objects` 恒为 `[]`——黑暗里既看不见人也
 * 看不见物。但 `id` / `name` / `lit` / `timePeriod` / `weather` **照常返回**，
 * `view` **绝不**变成 `null`（玩家在黑暗里也知道自己在哪个房间）。
 *
 * `exits` **不受本卡影响**：`exitsAt(state, locationId, lit)` 早已按 `lit` 把
 * `door.closed` 降级成 `'unknown'`，那条逻辑是对的，本卡不动它。
 */
function placeView(state, locationId) {
  const place = state.world.places?.[locationId];
  if (!isPlainObject(place)) failState('state');
  const timePeriod = timePeriodOf(state);
  const weather = weatherOf(state);
  const lit = isPlaceLit(state, locationId, timePeriod);
  return {
    id: locationId,
    name: placeNameOf(place, locationId),
    lit,
    timePeriod,
    weather: { kind: weather.kind, intensity: weather.intensity },
    exits: exitsAt(state, locationId, lit),
    people: peopleAt(state, locationId, lit),
    objects: objectsAt(state, locationId, lit)
  };
}

/** 名字优先取运行时 NPC（可被重命名），否则退到世界包，最后才是 id。 */
function npcView(state, npcId) {
  const runNpc = state.run.npcs?.[npcId];
  const worldNpc = state.world.npcs?.[npcId];
  return {
    id: npcId,
    name: objectNameOf(
      isNonEmptyString(runNpc?.name) ? runNpc : worldNpc,
      npcId
    ),
    asleep: runNpc?.asleep === true
  };
}

function objectView(state, objectId, object) {
  return {
    id: objectId,
    name: objectNameOf(object, objectId),
    portable: object.portable === true,
    container: isContainerObject(state, objectId, object),
    contentsKnown: false
  };
}

/** 背包条目：容器内容不展开；数量 `entry.quantity ?? 1`；按 `itemId` 升序。 */
function inventoryView(state, ownerId) {
  const raw = ownerId === 'player'
    ? state.run.inventory?.items
    : state.run.npcs?.[ownerId]?.inventory?.items;
  const items = [];
  if (Array.isArray(raw)) {
    for (const entry of raw) {
      const entityId = entryEntityId(entry);
      if (!isNonEmptyString(entityId)) continue;
      const object = state.world.objects?.[entityId];
      items.push({
        itemId: entityId,
        name: isNonEmptyString(state.world.items?.[entityId]?.name)
          ? state.world.items[entityId].name
          : objectNameOf(object, entityId),
        quantity: entry?.quantity === undefined ? 1 : entry.quantity,
        portable: isPlainObject(object) ? object.portable === true : true,
        container: isPlainObject(object) ? isContainerObject(state, entityId, object) : false
      });
    }
  }
  items.sort((left, right) => compareIds(left.itemId, right.itemId));
  return { ownerId, items };
}

// --- 公共前置 -----------------------------------------------------------------

/**
 * 绑定 + observer 身份。
 *
 * 顺序：`assertContextEnvelope`（`binding_invalid`/`binding_stale` 原样传播）→
 * `observerId` 形状（`context_state_invalid('observer')`）→ 与 `actorId` 一致
 * （否则 `binding_invalid('actorId')`，禁止看别人的状态）。
 */
function prepare({ state, envelope, observerId }) {
  const normalizedEnvelope = assertContextEnvelope(state, envelope);
  if (!isNonEmptyString(observerId)) failState('observer');
  if (observerId !== normalizedEnvelope.actorId) {
    throw new ContractError('binding_invalid', 'actorId');
  }
  return normalizedEnvelope;
}

const DENIED = Object.freeze({ allowed: false, precision: 'none', reason: 'not_observed' });
const OBSERVED = Object.freeze({ allowed: true, precision: 'full', reason: 'observed' });

function deniedDisclosure() {
  return { ...DENIED };
}

function observedDisclosure() {
  return { ...OBSERVED };
}

// --- ctx.state ----------------------------------------------------------------

/**
 * 读一块状态切片。
 *
 * `place` 只允许观察者当前位置；`npc` 只给 `{ id, name, asleep }`；`object` 只给
 * `{ id, name, portable, container, contentsKnown:false }`；`inventory` 只给
 * 自己的背包。不可见一律 `view:null` + `not_observed`（不是报错——不可见是正常结果）。
 */
export function ctxState(input) {
  const { state, envelope, observerId, kind, id } = isPlainObject(input) ? input : {};

  const normalizedEnvelope = prepare({ state, envelope, observerId });
  if (!KIND_SET.has(kind)) failState('kind');
  if (id !== undefined && !isNonEmptyString(id)) failState('id');

  let resolvedId;
  let view;

  if (kind === 'place') {
    const locationId = observerLocationOf(state, observerId);
    resolvedId = id === undefined ? locationId : id;
    // 只允许当前位置：别的地点一律不可见，不泄露“那里有什么”。
    view = resolvedId === locationId ? placeView(state, locationId) : null;
  } else if (kind === 'npc') {
    if (id === undefined) failState('id');
    resolvedId = id;
    if (!isPlainObject(state.run.npcs?.[id]) && !isPlainObject(state.world.npcs?.[id])) {
      failState('id');
    }
    if (id === observerId) {
      view = npcView(state, id);
    } else {
      const npc = state.run.npcs?.[id];
      const samePlace = isPlainObject(npc) && npc.location === observerLocationOf(state, observerId);
      const visible = samePlace && npc.hidden !== true;
      view = visible ? npcView(state, id) : null;
    }
  } else if (kind === 'object') {
    if (id === undefined) failState('id');
    resolvedId = id;
    const object = state.world.objects?.[id];
    if (!isPlainObject(object)) failState('id');
    const locationId = observerLocationOf(state, observerId);
    const visible = object.place === locationId && directHolderOf(state, id) === null;
    view = visible ? objectView(state, id, object) : null;
  } else {
    // inventory：只能读自己的背包。
    resolvedId = id === undefined ? observerId : id;
    view = resolvedId === observerId ? inventoryView(state, observerId) : null;
  }

  const allowed = view !== null;
  const trace = {
    tool: 'state',
    argsHash: contentHashOf({
      tool: 'state',
      observerId,
      kind,
      id: resolvedId
    }),
    resultCount: allowed ? 1 : 0,
    deniedCount: allowed ? 0 : 1,
    envelope: { ...normalizedEnvelope }
  };

  return {
    kind,
    id: resolvedId,
    view,
    disclosure: allowed ? observedDisclosure() : deniedDisclosure(),
    trace
  };
}

// --- ctx.history --------------------------------------------------------------

/** `witnessIds` 缺失/非数组视为不可见（正常情况，不报错）。 */
function witnessedBy(event, observerId) {
  return Array.isArray(event?.witnessIds) && event.witnessIds.includes(observerId);
}

/**
 * 只导出白名单字段；`effects`/`byproducts`/`objectId`/`targetId`/观察原文一律不出现。
 *
 * `placeId`/`actorId` 已在过滤阶段校验为非空字符串，因此这里直接输出，
 * 不再需要 `null` 兜底。
 */
function eventViewOf(event) {
  return {
    eventId: event.id,
    clock: event.clock,
    actionType: event.actionType,
    placeId: event.placeId,
    actorId: event.actorId,
    summary: `${event.actionType}@${event.placeId}`,
    disclosure: { precision: 'full', reason: 'observed' }
  };
}

/**
 * 读观察者亲历/目击的事件元数据。
 *
 * `clock > sinceClock`（严格大于）；先取最近 `limit` 条，再按 `clock` 升序、
 * `eventId` 升序输出。空结果返回 `events: []`，不报错。
 */
export function ctxHistory(input) {
  const { state, envelope, observerId, sinceClock, limit } = isPlainObject(input) ? input : {};

  const normalizedEnvelope = prepare({ state, envelope, observerId });

  if (sinceClock !== undefined && (!Number.isSafeInteger(sinceClock) || sinceClock < 0)) {
    failState('sinceClock');
  }
  let resolvedLimit = DEFAULT_HISTORY_LIMIT;
  if (limit !== undefined) {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_HISTORY_LIMIT) failState('limit');
    resolvedLimit = limit;
  }

  const rawEvents = state.run.events;
  if (rawEvents !== undefined && !Array.isArray(rawEvents)) failState('state');
  const events = Array.isArray(rawEvents) ? rawEvents : [];

  // 先按“目击 + 时间窗”过滤；只有真正会被返回的事件才校验形状
  // （无关的坏事件不该让本次调用失败）。
  const witnessed = events.filter((event) => isPlainObject(event) && witnessedBy(event, observerId));
  const inWindow = [];
  for (const event of witnessed) {
    if (sinceClock !== undefined && !(event.clock > sinceClock)) continue;
    if (!isNonEmptyString(event.id)) failState('state');
    if (!Number.isSafeInteger(event.clock) || event.clock < 0) failState('state');
    if (!isNonEmptyString(event.actionType)) failState('state');
    // `placeId`/`actorId` 会被直接返回（summary 也依赖 placeId），因此必须是非空字符串；
    // 缺失或非法一律 `state`，避免输出 `key: null` 或 `summary: 'move@undefined'`。
    if (!isNonEmptyString(event.placeId)) failState('state');
    if (!isNonEmptyString(event.actorId)) failState('state');
    inWindow.push(event);
  }

  // 取最近 limit 条：clock 降序、eventId 降序，然后反转成 clock 升序、eventId 升序。
  inWindow.sort((left, right) => (right.clock - left.clock) || compareIds(right.id, left.id));
  const recent = inWindow.slice(0, resolvedLimit).reverse();
  const views = recent.map(eventViewOf);

  const trace = {
    tool: 'history',
    argsHash: contentHashOf({
      tool: 'history',
      observerId,
      sinceClock: sinceClock === undefined ? null : sinceClock,
      limit: resolvedLimit
    }),
    resultCount: views.length,
    deniedCount: 0,
    envelope: { ...normalizedEnvelope }
  };

  return { observerId, events: views, trace };
}

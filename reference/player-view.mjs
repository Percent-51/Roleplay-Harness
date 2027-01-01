import {
  isPlaceLit, timePeriodOf, weatherAt, inventoryOf, doorStateOf
} from './engine.mjs';
import { ContractError } from '../src/validate.mjs';

/**
 * 阶段八 C：PlayerView 只读投影。
 *
 * `buildPlayerView(state)` 从权威状态生成一个玩家可见、可丢弃、可重建的普通对象：
 * - 只含当前位置、可见出口、同地点未隐藏 NPC、地面物件、玩家自己的背包/观察/信念；
 * - 不含其他 NPC 的观察/信念/背包、容器内容、`run.traces` 原文、`run.social` 裸分、世界真相；
 * - 视图是深拷贝：修改返回对象（含嵌套字段）不影响 `state`；
 * - 同一状态 → 同一视图：只读、确定性排序、无随机、不读当前时间、不写状态。
 *
 * 本模块不新增持久状态、不改存档格式、不改 effect 协议，也不缓存视图。
 */

export const PLAYER_VIEW_SCHEMA_VERSION = 'player-view-0.1';

const VIEWER_ID = 'player';
const SURFACE = 'ui.player';
const UNKNOWN = 'unknown';

/** 观察/信念只导出白名单字段；`undefined` 不导出，避免视图出现 `key: undefined`。 */
const OBSERVATION_FIELDS = Object.freeze([
  'id', 'clock', 'channel', 'fact', 'placeId', 'subjectId', 'sourceEventId', 'confidence'
]);
const BELIEF_FIELDS = Object.freeze([
  'id', 'clock', 'subject', 'predicate', 'value', 'source', 'confidence', 'basedOn', 'sourceChain'
]);

function compareIds(left, right) {
  if (left === right) return 0;
  return String(left) < String(right) ? -1 : 1;
}

function byId(left, right) {
  return compareIds(left.id, right.id);
}

function pickFields(source, fields) {
  const picked = {};
  for (const field of fields) {
    if (source[field] === undefined) continue;
    picked[field] = structuredClone(source[field]);
  }
  return picked;
}

function entryEntityId(entry) {
  return entry?.itemId !== undefined ? entry.itemId : entry?.objectId;
}

function placeNameOf(place, placeId) {
  return typeof place?.name === 'string' && place.name ? place.name : placeId;
}

function objectNameOf(object, objectId) {
  return typeof object?.name === 'string' && object.name ? object.name : objectId;
}

function isContainerObject(state, objectId, object) {
  if (Array.isArray(object?.initialContents)) return true;
  return Array.isArray(state.run.objectStates?.[objectId]?.contents);
}

function hasItem(items, entityId) {
  return Array.isArray(items) && items.some((entry) => entryEntityId(entry) === entityId);
}

/**
 * 直接持有者或直接所在容器（只读，用于把“已被拿走/收进容器”的物件排除在地面之外）。
 * `null` 表示既没人持有、也不是任何容器当前的内容，即仍在地面。
 * 与引擎一致：只认已物化的 `run.objectStates[id].contents`，不展开未物化的配置。
 */
function directHolderOf(state, objectId) {
  if (hasItem(state.run.inventory?.items, objectId)) return VIEWER_ID;
  for (const [npcId, npc] of Object.entries(state.run.npcs || {})) {
    if (hasItem(npc?.inventory?.items, objectId)) return npcId;
  }
  for (const containerId of Object.keys(state.world.objects || {})) {
    const contents = state.run.objectStates?.[containerId]?.contents;
    if (Array.isArray(contents) && contents.some((entry) => entryEntityId(entry) === objectId)) {
      return containerId;
    }
  }
  return null;
}

/**
 * 只做投影前置校验，不吞掉底层错误：
 * 缺 state / run.player.location → player_view_state_invalid；
 * 位置不在 world.places → player_view_location_unknown。
 */
function resolveLocation(state) {
  if (!state || typeof state !== 'object') {
    throw new ContractError('player_view_state_invalid', 'state');
  }
  if (!state.world || typeof state.world !== 'object') {
    throw new ContractError('player_view_state_invalid', 'world');
  }
  if (!state.run || typeof state.run !== 'object') {
    throw new ContractError('player_view_state_invalid', 'run');
  }
  const locationId = state.run.player?.location;
  if (typeof locationId !== 'string' || !locationId) {
    throw new ContractError('player_view_state_invalid', 'run.player.location');
  }
  const place = state.world.places?.[locationId];
  if (!place) throw new ContractError('player_view_location_unknown', locationId);
  return { locationId, place };
}

/** 门：有光时 `closed` 可见；`locked` 未验证，固定 `'unknown'`；无光时两者都 `'unknown'`。 */
function doorView(state, doorId, lit) {
  const door = doorStateOf(state, doorId);
  return {
    id: doorId,
    name: objectNameOf(state.world.objects?.[doorId], doorId),
    closed: lit ? door.closed : UNKNOWN,
    locked: UNKNOWN
  };
}

/**
 * 只列当前位置的直接连接：`from` 一定算，反向仅双向连接算；
 * 单向连接的另一端、未连接地点都不出现。
 */
function exitsAt(state, locationId, lit) {
  const connections = Array.isArray(state.world.connections) ? state.world.connections : [];
  const places = state.world.places || {};
  const exits = [];
  for (const connection of connections) {
    if (!connection || typeof connection !== 'object') continue;
    let to = null;
    if (connection.from === locationId) to = connection.to;
    else if (connection.bidirectional !== false && connection.to === locationId) to = connection.from;
    if (typeof to !== 'string' || !to) continue;
    const doorId = connection.doorId;
    exits.push({
      to,
      name: placeNameOf(places[to], to),
      door: typeof doorId === 'string' && doorId ? doorView(state, doorId, lit) : null
    });
  }
  exits.sort((left, right) =>
    compareIds(left.to, right.to)
    || compareIds(left.door?.id ?? '', right.door?.id ?? ''));
  return exits;
}

function peopleAt(state, locationId, lit) {
  if (!lit) return [];
  const people = [];
  for (const [npcId, npc] of Object.entries(state.run.npcs || {})) {
    if (!npc || npc.location !== locationId) continue;
    if (npc.hidden) continue; // 躲藏的 NPC 需要 search/observe 才会出现。
    people.push({
      id: npcId,
      name: objectNameOf(state.world.npcs?.[npcId], npc.name || npcId),
      asleep: npc.asleep === true
    });
  }
  people.sort(byId);
  return people;
}

/**
 * 地面物件：`place` 指向当前位置，且没有被任何人持有、也不是任何容器当前的内容。
 * 容器只给外壳，`contentsKnown` 恒为 false，不递归。
 */
function objectsAt(state, locationId, lit) {
  if (!lit) return [];
  const objects = [];
  for (const [objectId, object] of Object.entries(state.world.objects || {})) {
    if (!object || object.place !== locationId) continue;
    if (directHolderOf(state, objectId) !== null) continue;
    objects.push({
      id: objectId,
      name: objectNameOf(object, objectId),
      portable: object.portable === true,
      container: isContainerObject(state, objectId, object),
      contentsKnown: false
    });
  }
  objects.sort(byId);
  return objects;
}

/**
 * 玩家背包的直接条目：容器内容不展开。
 * 先确认 `run.inventory.items` 已存在再调用 `inventoryOf`，避免只读函数顺手初始化背包。
 */
function inventoryView(state) {
  if (!Array.isArray(state.run.inventory?.items)) return [];
  const items = [];
  for (const entry of inventoryOf(state, VIEWER_ID)) {
    const entityId = entryEntityId(entry);
    if (typeof entityId !== 'string' || !entityId) continue;
    const object = state.world.objects?.[entityId];
    items.push({
      itemId: entityId,
      name: state.world.items?.[entityId]?.name
        ?? (object ? objectNameOf(object, entityId) : entry.name ?? entityId),
      quantity: entry.quantity,
      portable: object ? object.portable === true : true,
      container: object ? isContainerObject(state, entityId, object) : false
    });
  }
  items.sort((left, right) => compareIds(left.itemId, right.itemId));
  return items;
}

function observationsView(state) {
  return (state.run.observations || [])
    .filter((observation) => observation && observation.observerId === VIEWER_ID)
    .map((observation) => pickFields(observation, OBSERVATION_FIELDS))
    .sort(byId);
}

function beliefsView(state) {
  return (state.run.beliefs || [])
    .filter((belief) => belief && belief.holderId === VIEWER_ID)
    .map((belief) => pickFields(belief, BELIEF_FIELDS))
    .sort(byId);
}

/**
 * 生成玩家视角的只读投影。纯函数：不写状态、不注册事件、不推进时钟。
 * 底层 `isPlaceLit` / `timePeriodOf` / `weatherAt` 的错误原样抛出，不静默回退成空视图。
 */
export function buildPlayerView(state) {
  const { locationId, place } = resolveLocation(state);
  // 先派生时段（顺带校验 clock），再取天气与光照。
  const timePeriod = timePeriodOf(state);
  const weather = weatherAt(state);
  const lit = isPlaceLit(state, locationId);

  return {
    schemaVersion: PLAYER_VIEW_SCHEMA_VERSION,
    surface: SURFACE,
    stateVersion: state.run.version,
    worldId: state.world.id ?? state.world.pack?.id,
    clock: state.run.clock,
    timePeriod,
    weather: { kind: weather.kind, intensity: weather.intensity },
    location: { id: locationId, name: placeNameOf(place, locationId), lit },
    exits: exitsAt(state, locationId, lit),
    people: peopleAt(state, locationId, lit),
    objects: objectsAt(state, locationId, lit),
    inventory: inventoryView(state),
    observations: observationsView(state),
    beliefs: beliefsView(state)
  };
}

import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  validateIntent, validateAction, validateEffect, validateEvent,
  validateObservation, validateBelief, validateToolResult,
  validateCommitReceipt, ContractError, FORBIDDEN_SAVE_KEYS
} from '../src/validate.mjs';
import {
  assertNoTechnicalCost, assertObservationSource,
  assertResolutionToolResultConsistency
} from '../src/invariants.mjs';
import { saveFileFromState } from '../src/save.mjs';
import {
  createIntimateRecord, isIntimatePrivate, transitionIntimate
} from './intimate.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const readWorld = (file) => JSON.parse(readFileSync(join(here, file), 'utf8'));

export const SEED_WORLD = readWorld('world-seed.json');
export const RIVER_FERRY_WORLD = readWorld('world-river-ferry.json');
export const STATION_LARGE_WORLD = readWorld('world-station-large.json');
export const WORLD_PACKS = Object.freeze({
  'neutral-post-station': SEED_WORLD,
  'river-ferry': RIVER_FERRY_WORLD,
  'station-large': STATION_LARGE_WORLD
});

export function loadWorldPack(packId) {
  const world = WORLD_PACKS[packId];
  if (!world) throw new ContractError('seed_world_pack_unknown', String(packId));
  return world;
}

function packOf(state) {
  return state?.world?.pack || {};
}

function intentAlias(state, kind) {
  const alias = packOf(state).intentAliases?.[kind];
  if (!alias || typeof alias !== 'object') throw new ContractError('seed_intent_alias_missing', kind);
  return alias;
}

function clone(value) {
  return structuredClone(value);
}

export const SOCIAL_MODEL_VERSION = 'social-0.1';

const SOCIAL_DIMENSIONS = Object.freeze({
  trust: [
    { tier: '陌生', min: 0, max: 19 },
    { tier: '戒备', min: 20, max: 39 },
    { tier: '接纳', min: 40, max: 59 },
    { tier: '信任', min: 60, max: 79 },
    { tier: '依赖', min: 80, max: 100 }
  ],
  attraction: [
    { tier: '无', min: 0, max: 19 },
    { tier: '轻微', min: 20, max: 49 },
    { tier: '明显', min: 50, max: 79 },
    { tier: '强烈', min: 80, max: 100 }
  ],
  tension: [
    { tier: '平静', min: 0, max: 19 },
    { tier: '微妙', min: 20, max: 44 },
    { tier: '暧昧', min: 45, max: 69 },
    { tier: '紧张', min: 70, max: 89 },
    { tier: '临界', min: 90, max: 100 }
  ],
  familiarity: [
    { tier: '初识', min: 0, max: 19 },
    { tier: '熟识', min: 20, max: 44 },
    { tier: '亲近', min: 45, max: 69 },
    { tier: '亲密', min: 70, max: 100 }
  ],
  level: [
    { tier: '敌视', min: 0, max: 19 },
    { tier: '警惕', min: 20, max: 39 },
    { tier: '中立', min: 40, max: 59 },
    { tier: '认可', min: 60, max: 79 },
    { tier: '敬重', min: 80, max: 100 }
  ]
});

const SOCIAL_DEFAULTS = Object.freeze({
  trust: 10,
  attraction: 0,
  tension: 0,
  familiarity: 0,
  level: 50
});

const SOCIAL_KIND_DIMENSIONS = Object.freeze({
  relationship: ['trust', 'attraction', 'tension', 'familiarity'],
  reputation: ['level']
});

const SOCIAL_LAST_EVENTS_MAX = 20;

/**
 * 9B-2b-2：intimate 关系门槛的默认值（均衡档）。
 *
 * 只对 `approach` / `propose` / `accept` 生效；分数取 NPC→player 的 8A 关系记录，
 * 缺记录用 `SOCIAL_DEFAULTS`。世界包可用 `rules.intimate.gates` 覆盖。
 */
export const DEFAULT_INTIMATE_GATES = Object.freeze({
  approach: Object.freeze({ familiarity: 20 }),
  propose: Object.freeze({ trust: 40, attraction: 20, familiarity: 20 }),
  accept: Object.freeze({ trust: 60, attraction: 50, tension: 45, familiarity: 45 })
});

const INTIMATE_GATE_PHASES = Object.freeze(Object.keys(DEFAULT_INTIMATE_GATES));
const INTIMATE_GATE_DIMENSIONS = Object.freeze(['trust', 'attraction', 'tension', 'familiarity']);
const INTIMATE_GATE_PHASE_SET = new Set(INTIMATE_GATE_PHASES);
const INTIMATE_GATE_DIMENSION_SET = new Set(INTIMATE_GATE_DIMENSIONS);

/**
 * 读取并合并 `rules.intimate.gates`。缺失 → 默认；部分覆盖 → 与默认逐 phase /
 * 逐 dimension 合并；未知键、未知 phase/dimension、非整数或越界 → `seed_intimate_rules_invalid`。
 * 纯读：不写 `world` 也不写 `run`；返回深拷贝。
 */
export function intimateGatesOf(world) {
  const intimate = world?.rules?.intimate;
  if (intimate === undefined) return clone(DEFAULT_INTIMATE_GATES);
  if (typeof intimate !== 'object' || intimate === null || Array.isArray(intimate)) {
    throw new ContractError('seed_intimate_rules_invalid', 'rules.intimate');
  }
  for (const key of Object.keys(intimate)) {
    if (key !== 'gates') throw new ContractError('seed_intimate_rules_invalid', key);
  }
  const gates = intimate.gates;
  if (gates === undefined) return clone(DEFAULT_INTIMATE_GATES);
  if (typeof gates !== 'object' || gates === null || Array.isArray(gates)) {
    throw new ContractError('seed_intimate_rules_invalid', 'rules.intimate.gates');
  }
  for (const phase of Object.keys(gates)) {
    if (!INTIMATE_GATE_PHASE_SET.has(phase)) {
      throw new ContractError('seed_intimate_rules_invalid', `phase:${phase}`);
    }
  }
  const merged = clone(DEFAULT_INTIMATE_GATES);
  for (const phase of INTIMATE_GATE_PHASES) {
    const override = gates[phase];
    if (override === undefined) continue;
    if (typeof override !== 'object' || override === null || Array.isArray(override)) {
      throw new ContractError('seed_intimate_rules_invalid', `phase:${phase}`);
    }
    for (const [dimension, value] of Object.entries(override)) {
      if (!INTIMATE_GATE_DIMENSION_SET.has(dimension)) {
        throw new ContractError('seed_intimate_rules_invalid', `${phase}:${dimension}`);
      }
      if (!Number.isInteger(value) || value < 0 || value > 100) {
        throw new ContractError('seed_intimate_rules_invalid', `${phase}:${dimension}`);
      }
      merged[phase][dimension] = value;
    }
  }
  return merged;
}

/**
 * 9B-2b-2：断言 NPC 对玩家的关系分数满足该事件的门槛。
 *
 * - 只对 `approach` / `propose` / `accept` 生效，其它事件直接返回 `true`；
 * - 分数取 `relationshipOf(state, 'engine', npcId, 'player')`，缺记录用 8A 默认值；
 * - 任一维度低于门槛 → `intimate_relationship_required`（detail `eventType:dimension`）；
 * - 只读：不初始化 `run.social`、不改分数、不写状态。
 */
export function assertIntimateGate(state, npcId, eventType) {
  if (!INTIMATE_GATE_PHASE_SET.has(eventType)) return true;
  const gates = intimateGatesOf(state.world);
  const required = gates[eventType] || {};
  const { scores } = relationshipOf(state, 'engine', npcId, 'player');
  for (const dimension of INTIMATE_GATE_DIMENSIONS) {
    const minimum = required[dimension];
    if (minimum === undefined) continue;
    if ((scores[dimension] ?? SOCIAL_DEFAULTS[dimension]) < minimum) {
      throw new ContractError('intimate_relationship_required', `${eventType}:${dimension}`);
    }
  }
  return true;
}

function seqId(prefix, value) {
  return `${prefix}-${String(value).padStart(6, '0')}`;
}

function objectOf(state, objectId) {
  const object = state.world.objects?.[objectId];
  if (!object) throw new ContractError('seed_object_unknown', objectId);
  return object;
}

export function contentsOf(state, objectId) {
  const object = objectOf(state, objectId);
  state.run.objectStates ||= {};
  state.run.objectStates[objectId] ||= {};
  const dynamic = state.run.objectStates[objectId];
  if (!Array.isArray(dynamic.contents)) dynamic.contents = clone(object.initialContents || []);
  return dynamic.contents;
}

function holderKind(state, holderId) {
  if (holderId === 'player') return 'player';
  const isNpc = Boolean(state.run.npcs?.[holderId]);
  const isObject = Boolean(state.world.objects?.[holderId]);
  if (isNpc && isObject) throw new ContractError('seed_holder_ambiguous', holderId);
  if (isNpc) return 'npc';
  if (isObject) return 'object';
  throw new ContractError('seed_holder_unknown', holderId);
}

export function inventoryOf(state, actorId) {
  const kind = holderKind(state, actorId);
  if (kind === 'player') {
    state.run.inventory ||= { items: [] };
    state.run.inventory.items ||= [];
    return state.run.inventory.items;
  }
  if (kind === 'npc') {
    const npc = state.run.npcs[actorId];
    npc.inventory ||= { items: [] };
    npc.inventory.items ||= [];
    return npc.inventory.items;
  }
  throw new ContractError('seed_actor_unavailable', actorId);
}

export function holderContents(state, holderId) {
  const kind = holderKind(state, holderId);
  if (kind === 'object') return contentsOf(state, holderId);
  return inventoryOf(state, holderId);
}

function entryEntityId(entry) {
  return entry.itemId !== undefined ? entry.itemId : entry.objectId;
}

function quantityOf(items, entityId) {
  return items.reduce((total, entry) => total + (entryEntityId(entry) === entityId ? entry.quantity : 0), 0);
}

function removeQuantity(items, entityId, quantity) {
  if (quantityOf(items, entityId) < quantity) throw new ContractError('seed_quantity_insufficient', entityId);
  let remaining = quantity;
  for (const entry of items) {
    if (entryEntityId(entry) !== entityId || remaining <= 0) continue;
    const removed = Math.min(entry.quantity, remaining);
    entry.quantity -= removed;
    remaining -= removed;
  }
  for (let i = items.length - 1; i >= 0; i -= 1) {
    if (items[i].quantity <= 0) items.splice(i, 1);
  }
}

function addQuantity(state, items, entityId, quantity, name) {
  const existing = items.find((entry) => entryEntityId(entry) === entityId);
  if (existing) {
    existing.quantity += quantity;
    return;
  }
  if (state.world.objects?.[entityId]) items.push({ objectId: entityId, quantity });
  else items.push({ itemId: entityId, name: name || entityId, quantity });
}

function isPortableEntity(state, entityId) {
  return Boolean(state.world.objects?.[entityId]) && state.world.objects[entityId].portable === true;
}

function dynamicContents(state, objectId) {
  return state.run.objectStates?.[objectId]?.contents;
}

function objectContains(state, outerId, innerId, depth = 0) {
  if (depth > 5) throw new ContractError('seed_container_depth_invalid', outerId);
  const contents = dynamicContents(state, outerId);
  if (!Array.isArray(contents)) return false;
  for (const entry of contents) {
    const id = entryEntityId(entry);
    if (id === innerId) return true;
    if (state.world.objects?.[id] && objectContains(state, id, innerId, depth + 1)) return true;
  }
  return false;
}

function directHolderOf(state, entityId) {
  const playerItems = state.run.inventory?.items;
  if (Array.isArray(playerItems) && playerItems.some((entry) => entryEntityId(entry) === entityId)) {
    return 'player';
  }
  for (const [npcId, npc] of Object.entries(state.run.npcs || {})) {
    if (Array.isArray(npc.inventory?.items) && npc.inventory.items.some((entry) => entryEntityId(entry) === entityId)) {
      return npcId;
    }
  }
  for (const id of Object.keys(state.world.objects || {})) {
    const contents = dynamicContents(state, id);
    if (Array.isArray(contents) && contents.some((entry) => entryEntityId(entry) === entityId)) {
      return id;
    }
  }
  return null;
}

function holderAccessible(state, holderId, actorId, depth = 0) {
  if (holderId === actorId) return true;
  if (depth > 5) throw new ContractError('seed_container_depth_invalid', holderId);
  if (holderId === 'player' || state.run.npcs?.[holderId]) return false;
  const object = state.world.objects?.[holderId];
  if (!object) return false;
  const direct = directHolderOf(state, holderId);
  if (direct) return holderAccessible(state, direct, actorId, depth + 1);
  return object.place === locationOf(state, actorId);
}

/** 持有者的有效地点：容器被谁拿着，就跟着谁走；没被拿才用世界包里的 place。 */
export function effectivePlaceOf(state, holderId, depth = 0) {
  if (depth > 5) throw new ContractError('seed_container_depth_invalid', holderId);
  if (holderId === 'player') return state.run.player?.location ?? null;
  if (state.run.npcs?.[holderId]) return state.run.npcs[holderId].location ?? null;
  const object = state.world.objects?.[holderId];
  if (!object) throw new ContractError('seed_holder_unknown', holderId);
  const direct = directHolderOf(state, holderId);
  if (direct) return effectivePlaceOf(state, direct, depth + 1);
  return object.place ?? null;
}

/** 源容器可操作：沿持有链可及（本人拿着的容器、或就在本人所在地点的容器）。 */
function sourceAccessible(state, actorId, sourceId) {
  const direct = directHolderOf(state, sourceId);
  if (!direct) {
    if (holderKind(state, sourceId) === 'object') {
      return state.world.objects[sourceId].place === locationOf(state, actorId);
    }
    return sourceId === actorId;
  }
  return holderAccessible(state, direct, actorId);
}

/** 对外查询：某个持有者/容器对某角色是否可及（同地点不等于可及，别人随身带着的容器不可及）。 */
export function isAccessibleTo(state, actorId, holderId) {
  return sourceAccessible(state, actorId, holderId);
}

function setHidden(state, actorId, hidden) {
  if (actorId === 'player') {
    if (hidden) state.run.player.hidden = hidden;
    else delete state.run.player.hidden;
    return;
  }
  const npc = state.run.npcs?.[actorId];
  if (!npc) return;
  if (hidden) npc.hidden = hidden;
  else delete npc.hidden;
}

function hiddenActorsAt(state, placeId) {
  const out = [];
  if (state.run.player?.hidden?.placeId === placeId) out.push('player');
  for (const [npcId, npc] of Object.entries(state.run.npcs || {})) {
    if (npc.hidden?.placeId === placeId) out.push(npcId);
  }
  return out;
}

function canSeeAt(state, actorId, placeId) {
  if (!isPlaceLit(state, placeId)) return false;
  if (actorId === 'player') return true;
  const npc = state.run.npcs?.[actorId];
  if (!npc) return false;
  return npc.attention !== 'blind' && npc.attention !== 'none';
}

function itemTagsOf(state, itemId) {
  const tags = state.world.items?.[itemId]?.tags;
  if (tags === undefined) return [];
  if (!Array.isArray(tags) || tags.length > 8 || tags.some((tag) => typeof tag !== 'string' || !tag)) {
    throw new ContractError('seed_item_tags_invalid', itemId);
  }
  return tags;
}

function itemUseOf(state, itemId) {
  const use = state.world.items?.[itemId]?.use;
  if (use === undefined) return null;
  if (typeof use !== 'object' || use === null) throw new ContractError('seed_item_use_invalid', itemId);
  for (const key of Object.keys(use)) {
    if (!['light', 'noise', 'minutes'].includes(key)) {
      throw new ContractError('seed_item_use_invalid', itemId);
    }
  }
  if (use.light !== undefined && (!Number.isInteger(use.light) || use.light < 1 || use.light > 3)) {
    throw new ContractError('seed_item_use_invalid', itemId);
  }
  if (use.noise !== undefined && (!Number.isInteger(use.noise) || use.noise < 0 || use.noise > 5)) {
    throw new ContractError('seed_item_use_invalid', itemId);
  }
  if (use.minutes !== undefined && (!Number.isInteger(use.minutes) || use.minutes < 1)) {
    throw new ContractError('seed_item_use_invalid', itemId);
  }
  return use;
}

function npcLabel(state, npcId) {
  return state.world.npcs?.[npcId]?.name || npcId;
}

function playerLabel(state) {
  return state.run.player?.name || '玩家';
}

function witnessesAt(state, placeId, actorId) {
  if (!isPlaceLit(state, placeId)) return [];
  const out = [];
  for (const [id, npc] of Object.entries(state.run.npcs || {})) {
    if (id === actorId || npc.alive === false || npc.asleep === true) continue;
    if (npc.location !== placeId) continue;
    if (npc.attention === 'none' || npc.attention === 'blind') continue;
    out.push(id);
  }
  return out;
}

/**
 * `rules.time` 默认值：05:00 / 07:00 / 18:00 / 20:00（从午夜起的分钟数）。
 * 纯配置，不写进状态：整个 `rules.time` 缺失时用默认值；一旦出现则四个键必须齐全，
 * 且是 0–1440 的整数、严格递增，否则报 `seed_time_rules_invalid`。
 */
const DEFAULT_TIME_RULES = Object.freeze({
  dawnStart: 300, dayStart: 420, duskStart: 1080, nightStart: 1200
});
const TIME_RULE_KEYS = Object.freeze(Object.keys(DEFAULT_TIME_RULES));

function timeRulesOf(world) {
  const time = world?.rules?.time;
  if (time === undefined) return DEFAULT_TIME_RULES;
  if (typeof time !== 'object' || time === null || Array.isArray(time)) {
    throw new ContractError('seed_time_rules_invalid', 'rules.time');
  }
  for (const key of Object.keys(time)) {
    if (!TIME_RULE_KEYS.includes(key)) throw new ContractError('seed_time_rules_invalid', key);
  }
  for (const key of TIME_RULE_KEYS) {
    const value = time[key];
    if (!Number.isInteger(value) || value < 0 || value > 1440) {
      throw new ContractError('seed_time_rules_invalid', key);
    }
  }
  if (!(time.dawnStart < time.dayStart && time.dayStart < time.duskStart && time.duskStart < time.nightStart)) {
    throw new ContractError('seed_time_rules_invalid', 'order');
  }
  return time;
}

function skylightOf(state, placeId) {
  const place = state.world.places?.[placeId];
  if (!place || place.skylight === undefined) return false;
  if (typeof place.skylight !== 'boolean') {
    throw new ContractError('seed_place_skylight_invalid', placeId);
  }
  return place.skylight;
}

/** `run.clock` 必须是实际数值类型的非负整数：不做 Number() 强转、不截断、不默认。 */
function assertClock(clock) {
  if (typeof clock !== 'number' || !Number.isInteger(clock) || clock < 0) {
    throw new ContractError('seed_clock_invalid', String(clock));
  }
  return clock;
}

/** 世界侧的时段/光照配置校验：`rules.time` 整段缺失合法，`places[].skylight` 可选 boolean。 */
function assertWorldTimeLighting(world) {
  timeRulesOf(world);
  const places = world?.places;
  if (places && typeof places === 'object' && !Array.isArray(places)) {
    for (const placeId of Object.keys(places)) {
      const skylight = places[placeId]?.skylight;
      if (skylight !== undefined && typeof skylight !== 'boolean') {
        throw new ContractError('seed_place_skylight_invalid', placeId);
      }
    }
  }
}

/**
 * 8B-1 的参考导入校验：`rules.time` / `places[].skylight` / `run.clock`。
 * 供 `prepareSaveImport({ validateCandidate })` 使用；不改变通用存档格式校验。
 */
export function validateReferenceTimeLighting(world, clock) {
  assertWorldTimeLighting(world);
  assertClock(clock);
  return true;
}

/**
 * 时段是 clock 的纯派生值，不写状态、不推进时钟。
 * minute = clock % 1440；[0,dawnStart) 与 [nightStart,1440) 是 night。
 * clock 缺失/非数值/负数/小数一律 `seed_clock_invalid`，不默认成 night。
 */
export function timePeriodOf(state) {
  const { dawnStart, dayStart, duskStart, nightStart } = timeRulesOf(state?.world);
  const minute = assertClock(state?.run?.clock) % 1440;
  if (minute < dawnStart || minute >= nightStart) return 'night';
  if (minute < dayStart) return 'dawn';
  if (minute < duskStart) return 'day';
  return 'dusk';
}

/**
 * 天气是 `run.clock` + `rules.weather` 的纯派生值，没有 `run.weather` 状态。
 * 缺省配置：永远 clear、零修正。序列元素支持字符串或 `{kind,intensity}`。
 */
const WEATHER_KINDS = Object.freeze(['clear', 'overcast', 'rain', 'snow', 'fog', 'storm']);
const WEATHER_SEQUENCE_LIMIT = 64;
const WEATHER_TRACE_TTL_MINUTES = 30;
const DEFAULT_WEATHER = Object.freeze({
  kind: 'clear', intensity: 0, index: 0, periodMinutes: null
});

function weatherEntryOf(entry) {
  if (typeof entry === 'string') {
    if (!WEATHER_KINDS.includes(entry)) throw new ContractError('seed_weather_invalid', entry);
    return { kind: entry, intensity: entry === 'clear' || entry === 'overcast' ? 0 : 1 };
  }
  if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
    throw new ContractError('seed_weather_invalid', 'sequence');
  }
  for (const key of Object.keys(entry)) {
    if (key !== 'kind' && key !== 'intensity') throw new ContractError('seed_weather_invalid', key);
  }
  const kind = entry.kind;
  if (typeof kind !== 'string' || !WEATHER_KINDS.includes(kind)) {
    throw new ContractError('seed_weather_invalid', String(kind));
  }
  const calm = kind === 'clear' || kind === 'overcast';
  if (entry.intensity === undefined) return { kind, intensity: calm ? 0 : 1 };
  if (!Number.isInteger(entry.intensity)) {
    throw new ContractError('seed_weather_invalid', `${kind}:${entry.intensity}`);
  }
  const invalid = calm ? entry.intensity !== 0 : entry.intensity < 1 || entry.intensity > 2;
  if (invalid) throw new ContractError('seed_weather_invalid', `${kind}:${entry.intensity}`);
  return { kind, intensity: entry.intensity };
}

/** `rules.weather` 整段缺失返回 null（永远 clear）；出现时只允许 periodMinutes / sequence。 */
function weatherRulesOf(world) {
  const weather = world?.rules?.weather;
  if (weather === undefined) return null;
  if (typeof weather !== 'object' || weather === null || Array.isArray(weather)) {
    throw new ContractError('seed_weather_invalid', 'rules.weather');
  }
  for (const key of Object.keys(weather)) {
    if (key !== 'periodMinutes' && key !== 'sequence') throw new ContractError('seed_weather_invalid', key);
  }
  if (!Number.isInteger(weather.periodMinutes) || weather.periodMinutes <= 0) {
    throw new ContractError('seed_weather_invalid', 'periodMinutes');
  }
  const sequence = weather.sequence;
  if (!Array.isArray(sequence) || sequence.length === 0 || sequence.length > WEATHER_SEQUENCE_LIMIT) {
    throw new ContractError('seed_weather_invalid', 'sequence');
  }
  return {
    periodMinutes: weather.periodMinutes,
    sequence: sequence.map(weatherEntryOf)
  };
}

/** 8B-2 的参考导入校验：`rules.weather` 缺失合法，出现时必须整体合法。 */
export function validateReferenceWeather(world) {
  weatherRulesOf(world);
  return true;
}

/**
 * 按 clock 派生当前天气。纯派生，不写状态、不推进时钟。
 * clock 先校验：缺省配置也照样拒绝坏时钟（不因没有 sequence 就跳过）。
 * index = floor(clock / periodMinutes) % sequence.length；跨段循环，不跨天。
 */
export function weatherAt(state, clock = state.run?.clock) {
  const minute = assertClock(clock);
  const rules = weatherRulesOf(state?.world);
  if (!rules) return { ...DEFAULT_WEATHER };
  const index = Math.floor(minute / rules.periodMinutes) % rules.sequence.length;
  const entry = rules.sequence[index];
  return { kind: entry.kind, intensity: entry.intensity, index, periodMinutes: rules.periodMinutes };
}

/** 声音跨地点衰减：雨/雪按强度吸声，暴风雨再多一档；其余保持基础 1。 */
function weatherSoundDecay(weather) {
  if (weather.kind === 'rain' || weather.kind === 'snow') return 1 + weather.intensity;
  if (weather.kind === 'storm') return 1 + weather.intensity + 1;
  return 1;
}

/** 光跨地点衰减：雾按强度衰减，暴风雨再多一档；其余保持基础 1。 */
function weatherLightDecay(weather) {
  if (weather.kind === 'fog') return 1 + weather.intensity;
  if (weather.kind === 'storm') return 1 + 1;
  return 1;
}

/**
 * 雨/暴风雨冲刷露天新痕迹：`expiresAt = trace.clock + 30`。
 * 室内（skylight:false）与雪/其它天气不设置；只作用于新痕迹，不追溯旧痕迹。
 */
function weatherTraceExpiresAt(state, trace) {
  const weather = weatherAt(state, trace?.clock);
  if (weather.kind !== 'rain' && weather.kind !== 'storm') return undefined;
  if (state.world.places?.[trace?.placeId]?.skylight !== true) return undefined;
  return trace.clock + WEATHER_TRACE_TTL_MINUTES;
}

/**
 * 还能被观察到的痕迹：排除 covered，以及天气导致的过期条目。
 * 过期只影响“现在能不能看见”，不删除 `run.traces` 里的历史记录。
 */
export function visibleTracesAt(state, placeId) {
  const clock = assertClock(state.run?.clock);
  return (state.run.traces || []).filter((trace) => {
    if (trace.placeId !== placeId) return false;
    if (trace.visibility === 'covered') return false;
    return !(trace.expiresAt !== undefined && clock >= trace.expiresAt);
  });
}

/**
 * 昏暗/露天地点只有在场静态光源（objects[*].light.level > 0）或随身光源（玩家物品）时才算看得见。
 * `skylight:true` 的地点白天/黄昏有环境光；夜晚仍要光源。`skylight` 缺失或 false 完全沿用 `dark` 逻辑。
 */
export function isPlaceLit(state, placeId) {
  const place = state.world.places?.[placeId];
  const skylight = skylightOf(state, placeId);
  if (skylight) {
    if (timePeriodOf(state) !== 'night') return true;
  } else if (!place?.dark) {
    return true;
  }
  for (const object of Object.values(state.world.objects || {})) {
    if (object?.place !== placeId || object.light === undefined) continue;
    const level = object.light?.level;
    if (!Number.isInteger(level) || level < 1 || level > 3) {
      throw new ContractError('seed_light_invalid', object.id);
    }
    return true;
  }
  // 随身光源：在场玩家或 NPC 携带的物品定义带 light.level。
  const carriedBy = [];
  if (state.run.player?.location === placeId) {
    carriedBy.push(state.run.inventory?.items || []);
  }
  for (const npc of Object.values(state.run.npcs || {})) {
    if (npc.location === placeId) carriedBy.push(npc.inventory?.items || []);
  }
  for (const items of carriedBy) {
    for (const item of items) {
      const light = state.world.items?.[item.itemId]?.light;
      if (light === undefined) continue;
      const level = light?.level;
      if (!Number.isInteger(level) || level < 1 || level > 3) {
        throw new ContractError('seed_light_invalid', item.itemId);
      }
      return true;
    }
  }
  return false;
}

/**
 * 能听见/看见的 NPC：活着、醒着、注意力未完全关闭。
 * attention=blind 只影响视觉通道（由调用方在 sight 处过滤），不影响听力；
 * attention=none 表示整体不感知，所有通道排除。
 */
function sensoryObserversAt(state, placeId) {
  const out = [];
  for (const [id, npc] of Object.entries(state.run.npcs || {})) {
    if (npc.alive === false || npc.asleep === true) continue;
    if (npc.attention === 'none') continue;
    if (npc.location !== placeId) continue;
    out.push(id);
  }
  return out;
}

function hearingOffset(state, npcId) {
  const hearing = state.world.npcs?.[npcId]?.senses?.hearing;
  if (hearing === undefined || hearing === 'normal') return 0;
  if (hearing === 'keen') return 1;
  if (hearing === 'none') return null;
  throw new ContractError('seed_senses_invalid', npcId);
}

/**
 * 声/光的定性传播：按连接图取每个地点能收到的最高强度。
 * 关着的门阻断传播；quiet 地点额外衰减 1（仅声音）。
 * floor 是保留下限（不含）：声音用 -1 以保留 0 级（供 keen 偏移判定），光用 0。
 * 不依赖 minutes，不产生观察——由调用方决定观察者。
 */
function propagationLevels(state, fromPlaceId, { start, decay, quietPenalty, floor = 0 }) {
  const levels = new Map([[fromPlaceId, start]]);
  const queue = [{ place: fromPlaceId, level: start }];
  while (queue.length) {
    queue.sort((left, right) => right.level - left.level);
    const current = queue.shift();
    if ((levels.get(current.place) ?? -Infinity) > current.level) continue;
    if (current.level <= 0) continue;
    for (const connection of connectionsOf(state)) {
      let other = null;
      if (connection.from === current.place) other = connection.to;
      else if (connection.bidirectional !== false && connection.to === current.place) other = connection.from;
      if (!other) continue;
      if (connection.doorId) {
        const door = doorStateOf(state, connection.doorId);
        if (door.closed) continue;
      }
      let next = current.level - decay;
      if (quietPenalty && state.world.places?.[other]?.quiet === true) next -= 1;
      if (next <= floor) continue;
      if ((levels.get(other) ?? -Infinity) >= next) continue;
      levels.set(other, next);
      queue.push({ place: other, level: next });
    }
  }
  return levels;
}

/**
 * 事件后按声/光传播生成远端观察。
 * 同屋已有目击的人不重复收声；玩家作为观察者时不受 NPC 感官配置影响。
 * 传播只产生 Observation，不产生 Belief（听见≠知道发生了什么）。
 * 声音用 floor=-1 保留 0 级：normal 听不到，keen 的 +1 才能多听一档；
 * blind 只限制视觉（含光），不限制听力；attention=none 才是全感知关闭。
 */
function propagateSensoryObservations(state, event, { actorId, seen }) {
  const drafts = [];
  const source = event.placeId;
  const weather = weatherAt(state, state.run.clock);
  const noise = Number(event.byproducts?.noise) || 0;
  if (noise > 0) {
    const sourceName = placeLabel(state, source);
    const levels = propagationLevels(state, source, {
      start: noise, decay: weatherSoundDecay(weather), quietPenalty: true, floor: -1
    });
    for (const [placeId, level] of levels) {
      const observers = sensoryObserversAt(state, placeId);
      if (state.run.player?.location === placeId && actorId !== 'player') observers.push('player');
      for (const observerId of observers) {
        if (observerId === actorId || seen.has(observerId)) continue;
        let effective = level;
        if (observerId !== 'player') {
          const offset = hearingOffset(state, observerId);
          if (offset === null) continue;
          effective += offset;
        }
        if (effective < 1) continue;
        drafts.push({
          observerId,
          channel: 'sound',
          fact: placeId === source ? '身边传来响动。' : `从${sourceName}方向传来响动。`,
          confidence: 0.7,
          placeId
        });
      }
    }
  }
  const lightEffect = event.effects.find((effect) => effect.type === 'light.emit');
  const light = Number(event.byproducts?.light) || 0;
  if (light > 0) {
    const lightSource = lightEffect?.placeId || source;
    if (!state.world.places?.[lightSource]) {
      throw new ContractError('seed_place_unknown', String(lightSource));
    }
    const lightSourceName = placeLabel(state, lightSource);
    const levels = propagationLevels(state, lightSource, {
      start: light, decay: weatherLightDecay(weather), quietPenalty: false, floor: 0
    });
    for (const [placeId, level] of levels) {
      const observers = sensoryObserversAt(state, placeId)
        .filter((npcId) => state.run.npcs?.[npcId]?.attention !== 'blind');
      if (state.run.player?.location === placeId && actorId !== 'player') observers.push('player');
      for (const observerId of observers) {
        if (observerId === actorId || seen.has(observerId)) continue;
        drafts.push({
          observerId,
          channel: 'sight',
          fact: placeId === lightSource
            ? '身边亮起了光。'
            : `从${lightSourceName}方向透过来光。`,
          confidence: 0.8,
          placeId
        });
      }
    }
  }
  return drafts;
}

function placeLabel(state, placeId) {
  return state.world.places?.[placeId]?.name || placeId;
}

function actorLabel(state, actorId) {
  return actorId === 'player' ? playerLabel(state) : npcLabel(state, actorId);
}

function locationOf(state, actorId) {
  if (actorId === 'player') return state.run.player?.location ?? null;
  return state.run.npcs?.[actorId]?.location ?? null;
}

function connectionsOf(state) {
  const list = state.world.connections;
  return Array.isArray(list) ? list : [];
}

function stepMinutes(connection) {
  const value = connection.minutes;
  if (value === undefined) return 1;
  if (!Number.isInteger(value) || value <= 0) {
    throw new ContractError('seed_connection_minutes_invalid', JSON.stringify(connection));
  }
  return value;
}

/**
 * 按 minutes 最短（同分钟取步数最少）寻路，确定性。
 * passableDoor 为 null 时是纯拓扑寻路（findRoute，不看门状态）；
 * 传入判定函数时，锁住/关着的门视为不可通行，用于移动绕路。
 */
function traverseRoute(state, fromId, toId, passableDoor) {
  if (fromId === toId) return [];
  const places = state.world.places || {};
  const connections = connectionsOf(state);
  if (!connections.length) return null;
  const best = new Map([[fromId, { minutes: 0, steps: [] }]]);
  const queue = [{ place: fromId, minutes: 0, steps: [] }];
  while (queue.length) {
    queue.sort((left, right) => left.minutes - right.minutes || left.steps.length - right.steps.length);
    const current = queue.shift();
    if (current.place === toId) return current.steps;
    if ((best.get(current.place)?.minutes ?? Infinity) < current.minutes) continue;
    for (const connection of connections) {
      for (const endpoint of ['from', 'to']) {
        if (typeof connection[endpoint] !== 'string' || !places[connection[endpoint]]) {
          throw new ContractError('seed_connection_invalid', JSON.stringify(connection));
        }
      }
      let other = null;
      if (connection.from === current.place) other = connection.to;
      else if (connection.bidirectional !== false && connection.to === current.place) other = connection.from;
      if (!other) continue;
      if (connection.doorId && passableDoor) {
        const door = doorStateOf(state, connection.doorId);
        if (!passableDoor(door)) continue;
      }
      const minutes = current.minutes + stepMinutes(connection);
      const steps = [...current.steps, {
        from: current.place, to: other,
        doorId: connection.doorId || null,
        minutes: stepMinutes(connection)
      }];
      const known = best.get(other);
      if (known && (known.minutes < minutes || (known.minutes === minutes && known.steps.length <= steps.length))) continue;
      best.set(other, { minutes, steps });
      queue.push({ place: other, minutes, steps });
    }
  }
  return null;
}

export function findRoute(state, fromId, toId) {
  return traverseRoute(state, fromId, toId, null);
}

function doorConfigOf(state, objectId) {
  const object = objectOf(state, objectId);
  if (typeof object.door !== 'object' || object.door === null) {
    throw new ContractError('seed_object_not_door', objectId);
  }
  const noise = object.door.noiseLevel === undefined ? 2 : object.door.noiseLevel;
  if (!Number.isInteger(noise) || noise < 0 || noise > 5) {
    throw new ContractError('seed_door_noise_invalid', objectId);
  }
  return object.door;
}

/** 只读：未提交过门状态时返回由世界包推导的初始值，不写入 run。 */
export function doorStateOf(state, objectId) {
  const config = doorConfigOf(state, objectId);
  const dynamic = state.run.objectStates?.[objectId]?.door;
  if (dynamic) return dynamic;
  return {
    closed: config.closed !== false,
    locked: config.locked === true
  };
}

/** 只在提交路径调用：创建/取用运行时门状态。 */
function ensureDoorState(state, objectId) {
  const config = doorConfigOf(state, objectId);
  state.run.objectStates ||= {};
  state.run.objectStates[objectId] ||= {};
  const dynamic = state.run.objectStates[objectId];
  if (!dynamic.door) {
    dynamic.door = {
      closed: config.closed !== false,
      locked: config.locked === true
    };
  }
  return dynamic.door;
}

function doorAdjacentPlaces(state, doorId) {
  const places = new Set();
  for (const connection of connectionsOf(state)) {
    if (connection.doorId !== doorId) continue;
    places.add(connection.from);
    places.add(connection.to);
  }
  return [...places];
}

function actorAtDoor(state, doorId, actorId) {
  const location = locationOf(state, actorId);
  return location != null && doorAdjacentPlaces(state, doorId).includes(location);
}

function requestIdOf(action) {
  const value = action?.params?.requestId;
  if (value === undefined) return null;
  if (typeof value !== 'string' || !value || value.length > 120) {
    throw new ContractError('seed_request_id_invalid');
  }
  return value;
}

function requestLogEntry(state, requestId) {
  if (!Array.isArray(state.run.requestLog)) return null;
  return state.run.requestLog.find((entry) => entry?.id === requestId) || null;
}

function assertRequestAvailable(state, requestId) {
  if (!requestId) return;
  const existing = requestLogEntry(state, requestId);
  if (existing) throw new ContractError('seed_request_duplicate', existing.segmentId);
}

export function blockedResult(state, { action, reason, tool }) {
  assertRequestAvailable(state, requestIdOf(action));
  const resolution = {
    access: 'understood', goal: 'blocked', commit: 'none',
    narration: 'pending', reason, source: 'rule'
  };
  const toolResult = {
    access: 'understood', goal: 'blocked', commit: 'none',
    narration: 'pending', reason, tool, delta: {}
  };
  assertResolutionToolResultConsistency(resolution, toolResult);
  validateToolResult(toolResult);
  return { state, resolution, toolResult, receipt: null, event: null, observations: [], beliefs: [] };
}

export function technicalFailure(state, reason = 'api_down') {
  const resolution = {
    access: 'unavailable', goal: 'not_started', commit: 'none',
    narration: 'pending', reason, source: 'system'
  };
  const toolResult = {
    access: 'unavailable', goal: 'not_started', commit: 'none',
    narration: 'pending', reason, tool: 'attempt', delta: {}
  };
  assertNoTechnicalCost({ resolution, toolResult });
  return { state, resolution, toolResult, receipt: null, event: null, observations: [], beliefs: [] };
}

export function registerEvent(state, event) {
  validateEvent(event);
  state.run.events ||= [];
  state.run.events.push(event);
  return event;
}

export function registerObservation(state, observation) {
  validateObservation(observation);
  assertObservationSource(observation, {
    eventExists: (id) => (state.run.events || []).some((event) => event.id === id)
  });
  state.run.observations ||= [];
  state.run.observations.push(observation);
  const npc = state.run.npcs?.[observation.observerId];
  if (npc) {
    npc.observations ||= [];
    npc.observations.push(observation);
  }
  return observation;
}

export function registerBelief(state, belief) {
  validateBelief(belief);
  state.run.beliefs ||= [];
  state.run.beliefs.push(belief);
  const npc = state.run.npcs?.[belief.holderId];
  if (npc) {
    npc.beliefs ||= [];
    npc.beliefs.push(belief);
  }
  return belief;
}

function relationshipScores() {
  return {
    trust: SOCIAL_DEFAULTS.trust,
    attraction: SOCIAL_DEFAULTS.attraction,
    tension: SOCIAL_DEFAULTS.tension,
    familiarity: SOCIAL_DEFAULTS.familiarity
  };
}

function socialStore(state) {
  state.run.social ||= { relationships: {}, reputation: {} };
  state.run.social.relationships ||= {};
  state.run.social.reputation ||= {};
  return state.run.social;
}

function assertSocialActor(state, id) {
  if (id === 'player') return;
  if (!state.run.npcs?.[id]) throw new ContractError('social_actor_unknown', String(id));
}

function assertSocialCaller(callerId, observerId) {
  if (callerId !== observerId && callerId !== 'engine') {
    throw new ContractError('social_view_denied', String(callerId));
  }
}

function socialTierEntry(dimension, score) {
  const tiers = SOCIAL_DIMENSIONS[dimension];
  if (!tiers) throw new ContractError('social_dimension_invalid', String(dimension));
  if (typeof score !== 'number' || !Number.isFinite(score) || score < 0 || score > 100) {
    throw new ContractError('social_score_invalid', String(score));
  }
  const entry = tiers.find((item) => score >= item.min && score <= item.max);
  if (!entry) throw new ContractError('social_score_invalid', String(score));
  return entry;
}

function socialTierIndex(dimension, score) {
  const tiers = SOCIAL_DIMENSIONS[dimension];
  if (!tiers) throw new ContractError('social_dimension_invalid', String(dimension));
  socialTierEntry(dimension, score);
  return tiers.findIndex((item) => score >= item.min && score <= item.max);
}

export function tierOf(kind, dimension, score) {
  const dimensions = SOCIAL_KIND_DIMENSIONS[kind];
  if (!dimensions || !dimensions.includes(dimension)) {
    throw new ContractError('social_dimension_invalid', `${kind}:${dimension}`);
  }
  return socialTierEntry(dimension, score).tier;
}

export function relationshipOf(state, callerId, observerId, subjectId) {
  assertSocialCaller(callerId, observerId);
  assertSocialActor(state, observerId);
  assertSocialActor(state, subjectId);
  const record = state.run.social?.relationships?.[observerId]?.[subjectId];
  if (!record) return { scores: relationshipScores(), lastEvents: [] };
  return {
    scores: { ...relationshipScores(), ...(record.scores || {}) },
    lastEvents: clone(record.lastEvents || [])
  };
}

export function reputationOf(state, callerId, observerId, subjectId) {
  assertSocialCaller(callerId, observerId);
  assertSocialActor(state, observerId);
  assertSocialActor(state, subjectId);
  const record = state.run.social?.reputation?.[observerId]?.[subjectId];
  if (!record) return { score: SOCIAL_DEFAULTS.level, lastEvents: [] };
  return {
    score: record.score ?? SOCIAL_DEFAULTS.level,
    lastEvents: clone(record.lastEvents || [])
  };
}

export function visibleAttitudeOf(state, viewerId, observerId, subjectId, dimension = 'trust') {
  assertSocialActor(state, viewerId);
  assertSocialActor(state, observerId);
  assertSocialActor(state, subjectId);
  if (viewerId !== observerId) {
    return { visible: false, tier: 'unknown', impression: '', source: 'unknown' };
  }
  if (dimension === 'level') {
    const record = state.run.social?.reputation?.[observerId]?.[subjectId];
    const score = record?.score ?? SOCIAL_DEFAULTS.level;
    return { visible: true, tier: tierOf('reputation', 'level', score), impression: '', source: 'self' };
  }
  if (!SOCIAL_KIND_DIMENSIONS.relationship.includes(dimension)) {
    throw new ContractError('social_dimension_invalid', String(dimension));
  }
  const record = state.run.social?.relationships?.[observerId]?.[subjectId];
  const score = record?.scores?.[dimension] ?? SOCIAL_DEFAULTS[dimension];
  return { visible: true, tier: tierOf('relationship', dimension, score), impression: '', source: 'self' };
}

function applySocialRecord(record, { kind, dimension, delta, reason, eventId, current }) {
  const lastEvents = record.lastEvents;
  record.appliedEvents ||= [];
  const duplicate = record.appliedEvents.some((entry) =>
    entry?.eventId === eventId && entry?.dimension === dimension);
  if (duplicate) {
    return kind === 'relationship'
      ? { scores: { ...record.scores }, lastEvents: clone(lastEvents) }
      : { score: record.score, lastEvents: clone(lastEvents) };
  }

  const currentScore = current;
  const currentIndex = socialTierIndex(dimension, currentScore);
  const rawScore = Math.max(0, Math.min(100, currentScore + delta));
  let nextScore = rawScore;
  let clamped = false;
  const rawIndex = socialTierIndex(dimension, rawScore);
  if (rawIndex > currentIndex + 1) {
    nextScore = SOCIAL_DIMENSIONS[dimension][currentIndex + 1].max;
    clamped = true;
  } else if (rawIndex < currentIndex - 1) {
    nextScore = SOCIAL_DIMENSIONS[dimension][currentIndex - 1].min;
    clamped = true;
  }

  const fromTier = socialTierEntry(dimension, currentScore).tier;
  const toTier = socialTierEntry(dimension, nextScore).tier;
  const appliedDelta = nextScore - currentScore;
  lastEvents.push({
    eventId,
    dimension,
    reason,
    requestedDelta: delta,
    appliedDelta,
    fromScore: currentScore,
    toScore: nextScore,
    fromTier,
    toTier,
    clamped
  });
  record.appliedEvents.push({ eventId, dimension });
  if (lastEvents.length > SOCIAL_LAST_EVENTS_MAX) {
    lastEvents.splice(0, lastEvents.length - SOCIAL_LAST_EVENTS_MAX);
  }

  if (kind === 'relationship') {
    record.scores[dimension] = nextScore;
    return { scores: { ...record.scores }, lastEvents: clone(lastEvents) };
  }
  record.score = nextScore;
  return { score: record.score, lastEvents: clone(lastEvents) };
}

export function applySocialChange(state, change, { eventId = null } = {}) {
  validateEffect(change);
  if (change.type !== 'social.change') throw new ContractError('social_change_invalid');
  const boundEventId = eventId || change.eventId;
  if (boundEventId === 'self') throw new ContractError('social_event_required', 'self');
  if (!state.run.events?.some((event) => event.id === boundEventId)) {
    throw new ContractError('social_event_required', String(boundEventId));
  }
  assertSocialActor(state, change.observerId);
  assertSocialActor(state, change.subjectId);
  const store = socialStore(state);

  if (change.kind === 'relationship') {
    store.relationships[change.observerId] ||= {};
    let record = store.relationships[change.observerId][change.subjectId];
    if (!record) {
      record = { scores: relationshipScores(), lastEvents: [], appliedEvents: [] };
      store.relationships[change.observerId][change.subjectId] = record;
    }
    record.scores ||= relationshipScores();
    record.lastEvents ||= [];
    record.appliedEvents ||= [];
    const current = record.scores[change.dimension] ?? SOCIAL_DEFAULTS[change.dimension];
    return applySocialRecord(record, {
      kind: 'relationship', dimension: change.dimension, delta: change.delta,
      reason: change.reason, eventId: boundEventId, current
    });
  }

  store.reputation[change.observerId] ||= {};
  let record = store.reputation[change.observerId][change.subjectId];
  if (!record) {
    record = { score: SOCIAL_DEFAULTS.level, lastEvents: [], appliedEvents: [] };
    store.reputation[change.observerId][change.subjectId] = record;
  }
  record.lastEvents ||= [];
  record.appliedEvents ||= [];
  return applySocialRecord(record, {
    kind: 'reputation', dimension: 'level', delta: change.delta,
    reason: change.reason, eventId: boundEventId,
    current: record.score ?? SOCIAL_DEFAULTS.level
  });
}

function applyEffectToState(state, effect) {
  validateEffect(effect);
  if (effect.type === 'inventory.transfer') {
    const entityId = effect.itemId;
    if (state.world.objects?.[entityId]) {
      if (!isPortableEntity(state, entityId)) {
        throw new ContractError('seed_object_not_portable', entityId);
      }
      if (effect.quantity !== 1) {
        throw new ContractError('seed_object_quantity_invalid', entityId);
      }
      if (effect.to === entityId || objectContains(state, entityId, effect.to)) {
        throw new ContractError('seed_container_cycle', entityId);
      }
    }
    const from = holderContents(state, effect.from);
    const to = holderContents(state, effect.to);
    const item = state.world.items?.[entityId];
    removeQuantity(from, entityId, effect.quantity);
    addQuantity(state, to, entityId, effect.quantity, item?.name);
    return;
  }
  if (effect.type === 'inventory.consume') {
    const inventory = holderContents(state, effect.holderId);
    removeQuantity(inventory, effect.itemId, effect.quantity);
    return;
  }
  if (effect.type === 'trace.add') {
    state.run.traces ||= [];
    // 雨/暴风雨在露天地点给新痕迹加 expiresAt；室内与其它天气保持原样。
    // effect 本身仍只含协议允许的键，扩展字段只写进 run.traces 的运行时记录。
    const trace = clone(effect.trace);
    const expiresAt = weatherTraceExpiresAt(state, trace);
    if (expiresAt !== undefined) trace.expiresAt = expiresAt;
    state.run.traces.push(trace);
    return;
  }
  if (effect.type === 'state.set') {
    // P01：`search` 解除隐藏必须是**同一次提交**里的效果，不能再提交后改状态。
    // 这里只接受“清除”（`value === null`）：躲藏仍只能由 `hide` 动作路径产生，
    // 公开 effect 不能反过来给别人写隐藏状态（那会绕过 `seen` 判定）。
    if (effect.path === 'hidden') {
      if (effect.value !== null) {
        throw new ContractError('seed_effect_unsupported', `state.set:${effect.entityId}.hidden`);
      }
      if (effect.entityId !== 'player' && !state.run.npcs?.[effect.entityId]) {
        throw new ContractError('seed_actor_unavailable', effect.entityId);
      }
      setHidden(state, effect.entityId, null);
      return;
    }
    if (effect.path === 'location' && (effect.entityId === 'player' || state.run.npcs?.[effect.entityId])) {
      if (!state.world.places?.[effect.value]) {
        throw new ContractError('seed_place_unknown', String(effect.value));
      }
      if (effect.entityId === 'player') state.run.player.location = effect.value;
      else state.run.npcs[effect.entityId].location = effect.value;
      return;
    }
    throw new ContractError('seed_effect_unsupported', `state.set:${effect.entityId}.${effect.path}`);
  }
  if (effect.type === 'door.state') {
    const runtime = ensureDoorState(state, effect.objectId);
    if (effect.set.closed !== undefined) runtime.closed = effect.set.closed;
    if (effect.set.locked !== undefined) runtime.locked = effect.set.locked;
    return;
  }
  if (effect.type === 'light.emit') {
    // 瞬时副作用：由 Event.byproducts 与感知传播消费，本身没有持久世界状态。
    // reference profile 暂限定每片段最多一条，多条在 commitAction 提交前拒绝。
    return;
  }
  if (effect.type === 'intimate.change') {
    // 9B-2a：intimate 记录是权威状态的一部分，由 9B-1 纯状态机裁决阶段转移。
    // 抛错（结构或游戏原因）即整个 commit 候选失败：run.intimate 只在成功路径写回。
    if (!state.run.npcs?.[effect.npcId]) {
      throw new ContractError('seed_npc_unknown', effect.npcId);
    }
    state.run.intimate ||= {};
    const current = state.run.intimate[effect.npcId] || createIntimateRecord();
    // 9B-2b-2：与动作入口同一道关系门槛。直接提交 effect 不能绕过。
    // 失败抛错 → 整个 commit 候选丢弃，不写半截记录。
    assertIntimateGate(state, effect.npcId, effect.event.type);
    // 9B-2b-1：隐私快照在这里、**前序效果已应用后**才推导，因此同一片段里
    // 先开门/移动 NPC 会被本效果看见，不会拿到片段起始环境。
    const privacy = privacySnapshotFor(state, effect.npcId);
    const actualPrivate = isIntimatePrivate({ ...createIntimateRecord(), privacy });

    // 与 `applyIntimate` 同一规则：scene 中真实隐私被打破后只放行“退出”类事件，
    // 其余一律拒绝整个 commit 候选（抛错 → 不写半截记录、不涨版本、不追加事件）。
    const exitEvents = new Set(['withdraw', 'aftercare', 'reset']);
    if (current.phase === 'scene' && !actualPrivate && !exitEvents.has(effect.event.type)) {
      throw new ContractError('intimate_privacy_required', `${effect.npcId}:${String(effect.event.type)}`);
    }

    // `privacy.set` 是唯一携带快照的事件：把候选 effect 里的 `event.privacy`
    // 换成刚推导出的真实值，返回给调用方用于 Event.effects / receipt.effects。
    // 只替换候选副本，调用方原来的 effect / event / privacy 对象不变。
    let event = effect.event;
    let normalizedEffect = effect;
    if (effect.event.type === 'privacy.set') {
      event = { ...effect.event, privacy };
      normalizedEffect = { ...effect, event };
    }

    // 例外：记录正处于 scene 且真实环境已不私密时，试跑沿用记录自带快照——
    // 否则 scene 不变量会把 withdraw/aftercare/reset 一起挡住（退不出去）。
    const working = { ...current, privacy };
    if (current.phase === 'scene' && !actualPrivate) working.privacy = current.privacy;
    const next = transitionIntimate(working, event);
    // 用 withdraw/aftercare 退出一个已不私密的 scene 后，记录不应继续声称私密；
    // 这里只对齐这两类退出结果，`reset` 仍按 9B-1 语义把 privacy 清回默认值。
    if ((effect.event.type === 'withdraw' || effect.event.type === 'aftercare')
      && next.phase === 'aftercare') {
      next.privacy = privacy;
    }
    state.run.intimate[effect.npcId] = next;
    return normalizedEffect;
  }
  throw new ContractError('seed_effect_unsupported', effect.type);
}

/**
 * 按顺序应用非 social 效果，返回**已生效的 effect 列表**（与入参一一对应）。
 *
 * `intimate.change + privacy.set` 会返回替换过真实快照的新 effect；
 * 其余效果原样返回。commitAction 用它构造 `Event.effects` / `receipt.effects`，
 * 保证记录、事件、回执三处看到的是同一份、按执行顺序算出的快照。
 */
function applyEffects(state, effects) {
  const applied = [];
  for (const effect of effects) {
    const effective = applyEffectToState(state, effect);
    applied.push(effective === undefined ? effect : effective);
  }
  return applied;
}

function commitAction(state, {
  action, effects, eventType, eventPlace, objectId, targetId, witnesses,
  minutes, noise, traceTypes, observations, beliefs, resultReason = 'ok',
  deltaExtras = {}
}) {
  validateAction(action);
  for (const effect of effects) validateEffect(effect);
  const socialEffects = effects.filter((effect) => effect.type === 'social.change');
  const nonSocialEffects = effects.filter((effect) => effect.type !== 'social.change');
  const requestId = requestIdOf(action);
  if (requestId) assertRequestAvailable(state, requestId);
  // 躲藏本身写入隐藏状态；其他任何动作都会暴露躲藏者。
  if (eventType === 'hide') setHidden(state, action.actorId, { placeId: eventPlace });
  else setHidden(state, action.actorId, null);
  // 效果接收边界：未支持的效果拒绝整个候选；多光源本阶段不支持。
  // 这些检查必须在 applyEffects 之前完成，保证失败不产生任何状态/版本/事件变化。
  if (effects.some((effect) => effect.type === 'noise.emit')) {
    throw new ContractError('seed_effect_unsupported', 'noise.emit');
  }
  const lightEffects = effects.filter((effect) => effect.type === 'light.emit');
  if (lightEffects.length > 1) {
    throw new ContractError('seed_effect_multiple_light', String(lightEffects.length));
  }
  if (lightEffects.length === 1 && !state.world.places?.[lightEffects[0].placeId]) {
    throw new ContractError('seed_place_unknown', String(lightEffects[0].placeId));
  }
  const lightLevel = lightEffects[0]?.level ?? 0;
  if (!Number.isInteger(lightLevel) || lightLevel < 0 || lightLevel > 3) {
    throw new ContractError('seed_event_light_invalid', String(lightLevel));
  }
  const stateVersionBefore = String(state.run.version || 1);
  // 9B-2b-1 R1-followup：效果按顺序在候选状态里执行。`applyEffects` 返回每条
  // 效果“生效后”的形态（`intimate.change + privacy.set` 带回真实快照的新 event），
  // 这里把它们按原顺序并回 effects，供 Event.effects / receipt.effects 使用，
  // 保证记录、事件、回执三处一致，且都是该效果执行时的环境。
  const appliedNonSocial = applyEffects(state, nonSocialEffects);
  let appliedIndex = 0;
  const effectiveEffects = effects.map((effect) => {
    if (effect.type === 'social.change') return effect;
    const applied = appliedNonSocial[appliedIndex];
    appliedIndex += 1;
    return applied;
  });
  state.run.clock = (state.run.clock || 0) + minutes;
  state.run.turn = (state.run.turn || 0) + 1;
  state.run.version = (state.run.version || 1) + 1;
  const eventId = seqId('evt', (state.run.eventSeq = (state.run.eventSeq || 0) + 1));
  const committedEffects = effectiveEffects.map((effect) =>
    effect.type === 'social.change' ? { ...effect, eventId } : effect);
  if (requestId) {
    if (!Array.isArray(state.run.requestLog)) state.run.requestLog = [];
    state.run.requestLog.push({ id: requestId, segmentId: eventId });
  }
  const event = {
    id: eventId,
    clock: state.run.clock,
    actorId: action.actorId,
    actionType: eventType,
    placeId: eventPlace,
    objectId,
    targetId,
    effects: committedEffects,
    byproducts: {
      noise,
      light: lightLevel,
      timeMinutes: minutes,
      ...(traceTypes.length ? { traceTypes } : {})
    },
    witnessIds: witnesses,
    source: 'action'
  };
  registerEvent(state, event);
  for (const effect of socialEffects) {
    if (effect.eventId !== 'self' && effect.eventId !== event.id) {
      throw new ContractError('social_event_not_current', String(effect.eventId));
    }
    applySocialChange(state, { ...effect, eventId: event.id }, { eventId: event.id });
  }

  const registeredObservations = observations.map((observation) => registerObservation(state, {
    ...observation,
    id: seqId('obs', (state.run.observationSeq = (state.run.observationSeq || 0) + 1)),
    clock: state.run.clock,
    sourceEventId: event.id
  }));
  const registeredBeliefs = beliefs.map((draft, index) => {
    const { observationIndex = index, basedOn = [], ...belief } = draft;
    return registerBelief(state, {
      ...belief,
      id: seqId('belief', (state.run.beliefSeq = (state.run.beliefSeq || 0) + 1)),
      clock: state.run.clock,
      basedOn: [...new Set([...basedOn, registeredObservations[observationIndex]?.id].filter(Boolean))]
    });
  });
  if (noise > 0 || lightLevel > 0) {
    const seen = new Set(registeredObservations.map((observation) => observation.observerId));
    for (const draft of propagateSensoryObservations(state, event, { actorId: action.actorId, seen })) {
      registeredObservations.push(registerObservation(state, {
        ...draft,
        id: seqId('obs', (state.run.observationSeq = (state.run.observationSeq || 0) + 1)),
        clock: state.run.clock,
        sourceEventId: event.id
      }));
    }
  }

  const toolResult = {
    access: 'understood', goal: 'completed', commit: 'committed',
    narration: 'pending', reason: resultReason, tool: action.type,
    delta: {
      minutes,
      noise,
      ...(action.type === 'take' ? {
        inventory: [{ itemId: action.itemId, name: state.world.items?.[action.itemId]?.name, delta: action.quantity }]
      } : action.type === 'put' ? {
        inventory: [{ itemId: action.itemId, name: state.world.items?.[action.itemId]?.name, delta: -action.quantity }]
      } : {}),
      ...deltaExtras
    }
  };
  validateToolResult(toolResult);
  const receipt = {
    worldId: state.world.id,
    // P03：branchId 取当前 run 的真实分支，不再硬编码 `seed-main`。
    // 旧档缺该字段时沿用读侧同一默认值（`RUN_IDENTITY_DEFAULTS.branchId`），不迁移、不补写。
    branchId: state.run.branchId === undefined ? RUN_IDENTITY_DEFAULTS.branchId : state.run.branchId,
    requestId: `req-${state.run.turn}`,
    segmentId: event.id,
    stateVersionBefore,
    stateVersionAfter: String(state.run.version),
    gameMinutes: minutes,
    action,
    result: { goal: 'completed', reason: resultReason },
    costs: { minutes, noise },
    effects: committedEffects,
    events: [event],
    observations: registeredObservations,
    policyVersion: 'seed-0.1',
    createdAt: new Date().toISOString()
  };
  validateCommitReceipt(receipt);
  return {
    state,
    resolution: {
      access: 'understood', goal: 'completed', commit: 'committed',
      narration: 'pending', reason: resultReason, source: 'rule'
    },
    toolResult,
    receipt,
    event,
    observations: registeredObservations,
    beliefs: registeredBeliefs
  };
}

export function commitSeedAction(state, options) {
  const candidate = clone(state);
  const result = commitAction(candidate, options);
  for (const belief of result.beliefs) {
    const npc = candidate.run.npcs?.[belief.holderId];
    const observations = new Map((npc?.observations || []).map((observation) => [observation.id, observation]));
    if (!npc || !belief.basedOn?.length || belief.basedOn.some((id) => !observations.has(id))) {
      throw new ContractError('seed_belief_source_unresolved', belief.holderId);
    }
    for (const id of belief.basedOn) {
      const observation = observations.get(id);
      if (observation.observerId !== belief.holderId || !candidate.run.observations.some((entry) => entry.id === id && entry.observerId === belief.holderId)) {
        throw new ContractError('seed_belief_source_unresolved', id);
      }
      assertObservationSource(observation, {
        eventExists: (eventId) => candidate.run.events.some((event) => event.id === eventId)
      });
    }
  }
  assertResolutionToolResultConsistency(result.resolution, result.toolResult);
  state.run = candidate.run;
  return { ...result, state };
}

/**
 * 9C-1：run 身份（`run.runId/branchId/epoch`）与 ContextEnvelope 绑定原语。
 *
 * 这一层只提供**纯函数**：生成绑定信封、判断信封是否仍属于当前状态。
 * - 不做 `run.operations` / Operation 生命周期 / `result_superseded`（9C-2b）；
 * - 分支与 checkpoint 快照/恢复见下方 9C-2a 区块（`createCheckpoint` / `restoreCheckpoint`）；
 * - 不做存档升级、冲突副本、版本锁；
 * - 不改存档格式：旧档缺三字段时只在**读取侧**回退默认值，不迁移、不补写。
 */
const RUN_IDENTITY_DEFAULTS = Object.freeze({ branchId: 'main', epoch: 1 });

/** 确定性默认 runId：`run-${world.id || 'world'}-1`。 */
function defaultRunIdFor(world) {
  const worldId = world?.id;
  const id = typeof worldId === 'string' && worldId ? worldId : 'world';
  return `run-${id}-1`;
}

/** 校验三字段：`runId`/`branchId` 非空字符串、`epoch` 正整数；detail 为字段名。 */
function assertRunIdentityFields(identity, code) {
  for (const field of ['runId', 'branchId']) {
    if (typeof identity[field] !== 'string' || !identity[field]) {
      throw new ContractError(code, field);
    }
  }
  if (!Number.isInteger(identity.epoch) || identity.epoch < 1) {
    throw new ContractError(code, 'epoch');
  }
}

/**
 * 只读地取当前 run 身份。
 *
 * 有字段用字段（字段值非法时留给调用方校验失败，不静默替换）；
 * 旧档缺字段时回退确定性默认值，不迁移、不补写。
 * 读侧同样校验三字段：回退值一定合法，显式写坏的 `runId` / `branchId` / `epoch`
 * （如 `branchId: 42`）一律 `binding_invalid`，`detail` 为字段名，不被当成可用身份。
 */
function runIdentityOf(state) {
  const run = state?.run;
  // 数组/原始值都不算“可读的 run”：畸形 state 一律 `binding_invalid`（detail 为 `state`），
  // 具体是 9C-1 的错误码，9C-2a 的 checkpoint 错误码不接管这种畸形。
  if (run === null || typeof run !== 'object' || Array.isArray(run)) {
    throw new ContractError('binding_invalid', 'state');
  }
  const identity = {
    runId: run.runId === undefined ? defaultRunIdFor(state.world) : run.runId,
    branchId: run.branchId === undefined ? RUN_IDENTITY_DEFAULTS.branchId : run.branchId,
    epoch: run.epoch === undefined ? RUN_IDENTITY_DEFAULTS.epoch : run.epoch
  };
  assertRunIdentityFields(identity, 'binding_invalid');
  return identity;
}

/** 规范化 stateVersion：正整数或规范十进制字符串（无前导零）；其余 → `binding_invalid`。 */
function normalizeStateVersion(value, field = 'stateVersion') {
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value < 1) throw new ContractError('binding_invalid', field);
    return String(value);
  }
  if (typeof value === 'string' && /^[1-9][0-9]*$/.test(value)) return value;
  throw new ContractError('binding_invalid', field);
}

/** 当前提交版本：`run.version` 缺失时与 `commitAction` 一样按 1 起算；非法值仍报错，不被悄悄改写。 */
function currentStateVersionOf(state) {
  const version = state?.run?.version;
  return normalizeStateVersion(version === undefined || version === null ? 1 : version);
}

function assertKnownActor(state, actorId) {
  if (typeof actorId !== 'string' || !actorId) throw new ContractError('binding_invalid', 'actorId');
  if (actorId === 'player') return;
  if (!Object.hasOwn(state?.run?.npcs || {}, actorId)) {
    throw new ContractError('binding_invalid', 'actorId');
  }
}

const CONTEXT_ENVELOPE_FIELDS = Object.freeze([
  'surface', 'runId', 'turn', 'actorId', 'stateVersion', 'epoch', 'worldId', 'profileId'
]);
const CONTEXT_ENVELOPE_REQUIRED = Object.freeze([
  'surface', 'runId', 'turn', 'actorId', 'stateVersion', 'epoch', 'worldId'
]);
const CONTEXT_ENVELOPE_FIELD_SET = new Set(CONTEXT_ENVELOPE_FIELDS);

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * 生成一次调用的 ContextEnvelope（只读）。
 *
 * `turn` 缺省取 `state.run.turn`（再缺省 0）；`stateVersion` 统一输出字符串；
 * `profileId` 为 `null`/未传时不输出该字段。输入非法 → `binding_invalid`（detail 字段名）。
 * 不初始化任何缺失字段（`run.social` / `run.operations` 等一律不补）。
 */
export function contextEnvelopeOf(state, {
  surface, actorId, turn = null, profileId = null
} = {}) {
  const identity = runIdentityOf(state);
  const run = state.run;
  const worldId = state?.world?.id;
  const resolvedTurn = turn === null || turn === undefined ? (run.turn ?? 0) : turn;

  if (typeof surface !== 'string' || !surface) throw new ContractError('binding_invalid', 'surface');
  assertKnownActor(state, actorId);
  if (!Number.isInteger(resolvedTurn) || resolvedTurn < 0) {
    throw new ContractError('binding_invalid', 'turn');
  }
  if (profileId !== null && profileId !== undefined) {
    if (typeof profileId !== 'string' || !profileId) {
      throw new ContractError('binding_invalid', 'profileId');
    }
  }
  // `runId` / `branchId` / `epoch` 已在 `runIdentityOf` 里统一校验（旧档回退后的默认值同样校验）。
  if (typeof worldId !== 'string' || !worldId) throw new ContractError('binding_invalid', 'worldId');

  const envelope = {
    surface,
    runId: identity.runId,
    turn: resolvedTurn,
    actorId,
    stateVersion: normalizeStateVersion(run.version === undefined || run.version === null ? 1 : run.version),
    epoch: identity.epoch,
    worldId
  };
  if (profileId !== null && profileId !== undefined) envelope.profileId = profileId;
  return envelope;
}

/**
 * 校验信封是否仍绑定当前状态（只读；不写状态、不涨版本、不追加事件）。
 *
 * 1. 结构/类型/未知或缺失字段/profileId → `binding_invalid`；
 * 2. `stateVersion` 必须是正整数或规范十进制字符串；
 * 3. `actorId` 必须是 `player` 或 `state.run.npcs` 中的 id（本期只做存在性校验，
 *    Operation 级绑定留给 9C-2）；
 * 4. `runId` / `stateVersion` / `epoch` / `turn` / `worldId` 任一不等 → `binding_stale`；
 * 5. `surface` / `profileId` 只做格式校验，不和当前 Profile 比较（参考运行时还没有活动 Profile）。
 *
 * 通过返回 `true`；失败抛 `ContractError`，状态/版本/事件不变。
 */
export function assertContextBinding(state, envelope) {
  if (!isPlainObject(envelope)) throw new ContractError('binding_invalid', 'envelope');
  for (const key of Object.keys(envelope)) {
    if (!CONTEXT_ENVELOPE_FIELD_SET.has(key)) throw new ContractError('binding_invalid', key);
  }
  for (const key of CONTEXT_ENVELOPE_REQUIRED) {
    if (!Object.hasOwn(envelope, key)) throw new ContractError('binding_invalid', key);
  }
  for (const key of ['surface', 'runId', 'actorId', 'worldId']) {
    if (typeof envelope[key] !== 'string' || !envelope[key]) {
      throw new ContractError('binding_invalid', key);
    }
  }
  if (envelope.profileId !== undefined && (typeof envelope.profileId !== 'string' || !envelope.profileId)) {
    throw new ContractError('binding_invalid', 'profileId');
  }
  if (!Number.isInteger(envelope.turn) || envelope.turn < 0) {
    throw new ContractError('binding_invalid', 'turn');
  }
  if (!Number.isInteger(envelope.epoch) || envelope.epoch < 1) {
    throw new ContractError('binding_invalid', 'epoch');
  }
  const envelopeVersion = normalizeStateVersion(envelope.stateVersion);
  assertKnownActor(state, envelope.actorId);

  const identity = runIdentityOf(state);
  const currentVersion = currentStateVersionOf(state);
  if (identity.runId !== envelope.runId) throw new ContractError('binding_stale', 'runId');
  if (currentVersion !== envelopeVersion) throw new ContractError('binding_stale', 'stateVersion');
  if (identity.epoch !== envelope.epoch) throw new ContractError('binding_stale', 'epoch');
  if ((state.run.turn ?? 0) !== envelope.turn) throw new ContractError('binding_stale', 'turn');
  if (state?.world?.id !== envelope.worldId) throw new ContractError('binding_stale', 'worldId');
  return true;
}

/**
 * 9C-2a：分支与 checkpoint 快照 / 恢复原语（in-memory，纯函数）。
 *
 * - checkpoint 是**调用方持有的只读快照**，不进 `run` / 存档，参考运行时只返回对象；
 * - restore 一定产生**新分支 + 新 epoch + 新 version**，旧 state / 旧分支原样保留；
 * - 不做 `run.operations` / Operation 生命周期 / `result_superseded`（9C-2b）；
 * - 不做 `switchBranch` / 分支合并 / checkpoint 持久化列表 / 存档升级 / 创作 CAS。
 *
 * 错误码：`checkpoint_invalid`（结构/字段/内部一致性/`id`/`label`）、
 * `checkpoint_run_mismatch`（跨 run）、`branch_invalid`（未产生新分支）；
 * `state` / `run` 本身畸形仍按 9C-1 抛 `binding_invalid`。
 */
const CHECKPOINT_FORMAT = 'world-runtime-checkpoint';
const CHECKPOINT_VERSION = 1;
const CHECKPOINT_LABEL_MAX = 120;

/** 深拷贝后删除运行时任务字段；checkpoint 不携带未完成的工作。 */
function snapshotRunForCheckpoint(run) {
  const snapshot = clone(run);
  delete snapshot.operations;
  delete snapshot.pendingTasks;
  return snapshot;
}

function snapshotMetaForCheckpoint(meta) {
  const snapshot = clone(meta);
  delete snapshot.pendingTasks;
  return snapshot;
}

function nonNegativeIntegerOf(value, field, code) {
  if (!Number.isInteger(value) || value < 0) throw new ContractError(code, field);
  return value;
}

/**
 * 把版本表示（规范十进制字符串或安全整数）转成 safe positive integer。
 *
 * 版本要参与 `max(...) + 1` 算术，超出 `Number.MAX_SAFE_INTEGER` 的字符串（如
 * `'9007199254740993'`）虽然格式合法、但无法精确表示，必须在这里拒绝，
 * 不能让 `Number()` 悄悄丢精度。不能安全表示 → 抛给定 code/detail。
 */
function safeVersionNumberOf(value, code, detail) {
  const text = typeof value === 'string' ? value : String(value);
  if (!/^[1-9][0-9]*$/.test(text)) throw new ContractError(code, detail);
  const number = Number(text);
  if (!Number.isSafeInteger(number) || number < 1) throw new ContractError(code, detail);
  return number;
}

/**
 * epoch 同样要参与 `max(...) + 1` 算术：`Number.isInteger` 会把 `MAX_SAFE_INTEGER + 1`
 * 也算成整数，所以这里必须显式要求 safe positive integer。
 * 不能安全表示 → 抛给定 code/detail。
 */
function safeEpochOf(value, code, detail) {
  if (!Number.isSafeInteger(value) || value < 1) throw new ContractError(code, detail);
  return value;
}

/** 一致性比较时把 `null` 当作“缺省”（旧档 / 未初始化字段），不参与与顶层值的比较。 */
function isAbsentOrNull(value) {
  return value === undefined || value === null;
}

/**
 * 生成只读 checkpoint 快照（纯函数，不修改输入 state）。
 *
 * `revision` 用 `currentStateVersionOf`（与 `ContextEnvelope.stateVersion` 同源，字符串）；
 * `world` / `run` / `meta` 深拷贝，`run` 去掉 `operations` / `pendingTasks`，
 * `meta` 去掉 `pendingTasks`。相同 state + 相同 `id` / `label` 得到 `deepStrictEqual` 结果。
 * 非法 → `checkpoint_invalid`（detail 字段名）。
 */
export function createCheckpoint(state, { id, label = null } = {}) {
  const identity = runIdentityOf(state);
  const run = state.run;
  if (!isPlainObject(state.world)) throw new ContractError('checkpoint_invalid', 'world');
  if (!isPlainObject(run)) throw new ContractError('checkpoint_invalid', 'run');
  if (!isPlainObject(state.meta)) throw new ContractError('checkpoint_invalid', 'meta');
  if (typeof id !== 'string' || !id) throw new ContractError('checkpoint_invalid', 'id');
  if (label !== null && label !== undefined) {
    if (typeof label !== 'string' || !label || label.length > CHECKPOINT_LABEL_MAX) {
      throw new ContractError('checkpoint_invalid', 'label');
    }
  }
  // `run.turn` / `run.clock` / `run.version` 为 `null` 时与缺失同义：按默认值
  // 0 / 0 / 1 处理（旧档与未初始化字段不会因为显式 null 而卡死快照）。
  const turn = nonNegativeIntegerOf(run.turn ?? 0, 'turn', 'checkpoint_invalid');
  const clock = nonNegativeIntegerOf(run.clock ?? 0, 'clock', 'checkpoint_invalid');
  // revision 要参与 restore 的 `max(...) + 1` 算术，必须能转成 safe positive integer；
  // `revision + 1` 也必须可安全表示，否则快照一旦恢复就会溢出。任何不能满足的形式
  // （畸形 `run.version`、超出安全整数）都按 checkpoint 视角的 `checkpoint_invalid`
  // （`revision`）拒绝，不让 `Number()` 悄悄丢精度。
  let revisionText;
  try {
    revisionText = currentStateVersionOf(state);
  } catch {
    throw new ContractError('checkpoint_invalid', 'revision');
  }
  const revisionNumber = safeVersionNumberOf(revisionText, 'checkpoint_invalid', 'revision');
  if (!Number.isSafeInteger(revisionNumber + 1)) {
    throw new ContractError('checkpoint_invalid', 'revision');
  }
  const revision = String(revisionNumber);
  // epoch 同理：必须 safe positive integer，且 `epoch + 1` 也可安全表示。
  const epoch = safeEpochOf(identity.epoch, 'checkpoint_invalid', 'epoch');
  if (!Number.isSafeInteger(epoch + 1)) {
    throw new ContractError('checkpoint_invalid', 'epoch');
  }

  const checkpoint = {
    format: CHECKPOINT_FORMAT,
    checkpointVersion: CHECKPOINT_VERSION,
    id,
    runId: identity.runId,
    branchId: identity.branchId,
    revision,
    epoch,
    turn,
    clock,
    world: clone(state.world),
    run: snapshotRunForCheckpoint(run),
    meta: snapshotMetaForCheckpoint(state.meta)
  };
  if (label !== null && label !== undefined) checkpoint.label = label;
  return checkpoint;
}

/** 校验 checkpoint 的顶层结构；返回规范化后的 `revision` 字符串。 */
function assertCheckpointShape(checkpoint) {
  if (!isPlainObject(checkpoint)) throw new ContractError('checkpoint_invalid', 'checkpoint');
  if (checkpoint.format !== CHECKPOINT_FORMAT) throw new ContractError('checkpoint_invalid', 'format');
  if (checkpoint.checkpointVersion !== CHECKPOINT_VERSION) {
    throw new ContractError('checkpoint_invalid', 'checkpointVersion');
  }
  for (const field of ['id', 'runId', 'branchId']) {
    if (typeof checkpoint[field] !== 'string' || !checkpoint[field]) {
      throw new ContractError('checkpoint_invalid', field);
    }
  }
  if (checkpoint.label !== undefined
    && (typeof checkpoint.label !== 'string' || !checkpoint.label
      || checkpoint.label.length > CHECKPOINT_LABEL_MAX)) {
    throw new ContractError('checkpoint_invalid', 'label');
  }
  // `revision` 必须是**字符串**形式（`createCheckpoint` 只产出字符串）；
  // 数字/前导零/小数/非数字一律拒绝，不猜调用方意图。
  // 同时必须能精确表示成安全正整数：它会参与 restore 的 `max(...) + 1` 算术。
  if (typeof checkpoint.revision !== 'string' || !/^[1-9][0-9]*$/.test(checkpoint.revision)) {
    throw new ContractError('checkpoint_invalid', 'revision');
  }
  const revision = checkpoint.revision;
  const revisionNumber = safeVersionNumberOf(revision, 'checkpoint_invalid', 'revision');
  if (!Number.isSafeInteger(revisionNumber + 1)) {
    throw new ContractError('checkpoint_invalid', 'revision');
  }
  // `epoch` 也参与 restore 的 `max(...) + 1` 算术：要求 safe positive integer，且 `+1` 可安全表示。
  const epoch = safeEpochOf(checkpoint.epoch, 'checkpoint_invalid', 'epoch');
  if (!Number.isSafeInteger(epoch + 1)) {
    throw new ContractError('checkpoint_invalid', 'epoch');
  }
  nonNegativeIntegerOf(checkpoint.turn, 'turn', 'checkpoint_invalid');
  nonNegativeIntegerOf(checkpoint.clock, 'clock', 'checkpoint_invalid');
  for (const field of ['world', 'run', 'meta']) {
    if (!isPlainObject(checkpoint[field])) throw new ContractError('checkpoint_invalid', field);
  }
  return revision;
}

/**
 * checkpoint 内嵌 `run` 与顶层字段的一致性（只在字段**存在且非 null** 时要求）。
 * 不一致 → `checkpoint_invalid`（detail 为出错字段名），不猜测哪边“更权威”。
 *
 * `turn` / `clock` / `version` 同样要求一致：顶层这几个字段是**权威**，restore 会显式写回内嵌 run；
 * 内嵌 run 若带着不同的值，说明快照自相矛盾，直接拒绝。`null` 视为缺省（旧档 / 未初始化），
 * 不与顶层比较，也不当作矛盾。
 *
 * `epoch` 不在此列：它是必填身份字段，没有默认值（`runIdentityOf` 同样只认 `undefined`
 * 为缺失，`null` 直接拒绝），因此内嵌 `run.epoch` 为 `null` 仍是矛盾。
 */
function assertCheckpointRunConsistency(checkpoint, revision) {
  const run = checkpoint.run;
  if (run.runId !== undefined && run.runId !== checkpoint.runId) {
    throw new ContractError('checkpoint_invalid', 'runId');
  }
  if (run.branchId !== undefined && run.branchId !== checkpoint.branchId) {
    throw new ContractError('checkpoint_invalid', 'branchId');
  }
  if (run.epoch !== undefined && run.epoch !== checkpoint.epoch) {
    throw new ContractError('checkpoint_invalid', 'epoch');
  }
  if (!isAbsentOrNull(run.turn) && run.turn !== checkpoint.turn) {
    throw new ContractError('checkpoint_invalid', 'turn');
  }
  if (!isAbsentOrNull(run.clock) && run.clock !== checkpoint.clock) {
    throw new ContractError('checkpoint_invalid', 'clock');
  }
  if (!isAbsentOrNull(run.version)) {
    let version;
    try {
      version = normalizeStateVersion(run.version, 'version');
    } catch {
      throw new ContractError('checkpoint_invalid', 'version');
    }
    if (version !== revision) throw new ContractError('checkpoint_invalid', 'version');
  }
}

/**
 * 从 checkpoint 恢复出一个**新分支**的新 state（纯函数）。
 *
 * 只读 `state` 与 `checkpoint`，返回 `{ world, run, meta }`：
 * - `newVersion = max(当前 run.version, checkpoint.revision) + 1`；
 * - `newEpoch = max(当前 run.epoch, checkpoint.epoch) + 1`；
 * - 新 `run` 来自 checkpoint.run 深拷贝，`runId` 沿用当前 run（不跨 run），
 *   `branchId` 用传入值，`epoch` / `version` 取新值，`operations = {}`，
 *   删除 `pendingTasks`，写入 `restoredFrom`；
 * - 新 `world` / `meta` 来自 checkpoint 深拷贝，`meta.pendingTasks` 删除；
 * - **不追加 Event**：restore 是分支/版本操作，不是游戏动作。
 */
export function restoreCheckpoint(state, checkpoint, { branchId } = {}) {
  // 1. 当前 state 的身份必须可用（畸形 → 9C-1 `binding_invalid`）。
  const identity = runIdentityOf(state);
  // 当前版本要参与 `max(...) + 1`，必须能精确表示成安全正整数；
  // 超出安全整数范围 → 拒绝，不让 `Number()` 丢精度。此时版本号本身仍是**格式合法**的，
  // 只是无法参与版本算术：按“版本不可用”归为 `binding_invalid`（`stateVersion`）。
  const currentVersionNumber = safeVersionNumberOf(
    currentStateVersionOf(state), 'binding_invalid', 'stateVersion'
  );
  // 当前 epoch 同理：`Number.isInteger` 挡不住 `MAX_SAFE_INTEGER + 1`，必须显式要求安全整数。
  const currentEpoch = safeEpochOf(identity.epoch, 'binding_invalid', 'epoch');
  // 代际计数不得倒退（R2）：restore 会清空 `operations`，但 `run.operationSeq` 必须
  // 至少不小于 restore 前的当前值，否则同 id 旧任务的迟到结果又能“复活”成新任务。
  // 当前值非法 → `operation_invalid('operationSeq')`（state 自身不可用）。
  const currentOperationSeq = operationSeqOf(state);

  // 2-4. checkpoint 结构 / 字段 / 版本（`revision` / `epoch` 已在 shape 校验里过了安全整数守卫）。
  const revision = assertCheckpointShape(checkpoint);
  const checkpointEpoch = checkpoint.epoch;
  const revisionNumber = safeVersionNumberOf(revision, 'checkpoint_invalid', 'revision');

  // 5. 不跨 run 恢复。
  if (checkpoint.runId !== identity.runId) {
    throw new ContractError('checkpoint_run_mismatch', 'runId');
  }

  // 6. checkpoint 内部一致（内嵌 run 已有字段必须与顶层一致，含 turn/clock；null 视为缺省）。
  assertCheckpointRunConsistency(checkpoint, revision);

  // 7. 必须产生新分支：非空且不等于当前分支。
  if (typeof branchId !== 'string' || !branchId) {
    throw new ContractError('branch_invalid', 'branchId');
  }
  if (branchId === identity.branchId) {
    throw new ContractError('branch_invalid', 'branchId');
  }

  // `max(当前, checkpoint) + 1` 本身也必须可精确表示（两边都贴着安全整数上界时会溢出）。
  // 溢出时按“谁把 max 顶到上界”归因：当前值更大 → `binding_invalid`（state 自身不可推进），
  // 否则 → `checkpoint_invalid`（快照不可推进）。
  const newVersionNumber = Math.max(currentVersionNumber, revisionNumber) + 1;
  if (!Number.isSafeInteger(newVersionNumber)) {
    if (currentVersionNumber >= revisionNumber) {
      throw new ContractError('binding_invalid', 'stateVersion');
    }
    throw new ContractError('checkpoint_invalid', 'revision');
  }
  const newEpoch = Math.max(currentEpoch, checkpointEpoch) + 1;
  if (!Number.isSafeInteger(newEpoch)) {
    if (currentEpoch >= checkpointEpoch) {
      throw new ContractError('binding_invalid', 'epoch');
    }
    throw new ContractError('checkpoint_invalid', 'epoch');
  }

  // 代际计数不得倒退（R2）：见上方 `currentOperationSeq` 的计算；此处只读 checkpoint 侧。
  // checkpoint 内嵌 `run.operationSeq`：缺失 / null 视为 0；非法或负数 → `checkpoint_invalid`。
  const checkpointOperationSeq = checkpoint.run.operationSeq ?? 0;
  if (!Number.isSafeInteger(checkpointOperationSeq) || checkpointOperationSeq < 0) {
    throw new ContractError('checkpoint_invalid', 'operationSeq');
  }
  const newOperationSeq = Math.max(currentOperationSeq, checkpointOperationSeq);

  const run = clone(checkpoint.run);
  run.runId = identity.runId;
  run.branchId = branchId;
  run.epoch = newEpoch;
  run.version = newVersionNumber;
  // 顶层 `turn` / `clock` 是权威：即使内嵌 run 缺这两个字段，也要显式补齐，
  // 否则恢复出的 state 会丢回合/时钟（`assertContextBinding` 与后续提交都依赖它们）。
  run.turn = checkpoint.turn;
  run.clock = checkpoint.clock;
  run.operations = {};
  run.operationSeq = newOperationSeq;
  delete run.pendingTasks;
  run.restoredFrom = {
    checkpointId: checkpoint.id,
    branchId: checkpoint.branchId,
    revision,
    epoch: checkpointEpoch
  };

  const meta = snapshotMetaForCheckpoint(checkpoint.meta);
  return {
    world: clone(checkpoint.world),
    run,
    meta
  };
}

/**
 * 9C-2b：Operation 生命周期与迟到结果拒绝（`run.operations`，运行时控制状态）。
 *
 * - `run.operations` **不是游戏事实**：begin/start/complete/fail/cancel/expire 都不增加
 *   `run.version` / `turn` / `clock`，不追加 Event/Observation/Belief，不影响 PlayerView；
 * - Operation 的 `binding` 是 begin 时由 `contextEnvelopeOf` 固定下来的信封；完成/失败时
 *   先走 9C-1 `assertContextBinding`（当前 state 是否仍匹配），再与 Operation 自己的
 *   binding **逐字段**比较（`binding_stale`，`detail: 'operation'`）；
 * - `complete` 只表示「结果已被接受」，**不自动应用**到世界；应用仍走正常 commit 路径；
 * - 被同 key 新任务替代 / 已取消 / 已过期 / 已终结 → `result_superseded`，不改记录；
 * - checkpoint 继续剥离 `operations`（9C-2a），restore 后为空；
 * - 不做调度器/队列执行器/重试退避，不做 Operation ↔ Context Planner/RunTrace 接线。
 */
export const OPERATION_STATUSES = Object.freeze([
  'queued', 'running', 'completed', 'failed', 'expired', 'cancelled'
]);
export const OPERATION_MAX = 64;

const OPERATION_STATUS_SET = new Set(OPERATION_STATUSES);
/** 终态：不再转移；只有这些记录可以被上限清理淘汰。 */
const OPERATION_TERMINAL = new Set(['completed', 'failed', 'expired', 'cancelled']);
/** 活跃态：可被 start/complete/fail/cancel/expire 继续推进。 */
const OPERATION_ACTIVE = new Set(['queued', 'running']);

const OPERATION_BINDING_FIELDS = Object.freeze([
  'surface', 'runId', 'turn', 'actorId', 'stateVersion', 'epoch', 'worldId', 'profileId'
]);

/**
 * `run.operations` 的登记键安全写入。
 *
 * 用 `Object.defineProperty` 而不是 `target[id] = ...`：`__proto__` 在 `Object.prototype`
 * 上是 setter，直接赋值会改掉整个对象原型；虽然 `beginOperation` 已经显式拒绝
 * `__proto__`，这里再做一层结构保证，避免将来放宽 id 规则时重新引入原型污染。
 */
function defineOperation(target, id, operation) {
  Object.defineProperty(target, id, {
    value: operation, writable: true, enumerable: true, configurable: true
  });
}

const FORBIDDEN_RESULT_KEYS_LOWER = new Set(
  [...FORBIDDEN_SAVE_KEYS].map((key) => key.toLowerCase())
);

/**
 * 结果必须能原样写进存档：递归校验为纯 JSON 值。
 *
 * 只允许 `null` / boolean / string / 有限 number / array / 普通对象；
 * 拒绝 `undefined`（含数组空位）、function、symbol、bigint、`NaN` / `Infinity`、
 * Date/Map/Set/RegExp/类实例、循环引用、symbol key、`__proto__` key，
 * 以及递归出现的 `FORBIDDEN_SAVE_KEYS`（大小写不敏感，与 `validateSaveFile` 一致）。
 *
 * 附加属性也一并拒绝（R2）：数组除 `length` 外只允许规范数组索引，普通对象只允许
 * `Object.keys` 看得见的可枚举自有字符串键。`JSON.stringify` 会**静默丢弃**这些
 * 属性（非枚举、symbol、数组上的任意字符串键），不拦就会出现「内存里有、存档里没了」
 * 的半截结果，因此必须用 `Reflect.ownKeys` 显式比较。
 *
 * 任一非法 → `operation_invalid('result')`，调用方据此不写任何字段。
 */
function assertResultSerializable(value, path = 'result', seen = new WeakSet()) {
  if (value === null) return;
  const type = typeof value;
  if (type === 'string' || type === 'boolean') return;
  if (type === 'number') {
    if (!Number.isFinite(value)) throw new ContractError('operation_invalid', 'result');
    return;
  }
  // undefined / function / symbol / bigint 一律不可写入存档。
  if (type !== 'object') throw new ContractError('operation_invalid', 'result');
  if (seen.has(value)) throw new ContractError('operation_invalid', 'result');
  seen.add(value);
  if (Array.isArray(value)) {
    for (const key of Reflect.ownKeys(value)) {
      if (typeof key === 'symbol') throw new ContractError('operation_invalid', 'result');
      // `length` 是数组唯一允许的字符串附加键。
      if (key === 'length') continue;
      // 只允许规范数组索引：`0` 或正整数十进制、无前导零、且在本数组范围内。
      if (!/^(?:0|[1-9][0-9]*)$/.test(key)) {
        throw new ContractError('operation_invalid', 'result');
      }
      const index = Number(key);
      if (!Number.isSafeInteger(index) || index >= value.length) {
        throw new ContractError('operation_invalid', 'result');
      }
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      // 数组空位（hole）没有自有属性描述符；显式 `undefined` 由递归调用拒绝。
      if (!descriptor || !descriptor.enumerable) {
        throw new ContractError('operation_invalid', 'result');
      }
    }
    for (let i = 0; i < value.length; i += 1) {
      assertResultSerializable(value[i], `${path}[${i}]`, seen);
    }
    seen.delete(value);
    return;
  }
  if (!isPlainObject(value)) throw new ContractError('operation_invalid', 'result');
  // 除可枚举自有字符串键之外的一切（symbol、非枚举）都不进存档，直接拒绝。
  const stringKeys = Object.keys(value);
  if (Reflect.ownKeys(value).length !== stringKeys.length
    || Object.getOwnPropertySymbols(value).length) {
    throw new ContractError('operation_invalid', 'result');
  }
  for (const key of stringKeys) {
    if (!Object.getOwnPropertyDescriptor(value, key)?.enumerable) {
      throw new ContractError('operation_invalid', 'result');
    }
    if (key === '__proto__') throw new ContractError('operation_invalid', 'result');
    if (FORBIDDEN_RESULT_KEYS_LOWER.has(key.toLowerCase())) {
      throw new ContractError('operation_invalid', 'result');
    }
    assertResultSerializable(value[key], `${path}.${key}`, seen);
  }
  seen.delete(value);
}

/** `run.operationSeq`：非负安全整数，缺省 0（`null` 视为缺省）。 */
function operationSeqOf(state) {
  const seq = state?.run?.operationSeq ?? 0;
  if (!Number.isSafeInteger(seq) || seq < 0) {
    throw new ContractError('operation_invalid', 'operationSeq');
  }
  return seq;
}

/** 调用方传回的代际号：必须是正安全整数。 */
function requestedSeqOf(seq) {
  if (!Number.isSafeInteger(seq) || seq < 1) throw new ContractError('operation_invalid', 'seq');
  return seq;
}

function operationsOf(state) {
  const operations = state?.run?.operations;
  if (operations === undefined || operations === null) return null;
  if (!isPlainObject(operations)) throw new ContractError('operation_invalid', 'operations');
  return operations;
}

/** mutate 路径用：旧档缺 `run.operations` 时惰性建空对象（只在校验通过后调用）。 */
function ensureOperations(state) {
  const existing = operationsOf(state);
  if (existing) return existing;
  const created = {};
  state.run.operations = created;
  return created;
}

/** 时间戳：`run.turn ?? 0` / `run.clock ?? 0`，必须非负整数（`null` 视为缺省）。 */
function operationClockOf(state, field) {
  const value = state.run[field] ?? 0;
  return nonNegativeIntegerOf(value, field, 'operation_invalid');
}

function nonEmptyStringOf(value, field) {
  if (typeof value !== 'string' || !value) throw new ContractError('operation_invalid', field);
  return value;
}

function operationOf(state, id) {
  const operations = operationsOf(state);
  if (!operations) return null;
  if (typeof id !== 'string' || !id) return null;
  // `__proto__` 不是合法登记键；即使对象原型被污染，也不能在这里读到伪记录。
  if (id === '__proto__') return null;
  return Object.hasOwn(operations, id) ? operations[id] : null;
}

function requireOperation(state, id) {
  const operation = operationOf(state, id);
  if (!operation) throw new ContractError('operation_unknown', typeof id === 'string' ? id : '');
  return operation;
}

function touchOperation(operation, state) {
  operation.updatedAtTurn = state.run.turn ?? 0;
  operation.updatedAtClock = state.run.clock ?? 0;
}

/**
 * Operation binding 与调用方信封的逐字段比较。
 *
 * `stateVersion` 统一按规范字符串比较（Operation 里存的是字符串），`profileId` 缺失与
 * `null` 都视为「没有这个字段」——只有两边都存在且不同才算不一致。
 */
function sameOperationBinding(stored, given) {
  for (const field of OPERATION_BINDING_FIELDS) {
    if (field === 'stateVersion') {
      const a = normalizeStateVersion(stored.stateVersion, 'operation');
      const b = normalizeStateVersion(given.stateVersion, 'operation');
      if (a !== b) return false;
      continue;
    }
    const a = isAbsentOrNull(stored[field]) ? undefined : stored[field];
    const b = isAbsentOrNull(given[field]) ? undefined : given[field];
    if (a !== b) return false;
  }
  return true;
}

/**
 * 上限清理：按 `updatedAtClock` → `updatedAtTurn` → `id` 升序淘汰**终态**记录，
 * 直到再加一条也不超过 `OPERATION_MAX`。没有可淘汰的终态 → `operation_limit`。
 * 只返回要删除的 id 列表，不改 state（调用方在校验全部通过后统一删）。
 */
function operationsToEvict(operations, incoming = 1) {
  const excess = Object.keys(operations).length + incoming - OPERATION_MAX;
  if (excess <= 0) return [];
  const evictable = Object.values(operations)
    .filter((operation) => OPERATION_TERMINAL.has(operation.status))
    .sort((a, b) => {
      const clockDiff = (a.updatedAtClock ?? 0) - (b.updatedAtClock ?? 0);
      if (clockDiff !== 0) return clockDiff;
      const turnDiff = (a.updatedAtTurn ?? 0) - (b.updatedAtTurn ?? 0);
      if (turnDiff !== 0) return turnDiff;
      return String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0;
    });
  if (evictable.length < excess) throw new ContractError('operation_limit', String(Object.keys(operations).length));
  return evictable.slice(0, excess).map((operation) => operation.id);
}

/**
 * 登记一个 Operation（不涨 version/turn/clock、不追加 Event）。
 *
 * - `binding` 由 `contextEnvelopeOf(state, { surface, actorId })` 生成并固定；
 * - 同 `key` 的**活跃** Operation 会被打上 `supersededBy = 新 id`（记录保留，但完成/失败被拒）；
 * - 超过 `OPERATION_MAX` 时先淘汰最旧的终态，无终态可淘汰 → `operation_limit`。
 */
export function beginOperation(state, {
  id, kind, actorId, surface, key = null, status = 'running', ttlMinutes = null
} = {}) {
  const operationId = nonEmptyStringOf(id, 'id');
  // `__proto__` 会命中原型 setter：既不能作为登记键，也不能作为查询键。
  if (operationId === '__proto__') throw new ContractError('operation_invalid', 'id');
  const operationKind = nonEmptyStringOf(kind, 'kind');
  // 先做纯结构校验（id/kind/status/key/ttl），再生成 binding，
  // 这样结构错误不会被 surface/actor 的 binding 错误盖住，错误码可预期。
  if (!OPERATION_ACTIVE.has(status)) throw new ContractError('operation_invalid', 'status');
  if (key !== null && key !== undefined) nonEmptyStringOf(key, 'key');
  const normalizedKey = key === undefined ? null : key;
  if (ttlMinutes !== null && ttlMinutes !== undefined) {
    if (!Number.isSafeInteger(ttlMinutes) || ttlMinutes < 1) {
      throw new ContractError('operation_invalid', 'ttlMinutes');
    }
  }
  // binding 生成同时校验 surface / actorId（非法 → 9C-1 `binding_invalid`）。
  const binding = contextEnvelopeOf(state, { surface, actorId });

  const createdAtTurn = operationClockOf(state, 'turn');
  const createdAtClock = operationClockOf(state, 'clock');
  let expiresAtClock = null;
  if (ttlMinutes !== null && ttlMinutes !== undefined) {
    expiresAtClock = createdAtClock + ttlMinutes;
    if (!Number.isSafeInteger(expiresAtClock)) {
      throw new ContractError('operation_invalid', 'ttlMinutes');
    }
  }

  const operations = operationsOf(state) || {};
  if (Object.hasOwn(operations, operationId)) {
    throw new ContractError('operation_exists', operationId);
  }
  // 上限与替代都是**只读**计算；全部通过后才动 state。
  const evicted = operationsToEvict(operations);
  const superseded = normalizedKey === null ? [] : Object.values(operations)
    .filter((operation) => operation.key === normalizedKey && OPERATION_ACTIVE.has(operation.status))
    .map((operation) => operation.id);
  // 代际号：每次成功登记前 +1，写入 run 与记录；旧 seq 的迟到结果不能再完成同 id 新任务。
  // **必须在任何 mutation 之前算完并校验**：`operationSeq` 非法或 +1 溢出时若已经删了终态、
  // 写了 supersededBy，就会留下半截修改。这里仍只是读 `state.run.operationSeq`。
  const seq = operationSeqOf(state) + 1;
  if (!Number.isSafeInteger(seq)) throw new ContractError('operation_invalid', 'operationSeq');

  // 以下是唯一会改 state 的一段。
  const target = ensureOperations(state);
  for (const evictId of evicted) delete target[evictId];
  for (const supersededId of superseded) target[supersededId].supersededBy = operationId;

  const operation = {
    id: operationId,
    seq,
    kind: operationKind,
    status,
    key: normalizedKey,
    binding,
    createdAtTurn,
    createdAtClock,
    updatedAtTurn: createdAtTurn,
    updatedAtClock: createdAtClock,
    expiresAtClock,
    supersededBy: null,
    result: null,
    error: null
  };
  state.run.operationSeq = seq;
  defineOperation(target, operationId, operation);
  return clone(operation);
}

/** `queued → running`；已是 `running` 幂等；终态 → `result_superseded`。 */
export function startOperation(state, { id } = {}) {
  const operation = requireOperation(state, id);
  if (operation.status === 'running') return clone(operation);
  if (!OPERATION_ACTIVE.has(operation.status)) {
    throw new ContractError('result_superseded', operation.status);
  }
  operation.status = 'running';
  touchOperation(operation, state);
  return clone(operation);
}

/**
 * complete / fail 共用的前四道闸门：存在性 → 9C-1 binding → Operation binding → 代际号。
 *
 * 代际号（`seq`）在 binding 之后比较：`binding` 相同但 `seq` 不同，说明这是同 id 的**另一代**
 * 任务（旧任务被取消清理后复用 id），迟到的旧结果必须被拒 → `result_superseded('generation')`。
 */
function assertOperationCompletion(state, { id, seq, binding }) {
  const operation = requireOperation(state, id);
  // 1. 当前 state 与信封仍匹配（9C-1 的 binding_invalid / binding_stale）。
  assertContextBinding(state, binding);
  // 2. 与 Operation 自己的 binding 逐字段一致。
  if (!sameOperationBinding(operation.binding, binding)) {
    throw new ContractError('binding_stale', 'operation');
  }
  // 3. 代际号必须是正安全整数，且与该记录一致。
  const givenSeq = requestedSeqOf(seq);
  if (givenSeq !== operation.seq) throw new ContractError('result_superseded', 'generation');
  return operation;
}

/**
 * 完成一个 Operation：binding + seq 必须仍属于当前 state 的同一代任务。
 *
 * **不自动应用结果**、不涨 version/turn/clock、不追加 Event。被替代 / 过期 / 已终结
 * → `result_superseded`，记录不变。`result` 必须是可写存档的纯 JSON（见
 * `assertResultSerializable`），否则 `operation_invalid('result')`。
 */
export function completeOperation(state, options = {}) {
  const { id, seq, binding } = options;
  // 省略 `result` 时按 `null`；**显式传 `undefined`** 则视为不可写存档的值被拒绝
  // （`{ result: undefined }` 与“没有这个键”语义不同，前者是调用方写错了）。
  const result = Object.hasOwn(options, 'result') ? options.result : null;
  const operation = assertOperationCompletion(state, { id, seq, binding });
  // 4. 替代 / 过期 / 状态三道闸门。
  if (operation.supersededBy !== null) throw new ContractError('result_superseded', 'superseded');
  const currentClock = operationClockOf(state, 'clock');
  if (operation.expiresAtClock !== null && currentClock >= operation.expiresAtClock) {
    throw new ContractError('result_superseded', 'expired');
  }
  if (!OPERATION_ACTIVE.has(operation.status)) {
    throw new ContractError('result_superseded', operation.status);
  }
  // 5. result 必须是可写存档的 JSON，并通过深拷贝：任一步失败都不留半截状态。
  //
  // 校验要跑**两遍**（R3）：第一遍看调用方给的**原对象**，第二遍看 `clone` 出来的
  // **实际写入快照**。原因是 getter 在「校验」与「克隆」两次读取之间可以返回不同类型
  // （例如第一次 number、第二次 BigInt），只校验原对象会漏掉真正落进 state 的值。
  // 这里不禁用 getter，只对两次读到的值分别要求「可写存档」。
  assertResultSerializable(result);
  let snapshot;
  try {
    snapshot = clone(result);
  } catch {
    throw new ContractError('operation_invalid', 'result');
  }
  // 第二遍失败时 snapshot 还没写进 Operation，所以不会留下半截状态。
  assertResultSerializable(snapshot);
  operation.status = 'completed';
  operation.result = snapshot;
  operation.error = null;
  touchOperation(operation, state);
  return clone(operation);
}

/** `{ code: 非空字符串, detail?: 字符串 }`；其它形状 → `operation_invalid('error')`。 */
function normalizeOperationError(error) {
  if (!isPlainObject(error)) throw new ContractError('operation_invalid', 'error');
  for (const key of Object.keys(error)) {
    if (key !== 'code' && key !== 'detail') throw new ContractError('operation_invalid', 'error');
  }
  if (typeof error.code !== 'string' || !error.code) {
    throw new ContractError('operation_invalid', 'error');
  }
  if (error.detail !== undefined && typeof error.detail !== 'string') {
    throw new ContractError('operation_invalid', 'error');
  }
  return error.detail === undefined
    ? { code: error.code }
    : { code: error.code, detail: error.detail };
}

/** 失败一个 Operation；校验顺序与 complete 一致，`error` 只允许 `{ code, detail? }`。 */
export function failOperation(state, { id, seq, binding, error } = {}) {
  const operation = assertOperationCompletion(state, { id, seq, binding });
  if (operation.supersededBy !== null) throw new ContractError('result_superseded', 'superseded');
  const currentClock = operationClockOf(state, 'clock');
  if (operation.expiresAtClock !== null && currentClock >= operation.expiresAtClock) {
    throw new ContractError('result_superseded', 'expired');
  }
  if (!OPERATION_ACTIVE.has(operation.status)) {
    throw new ContractError('result_superseded', operation.status);
  }
  const snapshot = normalizeOperationError(error);
  operation.status = 'failed';
  operation.error = snapshot;
  operation.result = null;
  touchOperation(operation, state);
  return clone(operation);
}

/** `queued/running → cancelled`；重复 cancel 幂等；其它终态 → `result_superseded`。 */
export function cancelOperation(state, { id } = {}) {
  const operation = requireOperation(state, id);
  if (operation.status === 'cancelled') return clone(operation);
  if (!OPERATION_ACTIVE.has(operation.status)) {
    throw new ContractError('result_superseded', operation.status);
  }
  operation.status = 'cancelled';
  touchOperation(operation, state);
  return clone(operation);
}

/**
 * 按 TTL 显式过期：`clock >= expiresAtClock` 才允许；未到期 → `operation_not_expired`。
 * `clock` 缺省取 `state.run.clock`，必须是非负整数。
 */
export function expireOperation(state, { id, clock = null } = {}) {
  const operation = requireOperation(state, id);
  const at = clock === null || clock === undefined ? operationClockOf(state, 'clock') : clock;
  nonNegativeIntegerOf(at, 'clock', 'operation_invalid');
  if (operation.status === 'expired') return clone(operation);
  if (!OPERATION_ACTIVE.has(operation.status)) {
    throw new ContractError('result_superseded', operation.status);
  }
  if (operation.expiresAtClock === null || at < operation.expiresAtClock) {
    throw new ContractError('operation_not_expired', String(at));
  }
  operation.status = 'expired';
  touchOperation(operation, state);
  return clone(operation);
}

/** 不存在返回 `null`；存在返回深拷贝（不暴露内部引用）。 */
export function getOperation(state, id) {
  const operation = operationOf(state, id);
  return operation ? clone(operation) : null;
}

/** 按 `id` 排序返回深拷贝；`status` 可选过滤，非法状态 → `operation_invalid('status')`。 */
export function listOperations(state, { status = null } = {}) {
  if (status !== null && status !== undefined && !OPERATION_STATUS_SET.has(status)) {
    throw new ContractError('operation_invalid', 'status');
  }
  const operations = operationsOf(state) || {};
  return Object.values(operations)
    .filter((operation) => status === null || status === undefined || operation.status === status)
    .sort((a, b) => (String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0))
    .map((operation) => clone(operation));
}

export function createWorldState(world, {
  npcLocations = {}, playerLocation = null,
  runId = undefined, branchId = undefined, epoch = undefined
} = {}) {
  if (!world || typeof world !== 'object') throw new ContractError('seed_world_invalid');
  // 9C-1：run 身份在入口校验，非法配置不产生任何状态。
  const identity = {
    runId: runId === undefined ? defaultRunIdFor(world) : runId,
    branchId: branchId === undefined ? 'main' : branchId,
    epoch: epoch === undefined ? 1 : epoch
  };
  assertRunIdentityFields(identity, 'seed_run_identity_invalid');
  const places = Object.keys(world.places || {});
  if (!places.length) throw new ContractError('seed_world_places_missing');
  // 时段配置与露天标记在入口就校验，非法配置不产生状态。
  assertWorldTimeLighting(world);
  weatherRulesOf(world);
  // 9B-2b-2：关系门槛配置在入口校验，非法配置不产生状态。
  intimateGatesOf(world);
  const defaultNpcLocation = world.pack?.defaultNpcLocation || places[0];
  const npcs = {};
  for (const id of Object.keys(world.npcs || {})) {
    npcs[id] = {
      location: npcLocations[id] || defaultNpcLocation,
      alive: true,
      asleep: false,
      attention: 'normal',
      observations: [],
      beliefs: []
    };
  }
  const state = {
    world: clone(world),
    run: {
      runId: identity.runId,
      branchId: identity.branchId,
      epoch: identity.epoch,
      clock: 8 * 60,
      turn: 0,
      version: 1,
      player: { id: 'player', name: '玩家', location: playerLocation || places[0] },
      inventory: { items: [] },
      npcs,
      objectStates: {},
      events: [],
      observations: [],
      beliefs: [],
      traces: [],
      social: { relationships: {}, reputation: {} },
      intimate: {},
      // 9C-2b：Operation 运行时控制状态。不是游戏事实，不进 Event/Observation/Belief。
      // `operationSeq` 是代际号计数器：只增不减，随存档保留，checkpoint 也保留。
      operations: {},
      operationSeq: 0,
      eventSeq: 0,
      observationSeq: 0,
      beliefSeq: 0,
      pendingTasks: []
    },
    meta: { loop: 1, worldSeed: world.pack?.id || world.id }
  };
  for (const [id, object] of Object.entries(state.world.objects || {})) {
    if (Array.isArray(object.initialContents)) {
      state.run.objectStates[id] = { contents: clone(object.initialContents) };
    }
  }
  return state;
}

export function createSeedState({ keeperLocation = 'common' } = {}) {
  return createWorldState(SEED_WORLD, {
    npcLocations: { keeper: keeperLocation },
    playerLocation: 'kitchen'
  });
}

export function createPackState(packId, { npcLocations = {}, playerLocation = null } = {}) {
  return createWorldState(loadWorldPack(packId), { npcLocations, playerLocation });
}

export function applyTake(state, options = {}) {
  const alias = intentAlias(state, 'take');
  const {
    actorId = 'player',
    objectId = alias.objectId,
    itemId = alias.itemId,
    quantity = 1,
    authorized = false,
    requestId = null
  } = options;
  if (!objectId || !itemId) throw new ContractError('seed_take_target_missing');
  const actorKind = holderKind(state, actorId);
  if (actorKind === 'object') throw new ContractError('seed_actor_unavailable', actorId);
  const action = {
    type: 'take', actorId, objectId, itemId, quantity, minutes: 5,
    params: { authorized, ...(requestId ? { requestId } : {}) }
  };
  validateAction(action);
  if (actorKind === 'npc') {
    const npc = state.run.npcs[actorId];
    if (npc.alive === false) {
      return blockedResult(state, { action, reason: 'npc_unavailable', tool: 'take' });
    }
    if (npc.asleep === true) {
      return blockedResult(state, { action, reason: 'npc_asleep', tool: 'take' });
    }
  }
  const object = objectOf(state, objectId);
  if (!sourceAccessible(state, actorId, objectId)) {
    return blockedResult(state, { action, reason: 'not_present', tool: 'take' });
  }
  const contents = contentsOf(state, objectId);
  if (quantityOf(contents, itemId) < quantity) {
    return blockedResult(state, { action, reason: 'not_enough', tool: 'take' });
  }
  const sourcePlace = effectivePlaceOf(state, objectId);
  const witnesses = witnessesAt(state, sourcePlace, actorId);
  const effects = [
    { type: 'inventory.transfer', from: objectId, to: actorId, itemId, quantity },
    {
      type: 'trace.add',
      trace: {
        type: 'missing_item', placeId: sourcePlace, objectId, itemId, quantity,
        text: `${object.name}里的${state.world.items?.[itemId]?.name || itemId}少了。`,
        clock: state.run.clock + 5, visibility: 'hidden', concealable: true
      }
    }
  ];
  const observations = witnesses.map((npcId) => ({
    observerId: npcId,
    channel: 'sight',
    fact: `${actorLabel(state, actorId)}从${object.name}里拿走了${quantity}个${state.world.items?.[itemId]?.name || itemId}。`,
    confidence: 0.9,
    placeId: sourcePlace
  }));
  const beliefs = witnesses.map((npcId) => ({
    holderId: npcId,
    subject: `${actorId}:${objectId}:${itemId}`,
    predicate: 'took',
    value: true,
    source: 'observation',
    confidence: 0.9
  }));
  return commitSeedAction(state, {
    action, effects, eventType: 'take', eventPlace: sourcePlace,
    objectId, witnesses, minutes: 5, noise: 2,
    traceTypes: ['missing_item'], observations, beliefs
  });
}

export function applyPut(state, options = {}) {
  const alias = intentAlias(state, 'put');
  const {
    actorId = 'player',
    objectId = alias.objectId,
    itemId = alias.itemId,
    quantity = 1,
    authorized = false,
    requestId = null
  } = options;
  if (!objectId || !itemId) throw new ContractError('seed_put_target_missing');
  const actorKind = holderKind(state, actorId);
  if (actorKind === 'object') throw new ContractError('seed_actor_unavailable', actorId);
  const action = {
    type: 'put', actorId, targetId: objectId, itemId, quantity, minutes: 5,
    params: { authorized, ...(requestId ? { requestId } : {}) }
  };
  validateAction(action);
  if (actorKind === 'npc') {
    const npc = state.run.npcs[actorId];
    if (npc.alive === false) {
      return blockedResult(state, { action, reason: 'npc_unavailable', tool: 'put' });
    }
    if (npc.asleep === true) {
      return blockedResult(state, { action, reason: 'npc_asleep', tool: 'put' });
    }
  }
  const object = objectOf(state, objectId);
  if (!sourceAccessible(state, actorId, objectId)) {
    return blockedResult(state, { action, reason: 'not_present', tool: 'put' });
  }
  const inventory = holderContents(state, actorId);
  if (quantityOf(inventory, itemId) < quantity) {
    return blockedResult(state, { action, reason: 'not_carried', tool: 'put' });
  }
  const sourcePlace = effectivePlaceOf(state, objectId);
  const witnesses = witnessesAt(state, sourcePlace, actorId);
  const effects = [
    { type: 'inventory.transfer', from: actorId, to: objectId, itemId, quantity }
  ];
  const observations = witnesses.map((npcId) => ({
    observerId: npcId,
    channel: 'sight',
    fact: `${actorLabel(state, actorId)}把${quantity}个${state.world.items?.[itemId]?.name || itemId}放回${object.name}。`,
    confidence: 0.9,
    placeId: sourcePlace
  }));
  const beliefs = witnesses.map((npcId) => ({
    holderId: npcId,
    subject: `${actorId}:${objectId}:${itemId}`,
    predicate: 'put_back',
    value: true,
    source: 'observation',
    confidence: 0.9
  }));
  return commitSeedAction(state, {
    action, effects, eventType: 'put', eventPlace: sourcePlace,
    objectId, witnesses, minutes: 5, noise: 2,
    traceTypes: [], observations, beliefs
  });
}

function entityLabel(state, entityId) {
  return state.world.items?.[entityId]?.name
    || state.world.objects?.[entityId]?.name
    || entityId;
}

export function applyGive(state, {
  fromId = 'player', toId, itemId, quantity = 1, requestId = null
} = {}) {
  if (!toId || !itemId) throw new ContractError('seed_give_target_missing');
  const fromKind = holderKind(state, fromId);
  const toKind = holderKind(state, toId);
  if (fromKind === 'object' || toKind === 'object') {
    throw new ContractError('seed_give_holder_invalid', `${fromId}->${toId}`);
  }
  if (!Number.isInteger(quantity) || quantity <= 0) {
    throw new ContractError('seed_give_quantity_invalid', String(quantity));
  }
  const action = {
    type: 'give', actorId: fromId, targetId: toId, itemId, quantity, minutes: 1,
    ...(requestId ? { params: { requestId } } : {})
  };
  if (fromId === toId) {
    return blockedResult(state, { action, reason: 'same_holder', tool: 'give' });
  }
  validateAction(action);
  if (fromKind === 'npc') {
    const npc = state.run.npcs[fromId];
    if (npc.alive === false || npc.asleep === true) {
      return blockedResult(state, { action, reason: 'speaker_unavailable', tool: 'give' });
    }
  }
  if (toKind === 'npc') {
    const npc = state.run.npcs[toId];
    if (npc.alive === false || npc.asleep === true) {
      return blockedResult(state, { action, reason: 'target_unavailable', tool: 'give' });
    }
  }
  if (locationOf(state, fromId) !== locationOf(state, toId)) {
    return blockedResult(state, { action, reason: 'not_present', tool: 'give' });
  }
  if (quantityOf(holderContents(state, fromId), itemId) < quantity) {
    return blockedResult(state, { action, reason: 'not_carried', tool: 'give' });
  }
  const place = locationOf(state, fromId);
  const label = entityLabel(state, itemId);
  const witnesses = witnessesAt(state, place, fromId);
  const observations = witnesses.map((npcId) => ({
    observerId: npcId,
    channel: 'sight',
    fact: `${actorLabel(state, fromId)}把${quantity}个${label}交给了${actorLabel(state, toId)}。`,
    confidence: 0.8,
    placeId: place
  }));
  return commitSeedAction(state, {
    action,
    effects: [{ type: 'inventory.transfer', from: fromId, to: toId, itemId, quantity }],
    eventType: 'give', eventPlace: place, objectId: itemId, targetId: toId,
    witnesses, minutes: 1, noise: 1, traceTypes: [], observations, beliefs: [],
    deltaExtras: { inventory: [{ itemId, name: label, delta: -quantity }] }
  });
}

export function applyConsume(state, {
  actorId = 'player', itemId, quantity = 1, requestId = null
} = {}) {
  if (!itemId) throw new ContractError('seed_consume_item_missing');
  const actorKind = holderKind(state, actorId);
  if (actorKind === 'object') throw new ContractError('seed_actor_unavailable', actorId);
  if (!Number.isInteger(quantity) || quantity <= 0) {
    throw new ContractError('seed_consume_quantity_invalid', String(quantity));
  }
  const action = {
    type: 'consume', actorId, itemId, quantity, minutes: 1,
    ...(requestId ? { params: { requestId } } : {})
  };
  validateAction(action);
  if (!state.world.items?.[itemId]) throw new ContractError('seed_item_unknown', itemId);
  if (actorKind === 'npc') {
    const npc = state.run.npcs[actorId];
    if (npc.alive === false || npc.asleep === true) {
      return blockedResult(state, { action, reason: 'actor_unavailable', tool: 'consume' });
    }
  }
  const tags = itemTagsOf(state, itemId);
  if (!tags.includes('consumable')) {
    return blockedResult(state, { action, reason: 'not_consumable', tool: 'consume' });
  }
  if (quantityOf(holderContents(state, actorId), itemId) < quantity) {
    return blockedResult(state, { action, reason: 'not_carried', tool: 'consume' });
  }
  const place = locationOf(state, actorId);
  const label = entityLabel(state, itemId);
  const witnesses = witnessesAt(state, place, actorId);
  const observations = witnesses.map((npcId) => ({
    observerId: npcId,
    channel: 'sight',
    fact: `${actorLabel(state, actorId)}消耗了${quantity}个${label}。`,
    confidence: 0.7,
    placeId: place
  }));
  return commitSeedAction(state, {
    action,
    effects: [{ type: 'inventory.consume', holderId: actorId, itemId, quantity }],
    eventType: 'consume', eventPlace: place, objectId: itemId,
    witnesses, minutes: 1, noise: 1, traceTypes: [], observations, beliefs: [],
    deltaExtras: { inventory: [{ itemId, name: label, delta: -quantity }] }
  });
}

export function applyUse(state, { actorId = 'player', itemId, requestId = null } = {}) {
  if (!itemId) throw new ContractError('seed_use_item_missing');
  const actorKind = holderKind(state, actorId);
  if (actorKind === 'object') throw new ContractError('seed_actor_unavailable', actorId);
  if (!state.world.items?.[itemId]) throw new ContractError('seed_item_unknown', itemId);
  const use = itemUseOf(state, itemId);
  const action = {
    type: 'use', actorId, itemId, minutes: use?.minutes ?? 1,
    ...(requestId ? { params: { requestId } } : {})
  };
  validateAction(action);
  if (!use) {
    return blockedResult(state, { action, reason: 'not_usable', tool: 'use' });
  }
  if (actorKind === 'npc') {
    const npc = state.run.npcs[actorId];
    if (npc.alive === false || npc.asleep === true) {
      return blockedResult(state, { action, reason: 'actor_unavailable', tool: 'use' });
    }
  }
  if (quantityOf(holderContents(state, actorId), itemId) < 1) {
    return blockedResult(state, { action, reason: 'not_carried', tool: 'use' });
  }
  const place = locationOf(state, actorId);
  const minutes = use.minutes ?? 1;
  const effects = [];
  if (use.light !== undefined) {
    effects.push({ type: 'light.emit', level: use.light, placeId: place });
  }
  const label = entityLabel(state, itemId);
  const witnesses = witnessesAt(state, place, actorId);
  const observations = witnesses.map((npcId) => ({
    observerId: npcId,
    channel: 'sight',
    fact: `${actorLabel(state, actorId)}使用了${label}。`,
    confidence: 0.7,
    placeId: place
  }));
  return commitSeedAction(state, {
    action, effects, eventType: 'use', eventPlace: place,
    objectId: itemId, witnesses, minutes,
    noise: use.noise ?? 0,
    traceTypes: [], observations, beliefs: []
  });
}

export function planMoveRoute(state, actorId, to) {
  const from = locationOf(state, actorId);
  if (!to || !state.world.places?.[to]) return { blocked: 'place_unknown' };
  if (from === to) return { blocked: 'already_there' };
  const route = traverseRoute(state, from, to, (door) => !door.locked && !door.closed);
  if (!route) {
    // 没有绕得开的路线：报告拓扑最短路上第一扇挡路的门；连拓扑路线都没有才是 no_route
    const anyRoute = findRoute(state, from, to);
    if (!anyRoute) return { blocked: 'no_route' };
    for (const step of anyRoute) {
      if (!step.doorId) continue;
      const door = doorStateOf(state, step.doorId);
      if (door.locked) return { blocked: 'door_locked', doorId: step.doorId };
      if (door.closed) return { blocked: 'door_closed', doorId: step.doorId };
    }
    return { blocked: 'no_route' };
  }
  return { route, minutes: route.reduce((total, step) => total + step.minutes, 0) };
}

export function isDoorAdjacentTo(state, doorId, actorId) {
  return actorAtDoor(state, doorId, actorId);
}

function moveActor(state, {
  actorId = 'player', to = null, chargeMinutes = true, requestId = null
} = {}) {
  const from = locationOf(state, actorId);
  const plan = planMoveRoute(state, actorId, to);
  if (plan.blocked) {
    return blockedResult(state, {
      action: {
        type: 'move', actorId, to: to || '',
        ...(requestId ? { params: { requestId } } : {})
      },
      reason: plan.blocked,
      tool: 'move'
    });
  }
  const { route } = plan;
  // 作息推进的移动是“世界时间窗口内已完成”的移动，不额外计时。
  const minutes = chargeMinutes ? plan.minutes : 0;
  const action = {
    type: 'move', actorId, to, minutes,
    ...(requestId ? { params: { requestId } } : {})
  };
  validateAction(action);
  const effects = [{ type: 'state.set', entityId: actorId, path: 'location', value: to }];
  const observations = [];
  const beliefs = [];
  let observationIndex = 0;
  for (const step of route) {
    const arrival = step.to === to;
    for (const npcId of witnessesAt(state, step.to, actorId)) {
      observations.push({
        observerId: npcId,
        channel: 'sight',
        fact: arrival
          ? `${actorLabel(state, actorId)}来到了${placeLabel(state, step.to)}。`
          : `${actorLabel(state, actorId)}路过${placeLabel(state, step.to)}。`,
        confidence: arrival ? 0.9 : 0.8,
        placeId: step.to
      });
      if (arrival) {
        beliefs.push({
          holderId: npcId,
          subject: actorId,
          predicate: 'location',
          value: to,
          source: 'observation',
          confidence: 0.9,
          observationIndex
        });
      }
      observationIndex += 1;
    }
  }
  const witnesses = [...new Set(observations.map((observation) => observation.observerId))];
  return commitSeedAction(state, {
    action, effects, eventType: 'move', eventPlace: from,
    objectId: undefined, witnesses, minutes, noise: 0,
    traceTypes: [], observations, beliefs,
    deltaExtras: { location: to }
  });
}

export function applyMove(state, { actorId = 'player', to = null, requestId = null } = {}) {
  return moveActor(state, { actorId, to, chargeMinutes: true, requestId });
}

/** 仅供世界时间推进（作息/调度）使用：移动在已推进的时间窗口内完成，不再额外计分钟。 */
export function applyScheduledMove(state, { actorId, to }) {
  return moveActor(state, { actorId, to, chargeMinutes: false });
}

/** 世界事件：没有动作主体，产生 source=world 的真实事件与声光传播观察，不生成凭据。 */
export function emitWorldEvent(state, { placeId = null, noise = 0, light = 0 } = {}) {
  if (!placeId || !state.world.places?.[placeId]) {
    throw new ContractError('seed_place_unknown', String(placeId));
  }
  if (!Number.isInteger(noise) || noise < 0 || noise > 5) {
    throw new ContractError('seed_world_event_noise_invalid', String(noise));
  }
  if (!Number.isInteger(light) || light < 0 || light > 3) {
    throw new ContractError('seed_world_event_light_invalid', String(light));
  }
  const event = {
    id: seqId('evt', (state.run.eventSeq = (state.run.eventSeq || 0) + 1)),
    clock: state.run.clock,
    actorId: 'world',
    actionType: 'world_event',
    placeId,
    effects: [],
    byproducts: { noise, light, timeMinutes: 0 },
    witnessIds: [],
    source: 'world'
  };
  registerEvent(state, event);
  state.run.version = (state.run.version || 1) + 1;
  const observations = [];
  if (noise > 0 || light > 0) {
    for (const draft of propagateSensoryObservations(state, event, { actorId: 'world', seen: new Set() })) {
      observations.push(registerObservation(state, {
        ...draft,
        id: seqId('obs', (state.run.observationSeq = (state.run.observationSeq || 0) + 1)),
        clock: state.run.clock,
        sourceEventId: event.id
      }));
    }
  }
  return { event, observations };
}

export function applyDoorAction(state, {
  action: verb, actorId = 'player', objectId = null, requestId = null
} = {}) {
  if (!['open', 'close', 'unlock'].includes(verb)) {
    throw new ContractError('seed_door_verb_invalid', String(verb));
  }
  const draftAction = {
    type: verb, actorId, ...(objectId ? { objectId } : {}), minutes: 1,
    ...(requestId ? { params: { requestId } } : {})
  };
  if (!objectId) {
    return blockedResult(state, { action: draftAction, reason: 'door_target_missing', tool: verb });
  }
  let object;
  try {
    object = objectOf(state, objectId);
  } catch {
    return blockedResult(state, { action: draftAction, reason: 'object_unknown', tool: verb });
  }
  if (typeof object.door !== 'object' || object.door === null) {
    return blockedResult(state, { action: draftAction, reason: 'not_a_door', tool: verb });
  }
  if (!actorAtDoor(state, objectId, actorId)) {
    return blockedResult(state, { action: draftAction, reason: 'door_not_adjacent', tool: verb });
  }
  const door = doorStateOf(state, objectId);
  const noise = object.door.noiseLevel === undefined ? 2 : object.door.noiseLevel;
  const effects = [];
  let traceTypes = [];

  if (verb === 'open') {
    if (door.locked) return blockedResult(state, { action: draftAction, reason: 'door_locked', tool: verb });
    if (!door.closed) return blockedResult(state, { action: draftAction, reason: 'already_open', tool: verb });
    effects.push({ type: 'door.state', objectId, set: { closed: false } });
    effects.push({
      type: 'trace.add',
      trace: {
        type: 'open_door', placeId: locationOf(state, actorId), objectId,
        text: `${object.name}被打开了。`, clock: state.run.clock + 1,
        visibility: 'visible', concealable: true
      }
    });
    traceTypes = ['open_door'];
  } else if (verb === 'close') {
    if (door.closed) return blockedResult(state, { action: draftAction, reason: 'already_closed', tool: verb });
    effects.push({ type: 'door.state', objectId, set: { closed: true } });
    effects.push({
      type: 'trace.add',
      trace: {
        type: 'closed_door', placeId: locationOf(state, actorId), objectId,
        text: `${object.name}被关上了。`, clock: state.run.clock + 1,
        visibility: 'visible', concealable: true
      }
    });
    traceTypes = ['closed_door'];
  } else {
    if (!door.locked) return blockedResult(state, { action: draftAction, reason: 'not_locked', tool: verb });
    const keyItemId = object.door.keyItemId;
    if (keyItemId) {
      if (!state.world.items?.[keyItemId]) throw new ContractError('seed_item_unknown', keyItemId);
      if (quantityOf(inventoryOf(state, actorId), keyItemId) < 1) {
        return blockedResult(state, { action: draftAction, reason: 'key_missing', tool: verb });
      }
      draftAction.params = { ...(draftAction.params || {}), keyItemId };
    }
    effects.push({ type: 'door.state', objectId, set: { locked: false } });
  }

  validateAction(draftAction);
  const placeNow = locationOf(state, actorId);
  const witnesses = [...new Set(doorAdjacentPlaces(state, objectId).flatMap((placeId) => witnessesAt(state, placeId, actorId)))];
  const verbText = verb === 'open' ? '打开了' : verb === 'close' ? '关上了' : '解锁了';
  const observations = witnesses.map((npcId) => ({
    observerId: npcId,
    channel: 'sight',
    fact: `${actorLabel(state, actorId)}${verbText}${object.name}。`,
    confidence: 0.9,
    placeId: placeNow
  }));
  const beliefValue = verb === 'open' ? 'open' : verb === 'close' ? 'closed' : 'unlocked';
  const beliefs = witnesses.map((npcId, index) => ({
    holderId: npcId,
    subject: objectId,
    predicate: 'door_state',
    value: beliefValue,
    source: 'observation',
    confidence: 0.9,
    observationIndex: index
  }));
  return commitSeedAction(state, {
    action: draftAction, effects, eventType: verb, eventPlace: placeNow,
    objectId, witnesses, minutes: 1, noise,
    traceTypes, observations, beliefs,
    deltaExtras: {
      objects: [{ id: objectId, state: { ...door, ...(verb === 'open' ? { closed: false } : verb === 'close' ? { closed: true } : { locked: false }) } }]
    }
  });
}

export function applyOpen(state, options = {}) {
  return applyDoorAction(state, { ...options, action: 'open' });
}

export function applyClose(state, options = {}) {
  return applyDoorAction(state, { ...options, action: 'close' });
}

export function applyUnlock(state, options = {}) {
  return applyDoorAction(state, { ...options, action: 'unlock' });
}

const BELIEF_SOURCE_RANK = Object.freeze({
  observation: 5, told: 4, rumor: 3, inference: 2, assumption: 1
});

function sameBeliefValue(left, right) {
  if (left === right) return true;
  if (left === null || right === null) return false;
  if (typeof left !== typeof right) return false;
  if (typeof left !== 'object') return false;
  if (Array.isArray(left) !== Array.isArray(right)) return false;
  if (Array.isArray(left)) {
    return left.length === right.length
      && left.every((item, index) => sameBeliefValue(item, right[index]));
  }
  const leftKeys = Object.keys(left).sort();
  const rightKeys = Object.keys(right).sort();
  if (leftKeys.length !== rightKeys.length) return false;
  if (leftKeys.some((key, index) => key !== rightKeys[index])) return false;
  return leftKeys.every((key) => sameBeliefValue(left[key], right[key]));
}

function stableValue(value) {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value !== null && typeof value === 'object') {
    // 无原型对象：让 "__proto__" 等特殊键作为普通自有字段保留，不被原型操作吞掉。
    const ordered = Object.create(null);
    for (const key of Object.keys(value).sort()) ordered[key] = stableValue(value[key]);
    return ordered;
  }
  return value;
}

/** 保留内容与类型的可读序列化：字符串带引号，数字/布尔/null 原样，数组/对象按稳定键序 JSON。 */
function formatBeliefValue(value) {
  if (typeof value === 'string') return JSON.stringify(value);
  if (value === null || typeof value === 'number' || typeof value === 'boolean') return String(value);
  return JSON.stringify(stableValue(value));
}

/** 取某个持有者在 subject+predicate 上的有效信念：亲见 > 被告知 > 传闻 > 推断 > 假设，同级取高置信度、较新者。 */
export function resolveBelief(state, holderId, subject, predicate) {
  const candidates = (state.run.beliefs || []).filter((belief) =>
    belief.holderId === holderId
    && belief.subject === subject
    && belief.predicate === predicate
  );
  if (!candidates.length) return null;
  candidates.sort((left, right) => {
    const rank = (BELIEF_SOURCE_RANK[right.source] || 0) - (BELIEF_SOURCE_RANK[left.source] || 0);
    if (rank !== 0) return rank;
    const confidence = (Number(right.confidence) || 0) - (Number(left.confidence) || 0);
    if (confidence !== 0) return confidence;
    return (right.clock || 0) - (left.clock || 0);
  });
  return candidates[0];
}

function toldDelivery(state, {
  speakerId, listenerId, subject, predicate, sourceBelief, observationIndex = 0
}) {
  const sourceChain = [...(Array.isArray(sourceBelief.sourceChain) ? sourceBelief.sourceChain : []), speakerId];
  const confidence = Math.max(0.1, Number((Number(sourceBelief.confidence) * 0.8).toFixed(2)));
  const effective = resolveBelief(state, listenerId, subject, predicate);
  const valueDiffers = effective !== null && !sameBeliefValue(effective.value, sourceBelief.value);
  const directConflict = valueDiffers && effective.source === 'observation';
  const hearsayConflict = valueDiffers && (effective.source === 'told' || effective.source === 'rumor');
  const beliefs = [];
  if (!directConflict) {
    beliefs.push({
      holderId: listenerId, subject, predicate, value: sourceBelief.value,
      source: 'told', confidence, observationIndex, sourceChain
    });
    if (hearsayConflict) {
      beliefs.push({
        holderId: listenerId, subject, predicate: 'doubt', value: true,
        source: 'inference', confidence: 0.5, observationIndex
      });
    }
  } else {
    beliefs.push({
      holderId: listenerId, subject, predicate: 'doubt', value: true,
      source: 'inference', confidence: 0.5, observationIndex, sourceChain
    });
  }
  return { beliefs, sourceChain, confidence, directConflict };
}

/**
 * NPC→NPC 转述：说者必须本人持有相关信念；听者必须清醒、在场、听力可用。
 * - 观察只给“说了几句话”的旁人，不给内容；内容只进听者的 telling 观察。
 * - 观察里的主张与 told 信念同源（同一结构化值），不接收自由文本，避免“说的”和“记住的”不一致。
 * - 与听者**有效信念**（resolveBelief）比较：被亲见反驳则不信、只记 doubt；
 *   与旧的过期记录不比较，亲见更新后不会再拿旧记录反驳一致的新消息。
 * - 二手之间矛盾：新 told 信念照常追加并记 doubt。
 * - 置信度每跳乘 0.8（下限 0.1），sourceChain 追加说者；链最多 10 人，超限 blocked。
 * - 亲见优先级由 resolveBelief 执行（observation > told > rumor > inference > assumption）。
 */
export function applyNpcTell(state, {
  fromId, toId, subject, predicate = 'told_fact', minutes = 1, requestId = null
} = {}) {
  const from = state.run.npcs?.[fromId];
  const to = state.run.npcs?.[toId];
  if (!from || !to || fromId === toId) {
    throw new ContractError('seed_tell_target_invalid', `${fromId}->${toId}`);
  }
  if (typeof subject !== 'string' || !subject) {
    throw new ContractError('seed_tell_subject_missing');
  }
  if (!Number.isInteger(minutes) || minutes < 1) {
    throw new ContractError('seed_tell_minutes_invalid', String(minutes));
  }
  const action = {
    type: 'talk', actorId: fromId, targetId: toId, minutes,
    ...(requestId ? { params: { requestId } } : {})
  };
  const block = (reason) => blockedResult(state, { action, reason, tool: 'talk' });

  if (from.alive === false || from.asleep === true) return block('speaker_unavailable');
  if (to.alive === false || to.asleep === true) return block('target_unavailable');
  if (from.location !== to.location) return block('not_present');
  if (to.attention === 'none') return block('target_cannot_perceive');
  const hearing = state.world.npcs?.[toId]?.senses?.hearing;
  if (hearing !== undefined && !['normal', 'keen', 'none'].includes(hearing)) {
    throw new ContractError('seed_senses_invalid', toId);
  }
  if (hearing === 'none') return block('target_cannot_hear');

  const sourceBelief = resolveBelief(state, fromId, subject, predicate);
  if (!sourceBelief) return block('nothing_to_tell');
  const proposedChain = [...(Array.isArray(sourceBelief.sourceChain) ? sourceBelief.sourceChain : []), fromId];
  if (proposedChain.length > 10) return block('telling_chain_limit');

  const speakerLabel = from.name || fromId;
  const targetLabel = to.name || toId;
  const claim = `${subject}（${predicate}）为 ${formatBeliefValue(sourceBelief.value)}`;
  const targetFact = `${speakerLabel}告诉你：${claim}。`;
  if (targetFact.length > 400) {
    throw new ContractError('seed_tell_claim_too_large', String(targetFact.length));
  }
  const observations = [{
    observerId: toId,
    channel: 'telling',
    fact: targetFact,
    confidence: 0.8,
    placeId: to.location
  }];
  const bystanders = witnessesAt(state, from.location, fromId).filter((npcId) => npcId !== toId);
  for (const npcId of bystanders) {
    observations.push({
      observerId: npcId,
      channel: 'sight',
      fact: `${speakerLabel}低声对${targetLabel}说了几句话。`,
      confidence: 0.6,
      placeId: from.location
    });
  }

  const beliefs = toldDelivery(state, {
    speakerId: fromId, listenerId: toId, subject, predicate, sourceBelief
  }).beliefs;

  const witnesses = [...new Set([toId, ...bystanders])];
  return commitSeedAction(state, {
    action, effects: [], eventType: 'tell', eventPlace: from.location,
    objectId: undefined, targetId: toId, witnesses, minutes, noise: 2,
    traceTypes: [], observations, beliefs
  });
}

export function applyHide(state, { actorId = 'player', minutes = 1, requestId = null } = {}) {
  const actorKind = holderKind(state, actorId);
  if (actorKind === 'object') throw new ContractError('seed_actor_unavailable', actorId);
  const action = {
    type: 'hide', actorId, minutes,
    ...(requestId ? { params: { requestId } } : {})
  };
  validateAction(action);
  if (actorKind === 'npc') {
    const npc = state.run.npcs[actorId];
    if (npc.alive === false) {
      return blockedResult(state, { action, reason: 'npc_unavailable', tool: 'hide' });
    }
    if (npc.asleep === true) {
      return blockedResult(state, { action, reason: 'npc_asleep', tool: 'hide' });
    }
  }
  const place = locationOf(state, actorId);
  if (!place) throw new ContractError('seed_place_unknown', 'null');
  if (actorKind === 'npc' && isPlaceLit(state, place) && state.run.player?.location === place) {
    return blockedResult(state, { action, reason: 'seen', tool: 'hide' });
  }
  if (witnessesAt(state, place, actorId).length) {
    return blockedResult(state, { action, reason: 'seen', tool: 'hide' });
  }
  return commitSeedAction(state, {
    action, effects: [], eventType: 'hide', eventPlace: place,
    objectId: undefined, witnesses: [], minutes, noise: 0,
    traceTypes: [], observations: [], beliefs: []
  });
}

export function applySearch(state, { actorId = 'player', minutes = 2, requestId = null } = {}) {
  const actorKind = holderKind(state, actorId);
  if (actorKind === 'object') throw new ContractError('seed_actor_unavailable', actorId);
  const action = {
    type: 'search', actorId, minutes,
    ...(requestId ? { params: { requestId } } : {})
  };
  validateAction(action);
  if (actorKind === 'npc') {
    const npc = state.run.npcs[actorId];
    if (npc.alive === false) {
      return blockedResult(state, { action, reason: 'npc_unavailable', tool: 'search' });
    }
    if (npc.asleep === true) {
      return blockedResult(state, { action, reason: 'npc_asleep', tool: 'search' });
    }
  }
  const place = locationOf(state, actorId);
  if (!place) throw new ContractError('seed_place_unknown', 'null');

  const own = [];
  if (!canSeeAt(state, actorId, place)) {
    own.push({
      observerId: actorId, channel: 'touch',
      fact: '太暗或看不见，只能摸索到一片模糊。',
      confidence: 0.5, placeId: place
    });
  } else {
    const traces = visibleTracesAt(state, place);
    for (const trace of traces) {
      own.push({
        observerId: actorId, channel: 'sight',
        fact: trace.text, confidence: 0.8, placeId: place
      });
    }
    const hiddenActors = hiddenActorsAt(state, place).filter((id) => id !== actorId);
    for (const hiddenId of hiddenActors) {
      own.push({
        observerId: actorId, channel: 'sight',
        fact: `发现了躲在这里的${actorLabel(state, hiddenId)}。`,
        confidence: 0.9, placeId: place
      });
    }
    if (!own.length) {
      own.push({ observerId: actorId, channel: 'sight', fact: '没有发现什么异常。', confidence: 0.6, placeId: place });
    }
  }
  const hiddenFound = canSeeAt(state, actorId, place)
    ? hiddenActorsAt(state, place).filter((id) => id !== actorId)
    : [];

  const witnesses = witnessesAt(state, place, actorId);
  const observations = [...own];
  for (const npcId of witnesses) {
    observations.push({
      observerId: npcId, channel: 'sight',
      fact: `${actorLabel(state, actorId)}在四处翻找。`,
      confidence: 0.7, placeId: place
    });
  }

  // P01：搜索发现躲藏者后的“解除隐藏”必须与这次搜索**同一次提交**：
  // 作为 effect 交给 commitSeedAction，进入同一个候选、同一个 Event.effects 与
  // 同一份 CommitReceipt。这样状态变化、Event、receipt 三者一致；中途失败时
  // 整个候选丢弃，不会出现“事件已提交、隐藏只解除了一部分”的半截状态。
  const effects = hiddenFound.map((hiddenId) => ({
    type: 'state.set', entityId: hiddenId, path: 'hidden', value: null
  }));
  return commitSeedAction(state, {
    action, effects, eventType: 'search', eventPlace: place,
    objectId: undefined, witnesses, minutes, noise: 1,
    traceTypes: [], observations, beliefs: []
  });
}

export function applyAsk(state, {
  actorId = 'player', targetId, subject, predicate = 'told_fact', requestId = null
} = {}) {
  const actorKind = holderKind(state, actorId);
  if (actorKind === 'object') throw new ContractError('seed_actor_unavailable', actorId);
  const target = state.run.npcs?.[targetId];
  if (!target) throw new ContractError('seed_tell_target_invalid', `ask:${targetId}`);
  if (typeof subject !== 'string' || !subject) throw new ContractError('seed_tell_subject_missing');
  const action = {
    type: 'ask', actorId, targetId, minutes: 1,
    ...(requestId ? { params: { requestId } } : {})
  };
  validateAction(action);
  const block = (reason) => blockedResult(state, { action, reason, tool: 'ask' });

  if (actorKind === 'npc') {
    const npc = state.run.npcs[actorId];
    if (npc.alive === false) return block('npc_unavailable');
    if (npc.asleep === true) return block('npc_asleep');
    const actorHearing = state.world.npcs?.[actorId]?.senses?.hearing;
    if (actorHearing !== undefined && !['normal', 'keen', 'none'].includes(actorHearing)) {
      throw new ContractError('seed_senses_invalid', actorId);
    }
    if (actorHearing === 'none') return block('actor_cannot_hear');
    if (npc.attention === 'none') return block('actor_cannot_perceive');
  }
  if (target.alive === false || target.asleep === true) return block('target_unavailable');
  if (locationOf(state, actorId) !== target.location) return block('not_present');
  if (target.attention === 'none') return block('target_cannot_perceive');
  const hearing = state.world.npcs?.[targetId]?.senses?.hearing;
  if (hearing !== undefined && !['normal', 'keen', 'none'].includes(hearing)) {
    throw new ContractError('seed_senses_invalid', targetId);
  }
  if (hearing === 'none') return block('target_cannot_hear');

  const targetBelief = resolveBelief(state, targetId, subject, predicate);
  const place = target.location;
  const targetLabel = target.name || targetId;
  const observations = [];
  if (targetBelief) {
    const answerFact = `${targetLabel}回答：${subject}（${predicate}）为 ${formatBeliefValue(targetBelief.value)}。`;
    if (answerFact.length > 400) {
      throw new ContractError('seed_tell_claim_too_large', String(answerFact.length));
    }
    observations.push({
      observerId: actorId, channel: 'telling',
      fact: answerFact,
      confidence: 0.8, placeId: place
    });
  } else {
    observations.push({
      observerId: actorId, channel: 'telling',
      fact: `${targetLabel}摇了摇头，说自己不知道。`,
      confidence: 0.8, placeId: place
    });
  }
  const bystanders = witnessesAt(state, place, actorId).filter((npcId) => npcId !== targetId);
  for (const npcId of bystanders) {
    observations.push({
      observerId: npcId, channel: 'sight',
      fact: `${actorLabel(state, actorId)}向${targetLabel}问了些什么。`,
      confidence: 0.6, placeId: place
    });
  }

  const beliefs = [];
  if (targetBelief && actorKind === 'npc') {
    if ((Array.isArray(targetBelief.sourceChain) ? targetBelief.sourceChain.length : 0) + 1 > 10) {
      return block('telling_chain_limit');
    }
    beliefs.push(...toldDelivery(state, {
      speakerId: targetId, listenerId: actorId, subject, predicate, sourceBelief: targetBelief
    }).beliefs);
  }

  return commitSeedAction(state, {
    action, effects: [], eventType: 'ask', eventPlace: place,
    objectId: undefined, targetId, witnesses: bystanders, minutes: 1, noise: 2,
    traceTypes: [], observations, beliefs
  });
}

/**
 * 9B-2b-1：从当前世界状态推导隐私快照，**不信任调用方**自己填的 privacy。
 *
 * - `placeId`：玩家当前位置；缺失或不在 `world.places` 中 → `seed_place_unknown`；
 * - `doorClosed`：只看与当前位置相连的 connection——
 *   **存在任何不带 `doorId` 的关联连接 → `false`**（开放通道挡不住）；
 *   没有关联门 → `false`（无门不能证明私密）；
 *   至少一扇关联门且**所有**关联门 `closed === true` → `true`，任一开 → `false`；
 * - `witnesses`：当前地点内、`alive !== false`、`asleep !== true`、`id !== npcId` 的 NPC；
 *   躲着（`hidden`）的也算——在场就可能听见/看见；按 id 排序去重；
 * - 只读：不写 `objectStates` / `doorState`，不新增 observation/belief/trace。
 *
 * 注意：`doorStateOf` 对未物化的门返回世界包推导的初始值，不写入 `run`。
 */
export function privacySnapshotFor(state, npcId) {
  const placeId = state.run?.player?.location ?? null;
  if (!placeId || !state.world?.places?.[placeId]) {
    throw new ContractError('seed_place_unknown', String(placeId));
  }

  // 关联连接＝from/to 命中当前位置的 connection；关联门只算带 doorId 的那些。
  // 只要有一条关联连接**没有**门，这个地点就有一条开放通道，不能算私密。
  const doorIds = new Set();
  let hasOpenPassage = false;
  for (const connection of connectionsOf(state)) {
    if (connection.from !== placeId && connection.to !== placeId) continue;
    if (!connection.doorId) {
      hasOpenPassage = true;
      continue;
    }
    doorIds.add(connection.doorId);
  }

  let doorClosed = false;
  if (!hasOpenPassage && doorIds.size > 0) {
    doorClosed = true;
    for (const doorId of doorIds) {
      if (doorStateOf(state, doorId).closed !== true) {
        doorClosed = false;
        break;
      }
    }
  }

  const witnesses = [];
  const seen = new Set();
  for (const [id, npc] of Object.entries(state.run.npcs || {})) {
    if (id === npcId || seen.has(id)) continue;
    if (npc.alive === false || npc.asleep === true) continue;
    if (npc.location !== placeId) continue;
    seen.add(id);
    witnesses.push(id);
  }
  witnesses.sort();

  return { placeId, doorClosed, witnesses };
}

/**
 * 9B-2a：`intimate` 动作。把玩家对某个 NPC 的 intimate 事件交给 9B-1 状态机，
 * 提交一次 `intimate.change` effect。
 *
 * - 只做“在场的 NPC 才能被接触”：NPC 存在 / alive / 非 asleep / 与玩家同地点；
 * - `intimate_invalid`（结构问题）原样抛出，不变成 blocked；
 * - 其余 `intimate_*` 是游戏原因 → blockedResult，reason 同名；
 * - 不生成 Observation/Belief/trace，noise 0：私密动作不自动让旁人知道。
 *
 * 9B-2b-1 起隐私不再由调用方决定：
 * - 每次先算 `actual = privacySnapshotFor(state, npcId)`；
 * - `privacy.set` 的 `event.privacy` 被 actual 覆盖（调用方只提供事件形状）；
 * - `accept` 用的是 actual，真实不私密 → blocked `intimate_privacy_required`；
 * - `scene` 中真实隐私被打破时阻止继续推进，但 withdraw/aftercare/reset 仍可退出。
 */
export function applyIntimate(state, {
  actorId = 'player', npcId, event, minutes = 1, requestId = null
} = {}) {
  // `intimate` 是玩家动作：actor 只接受 player（9B-2a 不做 NPC 之间/NPC 主动的 intimate）。
  if (actorId !== 'player') {
    throw new ContractError('seed_actor_unavailable', String(actorId));
  }
  // minutes 先判：避免 validateAction 的通用 `action_minutes_invalid`
  // 抢先掩盖 intimate 自己要求的“正整数”契约。
  if (!Number.isInteger(minutes) || minutes < 1) {
    throw new ContractError('seed_intimate_minutes_invalid', String(minutes));
  }
  const action = {
    type: 'intimate', actorId, targetId: npcId, minutes,
    ...(requestId ? { params: { requestId } } : {})
  };
  validateAction(action);
  if (!event || typeof event !== 'object' || Array.isArray(event)) {
    throw new ContractError('intimate_invalid', 'event');
  }
  const target = state.run.npcs?.[npcId];
  if (!target) throw new ContractError('seed_npc_unknown', String(npcId));
  const place = state.run.player?.location ?? null;
  if (!place) throw new ContractError('seed_place_unknown', 'null');
  const block = (reason) => blockedResult(state, { action, reason, tool: 'intimate' });
  if (target.alive === false) return block('npc_unavailable');
  if (target.asleep === true) return block('npc_asleep');
  if (target.location !== place) return block('not_present');

  // 9B-2b-2：presence 之后、transition 之前过关系门槛。
  // 与 `intimate.change` 的 apply 分支共用 `assertIntimateGate`，两入口不能互相绕过。
  // 门槛只读分数，不初始化 run.social；失败 → blocked，状态/版本/事件不变。
  try {
    assertIntimateGate(state, npcId, event.type);
  } catch (error) {
    if (error instanceof ContractError && error.code === 'intimate_relationship_required') {
      return block(error.code);
    }
    throw error;
  }

  // 9B-2b-1：隐私一律由当前地点/关联门/在场 NPC 推导，调用方传入的 privacy 不具权威性。
  const actual = privacySnapshotFor(state, npcId);
  // 只判定“快照本身”是否私密：不拿 scene 记录去跑整条校验，否则门一开就
  // 连 withdraw/aftercare/reset 都没法执行（那会变成“退不出去”）。
  const actualPrivate = isIntimatePrivate({ ...createIntimateRecord(), privacy: actual });
  const current = state.run.intimate?.[npcId] || createIntimateRecord();

  // scene 中真实隐私被打破：只允许“退出”类事件，其余阻止推进。
  const exitEvents = new Set(['withdraw', 'aftercare', 'reset']);
  const sceneBroken = current.phase === 'scene' && !actualPrivate;
  if (sceneBroken && !exitEvents.has(event.type)) {
    return block('intimate_privacy_required');
  }

  // 计算真正要提交的事件与工作副本：
  // - privacy.set：快照替换为真实快照（调用方的 privacy 被忽略）；
  // - 其它事件：非 scene 或 scene 仍私密时，把工作副本 privacy 对齐到真实快照
  //   （不单独提交，只用于试跑/accept 判定）；
  // - scene 已被打破且是退出事件：沿用记录自带快照，让状态机先把人放出来。
  let effectiveEvent = event;
  let working = current;
  if (event.type === 'privacy.set') {
    effectiveEvent = { ...event, privacy: actual };
  } else if (!sceneBroken) {
    working = { ...current, privacy: actual };
  }

  // 先在副本上试跑：结构错误抛 ContractError，游戏原因错误转成 blocked，
  // 两种情况都不产生任何状态/版本/事件变化。
  try {
    transitionIntimate(working, effectiveEvent);
  } catch (error) {
    if (error instanceof ContractError && error.code !== 'intimate_invalid') return block(error.code);
    throw error;
  }

  return commitSeedAction(state, {
    action,
    effects: [{ type: 'intimate.change', npcId, event: effectiveEvent }],
    eventType: 'intimate', eventPlace: place,
    objectId: undefined, targetId: npcId, witnesses: [], minutes, noise: 0,
    traceTypes: [], observations: [], beliefs: []
  });
}

function matchesWords(text, words) {
  return Array.isArray(words) && words.some((word) => typeof word === 'string' && word && text.includes(word));
}

export function parseWorldIntent(text, world = SEED_WORLD) {
  const value = String(text || '').trim();
  if (!value) throw new ContractError('seed_intent_empty');
  const aliases = world?.pack?.intentAliases || {};
  const take = aliases.take || {};
  const put = aliases.put || {};
  if (/(放回|放回去|塞回)/.test(value) && matchesWords(value, put.itemWords)) {
    const intent = {
      version: 1, kind: 'put',
      object: put.itemWords?.[0] || put.itemId,
      target: put.objectWords?.[0] || put.objectId,
      confidence: 0.95, assumptions: [], needsClarification: false
    };
    validateIntent(intent);
    return intent;
  }
  if (/(拿|取|偷)/.test(value) && matchesWords(value, take.itemWords)) {
    const intent = {
      version: 1, kind: 'take',
      object: take.itemWords?.[0] || take.itemId,
      target: take.objectWords?.[0] || take.objectId,
      confidence: 0.95, assumptions: [], needsClarification: false
    };
    validateIntent(intent);
    return intent;
  }
  const buildSpatial = (kind, fields) => {
    const intent = {
      version: 1, kind, confidence: 0.9, assumptions: [], needsClarification: false,
      ...fields
    };
    validateIntent(intent);
    return intent;
  };
  const doorObjects = Object.values(world?.objects || {}).filter((object) => object?.door);
  const matchedDoor = doorObjects.find((object) => object.name && value.includes(object.name));
  if (matchedDoor && /(解锁|开锁)/.test(value)) {
    return buildSpatial('unlock', { object: matchedDoor.id, target: matchedDoor.name });
  }
  if (matchedDoor && /(打开|开启)/.test(value)) {
    return buildSpatial('open', { object: matchedDoor.id, target: matchedDoor.name });
  }
  if (matchedDoor && /(关上|关闭|关好)/.test(value)) {
    return buildSpatial('close', { object: matchedDoor.id, target: matchedDoor.name });
  }
  if (/(去|前往|移动|走到|回到|进入)/.test(value)) {
    const place = Object.values(world?.places || {}).find((entry) => entry?.name && value.includes(entry.name));
    if (place) {
      return buildSpatial('move', { target: place.id, targetName: place.name });
    }
  }
  throw new ContractError('seed_intent_unsupported', value);
}

export function parseSeedIntent(text) {
  return parseWorldIntent(text, SEED_WORLD);
}

export function runSeedText(state, text) {
  const intent = parseWorldIntent(text, state.world);
  if (intent.kind === 'take') return applyTake(state);
  if (intent.kind === 'put') return applyPut(state);
  if (intent.kind === 'move') return applyMove(state, { to: intent.target });
  if (intent.kind === 'open') return applyOpen(state, { objectId: intent.object });
  if (intent.kind === 'close') return applyClose(state, { objectId: intent.object });
  if (intent.kind === 'unlock') return applyUnlock(state, { objectId: intent.object });
  throw new ContractError('seed_intent_action_unsupported', intent.kind);
}

export function saveWorldState(state, { randomState = null } = {}) {  const pack = state.world?.pack;
  if (!pack?.id) throw new ContractError('seed_world_pack_missing');
  const persistedRandom = randomState ?? state.randomState ?? state.meta?.randomState ?? { seed: pack.id };
  const packRef = {
    kind: 'embedded',
    id: pack.id,
    version: pack.version || '0.1.0',
    data: { pack: pack.id }
  };
  const contentRefs = Array.isArray(state.contentRefs) && state.contentRefs.length
    ? state.contentRefs
    : [packRef];
  return saveFileFromState(state, {
    contentRefs,
    randomState: persistedRandom
  });
}

export function saveSeedState(state) {
  return saveWorldState(state);
}

/**
 * 正文重试/幂等：只按已提交片段（event id）取回事件与观察，供叙述层重新渲染。
 * 重试不执行动作、不写状态、不追加事件；找不到片段返回 null。
 */
export function lookupSegment(state, segmentId) {
  const event = (state.run.events || []).find((entry) => entry.id === segmentId);
  if (!event) return null;
  const observations = (state.run.observations || []).filter((entry) => entry.sourceEventId === segmentId);
  return {
    event: structuredClone(event),
    observations: observations.map((entry) => structuredClone(entry))
  };
}

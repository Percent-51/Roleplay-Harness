import { AsyncLocalStorage } from 'node:async_hooks';
import { isDeepStrictEqual } from 'node:util';
import { openSqlite } from '../../storage-port/sqlite-file.mjs';
import { compileLwWork, loadLwWorkPackage } from '../work-package/schema.mjs';

function requireAnchor(ok, detail) {
  if (!ok) throw Object.assign(new Error(`无效的开局底本：${detail}`), { code: 'LW_ANCHOR_INVALID' });
}
function select(rows, ids) {
  const wanted = new Set(ids);
  const found = (rows ?? []).filter(row => wanted.has(row.id));
  requireAnchor(found.length === ids.length && new Set(found.map(row => row.id)).size === ids.length, ids.join('、'));
  return found;
}
function freeze(value) {
  if (value && typeof value === 'object') {
    for (const item of Object.values(value)) freeze(item);
    Object.freeze(value);
  }
  return value;
}
function compileBase(serialized) {
  const { raw, anchor } = JSON.parse(serialized);
  const work = compileLwWork(raw);
  requireAnchor(anchor?.format === 'lw-anchor/v1' && work.openings.length === 1
    && work.library.world.playerEntityId === anchor.player.id
    && !work.library.index.charactersById.has(anchor.player.id), '控制实体');
  // 底本只留在宿主内，不能随普通 work 展开进入模型或前端。
  return Object.freeze(Object.defineProperty({ ...work, anchor: freeze(anchor) }, 'anchorBase', { value: serialized }));
}
export function restoreAnchor(filename) {
  const db = openSqlite(filename, { readOnly: true });
  try {
    const row = db.prepare("SELECT value FROM meta WHERE key='anchorBase'").get();
    requireAnchor(row, '此档没有时间锚点');
    return compileBase(row.value);
  } finally { db.close(); }
}

// plan 是可信作者数据，不是玩家请求。先切再编译，绝不在运行库中保留源世界索引。
export function materializeAnchor(source, plan, { anchorId, actorId = null }) {
  const { raw: src } = loadLwWorkPackage(source);
  const { id, title, version, defaultDifficultyMode } = src.manifest;
  requireAnchor(id === plan.workId && version === plan.version, '来源版本');
  const [cut] = select(plan.anchors, [anchorId]);
  const [opening] = select(src.openings, [cut.openingId]);
  const { time, phase, locationId } = opening;
  requireAnchor(cut.historyId && cut.time === time && cut.locationIds.includes(locationId), '时间或地点');
  const { openingMinuteOfDay } = cut;
  if (openingMinuteOfDay !== undefined) requireAnchor(Number.isInteger(openingMinuteOfDay)
    && openingMinuteOfDay >= 0 && openingMinuteOfDay < 1440, '当地时间');
  const actors = select(src.characters.fixed, Object.keys(cut.positions));
  const controlled = actors.find(c => c.id === actorId);
  const seat = actorId === null ? cut.external : cut.seats?.find(s => s.id === actorId);
  requireAnchor(seat && (actorId === null || (controlled && cut.positions[actorId] === locationId)), '此处不可接管');
  const memories = (seat.memories ?? []).map(({ kind, source, text, at }) => {
    requireAnchor(['experience', 'hearsay', 'judgment'].includes(kind) && source && text && Number.isFinite(at) && at <= time, '个人见闻');
    return { kind, source, text, at };
  });
  const player = controlled ? { id: controlled.id, name: controlled.name, identity: controlled.core.identity, memories }
    : { id: 'player', name: seat.name, identity: seat.identity, memories };
  const recognition = [];
  for (const observer of seat.recognizedBy ?? []) {
    const relation = actors.find(c => c.id === observer)?.tensions?.[actorId];
    requireAnchor(controlled && observer !== actorId && relation, '无观察者关系依据');
    recognition.push({ observer, relation });
  }
  const fixed = actors.filter(c => c !== controlled).map(({ id, name, core, tensions }) => {
    const { identity, anchorA, desireFearB, boundaryF, voiceV, voiceTic, initialCondition } = core;
    const initialLocationId = cut.positions[id];
    requireAnchor(cut.locationIds.includes(initialLocationId), id);
    const relations = {};
    for (const [from, to] of cut.relations ?? []) {
      if (from !== id || to === actorId) continue;
      requireAnchor(Object.hasOwn(cut.positions, to) && tensions?.[to], '人物关系');
      relations[to] = tensions[to];
    }
    return { id, name, tensions: relations, core: { identity, anchorA, desireFearB, boundaryF, voiceV, voiceTic, initialCondition, initialLocationId } };
  });
  const roster = cut.present ?? opening.present;
  requireAnchor(new Set(roster).size === roster.length && roster.every(id => cut.positions[id] === locationId)
    && (!controlled || roster.includes(actorId)), '在场名单');
  const present = roster.filter(id => id !== actorId);
  const locations = select(src.lore.locations, cut.locationIds).map(({ id, name, summary, routes }) => ({
    id, name, summary, routes: (routes ?? []).filter(r => cut.locationIds.includes(r.to)),
  }));
  const entries = select(src.lore.entries, cut.entryIds);
  for (const e of entries) {
    requireAnchor((e.timeWindow?.fromMinute ?? -Infinity) <= time && e.initialVisibility?.scope !== 'player_only'
      && (e.initialVisibility?.actorIds ?? []).every(a => fixed.some(c => c.id === a)), e.id);
  }
  const fields = {};
  for (const key of cut.ledgerKeys) {
    requireAnchor(Object.hasOwn(src.ledger.fields, key), key);
    fields[key] = src.ledger.fields[key];
  }
  const raw = { manifest: { id, title, version, defaultDifficultyMode },
    world: { premise: cut.premise, playerEntityId: player.id },
    openings: [{ id: opening.id, label: cut.label, time, phase, locationId, present, summary: cut.summary }],
    rules: select(src.rules, cut.ruleIds), characters: { fixed }, lore: { locations, entries }, ledger: { fields } };
  const anchor = { format: 'lw-anchor/v1', anchorId, historyId: cut.historyId, sourceVersion: version,
    openingMinuteOfDay, player, recognition, aliases: controlled?.aliases ?? [] };
  return compileBase(JSON.stringify({ raw, anchor }));
}

// v1 作品适配器只接收原始作品并自行编译。仅本次同步建档允许绑定，
// 不把控制元数据塞入作者 JSON，也不凭同名作品或开局认领存档。
const mounting = new AsyncLocalStorage();
export function mountAnchor(work, createAdapter) {
  return mounting.run(work, () => createAdapter(JSON.parse(work.anchorBase).raw));
}
export function bindAnchorCompilation(compiled) {
  const work = mounting.getStore();
  if (!work) return compiled;
  const { anchor, ...expected } = work;
  requireAnchor(isDeepStrictEqual(expected, compiled), '重新编译的底本不一致');
  return work;
}

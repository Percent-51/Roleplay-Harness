import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { importYunyangPlayableEntry } from './source-entry.mjs';
import { copy, ids, keys, text, fail } from '../protocol.mjs';
import { validateWork } from '../work.mjs';
import { createYunyangCityEntry } from './city-entry.mjs';

// One selected heroine plus the original town. No schedule solver or new runtime.
export async function importYunyangCityEdition({ openingLocationId, openingCast = [], lifeEventIds, loadModule = url => import(url.href), ...options }) {
  text(openingLocationId, 'cityEdition.openingLocationId');ids(lifeEventIds, 'cityEdition.lifeEventIds');
  if (!Array.isArray(openingCast)) fail('YUNYANG_CITY_INVALID', 'openingCast须为本次开场配角');
  const placements = new Map();
  for (const placement of openingCast) {
    keys(placement, ['npcId', 'condition'], 'cityEdition.openingCast');text(placement.npcId, 'cast.npcId');text(placement.condition, 'cast.condition');
    if (placements.has(placement.npcId)) fail('YUNYANG_CITY_INVALID', '开场配角不得重复');placements.set(placement.npcId, placement.condition);
  }
  const modules = new Map(), load = url => {
    if (!modules.has(url.href)) modules.set(url.href, Promise.resolve().then(() => loadModule(url)));
    return modules.get(url.href);
  };
  const base = await importYunyangPlayableEntry({ ...options, loadModule: load });
  const [world, voices, social, general] = await Promise.all(['ui/data/world.js', 'data/voices.js', 'data/npcs.js', 'data/canon/general.js']
    .map(relative => load(pathToFileURL(join(options.gameRoot, relative)))));
  for (const id of placements.keys()) if (!social.NPCS.some(row => row.id === id)) fail('YUNYANG_CITY_INVALID', `原城市无此开场配角：${id}`);
  const entry = createYunyangCityEntry(base, { heroineId: options.heroineId,
    city: { openingLocationId, locationIds: world.WORLD.locations.map(row => row.id), lifeEventIds,
      cast: social.NPCS.map(npc => ({ npcId: npc.id, present: placements.has(npc.id),
        locationId: placements.has(npc.id) ? openingLocationId : null,
        condition: placements.get(npc.id) ?? `${npc.role}，有自己的生活安排；原常驻地点不是此刻位置` })) },
    world: world.WORLD, voices: voices.VOICES, npcs: social.NPCS, links: social.HEROINE_NPC_LINKS, general: general.GENERAL_EVENTS });
  const work = copy(entry.work), characters = new Map(work.characters.map(row => [row.id, row]));
  for (const [index, pair] of social.NPC_PAIRS.entries()) {
    text(pair.relation, 'cityEdition.pair.relation');
    if (!characters.has(pair.a) || !characters.has(pair.b) || pair.a === pair.b || !['互相印证', '各说各的'].includes(pair.agree))
      fail('YUNYANG_CITY_INVALID', '原NPC关系须有本城两个端点及已声明理解方式');
    const fact = { id: `city-pair-${index + 1}`, text: `两人的原关系背景：${pair.relation}；不代表本次已经交流或达成一致。`,
      entityIds: [pair.a, pair.b], knownBy: [pair.a, pair.b], visibility: 'restricted', readerVisible: false };
    work.facts.push(fact);characters.get(pair.a).knownFactIds.push(fact.id);characters.get(pair.b).knownFactIds.push(fact.id);
    for (const id of [pair.a, pair.b]) characters.get(id).profile += `\n与${work.entities.find(row => row.id === (id === pair.a ? pair.b : pair.a)).name}的叙事方向：${pair.agree}。允许按本人所知作自己的判断，不要求所有问题同意，也不预造具体争执或证词。`;
  }
  const verified = validateWork(work);entry.workPrograms.validateWork(verified);
  return { work: verified, workPrograms: entry.workPrograms };
}

import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { importYunyangPlayableEntry } from './source-entry.mjs';
import { copy, fail, keys, text, ids } from '../protocol.mjs';
import { validateWork } from '../work.mjs';

const sourceModules = ['ui/data/world.js', 'data/voices.js', 'data/npcs.js', 'data/canon/general.js'];
const bad = message => fail('YUNYANG_CITY_INVALID', message);
const placeId = id => `city-${id}`;

function selection(city) {
  keys(city, ['openingLocationId', 'locationIds', 'cast', 'lifeEventIds'], 'yunyang.city');
  text(city.openingLocationId, 'city.openingLocationId');
  ids(city.locationIds, 'city.locationIds');ids(city.lifeEventIds, 'city.lifeEventIds');
  if (!city.locationIds.includes(city.openingLocationId)) bad('开场地点须在本片段locationIds中');
  if (!Array.isArray(city.cast)) bad('cast须为作者选定的配角数组');
  const seen = new Set();
  for (const row of city.cast) {
    keys(row, ['npcId', 'locationId', 'condition', 'present'], 'city.cast');
    text(row.npcId, 'cast.npcId');text(row.condition, 'cast.condition');
    if (seen.has(row.npcId)) bad('配角不得重复');seen.add(row.npcId);
    if (row.locationId !== null && !city.locationIds.includes(row.locationId)) bad('配角位置须为本片段地点或null');
    if (typeof row.present !== 'boolean' || row.present && row.locationId !== city.openingLocationId) bad('在场配角须确在作者选定的开场地点');
  }
}

/** Static authored projection, not a runtime/city simulator. Source metadata stays outside Work. */
export function createYunyangCityEntry(entry, { heroineId, city, world, voices, npcs, links, general }) {
  selection(city);
  const base = validateWork(entry.work), work = copy(base), actorId = `heroine-${heroineId.toLowerCase()}`;
  const heroine = work.characters.find(row => row.id === actorId);
  if (!heroine) bad('选定女主不属于当前Work');
  const locations = city.locationIds.map(id => {
    const row = world.locations.find(row => row.id === id);
    if (!row) bad(`原城市无此地点：${id}`);return row;
  });
  const selectedNpcs = city.cast.map(placement => {
    const npc = npcs.find(row => row.id === placement.npcId);
    if (!npc) bad(`原城市无此NPC：${placement.npcId}`);return { npc, placement };
  });
  const voice = voices[heroineId];
  if (!voice) bad(`原声线缺少${heroineId}`);
  const life = city.lifeEventIds.map(id => {
    const row = general[id];if (!row) bad(`原生活原则无此ID：${id}`);return row;
  });

  const oldLocationId = base.initial.locationId, openingId = placeId(city.openingLocationId);
  if (base.facts.length || base.characters.length !== 1 || base.schedule.length || base.movement)
    bad('本接头只装配原单女主静态入口，不覆盖已有城市/日程/事实');
  work.entities = work.entities.filter(row => row.id !== oldLocationId);
  work.entities.push(...locations.map(row => ({ id: placeId(row.id), name: row.name, kind: 'place' })));
  heroine.initialState.locationId = openingId;work.initial.locationId = openingId;
  const facts = work.facts;
  const addFact = (id, factText, entityIds, knownBy, visibility = 'restricted') => {
    facts.push({ id, text: factText, entityIds, knownBy, visibility, readerVisible: false });
    for (const id of knownBy) work.characters.find(row => row.id === id).knownFactIds.push(facts.at(-1).id);
  };
  for (const row of locations) {
    text(row.desc, `location:${row.id}.desc`);text(row.hours, `location:${row.id}.hours`);
    addFact(`city-place-${row.id}`, `${row.name}：${row.desc} 通常开放时间：${row.hours}；不据此确定当下营业、在场或进入许可。`, [placeId(row.id)], [], 'public');
  }
  text(voice.tone, 'voice.tone');text(voice.avoid, 'voice.avoid');ids(voice.lines, 'voice.lines');
  heroine.profile += `\n\n原声线：${voice.tone}\n表达边界：${voice.avoid}\n示范措辞（不是已说过的话，也不要求照念）：${voice.lines.join(' / ')}`;
  const route = (world.routes?.[heroineId] ?? []).filter(id => city.locationIds.includes(id));
  if (route.length) heroine.profile += `\n\n通常生活地点：${route.map(id => locations.find(row => row.id === id).name).join('、')}。这是生活倾向，不是今天已走过、正在发生或必须执行的路线。`;

  for (const { npc, placement } of selectedNpcs) {
    for (const field of ['name', 'role', 'speech', 'motive', 'oldPromise', 'hook']) text(npc[field], `npc:${npc.id}.${field}`);
    ids(npc.knows, `npc:${npc.id}.knows`);
    work.entities.push({ id: npc.id, name: npc.name, kind: 'person' });
    work.characters.push({ id: npc.id, profile: `${npc.role}；${npc.age}岁。\n说话方式：${npc.speech}\n生活底子：${npc.hook}\n自己的旧承诺：${npc.oldPromise}`,
      goals: [npc.motive], knownFactIds: [], initialState: { locationId: placement.locationId === null ? null : placeId(placement.locationId), condition: placement.condition } });
    if (placement.present) work.initial.present.push(npc.id);
    npc.knows.forEach((line, index) => addFact(`${npc.id}-knowledge-${index + 1}`, line, [npc.id], [npc.id]));
    const relation = (links[heroineId] ?? []).find(row => row.npc === npc.id);
    if (relation) {
      text(relation.relation, 'npc.relation');text(relation.view, 'npc.view');
      addFact(`${npc.id}-${heroineId}-relation`, `${npc.name}与${work.entities.find(row => row.id === actorId).name}：${relation.relation}`, [npc.id, actorId], [npc.id, actorId]);
      addFact(`${npc.id}-${heroineId}-view`, `${npc.name}本人的看法（属于其判断，不是客观诊断）：${relation.view}`, [npc.id, actorId], [npc.id]);
    }
  }
  for (const row of life) {
    text(row.title, 'life.title');text(row.brief, 'life.brief');work.principles.push(`${row.title}：${row.brief}`);
  }
  work.principles.push('城市资料只给地点与人物的生活底子；未列出的普通人、室内细节、活动与合理去向仍可当场生成并实际采用保存。默认路线、通常营业、示范台词与生活素材不代已经发生的事，已有配角按其本人继续，不用同名路人重建。');
  work.principles.push('人物的knows是其开场已知事实，不是未来永远不能学习的白名单。别人的私有判断不自动共享；亲见、实际送达和后来获知沿原材料链采用。普通邀请不因同事关系或地点合适而自动被接受。');
  const result = validateWork(work);entry.workPrograms.validateWork(result);
  return { work: result, workPrograms: entry.workPrograms };
}

/** Uses the original independent-edition gate; every original URL is loaded once. */
export async function importYunyangCityEntry({ city, loadModule = url => import(url.href), ...options }) {
  selection(city);
  const modules = new Map();
  const load = url => {
    if (!modules.has(url.href)) modules.set(url.href, Promise.resolve().then(() => loadModule(url)));
    return modules.get(url.href);
  };
  const entry = await importYunyangPlayableEntry({ ...options, loadModule: load });
  const data = await Promise.all(sourceModules.map(relative => load(pathToFileURL(join(options.gameRoot, relative)))));
  return createYunyangCityEntry(entry, { heroineId: options.heroineId, city, world: data[0].WORLD, voices: data[1].VOICES,
    npcs: data[2].NPCS, links: data[2].HEROINE_NPC_LINKS, general: data[3].GENERAL_EVENTS });
}

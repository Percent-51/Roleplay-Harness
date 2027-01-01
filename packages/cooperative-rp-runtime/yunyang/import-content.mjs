import { realpath } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { copy, fail, object, text } from '../protocol.mjs';
import { validateWork } from '../work.mjs';

const FORMAT = 'yunyang-independent-content@1';
const modules = {
  heroines: 'data/heroines/index.js', wishes: 'data/wishes/index.js',
  tendencies: 'data/tendencies/index.js', canon: 'data/canon/index.js',
  stateCanon: 'data/canon/state.js', truth: 'data/truth/index.js', openings: 'data/openings.js',
};

function contentError(message) { fail('YUNYANG_CONTENT_INVALID', message); }

export function validateYunyangContent(value) {
  if (!object(value) || value.format !== FORMAT || !Array.isArray(value.characters) || !value.characters.length)
    contentError('须为云养独立版内容包');
  text(value.openingGuidanceGeneral, 'openingGuidanceGeneral');
  const ids = new Set();
  for (const row of value.characters) {
    if (!object(row) || !object(row.heroine)) contentError('缺人物档案');
    const h = row.heroine;
    text(h.id, 'heroine.id'); text(h.name, 'heroine.name'); text(h.profileText, 'heroine.profileText');
    text(h.speech, 'heroine.speech');
    if (ids.has(h.id)) contentError(`重复人物：${h.id}`);
    ids.add(h.id);
    if (!object(h.initial)) contentError(`${h.id} 缺初始人物状态`);
    for (const key of ['location', 'mood', 'current_activity', 'current_desire', 'current_dream'])
      text(h.initial[key], `${h.id}.initial.${key}`);
    if (!object(row.openingGuidance) || !/^([01]\d|2[0-3]):[0-5]\d$/u.test(row.openingGuidance.time))
      contentError(`${h.id} 缺合法开场时钟`);
    text(row.openingGuidance.text, `${h.id}.openingGuidance.text`);
    if (!object(row.wishes) || row.wishes.heroineId !== h.id || !Array.isArray(row.wishes.wishes))
      contentError(`${h.id} 心愿包身份不一致`);
    const wishIds = row.wishes.wishes.map(w => w.id);
    if (wishIds.some(id => typeof id !== 'string' || !id.trim()) || new Set(wishIds).size !== wishIds.length)
      contentError(`${h.id} 心愿ID缺失或重复`);
    if (!object(row.tendency) || row.tendency.heroineId !== h.id || !object(row.canon) || !object(row.truth))
      contentError(`${h.id} 倾向、原作分类或真相素材缺失/身份不一致`);
    if (!object(row.stateCanon)) contentError(`${h.id} 缺状态行为素材`);
    for (const key of ['stamina', 'cost', 'stage', 'ceiling']) text(row.stateCanon[key], `${h.id}.stateCanon.${key}`);
  }
  return copy(value);
}

/** Explicit independent-edition source; injectable module boundary for deterministic tests. */
export async function importYunyangIndependent({ gameRoot, loadModule = url => import(url.href) }) {
  text(gameRoot, 'gameRoot');
  const resolved = await realpath(gameRoot);
  if (basename(resolved) !== 'game' || basename(dirname(resolved)) !== '云养独立版')
    fail('YUNYANG_SOURCE_MISMATCH', '只接受云养独立版/game，不接受云养或其他目录');
  const data = {};
  for (const [key, relative] of Object.entries(modules)) data[key] = await loadModule(pathToFileURL(join(resolved, relative)));
  const roster = data.heroines.HEROINES;
  if (!Array.isArray(roster)) contentError('源数据未导出HEROINES');
  return validateYunyangContent({
    format: FORMAT,
    source: { kind: 'yunyang-independent', gameRoot: resolved, modules: Object.values(modules) },
    openingGuidanceGeneral: data.openings.OPENING_GENERAL,
    characters: roster.map(heroine => ({
      heroine,
      wishes: data.wishes.WISH_PACKS?.[heroine.id],
      tendency: data.tendencies.TENDENCIES?.[heroine.id],
      canon: data.canon.CANON?.[heroine.id],
      stateCanon: data.stateCanon.STATE_CANON?.[heroine.id],
      truth: data.truth.TRUTH_STAGE_BY_HEROINE?.[heroine.id],
      openingGuidance: data.openings.OPENINGS?.[heroine.id],
    })),
  });
}

/** Author material is kept outside facts. This projection enables ordinary play, not phone effects. */
export function createYunyangWork(content, { heroineId, version = '0.1.0-alpha.1', opening, playerOpening }) {
  const bundle = validateYunyangContent(content);
  text(opening, 'opening');
  const row = bundle.characters.find(entry => entry.heroine.id === heroineId);
  if (!row) fail('YUNYANG_HEROINE_UNKNOWN', '内容包中没有选中人物', { heroineId });
  const h = row.heroine, actorId = `heroine-${h.id.toLowerCase()}`, placeId = `opening-${h.id.toLowerCase()}`;
  return validateWork({
    formatVersion: 1, id: `yunyang-independent-${h.id.toLowerCase()}`, version,
    title: `云养独立版｜${h.name}`,
    play: { playerEntityId: 'player', premise: `手机中的匹配对象与现实中的${h.name}有令人困惑的对应。你可以从眼前的普通交流开始验证，也可以暂时离开；她仍有自己的工作、生活和判断。` },
    entities: [
      { id: 'player', name: '玩家', kind: 'person' },
      { id: actorId, name: h.name, kind: 'person' },
      { id: placeId, name: h.initial.location, kind: 'place' },
      { id: 'player-phone', name: '玩家手机', kind: 'object' },
    ],
    characters: [{
      id: actorId, profile: `${h.profileText}\n\n说话方式：${h.speech}`,
      goals: [...new Set([h.initial.current_desire, h.initial.current_dream])], knownFactIds: [],
      initialState: { locationId: placeId, condition: `${h.initial.current_activity}；${h.initial.mood}` },
    }],
    facts: [],
    principles: [
      '人物档案是人物底子；未写的普通人物、地点和行动可以按现实环境合理演绎，不要求预先穷举。心愿、日程倾向与真相场景是素材，不是已经发生的事实。',
      'App具有直接身体/感官、操控行为、潜意识影响三层超自然机制；手机操作只消费已注册程序通道的实际采用结果，没有执行结果不得宣称已施加效应或改变资源。',
      '干预造成现象不等于她知道幕后来源，也不等于她同意、接受礼物或关系升温。普通邀请由本人判断，工作、隐私、身体边界和拒绝仍真实有效。',
      '玩家从自己实际观察和获得的信息形成判断；不替玩家选择行动或锁定真相，不把人物私有档案、未来心愿阶段或作者指导写成玩家已知。',
    ],
    initial: { time: 0, locationId: placeId, present: [actorId], visibleEntityIds: ['player-phone'], summary: opening,
      ...(playerOpening === undefined ? {} : { playerOpening }) },
    schedule: [],
    narrative: { viewpoint: 'player', style: '二人称，正文自然写眼前动作、声音和人物回应。数值由程序与手机显示，不写工程化结算日志；停在玩家可以决定下一步的地方。' },
  });
}

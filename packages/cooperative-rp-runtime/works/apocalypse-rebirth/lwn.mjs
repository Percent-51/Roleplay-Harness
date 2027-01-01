// The card owns the cast, names, geography and turning points. No inference
// about this work belongs in the shared acting or memory code.
import { readFileSync } from 'node:fs';
import { localTime } from '../../lwn/calendar.mjs';
import { isEntryEligible } from '../../setting-library/resolver.mjs';

const read = name => JSON.parse(readFileSync(new URL('../packages/apocalypse/' + name, import.meta.url), 'utf8'));
const seats = 'campus_auditorium';
const stage = 'campus_auditorium:front-row';
const student = 'npc_柳叶叶';
const dorm = 'player_campus_dormitory';
const lobby = 'player_campus_dormitory:entrance';
const roommates = ['npc_旭风', 'npc_赵有才', 'npc_黄志强'];
const title = '末日边缘';
const guide = '按已发生的处境写人、动作与日常，不借未来的结局预告眼前的事。人物有自己的工作、私心和牵挂。'
  + '说得对不等于有证据，帮一个人要考虑自己和同伴的代价。让人能拒绝、反悔、藏私，也能真心互助。'
  + '用眼前能听见、看见的细节写出关系变化，按原作的现代生活、人民币和现实作息写，不反复摆弄同一件东西，不用每段都抛问题。';
const before = '燕海大学迎新晚会所在的这个星期，社会照常运转。没有提前的异常病例或能提前诊断出灾情的检查。'
  + '回忆不是现场。大额采购、求助和传信都要有人愿意，采购和租房受实际现金、现货和存放地点约束，救援和处置要有证据。有人会为利帮忙或利用你。';
const after = '丧尸已在各地同时出现。眼前的幸存者、伤势、储备、路障和去向以本世已发生的事为准。'
  + '危机不会因玩家离校而消失，也不在每次说话时刷新一群敌人。失联不等于死亡。'
  + '食物、净水、药、床位、转运、通信和指挥权有实际代价。校园自救者、住户、警务人员、医院、港口货主和地方部门有各自要保的人、资源和利益。'
  + '按当地真实条件发展求助、封锁、交易、结盟、争夺或隐瞒，消息要有来路。声音和血迹只会引来附近能感知到的丧尸，不让远方敌人全知追踪。掩体和门锁、伤势和负担实有影响，玩家也可能失败、付出代价或丧生。';

// These are the explicitly reviewed slices of the cast's own, present-day
// knowledge. Later plot turns and conditional dossiers stay in the source.
const personal = ['identity', 'anchorA', 'desireFearB', 'boundaryF', 'voiceV', 'voiceTic', 'dailyLoop', 'secretAgenda'];
const withheld = new Set(['npc_乔运良:identity', 'npc_于承飞:anchorA', 'npc_付小存:secretAgenda']);
const ties = new Map([
  ['npc_乔淑华', ['npc_乔萍']], ['npc_乔萍', ['npc_乔淑华']], ['npc_乔运良', ['player']],
  ['npc_于承飞', ['player']], ['npc_姬洛', ['player']], ['npc_宋锦川', ['npc_尹双阳']],
  ['npc_小美', ['player', 'npc_周建国']], ['npc_旭风', ['player', 'npc_黄志强']], ['npc_林莫', ['player']],
  ['npc_柳叶叶', ['player', 'npc_柳江淮']], ['npc_柳江淮', ['player', 'npc_柳叶叶']],
  ['npc_沈修齐', ['player', 'npc_林莫']], ['npc_王定北', ['player', 'npc_荆艳薇']],
  ['npc_周建国', ['player', 'npc_小美']], ['npc_荆艳薇', ['player', 'npc_王定北']],
  ['npc_诺诺', ['player']], ['npc_赵有才', ['player', 'npc_黄志强']],
  ['npc_黄志强', ['player', 'npc_赵有才']], ['npc_黄贺年', ['player']],
]);

// Standing relationships are known before a conversation. A conditional
// tension about someone and their physical presence are different grants.
function sharedBackground(card) {
  const residents = roommates.map(id => card.characters.fixed.find(p => p.id === id).name);
  const dormitory = '故事开始时，四号寝室住的是玩家、' + residents.join('、') + '。';
  const blocks = [];
  const grant = (id, audience, text) => blocks.push({ id, audience, kind: 'material', text });
  grant('room', roommates, dormitory);
  grant('home', 'player', dormitory);
  grant('family', ['npc_乔淑华', 'npc_乔萍', 'npc_诺诺'], '乔淑华是乔萍的母亲，乔萍是诺诺的母亲。');
  grant('siblings', ['npc_乔淑华', 'npc_乔运良', 'npc_乔萍'], '乔运良是乔淑华的哥哥、乔萍的舅舅。');
  grant('father', ['npc_黄贺年', 'npc_黄志强'], '黄贺年是黄志强的父亲。');
  grant('daughter', ['npc_柳江淮', student], '柳江淮是柳叶叶的父亲。');
  grant('couple', ['npc_周建国', 'npc_小美'], '故事开始时，周建国与小美是恋人。');
  grant('partners', ['npc_王定北', 'npc_荆艳薇'], '故事开始时，王定北与荆艳薇是警队搭档。');
  const classmate = '柳叶叶是玩家的同校学妹，两人起初没有私人交情。';
  const teacher = '柳江淮是玩家大一时《食品基因工程》选修课的老师。';
  grant('classmate', [student], classmate);
  grant('teacher', ['npc_柳江淮'], teacher);
  grant('college', 'player', classmate + teacher);
  for (const id of ['player-device', 'player-residence', 'concert-repertoire']) {
    const item = card.lore.entries.find(e => e.id === id);
    const v = item?.initialVisibility;
    const personal = id === 'concert-repertoire';
    if (item?.mode !== 'constant' || (personal
      ? v?.scope !== 'actors' || v.actorIds.length !== 1 || v.actorIds[0] !== student
      : v?.scope !== 'player_only')) throw new Error('LWN_APOCALYPSE_SOURCE');
    grant(id, personal ? [student] : 'player', personal ? item.text : '只说明开局，之后以实际变化为准。' + item.text);
  }
  return blocks;
}

function cast(fixed) {
  const people = new Map(fixed.map(p => [p.id, p]));
  const names = target => target === 'player' ? ['玩家']
    : [...new Set([people.get(target).name, ...people.get(target).aliases])];
  const relations = [];
  for (const [owner, targets] of ties) for (const target of targets) {
    relations.push({ owner, target, names: names(target), text: people.get(owner).tensions[target] });
  }
  const actors = fixed.map(({ id, name }) => ({ id, name }));
  const blocks = [{ id: 'npc_乔运良:present', kind: 'material', audience: ['npc_乔运良'], text: '燕海地方实干重臣' }];
  for (const { id, core } of fixed) for (const field of personal) {
    if (core[field]?.trim() && !withheld.has(id + ':' + field)) {
      blocks.push({ id: id + ':' + field, kind: 'material', audience: [id], text: core[field] });
    }
  }
  return { actors, blocks, relations };
}

function mapOf({ characters, lore }, start) {
  const occupants = Map.groupBy(characters.fixed, p => p.id === student ? stage : p.core.initialLocationId);
  const sites = [];
  const publicRoutes = [];
  const access = (from, to) => publicRoutes.push({ from, to });
  const labels = {
    campus_auditorium: '燕海大学大会堂·观众席', player_campus_dormitory: '四号寝室',
    yanhai_travel_lodging: '城西老街204室门口', yanhai_military_control_hq: '市政大院',
    yanhai_bio_vaccine_institute: '燕海研究所', jingdu_ruins_crater_edge: '京都外环',
    suburban_prison_fortress: '燕海北郊监狱', suburban_controller_factory: '郊外电子厂',
    west_provincial_highway_checkpoint: '城西老省道林场', zhubi_walled_satellite_city: '驻跸市',
    jinmen_nuclear_power_coast: '津门海湾核电站', coastal_airport_supply_island: '民航机场与近海平台',
    campus_stadium_shelter: '燕大体育馆', campus_infirmary_quarantine: '燕大校医院',
  };
  const descriptions = {
    campus_auditorium: '成排折叠椅朝着舞台。观众席的低语传不到台口。',
    player_campus_dormitory: '四号寝室的书桌紧挨着下铺，门外就是走廊。',
    yanhai_military_control_hq: '市政大院门前有值守岗亭。',
    yanhai_bio_vaccine_institute: '研究所访客须在门口登记。',
    suburban_prison_fortress: '高墙围着一座城郊监狱。', suburban_controller_factory: '郊外厂区。',
    yanhai_thermal_power_grid: '热电厂与变电总站。',
    yanhai_residential_enclave: '滨海花园是封闭的高层住宅小区。',
    yanhai_police_substation: '北河区刑警中队与派出所驻地。',
  };
  function site(id, name, description, near, travelMinutes) {
    const present = (occupants.get(id) ?? []).map(p => p.id);
    sites.push({ id, name, description, near, ...(id === dorm && { residents: roommates }),
      ...(travelMinutes && { travelMinutes }), ...(id !== start && present.length && { present }) });
  }
  for (const location of lore.locations) {
    const { id, routes } = location;
    const near = [];
    const travelMinutes = {};
    for (const { to, minutes, access: permission } of routes) {
      if (permission !== 'public' && permission !== 'own_residence') continue;
      near.push(to);
      travelMinutes[to] = minutes;
      if (to === dorm) {
        // The front desk is a public part of the building, not the inside
        // of a shared bedroom. Both routes take the authored travel time.
        near.push(lobby);
        travelMinutes[lobby] = minutes;
        access(id, lobby);
      } else if (permission === 'public') access(id, to);
    }
    if (id === seats) { near.unshift(stage); access(id, stage); }
    if (id === dorm) { near.push(lobby); access(id, lobby); }
    site(id, labels[id] ?? location.name, descriptions[id] ?? location.summary, near, travelMinutes);
  }
  site(lobby, '宿舍楼一层门厅', '门禁闸旁有一间亮着灯的宿管值班室。楼上寝室里的人听不见这里的谈话。', [dorm]);
  site(stage, '燕海大学大会堂·台下前排', '前排挨着台口。', [seats]);
  access(stage, seats);
  return { places: { start, sites }, publicRoutes, present: (occupants.get(start) ?? []).map(p => p.id) };
}

// These are scene constraints, not a projection of the private world book.
// Even a matching place or phase cannot authorise its hidden facts.
function pressures() {
  const water = '不同楼层的供水情况要实地看。不能从楼外听来的消息断定屋里还能放出多少水，进楼也不是取得了整楼的管理权。';
  const food = '后厨的水和食物可能要留给别人。盘点、谈妥、付钱和拿到东西是不同的事。以已经发生的买卖、消耗和补货为准，不凭到店重置库存。';
  const triage = '照正常流程挂号和分诊。诊疗结果要有现场依据，不能凭推测预报将来的事情。';
  const commerce = '货主和商人有自己的账本、风险和家人。能当场核验的消息、合同、现实的抵押或人情才可能换来合作。';
  const home = '宿舍、体育馆和校医院可能有人来投奔。水、进门和夜间值守都要有人负责。开门给谁，谁有资格决定，没谈妥就不会凭空出现统一指挥。';
  const power = '若主电网确已中断，冷藏能维持多久要看供电、燃料、值守和时间。保有库存与支援市区可能彼此冲突。没停电就不倒计时。';
  const command = '若已形成统一调度，原来守现场的人未必乐意交出手上的资源。谁能签字、通报、分配、追责，要看实际组织和各自手里的凭据。';
  const scarcity = '高层住户依赖供水、供电与电梯。一旦真正中断，蓄水和互助随时间改变，并非刚出事就断绝。住户、物业和楼下商户的安全与分配诉求不同。';
  return {
    ordinary: {
      [dorm]: water, [lobby]: water,
      campus_north_wholesale_street: '批量采买看实际现货、付款、店家意愿和运力。进了批发街不代表已经看过谁家的后仓。',
      yanhai_second_hospital: triage, campus_infirmary_quarantine: triage,
      xianmanyuan_restaurant: food,
      yanhai_port_shipyard: commerce, yanhai_financial_tower: commerce,
      yanhai_canned_food_factory: '生产安排取决于原料、排期和谁有权接单。认识厂里的人也未必插得上队。',
      yanhai_police_substation: '警方会核对身份和可查证的事。不要因预言就定罪，也不能因一时不信就抹掉已报过案的事实。',
    },
    emergency: {
      [dorm]: home + water, [lobby]: home + water,
      [seats]: '从座位不一定看得到后台和门外。谁仍在这里要看当时的时间与去向，不把上周散场的人再塞回观众席。',
      campus_stadium_shelter: home, campus_infirmary_quarantine: home,
      campus_north_wholesale_street: '以此地此前实有的货和已做的买卖为准。店主有亲友、熟客、欠条和看店的顾虑，能拒绝征用，不能把已经卖掉的物资补回来。',
      xianmanyuan_restaurant: food + '伤员、店里人和附近的人可能都需要水。有没有人愿意分、留给谁，由实际经手人自己决定。',
      yanhai_travel_lodging: '街上的铺面各有生计。平时开门的店现在未必开，别拿一家的事替整条街下结论。',
      yanhai_police_substation: '有联络的警员得在守辖区、支援和照应亲属之间做选择。制服不等于能调到车、油和人。',
      yanhai_second_hospital: '家属想进去找人，医护得保护急诊和留观空间。亲属口述、实际分诊和院方掌握的情况可能并不一致。',
      yanhai_waterworks_plant: scarcity, yanhai_residential_enclave: scarcity,
      yanhai_thermal_power_grid: power, yanhai_cold_chain_logistics: power,
      yanhai_port_shipyard: commerce + '运力有价，货主、装卸工和等船的人各有想保的东西。',
      yanhai_financial_tower: commerce, yanhai_military_control_hq: command, yanhai_broadcast_telecom_hub: command,
      underground_metro_civil_defense: '幸存者有可能在掩体与隧道之间交换消息和物资。秩序和信任需要时间建立，不能一开始就假定有现成的市场。',
      west_provincial_highway_checkpoint: '如果已经形成哨卡，值守者、求助者和车队各有去留压力。迟到的人可能隐瞒伤势，也可能是能帮上忙的人。',
    },
  };
}

function audienceScene(card, opening) {
  if (opening.id !== 'auditorium-rebirth-eve') return opening.playerOpening;
  const stage = card.lore.entries.find(e => e.id === 'opening_stage');
  if (stage?.initialVisibility.scope !== 'public' || !stage.triggers.locations.includes(opening.locationId)
    || !isEntryEligible({ requires: [], ...stage }, opening).ok
    || stage.text !== '迎新晚会起点，主持人刚报幕，柳叶叶穿淡黄色古风长裙坐在古筝后，即将演奏《轮回》。') {
    throw new Error('LWN_OPENING_CHANGED');
  }
  return '迎新晚会　古筝曲《轮回》　柳叶叶\n\n' + opening.playerOpening;
}

function playerStart(card, opening) {
  if (opening.id !== 'auditorium-rebirth-eve') return opening.playerOpening;
  const memory = card.lore.entries.find(e => e.id === 'player-opening-memory');
  if (memory?.initialVisibility.scope !== 'player_only' || !memory.triggers.locations.includes(opening.locationId)
    || !memory.triggers.phases.includes(opening.phase) || !isEntryEligible({ requires: [], ...memory }, opening).ok) {
    throw new Error('LWN_OPENING_CHANGED');
  }
  return audienceScene(card, opening) + '\n\n' + memory.text;
}

function clock(card, opening) {
  const { ordinary, emergency } = pressures();
  const event = card.lore.entries.find(e => e.id === 'node_outbreak');
  const anchor = card.openings.find(o => o.id === 'auditorium-rebirth-eve');
  const carry = card.actions.find(a => a.id === 'act_lock_five_limb_companions');
  const scene = audienceScene(card, anchor);
  return { time: opening.time, phase: opening.phase, minuteOfDay: 19 * 60, situation: before, local: ordinary,
    events: [{ id: event.id, at: event.timeWindow.fromMinute, phase: event.effects.setPhase,
      onset: '全球在这一刻毫无预兆地同步首爆。约九成易感者在数十分钟内迅速高烧、异化为丧尸。只按周围实际人数、掩护和距离写眼前能感知的后果。独处时不凭空塞人。',
      situation: after, local: emergency }],
    returnPoint: { time: anchor.time, locationId: anchor.locationId, scene,
      awakening: '鼓点猛地敲进耳朵。\n\n' + scene,
      companions: { soloDeaths: carry.requires.ledger.solo_death_count.gte, minuteOfDay: 19 * 60,
        positions: ['头部', '左手', '右手', '左脚', '右脚'] } },
  };
}

function firstWitnesses(card, opening) {
  const id = opening.id;
  if (id === 'auditorium-rebirth-eve' || id === 'lodging-night-knock') {
    const actor = id === 'auditorium-rebirth-eve' ? 'npc_黄志强' : 'npc_周建国';
    return [{ id: 'present', kind: 'opening', audience: [actor], text: audienceScene(card, opening) }];
  }
  const sample = read(id === 'auditorium-novel-prolog' ? 'lwn-auditorium.json' : 'lwn-campus.json');
  const { present, blocks } = sample.source;
  if (blocks[0].text !== opening.playerOpening) throw new Error('LWN_OPENING_CHANGED');
  const shared = sample.openingGrant.slices.map(({ start, end, to }) => ({
    id: 'visible:' + start, kind: 'opening', text: opening.playerOpening.slice(start, end),
    audience: to === 'scene' ? present : to,
  }));
  return [...shared, ...blocks.filter(b => b.kind === 'opening' && Array.isArray(b.audience))];
}

export function apocalypsePreview(openingId = 'auditorium-novel-prolog') {
  const card = read('work.json');
  return openingPack(card, openingId);
}

function openingPack(card, openingId) {
  const opening = card.openings.find(o => o.id === openingId);
  if (card.manifest.id !== 'apocalypse-edge-v3' || card.manifest.version !== '4.0.0' || !opening) {
    throw new Error('LWN_APOCALYPSE_SOURCE');
  }
  const workId = 'lwn-apocalypse-' + opening.id;
  const { actors, blocks, relations } = cast(card.characters.fixed);
  const { places, publicRoutes, present } = mapOf(card, opening.locationId);
  const source = { id: workId, actors, present, places, relations, calendar: clock(card, opening), blocks: [
    { id: 'start', kind: 'opening', audience: 'public', text: playerStart(card, opening) },
    ...firstWitnesses(card, opening), ...sharedBackground(card), ...blocks,
  ] };
  return { workId, title: title + ' · ' + opening.label, source, publicRoutes, writingGuide: guide };
}

// Keep the admitted edition above reproducible for existing saves. These
// are time conditions on an event, not a second unconditional world event.
export function apocalypseCandidate(openingId = 'auditorium-novel-prolog') {
  return stageProgramme(openingId).pack;
}

// Keep the shelf editions byte-for-byte reproducible. Advance one working
// edition separately, with the author's public timing and supply rules.
export function apocalypseNext(openingId = 'auditorium-novel-prolog') {
  const { pack, opening, music, finale, card } = stageProgramme(openingId);
  const stock = card.rules.find(rule => rule.id === 'WD-B01');
  if (stock?.mode !== 'smart' || stock.initialVisibility?.scope !== 'public'
    || !stock.targetRoles.includes('arbiter') || !stock.when?.trim() || !stock.text?.trim()
    || stock.phase || stock.timeWindow || stock.requires?.length) throw new Error('LWN_APOCALYPSE_SOURCE');
  pack.source.stocktake = stock.when + '：' + stock.text;
  const programme = [
    { from: opening.timeWindow.fromMinute, until: opening.timeWindow.toMinute + 1, text: opening.text },
    { from: music.timeWindow.fromMinute, until: finale.timeWindow.fromMinute, text: music.text },
  ];
  pack.source.calendar.sceneWindows = { [seats]: programme, [stage]: programme.map(row => ({ ...row })) };

  // The original minute is relative to the work's epoch, not to the chosen
  // opening. Keep the intent, its map reference and its status in one sentence.
  const siteNames = new Map(pack.source.places.sites.map(site => [site.id, site.name]));
  for (const actor of card.characters.fixed) {
    for (const slot of actor.schedule) {
      const { id, atMinute, intent, locationId } = slot;
      const place = siteNames.get(locationId);
      if (!id || !Number.isSafeInteger(atMinute) || atMinute < 0 || !intent?.trim() || !place
        || Object.keys(slot).some(key => !['id', 'atMinute', 'intent', 'locationId'].includes(key))) {
        throw new Error('LWN_APOCALYPSE_SOURCE');
      }
      const { day, time } = localTime(pack.source.calendar, atMinute);
      pack.source.blocks.push({ id: 'plan:' + id, kind: 'material', audience: [actor.id],
        text: `开局时你原定第${day}日 ${time} ${intent}（关联地点：${place}，不限定去向；只此一次，可以改主意，不是承诺或已发生的事）。` });
    }
  }

  // The work describes routes from the whole building. Once the private
  // room and public foyer are separate, guests still need a way out.
  const entrance = pack.source.places.sites.find(site => site.id === lobby);
  const building = card.lore.locations.find(location => location.id === dorm);
  const exits = building.routes.filter(route => route.access === 'public');
  entrance.travelMinutes = Object.fromEntries(exits.map(({ to, minutes }) => [to, minutes]));
  for (const { to } of exits) {
    entrance.near.push(to);
    pack.publicRoutes.push({ from: lobby, to });
  }
  return pack;
}

function stageProgramme(openingId) {
  const card = read('work.json');
  const pack = openingPack(card, openingId);
  const independent = card.rules.find(rule => rule.id === 'RULE_CORE_AUTONOMY');
  if (independent?.mode !== 'constant' || independent.initialVisibility.scope !== 'public'
    || !independent.targetRoles.includes('actor') || independent.requires?.length || independent.when
    || independent.phase || independent.timeWindow) throw new Error('LWN_APOCALYPSE_SOURCE');
  pack.source.blocks.push({ id: independent.id, kind: 'material', audience: 'cast', text: independent.text });
  const { calendar, places } = pack.source;
  const programme = ['opening_stage', 'concert_in_progress', 'evt_liu_concert_finished']
    .map(id => card.lore.entries.find(entry => entry.id === id));
  const [opening, music, finale] = programme;
  if (!programme.every(entry => entry?.mode === 'conditional' && entry.initialVisibility.scope === 'public'
      && entry.triggers.locations.includes(seats))
    || opening.timeWindow.fromMinute !== 0 || opening.timeWindow.toMinute !== 1
    || music.timeWindow.fromMinute !== 2 || finale.timeWindow.fromMinute !== 20
    || !opening.blocks.includes(finale.id) || !music.blocks.includes(finale.id)
    || finale.family !== 'event_node' || !finale.once || calendar.minuteOfDay !== 19 * 60) {
    throw new Error('LWN_OPENING_CHANGED');
  }
  for (const site of places.sites) {
    if (site.id !== seats && site.id !== stage) continue;
    site.description += '迎新晚会当天，古筝曲《轮回》19:00 报幕，最早 19:02 开演，19:20 前不会正常谢幕。节目时间不代表已经演完。';
    calendar.local[site.id] = '开场日若仍在报幕或演奏，保安、人流与舞台备用供电能挡住干扰。按实际尝试写现场阻力，没发生的事不要预告。'
      + '若已在场听完整首再离开，注意演奏经过的时间。离席、叫好或谈论谢幕都不等于听到了最后一个音。';
  }
  return { pack, opening, music, finale, card };
}

import { fitsContent } from './continuity.mjs';
import { exchangeByline } from './experience.mjs';
import { introductionPage, latestSignatures } from './theatre-acquaintances.mjs';
import { makeRoom } from './memory.mjs';
import { requireLwn } from './work.mjs';

// A first draft is one way of writing the moment, not a second witness.
// In works with a clock, use this same editing turn to decide the order of
// events. Do not ask the model to both dramatise and ratify its own draft.
export const timeSinceReading = beforeDeparture => 'clock 是上次对表的时刻，day 从零起。'
  + (beforeDeparture ? 'measuredAt 这一楼只算到出发前。只核正文里此后真正走过的时间，不重算出发前的事或整段路。' : 'measuredAt 及以前已算过。')
  + '先看此后实际过了多久，别只看最后一句。'
  + '人没挪地方也会过时间。边聊边做事、等候、过夜后才开口或动身，先用 elapse 走到这一刻，后面的话和路仍能接着办。跨日优先报当地终点。'
  + '短动作可以在同一分钟内；计划、回忆、传言和未确认的交接不算。';
const firstLook = '把 inputText 接在眼下的场景里。只看这一次正在发生什么，不重演开场。'
  + '若在和人说话或等他作决定，只把他能感知的原话用原生调用交给他；不要把选项写进正文，也别替他说。'
  + '认准对象：上次开口的人不一定是这次问的人。有人正在向新面孔搭话，不要把话送给旁边的熟人。'
  + '若先走过一段时间或到了另一处，先处理这一步，不替同伴同意。不需他人回应的日常、环境和初遇，直接按作品笔法写正文。';
const editMoment = beforeDeparture => '根据正式现场与 inputText，先处理玩家此刻真正做的第一件事。draft 若有，只是未发表的写法，不是发生过的事。'
  + timeSinceReading(beforeDeparture) + '先落脚再过夜，先办抵达。'
  + '已在别处用 arrive，仍在路上用 depart，来路和旧地址以原页为准。不要为提到的地名移动。同行人自己决定。'
  + '已有来往的人要说话、验收或作选择，交本人，不抄 draft 的回答。在场用 handoff 选本人编号或 guest:署名楼，同听用 address。初次交接才用 guest 引出现他的原页。仅摘他能感知的 inputText 原文。'
  + '有这些事，直接用一项原生调用，不附正文、不写标签。否则只写玩家自己的动作、环境或初遇，不替刚才接话的人继续说话做事。';

const editFront = '此刻只决定下一步由谁接手。inputText 是玩家的原话。draft 是另一种未发生的写法，不是刚才的经历。'
  + '如果其中有熟人的台词、答应或拒绝、递出东西、带路或别的自主行动，不润色、不复述。把当事人能听见或看到的玩家原文交给本人。'
  + '在场一人用 handoff，几个人同听用 address。已亲自回答过的人，从本人署名的页找回。尚未见到的人不能从草稿获得听权。'
  + '若玩家实际离开或到达，先处理实际移动。所有交接或移动只从 inputText 取原文，不从 draft 取。'
  + '若仅需环境、玩家自己的动作或偶遇新人，才直接交最终正文。别替刚才接话的人接着行动，不解释判断。';
const editActor = '这是你未发表的旅行段落。按自己意愿和亲眼看到的行动完成表演。拒绝、尚未动身、仍在原地就直接交正文。'
  + '已经同行离开原地、双方已到、自己离开接触范围，分别用实际开放的工具。不能只凭草稿让玩家跟你走。';

// On a second look, keep the player's attempts and the places they reached.
// Words supplied by scenery cannot establish a meeting, a refusal or a deed.
// Only pass a private copy: the store and the original reader keep every line.
export function omitUnconfirmedStories(view) {
  let changed = false;
  for (const pages of [view.history, view.recalledHistory]) {
    if (!pages) continue;
    for (const row of pages) {
      if (!row.unconfirmed || !Object.hasOwn(row, 'story')) continue;
      delete row.story;
      changed = true;
    }
  }
  return changed;
}

export function forSceneReview(packet, budget) {
  const view = JSON.parse(packet.messages[0].content);
  if (!omitUnconfirmedStories(view)) return packet;
  const content = JSON.stringify(view);
  const system = packet.system + 'unconfirmed 只保留当时的尝试和脚下的地点，不证明人到了、听到了、开口或答应了。';
  const review = { ...packet, messages: [{ role: 'user', content }] };
  if (fitsContent({ ...packet, system }, content, budget)) review.system = system;
  return review;
}

export function sceneReferences(body) {
  const pinned = new Set(body.apart?.map(person => person.leftAt ?? person.unconfirmedAt));
  for (const n of body.historySearch?.turnNumbers ?? []) pinned.add(n);
  for (const n of body.previousVisit ?? []) pinned.add(n);
  for (const person of body.approaching ?? []) pinned.add(person.invitedAt);
  for (const person of body.familiar ?? []) pinned.add(person.spokeAt);
  if (body.arrivedWith) pinned.add(body.arrivedWith);
  for (const ref of body.arrivedTogether ?? []) pinned.add(Number(ref.slice('guest:'.length).split('.')[0]));
  return pinned;
}

export function fitScene(page, departure, candidate, exchangeTurn) {
  const pinned = sceneReferences(page);
  if (exchangeTurn) pinned.add(exchangeTurn);
  const reply = page.history.findLast(row => row.guestReply);
  if (reply) pinned.add(reply.turnNumber);
  let offer;
  function fit(history) {
    const next = candidate(history);
    if (next) offer = next;
    return !!next;
  }
  if (!fit(page.history)) makeRoom(page.history, departure, fit, pinned);
  return offer;
}

function participationReferences({ previousVisit, ...page }, cast) {
  const pinned = sceneReferences(page);
  for (const { id } of page.contacts) pinned.add(cast.actors[id]?.lwnLastExchange);
  // A later phone call gives us a voice but not a place. Keep both addresses.
  const pages = [...page.history, ...(page.recalledHistory ?? [])];
  for (const person of latestSignatures(pages).values()) pinned.add(person.turnNumber);
  if (pages.some(row => row.via)) {
    for (const person of latestSignatures(pages.filter(row => !row.via)).values()) pinned.add(person.turnNumber);
  }
  // Keep a continuous view from each cited encounter to the end of the
  // last visit. Without a reference, leave that visit intact.
  if (previousVisit) {
    const start = previousVisit.findIndex(n => pinned.has(n));
    for (let i = Math.max(0, start); i < previousVisit.length; i++) pinned.add(previousVisit[i]);
  }
  pinned.add(cast.revisitTurn);
  for (const n of cast.laterReplies) pinned.add(n);
  pinned.add(page.history.findLast(introductionPage)?.turnNumber);
  return pinned;
}

export function offerParticipation(packet, page, system, tools, budget, cast) {
  let offer;
  function fit(history) {
    const view = { ...page, history };
    if (page.previousVisit && history !== page.history) {
      const visible = new Set([...history, ...(page.recalledHistory ?? [])].map(row => row.turnNumber));
      view.previousVisit = page.previousVisit.slice(page.previousVisit.findLastIndex(n => !visible.has(n)) + 1);
    }
    const candidate = JSON.stringify(view);
    if (!fitsContent({ ...packet, tools, system }, candidate, budget)) return false;
    offer = candidate;
    return true;
  }
  if (!fit(page.history) && !makeRoom(page.history, cast.departure, fit, participationReferences(page, cast))) return;
  Object.assign(packet, { tools, system });
  return offer;
}

// A joint arrival can outlive the speech that led to it. The known speaker's
// last visible page is an address, not a claim that they are still nearby.
export function offerCompany(packet, content, travellers, address, budget, cast) {
  const view = JSON.parse(content);
  const pages = [...view.history, ...(view.recalledHistory ?? [])];
  const replies = pages.filter(row => row.guestReply);
  const joint = pages.some(row => row.voices);
  if (!replies.length && !joint) return content;
  const latest = latestSignatures(pages);
  const people = (travellers ?? []).map(p => latest.get(exchangeByline(p.origin))).filter(Boolean);
  const tools = packet.tools.some(t => t.name === 'address') ? packet.tools : [...packet.tools, address];
  const system = packet.system + (people.length ? 'arrivedWith 或 arrivedTogether 是这次曾一同到来的人；看后续再判断谁还在。' : '')
    + (joint ? '合演页 voices 是按表演次序的署名，voiceOrigins 与 firstExchange 对应。用 guest:8.2 等指回本人，不把提到的人当发言者。' : '');
  const page = { ...view };
  if (people.length === 1 && people[0].ref === 'guest:' + people[0].turnNumber) page.arrivedWith = people[0].turnNumber;
  else if (people.length) page.arrivedTogether = people.map(p => p.ref);
  return offerParticipation(packet, page, system, tools, budget, cast) ?? content;
}

// Keep a draft in its writer's own view. The reader of any resulting handoff
// is built afresh from the original input and signed sources, not this packet.
export function continuityEdit(packet, draft, budget, departureTurn, exchangeTurn) {
  const body = JSON.parse(packet.messages[0].content);
  const timed = body.clock && packet.tools.some(t => t.name === 'elapse');
  const editing = { ...packet, tools: packet.tools.filter(t => t.name !== 'search_history'),
    system: draft === undefined && packet.role === 'player' ? firstLook + (timed ? timeSinceReading(body.measuredBeforeDeparture) : '')
      : timed ? editMoment(body.measuredBeforeDeparture) : packet.role === 'player' ? editFront + packet.system : packet.system + editActor };
  function fit(history) {
    const content = JSON.stringify(packet.role === 'player' ? { draft, ...body, history } : { ...body, history, draft });
    if (!fitsContent(editing, content, budget)) return false;
    editing.messages = [{ role: 'user', content }];
    return true;
  }
  if (fit(body.history)) return editing;
  const pinned = sceneReferences(body);
  if (exchangeTurn) pinned.add(exchangeTurn);
  if (makeRoom(body.history, departureTurn, fit, pinned)) return editing;
  // An unpublished draft can go. Losing the only address for a real
  // exchange would instead turn a person's decision into narration.
  if (exchangeTurn && draft) return { ...packet, tools: editing.tools };
  // A large first draft must not crowd out actual input or grant a second
  // action. A fresh take is prose only, still in the original reader's view.
  const clean = { ...packet, system: packet.role === 'player'
    ? '只在 place 写玩家眼前的自然正文，不换场，不替独立人物答话，不替玩家作重要决定。'
    : '以 self 身份接住 current，写自己眼前的言行，不换场，不代答。', tools: [] };
  requireLwn(fitsContent(clean, clean.messages[0].content, budget), 'LWN_BUDGET');
  return clean;
}

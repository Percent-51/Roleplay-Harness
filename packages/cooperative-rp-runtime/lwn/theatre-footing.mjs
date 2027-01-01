import { isDeepStrictEqual } from 'node:util';
import { fitsContent } from './continuity.mjs';
import { makeRoom } from './memory.mjs';
import { sceneReferences } from './scene-continuity.mjs';
import { contactSource, checkSource, exchangeByline, passengersOf, playerHistory, witnessSite } from './experience.mjs';
import { signedProjection } from './encounter.mjs';
import { checkGuestReceipt } from './guest-witness.mjs';
import { priorTraveller } from './theatre-company.mjs';
import { contactFor, guestAddress, guestReferences, latestSignatures, personalDelivery } from './theatre-acquaintances.mjs';
import { familiarAt } from './theatre-guest.mjs';
import { playerReceipt } from './player-memory.mjs';
import { routeInView } from './theatre-journey.mjs';
import { checkOldSign, findFormerStop } from './theatre-revisit.mjs';
import { requireLwn } from './work.mjs';

// The route identifies people; the current player view supplies their
// addresses. A later conversation can change a byline, not the journey.
function possibleTravellers(stage, page) {
  const together = new Set();
  if (stage.road) {
    const { travellers, invited, followed } = stage.routeProof;
    for (const p of travellers) together.add(exchangeByline(p.origin));
    for (const p of invited) if (followed?.includes(p.id)) together.add(exchangeByline(p.origin));
  }
  const last = page.history.at(-1);
  const people = new Set();
  for (const [id, { ref, turnNumber }] of latestSignatures([...page.history, ...(page.recalledHistory ?? [])])) {
    if (together.has(id) || !last.via && turnNumber === last.turnNumber) people.add(ref);
  }
  return people;
}

// A handoff at a stop is not the movement that got the player there. The
// original input remains intact and has no listeners until the next beat.
export function offerFooting(packet, content, state, stage, { budget, store, work }, branchId, tool) {
  if (!state.turn || !packet.tools.some(t => t.name === 'arrive')) return;
  const page = JSON.parse(content);
  const latest = page.history.at(-1);
  if (latest?.turnNumber !== state.turn || latest.unconfirmed || !latest.story?.trim()) return;
  const people = page.contacts.filter(({ id }) => state.actors[id].lwnLastExchange === state.turn
    || stage.road && (stage.arrival.companion === id || stage.arrival.companions?.includes(id))).map(p => p.id);
  const travellers = possibleTravellers(stage, page);
  people.push(...travellers);
  const alone = !stage.road && !people.length;
  if (alone && (latest.guestReply || !ownScene(previousPage(store, work, branchId, state), state))) return;
  const word = { type: 'string', minLength: 1 };
  const at = tool('at_stop', '此前已经走到了，眼下是在那里办事、见人或歇脚。只定脚下地点。这一步正要跨进去，用 arrive 选终点，不先停在门外。arrivalOptions 只是可去的原址，真回到那里才用编号，alone 只限玩家自己。同类不等于同一处。新地点只写简短称呼。重访才填 from，指向那次实际停留的楼，别填来路。'
    + (people.length ? '仍在身边或上一页先到这里等你的人列入 companions，让各人自行确认；他们不会因此听见这句话。' : '')
    + (travellers.size ? '找熟人用他最近的可见署名。' : ''),
  { place: word, from: word, ...(people.length && { companions: { type: 'array', minItems: 1, uniqueItems: true,
    items: { ...word, enum: people } } }) }, ['place']);
  const system = '先看脚下：上一页和玩家眼前的事都表明人已在另一处，但 place 还没跟上，先用 at_stop 接到实地。'
    + (alone ? '依据必须是上一页玩家自己选的行动和实际到了的现场。这次仍在那里才能接上，不能凭旁白替玩家迈出那一步。' : '')
    + '只写眼前可辨认的地点，不带私下的约定、称呼或来历。不要从提议、打算、沿途所见或未发表稿猜到站。还在原处或路上就照常接戏。' + packet.system;
  const tools = [at, ...packet.tools];
  function fit(history) {
    const candidate = history === page.history ? content : JSON.stringify({ ...page, history });
    if (!fitsContent({ ...packet, system, tools }, candidate, budget)) return false;
    content = candidate;
    return true;
  }
  if (fit(page.history) || stage.road && makeRoom(page.history, stage.arrival.turnNumber, fit, sceneReferences(page))) {
    Object.assign(packet, { system, tools });
    return content;
  }
}

// Repeating the label in the actual view cannot establish another visit.
// Never drop a reference, proposed companion or addressee to get this case.
export function restatedPlace(work, state, part) {
  if (part.name !== 'at_stop' || !part.playerContent || part.delivery || part.wait || state.lwnStop?.inTransit
    || Object.keys(part.args).length !== 1) return false;
  const here = work.authoredSite?.(state.locationId)?.name ?? state.lwnPlace;
  return !!here && part.args.place === here && JSON.parse(part.playerContent).place === here;
}

// A location qualifier describes the setting of ONE delivery, not a second
// instruction to send, move or impersonate anyone. Nothing has run yet.
export function situatedDelivery(choices, packet, unique) {
  const [scene, choice] = choices;
  if (scene.name !== 'at_stop') return;
  const message = personalDelivery(choice, packet.messages[0].content);
  if (message.unconfirmed || message.args.via !== undefined) return { unconfirmed: true };
  requireLwn(choices.length === 2 && !scene.text.trim() && ['handoff', 'address', 'guest'].includes(message.name)
    && message.args.toward === undefined && (message.name === 'guest' || message.args.from === undefined), 'LWN_INCOMPLETE');
  const { contacts, inputText, history, recalledHistory = [] } = JSON.parse(packet.messages[0].content);
  const { actorId, speakers = [], listeners = [], excerpt } = message.args;
  if (!unique(inputText, excerpt)) return { unconfirmed: true };
  const ids = message.name === 'handoff' ? [actorId] : [...speakers, ...listeners];
  const available = new Set(contacts.map(p => p.id));
  if (message.name === 'address') {
    for (const row of [...history, ...recalledHistory]) {
      for (const from of guestReferences(row)) available.add('guest:' + from);
    }
  }
  if (message.name !== 'guest' && (!ids.length || new Set(ids).size !== ids.length
    || ids.some(id => !available.has(id)))) return { unconfirmed: true };
  return { ...scene, delivery: { message, ids } };
}

// When the name is NOT common knowledge, don't send that name or the
// unseparated line to the whole party. The writer can recognise a physical
// stop in the player's view; it gives no one the words used to discuss it.
export async function locateOnRoad({ work, budget }, state, stage, part, perform, tool, party) {
  const front = part.frontView;
  const { companions, locationId } = part.args;
  if (!stage.road || !front?.tools.some(t => t.name === 'at_stop') || !locationId?.trim()
    || locationId === state.lwnPlace || work.reservedSite(locationId) || locationId.includes('\0')
    || !locationId.isWellFormed() || !companions.length || new Set(companions).size !== companions.length) return;
  const view = JSON.parse(part.playerContent);
  const visible = [...view.history, ...(view.recalledHistory ?? [])];
  const { arrival } = stage;
  if (!party.every(id => arrival.companion === id || arrival.companions?.includes(id))
    || party.length !== companions.length
    || visible.some(row => row.place === locationId)
    || !visible.some(row => row.turnNumber > arrival.turnNumber && !row.unconfirmed && row.story.includes(locationId))) return;
  delete view.draft;
  const content = JSON.stringify(view);
  const option = tool('at_stop', '眼前已经身处的新地方，只写公开看得见的样子，不用私下传过的名字。',
    { place: { type: 'string', minLength: 1 } });
  const check = { ...front, tools: [option], messages: [{ role: 'user', content }],
    system: '你们正在同一段路上。沿路曾经提到的地方未必就是脚下。只看实际走到哪一步。'
      + '若此刻确实已经到一处新地方，在那里坐下、歇脚或办事，用 at_stop 指认实地。不要摘话、续写或替同行者表态。'
      + '只是提议、遥指、经过、仍在路上、拿不准或还要玩家另做选择，直接写沿途所见，留给玩家继续。' };
  if (!fitsContent(check, content, budget)) return;
  const choice = await perform(check, true);
  if (choice.name === 'at_stop') return { ...choice, args: { ...choice.args, companions }, playerContent: content };
  if (choice.text?.trim()) return choice;
}

function previousPage(store, work, branchId, state) {
  const n = state.turn;
  const turn = store.readTurnByNumber({ branchId, turnNumber: n });
  requireLwn(turn?.turnId && turn.branchId === branchId && turn.turnNumber === n && !turn.hiddenFromContext
    && Number.isSafeInteger(turn.revision) && turn.trace?.lwn?.binding?.experiment === 'preview', 'LWN_STALE_SOURCE');
  checkSource(turn, work);
  const receipt = playerReceipt(turn.inputText, turn.narrativeText);
  requireLwn(isDeepStrictEqual(store.trustedStatements(turn).filter(r => r.actorId === receipt.actorId), [receipt]), 'LWN_STALE_SOURCE');
  return turn;
}

// A fully published player scene can show the threshold before the next
// question. It cannot establish anyone else's whereabouts or testimony.
function ownView(previous, before, page) {
  return page.origin === 'story' && page.author === 'player' && page.kind === 'performance'
    && !page.unresolvedContact && !page.public && !page.receivers.length && page.locationId === before.locationId
    && !page.transition && !page.destinationId && !page.address && !page.circle
    && page.start === 0 && page.end === previous.narrativeText.length;
}

function ownScene(previous, before) {
  const { sources } = previous.trace.lwn;
  return sources.length === 1 && ownView(previous, before, sources[0]);
}

// On the first page of a walk, the departure itself precedes the view.
// Keep it as evidence of the route, never as part of the view to publish.
function soloRoadView(previous, before, stage) {
  if (!stage.road || stage.arrival.companion || stage.arrival.companions?.length || stage.waiting.length) return false;
  if (before.turn > stage.arrival.turnNumber) return ownScene(previous, before);
  const { sources } = previous.trace.lwn;
  const [edge, page] = sources;
  return sources.length === 2 && isDeepStrictEqual(edge, stage.routeProof.edge)
    && edge.origin === 'input' && edge.kind === 'action' && !edge.interrupted && !edge.receivers.length
    && ownView(previous, before, page);
}

// The player can point at a door without having to name the shop again.
// Only their own published view on this very walk can supply the setting.
export function roadsideScene({ store, work }, { state, branchId }, stage, part) {
  if (!stage.road || stage.arrival.companion || stage.arrival.companions?.length || stage.waiting.length
    || !part.frontView?.tools.some(t => t.name === 'at_stop')) return;
  const page = JSON.parse(part.playerContent);
  const latest = page.history.at(-1);
  if (latest?.turnNumber !== state.turn || latest.unconfirmed || latest.via || latest.guestReply
    || page.contacts.length || state.turn <= stage.arrival.turnNumber) return;
  const previous = previousPage(store, work, branchId, state);
  if (!ownScene(previous, state)) return;
  requireLwn(isDeepStrictEqual(playerHistory(previous), latest), 'LWN_STALE_SOURCE');
  return latest;
}

// A recent exchange can establish contact, but not over a remote channel.
function lastHere(turn, before, id) {
  const data = turn.trace.lwn;
  return !contactSource(data.sources).remote && witnessSite(data, id, before.locationId) === before.locationId
    && data.sources.some(s => s.origin === 'story' && s.kind === 'performance' && s.author === id
      && s.receivers.includes(id) && s.transition !== 'leave');
}

function mayAsk(turn, before, id, road) {
  if (!before.present.includes(id) || before.actors[id]?.locationId !== before.locationId) return false;
  if (road && (road.edge.withActor === id || road.edge.withActors?.includes(id) || road.followed?.includes(id))) return true;
  return before.actors[id].lwnLastExchange === before.turn && lastHere(turn, before, id);
}

function previousParticipants(turn, before) {
  return before.present.some(id => mayAsk(turn, before, id)) || turn.trace.lwn.sources.some(s => guestAddress(s.author)
    && contactFor(turn.trace.lwn, s.author) && lastHere(turn, before, s.author));
}

function directView(store, work, turn, id) {
  const current = signedProjection(store, turn, work, id);
  requireLwn(isDeepStrictEqual(store.trustedStatements(turn).filter(r => r.actorId === id),
    [{ actorId: id, perceptionOnly: true, perceptions: current }]), 'LWN_STALE_SOURCE');
  return current;
}

// A guide may have got there before the player. Only the part the guide
// actually performed on the previous page can establish where they waited.
function lastPerformance(turn, id, current) {
  const pages = turn.trace.lwn.sources.filter(s => s.origin === 'story' && s.author === id
    && s.kind === 'performance' && s.transition !== 'leave' && s.receivers.includes(id));
  if (pages.length !== 1) return;
  const { start, end } = pages[0];
  const text = turn.narrativeText.slice(start, end);
  if (text.trim() && current.some(p => p.author === id && p.relation === 'own'
    && p.kind === 'performance' && p.excerpt === text)) return text;
}

// Compare two player-visible facts, not the guide's private answer. A
// reference to an address is not proof of contact across a door or a turn.
async function sameStop(ports, page, stop, previousPerformance, signal, tool, selectOnly) {
  const content = JSON.stringify({ previousPerformance, inputText: page.inputText, stop,
    clock: page.clock, elapsedMinutes: page.elapsedMinutes });
  const packet = { role: 'player', signal, maxTokens: ports.budget.maxTokens,
    system: '只辨认地点。previousPerformance 是玩家上次看见此人的一段。只有这人上一页已经走到并停在 stop，玩家现在也确已到同一处、彼此能接触时才用 at_stop。'
      + '门里门外、分岔、只说去处、还在路上、已离开或不确定都答未确认。不要代演或说话。',
    tools: [tool('at_stop', '玩家已走到此人上一页实际停下的同一处。', {})], messages: [{ role: 'user', content }] };
  return fitsContent(packet, content, ports.budget) && (await selectOnly(packet))?.name === 'at_stop';
}

// The anchor is a map permission, not the destination of every trip off
// the map. Compare the player's real first view, never a proposed draft or
// the answer from someone deciding whether to come along.
async function compareStartingPoint({ work, budget }, stage, page, option, { signal, tool, selectOnly }) {
  const { history, recalledHistory = [], departure, inputText } = page;
  const before = stage.arrival.turnNumber;
  const packet = { role: 'player', signal, maxTokens: budget.maxTokens,
    system: '只核脚下：opening 是最初到 start 这一处时所见。地图上有此地，不代表沿路每处相似的地方都是它。'
      + '按已发表的来路、正在做的事和 inputText，真回到了出发之初的原址才用 start 的编号；'
      + '折回沿途曾落脚的另一处，用当时已有 place 的楼号。只是同类、还没抵达或不确定就答未确认。别代人选择或写正文。',
    tools: [tool('at_stop', '确认这是同一处。ref 只选 start 的编号或本次旅程开始前曾停留的楼号。',
      { ref: { type: 'string', minLength: 1 } })] };
  let content;
  const accept = rows => {
    const body = JSON.stringify({ start: option, opening: work.openingText, history: rows, recalledHistory, departure, inputText,
      clock: page.clock, elapsedMinutes: page.elapsedMinutes });
    if (!fitsContent(packet, body, budget)) return false;
    content = body;
    return true;
  };
  if (!accept(history) && !makeRoom(history, before, accept, sceneReferences(page))) return;
  const selected = await selectOnly({ ...packet, messages: [{ role: 'user', content }] });
  if (selected?.name !== 'at_stop') return;
  const { ref } = selected.args;
  const seen = JSON.parse(content);
  const old = [...seen.history, ...seen.recalledHistory].find(row => row.turnNumber > 0 && row.turnNumber < before
    && row.place && !row.via && !row.unconfirmed && String(row.turnNumber) === ref);
  if (ref === option.locationId) return old ? undefined : stage.footing(ref, undefined, content);
  if (old) return stage.footing(old.place, ref, content);
}

// A roadside page can describe the right shop without being a receipt for
// that shop. The writer, not the spelling, identifies a previous visit.
async function recogniseFooting(ports, stage, part, page, helpers) {
  const { budget, work } = ports;
  const { signal, tool, selectOnly } = helpers;
  const { place, from } = part.args;
  const visible = [...page.history, ...(page.recalledHistory ?? [])];
  const old = visible.filter(row => row.turnNumber > 0 && row.place === place);
  if (from !== undefined && old.some(row => String(row.turnNumber) === from)) {
    return stage.footing(place, from, part.playerContent);
  }
  // Stopping to speak to someone outside does not revoke a route that
  // the player can use alone. It does not admit the other person either.
  const matches = page.arrivalOptions.filter(o => o.locationId === place || o.name === place);
  if (matches.length > 1) return { unconfirmed: true };
  const options = matches.filter(o => o.together || o.alone && !part.args.companions?.length);
  const walkingIn = !stage.road && from === undefined && !part.delivery && !part.args.companions?.length && !old.length
    && options.some(o => o.locationId !== place || work.authoredSite?.(o.locationId)?.residents);
  if (!stage.road && !walkingIn && matches.some(o => o.alone)) return;
  if (options.length === 1) {
    const [option] = options;
    const home = work.opening.locationId;
    const row = visible.find(p => String(p.turnNumber) === from);
    if (row && !row.place && stage.arrivedAt(row, option.locationId)) {
      return stage.footing(option.locationId, undefined, part.playerContent);
    }
    const origin = stage.road && stage.routeProof.edge.locationId;
    if (from === undefined && option.locationId === home && origin && origin !== home
      && !work.authoredSite?.(origin) && !visible.some(p => p.turnNumber === 0)) {
      return await compareStartingPoint(ports, stage, page, option, helpers) ?? { unconfirmed: true };
    }
    if (from === undefined && part.wait && !walkingIn && !old.length) {
      return stage.footing(option.locationId, undefined, part.playerContent);
    }
  }
  // A shop can be named for its keeper today and for its street yesterday.
  // The previous conversation is a lead on the stop, not proof of the
  // keeper's presence. An unrelated destination keeps its own identity.
  const message = part.delivery?.message;
  const alone = stage.road && !stage.arrival.companion && !stage.arrival.companions?.length && !part.args.companions?.length;
  if (alone && !message && from === undefined && !old.length && !options.length && !work.reservedSite(place)) {
    const decided = await checkOldSign(ports, stage, part, page, helpers);
    if (decided) return decided;
  }
  if (alone && !message && from !== undefined && !old.length && !options.length && !work.reservedSite(place)
    && visible.some(row => String(row.turnNumber) === from && row.turnNumber >= stage.arrival.turnNumber
      && !row.place && !row.via && !row.unconfirmed && !row.guestReply)) {
    return findFormerStop(ports, stage, part, page, helpers);
  }
  const visit = alone && from === undefined && !old.length && !options.length && !work.reservedSite(place) && message?.name === 'guest'
    && visible.find(row => String(row.turnNumber) === message.args.from && row.guestReply && row.place && !row.via);
  if (visit) {
    const { draft, ...published } = page;
    const content = JSON.stringify({ ...published, checkPlace: place, previousMeeting: { turnNumber: visit.turnNumber, place: visit.place } });
    const packet = { role: 'player', signal, maxTokens: budget.maxTokens,
      system: '用已经走过的路和 inputText 辨认脚下的 checkPlace，不猜谁在场。若已回到 previousMeeting 那一处，虽换了叫法也用 at_stop。'
        + '若确已停在另外的新地方，就用 new_place。只是找人、尚在途中、没法认清就答未确认。不写正文。',
      tools: [tool('at_stop', '确认是原址。', {}), tool('new_place', '确定已到另一处新地点。', {})],
      messages: [{ role: 'user', content }] };
    if (!fitsContent(packet, content, budget)) return;
    const choice = await selectOnly(packet);
    if (choice?.name === 'at_stop') return stage.footing(visit.place, message.args.from, part.playerContent);
    if (choice?.name !== 'new_place') return;
  }
  const home = !part.wait && stage.road && from === undefined && options.some(o => work.authoredSite?.(o.locationId)?.residents);
  if (!walkingIn && !home && from === undefined && !old.length && !options.some(o => o.name === place && o.locationId !== place)) {
    return stage.footing(place, undefined, part.playerContent);
  }
  if (!stage.road && !walkingIn) return;
  const cited = from !== undefined && visible.find(row => String(row.turnNumber) === from);
  if (alone && !message && from !== undefined && !cited && !old.length && !options.length
    && !work.reservedSite(place) && from.trim() && from.isWellFormed() && !/^\d+$/u.test(from)) {
    // A written address cannot be dereferenced as a page. Ask from the
    // actual route instead; no authority comes from the rejected claim.
    const first = page.history.find(row => row.turnNumber > 0);
    const leads = [...stage.earlierStops(place, Math.min(stage.arrival.turnNumber, first.turnNumber))];
    return await findFormerStop(ports, stage, part, page, helpers, { leads }) ?? { unconfirmed: true };
  }
  if (from !== undefined && !cited) {
    // A page cannot be guessed. Continue only with the independent current
    // footing question below, never carrying people or a message along.
    if (part.delivery || part.args.companions || !options.length || !routeInView(stage, page, place)) return;
  }
  // A narrower description need not be another stop. In this case only
  // the cited pre-journey visit is eligible, never a similarly named site.
  const alias = !old.length && !options.length;
  if (alias && (!cited?.place || cited.turnNumber <= 0 || cited.turnNumber >= stage.arrival.turnNumber
    || cited.unconfirmed || cited.via || work.reservedSite(place))) return;
  const { draft, ...published } = page;
  const choices = alias ? [from] : old.filter(row => !row.via && !row.unconfirmed).map(row => String(row.turnNumber));
  const refs = [...new Set([...choices, ...options.map(o => o.locationId)])];
  if (!refs.length) return { unconfirmed: true };
  const fresh = alone && !message && from === undefined && !options.length && !work.reservedSite(place);
  const history = page.history.filter(p => p.turnNumber > 0);
  const named = !alias && !options.length && !refs.includes(place) && history.every((row, i) => row.turnNumber === i + 1);
  if (named) refs.push(place);
  const content = JSON.stringify({ ...published, checkPlace: place,
    ...(alias && { previousVisit: { turnNumber: cited.turnNumber, place: cited.place } }) });
  const tools = [tool('at_stop', '明确回到原址。' + (choices.length ? '选曾停留的楼号。' : '')
    + (named ? '历次同名都是同一处，也可选地名。' : '')
    + (options.length ? '作者地点选 arrivalOptions 中的编号。' : ''), { ref: { type: 'string', enum: refs } })];
  if (fresh) tools.push(tool('new_place', '确实已经到另一处同名的新地方。', {}));
  const packet = { role: 'player', signal, maxTokens: budget.maxTokens,
    system: '只核脚下的位置。checkPlace 是待辨认的地方。结合已发表的来路，看实际做了 inputText 这一步后脚下在哪里。'
      + '上一页没到，这一步也可以到。人物邀请、猜测或替玩家声称进去了，不是玩家的选择。若有 elapsedMinutes，这段时间已经过去，但时间够走不说明人已到。确实到了那里才指认原址。'
      + (alias ? 'previousVisit 是当初的地点。叫法虽不同，确实是同一个落脚处才选该页；同一条街的别家不算。' : '')
      + '只看见招牌、在门外等、还打算去或不确定，直接答未确认。不得从谁可能在场猜位置，不写故事。',
    tools,
    messages: [{ role: 'user', content }] };
  if (!fitsContent(packet, content, budget)) {
    // Listing all eligible pages is a convenience, not a window requirement.
    tools[0].parameters.properties.ref = { type: 'string', minLength: 1 };
    if (!fitsContent(packet, content, budget)) return { unconfirmed: true };
  }
  const choice = await selectOnly(packet);
  if (fresh && choice?.name === 'new_place') return stage.footing(place, undefined, part.playerContent);
  if (choice?.name !== 'at_stop') return { unconfirmed: true };
  let { ref } = choice.args;
  if (named && ref === place) ref = stage.singleAddress(old);
  const earlier = choices.includes(ref);
  const known = options.some(o => o.locationId === ref);
  if (earlier === known) return { unconfirmed: true };
  return earlier ? stage.footing(alias ? cited.place : place, ref, part.playerContent) : stage.footing(ref, undefined, part.playerContent);
}

export async function takeFooting(ports, branch, state, stage, part, helpers) {
  const { write, tool, selectOnly, signal } = helpers;
  const { store, work } = ports;
  const { place } = part.args;
  const { branchId, state: before } = branch;
  const page = JSON.parse(part.playerContent);
  // The proposal predates the time check. A later wait at the destination
  // is still only a proposal; never borrow that time to finish this walk.
  if (helpers.now) {
    page.clock = helpers.now.clock;
    page.sceneNow = helpers.now.sceneNow;
    page.elapsedMinutes = helpers.now.elapsedMinutes;
  }
  const walking = possibleTravellers(stage, page);
  const message = part.delivery?.message;
  const sameGuest = message?.name === 'guest' && walking.has('guest:' + message.args.from);
  const companions = part.args.companions ?? (sameGuest ? ['guest:' + message.args.from] : part.delivery?.ids ?? []);
  if (!place.trim() || place !== place.trim() || place === state.lwnPlace || !place.isWellFormed()
    || place.includes('\0') || place === '途中' || new Set(companions).size !== companions.length) return;
  const pageIds = new Set(page.contacts.map(p => p.id));
  const previous = previousPage(store, work, branchId, before);
  const latest = playerHistory(previous);
  if (!isDeepStrictEqual(latest, page.history.at(-1)) || !latest.story?.trim() || latest.unconfirmed) return;
  const playerOnly = ownScene(previous, before);
  const scene = !stage.road && playerOnly;
  if (!stage.road && !scene && !previousParticipants(previous, before)) return;
  const fellows = new Map(), people = new Set();
  for (const ref of companions) {
    if (guestAddress(ref)) {
      const fellow = familiarAt(ports, branch, part.playerContent, ref.slice('guest:'.length), before.locationId);
      if (!fellow || fellow.departure || people.has(fellow.meeting.id)
        || !eligibleTraveller(before, stage.routeProof, previous, fellow.meeting, fellow.prior)) return;
      people.add(fellow.meeting.id);
      fellows.set(ref, fellow);
    } else if (!pageIds.has(ref) || !mayAsk(previous, before, ref, stage.routeProof)) return;
  }
  const used = new Map();
  function verify() {
    for (const fellow of fellows.values()) fellow.verify();
    const original = previousPage(store, work, branchId, before);
    requireLwn(isDeepStrictEqual(original, previous), 'LWN_STALE_SOURCE');
    for (const [id, view] of used) requireLwn(isDeepStrictEqual(directView(store, work, original, id), view), 'LWN_STALE_SOURCE');
  }
  const target = await recogniseFooting(ports, stage, part, page, helpers);
  if (target?.unconfirmed && message && !companions.length && !pageIds.size && soloRoadView(previous, before, stage)) {
    return { unconfirmed: true, attempt: message.args.excerpt, lastView: latest.story, verify };
  }
  if (!target || target.unconfirmed) return target;
  if (target.revisit?.via && (message || companions.length)) return;
  const party = companions.map(ref => fellows.get(ref)?.meeting.id ?? ref);
  if (!stage.admitFooting(target, party)) return;
  const present = [], arrivedFirst = [];
  const crossing = helpers.arriveOnFoot(target, part.wait);
  if (crossing) return { ...crossing, verify };
  for (const ref of companions) {
    const traveller = fellows.get(ref);
    const id = traveller ? traveller.meeting.id : ref;
    const last = traveller ? traveller.prior : before.actors[id].lwnLastWitness;
    const current = last === before.turn ? directView(store, work, previous, id) : [];
    if (current.length) used.set(id, current);
    verify();
    const performance = lastPerformance(previous, id, current);
    const together = stage.road && (stage.arrival.companion === id || stage.arrival.companions?.includes(id));
    const reply = await write(id, '你是 self。只按自己的亲历和意愿决定你接下来怎么走，不知道别人后来做了什么。'
      + (together ? '你之前已和同伴一起动身。这一段可以陪他走到底，也可以自己停下、先走或改主意。' : '')
      + '若你一路走在同伴身边，到了他停步的地方，用 arrive_together。只指路、路过、另有打算、已离开或拿不准，就答没确认。不与人对话。',
    [tool('arrive_together', '我已经和同伴一起到了这一站。', {})],
    { self: { id, name: work.nameOf(id) }, current, ...(traveller && { firstMeeting: traveller.firstMeeting }) },
    { whereabouts: { footing: true, unseenStep: together && playerOnly && !message, alreadyThere: !!performance }, traveller });
    verify();
    if (reply.name === 'arrive_together') present.push(id);
    if (reply.name === 'at_place' && performance
      && await sameStop(ports, page, target.destination, performance, signal, tool, selectOnly)) {
      verify();
      present.push(id);
      arrivedFirst.push(id);
    }
  }
  const edge = stage.arrive({ origin: 'arrival', author: 'player', kind: 'action', locationId: before.locationId,
    public: false, receivers: present, afterPage: before.turn }, target, present.length ? present : undefined);
  if (scene) edge.sceneRevision = previous.revision;
  if (arrivedFirst.length) edge.arrivedFirst = arrivedFirst;
  const passengers = [...fellows.values()].filter(p => present.includes(p.meeting.id))
    .map(p => ({ ...p.meeting, lastMove: before.turn + 1 }));
  if (passengers.length === 1) edge.passenger = passengers[0];
  else if (passengers.length) edge.passengers = passengers;
  return { edge, verify };
}

function eligibleTraveller(before, road, previous, person, prior) {
  if (road && (road.edge.withActor === person.id || road.edge.withActors?.includes(person.id))
    && person.lastMove === road.stop.arrival && prior >= road.stop.arrival) return true;
  if (road?.followed?.includes(person.id) && person.lastMove > road.stop.arrival && prior >= person.lastMove) return true;
  return prior === before.turn && lastHere(previous, before, person.id);
}

function verifyPassenger(store, work, turn, before, road, passenger) {
  const { id } = passenger;
  const { prior, ref } = priorTraveller(store, work, turn, before, passenger);
  requireLwn(passenger.lastMove === turn.turnNumber && eligibleTraveller(before, road, prior, ref, prior.turnNumber),
    'LWN_STALE_SOURCE');
  checkGuestReceipt(turn.trace.lwn, passenger, turn.trace.lwn.sources[0].destinationId);
  directView(store, work, turn, id);
}

export function verifyFooting(store, work, turn, before, after, road) {
  const [edge, ...local] = turn.trace.lwn.sources;
  const previous = previousPage(store, work, turn.branchId, before);
  const members = edge.withActors ?? [];
  const passengers = passengersOf(edge);
  for (const id of edge.arrivedFirst ?? []) {
    requireLwn(lastPerformance(previous, id, directView(store, work, previous, id)), 'LWN_STALE_SOURCE');
  }
  requireLwn(work.experiment === 'preview' && edge.afterPage === before.turn && edge.kind === 'action'
    && previous.narrativeText.trim() && !playerHistory(previous).unconfirmed
    && (edge.sceneRevision === undefined ? road || previousParticipants(previous, before)
      : !road && !members.length && previous.revision === edge.sceneRevision && ownScene(previous, before))
    && !edge.inTransit && !edge.withActor && !edge.roadFrom && !edge.storyPlace && !edge.original
    && (!edge.revisit?.via || road && !members.length && !before.present.length && !road.edge.withActor
      && !road.edge.withActors?.length && !road.followed?.length && !road.waiting?.length)
    && isDeepStrictEqual(passengers.map(p => p.id), members.filter(guestAddress))
    && isDeepStrictEqual(edge.receivers, members) && new Set(members).size === members.length
    && local.every(s => s.origin !== 'arrival' && (!s.locationId || s.locationId === after.locationId
      || s.origin === 'whereabouts' || s.origin === 'apart')),
  'LWN_STALE_SOURCE');
  for (const id of members) {
    if (guestAddress(id)) {
      verifyPassenger(store, work, turn, before, road, passengers.find(p => p.id === id));
      continue;
    }
    const person = after.actors[id];
    const left = local.some(s => s.author === id && s.transition === 'leave' && s.destinationId === null);
    requireLwn(mayAsk(previous, before, id, road) && person?.lwnLastWitness === turn.turnNumber
      && (left ? person.locationId === null && !after.present.includes(id)
        : person.locationId === after.locationId && after.present.includes(id)), 'LWN_STALE_SOURCE');
    directView(store, work, turn, id);
  }
  return { id: previous.turnId, revision: previous.revision, input: previous.inputText, story: previous.narrativeText };
}

// This is the same person's private decision, never an invitation to read
// what was said at the destination. Only the fresh, unmixed answer can bind.
export async function confirmFooting(packet, answer, travelling, budget, perform) {
  const { proposal, text } = answer;
  if (!proposal && !(travelling && !answer.name && text?.trim())) return answer;
  const tools = proposal ? packet.tools.filter(t => t.name === proposal) : packet.tools;
  const original = packet.messages[0].content;
  const content = proposal ? original : JSON.stringify({ ...JSON.parse(original), ownDraft: text });
  const review = { ...packet, tools, messages: [{ role: 'user', content }],
    system: packet.system + (proposal
      ? '刚才的表态没有生效。只按你的经历重新确认这件事。'
      : 'ownDraft 是你私下刚写的动作，不会发表。只确认你在那段话里究竟有没有随同伴走到落脚处。还在移动、分开、等待或没有写到绝不算。')
      + '确实到了只用原生选项，不附文字。没到或不确定就答未确认。' };
  if (!fitsContent(review, content, budget)) return { unusable: true };
  return perform(review, { privateConfirmation: true });
}

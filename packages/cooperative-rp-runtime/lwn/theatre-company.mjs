import { isDeepStrictEqual } from 'node:util';
import { fitsContent } from './continuity.mjs';
import { signedProjection } from './encounter.mjs';
import { contactSource, checkSource, projectSources, witnessSite } from './experience.mjs';
import { checkCompany, contactFor, guestAddress } from './theatre-acquaintances.mjs';
import { checkGuestReceipt, guestPointer } from './guest-witness.mjs';
import { validPortrait } from './theatre-portraits.mjs';
import { verifyWhileAway } from './theatre-interval.mjs';
import { performanceGap } from './outside.mjs';
import { verifyAgreedWalk } from './theatre-visit.mjs';
import { requireLwn } from './work.mjs';

const role = '你是 self。current 是你眼前直接感知的言行。只写你自己的反应，不替玩家或其他人决定。'
  + '同行只确认你自己，不安排其他人跟来或在目的地等候。拒绝、没跟上或留下就直接写自己的言行，不要替旁人回答。'
  + '没有可见回应才用 silence。';

export function canAsk(work, state, ids, guests) {
  if (work.experiment !== 'preview' || !Array.isArray(ids) || !ids.length || new Set(ids).size !== ids.length) return false;
  const present = new Set(state.present);
  return ids.every(id => {
    const person = guests?.get(id);
    return person ? person.meeting.id === id && person.prior && !person.departure
      : present.has(id) && work.nameOf(id) && state.actors[id]?.locationId === state.locationId;
  });
}

// This is a continuation of an actual shared departure, not another way to
// approach someone at the destination or to infer a listener from the prose.
export function sharedRoad(state, stage, id) {
  const { arrival } = stage;
  return state.lwnStop?.inTransit && arrival?.turnNumber === state.lwnStop.arrival
    && (arrival.companion === id || arrival.companions?.includes(id));
}

// Keep the proposed performance in the actor's own view. The player side
// has to identify an actual arrival independently from the shared action.
export async function confirmLanding(front, excerpt, stage, budget, perform, tool, viewer, identify) {
  const view = JSON.parse(front.messages[0].content);
  const arrivalOptions = identify ? [] : view.arrivalOptions.filter(option => option.together);
  const content = JSON.stringify({ ...view, arrivalOptions, crossing: excerpt });
  const packet = { ...front, messages: [{ role: 'user', content }],
    system: '只判断玩家此刻的原输入。crossing 是同路人所见的原句，不是已到场的证据。'
      + '玩家确实到达且这段言行也体现了到达，才选刚抵达的一站，不越过门口直达下一处。'
      + '只是邀请、途中、等人、想去、谈论别处、没把握或仍未到就直接写未到。',
    tools: [tool('arrive', identify ? '只选 crossing 里实际到达的新地点原名。旧址、只打算去或不确定都不选。' : '选 arrivalOptions 中的 locationId。即兴停靠只能用 crossing 中实际到达的地点原文。',
      { locationId: { type: 'string', minLength: 1 } })] };
  if (!fitsContent(packet, content, budget)) return;
  const answer = await perform(packet, true);
  if (answer.name !== 'arrive') return;
  const { locationId } = answer.args;
  if (identify) return identify(locationId);
  if (!arrivalOptions.some(p => p.locationId === locationId) && !excerpt.includes(locationId)) return;
  return stage.select(locationId, excerpt, true, undefined, undefined, [viewer]);
}

// Choosing to speak and deciding to leave are independent. A speaker can
// propose walking together, but only the original player view can say that
// the player chose to go. No draft or private actor context crosses over.
export function conversationJourney({ work, budget }, request, stage, part, group, selectOnly, tool, resumeTravel) {
  const state = request.contact.nextState;
  const { speakers } = group;
  if (!part.frontView || group.listeners.length || !canAsk(work, state, speakers, group.guests)) return;
  const road = !!state.lwnStop?.inTransit;
  const invitedAt = state.time;
  if (road && !speakers.every(id => sharedRoad(state, stage, id))) return;
  const step = road ? 'arrive_together' : 'go_along';
  const script = { performance: { type: 'string', minLength: 1 } };
  const act = tool(step, road
    ? '你已和身边的人一起抵达当前话里说的那一站，才写你此刻的言行。仍在走就不选。'
    : '你们确已边走边说、你已跟着对方离开原处，才交自己的完整言行。约好、提议、等人或独自先走不算。', script);
  let started = false, declined = false, target, trip;
  async function confirm() {
    if (started || declined) return started;
    const { excerpt } = part.args;
    const original = JSON.parse(part.frontView.messages[0].content);
    const content = JSON.stringify({ ...original, shared: excerpt });
    const packet = { ...part.frontView, messages: [{ role: 'user', content }],
      system: '只根据 inputText、此前现场和当面说的 shared，判断玩家自己实际走到哪一步。不猜别人是否跟来。'
        + (road ? '玩家已到达 shared 里说的那一站，才确认到达。还在路上、只是谈到终点都不算。'
          : '若玩家这次确实已经和身边的人一起离开原处才确认。邀约、选路线、让别人先走和仍在原处都不算。')
        + '不确定直接写未确认，不写故事。',
      tools: [road ? tool('arrive', '抵达 shared 当中的那一站。填同行可达的地点编号或其中的新地点原名。',
        { locationId: { type: 'string', minLength: 1 } }) : tool('depart', '玩家确已和身边的人一起动身。', {})] };
    if (fitsContent(packet, content, budget)) {
      const reply = await selectOnly(packet);
      if (road && reply?.name === 'arrive') {
        const { locationId } = reply.args;
        const option = original.arrivalOptions.find(p => p.locationId === locationId);
        if (option ? option.together && excerpt.includes(option.name) : excerpt.includes(locationId)) {
          target = stage.select(locationId, excerpt, true, undefined, undefined, speakers);
        }
        trip = resumeTravel(target);
        started = !!target && !trip?.interrupted;
      } else started = reply?.name === 'depart';
    }
    declined = !started;
    return started;
  }
  return { step, confirm, get started() { return started; },
    offer(packet, content) {
      if (declined) return;
      const tools = [...packet.tools, act];
      if (fitsContent({ ...packet, tools }, content, budget)) packet.tools = tools;
    },
    finish(sources) {
      const joined = sources.filter(row => row.transition === 'accompany');
      if (!joined.length) return;
      const ids = joined.map(row => row.author);
      if (trip) request.passage = trip.complete();
      sources[0] = target ? stage.arrive(sources[0], target, ids) : stage.depart(sources[0], ids);
      if (request.passage) recordInvitation(state, sources[0], invitedAt);
      for (const row of joined) row.destinationId = sources[0].destinationId;
    } };
}

export function journeyClock(journey) {
  if (journey?.interrupted) return '这一拍只演到出发，toward 仍是方向，不写到站。';
  return journey?.arrival ? 'clock 是出门前的钟，只有你也一起到达，才按 ifArrived 的时刻接戏。' : '';
}

// No intermediate reply changes another person's view or the stage. Even a
// traveller who goes first cannot sign for someone who has yet to answer.
export async function travelInCompany({ work }, request, stage, input, group, target, write, tool, journey) {
  const state = request.contact.nextState;
  const { speakers: companions, guests } = group;
  if (guests.size) request.guestCircle = guests;
  const { locationId, time: invitedAt } = state;
  const invite = { ...input, circle: true, address: companions, receivers: companions };
  const landing = target && !journey?.interrupted;
  const join = landing ? 'arrive_together' : 'go_along';
  const description = landing ? '确已随玩家一起抵达 toward，交出本人的完整表演。还在途中不算。'
    : state.lwnWalk ? '你确实和玩家继续走了这一段，才写自己沿途的言行。不要写到站。'
      : '确已随玩家一起动身，交出本人的完整表演。写到路上，不写抵达。';
  const instruction = role + (state.lwnWalk && journey?.interrupted ? '你仍在路上，toward 是方向，不代表已抵达。' : journeyClock(journey));
  const tools = [tool('silence', '没有可见回应。', {}),
    tool(join, description, { performance: { type: 'string', minLength: 1 } })];
  const replies = [], joined = [], missing = [];
  let text = '';
  for (const id of companions) {
    const current = projectSources([invite], id, request.inputText, '', work);
    const visitor = guests.get(id);
    const self = { id, name: work.nameOf(id) };
    const details = { self, current, ...(visitor && { firstMeeting: visitor.firstMeeting }),
      ...(target && { toward: target.destination }), ...(journey?.arrival && { ifArrived: journey.arrival }) };
    const reply = await write(id, instruction, tools, details, { company: true, onlySpeaker: companions.length === 1 });
    if (reply.name === 'silence') continue;
    const together = reply.name === join;
    const performance = together ? reply.args.performance : reply.text;
    if (reply.unusable || !performance?.trim() || !performance.isWellFormed()) {
      missing.push(id);
      continue;
    }
    text += performanceGap(text, performance);
    const start = text.length;
    text += performance;
    replies.push({ origin: 'story', author: id, kind: 'performance', public: false, receivers: [id],
      locationId, start, end: text.length, ...(together && { transition: 'accompany' }) });
    if (together) joined.push(id);
  }
  if (missing.length) {
    requireLwn(text, 'LWN_DELIVERY');
    request.missingReplies = missing;
  }
  let edge = invite;
  if (joined.length) {
    edge = landing ? stage.arrive(invite, target, joined) : stage.depart(invite, joined, target?.destinationId);
    for (const row of replies) if (row.transition) row.destinationId = edge.destinationId;
    if (!journey?.interrupted && (journey || request.passage)) recordInvitation(state, edge, invitedAt);
  }
  return { text, sources: [edge, ...replies], status: text ? 'completed' : 'silent' };
}

// A cut can precede the invitation, follow it, or do both. The final
// clock alone cannot date the receipt of someone who stayed behind.
function recordInvitation(state, edge, invitedAt) {
  if (edge.receivers.length === edge.withActors.length) return;
  edge.invitedAt = invitedAt;
  state.lwnPrevious.invitedAt = invitedAt;
}

export function verifiedInvitationAt(work, page, snapshot) {
  const { sources: [edge], passage } = page.trace.lwn;
  const crossing = snapshot.lwnPrevious;
  const at = crossing?.turnNumber === page.turnNumber ? crossing.invitedAt : undefined;
  if (at === undefined && edge?.invitedAt === undefined) return;
  requireLwn(work.calendar && Number.isSafeInteger(at) && at === edge?.invitedAt && !edge.interrupted
    && crossing.sourceIndex === 0 && snapshot.lwnClockAt === page.turnNumber
    && Number.isSafeInteger(passage?.from) && passage.from >= 0 && passage.from <= at
    && Number.isSafeInteger(passage.to) && passage.from < passage.to && at <= passage.to
    && passage.to === snapshot.time, 'LWN_STALE_SOURCE');
  checkSource(page, work);
  const { invited, joined } = checkCompany(page.trace.lwn, snapshot.locationId);
  requireLwn(invited.length > joined.length, 'LWN_STALE_SOURCE');
  return at;
}

// Re-open the last personal receipt on the near side. A person can be in
// the story yet unable to hear: a remote call, a name or a player's own
// destination is not a witness to having made this journey.
export function priorTraveller(store, work, turn, before, person) {
  const { branchId, turnNumber } = turn;
  const { id } = person;
  const point = guestPointer(store, branchId, person, turnNumber - 1);
  requireLwn(point.prior && !work.nameOf(id) && person.origin?.grantTurn <= point.prior
    && validPortrait(person, n => store.readTurnByNumber({ branchId, turnNumber: n }))
    && guestPointer(store, branchId, person, turnNumber).prior === turnNumber, 'LWN_STALE_SOURCE');
  const key = { branchId, turnNumber: point.prior };
  const prior = store.readTurnByNumber(key);
  const snapshot = store.readTurnState(key);
  requireLwn(prior?.branchId === branchId && prior.turnNumber === point.prior && !prior.hiddenFromContext
    && snapshot?.workId === work.revision && snapshot.turn === point.prior, 'LWN_STALE_SOURCE');
  checkSource(prior, work);
  const data = prior.trace.lwn;
  const ref = contactFor(data, id);
  requireLwn(ref?.turnNumber === person.turnNumber && isDeepStrictEqual(ref.origin, person.origin)
    && witnessSite(data, id, snapshot.locationId) === before.locationId && !contactSource(data.sources).remote?.departed
    && !data.sources.some(row => row.author === id && (row.transition === 'leave' || row.fromExit)), 'LWN_STALE_SOURCE');
  checkGuestReceipt(data, ref, snapshot.locationId);
  verifyWhileAway(store, work, prior, id);
  const perceptions = signedProjection(store, prior, work, id);
  requireLwn(isDeepStrictEqual(store.trustedStatements(prior).filter(r => r.actorId === id),
    [{ actorId: id, perceptionOnly: true, perceptions }]), 'LWN_STALE_SOURCE');
  return { prior, ref };
}

export function verifyCompanyCrossing(store, work, turn, before, after, signed) {
  const lwn = turn.trace.lwn;
  const { invited, joined, waiting } = checkCompany(lwn, after.locationId);
  const travelling = new Set(joined);
  const guests = new Map(lwn.guestContacts?.map(p => [p.id, p]));
  const receipts = new Map();
  for (const row of signed) {
    requireLwn(!receipts.has(row.actorId), 'LWN_STALE_SOURCE');
    receipts.set(row.actorId, row);
  }
  const present = new Set(after.present);
  requireLwn(isDeepStrictEqual(signed.filter(row => work.nameOf(row.actorId) || guestAddress(row.actorId))
    .map(row => row.actorId), invited), 'LWN_STALE_SOURCE');
  for (const id of invited) {
    const together = travelling.has(id);
    const member = guests.get(id);
    if (member) {
      const { ref } = priorTraveller(store, work, turn, before, member);
      requireLwn(member.lastMove === (together ? turn.turnNumber : ref.lastMove), 'LWN_STALE_SOURCE');
    } else {
      requireLwn(before.present.includes(id) && before.actors[id]?.locationId === before.locationId
        && after.actors[id]?.lwnLastWitness === turn.turnNumber
        && after.actors[id]?.locationId === (together ? after.locationId : before.locationId)
        && present.has(id) === together, 'LWN_STALE_SOURCE');
    }
    const perceptions = signedProjection(store, turn, work, id);
    requireLwn(isDeepStrictEqual(receipts.get(id), { actorId: id, perceptionOnly: true, perceptions }), 'LWN_STALE_SOURCE');
  }
  return waiting;
}

// A delayed traveller's receipt belongs to the later conversation. Never
// rewrite the original departure, or infer a journey from a shared name.
export function continuingRoad(store, work, branch, road, state) {
  if (state.lwnCaughtUp === undefined) return road;
  const { branchId } = branch;
  const stop = road?.stop;
  const listeners = road?.farewell?.[0].receivers;
  const eligible = road?.waiting ?? listeners;
  const arrival = state.lwnPrevious?.turnNumber;
  const location = state.locationId;
  requireLwn(arrival && road?.edge.destinationId === location && isDeepStrictEqual(stop, state.lwnStop) && eligible?.length
    && Array.isArray(state.lwnCaughtUp) && state.lwnCaughtUp.length, 'LWN_STALE_SOURCE');
  const waiting = new Set(eligible);
  const heard = new Set();
  const receipts = [];
  let previous = arrival;
  for (const turnNumber of state.lwnCaughtUp) {
    requireLwn(Number.isSafeInteger(turnNumber) && turnNumber > previous && turnNumber <= state.turn, 'LWN_STALE_SOURCE');
    const key = { branchId, turnNumber };
    const turn = store.readTurnByNumber(key);
    const before = store.readTurnState({ branchId, turnNumber: turnNumber - 1 });
    const after = store.readTurnState(key);
    requireLwn(turn?.branchId === branchId && turn.turnNumber === turnNumber && !turn.hiddenFromContext && turn.turnId
      && Number.isSafeInteger(turn.revision) && turn.trace?.lwn?.binding?.experiment === 'preview'
      && before?.workId === work.revision && before.turn === turnNumber - 1 && after?.workId === work.revision && after.turn === turnNumber
      && isDeepStrictEqual(before.lwnStop, stop) && isDeepStrictEqual(after.lwnStop, stop)
      && before.locationId === location && after.locationId === location
      && before.lwnPrevious?.turnNumber === arrival && after.lwnPrevious?.turnNumber === arrival
      && (before.lwnCaughtUp?.at(-1) ?? arrival) === previous && after.lwnCaughtUp?.at(-1) === turnNumber,
    'LWN_STALE_SOURCE');
    checkSource(turn, work);
    const [input] = turn.trace.lwn.sources;
    requireLwn(input?.origin === 'input' && input.author === 'player' && input.locationId === location
      && !input.destinationId && !input.public && input.caughtUp?.from === arrival
      && Array.isArray(input.caughtUp.ids) && input.caughtUp.ids.length, 'LWN_STALE_SOURCE');
    const signed = store.trustedStatements(turn);
    const members = [];
    for (const id of input.caughtUp.ids) {
      requireLwn(waiting.has(id) && !heard.has(id) && input.receivers.includes(id), 'LWN_STALE_SOURCE');
      const invited = road.invited.find(member => member.id === id);
      if (listeners) {
        requireLwn(stop?.inTransit && input.caughtUp.ids.length === 1 && input.receivers.length === 1
          && !input.remote && !input.circle && !input.metAgain, 'LWN_STALE_SOURCE');
        verifyAgreedWalk({ store, work }, { ...branch, state: before }, id, invited, input.caughtUp.agreement);
      } else requireLwn(input.caughtUp.agreement === undefined, 'LWN_STALE_SOURCE');
      if (invited) {
        const visitor = contactFor(turn.trace.lwn, id);
        requireLwn(visitor?.lastMove === turnNumber && visitor.turnNumber === invited.turnNumber
          && isDeepStrictEqual(visitor.origin, invited.origin)
          && guestPointer(store, branchId, visitor, turnNumber - 1).prior === arrival
          && guestPointer(store, branchId, visitor, turnNumber).prior === turnNumber, 'LWN_STALE_SOURCE');
        checkGuestReceipt(turn.trace.lwn, visitor, location);
      } else requireLwn(before.actors[id]?.locationId === road.edge.locationId && before.actors[id].lwnLastWitness === arrival
        && !before.present.includes(id) && after.actors[id]?.lwnLastWitness === turnNumber, 'LWN_STALE_SOURCE');
      const perceptions = signedProjection(store, turn, work, id);
      const receipt = { actorId: id, perceptionOnly: true, perceptions };
      requireLwn(isDeepStrictEqual(signed.filter(r => r.actorId === id), [receipt]), 'LWN_STALE_SOURCE');
      heard.add(id);
      members.push(receipt);
    }
    previous = turnNumber;
    receipts.push({ turnId: turn.turnId, revision: turn.revision, input, members });
  }
  return { ...road, followed: [...heard], receipts };
}

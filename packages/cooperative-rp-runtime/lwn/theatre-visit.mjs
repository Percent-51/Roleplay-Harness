import { isDeepStrictEqual } from 'node:util';
import { localTime, nextLocalMinute, verifyAppointmentClock } from './calendar.mjs';
import { fitsContent } from './continuity.mjs';
import { signedProjection } from './encounter.mjs';
import { circleSight, contactSource, checkSource, hasExchange, independentLanding, meetingOnArrival, printedVoices, projectSources, witnessSite } from './experience.mjs';
import { guestPage, guestReferences } from './theatre-acquaintances.mjs';
import { checkGuestReceipt, guestPointer } from './guest-witness.mjs';
import { departureView } from './outside.mjs';
import { playerReceipt } from './player-memory.mjs';
import { offerParticipation } from './scene-continuity.mjs';
import { verifiedStop } from './theatre-revisit.mjs';
import { mayVisit, stageCrossingReader, travelledRoad } from './theatre-stage.mjs';
import { onSameRoad } from './theatre-journey.mjs';
import { checkInbox, contactOptions, delayedWalk, exchangedTexts, offerOwnStep, speakAcross } from './theatre-distance.mjs';
import { beforeTheWalk, datedCall, dueCalls } from './theatre-dates.mjs';
import { callerFromReceipt, uniqueExcerpt } from './theatre-guest.mjs';
import { verifyWhileAway } from './theatre-interval.mjs';
import { lastVisitHere } from './theatre-traces.mjs';
import { requireLwn } from './work.mjs';

// The writer is allowed to look without speaking for either side. Offer this
// only on an established scene and never at the expense of the current page.
export function offerEncounter(packet, content, budget, tool, cast, atDestination) {
  const page = JSON.parse(content);
  const known = row => guestReferences(row).some(from => !atDestination || !row.via && atDestination.guest(row, from));
  const familiar = page.familiar?.some(row => !atDestination || atDestination.familiar(row.spokeAt));
  if (!page.contacts.length && !page.apart?.length && !familiar
    && !page.history.some(known) && !page.recalledHistory?.some(known)) return content;
  const who = '用 contacts.id 或 guest:署名楼。赴约先到场；递物用 handoff。'
    + (familiar ? '也可用仅一人接话的 familiar.spokeAt 指回本人。' : '')
    + (page.apart?.length ? '回到曾与他分开的原处，也可用 apart 的 id 问本人。unconfirmedAt 只表示那次未见到他。' : '');
  const person = { type: 'string', minLength: 1 };
  const expect = tool('expect', '原地找人、静候或看他，由本人决定是否露面，不传话。' + who, { person });
  const system = atDestination
    ? '到了 place，先看 inputText 里还有什么正在做。已经向现场的人说话、招手或当面摆出东西，直接 handoff 那段言行；不要只交寻找。'
      + '只是寻找或看看他在不在，才用 expect 让本人决定是否露面，别代他出场。哪怕 inputText 只余标点，arrived 里仍可能有找人的用意。来路和心思不交出去。' + packet.system
    : packet.system;
  const offered = offerParticipation(packet, page, system, [...packet.tools, expect], budget, cast);
  if (!offered) return content;
  // The option to greet after a sighting must not displace the original
  // opportunity to wait or the last encounter that could identify someone.
  const earlier = n => n > 0 && n < cast.arrival;
  const knownBefore = row => earlier(row.turnNumber) && guestReferences(row).length;
  if (cast.arrival && (page.contacts.some(c => earlier(cast.actors[c.id]?.lwnLastWitness))
    || page.history.some(knownBefore) || page.recalledHistory?.some(knownBefore))) {
    const question = tool('expect', '原地找人、静候或看他，只填 person，不传话。' + who
      + '仅回到旧址，见到上次在这里的人才说话时，另填 excerpt：只摘 inputText 中当面要说的唯一原话，不夹假设和心思。先由本人确认能见面。',
    { person, excerpt: { type: 'string', minLength: 1 } }, ['person']);
    const tools = packet.tools.map(t => t === expect ? question : t);
    if (fitsContent({ ...packet, tools }, offered, budget)) packet.tools = tools;
  }
  return offered;
}

export async function ownScene(id, person, work, write, tool, { left, recent, later }) {
  const self = person ? { id } : { id, name: work.nameOf(id) };
  const situation = recent === 'call' ? '刚才有人当面招呼你。看 history 最后一页里你收到的言行，怎样做由你。' : '没人向你说话。';
  const choice = await write(id, '你是 self。' + situation + 'history 里是过去的事，不重演当时别人的动作。现在你自己在忙什么？旁人能看见你吗？'
    + '你不知道有谁来找，不知道别处的变化。独自露面用 show_up，只写此刻能看见或听见的你。可以忙自己的事、不说话，不必等人或派任务。'
    + (recent === 'plan' ? '刚才给自己留的是一念，不是已经做过的事。' : '')
    + (later ? 'reconsider 是你当时给自己留的一次提醒。现在已到或过了那个时刻。先看当时的打算和自己后来的经历，没做过的事仍没做。' : '')
    + (later?.sceneThen ? 'sceneThen 是你当时看见的情况，那段时间已过，不代表事情办成了。此刻有 sceneNow 才是现在的情况。' : '')
    + (recent === 'scene' ? 'sceneNow 是你所在的地方眼下的新情况。' : '')
    + (recent ? '可以接着做、改变主意、安静离开，也可以不动。不要替别人说话或做决定。' : '')
    + (left ? 'current 是你原先离开时自己的经历，place 是旧址。只有后来真的回到这里，现在还在并且愿意露面，才可以用 show_up。' : '')
    + '无意露面或拿不准就直接答未露面，不写故事，不改变别人的处境。',
  [tool('show_up', '只让玩家看见我的言行，不传话，不透露内心。', { performance: { type: 'string', minLength: 1 } })],
  { self, current: left?.departure ?? [], ...(person && { firstMeeting: person.firstMeeting }),
    ...(later && { reconsider: { turnNumber: later.turnNumber, notBefore: later.notBefore,
      ...(later.sceneThen && { sceneThen: later.sceneThen }) } }) },
  { whereabouts: { own: true, recent, later, leaving: !!left, departureTurn: left?.departureTurn }, traveller: person });
  if (choice.notes?.inReplyTo) return choice;
  if (!left && choice.name === 'leave_scene') {
    const { performance, afterExit } = choice.args;
    if (performance.trim() && performance.isWellFormed()) {
      return { text: performance, notes: { ...choice.notes, transition: 'leave', destinationId: null, ...(afterExit && { afterExit }) } };
    }
    return;
  }
  // An unanswered call was still made in front of the player.
  if (choice.name === 'call_out') return { text: choice.args.performance, notes: choice.notes };
  if (choice.name === 'show_up' && choice.args.performance.trim() && choice.args.performance.isWellFormed()) {
    return { text: choice.args.performance, notes: { ...choice.notes, ...(choice.args.experience && { beforeMeeting: choice.args.experience }) } };
  }
  if (left && choice.name === 'remember') return choice;
  if (choice.name === 'away' && choice.fromStay) return { fromStay: choice.fromStay, experience: choice.args.experience };
}

// A page number identifies a former speaker, not a new audience. Work from
// the last real receipt even if the writer cited a much older introduction.
export function lastGuestContact(ports, branch, cited, speaker, from) {
  const { store, work } = ports;
  const { branchId, state } = branch;
  const turn = store.readTurnByNumber({ branchId, turnNumber: cited.turnNumber });
  if (!turn || turn.hiddenFromContext) return;
  checkSource(turn, work);
  if (cited.voices?.includes(from)) {
    const voice = printedVoices(turn).find(p => p.from === from);
    requireLwn(voice && (!speaker || speaker === voice.author), 'LWN_STALE_SOURCE');
    speaker = voice.author;
  }
  const ref = speaker ? turn.trace.lwn.guestContacts?.find(p => p.id === speaker) : turn.trace.lwn.guestContact;
  if (!ref || !speaker && !ref.private || turn.inputText !== cited.input || turn.narrativeText !== cited.story) return;
  const { prior, direct } = guestPointer(store, branchId, ref, state.turn);
  if (!prior) return;
  const key = { branchId, turnNumber: prior };
  const previous = prior === cited.turnNumber ? turn : store.readTurnByNumber(key);
  if (!previous || previous.hiddenFromContext) return;
  checkSource(previous, work);
  const snapshot = store.readTurnState(key);
  requireLwn(snapshot?.workId === work.revision && snapshot.turn === prior, 'LWN_STALE_SOURCE');
  const data = previous.trace.lwn;
  const away = contactSource(data.sources)?.remote?.departed || data.sources.some(p => p.author === ref.id
    && (p.transition === 'leave' || p.fromExit));
  const site = witnessSite(data, ref.id, snapshot.locationId);
  return { id: ref.id, site, prior, direct, away: !!away, anchor: snapshot.lwnStageVisit?.locationId ?? site };
}

// A route can make a question worth offering. It does not locate a person.
export function canVisitHere(work, start, id, state) {
  return state.lwnStop ? start === state.lwnStop.anchor : mayVisit(work, start, state.locationId, id);
}

// A goodbye belongs to the near side of the crossing. This is the starting
// place both when offering a meeting and when checking its saved receipt.
export function exchangeOrigin({ store, work }, branch, turn, snapshot, site) {
  const { branchId, turnNumber } = turn;
  const { sources } = turn.trace.lwn;
  if (site === snapshot.locationId || !sources[1]?.atOrigin && !sources[0]?.withActors) return snapshot;
  stageCrossingReader({ store, work }, branch)(turnNumber);
  const origin = turnNumber === 1 ? branch.cycleOriginState : store.readTurnState({ branchId, turnNumber: turnNumber - 1 });
  requireLwn(origin?.locationId === site && origin.turn === turnNumber - 1 && origin.workId === work.revision, 'LWN_STALE_SOURCE');
  return origin;
}

// The same receipt check applies to an exchange and to a sighting located
// through this person's inbox. A pointer alone is never a sighting.
function exchangeReceipt({ store, work }, { branchId, id, meeting }, turnNumber, exchangeTurn, adjacent) {
  const key = { branchId, turnNumber };
  const turn = store.readTurnByNumber(key);
  if (!turn || turn.hiddenFromContext) return;
  checkSource(turn, work);
  const snapshot = adjacent ?? store.readTurnState(key);
  const data = turn.trace.lwn;
  requireLwn(turn.turnId && Number.isSafeInteger(turn.revision) && turn.branchId === branchId && turn.turnNumber === turnNumber
    && snapshot?.workId === work.revision && snapshot.turn === turnNumber && data.binding.experiment === 'preview'
    && (turnNumber === exchangeTurn) === hasExchange(data, id), 'LWN_STALE_SOURCE');
  if (meeting) checkGuestReceipt(data, meeting, snapshot.locationId);
  else requireLwn(snapshot.actors[id]?.lwnLastWitness === turnNumber && snapshot.actors[id].lwnLastExchange === exchangeTurn, 'LWN_STALE_SOURCE');
  const current = signedProjection(store, turn, work, id);
  const signed = store.trustedStatements(turn);
  const player = playerReceipt(turn.inputText, turn.narrativeText);
  requireLwn(isDeepStrictEqual(signed.filter(s => s.actorId === id), [{ actorId: id, perceptionOnly: true, perceptions: current }])
    && isDeepStrictEqual(signed.filter(s => s.actorId === player.actorId), [player]), 'LWN_STALE_SOURCE');
  return { snapshot, turn, current, site: witnessSite(data, id, snapshot.locationId) };
}

// The location of the last *in-person* exchange anchors the other side.
// Calls at a distance extend the same inbox, not the player's current stop.
function exchange(ports, branch, id, meeting, landing, { citedReply, appointmentPage, visible, saved } = {}) {
  const { store, work } = ports;
  const { branchId, state } = branch;
  const actor = state.actors[id];
  const { prior, direct } = meeting ? guestPointer(store, branchId, meeting, state.turn)
    : { prior: actor?.lwnLastWitness, direct: actor?.lwnLastExchange };
  const crossing = landing ? state.turn + 1 : state.lwnPrevious?.turnNumber;
  if (!direct || !prior || direct > prior || prior > state.turn) return;
  const listener = { branchId, id, meeting };
  function receipt(turnNumber, exchangeTurn = Math.min(turnNumber, direct)) {
    const row = exchangeReceipt(ports, listener, turnNumber, exchangeTurn);
    if (row) row.origin = exchangeOrigin(ports, branch, row.turn, row.snapshot, row.site);
    return row;
  }
  const addressed = receipt(direct);
  if (!addressed) return;
  const previous = contactSource(addressed.turn.trace.lwn.sources).remote;
  const spoke = row => row.turn.trace.lwn.sources.find(s => s.origin === 'story' && s.author === id && s.kind === 'performance'
    && s.receivers.includes(id) && s.locationId === row.site);
  // A call cites its channel. A visit needs the exact reply selected by
  // the player and every subsequent direct, unanswered delivery.
  const citedPage = appointmentPage ?? citedReply;
  const cited = !previous && citedPage > (work.lifeStart ?? 0) && citedPage < direct && !spoke(addressed);
  const followUp = cited && appointmentPage !== undefined;
  if (followUp && (landing || state.lwnStop?.inTransit || !crossing || prior >= crossing)) return;
  const home = previous?.home ?? (cited ? citedPage : direct);
  const old = home === direct ? addressed : receipt(home);
  const latest = prior === direct ? addressed : receipt(prior);
  if (!old || !latest) return;
  const from = old.site;
  if (addressed.site !== from || latest.site !== from
    || contactSource(old.turn.trace.lwn.sources).remote || !landing && state.present.includes(id)) return;
  if (previous) requireLwn(previous.homeRevision === old.turn.revision, 'LWN_STALE_SOURCE');
  const start = spoke(old);
  if (!start || cited && (start.transition || old.origin.lwnStop?.inTransit)) return;
  // A conversation supplies the channel. Someone who left unseen can
  // still answer it, but their private decision is never that conversation.
  const note = latest.turn.trace.lwn.sources.at(-1);
  const apart = prior !== direct && note.origin === 'apart' && note.author === id;
  if (apart && note.fromMeeting) verifyWhileAway(store, work, latest.turn, id);
  const left = apart && !note.fromMeeting ? note.fromExit?.turnNumber ?? prior : previous?.exit?.turnNumber;
  let exit, departure = old;
  if (left && left !== home) {
    // A call can fall between the original meeting and an unseen exit.
    // Re-read the exchange that was current then, not today's or the first.
    const lastAtExit = left > direct ? direct : meeting ? guestPointer(store, branchId, meeting, left - 1).direct
      : store.readTurnState({ branchId, turnNumber: left - 1 })?.actors[id]?.lwnLastExchange;
    requireLwn(lastAtExit >= home && lastAtExit < left, 'LWN_STALE_SOURCE');
    if (lastAtExit !== home && lastAtExit !== direct) {
      const call = receipt(lastAtExit);
      const contact = call && contactSource(call.turn.trace.lwn.sources).remote;
      requireLwn(contact?.home === home && contact.homeRevision === old.turn.revision
        && !contact.departed && call.site === from, 'LWN_STALE_SOURCE');
    }
    departure = left === prior ? latest : receipt(left, lastAtExit);
    if (!departure) return;
    const own = departure.turn.trace.lwn.sources.at(-1);
    requireLwn(left > home && departure.site === from && own.origin === 'apart' && own.author === id
      && own.transition === 'leave', 'LWN_STALE_SOURCE');
    exit = { turnNumber: left, revision: departure.turn.revision };
    verifyWhileAway(store, work, departure.turn, id);
  }
  const departed = !!exit || start.transition === 'leave' && start.destinationId === null;
  if (departed) {
    if (prior !== direct && !apart) return;
    if (apart && departure !== latest) verifyWhileAway(store, work, latest.turn, id);
    if (!meeting) {
      if (actor.locationId !== null || !state.lwnAway?.includes(id)
        || actor.lwnDeparture?.turnNumber !== departure.turn.turnNumber) return;
      requireLwn(isDeepStrictEqual(actor.lwnDeparture, departure.snapshot.actors[id]?.lwnDeparture), 'LWN_STALE_SOURCE');
      if (!exit) departureView({ store, work, branch: { branchId, state: old.snapshot }, actorId: id });
    }
  } else if (start.transition || from === (landing?.destinationId ?? state.locationId) || !crossing || home > crossing
    || home === crossing && old.site === old.snapshot.locationId
    || !meeting && actor.locationId !== from) return;
  if (previous) {
    const leftLater = exit && exit.turnNumber > direct;
    requireLwn(!!previous.departed === (departed && !leftLater)
      && isDeepStrictEqual(previous.exit, leftLater ? undefined : exit), 'LWN_STALE_SOURCE');
  }
  // Neither a tentative destination nor a private intention is a public
  // appointment. Only original speech or actions that both sides saw count.
  const last = cited ? old : addressed;
  const performance = spoke(last);
  const shared = last.current.filter(p => p.author === 'player' && ['action', 'speech'].includes(p.kind)
    || p.author === id && p.kind === 'performance' && performance
      && p.excerpt === last.turn.narrativeText.slice(performance.start, performance.end));
  if (cited && !shared.some(p => p.author === 'player' && (!p.shared || p.addressedToMe))) return;
  // A spoken “there” may refer only to an earlier gesture. checkSource
  // bound this observation to the action before the question, and receipt
  // verified both sides. Private inspections are not part of that exchange.
  function includeGesture({ turn, current }, lines) {
    const [, sight, words] = turn.trace.lwn.sources;
    if (!words?.afterAction || !sight.address.includes(id)) return;
    const [seen] = current;
    requireLwn(seen.author === 'player' && seen.kind === 'observation' && seen.relation === 'observed'
      && seen.excerpt === turn.narrativeText.slice(sight.start, sight.end), 'LWN_STALE_SOURCE');
    lines.unshift(seen);
  }
  includeGesture(last, shared);
  const originalCount = shared.length;
  const deliveries = [];
  if (followUp) {
    if (apart || departed || latest.origin.lwnStop?.inTransit) return;
    if (!meeting && (!old.snapshot.present.includes(id) || old.snapshot.actors[id].locationId !== from)) return;
    // Walk only this addressee's direct pointers. In a cold replay the
    // saved references bound the walk instead of today's foreground.
    let row = addressed;
    while (row !== old) {
      const { turn, origin, snapshot, site, current } = row;
      const n = turn.turnNumber;
      if (visible) {
        const page = visible.get(n);
        if (!page || page.unconfirmed || page.via || page.input !== turn.inputText || page.story !== turn.narrativeText) return;
      } else if (n !== direct && (!Array.isArray(saved) || saved.at(-deliveries.length)?.turnNumber !== n)) return;
      if (site !== from || origin.lwnStop?.inTransit || origin.lwnPrevious?.turnNumber > home
        || snapshot.locationId !== from || contactSource(turn.trace.lwn.sources).remote || spoke(row)
        || !meeting && (!snapshot.present.includes(id) || snapshot.actors[id].locationId !== from)) return;
      const words = current.filter(p => p.author === 'player' && ['action', 'speech'].includes(p.kind)
        && (!p.shared || p.addressedToMe));
      if (words.length !== 1) return;
      const spoken = turn.trace.lwn.sources[2];
      if (spoken?.afterAction) {
        requireLwn(current[1] === words[0] && words[0].kind === 'speech' && words[0].addressedToMe
          && words[0].excerpt === spoken.original, 'LWN_STALE_SOURCE');
        includeGesture(row, words);
      }
      const before = store.readTurnState({ branchId, turnNumber: n - 1 });
      if (work.calendar) verifyAppointmentClock(row, before);
      if (before?.locationId !== from || before.lwnStop?.inTransit
        || !meeting && (!before.present.includes(id) || before.actors[id]?.locationId !== from)) return;
      const priorDirect = meeting ? guestPointer(store, branchId, meeting, n - 1).direct
        : before.actors[id]?.lwnLastExchange;
      if (!Number.isSafeInteger(priorDirect) || priorDirect < home || priorDirect >= n) return;
      deliveries.push({ turn, site, lines: words });
      if (priorDirect !== home && visible && !visible.has(priorDirect)) return;
      row = priorDirect === home ? old : receipt(priorDirect);
      if (!row) return;
    }
    if (work.calendar) {
      const beforeReply = home === 1 ? branch.cycleOriginState : store.readTurnState({ branchId, turnNumber: home - 1 });
      verifyAppointmentClock(old, beforeReply);
    }
    deliveries.reverse();
    for (const delivery of deliveries) shared.push(...delivery.lines);
  }
  const reference = { direct, prior, revision: addressed.turn.revision, priorRevision: latest.turn.revision,
    home, homeRevision: old.turn.revision, ...(departed && { departed: true }), ...(exit && { exit }) };
  return { old, latest, last, shared, reference, previous, from, apart, ...(cited && { addressed }),
    ...(work.calendar && prior > direct + 1 && !previous && !departed && !apart && { listener }),
    ...(followUp && { originalCount, deliveries }) };
}

function earlierExchange(rows, id) {
  return rows.map(({ author, kind, excerpt }) => ({
    by: kind === 'observation' ? '当时所见' : author === id ? '本人' : '玩家', excerpt,
  }));
}

// A signed goodbye is not a group invitation. Only a former speaker
// with their own side of a conversation and a receipt on this exact
// departure can be asked whether an agreement has since taken effect.
function agreedWalk(state, link) {
  if (!link || link.previous || link.reference.departed || !state.lwnStop?.inTransit
    || state.lwnStop.arrival !== link.reference.prior || !link.latest.turn.trace.lwn.sources[1]?.atOrigin) return;
  const { shared, latest, last } = link;
  const words = latest === last ? shared : [...shared, ...latest.current.filter(s => s.author === 'player')];
  return { joining: true, words, reference: link.reference };
}

export function verifyAgreedWalk(ports, branch, id, meeting, saved) {
  const link = exchange(ports, branch, id, meeting);
  const proof = agreedWalk(branch.state, link);
  requireLwn(proof && isDeepStrictEqual(proof.reference, saved), 'LWN_STALE_SOURCE');
}

function appointment(ports, branch, id, meeting, proof = exchange(ports, branch, id, meeting)) {
  const { state } = branch;
  const { work } = ports;
  const { lwnStop: stop, locationId } = state;
  const arrival = state.lwnPrevious?.turnNumber;
  if (!proof || !arrival || stop?.inTransit) return;
  const { old, latest, shared, previous, from } = proof;
  const { origin } = old;
  const { direct, prior, revision, priorRevision, home, homeRevision } = proof.reference;
  if (from === locationId || home >= arrival || !shared.some(p => p.author === id)
    || !previous && !proof.apart && prior >= arrival && !latest.turn.trace.lwn.sources[1]?.atOrigin) return;
  const start = origin.lwnStageVisit?.locationId ?? from;
  const place = stop?.name ?? work.authoredSite?.(locationId)?.name;
  if (!place || place !== state.lwnPlace) return;
  if (stop) {
    if (stop.locationId !== locationId || stop.arrival !== arrival || start !== stop.anchor) return;
  } else if (!mayVisit(work, start, locationId, id)) return;
  const crossing = stageCrossingReader(ports, branch);
  const entry = crossing(arrival);
  requireLwn(entry.edge.destinationId === locationId && entry.edge.destination === place
    && isDeepStrictEqual(entry.stop, stop), 'LWN_STALE_SOURCE');
  if (entry.edge.revisit?.via || entry.edge.withActors?.includes(id) || entry.edge.withActor === id) return;
  // Only the landing directly off this road can use proximity. A separate
  // appointment depends on the visitor's route above, not on whether the
  // player made other stops in the meantime.
  const onRoad = !!origin.lwnStop?.inTransit && entry.edge.locationId === from && entry.edge.origin === 'arrival';
  let roadside = false;
  if (origin.lwnStop) {
    const trail = origin.lwnStop.inTransit ? travelledRoad(ports, branch, crossing, origin, true)
      : crossing(origin.lwnStop.arrival, true);
    if (!trail) return;
    requireLwn(isDeepStrictEqual(trail.stop, origin.lwnStop), 'LWN_STALE_SOURCE');
    if (origin.lwnStop.inTransit) {
      const travelled = onSameRoad(trail, [id]);
      if (!onRoad && !travelled) return;
      // Keep the original roadside receipt for a guest who joined after
      // departure. A later walk to another stop needs the verified roster.
      roadside = !travelled || (onRoad && !!meeting && trail.followed?.includes(id));
      if (roadside && !(meeting && !previous && !proof.reference.departed
        && home > origin.lwnStop.arrival && home <= entry.edge.afterPage)) return;
    }
  }
  // A remote reply dates the trip; the older meeting only proves the channel.
  if (work.calendar && previous && !origin.lwnStop?.inTransit) {
    const beforeReply = ports.store.readTurnState({ branchId: branch.branchId, turnNumber: direct - 1 });
    verifyAppointmentClock(proof.last, beforeReply);
  }
  // With no unanswered follow-up, exchange hasn't yet checked the clock
  // of the addressee's own reply. Only a stationary, direct exchange counts.
  if (work.calendar && home === direct && !previous && !proof.reference.departed
    && !origin.lwnStop?.inTransit && old.snapshot.locationId === from
    && !old.turn.trace.lwn.sources[0].destinationId
    && shared.some(p => p.author === 'player' && ['action', 'speech'].includes(p.kind) && (!p.shared || p.addressedToMe))) {
    const beforeReply = home === 1 ? branch.cycleOriginState
      : ports.store.readTurnState({ branchId: branch.branchId, turnNumber: home - 1 });
    verifyAppointmentClock(old, beforeReply);
  }
  const reference = { direct, prior, arrival, place, revision, priorRevision,
    ...(proof.deliveries?.length > 1 && { intervening: proof.deliveries.slice(0, -1)
      .map(({ turn: { turnNumber, revision } }) => ({ turnNumber, revision })) }),
    ...((prior >= arrival || proof.originalCount) && { home, homeRevision }), ...(roadside && { roadside }), arrivalRevision: entry.revision };
  return { reference, old, latest, entry, shared, onRoad };
}

// The landing page does not yet exist when we ask the visitor. It cannot
// serve as a receipt. Both sides must instead rely on the last real exchange.
function onArrival(ports, branch, link, id, next) {
  const n = branch.state.turn + 1;
  const { lwnStop: stop, lwnPlace: place, locationId } = next;
  if (!link || link.previous || link.reference.departed || stop?.inTransit || !place
    || next.lwnPrevious?.turnNumber !== n || link.from === locationId
    || !link.shared.some(p => p.author === id)) return;
  const { origin } = link.old;
  if (origin.lwnStop?.inTransit) return;
  const start = origin.lwnStageVisit?.locationId ?? link.from;
  if (!canVisitHere(ports.work, start, id, next)) return;
  if (stop ? stop.arrival !== n || stop.locationId !== locationId || stop.name !== place
    : ports.work.authoredSite?.(locationId)?.name !== place) return;
  if (origin.lwnStop) {
    const old = stageCrossingReader(ports, branch)(origin.lwnStop.arrival, true);
    if (!old) return;
    requireLwn(isDeepStrictEqual(old.stop, origin.lwnStop), 'LWN_STALE_SOURCE');
  }
  const { direct, prior, revision, priorRevision } = link.reference;
  return { direct, prior, revision, priorRevision, arrival: n, place };
}

// Reserve the offered exchange before filling the remaining space with
// ordinary history. Keep the last visible page and authored sources intact.
export function offerAppointment(packet, context, visit, tool, budget) {
  const system = packet.system + '你在找一位旧相识。earlier 是双方上次确实交流的言行。只有地点、时机和约定都对得上，才选 expect 让本人决定是否露面。'
    + '否则只写自己眼前的环境，不替那个人出现、接东西、说话或爽约。';
  const next = JSON.stringify({ ...context, history: visit.recent, earlier: visit.earlier });
  const tools = [...packet.tools, tool('expect', '到了双方明确约好的地方，只看那个人有没有来，不传话。', {})];
  if (!fitsContent({ ...packet, system, tools }, next, budget)) return;
  Object.assign(packet, { system, tools });
  context.earlier = visit.earlier;
  offerOwnStep(packet, next, budget, tool);
}

// Both views have this performance, not the person's private history. Keep
// offsets into their own words so a branch can recheck the same evidence.
function ownPerformance(link, id) {
  if (link.previous) return;
  const rows = link.shared.filter(p => p.author === id && p.kind === 'performance');
  if (rows.length === 1) return rows[0].excerpt;
}

function meetingReference(reference, link, id, ownStep) {
  if (ownStep === undefined) return reference;
  const words = ownPerformance(link, id);
  if (!words || !uniqueExcerpt(words, ownStep)) return;
  const start = words.indexOf(ownStep);
  return { ...reference, ownStep: { start, end: start + ownStep.length } };
}

function verifyReference(reference, link, id, saved) {
  const step = saved.ownStep;
  const quote = step && ownPerformance(link, id)?.slice(step.start, step.end);
  requireLwn(isDeepStrictEqual(saved, meetingReference(reference, link, id, quote)), 'LWN_STALE_SOURCE');
}

// A direct reply established contact, but the same person may have only
// listened on the newest visit. Ask the existing exchange reader at the
// actual crossing: later calls cannot stand in for a local receipt.
function viewFromHere(ports, branch, input, meeting) {
  const { locationId, remote } = input;
  const [id] = input.receivers;
  const stay = lastVisitHere(ports, branch, locationId);
  if (!stay || remote.home > stay.exit.n || remote.prior < stay.start) return [];
  if (remote.home >= stay.start) return stay.changes({ id });
  const state = ports.store.readTurnState({ branchId: branch.branchId, turnNumber: stay.exit.n });
  requireLwn(state?.turn === stay.exit.n && state.workId === ports.work.revision, 'LWN_STALE_SOURCE');
  const link = exchange(ports, { ...branch, state }, id, meeting);
  if (!link || link.from !== locationId || link.reference.departed || link.reference.home !== remote.home
    || link.reference.homeRevision !== remote.homeRevision || link.reference.prior < stay.start) return [];
  const { turnId, turnNumber, revision, trace } = link.latest.turn;
  if (contactSource(trace.lwn.sources).remote || !trace.lwn.sources.some(s => s.receivers.includes(id)
    && s.locationId === locationId && (s.origin === 'input' || s.origin === 'story'))) return [];
  const witness = { turnNumber, revision };
  return stay.changes({ id }).map(item => ({ ...item, witnessId: turnId, detail: { ...item.detail, witness } }));
}

// The remote participant is looking at their own side, not watching a
// video of the caller. The availability of the tool reveals no finding.
export function lookAround(ports, branch, input, tool, meeting) {
  const [id] = input.receivers;
  const { remote, locationId } = input;
  if (remote.departed || remote.mode === 'signal' || locationId === branch.state.locationId) return;
  const look = tool('look_here', '如果此时仍在这里，需要亲自看一眼周围再作决定，可以看自己这一边的现场。看不到对方那边，也不等于知道谁做了什么。', {});
  const read = () => viewFromHere(ports, branch, input, meeting);
  let bound;
  function inspect() {
    const found = read();
    if (!found.length) return;
    const siteView = found.map(item => item.detail);
    const views = projectSources([{ ...input, siteView }], id, '', '', ports.work).filter(p => p.ownSide);
    return { views, bind() {
      bound = found;
      input.siteView = siteView;
    } };
  }
  function verify() {
    if (bound) requireLwn(isDeepStrictEqual(read(), bound), 'LWN_STALE_SOURCE');
  }
  return { look, inspect, verify };
}

export function verifyDistance(ports, branch, turn, id, meeting) {
  const { branchId, turnNumber } = turn;
  const input = contactSource(turn.trace.lwn.sources);
  const before = ports.store.readTurnState({ branchId, turnNumber: turnNumber - 1 });
  const after = ports.store.readTurnState({ branchId, turnNumber });
  requireLwn(branch.branchId === branchId && before?.turn === turnNumber - 1 && after?.turn === turnNumber
    && before.workId === ports.work.revision && after.workId === before.workId
    && input.receivers[0] === id && before.locationId === after.locationId
    && isDeepStrictEqual(before.present, after.present) && isDeepStrictEqual(before.lwnStop, after.lwnStop)
    && isDeepStrictEqual(before.lwnPrevious, after.lwnPrevious), 'LWN_STALE_SOURCE');
  const { mode, ...reference } = input.remote;
  const proof = exchange(ports, { ...branch, state: before }, id, meeting, undefined,
    { citedReply: input.origin === 'input' ? reference.home : undefined });
  requireLwn(proof && proof.from === input.locationId && isDeepStrictEqual(reference, proof.reference), 'LWN_STALE_SOURCE');
  if (input.origin === 'story') {
    const visit = appointment(ports, { ...branch, state: before }, id, meeting, proof);
    requireLwn(exchangedTexts(proof) && visit && !visit.onRoad && !proof.old.origin.lwnStop?.inTransit, 'LWN_STALE_SOURCE');
    if (input !== turn.trace.lwn.sources[0]) verifyPassage(ports, before, after, turn, id, proof);
  }
  if (input.siteView) {
    const found = viewFromHere(ports, { ...branch, state: before }, input, meeting);
    requireLwn(isDeepStrictEqual(input.siteView, found.map(item => item.detail)), 'LWN_STALE_SOURCE');
  }
  if (meeting) {
    const prior = proof.latest.turn.trace.lwn;
    const contact = prior.guestContact ?? prior.guestContacts?.find(c => c.id === id);
    requireLwn(contact?.id === id && turn.trace.lwn.guestContact?.id === id
      && contact.lastMove === turn.trace.lwn.guestContact.lastMove, 'LWN_STALE_SOURCE');
  } else requireLwn(after.actors[id]?.locationId === before.actors[id].locationId
    && isDeepStrictEqual(after.actors[id].lwnDeparture, before.actors[id].lwnDeparture)
    && isDeepStrictEqual(after.lwnAway, before.lwnAway)
    && after.actors[id].lwnLastExchange === turnNumber && after.actors[id].lwnLastWitness === turnNumber, 'LWN_STALE_SOURCE');
}

// Verify a saved independent arrival without borrowing an actor's later
// location, a later branch or the fact that the player recognised a name.
export function verifyVisit(ports, branch, turn, id, meeting) {
  const { branchId, turnNumber } = turn;
  const data = turn.trace.lwn;
  const input = contactSource(data.sources);
  const before = ports.store.readTurnState({ branchId, turnNumber: turnNumber - 1 });
  if (meetingOnArrival(data)) {
    requireLwn((meeting ? data.guestContact?.id === id : ports.work.nameOf(id)) && branchId === branch.branchId
      && before?.turn === turnNumber - 1 && before.workId === ports.work.revision, 'LWN_STALE_SOURCE');
    const prior = { ...branch, state: before };
    const entry = stageCrossingReader(ports, branch)(turnNumber);
    const after = ports.store.readTurnState({ branchId, turnNumber });
    const link = exchange(ports, prior, id, meeting, entry.edge);
    const ref = onArrival(ports, prior, link, id, after);
    requireLwn(ref, 'LWN_STALE_SOURCE');
    verifyReference(ref, link, id, data.sources[1].metAgain);
    if (ports.work.calendar) {
      // The crossing proves the player's route, not the visitor's travel time.
      verifyAppointmentClock({ turn, snapshot: after }, before);
      const earliest = earliestVisit(ports, link, after.locationId);
      requireLwn(earliest !== undefined && after.time >= earliest, 'LWN_STALE_SOURCE');
    }
    if (!meeting) verifyVisitor(after, data, id, turnNumber);
    return;
  }
  requireLwn(branch.branchId === branchId && before?.turn === turnNumber - 1 && before.workId === ports.work.revision
    && input.locationId === before.locationId && input.metAgain && input.receivers.length === 1 && input.receivers[0] === id,
  'LWN_STALE_SOURCE');
  const prior = { ...branch, state: before };
  const link = exchange(ports, prior, id, meeting, undefined, { appointmentPage: input.metAgain.home,
    saved: input.metAgain.intervening });
  const proof = link && appointment(ports, prior, id, meeting, link);
  requireLwn(proof && (!(proof.onRoad || link.originalCount) || input.metAgain.ownStep === undefined), 'LWN_STALE_SOURCE');
  if (input.beforeMeeting !== undefined) {
    requireLwn(!proof.onRoad && !link.old.origin.lwnStop?.inTransit, 'LWN_STALE_SOURCE');
  }
  verifyReference(proof.reference, link, id, input.metAgain);
  const after = ports.store.readTurnState({ branchId, turnNumber });
  if (input !== data.sources[0]) verifyPassage(ports, before, after, turn, id, link);
  requireLwn(after?.turn === turnNumber && after.workId === before.workId && after.locationId === before.locationId
    && after.lwnPlace === before.lwnPlace && isDeepStrictEqual(after.lwnPrevious, before.lwnPrevious)
    && (before.lwnStop ? isDeepStrictEqual(verifiedStop(ports.store, turn, after), before.lwnStop)
      : !data.stop && !after.lwnStop && !after.lwnStageVisit), 'LWN_STALE_SOURCE');
  if (input === data.sources[0] && ports.work.calendar && !link.old.origin.lwnStop?.inTransit) {
    // Direct visits have no separate passage receipt. Recheck the same
    // departure evidence as the original decision, using the arrival clock.
    verifyAppointmentClock({ turn, snapshot: after }, before);
    const earliest = earliestVisit(ports, link, before.locationId);
    requireLwn(earliest !== undefined && after.time >= earliest, 'LWN_STALE_SOURCE');
  }
  if (meeting) {
    requireLwn(data.guestContact?.id === id && data.guestContact.lastMove === turnNumber, 'LWN_STALE_SOURCE');
  } else verifyVisitor(after, data, id, turnNumber);
}

function verifyPassage(ports, before, after, turn, id, link) {
  const { work } = ports;
  const { passage, sources } = turn.trace.lwn;
  // The signed contact identifies who was actually asked. The first reminder
  // may still be pending; its historic token budget is not part of the save.
  const due = dueCalls(work.calendar, before, passage.to);
  const mine = due.filter(row => row.id === id);
  const [date] = mine;
  if (due.length) {
    requireLwn(mine.length === 1 && date.direct === link.reference.direct && date.revision === link.reference.revision,
      'LWN_STALE_SOURCE');
    for (const earlier of due) {
      if (earlier === date) break;
      requireLwn(after?.lwnCallDates?.some(row => isDeepStrictEqual(row, earlier)), 'LWN_STALE_SOURCE');
    }
  }
  const saved = date && datedCall(ports, { branchId: turn.branchId, state: before }, date);
  const at = availableAt(ports, { branchId: turn.branchId, state: before }, passage, link, date, saved);
  requireLwn(at !== undefined && at <= passage.to && after?.time === passage.to
    && after.lwnClockAt === turn.turnNumber && sources[0].locationId === before.locationId
    && (!date || !after.lwnCallDates?.some(row => row.turnNumber === date.turnNumber)), 'LWN_STALE_SOURCE');
}

function verifyVisitor(after, data, id, turnNumber) {
  const actor = after.actors[id];
  const leaving = data.sources.some(s => s.author === id && s.transition === 'leave');
  requireLwn(actor?.lwnLastWitness === turnNumber && actor.lwnLastExchange === turnNumber
    && actor.locationId === (leaving ? null : after.locationId) && after.present.includes(id) === !leaving
    && (leaving ? actor.lwnDeparture?.turnNumber === turnNumber : !actor.lwnDeparture && !after.lwnAway?.includes(id)), 'LWN_STALE_SOURCE');
}

// Going back to the old shop and meeting its keeper at this stop are
// alternatives in one question, never two tries at getting a yes.
async function choosePlace(visit, here, budget, selectOnly, looking, exchange) {
  let packet = visit?.packet ?? here;
  if (!packet) return;
  if (visit && here) {
    const { place, offered, earlier, speaker, lastContact } = JSON.parse(here.messages[0].content);
    const content = JSON.stringify({ ...JSON.parse(packet.messages[0].content), place, offered, earlier, speaker, lastContact });
    const both = { ...packet, messages: [{ role: 'user', content }], tools: [...packet.tools, ...here.tools],
      system: packet.system + '另一种可能是玩家还在这里，原来那人后来到了这里。' + here.system };
    if (fitsContent(both, content, budget)) packet = both;
    else if (looking) packet = here;
  }
  return selectOnly(packet, [], exchange);
}

export async function visitAtStop(ports, branch, request, part, id, person, visit, { selectOnly, tool, write, pause, landing }) {
  const { work, budget } = ports;
  const state = landing ? request.contact.nextState : branch.state;
  const distant = part.args.via !== undefined;
  const looking = part.name === 'expect';
  const from = looking && part.args.person?.startsWith('guest:') ? part.args.person.slice('guest:'.length) : part.args.from;
  const view = part.playerContent && JSON.parse(part.playerContent);
  const cited = !landing && from && guestPage(view, from);
  const citation = distant ? { citedReply: cited?.turnNumber }
    : cited && !cited.unconfirmed && !cited.via ? { appointmentPage: cited.turnNumber,
      visible: new Map([...view.history, ...(view.recalledHistory ?? [])].map(row => [row.turnNumber, row])) } : undefined;
  const evidence = () => exchange(ports, branch, id, person?.meeting, landing, citation);
  const link = id && evidence();
  const quiet = !state.lwnStop && part.args.via === undefined && (!visit || !!visit.details);
  if (!link) {
    if (quiet && visit) return pause(visit);
    const choice = visit && await selectOnly(visit.packet);
    if (choice) return visit.arrival(choice);
    return;
  }
  function meeting(evidence) {
    if (state.lwnStop?.inTransit) return !landing && !looking && agreedWalk(state, evidence);
    if (work.calendar && !evidence.old.origin.lwnStop?.inTransit) {
      const earliest = earliestVisit(ports, evidence, state.locationId);
      if (earliest === undefined || request.contact.nextState.time < earliest) return;
    }
    if (landing) {
      const reference = onArrival(ports, branch, evidence, id, state);
      return reference && { reference, landing: true };
    }
    return appointment(ports, branch, id, person?.meeting, evidence);
  }
  const proof = !distant && meeting(link);
  if (quiet && !proof) return visit ? pause(visit) : undefined;
  if (looking && (!proof || proof.onRoad)) {
    if (visit) return visit.arrival(await selectOnly(visit.packet));
    return;
  }
  if (!proof && !visit && !distant) return;
  const prior = request.verifyReturn;
  request.verifyReturn = () => {
    prior?.();
    person?.verify();
    const current = evidence();
    requireLwn(isDeepStrictEqual(current, link) && (!proof || isDeepStrictEqual(meeting(current), proof)), 'LWN_STALE_SOURCE');
  };
  const { shared, previous } = link;
  const { inputText } = view;
  const page = { place: state.lwnPlace, inputText, offered: part.args.excerpt, speaker: work.nameOf(id),
    ...(distant && { proposed: part.args.via }),
    lastContact: previous?.mode,
    earlier: earlierExchange(proof?.words ?? shared, id) };
  // A signed reply on the departure itself can stay in the same scene.
  // When only the goodbye was received, older dialogue may establish a
  // plan, but it isn't material for writing what happens on the road.
  const check = contactOptions(ports, request, page, view, proof, tool, looking);
  if (link.originalCount && check) {
    check.tools = check.tools.filter(t => t.name !== 'reach').map(t => {
      const { ownStep, ...properties } = t.parameters.properties;
      return { ...t, parameters: { ...t.parameters, properties } };
    });
    check.system = '只核 earlier 中双方是否约好此时在这里见面。本人答复之后的话都是后来收到、没有回答的原话。沉默不等于同意或取消。约定不明只答未确认。';
  }
  let choice;
  const answeredAtOrigin = proof?.joining && !visit && link.latest === link.last;
  if (quiet || answeredAtOrigin) {
    if (!check) return visit ? pause(visit) : undefined;
    const tools = check.tools.filter(option => option.name !== 'reach');
    const reply = await pause({
      exchange: link,
      reviewAppointment: looking && quiet && !landing && !visit && !link.old.origin.lwnStop?.inTransit
        && tools.length === 1 && tools[0].name === 'expect'
        && shared.some(p => p.author === 'player' && p.kind !== 'observation') && shared.some(p => p.author === id),
      details: { ...visit?.details, earlier: page.earlier, speaker: page.speaker, offered: page.offered,
        ...(answeredAtOrigin && { journeyOrigin: link.latest.turn.trace.lwn.sources[0].place }) },
      tools: [...(visit?.tools ?? []), ...tools],
      instruction: answeredAtOrigin ? 'earlier 是刚离开 journeyOrigin 时当面发生的事。' + delayedWalk
        + '否则只接住玩家眼下的尝试，仍在途中，不写对方如何反应或断言是否听到了。'
        : (visit ? '只有玩家已经独自回到 previousMeeting，才用 arrive。' : '')
          + (link.originalCount ? 'earlier 中本人答复之后的话都已收到但没有回答，沉默不算同意或取消。双方确已约好此时在这里见面，才用 expect 让本人决定是否露面。'
            : '若留在此地，仅当 earlier 中双方约好在这里碰面且时间合适，或本人明确说过要来（ownStep 摘本人原话），才用 expect 让他决定是否露面。')
          + (looking ? '' : '确实到了当面能感知 offered 的时候才用 at_stop 请本人确认，隔门不算。')
          + '否则只写眼前场景。',
      arrival: row => tools.some(option => option.name === row.name) ? row : visit?.arrival(row),
    });
    if (!reply.name) return { name: 'waiting', text: reply.text };
    if (reply.name === 'arrive') return reply;
    choice = reply;
  } else if (proof?.joining && !visit && check) {
    const walk = { ...check, tools: check.tools.filter(option => option.name === 'go_along'),
      system: 'earlier 是分别前双方实际交流的言行。' + delayedWalk + '否则只答未确认，不创作。' };
    choice = await selectOnly(walk, [], link);
  } else choice = await choosePlace(visit, check, budget, selectOnly, looking, link);
  if (choice?.name === 'arrive') {
    const arrival = visit?.recognise ? await visit.recognise(choice, selectOnly) : visit?.arrival(choice);
    if (arrival && !link.originalCount && person && !person.departure && part.name === 'guest'
      && arrival.args.locationId !== undefined && arrival.args.from === undefined) {
      arrival.atAppointment = () => meetingAfterWalk(ports, branch, request, person, link,
        { earlier: page.earlier, recent: view.history.slice(-1) }, write, tool);
    }
    return arrival;
  }
  if (looking && choice?.name !== 'expect') return;
  if (choice?.name === 'reach') return speakAcross(ports, branch, request, part, choice.args, link, id, person,
    { write, tool, selectOnly });
  if (proof?.joining) {
    const stillApart = () => pause(undefined, { placeOnly: true, attempt: page.offered });
    if (choice?.name !== 'go_along') return stillApart();
    const reply = await write(id, '你是 self。current 是你与对方当时的交谈和临行时你亲历的事。只凭自己的打算和经历，后来你怎么做了？'
      + '只有原本说好这趟同行、你自己已经出发赶上且现在确实同行，才用 go_along。不确定、临时改意、打算去、在别处等、已经走散都直接写自己的近况。不替旁人选择，不向其他人说话。',
    [tool('go_along', '我按当时的约定已经赶上，正在同行。', {})],
    { self: { id, name: work.nameOf(id) }, current: proof.words, ...(person && { firstMeeting: person.firstMeeting }) },
    { whereabouts: true, origin: link.latest.origin, traveller: person, exchange: link });
    if (reply.name !== 'go_along') return stillApart();
    request.verifyReturn();
    return { name: 'go_along', agreement: proof.reference };
  }
  if (!proof || !['at_stop', 'expect'].includes(choice?.name)) return;
  const { onRoad } = proof;
  const waiting = choice.name === 'expect';
  let { ownStep } = choice.args;
  if ((onRoad || link.originalCount) && ownStep !== undefined) return;
  let reference = meetingReference(proof.reference, link, id, ownStep);
  if (!reference && looking && waiting && !landing && !link.old.origin.lwnStop?.inTransit
    && ownStep?.trim() && ownStep.isWellFormed()) {
    // Re-open only the passage the player saw, not the failed quotation.
    // A second choice cannot turn a search for someone's errand into a date.
    const performance = ownPerformance(link, id);
    const field = check?.tools.find(t => t.name === 'expect')?.parameters.properties.ownStep;
    if (!performance || !field) return;
    const content = JSON.stringify({ place: page.place, performance });
    const retry = { ...check, messages: [{ role: 'user', content }],
      system: '只核 performance 里本人当面表明的去向，不要求双方约好。本人明确要到 place 才用 expect，ownStep 逐字摘唯一、连续、完整的原段，保留否定和条件。'
        + '不能调序、拼接、改写或补字。转述、去向不明、只是愿望或找不到原段，直接答未确认。不要续写或判断本人是否已经到了。',
      tools: [tool('expect', '只重新指出本人去向的原文，不传话。', { ownStep: field })] };
    if (!fitsContent(retry, content, budget)) return;
    request.verifyReturn();
    const selected = await selectOnly(retry);
    if (selected?.name !== 'expect' || selected.args.ownStep === undefined) return;
    request.verifyReturn();
    ownStep = selected.args.ownStep;
    reference = meetingReference(proof.reference, link, id, ownStep);
  }
  if (!reference) return;
  // An offstage diary needs a performance on the latest direct page.
  // The unanswered delivery supports a decision, not that diary anchor.
  const independent = !onRoad && !ownStep && !link.originalCount && !link.old.origin.lwnStop?.inTransit;
  const reply = await askVisitor(work, request, id, person, link, { waiting, onRoad, ownStep, independent, reference }, write, tool);
  // Looking was never an attempt to deliver a line. The local scene does
  // not depend on whether the absent person kept a private experience.
  if (!reply) return looking && !landing && independent ? { name: 'lookAround' } : undefined;
  if (reply.name === 'send_message') {
    const local = await checkInbox(page, view, tool, inquiry => pause({ ...inquiry, exchange: link }));
    request.verifyReturn();
    if (local.name !== 'receive') return { name: 'waiting', text: local.text };
    return { name: 'message', id, text: reply.args.performance, locationId: link.from, remote: { ...link.reference, mode: 'text' } };
  }
  const { sighting } = reply;
  meetHere(request, branch, state, link, id, person, sighting, waiting);
  return waiting ? { name: 'appearance', ...reply } : { name: 'at_stop', sighting };
}

function meetHere(request, branch, state, link, id, person, sighting, waiting) {
  const next = request.contact.nextState;
  if (person) {
    person.meeting.lastMove = branch.state.turn + 1;
    if (!waiting) {
      person.input.locationId = state.locationId;
      Object.assign(person.input, sighting);
    }
    // This is a confirmed visit here, not a return to the departure site.
    delete person.departure;
  } else if (link.reference.departed) request.contact.rejoin(id);
  else {
    next.actors[id] = { ...next.actors[id], locationId: state.locationId };
    next.present = [...next.present, id];
  }
}

// One opportunity belongs to the last actual conversation, not to a
// name in today's input. Never search an older page around a failed call.
function recentExchange({ store, work }, { branchId, state }, { history }) {
  const arrival = state.lwnPrevious?.turnNumber;
  const since = state.lwnClockAt ?? 0;
  const justArrived = arrival !== undefined && arrival >= since;
  if (!history.some(row => (row.via && row.turnNumber >= since) || (justArrived && row.turnNumber === arrival - 1))) return;
  let n = state.turn;
  for (let i = history.length - 1; i >= 0; i--, n--) {
    const page = history[i];
    if (page.turnNumber !== n || n <= (work.lifeStart ?? 0) || n < since) return;
    if (page.via) return page.story && ['voice', 'text'].includes(page.via) ? { page } : undefined;
    if (n === arrival) {
      const previous = history[i - 1];
      if (previous?.turnNumber !== n - 1 || !previous.story || previous.turnNumber <= (work.lifeStart ?? 0)) return;
      const call = store.readTurnByNumber({ branchId, turnNumber: n - 1 });
      if (!call || call.hiddenFromContext) return;
      checkSource(call, work);
      if (!beforeTheWalk(work, state, call)) return;
      requireLwn(call.inputText === previous.input && call.narrativeText === previous.story, 'LWN_STALE_SOURCE');
      return { call };
    }
    // Only quiet local actions can intervene before the clock next ticks.
    const turn = store.readTurnByNumber({ branchId, turnNumber: n });
    if (!turn || turn.hiddenFromContext) return;
    checkSource(turn, work);
    const { sources, passage } = turn.trace.lwn;
    const [local] = sources;
    if (passage || sources.length !== 1 || local.origin !== 'story' || local.author !== 'player'
      || local.receivers.length || local.locationId !== state.locationId || local.unresolvedContact) return;
  }
}

// Use the shared exchange and the work's absolute clock, not a reminder
// or the time when the player happened to start looking.
function earliestVisit({ work, store }, link, locationId) {
  const minutes = work.authoredSite?.(link.from)?.travelMinutes?.[locationId] ?? 0;
  // A later face-to-face delivery places this listener at the origin even
  // without a reply. The cited answer still anchors the agreement itself.
  const atOrigin = link.deliveries?.length ? link.addressed : link.last;
  let departure = atOrigin.snapshot.time;
  // Only a personal sighting can put someone here after their last
  // exchange. A split audience sees the gesture, not the private words.
  let row = link.latest;
  while (row.turn.turnNumber > atOrigin.turn.turnNumber) {
    const { turn, snapshot } = row;
    if (snapshot.locationId !== link.from || snapshot.lwnStop?.inTransit) break;
    const { sources } = turn.trace.lwn;
    const index = sources[0].destinationId ? 1 : 0;
    const gesture = sources[index]?.circle && sources[index].kind === 'speech' && circleSight(sources, index);
    const sight = row.current.some(p => {
      if (p.author !== 'player' || p.relation !== 'observed') return false;
      if (p.kind === 'action') return gesture?.locationId === link.from && p.shared && !p.via && p.excerpt === gesture.original;
      return p.kind === 'observation' && sources.some(s => s.origin === 'story' && s.kind === 'observation' && s.locationId === link.from);
    });
    if (!sight && (!minutes || !link.listener || turn.turnNumber === atOrigin.turn.turnNumber + 1)) break;
    const before = turn.turnNumber === atOrigin.turn.turnNumber + 1 ? atOrigin.snapshot
      : store.readTurnState({ branchId: turn.branchId, turnNumber: turn.turnNumber - 1 });
    if (!before) return;
    verifyAppointmentClock(row, before);
    if (sight) {
      departure = Math.max(departure, snapshot.time);
      break;
    }
    // Passing remarks can displace the last sighting. Step back only on
    // this listener's chain, never by scanning neighbouring story pages.
    if (before.time <= departure) break;
    const { branchId, id, meeting } = link.listener;
    const { prior, direct } = meeting ? guestPointer(store, branchId, meeting, before.turn)
      : { prior: before.actors[id]?.lwnLastWitness, direct: before.actors[id]?.lwnLastExchange };
    if (direct !== link.reference.direct || !Number.isSafeInteger(prior) || prior < direct || prior > before.turn) return;
    if (prior === direct) break;
    row = exchangeReceipt({ store, work }, link.listener, prior, direct, prior === before.turn ? before : undefined);
    if (!row || row.site !== link.from || row.snapshot.locationId !== link.from || row.snapshot.lwnStop?.inTransit) return;
  }
  const earliest = departure + minutes;
  if (Number.isSafeInteger(earliest)) return earliest;
}

// A real exchange opens one opportunity. A later clock tick can reuse it
// only if the prior opportunity was saved, not merely because it is visible.
function availableAt({ work, store }, { branchId, state }, passage, link, date, saved) {
  if (!passage || passage.event || passage.from !== state.time || !(passage.to > passage.from)
    || !link || link.reference.direct !== link.reference.prior || link.last.snapshot.time > state.time
    || link.old.origin.lwnStop?.inTransit || !link.shared.some(p => p.kind === 'performance')) return;
  const then = link.last.snapshot.time;
  let ready = then;
  if (link.previous) {
    if (link.last.snapshot.locationId !== state.locationId || link.last.turn.trace.lwn.sources[0].origin !== 'input'
      || !['text', 'voice'].includes(link.previous.mode)
      || !link.shared.some(p => p.author === 'player' && p.via === link.previous.mode)) return;
  } else {
    if (!beforeTheWalk(work, state, link.last.turn)) return;
    const key = { branchId, turnNumber: state.lwnPrevious.turnNumber };
    const step = store.readTurnByNumber(key);
    if (!step || step.hiddenFromContext) return;
    checkSource(step, work);
    const { sources, passage: trip } = step.trace.lwn;
    const [edge, local] = sources;
    if (!independentLanding(edge) || trip?.event || sources.length !== 2 || local.origin !== 'story'
      || local.author !== 'player' || local.receivers.length || local.unresolvedContact || local.whileWaiting) return;
    // A timed crossing may already have covered all of the other person's
    // journey. Measure from the conversation, not from the player's arrival.
    ready = trip?.to ?? then;
    if (localTime(work.calendar, then).day !== localTime(work.calendar, saved?.passage.to ?? passage.to).day) return;
  }
  const earliest = earliestVisit({ work, store }, link, state.locationId);
  if (earliest === undefined) return;
  if (!date) return ready === state.time ? earliest : undefined;
  requireLwn(saved && date.direct === link.reference.direct && date.revision === link.reference.revision
    && saved.passage.from >= ready && saved.passage.to <= state.time && date.at >= earliest
    && (date.reason === 'road' ? date.at === earliest && saved.passage.from === ready : saved.passage.to >= earliest),
  'LWN_STALE_SOURCE');
  return date.at;
}

export async function lifeBetweenCalls(ports, branch, request, part, handlers) {
  const due = dueCalls(ports.work.calendar, branch.state, request.passage.to);
  if (!due.length) return considerCall(ports, branch, request, part, handlers);
  for (const date of due) {
    const reply = await considerCall(ports, branch, request, part, handlers, date);
    // Only an unprompted call which failed fit *before* dispatch clears this
    // mark. A refusal, an unavailable source or an unusable reply ends the turn.
    if (request.checkedAt !== undefined) return reply;
    request.signal.throwIfAborted();
    request.verifyReturn();
  }
}

async function considerCall(ports, branch, request, part, { identify, write, tool, selectOnly }, date) {
  const { work, budget } = ports;
  const { state } = branch;
  const { passage } = request;
  const { content, packet } = part.quiet;
  const view = JSON.parse(content);
  const read = () => date && datedCall(ports, branch, date);
  const saved = read();
  if (date) request.checkedAt = date.turnNumber;
  const source = date ? saved : recentExchange(ports, branch, view);
  if (!source) return;
  const direct = (source.call ?? source.page).turnNumber;
  let actor;
  if (source.call) {
    const id = date?.id ?? source.call.trace.lwn.sources.at(-1).author;
    if (work.nameOf(id)) actor = { id };
    else {
      const person = callerFromReceipt(ports, branch, source.call);
      if (person?.meeting.id !== id) return;
      actor = { id, person };
    }
  } else actor = identify(source.page, packet, content);
  if (!actor?.id) return;
  const { id, person } = actor;
  const evidence = () => exchange(ports, branch, id, person?.meeting);
  const link = evidence();
  const at = availableAt(ports, branch, passage, link, date, saved);
  if (at === undefined || link.reference.direct !== direct) return;
  const proof = appointment(ports, branch, id, person?.meeting, link);
  if (!proof || proof.onRoad) return;
  const verify = request.verifyReturn;
  request.verifyReturn = () => {
    verify?.();
    person?.verify();
    const current = evidence();
    requireLwn(isDeepStrictEqual(read(), saved) && isDeepStrictEqual(current, link)
      && availableAt(ports, branch, passage, current, date, saved) === at
      && isDeepStrictEqual(appointment(ports, branch, id, person?.meeting, current), proof), 'LWN_STALE_SOURCE');
  };
  const original = { id, direct, revision: link.reference.revision };
  if (at > passage.to) {
    request.nextCheck = { ...original, at, reason: 'road' };
    return;
  }
  const reminder = date?.reason === 'personal' ? localTime(work.calendar, date.at) : undefined;
  const reply = await askVisitor(work, request, id, person, link,
    { waiting: true, independent: true, reference: proof.reference, unprompted: true, reminder }, write, tool);
  if (!reply) return;
  if (reply.name === 'check_back') {
    const later = nextLocalMinute(work.calendar, passage.to, reply.args);
    if (later !== undefined) request.nextCheck = { ...original, at: later, reason: 'personal' };
    return;
  }
  // Only the player's side can place the appointment or receive a message.
  // Do not show this side the candidate's decision, words or private day.
  const earlier = earlierExchange(link.shared, id);
  const here = { earlier, speaker: work.nameOf(id), lastContact: link.previous?.mode,
    place: state.lwnPlace, clock: view.clock };
  if (reply.name === 'send_message') {
    const accepted = await checkInbox(here, view, tool, ({ instruction, tools, details }) => {
      const message = JSON.stringify({ ...details, place: here.place, clock: view.clock,
        inputText: view.inputText, scene: part.text });
      const choice = { role: 'player', signal: request.signal, maxTokens: budget.maxTokens, tools, system: instruction,
        messages: [{ role: 'user', content: message }] };
      if (fitsContent(choice, message, budget)) return selectOnly(choice, [], link);
    });
    if (accepted?.name !== 'receive') return;
    request.verifyReturn();
    if (person) request.privateMeeting = person.meeting;
    return { id, text: reply.args.performance, locationId: link.from, remote: { ...link.reference, mode: 'text' } };
  }
  const choice = contactOptions(ports, request, here, view, proof, tool, true);
  if (!choice || (await selectOnly(choice, [], link))?.name !== 'expect') return;
  request.verifyReturn();
  if (reply.sighting.beforeMeeting && part.text.includes(reply.sighting.beforeMeeting.trim())) return;
  meetHere(request, branch, state, link, id, person, reply.sighting, true);
  if (person) request.privateMeeting = person.meeting;
  return reply;
}

function meetingAfterWalk(ports, branch, request, person, link, pages, write, tool) {
  const { id } = person.meeting;
  function current() {
    const next = request.contact.nextState;
    // The player has now reached a different destination. Their route
    // cannot shorten the visitor's trip from the last signed exchange.
    if (ports.work.calendar) {
      const earliest = earliestVisit(ports, link, next.locationId);
      if (earliest === undefined || next.time < earliest) return;
    }
    return onArrival(ports, branch, link, id, next);
  }
  const reference = current();
  if (!reference) return;
  const verify = request.verifyReturn;
  request.verifyReturn = () => {
    verify();
    requireLwn(isDeepStrictEqual(current(), reference), 'LWN_STALE_SOURCE');
  };
  async function look(ownStep) {
    const confirmed = meetingReference(reference, link, id, ownStep);
    if (!confirmed) return;
    const reply = await askVisitor(ports.work, request, id, person, link,
      { waiting: true, ownStep, independent: ownStep === undefined, reference: confirmed }, write, tool);
    if (reply) request.privateMeeting = { ...person.meeting, lastMove: reference.arrival };
    return reply;
  }
  return { ...pages, look, exchange: link };
}

async function askVisitor(work, request, id, person, link, { waiting, onRoad, ownStep, independent, reference, unprompted, reminder }, write, tool) {
  const { old, shared } = link;
  const mayWrite = independent && waiting && exchangedTexts(link);
  // Rebuild from the other person's side. Never send the location, this
  // turn's words, a clock inferred by the player or the other side's reply.
  const reply = await write(id, '你是 self。current 是你和对方确实有过的交流，place 是你先前的所在地。后来你做了什么，由你自己决定。'
    + (link.originalCount ? 'current 中你答复之后的话都是后来你收到但没有回答的。沉默不等于同意或取消。' : '')
    + (unprompted ? '时间往前走了。没有人正在问你，也不一定有约。只按双方当时实际交流的言行和此刻时间考虑自己的事。闲聊不用续，改了主意也不必找理由。' : '')
    + (reminder ? 'reminder 是你自己之前留的提醒时刻，不是行程，也不是别人给你的指示。' : '')
    + (link.reference.departed ? '你先前已经离开那里。' : '')
    + (ownStep ? 'ownStep 是你自己当时的原话或动作。只凭自己的生活决定。若不是你自己的明确去向、有歧义或改了主意，都不确认。'
      + (waiting ? '你后来真去了那里，此刻还在那里且愿意露面，才用 show_up 只写旁人能看到的你。你不知道谁在那里。'
        : '你自己确实去了那里，此刻还在才用 at_place。无需与谁约好。')
      : waiting ? '只有双方约好了同一个地方、你后来真去了，且你愿意在那儿露面，才用 show_up 亲自表演到来。只写旁人能看到的你，不知道谁在那里，不写别人的反应。'
      : onRoad ? '只有你亲自跟到这段路的落脚点，或本就在刚才和对方停下说话的地方、仍能当面接触，才用 at_place。留在门外不算进屋。'
      : '若你和对方确有唯一明确的约定，后来你真的已到当时约好的地点，用 at_place。约处有歧义或后来改约，不能确认。')
    + '只打算去、还在路上、另有事情、去过又走了或没有把握，不要确认。无需编事，直接答未确认即可。'
    + (mayWrite ? '不写当面对话。' : '不与人交谈。'),
  [waiting ? tool('show_up', '我已亲自到了那里，愿意露面。', { performance: { type: 'string', minLength: 1 } })
    : tool('at_place', onRoad ? '我还和对方在同一处。' : '我已亲自到了那个地方，仍在那里。', {})],
  { self: { id, name: work.nameOf(id) }, current: shared, ownStep, reminder, ...(person && { firstMeeting: person.firstMeeting }) },
  { whereabouts: { independent, mayWrite, unprompted, canWait: unprompted && !reminder }, origin: old.origin, traveller: person, exchange: link });
  if (reply.name === 'check_back') return reply;
  if (reply.name === 'send_message' && reply.args.performance.trim() && reply.args.performance.isWellFormed()) return reply;
  if (independent && reply.name === 'away') {
    request.verifyReturn();
    const { direct, revision, home, homeRevision, exit, departed } = link.reference;
    const anchor = departed ? { fromExit: exit ?? { turnNumber: home, revision: homeRevision } }
      : { fromMeeting: { turnNumber: direct, revision } };
    request.whileAway = { origin: 'apart', kind: 'offstage', author: id, receivers: [id], public: false,
      original: reply.args.experience, locationId: link.from, ...anchor };
    if (person) request.privateMeeting = person.meeting;
    return;
  }
  if (waiting ? reply.name !== 'show_up' || !reply.args.performance.trim() || !reply.args.performance.isWellFormed()
    : reply.name !== 'at_place') return;
  request.verifyReturn();
  const sighting = { metAgain: reference, ...(reply.args.experience && { beforeMeeting: reply.args.experience }) };
  return { id, text: reply.args.performance, sighting };
}

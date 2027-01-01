import { isDeepStrictEqual } from 'node:util';
import { randomUUID } from 'node:crypto';
import { sharedPassage } from './authored-places.mjs';
import { localTime, recordedAt } from './calendar.mjs';
import { fitsContent } from './continuity.mjs';
import { improvisedStop, proposedPlace } from './contact.mjs';
import { verifyFooting } from './theatre-footing.mjs';
import { continuingRoad, verifiedInvitationAt, verifyCompanyCrossing } from './theatre-company.mjs';
import { namedOnRoad, onSameRoad, sharedName } from './theatre-journey.mjs';
import { checkPublishedPlace } from './theatre-prose.mjs';
import { validPortrait } from './theatre-portraits.mjs';
import { checkConversation, contactFor } from './theatre-acquaintances.mjs';
import { signedProjection } from './encounter.mjs';
import { checkSource, printedVoices } from './experience.mjs';
import { playerReceipt } from './player-memory.mjs';
import { makeRoom } from './memory.mjs';
import { sceneReferences } from './scene-continuity.mjs';
import { checkGuestReceipt, guestPointer } from './guest-witness.mjs';
import { departureView } from './outside.mjs';
import { reserveSources, sourceSelection } from './theatre-source.mjs';
import { speakerPages } from './theatre-speakers.mjs';
import { offerWhileAway, whileAway } from './theatre-interval.mjs';
import { canReturnVia, revisitPicker, verifiedStop } from './theatre-revisit.mjs';
import { requireLwn, theatreRevisitMode } from './work.mjs';

// Access belongs to the traveller and the route, not to the person asking.
export function mayVisit(work, from, to, id) {
  if (from === to) return sharedPassage(work, from, to, [id]);
  const name = work.authoredSite?.(to)?.name;
  return sharedPassage(work, from, to, [id]) && (to === work.opening.locationId || work.authoredSite(from).allows(name, to));
}

// Keep the evidence independent of the reader. A mixed page can contain
// an invitation at the origin and a later arrival for other travellers.
export function receiptClock(store, work, { branchId, cycleOriginState }, page, snapshot) {
  const source = { turnId: page.turnId, revision: page.revision, time: snapshot.time };
  const { sources: [edge], passage, walk } = page.trace.lwn;
  const invitedAt = verifiedInvitationAt(work, page, snapshot);
  if (!passage || edge?.origin !== 'input' || !edge.withActors) return source;
  const waiting = edge.receivers.filter(id => !edge.withActors.includes(id));
  const interrupted = edge.interrupted && walk?.turnNumber === page.turnNumber;
  if (!waiting.length && !interrupted) return source;
  // A completed journey and an explicit cut before the invitation can
  // have identical endpoints. Neither endpoint proves when they spoke.
  // A road stop has no authored price: its remaining distance may still
  // have advanced the clock after the invitation.
  const origin = work.authoredSite?.(edge.locationId);
  const travel = origin?.travelMinutes?.[edge.destinationId];
  if (invitedAt === undefined && !edge.interrupted && origin && (!travel || travel > passage.to - passage.from)) return source;
  if (waiting.length) {
    source.origin = edge.locationId;
    source.waiting = waiting;
    source.invitedAt = invitedAt;
  }
  if (interrupted) {
    // Reopen this leg, not today's walk. A second interruption spends
    // the signed remainder of the previous leg, not the full route.
    checkWalk(store, work, { branchId, state: snapshot, cycleOriginState }, page.trace.lwn);
    const before = page.turnNumber === 1 ? cycleOriginState : store.readTurnState({ branchId, turnNumber: page.turnNumber - 1 });
    verifyCompanyCrossing(store, work, page, before, snapshot, store.trustedStatements(page));
    source.invitation = { joined: edge.withActors, excerpt: edge.original };
    source.invitedAt = snapshot.lwnWalk.from;
  }
  return source;
}

export function receiptMinute(source, actorId, site) {
  const stayed = source.waiting && (site ? site === source.origin : source.waiting.includes(actorId));
  return stayed ? source.invitedAt : source.time;
}

// The last contact supplies an identity, never a new audience. Only the
// original person can confirm being at a site reachable from that departure.
export function reunionCandidates(ports, branch, state, stage) {
  const { work, store, budget } = ports;
  const { branchId } = branch;
  const offered = new Map();
  function reachable(ref, to, id) {
    if (ref.locationId === to) return true;
    return mayVisit(work, ref.road ?? ref.locationId, to, id);
  }
  function offer(packet, content, revisitTurn) {
    offered.clear();
    if (!state.lwnAway?.length && !stage?.waiting.length) return content;
    const body = JSON.parse(content);
    const visible = new Map([...body.history, ...(body.recalledHistory ?? [])].map(row => [row.turnNumber, row]));
    const apart = [], approaching = [];
    for (const id of state.lwnAway ?? []) {
      const actor = state.actors[id];
      const ref = actor?.lwnDeparture;
      if (!ref || actor.locationId !== null || !visible.has(ref.turnNumber) || !reachable(ref, state.locationId, id)) continue;
      const when = ref.unseen ? { unconfirmedAt: ref.turnNumber } : { leftAt: ref.turnNumber };
      apart.push({ id, name: work.nameOf(id), ...when });
      offered.set(id, { ref, row: visible.get(ref.turnNumber), site: state.locationId });
    }
    for (const id of stage?.waiting ?? []) {
      const turnNumber = stage.arrival.turnNumber;
      if (!visible.has(turnNumber)) continue;
      const toward = stage.destination;
      const invitation = stage.invitation(id);
      const display = invitation ? { id: 'guest:' + invitation.from } : { id, name: work.nameOf(id) };
      if (toward) approaching.push({ ...display, invitedAt: turnNumber });
      else apart.push({ ...display, leftAt: turnNumber, invited: true });
      const locationId = invitation?.locationId ?? state.actors[id].locationId;
      offered.set(id, { ref: { turnNumber, locationId }, row: visible.get(turnNumber), invited: true, toward, invitation });
    }
    if (!offered.size) return content;
    const choices = { ...(apart.length && { apart }), ...(approaching.length && { approaching }) };
    const candidate = JSON.stringify({ ...body, ...choices });
    if (fitsContent(packet, candidate, budget)) return candidate;
    if (ports.mode.preview) {
      const evidence = sceneReferences(body);
      for (const person of offered.values()) evidence.add(person.ref.turnNumber);
      if (makeRoom(body.history, revisitTurn, history => {
        const reduced = JSON.stringify({ ...body, history, ...choices });
        if (!fitsContent(packet, reduced, budget)) return false;
        content = reduced;
        return true;
      }, evidence)) return content;
    }
    offered.clear();
    return content;
  }
  function recall(id, request, visitor) {
    const { ref, row, site, invited } = offered.get(id);
    const key = { branchId, turnNumber: ref.turnNumber };
    function proof() {
      const turn = store.readTurnByNumber(key);
      const snapshot = store.readTurnState(key);
      const time = work.calendar && snapshot?.time;
      if (invited) {
        requireLwn(turn?.turnId && !turn.hiddenFromContext && turn.inputText === row.input && turn.narrativeText === row.story
          && snapshot?.locationId === branch.state.locationId, 'LWN_STALE_SOURCE');
        if (visitor) {
          const signed = contactFor(turn.trace.lwn, id);
          requireLwn(visitor.meeting.id === id && visitor.prior === ref.turnNumber && stage.invitation(id)
            && isDeepStrictEqual(visitor.meeting.origin, signed?.origin), 'LWN_STALE_SOURCE');
        } else requireLwn(snapshot.actors[id]?.locationId === ref.locationId
          && snapshot.actors[id].lwnLastWitness === ref.turnNumber, 'LWN_STALE_SOURCE');
        const receipt = work.calendar && receiptClock(store, work, branch, turn, snapshot);
        return { receipt, current: signedProjection(store, turn, work, id), turnId: turn.turnId, revision: turn.revision };
      }
      requireLwn(turn?.turnId && !turn.hiddenFromContext && turn.inputText === row.input && turn.narrativeText === row.story
        && snapshot?.locationId === ref.locationId && snapshot.actors?.[id]?.locationId === null
        && isDeepStrictEqual(snapshot.actors[id].lwnDeparture, ref) && reachable(ref, site, id), 'LWN_STALE_SOURCE');
      if (ref.road) {
        const stop = verifiedStop(store, turn, snapshot);
        requireLwn(ports.mode.preview && stop.inTransit && stop.anchor === ref.road
          && isDeepStrictEqual(stageCrossingReader(ports, branch)(stop.arrival).stop, stop), 'LWN_STALE_SOURCE');
      }
      const { current } = departureView({ work, store, branch: { branchId, state: snapshot }, actorId: id });
      return { time, current, turnId: turn.turnId, revision: turn.revision, place: snapshot.lwnPlace };
    }
    const original = proof();
    const priorCheck = request.verifyReturn;
    request.verifyReturn = () => {
      priorCheck?.();
      requireLwn(isDeepStrictEqual(original, proof()), 'LWN_STALE_SOURCE');
    };
    return original;
  }
  function atOrigin(id) {
    const entry = offered.get(id);
    return !!entry && !entry.invited && !state.lwnStop?.inTransit && entry.site === state.locationId
      && entry.ref.locationId === entry.site;
  }
  function lastDeparture(id, request) {
    if (!atOrigin(id)) return;
    const { current, revision } = recall(id, request);
    return { departure: current, departureRevision: revision, departureTurn: offered.get(id).ref.turnNumber };
  }
  async function meet(id, request, perform, tool, sources, visitor) {
    const { ref, site, invited, toward } = offered.get(id);
    const original = recall(id, request, visitor);
    // Destinations and their order come from the departure, never from the
    // player’s whereabouts. The actor may also know the current local time.
    const from = ref.locationId;
    const context = { ...work.project(visitor ? work.guestReader : id), self: { id, name: work.nameOf(id) }, current: original.current };
    if (visitor) {
      delete context.opening;
      context.firstMeeting = visitor.firstMeeting;
    }
    const packet = { role: 'actor', actorId: id, signal: request.signal, maxTokens: budget.maxTokens };
    if (toward) {
      context.toward = toward;
      packet.system = '你是 self。current 是你和同行人快到 toward 时亲历的事。后来你怎么做？只根据自己的经历和打算决定。'
        + '确实已经到了这处，能与同路人相见才用 arrive_together。还在排队、改变主意、去别处或不确定，直接写自己的近况。不替别人决定，不向人说话。';
      packet.tools = [tool('arrive_together', '我后来也已经抵达当时那一站。', {})];
    } else if (invited) {
      packet.system = '你是 self。current 是同行的人动身那一刻你亲历的事。接下来，你怎么做？'
        + '沿着你自己的打算继续，不知道其他人后来做了什么。若你随后已经跟上同行的人，正在一起赶路，用 go_along。'
        + '留下、先走远、打算去但还没赶上或不确定，都只写自己的近况。不向他人说话。';
      packet.tools = [tool('go_along', '我已经跟上，正在一起走。', {})];
    } else {
      const origin = work.authoredSite?.(ref.road ?? from);
      context.places = [{ locationId: from, name: work.authoredSite?.(from)?.name ?? original.place ?? '开场地点' }];
      if (ref.road) context.places.push({ locationId: ref.road, name: origin?.name ?? '开场地点' });
      for (const to of origin?.near ?? []) {
        if (reachable(ref, to, id)) context.places.push({ locationId: to, name: work.authoredSite(to).name });
      }
      packet.system = '你是 self。current 是你离开时的亲历，places 首项是原地，其余是可能的去处。只按自己的经历和打算判断行踪，不知道别人的位置。'
        + '确已到达或回到其中一处才用 at_place；还在路上、去了别处或不确定就直接写一句近况，不用工具。不与别人对话。';
      packet.tools = [tool('at_place', '自己已经抵达的地方，选 places 中的 locationId。', { locationId: { type: 'string', minLength: 1 } })];
    }
    const selection = ports.mode.preview ? sourceSelection() : undefined;
    const finish = reserveSources(ports, branch, id, visitor?.meeting, [id], packet, context, selection?.visible);
    let content, memory, speakers;
    if (ports.mode.preview) {
      speakers = speakerPages(ports, id, ref.turnNumber);
      context.current = speakers.current(original.current, from);
      const guest = visitor && { meeting: visitor.meeting, locationId: from };
      memory = ports.continuity.memoryFor(id, context.current, false, guest, speakers.receipt);
      content = ports.continuity.fit(packet, context, id, [id], new Set([ref.turnNumber]), from,
        undefined, undefined, visitor?.meeting, undefined, memory);
      if (!content) return;
      content = memory.personalNote(packet, content);
      content = speakers.history(packet, content, visitor?.prior ?? state.actors[id].lwnLastExchange, visitor);
      if (visitor?.opening) content = visitor.opening.include(packet, content);
    } else content = JSON.stringify(context);
    if (finish) content = finish(content);
    if (ports.mode.preview && !invited && !sources.some(s => s.inTransit || s.receivers.length)) {
      content = offerWhileAway(packet, content, budget, tool, memory);
    }
    if (!fitsContent(packet, content, budget)) return;
    if (work.calendar) {
      const clock = localTime(work.calendar, state.time);
      const time = invited ? receiptMinute(original.receipt, id) : original.time;
      const then = original.receipt?.waiting && time === undefined ? undefined : recordedAt(work.calendar, time, clock);
      const dated = JSON.stringify({ ...JSON.parse(content), clock, ...(then && { currentRecordedAt: then }) });
      if (fitsContent(packet, dated, budget)) content = dated;
    }
    if (!ports.mode.preview) visitor?.bind(content);
    packet.messages = [{ role: 'user', content }];
    const part = await perform(packet, ports.mode.preview, { speakers, selection });
    if (invited) return part.name === (toward ? 'arrive_together' : 'go_along') ? ref.turnNumber : undefined;
    if (part.name) requireLwn(!part.text.trim(), 'LWN_TOOL');
    if (part.name === 'remember') {
      request.whileAway = whileAway(part, id, { turnNumber: ref.turnNumber, revision: original.revision }, ref.locationId);
    }
    if (part.name !== 'at_place') return;
    const chosen = context.places.find(p => p.locationId === part.args.locationId);
    if (!chosen) return;
    if (chosen.locationId === site) {
      request.contact.rejoin(id);
      return ref.turnNumber;
    }
    if (ports.mode.preview && (chosen.locationId === work.opening.locationId || work.authoredSite?.(chosen.locationId))) {
      const prior = request.verifyReturn;
      request.verifyReturn = () => {
        prior();
        requireLwn(reachable(ref, chosen.locationId, id), 'LWN_STALE_SOURCE');
      };
      request.contact.rejoin(id, chosen.locationId);
      sources.push({ origin: 'whereabouts', kind: 'offstage', author: id, receivers: [id], public: false,
        locationId: chosen.locationId, original: chosen.name, reunionFrom: ref.turnNumber });
    }
  }
  return { offer, meet, atOrigin, lastDeparture, has: id => offered.has(id), invited: id => offered.get(id)?.invited === true };
}

// Passing through an authorised area creates no extra scene or audience.
// The new stay starts at the actual stop, with its original outgoing routes.
function stopVisit(work, before, turnNumber, via, companion) {
  const visit = before.lwnStageVisit;
  if (via === undefined) return visit ?? { locationId: before.locationId, turnNumber };
  requireLwn(!companion && canReturnVia(work, visit?.locationId ?? before.locationId, via), 'LWN_STALE_SOURCE');
  return { locationId: via, turnNumber };
}

function verifyFarewell(store, work, turn, before, after, signed) {
  const data = turn.trace.lwn;
  const audience = checkConversation(data, after.locationId);
  for (const id of audience) {
    if (work.nameOf(id)) {
      requireLwn(before.present.includes(id) && before.actors[id].locationId === before.locationId
        && after.actors[id]?.locationId === before.locationId && !after.present.includes(id)
        && after.actors[id].lwnLastWitness === turn.turnNumber, 'LWN_STALE_SOURCE');
    } else {
      const person = data.guestContacts?.find(member => member.id === id);
      requireLwn(person && validPortrait(person, turnNumber => store.readTurnByNumber({ branchId: turn.branchId, turnNumber }))
        && person.origin.grantTurn < turn.turnNumber
        && guestPointer(store, turn.branchId, person, turn.turnNumber).prior === turn.turnNumber, 'LWN_STALE_SOURCE');
    }
    const perceptions = signedProjection(store, turn, work, id);
    requireLwn(isDeepStrictEqual(signed.filter(row => row.actorId === id),
      [{ actorId: id, perceptionOnly: true, perceptions }]), 'LWN_STALE_SOURCE');
  }
  return data.sources.slice(1);
}

// Use the roster as it stood at the last roadside encounter, not just
// the people who happened to depart in the same instant.
export function travelledRoad({ store, work }, branch, crossing, state, optional = false) {
  const stop = state.lwnStop;
  const n = stop?.arrival;
  requireLwn(stop?.inTransit && Number.isSafeInteger(n) && n > 0 && n <= state.turn, 'LWN_STALE_SOURCE');
  const start = crossing(n, optional);
  if (!start && optional) return;
  const road = continuingRoad(store, work, branch, start, state);
  requireLwn(isDeepStrictEqual(road.stop, stop) && road.edge.destinationId === state.locationId, 'LWN_STALE_SOURCE');
  return road;
}

// A reading just before setting out leaves the published road scene on
// the far side of the cut. Use the signed crossing, not all the voices on
// that page: someone who declined may have replied between two walkers.
function firstLegOf(turn, before, after) {
  const { sources, passage, story, stop } = turn.trace.lwn;
  const [edge, ...performances] = sources;
  requireLwn(edge.inTransit && stop.inTransit && !before.lwnStop?.inTransit && !after.lwnWalk
    && passage?.from === before.time && passage.from < passage.to && !passage.event
    && passage.to === stop.departedAt && after.time === passage.to && after.lwnClockAt === turn.turnNumber,
  'LWN_STALE_SOURCE');
  const company = edge.withActors ?? (edge.withActor ? [edge.withActor] : []);
  const travelling = performances.filter(p => p.origin === 'story' && p.kind === 'performance' && !p.unresolvedContact
    && (company.length ? p.transition === 'accompany' && p.destinationId === after.locationId && company.includes(p.author)
      : p.author === 'player' && p.locationId === after.locationId && p.start === 0 && p.end === story.length));
  if (!travelling.length) return;
  const excerpts = travelling.map(p => story.slice(p.start, p.end));
  return { story, excerpts };
}

export function stageCrossingReader({ store, work }, branch) {
  const { branchId } = branch;
  const revisit = theatreRevisitMode(work.experiment);
  return function crossing(turnNumber, optional = false) {
    const key = { branchId, turnNumber };
    const turn = store.readTurnByNumber(key);
    if (optional && turn?.hiddenFromContext) return;
    const prior = turnNumber === 1 ? branch.cycleOriginState : store.readTurnState({ branchId, turnNumber: turnNumber - 1 });
    const after = store.readTurnState(key);
    requireLwn(turn?.branchId === branchId && turn.turnNumber === turnNumber && !turn.hiddenFromContext
      && prior?.workId === work.revision && prior.turn === turnNumber - 1 && after?.workId === work.revision
      && after.turn === turnNumber && after.lwnPrevious?.turnNumber === turnNumber && after.lwnPrevious.sourceIndex === 0,
    'LWN_STALE_SOURCE');
    checkSource(turn, work);
    const [edge, reply] = turn.trace.lwn.sources;
    const receipt = playerReceipt(turn.inputText, turn.narrativeText);
    const signed = store.trustedStatements(turn);
    const spokeOnTheWay = work.experiment === 'preview' && edge?.kind === 'speech' && edge.circle === true
      && edge.withActors?.length && edge.original === turn.inputText.slice(edge.start, edge.end)
      && edge.original?.trim() && turn.inputText.indexOf(edge.original) === edge.start
      && turn.inputText.lastIndexOf(edge.original) === edge.start;
    const landed = work.experiment === 'preview' && edge?.origin === 'arrival';
    requireLwn(turn.trace.lwn.binding.experiment === work.experiment && (edge?.origin === 'input' || landed) && (edge.kind === 'action' || spokeOnTheWay)
      && edge.author === 'player' && edge.public === false && edge.locationId === prior.locationId
      && edge.destinationId === after.locationId && edge.destinationId !== edge.locationId && edge.destination === after.lwnPlace
      && isDeepStrictEqual(signed.filter(r => r.actorId === receipt.actorId), [receipt]), 'LWN_STALE_SOURCE');
    const id = edge.withActor;
    const group = edge.withActors;
    const residents = work.authoredSite?.(after.locationId)?.residents;
    if (residents) {
      const from = prior.lwnStageVisit?.locationId ?? prior.locationId;
      requireLwn((from === after.locationId || work.authoredSite(from)?.near.includes(after.locationId))
        && (!(id || group?.length) || sharedPassage(work, from, after.locationId, group ?? [id])), 'LWN_STALE_SOURCE');
    }
    if (edge.namedAt !== undefined) requireLwn(group && edge.roadFrom && !edge.storyPlace
      && !work.reservedSite(edge.destination) && !work.authoredSite?.(after.locationId)
      && after.locationId !== work.opening.locationId, 'LWN_STALE_SOURCE');
    if (edge.storyPlace !== undefined) checkPublishedPlace(work, turn, prior, after);
    let waiting, footing, farewell;
    if (reply?.atOrigin) farewell = verifyFarewell(store, work, turn, prior, after, signed);
    if (landed) {
      const road = prior.lwnStop?.inTransit && travelledRoad({ store, work }, branch, crossing, prior);
      footing = verifyFooting(store, work, turn, prior, after, road);
      const anchor = prior.lwnStageVisit?.locationId ?? prior.locationId;
      const destination = work.authoredSite?.(after.locationId);
      if (destination || after.locationId === work.opening.locationId) {
        requireLwn(!edge.revisit && !after.lwnStop && !after.lwnStageVisit
          && edge.destination === (destination?.name ?? '开场地点') && (after.locationId === anchor
            || (sharedPassage(work, anchor, after.locationId, group)
              || !group && residents && work.authoredSite(anchor).near.includes(after.locationId)) && (after.locationId === work.opening.locationId
              || work.authoredSite?.(anchor)?.allows(edge.destination, after.locationId))), 'LWN_STALE_SOURCE');
      }
    } else if (group !== undefined) {
      const separate = verifyCompanyCrossing(store, work, turn, prior, after, signed);
      // A separate response at the destination's entrance is not an arrival.
      // Only people who personally travelled this very road may arrive later.
      if (edge.inTransit) waiting = separate;
      else if (separate.length && prior.lwnStop?.inTransit) {
        const departure = travelledRoad({ store, work }, branch, crossing, prior);
        waiting = separate.filter(id => onSameRoad(departure, [id]));
      }
    }
    else if (id) {
      const guest = turn.trace.lwn.guestContact;
      if (work.experiment === 'preview' && guest) {
        requireLwn(guest.private && guest.id === id && validPortrait(guest, n => store.readTurnByNumber({ branchId, turnNumber: n }))
          && !work.nameOf(id) && guest.lastMove === turnNumber
          && guestPointer(store, branchId, guest, turnNumber).direct === turnNumber, 'LWN_STALE_SOURCE');
        checkGuestReceipt(turn.trace.lwn, guest, after.locationId);
      } else requireLwn(prior.present.includes(id) && after.present.includes(id), 'LWN_STALE_SOURCE');
      requireLwn(isDeepStrictEqual(edge.receivers, [id])
        && reply?.author === id && reply.origin === 'story' && reply.kind === 'performance'
        && reply.transition === 'accompany' && reply.locationId === edge.locationId && reply.destinationId === after.locationId
        && !reply.public && isDeepStrictEqual(reply.receivers, [id]), 'LWN_STALE_SOURCE');
      const perceptions = signedProjection(store, turn, work, id);
      requireLwn(isDeepStrictEqual(signed.filter(r => r.actorId === id), [{ actorId: id, perceptionOnly: true, perceptions }]),
        'LWN_STALE_SOURCE');
    } else requireLwn(!edge.receivers.length, 'LWN_STALE_SOURCE');
    let stop;
    if (after.locationId !== work.opening.locationId && !work.authoredSite?.(after.locationId)) {
      const returning = revisit && edge.revisit;
      const visit = stopVisit(work, prior, turnNumber, returning?.via, group ?? id);
      const road = edge.inTransit && work.experiment === 'preview' && !returning && edge.destination === '途中'
        && after.lwnStop?.inTransit && (!prior.lwnStop?.inTransit || prior.lwnWalk && after.lwnWalk?.turnNumber === turnNumber);
      if (edge.roadFrom !== undefined) {
        const n = edge.roadFrom;
        requireLwn(work.experiment === 'preview' && !edge.inTransit && !returning && prior.lwnStop?.inTransit
          && Number.isSafeInteger(n) && n > 0 && n < turnNumber && n === prior.lwnStop.arrival
          && !work.reservedSite(edge.destination), 'LWN_STALE_SOURCE');
        const departure = travelledRoad({ store, work }, branch, crossing, prior);
        const party = group ? edge.receivers : id ? [id] : [];
        if (edge.namedAt !== undefined) {
          requireLwn(Number.isSafeInteger(edge.namedAt?.turnNumber) && edge.namedAt.turnNumber < turnNumber, 'LWN_STALE_SOURCE');
          const shared = sharedName(store, work, branchId, departure, party, edge.destination, edge.namedAt.turnNumber);
          requireLwn(shared && isDeepStrictEqual(shared.namedAt, edge.namedAt), 'LWN_STALE_SOURCE');
        } else requireLwn(namedOnRoad(departure, edge.destination, party), 'LWN_STALE_SOURCE');
      }
      requireLwn(isDeepStrictEqual(visit, after.lwnStageVisit) && (road || (returning && !id && !group)
        || (landed ? !work.reservedSite(edge.destination) && edge.destination !== '途中' : edge.original.includes(edge.destination))
        || edge.roadFrom !== undefined || edge.storyPlace === true),
        'LWN_STALE_SOURCE');
      if (revisit) {
        stop = verifiedStop(store, turn, after);
        requireLwn(stop.arrival === turnNumber && (returning ? stop.origin === returning.origin && stop.origin < turnNumber
          : stop.origin === turnNumber), 'LWN_STALE_SOURCE');
      }
    }
    const voices = printedVoices(turn);
    const travellers = (group ?? (id ? [id] : [])).map(who => contactFor(turn.trace.lwn, who)).filter(Boolean);
    const invited = (turn.trace.lwn.guestContacts ?? []).filter(p => (waiting ?? farewell?.[0].receivers)?.includes(p.id));
    const firstLeg = stop?.departedAt !== undefined ? firstLegOf(turn, prior, after) : undefined;
    return { turnId: turn.turnId, revision: turn.revision, edge, visit: after.lwnStageVisit, receipt, stop, waiting, footing, farewell, firstLeg,
      walk: after.lwnWalk, voices, travellers, invited, metOnArrival: reply?.metAgain && reply.receivers[0] };
  };
}

// Only an interrupted, timed walk can leave a balance. The place receipt
// carries it through ordinary conversation. Reopen the actual interruptions,
// not every page the player spent on the road.
export function checkWalk(store, work, branch, crossing) {
  const { state, branchId } = branch;
  const walk = state.lwnWalk;
  requireLwn(!!walk === !!crossing?.walk, 'LWN_STALE_SOURCE');
  if (!walk) return;
  const read = (turnNumber, snapshot) => {
    const turn = store.readTurnByNumber({ branchId, turnNumber });
    requireLwn(turn?.branchId === branchId && turn.turnNumber === turnNumber && !turn.hiddenFromContext
      && snapshot?.workId === work.revision && snapshot.turn === turnNumber, 'LWN_STALE_SOURCE');
    checkSource(turn, work);
    verifiedStop(store, turn, snapshot);
    return turn.trace.lwn.passage;
  };
  if (state.turn !== walk.turnNumber) read(state.turn, state);
  let current = state;
  while (current.lwnWalk) {
    const { destinationId, turnNumber, from, remaining } = current.lwnWalk;
    requireLwn(current.lwnStop?.inTransit && destinationId === walk.destinationId
      && Number.isSafeInteger(turnNumber) && turnNumber >= current.lwnStop.arrival && turnNumber <= current.turn,
    'LWN_STALE_SOURCE');
    const then = turnNumber === current.turn ? current : store.readTurnState({ branchId, turnNumber });
    const passage = read(turnNumber, then);
    const before = turnNumber === 1 ? branch.cycleOriginState : store.readTurnState({ branchId, turnNumber: turnNumber - 1 });
    const minutes = before?.lwnWalk?.remaining ?? work.authoredSite?.(before?.locationId)?.travelMinutes?.[destinationId];
    const event = work.calendar?.events.find(e => e.at > before?.time);
    requireLwn(before?.workId === work.revision && before.turn === turnNumber - 1
      && current.lwnStop.anchor === (before.lwnWalk ? before.lwnStop?.anchor : before.locationId)
      && isDeepStrictEqual(then.lwnStop, current.lwnStop) && isDeepStrictEqual(then.lwnWalk, current.lwnWalk)
      && event && passage?.event === event.id && passage.from === before.time && passage.to === event.at
      && event.at === then.time && then.time <= current.time && Number.isSafeInteger(from) && from >= before.time && from < then.time
      && Number.isSafeInteger(minutes) && remaining === minutes - (then.time - from) && remaining >= 0,
    'LWN_STALE_SOURCE');
    current = before;
  }
}

// A stop is not a new map node. Retain the departure site's actual visit,
// even through several stops, without indexing private dialogue as a place.
export function theatreStage({ store, work }, branch, inputText, state) {
  const { state: before } = branch;
  const start = work.opening.locationId;
  const site = id => work.authoredSite?.(id);
  const permanent = id => id === start || !!site(id);
  const proofs = new Map();
  const revisit = theatreRevisitMode(work.experiment);
  let arrival;
  const crossing = stageCrossingReader({ store, work }, branch);
  const visit = before.lwnStageVisit;
  const anchor = visit?.locationId ?? before.locationId;
  requireLwn(permanent(anchor) && !!visit === !permanent(before.locationId), 'LWN_STALE_SOURCE');
  if (before.lwnPrevious) {
    const n = before.lwnPrevious.turnNumber;
    const latest = crossing(n);
    requireLwn(latest.edge.destinationId === before.locationId && latest.edge.destination === before.lwnPlace
      && isDeepStrictEqual(latest.visit, visit), 'LWN_STALE_SOURCE');
    proofs.set(n, latest);
    arrival = { turnNumber: n, revision: latest.revision, companion: latest.edge.withActor, companions: latest.edge.withActors };
    if (revisit && visit) {
      requireLwn(isDeepStrictEqual(latest.stop, before.lwnStop), 'LWN_STALE_SOURCE');
      const { origin } = latest.stop;
      const first = proofs.get(origin) ?? crossing(origin);
      requireLwn(first.stop?.origin === origin && first.stop.locationId === before.locationId
        && first.stop.name === before.lwnPlace && first.stop.anchor === anchor, 'LWN_STALE_SOURCE');
      proofs.set(origin, first);
    }
    if (visit) {
      const origin = proofs.get(visit.turnNumber) ?? crossing(visit.turnNumber);
      const entry = origin.edge.revisit?.via ?? origin.edge.locationId;
      requireLwn(visit.turnNumber <= n && entry === anchor && isDeepStrictEqual(origin.visit, visit), 'LWN_STALE_SOURCE');
      proofs.set(visit.turnNumber, origin);
    }
  } else requireLwn(before.locationId === start, 'LWN_STALE_SOURCE');

  const latest = work.experiment === 'preview' && arrival && proofs.get(arrival.turnNumber);
  checkWalk(store, work, branch, latest);
  const walk = before.lwnWalk;
  const routes = new Map();
  const households = new Map();
  function included(option, party) {
    const residents = households.get(option.locationId);
    return option.together && (!residents || party?.length && party.every(id => residents.includes(id)));
  }
  function offer(id) {
    if (id === before.locationId) return;
    const destination = site(id);
    if (destination?.residents && id !== anchor && !site(anchor)?.near.includes(id)) return;
    const name = destination?.name ?? '开场地点';
    if (destination?.residents) households.set(id, destination.residents);
    const together = destination?.residents ? before.present.some(who => sharedPassage(work, anchor, id, [who]))
      : sharedPassage(work, anchor, id);
    const minutes = walk ? (walk.destinationId === id ? walk.remaining : undefined) : site(anchor)?.travelMinutes?.[id];
    const ownHome = destination?.residents && !together;
    routes.set(id, { locationId: id, name, ...(Number.isSafeInteger(minutes) && { minutes }), ...(ownHome && { alone: true }), ...(together && { together: true }) });
  }
  if (visit) offer(anchor);
  offer(start);
  for (const id of site(anchor)?.suggestions?.(inputText) ?? []) offer(id);

  const picker = revisit ? revisitPicker({ store, work }, branch, anchor, crossing, proofs) : undefined;
  let selected;
  const company = continuingRoad(store, work, branch, latest, before);
  const road = before.lwnStop?.inTransit && company;
  const firstLeg = road && before.lwnClockAt === road.stop.arrival && road.firstLeg;
  if (firstLeg) requireLwn(before.time === road.stop.departedAt, 'LWN_STALE_SOURCE');
  if (company?.followed) arrival.companions = [...(arrival.companions ?? []), ...company.followed];
  const invitations = new Map();
  const waiting = (company?.waiting ?? []).filter(id => {
    const member = company.invited.find(person => person.id === id);
    if (!member) return before.actors[id]?.locationId === company.edge.locationId
      && before.actors[id].lwnLastWitness === arrival.turnNumber && !before.present.includes(id);
    const voice = company.voices.find(p => p.author === id);
    if (!voice || guestPointer(store, branch.branchId, member, before.turn).prior !== arrival.turnNumber) return false;
    invitations.set(id, { from: voice.from, locationId: company.edge.locationId });
    return true;
  });
  function catchUp(ids, guests, agreement) {
    const candidates = agreement ? road?.farewell?.[0].receivers : waiting;
    requireLwn(state.locationId === before.locationId && ids.length && ids.every(id => candidates?.includes(id)), 'LWN_STALE_SOURCE');
    for (const id of ids) {
      if (!work.nameOf(id)) {
        const person = guests?.get(id);
        requireLwn((agreement || person?.pending) && person?.prior === arrival.turnNumber, 'LWN_STALE_SOURCE');
        person.meeting.lastMove = before.turn + 1;
      } else {
        state.actors[id] = { ...state.actors[id], locationId: state.locationId };
        state.present = [...state.present, id];
      }
    }
    state.lwnCaughtUp = [...(before.lwnCaughtUp ?? []), before.turn + 1];
    return { from: arrival.turnNumber, ids, ...(agreement && { agreement }) };
  }
  let verifyReference;
  function sharedDestination(value, party, front) {
    if (!road || !front || !value?.trim() || !value.isWellFormed() || value.includes('\0') || work.reservedSite(value)
      || value === before.lwnPlace || !party.length || new Set(party).size !== party.length
      || !party.every(id => before.present.includes(id) || arrival.companion === id || arrival.companions?.includes(id))) return;
    const { history, recalledHistory = [] } = JSON.parse(front.messages[0].content);
    const visible = [...history, ...recalledHistory];
    if (visible.some(row => row.place === value)) return;
    for (const row of visible.reverse()) {
      if (!row.turnNumber || !row.input.includes(value) && !row.story.includes(value)) continue;
      const read = () => sharedName(store, work, branch.branchId, road, party, value, row.turnNumber);
      const proof = read();
      if (!proof) continue;
      requireLwn(proof.inputText === row.input && proof.narrativeText === row.story, 'LWN_STALE_SOURCE');
      const target = proposedPlace(work, value, proof.source.origin === 'input' ? row.input : row.story);
      if (!target) return;
      verifyReference = () => requireLwn(isDeepStrictEqual(read(), proof), 'LWN_STALE_SOURCE');
      return { ...target, roadFrom: road.stop.arrival, namedAt: proof.namedAt };
    }
  }
  function select(value, excerpt, together, from, packet, party) {
    if (from !== undefined) return picker?.select(packet, from, value, excerpt, together);
    const option = routes.get(value);
    if (option) {
      if (together && (!included(option, party)
        || [value, option.name].some(s => inputText.includes(s) && !excerpt.includes(s)))) return;
      selected = { option, together, party };
      return { destinationId: value, destination: option.name };
    }
    if (!value || value.includes('\0') || work.reservedSite(value) || value === before.lwnPlace) return;
    if (!excerpt.includes(value) && road && (!together || party?.length) && namedOnRoad(road, value, party ?? [])) {
      const place = proposedPlace(work, value, road.edge.original);
      if (place) return { ...place, roadFrom: road.stop.arrival };
    }
    return proposedPlace(work, value, excerpt);
  }

  function arrivedAt(row, id) {
    if (!permanent(id) || row.turnNumber <= 0 || row.turnNumber > before.turn || row.unconfirmed || row.via) return false;
    const snapshot = store.readTurnState({ branchId: branch.branchId, turnNumber: row.turnNumber });
    if (snapshot?.locationId !== id || snapshot.lwnPrevious?.turnNumber !== row.turnNumber) return false;
    const old = crossing(row.turnNumber, true);
    if (!old) return false;
    requireLwn(old.edge.destinationId === id && isDeepStrictEqual(old.receipt, playerReceipt(row.input, row.story)), 'LWN_STALE_SOURCE');
    proofs.set(row.turnNumber, old);
    return true;
  }

  function footing(value, from, packet) {
    if (from !== undefined) {
      const old = picker.select(packet, from, value, '', false);
      if (old && (!old.revisit.via || road && !before.present.length && !road.edge.withActor
        && !road.edge.withActors?.length && !road.followed?.length && !road.waiting?.length)) return old;
      return;
    }
    const option = routes.get(value);
    if (option) {
      // A private home on this route can be identified by the player.
      // Admission is checked separately for the actual party.
      if (!option.together && !option.alone) return;
      // The page may name the stop before its actual travellers are known.
      // Bind those identities before anyone gets asked a question there.
      return { destinationId: value, destination: option.name };
    }
    return improvisedStop(work, value);
  }

  function admitFooting(target, party) {
    const option = routes.get(target.destinationId);
    if (!option) return true;
    if (!party.length && households.has(option.locationId)) {
      selected = { option, together: false };
      return true;
    }
    if (!included(option, party)) return false;
    selected = { option, together: true, party };
    return true;
  }

  function arrive(input, target, party) {
    const { destinationId, destination } = target;
    delete state.lwnCaughtUp;
    if (!target.inTransit) delete state.lwnWalk;
    const group = Array.isArray(party);
    for (const id of group ? party : party ? [party] : []) {
      if (work.nameOf(id)) state.actors[id] = { ...state.actors[id], locationId: destinationId };
    }
    const turnNumber = before.turn + 1;
    arrival = group ? { turnNumber, companions: party } : { turnNumber, companion: party };
    state.lwnPrevious = { turnNumber, sourceIndex: 0 };
    if (permanent(destinationId)) delete state.lwnStageVisit;
    else state.lwnStageVisit = stopVisit(work, before, turnNumber, target.revisit?.via, party);
    if (revisit) {
      if (!state.lwnStageVisit) delete state.lwnStop;
      else state.lwnStop = { locationId: destinationId, name: destination, anchor: state.lwnStageVisit.locationId,
        origin: target.revisit?.origin ?? turnNumber, arrival: turnNumber, ...(target.inTransit && { inTransit: true }) };
    }
    state.locationId = destinationId;
    state.lwnPlace = destination;
    state.present = work.occupants?.(state, destinationId)
      ?? work.opening.present.filter(id => state.actors[id].locationId === destinationId);
    const place = site(target.inTransit && walk ? anchor : before.locationId)?.name ?? before.lwnPlace ?? '开场地点';
    return { ...input, ...target, place,
      ...(group ? { withActors: party } : party && { withActor: party, receivers: [party] }) };
  }

  function verify() {
    picker?.verify();
    verifyReference?.();
    if (company?.followed) requireLwn(isDeepStrictEqual(company, continuingRoad(store, work, branch, latest, before)), 'LWN_STALE_SOURCE');
    for (const [n, original] of proofs) requireLwn(isDeepStrictEqual(original, crossing(n)), 'LWN_STALE_SOURCE');
    if (walk) checkWalk(store, work, branch, latest);
    if (!selected) return;
    const { option: { locationId: id, name }, together, party } = selected;
    requireLwn((site(id)?.name ?? '开场地点') === name
      && isDeepStrictEqual(households.get(id), site(id)?.residents)
      && (!together || sharedPassage(work, anchor, id, party))
      && (id === anchor || id === start || site(anchor)?.allows?.(name, id)), 'LWN_MOVEMENT');
  }
  function depart(input, actorId, interruptedTo) {
    requireLwn(work.experiment === 'preview' && state.locationId === before.locationId
      && (!before.lwnStop?.inTransit || walk && walk.destinationId === interruptedTo), 'LWN_MOVEMENT');
    return arrive(input, { destinationId: randomUUID(), destination: '途中', inTransit: true }, actorId);
  }
  return { options: [...routes.values()], road: road?.edge?.original, routeProof: road, firstLeg, footing, admitFooting, select, sharedDestination, arrive, depart, catchUp, verify,
    earlierStops: picker?.earlierStops, singleAddress: picker?.singleAddress, arrivedAt,
    get entry() { return state.locationId === before.locationId ? latest?.edge : undefined; },
    invitation: id => invitations.get(id),
    waitingAt: invitations.size ? company.edge.locationId : undefined,
    get travellers() { return state.locationId === before.locationId && !road ? latest?.travellers : undefined; },
    get destination() { return !road && waiting.length ? company.edge.destination : undefined; },
    get waiting() { return state.locationId === before.locationId ? waiting : []; },
    get arrival() { return arrival; } };
}

import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { checkSource, hasExchange, projectSources, witnessRows } from './experience.mjs';
import { meetingIndex, verifyMeetingChoices } from './encounter.mjs';
import { stageGuestWitness, stagePassenger } from './guest-witness.mjs';
import { placeIndex, sceneIndex } from './places.mjs';
import { projectPresence } from './presence.mjs';
import { playerReceipt } from './player-memory.mjs';
import { stopReceipt } from './theatre-revisit.mjs';
import { fileCallDates } from './theatre-dates.mjs';
import { archiveParting } from './theatre-parting.mjs';
import { closeStay } from './theatre-stay.mjs';
import { indexVisibleResult } from './theatre-traces.mjs';
import { fileCondition } from './theatre-possession.mjs';
import { archivePersonalNotes } from './memory.mjs';
import { contactMode, exchangeMode, guestWitnessMode, personalInboxMode, proseBoundaryMode, requireLwn, theatreGuestMode, theatrePartingMode, theatreRevisitMode, witnessTimelineMode } from './work.mjs';

const writing = new WeakSet();

function receipt(store, work, request) {
  const { branchId, submitRequestId, inputText, binding } = request;
  const found = store.findSubmission(branchId, submitRequestId);
  if (!found) return null;
  const { turnNumber, turnId } = found;
  const turn = store.readTurnByNumber({ branchId, turnNumber });
  checkSource(turn, work);
  const saved = turn.trace.lwn;
  requireLwn(saved.branchId === branchId && turn.inputText === inputText && !turn.hiddenFromContext
    && isDeepStrictEqual(saved.binding, binding), 'LWN_REQUEST_CONFLICT');
  return { turnId, turnNumber, text: turn.narrativeText, status: saved.status,
    ...(saved.encounter && { encounter: saved.encounter }) };
}

export function assertCurrent(store, branch) {
  const latest = store.readBranch(branch.branchId);
  requireLwn(latest.revision === branch.revision && latest.fgRevision === branch.fgRevision
    && latest.uiRevision === branch.uiRevision && isDeepStrictEqual(latest.state, branch.state), 'LWN_CHANGED');
  requireLwn(!store.readForeground(latest), 'LWN_FOREGROUND');
}

export async function singleWrite(store, work, request, branch, generate, release) {
  requireLwn(branch.state.workId === work.revision, 'LWN_REVISION');
  requireLwn(!writing.has(store), 'LWN_BUSY');
  const prior = receipt(store, work, request);
  if (prior) return prior;
  writing.add(store);
  try {
    const { branchId, inputText, submitRequestId, binding, signal } = request;
    const { text, sources: draft, status, decision, encounter, appearance, outside, verify } = await generate();
    signal.throwIfAborted();
    // Check the selected sources before the general revision guard, with no further async boundary.
    verify?.();
    assertCurrent(store, branch);
    const moved = work.experiment === 'p2b2r2' && draft.some(s => s.transition !== undefined);
    const { nextState, sources } = moved
      ? projectPresence({ work, store, branch, inputText, text, sources: draft })
      : { nextState: request.returning?.fresh ?? request.contact?.nextState ?? { ...branch.state }, sources: draft };
    if (moved) {
      const away = new Set(branch.state.lwnAway);
      for (const { transition, author } of sources) {
        if (transition === 'leave') away.add(author);
        if (transition === 'return') away.delete(author);
      }
      if (away.size) nextState.lwnAway = [...away];
      else delete nextState.lwnAway;
    }
    const lwn = { revision: work.revision, branchId, binding, status, story: text,
      ...(request.passage && { passage: request.passage }),
      ...(request.returning && { return: request.returning.record }),
      ...(request.missingReplies?.length && { missingReplies: request.missingReplies }),
      ...(request.incompleteOpportunity && { incompleteOpportunity: request.incompleteOpportunity }),
      ...(request.offstage && { offstage: request.offstage }),
      ...(request.observedActorId && { observedActorId: request.observedActorId }),
      ...(request.waitedActorId && { waitedActorId: request.waitedActorId }),
      ...(encounter && { encounter }),
      ...(encounter && request.guestReceipt && { guestReceipt: request.guestReceipt }),
      sources: sources.map(s => s.origin === 'input' ? { ...s, original: inputText.slice(s.start, s.end) } : s) };
    if (outside) {
      const { actorId } = outside;
      lwn.outside = outside;
      nextState.actors = { ...nextState.actors, [actorId]: {
        ...nextState.actors[actorId], lwnOutside: branch.state.turn + 1,
      } };
    }
    const turnId = randomUUID();
    if (decision?.outsideTurn) {
      const actor = nextState.actors[decision.actorId];
      requireLwn(actor.lwnOutside === decision.outsideTurn && actor.lwnOutsideUsed !== decision.outsideTurn, 'LWN_STALE_SOURCE');
      nextState.actors[decision.actorId] = { ...actor, lwnOutsideUsed: decision.outsideTurn };
    } else if (decision) nextState.lwnDecisions = [...(branch.state.lwnDecisions ?? []).slice(-63), decision];
    if ((encounter || appearance) && work.retrieve) {
      const event = { reference: encounter ?? appearance, turnNumber: branch.state.turn + 1 };
      nextState.lwnMeetings = [...(branch.state.lwnMeetings ?? []).slice(-31), event];
    }
    const actorResponses = witnessRows(sources, inputText, text, work);
    if (!request.returning && theatrePartingMode(work.experiment)) archiveParting(branch.state, nextState);
    if (!request.returning && work.experiment === 'preview') {
      closeStay(branch.state, nextState);
      if (work.calendar) fileCallDates(store, work.calendar, branch.state, nextState, request, lwn);
      archivePersonalNotes(nextState, sources, branch.state.turn + 1);
      indexVisibleResult(nextState, sources, branch.state.turn + 1);
      if (request.condition) fileCondition(nextState, lwn, request.condition, branch.state.turn + 1);
    }
    if (theatreRevisitMode(work.experiment) && nextState.lwnStageVisit) {
      // Sign the cut on the actual road, never on a proposed departure,
      // a completed journey or a walk interrupted by a calendar event.
      if (request.beforeDeparture && request.passage === request.beforeDeparture && !request.passage.event
        && sources[0]?.inTransit && !nextState.lwnWalk) {
        nextState.lwnStop = { ...nextState.lwnStop, departedAt: request.passage.to };
      }
      lwn.stop = nextState.lwnStop;
      if (nextState.lwnWalk) lwn.walk = nextState.lwnWalk;
      actorResponses.push(stopReceipt(lwn.stop, lwn.walk));
    }
    if (work.experiment === 'theatre-memory' || theatreGuestMode(work.experiment)) actorResponses.push(playerReceipt(inputText, text));
    if (witnessTimelineMode(work.experiment)) {
      for (const { actorId, perceptions } of actorResponses) {
        if (!perceptions.length || !work.nameOf(actorId)) continue;
        const turnNumber = branch.state.turn + 1;
        nextState.actors[actorId] = { ...nextState.actors[actorId], lwnLastWitness: turnNumber,
          ...(exchangeMode(work.experiment) && hasExchange(lwn, actorId) && { lwnLastExchange: turnNumber }) };
      }
    }
    if (request.contact?.journey) {
      const index = placeIndex(lwn.sources);
      if (index) actorResponses.push(index);
      const publicRows = sources.filter(s => s.public && s.locationId);
      if (work.experiment === 'play2' && publicRows.length) nextState.lwnLastPublicTurn = branch.state.turn + 1;
      for (const [locationId, rows] of Map.groupBy(publicRows, s => s.locationId)) {
        actorResponses.push({ actorId: sceneIndex(locationId), perceptionOnly: true,
          perceptions: projectSources(rows, 'public', inputText, text, work) });
      }
    }
    if (request.guestCircle?.size) {
      requireLwn(work.experiment === 'preview' && !request.privateMeeting && !request.meetingChoices && !encounter && !appearance,
        'LWN_ENCOUNTER');
      const joined = new Set(lwn.sources[0]?.withActors);
      lwn.guestContacts = [...request.guestCircle.values()].map(({ meeting }) => joined.has(meeting.id)
        ? { ...meeting, lastMove: branch.state.turn + 1 } : meeting);
      for (const member of lwn.guestContacts) stageGuestWitness(store, branch, nextState, lwn, member);
    } else if (request.privateMeeting) {
      requireLwn(personalInboxMode(work.experiment) && !request.meetingChoices && !encounter && !appearance, 'LWN_ENCOUNTER');
      stageGuestWitness(store, branch, nextState, lwn, request.privateMeeting, true);
    } else if (request.meetingChoices) {
      const selected = verifyMeetingChoices(request.meetingChoices, { store, branch, locationId: nextState.locationId, appearance });
      if (selected && guestWitnessMode(work.experiment)) stageGuestWitness(store, branch, nextState, lwn, selected);
    }
    if (!request.returning && work.experiment === 'preview') stagePassenger(store, branch, nextState, lwn);
    if (contactMode(work.experiment) && (encounter || appearance)) {
      const { id, turnNumber } = encounter ?? appearance;
      requireLwn(!work.nameOf(id) && (encounter ? !appearance && turnNumber === branch.state.turn + 1
        : request.meetingChoices && turnNumber <= branch.state.turn), 'LWN_ENCOUNTER');
      const performance = sources.filter(s => s.author === id && s.public && s.origin === 'story'
        && s.kind === 'performance' && s.locationId === nextState.locationId && s.receivers.includes(id));
      requireLwn(appearance && proseBoundaryMode(work.experiment) ? performance.length > 0 : performance.length === 1, 'LWN_ENCOUNTER');
      if (appearance) lwn.appearance = appearance;
      actorResponses.push({ actorId: meetingIndex(nextState.locationId), perceptionOnly: true,
        perceptions: projectSources(performance, 'public', inputText, text, work) });
    }
    if (work.experiment === 'p2b2r2') {
      const perceptions = projectSources(sources, 'public', inputText, text, work);
      if (perceptions.length) actorResponses.push({ actorId: 'public', perceptionOnly: true, perceptions });
    }
    try {
      const { turnNumber } = store.commitForegroundTurn({
        branchId, expectedRevision: branch.revision, expectedFgRevision: branch.fgRevision,
        expectedUiRevision: branch.uiRevision, nextState,
        turnId, tier: 'lwn', inputText, narrativeText: text,
        actorResponses, trace: { submitRequestId, lwn },
      });
      return { turnId, turnNumber, text, status, ...(encounter && { encounter }) };
    } catch (error) {
      const committed = receipt(store, work, request);
      if (committed) return committed;
      throw error;
    }
  } finally {
    writing.delete(store);
    release?.();
  }
}

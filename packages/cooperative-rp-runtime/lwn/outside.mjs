import { isDeepStrictEqual } from 'node:util';
import { checkSource, circleSight, conversationReply, kinds, landedBefore, ownDeparture, performanceGap, projectSources, spokenAfter } from './experience.mjs';
import { verifyWhileAway } from './theatre-interval.mjs';
import { contactReturnMode, flowMode, playMode, privateContactMode, requireLwn } from './work.mjs';

export function deliveredPrivately(row, id, locationId) {
  return row?.origin === 'input' && row.author === 'player' && kinds.includes(row.kind)
    && row.public === false && row.locationId === locationId && row.receivers.length === 1 && row.receivers[0] === id
    && !row.transition && !Object.hasOwn(row, 'destinationId') && !Object.hasOwn(row, 'address');
}

export { performanceGap };

// A private receipt constrains the whole answer, not just the next sentence.
// A later public question or handoff does not release that receipt.
export function privateInput(sources, id, locationId) {
  const moved = sources.findLastIndex(s => s.origin === 'input' && s.destinationId);
  return sources.some((s, i) => i > moved && deliveredPrivately(s, id, locationId));
}

// A relay answers the first speaker's performance, never the player's
// private input. The speaker and respondent are the only two witnesses.
export function relayWitness(work, sources, id, locationId, prefix, code = 'LWN_DEPARTURE') {
  const first = sources.at(-1);
  const owner = first?.author;
  requireLwn(work.relay && work.nameOf(owner) && work.nameOf(id)
    && work.relay.resolve(owner, first.relayTo) === id && first.origin === 'story' && first.kind === 'performance'
    && first.public === false && first.locationId === locationId && isDeepStrictEqual(first.receivers, [owner, id])
    && first.start === 0 && first.end > 0 && first.end + 2 === prefix.length && prefix.endsWith('\n\n')
    && deliveredPrivately(sources.at(-2), owner, locationId), code);
  return owner;
}

// A can leave first, then B and the player can finish their crossing in the same turn.
// Only that signed crossing can explain a different player location in the final snapshot.
function verifyLaterCrossing(work, snapshot, sources, ref, actorId, signed) {
  const index = ref.sourceIndex + 1;
  const action = sources[index];
  const arrival = sources.at(-1);
  const companion = action?.withActor;
  requireLwn(flowMode(work.experiment) && work.nameOf(companion) && companion !== actorId
    && action.origin === 'input' && action.author === 'player' && action.kind === 'action' && action.public
    && action.locationId === ref.locationId && action.destinationId === snapshot.locationId
    && action.destination === snapshot.lwnPlace && action.receivers.includes(companion)
    && snapshot.lwnPrevious?.turnNumber === ref.turnNumber && snapshot.lwnPrevious.sourceIndex === index
    && snapshot.actors[companion]?.locationId === snapshot.locationId && snapshot.present.includes(companion)
    && (action.createdPlace ? !work.authoredSite?.(snapshot.locationId) && action.original.includes(action.destination)
      : work.allowsTogether?.(ref.locationId, snapshot.locationId))
    && arrival.origin === 'story' && arrival.author === companion && arrival.public && arrival.transition === 'accompany'
    && arrival.locationId === ref.locationId && arrival.destinationId === snapshot.locationId
    && arrival.receivers.includes(companion) && !sources.slice(index).some(s => s.receivers.includes(actorId)), 'LWN_DEPARTURE');
  // A later companion must have signed the move, not a predecessor's private answer.
  const exit = sources[ref.sourceIndex];
  signed(companion, sources, playMode(work.experiment) && !exit.public ? action : exit);
}

// A circle is closed under departures. No later utterance can expand the
// audience again, even when the original address mentioned every speaker.
export function circleSpeaker(sources, actorId, locationId) {
  const question = conversationReply(sources);
  if (question) {
    if (question === sources.at(-1) && (sources.length === 1 || deliveredPrivately(sources[0], question.author, locationId))
      && question.origin === 'story' && question.kind === 'performance' && question.locationId === locationId
      && question.circle && !question.public && !question.transition && question.author !== actorId
      && isDeepStrictEqual(question.address, [actorId]) && isDeepStrictEqual(question.receivers, [question.author, actorId])) {
      return question.receivers;
    }
    return;
  }
  let index = sources[0]?.destinationId ? 1 : 0;
  const prelude = sources[index];
  const responding = sources[index + 1]?.kind === 'observation';
  if (responding) {
    if (prelude.origin !== 'story' || prelude.kind !== 'performance' || prelude.author !== 'player'
      || prelude.locationId !== locationId || prelude.receivers.length || prelude.public) return;
    index++;
  }
  const input = sources[index];
  if (responding ? input.origin !== 'story' : input?.origin !== 'input' || !['speech', 'action'].includes(input.kind)) return;
  if (!input.circle || input.author !== 'player' || input.public !== false || input.locationId !== locationId
    || !input.address?.includes(actorId) || !input.receivers.includes(actorId) || input.transition || input.destinationId) return;
  if (sources[0]?.destinationId && !landedBefore(sources[0], locationId, input.start)) return;
  const audience = new Set(input.receivers);
  let last = -1;
  if (responding && spokenAfter(input, sources[index + 1])) index++;
  const sight = circleSight(sources, index);
  for (const row of sources.slice(index + (sight ? 2 : 1))) {
    const order = input.address.indexOf(row.author);
    if (order <= last || !audience.has(row.author) || row.locationId !== locationId || row.public !== false
      || row.origin !== 'story' || row.kind !== 'performance'
      || !isDeepStrictEqual(row.receivers, row.circle ? [...audience] : [row.author])) return;
    last = order;
    if (row.transition === 'leave') audience.delete(row.author);
    else if (row.transition) return;
  }
  if (input.address.indexOf(actorId) > last && audience.has(actorId)) return [...audience];
}

// A private departure can follow a shared arrival. The signed action and
// performance, not a place name or the speaker's assertion, establish arrival.
function verifyPrivateArrival(work, store, key, turn, snapshot, ref, signed) {
  const { sources } = turn.trace.lwn;
  const { sourceIndex: index, turnNumber } = snapshot?.lwnPrevious ?? {};
  const action = sources[index];
  const companion = action?.withActor;
  const tail = sources.slice(index + 1, ref.sourceIndex);
  const exit = sources[ref.sourceIndex];
  requireLwn(turnNumber === key.turnNumber && Number.isSafeInteger(index) && index >= 0 && index < ref.sourceIndex
    && work.nameOf(companion) && action.origin === 'input'
    && action.author === 'player' && action.kind === 'action' && action.public
    && action.destinationId === ref.locationId && action.destination === snapshot.lwnPlace
    && action.end <= tail.at(-1)?.start && action.locationId !== action.destinationId
    && snapshot.locationId === ref.locationId && privateInput(tail, exit.author, ref.locationId), 'LWN_DEPARTURE');
  if (index === 1 && sources[0].pursuit) {
    const before = store.readTurnState({ ...key, turnNumber: turnNumber - 1 });
    const lead = before?.actors[companion]?.lwnDeparture;
    const chase = sources[0];
    requireLwn(lead?.leading && lead.turnNumber === turnNumber - 1 && lead.route?.destinationId === ref.locationId
      && before.workId === work.revision && before.turn === lead.turnNumber && chase.origin === 'input'
      && chase.locationId === lead.locationId && chase.kind === 'action'
      && chase.author === 'player' && chase.public && chase.destinationId === action.locationId && chase.end === action.start
      && work.allowsTogether?.(lead.locationId, ref.locationId) && action.receivers.includes(companion)
      && tail.every(s => s.origin === 'input' && s.locationId === ref.locationId) && exit.start === 0, 'LWN_DEPARTURE');
    const prior = store.readTurnByNumber({ ...key, turnNumber: lead.turnNumber });
    const attempt = prior?.trace?.lwn?.sources[lead.route.sourceIndex];
    const leader = prior?.trace?.lwn?.sources[lead.sourceIndex];
    requireLwn(attempt?.origin === 'input' && attempt.author === 'player' && attempt.kind === 'attempt'
      && attempt.withActor === companion && attempt.toward === ref.locationId
      && attempt.locationId === lead.locationId && attempt.public && attempt.receivers.includes(companion)
      && leader?.leading && leader.public && leader.author === companion && lead.route.sourceIndex < lead.sourceIndex,
    'LWN_DEPARTURE');
    departureView({ work, store, branch: { branchId: key.branchId, state: before }, actorId: companion });
  } else {
    const arrived = tail.findIndex(s => s.transition === 'accompany');
    const arrival = tail[arrived];
    requireLwn(action.receivers.includes(companion) && (action.createdPlace
      ? !work.authoredSite?.(ref.locationId) && action.original.includes(action.destination)
      : work.allowsTogether?.(action.locationId, ref.locationId))
      && arrival?.public && arrival.destinationId === ref.locationId
      && tail.slice(0, arrived + 1).every((s, i) => s.origin === 'story' && s.author === companion
        && s.kind === 'performance' && s.locationId === action.locationId && s.receivers.includes(companion)
        && s.start === (i ? tail[i - 1].end : 0) && s.end > s.start)
      && tail.slice(arrived + 1).every(s => s.origin === 'input' && s.locationId === ref.locationId), 'LWN_DEPARTURE');
  }
  if (companion !== exit.author) signed(companion, sources, action);
}

// Check the signed exit's own boundaries. Other speakers may write before
// or after it; an offstage note has no range in the foreground narrative.
function verifyPrivateReply(turn, ref, actorId, circle) {
  const { sources } = turn.trace.lwn;
  const before = sources.slice(0, ref.sourceIndex);
  const after = sources.slice(ref.sourceIndex + 1);
  const row = sources[ref.sourceIndex];
  const previous = before.findLast(s => s.origin === 'story' && s.kind !== 'observation');
  const next = after.find(s => s.origin === 'story');
  const story = turn.narrativeText;
  function adjacent(left, right) {
    const gap = performanceGap(story.slice(left.start, left.end), story.slice(right.start, right.end));
    return left.end + gap.length === right.start && story.slice(left.end, right.start) === gap;
  }
  requireLwn((circle || privateInput(before, actorId, ref.locationId))
    && after.every(s => !s.receivers.includes(actorId))
    && (previous ? adjacent(previous, row) : row.start === 0)
    && (next ? adjacent(row, next) : row.end === story.length), 'LWN_DEPARTURE');
}

// Read the actual signed exit, not a synthetic return or an excerpt supplied by a caller.
export function departureView({ work, store, branch, actorId }, witnesses = []) {
  const { branchId, state } = branch;
  const actor = state.actors[actorId];
  const ref = actor?.lwnDeparture;
  const { turnNumber, sourceIndex } = ref ?? {};
  const contactReturn = contactReturnMode(work.experiment);
  requireLwn(work.nameOf(actorId) && !state.present.includes(actorId)
    && (contactReturn ? state.lwnAway?.includes(actorId) : actor?.locationId === null)
    && !actor.localPoint && Number.isSafeInteger(turnNumber) && turnNumber > 0 && turnNumber <= state.turn
    && Number.isSafeInteger(sourceIndex) && sourceIndex >= 0 && ref.locationId === state.locationId
    && ref.localPoint === (state.localPoint ?? null), 'LWN_DEPARTURE');
  const key = { branchId, turnNumber };
  const turn = store.readTurnByNumber(key);
  requireLwn(turn && !turn.hiddenFromContext && turn.branchId === branchId && turn.turnNumber === turnNumber, 'LWN_DEPARTURE');
  checkSource(turn, work);
  const snapshot = store.readTurnState(key);
  const sources = turn.trace.lwn.sources;
  const row = sources[sourceIndex];
  if (ref.unseen) {
    requireLwn(work.experiment === 'preview' && row?.origin === 'apart' && row.transition === 'leave'
      && row.author === actorId && row.locationId === ref.locationId && !witnesses.length && actor.locationId === null
      && (snapshot?.localPoint ?? null) === ref.localPoint
      && isDeepStrictEqual(snapshot?.actors[actorId]?.lwnDeparture, ref), 'LWN_DEPARTURE');
    const current = verifyWhileAway(store, work, turn, actorId);
    return { current, cutoff: { branchId, revision: turn.revision, state: snapshot } };
  }
  const privateExit = privateContactMode(work.experiment) && row?.public === false;
  if (privateExit) {
    const circle = work.experiment === 'preview' && circleSpeaker(sources.slice(0, sourceIndex), actorId, ref.locationId);
    const relay = work.relay && sources[sourceIndex - 1]?.relayTo !== undefined;
    if (relay) {
      const owner = relayWitness(work, sources.slice(0, sourceIndex), actorId, ref.locationId, turn.narrativeText.slice(0, row.start));
      requireLwn(sourceIndex === sources.length - 1 && row.end === turn.narrativeText.length
        && isDeepStrictEqual(row.receivers, [owner, actorId]), 'LWN_DEPARTURE');
      signed(owner, sources);
    } else if (work.experiment === 'preview' && row.onOwn) {
      const before = store.readTurnState({ branchId, turnNumber: turnNumber - 1 });
      requireLwn(ownDeparture(turn.trace.lwn) && sourceIndex === sources.length - 1 && !ref.road
        && before?.workId === work.revision && before.turn === turnNumber - 1 && !before.lwnStop?.inTransit
        && before.locationId === ref.locationId && (before.localPoint ?? null) === ref.localPoint
        && before.present.includes(actorId) && before.actors[actorId]?.locationId === ref.locationId
        && !before.actors[actorId].lwnDeparture && snapshot?.locationId === ref.locationId, 'LWN_DEPARTURE');
    } else if (playMode(work.experiment)) {
      verifyPrivateReply(turn, ref, actorId, circle);
      const arrival = sources.slice(0, sourceIndex).some(s => s.transition === 'accompany' || (s.withActor && s.destinationId))
        || (sources[0]?.pursuit && sources[1]?.destinationId);
      if (arrival) verifyPrivateArrival(work, store, key, turn, snapshot, ref, signed);
    } else {
      requireLwn(sourceIndex === sources.length - 1 && sourceIndex > 0 && row.start === 0 && row.end === turn.narrativeText.length
        && sources.slice(0, sourceIndex).every(s => s.origin === 'input' && s.author === 'player' && !s.withActor)
        && deliveredPrivately(sources[sourceIndex - 1], actorId, ref.locationId), 'LWN_DEPARTURE');
    }
    requireLwn(!witnesses.length && (relay || (row.circle ? circle && isDeepStrictEqual(row.receivers, circle)
      : row.receivers.length === 1 && row.receivers[0] === actorId)) && row.destinationId === null
      && !Object.hasOwn(row, 'leading')
      && (!Object.hasOwn(row, 'afterExit') || work.experiment === 'preview')
      && !Object.hasOwn(row, 'destination') && !Object.hasOwn(ref, 'leading'), 'LWN_DEPARTURE');
  }
  requireLwn(snapshot?.workId === work.revision && snapshot.turn === turnNumber && !snapshot.present.includes(actorId)
    && (snapshot.localPoint ?? null) === ref.localPoint
    && isDeepStrictEqual(snapshot.actors[actorId]?.lwnDeparture, ref)
    && row?.transition === 'leave' && row.author === actorId && row.origin === 'story'
    && row.kind === 'performance' && (row.public === true || privateExit) && row.receivers.includes(actorId)
    && Number.isSafeInteger(row.start) && Number.isSafeInteger(row.end) && row.start >= 0
    && row.start < row.end && row.end <= turn.narrativeText.length, 'LWN_DEPARTURE');
  if (contactReturn) requireLwn(row.locationId === ref.locationId && snapshot.lwnAway?.includes(actorId)
    && (row.destinationId === null || (typeof row.destinationId === 'string' && row.destinationId !== ref.locationId))
    && row.destinationId === actor.locationId && snapshot.actors[actorId].locationId === actor.locationId, 'LWN_DEPARTURE');
  function signed(id, parts, evidence = row) {
    const receipt = store.readVisibleTurn({ ...key, beforeTurn: turnNumber + 1, viewer: { role: 'actor', actorId: id } });
    if (privateContactMode(work.experiment)) requireLwn(receipt?.turnNumber === turnNumber, 'LWN_DEPARTURE');
    const seen = receipt?.perceptions;
    const expected = projectSources(parts, id, turn.inputText, turn.narrativeText, work);
    requireLwn(evidence.receivers.includes(id) && isDeepStrictEqual(seen, expected), 'LWN_DEPARTURE');
    return seen;
  }
  if (snapshot.locationId !== ref.locationId) verifyLaterCrossing(work, snapshot, sources, ref, actorId, signed);
  const current = signed(actorId, sources.slice(0, sourceIndex + 1));
  requireLwn(current.at(-1)?.excerpt.trim(), 'LWN_DEPARTURE');
  for (const id of witnesses) signed(id, sources);
  return { current, cutoff: { branchId, revision: turn.revision, state: snapshot } };
}

export const validExperience = value => typeof value === 'string' && value.trim().length > 0 && value.isWellFormed();

// Forks inherit the original trace; only the current branch supplies rows and snapshots.
export function outsideExperience({ work, store, branch, actorId }) {
  const { state, branchId } = branch;
  const turnNumber = state.actors[actorId]?.lwnOutside;
  if (turnNumber === undefined) return;
  requireLwn(Number.isSafeInteger(turnNumber) && turnNumber > 1 && turnNumber <= state.turn, 'LWN_STALE_SOURCE');
  const key = { branchId, turnNumber };
  const turn = store.readTurnByNumber(key);
  requireLwn(turn?.branchId === branchId && turn.turnNumber === turnNumber && !turn.hiddenFromContext, 'LWN_STALE_SOURCE');
  checkSource(turn, work);
  const record = turn.trace.lwn.outside;
  const before = store.readTurnState({ branchId, turnNumber: turnNumber - 1 });
  const after = store.readTurnState(key);
  requireLwn(record?.actorId === actorId && validExperience(record.experience)
    && before?.workId === work.revision && before.turn === turnNumber - 1
    && isDeepStrictEqual(before.actors[actorId]?.lwnDeparture, record.departure)
    && after?.workId === work.revision && after.turn === turnNumber
    && after.actors[actorId]?.lwnOutside === turnNumber, 'LWN_STALE_SOURCE');
  departureView({ work, store, branch: { branchId, state: before }, actorId });
  return record.experience;
}

export const outsideInstruction = '若有 outsideExperience，只代表本人记得的外出经历、挂念或误会，不是世界定论，不替别人决定，不必说出口。';

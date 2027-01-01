import { isDeepStrictEqual } from 'node:util';
import { checkSource, kinds } from './experience.mjs';
import { requireLwn } from './work.mjs';

const samePoint = (actor, room) => actor.locationId === room.locationId
  && (actor.localPoint ?? null) === (room.localPoint ?? null);

function excerpt(source, text) {
  const { start, end } = source;
  requireLwn(Number.isSafeInteger(start) && Number.isSafeInteger(end)
    && start >= 0 && start < end && end <= text.length, 'LWN_RANGE');
  const part = text.slice(start, end);
  requireLwn(part.isWellFormed(), 'LWN_RANGE');
  return part;
}

function checkDeparture(store, work, branch, id, ref) {
  const { turnNumber, sourceIndex } = ref ?? {};
  requireLwn(Number.isSafeInteger(turnNumber) && turnNumber > 0 && turnNumber <= branch.state.turn
    && Number.isSafeInteger(sourceIndex) && sourceIndex >= 0 && samePoint(ref, branch.state), 'LWN_DEPARTURE');
  const key = { branchId: branch.branchId, turnNumber };
  const prior = store.readTurnByNumber(key);
  requireLwn(prior && !prior.hiddenFromContext, 'LWN_DEPARTURE');
  checkSource(prior, work);
  const row = prior.trace.lwn.sources[sourceIndex];
  const snapshot = store.readTurnState(key);
  requireLwn(row?.origin === 'story' && row.kind === 'performance' && row.author === id
    && row.transition === 'leave' && row.public === true && row.receivers.includes(id)
    && excerpt(row, prior.narrativeText).trim() && snapshot?.workId === work.revision
    && samePoint(ref, snapshot) && !snapshot.present.includes(id)
    && isDeepStrictEqual(snapshot.actors[id]?.lwnDeparture, ref), 'LWN_DEPARTURE');
}

export function projectPresence({ work, store, branch, inputText, text, sources }) {
  const { state } = branch;
  requireLwn(state.workId === work.revision, 'LWN_REVISION');
  requireLwn(typeof text === 'string' && typeof inputText === 'string' && Array.isArray(sources), 'LWN_RANGE');
  const present = new Set(state.present);
  const moved = new Set();
  const nextState = { ...state, actors: { ...state.actors } };
  const actual = [];
  let storyEnd = 0, inputEnd = 0;
  for (const source of sources) {
    const { author, origin, kind, start, end, receivers, transition } = source;
    const input = origin === 'input';
    const part = excerpt(source, input ? inputText : text);
    if (input) {
      requireLwn(author === 'player' && kinds.includes(kind) && start >= inputEnd
        && (source.original === undefined || source.original === part), 'LWN_RANGE');
      inputEnd = end;
    } else {
      requireLwn(origin === 'story' && start === storyEnd, 'LWN_RANGE');
      storyEnd = end;
    }
    requireLwn(typeof source.public === 'boolean' && Array.isArray(receivers)
      && new Set(receivers).size === receivers.length && [...receivers].every(id =>
        work.nameOf(id) || (typeof id === 'string' && id.startsWith('guest:'))), 'LWN_AUDIENCE');
    const fixed = !!work.nameOf(author);
    const returning = transition === 'return';
    if (fixed) requireLwn(kind === 'performance' && (present.has(author) || returning), 'LWN_PRESENCE');
    if (transition !== undefined) {
      requireLwn((returning || transition === 'leave') && fixed && !input && kind === 'performance'
        && part.trim() && source.public && !moved.has(author) && receivers.includes(author)
        && [...present].every(id => receivers.includes(id)), 'LWN_PRESENCE');
    }

    // Sign before departure. Only the returning performer can receive a first
    // segment while absent; no other fixed recipient is added on arrival.
    actual.push({ ...source, receivers: receivers.filter(id => !work.nameOf(id)
      || present.has(id) || (returning && id === author)) });
    if (transition === undefined) continue;
    moved.add(author);
    const actor = { ...state.actors[author] };
    if (returning) {
      requireLwn(!present.has(author) && actor.locationId === null && !actor.localPoint, 'LWN_PRESENCE');
      checkDeparture(store, work, branch, author, actor.lwnDeparture);
      actor.locationId = state.locationId;
      if (state.localPoint !== undefined) actor.localPoint = state.localPoint;
      else delete actor.localPoint;
      delete actor.lwnDeparture;
      present.add(author);
    } else {
      requireLwn(present.has(author) && samePoint(actor, state) && !actor.lwnDeparture, 'LWN_PRESENCE');
      actor.lwnDeparture = { turnNumber: state.turn + 1, sourceIndex: actual.length - 1,
        locationId: state.locationId, localPoint: state.localPoint ?? null };
      actor.locationId = null;
      delete actor.localPoint;
      present.delete(author);
    }
    nextState.actors[author] = actor;
  }
  requireLwn(storyEnd === text.length, 'LWN_RANGE');
  nextState.present = [...present];
  return { nextState, sources: actual };
}

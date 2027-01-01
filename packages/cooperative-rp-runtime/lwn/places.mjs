import { isDeepStrictEqual } from 'node:util';
import { checkSource } from './experience.mjs';
import { nativeFormatMode, requireLwn } from './work.mjs';

// The leading space is outside the fixed actor ID domain. Only the short name is indexed as text.
const indexId = ' lwn:places';

export function sceneIndex(locationId) {
  return ' lwn:scene:' + locationId;
}

export function placeIndex(sources) {
  const perceptions = [];
  for (const [sourceIndex, row] of sources.entries()) {
    if (!row.createdPlace) continue;
    const { destination: excerpt, destinationId, withActor } = row;
    requireLwn(row.origin === 'input' && row.author === 'player' && row.public === true && row.kind === 'action'
      && typeof excerpt === 'string' && excerpt.trim() && row.original.includes(excerpt)
      && typeof destinationId === 'string' && destinationId && destinationId !== row.locationId, 'LWN_MOVEMENT');
    if (withActor) requireLwn(sources.some(s => s.transition === 'accompany' && s.origin === 'story'
      && s.author === withActor && s.public && s.locationId === row.locationId && s.destinationId === destinationId
      && s.receivers.includes(withActor)), 'LWN_MOVEMENT');
    perceptions.push({ author: 'player', relation: 'observed', kind: 'action', excerpt, sourceIndex, destinationId,
      ...(withActor && { withActor }) });
  }
  if (perceptions.length) return { actorId: indexId, perceptionOnly: true, perceptions };
}

// A fork inherits the original trace. The branch-local turn, signed index and final movement snapshot must agree.
function visit(store, work, branchId, turnNumber) {
  const key = { branchId, turnNumber };
  const turn = store.readTurnByNumber(key);
  requireLwn(turn?.branchId === branchId && turn.turnNumber === turnNumber && !turn.hiddenFromContext, 'LWN_STALE_SOURCE');
  checkSource(turn, work);
  const { sources } = turn.trace.lwn;
  const index = placeIndex(sources);
  const signed = store.readVisibleTurn({ ...key, viewer: { role: 'actor', actorId: indexId } });
  requireLwn(index && isDeepStrictEqual(signed?.perceptions, index.perceptions), 'LWN_STALE_SOURCE');
  const snapshot = store.readTurnState(key);
  let last;
  for (const [i, row] of sources.entries()) {
    if (row.origin !== 'input' || !row.destinationId) continue;
    if (last !== undefined) requireLwn(sources[last].destinationId === row.locationId, 'LWN_STALE_SOURCE');
    last = i;
  }
  requireLwn(snapshot?.workId === work.revision && snapshot.turn === turnNumber
    && snapshot.lwnPrevious?.turnNumber === turnNumber && snapshot.lwnPrevious.sourceIndex === last
    && snapshot.locationId === sources[last].destinationId && snapshot.lwnPlace === sources[last].destination, 'LWN_STALE_SOURCE');
  return { turnId: turn.turnId, arrivals: index.perceptions };
}

function openingSite(work, { cycleOriginState: origin, state }) {
  const { locationId, present } = work.opening;
  requireLwn(origin?.turn === 0 && origin.workId === work.revision && state.workId === work.revision
    && origin.locationId === locationId && isDeepStrictEqual(origin.present, present)
    && present.every(id => work.nameOf(id) && origin.actors?.[id]?.locationId === locationId && state.actors?.[id]),
  'LWN_STALE_SOURCE');
  return { destinationId: locationId, excerpt: work.authoredSite?.(locationId)?.name ?? '开场地点',
    residents: present.filter(id => state.actors[id].locationId === locationId) };
}

export function rememberedPlaces(store, work, branch, inputText, prefix) {
  const { state, branchId } = branch;
  const local = work.authoredSite?.(state.locationId);
  if (!state.turn && !local) return;
  let start = Math.max(0, inputText.length - 512);
  if (start && inputText.codePointAt(start - 1) > 0xffff) start++;
  const query = inputText.slice(start);
  const hits = state.turn ? store.recallWitness({ branchId, actorId: indexId, query,
    windowStart: state.turn + 1, beforeTurn: state.turn + 1 }) : [];
  const places = [], refs = new Map(), evidence = new Map();
  for (const { turn, perceptions } of hits) {
    if (!perceptions.some(p => query.includes(p.excerpt))) continue;
    requireLwn(Number.isSafeInteger(turn) && turn > 0 && turn <= state.turn, 'LWN_STALE_SOURCE');
    const record = visit(store, work, branchId, turn);
    for (const row of record.arrivals) {
      if (row.destinationId === state.locationId || !query.includes(row.excerpt)
        || record.arrivals.some(other => other !== row && other.excerpt === row.excerpt)) continue;
      const ref = prefix + '.l' + (places.length + 1);
      refs.set(ref, row);
      evidence.set(turn, record);
      places.push({ ref, name: row.excerpt, turnNumber: turn });
      if (places.length === 4) break;
    }
    if (places.length === 4) break;
  }
  // The starting address is not a named move. It consumes neither a recall hit nor a created-place slot.
  let origin, activeBranch;
  if (nativeFormatMode(work.experiment) && state.locationId !== work.opening.locationId) {
    origin = openingSite(work, branch);
    activeBranch = store.getActiveBranchId();
    const ref = prefix + '.l' + (places.length + 1);
    refs.set(ref, origin);
    places.push({ ref, name: origin.excerpt, turnNumber: 0,
      ...(work.allowsTogether?.(state.locationId, origin.destinationId) && { together: true }) });
  }
  for (const id of local?.suggestions?.(query) ?? []) {
    const { name, present } = work.authoredSite(id);
    const ref = prefix + '.l' + (places.length + 1);
    refs.set(ref, { destinationId: id, excerpt: name, residents: present, adjacent: true });
    places.push({ ref, name, ...(work.allowsTogether?.(state.locationId, id) && { together: true }) });
  }
  if (!places.length) return;
  return { places, resolve(ref, from) {
    const row = refs.get(ref);
    if (row?.adjacent && !work.authoredSite(from)?.allows?.(row.excerpt, row.destinationId)) return;
    return row;
  }, verify() {
    if (origin) {
      requireLwn(store.getActiveBranchId() === activeBranch, 'LWN_CHANGED');
      const current = store.readBranch(branchId);
      requireLwn(current.branchId === branchId && current.state.locationId === state.locationId
        && isDeepStrictEqual(openingSite(work, current), origin), 'LWN_STALE_SOURCE');
    }
    for (const [n, record] of evidence) {
      requireLwn(isDeepStrictEqual(visit(store, work, branchId, n), record), 'LWN_STALE_SOURCE');
    }
  } };
}

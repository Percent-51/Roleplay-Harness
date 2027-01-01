import { isDeepStrictEqual } from 'node:util';
import { meetingIndex, performancesAt, signedProjection } from './encounter.mjs';
import { hasExchange, projectSources } from './experience.mjs';
import { checkGuestReceipt, guestPointer } from './guest-witness.mjs';
import { requireLwn } from './work.mjs';

function publicPerformance(store, work, turn, id, locationId) {
  const rows = performancesAt(turn, id, locationId);
  const expected = projectSources(rows, 'public', turn.inputText, turn.narrativeText, work);
  const { branchId, turnNumber } = turn;
  const index = store.readVisibleTurn({ branchId, turnNumber, viewer: { role: 'actor', actorId: meetingIndex(locationId) } });
  requireLwn(expected.length && index?.turnNumber === turnNumber && isDeepStrictEqual(index.perceptions, expected), 'LWN_STALE_SOURCE');
  return expected[0].excerpt;
}

// The first encounter identifies the guest; only the immediately preceding
// local receipt can grant a one-turn address. Neither is a position registry.
export function recentGuest(store, work, branch, readTurn) {
  const { branchId, state } = branch;
  const { turn: head, locationId } = state;
  function proof() {
    const last = readTurn(head, true);
    const data = last?.trace.lwn;
    if (!data) return;
    const reference = data.encounter ?? data.guestContact;
    if (!reference || (data.encounter && data.guestReceipt !== 'granted')) return;
    const { id, turnNumber } = reference;
    requireLwn(typeof id === 'string' && id.startsWith('guest:') && !work.nameOf(id)
      && Number.isSafeInteger(turnNumber) && turnNumber > 0 && turnNumber <= head
      && !!data.encounter === (turnNumber === head), 'LWN_STALE_SOURCE');
    const first = data.encounter ? last : readTurn(turnNumber, true);
    if (!first) return;
    const original = first.trace.lwn;
    requireLwn(original.encounter?.id === id && original.encounter.turnNumber === turnNumber, 'LWN_STALE_SOURCE');
    for (const turn of new Set([first, last])) {
      const snapshot = store.readTurnState({ branchId, turnNumber: turn.turnNumber });
      requireLwn(snapshot?.workId === work.revision && snapshot.turn === turn.turnNumber
        && snapshot.locationId === locationId, 'LWN_STALE_SOURCE');
    }
    const intro = publicPerformance(store, work, first, id, locationId);
    const meeting = { id, turnNumber, perceptions: signedProjection(store, first, work, id) };
    let receipt;
    if (data.encounter) {
      requireLwn(data.sources.some(s => s.origin === 'input' && s.public && s.author === 'player'
        && s.locationId === locationId && !s.destinationId && s.receivers.includes(id)), 'LWN_STALE_SOURCE');
    } else {
      checkGuestReceipt(data, meeting, locationId);
      if (!data.sources.some(s => s.origin === 'story' && s.author === id && s.receivers.includes(id))) return;
      const point = guestPointer(store, branchId, meeting, head);
      requireLwn(point.prior === head && point.direct === head && hasExchange(data, id), 'LWN_STALE_SOURCE');
      receipt = signedProjection(store, last, work, id);
      if (data.appearance) publicPerformance(store, work, last, id, locationId);
    }
    return { meeting, intro, firstId: first.turnId, lastId: last.turnId, receipt };
  }
  const prior = proof();
  if (!prior) return;
  let end = Math.min(256, prior.intro.length);
  if (prior.intro.codePointAt(end - 1) > 0xffff) end--;
  return { meeting: prior.meeting, excerpt: prior.intro.slice(0, end), verify() {
    requireLwn(isDeepStrictEqual(prior, proof()), 'LWN_STALE_SOURCE');
  } };
}

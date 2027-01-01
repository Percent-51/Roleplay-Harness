import { isDeepStrictEqual } from 'node:util';
import { afterLocalScene, contactSource, hasExchange, incomingMessage, independentLanding, landedBefore, meetingOnArrival, ownDeparture, passengersOf, sightOnReturn, witnessSite } from './experience.mjs';
import { checkCircle } from './theatre-acquaintances.mjs';
import { personalInboxMode, requireLwn, theatreGuestMode } from './work.mjs';

const kind = 'lwn-guest-witness';
const links = 'lwn-guest-introduction';

// A second page of the same encounter may be cited later instead of the
// main portrait. Index only the initial deliveries, not names or dialogue.
export function introductionGrants(store, branch, page) {
  const itemId = String(page);
  const rows = store.readArchivedEntries({ branchId: branch.branchId, kind: links, itemId, throughTurn: branch.state.turn });
  if (!rows.length) return [];
  const [row] = rows;
  const grants = row.payload?.grants;
  requireLwn(rows.length === 1 && row.kind === links && row.itemId === itemId && Array.isArray(grants)
    && grants.length && grants.every((n, i) => Number.isSafeInteger(n) && n > (grants[i - 1] ?? page))
    && grants.at(-1) === row.archivedAtTurn && row.archivedAtTurn <= branch.state.turn, 'LWN_STALE_SOURCE');
  return grants;
}

// The index locates signed rows; it never supplies their contents or selects an identity.
export function guestPointer(store, branchId, meeting, throughTurn) {
  const { id: itemId, turnNumber: firstTurn } = meeting;
  if (throughTurn <= firstTurn) return {};
  const rows = store.readArchivedEntries({ branchId, kind, itemId, throughTurn });
  if (!rows.length) return {};
  const { archivedAtTurn: prior, payload } = rows[0];
  const direct = payload?.exchangeTurn;
  requireLwn(rows.length === 1 && rows[0].kind === kind && rows[0].itemId === itemId && rows[0].title === ''
    && Number.isSafeInteger(prior) && prior > firstTurn && prior <= throughTurn
    && payload?.firstTurn === firstTurn && Object.keys(payload).every(k => k === 'firstTurn' || k === 'exchangeTurn')
    && (direct === undefined || (Number.isSafeInteger(direct) && direct > firstTurn && direct <= prior)), 'LWN_STALE_SOURCE');
  return { prior, direct };
}

export function checkGuestReceipt(lwn, meeting, locationId) {
  const { id, turnNumber } = meeting;
  const [crossing] = lwn.sources;
  const passenger = passengersOf(crossing).find(p => p.id === id);
  const received = lwn.sources.filter(row => row.receivers.includes(id) && (!passenger || row !== crossing));
  if (passenger) {
    requireLwn(lwn.binding?.experiment === 'preview' && landedBefore(crossing, locationId)
      && crossing.withActors?.includes(id) && passenger.turnNumber === turnNumber
      && passenger.lastMove === crossing.afterPage + 1 && isDeepStrictEqual(passenger.origin, meeting.origin), 'LWN_STALE_SOURCE');
    const contact = lwn.guestContacts?.find(member => member.id === id) ?? (lwn.guestContact?.id === id ? lwn.guestContact : undefined);
    if (!received.length) {
      requireLwn(!contact, 'LWN_STALE_SOURCE');
      return;
    }
    requireLwn(contact?.lastMove === passenger.lastMove, 'LWN_STALE_SOURCE');
  }
  if (lwn.binding?.experiment === 'preview' && lwn.guestContacts) return checkCircle(lwn, meeting, locationId);
  if (personalInboxMode(lwn.binding?.experiment)) {
    const contact = lwn.guestContact;
    requireLwn(contact?.id === id && contact.turnNumber === turnNumber && typeof contact.private === 'boolean', 'LWN_STALE_SOURCE');
    if (contact.private) {
      const theatre = theatreGuestMode(lwn.binding.experiment);
      if (theatre) requireLwn(meeting.origin && isDeepStrictEqual(contact.origin, meeting.origin), 'LWN_STALE_SOURCE');
      const edge = contactSource(lwn.sources);
      if (lwn.binding.experiment === 'preview' && edge?.remote) {
        requireLwn(!contact.reunionFrom, 'LWN_STALE_SOURCE');
        locationId = witnessSite(lwn, id, locationId);
        if (edge.origin === 'story') {
          requireLwn(incomingMessage(lwn, id), 'LWN_STALE_SOURCE');
          return;
        }
      }
      const solo = received[0];
      if (lwn.binding?.experiment === 'preview' && solo?.origin === 'apart') {
        requireLwn(received.length === 1 && solo === lwn.sources.at(-1) && !contact.reunionFrom
          && solo.author === id && solo.public === false && (solo.locationId === locationId
            || (solo.fromMeeting || solo.fromExit) && lwn.sources.length === 2 && edge.locationId === locationId
            || solo.fromMeeting && lwn.sources.length === 3 && independentLanding(edge) && edge.destinationId === locationId)
          && isDeepStrictEqual(solo.receivers, [id]) && !lwn.encounter && !lwn.appearance, 'LWN_STALE_SOURCE');
        return;
      }
      if (lwn.binding.experiment === 'preview' && solo?.origin === 'story' && (solo.metAgain || solo.onOwn)) {
        const after = edge !== lwn.sources[0] && afterLocalScene(lwn);
        requireLwn(!lwn.encounter && !lwn.appearance && received.length === 1
          && (after || (lwn.sources.length === 1 || sightOnReturn(lwn) || meetingOnArrival(lwn)) && solo.start === 0)
          && solo.author === id && solo.kind === 'performance' && solo.end === lwn.story.length
          && solo.locationId === locationId && solo.public === false && isDeepStrictEqual(solo.receivers, [id])
          && (solo.onOwn ? !solo.metAgain && !contact.reunionFrom : contact.lastMove > turnNumber)
          && (!solo.transition && !solo.destinationId || ownDeparture(lwn)), 'LWN_STALE_SOURCE');
        return;
      }
      if (lwn.binding.experiment === 'preview' && edge?.withActor === id) {
        const [, reply] = lwn.sources;
        requireLwn(!lwn.encounter && !lwn.appearance && contact.lastMove > turnNumber
          && lwn.sources.length === 2 && edge.origin === 'input' && edge.author === 'player' && edge.kind === 'action'
          && edge.locationId !== locationId && reply?.origin === 'story' && reply.kind === 'performance'
          && reply.author === id && reply.transition === 'accompany' && reply.start === 0 && reply.end === lwn.story.length
          && lwn.sources.every(s => s.locationId === edge.locationId && s.destinationId === locationId
            && s.public === false && !s.address && isDeepStrictEqual(s.receivers, [id])), 'LWN_STALE_SOURCE');
        return;
      }
      const arrived = theatre && landedBefore(edge, locationId, received[0]?.start);
      const farewell = received.at(-1);
      if (lwn.binding.experiment === 'preview' && farewell?.transition === 'leave') {
        const [address] = received;
        requireLwn(!lwn.encounter && !lwn.appearance && received.length === 2 && lwn.sources.length === 2 + Number(arrived)
          && address.origin === 'input' && address.author === 'player' && address.kind === 'action' && !address.transition
          && !address.destinationId && farewell === lwn.sources.at(-1) && farewell.origin === 'story'
          && farewell.author === id && farewell.kind === 'performance' && farewell.destinationId === null
          && farewell.start === 0 && farewell.end === lwn.story.length && lwn.story.trim()
          && received.every(s => s.public === false && isDeepStrictEqual(s.receivers, [id]) && s.locationId === locationId
            && !s.address && (s === farewell || s.afterExit === undefined) && !s.afterParting && !s.experience && !s.circle), 'LWN_STALE_SOURCE');
        return;
      }
      requireLwn(!lwn.encounter && !lwn.appearance && received.length === lwn.sources.length - Number(arrived)
        && received.some(s => s.origin === 'input') && received.every(s => s.public === false && s.receivers.length === 1
          && s.locationId === locationId && !s.destinationId && !s.transition && !s.address
          && (s.origin === 'input' ? s.author === 'player' && ['speech', 'action'].includes(s.kind)
            : s.origin === 'story' && s.author === id && s.kind === 'performance')), 'LWN_STALE_SOURCE');
      return;
    }
  }
  requireLwn(!lwn.encounter && (!lwn.appearance || (lwn.appearance.id === id && lwn.appearance.turnNumber === turnNumber))
    && received.some(row => row.origin === 'input') && received.every(row => row.locationId === locationId
      && (row.origin === 'input' ? row.public && row.author === 'player' && !row.destinationId
        : row.origin === 'story' && row.author === id && row.kind === 'performance')), 'LWN_STALE_SOURCE');
}

export function stageGuestWitness(store, branch, nextState, lwn, meeting, privateDelivery = false) {
  const archivedAtTurn = branch.state.turn + 1;
  if (personalInboxMode(lwn.binding?.experiment) && !lwn.guestContacts) {
    lwn.guestContact = { id: meeting.id, turnNumber: meeting.turnNumber, private: privateDelivery,
      ...(theatreGuestMode(lwn.binding.experiment) && { origin: meeting.origin }),
      ...(meeting.reunionFrom && { reunionFrom: meeting.reunionFrom }) };
    if (lwn.binding.experiment === 'preview') {
      const lastMove = lwn.sources[0]?.withActor === meeting.id ? archivedAtTurn : meeting.lastMove;
      if (lastMove) lwn.guestContact.lastMove = lastMove;
      if (meeting.also) {
        requireLwn(privateDelivery && meeting.origin.grantTurn === archivedAtTurn, 'LWN_ENCOUNTER');
        lwn.guestContact.also = meeting.also;
        for (const page of new Set(meeting.also.map(p => p.turnNumber))) {
          const grants = [...introductionGrants(store, branch, page), archivedAtTurn];
          nextState.pendingArchives = [...(nextState.pendingArchives ?? []),
            { kind: links, itemId: String(page), title: '', payload: { grants }, archivedAtTurn }];
        }
      }
    }
  }
  archiveWitness(store, branch, nextState, lwn, meeting);
}

// Reaching a stop is a personal experience, not an exchange. A subsequent
// address on the same turn already archives that person's combined receipt.
export function stagePassenger(store, branch, nextState, lwn) {
  for (const passenger of passengersOf(lwn.sources[0])) {
    if (lwn.guestContact?.id === passenger.id || lwn.guestContacts?.some(g => g.id === passenger.id)) continue;
    archiveWitness(store, branch, nextState, lwn, passenger);
  }
}

function archiveWitness(store, branch, nextState, lwn, meeting) {
  const archivedAtTurn = branch.state.turn + 1;
  checkGuestReceipt(lwn, meeting, nextState.locationId);
  const exchangeTurn = hasExchange(lwn, meeting.id) ? archivedAtTurn
    : guestPointer(store, branch.branchId, meeting, branch.state.turn).direct;
  const payload = { firstTurn: meeting.turnNumber, ...(exchangeTurn && { exchangeTurn }) };
  nextState.pendingArchives = [...(nextState.pendingArchives ?? []),
    { kind, itemId: meeting.id, title: '', payload, archivedAtTurn }];
}

import { isDeepStrictEqual } from 'node:util';
import { readTeamStoreChangeStamp } from '../team-engine/store.mjs';
import { fitsContent } from './continuity.mjs';
import { signedProjection } from './encounter.mjs';
import { checkSource } from './experience.mjs';
import { checkGuestReceipt, guestPointer } from './guest-witness.mjs';
import { stageCrossingReader } from './theatre-stage.mjs';
import { requireLwn, theatrePartingMode } from './work.mjs';

const kind = 'lwn-parting';
const startOf = state => state.lwnPrevious?.turnNumber ?? 0;

// One cold pointer per stay, regardless of how many people may have plans.
export function archiveParting(before, after) {
  if (after.locationId === before.locationId) return;
  const entry = { kind, itemId: String(startOf(before)), title: '', payload: {}, archivedAtTurn: before.turn + 1 };
  after.pendingArchives = [...(after.pendingArchives ?? []), entry];
}

// The receipt is always an intention. Only this branch's first crossing out
// of that stay and the inbox immediately before it can establish completion.
export function readParting({ store, work }, branch, actorId, turnNumber) {
  const { branchId, state } = branch;
  if (!theatrePartingMode(work.experiment) || !Number.isSafeInteger(turnNumber) || turnNumber < 1 || turnNumber >= state.turn) return;
  const key = { branchId, turnNumber };
  const turn = store.readTurnByNumber(key);
  if (!turn || turn.hiddenFromContext) return;
  requireLwn(turn.branchId === branchId && turn.turnNumber === turnNumber && turn.turnId && Number.isSafeInteger(turn.revision)
    && turn.tier === 'lwn' && turn.trace?.lwn?.binding?.experiment === work.experiment, 'LWN_STALE_SOURCE');
  checkSource(turn, work);
  const data = turn.trace.lwn;
  const choice = data.sources.find(s => s.origin === 'story' && s.author === actorId
    && (s.afterParting !== undefined || work.experiment === 'preview' && s.leftInView !== undefined));
  if (!choice) return;
  const { locationId, afterParting, leftInView } = choice;
  const at = n => {
    const snapshot = store.readTurnState({ branchId, turnNumber: n });
    requireLwn(snapshot?.turn === n && snapshot.workId === work.revision, 'LWN_STALE_SOURCE');
    return snapshot;
  };
  const chosen = at(turnNumber);
  const start = startOf(chosen);
  requireLwn(chosen.locationId === locationId && start <= turnNumber && choice.kind === 'performance' && !choice.transition
    && choice.public === false && choice.receivers.includes(actorId)
    && (afterParting === undefined || typeof afterParting === 'string' && afterParting.trim() && afterParting.isWellFormed()),
  'LWN_STALE_SOURCE');
  const itemId = String(start);
  const rows = store.readArchivedEntries({ branchId, kind, itemId, throughTurn: state.turn });
  if (!rows.length) return;
  const { archivedAtTurn: endedAt } = rows[0];
  requireLwn(Number.isSafeInteger(endedAt) && endedAt > turnNumber && endedAt <= state.turn
    && isDeepStrictEqual(rows, [{ kind, itemId, title: '', payload: {}, archivedAtTurn: endedAt }]), 'LWN_STALE_SOURCE');
  const before = endedAt - 1 === turnNumber ? chosen : at(endedAt - 1);
  requireLwn(before.locationId === locationId && startOf(before) === start, 'LWN_STALE_SOURCE');
  const meeting = data.guestContact;
  if (meeting) {
    requireLwn(meeting.id === actorId && meeting.private, 'LWN_STALE_SOURCE');
    checkGuestReceipt(data, meeting, locationId);
    if (guestPointer(store, branchId, meeting, endedAt - 1).prior !== turnNumber) return;
  } else {
    if (before.actors[actorId]?.lwnLastWitness !== turnNumber) return;
    requireLwn(chosen.present.includes(actorId) && chosen.actors[actorId]?.lwnLastWitness === turnNumber
      && chosen.actors[actorId].locationId === locationId && before.present.includes(actorId)
      && before.actors[actorId].locationId === locationId, 'LWN_STALE_SOURCE');
  }
  const crossing = stageCrossingReader({ store, work }, branch)(endedAt, true);
  if (!crossing || crossing.edge.withActor === actorId || crossing.edge.withActors?.includes(actorId)
    || crossing.metOnArrival === actorId) return;
  // A fresh personal invitation supersedes an older plan, even if declined.
  if (crossing.edge.withActors && crossing.edge.receivers.includes(actorId)
    || crossing.farewell?.[0].receivers.includes(actorId)) return;
  requireLwn(crossing.edge.locationId === locationId && crossing.turnId && Number.isSafeInteger(crossing.revision), 'LWN_STALE_SOURCE');
  if (!meeting) {
    const after = at(endedAt);
    const actor = after.actors[actorId];
    requireLwn(actor?.locationId === locationId && !after.present.includes(actorId), 'LWN_STALE_SOURCE');
    if (actor.lwnLastWitness !== turnNumber) {
      // A missed visit is not a new conversation. Only the person who
      // stayed may have signed their own account on the crossing itself.
      const page = store.readTurnByNumber({ branchId, turnNumber: endedAt });
      const note = page?.trace?.lwn?.sources?.at(-1);
      requireLwn(actor.lwnLastWitness === endedAt && actor.lwnLastExchange === turnNumber
        && page?.branchId === branchId && page.turnNumber === endedAt
        && page.turnId === crossing.turnId && page.revision === crossing.revision && !page.hiddenFromContext
        && note?.origin === 'apart' && note.author === actorId && note.locationId === locationId
        && note.fromMeeting?.turnNumber === turnNumber && note.fromMeeting.revision === turn.revision, 'LWN_STALE_SOURCE');
      signedProjection(store, page, work, actorId);
    }
  }
  const perceptions = signedProjection(store, turn, work, actorId);
  const signed = store.trustedStatements(turn).filter(row => row.actorId === actorId);
  requireLwn(isDeepStrictEqual(signed, [{ actorId, perceptionOnly: true, perceptions }]), 'LWN_STALE_SOURCE');
  return { afterParting, ...(leftInView && { leftInView }), endedAt, turnId: turn.turnId, revision: turn.revision, crossingId: crossing.turnId,
    crossingRevision: crossing.revision };
}

// Project only the actor's final, already-bound history. No cross-scene
// input, time, location or extra remembered text is added to the packet.
export function theatreParting(ports, branch) {
  const batches = [];
  function project(actorId, rows) {
    const proofs = [];
    const stamp = readTeamStoreChangeStamp(ports.store);
    for (const { turnNumber, perceptions } of rows) {
      for (const item of perceptions ?? []) {
        if (item.author !== actorId || !item.private) continue;
        const compact = Object.hasOwn(item, '分别后我打算做的事');
        if (!compact && item.kind !== 'afterPartingPlan') continue;
        const original = readParting(ports, branch, actorId, turnNumber);
        if (!original) continue;
        const act = item.inView ? original.leftInView : original.afterParting;
        requireLwn(act && act === (compact ? item.分别后我打算做的事 : item.excerpt), 'LWN_STALE_SOURCE');
        if (compact) {
          item.分别后我实际做的事 = act;
          delete item.分别后我打算做的事;
        } else item.kind = 'afterPartingDone';
        proofs.push({ turnNumber, original });
      }
    }
    if (!proofs.length) return;
    // Bind the stamp to this actor's actual projection, before the budget
    // callback or any other opportunity for a write. No cross-turn cache.
    const verified = typeof stamp === 'symbol' && stamp === readTeamStoreChangeStamp(ports.store)
      ? { stamp, branchId: branch.branchId, head: branch.state.turn, revision: ports.work.revision } : undefined;
    return () => batches.push({ actorId, proofs, verified });
  }
  function render(packet, content) {
    const sent = JSON.parse(content);
    const bind = project(packet.actorId, [...sent.history, ...(sent.recalledHistory ?? [])]);
    if (!bind) return content;
    bind();
    const result = JSON.stringify(sent);
    requireLwn(fitsContent(packet, result, ports.budget), 'LWN_BUDGET');
    return result;
  }
  function verify() {
    if (!batches.length) return;
    const stamp = readTeamStoreChangeStamp(ports.store);
    for (const { actorId, proofs, verified } of batches) {
      if (verified && verified.stamp === stamp && verified.branchId === branch.branchId
        && verified.head === branch.state.turn && verified.revision === ports.work.revision) continue;
      for (const { turnNumber, original } of proofs) {
        requireLwn(isDeepStrictEqual(readParting(ports, branch, actorId, turnNumber), original), 'LWN_STALE_SOURCE');
      }
    }
  }
  return { render, project, verify };
}

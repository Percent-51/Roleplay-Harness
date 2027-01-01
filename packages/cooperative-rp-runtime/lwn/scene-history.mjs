import { isDeepStrictEqual } from 'node:util';
import { readTeamStoreChangeStamp } from '../team-engine/store.mjs';
import { actorHistory } from '../team-engine/turn-evidence.mjs';
import { checkSource, projectSources } from './experience.mjs';
import { receiptPage } from './inbox.mjs';
import { sceneIndex } from './places.mjs';
import { requireLwn } from './work.mjs';

// One fit, one actual audience. A movement can contain observations at both ends.
export function sceneHistory(store, work, branchId, state, locationId, audience, project) {
  requireLwn(locationId, 'LWN_MOVEMENT');
  const index = sceneIndex(locationId);
  const stamp = readTeamStoreChangeStamp(store);
  const page = typeof stamp === 'symbol' && receiptPage(store, branchId, index);
  const originals = new Map();
  const listeners = [...audience];
  function candidate(n) {
    const turn = originals.get(n) ?? (page ? page.get(n) : store.readTurnByNumber({ branchId, turnNumber: n }));
    requireLwn(turn?.branchId === branchId && turn.turnNumber === n, 'LWN_STALE_SOURCE');
    if (turn.hiddenFromContext) return;
    const row = project(turn, listeners, locationId);
    if (row) originals.set(n, turn);
    return row;
  }

  const indexed = listeners.filter(id => work.nameOf(id));
  function latest(cutoff) {
    const at = cutoff === state.turn ? state : store.readTurnState({ branchId, turnNumber: cutoff });
    requireLwn(at?.workId === work.revision && at.turn === cutoff, 'LWN_STALE_SOURCE');
    // Upper bounds only: even on the same turn each person might have heard a different part.
    const limits = [at.lwnLastPublicTurn];
    if (at.locationId !== locationId) limits.push(at.lwnPrevious?.turnNumber);
    for (const id of indexed) {
      requireLwn(at.actors?.[id], 'LWN_STALE_SOURCE');
      limits.push(at.actors[id].lwnLastWitness);
    }
    if (limits.includes(undefined)) return;
    requireLwn(limits.every(n => Number.isSafeInteger(n) && n > 0 && n <= cutoff), 'LWN_STALE_SOURCE');
    return Math.min(...limits);
  }

  function scan(add) {
    let misses = 0;
    for (let cutoff = state.turn; cutoff > 0;) {
      // Skip the snapshot only when this page already has a shared projection, not
      // merely a location receipt from somebody else's time in the room.
      let n = cutoff;
      let row = page && page.adjacent(cutoff) && candidate(cutoff);
      if (!row) {
        n = latest(cutoff);
        if (n === undefined) break;
        row = candidate(n);
      }
      if (row ? !add(row) : ++misses >= 64) return false;
      cutoff = n - 1;
    }
    return true;
  }

  const local = turn => turn.trace.lwn.sources.filter(s => s.public && s.locationId === locationId);
  function verifyTurn(turn, row, original, paged) {
    const { turnNumber } = row;
    requireLwn(turn?.branchId === branchId && turn.turnNumber === turnNumber && !turn.hiddenFromContext
      && turn.turnId && turn.turnId === original.turnId && Number.isSafeInteger(turn.revision)
      && turn.revision === original.revision, 'LWN_STALE_SOURCE');
    checkSource(turn, work);
    const sources = local(turn);
    requireLwn(isDeepStrictEqual(sources, original.sources)
      && isDeepStrictEqual(project(turn, listeners, locationId), row), 'LWN_STALE_SOURCE');
    // The location receipt covers all public segments there, before audience filtering
    // and anonymisation. Each listener must also actually have received their own view.
    const signed = paged && { actorResponses: store.trustedStatements(turn) };
    for (const actorId of [index, ...listeners]) {
      const expected = actorId === index ? projectSources(sources, 'public', turn.inputText, turn.narrativeText, work)
        : projectSources(turn.trace.lwn.sources, actorId, turn.inputText, turn.narrativeText, work);
      const seen = signed ? actorHistory(signed, actorId) : store.readVisibleTurn({ branchId, turnNumber,
        viewer: { role: 'actor', actorId }, beforeTurn: state.turn + 1 });
      requireLwn(expected.length && (signed || seen?.turnNumber === turnNumber)
        && isDeepStrictEqual(seen?.perceptions, expected), 'LWN_STALE_SOURCE');
    }
  }

  function bind(content) {
    const { history, recalledHistory = [] } = JSON.parse(content);
    const used = [...history, ...recalledHistory].filter(row => row.turnNumber);
    const proofs = used.map(row => {
      const turn = originals.get(row.turnNumber);
      requireLwn(turn, 'LWN_STALE_SOURCE');
      return { row, turnId: turn.turnId, revision: turn.revision, sources: structuredClone(local(turn)) };
    });
    let verified;
    function verify() {
      const now = readTeamStoreChangeStamp(store);
      if (typeof now === 'symbol' && verified === now) return;
      const paged = typeof now === 'symbol' && now === stamp && originals.size > 0;
      for (const proof of proofs) {
        const { turnNumber } = proof.row;
        const turn = paged ? originals.get(turnNumber) : store.readTurnByNumber({ branchId, turnNumber });
        verifyTurn(turn, proof.row, proof, paged);
      }
      verified = typeof now === 'symbol' && now === readTeamStoreChangeStamp(store) ? now : undefined;
    }
    verify();
    originals.clear();
    return verify;
  }
  return { candidate, scan, bind };
}

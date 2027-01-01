import { isDeepStrictEqual } from 'node:util';
import { fitsContent } from './continuity.mjs';
import { checkSource, playerHistory } from './experience.mjs';
import { makeRoom } from './memory.mjs';
import { playerReceipt } from './player-memory.mjs';
import { stageCrossingReader } from './theatre-stage.mjs';
import { requireLwn } from './work.mjs';

const kind = 'lwn-stay';

// The exit is committed together with the turn. No text, guest dossier or
// inventory is copied. Forking inherits only exits that already happened.
export function closeStay(before, after) {
  if (!before.turn || before.locationId === after.locationId || before.lwnStop?.inTransit) return;
  const row = { kind, itemId: before.locationId, title: '', payload: {}, archivedAtTurn: before.turn + 1 };
  after.pendingArchives = [...(after.pendingArchives ?? []), row];
}

export function lastStay({ store, work }, branch, locationId, throughTurn = branch.state.turn) {
  const { branchId } = branch;
  const rows = store.readArchivedEntries({ branchId, kind, itemId: locationId, throughTurn });
  if (!rows.length) return;
  const n = rows[0].archivedAtTurn;
  requireLwn(Number.isSafeInteger(n) && n > 1 && n <= throughTurn
    && isDeepStrictEqual(rows, [{ kind, itemId: locationId, title: '', payload: {}, archivedAtTurn: n }]), 'LWN_STALE_SOURCE');
  const exit = stageCrossingReader({ store, work }, branch)(n, true);
  if (!exit) return;
  requireLwn(exit.edge.locationId === locationId, 'LWN_STALE_SOURCE');
  return { n, turnId: exit.turnId, revision: exit.revision };
}

// Jump over time spent elsewhere via the same receipts used on a return.
// Yield whole stays newest first, including one before a long absence.
export function* staysHere(ports, branch, locationId) {
  const { work, store } = ports;
  const { state, branchId } = branch;
  const first = (work.lifeStart ?? 0) + 1;
  let through = state.turn;
  let current = state.locationId === locationId;
  if (current && state.lwnStop?.inTransit) return;
  while (through >= first) {
    const exit = current ? undefined : lastStay(ports, branch, locationId, through);
    if (!current && !exit) return;
    // Leaving on the first action after a return closes an empty stay.
    // The preceding page is the end of another life, not a local scene.
    if (exit?.n === first) return;
    const end = exit ? exit.n - 1 : state.turn;
    const then = current ? state : store.readTurnState({ branchId, turnNumber: end });
    const start = then?.lwnPrevious?.turnNumber ?? first;
    requireLwn(then?.turn === end && then.workId === work.revision && then.locationId === locationId
      && !then.lwnStop?.inTransit && Number.isSafeInteger(start) && start >= first && start <= end, 'LWN_STALE_SOURCE');
    yield { start, end, exit };
    through = start - 1;
    current = false;
  }
}

export function previousStay({ store, work, budget }, branch) {
  const { branchId, state: before } = branch;
  const proofs = [];
  const leave = locationId => lastStay({ store, work }, branch, locationId);
  function read(n, locationId) {
    const key = { branchId, turnNumber: n };
    const turn = store.readTurnByNumber(key);
    if (!turn || turn.hiddenFromContext) return;
    const state = store.readTurnState(key);
    requireLwn(turn.branchId === branchId && turn.turnNumber === n && turn.turnId && Number.isSafeInteger(turn.revision)
      && turn.tier === 'lwn' && turn.trace?.lwn?.binding?.experiment === work.experiment && state?.workId === work.revision
      && state.turn === n && state.locationId === locationId && !state.lwnStop?.inTransit, 'LWN_STALE_SOURCE');
    checkSource(turn, work);
    const receipt = playerReceipt(turn.inputText, turn.narrativeText);
    requireLwn(isDeepStrictEqual(store.trustedStatements(turn).filter(row => row.actorId === receipt.actorId), [receipt]),
      'LWN_STALE_SOURCE');
    return { row: playerHistory(turn), start: state.lwnPrevious?.turnNumber ?? 0, turnId: turn.turnId, revision: turn.revision };
  }
  function offer(packet, content, state, revisitTurn) {
    const arrival = state.lwnPrevious?.turnNumber;
    if (!arrival || arrival < before.turn || state.lwnStop?.inTransit) return content;
    const base = JSON.parse(content);
    if (base.history.length === before.turn && base.history.every((row, i) => row.turnNumber === i + 1)) return content;
    const { locationId } = state;
    const exit = leave(locationId);
    if (!exit || exit.n >= arrival) return content;
    const recalled = base.recalledHistory ?? [];
    const existing = new Map([...base.history, ...recalled].map(row => [row.turnNumber, row]));
    const envelope = { ...packet, system: packet.system
      + 'previousVisit 列出上次离开前在这里见过的旧页，原文在 history 或 recalledHistory。不是他人记忆，意图未必实现，人和现场也可能已变。' };
    const pinned = new Set(state.lwnAway?.map(id => state.actors[id].lwnDeparture?.turnNumber));
    const selected = [], visit = [];
    let history = base.history;
    let start, accepted = 0, met = false, seeking = false;
    for (let n = exit.n - 1; n > 0; n--) {
      // An earlier fit may have removed a page that was in the initial window.
      const visible = existing.get(n);
      if (start === undefined || !visible) {
        const item = read(n, locationId);
        if (!item) break;
        start ??= item.start;
        requireLwn(Number.isSafeInteger(item.start) && item.start >= 0 && item.start <= n
          && start === item.start, 'LWN_STALE_SOURCE');
        selected.push(item);
      }
      const row = visible ?? selected.at(-1).row;
      const encounter = (row.guestReply || row.voices) && !row.via;
      pinned.add(n);
      visit.push(n);
      // A lookup may already have supplied this entire visit. Keep the link
      // to this place even when none of its pages needs a second copy.
      if (visible && !seeking && !encounter && n > Math.max(1, start)) continue;
      const added = selected.filter(item => !existing.has(item.row.turnNumber)).map(item => item.row);
      const recalledHistory = [...added, ...recalled].sort((a, b) => a.turnNumber - b.turnNumber);
      const previousVisit = visit.slice().reverse();
      let fit;
      function accept(rows) {
        const candidate = JSON.stringify({ ...base, history: rows, recalledHistory, previousVisit });
        if (!fitsContent(envelope, candidate, budget)) return false;
        history = rows;
        fit = candidate;
        return true;
      }
      if (!accept(history)) {
        if ((accepted && met) || !makeRoom(history, revisitTurn, accept, pinned)) break;
        const kept = new Set(history.map(r => r.turnNumber));
        for (const old of base.history) if (!kept.has(old.turnNumber)) existing.delete(old.turnNumber);
        // Only replace more background if we can restore the whole stretch
        // from the last local exchange through the end of this visit.
        seeking = !!accepted;
      }
      met ||= encounter;
      if (met) seeking = false;
      if (!seeking) {
        content = fit;
        accepted = selected.length;
      }
      if (n === start) break;
    }
    if (accepted) {
      packet.system = envelope.system;
      proofs.push({ locationId, exit, selected: selected.slice(0, accepted) });
    }
    return content;
  }
  function verify() {
    for (const { locationId, exit, selected } of proofs) {
      requireLwn(isDeepStrictEqual(leave(locationId), exit), 'LWN_STALE_SOURCE');
      for (const item of selected) requireLwn(isDeepStrictEqual(read(item.row.turnNumber, locationId), item), 'LWN_STALE_SOURCE');
    }
  }
  return { offer, verify };
}

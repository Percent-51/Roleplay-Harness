import { hash } from 'node:crypto';

const digest = value => hash('sha256', JSON.stringify(value));
const prefixes = new WeakMap(), sealed = new WeakMap(), ready = new WeakMap();
// Imported dialogue can be committed without any settlement task.
const complete = t => !t.settlementInput && !t.pendingArchive && !t.truncated;
export const historyScope = s => digest([s.workspaceId, s.packId, s.packVersion, s.sessionId, s.branchId, s.opening]);

// Only the store's immutable append/settle path can carry forward an authenticated prefix.
// Don't share the mutable frontier: an in-flight request may still hold the old last turn.
export function indexHistory(session, prior) {
  for (const row of session.historyCheckpoints ?? []) if (!sealed.has(row)) {
    sealed.set(row, payload(row));
    ready.set(row, finished(row));
  }
  const seed = historyScope(session), previous = prior && prefixes.get(prior.turns);
  const chain = previous?.seed === seed ? previous.chain : [seed];
  const end = Math.min(previous?.end ?? 0, chain.length - 1, session.turns.length - 1);
  prefixes.set(session.turns, { seed, chain, end: Math.max(0, end) });
}

export function historySource(session, end, requireComplete = true) {
  const seed = historyScope(session), saved = prefixes.get(session.turns);
  const index = saved?.seed === seed ? saved : { chain: [seed], end: 0 };
  if (!Number.isSafeInteger(end) || end < 0 || end > session.turns.length) return null;
  if (end <= index.end) return index.chain[end];
  let value = index.chain[index.end];
  for (let i = index.end; i < end; i++) {
    const t = session.turns[i];
    if (requireComplete && !complete(t)) return null;
    value = digest([value, t.id, t.revision, t.input, t.text, t.stateDelta, t.triggerOnly, t.settled]);
    // The current last row may still receive a settlement. Never cache it across versions.
    if (requireComplete && i < session.turns.length - 1) index.chain[++index.end] = value;
  }
  return value;
}

function payload(row) {
  if (sealed.has(row)) return sealed.get(row);
  return digest([row.sourceScope, row.startTurn, row.endTurn, row.sourceTurnIds, row.summary]);
}

export function sealCheckpoint(row, source) {
  return { ...row, sourceHash: digest([source, payload(row)]) };
}

export function matchesCheckpoint(session, row, requireComplete = true) {
  if (!row?.sourceHash || row.sourceScope !== historyScope(session) || row.startTurn !== 0 || row.endTurn < 0 || row.endTurn >= session.turns.length ||
      row.sourceRevision > session.revision) return false;
  const source = historySource(session, row.endTurn + 1, requireComplete);
  return !!source && digest([source, payload(row)]) === row.sourceHash;
}

function finished(row) {
  if (row.summary.kind !== 'structured-volumes') return true;
  return row.summary.volumes.every(v => !v.error && (v.summary.kind !== 'structured-summary' || v.summary.sections.some(s => s.trim())));
}

export function canProjectHistory(session, row) {
  return matchesCheckpoint(session, row) && (ready.get(row) ?? finished(row));
}

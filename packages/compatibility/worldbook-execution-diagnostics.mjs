/** Project saved execution identities, never re-run selection or inspect draft content. */
export function projectWorldbookExecutionDiagnostics({ pack, session }) {
  const turn = session.turns.at(-1), execution = turn?.worldbookExecution;
  if (!execution?.trace?.length) return undefined;
  const selected = new Set(execution.selectedIds), trace = new Map(execution.trace.map(row => [row.entryId, row]));
  const injected = new Map();
  for (const row of execution.injectionTrace ?? []) {
    if (!injected.has(row.entryId) || Number.isInteger(row.messageIndex)) injected.set(row.entryId, row);
  }
  const entries = (pack.stCompatibility?.worldbook.entries ?? []).filter(row => row.constant).map(row => {
    const rejection = trace.get(row.id), result = injected.get(row.id);
    const status = rejection ? 'not-injected' : result ? Number.isInteger(result.messageIndex) ? 'injected' : 'not-injected'
      : selected.has(row.id) ? 'selected' : 'not-injected';
    return { entryId: row.id, title: row.comment || row.title || row.name || String(row.id), status,
      reason: rejection?.disposition ?? (result?.disposition === 'not-injected' ? result.reason : result?.disposition) ?? 'not-recorded',
      ...(rejection ? { probability: rejection.probability, roll: rejection.roll } : {}) };
  });
  return { turnId: turn.id, turnNumber: session.turns.length, packVersion: turn.cardVersion ?? session.packVersion, entries };
}

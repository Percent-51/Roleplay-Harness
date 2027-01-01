/** 只裁决记忆投影，不编辑archive或原消息；来源匹配限定房间/世次。 */
export const isPinnedPlayerRule = row => row.pinned === true && ['player_note', 'entity_registry'].includes(row.kind);
const hidden = row => row.suppressed === true || ['suppressed', 'hidden', 'blocked'].includes(row.status);
const context = row => JSON.stringify([row.roomId, row.cycleId ?? row.cycle ?? 1]);
const sourceKey = row => row.sourceMessageId ? JSON.stringify([context(row), row.sourceMessageId]) : null;

export function filterSuppressedMemoryCopies(rows) {
  const blockedIds = new Set(), blockedSources = new Set();
  const key = (row, id) => JSON.stringify([row.cycleId ?? row.cycle ?? 1, id]);
  const ids = row => row.noteId ? [row.id, row.noteId] : [row.id, `note:${row.cycleId ?? row.cycle ?? 1}:${row.id}`];
  const block = row => {
    ids(row).forEach(id => blockedIds.add(key(row, id)));
    if (sourceKey(row)) blockedSources.add(sourceKey(row));
  };
  rows.filter(hidden).forEach(block);
  let changed = true;
  while (changed) {
    changed = false;
    for (const row of rows) {
      if (blockedIds.has(key(row, row.id))) continue;
      if (blockedSources.has(sourceKey(row)) || (row.derivedFromMemoryIds ?? []).some(id => blockedIds.has(key(row, id)))) {
        block(row); changed = true;
      }
    }
  }
  return rows.filter(row => !blockedIds.has(key(row, row.id)));
}

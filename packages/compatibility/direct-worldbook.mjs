// Read the writer's final blocks, not the (possibly larger) selection trace.
export function directWorldbookIds({ messages, dynamicLoreInjection }) {
  const ids = new Set();
  // AT uses the same frame type for newly published and replayed dynamic text.
  const published = new Set(dynamicLoreInjection?.filter(row => !row.withdrawn).map(row => row.id));
  for (const row of messages) {
    if (row.role === 'tool' || typeof row.content !== 'string' || !row.content.trim()) continue;
    if (row.kind === 'worldbook-history' && !published.has(row.worldbookEntryId)) continue;
    if (row.worldbookEntryIds) for (const id of row.worldbookEntryIds) ids.add(id);
    else if (row.worldbookEntryId != null) ids.add(row.worldbookEntryId);
  }
  return ids;
}

/** Position dialect adapter only: selection/insertion stay owned by worldbook/index. */
export function adaptDeclarativeWorldbookPositions(book, historyLength) {
  const mappings = [];
  const entries = book.entries.map((entry, index) => {
    const position = entry.extensions?.position ?? entry.position;
    if (!['user_top', 'system_top'].includes(position)) return entry;
    const depth = position === 'user_top' ? 1 : historyLength;
    mappings.push({ entryId: entry.id ?? index, entryIndex: index, sourcePosition: position, placement: 'at_depth',
      relativeTo: position === 'user_top' ? 'current-player-input' : 'dynamic-tail-start',
      depth, role: position === 'user_top' ? 'user' : 'system' });
    return { ...entry, extensions: { ...entry.extensions, position: 'at_depth', depth,
      role: position === 'user_top' ? 'user' : 'system' } };
  });
  return { book: { ...book, entries }, mappings };
}

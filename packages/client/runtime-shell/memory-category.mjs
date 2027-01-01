export const memoryCategories = [
  { id: 'all', label: '全部' },
  { id: 'entity_registry', label: '人地物档案' },
  { id: 'relationship_impression', label: '关系印象' },
  { id: 'story_diary', label: '剧情日记' },
  { id: 'player_note', label: '手写与置顶' },
];

/** Only existing type/source metadata determines the display category. */
export function memoryCategoryOf(entry) {
  const known = memoryCategories.slice(1).map(category => category.id);
  for (const value of [entry.category, entry.kind, entry.type, entry.sourceKind]) {
    if (known.includes(value)) return value;
  }
  if (entry.origin === 'player' || entry.contentSource === 'player') return 'player_note';
  if (entry.contextRole === 'actor' || entry.contextRole === 'location' || entry.contextRole === 'object') return 'entity_registry';
  return 'all';
}

export function matchesMemoryCategory(entry, category) {
  return category === 'all' || category === 'player_note' && entry.pinned === true || memoryCategoryOf(entry) === category;
}

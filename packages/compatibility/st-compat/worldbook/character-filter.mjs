// Pure comparison against host-supplied native IDs. No ID is recovered from card text.
const ids = value => Array.isArray(value) && value.every(id => typeof id === 'string');
export function readCharacterFilterContext(source) {
  const value = typeof source === 'function' ? source() : source;
  const context = {};
  if (typeof value?.character === 'string') context.character = value.character;
  if (ids(value?.tags)) context.tags = [...value.tags];
  if (typeof value?.persona === 'string') context.persona = value.persona;
  return context;
}

// Empty lists are also present in unfiltered native exports.
const nonempty = value => value != null && normalize(value)?.length !== 0;
export const declaresCharacterFilter = entry => nonempty(entry.characterFilter) || nonempty(entry.character_filter) ||
  nonempty(entry.extensions?.characterFilter) || nonempty(entry.extensions?.character_filter);

const filteredBooks = new WeakMap();
export function hasCharacterFilters(entries) {
  if (!entries) return false;
  if (filteredBooks.has(entries)) return filteredBooks.get(entries);
  const result = entries.some(declaresCharacterFilter);
  if (Object.isFrozen(entries) && entries.every(Object.isFrozen)) filteredBooks.set(entries, result);
  return result;
}

function normalize(filter) {
  if (Array.isArray(filter)) return filter;
  if (!filter || typeof filter !== 'object') return null;
  const { names = [], tags = [], isExclude = false } = filter;
  if (!ids(names) || !ids(tags) || typeof isExclude !== 'boolean' ||
      !Object.hasOwn(filter, 'names') && !Object.hasOwn(filter, 'tags')) return null;
  const state = isExclude ? 'excluded' : 'oneOf';
  return [...names.map(name => ({ type: 'character', name, state })),
    ...tags.map(name => ({ type: 'tag', name, state: !isExclude && names.length ? 'required' : state }))];
}

export function characterFilterReason(entry, context = {}) {
  const first = entry.characterFilter ?? entry.character_filter ?? entry.extensions?.characterFilter ?? entry.extensions?.character_filter;
  if (first == null) return;
  const items = normalize(first);
  if (!items) return 'character-filter-invalid';
  for (const other of [entry.characterFilter, entry.character_filter, entry.extensions?.characterFilter, entry.extensions?.character_filter]) {
    if (other == null || other === first) continue;
    const rows = normalize(other);
    if (rows?.length !== items.length || rows.some((r, i) => r?.type !== items[i]?.type || r?.name !== items[i]?.name || r?.state !== items[i]?.state))
      return 'character-filter-invalid';
  }
  let unknown = false, requiredMiss = false, any = false, anyHit = false, anyUnknown = false;
  for (const item of items) {
    if (!item || typeof item.name !== 'string' || !item.name || !['character', 'persona', 'tag'].includes(item.type))
      return 'character-filter-invalid';
    const current = item.type === 'tag' ? context?.tags : context?.[item.type];
    const known = item.type === 'tag' ? Array.isArray(current) : typeof current === 'string';
    const match = known && (item.type === 'tag' ? current.includes(item.name) : current === item.name);
    if (item.state === 'excluded') {
      if (match) return 'character-filter-excluded';
      unknown ||= !known;
    } else if (item.state === 'required') {
      requiredMiss ||= known && !match;
      unknown ||= !known;
    } else if (item.state === 'oneOf') {
      any = true;
      anyHit ||= match;
      anyUnknown ||= !known;
    } else return 'character-filter-invalid';
  }
  if (requiredMiss) return 'character-filter-required';
  if (any && !anyHit && !anyUnknown) return 'character-filter-one-of';
  if (unknown || !anyHit && anyUnknown) return 'character-filter-unknown';
}

export function characterFilterTrace(entry, index, reason) {
  return { source: 'author-rule', entryId: entry.id ?? index, entryIndex: index, reason,
    disposition: 'character-filter-rejected', messageIndex: null };
}

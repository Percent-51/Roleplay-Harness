import { characterFilterReason, characterFilterTrace, hasCharacterFilters } from '../compatibility/st-compat/worldbook/character-filter.mjs';
import { hash } from 'node:crypto';
import { clone, failure, object, requireText } from './protocol.mjs';
import { loreAvailableForGreeting } from './lore-decorators.mjs';

export const writerIsolated = pack => pack.writerIsolation === true;
export function privateWriterSources(pack) {
  return new Set([...pack.worldbook, ...(pack.stCompatibility?.worldbook.entries ?? [])]
    .filter(row => row.contextRole === 'actor').map(row => row.id));
}
export function isWorldbookEntryExcluded(row, readerId) {
  return Array.isArray(row?.excludeActors) && row.excludeActors.includes(readerId);
}
export const usesStCharacterFilters = pack => pack.cardOrigin?.family === 'legacy-st' &&
  hasCharacterFilters(pack.stCompatibility?.worldbook.entries);

export function blockedCharacterEntries(pack, context) {
  const blocked = new Set();
  if (usesStCharacterFilters(pack)) for (const entry of pack.stCompatibility.worldbook.entries) {
    if (characterFilterReason(entry, context)) blocked.add(entry.id);
  }
  return blocked;
}

export function writerLore(pack, session, originals, characterFilterContext, rejected) {
  const privateIds = writerIsolated(pack) ? privateWriterSources(pack) : null;
  if (session && pack.stCompatibility && !originals)
    originals = new Map(pack.stCompatibility.worldbook.entries.map(row => [row.id, row]));
  const check = session && usesStCharacterFilters(pack);
  return pack.worldbook.filter((row, index) => {
    if (row.enabled === false || !row.knownBy.includes('player') || isWorldbookEntryExcluded(row, 'player') || privateIds?.has(row.id)) return false;
    const original = originals?.get(row.id) ?? row;
    if (session && !loreAvailableForGreeting(original, session)) return false;
    const reason = check && characterFilterReason(original, characterFilterContext);
    if (reason) rejected?.push(characterFilterTrace(original, index, reason));
    return !reason;
  });
}

// Only build this index when leaving a version or resolving a cross-version reference.
// Count duplicates before filtering: a hidden twin must never make the visible ID look unique.
const identityIndexes = new WeakMap();
const sourceKey = ({ sourceBook, sourceId }) => JSON.stringify([sourceBook, sourceId]);
export function loreVersionIndex(pack) {
  const book = pack.stCompatibility?.worldbook, cached = identityIndexes.get(pack.worldbook);
  if (cached && cached.book === book) return cached;
  const bySource = new Map(), byId = new Map(), rows = new Map(pack.worldbook.map(row => [row.id, row]));
  for (const [position, row] of (book?.entries ?? pack.worldbook).entries()) {
    // Old imports supplied sourceId = position even when the author did not give an ID.
    const explicit = row.sourceIdExplicit ?? (!row.sourceBook && row.sourceId !== position);
    const sourceId = book ? (explicit ? row.sourceId : row.uid) : /^lore-\d+$/u.test(row.id) ? undefined : row.id;
    if (!Number.isSafeInteger(sourceId) && !(typeof sourceId === 'string' && sourceId.trim())) continue;
    const sourceBook = !book ? 'native' : row.sourceBook ? `external:${row.sourceBook}` : `embedded:${book.name ?? ''}`;
    const source = { sourceBook, sourceId }, key = sourceKey(source);
    bySource.set(key, bySource.has(key) ? null : row.id);
    byId.set(row.id, source);
  }
  const index = { book, bySource, identity(id) {
    const source = byId.get(id), row = rows.get(id);
    if (!source || !row || bySource.get(sourceKey(source)) !== id) return;
    // A receipt may quote the title, the main text, or the author's directory hint.
    source.revision ??= hash('sha256', JSON.stringify([row.title, row.text, row.agentHint]), 'base64url');
    return source;
  } };
  if (Object.isFrozen(pack.worldbook) && (!book || Object.isFrozen(book))) identityIndexes.set(pack.worldbook, index);
  return index;
}

/** Author identity chooses the current slot; only the current book and greeting grant access. */
export function createLoreResolver(pack, session, publicIds = new Set(writerLore(pack, session).map(row => row.id))) {
  const references = new Map();
  let current;
  return (id, version) => {
    if (version === pack.version || version === undefined && !session.cardSync) return publicIds.has(id) ? id : undefined;
    if (!references.has(version)) {
      const book = session.cardSync?.worldbooks.find(row => row.version === version);
      references.set(version, new Map((book?.references ?? []).map(ref => [ref.id, ref])));
    }
    const ref = references.get(version).get(id);
    if (!ref?.revision) return;
    current ??= loreVersionIndex(pack);
    const target = current.bySource.get(sourceKey(ref));
    if (publicIds.has(target) && current.identity(target)?.revision === ref.revision) return target;
  };
}

export function writerCharacters(pack) {
  return writerIsolated(pack) ? pack.characters.map(({ id, name, publicProfile }) => ({ id, name,
    ...(publicProfile === undefined ? {} : { publicProfile: clone(publicProfile) }) })) : pack.characters;
}

export function validateWriterIsolation(pack) {
  if (pack.writerIsolation !== undefined && typeof pack.writerIsolation !== 'boolean')
    throw failure('PACK_INVALID', 'writerIsolation需要布尔值');
  if (!writerIsolated(pack)) return;
  for (const character of pack.characters) if (character.publicProfile !== undefined) {
    if (!object(character.publicProfile) || Object.keys(character.publicProfile)
      .some(key => !['appearance', 'visibleBehavior', 'relationshipLabel'].includes(key)))
      throw failure('PACK_INVALID', 'publicProfile只接受appearance/visibleBehavior/relationshipLabel');
    Object.values(character.publicProfile).forEach(value => requireText(value, '人物公开层'));
  }
  for (const row of [...pack.worldbook, ...(pack.stCompatibility?.worldbook.entries ?? [])]) if (row.contextRole === 'actor' &&
    !pack.characters.some(character => character.id === row.entityId))
    throw failure('PACK_INVALID', '本人私设entityId须属于本作品人物');
}

/** The model receives neither the raw archive nor an unfiltered fallback. */
export function writerMemory(pack, memory) {
  if (!writerIsolated(pack) || !memory) return memory;
  if (typeof memory.writerView !== 'function')
    throw failure('MEMORY_WRITER_ISOLATION_BINDING', '隔离作品的记忆供给需要受控writerView');
  return memory.writerView();
}

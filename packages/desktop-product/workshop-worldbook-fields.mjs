// Keep this module browser-safe: the original-card editor uses the same paths.
const primary = ['keys', 'key'];
const secondary = ['secondary_keys', 'keysecondary', 'secondaryKeywords'];
const switches = ['enabled', 'disable', 'disabled'];
const groups = [primary, secondary, switches];
const conflict = () => { throw Object.assign(new Error('世界书原字段冲突或无法按原格式写回，请核对该条原文'),
  { code: 'WORKSHOP_ENTRY_CONFLICT' }); };

// Same comma semantics as the ST compiler. Array elements are already atomic.
const terms = value => Array.isArray(value) ? value : typeof value === 'string'
  ? value.split(',').map(item => item.trim()).filter(Boolean) : [];
export const primaryTerms = entry => terms(entry.keys ?? entry.key ?? entry.extensions?.keys ?? entry.extensions?.key);
export const secondaryTerms = entry => terms(entry.secondary_keys ?? entry.keysecondary ?? entry.secondaryKeywords ??
  entry.extensions?.secondary_keys ?? entry.extensions?.keysecondary ?? entry.extensions?.secondaryKeywords);
export const entryEnabled = entry => entry.enabled !== false && !entry.disable && !entry.disabled &&
  entry.extensions?.enabled !== false && !entry.extensions?.disable && !entry.extensions?.disabled;

const same = (a, b) => a === b || Array.isArray(a) && Array.isArray(b) &&
  a.length === b.length && a.every((value, i) => value === b[i]);

function bindings(entry, names) {
  const slots = [];
  for (const owner of [entry, entry.extensions]) {
    if (!owner) continue;
    for (const key of names) {
      if (!Object.hasOwn(owner, key)) continue;
      const raw = owner[key];
      let value;
      if (names === switches) {
        if (typeof raw !== 'boolean') conflict();
        value = key === 'enabled' ? raw : !raw;
      } else {
        if (typeof raw !== 'string' && (!Array.isArray(raw) || raw.some(item => typeof item !== 'string'))) conflict();
        value = terms(raw);
      }
      if (slots.length && !same(slots[0].value, value)) conflict();
      slots.push({ owner, key, raw, value });
    }
  }
  return slots;
}

// Only aliases already present are synchronized. Do not add a positive flag
// beside a negative one, or make an old string compete with a new array.
export function writeWorldbookFields(original, changes) {
  const entry = { ...original };
  if (original.extensions && typeof original.extensions === 'object' && !Array.isArray(original.extensions))
    entry.extensions = { ...original.extensions };
  const pending = { ...changes };
  if (Object.hasOwn(changes, 'extensions')) {
    if (!changes.extensions || typeof changes.extensions !== 'object' || Array.isArray(changes.extensions)) conflict();
    pending.extensions = { ...changes.extensions };
  }
  for (const names of groups) {
    const edits = bindings(pending, names);
    if (!edits.length) continue;
    const slots = bindings(entry, names);
    if (!slots.length) {
      if (edits.length > 1) conflict();
      continue;
    }
    const value = edits[0].value;
    for (const edit of edits) delete edit.owner[edit.key];
    if (same(slots[0].value, value)) continue;
    for (const { owner, key, raw } of slots) {
      if (names === switches) owner[key] = key === 'enabled' ? value : !value;
      else if (typeof raw === 'string') {
        const text = value.join(',');
        if (!same(terms(text), value)) conflict();
        owner[key] = text;
      } else owner[key] = [...value];
    }
  }
  if (pending.extensions) {
    if (!Object.keys(changes.extensions).length || Object.keys(pending.extensions).length)
      entry.extensions = { ...entry.extensions, ...pending.extensions };
    delete pending.extensions;
  }
  return { ...entry, ...pending };
}

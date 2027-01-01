import { isDeepStrictEqual } from 'node:util';
import { assertStJson, stError } from '../st-shell-semantics.mjs';

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const validId = id => typeof id === 'string' && id.trim();
const invalid = () => { throw stError('CARD_EMBEDDED', '工程开场与变量版本的对应关系不完整或有重复'); };

// A native bundle has a sourceCard. The library and isolated trials instead
// reopen the mapper's saved card; mapping it again omits the embedded fields.
export function embeddedOpeningSeeds(parsed, choices) {
  const data = parsed.original.data, ext = data?.extensions;
  if (ext?.embedded_character?.version !== 3 || !Object.hasOwn(ext, 'embedded_opening_states') ||
      !(parsed.sourceCard?.version === 3 || ext.clean_room_mapping?.contract === 'clean-room-card-mapping/v1')) return;
  const table = ext.embedded_opening_states;
  if (!object(table) || !Array.isArray(table.versions) || !Array.isArray(table.alternates) ||
      !Array.isArray(data.alternate_greetings) || table.alternates.length !== data.alternate_greetings.length ||
      data.alternate_greetings.some(text => typeof text !== 'string')) invalid();
  const versions = new Map();
  for (const row of table.versions) {
    if (!validId(row?.id) || versions.has(row.id) || !object(row.initialState)) invalid();
    assertStJson(row.initialState);
    versions.set(row.id, row.initialState);
  }
  const openings = new Set();
  function seed(slot) {
    if (slot === null) return null; // Ordinary greeting, not an unbound independent opening.
    if (!validId(slot?.openingId) || openings.has(slot.openingId)) invalid();
    openings.add(slot.openingId);
    if (slot.variableVersionId === null) return {};
    if (!versions.has(slot.variableVersionId)) invalid();
    return versions.get(slot.variableVersionId);
  }
  const slots = new Map([['first_mes', seed(table.first)]]);
  table.alternates.forEach((slot, i) => slots.set('alternate_greetings.' + i, seed(slot)));
  return choices.map(({ path }) => slots.get(path));
}

// Bound roots replace entire definitions. Merging subfields here would bring
// back values belonging to the active version or to a different template.
export function openingInitial(compiled, index, bindings) {
  const base = compiled.embeddedSeeds?.[index] ?? compiled.initialState;
  const roots = Array.isArray(bindings) ? bindings[index] : bindings;
  return roots ? { ...base, ...roots } : base;
}

// The same version ID resolves to one object above. Expand it once in stable
// greeting order, independent of which greeting this player chose first.
export function bindOpeningInitials(compiled, index, expand, multiple) {
  const { embeddedSeeds, initialState, messageRoots } = compiled;
  const resolved = new Map();
  function bind(seed) {
    if (resolved.has(seed)) return resolved.get(seed);
    const base = seed ?? initialState;
    const state = expand(!seed && messageRoots ? { ...base, ...messageRoots } : base);
    const changes = multiple ? Object.entries(state).filter(([key, value]) => !isDeepStrictEqual(value, base[key])) : [];
    const result = { state, roots: changes.length ? Object.fromEntries(changes) : null };
    resolved.set(seed, result);
    return result;
  }
  if (!embeddedSeeds?.length) return bind(null);
  const bound = embeddedSeeds.map(bind);
  return { state: bound[index].state, roots: bound.some(row => row.roots) ? bound.map(row => row.roots) : null };
}

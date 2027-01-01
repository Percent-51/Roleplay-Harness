// SPDX-License-Identifier: AGPL-3.0
// Adapted from zonde306 and ST-Prompt-Template contributors, d6f520d,
// src/function/worldinfo.ts (decorators, getWorldInfoEntries and sorting).
// V3 fields: SillyTavern 1.19.0, world-info.js:convertCharacterBook.
// Only project the current filtered JSON rows; no browser loader or activation.
// Licenses: ../vendor/ejs-sandbox/LICENSE.plugin-reference and LICENSE.upstream here.
const known = new Set([
  '@@activate', '@@dont_activate', '@@message_formatting', '@@generate_before', '@@generate_after',
  '@@render_before', '@@render_after', '@@dont_preload', '@@initial_variables', '@@always_enabled',
  '@@only_preload', '@@preload', '@@iframe', '@@preprocessing', '@@if', '@@private',
]);

function splitDecorators(text) {
  const decorators = [];
  let start = 0, unknown = false;
  while (text.startsWith('@@', start)) {
    const escaped = text.startsWith('@@@', start);
    if (escaped && !unknown) break;
    const newline = text.indexOf('\n', start);
    const end = newline < 0 ? text.length : newline;
    const line = text.slice(escaped ? start + 1 : start, end).replace(/\r$/, '');
    const space = line.indexOf(' ');
    unknown = !known.has(space === -1 ? line : line.slice(0, space));
    if (!unknown) decorators.push(line);
    start = newline < 0 ? end : end + 1;
  }
  return { decorators, content: text.slice(start) };
}

// The shell has no chat_metadata.note_position. Upstream then uses the
// relative offsets for both author-note positions, not an invented note depth.
const offsets = new Map([[0, 4], [1, 3], [2, 1], [3, -1], [5, 2], [6, 1]]);
const positionNames = new Map([['before_char', 0], ['after_char', 1], ['an_top', 2], ['an_bottom', 3],
  ['at_depth', 4], ['before_em', 5], ['after_em', 6]]);

function placement(row) {
  const ext = row.extensions ?? {};
  const order = row.insertion_order ?? row.order;
  return { position: ext.position ?? positionNames.get(row.position) ?? row.position ?? 1,
    ...(order === undefined ? {} : { order }), depth: ext.depth ?? row.depth ?? 4 };
}

// ST 1.19.0 convertCharacterBook, also used by the plugin's world_info.
// Project only these fields. In particular, a nested read keeps references
// to this guest's live extensions, not the roster's immutable source copy.
export function worldInfoFields(row, omittedEnabled = false) {
  return { ...placement(row), key: row.keys ?? row.key ?? [], keysecondary: row.secondary_keys ?? row.keysecondary ?? [],
    selective: row.selective ?? false, selectiveLogic: row.extensions?.selectiveLogic ?? row.selectiveLogic ?? 0,
    disable: Object.hasOwn(row, 'enabled') ? !row.enabled : omittedEnabled || Boolean(row.disable || row.disabled) };
}

// Only constant source enters the existing guest factory. No authored value
// or executable host callback crosses this boundary.
export const WORLD_INFO_FIELDS_SOURCE = [
  'const positionNames = new Map(' + JSON.stringify([...positionNames]) + ');',
  placement.toString(), worldInfoFields.toString(),
].join('\n');

function rosterUid(row, index) {
  const id = row.uid ?? row.id ?? index;
  return typeof id === 'string' && /^\d+$/.test(id) && Number.isSafeInteger(Number(id)) ? Number(id) : id;
}

function entryView(row, index, world, omittedEnabled) {
  const ext = row.extensions ?? {};
  return { ...row, world, uid: rosterUid(row, index), comment: row.comment ?? '', ...splitDecorators(row.content ?? ''),
    ...worldInfoFields(row, omittedEnabled),
    displayIndex: ext.display_index ?? row.displayIndex ?? index,
    excludeRecursion: ext.exclude_recursion ?? row.excludeRecursion ?? false,
    preventRecursion: ext.prevent_recursion ?? row.preventRecursion ?? false,
    delayUntilRecursion: ext.delay_until_recursion ?? row.delayUntilRecursion ?? false };
}

// Sort positions only. A title lookup must not build or transfer the full
// roster, nor replace the live entry used for nested template evaluation.
function orderedSlots(view, rows) {
  if (view.order) return view.order;
  const entries = [], merged = [];
  let top = 0;
  for (const [slot, index] of view.origins.entries()) {
    if (index === null) { merged.push(slot); continue; }
    const entry = { slot, uid: rosterUid(rows[slot], index), ...placement(rows[slot]) };
    if (entry.position === 4) top = Math.max(top, entry.depth);
    entries.push(entry);
  }
  const depth = row => offsets.has(row.position) ? top + offsets.get(row.position) : row.depth;
  entries.sort((a, b) => depth(b) - depth(a) || a.order - b.order || b.uid - a.uid);
  view.order = { local: entries.map(entry => entry.slot), merged, omitted: view.omitted };
  return view.order;
}

export function worldInfoLookupJson(view, snapshotRows) {
  if (view.lookup !== undefined) return view.lookup;
  view.lookup = JSON.stringify(orderedSlots(view, view.rows ?? snapshotRows()));
  return view.lookup;
}

// Roster-only numbers include a numeric id shadowed by a legacy sourceId.
// The live reader still checks direct matches before consulting these aliases.
export function worldInfoNumbersJson(view, snapshotRows) {
  if (view.numbers !== undefined) return view.numbers;
  const rows = view.rows ?? snapshotRows();
  const aliases = Object.create(null), merged = [];
  for (const [slot, index] of view.origins.entries()) {
    if (index === null) { merged.push(slot); continue; }
    const row = rows[slot], raw = row.uid ?? row.id;
    if (typeof raw === 'number' && (row.uid ?? row.sourceId ?? row.id) === raw) continue;
    const uid = rosterUid(row, index);
    if (typeof uid === 'number') {
      // null is ambiguous, distinct from a number absent from this book.
      aliases[uid] = aliases[uid] === undefined ? [slot, raw ?? null] : null;
    }
  }
  view.numbers = JSON.stringify({ aliases, merged, omitted: view.omitted });
  return view.numbers;
}

/** The owner retains this private view only as long as the original book projection. */
export function worldInfoJson(view, world, snapshotRows) {
  if (view.json !== undefined) return view.json;
  const rows = view.rows ?? snapshotRows();
  const { local } = orderedSlots(view, rows);
  view.json = JSON.stringify(local.map(slot => entryView(rows[slot], view.origins[slot], world, view.omitted?.[slot])));
  return view.json;
}

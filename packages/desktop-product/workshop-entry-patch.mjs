import { hash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { assertCardCredentialFree } from '../compatibility/clean-room-card-mapper.mjs';
import { isLocalWorldbookMarker, localWorldbookContentEditor, localWorldbookLayout, localWorldbookReader,
  sameLocalWorldbookPayload } from '../compatibility/local-worldbook.mjs';
import { fields, hostError, object } from './batch1-02-host-support.mjs';
import { primaryTerms, secondaryTerms, writeWorldbookFields } from './workshop-worldbook-fields.mjs';

const fail = () => { throw hostError('WORKSHOP_ENTRY_CONFLICT', '条目标识不唯一或内容已改变，请重新读取'); };
const digest = entry => hash('sha256', JSON.stringify(entry));
const identity = key => JSON.stringify([key.field, key.value]);

function packedSource(card) {
  const source = card.data ?? card.character ?? card;
  if (source.extensions?.local_worldbook !== undefined) return source;
}

function readOnly() {
  throw Object.assign(hostError('WORKSHOP_LOCAL_WORLDBOOK_READONLY',
    '装载标记和压缩书不能作为普通条目修改。请保留输入，选择原生条目。'), { beforeWrite: true });
}

function contentEditor(source) {
  const editor = source && localWorldbookContentEditor(source, assertCardCredentialFree);
  if (!editor) throw Object.assign(hostError('WORKSHOP_LOCAL_WORLDBOOK_READONLY',
    '无法确认能无损校改此版本，请保留输入并使用只读页。'), { beforeWrite: true });
  return editor;
}

// Two unedited cards can share revision zero, the entire package and every row.
// Bind a page to its actual host source once, not once per row in a large book.
const hasStScope = scope => scope?.runtimeId === 'sillytavern' && typeof scope.workId === 'string' && !!scope.workId.trim();
function cardBasis(card, scope, stOrigin) {
  if (!hasStScope(scope)) fail();
  return digest([scope.runtimeId, scope.workId, stOrigin, card]);
}

const boundRowHash = (basis, index, entry) => digest([basis, index, entry]);

export function describeWorkshopLocalWorldbook(card) {
  const source = packedSource(card);
  if (!source) return;
  const layout = localWorldbookLayout(source, assertCardCredentialFree);
  const path = source === card ? [] : [source === card.data ? 'data' : 'character'];
  return { path: [...path, 'character_book'], ...layout };
}

// Compare the actual old/new card, not a proposed diff. Matching counts alone
// cannot detect a marker and a native row exchanging titles or source slots.
export function assertWorkshopLocalWorldbookEdit(beforeCard, afterCard) {
  const before = packedSource(beforeCard), after = packedSource(afterCard);
  if (!before && !after) return;
  if (!before || !after || !isDeepStrictEqual(before.extensions.local_worldbook, after.extensions.local_worldbook)) readOnly();
  const rows = before.character_book?.entries ?? [], changed = after.character_book?.entries ?? [];
  const rules = source => source.extensions.regex_scripts ?? source.regex_scripts;
  const sameRules = isDeepStrictEqual(rules(before), rules(after));
  const newKeys = Object.keys(changed);
  for (const [index, key] of Object.keys(rows).entries()) {
    if (isLocalWorldbookMarker(rows[key]) && (newKeys[index] !== key || !isDeepStrictEqual(rows[key], changed[key]))) readOnly();
  }
  for (const key of newKeys) {
    if (isLocalWorldbookMarker(changed[key]) && !isLocalWorldbookMarker(rows[key])) readOnly();
  }
  if (sameRules && isDeepStrictEqual(rows, changed)) return;
  if (!sameRules && !sameLocalWorldbookPayload(before, after)) readOnly();
  localWorldbookLayout(after, assertCardCredentialFree);
}

// Synthetic sourceIds live outside the original card and move with the edited content.
function indexOf(card, aliases = {}) {
  const packed = packedSource(card);
  const entries = (packed ?? card.data ?? card).character_book?.entries ?? (packed ? [] : undefined);
  const slots = packed && !Array.isArray(entries) && typeof entries === 'object' ? Object.keys(entries) : null;
  if (!slots && !Array.isArray(entries)) fail();
  const byKey = new Map();
  const rows = (slots ?? entries).map((item, index) => {
    const entry = slots ? entries[item] : item;
    const expectedEntryHash = digest(entry);
    const field = ['uid','id','sourceId'].find(k => Number.isSafeInteger(entry[k]) || typeof entry[k] === 'string' && entry[k].trim());
    const marker = !!packed && isLocalWorldbookMarker(entry);
    const key = marker ? { field: 'localWorldbookMarker', value: expectedEntryHash }
      : field ? { field, value: entry[field] } : { field: 'sourceId', value: aliases[expectedEntryHash] ?? 'rph:' + expectedEntryHash };
    const id = identity(key), row = { key, expectedEntryHash, entry, index, marker, synthetic: !field && !marker };
    byKey.set(id, byKey.has(id) ? null : row);
    return row;
  });
  return { rows, byKey, entries, slots };
}

// Use the same identities as the editor, not the positions in a merged book.
export function hasUniqueMilestoneEntries({ card, entryAliases }) {
  const entries = (card.data ?? card).character_book?.entries;
  if (!Array.isArray(entries) || entries.some(row => !object(row) || isLocalWorldbookMarker(row)) ||
      entryAliases !== undefined && !object(entryAliases)) return false;
  const { rows, byKey } = indexOf(card, entryAliases);
  if (byKey.size !== rows.length) return false;
  if (!entryAliases) return true;
  const anonymous = new Set(rows.filter(row => row.synthetic).map(row => row.expectedEntryHash));
  return Object.entries(entryAliases).every(([key, value]) => anonymous.has(key) &&
    typeof value === 'string' && /^rph:[0-9a-f]{64}$/.test(value));
}

// A duplicate remains ambiguous to ordinary edits and milestone comparisons.
// Only the current host page may identify a single occurrence for a text edit.
function repeatedUidRow(row, byKey) {
  return row?.key.field === 'uid' && byKey.get(identity(row.key)) === null &&
    row.entry.id == null && row.entry.sourceId == null && typeof row.entry.content === 'string';
}

export function entryReader(source, scope) {
  const declarationSource = packedSource(source.card);
  const packed = declarationSource && localWorldbookReader(declarationSource, assertCardCredentialFree);
  let localWorldbook, original, editor, basis;
  if (packed) {
    const { entryCount, packedEntryCount, nativeEntryCount, markerIndexes } = packed.layout;
    localWorldbook = { entryCount, packedEntryCount, nativeEntryCount, markerCount: markerIndexes.length };
  }
  return ({ source: area, offset = 0, limit = 50, query = '', expectedRevision }) => {
    const content = area === 'packed-content';
    if (area !== undefined && area !== 'packed' && !content) fail();
    if (area && expectedRevision !== undefined && (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0)) fail();
    if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isInteger(limit) || limit < 1 || limit > 100) fail();
    if (typeof query !== 'string') fail();
    if ((content || offset > 0 || expectedRevision !== undefined) && source.revision !== expectedRevision) throw hostError('WORKSHOP_COPY_STALE', '请刷新工作副本');
    const needle = query.trim().toLowerCase();
    if (area === 'packed' || content) {
      if (!packed) throw hostError('WORKSHOP_LOCAL_WORLDBOOK_UNAVAILABLE', '这张卡没有声明本地压缩世界书');
      if (content) {
        editor ??= contentEditor(declarationSource);
        basis ??= cardBasis(source.card, scope, source.stOrigin);
      }
      const { total, items } = packed.page(offset, limit, needle);
      return { source: area, revision: source.revision, total, localWorldbook: { ...localWorldbook },
        ...(content && { packageSha256: editor.packageSha256 }),
        items: items.map(({ entry, index }) => ({ entry, editable: content,
          ...(content && { entryKey: { field: 'packedId', value: entry.id }, expectedEntryHash: boundRowHash(basis, index, entry) }),
          localWorldbookRow: { kind: 'packed', sourceIndex: index, runtimeIndex: index } })) };
    }
    if (!original) {
      original = indexOf(source.card, source.entryAliases);
      if (localWorldbook) {
        let runtimeIndex = localWorldbook.packedEntryCount;
        for (const row of original.rows) {
          row.localWorldbookRow = row.marker
            ? { kind: 'marker', sourceIndex: row.index }
            : { kind: 'native', sourceIndex: row.index, runtimeIndex: runtimeIndex++ };
        }
      }
    }
    const { rows: all, byKey } = original;
    const rows = needle ? all.filter(({entry}) => [entry.comment,entry.content,primaryTerms(entry),secondaryTerms(entry)]
      .flat().some(value => typeof value === 'string' && value.toLowerCase().includes(needle))) : all;
    const items = rows.slice(offset, offset + limit).map(row => {
      const { key, expectedEntryHash, entry, localWorldbookRow, index } = row;
      if (!packed && hasStScope(scope) && repeatedUidRow(row, byKey)) {
        basis ??= cardBasis(source.card, scope, source.stOrigin);
        return { entryKey: { field: 'repeatedUid', value: index }, expectedEntryHash: boundRowHash(basis, index, entry),
          entry, editable: false, contentEditable: true };
      }
      return { entryKey:key, expectedEntryHash, entry, editable: localWorldbookRow?.kind !== 'marker' && !!byKey.get(identity(key)),
        ...(localWorldbookRow && { localWorldbookRow }) };
    });
    return { revision: source.revision, total: rows.length, items: structuredClone(items),
      ...(localWorldbook && { localWorldbook: { ...localWorldbook } }) };
  };
}

// The host checks the same work and read access as for the current ST page.
export async function readWorkshopMilestoneEntry(workingCards, input) {
  fields(input, ['scope', 'milestoneId', 'expectedRevision', 'entryKey', 'expectedEntryHash']);
  const { scope, milestoneId, expectedRevision, entryKey, expectedEntryHash } = input;
  fields(scope, ['runtimeId', 'workId']);
  fields(entryKey, ['field', 'value']);
  if (scope.runtimeId !== 'sillytavern' || typeof scope.workId !== 'string' || !scope.workId.trim() ||
      typeof milestoneId !== 'string' || !milestoneId.trim() || !Number.isSafeInteger(expectedRevision) ||
      typeof expectedEntryHash !== 'string' || !expectedEntryHash) fail();

  const stored = await workingCards.readStored(scope);
  if (!stored || stored.revision !== expectedRevision)
    throw hostError('WORKSHOP_COPY_STALE', '请刷新工作副本后重新选择条目');
  const matches = stored.milestones?.filter(row => row.milestoneId === milestoneId);
  if (!matches?.length) throw hostError('WORKSHOP_MILESTONE_MISSING', '里程碑不存在或已被有界历史淘汰');
  if (matches.length !== 1) fail();
  const [source] = matches, id = identity(entryKey);
  const current = indexOf(stored.card, stored.entryAliases).byKey.get(id);
  if (!current || current.expectedEntryHash !== expectedEntryHash) fail();
  // A snapshot predates later changes to the working copy's synthetic aliases.
  const previous = indexOf(source.card, source.entryAliases).byKey.get(id);
  if (!previous || previous.synthetic !== current.synthetic) fail();
  return structuredClone({ scope, milestoneId, sourceRevision: source.sourceRevision, revision: stored.revision,
    entryKey: current.key, expectedEntryHash, previous: previous.entry, current: current.entry });
}

// The reviewed field path is logical. Match it against the independent snapshot diff
// before transferring a synthetic identity; an array slot alone is not an identity.
export function approvedEntryAliases(source, card, diff, changes) {
  const previous = source.entryAliases;
  if (diff.length !== 1 || changes.length !== 1) return previous;
  const [{ path, before, after }] = diff;
  if (path.length !== 4 || path[0] !== 'worldbook' || path[1] !== 'entries' || path[3] !== 'content' ||
      typeof after !== 'string') return previous;
  const actual = changes[0].path;
  const offset = source.card.data ? 1 : 0;
  if (actual.length !== offset + 4 || (offset && actual[0] !== 'data') || actual[offset] !== 'character_book' ||
      actual[offset + 1] !== 'entries' || actual[offset + 2] !== path[2] || actual[offset + 3] !== 'content') return previous;
  const entries = (card.data ?? card).character_book.entries;
  if (!Array.isArray(entries)) return previous;
  const { rows, byKey } = indexOf(source.card, previous);
  const row = rows[path[2]];
  if (!row?.synthetic) return previous;
  const id = identity(row.key);
  if (!byKey.get(id) || row.entry.content !== before || entries[row.index].content !== after) fail();
  const aliases = { ...previous };
  delete aliases[row.expectedEntryHash];
  aliases[digest(entries[row.index])] = row.key.value;
  if (indexOf(card, aliases).byKey.get(id)?.index !== row.index) fail();
  return aliases;
}

function mergePackedContent(card, previous, op, { scope, stOrigin } = {}) {
  const conflict = 'WORKSHOP_ENTRY_CONFLICT';
  fields(op, ['entryKey', 'expectedEntryHash', 'expectedPackageSha256', 'sourceIndex', 'changes'], conflict);
  fields(op.entryKey, ['field', 'value'], conflict);
  fields(op.changes, ['content'], conflict);
  const { entryKey, sourceIndex, changes: { content } } = op;
  if (!Number.isSafeInteger(sourceIndex) || sourceIndex < 0 || typeof content !== 'string') fail();
  const source = packedSource(card), editor = contentEditor(source);
  const entry = editor.entryAt(sourceIndex);
  if (editor.packageSha256 !== op.expectedPackageSha256 || !entry || entry.id !== entryKey.value ||
      boundRowHash(cardBasis(card, scope, stOrigin), sourceIndex, entry) !== op.expectedEntryHash) fail();
  if (content === entry.content) throw Object.assign(hostError('WORKSHOP_NO_CHANGES', '这条正文没有变化'), { beforeWrite: true });
  if (editor.markers.some(marker => content.includes(marker)))
    throw Object.assign(hostError('WORKSHOP_LOCAL_WORLDBOOK_MARKER', '正文包含本包保留的装载占位符'), { beforeWrite: true });

  const next = editor.replace(sourceIndex, content);
  source.extensions = next.extensions;
  if (next.regex_scripts !== source.regex_scripts) source.regex_scripts = next.regex_scripts;
  const expectedEntryHash = boundRowHash(cardBasis(card, scope, stOrigin), sourceIndex, { ...entry, content });
  return { entryAliases: { ...previous }, updated: [{ entryKey, expectedEntryHash }] };
}

function mergeRepeatedUidContent(card, previous, op, { scope, stOrigin } = {}) {
  const conflict = 'WORKSHOP_ENTRY_CONFLICT';
  fields(op, ['entryKey', 'expectedEntryHash', 'expectedUid', 'changes'], conflict);
  fields(op.entryKey, ['field', 'value'], conflict);
  fields(op.changes, ['content'], conflict);
  const { entryKey, changes: { content } } = op;
  const index = entryKey.value;
  if (packedSource(card) || !Number.isSafeInteger(index) || index < 0 || typeof content !== 'string') fail();
  const { rows, byKey, entries } = indexOf(card, previous);
  const row = rows[index];
  if (!repeatedUidRow(row, byKey) || row.entry.uid !== op.expectedUid ||
      boundRowHash(cardBasis(card, scope, stOrigin), index, row.entry) !== op.expectedEntryHash) fail();
  if (content === row.entry.content) throw Object.assign(hostError('WORKSHOP_NO_CHANGES', '这条正文没有变化'), { beforeWrite: true });
  entries[index] = { ...row.entry, content };
  const expectedEntryHash = boundRowHash(cardBasis(card, scope, stOrigin), index, entries[index]);
  return { entryAliases: { ...previous }, updated: [{ entryKey, expectedEntryHash }] };
}

export function mergeEntries(card, previous, ops, basis) {
  if (!Array.isArray(ops) || !ops.length || ops.length > 100) fail();
  if (ops.some(op => op?.entryKey?.field === 'repeatedUid')) {
    if (ops.length !== 1) fail();
    return mergeRepeatedUidContent(card, previous, ops[0], basis);
  }
  if (ops.some(op => op?.entryKey?.field === 'packedId')) {
    if (ops.length !== 1) fail();
    return mergePackedContent(card, previous, ops[0], basis);
  }
  const layout = describeWorkshopLocalWorldbook(card);
  const aliases = { ...previous }, { byKey, entries, slots } = indexOf(card, aliases), seen = new Set();
  for (const op of ops) {
    fields(op, ['entryKey','expectedEntryHash','changes']); fields(op.entryKey, ['field','value']);
    fields(op.changes, ['comment','content','enabled','selective','keys','secondary_keys']);
    const id = identity(op.entryKey), row = byKey.get(id);
    if (seen.has(id) || !row || row.expectedEntryHash !== op.expectedEntryHash || !Object.keys(op.changes).length) fail();
    seen.add(id);
    for (const [name, value] of Object.entries(op.changes)) {
      if (name === 'enabled' || name === 'selective') {
        if (typeof value !== 'boolean') fail();
      } else if (name.endsWith('keys')) {
        if (!Array.isArray(value) || value.some(v => typeof v !== 'string')) fail();
      } else if (typeof value !== 'string') fail();
    }
    if (row.marker || layout && isLocalWorldbookMarker(op.changes)) readOnly();
    row.entry = writeWorldbookFields(row.entry, op.changes);
    if (row.synthetic) {
      delete aliases[row.expectedEntryHash];
      aliases[digest(row.entry)] = row.key.value;
    }
  }
  for (const id of seen) {
    const row = byKey.get(id);
    entries[slots ? slots[row.index] : row.index] = row.entry;
  }
  const next = indexOf(card, aliases);
  for (const id of seen) if (!next.byKey.get(id)) fail();
  const updated = [...seen].map(id => {
    const { key, expectedEntryHash } = next.byKey.get(id);
    return { entryKey:key, expectedEntryHash };
  });
  return { entryAliases:aliases, updated };
}

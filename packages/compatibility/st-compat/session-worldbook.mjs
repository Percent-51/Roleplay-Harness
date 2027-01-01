import { isDeepStrictEqual } from 'node:util';
import { assertStJson, stError } from '../st-shell-semantics.mjs';
import { projectHelperWorldbook } from './bridge/helper-read-contract.mjs';

// Inverse of the existing helper projection. Keep unedited native fields (groups,
// macros, source-specific extensions) rather than round-tripping the whole card.
const positions = ['before_character_definition', 'after_character_definition', 'before_author_note',
  'after_author_note', 'at_depth', 'before_example_messages', 'after_example_messages'];
const logic = ['and_any', 'not_all', 'not_any', 'and_all'];
const roles = ['system', 'user', 'assistant'];
const invalid = () => { throw stError('ST_WORLDBOOK_INPUT', '世界书条目、UID 或批量命令不合法'); };
const limit = () => { throw stError('ST_WORLDBOOK_LIMIT', '世界书批次或存档副本超过限额'); };
const bytes = value => Buffer.byteLength(JSON.stringify(value));
export const maxBookHistoryBytes = 8 * 1024 * 1024;
export function checkBookRowCount(rows) {
  if (!Array.isArray(rows)) invalid();
  if (rows.length > 20000) limit();
}
const integer = n => Number.isSafeInteger(n) && n >= 0;
const uidOf = (row, index) => row.uid ?? row.id ?? index;
const validUid = id => integer(id) || typeof id === 'string' && !!id.trim() && id.length <= 128 && !id.startsWith('global:');
const words = value => Array.isArray(value) && value.every(key => typeof key === 'string');
function fields(row, allowed) {
  if (!row || typeof row !== 'object' || Array.isArray(row) || Object.keys(row).some(key => !allowed.includes(key))) invalid();
}
function validateBatch(input, batch) {
  if (!Array.isArray(batch)) invalid();
  if (batch.length > 1024) limit();
  try { assertStJson(batch); } catch { invalid(); }
  if (bytes(input) > 768 * 1024) limit();
}
function nativeEntry(value, uid, previous) {
  fields(value, ['uid','name','enabled','content','strategy','position','probability','recursion','effect','extra']);
  const prior = previous && projectHelperWorldbook({ entries: [previous] }).entries[0];
  if (prior && isDeepStrictEqual(value, { ...prior, uid })) return previous;
  const row = { ...previous, id: previous?.id ?? uid, uid };
  if (typeof value.content !== 'string' || value.name !== undefined && typeof value.name !== 'string' ||
      value.enabled !== undefined && typeof value.enabled !== 'boolean') invalid();
  row.content = value.content;
  if (value.name !== undefined) row.comment = value.name;
  if (value.extra !== undefined) {
    if (!value.extra || typeof value.extra !== 'object' || Array.isArray(value.extra)) invalid();
    row.extra = value.extra;
  }
  if (value.enabled !== undefined) {
    row.enabled = value.enabled;
    delete row.disabled; delete row.disable;
  }
  const ext = row.extensions = { ...previous?.extensions };
  const strategy = value.strategy;
  if (strategy !== undefined && !isDeepStrictEqual(strategy, prior?.strategy)) {
    fields(strategy, ['type','keys','keys_secondary','scan_depth']);
    const { type = 'selective', keys = [], keys_secondary: secondary = {}, scan_depth: depth = 'same_as_global' } = strategy;
    fields(secondary, ['logic','keys']);
    const mode = logic.indexOf(secondary.logic ?? 'and_any');
    if (!['constant','selective'].includes(type) || !words(keys) || !words(secondary.keys ?? []) || mode < 0 ||
        !(integer(depth) || depth === 'same_as_global')) invalid();
    row.constant = type === 'constant'; row.keys = keys; row.secondary_keys = secondary.keys ?? [];
    row.selective = !!row.secondary_keys.length; ext.selectiveLogic = mode; ext.vectorized = false;
    delete row.key; delete row.keysecondary; delete row.scan_depth; delete row.scanDepth; delete ext.scanDepth;
    if (depth === 'same_as_global') delete ext.scan_depth; else ext.scan_depth = depth;
  }
  if (value.position !== undefined && !isDeepStrictEqual(value.position, prior?.position)) {
    fields(value.position, ['type','role','depth','order']);
    const { type = 'at_depth', role = 'system', depth = 4, order = 100 } = value.position;
    if (!positions.includes(type) || !roles.includes(role) || !integer(depth) || !Number.isSafeInteger(order)) invalid();
    ext.position = positions.indexOf(type); ext.role = roles.indexOf(role); ext.depth = depth;
    ext.order = row.insertion_order = order;
  }
  if (value.probability !== undefined) {
    if (!Number.isFinite(value.probability) || value.probability < 0 || value.probability > 100) invalid();
    ext.probability = value.probability; ext.useProbability = true;
  }
  if (value.recursion !== undefined) {
    fields(value.recursion, ['prevent_incoming','prevent_outgoing','delay_until']);
    const { prevent_incoming = false, prevent_outgoing = false, delay_until = null } = value.recursion;
    if (typeof prevent_incoming !== 'boolean' || typeof prevent_outgoing !== 'boolean' ||
        delay_until !== null && !integer(delay_until)) invalid();
    ext.exclude_recursion = prevent_incoming; ext.prevent_recursion = prevent_outgoing; ext.delay_until_recursion = delay_until ?? 0;
  }
  if (value.effect !== undefined) {
    fields(value.effect, ['sticky','cooldown','delay']);
    for (const key of ['sticky','cooldown','delay']) {
      if (!integer(value.effect[key] ?? 0)) invalid();
      ext[key] = value.effect[key] ?? 0;
    }
  }
  return row;
}

// Each edition can use each base occurrence once. Older encoders pointed
// identical rows at the last index, so retain their actual multiplicity.
export function bookIndexAllocator(entries) {
  const byValue = new Map(), memo = new WeakMap();
  for (const [i, row] of entries.entries()) {
    const key = JSON.stringify(row);
    if (!byValue.has(key)) byValue.set(key, []);
    const indices = byValue.get(key);
    indices.push(i);
    memo.set(row, indices);
  }
  return () => {
    const used = new Map();
    return row => {
      if (!memo.has(row)) memo.set(row, byValue.get(JSON.stringify(row)));
      const indices = memo.get(row);
      if (!indices) return;
      const position = used.get(indices) ?? 0, index = indices[position];
      if (index === undefined || !isDeepStrictEqual(row, entries[index])) return;
      used.set(indices, position + 1);
      return index;
    };
  };
}

// An edition holds original entry indices or edited rows. Checkpoints contain
// only the edition number; no book text is multiplied by messages or swipes.
export function materializeSessionBook(original, snapshot, cardRevision) {
  if (snapshot.bookHead === undefined) return original;
  const edition = snapshot.bookEditions?.[snapshot.bookHead];
  if (!edition || edition.cardRevision !== cardRevision)
    throw stError('ST_WORLDBOOK_SOURCE_CHANGED', '世界书底本已变化，不能自动套用旧副本');
  checkBookRowCount(edition.rows);
  const seen = new Set();
  let duplicates = false;
  const entries = edition.rows.map(item => {
    if (integer(item)) {
      if (seen.has(item)) duplicates = true;
      seen.add(item);
    }
    const row = integer(item) ? original.entries[item] : item;
    if (!row || typeof row !== 'object' || Array.isArray(row)) invalid();
    return row;
  });
  if (duplicates) {
    const allocate = bookIndexAllocator(original.entries)();
    for (const [i, item] of edition.rows.entries()) {
      if (!integer(item)) continue;
      const index = allocate(original.entries[item]);
      if (index === undefined) invalid();
      entries[i] = original.entries[index];
    }
  }
  return { ...original, entries };
}

/**
 * 作者面板对本档停用资料的局部改稿。宿主在读取时留存 binding：本支 scope、
 * 底本 bookSource、字符串 revision、绑定名 name 和准读条目的公开 entries。
 * 面板只提议 { name, entries: [{ uid, content }] }，不传整书，不提供前像。
 * 预览和确认时均重新核对，所有目标都须有原生唯一编号、完整可读的旧正文，
 * 且原版和本档仍停用。返回供宿主核稿的 changes 和未提交的会话版本。
 * 此计算不授予写权限；实际提交须由宿主重新核实来源、在挂许可和玩家确认。
 */
export function prepareBookContentPatch({ original, snapshot, scope, bookSource, binding, input }) {
  const denied = () => { throw stError('ST_WORLDBOOK_SCOPE', '只能修改本档绑定书中已读的停用资料正文'); };
  const stale = () => { throw stError('PLAY_ACTION_STALE', '存档或世界书已变化，请重新读取'); };
  fields(input, ['name', 'entries']);
  if (!binding || !scope || !isDeepStrictEqual(binding.scope, scope) || !bookSource ||
      binding.bookSource !== bookSource || !input.name || input.name !== binding.name ||
      input.name !== original.name || !Array.isArray(binding.entries)) denied();
  if (binding.revision !== String(snapshot.revision)) stale();
  const batch = input.entries;
  validateBatch(input, batch);
  if (!batch.length) invalid();
  const targets = new Map();
  for (const item of batch) {
    fields(item, ['uid', 'content']);
    if (!validUid(item.uid) || targets.has(item.uid) || typeof item.content !== 'string') invalid();
    targets.set(item.uid, item.content);
  }
  // A read may use an array index as a display ID. It must never select a
  // write target, even when it collides with a different row's native UID.
  function indexed(rows, projected = false) {
    const found = new Map();
    for (const [index, row] of rows.entries()) {
      const uid = projected ? row.uid : uidOf(row, index);
      if (!targets.has(uid)) continue;
      if (found.has(uid) || !projected && row.uid == null && row.id == null) denied();
      found.set(uid, row);
    }
    if (found.size !== targets.size) denied();
    return found;
  }
  const current = materializeSessionBook(original, snapshot, bookSource);
  checkBookRowCount(current.entries);
  const base = indexed(original.entries);
  const active = current === original ? base : indexed(current.entries);
  const visible = indexed(binding.entries, true);
  const changes = [];
  for (const [uid, after] of targets) {
    const source = base.get(uid), row = active.get(uid), read = visible.get(uid);
    const [first, now] = projectHelperWorldbook({ entries: [source, row] }).entries;
    if (first.enabled !== false || now.enabled !== false || read.enabled !== false ||
        typeof source.content !== 'string' || typeof row.content !== 'string' ||
        typeof read.content !== 'string' || typeof read.name !== 'string') denied();
    if (read.content !== row.content || read.name !== now.name) stale();
    if (read.content !== after) changes.push({ uid, name: read.name, before: read.content, after });
  }
  if (!changes.length) return { changes, bookHead: snapshot.bookHead, bookEditions: snapshot.bookEditions };
  const entries = current.entries.map((row, index) => {
    const uid = uidOf(row, index);
    return targets.has(uid) && row.content !== targets.get(uid) ? { ...row, content: targets.get(uid) } : row;
  });
  return { ...bookEdition(original, entries, snapshot, bookSource), changes };
}

// A position-derived UID is valid only against the same ordered read, never
// as an independent address for the panel's content approval path above.
function patchEnabled(original, current, snapshot, cardRevision, input) {
  fields(input, ['name', 'command', 'entries']);
  validateBatch(input, input.entries);
  checkBookRowCount(current.entries);
  const uids = new Set();
  for (const [index, row] of current.entries.entries()) {
    // Helper-shaped rows pass through projectHelperWorldbook verbatim: unlike
    // native entries, they do not acquire an index when their UID is absent.
    const uid = row.strategy && row.position && typeof row.position === 'object' ? row.uid : uidOf(row, index);
    if (uid == null || uids.has(uid)) invalid();
    uids.add(uid);
  }
  const seen = new Set(), changes = [];
  for (const item of input.entries) {
    fields(item, ['index', 'uid', 'enabled']);
    const { index, uid, enabled } = item;
    if (!integer(index) || index >= current.entries.length || seen.has(index) ||
        !validUid(uid) || typeof enabled !== 'boolean') invalid();
    seen.add(index);
    const row = current.entries[index];
    if (uidOf(row, index) !== uid) invalid();
    const [prior] = projectHelperWorldbook({ entries: [row] }).entries;
    if (prior.enabled !== enabled) changes.push({ index, uid, enabled });
  }
  const result = { changes };
  if (!changes.length) return { result };
  const entries = current.entries.slice();
  for (const { index, enabled } of changes) {
    const row = { ...entries[index], enabled };
    delete row.disable;
    delete row.disabled;
    entries[index] = row;
  }
  return { ...bookEdition(original, entries, snapshot, cardRevision), result };
}

export function editSessionBook(original, current, snapshot, cardRevision, input) {
  const { command, name } = input;
  if (command === 'patchWorldbookEnabled') return patchEnabled(original, current, snapshot, cardRevision, input);
  const remove = command === 'deleteWorldbookEntries', create = command === 'createWorldbookEntries';
  if (!remove && !create && command !== 'replaceWorldbook' && command !== 'updateWorldbookWith') invalid();
  fields(input, ['name','command',remove ? 'uids' : 'entries']);
  const batch = remove ? input.uids : input.entries;
  validateBatch(input, batch);
  const previous = new Map(current.entries.map((row, i) => [uidOf(row, i), row]));
  if (previous.size !== current.entries.length) invalid();
  const used = new Set(), fresh = [], deleted = [];
  let entries;
  if (remove) {
    for (const uid of batch) {
      if (!validUid(uid) || used.has(uid) || !previous.has(uid)) invalid();
      used.add(uid); deleted.push({ ...previous.get(uid), uid });
    }
    entries = current.entries.filter((row, i) => !used.has(uidOf(row, i)));
  } else {
    let next = 0;
    for (const id of previous.keys()) if (integer(id)) next = Math.max(next, id + 1);
    for (const item of batch) if (integer(item?.uid)) next = Math.max(next, item.uid + 1);
    for (const item of batch) {
      const id = item?.uid === undefined ? next++ : item.uid;
      if (!validUid(id) || used.has(id) || create && previous.has(id)) invalid();
      used.add(id);
      fresh.push(nativeEntry(item, id, previous.get(id)));
    }
    entries = create ? [...current.entries, ...fresh] : fresh;
  }
  checkBookRowCount(entries);
  if (new Set(entries.map((row, i) => row.id ?? row.uid ?? i)).size !== entries.length && !remove) invalid();
  const edition = bookEdition(original, entries, snapshot, cardRevision);
  const { rows } = edition.bookEditions[edition.bookHead];
  const project = list => projectHelperWorldbook({ name, entries: list }).entries;
  const result = { worldbook: project(rows.map(item => integer(item) ? original.entries[item] : item)),
    ...(create && { new_entries: project(fresh) }), ...(remove && { deleted_entries: project(deleted) }) };
  return { ...edition, result };
}

function bookEdition(original, entries, snapshot, cardRevision) {
  const originals = new Map(original.entries.map((row, i) => [row, i]));
  const rows = entries.map((row, i) => {
    // A row without a native id must keep its original identity after a delete.
    const source = originals.get(row);
    if (source !== undefined && source !== i && row.id == null) return { ...row, id: row.uid ?? source };
    return source ?? row;
  });
  const bookHead = snapshot.revision + 1;
  const bookEditions = { ...snapshot.bookEditions, [bookHead]: { cardRevision, rows } };
  if (bytes(bookEditions) > maxBookHistoryBytes) limit();
  return { bookHead, bookEditions };
}

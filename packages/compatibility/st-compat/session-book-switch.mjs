import { isDeepStrictEqual as equal } from 'node:util';
import { stError } from '../st-shell-semantics.mjs';
import { bookIndexAllocator, checkBookRowCount, materializeSessionBook, maxBookHistoryBytes } from './session-worldbook.mjs';
import { mergeSessionBooks } from './session-book-merge.mjs';

function stale() {
  throw stError('ST_WORLDBOOK_SOURCE_CHANGED', '本档世界书版本或历史引用已经变化，请重新核对');
}
function limit() {
  throw stError('ST_WORLDBOOK_LIMIT', '世界书或历史副本超过存档限额');
}

export function prepareSessionBookSwitch({ snapshot, base, incoming, from, to, choices, undo }) {
  const revision = snapshot.revision + 1;
  if (![from, to].every(v => typeof v === 'string' && v.length) || from === to ||
      !Number.isSafeInteger(revision) || revision < 1 || !Array.isArray(base?.entries) || !Array.isArray(incoming?.entries)) stale();
  const old = snapshot.bookEditions ?? {};
  const read = head => {
    if (head === undefined || !Object.hasOwn(old, head) || !Array.isArray(old[head]?.rows)) stale();
    return materializeSessionBook(base, { bookHead: head, bookEditions: old }, from);
  };
  if (undo !== undefined && (undo?.from !== to || undo?.to !== from)) stale();
  const local = snapshot.bookHead === undefined ? base : read(snapshot.bookHead);
  const { book, conflicts } = mergeSessionBooks({ choices, local,
    base: undo ? read(undo.after) : base, incoming: undo ? read(undo.before) : incoming });
  if (conflicts.length) return { conflicts };
  checkBookRowCount(book.entries);
  const allocator = bookIndexAllocator(incoming.entries), bookEditions = Object.create(null);
  let size = 2;
  function put(head, entries) {
    if (Object.hasOwn(bookEditions, head)) stale();
    checkBookRowCount(entries);
    const encode = allocator(), rows = [];
    const edition = { cardRevision: to, rows };
    size += Buffer.byteLength(JSON.stringify({ [head]: edition })) - 2 + (size > 2 ? 1 : 0);
    if (size > maxBookHistoryBytes) limit();
    for (const entry of entries) {
      const value = encode(entry) ?? entry;
      size += Buffer.byteLength(JSON.stringify(value)) + (rows.length ? 1 : 0);
      if (size > maxBookHistoryBytes) limit();
      rows.push(value);
    }
    bookEditions[head] = edition;
  }
  for (const head of Object.keys(old)) put(head, read(head).entries);
  const implicit = 'base:' + revision;
  function pin(point) {
    if (!point) return;
    if (point.bookHead === undefined) {
      if (!Object.hasOwn(bookEditions, implicit)) put(implicit, base.entries);
      point.bookHead = implicit;
    } else if (!Object.hasOwn(old, point.bookHead)) stale();
  }
  if (Object.hasOwn(old, implicit)) stale();
  const next = structuredClone({ ...snapshot, bookEditions: undefined });
  if (!equal(local.entries, book.entries)) delete next.worldbookExecution;
  pin(next);
  for (const message of next.messages) {
    pin(message.historyCheckpoint);
    pin(message.settlementCheckpoint);
    for (const slot of message.swipe_info ?? []) pin(slot?.extra?.historyCheckpoint);
  }
  const before = next.bookHead;
  put(revision, book.entries);
  return { conflicts, snapshot: { ...next, revision, bookHead: revision, bookEditions: structuredClone(bookEditions) },
    ...(!undo && { undo: { from, to, before, after: revision } }) };
}

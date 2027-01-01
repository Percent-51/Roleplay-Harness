import { isDeepStrictEqual as equal } from 'node:util';
import { validateStChat, stFilename } from '../compatibility/portable-st-native.mjs';
import { compileStShellCard } from '../compatibility/st-shell-session.mjs';
import { materializeSessionBook } from '../compatibility/st-compat/session-worldbook.mjs';
import { hostError } from './batch1-02-host-support.mjs';
import { bindingOf, versionIdentity } from './st-save-definition.mjs';

const format = 'st-definitions/v1';
const conflict = () => hostError('NATIVE_EDIT_CONFLICT', '目标作品或版本与备份不一致');
const missing = () => hostError('PLAY_WORK_VERSION_MISSING', '缺少存档所需的作品版本');
const text = value => typeof value === 'string' && value.trim().length > 0;
function check(ok) {
  if (!ok) throw hostError('BACKUP_STRUCTURE', 'ST 存档、书头或版本清单不一致');
}
function keys(value, allowed) {
  check(value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).every(k => allowed.includes(k)));
}
export function ensureStDefinitions(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS definitions (
    workId TEXT NOT NULL, revision INTEGER NOT NULL, version TEXT UNIQUE NOT NULL,
    origin TEXT NOT NULL, draftRevision INTEGER, body TEXT NOT NULL, PRIMARY KEY(workId,revision))`);
}
function current(db, workId, origin) {
  const row = db?.prepare('SELECT version, origin FROM definitions WHERE workId=? ORDER BY revision DESC LIMIT 1').get(workId);
  if (row && row.origin !== origin) throw conflict();
  return row?.version ?? null;
}
export function referencedStBookHeads(records, binding) {
  const head = records[0].chat_metadata.rph_st_shell, editions = head.bookEditions ?? {};
  const referenced = new Set();
  const point = key => {
    if (key === undefined) return;
    check(Object.hasOwn(editions, key));
    referenced.add(String(key));
  };
  point(head.bookHead);
  for (const { extra } of records.slice(1)) {
    point(extra?.historyCheckpoint?.bookHead);
    point(extra?.settlementCheckpoint?.bookHead);
    for (const slot of extra?.swipe_info ?? []) point(slot?.extra?.historyCheckpoint?.bookHead);
  }
  if (binding?.active) {
    const { undo, active } = binding;
    check(undo?.to === binding.bookSource && text(undo.from) && undo.before !== undefined && undo.after === active.revision);
    point(undo.before); point(undo.after);
  }
  return referenced;
}
function validateBooks(records, binding, book) {
  referencedStBookHeads(records, binding);
  const editions = records[0].chat_metadata.rph_st_shell.bookEditions ?? {};
  for (const [bookHead, edition] of Object.entries(editions)) {
    check(Array.isArray(edition?.rows) && edition.cardRevision === binding.bookSource);
    materializeSessionBook(book, { bookHead, bookEditions: editions }, binding.bookSource);
  }
}

// The container owns the outer transaction. Never change caller-owned chat records.
function transfer({ workId, origin, sessions, head, read, originalVersion, restoring }) {
  stFilename(workId);
  check(text(origin) && Array.isArray(sessions) && (head === null || text(head)));
  const versions = new Map(), books = new Map(), bindings = [], ids = new Set();
  function need(version) {
    if (!text(version)) throw missing();
    if (!versions.has(version)) {
      const row = read(version);
      if (!row) throw missing();
      keys(row, ['revision', 'version', 'card', 'preset']);
      check(row.version === version && Number.isSafeInteger(row.revision) && row.revision >= 0 && row.card);
      books.set(version, compileStShellCard({ input: row.card }).book);
      versions.set(version, row);
    }
    return versions.get(version);
  }
  const latest = head && need(head);
  const result = sessions.map(save => {
    keys(save, ['format', 'scope', 'nativeSave']);
    check(save?.format === 'portable-game-session/v1' && save.scope?.workId === workId && save.scope.workspaceId === sessions[0].scope.workspaceId);
    validateStChat(save.nativeSave, save.scope);
    const { sessionId, branchId } = save.scope;
    check(!ids.has(sessionId)); ids.add(sessionId);
    const copy = structuredClone(save), { records } = copy.nativeSave;
    const shell = records[0].chat_metadata?.rph_st_shell;
    check(Number.isSafeInteger(shell?.revision) && shell.revision >= 0);
    for (const key of ['trustCardUi', 'grants', 'permissions', 'capabilities', 'authorGrants', 'scriptUpdater'])
      check(!Object.hasOwn(shell, key));
    const binding = bindingOf(copy);
    if (binding !== undefined) {
      keys(binding, ['origin', 'version', 'bookSource', 'active', 'events', 'undo']);
      check(binding.events === undefined || Array.isArray(binding.events));
      for (const event of binding.events ?? []) {
        keys(event, ['operation', 'syncId', 'previousVersion', 'source', 'revision']);
        keys(event.source, ['workId', 'version', 'revision']);
        check(event.source.workId === workId && event.source.version === event.source.revision && text(event.source.version));
      }
      if (binding.undo) keys(binding.undo, ['from', 'to', 'before', 'after']);
      check(text(binding.bookSource) && Object.hasOwn(binding, 'origin') !== Object.hasOwn(binding, 'version'));
      if (Object.hasOwn(binding, 'origin')) {
        if (binding.origin !== (restoring ? null : origin)) throw conflict();
        if (head) {
          check(!restoring);
          binding.version = need(originalVersion()).version;
          delete binding.origin;
        } else binding.origin = restoring ? origin : null;
        copy.nativeSave.jsonl = records.map(row => JSON.stringify(row)).join('\n') + '\n';
      }
      if (Object.hasOwn(binding, 'version')) {
        const row = need(binding.version);
        if (!latest) throw missing();
        check(row.revision <= latest.revision);
        if (row.revision || binding.bookSource.startsWith('definition-')) check(binding.bookSource === versionIdentity(row.version));
        if (binding.active) {
          const active = binding.active, previous = need(active.previousVersion);
          check(active.operation === 'sync' && text(active.syncId) && active.source?.workId === workId &&
            active.source.version === row.version && active.source.revision === row.version && active.revision <= shell.revision &&
            previous.revision < row.revision && equal(active, binding.events?.at(-1)) &&
            (!previous.revision || binding.undo?.from === versionIdentity(previous.version)));
        } else check(binding.undo === undefined);
        validateBooks(records, binding, books.get(row.version));
      } else check(!binding.active && !binding.undo);
    }
    bindings.push({ sessionId, branchId, revision: shell.revision, version: binding?.version ?? null,
      previousVersion: binding?.active?.previousVersion ?? null, bookHead: shell.bookHead ?? null, bookSource: binding?.bookSource ?? null });
    return copy;
  });
  return { sessions: result, manifest: { format, workId, head, versions: [...versions.values()], bindings } };
}

export function collectStDefinitions({ db, workId, origin, sessions }) {
  const head = current(db, workId, origin);
  const find = db?.prepare('SELECT revision, version, body FROM definitions WHERE workId=? AND version=?');
  return transfer({ workId, origin, sessions, head,
    originalVersion: () => db.prepare('SELECT version FROM definitions WHERE workId=? AND revision=0').get(workId)?.version,
    read(version) {
      const row = find?.get(workId, version);
      if (row) return { revision: row.revision, version, ...JSON.parse(row.body) };
    } });
}

export function restoreStDefinitions({ db, workId, origin, sessions, manifest }) {
  keys(manifest, ['format', 'workId', 'head', 'versions', 'bindings']);
  check(manifest.format === format && manifest.workId === workId && Array.isArray(manifest.versions));
  const index = new Map(manifest.versions.map(row => [row?.version, row]));
  const result = transfer({ workId, origin, sessions, head: manifest.head, restoring: true, read: key => index.get(key) });
  check(equal(result.manifest.bindings, manifest.bindings) && result.manifest.versions.length === manifest.versions.length);
  db.exec('BEGIN IMMEDIATE');
  try {
    ensureStDefinitions(db);
    const head = current(db, workId, origin);
    if (head && head !== manifest.head) throw conflict();
    const find = db.prepare('SELECT * FROM definitions WHERE version=? OR (workId=? AND revision=?)');
    const insert = db.prepare('INSERT INTO definitions (workId,revision,version,origin,body) VALUES (?,?,?,?,?)');
    for (const { revision, version, ...body } of result.manifest.versions) {
      const old = find.get(version, workId, revision);
      if (!old) insert.run(workId, revision, version, origin, JSON.stringify(body));
      else if (old.workId !== workId || old.origin !== origin || old.version !== version || old.revision !== revision ||
        !equal(JSON.parse(old.body), body)) throw conflict();
    }
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

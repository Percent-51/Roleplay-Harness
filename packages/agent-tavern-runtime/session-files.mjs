import { channel } from 'node:diagnostics_channel';
import * as fs from 'node:fs';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { openSqlite } from '../storage-port/sqlite-file.mjs';
import { failure, identifier, object } from './protocol.mjs';

const io = channel('rph.at.sqlite');
const suffix = '.at.sqlite';
export const isSqliteSession = file => file.endsWith(suffix);
export function sessionIdFromName(name) {
  if (name.startsWith('.')) return;
  if (isSqliteSession(name)) return name.slice(0, -suffix.length);
  if (name.endsWith('.json')) return name.slice(0, -5);
}

// The switch chooses a new file, never the authority for an existing ID.
export function sessionFile(directory, id, createSqlite = false) {
  const prefix = join(directory, identifier(id, '会话ID'));
  const json = prefix + '.json', sqlite = prefix + suffix;
  if (fs.existsSync(sqlite)) {
    if (fs.existsSync(json)) throw failure('SESSION_EXISTS', '同一会话同时存在 JSON 和 SQLite 存档，请先分开两个副本');
    return sqlite;
  }
  return createSqlite && !fs.existsSync(json) ? sqlite : json;
}

const invalid = () => failure('SAVE_INVALID', 'AT 增量存档版本或记录不完整');
function checkVersion(db) {
  if (db.prepare('PRAGMA user_version').get().user_version !== 1) throw invalid();
}

export function readSessionHeader(file) {
  return isSqliteSession(file) ? readSqliteSession(file, true) : JSON.parse(fs.readFileSync(file, 'utf8'));
}

export function readSqliteSession(file, headerOnly = false) {
  const start = io.hasSubscribers ? performance.now() : null;
  // In the exceptional case of a hot journal, SQLite needs write access to recover it.
  const db = openSqlite(file, { readOnly: !fs.existsSync(file + '-journal') });
  let completed = false;
  try {
    db.exec('BEGIN');
    checkVersion(db);
    const head = db.prepare('SELECT * FROM head WHERE id=1').get();
    if (!head) throw invalid();
    const save = JSON.parse(head.body);
    if (headerOnly) { completed = true; return save; }
    save.turns = [];
    for (const row of db.prepare('SELECT position, body FROM turns ORDER BY position').iterate()) {
      if (row.position !== save.turns.length) throw invalid();
      save.turns.push(JSON.parse(row.body));
    }
    const receipts = db.prepare('SELECT request, body FROM receipts ORDER BY rowid').all();
    if (save.turns.length !== head.floors || receipts.length !== head.requests ||
        (receipts.length && !object(save.hostRequests))) throw invalid();
    if (object(save.hostRequests)) save.hostRequests = Object.fromEntries(receipts.map(row => [JSON.parse(row.request), JSON.parse(row.body)]));
    completed = true;
    return save;
  } finally {
    db.close();
    if (completed && start !== null) io.publish({ file, operation: headerOnly ? 'header' : 'read', ms: performance.now() - start });
  }
}

function commit(db, session, fresh, change) {
  db.exec('PRAGMA synchronous=FULL; BEGIN IMMEDIATE');
  if (fresh) db.exec(`
    PRAGMA user_version=1;
    CREATE TABLE head(id INTEGER PRIMARY KEY CHECK(id=1), body TEXT NOT NULL, floors INTEGER NOT NULL, requests INTEGER NOT NULL);
    CREATE TABLE turns(position INTEGER PRIMARY KEY, body TEXT NOT NULL);
    CREATE TABLE receipts(request TEXT PRIMARY KEY, body TEXT NOT NULL);
  `);
  else checkVersion(db);
  const { turns, hostRequests, ...body } = session;
  if (hostRequests != null && !object(hostRequests)) throw invalid();
  if (hostRequests !== undefined) body.hostRequests = hostRequests === null ? null : {};
  const putTurn = db.prepare(`INSERT INTO turns VALUES(?,?) ON CONFLICT(position) DO UPDATE
    SET body=excluded.body WHERE turns.body<>excluded.body`);
  const putReceipt = db.prepare(`INSERT INTO receipts VALUES(?,?) ON CONFLICT(request) DO UPDATE SET body=excluded.body`);
  if (change?.requestId !== undefined) {
    putReceipt.run(JSON.stringify(change.requestId), JSON.stringify(hostRequests[change.requestId]));
  } else if (change?.tail) {
    putTurn.run(turns.length - 1, JSON.stringify(turns.at(-1)));
  } else {
    db.prepare('DELETE FROM turns WHERE position>=?').run(turns.length);
    for (const [i, turn] of turns.entries()) putTurn.run(i, JSON.stringify(turn));
    db.exec('DELETE FROM receipts');
    for (const [id, record] of Object.entries(hostRequests ?? {})) putReceipt.run(JSON.stringify(id), JSON.stringify(record));
  }
  db.prepare(`INSERT INTO head VALUES(1,?,?,?) ON CONFLICT(id) DO UPDATE
    SET body=excluded.body, floors=excluded.floors, requests=excluded.requests
    WHERE head.body<>excluded.body OR head.floors<>excluded.floors OR head.requests<>excluded.requests`)
    .run(JSON.stringify(body), turns.length, Object.keys(hostRequests ?? {}).length);
  db.exec('COMMIT');
}

export function writeSqliteSession(file, session, change) {
  const start = io.hasSubscribers ? performance.now() : null;
  const fresh = !fs.existsSync(file);
  if (fresh && change) throw failure('REVISION_STALE', '原存档已移除');
  const target = fresh ? join(dirname(file), `.pending-${randomUUID()}.sqlite`) : file;
  try {
    const db = openSqlite(target);
    try { commit(db, session, fresh, change); }
    finally { db.close(); } // Closing an uncommitted connection rolls the entire transaction back.
    if (fresh) fs.renameSync(target, file);
  } catch (error) {
    if (fresh && fs.existsSync(target)) fs.unlinkSync(target);
    throw error;
  }
  if (start !== null) io.publish({ file, operation: 'write', ms: performance.now() - start });
}

// Timeline readers never open a writer, recover a journal or load receipts.
// The primary key is a zero-based turn position, independent of trigger-only input.
function withHistory(file, read) {
  const db = openSqlite(file, { readOnly: true });
  try {
    db.exec('BEGIN');
    checkVersion(db);
    return read(db);
  } finally { db.close(); }
}

export function readSqliteBranch(file) {
  return withHistory(file, db => {
    const head = db.prepare(`SELECT floors AS turnCount,
      json_extract(body,'$.workspaceId') AS workspaceId, json_extract(body,'$.packId') AS packId,
      json_extract(body,'$.sessionId') AS sessionId, json_extract(body,'$.branchId') AS branchId,
      json_extract(body,'$.revision') AS revision, json_extract(body,'$.parent.sessionId') AS parentSessionId,
      json_extract(body,'$.parent.branchId') AS parentBranchId, json_extract(body,'$.forkTurn') AS forkTurn FROM head WHERE id=1`).get();
    if (!head) throw invalid();
    return head;
  });
}

export function readSqliteTurns(file, start, end) {
  return withHistory(file, db => {
    const rows = db.prepare(`SELECT json_extract(body,'$.id') AS id, json_extract(body,'$.input') AS input,
      json_extract(body,'$.text') AS text, json_extract(body,'$.triggerOnly') AS triggerOnly
      FROM turns WHERE position>=? AND position<? ORDER BY position`).all(start, end);
    if (rows.length !== end - start) throw invalid();
    return rows;
  });
}

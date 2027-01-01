// SPDX-License-Identifier: AGPL-3.0
// Independent sidecar for one host-bound installation/session. A child sees
// each ancestor only up to the inherited commit, never its later writes.
import { openSqlite } from '../../storage-port/sqlite-file.mjs';
import { isDeepStrictEqual } from 'node:util';

function requireValue(ok, message, code = 'COLLECTION_INPUT') {
  if (!ok) throw Object.assign(new Error(message), { code });
}
function key(id) {
  requireValue(typeof id === 'string' && id.trim() && id.length <= 256 && !id.includes('\0') && id.isWellFormed(), '集合标识无效');
  return id;
}
function encode(value) {
  const json = JSON.stringify(value);
  requireValue(json !== undefined && isDeepStrictEqual(value, JSON.parse(json)), '集合值须可无损保存为 JSON');
  return json;
}
function transaction(db, run) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = run();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

// Monotone seq identifies a cut within the branch; turn is descriptive only.
// Parent ranges and child ranges never overlap. No history copy at fork.
const pageSql = `SELECT seq, ordinal, item, body FROM edits INDEXED BY collection_time
  WHERE branch=? AND collection=? AND seq<=? AND (seq,ordinal)<(?,?)
  ORDER BY seq DESC, ordinal DESC LIMIT ?`;
export function openBranchCollections(path, { workId, sessionId, packageRevision, rootBranch = 'main', legacyRevision }) {
  const owner = JSON.stringify([key(workId), key(sessionId), key(packageRevision)]);
  const db = openSqlite(path);
  try {
    db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=3000;
      CREATE TABLE IF NOT EXISTS binding (slot INTEGER PRIMARY KEY CHECK(slot=1), owner TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS branches (
        id TEXT PRIMARY KEY, parent TEXT REFERENCES branches(id), cut INTEGER NOT NULL, head INTEGER NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS commits (
        branch TEXT REFERENCES branches(id), seq INTEGER, turn INTEGER NOT NULL, PRIMARY KEY(branch,seq)
      ) STRICT, WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS edits (
        branch TEXT, collection TEXT, item TEXT, seq INTEGER, ordinal INTEGER NOT NULL, body TEXT,
        PRIMARY KEY(branch,collection,item,seq), FOREIGN KEY(branch,seq) REFERENCES commits(branch,seq)
      ) STRICT, WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS collection_time ON edits(branch,collection,seq DESC,ordinal DESC);
      CREATE INDEX IF NOT EXISTS commit_by_turn ON commits(branch,turn DESC,seq DESC);
      CREATE TABLE IF NOT EXISTS fork_intent (
        slot INTEGER PRIMARY KEY CHECK(slot=1), source TEXT NOT NULL, target TEXT NOT NULL, turn INTEGER NOT NULL, cut INTEGER NOT NULL
      ) STRICT;`);
    db.prepare('INSERT OR IGNORE INTO binding VALUES(1,?)').run(owner);
    const stored = db.prepare('SELECT owner FROM binding WHERE slot=1').get().owner;
    requireValue(stored === owner || (typeof legacyRevision === 'string' && legacyRevision.startsWith('local:') &&
      /^[a-f0-9]{64}$/.test(packageRevision) && stored === JSON.stringify([workId, sessionId, key(legacyRevision)])),
      '集合不属于此作品修订和存档', 'COLLECTION_BINDING');
    db.prepare('INSERT INTO branches SELECT ?,NULL,0,0 WHERE NOT EXISTS(SELECT 1 FROM branches)').run(key(rootBranch));
  } catch (error) { db.close(); throw error; }
  const branch = db.prepare('SELECT * FROM branches WHERE id=?');
  const latest = db.prepare(`SELECT seq,body FROM edits WHERE branch=? AND collection=? AND item=? AND seq<=?
    ORDER BY seq DESC LIMIT 1`);
  const page = db.prepare(pageSql);
  const commitTurn = db.prepare('SELECT turn FROM commits WHERE branch=? AND seq=?');
  const addCommit = db.prepare('INSERT INTO commits VALUES(?,?,?)');
  const addEdit = db.prepare('INSERT INTO edits VALUES(?,?,?,?,?,?)');
  const advance = db.prepare('UPDATE branches SET head=? WHERE id=?');
  function lookup(id) {
    const row = branch.get(key(id));
    requireValue(row, '集合分支不存在', 'COLLECTION_BRANCH');
    return row;
  }
  function lineage(id, at) {
    let row = lookup(id);
    at ??= row.head;
    requireValue(Number.isSafeInteger(at) && at >= 0 && at <= row.head, '集合切点无效');
    const ranges = [];
    while (row) {
      if (at > row.cut) ranges.push({ branch: row.id, at });
      if (!row.parent) break;
      at = Math.min(at, row.cut);
      row = lookup(row.parent);
    }
    return ranges;
  }
  function latestAt(ranges, collection, id) {
    for (const range of ranges) {
      const item = latest.get(range.branch, collection, id, range.at);
      if (item) return item; // NULL body is a tombstone, not an invitation to search the parent.
    }
  }
  function get({ branchId, collection, id, at }) {
    const row = latestAt(lineage(branchId, at), key(collection), key(id));
    return row?.body == null ? undefined : JSON.parse(row.body);
  }
  function fork({ from, branchId, at }) {
    return transaction(db, () => {
      const source = lookup(from);
      at ??= source.head;
      requireValue(Number.isSafeInteger(at) && at >= 0 && at <= source.head, '分叉切点无效');
      requireValue(!branch.get(key(branchId)), '集合分支已存在', 'COLLECTION_CONFLICT');
      db.prepare('INSERT INTO branches VALUES(?,?,?,?)').run(branchId, from, at, at);
      return { branchId, seq: at };
    });
  }
  // An inherited prefix may end in the middle of a turn. Never select a
  // later parent commit just because it shares the same turn number.
  const cutAt = db.prepare(`SELECT seq FROM commits WHERE branch=? AND turn<=? AND seq<=?
    ORDER BY turn DESC,seq DESC LIMIT 1`);
  function lastAtTurn(from, turn) {
    for (const range of lineage(from)) {
      const row = cutAt.get(range.branch, turn, range.at);
      if (row) return row.seq;
    }
    return 0;
  }
  function prepareFork({ from, branchId, turn, at }) {
    return transaction(db, () => {
      requireValue(Number.isSafeInteger(turn) && turn >= 0, '分叉楼层无效');
      const end = lastAtTurn(from, turn);
      const cut = at === undefined ? end : at;
      requireValue(Number.isSafeInteger(cut) && cut >= lastAtTurn(from, turn - 1) && cut <= end,
        '集合切点不属于指定楼层', 'COLLECTION_CUT');
      requireValue(!branch.get(key(branchId)), '集合分支已存在', 'COLLECTION_CONFLICT');
      db.prepare('INSERT INTO fork_intent VALUES(1,?,?,?,?)').run(from, branchId, turn, cut);
    });
  }
  function recoverFork(store) {
    const pending = db.prepare('SELECT * FROM fork_intent WHERE slot=1').get();
    if (!pending) return;
    transaction(db, () => {
      let saved;
      try { saved = store.readBranch(pending.target); }
      catch (error) { if (error.code !== 'BRANCH_NOT_FOUND') throw error; }
      if (saved) {
        requireValue(saved.parentBranchId === pending.source && saved.forkTurn === pending.turn,
          '世界分支与业务切点不匹配', 'COLLECTION_BINDING');
        db.prepare('INSERT INTO branches VALUES(?,?,?,?)').run(pending.target, pending.source, pending.cut, pending.cut);
      }
      db.exec('DELETE FROM fork_intent WHERE slot=1');
    });
  }
  function commit({ branchId, expectedSeq, turn, changes }) {
    requireValue(Number.isSafeInteger(turn) && turn >= 0 && Array.isArray(changes) && changes.length, '缺少楼层或变更');
    const items = new Set();
    const rows = changes.map(({ collection, id, op, value }) => {
      const item = JSON.stringify([key(collection), key(id)]);
      requireValue(!items.has(item), '单次提交不能重复写同一条记录');
      items.add(item);
      requireValue(op === 'put' || op === 'delete' && value === undefined, '集合操作须为 put 或 delete');
      return { collection, id, body: op === 'delete' ? null : encode(value) };
    });
    return transaction(db, () => {
      const { head } = lookup(branchId);
      requireValue(head === expectedSeq, '集合已更新，请同步后再操作', 'COLLECTION_CONFLICT');
      const previous = lineage(branchId, head)[0];
      if (previous) requireValue(turn >= commitTurn.get(previous.branch, previous.at).turn, '回到旧楼请先分叉');
      const seq = head + 1;
      addCommit.run(branchId, seq, turn);
      rows.forEach(({ collection, id, body }, i) => addEdit.run(branchId, collection, id, seq, i, body));
      advance.run(seq, branchId);
      return { branchId, turn, seq };
    });
  }
  function query({ branchId, collection, at, cursor, limit = 30 }) {
    key(collection);
    requireValue(Number.isSafeInteger(limit) && limit > 0 && limit <= 200, '分页条数应在 1–200 之间');
    at ??= cursor?.at ?? lookup(branchId).head;
    const ranges = lineage(branchId, at);
    if (cursor) requireValue(cursor.branchId === branchId && cursor.collection === collection && cursor.at === at &&
      Number.isSafeInteger(cursor.seq) && cursor.seq > 0 && cursor.seq <= at && Number.isSafeInteger(cursor.ordinal) &&
      cursor.ordinal >= 0, '分页游标不属于当前集合或分支');
    let before = cursor?.seq ?? at + 1, ordinal = cursor?.ordinal ?? 0;
    const items = [];
    let last = null;
    const chunkSize = Math.max(16, limit + 1);
    for (const range of ranges) {
      for (;;) {
        const rows = page.all(range.branch, collection, Math.min(range.at, before), before, ordinal, chunkSize);
        for (const row of rows) {
          before = row.seq;
          ordinal = row.ordinal;
          if (row.body === null || latestAt(ranges, collection, row.item).seq !== row.seq) continue;
          if (items.length === limit) return { at, items, next: last };
          items.push({ id: row.item, seq: row.seq, value: JSON.parse(row.body) });
          last = { branchId, collection, at, seq: row.seq, ordinal };
        }
        if (rows.length < chunkSize) break;
      }
    }
    return { at, items, next: null };
  }
  // Separate pre-upgrade branches and independently reborn siblings need
  // independent roots in the same cycle file, never a copy of the active head.
  function ensureRoot(id) {
    db.prepare('INSERT OR IGNORE INTO branches VALUES(?,NULL,0,0)').run(key(id));
  }
  return Object.freeze({ head: id => lookup(id).head, has: id => !!branch.get(key(id)), ensureRoot,
    fork, prepareFork, recoverFork, commit, get, query, close: () => db.close() });
}

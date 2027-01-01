import { randomUUID } from 'node:crypto';
import { lstatSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { openSqlite } from '../../storage-port/sqlite-file.mjs';
import { createTeamStore, readTeamSaveSummary } from '../../cooperative-rp-runtime/team-engine/store.mjs';
import { checkSource } from '../../cooperative-rp-runtime/lwn/experience.mjs';
import { requireLwn } from '../../cooperative-rp-runtime/lwn/work.mjs';

const scopeError = 'PLAY_SCOPE_INVALID';
// Forked turns keep their original trace. Never treat that trace as a child submission.
export const submissionKey = (branchId, requestId) => JSON.stringify([branchId, requestId]);

export function sessionStore(storageRoot, workspaceId) {
  requireLwn(typeof storageRoot === 'string' && isAbsolute(storageRoot)
    && lstatSync(storageRoot, { throwIfNoEntry: false })?.isDirectory(), scopeError);
  const db = openSqlite(join(storageRoot, 'sessions.sqlite'));
  try {
    db.exec(
      'CREATE TABLE IF NOT EXISTS sessions (sessionId TEXT PRIMARY KEY, workspaceId TEXT NOT NULL,' +
      ' workId TEXT NOT NULL, sourceRevision TEXT NOT NULL);' +
      'CREATE INDEX IF NOT EXISTS by_work ON sessions(workspaceId,workId);' +
      'CREATE TABLE IF NOT EXISTS requests (sessionId TEXT NOT NULL, branchId TEXT NOT NULL,' +
      ' requestId TEXT NOT NULL, input TEXT NOT NULL, state TEXT NOT NULL,' +
      ' PRIMARY KEY(sessionId,branchId,requestId)) WITHOUT ROWID;' +
      "CREATE UNIQUE INDEX IF NOT EXISTS one_pending ON requests(sessionId,branchId) WHERE state='pending';" +
      'CREATE TABLE IF NOT EXISTS latest_request (sessionId TEXT NOT NULL, branchId TEXT NOT NULL,' +
      ' requestId TEXT NOT NULL, revision INTEGER NOT NULL, turnNumber INTEGER NOT NULL,' +
      ' PRIMARY KEY(sessionId,branchId)) WITHOUT ROWID;');
  } catch (error) {
    db.close();
    throw error;
  }

  function saved(row, editions) {
    requireLwn(row && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(row.sessionId), scopeError);
    // Only the directory and the story together can select a retained edition.
    const item = editions.get(row.sourceRevision);
    requireLwn(item, 'LWN_REVISION');
    const filename = join(storageRoot, row.sessionId + '.sqlite');
    requireLwn(lstatSync(filename, { throwIfNoEntry: false })?.isFile(), scopeError);
    let summary;
    try { summary = readTeamSaveSummary(filename); }
    catch { requireLwn(false, 'LWN_SAVE_UNAVAILABLE'); }
    requireLwn(summary.workId === item.work.revision, 'LWN_REVISION');
    return { filename, summary, item };
  }

  function create(item) {
    const { workId, work } = item;
    const sessionId = randomUUID();
    const filename = join(storageRoot, sessionId + '.sqlite');
    requireLwn(!lstatSync(filename, { throwIfNoEntry: false }), scopeError);
    const store = createTeamStore({ filename, work });
    try {
      db.prepare('INSERT INTO sessions VALUES(?,?,?,?)').run(sessionId, workspaceId, workId, work.revision);
      return { item, sessionId, store };
    } catch (error) {
      store.close();
      throw error;
    }
  }

  function resume({ current, editions }, sessionId) {
    const row = db.prepare('SELECT * FROM sessions WHERE workspaceId=? AND workId=? AND sessionId=?')
      .get(workspaceId, current.workId, sessionId);
    const { filename, item } = saved(row, editions);
    return { item, sessionId, store: createTeamStore({ filename, work: item.work }) };
  }

  function list({ current, editions }) {
    const rows = db.prepare('SELECT * FROM sessions WHERE workspaceId=? AND workId=?').all(workspaceId, current.workId);
    return rows.map(row => {
      try {
        const { item, summary } = saved(row, editions);
        const { branchId, revision, updatedAt, turnCount } = summary;
        return { sessionId: row.sessionId, title: item.title, branchId, revision, updatedAt, turnCount,
          ...(editions.size > 1 && { workEdition: item === current ? 'current' : 'retained' }) };
      } catch (error) {
        const code = [scopeError, 'LWN_REVISION'].includes(error.code) ? error.code : 'LWN_SAVE_UNAVAILABLE';
        return { sessionId: row.sessionId, title: current.title, unavailable: true, code };
      }
    }).sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''));
  }

  function begin({ sessionId, store }, branchId, requestId, text) {
    // Admission, not the order of replies or UUIDs, supersedes the previous draft.
    db.exec('BEGIN IMMEDIATE');
    try {
      const { revision, turnCount } = store.readStoryHead(branchId);
      db.prepare("INSERT INTO requests VALUES(?,?,?,?,'pending')").run(sessionId, branchId, requestId, text);
      db.prepare('INSERT OR REPLACE INTO latest_request VALUES(?,?,?,?,?)')
        .run(sessionId, branchId, requestId, revision, turnCount);
      db.exec('COMMIT');
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK');
      throw error;
    }
  }

  const eligibleFailure = ' FROM latest_request l JOIN sessions s USING(sessionId)' +
    ' JOIN requests r USING(sessionId,branchId,requestId)' +
    ' WHERE l.sessionId=? AND l.branchId=? AND l.revision=? AND l.turnNumber=?' +
    " AND s.workspaceId=? AND s.workId=? AND s.sourceRevision=? AND r.state='failed'" +
    " AND NOT EXISTS (SELECT 1 FROM requests p WHERE p.sessionId=l.sessionId AND p.branchId=l.branchId AND p.state='pending')";

  function draftScope(session, head) {
    return [session.sessionId, head.branchId, head.revision, head.turnCount, workspaceId, session.workId, session.work.revision];
  }

  function failedDraft(session, head, requestId) {
    const { branchId, turnCount } = head;
    if (head.workId !== session.work.revision) return;
    const latest = db.prepare('SELECT l.requestId,r.input,r.state' + eligibleFailure).get(...draftScope(session, head));
    if (!latest || (requestId !== undefined && requestId !== latest.requestId)) return;
    if (inspectRecord(session, branchId, latest.requestId, latest.input, latest) !== 'failed') return;
    return { requestId: latest.requestId, text: latest.input, turnNumber: turnCount };
  }

  function fork(session, head, turnNumber) {
    const { store } = session;
    const { branchId, revision, turnCount } = head;
    const draft = failedDraft(session, head);
    const { sourceRevision } = store.branchFromTurn({ fromBranchId: branchId, turnNumber,
      newBranchId: randomUUID(), activate: true });
    if (!draft || sourceRevision !== revision + 1) return;

    // The fork alone invalidates the parent's revision without changing its story.
    // Renew only the exact pointer we could have shown before that operation.
    try {
      const parent = store.readStoryHead(branchId);
      if (parent?.revision !== sourceRevision || parent.turnCount !== turnCount
        || store.findSubmission(branchId, submissionKey(branchId, draft.requestId))) return;
      db.prepare('UPDATE latest_request SET revision=? WHERE (sessionId,branchId) IN (' +
        'SELECT l.sessionId,l.branchId' + eligibleFailure + ' AND l.requestId=? AND r.input=?)')
        .run(sourceRevision, ...draftScope(session, head), draft.requestId, draft.text);
    } catch (error) {
      // The child is already committed. A stale directory pointer is ineligible.
      if (error.code !== 'ERR_SQLITE_ERROR') throw error;
    }
  }

  function pending(row, branchId, completedId) {
    const request = db.prepare("SELECT requestId,input AS text FROM requests WHERE sessionId=? AND branchId=? AND state='pending'")
      .get(row.sessionId, branchId);
    if (request && request.requestId !== completedId && inspect(row, branchId, request.requestId, request.text) === 'pending') return request;
  }

  function lookup({ sessionId }, branchId, requestId, text) {
    const row = db.prepare('SELECT input,state FROM requests WHERE sessionId=? AND branchId=? AND requestId=?')
      .get(sessionId, branchId, requestId);
    requireLwn(!row || text === undefined || row.input === text, 'LWN_REQUEST_CONFLICT');
    return row ?? null;
  }

  function inspect(session, branchId, requestId, text, ended = false) {
    const row = lookup(session, branchId, requestId, text);
    const result = inspectRecord(session, branchId, requestId, text, row, ended);
    requireLwn(result !== 'conflict', 'LWN_REQUEST_CONFLICT');
    return result;
  }

  // A crash can happen between the story commit and the directory update. The
  // actual branch-scoped turn wins; absence alone cannot settle a pending run.
  function inspectRecord(session, branchId, requestId, text, row, ended = false) {
    const { sessionId, store, work } = session;
    const key = [sessionId, branchId, requestId];
    const found = store.findSubmission(branchId, submissionKey(branchId, requestId));
    if (found) {
      const turn = store.readTurnByNumber({ branchId, turnNumber: found.turnNumber });
      checkSource(turn, work);
      if (turn.trace.lwn.branchId !== branchId || (text !== undefined && turn.inputText !== text)
        || (row && row.input !== turn.inputText)) return 'conflict';
      if (row?.state === 'pending') {
        try {
          db.prepare("UPDATE requests SET state='completed' WHERE sessionId=? AND branchId=? AND requestId=? AND state='pending'").run(...key);
        } catch (error) {
          // A busy directory can be reconciled on the next read of this committed turn.
          if (error.code !== 'ERR_SQLITE_ERROR' || error.errcode !== 5) throw error;
        }
      }
      return 'completed';
    }
    if (ended && row?.state === 'pending') {
      db.prepare("UPDATE requests SET state='failed' WHERE sessionId=? AND branchId=? AND requestId=?").run(...key);
      return 'failed';
    }
    if (row?.state === 'completed') return 'unknown';
    return row?.state;
  }

  return { create, resume, list, begin, fork, lookup, pending, failedDraft, inspect, inspectRecord, close: () => db.close() };
}

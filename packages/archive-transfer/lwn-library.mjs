import { isStoryId, storyOwnership } from '../storage-port/story-owner.mjs';
import { requireThat, withDb } from './bundle.mjs';

const check = condition => requireThat(condition, 'LWN');
const text = value => typeof value === 'string' && value.trim().length > 0;

function branchTree(db) {
  const branches = new Map();
  for (const row of db.prepare(`SELECT branch_id AS id, parent_branch_id AS parent, fork_turn AS cut,
    json_extract(state_json,'$.turn') AS size, json_extract(state_json,'$.workId') AS revision FROM branches`).iterate()) {
    check(text(row.id) && !branches.has(row.id) && Number.isSafeInteger(row.size) && row.size >= 0);
    branches.set(row.id, row);
  }
  const active = db.prepare("SELECT value FROM meta WHERE key='activeBranchId'").get()?.value;
  check(branches.has(active) && branches.get('main')?.parent === null && branches.get('main').cut === null);
  const linked = new Set(['main']);
  for (const branch of branches.values()) {
    const seen = new Set();
    let current = branch;
    while (!linked.has(current.id)) {
      check(!seen.has(current.id));
      seen.add(current.id);
      const parent = branches.get(current.parent);
      check(parent && Number.isSafeInteger(current.cut) && current.cut >= 0 &&
        current.cut <= current.size && current.cut <= parent.size);
      current = parent;
    }
    for (const id of seen) linked.add(id);
  }
  return branches;
}

function verifyStory(db, scope, requests) {
  const ownership = storyOwnership(db, scope);
  requireThat(ownership !== 'legacy', 'LWN_UNBOUND');
  check(ownership === 'matched');
  const branches = branchTree(db);
  const submitted = new Map();
  for (const row of requests) {
    check(branches.has(row.branchId) && text(row.requestId) && text(row.input) &&
      ['completed', 'pending', 'failed'].includes(row.state));
    const key = JSON.stringify([row.branchId, row.requestId]);
    check(!submitted.has(key));
    submitted.set(key, row);
  }
  // A copied prefix keeps the original trace, not a receipt on the child.
  // Stream one branch at a time and compare the prefix directly in SQLite.
  const rows = db.prepare(`SELECT t.turn_number AS n, t.input_text AS input,
      json_extract(t.trace_json,'$.submitRequestId') AS request,
      json_extract(t.trace_json,'$.lwn.branchId') AS authorBranch,
      json_extract(t.trace_json,'$.lwn.revision') AS source,
      json_extract(t.trace_json,'$.lwn.story') = t.narrative_text AS sameText,
      CASE WHEN p.turn_id IS NOT NULL THEN t.input_text=p.input_text AND t.narrative_text=p.narrative_text
        AND json_extract(t.trace_json,'$.submitRequestId')=json_extract(p.trace_json,'$.submitRequestId')
        AND json_extract(t.trace_json,'$.lwn')=json_extract(p.trace_json,'$.lwn') END AS copied
    FROM turns t LEFT JOIN turns p ON p.branch_id=? AND p.turn_number=t.turn_number AND t.turn_number<=?
    WHERE t.branch_id=? ORDER BY t.turn_number`);
  for (const branch of branches.values()) {
    check(branch.revision === scope.sourceRevision);
    let n = 0;
    for (const row of rows.iterate(branch.parent, branch.cut ?? 0, branch.id)) {
      check(row.n === ++n && row.source === scope.sourceRevision && row.sameText);
      if (n <= (branch.cut ?? 0)) { check(row.copied); continue; }
      const entry = submitted.get(row.request);
      check(entry && entry.state !== 'failed' && entry.branchId === branch.id && row.authorBranch === branch.id && entry.input === row.input);
      submitted.delete(row.request);
    }
    check(n === branch.size);
  }
  check(!db.prepare('SELECT 1 FROM turns t LEFT JOIN branches b USING(branch_id) WHERE b.branch_id IS NULL LIMIT 1').get());
  // A process may die after the story transaction and before directory sync.
  // Keep a pending row verbatim, with or without the turn. Never invent success.
  for (const entry of submitted.values()) check(entry.state !== 'completed');
}

function verifyDirectory(parts, namespace, claim) {
  const prefix = 'native/' + namespace + '/';
  const names = new Set([...parts.keys()].filter(path => path.startsWith(prefix)));
  if (!names.size) return;
  const index = prefix + 'sessions.sqlite';
  check(names.delete(index));
  withDb(parts.get(index), db => {
    check(!db.prepare(`SELECT 1 FROM requests r LEFT JOIN sessions s USING(sessionId)
      WHERE s.sessionId IS NULL LIMIT 1`).get());
    if (db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='latest_request'").get())
      check(!db.prepare(`SELECT 1 FROM latest_request l LEFT JOIN requests r USING(sessionId,branchId,requestId)
        WHERE r.requestId IS NULL LIMIT 1`).get());
    const requests = db.prepare('SELECT branchId,requestId,input,state FROM requests WHERE sessionId=?');
    for (const row of db.prepare('SELECT sessionId,workspaceId,workId,sourceRevision FROM sessions').iterate()) {
      claim(row.workspaceId);
      check(isStoryId(row.sessionId) && text(row.workId) && text(row.sourceRevision));
      const name = prefix + row.sessionId + '.sqlite';
      check(names.delete(name));
      withDb(parts.get(name), story => verifyStory(story, { ...row, namespace }, requests.iterate(row.sessionId)));
    }
  });
  check(!names.size);
}

export function checkStoryLibraries(parts, claim) {
  for (const namespace of ['lwn-preview', 'lwn']) {
    try { verifyDirectory(parts, namespace, claim); }
    catch (error) {
      if (error.code === 'ERR_SQLITE_ERROR' || error instanceof SyntaxError) check(false);
      throw error;
    }
  }
}

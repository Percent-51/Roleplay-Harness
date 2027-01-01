import { existsSync, readdirSync, mkdtempSync } from 'node:fs';
import { basename, join, toNamespacedPath } from 'node:path';
import { isDeepStrictEqual as equal } from 'node:util';
import { createSessionStore } from '../agent-tavern-runtime/store.mjs';
import { identifier } from '../agent-tavern-runtime/protocol.mjs';
import { normalizePack } from '../agent-tavern-runtime/pack.mjs';
import { readSqliteSession, sessionIdFromName, writeSqliteSession } from '../agent-tavern-runtime/session-files.mjs';
import { stableStringify } from '../prompt-cache/prefix.mjs';
import { localAgentFolder } from './native-library.mjs';
import { digest, inspect, json, pathAt, requireThat, withDb } from './bundle.mjs';

const parentId = row => row.parent?.sessionId;
const scopeOf = row => ({ workspaceId: row.workspaceId, runtimeId: 'agent-tavern', workId: row.packId,
  sessionId: row.sessionId, branchId: row.branchId });

// A branch is a session file, not a table in the parent's database. Follow
// parent edges in both directions, starting at the session the user selected.
function family(headers, id) {
  const byId = new Map(headers.map(row => [row.sessionId, row])), children = new Map();
  requireThat(headers.length === byId.size && byId.has(id), 'TREE');
  for (const row of headers) {
    const parent = parentId(row);
    if (parent == null) continue;
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent).push(row);
  }
  let root = byId.get(id);
  const seen = new Set();
  while (root.parent) {
    requireThat(!seen.has(root.sessionId), 'TREE'); seen.add(root.sessionId);
    root = byId.get(parentId(root)); requireThat(root, 'TREE');
  }
  const tree = [root];
  for (const head of tree) {
    for (const child of children.get(head.sessionId) ?? []) {
      requireThat(child.parent.branchId === head.branchId, 'TREE');
      tree.push(child);
    }
  }
  requireThat(new Set(tree.map(r => r.branchId)).size === tree.length, 'TREE');
  return tree;
}

function checkReceipts(row, tree) {
  requireThat(!row.pendingSubmission && !row.turns.some(turn => !turn.settled || turn.pendingArchive), 'PENDING');
  const scope = scopeOf(row);
  for (const receipt of Object.values(row.hostRequests ?? {})) {
    const { binding, result } = receipt;
    requireThat(receipt.state === 'terminal' || receipt.state === 'accepted' && receipt.reviewed === true, 'PENDING');
    requireThat(binding?.workId === row.packId && binding.sessionId === row.sessionId &&
      (binding.workspaceId === undefined || binding.workspaceId === row.workspaceId) &&
      (binding.branchId === undefined || binding.branchId === row.branchId) && (!binding.scope || equal(binding.scope, scope)), 'WORK');
    if (binding.method === 'fork' && receipt.outcome === 'completed') {
      const child = tree.get(result?.sessionId);
      requireThat(child && parentId(child) === row.sessionId && result.branchId === child.branchId &&
        result.sourceSessionId === row.sessionId && result.workId === row.packId && result.runtimeId === scope.runtimeId, 'TREE');
    } else requireThat(result == null, 'SCHEMA');
  }
}
function rebind(row, targets) {
  const target = targets.get(row.sessionId), next = structuredClone(row);
  const ids = ({ workspaceId, sessionId, branchId }) => ({ workspaceId, sessionId, branchId });
  Object.assign(next, ids(target));
  if (row.parent) {
    const parent = targets.get(parentId(row));
    Object.assign(next.parent, { sessionId: parent.sessionId, branchId: parent.branchId });
    if (next.parentSessionId !== undefined) next.parentSessionId = parent.sessionId;
  }
  for (const { binding, result } of Object.values(next.hostRequests ?? {})) {
    binding.sessionId = target.sessionId;
    if (binding.workspaceId !== undefined) binding.workspaceId = target.workspaceId;
    if (binding.branchId !== undefined) binding.branchId = target.branchId;
    if (binding.scope) binding.scope = target;
    if (result) {
      const child = targets.get(result.sessionId);
      Object.assign(result, { sourceSessionId: target.sessionId, sessionId: child.sessionId, branchId: child.branchId });
    }
  }
  return next;
}

function checkNative(file) {
  withDb(file, db => {
    const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name").all();
    requireThat(tables.map(r => r.name).join() === 'head,receipts,turns', 'SCHEMA');
    for (const [table, columns] of [['head', 'id,body,floors,requests'], ['turns', 'position,body'], ['receipts', 'request,body']]) {
      requireThat(db.prepare(`PRAGMA table_xinfo(${table})`).all().map(c => c.name).join() === columns, 'SCHEMA');
    }
  });
}

export function atAdapter(root, dir, o) {
  const id = identifier(o.workId);
  identifier(o.workspaceId); identifier(o.sessionId);
  const library = `native/agent-tavern-cards/${id}`, registration = pathAt(root, `${library}/work.json`);
  const record = existsSync(registration) ? json(registration) : null;
  let folder = `native/agent-tavern/${id}`;
  if (record) {
    requireThat(record.format === 'agent-tavern-card-library/v1' && record.workId === id && record.runtimeId === o.runtimeId, 'WORK');
    if (record.saveDirectory == null) folder = `${library}/saves`;
    else folder = localAgentFolder(root, record.saveDirectory, id);
  }
  const versions = [record?.card?.pack ?? o.pack, ...(record?.history ?? [])];
  const packs = new Map();
  function version(key) {
    if (!packs.has(key)) {
      const raw = versions.find(p => p?.version === key);
      requireThat(raw && raw.id === id, 'WORK');
      const pack = normalizePack(raw);
      packs.set(key, { pack, fingerprint: digest(JSON.stringify(pack)), content: digest(stableStringify(pack)) });
    }
    return packs.get(key);
  }
  const name = sid => `${folder}/${identifier(sid)}.at.sqlite`;
  const oldName = sid => `${folder}/${identifier(sid)}.json`;
  const files = new Map(), headers = [], base = pathAt(root, folder);
  if (existsSync(base)) for (const entry of readdirSync(base)) {
    const sid = sessionIdFromName(entry);
    if (!sid) continue;
    identifier(sid);
    const path = pathAt(root, `${folder}/${entry}`);
    requireThat(!files.has(sid), 'CONFLICT');
    const sqlite = entry.endsWith('.at.sqlite');
    if (sqlite) {
      for (const suffix of ['-wal', '-shm', '-journal']) pathAt(root, `${folder}/${entry}${suffix}`);
      requireThat(!existsSync(path + '-journal'), 'PENDING');
    }
    const header = sqlite ? withDb(path, db => JSON.parse(db.prepare('SELECT body FROM head WHERE id=1').get().body)) : json(path);
    requireThat(header.sessionId === sid, 'WORK');
    headers.push(header); files.set(sid, path);
  }
  function validate(rows, workspaceId) {
    const tree = family(rows, o.sessionId);
    requireThat(tree.length === rows.length, 'TREE');
    const byId = new Map(rows.map(row => [row.sessionId, row]));
    const staging = mkdtempSync(toNamespacedPath(join(dir, 'validate-')));
    for (const row of rows) {
      requireThat(row.workspaceId === workspaceId && row.packId === id, 'WORK');
      identifier(row.sessionId); identifier(row.branchId);
      // branchFromTurn clones an older branchFromMessage parentSessionId.
      // The explicit parent pair is authoritative; accept only actual ancestors.
      if (row.parentSessionId !== undefined) {
        let ancestor = parentId(row);
        while (ancestor && ancestor !== row.parentSessionId) ancestor = parentId(byId.get(ancestor));
        requireThat(ancestor && ancestor === row.parentSessionId, 'TREE');
      }
      checkReceipts(row, byId);
      // Validate through the current native reader, including checkpoints,
      // state schema and history. Never run a writer on the source directory.
      writeSqliteSession(join(staging, basename(name(row.sessionId))), row);
      createSessionStore({ directory: staging, sqlite: true, pack: version(row.packVersion).pack }).read(row.sessionId);
    }
  }
  return {
    folder, name, oldName, strategy: 'session-tree', headers, validate, rebind,
    // ZIP normalizes object key order. Keep the original branch fingerprint for
    // old readers, and bind each source version to its order-independent content.
    packIdentities(branches) {
      const listed = new Map();
      for (const { packVersion, fingerprint } of branches) {
        requireThat(typeof fingerprint === 'string' && /^[0-9a-f]{64}$/.test(fingerprint), 'WORK');
        if (listed.has(packVersion)) requireThat(listed.get(packVersion).source === fingerprint, 'WORK');
        else listed.set(packVersion, { packVersion, source: fingerprint, content: version(packVersion).content });
      }
      return [...listed.values()];
    },
    part: index => `at-${index}.sqlite`, write: writeSqliteSession,
    load() {
      if (!files.has(o.sessionId)) return [];
      const rows = family(headers, o.sessionId).map(({ sessionId }) => {
        const path = files.get(sessionId);
        if (path.endsWith('.json')) return json(path);
        // Inspect the original database before a native read can discard unrecognized fields.
        inspect(path, 'save.sqlite');
        checkNative(path); return readSqliteSession(path);
      });
      validate(rows, o.workspaceId); return rows;
    },
    decode(file) { checkNative(file); return readSqliteSession(file); },
    describe: row => ({ ...scopeOf(row), revision: row.revision, parent: parentId(row) ?? null,
      packVersion: row.packVersion, fingerprint: version(row.packVersion).fingerprint }),
  };
}

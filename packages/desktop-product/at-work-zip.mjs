import { readdir, stat } from 'node:fs/promises';
import { existsSync, mkdtempDisposableSync } from 'node:fs';
import { join, relative, sep, toNamespacedPath } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { commitNewAtSessions } from '../archive-transfer/transaction.mjs';
import { readSessionHeader, sessionFile, sessionIdFromName } from '../agent-tavern-runtime/session-files.mjs';
import { createSessionStore } from '../agent-tavern-runtime/store.mjs';
import { normalizePack } from '../agent-tavern-runtime/pack.mjs';
import { createPortableGameSession, snapshotUnifiedMemory } from '../compatibility/charx-and-portable-backup.mjs';
import { memoryV2ScopeKey } from '../memory-service/v2/scope.mjs';
import { openSqlite } from '../storage-port/sqlite-file.mjs';
import { hostError } from './batch1-02-host-support.mjs';
import { checkedPath } from './rph-0.2-real-host-files.mjs';

const unreadable = () => hostError('BACKUP_WORK_UNREADABLE', '存档与作品版本无法对应。原档未改，请先核对作品及存档再导出。');

async function savedIds(directory) {
  const files = await readdir(await checkedPath(directory), { withFileTypes: true });
  const ids = new Set();
  for (const file of files) {
    const id = sessionIdFromName(file.name);
    if (id === undefined) continue;
    if (!id || !file.isFile() || ids.has(id)) throw unreadable();
    ids.add(id);
  }
  return ids;
}

// Called under the work's session batch. The catalog and store are the same
// ones used to resume play; the paged views are not an inventory of saves.
export async function snapshotAtWork({ workId, workspaceId, library, host, skipUnplayedDemo }) {
  const work = library.readWork(workId);
  const ids = await savedIds(work.directory);
  if (!ids.size && skipUnplayedDemo && !work.history.length && work.revision === '0') return;
  const memoryFile = await checkedPath(join(work.directory, 'memory-v2.sqlite'));
  const versions = new Map([[work.pack.version, work.pack]]);
  for (const pack of work.history) {
    if (pack?.id !== workId || versions.has(pack.version)) throw unreadable();
    versions.set(pack.version, pack);
  }
  const retained = new Map(), sessions = [], branches = [], sessionTimes = [], scopes = new Set();
  for (const sessionId of ids) {
    let nativeSave;
    try {
      const store = host.agentStoreFor({ workId, sessionId });
      if (store.directory !== work.directory) throw unreadable();
      nativeSave = store.read(sessionId);
    } catch (error) {
      if (error instanceof SyntaxError || ['SAVE_INVALID', 'PLAY_WORK_VERSION_MISSING', 'ENOENT'].includes(error.code))
        throw unreadable();
      throw error;
    }
    const pack = versions.get(nativeSave.packVersion);
    if (!pack || nativeSave.sessionId !== sessionId || nativeSave.workspaceId !== workspaceId) throw unreadable();
    if (pack !== work.pack) retained.set(pack.version, pack);
    const scope = { workspaceId, runtimeId: 'agent-tavern', workId, sessionId, branchId: nativeSave.branchId };
    sessions.push(createPortableGameSession({ scope, nativeSave, pack }));
    const file = sessionFile(work.directory, sessionId);
    sessionTimes.push({ id: sessionId, updatedAt: (await stat(file)).mtime.toISOString() });
    branches.push({ scope, parent: nativeSave.parent ?? null });
    scopes.add(memoryV2ScopeKey(scope));
  }
  let memorySnapshot;
  if (sessions.length) {
    // One memory database is shared by all versions. Read it once, but keep
    // only live, selected scopes, never orphan rows from a retired session.
    const db = openSqlite(memoryFile, { readOnly: true });
    try {
      const { snapshot } = snapshotUnifiedMemory(db);
      for (const [key, rows] of Object.entries(snapshot.tables)) snapshot.tables[key] = rows.filter(row => scopes.has(row.scope));
      memorySnapshot = snapshot;
    } finally { db.close(); }
  }
  return { id: workId, card: work.pack, sessions, branches, memorySnapshot, assets: [], preferences: { runtimeId: 'agent-tavern' },
    ...(sessionTimes.length && { sessionTimes }),
    ...(retained.size && { atDefinitions: { format: 'at-definitions/v1', workId, versions: [...retained.values()] } }) };
}

export function atHistoryConflict(versions, local) {
  for (const pack of versions) {
    const existing = local.history.find(row => row.version === pack.version);
    if (existing && !isDeepStrictEqual(existing, pack))
      return '同版本的作品旧稿不同，不能覆盖原作。';
  }
}

// Opening the first work during onboarding may already have created a save.
// Keep that file and the live directory; never merge two memory databases,
// an in-flight branch, a registered history, or two revisions of a work.
export function canAddAtSessions({ dataRoot, work, current, host, local }) {
  const directory = current.directory;
  if (current.history.length || current.revision !== '0' || work.atDefinitions ||
      ![join(dataRoot, 'native', 'agent-tavern', work.id), join(dataRoot, 'native', 'agent-tavern-cards', work.id, 'saves')].includes(directory) ||
      Object.values(work.memorySnapshot?.tables ?? {}).some(rows => rows.length)) return false;
  const localIds = new Set(), localBranches = new Set();
  for (const { sessionId } of local) {
    const store = host.agentStoreFor({ workId: work.id, sessionId });
    const save = store.read(sessionId);
    if (store.directory !== directory || save.sessionId !== sessionId || save.workspaceId !== work.sessions[0].scope.workspaceId ||
        save.packId !== work.id || save.packVersion !== current.pack.version || save.revision !== 0 || save.turns.length ||
        save.parent || save.parentSessionId || save.forkOrigin ||
        save.pendingInput || save.pendingSubmission || save.hostRequests || save.closeReceipt || save.guideRevision) return false;
    localIds.add(sessionId.toLowerCase());
    localBranches.add(save.branchId.toLowerCase());
  }
  const linksLocal = (sessionId, branchId) => localIds.has(sessionId?.toLowerCase()) || localBranches.has(branchId?.toLowerCase());
  const ids = new Set(localIds), branches = new Set(localBranches);
  for (const { scope, nativeSave } of work.sessions) {
    if (ids.has(scope.sessionId.toLowerCase()) || branches.has(scope.branchId.toLowerCase()) ||
        nativeSave.packVersion !== current.pack.version || nativeSave.pendingSubmission ||
        linksLocal(nativeSave.parent?.sessionId, nativeSave.parent?.branchId) ||
        linksLocal(nativeSave.forkOrigin?.sourceSessionId)) return false;
    for (const record of Object.values(nativeSave.hostRequests ?? {})) {
      if (record.state === 'accepted' && !record.reviewed ||
          record.binding.method === 'fork' && linksLocal(record.result?.sessionId, record.result?.branchId)) return false;
    }
    ids.add(scope.sessionId.toLowerCase());
    branches.add(scope.branchId.toLowerCase());
  }
  const file = join(directory, 'memory-v2.sqlite');
  if (!existsSync(file)) return false;
  const db = openSqlite(file, { readOnly: true });
  try {
    const { snapshot } = snapshotUnifiedMemory(db);
    return Object.values(snapshot.tables).every(rows => !rows.length);
  } finally { db.close(); }
}

export function addAtSessions({ dataRoot, work, current }) {
  using dir = mkdtempDisposableSync(toNamespacedPath(join(dataRoot, '.work-zip-')));
  const store = createSessionStore({ directory: dir.path, pack: current.pack, sqlite: false });
  const prefix = relative(dataRoot, current.directory).split(sep).join('/') + '/';
  const updates = new Map(), modified = new Map();
  for (const [i, session] of work.sessions.entries()) {
    const id = session.scope.sessionId;
    store.restoreSavedSession(session);
    const name = prefix + id + '.json';
    updates.set(name, sessionFile(dir.path, id));
    if (work.sessionTimes) modified.set(name, new Date(work.sessionTimes[i].updatedAt));
  }
  commitNewAtSessions(dataRoot, dir.path, updates, modified);
  return { workId: work.id, sessions: work.sessions };
}

// A crash may leave the registry as the only owner of the old versions. Check
// the entire handoff before startup can create a catalog row or an empty DB.
export async function canResumeAtRestore(row, local) {
  if (!Array.isArray(row.pendingVersions)) return false;
  const versions = new Map();
  for (const pack of [row.work, ...row.pendingVersions]) {
    if (pack?.id !== row.workId || versions.has(pack.version)) return false;
    // The journal is a disk boundary. Do not admit invalid or partly written
    // packs even when the interrupted restore had no sessions yet.
    try { versions.set(pack.version, normalizePack(pack)); }
    catch { return false; }
  }
  try {
    if (local && (!isDeepStrictEqual(local.pack, row.work) || atHistoryConflict(row.pendingVersions, local) ||
        local.directory !== row.directory && (await savedIds(local.directory)).size)) return false;
    if (!(await stat(row.knowledgePath)).isFile()) return false;
    const ids = await savedIds(row.directory), used = new Set([row.work.version]);
    for (const { scope } of row.sessions) {
      if (!ids.delete(scope.sessionId)) return false;
      const file = sessionFile(row.directory, scope.sessionId);
      const packVersion = readSessionHeader(file)?.packVersion;
      const pack = versions.get(packVersion);
      if (!pack) return false;
      const save = createSessionStore({ directory: row.directory, pack }).readHead(scope.sessionId);
      if (save.workspaceId !== scope.workspaceId || save.branchId !== scope.branchId || save.sessionId !== scope.sessionId) return false;
      used.add(packVersion);
    }
    return used.size === versions.size && (!ids.size || local?.directory === row.directory);
  } catch (error) {
    if (error instanceof SyntaxError || ['ENOENT', 'ENOTDIR', 'INPUT_INVALID', 'SAVE_INVALID', 'BACKUP_WORK_UNREADABLE',
      'ERR_SQLITE_ERROR', 'SESSION_EXISTS'].includes(error.code)) return false;
    throw error;
  }
}

// The native restore index is committed before a work.json can point at it.
// If the process stops between the two writes, cold start finishes this record
// alone. Existing live saves and a different local revision are never replaced.
export async function finishAtRestore(row, { registry, library, host }) {
  if (!Array.isArray(row.pendingVersions)) throw unreadable();
  const workId = row.workId;
  const current = host.hasWork(workId) ? library.readWork(workId) : undefined;
  if (current) {
    if (!isDeepStrictEqual(current.pack, row.work)) throw hostError('BACKUP_CONFLICT', '作品已变更，不能覆盖原作。');
    const conflict = atHistoryConflict(row.pendingVersions, current);
    if (conflict) throw hostError('BACKUP_CONFLICT', conflict);
  }
  if (current?.directory !== row.directory) await host.adoptRestoredWork(row);
  for (const pack of row.pendingVersions) library.retainSessionPack({ workId, pack });
  for (const { scope } of row.sessions) {
    const store = host.agentStoreFor(scope);
    const save = store.readHead(scope.sessionId);
    if (store.directory !== row.directory || save.workspaceId !== scope.workspaceId ||
        save.sessionId !== scope.sessionId || save.branchId !== scope.branchId) throw unreadable();
  }
  await registry.finishAgentRegistration(row);
}

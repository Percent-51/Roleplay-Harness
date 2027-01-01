import * as fs from 'node:fs';
import { join, dirname, resolve, toNamespacedPath } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { fileHash, inventory, json, managed, pathAt, requireThat, sidecar, sqlite, stageVersions, withDb, write } from './bundle.mjs';
import { claimDataRoot } from './host-admission.mjs';
import { assertAgentUndo, captureAgentUndo } from './agent-undo.mjs';
import { isSaveFile, saveTime, unoccupied } from './native-library.mjs';
import { assertStUndo, bindingFiles, captureStUndo, copiedStBindings, localBindings, rebindStLibrary, stRollbackGuard } from './st-library.mjs';

const pending = '.archive-transfer-pending';
const snapshots = '.archive-rescue';
const hash = path => fs.existsSync(path) ? fileHash(path) : null;
// Opening a save changes SQLite's WAL header. Compare schema and live records, including uncheckpointed edits.
function databaseStamp(file) {
  return withDb(file, db => {
    const hash = createHash('sha256');
    const feed = row => hash.update(JSON.stringify(row, (_, value) => typeof value === 'bigint' ? { integer: String(value) } : value) + '\n');
    feed(db.prepare('PRAGMA user_version').get());
    for (const item of db.prepare('SELECT type,name,sql FROM sqlite_schema ORDER BY type,name').iterate()) {
      feed(item);
      if (item.type !== 'table') continue;
      requireThat(/^[\w-]+$/.test(item.name), 'SCHEMA');
      const records = db.prepare(`SELECT * FROM "${item.name}" NOT INDEXED`);
      records.setReadBigInts(true);
      for (const row of records.iterate()) feed(row);
    }
    return hash.digest('hex');
  });
}
function copy(source, dest) {
  fs.copyFileSync(source, dest, fs.constants.COPYFILE_EXCL);
  const fd = fs.openSync(dest, 'r+');
  try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}
// The directory itself is a registration for both readers. An empty directory
// left behind looks like an interrupted import, not a work that was removed.
const isRegistration = name => /^native\/agent-tavern-cards\/[^/]+\/work\.json$/.test(name) ||
  /^rph-0\.2\/card-imports\/[a-f0-9-]{36}\/draft\.json$/.test(name);

function parkEmptyDirectories(root, id, rows, undo, fault) {
  for (const [i, row] of rows.entries()) {
    if (!isRegistration(row.name) || row.folder !== (undo ? 'created' : 'retired')) continue;
    const folder = dirname(pathAt(root, row.name));
    if (!fs.existsSync(folder)) continue;
    const parked = pathAt(root, snapshots + '/' + id + '/empty-' + i);
    requireThat(unoccupied(folder) && !fs.existsSync(parked), 'STALE');
    fs.renameSync(folder, parked);
    fault?.({ phase: 'directory', name: row.name });
  }
}

function snapshot(root, id) {
  requireThat(typeof id === 'string' && /^[0-9a-f-]{36}$/.test(id), 'SNAPSHOT');
  const base = `${snapshots}/${id}`;
  const rows = json(pathAt(root, `${base}/manifest.json`));
  return rows.map(({ name, before, after, stamp, staged, library, stGuard, undo, folder, savedAt }, index) => {
    requireThat(managed(name) || sidecar(name) && managed(name.replace(/-[^-]+$/, '')), 'PATH');
    const source = pathAt(root, `${base}/${index}`);
    requireThat(hash(source) === before, 'SNAPSHOT');
    const modified = savedAt === undefined ? undefined : saveTime(name, savedAt);
    return { name, before, after, stamp, staged, library, stGuard, undo, folder, source, target: pathAt(root, name), modified };
  });
}
function recover(root, dir) {
  const journal = pathAt(root, pending);
  if (!fs.existsSync(journal)) return;
  const { id, repairs = [] } = json(journal), rows = snapshot(root, id);
  const repaired = new Map(repairs);
  for (const row of rows) requireThat([row.before, row.after, row.staged, repaired.get(row.name)].includes(hash(row.target)), 'STALE');
  for (const [i, row] of rows.entries()) {
    if (row.folder !== 'retired' || !isRegistration(row.name)) continue;
    const parked = pathAt(root, snapshots + '/' + id + '/empty-' + i);
    if (!fs.existsSync(parked)) continue;
    requireThat(unoccupied(parked) && !fs.existsSync(dirname(row.target)), 'STALE');
    fs.renameSync(parked, dirname(row.target));
  }
  for (const { target, source, before } of rows) {
    if (hash(target) === before) continue;
    if (before === null) fs.unlinkSync(target);
    else {
      const undo = join(dir, randomUUID());
      copy(source, undo);
      fs.renameSync(undo, target);
    }
  }
  parkEmptyDirectories(root, id, rows, true);
  // Undoing a rename can itself change the identity of a card. Record the new
  // permitted bytes before touching a binding, so a second crash is recoverable.
  const plan = rows[0]?.library;
  if (plan?.length) {
    const changes = rebindStLibrary(root, dir, plan);
    const allowed = new Set(rows.map(row => row.name));
    const next = join(dir, randomUUID());
    write(next, { id, repairs: Array.from(changes, ([name, file]) => [name, fileHash(file)]) });
    fs.renameSync(next, journal);
    for (const [name, file] of changes) {
      requireThat(allowed.has(name), 'SNAPSHOT');
      fs.renameSync(file, pathAt(root, name));
    }
  }
  for (const { target, modified } of rows) if (modified) fs.utimesSync(target, modified, modified);
  fs.unlinkSync(journal);
}

// Share the actual host lock: no live engine, SQLite writer or second restore can observe a partial change.
const leases = new WeakMap();
function lockRoot(dataRoot) {
  requireThat(typeof dataRoot === 'string' && dataRoot.trim() && fs.lstatSync(resolve(dataRoot)).isDirectory(), 'PATH');
  const root = fs.realpathSync(dataRoot);
  requireThat(root !== dirname(root), 'PATH');
  const admission = claimDataRoot(root, randomUUID());
  const lease = Object.freeze({ close() {
    if (leases.delete(lease)) admission.close();
  } });
  leases.set(lease, { root, admission });
  return lease;
}

export function acquireOffline(dataRoot) {
  const lease = lockRoot(dataRoot);
  const { root } = leases.get(lease);
  try {
    using temp = fs.mkdtempDisposableSync(toNamespacedPath(join(root, '.transfer-')));
    recover(root, temp.path);
    return lease;
  } catch (cause) { lease.close(); throw cause; }
}

// Only a live, in-process lease for this exact root can reuse a maintenance lock.
export async function offline({ dataRoot, lease }, run) {
  const held = lease ?? lockRoot(dataRoot);
  try {
    const owner = leases.get(held);
    requireThat(owner && owner.root === fs.realpathSync(dataRoot), 'BUSY');
    owner.admission.check();
    using temp = fs.mkdtempDisposableSync(toNamespacedPath(join(owner.root, '.transfer-')));
    recover(owner.root, temp.path);
    return await run(owner.root, temp.path);
  } finally { if (!lease) held.close(); }
}

// Stage on the destination volume. Publish a complete before-image before the first live rename.
export function commit(root, dir, updates, fault, library, onPublication, { modified, ...offlineUndo } = {}) {
  const previous = library && localBindings(root, new Map(inventory(root).map(name => [name, pathAt(root, name)])));
  return publish(root, dir, updates, { fault, library, previous, onPublication, offlineUndo, modified });
}

export function reconcileCopiedStLibrary(root, fault) {
  requireThat(!fs.existsSync(pathAt(root, pending)), 'BUSY');
  const plan = copiedStBindings(root);
  if (!plan.length) return null;
  using temp = fs.mkdtempDisposableSync(toNamespacedPath(join(root, '.transfer-')));
  // The destination starts with the original machine's IDs. A failure must restore
  // those exact bytes, not bind a partial tree to the new location.
  return publish(root, temp.path, new Map(), { fault, library: plan, previous: [] });
}

// The live host holds the workspace and work locks. This synchronous path can
// only add files plus a staged definitions DB; it never replaces a card or save.
export function commitNewStFiles(root, dir, updates, fault, binding, modified) {
  requireThat(!fs.existsSync(pathAt(root, pending)), 'BUSY');
  for (const [name, file] of updates) {
    requireThat(file && (name === 'rph-0.2/workshop/st-definitions.sqlite' || !fs.existsSync(pathAt(root, name))), 'CONFLICT');
  }
  return publish(root, dir, updates, { fault, library: binding && [binding], previous: binding && [], modified });
}

// Add saves to a freshly opened AT work without replacing its registration,
// memory database, initial save or any other file. The host owns the work lock.
export function commitNewAtSessions(root, dir, updates, modified) {
  requireThat(!fs.existsSync(pathAt(root, pending)), 'BUSY');
  for (const [name, file] of updates) {
    requireThat(file && /^native\/(?:agent-tavern\/[^/]+|agent-tavern-cards\/[^/]+\/saves)\/[^/]+\.json$/.test(name) &&
      !fs.existsSync(pathAt(root, name)) &&
      !fs.existsSync(pathAt(root, name.slice(0, -5) + '.at.sqlite')), 'CONFLICT');
  }
  return publish(root, dir, updates, { modified });
}

function publish(root, dir, updates, { fault, library, previous, onPublication, offlineUndo, modified }) {
  const tracked = library && bindingFiles([...previous, ...library]);
  // Rollback can touch fewer paths than the initial restore. Include dependencies
  // whose bytes were unchanged but whose source is being replaced.
  if (tracked) for (const name of tracked) if (!updates.has(name)) updates.set(name, pathAt(root, name));
  const id = randomUUID(), base = pathAt(root, snapshots);
  fs.mkdirSync(base, { recursive: true, mode: 0o700 });
  const prepared = join(dir, id);
  fs.mkdirSync(prepared);
  for (const name of [...updates.keys()]) {
    if (!sqlite(name)) continue;
    for (const suffix of ['-wal', '-shm', '-journal']) {
      if (fs.existsSync(pathAt(root, name + suffix)) && !updates.has(name + suffix)) updates.set(name + suffix, null);
    }
  }
  const rows = [];
  for (const [name, value] of updates) {
    requireThat(managed(name) || sidecar(name) && managed(name.replace(/-[^-]+$/, '')), 'PATH');
    const target = pathAt(root, name), before = hash(target), after = value ? fileHash(value) : null;
    const prior = before && modified && isSaveFile(name)
      ? saveTime(name, fs.statSync(target).mtime.toISOString()) : undefined;
    const incoming = modified?.get(name);
    if (before === after && !tracked?.has(name) && (!incoming || incoming.getTime() === prior?.getTime())) continue;
    const i = rows.length;
    if (before !== null) copy(target, join(prepared, String(i)));
    if (value && before !== after) copy(value, join(dir, `apply-${i}`));
    const row = { name, before, after, stamp: value && sqlite(name) ? databaseStamp(value) : null };
    if (prior) row.savedAt = prior.toISOString();
    if (isRegistration(name)) {
      if (before === null) row.folder = fs.existsSync(dirname(target)) ? 'repaired' : 'created';
      else if (after === null && !offlineUndo?.preserve?.has(name)) row.folder = 'retired';
    }
    rows.push(row);
  }
  if (!rows.length) return null;
  if (library) rows[0].library = previous;
  write(join(prepared, 'manifest.json'), rows);
  fs.renameSync(prepared, join(base, id));
  const journal = pathAt(root, pending), marker = join(dir, 'pending');
  // A native undo command must never point at an earlier import once writes begin.
  // Both notifications are synchronous under the same offline lease. A lost completion
  // invalidates the shortcut, never the committed files or the on-disk before-image.
  write(marker, { id });
  onPublication?.(id, false);
  fs.renameSync(marker, journal);
  try {
    for (const [i, row] of rows.entries()) {
      if (row.before === row.after) continue;
      const target = pathAt(root, row.name);
      requireThat(hash(target) === row.before, 'STALE');
      fs.mkdirSync(dirname(target), { recursive: true });
      if (row.after === null) fs.unlinkSync(target);
      else fs.renameSync(join(dir, `apply-${i}`), target);
      fault?.({ applied: i + 1, name: row.name });
    }
    if (library?.length || previous?.length) {
      if (!offlineUndo) rows[0].stGuard = stRollbackGuard(root, [...new Set([...library, ...previous].map(row => row.workId))]);
      const changes = rebindStLibrary(root, dir, library);
      const byName = new Map(rows.map(row => [row.name, row]));
      for (const [name, file] of changes) {
        const row = byName.get(name);
        requireThat(row && hash(pathAt(root, name)) === row.after, 'STALE');
        row.staged = row.after;
        row.after = fileHash(file);
        if (sqlite(name)) row.stamp = databaseStamp(file);
      }
      const next = join(dir, randomUUID());
      write(next, rows);
      fs.renameSync(next, join(base, id, 'manifest.json'));
      let applied = rows.length;
      for (const [name, file] of changes) {
        fs.renameSync(file, pathAt(root, name));
        fault?.({ applied: ++applied, name, phase: 'rebind' });
      }
    }
    // Rebinding can replace the save again. Apply its time to the final file
    // before capturing undo evidence. Online ZIP adoption only adds new saves.
    if (modified) for (const row of rows) {
      const time = modified.get(row.name);
      if (time && (offlineUndo || row.before === null)) fs.utimesSync(pathAt(root, row.name), time, time);
    }
    parkEmptyDirectories(root, id, rows, false, fault);
    if (offlineUndo) {
      const bound = [...new Set([...(library ?? []), ...(previous ?? [])].map(row => row.workId))];
      const { session } = offlineUndo;
      const st = captureStUndo(root, rows, bound, session, offlineUndo.retainedSt);
      const agent = captureAgentUndo(root, rows, session);
      if (st || agent) {
        rows[0].undo = { version: 1, session, st, agent };
        const next = join(dir, randomUUID());
        write(next, rows);
        fs.renameSync(next, join(base, id, 'manifest.json'));
      }
    }
    fs.unlinkSync(journal);
  } catch (error) { recover(root, dir); throw error; }
  onPublication?.(id, true);
  return id;
}
export function rollbackSnapshot(options) {
  return offline(options, (root, dir) => {
    requireThat(options.confirm === true, 'CONFIRM');
    const rows = snapshot(root, options.snapshotId);
    const { stGuard: guard, undo } = rows[0];
    if (undo) requireThat(undo.version === 1, 'STALE');
    const empty = undo?.session?.emptyStageOwners;
    if (empty) requireThat(Array.isArray(empty) && !stageVersions(root, empty).length, 'STALE');
    assertAgentUndo(root, rows, undo?.session, undo?.agent);
    let retainedSt;
    if (undo?.st) retainedSt = assertStUndo(root, undo.st);
    else if (guard) requireThat(isDeepStrictEqual(guard, stRollbackGuard(root, guard.workIds)), 'STALE');
    else requireThat(!captureStUndo(root, rows, [], undo?.session), 'STALE');
    for (const row of rows) {
      if (row.stamp) requireThat(fs.existsSync(row.target) && databaseStamp(row.target) === row.stamp, 'STALE');
      // WAL/shm can reappear after a read. Its committed data is covered by the parent stamp.
      else if (!sidecar(row.name) || !rows.some(r => r.stamp && r.name === row.name.replace(/-[^-]+$/, '')))
        requireThat(hash(row.target) === row.after, 'STALE');
    }
    const updates = new Map(rows.map(row => [row.name, row.before === null ? null : row.source]));
    const preserve = new Set(rows.filter(row => row.folder === 'repaired').map(row => row.name));
    const modified = new Map(rows.filter(row => row.modified).map(row => [row.name, row.modified]));
    return { snapshotId: commit(root, dir, updates, options.fault, rows[0].library, options.onPublication,
      { session: undo?.session, preserve, retainedSt, modified }) };
  });
}

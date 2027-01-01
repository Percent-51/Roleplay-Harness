import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { stageOwner, stageTable, stageTypes, validateStageImage } from '../compatibility/st-compat/stage-object-format.mjs';
import { checkDb, cloneDb, digest, json, requireThat, stageFile, stagePath, stageVersions, withDb, write } from './bundle.mjs';
import { offline, commit } from './transaction.mjs';

const { label } = stageTypes();

// The archive contains no owner, revision token or file name supplied by a guest.
function partition(items) {
  requireThat(Array.isArray(items) && items.length <= 8, 'SCHEMA');
  const names = new Set();
  let total = 0, size = 0;
  return items.map(item => {
    requireThat(item && Object.keys(item).sort().join() === 'image,name' && !names.has(item.name), 'SCHEMA');
    names.add(item.name);
    let rows;
    try { label(item.name); rows = validateStageImage(item.image); }
    catch { requireThat(false, 'SCHEMA'); }
    total += rows; size += Buffer.byteLength(JSON.stringify(item.image));
    requireThat(total <= 4096 && size <= 16 * 1024 * 1024, 'SCHEMA');
    return { ...item, rows };
  });
}
const stagePart = index => 'at-' + index + '.stage.json';
export function exportStageObjects(root, dir, info, parts) {
  const at = info.runtimeId === 'agent-tavern';
  if (at) info.stagePartitions = [];
  const path = stagePath(root);
  if (!existsSync(path)) return;
  withDb(path, db => {
    const read = db.prepare('SELECT name,body FROM objects WHERE owner=? ORDER BY name');
    for (const [index, branch] of info.branches.entries()) {
      const records = read.all(stageOwner(branch));
      if (!records.length) continue;
      const items = records.map(row => ({ name: row.name, image: JSON.parse(row.body) }));
      partition(items);
      const part = at ? stagePart(index) : 'stage-objects.json';
      const file = join(dir, part);
      write(file, items);
      parts.set(part, file);
      if (at) info.stagePartitions.push(index);
    }
  });
}

function readPartition(file) {
  requireThat(statSync(file).size <= 17 * 1024 * 1024, 'SCHEMA');
  return partition(json(file));
}

export function inspectStageObjects(root, info, parts, old, workspaceId) {
  const at = info.runtimeId === 'agent-tavern';
  const files = new Map(), declared = info.stagePartitions;
  const legacy = at && declared === undefined;
  if (at) {
    requireThat(legacy || Array.isArray(declared), 'SCHEMA');
    let last = -1;
    for (const index of declared ?? []) {
      requireThat(Number.isSafeInteger(index) && index > last && index < info.branches.length, 'SCHEMA');
      const file = parts.get(stagePart(index));
      requireThat(file, 'SCHEMA');
      files.set(info.branches[index].sessionId, file);
      last = index;
    }
  } else {
    requireThat(declared === undefined, 'SCHEMA');
    if (parts.has('stage-objects.json')) files.set(info.sessionId, parts.get('stage-objects.json'));
  }
  const expected = info.branches.length + 2 + files.size + Number(!at && parts.has('st-definitions.json'));
  requireThat(parts.size === expected, 'SCHEMA');
  // Do not keep all branches' images resident together. The files belong to
  // this offline transaction, not the caller's original import location.
  let stageDatabases = 0;
  for (const file of files.values()) {
    const count = readPartition(file).length;
    requireThat(!at || count > 0, 'SCHEMA');
    stageDatabases += count;
  }
  const current = new Set([...old.values()].map(stageOwner));
  const owners = new Set(current);
  for (const branch of info.branches) owners.add(stageOwner({ ...branch, workspaceId }));
  const stamps = stageVersions(root, owners);
  const orphan = stamps.some(([owner]) => !current.has(owner));
  return { files, keepOnly: orphan || (legacy && stamps.length > 0), report: {
    stageDatabases, stageRevision: digest(JSON.stringify(stamps)),
    ...(at && { stageCoverage: legacy ? 'legacy-unknown' : 'complete' }),
  } };
}
function stage(root, dir, updates, edit) {
  const source = stagePath(root), staged = join(dir, 'objects.sqlite');
  if (existsSync(source)) cloneDb(source, staged);
  const changes = withDb(staged, db => {
    db.exec(stageTable);
    const count = edit(db);
    checkDb(db);
    return count;
  }, false);
  if (changes) updates.set(stageFile, staged);
  return changes;
}
export function stageSessionObjects(root, dir, updates, removed, targets, files) {
  const old = new Set([...removed.values()].map(stageOwner));
  const owners = new Set([...old, ...[...targets.values()].map(stageOwner)]);
  if (!files.size && !stageVersions(root, owners).length) return [...owners];
  stage(root, dir, updates, db => {
    const remove = db.prepare('DELETE FROM objects WHERE owner=?');
    const existing = db.prepare('SELECT 1 FROM objects WHERE owner=?');
    const insert = db.prepare('INSERT INTO objects(owner,name,stamp,rows,body) VALUES(?,?,?,?,?)');
    let changes = 0;
    for (const owner of old) changes += remove.run(owner).changes;
    for (const [id, target] of targets) {
      const owner = stageOwner(target);
      requireThat(!existing.get(owner), 'CONFLICT');
      if (!files.has(id)) continue;
      for (const { name, rows, image } of readPartition(files.get(id))) {
        changes += insert.run(owner, name, randomUUID(), rows, JSON.stringify(image)).changes;
      }
    }
    return changes;
  });
}
export function clearStageObjects(options) {
  const { workspaceId, runtimeId, workId } = options;
  requireThat(options.confirm === true, 'CONFIRM');
  requireThat(runtimeId === 'sillytavern' && [workId, workspaceId].every(v => typeof v === 'string' && v.trim()), 'WORK');
  return offline(options, (root, dir) => {
    if (!existsSync(stagePath(root))) return { databases: 0, snapshotId: null };
    const updates = new Map();
    const databases = stage(root, dir, updates, db => db.prepare(
      "DELETE FROM objects WHERE json_extract(owner,'$[0]')=? AND json_extract(owner,'$[1]')=? AND json_extract(owner,'$[2]')=?"
    ).run(workspaceId, runtimeId, workId).changes);
    return { databases, snapshotId: databases ? commit(root, dir, updates, options.fault) : null };
  });
}

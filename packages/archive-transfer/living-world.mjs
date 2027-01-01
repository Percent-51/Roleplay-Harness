import * as fs from 'node:fs';
import { join, relative, sep, dirname, basename } from 'node:path';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { rebuildArchiveTerms, validArchiveTerms } from '../cooperative-rp-runtime/team-engine/cold-index.mjs';
import { lwPackageDbFilename } from '../cooperative-rp-runtime/work-package/desktop-host-adapter.mjs';
import { validateMediaAttachment } from '../media-plugins/attachment.mjs';
import { digest, pathAt, requireThat, withDb, cloneDb, checkDb, write, json, pack, unpack } from './bundle.mjs';
import { offline, commit } from './transaction.mjs';

const runtime = 'cooperative-rp-runtime';
const memory = 'rph-0.2/lw-packages-archive.sqlite';
const media = 'media-plugins/message-attachments.json';
const tables = ['branches', 'turns', 'chronicle_notes', 'note_terms', 'witness_terms', 'background_ops', 'commitments',
  'legacy_impressions', 'legacy_arrivals', 'archived_entries', 'archived_entry_versions', 'difficulty_settings'];
const stageTables = ['branches', 'commits', 'edits'];
const memoryTables = ['memory_archive_entries', 'memory_archive_edits', 'memory_archive_presentations',
  'memory_archive_deduplications', 'memory_archive_vectors'];
const strategies = ['keep-both-branch', 'replace-with-pre-snapshot'];
const names = db => new Set(db.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all().map(r => r.name));
const scope = (o, id) => JSON.stringify([o.workspaceId, runtime, o.workId, o.sessionId, JSON.stringify([o.openingId, id])]);
function identity({ workspaceId, workId, sessionId, openingId, packageRevision }) {
  for (const id of [workspaceId, workId, sessionId, openingId, packageRevision])
    requireThat(typeof id === 'string' && id.trim() && id.length <= 256, 'WORK');
  requireThat(/^[a-zA-Z0-9_-][a-zA-Z0-9._-]{0,79}$/.test(sessionId) && !sessionId.includes('--'), 'WORK');
  return { workId, sessionId, openingId, fingerprint: digest(JSON.stringify([workId, openingId, packageRevision])) };
}
function resolveSave(root, o) {
  identity(o);
  const file = lwPackageDbFilename(root, o.workId, o.sessionId, o.openingId, o.openings ?? [{ id: o.openingId }]);
  const name = relative(root, file).split(sep).join('/');
  pathAt(root, name);
  const folder = dirname(name).split(sep).join('/');
  const selection = `${folder}/${o.sessionId}.opening.json`;
  const cycles = [];
  if (fs.existsSync(dirname(file))) {
    for (const item of fs.readdirSync(dirname(file))) {
      if (item.startsWith(basename(file) + '.t2-') && /^\.t2-\d+$/.test(item.slice(basename(file).length))) {
        pathAt(root, `${folder}/${item}`);
        cycles.push(item.slice(basename(file).length));
      }
      if (item.startsWith(o.sessionId + '--') && item.endsWith('.sqlite') && item !== basename(file)) requireThat(false, 'MULTI_OPENING');
    }
  }
  const marker = pathAt(root, selection);
  if (fs.existsSync(marker)) requireThat(json(marker).openingId === o.openingId && fs.existsSync(file), 'WORK');
  requireThat(!cycles.length || fs.existsSync(file), 'WORK');
  return { file, name, selection, cycles };
}
function checkTree(branches, active) {
  const parents = new Map(branches.map(b => [b.id, b.parent]));
  requireThat(parents.has(active));
  const checked = new Set();
  for (let id of parents.keys()) {
    const seen = new Set();
    while (id !== null && !checked.has(id)) {
      requireThat(typeof id === 'string' && id.length && parents.has(id) && !seen.has(id));
      seen.add(id); id = parents.get(id);
    }
    for (const item of seen) checked.add(item);
  }
}
function summary(file, o) {
  return withDb(file, db => {
    const all = names(db);
    if (all.delete('archive_terms')) requireThat(validArchiveTerms(db), 'SCHEMA');
    requireThat(['meta', 'lw_foreground', ...tables].every(k => all.has(k)) && all.size === tables.length + 2, 'SCHEMA');
    const meta = Object.fromEntries(db.prepare('SELECT key,value FROM meta').all().map(r => [r.key, r.value]));
    requireThat(meta.workId === o.workId && (meta.openingId ?? o.openingId) === o.openingId, 'WORK');
    const branches = db.prepare('SELECT branch_id id,parent_branch_id parent,fork_turn forkTurn,revision FROM branches ORDER BY branch_id').all().map(row => ({ ...row }));
    checkTree(branches, meta.activeBranchId);
    const pending = !!db.prepare('SELECT 1 FROM lw_foreground LIMIT 1').get();
    return { branches, active: meta.activeBranchId, pending, version: meta.workVersion,
      base: digest(JSON.stringify([meta.anchorBase, meta.lwRules, meta.workVersion, meta.openingId])) };
  });
}
function checkStage(file, o, branches) {
  withDb(file, db => {
    const binding = db.prepare('SELECT owner FROM binding WHERE slot=1').get();
    requireThat(binding?.owner === JSON.stringify([o.workId, o.sessionId, o.packageRevision]), 'WORK');
    requireThat(!db.prepare('SELECT 1 FROM fork_intent').get(), 'PENDING');
    const tree = db.prepare('SELECT id,parent FROM branches').all();
    checkTree(tree, tree[0]?.id);
    requireThat(tree.every(r => branches.some(b => b.id === r.id)), 'SCHEMA');
  });
}
function readMemory(root, o, branches) {
  const file = pathAt(root, memory);
  if (!fs.existsSync(file)) return [];
  return withDb(file, db => {
    const present = names(db), result = [];
    for (const table of memoryTables) {
      if (!present.has(table)) continue;
      const read = db.prepare(`SELECT * FROM ${table} WHERE scope=?`);
      for (const { id } of branches) {
        for (const { scope: ignored, ...row } of read.iterate(scope(o, id))) result.push({ table, branch: id, row });
      }
    }
    return result;
  });
}
function belongs(key, o) {
  const ids = JSON.parse(key);
  return Array.isArray(ids) && ids.length === 4 && ids[0] === runtime && ids[1] === o.workId && ids[2] === o.sessionId;
}
function readMedia(root) {
  const path = pathAt(root, media);
  return fs.existsSync(path) ? json(path) : {};
}
export function exportSession(o) {
  return offline(o, (root, dir) => {
    const save = resolveSave(root, o), parts = new Map();
    for (const suffix of ['', ...save.cycles]) {
      const name = 'save.sqlite' + suffix, dest = join(dir, name);
      cloneDb(save.file + suffix, dest);
      parts.set(name, dest);
    }
    const state = summary(parts.get('save.sqlite'), o);
    for (const suffix of save.cycles) checkStage(parts.get('save.sqlite' + suffix), o, state.branches);
    const records = readMemory(root, o, state.branches);
    const attachments = Object.fromEntries(Object.entries(readMedia(root)).filter(([k]) => belongs(k, o)));
    for (const [name, data] of [['memory.json', records], ['media.json', attachments]]) {
      const file = join(dir, name); write(file, data); parts.set(name, file);
    }
    return pack(root, o.file, { kind: 'session', ...identity(o), ...state }, parts);
  });
}

// Keep native identifiers within each tree, except for globally unique keys (same mapping as a native fork).
function mergeTree(incoming, dest, map, prefix, stage, empty) {
  const order = stage ? stageTables : tables;
  withDb(dest, db => withDb(incoming, source => {
    db.exec('BEGIN IMMEDIATE; PRAGMA defer_foreign_keys=ON');
    if (empty) for (const t of order.toReversed()) db.exec(`DELETE FROM ${t}`);
    for (const table of order) {
      const columns = db.prepare(`PRAGMA table_info(${table})`).all().map(r => r.name);
      requireThat(isDeepStrictEqual(columns, source.prepare(`PRAGMA table_info(${table})`).all().map(r => r.name)), 'SCHEMA');
      const put = db.prepare(`INSERT INTO ${table} VALUES (${columns.map(() => '?').join(',')})`);
      for (const row of source.prepare(`SELECT * FROM ${table}`).iterate()) {
        if (stage) {
          if (table === 'branches') { row.id = map.get(row.id); if (row.parent !== null) row.parent = map.get(row.parent); }
          else row.branch = map.get(row.branch);
        } else {
          for (const key of ['branch_id', 'parent_branch_id', 'branch']) if (row[key] != null) {
            requireThat(map.has(row[key])); row[key] = map.get(row[key]);
          }
          for (const key of ['turn_id', 'note_id', 'op_id', 'source_id', 'source_turn_id', 'superseded_by']) if (row[key]) row[key] = prefix + row[key];
          if (table === 'difficulty_settings') {
            if (row.scope === 'global') continue;
            requireThat(row.scope.startsWith('session:') && map.has(row.scope.slice(8)), 'SCHEMA');
            row.scope = 'session:' + map.get(row.scope.slice(8));
          }
          if (table === 'branches') {
            const state = JSON.parse(row.state_json);
            for (const receipt of state.pendingUiReceipts ?? []) receipt.branchId = row.branch_id;
            row.state_json = JSON.stringify(state);
          }
        }
        put.run(...columns.map(k => row[k]));
      }
    }
    if (!stage) rebuildArchiveTerms(db);
    db.exec('COMMIT'); checkDb(db);
  }), false);
}
function memoryId(value, prefix) {
  return typeof value === 'string' && value.startsWith('lw-note:') ? 'lw-note:' + prefix + value.slice(8) : value;
}
function remapPayload(value, prefix) {
  if (!value || typeof value !== 'object') return;
  for (const [key, item] of Object.entries(value)) {
    if (key === 'sourceId' || key === 'sourceMessageId') {
      if (typeof item === 'string' && !/^turn:\d+$/.test(item)) value[key] = item.startsWith('note:') ? 'note:' + prefix + item.slice(5) : prefix + item;
    } else if (key === 'id') value[key] = memoryId(item, prefix);
    else if (key === 'ids' && Array.isArray(item)) value[key] = item.map(id => memoryId(id, prefix));
    else remapPayload(item, prefix);
  }
}
function installMemory(root, dir, o, updates, current, rows, map, prefix) {
  const target = pathAt(root, memory), file = join(dir, 'memory.sqlite');
  if (!rows.length && (!current || prefix || !fs.existsSync(target))) return;
  if (fs.existsSync(target)) cloneDb(target, file);
  withDb(file, db => {
    const existing = names(db);
    for (const table of memoryTables) {
      const vector = table === 'memory_archive_vectors';
      if (!existing.has(table) && !rows.some(r => r.table === table)) continue;
      db.exec(`CREATE TABLE IF NOT EXISTS ${table}(scope TEXT NOT NULL,${vector ?
        'model TEXT NOT NULL,id TEXT NOT NULL,text TEXT NOT NULL,vector TEXT NOT NULL,PRIMARY KEY(scope,model,id)' :
        'id TEXT NOT NULL,payload TEXT NOT NULL,PRIMARY KEY(scope,id)'})`);
      if (current && !prefix) for (const b of current.branches) db.prepare(`DELETE FROM ${table} WHERE scope=?`).run(scope(o, b.id));
      const put = db.prepare(`INSERT INTO ${table} VALUES (${vector ? '?,?,?,?,?' : '?,?,?'})`);
      for (const record of rows) {
        if (record.table !== table) continue;
        const key = scope(o, map.get(record.branch)), row = record.row, id = memoryId(row.id, prefix);
        if (vector) put.run(key, row.model, id, row.text, row.vector);
        else {
          const value = JSON.parse(row.payload);
          if (prefix) remapPayload(value, prefix);
          put.run(key, id, JSON.stringify(value));
        }
      }
    }
    checkDb(db);
  }, false);
  updates.set(memory, file);
}
function inspect(root, dir, o) {
  const save = resolveSave(root, o), { info, parts } = unpack(root, o.file, dir, 'session');
  for (const [key, value] of Object.entries(identity(o))) requireThat(info[key] === value, 'WORK');
  requireThat(['save.sqlite', 'memory.json', 'media.json'].every(k => parts.has(k)));
  const state = summary(parts.get('save.sqlite'), o);
  for (const [key, value] of Object.entries(state)) requireThat(isDeepStrictEqual(info[key], value));
  const current = fs.existsSync(save.file) ? summary(save.file, o) : null;
  for (const suffix of save.cycles) checkStage(save.file + suffix, o, current.branches);
  for (const [name, file] of parts) if (name.startsWith('save.sqlite.')) checkStage(file, o, state.branches);
  const rows = json(parts.get('memory.json')), attachments = json(parts.get('media.json'));
  requireThat(Array.isArray(rows) && rows.every(r => memoryTables.includes(r.table) && state.branches.some(b => b.id === r.branch)));
  for (const [key, item] of Object.entries(attachments)) {
    requireThat(belongs(key, o) && Array.isArray(item.attachments));
    for (const attachment of item.attachments) validateMediaAttachment(attachment);
  }
  const canMerge = current && !current.pending && !state.pending && state.base === current.base;
  const report = { ...state, current, conflict: !!current, choices: !current ? [] : canMerge ? strategies : [strategies[1]],
    memoryRows: rows.length, mediaMessages: Object.keys(attachments).length };
  return { report, save, parts, rows, attachments };
}
export function preflightSession(o) {
  return offline(o, (root, dir) => inspect(root, dir, o).report);
}
export function importSession(o) {
  return offline(o, (root, dir) => {
    const { report, save, parts, rows, attachments } = inspect(root, dir, o);
    requireThat(report.conflict ? report.choices.includes(o.strategy) : o.strategy === undefined, 'CONFLICT');
    const merge = o.strategy === strategies[0], prefix = merge ? `import-${randomUUID()}:` : '';
    const map = new Map(report.branches.map(({ id }, index) => [id, merge ? `${prefix.slice(0, -1)}-${index}` : id]));
    const updates = new Map();
    for (const [name, file] of parts) {
      if (!name.startsWith('save.sqlite')) continue;
      const suffix = name.slice('save.sqlite'.length), target = save.file + suffix;
      if (!merge) {
        // Only touch the unpacked candidate. The live database stays intact until commit.
        if (!suffix) withDb(file, db => {
          db.exec('BEGIN IMMEDIATE');
          rebuildArchiveTerms(db);
          db.exec('COMMIT');
          checkDb(db);
        }, false);
        updates.set(save.name + suffix, file);
      } else {
        const merged = join(dir, 'merged.sqlite' + suffix), empty = !fs.existsSync(target);
        cloneDb(empty ? file : target, merged);
        mergeTree(file, merged, map, prefix, !!suffix, empty);
        updates.set(save.name + suffix, merged);
      }
    }
    if (!merge) for (const suffix of save.cycles) if (!parts.has('save.sqlite' + suffix)) updates.set(save.name + suffix, null);
    if (!merge) {
      const marker = join(dir, 'opening'); write(marker, { openingId: o.openingId }); updates.set(save.selection, marker);
    }
    installMemory(root, dir, o, updates, report.current, rows, map, prefix);
    const existing = readMedia(root), conflicts = {};
    if (!merge) for (const key of Object.keys(existing)) if (belongs(key, o)) {
      requireThat(report.conflict, 'CONFLICT'); delete existing[key];
    }
    for (const [key, item] of Object.entries(attachments)) {
      if (existing[key] && !isDeepStrictEqual(existing[key], item)) conflicts[key] = item;
      else existing[key] = item;
    }
    if (Object.keys(existing).length || fs.existsSync(pathAt(root, media))) {
      const file = join(dir, 'attachments'); write(file, existing); updates.set(media, file);
    }
    if (Object.keys(conflicts).length) {
      report.mediaConflictFile = `media-plugins/branches/${randomUUID()}.json`;
      const file = join(dir, 'conflicts'); write(file, { branchMap: Object.fromEntries(map), conflicts });
      updates.set(report.mediaConflictFile, file);
    }
    return { ...report, branchMap: Object.fromEntries(map), snapshotId: commit(root, dir, updates, o.fault, undefined, o.onPublication) };
  });
}

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { memoryV2ScopeKey } from '../memory-service/v2/scope.mjs';
import { createMemoryArchive } from '../memory-service/v2/archive.mjs';
import { openMemoryService } from '../memory-service/index.mjs';
import { validDisplayRevision, validateMediaAttachment } from '../media-plugins/attachment.mjs';
import { placedMediaKey } from '../media-plugins/turn-binding.mjs';
import { checkDb, cloneDb, json, pathAt, requireThat, withDb, write } from './bundle.mjs';

const media = 'media-plugins/message-attachments.json';
const vectors = 'memory_archive_vectors';
const tables = ['memory_archive_entries', 'memory_archive_edits', 'memory_archive_presentations',
  'memory_archive_deduplications', vectors];
const names = db => new Set(db.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all().map(r => r.name));
const readMedia = root => existsSync(pathAt(root, media)) ? json(pathAt(root, media)) : {};
function memoryFile(root, folder) {
  const name = `${folder}/memory-v2.sqlite`;
  for (const suffix of ['-wal', '-shm', '-journal']) pathAt(root, name + suffix);
  return { name, path: pathAt(root, name) };
}

// A floor's version bucket wraps the same binding as an ordinary attachment.
// Only the binding changes during transfer, never the individual swipe stamps.
function mediaOwner(key, scopes) {
  const envelope = JSON.parse(key);
  const versioned = Array.isArray(envelope) && envelope.length === 1;
  const parts = versioned ? JSON.parse(envelope[0]) : envelope;
  if (!Array.isArray(parts)) return;
  const wrapped = parts.length === 3;
  const base = wrapped ? JSON.parse(parts[0]) : parts;
  if (!Array.isArray(base) || base.length !== 4) return;
  const [runtime, work, session, message] = base, scope = scopes.get(session);
  if (!scope || scope.workId !== work || scope.runtimeId !== runtime || typeof message !== 'string' || !message) return;
  if (wrapped && (runtime !== 'agent-tavern' || parts[1] !== scope.workspaceId || parts[2] !== scope.branchId)) return;
  if (versioned && (runtime === 'agent-tavern') !== wrapped) return;
  return { session, message, wrapped, versioned };
}
export function readRelated(root, folder, scopes) {
  const { path } = memoryFile(root, folder), rows = [];
  if (existsSync(path)) withDb(path, db => {
    const present = names(db);
    for (const table of tables) if (present.has(table)) {
      const select = db.prepare(`SELECT * FROM ${table} WHERE scope=? ORDER BY rowid`);
      for (const [session, scope] of scopes) {
        for (const { scope: ignored, ...row } of select.iterate(memoryV2ScopeKey(scope))) rows.push({ session, table, row });
      }
    }
  });
  const attachments = Object.fromEntries(Object.entries(readMedia(root)).filter(([key]) => mediaOwner(key, scopes)));
  validateRelated(rows, attachments, scopes);
  return { rows, attachments };
}
export function validateRelated(rows, attachments, scopes) {
  requireThat(Array.isArray(rows) && attachments && typeof attachments === 'object' && !Array.isArray(attachments));
  const seen = new Set();
  for (const { session, table, row } of rows) {
    const columns = table === vectors ? 'id,model,text,vector' : 'id,payload';
    requireThat(scopes.has(session) && tables.includes(table) && row && Object.keys(row).sort().join() === columns &&
      Object.values(row).every(v => typeof v === 'string') && row.id, 'SCHEMA');
    const unique = JSON.stringify([session, table, row.id, row.model]);
    requireThat(!seen.has(unique), 'SCHEMA'); seen.add(unique);
    JSON.parse(table === vectors ? row.vector : row.payload);
  }
  for (const [key, value] of Object.entries(attachments)) {
    const owner = mediaOwner(key, scopes);
    requireThat(owner && value && typeof value === 'object' && !Array.isArray(value), 'WORK');
    const entries = owner.versioned ? Object.entries(value) : [[null, value]];
    requireThat(entries.length, 'WORK');
    for (const [stamp, item] of entries) {
      if (owner.versioned) requireThat(validDisplayRevision(stamp) && item?.stamp === stamp, 'WORK');
      requireThat(typeof item?.source === 'string' && Array.isArray(item.attachments) &&
        Object.keys(item).every(k => ['source', 'attachments', 'stamp'].includes(k)), 'WORK');
      for (const attachment of item.attachments) {
        validateMediaAttachment(attachment);
        requireThat(owner.versioned || !attachment.placement, 'WORK');
      }
    }
  }
}
export function stageRelated(root, dir, folder, updates, old, scopes, targets, rows, attachments) {
  const { path, name } = memoryFile(root, folder);
  if (rows.length || old.size && existsSync(path)) {
    const file = join(dir, 'memory.sqlite');
    if (existsSync(path)) cloneDb(path, file);
    const first = targets.values().next().value;
    if (first.runtimeId === 'sillytavern') openMemoryService({ path: file }).close();
    withDb(file, db => {
      createMemoryArchive({ db, scope: first, check() {} });
      const present = names(db);
      for (const table of tables) {
        const incoming = rows.filter(r => r.table === table), vector = table === vectors;
        if (!present.has(table)) {
          if (!incoming.length) continue;
          db.exec(`CREATE TABLE ${table}(scope TEXT NOT NULL,${vector ?
            'model TEXT NOT NULL,id TEXT NOT NULL,text TEXT NOT NULL,vector TEXT NOT NULL,PRIMARY KEY(scope,model,id)' :
            'id TEXT NOT NULL,payload TEXT NOT NULL,PRIMARY KEY(scope,id)'})`);
        }
        const remove = db.prepare(`DELETE FROM ${table} WHERE scope=?`);
        for (const scope of old.values()) remove.run(memoryV2ScopeKey(scope));
        const exists = db.prepare(`SELECT 1 FROM ${table} WHERE scope=? LIMIT 1`);
        for (const scope of targets.values()) requireThat(!exists.get(memoryV2ScopeKey(scope)), 'CONFLICT');
        const put = db.prepare(`INSERT INTO ${table} ${vector ? '(scope,model,id,text,vector) VALUES(?,?,?,?,?)' : '(scope,id,payload) VALUES(?,?,?)'}`);
        for (const { session, row } of incoming) {
          const key = memoryV2ScopeKey(targets.get(session));
          if (vector) put.run(key, row.model, row.id, row.text, row.vector);
          else put.run(key, row.id, row.payload);
        }
      }
      checkDb(db);
    }, false);
    updates.set(name, file);
  }
  const existing = readMedia(root);
  let changed = false;
  const destination = new Map([...targets.values()].map(scope => [scope.sessionId, scope]));
  for (const key of Object.keys(existing)) {
    if (mediaOwner(key, old)) { delete existing[key]; changed = true; }
    else requireThat(!mediaOwner(key, destination), 'CONFLICT');
  }
  for (const [key, item] of Object.entries(attachments)) {
    const { session, message, wrapped, versioned } = mediaOwner(key, scopes), target = targets.get(session);
    const base = JSON.stringify([target.runtimeId, target.workId, target.sessionId, message]);
    const binding = wrapped ? JSON.stringify([base, target.workspaceId, target.branchId]) : base;
    const next = versioned ? placedMediaKey(binding) : binding;
    requireThat(!Object.hasOwn(existing, next), 'CONFLICT');
    existing[next] = item; changed = true;
  }
  if (changed) {
    const file = join(dir, 'attachments'); write(file, existing); updates.set(media, file);
  }
}

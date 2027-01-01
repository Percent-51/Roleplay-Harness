import { closeSync, existsSync, openSync, readdirSync, readSync, statSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual as equal } from 'node:util';
import { stFilename, validateStChat } from '../compatibility/portable-st-native.mjs';
import { stSourceReceipts, recordStSource, unreadableStIndex } from '../desktop-product/st-definition-source.mjs';
import { collectStDefinitions, restoreStDefinitions } from '../desktop-product/st-definition-transfer.mjs';
import { cloneDb, fileHash, json, pathAt, requireThat, withDb, write } from './bundle.mjs';
import { legacyStageSource } from './stage-files.mjs';

const database = 'rph-0.2/workshop/st-definitions.sqlite';
const draft = id => 'rph-0.2/workshop/drafts/sillytavern/' + id + '/working-copy.json';
const session = id => 'native/st-shell-sessions/' + stFilename(id) + '.json';
const binding = save => save?.nativeSave?.records?.[0]?.chat_metadata?.rph_st_card_sync;
function sources(workId) {
  const imported = /^import-([a-f0-9-]{36})\.png$/.exec(stFilename(workId));
  return { native: 'native/sillytavern/characters/' + workId,
    retained: imported ? 'rph-0.2/card-imports/' + imported[1] + '/draft.json' : null,
    published: 'rph-0.2/workshop/cards/' + workId + '/working-copy.json' };
}

// Synchronous counterpart of stPlaySourceVersion: crash recovery runs inside acquireOffline.
function localOrigin(root, workId) {
  const result = {};
  for (const [key, name] of Object.entries(sources(workId))) {
    const s = name && statSync(pathAt(root, name), { bigint: true, throwIfNoEntry: false });
    if (!s && key !== 'published' && name) return null;
    result[key] = s ? [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join(':') : null;
  }
  return JSON.stringify(result);
}

const receiptsAt = (root, workId) => stSourceReceipts({ workId,
  charactersRoot: pathAt(root, 'native/sillytavern/characters'), persistenceRoot: pathAt(root, 'rph-0.2') });

function unreadableEntry(error) {
  return error instanceof SyntaxError || ['ENOENT', 'EISDIR', 'EACCES', 'EPERM', 'BACKUP_STRUCTURE', 'TRANSFER_PATH'].includes(error.code);
}

// Called with the exclusive data-root lock, before exposing any play or edit port.
// Copying a directory changes file IDs but does not change any of its three source files.
export function copiedStBindings(root) {
  const file = pathAt(root, database);
  if (!existsSync(file)) return [];
  for (const suffix of ['-wal', '-shm', '-journal']) if (existsSync(pathAt(root, database + suffix))) return [];
  const moved = new Map(), upgrades = [];
  function discover(db) {
    const proofs = db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='definition_sources'").get()
      && db.prepare('SELECT receipts FROM definition_sources WHERE workId=? AND origin=?');
    const defined = 'SELECT workId, min(origin) AS origin, 1 AS adopted FROM definitions GROUP BY workId HAVING count(DISTINCT origin)=1';
    const originals = ' UNION ALL SELECT s.workId, s.origin, 0 FROM definition_sources s WHERE NOT EXISTS (SELECT 1 FROM definitions d WHERE d.workId=s.workId)';
    for (const { workId, origin, adopted } of db.prepare(proofs ? defined + originals : defined).iterate()) {
      const proof = proofs?.get(workId, origin);
      try {
        const next = localOrigin(root, workId);
        if (!next) continue;
        if (next === origin) {
          // A legacy library may enrol on the original disk, never on a guess after a move.
          if (!proof) upgrades.push({ workId, origin, receipts: receiptsAt(root, workId) });
          continue;
        }
        if (!proof || proof.receipts !== receiptsAt(root, workId)) continue;
        const name = draft(workId), draftFile = pathAt(root, name);
        const row = existsSync(draftFile) ? json(draftFile) : null;
        const hasDraft = row?.scope?.runtimeId === 'sillytavern' && row.scope.workId === workId && row.stOrigin === origin;
        moved.set(workId, { workId, origin, next, db: Boolean(adopted), sourceOnly: !adopted, draft: hasDraft, saves: [], watched: [] });
      } catch (error) {
        // Missing, unreadable or damaged works are never evidence of relocation.
        if (!unreadableEntry(error)) throw error;
      }
    }
  }
  try { withDb(file, discover); }
  catch (error) {
    if (unreadableStIndex(error)) return [];
    throw error;
  }
  if (upgrades.length) withDb(file, db => {
    db.exec('BEGIN IMMEDIATE');
    for (const { workId, origin, receipts } of upgrades) {
      if (origin === localOrigin(root, workId)) recordStSource(db, workId, origin, receipts);
    }
    db.exec('COMMIT');
  }, false);
  if (!moved.size) return [];
  const folder = pathAt(root, 'native/st-shell-sessions');
  for (const name of existsSync(folder) ? readdirSync(folder) : []) {
    if (!name.endsWith('.json')) continue;
    const relative = 'native/st-shell-sessions/' + name;
    try {
      const save = json(pathAt(root, relative));
      const row = moved.get(save?.scope?.workId);
      if (!row || binding(save)?.origin !== row.origin || session(save.scope.sessionId) !== relative) continue;
      validateStChat(save.nativeSave, save.scope);
      row.saves.push(relative);
      row.watched.push(relative);
    } catch (error) {
      if (!unreadableEntry(error)) throw error;
    }
  }
  // A source index alone does not prove that an attempted save or edit committed.
  return [...moved.values()].filter(row => row.db || row.draft || row.saves.length);
}

function scan(parts, run, { writable = false, beforeImage = false } = {}) {
  const groups = new Map();
  // A damaged destination file can still be preserved byte-for-byte for undo.
  // It is not evidence for a new binding. Incoming data is always parsed strictly.
  function readRecord(file) {
    try { return json(file); }
    catch (error) {
      if (beforeImage && error instanceof SyntaxError) return null;
      throw error;
    }
  }
  function group(workId) {
    stFilename(workId);
    if (!groups.has(workId)) groups.set(workId, { workId, saves: [] });
    return groups.get(workId);
  }
  for (const [name, path] of parts) {
    if (!path) continue;
    if (/^native\/st-shell-sessions\/[^/]+\.json$/.test(name)) {
      const save = readRecord(path);
      if (binding(save) !== undefined) {
        requireThat(name === session(save.scope?.sessionId), 'WORK');
        group(save.scope.workId).saves.push(name);
      }
    } else if (/^rph-0\.2\/workshop\/drafts\/sillytavern\/[^/]+\/working-copy\.json$/.test(name)) {
      const row = readRecord(path);
      if (row?.stOrigin !== undefined) {
        requireThat(row.scope?.runtimeId === 'sillytavern' && name === draft(row.scope.workId), 'WORK');
        group(row.scope.workId).draftOrigin = row.stOrigin;
      }
    }
  }
  const read = db => {
    if (db) for (const { workId, origin } of db.prepare('SELECT DISTINCT workId, origin FROM definitions').iterate()) {
      const g = group(workId);
      requireThat(g.dbOrigin === undefined, 'WORK');
      g.dbOrigin = origin;
    }
    return run(groups, db);
  };
  return parts.get(database) ? withDb(parts.get(database), read, !writable) : read();
}

// The container already checked each file. Cross-reference the same receipts so that
// substituting a different PNG or retained import cannot silently retarget a save.
export function describeStLibrary(root, parts, files, incoming, dir) {
  requireThat(incoming === undefined || Array.isArray(incoming), 'WORK');
  const byName = new Map(files.map(f => [f.name, f.sha256]));
  const expected = new Map(incoming?.map(row => [row.workId, row.origin]));
  const result = scan(parts, (groups, db) => Array.from(groups.values(), ({ workId, saves, dbOrigin, draftOrigin }) => {
    const source = sources(workId), sessions = saves.map(name => json(parts.get(name)));
    const origin = incoming ? expected.get(workId) :
      legacyStageSource(root, workId, sessions, byName.get(source.native))?.origin ?? localOrigin(root, workId);
    requireThat(origin && (dbOrigin === undefined || dbOrigin === origin) && (draftOrigin === undefined || draftOrigin === origin), 'WORK');
    const stamps = JSON.parse(origin);
    const receipts = Object.entries(source).map(([key, name]) => {
      const value = name && byName.get(name);
      requireThat(Boolean(value) === Boolean(stamps[key]) && (key === 'published' || !name || value), 'WORK');
      return value ?? null;
    });
    const collected = collectStDefinitions({ db, workId, origin, sessions });
    const { head, bindings } = collected.manifest;
    if (incoming && head) {
      const restored = restoreStDefinitions({ db, workId, origin, ...collected });
      // Pin an old original to V0 only in the isolated restoration, never in the source library.
      for (const [i, save] of restored.sessions.entries()) {
        if (binding(sessions[i]).origin === undefined) continue;
        const file = join(dir, randomUUID()); write(file, save); parts.set(saves[i], file);
      }
    }
    return { workId, origin, head, bindings, receipts, draft: draftOrigin !== undefined };
  }), { writable: Boolean(incoming) });
  if (incoming) requireThat(equal(result, incoming), 'WORK');
  return result;
}

// A rescue snapshot keeps the exact old data, even when restoring over an already
// stale library. Only bindings that matched before the operation may follow a rename.
export function localBindings(root, parts) {
  if (parts.has(database)) for (const suffix of ['-wal', '-journal', '-shm']) {
    const path = pathAt(root, database + suffix);
    requireThat(!existsSync(path), 'BUSY');
  }
  return scan(parts, groups => {
    const result = [];
    for (const { workId, saves, dbOrigin, draftOrigin } of groups.values()) {
      const origin = localOrigin(root, workId);
      if (!origin) continue;
      const ids = saves.filter(name => binding(json(parts.get(name))).origin === origin);
      if (dbOrigin === origin || draftOrigin === origin || ids.length)
        result.push({ workId, origin, db: dbOrigin === origin, sourceOnly: dbOrigin === undefined && !!parts.get(database),
          draft: draftOrigin === origin, saves: ids, watched: saves });
    }
    return result;
  }, { beforeImage: true });
}

export function incomingBindings(proofs, parts) {
  return proofs.map(({ workId, origin, head, bindings, draft }) => {
    const watched = bindings.map(row => session(row.sessionId));
    return { workId, origin, db: !!head, sourceOnly: !head && !!parts.get(database), draft, saves: head ? [] : watched, watched };
  });
}

export function bindingFiles(plan) {
  const names = new Set();
  for (const row of plan) {
    if (row.db || row.sourceOnly) names.add(database);
    if (row.draft) names.add(draft(row.workId));
    for (const name of row.watched) names.add(name);
  }
  return names;
}

// An unchanged PNG is not otherwise in the snapshot. A new branch, new draft or
// replacement of that PNG must still prevent undo from retargeting a live save.
export function stRollbackGuard(root, workIds) {
  const folder = pathAt(root, 'native/st-shell-sessions');
  return { workIds, origins: workIds.map(id => localOrigin(root, id)),
    drafts: workIds.map(id => existsSync(pathAt(root, draft(id)))), database: existsSync(pathAt(root, database)),
    saves: existsSync(folder) ? readdirSync(folder).filter(name => name.endsWith('.json')).sort() : [] };
}

// Match the shell's leading branch record (st-history.mjs), not a marker inside
// a message or a variable. The normal path never parses the message array.
function leadingBranch(file, block) {
  const fd = openSync(file, 'r');
  try {
    const text = block.toString('utf8', 0, readSync(fd, block, 0, block.length, 0));
    const records = text.search(/,\s*"records"\s*:/);
    if (records < 0) return null;
    const marker = /^,\s*"records"\s*:\s*\[\s*\{\s*"rph_branch"\s*:\s*\{[^{}]*\}/.exec(text.slice(records));
    if (!marker) return null;
    return JSON.parse(text.slice(0, records + marker[0].length) + '}]}}');
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  } finally { closeSync(fd); }
}

function saveHeader(file, name, block) {
  try {
    const prefix = leadingBranch(file, block);
    const { format, scope, nativeSave } = prefix ?? json(file) ?? {};
    if (format !== 'portable-game-session/v1' || scope?.runtimeId !== 'sillytavern' ||
        typeof scope.workspaceId !== 'string' || !scope.workspaceId.trim() ||
        stFilename(scope.sessionId) + '.json' !== name || scope.branchId !== scope.sessionId ||
        nativeSave?.workId !== stFilename(scope.workId) ||
        nativeSave.sessionId !== scope.sessionId || nativeSave.runtimeId !== scope.runtimeId) return null;
    // Before the branch header was introduced, or when the scope itself fills
    // the block, verify the complete typed save once under the offline lock.
    if (!prefix) validateStChat(nativeSave, scope);
    const header = nativeSave.records?.[0];
    const meta = prefix ? header?.rph_branch : header?.chat_metadata?.rph_st_shell;
    if (!Number.isSafeInteger(meta?.revision) || meta.revision < 0) return null;
    const parent = meta.forkOrigin?.sourceSessionId ?? meta.parentSessionId ?? null;
    return { workId: scope.workId, parentSessionId: parent === null ? null : stFilename(parent), revision: meta.revision };
  } catch (error) {
    if (error instanceof SyntaxError || error.code === 'BACKUP_STRUCTURE') return null;
    throw error;
  }
}

function undoState(root, workIds, parents, single, retainedSt) {
  const works = new Set(workIds.map(stFilename)), targets = new Set(parents.map(stFilename));
  const saves = [], block = Buffer.alloc(4096), folder = pathAt(root, 'native/st-shell-sessions');
  // An interrupted request may be the only new progress. Undo must not remove
  // the session needed to recover it, even when the chat bytes never changed.
  const replies = [];
  let preserved = 0;
  for (const name of existsSync(folder) ? readdirSync(folder).sort() : []) {
    if (name.endsWith('.reply') && targets.has(name.slice(0, -'.reply'.length))) {
      replies.push([name, fileHash(pathAt(root, 'native/st-shell-sessions/' + name))]);
    }
    if (!name.endsWith('.json') || name.startsWith('.')) continue;
    const relative = 'native/st-shell-sessions/' + name;
    const file = pathAt(root, relative);
    if (retainedSt?.has(relative)) {
      const retained = fileHash(file);
      requireThat(retained === retainedSt.get(relative), 'STALE');
      saves.push([name, { retained }]);
      preserved++;
      continue;
    }
    const header = saveHeader(file, name, block);
    if (!header || works.has(header.workId) || targets.has(header.parentSessionId)) saves.push([name, header]);
  }
  requireThat(preserved === (retainedSt?.size ?? 0), 'STALE');
  // A different work's first adoption can create the shared database. Its mere
  // existence is not a dependency of the restored PNG.
  const defined = [], file = pathAt(root, database);
  if (works.size && existsSync(file)) {
    for (const suffix of ['-wal', '-shm', '-journal']) pathAt(root, database + suffix);
    withDb(file, db => {
      const head = db.prepare('SELECT version FROM definitions WHERE workId=? ORDER BY revision DESC LIMIT 1');
      for (const id of works) {
        const row = head.get(id);
        if (row) defined.push([id, row.version]);
      }
    });
  }
  return { workIds, parents, single, saves, defined, ...(replies.length && { replies }),
    origins: workIds.map(id => localOrigin(root, id)),
    drafts: workIds.map(id => existsSync(pathAt(root, draft(id)))),
    singleOrigin: single === null ? null : localOrigin(root, stFilename(single)) };
}

export function captureStUndo(root, rows, boundIds, session, retainedSt) {
  const works = new Set(boundIds), parents = new Set();
  const single = session?.runtimeId === 'sillytavern' ? session.workId : null;
  if (single !== null) {
    for (const id of session.sessionIds) parents.add(id);
    if (rows.some(row => row.name === database)) works.add(single);
  }
  for (const { name } of rows) {
    const card = /^native\/sillytavern\/characters\/([^/]+\.(?:png|json))$/i.exec(name);
    const published = /^rph-0\.2\/workshop\/cards\/([^/]+\.(?:png|json))\/working-copy\.json$/i.exec(name);
    const retained = /^rph-0\.2\/card-imports\/([a-f0-9-]{36})\/draft\.json$/.exec(name);
    const save = /^native\/st-shell-sessions\/([^/]+)\.json$/.exec(name);
    if (card) works.add(card[1]);
    if (published) works.add(published[1]);
    if (retained) works.add('import-' + retained[1] + '.png');
    if (save) parents.add(save[1]);
  }
  if (!works.size && !parents.size && single === null) return;
  return undoState(root, [...works].sort(), [...parents].sort(), single, retainedSt);
}

export function assertStUndo(root, evidence) {
  try {
    const { workIds, parents, single } = evidence;
    const retainedSt = new Map();
    for (const [name, header] of evidence.saves) {
      if (header?.retained) retainedSt.set('native/st-shell-sessions/' + name, header.retained);
    }
    const current = undoState(root, workIds, parents, single, retainedSt);
    // A damaged before-image may be restored, but cannot prove a future undo safe.
    requireThat(current.saves.every(([, header]) => header) && equal(evidence, current), 'STALE');
    return retainedSt;
  } catch { requireThat(false, 'STALE'); }
}

export function rebindStLibrary(root, dir, plan) {
  const changes = new Map(), revisions = [];
  const emit = (name, value) => {
    const previous = statSync(pathAt(root, name));
    const file = join(dir, randomUUID());
    write(file, value);
    utimesSync(file, previous.atimeMs / 1000, previous.mtimeMs / 1000);
    changes.set(name, file);
  };
  for (const { workId, origin, next: verified, db, sourceOnly, draft: hasDraft, saves } of plan) {
    const next = localOrigin(root, workId);
    requireThat(next, 'WORK');
    if (verified) requireThat(verified === next, 'STALE');
    if (origin === next) continue;
    if (db || sourceOnly) revisions.push({ workId, origin, next, sourceOnly });
    if (hasDraft) {
      const name = draft(workId), row = json(pathAt(root, name));
      requireThat(row.stOrigin === origin, 'STALE');
      emit(name, { ...row, stOrigin: next });
    }
    for (const name of saves) {
      const save = json(pathAt(root, name));
      requireThat(save.scope.workId === workId && name === session(save.scope.sessionId) && binding(save)?.origin === origin, 'STALE');
      binding(save).origin = next;
      save.nativeSave.jsonl = save.nativeSave.records.map(row => JSON.stringify(row)).join('\n') + '\n';
      emit(name, save);
    }
  }
  if (revisions.length) {
    const file = join(dir, randomUUID());
    cloneDb(pathAt(root, database), file);
    withDb(file, db => {
      const update = db.prepare('UPDATE definitions SET origin=? WHERE workId=? AND origin=?');
      const times = db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='definition_times'").get()
        && db.prepare('UPDATE definition_times SET origin=? WHERE workId=? AND origin=?');
      const defined = db.prepare('SELECT 1 FROM definitions WHERE workId=?');
      for (const { workId, origin, next, sourceOnly } of revisions) {
        if (sourceOnly) requireThat(!defined.get(workId), 'STALE');
        else {
          requireThat(update.run(next, workId, origin).changes, 'STALE');
          times?.run(next, workId, origin);
        }
        recordStSource(db, workId, next, receiptsAt(root, workId));
        requireThat(localOrigin(root, workId) === next, 'STALE');
      }
    }, false);
    changes.set(database, file);
  }
  return changes;
}

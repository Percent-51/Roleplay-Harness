import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { mkdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { openSqlite } from '../storage-port/sqlite-file.mjs';
import { collectStDefinitions, restoreStDefinitions, ensureStDefinitions } from './st-definition-transfer.mjs';
import { recordStSource, stSourceReceipts } from './st-definition-source.mjs';
import { hostError } from './batch1-02-host-support.mjs';
import { checkedPath, leaf } from './rph-0.2-real-host-files.mjs';
import { importOriginalCardJson } from './rph-0.2-card-codec.mjs';
import { createCardWorkingCopy02, createPublishedStCards02, stPlaySourceVersion } from './rph-0.2-card-working-copy.mjs';

function stale() { throw hostError('NATIVE_EDIT_CONFLICT', '作品底本或正式修订已变化，请重新读取'); }
const scope = workId => ({ runtimeId: 'sillytavern', workId: leaf(workId) });
const head = 'FROM definitions WHERE workId=? ORDER BY revision DESC LIMIT 1';
const definition = ({ card, preset }) => ({ card: importOriginalCardJson(card), ...(preset !== undefined && { preset }) });

export function createStDefinitionStore({ persistenceRoot, charactersRoot, readOriginal, trackOriginalSources = false }) {
  const directory = join(persistenceRoot, 'workshop');
  const file = join(directory, 'st-definitions.sqlite');
  const published = createPublishedStCards02({ persistenceRoot, readOriginal });
  const drafts = createCardWorkingCopy02({ persistenceRoot, storageDirectory: join('drafts', 'sillytavern') });
  const stamp = async workId => JSON.stringify(await stPlaySourceVersion({ persistenceRoot, charactersRoot, workId }));
  async function access(write, fn, absent) {
    for (const suffix of ['', '-journal', '-wal', '-shm']) await checkedPath(file + suffix);
    if (write) await mkdir(directory, { recursive: true });
    else {
      try { await stat(file); }
      catch (error) { if (error.code === 'ENOENT') return absent?.(); throw error; }
    }
    const db = openSqlite(file, { readOnly: !write });
    try {
      db.exec('PRAGMA busy_timeout=2000');
      if (write) ensureStDefinitions(db);
      return fn(db);
    } finally { db.close(); }
  }
  async function legacy(workId) {
    const sourceRevision = await stamp(workId);
    const source = await published.read(scope(workId), { includePng: false });
    if (sourceRevision !== await stamp(workId)) stale();
    return { ...definition(source), sourceRevision, version: null, revision: 0 };
  }
  // The first durable reference may be a save or a draft, long before first adoption.
  // Never replace a proof left by a different source, or infer an edition from a receipt.
  async function rememberOriginal(workId, origin) {
    leaf(workId);
    const known = db => db.prepare('SELECT 1 FROM definitions WHERE workId=?').get(workId)
      || db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='definition_sources'").get()
        && db.prepare('SELECT 1 FROM definition_sources WHERE workId=?').get(workId);
    if (await access(false, known) || origin !== await stamp(workId)) return;
    const receipts = stSourceReceipts({ charactersRoot, persistenceRoot, workId });
    if (origin !== await stamp(workId)) stale();
    return access(true, db => {
      db.exec('BEGIN IMMEDIATE');
      if (!known(db)) recordStSource(db, workId, origin, receipts);
      db.exec('COMMIT');
    });
  }
  return Object.freeze({
    ...(trackOriginalSources && { rememberOriginal }),
    // Older and restored heads need not have a timestamp. Never infer the active card from the clock.
    async listHeads() {
      return access(false, db => {
        const timed = db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='definition_times'").get();
        const rows = db.prepare(`SELECT d.workId, d.version, d.origin, ${timed ? 't.updatedAt' : 'NULL AS updatedAt'}
          FROM definitions d ${timed ? 'LEFT JOIN definition_times t ON d.workId=t.workId AND d.version=t.version AND d.origin=t.origin' : ''}
          WHERE d.revision=(SELECT MAX(revision) FROM definitions WHERE workId=d.workId)`).all();
        return new Map(rows.map(row => [row.workId, row]));
      }, () => new Map());
    },
    async listUpdateTimes() {
      const result = new Map();
      for (const [workId, { updatedAt, origin }] of await this.listHeads()) {
        if (updatedAt) result.set(workId, { workId, updatedAt, origin });
      }
      return result;
    },
    async collect({ workId, sessions }) {
      const origin = await stamp(leaf(workId));
      const collect = db => collectStDefinitions({ db, origin, workId, sessions });
      const result = await access(false, collect, collect);
      if (origin !== await stamp(workId)) stale();
      return result;
    },
    async restore({ workId, sessions, manifest }) {
      const origin = await stamp(leaf(workId));
      return access(true, db => restoreStDefinitions({ db, origin, workId, sessions, manifest }));
    },
    async versionFor(workId, origin) {
      leaf(workId);
      return access(false, db => {
        const row = origin === undefined ? db.prepare('SELECT version, origin ' + head).get(workId)
          : db.prepare('SELECT version, origin FROM definitions WHERE workId=? AND revision=0').get(workId);
        if (row && origin !== undefined && row.origin !== origin) stale();
        return row?.version;
      });
    },
    async read(workId, version) {
      leaf(workId);
      const row = await access(false, db => version === undefined
        ? db.prepare('SELECT revision, version, draftRevision, origin, body ' + head).get(workId)
        : db.prepare('SELECT revision, version, draftRevision, origin, body FROM definitions WHERE workId=? AND version=?').get(workId, version));
      if (!row) {
        if (version === undefined) return legacy(workId);
        throw hostError('PLAY_WORK_VERSION_MISSING', '该作品没有保留指定版本');
      }
      const { body, origin, ...meta } = row;
      if (version === undefined && origin !== await stamp(workId)) stale();
      return { ...JSON.parse(body), ...meta, sourceRevision: row.version };
    },
    async adopt(input) {
      const source = await this.read(input.workId);
      if (source.revision !== input.expectedSourceRevision) stale();
      return this.commit({ workId: input.workId, expectedRevision: input.expectedRevision,
        expectedSourceRevision: source.sourceRevision }, true);
    },
    async commit({ workId, expectedSourceRevision, expectedRevision }, requireBinding = false) {
      const target = scope(workId);
      const origin = await stamp(workId);
      const first = expectedSourceRevision === origin;
      const original = first ? await legacy(workId) : null;
      if (first && original.sourceRevision !== origin) stale();
      const draft = await drafts.readStored(target);
      if (!draft || draft.revision !== expectedRevision)
        throw hostError('WORKSHOP_COPY_STALE', '请重新核对已保存的草稿修订');
      if ((requireBinding || draft.stOrigin !== undefined) && draft.stOrigin !== origin) stale();
      const next = definition(draft);
      const receipts = first && stSourceReceipts({ charactersRoot, persistenceRoot, workId });
      if (origin !== await stamp(workId)) stale();
      return access(true, db => {
        db.exec('BEGIN IMMEDIATE');
        const current = db.prepare('SELECT revision, version, draftRevision, origin, body ' + head).get(workId);
        if (current ? current.version !== expectedSourceRevision || current.origin !== origin : !first) stale();
        if (current && draft.revision <= current.draftRevision)
          throw hostError('WORKSHOP_COPY_STALE', '此修订已采用，请核对正式版本');
        const insert = db.prepare('INSERT INTO definitions (workId, revision, version, origin, draftRevision, body) VALUES (?,?,?,?,?,?)');
        const previousVersion = current?.version ?? randomUUID();
        const previous = current ? JSON.parse(current.body) : definition(original);
        // A first page-only patch after a transfer has no local preset. The
        // adoption API keeps the preset of the edition just verified above.
        if (requireBinding && next.preset === undefined && previous.preset !== undefined) next.preset = previous.preset;
        if (!current) {
          insert.run(workId, 0, previousVersion, origin, null, JSON.stringify(previous));
          recordStSource(db, workId, origin, receipts);
        }
        const revision = (current?.revision ?? 0) + 1, version = randomUUID();
        insert.run(workId, revision, version, origin, draft.revision, JSON.stringify(next));
        db.exec(`CREATE TABLE IF NOT EXISTS definition_times (
          workId TEXT PRIMARY KEY, version TEXT NOT NULL, origin TEXT NOT NULL, updatedAt TEXT NOT NULL)`);
        if (!isDeepStrictEqual(previous, next)) {
          db.prepare('INSERT OR REPLACE INTO definition_times (workId, version, origin, updatedAt) VALUES (?,?,?,?)')
            .run(workId, version, origin, new Date().toISOString());
        } else if (current) {
          db.prepare('UPDATE definition_times SET version=? WHERE workId=? AND version=? AND origin=?')
            .run(version, workId, previousVersion, origin);
        }
        db.exec('COMMIT');
        return { workId, previousVersion, version, revision, draftRevision: draft.revision };
      });
    },
  });
}

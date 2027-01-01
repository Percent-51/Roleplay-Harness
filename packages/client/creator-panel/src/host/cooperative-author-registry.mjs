import { randomUUID } from 'node:crypto';
import { join, isAbsolute } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { DatabaseSync } from 'node:sqlite';
import { copy } from '../../../../cooperative-rp-runtime/protocol.mjs';

const runtimeId = 'cooperative-rp-runtime';
const plainId = value => typeof value === 'string' && value.length > 0 && value.trim() === value;
const fail = (code, message, statusCode) => { throw Object.assign(new Error(message), { code, publicMessage: message, statusCode }); };
const target = row => ({ runtimeId, workId: row.workId, sessionId: row.sessionId, intent: 'resume' });
const columns = 'confirmation_id AS confirmationId, owner_id AS ownerId, work_id AS workId, version, export_text AS exportText, session_id AS sessionId, program_binding AS programBindingText, published_at AS publishedAt';
const bindingOf = row => row.programBindingText === null ? undefined : JSON.parse(row.programBindingText);

/** 原 publication 表就地迁移；prepareInstance 同步准备，提交后由原 owner 公开。 */
export function openCooperativeAuthorRegistry({ dataRoot, reservedWorkIds = [] }) {
  if (!isAbsolute(dataRoot) || !Array.isArray(reservedWorkIds) || !reservedWorkIds.every(plainId))
    throw new TypeError('author registry requires trusted dataRoot and reserved work IDs');
  const reserved = new Set(reservedWorkIds), db = new DatabaseSync(join(dataRoot, 'author-publications.sqlite'));
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS author_publications (
      confirmation_id TEXT PRIMARY KEY NOT NULL, owner_id TEXT NOT NULL,
      work_id TEXT NOT NULL, version TEXT NOT NULL, export_text TEXT NOT NULL,
      session_id TEXT NOT NULL UNIQUE, program_binding TEXT, published_at TEXT, UNIQUE (work_id, version)
    ) STRICT`);
    if (!db.prepare('PRAGMA table_info(author_publications)').all().some(row => row.name === 'program_binding'))
      db.exec('ALTER TABLE author_publications ADD COLUMN program_binding TEXT');
    // Existing records deliberately remain NULL; only new successful inserts get a time.
    if (!db.prepare('PRAGMA table_info(author_publications)').all().some(row => row.name === 'published_at'))
      db.exec('ALTER TABLE author_publications ADD COLUMN published_at TEXT');
    db.exec('CREATE TABLE IF NOT EXISTS author_work_availability (work_id TEXT PRIMARY KEY NOT NULL, listed INTEGER NOT NULL CHECK(listed IN (0,1))) STRICT');
    const prior = db.prepare(`SELECT ${columns} FROM author_publications WHERE confirmation_id = ?`);
    const versionRow = db.prepare(`SELECT ${columns} FROM author_publications WHERE work_id = ? AND version = ?`);
    const workOwner = db.prepare('SELECT owner_id AS ownerId FROM author_publications WHERE work_id = ? LIMIT 1');
    const availability = db.prepare('SELECT listed FROM author_work_availability WHERE work_id = ?');
    const setAvailability = db.prepare('INSERT INTO author_work_availability (work_id,listed) VALUES (?,?) ON CONFLICT(work_id) DO UPDATE SET listed=excluded.listed');
    const all = db.prepare(`SELECT ${columns} FROM author_publications ORDER BY rowid`);
    const insert = db.prepare('INSERT INTO author_publications (confirmation_id,owner_id,work_id,version,export_text,session_id,program_binding,published_at) VALUES (?,?,?,?,?,?,?,?)');
    const validateId = (ownerId, id) => {
      if (!plainId(ownerId) || !plainId(id)) throw new TypeError('trusted owner and exact identifier required');
    };
    const assertCanWrite = (ownerId, workId) => {
      validateId(ownerId, workId);
      const found = workOwner.get(workId);
      if (reserved.has(workId) || (found && found.ownerId !== ownerId))
        fail('COOPERATIVE_AUTHOR_WORK_FORBIDDEN', '不能修改这个作品。', 403);
    };
    return Object.freeze({
      confirmed(ownerId, confirmationId) {
        validateId(ownerId, confirmationId);
        const row = prior.get(confirmationId);
        return row?.ownerId === ownerId ? target(row) : null;
      },
      assertCanWrite,
      hasWork(workId) { return Boolean(workOwner.get(workId)); },
      isListed(workId) { return availability.get(workId)?.listed !== 0; },
      assertListed(workId) {
        if (!plainId(workId)) throw new TypeError('exact work identifier required');
        if (availability.get(workId)?.listed === 0) fail('WORKSHOP_WORK_DELISTED', '该作品已下架，不能新开；已有存档仍可继续。', 409);
      },
      setAvailability({ ownerId, workId, state }) {
        assertCanWrite(ownerId, workId);
        if (!workOwner.get(workId)) fail('COOPERATIVE_AUTHOR_BASE_NOT_FOUND', '没有找到已发布作品。', 404);
        if (!['listed', 'delisted'].includes(state)) throw new TypeError('exact availability state required');
        setAvailability.run(workId, state === 'listed' ? 1 : 0);
        return { workId, listed: state === 'listed', state };
      },
      readBase(ownerId, workId, version) {
        validateId(ownerId, workId);
        if (!plainId(version)) throw new TypeError('exact base version required');
        assertCanWrite(ownerId, workId);
        const row = versionRow.get(workId, version);
        if (!row) fail('COOPERATIVE_AUTHOR_BASE_NOT_FOUND', '没有找到这个作品的准确旧版。', 404);
        return JSON.parse(row.exportText);
      },
      listPublished() {
        return all.all().map(row => {
          const { programBindingText, ...value } = row;
          return { ...value, ...(programBindingText === null ? {} : { programBinding: bindingOf(row) }) };
        });
      },
      publish({ ownerId, confirmationId, workId, version, exportText, programBinding }, prepareInstance) {
        validateId(ownerId, confirmationId);
        if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/u.test(workId ?? '') || !plainId(workId) || !plainId(version)
            || typeof exportText !== 'string' || typeof prepareInstance !== 'function')
          throw new TypeError('trusted confirmed export and instance preparation required');
        const work = JSON.parse(exportText), binding = programBinding === undefined ? undefined : copy(programBinding);
        if (work.id !== workId || work.version !== version) throw new TypeError('confirmed export identity mismatch');
        db.exec('BEGIN IMMEDIATE');
        try {
          assertCanWrite(ownerId, workId);
          const previous = prior.get(confirmationId);
          if (previous) {
            if (previous.ownerId !== ownerId || previous.workId !== workId || previous.version !== version || previous.exportText !== exportText
                || !isDeepStrictEqual(bindingOf(previous), binding))
              fail('COOPERATIVE_AUTHOR_CONFIRMATION_CHANGED', '这次确认不对应所选作品版本，请重开预览。', 409);
            db.exec('COMMIT');
            return target(previous);
          }
          if (versionRow.get(workId, version)) fail('COOPERATIVE_AUTHOR_VERSION_EXISTS', '这个作品版本已经发布，请使用新版号。', 409);
          const sessionId = `author-trial-${randomUUID()}`;
          if (prepareInstance({ work, instanceId: sessionId }) !== undefined) throw new TypeError('prepareInstance must complete synchronously');
          insert.run(confirmationId, ownerId, workId, version, exportText, sessionId, binding === undefined ? null : JSON.stringify(binding), new Date().toISOString());
          db.exec('COMMIT');
          return target({ workId, sessionId });
        } catch (error) {
          if (db.isTransaction) db.exec('ROLLBACK');
          throw error;
        }
      },
      close() { db.close(); },
    });
  } catch (error) { db.close(); throw error; }
}

import { openSqlite } from '../storage-port/sqlite-file.mjs';
import { join } from 'node:path';
import { stat } from 'node:fs/promises';
import { fields, hostError, required } from './batch1-02-host-support.mjs';
import { checkedPath } from './rph-0.2-real-host-files.mjs';

export const inlineWorkCovers = (runtimeId, count, includeCover = true) =>
  !['sillytavern', 'agent-tavern'].includes(runtimeId) || (includeCover && count <= 40);

// A library cover belongs to a runtime/work pair, never to a source PNG or save.
export function createWorkCovers({ root, generateCover, assertWork, assertAccess }) {
  const file = join(root, 'work-covers.sqlite');
  async function access(write, run) {
    let db;
    try {
      await checkedPath(file);
      if (!write) {
        try { await stat(file); }
        catch (error) { if (error.code === 'ENOENT') return; throw error; }
      }
      db = openSqlite(file, { readOnly: !write });
      if (write) db.exec(`CREATE TABLE IF NOT EXISTS covers (
        runtime TEXT, work TEXT, revision INTEGER NOT NULL, url TEXT NOT NULL, PRIMARY KEY(runtime,work))`);
      return run(db);
    } catch {
      throw hostError('MEDIA_COVER_STORAGE', '无法读写作品封面，请检查数据目录与剩余空间');
    } finally { db?.close(); }
  }
  return {
    async generate(input) {
      fields(input, ['runtimeId','workId','prompt','style','resolution','aspectRatio'], 'MEDIA_INPUT_INVALID');
      const { runtimeId, workId, ...options } = input;
      const target = { runtimeId: required(runtimeId,'runtimeId'), workId: required(workId,'workId') };
      assertAccess('workshop', target);
      await assertWork(target);
      const before = await access(false, db => db.prepare('SELECT revision FROM covers WHERE runtime=? AND work=?').get(runtimeId,workId));
      const coverUrl = await generateCover(options);
      assertAccess('workshop', target);
      await assertWork(target);
      const revision = (before?.revision ?? 0) + 1;
      const result = await access(true, db => before
        ? db.prepare('UPDATE covers SET url=?, revision=? WHERE runtime=? AND work=? AND revision=?').run(coverUrl,revision,runtimeId,workId,before.revision)
        : db.prepare('INSERT INTO covers VALUES(?,?,?,?) ON CONFLICT(runtime,work) DO NOTHING').run(runtimeId,workId,revision,coverUrl));
      if (!result.changes) throw hostError('MEDIA_COVER_STALE', '生成期间封面已更新，请刷新作品库');
      return { ...target, coverUrl, revision };
    },
    async project(runtimeId, rows) {
      if (!rows.length) return rows;
      return (await access(false, db => {
        const lookup = db.prepare('SELECT url FROM covers WHERE runtime=? AND work=?');
        return rows.map(row => {
          const cover = lookup.get(row.runtimeId ?? runtimeId, row.workId);
          return cover ? { ...row, coverUrl: cover.url } : row;
        });
      })) ?? rows;
    },
  };
}

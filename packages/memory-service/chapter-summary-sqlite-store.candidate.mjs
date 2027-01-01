import { memoryError } from './index.mjs';

/** Internal record backend for a checkpoint slot. The native owner supplies
 * and closes its existing SQLite handle; this code never opens a database. */
export function createChapterSummarySqliteStore(db) {
  if (typeof db?.prepare !== 'function' || typeof db?.exec !== 'function') {
    throw memoryError('MEMORY_CONTROL_BINDING', '章节摘要需要本端现有的记忆 SQLite 连接');
  }
  const exists = () => !!db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'chapter_summary_publications'").get();
  return Object.freeze({
    get(key) {
      if (!exists()) return undefined;
      const row = db.prepare('SELECT record FROM chapter_summary_publications WHERE publication_key = ?').get(key);
      if (!row) return undefined;
      try { return JSON.parse(row.record); }
      catch (cause) {
        throw Object.assign(memoryError('MEMORY_CHAPTER_SUMMARY_PUBLICATION', '已发布章节摘要记录无法解析'), { cause });
      }
    },
    replace(key, record) {
      const json = JSON.stringify(record);
      if (!exists()) db.exec('CREATE TABLE IF NOT EXISTS chapter_summary_publications(publication_key TEXT PRIMARY KEY NOT NULL, record TEXT NOT NULL)');
      db.prepare(`INSERT INTO chapter_summary_publications(publication_key, record) VALUES (?, ?)
        ON CONFLICT(publication_key) DO UPDATE SET record = excluded.record`).run(key, json);
    },
    remove(key) {
      if (exists()) db.prepare('DELETE FROM chapter_summary_publications WHERE publication_key = ?').run(key);
    },
  });
}

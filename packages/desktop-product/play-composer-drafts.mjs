// SPDX-License-Identifier: AGPL-3.0
import { existsSync } from 'node:fs';
import { openSqlite } from '../storage-port/sqlite-file.mjs';
import { memoryV2ScopeKey } from '../memory-service/v2/scope.mjs';
import { normalizePlayDraft } from '../client/runtime-shell/play-drafts.mjs';
import { checkedPath } from './rph-0.2-real-host-files.mjs';
import { fields, hostError } from './batch1-02-host-support.mjs';

// This file lives beside, not inside, the transferable product domains. Never
// attach the input to an archive snapshot: panels and model consumers see it.
export function createPlayComposerStore({ file, targetFor }) {
  let db;
  const stale = () => hostError('PLAY_DRAFT_STALE', '输入稿已在别处更改，请保留本页文字并重新打开原档核对。');
  const keyFor = ({ bindingId, openingId }) => {
    const target = targetFor(bindingId);
    if (openingId !== target.openingId) throw hostError('PLAY_ARCHIVE_RETIRED', '开场已变更，请重新打开原档。');
    return JSON.stringify([memoryV2ScopeKey(target.scope), openingId]);
  };
  function open() {
    if (db) return db;
    const next = openSqlite(file);
    try {
      next.exec('CREATE TABLE IF NOT EXISTS composer (slot TEXT PRIMARY KEY, revision INTEGER NOT NULL, draft TEXT NOT NULL) STRICT');
      db = next;
      return db;
    } catch (error) { next.close(); throw error; }
  }
  async function invoke(method, input) {
    const write = method === 'write';
    if (!write && method !== 'read') throw hostError('HOST_02_INPUT', '不支持的输入稿操作');
    fields(input, write ? ['bindingId', 'openingId', 'expectedRevision', 'draft'] : ['bindingId', 'openingId']);
    const slot = keyFor(input);
    let text;
    if (write) {
      const revision = input.expectedRevision;
      if (!Number.isSafeInteger(revision) || revision < 0 || revision === Number.MAX_SAFE_INTEGER) throw stale();
      try { text = JSON.stringify(normalizePlayDraft(input.draft)); }
      catch { throw hostError('HOST_02_INPUT', '输入稿格式不符'); }
    }
    try {
      if (!db) {
        await checkedPath(file);
        if (slot !== keyFor(input)) throw stale();
        if (!write && !existsSync(file)) return { revision: 0, draft: null };
      }
      const store = open();
      const row = store.prepare('SELECT revision, draft FROM composer WHERE slot=?').get(slot);
      // Validate even on overwrite. Unreadable originals must remain intact.
      if (row && (!Number.isSafeInteger(row.revision) || row.revision < 1)) throw stale();
      const draft = row ? normalizePlayDraft(JSON.parse(row.draft)) : null;
      const revision = row?.revision ?? 0;
      if (!write) return { revision, draft };
      if (revision !== input.expectedRevision) throw stale();
      // Empty drafts retain their version, so a late first write cannot
      // resurrect a message after a clear or successful submission.
      const result = row
        ? store.prepare('UPDATE composer SET revision=revision+1, draft=? WHERE slot=? AND revision=?').run(text, slot, revision)
        : store.prepare('INSERT INTO composer(slot,revision,draft) VALUES(?,1,?) ON CONFLICT(slot) DO NOTHING').run(slot, text);
      if (result.changes !== 1) throw stale();
      return { revision: revision + 1 };
    } catch (error) {
      if (['PLAY_DRAFT_STALE', 'PLAY_ARCHIVE_RETIRED', 'HOST_02_ACCESS'].includes(error.code)) throw error;
      throw hostError('PLAY_DRAFT_STORAGE', '本机输入稿无法读写，请先复制文字，检查存储后重开原档。');
    }
  }
  return { invoke, close() { db?.close(); db = undefined; } };
}

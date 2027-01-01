import { openSqlite } from '../storage-port/sqlite-file.mjs';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { researchError, waitForSignal } from './ssrf.mjs';

export function createWebResearchCache({ dataRoot, filename = dataRoot ? join(dataRoot, 'web-research-plugin/cache.sqlite') : ':memory:',
  now = Date.now, ttlMs = 3_600_000 } = {}) {
  if (filename !== ':memory:') mkdirSync(dirname(filename), { recursive: true });
  const db = openSqlite(filename);
  db.exec('CREATE TABLE IF NOT EXISTS research_cache (key TEXT PRIMARY KEY, value TEXT NOT NULL, expires_at INTEGER NOT NULL); CREATE INDEX IF NOT EXISTS research_cache_expiry ON research_cache(expires_at);');
  const pending = new Map();
  const prune = () => db.prepare('DELETE FROM research_cache WHERE expires_at <= ?').run(now()).changes;
  const get = key => {
    prune();
    const row = db.prepare('SELECT value FROM research_cache WHERE key = ?').get(key);
    return row ? JSON.parse(row.value) : undefined;
  };
  const set = (key, value, duration = ttlMs) => {
    if (!Number.isSafeInteger(duration) || duration <= 0) throw researchError('WEB_CONFIG', '缓存 TTL 必须为正整数。');
    prune();
    db.prepare('INSERT INTO research_cache VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, expires_at=excluded.expires_at')
      .run(key, JSON.stringify(value), now() + duration);
  };
  let closed = false;
  return Object.freeze({ get, set, prune,
    async getOrLoad(key, loader, { ttlMs: duration = ttlMs, signal } = {}) {
      signal?.throwIfAborted();
      if (closed) throw researchError('WEB_CLOSED', '查资料服务已关闭。');
      const value = get(key);
      if (value !== undefined) return { value, cached: true };
      let entry = pending.get(key), joined = Boolean(entry);
      if (!entry) {
        const controller = new AbortController();
        entry = { controller, users: 0 };
        entry.promise = (async () => {
          const loaded = await waitForSignal(() => loader(controller.signal), controller.signal);
          controller.signal.throwIfAborted();
          if (!closed) set(key, loaded, duration);
          return loaded;
        })();
        pending.set(key, entry);
        entry.promise.finally(() => { if (pending.get(key) === entry) pending.delete(key); }).catch(() => {});
      }
      entry.users++;
      try { return { value: await waitForSignal(() => entry.promise, signal), cached: joined }; }
      finally {
        entry.users--;
        if (entry.users === 0 && pending.get(key) === entry) {
          pending.delete(key);
          entry.controller.abort(researchError('WEB_ABORTED', '查资料已取消。'));
        }
      }
    },
    close() {
      if (closed) return;
      closed = true;
      for (const entry of pending.values()) entry.controller.abort(researchError('WEB_CLOSED', '查资料服务已关闭。'));
      pending.clear(); db.close();
    },
  });
}

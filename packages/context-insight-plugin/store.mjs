import { openSqlite } from '../storage-port/sqlite-file.mjs';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { assertFields, assertString, DAY_MS, DEFAULT_SETTINGS, normalizeSettings } from './schema.mjs';

const SCOPE_WHERE = 'runtime_id = ? AND work_id = ? AND session_id = ? AND branch_id = ? AND scene = ?';
const scopeValues = scope => [scope.runtimeId, scope.workId, scope.sessionId, scope.branchId, scope.scene];
function decode(row) {
  if (!row) return null;
  const turn = JSON.parse(row.payload);
  // The old writer collapsed an absent cache count to zero. No old record
  // proves a miss; positive counts are unambiguous. Never rewrite the source.
  if (turn.cacheReported === undefined) {
    turn.cacheReported = turn.cachedTokens > 0;
    if (!turn.cacheReported) turn.cachedTokens = turn.cacheHitRate = null;
  }
  return { ...turn, id: row.id };
}

export function createContextInsightStore(options = {}) {
  assertFields(options, ['dataRoot', 'filename'], 'store options');
  if (options.dataRoot !== undefined) assertString(options.dataRoot, 'dataRoot');
  const filename = options.filename ?? (options.dataRoot
    ? join(options.dataRoot, 'context-insight-plugin', 'insight.sqlite') : ':memory:');
  assertString(filename, 'filename');
  if (filename !== ':memory:') mkdirSync(dirname(filename), { recursive: true });
  const db = openSqlite(filename);
  db.exec(`
    CREATE TABLE IF NOT EXISTS insight_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1), payload TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS insight_turns (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      runtime_id TEXT NOT NULL, work_id TEXT NOT NULL, session_id TEXT NOT NULL,
      branch_id TEXT NOT NULL, scene TEXT NOT NULL, model_id TEXT NOT NULL, role TEXT,
      recorded_at INTEGER NOT NULL, prompt_tokens INTEGER NOT NULL,
      cached_tokens INTEGER NOT NULL, completion_tokens INTEGER NOT NULL,
      payload TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS insight_turn_scope ON insight_turns
      (runtime_id, work_id, session_id, branch_id, scene, recorded_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS insight_turn_date ON insight_turns (recorded_at, runtime_id);
  `);
  db.prepare('INSERT OR IGNORE INTO insight_settings (id, payload) VALUES (1, ?)')
    .run(JSON.stringify(DEFAULT_SETTINGS));

  const transaction = action => {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = action();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  };
  const readSettings = () => normalizeSettings({}, JSON.parse(db.prepare('SELECT payload FROM insight_settings WHERE id = 1').get().payload));
  const prune = (now, retainDays) => db.prepare('DELETE FROM insight_turns WHERE recorded_at < ?')
    .run(now - retainDays * DAY_MS).changes;

  let closed = false;
  return Object.freeze({
    filename,
    readSettings,
    saveSettings(patch, now = Date.now()) {
      return transaction(() => {
        const settings = normalizeSettings(patch, readSettings());
        db.prepare('UPDATE insight_settings SET payload = ? WHERE id = 1').run(JSON.stringify(settings));
        prune(now, settings.retainDays);
        return settings;
      });
    },
    insertTurn(turn, now = Date.now()) {
      return transaction(() => {
        const settings = readSettings();
        if (!settings.enabled) return null;
        const result = db.prepare(`INSERT INTO insight_turns
          (runtime_id, work_id, session_id, branch_id, scene, model_id, role, recorded_at,
           prompt_tokens, cached_tokens, completion_tokens, payload)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .run(...scopeValues(turn.scope), turn.modelId, turn.role, turn.recordedAt,
            turn.promptTokens, turn.cachedTokens ?? 0, turn.completionTokens, JSON.stringify(turn));
        prune(now, settings.retainDays);
        return { ...turn, id: Number(result.lastInsertRowid) };
      });
    },
    readRecent(scope, limit = 20) {
      return db.prepare(`SELECT id, payload FROM insight_turns WHERE ${SCOPE_WHERE}
        ORDER BY recorded_at DESC, id DESC LIMIT ?`).all(...scopeValues(scope), limit).map(decode).reverse();
    },
    findLatestWriter(scope) {
      return decode(db.prepare(`SELECT id, payload FROM insight_turns WHERE ${SCOPE_WHERE}
        AND json_extract(payload, '$.atStage') = 'writer' ORDER BY recorded_at DESC, id DESC LIMIT 1`)
        .get(...scopeValues(scope)));
    },
    findPrevious(turn) {
      return decode(db.prepare(`SELECT id, payload FROM insight_turns WHERE ${SCOPE_WHERE}
        AND model_id = ? AND role IS ? AND (scene != 'at' OR json_extract(payload, '$.atStage') IS ?)
        AND (recorded_at < ? OR (recorded_at = ? AND id < ?))
        ORDER BY recorded_at DESC, id DESC LIMIT 1`)
        .get(...scopeValues(turn.scope), turn.modelId, turn.role, turn.atStage ?? null, turn.recordedAt, turn.recordedAt,
          turn.id ?? Number.MAX_SAFE_INTEGER));
    },
    readDailyBuckets(start, end, runtimeId) {
      const runtimeFilter = runtimeId === undefined ? '' : ' AND runtime_id = ?';
      const values = runtimeId === undefined ? [start, end] : [start, end, runtimeId];
      // The numeric column predates cacheReported and is NOT NULL. Only the
      // payload can distinguish a reported zero from its storage placeholder.
      return db.prepare(`WITH samples AS (
        SELECT recorded_at, scene, role, prompt_tokens, completion_tokens,
          CASE WHEN cached_tokens > 0 THEN cached_tokens
               WHEN json_extract(payload, '$.cacheReported') = 1 THEN 0 END AS measured_cache
        FROM insight_turns WHERE recorded_at >= ? AND recorded_at <= ?${runtimeFilter}
      ) SELECT strftime('%Y-%m-%d', recorded_at / 1000.0, 'unixepoch') AS day,
        scene, role, SUM(prompt_tokens) AS totalPromptTokens, SUM(measured_cache) AS totalCachedTokens,
        COUNT(measured_cache) AS cacheReportedCalls,
        SUM(CASE WHEN measured_cache IS NOT NULL THEN prompt_tokens ELSE 0 END) AS cacheMeasuredPromptTokens,
        SUM(completion_tokens) AS totalCompletionTokens, COUNT(*) AS turnCount,
        SUM(CASE WHEN measured_cache IS NOT NULL AND prompt_tokens > 0 THEN 1.0 * measured_cache / prompt_tokens ELSE 0 END) AS hitRateSum
        FROM samples
        GROUP BY day, scene, role ORDER BY day, scene, role`).all(...values);
    },
    close() {
      if (closed) return;
      db.close();
      closed = true;
    },
  });
}

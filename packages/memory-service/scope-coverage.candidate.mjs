import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { memoryError, scopeKey } from './index.mjs';

const format = 'memory-scope-coverage@1';
const invalid = () => memoryError('MEMORY_SCOPE_COVERAGE', '记忆范围覆盖记录无效，不能判定无历史义务');
const record = keys => Object.freeze({ format, scopeKeys: Object.freeze([...keys]) });

function canonical(key) {
  if (typeof key !== 'string') throw invalid();
  try {
    const parts = JSON.parse(key);
    if (!Array.isArray(parts) || parts.length !== 4) throw invalid();
    const [runtimeId, workId, sessionId, branchId] = parts;
    if (scopeKey({ runtimeId, workId, sessionId, branchId }) !== key) throw invalid();
  } catch { throw invalid(); }
  return key;
}

/** Use only when the owning native host proves this root has no prior store/writer. */
export const newMemoryScopeCoverage = () => record([]);

/** One-time inventory for an exact owned, quiescent legacy database. No payloads, no migration. */
export function readLegacyMemoryScopeCoverage({ path } = {}) {
  if (typeof path !== 'string' || !path.trim()) throw memoryError('MEMORY_INPUT', 'path须为非空字符串');
  const db = new DatabaseSync(resolve(path), { readOnly: true });
  try {
    db.exec('BEGIN');
    const schema = db.prepare('SELECT version FROM schema_version').all();
    if (schema.length !== 1 || schema[0].version !== 1) throw memoryError('MEMORY_SCHEMA', '不支持的记忆库版本，未生成范围覆盖');
    const rows = db.prepare(`SELECT scope FROM sources
      UNION SELECT scope FROM completions
      UNION SELECT scope FROM suspended_completions
      UNION SELECT scope FROM repair_intents
      ORDER BY scope`).all();
    const coverage = record(rows.map(({ scope }) => canonical(scope)));
    db.exec('COMMIT');
    return coverage;
  } finally { db.close(); }
}

/** Call under the native persistence/consent queue with a fresh native consent result.
 * Coverage is paired with its database by the owner, never inferred from consent. */
export function createMemoryScopePolicy(coverage) {
  let legacy = null;
  if (coverage !== undefined) {
    if (!coverage || Object.keys(coverage).sort().join(',') !== 'format,scopeKeys' ||
        coverage.format !== format || !Array.isArray(coverage.scopeKeys)) throw invalid();
    legacy = new Set(coverage.scopeKeys.map(canonical));
    if (legacy.size !== coverage.scopeKeys.length) throw invalid();
  }
  return Object.freeze({ requiresPersistence(scope, consent) {
    const key = scopeKey(scope);
    // Only the exact persistent null returned by the native read API is off/0.
    return consent !== null || legacy === null || legacy.has(key);
  } });
}

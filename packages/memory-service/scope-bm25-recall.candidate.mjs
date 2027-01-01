import { memoryError, scopeKey } from './index.mjs';

// BM25 ranking, inspired by Resurface's FTS5 keyword path. This is a new JS
// implementation, not a port of SQLite's global-corpus bm25(). Statistics
// are rebuilt from the current public scope only; no persistent index/cache.
export const scopedBm25TokenizerKey = 'han-bigram-word-v1';
const fields = ['runtimeId', 'workId', 'sessionId', 'branchId'];
const sameScope = (ref, scope) => fields.every(field => ref?.[field] === scope[field]);
const bad = text => memoryError('MEMORY_RECALL_ROUTE_CHANGED', text);

function tokenize(text) {
  const parts = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  return parts.flatMap(part => (part.match(/[\p{Script=Han}]+|[^\p{Script=Han}]+/gu) ?? []).flatMap(run => {
    if (!/^\p{Script=Han}+$/u.test(run)) return [run];
    const chars = [...run];
    return chars.length === 1 ? chars : chars.slice(1).map((char, i) => chars[i] + char);
  }));
}

/** Pure candidate ranking. Caller still owns admission, current-source
 * witness and final native dispatch; a score is never factual confidence. */
export function rankScopedBm25Candidates({ scope, query, rows, limit = 50 }) {
  scopeKey(scope);
  if (typeof query !== 'string' || !query.trim()) throw memoryError('MEMORY_INPUT', 'BM25需要本次非空玩家问题');
  if (!Array.isArray(rows)) throw bad('BM25需要本次完整来源数组');
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50) throw memoryError('MEMORY_BUDGET', 'BM25候选条数须为1至50');
  const publicRows = rows.filter(row => sameScope(row?.ref, scope) && row.active === true
    && row.audience === 'public-narrative' && ['narrative', 'original-utterance'].includes(row.kind));
  const ids = new Set();
  for (const row of publicRows) {
    if (typeof row.sourceId !== 'string' || !row.sourceId.trim() || row.ref.sourceId !== row.sourceId
      || !Number.isSafeInteger(row.ref.revision) || row.ref.revision < 1
      || typeof row.text !== 'string' || !row.text.trim() || !Number.isSafeInteger(row.order) || row.order < 0)
      throw bad('BM25须有准确原文／修订ref／原档顺序');
    if (ids.has(row.sourceId)) throw bad('BM25当前有效来源不能重复');
    ids.add(row.sourceId);
  }
  const terms = [...new Set(tokenize(query))];
  const documents = publicRows.map(row => {
    const tokens = tokenize(row.text), frequencies = new Map();
    for (const token of tokens) frequencies.set(token, (frequencies.get(token) ?? 0) + 1);
    return { row, length: tokens.length, frequencies };
  });
  const count = documents.length, averageLength = count ? documents.reduce((sum, doc) => sum + doc.length, 0) / count : 0;
  const df = new Map(terms.map(term => [term, documents.filter(doc => doc.frequencies.has(term)).length]));
  const k1 = 1.2, b = 0.75;
  const scored = documents.map(doc => {
    let score = 0;
    for (const term of terms) {
      const tf = doc.frequencies.get(term) ?? 0;
      if (!tf) continue;
      const idf = Math.log(1 + (count - df.get(term) + 0.5) / (df.get(term) + 0.5));
      score += idf * (tf * (k1 + 1)) / (tf + k1 * (1 - b + b * doc.length / averageLength));
    }
    return { ...structuredClone(doc.row), score };
  }).filter(row => row.score > 0).sort((a, b) => b.score - a.score || b.order - a.order
    || (a.sourceId < b.sourceId ? -1 : a.sourceId > b.sourceId ? 1 : 0));
  return { items: scored.slice(0, limit), recordCount: count, matchedCount: scored.length,
    tokenizerKey: scopedBm25TokenizerKey, queryTerms: terms };
}

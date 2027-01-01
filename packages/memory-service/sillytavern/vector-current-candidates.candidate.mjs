import { memoryError, scopeKey } from '../index.mjs';

const invalid = () => memoryError('ST_MEMORY_VECTOR_CANDIDATES', '向量候选需要本档当前公开来源与完整命中元数据');
const fields = ['runtimeId', 'workId', 'sessionId', 'branchId'];

/** Pure pointers from native vector results to already admitted public rows.
 * No hash-only hit, summary, or vector-store text becomes memory evidence.
 * Native owner still supplies the snapshot and checks it at final dispatch. */
export function selectCurrentStVectorCandidates({ scope, queryResult, rows, limit = 24, maxChars = 6000 }) {
  scopeKey(scope);
  if (scope.runtimeId !== 'sillytavern' || !Array.isArray(queryResult?.metadata) || !Array.isArray(rows)) throw invalid();
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50 || !Number.isSafeInteger(maxChars) || maxChars < 1) {
    throw memoryError('MEMORY_BUDGET', '向量导航候选预算无效');
  }
  const candidates = new Map(), rejected = [];
  for (const item of queryResult.metadata) {
    if (!item || !Number.isSafeInteger(item.index) || item.index < 0 || typeof item.text !== 'string' || !item.text.trim()) throw invalid();
    const current = rows.filter(row => row.active === true && row.audience === 'public-narrative' && row.kind === 'narrative'
      && fields.every(key => row.ref?.[key] === scope[key]) && row.order === item.index && row.text === item.text);
    if (current.length !== 1) {
      rejected.push({ index: item.index, reason: current.length ? 'ambiguous-current-source' : 'no-current-public-source' });
      continue;
    }
    const row = current[0];
    if (typeof row.ref.sourceId !== 'string' || !row.ref.sourceId.trim() || !Number.isSafeInteger(row.ref.revision) || row.ref.revision < 1) throw invalid();
    const refKey = JSON.stringify([row.ref.sourceId, row.ref.revision]);
    candidates.set(refKey, { ref: structuredClone(row.ref), order: row.order, text: row.text });
  }
  if (rejected.length) return { applicable: false, reason: 'source-mismatch', candidates: [], usedChars: 0, rejected };
  const ordered = [...candidates.values()].sort((a, b) => a.order - b.order);
  const usedChars = ordered.reduce((total, row) => total + row.text.length, 0);
  if (ordered.length > limit || usedChars > maxChars) return { applicable: false, reason: 'budget', candidates: [], usedChars: 0, rejected };
  return { applicable: true, candidates: ordered, usedChars, rejected };
}

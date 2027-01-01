import { isDeepStrictEqual } from 'node:util';
import { memoryError } from './index.mjs';
import { createResurfaceEvidencePageReader } from './resurface-evidence-page.candidate.mjs';

/** Native construction supplies the optional routes. Original lexical search
 * and ST's existing vector reader remain the owners of their own contracts;
 * no model/embedding connection or persistence is created here. */
export function createNativeResurfaceRecallPage({ service, query, readSources, assertAdmission,
  readMemoryRecallRoutes, readMemoryVectorQuery, restrictSearchToSnapshot = false, measurePage,
  retainDirectoryRecallHints = false, measureDirectoryPage }) {
  if (typeof readMemoryRecallRoutes !== 'function' || (readMemoryVectorQuery !== undefined && typeof readMemoryVectorQuery !== 'function'))
    throw memoryError('MEMORY_CONTROL_BINDING', '融合导航只接受原宿主的可信检索回调');
  if (typeof restrictSearchToSnapshot !== 'boolean')
    throw memoryError('MEMORY_CONTROL_BINDING', '检索快照收窄只能由可信构造显式选择');
  return async input => {
    let vectorFallback, original;
    const guard = async () => {
      await assertAdmission();
      original?.assertCurrent();
    };
    const read = async scope => {
      await guard();
      const source = await readSources(scope);
      await guard();
      if (!Array.isArray(source?.items) || typeof source.assertCurrent !== 'function')
        throw memoryError('MEMORY_RECALL_ROUTE_CHANGED', '融合导航须保原公开快照同步见证');
      source.assertCurrent();
      original ??= source;
      return source;
    };
    const reader = createResurfaceEvidencePageReader({ query, readCurrentSources: read, assertAdmission: guard, measurePage,
      retainDirectoryRecallHints, measureDirectoryPage,
      readRoutes: async ({ scope, rows }) => {
        // Preserve the old cloneable {query, rows} data contract. Only a new
        // callback opts into the third, trusted initial-witness argument.
        const additional = await readMemoryRecallRoutes(Object.freeze({ ...scope }), { query, rows: structuredClone(rows) }, guard);
        await guard();
        if (!Array.isArray(additional) || additional.length > (readMemoryVectorQuery === undefined ? 5 : 4)
          || additional.some(route => route?.name === 'native-keyword' || route?.name === 'native-vector'))
          throw memoryError('MEMORY_RECALL_ROUTE_CHANGED', '宿主检索路径须保六路总预算且不占原生保留路径名');
        const search = service.search(scope, { query, audience: 'public-narrative', limit: 50, maxChars: Number.MAX_SAFE_INTEGER });
        const sourceIds = new Set(rows.map(row => row.ref.sourceId));
        const keywordRefs = search.items.flatMap(row => {
          if (!restrictSearchToSnapshot) return [row.ref];
          if (!['runtimeId', 'workId', 'sessionId', 'branchId'].every(key => row.ref[key] === scope[key]))
            throw memoryError('MEMORY_RECALL_ROUTE_CHANGED', '原词法检索命中不属于本次范围');
          if (!sourceIds.has(row.ref.sourceId)) return [];
          const original = rows.find(item => isDeepStrictEqual(item.ref, row.ref));
          if (!original || original.text !== row.text)
            throw memoryError('MEMORY_RECALL_ROUTE_CHANGED', '原词法检索命中不是本次快照修订');
          return [row.ref];
        });
        const routes = [{ name: 'native-keyword', refs: keywordRefs }, ...additional];
        if (readMemoryVectorQuery !== undefined) {
          const response = await readMemoryVectorQuery(Object.freeze({ ...scope }), { query });
          await guard();
          if (!response || !isDeepStrictEqual(response.scope, scope) || response.query !== query)
            throw memoryError('ST_MEMORY_VECTOR_QUERY_SCOPE', '向量回件不属于本次存档与问题');
          const { selectCurrentStVectorCandidates } = await import('./sillytavern/vector-current-candidates.candidate.mjs');
          await guard();
          const selected = selectCurrentStVectorCandidates({ scope, queryResult: response.queryResult, rows });
          if (!selected.applicable) {
            vectorFallback = selected.reason;
            // Preserve the old vector reader's explicit full-directory result.
            // The shared page reader still rechecks original lease/sources.
            return [];
          }
          const refs = response.queryResult.metadata.flatMap(row => {
            const candidate = selected.candidates.find(item => item.order === row.index && item.text === row.text);
            return candidate ? [candidate.ref] : [];
          });
          routes.push({ name: 'native-vector', refs });
        }
        return routes;
      } });
    const result = await reader(input);
    return vectorFallback ? { mode: 'directory', reason: vectorFallback, source: 'preserved-native-vector-directory' } : result;
  };
}

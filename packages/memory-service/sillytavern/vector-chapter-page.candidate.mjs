import { isDeepStrictEqual } from 'node:util';
import { memoryError, scopeKey } from '../index.mjs';
import { selectCurrentStVectorCandidates } from './vector-current-candidates.candidate.mjs';

/** Complete native leaves, not vector-store text. Caller owns admission and
 * supplies the already checked public rows. No endpoint is called here. */
export async function readStVectorChapterPage({ directory, query, response, rows, sparsePage = null, maxChars = 20000 }) {
  const key = scopeKey(directory.scope);
  if (!response || !isDeepStrictEqual(response.scope, directory.scope) || response.query !== query) {
    throw memoryError('ST_MEMORY_VECTOR_QUERY_SCOPE', '向量回件不属于本次存档与问题');
  }
  if (!Number.isSafeInteger(maxChars) || maxChars < 1 || maxChars > 20000) throw memoryError('MEMORY_BUDGET', '向量章节页面预算无效');
  directory.assertCurrentFromRows(rows);
  const selected = selectCurrentStVectorCandidates({ scope: directory.scope, queryResult: response.queryResult, rows });
  if (!selected.applicable) return { mode: 'directory', reason: selected.reason };
  if (!selected.candidates.length) return { mode: 'unchanged', reason: 'no-vector-hits' };
  if (sparsePage && (scopeKey(sparsePage.scope) !== key || !Array.isArray(sparsePage.chapterIds))) {
    throw memoryError('MEMORY_SCOPE', '已有摘要叶章页不属于当前目录');
  }
  const remaining = new Set(selected.candidates.map(row => JSON.stringify(row.ref)));
  const chapterIds = new Set(sparsePage?.chapterIds ?? []);
  const tree = await directory.captureSummaryTree();
  function visit(node) {
    if (node.sources) for (const row of node.sources) {
      if (remaining.delete(JSON.stringify(row.ref))) chapterIds.add(node.nodeId);
    }
    for (const child of node.children) visit(child);
  }
  visit(tree);
  if (remaining.size) throw memoryError('MEMORY_CHAPTER_CHANGED', '向量定位原ref不属于本次公开目录');
  if (chapterIds.size > 3) return { mode: 'directory', reason: 'chapter-budget' };
  const all = new Map(), adjacent = new Map();
  for (const nodeId of chapterIds) {
    let page;
    try { page = await directory.readPage({ nodeId, maxChars, requireBoundary: true }); }
    catch (error) { if (error.code === 'MEMORY_CHAPTER_BUDGET') return { mode: 'directory', reason: 'page-budget' }; throw error; }
    if (page.kind !== 'chapter') throw memoryError('MEMORY_CHAPTER_CHOICE', '向量候选只能定位完整叶章');
    for (const row of page.items) all.set(JSON.stringify(row.ref), row);
    for (const row of page.boundaryItems ?? []) adjacent.set(JSON.stringify(row.ref), row);
  }
  for (const ref of all.keys()) adjacent.delete(ref);
  const order = rows => [...rows.values()].sort((a, b) => a.order - b.order || a.sourceId.localeCompare(b.sourceId));
  const items = order(all), boundaryItems = order(adjacent);
  const usedChars = [...items, ...boundaryItems].reduce((sum, row) => sum + row.text.length, 0);
  const page = { kind: 'chapter', scope: directory.scope, query, nodeId: 'vector-leaf-shortlist', chapterIds: [...chapterIds], items, usedChars,
    ...(boundaryItems.length && { boundaryItems }) };
  if (JSON.stringify(page).length > maxChars) return { mode: 'directory', reason: 'page-budget' };
  await directory.assertCurrent();
  return { mode: 'shortlist', page, vectorCandidateCount: selected.candidates.length, chapterCount: chapterIds.size };
}

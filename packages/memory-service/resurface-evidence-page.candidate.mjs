import { isDeepStrictEqual } from 'node:util';
import { memoryError, scopeKey } from './index.mjs';
import { createChapterModelLocator } from './chapter-model-locator.candidate.mjs';
import { createCompactNavigationModelLocator, createBudgetedCompactNavigationModelLocator, createDirectoryHintCompactNavigationModelLocator } from './chapter-compact-model-locator.candidate.mjs';

/* RRF ported from lilysttail/Resurface core/rerank.py, commit
 * 2e56bdbc9908b3798b08fde87f03a17ef9e4bc7a, MIT.
 * Copyright (c) 2026 lilysttail and contributors.
 * License: ./third-party/Resurface-LICENSE.txt.
 * Changes: revision-bound JS refs, per-route duplicate suppression, whole
 * equal-order neighbor cohorts rather than one arbitrary tied record; no new
 * storage/provider; native complete-leaf/admission budgets remain in force. */
const key = ref => JSON.stringify([ref?.runtimeId, ref?.workId, ref?.sessionId, ref?.branchId, ref?.sourceId, ref?.revision]);
const sameScope = (ref, scope) => ['runtimeId', 'workId', 'sessionId', 'branchId'].every(field => ref?.[field] === scope[field]);
const eligible = row => row?.active === true && row.audience === 'public-narrative'
  && (row.kind === 'narrative' || row.kind === 'original-utterance');
const order = (a, b) => a.order - b.order || a.sourceId.localeCompare(b.sourceId);
const fail = text => memoryError('MEMORY_RECALL_ROUTE_CHANGED', text);

/** Explicit new locator wrapper keeps the old factory/default unchanged.
 * Only this new page acquires the multi-leaf semantics; budgets, JSON parsing
 * and the original anchor/context validation stay with existing consumers. */
export function createResurfaceChapterModelLocator({ callModel, maxOutputTokens = 512 }) {
  return createResurfaceLocator({ callModel, maxOutputTokens }, createChapterModelLocator);
}

/** Explicit compact transport retains the existing multi-leaf interpretation;
 * the ordinary Resurface factory and default requests stay unchanged. */
export function createCompactResurfaceChapterModelLocator({ callModel, maxOutputTokens = 512 }) {
  return createResurfaceLocator({ callModel, maxOutputTokens }, createCompactNavigationModelLocator);
}

/** Explicit successor pairs the actual compact page with its budget measurement. */
export function createBudgetedCompactResurfaceChapterModelLocator({ callModel, maxOutputTokens = 512 }) {
  const locate = createResurfaceLocator({ callModel, maxOutputTokens }, createBudgetedCompactNavigationModelLocator);
  Object.defineProperty(locate, 'measureResurfacePage', {
    value: createBudgetedCompactResurfaceChapterModelLocator.measureResurfacePage,
  });
  return locate;
}
Object.defineProperty(createBudgetedCompactResurfaceChapterModelLocator, 'measureResurfacePage', {
  value: createBudgetedCompactNavigationModelLocator.measureResurfacePage,
});

export function createDirectoryHintCompactResurfaceChapterModelLocator({ callModel, maxOutputTokens = 512 }) {
  const locate = createResurfaceLocator({ callModel, maxOutputTokens }, createDirectoryHintCompactNavigationModelLocator);
  for (const name of ['measureResurfacePage', 'measureDirectoryPage', 'retainDirectoryRecallHints'])
    Object.defineProperty(locate, name, { value: createDirectoryHintCompactResurfaceChapterModelLocator[name] });
  return locate;
}
for (const name of ['measureResurfacePage', 'measureDirectoryPage', 'retainDirectoryRecallHints'])
  Object.defineProperty(createDirectoryHintCompactResurfaceChapterModelLocator, name, { value: createDirectoryHintCompactNavigationModelLocator[name] });

function createResurfaceLocator({ callModel, maxOutputTokens }, factory) {
  if (typeof callModel !== 'function') throw memoryError('MEMORY_MODEL_LOCATOR', '融合页定位需要原获准模型接头');
  // Validate the same output-budget contract before any preparation starts.
  factory({ callModel, maxOutputTokens });
  // Do not share mutable page state across concurrent preparations.
  return page => {
    const own = factory({ maxOutputTokens, callModel: options => {
      if (page.nodeId !== 'resurface-evidence-leaf-shortlist') return callModel(options);
      const messages = structuredClone(options.messages);
      messages[0].content += ' items是检索命中、当前邻居和已选摘要对应的完整叶章；order是原档位置，跨章不能当作相邻上下句。recallHints及RRF分数只提示检索路径，不证明对象唯一或事实为真；未命中的其他章仍可能有线索。同用途不同物品不能合并，指代不唯一须空锚。boundaryItems仅在确与所选对象相连时可作contextRefs；rootSupportItems为远章用途或身份支持，不能作anchor或contextRefs。';
      return callModel({ ...options, messages });
    } });
    return own(page);
  };
}

/** Input routes are already ranked by their owner. Fused scores are only
 * relevance hints, never factual confidence or permission. */
export function mergeEvidenceRanks(routes) {
  if (!Array.isArray(routes) || routes.length > 6) throw fail('检索路径须为最多六路的当前候选');
  const names = new Set(), pool = new Map();
  for (const route of routes) {
    if (typeof route?.name !== 'string' || !route.name.trim() || names.has(route.name)
      || !Array.isArray(route.refs) || route.refs.length > 50) throw fail('路径名须唯一，每路最多五十个原ref');
    names.add(route.name);
    const seen = new Set();
    let rank = 0;
    for (const ref of route.refs) {
      scopeKey(Object.fromEntries(['runtimeId', 'workId', 'sessionId', 'branchId'].map(field => [field, ref?.[field]])));
      if (typeof ref.sourceId !== 'string' || !ref.sourceId.trim() || !Number.isSafeInteger(ref.revision) || ref.revision < 1) throw fail('候选须有准确修订ref');
      const identity = key(ref);
      if (seen.has(identity)) continue;
      seen.add(identity); rank++;
      const row = pool.get(identity) ?? { ref: structuredClone(ref), score: 0, pathRanks: {} };
      row.score += 1 / (60 + rank);
      Object.defineProperty(row.pathRanks, route.name, { value: rank, enumerable: true, writable: true, configurable: true });
      pool.set(identity, row);
    }
  }
  return [...pool.values()].sort((a, b) => b.score - a.score);
}

/** Existing native preparation calls this outside the save/dispatch queue.
 * Readers must retain their synchronous source witness. No model is called. */
export function createResurfaceEvidencePageReader({ query, readRoutes, readCurrentSources, assertAdmission, measurePage,
  retainDirectoryRecallHints = false, measureDirectoryPage }) {
  if (typeof query !== 'string' || !query.trim() || [readRoutes, readCurrentSources, assertAdmission].some(fn => typeof fn !== 'function'))
    throw memoryError('MEMORY_CONTROL_BINDING', '融合证据页需要准确问题、当前原生来源和可信授权回调');
  if (measurePage !== undefined && typeof measurePage !== 'function')
    throw memoryError('MEMORY_CONTROL_BINDING', '融合页计数须来自受信定位器');
  if (typeof retainDirectoryRecallHints !== 'boolean' || (retainDirectoryRecallHints && typeof measureDirectoryPage !== 'function'))
    throw memoryError('MEMORY_CONTROL_BINDING', '目录提示须显式选择并与实际传输计数配对');
  return async ({ directory, sparsePage = null, sparseNavigation }) => {
    const scope = Object.freeze({ ...directory.scope });
    scopeKey(scope);
    let initial;
    const guard = async () => {
      await assertAdmission();
      // The original witness includes public-rule/lease revision, not just
      // text. A fresh capture must never wash a changed original rule green.
      initial?.assertCurrent();
    };
    const read = async () => {
      await guard();
      const source = await readCurrentSources(scope);
      await guard();
      if (!Array.isArray(source?.items) || typeof source.assertCurrent !== 'function') throw fail('须保当前公开快照的同步见证');
      source.assertCurrent();
      const rows = source.items;
      if (rows.some(row => row?.active !== true || row.audience !== 'public-narrative' || !sameScope(row.ref, scope))) throw fail('来源含失效、私有或异档记录');
      if (new Set(rows.map(row => row.sourceId)).size !== rows.length) throw fail('同档来源ID重复');
      directory.assertCurrentFromRows(rows);
      return source;
    };
    initial = await read();
    const snapshot = structuredClone(initial.items);
    if (sparseNavigation?.mode === 'directory') {
      await guard();
      return { mode: 'directory', reason: sparseNavigation.reason, source: 'preserved-summary-directory' };
    }
    const routes = await readRoutes({ scope, query, rows: structuredClone(snapshot) });
    // Revoke before reading the archive again; a delayed route owns no lease.
    const current = await read();
    if (!isDeepStrictEqual(snapshot, current.items)) throw fail('检索等待期间完整原档已改变');
    const ranked = mergeEvidenceRanks(routes);
    const available = new Map(snapshot.filter(eligible).map(row => [key(row.ref), row]));
    for (const candidate of ranked) if (!sameScope(candidate.ref, scope)
      || !isDeepStrictEqual(candidate.ref, available.get(key(candidate.ref))?.ref)) throw fail('候选ref不是本次公开原文修订');
    if (!ranked.length) return { mode: 'unchanged', reason: 'no-recall-hits', routeCount: routes.length };
    const ordered = [...available.values()].sort(order), cohorts = [];
    for (const row of ordered) {
      if (cohorts.at(-1)?.[0].order !== row.order) cohorts.push([]);
      cohorts.at(-1).push(row);
    }
    const positions = new Map(cohorts.flatMap((cohort, i) => cohort.map(row => [key(row.ref), i])));
    const hints = new Map(ranked.map(row => [key(row.ref), { ...row, neighborOf: [] }]));
    for (const candidate of ranked) {
      const position = positions.get(key(candidate.ref));
      for (const row of [cohorts[position - 1] ?? [], cohorts[position], cohorts[position + 1] ?? []].flat()) {
        if (key(row.ref) === key(candidate.ref)) continue;
        const identity = key(row.ref), hint = hints.get(identity) ?? { ref: structuredClone(row.ref), score: 0, pathRanks: {}, neighborOf: [] };
        const parent = key(candidate.ref);
        if (!hint.neighborOf.some(ref => key(ref) === parent)) hint.neighborOf.push(structuredClone(candidate.ref));
        hints.set(identity, hint);
      }
    }
    await guard();
    const tree = await directory.captureSummaryTree();
    await guard();
    const byRef = new Map(), leaves = new Set();
    const visit = node => {
      if (node.sources) {
        leaves.add(node.nodeId);
        for (const row of node.sources) byRef.set(key(row.ref), node.nodeId);
      }
      for (const child of node.children) visit(child);
    };
    visit(tree);
    // Original utterances are useful context but captureSummaryTree records
    // narrative refs only. Read their containing leaf from the native ranges.
    const sourcePositions = new Map(snapshot.filter(row => row.kind === 'narrative' || row.kind === 'original-utterance')
      .sort(order).map((row, i) => [key(row.ref), i]));
    const chapterFor = ref => byRef.get(key(ref)) ?? [...leaves].find(nodeId => {
      const match = /^chapter:(\d+):(\d+)$/u.exec(nodeId), index = sourcePositions.get(key(ref));
      return match && index >= Number(match[1]) && index < Number(match[2]);
    });
    const chapterIds = new Set();
    for (const hint of hints.values()) {
      const chapterId = chapterFor(hint.ref);
      if (!chapterId) throw fail('候选或相邻原话不在本次原目录');
      chapterIds.add(chapterId);
    }
    if (sparsePage) {
      if (!sameScope(sparsePage.scope, scope) || (sparsePage.query !== undefined && sparsePage.query !== query)
        || !Array.isArray(sparsePage.chapterIds) || sparsePage.chapterIds.some(nodeId => !leaves.has(nodeId))) throw fail('摘要候选不是本次完整叶章');
      for (const nodeId of sparsePage.chapterIds) chapterIds.add(nodeId);
    }
    const status = { routeCount: routes.length, recallCandidateCount: ranked.length,
      neighborCandidateCount: [...hints.values()].filter(row => !Object.keys(row.pathRanks).length).length, chapterCount: chapterIds.size };
    const fallback = reason => {
      if (!retainDirectoryRecallHints) return { ...status, mode: 'directory', reason };
      const nodeLeaves = new Map();
      const gather = node => {
        const ids = node.sources ? [node.nodeId] : (node.children ?? []).flatMap(gather);
        nodeLeaves.set(node.nodeId, new Set(ids)); return ids;
      };
      gather(tree);
      const completeHints = ranked.map(hint => ({ ...structuredClone(hint),
        kind: available.get(key(hint.ref)).kind, order: available.get(key(hint.ref)).order,
        text: available.get(key(hint.ref)).text }));
      const trace = [];
      const navigation = Object.freeze({ ...directory,
        async readPage(options) {
          await guard();
          const original = await directory.readPage(options);
          await guard();
          if (original.kind !== 'directory') return original;
          const page = structuredClone({ ...original, query });
          let completeHintCount = 0;
          for (const entry of page.entries) {
            const selected = completeHints.filter(hint => nodeLeaves.get(entry.nodeId)?.has(chapterFor(hint.ref)));
            if (selected.length) entry.recallHints = structuredClone(selected);
            completeHintCount += selected.length;
          }
          const chars = measureDirectoryPage(page);
          if (!Number.isSafeInteger(chars) || chars < 1)
            throw memoryError('MEMORY_CONTROL_BINDING', '目录提示计数须为实际传输的正整数UTF-16长度');
          await guard();
          const included = chars <= 20000;
          trace.push({ nodeId: original.nodeId, completeHintCount, measuredChars: chars,
            mode: included ? 'included' : 'omitted', ...(included ? {} : { reason: 'page-budget' }) });
          return included ? page : original;
        },
        readDirectoryRecallHintTrace: () => structuredClone(trace),
      });
      return { ...status, mode: 'directory', reason, navigation };
    };
    if (chapterIds.size > 3) return fallback('chapter-budget');
    const all = new Map(), boundaries = new Map(), supports = new Map();
    const retainSupport = rows => {
      for (const row of rows ?? []) {
        const original = available.get(key(row.ref));
        if (!original || original.kind !== 'narrative' || row.text !== original.text || !isDeepStrictEqual(row.ref, original.ref))
          throw fail('远章用途支持必须保本次完整原文ref');
        supports.set(key(row.ref), original);
      }
    };
    retainSupport(sparsePage?.rootSupportItems);
    for (const nodeId of chapterIds) {
      await guard();
      let page;
      try { page = await directory.readPage({ nodeId, maxChars: 20000, requireBoundary: true }); }
      catch (error) {
        if (error.code === 'MEMORY_CHAPTER_BUDGET') {
          await guard();
          return fallback('page-budget');
        }
        throw error;
      }
      await guard();
      if (page.kind !== 'chapter') throw fail('候选只允许完整原生叶章');
      for (const row of page.items) all.set(key(row.ref), row);
      for (const row of page.boundaryItems ?? []) boundaries.set(key(row.ref), row);
      retainSupport(page.rootSupportItems);
    }
    for (const identity of all.keys()) boundaries.delete(identity);
    for (const identity of [...all.keys(), ...boundaries.keys()]) supports.delete(identity);
    const items = [...all.values()].sort(order), boundaryItems = [...boundaries.values()].sort(order);
    const rootSupportItems = [...supports.values()].sort(order);
    if (rootSupportItems.length > 6 || rootSupportItems.reduce((sum, row) => sum + row.text.length, 0) > 800)
      return fallback('page-budget');
    const page = { kind: 'chapter', scope, query, nodeId: 'resurface-evidence-leaf-shortlist', chapterIds: [...chapterIds],
      items, usedChars: [...items, ...boundaryItems, ...rootSupportItems].reduce((sum, row) => sum + row.text.length, 0),
      recallHints: [...hints.values()], ...(boundaryItems.length && { boundaryItems }), ...(rootSupportItems.length && { rootSupportItems }) };
    const pageChars = measurePage === undefined ? JSON.stringify(page).length : measurePage(page);
    if (!Number.isSafeInteger(pageChars) || pageChars < 1)
      throw memoryError('MEMORY_CONTROL_BINDING', '融合页计数须为实际传输的正整数UTF-16长度');
    if (pageChars > 20000) return fallback('page-budget');
    await read();
    await guard();
    return { ...status, mode: 'shortlist', page };
  };
}

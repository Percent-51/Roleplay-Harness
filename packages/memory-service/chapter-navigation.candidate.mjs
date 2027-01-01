import { isDeepStrictEqual } from 'node:util';
import { memoryError, scopeKey } from './index.mjs';
import { readCurrentMemorySources } from './current-sources.mjs';

const integer = (value, low, high) => Number.isSafeInteger(value) && value >= low && value <= high;
const exactKeys = (value, keys) => value !== null && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).sort().join(',') === keys;
const normalize = text => text.trim().normalize('NFKC').toLowerCase();

/** Validate the same model protocol in both shared and native consumers. */
export function selectChapterLocation(page, choice) {
  if (page.kind === 'directory') {
    if (!exactKeys(choice, 'nodeIds') || !Array.isArray(choice.nodeIds) || choice.nodeIds.length > 1
      || (choice.nodeIds.length && !page.entries.some(row => row.nodeId === choice.nodeIds[0]))) {
      throw memoryError('MEMORY_CHAPTER_CHOICE', '定位只能选当前页的一项或明确返回未知');
    }
    return { nodeId: choice.nodeIds[0] ?? null };
  }
  const hasContext = exactKeys(choice, 'anchor,contextRefs');
  if (page.kind !== 'chapter' || (!exactKeys(choice, 'anchor') && !hasContext)) {
    throw memoryError('MEMORY_CHAPTER_CHOICE', '完整章节定位必须返回对象锚点或未知');
  }
  let contextRefs;
  if (hasContext) {
    if (!Array.isArray(choice.contextRefs) || choice.contextRefs.length > 3) {
      throw memoryError('MEMORY_CHAPTER_CHOICE', '上下文只能选择本页最多三条公开叙事');
    }
    const sources = [...page.items, ...(page.boundaryItems ?? [])];
    const seen = new Set();
    for (const ref of choice.contextRefs) {
      if (!exactKeys(ref, 'branchId,revision,runtimeId,sessionId,sourceId,workId')
        || !sources.some(row => row.kind === 'narrative' && isDeepStrictEqual(row.ref, ref))) {
        throw memoryError('MEMORY_CHAPTER_CHOICE', '上下文必须来自本次完整章节或随页提供的准确公开叙事');
      }
      const key = JSON.stringify([ref.sourceId, ref.revision]);
      if (seen.has(key)) throw memoryError('MEMORY_CHAPTER_CHOICE', '上下文不能重复同一出处');
      seen.add(key);
    }
    contextRefs = structuredClone(choice.contextRefs);
  }
  if (choice.anchor === null) {
    if (contextRefs?.length) throw memoryError('MEMORY_CHAPTER_CHOICE', '未知对象不能附带上下文原文');
    return hasContext ? { anchor: null, contextRefs } : { anchor: null };
  }
  const anchor = choice.anchor;
  if (!exactKeys(anchor, 'mention,ref') || typeof anchor.mention !== 'string' || !anchor.mention.trim()
    || !exactKeys(anchor.ref, 'branchId,revision,runtimeId,sessionId,sourceId,workId')
    || !page.items.some(row => isDeepStrictEqual(row.ref, anchor.ref)
      && normalize(row.text).includes(normalize(anchor.mention)))) {
    throw memoryError('MEMORY_CHAPTER_CHOICE', '对象锚点必须来自本次完整章节的准确修订原文');
  }
  return { anchor: structuredClone(anchor), ...(hasContext && { contextRefs }) };
}
const excerpt = (text, size) => {
  let head = text.slice(0, size);
  if (/[\uD800-\uDBFF]$/.test(head)) head = head.slice(0, -1);
  return { text: head, truncated: head.length < text.length };
};

/** An ephemeral, revision-bound directory over the existing persisted archive.
 * It stores no derived world facts and never grants source eligibility. */
export async function createChapterNavigation({ service, scope, audience, reconcileNative, loadCurrentSources, query,
  chapterSize = 16, fanout = 8, excerptChars = 80, includeBoundary = false }) {
  scopeKey(scope);
  if (audience !== 'public-narrative') throw memoryError('MEMORY_PERMISSION', '章节导航须明确公开叙事');
  if (!integer(chapterSize, 1, 50) || !integer(fanout, 2, 16) || !integer(excerptChars, 1, 200)) {
    throw memoryError('MEMORY_BUDGET', '章节大小、目录宽度或摘录预算无效');
  }
  const identity = Object.freeze({ ...scope });
  if (loadCurrentSources !== undefined && (typeof loadCurrentSources !== 'function' || typeof service?.pendingRepairs !== 'function')) {
    throw memoryError('MEMORY_CONTROL_BINDING', '只读章节来源需要当前原生reader及同库repair接口');
  }
  const ordered = rows => rows
    .filter(row => row.kind === 'narrative' || row.kind === 'original-utterance')
    .sort((a, b) => a.order - b.order || a.sourceId.localeCompare(b.sourceId));
  const read = async () => {
    if (loadCurrentSources === undefined) return ordered(await readCurrentMemorySources({ service, scope: identity, reconcileNative }));
    const rows = await loadCurrentSources(identity);
    if (service.pendingRepairs(identity).length) throw memoryError('MEMORY_REPAIR_REQUIRED', '当前章节来源同步待修复');
    if (!Array.isArray(rows)) throw memoryError('MEMORY_SOURCE', '只读章节reader须返回完整来源数组');
    for (const row of rows) {
      if (row?.active !== true || row.audience !== audience
        || ['runtimeId', 'workId', 'sessionId', 'branchId'].some(key => row.ref?.[key] !== identity[key])) {
        throw memoryError('MEMORY_PERMISSION', '只读章节reader返回了失效、未公开或异档来源');
      }
    }
    if (new Set(rows.map(row => row.sourceId)).size !== rows.length) throw memoryError('MEMORY_DUPLICATE', '章节来源ID重复');
    return ordered(rows);
  };
  const snapshot = structuredClone(await read());
  // Reuse the existing lexical search as bounded navigation hints, not a new
  // retrieval backend. A middle-of-chapter clue must not depend on sampling.
  const indices = new Map(snapshot.map((row, i) => [row.sourceId, i]));
  const hints = query === undefined ? [] : service.search(identity, { query, audience, limit: 50,
    maxChars: Number.MAX_SAFE_INTEGER }).items.filter(row => indices.has(row.sourceId))
    .map(row => ({ index: indices.get(row.sourceId), score: row.score }));
  const nodes = new Map();
  const make = (start, end, children = []) => {
    const id = `${children.length ? 'group' : 'chapter'}:${start}:${end}`;
    const node = { id, start, end, children };
    nodes.set(id, node);
    return node;
  };
  let layer = [];
  for (let start = 0; start < snapshot.length; start += chapterSize) {
    layer.push(make(start, Math.min(start + chapterSize, snapshot.length)));
  }
  while (layer.length > fanout) {
    const next = [];
    for (let i = 0; i < layer.length; i += fanout) {
      const children = layer.slice(i, i + fanout);
      // A singleton tail is already a navigable node. Wrapping it at several
      // levels would reuse its range ID and create a self-referential page.
      next.push(children.length === 1 ? children[0] : make(children[0].start, children.at(-1).end, children));
    }
    layer = next;
  }
  // Keep a separate root even for a single chapter: it must still be located,
  // not force-selected merely because it is the only remaining candidate.
  const root = { id: 'root', start: 0, end: snapshot.length, children: layer };
  nodes.set(root.id, root);
  const describe = node => {
    const localHints = hints.filter(row => row.index >= node.start && row.index < node.end);
    const sampleIndices = [...new Set([...localHints.slice(0, 3).map(row => row.index),
      node.start, Math.floor((node.start + node.end - 1) / 2), node.end - 1])].slice(0, 3);
    return { nodeId: node.id, chapter: !node.children.length, recordCount: node.end - node.start,
      matchScore: localHints[0]?.score ?? 0,
      orderRange: [snapshot[node.start].order, snapshot[node.end - 1].order],
      excerpts: sampleIndices.map(i => ({ ref: snapshot[i].ref, kind: snapshot[i].kind,
        order: snapshot[i].order, ...excerpt(snapshot[i].text, excerptChars) })) };
  };
  const assertCurrentFromRows = rows => {
    if (!isDeepStrictEqual(snapshot, ordered(rows))) {
      throw memoryError('MEMORY_CHAPTER_CHANGED', '章节目录对应的原档已改变，请重新定位');
    }
  };
  const assertCurrent = async () => assertCurrentFromRows(await read());
  const summaryNode = node => ({ nodeId: node.id, children: node.children.map(summaryNode),
    ...(node !== root && !node.children.length && { sources: snapshot.slice(node.start, node.end)
      .filter(row => row.kind === 'narrative').map(({ ref, text }) => ({ ref, text })) }) });
  return Object.freeze({
    scope: identity,
    // Trusted indexing input; not a player read endpoint. No query or lexical hints.
    async captureSummaryTree() {
      await assertCurrent();
      return structuredClone(summaryNode(root));
    },
    async captureLexicalHintLeaves({ query: currentQuery }) {
      if (typeof query !== 'string' || !query.trim() || typeof currentQuery !== 'string' || !currentQuery.trim() || currentQuery !== query) {
        throw memoryError('MEMORY_CHAPTER_INPUT', '原文导航提示须属于本次目录的准确问题');
      }
      await assertCurrent();
      return [...new Set(hints.map(({ index }) => {
        const start = Math.floor(index / chapterSize) * chapterSize;
        return `chapter:${start}:${Math.min(start + chapterSize, snapshot.length)}`;
      }))];
    },
    async readPage({ nodeId = 'root', maxChars = 20000, requireBoundary = false } = {}) {
      if (!integer(maxChars, 1, Number.MAX_SAFE_INTEGER)) throw memoryError('MEMORY_BUDGET', '章节原文预算无效');
      const node = nodes.get(nodeId);
      if (!node) throw memoryError('MEMORY_CHAPTER_CHOICE', '只能读取本次目录的已有章节');
      await assertCurrent();
      if (node === root || node.children.length) {
        return structuredClone({ kind: 'directory', scope: identity, nodeId,
          recordCount: node.end - node.start, entries: node.children.map(describe) });
      }
      const items = snapshot.slice(node.start, node.end);
      let usedChars = items.reduce((total, row) => total + row.text.length, 0);
      if (usedChars > maxChars) throw memoryError('MEMORY_CHAPTER_BUDGET', '完整章节超过原文读取预算，未返回截断章节');
      let boundaryItems;
      if (includeBoundary) {
        const adjacent = [...snapshot.slice(Math.max(0, node.start - 2), node.start), ...snapshot.slice(node.end, node.end + 2)]
          .filter(row => row.kind === 'narrative');
        const extraChars = adjacent.reduce((total, row) => total + row.text.length, 0);
        if (adjacent.length && usedChars + extraChars <= maxChars) {
          boundaryItems = adjacent;
          usedChars += extraChars;
        } else if (adjacent.length && requireBoundary) {
          throw memoryError('MEMORY_CHAPTER_BUDGET', '完整章节和相邻叙事超过原文读取预算，未返回截断章节');
        }
      }
      return structuredClone({ kind: 'chapter', scope: identity, nodeId, items, usedChars,
        ...(boundaryItems && { boundaryItems }) });
    },
    assertCurrent,
    assertCurrentFromRows,
  });
}

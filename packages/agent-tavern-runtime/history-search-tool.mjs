import { isDeepStrictEqual } from 'node:util';
import { failure, freeze, object, sameFence } from './protocol.mjs';
import { savedMessages } from './message-history.mjs';
import { hybridRank } from './hybrid-retrieval.mjs';
import { historyStateActivity } from './writer-state-projection.mjs';

// 设计参考 NextTavern contributors 的 src/core/roleplay-task-tools.ts 中
// rp_history（GPL-3.0-only），以及 weidu12123 的 Liyuan src/stage/story-history.ts
//（PolyForm Noncommercial 1.0.0）原文与检查点分离思想；没有复制上游源码。
export const SEARCH_HISTORY_TOOL = 'agent_tavern_search_history';

// Only the page returned by this invocation can vouch for its unread hits.
// Keep trial page sizes, query words and future floors out of the wire receipt.
const continuations = new WeakMap();
export function historyContinuationOf(result, page) {
  const binding = continuations.get(result);
  if (!binding) return;
  const { reader, matched, offset, end } = binding;
  let next = end;
  if (page) {
    // Pressure may have left only a prefix of the page. An excerpt is in
    // JSON code points, not a continuation in the ordered list of hits.
    if (page.mode !== 'lexical' || page.offset !== offset || page.total_matches !== matched.length ||
        !page.results?.length || page.next_offset !== offset + page.results.length || page.next_offset > end ||
        !page.results.every((hit, i) => isDeepStrictEqual(hit, matched[offset + i]))) return;
    next = page.next_offset;
  }
  if (next >= matched.length) return;
  const floors = [];
  for (let i = next; i < matched.length; i++) floors.push(matched[i].floor);
  return { reader, floors };
}

// Comments have a floor for macros and editing, not a place in the model's history.
function readable(row) {
  return row.command !== 'comment';
}

// Only the store's own immutable snapshot has a verified turn-to-floor lookup.
// Detached copies and standalone commands use the transcript up to the last hit.
export function createHistoryReceiptCheck(session, originOf) {
  const floors = [], replyIndices = [];
  function extend(to) {
    const from = floors.length, indices = [];
    const rows = savedMessages(session, { textOnly: true, pending: false, from, to, replyIndices: indices });
    for (const [i, row] of rows.entries()) {
      floors.push(row);
      if (indices[i] !== undefined) replyIndices[from + i] = indices[i];
    }
  }
  return (receipt, onVerified) => {
    const hits = JSON.parse(receipt.content)?.results;
    if (hits === undefined) return true; // No history references (e.g. an error receipt).
    if (!Array.isArray(hits)) return false;
    let through = -1;
    for (const hit of hits) {
      if (!Number.isSafeInteger(hit?.floor) || hit.floor < 0) return false;
      through = Math.max(through, hit.floor);
    }
    const verifiedReplies = [];
    for (const [i, hit] of hits.entries()) {
      if (hit.floor === 0) {
        if (hit.messageId !== 'opening' || hit.role !== 'assistant' || hit.text !== session.opening) return false;
        continue;
      }
      const player = hit.role === 'user' && typeof hit.messageId === 'string' && hit.messageId.startsWith('user-');
      const source = player ? originOf?.(hit.messageId.slice(5)) : hit.role === 'assistant' && originOf?.(hit.messageId);
      if (source && hit.floor === source.floor - Number(player) && !(player && source.turn.triggerOnly)) {
        if (hit.text !== (player ? source.turn.input : source.turn.text)) return false;
        if (!player) verifiedReplies[i] = source.index;
        continue;
      }
      // A nearby command need not materialize a distant, already indexed reply.
      if (hit.floor >= floors.length) extend(originOf ? hit.floor : through);
      const row = floors[hit.floor];
      if (!row || !readable(row) || row.messageId !== hit.messageId || row.role !== hit.role || row.text !== hit.text) return false;
      const index = replyIndices[hit.floor];
      if (index !== undefined) verifiedReplies[i] = index;
    }
    onVerified?.(hits, verifiedReplies);
    return true;
  };
}

/**
 * 只检索本局已提交的 savedMessages，摘要检查点不替代原文，pendingInput 不入库。
 * floor 是消息列表中的楼层索引（开场为 0）；from_floor/to_floor 包含两端。
 * query 使用大小写不敏感的文字子串，省略或空串可浏览范围；不使用正则或档案记忆。
 * offset/limit 按命中消息分页，每条保留完整 text 和 messageId，next_offset=null 为末页。
 */
export function createHistorySearchTools({ session, pack, memoryCycle, nativeProject, promptTailLink, assertCurrent, signal,
  embeddingProvider, semanticRetriever }) {
  const reader = Symbol('history reader');
  const check = () => { signal?.throwIfAborted(); assertCurrent(); };
  const canLocateTail = nativeProject && pack?.id && pack.id === session.packId &&
    pack.version != null && pack.version === session.packVersion;
  let activity;
  // Unlike checkpoint changes, a boundary only describes the author's
  // presentation of this answer. It needs neither state nor a state delta.
  function promptTails(replies) {
    let offsets;
    for (const { index, text, floor } of replies) {
      const turn = session.turns[index];
      if (!turn?.settled || turn.text !== text || turn.pendingArchive || turn.truncated ||
          (turn.memoryCycle ?? 1) !== (memoryCycle ?? 1) ||
          (turn.cardVersion === undefined ? session.cardSync : turn.cardVersion !== pack.version) ||
          (turn.bookReferences?.version != null && turn.bookReferences.version !== pack.version)) continue;
      const visible = nativeProject(turn).text;
      if (!visible.trim() || !text.startsWith(visible) || !text.slice(visible.length).trim()) continue;
      offsets ??= {};
      offsets[floor] = Array.from(visible).length;
    }
    return offsets;
  }
  return freeze({ [SEARCH_HISTORY_TOOL]: {
    description: embeddingProvider || semanticRetriever
      ? '检索本局本分支已提交聊天当前原文（包括已压缩楼层），query通过BM25与语义RRF融合查找换说法的回忆；向量失败显式回退词法。省略或空串按楼层浏览，from_floor/to_floor包含端点，按next_offset续页。'
      : '追问多轮前的旧物件、约定或原话时，检索本局已提交聊天原文，包括已压缩的旧楼层，核对原名、特征、条款、数字与人名。query 是大小写不敏感的文字子串；省略或空串按楼层浏览。from_floor/to_floor 包含两端，开场为第 0 楼；按 next_offset 续页。',
    parameters: { type: 'object', properties: {
      query: { type: 'string' },
      from_floor: { type: 'integer', minimum: 0, description: '消息下标，不是日记标题的回合数。核对改口或前后文可参照记忆的 sourceFloor 圈定范围，不填 query。' },
      to_floor: { type: 'integer', minimum: 0 }, offset: { type: 'integer', minimum: 0 },
      limit: { type: 'integer', minimum: 1, description: '每页命中数上限。按原词或起止楼段可随窗口多取，泛览和相似度排序默认10条；按 next_offset 续查，excerpt 用 read_tool 和原 id 按码点补读' },
    }, additionalProperties: false },
    execute(input = {}, context) {
      check();
      if (!object(input) || Object.keys(input).some(key => !['query', 'from_floor', 'to_floor', 'offset', 'limit'].includes(key)) ||
        input.query !== undefined && typeof input.query !== 'string')
        throw failure('HISTORY_INPUT', '历史检索只接受 query、楼层范围、offset 和 limit');
      const offset = input.offset ?? 0, limit = input.limit ?? 10, from = input.from_floor ?? 0;
      if (![offset, from].every(value => Number.isSafeInteger(value) && value >= 0) ||
        input.to_floor !== undefined && (!Number.isSafeInteger(input.to_floor) || input.to_floor < from) ||
        !Number.isSafeInteger(limit) || limit < 1)
        throw failure('HISTORY_INPUT', '楼层范围和 offset 需要非负整数，范围终点不早于起点，limit 需要正整数');
      const query = (input.query ?? '').toLowerCase();
      const replyIndices = context?.settingDelivery?.onHistory ? [] : undefined;
      const rows = savedMessages(session, { textOnly: true, pending: false, from, to: input.to_floor, replyIndices });
      const eligible = [];
      for (const [index, row] of rows.entries()) {
        if (!readable(row)) continue;
        eligible.push({ floor: from + index, messageId: row.messageId, role: row.role, text: row.text });
      }
      const page = (matched, trace = { mode: 'lexical' }) => {
        check();
        const delivery = context?.settingDelivery;
        delivery?.check(check);
        // Only the actual, still complete assistant hits can bind a checkpoint.
        // Addresses in text, independent commands and projected excerpts cannot.
        if (delivery?.onHistory && matched.length > offset) {
          activity ??= historyStateActivity(session, pack, memoryCycle);
          if (activity || canLocateTail) delivery.onHistory((request, hits, room) => {
            if (!sameFence(session, request)) return;
            check();
            const replies = [];
            for (const [i, hit] of hits.entries()) {
              const source = matched[offset + i];
              if (source?.role !== 'assistant' || hit.role !== source.role || hit.floor !== source.floor ||
                  hit.messageId !== source.messageId || !hit.text || hit.text !== source.text) continue;
              // Ranking and paging move hits, not their original floors. Never use an index from the wire.
              const index = replyIndices[source.floor - from];
              if (index === undefined) continue;
              const turn = session.turns[index];
              if (turn?.id === source.messageId && turn.text === source.text) replies.push({ ...source, index });
            }
            const link = canLocateTail && promptTailLink?.();
            const readLatest = link && replies.some(hit => hit.floor === link.floor && hit.messageId === link.messageId);
            // One verified tail settles the current lookup. Only an unbroken
            // pair can offer either direction of the cross-floor link.
            const previousFloor = link?.previousFloor;
            const readPreviousFloor = previousFloor && replies.find(hit => hit.floor === previousFloor)?.floor;
            // A complete answer reached the writer even when there was no room
            // to annotate it. A later search must not suggest it went unread.
            if (room <= 0) return readLatest || readPreviousFloor ? { readLatest, readPreviousFloor } : undefined;
            const changes = activity?.(replies, room);
            const promptTailFromByFloor = canLocateTail ? promptTails(replies) : undefined;
            if (promptTailFromByFloor) {
              const projection = { activity: changes, promptTailFromByFloor, readPreviousFloor };
              if (readLatest && Object.hasOwn(promptTailFromByFloor, link.floor)) {
                projection.readLatest = true;
                if (previousFloor && !readPreviousFloor)
                  projection.previousPromptTail = { floor: link.floor, previousFloor };
              } else if (previousFloor && input.to_floor !== undefined && input.to_floor < link.floor) {
                projection.laterPromptTail = { throughFloor: input.to_floor, latestFloor: link.floor };
              }
              return projection;
            }
            if (changes || readPreviousFloor) return { activity: changes, readPreviousFloor };
          });
        }
        const exact = !!query.trim() && !embeddingProvider && !semanticRetriever;
        const take = count => {
          // Keep the comparison source independent of the returned page.
          const slice = matched.slice(offset, offset + count), end = offset + slice.length;
          const results = replyIndices ? slice.map(row => ({ ...row })) : slice;
          const result = { results, total_matches: matched.length, offset, next_offset: end < matched.length ? end : null, ...trace };
          if (exact && (end < matched.length || delivery?.historyPage && slice.length > 1))
            continuations.set(result, { reader, matched, offset, end });
          return result;
        };
        // Exact matches or a requested floor span have a meaningful end. A
        // similarity ranking can include the entire archive, as can open browsing.
        const directed = query.trim() ? exact
          : input.from_floor !== undefined && input.to_floor !== undefined;
        if (directed && input.limit === undefined && delivery?.historyPage && matched.length - offset > limit)
          return delivery.historyPage(context.messages, limit, matched.length - offset, take);
        return take(limit);
      };
      if ((!embeddingProvider && !semanticRetriever) || !query.trim())
        return page(eligible.filter(row => row.text.toLowerCase().includes(query)));
      const ranking = hybridRank({ query, documents: eligible.map(row => ({ id: row.messageId, text: row.text })),
        embeddingProvider, semanticRetriever, scope: { sessionId: session.sessionId, branchId: session.branchId }, signal, assertCurrent });
      return Promise.resolve(ranking).then(({ ids, mode, fallbackReason, fallbackCode }) => {
        const byId = new Map(eligible.map(row => [row.messageId, row]));
        return page(ids.map(id => byId.get(id)), { mode, ...(fallbackReason ? { fallbackReason } : {}), ...(fallbackCode ? { fallbackCode } : {}) });
      });
    },
  } });
}

import { isDeepStrictEqual } from 'node:util';
import { hash } from 'node:crypto';
import { estimateHistoryTokens } from '../../agent-tavern-runtime/history-compaction.mjs';

// 已交付原文与玩家原话分开标记。主笔不是当事人，不能从演员底稿补出一句对白。
export function sourcePassages(store, { branchId, input, notes, beforeTurn }) {
  const explicit = [...input.matchAll(/第\s*(\d+)\s*[轮楼回]/gu)].map(m => Number(m[1]));
  if (!explicit.length && !/原话|当时.{0,8}怎么说|说过什么|记错|说错|并没有|改约|约好|反悔|答应过|还记得/u.test(input)) return [];
  const candidates = new Set(explicit.length ? explicit : notes.map(n => n.turn));
  const rows = [];
  for (const turnNumber of candidates) {
    const source = store.readVisibleTurn({ branchId, turnNumber, viewer: { role: 'narrator' }, beforeTurn });
    if (!source) continue;
    const passage = text => {
      const chars = Array.from(text);
      if (chars.length <= 480) return { text };
      const quote = input.match(/[「“『]([^」”』]{2,80})[」”』]/u)?.[1];
      const offset = quote ? text.indexOf(quote) : -1;
      const start = offset < 0 ? 0 : Math.max(0, Array.from(text.slice(0, offset)).length - 120);
      return { text: chars.slice(start, start + 480).join(''), start, partial: true };
    };
    rows.push({ turnNumber, player: passage(source.playerInput), deliveredNarrative: passage(source.narrativeText) });
    if (rows.length === 2) break;
  }
  return rows;
}

const viewHash = (branch, turn) => hash('sha256', JSON.stringify([branch, turn.turnId, turn.turnNumber,
  turn.revision, turn.inputText, turn.narrativeText]));

/** One disposable candidate per branch. Scope is this engine's immutable work, preset and narrator view. */
export function createNarratorWindow({ store, inputLimit, stepTrim, retainInputs = false }) {
  if (!Number.isSafeInteger(inputLimit) || inputLimit <= 0) throw new RangeError('主笔早压缩实验须指定可用输入 Token 上限');
  const soft = Math.floor(inputLimit * 0.6), summaryLimit = Math.min(25000, Math.floor(soft * (retainInputs ? 0.55 : 0.2)));
  const pending = new Map(), prepared = new Map();
  const sources = (branchId, from, through) => store.narratorSources({ branchId, from, through });

  function prepare({ branchId, turns, onEvent }) {
    if (pending.has(branchId) || turns.length <= 6) return;
    const from = turns[0].turnNumber;
    // 只在新块边界移动，普通追加不重写已经提供的摘要。
    const count = Math.floor((turns.length - 6) / stepTrim) * stepTrim;
    if (count < 1) return;
    const through = turns[count - 1].turnNumber;
    const previous = prepared.get(branchId);
    const refs = turns.slice(0, count).map(t => [t.turnId, t.revision, viewHash(branchId, t)]);
    if (previous?.from === from && previous.through === through && isDeepStrictEqual(previous.refs, refs)) return;
    const positions = new Map(turns.slice(0, count).map((t, i) => [t.turnNumber, i]));
    const job = new Promise(resolve => setImmediate(resolve)).then(() => {
      const rows = sources(branchId, from, through);
      const byTurn = new Map();
      for (const row of rows) {
        const ref = refs[positions.get(row.turn_number)];
        if (ref?.[0] !== row.turn_id || ref[1] !== row.revision) return;
        if (!byTurn.has(row.turn_number)) byTurn.set(row.turn_number, []);
        byTurn.get(row.turn_number).push(row.summary);
      }
      if (!rows.length) return;
      const segments = [];
      let notes = [];
      const closeBlock = () => {
        if (!notes.length) return;
        segments.push({ role: 'user', content: JSON.stringify({ earlierSceneNotes: notes,
          notice: retainInputs ? '每项为楼号、当时主角原话、场记摘录。提议不等于结果；以当前账为准。'
            : '按楼号列出的旧场记线索，不是当前主角发言；原话和当前账优先。' }) });
        notes = [];
      };
      for (const [n, i] of positions) {
        if (byTurn.has(n)) notes.push([n, ...(retainInputs ? [turns[i].inputText] : []), ...byTurn.get(n)]);
        else { closeBlock(); segments.push(i); }
      }
      closeBlock();
      const tokens = estimateHistoryTokens(JSON.stringify(segments));
      if (tokens > summaryLimit) return;
      if (prepared.size >= 8 && !prepared.has(branchId)) prepared.delete(prepared.keys().next().value);
      prepared.set(branchId, { from, through, count, rows, segments, tokens, refs });
      onEvent?.({ type: 'history.prepared', role: 'narrator', from, through, tokens, retainedGaps: count - byTurn.size });
    }).catch(error => onEvent?.({ type: 'history.failed', role: 'narrator', code: error.code ?? 'HISTORY_PREPARE_FAILED' }))
      .finally(() => pending.delete(branchId));
    pending.set(branchId, job);
  }

  function project({ branchId, turns, system, messages, onEvent }) {
    const candidate = prepared.get(branchId);
    if (!candidate || candidate.from !== turns[0]?.turnNumber || turns.length < candidate.count + 6) return messages;
    const { from, through, rows, count, tokens } = candidate;
    const size = list => estimateHistoryTokens(JSON.stringify([{ role: 'system', content: system }, ...list]));
    const before = size(messages);
    if (before < soft || size([]) >= soft) return messages;
    let refreshed;
    try { refreshed = sources(branchId, from, through); }
    catch (error) {
      prepared.delete(branchId);
      onEvent?.({ type: 'history.failed', role: 'narrator', code: error.code ?? 'HISTORY_RECHECK_FAILED' });
      return messages;
    }
    if (!isDeepStrictEqual(refreshed, rows) || candidate.refs.some(([, , proof], i) =>
      viewHash(branchId, turns[i]) !== proof)) {
      prepared.delete(branchId); onEvent?.({ type: 'history.discarded', role: 'narrator', from, through }); return messages;
    }
    const prefix = candidate.segments.flatMap(segment => typeof segment === 'number'
      ? messages.slice(segment * 2, segment * 2 + 2) : [segment]);
    const next = [...prefix, ...messages.slice(count * 2)], after = size(next);
    if (after >= before) return messages;
    onEvent?.({ type: 'history.published', role: 'narrator', from, through, tokens, before, after });
    return next;
  }

  return { prepare, project, flush: branchId => Promise.allSettled(branchId ? [pending.get(branchId)] : pending.values()) };
}

// 受限场景不能使用原楼摘要。沿用整组历史的阶梯边界，保留本轮完整请求。
export function trimProjectedHistory(messages, system, limit, onEvent) {
  if (messages.length < 3) return messages;
  const cost = message => estimateHistoryTokens(JSON.stringify(message)) + 1;
  const sizes = messages.map(cost);
  let total = cost({ role: 'system', content: system }) + sizes.reduce((sum, size) => sum + size, 0);
  const batchTurns = 8, recentTurns = 2;
  let start = 0;
  while (total > limit && start < messages.length - 1) {
    // 有足够余量才整阶移出八轮；极小窗口优先留下最近两轮。
    const remaining = (messages.length - 1 - start) / 2;
    const end = start + 2 * (remaining >= batchTurns + recentTurns ? batchTurns : 1);
    while (start < end) total -= sizes[start++];
  }
  if (!start) return messages;
  onEvent?.({ type: 'history.projectedTrim', role: 'narrator', removedTurns: start / 2 });
  return messages.slice(start);
}

export function narratorInputLimit(contextWindow) {
  if (!Number.isSafeInteger(contextWindow) || contextWindow < 2) return 24000;
  return Math.min(96000, Math.floor(contextWindow / 2));
}

export function livingNarratorWindow(store, contextWindow) {
  return createNarratorWindow({store, inputLimit:narratorInputLimit(contextWindow), stepTrim:8, retainInputs:true});
}

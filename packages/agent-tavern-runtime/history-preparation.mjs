import { projectMachineHistory } from '../compatibility/play-display-regex.mjs';
import { createHistoryCheckpoint, estimateHistoryTokens, historyAnswerText, historyCheckpointMessages, normalizeHistoryCompaction } from './history-compaction.mjs';
import { historySource, canProjectHistory } from './history-proof.mjs';

// A speculative volume is not a durable checkpoint: old sessions and the foreground compactor retain ownership.
export function createHistoryPreparation({ onEvent = () => {}, inputLimit } = {}) {
  if (inputLimit !== undefined && (!Number.isSafeInteger(inputLimit) || inputLimit <= 0)) throw new RangeError('预备摘要预算须为正整数');
  const ready = new Map(), running = new Map(), failed = new Map();
  function bind({ session, options, contextWindow, memoryKey, recentTurns, legacy = false, nativeProject }) {
    const { sessionId, turns } = session;
    const config = normalizeHistoryCompaction(options);
    if (!config?.summarize || !contextWindow || (recentTurns != null && recentTurns < turns.length)) return null;
    const retain = Math.max(6, config.retainRecentTurns);
    const saved = session.historyCheckpoints?.at(-1);
    const base = canProjectHistory(session, saved) ? saved : undefined;
    const key = JSON.stringify([session.workspaceId, session.branchId, session.packId, session.packVersion, memoryKey,
      session.guideRevision, contextWindow, config.thresholdRatio, retain, config.excerptCharacters, base?.id, !!nativeProject]);
    const current = ready.get(sessionId);
    const hasCommands = end => session.commandMessages?.some(row => row.command !== 'comment' && row.afterTurns < end);
    const valid = current && current.key === key && current.end <= turns.length - retain
      && !hasCommands(current.end) && canProjectHistory(session, current.checkpoint);
    if (current && !valid) {
      ready.delete(sessionId); onEvent({ type: 'history.discarded', sessionId, reason: 'source_changed' });
    }
    const prior = valid ? current.checkpoint : base;
    return {
      checkpoint: valid ? prior : undefined,
      temporary: !!valid,
      plan(request) {
        if (running.has(sessionId) || request.historyCheckpoint?.id !== prior?.id) return;
        const end = turns.length + 1 - retain, start = (prior?.endTurn ?? -1) + 1;
        const lastFailure = failed.get(sessionId);
        if (lastFailure?.key === key && end < lastFailure.end + 4) return;
        if (end - start < 4 || hasCommands(end) || turns.slice(start, end).some(t => !t.settled || t.pendingArchive || t.truncated)) return;
        if (legacy) {
          if (request.messages.some(row => row.kind === 'writer-context' && row.content.includes('historyPromptNotes'))) return;
          const visible = new Map();
          for (const row of request.messages) {
            const id = row.historyTurnId ?? (row.role === 'user' ? row.id?.replace(/:player$/u, '') : row.id);
            if (id) visible.set(`${row.role}:${id}`, row.content);
          }
          if (turns.slice(start, end).some(t => visible.get(`assistant:${t.id}`) !== projectMachineHistory(t.text) ||
            !t.triggerOnly && visible.get(`user:${t.id}`) !== t.input)) return;
        }
        const tools = Object.entries(request.tools ?? {}).map(([name, tool]) => ({ type: 'function',
          function: { name, description: tool.description, parameters: tool.parameters } }));
        const limit = Math.min(inputLimit ?? Infinity, contextWindow - (request.generation?.maxOutputTokens ?? 0));
        const threshold = Math.floor(limit * Math.min(config.thresholdRatio, 0.6));
        const input = estimateHistoryTokens(JSON.stringify({ messages: request.messages, tools }));
        if (input < threshold || threshold <= 0) return;
        const originalCost = estimateHistoryTokens(JSON.stringify(turns.slice(start, end).map(t => [t.input, historyAnswerText(t, nativeProject)])));
        if (input - originalCost >= threshold) return;
        const budget = Math.min(25000, Math.floor(threshold * 0.2), originalCost - 1);
        if (budget < 1) return;
        onEvent({ type: 'history.planned', sessionId, start, end, input, threshold });
        const proof = historySource(session, end);
        return (committed, signal) => {
          if (running.has(sessionId) || signal.aborted) return;
          if (!proof || end > committed.turns.length - retain || historySource(committed, end) !== proof) return;
          const source = prior ? { ...committed, historyCheckpoints: [prior] } : committed;
          const rememberFailure = () => {
            if (signal.aborted) return;
            if (failed.size >= 8 && !failed.has(sessionId)) failed.delete(failed.keys().next().value);
            failed.set(sessionId, { key, end });
          };
          const job = Promise.resolve().then(async () => {
            const checkpoint = await createHistoryCheckpoint(source, end, { ...config, retainRecentTurns: retain,
              summarize: payload => config.summarize({ ...payload, request: { ...payload.request,
                messages: payload.request.messages.map(row => row.role !== 'system' ? row : { ...row,
                  content: row.content + ' 合并同一来源的相关事实，避免重复。只返回 {"sections":["","","","","",""]} 结构；字符串内引用用「」，换行写成 \\n。' }),
                callContext: { role: 'history-summary', phase: 'history-summary:preparation' } } }) }, { signal, nativeProject });
            signal.throwIfAborted();
            const volume = checkpoint.summary.volumes?.at(-1);
            const tokens = estimateHistoryTokens(JSON.stringify(historyCheckpointMessages(checkpoint, { session: committed, nativeProject })));
            if (volume?.error || volume?.summary.kind !== 'structured-summary' || !volume.summary.sections.some(s => s.trim()) || tokens > budget) {
              rememberFailure();
              onEvent({ type: 'history.discarded', sessionId, reason: volume?.error?.code ?? 'summary_budget_or_shape', tokens, budget });
              return;
            }
            if (ready.size >= 8 && !ready.has(sessionId)) ready.delete(ready.keys().next().value);
            failed.delete(sessionId);
            ready.set(sessionId, { key, end, checkpoint });
            onEvent({ type: 'history.prepared', sessionId, start, end, tokens, budget });
          }).catch(error => {
            rememberFailure();
            onEvent({ type: 'history.failed', sessionId, reason: signal.aborted ? 'cancelled' : error.code ?? 'summary_failed' });
          })
            .finally(() => running.delete(sessionId));
          running.set(sessionId, job); return job;
        };
      },
    };
  }
  return { bind, prepared(session) {
    const checkpoint = ready.get(session.sessionId)?.checkpoint;
    return checkpoint && canProjectHistory(session, checkpoint) ? checkpoint : undefined;
  }, discard(sessionId) { ready.delete(sessionId); failed.delete(sessionId); } };
}

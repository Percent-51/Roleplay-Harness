import { memoryV2Error } from './scope.mjs';

export function validateRecallBudget({ budgetMode = 'accurate', maxAddedTokens, maxAddedBytes, maxLatencyMs,
  maxItems = 6, maxCandidates = 24 } = {}) {
  if (!['accurate', 'estimated'].includes(budgetMode)) {
    throw memoryV2Error('MEMORY_V2_BUDGET', '预算模式须显式为accurate或estimated，不自动切换');
  }
  if (budgetMode === 'estimated') {
    if (maxAddedTokens === undefined) maxAddedTokens = 2048;
    if (maxAddedBytes === undefined) maxAddedBytes = 8192;
    if (maxLatencyMs === undefined) maxLatencyMs = 250;
  }
  if (!Number.isSafeInteger(maxAddedTokens) || maxAddedTokens < 1
    || !Number.isFinite(maxLatencyMs) || maxLatencyMs <= 0
    || !Number.isSafeInteger(maxItems) || maxItems < 1 || maxItems > 50
    || !Number.isSafeInteger(maxCandidates) || maxCandidates < maxItems || maxCandidates > 200
    || (budgetMode === 'estimated' && (!Number.isSafeInteger(maxAddedBytes) || maxAddedBytes < 1))) {
    throw memoryV2Error('MEMORY_V2_BUDGET', '必须供准确新增Token和延迟上限，以及有界条数');
  }
  const bounds = { maxAddedTokens, maxLatencyMs, maxItems, maxCandidates };
  return budgetMode === 'estimated' ? { ...bounds, budgetMode, maxAddedBytes } : bounds;
}

/** A late source/tokenizer result never grants a late injection. No retry or model calls. */
export async function withinRecallDeadline({ maxLatencyMs, signal, clock = () => performance.now() }, task) {
  if (!Number.isFinite(maxLatencyMs) || maxLatencyMs <= 0 || typeof task !== 'function') {
    throw memoryV2Error('MEMORY_V2_BUDGET', '召回需要正延迟上限及本地任务');
  }
  signal?.throwIfAborted();
  const start = clock(), controller = new AbortController();
  const deadlineError = memoryV2Error('MEMORY_V2_DEADLINE', '本轮记忆超过延迟预算，保持原请求');
  let timer, externalAbort;
  const rejectAtDeadline = new Promise((resolve, reject) => {
    timer = setTimeout(() => { controller.abort(deadlineError); reject(deadlineError); }, maxLatencyMs);
    if (signal) {
      externalAbort = () => { controller.abort(signal.reason); reject(signal.reason); };
      signal.addEventListener('abort', externalAbort, { once: true });
    }
  });
  const assertRemaining = () => {
    controller.signal.throwIfAborted();
    if (clock() - start >= maxLatencyMs) { controller.abort(deadlineError); throw deadlineError; }
  };
  try {
    const value = await Promise.race([
      (async () => { const result = await task({ signal: controller.signal, assertRemaining });
        assertRemaining(); return result; })(), rejectAtDeadline,
    ]);
    return { status: 'completed', value, elapsedMs: clock() - start };
  } catch (error) {
    if (error === deadlineError) return { status: 'deadline', elapsedMs: clock() - start };
    throw error;
  } finally {
    clearTimeout(timer);
    if (externalAbort) signal.removeEventListener('abort', externalAbort);
  }
}

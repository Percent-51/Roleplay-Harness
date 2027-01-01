// Copyright (c) 2026 DeepSeek. MIT; see ./LICENSE and ./NOTICE.md.
// Adapted from guard/repeat-tool-reminder, guard/timeout-policy and util/timeout.

function sortJson(value) {
  if (Array.isArray(value)) return value.map(sortJson);
  if (value !== null && typeof value === 'object')
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, sortJson(value[key])]));
  return value;
}

/** One model loop's advisory repeat chain; never rewrites or vetoes a tool. */
export function createRepeatToolGuard({ thresholds = [3, 5, 8],
  exclude = ['read_spill', 'todo_read', 'get_goal', 'list_attachments'] } = {}) {
  if (!Array.isArray(thresholds) || !thresholds.length || thresholds.some(n => !Number.isSafeInteger(n) || n < 2)
    || new Set(thresholds).size !== thresholds.length) throw new TypeError('thresholds 须为不重复的 >=2 整数数组');
  const levels = [...thresholds].sort((a, b) => a - b), excluded = new Set(exclude);
  let last, count = 0;
  const reset = () => { last = undefined; count = 0; };
  const observe = (toolName, args) => {
    // Exempt polling is not a repeat, but a different call still ends the chain.
    if (excluded.has(toolName)) { reset(); return null; }
    const signature = JSON.stringify([toolName, sortJson(args)]);
    count = signature === last ? count + 1 : 1;
    last = signature;
    if (!levels.includes(count)) return null;
    return count === levels[0]
      ? `你已连续 ${count} 次以相同参数调用 ${toolName}。请先分析已有结果；若仍未完成，换一种方法或调整参数。`
      : `已连续 ${count} 次重复调用 ${toolName}，没有新的判别证据。不要再次提交相同调用；必须换思路、改变参数，或在证据充分时结束任务。`;
  };
  return Object.freeze({ observe, reset });
}

/** The deadline settles the wait even if a handler fails to observe its signal. */
export async function withToolTimeout(fn, { timeoutMs = 120000, signal, toolName } = {}) {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0 || timeoutMs > 2147483647)
    throw new TypeError('timeoutMs 须为不超过 2147483647 的正有限数');
  signal?.throwIfAborted();
  const controller = new AbortController();
  const failure = Object.assign(new Error(`工具 ${toolName ?? 'unknown'} 在 ${timeoutMs}ms 后超时；请检查结果并选择下一步。`),
    { code: 'TOOL_TIMEOUT', recoverableTool: true, toolName, timeoutMs });
  let timer, onAbort;
  const stopped = new Promise((_, reject) => {
    onAbort = () => { controller.abort(signal.reason); reject(signal.reason); };
    signal?.addEventListener('abort', onAbort, { once: true });
    timer = setTimeout(() => { controller.abort(failure); reject(failure); }, timeoutMs);
  });
  try { return await Promise.race([Promise.resolve().then(() => {
    controller.signal.throwIfAborted();
    return fn(controller.signal);
  }), stopped]); }
  finally { clearTimeout(timer); signal?.removeEventListener('abort', onAbort); }
}

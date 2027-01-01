// Copyright (c) 2026 DeepSeek. MIT; see ./LICENSE.
// Adapted from experimental/tool-ralph and workflow/workflow fresh-child handoffs
// and per-item failure semantics, without Cordis or a model/provider dependency.
import { join, resolve } from 'node:path';
import { createScopeJsonStore } from './vendor/scope-json-store.mjs';

const liveLoops = new Set();
const fail = (code, message) => Object.assign(new Error(message), { code });
function positive(value, name) {
  if (!Number.isSafeInteger(value) || value < 1) throw new TypeError(`${name} 须为正整数`);
}
function receiptOf(value) {
  if (!value || !['continue', 'complete', 'blocked'].includes(value.status) || typeof value.summary !== 'string' || !value.summary.trim()
    || !Array.isArray(value.evidence) || !Array.isArray(value.nextSteps)
    || [...value.evidence, ...value.nextSteps].some(item => typeof item !== 'string' || !item.trim()))
    throw fail('RALPH_RECEIPT_INVALID', '每轮须返回 status、summary、evidence 字符串数组、nextSteps 字符串数组');
  if (value.status === 'continue' && !value.nextSteps.length) throw fail('RALPH_RECEIPT_INVALID', 'continue 回执须给出下一步');
  if (value.status === 'complete' && (!value.evidence.length || value.nextSteps.length))
    throw fail('RALPH_RECEIPT_INVALID', 'complete 回执须有完成证据且没有待办步骤');
  return { status: value.status, summary: value.summary, evidence: [...value.evidence], nextSteps: [...value.nextSteps] };
}
async function abortable(fn, signal) {
  signal?.throwIfAborted();
  if (!signal) return fn();
  let onAbort;
  const stopped = new Promise((_, reject) => { onAbort = () => reject(signal.reason); signal.addEventListener('abort', onAbort, { once: true }); });
  try { return await Promise.race([Promise.resolve().then(() => { signal.throwIfAborted(); return fn(); }), stopped]); }
  finally { signal.removeEventListener('abort', onAbort); }
}

/**
 * maxIterations 是本次调用预算，iteration 是跨调用累计轮次。
 * runIteration({root,goal,iteration,handoff,signal}) 只接收独立交接单副本，
 * 不传前轮模型消息；宿主每次调用须建立干净模型上下文。
 * 续跑保留目标、最近回执与工作副本；失败/中止抛出原始错误并保留最近成功回执。
 * blocked 可续跑，complete 为终态；pendingIteration 将未完成轮次记录到磁盘。
 */
export async function runRalphLoop({ root, goal, maxIterations, runIteration, signal } = {}) {
  if (typeof root !== 'string' || !root || typeof goal !== 'string' || !goal.trim()) throw new TypeError('Ralph 需要 root 与非空 goal');
  positive(maxIterations, 'maxIterations');
  if (typeof runIteration !== 'function') throw new TypeError('runIteration 须为函数');
  const directory = resolve(root), file = createScopeJsonStore(join(directory, 'ralph-state.json'));
  if (liveLoops.has(directory)) throw fail('RALPH_ALREADY_RUNNING', '该作用域已有 Ralph 迭代运行');
  signal?.throwIfAborted(); liveLoops.add(directory);
  let state, accepted = false;
  const commit = async value => file.change(() => ({ value, result: value }));
  try {
    state = await file.read();
    if (state && (state.schema !== 'dsh-ralph@1' || !Number.isSafeInteger(state.iteration))) throw fail('RALPH_STATE_INVALID', 'Ralph 交接单格式无效');
    if (state && state.goal !== goal) throw fail('RALPH_GOAL_MISMATCH', '已有交接单属于另一目标，请使用对应 root 或继续原目标');
    accepted = true;
    state ??= { schema: 'dsh-ralph@1', goal, iteration: 0, status: 'continue', handoff: null };
    if (state.status === 'complete') return { ...state, iterationsRun: 0, stopped: 'complete' };
    for (let index = 0; index < maxIterations; index++) {
      signal?.throwIfAborted();
      const iteration = state.iteration + 1;
      await commit({ ...state, pendingIteration: iteration, updatedAt: new Date().toISOString() });
      const result = await abortable(() => runIteration({ root: directory, goal, iteration,
        handoff: structuredClone(state.handoff), signal }), signal);
      signal?.throwIfAborted();
      const handoff = receiptOf(result);
      state = await commit({ schema: 'dsh-ralph@1', goal, iteration, status: handoff.status, handoff, updatedAt: new Date().toISOString() });
      if (handoff.status !== 'continue') return { ...state, iterationsRun: index + 1, stopped: handoff.status };
    }
    return { ...state, iterationsRun: maxIterations, stopped: 'max-iterations' };
  } catch (error) {
    if (state && accepted) {
      try { await file.change(raw => ({ value: { ...raw, interruption: { name: error?.name ?? 'Error', code: error?.code,
        message: error?.message ?? String(error) }, updatedAt: new Date().toISOString() }, result: null })); }
      catch (persistError) { if (error && typeof error === 'object') error.persistError = persistError; }
    }
    throw error;
  } finally { liveLoops.delete(directory); }
}

/** 按输入顺序返回有界并发结果；失败项为 null，result.errors 保留 {index,error}。 */
export async function parallel(tasks, { concurrency = 6, signal } = {}) {
  if (!Array.isArray(tasks) || tasks.some(task => typeof task !== 'function')) throw new TypeError('tasks 须为函数数组');
  positive(concurrency, 'concurrency'); signal?.throwIfAborted();
  const results = new Array(tasks.length), errors = [];
  Object.defineProperty(results, 'errors', { value: errors, enumerable: false });
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(concurrency, tasks.length) }, async () => {
    while (cursor < tasks.length) {
      signal?.throwIfAborted(); const index = cursor++;
      try { results[index] = await abortable(() => tasks[index]({ signal, index }), signal); }
      catch (error) { signal?.throwIfAborted(); results[index] = null; errors.push({ index, error }); }
    }
  }));
  errors.sort((a, b) => a.index - b.index); return results;
}

/** 每项依次通过 stages；失败项停止，其余项继续，signal 中止整批等待。 */
export async function pipeline(items, stages, { concurrency = 4, signal } = {}) {
  if (!Array.isArray(items) || !Array.isArray(stages) || stages.some(stage => typeof stage !== 'function'))
    throw new TypeError('items 须为数组，stages 须为函数数组');
  return parallel(items.map((item, index) => async () => {
    let value = item;
    for (let stageIndex = 0; stageIndex < stages.length; stageIndex++) {
      signal?.throwIfAborted(); value = await stages[stageIndex](value, { index, stageIndex, signal });
      if (value === null) break;
    }
    return value;
  }), { concurrency, signal });
}

/** onPhase 接收 {title,status,error?}，status 为 start/complete/failed，保留原始错误。 */
export async function phase(title, fn, onPhase) {
  if (typeof title !== 'string' || typeof fn !== 'function') throw new TypeError('phase 需要标题与函数');
  await onPhase?.({ title, status: 'start' });
  try { const result = await fn(); await onPhase?.({ title, status: 'complete' }); return result; }
  catch (error) {
    try { await onPhase?.({ title, status: 'failed', error }); }
    catch (observerError) {
      if (error !== null && (typeof error === 'object' || typeof error === 'function') && Object.isExtensible(error))
        error.observerError = observerError;
    }
    throw error;
  }
}

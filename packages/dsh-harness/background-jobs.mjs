// Copyright (c) 2026 DeepSeek. MIT; see ./LICENSE.
// Adapted from jobs/{jobs,jobs-local,tool-jobs}: first-wins settlement, owner
// fencing, durable output and bounded completion wakeups. No Cordis dependency.
import { randomUUID } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createScopeJsonStore } from './vendor/scope-json-store.mjs';

const liveJobs = new Map(), wakeups = new Map();
const terminal = status => ['completed', 'failed', 'cancelled'].includes(status);
const fail = (code, message) => Object.assign(new Error(message), { code, recoverableTool: true });
const errorOf = error => ({ name: error?.name ?? 'Error', code: error?.code, message: error?.message ?? String(error), stack: error?.stack });
const publicJob = job => { const { text, ...view } = job; return structuredClone(view); };

/**
 * root 为宿主作用域。start({label,run,sessionId?}) 调用 run({signal,write,
 * jobId,sessionId})；write(text) 等落盘后返回，run 返回值也写入最终输出。
 * list() 是宿主总清单，list({sessionId}) 与工具第二参数 {sessionId} 隔离会话。
 * 工具未绑定 sessionId 时只见无归属任务。kill/close 即使生产者不响应信号也
 * 结束等待；生产者自身的外部资源须响应 signal 才能释放。
 * onJobSettled({job,...job}) 接收 completed/failed 回执，每个会话在当前进程
 * 与 root 内最多通知 maxWakeups 次，通知失败单独保存，不改变生产者结果。
 */
export function createBackgroundJobManager({ root, maxWakeups = 5, onJobSettled } = {}) {
  if (typeof root !== 'string' || !root) throw new TypeError('后台任务 root 不能为空');
  if (!Number.isSafeInteger(maxWakeups) || maxWakeups < 0) throw new TypeError('maxWakeups 须为非负整数');
  if (onJobSettled !== undefined && typeof onJobSettled !== 'function') throw new TypeError('onJobSettled 须为函数');
  const directory = join(resolve(root), 'jobs'), owned = new Set(); let closed = false;
  const fileOf = jobId => {
    if (typeof jobId !== 'string' || !/^job-[a-f0-9-]{36}$/u.test(jobId)) throw fail('JOB_INPUT_INVALID', 'jobId 须为 start 返回的标识');
    return createScopeJsonStore(join(directory, `${jobId}.json`));
  };
  const keyOf = id => join(directory, id);
  const load = async jobId => {
    const file = fileOf(jobId); let row = await file.read();
    if (!row) throw fail('JOB_NOT_FOUND', '后台任务不存在或不属于此作用域');
    if (!terminal(row.status) && !liveJobs.has(keyOf(jobId))) row = await file.change(current => {
      if (terminal(current.status) || liveJobs.has(keyOf(jobId))) return { value: current, result: current };
      const value = { ...current, status: 'failed', endedAt: new Date().toISOString(), error: errorOf(fail('JOB_INTERRUPTED', '宿主进程已中断，任务不能自动恢复')) };
      return { value, result: value };
    });
    return row;
  };
  const authorize = (row, options) => {
    if (Object.hasOwn(options, 'sessionId') && (row.sessionId ?? null) !== (options.sessionId ?? null))
      throw fail('JOB_SESSION_DENIED', '后台任务不属于当前会话');
  };
  const list = async (options = {}) => {
    let entries;
    try { entries = await readdir(directory); } catch (error) { if (error.code === 'ENOENT') return []; throw error; }
    const rows = [];
    for (const entry of entries.filter(entry => /^job-[a-f0-9-]{36}\.json$/u.test(entry))) {
      const row = await load(entry.slice(0, -5));
      if (!Object.hasOwn(options, 'sessionId') || (row.sessionId ?? null) === (options.sessionId ?? null)) rows.push(publicJob(row));
    }
    return rows.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  };
  const output = async ({ jobId, tailChars } = {}, options = {}) => {
    if (tailChars !== undefined && (!Number.isSafeInteger(tailChars) || tailChars < 0)) throw fail('JOB_INPUT_INVALID', 'tailChars 须为非负整数');
    const row = await load(jobId); authorize(row, options);
    const chars = [...row.text], text = tailChars === undefined ? row.text : tailChars === 0 ? '' : chars.slice(-tailChars).join('');
    return { ...publicJob(row), output: text, truncated: tailChars !== undefined && chars.length > tailChars };
  };
  const start = async ({ label, run, sessionId } = {}) => {
    if (closed) throw fail('JOB_MANAGER_CLOSED', '后台任务管理器已关闭');
    if (typeof label !== 'string' || !label.trim() || typeof run !== 'function' || (sessionId !== undefined && (typeof sessionId !== 'string' || !sessionId)))
      throw fail('JOB_INPUT_INVALID', '任务需要非空 label、run 函数及有效 sessionId');
    const jobId = `job-${randomUUID()}`, file = fileOf(jobId), controller = new AbortController();
    const row = { jobId, label, ...(sessionId === undefined ? {} : { sessionId }), status: 'running', text: '', createdAt: new Date().toISOString() };
    // Register a settlement promise before the first disk await: close/kill
    // can race admission and still wait for the durable terminal receipt.
    const completion = Promise.withResolvers();
    const live = { controller, settled: completion.promise }; liveJobs.set(keyOf(jobId), live); owned.add(jobId);
    void completion.promise.catch(() => undefined);
    try { await file.change(() => ({ value: row, result: row })); }
    catch (error) { liveJobs.delete(keyOf(jobId)); owned.delete(jobId); completion.reject(error); throw error; }
    const write = async text => {
      controller.signal.throwIfAborted();
      if (typeof text !== 'string') throw fail('JOB_OUTPUT_INVALID', 'write 只接受字符串');
      return file.change(current => {
        controller.signal.throwIfAborted();
        if (terminal(current.status)) throw fail('JOB_ALREADY_SETTLED', '已结束任务不能追加输出');
        const value = { ...current, text: current.text + text, updatedAt: new Date().toISOString() };
        return { value, result: { chars: [...value.text].length } };
      });
    };
    const execution = (async () => {
      let onAbort;
      const aborted = new Promise((_, reject) => { onAbort = () => reject(controller.signal.reason); controller.signal.addEventListener('abort', onAbort, { once: true }); });
      let outcome;
      try {
        const result = await Promise.race([Promise.resolve().then(() => {
          controller.signal.throwIfAborted(); return run({ signal: controller.signal, write, jobId, sessionId });
        }), aborted]);
        controller.signal.throwIfAborted();
        if (result !== undefined) await write(typeof result === 'string' ? result : JSON.stringify(result));
        outcome = { status: 'completed' };
      } catch (error) { outcome = { status: controller.signal.aborted ? 'cancelled' : 'failed', error: errorOf(error) }; }
      finally { controller.signal.removeEventListener('abort', onAbort); }
      try {
        const settled = await file.change(current => {
          if (terminal(current.status)) return { value: current, result: current };
          const value = { ...current, ...outcome, endedAt: new Date().toISOString() };
          return { value, result: value };
        });
        const wakeKey = JSON.stringify([directory, sessionId ?? null]), count = wakeups.get(wakeKey) ?? 0;
        if (onJobSettled && ['completed', 'failed'].includes(settled.status) && count < maxWakeups) {
          wakeups.set(wakeKey, count + 1);
          // Notification never owns job success; failures stay separately visible.
          void Promise.resolve().then(() => onJobSettled({ job: publicJob(settled), ...publicJob(settled) })).catch(async error => {
            try { await file.change(current => ({ value: { ...current, notificationError: errorOf(error) }, result: null })); }
            catch { /* notification persistence cannot replace the producer receipt */ }
          });
        }
        return publicJob(settled);
      } finally { if (liveJobs.get(keyOf(jobId)) === live) liveJobs.delete(keyOf(jobId)); }
    })();
    // Observe background persistence failures so there is no unhandled rejection;
    // output/list still read the disk, and close/kill return the failed settlement.
    completion.resolve(execution);
    return publicJob(row);
  };
  const kill = async ({ jobId } = {}, options = {}) => {
    const row = await load(jobId); authorize(row, options);
    if (terminal(row.status)) return publicJob(row);
    const live = liveJobs.get(keyOf(jobId));
    if (live) { live.controller.abort(fail('JOB_CANCELLED', '后台任务已取消')); return live.settled; }
    return publicJob(await load(jobId));
  };
  const close = async () => {
    closed = true;
    const tasks = [];
    for (const jobId of owned) {
      const live = liveJobs.get(keyOf(jobId));
      if (live) { live.controller.abort(fail('JOB_CANCELLED', '后台任务管理器关闭')); tasks.push(live.settled); }
    }
    const results = await Promise.allSettled(tasks);
    const failed = results.find(result => result.status === 'rejected'); if (failed) throw failed.reason;
    return { closed: true };
  };
  const string = { type: 'string' };
  const tool = (description, properties, required, execute) => Object.assign(execute, { description,
    parameters: { type: 'object', properties, required, additionalProperties: false } });
  const tools = Object.freeze({
    job_list: tool('列出当前会话后台任务；会话身份由宿主第二参数传入。', {}, [], async (_, { sessionId } = {}) => ({ jobs: await list({ sessionId }) })),
    job_output: tool('读取当前会话任务输出，可按字符截取末尾。', { jobId: string, tailChars: { type: 'integer', minimum: 0 } }, ['jobId'], (input, { sessionId } = {}) => output(input, { sessionId })),
    job_kill: tool('取消当前会话任务并持久化终态。', { jobId: string }, ['jobId'], (input, { sessionId } = {}) => kill(input, { sessionId })),
  });
  return Object.freeze({ root: resolve(root), start, list, output, kill, close, tools });
}

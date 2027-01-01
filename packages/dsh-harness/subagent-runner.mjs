// Copyright (c) 2026 DeepSeek. MIT; see ./LICENSE and ./NOTICE.md.
import { randomUUID } from 'node:crypto';
import { mkdir, open, readdir, readFile, rename, rm } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { lostUsageReceipt, unresolvedModelCall } from './llm-retry.mjs';

/**
 * 进程内只读子代理。参考 deepseek-harness 的 subagent / subagent-spawn-in-process /
 * tool-subagent / tool-subagent-control（MIT）：子代理使用干净历史、独立取消信号，
 * 只获得父级材料读取工具；结果和状态落盘到作用域 subagents/。
 */

const ALLOWED_TOOLS = Object.freeze(['list_attachments', 'doc_outline', 'fs_read', 'fs_grep', 'read_spill',
  'read_reference_card', 'search_reference_worldbook']);
const ID_PATTERN = /^[a-f0-9-]{36}$/u;
const invalid = (message, code = 'SUBAGENT_INPUT_INVALID') => Object.assign(new Error(message), { code, recoverableTool: true });
const executeOf = tool => typeof tool === 'function' ? tool : typeof tool?.execute === 'function' ? tool.execute.bind(tool) : undefined;

// 同进程内仍存活的子代理；用于区分“另一个 runner 正在跑”和“上次进程遗留的 queued/running”。
const liveSubagents = new Map();

function httpStatus(error) {
  const value = error?.status ?? error?.statusCode ?? error?.response?.status ?? error?.cause?.status;
  if ((typeof value === 'number' || typeof value === 'string') && /^[1-5]\d{2}$/u.test(value)) return Number(value);
}

// DSH activation.ts / endingDiagnostic: keep provider bodies and filesystem errors in the local journal.
function modelFailure(error, message) {
  const code = typeof error?.code === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,63}$/u.test(error.code)
    ? error.code : 'SUBAGENT_FAILED';
  const status = httpStatus(error);
  return { code, ...(status !== undefined ? { status } : {}), ...(error?.unknown === true ? { unknown: true } : {}), message };
}

function modelRecord({ error, errors, recordPersistError, ...row }) {
  // A completed retry supersedes its earlier failure; never pass the raw attempt log to a model.
  if (row.status === 'failed') row.error = modelFailure(error, '子代理执行失败。');
  if (row.status === 'cancelled') row.error = { code: 'SUBAGENT_CANCELLED', message: '子代理已取消。' };
  if (recordPersistError) row.recordPersistError = modelFailure(recordPersistError, '子代理记录保存失败。');
  return row;
}

/** Prefix ending at a completed assistant turn (preserving closed assistant(tool_calls)+tool pairs, never an open tool chain). */
export function completedParentMessages(messages = []) {
  const pending = new Set();
  let completedEnd = 0;
  for (let index = 0; index < messages.length; index++) {
    const message = messages[index];
    if (message.role === 'assistant') {
      if (pending.size) break;
      if (message.tool_calls?.length) {
        for (const call of message.tool_calls) pending.add(call.id);
      } else completedEnd = index + 1;
    } else if (message.role === 'tool') {
      if (!pending.delete(message.tool_call_id)) break;
    } else if (pending.size) break;
  }
  return messages.slice(0, completedEnd).flatMap(message => {
    if (message.role === 'tool') {
      if (typeof message.tool_call_id !== 'string') return [];
      const content = typeof message.content === 'string' ? message.content : typeof message.text === 'string' ? message.text : '';
      return [{ role: 'tool', tool_call_id: message.tool_call_id, content }];
    }
    if (!['user', 'assistant', 'system'].includes(message.role)) return [];
    const text = typeof message.text === 'string' ? message.text : typeof message.content === 'string' ? message.content
      : Array.isArray(message.content) ? message.content.filter(block => ['text', 'input_text', 'output_text'].includes(block?.type))
        .map(block => block.text ?? '').join('\n') : '';
    if (message.role === 'assistant' && Array.isArray(message.tool_calls) && message.tool_calls.length) {
      return [{ role: 'assistant', content: text, ...(text ? { text } : {}), tool_calls: structuredClone(message.tool_calls) }];
    }
    return text ? [{ role: message.role, content: text, text }] : [];
  });
}

function positiveInteger(value, name, maximum = 64) {
  if (!Number.isSafeInteger(value) || value < 1 || value > maximum) throw new TypeError(`${name} 须为 1–${maximum} 的整数`);
  return value;
}

async function writeJson(file, value, ops) {
  const temporary = `${file}.${randomUUID()}.tmp`;
  await ops.mkdir(dirname(file), { recursive: true, mode: 0o700 });
  let handle;
  try {
    handle = await ops.open(temporary, 'wx', 0o600);
    await handle.writeFile(JSON.stringify(value, null, 2), 'utf8');
    await handle.sync();
    await handle.close(); handle = undefined;
    await ops.rename(temporary, file);
  } catch (error) {
    if (handle) { try { await handle.close(); } catch (closeError) { error.closeError = closeError; } }
    try { await ops.rm(temporary, { force: true }); } catch (cleanupError) { error.cleanupError = cleanupError; }
    throw error;
  }
}

async function readJson(file, ops) {
  try { return JSON.parse(await ops.readFile(file, 'utf8')); }
  catch (error) {
    if (error.code === 'ENOENT') return undefined;
    if (error instanceof SyntaxError) throw Object.assign(new Error(`子代理记录损坏：${file}`), { code: 'SUBAGENT_STORE_CORRUPT', cause: error });
    throw error;
  }
}

function taskOf(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw invalid('子代理任务须为对象');
  const role = typeof input.role === 'string' ? input.role.trim() : '';
  const task = typeof input.task === 'string' ? input.task.trim() : '';
  if (!role || !task) throw invalid('子代理任务需要非空 role 和 task');
  if (input.focus !== undefined && typeof input.focus !== 'string') throw invalid('focus 须为字符串');
  if (input.fork !== undefined && typeof input.fork !== 'boolean') throw invalid('fork 须为布尔值');
  if (input.modelSelection !== undefined && (!input.modelSelection || typeof input.modelSelection !== 'object'
    || Array.isArray(input.modelSelection))) throw invalid('modelSelection 须为对象');
  let attachmentIds;
  if (input.attachmentIds !== undefined) {
    if (!Array.isArray(input.attachmentIds) || input.attachmentIds.some(id => typeof id !== 'string' || !id))
      throw invalid('attachmentIds 须为非空字符串数组');
    attachmentIds = [...new Set(input.attachmentIds)];
  }
  return { role, task, ...(input.focus ? { focus: input.focus } : {}),
    ...(input.fork !== undefined ? { fork: input.fork } : {}),
    ...(attachmentIds !== undefined ? { attachmentIds } : {}),
    ...(input.modelSelection ? { modelSelection: structuredClone(input.modelSelection) } : {}) };
}

function childPrompt(spec) {
  return JSON.stringify({
    delegatedRole: spec.role,
    task: spec.task,
    ...(spec.focus ? { focus: spec.focus } : {}),
    ...(spec.attachmentIds ? { attachmentIds: spec.attachmentIds } : {}),
    scope: '你是只读考据子代理：只使用本轮提供的材料读取工具，不修改任何卡、草稿、存档或宿主状态。'
      + '高效聚焦：优先用小分页（limit=5–10），通常 3–5 轮检索拿到足够原著事实后立刻整理精炼结论返回，不要翻遍整部文档或循环续读溢出；无法核实的内容明确标注，不猜测。',
  });
}

/** attachmentIds 省略表示父级本轮全部附件；显式空数组表示一份也不开放。 */
function restrictedTools(tools, attachmentIds, guardResult) {
  const allowed = attachmentIds !== undefined ? new Set(attachmentIds) : null;
  const spillIds = new Set();
  const source = {};
  for (const name of ALLOWED_TOOLS) {
    const execute = executeOf(tools?.[name]);
    if (execute) source[name] = { execute, description: tools[name].description, parameters: tools[name].parameters, timeoutMs: tools[name].timeoutMs };
  }
  if (!Object.keys(source).length) throw new TypeError('子代理至少需要一个只读材料工具');
  const deny = message => { throw invalid(message, 'SUBAGENT_ATTACHMENT_SCOPE'); };
  const checkAttachment = id => { if (allowed && !allowed.has(id)) deny('该附件不在本子代理的 attachmentIds 范围内'); };
  const identity = value => value;
  const guard = typeof guardResult === 'function' ? guardResult : identity;
  // 先在外层 spill 边界折叠，再登记 spillId；这样模型拿到的 read_spill 属于本子代理范围。
  const collect = async (result, toolName, handled = false) => {
    const guarded = handled ? result : await guard(result, { toolName });
    if (guarded && guarded.spilled === true && typeof guarded.spillId === 'string') spillIds.add(guarded.spillId);
    return guarded;
  };
  const wrap = (name, fn) => async (input, context) => {
    const args = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
    if (allowed) {
      if (['doc_outline', 'fs_read'].includes(name)) checkAttachment(args.attachmentId);
      if (name === 'fs_grep') {
        if (args.attachmentId === undefined) deny('指定 attachmentIds 的子代理检索时须提供范围内的 attachmentId');
        checkAttachment(args.attachmentId);
      }
      if (name === 'read_spill' && !spillIds.has(args.spillId)) deny('该 spill 不属于本子代理读取范围');
    }
    context?.signal?.throwIfAborted();
    return collect(await fn(args, context), name, tools[name].spillHandled);
  };
  const result = {};
  for (const [name, entry] of Object.entries(source)) {
    if (name === 'list_attachments' && allowed) {
      const original = entry.execute;
      const fn = async (input, context) => {
        const args = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
        const collected = []; let next = 0;
        do {
          context?.signal?.throwIfAborted();
          const page = await original({ offset: next, limit: 50 }, context);
          if (page?.spilled) throw invalid('附件清单无法完整读取', 'SUBAGENT_ATTACHMENT_SCOPE');
          collected.push(...(page?.attachments ?? [])); next = page?.nextOffset;
        } while (next !== null && next !== undefined);
        const rows = collected.filter(row => allowed.has(row.attachmentId));
        const offset = args.offset ?? 0, limit = args.limit ?? 50;
        if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1)
          throw invalid('分页 offset 须为非负整数，limit 须为正整数');
        return collect({ total: rows.length, offset, attachments: rows.slice(offset, offset + limit),
          nextOffset: offset + limit < rows.length ? offset + limit : null }, name);
      };
      Object.assign(fn, { description: entry.description, parameters: entry.parameters, timeoutMs: entry.timeoutMs, spillHandled: Boolean(guardResult) });
      result[name] = fn;
      continue;
    }
    const fn = wrap(name, entry.execute);
    Object.assign(fn, { description: entry.description, parameters: entry.parameters, timeoutMs: entry.timeoutMs, spillHandled: Boolean(guardResult) });
    result[name] = fn;
  }
  return Object.freeze(result);
}

/**
 * @param {object} options
 * @param {string} options.root 作用域绝对目录
 * @param {Function} [options.runAgent] 父级已授权的模型运行回调
 * @param {object} [options.tools] 父级只读材料工具表
 * @param {number} [options.maxConcurrency=6]
 * @param {number} [options.maxRetries=1] 普通失败的最多重试次数
 * @param {object} [options.fsOps] 测试用文件操作注入；生产省略
 */
export function createSubagentRunner({ root, runAgent, tools, parentMessages, maxConcurrency = 6, maxRetries = 1, fsOps, guardResult } = {}) {
  if (typeof root !== 'string' || !isAbsolute(root)) throw new TypeError('子代理作用域 root 须为绝对目录');
  positiveInteger(maxConcurrency, 'maxConcurrency', 32);
  if (!Number.isSafeInteger(maxRetries) || maxRetries < 0 || maxRetries > 5) throw new TypeError('maxRetries 须为 0–5 的整数');
  const directory = resolve(root, 'subagents');
  const ops = fsOps ?? { mkdir, open, readFile, rename, rm, readdir };
  const records = new Map(), tasks = new Map(), waiting = [], writeQueues = new Map();
  // Rank interrupted batches without persisting provider-specific error details.
  const missingUsage = new WeakSet();
  let binding, active = 0, closed = false, hasAdmitted = false;
  const liveKey = id => `${directory}\u0000${id}`;

  const applyBinding = (next = {}) => {
    const { runAgent: run = binding?.runAgent, tools: handlers = binding?.tools,
      parentMessages: history = binding?.parentMessages, guardResult: guard,
      onUnresolvedSingle = next.runAgent === undefined ? binding?.onUnresolvedSingle : undefined } = next;
    if (closed) throw Object.assign(new Error('子代理运行器已关闭'), { code: 'SUBAGENT_RUNNER_CLOSED' });
    if (typeof run !== 'function') throw new TypeError('子代理 bind 需要 runAgent 函数');
    if (!handlers || typeof handlers !== 'object' || Array.isArray(handlers)) throw new TypeError('子代理 bind 需要只读工具表');
    if (guard !== undefined && typeof guard !== 'function') throw new TypeError('子代理 bind 的 guardResult 须为函数');
    if (onUnresolvedSingle !== undefined && typeof onUnresolvedSingle !== 'function') throw new TypeError('子代理未决通知须为函数');
    binding = { runAgent: run, tools: handlers, parentMessages: completedParentMessages(history),
      guardResult: guard ?? binding?.guardResult, onUnresolvedSingle };
  };
  const bind = input => { applyBinding(input); return api; };
  if (runAgent !== undefined) applyBinding({ runAgent, tools, parentMessages, guardResult });

  const recordFile = id => join(directory, id, 'record.json');
  const resultFile = id => join(directory, id, 'result.json');
  const persist = record => {
    const id = record.subagentId;
    const { controller, cancelled, ...stored } = record;
    const task = (writeQueues.get(id) ?? Promise.resolve()).then(() => writeJson(recordFile(id), stored, ops));
    const tail = task.then(() => undefined, () => undefined);
    writeQueues.set(id, tail);
    void tail.then(() => { if (writeQueues.get(id) === tail) writeQueues.delete(id); });
    return task;
  };
  const publicRecord = record => ({
    subagentId: record.subagentId, role: record.role, task: record.task, status: record.status,
    attempts: record.attempts ?? 0, createdAt: record.createdAt, updatedAt: record.updatedAt,
    ...(record.fork !== undefined ? { fork: record.fork } : {}),
    ...(record.focus ? { focus: record.focus } : {}),
    ...(record.attachmentIds !== undefined ? { attachmentIds: record.attachmentIds } : {}),
    ...(record.modelSelection ? { modelSelection: record.modelSelection } : {}),
    ...(record.startedAt ? { startedAt: record.startedAt } : {}),
    ...(record.endedAt ? { endedAt: record.endedAt } : {}),
    ...(record.resultPersisted === false ? { resultPersisted: false } : {}),
    ...(record.recordPersistError ? { recordPersisted: false, recordPersistError: record.recordPersistError } : {}),
    ...(record.errors?.length ? { errors: record.errors } : {}),
    ...(record.error ? { error: record.error } : {}),
  });

  // 冷读时只有“同进程 live 表里没有”的 queued/running 才是上次进程遗留，按 failed 记录中断。
  const reconcile = async record => {
    if (!record || !['queued', 'running'].includes(record.status)) return record;
    if (records.has(record.subagentId) || liveSubagents.has(liveKey(record.subagentId))) return record;
    const error = { name: 'Error', code: 'SUBAGENT_INTERRUPTED', message: '原子代理所属进程已结束，原执行已中断，未重发' };
    Object.assign(record, { status: 'failed', endedAt: new Date().toISOString(), error,
      errors: [...(record.errors ?? []), error] });
    await persist(record);
    return record;
  };

  const MAX_IN_MEMORY_RECORDS = 256;
  const trimRecords = () => {
    if (records.size <= MAX_IN_MEMORY_RECORDS) return;
    for (const [id, rec] of records) {
      if (records.size <= MAX_IN_MEMORY_RECORDS) break;
      if (['completed', 'failed', 'cancelled'].includes(rec.status) && !tasks.has(id)) {
        records.delete(id);
      }
    }
  };
  const acquire = signal => {
    if (signal?.aborted) return Promise.resolve(false);
    if (active < maxConcurrency) { active++; return Promise.resolve(true); }
    return new Promise(resolveSlot => {
      const waiter = () => {
        signal?.removeEventListener('abort', onAbort);
        resolveSlot(true);
      };
      const onAbort = () => {
        const idx = waiting.indexOf(waiter);
        if (idx >= 0) waiting.splice(idx, 1);
        resolveSlot(false);
      };
      waiting.push(waiter);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  };
  const release = () => {
    const next = waiting.shift();
    if (next) next(); else active--;
  };
  const finish = async (record, patch) => {
    Object.assign(record, patch, { updatedAt: new Date().toISOString() });
    await persist(record);
    return record;
  };
  const failureOf = error => {
    const status = httpStatus(error);
    return { name: error?.name ?? 'Error', message: error?.message ?? String(error),
      ...(error?.code ? { code: error.code } : {}), ...(status !== undefined ? { status } : {}),
      ...(unresolvedModelCall(error) ? { unknown: true } : {}) };
  };
  const recordFailure = (record, error, attempt) => {
    const failure = { attempt, at: new Date().toISOString(), ...failureOf(error) };
    record.errors = [...(record.errors ?? []), failure];
    record.error = failure;
  };
  const execute = async (record, captured, background) => {
    const signal = record.controller.signal;
    const key = liveKey(record.subagentId);
    const acquired = await acquire(signal);
    if (!acquired) {
      try {
        if (!['completed', 'failed', 'cancelled'].includes(record.status)) {
          await finish(record, { status: 'cancelled', endedAt: new Date().toISOString() });
        }
        return record;
      } finally {
        if (liveSubagents.get(key) === record) liveSubagents.delete(key);
        trimRecords();
      }
    }
    const failWithoutThrow = async () => {
      record.status = 'failed'; record.endedAt = new Date().toISOString();
      // A single dispatch ended at admission. Notify its original owner
      // before awaiting storage, even when the terminal record cannot be saved.
      if (background && record.error?.unknown) captured.onUnresolvedSingle?.(record.subagentId);
      try { await finish(record, {}); } catch (error) { record.recordPersistError = failureOf(error); }
      return record;
    };
    // 模型是否已经返回；成功返回后任何后续失败都不得重发模型。
    let modelSettled = false;
    try {
      if (record.cancelled || signal.aborted) { await finish(record, { status: 'cancelled', endedAt: new Date().toISOString() }); return record; }
      record.startedAt = new Date().toISOString();
      await finish(record, { status: 'running' });

      // 只有模型调用进入重试区；成功结果的落盘失败不能重新调用已完成的模型。
      let output, called = 0;
      for (let attempt = 1; attempt <= maxRetries + 1; attempt++) {
        if (record.cancelled) break;
        record.attempts = attempt; called = attempt;
        try {
          output = await captured.runAgent({ subagentId: record.subagentId, role: record.role, task: record.task,
            ...(background && captured.onUnresolvedSingle && { background: true }),
            ...(record.attachmentIds !== undefined ? { attachmentIds: record.attachmentIds } : {}),
            ...(record.focus ? { focus: record.focus } : {}),
            ...(record.modelSelection ? { modelSelection: record.modelSelection } : {}),
            messages: [...(record.fork ? structuredClone(captured.parentMessages) : []), { role: 'user', text: childPrompt(record) }],
            tools: restrictedTools(captured.tools, record.attachmentIds, captured.guardResult), signal });
          if (record.cancelled) break;
          if (output === undefined) throw Object.assign(new Error('子代理未返回结果'), { code: 'SUBAGENT_RESULT_INVALID' });
          modelSettled = true;
          break;
        } catch (error) {
          recordFailure(record, error, attempt);
          if (record.error.unknown) {
            if (lostUsageReceipt(error) || error.code === 'AGENT_USAGE_RECORD_FAILED') missingUsage.add(record.error);
            return await failWithoutThrow();
          }
          if (record.cancelled || signal.aborted || error?.name === 'AbortError') break;
          if (error?.code === 'AGENT_TOOL_LIMIT') break;
        }
      }
      if (record.cancelled || signal.aborted) {
        await finish(record, { status: 'cancelled', endedAt: new Date().toISOString() });
        return record;
      }
      if (output === undefined) return await failWithoutThrow();

      const stored = typeof output === 'string' ? { text: output } : output;
      try {
        await writeJson(resultFile(record.subagentId), { subagentId: record.subagentId, value: stored }, ops);
      } catch (error) {
        recordFailure(record, Object.assign(new Error(`子代理已返回结果，但结果落盘失败：${error.message}`),
          { code: 'SUBAGENT_RESULT_PERSIST_FAILED', unknown: true, cause: error }), called);
        record.resultPersisted = false;
        return await failWithoutThrow();
      }
      await finish(record, { status: 'completed', endedAt: new Date().toISOString(), resultPersisted: true });
      return record;
    } catch (error) {
      // 模型已返回后只剩持久化失败：结果状态未知，不能重发。
      if (modelSettled && error && typeof error === 'object') error.unknown = true;
      recordFailure(record, error, Math.max(1, record.attempts ?? 0));
      return await failWithoutThrow();
    } finally {
      release();
      if (liveSubagents.get(key) === record) liveSubagents.delete(key);
      trimRecords();
    }
  };

  const start = (spec, { background = false } = {}) => {
    if (closed) throw Object.assign(new Error('子代理运行器已关闭'), { code: 'SUBAGENT_RUNNER_CLOSED' });
    if (!binding) throw Object.assign(new Error('子代理运行器尚未绑定本轮 runAgent 与工具'), { code: 'SUBAGENT_NOT_BOUND' });
    // 接纳时捕获本轮授权；排队期间后续 bind 不改变已接纳子代理使用的模型与工具。
    const captured = binding, subagentId = randomUUID(), now = new Date().toISOString();
    const record = { subagentId, ...spec, status: 'queued', attempts: 0, createdAt: now, updatedAt: now,
      controller: new AbortController(), cancelled: false };
    // Register liveness before the first await: a concurrent same-process
    // reader must never mistake an admitted child for a dead process leftover.
    records.set(subagentId, record);
    liveSubagents.set(liveKey(subagentId), record);
    // A close or batch abort must also drain children still publishing their ID.
    const admitted = persist(record).catch(error => {
      records.delete(subagentId);
      if (liveSubagents.get(liveKey(subagentId)) === record) liveSubagents.delete(liveKey(subagentId));
      throw error;
    });
    const task = admitted.then(() => {
      hasAdmitted = true;
      return execute(record, captured, background);
    });
    tasks.set(subagentId, task);
    void task.then(() => { tasks.delete(subagentId); }, () => { tasks.delete(subagentId); });
    return { record, admitted, task };
  };

  const launchSubagent = async input => {
    const { record, admitted } = start(taskOf(input), { background: true });
    await admitted;
    return { subagentId: record.subagentId, status: 'queued', role: record.role };
  };

  const spawnBatch = async ({ tasks: list, fork } = {}, { signal } = {}) => {
    if (!Array.isArray(list) || !list.length) throw invalid('spawn_subagents_batch 需要非空 tasks 数组');
    if (fork !== undefined && typeof fork !== 'boolean') throw invalid('fork 须为布尔值');
    const specs = list.map(spec => taskOf({ ...spec, fork: spec.fork ?? fork }));
    signal?.throwIfAborted();
    const started = [];
    const onAbort = () => {
      for (const record of started) {
        if (!['completed', 'failed', 'cancelled'].includes(record.status)) {
          record.cancelled = true; record.controller.abort(signal.reason);
        }
      }
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    let outcomes;
    try {
      outcomes = await Promise.allSettled(specs.map(async spec => {
        signal?.throwIfAborted();
        const { record, task } = start(spec);
        started.push(record);
        return task;
      }));
    } finally { signal?.removeEventListener('abort', onAbort); }
    const rejected = outcomes.find(row => row.status === 'rejected');
    if (rejected || signal?.aborted) {
      // A rejected batch has no per-child projection. Keep the unresolved
      // identity visible without forwarding raw provider diagnostics.
      const pending = started.find(record => missingUsage.has(record.error)) ?? started.find(record => record.error?.unknown);
      if (pending) {
        const safe = modelFailure(pending.error, '子代理调用结果或用量未核实，请按原号核对。');
        throw Object.assign(new Error(safe.message), safe, { subagentId: pending.subagentId });
      }
      if (rejected) throw rejected.reason;
      signal.throwIfAborted();
    }
    return { results: started.map(record => {
      const row = { subagentId: record.subagentId, role: record.role, status: record.status, attempts: record.attempts };
      return record.status === 'failed' ? { ...row, error: record.error,
        ...(record.recordPersistError ? { recordPersisted: false, recordPersistError: record.recordPersistError } : {}) } : row;
    }) };
  };

  const list = async () => {
    let entries;
    try { entries = await ops.readdir(directory, { withFileTypes: true }); }
    catch (error) { if (error.code === 'ENOENT') return []; throw error; }
    const rows = [];
    for (const entry of entries) {
      if (!entry.isDirectory() || !ID_PATTERN.test(entry.name)) continue;
      const record = await reconcile(records.get(entry.name) ?? await readJson(recordFile(entry.name), ops));
      if (record) rows.push(publicRecord(record));
    }
    return rows.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  };

  const readResult = async ({ subagentId } = {}) => {
    if (typeof subagentId !== 'string' || !ID_PATTERN.test(subagentId)) throw invalid('请提供本会话返回的 subagentId');
    const record = await reconcile(records.get(subagentId) ?? await readJson(recordFile(subagentId), ops));
    if (!record) throw invalid('子代理不存在或不属于当前作用域', 'SUBAGENT_NOT_FOUND');
    const result = { ...publicRecord(record), resultAvailable: record.status === 'completed' };
    if (record.status === 'completed') {
      const stored = await readJson(resultFile(subagentId), ops);
      if (stored === undefined) throw Object.assign(new Error('子代理结果文件缺失'), { code: 'SUBAGENT_RESULT_MISSING' });
      result.result = stored.value;
    }
    return result;
  };

  const cancel = async ({ subagentId } = {}) => {
    if (typeof subagentId !== 'string' || !ID_PATTERN.test(subagentId)) throw invalid('请提供本会话返回的 subagentId');
    const live = records.get(subagentId);
    const record = await reconcile(live ?? await readJson(recordFile(subagentId), ops));
    if (!record) throw invalid('子代理不存在或不属于当前作用域', 'SUBAGENT_NOT_FOUND');
    if (['queued', 'running'].includes(record.status)) {
      record.cancelled = true;
      record.controller.abort();
    }
    // The only writer may still be committing a completed or unknown outcome.
    await tasks.get(subagentId);
    return { subagentId, status: record.status };
  };

  const close = async () => {
    closed = true;
    for (const record of records.values()) {
      if (!['completed', 'failed', 'cancelled'].includes(record.status)) {
        record.cancelled = true; record.controller.abort();
      }
    }
    await Promise.allSettled([...tasks.values()]);
    return { closed: true };
  };

  const tool = (description, properties, required, executeTool) => Object.assign(executeTool, {
    description, parameters: { type: 'object', properties, required, additionalProperties: false } });
  const string = { type: 'string' }, taskSchema = { type: 'object', properties: {
    role: string, task: string, focus: string, fork: { type: 'boolean' }, attachmentIds: { type: 'array', items: string },
    modelSelection: { type: 'object', additionalProperties: true } }, required: ['role', 'task'], additionalProperties: false };
  const toolsTable = Object.freeze({
    spawn_subagent: tool('启动只读进程内子代理；fork=true 继承已完成父文本历史，默认干净历史。用 read_subagent_result 读取结果。',
      taskSchema.properties, ['role', 'task'], launchSubagent),
    spawn_subagents_batch: tool('并行启动多个只读子代理并等待逐项结束；单路失败不影响其他路。',
      { tasks: { type: 'array', minItems: 1, maxItems: 24, items: taskSchema }, fork: { type: 'boolean' } }, ['tasks'], async (input, context) => {
        const { results } = await spawnBatch(input, context);
        return { results: results.map(modelRecord) };
      }),
    list_subagents: tool('列出当前作用域全部子代理的紧凑状态。', {}, [], async () => {
      const rows = await list();
      return { subagents: rows.map(({ subagentId, role, status, task, attempts, createdAt, updatedAt, error, recordPersistError }) =>
        modelRecord({ subagentId, role, status, task: task.length > 160 ? task.slice(0, 160) + '…' : task,
          attempts, createdAt, updatedAt, error, recordPersistError })) };
    }),
    read_subagent_result: tool('读取一个子代理的状态与完成结果；跨重启可读。', { subagentId: string }, ['subagentId'],
      async input => modelRecord(await readResult(input))),
    cancel_subagent: tool('取消排队或运行中的子代理；已完成或失败的保持不变。', { subagentId: string }, ['subagentId'], cancel),
  });

  const api = Object.freeze({ root: directory, bind, spawn: launchSubagent, spawnBatch, list, readResult, cancel, close,
    get hasAdmitted() { return hasAdmitted; }, tools: toolsTable });
  return api;
}

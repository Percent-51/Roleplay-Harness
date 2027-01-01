import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual as equal } from 'node:util';
import { Worker } from 'node:worker_threads';
import { on } from 'node:events';
import { assertStJson, stError } from '../st-shell-semantics.mjs';
import { needsRepairGrant, repairTarget } from './variable-repair.mjs';

const deny = (code = 'ST_SCRIPT_UPDATE_DENIED') => { throw stError(code, '独立变量更新未提交'); };
const stale = () => deny('ST_SCRIPT_STALE');
const sha = text => createHash('sha256').update(text).digest('hex');
const record = x => x && typeof x === 'object' && !Array.isArray(x);
const validId = value => typeof value === 'string' && value.trim() && value.length <= 256;
const checkSignal = signal => { if (signal.aborted) deny('ST_SCRIPT_ABORTED'); };

// Only race read-only callbacks. Never abandon a write once CAS has started.
async function waitForHost(signal, callback) {
  checkSignal(signal);
  let abort;
  const stopped = new Promise((_, reject) => {
    abort = () => reject(stError('ST_SCRIPT_ABORTED', '取消等待'));
    signal.addEventListener('abort', abort, { once: true });
  });
  try { return await Promise.race([stopped, Promise.resolve().then(() => { checkSignal(signal); return callback(); })]); }
  finally { signal.removeEventListener('abort', abort); }
}

function sourceFor(data, scriptId, digest) {
  const scripts = data.extensions?.tavern_helper?.scripts;
  if (!Array.isArray(scripts)) stale();
  const matches = scripts.filter(item => (item.value ?? item).id === scriptId);
  const wrapper = matches[0], row = wrapper?.value ?? wrapper;
  if (matches.length !== 1 || [wrapper, row].some(item => item.enabled === false || item.disabled === true) ||
      typeof row.content !== 'string' || sha(row.content) !== digest) stale();
  return row.content;
}

// Only project explicit, existing primitive leaves. Sparse array projections
// would reveal unauthorized indexes or silently turn holes into null.
function project(state, paths) {
  if (!Array.isArray(paths) || !paths.length || paths.length > 128) deny();
  const result = {};
  for (const path of paths) {
    if (!Array.isArray(path) || !path.length || path.length > 64) deny();
    let src = state, dest = result;
    for (const [i, key] of path.entries()) {
      if (typeof key !== 'string' || ['__proto__', 'constructor', 'prototype'].includes(key) ||
          !record(src) || !Object.hasOwn(src, key)) deny('ST_SCRIPT_PATCH');
      src = src[key];
      if (i === path.length - 1) {
        if (src !== null && typeof src === 'object' || Object.hasOwn(dest, key)) deny('ST_SCRIPT_PATCH');
        dest[key] = src;
      } else {
        if (!Object.hasOwn(dest, key)) dest[key] = {};
        dest = dest[key];
      }
    }
  }
  return result;
}

function editsFor(variables, proposals, paths) {
  if (!Array.isArray(proposals) || !proposals.length || proposals.length > 16) deny('ST_SCRIPT_PATCH');
  const edits = [];
  for (const proposal of proposals) {
    assertStJson(proposal);
    if (!equal(project(proposal, paths), proposal)) deny('ST_SCRIPT_PATCH');
    for (const path of paths) {
      const read = object => path.reduce((v, key) => v[key], object);
      const value = read(proposal);
      if (value !== read(variables)) edits.push({ path, value });
    }
    variables = proposal;
  }
  if (!edits.length || edits.length > 128) deny('ST_SCRIPT_PATCH');
  return edits;
}

function parseIntent(text) {
  if (Buffer.byteLength(text) > 32768) deny('ST_SCRIPT_GENERATE_LIMIT');
  const payload = JSON.parse(text), rows = payload?.ordered_prompts;
  if (!record(payload) || Object.keys(payload).length !== 1 || !Array.isArray(rows) || !rows.length || rows.length > 16 ||
      rows.some(row => !record(row) || Object.keys(row).length !== 2 || !['assistant', 'user'].includes(row.role) ||
        typeof row.content !== 'string' || !row.content.trim())) deny('ST_SCRIPT_GENERATE_DENIED');
  return rows;
}

async function proxy(updater, rows, signal) {
  const timeout = updater.generateTimeoutMs ?? 15000;
  if (!Number.isSafeInteger(timeout) || timeout < 1 || timeout > 15000) deny('ST_SCRIPT_GENERATE_LIMIT');
  const controller = new AbortController(), combined = AbortSignal.any([signal, controller.signal]);
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    let result;
    try {
      result = await waitForHost(combined, () => updater.generateRaw({ ordered_prompts: rows, signal: combined }));
    } catch {
      checkSignal(signal);
      deny(controller.signal.aborted ? 'ST_SCRIPT_GENERATE_TIMEOUT' : 'ST_SCRIPT_GENERATE_FAILED');
    }
    if (typeof result !== 'string' || !result.trim()) deny('ST_SCRIPT_GENERATE_FAILED');
    if (Buffer.byteLength(result) > 16384) deny('ST_SCRIPT_GENERATE_LIMIT');
    return result;
  } finally { clearTimeout(timer); }
}

async function execute(source, input, generationType, generate, signal) {
  checkSignal(signal);
  const worker = new Worker(new URL('./script-updater-worker.mjs', import.meta.url), {
    workerData: { source, input, generationType }, env: {}, execArgv: [], resourceLimits: { maxOldGenerationSizeMb: 64 },
  });
  const timeout = new AbortController();
  let remaining = 3000, start = performance.now(), called = false;
  const arm = () => setTimeout(() => timeout.abort(), remaining);
  let timer = arm();
  const messages = on(worker, 'message', { signal: AbortSignal.any([signal, timeout.signal]), close: ['exit'] });
  try {
    for await (const [result] of messages) {
      clearTimeout(timer);
      remaining -= performance.now() - start;
      if (remaining <= 0) deny('ST_SCRIPT_TIMEOUT');
      if (result.code) deny(result.code);
      if (!result.intent) return result.proposals;
      if (!generate) deny('ST_SCRIPT_GENERATE_DENIED');
      if (called) deny('ST_SCRIPT_GENERATE_LIMIT');
      called = true;
      const reply = await generate(parseIntent(result.intent));
      checkSignal(signal);
      start = performance.now(); timer = arm();
      worker.postMessage(reply);
    }
    deny('ST_SCRIPT_RUNTIME');
  } catch (error) {
    checkSignal(signal);
    if (timeout.signal.aborted) deny('ST_SCRIPT_TIMEOUT');
    throw error;
  } finally {
    clearTimeout(timer);
    await worker.terminate();
  }
}

// This entry is called only by the successful live generation path. No public
// replay API: neither imported rows nor restored operation IDs can request work.
export async function runScriptUpdate(job) {
  const deadline = new AbortController();
  const timer = setTimeout(() => deadline.abort(), 18000);
  try {
    return await processEvent({ ...job, signal: AbortSignal.any([job.signal, deadline.signal]) });
  } catch (error) {
    if (deadline.signal.aborted) deny('ST_SCRIPT_TIMEOUT');
    throw error;
  } finally { clearTimeout(timer); }
}

async function processEvent({ updater, compiled, scope, snapshot, current, generationType, definitionRevision, worldbookRevision,
  definitionFor, worldbookFor, readCommittedSnapshot, assertAccess, signal, submit }) {
  const row = snapshot.messages.at(-1), swipeId = row.swipe_id ?? 0;
  if (row.variableUpdate?.status !== 'missing' || !row.settlementCheckpoint || needsRepairGrant(compiled, row, swipeId) ||
      row.variableRepairLog?.some(r => r.swipeId === swipeId) || !equal(snapshot.state, row.settlementCheckpoint.state))
    return { status: 'skipped', code: 'ST_SCRIPT_INELIGIBLE' };
  const { scriptId } = updater, data = compiled.card.data;
  const report = compiled.pendingRuntime?.scriptDiagnostics?.find(r => r.scriptId === scriptId);
  if (!validId(scriptId) || !report?.enabled || report.kind === 'stage-app' || !report.dependencies.includes('event') || report.embeddedHints.length ||
      report.blockers.some(code => ['remote-loader', 'module-unsupported', 'unparsed'].includes(code))) deny('ST_SCRIPT_UNSUPPORTED');
  if (report.bytes > 1048576) deny('ST_SCRIPT_LIMIT');
  const { digest } = report, cardVersion = data.character_version ?? '';
  const source = sourceFor(data, scriptId, digest);
  const target = { messageId: row.id, swipeId, expectedRevision: snapshot.revision, operationId: randomUUID() };
  const binding = Object.freeze({ ...target, scope, scriptId, digest, cardVersion, definitionRevision, worldbookRevision, version: 1 });
  const body = row.content;
  const checkTarget = saved => {
    checkSignal(signal);
    const latest = current();
    if (latest !== snapshot || latest.messages.at(-1).content !== body) stale();
    repairTarget(latest, { ...target, patch: null }, false);
    if (saved !== undefined) {
      const last = saved?.messages?.at(-1);
      if (saved?.revision !== target.expectedRevision || !equal(last, row) || !equal(saved.state, snapshot.state) ||
          !equal(saved.cardVariableDomains, snapshot.cardVariableDomains)) stale();
    }
  };
  async function grant(capability) {
    const request = Object.freeze({ ...binding, capability });
    const value = structuredClone(await waitForHost(signal, () => updater.authorize?.(request)));
    // A catch-all callback returning the update grant must not sign off on a
    // second, billable capability. The two grant shapes are disjoint.
    const keys = capability === 'script.generate' ? ['grantVersion'] : ['grantVersion', 'historyLimit', 'paths'];
    if (!record(value) || !equal(Object.keys(value).sort(), keys) || !validId(value.grantVersion) ||
        await waitForHost(signal, () => assertAccess(request)) !== true)
      deny(capability === 'script.generate' ? 'ST_SCRIPT_GENERATE_DENIED' : 'ST_SCRIPT_UPDATE_DENIED');
    return value;
  }
  checkTarget();
  const update = await grant('script.update');
  const { paths, historyLimit } = update;
  if (!Number.isSafeInteger(historyLimit) || historyLimit < 1 || historyLimit > 16) deny();
  const variables = project(snapshot.state, paths);
  const usesModel = report.dependencies.includes('model');
  const model = usesModel ? await grant('script.generate') : null;
  if (usesModel && typeof updater.generateRaw !== 'function') deny('ST_SCRIPT_GENERATE_DENIED');
  const verify = async saved => {
    checkTarget(saved);
    const definition = definitionFor && await waitForHost(signal, definitionFor);
    if (definitionFor && definition?.revision !== definitionRevision ||
        worldbookFor && ((await waitForHost(signal, worldbookFor)).revision ?? null) !== worldbookRevision) stale();
    const latest = definitionFor ? definition?.data : data;
    if (!latest || (latest.character_version ?? '') !== cardVersion) stale();
    sourceFor(latest, scriptId, digest);
    for (const path of paths) {
      if (await waitForHost(signal, () => assertAccess({ ...binding, capability: 'state.edit', path: [...path] })) !== true) deny();
    }
    if (usesModel && (!equal(model, await grant('script.generate')) ||
        await waitForHost(signal, () => assertAccess({ ...binding, capability: 'model.generate' })) !== true)) deny('ST_SCRIPT_GENERATE_DENIED');
    if (!equal(update, await grant('script.update'))) deny();
    checkTarget();
  };
  await verify();
  const messages = [];
  for (let i = snapshot.messages.length - 1; i >= 0 && messages.length < historyLimit; i--) {
    const message = snapshot.messages[i];
    if (message.is_hidden || !['user', 'assistant'].includes(message.role)) continue;
    if (message.content.length > 131072) deny('ST_SCRIPT_LIMIT');
    messages.unshift({ message_id: i, role: message.role, message: message.content });
  }
  const input = JSON.stringify({ messages, variables, canGenerate: usesModel });
  if (Buffer.byteLength(input) > 131072) deny('ST_SCRIPT_LIMIT');
  const generate = usesModel && (async rows => {
    await verify();
    const reply = await proxy(updater, rows, signal);
    await verify();
    return reply;
  });
  const proposals = await execute(source, input, generationType, generate, signal);
  const saved = readCommittedSnapshot && await waitForHost(signal, () => readCommittedSnapshot({ scope, signal }));
  if (readCommittedSnapshot && !saved) stale();
  await verify(saved);
  const edits = editsFor(variables, proposals, paths);
  return submit({ ...target, patch: { kind: 'script', edits } }, Object.freeze({ binding, signal, verify }));
}

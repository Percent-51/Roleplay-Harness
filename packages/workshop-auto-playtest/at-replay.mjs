import { mkdir, mkdtemp } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual as same } from 'node:util';
import { fields, hostError, required, authorize, privateCall } from '../desktop-product/batch1-02-host-support.mjs';
import { checkedPath } from '../desktop-product/rph-0.2-real-host-files.mjs';
import { promptJson } from '../prompt-cache/prompt-json.mjs';
import { createAgentTavernHost02, createAgentTavernModelBackend02 } from '../desktop-product/rph-0.2-agent-tavern-host.mjs';

const failed = () => hostError('WORKSHOP_REPLAY_FAILED', '隔离回放未完成，请核对保存点和分岗结果');
const drainError = () => hostError('WORKSHOP_REPLAY_DRAIN', '回放宿主关闭未获确认，请停用本实例');
const stale = () => hostError('WORKSHOP_REPLAY_STALE', '请重新读取草稿、底本和已结清的保存点');
const changes = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(key => !same(a[key], b[key]));

// Only native AT envelopes count, never directory entries or prose matches.
function injection(messages, pack, target) {
  if (pack.settingInjection || messages.some(row => row.kind === 'worldbook')) return null;
  let card, tail;
  try {
    card = promptJson(messages[0].content, row => Array.isArray(row.constantWorldbook)).value;
    tail = promptJson(messages.findLast(row => row.role === 'user').content,
      row => Array.isArray(row.recalledWorldbook) && row.authoritativeState).value;
  } catch { return null; }
  const ids = new Set([...card.constantWorldbook, ...tail.recalledWorldbook].map(row => row.id));
  return { indexes: pack.worldbook.flatMap((row, i) => ids.has(row.id) ? [i] : []), target: ids.has(target) };
}

function difference(a, b) {
  return { changedCalls: changes(a.calls, b.calls).map(Number), changedVariables: changes(a.state, b.state).length,
    sameProgress: same(a.progress, b.progress) };
}

async function run({ root, checkpoint, pack, text, target, group, signal, controls, requestId }) {
  signal.throwIfAborted();
  const { workspaceId, workId, sessionId } = checkpoint.scope;
  const ref = { workId, sessionId };
  const dataRoot = await mkdtemp(join(root, 'at-replay-'));
  const calls = [], pending = new Set();
  let rejected = false;
  const reply = async request => {
    const { signal: transportSignal, callContext: { role, phase }, ...payload } = request;
    signal.throwIfAborted();
    if (!['writer', 'settlement', 'options'].includes(role)) throw failed();
    calls.push(structuredClone({ role, phase, ...payload }));
    await controls.beforeReply?.({ group, role, signal });
    signal.throwIfAborted(); transportSignal?.throwIfAborted();
    return { finishReason: 'stop', text: controls.replies[role] };
  };
  const model = { assertModelSelection: () => true, settings: { readCatalog: async () => ({ ok: true, value: { groups: [] } }) },
    transport: { run(request) {
      const task = reply(request);
      pending.add(task);
      task.then(() => pending.delete(task), () => { rejected = true; pending.delete(task); });
      return task;
    } } };
  const backend = createAgentTavernModelBackend02({ dataRoot, model, compactRuleBudget: true });
  const host = await createAgentTavernHost02({ dataRoot, workspaceId, packs: [pack], pluginsEnabled: false,
    worldbookSelection: { seed: 'workshop-replay', cursor: 0 },
    backend: { ...backend, settle: input => backend.settle({ ...input, maxJsonRetries: 0 }) } });
  let cancellation;
  const cancel = () => { cancellation = Promise.resolve().then(() => host.cancel(ref)).catch(() => { rejected = true; }); };
  try {
    host.bindCardCapabilityGate({ isGranted: () => false });
    const store = host.agentStoreFor({ workId });
    store.restoreSavedSession(structuredClone(checkpoint));
    await host.open(ref);
    signal.throwIfAborted();
    signal.addEventListener('abort', cancel, { once: true });
    await host.send({ ...ref, text, requestId, modelSelection: { provider: 'offline', model: 'fixture' } }, undefined, signal);
    await host.closeSession(ref);
    signal.throwIfAborted();
    const saved = store.read(sessionId), last = saved.turns.at(-1);
    if (rejected || saved.turns.length !== checkpoint.nativeSave.turns.length + 1 || !last.settled || last.optionsFailure ||
        last.settlementPartial || last.stateDeltaSkipped?.length ||
        last.submitRequestId !== requestId || !calls.some(call => call.role === 'writer')) throw failed();
    return { calls, state: saved.state, progress: saved.progress, summary: {
      calls: calls.map(({ role, messages }) => ({ role, messageBytes: Buffer.byteLength(JSON.stringify(messages)),
        ...(role === 'writer' && { injection: injection(messages, pack, target) }) })),
      changedVariables: changes(checkpoint.nativeSave.state, saved.state).length, usage: null, cache: null, cost: null } };
  } finally {
    signal.removeEventListener('abort', cancel);
    await cancellation;
    try { await host.close(); }
    catch { throw drainError(); }
    finally { await Promise.allSettled([...pending]); }
  }
}

export function createAtReplay({ root, workspaceId, readSource, assertAccess, readReplayCheckpoint, controls = {} }) {
  const replies = { writer: '我停下来，听了听周围的动静。',
    settlement: JSON.stringify({ stateDelta: controls.stateDelta ?? {}, advanceOutline: false }),
    options: JSON.stringify({ options: ['观察', '询问', '等待', '回想'].map(label => ({ label, input: '我想' + label + '。' })) }) };
  let active, retired = false;
  async function compare(input, signal) {
    fields(input, ['scope', 'expectedRevision', 'expectedSourceRevision', 'expectedSaveRevision', 'text', 'patch']);
    const { scope, patch, text, expectedRevision, expectedSourceRevision, expectedSaveRevision } = input;
    const keys = ['workspaceId', 'runtimeId', 'workId', 'sessionId', 'branchId'];
    fields(scope, keys); fields(patch, ['entryId', 'before', 'value']);
    for (const key of keys) required(scope[key], key);
    required(text, 'text'); required(patch.entryId, 'entryId'); required(patch.value, 'value');
    if (scope.workspaceId !== workspaceId || scope.runtimeId !== 'agent-tavern' ||
        ![expectedRevision, expectedSourceRevision, expectedSaveRevision].every(Number.isSafeInteger)) throw stale();
    const source = { runtimeId: scope.runtimeId, workId: scope.workId };
    const read = async () => {
      signal.throwIfAborted();
      await authorize(assertAccess, source);
      const draft = await privateCall(() => readSource(source, { includePng: false }), 'WORKSHOP_REPLAY_SOURCE', '草稿不可读');
      const pack = structuredClone(draft.card);
      signal.throwIfAborted();
      const checkpoint = structuredClone(await privateCall(() => readReplayCheckpoint({ ...scope }), 'WORKSHOP_REPLAY_SOURCE', '保存点不可读'));
      const save = checkpoint?.nativeSave;
      if (!same(scope, checkpoint?.scope) || !save || save.revision !== expectedSaveRevision || save.pendingInput ||
          save.turns.at(-1)?.pendingArchive || Object.values(save.hostRequests ?? {}).some(row => row.state === 'accepted' && !row.reviewed) ||
          save.turns.some(turn => !turn.settled) || draft.revision !== expectedRevision || draft.sourceChanged ||
          draft.sourceRevision !== expectedSourceRevision || draft.draftOnly || pack.id !== scope.workId ||
          pack.version !== save.packVersion || pack.stCompatibility || pack.naturalOwners) throw stale();
      return { checkpoint, pack };
    };
    const original = await read();
    const candidate = structuredClone(original.pack);
    const entries = candidate.worldbook.filter(row => row.id === patch.entryId);
    if (entries.length !== 1 || entries[0].text !== patch.before || patch.before === patch.value) throw stale();
    entries[0].text = patch.value;
    await mkdir(await checkedPath(root), { recursive: true });
    const requestId = randomUUID();
    const play = (group, pack) => run({ root, checkpoint: original.checkpoint, pack: structuredClone(pack), text,
      target: patch.entryId, group, signal, controls: { replies, beforeReply: controls.beforeReply }, requestId });
    const baseline = await play('baseline', original.pack);
    const control = await play('control', original.pack);
    const check = difference(baseline, control);
    const stable = !check.changedCalls.length && !check.changedVariables && check.sameProgress;
    const changed = stable ? await play('candidate', candidate) : null;
    if (!same(original, await read())) throw stale();
    signal.throwIfAborted();
    if (!stable) return { status: 'unstable', check, baseline: baseline.summary, control: control.summary };
    return { status: 'completed', check, baseline: baseline.summary, control: control.summary,
      candidate: changed.summary, difference: difference(baseline, changed) };
  }
  return {
    async compare(input, { signal } = {}) {
      if (retired || active) throw hostError('WORKSHOP_REPLAY_BUSY', '回放正在运行或已关闭');
      const controller = new AbortController();
      const stop = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
      const snapshot = structuredClone(input);
      const task = Promise.resolve().then(() => compare(snapshot, stop));
      active = { controller, task };
      try { return await task; }
      catch (error) {
        if (error?.code === 'WORKSHOP_REPLAY_DRAIN') { retired = true; throw drainError(); }
        if (stop.aborted) throw hostError('WORKSHOP_REPLAY_CANCELLED', '回放已取消');
        if (error?.code === 'WORKSHOP_REPLAY_STALE') throw stale();
        if (error?.code === 'HOST_02_ACCESS') throw hostError(error.code, '宿主未授权本次操作');
        if (error?.code === 'HOST_02_INPUT') throw hostError(error.code, '回放参数无效');
        if (error?.code === 'WORKSHOP_REPLAY_SOURCE') throw hostError(error.code, '草稿或保存点不可读');
        throw failed();
      } finally { active = undefined; }
    },
    async retire() {
      retired = true;
      if (!active) return;
      active.controller.abort();
      try { await active.task; }
      catch (error) { if (error?.code === 'WORKSHOP_REPLAY_DRAIN') throw drainError(); }
    },
  };
}

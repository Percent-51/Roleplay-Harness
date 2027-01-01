import { mkdir, readFile } from 'node:fs/promises';
import { AsyncLocalStorage } from 'node:async_hooks';
import { join } from 'node:path';
import { hostError } from './batch1-02-host-support.mjs';
import { checkedPath } from './rph-0.2-real-host-files.mjs';
import { createLwnHost } from './lwn/host.mjs';
import { checkStoryFile } from '../storage-port/story-owner.mjs';
import { modelOutputLimit } from './model-request-capacity.mjs';

const runtimeId = 'cooperative-rp-runtime';
const campus = new URL('../cooperative-rp-runtime/works/packages/apocalypse/lwn-campus.json', import.meta.url);
const dorm = new URL('lwn-dorm.json', campus);
const dormWithRelations = new URL('lwn-dorm-next.json', campus);
// 专属宿主可以先试验新版。公共入口必须同时登记该版使用的整份作品。
const previewWorks = new Map([
  ['p2b2r2', dorm], ['b13', dorm],
  ['b16', dormWithRelations], ['b17', dormWithRelations], ['b18', dormWithRelations],
  ['b23', campus], ['b26', campus], ['b28', campus], ['flow1', campus], ['flow2', campus], ['flow4', campus],
  ['play', campus], ['play3', campus], ['theatre', campus], ['theatre-guest', campus], ['theatre-relay', campus],
  ['theatre-parting', campus], ['theatre-draft', campus], ['theatre-continue', campus], ['preview', campus],
]);

// 工程联调沿用指定窗口。成品不把某台测试机的模型容量带给其他玩家。
export async function createLwnPreview02({ dataRoot, workspaceId, origin, model, readMain, contextWindow, maxTokens, experiment,
  additionalWorks, retainedWorks }) {
  const route = new AsyncLocalStorage();
  const byModel = experiment === 'preview' && contextWindow === undefined && maxTokens === undefined;
  const port = await createLwnRuntimePort02({ dataRoot, workspaceId, origin, contextWindow, maxTokens, experiment, additionalWorks, retainedWorks,
    ...(byModel && { readWindow: () => route.getStore().window }),
    runModel(packet) {
      const { submitRequestId } = packet.callContext;
      // Only the shipping foreground and actor roles have a matching insight category.
      const insightRole = packet.role === 'player' ? 'host' : packet.role === 'actor' ? 'actor' : undefined;
      // 引擎已计入每次派发；传输层不得在同一额度内另发一次。
      return model.transport.run({ ...packet, modelSelection: route.getStore().selection, llmRetry: { maxRetries: 0 },
        ...(experiment === 'preview' && insightRole && { contextInsight: { scene: 'lw', role: insightRole } }),
        // The planning reserve isn't an output cap. Size the actual request after encoding its input.
        ...(byModel && { maxTokens: undefined }),
        callContext: { ...packet.callContext, requestId: submitRequestId } });
    } });
  const submit = port.play.playSubmit;
  port.play.playSubmit = async (input, options, signal) => {
    const selection = input.modelSelection ?? await readMain();
    if (!selection || !await model.assertModelSelection(selection))
      throw hostError('MODEL_NOT_CONFIGURED', '请先配置本轮模型');
    const catalog = await model.settings.readCatalog();
    const provider = catalog.value.groups.find(row => row.id === selection.provider);
    const info = provider?.models.find(row => row.id === selection.model);
    if (!Number.isSafeInteger(info?.contextWindow) || info.contextWindow <= 1 || !byModel && info.contextWindow < contextWindow)
      throw hostError('LWN_WINDOW', '当前模型未确认支持作品所需上下文');
    if (info.max_output_tokens !== undefined && maxTokens > info.max_output_tokens)
      throw hostError('MODEL_OUTPUT_CAP_INVALID', '当前模型声明的输出上限不足以支持作品的输出预算');
    signal?.throwIfAborted();
    const window = byModel && { contextWindow: info.contextWindow,
      maxTokens: Math.min(modelOutputLimit(info, 0), Math.floor(info.contextWindow / 2)) };
    return route.run({ selection, window }, () => submit(input, options, signal));
  };
  return port;
}

// 仅由受信装配层注入模型、预算及实例根，不接收客户端作品路径。
export async function createLwnRuntimePort02({ dataRoot, workspaceId, runModel, contextWindow, maxTokens, countTokens, onUsage, origin,
  experiment = 'p2b2r2', additionalWorks, retainedWorks, readWindow }) {
  const workFile = previewWorks.get(experiment);
  if (!workFile) throw hostError('LWN_EXPERIMENT', '这个预览版本尚未配套作品。');
  for (const list of [additionalWorks, retainedWorks]) {
    if (list !== undefined && (experiment !== 'preview' || !Array.isArray(list)))
      throw hostError('LWN_WORK', '仅正式活世界入口可登记完整作品列表。');
  }
  // The model can change between turns. Its replacement host must compile
  // the same sources even if the launcher subsequently edits its own list.
  const [additions, retained] = structuredClone([additionalWorks ?? [], retainedWorks ?? []]);
  const namespace = experiment === 'preview' ? 'lwn-preview' : 'lwn';
  const storageRoot = await checkedPath(join(dataRoot, 'native', namespace));
  await mkdir(storageRoot, { recursive: true });
  const works = [JSON.parse(await readFile(workFile, 'utf8')), ...additions];
  // The LWN owner captures its window at construction. Before a model exists the
  // view-only instance can read saves, but no request can use these dimensions.
  let limits = readWindow ? { contextWindow: 131072, maxTokens: 32768 } : { contextWindow, maxTokens };
  const create = window => createLwnHost({ storageRoot, workspaceId, works, retainedWorks: retained,
    runModel, ...window, countTokens, onUsage, experiment });
  let host = create(limits), active = 0, retired = false, epoch = 0;
  const views = new Map();
  const checkFile = ({ workId, sessionId }, created = false) =>
    checkStoryFile(storageRoot, { namespace, workspaceId, workId, sessionId }, { created });
  async function open(input) {
    const creating = !Object.hasOwn(input, 'sessionId');
    if (!creating) checkFile(input);
    const view = await host.open(input);
    if (creating) checkFile(view, true);
    return view;
  }
  async function listSessions(input) {
    return (await host.listSessions(input)).map(row => {
      if (row.unavailable) return row;
      try { checkFile(row); return row; }
      catch (error) {
        if (error.code !== 'PLAY_SCOPE_INVALID') throw error;
        return { runtimeId, workId: row.workId, sessionId: row.sessionId, title: row.title,
          unavailable: true, code: error.code };
      }
    });
  }
  async function send(input, options, signal) {
    if (retired) throw hostError('LWN_CLOSED', '请重新打开存档');
    const next = readWindow?.();
    const change = next && (next.contextWindow !== limits.contextWindow || next.maxTokens !== limits.maxTokens);
    if (change && active) throw hostError('TURN_BUSY', '请等待当前生成结束再切换模型');
    active++;
    try {
      if (change) {
        const previous = host;
        host = create(next);
        limits = next;
        epoch++;
        await previous.close();
        if (retired) throw hostError('LWN_CLOSED', '请重新打开存档');
        signal?.throwIfAborted();
      }
      checkFile(input);
      return await host.send(input, signal);
    } finally { active--; }
  }
  async function readHistory(method, input) {
    const id = input.scope?.sessionId;
    if (id !== undefined) checkFile(input.scope);
    if (views.has(id) && views.get(id) !== epoch) {
      const current = epoch;
      // Reattach an already open reader. snapshot (not open) refuses a stale branch.
      await host.snapshot(input.scope);
      if (retired || epoch !== current || !views.has(id)) throw hostError('PLAY_SCOPE_INVALID', '请重新打开存档');
      views.set(id, current);
    }
    return host.readHistory(method, input);
  }
  function readSubmitContext({ runtimeId, workId, sessionId }) {
    if (typeof sessionId !== 'string' || !sessionId.trim()) throw hostError('PLAY_SCOPE_INVALID', '请指定已有存档');
    return open({ runtimeId, workId, sessionId });
  }
  async function playRead(input) {
    if (input.branchId !== undefined) {
      checkFile(input);
      return host.snapshot(input);
    }
    const active = await readSubmitContext(input);
    if (input.requestId === undefined && input.memoryScope === undefined) return active;
    return host.snapshot({ ...input, branchId: active.branchId });
  }
  async function close(input) {
    const result = await host.closeSession(input);
    views.delete(input.sessionId);
    return { ...result, status: 'closed' };
  }
  const ready = ({ runtimeId, workId, sessionId, branchId }) => ({ runtimeId, workId, sessionId, branchId, status: 'ready' });
  const project = read => async (...args) => {
    const owner = epoch;
    const view = await read(...args);
    if (readWindow && !retired) views.set(view.sessionId, owner);
    return { ...view, protocol: 'lwn/v1', revision: String(view.revision),
      messages: view.messages.map(message => ({ ...message, messageId: message.id })),
      generation: { runId: null, ...view.generation } };
  };
  return {
    library: {
      getStatus: () => ({ runtimeId, state: 'ready' }),
      listWorks: () => host.listWorks().map(row => ({ ...row, canEdit: false, canOpen: true, missing: [] })),
      listSessions,
      async open(input) {
        if (input.intent === 'edit') throw hostError('PLAY_OPERATION_UNSUPPORTED', '作品不支持编辑');
        const url = origin() + '/rph-0.2';
        const snapshot = Object.hasOwn(input, 'sessionId') ? await playRead(input) : await open(input);
        return { ...ready(snapshot), view: { url } };
      },
      confirmOpen: async input => ready(await playRead(input)), close,
    },
    play: {
      playStatus: () => ({ runtimeId, protocol: 'lwn/v1', unifiedPlay: true, canCreate: true, requestOutcomeQuery: true,
        chatFork: true, archiveExport: false, turnModeSelection: false, works: host.listWorks(),
        playMethods: ['playStatus', 'playOpen', 'playRead', 'playSubmit', 'playCancel', 'playClose', 'playFork'] }),
      readLwnHistory: readHistory,
      readSubmitContext: project(readSubmitContext), playRead: project(playRead), playOpen: project(open),
      playFork: project(input => { checkFile(input); return host.fork(input); }), playClose: close,
      acceptsSubmitSignal: true, playSubmit: project(send),
      playProgress(input) {
        checkFile(input);
        const active = host.progress(input);
        if (!active) return null;
        // Do not expose private actor opportunities or the number of model calls.
        const waiting = active.stage === 'waiting';
        return { stage: waiting ? 'waiting' : 'model', version: waiting ? 0 : 1, elapsedMs: active.elapsedMs };
      },
      playCancel: project(input => { checkFile(input); return host.cancel(input); }), playAction: host.action, playExport: host.exportSaved,
    },
    close() { retired = true; views.clear(); return host.close(); },
  };
}

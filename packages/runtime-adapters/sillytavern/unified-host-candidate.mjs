import { createSillyTavernAdapter } from './index.mjs';
import { createStUnifiedRpcHost, createStUnifiedRpcBridgeHandler, ST_PLAY_RPC_PREFIX } from './unified-rpc.mjs';
import { exportStSavedWork } from './saved-work-export.mjs';

const copy = value => JSON.parse(JSON.stringify(value));
const fail = (code, message, retryable = false) => Object.assign(new Error(message), { code, retryable });
async function readBody(request) {
  const chunks = []; let size = 0;
  for await (const chunk of request) {
    const bytes = Buffer.from(chunk); size += bytes.length;
    if (size > 8 * 1024 * 1024) throw fail('ST_PLAY_RPC_BODY_LIMIT', 'ST unified receipt exceeds the 8 MiB transport limit');
    chunks.push(bytes);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

/**
 * New, cold host candidate. Existing factory/exports and old callers are intact.
 * executionServiceFactory must install the dedicated boot and its native-close
 * hook; constructor never starts it. No enabled capability is inferred from Mock.
 */
export function createStUnifiedHostCandidate({ nativeOptions, executionServiceFactory,
  createNativeAdapter = createSillyTavernAdapter, rpcFactory = () => createStUnifiedRpcHost(),
  memoryBinding = null, memoryBridgeFactory = null, unifiedPlayEnabled = false, forkEnabled = false, exportEnabled = false }) {
  if (typeof executionServiceFactory !== 'function') throw fail('ST_PLAY_BINDING_REQUIRED', 'Dedicated execution serviceFactory is required');
  let active = null, opening = false, closePromise = null, newOutcomeUnknown = false;
  const workspaceId = nativeOptions?.workspaceId;
  forkEnabled = forkEnabled && typeof workspaceId === 'string' && workspaceId.trim().length > 0;
  const scopeFor = view => ({ workspaceId, runtimeId: 'sillytavern', workId: view.workId, sessionId: view.sessionId, branchId: view.sessionId });
  const native = createNativeAdapter({ ...nativeOptions, preparationExitEnabled: true, serviceFactory: options => {
    const originalOnBridge = options.onBridge;
    const memoryBridge = memoryBinding?.enabled && memoryBridgeFactory?.({ binding: memoryBinding, originalOnBridge,
      originalBeforeProxy: options.beforeProxy, readBody, getIdentity: () => active });
    return executionServiceFactory({ ...options, async onBridge(request, response, url) {
      if (memoryBridge && await memoryBridge(request, response, url)) return;
      if (url.pathname.startsWith(ST_PLAY_RPC_PREFIX)) {
        if (!active) { response.writeHead(409).end(JSON.stringify({ ok: false,
          error: { code: 'ST_PLAY_RPC_UNBOUND', message: 'ST unified player is not bound', retryable: false } })); return; }
        const handler = createStUnifiedRpcBridgeHandler({ host: active.rpc, originalOnBridge,
          originalBeforeProxy: options.beforeProxy, readBody });
        if (await handler(request, response, url)) return;
      }
      return originalOnBridge(request, response, url);
    } });
  } });
  function bound(input) {
    if (!active || input.workId !== active.workId || input.sessionId !== active.sessionId) {
      throw fail('ST_PLAY_IDENTITY', 'ST host operation does not match the bound native session');
    }
    return active;
  }
  function mounting(view) {
    return { runtimeId: 'sillytavern', workId: view.workId, sessionId: view.sessionId,
      revision: view.mountRevision, messages: [], generation: { state: 'idle', runId: null },
      surface: view.preparation, actions: [], execution: view.execution, readiness: 'mounting',
      ...(workspaceId && { memoryScope: scopeFor(view) }) };
  }
  function withExecution(view, snapshot) {
    if (snapshot?.runtimeId !== 'sillytavern' || snapshot.workId !== view.workId || snapshot.sessionId !== view.sessionId) {
      throw fail('ST_PLAY_NATIVE_IDENTITY', 'ST browser snapshot differs from the original native binding');
    }
    return { ...snapshot, surface: snapshot.surface ?? view.preparation, execution: view.execution, readiness: 'ready',
      ...(workspaceId && { memoryScope: scopeFor(view) }) };
  }
  function ready(input) {
    const view = bound(input);
    if (view.failure) throw view.failure;
    if (view.stage !== 'ready') throw fail('ST_PLAY_MOUNTING', 'ST dedicated document has not confirmed runtime readiness', true);
    if (closePromise) throw fail('ST_PLAY_BUSY', 'ST native close is still pending', true);
    return view;
  }
  async function invoke(method, input) {
    const view = ready(input);
    const snapshot = withExecution(view, await view.rpc.call(method, input));
    view.lastGeneration = snapshot.generation.state;
    return snapshot;
  }
  return {
    ...native,
    async getStatus() {
      const status = await native.getStatus();
      return { ...status, unifiedPlay: unifiedPlayEnabled === true,
        ...(unifiedPlayEnabled === true && { requestOutcomeQuery: true }) };
    },
    async playStatus() {
      const status = await native.getStatus();
      return { runtimeId: 'sillytavern', unifiedPlay: unifiedPlayEnabled === true && status.state === 'ready',
        canCreate: unifiedPlayEnabled === true && status.state === 'ready', requestOutcomeQuery: true,
        ...(forkEnabled && { chatFork: true, forkOrder: 'before-close' }),
        archiveExport: exportEnabled && !!workspaceId,
        playMethods: ['playStatus', 'playOpen', 'playRead', 'playSubmit', 'playCancel', 'playAction', 'playClose', ...(forkEnabled ? ['playFork'] : []), ...(exportEnabled && workspaceId ? ['playExport'] : [])] };
    },
    async playOpen(input) {
      const replacement = active;
      const reattach = replacement && input.intent === 'resume' && input.workId === replacement.workId &&
        input.sessionId === replacement.sessionId && !['running', 'cancelling'].includes(replacement.lastGeneration) &&
        native.canResumeUnifiedView?.(input) === true;
      if (opening || (active && !reattach) || closePromise) throw fail('ST_PLAY_BUSY', 'Keep or explicitly close the current ST session before another open');
      if (!['new', 'resume'].includes(input.intent)) throw fail('ST_PLAY_INVALID_INPUT', 'ST unified play supports new or resume');
      if (newOutcomeUnknown && input.intent === 'new') throw fail('ST_PLAY_OPEN_OUTCOME_UNKNOWN', 'Inspect the original native session result before another new ST open');
      opening = true;
      try {
        // Original adapter creates/selects the session ONCE and retains its data
        // lock/read-snapshot contract. No browser-side second "new" call follows.
        const opened = await native.open(input);
        if (opened?.runtimeId !== 'sillytavern' || opened.workId !== input.workId || typeof opened.sessionId !== 'string' ||
            (input.intent === 'resume' && opened.sessionId !== input.sessionId)) {
          throw fail('ST_PLAY_NATIVE_IDENTITY', 'Original ST open did not confirm the requested native identity');
        }
        const url = new URL(opened.view.url); url.searchParams.set('unifiedExecution', '1');
        const preparationToken = globalThis.crypto.randomUUID();
        url.searchParams.set('unifiedPreparation', preparationToken);
        const preparationURL = new URL('/__managed/unified-execution/work.html', url.origin);
        preparationURL.hash = new URLSearchParams({ workSurface: preparationToken }).toString();
        const view = { workId: opened.workId, sessionId: opened.sessionId, rpc: rpcFactory(), stage: 'mounting', failure: null,
          mountRevision: globalThis.crypto.randomUUID(), execution: { kind: 'frame', url: url.href, title: 'ST运行文档' },
          preparation: { kind: 'frame', url: preparationURL.href, title: 'ST原生确认' } };
        view.rpc.bind(view);
        if (reattach) replacement.rpc.retire();
        active = view;
        // Capture failures immediately, without awaiting before the shell can
        // mount its execution frame. Mounting is not an empty ready transcript.
        view.mount = Promise.resolve().then(() => native.confirmOpen(view)).then(async confirmed => {
          if (active !== view) throw fail('ST_DOCUMENT_REPLACED', 'ST unified view was replaced before mounting', true);
          if (closePromise) throw fail('ST_PREPARATION_CANCELLED', 'ST native preparation is closing before the player runtime opens', true);
          if (confirmed.workId !== view.workId || confirmed.sessionId !== view.sessionId) {
            throw fail('ST_PLAY_NATIVE_IDENTITY', 'Original ST locate confirmation changed identity');
          }
          const first = await view.rpc.call('playOpen', { workId: view.workId, sessionId: view.sessionId, intent: 'resume' });
          withExecution(view, first);
          if (active !== view) throw fail('ST_DOCUMENT_REPLACED', 'ST unified view changed before runtime readiness', true);
          view.stage = 'ready';
          view.lastGeneration = first.generation.state;
        }).catch(error => { view.failure = error; });
        return copy(mounting(view));
      } catch (error) { if (input.intent === 'new') newOutcomeUnknown = true; throw error; }
      finally { opening = false; }
    },
    async playRead(input) {
      const view = bound(input);
      if (input.requestId !== undefined && input.runtimeId !== undefined && input.runtimeId !== 'sillytavern') {
        throw fail('ST_PLAY_IDENTITY', 'ST request query does not match the bound runtime');
      }
      if (view.failure) throw view.failure;
      if (view.stage !== 'ready') return copy(mounting(view));
      return invoke('playRead', input);
    },
    playSubmit: input => invoke('playSubmit', input),
    playAction: input => invoke('playAction', input),
    playCancel: input => invoke('playCancel', input),
    async playFork(input) {
      if (!forkEnabled) throw fail('ST_PLAY_FORK_UNINSTALLED', 'This fixed supply has no original bookmarks execution resource');
      const view = ready(input);
      const scope = scopeFor(view);
      if (!input.scope || Object.keys(scope).some(key => input.scope[key] !== scope[key]))
        throw fail('ST_PLAY_IDENTITY', 'Fork does not match the host-issued native save scope');
      return view.rpc.call('playFork', input);
    },
    async playExport(input) {
      if (!exportEnabled) throw fail('ST_PLAY_EXPORT_UNINSTALLED', 'Complete fixed portable export has not passed its typed/native recovery gate');
      if (active || opening || closePromise) throw fail('ST_PLAY_BUSY', 'Close and acknowledge the original ST document before exporting');
      return exportStSavedWork({ native, input, workspaceId, fixedExecutionSource: nativeOptions.fixedExecutionSource, distributionRoot: nativeOptions.distributionRoot });
    },
    async playClose(input) {
      const view = bound(input);
      if (closePromise) throw fail('ST_PLAY_BUSY', 'ST native close is already in progress', true);
      // Browser's explicit close hook checks its unified task before stock Stop.
      // Original close performs pending-world flush, disk check and native ACK.
      // Do not issue a second browser playClose or detach the realm first.
      closePromise = Promise.resolve().then(() => native.close({ workId: view.workId, sessionId: view.sessionId }));
      try {
        const result = await closePromise;
        if (result?.status !== 'closed') throw fail('ST_PLAY_CLOSE_UNCONFIRMED', 'Original ST close did not acknowledge saved/detached');
        view.rpc.retire(); active = null;
        return { status: 'closed' };
      } finally { closePromise = null; }
    },
    async stop() {
      // Stop keeps the established native lifecycle contract. Retire RPC only
      // after original stop succeeded; failures leave its current binding usable.
      await native.stop();
      active?.rpc.retire(); active = null;
    },
  };
}

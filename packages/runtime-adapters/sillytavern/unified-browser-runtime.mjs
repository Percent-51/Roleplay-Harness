import { createSillyTavernUnifiedPlay } from './unified-play.mjs';
import { bindSt119Execution } from './unified-native-binding.mjs';
import { createSt119GroupSaveVerifier, createSt119SaveVerifier } from './unified-save-verifier.mjs';
import { createStUnifiedRpcBrowser, ST_PLAY_RPC_PREFIX } from './unified-rpc.mjs';
import { pauseStHelperMessageWrites, settleStHelperMessageWrites, flushStHelperWorldbooks } from './helper-write-settlement.mjs';
export { registerStHelperMessageWrites, pauseStHelperMessageWrites, registerStHelperWorldbookFlush, settleStHelperMessageWrites } from './helper-write-settlement.mjs';

const fail = (code, message, retryable = false) => Object.assign(new Error(message), { code, retryable });
let installed = null;
const stHelperMessageSubscribers = new Set();
let configuredHelperOptions = null;
export function configureStHelperIntegration(options) {
  configuredHelperOptions = options && Object.freeze({ ...options,
    approvedWorkIds: Object.freeze([...(options.approvedWorkIds ?? [])]) });
}

/** Explicitly install in a newly initialized dedicated document, never in v1. */
export function installStUnifiedBrowserRuntime({ st, getContext, renderer, document,
  managed, fork = null, installMemory = null, helperIntegration = null, fetchImpl = globalThis.fetch, delay = ms => new Promise(resolve => setTimeout(resolve, ms)) }) {
  if (installed) throw fail('ST_PLAY_BUSY', 'This ST execution realm already has an installed unified runtime');
  if (!managed?.id || !managed.token || !managed.ready?.then || !document?.getElementById ||
      typeof getContext !== 'function' || typeof st?.closeCurrentChat !== 'function') {
    throw fail('ST_PLAY_BINDING_REQUIRED', 'Original ST realm, context, managed attach and dedicated DOM are required');
  }
  for (const method of ['attach', 'surface', 'actions', 'action', 'detach']) {
    if (typeof renderer?.[method] !== 'function') throw fail('ST_PLAY_RENDERER_REQUIRED', `Native work renderer lacks ${method}`);
  }
  if (installMemory !== null && typeof installMemory !== 'function') {
    throw fail('ST_PLAY_BINDING_REQUIRED', 'Explicit ST optional-memory installer must be a function');
  }
  let identity = null, stopped = false, polling = null, memoryInstallation = null, groupScope = null;
  let helperMessageBinding = null, helperRetired = false, helperRevision = 0;
  const helperOptions = helperIntegration && Object.freeze({ ...helperIntegration,
    approvedWorkIds: Object.freeze([...(helperIntegration.approvedWorkIds ?? [])]) });
  function getHelperMessageBinding() { return groupScope ? null : helperMessageBinding && Object.freeze({ ...helperMessageBinding }); }
  function notifyHelperMessageBinding() {
    const revision = ++helperRevision;
    for (const subscriber of [...stHelperMessageSubscribers]) {
      if (revision !== helperRevision) return;
      if (!stHelperMessageSubscribers.has(subscriber)) continue;
      try { subscriber.callback(getHelperMessageBinding()); }
      catch (error) { queueMicrotask(() => { throw error; }); }
    }
  }
  function commitHelperMessageBinding() {
    helperMessageBinding = Object.freeze({ ...identity, managedDocumentId: managed.id, retired: helperRetired });
    notifyHelperMessageBinding();
  }
  function retireHelperMessageBinding() {
    if (helperRetired) return;
    helperRetired = true;
    if (!helperMessageBinding) return;
    helperMessageBinding = Object.freeze({ ...helperMessageBinding, retired: true });
    notifyHelperMessageBinding();
  }
  function matchesGroup(context, scope) {
    if (context.groupId !== scope.groupId || context.chatId !== scope.sessionId) return false;
    const group = context.groups?.find(item => item.id === scope.groupId);
    return group?.chat_id === scope.sessionId && Array.isArray(group.chats) && group.chats.includes(scope.sessionId);
  }
  function readIdentity(context) {
    if (groupScope) return matchesGroup(context, groupScope) ? groupScope.identity : {};
    return { workId: context.groupId ? undefined : context.characters[context.characterId]?.avatar, sessionId: context.chatId };
  }
  function bound(input) {
    const context = getContext();
    const current = readIdentity(context);
    if (current.workId !== input.workId || current.sessionId !== input.sessionId) {
      throw fail('ST_PLAY_NATIVE_IDENTITY', 'Original ST document is not located at this exact work/session');
    }
    return context;
  }
  function groupVerifier(scope) {
    return createSt119GroupSaveVerifier({ groupId: scope.groupId, sessionId: scope.sessionId,
      persistPointer: scope.persistPointer, getContext, fetchImpl });
  }
  function attachRenderer(input) {
    const scope = groupScope;
    return scope ? renderer.attach(input, context => matchesGroup(context, scope)) : renderer.attach(input);
  }
  function assertGroupCommand(command) {
    if (!groupScope || command.group?.groupId !== groupScope.groupId || command.group?.sessionId !== groupScope.sessionId) {
      throw fail('ST_PLAY_NATIVE_IDENTITY', 'Managed native command does not match the located group');
    }
    bound(command);
  }
  const native = bindSt119Execution({ st, getContext, renderer, readIdentity,
    ...(fork && { fork }),
    // ST 1.19 group wrapper throws this plain Error for its aborted loop, not
    // an AbortError. The binding additionally requires our actual Stop signal.
    isGroupCancellation: error => Boolean(groupScope && error?.message === 'AbortSignal was fired. Group generation stopped'),
    async locate(input) {
      if (input.intent !== 'resume') throw fail('ST_PLAY_NATIVE_IDENTITY', 'Original Node adapter must create a new session only once');
      bound(input);
      if (installMemory) {
        // Original confirmOpen/bridge has finished locating and restoring its
        // temporary fetch before this RPC. Install before the first journal save.
        // Retain a rejection: never retry a partially installed document realm.
        memoryInstallation ??= Promise.resolve().then(() => installMemory({ workId: input.workId, sessionId: input.sessionId }));
        await memoryInstallation;
        bound(input);
      }
      await attachRenderer({ workId: input.workId, sessionId: input.sessionId });
      identity = { workId: input.workId, sessionId: input.sessionId };
      if (!groupScope) commitHelperMessageBinding();
      return identity;
    },
    composer: { set(text) {
      const textarea = document.getElementById('send_textarea');
      if (!textarea) throw fail('ST_UNIFIED_DOCUMENT_DEPENDENCY', 'Native ST composer is absent');
      textarea.value = text;
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    } },
    async saveAndVerify() {
      if (!identity) throw fail('ST_PLAY_IDENTITY', 'ST browser runtime is not bound');
      if (groupScope) return groupVerifier(groupScope)();
      const resumeHelperWrites = pauseStHelperMessageWrites();
      try {
      await settleStHelperMessageWrites();
      const memory = memoryInstallation && await memoryInstallation;
      const checkpoint = memory?.checkpoint?.();
      const saved = await createSt119SaveVerifier({ ...identity, getContext, fetchImpl })();
      if (memory?.enabled) {
        if (typeof memory.verifySaved !== 'function') throw fail('ST_MEMORY_BINDING', 'Installed ST memory lacks exact saved receipt verification');
        memory.verifySaved(checkpoint);
      }
      await flushStHelperWorldbooks();
      return saved;
      } finally { resumeHelperWrites(); }
    },
    async detach() {
      bound(identity);
      // Renderer owns its detach ACK. If it refuses, the original native chat
      // remains attached. It must preserve its current surfaces on that refusal.
      const detached = await renderer.detach();
      if (detached?.status !== 'closed') throw fail('ST_PLAY_CLOSE_UNCONFIRMED', 'ST work renderer did not acknowledge detachment');
      try {
        if (!await st.closeCurrentChat()) throw fail('ST_PLAY_CLOSE_UNCONFIRMED', 'Original ST refused to detach its current chat');
      } catch (error) {
        // Reattach the same work, never a new chat, if the native UI refuses.
        try { await attachRenderer(identity); }
        catch (renderError) { error.rendererRecoveryError = { code: renderError?.code || 'ST_RENDER_ERROR', message: renderError?.message || String(renderError) }; }
        throw error;
      }
      stopped = true;
      retireHelperMessageBinding();
      return { status: 'closed' };
    },
  });
  const play = createSillyTavernUnifiedPlay({ native });
  renderer.setActionHandler?.(async input => {
    await play.playAction(input);
    // The actual task includes original operation AND terminal journal save.
    const snapshot = await play.awaitActionSettlement(input);
    if (snapshot.generation.error) throw Object.assign(new Error(snapshot.generation.error.message), snapshot.generation.error);
    return snapshot;
  });
  async function request(operation, body) {
    await managed.ready;
    const response = await fetchImpl(`${ST_PLAY_RPC_PREFIX}${operation}`, {
      method: body ? 'POST' : 'GET', cache: 'no-store',
      headers: { 'X-Managed-Token': managed.token, 'X-Managed-Document': managed.id,
        ...(body && { 'Content-Type': 'application/json' }) },
      ...(body && { body: JSON.stringify(body) }),
    });
    const result = await response.json();
    if (!response.ok || result?.ok !== true) throw fail(result?.error?.code || 'ST_PLAY_RPC_HTTP',
      result?.error?.message || `ST unified RPC HTTP ${response.status}`, !!result?.error?.retryable);
    return result.value;
  }
  const driver = createStUnifiedRpcBrowser({ play, transport: {
    poll: () => request('poll'), ack: receipt => request('ack', receipt),
  } });
  const runtime = {
    getHelperMessageBinding, retireHelperMessageBinding,
    getHelperIntegrationOptions: () => helperOptions,
    play,
    pollOnce: driver.pollOnce,
    async openGroupFromNative(command, { openGroup, persistPointer }) {
      const { groupId, sessionId } = command.group;
      if (groupScope || identity || installMemory || !groupId || command.workId !== `st-group:${groupId}` ||
          command.sessionId !== sessionId || typeof openGroup !== 'function' || typeof persistPointer !== 'function') {
        throw fail('ST_PLAY_NATIVE_IDENTITY', 'Original ST private group command or execution mode does not match');
      }
      const located = await openGroup(command.group);
      const scope = { groupId, sessionId, persistPointer, identity: { workId: command.workId, sessionId } };
      if (located?.groupId !== groupId || located.sessionId !== sessionId || !matchesGroup(getContext(), scope)) {
        throw fail('ST_PLAY_NATIVE_IDENTITY', 'Original ST did not locate the exact group session');
      }
      groupScope = scope;
      const evidence = await groupVerifier(scope)();
      return { ...scope.identity, ...evidence };
    },
    startPolling() {
      if (polling) return polling;
      polling = (async () => {
        while (!stopped) {
          await driver.pollOnce();
          if (!stopped) await delay(100);
        }
      })();
      // A transport/auth failure stops this loop. Do not retry or attach a new
      // document automatically; the owner sees the rejected Promise and recovers.
      return polling;
    },
    async assertCanClose(command) {
      if (command.group || groupScope) {
        assertGroupCommand(command);
        if (native.read().busy || st.isChatSaving) throw fail('ST_PLAY_BUSY', 'ST native group is still active', true);
      }
      if (!identity) return;
      bound(command);
      const snapshot = await play.playRead(command);
      if (native.read().busy || ['running', 'cancelling'].includes(snapshot.generation.state)) {
        throw fail('ST_PLAY_BUSY', 'ST generation, command or save is still active', true);
      }
    },
    async closeFromNative(command) {
      if (command.group || groupScope) {
        assertGroupCommand(command);
        if (!identity) {
          await groupVerifier(groupScope)();
          if (!await st.closeCurrentChat()) throw fail('ST_PLAY_CLOSE_UNCONFIRMED', 'Original ST refused to detach its current group chat');
          groupScope = null; stopped = true;
          return { status: 'closed' };
        }
      }
      if (!identity) return null; // Original close still owns a not-yet-bound realm.
      bound(command);
      const resumeHelperWrites = groupScope ? () => {} : pauseStHelperMessageWrites();
      try {
      const result = await play.playClose(command);
      identity = null; groupScope = null;
      return result;
      } finally { resumeHelperWrites(); }
    },
  };
  installed = runtime;
  // Bootstrap owns document retirement, and samples this original runtime
  // synchronously on pagehide before notifying the adapter. Dialog preparation
  // has no installed runtime yet and remains the unclaimed path.
  if (typeof managed.setRetirementStateReader === 'function') managed.setRetirementStateReader(() => {
    const snapshot = native.read();
    return { nativeBusy: snapshot.busy === true || st.isGenerating() || st.isChatSaving === true };
  });
  document.defaultView?.addEventListener('pagehide', () => {
    stopped = true;
    retireHelperMessageBinding();
  }, { once: true });
  return runtime;
}

// Imported by the candidate's projected native bridge at the SAME module URL.
export async function assertStUnifiedNativeClose(command) { await installed?.assertCanClose(command); }
export async function closeStUnifiedFromNative(command) { return installed ? installed.closeFromNative(command) : null; }
export function getStHelperIntegrationOptions() { return installed?.getHelperIntegrationOptions() ?? configuredHelperOptions; }
export function getStHelperMessageBinding() { return installed?.getHelperMessageBinding() ?? null; }
export function subscribeStHelperMessageBinding(callback) {
  if (typeof callback !== 'function') throw new TypeError('Helper message binding subscriber must be a function');
  const subscriber = { callback }; stHelperMessageSubscribers.add(subscriber);
  return () => { stHelperMessageSubscribers.delete(subscriber); };
}
export function retireStHelperMessageBinding() { installed?.retireHelperMessageBinding(); }
export async function openStUnifiedGroupFromNative(command, native) {
  if (!installed) throw fail('ST_PLAY_BINDING_REQUIRED', 'Managed ST group requires the installed unified runtime');
  return installed.openGroupFromNative(command, native);
}

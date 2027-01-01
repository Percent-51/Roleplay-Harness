import { mountGalWorkDocument } from './gal-work-owner.mjs';
import { createNativeGalPackWorkModules } from './gal-pack-runtime.mjs';

// Exact original work surface capabilities used directly by native Slash and
// Helper closures. FrameStorage stays on the one Gal queue/channel; Script
// event controls keep the execution module's own injected invoke/recovery.
const scriptMethods = new Set(['generateTavernHelper', 'generateTavernHelperRaw', 'stopTavernHelperGeneration',
  'stopAllTavernHelperGeneration', 'createTavernHelperMessages', 'updateTavernHelperPrompts', 'updateTavernHelperVariables',
  'updateTavernHelperMessages', 'getTavernHelperWorldbook', 'replaceTavernHelperWorldbook', 'patchTavernHelperWorldbook',
  'appendPlayerInput', 'executeFullTemplateCommand', 'getTavernHelperContext', 'saveTavernExtensionSettings',
  'loadTavernWorldInfo', 'saveTavernWorldInfo', 'saveTavernChatData', 'recordTavernCompatibilityCalls', 'recordMvuRuntimeDiagnostic',
  'captureDisplayRuntime', 'switchSessionOpening']);

/** The existing execution document borrows this original Gal runtime and its
 * one storage bridge. Session, authenticated RPC, native flush and the started
 * pack port remain caller-owned; no second script factory or save engine. */
export async function mountGalExecutionWork({ window: host, root, identity, call, track, report,
  modules, packLifetime, rpc, readNative, transport, bindings, workbench, publications, beforeRuntime }) {
  if (root?.ownerDocument !== host?.document || !identity?.sessionId ||
      typeof call !== 'function' || typeof track !== 'function' || typeof report !== 'function' || typeof rpc !== 'function' ||
      typeof readNative !== 'function' || !packLifetime?.packTransport)
    throw new TypeError('DSHT_GAL_EXECUTION_WORK_INPUT');
  const stageRoot = host.document.createElement('div'); root.append(stageRoot);
  const packed = createNativeGalPackWorkModules({ modules, packTransport: packLifetime.packTransport });
  let native;
  const create = packed.modules.createRuntime;
  packed.modules.createRuntime = input => { native = create(input); return native; };
  // Gal's own channel keeps its original failures and cancelled-read meaning.
  // The execution barrier tracks the task, not a second permanent error key.
  const send = (method, args, sessionId, request) => track(
    Promise.resolve().then(() => scriptMethods.has(method) || method === 'getSession' && args?.fullView !== true
      ? call('workRpc', { ...identity, method, args, sessionId, ...request })
      : rpc(method, args, sessionId, request)),
    `gal-native:${JSON.stringify([method, args, sessionId])}`, true);
  const read = request => track(Promise.resolve().then(() => readNative(request)), 'gal-native-follow', true);
  const owner = await mountGalWorkDocument({ window: host, root: stageRoot, sessionId: identity.sessionId,
    rpc: send, readNative: read, modules: packed.modules, transport, bindings, report,
    packLifetime, beforeRuntime, workbench:workbench?{mount:args=>workbench.mount({...args,packed})}:undefined, publications });
  return {
    runtime: native, prepare: kind => owner.prepare(kind), resume: () => owner.resume(),
    async retire() { const result = await owner.retire(); stageRoot.remove(); return result; },
    getSnapshot: () => owner.getSnapshot(),
    getError() {
      const value = owner.getSnapshot();
      return value.rpc.failures[0]?.error ?? value.pack.unresolved[0]?.error ??
        value.remote.error ?? value.stage.errors[0] ?? null;
    },
    // The permanent caller supplies exact original peer/props and workbench
    // navigation. Keep these actual capabilities; never fabricate a ready row.
    refreshPublications: publications ? () => owner.refreshPublications() : undefined,
    retryCleanup: id => owner.retryCleanup(id),
    ...(workbench ? { retryWrite: id => owner.retryWrite(id) } : {}),
    getPackBindings: () => packed.getBindings(),
  };
}

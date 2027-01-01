import { isDeepStrictEqual } from 'node:util';
import { createMemoryV2Control } from '../../../memory-service/v2/controls.mjs';
import { memoryV2ScopeKey, memoryV2Error } from '../../../memory-service/v2/scope.mjs';
import { createSillyTavernMemory } from '../../../memory-service/sillytavern/index-completion-admission.candidate.mjs';
import { createRepairCoordinator } from '../../../memory-service/repair.mjs';
import { createStNativeSettingsPort, ST_MEMORY_V2_CONTROL_KEY } from '../../native-editing/st-authority/settings-owner.mjs';

const fail = message => memoryV2Error('ST_MEMORY_V2_BINDING', message);
const sync = fn => { const result = fn(); if (result?.then) { void Promise.resolve(result).catch(() => {}); throw fail('原来源与文档证明必须同步'); } return result; };
const nativeScopeFor = scope => Object.fromEntries(['runtimeId', 'workId', 'sessionId', 'branchId'].map(key => [key, scope[key]]));
const own = (value, key) => value && Object.hasOwn(value, key) ? value[key] : undefined;
const put = (value, key, data) => Object.defineProperty(value, key, { value: data, enumerable: true, writable: true, configurable: true });

/** Trusted Node composition only: original account/settings, chat completion, public projector and SAME content service. */
export function createStMemoryV2Production({ authority, chatOwner, workspaceId, requestFor, resolveScope, assertWorkspace,
  coordinateWorkspace, settingsFile, writeAtomic, service, capturePublicNarrative, sourceAnchors = [] } = {}) {
  if (typeof workspaceId !== 'string' || !workspaceId || !authority || chatOwner?.instanceId !== authority.instanceId
    || chatOwner?.generation !== authority.generation || ['runAccount', 'captureInOperation'].some(key => typeof chatOwner?.[key] !== 'function')
    || [requestFor, resolveScope, assertWorkspace, coordinateWorkspace, writeAtomic, capturePublicNarrative].some(fn => typeof fn !== 'function')
    || typeof settingsFile !== 'string' || !settingsFile || ['initializeContentReceipts', 'captureContentReceipts', 'syncSaved'].some(key => typeof service?.[key] !== 'function'))
    throw fail('须原账号authority/chat owner、workspace协调器、settings atomic与同库公开来源权威');
  const repair = createRepairCoordinator({ service });
  const bind = (scope, identity, assertDocument) => {
    const key = memoryV2ScopeKey(scope), bound = Object.freeze({ ...scope }), nativeScope = nativeScopeFor(bound);
    if (bound.workspaceId !== workspaceId || bound.runtimeId !== 'sillytavern' || typeof assertDocument !== 'function') throw fail('需要本workspace/ST与原文档checker');
    const request = sync(() => requestFor(bound, identity));
    const root = authority.accountRoot(request), chatScope = Object.freeze({ instanceId: authority.instanceId, ...bound });
    const current = () => {
      sync(() => assertDocument(identity));
      if (sync(() => requestFor(bound, identity)) !== request || authority.accountRoot(request) !== root
        || sync(() => assertWorkspace(request, workspaceId)) !== true) throw fail('原认证账号/workspace已变化');
    };
    current();
    const settings = createStNativeSettingsPort({ authority, request, settingsFile, writeAtomic });
    const stateFor = native => {
      const state = own(native, ST_MEMORY_V2_CONTROL_KEY) ?? { format: 'st-memory-v2-controls@1', workspaces: {} };
      if (state.format !== 'st-memory-v2-controls@1' || !state.workspaces || typeof state.workspaces !== 'object' || Array.isArray(state.workspaces)) throw fail('原settings私有控制格式不符');
      return state;
    };
    const controlRecord = (native, type) => {
      const workspace = own(stateFor(native).workspaces, workspaceId);
      return type === 'global' ? own(workspace, 'global') ?? null : own(own(workspace, 'sessions'), key) ?? null;
    };
    const read = type => authority.runAccount(request, async () => {
      current(); const captured = await settings.read(); current();
      return structuredClone(controlRecord(captured.native, type));
    });
    const write = (type, { expectedRevision, next }) => authority.runAccount(request, async () => {
      current(); const captured = await settings.read(); current();
      if ((controlRecord(captured.native, type)?.revision ?? 0) !== expectedRevision) throw memoryV2Error('MEMORY_V2_CONTROL_CHANGED', '另一窗口已改变ST记忆控制');
      const native = structuredClone(captured.native), state = structuredClone(stateFor(native));
      const workspace = own(state.workspaces, workspaceId) ?? { global: null, sessions: {} };
      if (type === 'global') workspace.global = structuredClone(next);
      else put(workspace.sessions, key, structuredClone(next));
      put(state.workspaces, workspaceId, workspace); native[ST_MEMORY_V2_CONTROL_KEY] = state;
      const saved = await settings.commit(captured.revision, native); current();
      return structuredClone(controlRecord(saved.native, type));
    });
    let snapshot = null;
    const withSourceLease = task => chatOwner.runAccount(request, () => { current(); return task(); });
    const readSnapshot = input => withSourceLease(async () => {
      if (memoryV2ScopeKey(input.scope) !== key) throw fail('来源读取不能更换五维scope');
      input.signal?.throwIfAborted();
      const native = await chatOwner.captureInOperation(request, chatScope); current();
      const projection = sync(() => capturePublicNarrative(nativeScope));
      const check = () => { current(); sync(native.assertCurrent); sync(projection.assertCurrent); input.signal?.throwIfAborted(); };
      const adapter = createSillyTavernMemory({ enabled: true, service, audience: 'public-narrative', historyMode: true, sourceAnchors,
        readSaved: async () => native.records,
        captureSavedRead: async () => ({ records: native.records, assertCurrent: check }),
        captureHistoryRead: async () => ({ scope: nativeScope, completedTexts: native.completedTexts.slice(1), assertCurrent: check }),
        capturePublicNarrative: () => projection });
      check();
      const approved = await adapter.readHistoryContentSourcesLeased(nativeScope); check();
      const sources = approved.sources;
      const contentEvidence = sources.map(source => ({ sourceId: source.sourceId,
        lifecycleId: JSON.stringify(['st-message@1', ...Object.values(nativeScope), source.provenance.nativeMessageId ?? source.sourceId, source.provenance.swipeId]), nativeReceipt: null }));
      const pending = repair.pending(nativeScope);
      if (pending.length) await repair.resolve(nativeScope, sources, { repairIds: pending.map(row => row.repairId),
        completedAssistantIds: pending.map(row => row.completedAssistantId).filter(id => approved.retainedAssistantIds.includes(id)),
        retainedAssistantIds: approved.retainedAssistantIds, contentEvidence });
      check(); service.initializeContentReceipts(nativeScope);
      await repair.synchronize(nativeScope, sources, { retainedAssistantIds: approved.retainedAssistantIds,
        identityBindings: approved.identityBindings, contentEvidence }); check();
      const receipt = service.captureContentReceipts(nativeScope, { assertNativeCurrent: check });
      if (memoryV2ScopeKey(receipt.scope) !== key) throw fail('内容账不属于本workspace');
      snapshot = Object.freeze({ ...receipt, assertCurrent() { check(); sync(approved.assertCurrent); receipt.assertCurrent(); } });
      return snapshot;
    });
    const control = createMemoryV2Control({ scope: bound,
      readGlobal: () => read('global'), writeGlobal: (_scope, command) => write('global', command),
      readSession: () => read('session'), writeSession: (_scope, command) => write('session', command),
      coordinate: (workspace, task) => coordinateWorkspace(workspace, () => { current(); return task(); }),
      readSnapshot, executeClearLease: (_scope, task) => withSourceLease(task) });
    return Object.freeze({ scope: bound, control, readSnapshot, withSourceLease,
      assertSourceProof(result) {
        if (!snapshot) throw fail('没有本次原来源快照');
        snapshot.assertCurrent();
        for (const item of result.items) {
          const original = snapshot.items.find(source => isDeepStrictEqual(source.ref, item.ref));
          if (!original || ['text', 'speaker', 'kind', 'order', 'provenance'].some(field => !isDeepStrictEqual(original[field], item[field]))) throw fail('已选来源不属于本次完整原稿');
        }
      } });
  };
  return Object.freeze({ contract: 'st-memory-v2-production@1', workspaceId,
    createLookupInputs({ assertDocument }) { return (scope, identity) => bind(scope, identity, assertDocument); },
    createSavedReader({ assertDocument }) { return (input, identity, { drain = false } = {}) => {
      const scope = Object.freeze({ ...sync(() => resolveScope(identity)) });
      memoryV2ScopeKey(scope);
      if (scope.workspaceId !== workspaceId || scope.runtimeId !== 'sillytavern'
        || Object.entries(input).some(([key, value]) => scope[key] !== value)) throw fail('原请求scope与本认证文档不符');
      const request = sync(() => requestFor(scope, identity)), root = authority.accountRoot(request);
      const current = () => {
        sync(() => assertDocument(identity, { drain }));
        if (sync(() => requestFor(scope, identity)) !== request || authority.accountRoot(request) !== root
          || sync(() => assertWorkspace(request, workspaceId)) !== true) throw fail('原认证账号/workspace已变化');
      };
      current();
      return chatOwner.runAccount(request, async () => {
        current(); const proof = await chatOwner.captureInOperation(request, { instanceId: authority.instanceId, ...scope }); current();
        return Object.freeze({ ...proof, assertCurrent() { current(); return sync(proof.assertCurrent); } });
      });
    }; },
    controlFor(scope, identity, assertDocument) { return bind(scope, identity, assertDocument).control; } });
}

import { createStateSubscription, createControlledActionBridge } from './custom-ui/index.mjs';
import { resolveRuntimeIds, THREE_RUNTIME_PROFILE } from './three-runtime-policy.mjs';
import { PLAY_METHODS } from './play-gateway.mjs';
import { validateModelSettingsDraft } from './model-settings-remote.mjs';
import { createEcosystemRemotes } from './ecosystem-transport.mjs';
import { deliverBrowserDownload } from './browser-download.mjs';
import { readPlayMethods } from './play-capabilities.mjs';
import { createSocialChatAdapter } from '../../runtime-adapters/social-chat/index.mjs';
import { ARCHIVE_METHODS, createPlayArchiveRemote } from './play-archive-binding.mjs';
import { normalizeModelFailure } from '../../desktop-product/model-failure.mjs';
import { createWorkshopCardCreateHttpService } from './workshop-card-create-service.mjs';
import { createWorkshopCardEditHttpService, createWorkshopCardAllInquiryHttpService, createWorkshopCardAutomaticHttpService } from './workshop-card-edit-service.mjs';
import { createWorkshopCardImportHttpService } from './workshop-card-import-service.mjs';
import { createStShellHostProjection } from './st-shell-host-projection.mjs';
import { createStCardBridgeRemote } from './st-card-bridge-remote.mjs';

// Original bootstrap contract before per-method announcements; no newer operations implied.
const LEGACY_ARCHIVE_METHODS = Object.freeze(['list', 'create', 'update', 'suppress', 'restore', 'search', 'currentContext', 'directory', 'readByIds']);
function archiveMethodsFor(archive) {
  if (archive.methods === undefined) return LEGACY_ARCHIVE_METHODS;
  const methods = archive.methods;
  if (!Array.isArray(methods) || !methods.includes('list') || new Set(methods).size !== methods.length
    || methods.some(method => !ARCHIVE_METHODS.includes(method)))
    throw Object.assign(new Error('宿主档案能力公告无效，请重新连接当前实例'), { code: 'INVALID_RUNTIME_REPLY' });
  return methods;
}

/** Browser transport for the explicit 0.2 assembly. No Node owners, paths or credentials are returned. */
export async function createRph02BrowserOptions({ endpoint = '/api/rph-0.2', instanceId, fetchImpl = globalThis.fetch, XMLHttpRequest: XHR = globalThis.XMLHttpRequest,
  subscribeEvents, deliverDownload = deliverBrowserDownload, onDiagnostic } = {}) {
  const invoke = async (service, method, input = {}, controls = {}) => {
    let response;
    try { response = await fetchImpl(endpoint, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json', ...controls.headers },
      body: JSON.stringify({ instanceId, service, method, input }), ...(controls.signal ? { signal: controls.signal } : {}) }); }
    catch { throw Object.assign(new Error('未收到0.2操作回执，保留原输入并核对结果'), { code: 'RPH_02_NO_RECEIPT', unknown: !['read', 'readDefault', 'readDraft', 'readReviewCopy', 'readEditChats', 'readRun', 'list', 'pendingProposals', 'playRead', 'playStatus'].includes(method) }); }
    if (response.ok && response.headers.get('content-disposition')?.startsWith('attachment;')) {
      await deliverDownload({ bytes: new Uint8Array(await response.arrayBuffer()), contentType: response.headers.get('content-type'),
        filename: /filename="([\w.-]+)"/.exec(response.headers.get('content-disposition'))?.[1] ?? 'original-card.json' });
      return { delivered: true };
    }
    let reply;
    try { reply = await response.json(); } catch { throw Object.assign(new Error('回执无法读取，请核对原操作'), { code: 'RPH_02_NO_RECEIPT', unknown: true }); }
    if (!response.ok || reply?.ok !== true) throw normalizeModelFailure(Object.assign(new Error(reply?.error?.message ?? '0.2宿主操作失败'), reply?.error));
    return reply.value;
  };
  const boot = await invoke('bootstrap', 'read');
  if (boot.instanceId !== instanceId) throw new Error('0.2实例已经切换');
  resolveRuntimeIds(boot.runtimeIds, boot.runtimeProfile);
  const declarations = { ...boot.ecosystem };
  if (boot.ecosystemEndpoints?.socialChat === '/api/rph-0.2/social-chat') declarations.socialChat = { ...declarations.socialChat, endpoint: boot.ecosystemEndpoints.socialChat };
  const ecosystem = createEcosystemRemotes({ declarations: Object.keys(declarations).length ? declarations : undefined, instanceId, fetchImpl, deliverDownload });
  if (ecosystem?.cardUiCapabilities) {
    const original = ecosystem.cardUiCapabilities.service;
    const decide = async input => {
      const result = await original.decide(input);
      if (input.allow === false && ['card_iframe', 'network_fetch', 'remote_script'].includes(input.capability))
        stShell?.revokePanelGrant(input.card, input.capability);
      return result;
    };
    ecosystem.cardUiCapabilities.service = { ...original,
      readBoundWorldbook: input => invoke('play', 'playBoundWorldbook', input),
      async decide(input) {
      if (input.confirmation !== undefined) return decide(input);
      // Invoked only by the existing explicit per-card button; no automatic grants.
      const response = await fetchImpl('/desktop02-approval', { method: 'POST', credentials: 'same-origin',
        headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'ui-capability',
          card: input.card, capability: input.capability, allow: input.allow,
          ...(input.capability === 'remote_script' && { domains: input.domains }) }) });
      const reply = await response.json();
      if (!response.ok || reply?.ok !== true || typeof reply.value?.confirmation !== 'string')
        throw Object.assign(new Error('逐卡决定未获原宿主确认'), { code: 'CUSTOM_UI_CAPABILITY_DECISION' });
      return decide({ ...input, confirmation: reply.value.confirmation });
    } };
  }
  const call = (service, method) => input => invoke(service, method, input);
  const cardBlocks = boot.workshopCardBlocks && Object.fromEntries([
    ['listBlocks', 'list', []], ['readBlock', 'read', ['blockId']],
    ['writeBlock', 'write', ['blockId', 'patch', 'expectedRevision']],
    ['revertBlock', 'revert', ['blockId', 'toRevision']], ['searchBlocks', 'search', ['query']],
  ].map(([method, operation, keys]) => [method, async (workId, ...args) => {
    const response = await fetchImpl(`${boot.workshopCardBlocks.endpoint}/${operation}`, {
      method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ instanceId, workId, ...Object.fromEntries(keys.map((key, index) => [key, args[index]])) }),
    });
    const reply = await response.json();
    if (!response.ok || reply?.ok !== true) throw Object.assign(new Error(reply?.error?.message ?? '工坊操作失败'), reply?.error);
    return reply.value;
  }]));
  const socialAdapter = ecosystem?.socialChat?.adapter ? createSocialChatAdapter({ invoke: ecosystem.socialChat.invoke }) : undefined;
  const libraryService = Object.fromEntries(['getStatus', 'listWorks', 'listSessions', 'readCover', 'open', 'confirmOpen', 'close', 'closeManager', 'openManager'].map(method => [method, call('library', method)]));
  if (boot.capabilities.libraryManagement) {
    libraryService.management = boot.capabilities.libraryManagement;
    for (const method of ['removeWork', 'listRemovedWorks', 'restoreWork', 'readProgress']) if (boot.capabilities.libraryManagement[method] === true)
      libraryService[method] = call('library', method);
  }
  if (socialAdapter && !boot.capabilities.libraryManagement) for (const method of ['getStatus', 'listWorks', 'listSessions']) {
    const original = libraryService[method];
    libraryService[method] = input => input.runtimeId === socialAdapter.runtimeId ? socialAdapter.library[method](input) : original(input);
  }
  const runtimePlayPorts = new Map();
  const stShell = boot.capabilities.stShellSession === true ? createStShellHostProjection({ onDiagnostic,
    dispatchCard: input => invoke('stCardBridge', 'dispatch', input),
    dispatchAction: input => invoke('play', 'playAction', input) }) : undefined;
  const stBridge = stShell && boot.capabilities.stCardBridge === true ? createStCardBridgeRemote({ session: stShell.session,
    accept: value => stShell.accept(value), onDiagnostic,
    invoke: (method, input) => invoke('stCardBridge', method, input),
    invokeSync: (method, input) => {
      const xhr = new XHR(); xhr.open('POST', endpoint, false); xhr.setRequestHeader('content-type', 'application/json');
      xhr.send(JSON.stringify({ instanceId, service: 'stCardBridge', method, input }));
      const reply = JSON.parse(xhr.responseText);
      if (xhr.status < 200 || xhr.status >= 300 || reply?.ok !== true) throw Object.assign(new Error(reply?.error?.message ?? '卡片供应未完成'), reply?.error);
      return reply.value;
    }, authorize: async card => {
      const response = await fetchImpl('/desktop02-approval', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ kind: 'ui-capability', card, capability: 'card_iframe', allow: true }) });
      const reply = await response.json();
      if (!response.ok || reply?.ok !== true) throw Object.assign(new Error('逐卡授权未获宿主确认'), { code: 'CUSTOM_UI_CAPABILITY_DECISION' });
      await ecosystem.cardUiCapabilities.service.decide({ card, capability: 'card_iframe', allow: true, confirmation: reply.value.confirmation });
    } }) : undefined;
  let stSessionSequence = 0;
  const statusRequests = new Map();
  const playService = Object.fromEntries(PLAY_METHODS.map(method => [method, async input => {
    const stSequence = method === 'playOpen' || method === 'playClose' ? ++stSessionSequence : stSessionSequence;
    const statusRequest = method === 'playStatus' ? (statusRequests.get(input.runtimeId) ?? 0) + 1 : null;
    if (statusRequest !== null) statusRequests.set(input.runtimeId, statusRequest);
    const current = runtimePlayPorts.get(input.runtimeId);
    if (method !== 'playStatus' && current && typeof current[method] !== 'function')
      throw Object.assign(new Error('当前运行系统未提供此操作'), { code: 'PLAY_OPERATION_UNSUPPORTED', publicMessage: '当前运行系统未提供此操作' });
    if (input.runtimeId === socialAdapter?.runtimeId && typeof socialAdapter.play[method] !== 'function')
      throw Object.assign(new Error('当前运行系统未提供此操作'), { code: 'PLAY_OPERATION_UNSUPPORTED' });
    const socialInput = input.runtimeId === socialAdapter?.runtimeId && ['playSubmit','playOpen'].includes(method)
      ? Object.fromEntries(Object.entries(input).filter(([key]) => key !== (method === 'playOpen' ? 'intent' : 'gesture'))) : input;
    const reply = input.runtimeId === socialAdapter?.runtimeId ? await socialAdapter.play[method](socialInput) : await invoke('play', method, input);
    const value = input.runtimeId === socialAdapter?.runtimeId && ['playOpen','playRead','playSubmit'].includes(method)
      ? { ...reply, surface: null, socialChat: { roomId: reply.view?.targetRoom?.id } } : reply;
    if (method !== 'playStatus') { if (stSequence === stSessionSequence) {
      await stBridge?.accept(value); if (stSequence === stSessionSequence) stShell?.accept(value);
    } return value; }
    const methods = readPlayMethods(value);
    if (value?.runtimeId !== input.runtimeId) throw Object.assign(new Error('运行能力与当前系统不一致'), { code: 'INVALID_RUNTIME_REPLY' });
    if (statusRequests.get(input.runtimeId) === statusRequest)
      runtimePlayPorts.set(input.runtimeId, Object.freeze(Object.fromEntries((methods ?? PLAY_METHODS)
        .map(name => [name, argument => playService[name](argument)]))));
    return value;
  }]));
  playService.getRuntimeService = runtimeId => runtimePlayPorts.get(runtimeId);
  playService.readStMvuGrant = input => invoke('play', 'readStMvuGrant', input);
  playService.decideStMvuGrant = async input => {
    let confirmation = input?.confirmation;
    if (typeof confirmation !== 'string' || !confirmation.trim()) {
      const response = await fetchImpl('/desktop02-approval', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          kind: 'st-mvu',
          card: input.card,
          capability: input.capability || 'mvu.submit_update',
          allow: Boolean(input.allow),
          version: input.allow ? input.version : null,
        }),
      });
      const reply = await response.json();
      if (!response.ok || reply?.ok !== true || typeof reply.value?.confirmation !== 'string') {
        throw Object.assign(new Error('变量提交授权未获宿主确认'), { code: 'ST_MVU_DENIED' });
      }
      confirmation = reply.value.confirmation;
    }
    return invoke('play', 'decideStMvuGrant', {
      runtimeId: input.runtimeId || 'sillytavern',
      workId: input.workId,
      card: input.card,
      capability: input.capability || 'mvu.submit_update',
      allow: Boolean(input.allow),
      version: input.allow ? input.version : null,
      confirmation,
    });
  };
  const agents = boot.capabilities.conversationAgents ? {
    serverManagedDrafts: true, open: call('agents', 'open'), close: call('agents', 'close'),
    run: ({ tools, signal, ...input }) => invoke('agents', 'run', input, { signal }),
    ...(boot.capabilities.agentHarness?.runRecovery === true && { readRun: call('agents', 'readRun'), stopRun: call('agents', 'stopRun') }),
    setPermission: call('agents', 'setPermission'), async approve(input) {
      const response = await fetchImpl('/desktop02-approval', { method: 'POST', credentials: 'same-origin',
        headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'agent-proposal',
          sessionId: input.sessionId, proposalId: input.proposalId, worldbookReduction: input.worldbookReduction }) });
      const reply = await response.json();
      if (!response.ok || reply?.ok !== true || typeof reply.value?.confirmation !== 'string')
        throw Object.assign(new Error('本次用户确认未获得审批票据'), { code: 'AGENT_APPROVAL_REQUIRED' });
      return invoke('agents', 'approve', input, { headers: { 'x-desktop02-approval': reply.value.confirmation } });
    }, reject: call('agents', 'reject'),
    readDraft: call('agents', 'readDraft'), pendingProposals: call('agents', 'pendingProposals'),
    readReviewCopy: call('agents', 'readReviewCopy'),
    ...(boot.capabilities.agentHarness?.editChats === true && { readEditChats: call('agents', 'readEditChats') }),
    ...(boot.capabilities.agentHarness?.interactions === true && {
      listInteractions: call('agents', 'listInteractions'), submitInteractionAnswer: call('agents', 'submitInteractionAnswer'),
      cancelInteraction: call('agents', 'cancelInteraction'),
    }),
    ...(boot.capabilities.agentHarness?.editReview === true && { recoverEditReview: call('agents', 'recoverEditReview') }),
    readEditState: call('agents', 'readEditState'), undoEdit: call('agents', 'undoEdit'),
  } : undefined;
  const archive = boot.archive ? { ...boot.archive, service: Object.fromEntries(archiveMethodsFor(boot.archive)
    .map(method => [method, (...args) => invoke('archive', method, { args })])) } : undefined;
  const modelDefaultApplication = boot.capabilities.modelDefault ? Object.fromEntries(['readDefault', 'saveDefault', 'applyDefault']
    .map(method => [method, (input = {}) => invoke('modelDefault', method, input)])) : undefined;
  const modelSettings = boot.capabilities.modelSettings ? Object.fromEntries(boot.modelSettingsMethods
    .map(method => [method, (...args) => invoke('modelSettings', method, { args })])) : null;
  if (modelSettings) { modelSettings.validate = validateModelSettingsDraft; modelSettings.hasCatalog = () => !!modelSettings.readCatalog; }
  const idle = () => () => {};
  const modelSettingsPort = modelSettings ? { getSnapshot: () => modelSettings, subscribe: idle,
    getCatalogSnapshot: () => modelSettings.hasCatalog(), getCatalogGenerationSnapshot: () => 0 } : undefined;
  let workshopHome;
  if (boot.workshopHome?.create === true && Array.isArray(boot.workshopHome.works)) {
    const request = (path, options) => fetchImpl(path, { ...options, credentials: 'same-origin', cache: 'no-store' });
    const edit = createWorkshopCardEditHttpService({ fetch: request });
    const inquiry = createWorkshopCardAllInquiryHttpService({ fetch: request });
    const automatic = createWorkshopCardAutomaticHttpService({ fetch: request });
    const portFor = (work, kind, port) => {
      const row = boot.workshopHome.works.find(row => row.runtimeId === work.runtimeId && row.workId === work.workId);
      if (!row?.[kind]) return undefined;
      return Object.freeze(Object.fromEntries(Object.entries(port)
        .filter(([method]) => method !== 'startPlay' || boot.workshopHome.automaticStartPlay === true)
        .map(([method, call]) => [method, input => {
          if (input.workId !== undefined && input.workId !== work.workId) throw new Error('工坊操作与所选作品不一致');
          return call(input);
        }])));
    };
    workshopHome = { createHost: createWorkshopCardCreateHttpService({ fetch: request }),
      editHostFor: work => portFor(work, 'edit', edit), allInquiryHostFor: work => portFor(work, 'allInquiry', inquiry),
      automaticHostFor: work => portFor(work, 'automatic', automatic),
      ...(boot.workshopHome.import === true ? { importHost: createWorkshopCardImportHttpService({ fetch: request }) } : {}) };
  }
  let customUi;
  if (boot.customUi) {
    const state = createStateSubscription({ scope: boot.customUi.scope, publicFields: boot.customUi.publicFields ?? 'host-projected', readSnapshot: () => invoke('customUi', 'read'),
      subscribeState: listener => subscribeEvents ? subscribeEvents(listener) : eventStream(endpoint + '/events', listener, onDiagnostic), onDiagnostic });
    const actions = createControlledActionBridge({ scope: boot.customUi.scope, actions: boot.customUi.actions,
      readRevision: () => state.getSnapshot().revision, assertAccess: () => true,
      dispatch: ({ scope, signal, ...input }) => invoke('customUi', 'action', input, { signal }), onDiagnostic });
    customUi = { scope: boot.customUi.scope, surfaces: boot.customUi.surfaces, state, actionBridge: actions,
      async close() { await actions.retire(); await invoke('customUi', 'close'); state.dispose(); } };
  }
  return { libraryService, playService, runtimeIds: boot.runtimeIds, playRuntimeIds: boot.runtimeIds,
    ...(stShell ? { stShellSession: stShell.session } : {}),
    ...(stBridge ? { stShellBridge: stBridge.bridge } : {}),
    ...(workshopHome ? { workshopHome } : {}),
    workContentsService: { async read(scope) {
      const row = (await libraryService.listWorks(scope)).find(row => row.workId === scope.workId);
      if (!row) throw Object.assign(new Error('该作品未在当前作品库登记'), { code: 'WORK_CONTENTS_NOT_FOUND' });
      if (row.contents) return { contents: row.contents };
      return { contents: { characters: null, worldbook: null, regex: null, variables: null, scriptDetected: null,
        missingOpening: null, missing: ['该运行系统未供应作品定义或卡文件'] } };
    } },
    runtimeProfile: THREE_RUNTIME_PROFILE,
    ...(boot.capabilities.originalCardWorkshop ? { originalCardWorkshop: { read: call('originalCardWorkshop', 'read'), export: call('originalCardWorkshop', 'export'),
      ...(cardBlocks ? { cardBlocks } : {}),
      ...(boot.capabilities.cardInspection ? { previewCard: call('originalCardWorkshop', 'previewCard') } : {}),
      ...(boot.capabilities.cardContentBrowser ? Object.fromEntries(['readContents', 'saveContents', 'undoContents'].map(method => [method, call('originalCardWorkshop', method)])) : {}),
      ...(boot.capabilities.originalCardWorkshopSave ? { save: call('originalCardWorkshop', 'save') } : {}) } } : {}),
    ...(agents ? { conversationAgents: agents } : {}),
    memoryControlService: { runtimeIds: [], ...(archive ? { archive } : {}), bindArchive: binding => createPlayArchiveRemote(binding, invoke) },
    ...(boot.nativeCardEditing ? { nativeCardEditing: { instanceId: boot.nativeCardEditing.instanceId,
      service: { supportsRuntime: (id, kind) => kind === 'card' && boot.nativeCardEditing.runtimeIds.includes(id), read: call('nativeCardEditing', 'read'), save: call('nativeCardEditing', 'save') } } } : {}),
    ...(boot.slots ? { modelSlotConfiguration: { ...boot.slots, saveOverrides: overrides => invoke('slots', 'save', { overrides }) } } : {}),
    ...(boot.usage ? { modelUsage: { scope: boot.usage.scope, ...(boot.usage.roundId === undefined ? {} : { roundId: boot.usage.roundId }),
      query: () => invoke('usage', 'read') } } : {}), ...(modelSettingsPort ? { modelSettingsPort } : {}),
    ...(boot.capabilities.writingPresets ? { writingPresets: { runtimeIds: boot.capabilities.writingPresets.runtimeIds,
      ...Object.fromEntries(['list', 'save', 'setPlayer', 'read', 'selectSession'].map(method => [method, call('writingPresets', method)])) } } : {}),
    ...(boot.capabilities.mediaPlugins ? { mediaPlugins: Object.freeze(Object.fromEntries(
      ['read', 'setFlag', 'generate', 'layout', 'place', ...(boot.capabilities.mediaPlugins.settings ? ['readSettings', 'saveProvider', 'saveNovelAiPreset', 'saveImagePromptOptions', 'clearKey', 'preview'] : [])].map(method => [method, call('mediaPlugins', method)]))) } : {}),
    ...(boot.capabilities.sceneAudio ? { sceneAudio: Object.freeze(Object.fromEntries(
      ['read', 'setFlag', 'library', 'select', 'asset'].map(method => [method, call('sceneAudio', method)]))) } : {}),
    ...(boot.capabilities.translation ? { translation: Object.freeze(Object.fromEntries(
      ['read', 'setFlag', 'readSettings', 'saveProvider', 'clearKey', 'saveOptions', 'translateText'].map(method => [method, call('translation', method)]))) } : {}),
    ...(boot.capabilities.requestInspector ? { requestInspector: Object.freeze({
      start: call('requestInspector', 'start'),
      stop: call('requestInspector', 'stop'),
      list: call('requestInspector', 'list'),
      read: call('requestInspector', 'read'),
      ...(boot.capabilities.requestInspectorDiff === true ? { diff: call('requestInspector', 'diff') } : {}),
    }) } : {}),
    ...(boot.capabilities.atDryRun === true ? { atDryRun: Object.freeze({
      inspect: call('atDryRun', 'inspect'),
    }) } : {}),
    ...(Array.isArray(boot.capabilities.workshopPrecheck) && boot.capabilities.workshopPrecheck.length ? { workshopPrecheck: Object.freeze({
      compare: call('workshopPrecheck', 'compare'),
    }) } : {}),
    ...(boot.capabilities.stPanelGeneration === true ? { stPanelGeneration: Object.freeze({
      prepare: call('stPanelGeneration', 'prepare'),
      generate: call('stPanelGeneration', 'generate'),
      revoke: call('stPanelGeneration', 'revoke'),
      cancel: call('stPanelGeneration', 'cancel'),
    }) } : {}),
    ...(boot.capabilities.stStage === true ? { stStage: Object.freeze({
      readEntry: call('stStage', 'readEntry'),
      prepareFrame: call('stStage', 'prepareFrame'),
      ...(boot.capabilities.stWorldbookWrite === true ? {
        readWorldbook: call('stStage', 'readWorldbook'),
        writeWorldbook: call('stStage', 'writeWorldbook'),
      } : {}),
    }) } : {}),
    ...(boot.capabilities.stSwipeHistory === true ? { stSwipeHistory: Object.freeze({
      listStSwipes: call('play', 'listStSwipes'),
      forkStSwipe: call('play', 'forkStSwipe'),
    }) } : {}),
    ...(modelDefaultApplication ? { modelDefaultApplication } : {}), ...(customUi ? { customUi } : {}),
    ...(ecosystem ? { ecosystem } : {}),
    ...(socialAdapter ? { runtimeMemoryServices: { [socialAdapter.runtimeId]: socialAdapter.memory } } : {}),
    queryUsage: () => invoke('usage', 'read'), rpc: invoke,
  };
}

function eventStream(url, listener, onDiagnostic) {
  const stream = new EventSource(url, { withCredentials: true });
  stream.onmessage = event => { try { listener(JSON.parse(event.data)); } catch (error) { onDiagnostic?.(error); } };
  return () => stream.close();
}

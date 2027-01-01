import { createCapabilityProbe } from './model-capability-probe.mjs';
import { inspectAtPublication, inspectStNovelSources, requirePublication } from './publication-check.mjs';
import { describeWorkshopRegexMirror, hasCardConnectionValue } from '../compatibility/clean-room-card-mapper.mjs';
import { createFeedbackPackage } from './feedback-package.mjs';
import { AsyncLocalStorage } from 'node:async_hooks';
import { dirname, join } from 'node:path';
import { createExternalMigrationService02, EXTERNAL_MIGRATION_ENDPOINT_02 } from './rph-0.2-external-migration-service.mjs';
import { createRph02Assembly, RPH_02_ENDPOINT } from './rph-0.2-assembly.mjs';
import { openMemoryService } from '../memory-service/index.mjs';
import { memoryV2ScopeKey } from '../memory-service/v2/scope.mjs';
import { createAtomicJsonFile, fields, required, hostError, dependency, diagnose } from './batch1-02-host-support.mjs';
import { absoluteRoot, checkedPath, leaf, readBoundFile, createDiskOriginalReader, createFileModelDefault } from './rph-0.2-real-host-files.mjs';
import { checkLegacyPersona, createPlayerPersonas, publicUiPrefs, stPlayerProfile } from './player-personas.mjs';
import { createCandidatePlayback, createDshDraftWorkshop, createWorkshopTrialRunner, createWorkshopTrialService, exportWorkshopDraft, WORKSHOP_TRIAL_METHODS } from './rph-0.2-draft-workshop.mjs';
import { revisionOf } from './author-operation-journal.mjs';
import { createGuidedReviewCopies } from './guided-review-copy.mjs';
import { createEditReviewCopies } from './workshop-edit-review.mjs';
import { createWorkshopEditChats } from './workshop-edit-chats.mjs';
import { RUNTIME_IDS_02 } from './rph-0.2-runtime-policy.mjs';
import { createCardImporter02, CARD_IMPORT_ENDPOINT_02 } from './rph-0.2-card-import.mjs';
import { backupFailureMessage, backupMessages, createEcosystem02, ECOSYSTEM_ENDPOINTS_02 } from './rph-0.2-ecosystem.mjs';
import { createStageTheater } from './stage-theater.mjs';
import { createPlayComposerStore } from './play-composer-drafts.mjs';
import { createCurrentArchiveIssuer02 } from './rph-0.2-current-archive.mjs';
import { createDesktop02SocialLibrary } from './rph-0.2-social-library.mjs';
import { createLibraryManagement02 } from './rph-0.2-library-management.mjs';
import { createCardWorkingCopy02, createPublishedStCards02, readWorkshopCardSource, stPlaySourceVersion } from './rph-0.2-card-working-copy.mjs';
import { inspectStScriptDomains } from './st-panel-declarations.mjs';
import { inspectAtLegacyDomains } from './at-card-display.mjs';
import { isDeepStrictEqual as sameVersion } from 'node:util';
import { createCardInspectionService } from './card-inspection-service.mjs';
import { createWorkshopCardState } from './workshop-card-state.mjs';
import { createWorkshopCardBrowser } from './workshop-card-browser.mjs';
import { createWorkshopCardBlocks } from './workshop-card-blocks.mjs';
import { createWorkshopCardBlocksRoutes, createWorkshopCardBlocksNodeHandler, WORKSHOP_CARD_BLOCKS_ENDPOINT } from './workshop-card-blocks-routes.mjs';
import { createWorkshopAgentPorts02 } from './rph-0.2-workshop-agent-tools.mjs';
import { mergeAtHelper } from './workshop-at-helper.mjs';
import { normalizePack, validateRuleAdoption } from '../agent-tavern-runtime/pack.mjs';
import { alignWorkshopAtWorldbook } from './workshop-at-worldbook.mjs';
import { createNativeEditingService } from '../runtime-adapters/native-editing/service.mjs';
import { createSaveCardSyncService, SAVE_CARD_SYNC_METHODS } from './save-card-sync-service.mjs';
import { createStPanelResourceHost } from './st-panel-resource-host.mjs';
import { createOriginalUiResourceHost, originalScriptDomains } from './original-ui-resources.mjs';
import { createWorkshopAdoption02 } from './rph-0.2-workshop-adoption.mjs';
import { workshopCreationOperations } from './workshop-creation-operations.mjs';
import { createWorkshopSkills } from './workshop-skills.mjs';
import { createNovelProjectService } from './rph-0.2-novel-project.mjs';
import { createEngineConfigService } from './rph-0.2-engine-config-service.mjs';
import { readStCardUiIdentity02 } from './rph-0.2-bootstrap-runtimes.mjs';
import { exportOriginalCardPng, importOriginalCardJson } from './rph-0.2-card-codec.mjs';
import { exportEmbeddedWorkshopPng, exportEmbeddedV3WorkshopPng } from './workshop-embedded-export.mjs';
import { versionIdentity } from './st-save-definition.mjs';

export const RPH_02_WORKSHOP_ENDPOINT = '/api/rph-0.2/workshop';
const denied = () => hostError('HOST_02_ACCESS', '原桌面认证或作用域授权未通过');
const importMessages = {
  CARD_PAYLOAD_CONFLICT: '文件里有冲突的作品正文，请分别导出后导入。',
  CARD_RUNTIME_SELECTION: '请核对文件格式与所选引擎。AT 备份只能导入 Agent-Tavern。',
  CARD_AUTHOR_STATE_REVIEW: '文件或导入条件已改变，请重新核对原作变量更新。',
  CARD_IMPORT_PENDING: '这次导入已经受理，请先核对原来的入库结果。',
  AT_RULES_APPROVAL: '请从原卡重新预览并确认公式或人物归属规则。',
  AUTHOR_STATE_INVALID: '请核对原卡的状态协议并重新确认本次写入。',
  WORKSHOP_SEMANTICS_INVALID: '请核对本次导入的工作台触发设置。',
};

// The pre-draft ST working copy is only an editing baseline until the work
// has an adopted edition. After transfer that legacy file can still exist
// without a local draft. Keep reads, patching, undo and milestones on one store.
function bindWorkshopStorage(options, publication) {
  const original = createCardWorkingCopy02({ ...options, rememberOriginal: publication?.rememberOriginal });
  if (!publication) return original;
  const adopted = createCardWorkingCopy02({ ...options, storageDirectory: join('drafts', 'sillytavern') });
  return Object.freeze(Object.fromEntries(Object.keys(original).map(method => [method, async (input, ...args) => {
    const target = method === 'read' || method === 'readStored' ? input : input.scope;
    const store = target?.runtimeId === 'sillytavern' && await publication.versionFor(target.workId) ? adopted : original;
    return store[method](input, ...args);
  }])));
}

// 正式底本和游玩快照使用字符串版本。只在进入离线回放时转成其整数版本。
function replayRevision(value) {
  const revision = typeof value === 'string' ? Number(value) : NaN;
  if (!Number.isSafeInteger(revision) || revision < 0 || String(revision) !== value)
    throw hostError('WORKSHOP_REPLAY_STALE', '请重新读取正式底本和已结清的保存点');
  return revision;
}

/** The only resources created here belong to the explicit 0.2 persistence root, never an installed 0.1 host. */
export async function createRph02RealHostAdapter({ instanceId, connection, authenticate, authorizeOperation,
  persistenceRoot, originals, scope, readContext, readCurrentScene, mainModelFile, readMain,
  readMainCapabilities = () => ({}), modelDefaultApplication, assertModelSelection, transport,
  readPermission = target => target.kind === 'workshop' ? 'tiered' : 'ask_all', assertAgentApproval, assertUserConfirmation, draftRoot,
  getDraftPort, libraryService, playService, trialRuntime, migrationPorts, readReplayCheckpoint, panelResourceOwner, modelSettingsService, nativeCardEditing, customUi,
  runtimeIds = RUNTIME_IDS_02, runtimeVersions = {}, runtimeProfile, usageContext, onDiagnostic,
  backupSource, assertBackupReadable, helpDirectories, uiHandlers, socialModelClient, portableBackupEndpoint, openPlayArchive, restoreNativeWorks, readRestoreStatus, runPlayerInput,
  bindModelUsageContext, onModelUsageContext, requestInspector,
  agentCardLibrary, adoptAgentCard, updateAgentCard, stAdoption, stPublication, socialLibraryViewUrl, workshopHome, stShellSession, stCardBridge, writingPresetsService, mediaPluginsService, sceneAudioService, translationService,
  contextInsightService, webResearchService, playResearch, localPluginsRpc, visionBridgeSettings, visionBridgeService, webResearchRpc, visionBridgeRpc,
  lwTrainerRpc, personalMemoryRpc, personalMemoryService, storyBookRpc, cardUpgradeRpc,
  trialBrowserDriverFactory, allowedOrigin, hasTrialBrowserDriver, resolveContextWindow, resolveModelProtocol } = {}) {
  for (const [value, name] of [[authenticate, '原请求认证'], [authorizeOperation, '原同步权限证明'],
    [assertModelSelection, '原模型目录校验'], [readContext, '原记忆角色视角'], [readCurrentScene, '原记忆现场'],
    [assertAgentApproval, '原显式审批'], [assertUserConfirmation, '原 USER 证明']]) dependency(value, name);
  for (const method of ['open', 'run', 'close']) dependency(transport?.[method], `原 transport.${method}`);
  if (!connection || typeof connection !== 'object') throw denied();
  memoryV2ScopeKey(scope); scope = Object.freeze({ ...scope });
  if (customUi && memoryV2ScopeKey(customUi.scope) !== memoryV2ScopeKey(scope)) throw denied();
  fields(originals, ['stCharactersRoot', 'stPresets']); absoluteRoot(originals.stCharactersRoot);
  persistenceRoot = absoluteRoot(persistenceRoot); await checkedPath(persistenceRoot);
  const engineConfigService = createEngineConfigService({ dataRoot: dirname(persistenceRoot) });
  for (const name of ['archive.sqlite', 'model-slots.json', 'model-usage.json', 'main-model.json']) await checkedPath(join(persistenceRoot, name));
  if (mainModelFile !== undefined) await checkedPath(mainModelFile);
  const context = new AsyncLocalStorage(), accepted = new Set(); let closing = false, retired = false, retirement;
  const principal = () => context.getStore()?.principal;
  const proof = (operation, target) => {
    if (principal() !== connection) throw denied();
    const result = authorizeOperation({ connection, operation, scope: target });
    if (result?.then) { void Promise.resolve(result).catch(error => diagnose(onDiagnostic, error)); throw hostError('HOST_02_BINDING', '权限证明须同步'); }
    if (result !== true) throw denied(); return true;
  };
  const assertRequest = async request => {
    const authenticated = await authenticate(request);
    if (authenticated !== connection) throw denied();
    context.getStore().principal = connection;
    proof('request', scope); return connection;
  };
  const approval = input => assertAgentApproval({ ...input, request: context.getStore()?.request, principal: principal() });
  const importer = createCardImporter02({ root: join(persistenceRoot, 'card-imports'), stCharactersRoot: originals.stCharactersRoot, assertAccess: proof,
    agentCardLibrary,adoptAgentCard });
  let workshop;
  const readOriginal = createDiskOriginalReader(originals);
  const stSourceStamp = async workId => ({
    origin: JSON.stringify(await stPlaySourceVersion({ workId, persistenceRoot, charactersRoot: originals.stCharactersRoot })),
    version: await stPublication?.versionFor(workId),
  });
  const stIdentity = (workId, version) => readStCardUiIdentity02({ workspaceId: scope.workspaceId, workId,
    persistenceRoot, charactersRoot: originals.stCharactersRoot, ...(version && { cardRevision: versionIdentity(version) }) });
  let cachedSource;
  const draftStorage = bindWorkshopStorage({
    persistenceRoot, readOriginal,
    async readSource(target, { includePng } = {}) {
      if (target.runtimeId === 'sillytavern') {
        const before = await stSourceStamp(target.workId);
        const cache = includePng === false && /^import-[a-f0-9-]{36}\.png$/.test(target.workId);
        if (cache && cachedSource?.workId === target.workId && sameVersion(cachedSource.stamp, before))
          return structuredClone(cachedSource.value);
        let original;
        if (before.version) {
          const { card, preset, version } = await stPublication.read(target.workId);
          if (version !== before.version) throw hostError('WORKSHOP_COPY_STALE', '正式作品已改变');
          const cover = includePng !== false && (await readOriginal(target)).pngBytes;
          original = { card, ...(preset !== undefined && { preset }),
            ...(cover && { pngBytes: exportOriginalCardPng(cover, card) }) };
        } else original = await readWorkshopCardSource({ persistenceRoot, readOriginal, scope: target, includePng });
        if (!sameVersion(before, await stSourceStamp(target.workId))) throw hostError('WORKSHOP_COPY_STALE', '原卡已改变');
        const value = { ...original, stOrigin: before.origin };
        if (cache) cachedSource = { workId: target.workId, stamp: before, value: structuredClone(value) };
        return value;
      }
      if (target.runtimeId === 'agent-tavern' && agentCardLibrary) {
        const work = agentCardLibrary.readWork(target.workId);
        // pngBytes is the ST working-copy carrier. Keep the AT cover separate from that rewrite.
        return { card: work.pack, sourceRevision: work.revision,
          ...(includePng && work.cover && { atCover: work.cover.bytes }) };
      }
      throw hostError('WORKSHOP_TRIAL_RUNTIME', '当前运行系统未支持工坊草稿读写');
    },
    readDraftSource: async target => {
      const draft = workshop?.getDraftPort?.({ kind: 'workshop', ...target });
      return draft?.isNewCard ? draft.readSource() : null;
    },
  }, stPublication);
  // 手工整卡、原生字段、内容块都在此检查。只有引导提案的审批端口可以直接保存未完成的新卡。
  const workingCards = Object.freeze({ ...draftStorage,
    save(input, options) {
      if (workshop.getDraftPort(input.scope)?.canEditManually === false)
        throw hostError('AGENT_AUTHORING_NOT_SUBMITTED', '请先确认创作简报并逐块批准四块内容，完成后可以手动编辑。');
      return draftStorage.save(input, options);
    },
  });
  const cardBlocksHandler = createWorkshopCardBlocksNodeHandler({ routes: createWorkshopCardBlocksRoutes({
    service: createWorkshopCardBlocks({ workingCards }), instanceId, assertRequest,
    assertAccess: ({ workId }) => proof('original-read-export', { runtimeId: 'sillytavern', workId }),
    isCurrent: () => !closing,
  }) });
  // Check the whole source before a read tool selects a value without its key,
  // or hands a large result to the spill store. Manual local editing stays lossless.
  const editingCards = { ...draftStorage, async read(target, options) {
    const source = await draftStorage.read(target, options);
    if (hasCardConnectionValue(source.card))
      throw hostError('WORKSHOP_CARD_CREDENTIAL', '请先在本地清空作品中的接口凭据字段，再让助手读取。');
    return source;
  } };
  const captureDraftBasis = async (target, seed) => {
    proof('original-read-export', target);
    const source = workshop.getDraftPort(target)?.isNewCard ? seed
      : target.runtimeId === 'sillytavern' ? await stSourceStamp(target.workId)
      : agentCardLibrary?.readWorkGeneration?.(target.workId);
    if (source === undefined) return;
    return { source, draft:await workingCards.draftGeneration({ scope:target }) };
  };
  const cardWorkshop = createWorkshopAgentPorts02({ workingCards: draftStorage, editingCards, agentTavern: !!agentCardLibrary,
    captureTrialBasis: captureDraftBasis,
    assertAccess: target => proof('original-read-export', target), isCurrent: () => !closing });
  const saveCardSync = agentCardLibrary && playService && createSaveCardSyncService({ persistenceRoot,
    workspaceId: scope.workspaceId, library: agentCardLibrary, play: playService, assertAccess: proof });
  const syncRuntimeIds = saveCardSync ? ['agent-tavern'] : [];
  if (runtimeIds.includes('sillytavern') && typeof stAdoption?.invoke === 'function') syncRuntimeIds.push('sillytavern');
  async function listedWorkIds(runtimeId) {
    const works = await libraryService.listWorks({ runtimeId, includeCover: false });
    return new Set(works.map(row => row.workId));
  }
  async function requireListedWork({ runtimeId, workId }) {
    if (!(await listedWorkIds(runtimeId)).has(workId)) throw denied();
  }
  async function syncCard(method, input) {
    const target = input?.scope;
    if (!syncRuntimeIds.includes(target?.runtimeId)) throw hostError('PLAY_SCOPE_INVALID', '当前引擎未启用存档同步');
    if (target.runtimeId === 'agent-tavern') return saveCardSync.invoke(method, input);
    memoryV2ScopeKey(target);
    if (target.workspaceId !== scope.workspaceId) throw hostError('PLAY_SCOPE_INVALID', '存档不属于当前工作区');
    proof('save-card-sync', target);
    proof('original-read-export', { workspaceId: scope.workspaceId, runtimeId: target.runtimeId, workId: target.workId });
    const operation = SAVE_CARD_SYNC_METHODS[method];
    if (operation === 'preview' || operation === 'sync') await requireListedWork(target);
    return stAdoption.invoke(operation, input);
  }
  let workshopTrials;
  // A draft can use the default isolated environment, but never borrow an
  // exception granted to the published code. Keep the file stamp host-side.
  async function authorizeInteractivePreview({ scope: target, current }) {
    proof('original-read-export', target);
    const unavailable = () => hostError('CARD_PREVIEW_AUTHORIZATION', '当前作品版本未获准在工坊中运行面板脚本。');
    if (target.runtimeId !== 'sillytavern' || !current.stOrigin || closing) throw unavailable();
    const { gate } = ecosystem;
    const stamp = await stSourceStamp(target.workId);
    const card = await stIdentity(target.workId, stamp.version);
    if (current.stOrigin !== stamp.origin || !sameVersion(stamp, await stSourceStamp(target.workId)))
      throw hostError('WORKSHOP_COPY_STALE', '原卡已改变，请保留输入并核对当前版本。');
    proof('ui-capabilities', card);
    if (closing || current.revision > 0 && !gate.enabled(card) || !gate.isGranted(card, 'panel_dynamic_code'))
      throw unavailable();
    const version = gate.grantVersion(card, 'card_iframe');
    if (version === undefined) throw unavailable();
    return String(version);
  }
  async function inspectWork(target) {
    fields(target, ['runtimeId', 'workId']);
    const { runtimeId, workId } = target;
    if (!['sillytavern', 'agent-tavern'].includes(runtimeId) || typeof workId !== 'string' || !workId) throw denied();
    proof('original-read-export', target);
    const { workspaceId } = scope, { gate } = ecosystem;
    if (runtimeId === 'sillytavern') {
      const before = await stSourceStamp(workId);
      const card = await stIdentity(workId, before.version);
      proof('ui-capabilities', card);
      const published = stPublication ? await stPublication.read(workId)
        : await createPublishedStCards02({ persistenceRoot, readOriginal }).read(target);
      if (!sameVersion(before, await stSourceStamp(workId))) throw hostError('PLAY_ACTION_STALE', '作品已变化，请重读。');
      const domains = inspectStScriptDomains(published.card, gate.enabled(card), gate.isGranted(card, 'card_iframe'));
      return { card, cardCapabilities: gate.inspectWork(card, domains, false) };
    }
    if (!agentCardLibrary) throw denied();
    const { pack } = agentCardLibrary.readWork(workId);
    const card = { workspaceId, runtimeId, workId, cardRevision: pack.version };
    proof('ui-capabilities', card);
    const legacy = pack.cardOrigin?.family === 'legacy-st';
    const domains = legacy ? inspectAtLegacyDomains(pack, gate.isGranted(card, 'card_iframe'), gate.enabled(card))
      : originalScriptDomains({ originalUi: pack.originalUi, displayRules: pack.displayRules });
    return { card, cardCapabilities: gate.inspectWork(card, domains, legacy) };
  }

  const readWorkshopSource = async (target, options) => {
    fields(target, ['runtimeId', 'workId']); proof('original-read-export', target);
    return workingCards.read(target, options);
  };
  const exportEmbeddedV3 = async input => {
    fields(input, ['scope', 'expectedRevision', 'purpose', 'base64']);
    const { scope, purpose, expectedRevision } = input;
    fields(scope, ['runtimeId', 'workId']);
    proof('workshop', scope);
    proof('original-read-export', scope);
    if (purpose !== 'private' || scope.runtimeId !== 'sillytavern' || typeof scope.workId !== 'string' ||
        !/^import-[a-f0-9-]{36}\.png$/.test(scope.workId) || workshop.getDraftPort(scope)?.isNewCard)
      throw hostError('WORKSHOP_EXPORT_FORMAT', '仅支持已导入的 ST 工程私人另存');
    await requirePublication(purpose);
    const generation = await workingCards.draftGeneration({ scope });
    const stale = () => hostError('WORKSHOP_COPY_STALE', '草稿已变化，请重新读取后导出');
    let current;
    try {
      current = await workingCards.read(scope, { includePng: true });
    } catch (error) {
      if (error.code === 'ENOENT' || error instanceof SyntaxError || error.code?.startsWith('CARD_'))
        throw hostError('ST_IMPORT_SOURCE', '请核对导入作品的原卡来源');
      throw error;
    }
    if (current.revision !== expectedRevision) throw stale();
    const bytes = await exportEmbeddedV3WorkshopPng({ input, current, persistenceRoot, readOriginal, stSourceStamp });
    if (generation !== await workingCards.draftGeneration({ scope })) throw stale();
    return { format: 'embedded-v3-png', revision: current.revision, base64: bytes.toString('base64') };
  };
  const prepareAtDraft = (before, submitted, input) =>
    mergeAtHelper(before, alignWorkshopAtWorldbook(before, submitted), input);
  const workshopCardState = createWorkshopCardState({ workingCards, captureDraftBasis,
    authorize(target, action) {
      if (closing) throw hostError('HOST_02_RETIRED', '0.2 宿主正在关闭');
      proof('workshop', target);
      proof('original-read-export', target);
      const port = workshop.getDraftPort(target);
      if (port?.isNewCard || action !== 'read' && port?.canEditManually === false)
        throw hostError('AGENT_AUTHORING_NOT_SUBMITTED', '请先完成原稿确认，再到已有作品编辑初值。');
    } });
  const workshopCard = async (method, input, options) => {
    if (method === 'workshopCardState') return workshopCardState(input);
    if (method === 'workshopCardPatchAtFields') {
      fields(input, ['scope', 'expectedRevision', 'expectedSourceRevision', 'changes']);
      fields(input.scope, ['runtimeId', 'workId']);
      proof('original-read-export', input.scope);
      if (input.scope.runtimeId !== 'agent-tavern' || !agentCardLibrary || workshop.getDraftPort(input.scope)?.isNewCard)
        throw hostError('WORKSHOP_AT_FIELD_UNSUPPORTED', '字段修改仅支持已有 AT 作品');
      return workingCards.patchAtFields(input);
    }
    if (method === 'workshopCardPatch' || method === 'workshopCardReadWorldbookPage') {
      const patch = method === 'workshopCardPatch';
      fields(input, patch ? ['scope','expectedRevision','ops'] : ['scope','expectedRevision','offset','limit','query','source']);
      fields(input.scope, ['runtimeId','workId']); proof('original-read-export', input.scope);
      if (input.scope.runtimeId !== 'sillytavern' || patch && !Array.isArray(input.ops) || workshop.getDraftPort(input.scope)?.isNewCard)
        throw hostError('WORKSHOP_ENTRY_CONFLICT', '分页仅支持已有 ST 卡的世界书');
      return patch ? workingCards.save(input) : workingCards.page(input, () => stSourceStamp(input.scope.workId));
    }
    fields(input, method === 'workshopCardRead' ? ['scope'] : method === 'workshopCardExport'
      ? ['scope', 'format', 'expectedRevision', 'purpose'] : ['scope', 'card', 'expectedRevision', 'helperScripts', 'initVars']);
    const current = await readWorkshopSource(input.scope, { includePng: method !== 'workshopCardRead' });
    if (method === 'workshopCardRead') {
      const regexMirror = input.scope.runtimeId === 'sillytavern' && !current.generation && !workshop.getDraftPort(input.scope)?.isNewCard
        ? describeWorkshopRegexMirror(current.card) : undefined;
      return { card: current.card, revision: current.revision, ...(regexMirror && { regexMirror }),
        ...(current.sourceRevision === undefined ? {} : { sourceRevision: current.sourceRevision, sourceChanged: !!current.sourceChanged }),
        ...(current.generation ? { generation: current.generation, authoring: current.authoring } : {}) };
    }
    if (method === 'workshopCardExport') {
      if (current.revision !== input.expectedRevision) throw hostError('WORKSHOP_COPY_STALE', '草稿已变化，请重新读取后导出');
      await requirePublication(input.purpose, () => {
        if (hasCardConnectionValue(current.card)) return { publishable: false, issues: [{
          issueId: 'CARD_CREDENTIAL:card', severity: 'error', code: 'CARD_CREDENTIAL', targetPath: 'card',
          message: '请先在本地清空作品中的接口凭据字段，再公开分享。',
        }] };
        if (input.scope.runtimeId === 'sillytavern' && ['json', 'png'].includes(input.format))
          return inspectStNovelSources(current.card);
        return input.scope.runtimeId === 'agent-tavern' ? inspectAtPublication(current.card) : { publishable: true };
      });
      const cover = current.atCover ?? current.pngBytes;
      const bytes = input.format === 'embedded-v2-png'
        ? await exportEmbeddedWorkshopPng({ input, current, persistenceRoot, readOriginal, stSourceStamp })
        : exportWorkshopDraft(current.card, input.format, cover, input.scope.runtimeId);
      return { format: input.format, revision: current.revision, base64: bytes.toString('base64') };
    }
    // Only the local apply path supplies options. Never accept a binding
    // from the RPC payload or from inside the card being edited.
    if (options?.goalCommit && (current.sourceChanged || current.revision !== input.expectedRevision ||
        !sameVersion(current.card, options.beforeCard)))
      throw hostError('AGENT_DRAFT_CHANGED', '合入前底稿已改变，请重新核对目标检查点');
    const submitted = importOriginalCardJson(input.card);
    const at = input.scope.runtimeId === 'agent-tavern';
    if (at && (submitted?.id !== input.scope.workId || submitted.version !== current.card.version))
      throw hostError('NATIVE_EDIT_CONFLICT', '原作身份或版本已变化，请重新读取草稿');
    if (!at && (input.helperScripts !== undefined || input.initVars !== undefined))
      throw hostError('NATIVE_EDIT_TYPE', 'ST 请随完整角色卡保存扩展');
    const card = at ? prepareAtDraft(current.card, submitted, input) : submitted;
    if (options?.goalCommit) await options.checkSource();
    if (at && card.authorState?.enabled) {
      const original = agentCardLibrary.readWork(input.scope.workId).pack;
      if (card.authorState.protocol === 'mainModel' || original.authorState?.protocol === 'mainModel')
        validateRuleAdoption(normalizePack(card), original);
    }
    const saved = await workingCards.save({ scope: input.scope, expectedRevision: input.expectedRevision,
      snapshot: { card,
        ...(current.preset === undefined ? {} : { preset: current.preset }) }, initialSource: current }, options);
    return { ...saved, draftOnly: true, ...(at ? { version: current.card.version } : {}) };
  };
  if (customUi) {
    const imported = await context.run({ principal: connection }, () => importer.readCustomUiBinding(scope));
    customUi = { ...customUi, surfaces: customUi.surfaces ?? imported?.surfaces ?? [],
      cardRevision: customUi.cardRevision ?? imported?.cardRevision };
  }
  const { stCompat } = await engineConfigService.readStCompat().catch(error => {
    if (error instanceof SyntaxError) throw hostError('ENGINE_CONFIG_STORAGE', '引擎设置无法读取，请使用安全启动核对。');
    throw error;
  });
  const ecosystem = await createEcosystem02({ root: persistenceRoot, stCharactersRoot: originals.stCharactersRoot,
    sandboxConfig: stCompat, workspaceId: scope.workspaceId, assertAccess: proof, importer,
    assertUserConfirmation: input => assertUserConfirmation({ ...input, connection, request: context.getStore()?.request }),
    backupSource, assertBackupReadable, restorePreferences: async prefs => {
      if (!prefs?.uiPrefs || typeof prefs.uiPrefs !== 'object') return { status: 'skipped', reason: 'no-ui-prefs' };
      // Decide inside the same queue as normal saves. Abort the write if a local edit won the race.
      const existing = new Error('Local preferences already exist');
      const incoming = sanitizeUiPrefs(prefs.uiPrefs);
      if (!sameVersion(incoming, prefs.uiPrefs)) return { status: 'skipped', reason: 'unsupported-ui-prefs' };
      let unchanged = false;
      try {
        return await uiPrefs.change(current => {
          if (current && Object.keys(current).length) {
            unchanged = sameVersion(publicUiPrefs(current), incoming);
            throw existing;
          }
          return { value: incoming, result: { status: 'completed' } };
        });
      } catch (error) {
        if (error === existing) return unchanged ? { status: 'completed', unchanged: true } : { status: 'skipped', reason: 'existing' };
        throw error;
      }
    }, helpDirectories, uiHandlers, socialModelClient, portableBackupEndpoint, restoreNativeWorks });
  stCardBridge?.bindGate(ecosystem.gate);
  playService?.bindCardCapabilityGate?.(ecosystem.gate);
  const panelResources = createStPanelResourceHost({ gate: ecosystem.gate, owner: panelResourceOwner });
  const originalUiResources = createOriginalUiResourceHost({ gate: ecosystem.gate,
    bindTrial: card => workshopTrials?.isTrialCard(card) ? workshopTrials.resourceBinding(card) : null,
    readPlay: input => workshopTrials?.has(input.workId) ? workshopTrials.readPlay(input) : playService.playRead(input),
    readWork: agentCardLibrary && (workId => agentCardLibrary.readWork(workId)), persistenceRoot });
  if(socialLibraryViewUrl)libraryService=createDesktop02SocialLibrary({libraryService,viewUrl:socialLibraryViewUrl,
    invoke:(method,input)=>ecosystem.invoke(ECOSYSTEM_ENDPOINTS_02.socialChat,method,input)});
  if (libraryService) {
    const source = libraryService;
    const social = createDesktop02SocialLibrary({ libraryService: source,
      invoke: (method, input) => ecosystem.invoke(ECOSYSTEM_ENDPOINTS_02.socialChat, method, input) });
    libraryService = createLibraryManagement02({ root: persistenceRoot, assertAccess: proof, generateCover: mediaPluginsService?.generateCover,
      libraryService: { ...source, getStatus: social.getStatus, listWorks: social.listWorks, listSessions: social.listSessions } });
  }
  const checkModel = async (selection, target) => {
    proof('model', target);
    if (await assertModelSelection(selection, { connection, scope: target }) !== true) throw hostError('AGENT_MODEL_REJECTED', '选择未获原模型目录授权');
    return true;
  };
  const fileMain = !modelDefaultApplication && !readMain
    ? createFileModelDefault({ file: mainModelFile ?? join(persistenceRoot, 'main-model.json'),
      assertAccess: () => proof('models'), assertModelSelection: checkModel }) : undefined;
  if (!readMain && !fileMain && typeof modelDefaultApplication?.readDefault !== 'function')
    throw hostError('HOST_02_BINDING', '主模型读取 owner 未供应');
  const main = readMain ?? fileMain?.readMain ?? (async () => {
    proof('models'); const result = await modelDefaultApplication.readDefault();
    if (result?.ok !== true) throw hostError('REAL_HOST_MODEL_READ', '原主模型配置读取失败');
    return result.value.selection ?? result.value.default?.selection;
  });
  const usage = usageContext ?? { usageScope: memoryV2ScopeKey(scope) };
  const allowedUsageScopes = new Set([usage.usageScope]);
  // 同一轮的后续调用和补录沿用原顺序，不能把查询切回旧轮。
  const usageOrder = new WeakMap();
  let currentUsage = usage, issued = 0, selected = 0;
  const selectUsage = value => {
    if (!usageOrder.has(value)) usageOrder.set(value, ++issued);
    const order = usageOrder.get(value);
    if (order > selected) {
      selected = order;
      currentUsage = { usageScope: value.scope, roundId: value.roundId };
    }
  };
  onModelUsageContext = value => {
    if (!value) return;
    allowedUsageScopes.add(value.scope);
    selectUsage(value);
  };
  const requireRound = roundId => {
    if (typeof roundId !== 'string' || !roundId.trim())
      throw hostError('AGENT_USAGE_ROUND_REQUIRED', '缺 roundId：请提供本轮有效的输入 ID');
    return roundId;
  };
  const readAgentUsage = () => {
    const store = context.getStore();
    if (store?.agentUsage) {
      selectUsage(store.agentUsage);
      return { ...store.agentUsage };
    }
    const roundId = store?.roundId ?? usage.roundId;
    return { scope: usage.usageScope, ...(roundId === undefined ? {} : { roundId }) };
  };
  bindModelUsageContext?.(() => {
    const value = context.getStore()?.modelUsageContext;
    if (!value) return readAgentUsage();
    onModelUsageContext(value);
    return value;
  });
  const runAgentRound = (requestId, operation) => {
    const roundId = requireRound(usage.roundId === undefined ? requestId : usage.roundId);
    const agentUsage = { scope: usage.usageScope, roundId };
    // 先预留次序；直到传输端或补录端读取上下文才切换。
    usageOrder.set(agentUsage, ++issued);
    return context.run({ ...context.getStore(), roundId, agentUsage }, operation);
  };
  const novel = process.env.RPH_WORKSHOP_NOVEL !== '0' && runtimeIds.includes('cooperative-rp-runtime')
    ? createNovelProjectService({
      root: join(persistenceRoot, 'novel-projects', Buffer.from(scope.workspaceId).toString('hex')),
      assertAccess: target => proof('workshop', target), approve: approval,
      extract: ({ projectId, requestId, direct, messages }) => runAgentRound(requestId, async () => {
        const target = { runtimeId: 'cooperative-rp-runtime', workId: projectId };
        const modelSelection = await main();
        await checkModel(modelSelection, target);
        proof('workshop', target);
        const result = await transport.run({ modelSelection, requestId, messages, tools: [], references: [], llmRetry: { maxRetries: 0 },
          ...(direct && { reasoningEffort: 'off' }),
          callContext: { scene: 'workshop', role: 'extractor', phase: 'extract', recoveryId: requestId } });
        return result.text;
      }),
    }) : null;
  const projectCard = async (result, cardUiIdentity, imported, gate, projectDisplay) => {
    const projected = imported ? { ...result, displayRules: result.displayRules ?? imported.displayRules,
      mappedCustomUiSurfaces: imported.surfaces, cardRevision: cardUiIdentity?.cardRevision ?? imported.cardRevision } : result;
    const identified = cardUiIdentity ? { ...projected, cardUiIdentity } : projected;
    if (cardUiIdentity && result.runtimeId === 'agent-tavern') {
      await projectDisplay?.(identified);
      if (!identified.stShellState) identified.cardCapabilities = gate.register(cardUiIdentity, originalScriptDomains(identified));
    }
    return identified;
  };
  const readConfig = async () => {
    try { return JSON.parse((await readBoundFile(persistenceRoot, 'engine-config.json')).toString('utf8')); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  };
  const readStConfig = async () => {
    const config = await readConfig();
    // Bound books live outside the trial root. Supply only enabled bindings,
    // without mounting the source library or giving the trial a write handle.
    for (const entry of config?.worldbooks?.entries ?? []) {
      if (entry.enabled !== false && !entry.book)
        entry.book = await engineConfigService.readWorldbookContent({ id: entry.id });
    }
    return config;
  };
  const readPersona = async () => stPlayerProfile((await uiPrefs.read())?.userPersona, '玩家');
  workshopTrials = createWorkshopTrialService({ root: join(persistenceRoot, 'workshop-trials'), workspaceId: scope.workspaceId,
    runtime: { ...trialRuntime, openTrial: ecosystem.openTrial, readConfig, readStConfig, readPersona, projectCard,
      readPreferences: () => uiPrefs.read(), stageFrames: trialRuntime?.stOptions?.stageFrames,
      bindPlay: (play, project, signal) => assembly.bindTrialPlay(play, project, signal),
      playModel: { ...(trialRuntime?.playModel ?? { settings: modelSettingsService, resolveContextWindow, transport }),
        assertModelSelection: checkModel } },
    novel: novel && { readApproved: novel.readApproved, modelConfigRoot: dirname(persistenceRoot), engineConfigService, runAgentRound, main },
    assertAccess: target => proof('workshop', target),
    async readSource(target, options) {
      const source = await readWorkshopSource(target, options);
      if (!context.getStore()?.atReplay) return source;
      return { ...source, sourceRevision: replayRevision(source.sourceRevision) };
    },
    readReplayCheckpoint: readReplayCheckpoint && (async target => {
      proof('archive', target);
      await requireListedWork(target);
      return readReplayCheckpoint(target);
    }),
    readApprovedAtPack: workId => {
      proof('original-read-export', { runtimeId: 'agent-tavern', workId });
      return agentCardLibrary?.readWork(workId).pack;
    },
    identityFor: async (target, current) => current.generation
      ? { workspaceId: scope.workspaceId, ...target, cardRevision: `workshop-${current.revision}` }
      : target.runtimeId === 'sillytavern'
      ? stIdentity(target.workId, await stPublication?.versionFor(target.workId))
      : { workspaceId: scope.workspaceId, runtimeId: target.runtimeId, workId: target.workId, cardRevision: current.card.version },
    model: { assertModelSelection: checkModel, settings: modelSettingsService,
      transport: { run: input => runAgentRound(input.requestId ?? context.getStore()?.roundId ?? 'trial-model', () => transport.run(input)) } } });
  let assembly, migration;
  if (nativeCardEditing?.service.supportsRuntime('sillytavern', 'card') !== true) {
    const suppliedEditing = nativeCardEditing;
    const cardScope = target => ({ runtimeId: target.runtimeId, workId: target.workId });
    // Basic fields use the same complete-source read/save entry as the other workshop tabs.
    const stEditing = createNativeEditingService({ owner: {
      async readNative(target) {
        const original = await assembly.bridge.originalCardWorkshop.read(cardScope(target));
        return { native: original.card, revision: String(original.revision) };
      },
      async commitNative({ scope: target, expectedRevision, native }) {
        const scope = cardScope(target);
        const original = await assembly.bridge.originalCardWorkshop.read(scope);
        return assembly.bridge.originalCardWorkshop.save({ scope, expectedRevision: Number(expectedRevision),
          snapshot: { runtimeId: scope.runtimeId, revision: Number(expectedRevision), card: native,
            ...(original.preset === undefined ? {} : { preset: original.preset }) } });
      },
    } });
    nativeCardEditing = { instanceId: suppliedEditing?.instanceId ?? instanceId, service: {
      ...suppliedEditing?.service,
      supportsRuntime: (id, kind) => id === 'sillytavern' && kind === 'card'
        || suppliedEditing?.service.supportsRuntime(id, kind) === true,
      read: input => input.runtimeId === 'sillytavern' ? stEditing.read(input) : suppliedEditing.service.read(input),
      save: input => input.scope.runtimeId === 'sillytavern' ? stEditing.save(input) : suppliedEditing.service.save(input),
    } };
  }
  const projectRoot = draftRoot ?? join(persistenceRoot, 'drafts');
  workshop = createDshDraftWorkshop({ root: projectRoot, principal, workspaceId: scope.workspaceId,
    assertAccess: proof, approve: approval, readPermission, runAgentRound, getBridge: () => assembly.bridge, cardWorkshop,
    registerAgentSession: (sid, owner) => assembly?.registerAgentSession?.(sid, owner),
    unregisterAgentSession: sid => assembly?.unregisterAgentSession?.(sid) });
  const workshopSkills = createWorkshopSkills({ root:persistenceRoot, novel, personalMemoryRpc, workshop, workshopCard, cardUpgradeRpc, proof,
    confirmApply: input => assertUserConfirmation({ ...input, connection, request: context.getStore()?.request,
      kind: 'agent-proposal', confirmation: context.getStore()?.request?.headers['x-desktop02-approval'] }),
    async matchGoalCommit({ scope: target, goalCommit, beforeCard, card }) {
      proof('original-read-export', target);
      return workingCards.matchGoalCommit({ scope: target, goalCommit, beforeCard, card,
        prepareAtDraft: (before, proposed) => prepareAtDraft(before, importOriginalCardJson(proposed), {}) });
    },
    captureGoalBasis: captureDraftBasis,
    agentOwner: () => assembly.bridge.agentOwner });
  const adoptionReceipts = workshopCreationOperations({ persistenceRoot, workspaceId: scope.workspaceId,
    importer, agentCardLibrary, requireListedWork });
  const adoption = createWorkshopAdoption02({ importer, runtimeIds, workingCards, agentCardLibrary, adoptAgentCard, updateAgentCard, assertAccess: proof, listedWorkIds,
    creationReceipts: adoptionReceipts,
    adoptStDefinition: stAdoption?.adopt, readStDefinitionHead: stAdoption?.readHead,
    enableAtRules: process.env.RPH_WORKSHOP_AT_RULES !== '0' && runtimeIds.includes('sillytavern'), approve: approval,
    assertDraftReady: (target, review) => assembly.bridge.agentOwner.assertDraftReady(target, review),
    readEditState: input => assembly.bridge.agentOwner.readExistingEditState(input),
    readProject: input => workshop.invoke('authorWorkbenchGetState', input) });
  async function listCopyAdoptions(input) {
    fields(input, ['source']);
    const { source } = input;
    fields(source, ['kind', 'runtimeId', 'workId']);
    if (source.kind !== 'working-copy' || !['sillytavern', 'agent-tavern'].includes(source.runtimeId))
      throw hostError('WORKSHOP_ADOPTION_SOURCE', '请选择原工作副本');
    const scope = { runtimeId: source.runtimeId, workId: required(source.workId, 'workId') };
    const checkSource = async () => {
      proof('original-read-export', source);
      let published;
      // A native author draft need not be a published work. Read it through
      // its owner rather than trusting the format of a client-supplied id.
      const draft = workshop.getDraftPort(scope);
      if (draft?.isNewCard) {
        const seed = await draft.readSource();
        if (seed?.scope?.runtimeId !== scope.runtimeId || seed.scope.workId !== scope.workId) throw denied();
      } else {
        proof('library-read', scope);
        published = await listedWorkIds(scope.runtimeId);
        if (!published.has(scope.workId)) throw denied();
        proof('library-read', scope);
      }
      proof('original-read-export', source);
      return published;
    };
    await checkSource();
    const rows = await adoptionReceipts.listWorkingCopy(source);
    const visible = new Map();
    const draftOnly = workshop.getDraftPort(scope)?.isNewCard;
    for (const { runtimeId } of adoption.runtimeChoices) {
      if (!draftOnly && runtimeId === scope.runtimeId) continue;
      if (!rows.some(row => row.targetRuntimeId === runtimeId)) continue;
      try {
        proof('card-import', { runtimeId });
        visible.set(runtimeId, await listedWorkIds(runtimeId));
      } catch (error) {
        if (error.code !== 'HOST_02_ACCESS') throw error;
      }
    }
    const originalLibrary = await checkSource();
    if (originalLibrary && adoption.runtimeChoices.some(row => row.runtimeId === scope.runtimeId))
      visible.set(scope.runtimeId, originalLibrary);
    return rows.filter(row => {
      const { targetRuntimeId: runtimeId, workId } = row;
      const listed = visible.get(runtimeId);
      if (!listed || (workId !== undefined && !listed.has(workId))) return false;
      if (row.mode === 'update' && !(runtimeId === 'sillytavern' ? stAdoption?.adopt : updateAgentCard)) return false;
      try {
        proof('card-import', { runtimeId });
        return proof('library-read', workId === undefined ? { runtimeId } : { runtimeId, workId });
      }
      catch (error) { if (error.code !== 'HOST_02_ACCESS') throw error; return false; }
    });
  }
  function invokeAdoption(method, input) {
    if (method === 'listCardAdoptions' && Object.hasOwn(input ?? {}, 'source')) return listCopyAdoptions(input);
    if ((method !== 'adoptCard' && method !== 'readCardAdoption') || !Object.hasOwn(input ?? {}, 'updateOperationId'))
      return adoption[method](input);
    return adoptionReceipts.update(method, input, adoption.adoptCard, source => {
      const { runtimeId } = source;
      proof('card-import', { runtimeId });
      proof('original-read-export', source);
      if (!adoption.runtimeChoices.some(row => row.runtimeId === runtimeId) ||
          !(runtimeId === 'sillytavern' ? stAdoption?.adopt : updateAgentCard))
        throw hostError('WORKSHOP_ADOPTION_RUNTIME', '当前原作不支持就地更新，请另建作品');
    });
  }
  const uiPrefs = createAtomicJsonFile({ file: await checkedPath(join(persistenceRoot, 'ui-prefs.json')) });
  // Visits and profile images are local; neither belongs in portable preferences.
  const visits = createAtomicJsonFile({ file: await checkedPath(join(persistenceRoot, 'desktop-recent',
    Buffer.from(scope.workspaceId).toString('hex') + '.json')) });
  const sanitizeUiPrefs = value => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw hostError('RPH_02_INPUT', '界面偏好须为对象');
    const out = {};
    if (typeof value.theme === 'string' && /^[a-z0-9-]{1,40}$/.test(value.theme)) out.theme = value.theme;
    if (Object.hasOwn(value, 'themeModePref')) {
      if (!['system', 'light', 'dark'].includes(value.themeModePref)) throw hostError('RPH_02_INPUT', '请选择可用的主题模式。');
      out.themeModePref = value.themeModePref;
    }
    if (Object.hasOwn(value, 'ambientPresetId')) {
      if (!['', 'sunny-study', 'mist-harbor', 'hearth-library', 'aurora-train', 'emerald-conservatory'].includes(value.ambientPresetId))
        throw hostError('RPH_02_INPUT', '请选择内置背景或清空。');
      out.ambientPresetId = value.ambientPresetId;
    }
    if (Object.hasOwn(value, 'customBgEnabled')) {
      if (typeof value.customBgEnabled !== 'boolean') throw hostError('RPH_02_INPUT', '自选背景开关须为布尔值。');
      out.customBgEnabled = value.customBgEnabled;
    }
    for (const [key, min, max] of [['customBgOpacity', 0.08, 1], ['customBgBlur', 0, 24]]) {
      if (!Object.hasOwn(value, key)) continue;
      if (!Number.isFinite(value[key]) || value[key] < min || value[key] > max) throw hostError('RPH_02_INPUT', '背景透明度或模糊度超出范围。');
      out[key] = value[key];
    }
    if (typeof value.density === 'string' && /^[a-z0-9-]{1,24}$/.test(value.density)) out.density = value.density;
    if (typeof value.fontSize === 'number' && Number.isFinite(value.fontSize) && value.fontSize >= 10 && value.fontSize <= 28) out.fontSize = Math.round(value.fontSize);
    if (typeof value.sidebarCollapsed === 'boolean') out.sidebarCollapsed = value.sidebarCollapsed;
    if (Object.hasOwn(value, 'showActionChoices')) {
      if (typeof value.showActionChoices !== 'boolean') throw hostError('RPH_02_INPUT', '推荐行动开关须为布尔值');
      out.showActionChoices = value.showActionChoices;
    }
    if (value.userPersona && typeof value.userPersona === 'object' && !Array.isArray(value.userPersona)) {
      const p = {};
      for (const key of ['id', 'avatarId']) {
        const id = value.userPersona[key];
        if (typeof id === 'string' && /^[a-zA-Z0-9._-]{1,128}$/.test(id)) p[key] = id;
      }
      if (typeof value.userPersona.tag === 'string') p.tag = [...value.userPersona.tag].slice(0, 64).join('');
      for (const k of ['name', 'avatar', 'description', 'desc', 'bio']) if (typeof value.userPersona[k] === 'string') p[k] = value.userPersona[k].slice(0, 4000);
      out.userPersona = p;
    }
    return out;
  };
  const uiPrefsService = Object.freeze({
    ...createPlayerPersonas({ root: persistenceRoot, workspaceId: scope.workspaceId, uiPrefs }),
    async read() {
      const [prefs = {}, desktopRecent = []] = await Promise.all([uiPrefs.read(), visits.read()]);
      return { prefs: publicUiPrefs(prefs), desktopRecent };
    },
    async save(input) {
      const value = input?.prefs ?? input;
      const incoming = sanitizeUiPrefs(value);
      if (['personaDirectory', 'userPersonas', 'activePersonaId'].some(key => Object.hasOwn(value, key)))
        throw hostError('PERSONAS_INPUT', '请从人设目录保存完整列表和默认选择。');
      const initialize = Object.hasOwn(value, 'initializeActionChoices');
      if (initialize && (value.initializeActionChoices !== false || Object.keys(value).length !== 1))
        throw hostError('RPH_02_INPUT', '旧版推荐行动偏好只能单独迁移关闭值');
      if (value.desktopVisit !== undefined) {
        const { runtimeId, workId, sessionId } = value.desktopVisit ?? {};
        if (!runtimeIds.includes(runtimeId) || ![workId, sessionId].every(id => typeof id === 'string' && id.trim()))
          throw hostError('RPH_02_INPUT', '最近游玩须指定引擎、作品和存档');
        const visit = { runtimeId, workId, sessionId, playedAt: new Date().toISOString() };
        await visits.change((rows = []) => ({ value: [visit, ...rows.filter(row =>
          row.runtimeId !== runtimeId || row.workId !== workId)].slice(0, 32) }));
      }
      return uiPrefs.change(current => {
        checkLegacyPersona(current, incoming);
        const prefs = { ...current, ...incoming };
        if (initialize && !Object.hasOwn(prefs, 'showActionChoices')) prefs.showActionChoices = false;
        return { value: prefs, result: { prefs: publicUiPrefs(prefs) } };
      });
    },
  });
  const memory = openMemoryService({ path: join(persistenceRoot, 'archive.sqlite') });
  let stageTheater;
  const currentArchive = openPlayArchive && createCurrentArchiveIssuer02({ openArchive:openPlayArchive, assertAccess:proof,
    readPlayPreference: () => personalMemoryRpc?.readSettings().applyPlayerMemoryToPlay === true,
    onRetire(sessionId) { stageTheater?.retire(); playService?.retirePanelGeneration?.(sessionId); } });
  const playComposer = currentArchive && createPlayComposerStore({
    file: join(dirname(persistenceRoot), 'play-composer.sqlite'), targetFor: currentArchive.composerTarget,
  });
  if (currentArchive && playService?.historyEngines?.length) stageTheater = createStageTheater({
    instanceId, archive: currentArchive, play: playService, persistenceRoot, characters: originals.stCharactersRoot,
    workspaceId: scope.workspaceId, proof,
  });
  if (currentArchive) stCardBridge?.bindWorldbookScope?.(currentArchive.capture);
  try {
    if (migrationPorts) migration = await createExternalMigrationService02({
      ...migrationPorts, dataRoot: dirname(persistenceRoot), workspaceId: scope.workspaceId, instanceId,
      assertRequest, assertAccess: proof, stCharactersRoot: originals.stCharactersRoot,
      assertUserConfirmation: decision => assertUserConfirmation({ ...decision, connection, request: context.getStore()?.request }),
      sessionManagement: playService.sessionManagement, engineConfig: engineConfigService, workingCards, onDiagnostic,
    });
    assembly = createRph02Assembly({ workshopTrials, instanceId, runtimeIds, runtimeProfile, assertRequest, assertAgentApproval: approval, readRestoreStatus, workshopHome, stShellSession, stCardBridge,
      workshopSkills,
      feedbackPackage: createFeedbackPackage({ root: persistenceRoot, media: mediaPluginsService, translation: translationService, assertAccess: proof }),
      inspectRequests: requestInspector && ((method, input) => requestInspector.invoke(scope.workspaceId, method, input, proof)),
      libraryService, playService, modelSettingsService: modelSettingsService && Object.create(modelSettingsService, {
        probeCapability: { value: createCapabilityProbe(transport, checkModel) },
      }), engineConfigService: Object.create(engineConfigService, {
        saveStCompat:{ value:async input => {
          const result = await engineConfigService.saveStCompat(input);
          if (ecosystem.configure(result.stCompat))
            await Promise.all([playService?.refreshSandbox?.(), workshopTrials.refreshSandbox(result.stCompat)]);
          return result;
        } },
      }), uiPrefsService, modelDefaultApplication: modelDefaultApplication ?? fileMain,
      writingPresetsService, mediaPluginsService, sceneAudioService, translationService,
      contextInsightService, localPluginsRpc,
      webResearchRpc: currentArchive && playResearch ? { ...webResearchRpc, ...playResearch.rpc(id => currentArchive.scope(id)) } : webResearchRpc,
      visionBridgeRpc, visionBridgeSettings, visionBridgeService, hasTrialBrowserDriver,
      lwTrainerRpc, personalMemoryRpc, storyBookRpc, cardUpgradeRpc,
      nativeCardEditing, customUi, usageContext: usage, readUsageContext: () => currentUsage, onModelUsageContext, requestContext: context, onDiagnostic,
      ecosystemBootstrap: { ...ecosystem.bootstrap, ...migration?.bootstrap, runtimeVersions, workshopCardBlocks: { endpoint: WORKSHOP_CARD_BLOCKS_ENDPOINT } },
      capabilityGate: ecosystem.gate, runPlayerInput, runAgentRound,
      stageTheater, archiveScopeFor: currentArchive && (bindingId => currentArchive.scope(bindingId)),
      lwnHistoryScopeFor: currentArchive?.historyScope, playComposer,
      memoryRpc: currentArchive?.memory,
      archiveServiceFor: currentArchive && (bindingId => currentArchive.service(bindingId)),
      beginPlayProjection: currentArchive?.beginProjection,
      displaySignal: currentArchive?.displaySignal,
      retirePlayArchive: input => currentArchive?.retire(input, context.getStore()?.archiveRequest),
      projectPlaySnapshot: async (result, input) => {
        if (!result || !['runtimeId', 'workId', 'sessionId'].every(key => typeof result[key] === 'string')
          || result.runtimeId !== input.runtimeId || result.workId !== input.workId
          || input.sessionId !== undefined && result.sessionId !== input.sessionId) return result;
        if (currentArchive && playService?.readLwnHistory && result.protocol === 'lwn/v1' && result.runtimeId === 'cooperative-rp-runtime')
          return currentArchive.projectLwn(result, context.getStore()?.archiveRequest);
        const imported = await importer.readCustomUiBinding(result);
        let cardUiIdentity = result.stShellState?.cardIdentity ?? result.cardUiIdentity;
        if (result.runtimeId === 'sillytavern' && result.memoryScope && (!cardUiIdentity || imported?.cardRevision && !cardUiIdentity.cardRevision?.startsWith('definition-')))
          cardUiIdentity = await readStCardUiIdentity02({ workspaceId: result.memoryScope.workspaceId, workId: result.workId,
            persistenceRoot, charactersRoot: originals.stCharactersRoot, cardRevision: imported?.cardRevision });
        if (!cardUiIdentity && result.runtimeId === 'agent-tavern' && result.memoryScope && agentCardLibrary) {
          const { pack } = agentCardLibrary.readWork(result.workId);
          cardUiIdentity = { workspaceId: result.memoryScope.workspaceId, runtimeId: result.runtimeId,
            workId: result.workId, cardRevision: pack.version };
        }
        const identified = await projectCard(result, cardUiIdentity, imported, ecosystem.gate, playService.projectCardDisplay);
        const snapshot = currentArchive ? await currentArchive.project(identified, context.getStore()?.archiveRequest) : identified;
        stageTheater?.observe(snapshot);
        return snapshot;
      },
      bridgeConfig: {
        originalCardWorkshop: { assertAccess: target => proof('original-read-export', target),
          readOriginal: target => workingCards.read(target),
          cardBrowser: createWorkshopCardBrowser({ workingCards }),
          cardInspection: createCardInspectionService({ workingCards, authorizeInteractivePreview }),
          saveWorkingCopy: input => { proof('original-read-export', input.scope); return workingCards.save(input); }, onDiagnostic },
        modelSlotConfiguration: { file: join(persistenceRoot, 'model-slots.json'), assertAccess: () => proof('models'),
          readMain: main, readMainCapabilities, assertModelSelection: checkModel, onDiagnostic },
        modelUsage: { file: join(persistenceRoot, 'model-usage.json'), assertAccess: target => {
          if (!allowedUsageScopes.has(target)) throw denied(); return proof('usage', target);
        }, onDiagnostic },
        conversationAgents: { assertAccess: target => proof('agents', target), readMain: main,
          contextInsightService, webResearchService, visionBridgeService, personalMemoryService, trialBrowserDriverFactory, allowedOrigin, resolveContextWindow, resolveModelProtocol,
          assertModelSelection: checkModel, transport, readPermission, agentSkills: { help: ecosystem.help, audit: workshopSkills.audit },
          runTrial: createWorkshopTrialRunner({ service: workshopTrials }),
          candidatePlay: createCandidatePlayback({ service:workshopTrials, readMain:main,
            readPreferences:() => uiPrefs.read(), readConfig, writingPresets:trialRuntime?.atOptions?.writingPresets,
            readSlots:() => assembly.bridge.modelSlotConfiguration.read(), settings:modelSettingsService,
            readRound:() => context.getStore()?.modelUsageContext?.roundId,
            policy:trialRuntime?.candidateApproval,
            async checkWork(source, original) {
              proof('workshop',source); proof('original-read-export',source);
              await requireListedWork(source);
              const work = agentCardLibrary.readWork(source.workId);
              if (original) {
                // The same work ID can be imported again at revision zero.
                // A legitimate later edition retains its original in history.
                const matches = pack => pack.version === original.version && revisionOf(pack) === original.content;
                if (!matches(work.pack) && !work.history.some(matches)) throw denied();
                return;
              }
              return { revision:work.revision, version:work.pack.version, content:revisionOf(work.pack) };
            } }),
          harnessRoot: join(persistenceRoot, 'agent-harness'),
          reviewCopies: createGuidedReviewCopies({ root:projectRoot, workspaceId:scope.workspaceId }),
          editChats: createWorkshopEditChats({ workspaceId: scope.workspaceId,
            storageFor: async ({ runtimeId, workId }) => createAtomicJsonFile({
              file: await checkedPath(join(projectRoot, 'edit-chats', runtimeId, leaf(workId), 'history.json')),
            }) }),
          editReviewCopies: createEditReviewCopies({ root:projectRoot, workspaceId:scope.workspaceId,
            candidateRecovery:trialRuntime?.candidateRecovery,
            publishedVersion: id => stPublication?.versionFor(id) }),
          assertUserConfirmation: input => assertUserConfirmation({ ...input, connection, request: context.getStore()?.request,
            kind: 'agent-proposal', confirmation: context.getStore()?.request?.headers['x-desktop02-approval'] }),
          getDraftPort: target => workshop.getDraftPort(target) ?? cardWorkshop.getDraftPort(target) ?? importer.getDraftPort(target) ?? getDraftPort?.(target),
          readUsageContext: () => {
            const { scope, roundId } = readAgentUsage();
            return { scope, roundId: requireRound(roundId) };
          }, onDiagnostic },
        nextTurnModelOverride: { assertAccess: target => proof('play-model', target), readMain: main, assertModelSelection: checkModel, onDiagnostic },
        archive: { memoryService: memory, scope, assertAccess: target => {
          if (memoryV2ScopeKey(target) !== memoryV2ScopeKey(scope)) throw denied(); return proof('archive', target);
        }, readContext: () => readContext({ connection, scope }), readCurrentScene: () => readCurrentScene({ connection, scope }), onDiagnostic },
      } });
  } catch (error) { await migration?.retire(); memory.close(); await ecosystem.retire(); throw error; }
  const extension = async (request, response, endpoint) => {
    let saveSyncRequest = false, adoptionRequest = false, adoptionRuntimeId, trialRequest = false, cardRequest = false, novelRequest = false;
    let novelTrial = false;
    try {
      await assertRequest(request);
      if (closing) throw hostError('HOST_02_RETIRED', '0.2 宿主正在关闭');
      const origin = request.headers.origin;
      if (origin && new URL(origin).host !== request.headers.host) throw denied();
      if (request.method !== 'POST' || !/^application\/json(?:;|$)/i.test(request.headers['content-type'] ?? '')) throw hostError('RPH_02_INPUT', '工坊只接受 JSON POST');
      const chunks = []; let size = 0;
      const workshopLimit = novel ? 28 : 16;
      for await (const chunk of request) {
        size += chunk.length;
        if (endpoint !== ECOSYSTEM_ENDPOINTS_02.uiCapabilities &&
          size > ([CARD_IMPORT_ENDPOINT_02, ECOSYSTEM_ENDPOINTS_02.backupRestore, ECOSYSTEM_ENDPOINTS_02.backupExport].includes(endpoint) ? 96 : endpoint === RPH_02_WORKSHOP_ENDPOINT ? workshopLimit : 1) * 1024 * 1024)
          throw hostError('RPH_02_INPUT', '工坊请求过大');
        chunks.push(chunk);
      }
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')); fields(body, ['instanceId', 'method', 'input']);
      if (body.instanceId !== instanceId) throw denied();
      if (endpoint === RPH_02_WORKSHOP_ENDPOINT && size > 16 * 1024 * 1024 && body.method !== 'novelImport')
        throw hostError('RPH_02_INPUT', '工坊请求过大');
      novelRequest = endpoint === RPH_02_WORKSHOP_ENDPOINT && typeof body.method === 'string' && body.method.startsWith('novel');
      if (novelRequest && !novel) throw hostError('NOVEL_DISABLED', '本机未启用小说选段');
      if (closing) throw hostError('HOST_02_RETIRED', '0.2 宿主正在关闭');
      saveSyncRequest = endpoint === RPH_02_WORKSHOP_ENDPOINT && typeof body.method === 'string' && Object.hasOwn(SAVE_CARD_SYNC_METHODS, body.method);
      trialRequest = endpoint === RPH_02_WORKSHOP_ENDPOINT && WORKSHOP_TRIAL_METHODS.includes(body.method);
      novelTrial = trialRequest && (body.input?.source?.runtimeId === 'cooperative-rp-runtime'
        || body.input?.request?.runtimeId === 'cooperative-rp-runtime');
      cardRequest = endpoint === RPH_02_WORKSHOP_ENDPOINT && ['workshopCardRead', 'workshopCardSave', 'workshopCardExport', 'workshopCardReadWorldbookPage', 'workshopCardPatch', 'workshopCardPatchAtFields', 'workshopCardState'].includes(body.method);
      if (endpoint === RPH_02_WORKSHOP_ENDPOINT && stAdoption && body.method === 'readStDefinitionHead') {
        fields(body.input, ['workId']);
        proof('original-read-export', { runtimeId: 'sillytavern', workId: body.input.workId });
        const value = await stAdoption.readHead(body.input);
        response.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
        response.end(JSON.stringify({ ok: true, value }));
        return;
      }
      adoptionRequest = endpoint === RPH_02_WORKSHOP_ENDPOINT && (['adoptCard', 'readCardAdoption', 'listCardAdoptions', 'previewAtRules'].includes(body.method)
        || stAdoption && body.method === 'reconcileStAdoption');
      adoptionRuntimeId = body.method === 'previewAtRules' ? 'agent-tavern' : body.input?.targetRuntimeId;
      const trialCapabilities = endpoint === ECOSYSTEM_ENDPOINTS_02.uiCapabilities && workshopTrials.isTrialCard(body.input?.card);
      if (!trialCapabilities && endpoint === ECOSYSTEM_ENDPOINTS_02.uiCapabilities && body.method === 'decide' &&
          body.input?.capability === 'external_access') {
        const card = body.input.card;
        const current = await inspectWork({ runtimeId: card?.runtimeId, workId: card?.workId });
        if (!sameVersion(current.card, card)) throw hostError('PLAY_ACTION_STALE', '作品已变化，请重新核对外部访问设置。');
      }
      const value = await (trialCapabilities && ['read', 'decide', 'revoke', 'request'].includes(body.method)
        ? workshopTrials.capabilities(body.method, body.input)
        : endpoint === ECOSYSTEM_ENDPOINTS_02.uiCapabilities && body.method === 'inspectWork'
        ? inspectWork(body.input)
        : endpoint === ECOSYSTEM_ENDPOINTS_02.uiCapabilities && body.method === 'loadPanelResource'
        ? (proof('ui-capabilities', body.input?.card), trialCapabilities
          ? workshopTrials.loadPanelResource(body.input) : panelResources.load(body.input))
        : endpoint === ECOSYSTEM_ENDPOINTS_02.uiCapabilities && ['prepareOriginalUi', 'releaseOriginalUi', 'writeOriginalUiStorage'].includes(body.method)
        ? (proof('ui-capabilities', body.input.card), body.method === 'prepareOriginalUi' ? originalUiResources.prepare(body.input)
          : body.method === 'writeOriginalUiStorage' ? originalUiResources.writeStorage(body.input) : originalUiResources.release(body.input))
        : endpoint === CARD_IMPORT_ENDPOINT_02 && body.method === 'exportEmbeddedV3' ? exportEmbeddedV3(body.input)
        : endpoint === CARD_IMPORT_ENDPOINT_02 ? importer.invoke(body.method, body.input)
        : novelRequest ? novel.invoke(body.method, body.input)
        : endpoint === RPH_02_WORKSHOP_ENDPOINT ? trialRequest ? workshopTrials.invoke(body.method, body.input)
          : cardRequest ? body.method === 'workshopCardSave' && body.input?.operationId !== undefined
            ? workshopSkills.saveCard(body.input) : workshopCard(body.method, body.input) : adoptionRequest ? invokeAdoption(body.method, body.input) : saveSyncRequest
          ? syncCard(body.method, body.input) : body.method === 'bootstrap'
            ? { ...await workshop.invoke(body.method, body.input), adoptionRuntimeChoices: adoption.runtimeChoices,
              ...(adoption.atRulesEnabled && { atRulesEnabled: true }), ...(novel ? { novelEnabled: true } : {}) }
            : workshop.invoke(body.method, body.input) : ecosystem.invoke(endpoint, body.method, body.input));
      if (endpoint === RPH_02_WORKSHOP_ENDPOINT && !trialRequest && typeof value?.sessionId === 'string' && value.sessionId)
        assembly.registerAgentSession(value.sessionId, principal());
      if (!trialCapabilities && endpoint === ECOSYSTEM_ENDPOINTS_02.uiCapabilities && ['decide', 'revoke'].includes(body.method) &&
          body.input?.capability !== 'external_access')
        await playService?.retireCardCapabilityWork?.(body.input.card);
      response.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
      response.end(JSON.stringify({ ok: true, value }));
    } catch (error) {
      diagnose(onDiagnostic, error);
      if (!response.destroyed && !response.writableEnded) {
        response.writeHead(400, { 'content-type': 'application/json', 'cache-control': 'no-store' });
        const errCode = typeof error?.code === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(error.code) ? error.code : 'REAL_HOST_WORKSHOP_FAILED';
        response.end(JSON.stringify({ ok: false, error: { code: errCode,
          ...(endpoint === ECOSYSTEM_ENDPOINTS_02.uiCapabilities && error.resource && { resource: error.resource }),
          ...(trialRequest && !novelTrial && { ...(typeof error?.modelInvoked === 'boolean' && { modelInvoked: error.modelInvoked }),
            ...(['saved', 'not-committed', 'unknown'].includes(error.saveState) && { saveState: error.saveState }) }),
          message: novelTrial && !errCode.startsWith('NOVEL_') && !errCode.startsWith('WORKSHOP_TRIAL_')
            ? '试问未完成，请核对当前修订和连接状态。已审稿仍保留。'
            : adoptionRequest && !error?.syscall && !['HOST_02_ACCESS', 'HOST_02_BINDING'].includes(error?.code)
            ? error.message : saveSyncRequest && (error?.syscall || !error?.code || ['HOST_02_ACCESS', 'HOST_02_BINDING'].includes(errCode))
            ? '无法核对存档，请确认作品、存档和访问权限。'
            : endpoint === ECOSYSTEM_ENDPOINTS_02.backupExport && Object.hasOwn(backupMessages, errCode) ? backupFailureMessage(error)
            : endpoint === CARD_IMPORT_ENDPOINT_02 && Object.hasOwn(importMessages, errCode) ? importMessages[errCode]
            : endpoint === ECOSYSTEM_ENDPOINTS_02.uiCapabilities || saveSyncRequest || endpoint === CARD_IMPORT_ENDPOINT_02 &&
            ['CARD_WORLDBOOK_MISSING', 'CARD_WORLDBOOK_INVALID', 'CARD_WORLDBOOK_CONFLICT'].includes(error?.code) ? error.message
            : trialRequest || cardRequest || (novelRequest && errCode.startsWith('NOVEL_')) ? error.message : error?.code === 'AGENT_USAGE_ROUND_REQUIRED' ? '缺 roundId：请提供本轮有效的输入 ID' : '工坊操作未完成，原输入与草稿保留',
          ...(saveSyncRequest && error?.committed === true ? { committed: true, receipt: error.receipt } : {}),
          ...(errCode === 'PUBLICATION_BLOCKED' && { issues: error.issues }),
          ...(cardRequest && error?.committed === true && { committed: true }),
          ...(adoptionRequest ? { runtimeId: adoptionRuntimeId } : {}),
          ...(error?.unknown ? { unknown: true } : {}) } }));
      }
    }
  };
  const handler = (request, response) => {
    const path = new URL(request.url, 'http://localhost').pathname;
    const isMigration = path === EXTERNAL_MIGRATION_ENDPOINT_02;
    if (isMigration && !migration) return false;
    if (isMigration || ['list', 'read', 'write', 'revert', 'search'].some(operation => path === `${WORKSHOP_CARD_BLOCKS_ENDPOINT}/${operation}`)) {
      const task = context.run({ request, principal: null }, () => isMigration ? migration.handler(request, response) : cardBlocksHandler(request, response));
      if (task === false) return false;
      accepted.add(task); void Promise.resolve(task).finally(() => accepted.delete(task)); return task;
    }
    const extensions = [RPH_02_WORKSHOP_ENDPOINT, CARD_IMPORT_ENDPOINT_02, ...Object.values(ECOSYSTEM_ENDPOINTS_02)];
    if (![RPH_02_ENDPOINT, RPH_02_ENDPOINT + '/events', ...extensions].includes(path)) return false;
    const task = context.run({ request, principal: null }, () => extensions.includes(path)
      ? extension(request, response, path) : assembly.handler(request, response));
    accepted.add(task); void Promise.resolve(task).finally(() => accepted.delete(task)); return task;
  };
  // Retire drains these Node operations just like accepted HTTP submissions.
  // Neither the service nor the confirmation callback is in page bootstrap.
  const candidateTrials = Object.freeze(Object.fromEntries(['preview','run','read','stop'].map(method => [method, async input => {
    if (closing) throw hostError('HOST_02_RETIRED','工坊正在关闭。');
    const request = structuredClone(input);
    const task = context.run({ principal:connection }, () => assembly.candidateTrial(method,request,connection));
    accepted.add(task);
    try { return await task; } finally { accepted.delete(task); }
  }])));
  return Object.freeze({ handler, assembly, ecosystem, candidateTrials, stageHttp: stageTheater?.http, originalUiResourceHandler: originalUiResources.handle,
    bootstrap: Object.freeze({ ...assembly.bootstrap, ...ecosystem.bootstrap, ...migration?.bootstrap, workshopEndpoint: RPH_02_WORKSHOP_ENDPOINT, cardImportEndpoint: CARD_IMPORT_ENDPOINT_02,
      ...(syncRuntimeIds.length ? { saveCardSync: { endpoint: RPH_02_WORKSHOP_ENDPOINT, runtimeIds: syncRuntimeIds, methods: Object.keys(SAVE_CARD_SYNC_METHODS) } } : {}) }),
    // Node-only issuer for committed-source ingestion. It is never serialized in bootstrap.
    runTrusted: fn => context.run({ principal: connection }, fn),
    ...(workshopTrials.compareAtReplay && { async compareAtReplay(input, options) {
      if (closing) throw hostError('WORKSHOP_REPLAY_BUSY', '工坊正在关闭');
      const request = { ...input, expectedSourceRevision: replayRevision(input?.expectedSourceRevision),
        expectedSaveRevision: replayRevision(input?.expectedSaveRevision) };
      return context.run({ principal: connection, atReplay: true }, () => workshopTrials.compareAtReplay(request, options));
    } }),
    maintenanceTarget: () => context.run({ principal: connection }, () => currentArchive?.maintenanceTarget()),
    status: () => ({ closing, retired, pending: accepted.size, assembly: assembly.status() }),
    retire() {
      currentArchive?.retire();
      stageTheater?.dispose();
      closing = true; if (retirement) return retirement;
      retirement = (async () => {
        await migration?.retire();
        panelResources.close();
        originalUiResources.close();
        const closingEcosystem = ecosystem.retire();
        await assembly.retire();
        await Promise.allSettled([...accepted]);
        await closingEcosystem;
        playComposer?.close();
        await workshopTrials.retire(); await workshop.retire(); memory.close(); retired = true;
      })();
      return retirement;
    },
  });
}

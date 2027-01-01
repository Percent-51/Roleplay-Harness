import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { OpenDesignPlayContent } from './OpenDesignPlayContent.tsx';
import './SceneAudioControl.tsx';
import { originalUiNetworkResources, panelWriteReceipt } from './original-card-ui.mjs';
import { authorizePanelSlash } from './panel-slash-authorization.mjs';
import { PlayComposerFeedback } from './PlayComposerFeedback.tsx';
import { MessageQuotePreview, type MessageQuote } from './MessageQuotePreview.tsx';
import { currentMessageQuote, quoteBindingKey, quoteFailureMessage } from './message-reading.mjs';
import { StCardShellPlay } from './StCardShellPlay.tsx';
import { OpenDesignPlayChrome } from './OpenDesignPlayChrome.tsx';
import { createOriginalWorkUiPageDispatcher } from './cooperative-work-ui-page.product-0.1-dispatch.mjs';
import { createYunyangSelectionController } from './yunyang-composed-selection.product-0.1.mjs';
import { validateYunyangComposedResource } from './yunyang-composed-grants.product-0.1.mjs';
import { OriginalYunyangSelection } from './OriginalYunyangSelection.product-0.1.tsx';
import { CooperativeWorkUiFrame } from './CooperativeWorkUiFrame.tsx';
import { createAuthorSurfaceLifetime } from './author-surface-lifetime.mjs';
import { NativeManagementStatus, nativeManagementStatusCss } from './NativeManagementStatus.tsx';
import * as authorAssemblyStatic from './author-assembly-page.mjs';
import { createAuthorProgramUiPageDispatcher, createAuthorProgramUiResourcePort } from './author-program-ui-page.mjs';
import { createCooperativeWorkUiHttpService } from './cooperative-work-ui-transport.mjs';
import { createRuntimeHttpService } from './transport.mjs';
import { createUnifiedPlayHttpService } from './play-transport.mjs';
import { createUnifiedPlayController } from './play-controller.mjs';
import { useUnifiedPlayView } from './useUnifiedPlayView';
import { useOpenDesignAppearance } from './useOpenDesignAppearance.ts';
import { useOpenDesignReadingNavigation } from './useOpenDesignReadingNavigation.ts';
import { useOpenDesignNativeManagement } from './useOpenDesignNativeManagement.ts';
import { runtimeLabel } from './runtime-registry.mjs';
import { installMobileViewport, observeMobileNavigationDrawer } from './mobile-navigation-drawer.mjs';
import { uncertainOpenForWork } from './uncertain-open-work.mjs';
import { createYunyangResourceSelection, isYunyangComposedTarget } from './yunyang-resource-boot.product-0.1-resource-boot.mjs';
import { createLocalRuntimeInstallActions } from './runtime-install-actions.mjs';
import { OpenDesignExtensionsView } from './OpenDesignExtensionsView.tsx';
import { OpenDesignMemory, useStandaloneMemory, copyPublicText } from './OpenDesignMemory.tsx';
import { memorySourceTarget } from './memory-source-navigation.mjs';
import { OpenDesignSettingsView } from './OpenDesignSettingsView.tsx';
import { WritingPresetSelection } from './WritingPresets.tsx';
import { OpenDesignWorkshopView } from './OpenDesignWorkshopView.tsx';
import { WorkshopHomeEntry } from './WorkshopHomeEntry.tsx';
import { WorkshopGuidedCard } from './WorkshopGuidedCard.tsx';
import { WorkshopEditCard } from './WorkshopEditCard.tsx';
import { WorkshopCardBrowser } from './WorkshopCardBrowser.tsx';
import { createWorkshopCardBrowserService } from './workshop-card-browser-service.mjs';
import { createWorkshopEditCardService } from './workshop-edit-card-service.mjs';
import { ConversationAgentWorkbench } from './ConversationAgentWorkbench.tsx';
import { AGENT_RUNTIME_IDS, AGENT_PERMISSION_MODES, createConversationAgentStore } from './conversation-agent.mjs';
import { createAgentModelSelectionReader } from './agent-model-selection.mjs';
import { OriginalCardWorkshopHost } from './OriginalCardWorkshopHost.tsx';
import { isLegacyTemplateRuntime } from '../../compatibility/legacy-template-namespace.mjs';
import { WorkshopStoryCapture } from './WorkshopStoryCapture.tsx';
import { parseStoryCaptureAdaptationResult, storyCaptureAdaptationContext, storyCaptureScopeKey } from './story-capture-view.mjs';
import { NativeAssetWorkbench } from './NativeAssetWorkbench.tsx';
import { useMemoryTransparencyBinding } from './useMemoryTransparencyBinding.ts';
import { MASCOT_ASSETS } from './mascot-assets.mjs';
import { CoverCatalog } from './WorkCover.tsx';
import { createWorksSpatialMotion } from './works-spatial-motion.mjs';
import { getGridLayoutMetrics, workKey } from './spatial-geometry.mjs';
import { originalThemes as THEMES } from './original-theme-presentation.mjs';
import { originalSettingsTitles } from './original-settings-presentation.ts';
import { QuickStartGuide } from './QuickStartGuide.tsx';
import { useFirstLaunchGuide } from './useFirstLaunchGuide.ts';
import { quickStartPlayHint } from './first-launch-guide.mjs';
import { CardScriptCapabilities, EcosystemTools } from './EcosystemTools.tsx';
import { readRestoredPlaySessions, partitionResumeSessions, restoredSessionFeedback } from './restored-play-sessions.mjs';
import { SocialAndHelpTools } from './SocialAndHelpTools.tsx';
import { isOriginalPluginCategory, originalExtensionsTitles } from './original-discovery-presentation.mjs';

type SettingsPage = keyof typeof originalSettingsTitles;
const isSettingsPage = (page: string): page is SettingsPage => Object.hasOwn(originalSettingsTitles, page);
type ExtensionsPage = keyof typeof originalExtensionsTitles;
type ExecutionFocus = { readingKey: string; url: string; actionId?: string };
const isExtensionsPage = (page: string): page is ExtensionsPage => Object.hasOwn(originalExtensionsTitles, page);
import { OpenDesignGalleryCategories, OpenDesignGalleryWorld, type GalleryCard } from './OpenDesignGalleryContent.tsx';
import { syncAmbientCover } from './ambient-cover.mjs';
import { OriginalImportPreflight } from './OriginalImportPreflight.tsx';
import { OriginalIslandSaveRow, islandToolIds, originalModelArrow } from './OriginalIslandPopovers.tsx';
import { OriginalMemoryRuntime, OriginalMemoryTab, originalMemoryTabs, type MemorySection } from './OriginalMemoryChrome.tsx';
import { OriginalQuickFindEmpty, OriginalQuickFindResult, originalToastClass, originalToastDurationMs } from './OriginalQuickFind.tsx';
import { OpenDesignWorkInspectView } from './OpenDesignWorkInspectView.tsx';
import { countOriginalPlayText, syncOriginalPlayPrimaryIcon } from './OriginalPlayPresentation.tsx';
import { ScrollToBottomButton } from './OriginalReadingPresentation.tsx';
import { OriginalWorkshopFields } from './OriginalWorkshopFields.tsx';
import { originalWorkshopPages } from './OriginalWorkshopPages.tsx';
import odSourceHtml from './od-source-document.mjs';
import odSourceStylesCss from './od-source-styles.css';
import workshopLoopCss from './workshop-loop.css';
import opendesignMemoryCss from './opendesign-memory.css';
import modelConnectionCss from './model-connection.catalog.css';
import { PlayArchiveExport } from './PlayArchiveExport.tsx';
import { PlayArchiveDelivery } from './PlayArchiveDelivery.tsx';
import archiveDeliveryCss from './archive-delivery.css';
import { projectWorkAvailability, projectLibraryWorkAvailability, libraryUnavailableWorkMessage } from './work-availability.mjs';
import { groupLibraryWorks, librarySystemKey } from './library-system-groups.mjs';
import { sessionProgress } from './library-progress.mjs';
import { playFailureGuidance, playFailureRetryPlan, retryPlayFailure, rewritePlayFailure } from './play-failure-recovery.mjs';
import { messageOperationReason } from './message-operation-guidance.mjs';
import { isMessageAction, messageActionId } from './saved-play-operation.mjs';
import pagesPolishCss from './pages-polish.css';
import sourceOverlayCss from './source-overlay.css';
import runtimeShellCss from './runtime-shell.css';
import { quickReplyIconCss } from './st-quick-reply-presentation.mjs';
import { isTraditionalCardRuntime } from './traditional/card-runtime.mjs';

const isIslandTool = (panel: string | null) => islandToolIds.some(tool => tool === panel);
const GENERATION: Record<string, string> = {
  idle: '等待你的下一步',
  running: '正在生成…',
  cancelling: '正在取消…',
  cancelled: '生成已取消',
  error: '生成失败',
};
const OPERATION: Record<string, string> = {
  playOpen: '正在打开指定会话…',
  playClose: '正在等待原生保存并关闭…',
  playSubmit: '正在提交输入…',
  playCancel: '正在请求取消…',
  playAction: '正在提交作品操作…',
};
const ERROR_OPERATION: Record<string, string> = {
  playStatus: '读取运行能力失败',
  playOpen: '打开会话失败',
  playRead: '读取状态失败',
  recoverSubmission: '查询发送结果失败',
  playSubmit: '提交输入失败',
  playCancel: '取消生成失败',
  playAction: '执行作品操作失败',
  playClose: '保存并关闭失败',
  openManager: '打开原生管理失败',
  recoverManager: '恢复原生管理失败',
  closeManager: '原生管理尚未保存关闭',
  generation: '生成失败',
  surface: '加载作品界面失败',
  listWorks: '读取作品目录失败',
  getStatus: '读取运行状态失败',
};
const BASIC_CARD_FIELD_IDS = ['name', 'description', 'personality', 'scenario', 'first_mes', 'alternateGreetings', 'mes_example', 'creator_notes'];
const WORKSHOP_PAGE_TO_RUNTIME: Record<string, string> = {
  coop: 'cooperative-rp-runtime',
  st: 'sillytavern',
  dsh: 'dsh-tavern',
  chat: 'social-chat-runtime',
};
const RUNTIME_TO_WORKSHOP_PAGE: Record<string, string> = {
  'cooperative-rp-runtime': 'coop',
  sillytavern: 'st',
  'dsh-tavern': 'dsh',
  'agent-tavern-runtime': 'dsh',
  'agent-tavern': 'dsh',
  'social-chat-runtime': 'chat',
};
const BG_STORAGE_KEY = 'rph:source-client:play-bg@1';

function matchesWorkSearch(work: { title: string; workId: string; runtimeId: string; description?: string }, query: string) {
  return !query || `${work.title} ${work.workId} ${runtimeLabel(work.runtimeId)} ${work.description ?? ''}`.toLowerCase().includes(query);
}

const subscribeIdle = () => () => {};
const absentPort = () => null;

function safeReadStorage(storage: any, key: string, fallback: string) {
  try {
    const v = storage?.getItem?.(key);
    return typeof v === 'string' && v ? v : fallback;
  } catch {
    return fallback;
  }
}
function safeWriteStorage(storage: any, key: string, value: string) {
  try { storage?.setItem?.(key, value); } catch { /* ignore storage quota errors */ }
}

function workInitial(title: string) {
  const trimmed = (title || '').trim();
  return trimmed ? trimmed[0] : '卡';
}

function sessionDisplayName(row: any, index: number) {
  if (typeof row?.title === 'string' && row.title.trim()) return row.title.trim();
  if (typeof row?.name === 'string' && row.name.trim()) return row.name.trim();
  return `会话 ${row?.sessionId ?? index + 1}`;
}

function sessionMetaText(row: any) {
  const parts: string[] = [];
  if (Number.isFinite(row?.messageCount)) parts.push(`${row.messageCount} 条`);
  if (typeof row?.updatedAt === 'string' && row.updatedAt) parts.push(row.updatedAt);
  else if (typeof row?.lastActivityAt === 'string' && row.lastActivityAt) parts.push(row.lastActivityAt);
  if (!parts.length && row?.sessionId) parts.push(row.sessionId);
  return parts.join(' · ');
}

function isCurrentCatalogWork(snapshot: any, work: { runtimeId: string; workId: string }) {
  const row = snapshot.catalog[work.runtimeId];
  return row?.status === 'ready' && !row.stale && row.works.some((entry: any) => entry.workId === work.workId);
}

function hasNativeManager(row: any) {
  const runtime = row?.runtime;
  return runtime?.managerOpenRequired === true || Boolean(runtime?.nativeHomeUrl);
}

function canOpenNativeManager(snapshot: any, runtimeId: string) {
  const row = snapshot.catalog[runtimeId];
  return row?.runtime?.state === 'ready' && row.status === 'ready' && !row.stale && hasNativeManager(row)
    && !snapshot.playOperation && !snapshot.operation && !snapshot.manager
    && !['running', 'cancelling'].includes(snapshot.play?.generation?.state);
}

function canCreateWorkSave(snapshot: any, work: { runtimeId: string; workId: string }) {
  if (uncertainOpenForWork(snapshot, work)) return false;
  const runtime = snapshot.catalog[work.runtimeId]?.runtime;
  if (work.runtimeId === 'cooperative-rp-runtime' && (snapshot.play
    || snapshot.selected?.runtimeId !== work.runtimeId || snapshot.selected?.workId !== work.workId
    || snapshot.sessionsStatus !== 'ready' || snapshot.sessions.length || snapshot.unavailableSessions?.length)) return false;
  return runtime?.state === 'ready' && runtime.canCreate !== false && isCurrentCatalogWork(snapshot, work);
}

function canCreateCapsuleSave(snapshot: any) {
  return snapshot.play?.readiness === 'ready' && canCreateWorkSave(snapshot, snapshot.play);
}

function isCooperativeRebirthAction(actionId: string) {
  return typeof actionId === 'string' && actionId.startsWith('cooperative.rebirth:');
}

function ErrorBanner({ error, retry, retryLabel = '读取当前状态', retryDisabled = false, runtimeId = error?.runtimeId, operation = error?.operation, extraAction,
  playerMessage, playerDescription, detailTarget, technicalDetails, onDismiss, dismissDisabled = false }: any) {
  if (!error) return null;
  const context = [runtimeId ? runtimeLabel(runtimeId) : '', ERROR_OPERATION[operation] ?? operation ?? ''].filter(Boolean).join(' · ');
  const guidance: Record<string, [string, string]> = {
    RPH_PLAY_USER_SETUP_REQUIRED: ['请先完成玩家设置。', '请先保存并关闭当前会话，再在工坊的原生编辑中完成玩家设置；保存退出后重新打开原档。'],
    ST_NATIVE_LOCATE_FAILED: ['尚未连接到所选存档。', '请先完成原生界面的确认，再读取当前状态；保存退出仍需原生回执。'],
    ST_PLAY_BUSY: ['SillyTavern 仍有会话未退出。', '请先在原生管理中确认此前会话状态；你仍可前往作品库选择其他底座。'],
    INVALID_RUNTIME_INPUT: ['这次操作未被运行系统接纳。', '请核对输入和当前状态后再操作；错误详情可交给维护者排查。'],
  };
  const recovery = playFailureGuidance(error);
  const [message, description] = guidance[error.code] ?? (recovery ? [recovery.message,recovery.description] : [ERROR_OPERATION[operation] ?? '这次操作未完成。', '请核对当前状态，或展开技术详情查看原因。']);
  return (
    <div className="rph-banner is-error" role="alert">
      <div className="rph-banner-body">
          <strong>{playerMessage ?? message}</strong>
          <span>{playerDescription ?? description}</span>
          <details><summary>技术详情</summary>
            {context && <p>{context}</p>}<p>{error.message}</p>
            {error.code && <code>{error.code}</code>}
            {detailTarget && <p>{detailTarget}</p>}
            {technicalDetails}
          </details>
      </div>
      <div className="rph-banner-actions">
        {retry && <button type="button" className="btn-secondary" disabled={retryDisabled} onClick={retry}>{retryLabel}</button>}
        {extraAction}
        {onDismiss && <button type="button" className="btn-secondary" data-action="dismiss-open-failure" disabled={dismissDisabled} onClick={onDismiss}>关闭提示</button>}
      </div>
    </div>
  );
}

export function OpenDesignSourceRoot({
  libraryService,
  playService,
  localRuntimeCatalogService,
  memoryControlService,
  memoryTransparency,
  memoryTransparencyDiscovery,
  modelSettingsPort,
  modelDefaultApplication,
  modelSlotConfiguration,
  modelUsage,
  writingPresets,
  mediaPlugins,
  sceneAudio,
  translation,
  dataRecovery,
  installationRollback,
  creatorWorkbenchPort,
  creatorWorkbenchService,
  guidedCardAuthoring,
  cardImportService,
  nativeCardEditing,
  conversationAgents,
  originalCardWorkshop,
  workshopHome,
  workContentsService,
  customUi,
  stShellSession,
  stShellBridge,
  stCardBridgeResume,
  visualUi,
  ecosystem,
  ecosystemService,
  quickStart = true,
  storyDraftCapture,
  nativeAssetWorkbench,
  cooperativeAuthorService,
  cooperativeWorkUiResource,
  cooperativeWorkUiCapability,
  authorProgramUiCapability,
  authorProgramUiService,
  cooperativeWorkUiPage: suppliedWorkUiPage,
  yunyangComposedResource,
  yunyangComposedCapability,
  yunyangComposedService,
  yunyangSelectionService,
  resolveYunyangComposedResource,
  resolveYunyangSessionResource,
  controller: supplied,
  storage: suppliedStorage,
  runtimeIds,
  playRuntimeIds,
  runtimeProfile,
  onDiagnostic,
  visible = true,
}: any) {
  const storage = useMemo(
    () => suppliedStorage ?? {
      getItem: (key: string) => globalThis.localStorage?.getItem(key) ?? null,
      setItem: (key: string, value: string) => globalThis.localStorage?.setItem(key, value),
    },
    [suppliedStorage],
  );
  const [helpOpen, setHelpOpen] = useState(false), [guideReopenToken, setGuideReopenToken] = useState(0);
  const [modelStartHint, setModelStartHint] = useState<string | null>(null);
  const [writingPresetGeneration, setWritingPresetGeneration] = useState(0);
  const [mediaFlag, setMediaFlag] = useState<{ service: any; enabled: boolean } | null>(null);
  const [mediaConfiguration, setMediaConfiguration] = useState<any>();
  const connectedMediaPlugins = useMemo(() => mediaPlugins ? { ...mediaPlugins,
    readSettings: async () => {
      const result = await mediaPlugins.readSettings();
      setMediaConfiguration({ ...result.providers?.find((row: any) => row.kind === 'image'), novelAiPresets: result.novelAiPresets });
      return result;
    },
    saveProvider: async (input: any) => {
      const result = await mediaPlugins.saveProvider(input);
      setMediaConfiguration({ ...result.providers?.find((row: any) => row.kind === 'image'), novelAiPresets: result.novelAiPresets });
      return result;
    },
    saveNovelAiPreset: async (input: any) => {
      const result = await mediaPlugins.saveNovelAiPreset(input);
      setMediaConfiguration((current: any) => ({ ...current, novelAiPresets: result.novelAiPresets }));
      return result;
    },
    setFlag: async (input: { mediaPlugins: 'on' | 'off' }) => {
      const result = await mediaPlugins.setFlag(input);
      setMediaFlag({ service: mediaPlugins, enabled: result.mediaPlugins === 'on' });
      return result;
    },
  } : undefined, [mediaPlugins]);
  useEffect(() => {
    if (!mediaPlugins) return;
    let active = true;
    mediaPlugins.readSettings().then((result: any) => {
      if (active) setMediaFlag({ service: mediaPlugins, enabled: result.mediaPlugins === 'on' });
      if (active) setMediaConfiguration({ ...result.providers?.find((row: any) => row.kind === 'image'), novelAiPresets: result.novelAiPresets });
    }, (error: any) => { if (active) onDiagnostic?.(error); });
    return () => { active = false; };
  }, [mediaPlugins, onDiagnostic]);
  const checkStartModelRef = useRef<() => boolean>(() => true);
  const checkStartModel = useCallback(() => checkStartModelRef.current(), []);
  const [guideCardImported, setGuideCardImported] = useState(false);
  const resolvedLibraryService = useMemo(() => libraryService ?? createRuntimeHttpService(), [libraryService]);
  const [agentDefaultPermission, setAgentDefaultPermission] = useState(() => {
    const value = safeReadStorage(storage, 'rph:agent-permission@1', 'ask_all');
    return AGENT_PERMISSION_MODES.includes(value) ? value : 'ask_all';
  });
  const agentDefaultRef = useRef(agentDefaultPermission); agentDefaultRef.current = agentDefaultPermission;
  const savedSlotRef = useRef(modelSlotConfiguration?.overrides), slotSourceRef = useRef(modelSlotConfiguration);
  if (slotSourceRef.current !== modelSlotConfiguration) { slotSourceRef.current = modelSlotConfiguration; savedSlotRef.current = modelSlotConfiguration?.overrides; }
  const connectedSlots = useMemo(() => modelSlotConfiguration ? { ...modelSlotConfiguration,
    ...(modelSlotConfiguration.saveOverrides ? { saveOverrides: async (overrides: any) => {
      const result = await modelSlotConfiguration.saveOverrides(overrides);
      if (result.ok && slotSourceRef.current === modelSlotConfiguration) savedSlotRef.current = result.overrides;
      return result;
    } } : {}) } : undefined, [modelSlotConfiguration]);
  const modelActionRef = useRef<any>(null);
  modelActionRef.current = createAgentModelSelectionReader({ readDefault: modelDefaultApplication?.readDefault?.bind(modelDefaultApplication),
    getConfiguration: () => ({ overrides: savedSlotRef.current, mainCapabilities: modelSlotConfiguration?.mainCapabilities }) });
  const agentRuntimeIds = useMemo(() => runtimeProfile === 'three-runtime-02'
    ? (runtimeIds ?? ['sillytavern','dsh-tavern','cooperative-rp-runtime']).filter(id => id !== 'social-chat-runtime') : AGENT_RUNTIME_IDS, [runtimeProfile, runtimeIds]);
  const agentStore = useMemo(() => createConversationAgentStore({ transport: conversationAgents, runtimeIds: agentRuntimeIds, readDefaultPermission: () => agentDefaultRef.current,
    getModelSelection: (input: any) => modelActionRef.current(input) }), [conversationAgents, agentRuntimeIds]);
  useEffect(() => () => { void agentStore.close().catch((error: any) => onDiagnostic?.(error)); }, [agentStore]);
  const changeAgentDefault = (value: string) => { if (!AGENT_PERMISSION_MODES.includes(value)) return; setAgentDefaultPermission(value); safeWriteStorage(storage, 'rph:agent-permission@1', value); };
  const activeWorkUiController = useRef<any>(null);
  const [workUiPage] = useState(() => suppliedWorkUiPage ?? createAuthorProgramUiPageDispatcher({ original: authorAssemblyStatic.createAuthorAssemblyPageDispatcher({ original:createOriginalWorkUiPageDispatcher({
    legacy: { window, getRequestSequence: newRequest => newRequest ? activeWorkUiController.current?.beginErrorRequest?.() : activeWorkUiController.current?.getSnapshot().errorRequestSequence,
      resource: cooperativeWorkUiResource ?? (globalThis as any).__RPH_COOPERATIVE_WORK_UI_RESOURCE__,
      capability: cooperativeWorkUiCapability ?? (globalThis as any).__RPH_COOPERATIVE_WORK_UI__ },
    composed: { window, resource: yunyangComposedResource, capability: yunyangComposedCapability, service: yunyangComposedService,
      getRequestSequence: newRequest => newRequest ? activeWorkUiController.current?.beginErrorRequest?.() : activeWorkUiController.current?.getSnapshot().errorRequestSequence,
      onCommitted: async ({ target }: any) => {
        const owner = activeWorkUiController.current, current = owner?.getSnapshot().play;
        if (current?.runtimeId === target.runtimeId && current.workId === target.workId && current.sessionId === target.sessionId
          && !await owner.read({ background: true })) throw new Error('作品动作已确认，原正文尚未刷新；请读取当前状态。');
      } },
  }),window,capability:cooperativeWorkUiCapability??(globalThis as any).__RPH_COOPERATIVE_WORK_UI__,service:createCooperativeWorkUiHttpService(),
  getRequestSequence: newRequest => newRequest ? activeWorkUiController.current?.beginErrorRequest?.() : activeWorkUiController.current?.getSnapshot().errorRequestSequence,
  controller:{getSnapshot:()=>activeWorkUiController.current?.getSnapshot(),read:(options:any)=>activeWorkUiController.current.read(options)},
  resolveResource:(input:any)=>authorAssemblyStatic.createAuthorAssemblyResourcePort().authorSessionResourceRead(input) }),
    window, capability: authorProgramUiCapability ?? cooperativeWorkUiCapability?.authorProgramUi ?? (globalThis as any).__RPH_COOPERATIVE_WORK_UI__?.authorProgramUi,
    resourceService: authorProgramUiService ?? createAuthorProgramUiResourcePort(),
    controller: { getSnapshot: () => activeWorkUiController.current?.getSnapshot(), read: (options: any) => activeWorkUiController.current.read(options) },
    getRequestSequence: (newRequest: boolean) => newRequest ? activeWorkUiController.current?.beginErrorRequest?.() : activeWorkUiController.current?.getSnapshot().errorRequestSequence }));
  const resolvedPlayService = useMemo(() => workUiPage.wrap(playService ?? createUnifiedPlayHttpService()), [playService, workUiPage]);
  const workUiState = useSyncExternalStore(workUiPage.subscribe, workUiPage.getSnapshot, workUiPage.getSnapshot);
  const WorkUiFrame = useMemo(() => function OriginalWorkUiFrame(props: any) {
    return <CooperativeWorkUiFrame {...props} workUiPage={workUiPage} />;
  }, [workUiPage]);

  const storyCapturePendingRef=useRef(false),storyCaptureOwnerRef=useRef<any>(null);
  const storyCaptureHandoffRef=useRef<any>(null);
  const [storyCapturePending,setStoryCapturePending]=useState(false),[storyCaptureOpen,setStoryCaptureOpen]=useState(()=>Boolean(storyDraftCapture?.getPending?.())),[storyCapturedProject,setStoryCapturedProject]=useState<any>(null);
  const storyRemotePending=useSyncExternalStore(storyDraftCapture?.subscribe??subscribeIdle,storyDraftCapture?.getPending??absentPort,absentPort);
  const heldStoryPending=useSyncExternalStore(storyCaptureOwnerRef.current?.subscribe??subscribeIdle,storyCaptureOwnerRef.current?.getPending??absentPort,absentPort);
  const localStoryPending=typeof storyCaptureOwnerRef.current?.getPending==='function'?Boolean(heldStoryPending):storyCapturePending;
  storyCapturePendingRef.current=Boolean(storyRemotePending||localStoryPending);
  useEffect(()=>{const old=storyCaptureOwnerRef.current;if(old&&typeof old.getPending==='function'&&old.getPending()===null){storyCaptureOwnerRef.current=null;setStoryCapturePending(false);}},[heldStoryPending,storyRemotePending]);
  const [controller] = useState(() => supplied ?? createUnifiedPlayController({
    libraryService: resolvedLibraryService,
    playService: resolvedPlayService,
    storage,
    runtimeIds,
    playRuntimeIds,
    runtimeProfile,
    onDiagnostic,
  }));
  const bridgeResumeApplied = useRef(false);
  useEffect(() => {
    void controller.refresh().then(async () => {
      if (!stCardBridgeResume || bridgeResumeApplied.current) return;
      bridgeResumeApplied.current = true;
      await controller.select({ runtimeId: stCardBridgeResume.runtimeId, workId: stCardBridgeResume.workId });
      if (await controller.open('resume', stCardBridgeResume.sessionId)) history.replaceState(null, '', location.pathname);
    }).catch((error: any) => onDiagnostic?.(error));
    if (!supplied) return () => controller.dispose();
  }, [controller, supplied]);

  activeWorkUiController.current = controller;
  const [yunyangSelectionOpen, setYunyangSelectionOpen] = useState(false);
  const [yunyangResourceSelection] = useState(() => createYunyangResourceSelection({ controller, page: workUiPage,
    initialResource: yunyangComposedResource, resolveConfirmation: resolveYunyangComposedResource, resolveSession: resolveYunyangSessionResource }));
  const yunyangResourceStatus = useSyncExternalStore(yunyangResourceSelection.subscribe, yunyangResourceSelection.getSnapshot, yunyangResourceSelection.getSnapshot);
  const prepareYunyangResource = useCallback((confirmed: any) => yunyangResourceSelection.prepare(confirmed), [yunyangResourceSelection]);
  const resumeWithYunyangResource = useCallback((owner: any, work: any, sessionId: string, options: any = {}) =>
    yunyangResourceSelection.resume(work, sessionId, { ...options, resumeController: owner }), [yunyangResourceSelection]);
  const [yunyangSelectionController] = useState(() => createYunyangSelectionController({ service: yunyangSelectionService }));
  const yunyangSelection = useSyncExternalStore(yunyangSelectionController.subscribe, yunyangSelectionController.getSnapshot, yunyangSelectionController.getSnapshot);
  const enterConfirmedYunyang = async () => {
    const confirmed = yunyangSelectionController.getSnapshot().confirmed;
    if (!confirmed || !yunyangResourceSelection.readyFor(confirmed.target)) return;
    const target = confirmed.target;
    if (storyCapturePendingRef.current) return;
    if (!checkStartModel()) return;
    if (await resumeWithYunyangResource(controller, { runtimeId: target.runtimeId, workId: target.workId, title: '云养独立版' }, target.sessionId)) {
      setYunyangSelectionOpen(false); setNav('play');
    }
  };
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  const play = state.play;
  const [cardUiAuthorizationRevision, setCardUiAuthorizationRevision] = useState(0);
  const currentCardUiIdentity = useRef(play?.cardUiIdentity); currentCardUiIdentity.current = play?.cardUiIdentity;
  const playEcosystem = useMemo(() => {
    const binding = ecosystem?.cardUiCapabilities, card = play?.cardUiIdentity;
    if (!binding || !card) return ecosystem;
    const declaresNetwork = originalUiNetworkResources({ templates: [...(play.originalUi?.templates ?? []),
      ...(play.displayRules ?? []).map((row: any) => ({ html: row.replaceString ?? row.replacement ?? '' }))] }, window.document).length > 0 ||
      play.messages?.some((row: any) => row.messageId === 'opening' && /https?:\/\//i.test(row.text));
    const requestedCapabilities = [...new Set([...(binding.requestedCapabilities ?? []), ...(declaresNetwork ? ['network_fetch'] : []),
      ...(play.cardSourceFamily !== 'legacy-workshop' && play.originalUi ? ['auto_send_message'] : [])])];
    const service = typeof binding.service?.decide === 'function' ? { ...binding.service, decide: async (input: any) => {
      const result = await binding.service.decide(input);
      if (input.capability === 'network_fetch' && ['workspaceId', 'runtimeId', 'workId', 'cardRevision']
        .every(key => input.card[key] === currentCardUiIdentity.current?.[key])) setCardUiAuthorizationRevision(revision => revision + 1);
      return result;
    } } : binding.service;
    return { ...ecosystem, cardUiCapabilities: { ...binding, card, requestedCapabilities, service, revision: declaresNetwork ? cardUiAuthorizationRevision : 0 } };
  }, [ecosystem, cardUiAuthorizationRevision, play?.originalUi, play?.displayRules, play?.messages?.find((row: any) => row.messageId === 'opening')?.text,
    play?.cardUiIdentity?.workspaceId, play?.cardUiIdentity?.runtimeId, play?.cardUiIdentity?.workId, play?.cardUiIdentity?.cardRevision]);
  const visibleWorkUiState = typeof workUiPage.getSnapshotFor === 'function' ? workUiPage.getSnapshotFor(play) : workUiState;

  // Port subscriptions are request-free; the enabled guide separately reads public configuration.
  const modelSettings = useSyncExternalStore(
    modelSettingsPort?.subscribe ?? subscribeIdle,
    modelSettingsPort?.getSnapshot ?? absentPort,
    absentPort,
  );
  const guideFacts = useFirstLaunchGuide({ enabled: quickStart, settings: modelSettings, application: modelDefaultApplication });
  checkStartModelRef.current = () => {
    const hint = quickStart ? quickStartPlayHint(guideFacts.modelConfigured) : null;
    if (hint) { setModelStartHint(hint); return false; }
    return true;
  };
  useEffect(() => { if (guideFacts.modelConfigured === true || !quickStart) setModelStartHint(null); }, [guideFacts.modelConfigured, quickStart]);
  const portModelCatalog = useSyncExternalStore(
    modelSettingsPort?.subscribe ?? subscribeIdle,
    modelSettingsPort?.getCatalogSnapshot ?? absentPort,
    absentPort,
  );
  const portModelCatalogGeneration = useSyncExternalStore(
    modelSettingsPort?.subscribe ?? subscribeIdle,
    modelSettingsPort?.getCatalogGenerationSnapshot ?? absentPort,
    absentPort,
  );
  const portCreatorWorkbench = useSyncExternalStore(
    creatorWorkbenchPort?.subscribe ?? subscribeIdle,
    creatorWorkbenchPort?.getSnapshot ?? absentPort,
    absentPort,
  );
  const creatorWorkbench = creatorWorkbenchService ?? portCreatorWorkbench;
  const subscribeCurrentAuthor = useCallback((listener: () => void) => creatorWorkbench?.subscribeCurrentAuthor?.(listener) ?? (() => {}), [creatorWorkbench]);
  const currentAuthorSnapshot = useCallback(() => creatorWorkbench?.hasPendingCurrentAuthor?.() === true, [creatorWorkbench]);
  const nativeCurrentAuthorPending = useSyncExternalStore(subscribeCurrentAuthor, currentAuthorSnapshot, currentAuthorSnapshot);
  const [cardBrowserPending, setCardBrowserPending] = useState(false);
  const currentAuthorPending = nativeCurrentAuthorPending || Boolean(storyRemotePending||localStoryPending) || cardBrowserPending;
  const memory = useStandaloneMemory(controller, memoryControlService);
  const [installation, setInstallation] = useState<any>({ operation: null, catalog: null, error: null });
  const [installer] = useState(() => createLocalRuntimeInstallActions(localRuntimeCatalogService, setInstallation));

  // Frozen HTML host & adopted dynamic React slot refs
  const frozenHostRef = useRef<HTMLDivElement>(null);
  const stagingRef = useRef<HTMLDivElement>(null);
  const slotGeneralAgentRef = useRef<HTMLDivElement>(null);
  const [frozenMounted, setFrozenMounted] = useState(false);

  const slotRecentWorksRef = useRef<HTMLDivElement>(null);
  const slotStoryCapsuleRef = useRef<HTMLDivElement>(null);
  const slotStoryPopoverRef = useRef<HTMLDivElement>(null);
  const slotIslandToolPopoverRef = useRef<HTMLDivElement>(null);
  const slotModelQuickPopoverRef = useRef<HTMLDivElement>(null);
  const slotPlayTopbarExtraRef = useRef<HTMLDivElement>(null);
  const slotPlayBreadcrumbRef = useRef<HTMLDivElement>(null);
  const slotPlayContentHeadingRef = useRef<HTMLDivElement>(null);
  const slotFloorIndexRef = useRef<HTMLDivElement>(null);
  const slotStoryStreamInnerRef = useRef<HTMLDivElement>(null);
  const slotPlayStageOverlaysRef = useRef<HTMLDivElement>(null);
  const slotIslandExtrasRef = useRef<HTMLDivElement>(null);
  const slotPlayInspectRef = useRef<HTMLDivElement>(null);
  const slotWorksCategoryPillsRef = useRef<HTMLDivElement>(null);
  const slotWorksErrorStripRef = useRef<HTMLDivElement>(null);
  const slotWorksWorldRef = useRef<HTMLDivElement>(null);
  const slotWorksInspectRef = useRef<HTMLDivElement>(null);
  const slotImportPreflightRef = useRef<HTMLDivElement>(null);
  const importDialogRef = useRef<HTMLDialogElement | null>(null);
  const importTriggerRef = useRef<HTMLElement | null>(null);
  const selectionToolbarFocus = useRef(false);
  const slotWorkshopSubtabsRef = useRef<HTMLDivElement>(null);
  const slotWorkshopRailRef = useRef<HTMLDivElement>(null);
  const slotWorkshopContentRef = useRef<HTMLDivElement>(null);
  const slotMemoryContentRef = useRef<HTMLDivElement>(null);
  const slotMemoryTabsRef = useRef<HTMLDivElement>(null);
  const slotMemorySystemsRef = useRef<HTMLDivElement>(null);
  const slotExtensionsContentRef = useRef<HTMLDivElement>(null);
  const slotExtensionsSubtabsRef = useRef<HTMLDivElement>(null);
  const slotSettingsSubtabsRef = useRef<HTMLDivElement>(null);
  const slotSettingsContentRef = useRef<HTMLDivElement>(null);
  const slotQuickFindResultsRef = useRef<HTMLDivElement>(null);
  const slotToastRegionRef = useRef<HTMLDivElement>(null);
  const slotNativeManagementRef = useRef<HTMLDivElement>(null);

  // Heading refs for reused feature components
  const extensionsHeadingRef = useRef<HTMLHeadingElement>(null);

  // UI Shell State (OpenDesign visual state only — never duplicates controller session truth)
  const [nav, setNav] = useState<'play' | 'memory' | 'works' | 'workshop' | 'extensions' | 'settings' | 'agent'>('play');
  const [workshopTask, setWorkshopTask] = useState<'home' | 'create' | 'select' | 'import' | 'edit' | null>(null);
  const [workshopResumeDraftId, setWorkshopResumeDraftId] = useState<string | undefined>();
  const [workshopHomeRequest, setWorkshopHomeRequest] = useState(0);
  const enterLegacyWorkshop = useCallback(() => { setWorkshopTask(null); setNav('workshop'); }, []);
  const resourceErrorView = useRef({ nav, selected: state.selected ? workKey(state.selected) : null,
    play: play ? JSON.stringify([play.runtimeId, play.workId, play.sessionId]) : null });
  const expiredResourceError = useRef<any>(null);
  useEffect(() => {
    const next = { nav, selected: state.selected ? workKey(state.selected) : null,
      play: play ? JSON.stringify([play.runtimeId, play.workId, play.sessionId]) : null };
    const previous = resourceErrorView.current; resourceErrorView.current = next;
    const target = yunyangResourceStatus.target;
    const error = yunyangResourceStatus.error;
    if (expiredResourceError.current !== error) expiredResourceError.current = null;
    if (!target || error?.code !== 'WORK_UI_RESOURCE_UNAVAILABLE') return;
    const targetPlay = JSON.stringify([target.runtimeId, target.workId, target.sessionId]);
    if (next.selected !== previous.selected && next.selected !== workKey(target)
      || next.play !== previous.play && next.play !== null && next.play !== targetPlay
      || nav === 'play' && next.play === null && (previous.nav !== 'play' || previous.play !== null))
      expiredResourceError.current = error;
    if (expiredResourceError.current === error && yunyangResourceSelection.dismissError(error)) expiredResourceError.current = null;
  }, [nav, state, yunyangResourceStatus, yunyangResourceSelection]);
  const [memorySection, setMemorySection] = useState<MemorySection>('all');
  const [memoryBrowse, setMemoryBrowse] = useState<{ sessionKey: string | null; runtimeId: string } | null>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  // Phone bottom navigation: only the play page starts collapsed (immersive reading).
  // Other pages keep it expanded. The 4px handle above the bar toggles it back.
  const [mobileNavExpanded, setMobileNavExpanded] = useState(false);
  const [openDrawers, setOpenDrawers] = useState(() => ({
    play: window.matchMedia('(min-width: 1025px)').matches, workshop: false, extensions: false, settings: false,
  }));
  const openNavigationDrawer = (target: keyof typeof openDrawers) => {
    const desktop = window.matchMedia('(min-width: 1025px)').matches;
    setOpenDrawers(previous => ({
      ...(desktop ? previous : { play: false, workshop: false, extensions: false, settings: false }), [target]: true,
    }));
  };
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const [openPopover, setOpenPopover] = useState<string | null>(null);
  const [playInspectOpen, setPlayInspectOpen] = useState(false);
  const [playCoverBgEnabled, setPlayCoverBgEnabled] = useState(() => safeReadStorage(storage, BG_STORAGE_KEY, '1') !== '0');
  const [cardUiOn, setCardUiOn] = useState(() => safeReadStorage(storage, 'rph:card-ui@1', '1') !== '0');
  const setCardUi = (next: boolean) => { setCardUiOn(next); safeWriteStorage(storage, 'rph:card-ui@1', next ? '1' : '0'); };
  const [settingsPage, setSettingsPage] = useState<SettingsPage>('models');
  const [extPage, setExtPage] = useState<ExtensionsPage>('systems');
  const [shareGroup, setShareGroup] = useState('recent');
  const [shareFormation, setShareFormation] = useState('grid');
  const [pluginCategory, setPluginCategory] = useState('all');
  const [modelTab, setModelTab] = useState<'endpoints' | 'slots' | 'catalog'>('endpoints');
  const hasModelCatalog = Boolean(modelSettings?.hasCatalog?.() && modelSettings?.readCatalog
    && (!modelSettingsPort?.getCatalogSnapshot || portModelCatalog));
  const activeModelTab = modelTab === 'catalog' && !hasModelCatalog ? 'endpoints' : modelTab;
  useLayoutEffect(() => {
    if (nav !== 'settings' || settingsPage !== 'models' || modelTab !== activeModelTab) setModelTab('endpoints');
  }, [nav, settingsPage, modelTab, activeModelTab]);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<any>(null);
  const showToast = useCallback((text: string) => {
    setToast(text);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), originalToastDurationMs);
  }, []);
  useEffect(() => () => { if (toastTimer.current) clearTimeout(toastTimer.current); }, []);

  const { themeId, appearancePanelRef, originalAppearanceMarkup, handleAction: appearanceAction } = useOpenDesignAppearance({
    storage, hostRef: frozenHostRef, frozenMounted, nav, settingsPage, showToast,
  });

  // Works Gallery UI state
  const [worksGroupBy, setWorksGroupBy] = useState<'recent' | 'system'>('system');
  const [worksHighlightCategory, setWorksHighlightCategory] = useState<string>('all');
  const [worksFormation, setWorksFormation] = useState<'grid' | 'cylinder'>('grid');
  const [worksSearch, setWorksSearch] = useState('');
  const [worksExpandedKey, setWorksExpandedKey] = useState<string | null>(null);
  const [worksPicked, setWorksPicked] = useState<Set<string> | null>(null);
  const [importRuntimePage, setImportRuntimePage] = useState('');
  const [worksFocusedKey, setWorksFocusedKey] = useState<string | null>(null);
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null);
  const [cylinderZoom, setCylinderZoom] = useState(1);
  const [cylinderOrbitPos, setCylinderOrbitPos] = useState(0);
  const worksMotionRef = useRef<any>(null);
  const refocusSearchedDeck = useRef(false);
  const [gridScrollY, setGridScrollY] = useState(0);
  const [viewportBox, setViewportBox] = useState({ width: 1110, height: 744 });
  const worksViewportRef = useRef<HTMLDivElement | null>(null);
  const worksScrollBodyRef = useRef<HTMLDivElement | null>(null);

  // Story capsule popover sessions (fetched read-only for active play work, never triggers playClose)
  const [capsuleSessions, setCapsuleSessions] = useState<any[]>([]);
  const [capsuleSessionsState, setCapsuleSessionsState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [capsuleUnavailableSessions, setCapsuleUnavailableSessions] = useState<any[]>([]);
  const capsuleSessionsRequestRef = useRef(0);
  const capsuleCreateRef = useRef(false);
  const [capsuleCreating, setCapsuleCreating] = useState(false);
  useLayoutEffect(() => {
    capsuleSessionsRequestRef.current += 1;
    setCapsuleSessions([]);
    setCapsuleSessionsState('idle');
    setOpenPopover(current => current === 'tool-branch' ? null : current);
    return () => { capsuleSessionsRequestRef.current += 1; };
  }, [play?.runtimeId, play?.workId]);

  // Out-of-game Workshop Loop state
  const [workshopRuntime, setWorkshopRuntime] = useState<string>(() => state.runtimeIds.find((id: string) => agentRuntimeIds.includes(id)) ?? agentRuntimeIds[0]);
  const [workshopSurface, setWorkshopSurface] = useState('assistant');
  const [workshopNewAuthor, setWorkshopNewAuthor] = useState(false);
  const refreshWorkshopLibrary = useCallback(() => controller.refresh(), [controller]);
  const [workshopAdvancedOpen, setWorkshopAdvancedOpen] = useState(false);
  const [conversionSourceKey, setConversionSourceKey] = useState<string | null>(null);
  const [conversionTargetId, setConversionTargetId] = useState('');
  const [workshopSelection, setWorkshopSelection] = useState<{ runtimeId: string; workId: string; title: string } | null>(null);
  const [workshopRailCollapsed, setWorkshopRailCollapsed] = useState(false);
  const [workshopCoverKey, setWorkshopCoverKey] = useState<string | null>(null);
  const [workshopOrigin, setWorkshopOrigin] = useState<{ runtimeId: string; workId: string; sessionId: string; title: string } | null>(null);
  const [trialSandbox, setTrialSandbox] = useState<{
    origin: { runtimeId: string; workId: string; sessionId: string; title: string } | null;
    runtimeId: string;
    workId: string;
    sessionId: string;
    title: string;
    source: 'publication' | 'native-edit' | 'cooperative-publication';
  } | null>(null);
  const [workshopLoopBusy, setWorkshopLoopBusy] = useState(false);
  const workshopLoopBusyRef = useRef(false);
  const [workshopLoopNotice, setWorkshopLoopNotice] = useState('');

  // Exact-runId single-flight cancel guard
  const [cancelAwaitingRunId, setCancelAwaitingRunId] = useState<string | null>(null);
  const cancelAwaitingRef = useRef(false);
  const submitDraftPending = useRef(false);
  const [composerCancelNotice, setComposerCancelNotice] = useState<string | null>(null);
  const [composerQuote, setComposerQuote] = useState<{ quote: MessageQuote; source: string; bindingKey: string } | null>(null);
  const [composerQuoteError, setComposerQuoteError] = useState<string | null>(null);
  const visiblePrimaryActionRef = useRef<{ key: string; invoke: (gesture?: 'click' | 'enter') => void } | null>(null);

  // cooperative.rebirth: confirm gate
  const [pendingRebirth, setPendingRebirth] = useState<{
    actionId: string;
    label: string;
    readingKey: string;
    runtimeId: string;
    workId: string;
    sessionId: string;
  } | null>(null);
  const [rebirthSubmitting, setRebirthSubmitting] = useState(false);
  const [rebirthNotice, setRebirthNotice] = useState<string | null>(null);
  const rebirthSubmittingRef = useRef(false);

  // Quick find dialog
  const [quickFindOpen, setQuickFindOpen] = useState(false);
  const [quickFindQuery, setQuickFindQuery] = useState('');
  const quickFindDialogRef = useRef<HTMLDialogElement | null>(null);
  const quickFindInputRef = useRef<HTMLInputElement | null>(null);

  const { manager, busy: managerBusy, opening: managerOpening, failure: managerFailure, clearFailure: clearManagerFailure,
    open: openNativeManagement, recover: recoverNativeManagement, finish: finishNativeManagement } = useOpenDesignNativeManagement({
    controller, state, nav, hostRef: frozenHostRef, frozenMounted, workshopBusyRef: workshopLoopBusyRef, canOpen: canOpenNativeManager,
    onEntered: (runtimeId, from) => {
      if (from) {
        if (from === 'works' && importDialogRef.current?.open) importDialogRef.current.close();
        setOpenPopover(null);
        setQuickFindOpen(false);
        setWorkshopCoverKey(null);
        setWorkshopRuntime(runtimeId);
        if (from === 'works') setWorkshopSurface('assistant');
        openNavigationDrawer('workshop');
      } else {
        setWorkshopRuntime(runtimeId);
      }
      enterLegacyWorkshop();
    },
    onFinished: from => setNav(from),
  });

  // Play ambient cover error guard & floor tracking
  const showWorkshopHome = workshopTask !== null && !manager;
  const [failedPlayCover, setFailedPlayCover] = useState<{ url: string; read: object | undefined } | null>(null);
  const playCoverRead = useRef<object>();
  const [failedWorksCover, setFailedWorksCover] = useState<{ url: string; read: object | undefined } | null>(null);
  const worksCoverRead = useRef<object>();
  const [frameError, setFrameError] = useState<any>(null);
  const [archiveReceipt, setArchiveReceipt] = useState<any>(null);
  const archiveReceiptRef = useRef<any>(null);
  const generationErrorKey = play?.generation?.error ? JSON.stringify([play.runtimeId, play.workId, play.sessionId,
    play.generation.runId, play.generation.error.code, play.generation.error.message]) : null;
  const errorView = useRef({ nav, selected: state.selected ? workKey(state.selected) : null });
  const [retiredErrors, setRetiredErrors] = useState<any>({ sequence: 0, play: null, frame: null, connection: null, generation: null });
  useLayoutEffect(() => {
    const next = { nav, selected: state.selected ? workKey(state.selected) : null };
    const previous = errorView.current; errorView.current = next;
    // 退休已开始请求的呈现水位，旧请求的迟到失败也不复活；业务错误与恢复资格不清。
    if (nav !== 'play' || next.nav !== previous.nav || next.selected !== previous.selected)
      setRetiredErrors({ sequence: state.errorRequestSequence ?? 0, play: state.playError, frame: frameError,
        connection: visibleWorkUiState.error, generation: generationErrorKey });
  }, [nav, state.selected, state.playError, state.errorRequestSequence, frameError, visibleWorkUiState.error, generationErrorKey]);
  const revealedMessageActions = useRef<Element | null>(null);
  const inputComposing = useRef(false);

  // Unified Play reading / execution / anchor coordination hook (bound onto REAL frozen DOM elements)
  const playVisible = visible && nav === 'play' && frozenMounted;
  const {
    readingKey,
    messagesElement,
    inputElement,
    stageElement,
    executionElement,
    onMessagesScroll,
    presentation,
    takeover,
    executionTakeover,
    presentationVisible,
  } = useUnifiedPlayView({ controller, state, visible: playVisible });
  const visitedPlaySessions = useRef(new Map<string, string>());
  useEffect(() => {
    if (play) visitedPlaySessions.current.set(workKey(play), play.sessionId);
  }, [play?.runtimeId, play?.workId, play?.sessionId]);
  const readingEndInTopbar = Boolean(play?.surface || play?.layers?.some((layer: any) => layer.placement === 'hud')
    || play?.messages.some((message: any) => message.surface));
  const { activeFloorIdx, onPlayScroll: handlePlayScroll, jumpToFloor, bottomButtonProps } = useOpenDesignReadingNavigation({
    play, playVisible, readingKey, messagesElement, inputElement, presentationVisible, takeover, onMessagesScroll,
  });
  const goPlayLibrary = () => {
    if (messagesElement.current && playVisible) handlePlayScroll({ currentTarget: messagesElement.current });
    if (state.draft.trim()) showToast('有未发送的内容，切走会保留为草稿');
    setOpenPopover(null); setNav('works');
  };
  const [memorySourceJump, setMemorySourceJump] = useState<any>(null);
  useEffect(() => {
    if (!memorySourceJump) return;
    const target = memorySourceTarget(memorySourceJump.entry, memorySourceJump.scope, play);
    if (!target || play.revision !== memorySourceJump.revision) { setMemorySourceJump(null); return; }
    if (!playVisible) return;
    const frame = requestAnimationFrame(() => { jumpToFloor(target.messageId, target.index, true); setMemorySourceJump(null); });
    return () => cancelAnimationFrame(frame);
  }, [memorySourceJump, play, playVisible, jumpToFloor]);
  const clearMessageActions = useCallback(() => {
    revealedMessageActions.current?.classList.remove('is-touch-active');
    revealedMessageActions.current = null;
  }, []);
  useLayoutEffect(() => clearMessageActions, [clearMessageActions, readingKey, playVisible, presentationVisible, takeover]);
  const executionUrl = play?.execution?.url;
  const executionExitRef = useRef<HTMLButtonElement>(null);
  const executionTrigger = useRef<ExecutionFocus>();
  const [executionFocus, setExecutionFocus] = useState<ExecutionFocus & { source: HTMLButtonElement; target: 'exit' | 'trigger' }>();

  useLayoutEffect(() => {
    if (!presentationVisible) executionTrigger.current = undefined;
  }, [readingKey, executionUrl, presentationVisible]);

  // Transplant the ST focus handoff onto the frozen OpenDesign slots, without moving either document.
  useLayoutEffect(() => {
    if (!executionFocus || state.playOperation) return;
    setExecutionFocus(undefined);
    if (!playVisible || executionFocus.readingKey !== readingKey || executionFocus.url !== executionUrl) return;
    const doc = executionFocus.source.ownerDocument;
    if (doc.activeElement !== doc.body && doc.activeElement !== executionFocus.source) return;
    if (executionFocus.target === 'exit') {
      if (presentationVisible) executionExitRef.current?.focus({ preventScroll: true });
      return;
    }
    if (presentation || takeover) return;
    const trigger = [slotStoryStreamInnerRef.current, slotIslandExtrasRef.current]
      .flatMap(region => Array.from(region?.querySelectorAll<HTMLButtonElement>('button[data-play-action]') ?? []))
      .find(node => node.dataset.playAction === executionFocus.actionId && !node.disabled && !node.closest('[hidden], [inert]'));
    (trigger ?? inputElement.current)?.focus({ preventScroll: true });
  }, [executionFocus, state.playOperation, playVisible, readingKey, executionUrl, presentation, presentationVisible, takeover, inputElement]);


  useEffect(() => {
    setFrameError(null);
    inputComposing.current = false;
    setFailedPlayCover(null);
    setPendingRebirth(null);
    setRebirthNotice(null);
    setCancelAwaitingRunId(null);
    cancelAwaitingRef.current = false;
    setComposerCancelNotice(null);
  }, [readingKey]);

  useEffect(() => {
    if (!play || play.generation.state !== 'running' || play.generation.runId !== cancelAwaitingRunId) {
      if (cancelAwaitingRunId !== null) setCancelAwaitingRunId(null);
      cancelAwaitingRef.current = false;
    }
  }, [play?.generation?.state, play?.generation?.runId, cancelAwaitingRunId]);

  // Measure #works-3d-viewport whenever works view is visible or resized
  useLayoutEffect(() => {
    if (!frozenMounted || nav !== 'works') return;
    const el = worksViewportRef.current;
    if (!el) return;
    const measure = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (w > 0 && h > 0) setViewportBox(prev => (prev.width === w && prev.height === h ? prev : { width: w, height: h }));
    };
    measure();
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    ro?.observe(el);
    window.addEventListener('resize', measure);
    return () => { ro?.disconnect(); window.removeEventListener('resize', measure); };
  }, [frozenMounted, nav, sidebarCollapsed]);

  // Flatten real catalog works with exact cross-runtime disambiguation
  const allWorks = useMemo(() => {
    const rows: any[] = [];
    for (const rid of state.runtimeIds) {
      const entry = state.catalog[rid];
      if (!entry?.works?.length) continue;
      for (const work of entry.works) rows.push(work);
    }
    return rows;
  }, [state.runtimeIds, state.catalog]);

  const coverReads = useMemo(() => {
    const byUrl = new Map<string, object>();
    for (const work of allWorks) if (work.coverUrl) byUrl.set(work.coverUrl, work);
    return byUrl;
  }, [allWorks]);

  const duplicateTitles = useMemo(() => {
    const counts = new Map<string, number>();
    for (const w of allWorks) counts.set(w.title, (counts.get(w.title) ?? 0) + 1);
    return new Set([...counts.entries()].filter(([, c]) => c > 1).map(([t]) => t));
  }, [allWorks]);

  const workByKey = useMemo(() => {
    const map = new Map<string, any>();
    for (const w of allWorks) map.set(workKey(w), w);
    return map;
  }, [allWorks]);

  const activePlayKey = play ? workKey(play) : null;
  const inspectKey = nav === 'works' ? worksExpandedKey : nav === 'play' && playInspectOpen ? activePlayKey : null;
  const inspectView = useRef(0);
  const inspectCreate = useRef(false);
  const inspectLaunchToken = useRef(0);
  const [inspectLaunchFeedback, setInspectLaunchFeedback] = useState<any>(null);
  const retireInspectLaunch = useCallback(() => {
    inspectLaunchToken.current += 1;
    setInspectLaunchFeedback(null);
  }, []);
  useLayoutEffect(() => {
    inspectView.current += 1;
    retireInspectLaunch();
    return () => { inspectView.current += 1; inspectLaunchToken.current += 1; };
  }, [nav, inspectKey, retireInspectLaunch]);
  const lastPlayedKey = activePlayKey ?? (state.last ? workKey(state.last) : null);
  const sidebarWorks = useMemo(() => {
    const lastPlayed = lastPlayedKey && workByKey.get(lastPlayedKey);
    return (lastPlayed ? [lastPlayed, ...allWorks.filter(work => workKey(work) !== lastPlayedKey)] : allWorks).slice(0, 8);
  }, [allWorks, lastPlayedKey, workByKey]);
  const memorySessionKey = play ? JSON.stringify([play.runtimeId, play.workId, play.sessionId]) : null;
  const memoryRuntimeId = memoryBrowse?.sessionKey === memorySessionKey && state.runtimeIds.includes(memoryBrowse.runtimeId)
    ? memoryBrowse.runtimeId : play?.runtimeId ?? state.runtimeIds[0];
  const otherMemoryRuntime = play && memoryRuntimeId !== play.runtimeId ? memoryRuntimeId : undefined;
  const transparentMemory = useMemoryTransparencyBinding({ enabled: visible && nav === 'memory' && !otherMemoryRuntime,
    play, discovery: memoryTransparencyDiscovery, supplied: memoryTransparency });
  const archiveIdentity = play?.archiveBinding ? JSON.stringify(play.archiveBinding) : null;
  const currentArchive = useMemo(() => play?.archiveBinding && memoryControlService?.bindArchive
    ? memoryControlService.bindArchive(play.archiveBinding) : undefined, [memoryControlService, archiveIdentity]);
  useEffect(() => {
    if (memorySection !== 'all' && (otherMemoryRuntime || !currentArchive && !memory?.archive)) setMemorySection('all');
  }, [memorySection, otherMemoryRuntime, currentArchive, memory?.archive]);
  const refreshRestoredSessions = useCallback(async (receipt: any) => {
    await controller.refresh();
    return readRestoredPlaySessions(receipt, resolvedLibraryService);
  }, [controller, resolvedLibraryService]);
  const resumeRestoredSession = useCallback(async (target: any) => {
    if (!checkStartModel()) return false;
    if (storyCapturePendingRef.current || controller.getSnapshot().playOperation || controller.getSnapshot().operation)
      throw new Error('请先完成当前操作，再继续已恢复存档。');
    const targets = await refreshRestoredSessions({ sessions: [target] });
    const saved = targets[0];
    if (!saved || !await controller.select({ runtimeId: saved.runtimeId, workId: saved.workId, title: saved.title })
      || !await controller.open('resume', saved.sessionId)) {
      const state = controller.getSnapshot();
      throw state.playError ?? state.sessionsError ?? new Error('存档尚未打开，请核对原结果后明确重试。');
    }
    const current = controller.getSnapshot().play;
    if (!['workspaceId', 'runtimeId', 'workId', 'sessionId', 'branchId'].every(key => current?.memoryScope?.[key] === saved.scope[key]))
      throw new Error('打开的存档范围与恢复回执不一致，请核对原存档；不会换用其它会话。');
    setNav('play');
    return true;
  }, [controller, refreshRestoredSessions, checkStartModel]);
  const activePlayWork = useMemo(() => {
    if (!play) return null;
    return workByKey.get(workKey(play)) ?? {
      runtimeId: play.runtimeId,
      workId: play.workId,
      title: play.workId,
      description: '',
      coverUrl: null,
      canEdit: false,
    };
  }, [play, workByKey]);
  const playInspectVisible = playVisible && playInspectOpen && Boolean(activePlayWork);
  useEffect(() => {
    if (nav !== 'play' || !activePlayWork) setPlayInspectOpen(false);
  }, [nav, activePlayWork]);

  const importRuntimeId = WORKSHOP_PAGE_TO_RUNTIME[importRuntimePage];
  const importRuntime = importRuntimeId && state.catalog[importRuntimeId];
  const managedImport = hasNativeManager(importRuntime);
  const canImportHere = canOpenNativeManager(state, importRuntimeId) && !managerOpening;
  const selectMode = worksPicked !== null;
  const pickedCount = selectMode ? allWorks.filter(work => worksPicked.has(workKey(work))).length : 0;
  const importRuntimeStatus = !importRuntimeId ? '未选择' : !importRuntime ? '此客户端未挂载该底座'
    : importRuntime.status === 'loading' ? '正在读取'
    : importRuntime.status === 'error' || importRuntime.stale ? '状态未确认'
    : ({ ready: '已就绪', starting: '正在启动', stopped: '未启动', error: '运行故障' } as Record<string, string>)[importRuntime.runtime?.state] ?? '状态未确认';
  const readyRuntimeCount = useMemo(
    () => state.runtimeIds.filter((rid: string) => state.catalog[rid]?.runtime?.state === 'ready').length,
    [state.runtimeIds, state.catalog],
  );

  // Trial sandbox & origin reconciliation
  const isTrialPlay = Boolean(
    trialSandbox && play
    && trialSandbox.runtimeId === play.runtimeId
    && trialSandbox.workId === play.workId
    && trialSandbox.sessionId === play.sessionId,
  );

  useEffect(() => {
    if (workshopLoopBusy || workshopLoopBusyRef.current) return;
    if (trialSandbox && play && trialSandbox.origin
      && play.runtimeId === trialSandbox.origin.runtimeId
      && play.workId === trialSandbox.origin.workId
      && play.sessionId === trialSandbox.origin.sessionId) {
      setTrialSandbox(null);
      return;
    }
    if (trialSandbox && play && (
      play.runtimeId !== trialSandbox.runtimeId
      || play.workId !== trialSandbox.workId
      || play.sessionId !== trialSandbox.sessionId
    )) {
      setTrialSandbox(null);
    }
  }, [play?.runtimeId, play?.workId, play?.sessionId, trialSandbox, workshopLoopBusy]);

  // Filtered works for #view-works
  const filteredWorks = useMemo(() => {
    const kw = worksSearch.trim().toLowerCase();
    return allWorks.filter(w => {
      if (worksGroupBy === 'system' && worksHighlightCategory !== 'all' && librarySystemKey(w.runtimeId) !== worksHighlightCategory) {
        return false;
      }
      return matchesWorkSearch(w, kw);
    });
  }, [allWorks, worksSearch, worksGroupBy, worksHighlightCategory]);

  const catalogFiltered = worksGroupBy === 'system' && worksHighlightCategory !== 'all';
  const scopedCatalog = (catalogFiltered ? state.runtimeIds.filter((id: string) => librarySystemKey(id) === worksHighlightCategory) : state.runtimeIds).map((id: string) => state.catalog[id]);
  const emptyCatalogState = scopedCatalog.some((entry: any) => entry?.status === 'idle' || entry?.status === 'loading') ? 'reading'
    : scopedCatalog.some((entry: any) => entry?.status !== 'ready' || entry.stale) ? 'unavailable'
    : catalogFiltered || worksSearch.trim() ? 'filtered' : 'empty';
  const emptyCatalogCanImport = state.runtimeIds.some((id: string) => canOpenNativeManager(state, id));

  const librarySystemGroups = useMemo(() => groupLibraryWorks(allWorks), [allWorks]);
  const worksGroups = useMemo(() => {
    if (worksGroupBy === 'system') {
      const bySys = librarySystemGroups.map((group: any, index: number) => ({ ...group, index })).filter((g: any) => g.cards.length > 0);
      return bySys.length ? bySys : [{ key: 'all', label: '全部作品', index: 0, cards: allWorks }];
    }
    return [{ key: 'recent', label: '全部作品', index: 0, cards: filteredWorks }];
  }, [worksGroupBy, librarySystemGroups, allWorks, filteredWorks]);

  // OpenDesign reconciles the expanded card and focus against the visible deck.
  // The playing session is independent: prefer it only when its card is visible.
  const expandedWork = worksExpandedKey ? (filteredWorks.find(work => workKey(work) === worksExpandedKey) ?? null) : null;
  const focusedWork = (worksFocusedKey && filteredWorks.find(work => workKey(work) === worksFocusedKey))
    || (activePlayKey && filteredWorks.find(work => workKey(work) === activePlayKey))
    || filteredWorks[0] || null;
  const visibleWorksFocusKey = focusedWork ? workKey(focusedWork) : null;


  // Sync default selectedSessionId when controller.select(work) returns sessions
  useEffect(() => {
    if (!state.selected) { setSelectedSessionId(null); return; }
    if (state.sessionsStatus !== 'ready') return;
    if (play && play.runtimeId === state.selected.runtimeId && play.workId === state.selected.workId
      && state.sessions.some((s: any) => s.sessionId === play.sessionId)) {
      setSelectedSessionId(play.sessionId);
      return;
    }
    const visited = visitedPlaySessions.current.get(workKey(state.selected));
    if (visited && state.sessions.some((s: any) => s.sessionId === visited)) {
      setSelectedSessionId(visited);
      return;
    }
    if (state.last && state.last.runtimeId === state.selected.runtimeId && state.last.workId === state.selected.workId
      && state.sessions.some((s: any) => s.sessionId === state.last.sessionId)) {
      setSelectedSessionId(state.last.sessionId);
      return;
    }
    setSelectedSessionId(state.sessions[0]?.sessionId ?? null);
  }, [state.selected?.runtimeId, state.selected?.workId, state.sessionsStatus, state.sessions, play?.sessionId, state.last?.sessionId]);

  // Load real current-work sessions when opening #popover-story-switcher
  const loadCapsuleSessions = useCallback(async (targetPlay: any) => {
    const active = controller.getSnapshot().play;
    if (targetPlay && (!active || active.runtimeId !== targetPlay.runtimeId || active.workId !== targetPlay.workId)) return;
    const request = ++capsuleSessionsRequestRef.current;
    if (!targetPlay) { setCapsuleSessions([]); setCapsuleUnavailableSessions([]); setCapsuleSessionsState('idle'); return; }
    const isCurrentRequest = () => {
      const current = controller.getSnapshot().play;
      return request === capsuleSessionsRequestRef.current
        && current?.runtimeId === targetPlay.runtimeId && current?.workId === targetPlay.workId;
    };
    setCapsuleSessions([]);
    setCapsuleUnavailableSessions([]);
    setCapsuleSessionsState('loading');
    try {
      const rows = await resolvedLibraryService.listSessions({ runtimeId: targetPlay.runtimeId, workId: targetPlay.workId });
      if (!isCurrentRequest()) return;
      if (!Array.isArray(rows)) { setCapsuleSessionsState('error'); return; }
      const directory = partitionResumeSessions(rows, targetPlay);
      setCapsuleSessions(directory.sessions);
      setCapsuleUnavailableSessions(directory.unavailableSessions);
      setCapsuleSessionsState('ready');
    } catch {
      if (!isCurrentRequest()) return;
      setCapsuleSessions([]);
      setCapsuleSessionsState('error');
    }
  }, [controller, resolvedLibraryService]);

  const openCurrentSaves = () => {
    setOpenPopover('story');
    if (play) void loadCapsuleSessions(play);
  };
  const toggleStoryPopover = () => {
    if (openPopover === 'story') setOpenPopover(null);
    else openCurrentSaves();
  };
  const openModelSettings = () => {
    setSettingsPage('models');
    setModelTab('endpoints');
    setNav('settings');
    openNavigationDrawer('settings');
    setOpenPopover(null);
  };
  const openFailureModelSettings = (kind: string) => {
    openModelSettings();
    if (kind === 'filter' && hasModelCatalog) setModelTab('catalog');
  };

  // Root-owned author surface lifetime only; source capability is supplied separately.
  const authorSurfaceElement = useRef<HTMLIFrameElement>(null);
  const authorSurfaceContext = useRef<any>(null);
  authorSurfaceContext.current = { host: frozenHostRef.current, frozenMounted, visible, nav, takeover, presentationVisible, inspect: playInspectVisible };
  const authorSurfaceLifetime = useRef<any>(null);
  useLayoutEffect(() => {
    authorSurfaceLifetime.current?.update();
  });
  useEffect(() => {
    const host = frozenHostRef.current;
    const lifetime = createAuthorSurfaceLifetime({ controller,
      getFrame: () => authorSurfaceElement.current, getContext: () => authorSurfaceContext.current });
    authorSurfaceLifetime.current = lifetime;
    const observer = new MutationObserver(records => lifetime.mutations(records));
    const ancestorTree = host?.ownerDocument.documentElement;
    if (ancestorTree) observer.observe(ancestorTree, { subtree: true, attributes: true, attributeOldValue: true, attributeFilter: ['hidden', 'inert', 'aria-hidden', 'style', 'src'] });
    return () => { observer.disconnect(); lifetime.dispose(); if (authorSurfaceLifetime.current === lifetime) authorSurfaceLifetime.current = null; };
  }, [controller]);

  // Action & generation state
  const operating = Boolean(state.playOperation);
  const accepting = Boolean(play?.pendingAcceptance);
  const generating = Boolean(play && !accepting && ['running', 'cancelling'].includes(play.generation.state));
  const actionsBlocked = accepting || operating || currentAuthorPending || Boolean(state.operationRecovery) || state.stale || generating || play?.analysis?.state === 'running';
  const blocked = actionsBlocked || play?.readiness === 'mounting';
  const playMethodAvailable = (method: string) => !play || !state.playMethodCapabilities?.[play.runtimeId]
    || state.playMethodCapabilities[play.runtimeId].includes(method);
  const missingPlayOperations = play && state.playMethodCapabilities?.[play.runtimeId]
    ? [['playSubmit', '发送'], ['playAction', '消息编辑'], ['playFork', '分叉'], ['playExport', '完整存档导出']]
      .filter(([method]) => !playMethodAvailable(method)).map(([, label]) => label) : [];
  const [assetWorkbenchOpen,setAssetWorkbenchOpen]=useState(false),[assetWorkbenchFailure,setAssetWorkbenchFailure]=useState<any>(null),assetOpenPending=useRef(false);
  const assetWorkbenchReady=typeof nativeAssetWorkbench?.open==='function'&&typeof nativeAssetWorkbench?.close==='function';
  const openAssets=async()=>{if(!assetWorkbenchReady||assetWorkbenchOpen||assetOpenPending.current)return;assetOpenPending.current=true;setAssetWorkbenchFailure(null);try{const snapshot=controller.getSnapshot();if(storyCapturePendingRef.current||snapshot.operation||snapshot.playOperation||snapshot.manager||snapshot.stale||workshopLoopBusyRef.current||creatorWorkbench?.hasPendingCurrentAuthor?.())return;setAssetWorkbenchOpen(true);}catch(error){setAssetWorkbenchFailure(error);}finally{assetOpenPending.current=false;}};
  const openCardAssetsCompatibility=async()=>{
    if(!assetWorkbenchReady||assetWorkbenchOpen||assetOpenPending.current)return;
    const accepted=controller.getSnapshot().play;
    if(accepted?.runtimeId!=='dsh-tavern'||workshopSelectedWork?.runtimeId!==accepted.runtimeId||accepted.workId!==workshopSelectedWork.workId||!accepted.sessionId)return;
    assetOpenPending.current=true;setAssetWorkbenchFailure(null);
    try{
      const snapshot=controller.getSnapshot(),current=snapshot.play;
      if(storyCapturePendingRef.current||snapshot.operation||snapshot.playOperation||snapshot.manager||snapshot.stale||workshopLoopBusyRef.current||creatorWorkbench?.hasPendingCurrentAuthor?.()
        ||current?.runtimeId!==accepted.runtimeId||current.workId!==accepted.workId||current.sessionId!==accepted.sessionId)return;
      await nativeAssetWorkbench.open({cardContext:{workId:accepted.workId,sessionId:accepted.sessionId}});
      const after=controller.getSnapshot().play;
      if(after?.runtimeId===accepted.runtimeId&&after.workId===accepted.workId&&after.sessionId===accepted.sessionId)setNav('play');
    }catch(error){setAssetWorkbenchFailure(error);}finally{assetOpenPending.current=false;}
  };
  const activeComposerQuote = currentMessageQuote(composerQuote, play);
  useEffect(() => {
    if (composerQuote && !activeComposerQuote) { setComposerQuote(null); setComposerQuoteError(null); }
  }, [composerQuote, activeComposerQuote]);
  const canSubmit = Boolean(play && (!activeComposerQuote || play.quoteReply === true) && playMethodAvailable('playSubmit') && !blocked && !state.sendRecovery && !playInspectVisible && state.draft.trim());
  const handleSendDraft = (gesture?: 'click' | 'enter') => {
    const live = controller.getSnapshot();
    const quote = currentMessageQuote(composerQuote, live.play);
    if (quote && live.play?.quoteReply !== true) {
      setComposerQuoteError(quoteFailureMessage({ code: 'QUOTE_UNSUPPORTED' })); return;
    }
    if (submitDraftPending.current || !canSubmit || storyCapturePendingRef.current || !live.draft?.trim()
      || live.playOperation || live.stale || !play || !live.play
      || !['runtimeId', 'workId', 'sessionId'].every(key => live.play[key] === play[key])) return;
    submitDraftPending.current = true;
    setComposerQuoteError(null);
    void Promise.resolve(controller.submit(quote ? { ...(gesture === undefined ? {} : { gesture }), quote } : gesture === undefined ? undefined : { gesture }))
      .then(sent => { if (sent && quote) setComposerQuote(previous => previous === composerQuote ? null : previous); })
      .catch(error => {
        if (quote) setComposerQuoteError(quoteFailureMessage(error) ?? `引用回复发送失败（${error?.code ?? 'REQUEST_FAILED'}）。请保留草稿，核对当前会话后重试。`);
        else throw error;
      })
      .finally(() => { submitDraftPending.current = false; });
  };
  const narrativeOperation = ['agent-tavern', 'agent-tavern-runtime'].includes(play?.runtimeId)
    && ['playSubmit', 'playAction'].includes(state.playOperation);
  const cancelBusy = Boolean(
    (operating && !narrativeOperation)
    || play?.generation.state === 'cancelling'
    || (cancelAwaitingRunId !== null && cancelAwaitingRunId === play?.generation.runId),
  );

  // Partition play actions (workActions vs dsh-tavern native-body-edit)
  const { workActions, messageEdits } = useMemo(() => {
    const workActs: any[] = [];
    const edits: any[] = [];
    if (!play?.actions?.length) return { workActions: workActs, messageEdits: edits };
    for (const action of play.actions) {
      if (presentationVisible && action.actionId === presentation?.exitActionId) continue;
      if (isMessageAction(action.actionId)) continue;
      if (play.runtimeId === 'dsh-tavern' && action.actionId.startsWith('native-body-edit:')) edits.push(action);
      else workActs.push(action);
    }
    return { workActions: workActs, messageEdits: edits };
  }, [play?.actions, play?.runtimeId, presentationVisible, presentation?.exitActionId]);

  // The original renderer owns the target; only exact published message IDs get inline editing.
  const messageEditById = useMemo(() => {
    const actionsById = new Map(messageEdits.map((action: any) => [action.actionId, action]));
    return new Map<string, any>((play?.messages ?? []).flatMap((message: any) => {
      const action = actionsById.get('native-body-edit:' + encodeURIComponent(message.messageId))
        ?? (messageActionId(play, 'edit') && play.messageMutation?.targets.some((row: any) => row.messageId === message.messageId && row.kinds.includes('edit'))
          ? { actionId: messageActionId(play, 'edit'), label: '编辑消息正文' } : null);
      return action ? [[message.messageId, action]] : [];
    }));
  }, [play?.messages, play?.messageMutation, play?.actions, messageEdits]);
  const unmatchedMessageEdits = messageEdits.filter((action: any) => ![...messageEditById.values()].includes(action));

  // cooperative.rebirth: active pending dialog (auto-clears on nav leave / session change / action gone)
  const activePendingRebirth = pendingRebirth && play && nav === 'play'
    && pendingRebirth.readingKey === readingKey
    && pendingRebirth.runtimeId === play.runtimeId
    && pendingRebirth.workId === play.workId
    && pendingRebirth.sessionId === play.sessionId
    && play.actions.some((item: any) => item.actionId === pendingRebirth.actionId)
    ? pendingRebirth : null;

  useEffect(() => {
    if (nav !== 'play' && pendingRebirth && !rebirthSubmittingRef.current) {
      setPendingRebirth(null);
    }
  }, [nav, pendingRebirth]);

  const confirmRebirth = async () => {
    if (!activePendingRebirth || rebirthSubmittingRef.current) return;
    const snap = controller.getSnapshot();
    const livePlay = snap.play;
    if (!livePlay || snap.stale || snap.playOperation
      || livePlay.runtimeId !== activePendingRebirth.runtimeId
      || livePlay.workId !== activePendingRebirth.workId
      || livePlay.sessionId !== activePendingRebirth.sessionId
      || !livePlay.actions.some((item: any) => item.actionId === activePendingRebirth.actionId)) {
      setPendingRebirth(null);
      return;
    }
    const target = activePendingRebirth;
    rebirthSubmittingRef.current = true;
    setRebirthSubmitting(true);
    setRebirthNotice(null);
    try {
      const ok = await controller.action(target.actionId, null);
      setPendingRebirth(null);
      if (!ok) {
        const after = controller.getSnapshot();
        if (after.playError?.code === 'REBIRTH_ACTION_STALE'
          && after.play?.runtimeId === target.runtimeId
          && after.play?.workId === target.workId
          && after.play?.sessionId === target.sessionId) {
          const refreshed = await controller.read({ background: true });
          setRebirthNotice(refreshed
            ? '当前存档世代已变更（REBIRTH_ACTION_STALE），已刷新当前档，请确认最新状态后再决定。'
            : '当前存档世代已变更（REBIRTH_ACTION_STALE），请点击「读取当前会话」刷新后再决定。');
        }
      }
    } finally {
      rebirthSubmittingRef.current = false;
      setRebirthSubmitting(false);
    }
  };

  const handleHostActionClick = async (action: any, button: HTMLButtonElement) => {
    if (play?.runtimeId === 'sillytavern' && action.actionId.startsWith('st-qr:')) {
      const current = controller.getSnapshot().play;
      if (!current || current.runtimeId !== play.runtimeId || current.workId !== play.workId || current.sessionId !== play.sessionId
        || !current.actions.some((item: any) => item.actionId === action.actionId)) return;
    }
    if (isCooperativeRebirthAction(action.actionId)) {
      if (!play || !readingKey) return;
      setRebirthNotice(null);
      setPendingRebirth({
        actionId: action.actionId,
        label: action.label || '重启下一世',
        readingKey,
        runtimeId: play.runtimeId,
        workId: play.workId,
        sessionId: play.sessionId,
      });
      return;
    }
    const focused = button.ownerDocument.activeElement === button;
    if (!await controller.action(action.actionId) || presentation || !readingKey) return;
    const current = controller.getSnapshot().play;
    if (current?.executionPresentation && current.execution?.url
      && readingKey === JSON.stringify([current.runtimeId, current.workId, current.sessionId])) {
      const trigger = { readingKey, url: current.execution.url, actionId: action.actionId };
      executionTrigger.current = trigger;
      if (focused) setExecutionFocus({ ...trigger, source: button, target: 'exit' });
    }
  };

  const handleMessageEditClick = (messageId: string, button: HTMLButtonElement) => {
    const action = messageEditById.get(messageId);
    const snapshot = controller.getSnapshot(), current = snapshot.play;
    if (storyCapturePendingRef.current || !action || !play || !current || current.readiness === 'mounting' || snapshot.stale || snapshot.playOperation || current.pendingAcceptance
      || current.runtimeId !== play.runtimeId || current.workId !== play.workId || current.sessionId !== play.sessionId
      || current.revision !== play.revision || !current.messages.some((item: any) => item.messageId === messageId)
      || !current.actions.some((item: any) => item.actionId === action.actionId)) return;
    if (isMessageAction(action.actionId)) { void controller.messageAction('edit', { messageId }, play); return; }
    void handleHostActionClick(action, button);
  };

  const exportCurrentArchive = useCallback(async (sessionIds?: string[]) => {
    // 原回执未确认交付时只允许交付，不重复打包或再次保存退出。
    if (archiveReceiptRef.current) return;
    const archive = await controller.exportArchive(sessionIds);
    if (archive) {
      archiveReceiptRef.current = archive; setArchiveReceipt(archive);
    }
  }, [controller]);
  useEffect(() => {
    const button = frozenHostRef.current?.querySelector<HTMLButtonElement>('#btn-export-full-archive');
    if (!button) return;
    const enabled = Boolean(play?.memoryScope && state.archiveExportCapabilities[play.runtimeId]);
    button.hidden = !enabled;
    button.disabled = !enabled || blocked || Boolean(archiveReceipt);
    button.title = enabled ? play?.runtimeId === 'sillytavern' ? '保存退出后导出完整作品 ZIP（含全部聊天分支）' : '导出当前会话完整存档' : '当前底座未提供完整存档导出';
    button.removeAttribute('data-slice-unavailable');
    const click = () => { if (!button.disabled) void exportCurrentArchive(); };
    button.addEventListener('click', click);
    return () => button.removeEventListener('click', click);
  }, [play, state.archiveExportCapabilities, blocked, frozenMounted, exportCurrentArchive, archiveReceipt]);

  const exitExecution = async (button: HTMLButtonElement) => {
    const trigger = executionTrigger.current;
    const focused = button.ownerDocument.activeElement === button;
    if (!await controller.action(presentation.exitActionId) || controller.getSnapshot().play?.executionPresentation) return;
    if (focused && readingKey && executionUrl) setExecutionFocus({ readingKey, url: executionUrl, source: button, target: 'trigger',
      actionId: trigger?.readingKey === readingKey && trigger?.url === executionUrl ? trigger.actionId : undefined });
  };

  const handleCancelGeneration = useCallback(async (expected: NonNullable<typeof play>) => {
    const sameRunning = (current: typeof play) => !current?.pendingAcceptance && current?.generation.state === 'running'
      && current.runtimeId === expected.runtimeId && current.workId === expected.workId
      && current.sessionId === expected.sessionId && current.generation.runId === expected.generation.runId;
    if (cancelAwaitingRef.current || !sameRunning(controller.getSnapshot().play)) return;
    cancelAwaitingRef.current = true;
    setComposerCancelNotice(null);
    setCancelAwaitingRunId(expected.generation.runId);
    let accepted = false;
    try {
      accepted = await controller.cancel();
      if (!accepted) setComposerCancelNotice('本次无法中止，请等待当前回复结束。');
    } catch (error: any) {
      setComposerCancelNotice(`本次无法中止：${error?.publicMessage ?? '中止请求未得到确认，请读取当前状态。'}`);
    } finally {
      if (!accepted || !sameRunning(controller.getSnapshot().play)) {
        cancelAwaitingRef.current = false;
        setCancelAwaitingRunId(null);
      }
    }
  }, [controller]);

  // Global keyboard shortcuts (Escape closes rebirth/inspect/popovers, Ctrl/Cmd+K opens Quick Find)
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const host = frozenHostRef.current;
      if (!visible || manager || event.isComposing || importDialogRef.current?.open
        || host?.querySelector('#ws-cover-preview-modal[open]')) return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        if (takeover) return;
        event.preventDefault();
        setOpenPopover(null);
        if (!quickFindOpen) setQuickFindQuery('');
        setQuickFindOpen(true);
        return;
      }
      if (visible && event.key === '[' && !event.defaultPrevented && !event.repeat && event.keyCode !== 229
        && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey && !quickFindOpen && !mobileMoreOpen
        && window.matchMedia('(min-width: 1025px)').matches) {
        const host = frozenHostRef.current;
        const doc = host?.ownerDocument;
        const focused = doc?.activeElement;
        const target = event.target as HTMLElement | null;
        const editable = 'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]';
        if (!host || !doc || doc.querySelector('dialog[open]') || target?.closest?.(editable) || focused?.closest(editable)
          || (focused && focused !== doc.body && !host.contains(focused))) return;
        event.preventDefault();
        setSidebarCollapsed(value => !value);
        return;
      }
      if (event.key === 'Escape') {
        if (activePendingRebirth && !rebirthSubmittingRef.current) { setPendingRebirth(null); return; }
        if (quickFindOpen) { setQuickFindOpen(false); return; }
        if (openPopover === 'story' && nav === 'play') {
          const focused = host?.ownerDocument.activeElement;
          if (focused && host?.querySelector('#popover-story-switcher')?.contains(focused)) {
            host.querySelector<HTMLElement>('#btn-story-capsule')?.focus({ preventScroll: true });
          }
          setOpenPopover(null);
          return;
        }
        if (openPopover === 'model' || isIslandTool(openPopover)) {
          setOpenPopover(null);
          frozenHostRef.current?.querySelector<HTMLElement>(`[data-pop="${openPopover}"]`)?.focus({ preventScroll: true });
          return;
        }
        if (playInspectOpen) { setPlayInspectOpen(false); return; }
        if (worksExpandedKey) { setWorksExpandedKey(null); return; }
        if (nav === 'works' && selectMode) { selectionToolbarFocus.current = true; setWorksPicked(null); return; }
        if (openPopover) { setOpenPopover(null); return; }
        if (mobileMoreOpen) { setMobileMoreOpen(false); return; }
      }
      if (visible && nav === 'works' && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')
        && !event.defaultPrevented && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey
        && event.keyCode !== 229 && !quickFindOpen && !mobileMoreOpen) {
        const host = frozenHostRef.current;
        const doc = host?.ownerDocument;
        const focused = doc?.activeElement;
        const target = event.target as HTMLElement | null;
        const editable = 'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]';
        if (!host || !doc || doc.querySelector('dialog[open]') || target?.closest?.(editable) || focused?.closest(editable)
          || (focused && focused !== doc.body && !host.contains(focused))) return;
        if (handlersRef.current.onWorksStep(event.key === 'ArrowRight' ? 1 : -1)) event.preventDefault();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activePendingRebirth, quickFindOpen, playInspectOpen, worksExpandedKey, selectMode, nav, openPopover, mobileMoreOpen, takeover, visible, manager]);

  useEffect(() => {
    const dlg = quickFindDialogRef.current;
    if (!dlg) return;
    if (quickFindOpen) {
      if (!dlg.open) dlg.showModal?.();
      const frame = requestAnimationFrame(() => { if (dlg.open) quickFindInputRef.current?.focus(); });
      return () => cancelAnimationFrame(frame);
    } else if (dlg.open) {
      dlg.close?.();
    }
  }, [quickFindOpen]);

  useEffect(() => {
    if (nav === 'works') return;
    setWorksPicked(null);
    const dialog = importDialogRef.current;
    if (dialog?.open) dialog.close();
  }, [nav]);

  // Navigation & session actions
  const openWorkInspect = useCallback((work: any) => {
    yunyangResourceSelection.invalidate();
    const key = workKey(work);
    setWorksPicked(null);
    setWorksFocusedKey(key);
    setWorksExpandedKey(key);
    setSelectedSessionId(null);
    void controller.select(work);
  }, [controller]);

  const activateWorksCard = (work: any) => {
    if (selectMode) {
      const key = workKey(work);
      setWorksPicked(current => {
        if (!current) return current;
        const next = new Set(current);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        return next;
      });
      return;
    }
    if (workKey(work) === worksExpandedKey) {
      setWorksExpandedKey(null);
      return;
    }
    worksMotionRef.current?.snapToCard(workKey(work));
    openWorkInspect(work);
  };

  const galleryCategories = worksGroupBy === 'system' ? [
    { key: 'all', label: `全部 (${allWorks.length})` },
    ...librarySystemGroups.map((g: any) => ({ key: g.key, label: `${g.label} (${g.cards.length})`, hint: g.hint })),
  ] : [];
  const galleryCards: GalleryCard[] = filteredWorks.map((work: any) => {
    const key = workKey(work);
    return {
      cardKey: key, skin: RUNTIME_TO_WORKSHOP_PAGE[work.runtimeId] ?? work.runtimeId,
      systemName: runtimeLabel(work.runtimeId), title: work.title, coverUrl: work.coverUrl,
      identityLabel: duplicateTitles.has(work.title) ? work.workId : undefined,
      isReady: state.catalog[work.runtimeId]?.runtime?.state === 'ready',
      availability: projectLibraryWorkAvailability(state, work, guideFacts.modelConfigured),
      onConfigureModel: openModelSettings,
      isPlaying: key === activePlayKey, isExpanded: key === worksExpandedKey,
      selectMode, isSelected: worksPicked?.has(key) ?? false, focused: key === visibleWorksFocusKey,
      onActivate: () => activateWorksCard(work),
      onReference: agentRuntimeIds.includes(work.runtimeId) ? () => {
        const targetRuntime = agentRuntimeIds.includes(activeWorkshopRuntime) ? activeWorkshopRuntime : work.runtimeId;
        agentStore.get('workshop', targetRuntime, targetRuntime === activeWorkshopRuntime ? workshopSelectedWork?.workId ?? null : null).addReference(work);
        setWorkshopRuntime(targetRuntime); setWorkshopSurface('assistant'); enterLegacyWorkshop();
      } : undefined,
    };
  });

  const launchInspectedWork = useCallback(async (work: any, sessionId: string | null, forceNew = false) => {
    const current = controller.getSnapshot();
    if (storyCapturePendingRef.current || !work || current.playOperation) return;
    const key = workKey(work);
    retireInspectLaunch();
    const isAlreadySameSession = !forceNew && current.play && workKey(current.play) === key
      && current.play.sessionId === sessionId;
    if (isAlreadySameSession) {
      setWorksExpandedKey(null);
      setPlayInspectOpen(false);
      setOpenPopover(null);
      setNav('play');
      return;
    }
    if (!checkStartModel()) return;
    const runtime = current.catalog[work.runtimeId]?.runtime;
    if (runtime?.state !== 'ready' || !projectWorkAvailability(current,work).canOpen) return;
    const token = inspectLaunchToken.current, view = inspectView.current;
    // 只观测实际 open 的因果；select 的等待窗口和其它请求不拥有这条反馈。
    const openInspected = async (intent: 'new' | 'resume', id?: string) => {
      if (!checkStartModel()) return false;
      const before = controller.getSnapshot().errorRequestSequence;
      const opening = controller.open(intent, id);
      const sequence = controller.getSnapshot().errorRequestSequence;
      const opened = await opening;
      const error = controller.getSnapshot().playError;
      if (!opened && typeof sequence === 'number' && sequence > (before ?? 0)
        && error?.requestSequence === sequence && token === inspectLaunchToken.current && view === inspectView.current
        && key === inspectKey) {
        setInspectLaunchFeedback({ token, view, key, intent, sessionId: id ?? null,
          error: { code: error.code, message: error.message, runtimeId: error.runtimeId, operation: error.operation,
            requestSequence: sequence, retryable: error.retryable,
            ...(error.openFailure ? { openFailure: { ...error.openFailure } } : {}),
            ...(error.cleanupError ? { cleanupError: { ...error.cleanupError } } : {}) } });
      }
      return opened;
    };
    let ok = false;
    if (!forceNew && sessionId) {
      if (current.selected?.runtimeId === work.runtimeId && current.selected?.workId === work.workId
        && (current.sessionsStatus !== 'ready' || !current.sessions.some((row: any) => row.sessionId === sessionId))) return;
      ok = await resumeWithYunyangResource({ select: (row: any) => controller.select(row),
        getSnapshot: () => controller.getSnapshot(), open: openInspected }, work, sessionId);
    } else {
      if (key !== inspectKey || inspectCreate.current || !canCreateWorkSave(current, work)) return;
      if (!forceNew && (!current.selected || workKey(current.selected) !== key
        || current.sessionsStatus !== 'ready' || current.sessions.length > 0 || current.unavailableSessions?.length)) return;
      inspectCreate.current = true;
      const view = inspectView.current;
      const capsuleRead = nav === 'play' ? ++capsuleSessionsRequestRef.current : null;
      if (capsuleRead !== null) {
        setCapsuleSessions([]);
        setCapsuleSessionsState('loading');
      }
      try {
        const listed = await controller.select(work);
        const live = controller.getSnapshot();
        if (view !== inspectView.current || (capsuleRead !== null && capsuleRead !== capsuleSessionsRequestRef.current)
          || live.play?.runtimeId !== current.play?.runtimeId || live.play?.workId !== current.play?.workId
          || live.play?.sessionId !== current.play?.sessionId || !live.selected || workKey(live.selected) !== key) return;
        if (capsuleRead !== null) {
          setCapsuleSessions(listed ? live.sessions : []);
          setCapsuleSessionsState(listed ? 'ready' : 'error');
        }
        if (listed && live.sessionsStatus === 'ready' && canCreateWorkSave(live, work)
          && (forceNew || live.sessions.length === 0 && !live.unavailableSessions?.length)) ok = await openInspected('new');
      } finally {
        inspectCreate.current = false;
      }
    }
    if (ok) {
      setWorksExpandedKey(null);
      setPlayInspectOpen(false);
      setOpenPopover(null);
      setNav('play');
    }
  }, [controller, inspectKey, nav, retireInspectLaunch, resumeWithYunyangResource, checkStartModel]);

  const handleCapsuleSwitchSession = useCallback(async (sessionId: string) => {
    if (storyCapturePendingRef.current || !play || operating) return;
    if (play.sessionId === sessionId) { setOpenPopover(null); return; }
    if (!checkStartModel()) return;
    const targetWork = activePlayWork ?? { runtimeId: play.runtimeId, workId: play.workId, title: play.workId };
    const ok = await resumeWithYunyangResource(controller, targetWork, sessionId);
    if (ok) {
      setOpenPopover(null);
      setNav('play');
    }
  }, [play, operating, activePlayWork, controller]);

  const handleCapsuleNewSession = useCallback(async () => {
    if (storyCapturePendingRef.current || !play || capsuleCreateRef.current || capsuleSessionsState !== 'ready') return;
    const stillSameOrigin = (current: any) => current.play && workKey(current.play) === workKey(play) && current.play.sessionId === play.sessionId;
    const before = controller.getSnapshot();
    if (before.playOperation || !stillSameOrigin(before) || !canCreateCapsuleSave(before)) return;
    const request = capsuleSessionsRequestRef.current;
    const targetWork = activePlayWork ?? { runtimeId: play.runtimeId, workId: play.workId, title: play.workId };
    capsuleCreateRef.current = true;
    setCapsuleCreating(true);
    try {
      const selOk = await controller.select(targetWork);
      const after = controller.getSnapshot();
      if (request !== capsuleSessionsRequestRef.current || !stillSameOrigin(after) || !after.selected
        || workKey(after.selected) !== workKey(targetWork)) return;
      if (after.sessionsStatus === 'error') {
        setCapsuleSessions([]);
        setCapsuleSessionsState('error');
        return;
      }
      if (!selOk || !canCreateCapsuleSave(after) || after.sessionsStatus !== 'ready') return;
      if (checkStartModel() && await controller.open('new')) {
        setOpenPopover(null);
        setNav('play');
      }
    } finally {
      capsuleCreateRef.current = false;
      setCapsuleCreating(false);
    }
  }, [play, capsuleSessionsState, activePlayWork, controller]);

  const handleResumeLast = useCallback(async () => {
    const last = state.last;
    if (storyCapturePendingRef.current||!last || operating) return;
    if (!checkStartModel()) return;
    const work = workByKey.get(workKey(last)) ?? { runtimeId: last.runtimeId, workId: last.workId, title: last.workId };
    const ok = await resumeWithYunyangResource(controller, work, last.sessionId);
    if (ok) setNav('play');
    else { setWorkshopLoopNotice('未找到已接回的原会话，请打开作品库核对。'); setWorksExpandedKey(workKey(work)); setNav('works'); }
  }, [state.last, operating, workByKey, controller]);

  // Out-of-Game Workshop Loop handlers (never calls controller.close() on jump from Play!)
  const openWorkshopForWork = useCallback((work: any, fromPlay = false) => {
    if (storyCapturePendingRef.current||creatorWorkbench?.hasPendingCurrentAuthor?.()) { setWorkshopLoopNotice('当前制作仍待收束，请在工坊停止或读取同一次结果。'); return; }
    setWorkshopLoopNotice('');
    setWorkshopNewAuthor(false);
    if (fromPlay && play && !isTrialPlay) {
      const title = work?.title ?? activePlayWork?.title ?? play.workId;
      setWorkshopOrigin({ runtimeId: play.runtimeId, workId: play.workId, sessionId: play.sessionId, title });
    }
    const target = work ?? activePlayWork;
    if (target) {
      setWorkshopRuntime(target.runtimeId);
      setWorkshopSelection(target);
    }
    setOpenPopover(null);
    setPlayInspectOpen(false);
    setWorksExpandedKey(null);
    const nativeFields = target && ['rph', 'sillytavern'].includes(target.runtimeId)
      && typeof nativeCardEditing?.service?.read === 'function' && typeof nativeCardEditing?.service?.save === 'function'
      && nativeCardEditing.service.supportsRuntime?.(target.runtimeId, 'card') === true;
    setWorkshopSurface(nativeFields ? 'basic' : 'assistant');
    openNavigationDrawer('workshop');
    enterLegacyWorkshop();
    if (target?.runtimeId === 'cooperative-rp-runtime' && workshopHome?.editHostFor?.(target)) {
      setWorkshopTask('edit'); setWorkshopHomeRequest(value => value + 1);
    }
  }, [play, isTrialPlay, activePlayWork, creatorWorkbench, nativeCardEditing, enterLegacyWorkshop, workshopHome]);

  const returnToOrigin = useCallback(async () => {
    if (workshopLoopBusyRef.current || currentAuthorPending || creatorWorkbench?.hasPendingCurrentAuthor?.()) return false;
    const originTarget = trialSandbox?.origin ?? workshopOrigin;
    if (!originTarget) return false;
    const current = controller.getSnapshot();
    if (current.playOperation || current.operation || current.active || current.manager) return false;
    setWorkshopLoopNotice('');
    if (current.play
      && current.play.runtimeId === originTarget.runtimeId
      && current.play.workId === originTarget.workId
      && current.play.sessionId === originTarget.sessionId
      && !trialSandbox) {
      setNav('play');
      setOpenPopover(null);
      return true;
    }
    workshopLoopBusyRef.current = true;
    setWorkshopLoopBusy(true);
    try {
      const snap = controller.getSnapshot();
      const row = snap.catalog[originTarget.runtimeId];
      const exact = row?.works.find((item: any) => item.workId === originTarget.workId);
      if (!exact || row.status !== 'ready' || row.stale || row.runtime?.state !== 'ready') {
        setWorkshopLoopNotice('原作品目录暂不可用，请刷新目录后再返回原档。');
        return false;
      }
      const resumed = await resumeWithYunyangResource(controller, exact, originTarget.sessionId);
      if (!resumed) {
        const after = controller.getSnapshot();
        setWorkshopLoopNotice(after.playError?.message ?? after.sessionsError?.message ?? '未能恢复原档会话，已保留原档返回入口。');
        return false;
      }
      setTrialSandbox(null);
      setNav('play');
      setOpenPopover(null);
      return true;
    } finally {
      workshopLoopBusyRef.current = false;
      setWorkshopLoopBusy(false);
    }
  }, [controller, trialSandbox, workshopOrigin, creatorWorkbench]);

  const startTrialPlay = useCallback(async ({
    runtimeId,
    workId,
    intent = 'new',
    sessionId,
    title,
    source,
    returnTarget,
    stillCurrent,
  }: {
    runtimeId: string;
    workId: string;
    intent?: 'new' | 'resume';
    sessionId?: string;
    title?: string;
    source: 'publication' | 'native-edit' | 'cooperative-publication';
    stillCurrent?: () => boolean;
    returnTarget?: { runtimeId: string; workId: string; sessionId: string; intent: 'resume' };
  }) => {
    const trialCurrent = () => stillCurrent === undefined || stillCurrent();
    if (storyCapturePendingRef.current||!trialCurrent() || workshopLoopBusyRef.current || creatorWorkbench?.hasPendingCurrentAuthor?.()) return false;
    if (intent !== 'new' && intent !== 'resume') {
      setWorkshopLoopNotice('试玩副本目标意图无效，已拒绝打开。');
      return false;
    }
    if (intent === 'resume' && (typeof sessionId !== 'string' || !sessionId)) {
      setWorkshopLoopNotice('试玩副本缺少准确 sessionId，已拒绝打开。');
      return false;
    }
    if (source === 'cooperative-publication' && (runtimeId !== 'cooperative-rp-runtime' || intent !== 'resume')) {
      setWorkshopLoopNotice('已发布 Living-World 版本只能继续其准确试玩档，未新建会话。');
      return false;
    }
    const snap = controller.getSnapshot();
    if (snap.playOperation || snap.operation || snap.active || snap.manager) return false;
    setWorkshopLoopNotice('');
    if (source === 'cooperative-publication' && trialSandbox?.source === source
      && trialSandbox.runtimeId === runtimeId && trialSandbox.workId === workId && trialSandbox.sessionId === sessionId
      && snap.play?.runtimeId === runtimeId && snap.play.workId === workId && snap.play.sessionId === sessionId) {
      setNav('play');
      setOpenPopover(null);
      return true;
    }
    const nativeVersionedTrial = source === 'native-edit' && runtimeId === 'agent-tavern' && intent === 'new';
    if (source === 'native-edit' && !nativeVersionedTrial && trialSandbox?.source === source && trialSandbox.runtimeId === runtimeId && trialSandbox.workId === workId
      && snap.play?.runtimeId === runtimeId && snap.play.workId === workId && snap.play.sessionId === trialSandbox.sessionId) {
      setNav('play'); setOpenPopover(null); return true;
    }
    const existingOrigin = trialSandbox?.origin ?? workshopOrigin ?? (
      snap.play ? {
        runtimeId: snap.play.runtimeId,
        workId: snap.play.workId,
        sessionId: snap.play.sessionId,
        title: snap.catalog[snap.play.runtimeId]?.works.find((w: any) => w.workId === snap.play.workId)?.title ?? '原存档作品',
      } : null
    );
    if (source === 'native-edit' && !nativeVersionedTrial && existingOrigin?.runtimeId === runtimeId && existingOrigin.workId === workId) {
      setWorkshopLoopNotice('请先选择已有的独立副本，原作品不作为试玩目标。');
      return false;
    }
    const matchesReturn = (play: typeof snap.play) => Boolean(play?.readiness === 'ready' && returnTarget
      && play.runtimeId === returnTarget.runtimeId && play.workId === returnTarget.workId && play.sessionId === returnTarget.sessionId);
    if (returnTarget && (source !== 'publication' || intent !== 'new' || returnTarget.intent !== 'resume'
      || runtimeId !== returnTarget.runtimeId || !existingOrigin || existingOrigin.runtimeId !== returnTarget.runtimeId
      || existingOrigin.workId !== returnTarget.workId || existingOrigin.sessionId !== returnTarget.sessionId || !matchesReturn(snap.play))) {
      setWorkshopLoopNotice('当前原档已不对应试作入库回执。请从同一原档回工坊，未打开试玩档。');
      return false;
    }
    if (source === 'cooperative-publication' && existingOrigin
      && existingOrigin.runtimeId === runtimeId && existingOrigin.workId === workId && existingOrigin.sessionId === sessionId) {
      setWorkshopLoopNotice('新版试玩目标仍是原会话，已拒绝替换原档。');
      return false;
    }
    if (source === 'publication' && existingOrigin) {
      if ((existingOrigin.runtimeId === runtimeId && existingOrigin.workId === workId)
        || (intent === 'resume' && existingOrigin.sessionId === sessionId)) {
        setWorkshopLoopNotice('试玩目标与原档作品或原会话重合，来源、返回档与发布副本不可互换，已拒绝打开。');
        return false;
      }
    }
    if (intent === 'resume' && snap.play && snap.play.runtimeId === runtimeId && snap.play.workId === workId && snap.play.sessionId === sessionId) {
      setTrialSandbox({ origin: existingOrigin, runtimeId, workId, sessionId: snap.play.sessionId, title: title ?? workId, source });
      setNav('play');
      setOpenPopover(null);
      return true;
    }
    if (!checkStartModel()) return false;
    workshopLoopBusyRef.current = true;
    setWorkshopLoopBusy(true);
    try {
      let row = snap.catalog[runtimeId];
      let exact = row?.works.find((item: any) => item.workId === workId);
      if (!exact) {
        await controller.refresh();
        if (!trialCurrent()) return false;
        const live = controller.getSnapshot();
        if (live.playOperation || live.operation || live.active || live.manager
          || live.play?.runtimeId !== snap.play?.runtimeId || live.play?.workId !== snap.play?.workId
          || live.play?.sessionId !== snap.play?.sessionId) {
          setWorkshopLoopNotice('等待试玩目录时原档已切换或正在操作，未打开试玩档。');
          return false;
        }
        row = live.catalog[runtimeId];
        exact = row?.works.find((item: any) => item.workId === workId);
      }
      if (!exact || row?.status !== 'ready' || row.stale || row.runtime?.state !== 'ready') {
        setWorkshopLoopNotice(`未在已就绪目录中找到试玩目标（${workId}），请先刷新目录。`);
        return false;
      }
      if (!trialCurrent()) return false;
      if (existingOrigin && !workshopOrigin) setWorkshopOrigin(existingOrigin);
      let opened = false;
      if (intent === 'resume') {
        // resumePlayerSession awaits select internally: only this UI caller guards its final open.
        const trialController = stillCurrent === undefined ? controller : { ...controller,
          open: (...args: Parameters<typeof controller.open>) => trialCurrent() ? controller.open(...args) : Promise.resolve(false),
        };
        opened = await resumeWithYunyangResource(trialController, exact, sessionId!);
        if (!opened && !trialCurrent()) return false;
      } else {
        const selOk = await controller.select(exact);
        const active = controller.getSnapshot();
        if (!selOk || active.selected !== exact) return false;
        if (returnTarget && !matchesReturn(active.play)) {
          setWorkshopLoopNotice('等待读取试作目录时原档已切换，未打开试玩档。');
          return false;
        }
        if (!trialCurrent()) return false;
        opened = await controller.open('new');
      }
      const after = controller.getSnapshot();
      const openedPlay = after.play;
      if (!opened || openedPlay?.runtimeId !== runtimeId || openedPlay.workId !== workId
        || (intent === 'resume' && openedPlay.sessionId !== sessionId)) {
        setWorkshopLoopNotice(
          after.playError?.message
          ?? after.sessionsError?.message
          ?? (intent === 'resume'
            ? `未能在副本会话目录中打开试玩会话（${sessionId}），原档返回入口保持不变。`
            : '未能打开试玩新版会话，原档返回入口保持不变。'),
        );
        return false;
      }
      setTrialSandbox({
        origin: existingOrigin,
        runtimeId: exact.runtimeId,
        workId: exact.workId,
        sessionId: openedPlay.sessionId,
        title: title ?? exact.title,
        source,
      });
      setNav('play');
      setOpenPopover(null);
      return true;
    } finally {
      workshopLoopBusyRef.current = false;
      setWorkshopLoopBusy(false);
    }
  }, [controller, trialSandbox, workshopOrigin, creatorWorkbench]);

  const handleCopyMessage = useCallback(async (text: string) => {
    const copied = await copyPublicText(text);
    showToast(copied ? '已复制到剪贴板' : '复制不可用');
  }, [showToast]);

  const readingEndButton = <ScrollToBottomButton {...bottomButtonProps} />;

  const navigateTo = useCallback((target: 'play' | 'memory' | 'works' | 'workshop' | 'extensions' | 'settings' | 'agent') => {
    if (target === 'agent' && !agentStore.get('general').ready()) return;
    // Tapping 游玩 while already on the play page re-folds the phone bar.
    if (target === 'play' && nav === 'play') setMobileNavExpanded(false);
    if (target === 'workshop') {
      setWorkshopTask(null);
    }
    setNav(target);
    setOpenPopover(null);
    setMobileMoreOpen(false);
    const desktop = window.matchMedia('(min-width: 1025px)').matches;
    setOpenDrawers(previous => {
      const next = desktop ? previous : { play: false, workshop: false, extensions: false, settings: false };
      if (target === 'works' || target === 'memory' || target === 'agent') return next;
      const toggle = desktop ? nav === target : target === 'play' || target === 'extensions';
      return { ...next, [target]: toggle ? !previous[target] : true };
    });
  }, [nav, agentStore]);

  // Play defaults to the collapsed bar; every other page keeps the five entries visible.
  // Re-entering play resets to the folded state; while on a page the handle owns the choice.
  useEffect(() => { setMobileNavExpanded(nav !== 'play'); }, [nav]);

  const openImportPreview = (trigger: HTMLElement) => {
    const dialog = importDialogRef.current;
    if (nav !== 'works' || !dialog || dialog.open || quickFindDialogRef.current?.open) return false;
    clearManagerFailure();
    importTriggerRef.current = trigger;
    dialog.showModal();
    dialog.querySelector<HTMLElement>('.modal-head button')?.focus({ preventScroll: true });
    return true;
  };
  const [guidedImportRequest, setGuidedImportRequest] = useState<any>(null);
  const openGuidedImport = (trigger: HTMLButtonElement) => {
    if (importDialogRef.current?.open) return Promise.resolve(true);
    if (quickFindDialogRef.current?.open) return Promise.resolve(false);
    navigateTo('works');
    return new Promise<boolean>((resolve, reject) => setGuidedImportRequest({ trigger, resolve, reject }));
  };
  useLayoutEffect(() => {
    if (!guidedImportRequest || nav !== 'works' || !frozenMounted) return;
    try { guidedImportRequest.resolve(openImportPreview(guidedImportRequest.trigger)); }
    catch (error) { guidedImportRequest.reject(error); }
    setGuidedImportRequest(null);
  }, [guidedImportRequest, nav, frozenMounted]);

  // Workshop resolved runtime & selected card
  const activeWorkshopRuntime = state.runtimeIds.includes(workshopRuntime) && agentRuntimeIds.includes(workshopRuntime)
    ? workshopRuntime
    : (agentRuntimeIds.includes(play?.runtimeId) ? play.runtimeId : state.runtimeIds.find((id: string) => agentRuntimeIds.includes(id)) ?? agentRuntimeIds[0]);
  const workshopRuntimeWorks = useMemo(
    () => allWorks.filter(w => w.runtimeId === activeWorkshopRuntime),
    [allWorks, activeWorkshopRuntime],
  );
  const selectionInRuntime = workshopSelection?.runtimeId === activeWorkshopRuntime ? workshopSelection : null;
  const playingInRuntime = activePlayWork?.runtimeId === activeWorkshopRuntime ? activePlayWork : null;
  const workshopSelectedWork = activeWorkshopRuntime === 'cooperative-rp-runtime' && workshopNewAuthor ? null : selectionInRuntime
    ? workByKey.get(workKey(selectionInRuntime)) ?? (playingInRuntime?.workId === selectionInRuntime.workId ? playingInRuntime : null)
    : playingInRuntime ?? (activeWorkshopRuntime === 'cooperative-rp-runtime' ? null : workshopRuntimeWorks[0] ?? null);
  const converting = workshopSurface === 'convert';
  const workshopPageKey = RUNTIME_TO_WORKSHOP_PAGE[activeWorkshopRuntime] as keyof typeof originalWorkshopPages;
  const workshopPage = originalWorkshopPages[workshopPageKey];
  const playWorkshopPageKey = RUNTIME_TO_WORKSHOP_PAGE[play?.runtimeId ?? ''] as keyof typeof originalWorkshopPages;
  const playRuntimeName = play ? runtimeLabel(play.runtimeId) : undefined;
  const workshopTab = workshopPage?.tabs.find(tab => tab.key === workshopSurface);
  const showWorkshopAssistant = !converting && workshopSurface !== 'contents' && (!workshopTab || workshopTab.key === 'assistant');
  const basicDraftTab = ['rph', 'sillytavern'].includes(activeWorkshopRuntime) && ['basic', 'persona'].includes(workshopTab?.key ?? '');
  const worldbookDraftTab = ['rph', 'sillytavern'].includes(activeWorkshopRuntime) && workshopTab?.key === 'worldbook';
  const regexDraftTab = ['rph', 'sillytavern'].includes(activeWorkshopRuntime) && workshopTab?.key === 'regex';
  const templateDraftTab = isLegacyTemplateRuntime(activeWorkshopRuntime) && workshopTab?.key === 'uitemplate';
  const stPresetTab = activeWorkshopRuntime === 'sillytavern' && workshopTab?.key === 'preset';
  const originalCardTab = basicDraftTab || worldbookDraftTab || regexDraftTab || templateDraftTab || stPresetTab
    || activeWorkshopRuntime === 'sillytavern' && workshopTab?.key === 'uitemplate';
  const workshopNewGuide = activeWorkshopRuntime === 'dsh-tavern' && creatorWorkbench?.kind === 'http'
    && (creatorWorkbench.capabilities?.openingGuide === true || creatorWorkbench.capabilities?.openingDialogue === true);
  const workshopNewBlank = creatorWorkbench?.capabilities?.createBlankWork === true
    && !creatorWorkbench?.capabilities?.nativeLore?.includes(activeWorkshopRuntime)
    && typeof creatorWorkbench.createBlankWork === 'function';
  const workshopAuthor = activeWorkshopRuntime === 'cooperative-rp-runtime';
  const nativeCardFieldPage = !converting && !workshopAuthor && (originalCardTab || showWorkshopAssistant || Boolean(workshopTab && ['persona', 'basic', 'details', 'worldbook', 'regex', 'uitemplate'].includes(workshopTab.key)));
  const nativeCardConnected = nativeCardFieldPage && (isTraditionalCardRuntime(activeWorkshopRuntime) || ['sillytavern', 'agent-tavern'].includes(activeWorkshopRuntime))
    && typeof nativeCardEditing?.instanceId === 'string' && Boolean(nativeCardEditing.instanceId.trim())
    && typeof nativeCardEditing?.service?.read === 'function' && typeof nativeCardEditing?.service?.save === 'function'
    && (typeof nativeCardEditing.service.supportsRuntime !== 'function' || nativeCardEditing.service.supportsRuntime(activeWorkshopRuntime, 'card') === true);
  const nativeCardSelected = Boolean(nativeCardConnected && workshopSelectedWork && selectionInRuntime
    && workKey(selectionInRuntime) === workKey(workshopSelectedWork));
  const nativeCardScope = nativeCardConnected && workshopSelectedWork ? {
    instanceId: nativeCardEditing.instanceId, runtimeId: workshopSelectedWork.runtimeId, kind: 'card', workId: workshopSelectedWork.workId,
    sessionId: play && workKey(play) === workKey(workshopSelectedWork) ? play.sessionId : null,
  } : null;
  const [, redrawAgentDraftPort] = useState(0);
  const bindAgentDraftPort = useCallback((port: any) => {
    agentStore.bindDraft(activeWorkshopRuntime, workshopSelectedWork?.workId ?? null, port); redrawAgentDraftPort(value => value + 1);
  }, [agentStore, activeWorkshopRuntime, workshopSelectedWork?.workId]);
  const workshopAgent = agentStore.get('workshop', activeWorkshopRuntime, workshopSelectedWork?.workId ?? null);
  const editCardService = useMemo(() => conversationAgents?.readEditState && creatorWorkbenchService?.adoptCard
    ? createWorkshopEditCardService({ agents: conversationAgents, workshop: creatorWorkbenchService }) : undefined, [conversationAgents, creatorWorkbenchService]);
  useEffect(() => () => { void editCardService?.close().catch((error: any) => onDiagnostic?.(error)); }, [editCardService]);
  const editCardActive = !showWorkshopHome && showWorkshopAssistant && activeWorkshopRuntime === 'sillytavern' && workshopSelectedWork && editCardService;
  const cardBrowserService = useMemo(() => typeof originalCardWorkshop?.readContents === 'function'
    ? createWorkshopCardBrowserService({ originalCardWorkshop, workshop: creatorWorkbenchService }) : undefined, [originalCardWorkshop, creatorWorkbenchService]);
  const cardBrowserActive = !showWorkshopHome && workshopSurface === 'contents' && activeWorkshopRuntime === 'sillytavern';
  const nativeCardWriteBlocked = assetWorkbenchOpen || !nativeCardSelected || currentAuthorPending || operating || workshopLoopBusy || Boolean(manager) || managerBusy || managerOpening;
  const nativeCardPreviewSelection = useRef<{ key: string; service: unknown; generation: number }>({ key: '', service: null, generation: 0 });
  const previewSelectionKey = nativeCardScope ? `${nativeCardScope.instanceId}:${workKey(nativeCardScope)}` : '';
  if (nativeCardPreviewSelection.current.key !== previewSelectionKey || nativeCardPreviewSelection.current.service !== nativeCardEditing?.service)
    nativeCardPreviewSelection.current = { key: previewSelectionKey, service: nativeCardEditing?.service, generation: nativeCardPreviewSelection.current.generation + 1 };
  const originalEditorBridge = !basicDraftTab && !worldbookDraftTab && !nativeCardScope && !converting && !workshopAuthor && Boolean(workshopTab && ['persona', 'basic', 'details', 'worldbook'].includes(workshopTab.key))
    && Boolean(creatorWorkbench?.supportsRuntime?.(activeWorkshopRuntime));
  // 只保留确有读取/编辑供件的原页签；不借助空表单公告尚未接入的能力。
  const nativeFieldTabsAvailable = (isTraditionalCardRuntime(activeWorkshopRuntime) || ['sillytavern', 'agent-tavern'].includes(activeWorkshopRuntime))
    && typeof nativeCardEditing?.instanceId === 'string' && Boolean(nativeCardEditing.instanceId.trim())
    && typeof nativeCardEditing?.service?.read === 'function' && typeof nativeCardEditing?.service?.save === 'function'
    && (typeof nativeCardEditing.service.supportsRuntime !== 'function' || nativeCardEditing.service.supportsRuntime(activeWorkshopRuntime, 'card') === true);
  const workshopTabs = [...(workshopPage?.tabs.filter(tab => tab.key === 'assistant' || nativeFieldTabsAvailable
    || (isTraditionalCardRuntime(activeWorkshopRuntime) && tab.key === 'uitemplate' || activeWorkshopRuntime === 'sillytavern' && ['preset', 'uitemplate'].includes(tab.key)
      || ['rph', 'sillytavern'].includes(activeWorkshopRuntime) && ['basic', 'persona', 'worldbook', 'regex'].includes(tab.key))
      && typeof originalCardWorkshop?.read === 'function' && typeof originalCardWorkshop?.export === 'function'
    || !workshopAuthor && ['persona', 'basic', 'details', 'worldbook'].includes(tab.key)
      && creatorWorkbench?.supportsRuntime?.(activeWorkshopRuntime)) ?? []),
    ...(activeWorkshopRuntime === 'sillytavern' && cardBrowserService ? [{ key: 'contents', label: '卡内容浏览器' }] : [])];
  useEffect(() => {
    if (workshopSurface !== 'convert' && !workshopTabs.some(tab => tab.key === workshopSurface)) setWorkshopSurface('assistant');
  }, [activeWorkshopRuntime, workshopSurface, nativeFieldTabsAvailable, creatorWorkbench, originalCardWorkshop]);
  const guidedCardReady = activeWorkshopRuntime === 'sillytavern' && Boolean(guidedCardAuthoring);
  const canOpenWorkshopCreation = !converting && (guidedCardReady || (workshopAuthor ? Boolean(cooperativeAuthorService || workshopHome?.createHost?.generate)
    : creatorWorkbench?.supportsRuntime?.(activeWorkshopRuntime) && (workshopNewGuide || workshopNewBlank)));
  const workshopWorkIsMounted = Boolean(workshopSelectedWork && play && workKey(workshopSelectedWork) === workKey(play));
  const workshopManagerSupported = !converting && hasNativeManager(state.catalog[activeWorkshopRuntime]);
  const storyCaptureService=storyCaptureOwnerRef.current??storyDraftCapture;
  const storyCaptureReady = typeof storyCaptureService?.capture === 'function';
  const storyCaptureScope = play?.runtimeId==='dsh-tavern'&&play.workId===workshopSelectedWork?.workId&&play.sessionId&&play.readiness==='ready'
    ? {workId:play.workId,sessionId:play.sessionId,revision:play.revision}:null;
  const workshopManagerReady = workshopManagerSupported && canOpenNativeManager(state, activeWorkshopRuntime) && !managerOpening && !workshopLoopBusy && !currentAuthorPending;
  const canInspectWorkshopWork = !converting && workshopSelectedWork && (workshopWorkIsMounted
    || state.capabilities[workshopSelectedWork.runtimeId] === true);
  const sourceWork = conversionSourceKey === null
    ? workshopSelectedWork ?? allWorks[0] ?? null
    : workByKey.get(conversionSourceKey) ?? null;
  const conversionTargets = sourceWork ? state.runtimeIds.filter(id => id !== sourceWork.runtimeId) : [];
  const conversionTarget = conversionTargets.includes(conversionTargetId) ? conversionTargetId : conversionTargets[0] ?? '';
  const workshopCoverWork = nav === 'workshop' && !converting && workshopCoverKey ? workByKey.get(workshopCoverKey) : null;
  useEffect(() => { if (!workshopCoverWork && workshopCoverKey) setWorkshopCoverKey(null); }, [workshopCoverWork, workshopCoverKey]);

  // Compute works grid scroll height & card poses
  const gridMetrics = useMemo(
    () => getGridLayoutMetrics(filteredWorks.length, viewportBox.width),
    [filteredWorks.length, viewportBox.width],
  );
  const worksGridScrollHeight = `${Math.max(viewportBox.height, Math.ceil(gridMetrics.totalH + 64))}px`;

  const cylinderCardMeta = useMemo(() => {
    const map = new Map<string, { groupIdx: number; slotIdx: number; slotsPerOrbit: number }>();
    worksGroups.forEach((g: any, gIdx: number) => {
      const slotsPerOrbit = Math.max(4, g.cards.length);
      g.cards.forEach((c: any, cIdx: number) => {
        map.set(workKey(c), { groupIdx: gIdx, slotIdx: cIdx, slotsPerOrbit });
      });
    });
    return map;
  }, [worksGroups]);

  const quickFindMatches = useMemo(() => {
    const q = quickFindQuery.trim().toLowerCase();
    return allWorks.filter(w => matchesWorkSearch(w, q)).slice(0, 12);
  }, [allWorks, quickFindQuery]);
  const revealWorkInLibrary = (work: typeof allWorks[number]) => {
    if (!matchesWorkSearch(work, worksSearch.trim().toLowerCase())) setWorksSearch('');
    if (worksGroupBy === 'system' && worksHighlightCategory !== 'all' && worksHighlightCategory !== librarySystemKey(work.runtimeId)) {
      setWorksHighlightCategory('all');
    }
    setNav('works');
    openWorkInspect(work);
  };
  const openWorkshopCreation = () => {
    if (storyCapturePendingRef.current||creatorWorkbench?.hasPendingCurrentAuthor?.()) return;
    setWorkshopSurface('assistant');
    if (guidedCardReady) {
      setWorkshopTask('create'); setWorkshopHomeRequest(value => value + 1); return;
    }
    if (workshopAuthor) {
      if (typeof workshopHome?.createHost?.generate === 'function') {
        setWorkshopResumeDraftId(undefined);
        setWorkshopTask('create'); setWorkshopHomeRequest(value => value + 1); return;
      }
      setWorkshopNewAuthor(true);
      requestAnimationFrame(() => frozenHostRef.current?.querySelector<HTMLInputElement>('#ws-author-work-id')?.focus());
      return;
    }
    requestAnimationFrame(() => {
      const host = frozenHostRef.current;
      const action = workshopNewGuide ? 'create-guided-blank' : 'create-blank';
      const button = host?.querySelector<HTMLButtonElement>(`#view-workshop [data-ws-action="${action}"]:not([disabled])`);
      if (!button?.isConnected || button.closest('[hidden]')) return;
      const stream = button.closest<HTMLElement>('.ws-agent-stream');
      if (stream) {
        const top = button.getBoundingClientRect().top - stream.getBoundingClientRect().top - stream.clientTop;
        if (top < 0 || top + button.offsetHeight > stream.clientHeight) stream.scrollTop += top;
      }
      button.focus({ preventScroll: true });
    });
  };
  const openWorkshopPlay = () => {
    if (creatorWorkbench?.hasPendingCurrentAuthor?.()) return;
    if (!workshopSelectedWork) return;
    if (workshopWorkIsMounted) {
      setOpenPopover(null);
      setNav('play');
    } else revealWorkInLibrary(workshopSelectedWork);
  };
  const pickQuickFindWork = (work: typeof allWorks[number]) => {
    setQuickFindOpen(false);
    revealWorkInLibrary(work);
  };

  useLayoutEffect(() => {
    const button = frozenHostRef.current?.querySelector<HTMLButtonElement>('#dialog-import-card [data-action="confirm-quick-import"]');
    if (!button || !frozenMounted) return;
    button.hidden = !managedImport;
    button.disabled = !canImportHere || workshopLoopBusy;
    button.textContent = managerOpening ? '正在打开原生界面…' : '前往原生导入';
    button.title = managedImport ? '' : '所选底座暂无原生导入入口';
  }, [canImportHere, workshopLoopBusy, managerOpening, managedImport, frozenMounted]);

  // Latest event handlers ref for single-registration delegated DOM listeners on frozen HTML
  const handlersRef = useRef<any>({});
  // 输入岛左下：卡片 UI 总开关与「卡片脚本」逐卡能力门，只在有作品会话时出现。
  useEffect(() => {
    const host = frozenHostRef.current; if (!host) return;
    const cardBtn = host.querySelector<HTMLButtonElement>('#btn-card-ui');
    if (cardBtn) { cardBtn.hidden = !play; cardBtn.setAttribute('aria-pressed', String(cardUiOn));
      cardBtn.title = cardUiOn ? '卡片 UI：开（点击只看纯文字）' : '卡片 UI：关（点击恢复卡片界面）'; }
    const scriptBtn = host.querySelector<HTMLButtonElement>('#btn-tool-card-script');
    if (scriptBtn) scriptBtn.hidden = !play || !playEcosystem?.cardUiCapabilities;
  }, [frozenMounted, play, cardUiOn, playEcosystem]);
  handlersRef.current = {
    toggleSidebar: () => setSidebarCollapsed(v => !v),
    navigateTo,
    selectWorkshopPage: (page: string) => {
      if (creatorWorkbench?.hasPendingCurrentAuthor?.()) return;
      if (page === 'convert') return;
      if (page === 'import') {
        if (nav === 'workshop' && activeWorkshopRuntime === 'cooperative-rp-runtime' && workshopHome?.importHost) {
          if (operating || workshopLoopBusy || currentAuthorPending || storyCapturePendingRef.current) return;
          setWorkshopTask('import'); setWorkshopSurface('assistant'); setWorkshopHomeRequest(value => value + 1); return;
        }
        if (operating || workshopLoopBusy || storyCapturePendingRef.current || !ecosystem?.cardImport && !emptyCatalogCanImport) return;
        const dialog = importDialogRef.current;
        if (!dialog || dialog.open || quickFindDialogRef.current?.open) return;
        clearManagerFailure(); setImportRuntimePage(''); setNav('works'); setMobileMoreOpen(false);
        importTriggerRef.current = frozenHostRef.current?.querySelector('[data-action="select-workshop-page"][data-page="import"]') ?? null;
        dialog.showModal(); dialog.querySelector<HTMLElement>('.modal-head button')?.focus({ preventScroll: true });
        return;
      }
      const mapped = page === 'dsh' ? state.runtimeIds.find(id => ['agent-tavern','agent-tavern-runtime'].includes(id)) ?? WORKSHOP_PAGE_TO_RUNTIME[page]
        : WORKSHOP_PAGE_TO_RUNTIME[page];
      if (!agentRuntimeIds.includes(mapped)) return;
      if (page === 'convert') setWorkshopSurface('convert');
      else {
        if (!state.runtimeIds.includes(mapped)) return;
        setWorkshopRuntime(mapped);
        setWorkshopSurface('assistant');
      }
      setWorkshopCoverKey(null);
      enterLegacyWorkshop();
      openNavigationDrawer('workshop');
      setMobileMoreOpen(false);
    },
    selectExtPage: (page: string) => {
      if (!isExtensionsPage(page) || page !== 'systems') return;
      setExtPage(page);
      setNav('extensions');
      openNavigationDrawer('extensions');
      setMobileMoreOpen(false);
    },
    setExtShareGroup: (group: string) => {
      if (group === 'recent' || group === 'system' || group === 'genre') setShareGroup(group);
    },
    setExtShareFormation: (formation: string) => {
      if (formation === 'grid' || formation === 'cylinder') setShareFormation(formation);
    },
    setExtPluginCategory: (category: string) => {
      if (isOriginalPluginCategory(category)) setPluginCategory(category);
    },
    selectSettingsPage: (page: string) => {
      if (!isSettingsPage(page) || page === 'media') return;
      setSettingsPage(page);
      setNav('settings');
      openNavigationDrawer('settings');
      setMobileMoreOpen(false);
    },
    appearanceAction,
    toggleMobileMore: () => setMobileMoreOpen(v => !v),
    closeMobileMore: () => setMobileMoreOpen(false),
    toggleMobileNav: () => { if (nav === 'play') setMobileNavExpanded(v => !v); },
    setMobileNavExpanded: (expanded: boolean) => { if (nav === 'play') setMobileNavExpanded(Boolean(expanded)); },
    toggleStoryPopover,
    closePlayPopover: () => setOpenPopover(null),
    toggleCardUi: () => {
      if (nav !== 'play' || !play) return;
      const next = !cardUiOn; setCardUi(next);
      if (!next && presentationVisible && executionExitRef.current && !actionsBlocked) void exitExecution(executionExitRef.current);
    },
    toggleIslandPopover: (panel: string) => {
      if (nav !== 'play' || takeover || (panel !== 'model' && !isIslandTool(panel))) return;
      if (panel === 'tool-branch' && openPopover !== panel && play) void loadCapsuleSessions(play);
      setOpenPopover(current => current === panel ? null : panel);
    },
    togglePlayBg: () => setPlayCoverBgEnabled(prev => {
      const next = !prev;
      safeWriteStorage(storage, BG_STORAGE_KEY, next ? '1' : '0');
      return next;
    }),
    playWorkshopEntry: () => {
      if (isTrialPlay && trialSandbox?.source === 'cooperative-publication') {
        setOpenPopover(null);
        setPlayInspectOpen(false);
        setWorkshopLoopNotice('');
        openNavigationDrawer('workshop');
        enterLegacyWorkshop();
      } else openWorkshopForWork(activePlayWork, true);
    },
    closePlayInspect: () => setPlayInspectOpen(false),
    setWorksGroup: (group: string) => {
      if ((group !== 'recent' && group !== 'system') || group === worksGroupBy) return;
      setWorksGroupBy(group);
      setWorksHighlightCategory('all');
      setWorksExpandedKey(null);
    },
    setWorksFormation: (formation: string) => {
      if ((formation !== 'grid' && formation !== 'cylinder') || formation === worksFormation) return;
      setWorksFormation(formation);
      setWorksExpandedKey(null);
    },
    worksZoomOut: () => worksMotionRef.current?.adjustZoom(-1),
    worksZoomIn: () => worksMotionRef.current?.adjustZoom(1),
    worksCameraReset: () => worksMotionRef.current?.resetCamera(),
    collapseExpandedCard: () => setWorksExpandedKey(null),
    closeQuickFind: () => setQuickFindOpen(false),
    openImportPreview,
    closeImportPreview: () => { if (importDialogRef.current?.open) importDialogRef.current.close(); },
    chooseImportRuntime: (page: string) => {
      if (page === '' || Object.hasOwn(WORKSHOP_PAGE_TO_RUNTIME, page)) { setImportRuntimePage(page); clearManagerFailure(); }
    },
    openImportManager: () => { if (!storyCapturePendingRef.current&&importDialogRef.current?.open) void openNativeManagement(importRuntimeId, 'works', importTriggerRef.current); },
    assetWorkbenchOpen,
    managerOpen: Boolean(manager),
    enterWorksSelection: () => {
      setWorksExpandedKey(null);
      selectionToolbarFocus.current = true;
      setWorksPicked(new Set());
    },
    exitWorksSelection: () => { selectionToolbarFocus.current = true; setWorksPicked(null); },
    onDraftInput: (value: string) => controller.setDraft(value),
    onDraftKeyDown: (event: KeyboardEvent) => {
      if (event.key !== 'Enter' || event.shiftKey || inputComposing.current
        || event.isComposing || (event as any).keyCode === 229) return;
      event.preventDefault();
      if (event.repeat) return;
      handleSendDraft('enter');
    },
    onWorksSearchInput: (value: string) => {
      if (value === worksSearch) return;
      refocusSearchedDeck.current = true;
      setWorksExpandedKey(null);
      setWorksSearch(value);
    },
    onQuickFindInput: (value: string) => setQuickFindQuery(value),
    onQuickFindKeyDown: (event: KeyboardEvent) => {
      if (event.key === 'Enter' && !event.isComposing && event.keyCode !== 229 && quickFindMatches[0]) {
        event.preventDefault();
        pickQuickFindWork(quickFindMatches[0]);
      }
    },
    onPlayScroll: handlePlayScroll,
    onWorksStep: (delta: number) => {
      if (expandedWork && controller.getSnapshot().playOperation) return false;
      const key = worksMotionRef.current?.step(delta, expandedWork ? workKey(expandedWork) : visibleWorksFocusKey);
      if (!key) return false;
      const next = workByKey.get(key);
      if (expandedWork && next) {
        const host = frozenHostRef.current;
        const panel = host?.querySelector('#works-inspect-panel');
        if (panel?.contains(host?.ownerDocument.activeElement ?? null)) {
          worksViewportRef.current?.focus({ preventScroll: true });
        }
        openWorkInspect(next);
      } else setWorksFocusedKey(key);
      return true;
    },
    onWorksScroll: (scrollTop: number) => {
      if (worksFormation === 'grid') setGridScrollY(scrollTop);
    },
  };

  // Instantiate verbatim frozen-source/index.html ONCE and adopt React dynamic slots into it
  useLayoutEffect(() => {
    const host = frozenHostRef.current;
    const staging = stagingRef.current;
    if (!host || !staging) return;

    host.innerHTML = odSourceHtml.bodyHtml;

    // Bind non-demo inline mascot assets
    const brandImg = host.querySelector('#brand-mascot-badge') as HTMLImageElement | null;
    if (brandImg) {
      brandImg.src = MASCOT_ASSETS.brand.src;
      brandImg.width = MASCOT_ASSETS.brand.width;
      brandImg.height = MASCOT_ASSETS.brand.height;
      brandImg.alt = MASCOT_ASSETS.brand.alt;
    }
    const emptyImg = host.querySelector('#works-empty-state img.mascot-empty-art') as HTMLImageElement | null;
    if (emptyImg) {
      emptyImg.src = MASCOT_ASSETS.emptyBag.src;
      emptyImg.width = MASCOT_ASSETS.emptyBag.width;
      emptyImg.height = MASCOT_ASSETS.emptyBag.height;
      emptyImg.alt = MASCOT_ASSETS.emptyBag.alt;
    }
    const emptyTitle = host.querySelector<HTMLElement>('#works-empty-state .mascot-empty-title');
    if (emptyTitle) {
      emptyTitle.dataset.filteredTitle = emptyTitle.textContent ?? '';
      emptyTitle.setAttribute('role', 'status');
    }

    // Configure real frozen DOM landmarks & honest unavailable markers
    const streamScroll = host.querySelector('#story-stream-scroll') as HTMLDivElement | null;
    if (streamScroll) {
      streamScroll.setAttribute('role', 'log');
      streamScroll.setAttribute('aria-label', '会话消息');
      streamScroll.setAttribute('aria-live', 'polite');
      streamScroll.setAttribute('aria-relevant', 'additions text');
    }
    const worksGridStage = host.querySelector('#works-grid-stage') as HTMLElement | null;
    if (worksGridStage) worksGridStage.hidden = true;

    // Keep the actual OpenDesign header; operational controls live in the original system row.
    const extHeader = host.querySelector('#view-extensions > .section-header') as HTMLElement | null;
    if (extHeader) extHeader.hidden = false;

    for (const tool of islandToolIds) host.querySelector(`[data-pop="${tool}"]`)?.setAttribute('aria-controls', 'popover-island-tool');
    const importSelect = host.querySelector<HTMLSelectElement>('#import-card-sys');
    const importLabel = host.querySelector('label[for="import-card-sys"]');
    if (importLabel) importLabel.textContent = '目标运行系统';
    if (importSelect) {
      const placeholder = host.ownerDocument.createElement('option');
      placeholder.value = '';
      placeholder.textContent = runtimeProfile === 'three-runtime-02' ? '选择目标底座（通用 JSON / PNG）' : '选择底座查看状态';
      if (runtimeProfile === 'three-runtime-02') {
        const notice = host.ownerDocument.createElement('p');
        notice.className = 'od-import-mapping-note'; notice.setAttribute('role', 'status');
        notice.textContent = '选择运行系统后导入 JSON / PNG / CHARX；导入回执列出需要适配的事项，原件由宿主保留。';
        importSelect.parentElement?.append(notice);
      }
      importSelect.prepend(placeholder);
      importSelect.value = '';
      importSelect.setAttribute('aria-describedby', 'import-availability');
    }
    const importDialog = host.querySelector<HTMLDialogElement>('#dialog-import-card');
    importDialogRef.current = importDialog;
    const onImportTarget = () => { if (importSelect) handlersRef.current.chooseImportRuntime(importSelect.value); };
    const onImportClose = () => {
      const trigger = importTriggerRef.current;
      importTriggerRef.current = null;
      if (trigger?.isConnected && !trigger.closest('[hidden]')) trigger.focus({ preventScroll: true });
    };
    importSelect?.addEventListener('change', onImportTarget);
    importDialog?.addEventListener('close', onImportClose);

    // Bind Play & Gallery DOM refs directly onto frozen HTML elements
    (messagesElement as any).current = streamScroll;
    (inputElement as any).current = host.querySelector('#island-textarea');
    (stageElement as any).current = host.querySelector('#view-play .play-stage-body');
    worksViewportRef.current = host.querySelector('#works-3d-viewport');
    worksScrollBodyRef.current = host.querySelector('#works-scroll-body');
    quickFindDialogRef.current = host.querySelector('#dialog-quick-find');
    quickFindInputRef.current = host.querySelector('#quick-find-input');

    // Adopt React dynamic slots into exact frozen HTML containers
    const adopted: HTMLElement[] = [];
    const adoptInto = (slotEl: HTMLElement | null, selector: string, mode: 'replace' | 'prepend' | 'append' | 'before' = 'replace') => {
      const target = host.querySelector(selector);
      if (!slotEl || !target) return;
      if (mode === 'replace') {
        target.textContent = '';
        target.appendChild(slotEl);
      } else if (mode === 'prepend') {
        target.insertBefore(slotEl, target.firstChild);
      } else if (mode === 'append') {
        target.appendChild(slotEl);
      } else if (mode === 'before') {
        target.parentNode?.insertBefore(slotEl, target);
      }
      adopted.push(slotEl);
    };

    adoptInto(slotNativeManagementRef.current, '.app-main', 'prepend');
    adoptInto(slotGeneralAgentRef.current, '#view-agent', 'replace');
    adoptInto(slotRecentWorksRef.current, '#sidebar-recent-works', 'replace');
    adoptInto(slotStoryCapsuleRef.current, '#btn-story-capsule', 'replace');
    adoptInto(slotStoryPopoverRef.current, '#popover-story-switcher', 'replace');
    adoptInto(slotIslandToolPopoverRef.current, '#popover-island-tool', 'replace');
    adoptInto(slotModelQuickPopoverRef.current, '#popover-model-quick', 'replace');
    adoptInto(slotPlayTopbarExtraRef.current, '#view-play .play-topbar .topbar-right', 'prepend');
    adoptInto(slotPlayBreadcrumbRef.current, '#view-play .play-topbar', 'before');
    adoptInto(slotPlayContentHeadingRef.current, '#view-play .play-stage-body', 'before');
    adoptInto(slotFloorIndexRef.current, '#play-floor-index', 'replace');
    adoptInto(slotStoryStreamInnerRef.current, '#story-stream-inner', 'replace');
    adoptInto(slotPlayStageOverlaysRef.current, '#view-play .play-stage-body', 'append');
    adoptInto(slotIslandExtrasRef.current, '#island-textarea', 'before');
    adoptInto(slotPlayInspectRef.current, '#play-inspect-panel', 'replace');
    adoptInto(slotWorksCategoryPillsRef.current, '#works-category-pills', 'replace');
    adoptInto(slotWorksErrorStripRef.current, '#works-scroll-body', 'before');
    adoptInto(slotWorksWorldRef.current, '#works-3d-world', 'replace');
    adoptInto(slotWorksInspectRef.current, '#works-inspect-panel', 'replace');
    adoptInto(slotImportPreflightRef.current, '#import-preflight-summary', 'replace');
    adoptInto(slotWorkshopSubtabsRef.current, '#workshop-subtabs', 'replace');
    adoptInto(slotWorkshopRailRef.current, '#workshop-card-rail', 'replace');
    adoptInto(slotWorkshopContentRef.current, '#workshop-tab-content', 'replace');
    adoptInto(slotMemoryTabsRef.current, '#memory-subtabs', 'replace');
    adoptInto(slotMemorySystemsRef.current, '#memory-system-pills', 'replace');
    adoptInto(slotMemoryContentRef.current, '#memory-tab-content', 'replace');
    adoptInto(slotExtensionsContentRef.current, '#extensions-tab-content', 'replace');
    adoptInto(slotExtensionsSubtabsRef.current, '#extensions-subtabs', 'replace');
    adoptInto(slotSettingsSubtabsRef.current, '#settings-subtabs', 'replace');
    adoptInto(slotSettingsContentRef.current, '#settings-tab-content', 'replace');
    adoptInto(slotQuickFindResultsRef.current, '#quick-find-results', 'replace');
    adoptInto(slotToastRegionRef.current, '#toast-region', 'replace');

    // Match the original button's deferred click with the action shown when pressed.
    const primary = host.querySelector<HTMLButtonElement>('#btn-send-msg');
    type Press = typeof visiblePrimaryActionRef.current | undefined;
    let pointerPress: Press, spacePress: Press;
    const primaryPointerDown = (event: PointerEvent) => {
      if (event.isPrimary && event.button === 0) pointerPress = visiblePrimaryActionRef.current;
    };
    const primaryPointerCancel = (event: PointerEvent) => { if (event.isPrimary) pointerPress = undefined; };
    const primaryKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Enter' && event.repeat) event.preventDefault();
      else if (event.key === ' ' && !event.repeat) spacePress = visiblePrimaryActionRef.current;
    };
    const primaryBlur = () => { spacePress = undefined; };
    primary?.addEventListener('pointerdown', primaryPointerDown);
    primary?.addEventListener('pointercancel', primaryPointerCancel);
    primary?.addEventListener('keydown', primaryKeyDown);
    primary?.addEventListener('blur', primaryBlur);

    // Delegated click handler for all static frozen HTML buttons
    const onHostClick = (event: MouseEvent) => {
      const h = handlersRef.current;
      if(h.assetWorkbenchOpen&&!(event.target as Element|null)?.closest('[data-region="od-native-assets"]'))return;
      const clicked = event.target as Element | null;
      const navigation = clicked?.closest('.nav-btn[data-nav], [data-action="toggle-sidebar"], [data-action="toggle-mobile-more"], [data-action="close-mobile-more"], [data-action="select-ext-page"], [data-action="select-settings-page"]');
      if (h.managerOpen && !navigation && !clicked?.closest('[data-region="od-native-manager"], [data-region="od-native-management-status"]')) return;
      // OpenDesign's tap-to-reveal: same original message classes and control exclusion, scoped to our reading rail.
      const message = clicked?.closest('.mrp-message[data-message-id]');
      if (!message || !slotStoryStreamInnerRef.current?.contains(message)) clearMessageActions();
      else if (!clicked?.closest('button, a, input, textarea, select, iframe')) {
        const wasActive = message === revealedMessageActions.current;
        clearMessageActions();
        if (!wasActive && message.querySelector('.msg-outer-bar')) {
          message.classList.add('is-touch-active');
          revealedMessageActions.current = message;
        }
      }
      const target = clicked?.closest('[data-action], .nav-btn[data-nav]');
      const insidePopover = clicked?.closest('#popover-story-switcher, #popover-island-tool, #popover-model-quick');
      if (!insidePopover && target?.getAttribute('data-action') !== 'toggle-popover') h.closePlayPopover();
      if (!target) return;
      if (primary && target === primary) {
        const pressed = event.detail > 0 ? pointerPress : spacePress;
        pointerPress = spacePress = undefined;
        const command = visiblePrimaryActionRef.current;
        if (!primary.disabled && command && (pressed === undefined || pressed === command)) command.invoke('click');
        return;
      }
      if ((target as HTMLButtonElement).disabled) return;
      if (target.classList.contains('nav-btn') && target.hasAttribute('data-nav')) {
        const navTarget = target.getAttribute('data-nav');
        if (navTarget) h.navigateTo(navTarget);
        return;
      }
      const action = target.getAttribute('data-action');
      switch (action) {
        case 'toggle-sidebar': h.toggleSidebar(); break;
        case 'select-workshop-page': h.selectWorkshopPage(target.getAttribute('data-page') ?? ''); break;
        case 'select-ext-page': h.selectExtPage(target.getAttribute('data-page') ?? ''); break;
        case 'set-ext-share-group': h.setExtShareGroup(target.getAttribute('data-group') ?? ''); break;
        case 'set-ext-share-formation': h.setExtShareFormation(target.getAttribute('data-formation') ?? ''); break;
        case 'set-ext-plugin-cat': h.setExtPluginCategory(target.getAttribute('data-cat') ?? ''); break;
        case 'select-settings-page': h.selectSettingsPage(target.getAttribute('data-page') ?? ''); break;
        case 'set-theme':
        case 'set-font-size':
        case 'pick-custom-bg':
        case 'clear-custom-bg': h.appearanceAction(action, target); break;
        case 'toggle-mobile-more': h.toggleMobileMore(); break;
        case 'close-mobile-more': h.closeMobileMore(); break;
        case 'toggle-mobile-nav': h.toggleMobileNav(); break;
        case 'navigate-agent': h.navigateTo('agent'); break;
        case 'toggle-popover': {
          const pop = target.getAttribute('data-pop');
          if (pop === 'story') h.toggleStoryPopover();
          else if (pop) h.toggleIslandPopover(pop);
          break;
        }
        case 'toggle-play-bg': h.togglePlayBg(); break;
        case 'toggle-card-ui': h.toggleCardUi(); break;
        case 'play-workshop-entry': h.playWorkshopEntry(); break;
        case 'close-play-inspect': h.closePlayInspect(); break;
        case 'set-works-group': h.setWorksGroup(target.getAttribute('data-group') ?? ''); break;
        case 'set-works-formation': h.setWorksFormation(target.getAttribute('data-formation') ?? ''); break;
        case 'works-zoom-out': h.worksZoomOut(); break;
        case 'works-zoom-in': h.worksZoomIn(); break;
        case 'works-camera-reset': h.worksCameraReset(); break;
        case 'collapse-expanded-card': h.collapseExpandedCard(); break;
        case 'open-import-modal': h.openImportPreview(target); break;
        case 'confirm-quick-import': h.openImportManager(); break;
        case 'toggle-works-select': h.enterWorksSelection(); break;
        case 'exit-works-select': h.exitWorksSelection(); break;
        case 'close-modal':
          if (target.getAttribute('data-modal-id') === 'dialog-quick-find') h.closeQuickFind();
          else if (target.getAttribute('data-modal-id') === 'dialog-import-card') h.closeImportPreview();
          break;
        default: break;
      }
    };
    host.addEventListener('click', onHostClick);

    // Direct element listeners on frozen inputs / scroll containers / dialog
    const textarea = host.querySelector('#island-textarea') as HTMLTextAreaElement | null;
    const onTextareaInput = () => { if (textarea) handlersRef.current.onDraftInput(textarea.value); };
    const onTextareaKeyDown = (e: KeyboardEvent) => handlersRef.current.onDraftKeyDown(e);
    const onCompStart = () => { inputComposing.current = true; };
    const onCompEnd = () => { inputComposing.current = false; };
    textarea?.addEventListener('input', onTextareaInput);
    textarea?.addEventListener('keydown', onTextareaKeyDown);
    textarea?.addEventListener('compositionstart', onCompStart);
    textarea?.addEventListener('compositionend', onCompEnd);

    // The 4px handle is the only affordance for the collapsed phone bar: tap toggles,
    // a short upward/downward flick opens/closes it. A swipe suppresses its trailing click.
    const mobileNavHandle = host.querySelector<HTMLElement>('#mobile-nav-handle');
    let handleTouchStartY: number | null = null;
    let handleSwipeSuppressClick = false;
    const onHandleTouchStart = (event: TouchEvent) => {
      handleTouchStartY = event.touches[0]?.clientY ?? null;
      handleSwipeSuppressClick = false;
    };
    const onHandleTouchEnd = (event: TouchEvent) => {
      if (handleTouchStartY === null) return;
      const endY = event.changedTouches[0]?.clientY ?? handleTouchStartY;
      const delta = endY - handleTouchStartY;
      handleTouchStartY = null;
      if (Math.abs(delta) < 16) return;
      handleSwipeSuppressClick = true;
      handlersRef.current.setMobileNavExpanded?.(delta < 0);
    };
    const onHandleClickCapture = (event: Event) => {
      if (!handleSwipeSuppressClick) return;
      handleSwipeSuppressClick = false;
      event.stopPropagation();
    };
    mobileNavHandle?.addEventListener('touchstart', onHandleTouchStart, { passive: true });
    mobileNavHandle?.addEventListener('touchend', onHandleTouchEnd, { passive: true });
    mobileNavHandle?.addEventListener('click', onHandleClickCapture, true);

    const worksSearchInput = host.querySelector('#works-search-input') as HTMLInputElement | null;
    const onWorksSearchInput = () => { if (worksSearchInput) handlersRef.current.onWorksSearchInput(worksSearchInput.value); };
    worksSearchInput?.addEventListener('input', onWorksSearchInput);

    const qfInput = host.querySelector('#quick-find-input') as HTMLInputElement | null;
    const onQfInput = () => { if (qfInput) handlersRef.current.onQuickFindInput(qfInput.value); };
    const onQfKeyDown = (e: KeyboardEvent) => handlersRef.current.onQuickFindKeyDown(e);
    qfInput?.addEventListener('input', onQfInput);
    qfInput?.addEventListener('keydown', onQfKeyDown);

    const qfDialog = host.querySelector('#dialog-quick-find') as HTMLDialogElement | null;
    const onQfClose = () => handlersRef.current.closeQuickFind();
    qfDialog?.addEventListener('close', onQfClose);

    const onStreamScroll = (e: Event) => handlersRef.current.onPlayScroll({ currentTarget: streamScroll, target: e.target });
    streamScroll?.addEventListener('scroll', onStreamScroll, { passive: true });

    const worksScroll = host.querySelector('#works-scroll-body') as HTMLDivElement | null;
    const onWorksScroll = () => { if (worksScroll) handlersRef.current.onWorksScroll(worksScroll.scrollTop); };
    worksScroll?.addEventListener('scroll', onWorksScroll, { passive: true });

    const playAmbient = host.querySelector('#play-ambient');
    const onPlayAmbientErr = (event: Event) => {
      const image = event.target as HTMLImageElement;
      if (image.id !== 'play-ambient-img') return;
      const failed = image.getAttribute('src');
      if (failed) setFailedPlayCover({ url: failed, read: playCoverRead.current });
    };
    playAmbient?.addEventListener('error', onPlayAmbientErr, true);

    const worksAmbient = host.querySelector('#works-ambient');
    const onWorksAmbientErr = (event: Event) => {
      const image = event.target as HTMLImageElement;
      if (image.id !== 'works-ambient-img') return;
      const failed = image.getAttribute('src');
      if (failed) setFailedWorksCover({ url: failed, read: worksCoverRead.current });
    };
    worksAmbient?.addEventListener('error', onWorksAmbientErr, true);

    const stopDrawerMeasurement = observeMobileNavigationDrawer(host);
    const stopMobileViewport = installMobileViewport(host);
    setFrozenMounted(true);

    return () => {
      stopMobileViewport();
      stopDrawerMeasurement();
      setFrozenMounted(false);
      visiblePrimaryActionRef.current = null;
      host.removeEventListener('click', onHostClick);
      primary?.removeEventListener('pointerdown', primaryPointerDown);
      primary?.removeEventListener('pointercancel', primaryPointerCancel);
      primary?.removeEventListener('keydown', primaryKeyDown);
      primary?.removeEventListener('blur', primaryBlur);
      textarea?.removeEventListener('input', onTextareaInput);
      textarea?.removeEventListener('keydown', onTextareaKeyDown);
      textarea?.removeEventListener('compositionstart', onCompStart);
      textarea?.removeEventListener('compositionend', onCompEnd);
      mobileNavHandle?.removeEventListener('touchstart', onHandleTouchStart);
      mobileNavHandle?.removeEventListener('touchend', onHandleTouchEnd);
      mobileNavHandle?.removeEventListener('click', onHandleClickCapture, true);
      worksSearchInput?.removeEventListener('input', onWorksSearchInput);
      qfInput?.removeEventListener('input', onQfInput);
      qfInput?.removeEventListener('keydown', onQfKeyDown);
      qfDialog?.removeEventListener('close', onQfClose);
      importSelect?.removeEventListener('change', onImportTarget);
      importDialog?.removeEventListener('close', onImportClose);
      importDialogRef.current = null;
      importTriggerRef.current = null;
      streamScroll?.removeEventListener('scroll', onStreamScroll);
      worksScroll?.removeEventListener('scroll', onWorksScroll);
      playAmbient?.removeEventListener('error', onPlayAmbientErr, true);
      worksAmbient?.removeEventListener('error', onWorksAmbientErr, true);
      (messagesElement as any).current = null;
      (inputElement as any).current = null;
      (stageElement as any).current = null;
      worksViewportRef.current = null;
      worksScrollBodyRef.current = null;
      quickFindDialogRef.current = null;
      quickFindInputRef.current = null;
      for (const node of adopted) {
        if (node.parentNode) staging.appendChild(node);
      }
      host.innerHTML = '';
    };
  }, []);

  // One owner of the existing spatial card-slot DOM. No per-frame React state,
  // backend read, game action or author Frame mutation.
  useLayoutEffect(() => {
    if (!frozenMounted) return;
    const host = frozenHostRef.current;
    const viewport = host?.querySelector('#works-3d-viewport');
    const world = host?.querySelector('#works-3d-world');
    const inspectPanel = host?.querySelector('#works-inspect-panel');
    if (!host || !viewport || !world) return;
    viewport.setAttribute('aria-keyshortcuts', 'ArrowLeft ArrowRight');
    const motion = createWorksSpatialMotion({ host, viewport, world, inspectPanel,
      onFocus: (key: string) => setWorksFocusedKey(key),
      onCollapse: () => setWorksExpandedKey(null),
      onCamera: ({ orbit, zoom }: any) => { setCylinderOrbitPos(orbit); setCylinderZoom(zoom); },
      onLongPress: (key: string) => {
        setWorksExpandedKey(null);
        setWorksPicked(new Set([key]));
        showToast('已进入多选模式，点击卡片可继续勾选');
      },
    });
    worksMotionRef.current = motion;
    return () => { motion.dispose(); worksMotionRef.current = null; };
  }, [frozenMounted, showToast]);

  useLayoutEffect(() => {
    const inWorks = nav === 'works';
    const snapToFocus = refocusSearchedDeck.current;
    refocusSearchedDeck.current = false;
    worksMotionRef.current?.update({ inWorks, active: inWorks && visible, formation: worksFormation,
      items: filteredWorks.map((work: any, idx: number) => {
        const key = workKey(work);
        return { key, ...(cylinderCardMeta.get(key) ?? { groupIdx: 0, slotIdx: idx, slotsPerOrbit: Math.max(4, filteredWorks.length) }) };
      }), totalGroups: worksGroups.length, hasCategoryFocus: worksGroupBy === 'system' && worksHighlightCategory !== 'all',
      focusedKey: visibleWorksFocusKey, expandedKey: expandedWork ? worksExpandedKey : null, selectMode,
      orbit: cylinderOrbitPos, zoom: cylinderZoom, scrollY: gridScrollY, vw: viewportBox.width, vh: viewportBox.height,
    }, { snapToFocus });
    if (worksExpandedKey && (!inWorks || !expandedWork)) setWorksExpandedKey(null);
    if (inWorks && worksFocusedKey !== visibleWorksFocusKey) setWorksFocusedKey(visibleWorksFocusKey);
  }, [frozenMounted, nav, visible, worksSearch, worksFormation, filteredWorks, cylinderCardMeta, worksGroups.length,
    worksGroupBy, worksHighlightCategory, worksFocusedKey, visibleWorksFocusKey, worksExpandedKey, expandedWork,
    cylinderOrbitPos, cylinderZoom, gridScrollY, viewportBox, selectMode]);

  // Synchronize live reactive state onto frozen HTML shell attributes & text
  useLayoutEffect(() => {
    if (!frozenMounted) return;
    const host = frozenHostRef.current;
    if (!host) return;

    const appShell = host.querySelector('#app-shell');
    if (appShell) {
      appShell.classList.toggle('is-sidebar-collapsed', sidebarCollapsed);
      // Mobile-only in CSS: play starts folded to the 4px handle; other pages keep the bar
      // resident and never show the handle.
      appShell.classList.toggle('is-mobile-nav-play', nav === 'play');
      appShell.classList.toggle('is-mobile-nav-collapsed', nav === 'play' && !mobileNavExpanded);
      appShell.setAttribute('aria-busy', String(operating));
    }
    const mobileNavHandle = host.querySelector<HTMLElement>('#mobile-nav-handle');
    if (mobileNavHandle) {
      mobileNavHandle.setAttribute('aria-expanded', String(mobileNavExpanded));
      const label = mobileNavExpanded ? '收起底部导航' : '展开底部导航';
      mobileNavHandle.setAttribute('aria-label', label);
      mobileNavHandle.setAttribute('title', label);
    }

    // Primary navigation buttons & accordion drawers
    host.querySelectorAll<HTMLElement>('.nav-btn[data-nav]').forEach(btn => {
      const target = btn.getAttribute('data-nav');
      if (target === 'agent') btn.hidden = !agentStore.get('general').ready();
      if (target === nav) btn.setAttribute('aria-current', 'page');
      else btn.removeAttribute('aria-current');
      if (btn.classList.contains('nav-btn--accordion')) {
        btn.setAttribute('aria-expanded', String(!!openDrawers[target as keyof typeof openDrawers] && !sidebarCollapsed));
      }
    });
    host.querySelectorAll<HTMLElement>('.nav-drawer[data-drawer]').forEach(drawer => {
      const key = drawer.getAttribute('data-drawer') as keyof typeof openDrawers;
      drawer.hidden = !openDrawers[key] || sidebarCollapsed;
    });
    host.querySelectorAll<HTMLButtonElement>('[data-action="select-workshop-page"]').forEach(btn => {
      const page = btn.getAttribute('data-page') ?? '';
      if (page === 'import') {
        btn.hidden = !ecosystem?.cardImport && !emptyCatalogCanImport;
        btn.disabled = operating || workshopLoopBusy || currentAuthorPending || !ecosystem?.cardImport && !emptyCatalogCanImport;
        btn.title = btn.disabled ? '通用导入服务尚未连接或当前操作尚未完成' : '导入 PNG / JSON / CHARX；原卡身份保持';
        btn.classList.remove('is-active'); btn.removeAttribute('aria-current'); return;
      }
      if (page === 'convert') { btn.hidden = true; btn.disabled = true; return; }
      const mapped = page === 'dsh' ? state.runtimeIds.find(id => ['agent-tavern','agent-tavern-runtime'].includes(id)) ?? WORKSHOP_PAGE_TO_RUNTIME[page]
        : WORKSHOP_PAGE_TO_RUNTIME[page];
      // 这五类新供件属于 Living-World；只读能力公告，不以选卡或HTTP探测判定系统入口。
      const declaredHome = mapped === 'cooperative-rp-runtime' && (typeof workshopHome?.createHost?.generate === 'function'
        || ['editHostFor', 'allInquiryHostFor', 'automaticHostFor'].some(method => typeof workshopHome?.[method] === 'function')
        || typeof workshopHome?.importHost?.importCard === 'function');
      const authorAvailable = declaredHome || (mapped === 'cooperative-rp-runtime' ? Boolean(cooperativeAuthorService)
        : Boolean(creatorWorkbench?.supportsRuntime?.(mapped) || nativeCardEditing?.service?.supportsRuntime?.(mapped, 'card')));
      btn.disabled = !agentRuntimeIds.includes(mapped) || !state.runtimeIds.includes(mapped) || !authorAvailable;
      btn.hidden = btn.disabled;
      btn.title = !state.runtimeIds.includes(mapped) ? `${runtimeLabel(mapped)} 未登记到本实例`
        : !agentRuntimeIds.includes(mapped) ? `${runtimeLabel(mapped)} 缺少系统工坊入口`
          : !authorAvailable ? `${runtimeLabel(mapped)} 缺少建卡、分级改卡、全询问、全自动或导入服务` : '';
      const selected = nav === 'workshop' && (converting ? page === 'convert' : mapped === activeWorkshopRuntime);
      btn.classList.toggle('is-active', selected);
      if (selected) btn.setAttribute('aria-current', 'page');
      else btn.removeAttribute('aria-current');
    });
    host.querySelectorAll<HTMLElement>('[data-action="open-import-modal"]').forEach(btn => {
      btn.hidden = !ecosystem?.cardImport && !emptyCatalogCanImport;
    });
    host.querySelectorAll<HTMLElement>('[data-action="select-ext-page"]').forEach(btn => {
      btn.hidden = btn.getAttribute('data-page') !== 'systems';
      btn.classList.toggle('is-active', nav === 'extensions' && btn.getAttribute('data-page') === extPage);
    });
    host.querySelectorAll<HTMLElement>('[data-action="select-settings-page"]').forEach(btn => {
      btn.hidden = btn.getAttribute('data-page') === 'media'
        || btn.getAttribute('data-page') === 'backup' && !dataRecovery && !installationRollback && !ecosystem?.portableBackup;
      btn.classList.toggle('is-active', nav === 'settings' && btn.getAttribute('data-page') === settingsPage);
    });

    // Mobile more sheet
    const mobileBtn = host.querySelector('#mobile-more-btn');
    mobileBtn?.setAttribute('aria-expanded', String(mobileMoreOpen));
    const mobileBackdrop = host.querySelector('#mobile-more-backdrop') as HTMLElement | null;
    if (mobileBackdrop) mobileBackdrop.hidden = !mobileMoreOpen;
    const mobileSheet = host.querySelector('#mobile-more-sheet') as HTMLElement | null;
    if (mobileSheet) mobileSheet.hidden = !mobileMoreOpen;
    host.querySelectorAll<HTMLElement>('[data-action="navigate-agent"]').forEach(btn => {
      btn.hidden = !agentStore.get('general').ready();
    });

    // Sidebar runtime summary
    const runtimeSummary = host.querySelector('#sidebar-runtime-summary');
    if (runtimeSummary) {
      runtimeSummary.textContent = `已就绪底座 ${readyRuntimeCount}/${state.runtimeIds.length}`;
    }

    // View panel visibility (all 6 stay mounted so author iframes never reset!)
    const viewMap: Record<string, string> = {
      agent: '#view-agent',
      play: '#view-play',
      memory: '#view-memory',
      works: '#view-works',
      workshop: '#view-workshop',
      extensions: '#view-extensions',
      settings: '#view-settings',
    };
    for (const [key, sel] of Object.entries(viewMap)) {
      const panel = host.querySelector(sel) as HTMLElement | null;
      if (panel) panel.hidden = nav !== key;
    }

    // Play stage & ambient backdrop
    const playStage = host.querySelector('#view-play .play-stage');
    playStage?.classList.toggle('has-execution-takeover', Boolean(executionTakeover));
    const playStageBody = host.querySelector('#view-play .play-stage-body');
    if (playStageBody) {
      playStageBody.classList.toggle('has-layers', Boolean(play?.layers?.length));
      playStageBody.classList.toggle('is-execution-takeover', Boolean(executionTakeover));
    }
    const playAmbient = host.querySelector('#play-ambient') as HTMLElement | null;
    const requestedCover = activePlayWork?.coverUrl;
    const coverRead = coverReads.get(requestedCover);
    playCoverRead.current = coverRead;
    const coverFailed = failedPlayCover !== null && failedPlayCover.url === requestedCover && failedPlayCover.read === coverRead;
    const showPlayBg = playCoverBgEnabled && typeof requestedCover === 'string' && !!requestedCover.trim() && !coverFailed;
    if (playAmbient) playAmbient.classList.toggle('is-off', !showPlayBg);
    syncAmbientCover(playAmbient, { id: 'play-ambient-img', url: requestedCover, visible: showPlayBg,
      // 同封面开关仍由原容器淡出，不提前拆掉有效图片。
      retainHiddenCover: !coverFailed });

    // Play topbar buttons & story popover
    const capsuleBtn = host.querySelector('#btn-story-capsule');
    capsuleBtn?.setAttribute('aria-expanded', String(openPopover === 'story'));
    const storyPop = host.querySelector('#popover-story-switcher') as HTMLElement | null;
    if (storyPop) storyPop.hidden = openPopover !== 'story';

    const bgBtn = host.querySelector('#btn-toggle-play-bg');
    if (bgBtn) {
      bgBtn.classList.toggle('is-active', playCoverBgEnabled);
      bgBtn.setAttribute('aria-pressed', String(playCoverBgEnabled));
      const label = playCoverBgEnabled ? '隐藏封面背景' : '显示封面背景';
      bgBtn.setAttribute('aria-label', label);
      bgBtn.setAttribute('title', label);
    }
    const wsBtn = host.querySelector('#btn-play-workshop-entry');
    if (wsBtn) {
      wsBtn.classList.toggle('is-sandbox', isTrialPlay);
      const label = isTrialPlay ? '当前为工坊试玩沙箱，点击返回工坊'
        : activePlayWork ? `在工坊定位《${activePlayWork.title}》` : '前往创作工坊';
      wsBtn.setAttribute('aria-label', label);
      wsBtn.setAttribute('title', label);
    }
    const fullBtn = host.querySelector('#btn-fullscreen-immersion');
    fullBtn?.classList.toggle('is-active', sidebarCollapsed);

    // Play stream container takeover & visibility
    const streamScroll = host.querySelector('#story-stream-scroll') as HTMLElement | null;
    if (streamScroll) {
      streamScroll.hidden = Boolean(presentationVisible && !executionTakeover);
      if (takeover) {
        streamScroll.setAttribute('aria-hidden', 'true');
        streamScroll.setAttribute('inert', '');
        streamScroll.style.visibility = 'hidden';
      } else {
        streamScroll.removeAttribute('aria-hidden');
        streamScroll.removeAttribute('inert');
        streamScroll.style.visibility = '';
      }
    }

    // Play input island textarea, model pill & send/stop button
    const textarea = host.querySelector('#island-textarea') as HTMLTextAreaElement | null;
    if (textarea) {
      textarea.hidden = Boolean(play && !playMethodAvailable('playSubmit'));
      textarea.disabled = !play;
      textarea.setAttribute('aria-describedby', 'play-composer-help play-composer-count');
      textarea.placeholder = play
        ? '推进你的行动或回应角色话语（Enter 发送，Shift + Enter 换行）……'
        : '请先从作品库打开一个作品会话……';
      const nextVal = play ? state.draft : '';
      if (textarea.value !== nextVal) textarea.value = nextVal;
    }
    const modelPill = host.querySelector('#btn-model-pill') as HTMLButtonElement | null;
    if (modelPill) {
      modelPill.disabled = false;
      modelPill.removeAttribute('data-slice-unavailable');
      const expanded = nav === 'play' && openPopover === 'model' && !takeover;
      const previous = modelPill.getAttribute('aria-expanded');
      modelPill.setAttribute('aria-expanded', String(expanded));
      modelPill.title = '打开模型速览';
      const span = modelPill.querySelector('span');
      if (span) span.textContent = modelSettings ? '模型与密钥' : '模型设置';
      const arrow = modelPill.querySelector('svg');
      if (!arrow || previous !== String(expanded)) {
        arrow?.remove();
        modelPill.insertAdjacentHTML('beforeend', originalModelArrow[expanded ? 'open' : 'closed']);
      }
    }
    const modelQuick = host.querySelector<HTMLElement>('#popover-model-quick');
    if (modelQuick) modelQuick.hidden = nav !== 'play' || openPopover !== 'model' || Boolean(takeover);
    const islandTool = host.querySelector<HTMLElement>('#popover-island-tool');
    if (islandTool) islandTool.hidden = nav !== 'play' || !isIslandTool(openPopover) || Boolean(takeover);
    for (const tool of islandToolIds) host.querySelector(`[data-pop="${tool}"]`)?.setAttribute('aria-expanded', String(openPopover === tool && !islandTool?.hidden));
    syncOriginalPlayPrimaryIcon(host.querySelector('#btn-send-msg'), generating);
    const sendBtn = host.querySelector('#btn-send-msg') as HTMLButtonElement | null;
    let nextPrimary: typeof visiblePrimaryActionRef.current = null;
    if (sendBtn) {
      sendBtn.hidden = Boolean(play && !playMethodAvailable(generating ? 'playCancel' : 'playSubmit'));
      const span = sendBtn.querySelector('span');
      if (generating) {
        sendBtn.classList.add('is-streaming');
        sendBtn.disabled = cancelBusy || play?.generation.state !== 'running' || !playMethodAvailable('playCancel');
        if (span) span.textContent = play?.generation.state === 'cancelling' || cancelAwaitingRunId ? '正在中止…' : '中止';
        // Commit the intent with the actual button, not with a newer unpainted controller state.
        if (!cancelBusy && play?.generation.state === 'running' && playMethodAvailable('playCancel')) {
          nextPrimary = {
            key: JSON.stringify([play.runtimeId, play.workId, play.sessionId, 'cancel', play.generation.runId]),
            invoke: () => void handleCancelGeneration(play),
          };
        }
      } else {
        sendBtn.classList.remove('is-streaming');
        sendBtn.disabled = !canSubmit;
        if (span) span.textContent = accepting ? '正在接纳…' : state.playOperation === 'playSubmit' ? '发送中…' : '发送';
        if (canSubmit && play) {
          nextPrimary = {
            key: JSON.stringify([play.runtimeId, play.workId, play.sessionId, 'send']),
            invoke: gesture => {
              const current = controller.getSnapshot().play;
              if (!storyCapturePendingRef.current&&current?.runtimeId === play.runtimeId && current.workId === play.workId && current.sessionId === play.sessionId) {
                handleSendDraft(gesture);
              }
            },
          };
        }
      }
    }
    if (!playVisible || playInspectVisible) nextPrimary = null;
    const previousPrimary = visiblePrimaryActionRef.current;
    if (previousPrimary && nextPrimary && previousPrimary.key === nextPrimary.key) previousPrimary.invoke = nextPrimary.invoke;
    else visiblePrimaryActionRef.current = nextPrimary;

    // Play inspect panel
    const playScrim = host.querySelector('#play-inspect-scrim');
    playScrim?.classList.toggle('is-open', playInspectVisible);
    host.querySelector('#view-play > .play-stage')?.toggleAttribute('inert', playInspectVisible);
    const playInspectPanel = host.querySelector('#play-inspect-panel') as HTMLElement | null;
    if (playInspectPanel) {
      const wasOpen = !playInspectPanel.hidden;
      const doc = host.ownerDocument;
      const focused = doc.activeElement;
      const returnFocus = wasOpen && !playInspectVisible && playVisible && activePlayWork
        && (focused === doc.body || playInspectPanel.contains(focused));
      playInspectPanel.classList.toggle('is-open', playInspectVisible);
      playInspectPanel.hidden = !playInspectVisible;
      if (playInspectVisible && !wasOpen) {
        playInspectPanel.querySelector<HTMLElement>('[data-action="close-play-inspect"]')?.focus({ preventScroll: true });
      } else if (returnFocus) {
        host.querySelector<HTMLElement>('#btn-story-capsule')?.focus({ preventScroll: true });
      }
    }

    // Works ambient, filters, formation, 3D arena, inspect panel & empty state
    const worksAmbient = host.querySelector('#works-ambient') as HTMLElement | null;
    const worksCover = focusedWork?.coverUrl;
    worksCoverRead.current = focusedWork ?? undefined;
    const worksCoverFailed = failedWorksCover !== null && failedWorksCover.url === worksCover && failedWorksCover.read === worksCoverRead.current;
    const showWorksBg = typeof worksCover === 'string' && !!worksCover.trim() && !worksCoverFailed;
    if (worksAmbient) {
      worksAmbient.hidden = !showWorksBg;
      worksAmbient.classList.toggle('is-off', !showWorksBg);
    }
    syncAmbientCover(worksAmbient, { id: 'works-ambient-img', url: worksCover, visible: showWorksBg, width: 1536, height: 2048 });

    host.querySelectorAll('#view-works [data-action="set-works-group"]').forEach(btn => {
      const g = btn.getAttribute('data-group');
      const active = g === worksGroupBy;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
    host.querySelectorAll('#view-works [data-action="set-works-formation"]').forEach(btn => {
      const f = btn.getAttribute('data-formation');
      const active = f === worksFormation;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });

    const worksSearchInput = host.querySelector('#works-search-input') as HTMLInputElement | null;
    if (worksSearchInput && worksSearchInput.value !== worksSearch) worksSearchInput.value = worksSearch;

    const selectToggle = host.querySelector<HTMLButtonElement>('#btn-works-select-toggle');
    const batchBar = host.querySelector<HTMLElement>('#works-batch-bar');
    const batchCount = host.querySelector('#works-batch-count');
    if (selectToggle) {
      selectToggle.hidden = selectMode;
      selectToggle.setAttribute('aria-pressed', String(selectMode));
    }
    if (batchBar) batchBar.hidden = !selectMode;
    if (batchCount) {
      batchCount.textContent = `已选 ${pickedCount} 项`;
      batchCount.setAttribute('role', 'status');
    }
    if (selectionToolbarFocus.current && nav === 'works') {
      selectionToolbarFocus.current = false;
      (selectMode ? batchBar?.querySelector<HTMLElement>('[data-action="exit-works-select"]') : selectToggle)?.focus({ preventScroll: true });
    }
    const worksDateBox = host.querySelector<HTMLElement>('#works-date-box');
    if (worksDateBox) worksDateBox.hidden = worksGroupBy !== 'recent';
    const worksCatPills = host.querySelector('#works-category-pills') as HTMLElement | null;
    if (worksCatPills) worksCatPills.hidden = worksGroupBy !== 'system';

    const worksScroll = host.querySelector('#works-scroll-body');
    worksScroll?.classList.toggle('is-3d-mode', worksFormation !== 'grid');

    const worksArena = host.querySelector('#works-3d-arena') as HTMLElement | null;
    if (worksArena) {
      worksArena.hidden = filteredWorks.length === 0;
      worksArena.setAttribute('data-formation', worksFormation);
      worksArena.classList.toggle('has-expanded-card', Boolean(expandedWork));
      if (worksFormation === 'grid') worksArena.style.setProperty('--works-grid-scroll-h', worksGridScrollHeight);
      else worksArena.style.removeProperty('--works-grid-scroll-h');
    }

    const worksHud = host.querySelector('#works-3d-camera-hud') as HTMLElement | null;
    if (worksHud) worksHud.hidden = worksFormation !== 'cylinder';
    const zoomLabel = host.querySelector('#works-zoom-label');
    if (zoomLabel) zoomLabel.textContent = `${Math.round(cylinderZoom * 100)}%`;

    const worksScrim = host.querySelector('#works-inspect-scrim');
    worksScrim?.classList.toggle('is-open', Boolean(expandedWork));
    const worksEmpty = host.querySelector('#works-empty-state') as HTMLElement | null;
    if (worksEmpty) {
      worksEmpty.hidden = filteredWorks.length > 0;
      if (!worksEmpty.hidden) {
        const title = worksEmpty.querySelector<HTMLElement>('.mascot-empty-title');
        const hint = worksEmpty.querySelector('.mascot-empty-sub');
        const [headline, details] = emptyCatalogState === 'reading'
          ? ['正在读取作品库…', '原生目录返回后，作品会显示在这里。']
          : emptyCatalogState === 'unavailable'
            ? ['作品库未读全', '请在「扩展 → 运行系统」查看读取错误并刷新目录。']
            : emptyCatalogState === 'filtered'
              ? [title?.dataset.filteredTitle ?? '', '试试其它书名或标签，或者切换分类。']
              : ['作品库还是空的', emptyCatalogCanImport ? '点上方「导入」，选择已挂载的运行系统。' : '可在「扩展 → 运行系统」查看各底座状态。'];
        if (title && title.textContent !== headline) title.textContent = headline;
        if (hint && hint.textContent !== details) hint.textContent = details;
      }
    }

    // All original extension pages retain the same original header element.
    const extHeader = host.querySelector<HTMLElement>('#view-extensions > .section-header');
    if (extHeader) extHeader.hidden = false;
    const extTitle = host.querySelector('#extensions-page-title');
    if (extTitle) { extTitle.textContent = originalExtensionsTitles[extPage]; extTitle.setAttribute('tabindex', '-1'); extensionsHeadingRef.current = extTitle as HTMLHeadingElement; }
    if (extPage === 'shares') {
      host.querySelectorAll('[data-action="set-ext-share-group"], [data-action="set-ext-share-formation"]').forEach(btn => {
        const active = btn.getAttribute('data-group') === shareGroup || btn.getAttribute('data-formation') === shareFormation;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-pressed', String(active));
      });
      const dateRow = host.querySelector<HTMLElement>('.ext-shares-toolbar .works-header-row-sub');
      if (dateRow) dateRow.hidden = shareGroup !== 'recent';
    }
    if (extPage === 'plugins') host.querySelectorAll('[data-action="set-ext-plugin-cat"]').forEach(btn => {
      btn.setAttribute('aria-selected', String(btn.getAttribute('data-cat') === pluginCategory));
    });

    // Workshop & Settings titles
    const wsTitle = host.querySelector('#workshop-page-title');
    if (wsTitle) wsTitle.textContent = `${runtimeLabel(activeWorkshopRuntime)} 工坊`;
    const wsRail = host.querySelector<HTMLElement>('#workshop-card-rail');
    if (wsRail) {
      wsRail.classList.toggle('is-collapsed', workshopRailCollapsed);
      wsRail.hidden = converting;
      wsRail.style.display = wsRail.hidden ? 'none' : '';
    }
    const wsTabs = host.querySelector<HTMLElement>('#workshop-subtabs');
    if (wsTabs) {
      wsTabs.hidden = converting || !workshopPage?.tabs.length;
      wsTabs.style.display = wsTabs.hidden ? 'none' : '';
    }
    const settingsTitle = host.querySelector('#settings-page-title');
    if (settingsTitle) settingsTitle.textContent = originalSettingsTitles[settingsPage];

    const qfInput = host.querySelector('#quick-find-input') as HTMLInputElement | null;
    if (qfInput && qfInput.value !== quickFindQuery) qfInput.value = quickFindQuery;
  }, [
    frozenMounted, sidebarCollapsed, mobileNavExpanded, operating, nav, visible, openDrawers, mobileMoreOpen, extPage, shareGroup, shareFormation, pluginCategory,
    readyRuntimeCount, state.runtimeIds.length, state.draft,
    executionTakeover, play, playCoverBgEnabled, activePlayWork, failedPlayCover, coverReads, isTrialPlay,
    openPopover, presentationVisible, takeover, generating, cancelBusy, cancelAwaitingRunId,
    accepting, canSubmit, composerQuote, controller, handleCancelGeneration, modelSettings, playVisible, playInspectVisible, focusedWork, failedWorksCover,
    worksGroupBy, worksFormation, worksSearch, filteredWorks.length, expandedWork, emptyCatalogState, emptyCatalogCanImport,
    worksGridScrollHeight, cylinderZoom, activeWorkshopRuntime, workshopPage, converting, showWorkshopHome, workshopRailCollapsed, settingsPage, quickFindQuery, selectMode, pickedCount,
    ecosystem, cooperativeAuthorService, creatorWorkbench, nativeCardEditing, workshopHome, currentAuthorPending, workshopLoopBusy,
    agentStore, dataRecovery, installationRollback,
  ]);

  // Reusable unified inspect card body (used by both #works-inspect-panel and #play-inspect-panel)
  const renderInspectCard = (work: any, mode: 'works' | 'play') => {
    if (!work) return null;
    const key = workKey(work);
    const runtime = state.catalog[work.runtimeId]?.runtime;
    const isReady = runtime?.state === 'ready';
    const availability = mode === 'works' ? projectLibraryWorkAvailability(state,work,guideFacts.modelConfigured) : projectWorkAvailability(state,work);
    const isPlayingThis = Boolean(play && workKey(play) === key);
    const isSelected = Boolean(state.selected && workKey(state.selected) === key);
    const sessions = mode === 'works'
      ? (isSelected ? state.sessions : [])
      : (capsuleSessionsState === 'ready' ? capsuleSessions : []);
    const unavailableSessions = mode === 'works' ? (isSelected ? state.unavailableSessions ?? [] : []) : capsuleUnavailableSessions;
    const directoryReady = isSelected && state.sessionsStatus === 'ready';
    const sessionsLoading = mode === 'works'
      ? (!isSelected || state.sessionsStatus === 'loading')
      : (capsuleSessionsState === 'loading');
    const sessionsError = mode === 'works' ? (isSelected && state.sessionsError ? `${state.sessionsError.code}：${state.sessionsError.message}` : null)
      : (capsuleSessionsState === 'error' ? '读取当前作品存档失败。' : null);
    const canCreate = canCreateWorkSave(state, work);
    const emptySessionHint = unavailableSessions.length ? '未能恢复原会话，暂不能继续；如需重新开始，请明确新开会话。' : canCreate ? '当前作品尚无已有会话，可直接开始新会话。'
      : !isCurrentCatalogWork(state, work) ? '作品目录尚未确认此作品，暂不能新建会话。'
        : uncertainOpenForWork(state, work) ? '这部作品此前开档结果待确认，暂不能重复新建会话。' : '当前作品暂无已有会话，且该底座不允许客户端直接新建会话。';
    const activeSelSession = (sessions.some((row: any) => row.sessionId === selectedSessionId) ? selectedSessionId : null)
      ?? (isPlayingThis ? play.sessionId : sessions.find((row: any) => row.sessionId === visitedPlaySessions.current.get(key))?.sessionId ?? sessions[0]?.sessionId ?? null);
    const returningToPlay = isPlayingThis && activeSelSession === play.sessionId;
    const canStartFromEmpty = canCreate && directoryReady && sessions.length === 0 && unavailableSessions.length === 0;
    const canLaunchPrimary = !operating && (returningToPlay || availability.state === 'needs-runtime' || availability.state === 'checking'
      || Boolean(availability.canOpen && (activeSelSession || canStartFromEmpty)));
    const primaryLabel = returningToPlay
      ? '继续游玩'
      : availability.state === 'needs-runtime' ? '查看底座设置'
      : availability.state === 'checking' ? '重新核对可用状态'
      : availability.state === 'preview' && (activeSelSession || canStartFromEmpty) ? '查看开场'
      : activeSelSession
        ? '继续所选会话'
        : sessionsLoading ? '正在读取存档…'
          : sessionsError ? '存档读取失败'
            : canStartFromEmpty ? '开始游玩' : '暂无可用会话';
    const canOpenWorkshop = Boolean(work.canEdit || creatorWorkbench?.supportsRuntime?.(work.runtimeId)
      || (isTraditionalCardRuntime(work.runtimeId) || work.runtimeId === 'sillytavern')
        && typeof originalCardWorkshop?.read === 'function' && typeof originalCardWorkshop?.export === 'function'
      || ((isTraditionalCardRuntime(work.runtimeId) || ['sillytavern', 'agent-tavern'].includes(work.runtimeId)) && typeof nativeCardEditing?.service?.read === 'function'
        && typeof nativeCardEditing?.service?.save === 'function'
        && nativeCardEditing.service.supportsRuntime?.(work.runtimeId, 'card') === true)
      || (work.runtimeId === 'cooperative-rp-runtime' && (cooperativeAuthorService || workshopHome?.editHostFor?.(work))));
    const systemName = runtimeLabel(work.runtimeId);
    const feedback = inspectLaunchFeedback?.key === key && inspectLaunchFeedback.token === inspectLaunchToken.current
      && inspectLaunchFeedback.view === inspectView.current ? inspectLaunchFeedback : null;
    const closeFailed = feedback?.error.operation === 'playClose';
    return (
      <OpenDesignWorkInspectView
        historyHost={mode === 'works' && work.runtimeId === 'cooperative-rp-runtime' ? workshopHome?.createHost : undefined}
        onResumeDraft={mode === 'works' && work.runtimeId === 'cooperative-rp-runtime' && workshopHome?.createHost ? draftId => {
          if (operating || workshopLoopBusy || currentAuthorPending || storyCapturePendingRef.current || creatorWorkbench?.hasPendingCurrentAuthor?.()) return;
          setWorkshopRuntime(work.runtimeId); setWorkshopSelection(work); setWorksExpandedKey(null); setNav('workshop');
          setWorkshopSurface('assistant'); setWorkshopResumeDraftId(draftId); setWorkshopTask('create'); setWorkshopHomeRequest(value => value + 1);
        } : undefined}
        contentsService={mode === 'works' ? typeof workContentsService?.read === 'function' ? workContentsService
          : work.runtimeId === 'sillytavern' && typeof originalCardWorkshop?.read === 'function' ? originalCardWorkshop : undefined : undefined}
        contentsScope={mode === 'works' ? { runtimeId: work.runtimeId, workId: work.workId } : undefined}
        card={{ mode, cardKey: key, coverUrl: work.coverUrl, title: work.title,
          identity: duplicateTitles.has(work.title) && <span className="inspect-panel-author">{systemName} · {work.workId}</span>,
          systemName, isReady, availability, isPlaying: isPlayingThis,
          workshopLabel: canOpenWorkshop ? '在游戏外工坊定位此作品' : '当前运行系统暂未开放工坊编辑',
          onWorkshop: canOpenWorkshop ? () => openWorkshopForWork(work, mode === 'play') : undefined,
          badges: <><span className="inspect-tag-chip">{work.workId}</span>{canOpenWorkshop && <span className="inspect-tag-chip">可进工坊</span>}</>,
          description: work.description || '该运行系统未提供额外简介。' }}
        launchFeedback={<>
          {play && state.draft.trim() && (!isPlayingThis || activeSelSession !== play.sessionId) && <p className="play-switch-draft-notice"
            role="status" data-region="play-switch-draft-notice">有未发送的内容，切走会保留为草稿。</p>}
          {feedback && <div data-region="od-inspect-open-error" data-request-sequence={feedback.error.requestSequence}>
          <ErrorBanner error={feedback.error}
            playerMessage={closeFailed ? '原会话保存退出未完成，未能进入目标作品。' : feedback.intent === 'resume' ? '未能恢复原会话，暂不能继续。' : '未能进入这部作品。'}
            playerDescription={closeFailed ? '原页面和草稿仍保留。请核对原会话的保存退出状态；本次未打开目标作品。'
              : feedback.error.cleanupError ? '打开失败，绑定清理未确认，请恢复同会话后保存关闭。'
                : feedback.error.openFailure ? `本次未打开，绑定已释放；不会自动重试。${uncertainOpenForWork(state, work) ? '此前未确认的开档仍需单独核对。' : ''}`
                  : '本次没有成功进入回执。请核对已有会话；不会自动重试。'}
            detailTarget={`本次目标：${work.runtimeId} · ${work.workId} · ${feedback.intent === 'resume' ? feedback.sessionId : '新开会话'}`}
            technicalDetails={feedback.error.cleanupError && <p><code>{feedback.error.cleanupError.code}</code> · {feedback.error.cleanupError.message}</p>}
            onDismiss={() => { if (feedback.token === inspectLaunchToken.current) retireInspectLaunch(); }} />
        </div>}
        </>}
        saves={{ loading: sessionsLoading, error: sessionsError, emptyHint: emptySessionHint,
          unavailableItems: unavailableSessions.map((row: any, idx: number) => ({ id: row.sessionId, label: sessionDisplayName(row, idx),
            message: restoredSessionFeedback(row) })),
          progress: !sessionsLoading && !sessionsError ? sessionProgress(sessions.find((row: any) => row.sessionId === activeSelSession)) : undefined,
          items: sessions.map((row: any, idx: number) => ({ id: row.sessionId,
            label: sessionDisplayName(row, idx), meta: sessionMetaText(row), chosen: activeSelSession === row.sessionId })) }}
        actions={{
          onRetry: () => { if (mode === 'works') void controller.select(work); else if (isPlayingThis) void loadCapsuleSessions(play); },
          onChooseSession: id => { retireInspectLaunch(); yunyangResourceSelection.invalidate(); setSelectedSessionId(id); },
          onLaunch: () => {
            if (!returningToPlay && availability.state === 'needs-runtime') { setExtPage('systems'); setNav('extensions'); openNavigationDrawer('extensions'); void controller.refresh(); }
            else if (!returningToPlay && availability.state === 'checking') void controller.refresh();
            else void launchInspectedWork(work, activeSelSession);
          },
          launchDisabled: !canLaunchPrimary,
          launchLabel: operating && state.playOperation === 'playOpen' ? '正在进入…' : primaryLabel,
          onNew: canCreate && availability.canOpen && (sessions.length > 0 || unavailableSessions.length > 0) ? () => void launchInspectedWork(work, null, true) : undefined,
          newDisabled: operating || !availability.canOpen,
          ...(mode === 'works' && resolvedLibraryService.management?.removeWork === true && typeof resolvedLibraryService.removeWork === 'function' ? {
            onRemove: async () => {
              const current = controller.getSnapshot();
              if (current.play && workKey(current.play) === key || current.playOperation || current.operation || uncertainOpenForWork(current, work))
                throw Object.assign(new Error('请先保存退出并确认当前操作结果，再删除作品'), { code: 'LIBRARY_WORK_ACTIVE' });
              const reply = await resolvedLibraryService.removeWork({ runtimeId: work.runtimeId, workId: work.workId, keepSaves: true });
              if (reply?.runtimeId !== work.runtimeId || reply?.workId !== work.workId || reply?.status !== 'removed' || reply?.savesRetained !== true)
                throw Object.assign(new Error('作品删除回执与所选作品不一致，请重读目录'), { code: 'LIBRARY_REMOVE_REPLY_INVALID' });
              await controller.refresh();
              const catalog = controller.getSnapshot().catalog[work.runtimeId];
              if (catalog?.status !== 'ready' || catalog.stale) throw Object.assign(new Error(catalog?.error?.message ?? '删除已记录，目录读回失败'), { code: catalog?.error?.code ?? 'LIBRARY_REMOVE_READBACK_FAILED' });
              if (catalog.works.some((row: any) => row.workId === work.workId)) throw Object.assign(new Error('作品仍在目录中，请重新核对删除记录'), { code: 'LIBRARY_REMOVE_READBACK_FAILED' });
              setWorksExpandedKey(null); setWorksFocusedKey(null); setSelectedSessionId(null);
              showToast('作品已从库移除，原件与存档保留');
            },
            removeDisabled: operating || isPlayingThis || Boolean(uncertainOpenForWork(state, work)),
            removeReason: isPlayingThis ? '请先保存退出当前作品' : operating ? '请等待当前操作完成' : undefined,
          } : {}),
        }}
      />
    );
  };

  const activeTheme = THEMES.find(t => t.id === themeId) ?? THEMES[0];
  const runtimeErrors = state.runtimeIds
    .map((rid: string) => ({ rid, error: state.catalog[rid]?.error }))
    .filter((entry: any) => Boolean(entry.error));
  const canCreateInPlay = canCreateCapsuleSave(state);
  const effectiveOrigin = trialSandbox?.origin ?? workshopOrigin;
  const originalSurfaceHidesReading = takeover || presentationVisible;
  const trialBanner = isTrialPlay && trialSandbox && (
    <div className="rph-trial-banner" data-region="od-trial-sandbox-bar" role="region" aria-label="试玩新版状态">
      <div>
        <strong>试玩新版</strong> · {trialSandbox.source === 'cooperative-publication' ? `当前为已发布版本《${trialSandbox.title}》，不覆盖原档` : '当前为工坊独立试玩副本，不覆盖原档'}{trialSandbox.origin ? `《${trialSandbox.origin.title}》` : ''}。
      </div>
      <div className="rph-banner-actions">
        <button
          type="button"
          className="btn-secondary"
          data-trial-action="back-workshop"
          disabled={operating || workshopLoopBusy}
          onClick={() => {
            if (trialSandbox.source === 'cooperative-publication') enterLegacyWorkshop();
            else openWorkshopForWork({ runtimeId: trialSandbox.runtimeId, workId: trialSandbox.workId, title: trialSandbox.title }, false);
          }}
        >
          返回工坊
        </button>
        {trialSandbox.origin && (
          <button
            type="button"
            className="btn-primary"
            data-trial-action="return-origin"
            disabled={operating || workshopLoopBusy}
            onClick={() => void returnToOrigin()}
          >
            返回原档《{trialSandbox.origin.title}》
          </button>
        )}
      </div>
      {workshopLoopNotice && workshopLoopNotice !== state.playError?.message && (
        <p className="rph-notice-line" data-region="od-trial-return-notice" role="status">{workshopLoopNotice}</p>
      )}
    </div>
  );
  const sendRecovery = state.sendRecovery;
  const canRecoverSend = Boolean(play && sendRecovery && state.requestOutcomeCapabilities?.[play.runtimeId] === true);
  const sendOutcome = state.sendRecoveryResult;
  const sendRecoveryText = state.sendRecoveryBusy ? '正在查询这次发送…'
    : sendOutcome?.state === 'accepted' ? '这次发送已接纳，尚未确认完成。'
    : sendOutcome?.state === 'not-accepted' ? '这次发送未被接纳。'
    : sendOutcome?.state === 'unknown' ? '这次发送的结果仍未确认。'
    : sendOutcome?.state === 'terminal' ? ({ completed: '这次发送已完成。', failed: '这次发送失败。', cancelled: '这次发送已取消。' } as any)[sendOutcome.outcome]
    : sendRecovery ? '这次发送的回执尚未确认。' : null;
  const closeRecovery = state.closeRecovery;
  const closeOutcome = state.closeRecoveryResult;
  const closeRecoveryText = state.closeRecoveryBusy ? '正在核对保存退出结果…'
    : closeOutcome?.state === 'succeeded' ? '这次保存退出已收束；请明确完成退出。'
    : closeOutcome?.state === 'failed' ? '这次保存退出失败，原页面和草稿已保留。'
    : closeOutcome?.state === 'pending' ? '这次保存退出仍在处理，尚未收束。'
    : closeRecovery ? '这次保存退出的结果尚未确认。' : null;
  const visiblePlayError = state.playError?.requestSequence !== undefined
    ? state.playError.requestSequence > retiredErrors.sequence ? state.playError : null
    : state.playError !== retiredErrors.play ? state.playError : null;
  const visibleFrameError = frameError !== retiredErrors.frame ? frameError : null;
  const visibleConnectionError = visibleWorkUiState.error?.requestSequence !== undefined
    ? visibleWorkUiState.error.requestSequence > retiredErrors.sequence ? visibleWorkUiState.error : null
    : visibleWorkUiState.error !== retiredErrors.connection ? visibleWorkUiState.error : null;
  const visibleGenerationError = state.generationErrorRequestSequence !== undefined
    ? state.generationErrorRequestSequence > retiredErrors.sequence ? play?.generation?.error : null
    : generationErrorKey !== retiredErrors.generation ? play?.generation?.error : null;
  const failureRetryPlan = playFailureRetryPlan(state);
  const failureActions = (error: any) => <>
    <button type="button" className="btn-secondary" data-action="repair-model" disabled={operating} onClick={() => openFailureModelSettings(playFailureGuidance(error)?.kind ?? '')}>{playFailureGuidance(error)?.settingsLabel ?? '检查 / 换模型'}</button>
    {playFailureGuidance(error)?.kind === 'filter' && <button type="button" className="btn-primary" data-action="rewrite-input" disabled={operating}
      onClick={() => { if (!storyCapturePendingRef.current && rewritePlayFailure(controller,play,error)) inputElement.current?.focus({ preventScroll: true }); }}>改写这句</button>}
    {!['configuration','filter'].includes(playFailureGuidance(error)?.kind ?? '') && <button type="button" className="btn-primary" data-action="retry-generation" disabled={blocked || !failureRetryPlan}
      onClick={() => { if (!storyCapturePendingRef.current) void retryPlayFailure(controller,play,error); }}>{failureRetryPlan && failureRetryPlan.kind === 'draft' ? '发送当前草稿' : '重试回复'}</button>
    }
    <button type="button" className="btn-secondary" data-action="failure-return-works" onClick={() => setNav('works')}>返回作品库</button>
  </>;
  const playErrorBanner = visiblePlayError ? <ErrorBanner
    error={visiblePlayError}
    playerDescription={!playFailureGuidance(visiblePlayError) ? messageOperationReason(visiblePlayError) : undefined}
    retry={play ? closeRecovery ? () => void controller.recoverClose(closeRecovery) : canRecoverSend ? () => void controller.recoverSubmission(sendRecovery) : () => void controller.read() : undefined}
    retryLabel={closeRecovery ? '核对保存退出结果' : canRecoverSend ? '恢复这次发送' : undefined}
    retryDisabled={closeRecovery ? operating || Boolean(state.closeRecoveryBusy) : canRecoverSend && (operating || Boolean(state.sendRecoveryBusy))}
    extraAction={<>{(['playSubmit','generation'].includes(visiblePlayError.operation) || playFailureGuidance(visiblePlayError)) && failureActions(visiblePlayError)}{visiblePlayError && ['RPH_PLAY_USER_SETUP_REQUIRED', 'ST_PLAY_BUSY'].includes(visiblePlayError.code) && (
      <button type="button" className="btn-secondary" disabled={operating} onClick={() => {
        setWorkshopRuntime(visiblePlayError.runtimeId);
        openNavigationDrawer('workshop'); enterLegacyWorkshop();
      }}>前往工坊查看原生编辑</button>
    )}{play && state.resumeRecovery && (
      <button type="button" className="btn-primary" disabled={operating} onClick={() => void controller.resumeCurrent(state.resumeRecovery)}>
        重新连接当前会话
      </button>
    )}</>}
  /> : null;
  const resourceUnavailable = yunyangResourceStatus.error?.code === 'WORK_UI_RESOURCE_UNAVAILABLE';
  // 生成/发送失败贴在最后一个气泡下方：错误条 + 手动重试，不自动重发。
  const generationFailureBelow = playVisible && play && !state.closeRecovery && (visiblePlayError && ['playSubmit', 'generation'].includes(visiblePlayError.operation)
    ? playErrorBanner : visibleGenerationError ? <ErrorBanner error={visibleGenerationError} runtimeId={play.runtimeId} operation="generation" retry={() => void controller.read()} extraAction={failureActions(visibleGenerationError)} /> : null);
  const yunyangResourceErrorBanner = yunyangResourceStatus.error && <div data-region="od-yunyang-resource-error" data-session-id={yunyangResourceStatus.target?.sessionId}>
    <ErrorBanner error={yunyangResourceStatus.error} runtimeId={yunyangResourceStatus.target?.runtimeId} operation="准确存档资源核对"
      playerMessage={resourceUnavailable ? '暂时无法打开这份云养存档。' : undefined}
      playerDescription={resourceUnavailable ? '存档界面资源尚未就绪。你可以关闭提示，选择其他作品；原存档没有被改动。' : undefined}
      detailTarget={`本次选择：${yunyangResourceStatus.target?.workId} · ${yunyangResourceStatus.target?.sessionId}`}
      onDismiss={resourceUnavailable ? () => yunyangResourceSelection.dismissError(yunyangResourceStatus.error) : undefined} dismissDisabled={!yunyangResourceSelection.canDismissError()} />
    {!resourceUnavailable && <p>本次选择：{yunyangResourceStatus.target?.workId} · {yunyangResourceStatus.target?.sessionId}</p>}
  </div>;
  const playStatusBanners = playVisible && (archiveReceipt || state.operationRecovery || play?.savedOperationBranch || play?.savedOperationRecovery || missingPlayOperations.length || yunyangResourceStatus.error || state.viewStateNotice || state.openRecoveryNotice || accepting || operating || playErrorBanner || sendRecoveryText || closeRecoveryText || visibleFrameError || state.uncertainOpen || state.stale || visibleGenerationError || play?.analysis?.state === 'error' || Boolean(play?.unresolvedRequests?.length) || play?.readiness === 'mounting' || play?.runtimeId === 'cooperative-rp-runtime') && (
      <div className="rph-banner-stack" data-region="od-play-status">
        {state.operationRecovery && <div className="rph-banner" role="status" data-region="saved-operation-recovery">
          <div className="rph-banner-body"><strong>{state.operationRecovery.target ? '新分支已保存，尚未进入' : '这次保存操作的回执尚未确认'}</strong>
            <span>{state.operationRecovery.target ? `新会话：${state.operationRecovery.target.sessionId}。继续只完成退出与进入，不再创建分支。`
              : state.operationRecoveryResult?.state === 'terminal' && state.operationRecoveryResult?.outcome === 'completed' ? '原请求已完成，但尚未收到新分支定位；不会猜档或重投。' : '只核对同一个请求，不会重复改写或分叉。'}</span>
            {state.operationRecoveryResult?.error && <code>{state.operationRecoveryResult.error.code}</code>}
          </div>
          <button type="button" className="btn-secondary" disabled={operating || state.operationRecoveryBusy || (!state.operationRecovery.target && state.requestOutcomeCapabilities[state.operationRecovery.runtimeId] !== true)}
            onClick={() => void controller.recoverOperation(state.operationRecovery)}>{state.operationRecovery.target ? '继续进入已保存分支' : '核对这次操作'}</button>
        </div>}
        {(play?.savedOperationBranch || play?.savedOperationRecovery) && <div className="rph-banner" role="status" data-region="saved-operation-branch">
          <span>{play.savedOperationRecovery ? `新分支已保存，生成失败（${play.savedOperationRecovery.code}）；原线未改写。` : '已在新分支完成改写，原线仍保留。'}</span>
          <button type="button" className="btn-secondary" disabled={operating || Boolean(state.operationRecovery)}
            onClick={() => void controller.enterSavedOperation(play.savedOperationBranch ?? play.savedOperationRecovery.fork, play)}>进入这条新分支</button>
        </div>}
        {yunyangResourceErrorBanner}
        {missingPlayOperations.length > 0 && <div className="rph-banner" role="status" data-region="od-play-capabilities">
          {!playMethodAvailable('playSubmit') && '当前支持开场预览与保存退出；'}当前底座尚未接入：{missingPlayOperations.join('、')}。
        </div>}

        {accepting && <div className="rph-banner" role="status" data-region="od-author-acceptance">正在保存本次操作的接纳回执…</div>}
        {state.viewStateNotice && <div className="rph-banner" role="status">{state.viewStateNotice}</div>}
        {state.openRecoveryNotice && <div className="rph-banner" role="status">{state.openRecoveryNotice}</div>}
        {operating && <div className="rph-banner" role="status">{OPERATION[state.playOperation] ?? '正在处理请求…'}</div>}
        {play?.runtimeId === 'cooperative-rp-runtime' && (
          <div className="rph-banner" role="status">
            退出会等待当前轮结束并离开游玩视图；宿主仍保留此实例，可从原会话继续。
          </div>
        )}
        {play?.runtimeId === 'cooperative-rp-runtime' && (visibleConnectionError || visibleWorkUiState.notice || visibleWorkUiState.program) && (
          <div data-region="od-work-ui-connection">
            {visibleConnectionError ? <ErrorBanner error={visibleConnectionError} operation="surface"
                retry={visibleWorkUiState.canRecheck ? () => void workUiPage.recheck(play) : undefined}
                retryLabel="读取程序状态核对" retryDisabled={operating || visibleWorkUiState.checking} />
              : visibleWorkUiState.notice && <div className="rph-banner" role="status">{visibleWorkUiState.notice}</div>}
            {visibleWorkUiState.program && <div className="rph-banner" role={visibleWorkUiState.program.error ? 'alert' : 'status'} data-region="od-author-program-result">
              <div className="rph-banner-body">
                <strong>{visibleWorkUiState.program.status === 'completed' ? '程序动作已提交' : visibleWorkUiState.program.status === 'failed' ? '原程序动作失败' : '原程序动作已取消'}</strong>
                {visibleWorkUiState.program.error && <span>{visibleWorkUiState.program.error.message}</span>}
                <span>当前提交头 {visibleWorkUiState.program.version}{visibleWorkUiState.program.submitVersion === undefined ? '' : ` · 原动作提交头 ${visibleWorkUiState.program.submitVersion}`} · 原请求 {visibleWorkUiState.program.requestId}</span>
                {visibleWorkUiState.program.error?.code && <code>{visibleWorkUiState.program.error.code}</code>}
              </div>
              <button type="button" className="btn-secondary" disabled={operating || visibleWorkUiState.checking}
                onClick={() => void workUiPage.recheck(play)}>读取程序状态核对</button>
            </div>}
          </div>
        )}
        {!generationFailureBelow && playErrorBanner}
        {closeRecoveryText && <div className="rph-banner" role="status" data-region="od-close-recovery">
          <div className="rph-banner-body"><span>{closeRecoveryText}</span>
            {state.closeRecoveryError && <details><summary>技术详情</summary><code>{state.closeRecoveryError.code}</code> · {state.closeRecoveryError.message}</details>}
          </div>
          {closeRecovery && !visiblePlayError && <button type="button" className="btn-secondary" disabled={operating || Boolean(state.closeRecoveryBusy)}
            onClick={() => void controller.recoverClose(closeRecovery)}>核对保存退出结果</button>}
        </div>}
        {sendRecoveryText && <div className="rph-banner" role="status" data-region="od-send-recovery">
          <div className="rph-banner-body">
            <span>{sendRecoveryText}</span>
            {sendOutcome?.error && <details><summary>技术详情</summary><code>{sendOutcome.error.code}</code> · {sendOutcome.error.message}</details>}
            {sendRecovery && !canRecoverSend && <span>{state.requestOutcomeCapabilities?.[play?.runtimeId] === false
              ? '当前运行系统尚未连接原请求查询。' : '原请求查询能力尚未确认。'}</span>}
          </div>
          {canRecoverSend && !visiblePlayError && <button type="button" className="btn-secondary"
            disabled={operating || Boolean(state.sendRecoveryBusy)} onClick={() => void controller.recoverSubmission(sendRecovery)}>
            查询这次发送
          </button>}
        </div>}
        {play && state.resumeRecovery && !visiblePlayError && <div className="rph-banner" role="status">
          <span>当前会话需要重新连接；原页面和草稿仍保留。</span>
          <button type="button" className="btn-primary" disabled={operating} onClick={() => void controller.resumeCurrent(state.resumeRecovery)}>重新连接当前会话</button>
        </div>}
        {play?.analysis?.state === 'error' && (
          <div className="rph-banner is-error" role="alert" data-region="od-analysis-error">
            <div className="rph-banner-body">
              <strong>{state.stale ? '上次读取：' : ''}作品状态更新未完成</strong>
              <span>请核对作者界面中的数值与状态；正文和草稿仍保留。</span>
            </div>
          </div>
        )}
        {visibleFrameError && <ErrorBanner error={visibleFrameError} runtimeId={play?.runtimeId} operation="surface" />}
        {visibleGenerationError && !generationFailureBelow && (
          <ErrorBanner error={visibleGenerationError} runtimeId={play.runtimeId} operation="generation" retry={() => void controller.read()} extraAction={failureActions(visibleGenerationError)} />
        )}
        {!play && state.uncertainOpen && (
          <div className="rph-banner" role="status">
            <div className="rph-banner-body">
              <span>
                {runtimeLabel(state.uncertainOpen.runtimeId)} · {state.uncertainOpen.workId} 的打开回执未确认，只限制该作品重复新建；其他作品仍可新开。请刷新目录与会话后从该作品已有会话继续。
              </span>
            </div>
            <button type="button" className="btn-secondary" onClick={() => void controller.refresh()}>刷新目录</button>
          </div>
        )}
        {state.stale && (
          <div className="rph-banner" role="status">
            <span>当前显示上次读取的消息和状态。读取恢复前不会发送新内容。</span>
            <button type="button" className="btn-secondary" disabled={operating} onClick={() => void controller.read()}>读取当前状态</button>
          </div>
        )}
        {play?.readiness === 'mounting' && (
          <div className="rph-banner" role="status">
            {play.actions.length ? '请先完成下方的作品准备操作。' : '正在连接作品运行内核…'}
          </div>
        )}
        {Boolean(play?.unresolvedRequests?.length) && (
          <div className="rph-banner" role="status">
            <div className="rph-banner-body">
              <strong>此前操作结果待确认（{play.unresolvedRequests.length}）</strong>
              <details>
                <summary>查看操作与原始错误</summary>
                <ul>
                  {play.unresolvedRequests.map((req: any, i: number) => (
                    <li key={`${req.requestId}:${req.runId}:${i}`}>
                      <code>{req.error?.code}</code> · {req.error?.message}
                    </li>
                  ))}
                </ul>
              </details>
            </div>
            <button type="button" className="btn-secondary" disabled={operating} onClick={() => void controller.read()}>读取当前会话</button>
          </div>
        )}
      </div>
    );

  return (
    <CoverCatalog value={coverReads}>
    <div data-rph-app-root="opendesign-v1" data-theme={activeTheme.id} data-theme-mode={activeTheme.mode}>
      <style>
        {odSourceHtml.layoutPrimitivesCss}
        {odSourceStylesCss}
        {workshopLoopCss}
        {opendesignMemoryCss}
        {modelConnectionCss}
        {pagesPolishCss}
        {manager ? runtimeShellCss : ''}
        {nativeManagementStatusCss}
        {sourceOverlayCss}
        {quickReplyIconCss}
        {archiveDeliveryCss}
      </style>
      {archiveReceipt && <PlayArchiveDelivery archive={archiveReceipt} visible={visible} onRelease={() => {
        archiveReceiptRef.current = null; setArchiveReceipt(null);
      }} />}

      {quickStart && <QuickStartGuide storage={storage} visible={visible} reopenToken={guideReopenToken} inSettings={nav === 'settings'}
        modelConfigured={guideFacts.modelConfigured} credentialRetention={guideFacts.credentialRetention} cardImported={guideCardImported}
        onImport={openGuidedImport} navigate={target => {
          if (target === 'settings') openModelSettings(); else navigateTo('works');
          return true;
        }} />}
      {visible && modelStartHint && <aside className="rph-guide-resume" data-region="quick-start-play-hint" role="alert">
        <p>{modelStartHint}</p><button type="button" className="btn-primary" onClick={() => { setModelStartHint(null); openModelSettings(); }}>去配置模型</button>
        <button type="button" className="rph-guide-close" onClick={() => setModelStartHint(null)}>先浏览</button>
      </aside>}
      {quickStart && visible && nav === 'settings' && guideFacts.error && <p className="rph-guide-storage-note" role="status" data-region="quick-start-model-read-error">
        {guideFacts.error}<button type="button" onClick={guideFacts.refresh}>重新读取配置</button>
      </p>}
      {runtimeProfile === 'three-runtime-02' && <SocialAndHelpTools ecosystem={ecosystem} ecosystemService={ecosystemService}
        host={frozenHostRef.current} mounted={frozenMounted} nav={nav} corePlay={play}
        beforeOpen={() => play ? controller.close() : Promise.resolve(!operating && !manager)} navigate={navigateTo}
        helpOpen={helpOpen} onHelp={() => setHelpOpen(true)} onHelpClose={() => setHelpOpen(false)}
        onQuickStart={() => { setHelpOpen(false); setGuideReopenToken(value => value + 1); }}
        onAgent={(question: string) => {
          const agent = agentStore.get('general'), input = agent.getSnapshot().input;
          agent.setInput(input ? input + '\n\n' + question : question); setHelpOpen(false); navigateTo('agent');
        }} />}
      {runtimeProfile === 'three-runtime-02' && <EcosystemTools ecosystem={playEcosystem} nav={nav} settingsPage={settingsPage}
        host={frozenHostRef.current} mounted={frozenMounted} work={nav === 'works' ? expandedWork ?? activePlayWork : activePlayWork}
        onRestored={refreshRestoredSessions} onResumeRestored={resumeRestoredSession}
        onImported={() => { setGuideCardImported(true); void controller.refresh(); }} onOpenImported={async (receipt: any) => {
          await controller.refresh();
          const current = controller.getSnapshot(), catalog = current.catalog[receipt.runtimeId];
          const work = catalog?.status === 'ready' && !catalog.stale
            ? catalog.works.find((row: any) => row.workId === receipt.workId) : null;
          if (!work) throw Object.assign(new Error('导入已完成，但所选系统的作品目录尚未读回此作品'), { code: 'IMPORTED_WORK_NOT_LISTED' });
          revealWorkInLibrary(work);
          setGuideCardImported(true);
          if (importDialogRef.current?.open) importDialogRef.current.close();
          return true;
        }} onAdapt={(receipt: any) => {
          const target = { runtimeId: 'sillytavern', workId: receipt.workId, title: receipt.title ?? '导入角色卡' };
          setWorkshopRuntime(target.runtimeId); setWorkshopSelection(target); setWorkshopSurface('assistant');
          const items = receipt.agentAdaptationItems ?? receipt.adaptationItems ?? [];
          agentStore.get('workshop', target.runtimeId, target.workId).setInput('请在工作草稿中核对并适配以下事项，保留原件：\n' + JSON.stringify(items));
          enterLegacyWorkshop(); openNavigationDrawer('workshop');
        }} />}

      {/* Verbatim frozen-source/index.html DOM shell instantiated once in useLayoutEffect */}
      <div
        ref={frozenHostRef}
        className="rph-frozen-html-host"
        data-rph-source-html="frozen-index-html"
        data-rph-source-html-bytes={String(odSourceHtml.sourceBytes)}
      />

      {/* Hidden staging area for React-owned dynamic slots adopted into the frozen HTML containers */}
      <div ref={stagingRef} hidden style={{ display: 'none' }}>
        <div ref={slotGeneralAgentRef} className="rph-slot-contents"><ConversationAgentWorkbench agent={agentStore.get('general')} title="通用 Agent"
          onModelSettings={openFailureModelSettings}
          onHelp={runtimeProfile === 'three-runtime-02' ? () => setHelpOpen(true) : undefined}
          referenceChoices={allWorks.filter((work: any) => agentRuntimeIds.includes(work.runtimeId))} defaultPermission={agentDefaultPermission} onDefaultPermission={changeAgentDefault} /></div>
        <div ref={slotNativeManagementRef} className="rph-slot-contents rph-native-management-slot">
          <NativeManagementStatus manager={manager} busy={managerBusy} closing={state.operation?.name === 'closeManager'}
            recovering={state.operation?.name === 'recoverManager'}
            inManagement={nav === 'workshop'} error={['closeManager', 'recoverManager'].includes(state.error?.operation) ? state.error : null}
            onRecover={recoverNativeManagement}
            onFinish={finishNativeManagement} onReturn={() => { setWorkshopRuntime(manager.runtimeId); enterLegacyWorkshop(); }} />
        </div>
        {/* 1–6. Complete play chrome; Root retains decisions, callbacks and slot lifetimes. */}
        <OpenDesignPlayChrome
          slots={{ recent: slotRecentWorksRef, capsule: slotStoryCapsuleRef, story: slotStoryPopoverRef, topbar: slotPlayTopbarExtraRef,
            breadcrumb: slotPlayBreadcrumbRef,
            island: slotIslandToolPopoverRef, model: slotModelQuickPopoverRef, heading: slotPlayContentHeadingRef, floors: slotFloorIndexRef }}
          breadcrumb={play ? { title: activePlayWork?.title ?? play.workId, sessionId: play.sessionId,
            sessionName: sessionDisplayName(capsuleSessions.find((row: any) => row.sessionId === play.sessionId) ?? { sessionId: play.sessionId },
              Math.max(0, capsuleSessions.findIndex((row: any) => row.sessionId === play.sessionId))), onLibrary: goPlayLibrary } : undefined}
          recent={sidebarWorks.map(w => { const k = workKey(w); return { cardKey: k, title: w.title, hint: `${w.title} (${runtimeLabel(w.runtimeId)})`,
            isCurrent: k === activePlayKey && nav === 'play', onPick: () => { if (k === activePlayKey) { setNav('play'); return; } revealWorkInLibrary(w); } }; })}
          capsule={{ cover: activePlayWork ? { url: activePlayWork.coverUrl, title: activePlayWork.title } : undefined,
            title: activePlayWork?.title ?? '未打开作品 · 作品库选择', expanded: openPopover === 'story' }}
          story={{ current: openPopover === 'story' && play && activePlayWork ? { coverUrl: activePlayWork.coverUrl, title: activePlayWork.title,
            systemName: runtimeLabel(play.runtimeId), floor: play.messages.length, textLength: countOriginalPlayText(play.messages),
            description: activePlayWork.description || '当前作品未附带简介。',
            onInspect: () => { setOpenPopover(null); setPlayInspectOpen(true); void loadCapsuleSessions(play); },
            savesCount: capsuleSessionsState === 'ready' ? capsuleSessions.length : capsuleSessionsState === 'error' ? '读取失败' : '读取中…',
            onCreate: canCreateInPlay ? () => void handleCapsuleNewSession() : undefined, busy: operating || capsuleCreating || capsuleSessionsState !== 'ready' } : null,
            loading: capsuleSessionsState === 'loading' || capsuleSessionsState === 'idle', error: capsuleSessionsState === 'error', retryBlocked: operating,
            onRetry: () => void loadCapsuleSessions(play),
            saves: play && capsuleSessionsState === 'ready' ? capsuleSessions.map((row: any, idx: number) => ({ sessionId: row.sessionId,
              name: sessionDisplayName(row, idx), meta: sessionMetaText(row), active: row.sessionId === play.sessionId,
              busy: operating || capsuleCreating, onChoose: () => void handleCapsuleSwitchSession(row.sessionId) })) : [],
            empty: openPopover === 'story' && !(play && activePlayWork) ? { resume: state.last ? { label: `继续上次游玩（${runtimeLabel(state.last.runtimeId)}）`,
              disabled: operating, onClick: () => { setOpenPopover(null); void handleResumeLast(); } } : null } : null,
            onLibrary: goPlayLibrary }}
          topbar={{ readingEnd: readingEndInTopbar && readingEndButton,
            writingPreset: play?.memoryScope && writingPresets?.runtimeIds.includes(play.runtimeId) ? <WritingPresetSelection
              key={`writing-preset:${JSON.stringify(play.memoryScope)}`} service={writingPresets} play={play} disabled={blocked} generation={writingPresetGeneration} /> : null,
            save: play && playMethodAvailable('playClose') ? {
            disabled: !playMethodAvailable('playClose') || Boolean(state.operationRecovery) || accepting || operating || Boolean(play.messageMutation?.editor || play.messageMutation?.confirmation) || currentAuthorPending || workshopLoopBusy || Boolean(state.closeRecoveryBusy) || Boolean(closeRecovery && closeOutcome?.state !== 'succeeded'),
            onClick: () => { if (storyCapturePendingRef.current||workshopLoopBusyRef.current) return; setPendingRebirth(null); void controller.close(); },
            label: state.playOperation === 'playClose' ? '正在保存…' : closeRecovery ? '完成保存退出' : play.runtimeId === 'cooperative-rp-runtime' ? '保存并退出' : '保存并关闭' } : null,
            archive: play?.memoryScope && state.archiveExportCapabilities[play.runtimeId] ? <PlayArchiveExport
              key={`archive-export:${JSON.stringify(play.memoryScope)}`} sessions={capsuleSessions} busy={blocked || Boolean(archiveReceipt)}
              completeWork={play.runtimeId === 'sillytavern'}
              onExport={ids => void exportCurrentArchive(ids)} /> : null }}
          island={openPopover && isIslandTool(openPopover) ? { panel: openPopover, runtimeName: playRuntimeName, hasPlay: Boolean(play), onOpenSaves: openCurrentSaves,
            cardScript: openPopover === 'tool-card-script' ? <CardScriptCapabilities inline binding={playEcosystem?.cardUiCapabilities} work={activePlayWork} /> : undefined,
            savesState: capsuleSessionsState, hasSaves: capsuleSessions.length > 0, savesBusy: blocked || capsuleCreating,
            branchDescription: play?.runtimeId === 'sillytavern' ? '保存当前档后创建并进入聊天分叉；变量按 SillyTavern 原生规则继承当前值。原线保留，不会自动生成。' : undefined,
            onCreateBranch: play?.memoryScope && state.chatForkCapabilities[play.runtimeId] ? () => { if (!storyCapturePendingRef.current && !blocked)
              void controller.fork().then(ok => { if (ok) { setOpenPopover(null); void loadCapsuleSessions(controller.getSnapshot().play); } }); } : undefined,
            onReloadSaves: () => { if (play) void loadCapsuleSessions(play); },
            savedRows: play && capsuleSessions.map((row: any, idx: number) => <OriginalIslandSaveRow
              key={row.sessionId} sessionId={row.sessionId} name={sessionDisplayName(row, idx)} meta={sessionMetaText(row)}
              active={row.sessionId === play.sessionId} busy={blocked || capsuleCreating}
              onChoose={() => {
                const origin = { runtimeId: play.runtimeId, workId: play.workId, sessionId: play.sessionId };
                const canResumeFromOrigin = (current: any) => {
                  const live = current.play;
                  return !storyCapturePendingRef.current&&!current.playOperation && !current.stale && live && live.runtimeId === origin.runtimeId
                    && live.workId === origin.workId && live.sessionId === origin.sessionId && live.readiness === 'ready'
                    && !live.pendingAcceptance && live.analysis?.state !== 'running'
                    && !['running', 'cancelling'].includes(live.generation.state);
                };
                if (!canResumeFromOrigin(controller.getSnapshot())) return;
                if (row.sessionId === origin.sessionId) { setOpenPopover(null); return; }
                const targetWork = activePlayWork ?? { runtimeId: origin.runtimeId, workId: origin.workId, title: origin.workId };
                if (targetWork.runtimeId !== origin.runtimeId || targetWork.workId !== origin.workId) return;
                // Only this new menu gets the final guard; the original helper/controller callers remain unchanged.
                const guardedController = {
                  select: (work: any) => controller.select(work),
                  getSnapshot: () => controller.getSnapshot(),
                  open: (intent: string, sessionId: string) => {
                    const current = controller.getSnapshot();
                    if (intent !== 'resume' || sessionId !== row.sessionId || !canResumeFromOrigin(current)
                      || current.selected?.runtimeId !== origin.runtimeId || current.selected?.workId !== origin.workId
                      || current.sessionsStatus !== 'ready' || !current.sessions.some((saved: any) => saved.sessionId === sessionId)) return false;
                    if (!checkStartModel()) return false;
                    return controller.open(intent, sessionId);
                  },
                };
                const resourceController = isYunyangComposedTarget(targetWork) ? controller : guardedController;
                void resumeWithYunyangResource(resourceController, targetWork, row.sessionId, { stillCurrent: () => {
                  const current = controller.getSnapshot();
                  return canResumeFromOrigin(current) || isYunyangComposedTarget(targetWork) && !current.playOperation
                    && (!current.play || current.play.runtimeId === targetWork.runtimeId && current.play.workId === targetWork.workId && current.play.sessionId === row.sessionId);
                } }).then(ok => {
                  if (ok) { setOpenPopover(null); setNav('play'); }
                });
              }} />) } : null}
          model={openPopover === 'model' ? { onSettings: openModelSettings, service: modelSettings, selection: state.modelSelection,
            turnMode: state.turnMode, onTurnMode: play?.runtimeId === 'cooperative-rp-runtime' && state.turnModeCapabilities?.[play.runtimeId] === true ? mode => controller.setTurnMode(mode) : undefined,
            onSelect: play && playMethodAvailable('playSubmit') && state.nextTurnModelCapabilities?.[play.runtimeId] === true
              ? value => controller.setModelSelection(value) : undefined } : null}
          heading={{ exit: play && presentationVisible ? { label: executionTakeover ? '原卡画面' : '原卡界面', buttonRef: executionExitRef,
            disabled: actionsBlocked, onClick: button => void exitExecution(button) } : null,
            banners: <>{originalSurfaceHidesReading && trialBanner}{originalSurfaceHidesReading && playStatusBanners}</> }}
          floors={play ? play.messages.map((m: any, idx: number) => ({ messageId: m.messageId, floor: idx + 1, isUser: m.role === 'user',
            active: activeFloorIdx === idx, text: m.text, onJump: () => jumpToFloor(m.messageId, idx) })) : []}
        />

        {/* 7/8. Root-owned reading and frame lifetimes; complete story/overlay presentation. */}
        <OpenDesignPlayContent
          cardDisplay={stShellSession && play?.memoryScope && ['workspaceId','runtimeId','workId','sessionId','branchId'].every(key => stShellSession.scope[key] === play.memoryScope[key]) ?
            renderMessageActions => <StCardShellPlay key={play.sessionId} session={stShellSession} bridge={stShellBridge} onDiagnostic={onDiagnostic} visible={playVisible}
              renderMessageActions={renderMessageActions} messages={play.messages} generating={generating} /> : undefined}
          customUi={customUi}
          cardUiCapabilities={playEcosystem?.cardUiCapabilities}
          visualUi={visualUi}
          reading={{ play, title: activePlayWork?.title ?? play?.workId,
            lastTitle: state.last ? workByKey.get(workKey(state.last))?.title ?? state.last.workId : null,
            resumeBlocked: operating, hideReading: originalSurfaceHidesReading, generating,
            generationLabel: play ? GENERATION[play.generation.state] : '',
            editById: messageEditById, editBlocked: blocked || rebirthSubmitting || !playMethodAvailable('playAction'),
            trialBanner, statusBanners: playStatusBanners, failureBanner: generationFailureBelow || null, readingEndButton: !readingEndInTopbar && readingEndButton }}
          slots={{ story: slotStoryStreamInnerRef, overlays: slotPlayStageOverlaysRef }}
          frames={{ author: authorSurfaceElement, execution: executionElement, stage: stageElement,
            messages: messagesElement, LayerFrame: WorkUiFrame }}
          presentation={{ visible: presentationVisible, executionTakeover, playVisible, actionsBlocked, cardUi: cardUiOn }}
          actions={{ resumeLast: () => void handleResumeLast(), openWorks: () => setNav('works'), plainText: () => setCardUi(false),
            generateMedia: mediaFlag?.service === mediaPlugins && mediaFlag?.enabled && mediaPlugins?.generate ? async (messageId, selection) => {
              const result = await mediaPlugins.generate({ runtimeId: play.runtimeId, workId: play.workId, sessionId: play.sessionId,
                revision: play.revision, messageId, ...selection });
              if (result.status === 'attached') await controller.read();
              return result;
            } : undefined,
            mediaConfiguration, novelAiPresets: mediaConfiguration?.novelAiPresets,
            copyMessage: text => void handleCopyMessage(text), editMessage: handleMessageEditClick,
            quoteMessage: quote => {
              const live = controller.getSnapshot().play;
              const message = live?.messages.find((row: any) => row.messageId === quote.messageId);
              if (live?.quoteReply !== true) { setComposerQuoteError(quoteFailureMessage({ code: 'QUOTE_UNSUPPORTED' })); return; }
              if (!play || quoteBindingKey(live) !== quoteBindingKey(play)) { setComposerQuoteError(quoteFailureMessage({ code: 'QUOTE_SCOPE' })); return; }
              if (!Number.isSafeInteger(quote.start) || !Number.isSafeInteger(quote.end) || quote.start < 0 || quote.end <= quote.start || quote.end > (message?.text?.length ?? 0)) {
                setComposerQuoteError(quoteFailureMessage({ code: 'QUOTE_RANGE' })); return;
              }
              if (!message || message.text.slice(quote.start, quote.end) !== quote.text) { setComposerQuoteError(quoteFailureMessage({ code: 'QUOTE_TEXT' })); return; }
              setComposerQuoteError(null);
              setComposerQuote({ quote, source: message.text, bindingKey: quoteBindingKey(live) });
              inputElement.current?.focus();
            },
            originalUiCommand: async (payload: any, expectedRevision: number) => {
              const source = controller.getSnapshot().play;
              if (payload.api) {
                const accepted = await controller.action('original-helper:api', { ...payload, expectedRevision });
                if (!accepted) {
                  const issue = controller.getSnapshot().playError;
                  throw Object.assign(new Error(issue?.message ?? 'Helper 写入未完成'), { code: issue?.code ?? 'ORIGINAL_HELPER_WRITE' });
                }
                const next = controller.getSnapshot().play;
                if (source?.originalUi?.templateProtocol?.namespaced || next?.originalUi?.templateProtocol?.namespaced)
                  return panelWriteReceipt(source, next, payload.templateId);
                return { status: 'completed', result: { helperReadState: next.helperReadState, snapshot: next.visualUi.snapshot } };
              }
              await authorizePanelSlash({ play: source, command: payload.command, binding: playEcosystem?.cardUiCapabilities,
                confirm: (text: string) => window.confirm(text) });
              if (controller.getSnapshot().play?.sessionId !== source?.sessionId) throw new Error('卡内动作所属会话已切换');
              const accepted = await controller.action('original-ui:command', { ...payload, expectedRevision });
              if (!accepted) {
                const issue = controller.getSnapshot().playError;
                if (issue) throw Object.assign(new Error(issue.message), { code: issue.code });
              }
              if (accepted) {
                const pending = controller.getSnapshot().play?.pendingAction?.text;
                if (pending !== undefined) { controller.setDraft(pending); inputElement.current?.focus(); }
              }
              if (!accepted) return false;
              return { status: 'completed', ...(source.cardSourceFamily === 'legacy-workshop' ? {} : { result: controller.getSnapshot().play?.commandReceipt?.pipe ?? '' }) };
            },
            layerAction: (id: string) => controller.action(id), messageMutation: (operation: string, payload: any) =>
              !storyCapturePendingRef.current && controller.messageAction(operation, payload, play),
            forkMessage: play?.memoryScope && state.chatForkCapabilities[play.runtimeId] ? (id: string) => {
              if (!storyCapturePendingRef.current && !blocked && controller.getSnapshot().play === play) void controller.fork({ messageId: id });
            } : undefined,
            suggestAction: (id: string) => {
              const current = controller.getSnapshot().play;
              if (current !== play || actionsBlocked || current?.generation.state !== 'idle') return;
              const suggestion = current.agentTavern?.suggestedActions.find((row: any) => row.id === id);
              if (suggestion) controller.setDraft(suggestion.text);
            } }}
          draft={state.draft}
          surfaceEvents={{ authorLoad: (event, currentPlay) => authorSurfaceLifetime.current?.load(event, currentPlay),
            authorError: event => { authorSurfaceLifetime.current?.error(event); setFrameError({ code: 'WORK_SURFACE_LOAD_FAILED', message: '作品界面加载失败，原会话仍保留。' }); },
            messageError: () => setFrameError({ code: 'MESSAGE_SURFACE_LOAD_FAILED', message: '消息的作品显示加载失败，原消息仍保留。' }),
            executionError: () => setFrameError({ code: 'EXECUTION_LOAD_FAILED', message: '运行内核文档加载失败，原会话仍保留。' }),
            layerError: () => setFrameError({ code: 'LAYER_SURFACE_LOAD_FAILED', message: '作品层加载失败，原会话仍保留。' }) }}
        />

        {/* 9. Play input-island extras (rebirth confirm gate, host actions, pendingAction) — :empty hides completely */}
        <div ref={slotIslandExtrasRef} className="rph-island-extras">
          {activeComposerQuote && <MessageQuotePreview quote={activeComposerQuote} blocked={submitDraftPending.current || Boolean(state.playOperation)}
            onClear={() => { setComposerQuote(null); setComposerQuoteError(null); }} />}
          {(composerQuoteError || quoteFailureMessage(state.playError) || (activeComposerQuote && play?.quoteReply !== true)) && <p role="alert" data-region="play-composer-quote-error">
            {composerQuoteError || quoteFailureMessage(state.playError) || quoteFailureMessage({ code: 'QUOTE_UNSUPPORTED' })}</p>}
          {play && <PlayComposerFeedback draft={state.draft} cancelNotice={composerCancelNotice} />}
          {play?.generation?.state === 'cancelled' && (
            <p className="rph-generation-line" role="status">{GENERATION.cancelled}</p>
          )}
          {play?.pendingAction?.text && (
            <div className="rph-session-status">
              <p>此分支停在玩家楼：{play.pendingAction.text}。可以填入原输入继续，也可写新的行动；不会自动生成。</p>
              <button type="button" className="btn-secondary" data-action="fill-pending-input" disabled={Boolean(state.draft.trim())}
                onClick={() => {
                  const live = controller.getSnapshot();
                  if (!live.draft.trim() && live.play?.sessionId === play.sessionId && live.play?.workId === play.workId
                    && live.play?.runtimeId === play.runtimeId) controller.setDraft(play.pendingAction.text);
                }}>填入原输入</button>
            </div>
          )}
          {rebirthNotice && (
            <p className="rph-notice-line" data-region="od-rebirth-notice" role="status">{rebirthNotice}</p>
          )}
          {activePendingRebirth && (
            <div
              className="rph-rebirth-confirm"
              data-region="od-rebirth-confirm"
              data-rebirth-action={activePendingRebirth.actionId}
              role="alertdialog"
              aria-labelledby="od-rebirth-confirm-title"
            >
              <div className="rph-rebirth-confirm-body">
                <strong id="od-rebirth-confirm-title">确认{activePendingRebirth.label}？</strong>
                <p>将提交当前存档的重开操作并推进到下一世；取消、按 Esc 或切换会话都不会修改存档。</p>
              </div>
              <div className="rph-rebirth-confirm-actions">
                <button
                  type="button"
                  className="mrs-quiet"
                  data-rebirth-control="cancel"
                  disabled={rebirthSubmitting}
                  onClick={() => setPendingRebirth(null)}
                >
                  取消
                </button>
                <button
                  type="button"
                  className="mrs-primary"
                  data-rebirth-control="confirm"
                  disabled={actionsBlocked || rebirthSubmitting}
                  onClick={() => void confirmRebirth()}
                >
                  {rebirthSubmitting ? '正在进入下一世…' : `确认${activePendingRebirth.label}`}
                </button>
              </div>
            </div>
          )}
          {workActions.length > 0 && (
            <div className="rph-host-actions-bar" role="group" aria-label="作品操作">
              {workActions.map((act: any) => (
                <button
                  key={act.actionId}
                  type="button"
                  className="rph-host-action-btn"
                  data-play-action={act.actionId}
                  data-qr-scope={act.scope}
                  data-qr-label={act.showLabel}
                  aria-label={act.label}
                  title={act.icon && act.showLabel === false ? act.label : undefined}
                  disabled={actionsBlocked || rebirthSubmitting}
                  onClick={event => void handleHostActionClick(act, event.currentTarget)}
                >
                  {act.icon && <span className={`rph-st-qr-icon ${act.icon}`} aria-hidden="true" />}
                  {(!act.icon || act.showLabel !== false) && act.label}
                </button>
              ))}
            </div>
          )}
          {unmatchedMessageEdits.length > 0 && (
            <details className="rph-message-edits">
              <summary>修改或撤销消息正文（{unmatchedMessageEdits.length}）</summary>
              <div className="rph-host-actions-bar" role="group" aria-label="消息正文操作">
                {unmatchedMessageEdits.map((act: any) => (
                  <button
                    key={act.actionId}
                    type="button"
                    className="rph-host-action-btn"
                    data-play-action={act.actionId}
                    disabled={actionsBlocked || rebirthSubmitting}
                    onClick={event => void handleHostActionClick(act, event.currentTarget)}
                  >
                    {act.label}
                  </button>
                ))}
              </div>
            </details>
          )}
        </div>

        {/* 10. Play inspect panel body */}
        <div ref={slotPlayInspectRef} className="rph-slot-contents">
          {playInspectVisible && activePlayWork && renderInspectCard(activePlayWork, 'play')}
        </div>

        {/* 11. Works category pills */}
        <OpenDesignGalleryCategories slotRef={slotWorksCategoryPillsRef} items={galleryCategories} selected={worksHighlightCategory}
          onToggle={key => setWorksHighlightCategory(current => current === key ? 'all' : key)} />

        {/* 12. Works runtime error strip */}
        <div ref={slotWorksErrorStripRef} className="rph-slot-contents">
          {yunyangResourceErrorBanner}
          {yunyangSelectionService && <section className="rph-works-error-strip" data-region="od-yunyang-entry">
            <button type="button" className="mrs-quiet" onClick={() => setYunyangSelectionOpen(value => !value)} aria-expanded={yunyangSelectionOpen}>完整云养 · 开局问卷</button>
            <div hidden={!yunyangSelectionOpen}>
              <OriginalYunyangSelection controller={yunyangSelectionController} />
              {yunyangSelection.confirmed && <>
                <p role="status">{resourceUnavailable ? '存档界面资源尚未就绪，请查看上方提示。' : yunyangResourceStatus.error?.message ?? (yunyangResourceSelection.readyFor(yunyangSelection.confirmed.target) ? '组合文档已核对，可继续这份原档。' : '开局已确认，等待认证组合文档资源。')}</p>
                <button type="button" className="mrs-quiet" disabled={yunyangResourceStatus.busy} onClick={() => void prepareYunyangResource(yunyangSelection.confirmed)}>核对原档界面资源</button>
                <button type="button" className="mrs-primary" disabled={!yunyangResourceSelection.readyFor(yunyangSelection.confirmed.target) || Boolean(state.playOperation)} onClick={() => void enterConfirmedYunyang()}>继续这份原档</button>
              </>}
            </div>
          </section>}

          {runtimeErrors.length > 0 && (
            <div className="rph-works-error-strip">
              {runtimeErrors.map(({ rid, error }: any) => (
                <ErrorBanner key={rid} error={error} runtimeId={rid} retry={() => void controller.refresh()} />
              ))}
            </div>
          )}
          {state.runtimeIds.flatMap((rid: string) => (state.catalog[rid]?.unavailableWorks ?? []).map((entry: any) => <details key={`${rid}:${entry.index}`} data-region="unavailable-work">
            <summary><strong data-work-availability="damaged">损坏</strong> · {entry.title || entry.workId || `第 ${entry.index + 1} 条作品`} · {runtimeLabel(rid)}</summary>
            <p>{libraryUnavailableWorkMessage(entry)}</p><p>目录第 {entry.index + 1} 条 · {entry.workId ?? '身份缺失'}：{entry.error.message}</p><code>{entry.error.code}</code>
          </details>))}
        </div>

        {/* 13. Works 3D spatial cards world */}
        <OpenDesignGalleryWorld slotRef={slotWorksWorldRef} cards={galleryCards} />

        {/* 14. Works inspect panel body */}
        <div ref={slotWorksInspectRef} className="rph-slot-contents">
          {expandedWork && renderInspectCard(expandedWork, 'works')}
        </div>

        <div ref={slotImportPreflightRef} className="rph-slot-contents">
          <OriginalImportPreflight runtimeStatus={importRuntimeStatus} managedImport={managedImport} />
          {managerFailure?.scope === 'works' && managerFailure.runtimeId === importRuntimeId && <ErrorBanner error={managerFailure.issue} />}
        </div>

        {/* 15–17. Original workshop slots; business decisions and callbacks remain in Root. */}
        <OpenDesignWorkshopView
          home={showWorkshopHome && guidedCardReady && workshopTask === 'create' ? <WorkshopGuidedCard host={guidedCardAuthoring}
            readModel={() => modelActionRef.current({ kind: 'workshop', runtimeId: 'sillytavern', workId: null })}
            onAdopted={refreshWorkshopLibrary} onOpen={startTrialPlay} onClosed={enterLegacyWorkshop} /> : showWorkshopHome ? <WorkshopHomeEntry ports={workshopHome} libraryService={resolvedLibraryService}
            runtimeIds={[activeWorkshopRuntime]} initialPage={workshopTask!} homeRequest={workshopHomeRequest} onPublished={refreshWorkshopLibrary}
            initialWork={workshopTask === 'edit' ? workshopSelection ?? undefined : undefined}
            initialDraftId={workshopTask === 'create' ? workshopResumeDraftId : undefined}
            onSelectWork={activeWorkshopRuntime === 'cooperative-rp-runtime' ? undefined : work => { setWorkshopSelection(work); enterLegacyWorkshop(); setWorkshopSurface('persona'); }}
            onReturnWorkbench={enterLegacyWorkshop} onStartTrialPlay={startTrialPlay} onLegacyWorkshop={enterLegacyWorkshop} /> : null}
          originalCard={<OriginalCardWorkshopHost service={originalCardWorkshop} visible={nav === 'workshop' && !showWorkshopHome && originalCardTab && !assetWorkbenchOpen && !manager}
            tab={basicDraftTab ? 'basic' : worldbookDraftTab ? 'worldbook' : regexDraftTab ? 'regex' : 'source'} sourceFocus={stPresetTab ? 'preset' : 'ui'}
            canSaveFields={Boolean(nativeCardScope)}
            currentPlay={play?.runtimeId === activeWorkshopRuntime && play.workId === workshopSelectedWork?.workId ? { ...play, stShellState: { compiled: stShellSession?.compiled } } : null}
            onSaved={async () => { const current = controller.getSnapshot().play; if (current?.runtimeId === activeWorkshopRuntime && current.workId === workshopSelectedWork?.workId && !await controller.read()) throw new Error(controller.getSnapshot().playError?.message ?? '当前局未确认显示刷新，请返回当前局读取状态。'); }}
            scope={selectionInRuntime && workshopSelectedWork ? { runtimeId: activeWorkshopRuntime, workId: workshopSelectedWork.workId } : null}
            disabled={operating || workshopLoopBusy || currentAuthorPending || Boolean(manager)} />}
           conversation={cardBrowserActive ? workshopSelectedWork && cardBrowserService
            ? <WorkshopCardBrowser key={workshopSelectedWork.workId} host={cardBrowserService} work={workshopSelectedWork}
              disabled={operating || workshopLoopBusy || nativeCurrentAuthorPending || Boolean(storyRemotePending || localStoryPending) || Boolean(manager)}
              onPendingChange={setCardBrowserPending} onAdopted={refreshWorkshopLibrary} onOpen={startTrialPlay} />
            : <p role="status">请从左侧选择一张卡，浏览并编辑卡内容。</p> : editCardActive
            ? <WorkshopEditCard key={workshopSelectedWork.workId} host={editCardService} work={workshopSelectedWork}
              readModel={() => modelActionRef.current({ kind: 'workshop', runtimeId: 'sillytavern', workId: workshopSelectedWork.workId })}
              onAdopted={refreshWorkshopLibrary} onOpen={startTrialPlay} />
            : !showWorkshopHome && showWorkshopAssistant && workshopAgent.ready() ? <ConversationAgentWorkbench agent={workshopAgent} title={`${workshopPage?.title ?? runtimeLabel(activeWorkshopRuntime)} 工坊 Agent`}
            onModelSettings={openFailureModelSettings}
            referenceChoices={allWorks.filter((work: any) => agentRuntimeIds.includes(work.runtimeId))}
            draftPort={agentStore.draftPort(activeWorkshopRuntime, workshopSelectedWork?.workId ?? null)} disabled={operating || workshopLoopBusy || Boolean(manager)}
            defaultPermission={agentDefaultPermission} onDefaultPermission={changeAgentDefault}
            onStructure={workshopTabs.some(tab => tab.key === (isLegacyTemplateRuntime(activeWorkshopRuntime) ? 'basic' : 'persona'))
              ? () => setWorkshopSurface(isLegacyTemplateRuntime(activeWorkshopRuntime) ? 'basic' : 'persona') : undefined} /> : null}
          slots={{ subtabs: slotWorkshopSubtabsRef, rail: slotWorkshopRailRef, content: slotWorkshopContentRef }}
           tabs={!converting && workshopPage ? workshopTabs.map(tab => ({ tab,
            disabled: cardBrowserPending,
            selected: tab.key === (workshopTab?.key ?? workshopSurface), onSelect: () => { setWorkshopTask(null); setWorkshopSurface(tab.key); } })) : []}
          rail={{ head: { collapsed: workshopRailCollapsed, onToggle: () => setWorkshopRailCollapsed(value => !value), onRefresh: () => void controller.refresh(),
            onNew: canOpenWorkshopCreation && !operating && !workshopLoopBusy && !currentAuthorPending ? openWorkshopCreation : undefined,
            onPlay: canInspectWorkshopWork && !operating && !workshopLoopBusy && !currentAuthorPending ? openWorkshopPlay : undefined,
            newLabel: canOpenWorkshopCreation ? operating || workshopLoopBusy ? '正在处理，请稍候' : '新建卡片' : '此底座未连接新建卡片',
            playLabel: canInspectWorkshopWork ? operating || workshopLoopBusy ? '正在处理，请稍候' : workshopWorkIsMounted ? '返回当前游玩' : '在作品库选择存档' : '请选择支持统一游玩的作品' },
            cards: workshopRuntimeWorks.map((w: any) => { const k = workKey(w); return { cardKey: k, title: w.title, coverUrl: w.coverUrl,
              selected: Boolean(workshopSelectedWork && workKey(workshopSelectedWork) === k),
              onSelect: () => { if (cardBrowserPending || storyCapturePendingRef.current||creatorWorkbench?.hasPendingCurrentAuthor?.()) return; setWorkshopNewAuthor(false); setWorkshopSelection(w);
                if (activeWorkshopRuntime === 'cooperative-rp-runtime' && workshopHome?.editHostFor?.(w)) { setWorkshopTask('edit'); setWorkshopSurface('assistant'); setWorkshopHomeRequest(value => value + 1); }
              }, onPreview: () => setWorkshopCoverKey(k) }; }),
            empty: workshopRuntimeWorks.length === 0 && !workshopRailCollapsed,
            cover: workshopCoverWork ? { cardKey: workKey(workshopCoverWork), title: workshopCoverWork.title, coverUrl: workshopCoverWork.coverUrl,
              description: workshopCoverWork.description, systemName: runtimeLabel(workshopCoverWork.runtimeId),
              ready: state.catalog[workshopCoverWork.runtimeId]?.runtime?.state === 'ready', onClose: () => setWorkshopCoverKey(null) } : null }}
          context={{ assistant: showWorkshopAssistant && nav === 'workshop', hidden: Boolean(manager), notice: workshopLoopNotice || (editCardActive
            ? 'Agent 修改只保存到独立工作副本；采用为新作品后才能在新作品中使用，原卡与旧存档保留。'
            : workshopSelectedWork && activeWorkshopRuntime === 'sillytavern'
                ? '修改只保存到草稿。可先试玩，再采用为新作品开局。原卡和旧存档保持不变。'
                : ''),
            text: converting ? '' : workshopSelectedWork
              ? `当前定位：${workshopSelectedWork.title}（${runtimeLabel(workshopSelectedWork.runtimeId)} · ${workshopSelectedWork.workId}）。${editCardActive ? 'Agent 改动逐处核对，采用新增独立作品；可撤回本次修改。' : nativeCardScope && activeWorkshopRuntime !== 'sillytavern' ? '保存明确字段回原卡；不推进已打开剧情，预览用原入口。生效范围以上方回执为准。' : workshopAuthor ? '此处预览并发布独立新版，原作品版本和原档不换绑。' : '此处编辑与预览只作用于独立工作副本，不推进剧情、不静默改写原卡。'}`
              : selectionInRuntime ? `暂未在目录找到《${selectionInRuntime.title}》。请刷新目录，或从左侧重新选择作品。`
                : workshopManagerSupported ? `在 ${runtimeLabel(activeWorkshopRuntime)} 原生界面导入或新建作品。`
                  : `当前查看 ${runtimeLabel(activeWorkshopRuntime)} 工坊。可从左侧列表选择作品，或接入受支持的工坊后端开始新建。`,
            storyCapture: storyCaptureReady&&activeWorkshopRuntime==='dsh-tavern'?{disabled:operating||workshopLoopBusy||nativeCurrentAuthorPending||assetWorkbenchOpen||(storyCaptureOpen&&currentAuthorPending),onClick:()=>{if(!storyCaptureOpen||!storyCapturePendingRef.current)setStoryCaptureOpen(value=>!value);},label:storyCaptureOpen?'收起长剧情':'长剧情改编与续写'}:null,
            assets: assetWorkbenchReady&&activeWorkshopRuntime==='dsh-tavern'?{disabled:operating||workshopLoopBusy||currentAuthorPending||assetWorkbenchOpen,onClick:()=>void openAssets(),
              ...(play?.runtimeId==='dsh-tavern'&&workshopSelectedWork?.runtimeId===play.runtimeId&&workshopSelectedWork.workId===play.workId&&play.sessionId?
                {[nativeAssetWorkbench.ownCardAssetsEnabled===true?'card':'compatibility']:{disabled:operating||workshopLoopBusy||currentAuthorPending||assetWorkbenchOpen,onClick:()=>void openCardAssetsCompatibility()}}:{})}:null,
            nativeEdit: workshopManagerSupported ? { title: play ? '高级兼容入口：将先保存关闭当前游玩，再打开原生管理；常用字段在本工坊编辑' : '高级原生管理兼容入口；常用字段在本工坊编辑',
              disabled: !workshopManagerReady, label: managerOpening ? '正在打开高级原生管理…' : '高级原生管理（兼容）',
              onClick: button => {if(!storyCapturePendingRef.current)void openNativeManagement(activeWorkshopRuntime, 'workshop', button);} } : null,
            returnOrigin: effectiveOrigin ? { title: effectiveOrigin.title, disabled: operating || workshopLoopBusy || currentAuthorPending, onClick: () => void returnToOrigin() } : null,
            returnPlay: play && !effectiveOrigin ? () => setNav('play') : null,
            error: managerFailure?.scope === 'workshop' && managerFailure.runtimeId === activeWorkshopRuntime && <ErrorBanner error={managerFailure.issue} /> }}
          assetWorkbench={assetWorkbenchOpen?<NativeAssetWorkbench service={nativeAssetWorkbench} onClosed={(closedError:any)=>{setAssetWorkbenchOpen(false);setAssetWorkbenchFailure((current:any)=>current===closedError?null:current);}} onError={setAssetWorkbenchFailure} onErrorResolved={(resolvedError:any)=>{setAssetWorkbenchFailure((current:any)=>current===resolvedError?null:current);}}/>:null}
          assetError={assetWorkbenchFailure?<p role="alert">{assetWorkbenchFailure.message}</p>:null}
          storyCapture={storyCaptureReady&&storyCaptureOpen?<WorkshopStoryCapture service={storyCaptureService} scope={storyCaptureScope} busy={operating||workshopLoopBusy||nativeCurrentAuthorPending}
            onPendingChanged={value=>{if(value){
              if(!storyCapturePendingRef.current)storyCaptureHandoffRef.current={service:storyCaptureService,creator:creatorWorkbench,scopeKey:storyCaptureScopeKey(storyCaptureScope)};
              storyCaptureOwnerRef.current=storyCaptureOwnerRef.current??storyCaptureService;
            }else storyCaptureOwnerRef.current=null;storyCapturePendingRef.current=value;setStoryCapturePending(value);}} onAdapted={value=>{
              const context=storyCaptureAdaptationContext(value),handoff=storyCaptureHandoffRef.current,adaptation=parseStoryCaptureAdaptationResult(value);
              storyCaptureHandoffRef.current=null;
              if(!adaptation||adaptation.kind==='cancelled'||!context||context.service!==storyDraftCapture||handoff?.service!==context.service
                ||handoff.creator!==creatorWorkbench||handoff.scopeKey!==context.scopeKey||context.scopeKey!==storyCaptureScopeKey(storyCaptureScope))return;
              setStoryCapturedProject({service:handoff.creator,projectId:adaptation.projectId,result:adaptation,scopeKey:context.scopeKey,binding:adaptation.proposal?.binding});setWorkshopSurface('assistant');
            }} onContinued={async value=>{const current=controller.getSnapshot().play;if(typeof value?.requestId==='string'&&value.requestId&&current?.runtimeId==='dsh-tavern'&&current.workId===value.workId&&current.sessionId===value.sessionId)await controller.read();}} onError={onDiagnostic}/>:null}
          editor={{ nativeCardHidden: basicDraftTab || worldbookDraftTab || regexDraftTab || templateDraftTab || stPresetTab, nativeCard: nav === 'workshop' && !showWorkshopHome && nativeCardScope ? {
            onAgentDraftPort: bindAgentDraftPort,
            service: nativeCardEditing.service, scope: nativeCardScope, disabled: nativeCardWriteBlocked,
            ...(activeWorkshopRuntime === 'agent-tavern' ? { visibleFieldIds: workshopTab?.key === 'uitemplate' ? ['stateSchema', 'ui']
              : workshopTab?.key === 'regex' ? ['regex'] : workshopTab?.key === 'worldbook' ? ['worldbook'] : [...BASIC_CARD_FIELD_IDS, 'guide'] }
              : originalCardTab ? { visibleFieldIds: activeWorkshopRuntime === 'sillytavern'
                ? ['tavernHelper', 'customUi', 'legacyHelperScripts', 'legacyHelperVariables'] : ['uiTemplates'] }
              : activeWorkshopRuntime === 'sillytavern' && workshopTab?.key === 'persona' ? { visibleFieldIds: BASIC_CARD_FIELD_IDS } : {}),
            isWriteBlocked: () => storyCapturePendingRef.current || nativeCardWriteBlocked || workshopLoopBusyRef.current || creatorWorkbench?.hasPendingCurrentAuthor?.() === true,
            onSaved: () => refreshWorkshopLibrary(),
            onPreview: async ({ dto }: any) => {
              if (!nativeCardSelected || nativeCardWriteBlocked || !workshopSelectedWork
                || dto?.scope?.instanceId !== nativeCardScope.instanceId || dto.scope.runtimeId !== nativeCardScope.runtimeId
                || dto.scope.workId !== nativeCardScope.workId || dto.scope.sessionId !== nativeCardScope.sessionId || typeof dto.revision !== 'string') return false;
              const exact = workshopSelectedWork;
              const selection = nativeCardPreviewSelection.current;
              const stillCurrent = () => {
                return nativeCardPreviewSelection.current === selection
                  && !storyCapturePendingRef.current && !creatorWorkbench?.hasPendingCurrentAuthor?.();
              };
              return startTrialPlay({ runtimeId: exact.runtimeId, workId: exact.workId, title: exact.title, intent: 'new', source: 'native-edit', stillCurrent });
            },
          } : null,
            nativeCardNotice: nativeCardScope && !nativeCardSelected ? '当前为目录默认显示。请从左侧明确选择要修改的原卡，才可保存字段。'
              : nativeCardScope && nativeCardWriteBlocked ? '当前作者或原管理操作仍待收束，字段输入保持，暂不可保存。' : '',
            conversion: null,
            fields: !originalCardTab && !nativeCardScope && !showWorkshopAssistant && !originalEditorBridge && !converting && workshopTab ? { key: workshopPageKey + ':' + workshopTab.key,
              props: { page: workshopPageKey, tab: workshopTab.key, label: workshopTab.label, title: workshopSelectedWork?.title, description: workshopSelectedWork?.description,
                advanced: workshopAdvancedOpen, onToggleAdvanced: () => setWorkshopAdvancedOpen(value => !value) } } : null,
            assistantHidden: !showWorkshopAssistant && !originalEditorBridge }}
           authors={{ cooperative: nav === 'workshop' && !showWorkshopHome && workshopAuthor && cooperativeAuthorService ? { originalLayout: true, service: cooperativeAuthorService, chosenWork: workshopSelectedWork,
            busy: operating || workshopLoopBusy, onPublished: refreshWorkshopLibrary,
            onStartTrialPlay: (target: any) => { setWorkshopNewAuthor(!workshopSelectedWork); return startTrialPlay(target); } } : null,
             native: nav === 'workshop' && !showWorkshopHome && !workshopAuthor && creatorWorkbench?.supportsRuntime?.(activeWorkshopRuntime) ? { runtimeId: activeWorkshopRuntime, chosenWork: workshopSelectedWork, origin: effectiveOrigin, livePlay: play,
              onAgentDraftPort: activeWorkshopRuntime === 'dsh-tavern' ? bindAgentDraftPort : undefined,
              visible: showWorkshopAssistant && !manager, showFields: originalEditorBridge,
              renderFields: (workbench: any) => <OriginalWorkshopFields
                page={workshopPageKey} tab={workshopTab?.key === 'worldbook' ? 'worldbook' : 'editor'} label={workshopTab?.label ?? '角色设定与开场白'}
                title={workshopSelectedWork?.title} description={workshopSelectedWork?.description}
                advanced={workshopAdvancedOpen} onToggleAdvanced={() => setWorkshopAdvancedOpen(value => !value)}
                workbench={workbench} onOpenAssistant={() => setWorkshopSurface('assistant')}
              />,
              capturedProject: storyCapturedProject?.service===creatorWorkbench&&storyCapturedProject.scopeKey===storyCaptureScopeKey(storyCaptureScope)?storyCapturedProject:null,
              service: creatorWorkbench, draftStorage: storage, canNativeEdit: workshopManagerSupported, busy: operating || workshopLoopBusy,
              onReturnOrigin: returnToOrigin, onStartTrialPlay: startTrialPlay } : null }}
          manager={manager ? { manager, controller: { finishManager: finishNativeManagement }, busy: managerBusy, showFinishAction: false } : null}
        />

        {/* 18. Original memory chrome with the current-session service below it. */}
        <div ref={slotMemoryTabsRef} className="rph-slot-contents">
           {originalMemoryTabs.filter(tab => tab.id === 'all' || !otherMemoryRuntime && Boolean(currentArchive || memory?.archive)).map(tab => <OriginalMemoryTab key={tab.id} tab={tab}
            selected={memorySection === tab.id} onClick={() => setMemorySection(tab.id)} />)}
        </div>
        <div ref={slotMemorySystemsRef} className="rph-slot-contents">
          {state.runtimeIds.map((id: string) => <OriginalMemoryRuntime key={id} runtimeId={id}
            selected={memoryRuntimeId === id}
            name={originalWorkshopPages[RUNTIME_TO_WORKSHOP_PAGE[id] as keyof typeof originalWorkshopPages]?.title ?? runtimeLabel(id)}
            onClick={() => setMemoryBrowse({ sessionKey: memorySessionKey, runtimeId: id })} />)}
        </div>
        <div ref={slotMemoryContentRef} className="rph-slot-contents">
          <div className="od-player-slice od-standalone-client rph-scoped-feature">
            {transparentMemory.status === 'loading' ? <p role="status">正在核对当前会话的透明记忆绑定…</p>
              : transparentMemory.status === 'error' ? <div className="rph-banner is-error" role="alert">
                <div className="rph-banner-body"><strong>透明记忆绑定尚未确认。</strong><span>{transparentMemory.error?.message}</span>
                  <code>{transparentMemory.error?.code}</code></div>
                <button type="button" className="btn-secondary" onClick={transparentMemory.retry}>重新核对记忆绑定</button>
              </div> : transparentMemory.status === 'unavailable' ? <p role="status">当前会话尚未提供完整的透明记忆范围。</p> : null}
            {['absent', 'ready'].includes(transparentMemory.status) && <OpenDesignMemory
              memory={memory}
              memoryArchive={currentArchive}
              memoryTransparency={transparentMemory.memoryTransparency}
              play={play}
              declaredForPlay={Boolean(play && memoryControlService?.runtimeIds?.includes(play.runtimeId))}
              runtime={play ? runtimeLabel(play.runtimeId) : ''}
              title={activePlayWork?.title ?? play?.workId ?? ''}
              showPlay={() => setNav('play')}
              onArchiveSource={(entry, scope) => {
                const current = controller.getSnapshot().play;
                if (!memorySourceTarget(entry, scope, current)) return;
                setMemorySourceJump({ entry, scope: { ...scope }, revision: current.revision }); setNav('play');
              }}
              section={memorySection}
              browsingOtherRuntime={Boolean(otherMemoryRuntime)}
              showWorks={() => setNav('works')}
            />}
          </div>
        </div>

        {/* 19. Original discovery views alongside the existing operational extension controller. */}
        <OpenDesignExtensionsView
          page={extPage}
          subtabsRef={slotExtensionsSubtabsRef}
          contentRef={slotExtensionsContentRef}
          view={state}
          service={localRuntimeCatalogService}
          installer={installer}
          installation={installation}
          heading={extensionsHeadingRef}
          refresh={() => void controller.refresh()}
        />

        {/* 20. Original model subtabs in the existing settings header. */}
        <OpenDesignSettingsView visible={nav === 'settings'} page={settingsPage}
          slots={{ subtabs: slotSettingsSubtabsRef, content: slotSettingsContentRef, appearance: appearancePanelRef }}
          models={{ service: modelSettings, defaultApplication: modelDefaultApplication, slotConfiguration: connectedSlots, activeTab: activeModelTab, hasCatalog: hasModelCatalog, catalogGeneration: portModelCatalogGeneration ?? undefined, onSelect: setModelTab,
            onConfigurationCommitted: () => { guideFacts.refresh(); return controller.refresh(); },
            onOpenDiagnostics: () => { setExtPage('systems'); setNav('extensions'); openNavigationDrawer('extensions'); void controller.refresh(); } }}
          modelUsage={modelUsage}
          mediaPlugins={connectedMediaPlugins?.readSettings ? connectedMediaPlugins : undefined}
          writingPresets={writingPresets ? { service: writingPresets, onChanged: () => setWritingPresetGeneration(value => value + 1) } : undefined}
          dataRecovery={dataRecovery} installationRollback={installationRollback}
          portableBackupAvailable={Boolean(ecosystem?.portableBackup)}
          appearanceMarkup={originalAppearanceMarkup} />

        {/* 21. Quick Find results */}
        <div ref={slotQuickFindResultsRef} className="rph-slot-contents">
          {quickFindMatches.length === 0 ? <OriginalQuickFindEmpty /> : quickFindMatches.map(w => <OriginalQuickFindResult
            key={workKey(w)} cardKey={workKey(w)} title={w.title}
            system={originalWorkshopPages[RUNTIME_TO_WORKSHOP_PAGE[w.runtimeId] as keyof typeof originalWorkshopPages]?.title ?? runtimeLabel(w.runtimeId)}
            onPick={() => pickQuickFindWork(w)} />)}
        </div>

        {/* 22. Toast region */}
        <div ref={slotToastRegionRef} className="rph-slot-contents">
          {toast && <div className={originalToastClass}>{toast}</div>}
        </div>
      </div>
    </div>
    </CoverCatalog>
  );
}

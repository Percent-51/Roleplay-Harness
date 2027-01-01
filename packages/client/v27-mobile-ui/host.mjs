import { contextMeterSession } from '../runtime-shell/context-meter-session.mjs';
import { mergeMobilePreflightRetry } from '../runtime-shell/png-import-selection.mjs';
import {
  extractStInterruptedHint,
  sameExactStInterruptedScope,
  interpretStInterruptedInspection,
  resolveStDraftRestore,
  canExecuteStInterruptedAction,
  verifyStDeleteMessageReceipt,
  classifyStDeleteMessageError,
  describeStDeleteReconcileRead,
  captureVerifiedStInterruptedState
} from '../v17-desktop-ui/st-interrupted-recovery.mjs';
import {
  isValidAppendApprovalRequest,
  buildAppendApprovalBannerKey,
  verifyAppendApprovalStillActive,
  createAppendApprovalBannerElement
} from '../v17-desktop-ui/st-append-approval-helpers.mjs';
import { isLegacyLwWorkV1 } from '../v17-desktop-ui/lw-protocol-guard.mjs';
import { mountTemplateRefreshOffer } from '../v17-desktop-ui/st-template-refresh-helpers.mjs';
import { mountFooterStateResultBanner } from '../v17-desktop-ui/footer-state-review.mjs';
import {
  normalizeGlobalExternalAccess,
  verifySaveGlobalExternalAccessReceipt,
  verifySetCardExternalAccessReceipt,
  formatModelOutputCapError
} from '../v17-desktop-ui/external-access-helpers.mjs';
import {
  ST_REGEX_PLACEMENT_OPTIONS,
  inferStGlobalRegexScopeMode,
  normalizeStGlobalRegexRow,
  validateStGlobalRegexInput,
  verifySetRegexEnabledReceipt,
  formatStGlobalRegexScope,
  formatStGlobalRegexScopeDetail
} from '../v17-desktop-ui/st-global-regex-helpers.mjs';
import {
  buildStSamplingResetPatch,
  buildStGenerationSamplingResetPatch
} from '../v17-desktop-ui/engine-diy-helpers.mjs';
import {
  resolveInlineDialogKeyAction,
  createOneShotDialogGuard,
  isVerifiedSaveRegexReceipt,
  isVerifiedDeleteRegexReceipt
} from '../v17-desktop-ui/inline-dialog-helpers.mjs';
import {
  mergePersonaPrefsFromBackend,
  stripUserPersonaFromOrdinaryPrefs,
  buildSavePersonasPayload,
  formatPersonasSaveError
} from '../v17-desktop-ui/persona-prefs-helpers.mjs';
import {
  normalizeMessageMediaAttachments,
  buildTurnMediaGeneratePayload,
  mergeGeneratedMediaAttachments,
  formatTurnMediaError,
  computeMessageFloorFingerprint,
  captureTurnMediaTarget,
  isTurnMediaTargetStillCurrent,
  findMatchingAudioAttachment,
  resolveGeneratedSpeechScope,
  normalizeTurnMediaLayout,
  buildTurnMediaPlacementBinding,
  buildTurnMediaPlacePayload,
  formatTurnMediaPlacementError,
  isLowercaseUuid,
  createLowercaseUuid,
  normalizeTurnImageRequests,
  findBlockImageRequest,
  buildTurnBlockImageGeneratePayload,
  formatTurnBlockImageError
} from '../v17-desktop-ui/media-attachments-helpers.mjs';
import {
  buildTranslationBindingKey,
  extractAutoTranslationView,
  extractManualTranslationResult,
  extractVisibleTextForTranslation,
  isPlainProseStDisplay,
  isPlainProseStHtml,
  isRawStaticHtmlDocumentOrControls,
  canReplaceStPlainWithTranslation,
  sanitizeStPlainDisplayHtml,
  extractStManualTranslationSource,
  doesAutoTranslationMatchTarget,
  resolveEffectiveTranslationTargetLang,
  isTranslationResponseStillValid
} from '../v17-desktop-ui/translation-segments-helpers.mjs';
import {
  parseOptionalNumber,
  parseOptionalBoolean,
  buildPreservedStPresetSave,
  applyStPresetWorldInfoSave,
  readStPresetSamplingFields,
  readStPresetWorldInfoFields,
  computeReorderedIds,
  isVerifiedReorderReceipt
} from '../v17-desktop-ui/st-preset-sampling-helpers.mjs';
import { buildStPromptPreviewRows } from '../v17-desktop-ui/st-preset-audit-helpers.mjs';
import {
  resolveStViewedPreset,
  findNewlyImportedPreset
} from '../v17-desktop-ui/engine-diy-helpers.mjs';
import {
  classifySaveCardSyncFailure,
  buildAtAgentHintDraftRequest,
  appendDraftVerbatim
} from '../v17-desktop-ui/workshop-sync-error-helpers.mjs';
import {
  parseVerifiedModelHabitsReceipt,
  isMatchingModelHabitsReceipt
} from '../v17-desktop-ui/model-habits-helpers.mjs';
import {
  verifyContextInsightReceipt,
  verifyPluginEnabledReceipt,
  setVerifiedPluginFlag,
  verifyPlayerMemorySettingsReceipt,
  verifyRenderDepthReceipt,
  verifyStCompatReceipt,
  verifyRegexPolicyReceipt
} from '../v17-desktop-ui/plugin-toggle-helpers.mjs';
import {
  canSendOnEditChat,
  createBlankEditChatSession,
  buildEditChatInteractionTarget,
  reconcileEditChatInteractionsResponse,
  canSubmitEditChatInteraction
} from '../v17-desktop-ui/workshop-conversation.mjs';
import {
  canClearWorkshopDraftAfterConfirm,
  createWorkshopEditChatController,
  getRecoverableEditChatInput,
  isEligibleWorkshopEditChatWork,
  resolveEditChatInputRestore
} from '../v17-desktop-ui/workshop-edit-chat-controller.mjs';
import { lwnScope, lwnRecoveryFork } from '../runtime-shell/lwn-play.mjs';
import { createProviderDrafts } from '../runtime-shell/plugin-provider-drafts.mjs';
import { createPlayDrafts } from '../runtime-shell/play-drafts.mjs';
import { createActionChoicesPreference } from '../runtime-shell/action-choices-preference.mjs';
import { draftKey, historyInput, supportsHistory, openArchiveReader } from '../runtime-shell/play-history-session.mjs';
import { openLearning, deriveWritingPreset } from '../runtime-shell/play-learning.mjs';
import { createSlotEditor, modelKey, selectionOf, catalogModels, playableModelKeys } from '../runtime-shell/role-model-client.mjs';
import { promptDraft, editBlock, savedBlocks, importStPreset } from '../runtime-shell/st-prompt-blocks.mjs';
import { formatUnavailableSaveReason } from '../v17-desktop-ui/inspect-saves.mjs';
import { greetingTitle, workSynopsis, saveTitle, playerError, formatProviderDiagnoseResult, formatCapabilityProbeResult, formatMediaPromptNotice } from '../runtime-shell/friend-beta-experience.mjs';
import { applyRemoteIntent } from '../runtime-shell/work-remote-access.mjs';
import {
  clearPendingOperation,
  createOperationId,
  isUncertainReceiptError,
  loadPendingOperation,
  reconcilePendingOperation,
  savePendingOperation
} from '../runtime-shell/operation-receipts.mjs';
import {
  isLocalPluginsSupported,
  inspectDirectPlay, importCardOnce,
  isArchiveAuditSupported,
  listLocalPluginsSafe,
  installLocalPluginZipSafe,
  enableLocalPluginWithReview,
  extractImportWarnings,
  formatArchiveAuditSummary
} from '../runtime-shell/batch2-clients.mjs';
import { saveAtOptions, lwForm, lwTiers, lwPresetForSave, saveLwOptions, chooseLwPreset } from '../runtime-shell/play-options.mjs';
import { lwStageResult, readAfterSettlement } from '../runtime-shell/settlement-diagnostic.mjs';
import { atSettlementIssue, atSettlementResult, createAtMessageEditor, createAtStageReview, sameAtSession } from '../v17-desktop-ui/at-message-actions.mjs';
import {
  isTransportDropError,
  resolveRecoveryBranchId,
  normalizeRecoveryScope,
  buildPlayReadQuery,
  canAcknowledgeRecovery, discoverAtSend, samePlayRecoveryScope,
  interpretPlayRecoveryOutcome,
  evaluatePlaySubmitGuard,
  savePendingPlayClue,
  findPendingPlayClue,
  clearPendingPlayClue
} from '../runtime-shell/play-recovery.mjs';
import { watchReadingProgress } from '../runtime-shell/play-reading-progress.mjs';
import {
  inspectWorldbookSelection,
  normalizeWorldbookKeepNumbers,
  evaluateWorldbookProposalDecision,
  evaluateProposalBatchApproval,
  buildProposalIdentitySignature
} from './workshop-draft.mjs';
import { collectStageApps } from '../runtime-shell/st-stage-app-host.mjs';
import { formatUserFriendlyModelError, formatWorkTitleBrackets, redactHostPaths } from '../v17-desktop-ui/onboarding-presets.mjs';
import {
  isSafeModeActive,
  describeRestoreStatus,
  runMaintenance,
  buildStSwipeBinding,
  formatStSwipeHistoryError
} from '../runtime-shell/archive-maintenance-client.mjs';
import {
  formatStVariableRepairError,
  isLostReceiptError,
  getStRepairTarget,
  flattenEditableLeaves,
  buildManualRepairPatch,
  buildBlockRepairPatch,
  buildSubmitRepairPatch,
  createStVariableUndoStore,
  reconcileLostStVariableRepair
} from '../runtime-shell/st-variable-repair.mjs';
import { createLazyCoverLoader } from '../runtime-shell/lazy-cover-loader.mjs';
import { watchStTemporaryNarrative } from '../v17-desktop-ui/st-mvu-stream-preview.mjs';
import { newSaveOpening, publishedOpenings } from '../v17-desktop-ui/new-save-openings.mjs';
import { isTrialInteraction, trialChoice, trialMatchesDraft, trialOpenings, trialRequest, plainStDisplay, rereadTrial } from '../v17-desktop-ui/workshop-trial.mjs';
import { adoptionStatus, canUpdateOriginalWork, createWorkshopAdoptionHistory } from '../v17-desktop-ui/workshop-adoption-history.mjs';
import {
  clearWorkshopInputDraft,
  createWorkshopRunTracker,
  hasUnresolvedSubagents,
  loadWorkshopInputDraft,
  normalizeUnresolvedSubagentIds,
  preserveInputOnFailure,
  saveWorkshopInputDraft,
  supportsWorkshopEditReviewRecovery,
  supportsWorkshopReviewCopy,
  supportsWorkshopRunRecovery
} from '../v17-desktop-ui/workshop-run-recovery.mjs';
import {
  formatPortableExportReceipt,
  summarizePortableRestoreReceipt,
  formatPortableExportError,
  formatPortableRestoreError
} from '../v17-desktop-ui/portable-backup-status.mjs';
import {
  clearAtAuthorStateConfirmation,
  applyAtAuthorStateSelection,
  describeAtAuthorStateReceipt,
  formatAtAuthorStateError
} from '../v17-desktop-ui/at-author-state-optin.mjs';
import {
  createSceneAudioPlayerController,
  normalizeSceneAudioTracks,
  resolveSceneAudioAssetUrl,
  saveVerifiedSceneAudioSettings
} from '../v17-desktop-ui/scene-audio-helpers.mjs';
import {
  supportsBundledPlugins,
  supportsLocalPluginExecution,
  readLocalPluginExecutionState,
  setLocalPluginExecutionState,
  loadBundledPluginStates,
  resolveBundledPluginState,
  installBundledPluginForReview,
  enableBundledPluginAfterConsent,
  disableBundledPluginAndVerify,
  BUNDLED_PLUGIN_IDS
} from '../v17-desktop-ui/bundled-plugin-consent.mjs';
import {
  appendPassiveDraftText,
  applyConfirmedPassiveDraftToInput,
  createDeclarativePanelController,
  createPassiveDeclarativePanelController,
  selectPassiveDeclarativePanel,
  selectPassiveDraftOffers,
  shouldSuppressUserFloorPanel
} from '../v17-desktop-ui/declarative-panel-view.mjs';
import {
  buildPlayPanelStructureSignature
} from '../v17-desktop-ui/panel-render-signature.mjs';
import {
  createLwStageV2Controller,
  isLwStageV2Snapshot,
  resolveStagePlacement,
  formatPackageInspectSummary,
  normalizeHostComposer
} from '../v17-desktop-ui/lw-stage-v2-client.mjs';
import {
  extractLwPackagePreviewMetadata,
  cacheLwPackageCover,
  readCachedLwPackageCover
} from '../runtime-shell/lw-package-preview.mjs';
import {
  createWorkshopV2Controller,
  renderAuthorMemoryPanel,
  renderHealthAuditPanel,
  renderStageProjectPanel
} from '../v17-desktop-ui/workshop-v2-ide.mjs';
import { createLwInput } from '../runtime-shell/lw-failed-input.mjs';
import { createAtPanelDispatch, interactionCapabilities, syncInteractionGrants } from '../runtime-shell/at-panel-dispatch.mjs';
import { createAtDisplayWindow, openingDisplayTemplate } from '../runtime-shell/at-display-window.mjs';
import { isCurrentStAction } from '../runtime-shell/st-shell-host-projection.mjs';
import { createAtTrialPermissionReader } from '../runtime-shell/at-trial-permission.mjs';
import { chooseLocalTemplates, localTemplates, sameTemplateSource } from '../runtime-shell/template-choice.mjs';
import { createTemplateView, hasActionablePlayDiagnostics, needsLocalTemplate, summarizePlayDiagnostics, toggleTemplateSwitch } from '../v17-desktop-ui/template-view.mjs';
import { openPlayRequestInspector } from '../runtime-shell/play-request-inspector.mjs';
import {
  isHighCompatMode,
  buildWorkshopPrecheckRequest,
  verifyWorkshopPrecheckReply,
  formatWorkshopPrecheckError,
  normalizeCardCapabilities,
  canUseRollPoolProjection,
  normalizeStScriptGrants,
  parseScriptPathsText,
  clampScriptHistoryLimit,
  clampScriptMaxTokens,
  formatStCapabilityError,
  evaluateModelInvokedRecovery,
  formatAgentToolBlockedError
} from '../runtime-shell/card-capabilities-v11.mjs';
import {
  normalizePanelGenerateArgs,
  runStPanelGenerationBridge,
  formatStPanelGenerateError
} from '../runtime-shell/st-panel-generation.mjs';
import {
  isFormalLwSnapshot,
  buildLwSessionScope,
  getLwExpectedRevision,
  isLwChroniclerBusy,
  extractLwEligibleActors,
  formatLwSessionControlError
} from '../runtime-shell/lw-session-controls.mjs';
import { canChooseWritingPreset, openWritingPresets, setAtWritingDefault } from '../runtime-shell/play-writing.mjs';
import { saveExportBlob } from '../runtime-shell/file-export.mjs';
import { brandAsset, getDefaultCoverForWork } from './brand-assets.mjs';
import { expandGreeting, escapeHtml, renderMobileDisplayMarkup, renderMobileMarkdown } from './fixes.mjs';
import {
  workshopCardUiData,
  extractWorkshopCardExtensions,
  buildAtNativeHelperPayload,
  mergeWorkshopUiCard,
  workshopWorldbookUiEntry,
  workshopCanEdit,
  workshopHelperScriptUiEntry,
  isNativeAtWorkshopCard,
  computeAtFieldChanges,
  readWorkshopCardSynopsis,
  orderProposalsForBatchApproval,
  normalizeWorkshopRegexMirror,
  describeWorkshopRegexMirrorNotice,
  verifyWorkshopRegexMirrorReverify
} from '../v17-desktop-ui/workshop-session.mjs';
import { createPlayPanelLifecycleController, disposePanelHandle } from '../runtime-shell/play-panel-lifecycle.mjs';
import { createMemoryLayer2Session } from '../runtime-shell/memory-layer2-session.mjs';
import { createLwDifficultyTrainerSession, LW_DIFFICULTY_LABELS } from '../runtime-shell/lw-difficulty-trainer-session.mjs';
import { createStoryBookSession } from '../runtime-shell/story-book-session.mjs';
import { createCardUpgradeSession } from '../runtime-shell/card-upgrade-session.mjs';
import { createMobilePanelVirtualizer } from './panel-virtualizer.mjs';
import { openAtRuleReview, reviewImportedCard } from '../v17-desktop-ui/at-rules.mjs';
import { openAutoDraft } from '../runtime-shell/workshop-auto-draft.mjs';
import {
  isUnifiedMemoryBinding,
  makeMemoryRequestId,
  primaryMemoryCollections,
  hasSourcesCollection,
  hasCapabilityAction,
  hasItemAction,
  resolveMemorySourceTarget,
  classifyMemoryError
} from '../v17-desktop-ui/rph-memory-client.mjs';

const runtimeIds = ['sillytavern', 'agent-tavern', 'cooperative-rp-runtime'];
const systemId = runtime => ({ sillytavern: 'st', 'cooperative-rp-runtime': 'coop' })[runtime] || runtime;
const mapRuntimeIdToInsightScene = (runtimeId, fallback = 'st') =>
  runtimeId === 'sillytavern' ? 'st'
    : runtimeId === 'agent-tavern' ? 'at'
    : (runtimeId === 'cooperative-rp-runtime' || runtimeId === 'living-world') ? 'lw'
    : fallback;
const protocolToApiFormat = protocol => protocol === 'anthropic' ? 'anthropic' : protocol === 'openai-responses' ? 'responses' : protocol === 'gemini' ? 'gemini' : 'chat';
const apiFormatToProtocol = apiFormat => apiFormat === 'anthropic' ? 'anthropic' : apiFormat === 'responses' ? 'openai-responses' : apiFormat === 'gemini' ? 'gemini' : 'openai-completions';
const unwrap = value => {
  if (value?.ok === false) throw Object.assign(new Error(value.error?.message || '操作未能完成，请稍后重试'), value.error);
  return value?.ok === true && Object.hasOwn(value, 'value') ? value.value : value;
};
const unwrapOptional = value => {
  if (!value || typeof value !== 'object') return null;
  if (value.ok === false) return null;
  return value.ok === true && Object.hasOwn(value, 'value') ? value.value : value;
};
const requestId = () => globalThis.crypto.randomUUID();

const imageStyles = { natural: '自然', photorealistic: '写实', anime: '日系动画', impasto: '厚涂', watercolor: '水彩' };

export function createMobileProviderForms(state) {
  const drafts = { translation: createProviderDrafts('translation'), image: createProviderDrafts('image') };
  const saved = {};
  const current = kind => kind === 'image'
    ? { provider: state.imgChannel, endpoint: state.imgUrl, model: state.imgModelId }
    : { provider: state.trans.provider, endpoint: state.trans.url, model: state.trans.model };
  function select(kind, provider) {
    const { endpoint, model } = drafts[kind].select(provider);
    if (kind === 'image') Object.assign(state, { imgChannel: provider, imgUrl: endpoint, imgModelId: model,
      imgApiKey: '', imgRetention: saved.image?.provider === provider ? saved.image.credentialRetention : 'process', imgTestOutput: null });
    else Object.assign(state.trans, { provider, url: endpoint, model, apiKey: '' });
    (state.pluginVerified ||= {})[kind === 'image' ? 'plg-image-gen' : 'plg-translate'] = false;
  }
  return {
    saved,
    load(kind, row) {
      if (row?.endpoint) {
        saved[kind] = row;
        drafts[kind].remember({ ...row, configured: row.keyState === 'configured' });
      }
      select(kind, row?.provider || 'openai-compatible');
    },
    switchTo(kind, provider) {
      const old = current(kind);
      if (old.provider === provider) return;
      drafts[kind].remember({ ...old, configured: saved[kind]?.provider === old.provider && saved[kind].keyState === 'configured' });
      select(kind, provider);
    },
    matches(kind) {
      const row = current(kind);
      const active = saved[kind];
      if (!active || (kind === 'image' ? state.imgApiKey : state.trans.apiKey)) return false;
      return row.provider === active.provider && row.endpoint === active.endpoint
        && ((kind === 'translation' && row.provider !== 'openai-compatible') || row.model === (active.model || ''));
    },
  };
}

function requireSettings(receipt) {
  const settings = unwrap(receipt);
  if (settings === null) throw new Error('操作未能完成，请稍后重试');
  return settings;
}

export function createMobileHost({ api, state, providerForms = createMobileProviderForms(state), instanceId, render, showToast, getCard, pushRoute, renderSheet, getActiveWsSession, getActiveGaSession }) {
  const { saved } = providerForms;
  let translationOptions = {};
  const deletingRegexIds = new Set();
  const togglingRegexIds = new Set();
  const regexMutationSeq = new Map();
  let personaDirectoryRevision = null;
  let personaDirectoryLoaded = false;
  let personaDirectoryHasEntries = false;
  let personaSaveInFlight = false;
  const panelLifecycle = createPlayPanelLifecycleController();
  const panelVirtualizer = createMobilePanelVirtualizer({ maxLivePanels: 5, disposeHandle: disposePanelHandle });
  const declarativePanels = createDeclarativePanelController({
    mountStaticHtmlFrame: (opts) => api.mountStaticHtmlFrame(opts)
  });
  const passiveDeclarativePanelCtrl = createPassiveDeclarativePanelController();
  let passivePanelGeneration = 0;
  let mountedPassiveGeneration = -1;
  let mountedPassiveKey = '';
  let pendingPassiveDraftOffer = null;
  let pendingPassiveDraftOfferSeq = 0;
  function getPassiveMountKey(card) {
    if (!card) return '';
    const safety = state.cardSafetyById?.[card.id];
    const grants = state.cardGrantsById?.[card.id];
    const caps = card.cardCapabilities;
    const isTrialCard = host?.trial?.card === card;
    const trialGrant = isTrialCard ? (host.trial.permission?.grants?.card_iframe ?? '') : '';
    const trialDynamicGrant = isTrialCard ? (host.trial.permission?.grants?.panel_dynamic_code ?? '') : '';
    const trialClosing = isTrialCard && host.trial.closing ? '1' : '0';
    return [
      card.id,
      safety?.passiveHidden === true ? '1' : '0',
      Boolean(state.plainTextMode || state.playPlainTextMode) ? '1' : '0',
      Boolean(state.hidePassivePanel || state.passivePanelHidden) ? '1' : '0',
      passivePanelGeneration,
      safety?.enhancedUi === false ? '0' : '1',
      grants?.card_iframe ?? '',
      grants?.panel_dynamic_code ?? '',
      caps?.defaultSandbox ?? '',
      caps?.states?.card_iframe ?? '',
      caps?.states?.panel_dynamic_code ?? '',
      caps?.sessionId ?? '',
      caps?.branchId ?? '',
      trialGrant,
      trialDynamicGrant,
      trialClosing
    ].join('::');
  }
  function samePassiveCardIdentity(expected, actual) {
    if (!expected || !actual || typeof expected !== 'object' || typeof actual !== 'object') return false;
    for (const k of ['workspaceId', 'runtimeId', 'workId', 'cardRevision']) {
      if (typeof expected[k] !== 'string' || !expected[k]) return false;
      if (expected[k] !== actual[k]) return false;
    }
    return true;
  }
  function isValidFourFieldPassiveCardIdentity(id) {
    if (!id || typeof id !== 'object' || Array.isArray(id)) return false;
    for (const k of ['workspaceId', 'runtimeId', 'workId', 'cardRevision']) {
      if (typeof id[k] !== 'string' || !id[k]) return false;
    }
    return true;
  }
  function resolveExpectedPassiveCardIdentity(activeSnap) {
    if (!activeSnap || typeof activeSnap !== 'object') return { valid: true, identity: null };
    const stateId = activeSnap.stShellState?.cardIdentity;
    const uiId = activeSnap.cardUiIdentity;
    const hasState = stateId !== undefined;
    const hasUi = uiId !== undefined;
    if (!hasState && !hasUi) return { valid: true, identity: null };
    if (hasState && !isValidFourFieldPassiveCardIdentity(stateId)) return { valid: false, identity: null };
    if (hasUi && !isValidFourFieldPassiveCardIdentity(uiId)) return { valid: false, identity: null };
    if (hasState && hasUi && !samePassiveCardIdentity(uiId, stateId)) return { valid: false, identity: null };
    const identity = hasState ? stateId : uiId;
    if (activeSnap.cardRevision !== undefined && (typeof activeSnap.cardRevision !== 'string' || !activeSnap.cardRevision || activeSnap.cardRevision !== identity.cardRevision)) {
      return { valid: false, identity: null };
    }
    return { valid: true, identity };
  }
  function resolveAuthoritativePassiveCardIdentity(snap) {
    if (!snap || typeof snap !== 'object') return null;
    const outerIdentity = snap.cardUiIdentity;
    const stateIdentity = snap.stShellState?.cardIdentity;
    if (!samePassiveCardIdentity(outerIdentity, stateIdentity)) return null;
    if (snap.cardRevision !== undefined && (typeof snap.cardRevision !== 'string' || !snap.cardRevision || snap.cardRevision !== stateIdentity.cardRevision)) {
      return null;
    }
    return stateIdentity;
  }
  function clearPendingPassiveDraftOffer() {
    if (!pendingPassiveDraftOffer) return;
    const prev = pendingPassiveDraftOffer;
    pendingPassiveDraftOffer = null;
    prev.consumed = true;
    try {
      if (prev.inputEl && typeof prev.inputEl.removeEventListener === 'function') {
        prev.inputEl.removeEventListener('input', prev.onInputEdit);
        prev.inputEl.removeEventListener('change', prev.onInputEdit);
      }
    } catch { /* ignore */ }
    try { prev.uiEl?.remove?.(); } catch { /* ignore */ }
  }
  function isSamePassiveOfferScope(a, b) {
    if (!a || !b) return false;
    for (const field of ['workspaceId', 'runtimeId', 'workId', 'sessionId', 'branchId']) {
      if (!a[field] || a[field] !== b[field]) return false;
    }
    return true;
  }
  function hasLivePassiveDraftOffer(snap, opts, panelId, offer) {
    if (!snap || !opts || !panelId || !offer) return false;
    const verified = selectPassiveDraftOffers(snap, opts);
    return Boolean(
      verified
      && verified.panelId === panelId
      && verified.offers.some((o) => (
        o.index === offer.index
        && o.label === offer.label
        && o.text === offer.text
        && (o.completedClass || null) === (offer.completedClass || null)
      ))
    );
  }
  function handlePassiveDraftOfferRequest(req, card, snapshot) {
    clearPendingPassiveDraftOffer();
    const verifyTarget = req?.verifyTarget;
    if (!req?.offer || !card || !snapshot || typeof verifyTarget !== 'function' || !verifyTarget()) return;
    const inputEl = document.getElementById('m-play-input');
    if (!inputEl || inputEl.isConnected === false || inputEl.disabled || inputEl.readOnly) return;
    const initialDraft = String(inputEl.value ?? '');
    const previewText = appendPassiveDraftText(initialDraft, req.offer.text);
    const expectedSnapshot = host.snapshots?.[card.id] || null;
    const expectedCardIdentity = resolveAuthoritativePassiveCardIdentity(expectedSnapshot);
    if (!expectedSnapshot || !expectedCardIdentity) return;
    const expectedCardRevision = expectedCardIdentity.cardRevision;
    const offerOpts = {
      expectedScope: req.scope,
      expectedRevision: expectedSnapshot?.revision,
      expectedCardIdentity,
      expectedCardRevision,
      requestGeneration: req.requestGeneration,
      activeGeneration: passivePanelGeneration,
      enhancedUiEnabled: state.cardSafetyById?.[card.id]?.passiveHidden !== true,
      plainTextMode: Boolean(state.plainTextMode || state.playPlainTextMode),
      hidden: Boolean(state.hidePassivePanel || state.passivePanelHidden)
    };
    if (!hasLivePassiveDraftOffer(expectedSnapshot, offerOpts, req.panelId, req.offer)) {
      return;
    }
    const pendingToken = ++pendingPassiveDraftOfferSeq;
    const pending = {
      pendingToken,
      verifyTarget,
      expectedSnapshot,
      expectedCardIdentity,
      markCompleted: typeof req.markCompleted === 'function' ? req.markCompleted : null,
      offer: req.offer,
      panelId: req.panelId,
      scope: req.scope,
      revision: req.revision,
      requestGeneration: req.requestGeneration,
      snapshotToken: req.snapshotToken,
      cardId: card.id,
      initialDraft,
      hasEdited: false,
      inputEl,
      consumed: false,
      onInputEdit: null,
      uiEl: null
    };
    pending.onInputEdit = () => {
      if (!pending.consumed) pending.hasEdited = true;
    };
    if (typeof inputEl.addEventListener === 'function') {
      inputEl.addEventListener('input', pending.onInputEdit);
      inputEl.addEventListener('change', pending.onInputEdit);
    }
    const doc = inputEl.ownerDocument || document;
    const bar = doc.createElement('div');
    bar.className = 'm-passive-draft-confirm';
    bar.setAttribute('data-m-passive-draft-confirm', '');
    bar.setAttribute('role', 'dialog');
    bar.setAttribute('aria-label', '确认追加到草稿');

    const titleEl = doc.createElement('div');
    titleEl.className = 'm-passive-draft-confirm-title';
    titleEl.textContent = '确认将建议追加到草稿';

    const offerEl = doc.createElement('div');
    offerEl.className = 'm-passive-draft-confirm-offer';
    offerEl.setAttribute('data-m-passive-draft-text', '');
    offerEl.textContent = req.offer.text;

    const previewEl = doc.createElement('pre');
    previewEl.className = 'm-passive-draft-confirm-preview';
    previewEl.setAttribute('data-m-passive-draft-preview', '');
    previewEl.textContent = previewText;

    const noteEl = doc.createElement('div');
    noteEl.className = 'm-passive-draft-confirm-note';
    noteEl.textContent = '仅追加到输入框草稿，不会自动发送或执行命令。';

    const actionsEl = doc.createElement('div');
    actionsEl.className = 'm-passive-draft-confirm-actions';

    const confirmBtn = doc.createElement('button');
    confirmBtn.type = 'button';
    confirmBtn.className = 'm-btn m-btn-primary';
    confirmBtn.setAttribute('data-m-passive-draft-action', 'confirm');
    confirmBtn.textContent = '确认追加到草稿';

    const cancelBtn = doc.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'm-btn';
    cancelBtn.setAttribute('data-m-passive-draft-action', 'cancel');
    cancelBtn.textContent = '取消';

    cancelBtn.addEventListener('click', () => {
      if (pendingPassiveDraftOffer === pending) clearPendingPassiveDraftOffer();
    });
    confirmBtn.addEventListener('click', (ev) => {
      if (!ev || ev.isTrusted !== true) return;
      if (pendingPassiveDraftOffer !== pending || pending.consumed || pending.pendingToken !== pendingPassiveDraftOfferSeq) return;
      pending.consumed = true;
      const hadEdited = pending.hasEdited;
      const expectedDraft = pending.initialDraft;
      const targetStillValid = typeof pending.verifyTarget === 'function' && pending.verifyTarget() === true;
      clearPendingPassiveDraftOffer();
      const liveCard = typeof activeCard === 'function' ? activeCard() : card;
      const liveSnap = host.snapshots?.[pending.cardId] || null;
      const liveBound = liveSnap?.archiveBinding?.scope || liveSnap?.memoryScope || null;
      const liveScope = {
        workspaceId: String(liveBound?.workspaceId ?? liveCard?.workspaceId ?? ''),
        runtimeId: String(liveCard?.runtimeId || liveSnap?.runtimeId || ''),
        workId: String(liveCard?.workId || liveSnap?.workId || ''),
        sessionId: String(liveCard?.sessionId || liveSnap?.sessionId || ''),
        branchId: String(liveCard?.branchId || resolveRecoveryBranchId(liveSnap, null) || '')
      };
      const liveCardIdentity = resolveAuthoritativePassiveCardIdentity(liveSnap);
      const offerStillPresent = Boolean(
        liveSnap
        && liveSnap === pending.expectedSnapshot
        && hasLivePassiveDraftOffer(liveSnap, {
          expectedScope: liveScope,
          expectedRevision: liveSnap?.revision,
          expectedCardIdentity: pending.expectedCardIdentity,
          expectedCardRevision: pending.expectedCardIdentity?.cardRevision,
          requestGeneration: pending.requestGeneration,
          activeGeneration: passivePanelGeneration,
          enhancedUiEnabled: state.cardSafetyById?.[pending.cardId]?.passiveHidden !== true,
          plainTextMode: Boolean(state.plainTextMode || state.playPlainTextMode),
          hidden: Boolean(state.hidePassivePanel || state.passivePanelHidden)
        }, pending.panelId, pending.offer)
      );
      const stillValid = Boolean(
        targetStillValid
        && liveSnap
        && liveSnap === pending.expectedSnapshot
        && offerStillPresent
        && samePassiveCardIdentity(pending.expectedCardIdentity, liveCardIdentity)
        && passiveDeclarativePanelCtrl.isMounted()
        && passiveDeclarativePanelCtrl.getActivePanelId() === pending.panelId
        && passiveDeclarativePanelCtrl.getSnapshotToken() === pending.snapshotToken
        && liveCard?.id === pending.cardId
        && state.cardSafetyById?.[pending.cardId]?.passiveHidden !== true
        && !state.plainTextMode && !state.playPlainTextMode
        && !state.hidePassivePanel && !state.passivePanelHidden
        && passivePanelGeneration === pending.requestGeneration
        && String(liveSnap?.revision ?? '') === String(pending.revision ?? '')
        && isSamePassiveOfferScope(liveScope, pending.scope)
        && inputEl.isConnected !== false
        && !inputEl.disabled
        && !inputEl.readOnly
        && !hadEdited
        && inputEl.value === expectedDraft
      );
      if (!stillValid) return;
      const result = applyConfirmedPassiveDraftToInput(inputEl, pending.offer.text, {
        expectedDraft,
        hasEdited: hadEdited
      });
      if (result?.applied === true) {
        pending.markCompleted?.();
      }
    });

    actionsEl.append(confirmBtn, cancelBtn);
    bar.append(titleEl, offerEl, previewEl, noteEl, actionsEl);
    const mountHost = doc.body || inputEl.parentNode;
    if (mountHost && typeof mountHost.appendChild === 'function') {
      mountHost.appendChild(bar);
    }
    pending.uiEl = bar;
    pendingPassiveDraftOffer = pending;
  }
  function removeMobilePassiveSlots(stream, placement = null) {
    if (!stream) return;
    const selectors = placement === 'top'
      ? [':scope > .m-passive-declarative-panel-top']
      : placement === 'bottom'
        ? [':scope > .m-passive-declarative-panel-bottom']
        : [':scope > .m-passive-declarative-panel-top', ':scope > .m-passive-declarative-panel-bottom'];
    for (const sel of selectors) {
      if (typeof stream.querySelectorAll === 'function') {
        const list = Array.from(stream.querySelectorAll(sel) || []);
        if (list.length > 0) {
          for (const node of list) node?.remove?.();
          continue;
        }
      }
      stream.querySelector?.(sel)?.remove?.();
    }
  }
  function syncMobilePassiveDeclarativePanel(streamEl, card, snapshot, { requestGeneration = -1 } = {}) {
    if (requestGeneration !== passivePanelGeneration) {
      const isValidStaleOldGen = Number.isSafeInteger(requestGeneration)
        && requestGeneration >= 0
        && Number.isSafeInteger(passivePanelGeneration)
        && requestGeneration < passivePanelGeneration;
      if (isValidStaleOldGen && passiveDeclarativePanelCtrl.isMounted() && mountedPassiveGeneration === passivePanelGeneration) {
        return {
          mounted: true,
          staleIgnored: true,
          panelId: passiveDeclarativePanelCtrl.getActivePanelId?.() ?? null
        };
      }
      clearPendingPassiveDraftOffer();
      passiveDeclarativePanelCtrl.unmount();
      mountedPassiveGeneration = -1;
      mountedPassiveKey = '';
      if (streamEl) removeMobilePassiveSlots(streamEl);
      return { mounted: false, panelId: null };
    }
    if (!streamEl || !card || !snapshot) {
      clearPendingPassiveDraftOffer();
      passiveDeclarativePanelCtrl.unmount();
      mountedPassiveGeneration = -1;
      if (streamEl) removeMobilePassiveSlots(streamEl);
      return { mounted: false, panelId: null };
    }
    const activeSnap = host.snapshots?.[card.id] || null;
    const boundScope = activeSnap?.archiveBinding?.scope || activeSnap?.memoryScope || null;
    const idCheck = resolveExpectedPassiveCardIdentity(activeSnap);
    const expectedScope = {
      workspaceId: String(boundScope?.workspaceId ?? card.workspaceId ?? ''),
      runtimeId: String(card.runtimeId || activeSnap?.runtimeId || ''),
      workId: String(card.workId || activeSnap?.workId || ''),
      sessionId: String(card.sessionId || activeSnap?.sessionId || ''),
      branchId: String(card.branchId || resolveRecoveryBranchId(activeSnap, null) || '')
    };
    const trial = host?.trial?.card === card ? host.trial : null;
    const interactiveDisplayEnabled = trial
      ? (!trial.closing && trial.permission?.grants?.card_iframe === true)
      : (state.cardSafetyById?.[card.id]?.enhancedUi !== false && state.cardGrantsById?.[card.id]?.card_iframe !== false);
    const liveCardCapabilities = card?.cardCapabilities || null;
    const liveCardGrants = trial ? (trial.permission?.grants || null) : (state.cardGrantsById?.[card.id] || null);
    const options = {
      expectedScope,
      expectedRevision: activeSnap?.revision ?? snapshot.revision,
      expectedCardIdentity: idCheck.valid ? (idCheck.identity || undefined) : false,
      expectedCardRevision: idCheck.valid && idCheck.identity ? idCheck.identity.cardRevision : undefined,
      requestGeneration,
      activeGeneration: passivePanelGeneration,
      enhancedUiEnabled: state.cardSafetyById?.[card.id]?.passiveHidden !== true,
      interactiveDisplayEnabled,
      plainTextMode: Boolean(state.plainTextMode || state.playPlainTextMode),
      hidden: Boolean(state.hidePassivePanel || state.passivePanelHidden),
      liveCardCapabilities,
      liveCardGrants
    };
    mountedPassiveKey = getPassiveMountKey(card);
    if (!selectPassiveDeclarativePanel(snapshot, options)) {
      clearPendingPassiveDraftOffer();
      passiveDeclarativePanelCtrl.unmount();
      mountedPassiveGeneration = -1;
      removeMobilePassiveSlots(streamEl);
      return { mounted: false, panelId: null };
    }
    const res = passiveDeclarativePanelCtrl.sync({
      getContainer: (placement) => {
        if (placement === 'top') {
          removeMobilePassiveSlots(streamEl, 'bottom');
          let slot = null;
          if (typeof streamEl.querySelectorAll === 'function') {
            const existing = Array.from(streamEl.querySelectorAll(':scope > .m-passive-declarative-panel-top') || []);
            slot = existing[0] || null;
            for (let i = 1; i < existing.length; i++) existing[i]?.remove?.();
          }
          if (!slot) slot = streamEl.querySelector?.(':scope > .m-passive-declarative-panel-top') || null;
          if (!slot) {
            slot = document.createElement('div');
            slot.className = 'm-passive-declarative-panel-top';
            if (typeof streamEl.prepend === 'function') streamEl.prepend(slot);
            else if (typeof streamEl.insertBefore === 'function') streamEl.insertBefore(slot, streamEl.firstChild || null);
            else streamEl.append(slot);
          } else if (streamEl.firstChild && streamEl.firstChild !== slot) {
            if (typeof streamEl.prepend === 'function') streamEl.prepend(slot);
            else if (typeof streamEl.insertBefore === 'function') streamEl.insertBefore(slot, streamEl.firstChild);
          }
          return slot;
        }
        removeMobilePassiveSlots(streamEl, 'top');
        let slot = null;
        if (typeof streamEl.querySelectorAll === 'function') {
          const existing = Array.from(streamEl.querySelectorAll(':scope > .m-passive-declarative-panel-bottom') || []);
          slot = existing[0] || null;
          for (let i = 1; i < existing.length; i++) existing[i]?.remove?.();
        }
        if (!slot) slot = streamEl.querySelector?.(':scope > .m-passive-declarative-panel-bottom') || null;
        if (!slot) {
          slot = document.createElement('div');
          slot.className = 'm-passive-declarative-panel-bottom';
          streamEl.append(slot);
        }
        return slot;
      },
      onUnmount: ({ placement, container } = {}) => {
        if (container) {
          if (container.parentNode) container.remove();
        } else {
          removeMobilePassiveSlots(streamEl, placement || null);
        }
      },
      playSnapshot: snapshot,
      options,
      onDraftOfferRequest: (req) => handlePassiveDraftOfferRequest(req, card, snapshot),
      onClearPendingOffer: clearPendingPassiveDraftOffer
    });
    if (!res?.mounted) {
      clearPendingPassiveDraftOffer();
      passiveDeclarativePanelCtrl.unmount();
      mountedPassiveGeneration = -1;
      removeMobilePassiveSlots(streamEl);
    } else {
      mountedPassiveGeneration = passivePanelGeneration;
    }
    return res;
  }
  let localPluginExecutionSeq = 0;
  function isLocalPluginExecutionPaused() {
    if (supportsLocalPluginExecution(api)) {
      return state.localPluginExecution?.status === 'storage-error' || state.localPluginExecution?.enabled === false;
    }
    if (!api?.getBoot?.()?.capabilities?.localPlugins) return true;
    return state.localPluginsMasterEnabled === false;
  }
  async function refreshLocalPluginExecution({ silent = true } = {}) {
    const seq = ++localPluginExecutionSeq;
    if (!supportsLocalPluginExecution(api)) {
      state.localPluginExecution = {
        supported: false,
        loaded: true,
        busy: false,
        status: 'unsupported',
        enabled: false,
        revision: null,
        uncertain: false,
        conflict: false,
        errorCode: '',
        errorMessage: ''
      };
      if (!api?.getBoot?.()?.capabilities?.localPlugins) state.localPluginsMasterEnabled = false;
      if (!disposed) render();
      return state.localPluginExecution;
    }
    const res = await readLocalPluginExecutionState(api);
    if (seq !== localPluginExecutionSeq || disposed) return state.localPluginExecution;
    state.localPluginExecution = { ...res, loaded: true, busy: false };
    if (res.status === 'ready') state.localPluginsMasterEnabled = res.enabled;
    else if (res.status === 'storage-error') state.localPluginsMasterEnabled = false;
    await refreshBundledPluginStates().catch(() => {});
    if (!disposed) render();
    if (!silent && res.errorMessage) showToast(res.errorMessage);
    return state.localPluginExecution;
  }
  const bgmPlayer = createSceneAudioPlayerController({
    createAudio: (src) => {
      const a = new Audio(src);
      host.bgmAudio = a;
      return a;
    },
    getVolume: () => Number(state.bgm.bgmVol ?? 65) / 100,
    isMuted: () => Boolean(state.bgm.muted),
    canPlay: () => Boolean(state.plugins.find((row) => row.id === 'plg-scene-bgm')?.enabled) && !isLocalPluginExecutionPaused(),
    onStateChange: ({ playing, trackId }) => {
      if (state.bgm) state.bgm.playingId = playing ? trackId : null;
      if (!playing) host.bgmAudio = null;
      if (!disposed) render();
    },
    onError: (msg) => showToast(msg)
  });
  function stopActiveBgmPlayback() {
    bgmPlayer.stop();
  }
  function syncBgmVolume() {
    bgmPlayer.syncVolume();
  }
  async function saveBgmRangeSetting(range, rawVal) {
    const val = Math.max(0, Math.min(100, Math.round(Number(rawVal) || 0)));
    const key = range === 'sfx-vol' ? 'sfxVolume' : 'volume';
    const stateKey = range === 'sfx-vol' ? 'sfxVol' : 'bgmVol';
    state.bgm[stateKey] = val;
    if (stateKey === 'bgmVol') syncBgmVolume();
    if (!api?.sceneAudio?.saveSettings) return;
    const res = await saveVerifiedSceneAudioSettings(api, { [key]: val });
    if (!res.ok) {
      showToast(res.error);
      return;
    }
    if (typeof res.settings[key] === 'number') state.bgm[stateKey] = res.settings[key];
    if (stateKey === 'bgmVol') syncBgmVolume();
  }
  function focusBundledConsentCard(uiId) {
    const bundledId = BUNDLED_PLUGIN_IDS[uiId] || uiId;
    const focusNow = () => {
      const card = document.querySelector(`[data-bundled-plugin-consent="${bundledId}"]`);
      if (!card) return;
      try { card.scrollIntoView?.({ block: 'nearest' }); } catch {}
      const btn = card.querySelector('[data-action="bundled-plugin-install"], [data-action="bundled-plugin-enable"]');
      try { btn?.focus?.(); } catch {}
    };
    if (typeof queueMicrotask === 'function') queueMicrotask(focusNow);
    else setTimeout(focusNow, 0);
  }
  async function refreshSceneAudioLibraryAndSettings() {
    if (!api?.sceneAudio) return;
    const [libRes, setRes] = await Promise.allSettled([
      typeof api.sceneAudio.library === 'function' ? api.sceneAudio.library() : Promise.resolve(null),
      typeof api.sceneAudio.readSettings === 'function' ? api.sceneAudio.readSettings() : Promise.resolve(null)
    ]);
    if (libRes.status === 'fulfilled') {
      const libVal = unwrap(libRes.value);
      if (Array.isArray(libVal?.tracks)) {
        state.bgm.tracks = normalizeSceneAudioTracks(libVal.tracks);
      }
    }
    if (setRes.status === 'fulfilled' && setRes.value?.settings) {
      const s = setRes.value.settings;
      if (typeof s.autoMatch === 'boolean') state.bgm.autoMatch = s.autoMatch;
      if (Number.isFinite(Number(s.minHoldTurns))) state.bgm.minHoldTurns = Number(s.minHoldTurns);
      if (typeof s.volume === 'number') state.bgm.bgmVol = s.volume;
      if (typeof s.sfxVolume === 'number') state.bgm.sfxVol = s.sfxVolume;
      if (typeof s.fadeSec === 'number') state.bgm.fadeSec = s.fadeSec;
      if (Array.isArray(s.playlists)) state.bgm.playlists = s.playlists;
    }
  }
  async function refreshBundledPluginStates() {
    const supported = supportsBundledPlugins(api);
    host.bundledPluginsSupported = supported;
    if (!supported) return;
    try {
      const featureFlags = {
        'plg-translate': Boolean(state.plugins.find(row => row.id === 'plg-translate')?.enabled),
        'plg-scene-bgm': Boolean(state.plugins.find(row => row.id === 'plg-scene-bgm')?.enabled)
      };
      const loaded = await loadBundledPluginStates(api, {
        featureFlags,
        executionPaused: isLocalPluginExecutionPaused()
      });
      const next = { ...(state.bundledPluginConsent || {}) };
      for (const uiId of ['plg-translate', 'plg-scene-bgm']) {
        if (loaded[uiId]) {
          const prev = next[uiId] || {};
          const keepVerifyWarn = prev.status === 'verify-pending' && loaded[uiId].stage === 'read-error';
          next[uiId] = {
            ...prev,
            ...loaded[uiId],
            pendingReview: loaded[uiId].review || prev.pendingReview || null,
            busy: false,
            error: keepVerifyWarn ? prev.error : (loaded[uiId].stage === 'read-error' ? (loaded[uiId].error || '') : '')
          };
        }
      }
      state.bundledPluginConsent = next;
    } catch {
      // leave existing slot intact
    }
  }
  // Strictly in-memory ST variable repair undo store (never written to localStorage or saves)
  const stVarUndoStore = createStVariableUndoStore();
  function syncMobileStVarRepairDrafts() {
    if (state.sheet?.type !== 'st-var-repair' || !state.sheet.payload) return;
    const p = state.sheet.payload;
    if (p.mode === 'manual') {
      document.querySelectorAll('#m-bottom-sheet [data-st-leaf-idx]').forEach((inp) => {
        const idx = Number(inp.getAttribute('data-st-leaf-idx'));
        if (Number.isInteger(idx)) p.drafts[idx] = inp.value;
      });
    } else if (p.mode === 'block') {
      const ta = document.querySelector('#m-st-var-repair-block');
      if (ta) p.blockText = ta.value;
    } else if (p.mode === 'submit') {
      const ver = document.querySelector('#m-st-var-repair-ver');
      const ta = document.querySelector('#m-st-var-repair-submit');
      if (ver) p.submitVersion = Number(ver.value) === 1 ? 1 : 2;
      if (ta) p.submitJson = ta.value;
    }
  }
  const atDisplay = createAtDisplayWindow(options => api.projectAtMessageDisplay(options));
  const atPanelSignatures = new WeakMap();
  const paintedProse = new WeakMap();
  let atSnapshotVersion = 0;
  const memoryLayer2 = createMemoryLayer2Session(api);
  const lwTrainerSession = createLwDifficultyTrainerSession(api);
  const storyBookSession = createStoryBookSession(api);
  const cardUpgradeSession = createCardUpgradeSession(api);
  const adoptionHistory = createWorkshopAdoptionHistory(api, {
    onUnavailable: () => showToast('本机无法保存核对编号。如未收到结果，请在关闭窗口前核对。')
  });
  let iframe, disposed = false, mountedStream, mountedSignature, authRevision = 0, turnBusyCount = 0;
  state.cardUiAuthRevision = authRevision;
  let stPanelRemountEpoch = 0;
  const stPanelRemountByKey = new Map();
  let stStageRemountEpoch = 0;
  let stStageMountEpoch = 0;
  let mountedStageAppEntries = [];
  let mountedStageAppHostKey = null;
  async function unmountStageAppEntries({ clearHost = false, hostEl = null } = {}) {
    const prev = mountedStageAppEntries;
    mountedStageAppEntries = [];
    mountedStageAppHostKey = null;
    for (const entry of prev) {
      if (!entry || entry.unmounted) continue;
      entry.unmounted = true;
      try { await entry.handle?.unmount?.(); } catch {}
      try { entry.slot?.remove?.(); } catch {}
    }
    if (clearHost && hostEl) {
      hostEl.innerHTML = '';
      hostEl.hidden = true;
    }
  }
  let mountedStructure, mountedOriginalUi, mountedAtTemplates, panelUpdates = Promise.resolve();
  let atRuleReview;
  function withTurnKeepAlive(label, fn) {
    turnBusyCount++;
    if (turnBusyCount === 1) {
      try { globalThis.RPHAndroidShell?.setTurnBusy?.(true, String(label || '正在生成剧情回复…')); } catch {}
    }
    return Promise.resolve().then(fn).finally(() => {
      turnBusyCount = Math.max(0, turnBusyCount - 1);
      if (turnBusyCount === 0) {
        try { globalThis.RPHAndroidShell?.setTurnBusy?.(false, ''); } catch {}
      }
    });
  }
  const host = state.host = { snapshots: {}, workshop: {}, projects: {}, agents: {}, adoptions: {}, prefs: {}, engine: null, groupsRevision: 0, diagByProvider: {}, saveCardSyncRuntimeIds: [] };
  const workshopRuns = createWorkshopRunTracker();
  const toEditChatRuntimeId = (sysId) => sysId === 'st' ? 'sillytavern' : (sysId === 'at' ? 'agent-tavern' : String(sysId || ''));
  const editChatCtrl = createWorkshopEditChatController({ api, variant: 'mobile', toBackendRuntimeId: toEditChatRuntimeId });
  const wsDraftEditGen = new Map();
  const getWsDraftEditGen = (k) => wsDraftEditGen.get(String(k || '')) || 0;
  const bumpWsDraftEditGen = (k) => {
    const key = String(k || '');
    const next = (wsDraftEditGen.get(key) || 0) + 1;
    wsDraftEditGen.set(key, next);
    return next;
  };
  const isEligibleEditChatCard = (card) => isEligibleWorkshopEditChatWork({
    card,
    api,
    toBackendRuntimeId: toEditChatRuntimeId
  });
  const replaceMobileEditChatSession = (cardId, nextSession, { setActive = false } = {}) => {
    if (!cardId || !nextSession) return;
    const cid = String(nextSession.chatId || nextSession.id || '').trim();
    if (!cid) return;
    const list = Array.isArray(state.wsSessionsByCard[cardId]) ? state.wsSessionsByCard[cardId] : [];
    const idx = list.findIndex((s) => (s?.chatId || s?.id) === cid);
    if (idx >= 0) list[idx] = nextSession;
    else list.unshift(nextSession);
    state.wsSessionsByCard[cardId] = list;
    if (setActive) state.activeWsSessionByCard[cardId] = cid;
  };
  function syncMobileEditChatPermMode(card) {
    if (!card || state.wsCardId !== card.id) return;
    const es = isEligibleEditChatCard(card);
    if (es.eligible) {
      const activeSess = getActiveWsSession(card.id);
      const cid = activeSess?.chatId || activeSess?.id || '';
      const sid = cid ? editChatCtrl.getRuntimeSessionId(es, cid) : '';
      const perm = (sid && host.wsPermBySession?.get(sid)) || 'tiered';
      state.wsPermMode = perm;
      if (host.agents[card.id]) {
        host.agents[card.id].sessionId = sid || '';
        host.agents[card.id].permission = perm;
      }
    } else {
      state.wsPermMode = host.agents[card.id]?.permission || 'tiered';
    }
  }
  async function enterWorkshopEditChats(card, { force = false } = {}) {
    const editScope = isEligibleEditChatCard(card);
    if (!editScope.eligible) return null;
    state.wsEditChatsHydratedByCard ||= Object.create(null);
    if (!force && state.wsEditChatsHydratedByCard[card.id] === true) return null;
    const currentBucket = {
      activeSessionId: state.activeWsSessionByCard[card.id] || null,
      sessions: Array.isArray(state.wsSessionsByCard[card.id]) ? state.wsSessionsByCard[card.id] : []
    };
    const res = await editChatCtrl.enterWork({ scope: editScope, currentBucket });
    if (res?.stale) return res;
    state.wsEditChatsHydratedByCard[card.id] = true;
    state.wsSessionsByCard[card.id] = Array.isArray(res?.bucket?.sessions) ? res.bucket.sessions : [];
    state.activeWsSessionByCard[card.id] = res?.bucket?.activeSessionId ?? null;
    syncMobileEditChatPermMode(card);
    const activeSess = state.wsSessionsByCard[card.id].find((s) => (s.chatId || s.id) === state.activeWsSessionByCard[card.id]) || null;
    if (activeSess?.persisted === true) {
      await syncWorkshopInteractions(card, '', activeSess).catch(() => {});
    }
    return res;
  }
  function createWorkshopBlankChat(cardId) {
    const currentBucket = {
      activeSessionId: state.activeWsSessionByCard[cardId] || null,
      sessions: Array.isArray(state.wsSessionsByCard[cardId]) ? state.wsSessionsByCard[cardId] : []
    };
    const created = editChatCtrl.createBlankChat({ currentBucket, scope: isEligibleEditChatCard(getCard(cardId)), title: '新工作区对话' });
    state.wsSessionsByCard[cardId] = created.bucket.sessions;
    state.activeWsSessionByCard[cardId] = created.bucket.activeSessionId;
    state.wsDraftPrefill = null;
    syncMobileEditChatPermMode(getCard(cardId));
    return created.session;
  }
  async function selectWorkshopEditChat(cardId, chatId, { force = false } = {}) {
    const card = getCard(cardId);
    const editScope = isEligibleEditChatCard(card);
    const cid = String(chatId || '').trim();
    if (!cid) return null;
    state.activeWsSessionByCard[cardId] = cid;
    state.wsDraftPrefill = null;
    syncMobileEditChatPermMode(card);
    if (!editScope.eligible) {
      render();
      return null;
    }
    const preList = Array.isArray(state.wsSessionsByCard[cardId]) ? state.wsSessionsByCard[cardId] : [];
    const preSess = preList.find((s) => (s.chatId || s.id) === cid) || null;
    if (preSess?.persisted === true) {
      void syncWorkshopInteractions(card, '', preSess).then(() => render()).catch(() => {});
    }
    const currentBucket = {
      activeSessionId: cid,
      sessions: Array.isArray(state.wsSessionsByCard[cardId]) ? state.wsSessionsByCard[cardId] : []
    };
    const res = await editChatCtrl.selectChat({ scope: editScope, chatId: cid, currentBucket, force });
    if (!res?.stale && res?.bucket) {
      state.wsSessionsByCard[cardId] = res.bucket.sessions;
      state.activeWsSessionByCard[cardId] = res.bucket.activeSessionId || cid;
      syncMobileEditChatPermMode(card);
    }
    render();
    return res;
  }
  async function recheckWorkshopEditChat(cardId, chatId) {
    const card = getCard(cardId);
    const editScope = isEligibleEditChatCard(card);
    if (!editScope.eligible) return null;
    const list = Array.isArray(state.wsSessionsByCard[cardId]) ? state.wsSessionsByCard[cardId] : [];
    const targetSess = list.find((s) => (s.chatId || s.id) === chatId) || null;
    const runKey = wsRunKey(cardId, chatId);
    const liveReqId = targetSess?.last?.requestId || '';
    const editGenBefore = getWsDraftEditGen(runKey);
    const checked = await editChatCtrl.recheckChat({
      scope: editScope,
      chatId,
      currentSession: targetSess,
      expectedRequestId: liveReqId
    });
    if (checked.conflict) {
      showToast('检测到冲突请求号，未解锁当前未决对话，输入草稿已保留。');
      return checked;
    }
    if (checked.stale || !checked.ok || !checked.session) {
      showToast(checked.error?.message || '结果仍待核实，请勿重复发送。');
      return checked;
    }
    const verifiedChatId = checked.session.chatId || checked.session.id || '';
    const verifiedReqId = checked.session.last?.requestId || '';
    replaceMobileEditChatSession(cardId, checked.session);
    if (checked.phase === 'completed') {
      if (liveReqId && verifiedChatId === chatId && verifiedReqId === liveReqId) {
        const liveEntry = workshopRuns.get(runKey);
        const ledgerCheck = liveEntry && typeof workshopRuns.canCompleteFromEditChatLedger === 'function'
          ? workshopRuns.canCompleteFromEditChatLedger(runKey, {
              requestId: verifiedReqId,
              sessionId: liveEntry.sessionId || '',
              checkedPhase: 'completed'
            })
          : { canComplete: true, reason: 'NO_ACTIVE_ENTRY', unresolvedSubagentIds: [] };
        if (ledgerCheck.reason === 'UNRESOLVED_SUBAGENTS') {
          await refreshAgentDraft(card).catch(() => {});
          const idsText = (ledgerCheck.unresolvedSubagentIds || []).join('、');
          showToast(`父答已刷新可读，但后台考据未决（${idsText || '待核实'}），未解锁继续发送。`);
          render();
          return checked;
        }
        if (ledgerCheck.reason === 'REQUEST_MISMATCH' || ledgerCheck.reason === 'SESSION_MISMATCH') {
          await refreshAgentDraft(card).catch(() => {});
          showToast('已刷新当前对话记录；另一轮未决状态已原样保留。');
          render();
          return checked;
        }
        const persistedDraft = loadWorkshopInputDraft(runKey) ?? '';
        const liveBoxVal = document.getElementById('m-ws-ai-input')?.value ?? persistedDraft;
        const confirmedInput = typeof checked.session.last?.input === 'string' ? checked.session.last.input : '';
        if (canClearWorkshopDraftAfterConfirm({
          expectedScopeKey: runKey,
          actualScopeKey: wsRunKey(cardId, verifiedChatId),
          expectedRequestId: liveReqId,
          actualRequestId: verifiedReqId,
          expectedEditGen: editGenBefore,
          actualEditGen: getWsDraftEditGen(runKey),
          currentDraftText: liveBoxVal !== '' ? liveBoxVal : persistedDraft,
          sentInputText: confirmedInput
        })) {
          clearWorkshopInputDraft(runKey);
          if (!verifiedChatId || verifiedChatId === 'default') clearWorkshopInputDraft(String(cardId));
        }
        if (liveEntry && typeof workshopRuns.reconcileEditChatLedger === 'function') {
          workshopRuns.reconcileEditChatLedger(runKey, {
            requestId: verifiedReqId,
            sessionId: liveEntry.sessionId || '',
            checkedPhase: 'completed'
          });
        } else {
          workshopRuns.completeRun(runKey, liveReqId);
        }
      }
      await refreshAgentDraft(card).catch(() => {});
      showToast('已确认上一轮已完成并刷新对话记录。');
    } else if (checked.phase === 'failed' || checked.phase === 'cancelled') {
      if (liveReqId && verifiedChatId === chatId && verifiedReqId === liveReqId) {
        workshopRuns.applyReceipt(runKey, {
          sessionId: workshopRuns.get(runKey)?.sessionId || '',
          requestId: liveReqId,
          phase: checked.phase,
          busy: false,
          canStop: false,
          pendingCount: 0
        });
      }
      showToast(checked.phase === 'cancelled' ? '已确认上一轮已停止，可核对后继续。' : '已确认上一轮失败，已刷新修订号。');
    }
    render();
    return checked;
  }
  function canSendOnWorkshopEditChat(card, session) {
    if (!isEligibleEditChatCard(card).eligible || !session) return { allowed: true, code: '', reason: '' };
    return canSendOnEditChat(session);
  }
  function getRecoverableWorkshopEditChatInput(card, session) {
    const editScope = isEligibleEditChatCard(card);
    if (!editScope.eligible || !session) return null;
    return getRecoverableEditChatInput(session, {
      runtimeId: editScope.runtimeId,
      workId: editScope.workId,
      chatId: session.chatId || session.id
    });
  }
  const wsHarnessSeqBySession = new Map();
  const wsHarnessAppliedSeqBySession = new Map();
  const wsHarnessCheckSeqBySession = new Map();
  function getActiveWorkshopSessionId(cardId = state.wsCardId) {
    if (!cardId) return '';
    return String(host.agents?.[cardId]?.sessionId || '');
  }
  function storeMobileHarnessState(sessionId, payload, { seq = null } = {}) {
    const sid = String(sessionId || '');
    if (!sid || !payload || typeof payload !== 'object') return null;
    if (payload.sessionId && String(payload.sessionId) !== sid) return null;
    const bySession = (state.wsHarnessBySession && typeof state.wsHarnessBySession === 'object')
      ? state.wsHarnessBySession
      : (state.wsHarnessBySession = {});
    const prev = bySession[sid] && typeof bySession[sid] === 'object' ? bySession[sid] : {};
    const prevIds = Array.isArray(prev.unresolvedRequestIds) ? prev.unresolvedRequestIds : [];
    const incomingIds = Object.prototype.hasOwnProperty.call(payload, 'unresolvedSubagentRequestIds')
      ? normalizeUnresolvedSubagentIds(payload.unresolvedSubagentRequestIds)
      : [];
    const mergedIds = normalizeUnresolvedSubagentIds([...prevIds, ...incomingIds]);
    const prevChecks = prev.unresolvedChecks && typeof prev.unresolvedChecks === 'object' ? prev.unresolvedChecks : {};
    const appliedSeq = wsHarnessAppliedSeqBySession.get(sid) || 0;
    if (seq !== null && seq < appliedSeq) {
      if (mergedIds.length > prevIds.length) {
        const patched = { ...prev, unresolvedRequestIds: mergedIds, unresolvedChecks: prevChecks };
        bySession[sid] = patched;
        if (getActiveWorkshopSessionId(state.wsCardId) === sid) state.wsHarnessState = patched;
        return patched;
      }
      return prev;
    }
    if (seq !== null && seq >= appliedSeq) {
      wsHarnessAppliedSeqBySession.set(sid, seq);
    }
    const next = {
      ...prev,
      ...payload,
      sessionId: sid,
      loading: false,
      error: '',
      unresolvedRequestIds: mergedIds,
      unresolvedChecks: prevChecks
    };
    bySession[sid] = next;
    if (getActiveWorkshopSessionId(state.wsCardId) === sid) {
      state.wsHarnessState = next;
    }
    return next;
  }
  async function refreshMobileWorkshopHarness(sessionId = getActiveWorkshopSessionId(state.wsCardId), { showLoading = true } = {}) {
    const sid = String(sessionId || '');
    if (!sid || !api.agents?.readHarnessState) return null;
    const bySession = (state.wsHarnessBySession && typeof state.wsHarnessBySession === 'object')
      ? state.wsHarnessBySession
      : (state.wsHarnessBySession = {});
    const seq = (wsHarnessSeqBySession.get(sid) || 0) + 1;
    wsHarnessSeqBySession.set(sid, seq);
    if (showLoading) {
      const prev = bySession[sid] && typeof bySession[sid] === 'object' ? bySession[sid] : {};
      bySession[sid] = {
        ...prev,
        sessionId: sid,
        loading: true,
        error: '',
        unresolvedRequestIds: Array.isArray(prev.unresolvedRequestIds) ? prev.unresolvedRequestIds : [],
        unresolvedChecks: prev.unresolvedChecks && typeof prev.unresolvedChecks === 'object' ? prev.unresolvedChecks : {}
      };
      render();
    }
    try {
      const payload = unwrap(await api.agents.readHarnessState({ sessionId: sid }));
      if (payload?.sessionId && String(payload.sessionId) !== sid) return null;
      const stored = storeMobileHarnessState(sid, payload || {}, { seq });
      if (wsHarnessSeqBySession.get(sid) === seq && getActiveWorkshopSessionId(state.wsCardId) === sid) {
        if (showLoading) render();
      }
      return stored;
    } catch (error) {
      if (wsHarnessSeqBySession.get(sid) !== seq) return null;
      if (getActiveWorkshopSessionId(state.wsCardId) !== sid) return null;
      if (showLoading) {
        const cur = bySession[sid] && typeof bySession[sid] === 'object' ? bySession[sid] : {};
        bySession[sid] = {
          ...cur,
          sessionId: sid,
          loading: false,
          error: String(error?.message || '读取会话状态失败'),
          unresolvedRequestIds: Array.isArray(cur.unresolvedRequestIds) ? cur.unresolvedRequestIds : [],
          unresolvedChecks: cur.unresolvedChecks && typeof cur.unresolvedChecks === 'object' ? cur.unresolvedChecks : {}
        };
        render();
      }
      return null;
    }
  }
  host.workshopRuns = workshopRuns;
  host.resolveWsRunKey = resolveWsRunKey;
  host.bumpWsDraftEditGen = bumpWsDraftEditGen;
  host.isEligibleEditChatCard = (card) => isEligibleEditChatCard(card).eligible;
  host.enterWorkshopEditChats = enterWorkshopEditChats;
  host.createWorkshopBlankChat = createWorkshopBlankChat;
  host.selectWorkshopEditChat = selectWorkshopEditChat;
  host.recheckWorkshopEditChat = recheckWorkshopEditChat;
  host.getActiveWorkshopSessionId = getActiveWorkshopSessionId;
  host.refreshWorkshopHarness = refreshMobileWorkshopHarness;
  host.canSendOnWorkshopEditChat = canSendOnWorkshopEditChat;
  host.getRecoverableWorkshopEditChatInput = getRecoverableWorkshopEditChatInput;
  host.runRecoveryEnabled = () => supportsWorkshopRunRecovery(api);
  host.canReviewCopy = () => supportsWorkshopReviewCopy(api);
  host.canRecoverEditReview = () => supportsWorkshopEditReviewRecovery(api);
  host.callWorkshopCardState = async (input) => unwrap(await api.workshop('workshopCardState', input));
  host.hasUnsavedWorkshopWholeCard = (cardId) => Boolean(
    (pendingInput && pendingInput.card?.id === cardId)
    || (host.workshop[cardId]?.view && latestSave.has(host.workshop[cardId].view))
    || host.workshop[cardId]?.saveError
    || host.workshop[cardId]?.conflict
  );
  host.syncWorkshopCardAfterStateSave = async (cardId, { revision } = {}) => {
    const target = state.cards.find(c => c.id === cardId) || host.projects[cardId];
    if (!target) return { synced: false, reason: '未找到对应作品对象，已跳过整稿自动同步' };
    if (host.hasUnsavedWorkshopWholeCard(cardId)) {
      return { synced: false, reason: '本地整稿存在未保存改动、正在保存或处于冲突态，已保留本地整稿' };
    }
    await loadWorkshop(target);
    const afterMeta = host.workshop[cardId];
    if (
      !afterMeta
      || host.hasUnsavedWorkshopWholeCard(cardId)
      || (Number.isInteger(revision) && Number.isInteger(afterMeta.revision) && afterMeta.revision < revision)
    ) {
      return { synced: false, reason: '同步期间整稿发生本地改动、冲突或未读到最新修订，已保留本地整稿' };
    }
    return { synced: true, reason: '' };
  };
  const playDrafts = (api?.play?.createDrafts ?? createPlayDrafts)({
    instanceId,
    onUnavailable: () => showToast('本页可以继续写，离开前请先复制输入，再重新打开原档核对。'),
    confirmExitWithUnsavedDrafts: () => (
      typeof globalThis.confirm === 'function'
      && globalThis.confirm('本机仍有尚未保存成功的输入草稿，确定仍要退出吗？（取消可继续保留并复制）') === true
    )
  });
  let lastPanelFillToastAt = 0;
  function notifyPanelDraftFilled() {
    const now = Date.now();
    if (now - lastPanelFillToastAt < 350) return;
    lastPanelFillToastAt = now;
    showToast('已填入输入框，尚未发送，请确认后手动发送');
  }
  function sameExactPlayScope(expected, actual) {
    const a = normalizeRecoveryScope(expected?.scope || expected);
    const b = normalizeRecoveryScope(actual?.scope || actual);
    if (!a || !b) return false;
    if (a.runtimeId !== b.runtimeId || a.workId !== b.workId || a.sessionId !== b.sessionId) return false;
    if ((a.branchId || null) !== (b.branchId || null)) return false;
    if (a.runtimeId === 'cooperative-rp-runtime' && (a.openingId || null) !== (b.openingId || null)) return false;
    return true;
  }
  function bindPlayDraftSlot(snapshot) {
    if (host.trial || !snapshot) return null;
    return playDrafts.bind(snapshot);
  }
  function finishPlayDraftSlot(slot, reqId, result) {
    if (!slot || !reqId) return false;
    const ok = slot.finish(reqId, result);
    if (ok && result === 'not-committed') {
      const curCard = activeCard();
      const curSlot = curCard ? bindPlayDraftSlot(host.snapshots[curCard.id]) : null;
      if (curSlot === slot) {
        const inp = document.getElementById('m-play-input');
        if (inp) {
          inp.value = slot.read().text;
          inp.style.height = 'auto';
          inp.style.height = `${Math.min(inp.scrollHeight, 96)}px`;
        }
      }
    }
    return ok;
  }
  host.playDraftKeyFor = (cardId) => {
    const snap = host.snapshots[cardId];
    const slot = bindPlayDraftSlot(snap);
    return slot ? slot.key : draftKey(snap, cardId);
  };
  host.readPlayDraft = (cardId) => {
    const snap = host.snapshots[cardId];
    const slot = bindPlayDraftSlot(snap);
    if (slot) {
      const data = slot.read();
      const pendingReqId = data.pending?.requestId || '';
      const card = state.cards?.find?.((c) => c.id === cardId) || null;
      const curBranchId = resolveRecoveryBranchId(snap, card?.branchId || null);
      const hasBanner = Boolean(pendingReqId && state.playRecoveryBanner?.requestId === pendingReqId);
      const sameScope = Boolean(
        pendingReqId
        && activePlayScope
        && (!card || (activePlayScope.runtimeId === card.runtimeId && activePlayScope.workId === (card.workId || card.id) && activePlayScope.sessionId === card.sessionId))
        && (!activePlayScope.branchId || activePlayScope.branchId === curBranchId)
        && (!snap?.sessionId || !activePlayScope.sessionId || activePlayScope.sessionId === snap.sessionId)
      );
      const inFlight = Boolean(
        pendingReqId
        && activeRequest === pendingReqId
        && activePlayScope?.requestId === pendingReqId
        && sameScope
        && !host.userStoppedPlay
        && !hasBanner
      );
      return {
        ...data,
        slotKey: slot.key,
        isSlot: true,
        inFlight,
        inFlightPendingRequestId: inFlight ? pendingReqId : ''
      };
    }
    const key = draftKey(snap, cardId);
    return { text: state.playDraftByCard?.[key] ?? '', pending: null, returned: [], slotKey: key, isSlot: false, inFlight: false, inFlightPendingRequestId: '' };
  };
  host.editPlayDraft = (cardId, text, expectedDraftKey = undefined) => {
    const snap = host.snapshots[cardId];
    const slot = bindPlayDraftSlot(snap);
    const key = draftKey(snap, cardId);
    const liveKey = slot ? slot.key : key;
    if (expectedDraftKey !== undefined && expectedDraftKey !== '' && expectedDraftKey !== liveKey) {
      return false;
    }
    if (slot) {
      const before = slot.read();
      slot.edit(text);
      if ((before.returned?.length || 0) > 0 && Boolean(before.text) !== Boolean(text)) {
        if (document.querySelector('.m-play-draft-strip')) render();
      }
      return true;
    }
    state.playDraftByCard = { ...(state.playDraftByCard || {}), [key]: text };
    return true;
  };
  const canSyncRuntime = runtimeId => Boolean(runtimeId && host.saveCardSyncRuntimeIds.includes(runtimeId));
  const canUpdateStOrigin = () => canSyncRuntime('sillytavern');
  host.canSyncRuntime = canSyncRuntime;
  host.canUpdateStOrigin = canUpdateStOrigin;
  function applySlots(overrides) {
    state.backendSlotOverrides = overrides;
    state.wsModelKey = modelKey(overrides.workshop) || state.activeModelKey;
    state.gaModelKey = modelKey(overrides.auxiliary) || state.activeModelKey;
  }
  const saveSlots = createSlotEditor(api, applySlots);
  const actionChoices = createActionChoicesPreference(async prefs => unwrap(await api.uiPrefs.save(prefs)));
  const localPrefsKey = 'rph-mobile-v27:prefs';
  const previousPrefsKey = `rph-mobile-v27:${instanceId || 'local'}:prefs`;
  const localPrefsFields = ['readingMode', 'ambientPresetId', 'customBgEnabled', 'activePersonaId', 'userPersonas', 'defaultFullCardInteractive', 'cardSafetyById', 'lastSessionByCard', 'lastPlayCardId', 'pinnedCardIds', 'showActionChoices'];
  const saveLocalPrefs = () => globalThis.localStorage?.setItem(localPrefsKey,
    JSON.stringify(Object.fromEntries(localPrefsFields.map(key => [key, state[key]]))));
  const activeCard = () => host.trial?.card || state.cards.find(card => card.id === state.activeCardId);
  const atMessagePorts = {
    snapshot: () => {
      const card = activeCard(), play = host.snapshots[card?.id];
      return !disposed && !host.trial?.closing && card?.sessionId === play?.sessionId ? play : null;
    },
    action: input => api.play.action(input).then(unwrap), read: input => api.play.read(input).then(unwrap),
  };
  const atEditor = createAtMessageEditor(atMessagePorts);
  host.atStageReview = createAtStageReview(atMessagePorts);
  const trialPermissions = createAtTrialPermissionReader({ service: api.cardUi, render, showToast,
    currentSnapshot: trial => !disposed && host.trial === trial && state.activeCardId === trial.card.id &&
      state.sandboxTrialCardId === trial.card.id ? host.snapshots[trial.card.id] : null });
  const scope = card => ({ runtimeId: card.runtimeId, workId: card.workId });
  const playInput = card => ({ ...scope(card), sessionId: card.sessionId });
  const memoryBranch = card => host.snapshots[card.id]?.memoryScope?.branchId || card.branchId ||
    (card.runtimeId === 'sillytavern' ? card.sessionId : 'main');
  const contextInsightScope = (card) => {
    if (!card || !card.sessionId) return null;
    const snapBranch = host.snapshots[card.id]?.memoryScope?.branchId || card.memoryScope?.branchId || null;
    const resolvedBranch = card.runtimeId === 'agent-tavern'
      ? snapBranch
      : memoryBranch(card);
    return {
      ...scope(card),
      sessionId: card.sessionId,
      ...(resolvedBranch ? { branchId: resolvedBranch } : {}),
      scene: mapRuntimeIdToInsightScene(card.runtimeId, 'st')
    };
  };
  const selection = (key = state.activeModelKey) => {
    return key?.includes('::') && !key.startsWith('default::') ? selectionOf(key) : undefined;
  };
  async function saveMain(key) {
    const current = unwrap(await api.modelDefault.readDefault());
    try {
      unwrap(await api.modelDefault.saveDefault(selectionOf(key), current?.revision));
      state.activeModelKey = key;
    } catch (error) {
      state.activeModelKey = modelKey(unwrap(await api.modelDefault.readDefault())?.selection);
      throw error;
    } finally {
      applySlots(state.backendSlotOverrides ?? {});
      render();
    }
  }
  const field = id => document.getElementById(id)?.value ?? '';
  function formatModelDisplayLabel(id, candidateLabel) {
    const rawId = String(id || '').trim();
    const label = String(candidateLabel || '').trim();
    if (label && label !== rawId) return label;
    if (!rawId) return '未命名模型';
    const slashIdx = rawId.indexOf('/');
    if (slashIdx > 0) {
      const prefix = rawId.slice(0, slashIdx).toLowerCase();
      const tail = rawId.slice(slashIdx + 1).trim();
      if (prefix !== 'group' && tail.length >= 6) {
        const cleaned = tail.replace(/-\d{4}(?:\d{4})?$/, '');
        const pretty = cleaned
          .replace(/^deepseek[-_]?/i, 'DeepSeek ')
          .replace(/^claude[-_]?/i, 'Claude ')
          .replace(/^gemini[-_]?/i, 'Gemini ')
          .replace(/^gpt[-_]?/i, 'GPT-')
          .replace(/^qwen[-_]?/i, 'Qwen ')
          .replace(/^glm[-_]?/i, 'GLM ')
          .replace(/[-_]+/g, ' ')
          .replace(/\b([a-z])([a-z0-9.]*)/g, (m, a, b) => (/^(v\d|r\d|o\d|4o|4h)/i.test(m) ? m.toUpperCase() : a.toUpperCase() + b))
          .replace(/\s+/g, ' ')
          .trim();
        return pretty || tail;
      }
    }
    return rawId;
  }

  function resolveModelVision(model, detail) {
    const modalities = model?.inputModalities || model?.modalities || detail?.inputModalities || detail?.modalities;
    const explicit = typeof model?.vision === 'boolean' ? model.vision
      : typeof detail?.vision === 'boolean' ? detail.vision
      : Array.isArray(modalities) ? modalities.includes('image') : undefined;
    return explicit !== false;
  }

  const report = error => {
    const code = String(error?.code || error?.error?.code || '').trim().toUpperCase();
    if (code === 'ST_CONTEXT_BUDGET_EXCEEDED' || code === 'ST_PRESET_INPUT_SLOT' || code === 'ST_DEFINITION_BASELINE') {
      const info = formatUserFriendlyModelError(error);
      showToast(`${info.title}：${info.summary}${info.actionHint ? ` ${info.actionHint}` : ''}`);
      console.error(error);
      return;
    }
    showToast(error);
    console.error(error);
  };

  const lazyCoverLoader = createLazyCoverLoader({
    concurrency: 3,
    readCover: async ({ runtimeId, workId }) => {
      if (api?.library?.readCover) {
        return api.library.readCover({ runtimeId, workId });
      }
      const url = await api?.fetchCoverDataUrl?.(workId, runtimeId, '');
      return { runtimeId, workId, coverUrl: url || null };
    },
    onCoverLoaded(card, url) {
      if (!url || card.cover === url) return;
      card.cover = url;
      if (typeof document === 'undefined') return;
      const escaped = typeof globalThis.CSS?.escape === 'function' ? globalThis.CSS.escape(card.id) : null;
      const thumbs = escaped
        ? document.querySelectorAll(`img.qq-thumb[data-card-id="${escaped}"], .qidian-card[data-card-id="${escaped}"] img, .qq-row[data-card-id="${escaped}"] img.qq-thumb`)
        : [...document.querySelectorAll('img.qq-thumb[data-card-id], .qidian-card[data-card-id] img, .qq-row[data-card-id] img.qq-thumb')].filter(el => {
            const cid = el.getAttribute('data-card-id') || el.closest('[data-card-id]')?.getAttribute('data-card-id');
            return cid === card.id;
          });
      for (const img of thumbs) {
        if (img.getAttribute('src') !== url) img.src = url;
      }
    }
  });

  function renderPreservingCardSecurityDetails() {
    if (disposed) return;
    const canQuery = typeof document !== 'undefined' && typeof document?.querySelector === 'function';
    const wasOpen = Boolean(canQuery && document.querySelector('.m-card-security-details')?.open);
    render();
    if (wasOpen && canQuery) {
      const d = document.querySelector('.m-card-security-details');
      if (d) d.open = true;
    }
  }

  async function ensureStMvuGrantLoaded(card, { force = false, silentRender = false } = {}) {
    if (!api?.play?.readStMvuGrant || !card?.workId || card.runtimeId !== 'sillytavern') return null;
    const key = `sillytavern::${card.workId}`;
    const map = (state.stMvuGrantByWork ||= {});
    const cur = map[key];
    if (!force && cur && (cur.loading || cur.loaded)) return cur;
    map[key] = { ...(cur || {}), loading: true, busy: false, error: '' };
    try {
      const res = unwrap(await api.play.readStMvuGrant({ runtimeId: 'sillytavern', workId: card.workId }));
      const next = {
        loading: false,
        loaded: true,
        busy: false,
        unsupported: false,
        stale: Boolean(cur?.stale),
        error: '',
        card: res?.card || null,
        capability: res?.capability || 'mvu.submit_update',
        enabled: Boolean(res?.enabled),
        version: res?.enabled ? (res?.version ?? 1) : null
      };
      map[key] = next;
      if (!silentRender) renderPreservingCardSecurityDetails();
      return next;
    } catch (err) {
      const unsupported = Boolean(api.isUnsupportedError?.(err) || err?.code === 'PLAY_OPERATION_UNSUPPORTED');
      const next = {
        loading: false,
        loaded: true,
        busy: false,
        unsupported,
        stale: false,
        error: unsupported ? '' : (playerError(err) || err?.message || '读取变量提交授权失败'),
        card: null,
        capability: 'mvu.submit_update',
        enabled: false,
        version: null
      };
      map[key] = next;
      if (!silentRender) renderPreservingCardSecurityDetails();
      return next;
    }
  }

  async function ensureStRollPoolGrantLoaded(card, { force = false, silentRender = false } = {}) {
    if (!api?.play?.readStRollPoolGrant || !card?.workId || card.runtimeId !== 'sillytavern') return null;
    const key = `sillytavern::${card.workId}`;
    const map = (state.stRollPoolGrantByWork ||= {});
    const cur = map[key];
    if (!force && cur && (cur.loading || cur.loaded)) return cur;
    map[key] = { ...(cur || {}), loading: true, busy: false, error: '' };
    try {
      const snap = host.snapshots[card.id];
      const res = unwrap(await api.play.readStRollPoolGrant({
        runtimeId: 'sillytavern',
        workId: card.workId,
        sessionId: card.sessionId || snap?.sessionId,
        branchId: snap?.memoryScope?.branchId || card.branchId
      }));
      const next = {
        loading: false, loaded: true, busy: false, unsupported: false, stale: Boolean(cur?.stale), error: '',
        card: res?.card || null, capability: res?.capability || 'script.rollPool',
        enabled: Boolean(res?.enabled), version: res?.enabled ? (res?.version ?? 1) : null
      };
      map[key] = next;
      if (!silentRender) renderPreservingCardSecurityDetails();
      return next;
    } catch (err) {
      const unsupported = Boolean(api.isUnsupportedError?.(err) || err?.code === 'PLAY_OPERATION_UNSUPPORTED');
      const next = {
        loading: false, loaded: true, busy: false, unsupported, stale: false,
        error: unsupported ? '' : formatStCapabilityError(err),
        card: null, capability: 'script.rollPool', enabled: false, version: null
      };
      map[key] = next;
      if (!silentRender) renderPreservingCardSecurityDetails();
      return next;
    }
  }

  async function ensureStScriptGrantsLoaded(card, { force = false, silentRender = false } = {}) {
    if (!api?.play?.readStScriptGrants || !card?.workId || card.runtimeId !== 'sillytavern' || host.stScriptUpdater !== true) return null;
    const key = `sillytavern::${card.workId}`;
    const map = (state.stScriptGrantByWork ||= {});
    const cur = map[key];
    if (!force && cur && (cur.loading || cur.loaded)) return cur;
    map[key] = { ...(cur || {}), loading: true, busy: false, error: '' };
    try {
      const snap = host.snapshots[card.id];
      const res = unwrap(await api.play.readStScriptGrants({
        runtimeId: 'sillytavern',
        workId: card.workId,
        sessionId: card.sessionId || snap?.sessionId,
        branchId: snap?.memoryScope?.branchId || card.branchId
      }));
      const norm = normalizeStScriptGrants(res);
      const next = {
        loading: false, loaded: true, busy: false, unsupported: false, error: '',
        scripts: norm.scripts, modelSelection: norm.modelSelection
      };
      map[key] = next;
      if (!silentRender) renderPreservingCardSecurityDetails();
      return next;
    } catch (err) {
      const unsupported = Boolean(api.isUnsupportedError?.(err) || err?.code === 'PLAY_OPERATION_UNSUPPORTED' || err?.code === 'ST_SCRIPT_UNSUPPORTED');
      const next = {
        loading: false, loaded: true, busy: false, unsupported,
        error: unsupported ? '' : formatStCapabilityError(err),
        scripts: [], modelSelection: null
      };
      map[key] = next;
      if (!silentRender) renderPreservingCardSecurityDetails();
      return next;
    }
  }

  async function refreshStScriptResultForTurn(card, snapshot, reqId) {
    if (!api?.play?.readStScriptResult || !card || !snapshot || !reqId) return null;
    const route = {
      runtimeId: 'sillytavern',
      workId: snapshot.workId || card.workId,
      sessionId: snapshot.sessionId || card.sessionId,
      branchId: snapshot.memoryScope?.branchId || card.branchId || 'main'
    };
    const scopeKey = `${route.runtimeId}::${route.workId}::${route.sessionId}::${route.branchId}`;
    const map = (state.stScriptResultByScope ||= {});
    try {
      const res = unwrap(await api.play.readStScriptResult({ ...route, requestId: reqId }));
      const st = String(res?.status || res?.state || 'idle');
      const running = st === 'running' || st === 'pending' || st === 'queued';
      const receipt = res?.variableReceipt || (res?.undoToken ? res : null);
      if (st === 'applied' && receipt?.undoToken) stVarUndoStore.recordFromReceipt(route, receipt);
      const message = running
        ? '后台本地事件更新器正在结算变量（正文已安全落盘，可随时取消）…'
        : st === 'applied'
          ? `后台本地事件更新器已更新变量（正文零变动${receipt?.undoToken ? '，支持一键撤销' : ''}）。`
          : st === 'cancelled' || st === 'aborted'
            ? '后台本地事件更新器已取消，已落盘正文不受影响。'
            : st === 'skipped'
              ? `后台本地事件更新器未改动变量${res?.reason ? `（${res.reason}）` : ''}，已落盘正文不受影响。`
              : `后台本地事件更新器未应用（${formatStCapabilityError(res?.error || { code: res?.code, message: res?.message })}），已落盘正文不受影响。`;
      map[scopeKey] = { requestId: reqId, status: st, running, receipt, dismissed: false, message };
      if (st === 'applied' && activeCard()?.id === card.id) {
        const refreshed = await api.play.read(playInput(card)).then(unwrap).catch(() => null);
        if (refreshed && activeCard()?.id === card.id && refreshed.sessionId === route.sessionId) applySnapshot(card, refreshed);
      }
      if (!disposed) render();
      return map[scopeKey];
    } catch (err) {
      if (err?.code === 'ST_SCRIPT_NO_TASK' || err?.code === 'ST_SCRIPT_UNSUPPORTED') return null;
      map[scopeKey] = { requestId: reqId, status: 'failed', running: false, dismissed: false, message: `${formatStCapabilityError(err)}（已落盘正文不受影响）` };
      if (!disposed) render();
      return map[scopeKey];
    }
  }

  async function refreshLibrary() {
    const groups = unwrap(await api.library.listGroups());
    host.groupsRevision = Number.isSafeInteger(groups?.revision) && groups.revision >= 0 ? groups.revision : null;
    const groupList = Array.isArray(groups) ? groups : (Array.isArray(groups?.groups) ? groups.groups : (Array.isArray(groups?.entries) ? groups.entries : []));
    const members = new Map(groupList.map(group => [group.id, []]));
    const complete = Array.isArray(groups?.assignments) && groups.assignments.every(row =>
      row?.runtimeId && row.workId && Array.isArray(row.groupIds) && row.groupIds.every(id => members.has(id)));
    if (complete) {
      for (const row of groups.assignments) {
        for (const id of row.groupIds) members.get(id).push(`${row.runtimeId}::${row.workId}`);
      }
    }
    state.collections = groupList.map(group => ({ ...group,
      builtIn: group.id === 'favorites' || group.builtIn === true,
      membershipRevision: complete ? host.groupsRevision : null,
      cardIds: complete ? members.get(group.id) : (Array.isArray(group.works) ? group.works : []).map(work => `${work.runtimeId}::${work.workId}`) }));
    const lists = await Promise.all(runtimeIds.map(async runtimeId => {
      const rows = unwrap(await api.library.listWorks(runtimeId));
      return rows.map(row => {
        const workId = row.workId || row.id;
        const id = `${runtimeId}::${workId}`;
        const old = state.cards.find(card => card.id === id);
        const hasInlineCover = Boolean(row.coverUrl);
        const noBackendCover = row.hasCover === false;
        const cachedLwCover = !hasInlineCover && runtimeId === 'cooperative-rp-runtime'
          ? readCachedLwPackageCover(workId)
          : '';
        const cover = hasInlineCover
          ? row.coverUrl
          : cachedLwCover
            ? cachedLwCover
            : (!noBackendCover && old?._hasBackendCoverUrl && old.cover ? old.cover : getDefaultCoverForWork(workId, runtimeId, row.title));
        const latestAt = latestTimestamp({ ...row, branches: old?.branches || [], saves: old?.saves || [], lastPlayedAt: row.lastPlayedAt || old?.lastPlayedAt });
        const newSaveOpenings = publishedOpenings(runtimeId, row);
        const card = { ...old, ...row, id, workId, runtimeId, systemId: systemId(runtimeId),
          title: row.title || row.workId, author: row.author || '本地作品', tags: row.tags || [],
          synopsis: workSynopsis(row), messages: old?.messages || [], branches: old?.branches || [],
          lastPlayedAt: latestAt || old?.lastPlayedAt || '',
          newSaveOpenings,
          greetings: newSaveOpenings === undefined ? (row.openings || []).map(opening => opening.label || opening.id) : old?.greetings || [],
          variables: old?.variables || {}, worldbook: old?.worldbook || [], regexes: old?.regexes || [], thScripts: old?.thScripts || [],
          wsExt: old?.wsExt || { persona: '', greetingBodies: [], personality: '', scenario: '', mesExample: '', systemPrompt: '', postHistory: '' },
          cover,
          _hasBackendCoverUrl: hasInlineCover || Boolean(cachedLwCover) || (!noBackendCover && Boolean(old?._hasBackendCoverUrl)),
          _coverResolved: hasInlineCover || Boolean(cachedLwCover) || noBackendCover || Boolean(old?._coverResolved) };
        return card;
      });
    }));
    state.cards = lists.flat();
    if (!state.cards.some(card => card.id === state.activeCardId)) state.activeCardId = state.cards[0]?.id || '';
    if (!host.projects[state.wsCardId] && !state.cards.some(card => card.id === state.wsCardId)) state.wsCardId = state.cards[0]?.id || '';
    const needSummary = state.cards.filter(card =>
      card && !card.messages?.length && !card.sessionCount && !card.floorCount
      && ['sillytavern', 'agent-tavern', 'cooperative-rp-runtime'].includes(card.runtimeId)
    );
    if (needSummary.length && typeof api.library?.listSessions === 'function') {
      void Promise.allSettled(needSummary.slice(0, 24).map(async card => {
        const rows = unwrap(await api.library.listSessions(card.runtimeId, card.workId));
        if (!Array.isArray(rows) || !rows.length) return false;
        let maxFloors = 0;
        let maxTurnCount = null;
        let latest = '';
        for (const s of rows) {
          if (Number.isInteger(s?.turnCount) && s.turnCount >= 0) {
            maxTurnCount = maxTurnCount === null ? s.turnCount : Math.max(maxTurnCount, s.turnCount);
          }
          const fl = Number(s?.messageCount || s?.floors || s?.turnCount || 0);
          if (fl > maxFloors) maxFloors = fl;
          const ts = s?.updatedAt || s?.lastSavedAt || s?.createdAt || '';
          if (ts && ts > latest) latest = ts;
        }
        card.sessionCount = rows.length;
        if (card.runtimeId === 'cooperative-rp-runtime' && maxTurnCount !== null) {
          card.turnCount = maxTurnCount;
        } else if (maxFloors > 0) {
          card.floorCount = maxFloors;
        }
        if (latest && (!card.lastPlayedAt || latest > card.lastPlayedAt)) card.lastPlayedAt = latest;
        return true;
      })).then(results => {
        if (!disposed && results.some(r => r.status === 'fulfilled' && r.value)) {
          if (state.tab === 'play' && !state.routeStack.length) render();
        }
      }).catch(() => {});
    }
  }

  function applySnapshot(card, input) {
    const snapshot = unwrap(input);
    const changedIdentity = api.play.navigation?.bind(snapshot);
    if (changedIdentity) {
      atEditor.reset();
      host.atRetry = null;
      if (state.sheet?.payload?.atEdit) state.sheet = null;
      delete state.playVisibleFloorLimitByCard[card.id];
      state.activeMsgActionsId = null;
      if (state.pendingPlayScrollFloor?.sessionId) state.pendingPlayScrollFloor = null;
      state.playCardDiagnostics = { ...(state.playCardDiagnostics || {}), [card.id]: [] };
      document.getElementById('m-st-swipe-history-modal')?.remove();
      state.lwBranchesByKey = {};
      state.lwActorModels = null;
      state.playRecoveryBanner = state.playReauthBanner = null;
      passivePanelGeneration += 1;
      mountedPassiveKey = '';
      passiveDeclarativePanelCtrl.unmount();
      mountedStream = mountedStructure = mountedSignature = undefined;
      panelUpdates = panelUpdates.then(async () => {
        await panelVirtualizer.reset();
        await unmountStageAppEntries({ clearHost: false });
        await panelLifecycle.unmountPanels({ closeHelpers: true });
        mountedOriginalUi = undefined;
        mountedAtTemplates = undefined;
      }).catch(report);
    }
    const previous = host.snapshots[card.id];
    const changedSave = changedIdentity || previous && (previous.sessionId !== snapshot.sessionId ||
      (previous.memoryScope?.branchId ?? previous.branchId) !== (snapshot.memoryScope?.branchId ?? snapshot.branchId));
    if (card.runtimeId === 'agent-tavern') {
      atSnapshotVersion++;
    }
    host.snapshots[card.id] = snapshot;
    clearPendingPassiveDraftOffer();
    stVarUndoStore.reconcileWithSnapshot(snapshot);
    const normalizedCaps = normalizeCardCapabilities(snapshot.cardCapabilities);
    if (normalizedCaps) card.cardCapabilities = normalizedCaps;
    card.settlement = snapshot.settlement;
    card.lwChronicler = snapshot.lwChronicler;
    card.lwRecovery = snapshot.lwRecovery || null;
    card.sessionId = snapshot.sessionId;
    if (card === host.trial?.card) {
      if (isTrialInteraction(card, snapshot)) trialPermissions.refresh(host.trial, snapshot);
      else host.trial.permission = null;
    }
    if (card.sessionId && card !== host.trial?.card) {
      (state.lastSessionByCard ||= {})[card.id] = card.sessionId;
      saveLocalPrefs();
    }
    card.sessionRevision = Number(snapshot.revision);
    card.protocol = snapshot.protocol || card.protocol;
    if (card.protocol === 'lwn/v1') {
      card.branchId = snapshot.branchId;
      card.interruptedRequest = snapshot.interruptedRequest ? structuredClone(snapshot.interruptedRequest) : null;
      card.failedDraft = snapshot.failedDraft ? structuredClone(snapshot.failedDraft) : null;
      if (!snapshot.failedDraft) state.lwnFailedDraftDismissedKey = '';
      if (snapshot.interruptedRequest?.text && card.id) {
        const slot = bindPlayDraftSlot(snapshot);
        const key = draftKey(snapshot, card.id);
        const reqId = String(snapshot.interruptedRequest.requestId || `${key}::${snapshot.interruptedRequest.text}`);
        const seen = (state.restoredLwnInterruptedReqIds ||= new Set());
        if (!seen.has(reqId)) {
          seen.add(reqId);
          if (slot) {
            if (!slot.read().text) slot.edit(snapshot.interruptedRequest.text);
          } else if (!state.playDraftByCard?.[key]) {
            state.playDraftByCard = { ...(state.playDraftByCard || {}), [key]: snapshot.interruptedRequest.text };
          }
        }
      }
    } else {
      card.interruptedRequest = null;
      card.failedDraft = null;
      state.lwnFailedDraftDismissedKey = '';
      card.branchId = card.protocol === 'lw-work/v1' ? snapshot.branchId || 'main'
        : snapshot.memoryScope?.branchId || snapshot.branchId || (card.runtimeId === 'sillytavern' ? snapshot.sessionId : 'main');
    }
    const nextStHint = extractStInterruptedHint(snapshot, { isTrial: Boolean(host.trial) });
    if (!nextStHint) {
      if (state.stInterruptedState) {
        stInterruptedSeq++;
        state.stInterruptedState = null;
      }
    } else if (state.stInterruptedState?.hint?.key !== nextStHint.key) {
      stInterruptedSeq++;
      state.stInterruptedState = {
        hint: nextStHint,
        loading: false,
        inspection: null,
        confirmOverwrite: false,
        dismissedKey: ''
      };
    }
    if (Array.isArray(snapshot.guides)) card.sessionGuides = structuredClone(snapshot.guides);
    if (typeof snapshot.guideRevision === 'number') card.guideRevision = snapshot.guideRevision;
    card.lwUi = snapshot.lwUi;
    const difficulty = snapshot.lwDifficultyMode ?? snapshot.difficultyMode;
    if (difficulty) card.lwDifficultyMode = difficulty;
    if (snapshot.memoryScope && typeof snapshot.memoryScope === 'object') card.memoryScope = structuredClone(snapshot.memoryScope);
    if (['limited', 'dramatic'].includes(snapshot.narrationMode)) card.narrationMode = snapshot.narrationMode;
    if (snapshot.protocol === 'lw-work/v1') {
      card.lwNarrationUnsupported = snapshot.lwRules === 'classic';
    }
    if (snapshot.stShellState) api.stShell.accept(snapshot);
    const rows = snapshot.messages || snapshot.stShellState?.snapshot?.messages || [];
    const hasStShell = Boolean(snapshot.stShellState || snapshot.archiveKind === 'st-shell');
    const stDisplayById = new Map();
    if (Array.isArray(snapshot.stShellState?.display)) {
      for (const item of snapshot.stShellState.display) {
        if (item && item.id !== undefined) {
          const key = String(item.id);
          stDisplayById.set(key, stDisplayById.has(key) ? null : item);
        }
      }
    }
    const displayed = new Set([...stDisplayById.entries()].filter(([, v]) => Boolean(v)).map(([k]) => k));
    const activePersonaName = state.userPersonas.find(persona => persona.id === state.activePersonaId)?.name || '你';
    const prevMsgCount = card.messages?.length || 0;
    const prevMsgsById = new Map((changedSave ? [] : card.messages || []).map(row => [String(row.id), row]));
    card.messages = rows.map((row, index) => {
      const id = String(row.id || row.messageId || index);
      const prev = prevMsgsById.get(id);
      const autoTrans = extractAutoTranslationView(row);
      const legacyStringTrans = typeof row.translation === 'string' ? row.translation : '';
      const swipeId = row.swipeId ?? row.swipe_id ?? 0;
      const versionIdx = row.versionIdx ?? '';
      const originalSourceText = autoTrans ? autoTrans.sourceText : String(row.text ?? row.content ?? '');
      const rawSource = originalSourceText;
      const sameBranch = !prev || !prev._translationBranchId || prev._translationBranchId === (resolveRecoveryBranchId(snapshot, null) || '');
      const transActive = !isLocalPluginExecutionPaused();
      const sameSourceAsPrev = Boolean(
        !changedSave
        && prev
        && transActive
        && sameBranch
        && String(prev.swipeId ?? 0) === String(swipeId)
        && String(prev.versionIdx ?? '') === String(versionIdx)
        && String(prev._translationSourceRaw ?? '') === rawSource
      );
      const persistedTrans = (autoTrans && transActive) ? autoTrans.joinedText : ((legacyStringTrans && transActive) || (sameSourceAsPrev ? (prev?.translationText || '') : ''));
      const persistedTransLang = (autoTrans && transActive) ? (autoTrans.targetLanguage || '') : (sameSourceAsPrev ? (prev?.translationLang || '') : '');
      const persistedManualCache = sameSourceAsPrev && prev?._manualTranslationCache ? prev._manualTranslationCache : null;
      const visibleSource = autoTrans ? originalSourceText : ((card.runtimeId === 'agent-tavern' ? row.displayText : undefined) ?? row.text ?? row.content ?? '');
      return {
        ...row,
        id,
        swipeId,
        hiddenFromContext: row.hiddenFromContext === true,
        turnId: row.turnId,
        turnNumber: Number.isSafeInteger(row.turnNumber) ? row.turnNumber : undefined,
        role: row.role,
        speaker: row.speaker || row.speakerName || row.characterName || row.actorName || row.name || (row.role === 'user' ? activePersonaName : card.title),
        floor: index + 1,
        autoTranslationView: autoTrans,
        originalSourceText,
        _translationSourceRaw: rawSource,
        _translationBranchId: resolveRecoveryBranchId(snapshot, null) || '',
        ...(persistedManualCache ? { _manualTranslationCache: persistedManualCache } : {}),
        mediaAttachments: normalizeMessageMediaAttachments(row.mediaAttachments),
        ...(normalizeTurnMediaLayout(row.mediaLayout) ? { mediaLayout: normalizeTurnMediaLayout(row.mediaLayout) } : {}),
        variableUpdate: row.variableUpdate && typeof row.variableUpdate === 'object' ? row.variableUpdate : null,
        ...(persistedTrans ? { translationText: persistedTrans } : {}),
        ...(persistedTransLang ? { translationLang: persistedTransLang } : {}),
        ...(() => {
          if (!hasStShell || row.role !== 'assistant') return {};
          const stDisp = stDisplayById.get(id) || stDisplayById.get(String(row.messageId)) || (index === 0 ? stDisplayById.get('opening') : null);
          const stTranslationSource = extractStManualTranslationSource(stDisp);
          if (!stDisp) return { stTranslationSource };
          const plainOnly = isPlainProseStDisplay(stDisp);
          const stDisplayPlainHtml = plainOnly ? sanitizeStPlainDisplayHtml(stDisp) : '';
          const stDisplayCanSingleReplace = canReplaceStPlainWithTranslation(stDisp);
          return {
            hasStDisplayFrame: Boolean(stDisp.authorPanel || stDisp.html),
            stDisplayPlainOnly: isPlainProseStDisplay(stDisp),
            stDisplayCanSingleReplace,
            stTranslationSource,
            ...(stDisplayPlainHtml ? { stDisplayPlainHtml } : {})
          };
        })(),
        paragraphs: [row.role === 'assistant' && (displayed.has(id) || displayed.has(String(row.messageId)) || (index === 0 && displayed.has('opening'))) ? '' : expandGreeting(visibleSource, activePersonaName, card.title)]
      };
    });
    if (snapshot.lwSuggestions && card.messages.at(-1)?.role === 'assistant') {
      const tail = card.messages.at(-1);
      tail.choices = snapshot.lwSuggestions.choices;
      tail.optionsSource = snapshot.lwSuggestions.status === 'failed' ? 'failed' : 'platform';
    }
    if (card.runtimeId === 'agent-tavern' && card.messages.at(-1)?.role === 'assistant') {
      const optionsSource = snapshot.agentTavern?.optionsSource || null;
      const tail = card.messages.at(-1);
      const rawTail = rows.at(-1);
      card.atOptionsSource = optionsSource;
      tail.optionsSource = optionsSource;
      tail.optionsFailureCode = String(snapshot.agentTavern?.optionsFailure?.code || rawTail?.optionsFailure?.code || '');
      tail.choices = ['author-panel', 'disabled'].includes(optionsSource)
        ? []
        : (snapshot.agentTavern?.suggestedActions || []).map(item => item.text);
    }
    if ((!previous || changedSave) && rows.length > 1 && !state.pendingPlayScrollFloor) {
      state.pendingPlayScrollFloor = { cardId: card.id, sessionId: snapshot.sessionId, floor: rows.length, latest: true };
      state.playHasUnreadReply = false;
    } else if (card.messages.length > prevMsgCount && state.playUserScrolledUp) {
      state.playHasUnreadReply = true;
    }
    card.variables = snapshot.state || snapshot.stShellState?.snapshot?.state || snapshot.lwFrame?.uiState || {};
    if (Array.isArray(snapshot.openings)) {
      card.greetings = snapshot.openings.map((opening, index) => typeof opening === 'string' ? opening : opening.label || opening.id || `开场 ${index + 1}`);
      card.wsExt.greetingBodies = snapshot.openings.map(opening => typeof opening === 'string' ? opening : opening.text || '');
    } else if (rows.length === 1 && Array.isArray(rows[0]?.swipes) && rows[0].swipes.length > 1) {
      card.greetings = rows[0].swipes.map((body, index) => String(body || '').replace(/<[^>]+>/g, '').trim().slice(0, 48) || `开场 ${index + 1}`);
      card.wsExt.greetingBodies = rows[0].swipes.map(body => String(body || ''));
    } else if (rows.length >= 1 && Number(rows[0]?.swipeCount) > 1) {
      const count = Number(rows[0].swipeCount);
      card.greetings = Array.from({ length: count }, (_, index) => card.greetings?.[index] || `开场 ${index + 1}`);
    }
    card.activeBranch = snapshot.title || snapshot.opening?.label || '当前存档';
    if (snapshot.settlementPendingTurnId || snapshot.lwChronicler?.status === 'pending' || snapshot.lwSuggestions?.status === 'pending') {
      const current = () => !disposed && host.snapshots[card.id] === snapshot && card.sessionId === snapshot.sessionId;
      void withTurnKeepAlive('正在更新本轮状态', () => readAfterSettlement(snapshot, input => api.play.read(input).then(unwrap)))
        .then(next => {
          if (!next || !current()) return;
          applySnapshot(card, next);
          if (activeCard() === card) render();
        }, () => { if (current() && activeCard() === card) showToast('正文已保存，暂时读不到后台状态。请重新打开当前存档查看。'); });
    }
    card.activeGreetingIdx = (rows.length === 1 && (rows[0]?.swipeId != null || rows[0]?.swipe_id != null))
      ? (rows[0].swipeId ?? rows[0].swipe_id)
      : (snapshot.openingIndex ?? snapshot.stShellState?.snapshot?.openingIndex ?? card.activeGreetingIdx ?? 0);
    if (card.protocol === 'lw-work/v1') {
      card.lwRules = snapshot.lwRules;
      const index = snapshot.openings?.findIndex(row => row.id === snapshot.opening?.id);
      if (index >= 0) card.activeGreetingIdx = index;
    }
    if (card.protocol === 'lw-work/v1' && api.lwTrainer?.readState) {
      void lwTrainerSession.refresh({ workId: card.workId, sessionId: card.sessionId, branchId: card.branchId }).then(res => {
        if (disposed || !res || host.snapshots[card.id] !== snapshot) return;
        card.lwDifficultyMode = res.difficultyMode || card.lwDifficultyMode || 'hardcore';
        state.lwTrainerState = { ...res, workId: card.workId, sessionId: card.sessionId, branchId: card.branchId };
        render();
      }).catch(() => {});
    }
    return snapshot;
  }
  function latestTimestamp(card) {
    let best = '';
    let bestMs = 0;
    const consider = value => {
      if (!value) return;
      const ms = new Date(value).getTime();
      if (Number.isFinite(ms) && ms > bestMs) { bestMs = ms; best = value; }
    };
    consider(card?.lastPlayedAt);
    consider(card?.lastSavedAt);
    // Editing a work does not mean the player returned to a save.
    for (const b of card?.branches || []) { consider(b?.lastSavedAt); consider(b?.updatedAt); consider(b?.updated); }
    for (const s of card?.saves || []) {
      consider(s?.lastSavedAt); consider(s?.updatedAt); consider(s?.updated);
      for (const b of s?.branches || []) { consider(b?.lastSavedAt); consider(b?.updatedAt); consider(b?.updated); }
    }
    return best;
  }
  async function refreshSessions(card) {
    const local = card.runtimeId === 'agent-tavern' || (card.runtimeId === 'sillytavern' && host.stShellSession);
    const managed = local ? unwrap(await api.sessionManagement?.listSessions?.(scope(card))) : null;
    const rows = managed ?? unwrap(await api.library.listSessions(card.runtimeId, card.workId));
    if (!Array.isArray(rows)) throw new Error('未取得存档列表，请重新读取。');
    card.branches = rows.filter(row => !row.draftOnly).map(row => {
      const unavailable = Boolean(row.unavailable);
      const rawFloors = unavailable ? null : (row.messageCount ?? row.turnCount);
      return {
        ...row,
        id: row.sessionId,
        sessionId: row.sessionId,
        runtimeId: row.runtimeId || card.runtimeId,
        unavailable,
        code: unavailable ? (row.code || 'LWN_SAVE_UNAVAILABLE') : '',
        name: saveTitle({ ...row, runtimeId: row.runtimeId || card.runtimeId, floors: unavailable ? undefined : rawFloors }),
        floors: unavailable ? null : (rawFloors || 0),
        updated: row.updatedAt || ''
      };
    });
    card.saves = card.branches.map(branch => ({ id: branch.sessionId, name: branch.name, updated: branch.updated, branches: [branch] }));
    const latestAt = latestTimestamp(card);
    if (latestAt) card.lastPlayedAt = latestAt;
    card.activeSaveId = card.sessionId;
    card.activeBranchId = card.sessionId;
    return managed != null;
  }
  let openingCard = false;
  async function openCard(card, options = {}, forkTarget) {
    if (openingCard) throw new Error('正在打开存档，请稍候。');
    if (state.isStreaming || (options.branchId && isLwChroniclerBusy(host.snapshots[card?.id]))) throw new Error('请先等本轮结束或停止生成，再切换存档。');
    openingCard = true;
    api.play.navigation?.invalidate();
    document.getElementById('m-st-swipe-history-modal')?.remove();
    try { await loadPlaySession(card, options, forkTarget); }
    finally { openingCard = false; }
  }
  async function loadPlaySession(card, { activate = false, fromAdoption, ...options }, forkTarget) {
    // openCard 自己已使旧票失效；此处只防等待新档期间的另一次导航。
    const openingCurrent = forkTarget && api.play.navigation?.capture();
    const input = { ...scope(card), ...options };
    const prevActive = activeCard();
    const prevLwnSnap = prevActive ? (host.snapshots[prevActive.id]?.protocol === 'lwn/v1' ? host.snapshots[prevActive.id] : null) : null;
    let isLwnV1 = card.protocol === 'lwn/v1' || options.protocol === 'lwn/v1' || prevLwnSnap?.runtimeId === card.runtimeId || host.runtimePlayStatus?.[card.runtimeId]?.protocol === 'lwn/v1';
    if (card.runtimeId === 'cooperative-rp-runtime' && !host.runtimePlayStatus?.[card.runtimeId] && api?.play?.status) {
      const st = unwrapOptional(await api.play.status(card.runtimeId).catch(() => null));
      if (st) {
        host.runtimePlayStatus = { ...(host.runtimePlayStatus || {}), [card.runtimeId]: st };
        isLwnV1 = st.protocol === 'lwn/v1';
        if (isLwnV1) card.protocol = 'lwn/v1';
      }
    }
    if (activate && card.runtimeId !== 'cooperative-rp-runtime' && await refreshSessions(card)) {
      const selected = card.branches.find(row => row.sessionId === input.sessionId);
      if (!selected) throw new Error('该存档已不在列表中，请重新选择。');
      const active = unwrap(await api.sessionManagement.switchBranch({ ...scope(card), sessionId: selected.sessionId, expectedRevision: selected.revision }));
      if (active?.sessionId !== selected.sessionId) throw new Error('未能确认切换存档，请刷新后重试。');
    }
    if (!options.intent && !input.sessionId) {
      if (card.sessionId && (!isLwnV1 || options.branchId)) {
        Object.assign(input, { sessionId: card.sessionId, intent: 'resume' });
      } else {
        await refreshSessions(card);
        const savedId = card.sessionId || state.lastSessionByCard?.[card.id];
        const sorted = [...(card.branches || [])].sort((a, b) => String(b.lastSavedAt || b.updated || '').localeCompare(String(a.lastSavedAt || a.updated || '')));
        const matched = savedId && sorted.find(b => b.sessionId === savedId);
        const preferred = isLwnV1
          ? ((matched && !matched.unavailable ? matched : null) || sorted.find(b => b.isActive && !b.unavailable) || sorted.find(b => !b.unavailable) || matched || sorted[0])
          : (matched || sorted.find(b => b.isActive) || sorted[0]);
        if (preferred?.sessionId) {
          Object.assign(input, { sessionId: preferred.sessionId, intent: 'resume' });
        } else if (isLwnV1 && card.sessionId) {
          Object.assign(input, { sessionId: card.sessionId, intent: 'resume' });
        }
      }
    }
    if (prevLwnSnap && (!input.sessionId || prevLwnSnap.sessionId !== input.sessionId || prevLwnSnap.workId !== card.workId)) {
      await api.play.close(lwnScope(prevLwnSnap)).catch(() => {});
    }
    if (card.protocol === 'lw-work/v1' && !input.intent) input.intent = 'new';
    const wrapLwnRevisionError = (err) => err?.code === 'LWN_REVISION'
      ? Object.assign(new Error('原档已保留。请用仍包含该作品修订的应用版本打开原档，或在独立目录中恢复备份后用该版本打开。也可另开新档玩现版。'), { code: 'LWN_REVISION', cause: err })
      : err;
    let snapshot;
    if (isLwnV1) {
      if (input.sessionId && options.intent !== 'new') {
        try {
          snapshot = unwrap(await api.play.open({
            ...scope(card),
            sessionId: input.sessionId,
            ...(options.branchId ? { branchId: options.branchId } : {})
          }));
        } catch (err) {
          throw wrapLwnRevisionError(err);
        }
      } else {
        const opened = unwrap(await api.library.open({ ...scope(card), intent: 'play' }));
        if (!opened?.sessionId) throw new Error('未能创建 LWN 预览新存档。');
        snapshot = unwrap(await api.play.open({ ...scope(card), sessionId: opened.sessionId }));
      }
    } else if (options.anchorId && api.lwPackage?.openAnchor) {
      snapshot = unwrap(await api.lwPackage.openAnchor({
        workId: card.workId,
        anchorId: options.anchorId,
        actorId: options.actorId ?? null
      }));
    } else {
      try {
        snapshot = unwrap(await api.play.open(input));
      } catch (err) {
        throw wrapLwnRevisionError(err);
      }
    }
    if (forkTarget && (!forkTarget.onPage() || (openingCurrent && !openingCurrent()))) return;
    if (forkTarget && ((snapshot?.runtimeId && snapshot.runtimeId !== card.runtimeId) ||
        (forkTarget.branchId && resolveRecoveryBranchId(snapshot) !== forkTarget.branchId))) {
      throw new Error('未能核对新分支，请重新读取存档列表。');
    }
    if (!snapshot?.sessionId || (snapshot.workId && snapshot.workId !== card.workId) || (options.expectedWorkId && snapshot.workId !== options.expectedWorkId) || (input.intent === 'resume' && snapshot.sessionId !== input.sessionId)) {
      throw new Error('未能核对打开指定作品的存档。');
    }
    if (isLwnV1 && options.branchId && (
      snapshot.runtimeId !== card.runtimeId ||
      snapshot.workId !== card.workId ||
      snapshot.sessionId !== input.sessionId ||
      snapshot.branchId !== options.branchId
    )) {
      throw new Error('未能核对打开指定分支，已保留当前视图。');
    }
    if (fromAdoption && !fromAdoption()) return;
    applySnapshot(card, snapshot);
    if (snapshot.protocol === 'lw-work/v1' && snapshot.lwRules !== 'classic' && snapshot.branchId && snapshot.opening?.id && !snapshot.narrationMode && api.play?.getNarrationMode) {
      const q = {
        runtimeId: 'cooperative-rp-runtime',
        workId: snapshot.workId || card.workId,
        sessionId: snapshot.sessionId,
        branchId: snapshot.branchId,
        openingId: snapshot.opening.id
      };
      void api.play.getNarrationMode(q).then(unwrap).then(res => {
        if (host.snapshots[card.id] !== snapshot) return;
        if (['limited', 'dramatic'].includes(res?.narrationMode)) {
          snapshot.narrationMode = res.narrationMode;
          card.narrationMode = res.narrationMode;
          if (!state.sheet) render();
        }
      }).catch(err => {
        if (err?.code === 'PLAY_OPERATION_UNSUPPORTED' && host.snapshots[card.id] === snapshot) {
          card.lwNarrationUnsupported = true;
          if (!state.sheet) render();
        }
      });
    }
    const openScope = {
      runtimeId: card.runtimeId,
      workId: card.workId,
      sessionId: snapshot.sessionId,
      branchId: resolveRecoveryBranchId(snapshot, card.branchId || null),
      ...(card.runtimeId === 'cooperative-rp-runtime' && snapshot?.opening?.id ? { openingId: snapshot.opening.id } : {})
    };
    const pendingClue = !host.trial ? findPendingPlayClue(openScope) : null;
    const openDraftSlot = !host.trial ? bindPlayDraftSlot(snapshot) : null;
    const slotPending = openDraftSlot?.read()?.pending || null;
    const pendingTarget = pendingClue || (slotPending ? { ...openScope, requestId: slotPending.requestId }
      : !host.trial && card.runtimeId === 'agent-tavern' ? discoverAtSend(openScope, snapshot) : null);
    if (pendingTarget) {
      const currentNav = typeof api?.play?.navigation?.capture === 'function' ? api.play.navigation.capture() : () => true;
      const verified = await api.play.read(buildPlayReadQuery(pendingTarget, pendingTarget.requestId)).then(unwrap).catch(() => null);
      if (host.snapshots[card.id] !== snapshot || !currentNav()) return;
      const matchedFresh = verified && sameExactPlayScope(openScope, verified) ? verified : null;
      if (!verified || matchedFresh || pendingTarget.hostPending) {
        const outcome = interpretPlayRecoveryOutcome({
          pending: { ...pendingTarget, query: true },
          snapshot: matchedFresh || (pendingTarget.hostPending ? null : snapshot),
          mode: 'check'
        });
        if (matchedFresh && (outcome.status === 'completed' || outcome.committed)) {
          clearSentImages(openScope, pendingTarget.requestId);
        }
        if (outcome.status === 'completed') {
          clearPendingPlayClue({ scope: pendingTarget, requestId: pendingTarget.requestId });
          finishPlayDraftSlot(openDraftSlot, pendingTarget.requestId, 'committed');
          if (pendingPlayRecovery?.requestId === pendingTarget.requestId) pendingPlayRecovery = null;
          state.playRecoveryBanner = null;
          if (matchedFresh && outcome.snapshotApplied) applySnapshot(card, matchedFresh);
          showToast(outcome.message || '已自动核对并同步上一轮最新回复');
        } else if (outcome.status === 'accepted') {
          pendingPlayRecovery = { ...pendingTarget, query: true };
          state.playRecoveryBanner = { scope: pendingPlayRecovery, requestId: pendingTarget.requestId, status: 'accepted', stage: outcome.stage, committed: outcome.committed, requiresReview: false, message: outcome.message };
          savePendingPlayClue({ ...pendingTarget, status: 'accepted', stage: outcome.stage, committed: outcome.committed, requiresReview: false, message: outcome.message });
          showToast(outcome.message || '检测到后台仍在处理上一轮生成，请稍候核对原档');
        } else if (outcome.status === 'failed' || outcome.status === 'reviewed') {
          clearPendingPlayClue({ scope: pendingTarget, requestId: pendingTarget.requestId });
          finishPlayDraftSlot(openDraftSlot, pendingTarget.requestId, outcome.committed ? 'committed' : 'not-committed');
          if (pendingPlayRecovery?.requestId === pendingTarget.requestId) pendingPlayRecovery = null;
          state.playRecoveryBanner = null;
          if (outcome.snapshotApplied && matchedFresh) applySnapshot(card, matchedFresh);
          if (outcome.status === 'reviewed') showToast(outcome.message);
        } else {
          if ((outcome.snapshotApplied || outcome.requiresReview || (outcome.recoverInterrupted === true && !state.isStreaming)) && matchedFresh) applySnapshot(card, matchedFresh);
          pendingPlayRecovery = { ...pendingTarget, query: true };
          state.playRecoveryBanner = { scope: pendingPlayRecovery, requestId: pendingTarget.requestId, status: 'unknown', stage: outcome.stage, committed: outcome.committed, requiresReview: outcome.requiresReview, message: outcome.message };
          savePendingPlayClue({ ...pendingTarget, status: 'unknown', stage: outcome.stage, committed: outcome.committed, requiresReview: outcome.requiresReview, message: outcome.message });
        }
      }
    }
    await syncCardInteraction(card);
    if (forkTarget && !forkTarget.onPage()) return;
    state.activeCardId = card.id;
    if (forkTarget || !card.branches?.some(b => b.sessionId === card.sessionId)) await refreshSessions(card);
    card.activeSaveId = card.activeBranchId = card.sessionId;
  }
  async function forkAndOpen(card, messageId, { title } = {}) {
    const parent = playInput(card);
    const route = state.routeStack?.at(-1);
    const { sheet, centerModal } = state;
    const onPage = () => !disposed && activeCard() === card && state.routeStack?.at(-1) === route &&
      state.sheet === sheet && state.centerModal === centerModal;
    const current = api.play.navigation?.capture();
    const original = host.snapshots[card.id];
    const onParent = () => onPage() && (!current || current()) && card.sessionId === parent.sessionId &&
      host.snapshots[card.id] === original;
    if (!onParent()) return;
    let expectedRevision = card.sessionRevision;
    if (!title && typeof api.play.read === 'function') {
      const fresh = await api.play.read(parent).then(unwrap).catch(() => null);
      if (!onParent()) return;
      if (fresh?.sessionId && fresh.sessionId !== parent.sessionId) throw new Error('原存档已变化，请刷新后再试。');
      if (Number.isFinite(Number(fresh?.revision))) expectedRevision = Number(fresh.revision);
    }
    const forked = unwrap(await api.sessionManagement.forkSession({ ...parent, messageId, expectedRevision,
      ...(title ? { title } : {}), activate: true }));
    if (!onParent()) return;
    const sessionId = forked?.sessionId || forked?.branchSessionId;
    if (typeof sessionId !== 'string' || !sessionId.trim() || sessionId === parent.sessionId ||
        (forked.parentSessionId && forked.parentSessionId !== parent.sessionId) ||
        (forked.runtimeId && forked.runtimeId !== parent.runtimeId) || (forked.workId && forked.workId !== parent.workId)) {
      showToast('没有收到对应的新档号，请先核对存档列表。');
      return;
    }
    await openCard(card, { sessionId, intent: 'resume' }, { onPage, branchId: forked.branchId });
    if (!onPage() || card.sessionId !== sessionId || host.snapshots[card.id]?.sessionId !== sessionId) return;
    state.sheet = null;
    if (!title) state.centerModal = null;
    render();
    showToast(title ? '已创建新分支' : '已从该楼层开启新分支');
  }
  let memoryV1JobTimer = null;
  let memoryV1SearchTimer = null;
  let memoryV1WriteSeq = 0;
  let memoryV1SourceResolveSeq = 0;
  let archiveBranchTreeSeq = 0;
  let archiveBranchSheet = null;
  function verifyBranchTreeHeader(input, value) {
    const { runtimeId, workId, sessionId, branchId } = input.scope;
    if (value?.runtimeId !== runtimeId || value.workId !== workId || value.sessionId !== sessionId ||
        value.branchId !== (input.branchId ?? branchId) || value.openingId !== (input.openingId ?? null)) {
      throw Object.assign(new Error('当前档案已变化'), { code: 'PLAY_SCOPE_INVALID' });
    }
    if (String(value?.revision ?? '') !== String(input.expectedRevision ?? '')) {
      throw Object.assign(new Error('请重新读取原档'), { code: 'REVISION_STALE' });
    }
  }
  function branchTreeScopeToken(snapshot, input) {
    if (!snapshot || !input?.scope) return '';
    return JSON.stringify([
      snapshot.protocol ?? '',
      input.bindingId ?? '',
      input.scope.workspaceId ?? '',
      input.scope.runtimeId ?? '',
      input.scope.workId ?? '',
      input.scope.sessionId ?? '',
      input.branchId ?? input.scope.branchId ?? '',
      input.openingId ?? null,
      String(input.expectedRevision ?? '')
    ]);
  }
  function stopMemoryV1JobTimer() {
    if (memoryV1JobTimer) { clearTimeout(memoryV1JobTimer); memoryV1JobTimer = null; }
  }
  function isCurrentMobileMemoryV1(capturedVm, capturedBindingId) {
    return Boolean(
      !disposed &&
      capturedVm &&
      capturedBindingId &&
      state.storyMemoryV1 === capturedVm &&
      state.storyMemoryV1.active &&
      state.storyMemoryV1.bindingId === capturedBindingId
    );
  }
  function currentMemoryV1Binding(card) {
    const binding = card ? host.snapshots[card.id]?.archiveBinding : null;
    return api?.memory && isUnifiedMemoryBinding(binding) ? binding : null;
  }
  function ensureMobileMemoryV1State(card) {
    const binding = currentMemoryV1Binding(card);
    if (!binding) {
      stopMemoryV1JobTimer();
      state.storyMemoryV1 = { active: false, cardId: card?.id || '', bindingId: '', snapshotRevision: '', capabilities: null, collection: 'journal', items: [], total: 0, hasMore: false, offset: 0, loading: false, error: '', detailItem: null, detailLoading: false, sourcesOpen: false, sourcesQuery: '', sourcesItems: [], sourcesTotal: 0, sourcesHasMore: false, sourcesOffset: 0, sourcesLoading: false, summarizeConfirmOpen: false, automaticConfirmOpen: false, summarizeJob: null, configBusy: false };
      return null;
    }
    const prev = state.storyMemoryV1;
    if (!prev || !prev.active || prev.bindingId !== binding.bindingId || prev.cardId !== card.id) {
      stopMemoryV1JobTimer();
      const cols = primaryMemoryCollections(binding.memoryCapabilities);
      state.storyMemoryV1 = {
        active: true,
        cardId: card.id,
        bindingId: binding.bindingId,
        snapshotRevision: binding.snapshotRevision || '',
        capabilities: structuredClone(binding.memoryCapabilities),
        collection: cols.includes('journal') ? 'journal' : (cols[0] || 'journal'),
        items: [],
        total: 0,
        hasMore: false,
        offset: 0,
        loading: false,
        error: '',
        detailItem: null,
        detailLoading: false,
        sourcesOpen: false,
        sourcesQuery: '',
        sourcesItems: [],
        sourcesTotal: 0,
        sourcesHasMore: false,
        sourcesOffset: 0,
        sourcesLoading: false,
        summarizeConfirmOpen: false,
        automaticConfirmOpen: false,
        summarizeJob: null,
        configBusy: false
      };
      return state.storyMemoryV1;
    }
    return prev;
  }
  function pollMobileMemoryV1Job(card, bindingId, jobId) {
    stopMemoryV1JobTimer();
    if (!bindingId || !api?.memory?.job) return;
    memoryV1JobTimer = setTimeout(async () => {
      memoryV1JobTimer = null;
      const vm = state.storyMemoryV1;
      if (disposed || !vm?.active || vm.bindingId !== bindingId) return;
      const res = unwrapOptional(await api.memory.job({ bindingId, ...(jobId ? { jobId } : {}) }).catch(() => null));
      if (!res || state.storyMemoryV1?.bindingId !== bindingId) return;
      vm.summarizeJob = res;
      if (res.snapshotRevision) vm.snapshotRevision = res.snapshotRevision;
      if (res.status === 'running') {
        render();
        pollMobileMemoryV1Job(card, bindingId, res.jobId || jobId);
        return;
      }
      if (res.status === 'completed') {
        showToast('剧情日记已生成。');
        await refreshMemoryV1(card, { describeFirst: true, offset: 0, append: false });
      } else if (res.status === 'discarded') {
        showToast('因剧情发生回退或改写，本次剧情日记总结已作废。');
        render();
      } else if (res.status === 'failed') {
        showToast('剧情日记生成失败，可稍后手动重试。');
        render();
      }
    }, 1800);
  }
  async function handleMobileMemoryV1Error(card, error, { retryRefresh = true, expectedVm = null, expectedBindingId = '' } = {}) {
    if (expectedBindingId && !isCurrentMobileMemoryV1(expectedVm, expectedBindingId)) return null;
    const info = classifyMemoryError(error);
    showToast(info.message);
    if (!retryRefresh || !card) return info;
    if (info.kind === 'retired') {
      const snap = host.snapshots[card.id];
      const branchId = resolveRecoveryBranchId(snap, card.branchId || null);
      const fresh = unwrapOptional(await api.play.read({ ...playInput(card), ...(branchId ? { branchId } : {}) }).catch(() => null));
      if (expectedBindingId && !isCurrentMobileMemoryV1(expectedVm, expectedBindingId)) return info;
      if (fresh && activeCard()?.id === card.id && fresh.sessionId === card.sessionId) {
        applySnapshot(card, fresh);
        await refreshMemoryV1(card, { describeFirst: true, offset: 0, append: false });
      }
      return info;
    }
    if (info.kind === 'stale' || info.kind === 'unavailable' || info.kind === 'source-changed') {
      await refreshMemoryV1(card, { describeFirst: true, offset: 0, append: false });
    }
    return info;
  }
  async function refreshMemoryV1Sources(card, { offset = 0, append = false } = {}) {
    const vm = ensureMobileMemoryV1State(card);
    if (!vm || !hasSourcesCollection(vm.capabilities)) return;
    const bindingId = vm.bindingId;
    vm.sourcesLoading = true;
    render();
    try {
      const res = unwrap(await api.memory.list({
        bindingId,
        collection: 'sources',
        query: String(vm.sourcesQuery || '').trim(),
        offset,
        limit: 30,
        ...(append && vm.snapshotRevision ? { expectedRevision: vm.snapshotRevision } : {})
      }));
      if (state.storyMemoryV1?.bindingId !== bindingId) return;
      const items = Array.isArray(res?.items) ? res.items : [];
      if (res?.snapshotRevision) vm.snapshotRevision = res.snapshotRevision;
      if (append) {
        const seen = new Set(vm.sourcesItems.map(it => it.id));
        vm.sourcesItems = [...vm.sourcesItems, ...items.filter(it => !seen.has(it.id))];
      } else {
        vm.sourcesItems = items;
      }
      vm.sourcesOffset = offset + items.length;
      vm.sourcesTotal = typeof res?.total === 'number' ? res.total : vm.sourcesItems.length;
      vm.sourcesHasMore = Boolean(res?.hasMore);
    } catch (error) {
      await handleMobileMemoryV1Error(card, error, { retryRefresh: error?.code === 'MEMORY_STALE' });
    } finally {
      if (state.storyMemoryV1?.bindingId === bindingId) vm.sourcesLoading = false;
      render();
    }
  }
  async function refreshMemoryV1(card, { describeFirst = true, offset = 0, append = false, collection } = {}) {
    const vm = ensureMobileMemoryV1State(card);
    if (!vm) return false;
    const bindingId = vm.bindingId;
    vm.loading = true;
    vm.error = '';
    try {
      if (describeFirst || !vm.capabilities) {
        const desc = unwrapOptional(await api.memory.describe({ bindingId }).catch(() => null));
        if (desc?.memoryCapabilities && state.storyMemoryV1?.bindingId === bindingId) {
          vm.capabilities = structuredClone(desc.memoryCapabilities);
          vm.snapshotRevision = desc.snapshotRevision || vm.snapshotRevision;
          if (host.snapshots[card.id]?.archiveBinding?.bindingId === bindingId) {
            host.snapshots[card.id].archiveBinding = {
              ...host.snapshots[card.id].archiveBinding,
              snapshotRevision: vm.snapshotRevision,
              memoryCapabilities: structuredClone(desc.memoryCapabilities)
            };
          }
        }
      }
      const cols = primaryMemoryCollections(vm.capabilities);
      const nextCol = collection || vm.collection;
      vm.collection = cols.includes(nextCol) ? nextCol : (cols.includes('journal') ? 'journal' : (cols[0] || 'journal'));
      const query = hasCapabilityAction(vm.capabilities, 'search') ? String(state.memorySearchQuery || '').trim() : '';
      const res = unwrap(await api.memory.list({
        bindingId,
        collection: vm.collection,
        query,
        offset,
        limit: 30,
        ...(append && vm.snapshotRevision ? { expectedRevision: vm.snapshotRevision } : {})
      }));
      if (state.storyMemoryV1?.bindingId !== bindingId) return true;
      const items = Array.isArray(res?.items) ? res.items : [];
      if (res?.snapshotRevision) vm.snapshotRevision = res.snapshotRevision;
      if (append) {
        const seen = new Set(vm.items.map(it => it.id));
        vm.items = [...vm.items, ...items.filter(it => !seen.has(it.id))];
      } else {
        vm.items = items;
      }
      vm.offset = offset + items.length;
      vm.total = typeof res?.total === 'number' ? res.total : vm.items.length;
      vm.hasMore = Boolean(res?.hasMore);
      if (!append && offset === 0 && !query) {
        const totalsMap = { ...(vm.collectionTotals || {}), [vm.collection]: vm.total };
        if (cols.length > 1) {
          await Promise.all(cols.filter(c => c !== vm.collection).map(async c => {
            try {
              const other = unwrapOptional(await api.memory.list({ bindingId, collection: c, query: '', offset: 0, limit: 1 }));
              if (state.storyMemoryV1?.bindingId === bindingId && typeof other?.total === 'number') {
                totalsMap[c] = other.total;
              }
            } catch { /* ignore individual collection count errors */ }
          }));
        }
        if (state.storyMemoryV1?.bindingId === bindingId) {
          vm.collectionTotals = totalsMap;
          vm.allPrimaryTotal = Object.values(totalsMap).reduce((sum, n) => sum + (Number.isFinite(Number(n)) ? Number(n) : 0), 0);
        }
      }
      if (vm.capabilities?.summary?.manual && !append && offset === 0 && api.memory.job) {
        const latestJob = unwrapOptional(await api.memory.job({ bindingId }).catch(() => null));
        if (latestJob && state.storyMemoryV1?.bindingId === bindingId) {
          vm.summarizeJob = latestJob;
          if (latestJob.status === 'running') pollMobileMemoryV1Job(card, bindingId, latestJob.jobId);
        }
      }
      if (vm.sourcesOpen && !append && offset === 0) {
        void refreshMemoryV1Sources(card, { offset: 0, append: false });
      }
    } catch (error) {
      if (error?.code === 'MEMORY_STALE' && append) {
        vm.loading = false;
        showToast('记忆快照已更新，已重新加载当前列表。');
        return refreshMemoryV1(card, { describeFirst: true, offset: 0, append: false });
      }
      if (error?.code === 'PLAY_ARCHIVE_RETIRED') {
        vm.loading = false;
        await handleMobileMemoryV1Error(card, error, { retryRefresh: true });
        return true;
      }
      vm.error = error?.message || '读取剧情记忆失败';
    } finally {
      if (state.storyMemoryV1?.bindingId === bindingId) vm.loading = false;
    }
    return true;
  }
  async function refreshWorkshopMemoryView(card) {
    if (!api?.workshopSkills?.memory) return;
    const target = card || getCard(state.wsCardId || state.activeCardId);
    const wmv = (state.workshopMemoryView ||= { scopeKey: '', cardId: '', cardTitle: '', styleItems: [], memoItems: [], loading: false, loaded: false });
    if (!target?.workId) {
      wmv.scopeKey = ''; wmv.cardId = ''; wmv.cardTitle = ''; wmv.styleItems = []; wmv.memoItems = []; wmv.loaded = true; wmv.loading = false;
      return;
    }
    const sc = scope(target);
    const scopeKey = `${sc.runtimeId}:${sc.workId}`;
    wmv.scopeKey = scopeKey;
    wmv.cardId = target.id;
    wmv.cardTitle = target.title || target.workId;
    wmv.loading = true;
    try {
      const [styleRes, memoRes] = await Promise.all([
        api.workshopSkills.memory({ scope: sc, collection: 'style', offset: 0, limit: 50 }).then(unwrapOptional).catch(() => null),
        api.workshopSkills.memory({ scope: sc, collection: 'memo', offset: 0, limit: 50 }).then(unwrapOptional).catch(() => null)
      ]);
      if (state.workshopMemoryView.scopeKey !== scopeKey) return;
      wmv.styleItems = Array.isArray(styleRes?.items) ? styleRes.items : [];
      wmv.memoItems = Array.isArray(memoRes?.items) ? memoRes.items : [];
      wmv.loaded = true;
    } finally {
      if (state.workshopMemoryView.scopeKey === scopeKey) wmv.loading = false;
    }
  }
  async function refreshMemory(card) {
    if (!card.sessionId) await openCard(card);
    const usedV1 = await refreshMemoryV1(card, { describeFirst: true, offset: 0, append: false });
    if (!usedV1) {
      const bindingId = host.snapshots[card.id]?.archiveBinding?.bindingId;
      const result = unwrap(await api.archive.list({ includeSuppressed: true }, bindingId));
      const rows = Array.isArray(result) ? result : result?.entries || result?.items || [];
      state.memoriesBySystem[card.systemId] = rows.map(row => ({ ...row, id: row.id || row.entryId, cardId: card.id,
        category: ({ player_note: 'manual', entity_registry: 'entity', relationship_impression: 'relation', story_diary: 'diary' })[row.kind] || 'manual',
        content: row.text || '', muted: row.status === 'suppressed', updatedAt: row.updatedAt || '' }));
      if (bindingId && api.archive?.call) {
        const dedups = await memoryLayer2.refreshArchiveDeduplications(bindingId).catch(() => []);
        const activeDedups = Array.isArray(dedups) ? dedups.filter(row => row.mode !== 'undo' && !row.undone && !row.undoneAt && !row.invalidated) : [];
        state.lastArchiveDeduplicationId = activeDedups.length ? (activeDedups.at(-1).id || activeDedups.at(-1).deduplicationId) : null;
      }
    }
    await memoryLayer2.refreshPersonal().catch(() => {});
    state.personalMemories = [...memoryLayer2.state.entries];
    state.personalTrash = [...memoryLayer2.state.trash];
    await refreshWorkshopMemoryView(card).catch(() => {});
  }
  function applyCardGrants(card, grants) {
    if (card === host.trial?.card) {
      if (host.trial.permission) host.trial.permission.grants = grants;
      if (grants.card_iframe !== true) render();
      return;
    }
    (state.cardGrantsById ||= {})[card.id] = grants;
    (state.cardSafetyById[card.id] ||= {}).enhancedUi = interactionCapabilities.some(name => grants[name] === true);
  }
  async function syncCardInteraction(card, changes) {
    const snapshot = host.snapshots[card.id];
    if (!snapshot?.cardUiIdentity) return;
    const trial = host.trial;
    if ((trial || snapshot.trial?.isolated) && (trial?.card !== card || !trial.permission?.grants || !isTrialInteraction(card, snapshot))) return;
    const current = () => !disposed && host.snapshots[card.id] === snapshot && card.sessionId === snapshot.sessionId &&
      (!trial || host.trial === trial && !trial.closing);
    const changed = await syncInteractionGrants({ service: api.cardUi, card: snapshot.cardUiIdentity,
      defaults: !changes && state.defaultFullCardInteractive !== false, changes, current, publish: grants => applyCardGrants(card, grants) });
    if (changed && current()) {
      authRevision += 1;
      state.cardUiAuthRevision = authRevision;
      const next = unwrap(await api.play.read(playInput(card)));
      if (!current() || next.sessionId !== snapshot.sessionId || next.memoryScope?.branchId !== snapshot.memoryScope?.branchId) return;
      if (trial && (!isTrialInteraction(card, next) || next.cardUiIdentity.cardRevision !== snapshot.cardUiIdentity.cardRevision))
        throw new Error('试玩版本已变化，请重新打开草稿。');
      applySnapshot(card, next);
    }
  }
  function addGuidedProject(project) {
    const { targetRuntime } = project;
    const id = `project::${project.projectId}`;
    host.projects[id] = { id, projectId: project.projectId, workId: project.projectId, runtimeId: project.runtimeId, targetRuntime,
      title: project.title, systemId: 'st', tags: [], cover: getDefaultCoverForWork(project.projectId, 'sillytavern', project.title) };
    if (project.sessionId) host.agents[id] = { sessionId: project.sessionId };
    return id;
  }
  function addNativeDraft(entry) {
    const sc = entry?.scope || entry;
    if (!sc?.runtimeId || !sc?.workId) return null;
    const id = `draft::${sc.runtimeId}::${sc.workId}`;
    const sys = systemId(sc.runtimeId);
    const title = entry.title || (sc.runtimeId === 'cooperative-rp-runtime' ? '新建 Living-World 作品' : '新建角色卡');
    host.projects[id] = {
      id,
      draftOnly: true,
      workId: sc.workId,
      runtimeId: sc.runtimeId,
      systemId: sys,
      protocol: sc.runtimeId === 'cooperative-rp-runtime' ? 'lw-work/v1' : undefined,
      title,
      tags: [],
      cover: getDefaultCoverForWork(sc.workId, sc.runtimeId, title)
    };
    return id;
  }
  const readWorkshopCard = async targetScope => api.workshopSkills?.readCard
    ? unwrap(await api.workshopSkills.readCard({ scope: targetScope }).catch(() => api.workshop('workshopCardRead', { scope: targetScope })))
    : unwrap(await api.workshop('workshopCardRead', { scope: targetScope }));

  function draftReadGuard(id) {
    const draft = host.workshop[id], activity = latestSave.get(draft?.view);
    return () => !disposed && host.workshop[id] === draft && latestSave.get(draft?.view) === activity;
  }
  async function loadWorkshop(source, replaceFailed) {
    if (!source) return;
    if ((source.systemId === 'coop' || source.protocol === 'lw-work/v1') && !source.draftOnly) return;
    await flushWorkshopInputs();
    const local = host.workshop[source.id];
    if (local?.saveError && local !== replaceFailed) {
      saveLabel(local.view, '草稿未保存');
      return local.view;
    }
    const currentDraft = draftReadGuard(source.id);
    let reopenedSessionId = '';
    if (source.projectId && !host.agents[source.id]?.sessionId) {
      const project = unwrap(await api.workshop('authorWorkbenchGetState', { projectId: source.projectId }));
      const { guide } = unwrap(await api.workshop('readOpeningGuide', { projectId: source.projectId }));
      if (guide.sessionId !== project.sessionId) throw new Error('制卡会话已改变，请重新打开草稿');
      reopenedSessionId = project.sessionId;
      const proposals = guide.proposals.filter(item => !isVersionRollback(item));
      host.agents[source.id] = { sessionId: project.sessionId, permission: guide.permission, proposals,
        autoDraftRunning: guide.autoDraft?.running === true, applicationState: null };
      if (proposals.length !== guide.proposals.length) syncRollbackTicket(source, project.sessionId, guide);
      state.wsInteractionsByCard[source.id] = guide.pendingInteractions ?? [];
      const session = getActiveWsSession(source.id);
      session.title = project.title;
      session.messages = guide.messages.map((item, i) => ({ ...item, id: `resumed-${i}` }));
      showToast(`已接续草稿 r${project.state.version}。${guide.proposals.length ? '请先确认或退回当前提案。' : '未确认的内容请重新提案。'}`);
    }
    const receipt = await readWorkshopCard(scope(source));
    if (!currentDraft()) return host.workshop[source.id]?.view;
    if (source.runtimeId === 'cooperative-rp-runtime' && source.draftOnly) {
      const card = { ...source, title: receipt?.card?.world?.title || source.title };
      host.workshop[card.id] = { ...receipt, view: card };
      host.projects[card.id] = card;
      state.wsAutoSaveLabel = `草稿 r${receipt?.revision ?? 0}`;
      return card;
    }
    const card = projectWorkshop(source, receipt);
    if (reopenedSessionId && api.agents?.readEditState && host.agents[source.id]?.sessionId === reopenedSessionId) {
      const seqMap = (host.appRefreshSeq ??= Object.create(null));
      const seq = (seqMap[source.id] || 0) + 1;
      seqMap[source.id] = seq;
      try {
        const current = unwrap(await api.agents.readEditState({ sessionId: reopenedSessionId, proposalView: 'diff' }));
        if (host.agents[source.id]?.sessionId === reopenedSessionId && seqMap[source.id] === seq) {
          const agent = host.agents[source.id];
          agent.applicationState = projectApplicationState(source, reopenedSessionId, current);
          if (current?.edit !== undefined) agent.edit = current.edit;
          if (current?.lastUndo !== undefined) agent.lastUndo = current.lastUndo ?? null;
        }
      } catch {
        if (host.agents[source.id]?.sessionId === reopenedSessionId && seqMap[source.id] === seq) {
          host.agents[source.id].applicationState = null;
        }
      }
    }
    return card;
  }
  function workshopBookInfo(card) {
    return { creator: card.author, character_version: card.creatorVersion, tags: structuredClone(card.tags), synopsis: card.synopsis };
  }
  function projectWorkshop(source, receipt) {
    if (!receipt?.card || !Number.isSafeInteger(receipt.revision)) throw new Error('本地服务未返回工坊草稿及其修订');
    // 工坊只投影草稿，不把标题、开场白或初始变量写回书架和正在游玩的存档。
    const existing = host.workshop[source.id]?.view;
    if (latestSave.has(existing)) return existing;
    const card = { ...source };
    const validRegexMirror = normalizeWorkshopRegexMirror(receipt?.regexMirror, receipt?.card);
    host.workshop[card.id] = {
      ...receipt,
      baselineCard: structuredClone(receipt.card),
      view: card,
      regexMirror: validRegexMirror,
      regexMirrorRevision: validRegexMirror ? receipt.revision : null,
      regexMirrorReverifyRequired: false,
      regexMirrorReverifyPromise: null
    };
    if (state.wsCardId === card.id) state.wsAutoSaveLabel = `草稿 r${receipt.revision}`;
    const data = workshopCardUiData(receipt.card), ext = extractWorkshopCardExtensions(data);
    card.title = data.name || card.title;
    card.author = data.creator ?? card.author;
    const savedSynopsis = readWorkshopCardSynopsis(receipt.card);
    card.synopsis = savedSynopsis !== undefined ? savedSynopsis : '';
    card.creatorVersion = data.character_version ?? card.creatorVersion;
    card.tags = structuredClone(data.tags ?? card.tags);
    host.workshop[card.id].bookInfo = workshopBookInfo(card);
    card.wsExt = { persona: data.description || '', personality: data.personality || '', scenario: data.scenario || '',
      mesExample: data.mes_example || '', creatorNotes: data.creator_notes || '', systemPrompt: data.system_prompt || '',
      postHistory: data.post_history_instructions || '', greetingBodies: data.first_mes || data.alternate_greetings?.length ? [data.first_mes || '', ...(data.alternate_greetings || [])] : [],
      depthPromptText: data.extensions?.depth_prompt?.prompt || '', depthPromptNum: data.extensions?.depth_prompt?.depth ?? 4,
      depthPromptRole: data.extensions?.depth_prompt?.role || 'system' };
    card.workshopLoaded = true;
    const prevGreetings = Array.isArray(card.greetings) ? card.greetings : [];
    const extGreetingTitles = data.extensions?.rph_greeting_titles;
    card.greetings = card.wsExt.greetingBodies.map((body, index) => {
      const savedTitle = Array.isArray(extGreetingTitles) ? extGreetingTitles[index] : undefined;
      // 普通 ST 的正文和标题来自同一版。升主或恢复开场后，旧槽位可能已换人。
      if (isRegisteredStCard(card)) {
        return typeof savedTitle === 'string' && savedTitle.trim() ? savedTitle : greetingTitle(body, index);
      }
      if (typeof savedTitle === 'string' && savedTitle.trim()) return savedTitle.trim();
      const existingTitle = String(prevGreetings[index] || '').trim();
      if (existingTitle && existingTitle !== `开场白 ${index + 1}`) return existingTitle;
      return greetingTitle(body, index);
    });
    const rawWbEntries = data.character_book?.entries;
    const wbList = Array.isArray(rawWbEntries) ? rawWbEntries : rawWbEntries && typeof rawWbEntries === 'object' ? Object.values(rawWbEntries) : [];
    card.worldbook = wbList.map((entry, idx) => workshopWorldbookUiEntry(entry, idx, data.character_book || null));
    card.regexes = (ext.stRegexes || []).map((entry, idx) => ({
      ...entry,
      _wsOriginIndex: Number.isInteger(entry?._wsOriginIndex) ? entry._wsOriginIndex : idx,
      _wsUiKey: typeof entry?._wsUiKey === 'string' && entry._wsUiKey ? entry._wsUiKey : `rx-slot-${idx}`,
      _wsHasExplicitId: Boolean(entry?._wsHasExplicitId),
      sourceId: Object.hasOwn(entry || {}, 'sourceId') ? entry.sourceId : entry?.id,
      name: entry.scriptName,
      find: entry.findRegex,
      replace: entry.replaceString
    }));
    const scripts = ext.helperScripts ?? (Array.isArray(receipt.card.helperScripts)
      ? receipt.card.helperScripts.map(workshopHelperScriptUiEntry) : []);
    const rawInitVars = ext.initVars ?? (Array.isArray(receipt.card.initVars) ? receipt.card.initVars : []);
    card.thScripts = scripts.map(normalized => {
      return { ...normalized, code: normalized.content, desc: normalized.info,
        dataJson: normalized.data, buttons: normalized.button?.buttons || [] };
    });
    card.variables = Object.fromEntries(rawInitVars.map(entry => [entry.key, entry.value]));
    card.wsExt.variableRows = rawInitVars;
    card.wsExt.variableSource = ext.variableSource;
    const rawStateSchema = receipt.card?.stateSchema ?? receipt.card?.pack?.stateSchema ?? null;
    card.stateSchema = rawStateSchema && typeof rawStateSchema === 'object' ? structuredClone(rawStateSchema) : null;
    if (card.projectId || card.draftOnly) host.projects[card.id] = card;
    return card;
  }
  let saveTask = Promise.resolve();
  let pendingInput;
  const latestSave = new WeakMap(), editedFields = new WeakMap();
  function releasePendingInput() {
    if (!pendingInput) return;
    clearTimeout(pendingInput.timer);
    pendingInput.release();
    pendingInput = undefined;
  }
  async function flushWorkshopInputs() {
    let queued;
    do {
      releasePendingInput();
      queued = saveTask;
      await queued;
    } while (saveTask !== queued);
  }
  function scheduleWorkshopSave(card, element) {
    if (!card) return;
    // 从第一笔输入起就占用保存队列。失焦或离页只提前执行同一笔保存。
    if (pendingInput?.card !== card) {
      releasePendingInput();
      let release;
      const delay = new Promise(resolve => { release = resolve; });
      pendingInput = { card, release, task: enqueueWorkshopSave(card, delay) };
    }
    clearTimeout(pendingInput.timer);
    pendingInput.timer = setTimeout(releasePendingInput, 450);
    editedFields.set(element, { card, value: element.value });
    saveLabel(card, '待保存');
  }
  function saveLabel(card, label) {
    if (disposed || state.wsCardId !== card.id || host.workshop[card.id]?.view !== card) return;
    state.wsAutoSaveLabel = label;
    const tag = document.querySelector('[data-ws-save-status]');
    if (tag) tag.textContent = label;
  }
  function saveWorkshop(card) {
    const scheduled = pendingInput?.card === card ? pendingInput.task : undefined;
    releasePendingInput();
    return scheduled ?? enqueueWorkshopSave(card);
  }
  function enqueueWorkshopSave(card, delay) {
    const pending = saveTask.then(async () => {
      if (delay) await delay;
      if (latestSave.get(card) === pending) saveLabel(card, '正在保存…');
      return writeWorkshop(card);
    });
    latestSave.set(card, pending);
    const finish = label => {
      if (latestSave.get(card) !== pending) return;
      latestSave.delete(card);
      saveLabel(card, label);
    };
    saveTask = pending.then(revision => {
      finish(`草稿已保存 r${revision} · 尚未更新作品`);
    }, error => {
      if (host.workshop[card.id]?.view === card) host.workshop[card.id].saveError = error.message;
      finish('草稿未保存');
    });
    return pending;
  }
  function getWorkshopRegexMirror(cardId) {
    const meta = host.workshop[cardId];
    if (!meta) return null;
    if (meta.regexMirrorReverifyRequired) {
      return {
        pending: true,
        notice: '正在复核最新修订的局部正则镜像状态，复核完成前不会单边保存。'
      };
    }
    if (!meta.regexMirror || meta.regexMirrorRevision !== meta.revision) return null;
    const verified = normalizeWorkshopRegexMirror(meta.regexMirror, meta.card);
    if (!verified) return null;
    return { ...verified, notice: describeWorkshopRegexMirrorNotice(verified) };
  }
  host.getWorkshopRegexMirror = getWorkshopRegexMirror;
  async function reverifyWorkshopRegexMirror(card, meta, targetScope) {
    const targetRevision = meta.revision;
    const targetCard = meta.card;
    const targetSourceRevision = meta.sourceRevision;
    if (meta.regexMirrorReverifyPromise && meta.regexMirrorReverifyTargetRevision === targetRevision && meta.regexMirrorReverifyTargetCard === targetCard) {
      return meta.regexMirrorReverifyPromise;
    }
    const task = (async () => {
      try {
        const fresh = await readWorkshopCard(targetScope);
        if (disposed || host.workshop[card.id] !== meta || meta.view !== card || meta.revision !== targetRevision || meta.card !== targetCard) {
          return { ok: false, reason: 'stale', mirror: null };
        }
        const res = verifyWorkshopRegexMirrorReverify({
          fresh,
          expectedRevision: targetRevision,
          expectedSourceRevision: targetSourceRevision,
          expectedCard: targetCard
        });
        if (res.ok) {
          meta.regexMirror = res.mirror;
          meta.regexMirrorRevision = targetRevision;
          meta.regexMirrorReverifyRequired = false;
          return res;
        }
        meta.regexMirror = null;
        meta.regexMirrorRevision = null;
        meta.regexMirrorReverifyRequired = true;
        return res;
      } catch {
        if (!disposed && host.workshop[card.id] === meta && meta.view === card && meta.revision === targetRevision && meta.card === targetCard) {
          meta.regexMirror = null;
          meta.regexMirrorRevision = null;
          meta.regexMirrorReverifyRequired = true;
        }
        return { ok: false, reason: 'read-failed', mirror: null };
      }
    })();
    meta.regexMirrorReverifyPromise = task;
    meta.regexMirrorReverifyTargetRevision = targetRevision;
    meta.regexMirrorReverifyTargetCard = targetCard;
    task.finally(() => {
      if (meta.regexMirrorReverifyPromise === task) {
        meta.regexMirrorReverifyPromise = null;
        meta.regexMirrorReverifyTargetRevision = null;
        meta.regexMirrorReverifyTargetCard = null;
      }
    });
    return task;
  }
  async function writeWorkshop(card) {
    const meta = host.workshop[card.id];
    if (!meta) throw new Error('请先打开该卡的工坊工作副本');
    if (meta.view !== card) throw new Error('草稿已重新载入，请在当前版本中编辑。');
    const targetScope = scope(card);
    if (meta.regexMirrorReverifyRequired === true) {
      const verified = await reverifyWorkshopRegexMirror(card, meta, targetScope);
      if (!verified?.ok) {
        const msg = '未能复核最新修订的正则镜像状态，已保留本地手稿，未执行单边保存，请核对后重试。';
        meta.saveError = msg;
        throw Object.assign(new Error(msg), { code: 'WORKSHOP_REGEX_MIRROR_REVERIFY_REQUIRED', reason: verified?.reason || 'read-failed' });
      }
    }
    const variableRows = new Map(card.wsExt.variableRows?.map(row => [row.key, row]));
    const info = workshopBookInfo(card);
    const hasExplicitSynopsisEdit = typeof info.synopsis === 'string' && info.synopsis !== meta.bookInfo.synopsis;
    card.workshopData = {
      ...card.wsExt,
      ...(hasExplicitSynopsisEdit ? { synopsis: info.synopsis } : {}),
      firstMes: card.wsExt.greetingBodies[0] || '',
      depthPrompt: { prompt: card.wsExt.depthPromptText || '', depth: card.wsExt.depthPromptNum ?? 4, role: card.wsExt.depthPromptRole || 'system' },
      stWorldbook: card.worldbook,
      stRegexes: card.regexes.map(({ name, find, replace, ...entry }) => ({
        ...entry,
        _wsOriginIndex: Number.isInteger(entry?._wsOriginIndex) ? entry._wsOriginIndex : null,
        _wsUiKey: typeof entry?._wsUiKey === 'string' && entry._wsUiKey ? entry._wsUiKey : undefined,
        _wsHasExplicitId: Boolean(entry?._wsHasExplicitId),
        sourceId: Object.hasOwn(entry || {}, 'sourceId') ? entry.sourceId : entry?.id,
        scriptName: name ?? entry.scriptName ?? '',
        findRegex: find ?? entry.findRegex ?? '',
        replaceString: replace ?? entry.replaceString ?? ''
      })),
      helperScripts: card.thScripts.map(entry => ({ ...entry, content: entry.code ?? entry.content ?? '', info: entry.desc ?? entry.info ?? '', data: entry.dataJson ?? entry.data,
        button: { enabled: entry.button?.enabled ?? true, buttons: entry.buttons || entry.button?.buttons || [] } })),
      initVars: Object.entries(card.variables || {}).map(([key, value]) => ({ ...variableRows.get(key), key, value })) };
    const isAt = card.runtimeId === 'agent-tavern' || meta.card?.schema === 'rph-at-card/v1';
    const atExtra = isAt ? buildAtNativeHelperPayload(meta.card, card) : {};
    const submittedRegexKeys = Array.isArray(card.regexes) ? card.regexes.map(r => r?._wsUiKey ?? null) : null;
    const activeMirror = (meta.regexMirror && meta.regexMirrorRevision === meta.revision)
      ? normalizeWorkshopRegexMirror(meta.regexMirror, meta.card)
      : null;
    const merged = mergeWorkshopUiCard(meta.card, card, atExtra, { regexMirror: activeMirror });
    if (merged.data) {
      for (const key of ['creator', 'character_version', 'tags']) {
        if (JSON.stringify(info[key]) !== JSON.stringify(meta.bookInfo[key])) merged.data[key] = info[key];
      }
    }
    if (!card.draftOnly && !card.projectId && !state.worksLibraryAutoSnapshottedIds?.[card.id] && api.agents?.saveMilestone && targetScope.runtimeId !== 'cooperative-rp-runtime') {
      try {
        const sid = await agentSession(card);
        if (sid) {
          const existing = api.agents.listMilestones
            ? unwrap(await api.agents.listMilestones({ sessionId: sid }).catch(() => null))
            : null;
          const existingAuto = (existing?.milestones || []).find(m =>
            m?.resumeCursor?.from === 'mobile-v27-auto-pre-edit'
            || m?.resumeCursor?.from === 'desktop-v17-auto-pre-edit'
            || m?.label === '自动原版备份 · 修改前'
          );
          if (existingAuto) {
            state.worksLibraryAutoSnapshottedIds = { ...(state.worksLibraryAutoSnapshottedIds || {}), [card.id]: { milestoneId: existingAuto.milestoneId, backendPersisted: true } };
          } else {
            const saveBaseline = async (rev) => unwrap(await api.agents.saveMilestone({
              sessionId: sid,
              label: '自动原版备份 · 修改前',
              stage: 'core',
              resumeCursor: { node: 'versions', from: 'mobile-v27-auto-pre-edit' },
              expectedRevision: rev
            }));
            const canMaterializeBaseline = targetScope.runtimeId !== 'agent-tavern' || Boolean(meta.card?.stCompatibility);
            const materializeBaselineCopy = async () => {
              if (!canMaterializeBaseline) return false;
              const baseReceipt = unwrap(await (api.workshopSkills?.saveCard
                ? api.workshopSkills.saveCard({ scope: targetScope, card: structuredClone(meta.card), expectedRevision: meta.revision })
                : api.workshop('workshopCardSave', { scope: targetScope, card: structuredClone(meta.card), expectedRevision: meta.revision })));
              if (Number.isInteger(baseReceipt?.revision)) {
                meta.revision = baseReceipt.revision;
                return true;
              }
              return false;
            };
            let savedMs = null;
            if (!(Number(meta.revision) > 0) && canMaterializeBaseline) {
              await materializeBaselineCopy();
            }
            if (Number(meta.revision) > 0) {
              try {
                savedMs = await saveBaseline(meta.revision);
              } catch (msErr) {
                if (msErr?.code === 'WORKSHOP_MILESTONE_EMPTY' && canMaterializeBaseline) {
                  const materialized = await materializeBaselineCopy();
                  if (materialized) {
                    savedMs = await saveBaseline(meta.revision);
                  }
                }
              }
            }
            if (savedMs?.saved && Number.isInteger(savedMs.revision)) {
              meta.revision = savedMs.revision;
              state.worksLibraryAutoSnapshottedIds = { ...(state.worksLibraryAutoSnapshottedIds || {}), [card.id]: { milestoneId: savedMs.milestoneId, backendPersisted: true } };
            }
          }
        }
      } catch {
        // Proceed with user save even if optional auto-milestone fails.
      }
    }
    const opKey = `ws:saveCard:${targetScope.runtimeId}:${targetScope.workId}`;
    const operationId = loadPendingOperation(opKey)?.operationId || createOperationId('mwsav');
    savePendingOperation(opKey, { operationId, kind: 'saveCard', scope: targetScope });
    const savePayload = { scope: targetScope, operationId, card: merged, expectedRevision: meta.revision, ...atExtra };
    const legacySavePayload = { scope: targetScope, card: merged, expectedRevision: meta.revision, ...atExtra };
    let receipt;
    try {
      receipt = unwrap(await (api.workshopSkills?.saveCard
        ? api.workshopSkills.saveCard(savePayload)
        : api.workshop('workshopCardSave', legacySavePayload)));
      clearPendingOperation(opKey, operationId);
    } catch (error) {
      if (isUncertainReceiptError(error) && api.workshopSkills?.readOperation) {
        const checked = await reconcilePendingOperation({
          key: opKey,
          operationId,
          readOperation: (id) => api.workshopSkills.readOperation({ scope: targetScope, operationId: id }).then(unwrap)
        });
        if (checked.status === 'completed' && checked.receipt) {
          receipt = checked.receipt;
        } else {
          throw new Error('未收到草稿保存回执，操作可能已落盘，请重新读取核对');
        }
      } else {
        clearPendingOperation(opKey, operationId);
        if (host.workshop[card.id]?.view !== card) throw error;
        if (['WORKSHOP_COPY_STALE', 'WORKSHOP_FIELD_CONFLICT', 'NATIVE_EDIT_CONFLICT'].includes(error?.code)) {
          const baseCard = meta.baselineCard ? structuredClone(meta.baselineCard) : structuredClone(meta.card);
          const conflictObj = {
            code: error.code,
            message: error.message || '草稿已被其他操作更新',
            baseRevision: meta.revision,
            baseSourceRevision: meta.sourceRevision,
            serverRevision: null,
            serverSourceRevision: null,
            serverSourceChanged: error.code === 'NATIVE_EDIT_CONFLICT',
            baselineCard: baseCard,
            localCard: structuredClone(merged),
            serverCard: null,
            fieldChoices: {},
            atDiff: null,
            readError: '',
            localUiSnapshot: {
              wsExt: structuredClone(card.wsExt),
              worldbook: structuredClone(card.worldbook),
              regexes: structuredClone(card.regexes),
              thScripts: structuredClone(card.thScripts),
              variables: structuredClone(card.variables),
              author: card.author,
              creatorVersion: card.creatorVersion,
              tags: Array.isArray(card.tags) ? [...card.tags] : card.tags
            },
            savedAt: Date.now()
          };
          host.workshop[card.id] = {
            ...meta,
            regexMirror: null,
            regexMirrorRevision: null,
            regexMirrorReverifyRequired: false,
            regexMirrorReverifyPromise: null,
            saveError: error.message || '草稿版本已过期，请核对本地与服务端最新修改',
            conflict: conflictObj
          };
          void (api.workshopSkills?.readCard
            ? api.workshopSkills.readCard({ scope: targetScope }).then(unwrap).catch(() => api.workshop('workshopCardRead', { scope: targetScope }).then(unwrap))
            : api.workshop('workshopCardRead', { scope: targetScope }).then(unwrap)
          ).then(latest => {
            const cur = host.workshop[card.id]?.conflict;
            if (cur !== conflictObj || !latest?.card) return;
            cur.readError = '';
            cur.serverRevision = latest.revision;
            cur.serverSourceRevision = latest.sourceRevision;
            cur.serverSourceChanged = Boolean(latest.sourceChanged);
            cur.serverCard = latest.card;
            if (isNativeAtWorkshopCard(latest.card, targetScope.runtimeId) && cur.baselineCard && cur.localCard) {
              cur.atDiff = computeAtFieldChanges({
                baselineCard: cur.baselineCard,
                localCard: cur.localCard,
                serverCard: latest.card,
                choices: cur.fieldChoices
              });
            }
            if (!disposed) render();
          }).catch(readErr => {
            const cur = host.workshop[card.id]?.conflict;
            if (cur !== conflictObj) return;
            cur.readError = readErr?.message || '读取最新草稿失败，你的本地修改已完整保留';
            if (!disposed) render();
          });
        }
        throw error;
      }
    }
    if (!receipt.saved) throw new Error('本地服务未确认草稿保存');
    if (host.workshop[card.id]?.view !== card) return receipt.revision;
    if (isAt && receipt.version) merged.version = receipt.version;
    const nextMirror = normalizeWorkshopRegexMirror(receipt?.regexMirror, receipt?.card || merged);
    const savedDirectLen = Array.isArray(merged?.data?.regex_scripts) ? merged.data.regex_scripts.length : 0;
    const needsReverify = Boolean(activeMirror && !nextMirror && savedDirectLen > 0);
    const nextMeta = {
      ...meta,
      bookInfo: info,
      card: merged,
      baselineCard: structuredClone(merged),
      revision: receipt.revision,
      sourceRevision: receipt.sourceRevision ?? meta.sourceRevision,
      regexMirror: nextMirror,
      regexMirrorRevision: nextMirror ? receipt.revision : null,
      regexMirrorReverifyRequired: needsReverify,
      regexMirrorReverifyPromise: null,
      regexMirrorReverifyTargetRevision: null,
      regexMirrorReverifyTargetCard: null,
      saveError: null,
      conflict: null
    };
    host.workshop[card.id] = nextMeta;
    if (submittedRegexKeys && Array.isArray(card.regexes)) {
      for (const row of card.regexes) {
        if (!row || typeof row !== 'object') continue;
        const pos = (row._wsUiKey && submittedRegexKeys.includes(row._wsUiKey))
          ? submittedRegexKeys.indexOf(row._wsUiKey)
          : -1;
        row._wsOriginIndex = pos >= 0 ? pos : null;
      }
    }
    if (needsReverify) {
      void reverifyWorkshopRegexMirror(card, nextMeta, targetScope).then(res => {
        if (res?.ok && !disposed) render();
      });
    }
    state.wsMilestoneRevisionByCard[card.id] = receipt.revision;
    if (host.agents[card.id]) host.agents[card.id].edit = null;
    return receipt.revision;
  }
  async function agentSession(card) {
    const agent = host.agents[card.id] ||= {};
    if (agent.sessionId) return agent.sessionId;
    agent.opening ||= api.agents.open({ kind: 'workshop', ...scope(card) }).then(unwrap);
    try {
      agent.sessionId = (await agent.opening).sessionId;
      return agent.sessionId;
    } finally { delete agent.opening; }
  }
  async function milestones(card) {
    const sessionId = await agentSession(card);
    const agent = host.agents[card.id];
    const previous = state.wsPendingRollbackByCard[card.id];
    const request = {};
    agent.milestoneList = request;
    const receipt = unwrap(await api.agents.listMilestones({ sessionId }));
    const pending = api.agents.pendingProposals ? await readRollbackQueue(sessionId) : null;
    if (disposed || host.agents[card.id] !== agent || agent.sessionId !== sessionId || agent.milestoneList !== request) {
      throw new Error('里程碑列表已变化，请重新打开版本页');
    }
    const rollbackParts = isRegisteredStCard(card) && Array.isArray(receipt.rollbackParts)
      ? receipt.rollbackParts.filter(part => part === 'worldbook' || part === 'greetings') : [];
    agent.milestoneList = { sessionId, revision: receipt.revision, rollbackParts };
    state.wsMilestonesByCard[card.id] = receipt.milestones || [];
    state.wsMilestoneRevisionByCard[card.id] = receipt.revision;
    if (pending && previous === state.wsPendingRollbackByCard[card.id] && !rollbackBusy.has(card.id)) {
      syncRollbackTicket(card, sessionId, pending);
    }
    return { sessionId, revision: receipt.revision };
  }
  // 整稿和局部恢复都只在版本页核对，不能落入普通勾选批准。
  function isVersionRollback(item, localId) {
    return item.tool === 'rollback_workshop_milestone' || Boolean(localId && item.proposalId === localId);
  }
  const rollbackBusy = new Set();
  const verifiedRollbacks = new WeakSet();

  async function readRollbackQueue(sessionId) {
    const check = unwrap(await api.agents.pendingProposals({ sessionId, proposalView: 'diff' }));
    if (!Array.isArray(check?.proposals) || (check.sessionId !== undefined && check.sessionId !== sessionId)) {
      throw new Error('无法核对当前会话的待审项，请重新打开版本页');
    }
    return check;
  }

  function rollbackApplied(card, ticket, current) {
    const proof = current?.edit?.rollback;
    return Boolean(ticket.part && current?.scope?.runtimeId === card.runtimeId && current.scope.workId === card.workId
      && current.revision === ticket.revision + 1 && current.edit?.canUndo === true && proof?.proposalId === ticket.proposalId
      && proof.milestoneId === ticket.milestoneId && proof.part === ticket.part && proof.fromRevision === ticket.revision);
  }

  function syncRollbackTicket(card, sessionId, current) {
    const tickets = state.wsPendingRollbackByCard;
    const previous = tickets[card.id];
    const rows = current.proposals.filter(row => row?.proposalId && isVersionRollback(row)
      && (row.sessionId === undefined || row.sessionId === sessionId));
    // 版本页重开优先保留本次核过的票；宿主只列出待审号时不据此补签。
    if (previous?.sessionId === sessionId) {
      if (rows.some(row => row.proposalId === previous.proposalId)) return;
      if (previous.unknown && !rollbackApplied(card, previous, current)) return;
    }
    const next = rows[0];
    tickets[card.id] = next ? { sessionId, proposalId: next.proposalId, part: next.part,
      milestoneId: next.milestoneId, revision: next.revision, label: next.summary, verified: false } : null;
  }

  async function handleMilestoneRollback(name, data) {
    const id = state.wsCardId, target = getCard(id), agent = host.agents[id];
    const route = state.routeStack.at(-1);
    const sessionId = agent?.sessionId;
    const legacyRequest = name === 'ws-ms-request-rollback' && data('part') === null;
    if (!target || target.id !== id || !sessionId
      || (!legacyRequest && (data('ms-card') !== id || data('ms-session') !== sessionId))) {
      throw new Error('作品或会话已切换，请重新打开版本页');
    }
    if (rollbackBusy.has(id)) throw new Error('这项恢复正在处理，请稍候');
    const tickets = state.wsPendingRollbackByCard;
    const pending = tickets[id];
    const sameSession = () => !disposed && host.agents[id] === agent && agent.sessionId === sessionId;
    const samePage = () => sameSession() && state.wsCardId === id && state.routeStack.at(-1) === route;
    const currentDraft = draftReadGuard(id);
    const list = agent.milestoneList;
    const canSubmit = () => samePage() && currentDraft() && tickets[id] === pending
      && list && agent.milestoneList === list && list.sessionId === sessionId
      && Number.isSafeInteger(list.revision) && list.revision === host.workshop[id]?.revision
      && !host.workshop[id].saveError && !host.workshop[id].conflict
      && !latestSave.has(host.workshop[id]?.view) && !agent.busy && !agent.wbSelectPending && !agent.wbSelectUncertain;
    rollbackBusy.add(id);
    try {
      if (name === 'ws-restore-version' || name === 'ws-ms-request-rollback') {
        const milestoneId = data('ms-id') || data('snap-id');
        const part = legacyRequest || data('part') === 'all' ? undefined : data('part');
        const mark = state.wsMilestonesByCard[id]?.find(item => item.milestoneId === milestoneId);
        const { revision } = await reviewedDraft(target);
        if (!mark || !canSubmit() || (!legacyRequest && data('ms-revision') !== String(revision))
          || (part !== undefined && (!isRegisteredStCard(target) || !list.rollbackParts.includes(part)))) {
          throw new Error('当前版本不支持这项恢复，请重新打开版本页核对');
        }
        // 本地列表可能尚未加载或已被清空。先查同会话，再决定能否签发新票。
        const check = await readRollbackQueue(sessionId);
        if (!canSubmit()) throw new Error('工作稿或会话已变化，请重新核对');
        if (check.proposals.length || check.busy || check.blocked) {
          syncRollbackTicket(target, sessionId, check);
          render();
          throw new Error('请先处理当前会话的待审项或未完成的请求');
        }
        const result = unwrap(await api.agents.requestMilestoneRollback({
          sessionId, milestoneId, expectedRevision: revision, ...(part && { part })
        }));
        if (!sameSession() || tickets[id] !== pending || typeof result?.proposalId !== 'string' || !result.proposalId) {
          throw new Error('未能核对恢复申请，请重新打开版本页');
        }
        const verified = canSubmit() && result.status === 'awaiting_confirmation' && result.requiresConfirmation === true
          && result.revision === revision && result.milestoneId === milestoneId && result.part === part;
        const ticket = { sessionId, proposalId: result.proposalId, milestoneId, revision, part, label: mark.label, verified };
        tickets[id] = ticket;
        if (verified) verifiedRollbacks.add(ticket);
        if (samePage()) render();
        if (!verified) throw new Error('恢复申请与原选择不符，请取消后重新申请');
        return true;
      }

      if (!pending?.proposalId || pending.sessionId !== sessionId || data('ms-proposal') !== pending.proposalId) {
        throw new Error('恢复申请已变化，请核对当前待审项');
      }
      const { proposalId, milestoneId, revision, part } = pending;
      const input = { sessionId, proposalId };
      if (name === 'ws-ms-cancel-rollback') {
        if (pending.unknown) throw new Error('恢复结果未明，请先重新读取工作稿核对本次修改');
        const receipt = unwrap(await api.agents.reject(input));
        if (receipt?.rejected !== true) throw new Error('本地服务未确认取消回滚');
        if (tickets[id] !== pending) return true;
        tickets[id] = null;
        if (samePage()) {
          try {
            const check = await readRollbackQueue(sessionId);
            if (sameSession() && !tickets[id]) syncRollbackTicket(target, sessionId, check);
          } catch {
            if (samePage()) showToast('已取消这项恢复，读取其他待审项失败，请重新打开版本页');
          }
          if (samePage()) render();
        }
        return true;
      }

      const isCurrent = () => canSubmit() && verifiedRollbacks.has(pending) && !pending.unknown
        && pending.sessionId === sessionId && pending.proposalId === proposalId && pending.milestoneId === milestoneId
        && pending.part === part && pending.revision === revision && revision === list.revision
        && (!part || (isRegisteredStCard(target) && list.rollbackParts.includes(part)));
      if (!isCurrent()) throw new Error('无法核对原申请或当前草稿，请先检查版本和待审状态');
      const check = await readRollbackQueue(sessionId);
      const matches = check.proposals.filter(row => row?.proposalId === proposalId);
      const [row] = matches;
      if (!isCurrent() || check?.busy || check?.blocked || matches.length !== 1 || row.tool !== 'rollback_workshop_milestone'
        || row.highImpact !== true || row.revision !== revision || row.part !== part
        || (row.sessionId !== undefined && row.sessionId !== sessionId)
        || ((part || row.milestoneId !== undefined) && row.milestoneId !== milestoneId)) {
        throw new Error('原恢复申请与当前待审项不符，未提交批准');
      }
      let receipt;
      try {
        // 只提交原票。草稿另行读取，避免把落稿后的读取失败误判成批准失败。
        receipt = unwrap(await api.agents.approve({ ...input, includeDraft: false }, { isCurrent }));
      } catch (err) {
        if (!err?.unknown && !isUncertainReceiptError(err) && !isTransportDropError(err)) throw err;
      }
      verifiedRollbacks.delete(pending);
      const confirmed = receipt?.status === 'draft_applied' && receipt.rolledBack === true
        && receipt.milestone?.milestoneId === milestoneId && receipt.part === part && receipt.revision === revision + 1;
      // 失回执只查原会话一次。版本前进或内容相同都不能单独证明本票已落稿。
      let recovered;
      if (!confirmed) {
        pending.unknown = true;
        if (samePage()) render();
        recovered = unwrap(await api.agents.readEditState({ sessionId, proposalView: 'diff' }));
        if (!rollbackApplied(target, pending, recovered)) {
          throw new Error('恢复结果未明，未重新提交。请核对工作稿和最近一次修改');
        }
      }
      if (tickets[id] !== pending) return true;
      tickets[id] = null;
      if (!samePage()) return true;
      if (!currentDraft()) {
        render(); showToast('恢复已完成，草稿已变化，请重新打开版本页核对'); return true;
      }
      try {
        if (recovered) {
          agent.edit = recovered.edit;
          agent.lastUndo = recovered.lastUndo ?? null;
          projectWorkshop(target, { card: recovered.card, revision: recovered.revision, regexMirror: recovered.regexMirror });
        } else if (api.agents.readEditState && !target.projectId && !target.draftOnly) {
          await refreshAgentDraft(target);
        } else {
          await loadWorkshop(target);
        }
        if (samePage()) await milestones(target);
      } catch {
        if (samePage()) { render(); showToast('恢复已完成，读取新版失败，请重新打开版本页'); }
        return true;
      }
      if (samePage()) {
        render();
        showToast(part === 'greetings' ? '已恢复主开场和备选开场的正文及原标题'
          : part ? '已按所选模块恢复并保存' : '已回滚草稿至所选里程碑');
      }
      return true;
    } finally {
      rollbackBusy.delete(id);
    }
  }

  const editChatIntSeqByScope = new Map();
  async function syncWorkshopInteractions(card, sessionId, explicitSession = null) {
    if (!card || !api.agents?.listInteractions) return [];
    const sess = explicitSession || getActiveWsSession(card.id);
    const target = buildEditChatInteractionTarget({ card, session: sess, api });
    if (target.mode === 'empty' || target.mode === 'unsupported') {
      state.wsEditChatInteractionsByScope = state.wsEditChatInteractionsByScope || {};
      if (target.scopeKey) state.wsEditChatInteractionsByScope[target.scopeKey] = [];
      return [];
    }
    if (target.mode === 'editChat') {
      const seq = (editChatIntSeqByScope.get(target.scopeKey) || 0) + 1;
      editChatIntSeqByScope.set(target.scopeKey, seq);
      const receipt = unwrap(await api.agents.listInteractions({ editChat: target.editChat }));
      const liveTarget = buildEditChatInteractionTarget({ card: getCard(state.wsCardId), session: getActiveWsSession(state.wsCardId), api });
      const rec = reconcileEditChatInteractionsResponse({
        currentScopeKey: liveTarget.mode === 'editChat' ? liveTarget.scopeKey : '',
        responseScopeKey: target.scopeKey,
        currentSeq: editChatIntSeqByScope.get(target.scopeKey) || 0,
        responseSeq: seq,
        interactions: receipt?.interactions
      });
      if (!rec.applied) return [];
      const rows = rec.interactions.map(row => ({ ...row, editChatScopeKey: target.scopeKey }));
      state.wsEditChatInteractionsByScope = state.wsEditChatInteractionsByScope || {};
      state.wsEditChatInteractionsByScope[target.scopeKey] = rows;
      return rows;
    }
    if (!sessionId) return [];
    const receipt = unwrap(await api.agents.listInteractions({ sessionId }));
    const rows = (Array.isArray(receipt?.interactions) ? receipt.interactions : []).map(row => ({ ...row, sessionId: row.sessionId || sessionId }));
    state.wsInteractionsByCard[card.id] = rows;
    return rows;
  }

  function projectApplicationState(target, sessionId, current) {
    const scopeMismatch = Boolean(current?.scope?.workId && target?.projectId && current.scope.workId !== target.projectId);
    if (scopeMismatch || typeof current?.application !== 'string' || !current.application.trim() || !Number.isInteger(current?.revision)) {
      return null;
    }
    return {
      projectId: target?.projectId || '',
      sessionId,
      revision: current.revision,
      text: current.application.trim()
    };
  }

  function mapMobileProposalRow(raw, extra = {}) {
    if (!raw || typeof raw !== 'object') return null;
    const {
      proposalId, summary, blueprint, diff, revision, worldbookSelection, tool, highImpact,
      approveAfter, canApprove, blocked, status, worldbookReduction
    } = raw;
    return {
      proposalId, summary, blueprint, diff, revision, worldbookSelection, tool, highImpact,
      ...(typeof approveAfter === 'string' && approveAfter ? { approveAfter } : {}),
      ...(typeof canApprove === 'boolean' ? { canApprove } : {}),
      ...(typeof blocked === 'boolean' ? { blocked } : {}),
      ...(typeof status === 'string' && status ? { status } : {}),
      ...(worldbookReduction ? { worldbookReduction } : {}),
      ...extra
    };
  }

  async function refreshAgentDraft(target, replaceFailed) {
    const agent = host.agents[target?.id];
    if (!agent?.sessionId) return;
    const local = host.workshop[target.id];
    const originalRollback = state.wsPendingRollbackByCard[target.id];
    const sessionId = agent.sessionId;
    const expectedProjectId = target?.projectId || '';
    const seqMap = (host.appRefreshSeq ??= Object.create(null));
    const seq = (seqMap[target.id] || 0) + 1;
    seqMap[target.id] = seq;
    const wbSeqMap = (host.wbSelectSeq ??= Object.create(null));
    const wbSeqAtStart = wbSeqMap[target.id] || 0;
    const current = unwrap(await api.agents.readEditState({ sessionId, proposalView: 'diff' }));
    if (host.agents[target.id] !== agent
      || host.agents[target.id]?.sessionId !== sessionId
      || (target?.projectId || '') !== expectedProjectId
      || seqMap[target.id] !== seq
      || (wbSeqMap[target.id] || 0) !== wbSeqAtStart) {
      return;
    }
    if (!Array.isArray(current?.proposals)) {
      throw new Error('本地服务未返回有效的待审提案列表，请重新核对');
    }
    const prevByIdentity = new Map(
      (agent.proposals || [])
        .filter(item => item?.proposalId)
        .map(item => [`${item.proposalId}@${item.revision ?? ''}`, item])
    );
    const tickets = state.wsPendingRollbackByCard;
    if (!rollbackBusy.has(target.id) && tickets[target.id] === originalRollback
      && current.scope?.runtimeId === target.runtimeId && current.scope?.workId === target.workId) {
      syncRollbackTicket(target, sessionId, current);
    }
    const rollback = tickets[target.id]?.proposalId;
    const proposals = current.proposals
      .filter(item => item && !isVersionRollback(item, rollback) && (!item.sessionId || item.sessionId === sessionId))
      .map(item => {
        const prev = prevByIdentity.get(`${item.proposalId}@${item.revision ?? ''}`);
        const hasPrevSelection = prev && Array.isArray(prev.selectedWorldbookEntries);
        return mapMobileProposalRow(item, {
          checked: prev ? prev.checked !== false : true,
          ...(hasPrevSelection ? { selectedWorldbookEntries: [...prev.selectedWorldbookEntries] } : {})
        });
      });
    const applicationState = projectApplicationState(target, sessionId, current);
    wbSeqMap[target.id] = (wbSeqMap[target.id] || 0) + 1;
    Object.assign(agent, {
      proposals,
      permission: current.permission,
      edit: current.edit,
      lastUndo: current.lastUndo ?? null,
      applicationState,
      wbSelectPending: false,
      wbSelectUncertain: false
    });
    if (sessionId && current.permission) {
      (host.wsPermBySession ||= new Map()).set(sessionId, current.permission);
    }
    syncMobileEditChatPermMode(target);
    if (local !== host.workshop[target.id] || (local?.saveError && local !== replaceFailed)) return;
    if (target.projectId) await loadWorkshop(target, replaceFailed);
    else projectWorkshop(target, { card: current.card, revision: current.revision, sourceRevision: current.sourceRevision, sourceChanged: current.sourceChanged, regexMirror: current.regexMirror });
    const stPage = state.stWbPages?.[target.id];
    if (stPage && !stPage.loading && Number.isInteger(current.revision) && stPage.revision !== current.revision) {
      const hasLocalDrafts = Boolean(stPage.draftsByKey && Object.keys(stPage.draftsByKey).length > 0);
      if (!hasLocalDrafts) {
        stPage.revision = current.revision;
        if (isRegisteredStCard(target)) void loadStWorldbookPage(target, { offset: stPage.offset ?? 0, query: stPage.query || '' }).catch(() => {});
      }
    }
  }

  function wsRunKey(cardId, sessionId) {
    return `${cardId || '__ws__'}:${sessionId || 'default'}`;
  }
  function resolveWsRunKey(cardId, sessionId) {
    const canonicalKey = wsRunKey(cardId, sessionId);
    if (workshopRuns.get(canonicalKey)) return canonicalKey;
    const base = String(cardId || '');
    const sid = sessionId ? String(sessionId) : '';
    if (base && (!sid || sid === 'default')) {
      const legacy = workshopRuns.get(base);
      if (legacy && (legacy.busy === true || ['running', 'stopping', 'unknown'].includes(legacy.phase))) {
        return base;
      }
    }
    return canonicalKey;
  }

  async function reconcileMobileRunReceipt(runKey, target, uiSession, receipt, options) {
    const entry = workshopRuns.applyReceipt(runKey, receipt, options);
    if (!entry) return null;
    const isGa = runKey.startsWith('__ga__:');
    const draftKey = isGa ? runKey : wsRunKey(target?.id, uiSession?.id);
    if (entry.phase === 'completed') {
      if (uiSession && !uiSession.messages.some(m => m.role === 'assistant' && m.requestId === entry.requestId)) {
        uiSession.messages.push({
          id: requestId(),
          requestId: entry.requestId,
          role: 'assistant',
          text: (typeof entry.text === 'string' && entry.text.trim()) ? entry.text : '已取回本轮工坊回复。'
        });
      }
      if (target) {
        await refreshAgentDraft(target).catch(() => {});
        await refreshMobileWorkshopHarness(entry.sessionId, { showLoading: false });
        await syncWorkshopInteractions(target, entry.sessionId).catch(() => {});
      }
      const origInput = entry.originalInput || '';
      const clearIfMatch = (k) => {
        if (!k || !origInput.trim()) return;
        if ((loadWorkshopInputDraft(k) ?? '') === origInput) clearWorkshopInputDraft(k);
      };
      clearIfMatch(runKey);
      if (draftKey !== runKey) clearIfMatch(draftKey);
      if (!isGa && target?.id && (!uiSession?.id || uiSession.id === 'default')) {
        clearIfMatch(String(target.id));
      }
      if (!entry.busy) workshopRuns.completeRun(runKey, entry.requestId);
    } else if (!entry.busy && ['cancelled', 'failed', 'unavailable'].includes(entry.phase)) {
      if (entry.originalInput) {
        const boxId = isGa ? 'm-ga-input' : 'm-ws-ai-input';
        const curRoute = state.routeStack?.at(-1)?.name || '';
        const isSameComposer = isGa
          ? (curRoute === 'ga-agent' || curRoute === 'agent')
          : (state.wsCardId === target?.id && ((state.activeWsSessionByCard?.[target?.id] || 'default') === (uiSession?.id || 'default')));
        const box = isSameComposer ? document.getElementById(boxId) : null;
        const currentVal = box
          ? (box.value ?? '')
          : (loadWorkshopInputDraft(draftKey) ?? '');
        const restored = preserveInputOnFailure(currentVal, entry.originalInput);
        if (restored) {
          saveWorkshopInputDraft(draftKey, restored);
          if (box) box.value = restored;
        }
      }
      if (target) {
        await refreshAgentDraft(target).catch(() => {});
        await refreshMobileWorkshopHarness(entry.sessionId, { showLoading: false });
        await syncWorkshopInteractions(target, entry.sessionId).catch(() => {});
      }
    }
    render();
    return entry;
  }

  async function sendWorkshop(target, rawText, text) {
    await flushWorkshopInputs();
    if (host.workshop[target.id]?.saveError) throw new Error(host.workshop[target.id].saveError);
    const editScope = isEligibleEditChatCard(target);
    if (editScope.eligible) {
      let session = getActiveWsSession(target.id);
      if (!session) {
        session = createBlankEditChatSession({ chatId: 'default', title: '新工作区对话' });
        state.wsSessionsByCard[target.id] = [session];
        state.activeWsSessionByCard[target.id] = session.id;
      }
      const gate = canSendOnEditChat(session);
      if (!gate.allowed) {
        showToast(gate.reason || '当前对话尚不可发送，请先读取或核对。');
        return;
      }
      const permChatId = session.chatId || session.id || '';
      const permKey = `${editScope.workKey}::${permChatId}`;
      if ((host.wsPermPendingCountByChatKey?.get(permKey) || 0) > 0) {
        showToast('正在保存当前对话的改卡权限，请等待回执返回后再发送。');
        return;
      }
      const permErr = host.wsPermErrorByChatKey?.get(permKey);
      if (permErr) {
        showToast(`当前对话改卡权限设置未确认（${permErr}），请重新选择权限后再发送。`);
        return;
      }
      const agent = host.agents[target.id] ||= {};
      const runKey = wsRunKey(target.id, session.id);
      const existingRunKey = resolveWsRunKey(target.id, session.id);
      if (existingRunKey !== runKey) {
        const legacyBlocked = workshopRuns.isSendBlocked(existingRunKey);
        if (legacyBlocked.blocked) {
          showToast(legacyBlocked.reason);
          return;
        }
      }
      const blocked = workshopRuns.isSendBlocked(runKey);
      if (agent.busy || blocked.blocked || !workshopRuns.acquireSendLock(runKey)) {
        if (blocked.reason) showToast(blocked.reason);
        return;
      }
      const sub = state.routeStack.findLast(route => route.name === 'workshop-sub')?.params.sub;
      const section = { basic: 'basic', greetings: 'opening', worldbook: 'worldbook', regex: 'regex', scripts: 'ui', vars: 'variable' }[sub];
      const guided = !workshopCanEdit(target, host.workshop[target.id]);
      const targetScope = !guided && state.wsTargetCurrent && section ? { mode: 'section', section } : { mode: 'full' };
      const runReqId = requestId();
      const sentEditGen = getWsDraftEditGen(runKey);
      const verbatimDraft = typeof rawText === 'string' ? rawText : text;
      const modelSelection = selection(state.wsModelKey);
      agent.busy = true;
      state.wsDraftPrefill = null;
      if (state.routeStack.at(-1)?.name !== 'workshop-agent') await pushRoute('workshop-agent');
      else render();
      try {
        const result = await editChatCtrl.sendTurn({
          scope: editScope,
          session,
          input: text,
          requestId: runReqId,
          onPendingSession: (pendingSess) => {
            session = { ...pendingSess, messages: [...(pendingSess.messages || []), { id: requestId(), role: 'user', text }] };
            replaceMobileEditChatSession(target.id, session, { setActive: true });
          },
          onRunStarting: ({ sessionId }) => {
            agent.sessionId = sessionId;
            workshopRuns.startRun(runKey, { sessionId, requestId: runReqId, originalInput: verbatimDraft, guided: false });
            render();
          },
          buildRunParams: () => ({
            targetScope,
            ...(modelSelection ? { modelSelection } : {})
          })
        });
        if (result.sessionId) agent.sessionId = result.sessionId;
        if (result.ok) {
          const runRes = result.runResult || {};
          const nextSess = { ...result.session, messages: [...(result.session?.messages || [])] };
          const aIdx = nextSess.messages.findLastIndex((m) => m.role === 'assistant' && m.requestId === runReqId);
          if (aIdx >= 0) {
            nextSess.messages[aIdx] = {
              ...nextSess.messages[aIdx],
              ...(Array.isArray(runRes?.searches) && runRes.searches.length ? { searches: runRes.searches } : {}),
              ...(Array.isArray(runRes?.scopeRejections) && runRes.scopeRejections.length ? { scopeRejections: runRes.scopeRejections } : {})
            };
          }
          replaceMobileEditChatSession(target.id, nextSess);
          const persistedDraft = loadWorkshopInputDraft(runKey) ?? '';
          const liveBoxVal = document.getElementById('m-ws-ai-input')?.value ?? persistedDraft;
          const actualRequestId = nextSess.last?.requestId || '';
          const confirmedInput = typeof nextSess.last?.input === 'string' ? nextSess.last.input : '';
          const expectedChatId = session?.chatId || session?.id || '';
          const sameChatId = Boolean(expectedChatId && (nextSess.chatId || nextSess.id) === expectedChatId);
          const canClear = sameChatId && nextSess.last?.phase === 'completed' && canClearWorkshopDraftAfterConfirm({
            expectedScopeKey: runKey,
            actualScopeKey: wsRunKey(target.id, nextSess.id),
            expectedRequestId: runReqId,
            actualRequestId,
            expectedEditGen: sentEditGen,
            actualEditGen: getWsDraftEditGen(runKey),
            currentDraftText: liveBoxVal !== '' ? liveBoxVal : persistedDraft,
            sentInputText: confirmedInput
          });
          if (canClear) {
            clearWorkshopInputDraft(runKey);
            if (!nextSess.id || nextSess.id === 'default') clearWorkshopInputDraft(String(target.id));
          }
          workshopRuns.completeRun(runKey, runReqId);
          await refreshAgentDraft(target).catch(() => {});
          if (result.sessionId) {
            await refreshMobileWorkshopHarness(result.sessionId, { showLoading: false });
          }
          if (result.sessionId) await syncWorkshopInteractions(target, result.sessionId).catch(() => {});
          return;
        }
        if (result.session) replaceMobileEditChatSession(target.id, result.session);
        const errObj = result.rawError || Object.assign(new Error(result.error?.message || '改卡对话未完成'), result.error || {});
        const fallbackDraft = result.preserveDraftText || verbatimDraft;
        if (result.sessionId) {
          workshopRuns.applyRunError(runKey, runReqId, errObj);
          const checkedPhase = result.session?.last?.phase;
          if (!result.unknown && (checkedPhase === 'failed' || checkedPhase === 'cancelled')) {
            workshopRuns.applyReceipt(runKey, {
              sessionId: result.sessionId,
              requestId: runReqId,
              phase: checkedPhase,
              busy: false,
              canStop: false,
              pendingCount: 0,
              code: errObj?.code || (checkedPhase === 'cancelled' ? 'AGENT_RUN_CANCELLED' : 'AGENT_TOOL_BLOCKED')
            });
          } else if (!result.unknown && (result.session || session)?.last?.phase !== 'unknown' && supportsWorkshopRunRecovery(api)) {
            try {
              const runStatus = unwrap(await api.agents.readRun({ sessionId: result.sessionId, requestId: runReqId }));
              if (runStatus) {
                await reconcileMobileRunReceipt(runKey, target, result.session || session, runStatus);
              }
            } catch { /* keep error/unknown state for manual check */ }
          }
        }
        const boxVal = document.getElementById('m-ws-ai-input')?.value ?? '';
        const restored = preserveInputOnFailure(boxVal, fallbackDraft);
        if (restored) {
          state.wsDraftPrefill = { cardId: target.id, sessionId: result.session?.id || session.id || 'default', text: restored };
          saveWorkshopInputDraft(runKey, restored);
        }
        try { await refreshAgentDraft(target); } catch (readError) { report(readError); }
        if (errObj?.code === 'AGENT_RUN_CANCELLED') {
          showToast('本轮手动执行已停止，输入与合法成果已保留');
          return;
        }
        if (errObj?.code === 'AGENT_TOOL_BLOCKED') {
          const msg = formatAgentToolBlockedError(errObj);
          showToast(msg);
          throw Object.assign(new Error(msg), { ...errObj, message: msg });
        }
        throw errObj;
      } finally {
        workshopRuns.releaseSendLock(runKey);
        agent.busy = false;
        render();
        if (state.wsCardId === target.id && state.routeStack.at(-1)?.name === 'workshop-agent') {
          const scroll = document.querySelector('#m-screen .m-scroll');
          if (scroll) scroll.scrollTop = scroll.scrollHeight;
        }
      }
    }
    const sessionId = await agentSession(target);
    const agent = host.agents[target.id], session = getActiveWsSession(target.id);
    const runKey = wsRunKey(target.id, session.id);
    const existingRunKey = resolveWsRunKey(target.id, session.id);
    if (existingRunKey !== runKey) {
      const legacyBlocked = workshopRuns.isSendBlocked(existingRunKey);
      if (legacyBlocked.blocked) {
        showToast(legacyBlocked.reason);
        return;
      }
    }
    const blocked = workshopRuns.isSendBlocked(runKey);
    if (agent.busy || blocked.blocked || !workshopRuns.acquireSendLock(runKey)) {
      if (blocked.reason) showToast(blocked.reason);
      return;
    }
    const guided = !workshopCanEdit(target, host.workshop[target.id]);
    if (target.projectId && agent.proposals?.length) {
      workshopRuns.releaseSendLock(runKey);
      throw new Error('请先确认或退回当前提案');
    }
    const userMsg = { id: requestId(), role: 'user', text };
    const sub = state.routeStack.findLast(route => route.name === 'workshop-sub')?.params.sub;
    const section = { basic: 'basic', greetings: 'opening', worldbook: 'worldbook', regex: 'regex', scripts: 'ui', vars: 'variable' }[sub];
    const targetScope = !guided && state.wsTargetCurrent && section ? { mode: 'section', section } : { mode: 'full' };
    const runReqId = requestId();
    agent.busy = true;
    state.wsDraftPrefill = null;
    clearWorkshopInputDraft(runKey);
    session.messages.push(userMsg);
    workshopRuns.startRun(runKey, { sessionId, requestId: runReqId, originalInput: rawText, guided: Boolean(target.projectId) });
    if (state.routeStack.at(-1)?.name !== 'workshop-agent') await pushRoute('workshop-agent');
    else render();
    const messages = session.messages.map(({ role, text }) => ({ role, text }));
    const modelSelection = selection(state.wsModelKey);
    try {
      const result = unwrap(await api.agents.run({ sessionId, requestId: runReqId, messages, targetScope,
        ...(modelSelection ? { modelSelection } : {}) }));
      if (!session.messages.some(m => m.role === 'assistant' && m.requestId === runReqId)) {
        session.messages.push({
          id: requestId(),
          requestId: runReqId,
          role: 'assistant',
          text: result.text,
          ...(Array.isArray(result.searches) && result.searches.length ? { searches: result.searches } : {}),
          ...(Array.isArray(result.scopeRejections) && result.scopeRejections.length ? { scopeRejections: result.scopeRejections } : {})
        });
      }
      workshopRuns.completeRun(runKey, runReqId);
      await refreshAgentDraft(target);
      await refreshMobileWorkshopHarness(sessionId, { showLoading: false });
      await syncWorkshopInteractions(target, sessionId);
    } catch (error) {
      workshopRuns.applyRunError(runKey, runReqId, error);
      const boxVal = document.getElementById('m-ws-ai-input')?.value ?? '';
      const restored = preserveInputOnFailure(boxVal, rawText);
      if (restored) {
        state.wsDraftPrefill = { cardId: target.id, sessionId: session?.id || 'default', text: restored };
        saveWorkshopInputDraft(runKey, restored);
      }
      let recovered = false;
      if (supportsWorkshopRunRecovery(api)) {
        try {
          const statusRes = unwrap(await api.agents.readRun({ sessionId, requestId: runReqId }));
          if (statusRes) {
            const updated = await reconcileMobileRunReceipt(runKey, target, session, statusRes);
            if (statusRes.phase === 'completed' || !updated) recovered = true;
          }
        } catch { /* keep error state for manual check */ }
      }
      if (!recovered) {
        if (session.messages.at(-1) === userMsg) {
          session.messages.pop();
          // 模型可能在失败前已经写过草稿或提交提案，不重发这一轮。
          try { await refreshAgentDraft(target); } catch (readError) { report(readError); }
        }
        if (error?.code === 'AGENT_RUN_CANCELLED') {
          showToast('本轮手动执行已停止，输入与合法成果已保留');
          return;
        }
        if (error?.code === 'AGENT_TOOL_BLOCKED') {
          const msg = formatAgentToolBlockedError(error);
          showToast(msg);
          throw Object.assign(new Error(msg), { ...error, message: msg });
        }
        throw error;
      }
    } finally {
      workshopRuns.releaseSendLock(runKey);
      agent.busy = false;
      render();
      if (state.wsCardId === target.id && state.routeStack.at(-1)?.name === 'workshop-agent') {
        const scroll = document.querySelector('#m-screen .m-scroll');
        if (scroll) scroll.scrollTop = scroll.scrollHeight;
      }
    }
  }

  async function decideProposals(target, name, meta = {}) {
    const agent = host.agents[target?.id];
    if (!agent) return;
    const approve = name === 'ws-apply-diff';
    if (approve && (agent.busy || agent.wbSelectPending || agent.wbSelectUncertain)) {
      const reason = agent.wbSelectPending
        ? '世界书条目筛选正在处理中，暂不可批准或绕过提交。'
        : agent.wbSelectUncertain
          ? '世界书筛选回执未明，请先重新读取核对或退回修改，暂不可批准。'
          : '正在处理草稿，请稍候。';
      throw new Error(reason);
    }
    if (!approve && agent.busy) return;
    const checkedRows = (agent.proposals || []).filter(row => row.checked !== false);
    if (checkedRows.some(row => isVersionRollback(row, state.wsPendingRollbackByCard[target.id]?.proposalId))) {
      throw new Error('请在版本页核对并处理这项恢复请求');
    }
    const selected = checkedRows.map(row => row.proposalId);
    if (approve) {
      const batchDecision = evaluateProposalBatchApproval(checkedRows, {
        wbSelectPending: Boolean(agent.wbSelectPending),
        wbSelectUncertain: Boolean(agent.wbSelectUncertain)
      });
      if (!batchDecision.canApprove) {
        throw new Error(batchDecision.reason || '当前勾选项不可直接批准，请先按提示处理。');
      }
      if (meta.proposalRevs !== undefined && meta.proposalRevs !== null && meta.proposalRevs !== '') {
        const liveSig = buildProposalIdentitySignature(checkedRows);
        if (meta.proposalRevs !== liveSig) {
          throw new Error('提案列表或修订号已变化，旧按钮已失效，请重新核对后再批准。');
        }
      }
      if (meta.proposalId) {
        const matched = checkedRows.find(row => row.proposalId === meta.proposalId);
        if (!matched) throw new Error('提案已变化，旧按钮已失效，请重新核对后再批准。');
        if (meta.expectedRevision !== undefined && meta.expectedRevision !== null && meta.expectedRevision !== '') {
          const liveRev = Number.isInteger(matched.revision) ? String(matched.revision) : '';
          if (String(meta.expectedRevision) !== liveRev) {
            throw new Error('提案修订号已变化，旧按钮已失效，请重新核对后再批准。');
          }
        }
      }
    } else if (!selected.length) {
      throw new Error('请先选择要处理的提案');
    }
    if (!selected.length) throw new Error('请先选择要处理的提案');
    const validReduction = row => {
      const r = row?.worldbookReduction;
      return r && typeof r === 'object' && Number.isSafeInteger(r.beforeCount) && Number.isSafeInteger(r.afterCount) && r.afterCount >= 0 && r.beforeCount > r.afterCount
        ? { beforeCount: r.beforeCount, afterCount: r.afterCount }
        : null;
    };
    const confirmMobileWbReduction = red => new Promise(resolve => {
      document.getElementById('rph-wb-reduction-confirm-modal')?.remove();
      const overlay = document.createElement('div');
      overlay.id = 'rph-wb-reduction-confirm-modal';
      overlay.dataset.wsWbReductionConfirm = '1';
      overlay.style.cssText = 'position:fixed;inset:0;z-index:1400;background:rgba(15,23,42,.56);display:flex;align-items:center;justify-content:center;padding:14px;';
      const box = document.createElement('div');
      box.setAttribute('role', 'dialog');
      box.setAttribute('aria-modal', 'true');
      box.style.cssText = 'width:min(400px,100%);background:var(--bg-elevated,#fff);color:var(--text-primary,#111);border:1px solid var(--border-subtle);border-radius:14px;padding:16px;display:flex;flex-direction:column;gap:12px;';
      const title = document.createElement('strong');
      title.textContent = '确认批准世界书条数缩减？';
      const body = document.createElement('div');
      body.style.cssText = 'font-size:13px;line-height:1.55;color:var(--text-secondary);';
      body.textContent = `世界书条目将从 ${red.beforeCount} 条缩减为 ${red.afterCount} 条（减少 ${red.beforeCount - red.afterCount} 条）。请确认你已核对上方差异，确认后才会写入草稿。`;
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;justify-content:flex-end;gap:8px;';
      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'm-btn-secondary';
      cancelBtn.dataset.action = 'wb-reduce-cancel';
      cancelBtn.textContent = '取消';
      const okBtn = document.createElement('button');
      okBtn.type = 'button';
      okBtn.className = 'm-btn-primary';
      okBtn.dataset.action = 'wb-reduce-confirm';
      okBtn.textContent = '确认缩减并批准';
      let settled = false;
      const onKey = ev => { if (ev.key === 'Escape') done(false); };
      const done = val => {
        if (settled) return;
        settled = true;
        document.removeEventListener('keydown', onKey);
        overlay.remove();
        resolve(val);
      };
      overlay.addEventListener('click', ev => { if (ev.target === overlay) done(false); });
      cancelBtn.addEventListener('click', () => done(false));
      okBtn.addEventListener('click', () => done(true));
      document.addEventListener('keydown', onKey);
      row.append(cancelBtn, okBtn);
      box.append(title, body, row);
      overlay.append(box);
      document.body.appendChild(overlay);
      cancelBtn.focus();
    });
    if (approve && checkedRows.length > 1 && checkedRows.some(row => Boolean(validReduction(row)))) {
      throw new Error('包含世界书条数缩减的提案禁止批量代批，请仅勾选该条并核对差异后单独确认。');
    }
    let confirmedReduction = null;
    if (approve && checkedRows.length === 1) {
      const red = validReduction(checkedRows[0]);
      if (red) {
        const ok = await confirmMobileWbReduction(red);
        if (!ok) return;
        confirmedReduction = red;
      }
    }
    const feedback = field('m-ws-feedback').trim();
    const wbSeqMap = (host.wbSelectSeq ??= Object.create(null));
    wbSeqMap[target.id] = (wbSeqMap[target.id] || 0) + 1;
    agent.busy = true;
    let failure;
    try {
      const executionIds = approve
        ? orderProposalsForBatchApproval(selected, agent.proposals)
        : selected;
      for (const proposalId of executionIds) {
        const input = {
          sessionId: agent.sessionId,
          proposalId,
          ...(approve && confirmedReduction ? { worldbookReduction: confirmedReduction } : {})
        };
        const result = unwrap(await (approve ? api.agents.approve(input) : api.agents.reject({ ...input, feedback })));
        if (approve ? !['draft_applied', 'blueprint_approved'].includes(result.status) : !result.rejected)
          throw new Error('本地服务未确认提案处理结果，请重新核对');
        agent.proposals = agent.proposals.filter(item => item.proposalId !== proposalId);
      }
      if (!approve) {
        agent.wbSelectPending = false;
        agent.wbSelectUncertain = false;
      }
    } catch (error) { failure = error; }
    // 同一轮可逐项批准；后续项失败也要显示前面已经落盘的修改。
    try {
      await refreshAgentDraft(target);
      if (api.agents?.readReviewCopy && agent.sessionId) {
        try {
          const activeSess = getActiveWsSession(target.id);
          const rk = resolveWsRunKey(target.id, activeSess?.id || 'default');
          const copyRes = unwrap(await api.agents.readReviewCopy({ sessionId: agent.sessionId })).copy || null;
          if (host.agents[target.id] === agent && agent.sessionId) {
            workshopRuns.setReviewCopy(rk, copyRes, { sessionId: agent.sessionId });
          }
        } catch { /* non-fatal */ }
      }
      if (agent.sessionId) {
        await refreshMobileWorkshopHarness(agent.sessionId, { showLoading: false });
      }
    }
    catch (error) { if (failure) report(error); else throw error; }
    finally { agent.busy = false; render(); }
    if (failure) throw failure;
    if (name === 'ws-diff-revise') {
      const text = `打回重改：${feedback || '请按当前要求重新调整提案'}`;
      await sendWorkshop(target, text, text);
    }
  }

  async function selectWorldbookProposal(target, proposalId, expectedRevisionAttr = '') {
    if (!target) return;
    const agent = host.agents[target.id];
    if (!agent || agent.busy || agent.wbSelectPending || agent.wbSelectUncertain) return;
    const activeCard = getCard(state.wsCardId);
    const expectedProjectId = target.projectId || '';
    const sessionId = agent.sessionId || '';
    if (state.wsCardId !== target.id || (activeCard?.projectId || '') !== expectedProjectId || !sessionId) return;
    const proposal = (agent.proposals || []).find(row => row.proposalId === proposalId);
    if (!proposal) return;
    const info = inspectWorldbookSelection(proposal);
    if (!info.eligible) {
      proposal.wbSelectError = info.reason || '当前提案不支持分条筛选。';
      render();
      return;
    }
    const decision = evaluateWorldbookProposalDecision(proposal, {
      wbSelectPending: Boolean(agent.wbSelectPending),
      wbSelectUncertain: Boolean(agent.wbSelectUncertain)
    });
    if (decision.mode === 'none') {
      proposal.wbSelectError = '请至少保留 1 条，或改用「拒绝所选 / 打回重改」。';
      render();
      return;
    }
    if (decision.mode === 'all') {
      proposal.wbSelectError = '当前为全选，请直接使用「批准所选」保存整份提案。';
      render();
      return;
    }
    const keepEntryNumbers = decision.keepEntryNumbers;
    const expectedRevision = Number.isInteger(proposal.revision)
      ? proposal.revision
      : (Number.isInteger(host.workshop[target.id]?.revision) ? host.workshop[target.id].revision : null);
    if (!Number.isInteger(expectedRevision)) {
      proposal.wbSelectError = '缺少当前待审修订号，请重新读取后再试。';
      render();
      return;
    }
    if (expectedRevisionAttr !== '' && expectedRevisionAttr !== null && expectedRevisionAttr !== undefined
        && Number(expectedRevisionAttr) !== expectedRevision) {
      proposal.wbSelectError = '提案版本已变化，请重新核对后再操作。';
      render();
      return;
    }
    if (typeof api?.agents?.selectWorldbookEntries !== 'function') {
      proposal.wbSelectError = '当前客户端桥尚未接入分条筛选接口，请暂用整批批准或退回修改。';
      render();
      return;
    }
    const seqMap = (host.wbSelectSeq ??= Object.create(null));
    const seq = (seqMap[target.id] || 0) + 1;
    seqMap[target.id] = seq;
    const isSameScope = () => {
      const liveCard = getCard(target.id);
      return seqMap[target.id] === seq
        && state.wsCardId === target.id
        && (liveCard?.projectId || '') === expectedProjectId
        && host.agents[target.id] === agent
        && host.agents[target.id]?.sessionId === sessionId;
    };
    const isSameProposal = () => isSameScope()
      && (agent.proposals || []).some(item => item.proposalId === proposalId && item.revision === expectedRevision);

    agent.wbSelectPending = true;
    agent.wbSelectUncertain = false;
    proposal.wbSelectError = '';
    proposal.wbSelectNotice = '';
    render();
    let failure;
    let reconciledNotice = '';
    try {
      const res = unwrap(await api.agents.selectWorldbookEntries({
        sessionId,
        proposalId,
        expectedRevision,
        keepEntryNumbers
      }));
      if (!isSameProposal()) return;
      if (!Array.isArray(res?.proposals)) {
        throw Object.assign(new Error('本地服务未返回筛选后的待审提案，请重新核对。'), { unknown: true });
      }
      const rollback = state.wsPendingRollbackByCard[target.id]?.proposalId;
      agent.proposals = res.proposals
        .filter(item => !isVersionRollback(item, rollback))
        .map(item => mapMobileProposalRow(item, {
          checked: true,
          wbSelectNotice: '已按所选条目重算为新提案，请重看差异后再点击批准。'
        }));
      agent.wbSelectUncertain = false;
      if (res.permission) agent.permission = res.permission;
      if (api.agents?.readEditState) {
        try {
          const current = unwrap(await api.agents.readEditState({ sessionId, proposalView: 'diff' }));
          if (isSameScope()) {
            agent.edit = current.edit;
            agent.lastUndo = current.lastUndo ?? null;
            agent.applicationState = projectApplicationState(target, sessionId, current);
          }
        } catch {}
      }
    } catch (error) {
      if (!isSameScope()) return;
      const uncertain = Boolean(error?.unknown === true || isUncertainReceiptError(error) || isTransportDropError(error));
      if (uncertain) {
        const notices = ['筛选回执不明，已停止重投并重新核对当前待审与草稿状态。'];
        let pendingRes = null;
        let editRes = null;
        if (typeof api.agents?.pendingProposals === 'function') {
          try {
            pendingRes = unwrap(await api.agents.pendingProposals({ sessionId, proposalView: 'diff' }));
          } catch (readErr) {
            notices.push(`重读待审列表失败：${readErr?.message || '请稍后再试'}`);
          }
        }
        if (typeof api.agents?.readEditState === 'function') {
          try {
            editRes = unwrap(await api.agents.readEditState({ sessionId, proposalView: 'diff' }));
          } catch (readErr) {
            notices.push(`重读草稿状态失败：${readErr?.message || '请稍后再试'}`);
          }
        }
        if (!isSameScope()) return;
        const rollback = state.wsPendingRollbackByCard[target.id]?.proposalId;
        const sourceProposals = Array.isArray(pendingRes?.proposals)
          ? pendingRes.proposals
          : (Array.isArray(editRes?.proposals) ? editRes.proposals : null);
        if (sourceProposals) {
          agent.proposals = sourceProposals
            .filter(item => item && !isVersionRollback(item, rollback) && (!item.sessionId || item.sessionId === sessionId))
            .map(item => mapMobileProposalRow(item, {
              checked: true,
              ...(item.proposalId === proposalId && item.revision === expectedRevision && Array.isArray(proposal.selectedWorldbookEntries)
                ? { selectedWorldbookEntries: [...proposal.selectedWorldbookEntries] }
                : {})
            }));
          agent.wbSelectUncertain = false;
        } else {
          agent.wbSelectUncertain = true;
        }
        if (pendingRes?.permission || editRes?.permission) agent.permission = pendingRes?.permission || editRes?.permission;
        if (editRes) {
          agent.edit = editRes.edit;
          agent.lastUndo = editRes.lastUndo ?? null;
          agent.applicationState = projectApplicationState(target, sessionId, editRes);
        }
        reconciledNotice = notices.join(' ');
        const firstProposal = agent.proposals?.[0];
        if (firstProposal) firstProposal.wbSelectError = reconciledNotice;
        failure = new Error(reconciledNotice);
      } else {
        agent.wbSelectUncertain = false;
        proposal.wbSelectError = error?.message || '筛选失败，已保留原待审提案与勾选状态。';
        failure = error;
      }
    } finally {
      if (seqMap[target.id] === seq) agent.wbSelectPending = false;
      if (isSameScope()) render();
    }
    if (failure) throw failure;
  }

  // Opening a registered ST page only loads its index. Read the full draft on
  // the first action that needs it, without replacing an intervening edit.
  async function ensureRegisteredDraft(target, route) {
    if (!isRegisteredStCard(target) || host.workshop[target.id]) return true;
    const sheet = state.sheet;
    const current = () => !disposed && state.wsCardId === target.id && state.routeStack.at(-1) === route && state.sheet === sheet;
    await saveTask;
    if (!current()) return false;
    if (host.workshop[target.id]) return true;
    const receipt = await readWorkshopCard(scope(target));
    if (!current()) return false;
    if (!host.workshop[target.id]) {
      projectWorkshop(target, receipt);
      render();
    }
    return true;
  }

  async function reviewedDraft(target) {
    let queued;
    do {
      queued = saveTask;
      await queued;
    } while (queued !== saveTask);
    const draft = host.workshop[target.id];
    if (!draft || draft.saveError) throw new Error(draft?.saveError || '请先读取草稿');
    const agent = host.agents[target.id];
    if (agent?.busy || agent?.proposals?.length || state.wsPendingRollbackByCard[target.id]) throw new Error('请先处理完当前工坊提案');
    return draft;
  }

  function showAdoption(cardId, receipt) {
    const origin = state.wsPlayOrigin?.cardId === cardId ? state.wsPlayOrigin.scope : null;
    const canSyncOrigin = Boolean(origin && canSyncRuntime(origin.runtimeId) && origin.runtimeId === receipt?.runtimeId);
    state.sheet = { type: 'ws-adopted', title: '采纳结果', payload: { cardId, receipt, origin, canSyncOrigin } };
    render();
  }

  function adoptionView(card, draft) {
    return {
      projectAdoptions: adoptionHistory.rows(card),
      adoptionError: adoptionHistory.error(card),
      updatePending: adoptionHistory.updatePending(card),
      allowAnother: adoptionHistory.allowed(card, draft.revision)
    };
  }

  async function verifyReviewVersion(review, current) {
    const { card, draft, canUpdateSt, effectiveRevision } = review;
    if (!canUpdateOriginalWork(card)) return;
    if (!canUpdateSt && card.runtimeId !== 'agent-tavern') return;
    await adoptionHistory.verifyUpdate(card, draft, { current, review,
      expectedRevision: canUpdateSt ? effectiveRevision : draft.revision });
  }

  async function adoptDraft(target, input, headers, metaOptions) {
    const receipt = input.mode === 'create' ? await adoptionHistory.create(target, input, headers, metaOptions)
      : await adoptionHistory.update(target, input, headers);
    const normalized = { ...receipt, title: receipt.title || target.title };
    host.adoptions[target.id] = normalized;
    return normalized;
  }

  async function reviewAtRules() {
    const route = state.routeStack.at(-1), selected = getCard(state.wsCardId);
    if (!host.atRulesEnabled || route?.name !== 'workshop-card' || selected?.runtimeId !== 'sillytavern' || selected.projectId) return;
    const source = { kind: 'working-copy', ...scope(selected) };
    if (!await ensureRegisteredDraft(selected, route)) return;
    const draft = await reviewedDraft(selected);
    // The first read projects a distinct working view. Bind the dialog to that
    // exact view, never to the shelf object we clicked before the read.
    const target = draft.view;
    if (atRuleReview?.open || !draft.card || draft.generation || target?.id !== selected.id ||
        target.runtimeId !== source.runtimeId || target.projectId) return;
    const { revision: expectedRevision, sourceRevision, card } = draft;
    const current = () => !disposed && host.atRulesEnabled && state.routeStack.at(-1) === route &&
      state.wsCardId === target.id && getCard(target.id) === target && target.workId === source.workId &&
      host.workshop[target.id] === draft && draft.revision === expectedRevision && draft.sourceRevision === sourceRevision &&
      draft.card === card && !draft.saveError && !host.openingTrial && !host.trial && !state.sheet &&
      !host.agents[target.id]?.busy && !host.agents[target.id]?.proposals?.length && !state.wsPendingRollbackByCard[target.id];
    if (!current()) return;
    const finishRecovered = async (receipt) => {
      const normalized = { ...receipt, runtimeId: receipt.targetRuntimeId || receipt.runtimeId, title: receipt.title || target.title };
      host.adoptions[target.id] = normalized;
      try { await refreshLibrary(); }
      catch (error) { showToast(`已另建《${normalized.title}》，书架未刷新：${error.message}`); }
      if (current()) showAdoption(target.id, normalized);
      else render();
    };
    atRuleReview = openAtRuleReview({ api, esc: escapeHtml, title: target.title, source, expectedRevision, current,
      onClose: () => { if (!atRuleReview?.open) atRuleReview = null; },
      check: (input) => adoptionHistory.check(target, input.operationId),
      onRecovered: finishRecovered,
      async adopt(input, headers, opts) {
        try {
          const receipt = await adoptDraft(target, input, headers, opts);
          try { await refreshLibrary(); }
          catch (error) { showToast(`已另建《${receipt.title}》，书架未刷新：${error.message}`); }
          if (current()) showAdoption(target.id, receipt);
          return receipt;
        } catch (error) {
          if (error?.adoptionId) {
            let checked = null;
            try { checked = await adoptionHistory.check(target, error.adoptionId); } catch { checked = null; }
            if (checked?.state === 'completed') {
              await finishRecovered(checked);
              showToast('已核实本次另建，可选择已有存档继续。');
              return checked;
            }
            if (checked?.state === 'failed' && checked.operationId === error.adoptionId) {
              render();
              throw Object.assign(new Error(adoptionStatus(checked.state, checked.mode)), {
                code: 'WORKSHOP_ADOPTION_FAILED', unknown: false, adoptionId: error.adoptionId,
              });
            }
            render();
            showToast('另建结果未确认，请先核对另建状态。');
          }
          throw error;
        }
      } });
  }

  function sameSave(left, right) {
    return ['workspaceId', 'runtimeId', 'workId', 'sessionId', 'branchId'].every(key => left?.[key] && left[key] === right?.[key]);
  }

  function currentSave(cardId, origin) {
    const target = state.cards.find(row => row.id === cardId);
    const memoryScope = host.snapshots[cardId]?.memoryScope;
    if (!target || target.id !== state.activeCardId || !canSyncRuntime(memoryScope?.runtimeId) ||
        target.workId !== memoryScope.workId || !memoryScope.sessionId || target.sessionId !== memoryScope.sessionId ||
        target.branchId !== memoryScope.branchId || (origin && !sameSave(memoryScope, origin)))
      throw new Error('存档或分支已变化，请回到原存档重新核对');
    return { target, memoryScope };
  }

  async function readSaveSync(sheet) {
    const { cardId, origin } = sheet.payload;
    const head = unwrap(await api.workshop('saveCardSyncRead', { scope: origin }));
    if (state.sheet !== sheet) return;
    currentSave(cardId, origin);
    if (!sameSave(origin, head.scope)) throw new Error('同步记录不属于当前存档，请重新核对');
    return head;
  }

  async function restoreSaveSync(sheet) {
    const { cardId } = sheet.payload;
    const targetCard = state.cards.find(row => row.id === cardId) || activeCard();
    if (host.trial || !canSyncRuntime(targetCard?.runtimeId)) return;
    try {
      sheet.payload.origin = { ...currentSave(cardId).memoryScope };
      const head = await readSaveSync(sheet);
      if (state.sheet !== sheet || !head.activeSync?.syncId) return;
      sheet.payload.syncId = head.activeSync.syncId;
      renderSheet();
    } catch (error) {
      if (state.sheet === sheet) showToast(`未能读取本档同步状态：${error.message}`);
    }
  }

  function clearTrialDisplay(trial) {
    trial.permission = null;
    delete host.snapshots[trial.card.id];
    delete state.playVisibleFloorLimitByCard[trial.card.id];
    atDisplay.clear();
  }
  async function closeTrial() {
    const trial = host.trial;
    if (!trial || trial.closing) return;
    if (state.isStreaming) throw new Error('请先停止当前试玩回合');
    trial.closing = true;
    try {
      const receipt = unwrap(await api.workshopTrial.close(playInput(trial.card)));
      if (!receipt.closed) throw new Error('本地服务未确认关闭试玩');
      if (disposed) return;
      clearTrialDisplay(trial);
      state.sandboxTrialCardId = null;
      state.activeCardId = trial.previousCardId;
      state.playAttachments = [...trial.previousAttachments];
      host.trial = null;
      const previous = host.snapshots[trial.previousCardId];
      if (previous?.stShellState) api.stShell?.accept(previous);
      state.routeStack.pop();
      state.sheet = null;
      render();
    } finally {
      trial.closing = false;
      if (!disposed && host.trial === trial && trial.permission) render();
    }
  }

  function hydrateWritingLibrary(library) {
    host.engine.writingPresets = library;
    state.stGlobal.writingPresets = library.entries;
    state.stGlobal.writingPresetDefault = library.playerPresetId || '';
  }
  function hasLegacyUserPersonaObject(value) {
    return Boolean(
      value && typeof value === 'object' && !Array.isArray(value)
      && typeof value.name === 'string' && value.name.trim().length > 0
    );
  }
  function reconcilePersonaDraftsAfterReload(nextPersonas) {
    const drafts = state.personaEditDraftsById;
    if (!drafts || typeof drafts !== 'object') return;
    const validIds = new Set((Array.isArray(nextPersonas) ? nextPersonas : []).map(p => p?.id).filter(Boolean));
    for (const [pid, draft] of Object.entries(drafts)) {
      if (!draft || typeof draft !== 'object') continue;
      draft.deletedOnServer = !validIds.has(pid);
    }
  }
  async function readSettings() {
    const [models, prefs, engine, personasRes] = await Promise.all([
      api.modelSettings.read(),
      api.uiPrefs.read(),
      api.engineConfig.read(),
      api.uiPrefs?.readPersonas ? api.uiPrefs.readPersonas().catch(() => null) : Promise.resolve(null)
    ]);
    host.models = unwrap(models);
    const unwrappedPersonas = unwrap(personasRes);
    if (unwrappedPersonas && typeof unwrappedPersonas.revision === 'string' && unwrappedPersonas.revision.trim()) {
      personaDirectoryRevision = unwrappedPersonas.revision;
      personaDirectoryLoaded = true;
      state.personaDirectoryNeedsReload = false;
      if (Array.isArray(unwrappedPersonas.userPersonas) && unwrappedPersonas.userPersonas.length > 0) {
        personaDirectoryHasEntries = true;
        state.personaPersistenceState = 'saved-directory';
        const merged = mergePersonaPrefsFromBackend({
          localPersonas: [],
          localActiveId: unwrappedPersonas.activePersonaId,
          backendPrefs: unwrappedPersonas
        });
        state.userPersonas = merged.userPersonas;
        state.activePersonaId = merged.activePersonaId;
        reconcilePersonaDraftsAfterReload(state.userPersonas);
      } else if (hasLegacyUserPersonaObject(unwrappedPersonas.userPersona)) {
        personaDirectoryHasEntries = false;
        state.personaPersistenceState = 'legacy-single';
        const merged = mergePersonaPrefsFromBackend({
          localPersonas: state.userPersonas || [],
          localActiveId: state.activePersonaId,
          backendPrefs: { userPersona: unwrappedPersonas.userPersona }
        });
        state.userPersonas = merged.userPersonas;
        state.activePersonaId = merged.activePersonaId;
        reconcilePersonaDraftsAfterReload(state.userPersonas);
      } else {
        personaDirectoryHasEntries = false;
        state.personaPersistenceState = 'unsaved-placeholder';
      }
    } else if (typeof api.uiPrefs?.readPersonas === 'function') {
      state.personaDirectoryNeedsReload = true;
    }
    const rawPrefs = unwrap(prefs);
    host.prefs = (rawPrefs && typeof rawPrefs.prefs === 'object' && rawPrefs.prefs) ? rawPrefs.prefs : rawPrefs;
    const local = JSON.parse(globalThis.localStorage?.getItem(localPrefsKey) ?? globalThis.localStorage?.getItem(previousPrefsKey) ?? '{}');
    for (const key of localPrefsFields) {
      if (key === 'showActionChoices') continue;
      if (personaDirectoryHasEntries && (key === 'userPersonas' || key === 'activePersonaId')) continue;
      if (Object.hasOwn(local, key)) state[key] = local[key];
    }
    state.showActionChoices = await actionChoices.hydrate(host.prefs, local.showActionChoices);
    host.prefs ??= {};
    if (Object.keys(local).length) saveLocalPrefs();
    host.engine = unwrap(engine);
    if (host.engine?.writingPresets) hydrateWritingLibrary(host.engine.writingPresets);
    state.providers = (host.models?.providers || []).map(provider => {
      return { ...provider, name: provider.name || provider.title || provider.label || provider.id,
        baseUrl: provider.baseURL || provider.endpoint || provider.baseUrl || '', apiFormat: protocolToApiFormat(provider.protocol || provider.api),
        keyConfigured: Boolean(provider.keyConfigured || provider.keyMasked),
        enabled: provider.active !== false && provider.enabled !== false, keyMasked: '',
        lastDiagText: host.diagByProvider?.[provider.id] || '',
        models: catalogModels(provider).map(model => ({ ...model, enabled: model.enabled !== false,
          label: formatModelDisplayLabel(model.id, model.label || model.name), vision: resolveModelVision(model) })) };
    });
    if (typeof host.prefs.theme === 'string' && host.prefs.theme) {
      const hasLocalTheme = (() => {
        try {
          const rawLocal = window.localStorage?.getItem('rph_v27_ambient_prefs_v1');
          return Boolean(rawLocal && JSON.parse(rawLocal)?.theme);
        } catch { return false; }
      })();
      if (!hasLocalTheme || (host.prefs.theme !== 'tide-breeze' && host.prefs.theme !== 'xiaobao-warm')) {
        state.theme = host.prefs.theme === 'tide-breeze' ? 'sea-mist' : host.prefs.theme;
      }
    }
    if (typeof host.prefs.themeModePref === 'string' && ['light', 'dark', 'system'].includes(host.prefs.themeModePref)) {
      state.themeModePref = host.prefs.themeModePref;
    }
    if (Number.isFinite(Number(host.prefs.fontSize))) state.storySize = Number(host.prefs.fontSize);
    if (typeof host.prefs.ambientPresetId === 'string') {
      state.ambientPresetId = host.prefs.ambientPresetId;
    }
    if (typeof host.prefs.customBgOpacity === 'number' && Number.isFinite(host.prefs.customBgOpacity)) {
      state.customBgOpacity = Math.min(1, Math.max(0.08, host.prefs.customBgOpacity));
    }
    if (typeof host.prefs.customBgBlur === 'number' && Number.isFinite(host.prefs.customBgBlur)) {
      state.customBgBlur = Math.min(24, Math.max(0, host.prefs.customBgBlur));
    }
    if (!personaDirectoryHasEntries && host.prefs.userPersona && typeof host.prefs.userPersona === 'object') {
      const merged = mergePersonaPrefsFromBackend({
        localPersonas: state.userPersonas,
        localActiveId: state.activePersonaId,
        backendPrefs: { userPersona: host.prefs.userPersona }
      });
      state.userPersonas = merged.userPersonas;
      state.activePersonaId = merged.activePersonaId;
      if (hasLegacyUserPersonaObject(host.prefs.userPersona)) {
        state.personaPersistenceState = 'legacy-single';
      }
      reconcilePersonaDraftsAfterReload(state.userPersonas);
    }
    Object.assign(state, Object.fromEntries(['storySize', 'readingMode', 'pinnedCardIds'].filter(key => Object.hasOwn(host.prefs, key)).map(key => [key, host.prefs[key]])));
    const main = unwrap(await api.modelDefault.readDefault());
    const readyKeys = playableModelKeys(state.providers);
    state.activeModelKey = readyKeys.length === 1 ? readyKeys[0] : modelKey(main?.selection) || host.prefs.activeModelKey || '';
    const slotsRes = api.slots?.read ? unwrap(await api.slots.read().catch(() => null)) : null;
    if (slotsRes?.overrides) applySlots(slotsRes.overrides);
    const habitsRes = api.engineConfig?.readModelHabits
      ? unwrap(await api.engineConfig.readModelHabits().catch(() => null))
      : (api.optionalRpc ? unwrap(await api.optionalRpc('engineConfig', 'readModelHabits', {}).catch(() => null)) : null);
    if (habitsRes) {
      state.atModelHabits = habitsRes.config || habitsRes;
    }
    const at = state.systems.find(system => system.id === 'agent-tavern');
    if (at && host.engine) at.atConfig = structuredClone(host.engine.atTuning);
    const st = state.systems.find(system => system.id === 'st');
    if (st && host.engine) {
      st.presets = (host.engine.presets?.entries || []).map(entry => {
        const sampling = readStPresetSamplingFields(entry.preset, entry.generation);
        return { ...entry, temp: sampling.temperature, topP: sampling.topP,
          postPrompt: entry.preset?.post_history_instructions || '', active: entry.id === host.engine.presets.activeId };
      });
      st.globalRegexes = (host.engine.regex?.entries || []).map(entry => ({
        ...entry,
        ...normalizeStGlobalRegexRow(entry)
      }));
      state.stGlobal.globalWorldbooks = (host.engine.worldbooks?.entries || []).map(entry => ({ ...entry, entries: entry.entryCount, selected: entry.enabled }));
      state.stGlobal.stCompat = structuredClone(host.engine.stCompat);
      if (typeof host.engine.stCompat?.defaultSandbox === 'boolean') {
        state.defaultFullCardInteractive = host.engine.stCompat.defaultSandbox;
      }
      if (typeof host.engine.stCompat?.panelGeneration === 'boolean') {
        state.stCompatPanelGeneration = host.engine.stCompat.panelGeneration;
      }
      if (typeof host.engine.stCompat?.autoSend === 'boolean') {
        state.stCompatAutoSend = host.engine.stCompat.autoSend;
      }
      state.stCompatExternalAccess = normalizeGlobalExternalAccess(host.engine.stCompat);
      state.stGlobal.scopedRegexGranted = Boolean(host.engine?.regex?.allowCardRegex);
      if (state.stViewedPresetId && !st.presets.some(entry => entry.id === state.stViewedPresetId)) {
        state.stViewedPresetId = null;
      }
      const selected = resolveStViewedPreset(st.presets, state.stViewedPresetId);
      if (selected) {
        const sampling = readStPresetSamplingFields(selected.preset, selected.generation);
        const wi = readStPresetWorldInfoFields(selected.preset, selected.generation);
        Object.assign(state.stGlobal, {
          contextSize: sampling.contextLength ?? '',
          maxTokens: sampling.maxOutputTokens ?? '',
          stream: sampling.stream,
          wiScanDepth: wi.wiScanDepth,
          wiBudgetPct: wi.wiBudgetPct,
          wiBudgetCap: wi.wiBudgetCap,
          wiMaxRecursionSteps: wi.wiMaxRecursionSteps,
          wiRecursive: wi.wiRecursive,
          wiCaseSensitive: wi.wiCaseSensitive,
          wiMatchWholeWords: wi.wiMatchWholeWords,
          blocks: promptDraft(selected.preset)
        });
      }
    }
    const lw = host.engine?.lwPresets;
    state.lwBuiltins = [...(lw?.builtins ?? []), ...(lw?.entries ?? [])];
    const system = state.systems.find(system => system.id === 'coop');
    if (system && lw) { system.lwConfig = lwForm(lw); state.lwActivePresetId = lw.activeId; }
  }
  async function saveLwEntry(entry, revision = host.engine.revision) {
    try { await saveLwOptions(api, entry, revision); }
    catch (error) {
      if (error.code !== 'ENGINE_CONFIG_STALE') throw error;
      await readSettings(); render();
      throw new Error('引擎设置已被修改，请核对后重试。');
    }
    await readSettings();
    if (host.engine.lwPresets.activeId !== entry.id) throw new Error('预设已被切换，请重新核对。');
  }
  async function reloadPersonas() {
    if (typeof api?.uiPrefs?.readPersonas !== 'function') return false;
    try {
      const unwrappedPersonas = unwrap(await api.uiPrefs.readPersonas());
      if (!unwrappedPersonas || typeof unwrappedPersonas.revision !== 'string' || !unwrappedPersonas.revision.trim()) {
        throw new Error('未收到有效的人设目录版本，请稍后再试。');
      }
      personaDirectoryRevision = unwrappedPersonas.revision;
      personaDirectoryLoaded = true;
      state.personaDirectoryNeedsReload = false;
      if (Array.isArray(unwrappedPersonas.userPersonas) && unwrappedPersonas.userPersonas.length > 0) {
        personaDirectoryHasEntries = true;
        state.personaPersistenceState = 'saved-directory';
        const merged = mergePersonaPrefsFromBackend({
          localPersonas: [],
          localActiveId: unwrappedPersonas.activePersonaId,
          backendPrefs: unwrappedPersonas
        });
        state.userPersonas = merged.userPersonas;
        state.activePersonaId = merged.activePersonaId;
        reconcilePersonaDraftsAfterReload(state.userPersonas);
      } else if (hasLegacyUserPersonaObject(unwrappedPersonas.userPersona)) {
        personaDirectoryHasEntries = false;
        state.personaPersistenceState = 'legacy-single';
        const merged = mergePersonaPrefsFromBackend({
          localPersonas: state.userPersonas || [],
          localActiveId: state.activePersonaId,
          backendPrefs: { userPersona: unwrappedPersonas.userPersona }
        });
        state.userPersonas = merged.userPersonas;
        state.activePersonaId = merged.activePersonaId;
        reconcilePersonaDraftsAfterReload(state.userPersonas);
      } else {
        personaDirectoryHasEntries = false;
        state.personaPersistenceState = 'unsaved-placeholder';
      }
      saveLocalPrefs();
      render();
      showToast('已重新读取完整人设目录，请核对后再保存');
      return true;
    } catch (error) {
      state.personaDirectoryNeedsReload = true;
      render();
      showToast(formatPersonasSaveError(error));
      return false;
    }
  }
  function isVerifiedSavePersonasReceipt(receipt, payload) {
    if (!receipt || typeof receipt !== 'object') return false;
    if (typeof receipt.revision !== 'string' || !receipt.revision.trim()) return false;
    if (!Array.isArray(receipt.userPersonas) || receipt.userPersonas.length === 0) return false;
    if (!Array.isArray(payload?.userPersonas) || receipt.userPersonas.length !== payload.userPersonas.length) return false;
    if (typeof receipt.activePersonaId !== 'string' || receipt.activePersonaId !== payload.activePersonaId) return false;
    const byId = new Map();
    for (const row of receipt.userPersonas) {
      if (!row || typeof row !== 'object' || Array.isArray(row)) return false;
      if (typeof row.id !== 'string' || !row.id.trim()) return false;
      if (byId.has(row.id)) return false;
      byId.set(row.id, row);
    }
    if (!byId.has(receipt.activePersonaId)) return false;
    const normField = (v) => (v === undefined ? '' : (typeof v === 'string' ? v : null));
    for (const expected of payload.userPersonas) {
      const actual = byId.get(expected.id);
      if (!actual) return false;
      for (const field of ['name', 'tag', 'desc', 'avatarId', 'avatarDataUrl']) {
        const expVal = normField(expected[field]);
        const actVal = normField(actual[field]);
        if (expVal === null || actVal === null || actVal !== expVal) return false;
      }
    }
    return true;
  }
  async function commitPersonasToBackend({ nextPersonas, nextActiveId, successMessage, onSuccess } = {}) {
    if (!api?.uiPrefs?.savePersonas) {
      state.userPersonas = nextPersonas;
      state.activePersonaId = nextActiveId;
      saveLocalPrefs();
      if (typeof onSuccess === 'function') onSuccess({ userPersonas: nextPersonas, activePersonaId: nextActiveId });
      render();
      if (successMessage) showToast(successMessage);
      return true;
    }
    if (personaSaveInFlight) return false;
    if (!personaDirectoryLoaded || !personaDirectoryRevision || state.personaDirectoryNeedsReload) {
      state.personaDirectoryNeedsReload = true;
      render();
      showToast('人设目录尚未同步或已在别处更新，本地编辑已保留，请先重新读取完整列表核对后再保存。');
      return false;
    }
    personaSaveInFlight = true;
    try {
      const payload = buildSavePersonasPayload({
        expectedRevision: personaDirectoryRevision,
        userPersonas: nextPersonas,
        activePersonaId: nextActiveId
      });
      const receipt = unwrap(await api.uiPrefs.savePersonas(payload));
      if (!isVerifiedSavePersonasReceipt(receipt, payload)) {
        state.personaDirectoryNeedsReload = true;
        throw new Error('未收到有效的人设保存回执，本地编辑已保留，请重新读取核对。');
      }
      personaDirectoryRevision = receipt.revision;
      personaDirectoryLoaded = true;
      personaDirectoryHasEntries = receipt.userPersonas.length > 0;
      state.personaPersistenceState = receipt.userPersonas.length > 0 ? 'saved-directory' : 'unsaved-placeholder';
      state.personaDirectoryNeedsReload = false;
      const merged = mergePersonaPrefsFromBackend({
        localPersonas: [],
        localActiveId: receipt.activePersonaId,
        backendPrefs: receipt
      });
      state.userPersonas = merged.userPersonas;
      state.activePersonaId = merged.activePersonaId;
      reconcilePersonaDraftsAfterReload(state.userPersonas);
      saveLocalPrefs();
      if (typeof onSuccess === 'function') {
        onSuccess({ receipt, userPersonas: merged.userPersonas, activePersonaId: merged.activePersonaId });
      }
      render();
      if (successMessage) showToast(successMessage);
      return true;
    } catch (error) {
      if (error?.code === 'PERSONAS_STALE' || state.personaDirectoryNeedsReload) {
        state.personaDirectoryNeedsReload = true;
        render();
      }
      showToast(formatPersonasSaveError(error));
      return false;
    } finally {
      personaSaveInFlight = false;
    }
  }
  async function savePrefs() {
    const rawPayload = {
      theme: state.theme,
      themeModePref: ['light', 'dark', 'system'].includes(state.themeModePref) ? state.themeModePref : 'system',
      ambientPresetId: typeof state.ambientPresetId === 'string' ? state.ambientPresetId : '',
      customBgOpacity: Number.isFinite(state.customBgOpacity) ? Math.min(1, Math.max(0.08, Number(state.customBgOpacity))) : 0.3,
      customBgBlur: Number.isFinite(state.customBgBlur) ? Math.min(24, Math.max(0, Number(state.customBgBlur))) : 0,
      fontSize: Number(state.storySize) || 15
    };
    const payload = stripUserPersonaFromOrdinaryPrefs(rawPayload);
    const saved = unwrap(await api.uiPrefs.save(payload));
    host.prefs = saved.prefs;
    saveLocalPrefs();
  }

  async function saveChanged(element) {
    if (element.matches('[data-guided-engine], [data-trial-opening]') && element.closest('.m-ws-draft')) {
      const card = getCard(state.wsCardId);
      state.workshopTrialChoice = trialChoice(card, host.workshop[card?.id], state.workshopTrialChoice, element);
      return;
    }
    if (element.matches('[data-at-writing-default]')) {
      element.disabled = true;
      const library = host.engine.writingPresets;
      try {
        const result = await setAtWritingDefault(api, element.value || null, library.revision);
        hydrateWritingLibrary({ ...library, ...result });
        showToast('已保存全局默认写作预设');
      } catch (error) {
        const latest = await api.engineConfig.listWritingPresets().catch(() => null);
        if (latest) hydrateWritingLibrary(latest);
        throw error;
      } finally { element.disabled = false; render(); }
      return;
    }
    if (element.matches('[data-ws2-cover-input], [data-ws2-hs-region-select], [data-ws2-hs-bg-input]')) {
      await ws2Ide.handleChange(element, document.getElementById('phone-shell') || document);
      return;
    }
    if (element.matches('[data-persona-upload]')) { if (!api?.uiPrefs?.savePersonas) await savePrefs(); return; }
    if (element.matches('[data-ws-proposal]')) {
      const proposal = host.agents[state.wsCardId]?.proposals.find(row => row.proposalId === element.dataset.wsProposal);
      if (proposal) {
        proposal.checked = element.checked;
        render();
      }
      return;
    }
    if (element.matches('[data-ws-wb-entry]')) {
      const agent = host.agents[state.wsCardId];
      if (!agent || agent.busy || agent.wbSelectPending || agent.wbSelectUncertain) return;
      const proposal = (agent.proposals || []).find(row => row.proposalId === element.dataset.proposalId);
      if (!proposal) return;
      const expRev = element.dataset.expectedRevision;
      if (expRev !== undefined && expRev !== '' && Number.isInteger(proposal.revision) && String(proposal.revision) !== expRev) return;
      const info = inspectWorldbookSelection(proposal);
      if (!info.eligible) return;
      const current = Array.isArray(proposal.selectedWorldbookEntries)
        ? proposal.selectedWorldbookEntries
        : Array.from({ length: info.entryCount }, (_, i) => i + 1);
      const num = Number(element.dataset.wsWbEntry);
      const next = new Set(normalizeWorldbookKeepNumbers(current, info.entryCount));
      if (element.checked) next.add(num);
      else next.delete(num);
      proposal.selectedWorldbookEntries = normalizeWorldbookKeepNumbers(next, info.entryCount);
      proposal.wbSelectError = '';
      render();
      return;
    }
    if (element.matches('[data-ws-field], [data-ws-ext], [data-ws-greeting-title], [data-ws-greeting-body], [data-wb-field], [data-wb-check], [data-rx-field], [data-rx-check], [data-rx-flag], [data-rx-place], [data-sc-field], [data-sc-check], [data-sc-btn-name], [data-ws-var-val]')) {
      const card = getCard(state.wsCardId), lastInput = editedFields.get(element);
      editedFields.delete(element);
      if (lastInput && (lastInput.card !== card || (pendingInput?.card !== card && lastInput.value === element.value))) return;
      await saveWorkshop(card);
    } else if (element.matches('[data-prov-field]')) {
      const providerId = element.dataset.provOwner ?? state.activeProviderDetailId;
      const provider = state.providers.find(row => row.id === providerId);
      const field = element.getAttribute('data-prov-field');
      if (!provider || providerId !== state.activeProviderDetailId) {
        if (field === 'name' && provider?.name === element.value) {
          const original = host.models?.providers?.find(row => row.id === providerId);
          if (original) provider.name = original.title;
        }
        throw new Error('服务商已切换，请回到原服务商后再修改。');
      }
      if (field === 'name') {
        await renameProvider(provider, element);
      } else if (field === 'keyMasked') {
        await api.modelSettings.replaceKey(provider.id, element.value, provider.keyRetention || 'machine');
        provider.keyMasked = ''; element.value = '';
        await readSettings();
        render();
      } else await saveProvider(provider);
    } else if (element.matches('[data-range="story-size"]')) {
      await savePrefs();
    } else if (element.matches('[data-quick-bg-model], [data-task-slot]')) {
      if (!api.slots?.save) throw new Error('当前环境不支持岗位选模。');
      const key = element.dataset.taskSlot;
      try {
        await saveSlots(key ? [key] : ['settlement', 'auxiliary'], element.value);
        showToast(element.value ? '已保存模型分配，下轮生效。' : '已恢复默认分流。');
      } finally { render(); }
    } else if (element.matches('[data-quick-main-model]')) {
      await saveMain(element.value);
      showToast(`已切换默认模型：${selectionOf(state.activeModelKey).model}`);
    } else if (element.matches('[data-at-habits-family]')) {
      const prev = state.atModelHabits ? { ...state.atModelHabits } : { enabled: false, familyOverride: 'auto' };
      const next = { enabled: Boolean(prev.enabled), familyOverride: element.value || 'auto' };
      try {
        let mhRes = null;
        if (api.engineConfig?.saveModelHabits) mhRes = await api.engineConfig.saveModelHabits(next);
        else if (api.optionalRpc) mhRes = await api.optionalRpc('engineConfig', 'saveModelHabits', next);
        else throw new Error('当前宿主不支持跨模型防癖好设置');
        const verified = parseVerifiedModelHabitsReceipt(mhRes);
        if (!verified || !isMatchingModelHabitsReceipt(verified, next)) {
          throw new Error('未收到有效的防癖好模型家族保存回执，已恢复原选择');
        }
        state.atModelHabits = verified;
      } catch (err) {
        state.atModelHabits = prev;
        render();
        showToast(err?.message || '保存跨模型防癖好配置失败，已恢复原选择');
        return;
      }
      render();
      showToast('已保存跨模型防癖好配置');
    }
  }
  async function renameProvider(provider, element) {
    const providerId = provider.id;
    const directory = host.models;
    const expectedRevision = directory?.revision;
    const original = directory?.providers?.find(row => row.id === providerId);
    const typed = element.value;
    const name = typed.trim();
    // input 已更新视图；只与宿主读出的原目录比较，不用视图反推原名或模型能力。
    const restore = title => {
      if (provider.name !== typed || !title) return;
      provider.name = title;
      if (state.activeProviderDetailId !== providerId || !state.providers.includes(provider) || element.value !== typed) return;
      element.value = title;
      render();
    };
    try {
      if (!original || !Number.isSafeInteger(expectedRevision) || expectedRevision < 0) throw new Error('请重新读取服务商目录再改名。');
      if (!name) throw new Error('服务商名称不能为空。');
      if (name === original.title) { restore(name); return; }
      if (!api.getBoot?.()?.modelSettingsMethods?.includes('renameProvider') || typeof api.modelSettings.renameProvider !== 'function') {
        throw new Error('当前宿主不支持单独改名，请升级后再试。');
      }
      const receipt = unwrap(await api.modelSettings.renameProvider({ providerId, name, expectedRevision }));
      const fresh = unwrap(await api.modelSettings.read());
      const saved = fresh?.providers?.find(row => row.id === providerId);
      if (receipt?.revision !== expectedRevision + 1 || fresh?.revision !== receipt.revision || saved?.title !== name) {
        throw new Error('未能确认本次改名，请重新读取服务商目录。');
      }
      if (host.models === directory || host.models?.revision < fresh.revision) host.models = fresh;
      restore(host.models?.providers?.find(row => row.id === providerId)?.title);
    } catch (error) {
      if (error?.code === 'MODEL_SETTINGS_STALE' && host.models === directory) {
        const fresh = await api.modelSettings.read().then(unwrap).catch(() => null);
        if (fresh && host.models === directory) host.models = fresh;
      }
      restore(host.models?.providers?.find(row => row.id === providerId)?.title || original?.title);
      throw error;
    }
  }
  async function saveProvider(provider) {
    const original = host.models.providers?.find(row => row.id === provider.id);
    const receipt = unwrap(await api.modelSettings.saveProvider({ expectedRevision: host.models.revision,
      provider: { id: provider.id, name: original?.title ?? provider.name, baseURL: provider.baseUrl, api: apiFormatToProtocol(provider.apiFormat), credentialReference: provider.id,
        models: provider.models.map(model => ({ id: model.id, name: model.label || model.id, ...(typeof model.vision === 'boolean' ? { vision: model.vision } : {}) })) } }));
    try {
      if (provider.apiKey) { await api.modelSettings.replaceKey(provider.id, provider.apiKey, provider.keyRetention || 'machine'); provider.apiKey = ''; }
    } finally {
      host.models = unwrap(await api.modelSettings.read().catch(() => null)) || host.models;
    }
    return receipt;
  }

  const lwInput = createLwInput({ input: () => document.getElementById('m-play-input'), attachments: () => state.playAttachments,
    setAttachments: images => { state.playAttachments = images; } });
  // 图片仅随本页各存档的输入保留。切回原档也换数组，让旧选图回调失效。
  const parkedImages = new Map();
  const imageRequests = new WeakMap();
  let imageKey;
  host.bindPlayInput = snapshot => {
    const nextKey = snapshot?.runtimeId === 'sillytavern' || snapshot?.runtimeId === 'agent-tavern' || snapshot?.protocol === 'lwn/v1'
      ? draftKey(snapshot) : undefined;
    if (nextKey === imageKey) return lwInput.bind(snapshot);
    if (imageKey && state.playAttachments.length) parkedImages.set(imageKey, state.playAttachments);
    if (imageKey) state.playAttachments = [];
    const draft = lwInput.bind(snapshot);
    imageKey = nextKey;
    if (imageKey) {
      state.playAttachments = [...(parkedImages.get(imageKey) || [])];
      parkedImages.delete(imageKey);
    }
    return draft;
  };
  function clearSentImages(scope, requestId) {
    if (!requestId) return;
    // 原档核对可能早于游玩页重新挂载，此时图片还在停放区而非当前输入框。
    const keep = item => {
      const sent = imageRequests.get(item);
      return sent?.requestId !== requestId || !sameExactPlayScope(sent, scope);
    };
    if (!state.playAttachments.every(keep)) state.playAttachments = state.playAttachments.filter(keep);
    for (const [key, images] of parkedImages) {
      if (images.every(keep)) continue;
      const remaining = images.filter(keep);
      if (remaining.length) parkedImages.set(key, remaining);
      else parkedImages.delete(key);
    }
    if (host.trial) host.trial.previousAttachments = host.trial.previousAttachments.filter(keep);
  }
  let activeRequest, stopReadingProgress, stopStPreview, restoreSentDraft, pendingPlayRecovery = null, lastVisibilityErrorAt = 0;
  let stInterruptedSeq = 0;

  function syncMobileStageComposerMode() {
    if (typeof document === 'undefined' || typeof document.querySelector !== 'function') return;
    const composer = document.querySelector('.m-composer-wrap, .m-play-composer, .m-island-wrap');
    const stageHost = document.getElementById('m-lw-stage-v2-host');
    if (!composer) return;
    const card = activeCard();
    const snap = card ? host.snapshots[card.id] : null;
    const stagePlacement = isLwStageV2Snapshot(snap) ? resolveStagePlacement(snap) : 'none';
    const stageActive = Boolean(isLwStageV2Snapshot(snap) && stagePlacement === 'stage' && !state.lwStageFallbackReading && state.routeStack.at(-1)?.name === 'play-room');
    const mode = stageActive ? normalizeHostComposer(state.lwStageHostComposer || snap?.stage?.hostComposer) : 'docked';
    const dockedActive = Boolean(stageActive && mode === 'docked');
    const overlayActive = Boolean(stageActive && (mode === 'overlay' || (mode === 'none' && state.lwStageComposerRevealed)));
    composer.classList.toggle('is-stage-composer-docked', dockedActive);
    composer.classList.toggle('is-stage-composer-overlay', overlayActive);
    composer.classList.toggle('is-stage-composer-none', stageActive && mode === 'none' && !state.lwStageComposerRevealed);
    if (stageHost) {
      const measured = Math.round(composer.getBoundingClientRect?.().height || composer.offsetHeight || 0);
      const dockedInset = dockedActive ? Math.max(76, measured || 92) : 0;
      const overlayInset = overlayActive ? Math.max(64, measured || 76) : 0;
      stageHost.classList.toggle('has-docked-composer', dockedActive);
      stageHost.classList.toggle('has-overlay-composer', overlayActive);
      if (dockedInset > 0) stageHost.style.setProperty('--lw-docked-composer-h', `${dockedInset}px`);
      else stageHost.style.removeProperty('--lw-docked-composer-h');
      if (overlayInset > 0) stageHost.style.setProperty('--lw-overlay-composer-h', `${overlayInset}px`);
      else stageHost.style.removeProperty('--lw-overlay-composer-h');
      lwStageV2?.setOverlayInsetPx?.(overlayInset);
      if (stageActive && measured === 0 && typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => { if (!disposed) syncMobileStageComposerMode(); });
      }
    }
  }

  const lwStageV2 = createLwStageV2Controller({
    api,
    mobile: true,
    getThemeMode: () => (document.documentElement.dataset.themeMode === 'dark' ? 'dark' : 'light'),
    onOpenInput: () => {
      state.lwStageComposerRevealed = true;
      syncMobileStageComposerMode();
      document.getElementById('m-play-input')?.focus();
    },
    onHostComposerChange: mode => {
      state.lwStageHostComposer = normalizeHostComposer(mode);
      if (state.lwStageHostComposer === 'docked') state.lwStageComposerRevealed = false;
      syncMobileStageComposerMode();
    },
    onStatusChange: st => {
      state.lwStageStatus = st || null;
      const el = typeof document !== 'undefined' && typeof document.querySelector === 'function'
        ? document.querySelector('.m-lw-stage-status') : null;
      if (el) {
        const msg = st?.message || '';
        el.hidden = !msg;
        el.textContent = msg;
      }
    },
    onRemountRequested: () => {
      const card = activeCard();
      if (!card || card.runtimeId !== 'cooperative-rp-runtime' || !card.sessionId) return;
      void api.play.read(playInput(card)).then(unwrap).then(fresh => {
        if (!disposed && fresh && activeCard() === card) {
          applySnapshot(card, fresh);
          render();
        }
      }).catch(() => {});
    }
  });
  const wsCardOrProject = id => state.cards.find(item => item.id === id) || host.projects?.[id] || null;
  function workshopV2Scope(cardOverride) {
    const c = cardOverride || wsCardOrProject(state.wsCardId);
    if (!c) return null;
    const runtimeId = c.runtimeId || (c.systemId === 'coop' || c.protocol === 'lw-work/v1' ? 'cooperative-rp-runtime' : c.systemId === 'agent-tavern' ? 'agent-tavern' : 'sillytavern');
    const workId = c.workId || c.id;
    return runtimeId && workId ? { runtimeId, workId } : null;
  }
  const ws2Ide = createWorkshopV2Controller({
    getApi: () => api,
    getScope: () => workshopV2Scope(),
    getDraftRevision: () => {
      const c = wsCardOrProject(state.wsCardId);
      const rev = c ? host.workshop?.[c.id]?.revision : null;
      return Number.isInteger(rev) ? rev : null;
    },
    onDraftRevisionChange: (_scope, rev) => {
      const c = wsCardOrProject(state.wsCardId);
      if (c && host.workshop?.[c.id] && Number.isInteger(rev)) host.workshop[c.id].revision = rev;
    },
    onLocateModule: (mod, opts) => {
      const moduleId = typeof mod === 'string' ? mod : mod?.moduleId;
      const sub = moduleId === 'stage-project' ? 'ws2-stage-project' : (moduleId || 'basic');
      const cur = state.routeStack.at(-1);
      const nextParams = opts && typeof opts === 'object' ? { ...opts, sub } : { sub };
      if (cur && cur.name === 'workshop-sub') {
        cur.params = { ...cur.params, ...nextParams };
        render();
      } else {
        void pushRoute('workshop-sub', nextParams);
      }
    },
    onSendToAi: ({ issueId, code, message }) => {
      const prompt = `请检查并提议修复体检问题：${code ? `[${code}] ` : ''}${message || ''}${issueId ? `（issueId: ${issueId}）` : ''}。`;
      void pushRoute('workshop-agent', {});
      setTimeout(() => {
        const inp = document.getElementById('m-ws-ai-input');
        if (inp) { inp.value = prompt; inp.focus(); }
      }, 60);
      showToast('已填入工坊 AI 对话框');
    },
    onRender: () => { if (!disposed) render(); },
    showToast
  });
  host.renderWorkshopV2Subpage = (subId, cardObj) => {
    const sc = workshopV2Scope(cardObj);
    const kind = subId === 'ws2-memory' ? 'memory' : subId === 'ws2-health' ? 'health' : 'project';
    const bucket = ws2Ide.ensureLoaded(kind, sc);
    if (subId === 'ws2-memory') return renderAuthorMemoryPanel(bucket?.memory || {}, { mobile: true, workOnly: true });
    if (subId === 'ws2-health') return renderHealthAuditPanel(bucket?.health || {}, { mobile: true });
    return renderStageProjectPanel(bucket?.project || {}, { mobile: true });
  };
  function samePlayScope(snapshot, target) {
    if (!snapshot || !target) return false;
    if (snapshot.runtimeId !== target.runtimeId || snapshot.workId !== target.workId || snapshot.sessionId !== target.sessionId) return false;
    if (target.branchId && snapshot.branchId && snapshot.branchId !== target.branchId) return false;
    return true;
  }
  function freezeLwRetryTarget(snapshot) {
    if (snapshot?.protocol !== 'lw-work/v1' || snapshot.runtimeId !== 'cooperative-rp-runtime') return null;
    const { workId, sessionId, branchId, turnCount } = snapshot;
    const openingId = snapshot.opening?.id;
    const turnId = snapshot.lwChronicler?.turnId ?? null;
    if (!workId || !sessionId || !openingId || !branchId || !Number.isInteger(turnCount) || (turnCount > 0 && !turnId)) return null;
    return { workId, sessionId, openingId, branchId, turnCount, turnId };
  }
  function reconcilePendingPlay(card, pending, recovered, mode = 'reconcile') {
    const matched = Boolean(recovered && sameExactPlayScope(pending, recovered));
    const outcome = interpretPlayRecoveryOutcome({ pending, snapshot: matched ? recovered : null, mode });
    if (matched && (outcome.status === 'completed' || outcome.committed)) clearSentImages(pending, pending.requestId);
    if (outcome.status === 'completed' || outcome.status === 'failed' || outcome.status === 'reviewed') {
      if (pendingPlayRecovery?.requestId === pending?.requestId) pendingPlayRecovery = null;
      if (state.playRecoveryBanner?.requestId === pending?.requestId) state.playRecoveryBanner = null;
      clearPendingPlayClue({ scope: pending, requestId: pending?.requestId });
      if (matched && outcome.snapshotApplied) {
        applySnapshot(card, recovered);
      }
    }
    return outcome;
  }
  let activePlayScope = null;
  async function sendPlayMessage(text, fromComposer = false, submitOptions = {}) {
    if (actionChoices.pending) { showToast('推荐行动设置正在保存，请稍后发送。'); return; }
    if (actionChoices.unconfirmed) { showToast('请先重新读取或确认推荐行动设置。'); return; }
    const card = activeCard();
    if (state.isStreaming || openingCard || host.trial?.closing || (!text && !state.playAttachments.length && !submitOptions?.lwRecoveryId)) return;
    if (!host.trial && fromComposer && !submitOptions?.lwRecoveryId && !submitOptions?.fromChoice && !submitOptions?.forceAfterUnknown) {
      const rawText = typeof text === 'string' ? text : '';
      const learnMatch = rawText.trim().match(/^\/learn(?:\s+([\s\S]*))?$/);
      if (learnMatch) {
        const snap = host.snapshots[card?.id];
        const runtimeId = snap?.runtimeId || card?.runtimeId;
        const targetCard = {
          runtimeId,
          workId: snap?.workId || card?.workId || card?.id,
          sessionId: snap?.sessionId || card?.sessionId,
        };
        if ((runtimeId === 'sillytavern' || runtimeId === 'agent-tavern') && targetCard.workId && targetCard.sessionId) {
          const submittedDraftKey = draftKey(snap, card.id);
          const composerEl = document.getElementById('m-play-input');
          const submittedRawValue = composerEl ? composerEl.value : rawText;
          return openLearning(api, targetCard, (learnMatch[1] || '').trim(), async () => {
            await memoryLayer2.refreshPersonal();
            state.personalMemories = [...memoryLayer2.state.entries];
            state.personalTrash = [...memoryLayer2.state.trash];
            const nowCard = activeCard();
            const nowSnap = nowCard ? host.snapshots[nowCard.id] : null;
            const nowRuntimeId = nowSnap?.runtimeId || nowCard?.runtimeId;
            const nowWorkId = nowSnap?.workId || nowCard?.workId || nowCard?.id;
            const nowSessionId = nowSnap?.sessionId || nowCard?.sessionId;
            const sameTarget = nowRuntimeId === targetCard.runtimeId
              && nowWorkId === targetCard.workId
              && nowSessionId === targetCard.sessionId;
            if (sameTarget) {
              const nowComposer = document.getElementById('m-play-input');
              const nowValue = nowComposer ? nowComposer.value : (state.playDraftByCard?.[submittedDraftKey] ?? '');
              if (nowValue === submittedRawValue || nowValue.trim() === rawText.trim()) {
                if (nowComposer) nowComposer.value = '';
                host.editPlayDraft(nowCard.id, '');
                if (state.playDraftByCard && Object.prototype.hasOwnProperty.call(state.playDraftByCard, submittedDraftKey)) {
                  delete state.playDraftByCard[submittedDraftKey];
                }
              }
            }
            render();
          });
        }
      }
    }
    const preScope = {
      runtimeId: card.runtimeId,
      workId: card.workId,
      sessionId: card.sessionId,
      branchId: resolveRecoveryBranchId(host.snapshots[card.id], card.branchId || null)
    };
    if (!host.trial && host.snapshots[card.id]?.protocol === 'lwn/v1' && host.snapshots[card.id].interruptedRequest) {
      render();
      showToast('当前分支有中断前未确认的请求，请先核对原档或确认新建分支恢复草稿');
      return;
    }
    if (!host.trial) {
      const submitGuard = evaluatePlaySubmitGuard(state.playRecoveryBanner, preScope, {
        allowUnknownOverride: Boolean(submitOptions?.forceAfterUnknown)
      });
      if (!submitGuard.allowed) {
        render();
        showToast(submitGuard.message);
        return;
      }
    }
    if (atEditor.current || atEditor.busy) { showToast('请先完成或取消当前修订。'); return; }
    if (host.atRetry?.sessionId === card.sessionId) { showToast('正在核对这轮结果，请稍候。'); return; }
    const issue = atSettlementIssue(host.snapshots[card.id]);
    if (issue && host.snapshots[card.id].sessionId === card.sessionId) {
      const review = host.atStageReview.notice(host.snapshots[card.id]);
      const button = document.querySelector(review ? '[data-action="play-at-stage-review"]' : '#m-story-scroll [data-op="retry-settlement"]');
      button?.scrollIntoView({ block: 'center' });
      button?.focus({ preventScroll: true });
      showToast(`这一句尚未发送，请先选择「${review?.label ?? issue.action}」。`);
      return;
    }
    const hasConfiguredModel = playableModelKeys(state.providers).length > 0;
    if (!host.trial && fromComposer && host.models && !hasConfiguredModel) {
      if (card?.id && text) state.playDraftByCard = { ...(state.playDraftByCard || {}), [draftKey(host.snapshots[card.id], card.id)]: text };
      showToast('已为你保留草稿，先填好模型密钥即可开始这段故事');
      state.activeProviderDetailId = null;
      await pushRoute('settings', { sec: 'models' });
      return;
    }
    const trial = host.trial;
    const id = requestId();
    const opening = host.snapshots[card.id];
    if (!trial && (imageKey || card.runtimeId === 'sillytavern' || card.runtimeId === 'agent-tavern' || opening?.protocol === 'lwn/v1') &&
        state.playAttachments.some(item => item.base64 || item.src || item.dataUrl) &&
        (!imageKey || imageKey !== draftKey(opening) || !sameExactPlayScope({ ...preScope, opening: opening?.opening }, opening))) {
      showToast('存档已切换，请核对当前图片后再发送。');
      return;
    }
    const isLwnV1 = opening?.protocol === 'lwn/v1';
    const sentBranchId = resolveRecoveryBranchId(opening, card.branchId || null);
    const sent = isLwnV1
      ? lwnScope(opening)
      : {
          ...playInput(card),
          ...(sentBranchId ? { branchId: sentBranchId } : {}),
          ...(card.runtimeId === 'cooperative-rp-runtime' && opening?.opening?.id ? { openingId: opening.opening.id } : {})
        };
    const composer = fromComposer && document.getElementById('m-play-input');
    const sentDraft = composer ? composer.value : '';
    const isComposerSend = Boolean(fromComposer && !submitOptions?.fromChoice && !submitOptions?.lwRecoveryId);
    const sentDraftSlot = (!trial && isComposerSend && sentDraft.trim()) ? bindPlayDraftSlot(opening) : null;
    if (sentDraftSlot && !sentDraftSlot.begin(id, sentDraft)) {
      render();
      showToast(sentDraftSlot.read().pending
        ? '当前存档仍有待核对的发送请求，请先核对原档，切勿重复发送。'
        : '输入内容已变化，请核对后再发送。');
      return;
    }
    const lwSent = !trial && lwInput.take(opening, text, fromComposer);
    if (lwSent === null) {
      if (sentDraftSlot) finishPlayDraftSlot(sentDraftSlot, id, 'not-committed');
      render();
      throw new Error('存档或楼层已改变，请核对输入后再发送。');
    }
    const outboundAttachments = lwSent?.attachments ?? [...state.playAttachments];
    if (!lwSent) for (const item of outboundAttachments) imageRequests.set(item, { ...sent, requestId: id });
    const frozenLwRetryTarget = !trial ? freezeLwRetryTarget(opening) : null;
    activeRequest = id;
    activePlayScope = { ...sent, requestId: id };
    const stillCurrent = () => !disposed && activeRequest === id && activeCard() === card && card.sessionId === sent.sessionId &&
      (!sent.branchId || resolveRecoveryBranchId(host.snapshots[card.id], card.branchId || null) === sent.branchId) &&
      (!trial || (host.trial === trial && trial.requestId === id));
    if (trial) { trial.requestId = id; trial.stopped = false; }
    host.userStoppedPlay = false;
    host.stopVerifyPromise = null;
    const beforeCount = card.messages?.length || 0;
    const beforeRev = card.sessionRevision;
    const pendingAttempt = {
      runtimeId: sent.runtimeId,
      workId: sent.workId,
      sessionId: sent.sessionId,
      branchId: sent.branchId || null,
      ...(sent.openingId ? { openingId: sent.openingId } : {}),
      requestId: id,
      opening,
      beforeCount,
      beforeRev,
      beforeTurnCount: opening?.turnCount ?? null,
      beforeChroniclerTurnId: opening?.lwChronicler?.turnId ?? null,
      beforeLastTurnId: opening?.messages?.at(-1)?.turnId ?? null,
      lwSent,
      isTrial: Boolean(trial),
      query: true
    };
    if (!trial) {
      pendingPlayRecovery = pendingAttempt;
      savePendingPlayClue({ ...pendingAttempt, status: 'unknown' });
    }
    if (composer) {
      composer.value = '';
      if (card?.id && state.playDraftByCard) delete state.playDraftByCard[draftKey(opening, card.id)];
    }
    restoreSentDraft = (snapshot) => {
      if (sentDraftSlot) return;
      if (snapshot && (snapshot.sessionId !== sent.sessionId || (snapshot.messages ?? snapshot.stShellState?.snapshot?.messages)?.length > beforeCount)) return;
      if (lwSent) return lwSent.restore();
      const input = document.getElementById('m-play-input');
      if (stillCurrent() && input && !input.value && sentDraft) {
        input.value = sentDraft;
        if (card?.id) state.playDraftByCard = { ...(state.playDraftByCard || {}), [draftKey(opening, card.id)]: sentDraft };
      }
    };
    const currentNav = typeof api?.play?.navigation?.capture === 'function' ? api.play.navigation.capture() : () => true;
    state.isStreaming = true; render();
    let deliveredReply;
    stopReadingProgress = trial || !host.playProgress ? undefined : watchReadingProgress({ api, snapshot: opening, requestId: id, mobile: true,
      current: () => stillCurrent() && !host.userStoppedPlay, activeSnapshot: () => host.snapshots[card.id] });
    stopStPreview = trial || host.playProgress ? undefined : watchStTemporaryNarrative({ api, snapshot: opening, requestId: id, mobile: true, unwrap,
      current: () => stillCurrent() && !host.userStoppedPlay, activeSnapshot: () => host.snapshots[card.id] });
    const stageV2Active = Boolean(!trial && isLwStageV2Snapshot(opening) && lwStageV2.getState().mounted);
    try {
      await withTurnKeepAlive(`正在生成：${card.title || '剧情回复'}`, async () => {
        const outboundText = text || '';
        try {
          const isLwPendingCommit = Boolean(
            opening?.protocol === 'lw-work/v1' &&
            (Number(opening?.lwUi?.pendingOpsCount || 0) > 0 || opening?.lwUi?.hasPendingUiReport)
          );
          const result = unwrap(await api.play.submit({ ...sent, text: outboundText, requestId: id, ...lwSent?.fields,
            ...(frozenLwRetryTarget ? { lwRetryTarget: frozenLwRetryTarget } : {}),
            ...(submitOptions?.lwRecoveryId ? { lwRecoveryId: submitOptions.lwRecoveryId } : {}),
            ...(selection() ? { modelSelection: selection() } : {}), attachments: outboundAttachments,
            ...(isLwPendingCommit ? { uiCommit: { uiStatePatch: { queuedOps: [], pendingSummaries: [], pendingSensoryNotices: [] } } } : {}) }));
          const resultBranchId = resolveRecoveryBranchId(result, null);
          if (!stillCurrent() || result.sessionId !== sent.sessionId || (sent.branchId && resultBranchId && resultBranchId !== sent.branchId)) return;
          if (pendingPlayRecovery?.requestId === id) pendingPlayRecovery = null;
          if (!trial) clearPendingPlayClue({ scope: pendingAttempt, requestId: id });
          finishPlayDraftSlot(sentDraftSlot, id, 'committed');
          state.playRecoveryBanner = null;
          state.playReauthBanner = null;
          if (trial && result.requestOutcome && result.requestOutcome.outcome !== 'completed') throw new Error('本轮试玩未完成，请核对状态');
          if (stopReadingProgress || stopStPreview) deliveredReply = result.messages?.at(-1) || result.stShellState?.snapshot?.messages?.at(-1);
          if (stageV2Active) {
            void lwStageV2.pollEvents();
          }
          applySnapshot(card, result);
          if (
            !trial &&
            card.runtimeId === 'sillytavern' &&
            host.stScriptUpdater === true &&
            card.cardCapabilities?.states?.['script.events'] === 'allowed'
          ) {
            void refreshStScriptResultForTurn(card, result, id);
          }
        } catch (err) {
          if (!stillCurrent()) return;
          if (err?.code === 'PLAY_DRAFT_NOT_SENT' && err?.saveState === 'not-committed' && err?.modelInvoked === false) {
            if (pendingPlayRecovery?.requestId === id) pendingPlayRecovery = null;
            if (!trial) clearPendingPlayClue({ scope: pendingAttempt, requestId: id });
            state.playRecoveryBanner = null;
            host.localCancelRequestId = id;
            finishPlayDraftSlot(sentDraftSlot, id, 'not-committed');
            host.userStoppedPlay = false;
            throw err;
          }
          if (host.userStoppedPlay) {
            if (stageV2Active) void lwStageV2.pollEvents();
            if (host.stopVerifyPromise) {
              await host.stopVerifyPromise.catch(() => {});
              return;
            }
            const verified = await api.play.read(buildPlayReadQuery(pendingAttempt, id)).then(unwrap).catch(() => null);
            if (!stillCurrent()) return;
            const verifiedBranchId = resolveRecoveryBranchId(verified, null);
            if (verified && (!sent.branchId || !verifiedBranchId || verifiedBranchId === sent.branchId)) {
              const stopOut = reconcilePendingPlay(card, pendingAttempt, verified, 'check');
              if (stopOut.status === 'completed') {
                finishPlayDraftSlot(sentDraftSlot, id, 'committed');
                host.userStoppedPlay = false;
                return;
              }
              if (stopOut.status === 'failed') {
                finishPlayDraftSlot(sentDraftSlot, id, stopOut.committed ? 'committed' : 'not-committed');
                host.userStoppedPlay = false;
                restoreSentDraft(verified);
                return;
              }
              if (stopOut.snapshotApplied || (stopOut.recoverInterrupted === true && currentNav())) applySnapshot(card, verified);
              state.playRecoveryBanner = {
                scope: pendingAttempt,
                requestId: id,
                status: stopOut.status === 'accepted' ? 'accepted' : 'unknown',
                stage: stopOut.stage,
                committed: stopOut.committed,
                requiresReview: stopOut.requiresReview === true,
                message: stopOut.status === 'accepted'
                  ? '已请求停止，但后台仍在处理本轮生成，切勿重复发送；请稍候点击「核对原档」'
                  : '已请求停止，但尚未确认终态，切勿重复发送；请先点击「核对原档」'
              };
              savePendingPlayClue({ ...pendingAttempt, ...state.playRecoveryBanner });
              host.userStoppedPlay = false;
              restoreSentDraft(verified);
              showToast(state.playRecoveryBanner.message);
              return;
            }
            state.playRecoveryBanner = {
              scope: pendingAttempt,
              requestId: id,
              status: 'unknown',
              stage: '',
              committed: false,
              requiresReview: false,
              message: '已请求停止，但未能确认后台终态，切勿重复发送；请先点击「核对原档」'
            };
            savePendingPlayClue({ ...pendingAttempt, ...state.playRecoveryBanner });
            host.userStoppedPlay = false;
            restoreSentDraft();
            showToast(state.playRecoveryBanner.message);
            return;
          }
          if (stageV2Active) void lwStageV2.pollEvents();
          if (err?.lwInputUncommitted === true && !err?.unknown) {
            if (pendingPlayRecovery?.requestId === id) pendingPlayRecovery = null;
            if (!trial) clearPendingPlayClue({ scope: pendingAttempt, requestId: id });
            finishPlayDraftSlot(sentDraftSlot, id, 'not-committed');
            const refreshed = await api.play.read(buildPlayReadQuery(pendingAttempt, id)).then(unwrap).catch(() => null);
            if (stillCurrent()) {
              if (refreshed && refreshed.sessionId === sent.sessionId) {
                if (!refreshed.lwRecovery && err?.lwRecovery) refreshed.lwRecovery = err.lwRecovery;
                applySnapshot(card, refreshed);
              } else if (err?.lwRecovery) {
                card.lwRecovery = err.lwRecovery;
                if (host.snapshots[card.id]) host.snapshots[card.id].lwRecovery = err.lwRecovery;
              }
            }
            throw err;
          }
          if (err?.code === 'LW_CHRONICLER_REQUIRED' || err?.code === 'LW_TURN_MISMATCH' || err?.code === 'LW_RECOVERY_STALE' || card.runtimeId === 'agent-tavern' && ['SETTLEMENT_NOT_COMMITTED', 'SETTLEMENT_ARCHIVE_PENDING'].includes(err?.code)) {
            if (pendingPlayRecovery?.requestId === id) pendingPlayRecovery = null;
            if (!trial) clearPendingPlayClue({ scope: pendingAttempt, requestId: id });
            finishPlayDraftSlot(sentDraftSlot, id, 'not-committed');
            const current = await api.play.read(playInput(card)).then(unwrap).catch(() => null);
            if (stillCurrent() && current?.sessionId === sent.sessionId) applySnapshot(card, current);
            throw err;
          }
          if (err?.code === 'MODEL_OUTPUT_CAP_INVALID' && err?.modelInvoked === false && err?.saveState === 'not-committed' && !state.playRecoveryBanner) {
            if (pendingPlayRecovery?.requestId === id) pendingPlayRecovery = null;
            if (!trial) clearPendingPlayClue({ scope: pendingAttempt, requestId: id });
            finishPlayDraftSlot(sentDraftSlot, id, 'not-committed');
            const capMsg = formatModelOutputCapError(err, { hasPendingOrConflict: false });
            const capErr = new Error(capMsg);
            capErr.code = 'MODEL_OUTPUT_CAP_INVALID';
            throw capErr;
          }
          const saveState = err?.saveState;
          if (saveState === 'not-committed' && err?.modelInvoked !== true) {
            if (pendingPlayRecovery?.requestId === id) pendingPlayRecovery = null;
            if (!trial) clearPendingPlayClue({ scope: pendingAttempt, requestId: id });
            finishPlayDraftSlot(sentDraftSlot, id, 'not-committed');
            const modelRec = evaluateModelInvokedRecovery({
              error: err,
              evidence: host.snapshots[card.id]?.requestEvidence,
              hasPendingOrConflict: Boolean(state.playRecoveryBanner)
            });
            if (modelRec.allowInPlaceReauthorize) {
              state.playReauthBanner = { scope: pendingAttempt, cardId: card.id, text: outboundText, code: err?.code || '', message: modelRec.message };
            }
            throw err;
          }
          if ((saveState === 'saved' || err?.modelInvoked === true) && card.sessionId) {
            const recovered = await api.play.read(buildPlayReadQuery(pendingAttempt, id)).then(unwrap).catch(() => null);
            if (!stillCurrent() || !currentNav()) return;
            if (recovered) {
              if (saveState === 'saved' && err?.modelInvoked !== true) {
                clearSentImages(sent, id);
                if (pendingPlayRecovery?.requestId === id) pendingPlayRecovery = null;
                if (!trial) clearPendingPlayClue({ scope: pendingAttempt, requestId: id });
                finishPlayDraftSlot(sentDraftSlot, id, 'committed');
                state.playRecoveryBanner = null;
                applySnapshot(card, recovered);
                showToast('本轮正文已保存，已同步最新楼层');
                return;
              }
              const outcome = reconcilePendingPlay(card, pendingAttempt, recovered, 'reconcile');
              if (outcome.status === 'completed') {
                finishPlayDraftSlot(sentDraftSlot, id, 'committed');
                showToast('已核对并同步最新回复');
                return;
              }
              if (outcome.status === 'failed') {
                const verifiedFailed = captureVerifiedStInterruptedState({
                  expectedScope: pendingAttempt,
                  expectedRequestId: id,
                  response: recovered,
                  isTrial: Boolean(trial)
                });
                if (verifiedFailed) {
                  stInterruptedSeq++;
                  state.stInterruptedState = verifiedFailed;
                }
                const isCommitted = Boolean(outcome.committed || saveState === 'saved');
                finishPlayDraftSlot(sentDraftSlot, id, isCommitted ? 'committed' : 'not-committed');
                if (outcome.snapshotApplied) {
                  showToast(outcome.message || '正文已保存，请补算缺失阶段，不要重复发送。');
                  return;
                }
                throw err;
              }
              if (outcome.committed || saveState === 'saved') {
                finishPlayDraftSlot(sentDraftSlot, id, 'committed');
              }
              if (outcome.snapshotApplied || (outcome.recoverInterrupted === true && currentNav())) applySnapshot(card, recovered);
              state.playRecoveryBanner = {
                scope: pendingAttempt, requestId: id,
                status: outcome.status === 'accepted' ? 'accepted' : 'unknown',
                stage: outcome.stage, committed: outcome.committed || saveState === 'saved',
                requiresReview: outcome.requiresReview === true,
                modelInvoked: err?.modelInvoked === true || outcome.modelInvoked === true,
                message: err?.modelInvoked === true
                  ? '本轮请求已进入模型发送边界，禁止自动重发以免重复扣费或入账；请先核对原档确认终态。'
                  : outcome.message
              };
              if (!trial) savePendingPlayClue({ ...pendingAttempt, ...state.playRecoveryBanner });
              throw new Error(state.playRecoveryBanner.message);
            }
            state.playRecoveryBanner = {
              scope: pendingAttempt, requestId: id, status: 'unknown', stage: saveState === 'saved' ? 'saved' : '',
              committed: saveState === 'saved', requiresReview: false, modelInvoked: err?.modelInvoked === true,
              message: err?.modelInvoked === true
                ? '本轮请求已进入模型发送边界，但暂时未能读回最新快照；严禁自动重发，请先点击「核对原档」。'
                : '本地服务报告本轮正文已保存，但暂时未能读回最新快照，请核对当前楼层，切勿重复发送。'
            };
            if (!trial) savePendingPlayClue({ ...pendingAttempt, ...state.playRecoveryBanner });
            throw new Error(state.playRecoveryBanner.message);
          }
          const isBgAbort = saveState === 'unknown'
            || isTransportDropError(err)
            || err?.code === 'REQUEST_OUTCOME_UNKNOWN'
            || (card.runtimeId === 'sillytavern' && !saveState && err?.code === 'RPH_02_NO_RECEIPT');
          if (isBgAbort && card.sessionId) {
            const recovered = await api.play.read(buildPlayReadQuery(pendingAttempt, id)).then(unwrap).catch(() => null);
            if (!stillCurrent() || !currentNav()) return;
            const outcome = reconcilePendingPlay(card, pendingAttempt, recovered, 'reconcile');
            if (outcome.status === 'completed') {
              finishPlayDraftSlot(sentDraftSlot, id, 'committed');
              showToast(opening?.protocol === 'lw-work/v1' ? '已同步新楼，请核对本轮结果。' : '切回前台已自动同步最新回复');
              return;
            }
            if (outcome.status === 'accepted') {
              state.playRecoveryBanner = { scope: pendingAttempt, requestId: id, status: 'accepted', stage: outcome.stage, committed: outcome.committed, requiresReview: false, message: outcome.message };
              if (!trial) savePendingPlayClue({ ...pendingAttempt, status: 'accepted', stage: outcome.stage, committed: outcome.committed, requiresReview: false, message: outcome.message });
              throw new Error(state.playRecoveryBanner.message);
            }
            if (outcome.status === 'failed') {
              const verifiedFailed = captureVerifiedStInterruptedState({
                expectedScope: pendingAttempt,
                expectedRequestId: id,
                response: recovered,
                isTrial: Boolean(trial)
              });
              if (verifiedFailed) {
                stInterruptedSeq++;
                state.stInterruptedState = verifiedFailed;
              }
              finishPlayDraftSlot(sentDraftSlot, id, outcome.committed ? 'committed' : 'not-committed');
              if (outcome.snapshotApplied) {
                showToast(outcome.message || '正文已保存，请补算缺失阶段，不要重复发送。');
                return;
              }
              throw err;
            }
            if ((outcome.snapshotApplied || (outcome.recoverInterrupted === true && currentNav())) && recovered) applySnapshot(card, recovered);
            state.playRecoveryBanner = { scope: pendingAttempt, requestId: id, status: 'unknown', stage: outcome.stage, committed: outcome.committed, requiresReview: outcome.requiresReview, message: outcome.message };
            if (!trial) savePendingPlayClue({ ...pendingAttempt, status: 'unknown', stage: outcome.stage, committed: outcome.committed, requiresReview: outcome.requiresReview, message: outcome.message });
            throw new Error(state.playRecoveryBanner.message);
          }
          if (pendingPlayRecovery?.requestId === id) pendingPlayRecovery = null;
          if (!trial) clearPendingPlayClue({ scope: pendingAttempt, requestId: id });
          finishPlayDraftSlot(sentDraftSlot, id, 'not-committed');
          throw err;
        }
        if (!lwSent) {
          clearSentImages(sent, id);
          const inp = document.getElementById('m-play-input');
          if (!composer && inp && inp.value === text) inp.value = '';
        }
        if (!trial && api.contextInsight?.readSession && card.sessionId) {
          const ctxScope = contextInsightScope(card);
          const ctxRes = ctxScope ? await api.contextInsight.readSession(ctxScope).catch(() => null) : null;
          if (ctxRes) state.contextInsightSnapshot = { ...(state.contextInsightSnapshot || {}), session: contextMeterSession(ctxRes), scopeKind: 'play' };
        }
      });
    } catch (error) {
      if (activeRequest === id) {
        const restored = lwSent ? lwSent.restore(error) : false;
        if (!lwSent) restoreSentDraft();
        if (error?.lwInputUncommitted === true && !error?.unknown) {
          render();
          const hasRec = Boolean((host.snapshots[card.id]?.lwRecovery || card.lwRecovery)?.id);
          showToast(hasRec ? '主笔未落楼，原输入已保留，请点击「从主笔继续」续跑' : (error?.message || '本轮未落楼，原输入已保留'));
          return;
        }
        if (restored) return;
      }
      if (error?.code === 'AGENT_TOOL_BLOCKED') {
        const msg = formatAgentToolBlockedError(error);
        showToast(msg);
        throw Object.assign(new Error(msg), { ...error, message: msg });
      }
      throw error;
    } finally {
      if (activeRequest === id) {
        stopReadingProgress?.(stillCurrent() ? deliveredReply : undefined);
        stopStPreview?.(stillCurrent() ? deliveredReply : undefined);
        stopReadingProgress = stopStPreview = restoreSentDraft = undefined;
        activeRequest = null;
        if (trial) trial.requestId = null;
        state.isStreaming = false; render();
      }
    }
  }
  async function action(card, actionId, payload = {}) {
    const atRetry = actionId === 'message:retry-stage' && card.runtimeId === 'agent-tavern' ? host.atRetry : null;
    const isGenerating = ['message:regenerate', 'message:continue', 'message:rewrite'].includes(actionId);
    const needsKeepAlive = isGenerating || ['message:retry-stage', 'lw:commitTurn', 'lw:triggerAction', 'lw:llmAssist'].includes(actionId);
    if (isGenerating && (state.isStreaming || activeRequest)) {
      showToast('当前回合正在生成，请稍候或先停止');
      return { skipped: true };
    }
    const run = async () => {
      if (atRetry && (host.atRetry !== atRetry || !atRetry.current())) return { skipped: true };
      const archiveOnly = actionId === 'message:retry-stage' && payload.stage === 'settlement' &&
        card.settlement?.turnId === payload.messageId && card.settlement.code === 'SETTLEMENT_ARCHIVE_PENDING';
      const sessionId = card.sessionId;
      const reqId = requestId();
      if (atRetry) atRetry.requestId = reqId;
      const opening = host.snapshots[card.id];
      const stillCurrent = () => !disposed && activeRequest === reqId && activeCard() === card && card.sessionId === sessionId;
      let deliveredReply;
      if (isGenerating) {
        activeRequest = reqId;
        activePlayScope = { runtimeId: card.runtimeId, workId: card.workId, sessionId, branchId: resolveRecoveryBranchId(opening, card.branchId || null), requestId: reqId };
        host.userStoppedPlay = false;
        state.isStreaming = true;
        render();
        stopReadingProgress = !host.playProgress || !opening ? undefined : watchReadingProgress({ api, snapshot: opening, requestId: reqId, mobile: true,
          current: () => stillCurrent() && !host.userStoppedPlay, activeSnapshot: () => host.snapshots[card.id] });
        stopStPreview = host.playProgress || !opening ? undefined : watchStTemporaryNarrative({ api, snapshot: opening, requestId: reqId, mobile: true, unwrap,
          current: () => stillCurrent() && !host.userStoppedPlay, activeSnapshot: () => host.snapshots[card.id] });
      }
      try {
        const result = unwrap(await api.play.action({ ...playInput(card), actionId, payload, requestId: reqId,
          ...(atRetry && { branchId: memoryBranch(card) }),
          ...(!archiveOnly && selection() ? { modelSelection: selection() } : {}) }));
        if (atRetry && (!atRetry.current() || !sameAtSession(opening, result))) return { skipped: true };
        if (card.sessionId !== sessionId || disposed) return result;
        if (isGenerating && host.userStoppedPlay) return result;
        if (isGenerating && (stopReadingProgress || stopStPreview)) {
          deliveredReply = result.messages?.at(-1) || result.stShellState?.snapshot?.messages?.at(-1);
        }
        if (result.messages || result.stShellState || result.lwFrame) {
          if (['message:confirm', 'message:swipe'].includes(actionId) && card.runtimeId === 'sillytavern') {
            stStageRemountEpoch += 1;
            const stageHostEl = typeof document?.getElementById === 'function' ? document.getElementById('m-st-stage-apps-host') : null;
            await unmountStageAppEntries({ clearHost: true, hostEl: stageHostEl });
            await panelVirtualizer.reset();
            await panelLifecycle.unmountPanels({ closeHelpers: false });
          }
          applySnapshot(card, result);
        }
        return result;
      } finally {
        if (isGenerating && activeRequest === reqId) {
          stopReadingProgress?.(stillCurrent() ? deliveredReply : undefined);
          stopStPreview?.(stillCurrent() ? deliveredReply : undefined);
          stopReadingProgress = stopStPreview = undefined;
          activeRequest = null;
          activePlayScope = null;
          host.userStoppedPlay = false;
          state.isStreaming = false;
          render();
        }
      }
    };
    return needsKeepAlive ? withTurnKeepAlive(`正在执行：${card.title || actionId}`, run) : run();
  }

  function learnFrom(card, text) {
    return openLearning(api, card, text, async () => {
      await memoryLayer2.refreshPersonal();
      state.personalMemories = [...memoryLayer2.state.entries];
      render();
    });
  }
  function handleInput(element) {
    if (element?.id === 'm-edit-msg-body' && state.sheet?.payload?.atEdit && atEditor.current) {
      if (!atEditor.busy && !atEditor.current.confirmation) atEditor.current.text = element.value;
      return true;
    }
    if (element?.matches?.('[data-ws2-hs-field]')) {
      return ws2Ide.handleInput(element, document.getElementById('phone-shell') || document);
    }
    if (element?.id === 'm-memory-search-input' && state.storyMemoryV1?.active && (state.memoryLayer || 'story') === 'story') {
      if (memoryV1SearchTimer) clearTimeout(memoryV1SearchTimer);
      const targetCard = getCard(state.routeStack.at(-1)?.params?.cardId || state.activeCardId);
      memoryV1SearchTimer = setTimeout(() => {
        memoryV1SearchTimer = null;
        if (targetCard && state.storyMemoryV1?.active) {
          void refreshMemoryV1(targetCard, { describeFirst: false, offset: 0, append: false }).then(() => render());
        }
      }, 260);
      return false;
    }
    if (element?.id === 'm-mem-v1-sources-search' && state.storyMemoryV1?.active) {
      state.storyMemoryV1.sourcesQuery = element.value || '';
      return false;
    }
    if (element?.id === 'm-st-wb-comment') {
      updateStWbDraftField(getCard(state.wsCardId), 'comment', element.value);
      return false;
    }
    if (element?.id === 'm-st-wb-content') {
      updateStWbDraftField(getCard(state.wsCardId), 'content', element.value);
      return false;
    }
    if (element?.id === 'm-st-wb-packed-edit-content') {
      const target = getCard(state.wsCardId);
      const ps = target && state.stWbPages?.[target.id];
      const edit = ps?.packed?.contentEdit;
      if (edit && edit.cardId === target.id && !edit.unknownPending && edit.editable && !edit.readOnlyReason) {
        edit.draftContent = element.value;
        if (edit.savedNotice) edit.savedNotice = '';
      }
      return false;
    }
    if (element?.id === 'm-st-wb-enabled') {
      updateStWbDraftField(getCard(state.wsCardId), 'enabled', Boolean(element.checked));
      return false;
    }
    if (element?.hasAttribute?.('data-m-st-wb-key-field')) {
      const kf = element.getAttribute('data-m-st-wb-key-field');
      const ki = Number.parseInt(element.getAttribute('data-m-st-wb-key-index') || '', 10);
      if ((kf === 'keys' || kf === 'secondary_keys') && Number.isInteger(ki) && ki >= 0) {
        updateStWbDraftField(getCard(state.wsCardId), kf, element.value, { keyIndex: ki });
      }
      return false;
    }
    if (element?.matches?.('[data-ws-field], [data-ws-ext], [data-ws-greeting-title], [data-ws-greeting-body], [data-ws-var-val]')) {
      scheduleWorkshopSave(getCard(state.wsCardId), element);
      return false;
    }
    return false;
  }

  async function switchLwBranch(target, targetBranchId) {
    const snap = target ? host.snapshots[target.id] : null;
    const lwScope = buildLwSessionScope(snap);
    if (!target || !lwScope || !targetBranchId || targetBranchId === lwScope.branchId || !api?.play?.switchBranch) return true;
    if (state.isStreaming || isLwChroniclerBusy(snap)) {
      showToast('当前回合仍在生成或场记整理中，请稍候再切换分支。');
      return true;
    }
    const bKey = `${lwScope.workId}::${lwScope.sessionId}::${lwScope.openingId}`;
    const map = (state.lwBranchesByKey ||= {});
    const current = api.play.navigation.capture();
    if (map[bKey]) map[bKey].busy = true;
    if (state.sheet?.type === 'branches') renderSheet();
    try {
      const nextSnap = unwrap(await api.play.switchBranch({
        ...lwScope,
        expectedRevision: getLwExpectedRevision(snap),
        targetBranchId
      }));
      if (!current()) return true;
      if (nextSnap.sessionId !== snap.sessionId || nextSnap.branchId !== targetBranchId || nextSnap.opening?.id !== snap.opening?.id) throw new Error('分支身份不匹配');
      state.playRecoveryBanner = null;
      state.playReauthBanner = null;
      state.sheet = null;
      applySnapshot(target, nextSnap);
      const nextScope = buildLwSessionScope(nextSnap);
      if (nextScope && api?.play?.listBranches) {
        const refreshedList = await api.play.listBranches(nextScope).then(unwrap).catch(() => null);
        if (host.snapshots[target.id] !== nextSnap) return true;
        if (refreshedList) {
          state.lwBranchesByKey[bKey] = {
            loading: false, loaded: true, busy: false, error: '',
            branchId: refreshedList.branchId || nextScope.branchId,
            revision: String(refreshedList.revision ?? getLwExpectedRevision(nextSnap)),
            branches: Array.isArray(refreshedList.branches) ? refreshedList.branches : []
          };
        }
      }
      render();
      showToast(`已切换至分支「${nextSnap?.branchId || targetBranchId}」`);
    } catch (err) {
      if (!current()) return true;
      const verified = await api.play.read(playInput(target)).then(unwrap).catch(() => null);
      if (current() && verified?.sessionId === snap.sessionId && activeCard()?.id === target.id) applySnapshot(target, verified);
      if (map[bKey]) map[bKey].busy = false;
      render();
      showToast(formatLwSessionControlError(err, { actionLabel: '切换分支' }));
    }
    return true;
  }

  async function handleAction(name, element, ev) {
    if (name === 'reload-personas') {
      await reloadPersonas();
      return true;
    }
    if (name === 'toggle-action-choices') {
      if (actionChoices.pending) return true;
      const enabled = await actionChoices.toggle(state.showActionChoices);
      state.showActionChoices = host.prefs.showActionChoices = enabled;
      saveLocalPrefs();
      state.sheet = null;
      render();
      showToast(enabled ? '已开启推荐行动选项' : '已隐藏推荐行动选项');
      return true;
    }
    if (name === 'lw-switch-input') {
      if (!state.isStreaming && !host.trial) { lwInput.rotate(); render(); }
      return true;
    }
    const card = getCard(element?.getAttribute('data-card-id') || state.activeCardId);
    const data = key => element.getAttribute(`data-${key}`);
    if (name === 'play-read-archive' || name === 'play-load-earlier-floors') {
      const snapshot = host.snapshots[card?.id];
      const method = data('read-method') || 'historyPage';
      if (host.trial || !supportsHistory(host, method, snapshot)) return false;
      const resume = async (sessionId, extra = {}) => {
        const open = extra.protocol === 'lwn/v1'
          ? { sessionId, ...(extra.branchId ? { branchId: extra.branchId } : {}), protocol: 'lwn/v1', ...(extra.expectedWorkId ? { expectedWorkId: extra.expectedWorkId } : {}) }
          : { sessionId, intent: 'resume' };
        const route = state.routeStack.at(-1), previous = state.routeStack.at(-2);
        const returning = route?.name === 'card-detail' && route.params.cardId === card.id &&
          previous?.name === 'play-room' && previous.params.cardId === card.id;
        if (!returning && route?.name !== 'play-room') return pushRoute('play-room', { cardId: card.id, open });
        await openCard(card, open);
        if (state.routeStack.at(-1) !== route) return;
        if (returning) state.routeStack.pop();
        state.sheet = null;
        render();
      };
      if (method === 'branchTree') {
        const looksLikeUuid = v => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(v || '').trim());
        const formatFriendlyTime = raw => {
          if (!raw) return '';
          const ms = typeof raw === 'number' ? raw : Date.parse(String(raw));
          if (!Number.isFinite(ms)) return String(raw);
          const diffSec = Math.floor((Date.now() - ms) / 1000);
          if (diffSec >= 0 && diffSec < 60) return '刚刚';
          if (diffSec >= 0 && diffSec < 3600) return `${Math.floor(diffSec / 60)} 分钟前`;
          if (diffSec >= 0 && diffSec < 86400) return `${Math.floor(diffSec / 3600)} 小时前`;
          const d = new Date(ms);
          const hh = String(d.getHours()).padStart(2, '0');
          const mm = String(d.getMinutes()).padStart(2, '0');
          const now = new Date();
          const sameYear = d.getFullYear() === now.getFullYear();
          const mo = String(d.getMonth() + 1).padStart(2, '0');
          const day = String(d.getDate()).padStart(2, '0');
          return sameYear ? `${mo}-${day} ${hh}:${mm}` : `${d.getFullYear()}-${mo}-${day} ${hh}:${mm}`;
        };
        const input = historyInput(snapshot);
        if (!input) return true;
        const expectedToken = branchTreeScopeToken(snapshot, input);
        const sheet = { type: 'archive-branches', title: '存档与分支', payload: { cardId: card.id } };
        archiveBranchSheet = sheet;
        state.archiveBranches = { cardId: card.id, runtimeId: snapshot.runtimeId, protocol: snapshot.protocol || '', scopeToken: expectedToken, loading: true, error: '', rows: [] };
        state.sheet = sheet;
        renderSheet();
        const valid = api.play.navigation?.capture?.() || (() => true);
        const loadArchiveBranches = async () => {
          const reqId = ++archiveBranchTreeSeq;
          const isCurrent = () => {
            if (disposed || !valid() || reqId !== archiveBranchTreeSeq || state.sheet !== sheet) return false;
            const liveSnap = host.snapshots[card.id];
            const liveInput = historyInput(liveSnap);
            return Boolean(liveInput && branchTreeScopeToken(liveSnap, liveInput) === expectedToken);
          };
          try {
            const tree = unwrap(await api.play.branchTree(input));
            if (!isCurrent()) return;
            verifyBranchTreeHeader(input, tree);
            const seen = new Set();
            let rootIdx = 0;
            let branchIdx = 0;
            const isLwnSnapshot = snapshot.protocol === 'lwn/v1';
            const isFormalLw = snapshot.runtimeId === 'cooperative-rp-runtime' && !isLwnSnapshot;
            const existingBySession = isLwnSnapshot ? new Map() : new Map((card.branches || []).map(b => [b.sessionId, b]));
            const rows = [];
            for (const row of Array.isArray(tree?.branches) ? tree.branches : []) {
              const key = JSON.stringify([row.sessionId, row.branchId]);
              if (seen.has(key)) continue;
              seen.add(key);
              const existing = existingBySession.get(row.sessionId);
              const rawName = row.title || row.name || row.label || existing?.name || '';
              const isFork = Boolean(row.parentSessionId || row.parentBranchId);
              const title = rawName && !looksLikeUuid(rawName)
                ? String(rawName)
                : isFork ? `分支 ${++branchIdx}` : (++rootIdx === 1 ? '主线存档' : `主线存档 ${rootIdx}`);
              const turnLabel = row.turnCount != null ? `${row.turnCount} 轮` : '新存档';
              const timeLabel = formatFriendlyTime(row.updatedAt);
              const metaText = timeLabel ? `${turnLabel} · ${timeLabel}` : turnLabel;
              const originParts = [];
              if (row.forkTurn != null) originParts.push(`自第 ${row.forkTurn} 轮分叉`);
              if (row.forkSwipeId != null) originParts.push(`候选 #${row.forkSwipeId + 1}`);
              const isLwnRowMismatch = isLwnSnapshot && (
                row.sessionId !== snapshot.sessionId ||
                row.openingId !== null ||
                !row.branchId
              );
              const isFormalLwRowMismatch = isFormalLw && (
                row.sessionId !== snapshot.sessionId ||
                row.openingId !== (input.openingId ?? null)
              );
              const disabled = Boolean(row.active || isLwnRowMismatch || isFormalLwRowMismatch);
              rows.push({
                key,
                sessionId: row.sessionId,
                branchId: row.branchId,
                openingId: row.openingId,
                active: Boolean(row.active),
                disabled,
                title,
                metaText,
                originText: originParts.join(' · ')
              });
            }
            state.archiveBranches = { cardId: card.id, runtimeId: snapshot.runtimeId, protocol: snapshot.protocol || '', scopeToken: expectedToken, loading: false, error: '', rows };
            state.sheet = sheet;
            renderSheet();
          } catch (error) {
            if (!isCurrent()) return;
            state.archiveBranches = {
              cardId: card.id,
              runtimeId: snapshot.runtimeId,
              protocol: snapshot.protocol || '',
              scopeToken: expectedToken,
              loading: false,
              error: ['REVISION_STALE', 'PLAY_ARCHIVE_RETIRED', 'PLAY_SCOPE_INVALID'].includes(error?.code)
                ? '存档已经变化，请先刷新当前进度。'
                : '暂时无法读取存档与分支，请稍后重试。',
              rows: []
            };
            renderSheet();
          }
        };
        host._reloadArchiveBranches = loadArchiveBranches;
        void loadArchiveBranches();
        return true;
      }
      const expectedReaderToken = snapshot.protocol === 'lwn/v1' ? branchTreeScopeToken(snapshot, historyInput(snapshot)) : '';
      const isSameLwnReader = () => {
        if (snapshot.protocol !== 'lwn/v1') return true;
        const liveSnap = host.snapshots[card.id];
        const liveInput = historyInput(liveSnap);
        return Boolean(expectedReaderToken && liveSnap?.protocol === 'lwn/v1' && liveInput && branchTreeScopeToken(liveSnap, liveInput) === expectedReaderToken);
      };
      openArchiveReader({ play: api.play, snapshot, method, onError: report,
        reload: () => {
          if (snapshot.protocol === 'lwn/v1' && !isSameLwnReader()) {
            showToast('存档已经变化，请先刷新当前进度。');
            return true;
          }
          return resume(snapshot.sessionId, snapshot.protocol === 'lwn/v1' && snapshot.branchId ? { branchId: snapshot.branchId, protocol: 'lwn/v1', expectedWorkId: snapshot.workId } : {});
        },
        async select(row) {
          if (snapshot.protocol === 'lwn/v1') {
            if (!isSameLwnReader()) {
              showToast('存档已经变化，请先刷新存档与分支列表。');
              return true;
            }
            const liveSnap = host.snapshots[card.id];
            if (state.isStreaming || isLwChroniclerBusy(liveSnap)) {
              showToast('当前回合仍在生成或场记整理中，请稍候再切换分支。');
              return true;
            }
            if (row.active || row.sessionId !== liveSnap.sessionId || row.openingId !== null || !row.branchId) return true;
            return resume(row.sessionId, { branchId: row.branchId, protocol: 'lwn/v1', expectedWorkId: liveSnap.workId });
          }
          if (snapshot.runtimeId !== 'cooperative-rp-runtime') return resume(row.sessionId);
          await switchLwBranch(card, row.branchId);
        }
      });
      return true;
    }
    if (name === 'archive-branches-refresh') {
      if (typeof host._reloadArchiveBranches === 'function') await host._reloadArchiveBranches();
      return true;
    }
    if (name === 'archive-branch-switch') {
      const targetCard = getCard(data('card-id') || state.activeCardId);
      const targetSnap = host.snapshots[targetCard?.id];
      const liveInput = historyInput(targetSnap);
      const ab = state.archiveBranches;
      const sheet = state.sheet;
      const sameSheet = Boolean(
        sheet &&
        sheet.type === 'archive-branches' &&
        sheet.payload?.cardId === targetCard?.id &&
        archiveBranchSheet === sheet
      );
      const rowScopeToken = data('scope-token');
      if (!targetCard || !liveInput || !ab || !sameSheet || ab.cardId !== targetCard.id || ab.loading || ab.error ||
          !ab.scopeToken || !rowScopeToken || rowScopeToken !== ab.scopeToken ||
          ab.scopeToken !== branchTreeScopeToken(targetSnap, liveInput)) {
        showToast('存档已经变化，请先刷新存档与分支列表。');
        return true;
      }
      const sessionId = data('session-id');
      const branchId = data('branch-id');
      const row = Array.isArray(ab.rows)
        ? ab.rows.find(r => r && r.sessionId === sessionId && r.branchId === branchId)
        : null;
      if (!row || row.disabled || row.active) {
        showToast('存档已经变化，请先刷新存档与分支列表。');
        return true;
      }
      if (targetSnap?.protocol === 'lwn/v1') {
        if (state.isStreaming || isLwChroniclerBusy(targetSnap)) {
          showToast('当前回合仍在生成或场记整理中，请稍候再切换分支。');
          return true;
        }
        if (row.sessionId !== targetSnap.sessionId || row.openingId !== null || !row.branchId) {
          showToast('存档已经变化，请先刷新存档与分支列表。');
          return true;
        }
        archiveBranchSheet = null;
        state.sheet = null;
        renderSheet();
        const open = { sessionId, branchId, protocol: 'lwn/v1', expectedWorkId: targetSnap.workId };
        const route = state.routeStack.at(-1), previous = state.routeStack.at(-2);
        const returning = route?.name === 'card-detail' && route.params.cardId === targetCard.id &&
          previous?.name === 'play-room' && previous.params.cardId === targetCard.id;
        if (!returning && route?.name !== 'play-room') await pushRoute('play-room', { cardId: targetCard.id, open });
        else {
          await openCard(targetCard, open);
          if (returning) state.routeStack.pop();
          render();
        }
      } else if (targetSnap?.runtimeId === 'cooperative-rp-runtime') {
        archiveBranchSheet = null;
        state.sheet = null;
        renderSheet();
        await switchLwBranch(targetCard, branchId);
      } else if (targetCard && sessionId) {
        archiveBranchSheet = null;
        state.sheet = null;
        renderSheet();
        const open = { sessionId, intent: 'resume' };
        const route = state.routeStack.at(-1), previous = state.routeStack.at(-2);
        const returning = route?.name === 'card-detail' && route.params.cardId === targetCard.id &&
          previous?.name === 'play-room' && previous.params.cardId === targetCard.id;
        if (!returning && route?.name !== 'play-room') await pushRoute('play-room', { cardId: targetCard.id, open });
        else {
          await openCard(targetCard, open);
          if (returning) state.routeStack.pop();
          render();
        }
      }
      return true;
    }
    if (name === 'memory-to-writing') {
      await deriveWritingPreset(api, library => { hydrateWritingLibrary(library); render(); });
      return true;
    }
    if (name === 'ws-open-learn') {
      await learnFrom(card, '');
      return true;
    }
    if (name === 'play-writing-preset') {
      const snapshot = host.snapshots[card.id];
      if (!host.trial && canChooseWritingPreset(host.writingRuntimeIds, snapshot)) {
        state.sheet = null; renderSheet();
        openWritingPresets(api, snapshot, hydrateWritingLibrary);
      }
      return true;
    }
    if (name === 'inspect-play-requests' || name === 'open-at-dry-run') {
      const snap = host.snapshots[card.id];
      const memory = snap?.memoryScope;
      if (memory && !host.trial) {
        state.sheet = null;
        renderSheet();
        openPlayRequestInspector(api, memory, {
          canDiff: host.requestInspectorDiff === true,
          canAtDryRun: Boolean(host.atDryRun === true && snap?.runtimeId === 'agent-tavern'),
          getDryRunSnapshot: () => host.snapshots[card.id],
          ...(name === 'open-at-dry-run' ? { initialTab: 'dry-run', initialText: document.getElementById('m-play-input')?.value || '' } : {})
        });
      }
      return true;
    }
    if (name === 'play-stop') {
      if (host.trial) {
        const id = host.trial.requestId;
        host.trial.stopped = true;
        unwrap(await api.play.cancel({ ...playInput(card), runId: id }));
        const fresh = unwrap(await api.play.read({ ...playInput(card), requestId: id }));
        if (host.trial?.card === card) { applySnapshot(card, fresh); render(); }
        return true;
      }
      const id = activeRequest;
      const snapNow = host.snapshots[card.id];
      const sent = activePlayScope
        ? {
            runtimeId: activePlayScope.runtimeId,
            workId: activePlayScope.workId,
            sessionId: activePlayScope.sessionId,
            ...(activePlayScope.branchId ? { branchId: activePlayScope.branchId } : {}),
            ...(activePlayScope.openingId ? { openingId: activePlayScope.openingId } : {})
          }
        : (snapNow?.protocol === 'lwn/v1' ? lwnScope(snapNow) : playInput(card));
      const pendingMeta = pendingPlayRecovery?.requestId === id ? pendingPlayRecovery : { ...sent, requestId: id, query: true };
      host.userStoppedPlay = true;
      stopReadingProgress?.();
      stopStPreview?.();
      if (lwStageV2.getState().mounted) void lwStageV2.pollEvents();
      const currentNav = typeof api?.play?.navigation?.capture === 'function' ? api.play.navigation.capture() : () => true;
      const verifyStop = (async () => {
        const cancelSnap = await api.play.cancel({ ...sent, ...(id ? { runId: id } : {}) }).then(unwrap).catch(() => null);
        if (activeRequest !== id) return;
        if (host.localCancelRequestId === id ||
            (cancelSnap?.code === 'PLAY_DRAFT_NOT_SENT' && cancelSnap?.saveState === 'not-committed' && cancelSnap?.modelInvoked === false)) {
          host.localCancelRequestId = null;
          if (pendingPlayRecovery?.requestId === id) pendingPlayRecovery = null;
          if (!host.trial) clearPendingPlayClue({ scope: pendingMeta, requestId: id });
          state.playRecoveryBanner = null;
          finishPlayDraftSlot(bindPlayDraftSlot(host.snapshots[card.id]), id, 'not-committed');
          stopReadingProgress = stopStPreview = restoreSentDraft = undefined;
          activeRequest = null;
          activePlayScope = null;
          host.userStoppedPlay = false;
          host.stopVerifyPromise = null;
          state.isStreaming = false;
          render();
          return;
        }
        const fresh = (cancelSnap && cancelSnap.sessionId === sent.sessionId)
          ? cancelSnap
          : await api.play.read(buildPlayReadQuery(sent, id) || { ...sent, ...(id ? { requestId: id } : {}) }).then(unwrap).catch(() => null);
        if (activeRequest !== id) return;
        if (activeCard() === card && card.sessionId === sent.sessionId && fresh?.sessionId === sent.sessionId && (!sent.branchId || !fresh.branchId || fresh.branchId === sent.branchId)) {
          const outcome = reconcilePendingPlay(card, pendingMeta, fresh, 'check');
          if (outcome.status === 'completed') {
            finishPlayDraftSlot(bindPlayDraftSlot(host.snapshots[card.id]), id, 'committed');
            showToast('本轮生成已完成并落楼，已同步最新回复');
          } else if (outcome.status === 'failed') {
            finishPlayDraftSlot(bindPlayDraftSlot(host.snapshots[card.id]), id, outcome.committed ? 'committed' : 'not-committed');
            restoreSentDraft?.(fresh);
            showToast('已中止本次生成');
          } else {
            if (outcome.snapshotApplied || (outcome.recoverInterrupted === true && currentNav())) applySnapshot(card, fresh);
            state.playRecoveryBanner = {
              scope: pendingMeta,
              requestId: id,
              status: outcome.status === 'accepted' ? 'accepted' : 'unknown',
              stage: outcome.stage,
              committed: outcome.committed,
              requiresReview: outcome.requiresReview === true,
              message: outcome.status === 'accepted'
                ? '已请求停止，但后台仍在处理本轮生成，切勿重复发送；请稍候点击「核对原档」'
                : '已请求停止，但尚未确认终态，切勿重复发送；请先点击「核对原档」'
            };
            savePendingPlayClue({ ...pendingMeta, ...state.playRecoveryBanner });
            restoreSentDraft?.(fresh);
            showToast(state.playRecoveryBanner.message);
          }
        } else {
          state.playRecoveryBanner = {
            scope: pendingMeta,
            requestId: id,
            status: 'unknown',
            stage: '',
            committed: false,
            requiresReview: false,
            message: '已请求停止，但未能确认终态，切勿重复发送；请先点击「核对原档」'
          };
          savePendingPlayClue({ ...pendingMeta, ...state.playRecoveryBanner });
          restoreSentDraft?.();
          showToast(state.playRecoveryBanner.message);
        }
        stopReadingProgress = stopStPreview = restoreSentDraft = undefined;
        activeRequest = null;
        activePlayScope = null;
        host.userStoppedPlay = false;
        host.stopVerifyPromise = null;
        state.isStreaming = false;
        render();
      })();
      host.stopVerifyPromise = verifyStop;
      await verifyStop;
      return true;
    }
    if (name === 'play-lwn-failed-draft-dismiss') {
      const snap = host.snapshots[card?.id];
      if (snap?.protocol === 'lwn/v1' && snap.failedDraft?.requestId) {
        state.lwnFailedDraftDismissedKey = `${snap.runtimeId || ''}::${snap.workId || ''}::${snap.sessionId || ''}::${snap.branchId || ''}::${String(snap.revision ?? '')}::${snap.failedDraft.requestId}`;
      }
      render();
      return true;
    }
    if (name === 'play-lwn-failed-draft-restore') {
      const snap = host.snapshots[card?.id];
      const fd = snap?.protocol === 'lwn/v1' && !snap.interruptedRequest && (!snap.generation?.state || snap.generation.state === 'idle')
        ? snap.failedDraft : null;
      if (!card || state.isStreaming || !fd?.requestId || !fd?.text?.trim() || fd.turnNumber !== snap.turnCount) return true;
      const keyNow = draftKey(snap, card.id);
      const inputNow = document.getElementById('m-play-input');
      const existingText = String(inputNow ? inputNow.value : (state.playDraftByCard?.[keyNow] || '')).trim();
      if (existingText) {
        showToast('输入框已有新内容，未覆盖；请先清空或保存当前草稿后再取回失败原稿');
        return true;
      }
      if (state.lwnFailedDraftRestoring) return true;
      const lwn = lwnScope(snap);
      const expectedRevision = String(snap.revision ?? '');
      const expectedTurnCount = snap.turnCount;
      const reqId = fd.requestId;
      const current = api.play.navigation.capture();
      state.lwnFailedDraftRestoring = true;
      try {
        const fresh = unwrap(await api.play.read({ ...lwn, requestId: reqId }));
        const curSnap = host.snapshots[card.id];
        if (!current() || activeCard() !== card || !sameExactPlayScope(lwn, curSnap)) return true;
        const validFresh = fresh
          && fresh.protocol === 'lwn/v1'
          && sameExactPlayScope(lwn, fresh)
          && !fresh.interruptedRequest
          && String(fresh.revision ?? '') === expectedRevision
          && fresh.turnCount === expectedTurnCount
          && fresh.requestOutcome?.state === 'terminal'
          && fresh.requestOutcome?.outcome === 'failed'
          && fresh.requestEvidence?.committed !== true
          && fresh.failedDraft?.requestId === reqId
          && typeof fresh.failedDraft?.text === 'string'
          && fresh.failedDraft.text.trim().length > 0
          && fresh.failedDraft.turnNumber === expectedTurnCount;
        if (!validFresh) {
          if (fresh && sameExactPlayScope(lwn, fresh)) applySnapshot(card, fresh);
          else state.lwnFailedDraftDismissedKey = `${lwn.runtimeId}::${lwn.workId}::${lwn.sessionId}::${lwn.branchId}::${expectedRevision}::${reqId}`;
          render();
          showToast('该条失败原稿已过期或当前分支已变化，未修改输入框');
          return true;
        }
        const liveInput = document.getElementById('m-play-input');
        const liveDraft = String(liveInput ? liveInput.value : (state.playDraftByCard?.[draftKey(curSnap, card.id)] || '')).trim();
        if (liveDraft) {
          showToast('输入框已有新内容，未覆盖；请先清空或保存当前草稿后再取回失败原稿');
          return true;
        }
        const restoredText = fresh.failedDraft.text;
        const nextSlot = bindPlayDraftSlot(curSnap);
        if (nextSlot && !nextSlot.read().text.trim()) nextSlot.edit(restoredText);
        const dKey = draftKey(curSnap, card.id);
        state.playDraftByCard = { ...(state.playDraftByCard || {}), [dKey]: restoredText };
        state.lwnFailedDraftDismissedKey = `${lwn.runtimeId}::${lwn.workId}::${lwn.sessionId}::${lwn.branchId}::${expectedRevision}::${reqId}`;
        render();
        const afterInput = document.getElementById('m-play-input');
        if (afterInput) {
          afterInput.value = restoredText;
          if (afterInput.style && typeof afterInput.scrollHeight === 'number') {
            afterInput.style.height = 'auto';
            afterInput.style.height = `${Math.min(afterInput.scrollHeight, 96)}px`;
          }
        }
        showToast('已手动取回上次失败输入（未自动发送，请确认后手动发送）');
      } catch (error) {
        if (!current() || activeCard() !== card || !sameExactPlayScope(lwn, host.snapshots[card.id])) return true;
        showToast(error?.message || '核对失败原稿时出错，请稍后再试');
      } finally {
        state.lwnFailedDraftRestoring = false;
      }
      return true;
    }
    if (name === 'play-lwn-recovery-check') {
      const snap = host.snapshots[card.id];
      if (!card || snap?.protocol !== 'lwn/v1' || !snap.interruptedRequest) return true;
      const lwn = lwnScope(snap);
      const reqId = snap.interruptedRequest.requestId;
      const targetSlot = bindPlayDraftSlot(snap);
      const current = api.play.navigation.capture();
      const fresh = unwrap(await api.play.read({ ...lwn, requestId: reqId }));
      const curSnap = host.snapshots[card.id];
      const curSlot = bindPlayDraftSlot(curSnap);
      if (!current() || activeCard() !== card || !sameExactPlayScope(lwn, curSnap) ||
          (targetSlot && curSlot !== targetSlot) ||
          (curSlot?.read()?.pending && curSlot.read().pending.requestId !== reqId) ||
          !fresh || !sameExactPlayScope(lwn, fresh)) {
        return true;
      }
      const outcome = interpretPlayRecoveryOutcome({
        pending: { ...lwn, requestId: reqId, query: true },
        snapshot: fresh,
        mode: 'check'
      });
      if (outcome.status === 'completed') {
        clearPendingPlayClue({ scope: lwn, requestId: reqId });
        finishPlayDraftSlot(targetSlot, reqId, 'committed');
        if (pendingPlayRecovery?.requestId === reqId) pendingPlayRecovery = null;
        if (state.playRecoveryBanner?.requestId === reqId) state.playRecoveryBanner = null;
        if (outcome.snapshotApplied) applySnapshot(card, fresh);
        render();
        showToast(outcome.message || '这次输入已保存，可以继续。');
      } else if (outcome.status === 'failed') {
        clearPendingPlayClue({ scope: lwn, requestId: reqId });
        finishPlayDraftSlot(targetSlot, reqId, outcome.committed ? 'committed' : 'not-committed');
        if (pendingPlayRecovery?.requestId === reqId) pendingPlayRecovery = null;
        if (state.playRecoveryBanner?.requestId === reqId) state.playRecoveryBanner = null;
        if (outcome.snapshotApplied || !fresh.interruptedRequest) applySnapshot(card, fresh);
        render();
        showToast(outcome.message || '已刷新原档状态');
      } else {
        if (outcome.snapshotApplied || (outcome.recoverInterrupted === true && !state.isStreaming)) applySnapshot(card, fresh);
        render();
        showToast(outcome.message || '原请求状态仍未确认（unknown），原分支已保留；如需继续请确认新建恢复分支');
      }
      return true;
    }
    if (name === 'play-lwn-recovery-fork') {
      const snap = host.snapshots[card.id];
      if (!card || state.isStreaming || snap?.protocol !== 'lwn/v1' || !snap.interruptedRequest) return true;
      const forkPayload = lwnRecoveryFork(snap);
      const draftText = snap.interruptedRequest.text;
      const originScope = lwnScope(snap);
      const current = api.play.navigation.capture();
      try {
        const recovered = unwrap(await api.play.fork(forkPayload));
        if (!current() || activeCard() !== card || !sameExactPlayScope(originScope, host.snapshots[card.id])) return true;
        if (pendingPlayRecovery?.requestId === forkPayload.interruptedRequestId && sameExactPlayScope(originScope, pendingPlayRecovery)) {
          pendingPlayRecovery = null;
        }
        state.playRecoveryBanner = null;
        state.playReauthBanner = null;
        applySnapshot(card, recovered);
        const nextSlot = bindPlayDraftSlot(recovered);
        if (nextSlot) {
          if (draftText && !nextSlot.read().text) nextSlot.edit(draftText);
          const restoredText = nextSlot.read().text;
          render();
          const inputEl = document.getElementById('m-play-input');
          if (inputEl) {
            inputEl.value = restoredText;
            if (inputEl.style && typeof inputEl.scrollHeight === 'number') {
              inputEl.style.height = 'auto';
              inputEl.style.height = `${Math.min(inputEl.scrollHeight, 96)}px`;
            }
          }
        } else {
          const nextKey = draftKey(recovered, card.id);
          if (draftText && !state.playDraftByCard?.[nextKey]) {
            state.playDraftByCard = { ...(state.playDraftByCard || {}), [nextKey]: draftText };
          }
          render();
          const inputEl = document.getElementById('m-play-input');
          const fallbackText = state.playDraftByCard?.[nextKey] ?? '';
          if (inputEl && fallbackText) inputEl.value = fallbackText;
        }
        showToast('已在新分支恢复原输入草稿（原分支已保留，不会自动发送）');
      } catch (err) {
        if (!current() || activeCard() !== card || !sameExactPlayScope(originScope, host.snapshots[card.id])) return true;
        const refreshed = await api.play.read(originScope).then(unwrap).catch(() => null);
        if (current() && refreshed && sameExactPlayScope(originScope, host.snapshots[card.id]) && sameExactPlayScope(originScope, refreshed)) {
          applySnapshot(card, refreshed);
          render();
        }
        throw err;
      }
      return true;
    }
    if (name === 'play-at-stage-review') {
      const play = atMessagePorts.snapshot();
      if (!play || state.isStreaming || host.atRetry || atEditor.current || atEditor.busy) return true;
      try {
        const result = await host.atStageReview.check(data('request-id'), data('confirm') === 'true');
        if (!result || play !== atMessagePorts.snapshot() || activeCard() !== card) return true;
        applySnapshot(card, result.fresh);
        render();
        showToast(result.message);
      } catch (error) {
        if (play === atMessagePorts.snapshot()) showToast(error?.message || '暂时无法核对，请稍后再试。');
      }
      return true;
    }
    if (name === 'play-st-interrupted-dismiss') {
      const curState = state.stInterruptedState;
      const check = canExecuteStInterruptedAction({
        action: 'dismiss',
        curState,
        liveSnapshot: card ? host.snapshots[card.id] : null,
        inPlayView: state.routeStack.at(-1)?.name === 'play-room',
        isTrial: Boolean(host.trial),
        isStreaming: Boolean(state.isStreaming),
        buttonKey: element?.getAttribute?.('data-st-interrupted-key') || '',
        buttonRequestId: element?.getAttribute?.('data-st-interrupted-request-id') || ''
      });
      if (!check.allowed) return true;
      curState.dismissedKey = curState.hint.key;
      render();
      return true;
    }
    if (name === 'play-st-interrupted-inspect') {
      const curState = state.stInterruptedState;
      const hint = curState?.hint;
      const check = canExecuteStInterruptedAction({
        action: 'inspect',
        curState,
        liveSnapshot: card ? host.snapshots[card.id] : null,
        inPlayView: state.routeStack.at(-1)?.name === 'play-room',
        isTrial: Boolean(host.trial),
        isStreaming: Boolean(state.isStreaming),
        buttonKey: element?.getAttribute?.('data-st-interrupted-key') || '',
        buttonRequestId: element?.getAttribute?.('data-st-interrupted-request-id') || ''
      });
      if (!card || !hint || !check.allowed) return true;
      const seq = ++stInterruptedSeq;
      const currentNav = typeof api?.play?.navigation?.capture === 'function' ? api.play.navigation.capture() : () => true;
      curState.loading = true;
      curState.confirmOverwriteSnapshot = null;
      render();
      try {
        const fresh = unwrap(await api.play.read({
          runtimeId: hint.scope.runtimeId,
          workId: hint.scope.workId,
          sessionId: hint.scope.sessionId,
          branchId: hint.scope.branchId,
          requestId: hint.requestId
        }));
        if (seq !== stInterruptedSeq || state.routeStack.at(-1)?.name !== 'play-room' || !currentNav() || host.trial ||
            activeCard() !== card || state.stInterruptedState?.hint?.key !== hint.key ||
            !sameExactStInterruptedScope(hint.scope, host.snapshots[card.id])) {
          return true;
        }
        const interpreted = interpretStInterruptedInspection({
          expectedScope: hint.scope,
          expectedRequestId: hint.requestId,
          response: fresh
        });
        if (!interpreted.valid) {
          curState.loading = false;
          curState.inspection = null;
          curState.inspectionHintKey = null;
          curState.inspectionRequestId = null;
          curState.inspectedNavCheck = null;
          curState.confirmOverwriteSnapshot = null;
          render();
          showToast('核对结果与当前存档或请求号不匹配，已忽略');
          return true;
        }
        if (interpreted.status === 'completed') {
          state.stInterruptedState = null;
          applySnapshot(card, fresh);
          render();
          showToast(interpreted.message);
          return true;
        }
        curState.loading = false;
        curState.inspection = interpreted;
        curState.inspectionHintKey = hint.key;
        curState.inspectionRequestId = hint.requestId;
        curState.inspectedNavCheck = currentNav;
        curState.confirmOverwriteSnapshot = null;
        render();
        showToast(interpreted.message);
      } catch (error) {
        if (seq !== stInterruptedSeq || !currentNav() || state.stInterruptedState !== curState) return true;
        curState.loading = false;
        render();
        showToast(playerError(error) || '暂无法读取中断记录，请稍后再试');
      }
      return true;
    }
    if (name === 'play-st-interrupted-restore-draft' || name === 'play-st-interrupted-restore-draft-force') {
      const curState = state.stInterruptedState;
      const check = canExecuteStInterruptedAction({
        action: 'restore',
        curState,
        liveSnapshot: card ? host.snapshots[card.id] : null,
        inPlayView: state.routeStack.at(-1)?.name === 'play-room',
        isTrial: Boolean(host.trial),
        isStreaming: Boolean(state.isStreaming),
        navCurrent: typeof curState?.inspectedNavCheck === 'function' ? curState.inspectedNavCheck() : true,
        buttonKey: element?.getAttribute?.('data-st-interrupted-key') || '',
        buttonRequestId: element?.getAttribute?.('data-st-interrupted-request-id') || ''
      });
      if (!card || !curState || !check.allowed) return true;
      const ir = curState.inspection.interruptedReply;
      const forceOverwrite = name === 'play-st-interrupted-restore-draft-force';
      const curSnap = host.snapshots[card.id];
      const inputNow = document.getElementById('m-play-input');
      const dKey = draftKey(curSnap, card.id);
      const currentComposerValue = inputNow ? inputNow.value : (state.playDraftByCard?.[dKey] || '');
      const res = resolveStDraftRestore({
        currentComposerValue,
        draftText: ir.draft,
        hasAttachments: ir.hasAttachments,
        forceOverwrite,
        expectedOverwriteValue: curState.confirmOverwriteSnapshot ?? null
      });
      if (!res.applied) {
        if (res.blockedByExistingDraft) {
          curState.confirmOverwriteSnapshot = res.expectedOverwriteValue ?? currentComposerValue;
          render();
        }
        showToast(res.message);
        return true;
      }
      const nextSlot = bindPlayDraftSlot(curSnap);
      if (nextSlot) nextSlot.edit(res.nextValue);
      state.playDraftByCard = { ...(state.playDraftByCard || {}), [dKey]: res.nextValue };
      curState.confirmOverwriteSnapshot = null;
      render();
      const afterInput = document.getElementById('m-play-input');
      if (afterInput) {
        afterInput.value = res.nextValue;
        if (afterInput.style && typeof afterInput.scrollHeight === 'number') {
          afterInput.style.height = 'auto';
          afterInput.style.height = `${Math.min(afterInput.scrollHeight, 96)}px`;
        }
      }
      showToast(res.message);
      return true;
    }
    if (name === 'play-recovery-check') {
      const banner = state.playRecoveryBanner;
      const targetSnap = host.snapshots[card.id];
      const targetScope = normalizeRecoveryScope(banner?.scope);
      if (!targetScope || !banner?.requestId || !sameExactPlayScope(targetScope, targetSnap)) {
        state.playRecoveryBanner = null;
        render();
        return true;
      }
      const targetSlot = bindPlayDraftSlot(targetSnap);
      const targetReqId = banner.requestId;
      const currentNav = typeof api?.play?.navigation?.capture === 'function' ? api.play.navigation.capture() : () => true;
      const fresh = await api.play.read(buildPlayReadQuery(targetScope, targetReqId)).then(unwrap).catch(() => null);
      const curSnap = host.snapshots[card.id];
      const curSlot = bindPlayDraftSlot(curSnap);
      if (!fresh || !currentNav() || activeCard() !== card || state.playRecoveryBanner !== banner ||
          !sameExactPlayScope(targetScope, curSnap) ||
          (targetSlot && curSlot !== targetSlot) ||
          (curSlot?.read()?.pending && curSlot.read().pending.requestId !== targetReqId) ||
          !sameExactPlayScope(targetScope, fresh)) {
        return true;
      }
      const outcome = reconcilePendingPlay(card, { ...targetScope, hostPending: banner.scope.hostPending, requestId: targetReqId, query: true }, fresh, 'check');
      if (outcome.status === 'accepted') {
        state.playRecoveryBanner = { ...banner, status: 'accepted', stage: outcome.stage, committed: outcome.committed, requiresReview: false, message: outcome.message };
        savePendingPlayClue({ ...targetScope, requestId: targetReqId, status: 'accepted', stage: outcome.stage, committed: outcome.committed, requiresReview: false, message: outcome.message });
        render();
        showToast(outcome.message || '后台仍在处理中，切勿重复发送');
        return true;
      }
      if (outcome.status === 'unknown') {
        if (outcome.snapshotApplied || outcome.requiresReview || (outcome.recoverInterrupted === true && !state.isStreaming)) applySnapshot(card, fresh);
        state.playRecoveryBanner = { ...banner, status: 'unknown', stage: outcome.stage, committed: outcome.committed, requiresReview: outcome.requiresReview, message: outcome.message };
        savePendingPlayClue({ ...targetScope, requestId: targetReqId, status: 'unknown', stage: outcome.stage, committed: outcome.committed, requiresReview: outcome.requiresReview, message: outcome.message });
        render();
        showToast(outcome.requiresReview ? '已刷新原档，请核对后点击「已核对，解除发送锁」' : (outcome.message || '状态仍未确认，已保留草稿与核对入口'));
        return true;
      }
      clearPendingPlayClue({ scope: targetScope, requestId: targetReqId });
      finishPlayDraftSlot(targetSlot, targetReqId, (outcome.status === 'completed' || outcome.committed) ? 'committed' : 'not-committed');
      state.playRecoveryBanner = null;
      render();
      showToast(outcome.message || (outcome.status === 'completed' ? '已同步本轮最新回复' : '已核对并刷新原档状态'));
      return true;
    }
    if (name === 'play-recovery-acknowledge') {
      const banner = state.playRecoveryBanner;
      const targetSnap = host.snapshots[card.id];
      const targetScope = normalizeRecoveryScope(banner?.scope);
      if (!targetScope || !banner?.requestId || !sameExactPlayScope(targetScope, targetSnap)) return true;
      const targetSlot = bindPlayDraftSlot(targetSnap);
      const targetReqId = banner.requestId;
      const latest = unwrap(await api.play.read(buildPlayReadQuery(targetScope, targetReqId)));
      const curSnap1 = host.snapshots[card.id];
      const curSlot1 = bindPlayDraftSlot(curSnap1);
      if (activeCard() !== card || state.playRecoveryBanner !== banner ||
          !sameExactPlayScope(targetScope, curSnap1) || (targetSlot && curSlot1 !== targetSlot) ||
          !latest || !sameExactPlayScope(targetScope, latest)) return true;
      if (!canAcknowledgeRecovery(banner, latest, targetSnap)) throw new Error('请重新核对原档与待确认的请求。');
      const expectedRevision = latest.revision;
      const branchId = resolveRecoveryBranchId(latest, targetScope.branchId);
      const ackSnap = unwrap(await api.play.action({
        runtimeId: targetScope.runtimeId,
        workId: targetScope.workId,
        sessionId: targetScope.sessionId,
        ...(branchId ? { branchId } : {}),
        actionId: 'request:acknowledge',
        payload: { requestId: targetReqId, expectedRevision, confirmed: true }
      }));
      const curSnap2 = host.snapshots[card.id];
      const curSlot2 = bindPlayDraftSlot(curSnap2);
      if (activeCard() !== card || state.playRecoveryBanner !== banner ||
          !sameExactPlayScope(targetScope, curSnap2) || (targetSlot && curSlot2 !== targetSlot)) return true;
      clearPendingPlayClue({ scope: targetScope, requestId: targetReqId });
      finishPlayDraftSlot(targetSlot, targetReqId, (latest?.requestOutcome?.outcome === 'completed' || banner.committed) ? 'committed' : 'not-committed');
      if (pendingPlayRecovery?.requestId === targetReqId) pendingPlayRecovery = null;
      state.playRecoveryBanner = null;
      if (ackSnap && sameExactPlayScope(targetScope, ackSnap)) applySnapshot(card, ackSnap);
      render();
      showToast('已确认核对原档并解除发送锁，现在可发送新消息');
      return true;
    }
    if (name === 'play-recovery-cancel') {
      const banner = state.playRecoveryBanner;
      if (!banner?.scope) return true;
      await api.play.cancel({
        runtimeId: banner.scope.runtimeId,
        workId: banner.scope.workId,
        sessionId: banner.scope.sessionId,
        ...(banner.scope.branchId ? { branchId: banner.scope.branchId } : {}),
        ...(banner.scope.openingId ? { openingId: banner.scope.openingId } : {}),
        runId: banner.requestId
      }).catch(() => {});
      showToast('已发送停止请求，请稍候点击「核对原档」确认');
      return true;
    }
    if (name === 'play-recovery-reopen') {
      const banner = state.playRecoveryBanner;
      state.playRecoveryBanner = null;
      await pushRoute('play-room', { cardId: card.id, open: { sessionId: banner?.scope?.sessionId || card.sessionId, intent: 'resume', activate: true } });
      return true;
    }
    if (name === 'play-draft-copy') {
      const slot = bindPlayDraftSlot(host.snapshots[card.id]);
      const reqId = data('request-id') || '';
      const kind = data('draft-kind') || '';
      const st = slot?.read();
      const targetText = kind === 'pending'
        ? (st?.pending?.requestId === reqId ? st.pending.text : '')
        : (st?.returned?.find(r => r.requestId === reqId)?.text || '');
      if (targetText) {
        void navigator.clipboard?.writeText(targetText).then(() => showToast('已复制原稿')).catch(() => showToast('复制失败，请手动选择文字'));
      }
      return true;
    }
    if (name === 'play-draft-restore') {
      const slot = bindPlayDraftSlot(host.snapshots[card.id]);
      const reqId = data('request-id') || '';
      if (!slot || !reqId) return true;
      if (!slot.restore(reqId)) {
        showToast('请先清空或复制当前输入框内容，再取回原稿');
        return true;
      }
      const inp = document.getElementById('m-play-input');
      if (inp) {
        inp.value = slot.read().text;
        inp.style.height = 'auto';
        inp.style.height = `${Math.min(inp.scrollHeight, 96)}px`;
        inp.focus();
      }
      render();
      showToast('已取回原稿到输入框，尚未发送');
      return true;
    }
    if (name === 'play-draft-discard') {
      const slot = bindPlayDraftSlot(host.snapshots[card.id]);
      const reqId = data('request-id') || '';
      if (slot && reqId && slot.discard(reqId)) {
        render();
        showToast('已放弃该份未送达原稿');
      }
      return true;
    }
    if (name === 'play-draft-check-pending') {
      const snap = host.snapshots[card.id];
      const slot = bindPlayDraftSlot(snap);
      const pending = slot?.read()?.pending;
      if (!snap || !slot || !pending) { render(); return true; }
      const checkScope = normalizeRecoveryScope({
        runtimeId: snap.runtimeId || card.runtimeId,
        workId: snap.workId || card.workId,
        sessionId: snap.sessionId || card.sessionId,
        branchId: resolveRecoveryBranchId(snap, card.branchId || null),
        ...(snap.runtimeId === 'cooperative-rp-runtime' && snap.opening?.id ? { openingId: snap.opening.id } : {})
      });
      if (!checkScope) { render(); return true; }
      const targetReqId = pending.requestId;
      const currentNav = typeof api?.play?.navigation?.capture === 'function' ? api.play.navigation.capture() : () => true;
      const fresh = await api.play.read(buildPlayReadQuery(checkScope, targetReqId)).then(unwrap).catch(() => null);
      const curSnap = host.snapshots[card.id];
      const curSlot = bindPlayDraftSlot(curSnap);
      if (!fresh || !currentNav() || activeCard() !== card ||
          !sameExactPlayScope(checkScope, curSnap) ||
          curSlot !== slot ||
          slot.read().pending?.requestId !== targetReqId ||
          !sameExactPlayScope(checkScope, fresh)) {
        return true;
      }
      const outcome = reconcilePendingPlay(card, { ...checkScope, requestId: targetReqId, query: true }, fresh, 'check');
      if (outcome.status === 'completed') {
        finishPlayDraftSlot(slot, targetReqId, 'committed');
        render();
        showToast(outcome.message || '已同步本轮最新回复');
      } else if (outcome.status === 'failed' || outcome.status === 'reviewed') {
        finishPlayDraftSlot(slot, targetReqId, outcome.committed ? 'committed' : 'not-committed');
        render();
        showToast(outcome.message || (outcome.committed ? '正文已保存，请补算缺失阶段' : '已确认上一条未送达，原稿已保留'));
      } else {
        if (outcome.status === 'unknown' && (outcome.snapshotApplied || (outcome.recoverInterrupted === true && !state.isStreaming))) applySnapshot(card, fresh);
        state.playRecoveryBanner = { scope: checkScope, requestId: targetReqId, status: outcome.status === 'accepted' ? 'accepted' : 'unknown', stage: outcome.stage, committed: outcome.committed, requiresReview: outcome.requiresReview === true, message: outcome.message };
        savePendingPlayClue({ ...checkScope, requestId: targetReqId, status: state.playRecoveryBanner.status, stage: outcome.stage, committed: outcome.committed, requiresReview: outcome.requiresReview === true, message: outcome.message });
        render();
        showToast(outcome.status === 'accepted'
          ? (outcome.message || '后台仍在处理中，切勿重复发送')
          : (outcome.requiresReview ? '已刷新原档，请核对后点击「已核对，解除发送锁」' : (outcome.message || '状态仍未确认，已保留原稿与核对入口')));
      }
      return true;
    }
    if (name === 'play-recovery-dismiss') {
      const banner = state.playRecoveryBanner;
      const snap = host.snapshots[card?.id];
      if (banner?.scope?.hostPending || (snap?.protocol === 'lwn/v1' && banner?.scope && sameExactPlayScope(banner.scope, snap))) {
        showToast('当前仍有待核对的发送请求，请先核对原档或重开此档，暂不可直接重发');
        return true;
      }
      if (banner?.scope) clearPendingPlayClue({ scope: banner.scope, requestId: banner.requestId });
      if (pendingPlayRecovery?.requestId === banner?.requestId) pendingPlayRecovery = null;
      state.playRecoveryBanner = null;
      render();
      showToast('已确认解除拦截，现在可以重新发送');
      return true;
    }
    if (name === 'play-lw-resume-recovery') {
      const rec = host.snapshots[card.id]?.lwRecovery || card.lwRecovery;
      const recId = data('recovery-id') || rec?.id;
      if (!recId) return true;
      const inputEl = document.getElementById('m-play-input');
      const text = typeof rec?.text === 'string' && rec.text.trim() ? rec.text.trim() : (inputEl ? inputEl.value.trim() : '');
      await sendPlayMessage(text, false, { lwRecoveryId: recId });
      return true;
    }
    if (name === 'delete-play-card') { await api.library.removeWork({ ...scope(card), keepSaves: true }); await refreshLibrary(); render(); return true; }
    if (name === 'play-batch-delete') {
      const ids = (state.playBatchIds || []).slice();
      if (!ids.length) return true;
      for (const cid of ids) {
        const target = getCard(cid);
        if (target?.workId) await api.library.removeWork({ ...scope(target), keepSaves: true });
      }
      state.playBatchMode = null;
      state.playBatchIds = [];
      await refreshLibrary();
      render();
      showToast(`已移除 ${ids.length} 部作品`);
      return true;
    }
    if (name === 'create-collection') {
      const result = unwrap(await api.library.saveGroup({ id: `mobile-${Date.now()}`, name: field('m-new-col-input').trim(), expectedRevision: host.groupsRevision }));
      host.groupsRevision = result.revision; await refreshLibrary(); render(); return true;
    }
    if (name === 'delete-collection') { await api.library.deleteGroup({ groupId: data('col-id'), expectedRevision: host.groupsRevision }); await refreshLibrary(); render(); return true; }
    if (name === 'save-edit-collection') {
      const groupId = state.editingCollectionId;
      const collection = state.collections.find(group => group.id === groupId);
      const expectedRevision = state.editingCollectionRevision;
      if (expectedRevision == null || collection?.membershipRevision !== expectedRevision) {
        throw new Error('分组成员已变化或尚未读全，请取消编辑并重新读取。');
      }
      const cards = new Map(state.cards.map(item => [item.id, item]));
      const works = state.editingCollectionCardIds.map(id => {
        const member = cards.get(id);
        if (!member) throw new Error('所选作品已不在当前作品库，请重新读取。');
        return scope(member);
      });
      unwrap(await api.library.setGroupWorks({ groupId, works, expectedRevision }));
      state.editingCollectionId = null;
      state.editingCollectionRevision = null;
      state.editingCollectionCardIds = [];
      await refreshLibrary(); render(); return true;
    }
    if (name === 'lw-stage-open-input') {
      state.lwStageComposerRevealed = true;
      syncMobileStageComposerMode();
      document.getElementById('m-play-input')?.focus();
      return true;
    }
    if (name === 'lw-stage-toggle-reading' || name === 'lw-stage-return-stage') {
      state.lwStageFallbackReading = name === 'lw-stage-return-stage' ? false : !state.lwStageFallbackReading;
      if (state.lwStageFallbackReading) void lwStageV2.unmount();
      render();
      showToast(state.lwStageFallbackReading ? '已切回原生阅读视图' : '已返回作品舞台视图');
      return true;
    }
    if (name === 'lw-stage-back-works') {
      state.lwStageFallbackReading = false;
      void lwStageV2.unmount();
      if (state.routeStack.length > 1) state.routeStack.pop();
      render();
      return true;
    }
    if (name === 'trigger-lw-package-import') {
      if (host.importing) return true;
      if (!api.lwPackage?.inspectPackage) {
        showToast('当前版本尚未启用 LW 作品包导入通道');
        return true;
      }
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.png,.rphpack';
      input.onchange = async () => {
        const file = input.files?.[0];
        if (!file || disposed || host.importing) return;
        host.importing = true;
        try {
          const staged = await api.lwPackage.inspectPackage(file);
          if (disposed) return;
          const inspect = staged?.inspect || staged;
          const preview = await extractLwPackagePreviewMetadata(file, { inspect }).catch(() => null);
          if (disposed) return;
          state.sheet = {
            type: 'lw-package-confirm',
            title: '确认安装 LW 作品包',
            payload: {
              file,
              fileName: file.name,
              stageId: staged?.stageId,
              inspect,
              title: preview?.title || file.name.replace(/\.[^.]+$/, ''),
              author: preview?.author || 'Living-World 作品',
              synopsis: preview?.synopsis || '',
              tags: preview?.tags || [],
              openings: preview?.openings || [],
              coverUrl: preview?.coverUrl || '',
              summary: formatPackageInspectSummary(inspect)
            }
          };
          renderSheet();
        } catch (error) {
          report(error);
        } finally {
          host.importing = false;
        }
      };
      input.click();
      return true;
    }
    if (name === 'confirm-lw-package-install') {
      const payload = state.sheet?.payload;
      if (!payload?.stageId || host.importing) return true;
      host.importing = true;
      try {
        const expectedRevision = payload.inspect?.packageRevision || payload.packageRevision;
        const installed = await api.lwPackage.installPackage({ stageId: payload.stageId, expectedRevision });
        await cacheLwPackageCover(installed.workId, payload.file || payload.coverUrl).catch(() => {});
        await refreshLibrary();
        if (disposed) return true;
        const importedId = `cooperative-rp-runtime::${installed.workId}`;
        const importedCard = state.cards.find(item => item.id === importedId);
        state.sheet = importedCard
          ? { type: 'import-complete', title: '作品包安装完成', payload: { cardId: importedId, receipt: { ...installed, runtimeId: 'cooperative-rp-runtime' } } }
          : null;
        render();
        if (!importedCard) showToast(`《${installed.title || 'LW 作品包'}》已安装`);
      } catch (error) {
        report(error);
      } finally {
        host.importing = false;
      }
      return true;
    }
    if (name === 'retry-card-preflight') {
      const sheet = state.sheet;
      if (sheet?.type !== 'card-import-preflight' || host.importing || sheet.payload.receipt) return true;
      const targetFile = sheet.payload.file;
      host.importing = true;
      sheet.payload.retrying = true;
      renderSheet();
      try {
        const result = await inspectDirectPlay(api, targetFile);
        if (state.sheet === sheet && sheet.payload.file === targetFile && !disposed) {
          clearAtAuthorStateConfirmation(sheet.payload);
          mergeMobilePreflightRetry(sheet.payload, result);
          sheet.payload.selectedRuntime ||= result.recommendation?.runtimeId || '';
          renderSheet();
        }
      } finally {
        host.importing = false;
        if (sheet?.payload) sheet.payload.retrying = false;
        if (state.sheet === sheet && !disposed) renderSheet();
      }
      return true;
    }
    if (name === 'preflight-select-engine') {
      if (!host.importing && state.sheet?.type === 'card-import-preflight' && !state.sheet.payload.receipt && !state.sheet.payload.remoteLocked && ['agent-tavern', 'sillytavern'].includes(data('runtime'))) {
        const nextRuntime = data('runtime') === 'agent-tavern' ? 'agent-tavern' : 'sillytavern';
        if (state.sheet.payload.selectedRuntime !== nextRuntime) {
          clearAtAuthorStateConfirmation(state.sheet.payload);
        }
        if (nextRuntime !== 'sillytavern' && state.sheet.payload.stWorldbookFile !== undefined) {
          delete state.sheet.payload.stWorldbookFile;
          showToast('已切换引擎，已自动移除外挂世界书');
        }
        state.sheet.payload.selectedRuntime = nextRuntime;
        renderSheet();
      }
      return true;
    }
    if (name === 'preflight-toggle-at-author-state') {
      const payload = state.sheet?.payload;
      if (!host.importing && state.sheet?.type === 'card-import-preflight' && payload && !payload.receipt && !payload.remoteLocked) {
        const nextEnabled = typeof element?.checked === 'boolean'
          ? element.checked
          : payload.atAuthorStateConfirmation !== payload.preflight?.atAuthorState;
        applyAtAuthorStateSelection(payload, { runtimeId: payload.selectedRuntime, enabled: nextEnabled });
        renderSheet();
      }
      return true;
    }
    if (name === 'preflight-pick-worldbook') {
      const payload = state.sheet?.payload;
      if (host.importing || state.sheet?.type !== 'card-import-preflight' || !payload || payload.receipt || payload.remoteLocked) return true;
      const actualFile = payload.file || payload.rawFile || null;
      const isJsonCard = /\.json$/i.test(actualFile?.name || payload.fileName || '');
      if (payload.selectedRuntime !== 'sillytavern' || !isJsonCard) return true;
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.json,application/json';
      input.onchange = () => {
        const file = input.files?.[0];
        if (!file || disposed || state.sheet?.payload !== payload || host.importing || payload.receipt || payload.remoteLocked) return;
        if (!/\.json$/i.test(file.name || '')) {
          showToast('请选择 .json 格式的世界书文件');
          return;
        }
        payload.stWorldbookFile = file;
        clearAtAuthorStateConfirmation(payload);
        renderSheet();
      };
      input.click();
      return true;
    }
    if (name === 'preflight-clear-worldbook') {
      const payload = state.sheet?.payload;
      if (host.importing || state.sheet?.type !== 'card-import-preflight' || !payload || payload.receipt || payload.remoteLocked) return true;
      delete payload.stWorldbookFile;
      clearAtAuthorStateConfirmation(payload);
      renderSheet();
      return true;
    }
    if (name === 'import-complete-play') {
      const payload = state.sheet?.payload || {};
      const rec = payload.receipt || {};
      if (rec.status === 'pending-library') {
        showToast('该作品尚未完成入库（pending-library），请稍候刷新书架');
        return true;
      }
      const targetRuntime = rec.runtimeId || '';
      const targetWorkId = rec.workId || '';
      const targetId = (targetRuntime && targetWorkId) ? `${targetRuntime}::${targetWorkId}` : (data('card-id') || payload.cardId || '');
      await refreshLibrary().catch(() => {});
      const targetCard = state.cards.find(c => c.id === targetId)
        || (targetWorkId ? state.cards.find(c => (!targetRuntime || c.runtimeId === targetRuntime) && c.workId === targetWorkId) : null);
      if (!targetCard) throw new Error('作品库尚未列出新导入的作品，请稍候刷新书架');
      await openCard(targetCard, { intent: 'new', expectedWorkId: targetWorkId || targetCard.workId });
      const snap = host.snapshots[targetCard.id];
      if (!snap?.sessionId || (targetWorkId && snap.workId !== targetWorkId)) {
        throw new Error('未能核对打开新导入的作品存档');
      }
      state.sheet = null;
      state.tab = 'play';
      state.activeCardId = targetCard.id;
      await pushRoute('play-room', { cardId: targetCard.id });
      render();
      return true;
    }
    if (name === 'confirm-preflight-card-import') {
      const payload = state.sheet?.payload;
      const actualFile = payload?.file || payload?.rawFile || null;
      if (!actualFile || !payload.selectedRuntime || host.importing) return true;
      if (payload.rawFile !== actualFile) payload.rawFile = actualFile;
      host.importing = true;
      const targetRuntime = payload.selectedRuntime === 'agent-tavern' ? 'agent-tavern' : 'sillytavern';
      if (targetRuntime !== 'sillytavern' && payload.stWorldbookFile !== undefined) {
        delete payload.stWorldbookFile;
      }
      const intent = element.closest?.('.m-sheet-body')?.querySelector('[data-remote-intent]');
      if (!payload.receipt) payload.remoteChecked = intent?.checked === true;
      const checked = payload.remoteChecked;
      payload.remoteLocked = true;
      if (intent) intent.disabled = true;
      try {
        const receipt = await importCardOnce(api, payload, targetRuntime);
        if (disposed || state.sheet?.payload !== payload) return true;
        if (receipt?.status === 'pending-library') {
          await refreshLibrary().catch(() => {});
          showToast('入库结果待核实，再次确认只查回执。');
          return true;
        }
        if (receipt.status === 'committed' && receipt.runtimeId === targetRuntime && receipt.workId && !payload.remoteIntentApplied) {
          payload.remoteIntentApplied = true;
          payload.remoteNotice = await applyRemoteIntent(api, receipt, payload.preflight, checked);
          if (disposed || state.sheet?.payload !== payload) return true;
        }
        const warnings = extractImportWarnings(receipt);
        await refreshLibrary();
        if (disposed || state.sheet?.payload !== payload) return true;
        const importedId = `${receipt.runtimeId || targetRuntime}::${receipt.workId}`;
        const importedCard = state.cards.find(item => item.id === importedId);
        const showPlaySheet = Boolean(importedCard && (state.tab !== 'workshop' || warnings.length > 0));
        state.sheet = showPlaySheet
          ? { type: 'import-complete', title: warnings.length ? '导入完成（含外挂世界书提醒）' : '导入完成', payload: { cardId: importedId, receipt, warnings } }
          : null;
        render();
        if (payload.remoteNotice) {
          showToast(payload.remoteNotice);
        } else if (!showPlaySheet) {
          const wbNote = receipt.stWorldbook?.id ? `（已绑定配套世界书：${receipt.stWorldbook.id} · ${receipt.stWorldbook.entryCount ?? 0} 条）` : '';
          const authorStateNote = (receipt?.atAuthorState || payload.atAuthorStateConfirmation)
            ? ` · ${describeAtAuthorStateReceipt(receipt).summary}`
            : '';
          showToast(`${formatWorkTitleBrackets(receipt.title || '角色卡')}已导入${state.tab === 'workshop' ? '工坊' : '书架'}${wbNote}${authorStateNote}`);
        } else if (warnings.length) {
          showToast(`注意：${warnings[0]}`);
        }
      } catch (error) {
        if (error?.code === 'CARD_AUTHOR_STATE_REVIEW') {
          clearAtAuthorStateConfirmation(payload);
          if (!disposed && state.sheet?.payload === payload) renderSheet();
          showToast(formatAtAuthorStateError(error));
        } else {
          report(error);
        }
      } finally {
        host.importing = false;
        payload.remoteLocked = false;
        if (!payload.receipt) {
          if (intent) intent.disabled = false;
          if (!disposed && state.sheet?.payload === payload) renderSheet();
        }
      }
      return true;
    }
    if (name === 'trigger-local-import' || name === 'demo-import-card' || name === 'import-review-at') {
      if (name === 'demo-import-card') throw new Error('请导入实际 PNG 或 JSON 文件');
      const review = name === 'import-review-at', sheet = state.sheet;
      if (host.importing || (review && (!host.atRulesEnabled || atRuleReview?.open))) return true;
      const input = document.createElement('input'); input.type = 'file'; input.accept = '.png,.json,.charx';
      const engine = review ? 'st' : data('eng') || (state.tab === 'workshop' ? state.wsEngineId : state.playEngineFilter);
      input.onchange = async () => {
        const file = input.files?.[0];
        if (!file || disposed || host.importing) return;
        if (!review) {
          host.importing = true;
          try {
            const result = await inspectDirectPlay(api, file);
            if (disposed || state.sheet !== sheet) return;
            const preSelected = engine === 'agent-tavern'
              ? 'agent-tavern'
              : (engine === 'st' || engine === 'sillytavern' ? 'sillytavern' : '');
            state.sheet = {
              type: 'card-import-preflight', title: '确认角色卡导入引擎',
              payload: {
                file,
                rawFile: file,
                fileName: file.name,
                ...result,
                preflight: result,
                selectedRuntime: preSelected || result.recommendation?.runtimeId || ''
              }
            };
            renderSheet();
          } finally {
            host.importing = false;
          }
          return;
        }
        host.importing = true;
        let receipt;
        try {
          const targetRuntime = engine === 'agent-tavern' ? 'agent-tavern' : 'sillytavern';
          receipt = await importCardOnce(api, { rawFile: file }, targetRuntime);
          if (receipt.status !== 'committed') {
            showToast('入库结果待核实，请检查书架后再预览。');
            return;
          }
          const warnings = extractImportWarnings(receipt);
          await refreshLibrary();
          if (disposed || state.sheet !== sheet) return;
          if (state.tab === 'play' && state.playEngineFilter !== 'all') state.playEngineFilter = engine;
          state.sheet = null; render();
          const original = getCard(`sillytavern::${receipt.workId}`), tab = state.tab;
          atRuleReview = reviewImportedCard({ api, esc: escapeHtml, receipt, history: adoptionHistory, card: original,
            current: () => !disposed && state.tab === tab && !!original && getCard(original.id) === original,
            onClose: () => { if (!atRuleReview?.open) atRuleReview = null; },
            async onCreated(result) {
              try { await refreshLibrary(); }
              catch (error) { showToast(`已另建 AT 作品，书架未刷新：${error.message}`); return; }
              state.playEngineFilter = 'all'; render();
              showToast(`已另建 AT 版《${result.title || receipt.title}》，ST 原卡仍在书架。`);
            } });
        } catch (error) {
          if (receipt) showToast(`原卡已入库，请刷新书架：${error.message}`);
          else report(error);
        } finally { host.importing = false; }
      };
      input.click(); return true;
    }
    if (name === 'play-batch-export') {
      const ids = (state.playBatchIds || []).slice();
      if (!ids.length) { showToast('请先选择要导出的作品'); return true; }
      const picked = state.cards.filter((x) => ids.includes(x.id));
      state.playBatchMode = null;
      state.playBatchIds = [];
      render();
      let savedCount = 0;
      const failedTitles = [];
      for (const item of picked) {
        try {
          const targetScope = scope(item);
          const current = unwrap(await api.workshop('workshopCardRead', { scope: targetScope }));
          const receipt = unwrap(await api.workshop('workshopCardExport', {
            scope: targetScope,
            format: 'json',
            purpose: 'private',
            expectedRevision: current.revision
          }));
          const bytes = Uint8Array.from(atob(receipt.base64), (character) => character.charCodeAt(0));
          const safeName = String(item.title || item.id || `card-${savedCount + 1}`).replace(/[\\/:*?"<>|]/g, '_');
          const result = await saveExportBlob(new Blob([bytes], { type: 'application/json' }), `${safeName}.json`, 'application/json');
          if (result.status === 'saved') savedCount += 1;
          else failedTitles.push(item.title || item.id);
        } catch {
          failedTitles.push(item.title || item.id);
        }
        if (picked.indexOf(item) < picked.length - 1) {
          await new Promise((resolve) => setTimeout(resolve, 180));
        }
      }
      if (failedTitles.length) {
        showToast(`已按单卡导出 ${savedCount} 个源文件，${failedTitles.length} 张未完成（${failedTitles.slice(0, 2).join('、')}）`);
      } else {
        showToast(`已按单卡导出 ${savedCount} 个源文件`);
      }
      return true;
    }
    if (name === 'm-ws-export-embedded-v2-png') {
      await exportEmbeddedV2Png(card);
      render();
      return true;
    }
    if (name === 'm-ws-export-embedded-v3-png') {
      await exportEmbeddedV3Png(card);
      render();
      return true;
    }
    if (name === 'export-card-json' || name === 'export-card-png') {
      const targetScope = { runtimeId: card.runtimeId, workId: card.projectId || card.workId };
      const format = name.endsWith('png') ? 'png' : 'json';
      const purpose = data('purpose') === 'private' ? 'private' : 'public';
      const viewedRevisionAttr = data('expected-revision');
      const useViewedRevision = (viewedRevisionAttr !== null && viewedRevisionAttr !== '') || (purpose === 'private' && Boolean(card.projectId));
      let expectedRevision;
      if (useViewedRevision) {
        const rawRev = (viewedRevisionAttr !== null && viewedRevisionAttr !== '')
          ? Number(viewedRevisionAttr)
          : Number(host.workshop[card.id]?.revision);
        if (!Number.isInteger(rawRev) || rawRev < 1) {
          showToast('当前没有可导出的已保存草稿版本，请先重新读取后再导出');
          return true;
        }
        expectedRevision = rawRev;
      } else {
        const current = unwrap(await api.workshop('workshopCardRead', { scope: targetScope }));
        expectedRevision = current.revision;
      }
      let receipt;
      try {
        receipt = unwrap(await api.workshop('workshopCardExport', { scope: targetScope, format, purpose, expectedRevision }));
      } catch (error) {
        if (error?.code === 'WORKSHOP_COPY_STALE') {
          showToast('当前查看的草稿版本已过期，请先重新读取后再导出（未自动换成新稿）');
          return true;
        }
        if (error?.code === 'PUBLICATION_BLOCKED') {
          const issues = Array.isArray(error?.issues) ? error.issues : (Array.isArray(error?.details?.issues) ? error.details.issues : []);
          const summary = issues.length
            ? issues.map((it) => `${it.message || it.code || '未通过'}${it.targetPath ? ` (${Array.isArray(it.targetPath) ? it.targetPath.join('.') : it.targetPath})` : ''}`).join('；')
            : (error?.message || '公开发布检查未通过');
          showToast(`公开发布被拦截（不会自动降级为私人备份）：${summary}`);
          return true;
        }
        throw error;
      }
      if (useViewedRevision && Number.isInteger(receipt?.revision) && receipt.revision !== expectedRevision) {
        showToast('导出的草稿版本与当前查看不一致，请先重新读取后再导出（未自动换成新稿）');
        return true;
      }
      const bytes = Uint8Array.from(atob(receipt.base64), character => character.charCodeAt(0));
      const mime = format === 'png' ? 'image/png' : 'application/json';
      const result = await saveExportBlob(new Blob([bytes], { type: mime }), `${card.title || 'card'}.${format}`, mime);
      if (result.status === 'saved') {
        if (purpose === 'private') {
          showToast(`已发起私人备份下载《${card.title || '角色卡'}》${format.toUpperCase()}（第 ${receipt.revision ?? expectedRevision} 版），请以保存结果为准`);
        } else {
          showToast(`已导出《${card.title || '角色卡'}》${format.toUpperCase()}（公开分享）`);
        }
      } else if (result.status === 'cancelled') {
        showToast('已取消保存');
      }
      return true;
    }
    if (name === 'ws-create-card' || name === 'ws-create-guided' || name === 'confirm-save-as-card') {
      const fromChat = name === 'confirm-save-as-card';
      const rawEng = fromChat ? field('m-save-card-eng') : state.wsEngineId;
      const targetRuntime = rawEng === 'agent-tavern'
        ? 'agent-tavern'
        : rawEng === 'coop'
          ? 'cooperative-rp-runtime'
          : 'sillytavern';
      const title = field('m-save-card-title').trim() || (targetRuntime === 'cooperative-rp-runtime' ? '新 Living-World 作品' : '新原创角色卡');
      let id;
      if (name !== 'ws-create-guided' && api.workshopSkills?.createDraft) {
        const draft = unwrap(await api.workshopSkills.createDraft({ runtimeId: targetRuntime, title }));
        id = addNativeDraft({ scope: draft.scope, title });
        if (targetRuntime === 'cooperative-rp-runtime') {
          const cardObj = host.projects[id];
          host.workshop[id] = { ...draft, view: cardObj };
        } else {
          projectWorkshop(host.projects[id], draft);
        }
      } else {
        if (targetRuntime === 'cooperative-rp-runtime') throw new Error('Living-World 请使用作品包制作入口');
        const project = unwrap(await api.workshop('createGuidedBlankWork', { runtimeId: 'sillytavern', targetRuntime }));
        id = addGuidedProject(project);
      }
      if (fromChat) {
        const conversation = getActiveGaSession().messages.map(row => `${row.role === 'user' ? '我' : '助手'}：${row.text}`).join('\n');
        state.wsDraftPrefill = { cardId: id, text: `请根据以下对话创作《${title}》，目标引擎是 ${targetRuntime}。\n${conversation}` };
      }
      state.wsEngineId = systemId(targetRuntime); state.wsEngineManuallySelected = true; state.wsCardId = id;
      if (targetRuntime !== 'cooperative-rp-runtime' && host.workshop[id]) state.wsAutoSaveLabel = `草稿 r${host.workshop[id].revision}`;
      await pushRoute('workshop-card', { cardId: id });
      return true;
    }
    if (name === 'ws-dup-card') {
      const runtimeId = card.runtimeId;
      if (state.wsEngineId === 'coop' || runtimeId === 'cooperative-rp-runtime') throw new Error('Living-World 作品包不能作为普通角色卡复制，请使用作品包制作入口');
      await loadWorkshop(card);
      if (host.workshop[card.id]?.saveError) throw new Error(host.workshop[card.id].saveError);
      const payload = structuredClone(host.workshop[card.id].card);
      if (payload.data) payload.data.name += '（副本）';
      const imported = unwrap(await api.cardImport('import', { format: 'json', runtimeId, payload }));
      await refreshLibrary();
      const fresh = state.cards.find(row => row.runtimeId === runtimeId && row.workId === imported.workId);
      if (fresh) { state.wsCardId = fresh.id; await pushRoute('workshop-card', { cardId: fresh.id }); }
      render(); return true;
    }
    if (name === 'msg-swipe') {
      const message = card.messages.find(row => row.id === data('msg-id'));
      const snapRev = Number(host.snapshots[card.id]?.revision);
      await action(card, 'message:swipe', { messageId: message.id, direction: Number(data('delta')) < 0 ? 'prev' : 'next', ...(Number.isFinite(snapRev) ? { expectedRevision: snapRev } : {}) }); render(); return true;
    }
    if (['pick-save-branch', 'pick-branch'].includes(name)) {
      const sessionId = data('branch-id') || data('save-id');
      const targetRow = card?.branches?.find((b) => (b.sessionId || b.id) === sessionId);
      if (targetRow?.unavailable) { showToast(formatUnavailableSaveReason(targetRow.code)); return true; }
      await pushRoute('play-room', { cardId: card.id, open: { sessionId, intent: 'resume', activate: true } }); return true;
    }
    if (String(name || '').startsWith('ws2-')) {
      await ws2Ide.handleAction(name, element, document.getElementById('phone-shell') || document, ev);
      return true;
    }
    if (name === 'open-new-save-sheet' && card) {
      state.sheet = {
        type: 'new-save-greeting',
        title: '新建存档',
        payload: { cardId: card.id, anchorId: '', actorId: null }
      };
      renderSheet();
      const isLwCandidate = isLegacyLwWorkV1(card, host.runtimePlayStatus);
      if (isLwCandidate && api.lwPackage?.listAnchors) {
        void api.lwPackage.listAnchors(card.workId).then(anchors => {
          if (disposed || !isLegacyLwWorkV1(card, host.runtimePlayStatus)) return;
          card.lwAnchors = Array.isArray(anchors) ? anchors : [];
          if (state.sheet?.type === 'new-save-greeting' && state.sheet.payload?.cardId === card.id) {
            renderSheet();
          }
        }).catch(() => {
          card.lwAnchors = [];
        });
      } else {
        card.lwAnchors = [];
      }
      return true;
    }
    if (name === 'create-save-from-anchor' && card) {
      const anchorId = data('anchor-id') || state.sheet?.payload?.anchorId || '';
      const rawActor = data('actor-id') || state.sheet?.payload?.actorId || '';
      if (!anchorId) return true;
      state.sheet = null;
      await pushRoute('play-room', { cardId: card.id, open: { anchorId, actorId: rawActor || null } });
      return true;
    }
    if (['pick-greeting', 'create-save-from-greeting', 'play-swipe-greeting'].includes(name)) {
      const snapshot = host.snapshots[card.id];
      const firstMsg = card.messages?.[0];
      const greetingTotal = Math.max(card.greetings?.length || 0, Number(firstMsg?.swipeCount) || 0, 1);
      let index = Number(data('idx') || data('greeting-idx') || 0);
      if (name === 'play-swipe-greeting') index = ((card.activeGreetingIdx || 0) + Number(data('delta')) + greetingTotal) % greetingTotal;
      if (name === 'create-save-from-greeting') {
        const open = { intent: 'new', ...newSaveOpening(card, index) };
        if (card.protocol === 'lw-work/v1') open.lwRules = document.querySelector('input[name="lw-rules"]:checked')?.value ?? 'living';
        await pushRoute('play-room', { cardId: card.id, open });
        return true;
      }
      if (card.protocol === 'lw-work/v1') await action(card, 'lw:switchOpening', { openingId: snapshot.openings[index].id });
      else if (card.runtimeId === 'sillytavern' && firstMsg && Number(firstMsg.swipeCount) > 1 && name !== 'create-save-from-greeting') {
        await action(card, 'message:swipe', { messageId: firstMsg.id, swipeId: index });
      }
      else await openCard(card, { intent: 'new', openingIndex: index });
      card.activeGreetingIdx = index; state.sheet = null; render(); return true;
    }
    if (name === 'close-sheet') {
      if (state.sheet?.type === 'card-import-preflight' && state.sheet?.payload) {
        clearAtAuthorStateConfirmation(state.sheet.payload);
      }
      if (state.sheet?.payload?.atEdit) {
        if (atEditor.busy) return true;
        state.sheet = null;
        renderSheet();
        await atEditor.cancel();
        return true;
      }
      if (state.sheet?.type === 'edit-msg' && card && host.snapshots[card.id]?.messageMutation?.editor?.editId) {
        const editId = host.snapshots[card.id].messageMutation.editor.editId;
        await action(card, 'message:cancel-edit', { editId }).catch(() => {});
      }
      state.sheet = null; render(); return true;
    }
    if (name === 'create-save-branch') {
      if (state.isStreaming) { showToast('请先等本轮结束或停止生成，再开启新分支'); return true; }
      const snapNow = host.snapshots[card.id];
      const origSessionId = card.sessionId;
      if (card.runtimeId === 'sillytavern' || card.runtimeId === 'agent-tavern') {
        const requested = data('save-id');
        if (requested && requested !== origSessionId) throw new Error('请先进入要派生分支的存档。');
        await forkAndOpen(card, card.messages.at(-1)?.id, { title: field('m-new-branch-name') || '新分支' });
        return true;
      }
      const navCurrent = api.play.navigation.capture();
      if (snapNow?.protocol === 'lwn/v1') {
        const lwn = lwnScope(snapNow);
        const turnNumber = Number.isSafeInteger(snapNow.turnCount) ? snapNow.turnCount : 0;
        const forked = unwrap(await api.play.fork({ ...lwn, turnNumber }));
        if (!navCurrent() || activeCard() !== card || card.sessionId !== lwn.sessionId || host.snapshots[card.id]?.branchId !== lwn.branchId) return true;
        if (forked) applySnapshot(card, forked);
        state.sheet = null; render(); showToast('已创建新分支'); return true;
      }
      const isLw = card.runtimeId === 'cooperative-rp-runtime' || card.protocol === 'lw-work/v1';
      if (isLw) {
        const last = card.messages.at(-1);
        const forked = unwrap(await api.play.fork({ ...playInput(card), atTurnId: last?.id,
          ...(card.protocol === 'lw-work/v1' ? { branchId: card.branchId, turnId: last?.turnId } : {}), title: field('m-new-branch-name') || '新分支' }));
        if (!navCurrent() || activeCard() !== card || card.sessionId !== origSessionId) return true;
        if (forked) applySnapshot(card, forked);
        state.sheet = null; render(); showToast('已创建新分支'); return true;
      }
      const result = unwrap(await api.sessionManagement.forkSession({ ...playInput(card), messageId: card.messages.at(-1)?.id,
        expectedRevision: card.sessionRevision, title: field('m-new-branch-name') || '新分支', activate: true }));
      if (!navCurrent() || activeCard() !== card || card.sessionId !== origSessionId) return true;
      await openCard(card, { sessionId: result.sessionId || result.branchSessionId, intent: 'resume' });
      if (!navCurrent() || activeCard() !== card) return true;
      await refreshSessions(card); state.sheet = null; render(); showToast('已创建新分支'); return true;
    }
    const captureLiveMobileTarget = (c, m) => captureTurnMediaTarget({
      cardId: c?.id,
      sessionId: c?.sessionId,
      branchId: c?.branchId || '',
      messageId: m?.id,
      revision: c?.sessionRevision ?? 0,
      floorFingerprint: computeMessageFloorFingerprint(m)
    });
    const isMobileMediaPluginAllowed = (kind) => {
      if (isLocalPluginExecutionPaused()) return false;
      const pid = kind === 'tts' ? 'plg-ambient-tts' : 'plg-image-gen';
      const entry = Array.isArray(state.plugins) ? state.plugins.find((p) => p.id === pid) : null;
      return entry ? Boolean(entry.enabled) : true;
    };
    const resolveValidMobilePromptPluginId = (rawId) => {
      if (typeof rawId !== 'string') return '';
      const trimmed = rawId.trim();
      if (!trimmed) return '';
      const list = Array.isArray(state.localPluginsList) ? state.localPluginsList : [];
      const found = list.find((p) => {
        if (!p || p.id !== trimmed) return false;
        const enabled = p.status === 'enabled' || p.enabled === true;
        const caps = Array.isArray(p.capabilities)
          ? p.capabilities
          : Array.isArray(p.manifest?.capabilities)
            ? p.manifest.capabilities
            : [];
        return enabled && caps.includes('image.prompt');
      });
      return found ? trimmed : '';
    };
    const formatMobileImagePromptSourceNotice = (receipt) => {
      const baseNotice = formatMediaPromptNotice(receipt);
      const src = typeof receipt?.promptSource === 'string' ? receipt.promptSource.trim() : '';
      if (!src) return baseNotice;
      if (src === 'plugin') {
        const pluginLabel = typeof receipt?.imagePromptPluginId === 'string' && receipt.imagePromptPluginId.trim()
          ? `提示词来源：已装提示词插件（${receipt.imagePromptPluginId.trim()}）`
          : '提示词来源：已装提示词插件';
        return baseNotice ? `${pluginLabel} · ${baseNotice}` : pluginLabel;
      }
      if (src === 'body-fallback') {
        const fallbackLabel = '提示词插件未生效，本次已回退为按本楼正文配图';
        return baseNotice ? `${fallbackLabel} · ${baseNotice}` : fallbackLabel;
      }
      if (src === 'model') {
        return baseNotice ? `提示词来源：辅助模型转写 · ${baseNotice}` : '提示词来源：辅助模型转写';
      }
      if (src === 'body') {
        return baseNotice ? `提示词来源：直接按本楼正文配图 · ${baseNotice}` : '提示词来源：直接按本楼正文配图';
      }
      return baseNotice || `提示词来源：${src}`;
    };
    const isStaleMediaButton = (el, c, m) => {
      if (!el || typeof el.hasAttribute !== 'function') return false;
      const hasBinding = (
        el.hasAttribute('data-media-rev')
        || el.hasAttribute('data-media-fp')
        || el.hasAttribute('data-media-session-id')
        || el.hasAttribute('data-media-branch-id')
        || el.hasAttribute('data-media-card-id')
      );
      if (!hasBinding) return false;
      const live = captureLiveMobileTarget(c, m);
      const btnTarget = captureTurnMediaTarget({
        cardId: el.hasAttribute('data-media-card-id') ? el.getAttribute('data-media-card-id') : live.cardId,
        sessionId: el.hasAttribute('data-media-session-id') ? el.getAttribute('data-media-session-id') : live.sessionId,
        branchId: el.hasAttribute('data-media-branch-id') ? el.getAttribute('data-media-branch-id') : live.branchId,
        messageId: m?.id,
        revision: el.hasAttribute('data-media-rev') ? el.getAttribute('data-media-rev') : live.revision,
        floorFingerprint: el.hasAttribute('data-media-fp') ? el.getAttribute('data-media-fp') : live.floorFingerprint
      });
      return !isTurnMediaTargetStillCurrent(btnTarget, live);
    };

    if (name === 'submit-msg-image-opts') {
      const card = activeCard();
      const mid = element?.getAttribute('data-msg-id') || state.sheet?.payload?.msgId || '';
      const message = (card?.messages || []).find((m) => m.id === mid);
      const capturedTarget = state.sheet?.payload?.target;
      if (!card || !message || !capturedTarget) {
        state.sheet = null;
        render();
        showToast('目标楼层已失效，请重新打开配图参数');
        return true;
      }
      if (!isMobileMediaPluginAllowed('image')) {
        state.sheet = null; state.centerModal = null; render();
        showToast(isLocalPluginExecutionPaused()
          ? '本地插件运行总开关已关闭，请前往「插件」页顶部开启后再使用'
          : '剧情配图插件已停用，未发起配图生成');
        return true;
      }
      if (!isTurnMediaTargetStillCurrent(capturedTarget, captureLiveMobileTarget(card, message))) {
        state.sheet = null;
        render();
        showToast('目标楼层、分支或版本已变化，未发起配图生成');
        return true;
      }
      const countEl = typeof document !== 'undefined' ? document.getElementById('m-img-opt-count') : null;
      const resEl = typeof document !== 'undefined' ? document.getElementById('m-img-opt-res') : null;
      const ratioEl = typeof document !== 'undefined' ? document.getElementById('m-img-opt-ratio') : null;
      const promptPluginEl = typeof document !== 'undefined' ? document.getElementById('m-img-opt-prompt-plugin') : null;
      const rawPromptPluginId = promptPluginEl
        ? String(promptPluginEl.value || '')
        : String(state.sheet?.payload?.imagePromptPluginId ?? state.selectedImagePromptPluginId ?? '');
      const validPromptPluginId = resolveValidMobilePromptPluginId(rawPromptPluginId);
      state.selectedImagePromptPluginId = validPromptPluginId;
      const opts = {
        count: countEl ? Number(countEl.value || 1) : 1,
        resolution: resEl ? String(resEl.value || '') : '',
        aspectRatio: ratioEl ? String(ratioEl.value || '') : '',
        ...(validPromptPluginId ? { imagePromptPluginId: validPromptPluginId } : {}),
      };
      const targetSessionId = capturedTarget.sessionId || card.sessionId;
      const mediaBusyKeys = (host.mediaBusyKeys ||= new Set());
      const busyKey = `${targetSessionId || card.id}:${message.id}:image`;
      if (mediaBusyKeys.has(busyKey)) return true;
      mediaBusyKeys.add(busyKey);
      let receipt;
      try {
        const payload = buildTurnMediaGeneratePayload({
          ...playInput(card),
          kind: 'image',
          sessionId: targetSessionId,
          messageId: capturedTarget.messageId,
          revision: capturedTarget.revision
        }, opts);
        receipt = unwrap(await api.mediaPlugins.generate(payload));
        if (receipt?.error) throw Object.assign(new Error(receipt.error.message), receipt.error);
      } catch (error) {
        if (disposed || !isTurnMediaTargetStillCurrent(capturedTarget, captureLiveMobileTarget(activeCard(), message))) return true;
        state.sheet = null;
        if (error.code === 'MEDIA_NOT_CONFIGURED') {
          state.imgPluginSub = 'channel';
          await pushRoute('plugin-detail', { plgId: 'plg-image-gen' });
          showToast('请先配置剧情配图通道与密钥');
          return true;
        }
        render();
        showToast(formatTurnMediaError(error, 'image'));
        return true;
      } finally {
        mediaBusyKeys.delete(busyKey);
      }
      if (disposed || !isTurnMediaTargetStillCurrent(capturedTarget, captureLiveMobileTarget(activeCard(), message)) || !(card.messages || []).includes(message)) {
        return true;
      }
      const { attachments: mergedAtts, added: addedAtts } = mergeGeneratedMediaAttachments(
        message.mediaAttachments,
        receipt,
        { fallbackKind: 'image' }
      );
      const attachment = receipt.attachment || receipt.attachments?.[0];
      const src = addedAtts[0]?.url || attachment?.url || attachment?.dataUrl;
      if (!src && !addedAtts.length) {
        state.sheet = null;
        render();
        showToast('请先在「插件 → 剧情配图」开启并配置生图通道');
        return true;
      }
      state.sheet = null;
      delete message._hiddenGeneratedImg;
      if (mergedAtts.length) message.mediaAttachments = mergedAtts;
      const promptNotice = formatMobileImagePromptSourceNotice(receipt);
      if (addedAtts.length >= 1) {
        message.generatedImg = '';
        message.generatedImgAttId = addedAtts[0]?.attachmentId || '';
        message.generatedImgNotice = promptNotice;
      } else {
        message.generatedImg = src;
        message.generatedImgAttId = '';
        message.generatedImgNotice = promptNotice;
      }
      render();
      const countHint = addedAtts.length > 1 ? `（共 ${addedAtts.length} 张）` : '';
      showToast(promptNotice ? `配图已生成${countHint}（${promptNotice}）` : `配图已生成${countHint}`);
      return true;
    }
    if (name === 'msg-op') {
      const messageId = data('msg-id') || state.activeMsgActionsId || state.centerModal?.msgId;
      const message = card.messages.find(row => row.id === messageId);
      const op = data('op');
      if (op === 'copy') return false;
      if (!message) throw new Error('没有选中的楼层');
      if (op === 'edit' && card.runtimeId === 'agent-tavern') {
        if (state.isStreaming || host.atRetry || atEditor.busy) return true;
        const opened = await atEditor.open(message.id);
        if (!opened) return true;
        if (activeCard() !== card || state.routeStack.at(-1)?.name !== 'play-room') { atEditor.reset(); return true; }
        state.centerModal = null; state.activeMsgActionsId = null;
        state.sheet = { type: 'edit-msg', title: '修订本楼', payload: { msgId: message.id, atEdit: true } };
        renderSheet();
        return true;
      }
      if (op === 'edit') { await action(card, 'message:edit', { messageId: message.id }); return false; }
      if (op === 'translate') {
        if (isLocalPluginExecutionPaused()) {
          state.sheet = null; state.centerModal = null; render();
          showToast('本地插件运行总开关已关闭，请前往「插件」页顶部开启后再使用');
          return true;
        }
      }
      if (op === 'translate' || op === 'image') {
        state.sheet = null; state.centerModal = null; render();
      }
      if (op === 'translate') {
        const stripHtml = (raw) => extractVisibleTextForTranslation(raw);
        const extractPlainForMsg = (m) => {
          if (!m) return '';
          if (m.stTranslationSource) {
            return m.stTranslationSource.status === 'ok' ? m.stTranslationSource.text : '';
          }
          if (typeof m.originalSourceText === 'string' && stripHtml(m.originalSourceText)) {
            return stripHtml(m.originalSourceText);
          }
          const fromParas = stripHtml((m.paragraphs || []).join('\n\n'));
          if (fromParas) return fromParas;
          return stripHtml(m.rawText || '');
        };
        // When translation is already visible on this floor, clicking "收起本楼译文" MUST collapse immediately (0 RPC),
        // whether the text came from automatic segment translation or a prior manual translateText receipt.
        if (message.translationText) {
          message.translationText = '';
          render();
          return true;
        }
        const plain = extractPlainForMsg(message);
        const effectiveTargetLang = resolveEffectiveTranslationTargetLang(translationOptions);
        const snapAtStart = host.snapshots[card.id];
        const snapBranchAtStart = resolveRecoveryBranchId(snapAtStart, card.branchId || null) || '';
        const currentBindingKey = buildTranslationBindingKey({
          cardId: card.id,
          sessionId: card.sessionId || '',
          branchId: snapBranchAtStart,
          messageId: String(message.id),
          swipeId: message.swipeId ?? 0,
          versionIdx: message.versionIdx ?? '',
          sourceText: plain,
          targetLanguage: effectiveTargetLang
        });
        // UI149: reuse already-verified automatic segment translation without a second RPC call
        // only when source text and target language both match.
        if (message.autoTranslationView?.joinedText
          && stripHtml(message.autoTranslationView.sourceText) === plain
          && doesAutoTranslationMatchTarget(message.autoTranslationView, effectiveTargetLang)) {
          message.translationText = message.autoTranslationView.joinedText;
          if (message.autoTranslationView.targetLanguage) message.translationLang = message.autoTranslationView.targetLanguage;
          render();
          return true;
        }
        // Reuse verified manual translation receipt from this session for the exact same source/branch/swipe/version/target (0 RPC).
        if (message._manualTranslationCache?.bindingKey === currentBindingKey && message._manualTranslationCache.joinedText) {
          message.translationText = message._manualTranslationCache.joinedText;
          if (message._manualTranslationCache.targetLanguage) message.translationLang = message._manualTranslationCache.targetLanguage;
          render();
          return true;
        }
        if (!plain) {
          if (message.stTranslationSource?.status === 'unverified') {
            showToast('无法确认本楼可见正文，已保留原文，未请求翻译。');
          } else {
            showToast('当前楼层暂无可提取的可见正文');
          }
          return true;
        }
        const captured = {
          viewEpoch: `${card.id}::${card.sessionId || ''}::${snapBranchAtStart}`,
          cardId: card.id,
          sessionId: card.sessionId || '',
          branchId: snapBranchAtStart,
          messageId: String(message.id),
          swipeId: message.swipeId ?? 0,
          versionIdx: message.versionIdx ?? '',
          bindingKey: currentBindingKey
        };
        const isCurrentTranslationTarget = () => {
          const liveCard = activeCard();
          const liveSnap = liveCard ? host.snapshots[liveCard.id] : null;
          const liveBranchId = liveCard ? (resolveRecoveryBranchId(liveSnap, liveCard.branchId || null) || '') : '';
          const liveMsg = liveCard?.messages?.find((r) => String(r.id) === captured.messageId);
          const livePlain = extractPlainForMsg(liveMsg);
          const valid = isTranslationResponseStillValid(captured, {
            disposed,
            pluginEnabled: !isLocalPluginExecutionPaused(),
            viewEpoch: `${liveCard?.id || ''}::${liveCard?.sessionId || ''}::${liveBranchId}`,
            cardId: liveCard?.id || '',
            sessionId: liveCard?.sessionId || '',
            branchId: liveBranchId,
            messageId: liveMsg ? String(liveMsg.id) : '',
            swipeId: liveMsg?.swipeId ?? 0,
            versionIdx: liveMsg?.versionIdx ?? '',
            bindingKey: liveMsg ? buildTranslationBindingKey({
              cardId: liveCard.id,
              sessionId: liveCard.sessionId || '',
              branchId: liveBranchId,
              messageId: String(liveMsg.id),
              swipeId: liveMsg.swipeId ?? 0,
              versionIdx: liveMsg.versionIdx ?? '',
              sourceText: livePlain,
              targetLanguage: resolveEffectiveTranslationTargetLang(translationOptions)
            }) : ''
          });
          return valid ? liveMsg : null;
        };
        const inFlightKey = `${card.id}::${message.id}::${captured.bindingKey}`;
        if (!host._inFlightTranslationKeys) host._inFlightTranslationKeys = new Set();
        if (host._inFlightTranslationKeys.has(inFlightKey)) {
          return true;
        }
        host._inFlightTranslationKeys.add(inFlightKey);
        let receipt;
        try {
          receipt = unwrap(await api.translation.translateText({ text: plain, kind: 'body' }));
        } catch (err) {
          if (!isCurrentTranslationTarget()) return true;
          showToast(`翻译失败：${err?.message || '请检查翻译插件配置'}`);
          return true;
        } finally {
          host._inFlightTranslationKeys.delete(inFlightKey);
        }
        const liveMsg = isCurrentTranslationTarget();
        if (!liveMsg) return true;
        const errCode = String(receipt?.error?.code || '');
        if (errCode === 'TRANSLATION_PLUGIN_PAUSED') {
          await refreshLocalPluginExecution({ silent: true }).catch(() => {});
          showToast('本地插件运行总开关当前处于暂停状态，请前往「插件」页顶部开启后再翻译');
          return true;
        }
        if (errCode === 'TRANSLATION_PLUGIN_NOT_ENABLED') {
          await refreshBundledPluginStates().catch(() => {});
          showToast('请先在「插件 → 双语分段翻译」核对权限清单并确认启用随包插件');
          return true;
        }
        if (receipt?.status === 'unchanged') {
          showToast('本楼已是目标语言或无需翻译，未产生译文变化');
          return true;
        }
        const parsed = extractManualTranslationResult(receipt);
        if (!parsed.ok) {
          showToast(parsed.error);
          return true;
        }
        liveMsg.translationText = parsed.joinedText;
        liveMsg._manualTranslationCache = {
          bindingKey: captured.bindingKey,
          joinedText: parsed.joinedText,
          targetLanguage: parsed.targetLanguage || '',
          parts: parsed.parts || null,
          sourceText: parsed.sourceText || plain,
          view: translationOptions?.view === 'bilingual' ? 'bilingual' : 'translated'
        };
        if (parsed.targetLanguage) liveMsg.translationLang = parsed.targetLanguage;
        render(); return true;
      }
      if (op === 'fork') {
        if (state.isStreaming) { showToast('请先等本轮结束或停止生成，再开启新分支'); return true; }
        const snapNow = host.snapshots[card.id];
        if (card.runtimeId === 'sillytavern' || card.runtimeId === 'agent-tavern') {
          await forkAndOpen(card, message.id);
          return true;
        }
        if (snapNow?.protocol === 'lwn/v1') {
          const lwn = lwnScope(snapNow);
          const current = api.play.navigation.capture();
          const turnNumber = Number.isSafeInteger(message.turnNumber)
            ? message.turnNumber
            : (Number.isSafeInteger(snapNow.turnCount) ? snapNow.turnCount : 0);
          const forked = unwrap(await api.play.fork({ ...lwn, turnNumber }));
          if (!current() || activeCard() !== card || card.sessionId !== lwn.sessionId || host.snapshots[card.id]?.branchId !== lwn.branchId) return true;
          if (forked) applySnapshot(card, forked);
          state.sheet = null; state.centerModal = null; render(); showToast(`已从第 ${forked.turnCount ?? turnNumber} 楼开启新分支`); return true;
        }
        const isLw = card.runtimeId === 'cooperative-rp-runtime' || card.protocol === 'lw-work/v1';
        if (isLw) {
          const forked = unwrap(await api.play.fork({ ...playInput(card), atTurnId: message.id,
            ...(card.protocol === 'lw-work/v1' ? { branchId: card.branchId, turnId: message.turnId } : {}) }));
          if (forked) applySnapshot(card, forked);
          state.sheet = null; state.centerModal = null; render(); showToast('已从该楼层开启新分支'); return true;
        }
        const fresh = typeof api.play?.read === 'function' ? await api.play.read(playInput(card)).then(unwrap).catch(() => null) : null;
        const expectedRevision = Number.isFinite(Number(fresh?.revision)) ? Number(fresh.revision) : card.sessionRevision;
        const forked = unwrap(await api.sessionManagement.forkSession({ ...playInput(card), messageId: message.id,
          expectedRevision, activate: true }));
        await openCard(card, { sessionId: forked.sessionId || forked.branchSessionId, intent: 'resume' });
        state.sheet = null; state.centerModal = null; showToast('已从该楼层开启新分支');
      }
      else if (
        op === 'image'
        || op === 'tts'
        || op === 'tts-regen'
        || op === 'tts-dialogue'
        || op === 'tts-dialogue-regen'
        || op === 'image-regenerate'
        || op === 'tts-regenerate'
      ) {
        if (isStaleMediaButton(element, card, message)) {
          state.sheet = null; state.centerModal = null; render();
          showToast('当前楼层、分支或版本已变化，已取消操作');
          return true;
        }
        const isRegenerate = op === 'image-regenerate' || op === 'tts-regen' || op === 'tts-regenerate' || op === 'tts-dialogue-regen';
        const kind = (op === 'image' || op === 'image-regenerate') ? 'image' : 'tts';
        const defaultSpeakScope = state.tts?.dialogueOnly ? 'dialogue-inner' : 'full';
        const explicitRequestScope = (op === 'tts-dialogue' || op === 'tts-dialogue-regen')
          ? 'dialogue-inner'
          : ((op === 'tts-regen' || op === 'tts-regenerate') ? 'full' : '');
        const targetScope = explicitRequestScope || defaultSpeakScope;
        const capturedTarget = captureLiveMobileTarget(card, message);
        const findAudioEl = (msgId) => {
          try {
            return document.querySelector(`[data-tts-audio-msg="${CSS.escape(String(msgId))}"]`);
          } catch {
            return null;
          }
        };
        const bindTtsAudioEvents = (audioEl, targetCard, targetMsg, expectedSrc) => {
          if (!audioEl || typeof audioEl !== 'object') return;
          const syncStopped = () => {
            if (disposed || activeCard() !== targetCard || !(targetCard.messages || []).includes(targetMsg) || targetMsg.ttsAudioUrl !== expectedSrc) return;
            if (targetMsg.ttsPlaying) {
              targetMsg.ttsPlaying = false;
              render();
            }
          };
          audioEl.onpause = syncStopped;
          audioEl.onended = syncStopped;
        };
        const stopOtherTts = (exceptMsgId) => {
          for (const item of (card.messages || [])) {
            if (item.id === exceptMsgId) continue;
            if (item.ttsPlaying) {
              const otherAudio = findAudioEl(item.id);
              if (otherAudio && typeof otherAudio.pause === 'function') {
                try { otherAudio.pause(); } catch {}
              }
              item.ttsPlaying = false;
            }
          }
        };

        if (!isRegenerate && kind === 'image') {
          if (message.generatedImg) {
            message._hiddenGeneratedImg = message.generatedImg;
            message.generatedImg = '';
            state.sheet = null;
            render();
            showToast('已收起本楼配图');
            return true;
          }
          if (message._hiddenGeneratedImg) {
            message.generatedImg = message._hiddenGeneratedImg;
            delete message._hiddenGeneratedImg;
            state.sheet = null;
            render();
            showToast('已展开本楼配图');
            return true;
          }
        }
        if (!isRegenerate && kind === 'tts') {
          const isNormalSpeak = !explicitRequestScope;
          const liveScope = message.ttsAudioScope || 'full';
          const effectiveNormalScope = isNormalSpeak ? (message.ttsNormalAudioScope || '') : '';
          const lookupScope = effectiveNormalScope || targetScope;
          if (message.ttsPlaying && liveScope === lookupScope) {
            const audioEl = findAudioEl(message.id);
            if (audioEl && typeof audioEl.pause === 'function') {
              try { audioEl.pause(); } catch {}
            }
            message.ttsPlaying = false;
            state.sheet = null;
            render();
            showToast('已停止语音朗读');
            return true;
          }
          const matchedLiveUrl = (message.ttsAudioUrl && liveScope === lookupScope) ? message.ttsAudioUrl : '';
          const matchedPersistedUrl = findMatchingAudioAttachment(message.mediaAttachments, lookupScope)?.url || '';
          const replaySrc = matchedLiveUrl || matchedPersistedUrl;
          if (replaySrc) {
            stopOtherTts(message.id);
            message.ttsAudioUrl = replaySrc;
            message.ttsAudioScope = lookupScope;
            message.ttsPlaying = false;
            state.sheet = null;
            render();
            const audioEl = findAudioEl(message.id);
            if (audioEl && typeof audioEl.play === 'function') {
              bindTtsAudioEvents(audioEl, card, message, replaySrc);
              try {
                if ('currentTime' in audioEl) audioEl.currentTime = 0;
                await audioEl.play();
                if (!disposed && isTurnMediaTargetStillCurrent(capturedTarget, captureLiveMobileTarget(activeCard(), message)) && message.ttsAudioUrl === replaySrc) {
                  message.ttsPlaying = true;
                  render();
                }
              } catch {
                if (!disposed && isTurnMediaTargetStillCurrent(capturedTarget, captureLiveMobileTarget(activeCard(), message)) && message.ttsAudioUrl === replaySrc) {
                  message.ttsPlaying = false;
                  render();
                  showToast('音频已就绪，请点击播放器手动播放');
                }
              }
            } else {
              showToast('音频已就绪，请点击播放器手动播放');
            }
            return true;
          }
          if (isNormalSpeak && state.tts?.dialogueOnly && !effectiveNormalScope && findMatchingAudioAttachment(message.mediaAttachments, 'full')) {
            state.sheet = null;
            render();
            showToast('本楼已有「全文」语音但无「对白与心里话」语音；请明确选择「重新生成全文语音」或「只读对白与心里话」');
            return true;
          }
        }

        if (!isMobileMediaPluginAllowed(kind)) {
          state.sheet = null; state.centerModal = null; render();
          showToast(isLocalPluginExecutionPaused()
            ? '本地插件运行总开关已关闭，请前往「插件」页顶部开启后再使用'
            : (kind === 'tts' ? '语音朗读插件已停用，未发起生成' : '剧情配图插件已停用，未发起生成'));
          return true;
        }
        const targetSessionId = capturedTarget.sessionId || card.sessionId;
        const mediaBusyKeys = (host.mediaBusyKeys ||= new Set());
        const busyKey = kind === 'image'
          ? `${targetSessionId || card.id}:${message.id}:image`
          : `${targetSessionId || card.id}:${message.id}:tts:${targetScope}`;
        if (mediaBusyKeys.has(busyKey)) return true;
        mediaBusyKeys.add(busyKey);
        let receipt;
        try {
          const payload = buildTurnMediaGeneratePayload({
            ...playInput(card),
            kind,
            sessionId: targetSessionId,
            messageId: capturedTarget.messageId,
            revision: capturedTarget.revision
          }, explicitRequestScope ? { scope: explicitRequestScope } : {});
          receipt = unwrap(await api.mediaPlugins.generate(payload));
          if (receipt?.error) throw Object.assign(new Error(receipt.error.message), receipt.error);
        } catch (error) {
          if (disposed || !isTurnMediaTargetStillCurrent(capturedTarget, captureLiveMobileTarget(activeCard(), message))) return true;
          state.sheet = null;
          if (kind === 'image' && error.code === 'MEDIA_NOT_CONFIGURED') {
            state.imgPluginSub = 'channel';
            await pushRoute('plugin-detail', { plgId: 'plg-image-gen' });
            showToast('请先配置剧情配图通道与密钥');
            return true;
          }
          if (kind === 'tts' && (error.code === 'MEDIA_NOT_CONFIGURED' || /未配置|not configured|disabled/i.test(String(error.message || '')))) {
            render();
            showToast('请先在「插件 → 语音朗读」开启并配置朗读通道');
            return true;
          }
          render();
          showToast(formatTurnMediaError(error, kind));
          return true;
        } finally {
          mediaBusyKeys.delete(busyKey);
        }
        if (disposed || !isTurnMediaTargetStillCurrent(capturedTarget, captureLiveMobileTarget(activeCard(), message)) || !(card.messages || []).includes(message)) {
          return true;
        }
        const { attachments: mergedAtts, added: addedAtts } = mergeGeneratedMediaAttachments(
          message.mediaAttachments,
          receipt,
          { fallbackKind: kind }
        );
        const attachment = receipt.attachment || receipt.attachments?.[0];
        const src = addedAtts[0]?.url || attachment?.url || attachment?.dataUrl;
        if (!src && !addedAtts.length) {
          state.sheet = null;
          render();
          showToast(kind === 'tts' ? '请先在「插件 → 语音朗读」开启并配置朗读通道' : '请先在「插件 → 剧情配图」开启并配置生图通道');
          return true;
        }
        state.sheet = null;
        if (mergedAtts.length) message.mediaAttachments = mergedAtts;
        if (kind === 'image') {
          delete message._hiddenGeneratedImg;
          const promptNotice = formatMobileImagePromptSourceNotice(receipt);
          if (addedAtts.length >= 1) {
            message.generatedImg = '';
            message.generatedImgAttId = addedAtts[0]?.attachmentId || '';
            message.generatedImgNotice = promptNotice;
          } else {
            message.generatedImg = src;
            message.generatedImgAttId = '';
            message.generatedImgNotice = promptNotice;
          }
          render();
          const countHint = addedAtts.length > 1 ? `（共 ${addedAtts.length} 张）` : '';
          if (promptNotice) showToast(`配图已生成${countHint}（${promptNotice}）`);
        } else {
          stopOtherTts(message.id);
          const actualScope = resolveGeneratedSpeechScope(receipt, addedAtts, explicitRequestScope || defaultSpeakScope);
          message.ttsAudioUrl = src;
          message.ttsAudioScope = actualScope;
          if (!explicitRequestScope && !isRegenerate) {
            message.ttsNormalAudioScope = actualScope;
          }
          message.ttsPlaying = false;
          render();
          try {
            const audioEl = findAudioEl(message.id);
            if (audioEl && typeof audioEl.play === 'function') {
              bindTtsAudioEvents(audioEl, card, message, src);
              await audioEl.play();
              if (!disposed && isTurnMediaTargetStillCurrent(capturedTarget, captureLiveMobileTarget(activeCard(), message)) && message.ttsAudioUrl === src) {
                message.ttsPlaying = true;
                render();
              }
            }
          } catch {
            if (!disposed && isTurnMediaTargetStillCurrent(capturedTarget, captureLiveMobileTarget(activeCard(), message)) && message.ttsAudioUrl === src) {
              message.ttsPlaying = false;
              render();
              showToast('音频已就绪，请点击播放器手动播放');
            }
          }
        }
        return true;
      } else if (op === 'delete') {
        if (state.isStreaming || host.playDeleteBusy) return true;
        const targetSessionId = card.sessionId;
        const expectedRevision = Number.isSafeInteger(card.sessionRevision) ? card.sessionRevision : 0;
        const currentNav = typeof api?.play?.navigation?.capture === 'function' ? api.play.navigation.capture() : () => true;
        host.playDeleteBusy = true;
        try {
          const receipt = await api.sessionManagement.deleteMessage({ ...playInput(card), messageId: message.id, mode: 'single', expectedRevision });
          if (disposed || !currentNav() || activeCard() !== card || card.sessionId !== targetSessionId) return true;
          if (receipt === null) {
            showToast('当前引擎不支持单条删除消息，原消息已保留；如需改写走向，可从对应楼层另开分支。');
            return true;
          }
          if (verifyStDeleteMessageReceipt(receipt, expectedRevision).ok) {
            const snap = unwrap(await api.play.read(playInput(card)));
            if (disposed || !currentNav() || activeCard() !== card || card.sessionId !== targetSessionId) return true;
            applySnapshot(card, snap);
            await refreshSessions(card);
            render();
            showToast('已删除该条消息');
            return true;
          }
          const snap = await api.play.read(playInput(card)).then(unwrap).catch(() => null);
          if (disposed || !currentNav() || activeCard() !== card || card.sessionId !== targetSessionId) return true;
          if (snap) {
            applySnapshot(card, snap);
            await refreshSessions(card);
            render();
            showToast(describeStDeleteReconcileRead(snap, message.id, expectedRevision));
          } else {
            showToast('未收到有效的删除确认回执，且暂时无法重读原档，请稍后刷新核对。');
          }
          return true;
        } catch (error) {
          if (disposed || !currentNav() || activeCard() !== card || card.sessionId !== targetSessionId) return true;
          const classified = classifyStDeleteMessageError(error);
          if (classified.kind === 'no-receipt') {
            const snap = await api.play.read(playInput(card)).then(unwrap).catch(() => null);
            if (disposed || !currentNav() || activeCard() !== card || card.sessionId !== targetSessionId) return true;
            if (snap) {
              applySnapshot(card, snap);
              await refreshSessions(card);
              render();
              showToast(describeStDeleteReconcileRead(snap, message.id, expectedRevision));
            } else {
              showToast('未收到删除回执且暂时无法重读原档，请稍后刷新核对，切勿盲目重试。');
            }
            return true;
          }
          showToast(classified.message);
          render();
          return true;
        } finally {
          host.playDeleteBusy = false;
        }
      } else if (op === 'guided-regen') {
        state.sheet = {
          type: 'guided-regen',
          title: '带意见重写本楼',
          payload: { msgId: message.id, floor: message.floor || 1, cardId: card.id }
        };
        render();
        return true;
      } else if (['retry-settlement', 'retry-options', 'retry-chronicler'].includes(op)) {
        const stage = op === 'retry-settlement' ? 'settlement' : op === 'retry-options' ? 'options' : 'chronicler';
        const sessionId = card.sessionId;
        const at = card.runtimeId === 'agent-tavern', play = host.snapshots[card.id];
        const current = () => !disposed && activeCard() === card && !host.trial?.closing && card.sessionId === sessionId &&
          host.snapshots[card.id] === play;
        const retry = { sessionId, current };
        if (at) {
          if (state.isStreaming || host.atRetry || atEditor.current || atEditor.busy) return true;
          if (host.atStageReview.notice(play)) { showToast('请先核对上次操作。'); return true; }
          const issue = atSettlementIssue(play);
          if (stage === 'settlement' ? issue?.turnId !== message.id : issue) return true;
          host.atRetry = retry;
          state.sheet = null; state.centerModal = null;
          render();
        }
        let receipt;
        try { receipt = await action(card, 'message:retry-stage', { messageId: message.id, stage, ...(at && { expectedRevision: play.revision }),
          ...(['options', 'chronicler'].includes(stage) && card.protocol === 'lw-work/v1' ? {
            branchId: card.branchId,
            turnId: message.turnId ?? card.lwChronicler?.turnId,
            turnNumber: message.turnNumber ?? card.lwChronicler?.turnNumber
          } : {}) }); }
        catch (error) {
          if (at && !current()) return true;
          if ((at || stage === 'settlement') && sessionId === card.sessionId) {
            const fresh = await api.play.read({ ...playInput(card), ...(at && { requestId: retry.requestId,
              branchId: memoryBranch(card) }) }).then(unwrap).catch(() => null);
            if (at && !current()) return true;
            if (at) host.atStageReview.remember(play, retry.requestId, fresh);
            if (fresh && sessionId === card.sessionId && (!at || sameAtSession(play, fresh))) {
              applySnapshot(card, fresh);
              render();
              const review = at && host.atStageReview.notice(fresh);
              if (review) { showToast(review.message); return true; }
              if (at && stage === 'settlement' && fresh.requestOutcome?.state === 'terminal') {
                showToast(atSettlementResult(play, fresh, retry.requestId ?? null));
                return true;
              }
              if (at && stage === 'options' && fresh.requestOutcome?.requestId === retry.requestId && fresh.requestOutcome.outcome === 'completed') {
                showToast('已取回本轮行动建议。');
                return true;
              }
            }
          }
          throw error;
        } finally {
          if (host.atRetry === retry) { host.atRetry = null; if (!disposed && activeCard() === card) render(); }
        }
        if (receipt?.skipped || card.sessionId !== sessionId || activeCard() !== card) return true;
        state.sheet = null; state.centerModal = null;
        showToast(stage === 'chronicler' && card.protocol === 'lw-work/v1' ? lwStageResult(receipt)
          : at && stage === 'settlement' ? atSettlementResult(play, receipt) : '已完成本阶段独立重算（正文未变）');
      } else {
        const result = await action(card, op === 'regen' ? 'message:regenerate' : 'message:continue', { messageId: message.id });
        if (result?.skipped) return true;
        if (result?.messageMutation?.confirmation?.confirmationId) await action(card, 'message:confirm', { confirmationId: result.messageMutation.confirmation.confirmationId });
      }
      render(); return true;
    }
    if (name === 'save-msg-edit') {
      const messageId = data('msg-id') || state.activeMsgActionsId;
      if (card.runtimeId === 'agent-tavern') {
        if (!state.sheet?.payload?.atEdit || atEditor.busy || atEditor.current?.messageId !== messageId) return true;
        try {
          const outcome = await atEditor.save();
          if (activeCard() !== card || !outcome) return true;
          if (outcome.saved) {
            state.sheet = null;
            applySnapshot(card, outcome.saved);
            render();
            showToast(atSettlementIssue(outcome.saved) ? '原文已修订，请在原楼完成补算。' : '原文已修订，已结算的状态保持不变。');
          } else renderSheet();
        } catch (error) {
          if (activeCard() === card && atEditor.current) { renderSheet(); showToast(error); }
        }
        return true;
      }
      await action(card, 'message:save-edit', { editId: host.snapshots[card.id]?.messageMutation?.editor?.editId, text: field('m-edit-msg-body') }); state.sheet = null; render(); return true;
    }
    if (name === 'mem-v1-tab') {
      const col = data('collection');
      const vm = ensureMobileMemoryV1State(card);
      if (vm && col) {
        vm.collection = col;
        state.swipedKey = null;
        await refreshMemoryV1(card, { describeFirst: false, offset: 0, append: false, collection: col });
        render();
      }
      return true;
    }
    if (name === 'mem-v1-load-more') {
      const vm = ensureMobileMemoryV1State(card);
      if (vm && !vm.loading) {
        await refreshMemoryV1(card, { describeFirst: false, offset: Number(vm.offset || 0), append: true });
        render();
      }
      return true;
    }
    if (name === 'mem-v1-toggle-sources') {
      const vm = ensureMobileMemoryV1State(card);
      if (vm) {
        vm.sourcesOpen = !vm.sourcesOpen;
        render();
        if (vm.sourcesOpen) await refreshMemoryV1Sources(card, { offset: 0, append: false });
      }
      return true;
    }
    if (name === 'mem-v1-sources-search-run') {
      const vm = ensureMobileMemoryV1State(card);
      if (vm) {
        const inp = document.getElementById('m-mem-v1-sources-search');
        if (inp) vm.sourcesQuery = inp.value || '';
        await refreshMemoryV1Sources(card, { offset: 0, append: false });
      }
      return true;
    }
    if (name === 'mem-v1-sources-more') {
      const vm = ensureMobileMemoryV1State(card);
      if (vm && !vm.sourcesLoading) {
        await refreshMemoryV1Sources(card, { offset: Number(vm.sourcesOffset || 0), append: true });
      }
      return true;
    }
    if (name === 'mem-v1-open-detail') {
      const memId = data('mem-id');
      const vm = ensureMobileMemoryV1State(card);
      if (!vm || !memId) return true;
      const found = vm.items.find(it => it.id === memId) || null;
      vm.detailItem = found;
      vm.detailLoading = Boolean(found && ['entities', 'relationships'].includes(found.collection));
      state.swipedKey = null;
      state.sheet = { type: 'memory-v1-detail', title: found?.title || '记忆详情', payload: { cardId: card.id, memId } };
      renderSheet();
      if (found && ['entities', 'relationships'].includes(found.collection)) {
        try {
          const full = unwrap(await api.memory.get({ bindingId: vm.bindingId, id: memId }));
          if (state.sheet?.type === 'memory-v1-detail' && state.sheet.payload?.memId === memId) {
            vm.detailItem = full || found;
          }
        } finally {
          vm.detailLoading = false;
          if (state.sheet?.type === 'memory-v1-detail' && state.sheet.payload?.memId === memId) renderSheet();
        }
      }
      return true;
    }
    if (name === 'mem-v1-open-note-sheet') {
      const vm = ensureMobileMemoryV1State(card);
      if (!vm) return true;
      const memId = data('mem-id');
      const existing = memId ? (vm.detailItem?.id === memId ? vm.detailItem : vm.items.find(it => it.id === memId)) : null;
      if (!existing && !hasCapabilityAction(vm.capabilities, 'createNote')) {
        showToast('当前存档暂不支持新建手记');
        return true;
      }
      if (existing && !hasItemAction(existing, vm.capabilities, 'editNote')) return true;
      state.sheet = {
        type: 'memory-v1-note',
        title: existing ? '编辑本局手记' : '新建本局手记',
        payload: {
          cardId: card.id,
          mode: existing ? 'edit' : 'create',
          memId: existing?.id || '',
          title: existing?.title || '',
          text: existing?.displayText || '',
          recallPinned: existing ? Boolean(existing.controls?.recallPinned) : false,
          initialRecallPinned: existing ? Boolean(existing.controls?.recallPinned) : false,
          sourceChanged: Boolean(existing?.sources?.[0]?.state === 'changed')
        }
      };
      renderSheet();
      return true;
    }
    if (name === 'mem-v1-save-note') {
      const vm = ensureMobileMemoryV1State(card);
      const pl = state.sheet?.payload;
      if (!vm || !pl) return true;
      const title = (document.getElementById('m-v1-note-title')?.value || '').trim();
      const text = (document.getElementById('m-v1-note-text')?.value || '').trim();
      const recallEl = document.getElementById('m-v1-note-recall');
      const recallPinned = recallEl ? Boolean(recallEl.checked) : false;
      if (!title) { showToast('请填写手记标题'); return true; }
      if (!text) { showToast('请填写手记正文'); return true; }
      const capturedVm = vm;
      const capturedBindingId = vm.bindingId;
      try {
        const payload = pl.mode === 'edit'
          ? { bindingId: capturedBindingId, expectedRevision: capturedVm.snapshotRevision, requestId: makeMemoryRequestId('m-edit-note'), action: 'editNote', id: pl.memId, title, text, recallPinned }
          : { bindingId: capturedBindingId, expectedRevision: capturedVm.snapshotRevision, requestId: makeMemoryRequestId('m-create-note'), action: 'createNote', title, text, recallPinned: capturedVm.capabilities?.recall?.enabled ? recallPinned : false };
        const res = unwrap(await api.memory.mutate(payload));
        if (!isCurrentMobileMemoryV1(capturedVm, capturedBindingId)) return true;
        if (res?.snapshotRevision) capturedVm.snapshotRevision = res.snapshotRevision;
        state.sheet = null;
        capturedVm.collection = 'notes';
        await refreshMemoryV1(card, { describeFirst: false, offset: 0, append: false, collection: 'notes' });
        if (!isCurrentMobileMemoryV1(capturedVm, capturedBindingId)) return true;
        render();
        showToast(pl.mode === 'edit' ? '手记修改已保存' : '已新增本局手记');
      } catch (error) {
        if (!isCurrentMobileMemoryV1(capturedVm, capturedBindingId)) return true;
        await handleMobileMemoryV1Error(card, error, { expectedVm: capturedVm, expectedBindingId: capturedBindingId });
      }
      return true;
    }
    if (['mem-v1-pin-display', 'mem-v1-pin-recall', 'mem-v1-suppress', 'mem-v1-restore', 'mem-v1-undo-edit'].includes(name)) {
      const vm = ensureMobileMemoryV1State(card);
      const memId = data('mem-id') || state.sheet?.payload?.memId;
      const target = vm?.detailItem?.id === memId ? vm.detailItem : vm?.items?.find(it => it.id === memId);
      if (!vm || !target) return true;
      const actionMap = {
        'mem-v1-pin-display': 'pinDisplay',
        'mem-v1-pin-recall': 'pinRecall',
        'mem-v1-suppress': 'suppressRecall',
        'mem-v1-restore': 'restore',
        'mem-v1-undo-edit': 'undoEdit'
      };
      const backendAction = actionMap[name];
      if (!hasItemAction(target, vm.capabilities, backendAction)) return true;
      const capturedVm = vm;
      const capturedBindingId = vm.bindingId;
      try {
        const payload = { bindingId: capturedBindingId, expectedRevision: capturedVm.snapshotRevision, requestId: makeMemoryRequestId(`m-${backendAction}`), action: backendAction, id: target.id };
        if (backendAction === 'pinDisplay') payload.value = !target.controls?.displayPinned;
        if (backendAction === 'pinRecall') payload.value = !target.controls?.recallPinned;
        const res = unwrap(await api.memory.mutate(payload));
        if (!isCurrentMobileMemoryV1(capturedVm, capturedBindingId)) return true;
        if (res?.snapshotRevision) capturedVm.snapshotRevision = res.snapshotRevision;
        if (res?.item && capturedVm.detailItem?.id === target.id) capturedVm.detailItem = { ...capturedVm.detailItem, ...res.item };
        state.swipedKey = null;
        await refreshMemoryV1(card, { describeFirst: false, offset: 0, append: false });
        if (!isCurrentMobileMemoryV1(capturedVm, capturedBindingId)) return true;
        render();
        if (state.sheet?.type === 'memory-v1-detail') renderSheet();
        const toastMap = {
          pinDisplay: payload.value ? '已列表置顶' : '已取消列表置顶',
          pinRecall: payload.value ? '已开启 AI 优先记住' : '已改为仅自己可见',
          suppressRecall: '已暂停召回（原楼未删除）',
          restore: '已恢复召回',
          undoEdit: '已撤销最近一次文字编辑'
        };
        showToast(toastMap[backendAction] || '操作已完成');
      } catch (error) {
        if (!isCurrentMobileMemoryV1(capturedVm, capturedBindingId)) return true;
        await handleMobileMemoryV1Error(card, error, { expectedVm: capturedVm, expectedBindingId: capturedBindingId });
      }
      return true;
    }
    if (name === 'mem-v1-config') {
      const vm = ensureMobileMemoryV1State(card);
      const key = data('key');
      if (!vm || !key || vm.configBusy) return true;
      const cur = key === 'recall' ? Boolean(vm.capabilities?.recall?.enabled)
        : key === 'preferences' ? Boolean(vm.capabilities?.preferences?.enabled)
        : key === 'automatic' ? Boolean(vm.capabilities?.summary?.automatic) : false;
      const nextVal = !cur;
      if (key === 'automatic' && nextVal) {
        vm.automaticConfirmOpen = true;
        render();
        return true;
      }
      vm.configBusy = true; render();
      const capturedVm = vm;
      const capturedBindingId = vm.bindingId;
      const writeSeq = ++memoryV1WriteSeq;
      try {
        const res = unwrap(await api.memory.configure({ bindingId: capturedBindingId, expectedRevision: capturedVm.snapshotRevision, requestId: makeMemoryRequestId(`m-cfg-${key}`), [key]: nextVal }));
        if (!isCurrentMobileMemoryV1(capturedVm, capturedBindingId)) return true;
        if (res?.memoryCapabilities) {
          capturedVm.capabilities = structuredClone(res.memoryCapabilities);
          capturedVm.snapshotRevision = res.snapshotRevision || capturedVm.snapshotRevision;
          if (host.snapshots[card.id]?.archiveBinding?.bindingId === capturedBindingId) {
            host.snapshots[card.id].archiveBinding = {
              ...host.snapshots[card.id].archiveBinding,
              snapshotRevision: capturedVm.snapshotRevision,
              memoryCapabilities: structuredClone(res.memoryCapabilities)
            };
          }
        }
        await refreshMemoryV1(card, { describeFirst: false, offset: 0, append: false });
        if (!isCurrentMobileMemoryV1(capturedVm, capturedBindingId)) return true;
        const lbl = { recall: 'ST 记忆增强', preferences: '应用游玩偏好', automatic: '自动整编剧情日记' }[key] || '记忆设置';
        showToast(`${lbl}已${nextVal ? '开启' : '关闭'}`);
      } catch (error) {
        if (!isCurrentMobileMemoryV1(capturedVm, capturedBindingId)) return true;
        await handleMobileMemoryV1Error(card, error, { expectedVm: capturedVm, expectedBindingId: capturedBindingId });
      } finally {
        if (isCurrentMobileMemoryV1(capturedVm, capturedBindingId) && writeSeq === memoryV1WriteSeq) {
          capturedVm.configBusy = false;
          render();
        }
      }
      return true;
    }
    if (name === 'mem-v1-auto-cancel') {
      if (state.storyMemoryV1) { state.storyMemoryV1.automaticConfirmOpen = false; render(); }
      return true;
    }
    if (name === 'mem-v1-auto-confirm') {
      const vm = ensureMobileMemoryV1State(card);
      if (!vm || vm.configBusy) return true;
      vm.automaticConfirmOpen = false;
      vm.configBusy = true; render();
      const capturedVm = vm;
      const capturedBindingId = vm.bindingId;
      const writeSeq = ++memoryV1WriteSeq;
      try {
        const res = unwrap(await api.memory.configure({ bindingId: capturedBindingId, expectedRevision: capturedVm.snapshotRevision, requestId: makeMemoryRequestId('m-cfg-auto'), automatic: true }));
        if (!isCurrentMobileMemoryV1(capturedVm, capturedBindingId)) return true;
        if (res?.memoryCapabilities) {
          capturedVm.capabilities = structuredClone(res.memoryCapabilities);
          capturedVm.snapshotRevision = res.snapshotRevision || capturedVm.snapshotRevision;
          if (host.snapshots[card.id]?.archiveBinding?.bindingId === capturedBindingId) {
            host.snapshots[card.id].archiveBinding = {
              ...host.snapshots[card.id].archiveBinding,
              snapshotRevision: capturedVm.snapshotRevision,
              memoryCapabilities: structuredClone(res.memoryCapabilities)
            };
          }
        }
        await refreshMemoryV1(card, { describeFirst: false, offset: 0, append: false });
        if (!isCurrentMobileMemoryV1(capturedVm, capturedBindingId)) return true;
        showToast('已开启自动整编剧情日记');
      } catch (error) {
        if (!isCurrentMobileMemoryV1(capturedVm, capturedBindingId)) return true;
        await handleMobileMemoryV1Error(card, error, { expectedVm: capturedVm, expectedBindingId: capturedBindingId });
      } finally {
        if (isCurrentMobileMemoryV1(capturedVm, capturedBindingId) && writeSeq === memoryV1WriteSeq) {
          capturedVm.configBusy = false;
          render();
        }
      }
      return true;
    }
    if (name === 'mem-v1-summarize-open') {
      if (state.storyMemoryV1?.active) { state.storyMemoryV1.summarizeConfirmOpen = true; render(); }
      return true;
    }
    if (name === 'mem-v1-summarize-cancel') {
      if (state.storyMemoryV1) { state.storyMemoryV1.summarizeConfirmOpen = false; render(); }
      return true;
    }
    if (name === 'mem-v1-summarize-confirm') {
      const vm = ensureMobileMemoryV1State(card);
      if (!vm) return true;
      vm.summarizeConfirmOpen = false; render();
      const capturedVm = vm;
      const capturedBindingId = vm.bindingId;
      try {
        const res = unwrap(await api.memory.summarize({ bindingId: capturedBindingId, expectedRevision: capturedVm.snapshotRevision, requestId: makeMemoryRequestId('m-sum'), confirmModel: true }));
        if (!isCurrentMobileMemoryV1(capturedVm, capturedBindingId)) return true;
        if (res?.status === 'current' || res?.calls === 0) {
          showToast('当前已录剧情均已覆盖，暂无需要新整理的内容。');
          render();
          return true;
        }
        capturedVm.summarizeJob = res;
        render();
        if (res?.status === 'running') {
          showToast(`已启动剧情日记整理（${res.sourceCount || 0} 楼），完成后将自动刷新。`);
          pollMobileMemoryV1Job(card, capturedBindingId, res.jobId);
        } else if (res?.status === 'completed') {
          await refreshMemoryV1(card, { describeFirst: true, offset: 0, append: false });
          if (!isCurrentMobileMemoryV1(capturedVm, capturedBindingId)) return true;
          render();
          showToast('剧情日记已生成。');
        }
      } catch (error) {
        if (!isCurrentMobileMemoryV1(capturedVm, capturedBindingId)) return true;
        await handleMobileMemoryV1Error(card, error, { retryRefresh: error?.code === 'MEMORY_STALE' || error?.code === 'PLAY_ARCHIVE_RETIRED', expectedVm: capturedVm, expectedBindingId: capturedBindingId });
      }
      return true;
    }
    if (name === 'mem-v1-resolve-source') {
      const vm = ensureMobileMemoryV1State(card);
      const ref = data('src-ref');
      const srcState = data('src-state') || 'available';
      const label = data('src-label') || '';
      if (!vm || !ref) return true;
      if (srcState !== 'available') {
        showToast(srcState === 'changed' ? '来源原楼已改写，手记内容已保留。' : '该来源原楼当前不可用。');
        return true;
      }
      const bindingId = vm.bindingId;
      const cardId = card.id;
      const initSnap = host.snapshots[cardId];
      const runtimeId = card.runtimeId || initSnap?.runtimeId || null;
      const sessionId = card.sessionId || initSnap?.sessionId || null;
      const branchId = initSnap?.branchId ?? initSnap?.archiveBinding?.scope?.branchId ?? null;
      const originRevision = String(initSnap?.revision ?? '');
      const originRoute = state.routeStack.at(-1);
      const reqId = ++memoryV1SourceResolveSeq;
      const matchesScope = () => {
        const liveCard = getCard(cardId);
        const liveSnap = host.snapshots[cardId];
        return !disposed &&
          currentMemoryV1Binding(liveCard)?.bindingId === bindingId &&
          (liveCard?.runtimeId || liveSnap?.runtimeId || null) === runtimeId &&
          (liveCard?.sessionId || liveSnap?.sessionId || null) === sessionId &&
          (liveSnap?.branchId ?? liveSnap?.archiveBinding?.scope?.branchId ?? null) === branchId &&
          String(liveSnap?.revision ?? '') === originRevision;
      };
      const matchesRequest = () => reqId === memoryV1SourceResolveSeq && state.routeStack.at(-1) === originRoute && matchesScope();
      try {
        const target = await resolveMemorySourceTarget(api, bindingId, { ref, state: srcState, label });
        if (!matchesRequest()) return true;
        if (!target) { showToast('无法定位该记忆对应的原楼。'); return true; }
        const liveCard = getCard(cardId);
        const msgs = Array.isArray(liveCard?.messages) ? liveCard.messages : [];
        const targetMessageId = typeof target.messageId === 'string' && target.messageId.trim() ? target.messageId : '';
        const targetTurnId = typeof target.turnId === 'string' && target.turnId.trim() ? target.turnId : '';
        let idx = targetMessageId
          ? msgs.findIndex(m => m.id === targetMessageId)
          : (targetTurnId ? msgs.findIndex(m => m.turnId === targetTurnId || m.id === targetTurnId) : -1);
        let floor = idx >= 0 ? (msgs[idx].floor || idx + 1) : null;
        if (floor == null && (targetMessageId || targetTurnId) && supportsHistory(host, 'historyPage', host.snapshots[cardId]) && typeof api?.play?.historyPage === 'function') {
          const histInput = historyInput(host.snapshots[cardId]);
          if (histInput) {
            try {
              const page = unwrap(await api.play.historyPage({ ...histInput, limit: 60 }));
              if (!matchesRequest()) return true;
              verifyBranchTreeHeader(histInput, page);
              const pageMsgs = Array.isArray(page?.messages) ? page.messages : [];
              const hit = targetMessageId
                ? pageMsgs.find(m => m?.messageId === targetMessageId)
                : pageMsgs.find(m => m?.turnId === targetTurnId || m?.messageId === targetTurnId);
              if (hit && typeof hit.messageId === 'string' && hit.messageId.trim()) {
                const reIdx = msgs.findIndex(m => m.id === hit.messageId);
                if (reIdx >= 0) {
                  idx = reIdx;
                  floor = msgs[reIdx].floor || reIdx + 1;
                }
              }
            } catch {
              // stale or mismatched historyPage must be discarded silently without leaving the memory page
              return true;
            }
          }
        }
        if (idx < 0 && floor == null) {
          showToast('当前存档未能精确定位该记忆对应的原楼，已停留在当前页面。');
          return true;
        }
        if (floor && msgs.length > 0) {
          const vis = (state.playVisibleFloorsByCard ||= {});
          const needCount = msgs.length - Math.max(0, floor - 2);
          if (Number(vis[cardId] || 0) < needCount) vis[cardId] = Math.max(msgs.length, needCount);
        }
        state.sheet = null;
        if (floor) state.pendingPlayScrollFloor = { cardId, sessionId, floor, latest: false };
        let existingPlayIdx = -1;
        for (let i = state.routeStack.length - 1; i >= 0; i--) {
          const rt = state.routeStack[i];
          if (rt?.name === 'play-room' && rt.params?.cardId === cardId) { existingPlayIdx = i; break; }
        }
        if (existingPlayIdx >= 0 && existingPlayIdx < state.routeStack.length - 1) {
          state.routeStack.splice(existingPlayIdx + 1);
          render();
        } else {
          await pushRoute('play-room', { cardId });
        }
        setTimeout(() => {
          const topRoute = state.routeStack.at(-1);
          if (reqId !== memoryV1SourceResolveSeq || topRoute?.name !== 'play-room' || topRoute.params?.cardId !== cardId || !matchesScope()) return;
          const escSel = v => (typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(String(v)) : String(v).replace(/["\\]/g, '\\$&'));
          const byId = target.messageId
            ? (document.querySelector(`[data-message-id="${escSel(target.messageId)}"]`) || document.querySelector(`[data-msg-id="${escSel(target.messageId)}"]`))
            : null;
          const byFloor = floor ? document.querySelector(`[data-floor="${floor}"]`) : null;
          const node = byId || byFloor;
          if (node) {
            node.scrollIntoView({ behavior: 'smooth', block: 'center' });
            showToast(target.isRange ? `已定位至 ${target.label || '剧情日记'} 起始原楼` : `已定位至 ${target.label || `第 ${floor} 楼`}`);
          } else {
            showToast(floor ? `该记忆来自 ${target.label || `第 ${floor} 楼`}，当前窗口仅展示最近楼层。` : '已返回游玩页。');
          }
        }, 110);
      } catch (error) {
        if (!matchesRequest()) return true;
        await handleMobileMemoryV1Error(card, error, { retryRefresh: error?.code === 'MEMORY_SOURCE_CHANGED' || error?.code === 'PLAY_ARCHIVE_RETIRED' });
      }
      return true;
    }
    if (name === 'memory-open-workshop-approval') {
      const target = getCard(data('card-id') || state.wsCardId || state.activeCardId);
      if (!target) return true;
      state.wsCardId = target.id;
      await pushRoute('workshop-sub', { cardId: target.id, sub: 'ws2-memory' });
      return true;
    }
    if (['memory-add', 'memory-toggle-pin', 'memory-toggle-mute', 'save-memory-edit', 'memory-del'].includes(name)) {
      if (name === 'memory-add' && currentMemoryV1Binding(card)) {
        const vm = ensureMobileMemoryV1State(card);
        if (!hasCapabilityAction(vm.capabilities, 'createNote')) { showToast('当前存档暂不支持新建手记'); return true; }
        state.sheet = {
          type: 'memory-v1-note',
          title: '新建本局手记',
          payload: { cardId: card.id, mode: 'create', memId: '', title: '', text: '', recallPinned: false, initialRecallPinned: false, sourceChanged: false }
        };
        renderSheet();
        return true;
      }
      const bindingId = host.snapshots[card.id]?.archiveBinding?.bindingId;
      const id = data('mem-id') || state.sheet?.payload?.memId;
      const memory = Object.values(state.memoriesBySystem).flat().find(row => row.id === id);
      if (name === 'memory-add') await api.archive.create({ kind: 'player_note', title: '新建玩家手记', text: '记录关键人物线索或约束条件……', pinned: false }, bindingId);
      if (name === 'memory-toggle-pin') await api.archive.update(id, { pinned: !memory.pinned }, bindingId);
      if (name === 'memory-toggle-mute') { if (memory.muted) await api.archive.restore(id, bindingId); else await api.archive.suppress(id, {}, bindingId); }
      if (name === 'save-memory-edit') await api.archive.update(id, { title: field('m-edit-mem-title'), text: field('m-edit-mem-content') }, bindingId);
      if (name === 'memory-del') throw new Error('当前档案接口只支持屏蔽与恢复，没有删除接口；请使用屏蔽');
      state.swipedKey = null; state.sheet = null; await refreshMemory(card); render(); return true;
    }
    if (name === 'open-author-panel-sheet') { host.panelOpen = true; state.sheet = { type: 'lw-live', title: card.lwUi?.title || '卡片面板' }; renderSheet(); afterRender(document); return true; }
    if (name === 'lw-mobile-size') { state.sheet.full = !state.sheet.full; renderSheet(); afterRender(document); return true; }
    if (name === 'open-sandbox-play') {
      const target = getCard(data('card-id') || state.wsCardId);
      if (host.trial || host.openingTrial || state.isStreaming) return true;
      if (target.runtimeId === 'cooperative-rp-runtime') throw new Error('LW 作品包不支持角色卡试玩');
      host.openingTrial = true;
      try {
        if (state.routeStack.at(-1)?.name !== 'workshop-card') {
          state.wsCardId = target.id;
          await pushRoute('workshop-card', { cardId: target.id });
          if (state.routeStack.at(-1)?.name !== 'workshop-card') return true;
        }
        const route = state.routeStack.at(-1);
        const controls = element.closest('.m-ws-draft');
        const choice = state.workshopTrialChoice;
        const current = () => !disposed && state.routeStack.at(-1) === route && state.wsCardId === target.id &&
          state.workshopTrialChoice === choice;
        const engine = target.projectId && controls?.querySelector('[data-guided-engine]')?.value;
        const opening = controls?.querySelector('[data-trial-opening]')?.value;
        const edition = controls?.dataset.trialEdition;
        if (target.projectId && !engine) throw new Error('请先选择本次试玩引擎。');
        if (!await ensureRegisteredDraft(target, route) || !current()) return true;
        const draft = await reviewedDraft(target);
        if (!current()) return true;
        if (edition && edition !== trialChoice(target, draft)?.key) {
          render();
          showToast('草稿已更新，请核对开场和引擎后再试玩。');
          return true;
        }
        if (opening === undefined && trialOpenings(draft.card).length > 1) {
          document.querySelector('.m-ws-draft [data-trial-opening]')?.focus();
          showToast('这份草稿有多个开场，请选好后再点「隔离试玩」。');
          return true;
        }
        const source = scope(target), revisions = trialRequest(draft, opening);
        if (engine) revisions.engine = engine;
        const snapshot = unwrap(await api.workshopTrial.open(source, revisions));
        const mismatch = !trialMatchesDraft(snapshot, source, revisions.engine || source.runtimeId, revisions, host.workshop[target.id]);
        if (!current() || mismatch) {
          await api.workshopTrial.close(playInput(snapshot));
          if (!current()) return true;
          throw new Error('试玩回执与预览草稿不一致，请重新核对');
        }
        const trialCard = { ...draft.view, id: `trial::${snapshot.trial.id}`, runtimeId: snapshot.runtimeId,
          systemId: systemId(snapshot.runtimeId), workId: snapshot.workId,
          messages: [], wsExt: { ...draft.view.wsExt }, branches: [] };
        delete trialCard.cardCapabilities;
        host.trial = { card: trialCard, previousCardId: state.activeCardId, previousAttachments: state.playAttachments };
        state.playAttachments = [];
        applySnapshot(trialCard, snapshot);
        state.activeCardId = state.sandboxTrialCardId = trialCard.id;
        await pushRoute('play-room', { cardId: trialCard.id });
      } finally { host.openingTrial = false; }
      return true;
    }
    if (name === 'sandbox-auto-trial') {
      const trial = host.trial;
      if (!trial || state.isStreaming) return true;
      for (const text of ['我观察眼前的人物和环境，寻找互动入口。', '我询问场景中的规则并选择一个小行动。', '我执行行动并检查它造成的变化。']) {
        if (host.trial !== trial || trial.closing) return true;
        await sendPlayMessage(text);
        if (trial.stopped) return true;
        if (trial.card.settlement?.status === 'failed') throw new Error('本轮试玩结算失败，已停止自动试玩');
      }
      showToast('已试玩 3 轮，请核对正文与状态'); return true;
    }
    if (name === 'sandbox-back-workshop') {
      await closeTrial(); return true;
    }
    if (name === 'open-sandbox-sync-sheet') {
      const sheet = state.sheet;
      const payload = sheet?.payload || {};
      const cardId = payload.cardId || data('card-id') || state.activeCardId;
      const origin = payload.origin || null;
      const receipt = payload.receipt || null;
      const { target, memoryScope } = currentSave(cardId, origin);
      const isSt = memoryScope.runtimeId === 'sillytavern';
      const sourceWorkId = isSt ? memoryScope.workId : (receipt?.workId || target.workId);
      const preview = unwrap(await api.workshop('saveCardSyncPreview', { scope: memoryScope, sourceWorkId }));
      if (state.sheet !== sheet) return true;
      currentSave(cardId, memoryScope);
      if (!sameSave(memoryScope, preview.scope)) throw new Error('同步预览不属于当前存档，请重新核对');
      const expectedReceiptRev = isSt ? receipt?.version : receipt?.revision;
      if (preview.source.workId !== sourceWorkId || (receipt && expectedReceiptRev !== undefined && preview.source.revision !== expectedReceiptRev))
        throw new Error('采纳后作品又有变更，请从正式存档重新预览');
      state.sheet = {
        type: 'ws-sync',
        title: '核对存档差异',
        payload: { preview, cardId, scope: preview.scope, title: target.activeBranch, choices: {}, mode: 'apply' }
      };
      renderSheet(); return true;
    }
    if (name === 'sandbox-sync-book-page' || name === 'sandbox-sync-text-page') {
      const scopeKey = data('scope-key');
      const page = Number(data('page'));
      if (!scopeKey || !Number.isInteger(page) || page < 0) return true;
      if (state.sheet?.type === 'ws-sync') {
        const vs = (state.sheet.payload.viewState ||= { bookPages: {}, textPages: {} });
        if (name === 'sandbox-sync-book-page') vs.bookPages = { ...(vs.bookPages || {}), [scopeKey]: page };
        else vs.textPages = { ...(vs.textPages || {}), [scopeKey]: page };
        renderSheet();
        return true;
      }
      const vs = (state.wsDiffViewState ||= { bookPages: {}, textPages: {} });
      if (name === 'sandbox-sync-book-page') vs.bookPages = { ...(vs.bookPages || {}), [scopeKey]: page };
      else vs.textPages = { ...(vs.textPages || {}), [scopeKey]: page };
      render();
      return true;
    }
    if (name === 'sandbox-sync-choice') {
      const sheet = state.sheet;
      if (sheet?.type !== 'ws-sync' || sheet.busy) return true;
      const conflictId = data('conflict-id');
      const choice = data('choice');
      if (!conflictId || (choice !== 'local' && choice !== 'incoming')) return true;
      sheet.payload.choices = { ...(sheet.payload.choices || {}), [conflictId]: choice };
      renderSheet(); return true;
    }
    if (name === 'sandbox-sync-apply' || name === 'sandbox-sync-undo' || name === 'sandbox-sync-undo-confirm') {
      const sheet = state.sheet;
      const apply = name === 'sandbox-sync-apply';
      const undoConfirm = name === 'sandbox-sync-undo-confirm';
      if (apply && (sheet?.type !== 'ws-sync' || sheet.payload.mode === 'undo' || sheet.busy)) return true;
      if (name === 'sandbox-sync-undo' && (sheet?.type !== 'play-more' || sheet.busy)) return true;
      if (undoConfirm && (sheet?.type !== 'ws-sync' || sheet.payload.mode !== 'undo' || sheet.busy)) return true;
      const { preview, cardId, syncId } = sheet.payload;
      const origin = (apply || undoConfirm) ? sheet.payload.scope : sheet.payload.origin;
      const { target, memoryScope } = currentSave(cardId, origin);
      const isSt = memoryScope.runtimeId === 'sillytavern';
      const conflicts = apply ? (preview?.conflicts || []) : (undoConfirm ? (sheet.payload.conflicts || []) : []);
      const choices = sheet.payload.choices || {};
      if (conflicts.length && conflicts.some(c => choices[c.id] !== 'local' && choices[c.id] !== 'incoming')) {
        showToast('请先为每项冲突逐一做出选择'); return true;
      }
      sheet.busy = true;
      let shouldClose = true;
      try {
        if (apply) {
          const req = {
            scope: origin,
            sourceWorkId: preview.source.workId,
            expectedRevision: preview.revision,
            expectedSourceRevision: preview.source.revision,
            ...(conflicts.length ? { choices } : {})
          };
          const receipt = unwrap(await api.workshop('saveCardSyncApply', req));
          if (isSt) {
            if (receipt?.applied !== true) {
              sheet.payload.preview = receipt;
              sheet.payload.choices = {};
              sheet.busy = false;
              shouldClose = false;
              renderSheet();
              showToast('存在待确认冲突，尚未写入存档，请逐项选择后再次提交');
              return true;
            }
          } else if (!receipt?.synced || !receipt?.syncId) {
            throw new Error('本地服务未确认本次存档同步');
          }
        } else {
          let expectedRevision = sheet.payload.expectedRevision;
          let head = null;
          if (!undoConfirm) {
            if (!syncId || syncId !== data('sync-id')) throw new Error('本次同步已变化，请重新核对');
            head = await readSaveSync(sheet);
            if (state.sheet !== sheet) return true;
            if (head.activeSync?.syncId !== syncId) throw new Error('本次同步已被其他同步替换或撤销，请重新核对');
            expectedRevision = head.revision;
          }
          const req = {
            scope: origin,
            syncId,
            expectedRevision,
            ...(conflicts.length ? { choices } : {})
          };
          const receipt = unwrap(await api.workshop('saveCardSyncUndo', req));
          if (isSt) {
            if (receipt?.applied === false && Array.isArray(receipt?.conflicts)) {
              sheet.busy = false;
              shouldClose = false;
              state.sheet = {
                type: 'ws-sync',
                title: '核对撤回冲突',
                payload: {
                  mode: 'undo',
                  cardId,
                  scope: origin,
                  syncId,
                  expectedRevision: head?.revision ?? expectedRevision,
                  conflicts: receipt.conflicts,
                  currentVersion: head?.currentVersion ?? sheet.payload.currentVersion,
                  title: target.activeBranch,
                  choices: {}
                }
              };
              renderSheet();
              showToast('存在待确认撤回冲突，尚未写入存档，请逐项选择后再次提交');
              return true;
            }
            if (receipt?.applied !== true) throw new Error('本地服务未确认撤销本次同步');
          } else if (!receipt?.undone || receipt?.syncId !== syncId) {
            throw new Error('本地服务未确认撤销本次同步');
          }
        }
      } catch (error) {
        if (isUncertainReceiptError(error)) {
          sheet.busy = false;
          shouldClose = true;
          let statusMsg = '未收到写入回执，已向服务端核实存档状态（未重复提交）';
          try {
            const verified = unwrap(await api.workshop('saveCardSyncRead', { scope: origin }));
            const active = verified?.activeSync?.syncId ? `当前活跃同步 ${verified.activeSync.syncId}` : '当前无活跃同步';
            statusMsg = `连接异常未收到回执，已核实存档：版本 ${verified?.currentVersion || '未知'}，${active}，共 ${verified?.events?.length ?? 0} 条同步记录`;
          } catch (readErr) {
            statusMsg = `未收到回执且暂时无法核实存档状态，请稍后刷新核对（${readErr?.message || '读取失败'}）`;
          }
          if (state.sheet === sheet) { state.sheet = null; render(); }
          showToast(statusMsg);
          return true;
        }
        if (['REVISION_STALE', 'NATIVE_EDIT_CONFLICT', 'MIGRATION_BUSY', 'ST_WORLDBOOK_CHOICE', 'WORKSHOP_COPY_STALE'].includes(error?.code)) {
          sheet.payload.choices = {};
        }
        const classified = classifySaveCardSyncFailure(error);
        if (classified.kind === 'state-incompatible' || classified.kind === 'version-missing') {
          throw new Error(`${classified.title}：${classified.summary}`);
        }
        throw error;
      } finally {
        if (shouldClose && state.sheet === sheet) { state.sheet = null; render(); }
        else if (!shouldClose) sheet.busy = false;
      }
      const next = unwrap(await api.play.read({ ...scope(target), sessionId: memoryScope.sessionId }));
      if (sameSave(origin, next.memoryScope) && sameSave(origin, host.snapshots[cardId]?.memoryScope)) applySnapshot(target, next);
      render();
      showToast(apply ? '已同步到这一档，可在本局更多操作中撤销' : '已撤销同步，既有楼层和正文保留');
      return true;
    }
    if (name === 'ws-ms-save' || name === 'ws-snapshot-create') {
      const target = getCard(state.wsCardId);
      if (!target) return true;
      const savingMap = (state._wsMilestoneSavingByCard ||= Object.create(null));
      if (savingMap[target.id]) return true;
      savingMap[target.id] = true;
      try {
        await flushWorkshopInputs();
        const meta = host.workshop[target.id];
        if (meta?.conflict || meta?.saveError) {
          showToast('当前草稿存在未解决的保存冲突或错误，请先处理后再打持久里程碑');
          return true;
        }
        if (meta && !(Number(meta.revision) > 0)) {
          showToast('当前尚未产生草稿改动，请先修改并保存草稿后再打持久里程碑');
          render();
          return true;
        }
        const current = await milestones(target);
        if (!(Number(current?.revision) > 0)) {
          showToast('当前尚未产生草稿改动，请先修改并保存草稿后再打持久里程碑');
          render();
          return true;
        }
        const rawLabel = field('m-ws-ms-label');
        const label = name === 'ws-ms-save' ? String(rawLabel || '').trim() : (String(rawLabel || '').trim() || '手机端快照');
        if (!label) {
          showToast('请先输入里程碑标签');
          return true;
        }
        const savedMs = unwrap(await api.agents.saveMilestone({
          sessionId: current.sessionId,
          expectedRevision: current.revision,
          resumeCursor: { node: 'versions', from: 'mobile-v27' },
          label,
          stage: field('m-ws-ms-stage') || 'custom'
        }));
        const labelInput = document.querySelector('#m-ws-ms-label');
        if (labelInput && labelInput.value.trim() === label) labelInput.value = '';
        await loadWorkshop(target);
        await milestones(target);
        render();
        showToast(`已保存持久里程碑「${label}」（r${savedMs?.revision ?? state.wsMilestoneRevisionByCard[target.id] ?? current.revision}）`);
        return true;
      } finally {
        savingMap[target.id] = false;
      }
    }
    if (name === 'ws-restore-version' || name === 'ws-ms-request-rollback'
      || name === 'ws-ms-cancel-rollback' || name === 'ws-ms-confirm-rollback') {
      return handleMilestoneRollback(name, data);
    }
    if (name === 'at-toggle-model-habits') {
      const prev = state.atModelHabits ? { ...state.atModelHabits } : { enabled: false, familyOverride: 'auto' };
      const next = { enabled: !prev.enabled, familyOverride: prev.familyOverride || 'auto' };
      try {
        let mhRes = null;
        if (api.engineConfig?.saveModelHabits) mhRes = await api.engineConfig.saveModelHabits(next);
        else if (api.optionalRpc) mhRes = await api.optionalRpc('engineConfig', 'saveModelHabits', next);
        else throw new Error('当前宿主不支持跨模型防癖好设置');
        const verified = parseVerifiedModelHabitsReceipt(mhRes);
        if (!verified || !isMatchingModelHabitsReceipt(verified, next)) {
          throw new Error('未收到有效的防癖好设置保存回执，请刷新后核对');
        }
        state.atModelHabits = verified;
      } catch (err) {
        state.atModelHabits = prev;
        render();
        showToast(err?.message || '保存跨模型防癖好设置失败，已恢复原状态');
        return true;
      }
      render();
      showToast(state.atModelHabits.enabled ? '已启用跨模型防癖好纠偏（温和）' : '已关闭跨模型防癖好纠偏');
      return true;
    }
    if (name === 'lw-import-preset') {
      const revision = host.engine.revision;
      chooseLwPreset({ save: async entry => {
        await saveLwEntry(entry, revision); render(); showToast('已另存并启用活世界预设');
      }, error: error => showToast(error.message) });
      return true;
    }
    if (name === 'lw-quick-tier') {
      const form = lwForm(host.engine.lwPresets);
      if (form.tuning.tierPreference === data('effort')) return true;
      form.tuning.tierPreference = data('effort');
      await saveLwEntry(lwPresetForSave(host.engine.lwPresets, form));
      state.sheet = null; render(); showToast(`协作偏好已设为${lwTiers[form.tuning.tierPreference]}，下轮生效。`);
      return true;
    }
    if (name === 'st-block-import') {
      const input = document.createElement('input');
      input.type = 'file'; input.accept = '.json,application/json';
      input.onchange = async () => {
        if (!input.files.length) return;
        try {
          const stSys = state.systems.find(row => row.id === 'st');
          const beforeIds = new Set((stSys?.presets || []).map(p => p.id));
          const title = await importStPreset(input.files[0], api.engineConfig, host.engine.revision);
          await readSettings();
          const stAfter = state.systems.find(row => row.id === 'st');
          const imported = findNewlyImportedPreset(beforeIds, stAfter?.presets || [], title);
          if (imported) {
            state.stViewedPresetId = imported.id;
            await readSettings();
          }
          render();
          showToast(imported
            ? `已导入「${title}」，正在下方查看（未启用，当前全局生效预设未变更）`
            : `已导入「${title}」，选中后启用`);
        } catch (err) { showToast(err.message); }
      };
      input.click(); return true;
    }
    if (name === 'engine-view-st-preset') {
      const id = data('preset-id');
      const stSys = state.systems.find(row => row.id === 'st');
      const target = id && stSys?.presets?.find(p => p.id === id);
      if (!target) return true;
      state.stViewedPresetId = id;
      state.stSamplingResetPendingForId = null;
      await readSettings();
      render();
      showToast(target.active
        ? `正在查看当前生效预设：${target.name}`
        : `正在查看预设「${target.name}」（未启用，当前全局生效预设未变更）`);
      return true;
    }
    if (name === 'ws-wb-draft-agent-hint') {
      const card = getCard(state.wsCardId);
      const wbId = data('wb-id') || state.wsActiveWbId;
      const entry = card?.worldbook?.find(w => w.id === wbId);
      if (!card || !entry) {
        showToast('未找到当前世界书条目，未能预填需求');
        return true;
      }
      const rawAtCard = host.workshop?.[card.id]?.card || card;
      const hasStCompat = Boolean(rawAtCard?.stCompatibility || card.stCompatibility);
      const reqText = buildAtAgentHintDraftRequest({ entry, cardTitle: card.title || '', hasStCompat });
      const activeSess = getActiveWsSession(card.id);
      const activeSessId = activeSess?.id || 'default';
      const runKey = wsRunKey(card.id, activeSessId);
      const existingDraft = loadWorkshopInputDraft(runKey) || '';
      const nextDraft = appendDraftVerbatim(existingDraft, reqText);
      saveWorkshopInputDraft(runKey, nextDraft);
      state.wsDraftPrefill = { cardId: card.id, sessionId: activeSessId, text: nextDraft };
      state.routeStack = [{ name: 'workshop-agent', cardId: card.id }];
      render();
      showToast('已将起草需求填入工坊对话框（未自动发送，可继续编辑）');
      return true;
    }
    if (name.startsWith('st-block-')) {
      const stSys = state.systems.find(row => row.id === 'st');
      const selected = resolveStViewedPreset(stSys?.presets || [], state.stViewedPresetId);
      if (!selected) return true;
      editBlock(element, state.stGlobal.blocks, selected.preset, escapeHtml);
      const previewCard = document.getElementById('m-st-prompt-preview-card');
      const badgeEl = document.getElementById('m-st-prompt-stack-badge');
      if (previewCard || badgeEl) {
        const { rawOrderList, assembledRows, hasCustomOrder, skippedMissingDefCount } = buildStPromptPreviewRows(state.stGlobal.blocks);
        const skipNote = skippedMissingDefCount > 0 ? ` · 忽略 ${skippedMissingDefCount} 项缺失定义` : '';
        if (badgeEl) badgeEl.textContent = hasCustomOrder ? `已启用 ${assembledRows.length} / ${rawOrderList.length} 块` : '沿用原卡默认顺序';
        const titleEl = previewCard?.querySelector('#m-st-prompt-preview-title');
        if (titleEl) titleEl.textContent = `预设块顺序参考（本地零耗额 · 共 ${assembledRows.length} 项${skipNote}）`;
        const listEl = previewCard?.querySelector('#m-st-prompt-preview-list');
        if (listEl) {
          listEl.innerHTML = assembledRows.map((row, idx) => `
            <div style="display: flex; align-items: center; gap: 6px; padding: 5px 8px; border-radius: 8px; background: var(--bg-surface); font-size: 12px; min-width: 0;">
              <span style="color: var(--text-muted); font-size: 11px; flex: none;">${idx + 1}</span>
              <span class="m-tag" style="font-size: 10px; flex: none;">${row.roleTag}</span>
              <strong style="flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${escapeHtml(row.name)}</strong>
              <span style="color: var(--text-muted); font-size: 11px; flex: none;">${escapeHtml(row.posText)}</span>
              <span style="color: var(--text-muted); font-size: 11px; flex: none;">${escapeHtml(row.chars)}</span>
            </div>
          `).join('');
        }
      }
      return true;
    }
    if (name === 'save-engine-config') {
      const engineId = data('eng'), system = state.systems.find(row => row.id === engineId);
      if (engineId === 'agent-tavern') await saveAtOptions(api, system.atConfig, host.engine.atTuning, host.engine.revision);
      else if (engineId === 'coop') {
        await saveLwEntry(lwPresetForSave(host.engine.lwPresets, system.lwConfig));
        render(); showToast('已保存并启用活世界预设'); return true;
      } else {
        if (data('sub') === 'helper' || data('sub') === 'worldregex') { await readSettings(); render(); return true; }
        const selected = resolveStViewedPreset(system.presets, state.stViewedPresetId);
        if (!selected) throw new Error('请先选择 ST 预设');
        const global = state.stGlobal;
        const shouldResetSampling = state.stSamplingResetPendingForId === selected.id;
        const effectiveBasePreset = shouldResetSampling
          ? buildStSamplingResetPatch(selected.preset || {})
          : (selected.preset || {});
        const effectiveBaseGeneration = shouldResetSampling
          ? buildStGenerationSamplingResetPatch(selected.generation || {})
          : (selected.generation || {});
        const { preset: samplingPreset, generation: samplingGeneration } = buildPreservedStPresetSave({
          basePreset: effectiveBasePreset,
          baseGeneration: effectiveBaseGeneration,
          blocksPatch: savedBlocks(global.blocks),
          fields: {
            temperature: parseOptionalNumber(selected.temp, { min: 0, max: 2 }),
            topP: parseOptionalNumber(selected.topP, { min: 0, max: 1 }),
            contextLength: parseOptionalNumber(global.contextSize, { integer: true, min: 1 }),
            maxOutputTokens: parseOptionalNumber(global.maxTokens, { integer: true, min: 1 }),
            stream: parseOptionalBoolean(global.stream),
            scanDepth: parseOptionalNumber(global.wiScanDepth, { integer: true, min: 0, max: 100 }),
            wiBudgetPct: parseOptionalNumber(global.wiBudgetPct, { integer: true, min: 0, max: 100 }),
            wiBudgetCap: parseOptionalNumber(global.wiBudgetCap, { integer: true, min: 0 })
          }
        });
        const { preset: nextPreset, generation: nextGeneration } = applyStPresetWorldInfoSave({
          basePreset: samplingPreset,
          baseGeneration: samplingGeneration,
          fields: {
            wiMaxRecursionSteps: parseOptionalNumber(global.wiMaxRecursionSteps, { integer: true, min: 0, max: 10 }),
            wiRecursive: parseOptionalBoolean(global.wiRecursive),
            wiCaseSensitive: parseOptionalBoolean(global.wiCaseSensitive),
            wiMatchWholeWords: parseOptionalBoolean(global.wiMatchWholeWords)
          }
        });
        const saved = await api.engineConfig.savePreset({
          entry: { id: selected.id, name: selected.name, preset: nextPreset, generation: nextGeneration },
          expectedRevision: host.engine.revision
        });
        if (saved?.entry?.id !== selected.id) throw new Error('未收到预设保存回执。');
        state.stViewedPresetId = selected.id;
        state.stSamplingResetPendingForId = null;
        await readSettings(); render();
        showToast(selected.active ? '引擎配置已保存' : `已保存「${selected.name}」（未启用，当前全局生效预设未变更）`);
        return true;
      }
      await readSettings(); render(); showToast('引擎配置已保存'); return true;
    }
    if (name === 'lw-activate-preset' || name === 'engine-select-preset') {
      const id = data('preset-id');
      if (name.startsWith('lw')) await api.engineConfig.activateLwPreset({ id, expectedRevision: host.engine.revision });
      else {
        await api.engineConfig.activatePreset({ id, expectedRevision: host.engine.revision });
        state.stViewedPresetId = id;
        state.stSamplingResetPendingForId = null;
      }
      await readSettings(); render(); return true;
    }
    if (name === 'engine-reset-st-preset') {
      await api.engineConfig.activatePreset({ id: null, expectedRevision: host.engine.revision });
      state.stViewedPresetId = null;
      state.stSamplingResetPendingForId = null;
      await readSettings(); render(); showToast('已切回 ST 原味默认预设'); return true;
    }
    if (name === 'engine-delete-st-preset') {
      const id = data('preset-id');
      if (!id) return true;
      await api.engineConfig.deletePreset({ id, expectedRevision: host.engine.revision });
      if (state.stViewedPresetId === id) state.stViewedPresetId = null;
      if (state.stSamplingResetPendingForId === id) state.stSamplingResetPendingForId = null;
      await readSettings(); render(); showToast('已删除预设'); return true;
    }
    if (name === 'st-reset-sampling-defaults') {
      const stSys = state.systems.find(row => row.id === 'st');
      const selected = resolveStViewedPreset(stSys?.presets || [], state.stViewedPresetId);
      if (!selected) return true;
      state.stSamplingResetPendingForId = selected.id;
      selected.temp = '';
      selected.topP = '';
      state.stGlobal.contextSize = '';
      state.stGlobal.maxTokens = '';
      state.stGlobal.stream = null;
      render();
      showToast('已将采样参数恢复为「未指定 / 跟随默认」，请点底部「保存更改」以落盘');
      return true;
    }
    if (name === 'st-add-preset') {
      const id = `mobile-${Date.now()}`;
      const saved = unwrap(await api.engineConfig.savePreset({ entry: { id, name: '新 ST 预设', preset: { prompts: [] }, generation: {} }, expectedRevision: host.engine.revision }));
      try {
        await api.engineConfig.activatePreset({ id, expectedRevision: saved.revision });
      } catch (actErr) {
        await readSettings().catch(() => {});
        render();
        showToast(`预设已保存，但设为当前预设失败：${actErr?.message || '请手动启用'}`);
        return true;
      }
      state.stViewedPresetId = id;
      state.stSamplingResetPendingForId = null;
      await readSettings(); render(); return true;
    }
    if (name === 'st-toggle-compat') {
      const key = data('compat-key');
      const nextVal = !state.stGlobal.stCompat[key];
      const res = unwrap(await api.engineConfig.saveStCompat({ stCompat: { [key]: nextVal }, expectedRevision: host.engine.revision }));
      const check = verifyStCompatReceipt(key, nextVal, res);
      if (!check.ok) {
        render();
        throw new Error(check.error);
      }
      await readSettings(); render(); return true;
    }
    if (name === 'st-move-gwb' || name === 'st-move-regex') {
      const isGwb = name === 'st-move-gwb';
      const targetId = data(isGwb ? 'gwb-id' : 'rx-id');
      const dir = Number(data('dir'));
      const st = state.systems.find(row => row.id === 'st');
      const list = isGwb ? (state.stGlobal.globalWorldbooks || []) : (st?.globalRegexes || []);
      const nextIds = computeReorderedIds(list, targetId, dir);
      if (!nextIds) return true;
      const lockKey = isGwb ? 'gwb' : 'regex';
      if (!host._reorderInFlight) host._reorderInFlight = {};
      if (host._reorderInFlight[lockKey]) return true;
      const fn = isGwb ? api.engineConfig?.reorderWorldbooks : api.engineConfig?.reorderRegex;
      if (typeof fn !== 'function') {
        showToast(isGwb ? '当前宿主不支持调整全局世界书顺序' : '当前宿主不支持调整全局正则顺序');
        return true;
      }
      host._reorderInFlight[lockKey] = true;
      try {
        const res = unwrap(await fn({ ids: nextIds, expectedRevision: host.engine.revision }));
        if (!isVerifiedReorderReceipt(res, nextIds)) {
          throw new Error(isGwb ? '未收到有效的世界书排序回执，列表顺序未改动' : '未收到有效的正则排序回执，列表顺序未改动');
        }
        host.engine.revision = res.revision;
        await readSettings();
        render();
        showToast(isGwb ? '已更新全局世界书顺序' : '已更新全局正则执行顺序');
      } catch (err) {
        if (err?.code === 'ENGINE_CONFIG_STALE') {
          await readSettings().catch(() => {});
          render();
        }
        showToast(err?.message || (isGwb ? '调整全局世界书顺序失败' : '调整全局正则顺序失败'));
      } finally {
        host._reorderInFlight[lockKey] = false;
      }
      return true;
    }
    if (name === 'st-toggle-gwb' || name === 'st-delete-gwb') {
      const id = data('gwb-id'), entry = state.stGlobal.globalWorldbooks.find(row => row.id === id);
      if (name === 'st-delete-gwb') await api.engineConfig.deleteWorldbookBinding({ id, expectedRevision: host.engine.revision });
      else await api.engineConfig.setWorldbookEnabled({ id, enabled: !entry.selected, expectedRevision: host.engine.revision });
      await readSettings(); render(); return true;
    }
    if (name === 'st-inspect-gwb') {
      const result = unwrap(await api.engineConfig.readWorldbookContent({ id: data('gwb-id') }));
      const book = result?.book || result?.content || result;
      const entries = book?.entries;
      state.stGlobal.gwbPreview = { name: data('gwb-id'), entries: Array.isArray(entries) ? entries : Object.values(entries || {}) }; render(); return true;
    }
    if (name === 'st-import-gwb') {
      const input = document.createElement('input'); input.type = 'file'; input.accept = '.json';
      input.onchange = async () => { try {
        const file = input.files[0]; if (!file) return;
        await api.engineConfig.saveWorldbookBinding({ entry: { id: `mobile-wb-${Date.now()}`, name: file.name, enabled: true },
          book: JSON.parse(await file.text()), expectedRevision: host.engine.revision });
        await readSettings(); render();
      } catch (error) { report(error); } }; input.click(); return true;
    }
    if (name === 'st-import-regex') {
      const input = document.createElement('input'); input.type = 'file'; input.accept = '.json';
      input.onchange = async () => { try {
        const file = input.files[0]; if (!file) return;
        const imported = JSON.parse(await file.text());
        const entries = Array.isArray(imported) ? imported : [imported];
        let added = 0;
        const st = state.systems.find(row => row.id === 'st');
        for (const entry of entries) {
          if (!entry || typeof entry !== 'object') continue;
          const saved = unwrap(await api.engineConfig.saveRegex({ entry: { ...entry, id: entry.id || requestId() }, expectedRevision: host.engine.revision }));
          if (!isVerifiedSaveRegexReceipt(saved)) {
            throw new Error('当前宿主未确认保存该全局正则，导入已中止');
          }
          host.engine.revision = saved.revision;
          if (st) {
            st.globalRegexes = Array.isArray(st.globalRegexes) ? st.globalRegexes : [];
            const row = { ...saved.entry, ...normalizeStGlobalRegexRow(saved.entry) };
            const idx = st.globalRegexes.findIndex(r => r.id === saved.entry.id);
            if (idx >= 0) st.globalRegexes[idx] = row;
            else st.globalRegexes.push(row);
          }
          added++;
        }
        render();
        if (added > 0) {
          try { await readSettings(); render(); } catch { showToast?.(`已导入 ${added} 条全局正则，但刷新设置列表失败，请稍后重试`); return; }
          showToast?.(`已导入 ${added} 条全局正则`);
        } else {
          showToast?.('未在 JSON 中找到有效的正则规则');
        }
      } catch (error) { report(error); } }; input.click(); return true;
    }
    const openMobileStRegexModal = (initialEntry = null, capturedRevision = host.engine.revision) => {
      document.getElementById('rph-m-st-add-regex-modal')?.remove();
      const isEdit = Boolean(initialEntry && typeof initialEntry === 'object');
      const initName = isEdit ? String(initialEntry.scriptName ?? initialEntry.name ?? '') : '';
      const initFind = isEdit ? String(initialEntry.findRegex ?? initialEntry.regex ?? initialEntry.pattern ?? '') : '';
      const initReplace = isEdit ? String(initialEntry.replaceString ?? initialEntry.replacement ?? '') : '';
      const initScope = isEdit ? inferStGlobalRegexScopeMode(initialEntry) : 'display';
      const initPlacements = new Set(
        isEdit && Array.isArray(initialEntry.placement) && initialEntry.placement.length
          ? initialEntry.placement.map(Number).filter(n => Number.isInteger(n) && n > 0)
          : [2]
      );
      const titleText = isEdit ? '编辑全局正则' : '新增全局正则';
      const placementHtml = ST_REGEX_PLACEMENT_OPTIONS.map(opt => (
        `<label style="display:inline-flex;align-items:center;gap:4px;font-size:12px;">`
        + `<input type="checkbox" data-rx-placement="${opt.value}" ${initPlacements.has(opt.value) ? 'checked' : ''} />`
        + `<span>${escapeHtml(opt.label)}</span></label>`
      )).join('');
      const wrap = document.createElement('div');
      wrap.id = 'rph-m-st-add-regex-modal';
      wrap.style.cssText = 'position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,0.48);padding:16px;';
      wrap.innerHTML = `<div role="dialog" aria-modal="true" aria-label="${titleText}" style="width:min(400px,100%);background:var(--bg-elevated,#1f1f24);color:var(--text-primary,#f3f3f6);border:1px solid var(--border-subtle,rgba(255,255,255,0.16));border-radius:14px;padding:16px;box-shadow:0 16px 36px rgba(0,0,0,0.38);">
        <div style="font-size:15px;font-weight:600;margin-bottom:10px;">${titleText}</div>
        <div style="display:flex;flex-direction:column;gap:8px;">
          <input id="rph-m-rx-name" type="text" placeholder="规则名称" style="width:100%;box-sizing:border-box;padding:9px 10px;border-radius:10px;border:1px solid var(--border-subtle,rgba(255,255,255,0.2));background:var(--bg-card,#17171c);color:inherit;font-size:13px;" />
          <textarea id="rph-m-rx-find" rows="2" placeholder="如 /<think>[\\s\\S]*?<\\/think>/gi 或纯文本（支持多行）" style="width:100%;box-sizing:border-box;padding:9px 10px;border-radius:10px;border:1px solid var(--border-subtle,rgba(255,255,255,0.2));background:var(--bg-card,#17171c);color:inherit;font-size:13px;min-height:48px;resize:vertical;"></textarea>
          <textarea id="rph-m-rx-replace" rows="2" placeholder="替换文本（留空表示删除匹配内容，支持多行）" style="width:100%;box-sizing:border-box;padding:9px 10px;border-radius:10px;border:1px solid var(--border-subtle,rgba(255,255,255,0.2));background:var(--bg-card,#17171c);color:inherit;font-size:13px;min-height:58px;resize:vertical;"></textarea>
          <select id="rph-m-rx-scope" style="width:100%;box-sizing:border-box;padding:9px 10px;border-radius:10px;border:1px solid var(--border-subtle,rgba(255,255,255,0.2));background:var(--bg-card,#17171c);color:inherit;font-size:13px;">
            <option value="display" ${initScope === 'display' ? 'selected' : ''}>仅显示层</option>
            <option value="prompt" ${initScope === 'prompt' ? 'selected' : ''}>仅提示词</option>
            <option value="both" ${initScope === 'both' ? 'selected' : ''}>显示 + 提示词</option>
            <option value="raw" ${initScope === 'raw' ? 'selected' : ''}>原文 + 显示 + 提示词</option>
          </select>
          <div style="display:flex;flex-direction:column;gap:4px;font-size:12px;">
            <span>作用对象</span>
            <div style="display:flex;flex-wrap:wrap;gap:8px;">${placementHtml}</div>
            <span style="font-size:11px;opacity:0.7;">默认仅作用于 AI 回复，不会改写玩家新发消息；如需同时处理玩家输入请勾选。</span>
          </div>
          <div id="rph-m-rx-error" role="alert" style="display:none;font-size:12px;color:#f87171;"></div>
        </div>
        <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:12px;">
          <button type="button" class="m-pill-btn" data-m-rx="cancel">取消</button>
          <button type="button" class="m-pill-btn is-primary" data-m-rx="confirm">保存正则</button>
        </div>
      </div>`;
      (document.body || document.documentElement).appendChild(wrap);
      const nameEl = wrap.querySelector('#rph-m-rx-name');
      const findEl = wrap.querySelector('#rph-m-rx-find');
      const repEl = wrap.querySelector('#rph-m-rx-replace');
      const scopeEl = wrap.querySelector('#rph-m-rx-scope');
      if (nameEl) nameEl.value = initName;
      if (findEl) findEl.value = initFind;
      if (repEl) repEl.value = initReplace;
      let findDirty = false;
      findEl?.addEventListener('input', () => { findDirty = true; });
      const errEl = wrap.querySelector('#rph-m-rx-error');
      const cancelBtn = wrap.querySelector('[data-m-rx="cancel"]');
      const confirmBtn = wrap.querySelector('[data-m-rx="confirm"]');
      nameEl?.focus?.();
      const guard = createOneShotDialogGuard();
      const setBusy = busy => {
        if (cancelBtn) cancelBtn.disabled = busy;
        if (confirmBtn) {
          confirmBtn.disabled = busy;
          confirmBtn.textContent = busy ? '保存中…' : '保存正则';
        }
      };
      const showError = msg => {
        if (errEl) { errEl.textContent = msg || (isEdit ? '更新全局正则失败' : '新增全局正则失败'); errEl.style.display = 'block'; }
      };
      const close = () => {
        if (!guard.beginCancel()) return;
        wrap.remove();
      };
      const submit = async () => {
        if (guard.isBusy() || guard.isClosed()) return;
        const placements = [...wrap.querySelectorAll('[data-rx-placement]')]
          .filter(cb => cb.checked)
          .map(cb => Number(cb.getAttribute('data-rx-placement')));
        const checked = validateStGlobalRegexInput({
          id: isEdit ? initialEntry.id : undefined,
          existingEntry: isEdit ? initialEntry : undefined,
          scriptName: nameEl?.value ?? '',
          findRegex: (isEdit && !findDirty) ? initFind : (findEl?.value ?? ''),
          replaceString: repEl?.value ?? '',
          scopeMode: scopeEl?.value || 'display',
          placements
        });
        if (!checked.ok) {
          showError(checked.error || '正则输入有误');
          return;
        }
        if (!guard.beginConfirm()) return;
        if (errEl) errEl.style.display = 'none';
        setBusy(true);
        let saved;
        try {
          const targetId = isEdit ? initialEntry.id : requestId();
          if (isEdit && togglingRegexIds.has(targetId)) {
            throw new Error('该全局正则正在切换启停状态，请等待回执返回后关闭重开再保存（当前输入已保留）');
          }
          if (isEdit && host.engine.revision !== capturedRevision) {
            throw new Error('全局正则状态或配置版本已更新，请关闭弹窗重新打开核对后再保存（当前输入已保留）');
          }
          saved = unwrap(await api.engineConfig.saveRegex({
            entry: { ...checked.entry, id: targetId },
            expectedRevision: isEdit ? capturedRevision : host.engine.revision
          }));
          if (!isVerifiedSaveRegexReceipt(saved)) {
            throw new Error('当前宿主未确认保存该全局正则，本地列表未改动');
          }
        } catch (error) {
          guard.endConfirmFailed();
          setBusy(false);
          showError(error?.message || (isEdit ? '更新全局正则失败' : '新增全局正则失败'));
          return;
        }
        host.engine.revision = saved.revision;
        regexMutationSeq.set(saved.entry.id, (regexMutationSeq.get(saved.entry.id) || 0) + 1);
        const st = state.systems.find(row => row.id === 'st');
        if (st) {
          st.globalRegexes = Array.isArray(st.globalRegexes) ? st.globalRegexes : [];
          const row = { ...saved.entry, ...normalizeStGlobalRegexRow(saved.entry) };
          const idx = st.globalRegexes.findIndex(r => r.id === saved.entry.id);
          if (idx >= 0) st.globalRegexes[idx] = row;
          else st.globalRegexes.push(row);
        }
        guard.markClosed();
        wrap.remove();
        render();
        let refreshFailed = false;
        try {
          await readSettings();
          render();
        } catch {
          refreshFailed = true;
        }
        const label = saved.entry.scriptName || checked.entry.scriptName;
        if (refreshFailed) {
          showToast?.(`已${isEdit ? '更新' : '新增'}全局正则「${label}」，但刷新设置列表失败，请稍后重试`);
        } else {
          showToast?.(`已${isEdit ? '更新' : '新增'}全局正则「${label}」（${formatStGlobalRegexScopeDetail(saved.entry)}）`);
        }
      };
      cancelBtn?.addEventListener('click', close);
      confirmBtn?.addEventListener('click', () => { void submit(); });
      wrap.addEventListener('click', ev => { if (ev.target === wrap) close(); });
      wrap.addEventListener('keydown', ev => {
        const action = resolveInlineDialogKeyAction(ev, { multiline: false });
        if (action === 'cancel') { ev.preventDefault(); close(); }
        else if (action === 'confirm') { ev.preventDefault(); void submit(); }
      });
    };
    if (name === 'st-add-regex') {
      openMobileStRegexModal(null);
      return true;
    }
    if (name === 'st-edit-regex') {
      const rxId = data('rx-id');
      if (!rxId) return true;
      if (togglingRegexIds.has(rxId)) {
        showToast?.('该全局正则正在切换启停状态，请等待回执返回后再编辑');
        return true;
      }
      if (deletingRegexIds.has(rxId)) {
        showToast?.('该全局正则正在删除，请稍候');
        return true;
      }
      const st = state.systems.find(row => row.id === 'st');
      const existing = Array.isArray(st?.globalRegexes)
        ? st.globalRegexes.find(row => row.id === rxId)
        : null;
      if (!existing) return true;
      openMobileStRegexModal(structuredClone(existing.rawEntry || existing), host.engine.revision);
      return true;
    }
    if (name === 'st-delete-regex') {
      const rxId = data('rx-id');
      if (!rxId || deletingRegexIds.has(rxId)) return true;
      deletingRegexIds.add(rxId);
      let saved;
      try {
        saved = unwrap(await api.engineConfig.deleteRegex({ id: rxId, expectedRevision: host.engine.revision }));
        if (!isVerifiedDeleteRegexReceipt(saved, rxId)) {
          throw new Error('当前宿主未确认删除该全局正则，本地列表未改动');
        }
      } catch (error) {
        deletingRegexIds.delete(rxId);
        report(error);
        return true;
      }
      deletingRegexIds.delete(rxId);
      host.engine.revision = saved.revision;
      regexMutationSeq.set(rxId, (regexMutationSeq.get(rxId) || 0) + 1);
      const st = state.systems.find(row => row.id === 'st');
      if (st) st.globalRegexes = (st.globalRegexes || []).filter(row => row.id !== rxId);
      render();
      let refreshFailed = false;
      try {
        await readSettings();
        render();
      } catch {
        refreshFailed = true;
      }
      if (refreshFailed) {
        showToast?.('已删除该全局正则，但刷新设置列表失败，请稍后重试');
      } else {
        showToast?.('已删除该全局正则');
      }
      return true;
    }
    if (name === 'st-toggle-grx' || name === 'st-toggle-scoped') {
      if (name === 'st-toggle-scoped') {
        const nextVal = !state.stGlobal.scopedRegexGranted;
        const res = unwrap(await api.engineConfig.saveRegexPolicy({ allowCardRegex: nextVal, expectedRevision: host.engine.revision }));
        const check = verifyRegexPolicyReceipt(nextVal, res);
        if (!check.ok) {
          render();
          throw new Error(check.error);
        }
      } else {
        const st = state.systems.find(row => row.id === 'st');
        const entry = st?.globalRegexes?.find(row => row.id === data('rx-id'));
        if (!entry || togglingRegexIds.has(entry.id)) return true;
        const nextEnabled = !entry.enabled;
        const seq = (regexMutationSeq.get(entry.id) || 0) + 1;
        regexMutationSeq.set(entry.id, seq);
        togglingRegexIds.add(entry.id);
        let verified;
        try {
          const saved = unwrap(await api.engineConfig.setRegexEnabled({ id: entry.id, enabled: nextEnabled, expectedRevision: host.engine.revision }));
          verified = verifySetRegexEnabledReceipt(saved, entry.id, nextEnabled);
          if (!verified) {
            throw new Error('当前宿主未确认切换该全局正则状态，本地列表未改动');
          }
        } finally {
          togglingRegexIds.delete(entry.id);
        }
        if (regexMutationSeq.get(entry.id) !== seq) return true;
        host.engine.revision = verified.revision;
        const row = { ...verified.entry, ...normalizeStGlobalRegexRow(verified.entry) };
        const idx = st.globalRegexes.findIndex(r => r.id === entry.id);
        if (idx >= 0) st.globalRegexes[idx] = row;
        render();
        let refreshFailed = false;
        try {
          await readSettings();
          render();
        } catch {
          refreshFailed = true;
        }
        if (refreshFailed) {
          showToast?.(`全局正则「${row.name}」已${row.enabled ? '启用' : '停用'}，但刷新设置列表失败，请稍后重试`);
        } else {
          showToast?.(`全局正则「${row.name}」已${row.enabled ? '启用' : '停用'}`);
        }
        return true;
      }
      await readSettings(); render(); return true;
    }
    if (name === 'prov-add-custom') {
      const provider = { id: `prov-${Date.now()}`, name: '新自定义供应商', group: 'custom', enabled: true,
        baseUrl: 'https://api.example.com/v1', apiFormat: 'chat', models: [] };
      await saveProvider(provider); await readSettings(); state.activeProviderDetailId = provider.id; render(); return true;
    }
    const getTurnBlockImageLocks = () => {
      if (!(host._turnBlockImageLocks instanceof Map)) host._turnBlockImageLocks = new Map();
      return host._turnBlockImageLocks;
    };
    const makeBlockScopePrefix = (b, displayRevision = '') => (
      `${[b?.workspaceId, b?.runtimeId, b?.workId, b?.sessionId, b?.branchId, b?.revision, b?.messageId, displayRevision].map((x) => String(x || '')).join('::')}::`
    );
    const makeBlockSlotPrefix = (b, afterBlockId, displayRevision = '') => (
      `${makeBlockScopePrefix(b, displayRevision)}${String(afterBlockId || '')}::`
    );
    const makeBlockRequestLockKey = (b, afterBlockId, displayRevision = '', requestId = '') => (
      `${makeBlockSlotPrefix(b, afterBlockId, displayRevision)}${String(requestId || '').toLowerCase()}`
    );
    const sameBlockImageBinding = (a, b) => Boolean(
      a && b
      && a.workspaceId === b.workspaceId
      && a.runtimeId === b.runtimeId
      && a.workId === b.workId
      && a.sessionId === b.sessionId
      && a.branchId === b.branchId
      && a.revision === b.revision
      && a.messageId === b.messageId
    );
    const mergeBlockImageLocks = (binding, serverReqs = [], displayRevision = '') => {
      const locks = getTurnBlockImageLocks();
      const out = Array.isArray(serverReqs) ? [...serverReqs] : [];
      // Pass 1: resolve explicit terminal statuses for each exact requestId ONLY.
      for (const item of out) {
        if ((item?.status === 'attached' || item?.status === 'not-sent') && item.afterBlockId && item.requestId) {
          const itemRev = item.displayRevision || displayRevision || '';
          locks.delete(makeBlockRequestLockKey(binding, item.afterBlockId, itemRev, item.requestId));
        }
      }
      // Pass 2: persist every unresolved requestId under its own key (order-independent!).
      for (const item of out) {
        if (item?.status === 'unresolved' && item.afterBlockId && item.requestId) {
          const itemRev = item.displayRevision || displayRevision || '';
          const lk = makeBlockRequestLockKey(binding, item.afterBlockId, itemRev, item.requestId);
          locks.set(lk, {
            requestId: item.requestId,
            afterBlockId: item.afterBlockId,
            displayRevision: itemRev,
            status: 'unresolved'
          });
        }
      }
      const scopePrefix = makeBlockScopePrefix(binding, displayRevision);
      const seenReqIds = new Set(out.map((r) => String(r?.requestId || '').toLowerCase()).filter(Boolean));
      for (const [lockKey, lockEntry] of [...locks.entries()]) {
        if (!lockKey.startsWith(scopePrefix)) continue;
        const reqLower = String(lockEntry?.requestId || '').toLowerCase();
        if (reqLower && !seenReqIds.has(reqLower)) {
          out.push({ ...lockEntry });
          seenReqIds.add(reqLower);
        }
      }
      return out;
    };
    const deleteBlockImageLockIfOwner = (lockKey, requestId) => {
      const locks = getTurnBlockImageLocks();
      const cur = locks.get(lockKey);
      if (cur && String(cur.requestId || '').toLowerCase() === String(requestId || '').toLowerCase()) {
        locks.delete(lockKey);
      }
    };
    const isLiveBlockImageTargetCurrent = (payload) => {
      if (!payload || !card) return false;
      if (disposed || state.isStreaming) return false;
      if (state.routeStack?.at(-1)?.name !== 'play-room') return false;
      const curCard = activeCard();
      if (!curCard || curCard !== card || curCard.id !== payload.cardId) return false;
      const curSnap = host.snapshots?.[curCard.id];
      if (!curSnap || curSnap !== payload.initiatedSnap) return false;
      const liveBinding = buildTurnMediaPlacementBinding(curCard, curSnap, payload.msgId);
      if (!sameBlockImageBinding(payload.binding, liveBinding)) return false;
      const curMsg = (curCard.messages || []).find((m) => String(m.id) === String(payload.msgId));
      if (!curMsg) return false;
      if (computeMessageFloorFingerprint(curMsg) !== payload.initiatedFloorFingerprint) return false;
      if (payload.displayRevision && curMsg.mediaLayout?.displayRevision && curMsg.mediaLayout.displayRevision !== payload.displayRevision) {
        return false;
      }
      return true;
    };
    const syncRefreshedBlockImage = async (payload) => {
      if (!isLiveBlockImageTargetCurrent(payload)) return false;
      const readSeq = (host._mediaBlockImageReadSeq = (host._mediaBlockImageReadSeq || 0) + 1);
      const b = payload.binding;
      let refreshed;
      try {
        refreshed = unwrap(await api.play.read({
          runtimeId: b.runtimeId,
          workId: b.workId,
          sessionId: b.sessionId
        }));
      } catch {
        if (state.sheet?.type === 'media-block-image' && state.sheet?.payload === payload) state.sheet = null;
        if (isLiveBlockImageTargetCurrent(payload)) {
          render();
          showToast('图片已生成并保存位置，但重新读取页面失败，请稍后刷新（不会重新生图）。');
        }
        return false;
      }
      if (readSeq !== host._mediaBlockImageReadSeq || !isLiveBlockImageTargetCurrent(payload)) {
        return false;
      }
      if (refreshed) {
        const refScope = refreshed.memoryScope || {};
        const refRev = String(refreshed.revision ?? '');
        const revRegressed = Number.isFinite(Number(refRev)) && Number.isFinite(Number(payload.initiatedRevision)) && Number(refRev) < Number(payload.initiatedRevision);
        if (String(refScope.workspaceId || '') !== b.workspaceId
          || String(refScope.runtimeId || refreshed.runtimeId || '') !== b.runtimeId
          || String(refScope.workId || refreshed.workId || '') !== b.workId
          || String(refScope.sessionId || refreshed.sessionId || '') !== b.sessionId
          || String(refScope.branchId || '') !== b.branchId
          || revRegressed) {
          return false;
        }
        applySnapshot(card, refreshed);
      }
      if (state.sheet?.type === 'media-block-image' && state.sheet?.payload === payload) state.sheet = null;
      render();
      showToast('已在所选段落后生成配图');
      return true;
    };
    if (name === 'open-turn-block-image-sheet') {
      if (!card || !api?.mediaPlugins?.layout || !api?.mediaPlugins?.generate) {
        showToast('当前宿主暂不支持段间直接配图');
        return true;
      }
      const msgId = data('msg-id');
      const snap = host.snapshots[card.id];
      const msg = (card.messages || []).find(m => String(m.id) === String(msgId));
      const binding = buildTurnMediaPlacementBinding(card, snap, msg?.id ?? msgId);
      if (!msg || !binding) {
        showToast(formatTurnMediaPlacementError({ code: 'MEDIA_MESSAGE_STALE' }));
        return true;
      }
      const rawPluginId = String(state.selectedImagePromptPluginId ?? '').trim();
      const pluginAvailable = !rawPluginId || Boolean(resolveValidMobilePromptPluginId(rawPluginId));
      const payload = {
        cardId: card.id,
        msgId: String(msg.id),
        binding,
        initiatedSnap: snap,
        initiatedRevision: String(snap?.revision ?? binding.revision ?? ''),
        initiatedFloorFingerprint: computeMessageFloorFingerprint(msg),
        loading: true,
        busy: false,
        inFlight: false,
        directGenerateSupported: false,
        displayRevision: '',
        blocks: [],
        imageRequests: [],
        selectedBlockId: '',
        resolution: '1K',
        aspectRatio: state.imgRatio || '3:4',
        imagePromptPluginId: rawPluginId,
        pluginAvailable,
        notice: '',
        error: ''
      };
      state.sheet = { type: 'media-block-image', title: '段间直接配图', payload };
      renderSheet();
      try {
        const rawLayout = unwrap(await api.mediaPlugins.layout({ ...binding, includeImageRequests: true }));
        if (state.sheet?.type !== 'media-block-image' || state.sheet?.payload !== payload) return true;
        if (!isLiveBlockImageTargetCurrent(payload)) {
          state.sheet = null;
          renderSheet();
          showToast(formatTurnMediaPlacementError({ code: 'MEDIA_MESSAGE_STALE' }));
          return true;
        }
        const layout = normalizeTurnMediaLayout(rawLayout);
        const imageRequests = normalizeTurnImageRequests(rawLayout);
        payload.loading = false;
        if (!Array.isArray(imageRequests)) {
          payload.directGenerateSupported = false;
          payload.notice = '当前版本后端暂未开放段间直接生图，可继续使用整楼配图或调整已有图片位置';
        } else if (!layout) {
          payload.directGenerateSupported = false;
          payload.error = formatTurnMediaPlacementError({ code: 'MEDIA_DISPLAY_UNVERIFIED' });
        } else {
          payload.directGenerateSupported = true;
          payload.displayRevision = layout.displayRevision;
          payload.blocks = layout.blocks;
          payload.imageRequests = mergeBlockImageLocks(binding, imageRequests, layout.displayRevision);
        }
      } catch (err) {
        if (state.sheet?.type !== 'media-block-image' || state.sheet?.payload !== payload) return true;
        if (!isLiveBlockImageTargetCurrent(payload)) return true;
        payload.loading = false;
        payload.error = formatTurnBlockImageError(err);
      }
      renderSheet();
      return true;
    }
    if (name === 'select-turn-block-image') {
      const payload = state.sheet?.type === 'media-block-image' ? state.sheet.payload : null;
      if (!payload || payload.busy || payload.inFlight || !payload.directGenerateSupported) return true;
      const blockId = String(data('block-id') || '').trim();
      if (!blockId || !payload.blocks.some(b => b.blockId === blockId)) return true;
      payload.selectedBlockId = blockId;
      payload.error = '';
      payload.notice = '';
      renderSheet();
      return true;
    }
    if (name === 'recheck-turn-block-image') {
      const payload = state.sheet?.type === 'media-block-image' ? state.sheet.payload : null;
      if (!payload || !api?.mediaPlugins?.layout) return true;
      if (!isLiveBlockImageTargetCurrent(payload)) {
        payload.error = formatTurnMediaPlacementError({ code: 'MEDIA_MESSAGE_STALE' });
        renderSheet();
        return true;
      }
      const targetRequestId = String(data('request-id') || '').trim();
      payload.busy = true;
      payload.error = '';
      renderSheet();
      try {
        const rawLayout = unwrap(await api.mediaPlugins.layout({ ...payload.binding, includeImageRequests: true }));
        if (!isLiveBlockImageTargetCurrent(payload)) return true;
        const imageRequests = normalizeTurnImageRequests(rawLayout);
        if (Array.isArray(imageRequests)) {
          const merged = mergeBlockImageLocks(payload.binding, imageRequests, payload.displayRevision);
          payload.imageRequests = merged;
          const match = targetRequestId
            ? findBlockImageRequest(imageRequests, { requestId: targetRequestId })
            : findBlockImageRequest(imageRequests, { afterBlockId: payload.selectedBlockId });
          if (match?.status === 'attached') {
            if (match.requestId) {
              const locks = getTurnBlockImageLocks();
              for (const [k, v] of [...locks.entries()]) {
                if (v.requestId === match.requestId) locks.delete(k);
              }
            }
            await syncRefreshedBlockImage(payload);
            return true;
          }
          if (match?.status === 'not-sent') {
            const locks = getTurnBlockImageLocks();
            for (const [k, v] of [...locks.entries()]) {
              if (match.requestId && v.requestId === match.requestId) locks.delete(k);
            }
            payload.imageRequests = mergeBlockImageLocks(payload.binding, imageRequests, payload.displayRevision);
            payload.notice = '本次未发出图片请求，未自动补发。';
          } else {
            payload.notice = '结果待核实，请先核对服务记录与费用，未自动补发。';
          }
        } else {
          payload.notice = '暂无法核实原请求状态，未自动补发，请先核对记录。';
        }
      } catch {
        if (!isLiveBlockImageTargetCurrent(payload)) return true;
        payload.notice = '暂无法核实原请求状态，未自动补发，请先核对记录。';
      } finally {
        if (state.sheet?.type === 'media-block-image' && state.sheet?.payload === payload) {
          payload.busy = false;
          renderSheet();
        }
      }
      return true;
    }
    if (name === 'confirm-turn-block-image') {
      const payload = state.sheet?.type === 'media-block-image' ? state.sheet.payload : null;
      if (!payload || !payload.directGenerateSupported || payload.busy || payload.inFlight) return true;
      if (!card || !api?.mediaPlugins?.generate) {
        showToast('当前宿主暂不支持段间直接配图');
        return true;
      }
      const afterBlockId = String(payload.selectedBlockId || data('block-id') || '').trim();
      if (!afterBlockId || !payload.blocks.some(b => b.blockId === afterBlockId)) {
        payload.error = formatTurnMediaPlacementError({ code: 'MEDIA_INPUT_INVALID' });
        renderSheet();
        return true;
      }
      payload.imageRequests = mergeBlockImageLocks(payload.binding, payload.imageRequests, payload.displayRevision);
      const existingReq = findBlockImageRequest(payload.imageRequests, { afterBlockId });
      if (existingReq?.status === 'unresolved') {
        payload.error = formatTurnBlockImageError({ code: 'MEDIA_IMAGE_UNRESOLVED' });
        renderSheet();
        return true;
      }
      if (!isLiveBlockImageTargetCurrent(payload)) {
        payload.error = formatTurnMediaPlacementError({ code: 'MEDIA_MESSAGE_STALE' });
        renderSheet();
        showToast(payload.error);
        return true;
      }
      const liveBinding = buildTurnMediaPlacementBinding(card, host.snapshots[card.id], payload.msgId);
      const rawPluginId = String(payload.imagePromptPluginId || '').trim();
      const validPluginId = rawPluginId ? resolveValidMobilePromptPluginId(rawPluginId) : '';
      if (rawPluginId && !validPluginId) {
        payload.pluginAvailable = false;
        payload.error = formatTurnBlockImageError({ code: 'MEDIA_IMAGE_PROMPT_PLUGIN_UNAVAILABLE' });
        renderSheet();
        showToast(payload.error);
        return true;
      }
      const requestId = createLowercaseUuid();
      if (!isLowercaseUuid(requestId)) {
        payload.error = formatTurnMediaPlacementError({ code: 'MEDIA_INPUT_INVALID' });
        renderSheet();
        return true;
      }
      const genPayload = buildTurnBlockImageGeneratePayload(liveBinding, {
        displayRevision: payload.displayRevision,
        afterBlockId,
        requestId,
        resolution: payload.resolution,
        aspectRatio: payload.aspectRatio,
        ...(validPluginId ? { imagePromptPluginId: validPluginId } : {})
      });
      if (!genPayload) {
        payload.error = formatTurnMediaPlacementError({ code: 'MEDIA_INPUT_INVALID' });
        renderSheet();
        return true;
      }
      const lockKey = makeBlockRequestLockKey(liveBinding, afterBlockId, payload.displayRevision, requestId);
      const recordUnresolvedLock = (inFlight = false) => {
        const lockEntry = { requestId, afterBlockId, displayRevision: payload.displayRevision, status: 'unresolved', ...(inFlight ? { inFlight: true } : {}) };
        getTurnBlockImageLocks().set(lockKey, lockEntry);
        payload.imageRequests = mergeBlockImageLocks(liveBinding, payload.imageRequests, payload.displayRevision);
      };
      // Synchronously occupy the durable lock BEFORE awaiting generate() so closing/reopening
      // the sheet while in-flight NEVER allows a second requestId to be dispatched!
      recordUnresolvedLock(true);
      payload.inFlight = true;
      payload.busy = true;
      payload.error = '';
      payload.notice = '';
      renderSheet();
      const DEFINITE_NOT_SENT_CODES = new Set([
        'MEDIA_IMAGE_PROMPT_PLUGIN_UNAVAILABLE',
        'MEDIA_MESSAGE_STALE',
        'MEDIA_INPUT_INVALID',
        'MEDIA_DISPLAY_UNVERIFIED',
        'MEDIA_SCOPE_EMPTY',
        'MEDIA_IMAGE_DISABLED',
        'MEDIA_NOT_CONFIGURED'
      ]);
      try {
        const receipt = unwrap(await api.mediaPlugins.generate(genPayload));
        if (receipt?.status === 'attached') {
          deleteBlockImageLockIfOwner(lockKey, requestId);
          if (isLiveBlockImageTargetCurrent(payload)) {
            await syncRefreshedBlockImage(payload);
          }
          return true;
        }
        if (receipt?.status === 'not-sent') {
          deleteBlockImageLockIfOwner(lockKey, requestId);
          payload.imageRequests = mergeBlockImageLocks(liveBinding, payload.imageRequests.filter(r => r.requestId !== requestId), payload.displayRevision);
          payload.inFlight = false;
          payload.busy = false;
          if (state.sheet?.type === 'media-block-image' && state.sheet?.payload === payload && isLiveBlockImageTargetCurrent(payload)) {
            payload.notice = receipt.error ? formatTurnBlockImageError(receipt.error) : '本次未发出图片请求，未自动补发。';
            renderSheet();
          }
          return true;
        }
        // Unresolved or missing explicit attached/not-sent status: keep lock!
        recordUnresolvedLock(false);
        payload.inFlight = false;
        payload.busy = false;
        if (state.sheet?.type === 'media-block-image' && state.sheet?.payload === payload && isLiveBlockImageTargetCurrent(payload)) {
          payload.error = formatTurnBlockImageError({ code: 'MEDIA_IMAGE_UNRESOLVED' });
          renderSheet();
        }
        return true;
      } catch (err) {
        const code = String(err?.code || '');
        if (DEFINITE_NOT_SENT_CODES.has(code)) {
          deleteBlockImageLockIfOwner(lockKey, requestId);
          payload.imageRequests = mergeBlockImageLocks(liveBinding, payload.imageRequests.filter(r => r.requestId !== requestId), payload.displayRevision);
          payload.inFlight = false;
          payload.busy = false;
          if (state.sheet?.type === 'media-block-image' && state.sheet?.payload === payload && isLiveBlockImageTargetCurrent(payload)) {
            payload.error = formatTurnBlockImageError(err);
            renderSheet();
          }
          return true;
        }
        if (code === 'MEDIA_IMAGE_REQUEST_CONFLICT') {
          recordUnresolvedLock(false);
          payload.inFlight = false;
          payload.busy = false;
          if (state.sheet?.type === 'media-block-image' && state.sheet?.payload === payload && isLiveBlockImageTargetCurrent(payload)) {
            payload.error = formatTurnBlockImageError(err);
            renderSheet();
          }
          return true;
        }
        // Uncertain receipt / timeout / network error: keep original requestId lock, NEVER auto-retry.
        recordUnresolvedLock(false);
        try {
          const checkRaw = unwrap(await api.mediaPlugins.layout({ ...liveBinding, includeImageRequests: true }));
          const checkReqs = normalizeTurnImageRequests(checkRaw);
          if (Array.isArray(checkReqs)) {
            const match = findBlockImageRequest(checkReqs, { requestId });
            if (match?.status === 'attached') {
              deleteBlockImageLockIfOwner(lockKey, requestId);
              if (isLiveBlockImageTargetCurrent(payload)) {
                await syncRefreshedBlockImage(payload);
              }
              return true;
            }
            if (match?.status === 'not-sent') {
              deleteBlockImageLockIfOwner(lockKey, requestId);
              payload.imageRequests = mergeBlockImageLocks(liveBinding, checkReqs, payload.displayRevision);
              payload.notice = '本次未发出图片请求，未自动补发。';
            } else {
              payload.imageRequests = mergeBlockImageLocks(liveBinding, checkReqs, payload.displayRevision);
              payload.notice = '结果待核实，请先核对服务记录与费用，未自动补发。';
            }
          } else {
            payload.notice = '暂无法核实原请求状态，未自动补发，请先核对记录。';
          }
        } catch {
          payload.notice = '暂无法核实原请求状态，未自动补发，请先核对记录。';
        }
        payload.inFlight = false;
        payload.busy = false;
        if (state.sheet?.type === 'media-block-image' && state.sheet?.payload === payload && isLiveBlockImageTargetCurrent(payload)) {
          renderSheet();
        }
        return true;
      }
    }
    if (name === 'open-media-placement') {
      if (!card || !api?.mediaPlugins?.layout || !api?.mediaPlugins?.place) {
        showToast('当前宿主暂不支持段间图片摆放');
        return true;
      }
      const msgId = data('msg-id');
      const attachmentId = data('att-id');
      const snap = host.snapshots[card.id];
      const msg = (card.messages || []).find(m => String(m.id) === String(msgId));
      const att = (msg?.mediaAttachments || []).find(a => a.kind === 'image' && a.attachmentId === attachmentId);
      const binding = buildTurnMediaPlacementBinding(card, snap, msg?.id ?? msgId);
      if (!att || !binding) {
        showToast('当前楼层或图片状态已变化，请重新读取后再试（不会重新生图）。');
        return true;
      }
      const payload = {
        cardId: card.id,
        msgId: String(msg.id),
        attachmentId,
        binding,
        expectedPlacement: att.placement ?? null,
        loading: true,
        busy: false,
        displayRevision: '',
        blocks: [],
        error: ''
      };
      state.sheet = { type: 'media-placement', title: '调整图片位置', payload };
      renderSheet();
      try {
        const rawLayout = unwrap(await api.mediaPlugins.layout(binding));
        const layout = normalizeTurnMediaLayout(rawLayout);
        if (state.sheet?.type !== 'media-placement' || state.sheet?.payload !== payload) return true;
        if (!layout) {
          payload.loading = false;
          payload.error = formatTurnMediaPlacementError({ code: 'MEDIA_DISPLAY_UNVERIFIED' });
        } else {
          payload.loading = false;
          payload.displayRevision = layout.displayRevision;
          payload.blocks = layout.blocks;
        }
      } catch (err) {
        if (state.sheet?.type !== 'media-placement' || state.sheet?.payload !== payload) return true;
        payload.loading = false;
        payload.error = formatTurnMediaPlacementError(err);
      }
      renderSheet();
      return true;
    }
    if (name === 'place-media-after-block' || name === 'unplace-media-attachment') {
      if (!card || !api?.mediaPlugins?.place) {
        showToast('当前宿主暂不支持段间图片摆放');
        return true;
      }
      const isUnplace = name === 'unplace-media-attachment';
      const activeSheetPayload = state.sheet?.type === 'media-placement' ? state.sheet.payload : null;
      const msgId = activeSheetPayload?.msgId || data('msg-id');
      const attachmentId = activeSheetPayload?.attachmentId || data('att-id');
      const rawBlockId = data('block-id');
      if (!isUnplace && (typeof rawBlockId !== 'string' || !rawBlockId.trim())) {
        const invalidMsg = formatTurnMediaPlacementError({ code: 'MEDIA_INPUT_INVALID' });
        if (activeSheetPayload) {
          activeSheetPayload.busy = false;
          activeSheetPayload.error = invalidMsg;
          renderSheet();
        }
        showToast(invalidMsg);
        return true;
      }
      const snap = host.snapshots[card.id];
      const msg = (card.messages || []).find(m => String(m.id) === String(msgId));
      const att = (msg?.mediaAttachments || []).find(a => a.kind === 'image' && a.attachmentId === attachmentId);
      const binding = activeSheetPayload?.binding || buildTurnMediaPlacementBinding(card, snap, msg?.id ?? msgId);
      const liveBinding = buildTurnMediaPlacementBinding(card, snap, msg?.id ?? msgId);
      const sameBinding = (a, b) => Boolean(
        a && b
        && a.workspaceId === b.workspaceId
        && a.runtimeId === b.runtimeId
        && a.workId === b.workId
        && a.sessionId === b.sessionId
        && a.branchId === b.branchId
        && a.revision === b.revision
        && a.messageId === b.messageId
      );
      if (!liveBinding || (activeSheetPayload?.binding && !sameBinding(binding, liveBinding))) {
        const staleMsg = formatTurnMediaPlacementError({ code: 'MEDIA_MESSAGE_STALE' });
        if (activeSheetPayload) {
          activeSheetPayload.busy = false;
          activeSheetPayload.error = staleMsg;
          renderSheet();
        }
        showToast(staleMsg);
        return true;
      }
      if (activeSheetPayload) {
        activeSheetPayload.busy = true;
        activeSheetPayload.error = '';
        renderSheet();
      }
      let displayRevision = activeSheetPayload?.displayRevision || '';
      if (isUnplace) {
        if (!api?.mediaPlugins?.layout) {
          const unverifiedMsg = formatTurnMediaPlacementError({ code: 'MEDIA_DISPLAY_UNVERIFIED' });
          if (activeSheetPayload) { activeSheetPayload.busy = false; activeSheetPayload.error = unverifiedMsg; renderSheet(); }
          showToast(unverifiedMsg);
          return true;
        }
        let freshLayout;
        try {
          freshLayout = normalizeTurnMediaLayout(unwrap(await api.mediaPlugins.layout(liveBinding)));
        } catch (err) {
          const errMsg = formatTurnMediaPlacementError(err);
          if (activeSheetPayload && state.sheet?.type === 'media-placement' && state.sheet?.payload === activeSheetPayload) {
            activeSheetPayload.busy = false;
            activeSheetPayload.error = errMsg;
            renderSheet();
          }
          showToast(errMsg);
          return true;
        }
        if (!freshLayout?.displayRevision) {
          const unverifiedMsg = formatTurnMediaPlacementError({ code: 'MEDIA_DISPLAY_UNVERIFIED' });
          if (activeSheetPayload) { activeSheetPayload.busy = false; activeSheetPayload.error = unverifiedMsg; renderSheet(); }
          showToast(unverifiedMsg);
          return true;
        }
        const afterLayoutLiveBinding = buildTurnMediaPlacementBinding(activeCard() || card, host.snapshots[card.id], msg?.id ?? msgId);
        if (!sameBinding(liveBinding, afterLayoutLiveBinding)) {
          const staleMsg = formatTurnMediaPlacementError({ code: 'MEDIA_MESSAGE_STALE' });
          if (activeSheetPayload) { activeSheetPayload.busy = false; activeSheetPayload.error = staleMsg; renderSheet(); }
          showToast(staleMsg);
          return true;
        }
        displayRevision = freshLayout.displayRevision;
      }
      const expectedPlacement = activeSheetPayload ? (activeSheetPayload.expectedPlacement ?? null) : (att?.placement ?? null);
      const afterBlockId = isUnplace ? null : rawBlockId.trim();
      const placePayload = buildTurnMediaPlacePayload(liveBinding, {
        attachmentId,
        displayRevision,
        afterBlockId,
        expectedPlacement
      });
      if (!placePayload) {
        if (activeSheetPayload) { activeSheetPayload.busy = false; renderSheet(); }
        showToast(formatTurnMediaPlacementError({ code: 'MEDIA_INPUT_INVALID' }));
        return true;
      }
      const initiatedSnap = host.snapshots?.[card.id] || null;
      const initiatedRevision = String(initiatedSnap?.revision ?? liveBinding.revision ?? '');
      const reqCardId = card.id;
      const reqWorkspaceId = liveBinding.workspaceId;
      const reqRuntimeId = liveBinding.runtimeId;
      const reqWorkId = liveBinding.workId;
      const reqSessionId = liveBinding.sessionId;
      const reqBranchId = liveBinding.branchId;
      try {
        unwrap(await api.mediaPlugins.place(placePayload));
      } catch (err) {
        const errMsg = formatTurnMediaPlacementError(err);
        if (activeSheetPayload && state.sheet?.type === 'media-placement' && state.sheet?.payload === activeSheetPayload) {
          activeSheetPayload.busy = false;
          activeSheetPayload.error = errMsg;
          renderSheet();
        }
        showToast(errMsg);
        return true;
      }
      const readSeq = (host._mediaPlacementReadSeq = (host._mediaPlacementReadSeq || 0) + 1);
      let refreshed;
      try {
        refreshed = unwrap(await api.play.read(playInput(card)));
      } catch {
        if (state.sheet?.type === 'media-placement' && state.sheet?.payload === activeSheetPayload) {
          state.sheet = null;
        }
        render();
        showToast('图片位置已保存，但重新读取页面失败，请稍后刷新或重试读取（不会重新生图）。');
        return true;
      }
      const curCard = activeCard();
      const curSnap = curCard ? host.snapshots?.[curCard.id] : null;
      const curScope = curSnap?.memoryScope || {};
      const curSessionId = String(curSnap?.sessionId || curCard?.sessionId || '');
      const curBranchId = String(curScope.branchId || '');
      const curWorkspaceId = String(curScope.workspaceId || '');
      const curRuntimeId = String(curScope.runtimeId || curSnap?.runtimeId || curCard?.runtimeId || '');
      const curWorkId = String(curScope.workId || curSnap?.workId || curCard?.workId || '');
      if (readSeq !== host._mediaPlacementReadSeq
        || !curCard
        || curCard.id !== reqCardId
        || curSnap !== initiatedSnap
        || String(curSnap?.revision ?? '') !== initiatedRevision
        || curWorkspaceId !== reqWorkspaceId
        || curRuntimeId !== reqRuntimeId
        || curWorkId !== reqWorkId
        || curSessionId !== reqSessionId
        || curBranchId !== reqBranchId) {
        return true;
      }
      if (refreshed) {
        const refScope = refreshed.memoryScope || {};
        const refWorkspaceId = String(refScope.workspaceId || '');
        const refRuntimeId = String(refScope.runtimeId || refreshed.runtimeId || '');
        const refWorkId = String(refScope.workId || refreshed.workId || '');
        const refSessionId = String(refScope.sessionId || refreshed.sessionId || '');
        const refBranchId = String(refScope.branchId || '');
        const refRev = String(refreshed.revision ?? '');
        const refNum = Number(refRev);
        const initNum = Number(initiatedRevision);
        const revRegressed = Number.isFinite(refNum) && Number.isFinite(initNum) && refNum < initNum;
        if (refWorkspaceId !== reqWorkspaceId
          || refRuntimeId !== reqRuntimeId
          || refWorkId !== reqWorkId
          || refSessionId !== reqSessionId
          || refBranchId !== reqBranchId
          || revRegressed) {
          return true;
        }
        applySnapshot(card, refreshed);
      }
      if (state.sheet?.type === 'media-placement' && state.sheet?.payload === activeSheetPayload) {
        state.sheet = null;
      }
      render();
      showToast(isUnplace ? '已移回楼层附件区（不会重新生图）' : '已将图片放到所选段落之后（不会重新生图）');
      return true;
    }
    if (name === 'open-play-at-diag') {
      state.sheet = { type: 'at-diagnostics', title: 'AT 本轮召回诊断', payload: { cardId: card.id } };
      state.atDiagnosticsByCard[card.id] = { loading: true }; renderSheet();
      try { state.atDiagnosticsByCard[card.id] = unwrap(await api.play.diagnostics(playInput(card))) || null; }
      catch (error) { state.atDiagnosticsByCard[card.id] = { error: error.message }; renderSheet(); throw error; }
      renderSheet(); return true;
    }
    if (name === 'toggle-default-card-interactive') {
      if (host.trial) return true;
      const prevDefault = state.defaultFullCardInteractive;
      const prevStGlobalSandbox = state.stGlobal?.stCompat?.defaultSandbox;
      const prevEngineSandbox = host.engine?.stCompat?.defaultSandbox;
      const syncCompatTruth = (val) => {
        state.defaultFullCardInteractive = val;
        if (state.stGlobal && typeof state.stGlobal === 'object') {
          state.stGlobal.stCompat = { ...(state.stGlobal.stCompat || {}), defaultSandbox: val };
        }
        if (host.engine && typeof host.engine === 'object') {
          host.engine.stCompat = { ...(host.engine.stCompat || {}), defaultSandbox: val };
        }
      };
      const restoreCompatTruth = () => {
        state.defaultFullCardInteractive = prevDefault;
        if (state.stGlobal && typeof state.stGlobal === 'object') {
          if (typeof prevStGlobalSandbox === 'boolean') {
            state.stGlobal.stCompat = { ...(state.stGlobal.stCompat || {}), defaultSandbox: prevStGlobalSandbox };
          } else if (state.stGlobal.stCompat && Object.hasOwn(state.stGlobal.stCompat, 'defaultSandbox')) {
            delete state.stGlobal.stCompat.defaultSandbox;
          }
        }
        if (host.engine && typeof host.engine === 'object') {
          if (typeof prevEngineSandbox === 'boolean') {
            host.engine.stCompat = { ...(host.engine.stCompat || {}), defaultSandbox: prevEngineSandbox };
          } else if (host.engine.stCompat && Object.hasOwn(host.engine.stCompat, 'defaultSandbox')) {
            delete host.engine.stCompat.defaultSandbox;
          }
        }
      };
      const nextSandbox = state.defaultFullCardInteractive === false;
      syncCompatTruth(nextSandbox);
      await savePrefs();
      try {
        if (api?.engineConfig?.readStCompat && api?.engineConfig?.saveStCompat) {
          const cur = unwrap(await api.engineConfig.readStCompat().catch(() => null));
          const expectedRevision = cur?.revision ?? host.engine?.revision ?? 0;
          const saved = unwrap(await api.engineConfig.saveStCompat({
            expectedRevision,
            stCompat: { defaultSandbox: nextSandbox }
          }));
          if (saved?.stCompat && typeof saved.stCompat.defaultSandbox === 'boolean') {
            syncCompatTruth(saved.stCompat.defaultSandbox);
          }
          if (host.engine && typeof saved?.revision === 'number') host.engine.revision = saved.revision;
        }
        const curCard = activeCard();
        if (curCard?.sessionId) {
          const refreshed = await api.play.read(playInput(curCard)).then(unwrap).catch(() => null);
          if (refreshed && activeCard()?.id === curCard.id) applySnapshot(curCard, refreshed);
        }
        authRevision += 1;
        state.cardUiAuthRevision = authRevision;
        showToast(state.defaultFullCardInteractive ? '已切换为「默认全兼容（推荐）」' : '已切换为「严格沙盒模式」');
      } catch (err) {
        restoreCompatTruth();
        await savePrefs();
        showToast(formatStCapabilityError(err));
      }
      render(); return true;
    }
    if (name === 'set-st-compat-external-access') {
      if (host.trial) return true;
      const mode = data('mode');
      if (mode !== 'restricted' && mode !== 'public') return true;
      if (!api?.engineConfig?.readStCompat || !api?.engineConfig?.saveStCompat) {
        showToast('当前宿主不支持全局外部访问设置');
        return true;
      }
      if (state.compatSaving) return true;
      state.compatSaving = true;
      render();
      try {
        const cur = unwrap(await api.engineConfig.readStCompat({}));
        const expectedRevision = cur?.revision;
        if (expectedRevision == null) throw new Error('无法读取兼容设置版本');
        const saved = unwrap(await api.engineConfig.saveStCompat({
          expectedRevision,
          stCompat: { externalAccess: mode }
        }));
        if (host.engine && typeof saved?.revision === 'number') host.engine.revision = saved.revision;
        if (!verifySaveGlobalExternalAccessReceipt(saved, mode)) {
          const verify = await api.engineConfig.readStCompat({}).then(unwrap).catch(() => null);
          if (verify?.stCompat) {
            if (state.stGlobal?.stCompat) state.stGlobal.stCompat = { ...state.stGlobal.stCompat, ...verify.stCompat };
            if (host.engine?.stCompat) host.engine.stCompat = { ...host.engine.stCompat, ...verify.stCompat };
            state.stCompatExternalAccess = normalizeGlobalExternalAccess(verify.stCompat);
          }
          throw new Error('未收到有效的外部访问保存回执，已重读最新设置');
        }
        state.stCompatExternalAccess = mode;
        if (state.stGlobal?.stCompat) state.stGlobal.stCompat.externalAccess = mode;
        if (host.engine?.stCompat) host.engine.stCompat.externalAccess = mode;
        const curCard = activeCard();
        if (curCard && api?.cardUi?.inspectWork) {
          const inspected = await api.cardUi.inspectWork({
            runtimeId: curCard.runtimeId || 'sillytavern',
            workId: curCard.workId || curCard.id
          }).then(unwrap).catch(() => null);
          if (inspected?.cardCapabilities && activeCard()?.id === curCard.id) {
            curCard.cardCapabilities = normalizeCardCapabilities(inspected.cardCapabilities);
          }
        }
        if (curCard?.sessionId) {
          const refreshed = await api.play.read(playInput(curCard)).then(unwrap).catch(() => null);
          if (refreshed && activeCard()?.id === curCard.id) applySnapshot(curCard, refreshed);
        }
        authRevision += 1;
        state.cardUiAuthRevision = authRevision;
        showToast(mode === 'public' ? '已全部解除原作外部资源限制（全局默认）' : '已限制原作外部访问（全局默认）');
      } catch (err) {
        showToast(formatStCapabilityError(err));
      } finally {
        state.compatSaving = false;
      }
      render(); return true;
    }
    if (name === 'toggle-st-compat-panel-generation' || name === 'toggle-st-compat-auto-send') {
      if (host.trial) return true;
      const field = name === 'toggle-st-compat-panel-generation' ? 'panelGeneration' : 'autoSend';
      const stateKey = field === 'panelGeneration' ? 'stCompatPanelGeneration' : 'stCompatAutoSend';
      const prevVal = field === 'panelGeneration' ? state[stateKey] !== false : state[stateKey] === true;
      const nextVal = !prevVal;
      if (state.compatSaving) return true;
      state.compatSaving = true;
      render();
      try {
        const cur = unwrap(await api.engineConfig.readStCompat());
        const expectedRevision = cur?.revision;
        if (expectedRevision == null) throw new Error("无法读取兼容设置");
        const saved = unwrap(await api.engineConfig.saveStCompat({
          expectedRevision,
          stCompat: { [field]: nextVal }
        }));
        if (typeof saved?.stCompat?.[field] !== "boolean") throw new Error("未收到设置回执");
        state[stateKey] = saved.stCompat[field];
        if (state.stGlobal?.stCompat) state.stGlobal.stCompat[field] = saved.stCompat[field];
        if (host.engine?.stCompat) host.engine.stCompat[field] = saved.stCompat[field];
        if (host.engine && typeof saved?.revision === 'number') host.engine.revision = saved.revision;
        const curCard = activeCard();
        if (curCard?.sessionId) {
          const refreshed = await api.play.read(playInput(curCard)).then(unwrap).catch(() => null);
          if (refreshed && activeCard()?.id === curCard.id) applySnapshot(curCard, refreshed);
        }
        authRevision += 1;
        state.cardUiAuthRevision = authRevision;
        showToast(field === 'panelGeneration'
          ? (state[stateKey] ? '已开启面板主动生成（默认免弹窗）' : '已关闭默认面板主动生成')
          : (state[stateKey] ? '已开启卡内自动发消息' : '已关闭卡内自动发消息'));
      } catch (err) {
        showToast(formatStCapabilityError(err));
      } finally {
        state.compatSaving = false;
      }
      render(); return true;
    }
    if (name === 'open-st-swipe-history') {
      const curCard = activeCard();
      const snap = curCard ? host.snapshots[curCard.id] : null;
      const mid = element?.getAttribute?.('data-msg-id') || '';
      const binding = buildStSwipeBinding(snap, mid);
      if (!curCard || !binding || !api?.play?.listStSwipes) {
        showToast('当前楼层暂无可查看的历史回复');
        return true;
      }
      const current = api.play.navigation.capture();
      document.getElementById('m-st-swipe-history-modal')?.remove();
      const overlay = document.createElement('div');
      overlay.id = 'm-st-swipe-history-modal';
      overlay.style.cssText = 'position:fixed;inset:0;z-index:1320;background:rgba(15,23,42,.56);display:flex;align-items:flex-end;justify-content:center;padding:12px;';
      const box = document.createElement('div');
      box.setAttribute('role', 'dialog');
      box.setAttribute('aria-modal', 'true');
      box.style.cssText = 'width:min(420px,100%);max-height:82vh;overflow:auto;background:var(--bg-elevated,#fff);color:var(--text-primary,#111);border:1px solid var(--border-subtle);border-radius:14px;padding:14px;display:flex;flex-direction:column;gap:10px;';
      const head = document.createElement('div');
      head.style.cssText = 'display:flex;justify-content:space-between;align-items:center;gap:8px;';
      const title = document.createElement('strong');
      title.style.fontSize = '14px';
      title.textContent = '本楼历史回复';
      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'm-pill-btn';
      closeBtn.textContent = '关闭';
      closeBtn.addEventListener('click', () => overlay.remove());
      head.append(title, closeBtn);
      const body = document.createElement('div');
      body.style.cssText = 'display:flex;flex-direction:column;gap:8px;font-size:12px;';
      body.textContent = '正在读取历史回复…';
      box.append(head, body);
      overlay.appendChild(box);
      document.body.appendChild(overlay);
      try {
        const res = unwrap(await api.play.listStSwipes(binding));
        if (!current() || !overlay.isConnected) return true;
        const list = Array.isArray(res?.candidates) ? res.candidates : [];
        const listRev = typeof res?.revision === 'string' && res.revision ? res.revision : binding.expectedRevision;
        body.textContent = '';
        if (!list.length) {
          body.textContent = '该楼层暂无历史回复。';
        }
        const definiteForkRejectCodes = new Set([
          'TURN_NOT_FOUND',
          'ST_SWIPE_INPUT',
          'ST_HISTORY_CHECKPOINT_REQUIRED',
          'PLAY_ACTION_STALE',
          'PLAY_SCOPE_INVALID',
          'PLAY_ARCHIVE_RETIRED',
          'TURN_BUSY'
        ]);
        const expectedWorkId = String(binding.scope.workId || snap.workId || curCard.workId || curCard.id || '').trim();
        const expectedRuntimeId = String(binding.scope.runtimeId || 'sillytavern').trim();
        const expectedWorkspaceId = String(binding.scope.workspaceId || '').trim();
        for (const c of list) {
          const item = document.createElement('div');
          item.dataset.mSwipeCandidate = String(c.swipeId);
          item.style.cssText = 'padding:10px;border-radius:10px;background:var(--bg-surface);border:1px solid var(--border-subtle);display:flex;flex-direction:column;gap:6px;';
          const top = document.createElement('div');
          top.style.cssText = 'display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;';
          const lbl = document.createElement('strong');
          lbl.textContent = `第 ${Number(c.swipeId) + 1} 版回复${c.active ? '（当前使用）' : ''}`;
          top.appendChild(lbl);
          if (c.available) {
            const forkBtn = document.createElement('button');
            forkBtn.type = 'button';
            forkBtn.className = 'm-pill-btn is-primary';
            forkBtn.dataset.action = 'm-fork-st-swipe';
            forkBtn.dataset.swipeId = String(c.swipeId);
            forkBtn.textContent = '由此开新分支';
            let inFlight = false;
            let forkedTarget = null;
            let forkUncertain = false;
            const reqId = typeof crypto?.randomUUID === 'function' ? crypto.randomUUID() : `mswipe-${Date.now()}`;
            forkBtn.addEventListener('click', async () => {
              if (inFlight || forkUncertain) return;
              if (!current() || !overlay.isConnected) return;
              inFlight = true;
              forkBtn.disabled = true;
              forkBtn.textContent = forkedTarget ? '正在进入新分支…' : '创建分支中…';
              try {
                if (!forkedTarget) {
                  let forked;
                  try {
                    forked = unwrap(await api.play.forkStSwipe({ ...binding, expectedRevision: listRev, swipeId: c.swipeId, requestId: reqId }));
                  } catch (forkErr) {
                    const code = String(forkErr?.code || '').trim();
                    if (!definiteForkRejectCodes.has(code)) {
                      forkUncertain = true;
                      forkBtn.disabled = true;
                      forkBtn.textContent = '结果待核实';
                      showToast('创建新分支结果未明，已锁定以防重复分叉，请先到会话列表核对或重新读取当前存档。');
                      return;
                    }
                    throw forkErr;
                  }
                  const targetSessionId = typeof forked?.sessionId === 'string' ? forked.sessionId.trim() : '';
                  const targetBranchId = typeof forked?.branchId === 'string' ? forked.branchId.trim() : '';
                  const targetRuntimeId = typeof forked?.runtimeId === 'string' && forked.runtimeId.trim()
                    ? forked.runtimeId.trim()
                    : expectedRuntimeId;
                  const targetWorkId = typeof forked?.workId === 'string' && forked.workId.trim()
                    ? forked.workId.trim()
                    : expectedWorkId;
                  if (!targetSessionId || !targetBranchId || targetRuntimeId !== expectedRuntimeId || targetWorkId !== expectedWorkId) {
                    forkUncertain = true;
                    forkBtn.disabled = true;
                    forkBtn.textContent = '结果待核实';
                    showToast('新分支返回信息不完整或与当前作品不匹配，已锁定以防重复分叉，请先到会话列表核对。');
                    return;
                  }
                  forkedTarget = {
                    runtimeId: targetRuntimeId,
                    workId: targetWorkId,
                    sessionId: targetSessionId,
                    branchId: targetBranchId
                  };
                }
                if (!current() || !overlay.isConnected) return;
                if (typeof api?.play?.open !== 'function') {
                  throw new Error('新分支已创建，但当前客户端无法直接打开该分支，请从会话列表手动进入。');
                }
                const nextSnap = unwrap(await api.play.open({
                  runtimeId: forkedTarget.runtimeId,
                  workId: forkedTarget.workId,
                  sessionId: forkedTarget.sessionId,
                  branchId: forkedTarget.branchId,
                  intent: 'resume'
                }));
                if (!current()) return;
                const bound = nextSnap?.archiveBinding;
                const boundScope = bound?.scope;
                const hasBindingId = typeof bound?.bindingId === 'string' && bound.bindingId.trim().length > 0;
                const scopeMatches = Boolean(
                  boundScope &&
                  typeof boundScope === 'object' &&
                  boundScope.runtimeId === forkedTarget.runtimeId &&
                  boundScope.workId === forkedTarget.workId &&
                  boundScope.sessionId === forkedTarget.sessionId &&
                  boundScope.branchId === forkedTarget.branchId &&
                  (!expectedWorkspaceId || boundScope.workspaceId === expectedWorkspaceId)
                );
                const snapMatches = Boolean(
                  nextSnap &&
                  typeof nextSnap === 'object' &&
                  nextSnap.sessionId === forkedTarget.sessionId &&
                  nextSnap.workId === forkedTarget.workId &&
                  (nextSnap.runtimeId === undefined || nextSnap.runtimeId === forkedTarget.runtimeId) &&
                  (nextSnap.branchId === undefined || nextSnap.branchId === forkedTarget.branchId)
                );
                if (!hasBindingId || !scopeMatches || !snapMatches) {
                  throw new Error('新分支已创建，但未能确认有效的存档绑定（archiveBinding 缺失或作用域不匹配），未切换进入，请重试打开或从会话列表核对。');
                }
                overlay.remove();
                if (activeCard()?.id === curCard.id && nextSnap) {
                  applySnapshot(curCard, nextSnap);
                  render();
                }
                showToast(`已从第 ${Number(c.swipeId) + 1} 版回复开启新分支（原档未改）`);
              } catch (err) {
                if (!forkUncertain) {
                  forkBtn.disabled = false;
                  forkBtn.textContent = forkedTarget ? '重试进入新分支' : '由此开新分支';
                }
                showToast(forkedTarget && !err?.code ? (err?.message || '新分支已创建，但打开失败，请重试进入新分支。') : formatStSwipeHistoryError(err));
              } finally {
                inFlight = false;
              }
            });
            top.appendChild(forkBtn);
          } else {
            const note = document.createElement('span');
            note.style.color = 'var(--text-muted)';
            note.textContent = c.reason || '仅只读预览';
            top.appendChild(note);
          }
          const v = c.variables || {};
          const totalVars = Number(v.stat_data || 0) + Number(v.chat || 0) + Number(v.character || 0) + Number(v.script || 0);
          const meta = document.createElement('div');
          meta.style.color = 'var(--text-muted)';
          meta.textContent = totalVars > 0 ? `随楼保存了 ${totalVars} 项状态数值` : '未附带额外状态数值';
          const pre = document.createElement('pre');
          pre.style.cssText = 'margin:0;padding:8px;border-radius:8px;background:var(--bg-elevated,transparent);white-space:pre-wrap;overflow-wrap:anywhere;max-height:120px;overflow:auto;';
          pre.textContent = `${c.preview || ''}${c.truncated ? '\n…（已截断）' : ''}`;
          item.append(top, meta, pre);
          body.appendChild(item);
        }
      } catch (err) {
        body.textContent = formatStSwipeHistoryError(err);
      }
      return true;
    }
    if (name.startsWith('maint-')) {
      const selected = document.querySelector('#m-settings-archive-maintenance input[name="m-maint-strategy"]:checked')?.value;
      await runMaintenance(state.archiveMaintenance ||= {}, api.getMaintenanceClient(), name, selected, () => {
        if (!disposed) render();
      });
      return true;
    }
    if (name === 'play-reauth-dismiss') {
      state.playReauthBanner = null;
      render(); return true;
    }
    if (name === 'play-in-place-reauthorize') {
      const prompt = state.playReauthBanner;
      const snapshot = host.snapshots[prompt?.cardId];
      if (!prompt || activeCard()?.id !== prompt.cardId || !samePlayRecoveryScope(snapshot, prompt.scope)) return true;
      const key = draftKey(snapshot, prompt.cardId);
      const draft = document.getElementById('m-play-input')?.value;
      (state.playDraftByCard ||= {})[key] = draft ?? state.playDraftByCard[key] ?? prompt.text;
      state.playReauthBanner = null;
      await pushRoute('engine-sub', { eng: 'st', sub: 'helper', returnDraftKey: key, cardId: prompt.cardId });
      const authFold = document.querySelector('#m-card-auth-fold');
      if (authFold) { authFold.open = true; authFold.querySelector('summary')?.focus(); }
      return true;
    }
    if (name === 'open-play-card-compat') {
      state.sheet = null;
      const target = getCard(data('card-id') || state.activeCardId);
      const snapshot = target ? host.snapshots[target.id] : null;
      const key = target ? draftKey(snapshot, target.id) : '';
      const draft = document.getElementById('m-play-input')?.value;
      if (key && draft !== undefined) (state.playDraftByCard ||= {})[key] = draft;
      await pushRoute('engine-sub', { eng: 'st', sub: 'helper', returnDraftKey: key, cardId: target?.id });
      const authFold = document.querySelector('#m-card-auth-fold');
      if (authFold) { authFold.open = true; authFold.querySelector('summary')?.focus(); }
      return true;
    }
    if (name === 'card-external-access-decide') {
      if (host.trial?.card.runtimeId === 'agent-tavern') return true;
      const target = getCard(data('card-id') || state.activeCardId);
      const snap = target ? host.snapshots[target.id] : null;
      const mode = data('mode');
      if (mode !== 'follow' && mode !== 'restricted' && mode !== 'public') return true;
      if (!target || !api?.cardUi?.setExternalAccess) {
        showToast('当前宿主暂不支持单作外部访问设置');
        return true;
      }
      if (state.compatSaving) return true;
      state.compatSaving = true;
      render();
      try {
        const runtimeId = snap?.runtimeId || target.runtimeId || 'sillytavern';
        const workId = snap?.workId || target.workId || target.id;
        let latestCard = snap?.cardUiIdentity || null;
        if (api?.cardUi?.inspectWork) {
          const inspected = await api.cardUi.inspectWork({ runtimeId, workId }).then(unwrap).catch(() => null);
          if (inspected?.card) latestCard = inspected.card;
        }
        if (!latestCard) throw new Error('缺少最新作品身份标识，请先重新打开作品');
        const result = unwrap(await api.cardUi.setExternalAccess({ card: latestCard, mode }));
        if (!verifySetCardExternalAccessReceipt(result, mode)) {
          if (api?.cardUi?.inspectWork) {
            const reread = await api.cardUi.inspectWork({ runtimeId, workId }).then(unwrap).catch(() => null);
            if (reread?.cardCapabilities && getCard(target.id) === target) {
              target.cardCapabilities = normalizeCardCapabilities(reread.cardCapabilities);
            }
          }
          throw new Error('未收到有效的单作外部访问回执，已重读最新状态');
        }
        if (result?.cardCapabilities) target.cardCapabilities = normalizeCardCapabilities(result.cardCapabilities);
        if (api?.cardUi?.inspectWork) {
          const reread = await api.cardUi.inspectWork({ runtimeId, workId }).then(unwrap).catch(() => null);
          if (reread?.cardCapabilities) target.cardCapabilities = normalizeCardCapabilities(reread.cardCapabilities);
        }
        if (target.sessionId && activeCard()?.id === target.id) {
          const refreshed = await api.play.read(playInput(target)).then(unwrap).catch(() => null);
          if (refreshed && activeCard()?.id === target.id) applySnapshot(target, refreshed);
        }
        authRevision += 1;
        state.cardUiAuthRevision = authRevision;
        showToast(mode === 'follow' ? '已恢复跟随全局外部访问策略' : (mode === 'public' ? '已为本作品全部解除原作资源限制' : '已为本作品限制外部访问'));
      } catch (err) {
        showToast(formatStCapabilityError(err));
      } finally {
        state.compatSaving = false;
      }
      render(); return true;
    }
    if (name === 'card-remote-script-decide' || name === 'card-auto-send-decide') {
      if (host.trial?.card.runtimeId === 'agent-tavern') return true;
      const target = getCard(data('card-id') || state.activeCardId);
      const snap = target ? host.snapshots[target.id] : null;
      const allow = data('allow') === 'true';
      const capability = name === 'card-remote-script-decide' ? 'remote_script' : 'auto_send_message';
      if (!target || !snap?.cardUiIdentity || !api?.cardUi?.decide) {
        showToast('当前作品缺少卡片身份标识，请先重新打开作品');
        return true;
      }
      const caps = target.cardCapabilities || normalizeCardCapabilities(snap.cardCapabilities);
      const domains = capability === 'remote_script' && allow ? (caps?.remoteScriptDomains || []) : undefined;
      if (capability === 'remote_script' && allow && (!domains || !domains.length)) {
        showToast('当前卡片未提供可确认的远程脚本域名列表');
        return true;
      }
      try {
        await api.cardUi.decide({
          card: snap.cardUiIdentity,
          capability,
          allow,
          ...(domains ? { domains } : {})
        });
        if (target.sessionId && activeCard()?.id === target.id) {
          const refreshed = await api.play.read(playInput(target)).then(unwrap).catch(() => null);
          if (refreshed && activeCard()?.id === target.id) applySnapshot(target, refreshed);
        }
        render();
        showToast(
          capability === 'remote_script'
            ? (allow ? '已允许所列域名加载远程脚本' : '已撤销外链远程脚本授权')
            : (allow ? '已允许本卡自动发送消息（可能产生模型费用）' : '已撤销自动发送授权')
        );
      } catch (err) {
        showToast(formatStCapabilityError(err));
      }
      return true;
    }
    if (name === 'st-roll-pool-grant-refresh') {
      const target = getCard(data('card-id') || state.activeCardId);
      if (target && target.runtimeId === 'sillytavern') {
        const key = `sillytavern::${target.workId}`;
        if (state.stRollPoolGrantByWork?.[key]) state.stRollPoolGrantByWork[key].stale = false;
        await ensureStRollPoolGrantLoaded(target, { force: true });
      }
      return true;
    }
    if (name === 'st-roll-pool-grant-decide') {
      if (host.trial?.card.runtimeId === 'agent-tavern') return true;
      const target = getCard(data('card-id') || state.activeCardId);
      if (!target || target.runtimeId !== 'sillytavern' || !target.workId || !api?.play?.decideStRollPoolGrant) return true;
      const allow = data('allow') === 'true';
      const key = `sillytavern::${target.workId}`;
      const map = (state.stRollPoolGrantByWork ||= {});
      let cur = map[key];
      if (!cur?.card) cur = await ensureStRollPoolGrantLoaded(target, { force: true });
      if (!cur?.card) {
        showToast(cur?.error || '未能读取模板骰池凭据，请刷新后重试');
        return true;
      }
      map[key] = { ...cur, busy: true, error: '', stale: false };
      render();
      try {
        const snap = host.snapshots[target.id];
        const decided = unwrap(await api.play.decideStRollPoolGrant({
          runtimeId: 'sillytavern',
          workId: target.workId,
          sessionId: target.sessionId || snap?.sessionId,
          branchId: snap?.memoryScope?.branchId || target.branchId,
          card: cur.card,
          capability: 'script.rollPool',
          allow,
          version: allow ? 1 : null
        }));
        map[key] = {
          loading: false, loaded: true, busy: false, unsupported: false, stale: false, error: '',
          card: decided?.card || cur.card, capability: 'script.rollPool',
          enabled: Boolean(decided?.enabled), version: decided?.enabled ? (decided?.version ?? 1) : null
        };
        if (target.sessionId && activeCard()?.id === target.id) {
          const refreshed = await api.play.read(playInput(target)).then(unwrap).catch(() => null);
          if (refreshed && activeCard()?.id === target.id) applySnapshot(target, refreshed);
        }
        render();
        showToast(allow ? '已允许模板骰池（script.rollPool）' : '已撤销模板骰池授权');
      } catch (err) {
        if (err?.code === 'ST_ROLL_POOL_STALE') {
          await ensureStRollPoolGrantLoaded(target, { force: true });
          if (map[key]) map[key].stale = true;
        } else {
          map[key] = { ...cur, busy: false, error: formatStCapabilityError(err) };
        }
        render();
        showToast(formatStCapabilityError(err));
      }
      return true;
    }
    if (name === 'st-script-grant-refresh') {
      const target = getCard(data('card-id') || state.activeCardId);
      if (target && target.runtimeId === 'sillytavern') await ensureStScriptGrantsLoaded(target, { force: true });
      return true;
    }
    if (name === 'st-script-grant-decide') {
      if (host.trial?.card.runtimeId === 'agent-tavern') return true;
      const target = getCard(data('card-id') || state.activeCardId);
      if (!target || target.runtimeId !== 'sillytavern' || !target.workId || !api?.play?.decideStScriptGrant) return true;
      const sIdx = Number(data('script-idx') || '0');
      const capability = data('capability') || '';
      const allow = data('allow') === 'true';
      if (!['script.update', 'script.generate'].includes(capability)) return true;
      const key = `sillytavern::${target.workId}`;
      const map = (state.stScriptGrantByWork ||= {});
      let cur = map[key];
      if (!cur?.scripts?.[sIdx]) cur = await ensureStScriptGrantsLoaded(target, { force: true });
      const sc = cur?.scripts?.[sIdx];
      if (!sc?.card) {
        showToast('未能读取本地事件脚本凭据，请刷新后重试');
        return true;
      }
      let terms = null;
      if (allow) {
        if (capability === 'script.update') {
          const pathsEl = document.querySelector(`[data-m-st-script-update-paths="${sIdx}"]`);
          const histEl = document.querySelector(`[data-m-st-script-update-history="${sIdx}"]`);
          const paths = parseScriptPathsText(pathsEl?.value, sc.update.terms?.paths || [['stat']]);
          if (!paths.length) { showToast('请至少填写一条允许修改的变量路径'); return true; }
          terms = { paths, historyLimit: clampScriptHistoryLimit(histEl?.value, sc.update.terms?.historyLimit ?? 4) };
        } else {
          const pathsEl = document.querySelector(`[data-m-st-script-gen-paths="${sIdx}"]`);
          const histEl = document.querySelector(`[data-m-st-script-gen-history="${sIdx}"]`);
          const maxTokEl = document.querySelector(`[data-m-st-script-gen-max-tokens="${sIdx}"]`);
          const paths = parseScriptPathsText(pathsEl?.value, sc.generate.terms?.paths || sc.update.terms?.paths || [['stat']]);
          const modelSelection = sc.generate.terms?.modelSelection || cur.modelSelection;
          if (!paths.length) { showToast('请至少填写一条代理允许修改的变量路径'); return true; }
          terms = {
            paths,
            historyLimit: clampScriptHistoryLimit(histEl?.value, sc.generate.terms?.historyLimit ?? 4),
            ...(modelSelection ? { modelSelection } : {}),
            maxTokens: clampScriptMaxTokens(maxTokEl?.value, sc.generate.terms?.maxTokens ?? 1024)
          };
        }
      }
      map[key] = { ...cur, busy: true, error: '' };
      render();
      try {
        const snap = host.snapshots[target.id];
        const grantVersion = capability === 'script.update'
          ? (sc.update?.grantVersion ?? 0)
          : (sc.generate?.grantVersion ?? 0);
        unwrap(await api.play.decideStScriptGrant({
          runtimeId: 'sillytavern',
          workId: target.workId,
          sessionId: target.sessionId || snap?.sessionId,
          branchId: snap?.memoryScope?.branchId || target.branchId,
          card: sc.card,
          capability,
          allow,
          grantVersion,
          terms
        }));
        await ensureStScriptGrantsLoaded(target, { force: true });
        if (target.sessionId && activeCard()?.id === target.id) {
          const refreshed = await api.play.read(playInput(target)).then(unwrap).catch(() => null);
          if (refreshed && activeCard()?.id === target.id) applySnapshot(target, refreshed);
        }
        render();
        showToast(
          capability === 'script.update'
            ? (allow ? '已授权本地事件写变量（script.update）' : '已撤销本地事件写变量授权')
            : (allow ? '已授权独立模型代理（script.generate）' : '已撤销独立模型代理授权')
        );
      } catch (err) {
        if (err?.code === 'ST_SCRIPT_STALE') await ensureStScriptGrantsLoaded(target, { force: true });
        else map[key] = { ...cur, busy: false, error: formatStCapabilityError(err) };
        render();
        showToast(formatStCapabilityError(err));
      }
      return true;
    }
    if (name === 'st-script-result-dismiss') {
      const curCard = activeCard();
      const snap = curCard ? host.snapshots[curCard.id] : null;
      const scopeKey = snap?.runtimeId === 'sillytavern' && snap?.sessionId
        ? `${snap.runtimeId}::${snap.workId || curCard.workId}::${snap.sessionId}::${snap.memoryScope?.branchId || curCard.branchId || 'main'}`
        : '';
      if (scopeKey && state.stScriptResultByScope?.[scopeKey]) state.stScriptResultByScope[scopeKey].dismissed = true;
      render(); return true;
    }
    if (name === 'st-script-result-refresh') {
      const curCard = activeCard();
      const snap = curCard ? host.snapshots[curCard.id] : null;
      const reqId = data('request-id') || '';
      if (curCard && snap && reqId) await refreshStScriptResultForTurn(curCard, snap, reqId);
      return true;
    }
    if (name === 'st-script-cancel') {
      const curCard = activeCard();
      const snap = curCard ? host.snapshots[curCard.id] : null;
      const reqId = data('request-id') || '';
      if (!curCard || !snap?.sessionId || !api?.play?.cancel) return true;
      try {
        await api.play.cancel({
          runtimeId: 'sillytavern',
          workId: snap.workId || curCard.workId,
          sessionId: snap.sessionId,
          ...(resolveRecoveryBranchId(snap, curCard.branchId || null) ? { branchId: resolveRecoveryBranchId(snap, curCard.branchId || null) } : {}),
          ...(snap.generation?.runId ? { runId: snap.generation.runId } : {})
        });
        if (reqId) await refreshStScriptResultForTurn(curCard, snap, reqId);
        showToast('已请求取消后台脚本变量更新，已落盘正文不受影响');
      } catch (err) {
        showToast(formatStCapabilityError(err));
      }
      return true;
    }
    if (name === 'toggle-local-templates') {
      const trial = host.trial;
      if (!card || card !== activeCard() || trial && (trial.card !== card || trial.closing || trial.changingGrant ||
          trial.permission?.grants?.card_iframe !== true)) return true;
      if (toggleTemplateSwitch(element, host.snapshots[card.id], showToast)) {
        if (state.sheet?.type === 'play-more') state.sheet = null;
        render();
      }
      return true;
    }
    if (name === 'open-st-var-repair') {
      if (host.trial) return true;
      const targetCard = activeCard();
      const snap = targetCard ? host.snapshots[targetCard.id] : null;
      const repairInfo = getStRepairTarget(snap, {
        capabilityEnabled: Boolean(state.host?.stVariableRepairEnabled),
        busy: Boolean(state.isStreaming || state.host?.stVarRepairBusy)
      });
      if (!targetCard || !repairInfo) {
        showToast('当前楼层暂不支持仅修变量，请确认生成与编辑均已结束');
        return true;
      }
      const rawState = snap?.state || snap?.stShellState?.snapshot?.state || {};
      const leaves = flattenEditableLeaves(rawState);
      state.sheet = {
        type: 'st-var-repair',
        title: '仅修复本楼变量',
        payload: {
          cardId: targetCard.id,
          route: repairInfo.route,
          target: repairInfo.target,
          leaves,
          drafts: {},
          mode: leaves.length ? 'manual' : 'block',
          blockText: '',
          submitVersion: 2,
          submitJson: '',
          busy: false,
          error: ''
        }
      };
      renderSheet();
      return true;
    }
    if (name === 'st-var-repair-mode') {
      if (state.sheet?.type !== 'st-var-repair' || state.sheet.payload?.busy) return true;
      syncMobileStVarRepairDrafts();
      const nextMode = data('mode');
      if (['manual', 'block', 'submit'].includes(nextMode)) {
        state.sheet.payload.mode = nextMode;
        state.sheet.payload.error = '';
        renderSheet();
      }
      return true;
    }
    if (name === 'submit-st-var-repair') {
      if (state.sheet?.type !== 'st-var-repair' || state.sheet.payload?.busy) return true;
      syncMobileStVarRepairDrafts();
      const p = state.sheet.payload;
      const targetCard = getCard(p.cardId) || activeCard();
      if (!targetCard) {
        state.sheet = null;
        renderSheet();
        return true;
      }
      let patch;
      try {
        if (p.mode === 'manual') patch = buildManualRepairPatch(p.leaves, p.drafts);
        else if (p.mode === 'block') patch = buildBlockRepairPatch(p.blockText);
        else patch = buildSubmitRepairPatch(p.submitVersion, p.submitJson);
      } catch (err) {
        p.error = formatStVariableRepairError(err);
        renderSheet();
        return true;
      }
      p.busy = true;
      p.error = '';
      state.host.stVarRepairBusy = true;
      renderSheet();
      try {
        const fixed = unwrap(await api.play.action({
          ...p.route,
          actionId: 'st.variables.repair',
          requestId: p.target.operationId,
          payload: { ...p.target, patch }
        }));
        if (fixed?.variableReceipt) stVarUndoStore.recordFromReceipt(p.route, fixed.variableReceipt);
        else stVarUndoStore.clear();
        state.host.stVarRepairBusy = false;
        applySnapshot(targetCard, fixed);
        state.sheet = null;
        render();
        showToast('变量修复已生效（正文零变动）');
      } catch (err) {
        if (isLostReceiptError(err)) {
          try {
            const reconciled = await reconcileLostStVariableRepair({
              readSnapshot: (route) => api.play.read(route).then(unwrap),
              route: p.route,
              target: p.target
            });
            stVarUndoStore.clear();
            if (reconciled.snapshot) applySnapshot(targetCard, reconciled.snapshot);
            if (reconciled.applied) {
              state.sheet = null;
              render();
              showToast(reconciled.notice);
            } else {
              p.busy = false;
              p.error = reconciled.notice;
              renderSheet();
            }
          } catch {
            p.busy = false;
            p.error = formatStVariableRepairError(err);
            renderSheet();
          }
        } else {
          p.busy = false;
          p.error = formatStVariableRepairError(err);
          renderSheet();
          if (['PLAY_ACTION_STALE', 'ST_VARIABLE_REPAIR_TARGET', 'ST_VARIABLE_REPAIR_REPLAY'].includes(err?.code)) {
            const fresh = await api.play.read(p.route).then(unwrap).catch(() => null);
            if (fresh) {
              applySnapshot(targetCard, fresh);
              render();
            }
          }
        }
      } finally {
        state.host.stVarRepairBusy = false;
        if (!state.sheet) render();
      }
      return true;
    }
    if (name === 'undo-st-var-repair') {
      const targetCard = activeCard();
      const snap = targetCard ? host.snapshots[targetCard.id] : null;
      const msgId = data('msg-id') || '';
      const undo = stVarUndoStore.getActiveForMessage(snap, msgId, { busy: Boolean(state.isStreaming || state.host?.stVarRepairBusy) });
      if (!targetCard || !undo) {
        stVarUndoStore.clear();
        render();
        showToast('当前没有可撤销的变量修复记录');
        return true;
      }
      state.host.stVarRepairBusy = true;
      render();
      try {
        const reqId = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `st-undo-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
        const restored = unwrap(await api.play.action({
          ...undo.route,
          actionId: 'st.variables.undo',
          requestId: reqId,
          payload: {
            messageId: undo.messageId,
            swipeId: undo.swipeId,
            expectedRevision: undo.revision,
            undoToken: undo.undoToken
          }
        }));
        stVarUndoStore.clear();
        state.host.stVarRepairBusy = false;
        applySnapshot(targetCard, restored);
        render();
        showToast('已撤销本次变量修复');
      } catch (err) {
        if (err?.code === 'ST_VARIABLE_UNDO_STALE' || isLostReceiptError(err)) {
          stVarUndoStore.clear();
          const fresh = await api.play.read(undo.route).then(unwrap).catch(() => null);
          if (fresh) applySnapshot(targetCard, fresh);
        }
        render();
        showToast(formatStVariableRepairError(err));
      } finally {
        state.host.stVarRepairBusy = false;
        render();
      }
      return true;
    }
    if (name === 'confirm-guided-regen') {
      const targetCard = getCard(state.sheet?.payload?.cardId || state.activeCardId);
      const msgId = state.sheet?.payload?.msgId || data('msg-id');
      const message = targetCard?.messages?.find(row => row.id === msgId);
      const guidance = field('m-guided-regen-input').trim();
      if (!guidance) {
        showToast('请输入修改意见后再确认重写');
        return true;
      }
      if (!targetCard || !message) {
        state.sheet = null;
        render();
        return true;
      }
      state.sheet = null;
      render();
      const isLw = targetCard.protocol === 'lw-work/v1' || targetCard.runtimeId === 'cooperative-rp-runtime';
      const result = await action(targetCard, isLw ? 'message:rewrite' : 'message:regenerate', isLw
        ? { messageId: message.id, userGuidance: guidance, guidance,
            ...(targetCard.protocol === 'lw-work/v1' ? { branchId: targetCard.branchId, turnId: message.turnId } : {}) }
        : { messageId: message.id, guidance, rewriteSource: 'current' });
      if (result?.skipped) return true;
      if (result?.messageMutation?.confirmation?.confirmationId) {
        await action(targetCard, 'message:confirm', { confirmationId: result.messageMutation.confirmation.confirmationId });
      }
      render();
      showToast(result?.chronicler && result.chronicler.status !== 'settled' ? '正文已重写，场记未完成，请在原楼重跑场记。' : '已按意见完成本楼重写');
      return true;
    }
    if (name === 'st-mvu-grant-refresh') {
      const target = getCard(data('card-id') || state.activeCardId);
      if (target?.runtimeId === 'sillytavern') {
        const key = `sillytavern::${target.workId}`;
        if (state.stMvuGrantByWork?.[key]) state.stMvuGrantByWork[key].stale = false;
        await ensureStMvuGrantLoaded(target, { force: true });
      }
      return true;
    }
    if (name === 'st-mvu-grant-decide') {
      if (host.trial?.card.runtimeId === 'agent-tavern') return true;
      const target = getCard(data('card-id') || state.activeCardId);
      if (!target || target.runtimeId !== 'sillytavern' || !target.workId || !api?.play?.decideStMvuGrant) return true;
      const allow = data('allow') === 'true';
      const rawVer = data('version');
      const version = allow ? (Number(rawVer) === 2 ? 2 : 1) : null;
      const key = `sillytavern::${target.workId}`;
      const map = (state.stMvuGrantByWork ||= {});
      let cur = map[key];
      if (!cur?.card) cur = await ensureStMvuGrantLoaded(target, { force: true });
      if (!cur?.card) {
        showToast(cur?.error || '未能读取卡片凭据，请刷新后重试');
        return true;
      }
      map[key] = { ...cur, busy: true, error: '', stale: false };
      render();
      try {
        const decided = unwrap(await api.play.decideStMvuGrant({
          runtimeId: 'sillytavern',
          workId: target.workId,
          card: cur.card,
          capability: 'mvu.submit_update',
          allow,
          version
        }));
        map[key] = {
          loading: false,
          loaded: true,
          busy: false,
          unsupported: false,
          stale: false,
          error: '',
          card: decided?.card || cur.card,
          capability: decided?.capability || 'mvu.submit_update',
          enabled: Boolean(decided?.enabled),
          version: decided?.enabled ? (decided?.version ?? version) : null
        };
        if (target.sessionId && activeCard()?.id === target.id) {
          const refreshed = await api.play.read(playInput(target)).then(unwrap).catch(() => null);
          if (refreshed && activeCard()?.id === target.id) applySnapshot(target, refreshed);
        }
        render();
        showToast(allow ? `已授权变量提交（${version === 2 ? '联合交付 v2' : '函数工具 v1'}）` : '已撤销变量提交授权');
      } catch (err) {
        if (err?.code === 'ST_MVU_CARD_STALE') {
          map[key] = { ...cur, busy: false, stale: true, error: '' };
          await ensureStMvuGrantLoaded(target, { force: true });
          if (map[key]) map[key].stale = true;
          render();
          showToast(playerError(err));
        } else {
          map[key] = { ...cur, busy: false, error: playerError(err) || err?.message || '更新变量提交授权失败' };
          render();
          showToast(map[key].error);
        }
      }
      return true;
    }
    if (name === 'trial-read-permissions') {
      const trial = host.trial;
      if (!trial || trial.card !== card || trial.closing || trial.changingGrant || state.isStreaming || !element.isConnected) return true;
      const snapshot = host.snapshots[card.id];
      const current = () => !disposed && host.trial === trial && !trial.closing && activeCard() === card && host.snapshots[card.id] === snapshot;
      trial.changingGrant = true;
      try {
        await rereadTrial(trial, snapshot, { read: async input => unwrap(await api.play.read(input)),
          current, apply: next => applySnapshot(card, next) });
      } finally {
        trial.changingGrant = false;
        if (!disposed && host.trial === trial && !trial.closing) render();
      }
      return true;
    }
    if (name === 'toggle-passive-card-panel') {
      if (!card) return true;
      const safety = state.cardSafetyById[card.id] ||= { enhancedUi: true };
      const nextHidden = !(safety.passiveHidden === true);
      safety.passiveHidden = nextHidden;
      passivePanelGeneration += 1;
      if (nextHidden) passiveDeclarativePanelCtrl.unmount();
      await savePrefs();
      render();
      return true;
    }
    if (name === 'toggle-card-interactive' || name === 'toggle-card-safety' || name === 'toggle-card-capability') {
      const trial = host.trial;
      if (trial) {
        if (trial.card !== card || trial.changingGrant || trial.closing || typeof trial.permission?.grants?.card_iframe !== 'boolean' || !element.isConnected) return true;
        const cap = name === 'toggle-card-capability' ? data('capability') : 'card_iframe';
        if (!interactionCapabilities.includes(cap)) return true;
        trial.changingGrant = true;
        try { await syncCardInteraction(card, { [cap]: trial.permission.grants[cap] !== true }); }
        finally {
          trial.changingGrant = false;
          if (host.trial === trial && !trial.closing) render();
        }
        return true;
      }
      const snapshot = host.snapshots[card.id], safety = state.cardSafetyById[card.id] ||= { enhancedUi: true };
      const capabilities = name === 'toggle-card-capability' ? [data('capability')] : ['card_iframe', 'network_fetch'];
      const allow = name === 'toggle-card-capability' ? data('allow') === 'true' : !safety.enhancedUi;
      if (snapshot?.cardUiIdentity) await syncCardInteraction(card, Object.fromEntries(capabilities.map(cap => [cap, allow])));
      else if (name !== 'toggle-card-capability') safety.enhancedUi = allow;
      await savePrefs(); render(); return true;
    }
    if (name === 'prov-diagnose') {
      const provId = data('prov-id');
      const prov = (state.providers || []).find(item => item.id === provId);
      const started = performance.now();
      let formatted;
      try {
        const diag = await api.modelSettings.diagnoseSaved(provId);
        formatted = formatProviderDiagnoseResult(diag, {
          providerName: prov?.name || '',
          elapsedMs: Math.round(performance.now() - started),
        });
      } catch (error) {
        formatted = formatProviderDiagnoseResult(
          { ok: false, message: redactHostPaths(error?.message || '连通检查失败'), code: error?.code || '' },
          { providerName: prov?.name || '', elapsedMs: Math.round(performance.now() - started) }
        );
      }
      const safeDetail = redactHostPaths(formatted.detail);
      const safeSummary = redactHostPaths(formatted.summary);
      if (provId) host.diagByProvider[provId] = safeDetail;
      if (prov) {
        prov.lastDiagText = safeDetail;
        prov.lastDiagOk = Boolean(formatted.ok);
      }
      render();
      showToast(safeSummary);
      return true;
    }
    if (name === 'prov-probe-cap') {
      const provId = data('prov-id');
      const modelId = data('model-id');
      const capability = data('capability');
      const prov = (state.providers || []).find(item => item.id === provId);
      if (!provId || !modelId || !['chat', 'stream', 'tools'].includes(capability)) return true;
      if (!api?.modelSettings?.probeCapability) {
        showToast('当前版本尚未开放模型能力探测接口');
        return true;
      }
      state.modelCapProbes = state.modelCapProbes || {};
      const key = `${provId}::${modelId}`;
      state.modelCapProbes[key] = { ...(state.modelCapProbes[key] || {}), [capability]: { probing: true } };
      render();
      try {
        const res = unwrap(await api.modelSettings.probeCapability({
          providerId: provId,
          model: modelId,
          capability,
          confirmed: true
        }));
        const formatted = formatCapabilityProbeResult(res, { providerName: prov?.name || '', modelId });
        state.modelCapProbes[key] = {
          ...(state.modelCapProbes[key] || {}),
          [capability]: { ok: Boolean(res?.ok), latencyMs: res?.latencyMs, code: res?.code || '', detail: formatted.detail, probing: false }
        };
        render();
        showToast(formatted.summary);
      } catch (error) {
        const formatted = formatCapabilityProbeResult(
          { ok: false, capability, model: modelId, code: error?.code || '', message: error?.message || '能力探测失败' },
          { providerName: prov?.name || '', modelId }
        );
        state.modelCapProbes[key] = {
          ...(state.modelCapProbes[key] || {}),
          [capability]: { ok: false, code: error?.code || '', detail: formatted.detail, probing: false }
        };
        render();
        showToast(formatted.summary);
      }
      return true;
    }
    if (name === 'prov-delete') {
      const provId = data('prov-id');
      if (data('confirmed') !== 'true') {
        const prov = (state.providers || []).find(p => p.id === provId);
        state.sheet = {
          type: 'danger-confirm',
          title: '删除服务商',
          payload: {
            message: `确定删除「${prov?.name || provId || '该服务商'}」？该服务商下的已配置模型将被停用，无法撤回。`,
            confirmLabel: '删除服务商',
            action: 'prov-delete',
            attrs: { 'data-prov-id': provId || '', 'data-confirmed': 'true' }
          }
        };
        renderSheet();
        return true;
      }
      try {
        await api.modelSettings.removeProvider({ providerId: provId, expectedRevision: host.models.revision });
        state.sheet = null;
      } finally {
        await readSettings().catch(() => {});
        render();
      }
      return true;
    }
    if (name === 'add-model-confirm') {
      const providerId = state.addModelProviderId;
      const customIds = String(state.addModelCustomVal || '')
        .split(/[,，\n]/)
        .map(s => s.trim())
        .filter(Boolean);
      const uniqueIds = [...new Set([...(state.addModelSelected || []), ...customIds])];
      if (!providerId || !uniqueIds.length) {
        showToast('请先选择或输入至少一个模型 ID');
        return true;
      }
      const catalog = Array.isArray(state.fetchedCatalog?.[providerId]) ? state.fetchedCatalog[providerId] : [];
      const catalogById = new Map(catalog.map(m => [typeof m === 'string' ? m : m?.id, m]));
      const models = uniqueIds.map(id => {
        const found = catalogById.get(id);
        if (found && typeof found === 'object') {
          return {
            id: found.id || id,
            name: found.name || found.label || found.id || id,
            ...(typeof found.vision === 'boolean' ? { vision: found.vision } : {}),
            ...(found.reasoning && Array.isArray(found.reasoning.efforts) ? { reasoning: found.reasoning } : {})
          };
        }
        return { id };
      });
      if (!Number.isInteger(host.models?.revision)) await readSettings();
      await api.modelSettings.addModels({ providerId, models, expectedRevision: host.models.revision });
      await readSettings(); state.sheet = null; render();
      showToast(`已添加 ${models.length} 个模型`);
      return true;
    }
    if (name === 'prov-del-model') {
      await api.modelSettings.removeModels({ providerId: data('prov-id'), modelIds: [data('model-id')], expectedRevision: host.models.revision });
      await readSettings(); render(); return true;
    }
    if (name === 'open-add-models-sheet') {
      const providerId = data('prov-id');
      state.modelDiscoverError = '';
      try {
        const catalog = unwrap(await api.modelSettings.discover(providerId));
        state.fetchedCatalog[providerId] = catalog.models || catalog.groups?.flatMap(group => group.models || []) || [];
        await readSettings().catch(() => {});
      } catch (error) {
        state.fetchedCatalog[providerId] = [];
        const friendly = formatUserFriendlyModelError(error);
        state.modelDiscoverError = redactHostPaths(
          friendly?.summary
            ? `${friendly.title}：${friendly.summary}${friendly.actionHint ? ` ${friendly.actionHint}` : ''}`
            : '拉取模型目录失败，可点击上方「+ 自定义添加模型」手动填写模型 ID'
        );
        showToast(state.modelDiscoverError);
      }
      return false;
    }
    if (name === 'ws-auto-draft') {
      const target = getCard(state.wsCardId);
      if (!target?.projectId) return true;
      await reviewedDraft(target);
      const sessionId = await agentSession(target);
      await openAutoDraft({ api, sessionId, projectId: target.projectId, resume: host.agents[target.id].autoDraftRunning,
        modelSelection: selection(state.wsModelKey),
        current: () => !disposed && state.wsCardId === target.id && host.agents[target.id]?.sessionId === sessionId,
        reload: async () => { host.agents[target.id].autoDraftRunning = false; await refreshAgentDraft(target); render(); } });
      return true;
    }
    if (name === 'ws-confirm-brief' || name === 'ws-next-block') {
      const target = getCard(state.wsCardId);
      const { authoring, generation } = await reviewedDraft(target);
      const confirm = name === 'ws-confirm-brief';
      if (workshopCanEdit(target, { generation, authoring }) || authoring.phase !== (confirm ? 'review' : 'draft')) return true;
      const text = confirm ? '按这份简报开始制作，请给我第一块提案。'
        : `继续制作第${generation.step}步：${generation.title}。请按已确认的简报和现有草稿给我本步提案。`;
      await sendWorkshop(target, text, text);
      return true;
    }
    if (name === 'ws-ai-send' || name === 'ga-send') {
      const inputElId = name === 'ga-send' ? 'm-ga-input' : 'm-ws-ai-input';
      const target = getCard(state.wsCardId), rawText = field(inputElId).trim();
      if (!rawText) return true;
      if (name === 'ws-ai-send' && /^\/learn(?:\s|$)/i.test(rawText)) {
        document.getElementById(inputElId).value = '';
        await learnFrom(target, rawText.slice(6).trim());
        return true;
      }
      const grillMatch = rawText.match(/^\/(?:grill-me|grilling|grill)(?:\s+([\s\S]+))?$/i);
      const text = grillMatch
        ? [
            `若当前工坊已挂载 read_authoring_skill 工具，请先调用 read_authoring_skill({ topic: "grilling" })（若有草稿/附件先自行查阅，不要问已知事实），针对${target?.title ? `《${target.title}》` : '这张角色卡'}启动「设计树前沿深度拷问（Grill-Me）」。`,
            grillMatch[1]?.trim() ? `本次重点拷问方向：${grillMatch[1].trim()}` : '请从当前未定前提的最前沿开始，正常最多 3 轮（总上限 ≤ 9 问）；分步制卡每轮 ask_user_question 各组累计最多 3 题（可分组如 2+1），收到 awaiting_user_answer 后不要重发，请作者在问答卡逐组提交或跳过（聊天里的同意/跳过不能代替操作，跳过不采纳推荐）；没有问答卡时用 ❓ Q1 + ➡️ 推荐答案（仅作建议），确认蓝图后再落笔。',
          ].join('\n')
        : rawText;
      if (name === 'ws-ai-send') {
        await sendWorkshop(target, rawText, text);
        return true;
      }
      const sessionId = host.generalAgentSession || (host.generalAgentSession = unwrap(await api.agents.open({ kind: 'general', runtimeId: null, workId: null })).sessionId);
      const session = getActiveGaSession();
      const gaRunKey = `__ga__:${session.id}`;
      const gaBlocked = workshopRuns.isSendBlocked(gaRunKey);
      if (gaBlocked.blocked || !workshopRuns.acquireSendLock(gaRunKey)) {
        if (gaBlocked.reason) showToast(gaBlocked.reason);
        return true;
      }
      const userMsg = { id: requestId(), role: 'user', text };
      session.messages.push(userMsg);
      const inputEl = document.getElementById(inputElId);
      if (inputEl) inputEl.value = '';
      const gaReqId = requestId();
      workshopRuns.startRun(gaRunKey, { sessionId, requestId: gaReqId, originalInput: text, guided: false });
      render();
      const historyMessages = session.messages
        .filter(row => (row.role === 'user' || row.role === 'assistant') && typeof row.text === 'string' && row.text.trim())
        .map(row => ({ role: row.role, text: row.text }));
      let result;
      try {
        const modelSelection = selection(state.gaModelKey);
        result = unwrap(await api.agents.run({ sessionId, requestId: gaReqId, messages: historyMessages,
          ...(modelSelection ? { modelSelection } : {}) }));
        workshopRuns.completeRun(gaRunKey, gaReqId);
      } catch (err) {
        workshopRuns.applyRunError(gaRunKey, gaReqId, err);
        session.messages = session.messages.filter(row => row.id !== userMsg.id);
        render();
        const box = document.getElementById(inputElId);
        if (box) box.value = preserveInputOnFailure(box.value, text);
        if (err?.code === 'AGENT_TOOL_BLOCKED') {
          const msg = formatAgentToolBlockedError(err);
          showToast(msg);
          throw Object.assign(new Error(msg), { ...err, message: msg });
        }
        throw err;
      } finally {
        workshopRuns.releaseSendLock(gaRunKey);
      }
      session.messages.push({
        id: requestId(),
        requestId: gaReqId,
        role: 'assistant',
        text: result.text,
        ...(Array.isArray(result.searches) && result.searches.length ? { searches: result.searches } : {}),
        ...(Array.isArray(result.scopeRejections) && result.scopeRejections.length ? { scopeRejections: result.scopeRejections } : {})
      });
      render(); return true;
    }
    if (name === 'ws-stop-run') {
      const key = data('session-key') || '';
      const entry = workshopRuns.get(key);
      if (!entry || !workshopRuns.canStop(key, supportsWorkshopRunRecovery(api))) return true;
      const target = getCard(state.wsCardId);
      const uiSession = target ? getActiveWsSession(target.id) : null;
      const stopEntry = workshopRuns.markStopRequested(key, entry.requestId);
      const stopEpoch = stopEntry?.stopEpoch;
      let stopDelivered = false;
      render();
      try {
        const stopRes = unwrap(await api.agents.stopRun({ sessionId: entry.sessionId, requestId: entry.requestId }));
        stopDelivered = true;
        await reconcileMobileRunReceipt(key, target, uiSession, stopRes);
        for (let i = 0; i < 20; i += 1) {
          const live = workshopRuns.get(key);
          if (!live || live.requestId !== entry.requestId) break;
          if (!live.busy && live.phase !== 'stopping' && live.phase !== 'running') break;
          await new Promise(r => setTimeout(r, 400));
          if (disposed) break;
          const polled = unwrap(await api.agents.readRun({ sessionId: entry.sessionId, requestId: entry.requestId }));
          await reconcileMobileRunReceipt(key, target, uiSession, polled);
        }
        const done = workshopRuns.get(key);
        if (done?.phase === 'cancelled' && !done.busy) showToast('本轮已停止，输入与合法成果已保留');
        else if (done?.phase === 'stopping' || done?.busy) showToast('已发送停止请求，仍在排空，可点击「核对上次执行」刷新');
      } catch (err) {
        if (!stopDelivered) {
          workshopRuns.markStopRequestFailed?.(key, entry.requestId, { stopEpoch });
        }
        showToast(err?.message || '发送停止请求失败，请点击「核对上次执行」确认状态');
        render();
      }
      return true;
    }
    if (name === 'ws-edit-chat-load') {
      const cid = data('chat-id') || '';
      const target = getCard(state.wsCardId);
      if (target && cid) await selectWorkshopEditChat(target.id, cid, { force: true });
      return true;
    }
    if (name === 'ws-edit-chat-recheck') {
      const cid = data('chat-id') || '';
      const target = getCard(state.wsCardId);
      if (target && cid) await recheckWorkshopEditChat(target.id, cid);
      return true;
    }
    if (name === 'ws-restore-failed-input') {
      const runtimeId = String(data('runtime-id') || '').trim();
      const workId = String(data('work-id') || '').trim();
      const chatId = String(data('chat-id') || '').trim();
      const requestId = String(data('request-id') || '').trim();
      const rawRev = String(data('revision') || '').trim();
      const expectedRevision = /^\d+$/.test(rawRev) ? Number(rawRev) : undefined;
      const expectedScope = { runtimeId, workId, chatId, requestId, revision: expectedRevision };
      const readLiveMobileRestore = () => {
        const target = getCard(state.wsCardId);
        const editScope = target ? isEligibleEditChatCard(target) : { eligible: false };
        const activeSess = target ? getActiveWsSession(target.id) : null;
        const recovered = editScope.eligible && activeSess
          ? getRecoverableEditChatInput(activeSess, { runtimeId: editScope.runtimeId, workId: editScope.workId })
          : null;
        const actualScope = editScope.eligible && activeSess ? {
          runtimeId: editScope.runtimeId,
          workId: editScope.workId,
          chatId: activeSess.chatId || activeSess.id || '',
          requestId: activeSess.last?.requestId || '',
          revision: activeSess.revision
        } : null;
        const runKey = target && activeSess ? resolveWsRunKey(target.id, activeSess.id || 'default') : '';
        const inputEl = document.getElementById('m-ws-ai-input');
        const currentDraft = inputEl
          ? String(inputEl.value ?? '')
          : String((state.wsDraftPrefill && target && activeSess && state.wsDraftPrefill.cardId === target.id && state.wsDraftPrefill.sessionId === activeSess.id ? state.wsDraftPrefill.text : '') || (runKey ? loadWorkshopInputDraft(runKey) : '') || '');
        return { target, activeSess, runKey, inputEl, actualScope, recovered, currentDraft };
      };
      const applyMobileRestoredInput = (live, text) => {
        if (live.inputEl) live.inputEl.value = text;
        if (live.target && live.activeSess) {
          state.wsDraftPrefill = { cardId: live.target.id, sessionId: live.activeSess.id, text };
        }
        if (live.runKey) {
          bumpWsDraftEditGen(live.runKey);
          saveWorkshopInputDraft(live.runKey, text);
        }
        try { live.inputEl?.focus?.(); } catch {}
      };
      const live = readLiveMobileRestore();
      const check = resolveEditChatInputRestore({
        expectedScope,
        actualScope: live.actualScope,
        recovered: live.recovered,
        currentDraft: live.currentDraft,
        confirmOverwrite: false
      });
      if (check.ok) {
        applyMobileRestoredInput(live, check.value);
        showToast(check.unchanged ? '当前输入框已是上次内容，未自动发送' : '已将上次未完成输入放回输入框，请核对后再发送');
        return true;
      }
      if (check.needsConfirm) {
        const draftAtOpen = live.currentDraft;
        document.getElementById('m-ws-failed-input-restore-modal')?.remove();
        const overlay = document.createElement('div');
        overlay.id = 'm-ws-failed-input-restore-modal';
        overlay.setAttribute('role', 'dialog');
        overlay.setAttribute('aria-modal', 'true');
        overlay.style.cssText = 'position:fixed;inset:0;z-index:10060;background:rgba(15,23,42,.5);display:flex;align-items:center;justify-content:center;padding:16px;';
        const box = document.createElement('div');
        box.style.cssText = 'width:min(420px,100%);background:var(--bg-elevated,#fff);color:var(--text-primary,#0f172a);border:1px solid var(--border-subtle,#cbd5e1);border-radius:14px;padding:16px;display:flex;flex-direction:column;gap:10px;box-shadow:0 18px 40px rgba(0,0,0,.25);';
        const title = document.createElement('strong');
        title.style.fontSize = '14px';
        title.textContent = '确认替换当前未发送输入';
        const desc = document.createElement('p');
        desc.style.cssText = 'margin:0;font-size:12.5px;line-height:1.6;color:var(--text-secondary,#475569);overflow-wrap:anywhere;';
        desc.textContent = '当前输入框中已有未发送内容。确认将用上次未完成的输入替换它（不会自动发送），取消则保留你当前的输入。';
        const row = document.createElement('div');
        row.style.cssText = 'display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap;';
        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'm-btn-secondary';
        cancelBtn.setAttribute('data-failed-input-cancel', '');
        cancelBtn.textContent = '取消并保留当前输入';
        const okBtn = document.createElement('button');
        okBtn.type = 'button';
        okBtn.className = 'm-btn-primary';
        okBtn.setAttribute('data-failed-input-confirm', '');
        okBtn.textContent = '替换并填入';
        cancelBtn.onclick = () => overlay.remove();
        okBtn.onclick = () => {
          overlay.remove();
          const liveNow = readLiveMobileRestore();
          if (liveNow.currentDraft !== draftAtOpen) {
            showToast('当前草稿在确认期间已更新，已保留你的最新输入');
            return;
          }
          const finalCheck = resolveEditChatInputRestore({
            expectedScope,
            actualScope: liveNow.actualScope,
            recovered: liveNow.recovered,
            currentDraft: liveNow.currentDraft,
            confirmOverwrite: true
          });
          if (finalCheck.ok) {
            applyMobileRestoredInput(liveNow, finalCheck.value);
            showToast('已替换为上次未完成输入，请核对后再发送');
          } else {
            showToast('当前对话或状态已变化，未覆盖你的输入');
          }
        };
        row.append(cancelBtn, okBtn);
        box.append(title, desc, row);
        overlay.append(box);
        document.body.append(overlay);
        return true;
      }
      showToast('当前对话或状态已变化，未回填旧输入');
      return true;
    }
    if (name === 'ws-check-run') {
      const key = data('session-key') || '';
      const entry = workshopRuns.get(key);
      if (!entry || !supportsWorkshopRunRecovery(api)) return true;
      const target = getCard(state.wsCardId);
      const uiSession = target ? getActiveWsSession(target.id) : null;
      const editScope = target ? isEligibleEditChatCard(target) : { eligible: false };
      const checkToken = workshopRuns.beginActiveCheck?.(key, entry.requestId) || { activeCheck: true };
      try {
        const receipt = unwrap(await api.agents.readRun({ sessionId: entry.sessionId, requestId: entry.requestId }));
        const updated = await reconcileMobileRunReceipt(key, target, uiSession, receipt, checkToken);
        if (editScope.eligible && uiSession && uiSession.persisted !== undefined) {
          const checked = await editChatCtrl.recheckChat({
            scope: editScope,
            chatId: uiSession.chatId || uiSession.id,
            currentSession: uiSession,
            expectedRequestId: entry.requestId
          });
          if (checked.ok && checked.session) {
            replaceMobileEditChatSession(target.id, checked.session);
            const ledgerRes = typeof workshopRuns.reconcileEditChatLedger === 'function'
              ? workshopRuns.reconcileEditChatLedger(key, {
                  requestId: checked.session.last?.requestId || '',
                  sessionId: entry.sessionId,
                  checkedPhase: checked.phase
                })
              : { completed: checked.phase === 'completed' && checked.session.last?.requestId === entry.requestId, reason: '', unresolvedSubagentIds: [] };
            if (ledgerRes.completed === true) {
              await refreshAgentDraft(target).catch(() => {});
              render();
              showToast('已从改卡对话账本取回本轮完成结果');
              return true;
            }
            if (ledgerRes.reason === 'UNRESOLVED_SUBAGENTS') {
              render();
              const idsText = (ledgerRes.unresolvedSubagentIds || []).join('、');
              showToast(`父答已刷新可读，但后台考据未决（${idsText || '待核实'}），未解锁继续发送。`);
              return true;
            }
            render();
          }
        }
        if (updated && hasUnresolvedSubagents(updated)) {
          showToast(`后台考据仍未决（${updated.unresolvedSubagentIds.join('、')}），已保持停发，请勿换号重试。`);
        } else {
          showToast(!updated ? '已取回本轮结果' : updated.phase === 'cancelled' && !updated.busy ? '已确认本轮已停止' : updated.phase === 'unknown' ? '服务端仍标为结果待核实，切勿重复发送' : '已刷新上次执行状态');
        }
      } catch (error) {
        const rec = typeof workshopRuns.reconcileRunCheckError === 'function'
          ? workshopRuns.reconcileRunCheckError(key, entry.requestId, error, checkToken)
          : null;
        if (rec?.stale) return true;
        render();
        if (rec?.sessionInvalid) {
          showToast(rec.entry?.errorMessage || '原进程会话已失效，结果仍未确认，切勿直接重发；请先核对当前草稿与未批保护稿。');
        } else {
          showToast(error?.message || '核对上次执行失败，请保留输入稍后再试');
        }
      }
      return true;
    }
    if (name === 'ws-refresh-hud') {
      const activeSid = getActiveWorkshopSessionId(state.wsCardId);
      if (activeSid) await refreshMobileWorkshopHarness(activeSid);
      return true;
    }
    if (name === 'ws-check-harness-unresolved') {
      const targetSid = data('session-id') || '';
      const targetReqId = data('request-id') || '';
      const activeSid = getActiveWorkshopSessionId(state.wsCardId);
      if (!supportsWorkshopRunRecovery(api) || !targetSid || !targetReqId || targetSid !== activeSid) return true;
      const slot = state.wsHarnessBySession?.[targetSid];
      if (!slot || !Array.isArray(slot.unresolvedRequestIds) || !slot.unresolvedRequestIds.includes(targetReqId)) {
        return true;
      }
      const seqKey = `${targetSid}::${targetReqId}`;
      const seq = (wsHarnessCheckSeqBySession.get(seqKey) || 0) + 1;
      wsHarnessCheckSeqBySession.set(seqKey, seq);
      try {
        const receipt = unwrap(await api.agents.readRun({ sessionId: targetSid, requestId: targetReqId }));
        if (wsHarnessCheckSeqBySession.get(seqKey) !== seq) return true;
        if (getActiveWorkshopSessionId(state.wsCardId) !== targetSid) return true;
        if (!receipt || receipt.sessionId !== targetSid || receipt.requestId !== targetReqId) {
          showToast('核对回执与当前会话或请求号不匹配，已拒绝采信。');
          return true;
        }
        const liveSlot = state.wsHarnessBySession?.[targetSid];
        if (!liveSlot) return true;
        const checks = liveSlot.unresolvedChecks && typeof liveSlot.unresolvedChecks === 'object'
          ? { ...liveSlot.unresolvedChecks }
          : {};
        const prevCheck = checks[targetReqId] && typeof checks[targetReqId] === 'object' ? checks[targetReqId] : null;
        const prevIds = normalizeUnresolvedSubagentIds(prevCheck?.unresolvedSubagentIds);
        const nextIds = normalizeUnresolvedSubagentIds(receipt.unresolvedSubagentIds);
        const mergedIds = normalizeUnresolvedSubagentIds([...prevIds, ...nextIds]);
        checks[targetReqId] = {
          phase: mergedIds.length > 0 ? 'unknown' : String(receipt.phase || 'unknown'),
          unresolvedSubagentIds: mergedIds,
          errorMessage: mergedIds.length > 0 && receipt.phase && receipt.phase !== 'unknown'
            ? `父轮返回 ${receipt.phase}，但此前已确认的后台考据仍未决。`
            : String(receipt.errorMessage || ''),
          checkedAt: Date.now()
        };
        const nextSlot = { ...liveSlot, unresolvedChecks: checks };
        state.wsHarnessBySession[targetSid] = nextSlot;
        if (getActiveWorkshopSessionId(state.wsCardId) === targetSid) state.wsHarnessState = nextSlot;
        const activeCardObj = getCard(state.wsCardId);
        const activeSessObj = activeCardObj ? getActiveWsSession(activeCardObj.id) : null;
        const activeRunKey = activeCardObj && activeSessObj ? wsRunKey(activeCardObj.id, activeSessObj.id) : '';
        const liveEntry = activeRunKey ? workshopRuns.get(activeRunKey) : null;
        if (liveEntry && liveEntry.sessionId === targetSid && liveEntry.requestId === targetReqId) {
          workshopRuns.applyReceipt(activeRunKey, receipt);
        }
        render();
        showToast(mergedIds.length > 0
          ? `已核对原请求 ${targetReqId}：后台考据仍未决（${mergedIds.join('、')}）。`
          : `已核对原请求 ${targetReqId}：状态 ${checks[targetReqId].phase}`);
      } catch (error) {
        if (wsHarnessCheckSeqBySession.get(seqKey) !== seq) return true;
        if (getActiveWorkshopSessionId(state.wsCardId) !== targetSid) return true;
        const liveSlot = state.wsHarnessBySession?.[targetSid];
        if (!liveSlot) return true;
        const checks = liveSlot.unresolvedChecks && typeof liveSlot.unresolvedChecks === 'object'
          ? { ...liveSlot.unresolvedChecks }
          : {};
        const prevCheck = checks[targetReqId] && typeof checks[targetReqId] === 'object' ? checks[targetReqId] : null;
        const prevIds = normalizeUnresolvedSubagentIds(prevCheck?.unresolvedSubagentIds);
        checks[targetReqId] = {
          phase: prevIds.length > 0 ? 'unknown' : (prevCheck?.phase || 'unknown'),
          unresolvedSubagentIds: prevIds,
          errorMessage: String(error?.message || '核对失败，原未决记录已保留'),
          checkedAt: Date.now()
        };
        const nextSlot = { ...liveSlot, unresolvedChecks: checks };
        state.wsHarnessBySession[targetSid] = nextSlot;
        if (getActiveWorkshopSessionId(state.wsCardId) === targetSid) state.wsHarnessState = nextSlot;
        render();
        showToast(error?.message || '核对原请求失败，已保留旧未决记录。');
      }
      return true;
    }
    if (name === 'ws-read-review-copy') {
      const key = data('session-key') || '';
      const entry = workshopRuns.get(key);
      if (!supportsWorkshopReviewCopy(api)) return true;
      const target = getCard(state.wsCardId);
      const sid = entry?.sessionId || (target ? await agentSession(target).catch(() => '') : '');
      if (target && state.wsCardId !== target.id) return true;
      if (!sid) {
        showToast('当前作品暂无可核对的工坊会话');
        return true;
      }
      const res = unwrap(await api.agents.readReviewCopy({ sessionId: sid }));
      if (target && state.wsCardId !== target.id) return true;
      workshopRuns.setReviewCopy(key, res?.copy || null, { sessionId: sid });
      render();
      showToast(res?.copy ? '已读回未批准保护稿（旧审批票不自动恢复）' : '当前项目没有未批准保护稿');
      return true;
    }
    if (name === 'ws-recover-edit-review') {
      const key = data('session-key') || '';
      const copyId = data('copy-id') || '';
      const recoverAction = data('recover-action') || '';
      if (!key || !copyId || !['reopen', 'dismiss'].includes(recoverAction)) return true;
      if (!supportsWorkshopEditReviewRecovery(api)) {
        showToast('当前服务未开放保护稿送审恢复接口');
        return true;
      }
      const entry = workshopRuns.get(key);
      const target = getCard(state.wsCardId);
      const sid = entry?.sessionId || (target ? await agentSession(target).catch(() => '') : '');
      if (target && state.wsCardId !== target.id) return true;
      if (!sid) {
        showToast('未找到对应的工坊会话 ID，请先读取保护稿');
        return true;
      }
      let res;
      try {
        res = unwrap(await api.agents.recoverEditReview({ sessionId: sid, copyId, action: recoverAction }));
      } catch (err) {
        showToast(err?.message || '保护稿操作回执未确认，请先重新读取保护稿和待审列表，勿自动重发');
        return true;
      }
      let refreshFailed = false;
      try {
        const copyRes = unwrap(await api.agents.readReviewCopy({ sessionId: sid })).copy || null;
        if (target && state.wsCardId !== target.id) return true;
        workshopRuns.setReviewCopy(key, copyRes, { sessionId: sid });
      } catch {
        refreshFailed = true;
      }
      if (recoverAction === 'reopen' && target && (!res?.status || res.status === 'awaiting_confirmation')) {
        const agent = (host.agents[target.id] ||= {});
        const prevSessionId = agent.sessionId;
        if (!prevSessionId || prevSessionId === sid) {
          agent.sessionId = sid;
          try {
            if (typeof api.agents?.pendingProposals === 'function') {
              const pendingRes = unwrap(await api.agents.pendingProposals({ sessionId: sid, proposalView: 'diff' }));
              if (state.wsCardId !== target.id || host.agents[target.id]?.sessionId !== sid) return true;
              const rows = Array.isArray(pendingRes?.proposals) ? pendingRes.proposals : [];
              const filtered = rows
                .filter(item => item && !isVersionRollback(item, state.wsPendingRollbackByCard[target.id]?.proposalId) && (!item.sessionId || item.sessionId === sid))
                .map(item => mapMobileProposalRow(item, { checked: true }));
              if (filtered.length) agent.proposals = filtered;
              if (pendingRes?.permission) {
                agent.permission = pendingRes.permission;
                (host.wsPermBySession ||= new Map()).set(sid, pendingRes.permission);
                syncMobileEditChatPermMode(target);
              }
            }
            if (typeof api.agents?.readEditState === 'function') {
              await refreshAgentDraft(target);
            }
          } catch {
            refreshFailed = true;
          }
        }
      }
      if (target && state.wsCardId !== target.id) return true;
      render();
      const baseMsg = recoverAction === 'dismiss'
        ? (res?.status === 'dismissed' ? '已撤下该组保护稿' : '已发送撤下请求，请核对当前保护稿列表')
        : (res?.status === 'awaiting_confirmation' ? '已重新校验并送审，请核对待审提案后再批准' : '已发送送审请求，请核对待审列表');
      showToast(refreshFailed ? `${baseMsg}（刷新保护稿或待审列表失败，请稍后手动重读）` : baseMsg);
      return true;
    }
    if (name === 'ws-dismiss-run-notice') {
      const key = data('session-key') || '';
      if (key && workshopRuns.dismiss(key)) render();
      return true;
    }
    if (name === 'ws-int-continue') {
      const target = getCard(state.wsCardId);
      if (target) {
        const prompt = '我已提交上述问题的回答，请按我的回答继续推进。';
        await sendWorkshop(target, prompt, prompt);
      }
      return true;
    }
    if (name === 'ws-set-perm') {
      const target = getCard(state.wsCardId);
      if (!target) return true;
      const nextPerm = data('perm');
      const editScope = isEligibleEditChatCard(target);
      if (editScope.eligible) {
        let activeSess = getActiveWsSession(target.id);
        if (!activeSess) {
          activeSess = createBlankEditChatSession({ chatId: 'default', title: '新工作区对话' });
          state.wsSessionsByCard[target.id] = [activeSess];
          state.activeWsSessionByCard[target.id] = activeSess.id;
        }
        const chatId = activeSess.chatId || activeSess.id || '';
        const permKey = `${editScope.workKey}::${chatId}`;
        const pendingCountMap = (host.wsPermPendingCountByChatKey ||= new Map());
        const permSeqMap = (host.wsPermSeqByChatKey ||= new Map());
        const permChainMap = (host.wsPermChainByChatKey ||= new Map());
        const errMap = (host.wsPermErrorByChatKey ||= new Map());
        const permBySession = (host.wsPermBySession ||= new Map());
        const reqSeq = (permSeqMap.get(permKey) || 0) + 1;
        permSeqMap.set(permKey, reqSeq);
        pendingCountMap.set(permKey, (pendingCountMap.get(permKey) || 0) + 1);
        errMap.delete(permKey);
        const prevTask = permChainMap.get(permKey) || Promise.resolve();
        const nextTask = (async () => {
          await prevTask.catch(() => {});
          try {
            const sessionId = await editChatCtrl.ensureSessionForChat({ scope: editScope, chatId });
            const result = unwrap(await api.agents.setPermission({ sessionId, permission: nextPerm }));
            if (permSeqMap.get(permKey) !== reqSeq) return true;
            if (result?.permission !== nextPerm) throw new Error('本地服务未确认改动权限');
            permBySession.set(sessionId, result.permission);
            const agent = (host.agents[target.id] ||= {});
            const currSess = getActiveWsSession(target.id);
            const currChatId = currSess?.chatId || currSess?.id || '';
            const stillSame = state.wsCardId === target.id && currChatId === chatId;
            if (stillSame) {
              agent.sessionId = sessionId;
              agent.permission = result.permission;
              state.wsPermMode = result.permission;
              state.sheet = null;
            }
          } catch (err) {
            if (permSeqMap.get(permKey) === reqSeq) {
              errMap.set(permKey, err?.message || '设置改卡权限失败');
            }
            throw err;
          } finally {
            const nextCount = (pendingCountMap.get(permKey) || 1) - 1;
            if (nextCount <= 0) pendingCountMap.delete(permKey);
            else pendingCountMap.set(permKey, nextCount);
            render();
          }
          return true;
        })();
        const tail = nextTask.catch(() => {});
        permChainMap.set(permKey, tail);
        try {
          await nextTask;
        } finally {
          if (permChainMap.get(permKey) === tail) permChainMap.delete(permKey);
        }
        return true;
      }
      const sessionId = await agentSession(target);
      const result = unwrap(await api.agents.setPermission({ sessionId, permission: nextPerm }));
      if (result.permission !== nextPerm) throw new Error('本地服务未确认改动权限');
      host.agents[target.id].permission = result.permission;
      if (state.wsCardId !== target.id) return true;
      state.wsPermMode = result.permission;
      state.sheet = null; render(); return true;
    }
    if (['ws-apply-diff', 'ws-diff-reject', 'ws-diff-revise'].includes(name)) {
      await decideProposals(getCard(state.wsCardId), name, {
        proposalRevs: data('proposal-revs'),
        proposalId: data('proposal-id'),
        expectedRevision: data('expected-revision')
      });
      return true;
    }
    if (name === 'ws-wb-select-entries') {
      await selectWorldbookProposal(getCard(state.wsCardId), data('proposal-id'), data('expected-revision')); return true;
    }
    if (name === 'ws-int-submit') {
      const target = getCard(state.wsCardId);
      const intId = data('int-id');
      const activeSess = target ? getActiveWsSession(target.id) : null;
      const intTarget = buildEditChatInteractionTarget({ card: target, session: activeSess, api });
      if (intTarget.mode === 'empty' || intTarget.mode === 'unsupported') {
        showToast('当前对话段尚无追问记录，请先核对当前对话。');
        return true;
      }
      const list = intTarget.mode === 'editChat'
        ? ((state.wsEditChatInteractionsByScope && state.wsEditChatInteractionsByScope[intTarget.scopeKey]) || [])
        : ((state.wsInteractionsByCard && state.wsInteractionsByCard[state.wsCardId]) || []);
      const it = list.find(x => x.interactionId === intId);
      if (!target || !it || it.status !== 'pending') {
        if (intTarget.mode === 'editChat') showToast('该追问不属于当前对话段，已阻止跨段提交。');
        return true;
      }
      const draft = (state.wsInteractionDrafts && state.wsInteractionDrafts[intId]) || {};
      const answers = [];
      for (const q of it.questions || []) {
        const qd = draft[q.id] || { selected: [], custom: '' };
        const sel = Array.isArray(qd.selected) ? qd.selected.filter(Boolean) : [];
        const custom = String(qd.custom || '').trim();
        if (!sel.length && !custom) {
          showToast(`请先回答：${q.question}`);
          return true;
        }
        answers.push({ id: q.id, selected: sel, ...(custom ? { custom } : {}) });
      }
      if (!api.agents?.submitInteractionAnswer) throw new Error('当前环境未提供工坊问答提交接口');
      let submitPayload;
      let sessionId = '';
      if (intTarget.mode === 'editChat') {
        const check = canSubmitEditChatInteraction({ target: intTarget, interactionId: intId, currentInteractions: list });
        if (!check.allowed) { showToast(check.reason); return true; }
        submitPayload = { ...check.payloadBase, answers };
      } else {
        sessionId = it.sessionId || await agentSession(target);
        submitPayload = { sessionId, interactionId: intId, answers };
      }
      try {
        unwrap(await api.agents.submitInteractionAnswer(submitPayload));
        delete state.wsInteractionDrafts[intId];
        if (intTarget.mode !== 'editChat') {
          await refreshMobileWorkshopHarness(sessionId, { showLoading: false });
        }
        await syncWorkshopInteractions(target, sessionId, activeSess);
        render();
        showToast('已提交回答给工坊 Agent');
      } catch (err) {
        if (err?.code === 'INTERACTION_ALREADY_ANSWERED') {
          delete state.wsInteractionDrafts[intId];
          if (intTarget.mode !== 'editChat') {
            await refreshMobileWorkshopHarness(sessionId, { showLoading: false });
          }
          await syncWorkshopInteractions(target, sessionId, activeSess);
          render();
          showToast('该问题已经完成作答，已同步最新状态');
          return true;
        }
        throw err;
      }
      return true;
    }
    if (name === 'ws-int-cancel') {
      const target = getCard(state.wsCardId);
      const intId = data('int-id');
      const activeSess = target ? getActiveWsSession(target.id) : null;
      const intTarget = buildEditChatInteractionTarget({ card: target, session: activeSess, api });
      if (intTarget.mode === 'empty' || intTarget.mode === 'unsupported') {
        showToast('当前对话段尚无追问记录，请先核对当前对话。');
        return true;
      }
      const list = intTarget.mode === 'editChat'
        ? ((state.wsEditChatInteractionsByScope && state.wsEditChatInteractionsByScope[intTarget.scopeKey]) || [])
        : ((state.wsInteractionsByCard && state.wsInteractionsByCard[state.wsCardId]) || []);
      const it = list.find(x => x.interactionId === intId);
      if (!target || !it || it.status !== 'pending') {
        if (intTarget.mode === 'editChat') showToast('该追问不属于当前对话段，已阻止跨段跳过。');
        return true;
      }
      if (!api.agents?.cancelInteraction) throw new Error('当前环境未提供工坊问答取消接口');
      const reason = field(`m-ws-int-cancel-${intId}`).trim() || '暂不展开此问题';
      let cancelPayload;
      let sessionId = '';
      if (intTarget.mode === 'editChat') {
        const check = canSubmitEditChatInteraction({ target: intTarget, interactionId: intId, currentInteractions: list });
        if (!check.allowed) { showToast(check.reason); return true; }
        cancelPayload = { ...check.payloadBase, reason };
      } else {
        sessionId = it.sessionId || await agentSession(target);
        cancelPayload = { sessionId, interactionId: intId, reason };
      }
      unwrap(await api.agents.cancelInteraction(cancelPayload));
      delete state.wsInteractionDrafts[intId];
      if (intTarget.mode !== 'editChat') {
        await refreshMobileWorkshopHarness(sessionId, { showLoading: false });
      }
      await syncWorkshopInteractions(target, sessionId, activeSess);
      render();
      showToast('已取消该 Agent 提问');
      return true;
    }
    if (name === 'plugin-clear-key') {
      const plugin = data('plugin');
      if (plugin === 'translate' || plugin === 'image') {
        const image = plugin === 'image', kind = image ? 'image' : 'translation';
        const provider = image ? state.imgChannel : state.trans.provider;
        if (image) state.imgApiKey = ''; else state.trans.apiKey = '';
        (state.pluginVerified ||= {})[image ? 'plg-image-gen' : 'plg-translate'] = false;
        render();
        // clearKey targets the active stored row, never an unsaved selection.
        if (saved[kind]?.provider !== provider) return true;
        const result = requireSettings(await (image ? api.mediaPlugins.clearKey({ kind }) : api.translation.clearKey({})));
        saved[kind] = image ? result.providers.find(row => row.kind === 'image') : result.provider;
      } else await api.mediaPlugins.clearKey({ kind: plugin });
      showToast('密钥已从本地配置清除'); return true;
    }
    if (name === 'ws-refresh-draft') {
      const target = getCard(state.wsCardId);
      const before = host.workshop[target.id]?.saveError ? host.workshop[target.id] : undefined;
      await flushWorkshopInputs();
      const prev = host.workshop[target.id];
      if (prev?.conflict) return handleAction('ws-conflict-retry-read', element, ev);
      const replaceFailed = before === prev ? before : undefined;
      if (host.agents[target.id]?.sessionId) await refreshAgentDraft(target, replaceFailed);
      else await loadWorkshop(target, replaceFailed);
      render(); return true;
    }
    if (name === 'ws-conflict-use-server') {
      const target = getCard(state.wsCardId);
      const previous = host.workshop[target.id];
      if (!previous?.conflict) return true;
      if (host.agents[target.id]?.sessionId) await refreshAgentDraft(target, previous);
      else await loadWorkshop(target, previous);
      if (host.workshop[target.id]?.view === previous.view) return true;
      showToast('已放弃本地冲突修改，并载入服务端最新草稿');
      render(); return true;
    }
    if (name === 'ws-conflict-pick-field') {
      const target = getCard(state.wsCardId);
      const conflict = target ? host.workshop[target.id]?.conflict : null;
      const fieldKey = data('field-key');
      const choice = data('choice');
      if (!conflict || !fieldKey || !['local', 'server'].includes(choice)) return true;
      conflict.fieldChoices = { ...(conflict.fieldChoices || {}), [fieldKey]: choice };
      if (conflict.baselineCard && conflict.localCard && conflict.serverCard) {
        conflict.atDiff = computeAtFieldChanges({
          baselineCard: conflict.baselineCard,
          localCard: conflict.localCard,
          serverCard: conflict.serverCard,
          choices: conflict.fieldChoices
        });
      }
      render(); return true;
    }
    if (name === 'ws-conflict-retry-read') {
      const target = getCard(state.wsCardId);
      const meta = target ? host.workshop[target.id] : null;
      const conflict = meta?.conflict;
      if (!target || !conflict) return true;
      const targetScope = scope(target);
      try {
        const latest = unwrap(await (api.workshopSkills?.readCard
          ? api.workshopSkills.readCard({ scope: targetScope }).catch(() => api.workshop('workshopCardRead', { scope: targetScope }))
          : api.workshop('workshopCardRead', { scope: targetScope })));
        if (!latest?.card) throw new Error('未能读取最新草稿');
        conflict.readError = '';
        conflict.serverRevision = latest.revision;
        conflict.serverSourceRevision = latest.sourceRevision;
        conflict.serverSourceChanged = Boolean(latest.sourceChanged);
        conflict.serverCard = latest.card;
        if (isNativeAtWorkshopCard(latest.card, targetScope.runtimeId) && conflict.baselineCard && conflict.localCard) {
          conflict.atDiff = computeAtFieldChanges({
            baselineCard: conflict.baselineCard,
            localCard: conflict.localCard,
            serverCard: latest.card,
            choices: conflict.fieldChoices
          });
        }
      } catch (err) {
        conflict.readError = err?.message || '读取最新草稿失败，你的本地修改已保留';
        showToast(conflict.readError);
      }
      render(); return true;
    }
    if (name === 'ws-conflict-keep-local') {
      const target = getCard(state.wsCardId);
      const meta = host.workshop[target.id];
      const conflict = meta?.conflict;
      if (!target || !conflict) return true;
      const targetScope = scope(target);
      if (targetScope.runtimeId === 'agent-tavern') {
        if (conflict.code === 'NATIVE_EDIT_CONFLICT' || conflict.serverSourceChanged) {
          showToast('正式作品已改版，请先重新读取核对来源，不能强制覆写');
          return true;
        }
        try {
          const latest = conflict.serverCard
            ? { card: conflict.serverCard, revision: conflict.serverRevision, sourceRevision: conflict.serverSourceRevision, sourceChanged: conflict.serverSourceChanged }
            : unwrap(await (api.workshopSkills?.readCard
              ? api.workshopSkills.readCard({ scope: targetScope }).catch(() => api.workshop('workshopCardRead', { scope: targetScope }))
              : api.workshop('workshopCardRead', { scope: targetScope })));
          if (!latest?.card || !Number.isInteger(latest.revision)) throw new Error('未能读取服务端最新草稿');
          if (latest.sourceChanged || latest.sourceRevision === undefined) {
            conflict.code = 'NATIVE_EDIT_CONFLICT';
            conflict.serverSourceChanged = true;
            render();
            showToast('正式原作已改版，已保留本地输入，请重新读取核对');
            return true;
          }
          const diff = computeAtFieldChanges({
            baselineCard: conflict.baselineCard || meta.baselineCard || meta.card,
            localCard: conflict.localCard,
            serverCard: latest.card,
            choices: conflict.fieldChoices || {}
          });
          conflict.serverCard = latest.card;
          conflict.serverRevision = latest.revision;
          conflict.serverSourceRevision = latest.sourceRevision;
          conflict.atDiff = diff;
          if (diff.hasNonText || diff.conflicts.some(c => c.unpatchable)) {
            render();
            showToast('检测到非单字段改动，无法整卡覆写，请先核对最新草稿');
            return true;
          }
          if (diff.conflicts.length > 0) {
            conflict.code = 'WORKSHOP_FIELD_CONFLICT';
            render();
            showToast('请先逐项确认冲突字段保留本地还是采用服务端');
            return true;
          }
          if (!diff.patchChanges.length) {
            meta.conflict = null;
            meta.saveError = null;
            await loadWorkshop(target);
            showToast('本地修改已与服务端一致，已载入最新草稿');
            render(); return true;
          }
          const patched = unwrap(await api.workshop('workshopCardPatchAtFields', {
            scope: targetScope,
            expectedRevision: latest.revision,
            expectedSourceRevision: latest.sourceRevision,
            changes: diff.patchChanges
          }));
          if (!patched?.saved) throw new Error('本地服务未确认字段保存');
          meta.conflict = null;
          meta.saveError = null;
          await loadWorkshop(target);
          showToast(`已按字段合并保存 r${patched.revision}，未改字段已保留`);
          render(); return true;
        } catch (err) {
          if (['WORKSHOP_COPY_STALE', 'WORKSHOP_FIELD_CONFLICT', 'NATIVE_EDIT_CONFLICT'].includes(err?.code)) {
            conflict.code = err.code;
            conflict.message = err.message || conflict.message;
            if (err.code === 'NATIVE_EDIT_CONFLICT') conflict.serverSourceChanged = true;
            conflict.serverCard = null;
            const refreshed = await (api.workshopSkills?.readCard
              ? api.workshopSkills.readCard({ scope: targetScope }).then(unwrap).catch(() => null)
              : api.workshop('workshopCardRead', { scope: targetScope }).then(unwrap).catch(() => null));
            if (refreshed?.card) {
              conflict.serverCard = refreshed.card;
              conflict.serverRevision = refreshed.revision;
              conflict.serverSourceRevision = refreshed.sourceRevision;
              conflict.serverSourceChanged = Boolean(refreshed.sourceChanged);
              conflict.atDiff = computeAtFieldChanges({
                baselineCard: conflict.baselineCard || meta.baselineCard || meta.card,
                localCard: conflict.localCard,
                serverCard: refreshed.card,
                choices: conflict.fieldChoices || {}
              });
            }
          } else {
            conflict.readError = err?.message || '按字段合并失败';
          }
          showToast(err?.message || '按字段合并失败，本地修改已保留');
          render(); return true;
        }
      }
      if (Number.isInteger(conflict.serverRevision)) meta.revision = conflict.serverRevision;
      else {
        const latest = unwrap(await (api.workshopSkills?.readCard
          ? api.workshopSkills.readCard({ scope: targetScope })
          : api.workshop('workshopCardRead', { scope: targetScope })));
        if (latest && Number.isInteger(latest.revision)) meta.revision = latest.revision;
      }
      if (conflict.localUiSnapshot) {
        Object.assign(target, conflict.localUiSnapshot);
      }
      meta.conflict = null;
      meta.saveError = null;
      await saveWorkshop(target);
      showToast('已按最新版本号保留并保存你的本地修改');
      render(); return true;
    }
    if (name === 'workshop-review-at-rules') { await reviewAtRules(); return true; }
    if (name === 'ws-adopt-new' || name === 'ws-adopt-new-work') {
      const target = getCard(state.wsCardId);
      if (!target || target.id !== state.wsCardId) return true;
      const route = state.routeStack.at(-1), initialSheet = state.sheet;
      if (isRegisteredStCard(target)) {
        if (!await ensureRegisteredDraft(target, route)) return true;
      } else if (!host.workshop[target.id] && !target.projectId) {
        await loadWorkshop(target);
      }
      const draft = await reviewedDraft(target);
      if (target.projectId && (!workshopCanEdit(target, draft) || !draft.generation.complete)) throw new Error('请先完成新卡的四块内容');
      const canUpdateSt = target.runtimeId === 'sillytavern' && canUpdateOriginalWork(target) && !draft.generation && canUpdateStOrigin();
      const canUpdateAt = target.runtimeId === 'agent-tavern' && canUpdateOriginalWork(target) && !draft.generation;
      const effectiveRevision = Math.max(Number(draft.revision || 0), Number(state.stWbPages?.[target.id]?.revision || 0));
      const current = () => !disposed && state.wsCardId === target.id && state.routeStack.at(-1) === route &&
        state.sheet === initialSheet && host.workshop[target.id] === draft;
      const review = { card: target, draft, canUpdateSt, canUpdateAt, effectiveRevision, adoptionSavesByOp: {} };
      await Promise.all([adoptionHistory.refresh(target), verifyReviewVersion(review, current)]);
      if (!current()) return true;
      state.sheet = {
        type: 'ws-review',
        title: '预览与采纳',
        payload: { ...review, ...adoptionView(target, draft) }
      };
      renderSheet(); return true;
    }
    if (['ws-adoption-read', 'ws-adoption-refresh', 'ws-adoption-list-saves', 'ws-adoption-open-save', 'ws-adoption-allow'].includes(name)) {
      const sheet = state.sheet;
      if (sheet?.type !== 'ws-review' || sheet.busy) return true;
      const { card: target, draft, adoptionSavesByOp: saves } = sheet.payload;
      const current = () => !disposed && state.sheet === sheet && state.wsCardId === target.id && host.workshop[target.id] === draft;
      if (!current()) return true;
      const operationId = data('op-id');
      sheet.busy = true;
      try {
        if (name === 'ws-adoption-allow') {
          adoptionHistory.allowAnother(target, draft.revision);
        } else if (name === 'ws-adoption-refresh') {
          await adoptionHistory.refresh(target);
          if (current()) await verifyReviewVersion(sheet.payload, current);
        } else if (name === 'ws-adoption-read') {
          const result = await adoptionHistory.check(target, operationId);
          if (!current()) return true;
          if (result.state === 'completed') {
            if (result.mode === 'update') await verifyReviewVersion(sheet.payload, current);
            if (current()) await refreshLibrary();
          }
          if (current()) showToast(adoptionStatus(result.state, result.mode));
        } else if (name === 'ws-adoption-list-saves') {
          saves[operationId] = { loading: true };
          renderSheet();
          saves[operationId] = await adoptionHistory.listSaves(target, operationId);
        } else {
          const selection = adoptionHistory.selectedSave(target, operationId, saves[operationId], data('session-id'));
          const published = () => state.cards.find(row => row.runtimeId === selection.runtimeId && row.workId === selection.workId);
          if (!published()) await refreshLibrary();
          if (!current()) return true;
          const adopted = published();
          if (!adopted) throw new Error('作品库尚未列出该作品，请刷新作品库');
          await openCard(adopted, { sessionId: selection.sessionId, intent: 'resume', fromAdoption: current });
          if (!current()) return true;
          state.wsPlayOrigin = null; state.sheet = null; state.tab = 'play';
          state.routeStack = [{ name: 'play-room', params: { cardId: adopted.id } }];
          render();
        }
      } catch (error) {
        if (!current()) return true;
        if (name === 'ws-adoption-list-saves') saves[operationId] = { error: error.message || '读取已有存档失败' };
        else showToast(error.message || '暂时无法核对采用记录');
      } finally {
        sheet.busy = false;
        if (current()) {
          Object.assign(sheet.payload, adoptionView(target, draft));
          renderSheet();
        }
      }
      return true;
    }
    if (name === 'ws-adopt-reconcile') {
      const sheet = state.sheet;
      if (sheet?.type !== 'ws-review' || sheet.busy) return true;
      const { card: target } = sheet.payload;
      if (!canUpdateStOrigin() || target?.runtimeId !== 'sillytavern') return true;
      sheet.busy = true;
      try {
        let reconciled = null;
        try {
          reconciled = unwrap(await api.workshop('reconcileStAdoption', { workId: target.workId }));
        } catch {
          reconciled = null;
        }
        if (reconciled?.status === 'committed' || reconciled?.committed === true) {
          const receipt = {
            ...reconciled,
            status: 'committed',
            mode: 'update',
            runtimeId: 'sillytavern',
            workId: reconciled.workId || target.workId,
            title: reconciled.title || target.title
          };
          host.adoptions[target.id] = receipt;
          try {
            await refreshLibrary();
            await loadWorkshop(target);
          } catch {}
          showAdoption(target.id, receipt);
          showToast('已核实 ST 原作更新成功');
          return true;
        }
        const head = unwrap(await api.workshop('readStDefinitionHead', { workId: target.workId }));
        sheet.payload.stHead = head;
        sheet.payload.stHeadError = null;
        sheet.payload.adoptError = `已核实正式头：第 ${head?.revision ?? '?'} 版（${head?.version || '未知'}），暂未确认本次采用完成。`;
        renderSheet();
        showToast('已重新读取正式头状态，请核对后再操作');
        return true;
      } catch (error) {
        sheet.payload.adoptError = `核实正式头失败：${error?.message || '请稍后重试'}`;
        renderSheet();
        showToast(sheet.payload.adoptError);
        return true;
      } finally {
        sheet.busy = false;
      }
    }
    if (name === 'ws-adopt-confirm') {
      const sheet = state.sheet;
      if (sheet?.type !== 'ws-review' || sheet.busy) return true;
      const { card: target, draft } = sheet.payload;
      if (state.wsCardId !== target.id || host.workshop[target.id] !== draft) {
        showToast('草稿已切换，请重新预览后再采纳。'); return true;
      }
      const targetRuntimeId = data('runtime'), mode = data('mode');
      if (mode === 'update' && !canUpdateOriginalWork(target)) {
        showToast('原生草稿没有对应原作，请使用另建作品。'); return true;
      }
      const isStUpdate = targetRuntimeId === 'sillytavern' && mode === 'update';
      if (mode === 'update' && (sheet.payload.checkingUpdate || sheet.payload.updateError || draft.sourceChanged || adoptionHistory.updatePending(target))) {
        showToast(draft.sourceChanged ? '原作已另行修改，请保留这份草稿并另建作品。' : '请先核对当前版本和上一次更新结果。'); return true;
      }
      if (isStUpdate && (!canUpdateStOrigin() || !sheet.payload.canUpdateSt)) {
        showToast('当前未启用 ST 原地更新'); return true;
      }
      const source = target.projectId ? { kind: 'project', projectId: target.projectId } : { kind: 'working-copy', ...scope(target) };
      // r0 尚未独立保存；宿主下次读取时会重新取正式原作。
      const usesOriginal = mode === 'update' || (target.runtimeId === 'agent-tavern' && draft.revision === 0);
      sheet.busy = true;
      let receipt;
      try {
        if (target.runtimeId === 'cooperative-rp-runtime' && target.draftOnly && api.workshopSkills?.adoptLwDraft) {
          const targetScope = scope(target);
          const opKey = `ws:adoptLw:${targetScope.workId}`;
          const operationId = loadPendingOperation(opKey)?.operationId || createOperationId('mlwado');
          savePendingOperation(opKey, { operationId, kind: 'adoptLwDraft', scope: targetScope });
          let adopted;
          try {
            adopted = unwrap(await api.workshopSkills.adoptLwDraft({
              scope: targetScope,
              operationId,
              expectedRevision: draft.revision,
              confirmed: true
            }));
            clearPendingOperation(opKey, operationId);
          } catch (error) {
            if (isUncertainReceiptError(error) && api.workshopSkills?.readOperation) {
              const checked = await reconcilePendingOperation({
                key: opKey,
                operationId,
                readOperation: (id) => api.workshopSkills.readOperation({ scope: targetScope, operationId: id }).then(unwrap)
              });
              if (checked.status === 'completed' && checked.receipt) {
                adopted = checked.receipt;
              } else {
                throw new Error('未收到另建回执，请先核对作品库，避免重复另建');
              }
            } else {
              clearPendingOperation(opKey, operationId);
              throw error;
            }
          }
          if (!adopted?.workId) throw new Error('本地服务未确认本次 Living-World 另建，请核对作品库');
          receipt = {
            status: 'committed',
            mode: 'create',
            runtimeId: adopted.runtimeId || 'cooperative-rp-runtime',
            workId: adopted.workId,
            title: adopted.title || target.title,
            sourceRevision: adopted.sourceRevision ?? draft.revision
          };
          host.adoptions[target.id] = receipt;
        } else if (isStUpdate) {
          const effectiveRevision = Math.max(Number(sheet.payload.effectiveRevision ?? draft.revision ?? 0), Number(state.stWbPages?.[target.id]?.revision || 0));
          const stHead = sheet.payload.stHead;
          if (effectiveRevision < 1) throw new Error('请先保存草稿后再更新 ST 原作');
          if (!stHead || !Number.isInteger(stHead.revision) || stHead.revision < 0) throw new Error('未能确认 ST 正式头修订号，请重新打开预览');
          receipt = await adoptDraft(target, {
            source,
            mode: 'update',
            targetRuntimeId: 'sillytavern',
            expectedRevision: effectiveRevision,
            expectedSourceRevision: stHead.revision
          });
        } else {
          receipt = await adoptDraft(target, { source, mode, targetRuntimeId, expectedRevision: draft.revision,
            ...(usesOriginal ? { expectedSourceRevision: draft.sourceRevision } : {}) });
        }
      } catch (error) {
        if (target.runtimeId !== 'cooperative-rp-runtime' && (error?.adoptionId ||
            error?.code === 'WORKSHOP_CREATION_PENDING' || error?.code === 'WORKSHOP_UPDATE_PENDING')) {
          const current = () => !disposed && state.sheet === sheet && state.wsCardId === target.id && host.workshop[target.id] === draft;
          await adoptionHistory.refresh(target);
          if (!current()) return true;
          const row = error.adoptionId && adoptionHistory.outcome(target, error.adoptionId);
          if (row?.state === 'completed') {
            if (mode === 'update') await verifyReviewVersion(sheet.payload, current);
            if (!current()) return true;
            showToast(mode === 'update' ? '已核实本次更新，旧档保持不变。' : '已核实本次另建，可选择已有存档继续。');
            try { await refreshLibrary(); }
            catch (refreshError) { if (current()) showToast(`已采用，书架未刷新：${refreshError.message}`); }
          } else if (!error.adoptionId) showToast(error.message);
          else if (row?.state === 'failed') showToast(adoptionStatus(row.state, row.mode));
          else showToast(mode === 'update' ? '更新结果未确认，请先核对更新状态。' : '另建结果未确认，请先核对另建状态。');
          sheet.busy = false;
          if (current()) {
            Object.assign(sheet.payload, adoptionView(target, draft));
            renderSheet();
          }
          return true;
        }
        if (state.sheet === sheet) { state.sheet = null; render(); }
        throw error;
      }
      try {
        await refreshLibrary();
        if (mode === 'update' && state.sheet === sheet && state.wsCardId === target.id && host.workshop[target.id] === draft) await loadWorkshop(target);
        if (target?.projectId && host.agents[target.id]?.sessionId) {
          await refreshAgentDraft(target).catch(() => {});
        }
      } finally {
        if (state.sheet === sheet) showAdoption(target.id, receipt);
        else render();
      }
      return true;
    }
    if (name === 'ws-show-adoption') {
      showAdoption(state.wsCardId, host.adoptions[state.wsCardId]); return true;
    }
    if (name === 'ws-play-adopted') {
      const sheet = state.sheet;
      if (sheet?.type !== 'ws-adopted' || sheet.busy) return true;
      sheet.busy = true;
      try {
        const { receipt } = sheet.payload;
        const adopted = state.cards.find(row => row.runtimeId === receipt.runtimeId && row.workId === receipt.workId);
        if (!adopted) throw new Error('作品库尚未列出采纳的作品，请重新读取作品库');
        await openCard(adopted, { intent: 'new' });
        state.wsPlayOrigin = null; state.sheet = null; state.tab = 'play';
        state.routeStack = [{ name: 'play-room', params: { cardId: adopted.id } }];
        render(); return true;
      } finally { sheet.busy = false; }
    }
    if (name === 'ws-undo') {
      const target = getCard(state.wsCardId);
      const draft = await reviewedDraft(target);
      const expectedCardId = target.id;
      const expectedProjectId = target.projectId;
      const sessionId = await agentSession(target);
      const liveCardAfterOpen = getCard(state.wsCardId);
      if (state.wsCardId !== expectedCardId
        || liveCardAfterOpen?.projectId !== expectedProjectId
        || host.agents[expectedCardId]?.sessionId !== sessionId) {
        showToast('当前项目或会话已切换，已取消撤回操作');
        return true;
      }
      const agent = host.agents[target.id];
      const parseIntAttr = raw => {
        if (typeof raw !== 'string') return null;
        const trimmed = raw.trim();
        if (!/^-?\d+$/.test(trimmed)) return null;
        const num = Number(trimmed);
        return Number.isInteger(num) ? num : null;
      };
      const attrRev = data('expected-revision');
      const attrProposal = data('expected-proposal-id');
      const attrBeforeRev = data('expected-before-revision');
      const parsedRev = parseIntAttr(attrRev);
      const parsedBeforeRev = parseIntAttr(attrBeforeRev);
      const expectedProposalId = target.projectId && typeof attrProposal === 'string' && attrProposal.trim() !== ''
        ? attrProposal.trim()
        : '';
      if (target.projectId) {
        if (parsedRev === null || !expectedProposalId) {
          throw new Error('缺少可核对的撤回版本或提案号，请先刷新草稿状态');
        }
      }
      const expectedRevision = parsedRev !== null
        ? parsedRev
        : (Number.isInteger(agent?.edit?.revision) ? agent.edit.revision : draft.revision);
      const expectedBeforeRevision = target.projectId ? parsedBeforeRev : null;
      const undoInput = target.projectId
        ? { sessionId, expectedRevision, expectedProposalId }
        : { sessionId, expectedRevision };
      if (target.projectId) {
        const latestState = unwrap(await api.agents.readEditState({ sessionId, proposalView: 'diff' }));
        const liveCard = getCard(state.wsCardId);
        if (state.wsCardId !== expectedCardId
          || liveCard?.projectId !== expectedProjectId
          || host.agents[expectedCardId]?.sessionId !== sessionId) {
          showToast('当前项目或会话已切换，已取消撤回操作');
          return true;
        }
        const pendingProposals = Array.isArray(latestState?.proposals) ? latestState.proposals : [];
        if (pendingProposals.length > 0 || (agent?.proposals?.length || 0) > 0) {
          await refreshAgentDraft(target).catch(() => {});
          state.sheet = null; render();
          showToast('当前存在待审新提案，请先处理后再决定是否撤回');
          return true;
        }
        const latestEdit = latestState?.edit;
        if (latestEdit?.canUndo !== true || !latestEdit.proposalId || !Number.isInteger(latestEdit.revision)) {
          await refreshAgentDraft(target).catch(() => {});
          state.sheet = null; render();
          showToast('当前没有可撤回的最近一次修改');
          return true;
        }
        const localRev = host.workshop[expectedCardId]?.revision;
        if (latestEdit.revision !== expectedRevision
          || latestEdit.proposalId !== expectedProposalId
          || (Number.isInteger(latestState?.revision) && latestState.revision !== latestEdit.revision)
          || (Number.isInteger(localRev) && localRev !== latestEdit.revision)) {
          await refreshAgentDraft(target).catch(() => {});
          state.sheet = null; render();
          showToast('草稿版本或最近一次修改已变化，已拒绝误撤并刷新状态');
          return true;
        }
      }
      let result;
      try {
        result = unwrap(await api.agents.undoEdit(undoInput));
      } catch (err) {
        if (err?.code === 'CREATOR_PROJECT_BUSY') {
          await refreshAgentDraft(target).catch(() => {});
          state.sheet = null; render();
          showToast('该作品在其他窗口或步骤正忙，已刷新状态，请稍后再试（未重复撤回）');
          return true;
        }
        const isStaleOrLost = err?.code === 'WORKSHOP_COPY_STALE' || isUncertainReceiptError(err);
        if (isStaleOrLost && target.projectId) {
          const check = unwrap(await api.agents.readEditState({ sessionId, proposalView: 'diff' }));
          const matched = Boolean(
            check?.lastUndo
            && check.lastUndo.proposalId === expectedProposalId
            && check.lastUndo.revision === check.revision
            && (expectedBeforeRevision === null || check.lastUndo.beforeRevision === expectedBeforeRevision)
          );
          await refreshAgentDraft(target).catch(() => {
            const nextAgent = host.agents[target.id] || (host.agents[target.id] = {});
            Object.assign(nextAgent, {
              permission: check.permission,
              edit: check.edit,
              lastUndo: check.lastUndo ?? null,
              applicationState: projectApplicationState(target, sessionId, check),
            });
          });
          await loadWorkshop(target).catch(() => {});
          state.sheet = null; render();
          if (matched) {
            showToast('已核对：上一批草稿修改已撤回');
            return true;
          }
          showToast('草稿版本已变化或回执待核对，已刷新最新状态（未重复撤回）');
          return true;
        }
        throw err;
      }
      if (!result.undone) throw new Error('本地服务未确认撤回草稿修改');
      await refreshAgentDraft(target);
      state.sheet = null; render(); showToast('已撤回上一批草稿修改'); return true;
    }
    if (name === 'nai-save-preset') {
      await api.mediaPlugins.saveNovelAiPreset({ ...state.nai });
      showToast('NovelAI 预设已保存'); return true;
    }
    if (name === 'plugin-bgm-rescan' || name === 'bgm-rescan-lib') {
      const lib = unwrap(await api.sceneAudio.library());
      if (lib?.status === 'off') {
        showToast('场景配乐插件未开启，请先启用后再扫描曲库');
        return true;
      }
      if (Array.isArray(lib?.tracks)) state.bgm.tracks = normalizeSceneAudioTracks(lib.tracks);
      render(); showToast(`已刷新本地配乐目录（共 ${state.bgm.tracks.length} 首）`); return true;
    }
    if (name === 'bgm-quick-play' || name === 'bgm-play-track' || name === 'bgm-play') {
      const trackId = data('track-id') || data('tid');
      if (!trackId) throw new Error('未指定音频曲目 ID');
      if (state.bgm.playingId === trackId || bgmPlayer.isPending(trackId)) {
        stopActiveBgmPlayback();
        return true;
      }
      if (!state.plugins.find((row) => row.id === 'plg-scene-bgm')?.enabled) {
        showToast('场景配乐插件当前未开启，请先启用后再播放');
        return true;
      }
      if (isLocalPluginExecutionPaused()) {
        showToast('本地插件运行总开关已关闭，请前往「插件」页顶部开启后再使用');
        return true;
      }
      await bgmPlayer.playTrack({
        trackId,
        fetchAsset: async (id) => unwrap(await api.sceneAudio.asset(id)),
        loop: false
      });
      return true;
    }
    if (name === 'img-run-test' || name === 'tts-run-test') {
      const imageRow = saved.image;
      if (name === 'img-run-test' && !providerForms.matches('image')) {
        state.imgPluginSub = 'channel'; render(); return true;
      }
      const receipt = unwrap(await api.mediaPlugins.preview({ kind: name === 'img-run-test' ? 'image' : 'tts', text: name === 'img-run-test' ? state.imgTestPrompt : state.tts.testText }));
      if (name === 'img-run-test' && (imageRow !== saved.image || !providerForms.matches('image'))) return true;
      const asset = receipt.attachment || receipt.attachments?.[0];
      if (!asset?.url && !asset?.dataUrl) throw new Error('媒体预览未返回资源');
      const mediaUrl = asset.url || asset.dataUrl;
      if (name === 'img-run-test') {
        state.imgTestOutput = mediaUrl;
        (state.pluginVerified ||= {})['plg-image-gen'] = true;
      } else {
        state.ttsPreviewAudioUrl = mediaUrl;
        state.tts.testReady = true;
        (state.pluginVerified ||= {})['plg-ambient-tts'] = true;
        try { await new Audio(mediaUrl).play(); } catch { /* autoplay may require user click on controls */ }
      }
      render();
      showToast(name === 'img-run-test' ? '测试出图成功，已标记为已验证' : '语音合成试听成功，已标记为已验证');
      return true;
    }
    if (name === 'tts-refresh-voices') {
      state.ttsVoiceCatalog = { status: 'loading', provider: state.tts.provider || '', source: '', voices: [], query: state.ttsVoiceCatalog?.query || '', error: '' };
      render();
      try {
        const res = unwrap(await api.mediaPlugins.preview({ kind: 'tts', action: 'listVoices' }));
        state.ttsVoiceCatalog = {
          status: 'ready',
          provider: res?.provider || state.tts.provider || '',
          source: res?.source || 'configured',
          voices: Array.isArray(res?.voices) ? res.voices : [],
          query: state.ttsVoiceCatalog?.query || '',
          error: ''
        };
      } catch (err) {
        state.ttsVoiceCatalog = { status: 'error', provider: state.tts.provider || '', source: '', voices: [], query: '', error: err?.message || '拉取音色目录失败' };
      }
      render();
      return true;
    }
    if (name === 'ws-skill-grill-start') {
      const target = getCard(data('card-id') || state.wsCardId);
      if (!target || !api.workshopSkills?.grill) throw new Error('当前版本未开放 /grill 接口');
      const bag = (state.wsSkillTasks ||= {})[target.id] ||= {};
      const reqText = field('m-ws-grill-req').trim();
      bag.grill = { ...(bag.grill || {}), request: reqText, loading: true };
      render();
      try {
        const res = unwrap(await api.workshopSkills.grill({ scope: scope(target), request: reqText || '请针对当前作品的关键设定分叉提问' }));
        bag.grill = {
          ...(bag.grill || {}),
          interactionId: res.interactionId,
          questions: Array.isArray(res.questions) ? res.questions : [],
          stepIdx: 0,
          answers: {},
          loading: false
        };
      } finally {
        if (bag.grill) bag.grill.loading = false;
        render();
      }
      return true;
    }
    if (name === 'ws-skill-grill-submit') {
      const target = getCard(data('card-id') || state.wsCardId);
      const bag = state.wsSkillTasks?.[target?.id];
      const gr = bag?.grill;
      if (!target || !gr?.interactionId || !api.workshopSkills?.answerGrill) throw new Error('当前没有待提交的 /grill 问卷');
      const answers = {};
      for (const q of (gr.questions || [])) {
        const a = gr.answers?.[q.id] || { selected: [], custom: '' };
        const custom = String(a.custom || '').trim();
        const selected = Array.isArray(a.selected) ? a.selected : [];
        if (custom && !selected.length) answers[q.id] = { custom };
        else if (custom) answers[q.id] = { selected, custom };
        else if (q.multiSelect) answers[q.id] = selected;
        else answers[q.id] = selected[0] || '';
      }
      const res = unwrap(await api.workshopSkills.answerGrill({ scope: scope(target), interactionId: gr.interactionId, answers }));
      const nextPending = Array.isArray(res?.pending) ? res.pending[0] : null;
      bag.grill = {
        request: gr.request || '',
        interactionId: nextPending?.interactionId || null,
        questions: Array.isArray(nextPending?.questions) ? nextPending.questions : [],
        stepIdx: 0,
        answers: {},
        constraints: Array.isArray(res?.constraints) ? res.constraints : (gr.constraints || []),
        loading: false
      };
      render();
      showToast('已将你的设计决定写入创作约束');
      return true;
    }
    if (name === 'ws-skill-goal-plan') {
      const target = getCard(data('card-id') || state.wsCardId);
      if (!target || !api.workshopSkills?.planGoal) throw new Error('当前版本未开放 /goal 接口');
      const objective = field('m-ws-goal-obj').trim();
      if (!objective) throw new Error('请先填写制作目标');
      const budgetRaw = field('m-ws-goal-budget') || '64';
      const maxSteps = budgetRaw === 'until-complete' ? 'until-complete' : Math.max(1, parseInt(budgetRaw, 10) || 64);
      const bag = (state.wsSkillTasks ||= {})[target.id] ||= {};
      bag.goalObjective = objective;
      bag.goalBudget = budgetRaw;
      bag.goalBusy = true;
      render();
      try {
        bag.goal = unwrap(await api.workshopSkills.planGoal({ scope: scope(target), objective, maxSteps }));
      } finally {
        bag.goalBusy = false;
        render();
      }
      return true;
    }
    if (name === 'ws-skill-goal-start' || name === 'ws-skill-goal-resume' || name === 'ws-skill-goal-apply') {
      const target = getCard(data('card-id') || state.wsCardId);
      const bag = state.wsSkillTasks?.[target?.id];
      const g = bag?.goal;
      if (!target || !g?.goalId) throw new Error('未找到当前目标任务');
      const confirmation = await api.requestApproval({ kind: 'agent-proposal', sessionId: g.sessionId, proposalId: g.proposalId });
      const unwrapGoalState = res => {
        if (!res || typeof res !== 'object') return null;
        return res.goal && typeof res.goal === 'object' ? { ...res.goal, job: res.job || res.goal.job || null } : res;
      };
      if (name === 'ws-skill-goal-start') {
        bag.goal = unwrapGoalState(unwrap(await api.workshopSkills.goal({ scope: scope(target), goalId: g.goalId }, confirmation)));
        showToast('已开始后台持续制作，你可以自由离开此页');
      } else if (name === 'ws-skill-goal-resume') {
        bag.goal = unwrapGoalState(unwrap(await api.workshopSkills.resumeGoal({ scope: scope(target), goalId: g.goalId }, confirmation)));
        showToast('已从最近检查点续跑');
      } else {
        const applied = unwrap(await api.workshopSkills.applyGoal({ scope: scope(target), goalId: g.goalId }, confirmation));
        bag.goal = { ...g, appliedRevision: applied?.revision ?? g.sourceRevision };
        await loadWorkshop(target);
        showToast(`已合入工坊草稿 r${applied?.revision ?? ''}（未自动发布）`);
      }
      render();
      if (bag.goal?.status === 'running') {
        const pollGoal = async () => {
          if (disposed || !bag.goal || bag.goal.status !== 'running') return;
          const next = unwrapGoalState(unwrapOptional(await api.workshopSkills.goalStatus({ scope: scope(target), goalId: bag.goal.goalId }).catch(() => null)));
          if (next?.goalId) {
            bag.goal = next;
            const cur = state.routeStack.at(-1);
            if (cur?.name === 'ws-skill-task' || cur?.name === 'workshop-card') render();
          }
          if (!disposed && bag.goal?.status === 'running') setTimeout(pollGoal, 2800);
        };
        setTimeout(pollGoal, 2200);
      }
      return true;
    }
    if (name === 'ws-skill-goal-refresh' || name === 'ws-skill-goal-pause' || name === 'ws-skill-goal-cancel') {
      const target = getCard(data('card-id') || state.wsCardId);
      const bag = state.wsSkillTasks?.[target?.id];
      const g = bag?.goal;
      if (!target || !g?.goalId) return true;
      if (name === 'ws-skill-goal-refresh') {
        const st = unwrapOptional(await api.workshopSkills.goalStatus({ scope: scope(target), goalId: g.goalId }).catch(() => null));
        if (st?.goalId) bag.goal = st;
      } else if (name === 'ws-skill-goal-pause') {
        bag.goal = unwrap(await api.workshopSkills.pauseGoal({ scope: scope(target), goalId: g.goalId }));
        showToast('已暂停制作，检查点已落盘');
      } else {
        bag.goal = unwrap(await api.workshopSkills.cancelGoal({ scope: scope(target), goalId: g.goalId }));
        showToast('已取消当前目标');
      }
      render();
      return true;
    }
    if (name === 'ws-skill-goal-reset') {
      const target = getCard(data('card-id') || state.wsCardId);
      if (target && state.wsSkillTasks?.[target.id]) { state.wsSkillTasks[target.id].goal = null; render(); }
      return true;
    }
    if (name === 'ws-skill-play-run') {
      const target = getCard(data('card-id') || state.wsCardId);
      if (!target || !api.workshopSkills?.play) throw new Error('当前版本未开放 /play 隔离试玩接口');
      const rawPrompts = field('m-ws-play-prompts').trim();
      const prompts = rawPrompts ? rawPrompts.split(/\r?\n/).map((s) => s.trim()).filter(Boolean).slice(0, 3) : undefined;
      const bag = (state.wsSkillTasks ||= {})[target.id] ||= {};
      bag.playPrompts = rawPrompts;
      bag.playBusy = true;
      render();
      try {
        const goalId = bag.goal?.goalId && bag.goal?.status === 'completed' && !bag.goal?.applied && !bag.goal?.appliedRevision
          ? bag.goal.goalId
          : undefined;
        bag.play = unwrap(await api.workshopSkills.play({
          scope: scope(target),
          ...(goalId ? { goalId } : {}),
          ...(prompts?.length ? { prompts } : {})
        }));
      } finally {
        bag.playBusy = false;
        render();
      }
      return true;
    }
    if (name === 'ws-skill-play-fix') {
      const target = getCard(data('card-id') || state.wsCardId);
      const issueId = data('issue-id');
      if (!target || !issueId || !api.workshopSkills?.planGoal) throw new Error('缺少问题 ID 或当前版本不支持 /goal 修复');
      const bag = (state.wsSkillTasks ||= {})[target.id] ||= {};
      if (bag.play?.stale) {
        showToast('当前问题单已失效，请确认选稿并重新运行 /play 试玩后再修复');
        return true;
      }
      if (bag.play?.goalId || bag.play?.checkpoint != null) {
        showToast('本次试玩属于目标检查点报告，未写入工作稿问题单，不能按工作稿立项修复');
        return true;
      }
      bag.goalBusy = true;
      await pushRoute('ws-skill-task', { kind: 'goal', cardId: target.id });
      try {
        bag.goal = unwrap(await api.workshopSkills.planGoal({ scope: scope(target), issueId, maxSteps: 64 }));
      } finally {
        bag.goalBusy = false;
        render();
      }
      return true;
    }
    if (name === 'pick-active-model') {
      const key = data('model-key') || data('key');
      if (['ws','ga'].includes(data('scope'))) {
        await saveSlots([data('scope') === 'ws' ? 'workshop' : 'auxiliary'], key);
        state.sheet = null; render(); showToast('已保存助手模型'); return true;
      }
      await saveMain(key); state.sheet = null; render(); return true;
    }
    if (name === 'export-portable-backup') {
      try {
        const result = await api.exportPortableBackupZip();
        if (result?.status !== 'cancelled') {
          state.backupOpStatus = formatPortableExportReceipt(result);
          render();
          showToast(state.backupOpStatus.toast);
        }
      } catch (error) {
        state.backupOpStatus = formatPortableExportError(error);
        render();
        showToast(state.backupOpStatus.toast);
      }
      return true;
    }
    if (name === 'import-portable-backup') {
      const input = document.createElement('input'); input.type = 'file'; input.accept = '.zip';
      input.onchange = async () => { try {
        if (!input.files[0]) return;
        const file = input.files[0];
        const inspection = await api.inspectPortableBackupZip(file);
        state.sheet = {
          type: 'portable-backup-confirm',
          title: '恢复便携备份',
          payload: { inspection, fileName: file.name }
        };
        renderSheet();
      } catch (error) { report(error); } }; input.click(); return true;
    }
    if (name === 'confirm-portable-backup-restore') {
      const insp = state.sheet?.payload?.inspection || null;
      const inspId = insp?.inspectionId || insp?.id;
      if (!inspId) {
        showToast('备份预检结果已失效，请重新选择 .zip 文件');
        state.sheet = null; render();
        return true;
      }
      try {
        const restored = await api.restorePortableBackupZip({ inspectionId: inspId, onConflict: 'copy' });
        state.backupOpStatus = summarizePortableRestoreReceipt(restored, insp);
        await refreshLibrary().catch(() => {});
        state.sheet = null;
        render();
        showToast(state.backupOpStatus.toast);
      } catch (error) {
        state.backupOpStatus = formatPortableRestoreError(error);
        render();
        showToast(state.backupOpStatus.toast);
      }
      return true;
    }
    if (name === 'archive-audit-run') {
      const targetCard = getCard(data('card-id') || state.activeCardId);
      const bindingId = host.snapshots[targetCard?.id]?.archiveBinding?.bindingId;
      if (!bindingId || !isArchiveAuditSupported(api)) {
        showToast('当前存档未绑定档案或暂不支持档案校勘');
        return true;
      }
      state.archiveAuditBusy = true;
      render();
      try {
        const rawRes = unwrap(await api.archive.auditArchive({}, bindingId));
        const summary = formatArchiveAuditSummary(rawRes);
        state.archiveAuditResult = summary ? { ...summary, bindingId, cardId: targetCard.id } : null;
        showToast(summary?.issues?.length
          ? `校勘完成：发现 ${summary.issues.length} 项待修问题，请确认后再修复`
          : `校勘完成：已检 ${summary?.checked || 0} 条，状态健康`);
      } finally {
        state.archiveAuditBusy = false;
        render();
      }
      return true;
    }
    if (name === 'archive-audit-repair') {
      const ar = state.archiveAuditResult;
      const targetCard = getCard(data('card-id') || ar?.cardId || state.activeCardId);
      const bindingId = host.snapshots[targetCard?.id]?.archiveBinding?.bindingId || ar?.bindingId;
      if (!ar?.auditId || !bindingId || ar.bindingId !== bindingId || !isArchiveAuditSupported(api)) {
        showToast('当前校勘结果已失效，请重新执行「档案校勘」');
        return true;
      }
      const auditId = ar.auditId;
      ar.auditId = '';
      state.archiveAuditBusy = true;
      render();
      try {
        const rawRes = unwrap(await api.archive.auditArchive({ repair: true, confirmed: true, auditId }, bindingId));
        const summary = formatArchiveAuditSummary(rawRes);
        state.archiveAuditResult = summary ? { ...summary, auditId: '', bindingId, cardId: targetCard?.id } : null;
        if (targetCard) await refreshMemory(targetCard);
        showToast(`档案修复完成（处理 ${summary?.repaired?.length || 0} 项）`);
      } catch (error) {
        if (error?.code === 'MEMORY_ARCHIVE_AUDIT_STALE') {
          state.archiveAuditResult = null;
          showToast('校勘结果已过期，请重新点击「档案校勘」后再确认修复');
        } else {
          throw error;
        }
      } finally {
        state.archiveAuditBusy = false;
        render();
      }
      return true;
    }
    if (name === 'archive-audit-dismiss') {
      state.archiveAuditResult = null;
      render();
      return true;
    }
    if (name === 'local-plugin-refresh') {
      if (!isLocalPluginsSupported(api)) return true;
      state.localPluginsList = await listLocalPluginsSafe(api);
      render();
      showToast('已刷新本地插件列表');
      return true;
    }
    if (name === 'local-plugin-import-zip') {
      if (!isLocalPluginsSupported(api)) {
        showToast('当前版本未开放第三方本地插件导入');
        return true;
      }
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.zip,application/zip';
      input.onchange = async () => {
        const file = input.files?.[0];
        if (!file || disposed) return;
        try {
          showToast(`正在安装本地插件 ${file.name}…`);
          const out = await installLocalPluginZipSafe(api, file);
          if (out.status === 'verify') {
            if (Array.isArray(out.plugins)) state.localPluginsList = out.plugins;
            render();
            showToast(out.error.message);
            return;
          }
          const rows = await listLocalPluginsSafe(api).catch(() => []);
          state.localPluginsList = rows.length ? rows : [out.plugin];
          state.localPluginReviewId = out.plugin?.id || '';
          state.localPluginPendingReview = out.plugin || null;
          render();
          showToast(`已安装《${out.plugin?.name || file.name}》（默认停用，请先审查权限）`);
        } catch (error) {
          report(error);
        }
      };
      input.click();
      return true;
    }
    if (name === 'local-plugin-open-review') {
      const pid = data('local-plugin-id');
      state.localPluginReviewId = pid;
      state.localPluginPendingReview = (state.localPluginsList || []).find(item => item.id === pid) || null;
      render();
      return true;
    }
    if (name === 'local-plugin-cancel-review') {
      state.localPluginReviewId = '';
      state.localPluginPendingReview = null;
      render();
      return true;
    }
    if (name === 'local-plugin-confirm-enable') {
      const pid = data('local-plugin-id') || state.localPluginReviewId;
      const target = (state.localPluginsList || []).find(item => item.id === pid) || state.localPluginPendingReview;
      if (!target || state.localPluginBusyIds?.[pid]) return true;
      (state.localPluginBusyIds ||= {})[pid] = true;
      render();
      try {
        await enableLocalPluginWithReview(api, target);
        state.localPluginReviewId = '';
        state.localPluginPendingReview = null;
        state.localPluginsList = await listLocalPluginsSafe(api);
        const refreshed = (state.localPluginsList || []).find(item => item.id === pid);
        if (refreshed?.status === 'enabled' || refreshed?.enabled === true) {
          showToast(`已启用本地插件《${target.name || target.id}》`);
        } else {
          showToast(`插件《${target.name || target.id}》当前状态为「${refreshed?.status || '未知'}」，请核对状态`);
        }
      } catch (error) {
        if (error?.refreshNeeded) {
          state.localPluginsList = await listLocalPluginsSafe(api).catch(() => state.localPluginsList || []);
          state.localPluginReviewId = pid;
        }
        throw error;
      } finally {
        if (state.localPluginBusyIds) delete state.localPluginBusyIds[pid];
        render();
      }
      return true;
    }
    if (name === 'local-plugin-disable') {
      const pid = data('local-plugin-id');
      if (!pid || !api.localPlugins?.disable || state.localPluginBusyIds?.[pid]) return true;
      (state.localPluginBusyIds ||= {})[pid] = true;
      render();
      try {
        await api.localPlugins.disable({ id: pid });
        const nextList = await listLocalPluginsSafe(api);
        state.localPluginsList = nextList;
        const row = (nextList || []).find(item => item.id === pid);
        if (row?.status === 'disabled') {
          if (state.localPluginReviewId === pid) {
            state.localPluginReviewId = '';
            state.localPluginPendingReview = null;
          }
          showToast('已确认停用该本地插件');
        } else {
          showToast(`停用后回读未确认为已停用（当前：${row?.status || '未找到'}），请刷新核实`);
        }
      } catch (error) {
        state.localPluginsList = await listLocalPluginsSafe(api).catch(() => state.localPluginsList || []);
        throw error;
      } finally {
        if (state.localPluginBusyIds) delete state.localPluginBusyIds[pid];
        render();
      }
      return true;
    }
    if (name === 'local-plugin-uninstall') {
      const pid = data('local-plugin-id');
      if (!pid || !api.localPlugins?.uninstall || state.localPluginBusyIds?.[pid]) return true;
      if (data('confirmed') !== 'true') {
        const lp = (state.localPluginsList || []).find(x => x.id === pid);
        state.sheet = {
          type: 'danger-confirm',
          title: '卸载本地插件',
          payload: {
            message: `确定卸载「${lp?.name || pid}」？卸载后将移除插件文件并停用其功能。`,
            confirmLabel: '卸载插件',
            action: 'local-plugin-uninstall',
            attrs: { 'data-local-plugin-id': pid, 'data-confirmed': 'true' }
          }
        };
        renderSheet();
        return true;
      }
      (state.localPluginBusyIds ||= {})[pid] = true;
      try {
        await api.localPlugins.uninstall({ id: pid });
        state.sheet = null;
        if (state.localPluginReviewId === pid) {
          state.localPluginReviewId = '';
          state.localPluginPendingReview = null;
        }
        state.localPluginsList = await listLocalPluginsSafe(api);
        showToast('已卸载该本地插件');
      } catch (err) {
        state.localPluginsList = await listLocalPluginsSafe(api).catch(() => state.localPluginsList);
        throw err;
      } finally {
        if (state.localPluginBusyIds) delete state.localPluginBusyIds[pid];
        render();
      }
      return true;
    }
    if (name === 'wr-grant-work') {
      const runtimeId = data('runtime-id');
      const workId = data('work-id');
      const grantRaw = data('grant') || 'default';
      if (!runtimeId || !workId || !api.webResearch?.grantWork) return true;
      const allowed = grantRaw === 'allow' ? true : grantRaw === 'deny' ? false : null;
      const res = unwrap(await api.webResearch.grantWork({ runtimeId, workId, allowed }));
      if (res && typeof res === 'object') Object.assign(state.webResearch, res);
      state.webResearch.perWorkGrants ||= {};
      if (allowed === null) delete state.webResearch.perWorkGrants[`${runtimeId}:${workId}`];
      else state.webResearch.perWorkGrants[`${runtimeId}:${workId}`] = allowed;
      render();
      showToast(allowed === true ? '已授权该作品联网查证' : allowed === false ? '已禁止该作品联网查证' : '已恢复该作品跟随默认联网策略');
      return true;
    }
    if (name === 'memory-dedup-run') {
      const bindingId = host.snapshots[card.id]?.archiveBinding?.bindingId;
      const res = await memoryLayer2.runArchiveDeduplicate(bindingId, { dedupMode: 'merge' });
      const mergedCount = Array.isArray(res?.items) ? res.items.length
        : Array.isArray(res?.merged) ? res.merged.length : (res?.mergedCount ?? 0);
      await refreshMemory(card);
      render();
      showToast(mergedCount > 0 ? `已合并整理 ${mergedCount} 组重复记忆（支持撤销）` : '当前剧情记忆无重复条目');
      return true;
    }
    if (name === 'memory-dedup-undo') {
      const bindingId = host.snapshots[card.id]?.archiveBinding?.bindingId;
      const dedupId = data('dedup-id') || state.lastArchiveDeduplicationId;
      if (!dedupId) throw new Error('暂无可撤销的记忆整理记录');
      await memoryLayer2.undoArchiveDeduplication(bindingId, dedupId);
      await refreshMemory(card);
      render();
      showToast('已撤销上次去重整理');
      return true;
    }
    if (name === 'personal-memory-create') {
      const title = field('m-pm-title').trim() || '新建个人偏好';
      const text = field('m-pm-content').trim() || '（待补充个人偏好与工坊习惯）';
      const rawScope = field('m-pm-scope');
      const scope = rawScope === 'play' || rawScope === 'workshop' ? rawScope : undefined;
      const category = field('m-pm-category') || (scope === 'workshop' ? 'workshop-habit' : 'writing-preference');
      if (scope === 'play' && category === 'workshop-habit') {
        showToast('「制卡与工坊习惯」仅适用于工坊创作，不能保存到玩家游玩');
        return true;
      }
      await memoryLayer2.createPersonal({
        title,
        text,
        category,
        ...(scope ? { source: { scope } } : {}),
      });
      state.personalMemories = [...memoryLayer2.state.entries];
      state.personalTrash = [...memoryLayer2.state.trash];
      state.sheet = null;
      render();
      showToast('已保存个人偏好记忆');
      return true;
    }
    if (name === 'personal-memory-edit') {
      const id = data('id') || data('pm-id') || state.sheet?.payload?.id || '';
      const rawTitle = field('m-pm-edit-title').trim();
      const text = field('m-pm-edit-text').trim();
      if (!id || !text) {
        showToast('正文不能为空');
        return true;
      }
      const prev = (state.personalMemories || []).find((pm) => pm.id === id);
      const prevTitle = String(prev?.title || '').trim();
      const patch = { id, text };
      if (rawTitle && rawTitle !== prevTitle) patch.title = rawTitle;
      await memoryLayer2.updatePersonal(patch);
      state.personalMemories = [...memoryLayer2.state.entries];
      state.personalTrash = [...memoryLayer2.state.trash];
      state.sheet = null;
      render();
      showToast('已更新偏好记忆');
      return true;
    }
    if (name === 'personal-memory-remove') {
      const pmId = data('pm-id');
      const removeRes = await memoryLayer2.removePersonal(pmId);
      state.personalMemories = [...memoryLayer2.state.entries];
      state.personalTrash = [...memoryLayer2.state.trash];
      const undoTrashId = typeof removeRes?.trashId === 'string' && removeRes.trashId.trim() ? removeRes.trashId.trim() : '';
      render();
      if (undoTrashId) {
        showToast('已移出该条偏好记忆', {
          actionLabel: '撤销',
          durationMs: 5000,
          onAction: async () => {
            try {
              await memoryLayer2.restoreTrash(undoTrashId);
              state.personalMemories = [...memoryLayer2.state.entries];
              state.personalTrash = [...memoryLayer2.state.trash];
              render();
              showToast('已恢复该条记忆');
            } catch (error) { report(error); }
          }
        });
      } else {
        showToast('已移出该条偏好记忆');
      }
      return true;
    }
    if (name === 'personal-memory-restore') {
      await memoryLayer2.restoreTrash(data('trash-id'));
      state.personalMemories = [...memoryLayer2.state.entries];
      state.personalTrash = [...memoryLayer2.state.trash];
      render();
      showToast('已恢复该条记忆');
      return true;
    }
    if (name === 'personal-memory-curate-preview') {
      state.personalCuratePreview = await memoryLayer2.previewCurate({});
      render();
      showToast(`整理预检完成：${(state.personalCuratePreview?.proposals || []).length} 项建议`);
      return true;
    }
    if (name === 'personal-memory-curate-apply') {
      await memoryLayer2.applyCurate({});
      state.personalCuratePreview = null;
      state.personalMemories = [...memoryLayer2.state.entries];
      state.personalTrash = [...memoryLayer2.state.trash];
      render();
      showToast('已应用个人记忆整理（旧版本已备份至回收站）');
      return true;
    }
    if (name === 'lw-set-narration-mode') {
      const rawVal = data('mode');
      const snap = host.snapshots[card.id];
      if (!snap || snap.protocol !== 'lw-work/v1' || !snap.branchId || !snap.opening?.id || !snap.sessionId) {
        showToast('仅正式 Living-World 活世界存档支持切换叙事视角');
        return true;
      }
      if (snap.lwChronicler?.status === 'pending') {
        showToast('场记整理中，请稍候切换叙事视角');
        return true;
      }
      const narrationMode = rawVal === 'default' || rawVal === 'null' ? null : rawVal;
      const q = {
        runtimeId: 'cooperative-rp-runtime',
        workId: snap.workId || card.workId,
        sessionId: snap.sessionId,
        branchId: snap.branchId,
        openingId: snap.opening.id
      };
      const labels = { limited: '严格限知', dramatic: '戏剧旁白' };
      try {
        const res = unwrap(await api.play.setNarrationMode({ ...q, narrationMode }));
        const effective = res?.narrationMode || snap.narrationMode;
        if (['limited', 'dramatic'].includes(effective)) {
          snap.narrationMode = effective;
          card.narrationMode = effective;
        }
        state.sheet = null;
        render();
        showToast(narrationMode === null
          ? `已恢复跟随作品默认视角（当前：${labels[effective] || effective || '默认'}）`
          : `已切换后续新楼叙事视角：${labels[effective] || effective}`);
      } catch (error) {
        if (error?.code === 'PLAY_OPERATION_UNSUPPORTED') {
          card.lwNarrationUnsupported = true;
          state.sheet = null;
          render();
          showToast('当前经典规则存档不支持叙事视角切换');
          return true;
        }
        if (isUncertainReceiptError(error) && api.play?.getNarrationMode) {
          const fresh = await api.play.getNarrationMode(q).then(unwrap).catch(() => null);
          if (['limited', 'dramatic'].includes(fresh?.narrationMode)) {
            snap.narrationMode = fresh.narrationMode;
            card.narrationMode = fresh.narrationMode;
          }
          render();
          showToast('未收到叙事视角回执，已重新核对当前生效视角');
          return true;
        }
        showToast(error?.code === 'LW_RECOVERY_CONTEXT_CHANGED'
          ? '请先完成当前阶段恢复后再切换叙事视角'
          : error?.code === 'TURN_BUSY'
            ? '场记整理中，请稍候切换叙事视角'
            : (error || '切换叙事视角失败'));
      }
      return true;
    }
    if (name === 'lw-set-difficulty') {
      const mode = data('mode') || 'hardcore';
      const lwScope = { workId: card.workId, sessionId: card.sessionId || 'main', branchId: card.branchId || 'main' };
      await lwTrainerSession.setDifficulty(lwScope, mode, 'session');
      card.lwDifficultyMode = mode;
      state.lwTrainerState = { ...lwTrainerSession.state, ...lwScope };
      render();
      showToast(`已切换本局难度：${LW_DIFFICULTY_LABELS[mode] || mode}`);
      return true;
    }
    if (name === 'open-lw-trainer-sheet') {
      const lwScope = { workId: card.workId, sessionId: card.sessionId || 'main', branchId: card.branchId || 'main' };
      const res = await lwTrainerSession.refresh(lwScope);
      state.lwTrainerState = { ...res, ...lwScope };
      state.sheet = { type: 'lw-trainer', title: '风灵月影 · LW 活世界微调台', payload: { cardId: card.id } };
      renderSheet();
      return true;
    }
    if (name === 'lw-trainer-pick-field') {
      const key = data('field-key') || '';
      const fieldType = data('field-type') || 'number';
      const box = document.getElementById('m-lw-trainer-patch');
      if (box && key) {
        const sample = fieldType === 'integer' || fieldType === 'number'
          ? { delta: { [key]: 1 } }
          : fieldType === 'boolean'
            ? { set: { [key]: true } }
            : { set: { [key]: '' } };
        box.value = JSON.stringify(sample);
        box.focus();
      }
      return true;
    }
    if (name === 'lw-trainer-apply-patch') {
      const lwScope = { workId: card.workId, sessionId: card.sessionId || 'main', branchId: card.branchId || 'main' };
      const targetActor = field('m-lw-trainer-target').trim() || 'world';
      const rawJson = field('m-lw-trainer-patch').trim();
      if (!rawJson) throw new Error('请输入有效的 JSON 修改补丁');
      const patch = JSON.parse(rawJson);
      const reason = field('m-lw-trainer-reason').trim() || '手机端风灵月影调整';
      const res = await lwTrainerSession.applyPatch(lwScope, { actorOrTarget: targetActor, patch, reason });
      if (res?.ok === false) throw new Error(res.error?.message || '硬账修改未通过校验');
      state.lwTrainerState = { ...lwTrainerSession.state, ...lwScope };
      applySnapshot(card, await api.play.read(playInput(card)));
      renderSheet();
      showToast('已写入硬账调整（可随时在审计日志撤销）');
      return true;
    }
    if (name === 'lw-trainer-undo-audit') {
      const lwScope = { workId: card.workId, sessionId: card.sessionId || 'main', branchId: card.branchId || 'main' };
      const auditId = Number(data('audit-id'));
      if (!Number.isSafeInteger(auditId) || auditId <= 0) throw new Error('无效的审计记录编号');
      await lwTrainerSession.undoAudit(lwScope, auditId);
      state.lwTrainerState = { ...lwTrainerSession.state, ...lwScope };
      applySnapshot(card, await api.play.read(playInput(card)));
      renderSheet();
      showToast('已撤销该条审计记录');
      return true;
    }
    if (name === 'lw-trainer-queue-fate') {
      const lwScope = { workId: card.workId, sessionId: card.sessionId || 'main', branchId: card.branchId || 'main' };
      const text = field('m-lw-trainer-fate').trim();
      const tone = field('m-lw-trainer-tone') || '自然巧合';
      if (!text) throw new Error('请输入下回合命运干涉指令');
      await lwTrainerSession.queueFateDirective(lwScope, { text, tone });
      state.lwTrainerState = { ...lwTrainerSession.state, ...lwScope };
      renderSheet();
      showToast('命运干涉已排入下回合（回合成功后自动核销）');
      return true;
    }
    if (name === 'open-context-detail-sheet') {
      const scopeKind = data('scope') || 'workshop';
      const active = scopeKind === 'general' ? null : (scopeKind === 'play' ? activeCard() : getCard(state.wsCardId));
      const ctxScope = scopeKind === 'general'
        ? { runtimeId: 'workshop', workId: 'general', sessionId: host.generalAgentSession || 'general', branchId: 'main', scene: 'workshop' }
        : scopeKind === 'workshop'
          ? (active ? { runtimeId: active.runtimeId, workId: active.workId, sessionId: host.agents[active.id]?.sessionId || active.sessionId || 'main', branchId: 'main', scene: 'workshop' } : null)
          : (active ? contextInsightScope(active) : null);
      const [sessionData, sevenDay] = await Promise.all([
        ctxScope && api.contextInsight?.readSession ? api.contextInsight.readSession(ctxScope).catch(() => null) : Promise.resolve(null),
        api.contextInsight?.readSevenDay ? api.contextInsight.readSevenDay({}).catch(() => null) : Promise.resolve(null)
      ]);
      state.contextInsightSnapshot = { session: contextMeterSession(sessionData), sevenDay, scopeKind };
      state.sheet = { type: 'context-detail', title: '上下文与缓存实时监控', payload: { scopeKind } };
      renderSheet();
      return true;
    }
    if (name === 'open-story-book-sheet') {
      const target = getCard(data('card-id') || state.activeCardId);
      const memories = Object.values(state.memoriesBySystem || {}).flat().filter(row => row.cardId === target.id);
      const snap = host.snapshots[target.id];
      const lwScope = buildLwSessionScope(snap);
      const supportsSkipHidden = Boolean(lwScope && host.storyBookSkipHidden === true);
      state.storyBook = storyBookSession.state;
      state.sheet = { type: 'story-book', title: '互动故事成书工坊', payload: { cardId: target.id } };
      renderSheet();
      await storyBookSession.prepare(target, {
        memories,
        worldbook: target.worldbook || [],
        ...(supportsSkipHidden ? { lwScope, expectedRevision: getLwExpectedRevision(snap), supportsSkipHidden: true, skipHidden: false } : {})
      });
      state.storyBook = storyBookSession.state;
      renderSheet();
      return true;
    }
    if (name === 'sb-toggle-skip-hidden') {
      if (storyBookSession.state.busy || !storyBookSession.state.supportsSkipHidden) return true;
      const next = !storyBookSession.state.skipHidden;
      state.storyBook = storyBookSession.state;
      renderSheet();
      try {
        await storyBookSession.setSkipHidden(next);
      } catch (err) {
        showToast(err?.message || '切换成书筛选失败');
      }
      state.storyBook = storyBookSession.state;
      renderSheet();
      return true;
    }
    if (name === 'ws-wb-precheck-compare') {
      const target = getCard(state.wsCardId);
      if (!target || !api?.workshopPrecheck?.compare) return true;
      const sampleEl = typeof document !== 'undefined' && typeof document.getElementById === 'function' ? document.getElementById('m-ws-wb-precheck-input') : null;
      const sample = String(sampleEl?.value ?? state.wsPrecheckInput ?? '').trim();
      state.wsPrecheckInput = sample;
      const rtId = target.runtimeId || (target.systemId === 'st' ? 'sillytavern' : target.systemId);
      const targetWorkId = target.workId || target.id;
      state.wsPrecheckCompare = { cardId: target.id, busy: true, data: null, error: '' };
      render();
      try {
        let snap = host.snapshots[target.id] || null;
        if ((!snap || !snap.archiveBinding?.bindingId) && target.sessionId && api?.play?.read) {
          snap = unwrap(await api.play.read({
            runtimeId: rtId,
            workId: targetWorkId,
            sessionId: target.sessionId
          }));
        }
        if (!snap || !snap.archiveBinding?.bindingId) {
          throw new Error('请先打开已有存档或隔离试玩档，再进行正式复算对照（不会自动新建正式存档）。');
        }
        const req = buildWorkshopPrecheckRequest(snap, sample);
        const res = unwrap(await api.workshopPrecheck.compare(req));
        if (!verifyWorkshopPrecheckReply(req, res)) {
          throw Object.assign(new Error('正式复算回执与当前试档作用域或修订不一致，已丢弃旧结果。'), { code: 'REVISION_STALE' });
        }
        state.wsPrecheckCompare = { cardId: target.id, busy: false, data: res, error: '' };
      } catch (err) {
        state.wsPrecheckCompare = { cardId: target.id, busy: false, data: null, error: formatWorkshopPrecheckError(err) };
      }
      render();
      return true;
    }
    if (name === 'open-branches-sheet') {
      const target = getCard(data('card-id') || state.activeCardId);
      state.sheet = { type: 'branches', title: '开场白与存档分支', payload: { cardId: target?.id || state.activeCardId } };
      renderSheet();
      const snap = target ? host.snapshots[target.id] : null;
      const lwScope = buildLwSessionScope(snap);
      if (lwScope && host.lwBranches === true && api?.play?.listBranches) {
        const bKey = `${lwScope.workId}::${lwScope.sessionId}::${lwScope.openingId}`;
        const map = (state.lwBranchesByKey ||= {});
        map[bKey] = { ...(map[bKey] || {}), loading: true, busy: false, error: '' };
        renderSheet();
        try {
          const res = unwrap(await api.play.listBranches(lwScope));
          map[bKey] = {
            loading: false, loaded: true, busy: false, error: '',
            branchId: res?.branchId || lwScope.branchId,
            revision: String(res?.revision ?? getLwExpectedRevision(snap)),
            branches: Array.isArray(res?.branches) ? res.branches : []
          };
        } catch (err) {
          map[bKey] = {
            loading: false, loaded: true, busy: false,
            error: formatLwSessionControlError(err, { actionLabel: '读取分支列表' }),
            branchId: lwScope.branchId,
            revision: getLwExpectedRevision(snap),
            branches: map[bKey]?.branches || []
          };
        }
        if (state.sheet?.type === 'branches') renderSheet();
      }
      return true;
    }
    if (name === 'lw-branches-refresh') {
      const target = getCard(data('card-id') || state.activeCardId);
      const snap = target ? host.snapshots[target.id] : null;
      const lwScope = buildLwSessionScope(snap);
      if (!lwScope || !api?.play?.listBranches) return true;
      const bKey = `${lwScope.workId}::${lwScope.sessionId}::${lwScope.openingId}`;
      const map = (state.lwBranchesByKey ||= {});
      map[bKey] = { ...(map[bKey] || {}), loading: true, error: '' };
      if (state.sheet?.type === 'branches') renderSheet();
      try {
        const res = unwrap(await api.play.listBranches(lwScope));
        map[bKey] = {
          loading: false, loaded: true, busy: false, error: '',
          branchId: res?.branchId || lwScope.branchId,
          revision: String(res?.revision ?? getLwExpectedRevision(snap)),
          branches: Array.isArray(res?.branches) ? res.branches : []
        };
      } catch (err) {
        map[bKey] = { ...(map[bKey] || {}), loading: false, error: formatLwSessionControlError(err, { actionLabel: '读取分支列表' }) };
      }
      if (state.sheet?.type === 'branches') renderSheet();
      return true;
    }
    if (name === 'lw-switch-branch') {
      return switchLwBranch(card, data('target-branch-id'));
    }
    if (name === 'open-lw-actor-models') {
      const target = getCard(data('card-id') || state.activeCardId);
      const snap = target ? host.snapshots[target.id] : null;
      const lwScope = buildLwSessionScope(snap);
      if (!target || !lwScope || !api?.play?.getActorModelOverrides) {
        showToast('当前作品暂不支持活世界逐角色选模');
        return true;
      }
      state.lwActorModels = {
        cardId: target.id,
        scope: lwScope,
        expectedRevision: getLwExpectedRevision(snap),
        loading: true,
        busy: false,
        channels: [],
        actors: extractLwEligibleActors(snap),
        drafts: {},
        error: ''
      };
      state.sheet = { type: 'lw-actor-models', title: '逐角色独立选模', payload: { cardId: target.id } };
      renderSheet();
      try {
        const res = unwrap(await api.play.getActorModelOverrides(lwScope));
        const overrides = res?.actorModelOverrides && typeof res.actorModelOverrides === 'object' ? res.actorModelOverrides : {};
        state.lwActorModels = {
          ...state.lwActorModels,
          expectedRevision: String(res?.revision ?? state.lwActorModels.expectedRevision),
          channels: Array.isArray(res?.channels) ? res.channels : [],
          actors: extractLwEligibleActors(host.snapshots[target.id], overrides),
          drafts: { ...overrides },
          loading: false,
          error: ''
        };
      } catch (err) {
        state.lwActorModels = {
          ...state.lwActorModels,
          loading: false,
          error: formatLwSessionControlError(err, { actionLabel: '读取逐角色选模' })
        };
      }
      if (state.sheet?.type === 'lw-actor-models') renderSheet();
      return true;
    }
    if (name === 'save-lw-actor-models' || name === 'clear-lw-actor-models') {
      const ms = state.lwActorModels;
      if (!ms || ms.busy || !api?.play?.setActorModelOverrides) return true;
      const target = getCard(ms.cardId) || activeCard();
      const nextOverrides = {};
      if (name === 'save-lw-actor-models') {
        document.querySelectorAll('[data-m-lw-actor-channel-select]').forEach(sel => {
          const actorId = sel.getAttribute('data-m-lw-actor-channel-select');
          const chId = String(sel.value || '').trim();
          if (actorId && chId) nextOverrides[actorId] = chId;
        });
      }
      ms.busy = true;
      ms.error = '';
      if (state.sheet?.type === 'lw-actor-models') renderSheet();
      try {
        const saved = unwrap(await api.play.setActorModelOverrides({
          ...ms.scope,
          expectedRevision: ms.expectedRevision,
          actorModelOverrides: nextOverrides
        }));
        if (target) {
          const refreshed = await api.play.read(playInput(target)).then(unwrap).catch(() => null);
          if (refreshed && activeCard()?.id === target.id) applySnapshot(target, refreshed);
        }
        state.lwActorModels = null;
        state.sheet = null;
        render();
        showToast(name === 'clear-lw-actor-models'
          ? '已清空逐角色模型覆写，全部恢复团队默认路由'
          : `已保存逐角色选模（${Object.keys(nextOverrides).length} 位角色${saved?.changed === false ? '，未变动' : ''}）`);
      } catch (err) {
        if (['REVISION_CONFLICT', 'LW_BRANCH_MISMATCH'].includes(err?.code) && target) {
          const refreshed = await api.play.read(playInput(target)).then(unwrap).catch(() => null);
          if (refreshed && activeCard()?.id === target.id) applySnapshot(target, refreshed);
          const reread = await api.play.getActorModelOverrides(buildLwSessionScope(host.snapshots[target.id]) || ms.scope).then(unwrap).catch(() => null);
          if (reread) {
            ms.expectedRevision = String(reread.revision ?? ms.expectedRevision);
            ms.channels = Array.isArray(reread.channels) ? reread.channels : ms.channels;
          }
        }
        ms.busy = false;
        ms.error = formatLwSessionControlError(err, { actionLabel: '保存逐角色选模' });
        if (state.sheet?.type === 'lw-actor-models') renderSheet();
        showToast(ms.error);
      }
      return true;
    }
    if (name === 'lw-toggle-turn-hidden') {
      const target = getCard(data('card-id') || state.activeCardId);
      const snap = target ? host.snapshots[target.id] : null;
      const lwScope = buildLwSessionScope(snap);
      const turnNumber = Number(data('turn-number'));
      const turnId = String(data('turn-id') || '').trim();
      const nextHidden = data('next-hidden') === 'true';
      if (!target || !lwScope || !Number.isSafeInteger(turnNumber) || turnNumber < 1 || !api?.play?.setTurnHiddenFromContext) return true;
      state.sheet = null;
      renderSheet();
      try {
        unwrap(await api.play.setTurnHiddenFromContext({
          ...lwScope,
          expectedRevision: getLwExpectedRevision(snap),
          turnNumber,
          ...(turnId ? { turnId } : {}),
          hiddenFromContext: nextHidden
        }));
        const refreshed = await api.play.read(playInput(target)).then(unwrap).catch(() => null);
        if (refreshed && activeCard()?.id === target.id) applySnapshot(target, refreshed);
        render();
        showToast(nextHidden ? `第 ${turnNumber} 轮已对后续上下文隐藏（不回滚已结事实与硬账）` : `第 ${turnNumber} 轮已恢复纳入后续上下文`);
      } catch (err) {
        if (['REVISION_CONFLICT', 'LW_TURN_MISMATCH', 'LW_BRANCH_MISMATCH'].includes(err?.code)) {
          const refreshed = await api.play.read(playInput(target)).then(unwrap).catch(() => null);
          if (refreshed && activeCard()?.id === target.id) applySnapshot(target, refreshed);
          render();
        }
        showToast(formatLwSessionControlError(err, { actionLabel: '更新楼层隐藏状态' }));
      }
      return true;
    }
    if (name === 'sb-set-tier') {
      storyBookSession.state.tier = Number(data('tier') || 1);
      state.storyBook = storyBookSession.state;
      renderSheet();
      return true;
    }
    if (name === 'sb-set-format') {
      storyBookSession.state.format = data('format') || 'epub';
      state.storyBook = storyBookSession.state;
      renderSheet();
      return true;
    }
    if (name === 'sb-run-export') {
      const title = field('m-sb-title').trim() || storyBookSession.state.title;
      const author = field('m-sb-author').trim();
      state.storyBook = storyBookSession.state;
      renderSheet();
      const res = await storyBookSession.runExport({ title, author, ...(selection() ? { modelSelection: selection() } : {}) });
      state.storyBook = storyBookSession.state;
      renderSheet();
      showToast(res?.exportStatus === 'cancelled' ? '已取消保存故事书文件' : `故事书已生成并保存：${res.filename}`);
      return true;
    }
    if (name === 'open-card-upgrade-sheet') {
      const target = getCard(data('card-id') || state.wsCardId);
      if (!host.workshop[target.id]) await loadWorkshop(target);
      const rawCard = host.workshop[target.id]?.card;
      state.cardUpgrade = cardUpgradeSession.state;
      state.sheet = { type: 'card-upgrade', title: '老卡升级与另存', payload: { cardId: target.id } };
      renderSheet();
      await cardUpgradeSession.start(target, rawCard);
      state.cardUpgrade = cardUpgradeSession.state;
      renderSheet();
      return true;
    }
    if (name === 'cu-set-step') {
      cardUpgradeSession.state.step = Number(data('step') || 1);
      state.cardUpgrade = cardUpgradeSession.state;
      renderSheet();
      return true;
    }
    if (name === 'cu-set-target') {
      cardUpgradeSession.state.target = data('target') || 'agent-tavern';
      state.cardUpgrade = cardUpgradeSession.state;
      renderSheet();
      return true;
    }
    if (name === 'cu-toggle-model') {
      cardUpgradeSession.state.useModel = !cardUpgradeSession.state.useModel;
      state.cardUpgrade = cardUpgradeSession.state;
      renderSheet();
      return true;
    }
    if (name === 'cu-generate-preview') {
      state.cardUpgrade = cardUpgradeSession.state;
      renderSheet();
      await cardUpgradeSession.generatePreview({ ...(selection() ? { modelSelection: selection() } : {}) });
      state.cardUpgrade = cardUpgradeSession.state;
      renderSheet();
      return true;
    }
    if (name === 'cu-export-lw-json') {
      const res = await cardUpgradeSession.exportLwJsonBlob();
      showToast(res?.status === 'cancelled' ? '已取消保存 Living-World 作品包' : `已保存 Living-World 作品包：${res?.fileName || '.lw-work.json'}`);
      return true;
    }
    if (name === 'cu-reconcile-adopt') {
      const checked = await cardUpgradeSession.reconcileAdopt();
      if (checked?.status === 'completed') await refreshLibrary();
      state.cardUpgrade = cardUpgradeSession.state;
      render();
      renderSheet();
      showToast(checked?.status === 'completed' ? '已确认新作品入库完成' : (cardUpgradeSession.state.error || '尚未查到完成回执'));
      return true;
    }
    if (name === 'cu-adopt-new') {
      await cardUpgradeSession.adoptAsNewWork();
      await refreshLibrary();
      state.cardUpgrade = cardUpgradeSession.state;
      render();
      renderSheet();
      showToast('已采用为新作品，原 ST 角色卡保持完好');
      return true;
    }
    if (name === 'cu-play-adopted') {
      const adopted = cardUpgradeSession.state.adopted;
      const runtimeId = adopted?.target === 'living-world' ? 'cooperative-rp-runtime' : 'agent-tavern';
      const workId = adopted?.receipt?.workId || adopted?.receipt?.id;
      await refreshLibrary();
      const created = state.cards.find(c => c.runtimeId === runtimeId && c.workId === workId)
        || state.cards.find(c => c.workId === workId);
      if (!created) throw new Error('尚未在作品库找到刚采用的新作品，请稍后重试');
      state.sheet = null;
      await openCard(created);
      await pushRoute('play-room', { cardId: created.id });
      return true;
    }
    if (name === 'recheck-local-plugins-master') {
      const res = await refreshLocalPluginExecution({ silent: false });
      if (res?.status === 'ready') {
        showToast(`已核对真实插件运行状态：${res.enabled ? '已开启' : '已暂停'}（r${res.revision}）`);
      }
      return true;
    }
    if (name === 'toggle-local-plugins-master') {
      if (!supportsLocalPluginExecution(api)) {
        showToast('当前环境未开放本地插件总开关，不可从页面自行切换');
        return true;
      }
      const cur = state.localPluginExecution || {};
      if (cur.busy) return true;
      if (cur.status === 'storage-error') {
        showToast(cur.errorMessage || '插件运行状态记录损坏，本地插件保持暂停，原文件已保留。');
        return true;
      }
      if (cur.status !== 'ready' || !Number.isSafeInteger(cur.revision)) {
        const fresh = await refreshLocalPluginExecution({ silent: false });
        if (fresh?.status === 'ready') showToast(`已同步最新状态（${fresh.enabled ? '已开启' : '已暂停'}），请确认后再切换`);
        return true;
      }
      const nextEnabled = !cur.enabled;
      const expectedRevision = cur.revision;
      state.localPluginExecution = { ...cur, busy: true, uncertain: false, conflict: false, errorMessage: '' };
      render();
      const res = await setLocalPluginExecutionState(api, { enabled: nextEnabled, expectedRevision });
      if (res.ok) {
        state.localPluginExecution = {
          supported: true,
          loaded: true,
          busy: false,
          status: 'ready',
          enabled: res.enabled,
          revision: res.revision,
          uncertain: false,
          conflict: false,
          errorCode: '',
          errorMessage: ''
        };
        state.localPluginsMasterEnabled = res.enabled;
        if (!res.enabled) stopActiveBgmPlayback();
        await refreshBundledPluginStates().catch(() => {});
        render();
        showToast(res.enabled ? '已开启本地插件运行总开关（正式游玩与试玩同步生效）' : '已暂停全部本地插件运行（已保留逐项权限，正式与试玩同步暂停）');
        return true;
      }
      if (res.conflict) {
        const fresh = await readLocalPluginExecutionState(api);
        state.localPluginExecution = { ...fresh, loaded: true, busy: false, conflict: true, errorMessage: res.errorMessage };
        if (fresh.status === 'ready') state.localPluginsMasterEnabled = fresh.enabled;
        await refreshBundledPluginStates().catch(() => {});
        render();
        showToast(res.errorMessage);
        return true;
      }
      if (res.storageError) {
        state.localPluginExecution = {
          supported: true,
          loaded: true,
          busy: false,
          status: 'storage-error',
          enabled: false,
          revision: null,
          uncertain: false,
          conflict: false,
          errorCode: res.errorCode || 'PLUGIN_EXECUTION_STORAGE',
          errorMessage: res.errorMessage
        };
        state.localPluginsMasterEnabled = false;
        await refreshBundledPluginStates().catch(() => {});
        render();
        showToast(res.errorMessage);
        return true;
      }
      if (res.uncertain) {
        state.localPluginExecution = {
          ...state.localPluginExecution,
          busy: false,
          uncertain: true,
          errorCode: res.errorCode || 'PLUGIN_EXECUTION_UNCERTAIN',
          errorMessage: res.errorMessage
        };
        render();
        showToast(res.errorMessage);
        return true;
      }
      state.localPluginExecution = {
        ...state.localPluginExecution,
        busy: false,
        errorCode: res.errorCode || '',
        errorMessage: res.errorMessage || '切换本地插件运行状态失败'
      };
      render();
      showToast(state.localPluginExecution.errorMessage);
      return true;
    }
    if (name === 'bundled-plugin-install' || name === 'bundled-plugin-enable' || name === 'bundled-plugin-cancel-review' || name === 'bundled-plugin-disable') {
      const uiId = data('ui-plugin-id');
      const bundledId = data('bundled-id') || BUNDLED_PLUGIN_IDS[uiId] || '';
      if (!uiId || !bundledId) return true;
      state.bundledPluginConsent ||= {};
      const slot = (state.bundledPluginConsent[uiId] ||= { supported: supportsBundledPlugins(api), status: 'not-installed', pendingReview: null, busy: false, error: '' });
      if (name === 'bundled-plugin-cancel-review') {
        slot.pendingReview = null;
        slot.error = '';
        render();
        return true;
      }
      slot.busy = true;
      slot.error = '';
      render();
      try {
        let skipRefresh = false;
        if (name === 'bundled-plugin-install') {
          const out = await installBundledPluginForReview(api, bundledId);
          slot.pendingReview = out.review;
          slot.review = out.review;
          slot.installed = out.installed;
          if (out.verifyFailed || out.partialSuccess) {
            slot.status = 'verify-pending';
            slot.error = out.verifyError || '安装已返回回执，但刷新插件库存核验失败，请稍后刷新确认';
            skipRefresh = true;
            showToast(slot.error);
          } else {
            slot.status = 'awaiting-consent';
          }
        } else if (name === 'bundled-plugin-enable') {
          if (isLocalPluginExecutionPaused()) {
            throw new Error('本地插件运行总开关当前处于暂停状态，请先在插件页顶部开启后再启用插件');
          }
          const review = slot.review || slot.pendingReview;
          const out = await enableBundledPluginAfterConsent(api, { id: bundledId, review });
          slot.pendingReview = null;
          slot.installed = out.plugin;
          if (out.verifyFailed || out.partialSuccess) {
            slot.status = 'verify-pending';
            slot.error = out.verifyError || '启用回执已收到，但刷新库存核验失败，请勿重复提交，稍后刷新核对';
            skipRefresh = true;
            showToast(slot.error);
          } else {
            slot.status = 'enabled';
            let flagWarn = '';
            const flagTarget = uiId === 'plg-translate'
              ? { svc: api.translation, key: 'translation' }
              : (uiId === 'plg-scene-bgm' ? { svc: api.sceneAudio, key: 'sceneAudio' } : null);
            if (flagTarget) {
              const fr = await setVerifiedPluginFlag(flagTarget.svc, flagTarget.key, 'on');
              if (!fr.ok) flagWarn = fr.error || '功能开关未同步开启';
            }
            const plg = state.plugins.find(x => x.id === uiId);
            if (plg && !flagWarn) plg.enabled = true;
            if (state.bundledConsentHighlightId === uiId) state.bundledConsentHighlightId = '';
            if (!flagWarn && uiId === 'plg-scene-bgm') await refreshSceneAudioLibraryAndSettings();
            showToast(flagWarn ? `插件已授权启用，但功能开关未同步：${flagWarn}` : '已完成授权并启用随包插件');
          }
        } else if (name === 'bundled-plugin-disable') {
          const out = await disableBundledPluginAndVerify(api, bundledId);
          slot.pendingReview = null;
          slot.installed = out.plugin;
          if (out.verifyFailed || out.partialSuccess) {
            slot.status = 'verify-pending';
            slot.error = out.verifyError || '停用回执已收到，但刷新库存核验失败，请稍后刷新核实';
            skipRefresh = true;
            showToast(slot.error);
          } else {
            slot.status = 'disabled';
            let flagWarn = '';
            const flagTarget = uiId === 'plg-translate'
              ? { svc: api.translation, key: 'translation' }
              : (uiId === 'plg-scene-bgm' ? { svc: api.sceneAudio, key: 'sceneAudio' } : null);
            if (flagTarget) {
              const fr = await setVerifiedPluginFlag(flagTarget.svc, flagTarget.key, 'off');
              if (!fr.ok) flagWarn = fr.error || '功能开关未同步关闭';
            }
            const plg = state.plugins.find(x => x.id === uiId);
            if (plg && !flagWarn) plg.enabled = false;
            if (uiId === 'plg-scene-bgm') stopActiveBgmPlayback();
            showToast(flagWarn ? `已停用插件授权，但功能开关待核实：${flagWarn}` : '已停用随包插件并撤销运行授权');
          }
        }
        if (!skipRefresh) await refreshBundledPluginStates().catch(() => {});
      } catch (err) {
        slot.error = err?.message || '随包插件操作失败';
        showToast(slot.error);
      } finally {
        slot.busy = false;
        render();
      }
      return true;
    }
    if (name === 'toggle-plugin-enabled' || name === 'tray-toggle-plugin-id') {
      const plugin = state.plugins.find(row => row.id === data('plg-id'));
      if (!plugin) return true;
      const enabled = !plugin.enabled;
      if (!state._inFlightPluginToggles) state._inFlightPluginToggles = new Set();
      if (state._inFlightPluginToggles.has(plugin.id)) return true;
      state._inFlightPluginToggles.add(plugin.id);
      try {
        if (enabled && (plugin.id === 'plg-translate' || plugin.id === 'plg-scene-bgm') && supportsBundledPlugins(api)) {
          if (isLocalPluginExecutionPaused()) {
            showToast('本地插件运行总开关当前处于暂停状态，请先在插件页顶部开启后再启用插件');
            return true;
          }
          await refreshBundledPluginStates().catch(() => {});
          const bundledSlot = state.bundledPluginConsent?.[plugin.id];
          if (bundledSlot?.stage === 'read-error') {
            state.bundledConsentHighlightId = plugin.id;
            await pushRoute('plugin-detail', { plgId: plugin.id });
            focusBundledConsentCard(plugin.id);
            showToast(bundledSlot.summary || '未能读取本地插件状态，请刷新核对后再操作');
            return true;
          }
          if (!bundledSlot || !['ready', 'enabled-flag-off'].includes(bundledSlot.stage)) {
            state.bundledConsentHighlightId = plugin.id;
            await pushRoute('plugin-detail', { plgId: plugin.id });
            focusBundledConsentCard(plugin.id);
            showToast('请先在下方核对随包插件的权限清单并确认启用');
            return true;
          }
        }
        if (/trans/.test(plugin.id)) {
          const fr = await setVerifiedPluginFlag(api.translation, 'translation', enabled ? 'on' : 'off');
          if (!fr.ok) {
            if (fr.flag === 'on' || fr.flag === 'off') plugin.enabled = fr.flag === 'on';
            throw new Error(fr.error);
          }
          plugin.enabled = fr.flag === 'on';
          if (plugin.enabled && state.bundledConsentHighlightId === plugin.id) state.bundledConsentHighlightId = '';
        } else if (/bgm|audio/.test(plugin.id)) {
          const fr = await setVerifiedPluginFlag(api.sceneAudio, 'sceneAudio', enabled ? 'on' : 'off');
          if (!fr.ok) {
            if (fr.flag === 'on' || fr.flag === 'off') plugin.enabled = fr.flag === 'on';
            throw new Error(fr.error);
          }
          plugin.enabled = fr.flag === 'on';
          if (plugin.enabled) {
            if (state.bundledConsentHighlightId === plugin.id) state.bundledConsentHighlightId = '';
            await refreshSceneAudioLibraryAndSettings();
          } else {
            stopActiveBgmPlayback();
          }
        } else if (plugin.id === 'plg-image-gen' || plugin.id === 'plg-ambient-tts') {
          const res = await api.mediaPlugins.setFlag({ pluginId: plugin.id, enabled });
          const check = verifyPluginEnabledReceipt(plugin.id, enabled, res);
          if (!check.ok) throw new Error(check.error);
          plugin.enabled = res.pluginFlags[plugin.id];
        } else if (plugin.id === 'plg-dsh-context') {
          if (!api.contextInsight?.saveSettings) throw new Error('当前环境不支持修改用量洞察启停状态');
          const res = await api.contextInsight.saveSettings({ enabled });
          const check = verifyContextInsightReceipt(res, { enabled });
          if (!check.ok) throw new Error(check.error);
          plugin.enabled = res.enabled;
          if (typeof res.warnPct === 'number' && Number.isFinite(res.warnPct)) state.dshContextWarnPct = res.warnPct;
          state.dshContextShowRing = res.showContextRing !== false;
          state.dshContextShowCache = res.showCachePill !== false;
        } else if (plugin.id === 'plg-web-research') {
          if (!api.webResearch?.saveSettings) throw new Error('当前环境不支持修改联网搜索启停状态');
          const patch = enabled ? { enabled: true } : { enabled: false, allowWorkshop: false };
          const res = await api.webResearch.saveSettings(patch);
          const check = verifyPluginEnabledReceipt(plugin.id, enabled, res);
          if (!check.ok) throw new Error(check.error);
          state.webResearch = { ...(state.webResearch || {}), ...res };
          plugin.enabled = res.enabled;
        } else if (plugin.id === 'plg-vision-bridge') {
          if (!api.visionBridge?.saveSettings) throw new Error('当前环境不支持修改识图桥启停状态');
          const res = await api.visionBridge.saveSettings({ enabled });
          const check = verifyPluginEnabledReceipt(plugin.id, enabled, res);
          if (!check.ok) throw new Error(check.error);
          state.visionBridge = { ...(state.visionBridge || {}), ...res };
          plugin.enabled = res.enabled;
        } else if (plugin.id === 'plg-lw-trainer') {
          if (!api.lwTrainer?.saveSettings) throw new Error('当前环境不支持修改活世界训练启停状态');
          const res = await lwTrainerSession.setEnabled(enabled);
          const check = verifyPluginEnabledReceipt('plg-lw-trainer', enabled, res);
          if (!check.ok) throw new Error(check.error);
          plugin.enabled = res.enabled;
          state.lwTrainerState = { ...(state.lwTrainerState || {}), enabled: plugin.enabled };
        } else {
          throw new Error('该插件尚无启停接口');
        }
        render();
        return true;
      } finally {
        state._inFlightPluginToggles.delete(plugin.id);
      }
    }
    if (name === 'toggle-apply-player-memory') {
      if (!api.personalMemory?.saveSettings) {
        render();
        showToast('当前环境不支持修改玩家记忆开关');
        return true;
      }
      if (!state._inFlightSettingsToggles) state._inFlightSettingsToggles = new Set();
      if (state._inFlightSettingsToggles.has('applyPlayerMemoryToPlay')) return true;
      const nextVal = state.applyPlayerMemoryToPlay === false;
      state._inFlightSettingsToggles.add('applyPlayerMemoryToPlay');
      try {
        const res = unwrap(await api.personalMemory.saveSettings({ applyPlayerMemoryToPlay: nextVal }));
        const check = verifyPlayerMemorySettingsReceipt(nextVal, res);
        if (!check.ok) throw new Error(check.error);
        state.applyPlayerMemoryToPlay = check.applyPlayerMemoryToPlay;
        render();
        showToast(state.applyPlayerMemoryToPlay ? '已开启：游玩正文将自动参考玩家游玩记忆' : '已关闭：下轮起不再附带玩家游玩记忆');
      } catch (err) {
        render();
        throw err;
      } finally {
        state._inFlightSettingsToggles.delete('applyPlayerMemoryToPlay');
      }
      return true;
    }
    if (name === 'help-feedback-zip') {
      const fb = state.helpFeedback || { mode: 'bug', category: '界面显示', text: '' };
      const rawText = String(document.getElementById('m-help-feedback-input')?.value ?? fb.text ?? '').trim();
      if (!rawText) { showToast('请先写下问题或建议'); return true; }
      if (!api.feedback?.createPackage) { showToast('当前版本未开放本地反馈包接口，请改用「保存 .md」'); return true; }
      const fbMode = fb.mode === 'suggestion' ? 'suggestion' : 'bug';
      const prefix = fbMode === 'bug' && fb.category ? `[${fb.category}] ` : '';
      if (prefix.length + rawText.length > 4000) {
        showToast(`反馈内容加上分类标签超出 4000 字上限，请精简 ${prefix.length + rawText.length - 4000} 字后再打包`);
        return true;
      }
      const desc = `${prefix}${rawText}`;
      const attachments = (state.helpFeedbackAttachments || []).map(a => ({ name: a.name, base64: a.base64 }));
      const res = unwrap(await api.feedback.createPackage({ type: fbMode, description: desc, ...(attachments.length ? { attachments } : {}) }));
      state.helpFeedbackZipReceipt = res;
      render();
      showToast('已生成本地脱敏反馈包 (.zip)');
      return true;
    }
    if (name === 'run-gen-cover') {
      const targetCard = getCard(data('card-id')) || card;
      if (!targetCard?.workId || !api.library?.generateCover) { showToast('当前作品暂不支持封面直出'); return true; }
      const prompt = field('m-gen-cover-prompt').trim();
      if (!prompt) { showToast('请先填写画面提示词'); return true; }
      showToast('正在调用生图通道绘制封面…');
      const res = unwrap(await api.library.generateCover({ runtimeId: targetCard.runtimeId, workId: targetCard.workId, prompt, aspectRatio: '3:4', resolution: '1K' }));
      if (res?.coverUrl) {
        targetCard.cover = res.coverUrl;
        state.sheet = null;
        render();
        showToast('已生成并设为作品封面');
      }
      return true;
    }
    if (name === 'engine-save-render-depth') {
      const runtimeId = data('runtime-id') || 'sillytavern';
      const mode = field(`m-rd-mode-${runtimeId}`) || 'default';
      let renderDepth = null;
      if (mode === 'all') renderDepth = 0;
      else if (mode === 'custom') {
        const parsed = parseInt(field(`m-rd-num-${runtimeId}`) || '3', 10);
        if (!Number.isInteger(parsed) || parsed < 1) throw new Error('最近激活层数请填写大于 0 的整数');
        renderDepth = parsed;
      }
      if (!state._inFlightSettingsToggles) state._inFlightSettingsToggles = new Set();
      const lockKey = `renderDepth::${runtimeId}`;
      if (state._inFlightSettingsToggles.has(lockKey)) return true;
      state._inFlightSettingsToggles.add(lockKey);
      try {
        const res = unwrap(await api.engineConfig.saveRenderDepth({ runtimeId, renderDepth, expectedRevision: host.engine?.revision }));
        const check = verifyRenderDepthReceipt(runtimeId, renderDepth, res);
        if (!check.ok) throw new Error(check.error);
        if (host.engine && typeof check.revision === 'number') host.engine.revision = check.revision;
        const savedDepth = check.renderDepth;
        (state.renderDepthByRuntime ||= {})[runtimeId] = savedDepth;
        const statusText = savedDepth === null ? '已保存 · 跟随默认（最近 5 层）' : savedDepth === 0 ? '已保存 · 全部楼层激活' : `已保存 · 最近 ${savedDepth} 层激活`;
        const statusEl = document.getElementById(`m-rd-status-${runtimeId}`);
        if (statusEl) statusEl.textContent = statusText;
        showToast(savedDepth === null ? '已恢复默认互动楼层策略' : savedDepth === 0 ? '已设为全部楼层保持激活' : `已设为仅激活最近 ${savedDepth} 层互动面板`);
        return true;
      } catch (err) {
        if (err?.code === 'ENGINE_CONFIG_STALE' && api?.engineConfig?.readRenderDepth) {
          const fresh = unwrap(await api.engineConfig.readRenderDepth({ runtimeId }).catch(() => null));
          if (fresh) {
            if (host.engine && typeof fresh.revision === 'number') host.engine.revision = fresh.revision;
            (state.renderDepthByRuntime ||= {})[runtimeId] = Object.hasOwn(fresh, 'renderDepth') ? fresh.renderDepth : null;
            render();
          }
        }
        throw err;
      } finally {
        state._inFlightSettingsToggles.delete(lockKey);
      }
    }
    if (name === 'plugin-save-config') {
      const plugin = data('plugin') || data('plg-id');
      if (/trans/.test(plugin)) {
        if (state.trans.dir === 'auto' || state.trans.mode === 'tap') throw new Error('当前版本支持指定方向的双语或译文模式，请选择翻译方向和双语/仅译文');
        const { provider, url, model, apiKey, dir, mode, scope = 'all' } = state.trans;
        const options = { view: mode, direction: dir === 'to-chinese' ? 'to-chinese' : 'from-chinese', scope };
        if (dir === 'to-english' && translationOptions.direction !== 'from-chinese') options.targetLanguage = 'en';
        const result = requireSettings(await api.translation.saveProvider({ provider, endpoint: url,
          ...(provider === 'openai-compatible' ? { model } : {}),
          ...(apiKey && ['openai-compatible', 'libre'].includes(provider) ? { key: apiKey } : {}) }));
        if (result) saved.translation = result.provider;
        if (state.trans.provider === provider) {
          if (result && state.trans.url === url) state.trans.url = result.provider.endpoint;
          if (apiKey && state.trans.apiKey === apiKey) { state.trans.apiKey = ''; render(); }
        }
        const updated = requireSettings(await api.translation.saveOptions(options));
        if (updated) translationOptions = updated.options;
        (state.pluginVerified ||= {})['plg-translate'] = false;
      } else if (/tts/.test(plugin)) {
        await api.mediaPlugins.saveProvider({ kind: 'tts', provider: state.tts.provider, endpoint: state.tts.url, model: state.tts.model, voice: state.tts.voice, dialogueOnly: Boolean(state.tts.dialogueOnly), ...(state.tts.apiKey ? { key: state.tts.apiKey } : {}) });
        (state.pluginVerified ||= {})['plg-ambient-tts'] = false;
        state.tts.savedAt = Date.now();
      } else if (/image/.test(plugin)) {
        const { imgChannel: provider, imgApiKey: key, imgRetention: retention } = state;
        const prompt = { imagePromptMode: state.imgPromptWriter ? 'on' : 'off',
          imageStyle: Object.keys(imageStyles).find(id => imageStyles[id] === state.imgStyle) };
        const result = requireSettings(await api.mediaPlugins.saveProvider({ kind: 'image', provider, endpoint: state.imgUrl,
          model: state.imgModelId, ...(key ? { key, retention } : {}),
          ...(saved.image?.provider === provider && saved.image.novelAiParameters
            ? { novelAiParameters: { ...saved.image.novelAiParameters, model: state.imgModelId } } : {}) }));
        saved.image = result.providers.find(row => row.kind === 'image');
        if (key && state.imgChannel === provider && state.imgApiKey === key) { state.imgApiKey = ''; render(); }
        requireSettings(await api.mediaPlugins.saveImagePromptOptions(prompt));
        (state.pluginVerified ||= {})['plg-image-gen'] = false;
      } else if (/bgm/.test(plugin)) {
        const minHoldTurns = Math.max(0, Math.min(10, Number(state.bgm.minHoldTurns ?? 0)));
        const playlists = Array.isArray(state.bgm.playlists) ? state.bgm.playlists : [];
        const res = await saveVerifiedSceneAudioSettings(api, {
          autoMatch: Boolean(state.bgm.autoMatch),
          volume: Number(state.bgm.bgmVol ?? 65),
          sfxVolume: Number(state.bgm.sfxVol ?? 70),
          minHoldTurns,
          playlists
        });
        if (!res.ok) throw new Error(res.error);
        state.bgm.minHoldTurns = Number(res.settings.minHoldTurns ?? minHoldTurns);
        if (typeof res.settings.volume === 'number') state.bgm.bgmVol = res.settings.volume;
        if (typeof res.settings.sfxVolume === 'number') state.bgm.sfxVol = res.settings.sfxVolume;
        if (Array.isArray(res.settings.playlists)) state.bgm.playlists = res.settings.playlists;
      } else if (plugin === 'web-research' || plugin === 'plg-web-research') {
        const allowWorkshopEl = document.getElementById('m-wr-allow-workshop');
        const allowPlayEl = document.getElementById('m-wr-allow-play-default');
        const antiSpoilerEl = document.getElementById('m-wr-anti-spoiler');
        const patch = {
          enabled: Boolean(state.webResearch?.enabled),
          allowWorkshop: allowWorkshopEl ? Boolean(allowWorkshopEl.checked) : Boolean(state.webResearch?.allowWorkshop),
          allowPlayDefault: allowPlayEl ? Boolean(allowPlayEl.checked) : Boolean(state.webResearch?.allowPlayDefault),
          antiSpoilerMode: antiSpoilerEl ? Boolean(antiSpoilerEl.checked) : state.webResearch?.antiSpoilerMode !== false,
          preferredWebsites: field('m-wr-preferred').split(/\r?\n/).map(site => site.trim()).filter(Boolean)
        };
        const res = await api.webResearch.saveSettings(patch);
        Object.assign(state.webResearch, patch, unwrap(res) || {});
      } else if (plugin === 'vision-bridge' || plugin === 'plg-vision-bridge') {
        const strategy = field('m-vb-strategy') || state.visionBridge?.strategy || 'auto-when-text-only';
        const provider = field('m-vb-provider') || state.visionBridge?.provider || 'openai-compatible';
        const endpoint = field('m-vb-endpoint').trim();
        const model = field('m-vb-model').trim();
        const key = field('m-vb-key').trim();
        const retention = field('m-vb-retention') || state.visionBridge?.credentialRetention || 'machine';
        const res = await api.visionBridge.saveSettings({ strategy, provider, ...(endpoint ? { endpoint } : {}), ...(model ? { model } : {}), ...(key ? { key, retention } : {}) });
        state.visionBridge = { ...(state.visionBridge || {}), ...(res || {}), strategy, provider, endpoint, model, credentialRetention: retention };
        (state.pluginVerified ||= {})['plg-vision-bridge'] = false;
      } else if (plugin === 'context' || plugin === 'plg-dsh-context') {
        const warnPct = Number(state.dshContextWarnPct || 80);
        const res = await api.contextInsight.saveSettings({ warnPct });
        const check = verifyContextInsightReceipt(res, { warnPct });
        if (!check.ok) throw new Error(check.error);
        state.dshContextWarnPct = res.warnPct;
        state.dshContextShowRing = res.showContextRing !== false;
        state.dshContextShowCache = res.showCachePill !== false;
        render();
        showToast('已保存预警阈值设置');
        return true;
      } else throw new Error('该插件没有保存接口');
      render();
      showToast('已保存配置（重新测试后标记为已验证）'); return true;
    }
    if (name === 'context-refresh-mobile') {
      const active = activeCard();
      const ctxScope = active ? contextInsightScope(active) : null;
      const [sessionData, sevenDay] = await Promise.all([
        ctxScope && api.contextInsight?.readSession ? api.contextInsight.readSession(ctxScope).catch(() => null) : Promise.resolve(null),
        api.contextInsight?.readSevenDay ? api.contextInsight.readSevenDay({}).catch(() => null) : Promise.resolve(null)
      ]);
      state.contextInsightSnapshot = { session: contextMeterSession(sessionData), sevenDay, scopeKind: 'play' };
      render();
      showToast('已刷新上下文与 7 天统计');
      return true;
    }
    if (name === 'toggle-dsh-show-ring' || name === 'toggle-dsh-show-cache') {
      if (api.contextInsight?.saveSettings) {
        const res = await api.contextInsight.saveSettings({ showCachePill: true, showContextRing: true });
        state.dshContextShowRing = res?.showContextRing !== false;
        state.dshContextShowCache = res?.showCachePill !== false;
      } else {
        state.dshContextShowRing = true;
        state.dshContextShowCache = true;
      }
      render();
      return true;
    }
    if (name === 'wr-test-search') {
      const query = field('m-wr-test-query').trim();
      if (!query) throw new Error('请先输入测试检索词');
      if (!api.webResearch?.testSearch) throw new Error('当前版本未开放联网测试接口');
      state.webResearch = { ...(state.webResearch || {}), testQuery: query, testing: true };
      render();
      try {
        const res = unwrap(await api.webResearch.testSearch({ query, maxResults: 5 }));
        const cites = Array.isArray(res?.citations) ? res.citations : [];
        state.webResearch = { ...(state.webResearch || {}), testQuery: query, testing: false, lastCitations: cites };
        (state.pluginVerified ||= {})['plg-web-research'] = cites.length > 0;
        showToast(cites.length ? `检索完成，返回 ${cites.length} 条来源引用` : '检索完成，未返回匹配来源');
      } finally {
        if (state.webResearch) state.webResearch.testing = false;
        render();
      }
      return true;
    }
    if (name === 'vb-clear-key') {
      if (!api.visionBridge?.clearKey) {
        showToast('识图桥暂不支持清除密钥，请重启应用后再试');
        return true;
      }
      const res = await api.visionBridge.clearKey();
      state.visionBridge = { ...(state.visionBridge || {}), ...(res || {}), keyState: 'empty' };
      (state.pluginVerified ||= {})['plg-vision-bridge'] = false;
      render();
      showToast('已清除识图桥密钥');
      return true;
    }
    if (name === 'vb-test-pick') {
      if (!api.visionBridge?.testAnalyze) {
        showToast('识图测试暂不可用，请重启应用后再试');
        return true;
      }
      const inp = document.getElementById('m-vb-test-file-input');
      if (inp) {
        inp.onchange = () => {
          const file = inp.files?.[0];
          inp.value = '';
          if (!file) return;
          const purpose = field('m-vb-purpose') || 'workshop-description';
          const reader = new FileReader();
          reader.onerror = () => {
            state.visionBridge = { ...(state.visionBridge || {}), testPurpose: purpose, testing: false, testResult: '测试失败：图片读取失败，请重新选择' };
            showToast('图片读取失败，请重新选择');
            render();
          };
          reader.onload = async () => {
            state.visionBridge = { ...(state.visionBridge || {}), testPurpose: purpose, testing: true };
            render();
            try {
              const res = await api.visionBridge.testAnalyze({ dataUrl: String(reader.result || ''), mimeType: file.type || 'image/png', purpose });
              if (!res?.ok) throw new Error(res?.error?.message || '识图测试失败');
              const lines = [
                `摘要：${res.summary || '（无摘要）'}`,
                res.details ? `细节：${res.details}` : '',
                res.ocrText ? `文字识别：${res.ocrText}` : '',
                `模型：${res.model || state.visionBridge.model || '—'} · ${res.cached ? '命中 SHA-256 缓存' : `${Number(res.latencyMs || 0)}ms`}`
              ].filter(Boolean);
              state.visionBridge = { ...(state.visionBridge || {}), testPurpose: purpose, testing: false, testResult: lines.join('\n') };
              (state.pluginVerified ||= {})['plg-vision-bridge'] = true;
              showToast('识图测试通过，已标记为已验证');
            } catch (err) {
              state.visionBridge = { ...(state.visionBridge || {}), testPurpose: purpose, testing: false, testResult: `测试失败：${err?.message || err}` };
              report(err);
            } finally {
              render();
            }
          };
          reader.readAsDataURL(file);
        };
        inp.click();
      }
      return true;
    }
    if (['play-guide-add', 'play-guide-toggle', 'play-guide-del'].includes(name)) {
      const nextGuides = structuredClone(Array.isArray(card.sessionGuides) ? card.sessionGuides : []);
      if (name === 'play-guide-add') {
        const txt = field('m-play-guide-input').trim();
        const scope = field('m-play-guide-scope') || 'all';
        if (!txt) throw new Error('请先输入一条本局指导意见');
        nextGuides.push({ id: `g-${Date.now().toString(36)}`, text: txt.slice(0, 400), enabled: true, scope });
      } else if (name === 'play-guide-toggle') {
        const idx = Number(data('idx'));
        if (nextGuides[idx]) nextGuides[idx].enabled = nextGuides[idx].enabled === false;
      } else if (name === 'play-guide-del') {
        const idx = Number(data('idx'));
        if (idx >= 0) nextGuides.splice(idx, 1);
      }
      await action(card, 'guides:replace', { guides: nextGuides, expectedGuideRevision: Number(card.guideRevision || 0) });
      render();
      showToast('本局动态小纸条已保存（下轮生效，不破缓存）');
      return true;
    }
    if (name === 'prov-clear-key') {
      const provId = data('prov-id');
      if (!provId) throw new Error('未指定供应商 ID');
      if (data('confirmed') !== 'true') {
        const prov = (state.providers || []).find(p => p.id === provId);
        state.sheet = {
          type: 'danger-confirm',
          title: '清除已存密钥',
          payload: {
            message: `确定清除「${prov?.name || provId}」已保存的 API 密钥？清除后需重新填入才能继续调用该服务商。`,
            confirmLabel: '清除密钥',
            action: 'prov-clear-key',
            attrs: { 'data-prov-id': provId, 'data-confirmed': 'true' }
          }
        };
        renderSheet();
        return true;
      }
      try {
        await api.modelSettings.replaceKey(provId, '', 'process');
        state.sheet = null;
        showToast('已清除该供应商密钥');
      } finally {
        await readSettings().catch(() => {});
        render();
      }
      return true;
    }
    if (name === 'translate-run-test') {
      const row = saved.translation;
      if (!providerForms.matches('translation')) throw new Error('请先开启并配置翻译');
      const res = unwrap(await api.translation.translateText({ text: 'Hello, connection test succeeded.', kind: 'body' }));
      if (row !== saved.translation || !providerForms.matches('translation')) return true;
      if (res?.status !== 'translated' || !res.translatedText) throw new Error(res?.error?.message || '翻译测试失败');
      (state.pluginVerified ||= {})['plg-translate'] = true;
      render();
      showToast(res?.translatedText ? `翻译测试通过：${res.translatedText.slice(0, 48)}` : '翻译服务连通正常');
      return true;
    }
    if (name === 'plg-trans-toggle-cache') {
      const next = state.trans.cacheEnabled === false;
      requireSettings(await api.translation.saveOptions({ cacheEnabled: next }));
      state.trans.cacheEnabled = next;
      render();
      showToast(next ? '已开启本地翻译缓存' : '已关闭本地翻译缓存');
      return true;
    }
    if (name === 'plg-trans-clear-cache') {
      const res = unwrap(await api.translation.clearCache());
      state.trans.cacheCount = 0;
      render();
      showToast(`已清空翻译缓存（${Number(res?.clearedCount || 0)} 条）`);
      return true;
    }
    if (name === 'toggle-tts-dialogue-only') {
      const next = !state.tts.dialogueOnly;
      state.tts.dialogueOnly = next;
      if (state.tts.url && state.tts.model) {
        await api.mediaPlugins.saveProvider({ kind: 'tts', provider: state.tts.provider || 'openai-compatible', endpoint: state.tts.url, model: state.tts.model, voice: state.tts.voice || '', dialogueOnly: next });
      }
      render();
      showToast(next ? '已开启：仅朗读引号内对白' : '已切换为朗读整段正文');
      return true;
    }
    if (name === 'toggle-bgm-automatch') {
      const next = !state.bgm.autoMatch;
      const res = await saveVerifiedSceneAudioSettings(api, {
        autoMatch: next,
        volume: Number(state.bgm.bgmVol ?? 65),
        sfxVolume: Number(state.bgm.sfxVol ?? 70)
      });
      if (!res.ok) {
        render();
        showToast(res.error);
        return true;
      }
      state.bgm.autoMatch = res.settings.autoMatch;
      render();
      showToast(state.bgm.autoMatch ? '已开启按剧情情绪自动选曲' : '已关闭自动选曲');
      return true;
    }
    if (name === 'bgm-add-track') {
      const picker = document.createElement('input');
      picker.type = 'file';
      picker.accept = '.mp3,.ogg,.wav,.m4a,.aac,.flac,.webm,audio/*';
      picker.onchange = () => {
        const file = picker.files?.[0];
        if (!file) return;
        state.pendingBgmFile = file;
        state.sheet = {
          type: 'bgm-tag-prompt',
          title: '设置配乐场景标签',
          payload: { fileName: file.name, tag: '日常' }
        };
        renderSheet();
      };
      picker.click();
      return true;
    }
    if (name === 'bgm-tag-confirm') {
      const file = state.pendingBgmFile;
      if (!file) { state.sheet = null; renderSheet(); return true; }
      const rawTag = field('m-bgm-tag-input').trim() || data('tag') || '日常';
      const tag = rawTag.slice(0, 24);
      state.pendingBgmFile = null;
      state.sheet = null;
      renderSheet();
      const reader = new FileReader();
      reader.onload = async () => {
        try {
          const res = unwrap(await api.sceneAudio.importTrack({ fileName: file.name, kind: 'bgm', tag, base64: String(reader.result || '') }));
          if (Array.isArray(res?.tracks)) {
            state.bgm.tracks = res.tracks.map(track => ({ ...track, name: track.title || track.name, keywords: track.tag || '' }));
          }
          render();
          showToast(`已导入本地音频「${file.name}」（${tag}）`);
        } catch (error) { report(error); }
      };
      reader.readAsDataURL(file);
      return true;
    }
    if (['m-st-wb-source-tab', 'm-st-wb-packed-select', 'm-st-wb-packed-search', 'm-st-wb-packed-jump', 'm-st-wb-packed-prev', 'm-st-wb-packed-next', 'm-st-wb-packed-reload', 'm-st-wb-packed-edit-open', 'm-st-wb-packed-edit-save', 'm-st-wb-packed-edit-recheck', 'm-st-wb-packed-edit-apply-draft', 'm-st-wb-packed-edit-adopt-latest', 'm-st-wb-packed-edit-cancel', 'm-st-wb-search', 'm-st-wb-jump', 'm-st-wb-prev', 'm-st-wb-next', 'm-st-wb-select', 'm-st-wb-save', 'm-st-wb-reload', 'm-st-wb-resolve-field', 'm-st-wb-keep-local', 'm-st-wb-merge-both', 'm-st-wb-discard-local', 'm-st-wb-key-add', 'm-st-wb-key-remove'].includes(name)) {
      const target = getCard(state.wsCardId);
      if (!isRegisteredStCard(target)) return false;
      const pageState = ensureStWbPageState(target.id);
      if (name === 'm-st-wb-key-add') {
        const kf = data('field');
        if (kf === 'keys' || kf === 'secondary_keys') {
          const addInput = typeof document !== 'undefined' && typeof document.querySelector === 'function'
            ? document.querySelector(`[data-m-st-wb-key-add="${kf}"]`)
            : null;
          const rawVal = addInput ? addInput.value : '';
          addStWbDraftKey(target, kf, rawVal);
          if (addInput) addInput.value = '';
          render();
        }
        return true;
      }
      if (name === 'm-st-wb-key-remove') {
        const kf = data('field');
        const idx = Number.parseInt(data('index') || '', 10);
        if ((kf === 'keys' || kf === 'secondary_keys') && Number.isInteger(idx) && idx >= 0) {
          removeStWbDraftKey(target, kf, idx);
          render();
        }
        return true;
      }
      if (name === 'm-st-wb-source-tab') {
        const targetSource = data('source') === 'packed' ? 'packed' : 'original';
        if (targetSource === 'packed' && !(Number(pageState.localWorldbook?.packedEntryCount) > 0)) return true;
        if (targetSource === 'original') captureActiveStWbFieldFromDom(target);
        const packed = pageState.packed || (pageState.packed = createDefaultStPackedState());
        if (packed.active !== (targetSource === 'packed')) {
          packed.contentEdit = null;
        }
        packed.active = targetSource === 'packed';
        if (packed.active && !packed.initialized && !packed.loading) {
          await loadStPackedWorldbookPage(target, { offset: 0, query: packed.query || '' });
        }
        render();
        return true;
      }
      if (name === 'm-st-wb-packed-select') {
        const rawIdx = data('source-index');
        const srcIdx = rawIdx !== '' && rawIdx != null ? Number(rawIdx) : NaN;
        if (Number.isSafeInteger(srcIdx) && pageState.packed) {
          if (pageState.packed.contentEdit && pageState.packed.contentEdit.sourceIndex !== srcIdx) {
            pageState.packed.contentEdit = null;
          }
          pageState.packed.selectedSourceIndex = srcIdx;
        }
        render();
        return true;
      }
      if (name === 'm-st-wb-packed-search') {
        if (pageState.packed) pageState.packed.contentEdit = null;
        const q = field('m-st-wb-packed-search').trim();
        await loadStPackedWorldbookPage(target, { offset: 0, query: q, expectedRevision: pageState.packed?.revision, selectFirst: true });
        render();
        return true;
      }
      if (name === 'm-st-wb-packed-jump') {
        if (pageState.packed) pageState.packed.contentEdit = null;
        const raw = field('m-st-wb-packed-jump').trim();
        const n = Number.parseInt(raw, 10);
        if (!Number.isFinite(n) || n < 1) {
          showToast('请输入有效的条目序号（从 1 开始）');
          return true;
        }
        const total = Number.isFinite(pageState.packed?.total) ? pageState.packed.total : 0;
        const nextOffset = Math.max(0, Math.min(Math.max(0, total - 1), n - 1));
        await loadStPackedWorldbookPage(target, { offset: nextOffset, query: '', expectedRevision: pageState.packed?.revision, selectFirst: true });
        render();
        return true;
      }
      if (name === 'm-st-wb-packed-prev') {
        const packed = pageState.packed;
        if (packed) {
          packed.contentEdit = null;
          const prevOffset = Math.max(0, (packed.offset || 0) - (packed.limit || 50));
          await loadStPackedWorldbookPage(target, { offset: prevOffset, query: packed.query || '', expectedRevision: packed.revision });
        }
        render();
        return true;
      }
      if (name === 'm-st-wb-packed-next') {
        const packed = pageState.packed;
        if (packed) {
          packed.contentEdit = null;
          const total = Number.isFinite(packed.total) ? packed.total : 0;
          const nextOffset = Math.min(Math.max(0, total - 1), (packed.offset || 0) + (packed.limit || 50));
          await loadStPackedWorldbookPage(target, { offset: nextOffset, query: packed.query || '', expectedRevision: packed.revision });
        }
        render();
        return true;
      }
      if (name === 'm-st-wb-packed-reload') {
        const packed = pageState.packed;
        if (packed) {
          packed.contentEdit = null;
          await loadStPackedWorldbookPage(target, { offset: packed.offset || 0, query: packed.query || '', resetRevision: true, selectFirst: false });
        }
        render();
        return true;
      }
      if (name === 'm-st-wb-packed-edit-open') {
        const rawIdx = data('source-index');
        const srcIdx = rawIdx !== '' && rawIdx != null ? Number(rawIdx) : pageState.packed?.selectedSourceIndex;
        if (Number.isSafeInteger(srcIdx) && srcIdx >= 0) {
          await openStPackedContentEdit(target, srcIdx);
        }
        render();
        return true;
      }
      if (name === 'm-st-wb-packed-edit-save') {
        await saveStPackedContentEdit(target, field('m-st-wb-packed-edit-content'));
        render();
        return true;
      }
      if (name === 'm-st-wb-packed-edit-recheck') {
        await recheckStPackedContentEdit(target);
        render();
        return true;
      }
      if (name === 'm-st-wb-packed-edit-apply-draft') {
        const edit = pageState.packed?.contentEdit;
        const latest = edit?.conflictLatest;
        if (edit && latest && latest.editable) {
          const domEl = typeof document !== 'undefined' ? document.getElementById('m-st-wb-packed-edit-content') : null;
          if (domEl) edit.draftContent = domEl.value;
          edit.revision = latest.revision;
          edit.packageSha256 = latest.packageSha256;
          edit.entryKey = latest.entryKey;
          edit.expectedEntryHash = latest.expectedEntryHash;
          edit.serverContent = latest.serverContent;
          edit.editable = true;
          edit.readOnlyReason = '';
          edit.conflictLatest = null;
          edit.error = '';
          edit.errorCode = '';
          edit.unknownPending = false;
        }
        render();
        return true;
      }
      if (name === 'm-st-wb-packed-edit-adopt-latest') {
        const edit = pageState.packed?.contentEdit;
        const latest = edit?.conflictLatest;
        if (edit && latest) {
          edit.revision = latest.revision;
          edit.packageSha256 = latest.packageSha256;
          edit.entryKey = latest.entryKey;
          edit.expectedEntryHash = latest.expectedEntryHash;
          edit.serverContent = latest.serverContent;
          edit.draftContent = latest.serverContent;
          edit.editable = latest.editable;
          edit.readOnlyReason = latest.editable ? '' : '当前条目不支持安全重包校改，请返回只读查看。';
          edit.conflictLatest = null;
          edit.error = '';
          edit.errorCode = '';
          edit.unknownPending = false;
        }
        render();
        return true;
      }
      if (name === 'm-st-wb-packed-edit-cancel') {
        if (pageState.packed) pageState.packed.contentEdit = null;
        render();
        return true;
      }
      if (name === 'm-st-wb-select') {
        captureActiveStWbFieldFromDom(target);
        const idx = Number(data('entry-key-idx'));
        const item = Number.isInteger(idx) ? pageState.items[idx] : null;
        if (item) {
          pageState.selectedKey = stWbEntryKeyId(item.entryKey);
          pageState.error = '';
          syncStWbCurrentConflict(pageState);
        }
        render();
        return true;
      }
      if (name === 'm-st-wb-search') {
        captureActiveStWbFieldFromDom(target);
        const q = field('m-st-wb-search').trim();
        await loadStWorldbookPage(target, { offset: 0, query: q, expectedRevision: pageState.revision });
        render();
        return true;
      }
      if (name === 'm-st-wb-jump') {
        captureActiveStWbFieldFromDom(target);
        const raw = field('m-st-wb-jump').trim();
        const n = Number.parseInt(raw, 10);
        if (!Number.isFinite(n) || n < 1) {
          showToast('请输入有效的条目序号（从 1 开始）');
          return true;
        }
        const total = Number.isFinite(pageState.total) ? pageState.total : 0;
        const maxOffset = Math.max(0, total - 1);
        const nextOffset = Math.max(0, Math.min(maxOffset, n - 1));
        await loadStWorldbookPage(target, { offset: nextOffset, query: '', selectFirst: true, expectedRevision: pageState.revision });
        render();
        return true;
      }
      if (name === 'm-st-wb-prev') {
        captureActiveStWbFieldFromDom(target);
        const prevOffset = Math.max(0, (pageState.offset || 0) - (pageState.limit || 50));
        await loadStWorldbookPage(target, { offset: prevOffset, query: pageState.query || '', expectedRevision: pageState.revision });
        render();
        return true;
      }
      if (name === 'm-st-wb-next') {
        captureActiveStWbFieldFromDom(target);
        const total = Number.isFinite(pageState.total) ? pageState.total : 0;
        const nextOffset = Math.min(Math.max(0, total - 1), (pageState.offset || 0) + (pageState.limit || 50));
        await loadStWorldbookPage(target, { offset: nextOffset, query: pageState.query || '', expectedRevision: pageState.revision });
        render();
        return true;
      }
      if (name === 'm-st-wb-reload') {
        captureActiveStWbFieldFromDom(target);
        const targetKey = data('entry-key') || pageState.selectedKey || null;
        const prevConflict = targetKey ? (pageState.conflictsByKey[targetKey] || null) : null;
        await loadStWorldbookPage(target, {
          offset: pageState.offset || 0,
          query: pageState.query || '',
          preserveConflict: false,
          isConflictReload: true,
          targetKey
        });
        if (!pageState.lastLoadOk && prevConflict) {
          showToast('重新读取失败，你的本地未保存编辑已保留');
        }
        render();
        return true;
      }
      if (name === 'm-st-wb-resolve-field') {
        const btnKey = data('entry-key');
        const fieldName = data('field');
        const choice = data('choice');
        const conflict = btnKey ? pageState.conflictsByKey[btnKey] : null;
        const matchedItem = btnKey ? pageState.items.find(it => stWbEntryKeyId(it.entryKey) === btnKey) : null;
        if (
          !conflict
          || conflict.keyStr !== btnKey
          || pageState.revision !== conflict.revision
          || (conflict.expectedEntryHash && matchedItem?.expectedEntryHash !== conflict.expectedEntryHash)
        ) {
          showToast('修订状态已变化，请先重新读取核对');
          render();
          return true;
        }
        const items = Array.isArray(conflict.items) ? conflict.items : [];
        const ci = items.find(it => it.field === fieldName);
        if (!ci) return true;
        const draft = pageState.draftsByKey[btnKey];
        if (!draft) {
          showToast('未找到对应本地草稿，请重新读取核对');
          render();
          return true;
        }
        let chosenVal;
        if (choice === 'local') {
          chosenVal = stWbCloneVal(ci.rawLocal);
        } else if (choice === 'merge') {
          if (!ci.canMergeText) {
            showToast('该字段不支持文本合并，请选择保留我的输入或改用服务端最新');
            render();
            return true;
          }
          const srvText = String(ci.rawServer ?? '');
          const locText = String(ci.rawLocal ?? '');
          chosenVal = srvText && locText ? `${srvText}\n${locText}` : (srvText || locText);
        } else if (choice === 'server') {
          chosenVal = stWbCloneVal(ci.rawServer);
        } else {
          return true;
        }
        stWbApplyFieldResolution(pageState, btnKey, draft, ci, chosenVal, choice);
        const remainingKeys = Object.keys(draft._unresolved || {});
        if (remainingKeys.length === 0) {
          conflict.blocksSave = false;
          delete pageState.conflictsByKey[btnKey];
          showToast('已完成全部冲突选择，请核对后点击保存');
        } else {
          const remaining = remainingKeys.length;
          conflict.message = `还剩 ${remaining} 处同字段冲突待决定（未改动字段已保留服务端最新值）。`;
          showToast(`已决定「${stWbFieldLabel(fieldName)}」，还剩 ${remaining} 处冲突`);
        }
        syncStWbCurrentConflict(pageState);
        render();
        return true;
      }
      if (name === 'm-st-wb-keep-local') {
        const btnKey = data('entry-key') || pageState.selectedKey;
        const conflict = btnKey ? pageState.conflictsByKey[btnKey] : null;
        if (conflict && Array.isArray(conflict.items) && conflict.items.length > 0 && pageState.revision === conflict.revision) {
          const draft = pageState.draftsByKey[btnKey];
          if (draft) {
            for (const ci of conflict.items) {
              stWbApplyFieldResolution(pageState, btnKey, draft, ci, stWbCloneVal(ci.rawLocal), 'local');
            }
            if (Object.keys(draft._unresolved || {}).length === 0) {
              delete pageState.conflictsByKey[btnKey];
            }
          }
          showToast('已保留我的输入并对齐最新修订号');
        } else if (conflict && !conflict.blocksSave) {
          delete pageState.conflictsByKey[btnKey];
          showToast('已保留我的输入并对齐最新修订号');
        } else {
          showToast('请先重新读取核对后再决定');
        }
        syncStWbCurrentConflict(pageState);
        render();
        return true;
      }
      if (name === 'm-st-wb-merge-both') {
        const btnKey = data('entry-key') || pageState.selectedKey;
        const conflict = btnKey ? pageState.conflictsByKey[btnKey] : null;
        if (!conflict || pageState.revision !== conflict.revision) {
          showToast('修订状态已变化，请先重新读取核对');
          render();
          return true;
        }
        const items = Array.isArray(conflict.items) ? conflict.items : [];
        const targetField = data('field');
        const targets = targetField ? items.filter(it => it.field === targetField) : items.filter(it => it.canMergeText);
        const draft = pageState.draftsByKey[btnKey];
        if (draft) {
          for (const ci of targets) {
            if (!ci.canMergeText) continue;
            const srvText = String(ci.rawServer ?? '');
            const locText = String(ci.rawLocal ?? '');
            const merged = srvText && locText ? `${srvText}\n${locText}` : (srvText || locText);
            stWbApplyFieldResolution(pageState, btnKey, draft, ci, merged, 'merge');
          }
        }
        if (draft && Object.keys(draft._unresolved || {}).length === 0) {
          delete pageState.conflictsByKey[btnKey];
          showToast('已合并服务端与本地文本，请核对后保存');
        } else {
          showToast('已合并可合并文本，其余冲突字段请逐项选择');
        }
        syncStWbCurrentConflict(pageState);
        render();
        return true;
      }
      if (name === 'm-st-wb-discard-local') {
        const btnKey = data('entry-key') || pageState.selectedKey;
        if (btnKey) {
          delete pageState.draftsByKey[btnKey];
          delete pageState.conflictsByKey[btnKey];
        }
        syncStWbCurrentConflict(pageState);
        showToast('已放弃本地输入，采用服务端最新内容');
        render();
        return true;
      }
      if (name === 'm-st-wb-save') {
        await saveStWorldbookEntry(target);
        render();
        return true;
      }
    }
    if (['set-theme', 'set-reading-mode', 'toggle-day-night', 'toggle-pin-card', 'persona-use', 'persona-save', 'persona-del', 'persona-add'].includes(name)) {
      return false;
    }
    // 扩展市场占位按钮尚无后端商店，宿主模式显式阻挡，防止本地假成功。
    if (['ext-install-share', 'ext-install-plugin'].includes(name)) {
      throw new Error(`“${element?.textContent?.trim() || name}”当前版本暂未开放真实接线`);
    }
    return false;
  }

  function isRegisteredStCard(card) {
    return Boolean(card && card.runtimeId === 'sillytavern' && card.workId && !card.projectId && !card.draftOnly);
  }
  const ST_WB_PATCHABLE_FIELDS = ['comment', 'content', 'enabled', 'keys', 'secondary_keys'];
  function stWbEntryKeyId(entryKey) {
    if (typeof entryKey === 'string') return entryKey;
    if (entryKey && typeof entryKey === 'object' && entryKey.field === 'repeatedUid') {
      return `repeatedUid:${typeof entryKey.value}:${JSON.stringify(entryKey.value)}`;
    }
    return JSON.stringify(entryKey ?? null);
  }
  function isRepeatedUidContentEditable(item) {
    return Boolean(
      item
      && item.editable === false
      && item.contentEditable === true
      && item.entryKey?.field === 'repeatedUid'
      && Number.isSafeInteger(item.entryKey?.value)
      && item.entryKey.value >= 0
      && typeof item.entry?.content === 'string'
    );
  }
  function stWbCloneVal(val) {
    return Array.isArray(val) ? val.slice() : val;
  }
  function stWbRawKeyList(raw) {
    if (Array.isArray(raw)) return raw.map(v => String(v ?? ''));
    if (raw === undefined || raw === null || raw === '') return [];
    return [String(raw)];
  }
  function stWbRawField(obj, f) {
    if (f === 'keys') return stWbRawKeyList(obj?.keys);
    if (f === 'secondary_keys') return stWbRawKeyList(obj?.secondary_keys ?? obj?.secondaryKeys);
    if (f === 'enabled') return obj?.enabled !== false;
    return String(obj?.[f] ?? '');
  }
  function stWbFieldEqual(a, b, f) {
    if (f === 'keys' || f === 'secondary_keys') {
      const aa = stWbRawKeyList(a);
      const bb = stWbRawKeyList(b);
      if (aa.length !== bb.length) return false;
      for (let i = 0; i < aa.length; i += 1) {
        if (aa[i] !== bb[i]) return false;
      }
      return true;
    }
    if (f === 'enabled') return Boolean(a) === Boolean(b);
    return String(a ?? '') === String(b ?? '');
  }
  function stWbDisplayVal(objOrVal, f) {
    if (f === 'keys' || f === 'secondary_keys') {
      const raw = (objOrVal && typeof objOrVal === 'object' && !Array.isArray(objOrVal))
        ? (f === 'secondary_keys' ? (objOrVal.secondary_keys ?? objOrVal.secondaryKeys) : objOrVal[f])
        : objOrVal;
      const arr = stWbRawKeyList(raw);
      return arr.length ? arr.map(s => JSON.stringify(s)).join(' , ') : '（空）';
    }
    const val = (objOrVal && typeof objOrVal === 'object' && !Array.isArray(objOrVal))
      ? objOrVal[f]
      : objOrVal;
    if (f === 'enabled') return val !== false ? '启用' : '停用';
    return String(val ?? '');
  }
  function stWbFieldLabel(f) {
    return {
      comment: '注释 / 标题',
      content: '注入正文',
      enabled: '启用状态',
      keys: '主关键词',
      secondary_keys: '次要关键词'
    }[f] || f;
  }
  function syncStWbCurrentConflict(pageState) {
    if (!pageState) return;
    pageState.conflictsByKey ||= {};
    pageState.conflict = (pageState.selectedKey && pageState.conflictsByKey[pageState.selectedKey]) || pageState.globalConflict || null;
  }
  function createDefaultStPackedState() {
    return {
      active: false,
      revision: null,
      total: 0,
      offset: 0,
      limit: 50,
      query: '',
      items: [],
      selectedSourceIndex: null,
      loading: false,
      error: '',
      errorCode: '',
      stale: false,
      reqSeq: 0,
      initialized: false,
      contentEdit: null
    };
  }
  function ensureStWbPageState(cardId) {
    const map = (state.stWbPages ||= {});
    if (!map[cardId]) {
      map[cardId] = {
        revision: undefined,
        total: 0,
        offset: 0,
        limit: 50,
        query: '',
        items: [],
        selectedKey: null,
        loading: false,
        saving: false,
        savingKey: null,
        error: '',
        conflict: null,
        globalConflict: null,
        conflictsByKey: {},
        draftsByKey: {},
        health: null,
        reqSeq: 0,
        editSeq: 0,
        lastLoadOk: false,
        packed: createDefaultStPackedState()
      };
    } else {
      map[cardId].conflictsByKey ||= {};
      if (map[cardId].globalConflict === undefined) map[cardId].globalConflict = null;
      if (map[cardId].savingKey === undefined) map[cardId].savingKey = null;
      if (!Number.isInteger(map[cardId].reqSeq)) map[cardId].reqSeq = 0;
      if (!Number.isInteger(map[cardId].editSeq)) map[cardId].editSeq = 0;
      if (!map[cardId].packed || typeof map[cardId].packed !== 'object') {
        map[cardId].packed = createDefaultStPackedState();
      }
    }
    return map[cardId];
  }
  function stWbBaselineDraft(entry = {}) {
    return {
      comment: stWbRawField(entry, 'comment'),
      content: stWbRawField(entry, 'content'),
      enabled: stWbRawField(entry, 'enabled'),
      keys: stWbRawField(entry, 'keys'),
      secondary_keys: stWbRawField(entry, 'secondary_keys')
    };
  }
  function stWbEnsureDraft(pageState, key, item) {
    let draft = pageState.draftsByKey[key];
    if (!draft) {
      const baseEntry = structuredClone(item?.entry || {});
      draft = {
        ...stWbBaselineDraft(baseEntry),
        _baseEntry: baseEntry,
        _baseRevision: pageState.revision,
        _baseHash: item?.expectedEntryHash,
        _dirtyFields: [],
        _unresolved: {},
        _touchedWhileSaving: [],
        _editSeq: 0
      };
      pageState.draftsByKey[key] = draft;
    } else {
      if (!Array.isArray(draft._dirtyFields)) draft._dirtyFields = [];
      if (!draft._unresolved || typeof draft._unresolved !== 'object') draft._unresolved = {};
      if (!Array.isArray(draft._touchedWhileSaving)) draft._touchedWhileSaving = [];
      if (!Array.isArray(draft.keys)) draft.keys = stWbRawKeyList(draft.keys);
      if (!Array.isArray(draft.secondary_keys)) draft.secondary_keys = stWbRawKeyList(draft.secondary_keys);
    }
    return draft;
  }
  function stWbApplyFieldResolution(pageState, key, draft, ci, chosenVal, resolution) {
    const f = ci.field;
    draft[f] = stWbCloneVal(chosenVal);
    if (!draft._baseEntry || typeof draft._baseEntry !== 'object') draft._baseEntry = {};
    draft._baseEntry[f] = stWbCloneVal(ci.rawServer);
    if (!draft._unresolved || typeof draft._unresolved !== 'object') draft._unresolved = {};
    delete draft._unresolved[f];
    const dirtySet = new Set(Array.isArray(draft._dirtyFields) ? draft._dirtyFields : []);
    if (stWbFieldEqual(draft[f], ci.rawServer, f)) {
      dirtySet.delete(f);
    } else {
      dirtySet.add(f);
    }
    draft._dirtyFields = [...dirtySet];
    draft._editSeq = ++pageState.editSeq;
    ci.resolved = true;
    ci.resolution = resolution;
    pageState.draftsByKey[key] = draft;
  }
  function updateStWbDraftField(card, fieldName, rawDomValue, { keyIndex } = {}) {
    if (!card || !ST_WB_PATCHABLE_FIELDS.includes(fieldName)) return false;
    const pageState = ensureStWbPageState(card.id);
    const key = pageState.selectedKey;
    if (!key) return false;
    const item = pageState.items.find(it => stWbEntryKeyId(it.entryKey) === key);
    if (item && item.editable === false && !(fieldName === 'content' && isRepeatedUidContentEditable(item))) return false;
    const draft = stWbEnsureDraft(pageState, key, item);
    if (isRepeatedUidContentEditable(item) && !Object.hasOwn(draft, '_baseUid')) {
      draft._baseUid = item.entry?.uid;
      draft._baseSourceIndex = item.entryKey.value;
    }
    const baseEntry = draft._baseEntry || item?.entry || {};
    const unresolved = draft._unresolved || {};
    const hasUnres = Object.prototype.hasOwnProperty.call(unresolved, fieldName);
    const origBaseVal = hasUnres ? stWbCloneVal(unresolved[fieldName].base) : stWbRawField(baseEntry, fieldName);
    let nextVal;
    if (fieldName === 'content') {
      const origVal = stWbRawField(baseEntry, 'content');
      const domStr = String(rawDomValue ?? '');
      if (domStr === origVal.replace(/\r\n?/g, '\n')) {
        nextVal = origVal;
      } else if (hasUnres && domStr === String(origBaseVal ?? '').replace(/\r\n?/g, '\n')) {
        nextVal = String(origBaseVal ?? '');
      } else {
        nextVal = domStr;
      }
    } else if (fieldName === 'comment') {
      nextVal = String(rawDomValue ?? '');
    } else if (fieldName === 'enabled') {
      nextVal = Boolean(rawDomValue);
    } else {
      if (Number.isInteger(keyIndex) && keyIndex >= 0) {
        const nextArr = stWbRawKeyList(draft[fieldName]);
        nextArr[keyIndex] = String(rawDomValue ?? '');
        nextVal = nextArr;
      } else {
        nextVal = stWbRawKeyList(rawDomValue);
      }
    }
    draft[fieldName] = stWbCloneVal(nextVal);
    const dirtySet = new Set(Array.isArray(draft._dirtyFields) ? draft._dirtyFields : []);
    const isEqualToOrig = stWbFieldEqual(nextVal, origBaseVal, fieldName);
    if (hasUnres) {
      dirtySet.add(fieldName);
      unresolved[fieldName].local = stWbCloneVal(nextVal);
      const conflict = pageState.conflictsByKey[key];
      const ci = Array.isArray(conflict?.items) ? conflict.items.find(it => it.field === fieldName) : null;
      if (ci) {
        ci.rawLocal = stWbCloneVal(nextVal);
        ci.local = stWbDisplayVal(nextVal, fieldName);
      }
    } else if (isEqualToOrig) {
      dirtySet.delete(fieldName);
    } else {
      dirtySet.add(fieldName);
    }
    draft._dirtyFields = [...dirtySet];
    const isSavingThis = Boolean(pageState.saving && pageState.savingKey === key);
    if (isSavingThis) {
      const touched = new Set(Array.isArray(draft._touchedWhileSaving) ? draft._touchedWhileSaving : []);
      touched.add(fieldName);
      draft._touchedWhileSaving = [...touched];
    }
    draft._editSeq = ++pageState.editSeq;
    const hasConflict = Boolean(pageState.conflictsByKey[key]);
    if (!isSavingThis && draft._dirtyFields.length === 0 && Object.keys(unresolved).length === 0 && !hasConflict) {
      delete pageState.draftsByKey[key];
    } else {
      pageState.draftsByKey[key] = draft;
    }
    return true;
  }
  function addStWbDraftKey(card, fieldName, rawValue) {
    if (!card || (fieldName !== 'keys' && fieldName !== 'secondary_keys')) return false;
    const pageState = ensureStWbPageState(card.id);
    const key = pageState.selectedKey;
    if (!key) return false;
    const item = pageState.items.find(it => stWbEntryKeyId(it.entryKey) === key);
    if (item && item.editable === false && !(fieldName === 'content' && isRepeatedUidContentEditable(item))) return false;
    const draft = stWbEnsureDraft(pageState, key, item);
    if (isRepeatedUidContentEditable(item) && !Object.hasOwn(draft, '_baseUid')) {
      draft._baseUid = item.entry?.uid;
      draft._baseSourceIndex = item.entryKey.value;
    }
    const nextArr = stWbRawKeyList(draft[fieldName]);
    nextArr.push(String(rawValue ?? ''));
    return updateStWbDraftField(card, fieldName, nextArr);
  }
  function removeStWbDraftKey(card, fieldName, index) {
    if (!card || (fieldName !== 'keys' && fieldName !== 'secondary_keys')) return false;
    if (!Number.isInteger(index) || index < 0) return false;
    const pageState = ensureStWbPageState(card.id);
    const key = pageState.selectedKey;
    if (!key) return false;
    const item = pageState.items.find(it => stWbEntryKeyId(it.entryKey) === key);
    if (item && item.editable === false && !(fieldName === 'content' && isRepeatedUidContentEditable(item))) return false;
    const draft = stWbEnsureDraft(pageState, key, item);
    if (isRepeatedUidContentEditable(item) && !Object.hasOwn(draft, '_baseUid')) {
      draft._baseUid = item.entry?.uid;
      draft._baseSourceIndex = item.entryKey.value;
    }
    const nextArr = stWbRawKeyList(draft[fieldName]);
    if (index >= nextArr.length) return false;
    nextArr.splice(index, 1);
    return updateStWbDraftField(card, fieldName, nextArr);
  }
  function captureActiveStWbFieldFromDom(card) {
    if (!card || typeof document === 'undefined') return;
    const el = document.activeElement;
    if (!el) return;
    if (el.id === 'm-st-wb-comment') {
      updateStWbDraftField(card, 'comment', el.value);
    } else if (el.id === 'm-st-wb-content') {
      updateStWbDraftField(card, 'content', el.value);
    } else if (el.id === 'm-st-wb-enabled') {
      updateStWbDraftField(card, 'enabled', Boolean(el.checked));
    } else if (typeof el.hasAttribute === 'function' && el.hasAttribute('data-m-st-wb-key-field')) {
      const kf = el.getAttribute('data-m-st-wb-key-field');
      const ki = Number.parseInt(el.getAttribute('data-m-st-wb-key-index') || '', 10);
      if ((kf === 'keys' || kf === 'secondary_keys') && Number.isInteger(ki) && ki >= 0) {
        updateStWbDraftField(card, kf, el.value, { keyIndex: ki });
      }
    }
  }
  function reconcileStWbDraftsWithPage(pageState, items, { isConflictReload = false, targetKey = null } = {}) {
    if (!pageState) return;
    pageState.draftsByKey ||= {};
    pageState.conflictsByKey ||= {};
    const list = Array.isArray(items) ? items : [];
    const keysToCheck = new Set(Object.keys(pageState.draftsByKey));
    if (isConflictReload && targetKey) keysToCheck.add(targetKey);
    for (const key of keysToCheck) {
      const prevConflict = pageState.conflictsByKey[key] || null;
      const draft = pageState.draftsByKey[key] || (isConflictReload && key === targetKey ? prevConflict?.localDraft : null) || null;
      if (!draft) {
        if (isConflictReload && key === targetKey) {
          delete pageState.conflictsByKey[key];
          if (prevConflict) showToast('已重新读取最新版本');
        }
        continue;
      }
      const matched = list.find(it => stWbEntryKeyId(it.entryKey) === key);
      if (!matched) {
        pageState.draftsByKey[key] = draft;
        if (isConflictReload && key === targetKey) {
          pageState.conflictsByKey[key] = {
            ...(prevConflict || {}),
            code: prevConflict?.code || 'ENTRY_MISSING',
            status: 'entry-missing',
            keyStr: key,
            reloaded: true,
            blocksSave: true,
            items: [],
            message: '当前页未找到原条目（位置可能已变动），已保留本地输入，请先搜索或重新定位后再核对。'
          };
        }
        continue;
      }
      if (matched.editable === false) {
        const isMarker = matched.localWorldbookRow?.kind === 'marker';
        pageState.draftsByKey[key] = draft;
        pageState.conflictsByKey[key] = {
          code: 'RELOADED_ENTRY_READONLY',
          status: 'entry-readonly',
          keyStr: key,
          revision: pageState.revision,
          reloaded: true,
          blocksSave: true,
          items: [],
          message: isMarker
            ? '该行是本地打包世界书装载标记（非世界书正文），仅只读，不可编辑或改名；本地输入已保留。'
            : '该条目现已变为只读（重复键），不可单条局改；本地输入已保留。'
        };
        continue;
      }
      const prevUnresolved = (draft._unresolved && typeof draft._unresolved === 'object') ? draft._unresolved : {};
      const hasPrevUnresolved = Object.keys(prevUnresolved).length > 0;
      if (matched.expectedEntryHash === draft._baseHash && !hasPrevUnresolved) {
        draft._baseRevision = pageState.revision;
        pageState.draftsByKey[key] = draft;
        if (prevConflict) {
          delete pageState.conflictsByKey[key];
          if (isConflictReload && key === targetKey) showToast('已重新读取最新版本');
        }
        continue;
      }
      const srv = matched.entry || {};
      const prevBase = draft._baseEntry || prevConflict?.baseEntry || {};
      const prevDirty = new Set(
        Array.isArray(draft._dirtyFields)
          ? draft._dirtyFields
          : ST_WB_PATCHABLE_FIELDS.filter(f => !stWbFieldEqual(stWbRawField(draft, f), stWbRawField(prevBase, f), f))
      );
      const nextDraft = stWbBaselineDraft(srv);
      const nextBase = structuredClone(srv);
      const nextDirty = new Set();
      const nextUnresolved = {};
      const conflictItems = [];
      for (const f of ST_WB_PATCHABLE_FIELDS) {
        const srvVal = stWbRawField(srv, f);
        const hadUnresolved = Object.prototype.hasOwnProperty.call(prevUnresolved, f);
        const origBaseVal = hadUnresolved ? stWbCloneVal(prevUnresolved[f].base) : stWbRawField(prevBase, f);
        const localVal = stWbRawField(draft, f);
        const isDirty = prevDirty.has(f) && !stWbFieldEqual(localVal, origBaseVal, f);
        if (stWbFieldEqual(localVal, srvVal, f)) {
          // 分支 1：真实同值收敛
          nextDraft[f] = stWbCloneVal(srvVal);
          nextBase[f] = stWbCloneVal(srvVal);
        } else if (hadUnresolved) {
          // 分支 2：曾有未决冲突且仍不等于服务端 → 必须保持未决冲突
          nextDraft[f] = stWbCloneVal(localVal);
          nextBase[f] = stWbCloneVal(origBaseVal);
          nextDirty.add(f);
          nextUnresolved[f] = {
            base: stWbCloneVal(origBaseVal),
            local: stWbCloneVal(localVal),
            server: stWbCloneVal(srvVal)
          };
          conflictItems.push({
            field: f,
            base: stWbDisplayVal(origBaseVal, f),
            local: stWbDisplayVal(localVal, f),
            server: stWbDisplayVal(srvVal, f),
            rawBase: stWbCloneVal(origBaseVal),
            rawLocal: stWbCloneVal(localVal),
            rawServer: stWbCloneVal(srvVal),
            canMergeText: f === 'comment' || f === 'content',
            resolved: false
          });
        } else if (!isDirty) {
          // 分支 3：用户未改此字段 → 跟随服务端
          nextDraft[f] = stWbCloneVal(srvVal);
          nextBase[f] = stWbCloneVal(srvVal);
        } else if (stWbFieldEqual(srvVal, origBaseVal, f)) {
          // 分支 4：仅本地改、服务端未变
          nextDraft[f] = stWbCloneVal(localVal);
          nextBase[f] = stWbCloneVal(origBaseVal);
          nextDirty.add(f);
        } else {
          // 分支 5：双方均改且值不同 → 新冲突
          nextDraft[f] = stWbCloneVal(localVal);
          nextBase[f] = stWbCloneVal(origBaseVal);
          nextDirty.add(f);
          nextUnresolved[f] = {
            base: stWbCloneVal(origBaseVal),
            local: stWbCloneVal(localVal),
            server: stWbCloneVal(srvVal)
          };
          conflictItems.push({
            field: f,
            base: stWbDisplayVal(origBaseVal, f),
            local: stWbDisplayVal(localVal, f),
            server: stWbDisplayVal(srvVal, f),
            rawBase: stWbCloneVal(origBaseVal),
            rawLocal: stWbCloneVal(localVal),
            rawServer: stWbCloneVal(srvVal),
            canMergeText: f === 'comment' || f === 'content',
            resolved: false
          });
        }
      }
      if (conflictItems.length === 0 && nextDirty.size === 0) {
        delete pageState.draftsByKey[key];
        delete pageState.conflictsByKey[key];
        if ((prevDirty.size > 0 || hasPrevUnresolved || prevConflict) && (key === pageState.selectedKey || key === targetKey)) {
          showToast('服务端已包含你的修改，无需重复提交');
        }
        continue;
      }
      nextDraft._baseEntry = nextBase;
      nextDraft._dirtyFields = [...nextDirty];
      nextDraft._unresolved = nextUnresolved;
      nextDraft._touchedWhileSaving = Array.isArray(draft._touchedWhileSaving) ? draft._touchedWhileSaving.slice() : [];
      nextDraft._baseRevision = pageState.revision;
      nextDraft._baseHash = matched.expectedEntryHash;
      nextDraft._editSeq = draft._editSeq || 0;
      pageState.draftsByKey[key] = nextDraft;
      if (conflictItems.length > 0) {
        pageState.conflictsByKey[key] = {
          code: 'RELOADED_CONFLICTS',
          keyStr: key,
          revision: pageState.revision,
          expectedEntryHash: matched.expectedEntryHash,
          reloaded: true,
          blocksSave: true,
          items: conflictItems,
          baseEntry: structuredClone(nextBase),
          message: `存在 ${conflictItems.length} 处同字段冲突，请逐项决定后再保存（未改动字段已保留服务端最新值）。`
        };
      } else {
        delete pageState.conflictsByKey[key];
        if (key === pageState.selectedKey || key === targetKey) {
          showToast('已重读最新修订：未冲突字段已自动保留双方改动，确认后可点击保存');
        }
      }
    }
  }
  async function loadStPackedWorldbookPage(card, { offset = 0, limit = 50, query, expectedRevision, resetRevision = false, selectFirst = false } = {}) {
    if (!isRegisteredStCard(card)) return null;
    const pageState = ensureStWbPageState(card.id);
    const packed = pageState.packed || (pageState.packed = createDefaultStPackedState());
    const seq = (packed.reqSeq = (packed.reqSeq || 0) + 1);
    const nextQuery = query !== undefined ? String(query) : (packed.query || '');
    const safeOffset = Math.max(0, Number.isFinite(Number(offset)) ? Math.floor(Number(offset)) : 0);
    const safeLimit = Math.max(1, Math.min(100, Number.isFinite(Number(limit)) ? Math.floor(Number(limit)) : 50));
    packed.loading = true;
    packed.error = '';
    packed.errorCode = '';
    try {
      let revForRead = resetRevision ? null : (expectedRevision !== undefined ? expectedRevision : packed.revision);
      if (safeOffset > 0 && (revForRead === undefined || revForRead === null)) {
        const probe = unwrap(await api.workshop('workshopCardReadWorldbookPage', {
          scope: { runtimeId: 'sillytavern', workId: card.workId },
          source: 'packed',
          offset: 0,
          limit: 1
        }));
        if (seq !== packed.reqSeq) return pageState;
        if (probe?.revision !== undefined && probe?.revision !== null) {
          revForRead = probe.revision;
        }
      }
      const payload = {
        scope: { runtimeId: 'sillytavern', workId: card.workId },
        source: 'packed',
        offset: safeOffset,
        limit: safeLimit,
        ...(revForRead !== undefined && revForRead !== null ? { expectedRevision: revForRead } : {}),
        ...(nextQuery ? { query: nextQuery } : {})
      };
      const res = unwrap(await api.workshop('workshopCardReadWorldbookPage', payload));
      if (seq !== packed.reqSeq) return pageState;
      const items = Array.isArray(res?.items) ? res.items : [];
      if (res?.localWorldbook) pageState.localWorldbook = res.localWorldbook;
      packed.revision = res?.revision ?? packed.revision;
      packed.total = Number.isFinite(res?.total) ? res.total : items.length;
      packed.offset = safeOffset;
      packed.limit = safeLimit;
      packed.query = nextQuery;
      packed.items = items;
      packed.initialized = true;
      packed.loading = false;
      packed.error = '';
      packed.errorCode = '';
      packed.stale = false;
      const validSrc = item => Number.isSafeInteger(item?.localWorldbookRow?.sourceIndex);
      if (selectFirst || !Number.isSafeInteger(packed.selectedSourceIndex) || !items.some(it => validSrc(it) && it.localWorldbookRow.sourceIndex === packed.selectedSourceIndex)) {
        const first = items.find(validSrc);
        packed.selectedSourceIndex = first ? first.localWorldbookRow.sourceIndex : null;
      }
      if (packed.contentEdit && (packed.contentEdit.cardId !== card.id || packed.contentEdit.workId !== card.workId || packed.contentEdit.sourceIndex !== packed.selectedSourceIndex)) {
        packed.contentEdit = null;
      }
      return pageState;
    } catch (error) {
      if (seq !== packed.reqSeq) return pageState;
      packed.loading = false;
      const code = String(error?.code || '');
      packed.errorCode = code;
      if (code === 'WORKSHOP_COPY_STALE') {
        packed.stale = true;
        packed.error = error?.message || '压缩书分页修订已过期，原稿草稿已保留；请点击「刷新」重新读取。';
      } else if (code === 'WORKSHOP_LOCAL_WORLDBOOK_UNAVAILABLE') {
        packed.error = error?.message || '当前作品没有可只读查看的本地打包世界书正文。';
      } else if (code.startsWith('CARD_LOCAL_WORLDBOOK_')) {
        packed.error = error?.message || `本地打包世界书损坏或不可读取（${code}）。`;
      } else if (code === 'WORKSHOP_ENTRY_CONFLICT') {
        packed.error = error?.message || '压缩书分页参数无效，请重置筛选后重试。';
      } else {
        packed.error = error?.message || '暂时无法读取压缩世界书正文。';
      }
      return pageState;
    }
  }
  async function readStPackedContentDedicatedPage(card, sourceIndex, expectedRevision) {
    const payload = {
      scope: { runtimeId: 'sillytavern', workId: card.workId },
      source: 'packed-content',
      offset: sourceIndex,
      limit: 1,
      ...(expectedRevision !== undefined && expectedRevision !== null ? { expectedRevision } : {})
    };
    const res = unwrap(await api.workshop('workshopCardReadWorldbookPage', payload));
    const item = Array.isArray(res?.items) ? res.items[0] : null;
    if (!item || !Number.isSafeInteger(item?.localWorldbookRow?.sourceIndex)) {
      const err = new Error('未找到对应的压缩正文校改记录。');
      err.code = 'WORKSHOP_ENTRY_CONFLICT';
      throw err;
    }
    if (item.localWorldbookRow.sourceIndex !== sourceIndex) {
      const err = new Error('返回的包内原序与所选条目不一致，已中止编辑。');
      err.code = 'WORKSHOP_ENTRY_CONFLICT';
      throw err;
    }
    return {
      revision: res?.revision,
      packageSha256: typeof res?.packageSha256 === 'string' ? res.packageSha256 : '',
      item,
      entryKey: item.entryKey && item.entryKey.field === 'packedId' ? item.entryKey : null,
      expectedEntryHash: typeof item.expectedEntryHash === 'string' ? item.expectedEntryHash : '',
      editable: item.editable === true,
      serverContent: typeof item.entry?.content === 'string' ? item.entry.content : ''
    };
  }
  async function openStPackedContentEdit(card, sourceIndex) {
    if (!isRegisteredStCard(card) || !Number.isSafeInteger(sourceIndex) || sourceIndex < 0) return null;
    const pageState = ensureStWbPageState(card.id);
    const packed = pageState.packed || (pageState.packed = createDefaultStPackedState());
    const reqSeq = ((packed.contentEdit?.reqSeq || 0) + 1);
    const scope = { runtimeId: 'sillytavern', workId: card.workId };
    packed.contentEdit = {
      active: true,
      cardId: card.id,
      workId: card.workId,
      scope,
      sourceIndex,
      revision: packed.revision,
      packageSha256: '',
      entryKey: null,
      expectedEntryHash: '',
      editable: false,
      serverContent: '',
      draftContent: '',
      loading: true,
      saving: false,
      savedNotice: '',
      error: '',
      errorCode: '',
      readOnlyReason: '',
      conflictLatest: null,
      unknownPending: false,
      reqSeq
    };
    try {
      const page = await readStPackedContentDedicatedPage(card, sourceIndex, packed.revision);
      const cur = packed.contentEdit;
      if (!cur || cur.reqSeq !== reqSeq || cur.cardId !== card.id || cur.workId !== card.workId || cur.sourceIndex !== sourceIndex) return null;
      cur.loading = false;
      cur.revision = page.revision;
      cur.packageSha256 = page.packageSha256;
      cur.entryKey = page.entryKey;
      cur.expectedEntryHash = page.expectedEntryHash;
      cur.serverContent = page.serverContent;
      cur.draftContent = page.serverContent;
      cur.editable = page.editable && Boolean(page.entryKey && page.expectedEntryHash && page.packageSha256);
      cur.readOnlyReason = cur.editable ? '' : '当前压缩条目不支持安全重包校改，请继续在只读页查看。';
      return cur;
    } catch (error) {
      const cur = packed.contentEdit;
      if (!cur || cur.reqSeq !== reqSeq) return null;
      cur.loading = false;
      const code = String(error?.code || '');
      cur.errorCode = code;
      cur.editable = false;
      if (code === 'WORKSHOP_LOCAL_WORLDBOOK_READONLY' || code.startsWith('CARD_LOCAL_WORLDBOOK_')) {
        cur.readOnlyReason = error?.message || `当前打包世界书不支持安全重包（${code}），仍可只读浏览。`;
        cur.error = cur.readOnlyReason;
      } else {
        cur.error = error?.message || '无法读取压缩正文专用校改页，请刷新后重试。';
      }
      return cur;
    }
  }
  async function saveStPackedContentEdit(card, draftFromDom) {
    if (!isRegisteredStCard(card)) return null;
    const pageState = ensureStWbPageState(card.id);
    const packed = pageState.packed;
    const edit = packed?.contentEdit;
    if (!edit || edit.loading || edit.saving || edit.unknownPending || edit.conflictLatest) return null;
    if (edit.cardId !== card.id || edit.workId !== card.workId || edit.sourceIndex !== packed.selectedSourceIndex) {
      packed.contentEdit = null;
      return null;
    }
    if (!edit.editable || edit.readOnlyReason || !edit.entryKey || edit.entryKey.field !== 'packedId' || !edit.expectedEntryHash || !edit.packageSha256) {
      edit.error = edit.readOnlyReason || '当前条目不可安全校改，请重新从压缩页打开校改。';
      return null;
    }
    if (typeof draftFromDom === 'string' && draftFromDom !== edit.draftContent && document?.getElementById?.('m-st-wb-packed-edit-content')) {
      edit.draftContent = draftFromDom;
    }
    const contentToSave = typeof edit.draftContent === 'string' ? edit.draftContent : '';
    const op = {
      entryKey: edit.entryKey,
      expectedEntryHash: edit.expectedEntryHash,
      expectedPackageSha256: edit.packageSha256,
      sourceIndex: edit.sourceIndex,
      changes: { content: contentToSave }
    };
    const reqSeq = (edit.reqSeq = (edit.reqSeq || 0) + 1);
    edit.saving = true;
    edit.error = '';
    edit.errorCode = '';
    edit.savedNotice = '';
    try {
      const receipt = unwrap(await api.workshop('workshopCardPatch', {
        scope: { runtimeId: 'sillytavern', workId: card.workId },
        expectedRevision: edit.revision,
        ops: [op]
      }));
      if (packed.contentEdit !== edit || edit.reqSeq !== reqSeq) return null;
      if (!receipt || receipt.saved !== true || receipt.revision === undefined || receipt.revision === null) {
        edit.saving = false;
        edit.unknownPending = true;
        edit.errorCode = 'UNKNOWN_RECEIPT';
        edit.error = '保存回执不完整，结果未明；已锁定保存以防重复提交，请先点击「重读核对」。';
        return null;
      }
      edit.revision = receipt.revision;
      packed.revision = receipt.revision;
      edit.conflictLatest = null;
      edit.unknownPending = false;
      const cached = Array.isArray(packed.items)
        ? packed.items.find(it => it?.localWorldbookRow?.sourceIndex === edit.sourceIndex)
        : null;
      if (cached?.entry) cached.entry.content = contentToSave;
      try {
        const refreshed = await readStPackedContentDedicatedPage(card, edit.sourceIndex, receipt.revision);
        if (packed.contentEdit === edit && edit.reqSeq === reqSeq) {
          edit.revision = refreshed.revision;
          edit.packageSha256 = refreshed.packageSha256;
          edit.entryKey = refreshed.entryKey;
          edit.expectedEntryHash = refreshed.expectedEntryHash;
          edit.serverContent = refreshed.serverContent;
          edit.draftContent = refreshed.serverContent;
          edit.editable = refreshed.editable && Boolean(refreshed.entryKey && refreshed.expectedEntryHash && refreshed.packageSha256);
          edit.savedNotice = `已保存至隔离工作稿 r${refreshed.revision}（不影响原卡与旧存档）；需另存后冷开复读核验。`;
        }
      } catch (_refreshErr) {
        if (packed.contentEdit === edit && edit.reqSeq === reqSeq) {
          edit.unknownPending = true;
          edit.error = `保存回执显示 r${receipt.revision}，但刷新校验值失败；请先「重读核对」再继续修改。`;
        }
      }
      edit.saving = false;
      return receipt;
    } catch (error) {
      if (packed.contentEdit !== edit || edit.reqSeq !== reqSeq) return null;
      edit.saving = false;
      const code = String(error?.code || '');
      edit.errorCode = code;
      if (code === 'WORKSHOP_COPY_STALE' || code === 'WORKSHOP_ENTRY_CONFLICT') {
        edit.error = error?.message || (code === 'WORKSHOP_COPY_STALE'
          ? '工作稿修订已过期，已保留你的草稿，请对比最新正文后处理。'
          : '条目定位或校验值不匹配，已保留你的草稿，请对比最新正文后处理。');
        try {
          const latest = await readStPackedContentDedicatedPage(card, edit.sourceIndex, null);
          if (packed.contentEdit === edit && edit.reqSeq === reqSeq) {
            edit.conflictLatest = latest;
          }
        } catch (_latestErr) {
          // Keep preserved draft and error message intact.
        }
      } else if (code === 'WORKSHOP_NO_CHANGES') {
        edit.error = error?.message || '这条正文没有变化，无需保存。';
      } else if (code === 'WORKSHOP_LOCAL_WORLDBOOK_MARKER') {
        edit.error = error?.message || '正文包含本包保留的装载占位符，已保留草稿，请修改后再保存。';
      } else if (code === 'WORKSHOP_LOCAL_WORLDBOOK_READONLY' || code.startsWith('CARD_LOCAL_WORLDBOOK_')) {
        edit.editable = false;
        edit.readOnlyReason = error?.message || `当前打包世界书不支持安全重包（${code}），仍可在只读页查看。`;
        edit.error = edit.readOnlyReason;
      } else {
        edit.unknownPending = true;
        edit.error = error?.message || '保存结果未明（连接中断或未收到确认回执）；已锁定保存以防重复提交，请先点击「重读核对」。';
      }
      return null;
    }
  }
  async function recheckStPackedContentEdit(card) {
    if (!isRegisteredStCard(card)) return null;
    const pageState = ensureStWbPageState(card.id);
    const packed = pageState.packed;
    const edit = packed?.contentEdit;
    if (!edit || edit.cardId !== card.id || edit.workId !== card.workId) return null;
    const reqSeq = (edit.reqSeq = (edit.reqSeq || 0) + 1);
    edit.loading = true;
    edit.error = '';
    try {
      const latest = await readStPackedContentDedicatedPage(card, edit.sourceIndex, null);
      if (packed.contentEdit !== edit || edit.reqSeq !== reqSeq) return null;
      edit.loading = false;
      edit.unknownPending = false;
      packed.revision = latest.revision;
      if (latest.serverContent === edit.draftContent) {
        edit.revision = latest.revision;
        edit.packageSha256 = latest.packageSha256;
        edit.entryKey = latest.entryKey;
        edit.expectedEntryHash = latest.expectedEntryHash;
        edit.serverContent = latest.serverContent;
        edit.editable = latest.editable;
        edit.conflictLatest = null;
        edit.errorCode = '';
        edit.savedNotice = `核对完成：隔离工作稿 r${latest.revision} 已包含本次正文。`;
      } else {
        edit.conflictLatest = latest;
        edit.errorCode = 'WORKSHOP_ENTRY_CONFLICT';
        edit.error = `核对完成：服务端最新正文 (r${latest.revision}) 与本地草稿不同，请对比后选择继续保留草稿或采用最新正文。`;
      }
      return latest;
    } catch (error) {
      if (packed.contentEdit !== edit || edit.reqSeq !== reqSeq) return null;
      edit.loading = false;
      edit.error = error?.message || '重读核对失败，请保持锁定并稍后再试。';
      return null;
    }
  }
  async function loadStWorldbookPage(card, { offset = 0, limit = 50, query, expectedRevision, selectFirst = false, preserveConflict = true, isConflictReload = false, targetKey = null } = {}) {
    if (!isRegisteredStCard(card)) return null;
    const pageState = ensureStWbPageState(card.id);
    const seq = (pageState.reqSeq = (pageState.reqSeq || 0) + 1);
    const nextQuery = query !== undefined ? String(query) : (pageState.query || '');
    const safeOffset = Math.max(0, Number.isFinite(Number(offset)) ? Math.floor(Number(offset)) : 0);
    const safeLimit = Math.max(1, Math.min(200, Number.isFinite(Number(limit)) ? Math.floor(Number(limit)) : 50));
    pageState.loading = true;
    pageState.lastLoadOk = false;
    pageState.error = '';
    if (!preserveConflict) {
      pageState.globalConflict = null;
      syncStWbCurrentConflict(pageState);
    }
    try {
      let revForRead = expectedRevision;
      if (safeOffset > 0 && (revForRead === undefined || revForRead === null)) {
        const probe = unwrap(await api.workshop('workshopCardReadWorldbookPage', {
          scope: { runtimeId: 'sillytavern', workId: card.workId },
          offset: 0,
          limit: 1
        }));
        if (seq !== pageState.reqSeq) return pageState;
        if (probe?.revision !== undefined && probe?.revision !== null) {
          revForRead = probe.revision;
        }
      }
      const payload = {
        scope: { runtimeId: 'sillytavern', workId: card.workId },
        offset: safeOffset,
        limit: safeLimit,
        ...(revForRead !== undefined && revForRead !== null ? { expectedRevision: revForRead } : {}),
        ...(nextQuery ? { query: nextQuery } : {})
      };
      const res = unwrap(await api.workshop('workshopCardReadWorldbookPage', payload));
      if (seq !== pageState.reqSeq) return pageState;
      const items = Array.isArray(res?.items) ? res.items : [];
      pageState.revision = res?.revision;
      pageState.total = Number.isFinite(res?.total) ? res.total : items.length;
      pageState.offset = Number.isFinite(res?.offset) ? res.offset : safeOffset;
      pageState.limit = Number.isFinite(res?.limit) ? res.limit : safeLimit;
      pageState.query = nextQuery;
      pageState.items = items;
      pageState.localWorldbook = res?.localWorldbook || null;
      pageState.health = res?.health || pageState.health || null;
      pageState.loading = false;
      pageState.lastLoadOk = true;
      pageState.error = '';
      if (Number.isInteger(pageState.revision)) {
        state.wsAutoSaveLabel = `草稿 r${pageState.revision}`;
      }
      reconcileStWbDraftsWithPage(pageState, items, { isConflictReload, targetKey });
      if (selectFirst || !pageState.selectedKey || !items.some(it => stWbEntryKeyId(it.entryKey) === pageState.selectedKey)) {
        pageState.selectedKey = items.length ? stWbEntryKeyId(items[0].entryKey) : null;
      }
      syncStWbCurrentConflict(pageState);
      return pageState;
    } catch (error) {
      if (seq !== pageState.reqSeq) return pageState;
      pageState.loading = false;
      pageState.lastLoadOk = false;
      const code = String(error?.code || '');
      if (code === 'WORKSHOP_LOCAL_WORLDBOOK_READONLY' || code.startsWith('CARD_LOCAL_WORLDBOOK_')) {
        const msg = code === 'WORKSHOP_LOCAL_WORLDBOOK_READONLY'
          ? (error?.message || '装载标记不是世界书正文，不能编辑或改名；本地输入与修订已保留。')
          : (error?.message || `本地打包世界书校验未通过（${code}），本地输入与修订已保留。`);
        pageState.error = msg;
        showToast(msg);
      } else if (code === 'WORKSHOP_COPY_STALE' || code === 'WORKSHOP_FIELD_CONFLICT' || code === 'WORKSHOP_ENTRY_CONFLICT') {
        const msg = '草稿已被其他操作更新，请重新读取核对（你的本地未保存编辑已保留）';
        pageState.globalConflict = { code, blocksSave: true, message: msg };
        pageState.error = msg;
      } else if (code === 'NATIVE_EDIT_CONFLICT') {
        const msg = '原作已更新，请重新读取草稿';
        pageState.globalConflict = { code, blocksSave: true, message: msg };
        pageState.error = msg;
      } else {
        pageState.error = error?.message || '读取世界书分页失败';
      }
      syncStWbCurrentConflict(pageState);
      return pageState;
    }
  }
  async function saveStWorldbookEntry(card) {
    if (!isRegisteredStCard(card)) return;
    const pageState = ensureStWbPageState(card.id);
    if (pageState.saving) return;
    captureActiveStWbFieldFromDom(card);
    const key = pageState.selectedKey;
    const activeConflict = (key && pageState.conflictsByKey[key]) || pageState.globalConflict || null;
    if (activeConflict && activeConflict.blocksSave) {
      showToast('请先重新读取核对并完成全部冲突选择后再保存');
      return;
    }
    const item = key ? pageState.items.find(it => stWbEntryKeyId(it.entryKey) === key) : null;
    if (!item) {
      showToast('请先选择一条世界书条目');
      return;
    }
    const isRepeatedUidOnly = isRepeatedUidContentEditable(item);
    if (item.editable === false && !isRepeatedUidOnly) {
      showToast(item.localWorldbookRow?.kind === 'marker'
        ? '装载标记不是世界书正文，仅只读查看，不可单条局改'
        : '重复键条目仅支持只读查看，不可单条局改');
      return;
    }
    const baseEntry = item.entry || {};
    const draft = pageState.draftsByKey[key];
    if (!draft) {
      showToast('条目未作修改');
      return;
    }
    if (isRepeatedUidOnly) {
      const uidMismatch = Object.hasOwn(draft, '_baseUid')
        && (draft._baseUid !== baseEntry.uid || typeof draft._baseUid !== typeof baseEntry.uid);
      const idxMismatch = Object.hasOwn(draft, '_baseSourceIndex')
        && draft._baseSourceIndex !== item.entryKey.value;
      if (uidMismatch || idxMismatch) {
        pageState.conflictsByKey[key] = {
          code: 'WORKSHOP_ENTRY_CONFLICT',
          keyStr: key,
          baseEntry: structuredClone(draft._baseEntry || baseEntry),
          localDraft: structuredClone(draft),
          blocksSave: true,
          message: '检测到重复 uid 行位置或原 uid 已变化，已阻止自动写入；请重新读取核对后再操作（本地草稿已保留）。'
        };
        syncStWbCurrentConflict(pageState);
        showToast('重复 uid 行已变化，请重新读取核对');
        return;
      }
    }
    if (draft._baseHash !== item.expectedEntryHash || draft._baseRevision !== pageState.revision) {
      pageState.conflictsByKey[key] = {
        code: 'DRAFT_PROVENANCE_MISMATCH',
        keyStr: key,
        baseEntry: structuredClone(draft._baseEntry || baseEntry),
        localDraft: structuredClone(draft),
        blocksSave: true,
        message: '当前草稿与服务端修订不一致，已阻止覆盖保存。请先重新读取核对后再保存。'
      };
      syncStWbCurrentConflict(pageState);
      showToast('草稿修订不一致，请先重新读取核对');
      return;
    }
    const dirtyList = Array.isArray(draft._dirtyFields) ? draft._dirtyFields : [];
    const changes = {};
    for (const f of dirtyList) {
      if (isRepeatedUidOnly && f !== 'content') continue;
      if (!ST_WB_PATCHABLE_FIELDS.includes(f)) continue;
      const nextVal = stWbRawField(draft, f);
      const srvVal = stWbRawField(baseEntry, f);
      if (!stWbFieldEqual(nextVal, srvVal, f)) {
        changes[f] = stWbCloneVal(nextVal);
      }
    }
    if (!Object.keys(changes).length) {
      showToast('条目未作修改');
      return;
    }
    const submittedKey = key;
    const submittedRev = draft._baseRevision;
    const submittedHash = draft._baseHash;
    const submittedEditSeq = draft._editSeq || 0;
    const submittedChanges = structuredClone(changes);
    const patchOp = isRepeatedUidOnly
      ? {
        entryKey: item.entryKey,
        expectedEntryHash: submittedHash,
        expectedUid: baseEntry.uid,
        changes: { content: submittedChanges.content }
      }
      : {
        entryKey: item.entryKey,
        expectedEntryHash: submittedHash,
        changes: submittedChanges
      };
    pageState.saving = true;
    pageState.savingKey = submittedKey;
    pageState.error = '';
    try {
      const receipt = unwrap(await api.workshop('workshopCardPatch', {
        scope: { runtimeId: 'sillytavern', workId: card.workId },
        expectedRevision: submittedRev,
        ops: [patchOp]
      }));
      if (isRepeatedUidOnly && (!receipt || receipt.saved !== true || receipt.revision === undefined || receipt.revision === null)) {
        const latestDraft = pageState.draftsByKey[submittedKey] || draft;
        if (!latestDraft._baseEntry && item?.entry) latestDraft._baseEntry = structuredClone(item.entry);
        pageState.draftsByKey[submittedKey] = latestDraft;
        pageState.conflictsByKey[submittedKey] = {
          code: 'UNKNOWN_RECEIPT',
          keyStr: submittedKey,
          baseEntry: structuredClone(latestDraft._baseEntry || baseEntry),
          localDraft: structuredClone(latestDraft),
          blocksSave: true,
          unknownPending: true,
          message: '保存回执不完整，结果未明；已锁定保存以防重复提交，请先重新读取核对（本地正文草稿已保留）。'
        };
        pageState.error = pageState.conflictsByKey[submittedKey].message;
        syncStWbCurrentConflict(pageState);
        showToast('回执未明，请重新读取核对');
        return;
      }
      const prevRev = pageState.revision;
      pageState.revision = receipt?.revision ?? pageState.revision;
      const updated = Array.isArray(receipt?.updated) ? receipt.updated[0] : null;
      const targetItem = pageState.items.find(it => stWbEntryKeyId(it.entryKey) === submittedKey) || item;
      if (updated) {
        if (Object.hasOwn(updated, 'entryKey')) targetItem.entryKey = updated.entryKey;
        if (Object.hasOwn(updated, 'expectedEntryHash')) targetItem.expectedEntryHash = updated.expectedEntryHash;
      }
      targetItem.entry = { ...(targetItem.entry || baseEntry), ...submittedChanges };
      const newKeyId = stWbEntryKeyId(targetItem.entryKey);
      if (!isRepeatedUidOnly && Number.isInteger(prevRev) && pageState.revision === prevRev + 1) {
        for (const otherKey of Object.keys(pageState.draftsByKey)) {
          if (otherKey === submittedKey || otherKey === newKeyId) continue;
          const otherDraft = pageState.draftsByKey[otherKey];
          if (otherDraft && otherDraft._baseRevision === prevRev) {
            otherDraft._baseRevision = pageState.revision;
          }
        }
      }
      const latestDraft = pageState.draftsByKey[submittedKey];
      if (latestDraft && (latestDraft._editSeq || 0) > submittedEditSeq) {
        latestDraft._baseEntry = structuredClone(targetItem.entry);
        latestDraft._baseRevision = pageState.revision;
        latestDraft._baseHash = targetItem.expectedEntryHash;
        const candidate = new Set([
          ...(Array.isArray(latestDraft._dirtyFields) ? latestDraft._dirtyFields : []),
          ...(Array.isArray(latestDraft._touchedWhileSaving) ? latestDraft._touchedWhileSaving : [])
        ]);
        const nextDirty = [...candidate].filter(
          f => ST_WB_PATCHABLE_FIELDS.includes(f)
            && !stWbFieldEqual(stWbRawField(latestDraft, f), stWbRawField(targetItem.entry, f), f)
        );
        latestDraft._dirtyFields = nextDirty;
        latestDraft._touchedWhileSaving = [];
        const hasUnresolved = latestDraft._unresolved && Object.keys(latestDraft._unresolved).length > 0;
        if (nextDirty.length === 0 && !hasUnresolved) {
          delete pageState.draftsByKey[submittedKey];
          delete pageState.draftsByKey[newKeyId];
        } else if (newKeyId !== submittedKey) {
          pageState.draftsByKey[newKeyId] = latestDraft;
          delete pageState.draftsByKey[submittedKey];
        }
      } else {
        delete pageState.draftsByKey[submittedKey];
        delete pageState.draftsByKey[newKeyId];
      }
      delete pageState.conflictsByKey[submittedKey];
      delete pageState.conflictsByKey[newKeyId];
      pageState.globalConflict = null;
      if (pageState.selectedKey === submittedKey) {
        pageState.selectedKey = newKeyId;
      }
      syncStWbCurrentConflict(pageState);
      pageState.error = '';
      if (receipt?.health) pageState.health = receipt.health;
      if (host.workshop[card.id]) {
        delete host.workshop[card.id];
        card.workshopLoaded = false;
      }
      if (Number.isInteger(pageState.revision)) {
        state.wsAutoSaveLabel = `草稿 r${pageState.revision}`;
      }
      if (isRepeatedUidOnly) {
        await loadStWorldbookPage(card, {
          offset: pageState.offset || 0,
          limit: pageState.limit || 50,
          query: pageState.query || '',
          expectedRevision: receipt.revision,
          selectFirst: false,
          preserveConflict: false
        });
        showToast('已保存重复 uid 单条正文并整页重读');
      } else {
        showToast('条目已局部保存');
      }
    } catch (error) {
      const latestDraft = pageState.draftsByKey[submittedKey] || draft;
      if (!latestDraft._baseEntry && item?.entry) latestDraft._baseEntry = structuredClone(item.entry);
      pageState.draftsByKey[submittedKey] = latestDraft;
      const conflictBase = structuredClone(latestDraft._baseEntry || baseEntry);
      const code = String(error?.code || '');
      if (isRepeatedUidOnly && code === 'WORKSHOP_NO_CHANGES') {
        const msg = error?.message || '这条正文没有变化，无需保存。';
        pageState.error = msg;
        showToast(msg);
      } else if (isRepeatedUidOnly && (code === 'WORKSHOP_ENTRY_CONFLICT' || code === 'WORKSHOP_COPY_STALE')) {
        const msg = error?.message || (code === 'WORKSHOP_COPY_STALE'
          ? '工作稿修订已过期，已保留你的正文草稿，请重新读取核对。'
          : '重复 uid 行校验或位置不匹配，已保留你的正文草稿，请重新读取核对。');
        pageState.conflictsByKey[submittedKey] = {
          code,
          keyStr: submittedKey,
          baseEntry: conflictBase,
          localDraft: structuredClone(latestDraft),
          blocksSave: true,
          message: msg
        };
        pageState.error = msg;
        syncStWbCurrentConflict(pageState);
        showToast(msg);
        await loadStWorldbookPage(card, {
          offset: pageState.offset || 0,
          limit: pageState.limit || 50,
          query: pageState.query || '',
          expectedRevision: null,
          selectFirst: false,
          preserveConflict: true,
          isConflictReload: true,
          targetKey: submittedKey
        });
      } else if (isRepeatedUidOnly && !code) {
        const msg = error?.message || '保存结果未明（连接中断或未收到回执）；已锁定保存以防重复提交，请先重新读取核对（本地草稿已保留）。';
        pageState.conflictsByKey[submittedKey] = {
          code: 'UNKNOWN_RECEIPT',
          keyStr: submittedKey,
          baseEntry: conflictBase,
          localDraft: structuredClone(latestDraft),
          blocksSave: true,
          unknownPending: true,
          message: msg
        };
        pageState.error = msg;
        syncStWbCurrentConflict(pageState);
        showToast(msg);
      } else if (code === 'WORKSHOP_LOCAL_WORLDBOOK_READONLY' || code.startsWith('CARD_LOCAL_WORLDBOOK_')) {
        const msg = code === 'WORKSHOP_LOCAL_WORLDBOOK_READONLY'
          ? (error?.message || '装载标记不是世界书正文，不能编辑或改名；本地输入与修订已保留。')
          : (error?.message || '本地打包世界书校验未通过，本地输入与修订已保留。');
        pageState.conflictsByKey[submittedKey] = {
          code,
          keyStr: submittedKey,
          baseEntry: conflictBase,
          localDraft: structuredClone(latestDraft),
          blocksSave: true,
          message: msg
        };
        pageState.error = msg;
        showToast(msg);
      } else if (code === 'WORKSHOP_COPY_STALE' || code === 'WORKSHOP_FIELD_CONFLICT' || code === 'WORKSHOP_ENTRY_CONFLICT') {
        pageState.conflictsByKey[submittedKey] = {
          code,
          keyStr: submittedKey,
          baseEntry: conflictBase,
          localDraft: structuredClone(latestDraft),
          changedFields: Object.keys(submittedChanges),
          blocksSave: true,
          message: '草稿已被其他操作更新，请重新读取核对后保存（你的本地未保存编辑已保留）'
        };
        showToast('存在修订冲突，本地编辑已保留');
      } else if (code === 'NATIVE_EDIT_CONFLICT') {
        pageState.conflictsByKey[submittedKey] = {
          code,
          keyStr: submittedKey,
          baseEntry: conflictBase,
          localDraft: structuredClone(latestDraft),
          blocksSave: true,
          message: '原作已更新，请重新读取草稿'
        };
        showToast('原作已更新，请重新读取草稿');
      } else if (isUncertainReceiptError(error) || code === 'unavailable' || /unavailable|fetch|network|timeout|ECONN/i.test(String(error?.message || ''))) {
        pageState.conflictsByKey[submittedKey] = {
          code: 'unavailable',
          keyStr: submittedKey,
          baseEntry: conflictBase,
          localDraft: structuredClone(latestDraft),
          blocksSave: true,
          message: '未确认是否已保存（连接异常），请先重新读取核对，勿重复提交'
        };
        showToast('连接异常，未确认是否已保存');
      } else {
        pageState.error = error?.message || '条目保存失败，本地编辑已保留';
        showToast(pageState.error);
      }
      syncStWbCurrentConflict(pageState);
    } finally {
      pageState.saving = false;
      pageState.savingKey = null;
    }
  }

  const EMBEDDED_EXPORT_ERROR_MESSAGES = {
    WORKSHOP_EXPORT_FORMAT: '当前作品不符合原格式另存条件（仅限已导入 ST 的 v2 单开场私人另存，不支持公开分享、多开场、分段或关闭/空开场）。未自动改导标准 PNG/JSON。',
    ST_IMPORT_SOURCE: '原格式留底与当前正式作品不一致，请核对导入来源后重试。草稿已保留，未改导其他格式。',
    WORKSHOP_COPY_STALE: '当前查看的草稿版本已过期或底本已变化，请先重新读取后再另存。草稿已保留，未自动换成新稿。',
    WORKSHOP_NO_CHANGES: '默认开场正文（first_mes）没有新改动，无需另存原格式 PNG。草稿已保留。',
    WORKSHOP_EMBEDDED_EDIT: '原格式另存仅支持已保存的默认开场正文（first_mes）单处改动，其他字段改动或无法无损带回的内容不能另存。草稿已保留，未改导其他格式。'
  };
  async function exportEmbeddedV2Png(card) {
    if (!card || !card.id) return null;
    state.wsEmbeddedExportByCard ||= {};
    const slot = (state.wsEmbeddedExportByCard[card.id] = { status: 'busy', code: '', message: '正在核对并私人另存原格式 PNG…' });
    if (card.runtimeId !== 'sillytavern' || !card.workId || card.projectId || card.draftOnly) {
      slot.status = 'error';
      slot.code = 'WORKSHOP_EXPORT_FORMAT';
      slot.message = EMBEDDED_EXPORT_ERROR_MESSAGES.WORKSHOP_EXPORT_FORMAT;
      showToast(slot.message);
      return null;
    }
    const wsDraft = host.workshop?.[card.id];
    const expectedRevision = Number(wsDraft?.revision);
    if (!Number.isInteger(expectedRevision) || expectedRevision < 0) {
      slot.status = 'error';
      slot.code = 'WORKSHOP_COPY_STALE';
      slot.message = '当前没有可另存的已保存草稿版本，请先重新读取并保存后再试（未自动改导标准 PNG/JSON）。';
      showToast(slot.message);
      return null;
    }
    if (wsDraft?.dirty) {
      slot.status = 'error';
      slot.code = 'WORKSHOP_EMBEDDED_EDIT';
      slot.message = '当前存在未保存修改，请先保存后再另存原格式 PNG（未自动保存或降级导出）。';
      showToast(slot.message);
      return null;
    }
    const draftData = wsDraft?.card?.data || card?.data || {};
    if (Array.isArray(draftData.alternate_greetings) && draftData.alternate_greetings.length > 0) {
      slot.status = 'error';
      slot.code = 'WORKSHOP_EXPORT_FORMAT';
      slot.message = EMBEDDED_EXPORT_ERROR_MESSAGES.WORKSHOP_EXPORT_FORMAT;
      showToast(slot.message);
      return null;
    }
    if (typeof draftData.first_mes === 'string' && draftData.first_mes.trim() === '') {
      slot.status = 'error';
      slot.code = 'WORKSHOP_EXPORT_FORMAT';
      slot.message = '默认开场正文为空，已阻止另存原格式 PNG 以免覆盖关闭态或空开场作品（未自动改导标准 PNG/JSON）。';
      showToast(slot.message);
      return null;
    }
    const expectedCardId = card.id;
    const expectedWorkId = card.workId;
    const targetScope = { runtimeId: 'sillytavern', workId: expectedWorkId };
    let receipt;
    try {
      receipt = unwrap(await api.workshop('workshopCardExport', {
        scope: targetScope,
        expectedRevision,
        format: 'embedded-v2-png',
        purpose: 'private'
      }));
    } catch (error) {
      const code = String(error?.code || 'EXPORT_ERROR');
      slot.status = 'error';
      slot.code = code;
      slot.message = EMBEDDED_EXPORT_ERROR_MESSAGES[code] || error?.message || `原格式另存失败（${code}）。草稿已保留，未改导其他格式。`;
      showToast(slot.message);
      return null;
    }
    const currentRevNow = Number(host.workshop?.[expectedCardId]?.revision);
    if (
      (state.wsCardId && state.wsCardId !== expectedCardId)
      || (Number.isInteger(currentRevNow) && currentRevNow !== expectedRevision)
      || !receipt
      || receipt.format !== 'embedded-v2-png'
      || !Number.isInteger(receipt.revision)
      || receipt.revision !== expectedRevision
      || typeof receipt.base64 !== 'string'
      || receipt.base64.length === 0
    ) {
      slot.status = 'error';
      slot.code = 'WORKSHOP_COPY_STALE';
      slot.message = '导出回执与当前作品、格式或修订不一致（或内容为空），已取消下载且未改导其他格式。';
      showToast(slot.message);
      return null;
    }
    const bytes = Uint8Array.from(atob(receipt.base64), (character) => character.charCodeAt(0));
    const safeName = String(card.title || expectedWorkId || 'card').replace(/[\\/:*?"<>|]/g, '_');
    const result = await saveExportBlob(new Blob([bytes], { type: 'image/png' }), `${safeName}.embedded-v2.png`, 'image/png');
    if (result?.status === 'saved') {
      slot.status = 'saved';
      slot.code = '';
      slot.message = `已发起私人另存《${card.title || expectedWorkId}》原格式 PNG（第 ${receipt.revision} 版，不覆盖原卡与旧存档）。`;
      showToast(slot.message);
    } else if (result?.status === 'cancelled') {
      slot.status = 'idle';
      slot.code = '';
      slot.message = '已取消私人另存。';
      showToast(slot.message);
    } else {
      slot.status = 'error';
      slot.code = 'SAVE_FAILED';
      slot.message = '原格式 PNG 写入失败，草稿已保留。';
      showToast(slot.message);
    }
    return receipt;
  }

  const EMBEDDED_V3_EXPORT_ERROR_MESSAGES = {
    WORKSHOP_EXPORT_FORMAT: '当前作品不符合 v3 原格式另存条件（仅限已导入 ST 的 v3 独立工程私人另存，不支持公开分享、签名/混载、分段或禁用/空开场）。未自动改导标准 PNG/JSON。',
    ST_IMPORT_SOURCE: '重选的原 v3 PNG 与当前正式作品的导入来源、封面、对象或附件不一致，请核对当初导入的原文件后重试。草稿已保留，未改导其他格式。',
    WORKSHOP_COPY_STALE: '当前查看的草稿版本已过期、读取代次已变化或底本已更新，请先重新读取后再另存。草稿已保留，未自动换成新稿。',
    WORKSHOP_NO_CHANGES: '默认开场正文（first_mes）没有新改动，无需另存原格式 PNG。草稿已保留。',
    WORKSHOP_EMBEDDED_EDIT: 'v3 原格式另存仅支持已保存的默认开场正文（first_mes）单处改动，其他字段改动或无法无损带回的内容不能另存。草稿已保留，未改导其他格式。'
  };
  const MAX_CARD_IMPORT_REQUEST_BYTES = 96 * 1024 * 1024;
  const embeddedV3ReqSeqByCard = new Map();
  function bytesToBase64Chunked(bytes) {
    let binary = '';
    const step = 0x8000;
    for (let i = 0; i < bytes.length; i += step) {
      binary += String.fromCharCode(...bytes.subarray(i, i + step));
    }
    return btoa(binary);
  }
  function getEmbeddedV3EnvelopeOverhead(workId, expectedRevision) {
    const sample = JSON.stringify({
      instanceId: '00000000-0000-0000-0000-000000000000',
      method: 'exportEmbeddedV3',
      input: {
        scope: { runtimeId: 'sillytavern', workId: String(workId || '') },
        expectedRevision,
        purpose: 'private',
        base64: ''
      }
    });
    return new TextEncoder().encode(sample).length;
  }
  function getEmbeddedV3UnsavedReason(card, wsDraft) {
    if (pendingInput?.card === card) {
      return '当前有待保存的输入改动，请先保存后再另存 v3 原格式 PNG（未自动保存或降级导出）。';
    }
    if (latestSave?.has?.(card)) {
      return '当前草稿正在保存中，请等待保存完成后再另存 v3 原格式 PNG（未自动保存或降级导出）。';
    }
    if (wsDraft?.conflict) {
      return '当前草稿存在版本冲突，请先处理冲突并保存后再另存 v3 原格式 PNG（未自动保存或降级导出）。';
    }
    if (wsDraft?.saveError) {
      return '当前草稿上次保存失败，请先重新保存后再另存 v3 原格式 PNG（未自动保存或降级导出）。';
    }
    if (wsDraft?.dirty) {
      return '当前存在未保存修改，请先保存后再另存 v3 原格式 PNG（未自动保存或降级导出）。';
    }
    if (wsDraft && 'view' in wsDraft && wsDraft.view !== card) {
      return '当前显示的作品视图已过期，请先重新读取后再另存 v3 原格式 PNG（未自动保存或降级导出）。';
    }
    return '';
  }
  function pickEmbeddedV3SourcePng({ maxBase64AndOverhead = MAX_CARD_IMPORT_REQUEST_BYTES, overheadBytes = 0 } = {}) {
    if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
      return Promise.resolve(null);
    }
    return new Promise((resolve, reject) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.png,image/png';
      let settled = false;
      const done = (val) => {
        if (settled) return;
        settled = true;
        resolve(val);
      };
      const fail = (err) => {
        if (settled) return;
        settled = true;
        reject(err);
      };
      input.addEventListener?.('cancel', () => done(null));
      input.addEventListener?.('change', async () => {
        const file = input.files?.[0];
        if (!file) { done(null); return; }
        const declaredSize = Number(file.size);
        if (Number.isFinite(declaredSize) && declaredSize > 0) {
          const estBase64 = Math.ceil(declaredSize / 3) * 4;
          if (estBase64 + overheadBytes > maxBase64AndOverhead) {
            const err = new Error('所选原 v3 PNG 体积超过 96 MiB 请求上限，未读取或发送。草稿已保留，未改导其他格式。');
            err.code = 'CARD_IMPORT_SIZE';
            fail(err);
            return;
          }
        }
        try {
          const buf = await file.arrayBuffer();
          const bytes = new Uint8Array(buf);
          if (!bytes.length) { done(null); return; }
          const estBase64 = Math.ceil(bytes.length / 3) * 4;
          if (estBase64 + overheadBytes > maxBase64AndOverhead) {
            const err = new Error('所选原 v3 PNG 体积超过 96 MiB 请求上限，未发送。草稿已保留，未改导其他格式。');
            err.code = 'CARD_IMPORT_SIZE';
            fail(err);
            return;
          }
          done(bytesToBase64Chunked(bytes));
        } catch (err) {
          fail(err);
        }
      });
      input.click?.();
    });
  }
  async function exportEmbeddedV3Png(card) {
    if (!card || !card.id) return null;
    state.wsEmbeddedExportByCard ||= {};
    const expectedCardId = card.id;
    const expectedWorkId = card.workId;
    const reqSeq = (embeddedV3ReqSeqByCard.get(expectedCardId) || 0) + 1;
    embeddedV3ReqSeqByCard.set(expectedCardId, reqSeq);
    const isCurrentReq = () => embeddedV3ReqSeqByCard.get(expectedCardId) === reqSeq;
    const slot = (state.wsEmbeddedExportByCard[expectedCardId] = { status: 'busy', code: '', message: '请选择当初导入的原 v3 PNG 文件（仅本次内存读取）…' });
    if (card.runtimeId !== 'sillytavern' || !expectedWorkId || card.projectId || card.draftOnly) {
      slot.status = 'error';
      slot.code = 'WORKSHOP_EXPORT_FORMAT';
      slot.message = EMBEDDED_V3_EXPORT_ERROR_MESSAGES.WORKSHOP_EXPORT_FORMAT;
      showToast(slot.message);
      return null;
    }
    const initialDraft = host.workshop?.[expectedCardId];
    const initialCardObj = initialDraft?.card;
    const expectedView = card;
    const expectedWorkspaceId = card.workspaceId ?? initialDraft?.workspaceId ?? initialDraft?.scope?.workspaceId ?? '';
    const expectedSourceRevision = initialDraft?.sourceRevision;
    const expectedGeneration = initialDraft?.generation;
    const expectedRevision = Number(initialDraft?.revision);
    if (!Number.isInteger(expectedRevision) || expectedRevision < 0) {
      slot.status = 'error';
      slot.code = 'WORKSHOP_COPY_STALE';
      slot.message = '当前没有可另存的已保存草稿版本，请先重新读取并保存后再试（未自动改导标准 PNG/JSON）。';
      showToast(slot.message);
      return null;
    }
    const unsavedBefore = getEmbeddedV3UnsavedReason(card, initialDraft);
    if (unsavedBefore) {
      slot.status = 'error';
      slot.code = (initialDraft?.conflict || (initialDraft && 'view' in initialDraft && initialDraft.view !== card)) ? 'WORKSHOP_COPY_STALE' : 'WORKSHOP_EMBEDDED_EDIT';
      slot.message = unsavedBefore;
      showToast(slot.message);
      return null;
    }
    const checkNotStale = () => {
      if (!isCurrentReq()) return { ok: false, staleReq: true };
      if (state.wsCardId && state.wsCardId !== expectedCardId) {
        return { ok: false, code: 'WORKSHOP_COPY_STALE', message: EMBEDDED_V3_EXPORT_ERROR_MESSAGES.WORKSHOP_COPY_STALE };
      }
      const draftNow = host.workshop?.[expectedCardId];
      const unsavedNow = getEmbeddedV3UnsavedReason(expectedView, draftNow);
      if (unsavedNow) {
        return { ok: false, code: draftNow?.conflict ? 'WORKSHOP_COPY_STALE' : 'WORKSHOP_EMBEDDED_EDIT', message: unsavedNow };
      }
      const workspaceNow = expectedView.workspaceId ?? draftNow?.workspaceId ?? draftNow?.scope?.workspaceId ?? '';
      const revNow = Number(draftNow?.revision);
      if (
        draftNow !== initialDraft
        || draftNow?.card !== initialCardObj
        || ('view' in (draftNow || {}) && draftNow.view !== expectedView)
        || workspaceNow !== expectedWorkspaceId
        || expectedView.runtimeId !== 'sillytavern'
        || expectedView.workId !== expectedWorkId
        || !Number.isInteger(revNow)
        || revNow !== expectedRevision
        || draftNow?.sourceRevision !== expectedSourceRevision
        || draftNow?.generation !== expectedGeneration
      ) {
        return { ok: false, code: 'WORKSHOP_COPY_STALE', message: EMBEDDED_V3_EXPORT_ERROR_MESSAGES.WORKSHOP_COPY_STALE };
      }
      return { ok: true };
    };
    const draftData = initialDraft?.card?.data || card?.data || {};
    const hasDisabledOpenings = Boolean(
      draftData?.extensions?.embedded_character?.disabledOpenings
      || draftData?.extensions?.disabledOpenings
      || draftData?.disabled_openings
    );
    if (hasDisabledOpenings) {
      slot.status = 'error';
      slot.code = 'WORKSHOP_EXPORT_FORMAT';
      slot.message = '开场已被禁用，无法另存 v3 原格式 PNG（未自动改导标准 PNG/JSON）。';
      showToast(slot.message);
      return null;
    }
    if (typeof draftData.first_mes === 'string' && draftData.first_mes.trim() === '') {
      slot.status = 'error';
      slot.code = 'WORKSHOP_EXPORT_FORMAT';
      slot.message = '默认开场正文为空，已阻止另存 v3 原格式 PNG（未自动改导标准 PNG/JSON）。';
      showToast(slot.message);
      return null;
    }
    const overheadBytes = getEmbeddedV3EnvelopeOverhead(expectedWorkId, expectedRevision);
    let sourceBase64;
    try {
      sourceBase64 = await pickEmbeddedV3SourcePng({ maxBase64AndOverhead: MAX_CARD_IMPORT_REQUEST_BYTES, overheadBytes });
    } catch (error) {
      if (!isCurrentReq()) return null;
      const code = String(error?.code || 'ST_IMPORT_SOURCE');
      slot.status = 'error';
      slot.code = code;
      slot.message = code === 'CARD_IMPORT_SIZE'
        ? (error?.message || '所选原 v3 PNG 体积超过 96 MiB 请求上限，未发送。草稿已保留。')
        : EMBEDDED_V3_EXPORT_ERROR_MESSAGES.ST_IMPORT_SOURCE;
      showToast(slot.message);
      return null;
    }
    if (!isCurrentReq()) return null;
    if (!sourceBase64) {
      slot.status = 'idle';
      slot.code = '';
      slot.message = '';
      return null;
    }
    if (sourceBase64.length + overheadBytes > MAX_CARD_IMPORT_REQUEST_BYTES) {
      sourceBase64 = '';
      slot.status = 'error';
      slot.code = 'CARD_IMPORT_SIZE';
      slot.message = '所选原 v3 PNG 编码后超过 96 MiB 请求上限，未发送。草稿已保留，未改导其他格式。';
      showToast(slot.message);
      return null;
    }
    const preCheck = checkNotStale();
    if (!preCheck.ok) {
      sourceBase64 = '';
      if (!preCheck.staleReq) {
        slot.status = 'error';
        slot.code = preCheck.code;
        slot.message = preCheck.message;
        showToast(slot.message);
      }
      return null;
    }
    slot.message = '正在核对并私人另存 v3 原格式 PNG…';
    let receipt;
    try {
      receipt = unwrap(await api.cardImport('exportEmbeddedV3', {
        scope: { runtimeId: 'sillytavern', workId: expectedWorkId },
        expectedRevision,
        purpose: 'private',
        base64: sourceBase64
      }));
    } catch (error) {
      if (!isCurrentReq()) return null;
      const code = String(error?.code || 'EXPORT_ERROR');
      slot.status = 'error';
      slot.code = code;
      slot.message = EMBEDDED_V3_EXPORT_ERROR_MESSAGES[code] || error?.message || `v3 原格式另存失败（${code}）。草稿已保留，未改导其他格式。`;
      showToast(slot.message);
      return null;
    } finally {
      sourceBase64 = '';
    }
    const postCheck = checkNotStale();
    if (
      !postCheck.ok
      || !receipt
      || receipt.format !== 'embedded-v3-png'
      || !Number.isInteger(receipt.revision)
      || receipt.revision !== expectedRevision
      || typeof receipt.base64 !== 'string'
      || receipt.base64.length === 0
    ) {
      if (isCurrentReq() && !postCheck.staleReq) {
        slot.status = 'error';
        slot.code = postCheck.ok ? 'WORKSHOP_COPY_STALE' : postCheck.code;
        slot.message = postCheck.ok
          ? '导出回执与当前作品、格式或修订不一致（或内容为空），已取消下载且未改导其他格式。'
          : postCheck.message;
        showToast(slot.message);
      }
      return null;
    }
    const bytes = Uint8Array.from(atob(receipt.base64), (character) => character.charCodeAt(0));
    const safeName = String(card.title || expectedWorkId || 'card').replace(/[\\/:*?"<>|]/g, '_');
    let result;
    try {
      result = await saveExportBlob(new Blob([bytes], { type: 'image/png' }), `${safeName}.embedded-v3.png`, 'image/png');
    } catch (error) {
      if (!isCurrentReq()) return null;
      slot.status = 'error';
      slot.code = String(error?.code || 'WRITE_FAILED');
      slot.message = error?.message || 'v3 原格式 PNG 写入失败，草稿已保留，可重试。';
      showToast(slot.message);
      return null;
    }
    if (!isCurrentReq()) return null;
    if (result?.status === 'saved') {
      slot.status = 'saved';
      slot.code = '';
      slot.message = `已发起私人另存《${card.title || expectedWorkId}》v3 原格式 PNG（第 ${receipt.revision} 版，不覆盖原卡与旧存档）。`;
      showToast(slot.message);
    } else if (result?.status === 'cancelled') {
      slot.status = 'idle';
      slot.code = '';
      slot.message = '已取消私人另存。';
      showToast(slot.message);
    } else {
      slot.status = 'error';
      slot.code = 'SAVE_FAILED';
      slot.message = 'v3 原格式 PNG 写入失败，草稿已保留。';
      showToast(slot.message);
    }
    return receipt;
  }
  async function beforeRoute(route) {
    const id = route.params?.cardId || state.wsCardId || state.activeCardId;
    if (route.name === 'play-room') {
      if (id !== state.sandboxTrialCardId) {
        await openCard(state.cards.find(card => card.id === id), route.params?.open);
        if (state.activeCardId === id && state.lastPlayCardId !== id) {
          state.lastPlayCardId = id;
          saveLocalPrefs();
        }
      }
      return;
    }
    if (route.name === 'plugin-detail') {
      await refreshLocalPluginExecution({ silent: true }).catch(() => {});
      return;
    }
    const card = getCard(id);
    if (route.name === 'card-memory' && card) await refreshMemory(card);
    if (route.name === 'card-detail' && card && card.sessionId) {
      await Promise.all([
        refreshSessions(card).catch(() => {}),
        refreshMemory(card).catch(() => {})
      ]);
    }
    if (['workshop-card', 'workshop-sub', 'workshop-agent'].includes(route.name)) {
      if (card?.systemId === 'coop' || card?.protocol === 'lw-work/v1') return;
      if (card && isEligibleEditChatCard(card).eligible) {
        await enterWorkshopEditChats(card).catch(() => {});
      }
      if (route.name === 'workshop-agent') {
        syncMobileEditChatPermMode(card);
        return;
      }
      if (route.name === 'workshop-sub' && route.params?.sub === 'worldbook' && isRegisteredStCard(card)) {
        syncMobileEditChatPermMode(card);
        await loadStWorldbookPage(card, { offset: state.stWbPages?.[card.id]?.offset ?? 0 });
        return;
      }
      if (route.name === 'workshop-card' && isRegisteredStCard(card)) {
        syncMobileEditChatPermMode(card);
        if (!host.workshop[card.id]) {
          state.wsAutoSaveLabel = '正在同步作品概览…';
          render();
          await loadWorkshop(card).catch(() => {
            state.wsAutoSaveLabel = '按需载入（点击「重新读取」同步）';
          });
          if (host.workshop[card.id]) {
            state.wsAutoSaveLabel = `草稿 r${host.workshop[card.id].revision}`;
          }
          await milestones(card).catch(() => {});
        }
        return;
      }
      await loadWorkshop(card);
      syncMobileEditChatPermMode(card);
      if (route.params?.sub === 'versions') await milestones(card);
    }
    if (['card-saves', 'save-branches'].includes(route.name)) await refreshSessions(card);
    if (route.name === 'plugin-detail' && route.params?.plgId === 'plg-dsh-context') {
      const active = activeCard();
      const ctxScope = active ? contextInsightScope(active) : null;
      const [sessionData, sevenDay] = await Promise.all([
        ctxScope && api.contextInsight?.readSession ? api.contextInsight.readSession(ctxScope).catch(() => null) : Promise.resolve(null),
        api.contextInsight?.readSevenDay ? api.contextInsight.readSevenDay({}).catch(() => null) : Promise.resolve(null)
      ]);
      state.contextInsightSnapshot = { session: contextMeterSession(sessionData), sevenDay, scopeKind: 'play' };
    }
    if (route.name === 'ws-skill-task' && card) {
      const sc = scope(card);
      const bag = (state.wsSkillTasks ||= {})[card.id] ||= {};
      const [briefRes, goalRes, issuesRes] = await Promise.all([
        api.workshopSkills?.brief ? api.workshopSkills.brief({ scope: sc }).catch(() => null) : Promise.resolve(null),
        api.workshopSkills?.goalStatus ? api.workshopSkills.goalStatus({ scope: sc }).catch(() => null) : Promise.resolve(null),
        api.workshopSkills?.playIssues ? api.workshopSkills.playIssues({ scope: sc }).catch(() => null) : Promise.resolve(null)
      ]);
      const briefPayload = unwrapOptional(briefRes);
      if (briefPayload) {
        const pend = Array.isArray(briefPayload.pending) ? briefPayload.pending[0] : null;
        bag.grill = {
          ...(pend && pend.interactionId === bag.grill?.interactionId ? bag.grill : { stepIdx: 0, answers: {} }),
          constraints: Array.isArray(briefPayload.constraints) ? briefPayload.constraints : [],
          interactionId: pend?.interactionId || null,
          questions: Array.isArray(pend?.questions) ? pend.questions : []
        };
      }
      const goalPayload = unwrapOptional(goalRes);
      if (goalPayload?.goalId) bag.goal = goalPayload;
      const issuesPayload = unwrapOptional(issuesRes);
      if (issuesPayload && Array.isArray(issuesPayload.issues)) {
        const sameTrial = !issuesPayload.stale && bag.play?.revision === issuesPayload.revision &&
          bag.play?.mode === issuesPayload.mode && bag.play?.issues?.length === issuesPayload.issues.length &&
          issuesPayload.issues.every((issue, i) => issue.issueId === bag.play.issues[i].issueId);
        bag.play = issuesPayload.revision == null && issuesPayload.issues.length === 0 ? null : {
          mode: issuesPayload.mode || 'unknown',
          rounds: sameTrial ? bag.play.rounds : [],
          issues: issuesPayload.issues,
          revision: issuesPayload.revision ?? null,
          stale: Boolean(issuesPayload.stale)
        };
      }
    }
    if (route.name === 'tts-voices' && api.mediaPlugins?.preview) {
      state.ttsVoiceCatalog = { status: 'loading', provider: state.tts.provider || '', source: '', voices: [], query: '', error: '' };
      try {
        const res = unwrap(await api.mediaPlugins.preview({ kind: 'tts', action: 'listVoices' }));
        state.ttsVoiceCatalog = {
          status: 'ready',
          provider: res?.provider || state.tts.provider || '',
          source: res?.source || 'configured',
          voices: Array.isArray(res?.voices) ? res.voices : [],
          query: '',
          error: ''
        };
      } catch (err) {
        state.ttsVoiceCatalog = { status: 'error', provider: state.tts.provider || '', source: '', voices: [], query: '', error: err?.message || '无法拉取音色目录' };
      }
    }
  }
  function afterRender(root) {
    const card = activeCard(), snapshot = card && host.snapshots[card.id];
    if (!state.routeStack.length && (state.tab === 'play' || state.tab === 'workshop')) {
      const listHost = root.querySelector('.qq-list, .qidian-grid');
      if (listHost) {
        lazyCoverLoader.observeContainer(listHost, {
          selector: '.qq-row[data-card-id], .qidian-card[data-card-id]',
          getCardById: id => state.cards.find(item => item.id === id) || null,
          root: root.querySelector('.m-scroll') || null,
          rootMargin: '200px 0px',
          fallbackBatchSize: 12
        });
      }
    }
    const grantPanels = '#m-st-mvu-grant-panel, #m-st-roll-pool-grant-panel, #m-st-script-grant-panel';
    if (root.querySelector(grantPanels) && card?.runtimeId === 'sillytavern') {
      const key = `sillytavern::${card.workId}`;
      const cardCaps = card.cardCapabilities || normalizeCardCapabilities(snapshot?.cardCapabilities);
      const tasks = [];
      if (root.querySelector('#m-st-mvu-grant-panel')) {
        const cur = state.stMvuGrantByWork?.[key];
        if (!cur?.loaded && !cur?.loading) tasks.push(() => ensureStMvuGrantLoaded(card, { silentRender: true }));
      }
      if (root.querySelector('#m-st-roll-pool-grant-panel')) {
        const cur = state.stRollPoolGrantByWork?.[key];
        const needRpRead = !cardCaps || !canUseRollPoolProjection(cardCaps, snapshot);
        if (needRpRead && !cur?.loaded && !cur?.loading) tasks.push(() => ensureStRollPoolGrantLoaded(card, { silentRender: true }));
      }
      if (root.querySelector('#m-st-script-grant-panel') && host.stScriptUpdater === true) {
        const cur = state.stScriptGrantByWork?.[key];
        const scUnsupported = Boolean(cardCaps && cardCaps.states?.['script.events'] === 'unsupported' && cardCaps.states?.generateRaw === 'unsupported');
        if (!scUnsupported && !cur?.loaded && !cur?.loading) tasks.push(() => ensureStScriptGrantsLoaded(card, { silentRender: true }));
      }
      if (tasks.length) {
        queueMicrotask(() => {
          void Promise.all(tasks.map(fn => fn().catch(() => null))).then(() => {
            // A late settings read must not redraw the play room after navigation.
            if (root.querySelector(grantPanels)?.dataset.workId !== (card.workId || card.id)) return;
            renderPreservingCardSecurityDetails();
          });
        });
      }
    }
    if (mountedStream && !mountedStream.isConnected) {
      mountedStream = undefined; mountedStructure = undefined;
      panelUpdates = panelUpdates.then(async () => { await panelVirtualizer.reset(); await unmountStageAppEntries({ clearHost: false }); await panelLifecycle.unmountPanels({ closeHelpers: true }); declarativePanels.destroyAll(); passivePanelGeneration += 1; passiveDeclarativePanelCtrl.unmount(); mountedOriginalUi = undefined; mountedAtTemplates = undefined; }).catch(report);
    }
    const mountSessionId = String(snapshot?.sessionId || card?.sessionId || '');
    const classifyDiagCategory = (code, err) => {
      const explicit = err?.category;
      if (explicit === 'user-denied' || explicit === 'host-blocked' || explicit === 'dependency-unavailable' || explicit === 'read-failed' || explicit === 'stale') {
        return explicit;
      }
      if (/^CUSTOM_UI_CAPABILITY_STALE$/i.test(code)) {
        return 'stale';
      }
      if (/^(?:ST_AUTHOR_PANEL_AUTHORIZATION_REQUIRED|CUSTOM_UI_CAPABILITY_DENIED|USER_DENIED|CARD_CAPABILITY_DENIED)$/i.test(code)) {
        return 'user-denied';
      }
      if (/^(?:ST_AUTHOR_DOM_DENIED|ST_AUTHOR_PANEL_NETWORK_DENIED|ST_PANEL_REMOTE_BLOCKED|ST_PANEL_REMOTE_DOCUMENT|ST_PANEL_LOCAL_COMPOSER|ST_PANEL_DYNAMIC_CODE|ST_PANEL_DYNAMIC_CODE_BLOCKED|STRICT_SANDBOX_BLOCKED|HOST_BLOCKED)$/i.test(code)) {
        return 'host-blocked';
      }
      if (/^(?:ST_TEMPLATE_LOCAL_ONLY|ORIGINAL_UI_MISSING_FIELDS|ORIGINAL_UI_RESOURCES_SKIPPED|ORIGINAL_UI_API_UNSUPPORTED|ORIGINAL_UI_RESOURCE_UNAVAILABLE|ST_PANEL_RESOURCE_UNAVAILABLE|DEPENDENCY_UNAVAILABLE)$/i.test(code)) {
        return 'dependency-unavailable';
      }
      return 'read-failed';
    };
    const aggregateDiagEntry = (baseEntry, byFloor) => {
      const floorKeys = Object.keys(byFloor);
      const messageIds = floorKeys.filter(Boolean);
      const mergedItems = [];
      let latestSummary = baseEntry.summary || '';
      for (const fk of floorKeys) {
        const detail = byFloor[fk];
        if (!detail) continue;
        if (detail.summary) latestSummary = detail.summary;
        if (Array.isArray(detail.items)) {
          for (const it of detail.items) {
            if (!mergedItems.includes(it) && mergedItems.length < 24) mergedItems.push(it);
          }
        }
      }
      return {
        ...baseEntry,
        byFloor,
        messageId: messageIds.at(-1) || '',
        messageIds,
        floorCount: Math.max(1, floorKeys.length),
        summary: latestSummary,
        items: mergedItems.slice(0, 24)
      };
    };
    const handleCardDiagnostic = (targetCard, err, boundSessionId = '') => {
      if (!targetCard || !err) return;
      const code = String(err.code || err.type || 'PANEL_DIAG');
      const category = classifyDiagCategory(code, err);
      const sessionId = String(err.sessionId || boundSessionId || targetCard.sessionId || host.snapshots?.[targetCard.id]?.sessionId || '');
      const messageId = String(err.messageId || '');
      const sourceId = String(err.templateId ?? err.sourceEntryId ?? err.source ?? '');
      const key = [sessionId, sourceId, ...(err.phase ? [err.phase] : []), code, category].join('::');
      const list = Array.isArray(state.playCardDiagnostics?.[targetCard.id]) ? [...state.playCardDiagnostics[targetCard.id]] : [];
      const idx = list.findIndex(row => row.key === key);
      if (Array.isArray(err.items) && err.items.length === 0) {
        if (idx >= 0) {
          const prev = list[idx];
          if (messageId && prev?.byFloor && typeof prev.byFloor === 'object') {
            const nextByFloor = { ...prev.byFloor };
            delete nextByFloor[messageId];
            if (Object.keys(nextByFloor).length > 0) {
              list[idx] = aggregateDiagEntry(prev, nextByFloor);
            } else {
              list.splice(idx, 1);
            }
          } else {
            list.splice(idx, 1);
          }
        }
        state.playCardDiagnostics = { ...(state.playCardDiagnostics || {}), [targetCard.id]: list };
        if (targetCard.id === card?.id && typeof markFooter === 'function') markFooter();
        return;
      }
      const title = String(err.title || err.source || '卡内界面').trim();
      const summary = String(err.summary || err.message || code).trim();
      const items = Array.isArray(err.items)
        ? err.items.map(x => (typeof x === 'string' ? x : [x?.kind, x?.url || x?.label || x?.path].filter(Boolean).join(' · '))).filter(Boolean)
        : (Array.isArray(err.missing) ? err.missing.map(String) : []);
      const prev = idx >= 0 ? list[idx] : null;
      const nextByFloor = prev?.byFloor && typeof prev.byFloor === 'object' ? { ...prev.byFloor } : {};
      nextByFloor[messageId] = { items: items.slice(0, 24), summary };
      const entry = aggregateDiagEntry({
        key,
        code,
        category,
        phase: err.phase,
        severity: err.severity === 'info' ? 'info' : 'error',
        title,
        summary,
        ...(err.resource && typeof err.resource === 'object' ? { resource: err.resource } : {})
      }, nextByFloor);
      if (idx >= 0) list[idx] = entry;
      else {
        list.push(entry);
        if (list.length > 24) list.shift();
      }
      state.playCardDiagnostics = { ...(state.playCardDiagnostics || {}), [targetCard.id]: list };
      if (targetCard.id === card?.id && typeof markFooter === 'function') markFooter();
      if (err.severity === 'info' || err.phase || code.startsWith('ST_STAGE_')) return;
      if (err.resource || err.resources?.length || /^(?:ST_AUTHOR_PANEL_AUTHORIZATION_REQUIRED|ST_AUTHOR_DOM_DENIED|ST_TEMPLATE_LOCAL_ONLY|ORIGINAL_UI_MISSING_FIELDS|ORIGINAL_UI_RESOURCES_SKIPPED|ORIGINAL_UI_SCRIPT|ORIGINAL_UI_API_UNSUPPORTED|ST_AUTHOR_PANEL_NETWORK_DENIED|ORIGINAL_UI_RESOURCE_|CUSTOM_UI_ORIGINAL_RESOURCE_|ST_PANEL_RESOURCE_|ST_PANEL_DYNAMIC_CODE|ST_PANEL_LOCAL_COMPOSER|ST_PANEL_REMOTE_DOCUMENT|ST_PANEL_REMOTE_BLOCKED|CUSTOM_UI_CAPABILITY_DENIED|CUSTOM_UI_CAPABILITY_STALE)$/.test(code)) return;
      report(err);
    };
    const footerRoot = root.querySelector('#m-story-scroll');
    const trial = card && host.trial?.card === card ? host.trial : null;
    const enhancedOn = !card ? false
      : trial ? !trial.closing && trial.permission?.grants?.card_iframe === true
      : state.cardSafetyById[card.id]?.enhancedUi !== false;
    const sessionTemplate = snapshot?.stShellState?.compiled?.sessionTemplate;
    const footerDisplaySource = sessionTemplate?.displaySource;
    const isMainModelFooter = footerDisplaySource === 'main-model-snapshot/v1';
    const hasForbiddenMainModelField = Boolean(
      isMainModelFooter && (
        Object.hasOwn(sessionTemplate, 'rootFields')
        || Object.hasOwn(sessionTemplate, 'characterBinding')
        || Object.hasOwn(sessionTemplate, 'boundDocument')
      )
    );
    const mainModelGrantsOk = Boolean(
      snapshot?.cardCapabilities?.defaultSandbox === true
      && snapshot?.cardCapabilities?.states?.card_iframe === 'allowed'
      && snapshot?.cardCapabilities?.states?.panel_dynamic_code === 'allowed'
    );
    const footerAllowedBySource = footerDisplaySource === undefined
      ? true
      : isMainModelFooter
        ? (mainModelGrantsOk && !hasForbiddenMainModelField)
        : false;
    const sameMountedSessionTemplate = (mounted, current) => {
      if (!sameTemplateSource(mounted, current)) return false;
      const a = mounted?.stShellState?.compiled?.sessionTemplate;
      const b = current?.stShellState?.compiled?.sessionTemplate;
      if (!a || !b) return false;
      for (const k of ['displaySource', 'id', 'title', 'html', 'css', 'script', 'placement', 'order']) {
        if (a[k] !== b[k]) return false;
      }
      return true;
    };
    const showFooter = Boolean(card && footerRoot && sessionTemplate && footerAllowedBySource && card.sessionId === snapshot.sessionId &&
      card.workId === snapshot.workId && enhancedOn && (trial || state.cardGrantsById?.[card.id]?.card_iframe !== false) &&
      state.routeStack.at(-1)?.name === 'play-room');
    const diagCategoryLabels = {
      'user-denied': '用户已拒绝部分卡内权限',
      'host-blocked': '严格模式或宿主策略已限制部分内容',
      'stale': '当前存档或授权状态已过期，请重新打开',
      'dependency-unavailable': '外部依赖暂不可用',
      'read-failed': '部分卡内界面读取或渲染失败'
    };
    const markFooter = () => {
      const control = root.querySelector('[data-action="open-play-more-sheet"]');
      if (!control) return;
      const cardDiags = Array.isArray(state.playCardDiagnostics?.[card?.id]) ? state.playCardDiagnostics[card.id] : [];
      const localOnlyNeeded = Boolean(card && showFooter && !isMainModelFooter && needsLocalTemplate(snapshot, cardDiags));
      const hasStickyDiag = cardDiags.some(d => d?.category === 'user-denied' || d?.category === 'host-blocked');
      const actionableDiag = Boolean(card && (hasStickyDiag || enhancedOn) && (cardDiags.some(d => d?.category && d?.severity !== 'info') || hasActionablePlayDiagnostics(snapshot, cardDiags)));
      const blocked = localOnlyNeeded || actionableDiag;
      control.classList.toggle('has-diag-dot', blocked);
      if (localOnlyNeeded) {
        control.setAttribute('aria-description', '底栏缺少外部资源，可在这里选择仅运行本地内容');
      } else if (actionableDiag) {
        const primary = cardDiags.find(d => d?.category === 'user-denied') || cardDiags.find(d => d?.category === 'host-blocked') || cardDiags.find(d => d?.severity !== 'info') || cardDiags[0];
        const catLabel = primary?.category ? diagCategoryLabels[primary.category] : '';
        const floorNote = Number(primary?.floorCount) > 1 ? `（涉及 ${primary.floorCount} 楼，已合并）` : '';
        if (catLabel) {
          const hint = primary.category === 'user-denied' || primary.category === 'host-blocked'
            ? '点此打开更多设置调整'
            : primary.category === 'stale'
              ? '请重新打开当前存档后再试'
              : '不影响阅读正文，点此查看详情';
          control.setAttribute('aria-description', `${catLabel}${floorNote}，${hint}`);
        } else {
          const first = summarizePlayDiagnostics(snapshot, cardDiags)[0];
          const desc = [first?.label, first?.actionHint].filter(Boolean).join(' ');
          control.setAttribute('aria-description', desc || '卡内界面存在受限或诊断项，点击查看说明');
        }
      } else {
        control.removeAttribute('aria-description');
      }
    };
    markFooter();
    void api.mountStSessionTemplate?.(showFooter ? {
      container: footerRoot, playSnapshot: snapshot, themeMode: document.documentElement.dataset.themeMode,
      remoteFeedback: 'diagnostic',
      authRevision, localOnly: isMainModelFooter ? false : localTemplates(snapshot),
      onDiagnostic: err => {
        if (activeCard() !== card || !sameMountedSessionTemplate(snapshot, host.snapshots[card.id])) return;
        handleCardDiagnostic(card, err, mountSessionId);
        if (err?.code === 'ST_TEMPLATE_LOCAL_ONLY') markFooter();
      },
      onLocalOnly: isMainModelFooter ? undefined : () => {
        const current = host.snapshots[card.id];
        if (activeCard() === card && (!trial || host.trial === trial && !trial.closing && !trial.changingGrant) &&
            sameMountedSessionTemplate(snapshot, current) && chooseLocalTemplates(current, true, showToast)) render();
      },
      onTemplateRefreshAvailable: ({ container: refreshContainer, revision, isCurrent, signal, reload }) => {
        const liveCheck = () => (
          !disposed
          && state.routeStack.at(-1)?.name === 'play-room'
          && activeCard() === card
          && sameMountedSessionTemplate(snapshot, host.snapshots[card.id])
          && (typeof isCurrent === 'function' ? Boolean(isCurrent()) : true)
        );
        if (!liveCheck()) return;
        mountTemplateRefreshOffer({
          container: refreshContainer,
          revision,
          isCurrent: liveCheck,
          signal,
          reload,
          buttonClass: 'm-pill-btn',
          onError: (err) => showToast(err?.message || '底栏重读失败，原草稿已保留')
        });
      },
      onFooterStateResult: ({ container: resultContainer, status, revision, omitted, isCurrent, signal }) => {
        const liveCheck = () => (
          !disposed
          && state.routeStack.at(-1)?.name === 'play-room'
          && activeCard() === card
          && sameMountedSessionTemplate(snapshot, host.snapshots[card.id])
          && (typeof isCurrent === 'function' ? Boolean(isCurrent()) : true)
        );
        mountFooterStateResultBanner({
          container: resultContainer,
          status,
          revision,
          omitted,
          isCurrent: liveCheck,
          signal,
          buttonClass: 'm-pill-btn'
        });
      }
    } : undefined).catch(report);
    if (!snapshot || !footerRoot) return;
    const themeMode = document.documentElement.dataset.themeMode;
    const stream = root.querySelector('.story-stream');
    if (!stream) return;
    if (snapshot.protocol === 'lw-work/v1') {
      const isStageV2 = isLwStageV2Snapshot(snapshot);
      const stagePlacement = isStageV2 ? resolveStagePlacement(snapshot) : 'none';
      if (isStageV2 && stagePlacement === 'stage' && !state.lwStageFallbackReading) {
        const hostParent = root.querySelector('#m-story-scroll')?.parentElement || root;
        let stageHost = hostParent.querySelector('#m-lw-stage-v2-host');
        if (!stageHost) {
          stageHost = document.createElement('div');
          stageHost.id = 'm-lw-stage-v2-host';
          stageHost.className = 'm-lw-stage-host';
          stageHost.innerHTML = `<div class="m-lw-stage-escape-bar" role="toolbar" aria-label="作品舞台系统控制"><strong class="m-lw-stage-title"></strong><span class="m-lw-stage-status" hidden></span><div class="m-lw-stage-escape-actions"><button type="button" class="m-pill-btn is-warning" data-stage-retry-chronicler data-action="msg-op" data-op="retry-chronicler" data-msg-id="" hidden>重跑场记</button><button type="button" class="m-pill-btn" data-action="lw-stage-open-input">输入</button><button type="button" class="m-pill-btn" data-action="lw-stage-toggle-reading">阅读</button><button type="button" class="m-pill-btn" data-action="lw-stage-back-works">返回</button></div></div><div class="m-lw-stage-slot" data-stage-iframe-slot></div>`;
          hostParent.appendChild(stageHost);
        }
        const titleEl = stageHost.querySelector('.m-lw-stage-title');
        if (titleEl) titleEl.textContent = snapshot.title || card.title || 'Living-World 舞台';
        const retryBtn = stageHost.querySelector('[data-stage-retry-chronicler]');
        if (retryBtn) {
          const chron = snapshot.lwChronicler;
          const targetMid = chron?.messageId || (card.messages || []).slice().reverse().find(m => m.role === 'assistant')?.id || '';
          const showRetry = Boolean(chron?.status === 'failed' && !state.isStreaming && targetMid);
          retryBtn.hidden = !showRetry;
          retryBtn.setAttribute('data-msg-id', targetMid);
        }
        void lwStageV2.sync({ snapshot, container: stageHost });
        syncMobileStageComposerMode();
        return;
      }
      if (!isStageV2 && lwStageV2.getState().mounted) void lwStageV2.unmount();
      syncMobileStageComposerMode();
      let button = stream.querySelector('[data-action="open-author-panel-sheet"]');
      if (!button) { button = document.createElement('button'); button.className = 'm-btn-secondary'; button.dataset.action = 'open-author-panel-sheet'; stream.prepend(button); }
      button.textContent = snapshot.lwUi?.title || snapshot.title || '打开作品面板';
      if (state.sheet?.type !== 'lw-live') return;
      const sheet = document.getElementById('m-bottom-sheet');
      const full = Boolean(state.sheet.full);
      sheet.hidden = false; sheet.classList.toggle('is-full', full); sheet.style.height = full ? 'calc(100% - env(safe-area-inset-top, 0px))' : '50%';
      if (isStageV2) {
        let slot = sheet.querySelector('[data-stage-iframe-slot]');
        if (!slot) {
          sheet.innerHTML = `<header class="m-sheet-head"><strong>${escapeHtml(snapshot.lwUi?.title || snapshot.title || '作品面板')}</strong><button class="m-pill-btn" data-action="lw-mobile-size">${full ? '半屏' : '全屏'}</button><button class="m-pill-btn" data-action="close-sheet">关闭</button></header><div class="m-lw-stage-slot" data-stage-iframe-slot></div>`;
          slot = sheet.querySelector('[data-stage-iframe-slot]');
        } else {
          const sizeBtn = sheet.querySelector('[data-action="lw-mobile-size"]');
          if (sizeBtn) sizeBtn.textContent = full ? '半屏' : '全屏';
        }
        void lwStageV2.sync({ snapshot, container: slot });
        return;
      }
      const url = snapshot.lwUi?.leaseEntryUrl || snapshot.lwUi?.entryUrl || snapshot.lwUi?.leaseSrcdocUrl || snapshot.lwUi?.srcdocUrl;
      const modeParam = themeMode === 'dark' ? 'dark' : 'light';
      if (iframe?.isConnected && iframe.parentElement === sheet && iframe.dataset.lwBaseUrl === url) {
        iframe.style.colorScheme = modeParam;
        try {
          iframe.contentWindow?.postMessage({ type: 'rph:theme-mode', themeMode: modeParam }, '*');
          iframe.contentWindow?.postMessage({
            type: 'lw:frame',
            frame: snapshot.lwFrame,
            uiRevision: snapshot.lwFrame?.uiRevision,
            workId: card.workId,
            sessionId: card.sessionId,
            openings: snapshot.openings,
            opening: snapshot.opening,
            hostTheme: modeParam,
            hostCapabilities: { immediateAction: true, llmAssist: true, ack: true }
          }, '*');
        } catch {}
        sheet.querySelector('[data-action="lw-mobile-size"]').textContent = full ? '半屏' : '全屏'; return;
      }
      sheet.innerHTML = `<header class="m-sheet-head"><strong>${escapeHtml(snapshot.lwUi?.title || '作品面板')}</strong><button class="m-pill-btn" data-action="lw-mobile-size">${full ? '半屏' : '全屏'}</button><button class="m-pill-btn" data-action="close-sheet">关闭</button></header>`;
      iframe = document.createElement('iframe'); iframe.className = 'm-lw-frame'; iframe.setAttribute('sandbox', 'allow-scripts allow-downloads');
      iframe.style.colorScheme = modeParam;
      if (!url) { sheet.append('未返回作品面板入口'); return; }
      iframe.dataset.lwBaseUrl = url;
      iframe.onload = () => {
        const curMode = document.documentElement.dataset.themeMode === 'dark' ? 'dark' : 'light';
        iframe.style.colorScheme = curMode;
        try { iframe.contentWindow?.postMessage({ type: 'rph:theme-mode', themeMode: curMode }, '*'); } catch {}
      };
      iframe.src = `${url}${url.includes('?') ? '&' : '?'}themeMode=${modeParam}`; sheet.appendChild(iframe); return;
    }
    const isAt = card.runtimeId === 'agent-tavern';
    const persona = isAt && state.userPersonas.find(row => row.id === state.activePersonaId);
    const canMount = () => trial ? host.trial === trial && !trial.closing && trial.permission?.grants?.card_iframe === true :
      state.cardSafetyById[card.id]?.enhancedUi !== false && (!isAt || !snapshot.cardUiIdentity || state.cardGrantsById?.[card.id]?.card_iframe === true);
    const allowFrames = canMount();
    const localOnly = isAt && localTemplates(snapshot);
    const openingOwner = isAt && allowFrames ? openingDisplayTemplate(snapshot) : undefined;
    const paintAtProseSync = (templatesHandle = null) => {
      if (!isAt || snapshot.stShellState?.displayOnly) return new Map();
      const project = atDisplay.begin({ snapshot, cardTitle: card.title, userName: persona?.name || '你',
        persona: persona?.desc || '', authRevision });
      const results = new Map();
      for (const article of stream.querySelectorAll('.story-msg:not(.is-user)')) {
        const index = Number(article.dataset.floor) - 1;
        const message = card.messages[index], row = snapshot.messages[index];
        if (!row || !message || message.id !== article.dataset.msgId || row.role === 'user') continue;
        const container = article.querySelector('.story-prose');
        if (!container) continue;
        let view;
        try { view = project(row, index); }
        catch (error) {
          container.textContent = `显示处理异常：${error.message}`;
          paintedProse.delete(container);
          continue;
        }
        const hasPanels = Boolean(view.authorPanels?.length);
        const hasHtml = Boolean(view.staticHtml && view.html);
        // Preserve already-verified inline paragraph media blocks on pure native AT floors
        // regardless of allowFrames (no author script is started).
        if (!hasPanels && !hasHtml
          && container.dataset?.mediaLayoutMode === 'blocks'
          && message?.mediaLayout?.displayRevision
          && container.dataset.displayRevision === message.mediaLayout.displayRevision
          && container.querySelector?.('.m-story-block-media')) {
          paintedProse.set(container, view);
          results.set(article, { message, row, view, container });
          continue;
        }
        // No grant is required to read the safely projected text. Never substitute
        // the saved source when interactive content is disabled.
        if (!allowFrames) {
          container.textContent = view.text;
          paintedProse.delete(container);
          continue;
        }
        if (index === 0 && openingOwner && !hasPanels && templatesHandle?.hasMountedTemplate?.(openingOwner)) {
          container.replaceChildren();
          paintedProse.delete(container);
          continue;
        }
        // Give static HTML and the author guest separate slots. Hibernating one
        // must not remove its sibling or replace the narrative with a marker.
        const missingTextSlot = Boolean(!hasHtml && view.text && !container.querySelector(':scope > [data-at-text]'));
        if (paintedProse.get(container) !== view || missingTextSlot) {
          if (!paintedProse.has(container)) container.replaceChildren();
          for (const [kind, wanted] of [['text', !hasHtml && view.text], ['html', hasHtml], ['panel', hasPanels]]) {
            let slot = container.querySelector(`:scope > [data-at-${kind}]`);
            if (!wanted) { slot?.remove(); continue; }
            if (!slot) {
              slot = document.createElement('div');
              slot.setAttribute(`data-at-${kind}`, '');
              if (kind === 'panel') container.append(slot); else container.prepend(slot);
            }
            if (kind === 'text') slot.innerHTML = renderMobileMarkdown(view.text);
          }
          paintedProse.set(container, view);
        }
        if (hasPanels || hasHtml) results.set(article, { index, message, row, view, container });
      }
      return results;
    };
    // Paint safe AT prose synchronously so new floors (e.g. trial submit) never stay blank
    // while async panel teardown/mount/helper sync is pending or a signature matches.
    if (isAt) paintAtProseSync(stream === mountedStream ? mountedAtTemplates : null);
    // Expanded floors are a new view even when the host snapshot did not change.
    // A fresh snapshot may also contain a same-length edit at the same revision.
    const signature = JSON.stringify([isAt ? [atSnapshotVersion, state.playVisibleFloorLimitByCard?.[card.id],
      card.title, persona?.name, persona?.desc] : snapshot, themeMode, authRevision, allowFrames, localOnly, stPanelRemountEpoch, stStageRemountEpoch]);
    if (stream === mountedStream && signature === mountedSignature) {
      const currentPassiveKey = getPassiveMountKey(card);
      if (!isAt && mountedPassiveKey !== currentPassiveKey) {
        try {
          syncMobilePassiveDeclarativePanel(stream, card, snapshot, { requestGeneration: passivePanelGeneration });
        } catch (passiveErr) {
          passiveDeclarativePanelCtrl.unmount();
          report(passiveErr);
        }
        mountedPassiveKey = currentPassiveKey;
      }
      return;
    }
    const allowsStageSend = snap => {
      if (trial) return host.trial === trial && !trial.closing && trial.permission?.grants?.auto_send_message === true;
      const cardDecision = snap?.cardCapabilities?.states?.auto_send_message;
      if (cardDecision === 'denied') return false;
      if (cardDecision === 'allowed') return true;
      return state.stCompatAutoSend === true;
    };
    const stageSendAllowed = allowsStageSend(snapshot);
    const structure = buildPlayPanelStructureSignature(snapshot, {
      cardId: card.id,
      sessionId: card.sessionId,
      authRevision,
      allowFrames,
      openingOwner,
      stageSendAllowed
    });
    const structureChanged = stream !== mountedStream || structure !== mountedStructure;
    mountedStructure = structure;
    mountedStream = stream; mountedSignature = signature;
    if (!isAt) atDisplay.clear();
    const dispatch = createAtPanelDispatch({ mounted: snapshot, document, service: trial ? trialPermissions.readOnly : api.cardUi, notify: showToast,
      current: () => !disposed && activeCard() === card && card.sessionId === snapshot.sessionId &&
        canMount() && state.routeStack.at(-1)?.name === 'play-room'
        ? host.snapshots[card.id] : null,
      publishGrants: grants => applyCardGrants(card, grants),
      action: input => api.play.action(input).then(unwrap),
      apply(next) {
        const filledDraft = Boolean(
          next?.commandReceipt &&
          !next.commandReceipt.adoptedOpening &&
          next.commandReceipt.generated === false &&
          next.commandReceipt.appended === false &&
          Number(next.revision) === Number(snapshot?.revision) &&
          document.getElementById('m-play-input')?.value
        );
        applySnapshot(card, next);
        if (filledDraft) notifyPanelDraftFilled();
        if (snapshot.revision !== next.revision) render();
      }
    });
    const scrollRoot = root.querySelector('#m-story-scroll');
    const passiveRequestGen = passivePanelGeneration;
    panelUpdates = panelUpdates.then(async () => {
      if (structureChanged) {
        await panelVirtualizer.reset();
        await unmountStageAppEntries({ clearHost: false });
        await panelLifecycle.unmountPanels({ closeHelpers: !allowFrames || !isAt });
        mountedOriginalUi = undefined;
        mountedAtTemplates = undefined;
      }
      if (disposed || !stream.isConnected || stream !== mountedStream || host.snapshots[card.id] !== snapshot) return;
      if (!isAt && !canMount()) {
        // A display is the output of the work's filters. Never restore the saved source to read it.
        const displays = new Map((snapshot.stShellState?.display ?? []).map(row => [String(row.id), row]));
        for (const article of stream.querySelectorAll('.story-msg:not(.is-user)')) {
          const display = displays.get(article.dataset.msgId) ?? (article.dataset.floor === '1' && displays.get('opening'));
          const prose = article.querySelector('.story-prose');
          if (display && prose) prose.textContent = plainStDisplay(api.splitStDisplay(display), display.authorPanel);
        }
        try {
          syncMobilePassiveDeclarativePanel(stream, card, snapshot, { requestGeneration: passiveRequestGen });
        } catch (passiveErr) {
          passiveDeclarativePanelCtrl.unmount();
          report(passiveErr);
        }
        return;
      }
      const batch = panelLifecycle.beginMountBatch();
      const virtualItems = [];
      const mobileStageHostEl = root.querySelector('#m-st-stage-apps-host');
      if (mobileStageHostEl && (!snapshot.stShellState || structureChanged)) {
        await unmountStageAppEntries({ clearHost: true, hostEl: mobileStageHostEl });
      }
      if (snapshot.stShellState) {
        const libraries = snapshot.stShellState.compiled?.authorPanelLibraries || '';
        const stDiag = err => {
          // A retained frame can outlive the mount batch, but never its stream or authorization.
          if (stream.isConnected && stream === mountedStream && structure === mountedStructure &&
              activeCard()?.id === card.id && card.sessionId === mountSessionId) handleCardDiagnostic(card, err, mountSessionId);
        };
        const currentHighCompat = isHighCompatMode({
          defaultSandbox: state.defaultFullCardInteractive,
          cardCapabilities: card?.cardCapabilities || host.snapshots[card.id]?.cardCapabilities
        });
        const showMobilePanelGenConfirm = ({ ticket, prompt, cardTitle, signal }) => new Promise(resolve => {
          if (signal?.aborted) { resolve(false); return; }
          document.getElementById('m-st-panel-gen-modal')?.remove();
          const overlay = document.createElement('div');
          overlay.id = 'm-st-panel-gen-modal';
          overlay.style.cssText = 'position:fixed;inset:0;z-index:1300;background:rgba(15,23,42,.56);display:flex;align-items:flex-end;justify-content:center;padding:12px;';
          const imgTerms = ticket?.terms?.image && typeof ticket.terms.image === 'object' && !Array.isArray(ticket.terms.image)
            ? ticket.terms.image
            : null;
          const isImg = Boolean(imgTerms);
          const isApp = !isImg && ticket?.terms?.application === true;
          const chatCtx = !isImg && !isApp && ticket?.terms?.context?.mode === 'chat' ? ticket.terms.context : null;
          const modelSel = ticket?.terms?.modelSelection;
          const modelLabel = modelSel ? `${modelSel.provider || ''} / ${modelSel.model || ''}` : '当前默认模型';
          const maxTokens = Number(ticket?.terms?.maxTokens || 1024);
          const inputTokensRaw = ticket?.inputTokensEstimate;
          const inputTokensLabel = inputTokensRaw !== undefined && inputTokensRaw !== null && Number.isFinite(Number(inputTokensRaw))
            ? `${Number(inputTokensRaw)} token`
            : '未知';
          const scanLabel = chatCtx?.shouldScan === true ? '开启' : '关闭';
          const imgProvider = isImg ? (String(imgTerms.provider || '').trim() || '当前生图服务') : '';
          const imgModel = isImg ? (String(imgTerms.model || '').trim() || '默认生图模型') : '';
          const imgW = isImg ? Number(imgTerms.width) : 0;
          const imgH = isImg ? Number(imgTerms.height) : 0;
          const imgSize = isImg && Number.isFinite(imgW) && Number.isFinite(imgH) && imgW > 0 && imgH > 0
            ? `${imgW} × ${imgH}`
            : '服务默认尺寸';
          const imgCount = isImg && Number.isInteger(imgTerms.count) && imgTerms.count > 0 ? imgTerms.count : 1;
          const imgNotices = isImg && Array.isArray(imgTerms.notices)
            ? imgTerms.notices.map(n => String(n || '').trim()).filter(Boolean)
            : [];
          const box = document.createElement('div');
          box.setAttribute('role', 'dialog');
          box.setAttribute('aria-modal', 'true');
          box.style.cssText = 'width:min(420px,100%);background:var(--bg-elevated,#fff);color:var(--text-primary,#111);border:1px solid var(--border-subtle);border-radius:14px;padding:14px;display:flex;flex-direction:column;gap:10px;max-height:80vh;overflow:auto;';
          const titleEl = document.createElement('strong');
          titleEl.style.fontSize = '14.5px';
          titleEl.textContent = isImg
            ? '允许卡内应用调用生图服务生成配图？（会消耗生图额度）'
            : isApp
              ? '允许卡内应用调用模型生成回复？（会消耗模型额度）'
              : chatCtx
                ? '允许卡片面板结合当前对话上下文生成内容？（仅本次一次，会消耗模型额度）'
                : '允许卡片面板生成一段内容？（会消耗模型额度）';
          const metaEl = document.createElement('div');
          metaEl.style.cssText = 'font-size:12px;color:var(--text-secondary);display:flex;flex-direction:column;gap:3px;';
          if (isImg) {
            const line1 = document.createElement('span');
            line1.textContent = `作品：${cardTitle || card.title || '当前卡片'} · 生图服务：${imgProvider} / ${imgModel}`;
            const line2 = document.createElement('span');
            line2.textContent = `尺寸：${imgSize} · 张数：仅 ${imgCount} 张`;
            const imgNoticeEl = document.createElement('span');
            imgNoticeEl.dataset.mStPanelGenImageNotice = '';
            imgNoticeEl.textContent = `发送范围：仅向该生图服务发送下方图像描述、正负词与参数，仅生成 ${imgCount} 张配图，不附加主聊天历史、人设或密钥。`;
            metaEl.append(line1, line2, imgNoticeEl);
            if (imgNotices.length > 0) {
              const adjWrap = document.createElement('div');
              adjWrap.dataset.mStPanelGenImageAdjustments = '';
              adjWrap.style.cssText = 'display:flex;flex-direction:column;gap:2px;';
              const adjHead = document.createElement('span');
              adjHead.textContent = '参数不支持或已调整：';
              adjWrap.appendChild(adjHead);
              for (const n of imgNotices) {
                const adjLine = document.createElement('span');
                adjLine.textContent = `· ${n}`;
                adjWrap.appendChild(adjLine);
              }
              metaEl.appendChild(adjWrap);
            }
          } else if (isApp) {
            const line1 = document.createElement('span');
            line1.textContent = `作品：${cardTitle || card.title || '当前卡片'} · 模型：${modelLabel}`;
            const line2 = document.createElement('span');
            line2.textContent = `输入估算：${inputTokensLabel} · 输出上限：${maxTokens} token`;
            const appEl = document.createElement('span');
            appEl.dataset.mStPanelGenAppNotice = '';
            appEl.textContent = '应用提供的对话（可能包含应用里的历史），不附加主聊天。';
            metaEl.append(line1, line2, appEl);
          } else if (chatCtx) {
            const line1 = document.createElement('span');
            line1.textContent = `作品：${cardTitle || card.title || '当前卡片'} · 模型：${modelLabel}`;
            const line2 = document.createElement('span');
            line2.textContent = `整包估算：${inputTokensLabel} · 输出上限：${maxTokens} token`;
            const ctxEl = document.createElement('span');
            ctxEl.dataset.mStPanelGenContextNotice = '';
            ctxEl.textContent = '上下文范围：本档历史、人设、预设、世界书将随本次输入一并发送。';
            const scanEl = document.createElement('span');
            scanEl.dataset.mStPanelGenScanNotice = '';
            scanEl.textContent = `临时扫描：${scanLabel}（扫描开关只影响本请求的临时内容）`;
            metaEl.append(line1, line2, ctxEl, scanEl);
          } else {
            metaEl.textContent = `作品：${cardTitle || card.title || '当前卡片'} · 模型：${modelLabel} · 上限 ${maxTokens} 字/Token`;
          }
          const noticeEl = document.createElement('div');
          noticeEl.style.cssText = 'font-size:12px;color:var(--accent);';
          noticeEl.textContent = ticket?.billingNotice || (isImg
            ? '本次应用生图将调用所选生图服务并消耗额度，生成中可随时取消；不会写入剧情楼层也不修改状态数值。'
            : '本次独立生成将消耗模型额度，不会改写剧情正文，也不会修改状态数值。');
          let promptHeadEl = null;
          if (isImg) {
            promptHeadEl = document.createElement('span');
            promptHeadEl.style.cssText = 'font-size:11.5px;color:var(--text-muted);';
            promptHeadEl.textContent = '即将发送给生图服务的图像描述、正负词与参数预览：';
          }
          const promptEl = document.createElement('pre');
          promptEl.dataset.mStPanelGenPrompt = '';
          promptEl.style.cssText = 'margin:0;padding:8px;border-radius:8px;background:var(--bg-surface);max-height:150px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;font-size:12px;';
          promptEl.textContent = String(prompt || '');
          let scopeCheck = null;
          let scopeNode = null;
          if (chatCtx) {
            const onceOnlyEl = document.createElement('div');
            onceOnlyEl.dataset.mStPanelGenOnceOnly = '';
            onceOnlyEl.style.cssText = 'font-size:12px;color:var(--text-secondary);';
            onceOnlyEl.textContent = '本次授权仅限当前这一回，不支持会话免问。';
            scopeNode = onceOnlyEl;
          } else {
            const scopeLabel = document.createElement('label');
            scopeLabel.style.cssText = 'display:flex;align-items:center;gap:8px;font-size:12px;color:var(--text-secondary);cursor:pointer;';
            scopeCheck = document.createElement('input');
            scopeCheck.type = 'checkbox';
            scopeCheck.dataset.mStPanelGenSessionScope = '';
            const scopeTxt = document.createElement('span');
            scopeTxt.textContent = isImg
              ? '本次游玩此应用使用相同生图配置时不再重复询问（仅适用于生图，与文字生成免问分开）'
              : isApp
                ? '本次游玩该应用时不再重复询问'
                : '本次游玩这张卡时不再重复询问';
            scopeLabel.append(scopeCheck, scopeTxt);
            scopeNode = scopeLabel;
          }
          const row = document.createElement('div');
          row.style.cssText = 'display:flex;gap:8px;justify-content:flex-end;';
          const rejectBtn = document.createElement('button');
          rejectBtn.type = 'button';
          rejectBtn.className = 'm-btn-secondary';
          rejectBtn.dataset.action = 'm-st-panel-gen-reject';
          rejectBtn.textContent = '暂不允许';
          const approveBtn = document.createElement('button');
          approveBtn.type = 'button';
          approveBtn.className = 'm-btn-primary';
          approveBtn.dataset.action = 'm-st-panel-gen-approve';
          approveBtn.textContent = isImg ? '确认生图' : '确认生成';
          let settled = false;
          const onAbort = () => finish(false);
          const finish = decision => {
            if (settled) return;
            settled = true;
            if (signal && typeof signal.removeEventListener === 'function') {
              signal.removeEventListener('abort', onAbort);
            }
            overlay.remove();
            resolve(decision);
          };
          if (signal && typeof signal.addEventListener === 'function') {
            signal.addEventListener('abort', onAbort, { once: true });
          }
          rejectBtn.addEventListener('click', () => finish(false));
          approveBtn.addEventListener('click', () => finish(isImg
            ? { approved: true, image: true, scope: scopeCheck?.checked ? 'session' : 'once' }
            : { approved: true, scope: !chatCtx && scopeCheck?.checked ? 'session' : 'once' }));
          row.append(rejectBtn, approveBtn);
          if (promptHeadEl) box.append(titleEl, metaEl, noticeEl, promptHeadEl, promptEl, scopeNode, row);
          else box.append(titleEl, metaEl, noticeEl, promptEl, scopeNode, row);
          overlay.appendChild(box);
          document.body.appendChild(overlay);
        });
        const showMobilePanelGenBar = (cancelFn, opts = {}) => {
          document.getElementById('m-st-panel-gen-progress')?.remove();
          const isImg = Boolean(opts?.isImage);
          const bar = document.createElement('div');
          bar.id = 'm-st-panel-gen-progress';
          bar.dataset.panelGenKind = isImg ? 'image' : 'text';
          bar.setAttribute('role', 'status');
          bar.style.cssText = 'position:fixed;left:12px;right:12px;bottom:84px;z-index:1250;background:var(--bg-elevated,#fff);color:var(--text-primary,#111);border:1px solid var(--border-subtle);border-radius:10px;padding:9px 12px;display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:12px;box-shadow:0 8px 20px rgba(0,0,0,.18);';
          const txt = document.createElement('span');
          txt.textContent = isImg ? '正在执行卡内应用配图生成…' : '正在执行卡内单次文本生成…';
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'm-pill-btn';
          btn.dataset.action = 'm-st-panel-gen-cancel';
          btn.textContent = isImg ? '取消配图' : '取消生成';
          btn.addEventListener('click', () => { void cancelFn?.(); });
          bar.append(txt, btn);
          document.body.appendChild(bar);
          return () => bar.remove();
        };
        const handleMobilePanelGenerate = async ({ messageId: genMsgId, panelIndex, sourceEntryId, rawInput }) => {
          if (host.stPanelGeneration !== true) {
            throw Object.assign(new Error('当前环境未启用卡内受控生成服务。'), { code: 'ST_PANEL_GENERATE_DENIED' });
          }
          const snap = host.snapshots[card.id];
          let closeBar = () => {};
          let isImageReq = false;
          try {
            const normalized = normalizePanelGenerateArgs(rawInput);
            isImageReq = normalized?.application?.image !== undefined;
            const res = await runStPanelGenerationBridge({
              api,
              snapshot: snap,
              messageId: genMsgId,
              panelIndex,
              sourceEntryId,
              ...normalized,
              confirmWithUser: showMobilePanelGenConfirm,
              onStateChange: ev => {
                if (ev.phase === 'generating') closeBar = showMobilePanelGenBar(ev.cancel, { isImage: Boolean(ev.ticket?.terms?.image) });
                else if (ev.phase === 'done' || ev.phase === 'error' || ev.phase === 'revoked') closeBar();
              }
            });
            if (isImageReq && !res?.image && (!normalized?.application?.readOnly || normalized?.application?.inlineReplyId)) {
              showToast('本次配图未取得图像（未自动重买），文字回复不受影响。');
            }
            return res;
          } catch (err) {
            closeBar();
            if (isImageReq) {
              const code = String(err?.code || '').toUpperCase();
              const msg = String(err?.message || '');
              if (code === 'ST_PANEL_GENERATE_DENIED') {
                showToast('本次配图未交付（已拒绝或权限受阻），未自动重试；已存图片与文字内容不受影响，如已发起请核对服务用量。');
              } else if (code === 'ST_PANEL_GENERATE_CANCELLED') {
                showToast('已取消本次配图，未自动重买；文字内容不受影响。');
              } else if (
                code === 'ST_PANEL_GENERATE_TIMEOUT'
                || code === 'RPH_02_NO_RECEIPT'
                || err?.name === 'AbortError'
                || err?.name === 'TypeError'
                || /fetch|network|timeout|timed out|aborted|断连|超时/i.test(msg)
              ) {
                showToast('配图请求断连或超时，未自动重买；文字内容不受影响，已存图片重看无需重新配置。');
              } else if (code === 'ST_PANEL_GENERATE_MODEL') {
                showToast('当前未配置可用的生图服务，未自动重买；文字内容不受影响，重看本档已存图片无需重新配置。');
              } else {
                showToast('本次配图未取得图像（未自动重买），文字回复不受影响。');
              }
            } else {
              showToast(err?.code === 'ST_PANEL_GENERATE_CONTEXT'
                ? '当前请求的上下文语义尚不能由本档完整实现（ST_PANEL_GENERATE_CONTEXT）。'
                : formatStPanelGenerateError(err));
            }
            throw err;
          }
        };
        const canMobileStStage = Boolean(host.stStage === true && typeof api.mountStStageAppFrame === 'function');
        const stageAppsInfo = canMobileStStage ? collectStageApps(snapshot) : { cardScripts: [], panelDocuments: new Map() };
        const stageAutoSendAllowed = stageSendAllowed;
        const onStageDraft = text => {
          const inp = document.querySelector('#m-play-input');
          if (inp) {
            inp.value = text;
            inp.dispatchEvent(new Event('input', { bubbles: true }));
            notifyPanelDraftFilled();
          }
        };
        const onStageAutoSend = async text => {
          await sendPlayMessage(text, false);
        };
        const onStageWorldbookChanged = async () => {
          try {
            const fresh = unwrap(await api.play.read(playInput(card)));
            if (fresh) {
              applySnapshot(card, fresh);
              render();
            }
          } catch {}
        };
        const handleMobileTrustRemote = async (arg) => {
          const snapNow = host.snapshots[card.id] || snapshot;
          if (!snapNow?.cardUiIdentity || !api?.cardUi?.decide) {
            showToast('当前作品缺少卡片身份标识，请先重新打开作品');
            return;
          }
          const caps = card.cardCapabilities || normalizeCardCapabilities(snapNow.cardCapabilities);
          const domains = Array.isArray(arg?.domains) ? arg.domains
            : Array.isArray(arg) ? arg
            : (caps?.remoteScriptDomains || []);
          if (!domains.length) {
            showToast('当前卡片未提供可确认的远程脚本域名列表');
            return;
          }
          try {
            await api.cardUi.decide({ card: snapNow.cardUiIdentity, capability: 'remote_script', allow: true, domains });
            if (card.sessionId && activeCard()?.id === card.id) {
              const refreshed = await api.play.read(playInput(card)).then(unwrap).catch(() => null);
              if (refreshed && activeCard()?.id === card.id) applySnapshot(card, refreshed);
            }
            render();
            showToast('已允许所列域名加载远程脚本');
          } catch (err) {
            showToast(formatStCapabilityError(err));
          }
        };
        const handleMobileSwitchHighCompat = async () => {
          if (state.defaultFullCardInteractive) return;
          state.defaultFullCardInteractive = true;
          await savePrefs();
          try {
            if (api?.engineConfig?.readStCompat && api?.engineConfig?.saveStCompat) {
              const cur = unwrap(await api.engineConfig.readStCompat().catch(() => null));
              const expectedRevision = cur?.revision ?? host.engine?.revision ?? 0;
              const saved = unwrap(await api.engineConfig.saveStCompat({
                expectedRevision,
                stCompat: { defaultSandbox: true }
              }));
              if (saved?.stCompat && typeof saved.stCompat.defaultSandbox === 'boolean') {
                state.defaultFullCardInteractive = saved.stCompat.defaultSandbox;
              }
              if (host.engine && typeof saved?.revision === 'number') host.engine.revision = saved.revision;
            }
            if (card.sessionId && activeCard()?.id === card.id) {
              const refreshed = await api.play.read(playInput(card)).then(unwrap).catch(() => null);
              if (refreshed && activeCard()?.id === card.id) applySnapshot(card, refreshed);
            }
            authRevision += 1;
            state.cardUiAuthRevision = authRevision;
            showToast('已切换为「默认全兼容（推荐）」');
          } catch (err) {
            state.defaultFullCardInteractive = false;
            await savePrefs();
            showToast(formatStCapabilityError(err));
          }
          render();
        };
        const stageScope = snapshot?.archiveBinding?.scope;
        const stageHostKey = JSON.stringify([
          card.id,
          card.sessionId || '',
          stageScope?.workspaceId || '',
          stageScope?.runtimeId || '',
          stageScope?.workId || '',
          stageScope?.sessionId || '',
          stageScope?.branchId || '',
          snapshot?.archiveBinding?.bindingId || '',
          snapshot?.cardUiIdentity?.cardRevision || '',
          authRevision,
          allowFrames,
          stageAutoSendAllowed,
          stStageRemountEpoch,
          stageAppsInfo.cardScripts.map(app => [String(app.appId || ''), String(app.digest || '')])
        ]);
        if (mobileStageHostEl && stageAppsInfo.cardScripts.length === 0) {
          await unmountStageAppEntries({ clearHost: true, hostEl: mobileStageHostEl });
        } else if (mobileStageHostEl && stageAppsInfo.cardScripts.length > 0) {
          const stageKeyChanged = mountedStageAppHostKey !== stageHostKey;
          if (structureChanged || stageKeyChanged) {
            await unmountStageAppEntries({ clearHost: true, hostEl: mobileStageHostEl });
            if (!batch.isCurrent()) return;
            const mountEpoch = ++stStageMountEpoch;
            mountedStageAppHostKey = stageHostKey;
            mobileStageHostEl.hidden = false;
            const nextEntries = [];
            for (const app of stageAppsInfo.cardScripts) {
              if (!batch.isCurrent() || stStageMountEpoch !== mountEpoch) return;
              const slot = document.createElement('div');
              slot.className = 'm-st-stage-app-slot';
              slot.dataset.stageAppId = String(app.appId || '');
              slot.dataset.stageMountEpoch = String(mountEpoch);
              mobileStageHostEl.appendChild(slot);
              let handle;
              try {
                handle = await api.mountStStageAppFrame({
                  container: slot,
                  app,
                  playSnapshot: snapshot,
                  libraries,
                  themeMode,
                  autoSendAllowed: stageAutoSendAllowed,
                  onDraft: onStageDraft,
                  onAutoSend: onStageAutoSend,
                  onPanelGenerate: handleMobilePanelGenerate,
                  onWorldbookUpdated: onStageWorldbookChanged,
                  onToast: msg => showToast(msg),
                  onDiagnostic: stDiag
                });
              } catch (err) {
                stDiag(err);
                continue;
              }
              const entry = {
                appId: String(app.appId || ''),
                digest: String(app.digest || ''),
                mountEpoch,
                slot,
                handle,
                unmounted: false
              };
              if (!batch.isCurrent() || stStageMountEpoch !== mountEpoch) {
                entry.unmounted = true;
                try { await handle?.unmount?.(); } catch {}
                try { slot.remove?.(); } catch {}
                return;
              }
              nextEntries.push(entry);
            }
            mountedStageAppEntries = nextEntries;
            mountedStageAppHostKey = stageHostKey;
          }
        }
        // Index only assistant/non-user floors so ST author panels never mount under player bubbles.
        const proseById = new Map();
        const roleById = new Map((snapshot.messages || card.messages || []).map(m => [String(m.id || m.messageId), m.role]));
        for (const row of stream.querySelectorAll('.story-msg[data-msg-id]:not(.is-user)')) {
          proseById.set(row.dataset.msgId, row.querySelector('.story-prose'));
        }
        const swipeById = new Map((snapshot.messages || card.messages || []).map(m => [String(m.id || m.messageId), m.swipeId ?? m.swipe_id ?? 0]));
        for (const display of snapshot.stShellState.display || []) {
          if (!batch.isCurrent()) return;
          if (shouldSuppressUserFloorPanel({ role: roleById.get(String(display.id)) || display.role })) continue;
          const container = proseById.get(String(display.id));
          if (!container) continue;
          const curSwipe = String(swipeById.get(String(display.id)) ?? 0);
          const staticBranch = String(snapshot.memoryScope?.branchId || snapshot.branchId || 'main');
          const staticSlotKey = `${card.id}:${card.sessionId || 's'}:${staticBranch}:st-html:${display.id}`;
          const buildStaticSig = html => `br${staticBranch}:sw${curSwipe}:ar${authRevision}:st${stStageRemountEpoch}:tm${themeMode}:${html}`;
          const resolveStaticHtml = html => (isRawStaticHtmlDocumentOrControls(html) ? html : renderMobileDisplayMarkup(html));
          if (display.authorPanel) {
            const proseHtml = String(api.splitStDisplay(display) || '');
            const isolateProse = Boolean(proseHtml.trim() && !isPlainProseStHtml(proseHtml));
            let panelSlot = container.querySelector(':scope > .m-st-panel-slot');
            if (!panelSlot) {
              const keepSlot = isolateProse
                ? container.querySelector(':scope > .m-st-html-slot')
                : container.querySelector(':scope > .m-st-prose-slot');
              for (const child of [...container.childNodes]) {
                if (child !== keepSlot) child.remove();
              }
              panelSlot = document.createElement('div');
              panelSlot.className = 'm-st-panel-slot';
              panelSlot.dataset.stSwipeId = curSwipe;
              container.appendChild(panelSlot);
            } else if (panelSlot.dataset.stSwipeId !== curSwipe) {
              const freshSlot = document.createElement('div');
              freshSlot.className = 'm-st-panel-slot';
              freshSlot.dataset.stSwipeId = curSwipe;
              panelSlot.replaceWith(freshSlot);
              panelSlot = freshSlot;
            }
            if (isolateProse) {
              container.querySelector(':scope > .m-st-prose-slot')?.remove();
              let htmlSlot = container.querySelector(':scope > .m-st-html-slot');
              if (!htmlSlot) {
                htmlSlot = document.createElement('div');
                htmlSlot.className = 'm-st-html-slot';
                container.insertBefore(htmlSlot, panelSlot);
              } else if (htmlSlot.nextSibling !== panelSlot) {
                container.insertBefore(htmlSlot, panelSlot);
              }
              const staticFloorEl = container.closest?.('.story-msg') || htmlSlot;
              virtualItems.push({
                slotKey: staticSlotKey,
                signature: buildStaticSig(proseHtml),
                container: htmlSlot,
                visibilityTarget: staticFloorEl,
                mount: async target => {
                  target.innerHTML = '';
                  return api.mountStaticHtmlFrame({ container: target, html: resolveStaticHtml(proseHtml), themeMode, onDraftFilled: () => notifyPanelDraftFilled() });
                },
              });
            } else {
              container.querySelector(':scope > .m-st-html-slot')?.remove();
              let proseSlot = container.querySelector(':scope > .m-st-prose-slot');
              if (!proseSlot) {
                proseSlot = document.createElement('div');
                proseSlot.className = 'm-st-prose-slot';
                container.insertBefore(proseSlot, panelSlot);
              } else if (proseSlot.nextSibling !== panelSlot) {
                container.insertBefore(proseSlot, panelSlot);
              }
              if (proseSlot.dataset.stProseSrc !== proseHtml) {
                proseSlot.dataset.stProseSrc = proseHtml;
                proseSlot.innerHTML = proseHtml;
              }
            }
            const panelFrames = 1 + (Array.isArray(display.authorPanel?.additionalPanels) ? display.authorPanel.additionalPanels.length : 0);
            const floorEl = container.closest?.('.story-msg') || panelSlot;
            const remountKey = `${card.id}::${card.sessionId || ''}::${snapshot.branchId || ''}::${display.id}`;
            const remountEpoch = stPanelRemountByKey.get(remountKey) || 0;
            virtualItems.push({
              slotKey: `${card.id}:${card.sessionId || 's'}:st:${display.id}`,
              signature: `${currentHighCompat ? 'hc1' : 'hc0'}:br${staticBranch}:ar${authRevision}:sw${swipeById.get(String(display.id)) ?? 0}:rm${remountEpoch}:st${stStageRemountEpoch}:${JSON.stringify(display.authorPanel)}`,
              snapshot,
              container: panelSlot,
              visibilityTarget: floorEl,
              frameCount: panelFrames,
              mount: async target => {
                target.rphCardGrants = trial ? trial.permission?.grants : state.cardGrantsById?.[card.id];
                target.innerHTML = '';
                const mountStagePanel = canMobileStStage
                  ? app => api.mountStStageAppFrame({
                      container: target,
                      app,
                      messageId: display.id,
                      playSnapshot: snapshot,
                      libraries,
                      themeMode,
                      autoSendAllowed: stageAutoSendAllowed,
                      onDraft: onStageDraft,
                      onAutoSend: onStageAutoSend,
                      onPanelGenerate: handleMobilePanelGenerate,
                      onWorldbookUpdated: onStageWorldbookChanged,
                      onToast: msg => showToast(msg),
                      onDiagnostic: stDiag
                    })
                  : undefined;
                let handle;
                try {
                  handle = await api.mountStPanel({
                  container: target,
                  authorPanel: display.authorPanel,
                  messageId: display.id,
                  libraries,
                  themeMode,
                  highCompat: currentHighCompat,
                  playSnapshot: snapshot,
                  ...(mountStagePanel ? { mountStagePanel } : {}),
                  onPanelGenerate: handleMobilePanelGenerate,
                  onTrustRemote: handleMobileTrustRemote,
                  onPanelTurnDeclined: ({ container: declinedContainer, phase, isCurrent }) => {
                    const targetBox = declinedContainer || target;
                    if (!targetBox || !targetBox.isConnected) return;
                    const label = `作者页可能显示未保存内容（已拒绝${phase === 'stage' ? '临时预览' : '保存本次改动'}，原存档未变化）。如需重新同步界面，请先保留输入框草稿后再点击重新读档。`;
                    const prevBanner = targetBox.querySelector('[data-st-panel-stale-banner]');
                    if (prevBanner) {
                      prevBanner.setAttribute('data-st-panel-stale-banner', phase || 'declined');
                      const prevText = prevBanner.querySelector('[data-st-panel-stale-text]');
                      if (prevText) prevText.textContent = label;
                      return;
                    }
                    const banner = document.createElement('div');
                    banner.setAttribute('data-st-panel-stale-banner', phase || 'declined');
                    banner.setAttribute('role', 'status');
                    banner.style.cssText = 'margin:8px 0;padding:9px 11px;border-radius:10px;border:1px solid #d97706;background:color-mix(in srgb,#f59e0b 10%,var(--bg-surface,#fff));font-size:12px;line-height:1.5;display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;';
                    const text = document.createElement('span');
                    text.setAttribute('data-st-panel-stale-text', '');
                    text.textContent = label;
                    const reloadBtn = document.createElement('button');
                    reloadBtn.type = 'button';
                    reloadBtn.className = 'm-pill-btn';
                    reloadBtn.setAttribute('data-st-panel-stale-reload', '');
                    reloadBtn.style.cssText = 'flex:none;min-height:30px;padding:0 10px;font-size:12px;';
                    reloadBtn.textContent = trial ? '查看重开提示' : '主动重新读档';
                    reloadBtn.onclick = async () => {
                      if (disposed || (typeof isCurrent === 'function' && !isCurrent())) return;
                      if (state.isStreaming) return;
                      if (state.routeStack.at(-1)?.name !== 'play-room' || activeCard()?.id !== card.id || Boolean(trial) !== Boolean(host.trial)) return;
                      if (trial) {
                        showToast('当前为试玩会话，请保留输入内容后退出并重新打开试玩以重新同步作者页。');
                        return;
                      }
                      const liveSnap = host.snapshots[card.id];
                      if (!liveSnap?.sessionId || liveSnap.sessionId !== snapshot?.sessionId) return;
                      const clickBranchId = liveSnap.branchId || '';
                      const clickRevision = liveSnap.revision;
                      const inputEl = document.querySelector('#m-play-input, [data-play-input], textarea.m-composer-input');
                      const draftAtClick = inputEl ? inputEl.value : null;
                      let userEditedDraft = false;
                      const onDraftInput = () => { userEditedDraft = true; };
                      if (inputEl) inputEl.addEventListener('input', onDraftInput, { once: true });
                      reloadBtn.disabled = true;
                      try {
                        await openCard(card, { sessionId: liveSnap.sessionId, intent: 'resume' });
                        if (disposed || state.isStreaming || (typeof isCurrent === 'function' && !isCurrent())) return;
                        if (state.routeStack.at(-1)?.name !== 'play-room' || activeCard()?.id !== card.id || host.trial) return;
                        const afterSnap = host.snapshots[card.id];
                        if (!afterSnap || afterSnap.sessionId !== liveSnap.sessionId) return;
                        if ((afterSnap.branchId || '') !== clickBranchId || afterSnap.revision !== clickRevision) return;
                        // Force targeted remount of ONLY this declined ST panel slot
                        stPanelRemountByKey.set(remountKey, (stPanelRemountByKey.get(remountKey) || 0) + 1);
                        stPanelRemountEpoch += 1;
                        render();
                        if (!userEditedDraft && draftAtClick !== null && draftAtClick !== '') {
                          const nextEl = document.querySelector('#m-play-input, [data-play-input], textarea.m-composer-input');
                          if (nextEl && !nextEl.value) nextEl.value = draftAtClick;
                        }
                      } catch (err) {
                        showToast(err?.message || '重新读档失败，原存档与输入已保留。');
                      } finally {
                        if (inputEl) inputEl.removeEventListener('input', onDraftInput);
                        if (reloadBtn.isConnected) reloadBtn.disabled = false;
                      }
                    };
                    banner.append(text, reloadBtn);
                    targetBox.prepend(banner);
                  },
                  onPanelBookSaved: ({ container: savedContainer, isCurrent, revision }) => {
                    const targetBox = savedContainer || target;
                    if (!targetBox || !targetBox.isConnected) return;
                    if (disposed || (typeof isCurrent === 'function' && !isCurrent())) {
                      targetBox.querySelector('[data-st-panel-book-saved-banner]')?.remove();
                      return;
                    }
                    const label = '本次本档笔记已保存（不改原作）。请先保留作者页当前输入，如需查看其余待核内容可主动重读。';
                    const prevBanner = targetBox.querySelector('[data-st-panel-book-saved-banner]');
                    if (prevBanner) {
                      prevBanner.setAttribute('data-st-panel-book-saved-revision', String(revision ?? ''));
                      const prevText = prevBanner.querySelector('[data-st-panel-book-saved-text]');
                      if (prevText) prevText.textContent = label;
                      return;
                    }
                    const banner = document.createElement('div');
                    banner.setAttribute('data-st-panel-book-saved-banner', 'saved');
                    banner.setAttribute('data-st-panel-book-saved-revision', String(revision ?? ''));
                    banner.setAttribute('role', 'status');
                    banner.style.cssText = 'margin:8px 0;padding:9px 11px;border-radius:10px;border:1px solid var(--border-subtle,rgba(128,128,128,0.35));background:color-mix(in srgb,var(--accent,#0ea5e9) 8%,var(--bg-surface,#fff));font-size:12px;line-height:1.5;display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;';
                    const text = document.createElement('span');
                    text.setAttribute('data-st-panel-book-saved-text', '');
                    text.textContent = label;
                    const reloadBtn = document.createElement('button');
                    reloadBtn.type = 'button';
                    reloadBtn.className = 'm-pill-btn';
                    reloadBtn.setAttribute('data-st-panel-book-saved-reload', '');
                    reloadBtn.style.cssText = 'flex:none;min-height:30px;padding:0 10px;font-size:12px;';
                    reloadBtn.textContent = trial ? '查看重开提示' : '主动重新读档';
                    reloadBtn.onclick = async () => {
                      if (disposed || (typeof isCurrent === 'function' && !isCurrent())) {
                        banner.remove();
                        return;
                      }
                      if (state.isStreaming) return;
                      if (state.routeStack.at(-1)?.name !== 'play-room' || activeCard()?.id !== card.id || Boolean(trial) !== Boolean(host.trial)) {
                        banner.remove();
                        return;
                      }
                      if (trial) {
                        showToast('当前为试玩会话，请保留输入内容后退出并重新打开试玩以查看最新本档笔记。');
                        return;
                      }
                      const liveSnap = host.snapshots[card.id];
                      if (!liveSnap?.sessionId || liveSnap.sessionId !== snapshot?.sessionId) {
                        banner.remove();
                        return;
                      }
                      const clickBranchId = liveSnap.branchId || '';
                      const clickRevision = liveSnap.revision;
                      const inputEl = document.querySelector('#m-play-input, [data-play-input], textarea.m-composer-input');
                      const draftAtClick = inputEl ? inputEl.value : null;
                      let userEditedDraft = false;
                      const onDraftInput = () => { userEditedDraft = true; };
                      if (inputEl) inputEl.addEventListener('input', onDraftInput, { once: true });
                      reloadBtn.disabled = true;
                      try {
                        await openCard(card, { sessionId: liveSnap.sessionId, intent: 'resume' });
                        if (disposed || state.isStreaming || (typeof isCurrent === 'function' && !isCurrent())) {
                          banner.remove();
                          return;
                        }
                        if (state.routeStack.at(-1)?.name !== 'play-room' || activeCard()?.id !== card.id || host.trial) return;
                        const afterSnap = host.snapshots[card.id];
                        if (!afterSnap || afterSnap.sessionId !== liveSnap.sessionId) return;
                        if ((afterSnap.branchId || '') !== clickBranchId) return;
                        if (afterSnap.revision !== clickRevision && String(afterSnap.revision) !== String(revision)) return;
                        banner.remove();
                        stPanelRemountByKey.set(remountKey, (stPanelRemountByKey.get(remountKey) || 0) + 1);
                        stPanelRemountEpoch += 1;
                        render();
                        if (!userEditedDraft && draftAtClick !== null && draftAtClick !== '') {
                          const nextEl = document.querySelector('#m-play-input, [data-play-input], textarea.m-composer-input');
                          if (nextEl && !nextEl.value) nextEl.value = draftAtClick;
                        }
                      } catch (err) {
                        showToast(err?.message || '重新读档失败，原存档与输入已保留。');
                      } finally {
                        if (inputEl) inputEl.removeEventListener('input', onDraftInput);
                        if (reloadBtn.isConnected) reloadBtn.disabled = false;
                      }
                    };
                    banner.append(text, reloadBtn);
                    targetBox.prepend(banner);
                  },
                  remoteFeedback: 'diagnostic',
                  onSwitchHighCompat: handleMobileSwitchHighCompat,
                  onDiagnostic: stDiag
                  });
                } catch (mountErr) {
                  handleCardDiagnostic(card, {
                    code: String(mountErr?.code || 'ST_PANEL_MOUNT_FAILED'),
                    messageId: String(display.id || ''),
                    source: String(display.authorPanel?.id || 'st-panel'),
                    message: String(mountErr?.message || mountErr || '卡内面板挂载失败'),
                    ...(mountErr?.category ? { category: mountErr.category } : {})
                  }, mountSessionId);
                  if (!mountErr?.code && (mountErr instanceof TypeError || mountErr instanceof ReferenceError || mountErr instanceof SyntaxError)) {
                    report(mountErr);
                  }
                  return null;
                }
                if (typeof handle?.readAppendApproval === 'function' && typeof api?.cardUi?.decide === 'function') {
                  const capturedScope = {
                    isTrial: Boolean(trial),
                    workspaceId: snapshot?.memoryScope?.workspaceId || snapshot?.cardUiIdentity?.workspaceId || '',
                    runtimeId: snapshot?.runtimeId || card.runtimeId || '',
                    workId: snapshot?.workId || card.workId || '',
                    sessionId: snapshot?.sessionId || card.sessionId || '',
                    branchId: resolveRecoveryBranchId(snapshot, card.branchId || null) || ''
                  };
                  void (async () => {
                    const req = await handle.readAppendApproval().catch(() => null);
                    if (disposed || !target.isConnected || !isValidAppendApprovalRequest(req)) return;
                    const key = buildAppendApprovalBannerKey(capturedScope, req);
                    state.dismissedAppendApprovalKeys ||= new Set();
                    if (!key || state.dismissedAppendApprovalKeys.has(key)) return;
                    if (document.querySelector(`[data-st-append-approval="${key.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"]`)) return;
                    const banner = createAppendApprovalBannerElement({
                      doc: target.ownerDocument || document,
                      key,
                      req,
                      mobile: true,
                      onLater: () => {
                        state.dismissedAppendApprovalKeys.add(key);
                      },
                      onDecide: async allow => {
                        const liveCard = activeCard();
                        const liveSnap = liveCard ? host.snapshots[liveCard.id] : null;
                        const freshReq = await handle.readAppendApproval?.().catch(() => null);
                        const currentScope = liveCard && liveSnap ? {
                          isTrial: Boolean(host.trial),
                          workspaceId: liveSnap.memoryScope?.workspaceId || liveSnap.cardUiIdentity?.workspaceId || '',
                          runtimeId: liveSnap.runtimeId || liveCard.runtimeId || '',
                          workId: liveSnap.workId || liveCard.workId || '',
                          sessionId: liveSnap.sessionId || liveCard.sessionId || '',
                          branchId: resolveRecoveryBranchId(liveSnap, liveCard.branchId || null) || '',
                          cardUiIdentity: liveSnap.cardUiIdentity || null
                        } : null;
                        const check = verifyAppendApprovalStillActive({ capturedReq: req, capturedScope, freshReq, currentScope });
                        if (disposed || !check.ok || !target.isConnected) {
                          banner.remove();
                          showToast('当前存档或面板状态已变化，未修改授权');
                          return;
                        }
                        try {
                          await api.cardUi.decide({ card: freshReq.card, capability: 'auto_send_message', allow });
                          banner.remove();
                          if (typeof api.cardUi.read === 'function') {
                            const grantRes = await api.cardUi.read({ card: freshReq.card }).then(unwrap).catch(() => null);
                            if (grantRes?.grants) applyCardGrants(liveCard, grantRes.grants);
                          }
                          const refreshed = await api.play.read(playInput(liveCard)).then(unwrap).catch(() => null);
                          if (refreshed && activeCard()?.id === liveCard.id) applySnapshot(liveCard, refreshed);
                          authRevision += 1;
                          state.cardUiAuthRevision = authRevision;
                          render();
                          showToast(allow
                            ? '已允许本卡代发消息，请重新点击面板内的原按钮完成操作（未自动重放）。'
                            : '已拒绝本卡代发消息，此版本不再重复提示。');
                        } catch (err) {
                          showToast(formatStCapabilityError(err));
                        }
                      }
                    });
                    target.prepend(banner);
                  })();
                }
                return handle;
              },
            });
          } else if (display.html) {
            const msgObj = (card.messages || []).find(m => String(m.id) === String(display.id) || (display.id === 'opening' && m.floor === 1));
            const rawParaSrc = msgObj?.originalSourceText || (msgObj?.paragraphs || []).join('\n');
            const stVisibleSrc = msgObj?.stTranslationSource?.status === 'ok' ? msgObj.stTranslationSource.text : '';
            const manualParts = msgObj?._manualTranslationCache?.view === 'translated' && msgObj._manualTranslationCache?.parts && (msgObj._manualTranslationCache.sourceText === rawParaSrc || (stVisibleSrc && msgObj._manualTranslationCache.sourceText === stVisibleSrc))
              ? msgObj._manualTranslationCache
              : null;
            const autoParts = msgObj?.autoTranslationView?.view === 'translated' && (msgObj.autoTranslationView.sourceText === rawParaSrc || (stVisibleSrc && msgObj.autoTranslationView.sourceText === stVisibleSrc))
              ? msgObj.autoTranslationView
              : null;
            const activeTranslated = Boolean(msgObj && msgObj.stDisplayPlainOnly && msgObj.stDisplayCanSingleReplace !== false && msgObj.translationText && (autoParts || manualParts));
            if (activeTranslated || (msgObj && msgObj.stDisplayPlainOnly && msgObj.stDisplayPlainHtml)) {
              for (const sel of [':scope > .m-st-html-slot', ':scope > .m-st-prose-slot', ':scope > .m-st-panel-slot']) {
                container.querySelector(sel)?.remove();
              }
              continue;
            }
            container.querySelector(':scope > .m-st-prose-slot')?.remove();
            container.querySelector(':scope > .m-st-panel-slot')?.remove();
            let htmlSlot = container.querySelector(':scope > .m-st-html-slot');
            if (!htmlSlot) {
              container.innerHTML = '';
              htmlSlot = document.createElement('div');
              htmlSlot.className = 'm-st-html-slot';
              container.appendChild(htmlSlot);
            }
            const floorEl = container.closest?.('.story-msg') || htmlSlot;
            virtualItems.push({
              slotKey: staticSlotKey,
              signature: buildStaticSig(display.html),
              container: htmlSlot,
              visibilityTarget: floorEl,
              mount: async target => {
                target.innerHTML = '';
                return api.mountStaticHtmlFrame({ container: target, html: resolveStaticHtml(display.html), themeMode, onDraftFilled: () => notifyPanelDraftFilled() });
              },
            });
          }
        }
      }
      if (card.runtimeId === 'agent-tavern') {
        if (!batch.isCurrent()) return;
        let templates;
        if (allowFrames && snapshot.originalUi) {
          if (!mountedOriginalUi) {
            state.playCardDiagnostics = { ...(state.playCardDiagnostics || {}), [card.id]: [] };
            mountedOriginalUi = await batch.register(createTemplateView());
          }
          const current = () => !disposed && stream === mountedStream && stream.isConnected && activeCard() === card &&
            canMount() && state.routeStack.at(-1)?.name === 'play-room' ? host.snapshots[card.id] : null;
          templates = await mountedOriginalUi?.sync(localOnly, () => {
            if (!batch.isCurrent() || current() !== snapshot) return;
            return api.mountAtOriginalUi({ container: stream, playSnapshot: snapshot, dispatch,
              authRevision, themeMode, remoteFeedback: 'diagnostic', onDiagnostic: err => handleCardDiagnostic(card, err, mountSessionId), localOnly,
              onLocalOnly: () => {
                const play = current();
                if (!trial?.changingGrant && sameTemplateSource(snapshot, play) && chooseLocalTemplates(play, true, showToast)) render();
              } });
          });
        }
        templates?.publish?.(snapshot);
        if (host.snapshots[card.id] !== snapshot) return;
        if (batch.isCurrent() && stream === mountedStream) mountedAtTemplates = templates;
        const atEntries = paintAtProseSync(templates);
        for (const [article, { message, row, view, container }] of atEntries) {
          if (!batch.isCurrent()) return;
          const hasPanels = Boolean(view.authorPanels?.length);
          const hasHtml = Boolean(view.staticHtml && view.html);
          if (!hasPanels && !hasHtml) continue;
          if (!atPanelSignatures.has(view)) atPanelSignatures.set(view, {
            html: hasHtml && JSON.stringify([view.html, view.css]),
            panel: hasPanels && JSON.stringify(view.authorPanels),
          });
          const signatures = atPanelSignatures.get(view);
          if (hasHtml) {
            const atHtmlEl = container.querySelector(':scope > [data-at-html]');
            virtualItems.push({
              slotKey: `${card.id}:${card.sessionId || 's'}:at-html:${message.id}`,
              signature: signatures.html,
              container: atHtmlEl,
              visibilityTarget: article || atHtmlEl,
              mount: async target => {
                target.innerHTML = '';
                return api.mountStaticHtmlFrame({ container: target, html: view.html, css: view.css, themeMode, onDraftFilled: () => notifyPanelDraftFilled() });
              },
            });
          }
          if (hasPanels) {
            const atMsgDiag = err => handleCardDiagnostic(card, err, mountSessionId);
            const atPanelEl = container.querySelector(':scope > [data-at-panel]');
            virtualItems.push({
              slotKey: `${card.id}:${card.sessionId || 's'}:at-panel:${message.id}`,
              signature: signatures.panel, snapshot,
              container: atPanelEl,
              visibilityTarget: article || atPanelEl,
              frameCount: Math.max(1, Array.isArray(view.authorPanels) ? view.authorPanels.length : 1),
              mount: async target => {
                try {
                  return await api.mountAtMessagePanels({
                    container: target,
                    authorPanels: view.authorPanels,
                    playSnapshot: snapshot,
                    dispatch,
                    authRevision,
                    themeMode,
                    remoteFeedback: 'diagnostic',
                    onDiagnostic: atMsgDiag,
                    ...(typeof row.messageId === 'string' && row.messageId.trim() ? { messageId: row.messageId } : {})
                  });
                } catch (mountErr) {
                  handleCardDiagnostic(card, {
                    code: String(mountErr?.code || 'AT_PANEL_MOUNT_FAILED'),
                    messageId: String((typeof row.messageId === 'string' && row.messageId.trim()) ? row.messageId : (message.id || '')),
                    source: 'at-panel',
                    message: String(mountErr?.message || mountErr || 'AT 消息面板挂载失败'),
                    ...(mountErr?.category ? { category: mountErr.category } : {})
                  }, mountSessionId);
                  if (!mountErr?.code && (mountErr instanceof TypeError || mountErr instanceof ReferenceError || mountErr instanceof SyntaxError)) {
                    report(mountErr);
                  }
                  return null;
                }
              },
            });
          }
        }
        if (allowFrames && batch.isCurrent()) {
          const helperScope = snapshot.memoryScope || { workspaceId: 'default', runtimeId: card.runtimeId, workId: card.workId, sessionId: card.sessionId, branchId: card.branchId || 'main' };
          const atHelperDiag = err => handleCardDiagnostic(card, err, mountSessionId);
          await panelLifecycle.syncHelperScripts({
            scope: helperScope,
            createHandle: () => api.mountAtHelperScripts({ container: stream, playSnapshot: snapshot, dispatch, authRevision, themeMode, onDiagnostic: atHelperDiag }),
            publishSnapshot: snapshot
          });
        }
      }
      if (batch.isCurrent()) {
        if (allowFrames && typeof api.mountStaticHtmlFrame === 'function') {
          let declTop = stream.querySelector(':scope > .m-declarative-panel-top');
          if (!declTop) {
            declTop = document.createElement('div');
            declTop.className = 'm-declarative-panel-top';
            stream.prepend(declTop);
          }
          let declBottom = stream.querySelector(':scope > .m-declarative-panel-bottom');
          if (!declBottom) {
            declBottom = document.createElement('div');
            declBottom.className = 'm-declarative-panel-bottom';
            stream.append(declBottom);
          }
          try {
            declarativePanels.sync({
              topContainer: declTop,
              bottomContainer: declBottom,
              playSnapshot: snapshot,
              cardIframeAllowed: Boolean(allowFrames),
              themeMode
            });
          } catch (declErr) {
            report(declErr);
          }
        } else {
          declarativePanels.destroyAll();
        }
        try {
          syncMobilePassiveDeclarativePanel(stream, card, snapshot, { requestGeneration: passiveRequestGen });
        } catch (passiveErr) {
          passiveDeclarativePanelCtrl.unmount();
          report(passiveErr);
        }
        const configuredDepth = state.renderDepthByRuntime?.[card.runtimeId];
        panelVirtualizer.setMaxLivePanels(configuredDepth === 0 ? 0 : (Number.isInteger(configuredDepth) && configuredDepth > 0 ? configuredDepth : null));
        void panelVirtualizer.sync({ scrollRoot, items: virtualItems }).then(() => {
          if (disposed || !stream.isConnected || !batch.isCurrent()) return;
          for (const frame of stream.querySelectorAll('iframe')) frame.contentWindow?.postMessage({ type: 'rph:theme-mode', themeMode: frame.dataset.colorSchemeLock === 'light' ? 'light' : themeMode }, '*');
        }, error => { if (!disposed && batch.isCurrent()) report(error); });
      }
    }).catch(error => { if (!disposed) report(error); });
  }
  const resolveLwRequestId = data => {
    const hasTop = data && data.requestId !== undefined && data.requestId !== null && data.requestId !== '';
    const hasNested = data?.payload && data.payload.requestId !== undefined && data.payload.requestId !== null && data.payload.requestId !== '';
    if (hasTop && hasNested && String(data.requestId) !== String(data.payload.requestId)) return { conflict: true, requestId: null };
    return { conflict: false, requestId: hasTop ? data.requestId : (hasNested ? data.payload.requestId : null) };
  };
  const messageListener = async event => {
    if (!iframe?.isConnected || event.source !== iframe.contentWindow || !event.data?.type?.startsWith('lw:')) return;
    const card = activeCard(), snapshot = host.snapshots[card.id], data = event.data;
    const postFrame = snap => {
      const targetSnap = snap || host.snapshots[card.id] || snapshot;
      if (!targetSnap || !iframe?.contentWindow) return;
      iframe.contentWindow.postMessage({ type: 'lw:frame', frame: targetSnap.lwFrame,
        uiRevision: targetSnap.lwFrame?.uiRevision, workId: card.workId, sessionId: card.sessionId,
        openings: targetSnap.openings, opening: targetSnap.opening,
        hostTheme: document.documentElement.dataset.themeMode === 'dark' ? 'dark' : 'light',
        hostCapabilities: { immediateAction: true, llmAssist: true, ack: true } }, '*');
    };
    if (data.type === 'lw:ready') { postFrame(snapshot); return; }
    const resultTypes = { 'lw:saveUiState': 'lw:saveUiStateResult', 'lw:runImmediateAction': 'lw:actionResult', 'lw:llmAssist': 'lw:llmAssistResult', 'lw:llmCancel': 'lw:llmCancelResult' };
    if (!resultTypes[data.type] && !['lw:triggerAction', 'lw:commitTurn', 'lw:rebirth', 'lw:switchOpening'].includes(data.type)) return;
    const source = event.source;
    const resolved = resolveLwRequestId(data);
    if (resolved.conflict) {
      source.postMessage({ type: resultTypes[data.type] || 'lw:actionResult', requestId: null, ok: false, error: '请求关联 ID 冲突' }, '*');
      return;
    }
    const reqId = resolved.requestId;
    const payload = { ...(data.payload || {}), ...(reqId != null ? { requestId: reqId } : {}) };
    const notifyBusy = busy => { try { source.postMessage({ type: 'lw:busy', busy: Boolean(busy), action: data.type }, '*'); } catch {} };
    notifyBusy(true);
    try {
      const result = await action(card, data.type, payload);
      const replyId = reqId != null ? reqId : (result?.requestId ?? null);
      source.postMessage({ ...result, type: resultTypes[data.type] || 'lw:actionResult', requestId: replyId, ok: true }, '*');
      postFrame(result?.lwFrame ? { ...snapshot, lwFrame: result.lwFrame } : host.snapshots[card.id]);
      if (result.messages) render();
    } catch (error) {
      source.postMessage({ type: resultTypes[data.type] || 'lw:actionResult', requestId: reqId, ok: false, error: error.message }, '*');
      report(error);
    } finally {
      notifyBusy(false);
    }
  };
  window.addEventListener('message', messageListener);
  api.onStShellSnapshot?.((next, expectedRevision) => {
    const card = activeCard();
    if (disposed || !card || !isCurrentStAction(card, host.snapshots[card.id], next, expectedRevision)) return;
    applySnapshot(card, next);
    if (state.routeStack.at(-1)?.name === 'play-room') render();
  });
  const visibilityListener = () => {
    if (disposed || document.visibilityState !== 'visible') return;
    if (supportsLocalPluginExecution(api)) void refreshLocalPluginExecution({ silent: true }).catch(() => {});
    if (state.routeStack.at(-1)?.name !== 'play-room') return;
    const card = activeCard();
    if (!card?.sessionId || host.trial || !document.querySelector('#m-story-scroll')) return;
    const prevCount = card.messages?.length || 0;
    const prevRev = card.sessionRevision;
    const previous = host.snapshots[card.id];
    const route = state.routeStack.at(-1);
    const currentNav = api.play.navigation?.capture?.() ?? (() => true);
    const currentBranchId = resolveRecoveryBranchId(previous, card.branchId || null);
    const recoveryAtRead = pendingPlayRecovery;
    const pending = recoveryAtRead && samePlayScope({
      runtimeId: card.runtimeId,
      workId: card.workId,
      sessionId: card.sessionId,
      branchId: currentBranchId
    }, recoveryAtRead) ? recoveryAtRead : null;
    const slot = pending && bindPlayDraftSlot(previous);
    const pendingDraftId = slot?.read().pending?.requestId;
    const banner = state.playRecoveryBanner;
    const stillHere = () => !disposed && !host.trial && currentNav() && activeCard() === card
      && state.routeStack.at(-1) === route && host.snapshots[card.id] === previous
      && pendingPlayRecovery === recoveryAtRead && state.playRecoveryBanner === banner;
    const readInput = pending?.query
      ? buildPlayReadQuery(pending, pending.requestId)
      : playInput(card);
    void api.play.read(readInput).then(unwrap).then(fresh => {
      if (!fresh || !stillHere()) return;
      if (!samePlayScope(fresh, {
        runtimeId: card.runtimeId,
        workId: card.workId,
        sessionId: card.sessionId,
        branchId: currentBranchId
      })) return;
      if (pending) {
        // 自动返场只认本次原号；新楼数量不能替代回执，也不能收走下一条的草稿。
        if (!pending.query || fresh.requestOutcome?.requestId !== pending.requestId
          || (fresh.requestOutcome.runId !== undefined && fresh.requestOutcome.runId !== pending.requestId)
          || !sameExactPlayScope(pending, previous) || !sameExactPlayScope(pending, fresh)
          || (slot && bindPlayDraftSlot(fresh) !== slot)
          || (pendingDraftId && pendingDraftId !== pending.requestId)
          || slot?.read().pending?.requestId !== pendingDraftId) return;
        const outcome = reconcilePendingPlay(card, pending, fresh, 'check');
        if (outcome.status === 'completed' || outcome.status === 'failed' || outcome.status === 'reviewed') {
          finishPlayDraftSlot(slot, pending.requestId, outcome.committed ? 'committed' : 'not-committed');
          render();
          showToast(outcome.message || '切回前台已同步本轮结果。');
          return;
        }
        if (outcome.status === 'accepted') {
          state.playRecoveryBanner = { scope: pending, requestId: pending.requestId, status: 'accepted',
            stage: outcome.stage, committed: outcome.committed, requiresReview: false, message: outcome.message };
          render();
          showToast(outcome.message || '后台仍在处理本轮生成，请稍候核对，不要重复发送。');
        } else if (outcome.snapshotApplied || outcome.requiresReview || (outcome.recoverInterrupted && !state.isStreaming)) {
          applySnapshot(card, fresh);
          state.playRecoveryBanner = { scope: pending, requestId: pending.requestId, status: 'unknown',
            stage: outcome.stage, committed: outcome.committed, requiresReview: outcome.requiresReview, message: outcome.message };
          render();
        }
        return;
      }
      const nextRows = fresh.messages || fresh.stShellState?.snapshot?.messages || [];
      const settlementChanged = fresh.settlementPendingTurnId !== previous?.settlementPendingTurnId
        || fresh.settlement?.status !== previous?.settlement?.status
        || fresh.settlement?.code !== previous?.settlement?.code;
      const chroniclerChanged = fresh.lwChronicler?.status !== previous?.lwChronicler?.status
        || fresh.lwChronicler?.turnId !== previous?.lwChronicler?.turnId;
      const optionsSourceChanged = fresh.agentTavern?.optionsSource !== previous?.agentTavern?.optionsSource;
      const shouldSync = nextRows.length > prevCount
        || settlementChanged
        || chroniclerChanged
        || optionsSourceChanged
        || (card.runtimeId === 'agent-tavern' && Number(fresh.revision) > Number(prevRev));
      if (shouldSync) {
        applySnapshot(card, fresh);
        render();
      }
    }).catch(() => {
      if (!stillHere() || !document.querySelector('#m-story-scroll')) return;
      const now = Date.now();
      if (now - lastVisibilityErrorAt < 15000) return;
      lastVisibilityErrorAt = now;
      showToast(pending
        ? '切回前台未能读取本轮状态，请稍候重开当前存档核对，切勿重复发送。'
        : '切回前台同步存档失败，请稍候刷新或重开本档。');
    });
  };
  const focusPluginExecListener = () => {
    if (disposed) return;
    if (supportsLocalPluginExecution(api)) void refreshLocalPluginExecution({ silent: true }).catch(() => {});
  };
  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', visibilityListener);
  }
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('focus', focusPluginExecListener);
  }
  return {
    atEditor,
    commitPersonasToBackend,
    reloadPersonas,
    async initialize() { const started = performance.now(); const boot = unwrap(await api.rpc('bootstrap', 'read'));
      const rawSyncRuntimeIds = boot?.saveCardSync?.runtimeIds ?? api?.bootstrap?.saveCardSync?.runtimeIds;
      host.saveCardSyncRuntimeIds = Array.isArray(rawSyncRuntimeIds) ? [...rawSyncRuntimeIds] : [];
      host.stShellSession = boot.capabilities?.stShellSession === true;
      host.historyPage = boot.capabilities?.historyPage;
      host.branchTree = boot.capabilities?.branchTree;
      state.host.stVariableRepairEnabled = boot.capabilities?.stVariableRepair === true;
      state.host.mediaPlacementEnabled = Boolean(api?.mediaPlugins?.layout && api?.mediaPlugins?.place);
      state.host.mediaBlockImageEnabled = Boolean(api?.mediaPlugins?.layout && api?.mediaPlugins?.generate);
      state.host.getStVarUndoForMessage = (snap, mid, opts) => stVarUndoStore.getActiveForMessage(snap, mid, opts);
      host.requestInspector = boot.capabilities?.requestInspector === true;
      host.requestInspectorDiff = boot.capabilities?.requestInspectorDiff === true;
      host.atDryRun = boot.capabilities?.atDryRun === true;
      host.stScriptUpdater = boot.capabilities?.stScriptUpdater === true;
      host.lwBranches = boot.capabilities?.lwBranches === true;
      host.lwSessionControls = boot.capabilities?.lwSessionControls === true;
      host.storyBookSkipHidden = boot.capabilities?.storyBookSkipHidden === true;
      host.stPanelGeneration = boot.capabilities?.stPanelGeneration === true;
      host.stStage = boot.capabilities?.stStage === true;
      host.stWorldbookWrite = boot.capabilities?.stWorldbookWrite === true;
      state.host.stSwipeHistoryEnabled = boot.capabilities?.stSwipeHistory === true;
      const rsInfo = describeRestoreStatus(boot);
  state.host.maintenanceAvailable = Boolean(api?.getMaintenanceClient?.()?.available);
      state.host.safeModeActive = isSafeModeActive(boot);
      state.host.safeModeSummary = rsInfo.summary;
      host.workshopPrecheck = Array.isArray(boot.capabilities?.workshopPrecheck) ? [...boot.capabilities.workshopPrecheck] : [];
      host.playProgress = boot.capabilities?.playProgress === true;
      host.writingRuntimeIds = boot.capabilities?.writingPresets?.runtimeIds;
      state.host.localPluginsEnabled = Boolean(boot.capabilities?.localPlugins && api.localPlugins?.installZip);
      state.host.archiveAuditEnabled = Boolean(boot.capabilities?.archiveAudit && api.archive?.auditArchive);
      state.host.directPlayPreflightEnabled = Boolean(boot.capabilities?.directPlayRecommendation && api.preflightCardFile);
      if (state.host.localPluginsEnabled) {
        state.localPluginsList = await listLocalPluginsSafe(api).catch(() => []);
      }
      for (const system of state.systems) system.version = boot.runtimeVersions?.[system.id === 'st' ? 'sillytavern' : system.id === 'coop' ? 'cooperative-rp-runtime' : system.id] || '';
      state.wsModelKey = '';
      await refreshLibrary(); await readSettings();
      state.wsModelKey ||= state.activeModelKey;
      state.gaModelKey ||= state.activeModelKey;
      render();
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      window.dispatchEvent(new CustomEvent('rph:startup-stage', { detail: { stage: 'plugins', label: '正在准备插件…', elapsedMs: Math.round(performance.now() - started), status: 'loading' } }));
      state.wsMilestonesByCard = {}; state.wsHarnessState = {}; state.wsHarnessBySession = {}; state.wsInteractionsByCard = {};
      state.atDiagnosticsByCard = {}; state.gaSessions = []; state.wsSessionsByCard = {};
      try {
        const features = unwrap(await api.workshop('bootstrap', {}));
        host.novelEnabled = features?.novelEnabled === true;
        host.atRulesEnabled = features?.atRulesEnabled === true;
      } catch (error) { report(error); }
      try {
        const { projects } = unwrap(await api.workshop('listProjects', { runtimeId: 'sillytavern', summaries: true }));
        const projectList = Array.isArray(projects) ? projects : (Array.isArray(projects?.projects) ? projects.projects : []);
        for (const project of projectList) if (!host.projects[`project::${project.projectId}`]) addGuidedProject(project);
      } catch (error) { report(error); }
      if (api.workshopSkills?.listDrafts) {
        try {
          const draftLists = await Promise.all(
            ['sillytavern', 'agent-tavern', 'cooperative-rp-runtime'].map(runtimeId =>
              api.workshopSkills.listDrafts({ runtimeId }).then(res => unwrap(res)).catch(() => null)
            )
          );
          for (const res of draftLists) {
            for (const entry of (res?.drafts || [])) addNativeDraft(entry);
          }
        } catch (error) { report(error); }
      }
      const [media, audio, translation, mediaSettings, audioLibrary, translationSettings] = await Promise.all([
        api.mediaPlugins.read(), api.sceneAudio.read(), api.translation.read(), api.mediaPlugins.readSettings(), api.sceneAudio.library(), api.translation.readSettings()]);
      host.plugins = { media: unwrap(media), audio: unwrap(audio), translation: unwrap(translation) };
      const mediaSettingsVal = unwrap(mediaSettings);
      const mediaFlags = mediaSettingsVal?.pluginFlags;
      for (const plugin of state.plugins) {
        if (plugin.id === 'plg-image-gen' || plugin.id === 'plg-ambient-tts') {
          plugin.enabled = typeof mediaFlags?.[plugin.id] === 'boolean' ? mediaFlags[plugin.id] : host.plugins.media?.mediaPlugins === 'on';
        }
        if (/bgm/.test(plugin.id)) plugin.enabled = host.plugins.audio?.sceneAudio === 'on';
        if (/trans/.test(plugin.id)) plugin.enabled = host.plugins.translation?.translation === 'on';
      }
      const providers = mediaSettingsVal?.providers || [];
      const image = providers.find(provider => provider.kind === 'image'), tts = providers.find(provider => provider.kind === 'tts');
      providerForms.load('image', image);
      state.imgPromptWriter = mediaSettingsVal?.imagePromptMode === 'on';
      state.imgStyle = imageStyles[mediaSettingsVal?.imageStyle ?? 'natural'];
      state.tts.url = tts?.endpoint || ''; state.tts.model = tts?.model || ''; state.tts.provider = tts?.provider || 'openai-compatible'; state.tts.voice = tts?.voice || '';
      state.tts.dialogueOnly = Boolean(tts?.dialogueOnly);
      state.bgm.tracks = normalizeSceneAudioTracks(unwrap(audioLibrary)?.tracks);
      if (api.sceneAudio?.readSettings) {
        const bgmSet = await api.sceneAudio.readSettings().catch(() => null);
        if (bgmSet?.settings) {
          state.bgm.autoMatch = Boolean(bgmSet.settings.autoMatch);
          state.bgm.minHoldTurns = Number(bgmSet.settings.minHoldTurns ?? 0);
          if (typeof bgmSet.settings.volume === 'number') state.bgm.bgmVol = bgmSet.settings.volume;
          if (typeof bgmSet.settings.sfxVolume === 'number') state.bgm.sfxVol = bgmSet.settings.sfxVolume;
          if (typeof bgmSet.settings.fadeSec === 'number') state.bgm.fadeSec = bgmSet.settings.fadeSec;
          state.bgm.playlists = Array.isArray(bgmSet.settings.playlists) ? bgmSet.settings.playlists : [];
        }
      }
      const settings = unwrap(translationSettings);
      providerForms.load('translation', settings?.provider);
      translationOptions = settings?.options ?? {};
      state.trans.dir = settings?.options?.direction === 'from-chinese' ? 'to-english' : 'to-chinese'; state.trans.mode = settings?.options?.view || 'bilingual';
      state.trans.scope = settings?.options?.scope ?? 'all';
      state.trans.cacheEnabled = settings?.options?.cacheEnabled !== false;
      state.trans.cacheCount = Number(settings?.cacheStats?.count || 0);
      const [ctxSet, wrSet, vbSet, lwSet] = await Promise.all([
        api.contextInsight?.readSettings ? api.contextInsight.readSettings().catch(() => null) : Promise.resolve(null),
        api.webResearch?.readSettings ? api.webResearch.readSettings().catch(() => null) : Promise.resolve(null),
        api.visionBridge?.readSettings ? api.visionBridge.readSettings().catch(() => null) : Promise.resolve(null),
        api.lwTrainer?.readSettings ? api.lwTrainer.readSettings().catch(() => null) : Promise.resolve(null)
      ]);
      if (ctxSet) {
        const p = state.plugins.find(row => row.id === 'plg-dsh-context');
        if (p && typeof ctxSet.enabled === 'boolean') p.enabled = ctxSet.enabled;
        if (typeof ctxSet.warnPct === 'number') state.dshContextWarnPct = ctxSet.warnPct;
        if (typeof ctxSet.showContextRing === 'boolean') state.dshContextShowRing = ctxSet.showContextRing;
        if (typeof ctxSet.showCachePill === 'boolean') state.dshContextShowCache = ctxSet.showCachePill;
      }
      if (wrSet) {
        state.webResearch = { ...wrSet };
        state.wsWebResearchEnabled = Boolean(wrSet.enabled);
        const p = state.plugins.find(row => row.id === 'plg-web-research');
        if (p) p.enabled = Boolean(wrSet.enabled);
      }
      if (vbSet) {
        state.visionBridge = { ...vbSet };
        const p = state.plugins.find(row => row.id === 'plg-vision-bridge');
        if (p) p.enabled = Boolean(vbSet.enabled);
      }
      if (lwSet) {
        state.lwTrainerState = { ...(state.lwTrainerState || {}), enabled: Boolean(lwSet.enabled) };
        const p = state.plugins.find(row => row.id === 'plg-lw-trainer');
        if (p) p.enabled = Boolean(lwSet.enabled);
      }
      await refreshLocalPluginExecution({ silent: true }).catch(() => {});
      await memoryLayer2.refreshPersonal().catch(() => {});
      state.personalMemories = [...memoryLayer2.state.entries];
      state.personalTrash = [...memoryLayer2.state.trash];
      const [pmSet, stRd, atRd] = await Promise.all([
        api.personalMemory?.readSettings ? api.personalMemory.readSettings().catch(() => null) : Promise.resolve(null),
        api.engineConfig?.readRenderDepth ? api.engineConfig.readRenderDepth({ runtimeId: 'sillytavern' }).catch(() => null) : Promise.resolve(null),
        api.engineConfig?.readRenderDepth ? api.engineConfig.readRenderDepth({ runtimeId: 'agent-tavern' }).catch(() => null) : Promise.resolve(null)
      ]);
      if (typeof pmSet?.applyPlayerMemoryToPlay === 'boolean') state.applyPlayerMemoryToPlay = pmSet.applyPlayerMemoryToPlay;
      state.renderDepthByRuntime = {
        sillytavern: stRd && Object.hasOwn(stRd, 'renderDepth') ? stRd.renderDepth : null,
        'agent-tavern': atRd && Object.hasOwn(atRd, 'renderDepth') ? atRd.renderDepth : null
      };
      if (!disposed) render();
    },
    handleAction, handleInput, beforeRoute, afterRender, sendPlayMessage, saveChanged, closeTrial, restoreSaveSync, refreshLibrary, refreshLocalPluginExecution, roleSlotEditor: saveSlots, lwInput, playDraftKeyFor: host.playDraftKeyFor, readPlayDraft: host.readPlayDraft, editPlayDraft: host.editPlayDraft, notifyPanelDraftFilled, ensureStWorldbookPage: loadStWorldbookPage, ensureWorkshopLoaded: loadWorkshop, saveWorkshopCard: (card) => saveWorkshop(card), updateStWbDraftField, addStWbDraftKey, removeStWbDraftKey, syncBgmVolume, saveBgmRangeSetting, isEligibleEditChatCard: host.isEligibleEditChatCard, enterWorkshopEditChats, createWorkshopBlankChat, selectWorkshopEditChat, bumpWsDraftEditGen, callWorkshopCardState: host.callWorkshopCardState, hasUnsavedWorkshopWholeCard: host.hasUnsavedWorkshopWholeCard, syncWorkshopCardAfterStateSave: host.syncWorkshopCardAfterStateSave,
    async afterAction(name) {
      if (/^ws-(?:add-greeting|del-greeting|gr-promote|wb-(?:add|del)|rx-(?:add|del|move)|sc-(?:add|del|btn-add|btn-del|btn-toggle)|var-(?:add|del))$/.test(name)) await saveWorkshop(getCard(state.wsCardId));
      if (['set-theme', 'set-theme-mode', 'set-reading-mode', 'toggle-reading-mode', 'toggle-day-night', 'toggle-pin-card', 'persona-use', 'persona-save', 'persona-del', 'persona-add'].includes(name)) {
        if (['set-theme', 'set-theme-mode', 'toggle-day-night'].includes(name)) {
          lwStageV2.pushTheme(document.documentElement.dataset.themeMode === 'dark' ? 'dark' : 'light');
        }
        if (api?.uiPrefs?.savePersonas && ['persona-use', 'persona-save', 'persona-del', 'persona-add'].includes(name)) return;
        await savePrefs();
      }
    },
    dispose() {
      if (disposed) return;
      stopActiveBgmPlayback();
      releasePendingInput();
      disposed = true;
      playDrafts.dispose?.();
      api.play?.navigation?.invalidate();
      stopReadingProgress?.();
      stopStPreview?.();
      lazyCoverLoader.dispose();
      void lwStageV2.unmount();
      api.onStShellSnapshot?.(null);
      void api.mountStSessionTemplate?.();
      atRuleReview?.close();
      const trial = host.trial;
      if (trial) {
        host.trial = null;
        clearTrialDisplay(trial);
        if (!trial.closing) void api.workshopTrial.close(playInput(trial.card)).catch(() => {});
      } else atDisplay.clear();
      window.removeEventListener('message', messageListener);
      if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
        document.removeEventListener('visibilitychange', visibilityListener);
      }
      if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
        window.removeEventListener('focus', focusPluginExecListener);
      }
      if (turnBusyCount > 0) {
        turnBusyCount = 0;
        try { globalThis.RPHAndroidShell?.setTurnBusy?.(false, ''); } catch {}
      }
      void panelVirtualizer.reset();
      void unmountStageAppEntries({ clearHost: false });
      void panelLifecycle.unmountPanels({ closeHelpers: true });
    }
  };
}

import { draftKey, historyInput, readingButtons, supportsHistory } from '../runtime-shell/play-history-session.mjs';
import { checkFeedbackFile } from '../runtime-shell/feedback-files.mjs';
import {
  HELP_CONTACT,
  openHelpContactGroup,
  prepareFeedbackPreview,
  canCopyReviewedFeedback,
  formatFeedbackCopyNotice
} from '../runtime-shell/help-contact.mjs';
import { DEFAULT_READING_THEME, runThemeTransition } from '../runtime-shell/reading-surface.mjs';
import { promptDraft, updateBlock } from '../runtime-shell/st-prompt-blocks.mjs';
import { backgroundOptions, modelChoice, selectedWriter, playableModelKeys } from '../runtime-shell/role-model-client.mjs';
import { useRolePreset } from '../runtime-shell/role-preset.mjs';
import { canChooseWritingPreset, writingLabel, naturalWritingLabel, QUICK_WRITING_PRESETS } from '../runtime-shell/play-writing.mjs';
import { createPlayWorldbook } from '../runtime-shell/play-worldbook.mjs';
import { createHelpReader } from '../runtime-shell/help-reader.mjs';
import { handleModalSurfaceBack } from '../runtime-shell/modal-surface.mjs';
import { saveExportBlob } from '../runtime-shell/file-export.mjs';
import { formatPngImportSelection } from '../runtime-shell/png-import-selection.mjs';
import { createFriendBetaExperience, squareAvatar, scrollLastMessage, greetingTitle, saveTitle } from '../runtime-shell/friend-beta-experience.mjs';
import { MOBILE_MODULES } from './modules.mjs';
import { settlementTurnId } from '../runtime-shell/settlement-diagnostic.mjs';
import { atEditForm, atSettlementIssue, canEditAt } from '../v17-desktop-ui/at-message-actions.mjs';
import {
  createWorkshopCardStateStore,
  resolveWorkshopCardStateScope,
  renderWorkshopCardStatePanelHtml
} from '../v17-desktop-ui/workshop-card-state-editor.mjs';
import {
  supportsTurnStateChanges,
  extractTurnStateChangesIdentity,
  openTurnStateChangesInspector
} from '../runtime-shell/turn-state-changes-inspector.mjs';
import { samePlayRecoveryScope, describeStagedRecoveryBanner } from '../runtime-shell/play-recovery.mjs';
import { sameExactStInterruptedScope } from '../v17-desktop-ui/st-interrupted-recovery.mjs';
import {
  resolveInlineDialogKeyAction,
  createOneShotDialogGuard
} from '../v17-desktop-ui/inline-dialog-helpers.mjs';
import { describeBundledPluginBadge } from '../v17-desktop-ui/scene-audio-helpers.mjs';
import {
  attachAuthorNoticeListener,
  createAuthorNoticeBanner
} from '../v17-desktop-ui/author-notice-helpers.mjs';
import { buildExportedWorldbookPayload } from '../v17-desktop-ui/worldbook-export-helpers.mjs';
import {
  prepareGuardedWorldbookExport,
  normalizeCardExternalAccess,
  formatCardExternalAccessSummary
} from '../v17-desktop-ui/external-access-helpers.mjs';
import {
  createInteractivePanelPreviewHost,
  resolveStOriginalCardPreviewContext
} from '../v17-desktop-ui/interactive-panel-preview-mount.mjs';
import {
  partitionMessageMediaAttachments,
  formatMediaAttachmentLabel,
  TURN_IMAGE_COUNTS,
  TURN_IMAGE_RESOLUTIONS,
  TURN_IMAGE_ASPECT_RATIOS,
  computeMessageFloorFingerprint,
  captureTurnMediaTarget,
  isTurnMediaTargetStillCurrent,
  findMatchingAudioAttachment,
  planTurnMediaParagraphPlacement
} from '../v17-desktop-ui/media-attachments-helpers.mjs';
import { formatSessionTotalsCache, formatSessionTurnCache } from '../v17-desktop-ui/context-insight-format.mjs';
import { buildStPromptPreviewRows } from '../v17-desktop-ui/st-preset-audit-helpers.mjs';
import { resolveStViewedPreset } from '../v17-desktop-ui/engine-diy-helpers.mjs';
import { parseLwnScene } from '../v17-desktop-ui/lwn-scene-helpers.mjs';
import {
  resolveSnapshotTurnCount,
  formatLwBranchDisplayTitle,
  summarizeLwBranchRevisionBadge
} from '../v17-desktop-ui/lwn-scene-helpers.mjs';
import { exportFullHistoryMessages } from '../v17-desktop-ui/session-export-helpers.mjs';
import { formatUnavailableSaveReason } from '../v17-desktop-ui/inspect-saves.mjs';
import { auditAtStateSchemaLinkage } from '../v17-desktop-ui/workshop-state-linkage.mjs';
import * as workshopSession from '../v17-desktop-ui/workshop-session.mjs';
import { parseImportedWorldbookJson } from '../v17-desktop-ui/workshop-session.mjs';
import { saveWorkshopInputDraft, clearWorkshopInputDraft } from '../v17-desktop-ui/workshop-run-recovery.mjs';
import { applyTranslationPartsToText, resolveTranslatedPlainProse } from '../v17-desktop-ui/translation-segments-helpers.mjs';
import {
  getStRepairTarget,
  formatStVariableUpdateBadge
} from '../runtime-shell/st-variable-repair.mjs';
import { localTemplates, sameTemplateSource } from '../runtime-shell/template-choice.mjs';
import { bindTemplateSwitch, hasActionablePlayDiagnostics, needsLocalTemplate, summarizePlayDiagnostics } from '../v17-desktop-ui/template-view.mjs';
import { mountWorkRemoteAccess, renderRemoteIntent } from '../runtime-shell/work-remote-access.mjs';
import {
  isFormalLwSnapshot,
  buildLwSessionScope,
  isLwChroniclerBusy,
  formatLwBranchMeta
} from '../runtime-shell/lw-session-controls.mjs';
import { interactionCapabilities } from '../runtime-shell/at-panel-dispatch.mjs';
import {
  brandAsset,
  inlineBrandHtml,
  PERSONA_AVATAR_PRESETS,
  getAmbientBackdropById,
  getPersonaAvatarById,
  getPluginCardArt
} from './brand-assets.mjs';
import {
  DEFAULT_THEME_FAMILY,
  DEFAULT_THEME_MODE,
  resolveThemeState,
  detectSystemPrefersDark
} from '../v17-desktop-ui/theme-system.mjs';
import { createInitialHelpState } from '../v17-desktop-ui/help-center-content.mjs';
import { applyOnboardingPreset } from '../v17-desktop-ui/onboarding-presets.mjs';
import { renderPortableBackupStatusHTML } from '../v17-desktop-ui/portable-backup-status.mjs';
import {
  describeAtAuthorStateReceipt,
  renderAtAuthorStateOptInHTML
} from '../v17-desktop-ui/at-author-state-optin.mjs';
import { createMobileHost, createMobileProviderForms } from './host.mjs';
import { formatAnchorClock } from '../v17-desktop-ui/lw-stage-v2-client.mjs';
import { newSaveLabels } from '../v17-desktop-ui/new-save-openings.mjs';
import { lwRuleChoices, lwTiers, lwTierHelp, lwPresetForSave, activeLwPreset } from '../runtime-shell/play-options.mjs';
import { renderWorkshopSheet, workshopPermissions } from './workshop-draft.mjs';
import { createNovelWorkshop } from '../v17-desktop-ui/novel-workshop.mjs';
import { mountMobileExternalMigrationPage } from './external-migration.mjs';
import { normalizeWorldbookKeys, renderMobileMarkdown, engineBadge, expandGreeting, createCardSnapshot, restoreCardSnapshot, switchVisibleBranch } from './fixes.mjs';
import {
  primaryMemoryCollections,
  hasSourcesCollection,
  memoryCollectionLabel,
  memoryRoleLabel,
  memoryAttributionBadges,
  hasCapabilityAction,
  hasItemAction,
  canToggleRecallOnNote
} from '../v17-desktop-ui/rph-memory-client.mjs';
function inlineImages(root) { for (const image of root.querySelectorAll('img[src^="assets/"]')) image.src = brandAsset(image.getAttribute('src')); }
export async function initV27MobileApp({ root, bootstrap = {}, api, data = {} }) {
  const events = new AbortController();
  const nativeDocument = root.ownerDocument;
  const document = new Proxy(nativeDocument, { get(target, key) {
    if (key === 'addEventListener') return (type, listener, options = {}) => target.addEventListener(type, listener, { ...(typeof options === 'boolean' ? { capture: options } : options), signal: events.signal });
    const value = Reflect.get(target, key, target); return typeof value === 'function' ? value.bind(target) : value;
  } });
  const hostMode = Boolean(bootstrap.instanceId || window.__RPH_02_BOOTSTRAP__);
  const isExternalMigrationAvailable = () => Boolean(hostMode && api?.externalMigration?.getCapabilities?.().available);
  let host;
  let suppressMobilePanelFillToast = false;
  let exportSessionBusy = false;
  let novelWorkshop;
  let stPanelPreviewHost = null;
  let externalMigrationPage;
  let lastPlayStreamSignature;

  const raw = data;
  const MOD = MOBILE_MODULES;
  const clone = (v) => JSON.parse(JSON.stringify(v));

  const SVG = {
    back: `<svg class="m-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"/></svg>`,
    search: `<svg class="m-icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>`,
    plus: `<svg class="m-icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>`,
    grid: `<svg class="m-icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/></svg>`,
    list: `<svg class="m-icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/></svg>`,
    dots: `<svg class="m-icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/></svg>`,
    chevron: `<svg class="m-icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>`,
    undo: `<svg class="m-icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/></svg>`,
    close: `<svg class="m-icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>`,
    spark: `<svg class="m-icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3Z"/></svg>`,
    edit: `<svg class="m-icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>`,
    trash: `<svg class="m-icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>`,
    bolt: `<svg class="m-icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="M13 2 3 14h9l-1 8 10-12h-9l1-8Z"/></svg>`,
    check: `<svg class="m-icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>`,
    checkList: `<svg class="m-icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.95" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="2.5" width="19" height="19" rx="4"/><path d="m7.6 12.2 3 3 5.8-6.2"/></svg>`,
    upload: `<svg class="m-icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>`,
    download: `<svg class="m-icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>`,
    history: `<svg class="m-icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l3 2"/></svg>`,
    newChat: `<svg class="m-icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.375 2.625a2.121 2.121 0 1 1 3 3L12 15l-4 1 1-4Z"/></svg>`,
    copy: `<svg class="m-icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>`,
    fork: `<svg class="m-icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="18" r="3"/><circle cx="6" cy="6" r="3"/><circle cx="18" cy="6" r="3"/><path d="M18 9v2a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V9"/><path d="M12 12v3"/></svg>`,
    regen: `<svg class="m-icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>`,
    refresh: `<svg class="m-icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 0 1 15.5-6.36L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-15.5 6.36L3 16"/><path d="M8 16H3v5"/></svg>`,
    image: `<svg class="m-icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2.5"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/></svg>`,
    volume: `<svg class="m-icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>`,
    translate: `<svg class="m-icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="m5 8 6 6"/><path d="m4 14 6-6 2-3"/><path d="M2 5h12"/><path d="M7 2h1"/><path d="m22 22-5-10-5 10"/><path d="M14 18h6"/></svg>`,
    user: `<svg class="m-icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="4"/><path d="M20 21a8 8 0 0 0-16 0"/></svg>`,
    key: `<svg class="m-icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="7.5" cy="15.5" r="4.5"/><path d="m11 12 9-9"/><path d="m16 7 3 3"/><path d="m19 4 2 2"/></svg>`,
    palette: `<svg class="m-icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="13.5" cy="6.5" r=".8" fill="currentColor"/><circle cx="17.5" cy="10.5" r=".8" fill="currentColor"/><circle cx="8.5" cy="7.5" r=".8" fill="currentColor"/><circle cx="6.5" cy="12.5" r=".8" fill="currentColor"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.9 0 1.6-.7 1.6-1.6 0-.4-.2-.8-.4-1.1-.3-.3-.4-.7-.4-1.1 0-.9.7-1.6 1.6-1.6H16c3.3 0 6-2.7 6-6 0-4.9-4.5-8.6-10-8.6Z"/></svg>`,
    link: `<svg class="m-icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>`,
    archive: `<svg class="m-icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="5" rx="1.5"/><path d="M4 9v9a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9"/><path d="M10 13h4"/></svg>`,
    help: `<svg class="m-icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 2-3 4"/><path d="M12 17.5h.01"/></svg>`,
    book: `<svg class="m-icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>`,
    sun: `<svg class="m-icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>`,
    moon: `<svg class="m-icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>`,
    camera: `<svg class="m-icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3Z"/><circle cx="12" cy="13" r="3.5"/></svg>`,
    music: `<svg class="m-icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>`,
    brain: `<svg class="m-icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="M9.5 2A2.5 2.5 0 0 1 12 4.5v15a2.5 2.5 0 0 1-4.96.44 2.5 2.5 0 0 1-2.96-3.08 3 3 0 0 1-.34-5.58 2.5 2.5 0 0 1 1.32-4.24 2.5 2.5 0 0 1 4.44-1.54Z"/><path d="M14.5 2A2.5 2.5 0 0 0 12 4.5v15a2.5 2.5 0 0 0 4.96.44 2.5 2.5 0 0 0 2.96-3.08 3 3 0 0 0 .34-5.58 2.5 2.5 0 0 0-1.32-4.24 2.5 2.5 0 0 0-4.44-1.54Z"/></svg>`,
    code: `<svg class="m-icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg>`,
    paperclip: `<svg class="m-icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48"/></svg>`,
    layers: `<svg class="m-icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/></svg>`,
    target: `<svg class="m-icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5" fill="currentColor"/></svg>`,
    maximize: `<svg class="m-icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M21 8V5a2 2 0 0 0-2-2h-3"/><path d="M3 16v3a2 2 0 0 0 2 2h3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/></svg>`,
    sendArrow: `<svg class="m-icon-sm m-send-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5"/><path d="m5 12 7-7 7 7"/></svg>`,
    stopSquare: `<svg class="m-icon-sm m-stop-icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6.5" y="6.5" width="11" height="11" rx="2.5"/></svg>`,
    settings: `<svg class="m-icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.08a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"/></svg>`,
    sliders: `<svg class="m-icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><line x1="4" y1="6" x2="20" y2="6"/><circle cx="9" cy="6" r="2.2" fill="var(--bg-elevated, #fff)"/><line x1="4" y1="12" x2="20" y2="12"/><circle cx="15.5" cy="12" r="2.2" fill="var(--bg-elevated, #fff)"/><line x1="4" y1="18" x2="20" y2="18"/><circle cx="10.5" cy="18" r="2.2" fill="var(--bg-elevated, #fff)"/></svg>`,
    bookOpen: `<svg class="m-icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M2 5.5A2.5 2.5 0 0 1 4.5 3H10a2 2 0 0 1 2 2v14.5a1.5 1.5 0 0 0-1.5-1.5H2Z"/><path d="M22 5.5A2.5 2.5 0 0 0 19.5 3H14a2 2 0 0 0-2 2v14.5a1.5 1.5 0 0 1 1.5-1.5H22Z"/></svg>`
  };

  // ==================== APP STATE ====================
  const state = {
    defaultFullCardInteractive: true,
    applyPlayerMemoryToPlay: true,
    renderDepthByRuntime: { sillytavern: null, "agent-tavern": null },
    memorySearchQuery: "",
    memoryStatusFilter: "all",
    pluginsCategoryFilter: "all",
    pluginsSearchOpen: false,
    pluginsSearch: "",
    helpFeedbackAttachments: [],
    helpFeedbackZipReceipt: null,
    previewMode: "frame",
    tab: "play",
    routeStack: [],
    drawerOpen: false,
    sheet: null,
    centerModal: null, // { type: 'msg-actions', msgId }
    topDropdown: null, // null | 'play-engine' | 'ws-engine' | 'play-collections' | 'ws-sub'
    scrollPositions: {},
    wsAutoSaveLabel: "已自动保存",
    sessionSearch: "",
    refPickerSearch: "",
    wsRefCardIds: [],
    wsAttachments: [],
    gaRefCardIds: [],
    gaAttachments: [],
    playAttachments: [],

    // Tab 1 Play Home batch selection & message tap reveal
    playBatchMode: null, // null | 'export' | 'delete'
    playBatchIds: [],
    revealedMsgId: null,

    // Help feedback form state
    clientVersion: "v0.2.5",
    helpFeedback: { category: "界面显示", text: "", includeDiag: true },
    pluginVerified: {},
    appearanceSubTab: "theme",
    wsLastManualSubByCard: {},
    wsSkillTasks: {},
    ttsVoiceCatalog: { status: "idle", provider: "", source: "", voices: [], query: "", error: "" },
    ttsPreviewAudioUrl: "",
    bgmSelectedWorkKey: "",
    // Theme & Appearance
    theme: DEFAULT_THEME_FAMILY,
    themeModePref: DEFAULT_THEME_MODE,
    localPluginsMasterEnabled: true,
    helpCenterState: createInitialHelpState(),
    wsCustomGroups: [],
    wsCardGroupMap: {},
    storySize: 17,
    readingMode: "novel",
    showActionChoices: true,
    customBgEnabled: false,
    ambientPresetId: "",
    customBgDataUrl: "",
    customBgOpacity: 0.48,

    // Personas
    userPersonas: clone(raw.userPersonas || [
      { id: "p-1", name: "旅人 · 陆迟", tag: "默认身份", desc: "习惯随身携带旧笔记本与黄铜指南针的调查者，言辞克制。" },
      { id: "p-2", name: "雪夜来客", tag: "古风 / 奇幻", desc: "来自北境钟楼的远行者，对旧物与失约之谜格外敏感。" }
    ]),
    activePersonaId: (raw.userPersonas && raw.userPersonas[0] && raw.userPersonas[0].id) || "p-1",
    editingPersonaId: null,
    personaEditDraftsById: {},
    personaPersistenceState: "unsaved-placeholder",
    personaDraftSeq: 0,
    personaEditSessionSeq: 0,
    personaUploadToken: 0,

    // Providers & Models
    providers: clone(raw.providers || []),
    fetchedCatalog: clone(raw.fetchedModelCatalog || {}),
    activeModelKey: "prov-yizhichun::claude-sonnet-4",
    wsModelKey: "prov-yizhichun::gpt-6-luna",
    gaModelKey: "prov-yizhichun::claude-sonnet-4",
    activeProviderDetailId: null,
    provKeyVis: false,
    addModelProviderId: null,
    addModelSelected: [],
    addModelSearch: "",
    addModelCustomOpen: false,
    addModelCustomVal: "",

    // Tab 1: Play + Works Fusion
    cards: clone(raw.cards || []),
    systems: clone(raw.systems || []),
    collections: clone(raw.worksCollections || []).filter((c) => c.id !== "col-fav" && !String(c.name || "").includes("收藏")),
    pinnedCardIds: ["card-clockmaker"],
    playEngineFilter: "all", // 'all' | 'st' | 'agent-tavern'
    swipedKey: null,
    lastDeletedCard: null,
    playViewMode: "list",
    playSearchOpen: false,
    playSearch: "",
    activeCollectionId: "all",
    editingCollectionId: null,
    editingCollectionCardIds: [],

    // Story Room
    activeCardId: "card-clockmaker",
    activeMsgActionsId: null,
    plusTrayOpen: false,
    showThinking: false,
    playCoverBgEnabled: true,
    sandboxTrialCardId: null,
    sandboxSyncApplied: false,
    sandboxTrialLog: [],
    sandboxTrialSummary: "",
    isStreaming: false,
    streamTimer: null,
    playVisibleFloorLimitByCard: {},
    playUserScrolledUp: false,
    playHasUnreadReply: false,
    wsPlayOrigin: null,
    wsDraftPrefill: null,
    atModelHabits: { enabled: false, familyOverride: "auto" },
    sessionWritingPresetByCard: {},
    cardSafetyById: {},
    importDraft: null,
    cardPluginQuick: { image: true, tts: false, bgm: false, translate: false },

    // Current Card Memory
    memoriesBySystem: clone(raw.memoriesBySystem || {}),
    memoryCategory: "all",
    memoryOnlyRecalled: false,
    memoryLayer: "story",
    storyMemoryV1: { active: false },
    workshopMemoryView: { scopeKey: "", cardId: "", cardTitle: "", styleItems: [], memoItems: [], loading: false, loaded: false },
    personalMemories: [],
    personalTrash: [],
    personalCuratePreview: null,
    lastArchiveDeduplicationId: null,
    lwTrainerState: { enabled: false, difficultyMode: "hardcore", audit: { assisted: false, patchCount: 0, directiveCount: 0, recentLogs: [] }, pendingDirectives: [] },
    webResearch: { enabled: false, provider: "searxng", endpoint: "" },
    visionBridge: { enabled: false, provider: "openai-compatible", endpoint: "", model: "" },
    wsWebResearchEnabled: false,
    contextInsightSnapshot: null,
    playCardDiagnostics: {},

    // Tab 2: Workshop (Engine -> Card List -> Card Studio -> Subpages)
    wsEngineId: "st", // 'st' | 'agent-tavern' | 'agent'
    wsEngineManuallySelected: false,
    wsActiveCollectionId: "all",
    wsSearchOpen: false,
    wsSearch: "",
    wsCardId: "card-clockmaker",
    wsTargetCurrent: true,
    wsPermMode: "ask_major",
    wsUndoStack: [],
    wsActiveGreetingIdx: null,
    wsActiveWbId: null,
    wsWbGroup: "all",
    wsWbSearch: "",
    wsActiveRxId: null,
    wsActiveRxKey: null,
    wsActiveScId: null,
    wsComparePct: 50,
    wsHudOpen: false,
    wsHarnessState: {},
    wsHarnessBySession: {},
    wsInteractionsByCard: {},
    wsInteractionDrafts: {},
    wsMilestonesByCard: {},
    wsMilestoneRevisionByCard: {},
    wsPendingRollbackByCard: {},
    atDiagnosticsByCard: {},
    lwBuiltins: [],
    lwActivePresetId: "",
    wsRegexInput: "",
    wsSessionsByCard: {},
    activeWsSessionByCard: {},
    activeGaSessionId: "ga-s-cur",

    // Tab 3: Extensions
    extSub: "shares",
    extGenre: "全部",
    extSearchOpen: false,
    extSearch: "",
    communityShares: clone(raw.communityShares || []),

    // Tab 4: Engines (Full ST 1.19 + TavernHelper 4.12 + AT Parity)
    engineTab: "st",
    stGlobal: {
      contextSize: 32768,
      maxTokens: 2048,
      freqPenalty: 0.1,
      presPenalty: 0.05,
      stream: true,
      writingPresetDefault: "",
      writingPresets: QUICK_WRITING_PRESETS,
      blocks: promptDraft({}),
      globalWorldbooks: [
        {
          id: "gwb-1",
          name: "全局文学防套话词典",
          entries: 18,
          selected: true,
          items: [
            { comment: "禁止油腻套话与旁白说教", content: "避免“嘴角勾起一抹不易察觉的弧度”“空气仿佛凝固了”等机械套句，改用具体物件与动作描写。" },
            { comment: "严禁替玩家续写动作与台词", content: "当动作轮到 {{user}} 决定时及时收束镜头，不代写 {{user}} 的发言与选择。" },
            { comment: "中文对白节奏规范", content: "对白与动作交错排布，短句推进冲突，长句留给环境氛围。" }
          ]
        },
        {
          id: "gwb-2",
          name: "通用中文标点与对话格式规范",
          entries: 6,
          selected: false,
          items: [
            { comment: "统一全角引号与破折号", content: "人物对白使用“”或「」，不使用半角英文双引号混排。" },
            { comment: "段落呼吸感控制", content: "每段正文控制在 2–4 句，避免整屏无换行的大段独白。" }
          ]
        }
      ],
      gwbPreview: null,
      stCompat: {
        relaxedDisplayTags: true,
        trustCardUi: false
      },
      wiScanDepth: 4,
      wiBudgetPct: 25,
      wiBudgetCap: "",
      wiMaxRecursionSteps: "",
      wiStrategy: "character_first",
      wiRecursive: "",
      wiIncludeNames: true,
      wiCaseSensitive: "",
      wiMatchWholeWords: "",
      wiUseGroupScoring: true,
      wiOverflowAlert: false,
      scopedRegexGranted: true,
      stPromptPreviewOpen: false,
      globalScripts: [
        { id: "gs-1", name: "MVU 全局变量同步护航", desc: "兼容酒馆助手 MVU 变量读写事件", enabled: true },
        { id: "gs-2", name: "移动端重 UI 面板自适应缩放", desc: "自动将宽表格面板压缩到手机屏宽", enabled: true }
      ],
      thRender: {
        enabled: true,
        depth: 6,
        collapseCodeBlock: "frontend_only",
        ignoreHidden: true,
        optimizeHljs: true,
        useBlobUrl: false,
        cleanupProtector: true,
        allowStreaming: false
      },
      thOptimize: {
        betterMessageToLoad: true,
        betterCharacterUpdate: true,
        betterCharacterExport: true,
        forceRecommendedWi: false,
        maximizePresetContext: true,
        disableIncompatibleOption: true
      }
    },

    // Tab 5: Plugins (Full 5-Plugin Parity)
    plugins: clone(raw.plugins || []),
    dshContextShowCache: true,
    dshContextShowRing: true,
    dshContextWarnPct: 80,
    imgPluginSub: "channel",
    imgPromptWriter: true,
    imgChannel: "novelai",
    imgStyle: "厚涂",
    imgModelId: "nai-diffusion-4-5-full",
    imgRatio: "3:4",
    imgUrl: "https://image.novelai.net",
    imgRetention: "machine",
    imgTestPrompt: "winter night clockmaker shop, warm desk lamp, silver-haired artisan repairing pocket watch, impasto anime illustration",
    imgTestOutput: null,
    nai: {
      model: "nai-diffusion-4-5-full",
      sampler: "k_euler_ancestral",
      ucPreset: "0",
      steps: 28,
      scale: 5.5,
      cfgRescale: 0.15,
      seed: -1,
      negativePrompt: "lowres, bad anatomy, watermark, text, blurry",
      prefixOn: true,
      artistPreset: "cinematic-anime",
      quality: "high",
      posPrefix: "masterpiece, very aesthetic, intricate lighting"
    },
    tts: {
      provider: "siliconflow",
      model: "FunAudioLLM/CosyVoice2-0.5B",
      voice: "alex",
      url: "https://api.siliconflow.cn/v1",
      dialogueOnly: true,
      testText: "外头雪大，您带来的是停住的表，还是放不下的旧事？",
      testReady: false
    },
    bgm: {
      bgmVol: 48,
      sfxVol: 62,
      muted: false,
      autoMatch: true,
      playingId: null,
      tracks: [
        { id: "tr-1", kind: "BGM", name: "雪夜壁炉与老座钟", keywords: "当铺, 怀表, 冬夜" },
        { id: "tr-2", kind: "BGM", name: "雾港低频潮汐", keywords: "海雾, 灯塔, 观测站" },
        { id: "tr-3", kind: "SFX", name: "雨敲铜窗与风声", keywords: "雨夜, 窗户, 悬疑" }
      ]
    },
    trans: {
      provider: "openai-compatible",
      dir: "to-chinese",
      mode: "bilingual",
      apiKey: "",
      cacheOn: false,
      cacheCount: 0
    },
    naiPresets: [
      { id: "nai-pr-cinematic", name: "雪夜电影厚涂", model: "nai-diffusion-4-5-full", sampler: "k_euler_ancestral", ucPreset: "0", steps: 28, scale: 5.5, cfgRescale: 0.2, seed: -1, artistPreset: "cinematic-anime", quality: "high" },
      { id: "nai-pr-watercolor", name: "淡彩书卷插画", model: "nai-diffusion-4-5-curated", sampler: "k_dpmpp_2s_ancestral", ucPreset: "1", steps: 24, scale: 5.0, cfgRescale: 0.15, seed: -1, artistPreset: "watercolor-story", quality: "standard" }
    ],
    activeNaiPresetId: "",
    hostConfig: {
      mode: "offline-zip",
      url: "http://192.168.1.10:3120",
      pairingCode: "",
      status: "当前为离线便携模式（未连接局域网电脑端）"
    }
  };

  // Normalize only missing containers/fields that must exist for editing. Never synthesize story content.
  state.cards.forEach((c) => {
    for (const branch of c.branches || []) branch.messages ||= clone((c.messages || []).slice(0, branch.floors || undefined));
    c.wsExt = {
      persona: c.wsExt?.persona ?? "",
      personality: c.wsExt?.personality ?? "",
      scenario: c.wsExt?.scenario ?? "",
      mesExample: c.wsExt?.mesExample ?? "",
      systemPrompt: c.wsExt?.systemPrompt ?? "",
      postHistory: c.wsExt?.postHistory ?? "",
      depthPromptText: c.wsExt?.depthPromptText ?? "",
      depthPromptNum: c.wsExt?.depthPromptNum ?? 4,
      depthPromptRole: c.wsExt?.depthPromptRole ?? "system",
      creatorNotes: c.wsExt?.creatorNotes ?? "",
      greetingBodies: Array.isArray(c.wsExt?.greetingBodies) ? c.wsExt.greetingBodies : (c.greetings || []).map((g) => g)
    };
    if (!Array.isArray(c.worldbook)) c.worldbook = [];
    if (!Array.isArray(c.regexes)) c.regexes = [];
    if (!Array.isArray(c.thScripts)) c.thScripts = [];
    if (!c.variables || typeof c.variables !== "object" || Array.isArray(c.variables)) c.variables = {};
  });

  // ==================== HELPERS ====================
  function cleanPluginName(p) { return String((p && p.name) || "").replace(/dsh-context\s*/gi, "").trim(); }
  function esc(str) { return String(str == null ? "" : str).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); }
  function qs(sel, root = document) { return root.querySelector(sel); }
  function qsa(sel, root = document) { return Array.from(root.querySelectorAll(sel)); }
  function getCard(id) {
    if (host && id) {
      if (state.host.trial?.card.id === id) return state.host.trial.card;
      if (currentRoute()?.name.startsWith('workshop-') && state.host.workshop[id]) return state.host.workshop[id].view;
      if (state.host.projects[id]) return state.host.projects[id];
    }
    return state.cards.find((c) => c.id === id) || state.cards[0];
  }
  function getSystem(id) { return state.systems.find((s) => s.id === id) || { id: id || "st", name: "ST", installed: true }; }
  const LEGACY_THEME_MAP = { "botanical-mist": "tide-breeze", "velvet-crimson": "tide-harbor", "neon-terminal": "tide-harbor" };
  function resolveCurrentTheme() {
    const mapped = LEGACY_THEME_MAP[String(state.theme || "")] || state.theme;
    return resolveThemeState({
      themeId: mapped,
      modePref: state.themeModePref,
      prefersDark: detectSystemPrefersDark()
    });
  }
  function getThemeObj(id) {
    const mapped = LEGACY_THEME_MAP[String(id || "")] || id;
    const found = (raw.themes || []).find((t) => t.id === mapped);
    const resolved = resolveThemeState({
      themeId: mapped || state.theme,
      modePref: id && id !== state.theme ? undefined : state.themeModePref,
      prefersDark: detectSystemPrefersDark()
    });
    if (found) return { ...found, mode: resolved.effectiveMode };
    return { id: resolved.familyId, name: resolved.familyName, mode: resolved.effectiveMode };
  }
  function getVisibleCards() { return state.cards.filter((c) => !getSystem(c.systemId).phaseHidden); }

  function getEnabledModels() {
    const out = [];
    state.providers.forEach((prov) => {
      if (!prov.enabled) return;
      (prov.models || []).forEach((m) => {
        if (m.enabled) {
          out.push({
            key: `${prov.id}::${m.id}`,
            id: m.id,
            label: m.label,
            providerName: prov.name,
            ctx: m.ctx || "128K",
            vision: m.vision !== false,
            reasoning: Boolean(m.reasoning)
          });
        }
      });
    });
    return out;
  }

  function getActiveModelInfo(scope = "play") {
    const list = getEnabledModels();
    const targetKey = scope === "ws" ? state.wsModelKey : scope === "ga" ? state.gaModelKey : state.activeModelKey;
    return modelChoice(list, targetKey);
  }

  function getCardMemories(cardId) {
    return Object.entries(state.memoriesBySystem || {}).flatMap(([sysId, arr]) =>
      (arr || []).map((m) => Object.assign({}, m, { _sysId: sysId }))
    ).filter((m) => m.cardId === cardId);
  }

  function ensureCardSaves(card) {
    if (!card) return [];
    if (!Array.isArray(card.saves) || !card.saves.length) {
      if (!card.branches?.length) { card.saves = []; return card.saves; }
      const legacy = Array.isArray(card.branches) && card.branches.length
        ? card.branches
        : [{ id: "br-main", name: card.activeBranch || "主线剧情", floors: (card.messages || []).length || 1, updated: "刚刚" }];
      const mappedBranches = legacy.map((b, i) => ({
        id: b.id || `br-${card.id}-${i}`,
        name: b.name || (i === 0 ? "主线剧情" : `分支 #${i + 1}`),
        floors: b.floors || (card.messages || []).length || 1,
        forkedFromFloor: i === 0 ? 0 : (b.forkedFromFloor || Math.max(1, (b.floors || 3) - 1)),
        updated: b.updated || "刚刚"
      }));
      card.saves = [
        {
          id: `sv-${card.id}-main`,
          name: "主线存档",
          greetingIdx: card.activeGreetingIdx || 0,
          updated: mappedBranches[0].updated || "刚刚",
          branches: mappedBranches
        }
      ];
      card.activeSaveId = card.saves[0].id;
      const curBr = mappedBranches.find((b) => b.name === card.activeBranch) || mappedBranches[0];
      card.activeBranchId = curBr.id;
      card.activeBranch = curBr.name;
    }
    return card.saves;
  }

  function getActiveSaveAndBranch(card) {
    for (const save of ensureCardSaves(card)) for (const branch of save.branches || []) branch.messages ||= clone((card.messages || []).slice(0, branch.floors || undefined));
    const saves = ensureCardSaves(card);
    const save = saves.find((s) => s.id === card.activeSaveId) || saves[0];
    const branches = (save && save.branches && save.branches.length)
      ? save.branches
      : [{ id: "br-main", name: "主线剧情", floors: 1, forkedFromFloor: 0, updated: "刚刚" }];
    const branch = branches.find((b) => b.id === card.activeBranchId || b.name === card.activeBranch) || branches[0];
    return { saves, save, branch };
  }

  function getCardSafety(cardId) {
    const trial = state.host?.trial;
    if (trial?.card.id === cardId) {
      return { enhancedUi: trial.permission?.grants?.card_iframe === true };
    }
    if (!state.cardSafetyById[cardId]) {
      state.cardSafetyById[cardId] = { enhancedUi: state.defaultFullCardInteractive !== false };
    }
    return state.cardSafetyById[cardId];
  }

  const providerForms = createMobileProviderForms(state);
  const PLUGIN_OP_ID_MAP = {
    image: "plg-image-gen",
    tts: "plg-ambient-tts",
    bgm: "plg-scene-bgm",
    translate: "plg-translate",
    context: "plg-dsh-context"
  };

  function isGlobalPluginOn(op) {
    const pid = PLUGIN_OP_ID_MAP[op];
    const p = state.plugins.find((x) => x.id === pid);
    return Boolean(p && p.enabled);
  }

  function toggleGlobalPluginByOp(op) {
    const pid = PLUGIN_OP_ID_MAP[op];
    const p = state.plugins.find((x) => x.id === pid);
    if (!p) return null;
    p.enabled = !p.enabled;
    state.cardPluginQuick[op] = p.enabled;
    return p;
  }

  function estimateCardMetrics(card) {
    const textLen = (card.synopsis || "").length + (card.wsExt?.greetingBodies || []).join("").length +
      (card.worldbook || []).reduce((n, w) => n + (w.content || "").length, 0);
    return { chars: textLen };
  }

  function cleanPreviewSnippet(rawText) {
    return String(rawText || "")
      .replace(/<(?:style|script|ui_template_updates|UpdateVariable)\b[^>]*>[\s\S]*?<\/(?:style|script|ui_template_updates|UpdateVariable)\s*>/gi, " ")
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<(?:OpeningPlaceHolder|StatusPlaceHolder)\b[^>]*\/?>/gi, " ")
      .replace(/\[IGNORE\]/gi, " ")
      .replace(/^\s*-\s*Time passed:.*$/gim, " ")
      .replace(/^\s*\|[^\n]*\|\s*$/gm, " ")
      .replace(/<img\b[\s\S]*?(?:>|$)/gi, " ")
      .replace(/data:image\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]+/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/<\/?[a-zA-Z][a-zA-Z0-9-]*\b[^>\r\n]*$/gm, " ")
      .replace(/\{\{\/\/[\s\S]*?\}\}/g, " ")
      .replace(/\{\{\s*(?:char|user|original)\s*\}\}/gi, "")
      .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
      .replace(/^\s{0,3}#{1,6}\s+/gm, "")
      .replace(/^\s{0,3}>\s?/gm, "")
      .replace(/(?:\*\*|__|~~|`)/g, "")
      .replace(/\s+/g, " ")
      .trim();
  }

  function getLastPreviewText(card) {
    const msgs = card.messages || [];
    if (!msgs.length) {
      const savedPreview = cleanPreviewSnippet(card.lastMessagePreview || card.lastPreview || "");
      if (savedPreview) return savedPreview;
      const saves = Array.isArray(card.saves) ? card.saves : [];
      const activeSave = saves.find((s) => s.id === card.activeSaveId) || saves[0];
      const snapTurn = resolveSnapshotTurnCount(state.host?.snapshots?.[card.id], card);
      if (snapTurn !== null) {
        if (snapTurn > 0) return `已推进 ${snapTurn} 轮 · 点击继续剧情`;
        if (saves.length > 0 || card.sessionId || activeSave?.updatedAt || card.lastPlayedAt) {
          return "已有存档（第 0 轮）· 点击继续剧情";
        }
      }
      const maxFloors = saves.reduce((acc, sv) => {
        const brMax = (sv?.branches || []).reduce((n, b) => Math.max(n, Number(b?.floors || 0)), 0);
        return Math.max(acc, brMax, Number(sv?.floors || 0), Number(sv?.turnCount || 0));
      }, Number(card.turnCount || card.messageCount || card.floorCount || 0));
      if (maxFloors > 1) return `已推进 ${maxFloors} 楼 · 点击继续剧情`;
      const sessCnt = Math.max(saves.length, Number(card.sessionCount || 0));
      if (sessCnt > 0) {
        return `已有 ${sessCnt} 个存档 · 点击继续阅读`;
      }
      if (card.lastPlayedAt) {
        return "已有游玩进度 · 点击继续剧情";
      }
      return cleanPreviewSnippet(card.synopsis) || "点击开始你的第一轮故事……";
    }
    const last = msgs[msgs.length - 1];
    const p = (last.paragraphs && last.paragraphs[last.paragraphs.length - 1]) || "";
    return cleanPreviewSnippet(p) || cleanPreviewSnippet(card.synopsis) || "点击继续阅读剧情……";
  }

  function shortWorkTitle(title) {
    const rawTitle = String(title || "").trim();
    if (!rawTitle) return "未命名作品";
    const cleaned = rawTitle
      .replace(/[（(][^）)]*(?:v?\d+(?:\.\d+)*|版|重构|升级|测试|正式)[^）)]*[）)]\s*$/i, "")
      .replace(/\s+v\d+(?:\.\d+)*\s*$/i, "")
      .trim();
    return cleaned || rawTitle;
  }

  function getLastTimeLabel(card) {
    let bestMs = 0;
    let bestDate = null;
    const consider = (value) => {
      if (!value) return;
      const d = new Date(value);
      const ms = d.getTime();
      if (Number.isFinite(ms) && ms > bestMs) { bestMs = ms; bestDate = d; }
    };
    consider(card?.lastPlayedAt);
    consider(raw.cardLastPlayedDates?.[card?.id]);
    consider(card?.lastSavedAt);
    for (const b of card?.branches || []) { consider(b?.lastSavedAt); consider(b?.updatedAt); consider(b?.updated); }
    for (const s of card?.saves || []) {
      consider(s?.lastSavedAt); consider(s?.updatedAt); consider(s?.updated);
      for (const b of s?.branches || []) { consider(b?.lastSavedAt); consider(b?.updatedAt); consider(b?.updated); }
    }
    return bestDate ? `${String(bestDate.getMonth() + 1).padStart(2, "0")}/${String(bestDate.getDate()).padStart(2, "0")}` : "";
  }

  const experience = createFriendBetaExperience({ root, view: currentScrollKey, providers: () => state.providers || [], settingsAction: 'open-settings' });
  const androidInsetsState = { top: 0, right: 0, bottom: 0, left: 0, imeBottom: 0, baseHeight: 0, lastWidth: 0, receivedNative: false };
  function syncAndroidInsets(next) {
    const docEl = nativeDocument.documentElement;
    if (!docEl) return;
    const win = nativeDocument.defaultView || window;
    if (next && typeof next === 'object') {
      const hasFinite = ['top', 'right', 'bottom', 'left', 'imeBottom'].some((k) => Number.isFinite(next[k]));
      if (hasFinite) androidInsetsState.receivedNative = true;
      if (Number.isFinite(next.top)) androidInsetsState.top = Math.max(0, Number(next.top));
      if (Number.isFinite(next.right)) androidInsetsState.right = Math.max(0, Number(next.right));
      if (Number.isFinite(next.bottom)) androidInsetsState.bottom = Math.max(0, Number(next.bottom));
      if (Number.isFinite(next.left)) androidInsetsState.left = Math.max(0, Number(next.left));
      if (Number.isFinite(next.imeBottom)) androidInsetsState.imeBottom = Math.max(0, Number(next.imeBottom));
    }
    if (androidInsetsState.receivedNative) {
      docEl.style.setProperty('--rph-safe-top', `${androidInsetsState.top}px`);
      docEl.style.setProperty('--rph-safe-right', `${androidInsetsState.right}px`);
      docEl.style.setProperty('--rph-safe-bottom', `${androidInsetsState.bottom}px`);
      docEl.style.setProperty('--rph-safe-left', `${androidInsetsState.left}px`);
    }
    const winWidth = Number(win?.innerWidth) || 0;
    const winHeight = Number(win?.innerHeight) || 0;
    const vvHeight = Number(win?.visualViewport?.height) || 0;
    const fullHeight = Math.max(winHeight, vvHeight);
    if (winWidth && Math.abs(winWidth - androidInsetsState.lastWidth) > 2) {
      androidInsetsState.lastWidth = winWidth;
      androidInsetsState.baseHeight = fullHeight;
    }
    const currentVisibleHeight = vvHeight > 0 && winHeight > 0 ? Math.min(winHeight, vvHeight) : (vvHeight || winHeight);
    let fallbackIme = 0;
    if (androidInsetsState.imeBottom <= 0) {
      if (fullHeight > 0) androidInsetsState.baseHeight = Math.max(androidInsetsState.baseHeight, fullHeight);
      const vvShrunk = androidInsetsState.baseHeight > 0 && vvHeight > 0
        ? Math.max(0, Math.round(androidInsetsState.baseHeight - vvHeight))
        : 0;
      fallbackIme = winHeight > 0 && vvHeight > 0 && vvHeight < winHeight - 80
        ? Math.round(winHeight - vvHeight)
        : (vvShrunk > 120 ? vvShrunk : 0);
    }
    const imeActive = androidInsetsState.imeBottom > 0 || fallbackIme > 80;
    let unabsorbedIme = 0;
    if (imeActive) {
      if (androidInsetsState.imeBottom > 0) {
        const shrunkBy = androidInsetsState.baseHeight > 0 && currentVisibleHeight > 0
          ? Math.max(0, androidInsetsState.baseHeight - currentVisibleHeight)
          : 0;
        unabsorbedIme = Math.max(0, Math.round(androidInsetsState.imeBottom - shrunkBy));
      } else {
        unabsorbedIme = fallbackIme;
      }
      docEl.style.setProperty('--rph-effective-safe-bottom', '0px');
      docEl.setAttribute('data-ime-open', 'true');
    } else {
      docEl.removeAttribute('data-ime-open');
      if (androidInsetsState.receivedNative) {
        docEl.style.setProperty('--rph-effective-safe-bottom', `${androidInsetsState.bottom}px`);
      } else {
        docEl.style.removeProperty('--rph-effective-safe-bottom');
      }
    }
    docEl.style.setProperty('--rph-ime-offset', `${unabsorbedIme}px`);
  }
  try {
    const rawInsets = window.RPHAndroidShell?.getSafeAreaInsets?.();
    if (rawInsets) syncAndroidInsets(JSON.parse(rawInsets));
  } catch {}
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('rph:android-insets', (ev) => syncAndroidInsets(ev?.detail), { signal: events.signal });
    window.addEventListener('resize', () => syncAndroidInsets(null), { signal: events.signal });
    window.visualViewport?.addEventListener?.('resize', () => syncAndroidInsets(null), { signal: events.signal });
  }
  let toastTimer = null;
  let toastActionCallback = null;
  function showToast(msg, undoOrOpts) {
    if (toastTimer) { clearTimeout(toastTimer); toastTimer = null; }
    toastActionCallback = null;
    let actionHtml = '';
    if (typeof undoOrOpts === 'string' && undoOrOpts) {
      actionHtml = `<button type="button" data-action="${esc(undoOrOpts)}">撤销</button>`;
    } else if (undoOrOpts && typeof undoOrOpts === 'object' && typeof undoOrOpts.onAction === 'function') {
      toastActionCallback = undoOrOpts.onAction;
      const lbl = undoOrOpts.actionLabel || '撤销';
      actionHtml = `<button type="button" class="m-toast-undo" data-action="toast-callback-action">${esc(lbl)}</button>`;
      const dur = Number(undoOrOpts.durationMs || 5000);
      if (Number.isFinite(dur) && dur > 0) {
        toastTimer = setTimeout(() => {
          toastActionCallback = null;
          toastTimer = null;
          const el = qs('#m-toast');
          if (el) el.classList.remove('is-show');
        }, dur);
      }
    }
    experience.toast(qs('#m-toast'), msg, actionHtml);
  }

  const THEME_BRAND_SEAL_MAP = {
    "xiaobao-warm": brandAsset("assets/brand/rph-seal-pearl-navy-256.png"),
    "luminous-dawn": brandAsset("assets/brand/rph-seal-k4-ivory-ink-gold-256.png"),
    "tide-breeze": brandAsset("assets/brand/rph-seal-k7-emerald-gold-256.png"),
    "tide-harbor": brandAsset("assets/brand/rph-seal-c1-obsidian-gold-256.png"),
    "parchment": brandAsset("assets/brand/rph-seal-k4-ivory-ink-gold-256.png"),
    "sakura-milk": brandAsset("assets/brand/rph-seal-k8-alabaster-silver-256.png"),
    "botanical-mist": brandAsset("assets/brand/rph-seal-k7-emerald-gold-256.png"),
    "wisteria-haze": brandAsset("assets/brand/rph-seal-k6-amethyst-gold-256.png"),
    "espresso-hearth": brandAsset("assets/brand/rph-seal-c1-obsidian-gold-256.png"),
    "velvet-crimson": brandAsset("assets/brand/rph-seal-k5-crimson-gold-256.png"),
    "neon-terminal": brandAsset("assets/brand/rph-seal-k1-pearl-aurora-256.png")
  };

  const ENGINE_DEFAULT_COVERS = {
    st: brandAsset("assets/brand/cover-default-sillytavern.webp"),
    "agent-tavern": brandAsset("assets/brand/cover-default-agent-tavern.webp"),
    coop: brandAsset("assets/brand/cover-default-living-world.webp")
  };

  function getDefaultCoverForEngine(sysId) {
    if (sysId === "agent-tavern") return ENGINE_DEFAULT_COVERS["agent-tavern"];
    if (sysId === "coop" || sysId === "living-world") return ENGINE_DEFAULT_COVERS.coop;
    return ENGINE_DEFAULT_COVERS.st;
  }

  function isEngineDefaultCover(src) {
    if (!src) return true;
    return Object.values(ENGINE_DEFAULT_COVERS).includes(src);
  }

  function getBrandPlayBackdrop() {
    if (state.customBgEnabled && state.customBgDataUrl) return state.customBgDataUrl;
    const preset = getAmbientBackdropById(state.ambientPresetId);
    if (preset) return preset.src;
    const t = getThemeObj(state.theme);
    return t && t.mode === "dark"
      ? brandAsset("assets/brand/play-backdrop-dark.webp")
      : brandAsset("assets/brand/play-backdrop-light.webp");
  }

  function loadStoredAmbientPrefs() {
    try {
      const rawPref = window.localStorage?.getItem("rph_v27_ambient_prefs_v1");
      if (!rawPref) return;
      const p = JSON.parse(rawPref);
      if (typeof p.theme === "string" && p.theme) state.theme = p.theme;
      if (typeof p.themeModePref === "string" && ["light", "dark", "system"].includes(p.themeModePref)) {
        state.themeModePref = p.themeModePref;
      }
      if (typeof p.localPluginsMasterEnabled === "boolean") {
        state.localPluginsMasterEnabled = p.localPluginsMasterEnabled;
      }
      if (Array.isArray(p.wsCustomGroups)) {
        state.wsCustomGroups = p.wsCustomGroups.filter((g) => g && g.id && g.name);
      }
      if (p.wsCardGroupMap && typeof p.wsCardGroupMap === "object") {
        state.wsCardGroupMap = { ...p.wsCardGroupMap };
      }
      if (typeof p.wsActiveCollectionId === "string" && p.wsActiveCollectionId) {
        state.wsActiveCollectionId = p.wsActiveCollectionId;
      }
      if (p.helpQsDone && typeof p.helpQsDone === "object") {
        state.helpCenterState = createInitialHelpState({ ...state.helpCenterState, qsDone: p.helpQsDone });
      }
      if (typeof p.previewMode === "string" && ["frame", "full"].includes(p.previewMode)) {
        state.previewMode = p.previewMode;
      }
      if (typeof p.ambientPresetId === "string") state.ambientPresetId = p.ambientPresetId;
      if (typeof p.customBgDataUrl === "string") state.customBgDataUrl = p.customBgDataUrl;
      if (typeof p.customBgEnabled === "boolean") state.customBgEnabled = p.customBgEnabled;
      if (typeof p.customBgOpacity === "number" && Number.isFinite(p.customBgOpacity)) {
        state.customBgOpacity = Math.max(0.15, Math.min(0.95, p.customBgOpacity));
      }
    } catch { /* ignore storage restrictions */ }
  }

  function saveStoredAmbientPrefs() {
    try {
      window.localStorage?.setItem("rph_v27_ambient_prefs_v1", JSON.stringify({
        theme: state.theme || DEFAULT_THEME_FAMILY,
        themeModePref: state.themeModePref || DEFAULT_THEME_MODE,
        localPluginsMasterEnabled: state.localPluginsMasterEnabled !== false,
        wsCustomGroups: Array.isArray(state.wsCustomGroups) ? state.wsCustomGroups : [],
        wsCardGroupMap: state.wsCardGroupMap || {},
        wsActiveCollectionId: state.wsActiveCollectionId || "all",
        previewMode: state.previewMode || "frame",
        helpQsDone: state.helpCenterState?.qsDone || { s1: false, s2: false, s3: false },
        ambientPresetId: state.ambientPresetId || "",
        customBgDataUrl: state.customBgDataUrl || "",
        customBgEnabled: Boolean(state.customBgEnabled),
        customBgOpacity: Number(state.customBgOpacity || 0.48)
      }));
    } catch { /* ignore quota errors */ }
  }
  loadStoredAmbientPrefs();
  try {
    const media = globalThis.matchMedia?.("(prefers-color-scheme: dark)");
    media?.addEventListener?.("change", () => {
      if ((state.themeModePref || DEFAULT_THEME_MODE) === "system") {
        applyTheme();
        render();
      }
    });
  } catch { /* ignore unsupported matchMedia */ }

  function resolvePersonaAvatar(persona) {
    const chosen = persona && persona.avatarId ? getPersonaAvatarById(persona.avatarId) : null;
    if (persona?.avatarDataUrl) return persona.avatarDataUrl;
    if (chosen) return chosen.src;
    return (raw.mascotAssets && raw.mascotAssets.badge && raw.mascotAssets.badge.src) || brandAsset("assets/brand/xiaobao-v25-avatar.webp");
  }

  function isAmbientCanvasRoute() {
    const route = currentRoute();
    if (!route) return state.tab === "play";
    return ["play-room", "card-detail", "cover-full"].includes(route.name);
  }

  function applyTheme() {
    const resolved = resolveCurrentTheme();
    const themeMode = resolved.effectiveMode;
    document.documentElement.setAttribute("data-theme", resolved.dataTheme);
    document.documentElement.setAttribute("data-theme-family", resolved.familyId);
    document.documentElement.setAttribute("data-mode", themeMode);
    document.documentElement.setAttribute("data-theme-mode", themeMode);
    document.documentElement.setAttribute("data-theme-mode-pref", resolved.modePref);
    document.documentElement.style.colorScheme = themeMode;
    document.documentElement.style.backgroundColor = "var(--bg-base)";
    document.documentElement.style.setProperty("--story-size", `${state.storySize}px`);
    qsa("iframe").forEach((frame) => {
      try {
        const frameMode = frame.dataset.colorSchemeLock === 'light' ? 'light' : themeMode;
        frame.style.colorScheme = frameMode;
        frame.contentWindow?.postMessage({ type: "rph:theme-mode", themeMode: frameMode }, "*");
      } catch { /* ignore detached iframe */ }
    });
    const preset = getAmbientBackdropById(state.ambientPresetId);
    const hasCustomUrl = Boolean(state.customBgEnabled && state.customBgDataUrl);
    const hasBg = Boolean(hasCustomUrl || state.customBgEnabled || preset);
    const allowAmbient = isAmbientCanvasRoute();
    const opacity = Math.max(0.15, Math.min(0.95, Number(state.customBgOpacity || 0.48)));
    document.documentElement.style.setProperty("--ambient-opacity", opacity.toFixed(2));
    const shell = qs("#phone-shell");
    if (shell) {
      shell.classList.toggle("is-solid-canvas", !allowAmbient);
      shell.classList.toggle("has-custom-bg", allowAmbient && hasBg);
    }
    const screen = qs("#m-screen");
    if (screen) {
      if (allowAmbient && hasBg) {
        const bgUrl = hasCustomUrl ? state.customBgDataUrl : (preset ? preset.src : brandAsset("assets/ambient-mist-harbor.png"));
        const topPct = Math.round(Math.max(12, Math.min(92, (1 - opacity * 0.82) * 100)));
        const botPct = Math.round(Math.max(18, Math.min(95, (1 - opacity * 0.72) * 100)));
        screen.style.backgroundImage = `linear-gradient(color-mix(in srgb, var(--bg-canvas) ${topPct}%, transparent), color-mix(in srgb, var(--bg-canvas) ${botPct}%, transparent)), url("${bgUrl}")`;
      } else {
        screen.style.backgroundImage = "";
      }
    }
    const tabLogo = qs("#m-tab-rph-img");
    if (tabLogo) {
      const nextSrc = state.tab === "extensions"
        ? brandAsset("assets/brand/burger-bag-open.webp")
        : brandAsset("assets/brand/burger-bag-closed.webp");
      if (tabLogo.getAttribute("src") !== nextSrc) tabLogo.setAttribute("src", nextSrc);
    }
  }

  function currentScrollKey() {
    const r = currentRoute();
    return r ? `route:${r.name}:${JSON.stringify(r.params || {})}` : `tab:${state.tab}`;
  }

  function saveCurrentScroll() {
    const sc = qs("#m-screen .m-scroll");
    if (sc) state.scrollPositions[currentScrollKey()] = sc.scrollTop;
  }

  function restoreCurrentScroll() {
    const sc = qs("#m-screen .m-scroll");
    if (!sc) return;
    const saved = state.scrollPositions[currentScrollKey()];
    if (typeof saved === "number") sc.scrollTop = saved;
  }

  async function pushRoute(name, params = {}) {
    if (host) { try { await host.beforeRoute({name, params}); } catch(error) { showToast(error); return; } }
    saveCurrentScroll();
    state.routeStack.push({ name, params });
    state.drawerOpen = false;
    state.sheet = null;
    state.topDropdown = null;
    render();
  }

  function popRoute() {
    saveCurrentScroll();
    const popped = state.routeStack.length ? state.routeStack.pop() : null;
    if (popped && popped.name === "play-room") state.sandboxTrialCardId = null;
    if (popped?.name === 'workshop-card') state.wsPlayOrigin = null;
    state.plusTrayOpen = false;
    state.activeMsgActionsId = null;
    state.topDropdown = null;
    render();
    restoreCurrentScroll();
    if (popped?.params?.returnDraftKey) {
      const box = qs('#m-play-input');
      if (box?.dataset.draftKey === popped.params.returnDraftKey) box.focus({ preventScroll: true });
    }
  }

  function smartGoBack() {
    const reviewBack = qs('dialog.at-rule-review[open] [data-at-back]');
    if (reviewBack) { reviewBack.click(); return true; }
    if (novelWorkshop?.closeTrial()) return true;
    const fullscreenPanel = qs('.rph-author-panel-shell[data-fullscreen="true"]');
    if (fullscreenPanel) { fullscreenPanel.exitFullscreen(); return true; }
    if (state.activeMsgActionsId) { state.activeMsgActionsId = null; render(); return true; }
    if (state.centerModal) { state.centerModal = null; render(); return true; }
    if (state.sheet) {
      if (state.sheet.type === 'edit-msg' && state.sheet.payload?.atEdit && host) {
        void host.handleAction('close-sheet', null).catch(error => showToast(error));
        return true;
      }
      state.sheet = null; renderSheet(); return true;
    }
    if (state.topDropdown) { state.topDropdown = null; renderTopDropdownLayer(); return true; }
    const r = currentRoute();
    if (host && state.host.trial && r?.name === 'play-room') {
      void host.closeTrial().catch(error => showToast(error));
      return true;
    }
    if (r && r.name === "workshop-sub") {
      if (state.wsActiveWbId) { state.wsActiveWbId = null; render(); return true; }
      if (state.wsActiveGreetingIdx != null) { state.wsActiveGreetingIdx = null; render(); return true; }
      if (state.wsActiveRxKey || state.wsActiveRxId) { state.wsActiveRxKey = null; state.wsActiveRxId = null; render(); return true; }
      if (state.wsActiveScId) { state.wsActiveScId = null; render(); return true; }
    }
    if (r && r.name === "settings" && r.params.sec === "models" && state.activeProviderDetailId) {
      state.activeProviderDetailId = null;
      render();
      return true;
    }
    if (state.routeStack.length) {
      popRoute();
      return true;
    }
    return false;
  }

  function currentRoute() { return state.routeStack.length ? state.routeStack[state.routeStack.length - 1] : null; }
  const helpReader = createHelpReader(nativeDocument);
  const playWorldbook = createPlayWorldbook(api?.play?.worldbook, () => {
    const route = currentRoute();
    if (route?.name === 'play-room' && state.host && !state.host.trial) {
      const card = getCard(route.params.cardId);
      return { card, snapshot: state.host.snapshots[card.id] };
    }
  });

  function getActiveGaSession() {
    let s = state.gaSessions.find((x) => x.id === state.activeGaSessionId);
    if (!s && state.gaSessions.length) { s = state.gaSessions[0]; state.activeGaSessionId = s.id; }
    if (!s) { s = { id: `ga-${Date.now()}`, title: "新对话", updatedAt: "刚刚", messages: [] }; state.gaSessions.unshift(s); state.activeGaSessionId = s.id; }
    return s;
  }

  function generateSafeWorkshopEntryId(prefix, existingList = []) {
    const cleanPrefix = String(prefix || "entry").replace(/[^a-zA-Z0-9_-]/g, "").replace(/^[^a-zA-Z0-9]+/, "") || "entry";
    const used = new Set((Array.isArray(existingList) ? existingList : []).map((row) => String(row?.id ?? "")));
    const ts = Date.now().toString(36);
    for (let i = 0; i < 64; i++) {
      const rand = Math.floor(Math.random() * 1679616).toString(36).padStart(4, "0");
      const candidate = `${cleanPrefix}-${ts}-${rand}`.slice(0, 64);
      if (!used.has(candidate)) return candidate;
    }
    return `${cleanPrefix}-${ts}-${used.size + 1}`.slice(0, 64);
  }

  function getCardWsSessions(cardId) {
    if (state.wsEditChatsHydratedByCard?.[cardId] === true) {
      return Array.isArray(state.wsSessionsByCard[cardId]) ? state.wsSessionsByCard[cardId] : [];
    }
    if (!state.wsSessionsByCard[cardId] || !state.wsSessionsByCard[cardId].length) {
      state.wsSessionsByCard[cardId] = [{ id: 'default', title: "新工作区对话", updatedAt: "刚刚", messages: [] }];
    }
    return state.wsSessionsByCard[cardId];
  }

  function getActiveWsSession(cardId) {
    const list = getCardWsSessions(cardId);
    if (!list.length) return null;
    const activeId = state.activeWsSessionByCard[cardId];
    let s = list.find((x) => x.id === activeId);
    if (!s) { s = list[0]; state.activeWsSessionByCard[cardId] = s.id; }
    return s;
  }

  const modCtx = {
    state, raw, SVG, esc, cleanPluginName, getCard, getSystem, getThemeObj,
    getVisibleCards, getEnabledModels, getActiveModelInfo, estimateCardMetrics,
    getActiveGaSession, getCardWsSessions, getActiveWsSession, resolvePersonaAvatar
  };
  let lastWorkshopCardStateId = state.wsCardId || "";
  function renderWorkshopCardStatePreservingFocus() {
    const active = document.activeElement;
    let sel = null;
    if (active?.hasAttribute?.("data-ws-card-state-search")) {
      sel = "[data-ws-card-state-search]";
    } else if (active?.hasAttribute?.("data-ws-card-state-input")) {
      const rawKey = active.getAttribute("data-ws-card-state-input") || "";
      const escapedKey = typeof CSS !== "undefined" && typeof CSS.escape === "function"
        ? CSS.escape(rawKey)
        : rawKey.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
      sel = `[data-ws-card-state-input="${escapedKey}"]`;
    } else if (active?.hasAttribute?.("data-ws-card-state-label-input")) {
      const rawKey = active.getAttribute("data-ws-card-state-label-input") || "";
      const escapedKey = typeof CSS !== "undefined" && typeof CSS.escape === "function"
        ? CSS.escape(rawKey)
        : rawKey.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
      sel = `[data-ws-card-state-label-input="${escapedKey}"]`;
    }
    const selStart = typeof active?.selectionStart === "number" ? active.selectionStart : null;
    const selEnd = typeof active?.selectionEnd === "number" ? active.selectionEnd : null;
    render();
    if (sel) {
      const next = document.querySelector(sel);
      if (next && typeof next.focus === "function") {
        next.focus();
        if (selStart !== null && selEnd !== null && typeof next.setSelectionRange === "function") {
          try { next.setSelectionRange(selStart, selEnd); } catch {}
        }
      }
    }
  }
  const workshopCardStateStore = createWorkshopCardStateStore({
    callWorkshop: (method, input) => {
      if (method !== "workshopCardState") return Promise.reject(new Error("不支持的工作稿方法"));
      const fn = host?.callWorkshopCardState || state.host?.callWorkshopCardState;
      return typeof fn === "function" ? fn(input) : Promise.reject(new Error("本地服务未就绪"));
    },
    getActiveCardId: () => {
      const r = currentRoute();
      return r && r.name === "workshop-sub" && r.params?.sub === "vars" ? (state.wsCardId || "") : "";
    },
    hasUnsavedWholeCard: (cardId) => Boolean(
      (host?.hasUnsavedWorkshopWholeCard || state.host?.hasUnsavedWorkshopWholeCard)?.(cardId)
    ),
    syncWholeCard: async (cardId, info) => {
      const fn = host?.syncWorkshopCardAfterStateSave || state.host?.syncWorkshopCardAfterStateSave;
      if (typeof fn !== "function") return { synced: false, reason: "整稿同步接口不可用" };
      const res = await fn(cardId, info);
      if (res && typeof res.synced === "boolean") return res;
      return { synced: true, reason: "" };
    },
    onChange: (changedCardId) => {
      const r = currentRoute();
      if (r && r.name === "workshop-sub" && r.params?.sub === "vars" && (!changedCardId || changedCardId === state.wsCardId)) {
        renderWorkshopCardStatePreservingFocus();
      }
    }
  });
  let activeTurnStateChangesInspector = null;
  function unwrapTurnStateChangesRpc(res) {
    if (res && typeof res === "object" && Object.hasOwn(res, "ok")) {
      if (res.ok === true) return res.value;
      const errObj = res.error && typeof res.error === "object" ? res.error : {};
      throw Object.assign(new Error(errObj.message || "读取本楼变化失败"), errObj);
    }
    return res;
  }
  function isTurnStateChangesAllowedForCard(card, play) {
    if (!card || !play || state.host?.trial) return false;
    if (play.runtimeId !== "agent-tavern") return false;
    if (play.cardSourceFamily !== "native") return false;
    if (play.cardGrants?.card_iframe === false) return false;
    if (play.cardCapabilities?.states?.card_iframe === "denied") return false;
    if (state.cardGrantsById?.[card.id]?.card_iframe === false) return false;
    if (play.cardUiIdentity && getCardSafety(card.id)?.enhancedUi === false) return false;
    return true;
  }
  function canInspectTurnStateChanges(card, play, msg) {
    if (typeof api?.rpc !== "function") return false;
    if (!supportsTurnStateChanges(api?.getBoot?.() || bootstrap, "agent-tavern")) return false;
    if (!isTurnStateChangesAllowedForCard(card, play)) return false;
    if (!msg || msg.role !== "assistant") return false;
    if (msg.streaming || msg.failed || msg.isOpening || msg.floor === 0) return false;
    const mid = String(msg.id || "");
    if (!mid || /^(?:opening|tmp-|temp-)/i.test(mid)) return false;
    if (Array.isArray(play.messages)) {
      const matched = play.messages.find((sm) => sm && sm.role === "assistant" && String(sm.messageId ?? sm.id) === mid && (sm.turnNumber === undefined || Number(sm.turnNumber) >= 1));
      if (!matched) return false;
    }
    return extractTurnStateChangesIdentity({ snapshot: play, messageId: msg.id }) !== null;
  }
  function syncActiveTurnStateChangesInspector() {
    if (!activeTurnStateChangesInspector) return;
    const entry = activeTurnStateChangesInspector;
    const route = currentRoute();
    if (route?.name !== "play-room" || state.host?.trial || state.activeCardId !== entry.cardId) {
      activeTurnStateChangesInspector = null;
      entry.inspector?.close?.();
      return;
    }
    const curCard = getCard(state.activeCardId);
    const curPlay = state.host?.snapshots?.[curCard?.id];
    const curMsg = (curCard?.messages || []).find((x) => x.id === entry.messageId);
    const allowed = Boolean(
      isTurnStateChangesAllowedForCard(curCard, curPlay)
      && (state.cardUiAuthRevision || 0) === entry.authRevision
      && canInspectTurnStateChanges(curCard, curPlay, curMsg)
    );
    entry.inspector?.syncIdentity?.(curPlay, curMsg?.id || "", { allowed });
  }

  async function triggerDownload(filename, content, mime, successMsg) {
    try {
      const contentType = mime || "application/json;charset=utf-8";
      const blob = content instanceof Blob ? content : new Blob([content], { type: contentType });
      const res = await saveExportBlob(blob, filename, contentType);
      if (res.status === "saved" && successMsg) showToast(successMsg);
      return res;
    } catch (error) {
      showToast(error?.message || "导出失败，请重试");
      return { status: "error", error };
    }
  }

  let pendingFileHandler = null;
  const hiddenFileInput = document.createElement("input");
  hiddenFileInput.type = "file";
  hiddenFileInput.hidden = true;
  document.body.appendChild(hiddenFileInput);
  hiddenFileInput.addEventListener("change", () => {
    const file = hiddenFileInput.files && hiddenFileInput.files[0];
    if (file && pendingFileHandler) pendingFileHandler(file);
    hiddenFileInput.value = "";
    pendingFileHandler = null;
  });

  function openLocalFilePicker(accept, onFile) {
    hiddenFileInput.accept = accept || "*/*";
    pendingFileHandler = onFile;
    hiddenFileInput.click();
  }

  // ==================== TAB 1: 游玩 (QQ 列表 + 左滑三键 + 起点书架双视图) ====================
  function getPlayFilteredCards(editingCol) {
    let filtered = getVisibleCards().slice();
    if (!editingCol && state.playEngineFilter !== "all") {
      filtered = filtered.filter((c) => c.systemId === state.playEngineFilter);
    }
    if (!editingCol && state.activeCollectionId !== "all") {
      const col = state.collections.find((c) => c.id === state.activeCollectionId);
      if (col) filtered = filtered.filter((c) => col.cardIds.includes(c.id));
    }
    if (state.playSearch.trim()) {
      const q = state.playSearch.trim().toLowerCase();
      filtered = filtered.filter((c) =>
        (c.title || "").toLowerCase().includes(q) ||
        (c.synopsis || "").toLowerCase().includes(q) ||
        (c.tags || []).some((t) => t.toLowerCase().includes(q))
      );
    }
    filtered.sort((a, b) => (state.pinnedCardIds.includes(b.id) ? 1 : 0) - (state.pinnedCardIds.includes(a.id) ? 1 : 0));
    return filtered;
  }

  function buildPlayListHTML(filtered, editingCol, batchMode, batchIds) {
    const mixedEngines = Boolean(editingCol) || state.playEngineFilter === "all";
    if (filtered.length === 0) {
      return `<div class="m-pad" style="align-items: center; text-align: center; padding-top: 48px; gap: 10px;"><strong style="font-size: 14.5px;">书架里还没有匹配的作品</strong><span style="font-size: 12.5px; color: var(--text-muted);">换个分组看看，或直接导入本地角色卡。</span><div style="display: flex; gap: 8px; flex-wrap: wrap; justify-content: center; margin-top: 4px;"><button type="button" class="m-btn-primary" data-action="open-import-sheet">导入角色卡</button><button type="button" class="m-btn-secondary" data-action="reset-play-filters">显示全部</button></div></div>`;
    }
    if (state.playViewMode === "list") {
      return `<div class="qq-list ${Boolean(editingCol || batchMode) ? "is-selecting" : ""}">
            ${filtered.map((c) => {
              const pinned = state.pinnedCardIds.includes(c.id);
              const shortSys = engineBadge(c.systemId);
              const timeLbl = getLastTimeLabel(c);
              const metaRight = timeLbl || "";
              const isSelecting = Boolean(editingCol || batchMode);
              const checked = editingCol ? state.editingCollectionCardIds.includes(c.id) : (batchMode ? batchIds.includes(c.id) : false);
              const isSwiped = !isSelecting && state.swipedKey === `play:${c.id}`;
              const rowAction = editingCol ? "toggle-col-card" : (batchMode ? "toggle-play-batch-card" : "qq-row-tap");
              return `
                <div class="qq-swipe-item ${isSwiped ? "is-swiped" : ""}" data-swipe-key="play:${esc(c.id)}" style="--swipe-w: 132px; --swipe-cols: 2;">
                  ${!isSelecting ? `
                    <div class="qq-swipe-actions">
                      <button type="button" class="qq-swipe-btn qq-swipe-btn--pin" data-action="toggle-pin-card" data-card-id="${esc(c.id)}">${pinned ? "取消置顶" : "置顶"}</button>
                      <button type="button" class="qq-swipe-btn qq-swipe-btn--edit" data-action="open-card-detail" data-card-id="${esc(c.id)}">详情</button>
                    </div>
                  ` : ""}
                  <div class="qq-row qq-swipe-front ${pinned ? "is-pinned" : ""} ${checked ? "is-selected" : ""}" data-action="${rowAction}" data-card-id="${esc(c.id)}" data-longpress-card="${esc(c.id)}">
                    ${isSelecting ? `<span class="qq-row-check ${checked ? "is-checked" : ""}">${checked ? "✓" : ""}</span>` : ""}
                    <img class="qq-thumb" src="${esc(c.cover)}" alt="${esc(c.title)}" data-action="${isSelecting ? rowAction : "open-card-detail"}" data-card-id="${esc(c.id)}" title="点击查看作品详情">
                    <div class="qq-row-main">
                      <div class="qq-row-top">
                        <div class="qq-title-wrap">${mixedEngines ? `<span class="m-tag qq-engine-badge">${shortSys}</span>` : ""}<span class="qq-title">${esc(c.title)}</span></div>
                      </div>
                      <div class="qq-row-bottom">
                        <span class="qq-preview">${esc(getLastPreviewText(c))}</span>
                        ${metaRight ? `<span class="qq-time qq-meta-light">${esc(metaRight)}</span>` : ""}
                      </div>
                    </div>
                  </div>
                </div>
              `;
            }).join("")}
          </div>`;
    }
    return `<div class="qidian-grid ${Boolean(editingCol || batchMode) ? "is-selecting" : ""}">
            ${filtered.map((c) => {
              const shortSys = engineBadge(c.systemId);
              const timeLabel = getLastTimeLabel(c);
              const isSelecting = Boolean(editingCol || batchMode);
              const checked = editingCol ? state.editingCollectionCardIds.includes(c.id) : (batchMode ? batchIds.includes(c.id) : false);
              const cardAction = editingCol ? "toggle-col-card" : (batchMode ? "toggle-play-batch-card" : "open-card-detail");
              return `
                <article class="qidian-card ${checked ? "is-selected" : ""}" data-action="${cardAction}" data-card-id="${esc(c.id)}" data-longpress-card="${esc(c.id)}">
                  <div class="qidian-cover-wrap">
                    <img src="${esc(c.cover)}" alt="${esc(c.title)}">
                    <span class="qidian-card-spine" aria-hidden="true"></span>
                    <span class="qidian-card-glare" aria-hidden="true"></span>
                    ${mixedEngines ? `<span class="qidian-cover-badge">${shortSys}</span>` : ""}
                    ${isSelecting ? `<span class="qidian-check-overlay ${checked ? "is-checked" : ""}">${checked ? "✓" : ""}</span>` : ""}
                    <div class="qidian-cover-overlay">
                      <div class="qidian-title">${esc(c.title)}</div>
                      ${timeLabel ? `<time class="qidian-time" aria-label="最近游玩 ${esc(timeLabel)}">${esc(timeLabel)}</time>` : ""}
                    </div>
                  </div>
                </article>
              `;
            }).join("")}
          </div>`;
  }

  function getPlayEngineScopedCounts(visibleCards = getVisibleCards()) {
    const engineScoped = state.playEngineFilter === "all"
      ? visibleCards
      : visibleCards.filter((c) => c.systemId === state.playEngineFilter);
    const engineScopedIds = new Set(engineScoped.map((c) => c.id));
    const byCollection = new Map();
    for (const col of state.collections || []) {
      const scopedCount = (col.cardIds || []).filter((id) => engineScopedIds.has(id)).length;
      byCollection.set(col.id, scopedCount);
    }
    return { total: engineScoped.length, byCollection };
  }

  function patchPlayLibraryCounts() {
    const pillsWrap = qs("#m-screen .m-play-filter-row .m-hscroll-pills");
    if (!pillsWrap) return false;
    const buttons = [...pillsWrap.querySelectorAll('[data-action="select-collection"][data-col-id]')];
    const cols = state.collections || [];
    if (buttons.length !== cols.length + 1) return false;
    const counts = getPlayEngineScopedCounts();
    let seenAll = false;
    const seenCols = new Set();
    for (const btn of buttons) {
      const colId = btn.getAttribute("data-col-id");
      const countEl = btn.querySelector(".m-chip-count");
      if (!countEl) return false;
      if (colId === "all") {
        if (seenAll) return false;
        seenAll = true;
        countEl.textContent = String(counts.total);
      } else {
        if (!counts.byCollection.has(colId) || seenCols.has(colId)) return false;
        seenCols.add(colId);
        countEl.textContent = String(counts.byCollection.get(colId));
      }
    }
    return seenAll && seenCols.size === cols.length;
  }

  function patchPlayLibraryList() {
    const listWrap = qs("#m-screen .m-library-list");
    if (!listWrap) return false;
    const editingCol = state.editingCollectionId ? state.collections.find((c) => c.id === state.editingCollectionId) : null;
    const batchMode = !editingCol ? state.playBatchMode : null;
    const batchIds = Array.isArray(state.playBatchIds) ? state.playBatchIds : [];
    const filtered = getPlayFilteredCards(editingCol);
    listWrap.innerHTML = buildPlayListHTML(filtered, editingCol, batchMode, batchIds);
    inlineImages(listWrap);
    patchPlayLibraryCounts();
    return true;
  }

  function setPlaySearchOpen(open, { focus = false } = {}) {
    state.playSearchOpen = Boolean(open);
    const row = qs("#m-screen .m-play-filter-row");
    const inp = qs("#m-play-search-input");
    if (!row) return false;
    row.classList.toggle("is-search-open", state.playSearchOpen);
    const toggleBtn = qs('[data-action="open-play-search-inline"]', row);
    if (toggleBtn) toggleBtn.setAttribute("aria-expanded", String(state.playSearchOpen));
    if (inp) {
      inp.tabIndex = state.playSearchOpen ? 0 : -1;
      if (state.playSearchOpen && focus) {
        try { inp.focus({ preventScroll: true }); } catch { inp.focus(); }
        inp.setSelectionRange(inp.value.length, inp.value.length);
      } else if (!state.playSearchOpen && document.activeElement === inp) {
        inp.blur();
      }
    }
    return true;
  }

  function patchWorkshopList() {
    const listWrap = qs("#m-screen [data-ws-library-list]");
    if (!listWrap) return false;
    listWrap.innerHTML = MOD.buildWorkshopListHTML(modCtx);
    inlineImages(listWrap);
    return true;
  }

  function setWsSearchOpen(open, { focus = false } = {}) {
    state.wsSearchOpen = Boolean(open);
    const row = qs("#m-screen [data-ws-filter-row]");
    const inp = qs("#m-ws-search-input");
    if (!row) return false;
    row.classList.toggle("is-search-open", state.wsSearchOpen);
    const toggleBtn = qs('[data-action="open-ws-search-inline"]', row);
    if (toggleBtn) toggleBtn.setAttribute("aria-expanded", String(state.wsSearchOpen));
    const searchWrap = qs(".m-play-inline-search", row);
    if (searchWrap) searchWrap.setAttribute("aria-hidden", String(!state.wsSearchOpen));
    if (inp) {
      inp.tabIndex = state.wsSearchOpen ? 0 : -1;
      if (state.wsSearchOpen && focus) {
        try { inp.focus({ preventScroll: true }); } catch { inp.focus(); }
        inp.setSelectionRange(inp.value.length, inp.value.length);
      } else if (!state.wsSearchOpen && document.activeElement === inp) {
        inp.blur();
      }
    }
    return true;
  }

  function setPluginsSearchOpen(open, { focus = false } = {}) {
    state.pluginsSearchOpen = Boolean(open);
    const row = qs("#m-screen [data-plugins-filter-row]");
    const inp = qs("#m-plugins-search-input");
    if (!row) return false;
    row.classList.toggle("is-search-open", state.pluginsSearchOpen);
    const toggleBtn = qs('[data-action="open-plugins-search-inline"]', row);
    if (toggleBtn) toggleBtn.setAttribute("aria-expanded", String(state.pluginsSearchOpen));
    const searchWrap = qs(".m-play-inline-search", row);
    if (searchWrap) searchWrap.setAttribute("aria-hidden", String(!state.pluginsSearchOpen));
    if (inp) {
      inp.tabIndex = state.pluginsSearchOpen ? 0 : -1;
      if (state.pluginsSearchOpen && focus) {
        try { inp.focus({ preventScroll: true }); } catch { inp.focus(); }
        inp.setSelectionRange(inp.value.length, inp.value.length);
      } else if (!state.pluginsSearchOpen && document.activeElement === inp) {
        inp.blur();
      }
    }
    return true;
  }

  function renderPlayHomeTab() {
    const visible = getVisibleCards();
    const editingCol = state.editingCollectionId ? state.collections.find((c) => c.id === state.editingCollectionId) : null;
    const engineLabelMap = { all: "全部引擎", st: "SillyTavern", "agent-tavern": "Agent-Tavern", coop: "Living-World" };
    const activePersona = state.userPersonas.find((p) => p.id === state.activePersonaId) || state.userPersonas[0];
    const filtered = getPlayFilteredCards(editingCol);

    const avatarSrc = resolvePersonaAvatar(activePersona);

    const batchMode = !editingCol ? state.playBatchMode : null;
    const batchIds = Array.isArray(state.playBatchIds) ? state.playBatchIds : [];
    const listHTML = buildPlayListHTML(filtered, editingCol, batchMode, batchIds);

    return `
      <header class="m-topbar m-library-head ${batchMode ? "is-batch-mode" : ""}">
        <div class="m-topbar-left" style="flex: 1 1 0; min-width: 0;">
          ${batchMode ? `
            <div class="m-batch-status">
              <strong class="m-batch-count">已选 ${batchIds.length} 项</strong>
              <button type="button" class="m-batch-selectall" data-action="toggle-play-batch-all">${batchIds.length === filtered.length && filtered.length > 0 ? "全不选" : "全选"}</button>
            </div>
          ` : `
            <div class="m-avatar-block">
              <button type="button" class="m-avatar-profile-btn" data-action="open-drawer" aria-label="打开个人中心与设置抽屉">
                <img class="m-avatar-img" src="${esc(avatarSrc)}" alt="小堡头像">
                <span class="m-avatar-name-lg">${esc(activePersona ? activePersona.name : "玩家")}</span>
              </button>
              <button type="button" class="m-engine-strip-btn" data-action="open-play-engine-sheet" aria-label="按引擎筛选作品" aria-expanded="${String(state.topDropdown === "play-engine")}">
                <span>${esc(engineLabelMap[state.playEngineFilter] || "全部引擎")}</span>
                <svg class="m-engine-caret ${state.topDropdown === "play-engine" ? "is-open" : ""}" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
              </button>
            </div>
          `}
        </div>
        <div class="m-topbar-right">
          ${batchMode ? `
            <button type="button" class="m-icon-btn m-batch-act-btn" data-action="play-batch-export" aria-label="导出所选作品" title="导出所选" ${batchIds.length ? "" : "disabled"}>${SVG.download}</button>
            <button type="button" class="m-icon-btn m-batch-act-btn is-danger" data-action="play-batch-delete" aria-label="删除所选作品" title="删除所选" ${batchIds.length ? "" : "disabled"}>${SVG.trash}</button>
            <button type="button" class="m-pill-btn m-batch-cancel-btn" data-action="cancel-play-batch">取消</button>
          ` : `
            <button type="button" class="m-icon-btn" data-action="toggle-play-viewmode" aria-label="切换列表与封面书架" title="切换视图">${state.playViewMode === "list" ? SVG.grid : SVG.list}</button>
            <button type="button" class="m-icon-btn" data-action="open-import-sheet" aria-label="导入角色卡" title="导入角色卡">${SVG.upload}</button>
            <button type="button" class="m-icon-btn" data-action="start-play-batch" data-mode="select" aria-label="批量管理与多选" title="批量多选">${SVG.checkList}</button>
          `}
        </div>
      </header>
      <div class="m-play-filter-row ${state.playSearchOpen ? "is-search-open" : ""}">
        <div class="m-play-filter-pills-wrap">
          <button type="button" class="m-play-search-toggle" data-action="open-play-search-inline" aria-label="搜索作品" aria-expanded="${String(Boolean(state.playSearchOpen))}" title="搜索作品">${SVG.search}</button>
          <div class="m-hscroll-pills" role="tablist" aria-label="作品分组">
            ${(() => {
              const counts = getPlayEngineScopedCounts(visible);
              return `
                <button type="button" class="m-chip ${state.activeCollectionId === "all" && !editingCol ? "is-active" : ""}" data-action="select-collection" data-col-id="all">全部 <span class="m-chip-count">${counts.total}</span></button>
                ${state.collections.map((col) => {
                  const scopedCount = counts.byCollection.get(col.id) ?? 0;
                  return `<button type="button" class="m-chip ${state.activeCollectionId === col.id && !editingCol ? "is-active" : ""}" data-action="select-collection" data-col-id="${esc(col.id)}">${esc(col.name)} <span class="m-chip-count">${scopedCount}</span></button>`;
                }).join("")}
              `;
            })()}
          </div>
          <button type="button" class="m-chip m-chip--manage m-chip--manage-right ${state.topDropdown === "play-collections" ? "is-active" : ""}" data-action="open-collections-dropdown" aria-expanded="${String(state.topDropdown === "play-collections")}">管理分组</button>
        </div>
        <div class="m-play-inline-search" aria-hidden="${String(!state.playSearchOpen)}">
          <button type="button" class="m-play-inline-search-btn" data-action="submit-play-search-inline" aria-label="确认搜索" title="搜索">${SVG.search}</button>
          <input type="search" id="m-play-search-input" class="m-search-input" placeholder="搜索角色卡、题材或简介……" value="${esc(state.playSearch)}" tabindex="${state.playSearchOpen ? "0" : "-1"}">
          <button type="button" class="m-play-inline-search-close" data-action="close-play-search-inline" aria-label="关闭搜索" title="关闭搜索">${SVG.close}</button>
        </div>
      </div>
      <div class="m-scroll m-library-list">
        ${listHTML}
      </div>
      ${editingCol ? `
        <footer class="m-page-footer">
          <div style="display: flex; align-items: center; justify-content: space-between; font-size: 12.5px; color: var(--text-secondary);">
            <span>正在为「<strong style="color: var(--text-primary);">${esc(editingCol.name)}</strong>」选卡</span>
            <span>已选 <strong style="color: var(--accent);">${state.editingCollectionCardIds.length}</strong> 张</span>
          </div>
          <div class="m-grid-2">
            <button type="button" class="m-btn-secondary" data-action="cancel-edit-collection">取消</button>
            <button type="button" class="m-btn-primary" data-action="save-edit-collection">保存分组</button>
          </div>
        </footer>
      ` : ""}
    `;
  }

  // ==================== FULLSCREEN EDGE-TO-EDGE COVER SHOWCASE & EXPORT PAGE ====================
  function renderCoverFullPage(cardId) {
    const c = getCard(cardId);
    const m = estimateCardMetrics(c);
    return `
      <div class="cover-full-wrap">
        <div class="cover-full-float-top">
          <button type="button" class="cover-full-float-btn" data-action="nav-back" aria-label="返回">${SVG.back}</button>
          <span class="cover-full-float-title">${esc(c.title)}</span>
          <span style="width: 36px;"></span>
        </div>
        <div class="cover-full-stage" data-action="nav-back" style="cursor: pointer;" title="轻点图片或下滑关闭">
          <img class="cover-full-img" src="${esc(c.cover)}" alt="${esc(c.title)}">
        </div>
        <footer class="cover-full-foot">
          <div class="cover-foot-actions cover-foot-actions--3">
            <button type="button" class="cover-dark-btn" data-action="open-pick-cover-sheet" data-card-id="${esc(c.id)}">更换封面</button>
            <button type="button" class="cover-dark-btn cover-dark-btn--primary" data-action="export-card-png" data-card-id="${esc(c.id)}">导出 PNG</button>
            <button type="button" class="cover-dark-btn" data-action="export-card-json" data-card-id="${esc(c.id)}">导出 JSON</button>
          </div>
        </footer>
      </div>
    `;
  }

  // ==================== FULLSCREEN EXTENSION SHARE DETAIL PAGE ====================
  function renderExtShareFullPage(shareId) {
    const s = state.communityShares.find((x) => x.id === shareId) || state.communityShares[0];
    if (!s) return "";
    return `
      <div class="cover-full-wrap" style="background: var(--bg-base);">
        <div class="cover-full-float-top">
          <button type="button" class="cover-full-float-btn" data-action="nav-back" aria-label="返回广场">${SVG.back}</button>
          <span class="cover-full-float-title">${esc(s.title)}</span>
          <span style="width: 36px;"></span>
        </div>
        <div class="m-scroll">
          <img src="${esc(s.cover)}" alt="${esc(s.title)}" style="width: 100%; aspect-ratio: 3 / 4; object-fit: cover; display: block;">
          <div class="m-pad">
            <div style="display: flex; justify-content: space-between; align-items: baseline; gap: 8px;">
              <strong style="font-size: 18px;">${esc(s.title)}</strong>
              <span style="font-size: 12px; color: var(--text-muted);">↓ ${esc(s.downloads)}</span>
            </div>
            <div style="display: flex; gap: 6px; flex-wrap: wrap; align-items: center;">
              <span class="m-tag m-tag--accent">${esc(s.genre)}</span>
              <span class="m-tag">${esc(s.author)}</span>
              ${(s.tags || []).map((t) => `<span class="m-tag">#${esc(t)}</span>`).join("")}
            </div>
            <p style="margin: 0; font-size: 13.5px; line-height: 1.7; color: var(--text-secondary);">${esc(cleanPreviewSnippet(s.synopsis))}</p>
          </div>
        </div>
        <footer class="m-page-footer">
          <button type="button" class="m-btn-primary" style="width: 100%;" data-action="open-import-sheet">导入本地角色卡</button>
        </footer>
      </div>
    `;
  }

  // ==================== STORY ROOM + CURRENT CARD MEMORY + QQ CARD DETAIL ====================
  function renderPlayRoom(cardId) {
    const card = getCard(cardId || state.activeCardId);
    state.activeCardId = card.id;
    const sys = getSystem(card.systemId);
    const msgs = card.messages || [];
    const vmForCard = state.storyMemoryV1?.active && state.storyMemoryV1.cardId === card.id ? state.storyMemoryV1 : null;
    const memCount = vmForCard
      ? Math.max(Number(vmForCard.allPrimaryTotal ?? 0), Number(vmForCard.total || 0), (vmForCard.items || []).length)
      : getCardMemories(card.id).length;
    const writer = selectedWriter(card.runtimeId, card.protocol, state.backendSlotOverrides, getEnabledModels());
    const modelInfo = card.runtimeId === 'agent-tavern' && writer || getActiveModelInfo("play");
    const playLabel = writer ? `主笔 · ${writer.label}` : modelInfo.label;
    const modeClass = state.readingMode === "bubble" ? "mode-bubble" : "mode-novel";
    const lastMsg = msgs[msgs.length - 1];
    const choices = (state.showActionChoices !== false && !state.isStreaming && lastMsg && !["author-panel", "disabled"].includes(lastMsg.optionsSource) && lastMsg.choices) || [];
    const isSandbox = state.sandboxTrialCardId === card.id;
    const hostTrial = isSandbox && hostMode;
    const safety = getCardSafety(card.id);
    const hideEmbeds = !safety.enhancedUi;
    const greetings = card.greetings || [];
    const activeGrIdx = card.activeGreetingIdx || 0;
    const canSwipeGreeting = !hostTrial && msgs.length === 1 && newSaveLabels(card).length > 1;
    const showVisionWarn = state.playAttachments.length > 0 && !modelInfo.vision && !state.visionBridge?.enabled;
    const isLwWork = card.protocol === "lw-work/v1";
    const lwDiffLabels = { hardcore: "硬核", relaxed: "平衡", protagonist: "主角" };
    const lwDiffMode = card.lwDifficultyMode || state.lwTrainerState?.difficultyMode || "hardcore";

    const useBrandBackdrop = !state.playCoverBgEnabled || !card.cover || isEngineDefaultCover(card.cover);
    const playAmbientSrc = useBrandBackdrop ? getBrandPlayBackdrop() : card.cover;
    const floorLimit = Math.max(30, Number(state.playVisibleFloorLimitByCard?.[card.id] || 30));
    const play = state.host?.snapshots?.[card.id];
    const stageReview = state.host?.atStageReview?.notice(play);
    const atIssue = !stageReview && atSettlementIssue(play);
    const repairIndex = atIssue ? msgs.findIndex(m => m.id === atIssue.turnId) : -1;
    const hiddenFloorsCount = Math.max(0, Math.min(msgs.length - floorLimit, repairIndex < 0 ? msgs.length : repairIndex));
    const visibleMsgs = hiddenFloorsCount > 0 ? msgs.slice(hiddenFloorsCount) : msgs;
    const activePersona = (state.userPersonas || []).find((p) => p.id === state.activePersonaId);
    const activePersonaName = activePersona?.name || "你";
    let lastAiId = null;
    for (let i = msgs.length - 1; i >= 0; i--) {
      if (msgs[i].role !== "user") { lastAiId = msgs[i].id; break; }
    }
    const isAtPlay = Boolean(card.runtimeId === 'agent-tavern' && play);
    const atProjected = Boolean(isAtPlay && !play.stShellState?.displayOnly);
    if (card.runtimeId === 'agent-tavern' && play?.messageMutation) lastAiId = settlementTurnId(play);
    const ctxSess = state.contextInsightSnapshot?.session || null;
    const ctxLast = ctxSess?.latest || ctxSess?.lastTurn || (Array.isArray(ctxSess?.timeline) ? ctxSess.timeline.at(-1) : null);
    const ctxUsed = Number(ctxLast?.promptTokens || 0);
    const ctxWin = Number(ctxLast?.contextWindow || 0);
    const ctxRealPct = ctxUsed > 0 && ctxWin > 0 ? Math.min(100, Math.round((ctxUsed / ctxWin) * 100)) : 0;
    const ctxWarn = Boolean(
      isGlobalPluginOn("context") &&
      ((ctxRealPct >= (state.dshContextWarnPct || 80) && ctxRealPct > 0) || ctxSess?.shouldSuggestCompact)
    );

    if (card.cover) {
      try { nativeDocument.defaultView?.localStorage?.setItem("rph:last-cover", String(card.cover)); } catch {}
    }
    const diagEntry = state.atDiagnosticsByCard?.[card.id] || null;
    const hasAtDiagData = Boolean(
      diagEntry?.turnDirection || diagEntry?.settingRecallTrace || diagEntry?.styleRecallTrace || diagEntry?.directorTrace ||
      (Array.isArray(diagEntry?.hotPushLoreIds) && diagEntry.hotPushLoreIds.length) ||
      msgs.length > 1
    );
    return `
      <div class="m-play-ambient ${useBrandBackdrop ? "is-brand-backdrop" : ""}" aria-hidden="true"><img src="${esc(playAmbientSrc)}" alt=""></div>
      ${state.host?.safeModeActive ? `
        <div id="m-safe-mode-banner" role="alert" style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 12px;background:color-mix(in srgb,#d97706 16%,var(--bg-elevated,#fff));border-bottom:1px solid color-mix(in srgb,#d97706 42%,var(--border-subtle));font-size:12px;">
          <span><strong>安全模式</strong>：${esc(state.host.safeModeSummary || "第三方插件已暂停")}</span>
          <button type="button" class="m-pill-btn" style="flex:none;" data-action="open-settings" data-sec="backup">排障</button>
        </div>
      ` : ""}
      <header class="m-topbar m-topbar--chat">
        <div class="m-topbar-left"><button type="button" class="m-icon-btn" data-action="nav-back" aria-label="返回列表">${SVG.back}</button></div>
        <div class="m-topbar-center is-true-center">
          <h1 class="m-topbar-title">${esc(shortWorkTitle(card.title))}</h1>
          ${(() => {
            const fl = msgs.length ? (msgs[msgs.length - 1].floor || msgs.length) : 1;
            const snap = state.host?.snapshots?.[card.id];
            const anch = snap?.anchor;
            if (anch?.anchorId) {
              const clk = formatAnchorClock(anch.openingMinuteOfDay);
              const role = anch.player?.name ? `扮演 ${anch.player.name}` : "外来者";
              return `<span class="m-topbar-sub">第 ${fl} 层 · ${esc([clk, role].filter(Boolean).join(" · "))}</span>`;
            }
            const lwnScene = parseLwnScene(snap, card);
            const lwnTurn = resolveSnapshotTurnCount(snap, card);
            if (lwnScene) {
              const turnText = lwnTurn !== null ? `第 ${lwnTurn} 轮` : `第 ${fl} 层`;
              const shortClock = `${lwnScene.day}天 ${lwnScene.time}`;
              const placeHtml = lwnScene.place
                ? `<span class="m-topbar-sub-sep"> · </span><span class="m-topbar-sub-place">${esc(lwnScene.place)}</span>`
                : "";
              return `<button type="button" data-lwn-scene-badge data-action="lwn-scene-detail" data-lwn-day="${lwnScene.day}" data-lwn-time="${esc(lwnScene.time)}" data-lwn-place="${esc(lwnScene.place || "")}" data-lwn-full="${esc(lwnScene.label)}" title="${esc(lwnScene.tooltip)}" class="m-topbar-sub m-topbar-sub--btn"><span class="m-topbar-sub-fixed">${turnText} · ${esc(shortClock)}</span>${placeHtml}</button>`;
            }
            const fallbackSub = (() => {
              if (lwnTurn !== null && (snap?.runtimeId === "cooperative-rp-runtime" || card.runtimeId === "cooperative-rp-runtime")) {
                return `第 ${lwnTurn} 轮 · ${esc(card.activeBranch || "主线存档")}`;
              }
              return `第 ${fl} 层 · ${esc(card.activeBranch || "主线存档")}`;
            })();
            return `<span class="m-topbar-sub">${fallbackSub}</span>`;
          })()}
        </div>
        ${hostTrial ? `<button type="button" class="m-icon-btn" data-action="open-play-more-sheet" data-card-id="${esc(card.id)}" aria-label="本次试玩权限">${SVG.sliders}</button>` : `<div class="m-topbar-right" style="display: flex; gap: 2px; align-items: center; flex: none;">
          ${isLwWork && Number(play?.stage?.version) === 2 && !['floating', 'side'].includes(String(play?.stage?.placement || play?.lwUi?.placement || 'stage').toLowerCase()) && state.lwStageFallbackReading ? `<button type="button" class="m-pill-btn is-accent" style="min-height: 28px; padding: 0 9px; font-size: 11.5px; white-space: nowrap;" data-action="lw-stage-return-stage">返回舞台</button>` : ""}
          ${isLwWork && (Boolean(card.lwUi || play?.lwUi) || (Number(play?.stage?.version) === 2 && ['floating', 'side'].includes(String(play?.stage?.placement || play?.lwUi?.placement || '').toLowerCase()))) ? `<button type="button" class="m-pill-btn is-accent" style="min-height: 28px; padding: 0 8px; font-size: 11.5px; white-space: nowrap;" data-action="open-author-panel-sheet" title="打开作品面板">面板</button>` : ""}
          ${isLwWork && !card.lwNarrationUnsupported && play?.lwRules !== "classic" && play?.branchId && play?.opening?.id ? (() => {
            const chrPending = play?.lwChronicler?.status === "pending";
            return `<button type="button" class="m-pill-btn" style="min-height: 28px; padding: 0 8px; font-size: 11.5px; white-space: nowrap;" data-action="open-lw-narration-sheet" data-card-id="${esc(card.id)}" ${chrPending ? 'disabled data-chronicler-pending="1" title="场记整理中，请稍候切换"' : 'title="切换本局叙事视角"'}>${card.narrationMode === "dramatic" ? "戏剧" : card.narrationMode === "limited" ? "限知" : "视角"} ▾</button>`;
          })() : ""}
          ${isLwWork ? `<button type="button" class="m-pill-btn" style="min-height: 28px; padding: 0 9px; font-size: 11.5px; white-space: nowrap;" data-action="open-lw-difficulty-sheet" data-card-id="${esc(card.id)}" title="切换本局难度">${esc(lwDiffLabels[lwDiffMode] || "硬核")} ▾</button>` : ""}
          <button type="button" class="m-icon-btn" data-action="open-play-more-sheet" data-card-id="${esc(card.id)}" aria-label="游玩偏好与视图">${SVG.sliders}</button>
          <button type="button" class="m-icon-btn" data-action="open-card-detail" data-card-id="${esc(card.id)}" aria-label="作品详情与档案">${SVG.bookOpen}</button>
        </div>`}
      </header>
      ${hostTrial ? `<div class="m-sandbox-ribbon m-ws-trial" role="status">
        <strong>试玩草稿 · 第 ${play.trial.sourceRevision} 版</strong>
        <button type="button" class="m-pill-btn" data-action="sandbox-auto-trial" ${state.isStreaming ? 'disabled' : ''}>自动 3 轮</button>
        <button type="button" class="m-pill-btn is-accent" data-action="sandbox-back-workshop">回工坊</button>
      </div>` : isSandbox ? `
        <div class="m-sandbox-ribbon" role="status" style="flex-wrap: wrap; row-gap: 6px;">
          <span style="min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;"><strong>隔离试玩沙箱</strong> · ${state.sandboxSyncApplied ? "已同步到正式档" : "不污染正式档"}</span>
          <div style="display: flex; gap: 5px; flex: none;">
            <button type="button" class="m-pill-btn is-accent" style="min-height: 26px; padding: 0 8px; font-size: 11px;" data-action="sandbox-auto-trial">自动 3 轮</button>
            <button type="button" class="m-pill-btn" style="min-height: 26px; padding: 0 8px; font-size: 11px;" data-action="sandbox-back-workshop">回工坊</button>
            ${state.sandboxSyncApplied
              ? `<button type="button" class="m-pill-btn" style="min-height: 26px; padding: 0 9px; font-size: 11px; color: var(--danger);" data-action="sandbox-sync-undo">撤销同步</button>`
              : `<button type="button" class="m-pill-btn is-primary" style="min-height: 26px; padding: 0 9px; font-size: 11px;" data-action="open-sandbox-sync-sheet">查看差异</button>`}
          </div>
          ${state.sandboxTrialLog && state.sandboxTrialLog.length ? `
            <div style="width: 100%; font-size: 11px; color: var(--text-secondary); padding-top: 4px; border-top: 1px dashed var(--border-subtle); display: flex; flex-direction: column; gap: 2px;">
              ${state.sandboxTrialLog.map((line) => `<span>✓ ${esc(line)}</span>`).join("")}
            </div>
          ` : ""}
        </div>
      ` : ""}
      <div id="m-story-scroll" class="m-scroll" style="position: relative; z-index: 1;">
        <div class="story-stream">
          ${hideEmbeds ? `
            <div class="m-perm-notice" role="status">
              ${hostTrial && state.host.trial.permission && !state.host.trial.permission.grants ? '<span>正在核对本次试玩的互动权限…</span>' :
                hostTrial && typeof state.host.trial.permission?.grants?.card_iframe !== 'boolean' ? `
                <span>未能核对本次试玩的互动权限，面板已暂停。</span>
                <button type="button" class="msg-act-pill" data-action="trial-read-permissions" data-card-id="${esc(card.id)}" ${state.host.trial.changingGrant ? 'disabled' : ''}>重新核对</button>` : `
              <span>${hostTrial ? '本次试玩仅显示文字，操作面板已关闭。' : '已关闭增强界面与脚本，当前以纯文本模式渲染。'}</span>
              <button type="button" class="msg-act-pill" style="flex: none;" data-action="toggle-card-interactive" data-card-id="${esc(card.id)}">${hostTrial ? '开启面板' : '恢复开启'}</button>`}
            </div>
          ` : ""}
          ${hiddenFloorsCount > 0 ? `
            <button type="button" class="m-load-earlier-btn" data-action="play-load-earlier-floors" data-card-id="${esc(card.id)}">${!hostTrial && supportsHistory(state.host, 'historyPage', play) ? '按轮回看' : '↑ 展开更早 30 层'}（已折叠 ${hiddenFloorsCount} 层）</button>
          ` : ""}
          ${visibleMsgs.map((m, visIdx) => {
            const origIdx = hiddenFloorsCount + visIdx;
            const isUser = m.role === "user";
            const isLastAi = !isUser && m.id === lastAiId;
            const issue = !isUser && atIssue?.turnId === m.id ? atIssue : null;
            const showInlineGreeting = canSwipeGreeting && origIdx === 0;
            const hasSwipes = !isUser && ((Array.isArray(m.swipes) && m.swipes.length > 1) || Number(m.swipeCount) > 1);
            const speakerLabel = m.speaker || m.speakerName || m.characterName || (isUser ? activePersonaName : card.title);
            const realTimeline = !isUser && Array.isArray(m.timeline) && m.timeline.length ? m.timeline : [];
            const isRevealed = state.revealedMsgId === m.id;
            const chronicle = card.lwChronicler?.messageId === m.id ? card.lwChronicler : null;
            const rawPara = (m.paragraphs || []).join("\n\n");
            const rawParaSingle = m.originalSourceText || (m.paragraphs || []).join("\n");
            const manualPartsView = m._manualTranslationCache?.view === 'translated' && m._manualTranslationCache?.parts && (m._manualTranslationCache.sourceText === rawParaSingle || (m.stTranslationSource?.status === 'ok' && m._manualTranslationCache.sourceText === m.stTranslationSource.text))
              ? m._manualTranslationCache
              : null;
            const activeTranslatedParts = (m.autoTranslationView?.view === 'translated' && (m.autoTranslationView.sourceText === rawParaSingle || (m.stTranslationSource?.status === 'ok' && m.autoTranslationView.sourceText === m.stTranslationSource.text)))
              ? m.autoTranslationView
              : manualPartsView;
            const isPlainStReplaced = Boolean(!isUser && !atProjected && m.translationText && activeTranslatedParts && m.stDisplayPlainOnly && m.stDisplayCanSingleReplace !== false && !m.stAuthorPanel && !(Array.isArray(m.atAuthorPanels) && m.atAuthorPanels.length));
            const useReplaced = isPlainStReplaced || Boolean(!isUser && !atProjected && m.translationText && activeTranslatedParts && !m.hasStDisplayFrame && !m.displayHtml && !m.isolatedHtml && !m.stAuthorPanel && !(Array.isArray(m.atAuthorPanels) && m.atAuthorPanels.length));
            const hasSeparatePanelForMedia = Boolean((m.hasStDisplayFrame && !m.stDisplayPlainOnly) || (m.stDisplayPlainOnly && m.stDisplayCanSingleReplace === false) || m.displayHtml || m.isolatedHtml || m.stAuthorPanel || (Array.isArray(m.atAuthorPanels) && m.atAuthorPanels.length));
            const isStOrAtAssistant = !isUser && (card.runtimeId === 'sillytavern' || card.runtimeId === 'agent-tavern');
            const imagePluginOn = isGlobalPluginOn("image");
            const allowMediaPlacement = Boolean(isStOrAtAssistant && !useReplaced && !hasSeparatePanelForMedia && !state.isStreaming && imagePluginOn && state.host?.mediaPlacementEnabled);
            const placementPlan = (!isUser && isStOrAtAssistant && Array.isArray(m.mediaAttachments) && m.mediaAttachments.length)
              ? planTurnMediaParagraphPlacement({
                  attachments: m.mediaAttachments,
                  mediaLayout: m.mediaLayout || null,
                  imageEnabled: imagePluginOn,
                  isTranslated: useReplaced,
                  hasAuthorFrame: hasSeparatePanelForMedia
                })
              : null;
            const collapsedIds = (state.collapsedMediaAttIds ||= new Set());
            const renderPersistedImgCard = (att, imgIdx, total) => {
              const lbl = formatMediaAttachmentLabel(att, imgIdx, total);
              const isCollapsed = collapsedIds.has(att.attachmentId);
              const isPlaced = Boolean(att.placement?.displayRevision && att.placement?.afterBlockId);
              const showNotice = Boolean(m.generatedImgNotice && (m.generatedImgAttId === att.attachmentId || (!m.generatedImgAttId && total === 1)));
              const noticeHtml = showNotice
                ? `<div class="m-media-prompt-notice" style="margin-top:6px;font-size:12px;color:var(--text-muted);" data-media-prompt-notice role="status">${esc(m.generatedImgNotice)}</div>`
                : '';
              const placeBtns = allowMediaPlacement
                ? `<button type="button" class="msg-act-pill" data-action="open-media-placement" data-msg-id="${esc(m.id)}" data-att-id="${esc(att.attachmentId)}">${isPlaced ? '调整位置' : '放到段间'}</button>${isPlaced ? `<button type="button" class="msg-act-pill" data-action="unplace-media-attachment" data-msg-id="${esc(m.id)}" data-att-id="${esc(att.attachmentId)}">移回楼层</button>` : ''}`
                : '';
              if (isCollapsed) {
                return `<div class="m-msg-extra is-collapsed" data-persisted-media-attachment="${esc(att.attachmentId)}" data-media-kind="image" data-collapsed="true"><div class="m-msg-extra-head"><span>${esc(lbl)}（已收起）</span><span style="display:flex;gap:5px;flex-wrap:wrap;">${placeBtns}<button type="button" class="msg-act-pill" data-action="toggle-persisted-img-collapse" data-att-id="${esc(att.attachmentId)}">展开</button></span></div>${noticeHtml}</div>`;
              }
              return `<div class="m-msg-extra" data-persisted-media-attachment="${esc(att.attachmentId)}" data-media-kind="image"${isPlaced ? ' data-media-placed="true"' : ''}><div class="m-msg-extra-head"><span>${esc(lbl)}</span><span style="display:flex;gap:5px;flex-wrap:wrap;">${placeBtns}<button type="button" class="msg-act-pill" data-action="toggle-persisted-img-collapse" data-att-id="${esc(att.attachmentId)}">收起</button></span></div><img class="m-msg-extra-img" src="${esc(att.url)}" alt="${esc(lbl)}">${noticeHtml}</div>`;
            };
            return `
              <article class="story-msg ${isUser ? "is-user" : "is-assistant"} ${modeClass} ${isRevealed ? "is-revealed" : ""}" data-msg-id="${esc(m.id)}" data-floor="${m.floor || (origIdx + 1)}">
                ${state.showThinking && realTimeline.length ? `
                  <div class="m-story-thinking">
                    ${realTimeline.map((st) => `<span><strong>${esc(st.kind || "过程")}：</strong>${esc(st.text || "")}</span>`).join("")}
                  </div>
                ` : ""}
                ${(() => {
                  if (placementPlan?.mode === 'blocks') {
                    return `<div class="story-prose m-story-blocks" data-media-layout-mode="blocks" data-display-revision="${esc(m.mediaLayout?.displayRevision || '')}">${placementPlan.blocks.map((block) => {
                      const blockImgs = Array.isArray(block.images) && block.images.length
                        ? `<div class="m-story-block-media" data-after-block-id="${esc(block.blockId)}">${block.images.map((att, idx) => renderPersistedImgCard(att, idx, block.images.length)).join("")}</div>`
                        : "";
                      return `<div class="m-story-block" data-block-id="${esc(block.blockId)}">${block.html}</div>${blockImgs}`;
                    }).join("")}</div>`;
                  }
                  if (useReplaced) {
                    const replaced = resolveTranslatedPlainProse(activeTranslatedParts.sourceText, activeTranslatedParts.parts, 'translated')
                      || applyTranslationPartsToText(activeTranslatedParts.sourceText, activeTranslatedParts.parts, 'translated');
                    return `<div class="story-prose" data-action="toggle-msg-reveal" data-msg-id="${esc(m.id)}" data-translation-view="translated">${renderMobileMarkdown(replaced)}</div>`;
                  }
                  if (!isUser && !atProjected && m.stDisplayPlainOnly && m.stDisplayPlainHtml) {
                    return `<div class="story-prose" data-action="toggle-msg-reveal" data-msg-id="${esc(m.id)}" data-translation-view="original">${m.stDisplayPlainHtml}</div>`;
                  }
                  return `<div class="story-prose" data-action="toggle-msg-reveal" data-msg-id="${esc(m.id)}"${atProjected && !isUser ? ' data-at-projection' : ''}>${atProjected && !isUser ? '' : renderMobileMarkdown(rawPara)}</div>`;
                })()}
                ${m.hiddenFromContext ? `<div class="m-perm-notice" data-lw-hidden-badge="true" role="status">
                  <span>已对后续上下文隐藏（不回滚已结事实与硬账，仍可阅读）</span>
                  ${state.host?.lwSessionControls === true && isFormalLwSnapshot(play) && Number.isSafeInteger(m.turnNumber) && m.turnNumber >= 1 ? `<button type="button" class="msg-act-pill" data-action="lw-toggle-turn-hidden" data-card-id="${esc(card.id)}" data-turn-number="${m.turnNumber}" data-turn-id="${esc(m.turnId || "")}" data-next-hidden="false">恢复上下文</button>` : ''}
                </div>` : ''}
                ${chronicle && chronicle.status !== 'settled' ? `<div class="m-perm-notice" role="status">
                  <span>${chronicle.status === 'pending' ? '正文已保存，正在记录本轮变化…' : chronicle.status === 'unknown' ? '旧档缺少完整场记凭据，可以继续游玩。' : '正文和前台账目已保存，请补齐场记后继续。'}</span>
                  ${chronicle.status === 'failed' ? `<button type="button" class="msg-act-pill" data-action="msg-op" data-op="retry-chronicler" data-msg-id="${esc(m.id)}">重跑本轮场记</button>` : ''}
                </div>` : ''}
                ${issue ? `<div class="m-perm-notice" role="status">
                  <span>${esc(issue.message)}</span>
                  <button type="button" class="msg-act-pill" style="flex: none" data-action="msg-op" data-op="retry-settlement" data-msg-id="${esc(m.id)}" ${state.isStreaming || state.host?.atRetry?.sessionId === card.sessionId ? 'disabled' : ''}>${issue.action}</button>
                </div>` : ''}
                ${!isUser && isLastAi && play?.settlementPendingTurnId === m.id && !issue ? `<div class="m-perm-notice is-calm" data-settlement-pending="true" role="status">
                  <span>正文已保存，正在同步本轮状态与账目…</span>
                </div>` : ''}
                ${!isUser && isLastAi && (card.runtimeId === 'agent-tavern' || play?.lwSuggestions) && m.optionsSource === 'failed' && !stageReview && !issue && !play?.settlementPendingTurnId && !state.isStreaming ? (() => {
                  const hasAuthorControls = Boolean(m.atAuthorPanels?.length || m.choices?.length);
                  const calmScene = hasAuthorControls || m.optionsFailureCode === 'OPTIONS_SCENE_EMPTY' || m.optionsFailureCode === 'OPTIONS_SCENE_UNVERIFIED';
                  return `<div class="m-perm-notice ${calmScene ? 'is-calm' : ''}" role="status" data-options-failure-code="${esc(m.optionsFailureCode || '')}">
                  <span>${hasAuthorControls ? '本轮卡面已提供互动选项，未额外生成快捷建议，可直接操作或输入对话。' : (calmScene ? '当前场景暂无需快捷行动建议，可直接输入对话。' : '本轮未生成快捷行动建议，正文与状态不受影响，可直接输入对话。')}</span>
                  <button type="button" class="msg-act-pill" data-action="msg-op" data-op="retry-options" data-msg-id="${esc(m.id)}">重生成建议</button>
                </div>`;
                })() : ''}
                ${(() => {
                  if (isUser || card.runtimeId !== 'sillytavern') return '';
                  const badge = formatStVariableUpdateBadge(m.variableUpdate);
                  const stRepairInfo = isLastAi && !hostTrial
                    ? getStRepairTarget(play, {
                        capabilityEnabled: Boolean(state.host?.stVariableRepairEnabled),
                        busy: Boolean(state.isStreaming || state.host?.stVarRepairBusy)
                      })
                    : null;
                  const stUndoEntry = isLastAi && !hostTrial && typeof state.host?.getStVarUndoForMessage === 'function'
                    ? state.host.getStVarUndoForMessage(play, m.id, { busy: Boolean(state.isStreaming) })
                    : null;
                  const repairBtn = stRepairInfo
                    ? `<button type="button" class="msg-act-pill" data-action="open-st-var-repair" data-msg-id="${esc(m.id)}">仅修变量</button>`
                    : '';
                  const undoBtn = stUndoEntry
                    ? `<button type="button" class="msg-act-pill" data-action="undo-st-var-repair" data-msg-id="${esc(m.id)}" ${state.host?.stVarRepairBusy ? 'disabled' : ''}>${state.host?.stVarRepairBusy ? '正在撤销…' : '撤销本次变量修复'}</button>`
                    : '';
                  if (badge?.kind === 'failed') {
                    return `<div class="m-perm-notice" role="status" data-variable-update-status="failed">
                      <span>${esc(badge.text)}</span>
                      <div style="display:flex;gap:6px;flex-wrap:wrap;">${repairBtn}${undoBtn}</div>
                    </div>`;
                  }
                  if (badge?.kind === 'applied' || repairBtn || undoBtn) {
                    return `<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-top:6px;" data-st-var-row="${esc(m.id)}">
                      ${badge ? `<div class="m-st-var-badge" style="margin-top:0;" role="status" data-variable-update-status="applied" ${badge.repaired ? 'data-variable-repaired="1"' : ''}>${esc(badge.text)}</div>` : ''}
                      ${repairBtn}${undoBtn}
                    </div>`;
                  }
                  return '';
                })()}
                ${m.attachments && m.attachments.length ? `<div style="display: flex; gap: 5px; flex-wrap: wrap;">${m.attachments.map((a) => `<span class="m-tag m-tag--accent">附件：${esc(a)}</span>`).join("")}</div>` : ""}
                ${(m.ttsPlaying || m.ttsAudioUrl) ? `<div class="m-msg-extra m-msg-tts-bar"><div class="m-msg-extra-head"><span>语音朗读 · ${esc(state.tts.voice || "alex")}</span><button type="button" class="msg-act-pill" data-action="msg-stop-tts" data-msg-id="${esc(m.id)}" aria-label="关闭语音播放条">关闭</button></div>${m.ttsAudioUrl ? `<audio controls preload="metadata" class="m-msg-tts-audio" data-tts-audio-msg="${esc(m.id)}" src="${esc(m.ttsAudioUrl)}"></audio>` : `<span>正在播放本楼语音……</span>`}</div>` : ""}
                ${!isUser && isGlobalPluginOn("tts") ? (() => {
                  const { audios: persistedAudios } = partitionMessageMediaAttachments(m.mediaAttachments);
                  const showAudios = m.ttsAudioUrl ? persistedAudios.filter((a) => a.url !== m.ttsAudioUrl) : persistedAudios;
                  if (!showAudios.length) return "";
                  return showAudios.map((att, audioIdx) => {
                    const lbl = formatMediaAttachmentLabel(att, audioIdx, showAudios.length);
                    return `<div class="m-msg-extra m-msg-tts-bar" data-persisted-media-attachment="${esc(att.attachmentId)}" data-media-kind="audio"><div class="m-msg-extra-head"><span>${esc(lbl)}</span></div><audio controls preload="metadata" class="m-msg-tts-audio" data-persisted-audio-id="${esc(att.attachmentId)}" data-tts-audio-msg="${esc(m.id)}" src="${esc(att.url)}"></audio></div>`;
                  }).join("");
                })() : ""}
                ${(() => {
                  if (!m.translationText) return '';
                  const rawParaSingle = m.originalSourceText || (m.paragraphs || []).join("\n");
                  const manualPartsView = m._manualTranslationCache?.view === 'translated' && m._manualTranslationCache?.parts && (m._manualTranslationCache.sourceText === rawParaSingle || (m.stTranslationSource?.status === 'ok' && m._manualTranslationCache.sourceText === m.stTranslationSource.text))
                    ? m._manualTranslationCache
                    : null;
                  const activeTranslatedParts = (m.autoTranslationView?.view === 'translated' && (m.autoTranslationView.sourceText === rawParaSingle || (m.stTranslationSource?.status === 'ok' && m.autoTranslationView.sourceText === m.stTranslationSource.text)))
                    ? m.autoTranslationView
                    : manualPartsView;
                  const hasSeparatePanel = Boolean((m.hasStDisplayFrame && !m.stDisplayPlainOnly) || (m.stDisplayPlainOnly && m.stDisplayCanSingleReplace === false) || m.displayHtml || m.isolatedHtml || m.stAuthorPanel || (Array.isArray(m.atAuthorPanels) && m.atAuthorPanels.length));
                  const alreadyReplaced = Boolean(!isUser && !atProjected && activeTranslatedParts && !hasSeparatePanel);
                  if (alreadyReplaced) {
                    return `<div class="m-msg-extra" data-translation-toggle-bar="translated"><div class="m-msg-extra-head"><span>已切换为译文 · ${esc(m.translationLang || '')}</span><button type="button" class="msg-act-pill" data-action="msg-close-extra" data-msg-id="${esc(m.id)}" data-field="translationText">查看原文</button></div></div>`;
                  }
                  const label = (m.stDisplayPlainOnly && m.stDisplayCanSingleReplace === false)
                    ? `译文（保留原文代码）${m.translationLang ? ` · ${esc(m.translationLang)}` : ''}`
                    : (m.autoTranslationView?.view === 'translated' || m._manualTranslationCache?.view === 'translated') && hasSeparatePanel
                      ? `译文（原卡面板另行显示）${m.translationLang ? ` · ${esc(m.translationLang)}` : ''}`
                      : '双语对照';
                  return `<div class="m-msg-extra" data-translation-view="bilingual"><div class="m-msg-extra-head"><span>${label}</span><button type="button" class="msg-act-pill" data-action="msg-close-extra" data-msg-id="${esc(m.id)}" data-field="translationText">收起</button></div><span>${esc(m.translationText)}</span></div>`;
                })()}
                ${(() => {
                  const allPersistedImgs = partitionMessageMediaAttachments(m.mediaAttachments).images;
                  const hasPersistedMatch = Boolean(m.generatedImgAttId && allPersistedImgs.some((a) => a.attachmentId === m.generatedImgAttId));
                  const showTempImg = Boolean(m.generatedImg && !hasPersistedMatch);
                  const tempHtml = showTempImg
                    ? `<div class="m-msg-extra"><div class="m-msg-extra-head"><span>本楼剧情配图</span><button type="button" class="msg-act-pill" data-action="msg-close-extra" data-msg-id="${esc(m.id)}" data-field="generatedImg">收起</button></div><img class="m-msg-extra-img" src="${esc(m.generatedImg)}" alt="剧情配图">${m.generatedImgNotice ? `<div style="margin-top:6px;font-size:12px;color:var(--text-muted);" data-media-prompt-notice role="status">${esc(m.generatedImgNotice)}</div>` : ""}</div>`
                    : "";
                  if (isUser || !imagePluginOn) return tempHtml;
                  const showImgs = placementPlan ? placementPlan.floorImages : allPersistedImgs;
                  const notices = placementPlan?.fallbackNotices?.length
                    ? placementPlan.fallbackNotices.map((n) => `<div class="m-media-fallback-notice" data-media-placement-fallback role="status">${esc(n)}</div>`).join("")
                    : "";
                  if (!showImgs.length && !notices) return tempHtml;
                  return `${tempHtml}${notices}${showImgs.map((att, imgIdx) => renderPersistedImgCard(att, imgIdx, showImgs.length)).join("")}`;
                })()}
                ${m.nativeEmbed && !hideEmbeds ? `<div class="author-panel-bar"><span class="author-panel-summary">${esc(m.nativeEmbed.summaryLabel)}</span><button type="button" class="author-panel-open-btn" data-action="open-author-panel-sheet" data-msg-id="${esc(m.id)}">展开面板</button></div>` : ""}
                ${isLastAi && choices.length ? `<div class="story-choices" role="group" aria-label="推荐行动">${choices.map((ch, idx) => `<button type="button" class="story-choice-btn" data-action="fill-choice" data-text="${esc(ch)}"><span class="story-choice-num">${idx + 1}：</span><span class="story-choice-text">${esc(ch)}</span></button>`).join("")}</div>` : ""}
                <div class="m-msg-bar ${(isLastAi || showInlineGreeting) ? "m-msg-bar--latest" : "m-msg-bar--tap"}" aria-label="楼层轻操作">
                  <div class="m-msg-bar-icons">
                    ${!isUser && hasSwipes ? `
                      <div class="m-msg-greeting-inline" aria-label="切换生成候选">
                        <button type="button" class="m-msg-greeting-arrow" data-action="msg-swipe" data-msg-id="${esc(m.id)}" data-delta="-1" aria-label="上一条候选">‹</button>
                        ${!hostTrial && card.runtimeId === 'sillytavern' && state.host?.stSwipeHistoryEnabled
                          ? `<button type="button" class="m-msg-greeting-count" data-action="open-st-swipe-history" data-msg-id="${esc(m.id)}" title="查看全部历史版本">${(m.swipeId || 0) + 1}/${Array.isArray(m.swipes) && m.swipes.length > 1 ? m.swipes.length : Number(m.swipeCount)}</button>`
                          : `<span class="m-msg-greeting-count" style="cursor: default;">${(m.swipeId || 0) + 1}/${Array.isArray(m.swipes) && m.swipes.length > 1 ? m.swipes.length : Number(m.swipeCount)}</span>`}
                        <button type="button" class="m-msg-greeting-arrow" data-action="msg-swipe" data-msg-id="${esc(m.id)}" data-delta="1" aria-label="下一条候选">›</button>
                      </div>
                    ` : showInlineGreeting && card.newSaveOpenings !== undefined ? `
                      <button type="button" class="msg-act-pill" data-action="open-new-save-sheet" data-card-id="${esc(card.id)}">另选开场白开新档</button>
                    ` : showInlineGreeting ? `
                      <div class="m-msg-greeting-inline" aria-label="切换开场白">
                        <button type="button" class="m-msg-greeting-arrow" data-action="play-swipe-greeting" data-delta="-1" aria-label="上一条开场白">‹</button>
                        <button type="button" class="m-msg-greeting-count" data-action="open-branches-sheet" data-card-id="${esc(card.id)}" title="查看全部开场白">${activeGrIdx + 1}/${greetings.length}</button>
                        <button type="button" class="m-msg-greeting-arrow" data-action="play-swipe-greeting" data-delta="1" aria-label="下一条开场白">›</button>
                      </div>
                    ` : ""}
                    ${isLastAi && !isLwWork ? `<button type="button" class="m-msg-icon-btn" data-action="msg-op" data-op="regen" data-msg-id="${esc(m.id)}" aria-label="重新生成" title="重新生成">${SVG.regen}</button>` : ""}
                    <button type="button" class="m-msg-icon-btn" data-action="msg-op" data-op="copy" data-msg-id="${esc(m.id)}" aria-label="复制正文" title="复制正文">${SVG.copy}</button>
                    ${(isAtPlay ? canEditAt(play, m.id) : !hostTrial && origIdx !== 0) ? `<button type="button" class="m-msg-icon-btn" data-action="msg-op" data-op="edit" data-msg-id="${esc(m.id)}" aria-label="编辑本楼" title="编辑本楼">${SVG.edit}</button>` : ''}
                    ${hostTrial ? '' : `<button type="button" class="m-msg-icon-btn" data-action="msg-op" data-op="fork" data-msg-id="${esc(m.id)}" aria-label="从本楼分叉" title="从本楼分叉">${SVG.fork}</button>`}
                    ${!isUser ? `<button type="button" class="m-msg-icon-btn m-msg-fs-btn" data-action="toggle-floor-fullscreen" data-msg-id="${esc(m.id)}" data-is-last-ai="${isLastAi ? "1" : "0"}" aria-label="全屏查看卡内界面" title="全屏查看卡内界面">${SVG.maximize}</button>` : ""}
                    ${!hostTrial && (!hostMode || card.runtimeId === 'sillytavern') && origIdx > 0 ? `<button type="button" class="m-msg-icon-btn m-msg-del-btn" data-action="open-confirm-delete-msg" data-msg-id="${esc(m.id)}" data-floor="${m.floor || (origIdx + 1)}" aria-label="删除本楼" title="删除本楼">${SVG.trash}</button>` : ""}
                    ${isStOrAtAssistant && !useReplaced && !hasSeparatePanelForMedia && !state.isStreaming && imagePluginOn && state.host?.mediaBlockImageEnabled ? `<button type="button" class="msg-act-pill" data-action="open-turn-block-image-sheet" data-msg-id="${esc(m.id)}">段间配图</button>` : ""}
                    ${hostTrial ? '' : `<button type="button" class="m-msg-icon-btn" data-action="open-msg-sheet" data-msg-id="${esc(m.id)}" aria-label="本楼更多操作" title="本楼更多操作">${SVG.dots}</button>`}
                  </div>
                </div>
              </article>
            `;
          }).join("")}
          ${choices.length && !visibleMsgs.some((msg) => msg.role !== "user" && msg.id === lastAiId) ? `<div class="story-choices" role="group" aria-label="推荐行动">${choices.map((ch, idx) => `<button type="button" class="story-choice-btn" data-action="fill-choice" data-text="${esc(ch)}"><span class="story-choice-num">${idx + 1}：</span><span class="story-choice-text">${esc(ch)}</span></button>`).join("")}</div>` : ""}
        </div>
        <div id="m-st-stage-apps-host" style="padding: 8px 12px 20px; display: flex; flex-direction: column; gap: 10px;" hidden></div>
      </div>
      <button type="button" id="m-scroll-bottom-btn" class="m-scroll-bottom-btn" data-action="scroll-story-bottom" hidden>${(state.isStreaming || state.playHasUnreadReply) ? "↓ 新回复" : "↓ 回到底部"}</button>
      <footer class="m-composer-wrap m-composer-wrap--island">
        ${(() => {
          if (!hostTrial && !state.isStreaming && play?.protocol === "lwn/v1" && play.interruptedRequest) {
            const pending = play.interruptedRequest;
            const previewText = String(pending.text || "").replace(/\s+/g, " ").trim();
            const preview = previewText.length > 48 ? `${previewText.slice(0, 48)}…` : previewText;
            return `<div class="m-play-recovery-bar" data-recovery-kind="lwn-interrupted" role="status">
              <span class="m-play-recovery-text">第 ${esc(String(pending.turnNumber ?? 0))} 楼的上一条发送在中断前未确认完成。原分支已保留，不会自动重发；新建分支继续可能另收费。${preview ? `原输入：「${esc(preview)}」` : ""}</span>
              <div class="m-play-recovery-actions">
                <button type="button" class="msg-act-pill" data-action="play-lwn-recovery-check">核对原档</button>
                <button type="button" class="m-pill-btn is-primary" style="min-height: 26px; padding: 0 10px; font-size: 11.5px;" data-action="play-lwn-recovery-fork">新建分支并恢复</button>
              </div>
            </div>`;
          }
          const lwnFailedDraft = (!hostTrial && !state.isStreaming && play?.protocol === "lwn/v1" && !play.interruptedRequest
            && (!play.generation?.state || play.generation.state === "idle")
            && play.failedDraft
            && typeof play.failedDraft.requestId === "string" && play.failedDraft.requestId.trim()
            && typeof play.failedDraft.text === "string" && play.failedDraft.text.trim()
            && Number.isSafeInteger(play.failedDraft.turnNumber) && play.failedDraft.turnNumber >= 0 && play.failedDraft.turnNumber === play.turnCount)
            ? play.failedDraft : null;
          const lwnFailedDraftKey = lwnFailedDraft
            ? `${play.runtimeId || ""}::${play.workId || ""}::${play.sessionId || ""}::${play.branchId || ""}::${String(play.revision ?? "")}::${lwnFailedDraft.requestId}`
            : "";
          if (lwnFailedDraft && state.lwnFailedDraftDismissedKey !== lwnFailedDraftKey) {
            const previewText = String(lwnFailedDraft.text || "").replace(/\s+/g, " ").trim();
            const preview = previewText.length > 48 ? `${previewText.slice(0, 48)}…` : previewText;
            return `<div class="m-play-recovery-bar" data-recovery-kind="lwn-failed-draft" role="status">
              <span class="m-play-recovery-text">第 ${esc(String(lwnFailedDraft.turnNumber ?? 0))} 楼上一条输入已确认失败且未提交，可手动取回原文；不会自动发送。${preview ? `原输入：「${esc(preview)}」` : ""}</span>
              <div class="m-play-recovery-actions">
                <button type="button" class="m-pill-btn is-primary" style="min-height: 26px; padding: 0 10px; font-size: 11.5px;" data-action="play-lwn-failed-draft-restore">取回失败原稿</button>
                <button type="button" class="msg-act-pill" data-action="play-lwn-failed-draft-dismiss">暂不取回</button>
              </div>
            </div>`;
          }
          const banner = state.playRecoveryBanner;
          const matchesBanner = banner?.scope && samePlayRecoveryScope(banner.scope, {
            runtimeId: card.runtimeId,
            workId: card.workId || card.id,
            sessionId: card.sessionId,
            branchId: play?.branchId || card.branchId || null
          });
          if (matchesBanner) {
            const isAccepted = banner.status === "accepted";
            const requiresReview = banner.requiresReview === true;
            const committed = banner.committed === true;
            return `<div class="m-play-recovery-bar" data-recovery-kind="${esc(requiresReview ? "requires-review" : (banner.status || "unknown"))}" role="status">
              <span class="m-play-recovery-text">${esc(banner.message)}</span>
              <div class="m-play-recovery-actions">
                <button type="button" class="msg-act-pill" data-action="play-recovery-check">核对原档</button>
                ${isAccepted
                  ? `<button type="button" class="msg-act-pill" data-action="play-recovery-cancel">停止本轮</button>`
                  : requiresReview
                    ? `<button type="button" class="m-pill-btn is-primary" style="min-height: 26px; padding: 0 10px; font-size: 11.5px;" data-action="play-recovery-acknowledge">已核对，解除发送锁</button>`
                    : `<button type="button" class="msg-act-pill" data-action="play-recovery-reopen">重开此档</button>
                       ${committed || banner.scope?.hostPending || play?.protocol === "lwn/v1" ? "" : `<button type="button" class="msg-act-pill" data-action="play-recovery-dismiss">忽略并允许发送</button>`}`}
              </div>
            </div>`;
          }
          if (stageReview && !state.isStreaming && !state.host?.atRetry && play.sessionId === card.sessionId) {
            return `<div class="m-play-recovery-bar" data-recovery-kind="at-stage" role="status">
              <span class="m-play-recovery-text">${esc(stageReview.message)}</span>
              <div class="m-play-recovery-actions">
                <button type="button" class="msg-act-pill" data-action="play-at-stage-review" data-request-id="${esc(stageReview.requestId)}" data-confirm="${stageReview.confirm}">${stageReview.label}</button>
              </div>
            </div>`;
          }
          const staged = !hostTrial && !state.isStreaming
            ? describeStagedRecoveryBanner(play?.lwRecovery?.id ? play : (card.lwRecovery?.id ? { protocol: "lw-work/v1", lwRecovery: card.lwRecovery } : null))
            : null;
          if (staged) {
            return `<div class="m-play-recovery-bar" data-recovery-kind="${esc(staged.kind)}" role="status">
              <span class="m-play-recovery-text">${esc(staged.text)}</span>
              <div class="m-play-recovery-actions">
                <button type="button" class="m-pill-btn is-primary" style="min-height: 26px; padding: 0 10px; font-size: 11.5px;" data-action="play-lw-resume-recovery" data-recovery-id="${esc(staged.recoveryId)}">${esc(staged.actionLabel)}</button>
              </div>
            </div>`;
          }
          const reauth = state.playReauthBanner;
          if (reauth?.scope && samePlayRecoveryScope(reauth.scope, {
            runtimeId: card.runtimeId, workId: card.workId || card.id, sessionId: card.sessionId, branchId: play?.branchId || card.branchId || null
          })) {
            return `<div class="m-play-recovery-bar" data-recovery-kind="in-place-reauth" role="status">
              <span class="m-play-recovery-text">${esc(reauth.message)} 仅保留草稿，不会自动发送。</span>
              <div class="m-play-recovery-actions">
                <button type="button" class="m-pill-btn is-primary" style="min-height: 26px; padding: 0 10px; font-size: 11.5px;" data-action="play-in-place-reauthorize">前往权限设置</button>
                <button type="button" class="msg-act-pill" data-action="play-reauth-dismiss">关闭</button>
              </div>
            </div>`;
          }
          const stInterrupted = (!hostTrial && !state.isStreaming && state.stInterruptedState?.hint
            && state.stInterruptedState.dismissedKey !== state.stInterruptedState.hint.key
            && sameExactStInterruptedScope(state.stInterruptedState.hint.scope, play))
            ? state.stInterruptedState : null;
          if (stInterrupted) {
            const insp = stInterrupted.inspection;
            const ir = insp?.interruptedReply || null;
            const shortId = esc(String(stInterrupted.hint.requestId || "").slice(0, 12));
            return `<div class="m-play-recovery-bar" data-recovery-kind="st-interrupted" role="status">
              <span class="m-play-recovery-text">${esc(insp ? insp.message : `检测到此存档上一次发送（请求 ${shortId}）曾中断，可按原号核对记录（不会自动重发或写入楼层）。`)}</span>
              ${ir && (ir.draft || ir.text || ir.hasAttachments) ? `
                <div style="width:100%;display:flex;flex-direction:column;gap:4px;padding:7px 9px;border-radius:8px;background:var(--bg-surface);border:1px solid var(--border-subtle);font-size:12px;">
                  ${ir.draft ? `<div><strong>当时输入：</strong><span data-st-interrupted-draft style="white-space:pre-wrap;">${esc(ir.draft)}</span></div>` : ""}
                  ${ir.text ? `<div><strong>中断前已生成片段（仅核对，未入楼）：</strong><span data-st-interrupted-partial style="white-space:pre-wrap;">${esc(ir.text)}</span></div>` : ""}
                  ${ir.hasAttachments ? `<div style="color:var(--text-muted);">原消息含附件，如需发送请重新选择附件。</div>` : ""}
                </div>
              ` : ""}
              <div class="m-play-recovery-actions">
                <button type="button" class="msg-act-pill" data-action="play-st-interrupted-inspect" data-st-interrupted-key="${esc(stInterrupted.hint.key)}" data-st-interrupted-request-id="${esc(stInterrupted.hint.requestId)}" ${stInterrupted.loading ? "disabled" : ""}>${stInterrupted.loading ? "核对中…" : (insp ? "重新核对" : "核对中断记录")}</button>
                ${insp?.allowRestoreDraft ? `<button type="button" class="m-pill-btn is-primary" style="min-height: 26px; padding: 0 10px; font-size: 11.5px;" data-action="play-st-interrupted-restore-draft" data-st-interrupted-key="${esc(stInterrupted.hint.key)}" data-st-interrupted-request-id="${esc(stInterrupted.hint.requestId)}" ${stInterrupted.loading ? "disabled" : ""}>取回原输入到输入框</button>` : ""}
                ${typeof stInterrupted.confirmOverwriteSnapshot === "string" && insp?.allowRestoreDraft && !stInterrupted.loading ? `<button type="button" class="m-pill-btn is-danger" style="min-height: 26px; padding: 0 10px; font-size: 11.5px;" data-action="play-st-interrupted-restore-draft-force" data-st-interrupted-key="${esc(stInterrupted.hint.key)}" data-st-interrupted-request-id="${esc(stInterrupted.hint.requestId)}">确认替换为原稿</button>` : ""}
                <button type="button" class="msg-act-pill" data-action="play-st-interrupted-dismiss" data-st-interrupted-key="${esc(stInterrupted.hint.key)}" data-st-interrupted-request-id="${esc(stInterrupted.hint.requestId)}">暂不查看</button>
              </div>
            </div>`;
          }
          const stScriptScopeKey = play?.runtimeId === "sillytavern" && play?.sessionId
            ? `${play.runtimeId}::${play.workId || card.workId}::${play.sessionId}::${play.memoryScope?.branchId || card.branchId || "main"}`
            : "";
          const stScriptRes = stScriptScopeKey ? state.stScriptResultByScope?.[stScriptScopeKey] : null;
          if (stScriptRes && !stScriptRes.dismissed) {
            const canUndo = Boolean(stScriptRes.status === "applied" && state.host?.getStVarUndoForMessage?.(play, play?.messages?.at(-1)?.messageId, { busy: state.isStreaming }));
            return `<div class="m-play-recovery-bar" data-recovery-kind="st-script-${esc(stScriptRes.status || "info")}" role="status">
              <span class="m-play-recovery-text" data-st-script-result-status="${esc(stScriptRes.status || "")}">${esc(stScriptRes.message || "后台事件更新器状态已更新")}</span>
              <div class="m-play-recovery-actions">
                ${stScriptRes.running ? `<button type="button" class="msg-act-pill" data-action="st-script-cancel" data-request-id="${esc(stScriptRes.requestId || "")}">取消更新</button>` : ""}
                ${stScriptRes.running ? `<button type="button" class="msg-act-pill" data-action="st-script-result-refresh" data-request-id="${esc(stScriptRes.requestId || "")}">刷新</button>` : ""}
                ${canUndo ? `<button type="button" class="m-pill-btn is-primary" style="min-height: 26px; padding: 0 10px; font-size: 11.5px;" data-action="undo-st-var-repair">撤销变量修复</button>` : ""}
                <button type="button" class="msg-act-pill" data-action="st-script-result-dismiss">收起</button>
              </div>
            </div>`;
          }
          return "";
        })()}
        ${(() => {
          if (hostTrial) return "";
          const draftState = state.host?.readPlayDraft?.(card.id);
          if (!draftState?.isSlot) return "";
          const { text, pending, returned } = draftState;
          const rows = [];
          if (pending) {
            const hasBanner = Boolean(state.playRecoveryBanner?.requestId === pending.requestId);
            const hideAsInFlight = Boolean(
              draftState.inFlight === true
              && draftState.inFlightPendingRequestId === pending.requestId
              && !hasBanner
            );
            if (!hideAsInFlight) {
              const preview = String(pending.text || "").replace(/\s+/g, " ").trim();
              const short = preview.length > 48 ? `${preview.slice(0, 48)}…` : preview;
              rows.push(`<div class="m-play-draft-row" data-draft-kind="pending" data-request-id="${esc(pending.requestId)}">
                <span class="m-play-draft-text">待核对发送原稿（未自动重发）：「${esc(short)}」</span>
                <div class="m-play-draft-actions">
                  <button type="button" class="msg-act-pill" data-action="play-draft-copy" data-draft-kind="pending" data-request-id="${esc(pending.requestId)}">复制原稿</button>
                  ${hasBanner ? "" : `<button type="button" class="msg-act-pill" data-action="play-draft-check-pending" data-request-id="${esc(pending.requestId)}">核对原档</button>`}
                </div>
              </div>`);
            }
          }
          for (const item of returned || []) {
            const preview = String(item.text || "").replace(/\s+/g, " ").trim();
            const short = preview.length > 48 ? `${preview.slice(0, 48)}…` : preview;
            rows.push(`<div class="m-play-draft-row" data-draft-kind="returned" data-request-id="${esc(item.requestId)}">
              <span class="m-play-draft-text">上次未送达原稿：「${esc(short)}」</span>
              <div class="m-play-draft-actions">
                <button type="button" class="msg-act-pill" data-action="play-draft-copy" data-draft-kind="returned" data-request-id="${esc(item.requestId)}">复制</button>
                <button type="button" class="msg-act-pill" data-action="play-draft-restore" data-request-id="${esc(item.requestId)}" ${text ? 'title="请先清空或复制当前输入框内容后再取回"' : ""}>取回</button>
                <button type="button" class="msg-act-pill" data-action="play-draft-discard" data-request-id="${esc(item.requestId)}">放弃</button>
              </div>
            </div>`);
          }
          return rows.length ? `<div class="m-play-draft-strip" role="status">${rows.join("")}</div>` : "";
        })()}
        ${showVisionWarn ? `
          <div class="m-vision-warn" role="alert" style="margin: 0 0 6px;">
            <span>当前模型「${esc(modelInfo.label)}」不支持识图，无法读取图片附件</span>
            <button type="button" class="msg-act-pill" style="flex: none;" data-action="open-model-quick-sheet" data-scope="play">换模型</button>
          </div>
        ` : ""}
        <div class="m-composer-island">
          ${state.playAttachments.length ? `
            <div class="m-composer-chips" style="padding: 0 2px 2px;">
              ${state.playAttachments.map((f) => `<span class="m-ref-chip"><span class="m-ref-chip-text">${esc(f.name)}</span><button type="button" class="m-ref-chip-del" data-action="remove-attachment" data-scope="play" data-att-id="${esc(f.id)}" aria-label="移除附件">${SVG.close}</button></span>`).join("")}
            </div>
          ` : ""}
          <textarea id="m-play-input" class="m-island-input" rows="1" placeholder="${state.isStreaming ? "世界正在回应，可先写下轮草稿……" : (isLwWork ? "输入你的行动或对白……" : "输入行动或对白…")}"></textarea>
          <div class="m-island-toolbar">
            <div class="m-island-left">
              ${hostTrial ? '' : `<button type="button" class="m-island-plus-btn" data-action="open-plus-sheet" data-scope="play" aria-label="展开工具与全局插件">${SVG.plus}</button>`}
              ${ctxWarn ? `<button type="button" class="m-ctx-warn-dot" data-action="open-context-detail-sheet" data-scope="play" title="上下文占用偏高，点击查看或压缩">${ctxRealPct > 0 ? `${ctxRealPct}%` : "预警"}</button>` : ""}
            </div>
            <div class="m-island-right">
              ${playableModelKeys(state.providers).length ? `<button type="button" class="m-model-micro-btn" data-action="open-model-quick-sheet" data-scope="play" title="${esc(playLabel)}"><span>${esc(playLabel)}</span><span class="m-micro-chevron" aria-hidden="true">▾</span></button>`
                : '<button type="button" class="m-model-micro-btn is-unconfigured" data-action="open-settings" data-sec="models">配置模型</button>'}
              ${state.isStreaming
                ? `<button type="button" class="m-island-send-btn is-streaming" data-action="play-stop" aria-label="停止生成" title="停止生成">${SVG.stopSquare}</button>`
                : `<button type="button" class="m-island-send-btn" data-action="play-send" aria-label="发送" title="发送">${SVG.sendArrow}</button>`}
            </div>
          </div>
        </div>
      </footer>
    `;
  }

  // ==================== FULLSCREEN 存档列表（第一级） -> 分支列表（第二级） ====================
  function renderCardSavesPage(cardId) {
    const card = getCard(cardId || state.activeCardId);
    const saves = ensureCardSaves(card);
    return `
      <header class="m-topbar">
        <div class="m-topbar-left"><button type="button" class="m-icon-btn" data-action="nav-back" aria-label="返回">${SVG.back}</button></div>
        <div class="m-topbar-center is-true-center">
          <h1 class="m-topbar-title">存档管理</h1>
          <span class="m-topbar-sub">${esc(card.title)} · 共 ${saves.length} 档</span>
        </div>
        <div class="m-topbar-right">
          <button type="button" class="m-icon-btn" data-action="open-new-save-sheet" data-card-id="${esc(card.id)}" aria-label="新建存档" title="新建存档">${SVG.plus}</button>
        </div>
      </header>
      <div class="m-scroll">
        <div class="m-pad">
          <div class="m-card-group">
            ${saves.map((sv) => {
              const isAct = sv.id === card.activeSaveId;
              const brs = sv.branches || [];
              if (card.protocol === 'lw-work/v1' || card.protocol === 'lwn/v1' || card.runtimeId === 'cooperative-rp-runtime') return `
                <button type="button" class="m-cell" data-action="pick-save-branch" data-card-id="${esc(card.id)}" data-save-id="${esc(sv.id)}"${brs[0]?.unavailable ? ' disabled aria-disabled="true"' : ''}>
                  <span class="m-cell-main"><span class="m-cell-title">${esc(sv.name)}</span>
                    <span class="m-cell-sub">${brs[0]?.unavailable ? `不可用 · ${esc(formatUnavailableSaveReason(brs[0]?.code))}` : `存档 ${esc(sv.id.slice(-6))}`}</span></span>
                  ${isAct ? '<span class="m-tag m-tag--accent">当前</span>' : (brs[0]?.unavailable ? '<span class="m-tag">不可用</span>' : SVG.chevron)}
                </button>`;
              const maxFloor = brs.reduce((n, b) => Math.max(n, b.floors || 1), 1);
              const swiped = state.swipedKey === `save:${card.id}:${sv.id}`;
              return `
                <div class="qq-swipe-item ${swiped ? "is-swiped" : ""}" data-swipe-key="save:${esc(card.id)}:${esc(sv.id)}" style="--swipe-w: ${saves.length > 1 ? 132 : 66}px; --swipe-cols: ${saves.length > 1 ? 2 : 1};">
                  <div class="qq-swipe-actions">
                    <button type="button" class="qq-swipe-btn qq-swipe-btn--edit" data-action="open-rename-save-sheet" data-card-id="${esc(card.id)}" data-save-id="${esc(sv.id)}">重命名</button>
                    ${saves.length > 1 ? `<button type="button" class="qq-swipe-btn qq-swipe-btn--del" data-action="delete-card-save" data-card-id="${esc(card.id)}" data-save-id="${esc(sv.id)}">删除</button>` : ""}
                  </div>
                  <div class="m-cell qq-swipe-front" data-action="open-save-branches" data-card-id="${esc(card.id)}" data-save-id="${esc(sv.id)}" style="cursor: pointer; ${isAct ? "background: color-mix(in srgb, var(--accent) 6%, var(--bg-elevated));" : ""}">
                    <div class="m-cell-main">
                      <div style="display: flex; align-items: center; gap: 6px;">
                        <span class="m-cell-title">${esc(sv.name)}</span>
                        ${isAct ? `<span class="m-tag m-tag--accent">当前</span>` : ""}
                      </div>
                      <span class="m-cell-sub">${brs.length} 个分支</span>
                    </div>
                    <button type="button" class="m-icon-btn" style="flex:none;width:32px;height:32px;" data-action="open-save-actions-sheet" data-card-id="${esc(card.id)}" data-save-id="${esc(sv.id)}" aria-label="存档操作" title="重命名或删除存档">${SVG.dots}</button>
                    <span class="m-cell-right">${SVG.chevron}</span>
                  </div>
                </div>
              `;
            }).join("")}
          </div>
        </div>
      </div>
    `;
  }

  function renderSaveBranchesPage(cardId, saveId) {
    const card = getCard(cardId || state.activeCardId);
    const saves = ensureCardSaves(card);
    const sv = saves.find((s) => s.id === saveId) || saves[0];
    const branches = sv.branches || [];
    return `
      <header class="m-topbar">
        <div class="m-topbar-left"><button type="button" class="m-icon-btn" data-action="nav-back" aria-label="返回存档列表">${SVG.back}</button></div>
        <div class="m-topbar-center is-true-center">
          <h1 class="m-topbar-title">${esc(sv.name)}</h1>
          <span class="m-topbar-sub">分支列表 · 共 ${branches.length} 条</span>
        </div>
        <div class="m-topbar-right">
          <button type="button" class="m-icon-btn" data-action="create-save-branch" data-card-id="${esc(card.id)}" data-save-id="${esc(sv.id)}" aria-label="新建分支" title="新建分支">${SVG.plus}</button>
        </div>
      </header>
      <div class="m-scroll">
        <div class="m-pad">
          <div class="m-card-group">
            ${branches.map((b) => {
              const isAct = sv.id === card.activeSaveId && (b.id === card.activeBranchId || b.name === card.activeBranch);
              const swiped = state.swipedKey === `branch:${sv.id}:${b.id}`;
              return `
                <div class="qq-swipe-item ${swiped ? "is-swiped" : ""}" data-swipe-key="branch:${esc(sv.id)}:${esc(b.id)}" style="--swipe-w: ${branches.length > 1 ? 132 : 66}px; --swipe-cols: ${branches.length > 1 ? 2 : 1};">
                  <div class="qq-swipe-actions">
                    <button type="button" class="qq-swipe-btn qq-swipe-btn--edit" data-action="open-rename-branch-sheet" data-card-id="${esc(card.id)}" data-save-id="${esc(sv.id)}" data-branch-id="${esc(b.id)}">重命名</button>
                    ${branches.length > 1 ? `<button type="button" class="qq-swipe-btn qq-swipe-btn--del" data-action="delete-save-branch" data-card-id="${esc(card.id)}" data-save-id="${esc(sv.id)}" data-branch-id="${esc(b.id)}">删除</button>` : ""}
                  </div>
                  <div class="m-cell qq-swipe-front" data-action="pick-save-branch" data-card-id="${esc(card.id)}" data-save-id="${esc(sv.id)}" data-branch-id="${esc(b.id)}" style="cursor: pointer; ${isAct ? "background: color-mix(in srgb, var(--accent) 6%, var(--bg-elevated));" : ""}">
                    <div class="m-cell-main">
                      <div style="display: flex; align-items: center; gap: 6px;">
                        <span class="m-cell-title">${esc(b.name)}</span>
                        ${isAct ? `<span class="m-tag m-tag--accent">当前</span>` : ""}
                      </div>
                      <span class="m-cell-sub">${b.forkedFromFloor ? `自第 #${b.forkedFromFloor} 层分叉` : ""}</span>
                    </div>
                    <button type="button" class="m-icon-btn" style="flex:none;width:32px;height:32px;" data-action="open-branch-actions-sheet" data-card-id="${esc(card.id)}" data-save-id="${esc(sv.id)}" data-branch-id="${esc(b.id)}" aria-label="分支操作" title="重命名或删除分支">${SVG.dots}</button>
                    <span class="m-cell-right">${SVG.chevron}</span>
                  </div>
                </div>
              `;
            }).join("")}
          </div>
        </div>
      </div>
    `;
  }

  // ==================== FULLSCREEN 导入前预检（角色卡入库 / 便携备份恢复分流） ====================
  function renderImportPreflightPage() {
    const d = state.importDraft;
    if (!d) return "";
    if (d.isZipBackup) {
      return `
        <header class="m-topbar">
          <div class="m-topbar-left"><button type="button" class="m-icon-btn" data-action="nav-back" aria-label="取消恢复">${SVG.back}</button></div>
          <div class="m-topbar-center is-true-center">
            <h1 class="m-topbar-title">便携备份恢复预检</h1>
            <span class="m-topbar-sub">无密钥便携包 (.zip)</span>
          </div>
          <div class="m-topbar-right"><span style="width: 36px;"></span></div>
        </header>
        <div class="m-scroll">
          <div class="m-pad">
            <div class="m-card-group" style="padding: 13px; display: flex; flex-direction: column; gap: 6px;">
              <strong style="font-size: 15px;">${esc(d.sourceFile || "portable-backup.zip")}</strong>
              <span style="font-size: 12px; color: var(--text-muted);">格式：电脑端无密钥便携备份包 · 自动跳过密钥覆盖</span>
              <div style="display: flex; gap: 5px; flex-wrap: wrap; margin-top: 2px;">
                <span class="m-tag m-tag--accent">作品与世界书</span>
                <span class="m-tag">多分支聊天存档</span>
                <span class="m-tag">角色专属记忆</span>
                <span class="m-tag">不含 API 密钥</span>
              </div>
            </div>
            <div class="m-pending-banner">
              当前为预览模式，仅校验文件格式；正式应用内才会完整恢复备份。
            </div>
          </div>
        </div>
        <footer class="m-page-footer">
          <div class="m-grid-2">
            <button type="button" class="m-btn-secondary" data-action="nav-back">取消</button>
            <button type="button" class="m-btn-primary" data-action="confirm-import-zip">确认校验恢复</button>
          </div>
        </footer>
      `;
    }
    const engines = [
      { id: "st", name: "SillyTavern", desc: "保留原版酒馆节奏与 V2/V3 世界书、正则和预设" },
      { id: "agent-tavern", name: "Agent-Tavern", desc: "同样保留原卡界面，更适合万条设定长线深聊" }
    ];
    return `
      <header class="m-topbar">
        <div class="m-topbar-left"><button type="button" class="m-icon-btn" data-action="nav-back" aria-label="取消导入">${SVG.back}</button></div>
        <div class="m-topbar-center is-true-center">
          <h1 class="m-topbar-title">导入预检</h1>
          <span class="m-topbar-sub">${esc(d.formatLabel || "ST V3 PNG")}</span>
        </div>
        <div class="m-topbar-right"><span style="width: 36px;"></span></div>
      </header>
      <div class="m-scroll">
        <div class="m-pad">
          <div class="ws-hero-card">
            <img class="ws-hero-thumb" src="${esc(d.cover)}" alt="${esc(d.title)}">
            <div style="flex: 1 1 0; min-width: 0; display: flex; flex-direction: column; gap: 6px;">
              <strong style="font-size: 15px; overflow-wrap:anywhere;">${esc(d.title)}</strong>
              <span style="font-size: 12px; color: var(--text-muted); overflow-wrap:anywhere;">来源：${esc(d.sourceFile || "本地角色卡")}</span>
              <div style="display: flex; gap: 5px; flex-wrap: wrap;">
                ${(d.badges || []).map((b) => `<span class="m-tag m-tag--accent">${esc(b)}</span>`).join("")}
              </div>
            </div>
          </div>

          <div class="m-field">
            <label class="m-label" for="m-import-title">作品名称</label>
            <input id="m-import-title" class="m-text-input" value="${esc(d.title)}">
          </div>
          <div class="m-field">
            <label class="m-label" for="m-import-synopsis">作品简介</label>
            <textarea id="m-import-synopsis" class="m-textarea" style="min-height: 76px;">${esc(d.synopsis)}</textarea>
          </div>

          <div class="m-group-title">归属游戏引擎</div>
          <div class="m-card-group">
            ${engines.map((e) => `
              <button type="button" class="m-cell" data-action="import-set-engine" data-eng="${e.id}" style="${d.engineId === e.id ? "background: color-mix(in srgb, var(--accent) 6%, var(--bg-elevated));" : ""}">
                <div class="m-cell-main">
                  <span class="m-cell-title">${e.name}</span>
                  <span class="m-cell-sub">${e.desc}</span>
                </div>
                ${d.engineId === e.id ? `<span style="color: var(--accent); display: inline-flex;">${SVG.check}</span>` : ""}
              </button>
            `).join("")}
          </div>
        </div>
      </div>
      <footer class="m-page-footer">
        <button type="button" class="m-btn-secondary" style="width: 100%;" data-action="nav-back">返回作品库</button>
      </footer>
    `;
  }

  const PERSONAL_MEMORY_SCOPE_CATEGORIES = {
    play: [
      { value: "writing-preference", label: "文风与叙事偏好" },
      { value: "rule-note", label: "互动约定与雷点" },
      { value: "custom", label: "本地备注（仅本地，不进模型）" },
    ],
    workshop: [
      { value: "workshop-habit", label: "制卡与工坊习惯" },
      { value: "writing-preference", label: "文风与叙事偏好" },
      { value: "rule-note", label: "互动约定与雷点" },
      { value: "custom", label: "本地备注（仅本地，不进模型）" },
    ],
  };

  function personalMemoryTabForEntry(entry) {
    const scope = String(entry?.source?.scope || "").trim().toLowerCase();
    if (scope === "workshop") return "workshop";
    if (scope === "play" || scope === "work") return "player";
    return ["writing-preference", "rule-note"].includes(entry?.category || "") ? "player" : "workshop";
  }

  function personalMemoryScopeHint(scope) {
    return scope === "workshop"
      ? "文风、约定与制卡习惯会在工坊助手生效，不影响游玩；「本地备注」仅存本地，不注入模型。"
      : "文风与约定在 AT 游玩生效，默认不影响 ST；「本地备注」仅存本地，不注入模型。";
  }

  function personalSourceScopeKey(source) {
    if (source?.scope === undefined) return "general";
    if (source.scope === "play" || source.scope === "workshop") return source.scope;
    if (source.scope === "work" && typeof source.runtimeId === "string" && source.runtimeId.trim() && typeof source.workId === "string" && source.workId.trim()) {
      return JSON.stringify([source.runtimeId, source.workId]);
    }
    return null;
  }

  function isCrossScopeMergedEntry(entry) {
    if (!entry || typeof entry !== "object") return false;
    if (entry.scopeReviewRequired === true) return true;
    if (entry.mergedSources === undefined) return false;
    const key = personalSourceScopeKey(entry.source);
    if (!Array.isArray(entry.mergedSources) || entry.mergedSources.length < 2) return true;
    return !entry.mergedSources.every((part) => part?.source !== undefined && personalSourceScopeKey(part.source) === key);
  }

  function renderPersonalMemoryCategoryOptions(scope, selected) {
    const opts = PERSONAL_MEMORY_SCOPE_CATEGORIES[scope === "workshop" ? "workshop" : "play"];
    const picked = opts.some((o) => o.value === selected) ? selected : opts[0].value;
    return opts.map((o) => `<option value="${esc(o.value)}" ${o.value === picked ? "selected" : ""}>${esc(o.label)}</option>`).join("");
  }

  function renderCardMemoryPage(cardId) {
    const card = getCard(cardId || state.activeCardId);
    const rawLayer = state.memoryLayer || "story";
    const layer = (rawLayer === "personal" || rawLayer === "trash") ? "player" : rawLayer;
    if (layer !== state.memoryLayer) state.memoryLayer = layer;
    const cats = [{ id: "all", label: "全部" }, { id: "entity", label: "人物与地点" }, { id: "relation", label: "关系脉络" }, { id: "diary", label: "剧情日记" }, { id: "manual", label: "玩家手记" }];
    const catMap = { entity: "人物与地点", relation: "关系", diary: "日记", manual: "手记" };
    const pCatLabels = { "writing-preference": "文风与叙事", "rule-note": "互动约定", "workshop-habit": "制卡习惯", custom: "本地备注（仅本地）" };
    const q = String(state.memorySearchQuery || "").trim().toLowerCase();
    const statusF = state.memoryStatusFilter || "all";
    const entries = getCardMemories(card.id).filter((m) => {
      if (state.memoryCategory !== "all" && m.category !== state.memoryCategory) return false;
      if (state.memoryOnlyRecalled && !m.recalled) return false;
      if (statusF === "pinned" && !m.pinned) return false;
      if (statusF === "muted" && !m.muted) return false;
      if (q && !`${m.title || ""}\n${m.content || ""}`.toLowerCase().includes(q)) return false;
      return true;
    });
    const allPersonal = state.personalMemories || [];
    const playerPersonal = allPersonal.filter((pm) => personalMemoryTabForEntry(pm) === "player");
    const workshopPersonal = allPersonal.filter((pm) => personalMemoryTabForEntry(pm) === "workshop");

    let bodyHTML = "";
    const vm = state.storyMemoryV1?.active && state.storyMemoryV1.cardId === card.id ? state.storyMemoryV1 : null;
    if (layer === "player" || layer === "workshop") {
      const isPlayer = layer === "player";
      const list = (isPlayer ? playerPersonal : workshopPersonal).filter((pm) => !q || `${pm.title || ""}\n${pm.text || pm.body || pm.content || ""}`.toLowerCase().includes(q));
      const preview = state.personalCuratePreview;
      const wmv = state.workshopMemoryView || {};
      const wsMemoList = (wmv.memoItems || []).filter((it) => !q || `${it.title || ""}\n${it.displayText || ""}`.toLowerCase().includes(q));
      const wsStyleList = (wmv.styleItems || []).filter((it) => !q || `${it.title || ""}\n${it.displayText || ""}`.toLowerCase().includes(q));
      const renderedMergeTrashIds = new Set();
      const personalCardsHTML = list.map((pm) => {
        const needsScopeReview = pm.scopeReviewRequired === true;
        const mergedIds = new Set([pm.id, ...(Array.isArray(pm.mergedSources) ? pm.mergedSources.map((src) => src?.id).filter(Boolean) : [])]);
        const mergeBackups = needsScopeReview
          ? (state.personalTrash || []).filter((t) => t?.operation === "curate-merge" && t?.entry?.id && mergedIds.has(t.entry.id))
          : [];
        for (const bk of mergeBackups) {
          if (bk?.trashId) renderedMergeTrashIds.add(bk.trashId);
        }
        return `
        <article class="m-memory-card"${needsScopeReview ? ' style="border-style: dashed; border-color: color-mix(in srgb, #d97706 55%, var(--border-subtle));"' : ""}>
          <div style="display: flex; justify-content: space-between; align-items: center; gap: 6px; flex-wrap: wrap;">
            <span class="m-tag ${needsScopeReview ? "" : "m-tag--accent"}"${needsScopeReview ? ' style="color: #b45309; background: color-mix(in srgb, #d97706 14%, transparent);"' : ""}>${needsScopeReview ? "已暂停使用 · 需核对范围" : esc(pCatLabels[pm.category] || pm.category || "偏好")}</span>
            <div style="display: flex; align-items: center; gap: 6px; flex-shrink: 0;">
              ${!needsScopeReview ? `<button type="button" class="msg-act-pill" data-action="open-personal-memory-edit-sheet" data-id="${esc(pm.id)}">编辑</button>` : ""}
              <button type="button" class="msg-act-pill" data-action="personal-memory-remove" data-pm-id="${esc(pm.id)}">删除</button>
            </div>
          </div>
          <div class="m-memory-read-title">${esc(pm.title || pm.id)}</div>
          <div class="m-memory-read-body">${esc(pm.body || pm.content || pm.text || "")}</div>
          ${needsScopeReview ? `
            <div style="margin-top: 8px; padding: 8px 10px; border-radius: 8px; background: color-mix(in srgb, #d97706 9%, var(--bg-surface)); font-size: 12px; line-height: 1.5; color: var(--text-secondary);">
              <div>该合并条目混杂了不同生效范围，已暂停注入与预设生成。不会自动拆分或删除，可从合并前备份逐条恢复。</div>
              ${mergeBackups.length ? `
                <div style="display: flex; flex-direction: column; gap: 6px; margin-top: 6px;">
                  ${mergeBackups.map((bk) => `
                    <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px;">
                      <span style="min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">备份：${esc(bk.entry?.title || bk.entry?.id || bk.trashId)}</span>
                      <button type="button" class="msg-act-pill" data-action="personal-memory-restore" data-trash-id="${esc(bk.trashId)}">恢复此备份</button>
                    </div>
                  `).join("")}
                </div>
              ` : `<div style="margin-top: 4px; color: var(--text-muted);">暂未找到对应的合并前备份，请先核对回收站记录。</div>`}
            </div>
          ` : ""}
        </article>`;
      }).join("");
      const activePersonalIdSet = new Set(allPersonal.map((pm) => pm?.id).filter(Boolean));
      const trashList = Array.isArray(state.personalTrash) ? state.personalTrash : [];
      const crossScopeSourceIds = new Set();
      const collectCrossScopeSources = (entry) => {
        if (!isCrossScopeMergedEntry(entry)) return;
        if (entry?.id) crossScopeSourceIds.add(entry.id);
        for (const src of Array.isArray(entry?.mergedSources) ? entry.mergedSources : []) {
          if (typeof src?.id === "string" && src.id.trim()) crossScopeSourceIds.add(src.id);
        }
      };
      for (const pm of allPersonal) collectCrossScopeSources(pm);
      for (const t of trashList) {
        if (t?.operation === "restore" && t?.entry) collectCrossScopeSources(t.entry);
      }
      const remainingMergeBackups = trashList.filter((t) => (
        t?.operation === "curate-merge"
        && t?.trashId
        && t?.entry?.id
        && crossScopeSourceIds.has(t.entry.id)
        && !activePersonalIdSet.has(t.entry.id)
        && !renderedMergeTrashIds.has(t.trashId)
      ));
      const remainingMergeBackupsHTML = remainingMergeBackups.length ? `
        <article class="m-memory-card" style="border-style: dashed; border-color: color-mix(in srgb, #d97706 55%, var(--border-subtle));" data-remaining-merge-backups="true">
          <div style="display: flex; justify-content: space-between; align-items: center; gap: 6px; flex-wrap: wrap;">
            <span class="m-tag" style="color: #b45309; background: color-mix(in srgb, #d97706 14%, transparent);">待恢复的合并前备份 (${remainingMergeBackups.length})</span>
          </div>
          <div style="margin-top: 6px; font-size: 12px; line-height: 1.5; color: var(--text-secondary);">
            以下条目源自之前的合并备份，尚未回到当前列表，可继续逐条恢复。
          </div>
          <div style="display: flex; flex-direction: column; gap: 6px; margin-top: 8px;">
            ${remainingMergeBackups.map((bk) => {
              const bkTitle = bk.entry?.title || bk.entry?.id || bk.trashId;
              const bkText = String(bk.entry?.text || bk.entry?.body || bk.entry?.content || "").trim();
              const previewText = bkText.length > 60 ? `${bkText.slice(0, 60)}…` : bkText;
              return `
                <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 8px; padding-top: 6px; border-top: 1px solid var(--border-subtle);">
                  <div style="min-width: 0; flex: 1;">
                    <div style="font-size: 12.5px; font-weight: 600; color: var(--text-primary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">备份：${esc(bkTitle)}</div>
                    ${previewText ? `<div style="font-size: 11.5px; color: var(--text-muted); margin-top: 2px; line-height: 1.4;">${esc(previewText)}</div>` : ""}
                  </div>
                  <button type="button" class="msg-act-pill" style="flex-shrink: 0;" data-action="personal-memory-restore" data-trash-id="${esc(bk.trashId)}">恢复此备份</button>
                </div>
              `;
            }).join("")}
          </div>
        </article>
      ` : "";
      bodyHTML = `
        <div class="m-pad">
          ${isPlayer ? `
            <div class="m-card-group">
              <button type="button" class="m-cell" data-action="toggle-apply-player-memory" role="switch" aria-checked="${state.applyPlayerMemoryToPlay !== false}">
                <div class="m-cell-main">
                  <span class="m-cell-title">自动应用到支持自动记忆的引擎正文</span>
                  <span class="m-cell-sub">AT 等引擎会自动参考（最多 6 条/2000 字），不写入剧情存档；ST 作品默认保持原样，不自动套用个人偏好，如需在某部 ST 作品启用请在该作品「作品剧情」中单独开启。</span>
                </div>
                <span class="m-switch ${state.applyPlayerMemoryToPlay !== false ? "is-on" : ""}"></span>
              </button>
              <div class="m-cell" style="flex-direction: column; align-items: stretch; gap: 6px;">
                <label class="m-label" for="at-writing-preset-default" style="margin: 0;">全局默认写作预设（ST、AT、LW）</label>
                <select id="at-writing-preset-default" class="m-select" ${state.host ? 'data-at-writing-default' : 'data-stg-field="writingPresetDefault"'}>
                  <option value="" ${!state.stGlobal?.writingPresetDefault ? "selected" : ""}>${esc(naturalWritingLabel)}</option>
                  ${(state.stGlobal?.writingPresets || []).map((wp) => `<option value="${esc(wp.id)}" ${state.stGlobal?.writingPresetDefault === wp.id ? "selected" : ""}>${esc(writingLabel(wp))}</option>`).join("")}
                </select>
              </div>
            </div>
          ` : `
            <div class="m-card-group" style="padding: 10px 12px; font-size: 12px; color: var(--text-muted); line-height: 1.5;">
              整合展示跨作品「通用创作习惯」与当前作品的「作品备忘 / 全局写作风格」，均与游玩剧情严格隔离；作者风格与作品备忘须在工坊内经审批写入。
            </div>
          `}
          <div style="display: flex; gap: 6px; flex-wrap: wrap;">
            <button type="button" class="m-pill-btn is-primary" data-action="open-personal-memory-create-sheet">${isPlayer ? "+ 新增游玩偏好" : "+ 新增通用习惯"}</button>
            ${isPlayer ? '<button type="button" class="m-pill-btn" data-action="memory-to-writing">生成写作预设</button>' : ''}
            ${!isPlayer && wmv.cardId ? `<button type="button" class="m-pill-btn" data-action="memory-open-workshop-approval" data-card-id="${esc(wmv.cardId)}">去工坊审批管理</button>` : ""}
            <button type="button" class="m-pill-btn" data-action="personal-memory-curate-preview">整理去重预检</button>
            ${preview && (preview.proposals || []).length ? `<button type="button" class="m-pill-btn is-accent" data-action="personal-memory-curate-apply">应用整理 (${preview.proposals.length})</button>` : ""}
          </div>
          ${!isPlayer ? `<div class="m-group-title" style="margin-top: 6px;">通用创作习惯 (${list.length})</div>` : ""}
          ${list.length === 0 ? `<div style="text-align: center; padding: 24px 16px; color: var(--text-muted); font-size: 13px;">${isPlayer ? "暂无玩家游玩偏好。添加文风喜好或互动约定后，支持自动记忆的引擎会自动参考。" : "暂无通用创作习惯。记录你的世界书格式与制卡习惯，工坊助手会自动遵循。"}</div>` : personalCardsHTML}
          ${remainingMergeBackupsHTML}
          ${!isPlayer ? `
            <div class="m-group-title" style="margin-top: 10px;">当前作品备忘${wmv.cardTitle ? ` ·《${esc(wmv.cardTitle)}》` : ""} (${wsMemoList.length})</div>
            ${wsMemoList.length === 0 ? `<div style="text-align: center; padding: 18px 14px; color: var(--text-muted); font-size: 12.5px;">暂无已批准的作品备忘，可点击上方「去工坊审批管理」添加决策、禁改红线或伏笔。</div>` : wsMemoList.map((it) => `
              <article class="m-memory-card">
                <div style="display: flex; justify-content: space-between; align-items: center; gap: 6px;">
                  <span class="m-tag m-tag--accent">${esc(memoryRoleLabel(it.entryRole, it.collection))}</span>
                  <span style="font-size: 11px; color: var(--text-muted);">已审批生效</span>
                </div>
                ${it.title ? `<div class="m-memory-read-title">${esc(it.title)}</div>` : ""}
                <div class="m-memory-read-body">${esc(it.displayText || "")}</div>
              </article>
            `).join("")}
            <div class="m-group-title" style="margin-top: 10px;">全局写作风格 (${wsStyleList.length})</div>
            ${wsStyleList.length === 0 ? `<div style="text-align: center; padding: 18px 14px; color: var(--text-muted); font-size: 12.5px;">暂无已批准的全局写作风格。</div>` : wsStyleList.map((it) => `
              <article class="m-memory-card">
                <div style="display: flex; justify-content: space-between; align-items: center; gap: 6px;">
                  <span class="m-tag">${esc(memoryRoleLabel(it.entryRole, it.collection))}</span>
                  <span style="font-size: 11px; color: var(--text-muted);">已审批生效</span>
                </div>
                ${it.title ? `<div class="m-memory-read-title">${esc(it.title)}</div>` : ""}
                <div class="m-memory-read-body">${esc(it.displayText || "")}</div>
              </article>
            `).join("")}
          ` : ""}
        </div>
      `;
    } else if (vm) {
      const cap = vm.capabilities || {};
      const cols = primaryMemoryCollections(cap);
      const canCreate = hasCapabilityAction(cap, "createNote");
      const canSearch = hasCapabilityAction(cap, "search");
      const canManualSum = cap.summary?.manual === true;
      const canSources = hasSourcesCollection(cap);
      const isJobRunning = vm.summarizeJob?.status === "running";
      const filteredV1 = (vm.items || []).filter((it) => {
        if (statusF === "pinned" && !it.controls?.displayPinned) return false;
        if (statusF === "muted" && !it.controls?.recallSuppressed && it.status !== "suppressed") return false;
        return true;
      });
      bodyHTML = `
        ${canSearch ? `
          <div style="padding: 4px 12px 0;">
            <div class="m-search-box">
              <span class="m-search-icon">${SVG.search}</span>
              <input id="m-memory-search-input" class="m-search-input" type="search" placeholder="搜索${esc(memoryCollectionLabel(vm.collection))}……" value="${esc(state.memorySearchQuery || "")}">
            </div>
          </div>
        ` : ""}
        <div class="m-hscroll-pills m-mem-filter-strip">
          ${cols.map((col) => `<button type="button" class="m-chip ${vm.collection === col ? "is-active" : ""}" data-action="mem-v1-tab" data-collection="${esc(col)}">${esc(memoryCollectionLabel(col))}</button>`).join("")}
          <button type="button" class="m-chip ${statusF === "pinned" ? "is-active" : ""}" data-action="memory-status-filter" data-status="${statusF === "pinned" ? "all" : "pinned"}">列表置顶</button>
          ${hasCapabilityAction(cap, "suppressRecall") ? `<button type="button" class="m-chip ${statusF === "muted" ? "is-active" : ""}" data-action="memory-status-filter" data-status="${statusF === "muted" ? "all" : "muted"}">已暂停召回</button>` : ""}
          ${canManualSum ? `<button type="button" class="m-chip" data-action="mem-v1-summarize-open" ${isJobRunning ? "disabled" : ""}>${isJobRunning ? "整理中…" : "总结当前进度"}</button>` : ""}
          ${canSources ? `<button type="button" class="m-chip ${vm.sourcesOpen ? "is-active" : ""}" data-action="mem-v1-toggle-sources">${vm.sourcesOpen ? "收起已录原楼" : "已录原楼"}</button>` : ""}
        </div>
        ${cap.recall?.canConfigure || cap.preferences?.canConfigure || cap.summary?.canConfigure ? `
          <div class="m-pad" style="padding-bottom: 0;">
            <div class="m-card-group">
              ${cap.recall?.canConfigure ? `
                <div class="m-cell" data-action="mem-v1-config" data-key="recall" role="switch" aria-checked="${Boolean(cap.recall.enabled)}">
                  <div class="m-cell-main">
                    <span class="m-cell-title">ST 记忆增强</span>
                    <span class="m-cell-sub">默认关闭保真原卡；开启后在剩余预算内附带勾选的手记与回顾卷。</span>
                  </div>
                  <span class="m-switch ${cap.recall.enabled ? "is-on" : ""}"></span>
                </div>
              ` : ""}
              ${cap.preferences?.canConfigure ? `
                <div class="m-cell" data-action="mem-v1-config" data-key="preferences" role="switch" aria-checked="${Boolean(cap.preferences.enabled)}">
                  <div class="m-cell-main">
                    <span class="m-cell-title">应用游玩偏好</span>
                    <span class="m-cell-sub">默认关闭；开启后本作正文参考「玩家游玩」中的文风与约定。</span>
                  </div>
                  <span class="m-switch ${cap.preferences.enabled ? "is-on" : ""}"></span>
                </div>
              ` : ""}
              ${cap.summary?.canConfigure ? `
                <div class="m-cell" data-action="mem-v1-config" data-key="automatic" role="switch" aria-checked="${Boolean(cap.summary.automatic)}">
                  <div class="m-cell-main">
                    <span class="m-cell-title">自动整编剧情日记</span>
                    <span class="m-cell-sub">按需额外调用模型整理日记（不影响引擎自身历史压缩）。</span>
                  </div>
                  <span class="m-switch ${cap.summary.automatic ? "is-on" : ""}"></span>
                </div>
              ` : ""}
            </div>
          </div>
        ` : ""}
        ${vm.automaticConfirmOpen ? `
          <div class="m-pad" style="padding-bottom: 0;">
            <div class="m-card-group" style="padding: 12px; display: flex; flex-direction: column; gap: 8px;">
              <strong style="font-size: 13px;">确认开启「自动整编剧情日记」？</strong>
              <span style="font-size: 12px; color: var(--text-muted);">开启后会在节点推进或新增 6 条未覆盖经历时额外调用模型（按当前服务商计费）。</span>
              <div style="display: flex; gap: 8px; justify-content: flex-end;">
                <button type="button" class="m-pill-btn" data-action="mem-v1-auto-cancel">取消</button>
                <button type="button" class="m-pill-btn is-primary" data-action="mem-v1-auto-confirm">确认开启</button>
              </div>
            </div>
          </div>
        ` : ""}
        ${vm.summarizeConfirmOpen ? `
          <div class="m-pad" style="padding-bottom: 0;">
            <div class="m-card-group" style="padding: 12px; display: flex; flex-direction: column; gap: 8px;">
              <strong style="font-size: 13px;">总结当前进度（将调用 1 次模型）</strong>
              <span style="font-size: 12px; color: var(--text-muted);">整理最近最多 64 楼未覆盖剧情为剧情日记，按当前服务商计费，不会改动对话原文。</span>
              <div style="display: flex; gap: 8px; justify-content: flex-end;">
                <button type="button" class="m-pill-btn" data-action="mem-v1-summarize-cancel">取消</button>
                <button type="button" class="m-pill-btn is-primary" data-action="mem-v1-summarize-confirm">确认生成</button>
              </div>
            </div>
          </div>
        ` : ""}
        ${isJobRunning ? `
          <div class="m-pad" style="padding-bottom: 0;">
            <div class="m-card-group" style="padding: 10px 12px; font-size: 12px; color: var(--accent);">
              正在后台整理最近 ${esc(vm.summarizeJob.sourceCount || 0)} 楼剧情为剧情日记，完成后自动刷新…
            </div>
          </div>
        ` : ""}
        <div class="m-pad">
          ${filteredV1.length === 0 ? `
            <div style="text-align: center; padding: 38px 18px; display: flex; flex-direction: column; gap: 10px; align-items: center;">
              <strong style="font-size: 14.5px;">${vm.loading ? "正在读取记忆档案…" : vm.collection === "journal" ? "当前还没有生成剧情日记" : vm.collection === "notes" ? "还没有写下本局手记" : `暂无${memoryCollectionLabel(vm.collection)}记录`}</strong>
              <span style="font-size: 12.5px; color: var(--text-muted);">${vm.collection === "journal" ? (canManualSum ? "剧情日记不会用原始楼层硬充日记；可点「总结当前进度」生成日记，或展开「已录原楼」翻查。" : "剧情日记不会用原始楼层硬充日记；推进剧情沉淀日记后会显示在这里，也可展开「已录原楼」翻查。") : vm.collection === "notes" ? "新手记默认仅自己可见，按需勾选「让 AI 记住」。" : "推进剧情或生成剧情日记后，带有原话出处的经历卡会自动归档在这里。"}</span>
              <div style="display: flex; gap: 8px; flex-wrap: wrap; justify-content: center;">
                ${vm.collection === "journal" && canManualSum ? `<button type="button" class="m-btn-primary" data-action="mem-v1-summarize-open" ${isJobRunning ? "disabled" : ""}>总结当前进度</button>` : ""}
                ${canSources ? `<button type="button" class="m-btn-secondary" data-action="mem-v1-toggle-sources">${vm.sourcesOpen ? "收起已录原楼" : "查看已录原楼"}</button>` : ""}
                ${canCreate ? `<button type="button" class="${vm.collection === "notes" ? "m-btn-primary" : "m-btn-secondary"}" data-action="mem-v1-open-note-sheet">+ 新增手记</button>` : ""}
              </div>
            </div>
          ` : filteredV1.map((it) => {
            const suppressed = Boolean(it.controls?.recallSuppressed || it.status === "suppressed");
            const firstSrc = it.sources?.[0];
            const attrs = memoryAttributionBadges(it.attribution);
            const allowJump = firstSrc?.state === "available" && hasItemAction(it, cap, "openSource");
            return `
              <article class="m-memory-card ${suppressed ? "is-muted" : ""}" data-action="mem-v1-open-detail" data-mem-id="${esc(it.id)}" style="cursor: pointer;">
                <div style="display: flex; align-items: center; justify-content: space-between; gap: 6px; flex-wrap: wrap;">
                  <div style="display: flex; align-items: center; gap: 5px; flex-wrap: wrap;">
                    <span class="m-tag m-tag--accent">${esc(memoryRoleLabel(it.entryRole, it.collection))}</span>
                    ${it.controls?.displayPinned ? `<span class="m-tag">列表置顶</span>` : ""}
                    ${it.controls?.recallPinned ? `<span class="m-tag m-tag--moss">${it.collection === "notes" ? "AI 会记住" : "优先召回"}</span>` : ""}
                    ${suppressed ? `<span class="m-tag">暂停召回</span>` : ""}
                    ${attrs.map((b) => `<span class="m-tag">${esc(b)}</span>`).join("")}
                  </div>
                  ${allowJump ? `<button type="button" class="msg-act-pill" data-action="mem-v1-resolve-source" data-src-ref="${esc(firstSrc.ref)}" data-src-state="available" data-src-label="${esc(firstSrc.label || "")}">溯源 · ${esc(firstSrc.label || "原楼")}</button>`
                    : firstSrc?.state === "changed" ? `<span class="m-tag">原楼已改写</span>` : ""}
                </div>
                <div class="m-memory-read-title">${esc(it.title || "未命名记录")}</div>
                <div class="m-memory-read-body">${esc(it.displayText || "")}</div>
              </article>
            `;
          }).join("")}
          ${vm.hasMore ? `<button type="button" class="m-btn-secondary" style="width: 100%;" data-action="mem-v1-load-more" ${vm.loading ? "disabled" : ""}>${vm.loading ? "加载中…" : "加载更多"}</button>` : ""}
          ${canSources && vm.sourcesOpen ? `
            <div class="m-card-group" style="padding: 12px; display: flex; flex-direction: column; gap: 8px; margin-top: 8px;">
              <div style="display: flex; justify-content: space-between; align-items: center; gap: 6px;">
                <strong style="font-size: 13px;">已录原楼 (${vm.sourcesTotal || (vm.sourcesItems || []).length})</strong>
                <button type="button" class="msg-act-pill" data-action="mem-v1-toggle-sources">收起</button>
              </div>
              <div style="display: flex; gap: 6px;">
                <input id="m-mem-v1-sources-search" class="m-text-input" type="search" style="flex: 1; min-height: 32px;" value="${esc(vm.sourcesQuery || "")}" placeholder="在原楼中搜索关键词…">
                <button type="button" class="m-pill-btn" data-action="mem-v1-sources-search-run">搜索</button>
              </div>
              ${(vm.sourcesItems || []).length === 0
                ? `<span style="font-size: 12px; color: var(--text-muted);">${vm.sourcesLoading ? "正在读取已录原楼…" : "暂无匹配的已录原楼。"}</span>`
                : (vm.sourcesItems || []).map((sit) => {
                  const src = sit.sources?.[0];
                  return `
                    <div class="m-v1-src-item">
                      <div style="display: flex; justify-content: space-between; align-items: center; gap: 6px;">
                        <strong style="font-size: 12.5px;">${esc(sit.title || src?.label || "原楼")}</strong>
                        ${src?.state === "available" && hasItemAction(sit, cap, "openSource") ? `<button type="button" class="msg-act-pill" data-action="mem-v1-resolve-source" data-src-ref="${esc(src.ref)}" data-src-state="available" data-src-label="${esc(src.label || "")}">定位原楼</button>` : ""}
                      </div>
                      <div style="font-size: 12px; color: var(--text-secondary); line-height: 1.5; white-space: pre-wrap;">${esc(String(sit.displayText || "").slice(0, 180))}${String(sit.displayText || "").length > 180 ? "…" : ""}</div>
                    </div>
                  `;
                }).join("")}
              ${vm.sourcesHasMore ? `<button type="button" class="m-btn-secondary" data-action="mem-v1-sources-more" ${vm.sourcesLoading ? "disabled" : ""}>加载更多原楼</button>` : ""}
            </div>
          ` : ""}
        </div>
      `;
    } else if ((card.protocol === "lwn/v1" || state.host?.snapshots?.[card.id]?.protocol === "lwn/v1") && !state.host?.snapshots?.[card.id]?.archiveBinding) {
      bodyHTML = `
        <div class="m-pad">
          <div class="m-card-group" style="padding: 18px; text-align: center; color: var(--text-muted); font-size: 13px; line-height: 1.6;">
            这个 Living-World 实验预览存档暂不支持记忆面板，推进故事仍会自动记事。
          </div>
        </div>
      `;
    } else {
      const cardAllMemories = getCardMemories(card.id);
      const isEmptyStory = cardAllMemories.length === 0;
      bodyHTML = `
        ${isEmptyStory ? "" : `
          <div style="padding: 4px 12px 0;">
            <div class="m-search-box">
              <span class="m-search-icon">${SVG.search}</span>
              <input id="m-memory-search-input" class="m-search-input" type="search" placeholder="搜索本卡记忆标题或正文……" value="${esc(state.memorySearchQuery || "")}">
            </div>
          </div>
          <div class="m-hscroll-pills m-mem-filter-strip">
            ${cats.map((c) => `<button type="button" class="m-chip ${state.memoryCategory === c.id ? "is-active" : ""}" data-action="memory-cat" data-cat="${c.id}">${c.label}</button>`).join("")}
            <button type="button" class="m-chip ${statusF === "pinned" ? "is-active" : ""}" data-action="memory-status-filter" data-status="${statusF === "pinned" ? "all" : "pinned"}">已置顶</button>
            <button type="button" class="m-chip ${statusF === "muted" ? "is-active" : ""}" data-action="memory-status-filter" data-status="${statusF === "muted" ? "all" : "muted"}">已屏蔽</button>
            <button type="button" class="m-chip ${state.memoryOnlyRecalled ? "is-active" : ""}" data-action="memory-toggle-recalled">已召回</button>
            <button type="button" class="m-chip" data-action="memory-dedup-run" data-card-id="${esc(card.id)}">整理去重</button>
            ${state.lastArchiveDeduplicationId ? `<button type="button" class="m-chip is-active" data-action="memory-dedup-undo" data-card-id="${esc(card.id)}" data-dedup-id="${esc(state.lastArchiveDeduplicationId)}">撤销整理</button>` : ""}
            ${state.host?.archiveAuditEnabled ? `<button type="button" class="m-chip" data-action="archive-audit-run" data-card-id="${esc(card.id)}" ${state.archiveAuditBusy ? "disabled" : ""}>${state.archiveAuditBusy ? "校勘中…" : "档案校勘"}</button>` : ""}
          </div>
        `}
        <div class="m-pad">
          ${state.archiveAuditResult && (!state.archiveAuditResult.cardId || state.archiveAuditResult.cardId === card.id) ? (() => {
            const ar = state.archiveAuditResult;
            const hasIssues = Array.isArray(ar.issues) && ar.issues.length > 0;
            return `
              <div class="m-card-group" data-archive-audit-panel style="padding: 12px; display: flex; flex-direction: column; gap: 8px;">
                <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px;">
                  <strong style="font-size: 13px;">档案校勘 · 已检 ${ar.checked} 条 · ${hasIssues ? `发现 ${ar.issues.length} 项` : "健康"}</strong>
                  <button type="button" class="msg-act-pill" data-action="archive-audit-dismiss">关闭</button>
                </div>
                <span style="font-size: 12px; color: var(--text-muted);" data-archive-source-proof="${esc(ar.sourceProof)}">${esc(ar.sourceProofNote)}</span>
                ${hasIssues ? `<ul style="margin: 0; padding-left: 16px; font-size: 12px; color: var(--text-secondary);">${ar.issues.slice(0, 8).map((iss) => `<li>${esc(iss?.message || iss?.code || String(iss))}</li>`).join("")}</ul>` : ""}
                ${hasIssues && ar.auditId ? `<button type="button" class="m-btn-primary" data-action="archive-audit-repair" data-card-id="${esc(card.id)}" ${state.archiveAuditBusy ? "disabled" : ""}>确认修复（${ar.issues.length} 项）</button>` : ""}
              </div>
            `;
          })() : ""}
          ${entries.length === 0 ? `<div style="text-align: center; padding: 52px 20px; display: flex; flex-direction: column; gap: 12px; align-items: center;"><strong style="font-size: 14.5px;">${isEmptyStory ? "推进几轮后，这里会自动记下人物和事件" : `《${esc(card.title)}》暂无匹配记忆`}</strong><span style="font-size: 12.5px; color: var(--text-muted);">也可以随时手动记下关键约定或伏笔。</span><div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:center;">${state.host?.archiveAuditEnabled ? `<button type="button" class="m-btn-secondary" data-action="archive-audit-run" data-card-id="${esc(card.id)}">档案校勘</button>` : ""}<button type="button" class="m-btn-primary" data-action="memory-add" data-card-id="${esc(card.id)}">+ 新增手记</button></div></div>`
          : entries.map((m) => {
            const swiped = state.swipedKey === `mem:${m.id}`;
            return `
              <div class="qq-swipe-item qq-swipe-item--card ${swiped ? "is-swiped" : ""}" data-swipe-key="mem:${esc(m.id)}" style="--swipe-w: 186px; --swipe-cols: 3;">
                <div class="qq-swipe-actions">
                  <button type="button" class="qq-swipe-btn qq-swipe-btn--pin" data-action="memory-toggle-pin" data-mem-id="${esc(m.id)}">${m.pinned ? "取消置顶" : "置顶"}</button>
                  <button type="button" class="qq-swipe-btn qq-swipe-btn--edit" data-action="memory-toggle-mute" data-mem-id="${esc(m.id)}">${m.muted ? "恢复" : "屏蔽"}</button>
                  <button type="button" class="qq-swipe-btn qq-swipe-btn--del" data-action="memory-del" data-mem-id="${esc(m.id)}">删除</button>
                </div>
                <article class="m-memory-card qq-swipe-front ${m.muted ? "is-muted" : ""}" data-action="open-memory-edit-sheet" data-mem-id="${esc(m.id)}" style="border: 0; border-radius: 0; cursor: pointer;">
                  <div style="display: flex; align-items: center; justify-content: space-between; gap: 6px;">
                    <div style="display: flex; align-items: center; gap: 5px;">
                      <span class="m-tag m-tag--accent">${esc(catMap[m.category] || "档案")}</span>
                      ${m.recalled ? `<span class="m-tag m-tag--moss">已召回</span>` : ""}
                      ${m.pinned ? `<span class="m-tag">置顶</span>` : ""}
                      ${m.muted ? `<span class="m-tag">已屏蔽</span>` : ""}
                    </div>
                    ${m.sourceFloor ? `<button type="button" class="msg-act-pill" data-action="memory-jump-floor" data-floor="${m.sourceFloor}">溯源 #${m.sourceFloor}</button>` : ""}
                  </div>
                  <div class="m-memory-read-title">${esc(m.title)}</div>
                  <div class="m-memory-read-body">${esc(m.content)}</div>
                  <div style="display: flex; justify-content: space-between; font-size: 11px; color: var(--text-muted);"><span>${esc(m.cycle || "主线存档")}</span><span>更新于 ${esc(m.updatedAt || "刚刚")}</span></div>
                </article>
              </div>
            `;
          }).join("")}
        </div>
      `;
    }

    return `
      <header class="m-topbar">
        <div class="m-topbar-left"><button type="button" class="m-icon-btn" data-action="nav-back" aria-label="返回">${SVG.back}</button></div>
        <div class="m-topbar-center"><h1 class="m-topbar-title">记忆</h1><span class="m-topbar-sub">${layer === "story" ? esc(card.title) : layer === "player" ? "玩家游玩" : "工坊创作"}</span></div>
        <div class="m-topbar-right">${(() => {
          if (layer === "story") {
            const isEmptyStoryList = vm ? ((vm.items || []).length === 0) : (getCardMemories(card.id).length === 0);
            if (vm && !hasCapabilityAction(vm.capabilities, "createNote")) return "";
            if (isEmptyStoryList) return "";
            return `<button type="button" class="m-pill-btn is-primary" style="min-height: 36px; font-size: 12px;" data-action="${vm ? "mem-v1-open-note-sheet" : "memory-add"}" data-card-id="${esc(card.id)}">+ 手记</button>`;
          }
          return `<button type="button" class="m-pill-btn is-primary" style="min-height: 36px; font-size: 12px;" data-action="open-personal-memory-create-sheet">+ 新增</button>`;
        })()}</div>
      </header>
      <div class="seg-bar m-mem-layer-seg" style="margin: 8px 12px 4px; grid-template-columns: repeat(3, 1fr);">
        <button type="button" class="seg-btn ${layer === "story" ? "is-active" : ""}" data-action="set-memory-layer" data-layer="story">作品剧情</button>
        <button type="button" class="seg-btn ${layer === "player" ? "is-active" : ""}" data-action="set-memory-layer" data-layer="player">游玩 (${playerPersonal.length})</button>
        <button type="button" class="seg-btn ${layer === "workshop" ? "is-active" : ""}" data-action="set-memory-layer" data-layer="workshop">工坊 (${workshopPersonal.length})</button>
      </div>
      <div class="m-scroll">${bodyHTML}</div>
    `;
  }

  function renderCardDetailPage(card) {
    if (!card) return `<header class="m-topbar"><button type="button" class="m-icon-btn" data-action="nav-back" aria-label="返回">${SVG.back}</button>作品已不在书架中</header>`;
    const sys = getSystem(card.systemId);
    const vmForCard = state.storyMemoryV1?.active && state.storyMemoryV1.cardId === card.id ? state.storyMemoryV1 : null;
    const memCount = vmForCard
      ? Math.max(Number(vmForCard.allPrimaryTotal ?? 0), Number(vmForCard.total || 0), (vmForCard.items || []).length)
      : getCardMemories(card.id).length;
    const pinned = state.pinnedCardIds.includes(card.id);
    const metrics = estimateCardMetrics(card);
    const safety = getCardSafety(card.id);
    const grants = state.cardGrantsById?.[card.id];
    const partial = grants && safety.enhancedUi && !interactionCapabilities.every(cap => grants[cap] === true);
    const { saves, save: activeSave, branch: activeBranch } = getActiveSaveAndBranch(card);
    const snapForDetail = state.host?.snapshots?.[card.id];
    const isLwDetail = card.runtimeId === "cooperative-rp-runtime" || snapForDetail?.runtimeId === "cooperative-rp-runtime";
    const detailTurnCount = resolveSnapshotTurnCount(snapForDetail, card);
    const lwScopeDetail = isLwDetail && state.host?.lwBranches === true ? buildLwSessionScope(snapForDetail) : null;
    const lwBranchStateDetail = lwScopeDetail
      ? state.lwBranchesByKey?.[`${lwScopeDetail.workId}::${lwScopeDetail.sessionId}::${lwScopeDetail.openingId}`] || null
      : null;
    const loadedBranchCount = lwBranchStateDetail && Array.isArray(lwBranchStateDetail.branches)
      ? lwBranchStateDetail.branches.length
      : null;
    const totalBranches = isLwDetail
      ? loadedBranchCount
      : saves.reduce((n, s) => n + ((s.branches && s.branches.length) || 0), 0);
    const currentProgressLabel = isLwDetail && detailTurnCount !== null
      ? `当前 ${detailTurnCount} 轮`
      : ((card.messages || []).length ? `当前 ${(card.messages || []).length} 层` : "");
    const saveRightLabel = saves.length
      ? (isLwDetail
        ? (loadedBranchCount !== null ? `${saves.length} 档 · 当前档 ${loadedBranchCount} 分支` : `${saves.length} 档`)
        : `${saves.length} 档 · ${totalBranches} 分支`)
      : "";
    const currentSession = card.id === state.activeCardId && (state.host
      ? Boolean(state.host.snapshots?.[card.id]?.sessionId) : Boolean(activeSave));
    const hasWorldbook = currentSession && Boolean(playWorldbook.sync());

    return `
      <header class="m-topbar">
        <div class="m-topbar-left"><button type="button" class="m-icon-btn" data-action="nav-back" aria-label="返回">${SVG.back}</button></div>
        <div class="m-topbar-center is-true-center"><h1 class="m-topbar-title">作品与对话详情</h1></div>
        <div class="m-topbar-right" style="width: 36px;"></div>
      </header>
      <div class="m-scroll"><div class="m-pad">
        <div class="m-detail-hero">
          <img class="m-detail-hero-bg" src="${esc(card.cover)}" alt="" aria-hidden="true">
          <div class="m-detail-hero-inner">
            <img class="ws-hero-thumb" src="${esc(card.cover)}" alt="${esc(card.title)}">
            <div style="flex: 1 1 0; min-width: 0; display: flex; flex-direction: column; justify-content: space-between; gap: 6px;">
              <div style="display: flex; flex-direction: column; gap: 4px;">
                <div style="display: flex; align-items: center; justify-content: space-between; gap: 6px;">
                  <strong style="font-size: 15.5px; min-width: 0; overflow-wrap:anywhere;">${esc(card.title)}</strong>
                  <button type="button" class="m-pill-btn ${pinned ? "is-accent" : ""}" style="min-height: 24px; padding: 0 9px; font-size: 11px; flex: none;" data-action="toggle-pin-card" data-card-id="${esc(card.id)}">${pinned ? "已置顶" : "置顶"}</button>
                </div>
                <div style="display: flex; gap: 5px; flex-wrap: wrap;"><span class="m-tag m-tag--accent">${esc(sys.name)}</span>${(card.tags || []).slice(0, 2).map((t) => `<span class="m-tag">#${esc(t)}</span>`).join("")}</div>
              </div>
              <p style="margin: 0; font-size: 12px; color: var(--text-secondary); line-height: 1.5; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;">${esc(cleanPreviewSnippet(card.synopsis))}</p>
            </div>
          </div>
        </div>

        ${host && !state.host.trial && card.runtimeId && card.workId ? `<div data-work-remote-access></div>` : ""}
        <div class="m-group-title">剧情与存档</div>
        <div class="m-card-group">
          ${currentSession ? `<button type="button" class="m-cell" data-action="open-card-memory" data-card-id="${esc(card.id)}"><div class="m-cell-main"><span class="m-cell-title">作品剧情</span><span class="m-cell-sub">管理《${esc(card.title)}》专属剧情与人物记忆</span></div><span class="m-cell-right"><span>${isLwDetail && !vmForCard && memCount === 0 ? "查看详情" : `${memCount} 条`}</span>${SVG.chevron}</span></button>` : ""}
          ${hasWorldbook ? `<button type="button" class="m-cell" data-action="open-play-worldbook"><div class="m-cell-main"><span class="m-cell-title">当前作品世界书</span><span class="m-cell-sub">查阅本卡生效的设定词条</span></div><span class="m-cell-right">${SVG.chevron}</span></button>` : ""}
          <button type="button" class="m-cell" data-action="open-card-saves" data-card-id="${esc(card.id)}"><div class="m-cell-main"><span class="m-cell-title">存档切换与新建</span><span class="m-cell-sub">${esc(!activeSave ? "查看或新建存档" : activeSave.name && activeBranch.name && activeSave.name !== activeBranch.name ? `${activeSave.name} · ${activeBranch.name}` : (activeSave.name || activeBranch.name || "主线存档"))}${currentSession && currentProgressLabel ? ` · ${currentProgressLabel}` : ""}</span></div><span class="m-cell-right"><span>${esc(saveRightLabel)}</span>${SVG.chevron}</span></button>
          ${!state.host?.trial && currentSession ? readingButtons(state.host, state.host?.snapshots?.[card.id], 'm-cell') : ''}
          ${(isExternalMigrationAvailable() && (card.runtimeId === 'sillytavern' || card.runtimeId === 'agent-tavern')) ? `<button type="button" class="m-cell" data-action="open-external-migration" data-card-id="${esc(card.id)}"><div class="m-cell-main"><span class="m-cell-title">迁移外部聊天存档 (.jsonl)</span><span class="m-cell-sub">体检预览并迁入外部对话分支或资产</span></div><span class="m-cell-right">${SVG.chevron}</span></button>` : ""}
          ${currentSession ? `
          <button type="button" class="m-cell" data-action="export-session-archive" data-card-id="${esc(card.id)}"><div class="m-cell-main"><span class="m-cell-title">${isLwDetail || vmForCard ? "导出本局对话 (.json)" : "导出本局存档 (.json)"}</span><span class="m-cell-sub">${isLwDetail ? (detailTurnCount !== null ? `导出当前 ${detailTurnCount} 轮可见剧情（不含记忆，非可恢复备份）` : "导出当前可见剧情（不含记忆，非可恢复备份）") : (vmForCard ? "导出本局可见剧情（不含记忆与私人手记，非可恢复备份；完整保全请用整库备份）" : (!state.host?.trial && supportsHistory(state.host, 'historyPage', snapForDetail) ? `打包本局全部可见对话与 ${memCount} 条旧版记忆（非可恢复备份）` : `打包当前 ${(card.messages || []).length} 层对话与 ${memCount} 条旧版记忆（非可恢复备份）`))}</span></div><span class="m-cell-right">${SVG.chevron}</span></button>
          <button type="button" class="m-cell" data-action="open-story-book-sheet" data-card-id="${esc(card.id)}"><div class="m-cell-main"><span class="m-cell-title">导出为故事书</span><span class="m-cell-sub">EPUB / MD / TXT · 自动清洗标签，零消耗直出</span></div><span class="m-cell-right"><span class="m-tag m-tag--accent">故事书</span>${SVG.chevron}</span></button>
          ` : ""}
        </div>

        <div class="m-group-title">作品管理</div>
        <div class="m-card-group">
          <button type="button" class="m-cell" data-action="jump-card-workshop" data-card-id="${esc(card.id)}"><div class="m-cell-main"><span class="m-cell-title">前往工坊编辑此卡</span><span class="m-cell-sub">修改人设、世界书、开场白与交互脚本</span></div><span class="m-cell-right">${SVG.chevron}</span></button>
          <button type="button" class="m-cell" data-action="open-cover-sheet" data-card-id="${esc(card.id)}"><div class="m-cell-main"><span class="m-cell-title">封面预览与无损导出</span><span class="m-cell-sub">更换封面或导出 PNG / JSON</span></div><span class="m-cell-right">${SVG.chevron}</span></button>
          ${currentSession && state.host?.canSyncRuntime?.(card.runtimeId) ? `<button type="button" class="m-cell" data-action="open-sandbox-sync-sheet" data-card-id="${esc(card.id)}"><div class="m-cell-main"><span class="m-cell-title">查看与正式作品的差异</span><span class="m-cell-sub">核对本档与最新正式版本的差异并选择同步</span></div><span class="m-cell-right">${SVG.chevron}</span></button>` : ""}
        </div>
      </div></div>
    `;
  }

  // ==================== TAB 3: 扩展与本地导入 & TAB 5: 插件总览 ====================
  function renderExtensionsTab() {
    const q = (state.extSearch || "").trim().toLowerCase();
    let bodyHTML = "";
    if (state.extSub === "shares") {
      bodyHTML = `
        <div class="m-pad" style="gap: 12px;">
          <div class="m-card-group" style="padding: 28px 18px; text-align: center; display: flex; flex-direction: column; align-items: center; gap: 10px;">
            <strong style="font-size: 15px;">角色卡广场即将开放</strong>
            <span style="font-size: 12.5px; color: var(--text-muted); line-height: 1.6;">本地导入请前往作品页右上角。后续将在这里支持社区分享与精选角色卡浏览。</span>
          </div>
          <div style="font-size: 12px; line-height: 1.6; color: var(--text-muted); padding: 0 4px;">
            RPH 专注纯本地离线游玩与创作：所有作品、存档与配置均保存在本机，随时可从作品页右上角导入本地角色卡。
          </div>
        </div>
      `;
    } else if (state.extSub === "systems") {
      const list = state.systems.filter((s) => !s.phaseHidden && s.installed && (!q || s.name.toLowerCase().includes(q) || (s.summary || "").toLowerCase().includes(q)));
      bodyHTML = `
        <div class="m-pad" style="gap: 12px;">
          <div class="m-card-group">
            ${list.length ? list.map((sys) => `
              <div class="m-cell">
                <div class="m-cell-main">
                  <span class="m-cell-title">${esc(sys.name)} <span class="m-tag">${esc(sys.version)}</span></span>
                  <span class="m-cell-sub">${esc(sys.summary)}</span>
                </div>
                <span class="m-tag m-tag--moss">已内置</span>
              </div>
            `).join("") : `<div class="m-cell"><div class="m-cell-main"><span class="m-cell-title">暂无匹配的内置引擎</span></div></div>`}
          </div>
          <div style="font-size: 12px; color: var(--text-muted); padding: 0 4px;">已内置引擎可在底部「引擎」页进行预设、分岗位选模与参数调优。</div>
        </div>
      `;
    } else {
      const list = state.plugins.filter((p) => p.installed !== false && (!q || cleanPluginName(p).toLowerCase().includes(q) || (p.summary || "").toLowerCase().includes(q)));
      bodyHTML = `
        <div class="m-pad" style="gap: 12px;">
          <div class="m-card-group">
            ${list.length ? list.map((p) => `
              <button type="button" class="m-cell" data-action="open-plugin-detail" data-plg-id="${esc(p.id)}">
                <div class="m-cell-main">
                  <span class="m-cell-title">${esc(cleanPluginName(p))} <span class="m-tag ${p.enabled ? "m-tag--moss" : ""}">${p.enabled ? "已开启" : "已内置"}</span></span>
                  <span class="m-cell-sub">${esc(p.summary)}</span>
                </div>
                <span class="m-cell-right">${SVG.chevron}</span>
              </button>
            `).join("") : `<div class="m-cell"><div class="m-cell-main"><span class="m-cell-title">暂无匹配的官方插件</span></div></div>`}
          </div>
          <div style="font-size: 12px; color: var(--text-muted); padding: 0 4px;">点击任一内置插件可直接进入开关与参数配置页。</div>
        </div>
      `;
    }
    return `
      <header class="m-topbar">
        <div class="m-topbar-left"><h1 class="m-topbar-title">扩展</h1></div>
        <div class="m-topbar-right">
          <button type="button" class="m-icon-btn" data-action="open-import-sheet" aria-label="导入角色卡" title="导入角色卡">${SVG.upload}</button>
        </div>
      </header>
      <div class="m-search-strip">
        <div class="m-search-box">
          <span class="m-search-icon">${SVG.search}</span>
          <input type="search" id="m-ext-search-input" class="m-search-input" placeholder="搜索角色卡广场、引擎或官方插件……" value="${esc(state.extSearch)}">
          ${state.extSearch ? `<button type="button" class="m-search-clear" data-action="clear-search" data-target="ext" aria-label="清空搜索">${SVG.close}</button>` : ""}
        </div>
      </div>
      <div class="seg-bar">
        <button type="button" class="seg-btn ${state.extSub === "shares" ? "is-active" : ""}" data-action="ext-sub" data-sub="shares">角色卡广场</button>
        <button type="button" class="seg-btn ${state.extSub === "systems" ? "is-active" : ""}" data-action="ext-sub" data-sub="systems">内置引擎</button>
        <button type="button" class="seg-btn ${state.extSub === "plugins" ? "is-active" : ""}" data-action="ext-sub" data-sub="plugins">官方插件</button>
      </div>
      <div class="m-scroll">${bodyHTML}</div>
    `;
  }

  function isThirdPartyLocalPlugin(lp) {
    return !(lp?.builtin === true || lp?.builtIn === true || lp?.source === "builtin" || lp?.removable === false || ["scene-audio", "translation"].includes(String(lp?.id || "")));
  }

  function buildPluginsContentHTML() {
    const installed = state.plugins.filter((p) => p.installed);
    const cat = state.pluginsCategoryFilter || "all";
    const cats = [
      { id: "all", label: "全部" },
      { id: "efficiency", label: "监控与效率", ids: ["plg-dsh-context", "plg-web-research", "plg-vision-bridge"] },
      { id: "reading", label: "阅读与体验", ids: ["plg-translate", "plg-lw-trainer"] },
      { id: "media", label: "媒体表现", ids: ["plg-scene-bgm", "plg-image-gen", "plg-ambient-tts"] }
    ];
    const q = (state.pluginsSearch || "").trim().toLowerCase();
    const activeCatObj = cats.find((c) => c.id === cat);
    const officialRaw = cat === "third-party" ? [] : (activeCatObj?.ids ? installed.filter((p) => activeCatObj.ids.includes(p.id)) : installed);
    const officialList = q
      ? officialRaw.filter((p) => cleanPluginName(p).toLowerCase().includes(q) || String(p.summary || "").toLowerCase().includes(q))
      : officialRaw;

    const badgeOf = (p) => describeBundledPluginBadge({
      plugin: p,
      consentSlot: state.bundledPluginConsent?.[p.id],
      executionPaused: state.localPluginExecution?.supported
        ? (state.localPluginExecution.status === "storage-error" || state.localPluginExecution.enabled === false)
        : state.localPluginsMasterEnabled === false,
      supportsBundled: Boolean(state.host?.bundledPluginsSupported)
    });

    const statusOf = (p) => {
      const bundledBadge = badgeOf(p);
      if (bundledBadge) return { label: bundledBadge.label, cls: bundledBadge.mobileCls };
      if (!p.enabled) return { label: "已关闭", cls: "" };
      if (p.id === "plg-scene-bgm" && (!state.bgm?.tracks || state.bgm.tracks.length === 0)) return { label: "曲库为空", cls: "m-tag--warm" };
      if (p.id === "plg-image-gen" && !state.imgUrl && !state.imgModelId) return { label: "需配置", cls: "m-tag--warm" };
      if (p.id === "plg-ambient-tts" && !state.tts?.url && !state.tts?.model && !state.tts?.voice) return { label: "需配置", cls: "m-tag--warm" };
      if (p.id === "plg-vision-bridge" && !state.visionBridge?.endpoint && !state.visionBridge?.model) return { label: "需配置", cls: "m-tag--warm" };
      if (p.id === "plg-translate" && state.trans?.provider === "openai-compatible" && !state.trans?.url && !state.trans?.model) return { label: "需配置", cls: "m-tag--warm" };
      if (state.pluginVerified?.[p.id]) return { label: "已验证", cls: "m-tag--moss" };
      return { label: "已开启", cls: "m-tag--accent" };
    };

    const localPluginsOn = Boolean(state.host?.localPluginsEnabled);
    const localPluginsList = Array.isArray(state.localPluginsList) ? state.localPluginsList : [];
    const allThirdParty = localPluginsList.filter(isThirdPartyLocalPlugin);
    const thirdPartyList = q
      ? allThirdParty.filter((lp) => String(lp.name || lp.id || "").toLowerCase().includes(q) || String(lp.id || "").toLowerCase().includes(q))
      : allThirdParty;
    const reviewTarget = state.localPluginReviewId
      ? localPluginsList.find((x) => x.id === state.localPluginReviewId) || state.localPluginPendingReview
      : null;

    const showThirdPartySection = localPluginsOn && (cat === "third-party" || (cat === "all" && (thirdPartyList.length > 0 || !q || reviewTarget)));
    const hasAnyVisible = officialList.length > 0 || (showThirdPartySection && (thirdPartyList.length > 0 || cat === "third-party" || !q || Boolean(reviewTarget)));

    if (q && !hasAnyVisible) {
      return `
        <div class="m-pad" style="align-items: center; text-align: center; padding-top: 44px;">
          <strong style="font-size: 14.5px;">没有匹配的插件</strong>
          <span style="font-size: 12.5px; color: var(--text-muted); line-height: 1.5;">试试换个关键词，或清空搜索查看全部插件。</span>
          <button type="button" class="m-pill-btn" style="margin-top: 8px;" data-action="close-plugins-search-inline">清空搜索</button>
        </div>
      `;
    }

    const officialHTML = officialList.length > 0 ? `
      <div class="m-card-group" style="margin-bottom: ${showThirdPartySection ? "14px" : "0"};">
        ${officialList.map((p) => {
          const st = statusOf(p);
          const bundledBadge = badgeOf(p);
          return `
            <div class="m-cell" data-plugin-row="${esc(p.id)}" data-bundled-stage="${esc(bundledBadge?.stage || "")}">
              <div class="m-cell-main" data-action="open-plugin-detail" data-plg-id="${esc(p.id)}" style="cursor: pointer;">
                <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap;">
                  <span class="m-cell-title">${esc(cleanPluginName(p))}</span>
                  <span class="m-tag ${st.cls}" style="font-size: 10px;">${st.label}</span>
                </div>
                <span class="m-cell-sub">${esc(bundledBadge?.hint || p.summary)}</span>
              </div>
              <button type="button" class="m-switch ${p.enabled ? "is-on" : ""}" role="switch" aria-checked="${Boolean(p.enabled)}" aria-label="${esc(cleanPluginName(p))}" data-action="toggle-plugin-enabled" data-plg-id="${esc(p.id)}" data-requires-consent="${bundledBadge?.needsConsent ? "true" : "false"}" ${bundledBadge?.switchTitle ? `title="${esc(bundledBadge.switchTitle)}"` : ""}></button>
            </div>
          `;
        }).join("")}
      </div>
    ` : "";

    const thirdPartyHTML = showThirdPartySection ? `
      <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px;">
        <span class="m-group-title" style="padding: 0;">第三方扩展插件 (${allThirdParty.length})</span>
      </div>
      ${reviewTarget ? (() => {
        const perms = Array.isArray(reviewTarget.review?.permissions) ? reviewTarget.review.permissions : (Array.isArray(reviewTarget.permissions) ? reviewTarget.permissions : []);
        const impact = reviewTarget.review?.impact || reviewTarget.review?.summary || "插件将在隔离环境中运行，无法读取你的 API 密钥。启用前请确认来源可信。";
        return `
          <div class="m-card-group" data-local-plugin-review-card style="padding: 12px; margin-bottom: 10px; display: flex; flex-direction: column; gap: 8px; border-color: var(--accent);">
            <strong style="font-size: 13.5px;">启用前请核对插件权限 · ${esc(reviewTarget.name || reviewTarget.id)}</strong>
            <span style="font-size: 12px; color: var(--text-secondary); line-height: 1.5;">${esc(impact)}</span>
            <div style="display: flex; gap: 5px; flex-wrap: wrap;">
              ${perms.length ? perms.map((perm) => `<span class="m-tag">${esc(perm)}</span>`).join("") : `<span class="m-tag">基础隔离权限</span>`}
            </div>
            <div class="m-grid-2">
              <button type="button" class="m-btn-secondary" data-action="local-plugin-cancel-review">暂不启用</button>
              <button type="button" class="m-btn-primary" data-action="local-plugin-confirm-enable" data-local-plugin-id="${esc(reviewTarget.id)}">确认启用</button>
            </div>
          </div>
        `;
      })() : ""}
      <div class="m-card-group" data-local-plugins-section>
        ${thirdPartyList.length === 0
          ? `<div class="m-cell"><div class="m-cell-main"><span class="m-cell-sub">${q ? "没有匹配的第三方扩展插件。" : "尚未安装第三方扩展插件。点右上角「导入插件包」安装（单包 ≤ 64 MB，安装后默认关闭）。"}</span></div></div>`
          : thirdPartyList.map((lp) => {
            const st = (lp?.status === "enabled" || lp?.enabled === true)
              ? "enabled"
              : (lp?.status === "disabled" ? "disabled" : ((lp?.status === "failed" || lp?.status === "error" || Boolean(lp?.code)) ? "failed" : "unknown"));
            const isOn = st === "enabled";
            const isFailed = st === "failed";
            const isUnknown = st === "unknown";
            const isBusy = Boolean(state.localPluginBusyIds?.[lp.id]);
            const hasReview = Boolean(lp?.review && typeof lp.review === "object");
            const faultCode = String(lp?.code || lp?.error?.code || lp?.lastError || "").trim();
            const tagCls = isOn ? "m-tag--moss" : (isFailed || isUnknown ? "m-tag--warn" : "");
            const tagLabel = isOn ? "已启用" : isFailed ? "运行异常" : isUnknown ? "状态待核实" : "已停用";
            const subText = isFailed
              ? (hasReview
                ? `运行异常${faultCode ? `（${faultCode}）` : ""} · 未停用前重启仍会尝试加载`
                : `库存异常或清单损坏${faultCode ? `（${faultCode}）` : ""} · 暂不可启用，可停用或卸载`)
              : isUnknown
                ? `状态读不清${faultCode ? `（${faultCode}）` : ""} · 请核实后再操作`
                : (st === "disabled" && faultCode
                  ? `已明确停用（原故障：${faultCode}）`
                  : `${lp.version ? `v${lp.version} · ` : ""}隔离扩展插件`);
            return `
              <div class="m-cell" data-local-plugin-row="${esc(lp.id)}" data-local-plugin-origin="third-party" data-local-plugin-status="${esc(st)}">
                <div class="m-cell-main">
                  <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap;">
                    <span class="m-cell-title">${esc(lp.name || lp.id)}</span>
                    <span class="m-tag" style="font-size: 10px;">用户导入</span>
                    <span class="m-tag ${tagCls}" data-local-plugin-badge="${esc(st)}" style="font-size: 10px;">${tagLabel}</span>
                  </div>
                  <span class="m-cell-sub" style="${isFailed || isUnknown ? "color:var(--danger, #b45309);" : ""}">${esc(subText)}</span>
                </div>
                <div style="display: flex; gap: 5px; align-items: center;">
                  ${(isOn || isFailed || isUnknown)
                    ? `<button type="button" class="m-pill-btn" style="min-height:28px;font-size:11.5px;flex:none;" data-action="local-plugin-disable" data-local-plugin-id="${esc(lp.id)}" ${isBusy ? "disabled" : ""}>停用</button>`
                    : ""}
                  ${(!isOn && hasReview)
                    ? `<button type="button" class="m-pill-btn ${isFailed ? "" : "is-primary"}" style="min-height:28px;font-size:11.5px;flex:none;" data-action="local-plugin-open-review" data-local-plugin-id="${esc(lp.id)}" ${isBusy ? "disabled" : ""}>${isFailed ? "重审" : "启用"}</button>`
                    : ""}
                  <button type="button" class="m-pill-btn" style="min-height:28px;font-size:11.5px;flex:none;color:var(--danger);" data-action="local-plugin-uninstall" data-local-plugin-id="${esc(lp.id)}" ${isBusy ? "disabled" : ""}>卸载</button>
                </div>
              </div>
            `;
          }).join("")}
      </div>
    ` : "";

    return officialHTML + thirdPartyHTML;
  }

  function patchPluginsList() {
    const wrap = qs("#m-screen [data-plugins-list]");
    if (!wrap) return false;
    wrap.innerHTML = buildPluginsContentHTML();
    return true;
  }

  function renderPluginsTab() {
    const installed = state.plugins.filter((p) => p.installed);
    const localPluginsOn = Boolean(state.host?.localPluginsEnabled);
    const localPluginsList = Array.isArray(state.localPluginsList) ? state.localPluginsList : [];
    const thirdPartyCount = localPluginsList.filter(isThirdPartyLocalPlugin).length;
    const cat = state.pluginsCategoryFilter || "all";
    const cats = [
      { id: "all", label: "全部", count: installed.length + (localPluginsOn ? thirdPartyCount : 0) },
      { id: "efficiency", label: "监控与效率" },
      { id: "reading", label: "阅读与体验" },
      { id: "media", label: "媒体表现" },
      ...(localPluginsOn ? [{ id: "third-party", label: "第三方插件", count: thirdPartyCount }] : [])
    ];
    const activePersona = (state.userPersonas || []).find((p) => p.id === state.activePersonaId) || (state.userPersonas || [])[0];
    const avatarSrc = resolvePersonaAvatar(activePersona);

    return `
      <header class="m-topbar m-library-head">
        <div class="m-topbar-left" style="flex: 1 1 0; min-width: 0;">
          <div class="m-plugins-head-left">
            <button type="button" class="m-avatar-profile-btn" data-action="open-drawer" aria-label="打开个人中心与设置抽屉">
              <img class="m-avatar-img" src="${esc(avatarSrc)}" alt="小堡头像">
            </button>
            <h1 class="m-plugins-title">插件中心</h1>
          </div>
        </div>
        <div class="m-topbar-right">
          ${localPluginsOn
            ? `<button type="button" class="m-icon-btn" data-action="local-plugin-refresh" aria-label="刷新插件列表" title="刷新插件列表">${SVG.refresh}</button>
               <button type="button" class="m-icon-btn" data-action="local-plugin-import-zip" aria-label="导入插件包" title="导入插件包">${SVG.upload}</button>`
            : `<span class="m-topbar-sub">已装 ${installed.length} 个</span>`}
        </div>
      </header>
      <div class="m-play-filter-row ${state.pluginsSearchOpen ? "is-search-open" : ""}" data-plugins-filter-row>
        <div class="m-play-filter-pills-wrap">
          <button type="button" class="m-play-search-toggle" data-action="open-plugins-search-inline" aria-label="搜索插件" aria-expanded="${String(Boolean(state.pluginsSearchOpen))}" title="搜索插件">${SVG.search}</button>
          <div class="m-hscroll-pills" role="tablist" aria-label="插件分类">
            ${cats.map((c) => `<button type="button" class="m-chip ${cat === c.id ? "is-active" : ""}" data-action="set-plugins-cat" data-cat="${c.id}">${c.label}${typeof c.count === "number" ? ` <span class="m-chip-count">${c.count}</span>` : ""}</button>`).join("")}
          </div>
        </div>
        <div class="m-play-inline-search" aria-hidden="${String(!state.pluginsSearchOpen)}">
          <button type="button" class="m-play-inline-search-btn" data-action="submit-plugins-search-inline" aria-label="确认搜索" title="搜索">${SVG.search}</button>
          <input type="search" id="m-plugins-search-input" class="m-search-input" placeholder="搜索插件名称或功能……" value="${esc(state.pluginsSearch)}" tabindex="${state.pluginsSearchOpen ? "0" : "-1"}">
          <button type="button" class="m-play-inline-search-close" data-action="close-plugins-search-inline" aria-label="关闭搜索" title="关闭搜索">${SVG.close}</button>
        </div>
      </div>
      <div class="m-scroll"><div class="m-pad" data-plugins-list>
        ${(() => {
          const exec = state.localPluginExecution || {};
          const hasHost = Boolean(host);
          const supported = hasHost ? Boolean(exec.supported) : true;
          const storageErr = supported && exec.status === "storage-error";
          const uncertainOrConflict = supported && (exec.uncertain || exec.conflict || exec.status === "error");
          const masterOn = !supported
            ? false
            : (hasHost ? (exec.status === "ready" ? exec.enabled !== false : false) : state.localPluginsMasterEnabled !== false);
          const disabled = !supported || storageErr || Boolean(exec.busy) || (hasHost && exec.status !== "ready");
          const subText = !supported
            ? "当前宿主未启用本地插件或处于安全模式，不可从页面自行开启。"
            : storageErr
              ? (exec.errorMessage || "插件状态记录损坏，本地插件保持暂停，原文件已保留。")
              : uncertainOrConflict
                ? (exec.errorMessage || "未能确认本地插件运行状态，请点击下方重新核对，系统不会自动重发。")
                : masterOn
                  ? "正式游玩与工坊试玩同步生效；下方可按需启用并确认随包与第三方插件权限。"
                  : "已暂停全部本地插件运行（已保留逐项授权，不改写已有正文；仍可撤权或卸载）。";
          return `
            <div class="rph-plugin-master-bar ${masterOn ? "is-on" : "is-off"}" data-local-plugins-master-bar data-execution-status="${esc(!supported ? "unsupported" : (exec.status || "idle"))}" ${Number.isSafeInteger(exec.revision) ? `data-execution-revision="${exec.revision}"` : ""}>
              <div class="m-cell-main">
                <span class="m-cell-title">本地插件运行总开关</span>
                <span class="m-cell-sub">${esc(subText)}</span>
                ${(supported && (storageErr || uncertainOrConflict)) ? `<button type="button" class="m-btn-secondary" style="margin-top:6px;min-height:30px;font-size:12px;" data-action="recheck-local-plugins-master" ${exec.busy ? "disabled" : ""}>重新核对真实状态</button>` : ""}
              </div>
              <button type="button" class="m-switch ${masterOn ? "is-on" : ""}" role="switch" aria-checked="${String(masterOn)}" aria-label="本地插件运行总开关" data-action="toggle-local-plugins-master" ${disabled ? "disabled" : ""}></button>
            </div>
          `;
        })()}
        ${buildPluginsContentHTML()}
      </div></div>
    `;
  }

  // ==================== QQ LEFT DRAWER & SHEETS ====================
  function renderQuickThemeStripHTML() {
    return `<div class="m-theme-dots-row">${(raw.themes || []).map((t) => `<button type="button" class="m-theme-dot-btn ${state.theme === t.id ? "is-active" : ""}" data-action="set-theme" data-theme-id="${esc(t.id)}"><span class="m-theme-swatch-dot" style="background: ${esc(t.accent)};"></span><span>${esc(t.name)}</span></button>`).join("")}</div>`;
  }

  function renderLeftDrawer() {
    const drawer = qs("#m-left-drawer");
    const scrim = qs("#m-drawer-scrim");
    if (!drawer || !scrim) return;
    drawer.hidden = !state.drawerOpen;
    scrim.hidden = !state.drawerOpen;
    if (!state.drawerOpen) return;

    const enabledCount = getEnabledModels().length;
    const activePersona = state.userPersonas.find((p) => p.id === state.activePersonaId) || state.userPersonas[0];
    const avatarSrc = resolvePersonaAvatar(activePersona);
    const curTheme = getThemeObj(state.theme);
    const isDark = curTheme.mode === "dark";

    const verShort = String(state.clientVersion || "v0.2.5").replace(/^v/i, "").split(".").slice(0, 2).join(".");
    const drawerBgUrl = getBrandPlayBackdrop();
    const drawerHeaderStyle = drawerBgUrl
      ? `background-image: linear-gradient(180deg, color-mix(in srgb, var(--bg-canvas) ${isDark ? "62%" : "52%"}, transparent) 0%, color-mix(in srgb, var(--bg-canvas) ${isDark ? "86%" : "82%"}, transparent) 100%), url(&quot;${esc(drawerBgUrl)}&quot;);`
      : "";
    const modelStatusText = enabledCount > 0 ? `${enabledCount} 可用` : "未配置";
    drawer.innerHTML = `
      <div class="m-drawer-header ${drawerBgUrl ? "has-backdrop" : ""}" style="${drawerHeaderStyle}">
        <div class="m-drawer-profile-row">
          <button type="button" class="m-drawer-profile-bare" data-action="open-settings" data-sec="persona" aria-label="编辑玩家人设">
            <img class="m-avatar-img m-drawer-profile-avatar" src="${esc(avatarSrc)}" alt="玩家头像">
            <div class="m-drawer-profile-meta">
              <strong class="m-drawer-profile-name">${esc(activePersona ? activePersona.name : "玩家")}</strong>
              <span class="m-drawer-profile-sub">编辑人设</span>
            </div>
          </button>
          <button type="button" class="m-icon-btn m-drawer-close-btn" data-action="close-drawer" aria-label="关闭抽屉">${SVG.close}</button>
        </div>
        ${state.userPersonas.length > 1 ? `
          <div class="m-persona-tag-row">
            ${state.userPersonas.map((p) => `
              <button type="button" class="m-persona-tag-btn ${state.activePersonaId === p.id ? "is-active" : ""}" data-action="persona-use" data-pid="${esc(p.id)}">
                <span>${esc(p.name)}</span>
              </button>
            `).join("")}
          </div>
        ` : ""}
      </div>
      <div class="m-scroll m-drawer-scroll"><div class="m-pad m-drawer-body">
        <div class="m-drawer-section-lbl">外观与数据</div>
        <div class="m-card-group m-drawer-group">
          <button type="button" class="m-cell" data-action="open-settings" data-sec="appearance">
            <span class="m-drawer-icon">${SVG.palette}</span>
            <span class="m-drawer-row-title">阅读外观</span>
            <span class="m-drawer-row-val m-num">${esc(curTheme.name)} · ${state.storySize}px</span>
            <span class="m-cell-right">${SVG.chevron}</span>
          </button>
          <button type="button" class="m-cell" data-action="open-personal-memory">
            <span class="m-drawer-icon">${SVG.brain}</span>
            <span class="m-drawer-row-title">记忆习惯</span>
            <span class="m-drawer-row-val m-num">${(state.personalMemories || []).length} 条</span>
            <span class="m-cell-right">${SVG.chevron}</span>
          </button>
          <button type="button" class="m-cell" data-action="open-settings" data-sec="backup">
            <span class="m-drawer-icon">${SVG.archive}</span>
            <span class="m-drawer-row-title">数据备份</span>
            <span class="m-cell-right">${SVG.chevron}</span>
          </button>
        </div>
        <div class="m-drawer-section-lbl">帮助与指引</div>
        <div class="m-card-group m-drawer-group">
          <button type="button" class="m-cell" data-action="open-settings" data-sec="guide" data-guide-tab="quickstart">
            <span class="m-drawer-icon">${SVG.spark}</span>
            <span class="m-drawer-row-title">快速入门</span>
            <span class="m-cell-right">${SVG.chevron}</span>
          </button>
          <button type="button" class="m-cell" data-action="open-settings" data-sec="guide" data-guide-tab="overview">
            <span class="m-drawer-icon">${SVG.layers}</span>
            <span class="m-drawer-row-title">功能导览</span>
            <span class="m-cell-right">${SVG.chevron}</span>
          </button>
        </div>
        <div class="m-drawer-section-lbl">反馈与关于</div>
        <div class="m-card-group m-drawer-group">
          <button type="button" class="m-cell" data-action="open-settings" data-sec="help" data-guide-tab="feedback">
            <span class="m-drawer-icon">${SVG.help}</span>
            <span class="m-drawer-row-title">建议反馈</span>
            <span class="m-cell-right">${SVG.chevron}</span>
          </button>
          <button type="button" class="m-cell" data-action="open-settings" data-sec="help" data-guide-tab="about">
            <span class="m-drawer-icon">${SVG.user}</span>
            <span class="m-drawer-row-title">关于我们</span>
            <span class="m-drawer-row-val m-num">v${esc(verShort || "0.2")}</span>
            <span class="m-cell-right">${SVG.chevron}</span>
          </button>
        </div>
      </div></div>
      <div class="m-drawer-footer">
        <button type="button" class="m-drawer-model-btn" data-action="open-settings" data-sec="models" aria-label="模型密钥">
          <span class="m-drawer-icon">${SVG.key}</span>
          <span class="m-drawer-model-title">模型密钥</span>
          <span class="m-drawer-model-status m-num">${esc(modelStatusText)}</span>
        </button>
        <button type="button" class="m-drawer-theme-btn" data-action="toggle-day-night" aria-label="${isDark ? "切换浅色主题" : "切换深色主题"}" title="${isDark ? "切换浅色主题" : "切换深色主题"}">
          ${isDark ? SVG.sun : SVG.moon}
        </button>
      </div>
    `;
  }

  function templateDisplayControl(cardId, play, busy = false) {
    if (!sameTemplateSource(play, play)) return '';
    if (play?.stShellState?.compiled?.sessionTemplate?.displaySource) return '';
    const local = localTemplates(play);
    const blocked = needsLocalTemplate(play, state.playCardDiagnostics?.[cardId]);
    return `<button type="button" class="m-cell" data-action="toggle-local-templates" data-card-id="${esc(cardId)}" role="switch" aria-checked="${local}" ${busy ? 'disabled' : ''}>
      <span class="m-cell-main"><span class="m-cell-title">仅运行本地内容</span><span class="m-cell-sub">${blocked ? '底栏缺少外部资源。' : ''}跳过外链，部分操作可能不可用。切换会重载面板，请先保存表单。</span></span>
      <span class="m-switch ${local ? 'is-on' : ''}"></span>
    </button>`;
  }

  function renderSheet() {
    const sheetEl = qs("#m-bottom-sheet");
    const scrimEl = qs("#m-sheet-scrim");
    if (!sheetEl || !scrimEl) return;
    sheetEl.hidden = !state.sheet;
    scrimEl.hidden = !state.sheet;
    if (!state.sheet || state.sheet.type !== "lw-live") {
      sheetEl.classList.remove("is-full");
      sheetEl.style.height = "";
    }
    const prevSheetType = sheetEl.dataset.sheetType || "";
    sheetEl.dataset.sheetType = state.sheet ? String(state.sheet.type || "") : "";
    if (!state.sheet) {
      if (['ws-review', 'ws-adopted', 'ws-sync', 'edit-msg', 'play-more', 'pick-floor-fullscreen'].includes(prevSheetType)) sheetEl.innerHTML = "";
      return;
    }

    const { type, title, payload } = state.sheet;
    if (host && type === 'lw-live') return;
    let contentHTML = "";
    let footerHTML = "";

    if (host && ['ws-review', 'ws-adopted', 'ws-sync'].includes(type)) {
      contentHTML = renderWorkshopSheet(type, payload);
    } else if (type === "plus-overlay") {
      const sc = payload.scope;
      const renderPagedTray = (items) => {
        const pageSize = 8;
        const pages = [];
        for (let i = 0; i < items.length; i += pageSize) {
          pages.push(items.slice(i, i + pageSize));
        }
        return `
          <div class="m-tray-pager-wrap">
            <div class="m-tray-pager" id="m-tray-pager" data-page-count="${pages.length}" aria-label="扩展功能翻页区">
              ${pages.map((pg, idx) => `<div class="m-tray-page" data-tray-page="${idx}">${pg.join("")}</div>`).join("")}
            </div>
            ${pages.length > 1 ? `
              <div class="m-tray-dots" role="tablist" aria-label="功能页码">
                ${pages.map((_, idx) => `<button type="button" class="m-tray-dot ${idx === 0 ? "is-active" : ""}" data-action="tray-pager-dot" data-page-idx="${idx}" aria-label="第 ${idx + 1} 页" aria-selected="${idx === 0 ? "true" : "false"}"></button>`).join("")}
              </div>
            ` : ""}
          </div>
        `;
      };
      if (sc === "play") {
        const imgOn = isGlobalPluginOn("image");
        const ttsOn = isGlobalPluginOn("tts");
        const bgmOn = isGlobalPluginOn("bgm") || Boolean(state.bgm.playingId);
        const transOn = isGlobalPluginOn("translate");
        const ctxOn = isGlobalPluginOn("context");
        const builtInIds = new Set(["plg-image-gen", "plg-ambient-tts", "plg-scene-bgm", "plg-translate", "plg-dsh-context", "plg-web-research", "plg-vision-bridge", "plg-lw-trainer"]);
        const extraInstalled = (state.plugins || []).filter((p) => p.installed && !builtInIds.has(p.id));
        const activePlayCard = getCard(state.activeCardId);
        const activePlaySnap = state.host?.snapshots?.[state.activeCardId];
        const showLwPanelTrayBtn = activePlayCard?.protocol === "lw-work/v1" && Boolean(activePlayCard.lwUi || activePlaySnap?.lwUi || activePlaySnap?.stage?.version === 2);
        const showLwTrainerBtn = activePlayCard?.protocol === "lw-work/v1" && Boolean(state.lwTrainerState?.enabled || state.plugins.find((p) => p.id === "plg-lw-trainer")?.enabled);
        const masterPaused = state.localPluginExecution?.supported
          ? (state.localPluginExecution.status === "storage-error" || state.localPluginExecution.enabled === false)
          : state.localPluginsMasterEnabled === false;
        const playItems = [
          `<button type="button" class="m-tray-item" data-action="open-attachment-picker" data-scope="play"><span class="m-tray-icon">${SVG.camera}</span><span>传图识图</span></button>`,
          ...(showLwPanelTrayBtn ? [`<button type="button" class="m-tray-item is-on" data-action="open-author-panel-sheet"><span class="m-tray-icon">${SVG.layers}</span><span>作品面板</span></button>`] : []),
          ...(activePlayCard?.systemId === "agent-tavern" ? [`<button type="button" class="m-tray-item ${(activePlayCard.sessionGuides || []).some((g) => g?.enabled !== false) ? "is-on" : ""}" data-action="open-play-guide-sheet"><span class="m-tray-icon">${SVG.edit}</span><span>本局小纸条</span></button>`] : []),
          ...(showLwTrainerBtn ? [`<button type="button" class="m-tray-item is-on" data-action="open-lw-trainer-sheet" data-card-id="${esc(state.activeCardId)}"><span class="m-tray-icon">${SVG.bolt}</span><span>风灵月影</span></button>`] : []),
          `<button type="button" class="m-tray-item ${imgOn && !masterPaused ? "is-on" : ""}" data-action="tray-op" data-op="image"><span class="m-tray-icon">${SVG.image}</span><span>${masterPaused ? "配图(总停)" : "剧情配图"}</span></button>`,
          `<button type="button" class="m-tray-item ${ttsOn && !masterPaused ? "is-on" : ""}" data-action="tray-op" data-op="tts"><span class="m-tray-icon">${SVG.volume}</span><span>${masterPaused ? "朗读(总停)" : "语音朗读"}</span></button>`,
          `<button type="button" class="m-tray-item ${bgmOn && !masterPaused ? "is-on" : ""}" data-action="open-bgm-quick-sheet"><span class="m-tray-icon">${SVG.music}</span><span>${masterPaused ? "配乐(总停)" : "场景配乐"}</span></button>`,
          `<button type="button" class="m-tray-item ${transOn && !masterPaused ? "is-on" : ""}" data-action="tray-op" data-op="translate"><span class="m-tray-icon">${SVG.translate}</span><span>${masterPaused ? "翻译(总停)" : "分段翻译"}</span></button>`,
          `<button type="button" class="m-tray-item ${ctxOn ? "is-on" : ""}" data-action="${ctxOn ? "open-context-detail-sheet" : "tray-op"}" ${ctxOn ? 'data-scope="play"' : 'data-op="context"'}><span class="m-tray-icon">${SVG.layers}</span><span>上下文监控</span></button>`,
          ...extraInstalled.map((p) => `<button type="button" class="m-tray-item ${p.enabled ? "is-on" : ""}" data-action="tray-toggle-plugin-id" data-plg-id="${esc(p.id)}"><span class="m-tray-icon">${SVG.bolt}</span><span>${esc(cleanPluginName(p).slice(0, 5))}</span></button>`),
          `<button type="button" class="m-tray-item" data-action="jump-tab-plugins"><span class="m-tray-icon">${SVG.spark}</span><span>插件中心</span></button>`
        ];
        contentHTML = renderPagedTray(playItems);
      } else if (sc === "ws") {
        const activeAgent = host ? state.host.agents[state.wsCardId] : null;
        const undoEditMeta = activeAgent?.edit;
        const undoCount = host ? Number(!!undoEditMeta?.canUndo) : state.wsUndoStack.length;
        const undoAttrs = host && undoEditMeta?.canUndo
          ? `${Number.isInteger(undoEditMeta.revision) ? ` data-expected-revision="${esc(undoEditMeta.revision)}"` : ""}${undoEditMeta.proposalId ? ` data-expected-proposal-id="${esc(undoEditMeta.proposalId)}"` : ""}${Number.isInteger(undoEditMeta.beforeRevision) ? ` data-expected-before-revision="${esc(undoEditMeta.beforeRevision)}"` : ""}`
          : "";
        const secLbl = payload.section || "当前区";
        const refCount = state.wsRefCardIds.length;
        const attCount = state.wsAttachments.length;
        contentHTML = `
          <div class="m-plus-overlay-grid">
            ${currentRoute()?.name === "workshop-sub" && ["basic", "greetings", "worldbook", "regex", "scripts", "vars"].includes(currentRoute().params?.sub) && workshopSession.workshopCanEdit(getCard(state.wsCardId), state.host?.workshop?.[state.wsCardId]) ? `<button type="button" class="m-tray-item ${state.wsTargetCurrent ? "is-on" : ""}" data-action="ws-toggle-scope-sheet"><span class="m-tray-icon">${SVG.target}</span><span>${state.wsTargetCurrent ? `当前·${esc(secLbl)}` : "整张卡"}</span></button>` : ""}
            <button type="button" class="m-tray-item" style="${undoCount ? "" : "opacity: 0.45;"}" data-action="ws-undo"${undoAttrs} ${undoCount ? "" : "disabled"}><span class="m-tray-icon">${SVG.undo}</span><span>撤回${undoCount ? ` (${undoCount})` : ""}</span></button>
            <button type="button" class="m-tray-item ${refCount ? "is-on" : ""}" data-action="open-ref-picker" data-scope="ws"><span class="m-tray-icon">${SVG.layers}</span><span>关联角色卡${refCount ? ` (${refCount})` : ""}</span></button>
            <button type="button" class="m-tray-item ${attCount ? "is-on" : ""}" data-action="open-attachment-picker" data-scope="ws"><span class="m-tray-icon">${SVG.paperclip}</span><span>添加附件${attCount ? ` (${attCount})` : ""}</span></button>
          </div>
        `;
      } else {
        const refCount = state.gaRefCardIds.length;
        const attCount = state.gaAttachments.length;
        contentHTML = `
          <div class="m-plus-overlay-grid">
            <button type="button" class="m-tray-item ${refCount ? "is-on" : ""}" data-action="open-ref-picker" data-scope="ga"><span class="m-tray-icon">${SVG.layers}</span><span>关联角色卡${refCount ? ` (${refCount})` : ""}</span></button>
            <button type="button" class="m-tray-item ${attCount ? "is-on" : ""}" data-action="open-attachment-picker" data-scope="ga"><span class="m-tray-icon">${SVG.paperclip}</span><span>添加附件${attCount ? ` (${attCount})` : ""}</span></button>
            <button type="button" class="m-tray-item" data-action="open-save-as-card-sheet"><span class="m-tray-icon">${SVG.download}</span><span>${host ? '带去创作' : '存为新卡'}</span></button>
          </div>
        `;
      }
    } else if (type === "perm-quick") {
      const perms = host ? workshopPermissions : [
        { id: "ask_all", label: "每次询问", sub: "每处改动都需确认" },
        { id: "ask_major", label: "重大改动询问", sub: "小改直接应用，大改弹窗请示" },
        { id: "auto", label: "全部自动", sub: "直接写入，随时可在 + 菜单里撤回" }
      ];
      contentHTML = `<div class="m-card-group">${perms.map((p) => `<button type="button" class="m-cell" data-action="ws-set-perm" data-perm="${p.id}"><div class="m-cell-main"><span class="m-cell-title">${p.label}</span><span class="m-cell-sub">${p.sub}</span></div>${state.wsPermMode === p.id ? `<span style="color: var(--accent); display: inline-flex;">${SVG.check}</span>` : ""}</button>`).join("")}</div>`;
    } else if (type === "pick-ref-cards") {
      const sc = payload.scope;
      const selectedIds = sc === "ga" ? state.gaRefCardIds : state.wsRefCardIds;
      const q = (state.refPickerSearch || "").trim().toLowerCase();
      const cards = getVisibleCards().filter((c) => (!q || (c.title || "").toLowerCase().includes(q) || (c.synopsis || "").toLowerCase().includes(q)));
      contentHTML = `
        <div class="m-search-box">
          <span class="m-search-icon">${SVG.search}</span>
          <input id="m-ref-picker-search" class="m-search-input" placeholder="搜索要关联的角色卡……" value="${esc(state.refPickerSearch)}">
        </div>
        <div class="m-card-group">
          ${cards.map((c) => {
            const on = selectedIds.includes(c.id);
            const sys = getSystem(c.systemId);
            return `
              <button type="button" class="m-cell" data-action="toggle-ref-card" data-scope="${sc}" data-card-id="${esc(c.id)}" style="${on ? "background: color-mix(in srgb, var(--accent) 7%, var(--bg-elevated));" : ""}">
                <img src="${esc(c.cover)}" alt="" style="width: 34px; height: 44px; border-radius: 7px; object-fit: cover; flex: none;">
                <div class="m-cell-main">
                  <span class="m-cell-title">${esc(c.title)}</span>
                  <span class="m-cell-sub">${esc(sys.name)} · 世界书 ${(c.worldbook || []).length} 条</span>
                </div>
                ${on ? `<span style="color: var(--accent); display: inline-flex;">${SVG.check}</span>` : ""}
              </button>
            `;
          }).join("")}
        </div>
        <button type="button" class="m-btn-primary" style="width: 100%;" data-action="close-sheet">完成（已关联 ${selectedIds.length} 张）</button>
      `;
    } else if (type === "pick-attachment") {
      const sc = payload.scope;
      contentHTML = `
        <button type="button" class="m-btn-primary" style="width: 100%;" data-action="trigger-local-attach" data-scope="${sc}">从本机选择图片或文件</button>
        <p class="m-empty-inline-hint" style="margin-top: 8px;">${sc === "play" ? "支持 JPG / PNG / WebP / GIF 图片随本轮输入发送识图。" : "支持图片及 TXT / MD / DOCX / EPUB / PDF 参考资料。" }</p>
      `;
    } else if (type === "save-as-card") {
      const sess = getActiveGaSession();
      const defTitle = sess && sess.title !== "新对话" ? sess.title : "新原创角色卡";
      contentHTML = `
        <div class="m-field"><label class="m-label">新角色卡名称</label><input id="m-save-card-title" class="m-text-input" value="${esc(defTitle)}"></div>
        <div class="m-field"><label class="m-label">目标引擎</label>
          <select id="m-save-card-eng" class="m-select">
            <option value="st">ST</option>
            <option value="agent-tavern">AT</option>
          </select>
        </div>
        <button type="button" class="m-btn-primary" style="width: 100%;" data-action="confirm-save-as-card">${host ? '创建草稿，带入对话' : '创建并进入卡片工坊'}</button>
      `;
    } else if (type === "st-var-repair") {
      const mode = payload?.mode || "manual";
      const leaves = Array.isArray(payload?.leaves) ? payload.leaves : [];
      const drafts = payload?.drafts || {};
      const busy = Boolean(payload?.busy);
      const target = payload?.target || {};
      const manualHTML = leaves.length
        ? `<div style="display:flex;flex-direction:column;gap:8px;max-height:240px;overflow-y:auto;" data-st-var-repair-leaves>
            ${leaves.map((leaf, idx) => {
              const curVal = Object.hasOwn(drafts, idx) ? drafts[idx] : leaf.value;
              const inp = leaf.type === "boolean"
                ? `<select class="m-select" data-st-leaf-idx="${idx}" ${busy ? "disabled" : ""}>
                    <option value="true" ${curVal === true || curVal === "true" ? "selected" : ""}>true</option>
                    <option value="false" ${curVal === false || curVal === "false" ? "selected" : ""}>false</option>
                  </select>`
                : `<input type="${leaf.type === "number" ? "number" : "text"}" ${leaf.type === "number" ? 'step="any"' : ""} class="m-input" data-st-leaf-idx="${idx}" value="${esc(String(curVal ?? ""))}" ${busy ? "disabled" : ""}>`;
              return `<label class="m-field" style="margin:0;gap:4px;"><span class="m-label" style="font-size:12px;">${esc(leaf.keyLabel)} <em style="font-style:normal;opacity:0.65;">(${esc(leaf.type)})</em></span>${inp}</label>`;
            }).join("")}
          </div>`
        : `<div style="font-size:12.5px;color:var(--text-muted);line-height:1.5;">当前暂无可直接调整的状态数值，请切换到「粘贴更新块」或「JSON 高级」。</div>`;
      const blockHTML = `
        <div class="m-field">
          <label class="m-label" for="m-st-var-repair-block">粘贴单个完整更新块（不改正文）</label>
          <textarea id="m-st-var-repair-block" class="m-textarea" rows="5" style="min-height:110px;font-family:monospace;font-size:12px;" placeholder="<UpdateVariable>\n  ...\n</UpdateVariable>" ${busy ? "disabled" : ""}>${esc(payload?.blockText || "")}</textarea>
        </div>
      `;
      const submitHTML = `
        <div class="m-field">
          <label class="m-label" for="m-st-var-repair-ver">更新格式</label>
          <select id="m-st-var-repair-ver" class="m-select" ${busy ? "disabled" : ""}>
            <option value="2" ${Number(payload?.submitVersion) !== 1 ? "selected" : ""}>新版结构化指令（v2）</option>
            <option value="1" ${Number(payload?.submitVersion) === 1 ? "selected" : ""}>旧版工具调用格式（v1）</option>
          </select>
        </div>
        <div class="m-field">
          <label class="m-label" for="m-st-var-repair-submit">JSON 补丁</label>
          <textarea id="m-st-var-repair-submit" class="m-textarea" rows="5" style="min-height:110px;font-family:monospace;font-size:12px;" placeholder='[{"op":"set","path":["bag","coins"],"value":8}]' ${busy ? "disabled" : ""}>${esc(payload?.submitJson || "")}</textarea>
        </div>
      `;
      contentHTML = `
        <div style="font-size:12px;color:var(--text-muted);margin-bottom:8px;">
          目标：第 ${Number(target.swipeId || 0) + 1} 版回复 · 版本 #${Number(target.expectedRevision || 0)}（仅改数值、不动正文）
        </div>
        <div style="display:flex;gap:6px;margin-bottom:10px;" role="tablist" aria-label="修改方式">
          <button type="button" class="m-pill-btn ${mode === "manual" ? "is-primary" : ""}" style="flex:1;min-height:32px;font-size:12px;" data-action="st-var-repair-mode" data-mode="manual" ${busy ? "disabled" : ""}>直接改数值</button>
          <button type="button" class="m-pill-btn ${mode === "block" ? "is-primary" : ""}" style="flex:1;min-height:32px;font-size:12px;" data-action="st-var-repair-mode" data-mode="block" ${busy ? "disabled" : ""}>粘贴更新块</button>
          <button type="button" class="m-pill-btn ${mode === "submit" ? "is-primary" : ""}" style="flex:1;min-height:32px;font-size:12px;" data-action="st-var-repair-mode" data-mode="submit" ${busy ? "disabled" : ""}>JSON 高级</button>
        </div>
        ${mode === "manual" ? manualHTML : mode === "block" ? blockHTML : submitHTML}
        ${payload?.error ? `<div class="m-perm-notice" role="alert" data-st-var-repair-error style="margin-top:8px;"><span>${esc(payload.error)}</span></div>` : ""}
        <div style="display:flex;gap:10px;margin-top:10px;">
          <button type="button" class="m-btn-secondary" style="flex:1;" data-action="close-sheet" ${busy ? "disabled" : ""}>取消</button>
          <button type="button" class="m-btn-primary" style="flex:1.4;" data-action="submit-st-var-repair" ${busy ? "disabled" : ""}>${busy ? "提交中…" : "确认修改"}</button>
        </div>
      `;
    } else if (type === "guided-regen") {
      const floor = Number(payload?.floor || 1);
      contentHTML = `
        <div class="m-field">
          <label class="m-label" for="m-guided-regen-input">第 #${floor} 层修改意见（支持多行）</label>
          <textarea id="m-guided-regen-input" class="m-textarea" rows="4" style="min-height: 112px;" placeholder="例如：放慢节奏、多写一点环境细节、人物语气更克制……"></textarea>
        </div>
        <div style="display: flex; gap: 10px; margin-top: 8px;">
          <button type="button" class="m-btn-secondary" style="flex: 1;" data-action="close-sheet">取消</button>
          <button type="button" class="m-btn-primary" style="flex: 1.4;" data-action="confirm-guided-regen" data-msg-id="${esc(payload?.msgId || "")}">确认重写</button>
        </div>
      `;
    } else if (type === "edit-msg") {
      const card = getCard(state.activeCardId);
      const msg = (card.messages || []).find((m) => m.id === payload.msgId);
      const edit = host?.atEditor?.current;
      if (payload.atEdit && edit?.messageId === payload.msgId && msg) {
        const form = atEditForm(edit);
        contentHTML = `
          <div class="m-field"><label class="m-label" for="m-edit-msg-body">第 #${msg.floor || 1} 层原文</label>
            <textarea id="m-edit-msg-body" class="m-textarea" style="min-height: 160px;" ${form.readOnly ? 'readonly' : ''}>${esc(edit.text)}</textarea></div>
          <p class="m-perm-notice" role="status">${esc(form.hint)}</p>
          <div style="display: flex; gap: 10px">
            <button type="button" class="m-btn-secondary" data-action="close-sheet">取消</button>
            <button type="button" class="m-btn-primary" style="flex: 1" data-action="save-msg-edit" data-msg-id="${esc(msg.id)}">${form.label}</button>
          </div>`;
      } else if (payload.atEdit) {
        contentHTML = '<p role="status">原楼已变化，请返回当前存档重新选择。</p>';
      } else if (msg) {
        contentHTML = `
          <div class="m-field"><label class="m-label">第 #${msg.floor || 1} 层正文内容</label><textarea id="m-edit-msg-body" class="m-textarea" style="min-height: 160px;">${esc((msg.paragraphs || []).join("\n\n"))}</textarea></div>
          <div style="font-size: 11.5px; color: var(--text-muted); line-height: 1.45;">此修改仅保留在本次阅读中，暂不写入存档。</div>
          <button type="button" class="m-btn-primary" style="width: 100%;" data-action="save-msg-edit" data-msg-id="${esc(msg.id)}">保存修改</button>
        `;
      }
    } else if (type === "card-scripts") {
      const card = getCard(state.activeCardId);
      const scripts = card.thScripts || [];
      contentHTML = scripts.length ? `
        <div class="m-card-group">
          ${scripts.map((sc) => `
            <div class="m-cell" style="flex-direction: column; align-items: stretch; gap: 8px;">
              <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px;">
                <div class="m-cell-main"><span class="m-cell-title">${esc(sc.name)}</span><span class="m-cell-sub">${esc(sc.desc || "")}</span></div>
                <button type="button" class="m-switch ${sc.enabled ? "is-on" : ""}" data-action="play-toggle-card-script" data-sc-id="${esc(sc.id)}" aria-label="开关脚本"></button>
              </div>
              ${sc.enabled && sc.buttons && sc.buttons.length ? `
                <div style="display: flex; gap: 6px; flex-wrap: wrap;">
                  ${sc.buttons.filter((b) => b.visible).map((b) => `<button type="button" class="m-pill-btn is-accent" style="min-height: 28px; font-size: 12px;" data-action="play-run-script-btn" data-btn-name="${esc(b.name)}">${esc(b.name)}</button>`).join("")}
                </div>
              ` : ""}
            </div>
          `).join("")}
        </div>
      ` : `<div class="m-card-group"><div class="m-cell"><span class="m-cell-sub">当前角色卡未挂载交互脚本</span></div></div>`;
    } else if (type === "pick-cover") {
      const c = getCard(payload.cardId);
      const gallery = [
        ENGINE_DEFAULT_COVERS.st,
        ENGINE_DEFAULT_COVERS["agent-tavern"],
        ENGINE_DEFAULT_COVERS.coop,
        brandAsset("assets/card-st-clockmaker.png"),
        brandAsset("assets/card-st-library.png"),
        brandAsset("assets/card-share-train.png"),
        brandAsset("assets/card-share-alchemist.png"),
        brandAsset("assets/card-at-opera.png"),
        brandAsset("assets/card-at-cybertea.png")
      ];
      contentHTML = `
        <button type="button" class="m-btn-primary" style="width: 100%;" data-action="trigger-local-cover" data-card-id="${esc(c.id)}">从相册选择本地图片</button>
        <div class="m-group-title" style="margin-top: 2px;">内置精选封面</div>
        <div class="m-cover-gallery">
          ${gallery.map((src) => `
            <button type="button" class="m-cover-pick-tile ${c.cover === src ? "is-selected" : ""}" data-action="apply-card-cover" data-card-id="${esc(c.id)}" data-src="${esc(src)}">
              <img src="${esc(src)}" alt="候选封面">
            </button>
          `).join("")}
        </div>
      `;
    } else if (type === "gen-cover") {
      const c = getCard(payload.cardId);
      contentHTML = `
        <div class="m-field"><label class="m-label">画面关键词提示词</label><textarea id="m-gen-cover-prompt" class="m-textarea" style="min-height: 84px;">${esc(`${c.title}，电影感厚涂光影，3:4 竖版精绘封面`)}</textarea></div>
        <button type="button" class="m-btn-primary" style="width: 100%;" data-action="run-gen-cover" data-card-id="${esc(c.id)}">立即生成并应用封面</button>
      `;
    } else if (type === "new-save-greeting") {
      const c = getCard(payload.cardId);
      const greetings = newSaveLabels(c);
      const anchors = Array.isArray(c.lwAnchors) ? c.lwAnchors : [];
      const selectedAnchorId = payload.anchorId || "";
      const selectedAnchor = anchors.find((a) => a.anchorId === selectedAnchorId) || null;
      const selectedActorId = payload.actorId || null;
      const selectedActor = selectedAnchor && selectedActorId
        ? (selectedAnchor.roles || []).find((r) => r.actorId === selectedActorId) || null
        : null;
      contentHTML = `
        ${anchors.length > 0 ? `
          <div class="m-group-title">时间锚点与扮演身份</div>
          <div class="m-card-group m-anchor-group" data-m-lw-anchor-picker>
            <div class="m-anchor-pills">
              <button type="button" class="m-anchor-pill ${!selectedAnchor ? "is-selected" : ""}" data-action="select-m-lw-anchor" data-anchor-id="">标准开局</button>
              ${anchors.map((a) => {
                const clk = formatAnchorClock(a.openingMinuteOfDay);
                const active = selectedAnchor?.anchorId === a.anchorId;
                return `<button type="button" class="m-anchor-pill ${active ? "is-selected" : ""}" data-action="select-m-lw-anchor" data-anchor-id="${esc(a.anchorId)}">${esc([clk, a.label || a.anchorId].filter(Boolean).join(" · "))}</button>`;
              }).join("")}
            </div>
            ${selectedAnchor ? `
              <div class="m-anchor-roles">
                <span class="m-anchor-roles-label">选择扮演身份</span>
                <div class="m-anchor-pills">
                  <button type="button" class="m-anchor-pill ${!selectedActorId ? "is-selected" : ""}" data-action="select-m-lw-anchor-actor" data-actor-id="">外来者</button>
                  ${(selectedAnchor.roles || []).map((r) => `
                    <button type="button" class="m-anchor-pill ${selectedActorId === r.actorId ? "is-selected" : ""}" data-action="select-m-lw-anchor-actor" data-actor-id="${esc(r.actorId)}">扮演 ${esc(r.name || r.actorId)}</button>
                  `).join("")}
                </div>
                <p class="m-anchor-hint">将按该时点物化独立活世界底本，单档锁定身份并严格隔离他人私密。</p>
                <button type="button" class="m-btn-primary" style="width: 100%;" data-action="create-save-from-anchor" data-card-id="${esc(c.id)}" data-anchor-id="${esc(selectedAnchor.anchorId)}" data-actor-id="${esc(selectedActorId || "")}">
                  以「${esc([formatAnchorClock(selectedAnchor.openingMinuteOfDay), selectedAnchor.label || selectedAnchor.anchorId].filter(Boolean).join(" "))} · ${esc(selectedActor ? `扮演 ${selectedActor.name}` : "外来者")}」开新档
                </button>
              </div>
            ` : ""}
          </div>
        ` : ""}
        ${!selectedAnchor ? `
          ${c.protocol === 'lw-work/v1' ? `<div class="m-group-title">本档世界规则</div><div class="m-card-group">
            ${lwRuleChoices.map(({ id, label, hint }) => `<label class="m-cell">
              <span class="m-cell-main"><span class="m-cell-title">${label}</span><span class="m-cell-sub">${hint}</span></span>
              <input type="radio" name="lw-rules" value="${id}" ${id === 'living' ? 'checked' : ''}>
            </label>`).join('')}</div><div class="m-group-title">选择开局</div>` : ''}
          <div class="m-card-group">
            ${!greetings.length ? `
              <button type="button" class="m-cell" data-action="create-save-from-greeting" data-card-id="${esc(c.id)}">
                <span class="m-cell-main"><span class="m-cell-title">开启新档</span>
                  <span class="m-cell-sub">${c.newSaveOpenings?.length === 0 ? '没有预设开场白' : '按作品默认设置开始'}</span>
                </span>
              </button>
            ` : greetings.map((g, idx) => `
              <button type="button" class="m-cell" data-action="create-save-from-greeting" data-card-id="${esc(c.id)}" data-idx="${idx}">
                <div class="m-cell-main">
                  <span class="m-cell-title" style="font-size: 13.5px;">${esc(g)}</span>
                  ${c.newSaveOpenings !== undefined ? '' : `<span class="m-cell-sub">${idx === 0 ? "默认主开场白" : `备选开场白 #${idx + 1}`}</span>`}
                </div>
                <span class="m-tag m-tag--accent">开启新档</span>
              </button>
            `).join("")}
          </div>
        ` : ""}
      `;
    } else if (type === "rename-save") {
      contentHTML = `
        <div class="m-field"><label class="m-label" for="m-rename-save-input">${payload.branchId ? "分支名称" : "存档名称"}</label><input id="m-rename-save-input" class="m-text-input" value="${esc(payload.currentName || "")}"></div>
        <button type="button" class="m-btn-primary" style="width: 100%;" data-action="confirm-rename-save" data-card-id="${esc(payload.cardId)}" data-save-id="${esc(payload.saveId || "")}" data-branch-id="${esc(payload.branchId || "")}">保存名称</button>
      `;
    } else if (type === "context-detail") {
      const snap = state.contextInsightSnapshot || {};
      const sess = snap.session || null;
      const timeline = Array.isArray(sess?.timeline) ? sess.timeline : [];
      const last = sess?.latest || sess?.lastTurn || timeline.at(-1) || null;
      const hasSessionTotals = Boolean(sess?.totals);
      const totals = sess?.totals || (timeline.length ? (() => {
        let cachedSum = 0;
        let cacheReportedCalls = 0;
        let cacheMeasuredPromptTokens = 0;
        let promptTokens = 0;
        let completionTokens = 0;
        for (const row of timeline) {
          const pTok = Number(row?.promptTokens || 0);
          promptTokens += pTok;
          completionTokens += Number(row?.completionTokens || 0);
          if (typeof row?.cachedTokens === "number" && Number.isFinite(row.cachedTokens)) {
            cachedSum += row.cachedTokens;
            cacheReportedCalls += 1;
            cacheMeasuredPromptTokens += pTok;
          }
        }
        return {
          turnCount: timeline.length,
          promptTokens,
          cachedTokens: cacheReportedCalls > 0 ? cachedSum : null,
          cacheReportedCalls,
          cacheMeasuredPromptTokens: cacheReportedCalls > 0 ? cacheMeasuredPromptTokens : 0,
          cacheHitRate: cacheReportedCalls > 0 && cacheMeasuredPromptTokens > 0 ? cachedSum / cacheMeasuredPromptTokens : null,
          completionTokens
        };
      })() : null);
      const seven = snap.sevenDay?.totals || null;
      const usedTokens = Number(last?.promptTokens || 0);
      const windowTokens = Number(last?.contextWindow || 0);
      const hasReal = Boolean(last && (usedTokens > 0 || Number(totals?.turnCount || 0) > 0));
      const pct = hasReal && windowTokens > 0 ? Math.min(100, Math.max(0, Math.round((usedTokens / windowTokens) * 100))) : 0;
      const fmtK = (n) => n >= 1000 ? `${(n / 1000).toFixed(1)}K` : String(Math.round(n || 0));
      const turnCache = formatSessionTurnCache(last);
      const cachePct = hasReal ? turnCache.rateText : "—";
      const totalsForCache = totals && totals.cacheReportedCalls !== undefined && totals.cacheHitRate === undefined
        ? {
            ...totals,
            cacheHitRate: totals.cacheHitRatio !== undefined
              ? totals.cacheHitRatio
              : (Number(totals.cacheReportedCalls) > 0 && typeof (totals.totalCachedTokens ?? totals.cachedTokens) === "number" && Number(totals.cacheMeasuredPromptTokens ?? totals.totalPromptTokens ?? totals.promptTokens) > 0
                  ? Number(totals.totalCachedTokens ?? totals.cachedTokens) / Number(totals.cacheMeasuredPromptTokens ?? totals.totalPromptTokens ?? totals.promptTokens)
                  : null)
          }
        : totals;
      const totalsCache = formatSessionTotalsCache(totalsForCache, timeline);
      const totalsReportedCalls = Number(totals?.cacheReportedCalls ?? totalsCache?.reportedCalls ?? 0);
      const totalsTurnCount = Number(totals?.turnCount ?? timeline.length ?? 0);
      const totalsPromptTokens = Number(totals?.totalPromptTokens ?? totals?.promptTokens ?? 0);
      const isPartialTotals = totalsCache.reported && totalsReportedCalls > 0 && totalsTurnCount > totalsReportedCalls;
      const totalsCachedText = totalsCache.reported
        ? `${fmtK(totalsCache.cachedTokens || 0)}${isPartialTotals ? `（已报 ${totalsReportedCalls}/${totalsTurnCount} 笔）` : ""}`
        : (!hasSessionTotals && timeline.length > 0 ? `最近 ${timeline.length} 笔未报告` : totalsCache.cachedTokensText);
      const r = 24;
      const circ = 2 * Math.PI * r;
      const offset = circ * (1 - pct / 100);
      const isWarn = hasReal && pct >= (state.dshContextWarnPct || 80);
      const sevenPrompt = Number(seven?.totalPromptTokens ?? seven?.promptTokens ?? 0);
      const sevenCompletion = Number(seven?.totalCompletionTokens ?? seven?.completionTokens ?? 0);
      const bd = last?.breakdown || sess?.breakdown || null;
      const modColors = { system: "#6366f1", constant: "#10b981", triggered: "#f59e0b", memory: "#8b5cf6", history: "#3b82f6", state: "#ec4899", tools: "#64748b", unknown: "#94a3b8" };
      const bdModules = Array.isArray(bd?.modules) ? bd.modules.filter((m) => Number(m?.tokens || 0) > 0) : [];
      const bdBasisLabel = bd?.basis === "segments" ? "精确分段" : bd?.basis === "unattributed" ? "无法拆分来源" : "估算分布";
      const bdTop5 = Array.isArray(bd?.top5) ? bd.top5.slice(0, 5) : [];
      const totalModTokens = bdModules.reduce((acc, m) => acc + Math.max(0, Number(m?.tokens || 0)), 0) || 1;
      const maxModTokens = Math.max(1, ...bdModules.map((m) => Number(m?.tokens || 0)));
      contentHTML = `
        <div class="m-ctx-summary-card">
          <svg class="m-ctx-ring-svg" viewBox="0 0 60 60" aria-hidden="true">
            <circle cx="30" cy="30" r="${r}" fill="none" stroke="var(--border-strong)" stroke-width="5"></circle>
            <circle cx="30" cy="30" r="${r}" fill="none" stroke="${isWarn ? "var(--danger)" : "var(--accent)"}" stroke-width="5" stroke-dasharray="${circ.toFixed(1)}" stroke-dashoffset="${offset.toFixed(1)}" stroke-linecap="round"></circle>
          </svg>
          <div style="flex: 1 1 0; min-width: 0; display: flex; flex-direction: column; gap: 4px;">
            <strong style="font-size: 15.5px; line-height: 1.3;">${hasReal ? `上下文占用 ${pct}%` : "暂无真实调用记录"}</strong>
            <span style="font-size: 12.5px; color: var(--text-secondary); line-height: 1.45;">${hasReal ? `${fmtK(usedTokens)} / ${windowTokens > 0 ? fmtK(windowTokens) : "未知窗口"} · 预警线 ${state.dshContextWarnPct}%` : "完成一轮真实模型调用后展示实时统计"}</span>
            <span style="font-size: 12px; color: var(--moss); font-weight: 600;">Prompt 缓存命中率 ${cachePct}</span>
          </div>
        </div>
        <div class="m-card-group">
          <div class="m-cell"><span class="m-cell-sub">${hasSessionTotals ? "本会话累计笔数" : "最近调用统计"}</span><strong style="font-size: 13px;">${hasSessionTotals ? `${totalsTurnCount} 笔` : `${timeline.length} 笔（仅最近记录）`}</strong></div>
          <div class="m-cell"><span class="m-cell-sub">${hasSessionTotals ? "本会话累计输入 / 缓存命中" : `最近 ${timeline.length} 笔输入 / 缓存命中`}</span><strong style="font-size: 13px;">${fmtK(totalsPromptTokens)} / ${totalsCachedText}</strong></div>
          <div class="m-cell"><span class="m-cell-sub">近 7 天总计输入 / 输出</span><strong style="font-size: 13px;">${fmtK(sevenPrompt)} / ${fmtK(sevenCompletion)}</strong></div>
        </div>
        ${bdModules.length ? `
          <div class="m-card-group" style="padding: 12px; display: flex; flex-direction: column; gap: 8px;">
            <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px;">
              <strong style="font-size: 12.5px;">最近一轮输入分项构成</strong>
              <span class="m-tag">${bdBasisLabel}</span>
            </div>
            <div class="m-ctx-mod-stacked-bar" aria-label="输入分项构成比例条">
              ${bdModules.map((m) => {
                const w = Math.max(2, Math.round((Number(m.tokens || 0) / totalModTokens) * 100));
                const color = modColors[m.id || m.key] || "#64748b";
                return `<span style="width:${w}%;background:${color};"></span>`;
              }).join("")}
            </div>
            <div class="m-ctx-mod-list">
              ${bdModules.map((m) => {
                const sharePct = Math.round(Number(m.share ?? m.ratio ?? 0) * 100);
                const barW = Math.max(4, Math.round((Number(m.tokens || 0) / maxModTokens) * 100));
                const color = modColors[m.id || m.key] || "#64748b";
                return `
                  <div class="m-ctx-mod-row">
                    <div class="m-ctx-mod-head">
                      <span style="display:inline-flex;align-items:center;gap:6px;"><span style="width:7px;height:7px;border-radius:999px;background:${color};flex:none;"></span>${esc(m.label || m.id || m.key)}</span>
                      <strong>${fmtK(m.tokens)} · ${sharePct}%</strong>
                    </div>
                    <div class="m-ctx-mod-track"><div class="m-ctx-mod-fill" style="width:${barW}%;background:${color};"></div></div>
                  </div>
                `;
              }).join("")}
            </div>
            ${bdTop5.length ? `
              <div style="padding-top: 6px; border-top: 1px solid var(--hairline); display: flex; flex-direction: column; gap: 4px;">
                <span style="font-size: 11.5px; color: var(--text-muted);">占用前 ${bdTop5.length} 项</span>
                ${bdTop5.map((t) => `<div style="display:flex;justify-content:space-between;gap:8px;font-size:11.5px;"><span style="color:var(--text-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(t.label || t.group)}</span><strong style="flex:none;">${fmtK(t.tokens)}</strong></div>`).join("")}
              </div>
            ` : ""}
          </div>
        ` : ""}
        ${(isWarn || sess?.shouldSuggestCompact) ? `<button type="button" class="m-btn-primary" style="width: 100%;" data-action="context-quick-compact">整理并压缩当前上下文</button>` : ""}
        <button type="button" class="m-btn-secondary" style="width: 100%;" data-action="jump-context-plugin">前往上下文监控插件配置</button>
      `;
    } else if (type === "play-guide") {
      const card = getCard(state.activeCardId);
      const guides = Array.isArray(card?.sessionGuides) ? card.sessionGuides : [];
      const scopeLabels = { all: "全部", narrative: "正文", settlement: "结算", options: "选项" };
      contentHTML = `
        <span style="font-size: 12px; color: var(--text-muted); line-height: 1.5;">随时写下节奏、文风或细节要求（下轮生效，无需重开存档）。</span>
        ${guides.length ? `
          <div class="m-card-group">
            ${guides.map((g, idx) => `
              <div class="m-cell">
                <button type="button" class="m-cell-main" style="text-align: left; background: none; border: 0; padding: 0; color: inherit;" data-action="play-guide-toggle" data-idx="${idx}">
                  <span class="m-cell-title" style="${g.enabled === false ? "opacity: 0.45; text-decoration: line-through;" : ""}">${esc(g.text)}</span>
                  <span class="m-cell-sub">作用范围：${esc(scopeLabels[g.scope] || "全部")} · ${g.enabled === false ? "已暂停" : "生效中"}</span>
                </button>
                <button type="button" class="m-pill-btn" style="color: var(--danger);" data-action="play-guide-del" data-idx="${idx}">删除</button>
              </div>
            `).join("")}
          </div>
        ` : `<p class="m-empty-inline-hint">暂未添加本局动态小纸条</p>`}
        <div class="m-field"><label class="m-label">新增指导意见</label><input id="m-play-guide-input" class="m-text-input" placeholder="例如：接下来几轮慢一点写日常、少写心理说教"></div>
        <div class="m-grid-2">
          <select id="m-play-guide-scope" class="m-select"><option value="all">作用于全部</option><option value="narrative">仅正文</option><option value="settlement">仅结算</option><option value="options">仅选项</option></select>
          <button type="button" class="m-btn-primary" data-action="play-guide-add">添加并保存</button>
        </div>
      `;
    } else if (type === "msg-actions") {
      const card = getCard(state.activeCardId);
      const msg = (card.messages || []).find((m) => m.id === payload.msgId);
      if (msg) {
        const isUser = msg.role === "user";
        const play = state.host?.snapshots?.[card.id];
        const isLastAi = !isUser && (card.runtimeId === 'agent-tavern' && play?.messageMutation
          ? settlementTurnId(play) : card.messages.at(-1)?.id) === msg.id;
        const canInspectReq = Boolean(state.host?.requestInspector && !state.host.trial && play?.memoryScope);
        const canInspectTurnState = canInspectTurnStateChanges(card, play, msg);
        const hasFailedSettlement = isLastAi && !state.host?.atStageReview?.notice(play) && atSettlementIssue(play)?.turnId === msg.id;
        const hasFailedChronicler = Boolean(isLastAi && (card.systemId === "coop" || card.protocol === "lw-work/v1") && (card.lwChronicler?.status === 'failed' || play?.lwChronicler?.status === 'failed'));
        const mediaAttrs = `data-media-card-id="${esc(card.id)}" data-media-session-id="${esc(card.sessionId || "")}" data-media-branch-id="${esc(card.branchId || "")}" data-media-rev="${esc(String(card.sessionRevision ?? 0))}" data-media-fp="${esc(computeMessageFloorFingerprint(msg))}"`;
        const liveTtsScope = msg.ttsAudioScope || "full";
        const defaultSpeakScope = state.tts?.dialogueOnly ? "dialogue-inner" : "full";
        const normalEffectiveScope = msg.ttsNormalAudioScope || defaultSpeakScope;
        const hasFullAudio = Boolean((msg.ttsAudioUrl && liveTtsScope === "full") || findMatchingAudioAttachment(msg.mediaAttachments, "full"));
        const hasDialogueAudio = Boolean((msg.ttsAudioUrl && liveTtsScope === "dialogue-inner") || findMatchingAudioAttachment(msg.mediaAttachments, "dialogue-inner"));
        const imgOn = isGlobalPluginOn("image");
        const ttsOn = isGlobalPluginOn("tts");
        contentHTML = `
          <div class="m-card-group">
            ${!isUser ? `
              <button type="button" class="m-cell" data-action="msg-op" data-op="translate" data-msg-id="${esc(msg.id)}"><span class="m-cell-title">${msg.translationText ? "收起本楼译文" : "翻译本楼"}</span></button>
              ${(imgOn || msg.generatedImg || msg._hiddenGeneratedImg) ? `
                <button type="button" class="m-cell" data-action="msg-op" data-op="image" data-msg-id="${esc(msg.id)}" ${mediaAttrs}><span class="m-cell-title">${msg.generatedImg ? "收起本楼配图" : msg._hiddenGeneratedImg ? "展开本楼配图" : "为本楼生图"}</span></button>
              ` : ""}
              ${imgOn ? `
                <button type="button" class="m-cell" data-action="open-msg-image-opts" data-msg-id="${esc(msg.id)}" ${mediaAttrs}><span class="m-cell-title">配图参数与多张生成…</span></button>
              ` : ""}
              ${(ttsOn || msg.ttsPlaying || hasFullAudio) ? `
                <button type="button" class="m-cell" data-action="msg-op" data-op="tts" data-msg-id="${esc(msg.id)}" ${mediaAttrs}><span class="m-cell-title">${msg.ttsPlaying && liveTtsScope === normalEffectiveScope ? "停止朗读" : "朗读本楼"}</span></button>
              ` : ""}
              ${(ttsOn && hasFullAudio) ? `
                <button type="button" class="m-cell" data-action="msg-op" data-op="tts-regen" data-msg-id="${esc(msg.id)}" ${mediaAttrs}><span class="m-cell-title">重新生成全文语音</span></button>
              ` : ""}
              ${(ttsOn || hasDialogueAudio) ? `
                <button type="button" class="m-cell" data-action="msg-op" data-op="tts-dialogue" data-msg-id="${esc(msg.id)}" ${mediaAttrs}><span class="m-cell-title">${msg.ttsPlaying && liveTtsScope === "dialogue-inner" ? "停止朗读" : "只读对白与心里话"}</span></button>
              ` : ""}
              ${(ttsOn && hasDialogueAudio) ? `
                <button type="button" class="m-cell" data-action="msg-op" data-op="tts-dialogue-regen" data-msg-id="${esc(msg.id)}" ${mediaAttrs}><span class="m-cell-title">重新生成对白与心里话语音</span></button>
              ` : ""}
            ` : ""}
            <button type="button" class="m-cell" data-action="play-msg-to-workshop" data-msg-id="${esc(msg.id)}" data-floor="${msg.floor || 1}"><span class="m-cell-title">带本楼去工坊</span><span class="m-cell-sub">预填 #${msg.floor || 1} 楼摘录</span></button>
            ${canInspectReq ? `<button type="button" class="m-cell" data-action="inspect-play-requests" data-msg-id="${esc(msg.id)}"><span class="m-cell-title">查看发给 AI 的内容</span><span class="m-cell-sub">检查本楼发送的消息与用量</span></button>` : ""}
            ${canInspectTurnState ? `<button type="button" class="m-cell" data-action="inspect-turn-state-changes" data-msg-id="${esc(msg.id)}"><span class="m-cell-title">查看本楼变化</span><span class="m-cell-sub">只读查看本楼公开状态净变化</span></button>` : ""}
            ${hasFailedSettlement ? `<button type="button" class="m-cell" data-action="msg-op" data-op="retry-settlement" data-msg-id="${esc(msg.id)}"><span class="m-cell-title">${card.settlement.stateCommitted ? '补写记忆' : '仅重算状态（保留正文）'}</span></button>` : ""}
            ${hasFailedChronicler ? `<button type="button" class="m-cell" data-action="msg-op" data-op="retry-chronicler" data-msg-id="${esc(msg.id)}"><span class="m-cell-title">重跑本轮场记</span></button>` : ""}
          </div>
        `;
      }
    } else if (type === "msg-media-image-opts") {
      const msgId = payload?.msgId || "";
      const rawPlugins = Array.isArray(state.localPluginsList) ? state.localPluginsList : [];
      const seenPluginIds = new Set();
      const promptPlugins = rawPlugins.filter((p) => {
        if (!p || typeof p.id !== "string") return false;
        const pid = p.id.trim();
        if (!pid || seenPluginIds.has(pid)) return false;
        const enabled = p.status === "enabled" || p.enabled === true;
        const caps = Array.isArray(p.capabilities)
          ? p.capabilities
          : Array.isArray(p.manifest?.capabilities)
            ? p.manifest.capabilities
            : [];
        if (!enabled || !caps.includes("image.prompt")) return false;
        seenPluginIds.add(pid);
        return true;
      });
      const candidatePluginId = String(payload?.imagePromptPluginId ?? state.selectedImagePromptPluginId ?? "").trim();
      const selectedPromptPluginId = promptPlugins.some((p) => p.id.trim() === candidatePluginId) ? candidatePluginId : "";
      const defaultPromptLabel = state.imgPromptWriter === true
        ? "默认（提示词辅助模型生成，沿用 5 种辅助画风，不走插件）"
        : "默认（直接按本楼正文配图，当前未开启提示词辅助模型）";
      contentHTML = `
        <div class="m-field"><label class="m-label" for="m-img-opt-count">生成数量</label>
          <select id="m-img-opt-count" class="m-select">
            ${TURN_IMAGE_COUNTS.map((n) => `<option value="${n}">${n} 张</option>`).join("")}
          </select>
        </div>
        <div class="m-field"><label class="m-label" for="m-img-opt-res">分辨率</label>
          <select id="m-img-opt-res" class="m-select">
            <option value="">通道默认</option>
            ${TURN_IMAGE_RESOLUTIONS.map((r) => `<option value="${r}">${r}</option>`).join("")}
          </select>
        </div>
        <div class="m-field"><label class="m-label" for="m-img-opt-ratio">画幅比例</label>
          <select id="m-img-opt-ratio" class="m-select">
            <option value="">通道默认</option>
            ${TURN_IMAGE_ASPECT_RATIOS.map((r) => `<option value="${r}">${r}</option>`).join("")}
          </select>
        </div>
        <div class="m-field"><label class="m-label" for="m-img-opt-prompt-plugin">提示词插件（可选，优先于默认路径与辅助画风）</label>
          <select id="m-img-opt-prompt-plugin" class="m-select">
            <option value="" ${selectedPromptPluginId === "" ? "selected" : ""}>${esc(defaultPromptLabel)}</option>
            ${promptPlugins.map((p) => {
              const pid = p.id.trim();
              const label = String(p.name || p.manifest?.name || pid);
              return `<option value="${esc(pid)}" ${selectedPromptPluginId === pid ? "selected" : ""}>${esc(label)}</option>`;
            }).join("")}
          </select>
        </div>
        <div class="m-grid-2" style="margin-top: 8px;">
          <button type="button" class="m-btn-secondary" data-action="close-sheet">取消</button>
          <button type="button" class="m-btn-primary" data-action="submit-msg-image-opts" data-msg-id="${esc(msgId)}">生成配图</button>
        </div>
      `;
    } else if (type === "confirm-delete-msg") {
      const floor = Number(payload.floor) || 1;
      contentHTML = `
        <div style="font-size: 13.5px; color: var(--text-secondary); line-height: 1.55;">
          确认删除第 #${floor} 楼的消息吗？删除后无法恢复。
        </div>
        <div class="m-grid-2" style="margin-top: 6px;">
          <button type="button" class="m-btn-secondary" data-action="close-sheet">取消</button>
          <button type="button" class="m-btn-primary" style="background: var(--danger); border-color: var(--danger);" data-action="msg-op" data-op="delete" data-msg-id="${esc(payload.msgId)}">确认删除</button>
        </div>
      `;
    } else if (type === "save-actions") {
      const c = getCard(payload.cardId || state.activeCardId);
      const saves = ensureCardSaves(c);
      const sv = saves.find((s) => s.id === payload.saveId);
      const br = payload.branchId && sv ? (sv.branches || []).find((b) => b.id === payload.branchId) : null;
      if (sv) {
        const canDelete = br ? (sv.branches || []).length > 1 : saves.length > 1;
        contentHTML = `
          <div class="m-card-group">
            ${br ? `
              <button type="button" class="m-cell" data-action="open-rename-branch-sheet" data-card-id="${esc(c.id)}" data-save-id="${esc(sv.id)}" data-branch-id="${esc(br.id)}"><span class="m-cell-title">重命名分支</span></button>
              ${canDelete ? `<button type="button" class="m-cell" data-action="delete-save-branch" data-card-id="${esc(c.id)}" data-save-id="${esc(sv.id)}" data-branch-id="${esc(br.id)}"><span class="m-cell-title" style="color: var(--danger);">删除分支</span></button>` : `<div class="m-cell"><span class="m-cell-sub">这是最后一个分支，无法删除</span></div>`}
            ` : `
              <button type="button" class="m-cell" data-action="open-rename-save-sheet" data-card-id="${esc(c.id)}" data-save-id="${esc(sv.id)}"><span class="m-cell-title">重命名存档</span></button>
              ${canDelete ? `<button type="button" class="m-cell" data-action="delete-card-save" data-card-id="${esc(c.id)}" data-save-id="${esc(sv.id)}"><span class="m-cell-title" style="color: var(--danger);">删除存档</span></button>` : `<div class="m-cell"><span class="m-cell-sub">这是最后一个存档，无法删除</span></div>`}
            `}
          </div>
        `;
      }
    } else if (type === "lw-narration") {
      const c = getCard(payload.cardId || state.activeCardId);
      const cur = c.narrationMode || state.host?.snapshots?.[c.id]?.narrationMode || "";
      const modes = [
        { id: "limited", title: "严格限知", sub: "仅描写玩家角色视角可见、可听内容，不泄露他人私密内心。" },
        { id: "dramatic", title: "戏剧旁白", sub: "允许适度戏剧化心理与全景氛围描写，仍严守角色认知隔离。" },
        { id: "default", title: "跟随作品默认", sub: "清除当前存档覆写，恢复为当前作品的默认叙事视角。" }
      ];
      contentHTML = `
        <div class="m-card-group" data-lw-narration-options>
          ${modes.map((m) => `
            <button type="button" class="m-cell" data-action="lw-set-narration-mode" data-card-id="${esc(c.id)}" data-mode="${m.id}" style="${cur === m.id ? "background: color-mix(in srgb, var(--accent) 8%, var(--bg-elevated));" : ""}">
              <div class="m-cell-main"><span class="m-cell-title">${m.title}</span><span class="m-cell-sub">${m.sub}</span></div>
              ${cur === m.id ? `<span style="color: var(--accent); display: inline-flex;">${SVG.check}</span>` : ""}
            </button>
          `).join("")}
        </div>
        <p style="margin: 8px 4px 0; font-size: 12px; color: var(--text-muted); line-height: 1.5;">仅影响后续新楼，旧楼重写沿用原视角；分叉共享且冷开保留。</p>
      `;
    } else if (type === "lw-difficulty") {
      const c = getCard(payload.cardId || state.activeCardId);
      const cur = c.lwDifficultyMode || state.lwTrainerState?.difficultyMode || "hardcore";
      const tiers = [
        { id: "hardcore", title: "铁面硬核", sub: "资源和时间紧张，判断失误可能付出更大代价。" },
        { id: "relaxed", title: "平衡故事", sub: "合理尝试更容易发现机会。人物仍会拒绝，答应的代价仍要兑现。" },
        { id: "protagonist", title: "主角光环", sub: "倾向于给玩家留出逢凶化吉的机缘，同时保留基础硬账。" }
      ];
      contentHTML = `
        <div class="m-card-group">
          ${tiers.map((t) => `
            <button type="button" class="m-cell" data-action="lw-set-difficulty" data-card-id="${esc(c.id)}" data-mode="${t.id}" style="${cur === t.id ? "background: color-mix(in srgb, var(--accent) 8%, var(--bg-elevated));" : ""}">
              <div class="m-cell-main"><span class="m-cell-title">${t.title}</span><span class="m-cell-sub">${t.sub}</span></div>
              ${cur === t.id ? `<span style="color: var(--accent); display: inline-flex;">${SVG.check}</span>` : ""}
            </button>
          `).join("")}
        </div>
      `;
    } else if (type === "lw-trainer") {
      const c = getCard(payload.cardId || state.activeCardId);
      const tr = state.lwTrainerState || {};
      const logs = tr.audit?.recentLogs || [];
      const pending = tr.pendingDirectives || [];
      const snapLedgerMeta = state.host?.snapshots?.[c.id]?.lwFrame?.ledgerMeta || {};
      const declaredFields = (Array.isArray(tr.editableFields) && tr.editableFields.length
        ? tr.editableFields.map((f) => ({
            key: f.key,
            label: f.label || snapLedgerMeta[f.key]?.label || f.key,
            type: f.type || snapLedgerMeta[f.key]?.type || "number",
            value: f.currentValue ?? f.value
          }))
        : Object.entries(snapLedgerMeta).map(([key, meta]) => ({
            key,
            label: meta?.label || key,
            type: meta?.type || "number",
            value: state.host?.snapshots?.[c.id]?.lwFrame?.ledger?.[key]
          }))
      ).filter((item) => item && item.key);
      const firstField = declaredFields[0];
      const patchPlaceholder = firstField
        ? (firstField.type === "integer" || firstField.type === "number"
            ? `JSON 补丁，如 {"delta":{"${firstField.key}":1}}`
            : `JSON 补丁，如 {"set":{"${firstField.key}":""}}`)
        : "点击上方已声明字段自动生成合法 JSON 补丁";
      contentHTML = `
        <div class="m-card-group" style="padding: 11px; display: flex; flex-direction: column; gap: 8px;">
          <div style="display: flex; justify-content: space-between; align-items: center;">
            <strong style="font-size: 13px;">下回合命运干涉（待执行 ${pending.length} 条）</strong>
            <span class="m-tag">${tr.audit?.assisted ? "含辅助记录" : "纯净存档"}</span>
          </div>
          <select id="m-lw-trainer-tone" class="m-select">
            <option value="自然巧合">自然巧合</option>
            <option value="暗流涌动">暗流涌动</option>
            <option value="逢凶化吉">逢凶化吉</option>
          </select>
          <textarea id="m-lw-trainer-fate" class="m-textarea" style="min-height: 58px;" placeholder="例：雨夜茶摊恰好出现掌握旧钥匙线索的熟人……"></textarea>
          <button type="button" class="m-btn-primary" data-action="lw-trainer-queue-fate" data-card-id="${esc(c.id)}">排入下回合命运干涉</button>
        </div>
        <div class="m-card-group" style="padding: 11px; display: flex; flex-direction: column; gap: 8px;">
          <strong style="font-size: 13px;">硬账状态微调（可撤销审计）</strong>
          ${declaredFields.length ? `
            <div style="font-size: 11.5px; color: var(--text-secondary);">本作品声明的可微调字段（点击填入合法补丁）：</div>
            <div style="display: flex; flex-wrap: wrap; gap: 6px;">
              ${declaredFields.slice(0, 12).map((f) => `<button type="button" class="msg-act-pill" data-action="lw-trainer-pick-field" data-field-key="${esc(f.key)}" data-field-type="${esc(f.type)}">${esc(f.label)} (${esc(f.key)}${f.value !== undefined ? `: ${esc(String(f.value))}` : ""})</button>`).join("")}
            </div>
          ` : `<div style="font-size: 11.5px; color: var(--text-muted);">当前作品未声明可微调数值硬账，请优先使用上方「下回合命运干涉」。</div>`}
          <input id="m-lw-trainer-target" class="m-text-input" value="world" placeholder="目标对象（如 world 或角色 ID）">
          <textarea id="m-lw-trainer-patch" class="m-textarea" style="min-height: 58px;" placeholder='${esc(patchPlaceholder)}'></textarea>
          <input id="m-lw-trainer-reason" class="m-text-input" placeholder="调整备注（写入审计日志）">
          <button type="button" class="m-btn-secondary" data-action="lw-trainer-apply-patch" data-card-id="${esc(c.id)}">应用硬账微调</button>
        </div>
        ${logs.length ? `
          <div class="m-group-title">最近审计日志（支持撤销）</div>
          <div class="m-card-group">
            ${logs.slice(0, 6).map((lg) => `
              <div class="m-cell">
                <div class="m-cell-main"><span class="m-cell-title">${esc(lg.reason || lg.kind || lg.auditId)}</span><span class="m-cell-sub">${esc(lg.createdAt || "")}</span></div>
                ${lg.undone ? `<span class="m-tag">已撤销</span>` : `<button type="button" class="msg-act-pill" data-action="lw-trainer-undo-audit" data-card-id="${esc(c.id)}" data-audit-id="${esc(lg.auditId || lg.id)}">撤销</button>`}
              </div>
            `).join("")}
          </div>
        ` : ""}
      `;
    } else if (type === "story-book") {
      const sb = state.storyBook || { tier: 1, format: "epub", title: getCard(payload.cardId || state.activeCardId)?.title || "未命名互动小说", author: "互动共创", preview: null };
      const prev = sb.preview || {};
      const tiers = [
        { id: 1, label: "原味直出（免费）", sub: "自动剔除系统代码、状态栏与思考过程，按章节排版" },
        { id: 2, label: "AI 润色 + 人物志", sub: "调用模型润色文笔，并附带世界观设定与人物小传" },
        { id: 3, label: "典藏总编 + 续作设定", sub: "含文笔润色、人物志、时间线伏笔核查与续作世界书" }
      ];
      const formats = [["epub", "EPUB 3.0"], ["md", "Markdown"], ["txt", "纯文本"]];
      contentHTML = `
        <div class="m-grid-2">
          <div class="m-field"><label class="m-label">书名</label><input id="m-sb-title" class="m-text-input" value="${esc(sb.title || "")}"></div>
          <div class="m-field"><label class="m-label">作者署名</label><input id="m-sb-author" class="m-text-input" value="${esc(sb.author || "")}"></div>
        </div>
        <div class="m-card-group" style="padding: 10px 12px; font-size: 12px; color: var(--text-secondary);">
          ${sb.busy && !sb.preview ? "正在统计章节与清洗净字数…" : `已识别 <strong style="color: var(--text-primary);">${Number(prev.chapterCount || 0)}</strong> 章 · 净正文约 <strong style="color: var(--text-primary);">${Number(prev.totalChars || 0).toLocaleString()}</strong> 字${sb.useBranchScope ? "（完整分支正文）" : ""}`}
        </div>
        ${sb.supportsSkipHidden && sb.useBranchScope ? `
          <div class="m-card-group" id="m-sb-skip-hidden-row">
            <button type="button" class="m-cell" data-action="sb-toggle-skip-hidden" role="switch" aria-checked="${Boolean(sb.skipHidden)}" ${sb.busy ? "disabled" : ""}>
              <div class="m-cell-main"><span class="m-cell-title">跳过已隐藏的楼层</span><span class="m-cell-sub">切换后立即重新预览，确保预览与导出一致</span></div>
              <span class="m-switch ${sb.skipHidden ? "is-on" : ""}"></span>
            </button>
          </div>
        ` : ""}
        <div class="m-group-title">成书档位（默认一档零消耗）</div>
        <div class="m-card-group">
          ${tiers.map((t) => `
            <button type="button" class="m-cell" data-action="sb-set-tier" data-tier="${t.id}" style="${sb.tier === t.id ? "background: color-mix(in srgb, var(--accent) 8%, var(--bg-elevated));" : ""}">
              <div class="m-cell-main"><span class="m-cell-title">${t.label}</span><span class="m-cell-sub">${t.sub}</span></div>
              ${sb.tier === t.id ? `<span style="color: var(--accent); display: inline-flex;">${SVG.check}</span>` : ""}
            </button>
          `).join("")}
        </div>
        <div class="m-group-title">输出格式</div>
        <div class="seg-bar" style="margin: 0; grid-template-columns: repeat(3, 1fr);">
          ${formats.map(([id, lbl]) => `<button type="button" class="seg-btn ${sb.format === id ? "is-active" : ""}" data-action="sb-set-format" data-format="${id}">${lbl}</button>`).join("")}
        </div>
        ${sb.error ? `<div class="m-pending-banner" style="color: var(--danger);">${esc(sb.error)}</div>` : ""}
        <button type="button" class="m-btn-primary" style="width: 100%;" data-action="sb-run-export" ${sb.busy ? "disabled" : ""}>${sb.busy ? "正在生成故事书…" : "生成并下载故事书"}</button>
      `;
    } else if (type === "card-upgrade") {
      const cu = state.cardUpgrade || { step: 1, target: "agent-tavern", useModel: false };
      const an = cu.analysis;
      const stepTabs = `
        <div class="seg-bar" style="margin: 0; grid-template-columns: repeat(3, 1fr);">
          <span class="seg-btn ${cu.step === 1 ? "is-active" : ""}">1. 体检</span>
          <span class="seg-btn ${cu.step === 2 ? "is-active" : ""}">2. 选路线</span>
          <span class="seg-btn ${cu.step === 3 ? "is-active" : ""}">3. 入库</span>
        </div>
      `;
      if (cu.step === 1) {
        contentHTML = `
          ${stepTabs}
          ${cu.busy || !an ? `<div class="m-card-group" style="padding: 16px; text-align: center; font-size: 12.5px; color: var(--text-muted);">${cu.error ? esc(cu.error) : "正在零消耗体检原卡结构…"}</div>` : `
            <div class="m-grid-2">
              <div class="m-stat-box"><span class="m-stat-val">${an.coreTokens}</span><span class="m-stat-lbl">核心 Token</span></div>
              <div class="m-stat-box"><span class="m-stat-val">${an.worldbookCount} 条</span><span class="m-stat-lbl">世界书</span></div>
            </div>
            <div class="m-card-group" style="padding: 11px; display: flex; flex-direction: column; gap: 6px; font-size: 12.5px;">
              <strong>体检发现（原卡只读不受影响）</strong>
              ${(an.findings || []).length ? an.findings.map((f) => `<span>· ${esc(f)}</span>`).join("") : `<span style="color: var(--text-muted);">未发现明显冗余，可直接选择升级路线。</span>`}
            </div>
            <button type="button" class="m-btn-primary" style="width: 100%;" data-action="cu-set-step" data-step="2">下一步：选择升级路线</button>
          `}
        `;
      } else if (cu.step === 2) {
        contentHTML = `
          ${stepTabs}
          <div class="m-card-group">
            <button type="button" class="m-cell" data-action="cu-set-target" data-target="agent-tavern" style="${cu.target === "agent-tavern" ? "background: color-mix(in srgb, var(--accent) 8%, var(--bg-elevated));" : ""}">
              <div class="m-cell-main"><span class="m-cell-title">升级为 AT 作品</span><span class="m-cell-sub">整理世界书与设定结构，适合大设定长线深聊</span></div>
              ${cu.target === "agent-tavern" ? `<span style="color: var(--accent); display: inline-flex;">${SVG.check}</span>` : ""}
            </button>
            <button type="button" class="m-cell" data-action="cu-set-target" data-target="living-world" style="${cu.target === "living-world" ? "background: color-mix(in srgb, var(--accent) 8%, var(--bg-elevated));" : ""}">
              <div class="m-cell-main"><span class="m-cell-title">转换为活世界作品（实验）</span><span class="m-cell-sub">自动提炼角色关系、开局场景与世界规则，并通过结构校验</span></div>
              ${cu.target === "living-world" ? `<span style="color: var(--accent); display: inline-flex;">${SVG.check}</span>` : ""}
            </button>
            <div class="m-cell" data-action="cu-toggle-model">
              <div class="m-cell-main"><span class="m-cell-title">使用模型深度整理（会消耗额度）</span><span class="m-cell-sub">关闭时直接免费本地快速转换</span></div>
              <span class="m-switch ${cu.useModel ? "is-on" : ""}"></span>
            </div>
          </div>
          <div class="m-grid-2">
            <button type="button" class="m-btn-secondary" data-action="cu-set-step" data-step="1">上一步</button>
            <button type="button" class="m-btn-primary" data-action="cu-generate-preview" ${cu.busy ? "disabled" : ""}>${cu.busy ? "生成中…" : "生成转换预览"}</button>
          </div>
        `;
      } else {
        const rep = cu.preview?.report || {};
        const isLw = cu.preview?.target === "living-world";
        contentHTML = `
          ${stepTabs}
          <div class="m-card-group" style="padding: 12px; display: flex; flex-direction: column; gap: 6px; font-size: 12.5px;">
            <strong>${isLw ? "活世界作品包就绪" : "AT 新版作品就绪"}</strong>
            ${isLw ? `<span>ID：${esc(rep.workId || "")} · 开局 ${rep.openingsCount || 0} 个 · 设定 ${rep.loreEntriesCount || 0} 条 · 规则 ${rep.ledgerFieldsCount || 0} 项 · 校验 ${rep.lintOk ? "通过 ✓" : "含警告"}</span>` : `<span>核心 Token：${rep.beforeCoreTokens || 0} → ${rep.afterCoreTokens || 0} · 去重 ${rep.droppedDuplicates || 0} 条 · 保留开场白 ${rep.preservedGreetings || 0} 条</span>`}
            ${cu.adopted ? `<span style="color: var(--moss); font-weight: 600;">✓ 已另存为新作品，原 ST 卡未改动</span>` : ""}
          </div>
          ${cu.reconcilePending && !cu.adopted ? `<div class="m-pending-banner">上次入库未收到回执，请先核对结果，切勿盲目重复创建。<button type="button" class="m-pill-btn is-accent" style="margin-top:6px;" data-action="cu-reconcile-adopt">核对入库结果</button></div>` : ""}
          ${cu.error ? `<div class="m-pending-banner" style="color: var(--danger);">${esc(cu.error)}</div>` : ""}
          <div class="m-grid-2">
            ${isLw ? `<button type="button" class="m-btn-secondary" data-action="cu-export-lw-json">下载作品包 (.json)</button>` : `<button type="button" class="m-btn-secondary" data-action="cu-set-step" data-step="2">重选路线</button>`}
            ${cu.adopted
              ? `<button type="button" class="m-btn-primary" data-action="cu-play-adopted">立即开玩</button>`
              : `<button type="button" class="m-btn-primary" data-action="cu-adopt-new" ${cu.busy ? "disabled" : ""}>采用为新作品</button>`}
          </div>
        `;
      }
    } else if (type === "personal-memory-create") {
      const defaultScope = payload.layer === "workshop" ? "workshop" : "play";
      const defaultCategory = PERSONAL_MEMORY_SCOPE_CATEGORIES[defaultScope][0].value;
      contentHTML = `
        <div class="m-field"><label class="m-label" for="m-pm-title">标题</label><input id="m-pm-title" class="m-text-input" placeholder="如：文风偏好 / 工坊默认世界书规则"></div>
        <div class="m-field"><label class="m-label" for="m-pm-scope">生效范围</label>
          <select id="m-pm-scope" class="m-select">
            <option value="play" ${defaultScope === "play" ? "selected" : ""}>玩家游玩（仅游玩与写作预设）</option>
            <option value="workshop" ${defaultScope === "workshop" ? "selected" : ""}>工坊创作（仅创作工坊助手）</option>
          </select>
          <div id="m-pm-scope-hint" style="font-size: 11.5px; color: var(--text-muted); margin-top: 4px; line-height: 1.4;">${esc(personalMemoryScopeHint(defaultScope))}</div>
        </div>
        <div class="m-field"><label class="m-label" for="m-pm-category">分类</label>
          <select id="m-pm-category" class="m-select">
            ${renderPersonalMemoryCategoryOptions(defaultScope, defaultCategory)}
          </select>
        </div>
        <div class="m-field"><label class="m-label" for="m-pm-content">内容</label><textarea id="m-pm-content" class="m-textarea" style="min-height: 96px;" placeholder="描述你的偏好与约定……"></textarea></div>
        <button type="button" class="m-btn-primary" style="width: 100%;" data-action="personal-memory-create">保存到个人记忆</button>
      `;
    } else if (type === "personal-memory-edit") {
      const pmId = String(payload.id || "");
      const curTitle = String(payload.title || "");
      const curText = String(payload.text || "");
      contentHTML = `
        <div class="m-field"><label class="m-label" for="m-pm-edit-title">标题</label><input id="m-pm-edit-title" class="m-text-input" value="${esc(curTitle)}" placeholder="简短概括这条偏好"></div>
        <div class="m-field"><label class="m-label" for="m-pm-edit-text">内容</label><textarea id="m-pm-edit-text" class="m-textarea" style="min-height: 112px;" placeholder="描述你的偏好与约定……">${esc(curText)}</textarea></div>
        <div class="m-grid-2">
          <button type="button" class="m-btn-secondary" data-action="close-sheet">取消</button>
          <button type="button" class="m-btn-primary" data-action="personal-memory-edit" data-id="${esc(pmId)}">保存修改</button>
        </div>
      `;
    } else if (type === "play-more" && state.host?.trial?.card.id === payload.cardId) {
      const trial = state.host.trial, grants = trial.permission?.grants;
      const play = state.host.snapshots[trial.card.id];
      contentHTML = typeof grants?.card_iframe !== 'boolean' ? '<div role="status">尚未确认本次试玩权限，暂时只显示文字。</div>' : `
        <div class="m-card-group">
          ${[['card_iframe', '卡内界面与操作'], ['network_fetch', '加载外部素材'], ['auto_send_message', '允许代发消息（会消耗额度）']].map(([cap, label]) => `
            <button type="button" class="m-cell" data-action="toggle-card-capability" data-card-id="${esc(trial.card.id)}" data-capability="${cap}" role="switch" aria-checked="${grants[cap] === true}" ${trial.changingGrant ? 'disabled' : ''}>
              <span class="m-cell-main"><span class="m-cell-title">${label}</span></span>
              <span class="m-switch ${grants[cap] === true ? 'is-on' : ''}"></span>
            </button>`).join('')}
          ${grants.card_iframe ? templateDisplayControl(trial.card.id, play, trial.changingGrant) : ''}
        </div>`;
    } else if (type === "play-more") {
      const c = getCard(payload.cardId || state.activeCardId);
      const safety = getCardSafety(c.id);
      const panelShell = qs("#m-story-scroll .rph-author-panel-shell");
      const playSnap = state.host?.snapshots?.[c.id];
      const canPreset = !state.host?.trial && (canChooseWritingPreset(state.host?.writingRuntimeIds, playSnap) || (state.host?.engine?.lwPresets && playSnap?.protocol === 'lw-work/v1'));
      const canChoose = !state.host?.trial && safety.enhancedUi !== false && state.cardGrantsById?.[c.id]?.card_iframe !== false;
      const cardDiags = state.playCardDiagnostics?.[c.id];
      const showLocalTplRetry = canChoose && needsLocalTemplate(playSnap, cardDiags);
      const diagMetaByCategory = {
        'user-denied': { label: '用户已拒绝部分卡内权限', hint: '如需开启，请前往下方「打开本卡授权与兼容详情」调整。' },
        'host-blocked': { label: '严格模式或宿主策略限制', hint: '当前模式已拦截相关内容，可在设置中切至默认全兼容模式。' },
        'stale': { label: '当前存档或授权状态已过期', hint: '当前作品或存档状态已变化，请重新打开当前存档后再试。' },
        'dependency-unavailable': { label: '外部依赖暂不可用', hint: '不影响继续阅读正文，可稍后重试或切至仅运行本地内容。' },
        'read-failed': { label: '读取或渲染失败', hint: '不影响继续阅读正文，请检查原卡资源或稍后重试。' }
      };
      const rawCardDiags = Array.isArray(cardDiags) ? cardDiags.filter((d) => d && d.severity !== 'info') : [];
      const diagItems = (() => {
        if (rawCardDiags.some((d) => d.category && diagMetaByCategory[d.category])) {
          const merged = new Map();
          for (const d of rawCardDiags) {
            const cat = d.category && diagMetaByCategory[d.category] ? d.category : 'read-failed';
            const meta = diagMetaByCategory[cat];
            const k = d.key || `${cat}::${d.code || ''}`;
            const cur = merged.get(k);
            const floorCount = Math.max(1, Number(d.floorCount || (Array.isArray(d.messageIds) ? d.messageIds.length : 1)));
            if (cur) {
              cur.floorCount = Math.max(cur.floorCount, floorCount);
              continue;
            }
            merged.set(k, {
              category: cat,
              label: meta.label,
              actionHint: meta.hint,
              code: d.code || '',
              summary: d.summary || '',
              floorCount,
              items: Array.isArray(d.items) ? d.items : []
            });
          }
          return [...merged.values()];
        }
        return hasActionablePlayDiagnostics(playSnap, cardDiags) ? summarizePlayDiagnostics(playSnap, cardDiags) : [];
      })();
      const localSwitch = canChoose && !showLocalTplRetry ? templateDisplayControl(c.id, playSnap) : '';
      contentHTML = `
        <div class="m-group-title" style="padding: 0;">显示开关</div>
        <div class="m-card-group">
          <button type="button" class="m-cell" data-action="tray-op" data-op="thinking" role="switch" aria-checked="${Boolean(state.showThinking)}">
            <div class="m-cell-main"><span class="m-cell-title">显示思考过程</span><span class="m-cell-sub">在支持思考链的模型回复中展开推理步骤</span></div>
            <span class="m-switch ${state.showThinking ? "is-on" : ""}"></span>
          </button>
          <button type="button" class="m-cell" data-action="toggle-action-choices" role="switch" aria-checked="${state.showActionChoices !== false}">
            <div class="m-cell-main"><span class="m-cell-title">显示推荐行动</span><span class="m-cell-sub">在每轮回复末尾展示可选的互动建议</span></div>
            <span class="m-switch ${state.showActionChoices !== false ? "is-on" : ""}"></span>
          </button>
          <button type="button" class="m-cell" data-action="toggle-play-cover-bg" role="switch" aria-checked="${Boolean(state.playCoverBgEnabled)}">
            <div class="m-cell-main"><span class="m-cell-title">封面氛围背景</span><span class="m-cell-sub">以当前角色卡封面作为聊天全屏背景</span></div>
            <span class="m-switch ${state.playCoverBgEnabled ? "is-on" : ""}"></span>
          </button>
          <button type="button" class="m-cell" data-action="toggle-card-interactive" data-card-id="${esc(c.id)}" role="switch" aria-checked="${Boolean(safety.enhancedUi)}">
            <div class="m-cell-main"><span class="m-cell-title">显示卡内界面</span><span class="m-cell-sub">关闭后仅显示纯文字正文</span></div>
            <span class="m-switch ${safety.enhancedUi ? "is-on" : ""}"></span>
          </button>
          ${Array.isArray(playSnap?.stShellState?.declarativePanels) && playSnap.stShellState.declarativePanels.some((p) => p?.mode === 'passive-state/v1') ? `
          <button type="button" class="m-cell" data-action="toggle-passive-card-panel" data-card-id="${esc(c.id)}" role="switch" aria-checked="${safety.passiveHidden !== true}">
            <div class="m-cell-main"><span class="m-cell-title">显示只读信息卡</span><span class="m-cell-sub">仅控制静态只读面板显隐，不申请脚本或联网权限</span></div>
            <span class="m-switch ${safety.passiveHidden !== true ? "is-on" : ""}"></span>
          </button>` : ""}
        </div>
        ${!state.host ? `
          <div class="m-field" style="margin-top: 2px;">
            <label class="m-label">本局写作预设</label>
            <select class="m-select" data-session-writing-preset="${esc(c.id)}">
              <option value="" ${!state.sessionWritingPresetByCard[c.id] ? "selected" : ""}>跟随引擎全局默认预设</option>
              ${(state.stGlobal.writingPresets || []).map((wp) => `<option value="${esc(wp.id)}" ${state.sessionWritingPresetByCard[c.id] === wp.id ? "selected" : ""}>${esc(writingLabel(wp))}</option>`).join("")}
            </select>
          </div>
        ` : (canPreset ? `
          <div class="m-group-title" style="padding: 0;">本局写作偏好</div>
          <div class="m-card-group">
            <button type="button" class="m-cell" data-action="${state.host?.engine?.lwPresets && playSnap?.protocol === 'lw-work/v1' ? 'open-play-tuning-sheet' : 'play-writing-preset'}" data-card-id="${esc(c.id)}"><div class="m-cell-main"><span class="m-cell-title">本局写作预设</span><span class="m-cell-sub">调整本局文风、字数配方与玩法偏好</span></div><span class="m-cell-right">${SVG.chevron}</span></button>
          </div>
        ` : "")}
        ${(showLocalTplRetry || localSwitch || panelShell || diagItems.length) ? `
          <div class="m-group-title" style="padding: 0;">${showLocalTplRetry ? '底栏缺少外部资源，跳过后部分操作可能不可用' : '卡内面板与兼容诊断'}</div>
          <div class="m-card-group">
            ${diagItems.length ? `<div class="m-cell" data-play-diag-summary role="status" style="flex-direction:column;align-items:stretch;gap:6px;">
              <strong style="font-size:12.5px;color:var(--warn, var(--accent));">检测到 ${diagItems.length} 类卡内状态提醒</strong>
              ${diagItems.slice(0, 4).map((d) => `<span style="font-size:12px;color:var(--text-secondary);line-height:1.45;">· ${esc(d.label)}${Number(d.floorCount) > 1 ? `（涉及 ${Number(d.floorCount)} 楼，已合并）` : ''}${d.actionHint ? `<br><span style="color:var(--text-muted);">${esc(d.actionHint)}</span>` : ''}</span>`).join('')}
              ${diagItems.some((d) => d.category === 'user-denied' || d.category === 'host-blocked') ? `<button type="button" class="m-btn-secondary" style="min-height:32px;font-size:12px;align-self:flex-start;" data-action="open-play-card-compat" data-card-id="${esc(c.id)}">调整本卡授权与兼容设置</button>` : ''}
              <details style="font-size:11.5px;color:var(--text-muted);">
                <summary style="cursor:pointer;">查看诊断详情</summary>
                <div style="display:flex;flex-direction:column;gap:4px;margin-top:4px;">
                  ${diagItems.slice(0, 8).map((d) => `<div>${esc(d.label)}${d.code ? `（${esc(d.code)}）` : ''}${d.summary ? `：${esc(d.summary)}` : ''}</div>`).join('')}
                </div>
              </details>
            </div>` : ''}
            ${showLocalTplRetry ? '<button type="button" class="m-cell" data-action="toggle-local-templates" data-local-template-retry>仅运行本地内容</button>' : localSwitch}
            ${panelShell ? `
              <button type="button" class="m-cell" data-action="play-panel-cmd" data-cmd="adapt"><div class="m-cell-main"><span class="m-cell-title">切换自适应 / 1:1 比例</span><span class="m-cell-sub">调整超宽卡内面板在手机屏上的显示比例</span></div><span class="m-cell-right">${SVG.chevron}</span></button>
            ` : ""}
          </div>
        ` : ""}
        ${(!state.host?.trial && state.host && c.runtimeId !== 'living-world' && c.systemId !== 'lw') ? (() => {
          const ea = normalizeCardExternalAccess(c.cardCapabilities || playSnap?.cardCapabilities);
          if (!ea.supported) return '';
          const btn = (mode, label) => `<button type="button" class="m-pill-btn ${ea.override === mode ? 'is-primary' : ''}" data-action="card-external-access-decide" data-card-id="${esc(c.id)}" data-mode="${mode}" ${state.compatSaving || ea.override === mode ? 'disabled' : ''}>${label}</button>`;
          return `
            <div class="m-group-title" style="padding: 0;">外部资源访问</div>
            <div class="m-card-group" data-play-more-external-access style="padding: 10px 12px; display: flex; flex-direction: column; gap: 8px;">
              <div role="status" style="font-size: 12px; color: var(--text-secondary); line-height: 1.45;">${esc(formatCardExternalAccessSummary(ea))}</div>
              <div style="display: flex; gap: 6px; flex-wrap: wrap;">
                ${btn('follow', '跟随全局')}
                ${btn('restricted', '限制外部访问')}
                ${btn('public', '全部解除')}
              </div>
              <button type="button" class="m-btn-secondary" style="min-height: 34px; font-size: 12.5px;" data-action="open-play-card-compat" data-card-id="${esc(c.id)}">打开本卡授权与兼容详情</button>
            </div>
          `;
        })() : ''}
        ${!state.host?.trial ? `
          <div class="m-group-title" style="padding: 0;">存档管理</div>
          <div class="m-card-group">
            <button type="button" class="m-cell" data-action="open-card-saves" data-card-id="${esc(c.id)}">
              <div class="m-cell-main"><span class="m-cell-title">存档切换与新建</span><span class="m-cell-sub">切换本作品已有存档或开启独立新档</span></div>
              <span class="m-cell-right">${SVG.chevron}</span>
            </button>
          </div>
        ` : ""}
        ${payload.syncId && state.host?.canSyncRuntime?.(c.runtimeId) ? `
          <div class="m-group-title" style="padding: 0;">存档版本同步</div>
          <div class="m-card-group">
            <button type="button" class="m-cell" data-action="sandbox-sync-undo" data-sync-id="${esc(payload.syncId)}">
              <div class="m-cell-main"><span class="m-cell-title">撤销本档卡版本同步</span><span class="m-cell-sub">仅恢复同步前的卡定义，保留已生成的正文与楼层</span></div>
              <span class="m-cell-right">${SVG.chevron}</span>
            </button>
          </div>
        ` : ""}
      `;
    } else if (type === "pick-floor-fullscreen") {
      const items = Array.isArray(payload?.items) ? payload.items : [];
      const pickToken = String(payload?.pickToken || '');
      contentHTML = items.length
        ? `<div class="m-card-group">${items.map((it) => `
            <button type="button" class="m-cell" data-action="pick-floor-fullscreen-target" data-msg-id="${esc(payload.msgId || '')}" data-panel-idx="${esc(String(it.idx))}" data-is-footer="${it.isFooter ? '1' : '0'}" data-pick-token="${esc(pickToken)}">
              <div class="m-cell-main"><span class="m-cell-title">${esc(it.label)}</span><span class="m-cell-sub">${it.isFooter ? '常驻底栏卡内界面' : '本楼卡内界面'}</span></div>
              <span class="m-cell-right">${SVG.chevron}</span>
            </button>`).join('')}</div>`
        : `<div class="m-card-group" style="padding: 14px; font-size: 13px; color: var(--text-muted);">未找到可全屏展开的卡内界面。</div>`;
    } else if (type === "media-block-image") {
      const blocks = Array.isArray(payload.blocks) ? payload.blocks : [];
      const reqs = Array.isArray(payload.imageRequests) ? payload.imageRequests : [];
      const isLoading = Boolean(payload.loading);
      const isBusy = Boolean(payload.busy || payload.inFlight);
      const selected = blocks.find((b) => b.blockId === payload.selectedBlockId) || null;
      const selectedReq = selected ? reqs.find((r) => r.afterBlockId === selected.blockId && r.status === 'unresolved') || reqs.find((r) => r.afterBlockId === selected.blockId) : null;
      const selectedUnresolved = selectedReq?.status === 'unresolved';
      contentHTML = isLoading
        ? `<div class="m-card-group" style="padding:14px;font-size:13px;color:var(--text-muted);">正在读取本楼原文段落与配图状态…</div>`
        : `
          ${payload.error ? `<div class="m-perm-notice m-block-image-notice" data-block-image-error role="status">${esc(payload.error)}</div>` : ''}
          ${payload.notice ? `<div class="m-media-fallback-notice m-block-image-notice" data-block-image-notice role="status">${esc(payload.notice)}</div>` : ''}
          ${!payload.directGenerateSupported
            ? `<div class="m-card-group" style="padding:14px;font-size:13px;color:var(--text-muted);">当前版本后端暂未开放段间直接生图，可继续使用整楼配图或调整已有图片位置。</div>`
            : `
              <div class="m-group-title" style="padding:0;">选择要在哪一段后生成单张配图</div>
              <div class="m-card-group m-block-image-list">
                ${blocks.map((b, idx) => {
                  const snippet = String(b.text || '').replace(/\s+/g, ' ').trim();
                  const preview = snippet.length > 36 ? `${snippet.slice(0, 36)}…` : (snippet || '空段落');
                  const unresolved = reqs.find((r) => r.afterBlockId === b.blockId && r.status === 'unresolved');
                  const attached = reqs.find((r) => r.afterBlockId === b.blockId && r.status === 'attached');
                  const tag = unresolved ? '状态待核实（不可重发）' : attached ? '已配图' : '';
                  return `<button type="button" class="m-cell m-block-image-row ${payload.selectedBlockId === b.blockId ? 'is-selected' : ''}" data-action="select-turn-block-image" data-block-id="${esc(b.blockId)}" ${isBusy ? 'disabled' : ''}>
                    <span class="m-cell-main"><span class="m-cell-title">第 ${idx + 1} 段${tag ? ` · ${esc(tag)}` : ''}</span><span class="m-cell-sub">${esc(preview)}</span></span>
                    <span class="m-cell-right">${SVG.chevron}</span>
                  </button>`;
                }).join('')}
              </div>
              ${selected ? (() => {
                const rawPlugins = Array.isArray(state.localPluginsList) ? state.localPluginsList : [];
                const seenIds = new Set();
                const promptPlugins = rawPlugins.filter((p) => {
                  if (!p || typeof p.id !== 'string') return false;
                  const pid = p.id.trim();
                  if (!pid || seenIds.has(pid)) return false;
                  const enabled = p.status === 'enabled' || p.enabled === true;
                  const caps = Array.isArray(p.capabilities) ? p.capabilities : Array.isArray(p.manifest?.capabilities) ? p.manifest.capabilities : [];
                  if (!enabled || !caps.includes('image.prompt')) return false;
                  seenIds.add(pid);
                  return true;
                });
                const curPluginId = String(payload.imagePromptPluginId || '').trim();
                const pluginOk = !curPluginId || promptPlugins.some((p) => p.id.trim() === curPluginId);
                payload.pluginAvailable = pluginOk;
                const curRes = String(payload.resolution || '1K');
                const curRatio = String(payload.aspectRatio || state.imgRatio || '3:4');
                const sourceLabel = curPluginId
                  ? (pluginOk ? curPluginId : `${curPluginId}（当前不可用）`)
                  : (state.imgPromptWriter === true ? '默认（辅助模型）' : '默认（按正文直配）');
                return `
                <div class="m-card-group m-block-image-confirm" data-block-image-confirm-box>
                  <div class="m-block-image-preview">${esc(String(selected.text || '').trim())}</div>
                  <div class="m-field"><label class="m-label" for="m-block-img-opt-res">分辨率</label>
                    <select id="m-block-img-opt-res" class="m-select" ${isBusy ? 'disabled' : ''}>
                      ${TURN_IMAGE_RESOLUTIONS.map((r) => `<option value="${esc(r)}" ${curRes === r ? 'selected' : ''}>${esc(r)}</option>`).join('')}
                    </select>
                  </div>
                  <div class="m-field"><label class="m-label" for="m-block-img-opt-ratio">画幅比例</label>
                    <select id="m-block-img-opt-ratio" class="m-select" ${isBusy ? 'disabled' : ''}>
                      ${TURN_IMAGE_ASPECT_RATIOS.map((r) => `<option value="${esc(r)}" ${curRatio === r ? 'selected' : ''}>${esc(r)}</option>`).join('')}
                    </select>
                  </div>
                  <div class="m-field"><label class="m-label" for="m-block-img-opt-prompt-plugin">提示词插件</label>
                    <select id="m-block-img-opt-prompt-plugin" class="m-select" ${isBusy ? 'disabled' : ''}>
                      <option value="" ${curPluginId === '' ? 'selected' : ''}>默认（${state.imgPromptWriter === true ? '辅助模型' : '按正文直配'}）</option>
                      ${!pluginOk ? `<option value="${esc(curPluginId)}" selected>不可用：${esc(curPluginId)}</option>` : ''}
                      ${promptPlugins.map((p) => {
                        const pid = p.id.trim();
                        const label = String(p.name || p.manifest?.name || pid);
                        return `<option value="${esc(pid)}" ${curPluginId === pid ? 'selected' : ''}>${esc(label)}</option>`;
                      }).join('')}
                    </select>
                  </div>
                  <div class="m-block-image-meta">数量：1 张 · 分辨率：${esc(curRes)} · 画幅：${esc(curRatio)} · 提示词来源：${esc(sourceLabel)}</div>
                  <div class="m-block-image-warn">生成单张图片可能产生费用；切换段落或关闭面板均不会发起生成。</div>
                  <div class="m-block-image-actions">
                    ${selectedUnresolved
                      ? `<button type="button" class="m-btn" data-action="recheck-turn-block-image" data-request-id="${esc(selectedReq.requestId || '')}" ${isBusy ? 'disabled' : ''}>核对原号状态</button>`
                      : `<button type="button" class="m-btn m-btn-primary" data-action="confirm-turn-block-image" data-block-id="${esc(selected.blockId)}" ${(isBusy || !pluginOk) ? 'disabled' : ''}>${isBusy ? '正在生成…' : '确认生成这一张'}</button>`}
                  </div>
                </div>
              `;
              })() : ''}
            `}
        `;
    } else if (type === "media-placement") {
      const blocks = Array.isArray(payload.blocks) ? payload.blocks : [];
      const isBusy = Boolean(payload.busy);
      const isLoading = Boolean(payload.loading);
      const errText = String(payload.error || '');
      contentHTML = isLoading
        ? `<div class="m-card-group" style="padding:14px;font-size:13px;color:var(--text-muted);">正在读取当前楼层原文段落…</div>`
        : `
          ${errText ? `<div class="m-perm-notice" data-media-placement-error role="status">${esc(errText)}</div>` : ''}
          ${blocks.length ? `
            <div class="m-group-title" style="padding:0;">选择把图片放在哪一段之后（不会重新生图）</div>
            <div class="m-card-group m-media-placement-list">
              ${blocks.map((b, idx) => {
                const snippet = String(b.text || '').replace(/\s+/g, ' ').trim();
                const preview = snippet.length > 36 ? `${snippet.slice(0, 36)}…` : (snippet || '空段落');
                return `<button type="button" class="m-cell" data-action="place-media-after-block" data-block-id="${esc(b.blockId)}" data-msg-id="${esc(payload.msgId || '')}" data-att-id="${esc(payload.attachmentId || '')}" ${isBusy ? 'disabled' : ''}>
                  <span class="m-cell-main"><span class="m-cell-title">第 ${idx + 1} 段</span><span class="m-cell-sub">${esc(preview)}</span></span>
                  <span class="m-cell-right">${SVG.chevron}</span>
                </button>`;
              }).join('')}
            </div>
          ` : `<div class="m-card-group" style="padding:14px;font-size:13px;color:var(--text-muted);">当前楼层暂无可选的原文段落，图片将继续保留在楼层附件区。</div>`}
          <div class="m-card-group" style="margin-top:8px;">
            <button type="button" class="m-cell" data-action="unplace-media-attachment" data-msg-id="${esc(payload.msgId || '')}" data-att-id="${esc(payload.attachmentId || '')}" ${isBusy ? 'disabled' : ''}>
              <span class="m-cell-main"><span class="m-cell-title">移回楼层附件区</span><span class="m-cell-sub">恢复默认楼层底部展示，不删除图片</span></span>
            </button>
          </div>
        `;
    } else if (type === "at-diagnostics") {
      const c = getCard(payload.cardId || state.activeCardId);
      if (!state.atDiagnosticsByCard) state.atDiagnosticsByCard = {};
      const diag = state.atDiagnosticsByCard[c.id] || {};
      const dirTxt = typeof diag.turnDirection === "string" ? diag.turnDirection : (diag.turnDirection && (diag.turnDirection.text || diag.turnDirection.summary)) || "";
      const hasDiag = Boolean(diag.turnId || diag.settingRecallTrace || dirTxt || (diag.hotPushLoreIds || []).length);
      contentHTML = !hasDiag
        ? `<div class="m-card-group" style="padding: 16px; color: var(--text-muted); font-size: 13px;">${esc(diag.loading ? "正在读取本轮诊断…" : diag.error || "推进一轮对话后即可查看本轮召回诊断。")}</div>`
        : `
        <div style="display: flex; justify-content: space-between; align-items: center; gap: 6px; font-size: 12px; color: var(--text-muted);">
          <span>会话回合：${esc(diag.turnId || "最新回合")}${diag.revision != null ? ` · 版本 r${esc(diag.revision)}` : ""}</span>
          <span class="m-tag" style="flex: none; white-space: nowrap;">AT</span>
        </div>
        ${dirTxt ? `
          <div class="m-card-group" style="padding: 11px; display: flex; flex-direction: column; gap: 7px;">
            <div style="display: flex; justify-content: space-between; align-items: center; gap: 6px;">
              <strong style="font-size: 12.5px; color: var(--accent);">本轮导演方向建议</strong>
              <button type="button" class="msg-act-pill" style="flex: none; white-space: nowrap;" data-action="play-at-dismiss-direction" data-card-id="${esc(c.id)}">忽略本轮建议</button>
            </div>
            <span style="font-size: 12.5px; line-height: 1.55;">${esc(dirTxt)}</span>
          </div>
        ` : `<div class="m-card-group" style="padding: 10px; font-size: 12px; color: var(--text-muted);">本轮无活跃导演方向建议。</div>`}
        ${diag.settingRecallTrace ? `
          <div class="m-card-group" style="padding: 11px; display: flex; flex-direction: column; gap: 6px;">
            <div style="display: flex; justify-content: space-between; align-items: center;">
              <strong style="font-size: 12.5px;">世界书召回轨迹</strong>
              <span class="m-tag" style="flex: none; white-space: nowrap;">${esc(diag.settingRecallTrace.mode)}</span>
            </div>
            ${diag.settingRecallTrace.fallbackReason ? `<span style="font-size: 11.5px; color: var(--text-muted);">${esc(diag.settingRecallTrace.fallbackReason)}</span>` : ""}
            ${(diag.settingRecallTrace.items || []).map((it) => `
              <div style="display: flex; justify-content: space-between; align-items: center; gap: 6px; font-size: 12px; padding: 5px 7px; border-radius: 7px; background: var(--fill, var(--bg-surface));">
                <span style="min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${esc(it.title || it.id)}</span>
                <span class="m-tag" style="flex: none; white-space: nowrap;">${esc(it.source)}</span>
              </div>
            `).join("")}
          </div>
        ` : ""}
        <div class="m-card-group" style="padding: 11px; display: flex; flex-direction: column; gap: 6px;">
          <strong style="font-size: 12.5px;">热推与预测条目</strong>
          <div style="display: flex; gap: 5px; flex-wrap: wrap;">
            ${(diag.hotPushLoreIds || []).map((id) => `<span class="m-tag">热推：${esc(id)}</span>`).join("")}
            ${(diag.predictedLoreIds || []).map((id) => `<span class="m-tag m-tag--accent">预测：${esc(id)}</span>`).join("")}
          </div>
          ${diag.styleRecallTrace ? `<span style="font-size: 12px; color: var(--text-secondary);">文风样文：${esc(diag.styleRecallTrace.selectedId)} · ${esc(diag.styleRecallTrace.chars)} 字</span>` : ""}
          ${diag.directorTrace ? `<span style="font-size: 12px; color: var(--text-secondary);">导演提示：${esc(diag.directorTrace.reason || diag.directorTrace.status || "")}</span>` : ""}
        </div>
      `;
    } else if (type === "memory-v1-note") {
      const vm = state.storyMemoryV1;
      const recallRule = canToggleRecallOnNote({
        capabilities: vm?.capabilities,
        mode: payload.mode || "create",
        initialRecallPinned: Boolean(payload.initialRecallPinned),
        sourceChanged: Boolean(payload.sourceChanged)
      });
      contentHTML = `
        <div class="m-field"><label class="m-label" for="m-v1-note-title">手记标题</label><input id="m-v1-note-title" class="m-text-input" value="${esc(payload.title || "")}" placeholder="如：林老板的暗号、本局约定…"></div>
        <div class="m-field"><label class="m-label" for="m-v1-note-text">手记正文</label><textarea id="m-v1-note-text" class="m-textarea" style="min-height: 120px;" placeholder="写下你想记住的线索、人物备忘或约定…">${esc(payload.text || "")}</textarea></div>
        <div class="m-v1-recall-box">
          <label class="m-v1-check ${recallRule.disabled ? "is-disabled" : ""}">
            <input type="checkbox" id="m-v1-note-recall" ${payload.recallPinned ? "checked" : ""} ${recallRule.disabled ? "disabled" : ""}>
            <span>让 AI 在后续剧情中记住这条手记</span>
          </label>
          <span style="font-size: 11.5px; color: var(--text-muted); line-height: 1.45;">${esc(recallRule.hint)}</span>
        </div>
        <button type="button" class="m-btn-primary" data-action="mem-v1-save-note">保存手记</button>
      `;
    } else if (type === "memory-v1-detail") {
      const vm = state.storyMemoryV1;
      const cap = vm?.capabilities || {};
      const item = vm?.detailItem?.id === payload.memId ? vm.detailItem : (vm?.items || []).find((it) => it.id === payload.memId);
      if (item) {
        const attrs = memoryAttributionBadges(item.attribution);
        const quotes = (item.sources || []).filter((s) => s.quote);
        const timeline = Array.isArray(item.timeline) ? item.timeline : [];
        const allowJump = hasItemAction(item, cap, "openSource");
        contentHTML = `
          <div style="display: flex; flex-direction: column; gap: 10px;">
            <div style="display: flex; gap: 5px; flex-wrap: wrap;">
              <span class="m-tag m-tag--accent">${esc(memoryRoleLabel(item.entryRole, item.collection))}</span>
              ${attrs.map((b) => `<span class="m-tag">${esc(b)}</span>`).join("")}
              ${item.controls?.displayPinned ? `<span class="m-tag">列表置顶</span>` : ""}
              ${item.controls?.recallPinned ? `<span class="m-tag m-tag--moss">${item.collection === "notes" ? "AI 会记住" : "优先召回"}</span>` : ""}
              ${item.controls?.recallSuppressed || item.status === "suppressed" ? `<span class="m-tag">已暂停召回</span>` : ""}
            </div>
            ${(item.sources || []).length ? `
              <div style="display: flex; gap: 6px; flex-wrap: wrap;">
                ${(item.sources || []).map((s) => s.state === "available" && allowJump
                  ? `<button type="button" class="m-pill-btn" data-action="mem-v1-resolve-source" data-src-ref="${esc(s.ref)}" data-src-state="available" data-src-label="${esc(s.label || "")}">溯源 · ${esc(s.label || "原楼")}</button>`
                  : `<span class="m-tag">${esc(s.state === "changed" ? `原楼已改写（${s.label || ""}）` : `来源不可用（${s.label || ""}）`)}</span>`).join("")}
              </div>
            ` : ""}
            ${["entities", "relationships"].includes(item.collection) && !item.subjectRefs?.length ? `<div style="font-size: 11.5px; color: var(--text-muted);">未确认唯一身份 · 按来源独立保留，不按同名自动并档</div>` : ""}
            <div style="font-size: 13.5px; line-height: 1.7; white-space: pre-wrap; color: var(--text-primary);">${esc(item.displayText || "")}</div>
            ${item.unresolved ? `<div class="m-v1-quote-box"><strong>未决线索</strong><div>${esc(item.unresolved)}</div></div>` : ""}
            ${quotes.map((s) => `<div class="m-v1-quote-box"><strong>原话引证 · ${esc(s.label || "")}</strong><div>${esc(s.quote)}</div></div>`).join("")}
            ${timeline.length ? `
              <div style="display: flex; flex-direction: column; gap: 8px; padding-top: 8px; border-top: 1px solid var(--border-subtle);">
                <strong style="font-size: 12.5px;">带出处经历时间线（${timeline.length}${item.timelineTotal > timeline.length ? ` / ${item.timelineTotal}` : ""}）</strong>
                ${timeline.map((ev) => {
                  const evSrc = ev.sources?.[0];
                  return `
                    <div class="m-v1-src-item">
                      <div style="display: flex; justify-content: space-between; align-items: center; gap: 6px;">
                        <strong style="font-size: 12.5px;">${esc(ev.title || "经历")}</strong>
                        ${evSrc?.state === "available" && hasItemAction(ev, cap, "openSource") ? `<button type="button" class="msg-act-pill" data-action="mem-v1-resolve-source" data-src-ref="${esc(evSrc.ref)}" data-src-state="available" data-src-label="${esc(evSrc.label || "")}">溯源 · ${esc(evSrc.label || "原楼")}</button>` : ""}
                      </div>
                      <div style="font-size: 12px; line-height: 1.55; white-space: pre-wrap;">${esc(ev.displayText || "")}</div>
                    </div>
                  `;
                }).join("")}
              </div>
            ` : (vm.detailLoading ? `<span style="font-size: 12px; color: var(--text-muted);">正在读取经历时间线…</span>` : "")}
            <div style="display: flex; gap: 6px; flex-wrap: wrap; padding-top: 6px; border-top: 1px solid var(--border-subtle);">
              ${hasItemAction(item, cap, "pinDisplay") ? `<button type="button" class="m-pill-btn" data-action="mem-v1-pin-display" data-mem-id="${esc(item.id)}">${item.controls?.displayPinned ? "取消列表置顶" : "列表置顶"}</button>` : ""}
              ${hasItemAction(item, cap, "pinRecall") ? `<button type="button" class="m-pill-btn" data-action="mem-v1-pin-recall" data-mem-id="${esc(item.id)}">${item.controls?.recallPinned ? (item.collection === "notes" ? "改为仅自己可见" : "取消优先召回") : (item.collection === "notes" ? "让 AI 记住" : "优先召回")}</button>` : ""}
              ${hasItemAction(item, cap, "suppressRecall") ? `<button type="button" class="m-pill-btn" data-action="mem-v1-suppress" data-mem-id="${esc(item.id)}">暂停召回</button>` : ""}
              ${hasItemAction(item, cap, "restore") ? `<button type="button" class="m-pill-btn" data-action="mem-v1-restore" data-mem-id="${esc(item.id)}">恢复召回</button>` : ""}
              ${hasItemAction(item, cap, "editNote") ? `<button type="button" class="m-pill-btn is-primary" data-action="mem-v1-open-note-sheet" data-mem-id="${esc(item.id)}">编辑手记</button>` : ""}
              ${hasItemAction(item, cap, "undoEdit") ? `<button type="button" class="m-pill-btn" data-action="mem-v1-undo-edit" data-mem-id="${esc(item.id)}">撤销上次编辑</button>` : ""}
            </div>
          </div>
        `;
      }
    } else if (type === "edit-memory") {
      let mem = null;
      Object.values(state.memoriesBySystem).forEach((arr) => { const found = (arr || []).find((x) => x.id === payload.memId); if (found) mem = found; });
      if (mem) {
        contentHTML = `
          <div class="m-field"><label class="m-label">记忆标题</label><input id="m-edit-mem-title" class="m-text-input" value="${esc(mem.title)}"></div>
          <div class="m-field"><label class="m-label">记忆正文</label><textarea id="m-edit-mem-content" class="m-textarea" style="min-height: 120px;">${esc(mem.content)}</textarea></div>
          <button type="button" class="m-btn-primary" data-action="save-memory-edit" data-mem-id="${esc(mem.id)}">保存修改</button>
        `;
      }
    } else if (type === "play-engine-picker") {
      const opts = [
        { id: "all", label: "全部引擎", sub: `显示全部 ${getVisibleCards().length} 部角色卡` },
        { id: "st", label: "SillyTavern", sub: "仅显示经典酒馆角色卡" },
        { id: "coop", label: "Living-World", sub: "Living-World 作品" },
        { id: "agent-tavern", label: "Agent-Tavern", sub: "仅显示长线深聊作品" }
      ];
      contentHTML = `<div class="m-card-group">${opts.map((o) => `<button type="button" class="m-cell" data-action="set-play-engine-filter" data-eng="${o.id}"><div class="m-cell-main"><span class="m-cell-title">${o.label}</span><span class="m-cell-sub">${o.sub}</span></div>${state.playEngineFilter === o.id ? `<span class="m-tag m-tag--accent">当前</span>` : ""}</button>`).join("")}</div>`;
    } else if (type === "ws-engine-picker") {
      const opts = workshopEngineOptions();
      contentHTML = `<div class="m-card-group">${opts.map((o) => `<button type="button" class="m-cell" data-action="ws-select-engine" data-eng="${o.id}"><div class="m-cell-main"><span class="m-cell-title">${o.label}</span><span class="m-cell-sub">${o.sub}</span></div>${state.wsEngineId === o.id ? `<span class="m-tag m-tag--accent">当前</span>` : ""}</button>`).join("")}</div>`;
    } else if (type === "bgm-quick") {
      const bgmPlg = (state.plugins || []).find((x) => x.id === "plg-scene-bgm");
      const bgmConsent = state.bundledPluginConsent?.["plg-scene-bgm"];
      const bgmReady = Boolean(bgmPlg?.enabled) && (!bgmConsent || bgmConsent.stage === "ready");
      const curTrack = (state.bgm.tracks || []).find((tr) => tr.id === state.bgm.playingId);
      contentHTML = `
        ${!bgmReady ? `
          <div class="m-card-group" data-bgm-quick-notice style="padding: 11px 12px; margin-bottom: 8px; border-color: var(--accent);">
            <span style="font-size: 12.5px; color: var(--text-secondary); line-height: 1.5;">场景配乐插件尚未完成授权或未开启；请点击下方按钮前往插件页核对权限并开启。</span>
          </div>
        ` : ""}
        <div class="m-card-group">
          <div class="m-cell">
            <div class="m-cell-main">
              <span class="m-cell-title">${curTrack ? `正在播放：${esc(curTrack.name)}` : "当前未播放配乐"}</span>
              <span class="m-cell-sub">${state.bgm.muted ? "已静音" : `BGM 音量 ${state.bgm.bgmVol}%`}</span>
            </div>
            <button type="button" class="m-switch ${!state.bgm.muted && state.bgm.playingId ? "is-on" : ""}" role="switch" aria-checked="${Boolean(!state.bgm.muted && state.bgm.playingId)}" aria-label="配乐播放开关" data-action="bgm-quick-toggle-mute"></button>
          </div>
          <div class="m-cell">
            <div class="m-cell-main">
              <span class="m-cell-title" style="font-size: 13px;">配乐音量 · ${state.bgm.bgmVol}%</span>
              <input type="range" min="0" max="100" value="${state.bgm.bgmVol}" data-range="bgm-vol" style="width: 100%; margin-top: 4px;">
            </div>
          </div>
        </div>
        <div class="m-group-title">快捷切歌</div>
        <div class="m-card-group">
          ${(state.bgm.tracks || []).map((tr) => `
            <button type="button" class="m-cell" data-action="bgm-quick-play" data-tid="${esc(tr.id)}">
              <div class="m-cell-main"><span class="m-cell-title"><span class="m-tag">${esc(tr.kind)}</span> ${esc(tr.name)}</span><span class="m-cell-sub">${esc(tr.keywords)}</span></div>
              <span class="m-tag ${state.bgm.playingId === tr.id ? "m-tag--accent" : ""}">${state.bgm.playingId === tr.id ? "播放中" : "播放"}</span>
            </button>
          `).join("")}
        </div>
        <button type="button" class="m-btn-secondary" style="width: 100%;" data-action="jump-bgm-plugin">打开完整场景配乐插件</button>
      `;
    } else if (type === "sandbox-sync") {
      const c = getCard(state.sandboxTrialCardId || state.activeCardId);
      contentHTML = `
        <div class="m-card-group" style="padding: 12px; display: flex; flex-direction: column; gap: 6px;">
          <strong style="font-size: 14px;">待同步改动摘要 · 《${esc(c.title)}》</strong>
          <div class="m-diff-line is-add">+ 人设与深度提示词：已对齐工坊最新草稿（${(c.wsExt && c.wsExt.persona ? c.wsExt.persona.length : 0)} 字）</div>
          <div class="m-diff-line is-add">+ 世界书条目：共 ${(c.worldbook || []).length} 条（含最新触发关键词与黏性配置）</div>
          <div class="m-diff-line is-add">+ 局部正则与脚本：${(c.regexes || []).length} 条正则 / ${(c.thScripts || []).length} 个脚本</div>
        </div>
        <span style="font-size: 12px; color: var(--text-muted); line-height: 1.5;">热同步会把工坊改动应用到当前正式存档；如需后悔，可随时点顶部沙箱条「撤销热同步」。</span>
        <div class="m-grid-2">
          <button type="button" class="m-btn-secondary" data-action="close-sheet">先继续试玩</button>
          <button type="button" class="m-btn-primary" data-action="sandbox-sync-apply">确认热同步</button>
        </div>
      `;
    } else if (type === "greeting-preview") {
      contentHTML = `<div class="m-live-prose-preview">${esc(payload.text || "")}</div>`;
    } else if (type === "card-quick") {
      const c = getCard(payload.cardId);
      const pinned = state.pinnedCardIds.includes(c.id);
      contentHTML = `<div class="m-card-group"><button type="button" class="m-cell" data-action="toggle-pin-card" data-card-id="${esc(c.id)}"><span class="m-cell-title">${pinned ? "取消置顶" : "置顶到首页顶部"}</span></button><button type="button" class="m-cell" data-action="jump-card-workshop" data-card-id="${esc(c.id)}"><span class="m-cell-title">前往工坊编辑此卡</span></button><button type="button" class="m-cell" data-action="open-cover-sheet" data-card-id="${esc(c.id)}"><span class="m-cell-title">封面预览与导出 PNG / JSON</span></button><button type="button" class="m-cell" data-action="open-collections-sheet"><span class="m-cell-title">管理所属分组</span></button></div>`;
    } else if (type === "play-tuning") {
      const preset = state.host?.engine?.lwPresets;
      const tier = activeLwPreset(preset)?.tuning?.tierPreference ?? 'auto';
      const current = state.host?.snapshots?.[state.activeCardId];
      const canWriting = !state.host?.trial && canChooseWritingPreset(state.host?.writingRuntimeIds, current);
      const showLw = Boolean(preset && !state.host?.trial && current?.protocol === 'lw-work/v1');
      const canInspect = Boolean(state.host?.requestInspector && !state.host?.trial && current?.memoryScope);
      contentHTML = `
        ${canWriting ? `
          <div class="m-scope-head"><span class="m-group-title" style="padding:0;">文风与字数</span><span class="m-scope-pill">仅本存档生效</span></div>
          <div class="m-card-group">
            <button type="button" class="m-cell" data-action="play-writing-preset"><div class="m-cell-main"><span class="m-cell-title">本档写作预设</span><span class="m-cell-sub">只影响下轮正文，不改旧楼层与结算</span></div><span class="m-cell-right">${SVG.chevron}</span></button>
          </div>
        ` : ''}
        ${showLw ? `
          <div class="m-scope-head"><span class="m-group-title" style="padding:0;">活世界协作节奏</span><span class="m-scope-pill is-global">所有活世界存档 · 下轮生效</span></div>
          <div class="seg-bar" style="grid-template-columns:repeat(4,1fr)">
            ${Object.entries(lwTiers).map(([id,label]) => `<button type="button" class="seg-btn ${tier === id ? 'is-active' : ''}" aria-pressed="${tier === id}" data-action="lw-quick-tier" data-effort="${id}">${label}</button>`).join('')}
          </div>
          <span class="m-cell-sub">${lwTierHelp}</span>
        ` : ''}
        ${canInspect ? `
          <div class="m-group-title" style="padding: 4px 0 0;">高级调试</div>
          <div class="m-card-group">
            <button type="button" class="m-cell" data-action="inspect-play-requests"><div class="m-cell-main"><span class="m-cell-title">实际请求</span><span class="m-cell-sub">查看本存档实际发包与用量明细</span></div><span class="m-cell-right">${SVG.chevron}</span></button>
          </div>
        ` : ''}
      `;
    } else if (type === "model-quick") {
      const sc = (payload && payload.scope) || "play";
      const preset = state.host?.engine?.lwPresets;
      const tier = activeLwPreset(preset)?.tuning?.tierPreference ?? 'auto';
      const curKey = sc === "ws" ? state.wsModelKey : sc === "ga" ? state.gaModelKey : state.activeModelKey;
      const enabledModels = getEnabledModels();
      const pickQ = String(state.pickModelSearch || "").trim().toLowerCase();
      const filteredModels = pickQ
        ? enabledModels.filter((m) =>
            String(m.label || "").toLowerCase().includes(pickQ)
            || String(m.key || "").toLowerCase().includes(pickQ)
            || String(m.providerName || "").toLowerCase().includes(pickQ))
        : enabledModels;
      const current = state.host?.snapshots[state.activeCardId];
      const writer = sc === 'play' && selectedWriter(current?.runtimeId, current?.protocol, state.backendSlotOverrides, enabledModels);
      const showLw = sc === 'play' && preset && !state.host.trial && current?.protocol === 'lw-work/v1';
      const canLwActors = Boolean(sc === 'play' && !state.host?.trial && state.host?.lwSessionControls === true && isFormalLwSnapshot(current));
      contentHTML = `
        <div class="m-scope-head">
          <span class="m-group-title" style="padding:0;">默认模型</span>
          ${writer ? '<span class="m-scope-pill is-global">主笔已在引擎单独指定</span>' : '<span class="m-scope-pill">当前工作区</span>'}
        </div>
        ${enabledModels.length > 1 ? `<input id="m-pick-model-search" class="m-search-input" placeholder="搜索模型名称或服务商……" value="${esc(state.pickModelSearch || "")}">` : ""}
        <div class="m-card-group">${filteredModels.length ? filteredModels.map((m) => `<button type="button" class="m-cell" data-action="pick-active-model" data-scope="${sc}" data-model-key="${esc(m.key)}"><div class="m-cell-main"><div style="display: flex; align-items: center; gap: 5px; flex-wrap: wrap;"><span class="m-cell-title">${esc(m.label)}</span>${m.vision ? `<span class="m-model-cap-tag">视觉</span>` : ""}${m.reasoning ? `<span class="m-model-cap-tag">推理</span>` : ""}</div><span class="m-cell-sub">${esc(m.providerName)} · ${esc(m.ctx)}</span></div>${curKey === m.key ? `<span class="m-tag m-tag--accent">使用中</span>` : ""}</button>`).join("") : `<div style="padding: 12px; font-size: 12.5px; color: var(--text-muted); text-align: center;">没有匹配的可用模型</div>`}</div>
        ${sc === "play" ? `
          <div class="m-dual-model-card">
            <div class="m-field">
              <label class="m-label" for="m-quick-bg-model">后台模型</label>
              <select id="m-quick-bg-model" class="m-select" data-quick-bg-model="1">
                ${backgroundOptions(state.backendSlotOverrides, enabledModels, esc)}
              </select>
            </div>
            <span style="font-size: 11.5px; color: var(--text-muted); line-height: 1.45;">用于结算、摘要、主持与场记；已单独指定的岗位保持不变。</span>
          </div>
        ` : ""}
        ${showLw ? `
          <div class="m-scope-head"><span class="m-group-title" style="padding:0;">活世界协作节奏</span><span class="m-scope-pill is-global">全局 · 下轮生效</span></div>
          <div class="seg-bar" style="grid-template-columns:repeat(4,1fr)">
            ${Object.entries(lwTiers).map(([id,label]) => `<button type="button" class="seg-btn ${tier === id ? 'is-active' : ''}" aria-pressed="${tier === id}" data-action="lw-quick-tier" data-effort="${id}">${label}</button>`).join('')}
          </div><span class="m-cell-sub">${lwTierHelp}</span>` : ''}
        ${canLwActors ? `
          <div class="m-card-group">
            <button type="button" class="m-cell" data-action="open-lw-actor-models"><div class="m-cell-main"><span class="m-cell-title">活世界逐角色选模</span><span class="m-cell-sub">为不同已登场角色单独指定本机模型通道</span></div><span class="m-cell-right">${SVG.chevron}</span></button>
          </div>
        ` : ''}
      `;
    } else if (type === "author-panel") {
      const embed = payload.embed || {};
      contentHTML = `<div style="font-size: 12.5px; color: var(--text-muted);">${esc(embed.summaryLabel || "角色实时状态")}</div><div class="m-card-group">${(embed.items || []).map((it) => `<div class="m-cell"><span class="m-cell-sub">${esc(it.k)}</span><strong style="font-size: 13.5px;">${esc(it.v)}</strong></div>`).join("")}</div>`;
    } else if (type === "collections") {
      contentHTML = `<div style="display: flex; gap: 8px;"><input id="m-new-col-input" class="m-text-input" placeholder="输入新分组名称……"><button type="button" class="m-btn-primary" style="flex: none;" data-action="create-collection">新建</button></div><div class="m-card-group">${state.collections.map((col) => `<div class="m-cell"><div class="m-cell-main"><span class="m-cell-title">${esc(col.name)}</span><span class="m-cell-sub">${col.cardIds.length} 张作品</span></div><div style="display: flex; gap: 6px;"><button type="button" class="m-pill-btn is-accent" style="min-height: 28px; font-size: 11.5px;" data-action="start-edit-collection" data-col-id="${esc(col.id)}">多选作品</button>${!col.builtIn ? `<button type="button" class="m-pill-btn" style="min-height: 28px; font-size: 11.5px; color: var(--danger);" data-action="delete-collection" data-col-id="${esc(col.id)}">删除</button>` : ""}</div></div>`).join("")}</div>`;
    } else if (type === "archive-branches") {
      const ab = state.archiveBranches || {};
      const rows = Array.isArray(ab.rows) ? ab.rows : [];
      const isLw = ab.runtimeId === "cooperative-rp-runtime";
      contentHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
          <span class="m-cell-sub" style="margin:0;">${ab.loading ? "正在读取存档与分支…" : ab.error ? esc(ab.error) : `共 ${rows.length} 条存档/分支`}</span>
          <div style="display:flex;gap:6px;">
            <button type="button" class="m-pill-btn" data-action="archive-branches-refresh" data-card-id="${esc(payload.cardId)}" ${ab.loading ? "disabled" : ""}>刷新</button>
          </div>
        </div>
        ${ab.error ? `<div class="m-perm-notice" role="status">${esc(ab.error)}</div>` : ""}
        ${ab.loading && !rows.length ? `<div class="m-card-group"><div class="m-cell"><span class="m-cell-sub">正在整理存档与分支…</span></div></div>` : rows.length ? `
          <div class="m-card-group m-archive-branch-list">
            ${rows.map((row) => {
              const scopeTokenAttr = esc(ab.scopeToken || '');
              return `
              <div class="m-cell m-archive-branch-card ${row.active ? "is-active" : ""}" data-branch-key="${esc(row.key)}">
                <div class="m-cell-main" style="min-width:0;gap:4px;">
                  <div class="m-branch-row-head">
                    <span class="m-cell-title">${esc(row.title)}</span>
                    ${row.active ? `<span class="m-tag m-tag--accent" style="flex:none;">当前</span>` : ""}
                  </div>
                  <span class="m-cell-sub">${esc(row.metaText)}</span>
                  ${row.originText ? `<span class="m-cell-sub" style="opacity:0.82;">${esc(row.originText)}</span>` : ""}
                </div>
                <div class="m-archive-branch-actions">
                  ${row.active
                    ? `<span class="m-pill-btn is-accent" style="min-height:30px;font-size:12px;opacity:0.75;pointer-events:none;">使用中</span>`
                    : `<button type="button" class="m-pill-btn is-primary" style="min-height:30px;font-size:12px;" data-action="archive-branch-switch" data-card-id="${esc(payload.cardId)}" data-session-id="${esc(row.sessionId)}" data-branch-id="${esc(row.branchId)}" data-scope-token="${scopeTokenAttr}" ${row.disabled ? "disabled" : ""}>切换</button>`}
                </div>
              </div>
            `;
            }).join("")}
          </div>
        ` : !ab.error ? `<div class="m-card-group"><div class="m-cell"><span class="m-cell-sub">当前作品暂无可切换的存档或分支。</span></div></div>` : ""}
        ${isLw ? `<span class="m-cell-sub" style="padding-inline:4px;">${ab.protocol === "lwn/v1" ? "活世界存档支持切换同一存档下的剧情分支。" : "活世界存档支持切换同一开场下的剧情分支。"}</span>` : ""}
      `;
    } else if (type === "branches") {
      const c = getCard(payload.cardId);
      const activeGr = c.activeGreetingIdx || 0;
      const snap = state.host?.snapshots?.[c.id];
      const lwScope = state.host?.lwBranches === true ? buildLwSessionScope(snap) : null;
      const lwBranchHtml = lwScope ? (() => {
        const bKey = `${lwScope.workId}::${lwScope.sessionId}::${lwScope.openingId}`;
        const bState = state.lwBranchesByKey?.[bKey] || null;
        const list = Array.isArray(bState?.branches) ? bState.branches : [];
        const busy = isLwChroniclerBusy(snap) || Boolean(bState?.busy);
        return `
          <div style="display: flex; justify-content: space-between; align-items: center;">
            <span class="m-group-title" style="padding: 0;">同档剧情分支（当前：${esc(lwScope.branchId)}）</span>
            <button type="button" class="m-pill-btn" data-action="lw-branches-refresh" data-card-id="${esc(c.id)}" ${bState?.loading ? "disabled" : ""}>刷新</button>
          </div>
          ${bState?.error ? `<div class="m-perm-notice" role="status">${esc(bState.error)}</div>` : ""}
          <div class="m-card-group" id="m-lw-branches-panel" data-lw-active-branch="${esc(lwScope.branchId)}">
            ${bState?.loading && !list.length ? `<div class="m-cell"><span class="m-cell-sub">正在读取分支列表…</span></div>` : list.map((br, idx) => {
              const isCur = br.branchId === lwScope.branchId;
              const activeRev = c.sourceRevision || snap?.sourceRevision || snap?.workRevision || null;
              const revBadge = summarizeLwBranchRevisionBadge(br, activeRev);
              const branchLabel = formatLwBranchDisplayTitle(br, idx);
              return `<button type="button" class="m-cell m-branch-row-2line" data-action="lw-switch-branch" data-card-id="${esc(c.id)}" data-target-branch-id="${esc(br.branchId)}" ${isCur || busy ? "disabled" : ""} title="${esc(br.branchId)}"><div class="m-branch-row-head"><span class="m-cell-title">${esc(branchLabel)}</span>${revBadge ? `<span class="m-tag" style="flex:none;">${esc(revBadge)}</span>` : ""}${isCur ? `<span class="m-tag m-tag--accent" style="flex:none;">当前</span>` : ""}</div><span class="m-cell-sub">${esc(formatLwBranchMeta(br))}</span></button>`;
            }).join("")}
          </div>
        `;
      })() : "";
      contentHTML = `${readingButtons(state.host, snap, 'm-cell')}${lwBranchHtml}<div class="m-group-title">多存档分支</div><div class="m-card-group">${(c.branches || []).map((b) => {
        const isCur = (b.sessionId || b.id) ? (b.sessionId || b.id) === c.sessionId : c.activeBranch === b.name;
        const subText = b.unavailable
          ? `不可用 · ${esc(formatUnavailableSaveReason(b.code))}`
          : `第 ${b.floors ?? 0} 楼 · ${esc(b.updated)}`;
        return `<button type="button" class="m-cell m-branch-row-2line" data-action="pick-branch" data-card-id="${esc(c.id)}" data-branch-id="${esc(b.sessionId || b.id)}" data-branch="${esc(b.name)}"${b.unavailable ? ' disabled aria-disabled="true"' : ''}><div class="m-branch-row-head"><span class="m-cell-title">${esc(b.name)}</span>${isCur ? `<span class="m-tag m-tag--accent" style="flex:none;">当前</span>` : (b.unavailable ? `<span class="m-tag" style="flex:none;">不可用</span>` : "")}</div><span class="m-cell-sub">${subText}</span></button>`;
      }).join("")}</div><div class="m-group-title">开场白列表</div><div class="m-card-group">${(c.greetings || []).map((g, i) => `<button type="button" class="m-cell" data-action="pick-greeting" data-card-id="${esc(c.id)}" data-idx="${i}"><span class="m-cell-title" style="font-weight: 500; font-size: 13px;">${esc(g)}</span>${activeGr === i ? `<span class="m-tag m-tag--accent">当前</span>` : ""}</button>`).join("")}</div>`;
    } else if (type === "lw-actor-models") {
      const ms = state.lwActorModels || { loading: false, busy: false, channels: [], actors: [], drafts: {}, error: "" };
      const channelIdSet = new Set((ms.channels || []).map((ch) => ch.id));
      contentHTML = `
        <div class="m-cell-sub" style="margin-bottom: 8px;">未单独指定的角色沿用默认模型。若原模型不可用，系统会提醒你重选，不会偷偷换用其他模型。</div>
        ${ms.loading ? `<div class="m-card-group" style="padding: 16px; text-align: center; font-size: 12.5px; color: var(--text-muted);">正在读取当前分支可选通道与角色覆写…</div>` : `
          <div class="m-card-group" id="m-lw-actor-models-panel">
            ${(ms.actors || []).length ? ms.actors.map((actor) => {
              const selId = String(ms.drafts?.[actor.id] || "");
              const missing = Boolean(selId && !channelIdSet.has(selId));
              return `
                <div class="m-cell" style="flex-direction: column; align-items: stretch; gap: 6px;">
                  <div style="display: flex; justify-content: space-between; align-items: center; gap: 6px;">
                    <span class="m-cell-title">${esc(actor.name)}</span>
                    ${missing ? `<span class="m-tag" data-lw-missing-channel="${esc(selId)}" style="color: var(--danger);">通道已失效</span>` : `<span class="m-cell-sub">${esc(actor.id)}</span>`}
                  </div>
                  <select class="m-select" data-m-lw-actor-channel-select="${esc(actor.id)}" ${ms.busy ? "disabled" : ""}>
                    <option value="">跟随团队默认路由</option>
                    ${missing ? `<option value="${esc(selId)}" selected>（已失效通道：${esc(selId)}）</option>` : ""}
                    ${(ms.channels || []).map((ch) => `<option value="${esc(ch.id)}" ${selId === ch.id ? "selected" : ""}>${esc(ch.providerId)} / ${esc(ch.model)}</option>`).join("")}
                  </select>
                </div>
              `;
            }).join("") : `<div class="m-cell"><span class="m-cell-sub">当前支线暂无已登场可选角色。</span></div>`}
          </div>
        `}
        ${ms.error ? `<div class="m-perm-notice" role="alert" style="color: var(--danger);">${esc(ms.error)}</div>` : ""}
        <div style="display: flex; gap: 8px; margin-top: 8px;">
          <button type="button" class="m-btn-secondary" style="flex: 1;" data-action="clear-lw-actor-models" ${ms.busy || ms.loading ? "disabled" : ""}>清空恢复默认</button>
          <button type="button" class="m-btn-primary" style="flex: 1;" data-action="save-lw-actor-models" ${ms.busy || ms.loading || !(ms.actors || []).length ? "disabled" : ""}>${ms.busy ? "保存中…" : "保存选模"}</button>
        </div>
      `;
    } else if (type === "ws-ai-settings") {
      const perms = host ? workshopPermissions : [{ id: "ask_all", label: "每次询问", sub: "每处改动都需确认" }, { id: "ask_major", label: "重大改动询问", sub: "小改直接应用，大改请示" }, { id: "auto", label: "全部自动", sub: "直接写入，可随时撤回" }];
      contentHTML = `<div class="m-group-title">改动权限</div><div class="m-card-group">${perms.map((p) => `<button type="button" class="m-cell" data-action="ws-set-perm" data-perm="${p.id}"><div class="m-cell-main"><span class="m-cell-title">${p.label}</span><span class="m-cell-sub">${p.sub}</span></div>${state.wsPermMode === p.id ? `<span class="m-tag m-tag--accent">已选</span>` : ""}</button>`).join("")}</div><div class="m-group-title">工坊模型</div><div class="m-card-group">${getEnabledModels().map((m) => `<button type="button" class="m-cell" data-action="pick-active-model" data-scope="ws" data-model-key="${esc(m.key)}"><div class="m-cell-main"><span class="m-cell-title">${esc(m.label)}</span><span class="m-cell-sub">${esc(m.providerName)}</span></div>${state.wsModelKey === m.key ? `<span class="m-tag m-tag--accent">当前</span>` : ""}</button>`).join("")}</div>`;
    } else if (type === "add-models") {
      const prov = state.providers.find((p) => p.id === state.addModelProviderId) || state.providers[0];
      const existingIds = new Set((prov.models || []).map((m) => (typeof m === "string" ? m : m?.id)).filter(Boolean));
      const discoverErr = String(state.modelDiscoverError || "").trim();
      const hasFetched = Array.isArray(state.fetchedCatalog[prov.id]) && state.fetchedCatalog[prov.id].length > 0;
      const rawCat = hasFetched
        ? state.fetchedCatalog[prov.id]
        : (hostMode && discoverErr
          ? []
          : [{ id: "deepseek-r1-0528", label: "DeepSeek R1", ctx: "128K" }, { id: "claude-opus-4", label: "Claude Opus 4", ctx: "200K" }, { id: "gemini-2.5-pro", label: "Gemini 2.5 Pro", ctx: "1M" }, { id: "gpt-4.1", label: "GPT-4.1", ctx: "1M" }]);
      const searchQ = String(state.addModelSearch || "").trim().toLowerCase();
      const cat = rawCat
        .map((item) => (typeof item === "string"
          ? { id: item, label: item, ctx: "" }
          : {
              id: String(item?.id || item?.model || "").trim(),
              label: String(item?.label || item?.name || item?.id || item?.model || "").trim(),
              ctx: String(item?.ctx || item?.contextWindow || "").trim()
            }))
        .filter((m) => m.id && (!searchQ || m.label.toLowerCase().includes(searchQ) || m.id.toLowerCase().includes(searchQ)));
      const errBanner = discoverErr
        ? `<div class="m-inline-notice" data-model-discover-error style="padding: 8px 10px; border-radius: 10px; background: var(--surface-muted); color: var(--text-secondary); font-size: 12px; line-height: 1.5; margin-bottom: 8px;">${esc(discoverErr)}</div>`
        : "";
      contentHTML = `${errBanner}<input id="m-add-model-search" class="m-search-input" placeholder="搜索自动拉取的模型……" value="${esc(state.addModelSearch)}">${state.addModelCustomOpen ? `<input id="m-add-model-custom" class="m-text-input" placeholder="直接输入自定义模型 ID（等价选中）……" value="${esc(state.addModelCustomVal)}">` : `<button type="button" class="m-btn-secondary" style="border-style: dashed; color: var(--accent);" data-action="add-model-open-custom">+ 自定义添加模型</button>`}<div class="m-model-grid">${cat.length ? cat.map((m) => { const exists = existingIds.has(m.id); const selected = state.addModelSelected.includes(m.id); return `<button type="button" class="m-model-tile ${selected ? "is-selected" : ""}" style="${exists ? "opacity: 0.5;" : ""}" data-action="${exists ? "" : "add-model-toggle"}" data-model-id="${esc(m.id)}"><strong style="font-size: 12.5px;">${esc(m.label)}</strong><span style="font-size: 11px; color: var(--text-muted);">${exists ? "已存在" : esc(m.ctx || "可用模型")}</span></button>`; }).join("") : `<div style="grid-column: 1 / -1; padding: 10px 4px; font-size: 12px; color: var(--text-muted); text-align: center;">暂未拉取到模型列表，可点击上方「+ 自定义添加模型」手动添加</div>`}</div><button type="button" class="m-btn-primary" data-action="add-model-confirm">添加模型</button>`;
    } else if (type === "ext-share") {
      const s = state.communityShares.find((x) => x.id === payload.shareId);
      if (s) contentHTML = `<div class="ws-hero-card"><img class="ws-hero-thumb" src="${esc(s.cover)}" alt="${esc(s.title)}"><div style="display: flex; flex-direction: column; gap: 5px;"><strong style="font-size: 15.5px;">${esc(s.title)}</strong><span style="font-size: 12px; color: var(--text-muted);">${esc(s.author)} · ↓ ${esc(s.downloads)}</span><div style="display: flex; gap: 5px; flex-wrap: wrap;">${(s.tags || []).map((t) => `<span class="m-tag">#${esc(t)}</span>`).join("")}</div></div></div><p style="margin: 0; font-size: 13px; line-height: 1.6; color: var(--text-secondary);">${esc(s.synopsis)}</p><button type="button" class="m-btn-primary" data-action="ext-install-share" data-share-id="${esc(s.id)}">${s.imported ? "已在书架中 · 去游玩" : "下载并添加到书架"}</button>`;
    } else if (type === "import" && hostMode) {
      contentHTML = `<div class="m-card-group">
        <button type="button" class="m-cell" data-action="trigger-local-import" data-kind="card" data-eng="st"><div class="m-cell-main"><span class="m-cell-title">SillyTavern · 经典酒馆游玩</span><span class="m-cell-sub">导入 PNG / JSON / CHARX，保留原版酒馆节奏与界面</span></div><span class="m-cell-right">${SVG.chevron}</span></button>
        <button type="button" class="m-cell" data-action="trigger-local-import" data-kind="card" data-eng="agent-tavern"><div class="m-cell-main"><span class="m-cell-title">Agent-Tavern · 长线深聊游玩</span><span class="m-cell-sub">导入 PNG / JSON / CHARX，保留原卡界面，更适合万条设定长线深聊</span></div><span class="m-cell-right">${SVG.chevron}</span></button>
        <button type="button" class="m-cell" data-action="trigger-lw-package-import"><div class="m-cell-main"><span class="m-cell-title">Living-World · 活世界作品包（.png / .rphpack）</span><span class="m-cell-sub">先检查作品包内容，确认后安全安装</span></div><span class="m-cell-right">${SVG.chevron}</span></button>
        ${state.host?.atRulesEnabled ? `<button type="button" class="m-cell" data-action="import-review-at"><div class="m-cell-main"><span class="m-cell-title">保留原卡并预览 Agent-Tavern 增强</span><span class="m-cell-sub">核对公式和人物归属，确认后另建增强版</span></div><span class="m-cell-right">${SVG.chevron}</span></button>` : ''}
        ${isExternalMigrationAvailable() ? `<button type="button" class="m-cell" data-action="open-external-migration"><div class="m-cell-main"><span class="m-cell-title">迁移外部聊天记录与资产（.jsonl / .json）</span><span class="m-cell-sub">先体检预览，再安全迁入聊天分支、世界书、正则或预设</span></div><span class="m-cell-right">${SVG.chevron}</span></button>` : ''}
        <button type="button" class="m-cell" data-action="import-portable-backup"><div class="m-cell-main"><span class="m-cell-title">恢复便携备份</span><span class="m-cell-sub">选择 ZIP，遇到同名内容时保留副本</span></div><span class="m-cell-right">${SVG.chevron}</span></button>
      </div>
      ${state.backupOpStatus ? `<div style="margin-top:8px;">${renderPortableBackupStatusHTML(state.backupOpStatus, esc)}</div>` : ''}`;
    } else if (type === "portable-backup-confirm") {
      const insp = payload?.inspection || {};
      const counts = insp.counts || insp.summary || {};
      const itemsText = typeof insp.summary === "string"
        ? insp.summary
        : `作品 ${Number(counts.works ?? insp.worksCount ?? 0)} 部 · 存档 ${Number(counts.sessions ?? insp.sessionsCount ?? 0)} 份`;
      contentHTML = `
        <div class="m-card-group" style="padding: 12px; display: flex; flex-direction: column; gap: 6px;">
          <strong style="font-size: 14px;">确认恢复便携备份</strong>
          <span style="font-size: 12.5px; color: var(--text-secondary);">文件：${esc(payload?.fileName || "便携备份.zip")}</span>
          <span style="font-size: 12px; color: var(--text-muted);">${esc(itemsText)} · 遇到同名内容将自动保留副本，不覆盖现有作品。</span>
        </div>
        ${state.backupOpStatus ? `<div style="margin-top:8px;">${renderPortableBackupStatusHTML(state.backupOpStatus, esc)}</div>` : ''}
        <div style="display: flex; flex-direction: column; gap: 8px; margin-top: 10px;">
          <button type="button" class="m-btn-primary" data-action="confirm-portable-backup-restore">确认恢复（同名保留副本）</button>
          <button type="button" class="m-btn-secondary" data-action="close-sheet">取消</button>
        </div>
      `;
    } else if (type === "lw-package-confirm") {
      const p = payload || {};
      const displayTitle = p.title || p.fileName || "LW 作品包";
      const tags = Array.isArray(p.tags) ? p.tags.slice(0, 6) : [];
      const openingCount = Array.isArray(p.openings) ? p.openings.length : 0;
      contentHTML = `
        <div class="ws-hero-card">
          ${p.coverUrl ? `<img class="ws-hero-thumb" src="${esc(p.coverUrl)}" alt="${esc(displayTitle)} 封面预览">` : ""}
          <div style="display: flex; flex-direction: column; gap: 5px; min-width: 0; flex: 1;">
            <strong style="font-size: 15px; overflow-wrap: anywhere;">${esc(displayTitle)}</strong>
            <span style="font-size: 12px; color: var(--text-muted);">${esc(p.author || "Living-World 作品")}${openingCount ? ` · ${openingCount} 个开局` : ""}</span>
            ${tags.length ? `<div style="display: flex; gap: 5px; flex-wrap: wrap;">${tags.map((t) => `<span class="m-tag">#${esc(t)}</span>`).join("")}</div>` : ""}
          </div>
        </div>
        ${p.synopsis ? `<p style="margin: 8px 0 0; font-size: 12.5px; line-height: 1.55; color: var(--text-secondary); display: -webkit-box; -webkit-line-clamp: 4; -webkit-box-orient: vertical; overflow: hidden;">${esc(p.synopsis)}</p>` : ""}
        <div class="m-card-group" style="padding: 10px 12px; margin-top: 8px; display: flex; flex-direction: column; gap: 4px;">
          <span style="font-size: 12px; color: var(--text-secondary);">${esc(p.summary || "已完成流式体检，等待确认安装")}</span>
          <span style="font-size: 11.5px; color: var(--text-muted);">安装前已完成内容与安全检查，不会覆盖已有同名作品。</span>
        </div>
        <div style="display: flex; flex-direction: column; gap: 8px; margin-top: 10px;">
          <button type="button" class="m-btn-primary" data-action="confirm-lw-package-install">确认安装作品包</button>
          <button type="button" class="m-btn-secondary" data-action="close-sheet">取消</button>
        </div>
      `;
    } else if (type === "card-import-preflight") {
      const p = payload || {};
      const preflightReady = p.preflight ? p.preflight.state === 'ready' : (p.state === 'ready' || Boolean(p.recommendation));
      const pv = preflightReady && p.preview && typeof p.preview === "object" ? p.preview : null;
      const pngSel = formatPngImportSelection(p.preflight || (preflightReady ? { state: 'ready', nativeCard: p.nativeCard === true, preview: pv } : null));
      const rec = p.recommendation || {};
      const sel = p.selectedRuntime;
      const isJsonCard = /\.json$/i.test(p.file?.name || p.rawFile?.name || p.fileName || "");
      const wbLocked = Boolean(p.receipt || p.remoteLocked);
      const wbFile = p.stWorldbookFile || null;
      const pvTitle = (typeof pv?.title === "string" && pv.title.trim()) ? pv.title.trim() : (p.fileName || "角色卡");
      const pvAuthor = typeof pv?.author === "string" ? pv.author.trim() : "";
      const pvDesc = typeof pv?.description === "string" ? pv.description.trim().slice(0, 1200) : "";
      const pvTags = Array.isArray(pv?.tags) ? [...new Set(pv.tags.map((t) => String(t || "").trim()).filter(Boolean))] : [];
      const metaChips = [];
      const pushChip = (s) => { const c = String(s || "").trim(); if (c && !metaChips.includes(c)) metaChips.push(c); };
      const readNonNegInt = (v) => (typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : null);
      const wbChipRe = /^世界书\s*\d+\s*条(?:（启用\s*\d+\s*条）)?$/;
      if (preflightReady) {
        const wbTotal = readNonNegInt(rec.worldbookTotal) ?? readNonNegInt(pv?.worldbookEntries);
        const wbEnabled = readNonNegInt(rec.worldbookEnabled);
        if (wbTotal !== null && wbEnabled !== null) {
          if (wbTotal > 0 || wbEnabled > 0) {
            pushChip(wbTotal !== wbEnabled ? `世界书 ${wbTotal} 条（启用 ${wbEnabled} 条）` : `世界书 ${wbTotal} 条`);
          }
        } else if (wbTotal !== null && wbTotal > 0) {
          pushChip(`世界书 ${wbTotal} 条`);
        } else if (wbEnabled !== null && wbEnabled > 0) {
          pushChip(`世界书 ${wbEnabled} 条`);
        }
      }
      if (Number.isFinite(Number(pv?.regexCount)) && Number(pv.regexCount) > 0) pushChip(`正则 ${Number(pv.regexCount)} 条`);
      if (Number.isFinite(Number(pv?.openingCount)) && Number(pv.openingCount) > 0) pushChip(`开场白 ${Number(pv.openingCount)} 个`);
      (rec.featureChips || []).forEach((ch) => {
        if (!wbChipRe.test(String(ch).trim())) pushChip(ch);
      });
      contentHTML = `
        <div class="m-card-group" data-direct-play-recommendation style="padding: 12px; display: flex; flex-direction: column; gap: 6px;">
          <strong style="font-size: 14.5px; overflow-wrap:anywhere;">${esc(pvTitle)}</strong>
          ${(pvAuthor || pvTags.length) ? `
            <div style="display: flex; align-items: center; gap: 6px; overflow-x: auto; white-space: nowrap; scrollbar-width: none;">
              ${pvAuthor ? `<span class="m-tag">${esc(pvAuthor)}</span>` : ""}
              ${pvTags.map((t) => `<span class="m-tag">#${esc(t)}</span>`).join("")}
            </div>
          ` : ""}
          <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap;">
            ${p.recommendation ? `<span class="m-tag m-tag--accent">直玩推荐：${esc(rec.engineLabel)}</span>` : `<span role="status" data-import-preflight="${esc(p.state)}">${esc(p.message)}</span><button type="button" class="m-pill-btn" data-action="retry-card-preflight" ${p.retrying ? "disabled" : ""}>${p.retrying ? "重试中…" : "重试推荐"}</button>`}
            ${metaChips.map((ch) => `<span class="m-tag">${esc(ch)}</span>`).join("")}
          </div>
          ${pvDesc ? `<details class="m-preflight-desc"><summary class="m-preflight-desc-clamp">${esc(pvDesc)}</summary><div class="m-preflight-desc-full">${esc(pvDesc)}</div></details>` : ""}
          ${rec.reason ? `<span style="font-size: 12.5px; color: var(--text-secondary); line-height: 1.5;">${esc(rec.reason)}</span>` : ""}
          ${(rec.compatibility || []).length ? `<span style="font-size: 12px; color: var(--clay, #b45309);">兼容提醒：${esc(rec.compatibility.join("；"))}</span>` : ""}
          ${pngSel ? `<div role="status" data-png-import-selection data-png-selection-count="${pngSel.count}" data-png-selection-index="${pngSel.selectedIndex}" data-png-selection-carrier="${esc(pngSel.carrier)}" data-png-selection-different="${String(pngSel.different)}" style="font-size: 12px; color: var(--text-secondary); line-height: 1.5; padding: 6px 8px; border-radius: 8px; background: var(--bg-surface, rgba(127,127,127,0.08));"><strong>PNG 选稿说明：</strong>${esc(pngSel.text)}</div>` : ""}
          <span style="font-size: 11.5px; color: var(--text-muted);">ST 保留原版酒馆节奏；AT 同样保留原卡界面，更适合万条设定长线深聊。下方可随时手动切换目标引擎。</span>
        </div>
        ${renderRemoteIntent(p.preflight)}
        <div class="m-card-group" style="margin-top: 8px;">
          <button type="button" class="m-cell" data-action="preflight-select-engine" data-runtime="sillytavern" ${wbLocked ? "disabled" : ""} style="${sel === "sillytavern" ? "background: color-mix(in srgb, var(--accent) 8%, var(--bg-elevated));" : ""}">
            <div class="m-cell-main"><span class="m-cell-title">SillyTavern（经典酒馆）</span><span class="m-cell-sub">保留原版酒馆节奏、V2/V3 面板、正则与世界书原貌</span></div>
            ${sel === "sillytavern" ? `<span style="color: var(--accent);">${SVG.check}</span>` : ""}
          </button>
          <button type="button" class="m-cell" data-action="preflight-select-engine" data-runtime="agent-tavern" ${wbLocked ? "disabled" : ""} style="${sel === "agent-tavern" ? "background: color-mix(in srgb, var(--accent) 8%, var(--bg-elevated));" : ""}">
            <div class="m-cell-main"><span class="m-cell-title">Agent-Tavern（长线深聊）</span><span class="m-cell-sub">同样保留原卡界面，更适合万条设定长线深聊与记忆管理</span></div>
            ${sel === "agent-tavern" ? `<span style="color: var(--accent);">${SVG.check}</span>` : ""}
          </button>
        </div>
        ${sel === "sillytavern" && isJsonCard ? `
        <div class="m-card-group" data-st-worldbook-picker style="margin-top: 8px; padding: 10px 12px; display: flex; flex-direction: column; gap: 6px;">
          <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px;">
            <span style="font-size: 13px; font-weight: 600;">外挂世界书（可选，仅 ST JSON 卡）</span>
            <div style="display: flex; gap: 6px; flex-shrink: 0;">
              ${wbFile ? `<button type="button" class="m-pill-btn" data-action="preflight-clear-worldbook" ${wbLocked ? "disabled" : ""}>移除</button>` : ""}
              <button type="button" class="m-pill-btn is-accent" data-action="preflight-pick-worldbook" ${wbLocked ? "disabled" : ""}>${wbFile ? "重选" : "附带世界书"}</button>
            </div>
          </div>
          <span style="font-size: 12px; color: var(--text-secondary); overflow-wrap: anywhere;">${wbFile ? `已附带：${esc(wbFile.name)}` : "未附带外部世界书（.json）。如该卡配套独立世界书可在此一并导入。"}</span>
        </div>` : ""}
        ${renderAtAuthorStateOptInHTML(p, {
          runtimeId: sel,
          esc,
          mobile: true,
          actionAttr: 'preflight-toggle-at-author-state',
          openingCount: p.preflight?.openingCount ?? null,
          groupOpeningCount: p.preflight?.groupOpeningCount ?? null
        })}
      `;
      footerHTML = `
        <div class="m-grid-2">
          <button type="button" class="m-btn-secondary" data-action="close-sheet">取消</button>
          <button type="button" class="m-btn-primary" ${sel ? "" : "disabled"} data-action="confirm-preflight-card-import">确认导入</button>
        </div>
      `;
    } else if (type === "import-complete") {
      const card = state.cards.find((x) => x.id === payload?.cardId);
      const rec = payload?.receipt || {};
      const warnings = Array.isArray(payload?.warnings) ? payload.warnings : [];
      const sys = card ? getSystem(card.systemId) : null;
      const engineName = sys?.name || (rec.runtimeId === "agent-tavern" ? "Agent-Tavern" : "SillyTavern");
      const depHealth = rec.dependencyHealth || card?.dependencyHealth || null;
      const depNote = depHealth && depHealth.status && depHealth.status !== "matched"
        ? (depHealth.summary || "检测到部分外部依赖或脚本，开玩后可在卡片详情核对。")
        : "基础结构检查通过，可直接开始游玩。";
      contentHTML = `
        <div class="ws-hero-card">
          ${card?.cover ? `<img class="ws-hero-thumb" src="${esc(card.cover)}" alt="${esc(card.title || rec.title || "导入作品")}">` : ""}
          <div style="display: flex; flex-direction: column; gap: 5px; min-width: 0; flex: 1;">
            <strong style="font-size: 15.5px; overflow-wrap: anywhere;">${esc(card?.title || rec.title || "已导入作品")}</strong>
            <div style="display: flex; gap: 5px; flex-wrap: wrap;">
              <span class="m-tag m-tag--accent">${esc(engineName)}</span>
              ${Array.isArray(card?.greetings) && card.greetings.length ? `<span class="m-tag">${card.greetings.length} 个开场</span>` : ""}
              ${Array.isArray(card?.worldbook) && card.worldbook.length ? `<span class="m-tag">世界书 ${card.worldbook.length} 条</span>` : ""}
              ${rec.stWorldbook?.id ? `<span class="m-tag" data-st-worldbook-receipt>已导入外挂世界书：${esc(rec.stWorldbook.id)} · ${esc(rec.stWorldbook.entryCount)} 条</span>` : ""}
            </div>
            <span style="font-size: 12px; color: var(--text-secondary); line-height: 1.45;">${esc(depNote)}</span>
          </div>
        </div>
        ${rec.atAuthorState ? `<div class="m-perm-notice is-calm" data-at-author-state-receipt style="margin-top: 8px;">${esc(describeAtAuthorStateReceipt(rec).summary)}</div>` : ""}
        ${warnings.length ? `<div class="m-pending-banner" data-import-warnings style="margin-top: 8px; color: var(--clay, #b45309);">导入提醒：${esc(warnings.join("；"))}</div>` : ""}
      `;
      footerHTML = `
        <div class="m-grid-2">
          <button type="button" class="m-btn-secondary" data-action="close-sheet">留在书架</button>
          ${card ? `<button type="button" class="m-btn-primary" data-action="import-complete-play" data-card-id="${esc(card.id)}">立即开始游玩</button>` : ""}
        </div>
      `;
    } else if (type === "import") {
      contentHTML = `
        <div class="m-card-group">
          <button type="button" class="m-cell" data-action="trigger-local-import" data-kind="card"><div class="m-cell-main"><span class="m-cell-title">本地文件预检示例（PNG / JSON / CHARX）</span><span class="m-cell-sub">仅按文件名在本页演示预检界面，不解析内容或持久入库</span></div><span class="m-cell-right">${SVG.chevron}</span></button>
          <button type="button" class="m-cell" data-action="trigger-local-import" data-kind="zip"><div class="m-cell-main"><span class="m-cell-title">导入电脑端便携备份（ZIP）</span><span class="m-cell-sub">一键把桌面端作品、存档与记忆同步到手机</span></div><span class="m-cell-right">${SVG.chevron}</span></button>
        </div>
        <button type="button" class="m-btn-secondary" style="width: 100%;" data-action="demo-import-card">一键导入示例角色卡（体验完整流程）</button>
      `;
    } else if (type === "danger-confirm") {
      const p = payload || {};
      contentHTML = `
        <p style="margin: 0; font-size: 14px; line-height: 1.6; color: var(--text-secondary);">${esc(p.message || "确认执行此操作？")}</p>
        <div class="m-grid-2" style="margin-top: 8px;">
          <button type="button" class="m-btn-secondary" data-action="close-sheet">取消</button>
          <button type="button" class="m-btn-danger" data-action="danger-confirm-exec">${esc(p.confirmLabel || "确认删除")}</button>
        </div>
      `;
    } else if (type === "bgm-tag-prompt") {
      const p = payload || {};
      const quickTags = ["日常", "战斗", "雨夜", "悬疑"];
      contentHTML = `
        <span style="font-size: 12.5px; color: var(--text-muted); overflow-wrap: anywhere;">音频：${esc(p.fileName || "本地音频")}</span>
        <div style="display: flex; gap: 6px; flex-wrap: wrap;">
          ${quickTags.map((t) => `<button type="button" class="m-chip ${(p.tag || "日常") === t ? "is-active" : ""}" data-action="bgm-tag-pick" data-tag="${esc(t)}">${esc(t)}</button>`).join("")}
        </div>
        <div class="m-field">
          <label class="m-label" for="m-bgm-tag-input">自定义场景标签</label>
          <input id="m-bgm-tag-input" class="m-text-input" maxlength="24" value="${esc(p.tag || "日常")}" placeholder="例如：日常、战斗、雨夜">
        </div>
        <div class="m-grid-2" style="margin-top: 4px;">
          <button type="button" class="m-btn-secondary" data-action="close-sheet">取消</button>
          <button type="button" class="m-btn-primary" data-action="bgm-tag-confirm">确认导入</button>
        </div>
      `;
    }
    sheetEl.innerHTML = `<div class="m-sheet-handle"></div><div class="m-sheet-head"><h2 class="m-sheet-title">${esc(title || "")}</h2><button type="button" class="m-icon-btn" data-action="close-sheet" aria-label="关闭">${SVG.close}</button></div><div class="m-sheet-body">${contentHTML}</div>${footerHTML ? `<div class="m-sheet-foot" data-sheet-foot>${footerHTML}</div>` : ""}`;
    if (type === 'play-more') bindTemplateSwitch(sheetEl, state.host?.snapshots?.[payload.cardId || state.activeCardId]);

    if (type === 'card-import-preflight') {
      const intent = sheetEl.querySelector('[data-remote-intent]');
      if (intent) {
        intent.checked = payload.remoteChecked === true;
        intent.disabled = Boolean(payload.receipt || payload.remoteLocked);
        intent.addEventListener('change', () => { payload.remoteChecked = intent.checked; });
      }
    }
    const pager = qs("#m-tray-pager", sheetEl);
    if (pager) {
      const updateDots = () => {
        const w = pager.clientWidth || 1;
        const idx = Math.max(0, Math.round(pager.scrollLeft / w));
        sheetEl.querySelectorAll(".m-tray-dot").forEach((dot, i) => {
          dot.classList.toggle("is-active", i === idx);
          dot.setAttribute("aria-selected", i === idx ? "true" : "false");
        });
      };
      pager.addEventListener("scroll", updateDots, { passive: true });
      pager.addEventListener("wheel", (ev) => {
        const delta = Math.abs(ev.deltaX) > Math.abs(ev.deltaY) ? ev.deltaX : ev.deltaY;
        if (!delta) return;
        ev.preventDefault();
        const w = pager.clientWidth || 1;
        const cur = Math.round(pager.scrollLeft / w);
        const maxIdx = Math.max(0, Number(pager.getAttribute("data-page-count") || 1) - 1);
        const next = Math.max(0, Math.min(maxIdx, cur + (delta > 0 ? 1 : -1)));
        pager.scrollTo({ left: next * w, behavior: "smooth" });
      }, { passive: false });

      let dragStartX = 0;
      let dragStartScroll = 0;
      let dragging = false;
      let dragMoved = false;
      pager.addEventListener("pointerdown", (ev) => {
        if (ev.pointerType === "touch") return;
        dragging = true;
        dragMoved = false;
        dragStartX = ev.clientX;
        dragStartScroll = pager.scrollLeft;
        pager.classList.add("is-dragging");
      });
      pager.addEventListener("pointermove", (ev) => {
        if (!dragging) return;
        const dx = ev.clientX - dragStartX;
        if (Math.abs(dx) > 6) dragMoved = true;
        pager.scrollLeft = dragStartScroll - dx;
      });
      const finishDrag = () => {
        if (!dragging) return;
        dragging = false;
        pager.classList.remove("is-dragging");
        const w = pager.clientWidth || 1;
        const idx = Math.max(0, Math.round(pager.scrollLeft / w));
        pager.scrollTo({ left: idx * w, behavior: "smooth" });
        updateDots();
      };
      pager.addEventListener("pointerup", finishDrag);
      pager.addEventListener("pointercancel", finishDrag);
      pager.addEventListener("pointerleave", finishDrag);
      pager.addEventListener("click", (ev) => {
        if (dragMoved) {
          ev.preventDefault();
          ev.stopPropagation();
          dragMoved = false;
        }
      }, true);
    }
    syncAllRangeProgress(sheetEl);
  }

  function renderTopDropdownLayer() {
    const layer = qs("#m-top-dropdown-layer");
    const html = renderTopDropdownOverlay();
    if (layer) {
      layer.hidden = !html;
      layer.innerHTML = html;
      layer.classList.toggle("is-open", Boolean(html));
    }
    const engBtn = qs('#m-screen [data-action="open-play-engine-sheet"]');
    if (engBtn) {
      const open = state.topDropdown === "play-engine";
      engBtn.setAttribute("aria-expanded", String(open));
      const spans = engBtn.querySelectorAll("span");
      if (spans.length >= 2) spans[1].textContent = open ? "▴" : "▾";
    }
    const colBtn = qs('#m-screen [data-action="open-collections-dropdown"]');
    if (colBtn) {
      const open = state.topDropdown === "play-collections";
      colBtn.setAttribute("aria-expanded", String(open));
      colBtn.classList.toggle("is-active", open);
    }
    const wsSubBtn = qs('#m-screen [data-action="open-ws-sub-dropdown"]');
    if (wsSubBtn) wsSubBtn.setAttribute("aria-expanded", String(state.topDropdown === "ws-sub"));
    const wsEngBtn = qs('#m-screen [data-action="open-ws-engine-picker"]');
    if (wsEngBtn) wsEngBtn.setAttribute("aria-expanded", String(state.topDropdown === "ws-engine"));
  }

  function renderTopDropdownOverlay() {
    if (!state.topDropdown) return "";
    if (state.topDropdown === "play-engine") {
      const opts = [
        { id: "all", label: "全部引擎", sub: `${getVisibleCards().length} 部作品` },
        { id: "st", label: "SillyTavern", sub: "经典酒馆角色卡" },
        { id: "coop", label: "Living-World", sub: "Living-World 作品" },
        { id: "agent-tavern", label: "Agent-Tavern", sub: "长线深聊作品" }
      ];
      return `
        <div class="m-top-drop-scrim" data-action="close-top-dropdown"></div>
        <div class="m-top-dropdown" role="menu" aria-label="筛选游玩引擎" style="left: 96px;">
          ${opts.map((o) => `
            <button type="button" class="m-top-drop-item ${state.playEngineFilter === o.id ? "is-active" : ""}" data-action="set-play-engine-filter" data-eng="${o.id}">
              <div class="m-cell-main"><span class="m-cell-title" style="font-size: 13.5px;">${o.label}</span><span class="m-cell-sub" style="font-size: 11.5px;">${o.sub}</span></div>
              ${state.playEngineFilter === o.id ? `<span style="color: var(--accent); display: inline-flex;">${SVG.check}</span>` : ""}
            </button>
          `).join("")}
        </div>
      `;
    }
    if (state.topDropdown === "play-collections") {
      return `
        <div class="m-top-drop-scrim" data-action="close-top-dropdown"></div>
        <div class="m-top-dropdown" role="menu" aria-label="管理作品分组" style="top: 96px; left: 12px; right: 12px; width: auto; padding: 10px;">
          <div style="display: flex; gap: 6px; margin-bottom: 8px;">
            <input id="m-new-col-input" class="m-text-input" style="padding: 7px 10px; font-size: 13px;" placeholder="输入新分组名称……">
            <button type="button" class="m-pill-btn is-primary" style="flex: none;" data-action="create-collection">新建</button>
          </div>
          <div class="m-card-group">
            ${state.collections.map((col) => `
              <div class="m-cell" style="min-height: 42px; padding: 7px 10px;">
                <div class="m-cell-main"><span class="m-cell-title" style="font-size: 13.5px;">${esc(col.name)}</span><span class="m-cell-sub" style="font-size: 11px;">${col.cardIds.length} 张作品</span></div>
                <div style="display: flex; gap: 5px;">
                  <button type="button" class="m-pill-btn is-accent" style="min-height: 26px; font-size: 11.5px;" data-action="start-edit-collection" data-col-id="${esc(col.id)}">勾选作品</button>
                  ${!col.builtIn ? `<button type="button" class="m-line-icon-btn m-line-icon-btn--danger" style="width: 28px; height: 28px;" data-action="delete-collection" data-col-id="${esc(col.id)}" aria-label="删除分组">${SVG.trash}</button>` : ""}
                </div>
              </div>
            `).join("")}
          </div>
        </div>
      `;
    }
    if (state.topDropdown === "ws-sub") {
      const r = currentRoute();
      const curSub = r && r.params && r.params.sub;
      const mods = [
        ["basic", "基本信息"], ["greetings", "开场白"], ["worldbook", "世界书"],
        ["regex", "局部正则"], ["scripts", "角色脚本"], ["vars", "变量与素材"],
        ["health", "静态体检"], ["versions", "版本快照"]
      ];
      return `
        <div class="m-top-drop-scrim" data-action="close-top-dropdown"></div>
        <div class="m-top-dropdown" role="menu" aria-label="切换工坊模块" style="left: 50%; transform: translateX(-50%); width: 210px;">
          ${mods.map(([id, lbl]) => `
            <button type="button" class="m-top-drop-item ${curSub === id ? "is-active" : ""}" data-action="switch-ws-sub" data-sub="${id}">
              <span class="m-cell-title" style="font-size: 13.5px;">${lbl}</span>
              ${curSub === id ? `<span style="color: var(--accent); display: inline-flex;">${SVG.check}</span>` : ""}
            </button>
          `).join("")}
        </div>
      `;
    }
    if (state.topDropdown === "ws-group") {
      const wsCustomGroups = Array.isArray(state.wsCustomGroups) ? state.wsCustomGroups : [];
      const curG = state.wsActiveCollectionId || "all";
      const opts = [
        { id: "all", label: "全部", sub: "查看当前引擎全部草稿与作品" },
        { id: "__creations__", label: "我的创作", sub: "新建与独立改编草稿" },
        { id: "__works__", label: "作品库", sub: "直接微调原卡（改前自动留快照）" },
        ...wsCustomGroups.map((g) => ({ id: g.id, label: g.name, sub: "自定义分组" }))
      ];
      return `
        <div class="m-top-drop-scrim" data-action="close-top-dropdown"></div>
        <div class="m-top-dropdown" role="menu" aria-label="切换工坊分组" style="left: 56px; min-width: 210px;">
          ${opts.map((o) => `
            <button type="button" class="m-top-drop-item ${curG === o.id ? "is-active" : ""}" data-action="select-ws-group" data-group-id="${esc(o.id)}">
              <div class="m-cell-main"><span class="m-cell-title" style="font-size: 13.5px;">${esc(o.label)}</span><span class="m-cell-sub" style="font-size: 11px;">${esc(o.sub)}</span></div>
              ${curG === o.id ? `<span style="color: var(--accent); display: inline-flex;">${SVG.check}</span>` : ""}
            </button>
          `).join("")}
          ${(() => {
            const activeEngId = state.wsEngineId === "agent-tavern" ? "agent-tavern" : state.wsEngineId === "coop" ? "coop" : "st";
            const curWsCard = state.cards.find((c) => c.id === state.wsCardId && c.systemId === activeEngId)
              || state.cards.find((c) => c.systemId === activeEngId)
              || state.cards.find((c) => c.id === state.wsCardId);
            if (!curWsCard || !wsCustomGroups.length) return "";
            return `
              <div style="padding: 6px 12px 2px; font-size: 11px; color: var(--text-muted); border-top: 1px solid var(--border-subtle);">将「${esc(curWsCard.title)}」归入分组</div>
              ${wsCustomGroups.map((g) => {
                const assigned = (state.wsCardGroupMap?.[curWsCard.id] || "") === g.id;
                return `
                  <button type="button" class="m-top-drop-item ${assigned ? "is-active" : ""}" data-action="assign-card-ws-group" data-group-id="${esc(g.id)}" data-card-id="${esc(curWsCard.id)}">
                    <span class="m-cell-title" style="font-size: 13px;">${assigned ? "✓ " : ""}${esc(g.name)}</span>
                    <span style="font-size: 11px; color: var(--text-muted);">${assigned ? "移出" : "归入"}</span>
                  </button>
                `;
              }).join("")}
            `;
          })()}
          <button type="button" class="m-top-drop-item" style="color: var(--accent); border-top: 1px solid var(--border-subtle);" data-action="create-ws-custom-group">
            <span class="m-cell-title" style="font-size: 13px; color: var(--accent);">+ 新建自定义分组</span>
          </button>
        </div>
      `;
    }
    if (state.topDropdown === "ws-engine") {
      const opts = workshopEngineOptions();
      return `
        <div class="m-top-drop-scrim" data-action="close-top-dropdown"></div>
        <div class="m-top-dropdown" role="menu" aria-label="选择工坊引擎" style="left: 96px;">
          ${opts.map((o) => `
            <button type="button" class="m-top-drop-item ${state.wsEngineId === o.id ? "is-active" : ""}" data-action="ws-select-engine" data-eng="${o.id}">
              <div class="m-cell-main"><span class="m-cell-title" style="font-size: 13.5px;">${o.label}</span><span class="m-cell-sub" style="font-size: 11.5px;">${o.sub}</span></div>
              ${state.wsEngineId === o.id ? `<span style="color: var(--accent); display: inline-flex;">${SVG.check}</span>` : ""}
            </button>
          `).join("")}
        </div>
      `;
    }
    return "";
  }

  function workshopEngineOptions() {
    return [
      { id: "agent", label: "通用 Agent", sub: "不绑定作品的创作对话" },
      { id: "st", label: "ST · SillyTavern", sub: "角色卡、世界书与原作界面" },
      { id: "agent-tavern", label: "AT · Beta", sub: "按需查阅设定与长局记忆" },
      { id: "coop", label: "LWN · 活世界", sub: "多角色互动 · 技术预览" }
    ].filter(item => item.id === "agent" || state.systems.some(s => s.id === item.id && !s.phaseHidden && s.installed !== false));
  }

  function renderCenterModalOverlay() {
    if (!state.centerModal || state.centerModal.type !== "msg-actions") return "";
    const card = getCard(state.activeCardId);
    const msg = (card.messages || []).find((m) => m.id === state.centerModal.msgId);
    const isUser = msg && msg.role === "user";
    const ops = isUser
      ? [["edit", "编辑本楼"], ["fork", "从此分叉"], ["copy", "复制正文"], ["delete", "删除本楼"]]
      : [["regen", "重生成"], ["edit", "编辑本楼"], ["fork", "从此分叉"], ["copy", "复制正文"], ["tts", "语音朗读"], ["translate", "分段翻译"], ["image", "生成配图"], ["delete", "删除本楼"]];
    return `
      <div class="m-center-scrim" data-action="close-center-modal">
        <div class="m-center-card" role="dialog" aria-modal="true" aria-label="消息操作面板" data-stop-close="1">
          <div class="m-center-card-head">
            <span>第 #${(msg && msg.floor) || 1} 层操作</span>
            <button type="button" class="m-icon-btn" style="width: 28px; height: 28px;" data-action="close-center-modal" aria-label="关闭">${SVG.close}</button>
          </div>
          <div class="m-msg-sheet-grid">
            ${ops.filter(([op]) => op !== 'regen' || card.protocol !== 'lw-work/v1').map(([op, lbl]) => `<button type="button" class="m-msg-sheet-btn" data-action="msg-op" data-op="${op}"><span>${lbl}</span></button>`).join("")}
          </div>
        </div>
      </div>
    `;
  }

  // ==================== MASTER RENDER ====================
  function computePlayStreamSignature(card, story) {
    const content = story.cloneNode(true);
    content.querySelectorAll('.m-msg-head-right, .m-msg-bar').forEach(node => node.replaceChildren());
    content.querySelectorAll('.story-msg, .m-msg-plugin-trigger').forEach(node => {
      node.className = node.className.split(/\s+/).filter(name => name && name !== 'has-pop-open' && name !== 'is-open' && name !== 'is-revealed').join(' ');
    });
    return JSON.stringify([card.id, card.sessionId, state.readingMode, content.innerHTML]);
  }
  function updatePlayRoom(screen, cardId, savedDraft) {
    syncActiveTurnStateChangesInspector();
    const key = state.host?.playDraftKeyFor ? state.host.playDraftKeyFor(cardId) : draftKey(state.host?.snapshots?.[cardId], cardId);
    const previousInput = screen.querySelector('#m-play-input');
    const sameInputKey = Boolean(previousInput && previousInput.dataset.draftKey === key);
    const storedDraft = state.host?.readPlayDraft ? state.host.readPlayDraft(cardId).text : state.playDraftByCard?.[key];
    const draft = savedDraft ?? (sameInputKey ? previousInput.value : storedDraft) ?? '';
    const next = document.createElement('div');
    next.innerHTML = renderPlayRoom(cardId);
    const story = next.querySelector('#m-story-scroll');
    const previous = screen.querySelector('#m-story-scroll');
    const signature = computePlayStreamSignature(getCard(cardId), story);
    const preserveInputNode = Boolean(previous && previous.dataset.cardSession === key && previousInput);
    if (!previous || previous.dataset.cardSession !== key) {
      screen.replaceChildren(...next.childNodes);
      story.dataset.cardSession = key;
    } else {
      // 故事节点原位保留，不能暂时移走 iframe 再插回（这也会重载）。
      const messages = [...story.querySelectorAll('.story-msg')];
      const ids = new Set(messages.map(node => node.dataset.msgId));
      const retained = new Map([...previous.querySelectorAll('.story-msg')].map(node => [node.dataset.msgId, node]));
      const stream = previous.querySelector('.story-stream');
      const nextStream = story.querySelector('.story-stream');
      const permission = nextStream?.querySelector(':scope > .m-perm-notice');
      stream.querySelector(':scope > .m-perm-notice')?.remove();
      if (permission) stream.prepend(permission);
      let following = stream.querySelector(':scope > .story-choices');
      for (const message of messages.reverse()) {
        const current = retained.get(message.dataset.msgId);
        if (!current) {
          stream.insertBefore(message, following);
          following = message;
          continue;
        }
        following = current;
        current.className = message.className;
        current.dataset.floor = message.dataset.floor;
        const prose = current.querySelector('.story-prose'), nextProse = message.querySelector('.story-prose');
        const projected = nextProse.hasAttribute('data-at-projection');
        const cardRuntimeId = getCard(cardId)?.runtimeId;
        const nextTrView = nextProse.getAttribute('data-translation-view');
        const nextMediaLayoutMode = nextProse.getAttribute('data-media-layout-mode');
        const nextDisplayRev = nextProse.getAttribute('data-display-revision');
        const stRetiringSlotsToPlain = !projected
          && cardRuntimeId !== 'agent-tavern'
          && !prose.hasAttribute('data-at-projection')
          && (nextTrView === 'original' || nextTrView === 'translated' || nextMediaLayoutMode === 'blocks')
          && Boolean(prose.querySelector(':scope > .m-st-panel-slot, :scope > .m-st-html-slot'));
        const canPatchProse = !projected && (
          prose.hasAttribute('data-at-projection')
          || stRetiringSlotsToPlain
          || !prose.querySelector('iframe,.rph-author-panel-shell,.m-panel-hibernated,.m-st-panel-slot,.m-st-html-slot')
        );
        if (canPatchProse) {
          if (prose.className !== nextProse.className) prose.className = nextProse.className;
          if (prose.innerHTML !== nextProse.innerHTML) prose.innerHTML = nextProse.innerHTML;
          if (nextTrView) prose.setAttribute('data-translation-view', nextTrView);
          else prose.removeAttribute('data-translation-view');
          if (nextMediaLayoutMode) prose.setAttribute('data-media-layout-mode', nextMediaLayoutMode);
          else prose.removeAttribute('data-media-layout-mode');
          if (nextDisplayRev !== null) prose.setAttribute('data-display-revision', nextDisplayRev);
          else prose.removeAttribute('data-display-revision');
        }
        prose.toggleAttribute('data-at-projection', projected);
        if (signature === lastPlayStreamSignature) {
          const actions = current.querySelector('.m-msg-bar'), nextActions = message.querySelector('.m-msg-bar');
          if (actions && nextActions && actions.innerHTML !== nextActions.innerHTML) actions.replaceChildren(...nextActions.childNodes);
          continue;
        }
        // 楼层数据和操作栏可更新，唯独持有 iframe 的 prose 不移走。
        for (const child of [...current.childNodes]) if (child !== prose) child.remove();
        let afterProse = false;
        for (const child of [...message.childNodes]) {
          if (child === nextProse) { afterProse = true; continue; }
          if (afterProse) current.append(child); else current.insertBefore(child, prose);
        }
      }
      for (const current of previous.querySelectorAll('.story-msg')) if (!ids.has(current.dataset.msgId)) current.remove();
      const oldButton = stream.querySelector('.m-load-earlier-btn');
      const nextButton = story.querySelector('.m-load-earlier-btn');
      if (nextButton && oldButton) oldButton.replaceWith(nextButton);
      else if (nextButton) stream.insertBefore(nextButton, following);
      else oldButton?.remove();
      stream.querySelector(':scope > .story-choices')?.remove();
      const streamChoices = nextStream?.querySelector(':scope > .story-choices');
      if (streamChoices) stream.append(streamChoices);
      const nextInput = next.querySelector('#m-play-input');
      if (preserveInputNode && nextInput) {
        previousInput.placeholder = nextInput.placeholder;
        nextInput.replaceWith(previousInput);
      }
      const stageHost = screen.querySelector('#m-lw-stage-v2-host');
      for (const node of [...screen.childNodes]) {
        if (node !== previous && node !== stageHost && !node.hasAttribute?.('data-rph-author-notice-slot')) node.remove();
      }
      let afterStory = false;
      for (const node of [...next.childNodes]) {
        if (node === story) { afterStory = true; continue; }
        if (stageHost && node.id === 'm-lw-stage-v2-host') continue;
        if (afterStory) screen.appendChild(node); else screen.insertBefore(node, previous);
      }
    }
    const activeInput = screen.querySelector('#m-play-input');
    if (activeInput) {
      activeInput.dataset.draftKey = key;
      if (!preserveInputNode || savedDraft !== undefined || !sameInputKey) {
        activeInput.value = draft;
      }
    }
    host?.lwInput.notice(state.isStreaming || state.host.trial);
    lastPlayStreamSignature = signature;
  }
  function syncRangeProgress(input) {
    if (!input || input.type !== "range") return;
    const min = Number(input.min === "" ? 0 : input.min);
    const max = Number(input.max === "" ? 100 : input.max);
    const val = Number(input.value);
    const pct = max > min ? Math.max(0, Math.min(100, ((val - min) / (max - min)) * 100)) : 0;
    input.style.setProperty("--range-pct", `${pct.toFixed(2)}%`);
  }

  function syncAllRangeProgress(scope = root) {
    if (!scope?.querySelectorAll) return;
    scope.querySelectorAll('input[type="range"]').forEach(syncRangeProgress);
  }

  let activeAuthorNoticeScopeKey = "";
  let activeAuthorNotice = null;
  const clearAuthorNoticeBanner = ({ keepState = false } = {}) => {
    if (!keepState) activeAuthorNotice = null;
    const existing = qs("#m-screen [data-rph-author-notice-slot]");
    if (existing) existing.remove();
  };
  const mountAuthorNoticeBanner = () => {
    if (!activeAuthorNotice) {
      clearAuthorNoticeBanner({ keepState: true });
      return;
    }
    const screenEl = qs("#m-screen");
    if (!screenEl) return;
    let slot = screenEl.querySelector("[data-rph-author-notice-slot]");
    if (!slot) {
      slot = document.createElement("div");
      slot.className = "rph-author-notice-slot";
      slot.setAttribute("data-rph-author-notice-slot", "");
      screenEl.appendChild(slot);
    }
    slot.replaceChildren();
    const banner = createAuthorNoticeBanner(document, activeAuthorNotice.notice, {
      onDismiss: () => {
        activeAuthorNotice = null;
        if (slot.childNodes.length === 0 && slot.parentNode) slot.parentNode.removeChild(slot);
      }
    });
    if (banner) slot.appendChild(banner);
  };
  const syncAuthorNoticeScope = () => {
    const route = currentRoute();
    const card = route?.name === "play-room" ? getCard(route.params.cardId) : null;
    const nextKey = card ? `${card.id}::${card.sessionId || ""}::${card.branchId || ""}` : "";
    if (nextKey !== activeAuthorNoticeScopeKey) {
      activeAuthorNoticeScopeKey = nextKey;
      clearAuthorNoticeBanner();
      return;
    }
    if (activeAuthorNotice && (!activeAuthorNotice.sourceEl || activeAuthorNotice.sourceEl.isConnected === false)) {
      clearAuthorNoticeBanner();
    }
  };
  const disposeAuthorNoticeListener = attachAuthorNoticeListener(qs("#m-screen"), {
    onNotice: (notice, event) => {
      const route = currentRoute();
      if (route?.name !== "play-room") return;
      syncAuthorNoticeScope();
      if (!activeAuthorNoticeScopeKey) return;
      activeAuthorNotice = {
        scopeKey: activeAuthorNoticeScopeKey,
        sourceEl: event?.target || null,
        notice
      };
      mountAuthorNoticeBanner();
    }
  });

  function ensurePersonaDraftStore() {
    if (!state.personaEditDraftsById || typeof state.personaEditDraftsById !== "object") {
      state.personaEditDraftsById = {};
    }
    return state.personaEditDraftsById;
  }
  function getPersonaDraft(pid) {
    if (!pid) return null;
    const store = ensurePersonaDraftStore();
    return store[pid] && typeof store[pid] === "object" ? store[pid] : null;
  }
  function upsertPersonaDraft(pid, patch) {
    if (!pid || !patch || typeof patch !== "object") return null;
    const store = ensurePersonaDraftStore();
    const prev = store[pid] && typeof store[pid] === "object" ? store[pid] : {};
    const basePersona = (state.userPersonas || []).find((x) => x.id === pid) || null;
    state.personaDraftSeq = (Number(state.personaDraftSeq) || 0) + 1;
    const next = {
      name: prev.name !== undefined ? prev.name : (basePersona?.name ?? ""),
      tag: prev.tag !== undefined ? prev.tag : (basePersona?.tag ?? ""),
      desc: prev.desc !== undefined ? prev.desc : (basePersona?.desc ?? ""),
      ...prev,
      ...patch,
      deletedOnServer: basePersona ? Boolean(patch.deletedOnServer) : true,
      dirty: true,
      seq: state.personaDraftSeq
    };
    store[pid] = next;
    return next;
  }
  function clearPersonaDraft(pid, expectedSeq = null) {
    if (!pid) return false;
    const store = ensurePersonaDraftStore();
    const cur = store[pid];
    if (!cur) return true;
    if (expectedSeq !== null && cur.seq !== expectedSeq) return false;
    delete store[pid];
    return true;
  }
  function syncPersonaSectionDom(screen) {
    if (!screen) return;
    screen.querySelectorAll("[data-persona-persistence-banner],[data-persona-deleted-draft-banner]").forEach((el) => el.remove());
    const pState = state.personaPersistenceState || "unsaved-placeholder";
    const activeCard = screen.querySelector(`[data-action="persona-use"][data-pid="${CSS?.escape ? CSS.escape(state.activePersonaId || "") : (state.activePersonaId || "")}"]`);
    const badge = activeCard?.querySelector(".m-tag.m-tag--accent");
    if (badge) {
      badge.setAttribute("data-persona-persistence", pState);
      if (pState === "saved-directory") {
        badge.textContent = "当前生效";
      } else if (pState === "legacy-single") {
        badge.textContent = "旧版单档生效";
      } else {
        badge.textContent = "未保存占位";
        badge.classList.remove("m-tag--accent");
      }
    }
    const bodyEl = screen.querySelector(".m-scroll") || screen;
    const anchor = bodyEl.querySelector("[data-persona-reload-banner]")?.nextSibling || bodyEl.firstChild;
    if (pState === "unsaved-placeholder" || pState === "legacy-single") {
      const banner = document.createElement("div");
      banner.className = "m-card-group";
      banner.setAttribute("role", "status");
      banner.setAttribute("data-persona-persistence-banner", pState);
      banner.style.cssText = "padding: 12px; display: flex; flex-direction: column; gap: 8px;";
      const msg = document.createElement("span");
      msg.style.cssText = "font-size: 13px; color: var(--text-secondary);";
      if (pState === "unsaved-placeholder") {
        const activeP = (state.userPersonas || []).find((x) => x.id === state.activePersonaId) || state.userPersonas?.[0];
        if (state.editingPersonaId) {
          msg.textContent = "当前正在编辑占位人设，请使用下方编辑区的「保存人设」按钮提交。";
          banner.appendChild(msg);
        } else {
          msg.textContent = `当前显示的是未保存占位人设「${activeP?.name || "玩家"}」，尚未写入人设目录，保存后才会正式生效。`;
          banner.appendChild(msg);
          const actions = document.createElement("div");
          actions.style.cssText = "display: flex; justify-content: flex-end;";
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "m-pill-btn is-primary";
          btn.setAttribute("data-action", "persona-save-placeholder");
          btn.textContent = "保存当前人设";
          actions.appendChild(btn);
          banner.appendChild(actions);
        }
      } else {
        msg.textContent = "当前由旧版单档人设生效，保存后将迁移至新版人设目录。";
        banner.appendChild(msg);
      }
      bodyEl.insertBefore(banner, anchor);
    }
    const editId = state.editingPersonaId;
    const activeDraft = editId ? getPersonaDraft(editId) : null;
    if (activeDraft) {
      const n = screen.querySelector("#m-p-name");
      const t = screen.querySelector("#m-p-tag");
      const d = screen.querySelector("#m-p-desc");
      if (n && activeDraft.name !== undefined) n.value = activeDraft.name;
      if (t && activeDraft.tag !== undefined) t.value = activeDraft.tag;
      if (d && activeDraft.desc !== undefined) d.value = activeDraft.desc;
      if (activeDraft.avatarId !== undefined || activeDraft.avatarDataUrl !== undefined) {
        const basePersona = (state.userPersonas || []).find((x) => x.id === editId) || null;
        const effectiveAvatarId = activeDraft.avatarId !== undefined ? activeDraft.avatarId : (basePersona?.avatarId || "");
        const effectiveAvatarDataUrl = activeDraft.avatarDataUrl !== undefined ? activeDraft.avatarDataUrl : (basePersona?.avatarDataUrl || "");
        screen.querySelectorAll('[data-action="persona-pick-avatar"]').forEach((opt) => {
          if (opt.getAttribute("data-pid") !== editId) return;
          const isActive = !effectiveAvatarDataUrl && opt.getAttribute("data-avatar-id") === effectiveAvatarId;
          opt.classList.toggle("is-active", isActive);
        });
        const uploadInput = screen.querySelector(`[data-persona-upload="${CSS?.escape ? CSS.escape(editId) : editId}"]`);
        const uploadTile = uploadInput?.closest?.(".m-persona-avatar-opt");
        if (uploadTile) {
          uploadTile.classList.toggle("is-active", Boolean(effectiveAvatarDataUrl));
          const existingImg = uploadTile.querySelector("img");
          const existingPlus = uploadTile.querySelector(".m-avatar-plus-circle");
          if (effectiveAvatarDataUrl) {
            if (existingImg) {
              existingImg.setAttribute("src", effectiveAvatarDataUrl);
            } else {
              const img = document.createElement("img");
              img.setAttribute("src", effectiveAvatarDataUrl);
              img.setAttribute("width", "36");
              img.setAttribute("height", "36");
              img.setAttribute("alt", "自定义头像");
              if (existingPlus) {
                existingPlus.replaceWith(img);
              } else {
                uploadTile.insertBefore(img, uploadTile.firstChild);
              }
            }
          } else if (existingImg) {
            const plus = document.createElement("span");
            plus.className = "m-avatar-plus-circle";
            plus.textContent = "+";
            existingImg.replaceWith(plus);
          }
        }
      }
    }
    const store = ensurePersonaDraftStore();
    for (const [pid, draft] of Object.entries(store)) {
      if (!draft || typeof draft !== "object") continue;
      const exists = (state.userPersonas || []).some((x) => x.id === pid);
      if (!exists || draft.deletedOnServer) {
        const notice = document.createElement("div");
        notice.className = "m-card-group";
        notice.setAttribute("role", "status");
        notice.setAttribute("data-persona-deleted-draft-banner", pid);
        notice.style.cssText = "padding: 12px; display: flex; flex-direction: column; gap: 6px;";
        const text = document.createElement("span");
        text.style.cssText = "font-size: 13px; color: var(--text-secondary);";
        text.textContent = `原人设（${pid}）已在别处删除，未保存草稿「${draft.name || "未命名"}」已保留供核对。`;
        notice.appendChild(text);
        if (draft.tag || draft.desc) {
          const detail = document.createElement("span");
          detail.style.cssText = "font-size: 12px; color: var(--text-secondary);";
          detail.textContent = [draft.tag, draft.desc].filter(Boolean).join(" · ");
          notice.appendChild(detail);
        }
        const actions = document.createElement("div");
        actions.style.cssText = "display: flex; justify-content: flex-end;";
        const discardBtn = document.createElement("button");
        discardBtn.type = "button";
        discardBtn.className = "m-pill-btn";
        discardBtn.setAttribute("data-action", "persona-discard-deleted-draft");
        discardBtn.setAttribute("data-pid", pid);
        discardBtn.textContent = "放弃该草稿";
        actions.appendChild(discardBtn);
        notice.appendChild(actions);
        bodyEl.insertBefore(notice, anchor);
      }
    }
  }

  function render() {
    syncAuthorNoticeScope();
    playWorldbook.sync();
    applyTheme();
    const screen = qs("#m-screen");
    const tabbar = qs("#m-tabbar");
    const route = currentRoute();
    const savedDraft = host && !state.host.trial ? state.host.bindPlayInput(route?.name === 'play-room'
      ? state.host.snapshots[route.params.cardId] : null) : undefined;

    if (novelWorkshop && route?.name !== 'workshop-novel') {
      novelWorkshop.dispose();
      novelWorkshop = null;
    }
    if (externalMigrationPage && route?.name !== 'external-migration') {
      externalMigrationPage.dispose();
      externalMigrationPage = null;
    }
    if (!(route?.name === 'workshop-sub' && route.params?.sub === 'panel-preview')) {
      stPanelPreviewHost?.deactivate();
      if (screen) delete screen.dataset.wsPanelPreviewCard;
    }
    if (!(route?.name === 'workshop-sub' && route.params?.sub === 'vars') && lastWorkshopCardStateId) {
      workshopCardStateStore.onLeaveView(lastWorkshopCardStateId);
      lastWorkshopCardStateId = "";
    }
    syncActiveTurnStateChangesInspector();
    if (tabbar) tabbar.hidden = Boolean(route) || Boolean(state.editingCollectionId);
    qsa(".m-tab-btn").forEach((btn) => {
      const active = !route && btn.getAttribute("data-tab") === state.tab;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-current", active ? "page" : "false");
    });

    if (route) {
      if (route.name === "play-room") {
        updatePlayRoom(screen, route.params.cardId, savedDraft);
        if (activeAuthorNotice && activeAuthorNotice.scopeKey === activeAuthorNoticeScopeKey) {
          if (activeAuthorNotice.sourceEl && activeAuthorNotice.sourceEl.isConnected !== false) mountAuthorNoticeBanner();
          else clearAuthorNoticeBanner();
        }
      }
      else if (route.name === "card-saves") screen.innerHTML = renderCardSavesPage(route.params.cardId);
      else if (route.name === "save-branches") screen.innerHTML = renderSaveBranchesPage(route.params.cardId, route.params.saveId);
      else if (route.name === "import-preflight") screen.innerHTML = renderImportPreflightPage();
      else if (route.name === "cover-full") screen.innerHTML = renderCoverFullPage(route.params.cardId);
      else if (route.name === "ext-share-full") screen.innerHTML = renderExtShareFullPage(route.params.shareId);
      else if (route.name === "card-memory") screen.innerHTML = renderCardMemoryPage(route.params.cardId);
      else if (route.name === "card-detail") {
        const card = state.cards.find(item => item.id === route.params.cardId);
        screen.innerHTML = renderCardDetailPage(card);
        const container = screen.querySelector('[data-work-remote-access]');
        if (container) void mountWorkRemoteAccess(container, api, { runtimeId: card.runtimeId, workId: card.workId });
      }
      else if (route.name === "settings") screen.innerHTML = MOD.renderSettingsPage(modCtx, route.params.sec);
      else if (route.name === "general-agent") screen.innerHTML = MOD.renderGeneralAgentPage(modCtx);
      else if (route.name === "session-history") screen.innerHTML = MOD.renderSessionHistoryPage(modCtx, route.params.scope);
      else if (route.name === 'workshop-novel') {
        if (!novelWorkshop) {
          screen.innerHTML = `<header class="m-topbar">
            <button type="button" class="m-icon-btn" data-action="nav-back" aria-label="返回上一级">${SVG.back}</button>
            <div class="m-topbar-center is-true-center"><h1 class="m-topbar-title">小说工坊</h1></div>
          </header><main class="m-novel-page"></main>`;
          novelWorkshop = createNovelWorkshop({
            api,
            esc,
            onWorkSaved: async () => { await host?.refreshLibrary?.(); },
            onOpenWork: async (saved) => {
              await host?.refreshLibrary?.();
              const match = (state.cards || []).find(c => c.workId === saved.workId || c.id === saved.workId);
              if (match) {
                state.activeCardId = match.id;
                state.tab = "play";
                state.routeStack = [];
                pushRoute("play-room", { cardId: match.id });
              } else {
                state.tab = "play";
                state.routeStack = [];
                render();
              }
            }
          });
          novelWorkshop.show(screen.querySelector('.m-novel-page'));
        }
      }
      else if (route.name === 'external-migration') {
        if (!externalMigrationPage) {
          screen.innerHTML = `<header class="m-topbar">
            <button type="button" class="m-icon-btn" data-action="nav-back" aria-label="返回上一级">${SVG.back}</button>
            <div class="m-topbar-center is-true-center"><h1 class="m-topbar-title">外部存档与资产迁移</h1></div>
          </header><main class="m-scroll m-ext-mig-host"></main>`;
          const presetCard = route.params?.cardId ? state.cards.find((c) => c.id === route.params.cardId) : null;
          externalMigrationPage = mountMobileExternalMigrationPage(screen.querySelector('.m-ext-mig-host'), {
            doc: document,
            api,
            getWorks: () => (state.cards || []).map((c) => ({
              runtimeId: c.runtimeId || (c.systemId === 'st' ? 'sillytavern' : c.systemId),
              workId: c.workId || c.id,
              id: c.id,
              title: c.title
            })),
            presetWork: presetCard ? {
              runtimeId: presetCard.runtimeId || (presetCard.systemId === 'st' ? 'sillytavern' : presetCard.systemId),
              workId: presetCard.workId || presetCard.id,
              id: presetCard.id,
              title: presetCard.title
            } : null,
            onBack: () => popRoute(),
            onCommitted: async (res) => {
              try {
                await host?.refreshLibrary?.();
              } catch {
                // Keep route navigation responsive even if refresh fails.
              }
              if (res?.kind === 'chat' && res.runtimeId && res.workId) {
                const targetId = `${res.runtimeId}::${res.workId}`;
                state.routeStack = [];
                await pushRoute('play-room', {
                  cardId: targetId,
                  open: { sessionId: res.sessionId || undefined, intent: 'resume', activate: true }
                });
                return;
              }
              popRoute();
              render();
            },
            onToast: showToast
          });
        }
      }
      else if (route.name === "workshop-card") screen.innerHTML = MOD.renderWorkshopCardStudio(modCtx, route.params.cardId);
      else if (route.name === "workshop-sub" && route.params?.sub === "panel-preview") {
        const previewCard = getCard(route.params.cardId || state.wsCardId);
        const previewCtx = resolveStOriginalCardPreviewContext(
          previewCard,
          state.host?.workshop?.[previewCard?.id],
          { authRevision: state.cardUiAuthRevision }
        );
        if (!stPanelPreviewHost) stPanelPreviewHost = createInteractivePanelPreviewHost({ api, mobile: true });
        if (
          screen.querySelector('[data-ws-panel-preview-host="true"]') === stPanelPreviewHost.el
          && stPanelPreviewHost.el?.isConnected
          && screen.dataset.wsPanelPreviewCard === (previewCard?.id || '')
        ) {
          stPanelPreviewHost.sync(previewCtx);
        } else {
          screen.dataset.wsPanelPreviewCard = previewCard?.id || '';
          screen.innerHTML = `<header class="m-topbar">
            <button type="button" class="m-icon-btn" data-action="nav-back" aria-label="返回上一级">${SVG.back}</button>
            <div class="m-topbar-center is-true-center"><h1 class="m-topbar-title">${esc(previewCard?.title || '作品')} · 原卡试填</h1></div>
          </header><main class="m-scroll m-pad" data-ws-panel-preview-slot></main>`;
          stPanelPreviewHost.mount(screen.querySelector('[data-ws-panel-preview-slot]'), previewCtx);
        }
      }
      else if (route.name === "workshop-sub") {
        if (state.wsCardId && route.params.sub) state.wsLastManualSubByCard[state.wsCardId] = route.params.sub;
        const prevCsId = lastWorkshopCardStateId;
        if (prevCsId && prevCsId !== state.wsCardId) {
          workshopCardStateStore.onLeaveView(prevCsId);
        }
        lastWorkshopCardStateId = state.wsCardId || "";
        let cardStateHtml = "";
        if (route.params.sub === "vars" && state.wsCardId) {
          const wsCard = getCard(state.wsCardId);
          const csScope = resolveWorkshopCardStateScope(wsCard);
          const csCall = host?.callWorkshopCardState || state.host?.callWorkshopCardState;
          if (csScope && typeof csCall === "function") {
            workshopCardStateStore.scheduleInitialRead(wsCard.id, csScope);
            cardStateHtml = renderWorkshopCardStatePanelHtml({
              variant: "mobile",
              entry: workshopCardStateStore.getEntry(wsCard.id),
              scope: csScope,
              hasUnsavedWholeCard: Boolean((host?.hasUnsavedWorkshopWholeCard || state.host?.hasUnsavedWorkshopWholeCard)?.(wsCard.id)),
              themeMode: document.documentElement?.dataset?.themeMode === "dark" ? "dark" : "light",
              esc
            });
          }
        }
        screen.innerHTML = MOD.renderWorkshopSubpage({ ...modCtx, cardStateHtml }, route.params.sub);
      }
      else if (route.name === "workshop-agent") screen.innerHTML = MOD.renderWorkshopAgentPage(modCtx);
      else if (route.name === "ws-skill-task") screen.innerHTML = MOD.renderWorkshopSkillTaskPage(modCtx, route.params.kind, route.params.cardId);
      else if (route.name === "tts-voices") screen.innerHTML = MOD.renderTtsVoicesPage(modCtx);
      else if (route.name === "engine-home") screen.innerHTML = MOD.renderEngineHome(modCtx, route.params.eng);
      else if (route.name === "engine-sub") screen.innerHTML = MOD.renderEngineSubpage(modCtx, route.params.eng, route.params.sub, route.params);
      else if (route.name === "plugin-detail") {
        screen.innerHTML = MOD.renderPluginDetailPage(modCtx, route.params.plgId);
        if (route.params.plgId === "plg-translate") {
          screen.querySelector('[data-trans-field="model"]').disabled = state.trans.provider !== "openai-compatible";
          screen.querySelector('[data-trans-field="apiKey"]').disabled = !["openai-compatible", "libre"].includes(state.trans.provider);
        }
      }
    } else {
      if (state.tab === "play") screen.innerHTML = renderPlayHomeTab();
      else if (state.tab === "workshop") {
        if (!state.wsEngineManuallySelected) {
          const engHasContent = (id) => {
            const visibleCards = getVisibleCards();
            if (visibleCards.some((c) => c.systemId === id)) return true;
            return Object.values(state.host?.projects || {}).some((p) => (p.draftOnly ? p.systemId === id : id === "st"));
          };
          const curEng = state.wsEngineId === "agent-tavern" ? "agent-tavern" : state.wsEngineId === "coop" ? "coop" : "st";
          if (!engHasContent(curEng)) {
            const fallbackEng = ["st", "agent-tavern", "coop"].find((id) => engHasContent(id));
            if (fallbackEng) {
              state.wsEngineId = fallbackEng;
              const curWs = state.cards.find((c) => c.id === state.wsCardId);
              if (!curWs || curWs.systemId !== fallbackEng) {
                state.wsCardId = getVisibleCards().find((c) => c.systemId === fallbackEng)?.id || "";
              }
            }
          }
        }
        screen.innerHTML = MOD.renderWorkshopEngineHome(modCtx);
      }
      else if (state.tab === "extensions") screen.innerHTML = renderExtensionsTab();
      else if (state.tab === "engines") screen.innerHTML = MOD.renderEnginesTab(modCtx);
      else if (state.tab === "plugins") screen.innerHTML = renderPluginsTab();
    }

    const templateControl = screen.querySelector('[data-action="toggle-local-templates"]');
    if (templateControl) bindTemplateSwitch(screen, state.host?.snapshots?.[templateControl.dataset.cardId]);

    // Bind Story Room floating scroll-to-bottom visibility (>120px scroll lock)
    const storySc = qs("#m-story-scroll");
    const bottomBtn = qs("#m-scroll-bottom-btn");
    if (storySc && bottomBtn) {
      const updateBottomBtn = () => {
        const panelFullscreen = Boolean(qs("#m-bottom-sheet.is-full:not([hidden])"))
          || Boolean(qs("#m-bottom-sheet:not([hidden])"))
          || Boolean(qs("[data-stage-fullscreen=\"1\"]"))
          || Boolean(document.body?.classList?.contains("is-panel-fullscreen"));
        const gap = storySc.scrollHeight - storySc.scrollTop - storySc.clientHeight;
        state.playUserScrolledUp = gap > 120;
        if (!state.playUserScrolledUp) state.playHasUnreadReply = false;
        const shouldHide = panelFullscreen || gap <= 120;
        if (bottomBtn.hidden !== shouldHide) bottomBtn.hidden = shouldHide;
        const label = (state.isStreaming || state.playHasUnreadReply) ? "↓ 新回复" : "↓ 回到底部";
        if (bottomBtn.textContent !== label) bottomBtn.textContent = label;
      };
      storySc.onscroll = updateBottomBtn;
      updateBottomBtn();
    }

    renderLeftDrawer();
    renderSheet();
    renderTopDropdownLayer();
    if (route?.name === "settings" && route.params?.sec === "persona") {
      syncPersonaSectionDom(screen);
    }
    inlineImages(root);
    syncAllRangeProgress(root);
    syncAllHScrollFades(root);
    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(() => syncAllHScrollFades(root));
    }
    host?.afterRender(root);
    experience.after();

    // AT 正文在首屏之后投影；沿用工坊回跳的锚点，用户开始滚动就释放。
    if (route?.name === "play-room" && state.pendingPlayScrollFloor && state.pendingPlayScrollFloor.cardId === route.params.cardId) {
      const { floor, latest, sessionId } = state.pendingPlayScrollFloor;
      const targetFloor = Number(floor || 0);
      state.pendingPlayScrollFloor = null;
      const sc = qs("#m-story-scroll");
      if (sc && targetFloor > 0 && (!latest || sessionId === getCard(route.params.cardId).sessionId)) {
        let stopped = false;
        const alignFloor = () => {
          if (stopped || !sc.isConnected) return;
          const el = sc.querySelector(`[data-floor="${targetFloor}"]`);
          if (!el) return;
          if (typeof el.scrollIntoView === "function") {
            el.scrollIntoView({ block: latest ? "start" : "center", behavior: "instant" });
          } else {
            const top = Math.max(0, el.offsetTop - Math.round((sc.clientHeight || 400) / 3));
            sc.scrollTop = top;
          }
          sc.dispatchEvent(new Event("scroll"));
        };
        const stopAlign = () => {
          if (stopped) return;
          stopped = true;
          clearTimeout(stopTimer);
          ro?.disconnect();
          sc.removeEventListener("wheel", stopAlign);
          sc.removeEventListener("touchstart", stopAlign);
          sc.removeEventListener("pointerdown", stopAlign);
        };
        const stream = sc.querySelector(".story-stream") || sc;
        const ro = typeof ResizeObserver === "function" ? new ResizeObserver(() => alignFloor()) : null;
        ro?.observe(stream);
        sc.addEventListener("wheel", stopAlign, { passive: true, once: true });
        sc.addEventListener("touchstart", stopAlign, { passive: true, once: true });
        sc.addEventListener("pointerdown", stopAlign, { passive: true, once: true });
        const stopTimer = setTimeout(stopAlign, 1800);
        alignFloor();
        if (typeof requestAnimationFrame === "function") requestAnimationFrame(alignFloor);
      }
    }
  }

  window.addEventListener('rph:android-back', () => {
    const panelGenModal = document.getElementById('m-st-panel-gen-modal');
    if (panelGenModal) {
      const rejectBtn = panelGenModal.querySelector('[data-action="m-st-panel-gen-reject"]');
      if (rejectBtn) rejectBtn.click();
      else panelGenModal.remove();
      window.RPHAndroidShell?.onBackResult?.(true);
      return;
    }
    const swipeHistoryModal = document.getElementById('m-st-swipe-history-modal');
    if (swipeHistoryModal) {
      swipeHistoryModal.remove();
      window.RPHAndroidShell?.onBackResult?.(true);
      return;
    }
    if (handleModalSurfaceBack() || helpReader.back() || playWorldbook.back()) { window.RPHAndroidShell?.onBackResult?.(true); return; }
    let handled = true;
    const routeBeforeBack = currentRoute();
    const reader = document.querySelector('#play-requests[open],#lw-preset-preview[open],#role-preset[open],#play-writing[open],#workshop-auto-draft[open],#at-opening-preview[open],dialog.at-rule-review[open]');
    if (reader) { if (!reader.querySelector('[data-close]:disabled,[data-back]:disabled,[data-at-back]:disabled')) reader.close(); }
    else if (state.drawerOpen) state.drawerOpen = false;
    else if (state.centerModal) state.centerModal = null;
    else if (state.sheet) {
      if (state.sheet.type === 'edit-msg' && host) void host.handleAction('close-sheet', null).catch(() => {});
      if (!state.sheet?.payload?.atEdit) state.sheet = null;
    }
    else if (state.topDropdown) state.topDropdown = null;
    else if (state.plusTrayOpen) state.plusTrayOpen = false;
    else handled = smartGoBack();
    // popRoute already rendered the room and focused the matching draft.
    const returnedToDraft = routeBeforeBack?.params?.returnDraftKey && currentRoute() !== routeBeforeBack;
    if (handled && !returnedToDraft) render();
    window.RPHAndroidShell?.onBackResult?.(handled);
  }, { signal: events.signal });
  document.addEventListener('change', async event => {
    const input = event.target.closest('[data-persona-upload]');
    if (!input?.files?.[0]) return;
    const pid = input.dataset.personaUpload;
    const persona = state.userPersonas.find(row => row.id === pid);
    if (!persona) return;
    const uploadToken = (state.personaUploadToken = (Number(state.personaUploadToken) || 0) + 1);
    const editSessionSeq = Number(state.personaEditSessionSeq) || 0;
    const startedInEdit = state.editingPersonaId === pid;
    try {
      const avatarDataUrl = await squareAvatar(input.files[0], nativeDocument);
      if (uploadToken !== state.personaUploadToken) return;
      if (startedInEdit && (state.editingPersonaId !== pid || (Number(state.personaEditSessionSeq) || 0) !== editSessionSeq)) return;
      if (startedInEdit) {
        upsertPersonaDraft(pid, { avatarId: "", avatarDataUrl });
        showToast("已更新头像草稿，请点击「保存人设」生效");
        render();
        return;
      }
      const nextList = state.userPersonas.map(row => row.id === pid ? { ...row, avatarId: "", avatarDataUrl } : row);
      if (host?.commitPersonasToBackend) {
        await host.commitPersonasToBackend({ nextPersonas: nextList, nextActiveId: state.activePersonaId, successMessage: "人设头像已更新" });
      } else {
        persona.avatarDataUrl = avatarDataUrl;
        render();
        await host?.saveChanged(input);
      }
    }
    catch (error) { showToast(error); }
  });

  // ==================== EVENT DELEGATION ====================
  document.addEventListener("click", async (ev) => {
    const previewBtn = ev.target.closest("[data-preview-mode]");
    if (previewBtn) {
      state.previewMode = previewBtn.getAttribute("data-preview-mode");
      saveStoredAmbientPrefs();
      const stage = qs("#preview-stage");
      if (stage) {
        stage.classList.toggle("is-frame", state.previewMode === "frame");
        stage.classList.toggle("is-full", state.previewMode === "full");
      }
      qsa("[data-preview-mode]").forEach((b) => b.classList.toggle("is-active", b === previewBtn));
      const lbl = qs("#preview-dim-label");
      if (lbl) lbl.textContent = state.previewMode === "frame" ? "390 × 844 竖屏预览" : "自适应全窗口预览";
      return;
    }

    const tabBtn = ev.target.closest("[data-tab]");
    if (tabBtn) {
      const nextTab = tabBtn.getAttribute("data-tab");
      if (!state.routeStack.length && state.tab === nextTab) {
        const sc = qs("#m-screen .m-scroll");
        if (sc) sc.scrollTo({ top: 0, behavior: "smooth" });
        return;
      }
      saveCurrentScroll();
      state.tab = nextTab;
      state.routeStack = [];
      state.sheet = null;
      state.drawerOpen = false;
      state.topDropdown = null;
      render();
      if (nextTab === "plugins" && typeof host?.refreshLocalPluginExecution === "function") {
        void host.refreshLocalPluginExecution({ silent: true });
      }
      restoreCurrentScroll();
      return;
    }

    if (state.activeMsgActionsId && !ev.target.closest(".m-msg-head-right")) {
      state.activeMsgActionsId = null;
      if (!ev.target.closest("[data-action]")) { render(); return; }
    }

    const helpActEl = ev.target.closest("[data-help-act]");
    if (helpActEl) {
      ev.stopPropagation();
      const hAct = helpActEl.getAttribute("data-help-act");
      const hVal = helpActEl.getAttribute("data-val") || "";
      state.helpCenterState = createInitialHelpState(state.helpCenterState);
      if (hAct === "qs-faq") { state.helpCenterState.qsFaq = hVal; render(); return; }
      if (hAct === "ov-cat") { state.helpCenterState.ovCat = hVal; render(); return; }
      if (hAct === "tut-topic") { state.helpCenterState.tutTopic = hVal; state.helpCenterState.copiedCmd = ""; render(); return; }
      if (hAct === "copy-cmd") {
        state.helpCenterState.copiedCmd = hVal;
        try { if (navigator.clipboard?.writeText) void navigator.clipboard.writeText(`${hVal} `); } catch {}
        render();
        showToast(`已复制指令 ${hVal}`);
        return;
      }
      if (hAct === "jump-settings") {
        pushRoute("settings", { sec: hVal || "models" });
        return;
      }
      if (hAct === "jump-nav") {
        state.routeStack = [];
        state.tab = hVal === "works" ? "play" : (hVal || "play");
        render();
        return;
      }
    }

    const helpCheckEl = ev.target.closest("[data-help-done]");
    if (helpCheckEl) {
      const key = helpCheckEl.getAttribute("data-help-done");
      state.helpCenterState = createInitialHelpState(state.helpCenterState);
      if (key && key in state.helpCenterState.qsDone) {
        state.helpCenterState.qsDone[key] = Boolean(helpCheckEl.checked);
        saveStoredAmbientPrefs();
        render();
      }
      return;
    }

    const el = ev.target.closest("[data-action]");
    if (!el) return;
    const act = el.getAttribute("data-action");
    if (!act) return;
    if (act === "play-send" && suppressHoldSendClick) {
      suppressHoldSendClick = false;
      ev.preventDefault();
      ev.stopPropagation();
      return;
    }
    ev.stopPropagation();

    if (host) {
      if (act === 'import-role-preset' || act === 'export-role-preset') {
        useRolePreset(act, el.dataset.scene, { editor: host.roleSlotEditor, choices: getEnabledModels, refresh: render, notify: showToast,
          download: (name, data) => triggerDownload(name, JSON.stringify(data, null, 2), 'application/json;charset=utf-8') });
        return;
      }
      try { if (await host.handleAction(act, el, ev)) return; } catch (error) { showToast(error); console.error(error); return; }
    }
    switch (act) {
      case "nav-back": smartGoBack(); break;
      case "open-drawer": state.drawerOpen = true; renderLeftDrawer(); break;
      case "close-drawer": state.drawerOpen = false; renderLeftDrawer(); break;
      case "close-sheet": state.sheet = null; renderSheet(); break;
      case "close-center-modal":
        if (ev.target.closest("[data-stop-close]") && !ev.target.closest('[aria-label="关闭"]')) break;
        state.centerModal = null;
        render();
        break;
      case "close-top-dropdown": state.topDropdown = null; renderTopDropdownLayer(); break;
      case "set-theme": {
        const rawId = el.getAttribute("data-theme-id");
        const nextTheme = getThemeObj(rawId).id;
        state.theme = nextTheme;
        if (rawId === "tide-harbor" || rawId === "espresso-hearth") state.themeModePref = "dark";
        else if (rawId === "tide-breeze" || rawId === "parchment") state.themeModePref = "light";
        saveStoredAmbientPrefs();
        const r = el.getBoundingClientRect?.();
        runThemeTransition(() => {
          applyTheme();
          render();
        }, r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null);
        showToast(`已切换主题：${getThemeObj(state.theme).name}`);
        break;
      }
      case "set-theme-mode": {
        const nextMode = el.getAttribute("data-mode-val");
        if (["light", "dark", "system"].includes(nextMode)) {
          state.themeModePref = nextMode;
          saveStoredAmbientPrefs();
          const r = el.getBoundingClientRect?.();
          runThemeTransition(() => {
            applyTheme();
            render();
          }, r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null);
          showToast(`已切换外观模式：${nextMode === "dark" ? "深色" : nextMode === "system" ? "跟随系统" : "浅色"}`);
        }
        break;
      }
      case "toggle-local-plugins-master": {
        if (host) {
          showToast("当前环境未开放本地插件总开关，不可从页面自行切换");
          break;
        }
        state.localPluginsMasterEnabled = state.localPluginsMasterEnabled === false;
        saveStoredAmbientPrefs();
        render();
        showToast(state.localPluginsMasterEnabled ? "已开启本地插件运行总开关" : "已暂停全部本地插件运行");
        break;
      }
      case "apply-onboarding-preset": {
        const presetId = el.getAttribute("data-preset-id");
        const curProv = state.providers.find((p) => p.id === state.activeProviderDetailId) || state.providers[0];
        const applied = applyOnboardingPreset(presetId, { key: "" }, { client: "v27" });
        const curHasBoundCred = Boolean(curProv && (curProv.keyState === "configured" || curProv.keyMasked));
        let prov = curProv;
        let createdNew = false;
        if (!prov || curHasBoundCred) {
          prov = { id: `prov-${Date.now().toString(36)}`, name: applied.name || "新服务商", group: "custom", enabled: true, baseUrl: applied.baseUrl, apiFormat: applied.apiFormat || "chat", keyState: "missing", keyMasked: "", models: [] };
          state.providers.push(prov);
          state.activeProviderDetailId = prov.id;
          createdNew = true;
        } else {
          prov.name = applied.name || prov.name;
          prov.baseUrl = applied.baseUrl;
          prov.apiFormat = applied.apiFormat || "chat";
          prov.keyState = "missing";
          prov.keyMasked = "";
        }
        render();
        const keyInputAfter = document.getElementById("m-prov-key-input");
        if (keyInputAfter) keyInputAfter.value = "";
        showToast(createdNew ? `已保留原服务商配置，新建「${prov.name}」预设草稿` : `已就地预填「${prov.name}」接口配置（已清空未保存密钥）`);
        break;
      }
      case "open-ws-group-picker":
        state.topDropdown = state.topDropdown === "ws-group" ? null : "ws-group";
        renderTopDropdownLayer();
        break;
      case "select-ws-group": {
        state.wsActiveCollectionId = el.getAttribute("data-group-id") || "all";
        state.topDropdown = null;
        saveStoredAmbientPrefs();
        render();
        break;
      }
      case "create-ws-custom-group": {
        state.topDropdown = null;
        renderTopDropdownLayer();
        document.getElementById("rph-m-inline-input-modal")?.remove();
        const wrap = document.createElement("div");
        wrap.id = "rph-m-inline-input-modal";
        wrap.style.cssText = "position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,0.48);padding:16px;";
        wrap.innerHTML = `<div role="dialog" aria-modal="true" aria-label="新建工坊分组" style="width:min(360px,100%);background:var(--bg-elevated,#1f1f24);color:var(--text-primary,#f3f3f6);border:1px solid var(--border-subtle,rgba(255,255,255,0.16));border-radius:14px;padding:16px;box-shadow:0 16px 36px rgba(0,0,0,0.38);">
          <div style="font-size:15px;font-weight:600;margin-bottom:8px;">新建工坊分组</div>
          <input id="rph-m-inline-input-field" type="text" placeholder="输入新分组名称（例如：连载打磨中）" style="width:100%;box-sizing:border-box;padding:10px 12px;border-radius:10px;border:1px solid var(--border-subtle,rgba(255,255,255,0.2));background:var(--bg-card,#17171c);color:inherit;font-size:14px;" />
          <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:12px;">
            <button type="button" class="m-pill-btn" data-m-dialog="cancel">取消</button>
            <button type="button" class="m-pill-btn is-primary" data-m-dialog="confirm">创建分组</button>
          </div>
        </div>`;
        (document.body || document.documentElement).appendChild(wrap);
        const field = wrap.querySelector("#rph-m-inline-input-field");
        field?.focus?.();
        const guard = createOneShotDialogGuard();
        const close = () => {
          if (!guard.beginCancel()) return;
          wrap.remove();
        };
        const submit = () => {
          if (!guard.beginConfirm()) return;
          const trimmed = String(field?.value || "").trim();
          guard.markClosed();
          wrap.remove();
          if (!trimmed) return;
          const gid = `wsg-${Date.now().toString(36)}`;
          state.wsCustomGroups = [...(state.wsCustomGroups || []), { id: gid, name: trimmed }];
          state.wsActiveCollectionId = gid;
          saveStoredAmbientPrefs();
          showToast(`已创建工坊分组「${trimmed}」`);
          render();
        };
        wrap.querySelector('[data-m-dialog="cancel"]')?.addEventListener("click", close);
        wrap.querySelector('[data-m-dialog="confirm"]')?.addEventListener("click", submit);
        wrap.addEventListener("click", (ev) => { if (ev.target === wrap) close(); });
        wrap.addEventListener("keydown", (ev) => {
          const action = resolveInlineDialogKeyAction(ev, { multiline: false });
          if (action === "cancel") { ev.preventDefault(); close(); }
          else if (action === "confirm") { ev.preventDefault(); submit(); }
        });
        break;
      }
      case "assign-card-ws-group": {
        const gid = el.getAttribute("data-group-id") || "";
        const cid = el.getAttribute("data-card-id") || state.wsCardId || "";
        const card = state.cards.find((c) => c.id === cid);
        const grp = (state.wsCustomGroups || []).find((g) => g.id === gid);
        state.topDropdown = null;
        if (card && grp) {
          state.wsCardGroupMap = { ...(state.wsCardGroupMap || {}) };
          if (state.wsCardGroupMap[card.id] === gid) {
            delete state.wsCardGroupMap[card.id];
            showToast(`已将「${card.title}」移出分组「${grp.name}」`);
          } else {
            state.wsCardGroupMap[card.id] = gid;
            showToast(`已将「${card.title}」归入分组「${grp.name}」`);
          }
          saveStoredAmbientPrefs();
        }
        render();
        break;
      }
      case "toggle-day-night": {
        const cur = resolveCurrentTheme();
        state.themeModePref = cur.isDark ? "light" : "dark";
        if (state.theme === "tide-breeze" || state.theme === "tide-harbor") {
          state.theme = cur.isDark ? "tide-breeze" : "tide-harbor";
        }
        saveStoredAmbientPrefs();
        const r = el.getBoundingClientRect?.();
        runThemeTransition(() => {
          applyTheme();
          render();
        }, r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null);
        showToast(`已切换至${cur.isDark ? "浅色" : "深色"}模式`);
        break;
      }
      case "set-reading-mode": state.readingMode = el.getAttribute("data-mode"); render(); break;
      case "toggle-custom-bg":
        state.customBgEnabled = !state.customBgEnabled;
        if (!state.customBgEnabled) state.ambientPresetId = "";
        applyTheme();
        render();
        break;
      case "select-ambient-preset": {
        const pid = el.getAttribute("data-preset-id") || "";
        state.ambientPresetId = pid;
        state.customBgDataUrl = "";
        state.customBgEnabled = Boolean(pid);
        saveStoredAmbientPrefs();
        applyTheme();
        render();
        const chosen = getAmbientBackdropById(pid);
        showToast(chosen ? `已切换阅读底图：${chosen.name}` : "已恢复默认星仪底纹");
        break;
      }
      case "ambient-upload-custom": {
        qs("#m-ambient-upload-input")?.click();
        break;
      }
      case "ambient-apply-custom": {
        if (!state.customBgDataUrl) break;
        state.customBgEnabled = true;
        saveStoredAmbientPrefs();
        applyTheme();
        render();
        showToast("已启用自定义底图");
        break;
      }
      case "ambient-clear-custom": {
        state.customBgDataUrl = "";
        if (!state.ambientPresetId) state.customBgEnabled = false;
        saveStoredAmbientPrefs();
        applyTheme();
        render();
        showToast("已清除自定义底图");
        break;
      }

      // Tab 1 Play Home
      case "open-play-engine-sheet": state.topDropdown = state.topDropdown === "play-engine" ? null : "play-engine"; renderTopDropdownLayer(); break;
      case "set-play-engine-filter": {
        const nextEng = el.getAttribute("data-eng") || "all";
        const engineLabelMap = { all: "全部引擎", st: "SillyTavern", "agent-tavern": "Agent-Tavern", coop: "Living-World" };
        state.playEngineFilter = nextEng;
        state.swipedKey = null;
        state.topDropdown = null;
        renderTopDropdownLayer();
        const engBtn = qs('#m-screen [data-action="open-play-engine-sheet"]');
        if (engBtn) {
          const spans = engBtn.querySelectorAll("span");
          if (spans.length >= 1) spans[0].textContent = engineLabelMap[nextEng] || "全部引擎";
          if (spans.length >= 2) spans[1].textContent = "▾";
        }
        if (!patchPlayLibraryCounts() || !patchPlayLibraryList()) render();
        break;
      }
      case "qq-row-tap": {
        if (suppressSwipeClick) { suppressSwipeClick = false; break; }
        const cid = el.getAttribute("data-card-id");
        if (state.swipedKey) {
          state.swipedKey = null;
          root.querySelectorAll(".qq-swipe-item.is-swiped").forEach((n) => n.classList.remove("is-swiped"));
          break;
        }
        pushRoute("card-detail", { cardId: cid });
        break;
      }
      case "delete-play-card": {
        const cid = el.getAttribute("data-card-id");
        const idx = state.cards.findIndex((x) => x.id === cid);
        const c = idx >= 0 ? state.cards[idx] : null;
        if (c) state.lastDeletedCard = { card: c, index: idx };
        state.cards = state.cards.filter((x) => x.id !== cid);
        state.pinnedCardIds = state.pinnedCardIds.filter((x) => x !== cid);
        state.swipedKey = null;
        render();
        showToast(`已移除《${c ? c.title : "作品"}》`);
        break;
      }
      case "undo-delete-card": {
        if (state.lastDeletedCard) {
          const { card, index } = state.lastDeletedCard;
          state.cards.splice(Math.min(index, state.cards.length), 0, card);
          state.lastDeletedCard = null;
          render();
          showToast(`已恢复《${card.title}》`);
        }
        break;
      }
      case "reset-play-filters": {
        state.playEngineFilter = "all";
        state.activeCollectionId = "all";
        state.playSearch = "";
        render();
        break;
      }
      case "clear-search": {
        const tgt = el.getAttribute("data-target");
        if (tgt === "play") state.playSearch = "";
        else if (tgt === "ws") state.wsSearch = "";
        else if (tgt === "ext") state.extSearch = "";
        else if (tgt === "session") state.sessionSearch = "";
        render();
        break;
      }
      case "open-ws-search-inline": {
        if (state.topDropdown) { state.topDropdown = null; renderTopDropdownLayer(); }
        if (!setWsSearchOpen(true, { focus: true })) {
          state.wsSearchOpen = true;
          render();
        }
        break;
      }
      case "submit-ws-search-inline": {
        const inp = qs("#m-ws-search-input");
        if (inp) {
          const next = inp.value;
          if (next !== state.wsSearch) {
            state.wsSearch = next;
            if (!patchWorkshopList()) render();
          }
          const el2 = qs("#m-ws-search-input");
          if (el2) { el2.focus(); el2.setSelectionRange(el2.value.length, el2.value.length); }
        }
        break;
      }
      case "close-ws-search-inline": {
        const hadQuery = Boolean(state.wsSearch);
        state.wsSearch = "";
        const inp = qs("#m-ws-search-input");
        if (inp) inp.value = "";
        if (!setWsSearchOpen(false)) {
          state.wsSearchOpen = false;
          render();
        } else if (hadQuery) {
          patchWorkshopList();
        }
        break;
      }
      case "ws-select-collection": {
        if (suppressSwipeClick) { suppressSwipeClick = false; break; }
        const nextCol = el.getAttribute("data-col-id") || "all";
        state.wsActiveCollectionId = nextCol;
        state.swipedKey = null;
        root.querySelectorAll('#m-screen [data-ws-filter-row] [data-action="ws-select-collection"]').forEach((btn) => {
          btn.classList.toggle("is-active", (btn.getAttribute("data-col-id") || "all") === nextCol);
        });
        if (!patchWorkshopList()) render();
        break;
      }
      case "open-plugins-search-inline": {
        if (state.topDropdown) { state.topDropdown = null; renderTopDropdownLayer(); }
        if (!setPluginsSearchOpen(true, { focus: true })) {
          state.pluginsSearchOpen = true;
          render();
        }
        break;
      }
      case "submit-plugins-search-inline": {
        const inp = qs("#m-plugins-search-input");
        if (inp) {
          const next = inp.value;
          if (next !== state.pluginsSearch) {
            state.pluginsSearch = next;
            if (!patchPluginsList()) render();
          }
          const el2 = qs("#m-plugins-search-input");
          if (el2) { el2.focus(); el2.setSelectionRange(el2.value.length, el2.value.length); }
        }
        break;
      }
      case "close-plugins-search-inline": {
        const hadQuery = Boolean(state.pluginsSearch);
        state.pluginsSearch = "";
        const inp = qs("#m-plugins-search-input");
        if (inp) inp.value = "";
        if (!setPluginsSearchOpen(false)) {
          state.pluginsSearchOpen = false;
          render();
        } else if (hadQuery) {
          patchPluginsList();
        }
        break;
      }
      case "open-play-search-inline": {
        if (state.topDropdown) { state.topDropdown = null; renderTopDropdownLayer(); }
        if (!setPlaySearchOpen(true, { focus: true })) {
          state.playSearchOpen = true;
          render();
        }
        break;
      }
      case "submit-play-search-inline": {
        const inp = qs("#m-play-search-input");
        if (inp) {
          const next = inp.value;
          if (next !== state.playSearch) {
            state.playSearch = next;
            if (!patchPlayLibraryList()) render();
          }
          const el2 = qs("#m-play-search-input");
          if (el2) { el2.focus(); el2.setSelectionRange(el2.value.length, el2.value.length); }
        }
        break;
      }
      case "close-play-search-inline": {
        const hadQuery = Boolean(state.playSearch);
        state.playSearch = "";
        const inp = qs("#m-play-search-input");
        if (inp) inp.value = "";
        if (!setPlaySearchOpen(false)) {
          state.playSearchOpen = false;
          render();
        } else if (hadQuery) {
          patchPlayLibraryList();
        }
        break;
      }
      case "toggle-play-search": {
        const nextOpen = !state.playSearchOpen;
        const hadQuery = !nextOpen && Boolean(state.playSearch);
        if (!nextOpen) {
          state.playSearch = "";
          const inp = qs("#m-play-search-input");
          if (inp) inp.value = "";
        }
        if (!setPlaySearchOpen(nextOpen, { focus: nextOpen })) {
          state.playSearchOpen = nextOpen;
          render();
        } else if (hadQuery) {
          patchPlayLibraryList();
        }
        break;
      }
      case "toast-callback-action": {
        const cb = toastActionCallback;
        toastActionCallback = null;
        if (toastTimer) { clearTimeout(toastTimer); toastTimer = null; }
        const toastEl = qs("#m-toast");
        if (toastEl) toastEl.classList.remove("is-show");
        if (cb) void Promise.resolve(cb()).catch(() => {});
        break;
      }
      case "danger-confirm-exec": {
        const payload = state.sheet?.payload;
        if (!payload?.action) { state.sheet = null; renderSheet(); break; }
        const fakeAttrs = payload.attrs || {};
        const fakeEl = { getAttribute: (k) => fakeAttrs[k] ?? null };
        state.sheet = null;
        renderSheet();
        if (host) {
          await host.handleAction(payload.action, fakeEl);
        }
        break;
      }
      case "bgm-tag-pick": {
        const picked = el.getAttribute("data-tag") || "日常";
        if (state.sheet?.type === "bgm-tag-prompt") {
          state.sheet.payload = { ...(state.sheet.payload || {}), tag: picked };
        }
        const inp = qs("#m-bgm-tag-input");
        if (inp) inp.value = picked;
        qsa('[data-action="bgm-tag-pick"]').forEach((b) => {
          b.classList.toggle("is-active", b.getAttribute("data-tag") === picked);
        });
        break;
      }
      case "toggle-play-viewmode": {
        state.playViewMode = state.playViewMode === "list" ? "grid" : "list";
        if (patchPlayLibraryList()) {
          const btn = qs('[data-action="toggle-play-viewmode"]');
          if (btn) btn.innerHTML = state.playViewMode === "list" ? SVG.grid : SVG.list;
        } else {
          render();
        }
        break;
      }
      case "start-play-batch": {
        state.playBatchMode = "select";
        state.playBatchIds = [];
        state.swipedKey = null;
        render();
        break;
      }
      case "cancel-play-batch": {
        state.playBatchMode = null;
        state.playBatchIds = [];
        render();
        break;
      }
      case "toggle-play-batch-all": {
        const visibleIds = getVisibleCards().filter((c) => {
          if (state.playEngineFilter !== "all" && c.systemId !== state.playEngineFilter) return false;
          if (state.activeCollectionId !== "all") {
            const col = state.collections.find((x) => x.id === state.activeCollectionId);
            if (col && !col.cardIds.includes(c.id)) return false;
          }
          if (state.playSearch.trim()) {
            const q = state.playSearch.trim().toLowerCase();
            if (!c.title.toLowerCase().includes(q) && !(c.synopsis || "").toLowerCase().includes(q) && !(c.tags || []).some((t) => t.toLowerCase().includes(q))) return false;
          }
          return true;
        }).map((c) => c.id);
        const allSelected = visibleIds.length > 0 && visibleIds.every((id) => state.playBatchIds.includes(id));
        state.playBatchIds = allSelected ? [] : visibleIds;
        render();
        break;
      }
      case "toggle-play-batch-card": {
        const cid = el.getAttribute("data-card-id");
        if (!cid) break;
        const idx = state.playBatchIds.indexOf(cid);
        if (idx >= 0) state.playBatchIds.splice(idx, 1);
        else state.playBatchIds.push(cid);
        render();
        break;
      }
      case "play-batch-export": {
        const ids = (state.playBatchIds || []).slice();
        if (!ids.length) { showToast("请先选择要导出的作品"); break; }
        const picked = state.cards.filter((x) => ids.includes(x.id));
        state.playBatchMode = null;
        state.playBatchIds = [];
        render();
        if (picked.length === 1) {
          const c = picked[0];
          const safeName = String(c.title || c.id || "character-card").replace(/[\\/:*?"<>|]/g, "_");
          void triggerDownload(`${safeName}.json`, JSON.stringify(c, null, 2), "application/json;charset=utf-8", `已导出《${c.title}》JSON 角色卡`);
        } else {
          void (async () => {
            let exported = 0;
            for (const c of picked) {
              const safeName = String(c.title || c.id || `card-${exported + 1}`).replace(/[\\/:*?"<>|]/g, "_");
              await triggerDownload(`${safeName}.json`, JSON.stringify(c, null, 2), "application/json;charset=utf-8", "");
              exported += 1;
              if (exported < picked.length) {
                await new Promise((resolve) => setTimeout(resolve, 180));
              }
            }
            showToast(`已按单卡导出 ${exported} 个源文件`);
          })();
        }
        break;
      }
      case "play-batch-delete": {
        const ids = (state.playBatchIds || []).slice();
        if (!ids.length) { showToast("请先选择要移除的作品"); break; }
        state.playBatchMode = null;
        state.playBatchIds = [];
        for (const cid of ids) {
          state.cards = state.cards.filter((x) => x.id !== cid);
          state.pinnedCardIds = state.pinnedCardIds.filter((x) => x !== cid);
        }
        render();
        showToast(`已移除 ${ids.length} 部作品`);
        break;
      }
      case "confirm-or-cancel-play-batch": {
        state.playBatchMode = null;
        state.playBatchIds = [];
        render();
        break;
      }
      case "toggle-msg-reveal": {
        const mid = el.getAttribute("data-msg-id");
        if (!mid) break;
        state.revealedMsgId = state.revealedMsgId === mid ? null : mid;
        qsa(".story-msg").forEach((node) => node.classList.toggle("is-revealed", node.getAttribute("data-msg-id") === state.revealedMsgId));
        break;
      }
      case "open-play-more-sheet": {
        const cid = el.getAttribute("data-card-id") || state.activeCardId;
        state.sheet = { type: "play-more", title: state.host?.trial ? "仅本次试玩" : "游玩偏好与视图", payload: { cardId: cid } };
        renderSheet();
        host?.restoreSaveSync?.(state.sheet);
        break;
      }
      case 'open-play-worldbook': {
        state.sheet = null; renderSheet(); playWorldbook.open(); break;
      }
      case "play-panel-cmd": {
        const cmd = el.getAttribute("data-cmd");
        const shells = qsa('#m-story-scroll .rph-author-panel-shell:not([data-panel-empty="true"])');
        const targetShell = shells[shells.length - 1];
        state.sheet = null;
        renderSheet();
        if (targetShell) {
          const semanticBtn = cmd ? targetShell.querySelector(`:scope > header > button[data-mode="${cmd}"]`) : null;
          if (semanticBtn) {
            semanticBtn.click();
          } else {
            const headerBtns = Array.from(targetShell.querySelectorAll(":scope > header > button"));
            const pick = cmd === "adapt" ? headerBtns[0] : cmd === "fullscreen" ? headerBtns[1] : headerBtns[2];
            if (pick) pick.click();
          }
        }
        break;
      }
      case "select-collection": {
        if (suppressSwipeClick) { suppressSwipeClick = false; break; }
        const nextCol = el.getAttribute("data-col-id") || "all";
        state.activeCollectionId = nextCol;
        state.swipedKey = null;
        root.querySelectorAll('#m-screen .m-play-filter-row [data-action="select-collection"]').forEach((btn) => {
          btn.classList.toggle("is-active", (btn.getAttribute("data-col-id") || "all") === nextCol);
        });
        if (!patchPlayLibraryList()) render();
        break;
      }
      case "open-import-sheet": state.sheet = { type: "import", title: "导入作品或备份" }; renderSheet(); break;
      case "import-complete-play": {
        const cid = el.getAttribute("data-card-id");
        state.sheet = null;
        if (!cid) { render(); break; }
        state.tab = "play";
        if (!host) state.activeCardId = cid;
        pushRoute("play-room", { cardId: cid });
        break;
      }
      case "open-card-quick-sheet": state.sheet = { type: "card-quick", title: getCard(el.getAttribute("data-card-id")).title, payload: { cardId: el.getAttribute("data-card-id") } }; renderSheet(); break;
      case "open-collections-dropdown": state.topDropdown = state.topDropdown === "play-collections" ? null : "play-collections"; renderTopDropdownLayer(); break;
      case "open-collections-sheet": state.topDropdown = "play-collections"; renderTopDropdownLayer(); break;
      case "drawer-open-collections": state.drawerOpen = false; state.tab = "play"; state.routeStack = []; state.topDropdown = "play-collections"; render(); break;
      case "create-collection": { const i = qs("#m-new-col-input"); const n = i ? i.value.trim() : ""; if (!n) { showToast("请先输入分组名称"); break; } state.collections.push({ id: `col-${Date.now()}`, name: n, builtIn: false, cardIds: [] }); showToast(`已新建分组「${n}」`); render(); break; }
      case "delete-collection": { const cid = el.getAttribute("data-col-id"); state.collections = state.collections.filter((c) => c.id !== cid); if (state.activeCollectionId === cid) state.activeCollectionId = "all"; showToast("已删除分组"); render(); break; }
      case "start-edit-collection": {
        const cid = el.getAttribute("data-col-id");
        const col = state.collections.find((c) => c.id === cid);
        if (!col) break;
        if (host && col.membershipRevision == null) { showToast('分组成员尚未读全，请重新读取。'); break; }
        state.editingCollectionId = cid;
        state.editingCollectionRevision = col.membershipRevision;
        state.editingCollectionCardIds = col.cardIds.slice();
        state.topDropdown = null; state.sheet = null; state.tab = "play"; state.routeStack = []; render(); break;
      }
      case "toggle-col-card": { const cardId = el.getAttribute("data-card-id"); const i = state.editingCollectionCardIds.indexOf(cardId); if (i >= 0) state.editingCollectionCardIds.splice(i, 1); else state.editingCollectionCardIds.push(cardId); render(); break; }
      case "cancel-edit-collection": state.editingCollectionId = null; state.editingCollectionRevision = null; state.editingCollectionCardIds = []; render(); break;
      case "save-edit-collection": { const col = state.collections.find((c) => c.id === state.editingCollectionId); if (col) col.cardIds = state.editingCollectionCardIds.slice(); state.editingCollectionId = null; state.editingCollectionCardIds = []; showToast("分组作品已保存"); render(); break; }
      case "toggle-pin-card": { const cid = el.getAttribute("data-card-id"); const i = state.pinnedCardIds.indexOf(cid); if (i >= 0) { state.pinnedCardIds.splice(i, 1); showToast("已取消置顶"); } else { state.pinnedCardIds.unshift(cid); showToast("已置顶到首页顶部"); } state.swipedKey = null; state.sheet = null; render(); break; }

      // Story Room & Memory & Detail
      case "open-play-room": {
        const cardId = el.getAttribute('data-card-id');
        if (!host) state.activeCardId = cardId;
        await pushRoute('play-room', { cardId });
        break;
      }
      case "open-card-memory": pushRoute("card-memory", { cardId: el.getAttribute("data-card-id") || state.activeCardId }); break;
      case "open-card-detail": pushRoute("card-detail", { cardId: el.getAttribute("data-card-id") || state.activeCardId }); break;
      case "open-author-panel-sheet": { const card = getCard(state.activeCardId); const msg = (card.messages || []).find((m) => m.id === el.getAttribute("data-msg-id")); if (msg && msg.nativeEmbed) { state.sheet = { type: "author-panel", title: "角色实时状态面板", payload: { embed: msg.nativeEmbed } }; renderSheet(); } break; }
      case "toggle-msg-plugin-pop": {
        const mid = el.getAttribute("data-msg-id");
        state.activeMsgActionsId = state.activeMsgActionsId === mid ? null : mid;
        render();
        break;
      }
      case "close-msg-plugin-pop": {
        state.activeMsgActionsId = null;
        render();
        break;
      }
      case "scroll-story-bottom": {
        const sc = qs("#m-story-scroll");
        state.playUserScrolledUp = false;
        state.playHasUnreadReply = false;
        if (sc) scrollLastMessage(sc);
        const b = qs("#m-scroll-bottom-btn");
        if (b) b.hidden = true;
        break;
      }
      case "open-play-guide-sheet": {
        state.sheet = { type: "play-guide", title: "本局动态小纸条", payload: {} };
        renderSheet();
        break;
      }
      case "open-confirm-delete-msg": {
        const mid = el.getAttribute("data-msg-id");
        const floor = Number(el.getAttribute("data-floor")) || 1;
        state.sheet = { type: "confirm-delete-msg", title: "确认删除", payload: { msgId: mid, floor } };
        renderSheet();
        break;
      }
      case "open-msg-sheet": {
        const mid = el.getAttribute("data-msg-id");
        const card = getCard(state.activeCardId);
        const msg = (card.messages || []).find((m) => m.id === mid);
        if (msg) {
          state.sheet = { type: "msg-actions", title: `第 #${msg.floor || 1} 楼操作`, payload: { msgId: msg.id } };
          renderSheet();
        }
        break;
      }
      case "play-load-earlier-floors": {
        const cid = el.getAttribute("data-card-id") || state.activeCardId;
        const sc = qs("#m-story-scroll");
        const prevHeight = sc ? sc.scrollHeight : 0;
        const prevTop = sc ? sc.scrollTop : 0;
        const curLim = Math.max(30, Number(state.playVisibleFloorLimitByCard?.[cid] || 30));
        state.playVisibleFloorLimitByCard[cid] = curLim + 30;
        render();
        const scAfter = qs("#m-story-scroll");
        if (scAfter && prevHeight > 0) {
          const delta = scAfter.scrollHeight - prevHeight;
          scAfter.scrollTop = Math.max(0, prevTop + delta);
        }
        break;
      }
      case "inspect-turn-state-changes": {
        const msgId = el.getAttribute("data-msg-id") || "";
        const card = getCard(state.activeCardId);
        const play = state.host?.snapshots?.[card?.id];
        const msg = (card?.messages || []).find((x) => x.id === msgId);
        state.sheet = null;
        renderSheet();
        if (activeTurnStateChangesInspector) {
          const prev = activeTurnStateChangesInspector;
          activeTurnStateChangesInspector = null;
          prev.inspector?.close?.();
        }
        if (!canInspectTurnStateChanges(card, play, msg)) break;
        const openAuthRev = state.cardUiAuthRevision || 0;
        const wrappedApi = {
          ...api,
          rpc: async (ns, method, req) => unwrapTurnStateChangesRpc(await api.rpc(ns, method, req))
        };
        const inspector = openTurnStateChangesInspector({
          api: wrappedApi,
          bootstrap: api?.getBoot?.() || bootstrap,
          snapshot: play,
          messageId: msg.id,
          document,
          getCurrentSnapshot: () => (currentRoute()?.name === "play-room" && !state.host?.trial && state.activeCardId === card.id ? state.host?.snapshots?.[card.id] : null),
          getCurrentMessageId: () => msg.id,
          isAllowed: () => {
            const curCard = getCard(state.activeCardId);
            const curPlay = state.host?.snapshots?.[curCard?.id];
            const curMsg = (curCard?.messages || []).find((x) => x.id === msg.id);
            return Boolean(
              currentRoute()?.name === "play-room"
              && !state.host?.trial
              && curCard?.id === card.id
              && (state.cardUiAuthRevision || 0) === openAuthRev
              && isTurnStateChangesAllowedForCard(curCard, curPlay)
              && canInspectTurnStateChanges(curCard, curPlay, curMsg)
            );
          }
        });
        if (inspector) {
          const record = { cardId: card.id, messageId: msg.id, authRevision: openAuthRev, inspector };
          activeTurnStateChangesInspector = record;
          inspector.dialog?.addEventListener?.("close", () => {
            if (activeTurnStateChangesInspector === record) activeTurnStateChangesInspector = null;
          }, { once: true });
        }
        break;
      }
      case "play-msg-to-workshop": {
        const card = getCard(state.activeCardId);
        const mid = el.getAttribute("data-msg-id");
        const floorNum = parseInt(el.getAttribute("data-floor") || "0", 10) || 0;
        const msg = (card.messages || []).find((m) => m.id === mid);
        const rawText = msg ? (msg.paragraphs || []).join(" ").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim() : "";
        const snippet = rawText.length > 80 ? `${rawText.slice(0, 80)}…` : rawText;
        state.sheet = null;
        state.wsPlayOrigin = { cardId: card.id, floor: floorNum || msg?.floor || 0, scope: state.host?.snapshots[card.id]?.memoryScope };
        state.wsDraftPrefill = { cardId: card.id, text: `#${floorNum || msg?.floor || "?"}楼 摘录：「${snippet || "（无正文）"}」\n请帮我排查并调整：` };
        state.wsCardId = card.id;
        pushRoute("workshop-card", { cardId: card.id });
        break;
      }
      case "ws-return-play": {
        const targetId = state.wsPlayOrigin?.cardId || state.wsCardId || state.activeCardId;
        const targetFloor = Number(state.wsPlayOrigin?.floor || 0);
        state.wsPlayOrigin = null;
        if (targetFloor > 0) {
          const targetCard = getCard(targetId);
          const total = (targetCard?.messages || []).length;
          const neededWindow = total > 0 ? Math.max(30, total - targetFloor + 5) : 30;
          const currentLimit = Number(state.playVisibleFloorLimitByCard?.[targetId] || 30);
          if (neededWindow > currentLimit) {
            (state.playVisibleFloorLimitByCard ||= {})[targetId] = neededWindow;
          }
          state.pendingPlayScrollFloor = { cardId: targetId, floor: targetFloor };
        }
        while (state.routeStack.length && currentRoute()?.name !== "play-room") state.routeStack.pop();
        if (!state.routeStack.length) pushRoute("play-room", { cardId: targetId });
        else render();
        break;
      }
      case "context-quick-compact": {
        state.sheet = null;
        showToast("已请求后台整理并压缩本局历史上下文");
        render();
        break;
      }
      case "at-toggle-model-habits": {
        state.atModelHabits = {
          enabled: !state.atModelHabits?.enabled,
          familyOverride: state.atModelHabits?.familyOverride || "auto"
        };
        render();
        break;
      }
      case "toggle-floor-fullscreen": {
        const floorEl = el.closest(".story-msg");
        const floorShells = floorEl
          ? Array.from(floorEl.querySelectorAll('.rph-author-panel-shell:not([data-panel-empty="true"])'))
            .filter((s) => Boolean(s.querySelector('button[data-mode="fullscreen"]')))
          : [];
        const candidates = floorShells.map((shell) => ({ shell, isFooter: false }));
        if (el.getAttribute("data-is-last-ai") === "1") {
          const footerShells = Array.from(qsa('#m-story-scroll [data-st-session-template] .rph-author-panel-shell:not([data-panel-empty="true"])'))
            .filter((s) => Boolean(s.querySelector('button[data-mode="fullscreen"]')));
          for (const fs of footerShells) {
            if (!floorShells.includes(fs)) candidates.push({ shell: fs, isFooter: true });
          }
        }
        if (!candidates.length) {
          showToast("当前楼层没有可全屏展开的卡内界面");
          break;
        }
        if (candidates.length === 1) {
          candidates[0].shell.querySelector('button[data-mode="fullscreen"]')?.click();
          break;
        }
        const pickToken = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
        const rawItems = candidates.map((item, idx) => {
          item.shell.setAttribute("data-rph-fs-panel-idx", String(idx));
          item.shell.setAttribute("data-rph-fs-pick-token", pickToken);
          const rawTitle = (item.shell.querySelector("header")?.textContent || "")
            .replace(/全屏|退出全屏|自适应|1:1|复位/g, "")
            .trim();
          return {
            idx,
            isFooter: item.isFooter,
            baseLabel: rawTitle ? rawTitle.slice(0, 20) : (item.isFooter ? "底栏界面" : `卡内界面 ${idx + 1}`)
          };
        });
        const labelCounts = new Map();
        for (const it of rawItems) labelCounts.set(it.baseLabel, (labelCounts.get(it.baseLabel) || 0) + 1);
        const labelSeen = new Map();
        const items = rawItems.map((it) => {
          const total = labelCounts.get(it.baseLabel) || 0;
          const ord = (labelSeen.get(it.baseLabel) || 0) + 1;
          labelSeen.set(it.baseLabel, ord);
          return {
            idx: it.idx,
            isFooter: it.isFooter,
            label: total > 1 ? `${it.baseLabel}（${ord}）` : it.baseLabel
          };
        });
        state.sheet = {
          type: "pick-floor-fullscreen",
          title: "选择要全屏的卡内界面",
          payload: { msgId: el.getAttribute("data-msg-id") || "", pickToken, items }
        };
        renderSheet();
        break;
      }
      case "pick-floor-fullscreen-target": {
        const msgId = el.getAttribute("data-msg-id") || "";
        const idx = el.getAttribute("data-panel-idx") || "";
        const isFooter = el.getAttribute("data-is-footer") === "1";
        const pickToken = el.getAttribute("data-pick-token") || "";
        const activePayload = state.sheet?.type === "pick-floor-fullscreen" ? state.sheet.payload : null;
        state.sheet = null;
        renderSheet();
        if (!activePayload || (activePayload.pickToken && activePayload.pickToken !== pickToken) || !idx) {
          showToast("原选择已过期，请重新打开");
          break;
        }
        let scopeEl = null;
        if (isFooter) {
          scopeEl = qs("#m-story-scroll [data-st-session-template]");
        } else if (msgId) {
          scopeEl = Array.from(qsa("#m-story-scroll .story-msg")).find((n) => n.getAttribute("data-msg-id") === msgId) || null;
        }
        if (!scopeEl) {
          showToast("原楼层已变化，请重新选择要全屏的卡内界面");
          break;
        }
        const candidateShells = Array.from(scopeEl.querySelectorAll(`.rph-author-panel-shell[data-rph-fs-panel-idx="${idx}"]:not([data-panel-empty="true"])`));
        const targetShell = pickToken
          ? candidateShells.find((s) => s.getAttribute("data-rph-fs-pick-token") === pickToken)
          : candidateShells[0];
        const targetBtn = targetShell?.querySelector('button[data-mode="fullscreen"]');
        if (targetBtn) {
          targetBtn.click();
        } else {
          showToast("原卡内界面已更新或不可用，请重新选择");
        }
        break;
      }
      case "msg-op": {
        const op = el.getAttribute("data-op");
        const mid = el.getAttribute("data-msg-id") || state.activeMsgActionsId || (state.centerModal && state.centerModal.msgId);
        const card = getCard(state.activeCardId);
        const msg = (card.messages || []).find((m) => m.id === mid);
        state.centerModal = null;
        state.activeMsgActionsId = null;
        if (!msg) { render(); break; }
        if (op === "edit") {
          state.sheet = { type: "edit-msg", title: `编辑第 #${msg.floor || 1} 层`, payload: { msgId: msg.id } };
          render();
          break;
        }
        if (op === "regen") {
          if (!Array.isArray(msg.swipes) || !msg.swipes.length) {
            msg.swipes = [(msg.paragraphs || []).slice()];
            msg.swipeId = 0;
          }
          const variants = [
            [
              "暖黄的台灯光线斜落在柜台绒布上，银发钟表匠收起放大镜，指腹轻轻擦过表盖背面的旧刻痕。",
              "“时间停下的地方，往往藏着不想被人问起的旧事。”他抬眼看你，语气平静而克制，“如果你真想修好它，得先告诉我表盘里少的那枚齿轮去哪儿了。”"
            ],
            [
              "窗外雪意渐深，老座钟在墙角发出沉缓的一声轻响。",
              "他把那枚停摆的银怀表重新推回你面前半寸，“修表容易，把七年前的那夜补回来才难。你确定要接着往下问？”"
            ],
            [
              "铜镊子在黄铜摆轮旁顿了一拍，玻璃窗上的霜花映出微弱的琥珀光。",
              "“表轴没有生锈，是有人亲手把它卡在了二十三点四十七分。”他抬眸看着你，声线极稳，“你想听实话，还是想听好听一点的版本？”"
            ]
          ];
          msg.regenCount = (msg.regenCount || 0) + 1;
          const nextCand = variants[(msg.regenCount - 1) % variants.length].slice();
          msg.swipes.push(nextCand);
          msg.swipeId = msg.swipes.length - 1;
          msg.paragraphs = nextCand.slice();
          render();
          showToast(`已生成第 ${msg.swipeId + 1}/${msg.swipes.length} 条候选（可左右切换）`);
          break;
        }
        if (op === "continue") {
          const contLine = "屋檐上的积雪滑落了一小撮，柜台铜灯的灯芯轻轻跳动，他在账本空白处落下一行极细的钢笔字，静静等你开口。";
          msg.paragraphs = (msg.paragraphs || []).concat([contLine]);
          if (Array.isArray(msg.swipes) && msg.swipes[msg.swipeId || 0]) {
            msg.swipes[msg.swipeId || 0] = msg.paragraphs.slice();
          }
          render();
          showToast("已续写拼接到本楼末尾（不插入玩家楼层）");
          break;
        }
        if (op === "fork") {
          const { save } = getActiveSaveAndBranch(card);
          const brId = `br-${Date.now()}`;
          const bName = `分支 #${(save.branches || []).length + 1}（自 #${msg.floor || 1} 层）`;
          save.branches.unshift({ id: brId, name: bName, floors: msg.floor || 1, forkedFromFloor: msg.floor || 1, messages: clone(card.messages.slice(0, msg.floor || 1)), updated: "刚刚" });
          save.updated = "刚刚";
          card.activeSaveId = save.id;
          card.activeBranchId = brId;
          card.activeBranch = bName;
          render();
          showToast(`已在「${save.name}」下新建分支：${bName}`);
          break;
        }
        if (op === "copy") {
          const rawTxt = (msg.paragraphs || []).join("\n\n").replace(/<[^>]+>/g, "");
          if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(rawTxt).catch(() => {});
          render();
          showToast("已复制本楼正文到剪贴板");
          break;
        }
        if (op === "tts") {
          if (state.localPluginsMasterEnabled === false) {
            showToast("本地插件运行总开关已关闭，请前往「插件」页顶部开启后再使用");
            break;
          }
          (card.messages || []).forEach((x) => { if (x.id !== msg.id) x.ttsPlaying = false; });
          msg.ttsPlaying = !msg.ttsPlaying;
          render();
          showToast(msg.ttsPlaying ? "开始朗读本楼对白" : "已停止语音朗读");
          break;
        }
        if (op === "translate") {
          if (state.localPluginsMasterEnabled === false) {
            showToast("本地插件运行总开关已关闭，请前往「插件」页顶部开启后再使用");
            break;
          }
          msg.translationText = "";
          showToast("请连接本地服务后翻译当前楼层");
          render();
          break;
        }
        if (op === "image") {
          if (state.localPluginsMasterEnabled === false) {
            showToast("本地插件运行总开关已关闭，请前往「插件」页顶部开启后再使用");
            break;
          }
          msg.generatedImg = msg.generatedImg ? "" : (card.cover || brandAsset("assets/card-st-clockmaker.png"));
          render();
          showToast(msg.generatedImg ? "已生成本楼场景配图" : "已收起本楼配图");
          break;
        }
        if (op === "delete") {
          if ((card.messages || []).length <= 1) {
            showToast("至少保留首条开场白消息，如需重置请开新档");
            render();
            break;
          }
          card.messages = (card.messages || []).filter((x) => x.id !== msg.id);
          card.messages.forEach((m, idx) => { m.floor = idx + 1; });
          render();
          showToast(`已删除第 #${msg.floor || 1} 层`);
          break;
        }
        render();
        break;
      }
      case "msg-swipe": {
        const mid = el.getAttribute("data-msg-id");
        const delta = Number(el.getAttribute("data-delta")) || 1;
        const card = getCard(state.activeCardId);
        const msg = (card.messages || []).find((m) => m.id === mid);
        if (msg && Array.isArray(msg.swipes) && msg.swipes.length > 1) {
          msg.swipeId = ((msg.swipeId || 0) + delta + msg.swipes.length) % msg.swipes.length;
          msg.paragraphs = msg.swipes[msg.swipeId].slice();
          render();
        }
        break;
      }
      case "save-msg-edit": {
        const mid = el.getAttribute("data-msg-id");
        const card = getCard(state.activeCardId);
        const msg = (card.messages || []).find((m) => m.id === mid);
        const ta = qs("#m-edit-msg-body");
        if (msg && ta) {
          const lines = ta.value.split(/\n{2,}/).map((s) => s.trim()).filter(Boolean);
          msg.paragraphs = lines.length ? lines : [ta.value.trim() || "（空）"];
        }
        state.sheet = null;
        render();
        showToast("已更新本楼预览（实机持久化待接入）");
        break;
      }
      case "msg-stop-tts": {
        const card = getCard(state.activeCardId);
        const msg = (card.messages || []).find((m) => m.id === el.getAttribute("data-msg-id"));
        if (msg) {
          const audioEl = document.querySelector(`[data-tts-audio-msg="${CSS.escape(String(msg.id))}"]`);
          if (audioEl && typeof audioEl.pause === "function") { try { audioEl.pause(); } catch {} }
          msg.ttsPlaying = false;
          msg.ttsAudioUrl = "";
        }
        render();
        break;
      }
      case "toggle-persisted-img-collapse": {
        const attId = el.getAttribute("data-att-id");
        if (!attId) break;
        const collapsedIds = (state.collapsedMediaAttIds ||= new Set());
        if (collapsedIds.has(attId)) collapsedIds.delete(attId);
        else collapsedIds.add(attId);
        render();
        break;
      }
      case "open-msg-image-opts": {
        const msgId = el.getAttribute("data-msg-id") || state.activeMsgActionsId || (state.centerModal && state.centerModal.msgId);
        state.centerModal = null;
        if (!msgId) break;
        const card = getCard(state.activeCardId);
        const msg = card ? (card.messages || []).find((m) => m.id === msgId) : null;
        if (!card || !msg) { state.sheet = null; render(); break; }
        const liveTarget = captureTurnMediaTarget({
          cardId: card.id,
          sessionId: card.sessionId,
          branchId: card.branchId || "",
          messageId: msg.id,
          revision: card.sessionRevision ?? 0,
          floorFingerprint: computeMessageFloorFingerprint(msg)
        });
        const hasBtnBinding = (
          el.hasAttribute("data-media-rev")
          || el.hasAttribute("data-media-fp")
          || el.hasAttribute("data-media-session-id")
          || el.hasAttribute("data-media-branch-id")
          || el.hasAttribute("data-media-card-id")
        );
        if (hasBtnBinding) {
          const btnTarget = captureTurnMediaTarget({
            cardId: el.hasAttribute("data-media-card-id") ? el.getAttribute("data-media-card-id") : liveTarget.cardId,
            sessionId: el.hasAttribute("data-media-session-id") ? el.getAttribute("data-media-session-id") : liveTarget.sessionId,
            branchId: el.hasAttribute("data-media-branch-id") ? el.getAttribute("data-media-branch-id") : liveTarget.branchId,
            messageId: msg.id,
            revision: el.hasAttribute("data-media-rev") ? el.getAttribute("data-media-rev") : liveTarget.revision,
            floorFingerprint: el.hasAttribute("data-media-fp") ? el.getAttribute("data-media-fp") : liveTarget.floorFingerprint
          });
          if (!isTurnMediaTargetStillCurrent(btnTarget, liveTarget)) {
            state.sheet = null;
            render();
            showToast("当前楼层、分支或版本已变化，已取消操作");
            break;
          }
        }
        state.sheet = { type: "msg-media-image-opts", title: "配图参数与多张生成", payload: { msgId: msg.id, target: liveTarget } };
        renderSheet();
        break;
      }
      case "msg-close-extra": {
        const card = getCard(state.activeCardId);
        const msg = (card.messages || []).find((m) => m.id === el.getAttribute("data-msg-id"));
        const f = el.getAttribute("data-field");
        if (msg && f) msg[f] = "";
        render();
        break;
      }
      case "open-plus-sheet": {
        const sc = el.getAttribute("data-scope") || "play";
        const sec = el.getAttribute("data-section") || "";
        const titleMap = { play: "聊天扩展功能", ws: "工坊扩展功能", ga: "创作助手扩展" };
        state.sheet = { type: "plus-overlay", title: titleMap[sc] || "扩展功能", payload: { scope: sc, section: sec } };
        renderSheet();
        break;
      }
      case "open-perm-quick-sheet":
        state.sheet = { type: "perm-quick", title: "选择改动权限" };
        renderSheet();
        break;
      case "open-session-history":
      case "open-sessions-sheet":
        state.sessionSearch = "";
        state.swipedKey = null;
        pushRoute("session-history", { scope: el.getAttribute("data-scope") || "ga" });
        break;
      case "open-ref-picker": {
        const sc = el.getAttribute("data-scope") || "ws";
        state.refPickerSearch = "";
        state.sheet = { type: "pick-ref-cards", title: "关联参考角色卡", payload: { scope: sc } };
        renderSheet();
        break;
      }
      case "toggle-ref-card": {
        const sc = el.getAttribute("data-scope") || "ws";
        const cid = el.getAttribute("data-card-id");
        const arr = sc === "ga" ? state.gaRefCardIds : state.wsRefCardIds;
        const idx = arr.indexOf(cid);
        if (idx >= 0) arr.splice(idx, 1);
        else arr.push(cid);
        render();
        break;
      }
      case "remove-ref-card": {
        const sc = el.getAttribute("data-scope") || "ws";
        const cid = el.getAttribute("data-card-id");
        if (sc === "ga") state.gaRefCardIds = state.gaRefCardIds.filter((x) => x !== cid);
        else state.wsRefCardIds = state.wsRefCardIds.filter((x) => x !== cid);
        render();
        break;
      }
      case "open-attachment-picker": {
        const sc = el.getAttribute("data-scope") || "ws";
        state.sheet = { type: "pick-attachment", title: sc === "play" ? "传图识图与附件" : "添加参考附件", payload: { scope: sc } };
        renderSheet();
        break;
      }
      case "trigger-local-attach": {
        const sc = el.getAttribute("data-scope") || "ws";
        const destination = state.playAttachments;
        openLocalFilePicker(sc === "play" ? "image/*" : "*/*", (file) => {
          const pushItem = (extra = {}) => {
            if (sc === 'play' && destination !== state.playAttachments) { showToast('输入已切换，图片未添加。'); return; }
            const item = { id: `att-${Date.now()}`, name: file.name, mediaType: file.type || extra.mediaType || "", bytes: file.size || 0, ...extra };
            if (sc === "ga") state.gaAttachments.push(item);
            else if (sc === "ws") state.wsAttachments.push(item);
            else state.playAttachments.push(item);
            state.sheet = null;
            render();
            showToast(`已添加附件：${file.name}`);
          };
          if (sc === "play" || String(file.type || "").startsWith("image/")) {
            const reader = new FileReader();
            reader.onload = () => {
              const dataUrl = typeof reader.result === "string" ? reader.result : "";
              const comma = dataUrl.indexOf(",");
              const base64 = comma >= 0 ? dataUrl.slice(comma + 1) : "";
              const mimeMatch = /^data:([^;]+);base64,/i.exec(dataUrl);
              const mediaType = mimeMatch?.[1] || file.type || "image/png";
              pushItem({ dataUrl, src: dataUrl, base64, mediaType, ...(sc === 'play' ? { mimeType: mediaType } : {}) });
            };
            reader.onerror = () => showToast("图片读取失败，请重新选择");
            reader.readAsDataURL(file);
          } else {
            pushItem();
          }
        });
        break;
      }
      case "add-sample-attachment": {
        const sc = el.getAttribute("data-scope") || "ws";
        const fname = el.getAttribute("data-fname") || "参考文件.txt";
        const item = { id: `att-${Date.now()}`, name: fname };
        if (sc === "ga") state.gaAttachments.push(item);
        else if (sc === "ws") state.wsAttachments.push(item);
        else state.playAttachments.push(item);
        state.sheet = null;
        render();
        showToast(`已附加：${fname}`);
        break;
      }
      case "remove-attachment": {
        const sc = el.getAttribute("data-scope") || "ws";
        const aid = el.getAttribute("data-att-id");
        if (sc === "ga") state.gaAttachments = state.gaAttachments.filter((x) => x.id !== aid);
        else if (sc === "ws") state.wsAttachments = state.wsAttachments.filter((x) => x.id !== aid);
        else state.playAttachments = state.playAttachments.filter((x) => x.id !== aid);
        render();
        break;
      }
      case "open-save-as-card-sheet":
        state.sheet = { type: "save-as-card", title: host ? '把对话带到新卡工坊' : '将当前对话存为新角色卡' };
        renderSheet();
        break;
      case "confirm-save-as-card": {
        const ti = qs("#m-save-card-title");
        const eg = qs("#m-save-card-eng");
        const title = (ti && ti.value.trim()) || "新原创角色卡";
        const sysId = (eg && eg.value) || "st";
        const sess = getActiveGaSession();
        const summary = (sess && sess.messages && sess.messages.length)
          ? sess.messages.map((m) => m.text).join(" ").slice(0, 120)
          : "由创作助手自由对话沉淀生成的角色卡草稿。";
        const nc = {
          id: `card-ga-${Date.now()}`, title, author: "小堡", systemId: sysId, tags: ["创作助手生成"], cover: brandAsset("assets/card-st-library.png"),
          synopsis: summary, greetings: [`【默认开场】${title} 的故事由此展开……`], activeBranch: "主线存档",
          branches: [{ id: "b1", name: "主线存档", floors: 1, updated: "刚刚" }],
          messages: [{ id: `m-${Date.now()}`, role: "assistant", speaker: title, floor: 1, paragraphs: [summary] }],
          creatorVersion: "v0.1.0",
          wsExt: { persona: summary, personality: "", scenario: "", mesExample: "", systemPrompt: "", postHistory: "", depthPromptText: "", depthPromptNum: 4, depthPromptRole: "system", creatorNotes: "来自创作助手对话存卡", greetingBodies: [summary] },
          worldbook: [], regexes: [], thScripts: [], variables: {}
        };
        state.cards.unshift(nc);
        state.wsEngineId = sysId;
        state.wsCardId = nc.id;
        state.sheet = null;
        showToast(`已创建《${title}》并进入卡片工坊`);
        pushRoute("workshop-card", { cardId: nc.id });
        break;
      }
      case "open-card-scripts-sheet":
        state.sheet = { type: "card-scripts", title: "卡内交互脚本" };
        renderSheet();
        break;
      case "play-toggle-card-script": {
        const sc = (getCard(state.activeCardId).thScripts || []).find((x) => x.id === el.getAttribute("data-sc-id"));
        if (sc) sc.enabled = !sc.enabled;
        renderSheet();
        break;
      }
      case "play-run-script-btn": {
        const bn = el.getAttribute("data-btn-name") || "快捷脚本";
        state.sheet = null;
        renderSheet();
        showToast(`已触发卡内脚本「${bn}」`);
        break;
      }
      case "open-pick-cover-sheet":
        state.sheet = { type: "pick-cover", title: "更换作品封面", payload: { cardId: el.getAttribute("data-card-id") } };
        renderSheet();
        break;
      case "trigger-local-cover": {
        const cid = el.getAttribute("data-card-id");
        openLocalFilePicker("image/*", (file) => {
          const reader = new FileReader();
          reader.onload = () => {
            const c = getCard(cid);
            c.cover = reader.result;
            state.sheet = null;
            render();
            showToast("已更换本地封面图片");
          };
          reader.onerror = () => showToast("封面图片读取失败，请重新选择");
          reader.readAsDataURL(file);
        });
        break;
      }
      case "apply-card-cover": {
        const c = getCard(el.getAttribute("data-card-id"));
        c.cover = el.getAttribute("data-src");
        state.sheet = null;
        render();
        showToast("作品封面已更新");
        break;
      }
      case "export-card-json": {
        const c = getCard(el.getAttribute("data-card-id"));
        void triggerDownload(`${c.title || "character-card"}.json`, JSON.stringify(c, null, 2), "application/json;charset=utf-8", `已导出《${c.title}》JSON 角色卡`);
        break;
      }
      case "export-card-png": {
        const c = getCard(el.getAttribute("data-card-id"));
        void (async () => {
          try {
            const resp = await fetch(c.cover);
            if (!resp.ok) throw new Error("无法读取角色卡图片数据");
            const blob = await resp.blob();
            await triggerDownload(`${c.title || "character-card"}.png`, blob, blob.type || "image/png", `已导出《${c.title}》PNG 原卡`);
          } catch (error) {
            showToast(error?.message || "导出 PNG 原卡失败");
          }
        })();
        break;
      }
      case "open-external-migration": {
        if (!isExternalMigrationAvailable()) {
          showToast("当前版本未开启外部迁移服务");
          break;
        }
        const presetCardId = el.getAttribute("data-card-id") || undefined;
        state.sheet = null;
        void pushRoute("external-migration", presetCardId ? { cardId: presetCardId } : {});
        break;
      }
      case "trigger-local-import": {
        const kind = el.getAttribute("data-kind") || "card";
        openLocalFilePicker(kind === "zip" ? ".zip" : ".png,.json,.charx", (file) => {
          const lowerName = file.name.toLowerCase();
          const isZip = kind === "zip" || lowerName.endsWith(".zip");
          const baseName = file.name.replace(/\.[^.]+$/, "") || "导入角色卡";
          state.importDraft = isZip
            ? { isZipBackup: true, sourceFile: file.name, formatLabel: "便携备份 ZIP（本页演示）" }
            : {
                isZipBackup: false,
                isDemoPreview: true,
                title: baseName,
                sourceFile: file.name,
                formatLabel: lowerName.endsWith(".charx") ? "CHARX 文件名示例" : (lowerName.endsWith(".json") ? "JSON 文件名示例" : "PNG 文件名示例"),
                cover: brandAsset("assets/card-share-train.png"),
                synopsis: `仅按文件名 ${file.name} 生成的本页演示预检，未解析卡内内容，也不会持久入库；完整导入请接入电脑端。`,
                badges: ["本页演示", "未解析内容", "未持久保存"],
                engineId: state.wsEngineId === "agent-tavern" ? "agent-tavern" : "st"
              };
          state.sheet = null;
          pushRoute("import-preflight");
        });
        break;
      }
      case "demo-import-card": {
        state.importDraft = {
          isZipBackup: false,
          title: "雾夜列车长",
          sourceFile: "fog-night-conductor.png",
          formatLabel: "ST V3 PNG",
          cover: brandAsset("assets/card-share-train.png"),
          synopsis: "零点过后才停靠的旧蒸汽环线，车票背面写着失踪乘客的名字。",
          badges: ["开场白 2 条", "世界书 4 条", "正则 2 条", "脚本 1 个"],
          engineId: state.wsEngineId === "agent-tavern" ? "agent-tavern" : "st"
        };
        state.sheet = null;
        pushRoute("import-preflight");
        break;
      }
      case "confirm-import-zip": {
        const fname = (state.importDraft && state.importDraft.sourceFile) || "portable-backup.zip";
        state.importDraft = null;
        popRoute();
        showToast(`已预检 ${fname}（实机解压恢复将在接入电脑端后启用）`);
        break;
      }
      case "import-set-engine": {
        if (state.importDraft) state.importDraft.engineId = el.getAttribute("data-eng") || "st";
        render();
        break;
      }
      case "confirm-import-preflight": {
        const d = state.importDraft;
        if (!d) break;
        const ti = qs("#m-import-title");
        const sy = qs("#m-import-synopsis");
        const title = (ti && ti.value.trim()) || d.title || "导入角色卡";
        const synopsis = (sy && sy.value.trim()) || d.synopsis || "";
        const nc = {
          id: `card-imp-${Date.now()}`, title, author: "本地原卡", systemId: d.engineId || "st",
          tags: ["悬疑", "导入"], cover: d.cover || brandAsset("assets/card-share-train.png"), synopsis,
          greetings: [`【默认开场】站台广播突然哑声，手持铜灯的${title}停在你面前。`, "【备选开场】零点三分的末班车门缓缓滑开，车厢里只有一盏晃动的油灯。"],
          activeBranch: "主线存档",
          branches: [{ id: "b1", name: "主线存档", floors: 1, updated: "刚刚" }],
          messages: [{ id: `m-${Date.now()}`, role: "assistant", speaker: title, floor: 1, paragraphs: [synopsis || "新的故事由此开始……"] }],
          creatorVersion: "v1.0.0",
          wsExt: { persona: synopsis, personality: "冷静、讲规矩", scenario: "雾夜零点站台", mesExample: "", systemPrompt: "", postHistory: "", depthPromptText: "", depthPromptNum: 4, depthPromptRole: "system", creatorNotes: "", greetingBodies: [synopsis || "新的故事由此开始……", "零点三分的末班车门缓缓滑开，车厢里只有一盏晃动的油灯。"] },
          worldbook: [], regexes: [], thScripts: [], variables: {}
        };
        state.cards.unshift(nc);
        state.importDraft = null;
        popRoute();
        showToast(d.isDemoPreview ? `已添加到本页演示书架《${title}》（未持久保存，仅预览）` : `已添加到本页示例《${title}》（${nc.systemId === "agent-tavern" ? "AT" : "ST"}，未持久保存）`);
        break;
      }
      case "open-context-detail-sheet": {
        state.sheet = {
          type: "context-detail",
          title: "上下文与缓存实时监控",
          payload: { scopeKind: el.getAttribute("data-scope") || "workshop" }
        };
        renderSheet();
        break;
      }
      case "set-memory-layer": {
        state.memoryLayer = el.getAttribute("data-layer") || "story";
        render();
        break;
      }
      case "memory-status-filter": {
        state.memoryStatusFilter = el.getAttribute("data-status") || "all";
        render();
        break;
      }
      case "open-personal-memory": {
        state.drawerOpen = false;
        state.memoryLayer = "player";
        pushRoute("card-memory", { cardId: state.activeCardId });
        break;
      }
      case "open-personal-memory-create-sheet": {
        state.sheet = { type: "personal-memory-create", title: "新增个人偏好记忆", payload: { layer: state.memoryLayer || "player" } };
        renderSheet();
        break;
      }
      case "open-personal-memory-edit-sheet": {
        const id = el.getAttribute("data-id") || el.getAttribute("data-pm-id") || "";
        const entry = (state.personalMemories || []).find((pm) => pm.id === id);
        if (!entry) {
          showToast("未找到该条偏好记忆");
          break;
        }
        state.sheet = {
          type: "personal-memory-edit",
          title: "编辑个人偏好记忆",
          payload: {
            id: entry.id,
            title: String(entry.title || ""),
            text: String(entry.text || entry.body || entry.content || ""),
          },
        };
        renderSheet();
        break;
      }
      case "open-lw-narration-sheet": {
        state.sheet = { type: "lw-narration", title: "切换会话叙事视角", payload: { cardId: el.getAttribute("data-card-id") || state.activeCardId } };
        renderSheet();
        break;
      }
      case "open-lw-difficulty-sheet": {
        state.sheet = { type: "lw-difficulty", title: "选择本局难度", payload: { cardId: el.getAttribute("data-card-id") || state.activeCardId } };
        renderSheet();
        break;
      }
      case "lw-set-difficulty": {
        const card = getCard(el.getAttribute("data-card-id") || state.activeCardId);
        card.lwDifficultyMode = el.getAttribute("data-mode") || "hardcore";
        state.sheet = null;
        render();
        break;
      }
      case "open-lw-trainer-sheet": {
        state.sheet = { type: "lw-trainer", title: "风灵月影修改器 · LWN 活世界微调台", payload: { cardId: el.getAttribute("data-card-id") || state.activeCardId } };
        renderSheet();
        break;
      }
      case "jump-context-plugin": {
        state.sheet = null;
        pushRoute("plugin-detail", { plgId: "plg-dsh-context" });
        break;
      }
      case "open-sandbox-play": {
        const cid = el.getAttribute("data-card-id") || state.wsCardId;
        state.activeCardId = cid;
        state.sandboxTrialCardId = cid;
        state.sandboxSyncApplied = false;
        state.sandboxTrialLog = [];
        state.sandboxTrialSummary = "";
        state.swipedKey = null;
        pushRoute("play-room", { cardId: cid });
        showToast("已进入隔离试玩沙箱，不影响正式存档");
        break;
      }
      case "sandbox-auto-trial": {
        const card = getCard(state.sandboxTrialCardId || state.activeCardId);
        const wbCount = (card.worldbook || []).filter((w) => w.enabled !== false).length;
        state.sandboxTrialLog = [
          `第 1 轮（开场与人设锚点）：语气克制一致，未出现代写玩家动作`,
          `第 2 轮（世界书触发检查）：命中 ${Math.min(wbCount, 2)} 条有效设定，未见冗余常驻溢出`,
          `第 3 轮（格式与脚本隔离）：0 协议标签泄露，状态变量读取正常`
        ];
        state.sandboxTrialSummary = `【隔离试玩 3 轮自动体检报告 · 《${card.title}》】\n- 3/3 轮推进正常，0 协议泄露，0 越权抢话\n- 建议：检查未闭环的 [InitVar] 变量更新规则，并在开场后 2 轮测试关键词触发灵敏度`;
        render();
        showToast("自动 3 轮体检完成（3/3 通过 · 点「回工坊」可带回给 Agent）");
        break;
      }
      case "sandbox-back-workshop": {
        const cid = state.sandboxTrialCardId || state.activeCardId;
        const summary = state.sandboxTrialSummary || "";
        state.sandboxTrialCardId = null;
        state.sandboxSyncApplied = false;
        state.sandboxTrialLog = [];
        state.sandboxTrialSummary = "";
        state.wsCardId = cid;
        state.tab = "workshop";
        if (summary) {
          const sess = getActiveWsSession(cid);
          sess.messages.push(
            { id: `wsu-trial-${Date.now()}`, role: "user", text: summary },
            {
              id: `wsa-trial-${Date.now() + 1}`,
              role: "assistant",
              text: "已收到隔离试玩 3 轮体检结果，我整理了一版针对性的精修蓝图，确认后即可分批写入：",
              diff: {
                kind: "blueprint",
                status: "pending",
                open: true,
                blueprint: {
                  title: "试玩体检闭环精修蓝图",
                  blueprint: "1. 补齐 [InitVar] 对应的 [mvu_update] 变量更新规则，消除 MVU 断链风险；\n2. 为核心伏笔世界书增加黏性 2 轮与别名触发词，降低长局漏触。",
                  checklist: [
                    "补充世界书条目：[mvu_update] 好感度与时间槽位更新规则",
                    "优化「七年前雪夜的失约真相」触发关键词组与黏性轮数",
                    "回跑静态体检确认 0 错误 0 告警"
                  ]
                }
              }
            }
          );
          sess.updatedAt = "刚刚";
          state.routeStack = [{ name: "workshop-card", params: { cardId: cid } }, { name: "workshop-agent", params: {} }];
          showToast("已将 3 轮试玩诊断带回工坊工作区");
        } else {
          state.routeStack = [{ name: "workshop-card", params: { cardId: cid } }];
        }
        render();
        break;
      }
      case "open-sandbox-sync-sheet": {
        state.sheet = { type: "sandbox-sync", title: "查看工坊同步差异" };
        renderSheet();
        break;
      }
      case "sandbox-sync-apply": {
        state.sandboxSyncApplied = true;
        state.sheet = null;
        render();
        showToast("已将工坊改动热同步到当前正式存档，可随时撤销");
        break;
      }
      case "sandbox-sync-undo": {
        state.sandboxSyncApplied = false;
        render();
        showToast("已撤销本次热同步，恢复正式存档原状");
        break;
      }
      case "export-session-archive": {
        if (exportSessionBusy) {
          showToast("正在导出完整对话记录，请稍候…");
          return;
        }
        exportSessionBusy = true;
        try {
          const c = getCard(el.getAttribute("data-card-id") || state.activeCardId);
          const snapshot = state.host?.snapshots[c.id];
          const isLwExport = c.runtimeId === "cooperative-rp-runtime" || snapshot?.runtimeId === "cooperative-rp-runtime";
          const usesMemoryV1 = Boolean(state.storyMemoryV1?.active && state.storyMemoryV1.cardId === c.id);
          const omitMemories = isLwExport || usesMemoryV1;
          const memoryMeta = isLwExport
            ? { memoriesIncluded: false, memoryNote: "LWN 当前不在此导出中包含记忆（非可恢复备份）" }
            : (usesMemoryV1
              ? { memoriesIncluded: false, memoryNote: "本文件仅导出可见对话，不含记忆与私人手记（完整保全请使用原生整库备份）" }
              : { memories: getCardMemories(c.id), memoriesIncluded: true });
          let writingPresetOverride = state.sessionWritingPresetByCard[c.id] || '';
          if (!state.host?.trial && canChooseWritingPreset(state.host?.writingRuntimeIds, snapshot)) {
            try {
              const value = await api.writingPresets.read({ scope: snapshot.memoryScope, workId: snapshot.workId, sessionId: snapshot.sessionId });
              writingPresetOverride = value.source === 'session' ? value.presetId : '';
            } catch (error) {
              if (error.code !== 'WRITING_PRESET_UNSUPPORTED') { showToast(error); return; }
            }
          }
          const canFullHistory = !state.host?.trial
            && supportsHistory(state.host, 'historyPage', snapshot)
            && typeof api?.play?.historyPage === 'function';
          if (canFullHistory) {
            const histInput = historyInput(snapshot);
            if (!histInput) {
              showToast("缺少有效的存档身份信息，未导出对话记录。");
              return;
            }
            let full;
            try {
              full = await exportFullHistoryMessages({
                historyPage: (params) => api.play.historyPage(params),
                input: histInput,
                limit: 60
              });
            } catch (error) {
              if (error?.code === 'REVISION_STALE' || error?.code === 'PLAY_SCOPE_INVALID') {
                showToast("存档版本或范围已变化，未导出不完整记录，请刷新后重试。");
              } else {
                showToast(`读取完整历史失败，未导出不完整记录：${error?.message || error}`);
              }
              return;
            }
            const liveSnap = state.host?.snapshots?.[c.id];
            const liveInput = liveSnap ? historyInput(liveSnap) : null;
            if (
              !liveInput
              || liveInput.bindingId !== histInput.bindingId
              || liveInput.expectedRevision !== histInput.expectedRevision
              || JSON.stringify(liveInput.scope) !== JSON.stringify(histInput.scope)
            ) {
              showToast("导出期间存档或分支已变化，未导出旧版本记录，请重试。");
              return;
            }
            const turnCount = full.totalTurns ?? resolveSnapshotTurnCount(snapshot, c);
            const payload = {
              exportedAt: new Date().toISOString(),
              exportKind: "dialogue-transcript",
              nonRecoverableBackup: true,
              cardId: c.id,
              title: c.title,
              systemId: c.systemId,
              runtimeId: snapshot?.runtimeId || c.runtimeId,
              activeBranch: c.activeBranch || "主线存档",
              revision: full.revision,
              ...(turnCount !== null ? { turnCount } : {}),
              writingPresetOverride,
              messages: full.messages,
              ...memoryMeta
            };
            const fileSuffix = omitMemories ? "对话记录" : "存档";
            const okMsg = isLwExport
              ? `已导出《${c.title}》${full.messages.length} 条可见对话（${turnCount !== null ? `${turnCount} 轮，` : ""}不含记忆，非可恢复备份）`
              : (usesMemoryV1
                ? `已导出《${c.title}》${full.messages.length} 条可见对话（不含记忆与私人手记，非可恢复备份）`
                : `已导出《${c.title}》${full.messages.length} 条可见对话与旧版记忆（非可恢复备份）`);
            await triggerDownload(`${c.title || "session"}-${fileSuffix}.json`, JSON.stringify(payload, null, 2), "application/json;charset=utf-8", okMsg);
            break;
          }
          const onlyLoadedWindow = Boolean(snapshot?.hasEarlier);
          const payload = {
            exportedAt: new Date().toISOString(),
            exportKind: omitMemories ? "dialogue-transcript" : "session-archive",
            nonRecoverableBackup: true,
            ...(onlyLoadedWindow ? { onlyLoadedWindow: true } : {}),
            cardId: c.id,
            title: c.title,
            systemId: c.systemId,
            activeBranch: c.activeBranch || "主线存档",
            writingPresetOverride,
            messages: c.messages || [],
            ...memoryMeta
          };
          const fallbackMsg = onlyLoadedWindow
            ? `已导出《${c.title}》当前已加载窗口的 ${(c.messages || []).length} 条对话（更早轮次未包含，非可恢复备份）`
            : (isLwExport
              ? `已导出《${c.title}》当前 ${(c.messages || []).length} 条可见对话（不含记忆，非可恢复备份）`
              : (usesMemoryV1
                ? `已导出《${c.title}》当前 ${(c.messages || []).length} 条可见对话（不含记忆与私人手记，非可恢复备份）`
                : `已导出《${c.title}》本局聊天与旧版记忆存档（非可恢复备份）`));
          await triggerDownload(`${c.title || "session"}-${omitMemories ? "对话记录" : "存档"}.json`, JSON.stringify(payload, null, 2), "application/json;charset=utf-8", fallbackMsg);
        } finally {
          exportSessionBusy = false;
        }
        break;
      }
      case "toggle-play-cover-bg":
        state.playCoverBgEnabled = !state.playCoverBgEnabled;
        render();
        break;
      case "toggle-card-safety": {
        const cid = el.getAttribute("data-card-id") || state.activeCardId;
        const k = el.getAttribute("data-key");
        const s = getCardSafety(cid);
        if (k) s[k] = !s[k];
        render();
        break;
      }
      case "toggle-card-interactive": getCardSafety(el.getAttribute('data-card-id') || state.activeCardId).enhancedUi = !getCardSafety(el.getAttribute('data-card-id') || state.activeCardId).enhancedUi; render(); break;
      case "toggle-default-card-interactive": state.defaultFullCardInteractive = !state.defaultFullCardInteractive; render(); break;
      case "open-card-saves":
        state.swipedKey = null;
        pushRoute("card-saves", { cardId: el.getAttribute("data-card-id") || state.activeCardId });
        break;
      case "open-save-branches": {
        if (suppressSwipeClick) { suppressSwipeClick = false; break; }
        if (state.swipedKey) { state.swipedKey = null; render(); break; }
        pushRoute("save-branches", {
          cardId: el.getAttribute("data-card-id") || state.activeCardId,
          saveId: el.getAttribute("data-save-id")
        });
        break;
      }
      case "open-new-save-sheet": {
        const targetCardId = el.getAttribute("data-card-id") || currentRoute()?.params?.cardId || state.activeCardId;
        state.sheet = { type: "new-save-greeting", title: "新建存档", payload: { cardId: targetCardId, anchorId: "", actorId: null } };
        renderSheet();
        break;
      }
      case "select-m-lw-anchor":
        if (state.sheet?.type === "new-save-greeting") {
          state.sheet.payload.anchorId = el.getAttribute("data-anchor-id") || "";
          state.sheet.payload.actorId = null;
          renderSheet();
        }
        break;
      case "select-m-lw-anchor-actor":
        if (state.sheet?.type === "new-save-greeting") {
          state.sheet.payload.actorId = el.getAttribute("data-actor-id") || null;
          renderSheet();
        }
        break;
      case "create-save-from-greeting": {
        const c = getCard(el.getAttribute("data-card-id"));
        const saves = ensureCardSaves(c);
        const idx = Number(el.getAttribute("data-idx")) || 0;
        const svId = `sv-${Date.now()}`;
        const brId = `br-${Date.now() + 1}`;
        const svName = `存档 #${saves.length + 1}（开场 ${idx + 1}）`;
        saves.unshift({
          id: svId,
          name: svName,
          greetingIdx: idx,
          updated: "刚刚",
          branches: [{ id: brId, name: "主线剧情", floors: 1, forkedFromFloor: 0, updated: "刚刚" }]
        });
        c.activeSaveId = svId;
        c.activeBranchId = brId;
        c.activeBranch = "主线剧情";
        c.activeGreetingIdx = idx;
        const body = expandGreeting((c.wsExt && c.wsExt.greetingBodies && c.wsExt.greetingBodies[idx]) || (c.greetings && c.greetings[idx]) || "", state.userPersonas.find(p => p.id === state.activePersonaId)?.name, c.title);
        c.messages = [{ id: `m-new-${Date.now()}`, role: "assistant", speaker: c.title, floor: 1, paragraphs: [body] }];
        state.sheet = null;
        if (state.routeStack.some((r) => r.name === "play-room")) {
          while (state.routeStack.length && currentRoute().name !== "play-room") state.routeStack.pop();
          render();
        } else {
          const r = currentRoute();
          if (r && (r.name === "card-saves" || r.name === "save-branches")) popRoute();
          else render();
        }
        showToast(`已新建「${svName}」`);
        break;
      }
      case "create-save-branch": {
        const c = getCard(el.getAttribute("data-card-id") || state.activeCardId);
        const saves = ensureCardSaves(c);
        const sv = saves.find((s) => s.id === el.getAttribute("data-save-id")) || saves[0];
        const curFloor = (c.messages && c.messages.length) ? (c.messages[c.messages.length - 1].floor || c.messages.length) : 1;
        const brId = `br-${Date.now()}`;
        const bName = `分支 #${(sv.branches || []).length + 1}（自 #${curFloor} 层）`;
        sv.branches.unshift({ id: brId, name: bName, floors: curFloor, forkedFromFloor: curFloor, updated: "刚刚" });
        sv.updated = "刚刚";
        c.activeSaveId = sv.id;
        c.activeBranchId = brId;
        c.activeBranch = bName;
        render();
        showToast(`已在「${sv.name}」下新建分支`);
        break;
      }
      case "pick-save-branch": {
        if (suppressSwipeClick) { suppressSwipeClick = false; break; }
        if (state.swipedKey) { state.swipedKey = null; render(); break; }
        const c = getCard(el.getAttribute("data-card-id") || state.activeCardId);
        const saves = ensureCardSaves(c);
        const sv = saves.find((s) => s.id === el.getAttribute("data-save-id")) || saves[0];
        const br = (sv.branches || []).find((b) => b.id === el.getAttribute("data-branch-id")) || sv.branches[0];
        c.activeSaveId = sv.id;
        c.activeBranchId = br.id;
        switchVisibleBranch(c, br);
        if (state.routeStack.some((r) => r.name === "play-room")) {
          while (state.routeStack.length && currentRoute().name !== "play-room") state.routeStack.pop();
          render();
        } else {
          popRoute();
        }
        showToast(`已切换至：${sv.name} · ${br.name}`);
        break;
      }
      case "open-save-actions-sheet": {
        state.swipedKey = null;
        const c = getCard(el.getAttribute("data-card-id"));
        const sv = ensureCardSaves(c).find((s) => s.id === el.getAttribute("data-save-id"));
        if (sv) {
          state.sheet = { type: "save-actions", title: `存档 · ${sv.name}`, payload: { cardId: c.id, saveId: sv.id } };
          renderSheet();
        }
        break;
      }
      case "open-branch-actions-sheet": {
        state.swipedKey = null;
        const c = getCard(el.getAttribute("data-card-id"));
        const sv = ensureCardSaves(c).find((s) => s.id === el.getAttribute("data-save-id"));
        const br = sv && (sv.branches || []).find((b) => b.id === el.getAttribute("data-branch-id"));
        if (sv && br) {
          state.sheet = { type: "save-actions", title: `分支 · ${br.name}`, payload: { cardId: c.id, saveId: sv.id, branchId: br.id } };
          renderSheet();
        }
        break;
      }
      case "open-rename-save-sheet": {
        state.swipedKey = null;
        const c = getCard(el.getAttribute("data-card-id"));
        const sv = ensureCardSaves(c).find((s) => s.id === el.getAttribute("data-save-id"));
        state.sheet = { type: "rename-save", title: "重命名存档", payload: { cardId: c.id, saveId: sv && sv.id, currentName: sv ? sv.name : "" } };
        render();
        break;
      }
      case "open-rename-branch-sheet": {
        state.swipedKey = null;
        const c = getCard(el.getAttribute("data-card-id"));
        const sv = ensureCardSaves(c).find((s) => s.id === el.getAttribute("data-save-id"));
        const br = sv && (sv.branches || []).find((b) => b.id === el.getAttribute("data-branch-id"));
        state.sheet = { type: "rename-save", title: "重命名分支", payload: { cardId: c.id, saveId: sv && sv.id, branchId: br && br.id, currentName: br ? br.name : "" } };
        render();
        break;
      }
      case "confirm-rename-save": {
        const c = getCard(el.getAttribute("data-card-id"));
        const svId = el.getAttribute("data-save-id");
        const brId = el.getAttribute("data-branch-id");
        const inp = qs("#m-rename-save-input");
        const nextName = inp ? inp.value.trim() : "";
        if (!nextName) { showToast("请输入名称"); break; }
        const sv = ensureCardSaves(c).find((s) => s.id === svId);
        if (sv) {
          if (brId) {
            const br = (sv.branches || []).find((b) => b.id === brId);
            if (br) {
              br.name = nextName;
              if (c.activeSaveId === sv.id && c.activeBranchId === br.id) c.activeBranch = nextName;
            }
          } else {
            sv.name = nextName;
          }
        }
        state.sheet = null;
        render();
        showToast(`已重命名为「${nextName}」`);
        break;
      }
      case "delete-card-save": {
        const c = getCard(el.getAttribute("data-card-id"));
        const svId = el.getAttribute("data-save-id");
        const saves = ensureCardSaves(c);
        const target = saves.find((s) => s.id === svId);
        c.saves = saves.filter((s) => s.id !== svId);
        if (c.activeSaveId === svId && c.saves[0]) {
          c.activeSaveId = c.saves[0].id;
          const b0 = c.saves[0].branches && c.saves[0].branches[0];
          if (b0) { c.activeBranchId = b0.id; c.activeBranch = b0.name; }
        }
        state.swipedKey = null;
        state.sheet = null;
        render();
        showToast(`已删除存档「${target ? target.name : ""}」`);
        break;
      }
      case "delete-save-branch": {
        const c = getCard(el.getAttribute("data-card-id"));
        const sv = ensureCardSaves(c).find((s) => s.id === el.getAttribute("data-save-id"));
        const brId = el.getAttribute("data-branch-id");
        if (sv) {
          const target = (sv.branches || []).find((b) => b.id === brId);
          sv.branches = (sv.branches || []).filter((b) => b.id !== brId);
          if (c.activeSaveId === sv.id && c.activeBranchId === brId && sv.branches[0]) {
            c.activeBranchId = sv.branches[0].id;
            c.activeBranch = sv.branches[0].name;
          }
          showToast(`已删除分支「${target ? target.name : ""}」`);
        }
        state.swipedKey = null;
        state.sheet = null;
        render();
        break;
      }
      case "new-agent-session": {
        const sc = el.getAttribute("data-scope") || "ga";
        if (sc !== "ga" && host?.isEligibleEditChatCard?.(getCard(state.wsCardId)) && typeof host.createWorkshopBlankChat === "function") {
          host.createWorkshopBlankChat(state.wsCardId);
          state.sheet = null;
          state.swipedKey = null;
          const r = currentRoute();
          if (r && r.name === "session-history") popRoute();
          else render();
          showToast("已新建空白对话，发送首句后保存至后端");
          break;
        }
        const nid = `${sc}-${Date.now()}`;
        if (sc === "ga") {
          state.gaSessions.unshift({ id: nid, title: "新对话", updatedAt: "刚刚", messages: [] });
          state.activeGaSessionId = nid;
        } else {
          const list = getCardWsSessions(state.wsCardId);
          list.unshift({ id: nid, title: "新工作区对话", updatedAt: "刚刚", messages: [] });
          state.activeWsSessionByCard[state.wsCardId] = nid;
          state.wsDraftPrefill = null;
        }
        state.sheet = null;
        state.swipedKey = null;
        const r = currentRoute();
        if (r && r.name === "session-history") popRoute();
        else render();
        showToast("已创建新对话窗口");
        break;
      }
      case "pick-agent-session": {
        if (suppressSwipeClick) { suppressSwipeClick = false; break; }
        if (state.swipedKey) { state.swipedKey = null; render(); break; }
        const sc = el.getAttribute("data-scope") || "ga";
        const sid = el.getAttribute("data-sid");
        if (sc === "ga") state.activeGaSessionId = sid;
        else if (host?.isEligibleEditChatCard?.(getCard(state.wsCardId)) && typeof host.selectWorkshopEditChat === "function") {
          state.activeWsSessionByCard[state.wsCardId] = sid;
          state.wsDraftPrefill = null;
          void host.selectWorkshopEditChat(state.wsCardId, sid);
        } else {
          state.activeWsSessionByCard[state.wsCardId] = sid;
          state.wsDraftPrefill = null;
        }
        state.sheet = null;
        const r = currentRoute();
        if (r && r.name === "session-history") popRoute();
        else render();
        break;
      }
      case "pin-agent-session": {
        const sc = el.getAttribute("data-scope") || "ga";
        const sid = el.getAttribute("data-sid");
        const list = sc === "ga" ? state.gaSessions : getCardWsSessions(state.wsCardId);
        const s = list.find((x) => x.id === sid);
        if (s) s.pinned = !s.pinned;
        state.swipedKey = null;
        render();
        break;
      }
      case "del-agent-session": {
        const sc = el.getAttribute("data-scope") || "ga";
        const sid = el.getAttribute("data-sid");
        if (sc === "ga") {
          state.gaSessions = state.gaSessions.filter((s) => s.id !== sid);
          if (state.activeGaSessionId === sid && state.gaSessions[0]) state.activeGaSessionId = state.gaSessions[0].id;
        } else {
          state.wsSessionsByCard[state.wsCardId] = getCardWsSessions(state.wsCardId).filter((s) => s.id !== sid);
          if (state.activeWsSessionByCard[state.wsCardId] === sid && state.wsSessionsByCard[state.wsCardId][0]) {
            state.activeWsSessionByCard[state.wsCardId] = state.wsSessionsByCard[state.wsCardId][0].id;
          }
        }
        state.swipedKey = null;
        showToast("已删除该对话窗口");
        render();
        break;
      }
      case "ws-toggle-scope-sheet":
        state.wsTargetCurrent = !state.wsTargetCurrent;
        state.sheet = null;
        showToast(state.wsTargetCurrent ? "改动范围：仅当前区域" : "改动范围：整张角色卡");
        render();
        break;
      case "open-memory-edit-sheet": {
        if (suppressSwipeClick) { suppressSwipeClick = false; break; }
        if (state.swipedKey) { state.swipedKey = null; render(); break; }
        state.sheet = { type: "edit-memory", title: "编辑本条记忆", payload: { memId: el.getAttribute("data-mem-id") } };
        renderSheet();
        break;
      }
      case "save-memory-edit": {
        const mid = el.getAttribute("data-mem-id");
        const ti = qs("#m-edit-mem-title");
        const ci = qs("#m-edit-mem-content");
        Object.values(state.memoriesBySystem).forEach((arr) => {
          const m = (arr || []).find((x) => x.id === mid);
          if (m) {
            if (ti) m.title = ti.value.trim() || "未命名记忆";
            if (ci) m.content = ci.value.trim();
            m.updatedAt = "刚刚";
          }
        });
        state.sheet = null;
        showToast("记忆修改已保存");
        render();
        break;
      }
      case "open-ws-sub-dropdown": state.topDropdown = state.topDropdown === "ws-sub" ? null : "ws-sub"; renderTopDropdownLayer(); break;
      case "switch-ws-sub": {
        const sub = el.getAttribute("data-sub");
        state.topDropdown = null;
        state.wsActiveWbId = null; state.wsActiveGreetingIdx = null; state.wsActiveRxId = null; state.wsActiveRxKey = null; state.wsActiveScId = null;
        const r = currentRoute();
        if (r && r.name === "workshop-sub") {
          r.params.sub = sub;
          if (host) {
            const target = getCard(state.wsCardId);
            const isRegSt = Boolean(target && target.runtimeId === "sillytavern" && target.workId && !target.projectId && !target.draftOnly);
            if (isRegSt) {
              if (sub === "worldbook") {
                try { await host.ensureStWorldbookPage?.(target, { offset: state.stWbPages?.[target.id]?.offset ?? 0 }); } catch (error) { showToast(error); }
              } else if (!["ws2-memory", "ws2-health", "ws2-stage-project"].includes(sub) && !host.workshop?.[target.id]) {
                try { await host.ensureWorkshopLoaded?.(target); } catch (error) { showToast(error); }
              }
            }
          }
        }
        render();
        break;
      }
      case "toggle-plus-tray": state.plusTrayOpen = !state.plusTrayOpen; render(); break;
      case "tray-op": {
        const op = el.getAttribute("data-op");
        if (op === "thinking") {
          state.showThinking = !state.showThinking;
          showToast(state.showThinking ? "已开启思考过程显示" : "已隐藏思考过程");
        } else if (["image", "tts", "bgm", "translate", "context"].includes(op)) {
          if (state.localPluginsMasterEnabled === false) {
            showToast("本地插件运行总开关已关闭，请前往「插件」页顶部开启后再使用");
            if (state.sheet?.type !== "play-more") state.sheet = null;
            render();
            break;
          }
          const p = toggleGlobalPluginByOp(op);
          if (p) {
            showToast(p.enabled ? `全局「${cleanPluginName(p)}」已开启` : `全局「${cleanPluginName(p)}」已关闭（可在单楼 ⋯ 按需触发）`);
          }
        }
        if (state.sheet?.type !== "play-more") state.sheet = null;
        render();
        break;
      }
      case "tray-toggle-plugin-id": {
        const pid = el.getAttribute("data-plg-id");
        const p = (state.plugins || []).find((x) => x.id === pid);
        if (p) {
          p.enabled = !p.enabled;
          showToast(p.enabled ? `已开启「${cleanPluginName(p)}」` : `已关闭「${cleanPluginName(p)}」`);
        }
        state.sheet = null;
        render();
        break;
      }
      case "tray-pager-dot": {
        const idx = Number(el.getAttribute("data-page-idx") || 0);
        const pager = qs("#m-tray-pager");
        if (pager) {
          pager.scrollTo({ left: idx * (pager.clientWidth || 1), behavior: "smooth" });
          document.querySelectorAll("#m-bottom-sheet .m-tray-dot").forEach((dot, i) => {
            dot.classList.toggle("is-active", i === idx);
            dot.setAttribute("aria-selected", i === idx ? "true" : "false");
          });
        }
        break;
      }
      case "toggle-reading-mode": {
        state.readingMode = state.readingMode === "bubble" ? "novel" : "bubble";
        state.sheet = null;
        render();
        showToast(state.readingMode === "bubble" ? "已切换为气泡对话排版" : "已切换为沉浸小说排版");
        break;
      }
      case "toggle-action-choices": {
        state.showActionChoices = state.showActionChoices === false;
        if (state.sheet?.type !== "play-more") state.sheet = null;
        render();
        showToast(state.showActionChoices ? "已开启推荐行动选项" : "已隐藏推荐行动选项");
        break;
      }
      case "jump-tab-plugins": {
        state.sheet = null;
        state.routeStack = [];
        state.tab = "plugins";
        render();
        break;
      }
      case "open-bgm-quick-sheet": {
        if (state.localPluginsMasterEnabled === false) {
          showToast("本地插件运行总开关已关闭，请前往「插件」页顶部开启后再使用");
          break;
        }
        state.sheet = { type: "bgm-quick", title: "场景配乐快捷控制" };
        renderSheet();
        break;
      }
      case "bgm-quick-play": {
        if (state.localPluginsMasterEnabled === false) {
          showToast("本地插件运行总开关已关闭，请前往「插件」页顶部开启后再使用");
          break;
        }
        const tid = el.getAttribute("data-tid");
        state.bgm.playingId = state.bgm.playingId === tid ? null : tid;
        if (state.bgm.playingId) {
          state.bgm.muted = false;
          state.cardPluginQuick.bgm = true;
        }
        renderSheet();
        break;
      }
      case "bgm-quick-toggle-mute": {
        if (state.localPluginsMasterEnabled === false) {
          showToast("本地插件运行总开关已关闭，请前往「插件」页顶部开启后再使用");
          break;
        }
        if (!state.bgm.playingId && state.bgm.tracks && state.bgm.tracks[0]) {
          state.bgm.playingId = state.bgm.tracks[0].id;
          state.bgm.muted = false;
          state.cardPluginQuick.bgm = true;
        } else {
          state.bgm.muted = !state.bgm.muted;
        }
        host?.syncBgmVolume?.();
        renderSheet();
        break;
      }
      case "jump-bgm-plugin": {
        state.sheet = null;
        pushRoute("plugin-detail", { plgId: "plg-scene-bgm" });
        break;
      }
      case "play-swipe-greeting": {
        const card = getCard(state.activeCardId);
        const grs = card.greetings || [];
        if (grs.length <= 1) break;
        const delta = Number(el.getAttribute("data-delta")) || 1;
        const nextIdx = ((card.activeGreetingIdx || 0) + delta + grs.length) % grs.length;
        card.activeGreetingIdx = nextIdx;
        const body = (card.wsExt && card.wsExt.greetingBodies && card.wsExt.greetingBodies[nextIdx]) || grs[nextIdx] || "";
        if (card.messages && card.messages[0]) card.messages[0].paragraphs = [body];
        render();
        break;
      }
      case "open-play-tuning-sheet": {
        state.sheet = { type: "play-tuning", title: "本局玩法", payload: {} };
        renderSheet();
        break;
      }
      case "open-model-quick-sheet": {
        const sc = el.getAttribute("data-scope") || "play";
        const titles = { play: "切换游玩主模型", ws: "切换工坊协作模型", ga: "切换创作助手模型" };
        state.sheet = { type: "model-quick", title: titles[sc] || "快速切换模型", payload: { scope: sc } };
        renderSheet();
        break;
      }
      case "pick-active-model": {
        const sc = el.getAttribute("data-scope") || "play";
        const mk = el.getAttribute("data-model-key");
        if (sc === "ws") state.wsModelKey = mk;
        else if (sc === "ga") state.gaModelKey = mk;
        else state.activeModelKey = mk;
        state.sheet = null;
        const scopeLbl = sc === "ws" ? "工坊" : sc === "ga" ? "创作助手" : "游玩";
        showToast(`已切换${scopeLbl}模型：${getActiveModelInfo(sc).label}`);
        render();
        break;
      }
      case "fill-choice": {
        const inp = qs("#m-play-input");
        const chosen = el.getAttribute("data-text") || "";
        if (inp && chosen && !inp.disabled && !inp.readOnly) {
          if (inp.value) {
            showToast("已保留你的输入。请先处理当前草稿，再点击推荐行动。");
            inp.focus();
          } else {
            const setter = Object.getOwnPropertyDescriptor(inp.ownerDocument?.defaultView?.HTMLTextAreaElement?.prototype || HTMLTextAreaElement.prototype, "value")?.set;
            if (setter) setter.call(inp, chosen);
            else inp.value = chosen;
            inp.dispatchEvent(new Event("input", { bubbles: true }));
            inp.focus();
          }
        }
        break;
      }
      case "send-choice": {
        const card = getCard(state.activeCardId);
        const snap = state.host?.snapshots?.[card?.id];
        if (snap?.settlementPendingTurnId || ['failed', 'pending'].includes(snap?.lwChronicler?.status)) {
          showToast('请先完成本轮状态结算。');
          break;
        }
        const choice = el.getAttribute("data-text");
        if (card?.messages.at(-1)?.choices?.includes(choice)) sendPlayMessage(choice, true, { fromChoice: true });
        break;
      }
      case "play-send": { const inp = qs("#m-play-input"); sendPlayMessage(inp ? inp.value.trim() : "", true); break; }
      case "play-stop": {
        if (state.streamTimer) { clearTimeout(state.streamTimer); state.streamTimer = null; }
        state.isStreaming = false;
        render();
        showToast("已中止本轮流式生成");
        break;
      }
      case "memory-cat": state.memoryCategory = el.getAttribute("data-cat"); render(); break;
      case "memory-toggle-recalled": state.memoryOnlyRecalled = !state.memoryOnlyRecalled; render(); break;
      case "memory-add": { const card = getCard(el.getAttribute("data-card-id") || state.activeCardId); const s = card.systemId || "st"; if (!Array.isArray(state.memoriesBySystem[s])) state.memoriesBySystem[s] = []; state.memoriesBySystem[s].unshift({ id: `mem-${Date.now()}`, cardId: card.id, category: state.memoryCategory === "all" ? "manual" : state.memoryCategory, recalled: true, muted: false, pinned: false, cycle: "主线存档", title: "新建玩家手记", content: "记录关键人物线索或约束条件……", updatedAt: "刚刚" }); showToast(`已为《${card.title}》新增手记`); render(); break; }
      case "memory-toggle-pin": { const mid = el.getAttribute("data-mem-id"); Object.values(state.memoriesBySystem).forEach((arr) => { const m = (arr || []).find((x) => x.id === mid); if (m) m.pinned = !m.pinned; }); state.swipedKey = null; render(); break; }
      case "memory-toggle-mute": { const mid = el.getAttribute("data-mem-id"); Object.values(state.memoriesBySystem).forEach((arr) => { const m = (arr || []).find((x) => x.id === mid); if (m) m.muted = !m.muted; }); state.swipedKey = null; render(); break; }
      case "memory-del": { const mid = el.getAttribute("data-mem-id"); Object.keys(state.memoriesBySystem).forEach((k) => { state.memoriesBySystem[k] = (state.memoriesBySystem[k] || []).filter((x) => x.id !== mid); }); state.swipedKey = null; showToast("已删除记忆条目"); render(); break; }
      case "memory-jump-floor": popRoute(); showToast(`已定位到第 #${el.getAttribute("data-floor")} 层原文`); break;
      case "open-cover-sheet":
        if (suppressSwipeClick) { suppressSwipeClick = false; break; }
        state.swipedKey = null;
        pushRoute("cover-full", { cardId: el.getAttribute("data-card-id") });
        break;
      case "open-branches-sheet": state.sheet = { type: "branches", title: "开场白与存档分支", payload: { cardId: el.getAttribute("data-card-id") } }; renderSheet(); break;
      case "pick-branch": {
        if (suppressSwipeClick) { suppressSwipeClick = false; break; }
        if (state.swipedKey) { state.swipedKey = null; render(); break; }
        const c = getCard(el.getAttribute("data-card-id"));
        c.activeBranch = el.getAttribute("data-branch");
        state.sheet = null;
        if (state.routeStack.some((r) => r.name === "play-room")) {
          while (state.routeStack.length && currentRoute().name !== "play-room") state.routeStack.pop();
          render();
        } else {
          const r = currentRoute();
          if (r && r.name === "card-saves") popRoute();
          else render();
        }
        showToast(`已切换存档：${c.activeBranch}`);
        break;
      }
      case "pick-greeting": {
        const c = getCard(el.getAttribute("data-card-id"));
        const idx = Number(el.getAttribute("data-idx")) || 0;
        c.activeGreetingIdx = idx;
        const body = (c.wsExt && c.wsExt.greetingBodies && c.wsExt.greetingBodies[idx]) || (c.greetings && c.greetings[idx]) || "";
        if (c.messages && c.messages[0]) c.messages[0].paragraphs = [body];
        state.sheet = null;
        showToast(`已切换至开场白 #${idx + 1}`);
        render();
        break;
      }

      // Tab 2 Workshop (Engine Dropdown -> Card List / Fullscreen General Agent -> Card Studio -> Subpages)
      case 'open-ws-novel':
        if (state.host?.novelEnabled && (!currentRoute() || currentRoute().name === "general-agent")) await pushRoute('workshop-novel');
        break;
      case "open-ws-engine-picker": state.topDropdown = state.topDropdown === "ws-engine" ? null : "ws-engine"; renderTopDropdownLayer(); break;
      case "ws-select-engine": {
        const eng = el.getAttribute("data-eng");
        state.topDropdown = null;
        if (eng === "agent") { pushRoute("general-agent"); break; }
        state.wsEngineId = eng;
        state.wsEngineManuallySelected = true;
        const targetSys = eng === "agent-tavern" ? "agent-tavern" : eng === "coop" ? "coop" : "st";
        const curWs = state.cards.find((c) => c.id === state.wsCardId);
        if (!curWs || curWs.systemId !== targetSys) {
          state.wsCardId = state.cards.find((c) => c.systemId === targetSys)?.id || "";
        }
        saveStoredAmbientPrefs();
        render();
        break;
      }
      case "toggle-ws-search": state.wsSearchOpen = !state.wsSearchOpen; if (!state.wsSearchOpen) state.wsSearch = ""; render(); break;
      case "ws-create-card": {
        const sysId = state.wsEngineId === "coop" ? "coop" : (state.wsEngineId === "agent-tavern" ? "agent-tavern" : "st");
        const sysPrefix = sysId === "coop" ? "活世界" : (sysId === "agent-tavern" ? "AT" : "酒馆");
        const nc = {
          id: `card-new-${Date.now()}`, title: `新建${sysPrefix}角色卡`, author: "小堡", systemId: sysId, tags: ["原创草稿"], cover: getDefaultCoverForEngine(sysId), synopsis: "点击编辑简介与核心人设。", greetings: ["【默认开场】新的故事由此开始……"], activeBranch: "主线存档", branches: [{ id: "b1", name: "主线存档", floors: 1, updated: "刚刚" }], messages: [{ id: `m-${Date.now()}`, role: "assistant", speaker: "新角色", floor: 1, paragraphs: ["新的故事由此开始……"] }], creatorVersion: "v0.1.0",
          wsExt: { persona: "", personality: "", scenario: "", mesExample: "", systemPrompt: "", postHistory: "", depthPromptText: "", depthPromptNum: 4, depthPromptRole: "system", creatorNotes: "", greetingBodies: ["新的故事由此开始……"] },
          worldbook: [], regexes: [], thScripts: [], variables: {}
        };
        state.cards.unshift(nc);
        state.wsCardId = nc.id;
        showToast("已新建角色卡草稿");
        pushRoute("workshop-card", { cardId: nc.id });
        break;
      }
      case "open-ws-card":
        if (suppressSwipeClick) { suppressSwipeClick = false; break; }
        if (state.swipedKey) { state.swipedKey = null; render(); break; }
        state.wsCardId = el.getAttribute("data-card-id");
        pushRoute("workshop-card", { cardId: state.wsCardId });
        break;
      case "ws-dup-card": {
        const src = getCard(el.getAttribute("data-card-id"));
        const copy = clone(src);
        copy.id = `card-copy-${Date.now()}`;
        copy.title = `${src.title}（副本）`;
        state.cards.unshift(copy);
        state.swipedKey = null;
        showToast(`已复制《${src.title}》`);
        render();
        break;
      }
      case "jump-card-workshop": {
        const c = getCard(el.getAttribute("data-card-id"));
        state.wsEngineId = c.systemId === "agent-tavern" ? "agent-tavern" : "st";
        state.wsEngineManuallySelected = true;
        state.wsCardId = c.id;
        if (host) {
          const fromPlay = state.routeStack.some(route => route.name === 'play-room' && route.params.cardId === c.id);
          state.wsPlayOrigin = fromPlay ? { cardId: c.id, scope: state.host.snapshots[c.id]?.memoryScope } : null;
          await pushRoute('workshop-card', { cardId: c.id });
          break;
        }
        state.tab = "workshop";
        state.routeStack = [{ name: "workshop-card", params: { cardId: c.id } }];
        state.sheet = null;
        render();
        break;
      }
      case "st-toggle-prompt-preview": {
        state.stPromptPreviewOpen = !state.stPromptPreviewOpen;
        const previewCard = qs("#m-st-prompt-preview-card");
        if (previewCard) {
          const { rawOrderList, assembledRows, hasCustomOrder, skippedMissingDefCount } = buildStPromptPreviewRows(state.stGlobal?.blocks);
          const listEl = previewCard.querySelector("#m-st-prompt-preview-list");
          const titleEl = previewCard.querySelector("#m-st-prompt-preview-title");
          const badgeEl = qs("#m-st-prompt-stack-badge");
          const skipNote = skippedMissingDefCount > 0 ? ` · 忽略 ${skippedMissingDefCount} 项缺失定义` : "";
          if (titleEl) titleEl.textContent = `预设块顺序参考（本地零耗额 · 共 ${assembledRows.length} 项${skipNote}）`;
          if (badgeEl) badgeEl.textContent = hasCustomOrder ? `已启用 ${assembledRows.length} / ${rawOrderList.length} 块` : "沿用原卡默认顺序";
          if (listEl) {
            listEl.innerHTML = assembledRows.map((row, idx) => `
              <div style="display: flex; align-items: center; gap: 6px; padding: 5px 8px; border-radius: 8px; background: var(--bg-surface); font-size: 12px; min-width: 0;">
                <span style="color: var(--text-muted); font-size: 11px; flex: none;">${idx + 1}</span>
                <span class="m-tag" style="font-size: 10px; flex: none;">${row.roleTag}</span>
                <strong style="flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${esc(row.name)}</strong>
                <span style="color: var(--text-muted); font-size: 11px; flex: none;">${esc(row.posText)}</span>
                <span style="color: var(--text-muted); font-size: 11px; flex: none;">${esc(row.chars)}</span>
              </div>
            `).join("");
          }
          previewCard.hidden = !state.stPromptPreviewOpen;
          el.setAttribute("aria-expanded", String(state.stPromptPreviewOpen));
          el.textContent = state.stPromptPreviewOpen ? "收起预设块顺序" : "查看预设块顺序";
        } else {
          render();
        }
        break;
      }
      case "open-ws-sub": state.wsActiveWbId = null; state.wsActiveGreetingIdx = null; state.wsActiveRxId = null; state.wsActiveRxKey = null; state.wsActiveScId = null; pushRoute("workshop-sub", { sub: el.getAttribute("data-sub") }); break;
      case "open-ws-agent": pushRoute("workshop-agent"); break;
      case "ws-adopt-new": {
        const src = getCard(state.wsCardId);
        const copy = clone(src);
        copy.id = `card-adopt-${Date.now()}`;
        copy.title = `${src.title}（新版）`;
        state.cards.unshift(copy);
        showToast(`已采用为书架新作品《${copy.title}》`);
        render();
        break;
      }
      case "ws-wb-import": {
        const c = getCard(state.wsCardId);
        if (!c) break;
        const originCard = c;
        const originCardId = c.id;
        const originMeta = state.host?.workshop?.[originCardId] || null;
        const originRevision = originMeta?.revision ?? null;
        const picker = document.createElement("input");
        picker.type = "file";
        picker.accept = ".json,application/json";
        picker.addEventListener("change", () => {
          const file = picker.files && picker.files[0];
          if (!file) return;
          void file.text().then(async (rawText) => {
            const currentMeta = state.host?.workshop?.[originCardId] || null;
            if (state.wsCardId !== originCardId || (originMeta && currentMeta?.view !== originCard) || (originRevision !== null && currentMeta?.revision !== originRevision)) {
              showToast("原作品或草稿修订已变更，未导入所选世界书，请重新打开原作品再试");
              return;
            }
            const existingEntries = Array.isArray(originCard.worldbook) ? originCard.worldbook : [];
            const runtimeId = originCard.runtimeId || (originCard.systemId === "agent-tavern" ? "agent-tavern" : "sillytavern");
            const res = parseImportedWorldbookJson(rawText, { existingEntries, runtimeId });
            if (!res.ok) {
              showToast(res.error || "导入世界书失败，未修改当前工作稿");
              return;
            }
            const s = res.summary || {};
            const lines = [
              `准备向《${originCard.title}》追加导入 ${s.totalCount ?? res.entries.length} 条世界书（启用 ${s.enabledCount ?? 0} 条、常驻 ${s.constantCount ?? 0} 条）。`
            ];
            if (res.skippedCount > 0) lines.push(`跳过无效项：${res.skippedCount} 条。`);
            if (s.remappedLinkCount > 0) lines.push(`已重映射同批 1 跳关联：${s.remappedLinkCount} 处。`);
            if (s.unresolvedLinkCount > 0) lines.push(`未解析或冲突关联（未强行绑定）：${s.unresolvedLinkCount} 处。`);
            const restrictedCount = res.entries.filter((e) => Array.isArray(e.knownBy) || (Array.isArray(e.excludeActors) && e.excludeActors.length > 0)).length;
            if (restrictedCount > 0) lines.push(`含读者限制/排除项：${restrictedCount} 条（将原样保留）。`);
            lines.push("是否确认追加导入？（取消不会改动当前工作稿）");
            if (typeof window === "undefined" || typeof window.confirm !== "function") {
              showToast("当前环境无法弹出导入确认，未修改当前工作稿");
              return;
            }
            if (!window.confirm(lines.join("\n"))) {
              showToast("已取消导入，当前工作稿未改动");
              return;
            }
            if (state.wsCardId !== originCardId || (originMeta && state.host?.workshop?.[originCardId]?.view !== originCard) || (originRevision !== null && state.host?.workshop?.[originCardId]?.revision !== originRevision)) {
              showToast("确认期间原作品或修订已变更，已取消写入以免覆盖新稿");
              return;
            }
            if (!Array.isArray(originCard.worldbook)) originCard.worldbook = [];
            originCard.worldbook.push(...res.entries);
            state.wsActiveWbId = res.entries[0]?.id || state.wsActiveWbId;
            if (host?.saveWorkshopCard) {
              try {
                const revision = await host.saveWorkshopCard(originCard);
                const stillSameCard = state.wsCardId === originCardId && (!originMeta || state.host?.workshop?.[originCardId]?.view === originCard);
                if (stillSameCard) {
                  showToast(`已导入 ${res.entries.length} 条世界书并保存草稿 r${revision}`);
                  render();
                }
              } catch (err) {
                const stillSameCard = state.wsCardId === originCardId && (!originMeta || state.host?.workshop?.[originCardId]?.view === originCard);
                const prefix = stillSameCard ? "" : `《${originCard.title}》`;
                showToast(err?.code === "WORKSHOP_ENTRY_CONFLICT"
                  ? `${prefix}条目版本冲突，当前输入与工作稿已保留；请核对后再试，勿重复提交`
                  : `${prefix}导入后保存失败（工作稿已保留）：${err?.message || "未知错误"}`);
                if (stillSameCard) render();
              }
            } else {
              state.wsAutoSaveLabel = host ? "待保存" : "已自动保存";
              showToast(`已导入 ${res.entries.length} 条世界书`);
              render();
            }
          }).catch((err) => showToast(`导入世界书失败：${err?.message || "读取文件失败"}，未修改当前工作稿`));
        });
        picker.click();
        break;
      }
      case "ws-wb-export": {
        const c = getCard(state.wsCardId);
        if (!c) break;
        const savedNativeCard = state.host?.workshop?.[c.id]?.card || null;
        const prep = prepareGuardedWorldbookExport({
          rawEntries: c.worldbook || [],
          uiCard: c,
          savedNativeCard,
          prepareAtFn: workshopSession.prepareAtWorldbookEntriesForExport
        });
        if (!prep.ok) {
          showToast(prep.error || "世界书导出未通过权限与启停核对，已阻止导出");
          break;
        }
        const payload = buildExportedWorldbookPayload(prep.entries, { book: prep.book });
        void triggerDownload(`${c.title || "card"}-worldbook.json`, JSON.stringify(payload, null, 2), "application/json;charset=utf-8", "已导出世界书 JSON");
        break;
      }
      case "ws-snapshot-create": {
        showToast("当前未连接本地服务，无法创建可持久恢复的工坊里程碑");
        break;
      }
      case "ws-restore-version": {
        showToast("当前未连接本地服务，无法执行历史版本回滚");
        break;
      }
      case "ws-toggle-scope": state.wsTargetCurrent = !state.wsTargetCurrent; render(); break;
      case "open-ws-ai-settings-sheet": state.sheet = { type: "ws-ai-settings", title: "工坊模型与改动权限" }; renderSheet(); break;
      case "ws-set-perm": state.wsPermMode = el.getAttribute("data-perm"); state.sheet = null; render(); break;
      case "open-play-at-diag": {
        const cid = el.getAttribute("data-card-id") || state.activeCardId;
        const c = getCard(cid);
        const diagEntry = state.atDiagnosticsByCard?.[cid] || null;
        const hasDiagData = Boolean(
          diagEntry?.turnDirection || diagEntry?.settingRecallTrace || diagEntry?.styleRecallTrace || diagEntry?.directorTrace ||
          (Array.isArray(diagEntry?.hotPushLoreIds) && diagEntry.hotPushLoreIds.length) ||
          (Array.isArray(c?.messages) && c.messages.length > 1)
        );
        if (!hasDiagData) {
          showToast("推进一轮对话后即可查看本轮召回诊断");
          break;
        }
        state.sheet = { type: "at-diagnostics", title: "AT 本轮召回诊断", payload: { cardId: cid } };
        renderSheet();
        break;
      }
      case "play-at-dismiss-direction": {
        const cid = el.getAttribute("data-card-id") || state.activeCardId;
        if (state.atDiagnosticsByCard && state.atDiagnosticsByCard[cid]) {
          state.atDiagnosticsByCard[cid].turnDirection = null;
          state.atDiagnosticsByCard[cid].predictedLoreIds = [];
          state.atDiagnosticsByCard[cid].revision = (state.atDiagnosticsByCard[cid].revision || 1) + 1;
        }
        renderSheet();
        showToast("已忽略本轮导演方向建议（CAS 版本已更新）");
        break;
      }
      case "ws-toggle-hud": {
        state.wsHudOpen = !state.wsHudOpen;
        render();
        if (state.wsHudOpen && state.host?.refreshWorkshopHarness) {
          const activeSid = state.host.getActiveWorkshopSessionId?.(state.wsCardId) || '';
          if (activeSid) void state.host.refreshWorkshopHarness(activeSid);
        }
        break;
      }
      case "ws-int-toggle-opt": {
        const intId = el.getAttribute("data-int-id");
        const qId = el.getAttribute("data-q-id");
        const label = el.getAttribute("data-label");
        const multi = el.getAttribute("data-multi") === "true";
        if (intId && qId && label) {
          state.wsInteractionDrafts[intId] = state.wsInteractionDrafts[intId] || {};
          const cur = state.wsInteractionDrafts[intId][qId] || { selected: [], custom: "" };
          if (multi) {
            const set = new Set(cur.selected || []);
            if (set.has(label)) set.delete(label);
            else set.add(label);
            cur.selected = [...set];
          } else {
            cur.selected = cur.selected && cur.selected[0] === label ? [] : [label];
          }
          state.wsInteractionDrafts[intId][qId] = cur;
          render();
        }
        break;
      }
      case "ws-int-submit": {
        if (host) { showToast("工坊问答未连接宿主提交接口，回答未发送"); break; }
        const intId = el.getAttribute("data-int-id");
        const list = (state.wsInteractionsByCard && state.wsInteractionsByCard[state.wsCardId]) || [];
        const it = list.find((x) => x.interactionId === intId);
        if (!it || it.status !== "pending") break;
        const draft = (state.wsInteractionDrafts && state.wsInteractionDrafts[intId]) || {};
        const answers = [];
        for (const q of it.questions || []) {
          const qd = draft[q.id] || { selected: [], custom: "" };
          const sel = Array.isArray(qd.selected) ? qd.selected.filter(Boolean) : [];
          const custom = String(qd.custom || "").trim();
          if (!sel.length && !custom) {
            showToast(`请先回答：${q.question}`);
            return;
          }
          answers.push({ id: q.id, selected: sel, ...(custom ? { custom } : {}) });
        }
        it.status = "answered";
        it.answers = answers;
        delete state.wsInteractionDrafts[intId];
        render();
        showToast("已提交回答给工坊 Agent");
        break;
      }
      case "ws-int-cancel": {
        if (host) { showToast("工坊问答未连接宿主取消接口，状态未变更"); break; }
        const intId = el.getAttribute("data-int-id");
        const list = (state.wsInteractionsByCard && state.wsInteractionsByCard[state.wsCardId]) || [];
        const it = list.find((x) => x.interactionId === intId);
        if (it && it.status === "pending") {
          const inp = qs(`#m-ws-int-cancel-${intId}`);
          it.status = "cancelled";
          it.cancelReason = (inp && inp.value.trim()) || "暂不展开此问题";
          delete state.wsInteractionDrafts[intId];
          render();
          showToast("已取消该 Agent 提问");
        }
        break;
      }
      case "ws-ms-save": {
        const c = getCard(state.wsCardId);
        const inp = qs("#m-ws-ms-label");
        const stg = qs("#m-ws-ms-stage");
        const label = inp ? inp.value.trim() : "";
        if (!label) { showToast("请先输入里程碑标签"); break; }
        const stage = (stg && stg.value) || "custom";
        state.wsMilestonesByCard[c.id] = state.wsMilestonesByCard[c.id] || [];
        const nextRev = ((state.wsMilestoneRevisionByCard && state.wsMilestoneRevisionByCard[c.id]) || 1) + 1;
        state.wsMilestoneRevisionByCard[c.id] = nextRev;
        state.wsMilestonesByCard[c.id].unshift({
          milestoneId: `ms-${Date.now()}`,
          label,
          stage,
          sourceRevision: nextRev,
          wbCount: (c.worldbook || []).length,
          createdAt: "刚刚",
          snapshot: createCardSnapshot(c),
          resumeCursor: `stage:${stage}`
        });
        render();
        showToast(`已保存里程碑「${label}」（r${nextRev}）`);
        break;
      }
      case "ws-ms-request-rollback": {
        const cid = state.wsCardId;
        const msId = el.getAttribute("data-ms-id");
        const ms = ((state.wsMilestonesByCard && state.wsMilestonesByCard[cid]) || []).find((x) => x.milestoneId === msId);
        if (!ms) break;
        state.wsPendingRollbackByCard[cid] = {
          proposalId: `prop-rb-${Date.now()}`,
          milestoneId: ms.milestoneId,
          label: ms.label,
          stage: ms.stage
        };
        render();
        showToast("已生成回滚审批提案，请二次确认后落盘");
        break;
      }
      case "ws-ms-confirm-rollback": {
        const cid = state.wsCardId;
        const rb = state.wsPendingRollbackByCard && state.wsPendingRollbackByCard[cid];
        if (rb) {
          const milestone = state.wsMilestonesByCard[cid].find(item => item.milestoneId === rb.milestoneId);
          try { restoreCardSnapshot(getCard(cid), milestone?.snapshot); } catch (error) { showToast(error); break; }
          state.wsPendingRollbackByCard[cid] = null;
          state.wsMilestoneRevisionByCard[cid] = ((state.wsMilestoneRevisionByCard && state.wsMilestoneRevisionByCard[cid]) || 1) + 1;
          render();
          showToast(`已审批确认并回滚至「${rb.label}」`);
        }
        break;
      }
      case "ws-ms-cancel-rollback": {
        const cid = state.wsCardId;
        if (state.wsPendingRollbackByCard) state.wsPendingRollbackByCard[cid] = null;
        render();
        showToast("已取消回滚提案");
        break;
      }
      case "lw-activate-preset": {
        const pid = el.getAttribute("data-preset-id");
        const bp = (state.lwBuiltins || []).find((x) => x.id === pid);
        const lw = getSystem("coop").lwConfig;
        if (bp && lw) {
          state.lwActivePresetId = bp.id;
          lw.gmTone = bp.gmTone || "balanced";
          render();
          showToast(`已一键启用内置预设「${bp.name}」`);
        }
        break;
      }
      case "ws-health-send-to-ai": {
        const card = getCard(state.wsCardId);
        const sess = getActiveWsSession(card.id);
        const wbs = Array.isArray(card.worldbook) ? card.worldbook : [];
        const mvuInit = wbs.filter((w) => /\[initvar\]/i.test(String(w.title || w.comment || ""))).length;
        const mvuUpd = wbs.filter((w) => /\[mvu_update\]|UpdateVariable/i.test(`${w.title || w.comment || ""}\n${w.content || ""}`)).length;
        const isAtCard = card.systemId === "agent-tavern" || card.runtimeId === "agent-tavern";
        const atLinkage = isAtCard
          ? auditAtStateSchemaLinkage(host?.workshop?.[card.id]?.card || card, { worldbook: wbs, regexes: card.regexes })
          : null;
        const linkageExtras = atLinkage
          ? atLinkage.warnings.map((w) => w.text)
          : [];
        const baseSummary = mvuInit > 0 && mvuUpd === 0
          ? `请按《${card.title}》静态体检结果先出蓝图：当前世界书共 ${wbs.length} 条，检测到 [InitVar] 缺少 [mvu_update] 闭环规则，并请一并收拢冗余条目。`
          : `请按《${card.title}》静态体检结果先出优化蓝图：核查 ${wbs.length} 条世界书的常驻占比、触发关键词与变量闭环。`;
        const summary = linkageExtras.length ? `${baseSummary}\n${linkageExtras.join("\n")}` : baseSummary;
        if (host) {
          state.wsDraftPrefill = { cardId: card.id, text: summary };
          await pushRoute('workshop-agent');
          break;
        }
        sess.messages.push(
          { id: `wsu-hlth-${Date.now()}`, role: "user", text: summary },
          {
            id: `wsa-hlth-${Date.now() + 1}`,
            role: "assistant",
            text: "已进入 Plan Mode，先拟定批量收拢与 MVU 修复蓝图。请审阅清单，批准后再分批写入：",
            diff: {
              kind: "blueprint",
              status: "pending",
              open: true,
              blueprint: {
                title: `《${card.title}》世界书与 MVU 闭环蓝图`,
                blueprint: "本次改造不改动角色核心口癖与既有开场白，仅对世界书与变量脚本做结构收拢：\n• 补齐 [mvu_update] 更新协议，打通 [InitVar] 闭环；\n• 将非核心常驻设定降级为精准关键词触发，控制常驻在 15 条 / 1.2 万字以内。",
                checklist: [
                  "新增世界书条目：[mvu_update] 状态变量同步规范（after_char）",
                  "校验全部选择性条目触发词，剔除单字符与泛滥高频词",
                  "生成版本快照并执行静态体检复核"
                ]
              }
            }
          }
        );
        sess.updatedAt = "刚刚";
        pushRoute("workshop-agent");
        showToast("已将静态体检结果发给工坊 Agent 并生成蓝图");
        break;
      }
      case "ws-start-grilling": {
        const inp = qs("#m-ws-ai-input");
        const draft = inp ? inp.value.trim() : "";
        if (inp) inp.value = draft ? `/grill-me ${draft}` : "/grill-me";
        const sendBtn = qs('[data-action="ws-ai-send"]');
        if (sendBtn) sendBtn.click();
        break;
      }
      case "ws-ai-send": {
        const inp = qs("#m-ws-ai-input"); const txt = inp ? inp.value.trim() : ""; if (!txt) { showToast("请先输入修改指令"); break; }
        const card = getCard(state.wsCardId);
        const sess = getActiveWsSession(card.id);
        const refNames = state.wsRefCardIds.map((cid) => getCard(cid).title);
        const attNames = state.wsAttachments.map((a) => a.name);
        state.wsUndoStack.push({ synopsis: card.synopsis, msgLen: sess.messages.length, sessId: sess.id });
        if (!sess.messages.length && sess.title === "新工作区对话") sess.title = txt.slice(0, 14);
        sess.updatedAt = "刚刚";
        sess.messages.push({ id: `wsu-${Date.now()}`, role: "user", text: txt, refs: refNames, attachments: attNames });
        const refNote = refNames.length ? `（已参考关联卡：${refNames.join("、")}）` : "";
        if (/(蓝图|规划|方案|重构|大改|体检)/.test(txt)) {
          sess.messages.push({
            id: `wsa-${Date.now() + 1}`,
            role: "assistant",
            text: `针对「${txt}」${refNote}已进入 Plan Mode，先呈交改造蓝图，待你批准后再分批写入：`,
            diff: {
              kind: "blueprint",
              status: "pending",
              open: true,
              blueprint: {
                title: `《${card.title}》改造蓝图`,
                blueprint: `目标：围绕「${txt.slice(0, 24)}」在不破坏既有角色底色的前提下，分模块完成改写与验收。\n改动边界：${state.wsTargetCurrent ? "硬锁当前编辑模块" : "整张角色卡协同更新"}。`,
                checklist: [
                  "先核对核心人设与已有世界书冲突点",
                  "分批写入新增/修订条目并保持常驻预算健康",
                  "跑完静态体检 + 隔离试玩 3 轮回归确认"
                ]
              }
            }
          });
          showToast("已生成 Plan Mode 蓝图，请审阅批准");
        } else if (state.wsPermMode === "auto") { card.synopsis = `${card.synopsis}（已按指令润色）`; sess.messages.push({ id: `wsa-${Date.now() + 1}`, role: "assistant", text: `已自动应用「${txt}」${refNote}，可在 + 菜单中撤回。` }); showToast("AI 已自动应用改动"); }
        else {
          sess.messages.push({
            id: `wsa-${Date.now() + 1}`,
            role: "assistant",
            text: `已生成针对「${txt}」${refNote}的改卡提案，可展开勾选采纳或打回重改：`,
            diff: {
              title: `优化《${card.title}》${state.wsTargetCurrent ? "当前编辑区" : "整张角色卡"}`,
              status: "pending",
              open: true,
              items: [
                { id: `di-${Date.now()}-1`, field: state.wsTargetCurrent ? "当前编辑区 · 核心描写" : "角色描述 · 氛围质感", before: (card.synopsis || "原有设定片段").slice(0, 36), after: `${(card.synopsis || "原有设定").slice(0, 24)}（结合「${txt.slice(0, 12)}」强化细节与克制口吻）`, checked: true },
                { id: `di-${Date.now()}-2`, field: "世界书 · 触发伏笔锚点", before: "提及旧事时角色回避回答。", after: "提及旧事时角色会先停下手边动作半拍，再以反问试探来意。", checked: true }
              ]
            }
          });
          showToast("已生成改动提案，进「工作区」审阅");
        }
        state.wsRefCardIds = [];
        state.wsAttachments = [];
        render(); break;
      }
      case "ws-undo": {
        const s = state.wsUndoStack.pop(); if (!s) break;
        const card = getCard(state.wsCardId);
        card.synopsis = s.synopsis;
        const sess = getCardWsSessions(card.id).find((x) => x.id === s.sessId) || getActiveWsSession(card.id);
        sess.messages = sess.messages.slice(0, s.msgLen);
        state.sheet = null;
        showToast("已撤回上一轮 AI 改动与对话");
        render(); break;
      }
      case "ws-diff-toggle-open": {
        const sess = getActiveWsSession(state.wsCardId);
        const m = sess.messages.find((x) => x.id === el.getAttribute("data-msg-id"));
        if (m && m.diff) m.diff.open = m.diff.open === false;
        render();
        break;
      }
      case "ws-diff-toggle-item": {
        const sess = getActiveWsSession(state.wsCardId);
        const m = sess.messages.find((x) => x.id === el.getAttribute("data-msg-id"));
        const it = m && m.diff && (m.diff.items || []).find((x) => x.id === el.getAttribute("data-item-id"));
        if (it) it.checked = it.checked === false;
        render();
        break;
      }
      case "ws-apply-diff": {
        const sess = getActiveWsSession(state.wsCardId);
        const m = sess.messages.find((x) => x.id === el.getAttribute("data-msg-id"));
        if (m && m.diff) {
          m.diff.status = "applied";
          if (m.diff.kind === "blueprint") {
            showToast("蓝图已批准，Agent 可按清单分批写入设定");
          } else {
            const cnt = (m.diff.items || []).filter((x) => x.checked !== false).length || 1;
            showToast(`已采纳并写入 ${cnt} 项改动`);
          }
        }
        render();
        break;
      }
      case "ws-diff-revert": {
        const sess = getActiveWsSession(state.wsCardId);
        const m = sess.messages.find((x) => x.id === el.getAttribute("data-msg-id"));
        if (m && m.diff) m.diff.status = "reverted";
        showToast("已撤销本次写入");
        render();
        break;
      }
      case "ws-diff-revise": {
        const mid = el.getAttribute("data-msg-id");
        const sess = getActiveWsSession(state.wsCardId);
        const m = sess.messages.find((x) => x.id === mid);
        const fbEl = qs(`#m-diff-fb-${mid}`);
        const fb = (fbEl && fbEl.value.trim()) || "语气再克制一点，不要太像旁白解说";
        if (m && m.diff) { m.diff.status = "rejected"; m.diff.open = false; }
        sess.messages.push(
          { id: `wsu-rev-${Date.now()}`, role: "user", text: `打回重改：${fb}` },
          {
            id: `wsa-rev-${Date.now() + 1}`,
            role: "assistant",
            text: `已按「${fb}」重新拟定了一版更克制的改卡提案：`,
            diff: {
              title: "重改提案 · 更克制的细节表达",
              status: "pending",
              open: true,
              items: [
                { id: `dir-${Date.now()}`, field: "开场白 #1 · 修订版", before: "细雪斜拍在黄铜窗框上，柜台绒布映着一盏昏暖台灯。", after: "雪声隔着厚玻璃闷闷传来，台灯只照亮绒布一角与半枚停住的银怀表。", checked: true }
              ]
            }
          }
        );
        sess.updatedAt = "刚刚";
        showToast("已打回并生成新版改卡提案");
        render();
        break;
      }
      case "ga-use-starter": {
        const prompt = el.getAttribute("data-prompt") || "";
        if (!prompt) break;
        const route = currentRoute();
        if (route?.name !== "general-agent") {
          state.gaDraftPrefill = prompt;
          pushRoute("general-agent");
        } else {
          const inp = qs("#m-ga-input");
          if (inp) {
            inp.value = prompt;
            inp.focus();
            inp.setSelectionRange(prompt.length, prompt.length);
          }
        }
        break;
      }
      case "ws-use-starter": {
        const prompt = el.getAttribute("data-prompt") || "";
        const inp = qs("#m-ws-ai-input");
        if (inp && prompt) {
          inp.value = prompt;
          inp.focus();
          inp.setSelectionRange(prompt.length, prompt.length);
        }
        break;
      }
      case "ga-send": {
        const i = qs("#m-ga-input"); const t = i ? i.value.trim() : ""; if (!t) break;
        state.gaDraftPrefill = "";
        const sess = getActiveGaSession();
        const refNames = state.gaRefCardIds.map((cid) => getCard(cid).title);
        const attNames = state.gaAttachments.map((a) => a.name);
        if (!sess.messages.length && sess.title === "新对话") sess.title = t.slice(0, 14);
        sess.updatedAt = "刚刚";
        const extraHint = refNames.length ? `，并已读取关联角色卡《${refNames.join("》《")}》的设定` : "";
        sess.messages.push(
          { id: `gau-${Date.now()}`, role: "user", text: t, refs: refNames, attachments: attNames },
          { id: `gaa-${Date.now() + 1}`, role: "assistant", text: `收到「${t}」${extraHint}。我可以继续帮你拆解人设锚点、世界书结构，或通过左下角 + 直接「存为新卡」。` }
        );
        state.gaRefCardIds = [];
        state.gaAttachments = [];
        render(); break;
      }

      // Workshop Subpage Editors
      case "ws-gr-open": state.wsActiveGreetingIdx = Number(el.getAttribute("data-idx")); render(); break;
      case "ws-gr-back": state.wsActiveGreetingIdx = null; render(); break;
      case "ws-gr-preview": { const c = getCard(state.wsCardId); const i = Number(el.getAttribute("data-idx")); state.sheet = { type: "greeting-preview", title: "开场白渲染预览", payload: { text: expandGreeting((c.wsExt.greetingBodies && c.wsExt.greetingBodies[i]) || c.greetings[i], state.userPersonas.find(p => p.id === state.activePersonaId)?.name, c.title) } }; renderSheet(); break; }
      case "ws-gr-promote": { const c = getCard(state.wsCardId); const i = Number(el.getAttribute("data-idx")); const t = c.greetings.splice(i, 1)[0]; const b = c.wsExt.greetingBodies.splice(i, 1)[0]; c.greetings.unshift(t); c.wsExt.greetingBodies.unshift(b); state.wsActiveGreetingIdx = 0; showToast("已设为默认主开场白"); render(); break; }
      case "ws-add-greeting": { const c = getCard(state.wsCardId); c.greetings.push(`【备选开场 ${c.greetings.length}】新场景切入`); c.wsExt.greetingBodies.push("在此写下这条备用开场白的正文……"); state.wsActiveGreetingIdx = c.greetings.length - 1; render(); break; }
      case "ws-del-greeting": { const c = getCard(state.wsCardId); const i = Number(el.getAttribute("data-idx")); c.greetings.splice(i, 1); c.wsExt.greetingBodies.splice(i, 1); state.wsActiveGreetingIdx = null; render(); break; }
      case "ws-wb-open": state.wsActiveWbId = el.getAttribute("data-wb-id"); render(); break;
      case "ws-wb-back": state.wsActiveWbId = null; render(); break;
      case "ws-wb-load-more": state.wsWbVisibleLimit = Math.max(80, Number(state.wsWbVisibleLimit) || 80) + 80; render(); break;
      case "ws-wb-add": { const c = getCard(state.wsCardId); const nid = generateSafeWorkshopEntryId("wb", c.worldbook); c.worldbook.push({ id: nid, comment: "新建世界书条目", strategy: "selective", enabled: true, keys: ["关键词"], secondaryKeys: [], selectiveLogic: "AND_ANY", position: "after_char", order: 130, depth: 4, role: "system", probability: 100, useProbability: true, scanDepth: "", group: "", groupWeight: 100, sticky: 0, cooldown: 0, delay: 0, excludeRecursion: false, preventRecursion: false, delayUntilRecursion: false, caseSensitive: false, matchWholeWords: false, content: "在此填写触发后注入的设定正文……" }); state.wsActiveWbId = nid; render(); break; }
      case "ws-wb-del": { const c = getCard(state.wsCardId); c.worldbook = c.worldbook.filter((w) => w.id !== el.getAttribute("data-wb-id")); state.wsActiveWbId = null; showToast("已删除世界书条目"); render(); break; }
      case "ws-rx-open": {
        const key = el.getAttribute("data-rx-key");
        const c = getCard(state.wsCardId);
        const list = c?.regexes || [];
        const rxKeyOf = (r, i) => (r && typeof r._wsUiKey === "string" && r._wsUiKey) ? r._wsUiKey : `rx-slot-${i}`;
        const idx = key ? list.findIndex((r, i) => rxKeyOf(r, i) === key) : list.findIndex((r) => r.id === el.getAttribute("data-rx-id"));
        state.wsActiveRxKey = idx >= 0 ? rxKeyOf(list[idx], idx) : (key || null);
        state.wsActiveRxId = idx >= 0 ? (list[idx].id ?? null) : el.getAttribute("data-rx-id");
        render();
        break;
      }
      case "ws-rx-back": state.wsActiveRxKey = null; state.wsActiveRxId = null; render(); break;
      case "ws-statusbar-toggle": {
        state.wsStatusBarOpen = !state.wsStatusBarOpen;
        break;
      }
      case "ws-statusbar-tone": {
        state.wsStatusBarTone = el.getAttribute("data-tone") === "ink" ? "ink" : "jade";
        state.wsStatusBarOpen = true;
        render();
        break;
      }
      case "ws-statusbar-propose": {
        const inputs = Array.from(qsa("[data-m-ws-sb-label]"));
        const labels = inputs.length === 4
          ? inputs.map((x, i) => x.value.trim() || ["地点", "时间", "体力", "好感"][i])
          : (state.wsStatusBarLabels || ["地点", "时间", "体力", "好感"]);
        state.wsStatusBarLabels = labels;
        const tone = state.wsStatusBarTone === "ink" ? "ink" : "jade";
        const toneName = tone === "ink" ? "墨蓝" : "青玉";
        const promptText = `请调用 propose_status_bar 为当前作品生成或更新单正则轻量状态栏（四栏标签：${labels.join("、")}；配色：${toneName} ${tone}；采用 <status>${labels.join("|")}</status> 协议、零脚本外链，先返回 preview 预览与技术校验提案）。`;
        state.wsDraftPrefill = { cardId: state.wsCardId, text: promptText };
        smartGoBack();
        showToast(`已带入「${toneName}」状态栏生成指令，点发送即可生成预览提案`);
        break;
      }
      case "ws-rx-add": {
        const c = getCard(state.wsCardId);
        const nid = generateSafeWorkshopEntryId("rx", c.regexes);
        const newKey = `rx-new-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
        c.regexes.push({
          id: nid,
          _wsOriginIndex: null,
          _wsUiKey: newKey,
          _wsHasExplicitId: true,
          sourceId: nid,
          name: "新建正则规则",
          find: "示例",
          flags: "g",
          replace: "替换结果",
          placement: ["ai"],
          minDepth: "",
          maxDepth: "",
          substituteRegex: "none",
          markdownOnly: true,
          promptOnly: false,
          runOnEdit: true,
          enabled: true
        });
        state.wsActiveRxKey = newKey;
        state.wsActiveRxId = nid;
        render();
        break;
      }
      case "ws-rx-del": {
        const c = getCard(state.wsCardId);
        const list = c.regexes || [];
        const rxKeyOf = (r, i) => (r && typeof r._wsUiKey === "string" && r._wsUiKey) ? r._wsUiKey : `rx-slot-${i}`;
        const key = el.getAttribute("data-rx-key");
        const idx = key ? list.findIndex((r, i) => rxKeyOf(r, i) === key) : list.findIndex((r) => r.id === el.getAttribute("data-rx-id"));
        if (idx >= 0) list.splice(idx, 1);
        state.wsActiveRxKey = null;
        state.wsActiveRxId = null;
        render();
        break;
      }
      case "ws-rx-move": {
        const c = getCard(state.wsCardId);
        const list = c.regexes || [];
        const rxKeyOf = (r, i) => (r && typeof r._wsUiKey === "string" && r._wsUiKey) ? r._wsUiKey : `rx-slot-${i}`;
        const key = el.getAttribute("data-rx-key");
        const i = key ? list.findIndex((r, idx) => rxKeyOf(r, idx) === key) : list.findIndex((r) => r.id === el.getAttribute("data-rx-id"));
        const d = Number(el.getAttribute("data-delta"));
        if (i >= 0 && i + d >= 0 && i + d < list.length) {
          const it = list.splice(i, 1)[0];
          list.splice(i + d, 0, it);
        }
        render();
        break;
      }
      case "ws-sc-open": state.wsActiveScId = el.getAttribute("data-sc-id"); render(); break;
      case "ws-sc-back": state.wsActiveScId = null; render(); break;
      case "ws-sc-add": { const c = getCard(state.wsCardId); const nid = `${c.id}-sc-${Date.now()}`; c.thScripts.push({ id: nid, name: "新建酒馆助手脚本", enabled: true, desc: "自定义交互逻辑", exportData: true, exportButtons: true, code: "// script", dataJson: "{}", buttons: [] }); state.wsActiveScId = nid; render(); break; }
      case "ws-sc-del": { const c = getCard(state.wsCardId); c.thScripts = c.thScripts.filter((s) => s.id !== el.getAttribute("data-sc-id")); state.wsActiveScId = null; render(); break; }
      case "ws-sc-btn-add": { const sc = getCard(state.wsCardId).thScripts.find((s) => s.id === el.getAttribute("data-sc-id")); if (sc) sc.buttons.push({ name: `快捷按钮 ${sc.buttons.length + 1}`, visible: true }); render(); break; }
      case "ws-sc-btn-toggle": { const sc = getCard(state.wsCardId).thScripts.find((s) => s.id === el.getAttribute("data-sc-id")); const b = sc && sc.buttons[Number(el.getAttribute("data-bi"))]; if (b) b.visible = !b.visible; render(); break; }
      case "ws-sc-btn-del": { const sc = getCard(state.wsCardId).thScripts.find((s) => s.id === el.getAttribute("data-sc-id")); if (sc) sc.buttons.splice(Number(el.getAttribute("data-bi")), 1); render(); break; }
      case "ws-var-add": {
        const c = getCard(state.wsCardId);
        c.variables ||= {};
        let suffix = Object.keys(c.variables).length + 1;
        while (Object.hasOwn(c.variables, `新状态_${suffix}`)) suffix++;
        c.variables[`新状态_${suffix}`] = "初始值";
        render(); break;
      }
      case "ws-var-del": {
        const c = getCard(state.wsCardId), key = el.getAttribute("data-vk");
        if (c.variables) delete c.variables[key];
        if (c.wsExt?.variableRows) c.wsExt.variableRows = c.wsExt.variableRows.filter(row => row.key !== key);
        render(); break;
      }
      case "ws-card-state-reload": {
        const c = getCard(state.wsCardId);
        const csScope = resolveWorkshopCardStateScope(c);
        if (c && csScope) void workshopCardStateStore.read(c.id, csScope, { force: true });
        break;
      }
      case "ws-card-state-group": {
        if (state.wsCardId) workshopCardStateStore.setGroupFilter(state.wsCardId, el.getAttribute("data-group") || "all");
        break;
      }
      case "ws-card-state-select": {
        if (state.wsCardId) workshopCardStateStore.selectField(state.wsCardId, el.getAttribute("data-paths-key"));
        break;
      }
      case "ws-card-state-mode": {
        if (state.wsCardId) workshopCardStateStore.setEditMode(state.wsCardId, el.getAttribute("data-mode") || "initial");
        break;
      }
      case "ws-card-state-preview": {
        const c = getCard(state.wsCardId);
        const csScope = resolveWorkshopCardStateScope(c);
        if (c && csScope) void workshopCardStateStore.previewSelected(c.id, csScope);
        break;
      }
      case "ws-card-state-save": {
        const c = getCard(state.wsCardId);
        const csScope = resolveWorkshopCardStateScope(c);
        if (c && csScope) void workshopCardStateStore.saveSelected(c.id, csScope);
        break;
      }
      case "ws-card-state-verify": {
        const c = getCard(state.wsCardId);
        const csScope = resolveWorkshopCardStateScope(c);
        if (c && csScope) void workshopCardStateStore.verifyUnknownReceipt(c.id, csScope);
        break;
      }

      // Tab 3 Extensions
      case "toggle-ext-search": state.extSearchOpen = !state.extSearchOpen; if (!state.extSearchOpen) state.extSearch = ""; render(); break;
      case "ext-sub": state.extSub = el.getAttribute("data-sub"); render(); break;
      case "ext-genre": state.extGenre = el.getAttribute("data-genre"); render(); break;
      case "open-ext-share-full": pushRoute("ext-share-full", { shareId: el.getAttribute("data-share-id") }); break;
      case "open-ext-share-sheet": pushRoute("ext-share-full", { shareId: el.getAttribute("data-share-id") }); break;
      case "ext-install-share": { const s = state.communityShares.find((x) => x.id === el.getAttribute("data-share-id")); if (!s) break; if (!s.imported) { s.imported = true; state.cards.unshift({ id: `card-${s.id}`, title: s.title, author: s.author, systemId: s.systemId === "coop" ? "st" : s.systemId, tags: s.tags || [], cover: s.cover, synopsis: s.synopsis, greetings: [`【默认开场】${s.synopsis}`], activeBranch: "主线存档", branches: [{ id: "b1", name: "主线存档", floors: 1, updated: "刚刚" }], messages: [{ id: `m-${Date.now()}`, role: "assistant", speaker: s.title, floor: 1, paragraphs: [s.synopsis] }], creatorVersion: "v1.0.0", wsExt: { persona: s.synopsis, personality: "", scenario: "", mesExample: "", systemPrompt: "", postHistory: "", depthPromptText: "", depthPromptNum: 4, depthPromptRole: "system", creatorNotes: "", greetingBodies: [s.synopsis] }, worldbook: [], regexes: [], thScripts: [], variables: {} }); showToast(`已将《${s.title}》下载到书架`); } state.sheet = null; state.tab = "play"; state.routeStack = []; render(); break; }
      case "ext-install-plugin": { const p = state.plugins.find((x) => x.id === el.getAttribute("data-plg-id")); if (p && !p.installed) { p.installed = true; p.enabled = true; showToast(`已安装插件：${cleanPluginName(p)}`); render(); } break; }

      // Tab 4 Engines
      case "lwn-scene-detail": {
        const full = el.getAttribute("data-lwn-full") || "";
        if (full) showToast(`当前支线现场：${full}（作者日历与已知地点）`);
        break;
      }
      case "open-engine-home": pushRoute("engine-home", { eng: el.getAttribute("data-eng") }); break;
      case "engine-tab": state.engineTab = el.getAttribute("data-eng"); render(); break;
      case "open-engine-sub": pushRoute("engine-sub", { eng: el.getAttribute("data-eng"), sub: el.getAttribute("data-sub") }); break;
      case "engine-select-preset": { const sys = getSystem("st"); (sys.presets || []).forEach((pr) => { pr.active = pr.id === el.getAttribute("data-preset-id"); }); showToast("已切换预设"); render(); break; }
      case "st-add-preset": { const sys = getSystem("st"); sys.presets = sys.presets || []; sys.presets.push({ id: `st-pr-${Date.now()}`, name: `自定义预设 ${sys.presets.length + 1}`, active: false, temp: "", topP: "", contextSize: "", wiScanDepth: "", wiBudgetPct: "", postPrompt: "" }); render(); break; }
      case "st-reset-sampling-defaults": {
        const sys = getSystem("st");
        const targetPr = resolveStViewedPreset(sys.presets, state.stViewedPresetId);
        if (targetPr) {
          targetPr.temp = "";
          targetPr.topP = "";
        }
        state.stGlobal.contextSize = "";
        state.stGlobal.maxTokens = "";
        state.stGlobal.stream = null;
        showToast("已将采样参数恢复为「未指定 / 跟随默认」");
        render();
        break;
      }
      case "st-export-preset": {
        const sys = getSystem("st");
        const targetPr = resolveStViewedPreset(sys.presets, state.stViewedPresetId) || (sys.presets || [])[0];
        if (targetPr) {
          void triggerDownload(`${targetPr.name || "st-preset"}.json`, JSON.stringify(targetPr.preset ?? targetPr, null, 2), "application/json;charset=utf-8", `已导出预设「${targetPr.name}」JSON`);
        }
        break;
      }
      case "save-engine-config": {
        const eng = el.getAttribute("data-eng") || "st";
        const sys = getSystem(eng);
        showToast(`已保存 ${sys.name} 引擎配置（当前前端会话已生效）`);
        break;
      }
      case "st-toggle-gwb": { const it = state.stGlobal.globalWorldbooks.find((x) => x.id === el.getAttribute("data-gwb-id")); if (it) it.selected = !it.selected; render(); break; }
      case "st-import-gwb": {
        openLocalFilePicker(".json", (file) => {
          const reader = new FileReader();
          reader.onload = () => {
            let entries = [];
            try {
              const parsed = JSON.parse(String(reader.result || "{}"));
              if (Array.isArray(parsed)) entries = parsed;
              else if (parsed && parsed.entries && typeof parsed.entries === "object") entries = Object.values(parsed.entries);
            } catch (_) { entries = []; }
            const name = file.name.replace(/\.json$/i, "") || "导入全局世界书";
            const gwb = {
              id: `gwb-${Date.now()}`,
              name,
              entries: entries.length || 1,
              selected: true,
              items: entries.length ? entries.slice(0, 30) : [{ comment: "已解析 JSON 文件", content: `来源：${file.name}` }]
            };
            state.stGlobal.globalWorldbooks.unshift(gwb);
            state.stGlobal.gwbPreview = { id: gwb.id, name: gwb.name, entries: gwb.items };
            showToast(`已导入全局世界书「${name}」（${gwb.entries} 条）`);
            render();
          };
          reader.readAsText(file, "utf-8");
        });
        break;
      }
      case "st-inspect-gwb": {
        const gwb = state.stGlobal.globalWorldbooks.find((x) => x.id === el.getAttribute("data-gwb-id"));
        if (gwb) {
          state.stGlobal.gwbPreview = {
            id: gwb.id,
            name: gwb.name,
            entries: Array.isArray(gwb.items) && gwb.items.length
              ? gwb.items
              : [{ comment: gwb.name, content: `共 ${gwb.entries} 条设定条目（接入宿主机后读取完整磁盘世界书正文）。` }]
          };
          render();
        }
        break;
      }
      case "st-close-gwb-preview": state.stGlobal.gwbPreview = null; render(); break;
      case "st-delete-gwb": {
        const gid = el.getAttribute("data-gwb-id");
        state.stGlobal.globalWorldbooks = state.stGlobal.globalWorldbooks.filter((x) => x.id !== gid);
        if (state.stGlobal.gwbPreview && state.stGlobal.gwbPreview.id === gid) state.stGlobal.gwbPreview = null;
        showToast("已移除全局世界书");
        render();
        break;
      }
      case "st-toggle-compat": {
        const key = el.getAttribute("data-compat-key");
        state.stGlobal.stCompat = state.stGlobal.stCompat || { relaxedDisplayTags: true, trustCardUi: false };
        if (key) state.stGlobal.stCompat[key] = !state.stGlobal.stCompat[key];
        render();
        break;
      }
      case "at-toggle-nested": {
        const at = getSystem("agent-tavern").atConfig;
        const nk = el.getAttribute("data-nested");
        if (at && nk) {
          at[nk] = at[nk] || { enabled: false };
          at[nk].enabled = !at[nk].enabled;
          render();
        }
        break;
      }
      case "at-style-item-add": {
        const at = getSystem("agent-tavern").atConfig;
        const inp = qs("#m-at-new-style");
        const txt = inp ? inp.value.trim() : "";
        if (!txt) { showToast("请先输入一条风格要求"); break; }
        at.stylePresetItems = Array.isArray(at.stylePresetItems) ? at.stylePresetItems : [];
        at.stylePresetItems.push({ id: `at-st-${Date.now()}`, text: txt, enabled: true });
        render();
        showToast("已添加自定义风格条目");
        break;
      }
      case "at-style-item-toggle": {
        const at = getSystem("agent-tavern").atConfig;
        const it = at && Array.isArray(at.stylePresetItems) && at.stylePresetItems[Number(el.getAttribute("data-idx"))];
        if (it) { it.enabled = it.enabled === false; render(); }
        break;
      }
      case "at-style-item-del": {
        const at = getSystem("agent-tavern").atConfig;
        if (at && Array.isArray(at.stylePresetItems)) {
          at.stylePresetItems.splice(Number(el.getAttribute("data-idx")), 1);
          render();
        }
        break;
      }
      case "lw-set-gmtone": {
        const lw = getSystem("coop").lwConfig;
        if (lw) { lw.gmTone = el.getAttribute("data-tone") || "balanced"; render(); }
        break;
      }
      case "lw-set-effort": {
        const lw = getSystem("coop").lwConfig;
        if (lw) { lw.tuning.tierPreference = el.dataset.effort; render(); }
        break;
      }
      case "step-input": {
        const targetId = el.getAttribute("data-step-target");
        const delta = Number(el.getAttribute("data-step-delta") || 0);
        const inp = targetId ? document.getElementById(targetId) : el.closest(".m-stepper")?.querySelector("input");
        if (inp) {
          const min = inp.min !== "" ? Number(inp.min) : -Infinity;
          const max = inp.max !== "" ? Number(inp.max) : Infinity;
          const step = inp.step && inp.step !== "any" ? Number(inp.step) : 1;
          const cur = Number(inp.value);
          const base = Number.isFinite(cur) ? cur : (Number.isFinite(min) ? min : 0);
          const rawNext = base + delta * step;
          const clamped = Math.max(min, Math.min(max, rawNext));
          const decimals = String(step).includes(".") ? String(step).split(".")[1].length : 0;
          inp.value = decimals > 0 ? clamped.toFixed(decimals) : String(Math.round(clamped));
          inp.dispatchEvent(new Event("input", { bubbles: true }));
          inp.dispatchEvent(new Event("change", { bubbles: true }));
        }
        break;
      }
      case "set-appearance-subtab": {
        const nextSub = el.getAttribute("data-subtab") || "theme";
        state.appearanceSubTab = nextSub;
        const bodyEl = qs("#m-appearance-tab-body");
        if (bodyEl && typeof MOD.renderAppearanceTabBody === "function") {
          bodyEl.innerHTML = MOD.renderAppearanceTabBody(modCtx, nextSub);
          syncAllRangeProgress(bodyEl);
          qsa('[data-action="set-appearance-subtab"]').forEach((btn) => {
            const active = btn.getAttribute("data-subtab") === nextSub;
            btn.classList.toggle("is-active", active);
            btn.setAttribute("aria-selected", active ? "true" : "false");
          });
        } else {
          render();
        }
        break;
      }
      case "guide-jump-engine-sub": {
        const eng = el.getAttribute("data-eng") || "agent-tavern";
        const sub = el.getAttribute("data-sub") || "retrieval";
        await pushRoute("engine-sub", { eng, sub });
        break;
      }
      case "guide-prefill-slash": {
        const cmd = el.getAttribute("data-cmd") || "/goal";
        const targetCard = getCard(state.wsCardId || state.activeCardId) || getVisibleCards()[0];
        if (!targetCard) { showToast("请先新建或导入一张角色卡"); break; }
        state.wsCardId = targetCard.id;
        state.wsDraftPrefill = { cardId: targetCard.id, text: `${cmd} ` };
        await pushRoute("workshop-card", { cardId: targetCard.id });
        const inp = qs("#m-ws-ai-input");
        if (inp) { inp.value = `${cmd} `; inp.focus(); }
        showToast(`已将 ${cmd} 填入工坊输入框（确认后再发送）`);
        break;
      }
      case "open-ws-skill-task": {
        const kind = el.getAttribute("data-kind") || "goal";
        const cid = el.getAttribute("data-card-id") || state.wsCardId;
        await pushRoute("ws-skill-task", { kind, cardId: cid });
        break;
      }
      case "open-tts-voices": {
        await pushRoute("tts-voices", {});
        break;
      }
      case "tts-pick-voice": {
        const vid = el.getAttribute("data-voice-id") || "";
        if (vid) {
          state.tts.voice = vid;
          (state.pluginVerified ||= {})["plg-ambient-tts"] = false;
          state.tts.testReady = false;
          popRoute();
          showToast(`已选用音色 ${vid}，点击保存并试听生效`);
        }
        break;
      }
      case "bgm-toggle-work-track": {
        const wk = el.getAttribute("data-work-key") || "";
        const tid = el.getAttribute("data-track-id") || "";
        const [rt, wid] = wk.split("::");
        if (rt && wid && tid) {
          const list = Array.isArray(state.bgm.playlists) ? state.bgm.playlists.map((x) => ({ ...x, trackIds: Array.isArray(x.trackIds) ? [...x.trackIds] : [], tags: Array.isArray(x.tags) ? [...x.tags] : [] })) : [];
          let entry = list.find((x) => x.runtimeId === rt && x.workId === wid);
          if (!entry) { entry = { runtimeId: rt, workId: wid, trackIds: [], tags: [] }; list.push(entry); }
          const idx = entry.trackIds.indexOf(tid);
          if (idx >= 0) entry.trackIds.splice(idx, 1);
          else entry.trackIds.push(tid);
          state.bgm.playlists = list.filter((x) => (x.trackIds && x.trackIds.length) || (x.tags && x.tags.length));
        }
        break;
      }
      case "ws-skill-grill-pick": {
        const cid = el.getAttribute("data-card-id") || state.wsCardId;
        const qid = el.getAttribute("data-qid") || "";
        const oi = Number(el.getAttribute("data-opt-idx") || 0);
        const gr = state.wsSkillTasks?.[cid]?.grill;
        const qObj = gr?.questions?.find((x) => x.id === qid);
        const opt = qObj?.options?.[oi];
        if (gr && qObj && opt) {
          gr.answers ||= {};
          const cur = gr.answers[qid] || { selected: [], custom: "" };
          if (qObj.multiSelect) {
            const pos = cur.selected.indexOf(opt.label);
            if (pos >= 0) cur.selected.splice(pos, 1);
            else cur.selected.push(opt.label);
          } else {
            cur.selected = [opt.label];
          }
          gr.answers[qid] = cur;
          render();
        }
        break;
      }
      case "ws-skill-grill-step": {
        const cid = el.getAttribute("data-card-id") || state.wsCardId;
        const delta = Number(el.getAttribute("data-delta") || 0);
        const gr = state.wsSkillTasks?.[cid]?.grill;
        if (gr && Array.isArray(gr.questions) && gr.questions.length) {
          gr.stepIdx = Math.max(0, Math.min(gr.questions.length - 1, Number(gr.stepIdx || 0) + delta));
          render();
        }
        break;
      }
      case "ws-skill-goal-reset": {
        const cid = el.getAttribute("data-card-id") || state.wsCardId;
        if (state.wsSkillTasks?.[cid]) { state.wsSkillTasks[cid].goal = null; render(); }
        break;
      }
      case "toggle-dsh-show-ring": {
        state.dshContextShowRing = state.dshContextShowRing === false;
        render();
        break;
      }
      case "toggle-dsh-show-cache": {
        state.dshContextShowCache = state.dshContextShowCache === false;
        render();
        break;
      }
      case "lw-toggle-anchor": {
        const lw = getSystem("coop").lwConfig;
        if (lw) {
          lw.styleAnchor = lw.styleAnchor || { enabled: false, source: "opening", reference: "" };
          lw.styleAnchor.enabled = !lw.styleAnchor.enabled;
          render();
        }
        break;
      }
      case "lw-toggle-tuning": {
        const lw = getSystem("coop").lwConfig;
        const key = el.getAttribute("data-key");
        if (lw && key) {
          lw.tuning = lw.tuning || {};
          lw.tuning[key] = !lw.tuning[key];
          render();
        }
        break;
      }
      case "lw-skill-add": {
        const lw = getSystem("coop").lwConfig;
        const idEl = qs("#m-lw-sk-id");
        const roleEl = qs("#m-lw-sk-role");
        const sumEl = qs("#m-lw-sk-summary");
        const conEl = qs("#m-lw-sk-content");
        const sid = (idEl && idEl.value.trim()) || `lw-skill-${Date.now()}`;
        const role = (roleEl && roleEl.value) || "narrator";
        const summary = (sumEl && sumEl.value.trim()) || "自定义岗位指导 Skill";
        const content = (conEl && conEl.value.trim()) || "";
        if (!content) { showToast("请先填写 Skill 正文指导内容"); break; }
        lw.skills = Array.isArray(lw.skills) ? lw.skills : [];
        lw.skills.push({ id: sid, roles: [role], summary, content });
        render();
        showToast(`已新增 Living-World 岗位 Skill「${sid}」`);
        break;
      }
      case "lw-skill-del": {
        const lw = getSystem("coop").lwConfig;
        if (lw && Array.isArray(lw.skills)) {
          lw.skills.splice(Number(el.getAttribute("data-idx")), 1);
          render();
        }
        break;
      }
      case "lw-export-preset": {
        const lw = getSystem("coop").lwConfig || {};
        let payload;
        try { payload = lwPresetForSave(state.host.engine.lwPresets, lw); }
        catch (error) { showToast(error); break; }
        void triggerDownload(`lw-preset-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(payload, null, 2), "application/json;charset=utf-8", "已导出标准 lw-preset/v1 预设 JSON");
        break;
      }
      case "st-toggle-scoped": state.stGlobal.scopedRegexGranted = !state.stGlobal.scopedRegexGranted; render(); break;
      case "st-toggle-grx": {
        const rx = (getSystem("st").globalRegexes || []).find((x) => x.id === el.getAttribute("data-rx-id"));
        if (rx) {
          rx.enabled = !rx.enabled;
          rx.disabled = !rx.enabled;
          if (rx.rawEntry && typeof rx.rawEntry === "object") {
            rx.rawEntry.disabled = !rx.enabled;
            if (Object.hasOwn(rx.rawEntry, "enabled")) rx.rawEntry.enabled = rx.enabled;
          }
        }
        render();
        break;
      }

      // Tab 5 Plugins
      case "toggle-plugin-enabled": { const p = state.plugins.find((x) => x.id === el.getAttribute("data-plg-id")); if (p) { p.enabled = !p.enabled; showToast(`${cleanPluginName(p)}已${p.enabled ? "开启" : "关闭"}`); render(); } break; }
      case "open-plugin-detail": pushRoute("plugin-detail", { plgId: el.getAttribute("data-plg-id") }); break;
      case "img-sub": state.imgPluginSub = el.getAttribute("data-sub"); render(); break;
      case "img-toggle-writer": state.imgPromptWriter = !state.imgPromptWriter; render(); break;
      case "img-run-test": state.imgTestOutput = brandAsset("assets/card-st-clockmaker.png"); showToast("已展示前端示例图预览（实机生图需连接宿主）"); render(); break;
      case "nai-save-preset": {
        const inp = qs("#m-nai-preset-name");
        const name = inp ? inp.value.trim() : "";
        if (!name) { showToast("请先输入新预设名称"); break; }
        const np = Object.assign({ id: `nai-pr-${Date.now()}`, name }, clone(state.nai));
        state.naiPresets.unshift(np);
        state.activeNaiPresetId = np.id;
        showToast(`已保存 NovelAI 预设「${name}」`);
        render();
        break;
      }
      case "plugin-clear-key": {
        const plg = el.getAttribute("data-plugin");
        if (plg === "image") state.imgApiKey = "";
        else if (plg === "tts") state.tts.apiKey = "";
        else if (plg === "translate") state.trans.apiKey = "";
        showToast("已清除该插件 API Key");
        render();
        break;
      }
      case "plugin-save-config": {
        showToast("插件配置已保存到当前会话");
        break;
      }
      case "plugin-bgm-rescan": {
        showToast(`当前本地曲库共 ${state.bgm.tracks.length} 首（目录扫描需连接宿主机）`);
        break;
      }
      case "tts-run-test": state.tts.testReady = true; render(); break;
      case "bgm-toggle": state.bgm[el.getAttribute("data-key")] = !state.bgm[el.getAttribute("data-key")]; if (el.getAttribute("data-key") === "muted") host?.syncBgmVolume?.(); render(); break;
      case "bgm-play": { const tid = el.getAttribute("data-tid"); state.bgm.playingId = state.bgm.playingId === tid ? null : tid; render(); break; }
      case "trans-mode": state.trans.mode = el.getAttribute("data-mode"); render(); break;
      case "ctx-toggle": state[el.getAttribute("data-key")] = !state[el.getAttribute("data-key")]; render(); break;

      // Settings: Persona, Providers, Host, Backup, Help
      case "open-settings": {
        state.activeProviderDetailId = null;
        if (el.getAttribute("data-subtab")) state.appearanceSubTab = el.getAttribute("data-subtab");
        if (el.getAttribute("data-guide-tab")) state.guideTab = el.getAttribute("data-guide-tab");
        const nextSec = el.getAttribute("data-sec") || "models";
        if (nextSec === "guide" && !el.getAttribute("data-guide-tab")) state.guideTab = "quickstart";
        if (nextSec === "help" && !el.getAttribute("data-guide-tab")) state.guideTab = "feedback";
        pushRoute("settings", { sec: nextSec });
        break;
      }
      case "set-guide-tab": {
        const gt = el.getAttribute("data-guide-tab") || "quickstart";
        state.guideTab = gt;
        const targetSec = (gt === "feedback" || gt === "about") ? "help" : "guide";
        const r = currentRoute();
        if (r && r.name === "settings" && r.params.sec !== targetSec) {
          r.params.sec = targetSec;
        }
        render();
        break;
      }
      case "persona-add": { const nextAv = PERSONA_AVATAR_PRESETS[state.userPersonas.length % PERSONA_AVATAR_PRESETS.length]; const np = { id: `p-${Date.now()}`, name: "新玩家身份", tag: "自定义", avatarId: nextAv ? nextAv.id : "", desc: "" }; state.userPersonas.push(np); state.editingPersonaId = np.id; render(); break; }
      case "persona-pick-avatar": {
        const pid = el.getAttribute("data-pid");
        const aid = el.getAttribute("data-avatar-id") || "";
        state.personaUploadToken = (Number(state.personaUploadToken) || 0) + 1;
        if (pid && state.editingPersonaId === pid) {
          upsertPersonaDraft(pid, { avatarId: aid, avatarDataUrl: "" });
          showToast("已更新头像草稿，请点击「保存人设」生效");
          render();
          break;
        }
        const nextList = state.userPersonas.map((x) => x.id === pid ? { ...x, avatarId: aid, avatarDataUrl: "" } : x);
        if (host?.commitPersonasToBackend) {
          void host.commitPersonasToBackend({ nextPersonas: nextList, nextActiveId: state.activePersonaId, successMessage: "人设头像已更新" });
        } else {
          state.userPersonas = nextList; render();
        }
        break;
      }
      case "persona-use": {
        const pid = el.getAttribute("data-pid");
        if (pid && state.userPersonas.some((x) => x.id === pid)) {
          if (host?.commitPersonasToBackend) {
            void host.commitPersonasToBackend({ nextPersonas: state.userPersonas, nextActiveId: pid, successMessage: "已切换默认玩家人设" });
          } else {
            state.activePersonaId = pid; showToast("已切换默认玩家人设"); render();
          }
        }
        break;
      }
      case "persona-edit": {
        state.personaEditSessionSeq = (Number(state.personaEditSessionSeq) || 0) + 1;
        state.editingPersonaId = el.getAttribute("data-pid");
        render();
        break;
      }
      case "persona-cancel": {
        const pid = state.editingPersonaId;
        state.personaEditSessionSeq = (Number(state.personaEditSessionSeq) || 0) + 1;
        if (pid) clearPersonaDraft(pid);
        state.editingPersonaId = null;
        render();
        break;
      }
      case "persona-discard-deleted-draft": {
        const pid = el.getAttribute("data-pid");
        if (pid) clearPersonaDraft(pid);
        if (state.editingPersonaId === pid) {
          state.personaEditSessionSeq = (Number(state.personaEditSessionSeq) || 0) + 1;
          state.editingPersonaId = null;
        }
        render();
        break;
      }
      case "persona-save-placeholder": {
        if (state.editingPersonaId) {
          showToast("当前正在编辑人设，请使用编辑区「保存人设」按钮提交。");
          break;
        }
        if (host?.commitPersonasToBackend) {
          void host.commitPersonasToBackend({
            nextPersonas: state.userPersonas,
            nextActiveId: state.activePersonaId,
            successMessage: "已保存当前人设"
          });
        } else {
          state.personaPersistenceState = "saved-directory";
          showToast("已保存当前人设");
          render();
        }
        break;
      }
      case "persona-save": {
        const pid = el.getAttribute("data-pid");
        const p = state.userPersonas.find((x) => x.id === pid);
        if (!p) {
          showToast("该人设已在别处删除，草稿已保留供核对");
          render();
          break;
        }
        const n = qs("#m-p-name"); const t = qs("#m-p-tag"); const d = qs("#m-p-desc");
        const existingDraft = getPersonaDraft(pid);
        const rawName = n ? n.value : (existingDraft?.name ?? p.name);
        const rawTag = t ? t.value : (existingDraft?.tag ?? (p.tag || ""));
        const rawDesc = d ? d.value : (existingDraft?.desc ?? (p.desc || ""));
        const nextName = rawName.trim();
        const savedDraft = upsertPersonaDraft(pid, { name: rawName, tag: rawTag, desc: rawDesc });
        const snapSeq = savedDraft?.seq ?? null;
        if (!nextName) { showToast("人设名称不能为空"); break; }
        const updated = {
          ...p,
          name: nextName,
          tag: rawTag.trim(),
          desc: rawDesc.trim(),
          ...(existingDraft?.avatarId !== undefined ? { avatarId: existingDraft.avatarId } : {}),
          ...(existingDraft?.avatarDataUrl !== undefined ? { avatarDataUrl: existingDraft.avatarDataUrl } : {})
        };
        const nextList = state.userPersonas.map((x) => x.id === pid ? updated : x);
        if (host?.commitPersonasToBackend) {
          void host.commitPersonasToBackend({
            nextPersonas: nextList,
            nextActiveId: state.activePersonaId,
            successMessage: "已保存玩家人设",
            onSuccess: () => {
              const cleared = clearPersonaDraft(pid, snapSeq);
              if (cleared && state.editingPersonaId === pid) {
                state.personaEditSessionSeq = (Number(state.personaEditSessionSeq) || 0) + 1;
                state.editingPersonaId = null;
              }
            }
          });
        } else {
          state.userPersonas = nextList;
          const cleared = clearPersonaDraft(pid, snapSeq);
          if (cleared && state.editingPersonaId === pid) {
            state.personaEditSessionSeq = (Number(state.personaEditSessionSeq) || 0) + 1;
            state.editingPersonaId = null;
          }
          state.personaPersistenceState = "saved-directory";
          showToast("已保存玩家人设");
          render();
        }
        break;
      }
      case "persona-del": {
        const pid = el.getAttribute("data-pid");
        if (state.userPersonas.length <= 1) { showToast("至少保留一份玩家人设"); break; }
        const nextList = state.userPersonas.filter((x) => x.id !== pid);
        const nextActiveId = state.activePersonaId === pid && nextList[0] ? nextList[0].id : state.activePersonaId;
        if (host?.commitPersonasToBackend) {
          void host.commitPersonasToBackend({ nextPersonas: nextList, nextActiveId, successMessage: "已删除玩家人设" });
        } else {
          state.userPersonas = nextList; state.activePersonaId = nextActiveId; render();
        }
        break;
      }
      case "prov-detail-open": state.activeProviderDetailId = el.getAttribute("data-prov-id"); state.provKeyVis = false; render(); break;
      case "prov-detail-back": state.activeProviderDetailId = null; render(); break;
      case "prov-add-custom": { const np = { id: `prov-${Date.now()}`, name: "新自定义供应商", group: "custom", enabled: true, baseUrl: "https://api.example.com/v1", apiFormat: "chat", keyMasked: "", keyRetention: "machine", models: [] }; state.providers.push(np); state.activeProviderDetailId = np.id; render(); break; }
      case "prov-delete": { state.providers = state.providers.filter((p) => p.id !== el.getAttribute("data-prov-id")); state.activeProviderDetailId = null; showToast("已删除自定义供应商"); render(); break; }
      case "prov-toggle-key-vis": state.provKeyVis = !state.provKeyVis; render(); break;
      case "prov-clear-key": {
        const prov = state.providers.find((p) => p.id === el.getAttribute("data-prov-id"));
        if (prov) {
          prov.keyMasked = "";
          prov.lastDiagText = "已清除该供应商 API Key";
          showToast(`已清除 ${prov.name} 的 API Key`);
          render();
        }
        break;
      }
      case "prov-diagnose": {
        const prov = state.providers.find((p) => p.id === el.getAttribute("data-prov-id"));
        if (!prov) break;
        const urlOk = /^https?:\/\/.+/.test(String(prov.baseUrl || "").trim());
        const hasKey = Boolean(String(prov.keyMasked || "").trim());
        if (!urlOk) prov.lastDiagText = "诊断未通过：Base URL 需以 http:// 或 https:// 开头";
        else if (!hasKey && !String(prov.baseUrl || "").includes("127.0.0.1")) prov.lastDiagText = "诊断提示：尚未填写 API Key（离线原型暂不直连远程 API）";
        else prov.lastDiagText = "格式检查通过（当前离线预览模式不发起外网请求，接入宿主后可执行实机连通测速）";
        render();
        break;
      }
      case "prov-del-model": { const prov = state.providers.find((p) => p.id === el.getAttribute("data-prov-id")); if (prov) prov.models = prov.models.filter((m) => m.id !== el.getAttribute("data-model-id")); render(); break; }
      case "toggle-provider": { const prov = state.providers.find((p) => p.id === el.getAttribute("data-prov-id")); if (prov) { prov.enabled = !prov.enabled; render(); } break; }
      case "toggle-provider-model": { const prov = state.providers.find((p) => p.id === el.getAttribute("data-prov-id")); const m = prov && (prov.models || []).find((x) => x.id === el.getAttribute("data-model-id")); if (m) { m.enabled = !m.enabled; render(); } break; }
      case "open-add-models-sheet": state.addModelProviderId = el.getAttribute("data-prov-id"); state.addModelSelected = []; state.addModelSearch = ""; state.addModelCustomOpen = false; state.addModelCustomVal = ""; state.sheet = { type: "add-models", title: "添加模型（自动拉取）" }; renderSheet(); break;
      case "add-model-open-custom": state.addModelCustomOpen = true; renderSheet(); setTimeout(() => { const i = qs("#m-add-model-custom"); if (i) i.focus(); }, 30); break;
      case "add-model-toggle": { const mid = el.getAttribute("data-model-id"); const i = state.addModelSelected.indexOf(mid); if (i >= 0) state.addModelSelected.splice(i, 1); else state.addModelSelected.push(mid); renderSheet(); break; }
      case "add-model-confirm": { const prov = state.providers.find((p) => p.id === state.addModelProviderId); if (!prov) break; const toAdd = state.addModelSelected.slice(); const cv = state.addModelCustomVal.trim(); if (cv && !toAdd.includes(cv)) toAdd.push(cv); if (!toAdd.length) { showToast("请选择模型或输入自定义模型名"); break; } toAdd.forEach((id) => { if (!prov.models.some((x) => x.id === id)) prov.models.push({ id, label: id, ctx: "128K", vision: false, reasoning: false, enabled: true }); }); state.sheet = null; showToast(`已添加 ${toAdd.length} 个模型到 ${prov.name}`); render(); break; }
      case "host-set-mode": {
        const mode = el.getAttribute("data-mode") || "offline-zip";
        state.hostConfig.mode = mode;
        state.hostConfig.status = mode === "lan-host" ? "已切至局域网宿主模式，请填写电脑端地址并检测连通" : "当前为离线便携模式（未连接局域网电脑宿主）";
        render();
        break;
      }
      case "host-save-config": {
        const urlEl = qs("#m-host-url");
        const codeEl = qs("#m-host-code");
        if (urlEl) state.hostConfig.url = urlEl.value.trim();
        if (codeEl) state.hostConfig.pairingCode = codeEl.value.trim();
        state.hostConfig.status = state.hostConfig.url ? `已保存宿主地址 ${state.hostConfig.url}（尚未完成实机握手）` : "请填写有效的电脑宿主局域网地址";
        showToast("已保存连接电脑端设置");
        render();
        break;
      }
      case "host-test-conn": {
        const urlEl = qs("#m-host-url");
        if (urlEl) state.hostConfig.url = urlEl.value.trim();
        const u = state.hostConfig.url;
        if (!/^https?:\/\/.+/.test(u)) {
          state.hostConfig.status = "检测失败：宿主地址格式不正确（需 http:// 或 https://）";
          render();
          break;
        }
        state.hostConfig.status = `正在检测 ${u} ……`;
        render();
        fetch(`${u.replace(/\/$/, "")}/health`, { method: "GET" })
          .then((res) => {
            state.hostConfig.status = res.ok ? `已连通电脑宿主（HTTP ${res.status}）` : `宿主返回异常状态（HTTP ${res.status}）`;
            render();
          })
          .catch(() => {
            state.hostConfig.status = `无法连接到 ${u}（请确认电脑端已启动且手机与电脑处于同一局域网）`;
            render();
          });
        break;
      }
      case "export-portable-backup": {
        const snapshot = {
          format: "rph-portable-backup-v1",
          exportedAt: new Date().toISOString(),
          keysIncluded: false,
          cards: state.cards,
          collections: state.collections,
          memoriesBySystem: state.memoriesBySystem,
          userPersonas: state.userPersonas,
          theme: state.theme,
          readingMode: state.readingMode,
          storySize: state.storySize
        };
        void triggerDownload(`rph-portable-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(snapshot, null, 2), "application/json;charset=utf-8", "离线原型暂导出结构化备份快照（接入宿主机后直出便携 .zip）");
        break;
      }
      case "import-portable-backup": {
        openLocalFilePicker(".zip,.json", (file) => {
          state.importDraft = { isZipBackup: true, sourceFile: file.name, formatLabel: "便携备份包" };
          pushRoute("import-preflight");
        });
        break;
      }
      case "open-help-reader": helpReader.open(); break;
      case "help-copy-releases": {
        const url = "https://github.com/Percent-51/Roleplay-Harness/releases";
        try {
          await navigator.clipboard.writeText(url);
          showToast("已复制 GitHub 发布页地址");
        } catch { showToast("请长按发布页地址复制"); }
        break;
      }
      case "help-open-qq": {
        openHelpContactGroup({ openExternalUrl: window.RPHAndroidShell?.openExternalUrl });
        break;
      }
      case "help-copy-qq-number": {
        const num = HELP_CONTACT.number;
        if (navigator.clipboard?.writeText) {
          navigator.clipboard.writeText(num).then(() => showToast("已复制")).catch(() => showToast(num));
        } else {
          showToast(num);
        }
        break;
      }
      case "help-copy-qq": {
        const url = HELP_CONTACT.url;
        if (navigator.clipboard?.writeText) {
          navigator.clipboard.writeText(url).then(() => showToast("已复制")).catch(() => showToast(url));
        } else {
          showToast(url);
        }
        break;
      }
      case "help-feedback-cat": {
        state.helpFeedback = { ...(state.helpFeedback || { mode: "bug", category: "界面显示", text: "", includeDiag: true }), mode: "bug", category: el.getAttribute("data-cat") || "界面显示" };
        if (state.helpFeedbackPreview?.open) state.helpFeedbackPreview = { ...state.helpFeedbackPreview, stale: true };
        render();
        break;
      }
      case "set-plugins-cat": {
        const nextCat = el.getAttribute("data-cat") || "all";
        state.pluginsCategoryFilter = nextCat;
        root.querySelectorAll('#m-screen [data-plugins-filter-row] [data-action="set-plugins-cat"]').forEach((btn) => {
          btn.classList.toggle("is-active", (btn.getAttribute("data-cat") || "all") === nextCat);
        });
        if (!patchPluginsList()) render();
        break;
      }
      case "open-gen-cover-sheet": {
        state.sheet = { type: "gen-cover", title: "AI 生成作品封面", payload: { cardId: el.getAttribute("data-card-id") || state.wsCardId || state.activeCardId } };
        renderSheet();
        break;
      }
      case "help-feedback-mode": {
        state.helpFeedback = { ...(state.helpFeedback || { category: "界面显示", text: "", includeDiag: true }), mode: el.getAttribute("data-mode") || "bug" };
        if (state.helpFeedbackPreview?.open) state.helpFeedbackPreview = { ...state.helpFeedbackPreview, stale: true };
        render();
        break;
      }
      case "help-feedback-add-files": {
        qs("#m-help-feedback-file-input")?.click();
        break;
      }
      case "help-feedback-remove-file": {
        const idx = parseInt(el.getAttribute("data-index") || "-1", 10);
        if (idx >= 0 && Array.isArray(state.helpFeedbackAttachments)) {
          state.helpFeedbackAttachments.splice(idx, 1);
          render();
        }
        break;
      }
      case "help-feedback-preview": {
        const fb = state.helpFeedback || { mode: "bug", category: "界面显示", text: "", includeDiag: true };
        const text = String(qs("#m-help-feedback-input")?.value ?? fb.text ?? "");
        const includeDiag = qs("#m-help-feedback-diag") ? Boolean(qs("#m-help-feedback-diag").checked) : fb.includeDiag !== false;
        state.helpFeedback = { ...fb, text, includeDiag };
        const preview = prepareFeedbackPreview({
          mode: fb.mode === "suggestion" ? "suggestion" : "bug",
          category: fb.category || "界面显示",
          text,
          clientLabel: "手机端 v0.2",
          includeEnv: includeDiag,
          envLines: [
            `当前主题：${state.theme}`,
            `作品数量：${state.cards.length}`
          ]
        });
        if (!preview.ok) {
          showToast(preview.error);
          break;
        }
        state.helpFeedbackPreview = preview;
        render();
        break;
      }
      case "help-feedback-preview-cancel": {
        state.helpFeedbackPreview = null;
        render();
        break;
      }
      case "help-feedback-copy-confirmed": {
        const fb = state.helpFeedback || { mode: "bug", category: "界面显示", text: "", includeDiag: true };
        const text = String(qs("#m-help-feedback-input")?.value ?? fb.text ?? "");
        const includeDiag = qs("#m-help-feedback-diag") ? Boolean(qs("#m-help-feedback-diag").checked) : fb.includeDiag !== false;
        state.helpFeedback = { ...fb, text, includeDiag };
        const check = canCopyReviewedFeedback(state.helpFeedbackPreview, {
          mode: fb.mode === "suggestion" ? "suggestion" : "bug",
          category: fb.category || "界面显示",
          text,
          clientLabel: "手机端 v0.2",
          includeEnv: includeDiag,
          envLines: [
            `当前主题：${state.theme}`,
            `作品数量：${state.cards.length}`
          ]
        });
        if (!check.allowed) {
          if (state.helpFeedbackPreview?.open) state.helpFeedbackPreview = { ...state.helpFeedbackPreview, stale: true };
          render();
          showToast(check.message);
          break;
        }
        if (navigator.clipboard?.writeText) {
          navigator.clipboard.writeText(check.text)
            .then(() => showToast(formatFeedbackCopyNotice({ copied: true })))
            .catch(() => showToast(formatFeedbackCopyNotice({ copied: false })));
        } else {
          showToast(formatFeedbackCopyNotice({ copied: false }));
        }
        break;
      }
      case "help-feedback-download": {
        const fb = state.helpFeedback || { mode: "bug", category: "界面显示", text: "", includeDiag: true };
        const text = String(qs("#m-help-feedback-input")?.value ?? fb.text ?? "").trim();
        if (!text) { showToast("请先写下你遇到的问题或建议"); break; }
        const isSuggestion = fb.mode === "suggestion";
        const kindLabel = isSuggestion ? "功能建议" : (fb.category || "问题反馈");
        const bodyHeading = isSuggestion ? "建议内容" : "问题描述";
        const lines = [
          `# Roleplay Harness 反馈单（${kindLabel}）`,
          `- 提交时间：${new Date().toLocaleString("zh-CN", { hour12: false })}`,
          `- 客户端：手机端 v0.2`,
          ``,
          `## ${bodyHeading}`,
          text
        ];
        if (fb.includeDiag !== false) {
          lines.push(
            ``,
            `## 脱敏运行环境`,
            `- 屏幕尺寸：${window.innerWidth} × ${window.innerHeight} (DPR ${window.devicePixelRatio || 1})`,
            `- 当前主题：${state.theme}`,
            `- 作品数量：${state.cards.length}`,
            `- 宿主模式：${hostMode ? "Android / 本地宿主" : "静态预览"}`,
            `- ${HELP_CONTACT.name}：${HELP_CONTACT.url}`
          );
        }
        const report = lines.join("\n");
        void triggerDownload(`rph-feedback-${Date.now()}.md`, report, "text/markdown;charset=utf-8", "已保存本机反馈单 (.md)");
        break;
      }
      case "help-export-snapshot": {
        const diag = {
          app: "Roleplay Harness Mobile Prototype",
          version: "v0.2.5",
          exportedAt: new Date().toISOString(),
          cardsCount: state.cards.length,
          activePlayModel: state.activeModelKey,
          activeWorkshopModel: state.wsModelKey,
          activeGaModel: state.gaModelKey,
          hostMode: state.hostConfig && state.hostConfig.mode,
          atTuning: getSystem("agent-tavern").atConfig
        };
        void triggerDownload(`rph-mobile-snapshot-${Date.now()}.json`, JSON.stringify(diag, null, 2), "application/json;charset=utf-8", "已导出前端运行快照 (.json)");
        break;
      }
    }
    if (host) { try { await host.afterAction(act); } catch (error) { showToast(error); } }
  });

  document.addEventListener("change", (ev) => {
    const t = ev.target;
    if (!t) return;
    if (state.sheet?.type === "media-block-image" && state.sheet.payload && !state.sheet.payload.busy && !state.sheet.payload.inFlight) {
      if (t.id === "m-block-img-opt-res") {
        state.sheet.payload.resolution = String(t.value || "1K");
        renderSheet();
        return;
      }
      if (t.id === "m-block-img-opt-ratio") {
        state.sheet.payload.aspectRatio = String(t.value || state.imgRatio || "3:4");
        renderSheet();
        return;
      }
      if (t.id === "m-block-img-opt-prompt-plugin") {
        const nextPid = String(t.value || "").trim();
        state.sheet.payload.imagePromptPluginId = nextPid;
        renderSheet();
        return;
      }
    }
    if (t.id === "m-pm-scope") {
      const nextScope = t.value === "workshop" ? "workshop" : "play";
      const catEl = document.getElementById("m-pm-category");
      if (catEl) {
        catEl.innerHTML = renderPersonalMemoryCategoryOptions(nextScope, "");
        catEl.value = PERSONAL_MEMORY_SCOPE_CATEGORIES[nextScope][0].value;
      }
      const hintEl = document.getElementById("m-pm-scope-hint");
      if (hintEl) hintEl.textContent = personalMemoryScopeHint(nextScope);
      return;
    }
    if (t.id === "m-ambient-upload-input") {
      const file = t.files && t.files[0];
      t.value = "";
      if (!file) return;
      if (!/\.(png|jpe?g|webp)$/i.test(file.name)) { showToast("请选择 PNG / JPG / WebP 图片"); return; }
      if (file.size > 6 * 1024 * 1024) { showToast("自定义底图请控制在 6 MiB 以内"); return; }
      const reader = new FileReader();
      reader.onload = () => {
        state.customBgDataUrl = String(reader.result || "");
        state.ambientPresetId = "";
        state.customBgEnabled = Boolean(state.customBgDataUrl);
        saveStoredAmbientPrefs();
        applyTheme();
        render();
        showToast("已应用自定义沉浸底图");
      };
      reader.onerror = () => showToast("读取底图文件失败");
      reader.readAsDataURL(file);
      return;
    }
    if (t.id === "m-help-feedback-file-input") {
      const files = Array.from(t.files || []);
      t.value = "";
      if (!files.length) return;
      void (async () => {
        const list = (state.helpFeedbackAttachments ??= []);
        let added = 0;
        for (const file of files) {
          const { error, isImg } = checkFeedbackFile(list, file);
          if (error) { showToast(error); continue; }
          const dataUrl = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result || ""));
            reader.onerror = () => reject(new Error("读取失败"));
            reader.readAsDataURL(file);
          }).catch(() => "");
          const comma = dataUrl.indexOf(",");
          if (comma < 0) continue;
          list.push({ name: file.name, kind: isImg ? "image" : "text", bytes: file.size, base64: dataUrl.slice(comma + 1) });
          added += 1;
        }
        if (added > 0) { render(); showToast(`已添加 ${added} 份反馈附件`); }
      })();
    }
    if (t.id === "m-rd-mode-sillytavern" || t.id === "m-rd-mode-agent-tavern") {
      const rid = t.getAttribute("data-runtime-id");
      const wrap = qs(`#m-rd-num-wrap-${rid}`);
      if (wrap) wrap.style.display = t.value === "custom" ? "" : "none";
    }
    if (t.id === "m-bgm-work-select") {
      state.bgmSelectedWorkKey = t.value;
      render();
    }
  });

  document.addEventListener("keydown", (ev) => {
    const t = ev.target;
    if (ev.key === "Escape") {
      if (document.querySelector("dialog[open]")) return;
      if (state.sheet) {
        ev.preventDefault();
        if (state.sheet.type === "edit-msg" && host) void host.handleAction("close-sheet", null).catch(() => {});
        if (state.sheet?.payload?.atEdit) return;
        state.sheet = null;
        renderSheet();
        return;
      }
      if (state.topDropdown) {
        ev.preventDefault();
        state.topDropdown = null;
        renderTopDropdownLayer();
        return;
      }
      if (state.drawerOpen) {
        ev.preventDefault();
        state.drawerOpen = false;
        renderLeftDrawer();
        return;
      }
      if (t && t.id === "m-ws-search-input") {
        ev.preventDefault();
        const hadQuery = Boolean(state.wsSearch);
        state.wsSearch = "";
        t.value = "";
        if (!setWsSearchOpen(false)) {
          state.wsSearchOpen = false;
          render();
        } else if (hadQuery) {
          patchWorkshopList();
        }
        return;
      }
      if (t && t.id === "m-plugins-search-input") {
        ev.preventDefault();
        const hadQuery = Boolean(state.pluginsSearch);
        state.pluginsSearch = "";
        t.value = "";
        if (!setPluginsSearchOpen(false)) {
          state.pluginsSearchOpen = false;
          render();
        } else if (hadQuery) {
          patchPluginsList();
        }
        return;
      }
      if (t && t.id === "m-play-search-input") {
        ev.preventDefault();
        const hadQuery = Boolean(state.playSearch);
        state.playSearch = "";
        t.value = "";
        if (!setPlaySearchOpen(false)) {
          state.playSearchOpen = false;
          render();
        } else if (hadQuery) {
          patchPlayLibraryList();
        }
        return;
      }
      return;
    }
    if (!t || (t.id !== "m-play-search-input" && t.id !== "m-ws-search-input" && t.id !== "m-plugins-search-input")) return;
    if (ev.key === "Enter") {
      if (isImeEnter(ev)) return;
      ev.preventDefault();
      if (t.id === "m-play-search-input" && t.value !== state.playSearch) {
        state.playSearch = t.value;
        if (!patchPlayLibraryList()) render();
      } else if (t.id === "m-ws-search-input" && t.value !== state.wsSearch) {
        state.wsSearch = t.value;
        if (!patchWorkshopList()) render();
      } else if (t.id === "m-plugins-search-input" && t.value !== state.pluginsSearch) {
        state.pluginsSearch = t.value;
        if (!patchPluginsList()) render();
      }
    }
  });

  let imeComposing = false;
  function isImeEnter(ev) {
    return Boolean(ev?.isComposing || ev?.keyCode === 229 || imeComposing);
  }
  function applySearchInput(id, value, { sheet = false, assign }) {
    assign(value);
    if (imeComposing) return;
    if (sheet) renderSheet();
    else render();
    const el = qs(`#${id}`);
    if (el) {
      el.focus();
      const pos = el.value.length;
      try { el.setSelectionRange(pos, pos); } catch {}
    }
  }
  document.addEventListener("compositionstart", () => { imeComposing = true; });
  document.addEventListener("compositionend", (ev) => {
    imeComposing = false;
    const t = ev.target;
    if (!t || !t.id) return;
    const searchIds = new Set([
      "m-play-search-input", "m-ws-search-input", "m-plugins-search-input", "m-ext-search-input",
      "m-add-model-search", "m-pick-model-search", "m-ref-picker-search", "m-session-search-input",
      "m-memory-search-input", "m-tts-voice-search"
    ]);
    if (searchIds.has(t.id)) {
      t.dispatchEvent(new Event("input", { bubbles: true }));
    }
  });

  document.addEventListener("input", (ev) => {
    const t = ev.target;
    if (!t) return;
    if (host?.handleInput?.(t)) return;
    if (t.id === "m-p-name" || t.id === "m-p-tag" || t.id === "m-p-desc") {
      const pid = state.editingPersonaId
        || t.closest(".m-card-group")?.querySelector('[data-action="persona-save"]')?.getAttribute("data-pid")
        || "";
      if (pid) {
        const n = qs("#m-p-name");
        const tag = qs("#m-p-tag");
        const desc = qs("#m-p-desc");
        upsertPersonaDraft(pid, {
          ...(n ? { name: n.value } : {}),
          ...(tag ? { tag: tag.value } : {}),
          ...(desc ? { desc: desc.value } : {}),
          ...(t.id === "m-p-name" ? { name: t.value } : {}),
          ...(t.id === "m-p-tag" ? { tag: t.value } : {}),
          ...(t.id === "m-p-desc" ? { desc: t.value } : {})
        });
      }
      return;
    }
    if (t.classList && (t.classList.contains("m-input-pill") || t.classList.contains("m-island-input"))) {
      if (host && t.id === 'm-ws-ai-input') {
        const wsCardId = state.wsCardId || '__ws__';
        const wsSess = getActiveWsSession(wsCardId);
        const wsSessId = wsSess?.id || 'default';
        const runKey = `${wsCardId}:${wsSessId}`;
        host.bumpWsDraftEditGen?.(runKey);
        state.wsDraftPrefill = { cardId: wsCardId, sessionId: wsSessId, text: t.value };
        if (t.value) saveWorkshopInputDraft(runKey, t.value);
        else clearWorkshopInputDraft(runKey);
      }
      if (t.id === 'm-play-input') {
        const playCardId = currentRoute()?.name === 'play-room' ? (currentRoute().params?.cardId || state.activeCardId) : state.activeCardId;
        if (playCardId) {
          const prevText = host?.readPlayDraft ? host.readPlayDraft(playCardId).text : (state.playDraftByCard?.[t.dataset.draftKey || playCardId] ?? '');
          if (host?.editPlayDraft) host.editPlayDraft(playCardId, t.value, t.dataset.draftKey);
          else state.playDraftByCard = { ...(state.playDraftByCard || {}), [t.dataset.draftKey || playCardId]: t.value };
          if (ev.isTrusted === false && !suppressMobilePanelFillToast && !prevText && t.value.trim().length > 0 && currentRoute()?.name === 'play-room') {
            if (host?.notifyPanelDraftFilled) host.notifyPanelDraftFilled();
            else showToast('已填入输入框，尚未发送，请确认后手动发送');
          }
        }
      }
      t.style.height = "auto";
      t.style.height = `${Math.min(t.scrollHeight, 96)}px`;
      return;
    }
    if (t.id === "m-play-search-input") {
      if (t.value !== state.playSearch) {
        state.playSearch = t.value;
        if (imeComposing) return;
        if (!patchPlayLibraryList()) {
          render();
          const el = qs("#m-play-search-input");
          if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
        }
      }
      return;
    }
    if (t.id === "m-ws-search-input") {
      if (t.value !== state.wsSearch) {
        state.wsSearch = t.value;
        if (imeComposing) return;
        if (!patchWorkshopList()) {
          render();
          const el = qs("#m-ws-search-input");
          if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
        }
      }
      return;
    }
    if (t.id === "m-plugins-search-input") {
      if (t.value !== state.pluginsSearch) {
        state.pluginsSearch = t.value;
        if (imeComposing) return;
        if (!patchPluginsList()) {
          render();
          const el = qs("#m-plugins-search-input");
          if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
        }
      }
      return;
    }
    if (t.id === "m-ext-search-input") { applySearchInput(t.id, t.value, { assign: (v) => { state.extSearch = v; } }); return; }
    if (t.id === "m-add-model-search") { applySearchInput(t.id, t.value, { sheet: true, assign: (v) => { state.addModelSearch = v; } }); return; }
    if (t.id === "m-pick-model-search") { applySearchInput(t.id, t.value, { sheet: true, assign: (v) => { state.pickModelSearch = v; } }); return; }
    if (t.id === "m-ref-picker-search") { applySearchInput(t.id, t.value, { sheet: true, assign: (v) => { state.refPickerSearch = v; } }); return; }
    if (t.id === "m-session-search-input") { applySearchInput(t.id, t.value, { assign: (v) => { state.sessionSearch = v; } }); return; }
    if (t.id === "m-add-model-custom") { state.addModelCustomVal = t.value; return; }
    if (t.id === "m-memory-search-input") { applySearchInput(t.id, t.value, { assign: (v) => { state.memorySearchQuery = v; } }); return; }
    if (t.id === "m-help-feedback-input") {
      state.helpFeedback = { ...(state.helpFeedback || { mode: "bug", category: "界面显示", includeDiag: true }), text: t.value };
      const cnt = qs("#m-help-feedback-count");
      if (cnt) cnt.textContent = `${t.value.length} / 4000 字`;
      if (state.helpFeedbackPreview?.open) {
        state.helpFeedbackPreview = { ...state.helpFeedbackPreview, stale: true };
        const copyBtn = qs('[data-action="help-feedback-copy-confirmed"]');
        if (copyBtn) copyBtn.disabled = true;
        const stEl = qs("[data-feedback-preview-status]");
        if (stEl) stEl.textContent = "内容已修改，请先点「更新预览」后再复制";
      }
      return;
    }
    if (t.id === "m-tts-voice-search") {
      applySearchInput(t.id, t.value, { assign: (v) => { state.ttsVoiceCatalog.query = v; } });
      return;
    }
    if (t.id === "m-import-title" && state.importDraft) { state.importDraft.title = t.value; return; }
    if (t.id === "m-import-synopsis" && state.importDraft) { state.importDraft.synopsis = t.value; return; }
    if (t.hasAttribute("data-grill-custom")) {
      const [cid, qid] = String(t.getAttribute("data-grill-custom") || "").split("::");
      const gr = state.wsSkillTasks?.[cid]?.grill;
      if (gr && qid) {
        gr.answers ||= {};
        const cur = gr.answers[qid] || { selected: [], custom: "" };
        cur.custom = t.value;
        gr.answers[qid] = cur;
      }
      return;
    }
    if (t.hasAttribute("data-ws-int-custom")) {
      const [intId, qId] = String(t.getAttribute("data-ws-int-custom") || "").split("::");
      if (intId && qId) {
        state.wsInteractionDrafts[intId] = state.wsInteractionDrafts[intId] || {};
        const cur = state.wsInteractionDrafts[intId][qId] || { selected: [], custom: "" };
        cur.custom = t.value;
        state.wsInteractionDrafts[intId][qId] = cur;
      }
      return;
    }
    if (t.hasAttribute("data-ws-var-val")) { const c = getCard(state.wsCardId); c.variables = c.variables || {}; c.variables[t.getAttribute("data-ws-var-val")] = t.value; return; }

    const range = t.getAttribute("data-range");
    if (t.type === "range") syncRangeProgress(t);
    if (range === "story-size") {
      state.storySize = Number(t.value);
      applyTheme();
      const label = t.closest('.m-cell-main')?.querySelector('.m-cell-title');
      if (label) label.textContent = `正文字号 · ${state.storySize}px`;
      const prevMeta = qs("#m-appearance-preview-meta");
      if (prevMeta) prevMeta.textContent = `${state.storySize}px · ${getThemeObj(state.theme).name}`;
      return;
    }
    if (range === "ambient-opacity") {
      const pct = Math.max(15, Math.min(95, Number(t.value) || 48));
      state.customBgOpacity = pct / 100;
      saveStoredAmbientPrefs();
      applyTheme();
      const lbl = qs("#m-ambient-opacity-val");
      if (lbl) lbl.textContent = `${pct}%`;
      const prevBg = qs("#m-appearance-preview-bg");
      if (prevBg) prevBg.style.opacity = String(state.customBgOpacity);
      return;
    }
    if (range === "bgm-vol") {
      state.bgm.bgmVol = Number(t.value);
      host?.syncBgmVolume?.();
      const lbl = t.closest('.m-cell-main')?.querySelector('.m-cell-title');
      if (lbl) lbl.textContent = `${t.closest('#m-bottom-sheet') ? '配乐音量' : '背景音乐音量 (BGM)'} · ${state.bgm.bgmVol}%`;
      return;
    }
    if (range === "sfx-vol") {
      state.bgm.sfxVol = Number(t.value);
      const lbl = t.closest('.m-cell-main')?.querySelector('.m-cell-title');
      if (lbl) lbl.textContent = `环境音效音量 (SFX) · ${state.bgm.sfxVol}%`;
      return;
    }
    if (range === "ctx-warn") {
      state.dshContextWarnPct = Number(t.value);
      const lbl = qs("#m-ctx-warn-val");
      if (lbl) lbl.textContent = `${state.dshContextWarnPct}%`;
      return;
    }
    if (range === "ws-compare") { state.wsComparePct = Number(t.value); render(); return; }

    if (t.hasAttribute("data-mem-field")) { const mid = t.getAttribute("data-mem-id"); const f = t.getAttribute("data-mem-field"); Object.values(state.memoriesBySystem).forEach((arr) => { const m = (arr || []).find((x) => x.id === mid); if (m) m[f] = t.value; }); return; }
    if (t.hasAttribute("data-ws-card-state-search")) {
      if (state.wsCardId) workshopCardStateStore.setSearch(state.wsCardId, t.value);
      return;
    }
    if (t.hasAttribute("data-ws-card-state-input")) {
      if (state.wsCardId) workshopCardStateStore.setInput(state.wsCardId, t.getAttribute("data-ws-card-state-input"), t.value);
      return;
    }
    if (t.hasAttribute("data-ws-card-state-label-input")) {
      if (state.wsCardId) workshopCardStateStore.setLabelInput(state.wsCardId, t.getAttribute("data-ws-card-state-label-input"), t.value);
      return;
    }
    if (t.hasAttribute("data-ws-field")) { getCard(state.wsCardId)[t.getAttribute("data-ws-field")] = t.value; state.wsAutoSaveLabel = host ? '待保存' : '已自动保存'; return; }
    if (t.hasAttribute("data-ws-ext")) { const f = t.getAttribute("data-ws-ext"); getCard(state.wsCardId).wsExt[f] = f === "depthPromptNum" ? Number(t.value) : t.value; state.wsAutoSaveLabel = host ? '待保存' : '已自动保存'; return; }
    if (t.hasAttribute("data-ws-greeting-title")) { getCard(state.wsCardId).greetings[Number(t.getAttribute("data-ws-greeting-title"))] = t.value; return; }
    if (t.hasAttribute("data-ws-greeting-body")) { getCard(state.wsCardId).wsExt.greetingBodies[Number(t.getAttribute("data-ws-greeting-body"))] = t.value; return; }
    if (t.getAttribute("data-ws-wb-filter") === "search") { state.wsWbSearch = t.value; render(); return; }
    if (t.hasAttribute("data-wb-field") && state.wsActiveWbId) {
      const w = (getCard(state.wsCardId).worldbook || []).find((x) => x.id === state.wsActiveWbId);
      const f = t.getAttribute("data-wb-field");
      if (w) {
        if (f === "keys" || f === "secondaryKeys" || f === "excludeActors" || f === "relatedEntryIds") w[f] = t.value.split(/[,，]/).map((s) => s.trim()).filter(Boolean);
        else if (["depth", "order", "probability", "sticky", "cooldown", "delay", "groupWeight"].includes(f)) w[f] = Number(t.value) || 0;
        else w[f] = t.value;
      }
      return;
    }
    if (t.hasAttribute("data-rx-field") && (state.wsActiveRxKey || state.wsActiveRxId != null)) {
      const list = getCard(state.wsCardId).regexes || [];
      const rxKeyOf = (x, idx) => (x && typeof x._wsUiKey === "string" && x._wsUiKey) ? x._wsUiKey : `rx-slot-${idx}`;
      const r = state.wsActiveRxKey ? list.find((x, idx) => rxKeyOf(x, idx) === state.wsActiveRxKey) : list.find((x) => x.id === state.wsActiveRxId);
      if (r) r[t.getAttribute("data-rx-field")] = t.value;
      return;
    }
    if (t.hasAttribute("data-sc-field") && state.wsActiveScId) {
      const sc = (getCard(state.wsCardId).thScripts || []).find((x) => x.id === state.wsActiveScId);
      if (sc) sc[t.getAttribute("data-sc-field")] = t.value;
      return;
    }
    if (t.hasAttribute("data-sc-btn-name") && state.wsActiveScId) {
      const sc = (getCard(state.wsCardId).thScripts || []).find((x) => x.id === state.wsActiveScId);
      if (sc && sc.buttons[Number(t.getAttribute("data-sc-btn-name"))]) sc.buttons[Number(t.getAttribute("data-sc-btn-name"))].name = t.value;
      return;
    }
    if (t.hasAttribute("data-ws-regex-test")) { state.wsRegexInput = t.value; render(); return; }
    if (t.hasAttribute("data-prov-field") && state.activeProviderDetailId) {
      t.dataset.provOwner ??= state.activeProviderDetailId;
      if (t.dataset.provOwner !== state.activeProviderDetailId) return;
      const prov = state.providers.find((p) => p.id === state.activeProviderDetailId);
      if (prov) prov[t.getAttribute("data-prov-field")] = t.value;
      return;
    }
    if (t.hasAttribute("data-stg-field")) { const f = t.getAttribute("data-stg-field"); state.stGlobal[f] = isNaN(Number(t.value)) || t.value === "" ? t.value : Number(t.value); return; }
    if (t.hasAttribute("data-pr-field")) {
      const pr = resolveStViewedPreset(getSystem("st").presets, state.stViewedPresetId);
      if (pr) {
        const key = t.getAttribute("data-pr-field");
        if (t.type === "number") {
          const text = String(t.value ?? "").trim();
          pr[key] = text === "" ? "" : (Number.isFinite(Number(text)) ? Number(text) : pr[key]);
        } else {
          pr[key] = t.value;
        }
      }
      return;
    }
    if (t.hasAttribute("data-stg-stream")) {
      state.stGlobal.stream = t.value === "true" ? true : (t.value === "false" ? false : "");
      return;
    }
    if (t.closest('[data-st-blocks]')) return updateBlock(t, state.stGlobal.blocks);
    if (t.hasAttribute("data-img-field")) {
      if (t.dataset.imgField !== "imgChannel") state[t.dataset.imgField] = t.value;
      (state.pluginVerified ||= {})["plg-image-gen"] = false;
      return;
    }
    if (t.hasAttribute("data-nai-field")) { state.nai[t.getAttribute("data-nai-field")] = t.type === "number" ? Number(t.value) : t.value; (state.pluginVerified ||= {})["plg-image-gen"] = false; return; }
    if (t.hasAttribute("data-tts-field")) {
      const f = t.getAttribute("data-tts-field");
      state.tts[f] = t.value;
      (state.pluginVerified ||= {})["plg-ambient-tts"] = false;
      state.tts.testReady = false;
      if (f === "provider") {
        state.ttsVoiceCatalog = { status: "idle", provider: t.value, source: "", voices: [], query: "", error: "" };
        render();
      }
      return;
    }
    if (t.hasAttribute("data-trans-field")) {
      if (t.dataset.transField !== "provider") state.trans[t.dataset.transField] = t.value;
      (state.pluginVerified ||= {})["plg-translate"] = false;
      return;
    }
    if (t.id === "m-bgm-hold-turns") {
      state.bgm.minHoldTurns = Math.max(0, Math.min(10, parseInt(t.value, 10) || 0));
      return;
    }
    if (t.hasAttribute('data-at-option')) {
      getSystem('agent-tavern').atConfig[t.dataset.atOption] = t.checked;
      return;
    }
    if (t.hasAttribute("data-at-field")) {
      const at = getSystem("agent-tavern").atConfig;
      if (at) {
        const f = t.getAttribute("data-at-field");
        const numMode = t.getAttribute("data-at-num");
        at[f] = numMode === "nullable-int" ? (String(t.value || "").trim() === "" ? null : Math.max(256, parseInt(t.value, 10) || 256)) : numMode === "int" ? (parseInt(t.value, 10) || 0) : numMode === "float" ? (parseFloat(t.value) || 0.8) : t.value;
        if (t.id === 'm-at-threshold') {
          t.closest('.m-field').querySelector('output').textContent = `${Math.round(at[f] * 100)}%`;
        } else if (t.type === "range") render();
      }
      return;
    }
    if (t.hasAttribute("data-at-nested")) {
      const at = getSystem("agent-tavern").atConfig;
      const [parent, child] = String(t.getAttribute("data-at-nested") || "").split(".");
      if (at && parent && child) {
        at[parent] = at[parent] || {};
        const numMode = t.getAttribute("data-at-num");
        at[parent][child] = numMode === "int" ? (parseInt(t.value, 10) || 0) : t.value;
      }
      return;
    }
    if (t.hasAttribute("data-lw-field")) {
      const lw = getSystem("coop").lwConfig;
      if (lw) {
        const f = t.getAttribute("data-lw-field");
        const numMode = t.getAttribute("data-lw-num");
        lw[f] = numMode === "int" ? (t.value ? t.valueAsNumber : null) : t.value;
      }
      return;
    }
    if (t.hasAttribute("data-lw-anchor")) {
      const lw = getSystem("coop").lwConfig;
      if (lw) {
        lw.styleAnchor = lw.styleAnchor || { enabled: true, source: "opening", reference: "" };
        lw.styleAnchor[t.getAttribute("data-lw-anchor")] = t.value;
      }
      return;
    }
    if (t.hasAttribute("data-lw-role")) {
      const lw = getSystem("coop").lwConfig;
      const rk = t.getAttribute("data-lw-role");
      if (lw && rk) {
        lw.roles = lw.roles || {};
        lw.roles[rk] = lw.roles[rk] || {};
        lw.roles[rk].guidance = t.value;
      }
      return;
    }
    if (t.hasAttribute("data-lw-tun")) {
      const lw = getSystem("coop").lwConfig;
      const tk = t.getAttribute("data-lw-tun");
      if (lw && tk) {
        lw.tuning = lw.tuning || {};
        lw.tuning[tk] = t.value ? t.valueAsNumber : null;
      }
      return;
    }
  });

  document.addEventListener("change", (ev) => {
    const t = ev.target;
    if (!t) return;
    const chRange = t.getAttribute?.("data-range");
    if (chRange === "bgm-vol" || chRange === "sfx-vol") {
      void host?.saveBgmRangeSetting?.(chRange, Number(t.value));
      return;
    }
    if (t.id === "m-help-feedback-diag") {
      state.helpFeedback = { ...(state.helpFeedback || { mode: "bug", category: "界面显示", text: "" }), includeDiag: Boolean(t.checked) };
      if (state.helpFeedbackPreview?.open) {
        state.helpFeedbackPreview = { ...state.helpFeedbackPreview, stale: true };
        const copyBtn = qs('[data-action="help-feedback-copy-confirmed"]');
        if (copyBtn) copyBtn.disabled = true;
        const stEl = qs("[data-feedback-preview-status]");
        if (stEl) stEl.textContent = "内容已修改，请先点「更新预览」后再复制";
      }
      return;
    }
    if (t.hasAttribute("data-ws-card-state-search")) {
      if (state.wsCardId) workshopCardStateStore.setSearch(state.wsCardId, t.value);
      return;
    }
    if (t.hasAttribute("data-ws-card-state-input")) {
      if (state.wsCardId) workshopCardStateStore.setInput(state.wsCardId, t.getAttribute("data-ws-card-state-input"), t.value);
      return;
    }
    if (t.hasAttribute("data-ws-card-state-label-input")) {
      if (state.wsCardId) workshopCardStateStore.setLabelInput(state.wsCardId, t.getAttribute("data-ws-card-state-label-input"), t.value);
      return;
    }
    if (t.hasAttribute("data-stg-field")) { const f = t.getAttribute("data-stg-field"); state.stGlobal[f] = isNaN(Number(t.value)) || t.value === "" ? t.value : Number(t.value); return; }
    if (t.hasAttribute("data-pr-field")) {
      const pr = resolveStViewedPreset(getSystem("st").presets, state.stViewedPresetId);
      if (pr) {
        const key = t.getAttribute("data-pr-field");
        if (t.type === "number") {
          const text = String(t.value ?? "").trim();
          pr[key] = text === "" ? "" : (Number.isFinite(Number(text)) ? Number(text) : pr[key]);
        } else {
          pr[key] = t.value;
        }
      }
      return;
    }
    if (t.hasAttribute("data-stg-stream")) {
      state.stGlobal.stream = t.value === "true" ? true : (t.value === "false" ? false : "");
      return;
    }
    if (t.hasAttribute("data-at-field")) {
      const at = getSystem("agent-tavern").atConfig;
      if (at) {
        const f = t.getAttribute("data-at-field");
        const numMode = t.getAttribute("data-at-num");
        at[f] = numMode === "nullable-int" ? (String(t.value || "").trim() === "" ? null : Math.max(256, parseInt(t.value, 10) || 256)) : numMode === "int" ? (parseInt(t.value, 10) || 0) : numMode === "float" ? (parseFloat(t.value) || 0.8) : t.value;
      }
      return;
    }
    if (t.hasAttribute("data-at-nested")) {
      const at = getSystem("agent-tavern").atConfig;
      const [parent, child] = String(t.getAttribute("data-at-nested") || "").split(".");
      if (at && parent && child) {
        at[parent] = at[parent] || {};
        const numMode = t.getAttribute("data-at-num");
        at[parent][child] = numMode === "int" ? (parseInt(t.value, 10) || 0) : t.value;
      }
      return;
    }
    if (t.hasAttribute("data-lw-anchor")) {
      const lw = getSystem("coop").lwConfig;
      if (lw) {
        lw.styleAnchor = lw.styleAnchor || { enabled: true, source: "opening", reference: "" };
        lw.styleAnchor[t.getAttribute("data-lw-anchor")] = t.value;
      }
      return;
    }
    if (t.id === "m-st-wb-enabled") {
      host?.updateStWbDraftField?.(getCard(state.wsCardId), "enabled", Boolean(t.checked));
      return;
    }
    if (t.id === "m-st-wb-comment") {
      host?.updateStWbDraftField?.(getCard(state.wsCardId), "comment", t.value);
      return;
    }
    if (t.id === "m-st-wb-content") {
      host?.updateStWbDraftField?.(getCard(state.wsCardId), "content", t.value);
      return;
    }
    if (t.hasAttribute?.("data-m-st-wb-key-field")) {
      const kf = t.getAttribute("data-m-st-wb-key-field");
      const ki = Number.parseInt(t.getAttribute("data-m-st-wb-key-index") || "", 10);
      if ((kf === "keys" || kf === "secondary_keys") && Number.isInteger(ki) && ki >= 0) {
        host?.updateStWbDraftField?.(getCard(state.wsCardId), kf, t.value, { keyIndex: ki });
      }
      return;
    }
    if (t.getAttribute("data-ws-wb-filter") === "group") { state.wsWbGroup = t.value; render(); return; }
    if (t.hasAttribute("data-wb-rel-id") && state.wsActiveWbId) {
      const w = (getCard(state.wsCardId)?.worldbook || []).find((x) => x.id === state.wsActiveWbId);
      const relId = t.getAttribute("data-wb-rel-id");
      if (w && relId) {
        const current = Array.isArray(w.relatedEntryIds) ? [...w.relatedEntryIds] : [];
        w.relatedEntryIds = t.checked
          ? [...new Set([...current, relId])].filter((id) => id !== w.id)
          : current.filter((id) => id !== relId);
        render();
      }
      return;
    }
    if (t.hasAttribute("data-wb-check") && state.wsActiveWbId) { const w = getCard(state.wsCardId).worldbook.find((x) => x.id === state.wsActiveWbId); if (w) w[t.getAttribute("data-wb-check")] = t.checked; render(); return; }
    if (t.hasAttribute("data-wb-field") && state.wsActiveWbId) {
      const w = getCard(state.wsCardId).worldbook.find((x) => x.id === state.wsActiveWbId);
      const f = t.getAttribute("data-wb-field");
      if (w) {
        if (f === "keys" || f === "secondaryKeys" || f === "excludeActors" || f === "relatedEntryIds") w[f] = normalizeWorldbookKeys(t.value);
        else if (["depth", "order", "probability", "sticky", "cooldown", "delay", "groupWeight"].includes(f)) w[f] = Number(t.value) || 0;
        else w[f] = t.value;
      }
      render(); return;
    }
    if (t.hasAttribute("data-rx-flag") && (state.wsActiveRxKey || state.wsActiveRxId != null)) { const list = getCard(state.wsCardId).regexes || []; const rxKeyOf = (x, idx) => (x && typeof x._wsUiKey === "string" && x._wsUiKey) ? x._wsUiKey : `rx-slot-${idx}`; const r = state.wsActiveRxKey ? list.find((x, idx) => rxKeyOf(x, idx) === state.wsActiveRxKey) : list.find((x) => x.id === state.wsActiveRxId); const fl = t.getAttribute("data-rx-flag"); if (r) { const set = new Set((r.flags || "").split("")); if (t.checked) set.add(fl); else set.delete(fl); r.flags = [...set].join(""); render(); } return; }
    if (t.hasAttribute("data-rx-place") && (state.wsActiveRxKey || state.wsActiveRxId != null)) { const list = getCard(state.wsCardId).regexes || []; const rxKeyOf = (x, idx) => (x && typeof x._wsUiKey === "string" && x._wsUiKey) ? x._wsUiKey : `rx-slot-${idx}`; const r = state.wsActiveRxKey ? list.find((x, idx) => rxKeyOf(x, idx) === state.wsActiveRxKey) : list.find((x) => x.id === state.wsActiveRxId); const pl = t.getAttribute("data-rx-place"); if (r) { const set = new Set(r.placement || []); if (t.checked) set.add(pl); else set.delete(pl); r.placement = [...set]; } return; }
    if (t.hasAttribute("data-rx-check") && (state.wsActiveRxKey || state.wsActiveRxId != null)) { const list = getCard(state.wsCardId).regexes || []; const rxKeyOf = (x, idx) => (x && typeof x._wsUiKey === "string" && x._wsUiKey) ? x._wsUiKey : `rx-slot-${idx}`; const r = state.wsActiveRxKey ? list.find((x, idx) => rxKeyOf(x, idx) === state.wsActiveRxKey) : list.find((x) => x.id === state.wsActiveRxId); if (r) r[t.getAttribute("data-rx-check")] = t.checked; render(); return; }
    if (t.hasAttribute("data-sc-check") && state.wsActiveScId) { const sc = getCard(state.wsCardId).thScripts.find((x) => x.id === state.wsActiveScId); if (sc) sc[t.getAttribute("data-sc-check")] = t.checked; render(); return; }
    if (t.hasAttribute("data-stg-check")) { state.stGlobal[t.getAttribute("data-stg-check")] = t.checked; return; }
    if (t.hasAttribute("data-th-render")) { state.stGlobal.thRender[t.getAttribute("data-th-render")] = t.type === "number" ? Number(t.value) : t.value; return; }
    if (t.hasAttribute("data-th-render-check")) { state.stGlobal.thRender[t.getAttribute("data-th-render-check")] = t.checked; return; }
    if (t.hasAttribute("data-session-writing-preset")) {
      const cid = t.getAttribute("data-session-writing-preset");
      state.sessionWritingPresetByCard[cid] = t.value;
      showToast(t.value ? "已更新本局写作预设覆盖" : "已恢复跟随全局默认写作预设");
      return;
    }
    if (t.hasAttribute("data-nai-preset-select")) {
      const pid = t.value;
      const pr = (state.naiPresets || []).find((x) => x.id === pid);
      state.activeNaiPresetId = pid;
      if (pr) {
        Object.keys(state.nai).forEach((k) => { if (pr[k] !== undefined) state.nai[k] = pr[k]; });
        showToast(`已载入 NovelAI 预设「${pr.name}」`);
        render();
      }
      return;
    }
    if (t.hasAttribute("data-prov-field") && state.activeProviderDetailId) {
      t.dataset.provOwner ??= state.activeProviderDetailId;
      if (t.dataset.provOwner !== state.activeProviderDetailId) return;
      const prov = state.providers.find((p) => p.id === state.activeProviderDetailId);
      if (prov) prov[t.getAttribute("data-prov-field")] = t.value;
      return;
    }
    if (t.hasAttribute("data-img-field")) {
      if (t.dataset.imgField === "imgChannel") { providerForms.switchTo("image", t.value); render(); }
      else state[t.dataset.imgField] = t.value;
      return;
    }
    if (t.hasAttribute("data-nai-check")) { state.nai[t.getAttribute("data-nai-check")] = t.checked; return; }
    if (t.hasAttribute("data-tts-field")) { state.tts[t.getAttribute("data-tts-field")] = t.value; if (t.getAttribute("data-tts-field") === "provider") { state.tts.url = t.value === "siliconflow" ? "https://api.siliconflow.cn/v1" : "https://api.openai.com/v1"; render(); } return; }
    if (t.hasAttribute("data-trans-field")) {
      if (t.dataset.transField === "provider") { providerForms.switchTo("translation", t.value); render(); }
      else state.trans[t.dataset.transField] = t.value;
      return;
    }
  });

  function sendPlayMessage(text, fromComposer = false, submitOptions = {}) {
    if (host) { void host.sendPlayMessage(text, fromComposer, submitOptions).catch(error => showToast(error)); return; }
    if (state.isStreaming) return;
    if (!text && !state.playAttachments.length) return;
    const card = getCard(state.activeCardId);
    const attNames = state.playAttachments.map((a) => a.name);
    const nextFloor = (card.messages && card.messages.length ? (card.messages[card.messages.length - 1].floor || card.messages.length) : 0) + 1;
    card.messages.push({ id: `u-${Date.now()}`, role: "user", speaker: "你", floor: nextFloor, paragraphs: [text || "（发送了图片）"], attachments: attNames });
    const aiMsg = {
      id: `a-${Date.now() + 1}`,
      role: "assistant",
      speaker: card.title,
      floor: nextFloor + 1,
      paragraphs: [`昏暖的灯光在桌沿轻轻晃动了一下，对方听完你的话${attNames.length ? `，又低头细看你递来的「${attNames[0]}」` : ""}，沉默两秒后微微抬眼……`]
    };
    card.messages.push(aiMsg);
    state.playAttachments = [];
    state.plusTrayOpen = false;
    state.isStreaming = true;
    render();
    const sc = qs("#m-story-scroll");
    if (sc) scrollLastMessage(sc, "instant");
    if (state.streamTimer) clearTimeout(state.streamTimer);
    state.streamTimer = setTimeout(() => {
      state.streamTimer = null;
      if (!state.isStreaming) return;
      aiMsg.paragraphs = [
        `昏暖的灯光在桌沿轻轻晃动了一下，对方听完你的话${attNames.length ? `，又低头细看你递来的「${attNames[0]}」` : ""}，沉默两秒后微微抬眼。`,
        `“你比我想象中更敏锐。”对方将手边那页压着铜镇纸的记录推近半寸，“既然你提到了这一点，那今晚的安排确实得换一种说法了。”`
      ];
      state.isStreaming = false;
      render();
      const sc2 = qs("#m-story-scroll");
      if (sc2 && !state.playUserScrolledUp) scrollLastMessage(sc2, "instant");
      else if (state.playUserScrolledUp) state.playHasUnreadReply = true;
    }, 1100);
  }

  // ==================== UNIVERSAL SWIPE GESTURES (ANYWHERE SWIPE-RIGHT BACK + SWIPE-LEFT ROW + COVER SWIPE-DOWN) ====================
  const phoneShell = qs("#phone-shell");
  let edgeIndicator = null;
  if (phoneShell) {
    edgeIndicator = document.createElement("div");
    edgeIndicator.className = "m-edge-back-pill";
    edgeIndicator.innerHTML = SVG.back;
    phoneShell.appendChild(edgeIndicator);
  }

  let swipeDrag = null;
  let pageSwipe = null;
  let longPressTimer = null;
  let longPressOrigin = null;
  let suppressSwipeClick = false;

  document.addEventListener("pointerdown", (ev) => {
    const shell = qs("#phone-shell");
    if (!shell || !shell.contains(ev.target)) return;

    clearTimeout(longPressTimer);
    longPressOrigin = { x: ev.clientX, y: ev.clientY };
    const storyMsgEl = ev.target.closest(".story-msg");
    if (storyMsgEl && !ev.target.closest("button, a, input, textarea, select, iframe") && !state.sheet) {
      const msgId = storyMsgEl.getAttribute("data-msg-id");
      if (msgId) {
        longPressTimer = setTimeout(() => {
          longPressTimer = null;
          const card = getCard(state.activeCardId);
          const msg = (card?.messages || []).find((m) => m.id === msgId);
          if (msg) {
            state.sheet = { type: "msg-actions", title: `第 #${msg.floor || 1} 楼操作`, payload: { msgId: msg.id } };
            renderSheet();
          }
        }, 450);
      }
    } else if (!currentRoute() && state.tab === "play" && !state.playBatchMode && !state.editingCollectionId && !state.sheet && !state.drawerOpen) {
      const cardEl = ev.target.closest("[data-longpress-card]");
      if (cardEl && !ev.target.closest(".qq-swipe-actions, button")) {
        const cid = cardEl.getAttribute("data-longpress-card");
        if (cid) {
          longPressTimer = setTimeout(() => {
            longPressTimer = null;
            if (swipeDrag?.locked) return;
            swipeDrag = null;
            pageSwipe = null;
            suppressSwipeClick = true;
            setTimeout(() => { suppressSwipeClick = false; }, 280);
            state.swipedKey = null;
            state.playBatchMode = "select";
            state.playBatchIds = [cid];
            render();
            if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
              try { navigator.vibrate(14); } catch {}
            }
          }, 420);
        }
      }
    }

    const item = ev.target.closest(".qq-swipe-item");
    const hasSelection = Boolean(typeof window !== "undefined" && window.getSelection?.()?.toString?.());
    const inHScrollProse = (() => {
      const hEl = ev.target.closest("pre, table, .story-prose pre, .story-prose table");
      if (hEl) return true;
      let cur = ev.target;
      while (cur && cur !== shell && cur.nodeType === 1) {
        if (cur.scrollWidth > cur.clientWidth + 4 && cur.closest?.(".story-prose")) return true;
        cur = cur.parentElement;
      }
      return false;
    })();
    const inScrollInput = hasSelection || inHScrollProse || Boolean(ev.target.closest('input, textarea, select, pre, table, .m-hscroll-pills, .m-theme-dots-row, .rph-author-panel-shell'));
    const rect = shell.getBoundingClientRect();
    const relX = ev.clientX - rect.left;

    // 1. Universal Swipe-Right Back / Left-Drawer / Cover Swipe-Down tracker
    if (!state.sheet && !state.drawerOpen && !inScrollInput && !(item && item.classList.contains("is-swiped"))) {
      const r = currentRoute();
      const canBack = Boolean(r);
      const canOpenDrawer = !r && state.tab === "play" && relX <= 140;
      const canSwipeDown = Boolean(r && (r.name === "cover-full" || r.name === "ext-share-full"));
      if (canBack || canOpenDrawer || canSwipeDown) {
        pageSwipe = {
          startX: ev.clientX,
          startY: ev.clientY,
          canBack,
          canOpenDrawer,
          canSwipeDown,
          axis: null,
          dx: 0,
          dy: 0
        };
      }
    }

    // 2. QQ-style Swipe-Left Row tracker
    if (!item || state.editingCollectionId) return;
    if (ev.target.closest(".qq-swipe-actions")) return;
    if (ev.target.closest("input, textarea")) return;
    const key = item.getAttribute("data-swipe-key");
    const front = qs(".qq-swipe-front", item);
    if (!key || !front) return;
    const maxW = parseFloat(getComputedStyle(item).getPropertyValue("--swipe-w")) || 186;
    swipeDrag = {
      item,
      front,
      key,
      maxW,
      startX: ev.clientX,
      startY: ev.clientY,
      baseX: state.swipedKey === key ? -maxW : 0,
      curX: state.swipedKey === key ? -maxW : 0,
      locked: false
    };
  });

  document.addEventListener("pointermove", (ev) => {
    if (longPressTimer && longPressOrigin && (Math.abs(ev.clientX - longPressOrigin.x) > 8 || Math.abs(ev.clientY - longPressOrigin.y) > 8)) {
      clearTimeout(longPressTimer);
      longPressTimer = null;
    }
    if (pageSwipe) {
      const dx = ev.clientX - pageSwipe.startX;
      const dy = ev.clientY - pageSwipe.startY;
      pageSwipe.dx = dx;
      pageSwipe.dy = dy;
      if (!pageSwipe.axis && (Math.abs(dx) > 10 || Math.abs(dy) > 10)) {
        if (dx > 10 && Math.abs(dx) > Math.abs(dy) * 1.35 && (pageSwipe.canBack || pageSwipe.canOpenDrawer)) {
          pageSwipe.axis = "right";
          swipeDrag = null;
        } else if (dy > 14 && Math.abs(dy) > Math.abs(dx) * 1.4 && pageSwipe.canSwipeDown) {
          const sc = qs("#m-screen .m-scroll");
          if (!sc || sc.scrollTop <= 2) pageSwipe.axis = "down";
          else pageSwipe = null;
        } else if (dx < -10) {
          pageSwipe = null; // hand off to swipe-left row
        } else {
          pageSwipe = null;
        }
      }
      if (pageSwipe && pageSwipe.axis === "right" && pageSwipe.canBack && edgeIndicator) {
        const progress = Math.min(1, Math.max(0, (dx - 12) / 64));
        edgeIndicator.style.opacity = String(progress);
        edgeIndicator.style.transform = `translate(${Math.round(-44 + progress * 44)}px, -50%)`;
      }
    }

    if (!swipeDrag) return;
    const dx = ev.clientX - swipeDrag.startX;
    const dy = ev.clientY - swipeDrag.startY;
    if (!swipeDrag.locked) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      if (Math.abs(dy) > Math.abs(dx)) { swipeDrag = null; return; }
      if (dx > 0 && swipeDrag.baseX === 0) { swipeDrag = null; return; }
      swipeDrag.locked = true;
      swipeDrag.item.classList.add("is-dragging");
    }
    const rawX = swipeDrag.baseX + dx;
    // 物理橡皮筋阻尼（参考 Stringers swipe-to-action-spring-row）：拖过头或向右拉过 0 时柔顺衰减，松手弹簧吸附
    const nextX = rawX < -swipeDrag.maxW
      ? -swipeDrag.maxW + (rawX + swipeDrag.maxW) * 0.26
      : (rawX > 0 ? rawX * 0.15 : rawX);
    swipeDrag.curX = nextX;
    swipeDrag.front.style.transform = `translate3d(${nextX.toFixed(1)}px, 0, 0)`;
  });

  function finishSwipeDrag() {
    clearTimeout(longPressTimer);
    longPressTimer = null;
    if (edgeIndicator) {
      edgeIndicator.style.opacity = "0";
      edgeIndicator.style.transform = "translate(-44px, -50%)";
    }
    if (pageSwipe) {
      const ps = pageSwipe;
      pageSwipe = null;
      if (ps.axis === "right" && ps.dx > 64) {
        suppressSwipeClick = true;
        setTimeout(() => { suppressSwipeClick = false; }, 140);
        if (ps.canBack) smartGoBack();
        else if (ps.canOpenDrawer) { state.drawerOpen = true; renderLeftDrawer(); }
        swipeDrag = null;
        return;
      }
      if (ps.axis === "down" && ps.dy > 76 && ps.canSwipeDown) {
        suppressSwipeClick = true;
        setTimeout(() => { suppressSwipeClick = false; }, 140);
        smartGoBack();
        swipeDrag = null;
        return;
      }
    }

    if (!swipeDrag) return;
    const d = swipeDrag;
    swipeDrag = null;
    if (!d.locked) return;
    d.item.classList.remove("is-dragging");
    d.front.style.transform = "";
    suppressSwipeClick = true;
    setTimeout(() => { suppressSwipeClick = false; }, 120);
    const shouldOpen = d.curX < -(d.maxW * 0.34);
    const nextKey = shouldOpen ? d.key : null;
    state.swipedKey = nextKey;
    root.querySelectorAll(".qq-swipe-item.is-swiped").forEach((n) => {
      if (n !== d.item) n.classList.remove("is-swiped");
    });
    d.item.classList.toggle("is-swiped", shouldOpen);
  }

  // ==================== HORIZONTAL PILL STRIP EDGE FADE + WHEEL + MOUSE-DRAG SCROLL ====================
  function updateHScrollFades(strip) {
    if (!strip || !strip.classList) return;
    const maxScroll = Math.max(0, strip.scrollWidth - strip.clientWidth);
    const hasLeft = maxScroll > 2 && strip.scrollLeft > 2;
    const hasRight = maxScroll > 2 && strip.scrollLeft < maxScroll - 2;
    strip.classList.toggle("has-fade-left", hasLeft);
    strip.classList.toggle("has-fade-right", hasRight);
  }

  function syncAllHScrollFades(scopeEl) {
    const scope = scopeEl && typeof scopeEl.querySelectorAll === "function" ? scopeEl : root;
    if (!scope || typeof scope.querySelectorAll !== "function") return;
    scope.querySelectorAll(".m-hscroll-pills").forEach(updateHScrollFades);
  }

  document.addEventListener("scroll", (ev) => {
    const target = ev.target;
    if (target && target.classList && target.classList.contains("m-hscroll-pills")) {
      updateHScrollFades(target);
    }
  }, true);

  window.addEventListener("resize", () => syncAllHScrollFades(root), { passive: true });

  let pillDrag = null;

  document.addEventListener("wheel", (ev) => {
    const strip = ev.target.closest(".m-hscroll-pills, .m-theme-dots-row");
    if (!strip) return;
    if (strip.scrollWidth <= strip.clientWidth) return;
    const delta = Math.abs(ev.deltaX) > Math.abs(ev.deltaY) ? ev.deltaX : ev.deltaY;
    if (delta !== 0) {
      ev.preventDefault();
      strip.scrollLeft += delta;
    }
  }, { passive: false });

  document.addEventListener("pointerdown", (ev) => {
    const strip = ev.target.closest(".m-hscroll-pills, .m-theme-dots-row");
    if (strip && ev.pointerType === "mouse") {
      pillDrag = { el: strip, startX: ev.clientX, startScroll: strip.scrollLeft, moved: false };
    }
  });

  document.addEventListener("pointermove", (ev) => {
    if (!pillDrag) return;
    const dx = ev.clientX - pillDrag.startX;
    if (!pillDrag.moved && Math.abs(dx) > 5) {
      pillDrag.moved = true;
      pillDrag.el.classList.add("is-dragging");
    }
    if (pillDrag.moved) {
      pillDrag.el.scrollLeft = pillDrag.startScroll - dx;
    }
  });

  const endPillDrag = () => {
    if (!pillDrag) return;
    pillDrag.el.classList.remove("is-dragging");
    if (pillDrag.moved) {
      suppressSwipeClick = true;
      setTimeout(() => { suppressSwipeClick = false; }, 120);
    }
    pillDrag = null;
  };
  document.addEventListener("pointerup", endPillDrag);
  document.addEventListener("pointercancel", endPillDrag);

  // ==================== HOLD-TO-CONTINUE ON SEND BUTTON (Stringers hold-to-confirm-fill) ====================
  let holdSendState = null;
  let suppressHoldSendClick = false;
  const HOLD_SEND_MS = 460;

  function canTriggerHoldContinue() {
    if (state.isStreaming) return null;
    if (state.routeStack.at(-1)?.name !== "play-room") return null;
    const inp = qs("#m-play-input");
    if (inp && inp.value.trim()) return null;
    const card = getCard(state.activeCardId);
    if (!card || card.systemId === "coop" || card.protocol === "lw-work/v1") return null;
    const play = state.host?.snapshots?.[card.id];
    const lastId = (card.runtimeId === "agent-tavern" && play?.messageMutation)
      ? settlementTurnId(play)
      : card.messages?.at(-1)?.id;
    const lastMsg = (card.messages || []).find((m) => m.id === lastId) || card.messages?.at(-1);
    if (!lastMsg || lastMsg.role === "user") return null;
    return { card, msg: lastMsg };
  }

  function cancelMobileHoldSend() {
    if (!holdSendState) return;
    clearTimeout(holdSendState.timer);
    holdSendState.btn.classList.remove("is-hold-charging");
    holdSendState = null;
  }

  document.addEventListener("pointerdown", (ev) => {
    const btn = ev.target.closest?.('.m-island-send-btn[data-action="play-send"]');
    if (!btn || ev.button > 0) return;
    const ctx = canTriggerHoldContinue();
    if (!ctx) return;
    cancelMobileHoldSend();
    btn.classList.remove("is-hold-sealed");
    btn.classList.add("is-hold-charging");
    const timer = setTimeout(() => {
      if (!holdSendState || holdSendState.btn !== btn) return;
      btn.classList.remove("is-hold-charging");
      btn.classList.add("is-hold-sealed");
      holdSendState = null;
      suppressHoldSendClick = true;
      setTimeout(() => { suppressHoldSendClick = false; }, 450);
      try { navigator.vibrate?.(14); } catch {}
      setTimeout(() => btn.classList.remove("is-hold-sealed"), 520);
      const proxy = nativeDocument.createElement("button");
      proxy.type = "button";
      proxy.hidden = true;
      proxy.setAttribute("data-action", "msg-op");
      proxy.setAttribute("data-op", "continue");
      proxy.setAttribute("data-msg-id", ctx.msg.id);
      root.appendChild(proxy);
      proxy.click();
      proxy.remove();
    }, HOLD_SEND_MS);
    holdSendState = { btn, timer, x: ev.clientX, y: ev.clientY };
  });

  document.addEventListener("pointermove", (ev) => {
    if (!holdSendState) return;
    if (Math.hypot(ev.clientX - holdSendState.x, ev.clientY - holdSendState.y) > 16) {
      cancelMobileHoldSend();
    }
  });
  document.addEventListener("pointerup", cancelMobileHoldSend);
  document.addEventListener("pointercancel", cancelMobileHoldSend);

  function cancelSwipeDrag() {
    clearTimeout(longPressTimer);
    longPressTimer = null;
    if (edgeIndicator) {
      edgeIndicator.style.opacity = "0";
      edgeIndicator.style.transform = "translate(-44px, -50%)";
    }
    pageSwipe = null;
    if (swipeDrag) {
      const d = swipeDrag;
      swipeDrag = null;
      if (d.locked) {
        d.item.classList.remove("is-dragging");
        d.front.style.transform = "";
      }
    }
  }

  document.addEventListener("pointerup", finishSwipeDrag);
  document.addEventListener("pointercancel", cancelSwipeDrag);

  document.addEventListener("change", (ev) => {
    const target = ev.target;
    if (!target || !target.matches) return;
    if (target.matches('[data-quick-main-model]') && !hostMode) {
      const val = target.value || "";
      if (val) {
        state.activeModelKey = val;
        if (!hostMode) { showToast(`已切换主力叙事模型：${getActiveModelInfo("play").label}`); render(); }
      }
    } else if (target.matches("[data-at-habits-family]") && !hostMode) {
      state.atModelHabits = { ...(state.atModelHabits || { enabled: true }), familyOverride: target.value || "auto" };
    }
  });
  let disposed = false;
  let initOk = false;
  if (hostMode) {
    host = createMobileHost({ api, state, providerForms, instanceId: bootstrap.instanceId, render, showToast, getCard, pushRoute, renderSheet, getActiveWsSession, getActiveGaSession });
    experience.stage("library", "正在载入作品库…");
    await host.initialize();
    experience.stage("ready", "作品库已就绪", "ready");
    document.addEventListener('change', event => { void host.saveChanged(event.target).catch(error => showToast(error)); });
    initOk = true;
  }
  render();
  if (hostMode && state.host) {
    const boot = api?.getBoot?.();
    const safeModeActive = Boolean(state.host.safeModeActive || boot?.restoreStatus?.safeMode === true);
    const maintenanceActive = Boolean(state.host.maintenanceActive || boot?.maintenance?.active === true);
    state.host.safeModeActive = safeModeActive;
    state.host.maintenanceActive = maintenanceActive;
    state.host.initialLoadReady = Boolean(
      !disposed
      && initOk
      && Array.isArray(state.cards)
      && !safeModeActive
      && !maintenanceActive
    );
  }
  return { state, render, unmount() { disposed = true; disposeAuthorNoticeListener?.(); clearAuthorNoticeBanner(); helpReader.close(); playWorldbook.close(); experience.dispose(); events.abort(); novelWorkshop?.dispose(); externalMigrationPage?.dispose(); host?.dispose(); clearTimeout(state.streamTimer); } };
}

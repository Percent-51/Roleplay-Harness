import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { authorDraftTimelineView } from './author-draft-timeline-view.mjs';
import { createCurrentAuthorFeedback } from './current-author-feedback.mjs';
import { DSH_BLANK_FIELDS, parseExactBinding, parseExactCheckpoint, parseExactAppliedReceipt, isConfirmedColdProjectSnapshot } from './creator-workbench-remote.mjs';
import { runtimeLabel } from './runtime-registry.mjs';
import { currentConfirmationCheckpoint, confirmationReceiptFromState, sameConfirmationBinding } from './dialogue-confirm-recovery.product-0.1-dialogue-confirm-recovery.mjs';
import { OriginalWorkbenchComposer } from './OriginalWorkbenchComposer.tsx';
import { useWorkshopAuthorInputDraft } from './useWorkshopAuthorInputDraft.tsx';
import { workshopAuthorInputKey } from './workshop-author-input-draft.mjs';
import { OriginalWorkbenchDiff, OriginalWorkbenchDiffField } from './OriginalWorkbenchDiff.tsx';
import { OriginalWorkbenchGuideMessage, OriginalWorkbenchResult, OriginalWorkbenchShell } from './OriginalWorkbenchStream.tsx';
import { WorkshopDraftDiagnostics, WorkshopProjectList, type CorruptedDraft } from './WorkshopProjectList.tsx';
import { WorkshopDraftTimeline } from './WorkshopDraftTimeline.tsx';
import { parseStoryCaptureAdaptationResult } from './story-capture-view.mjs';

function cwMakeRequestId(): string {
  const c = (globalThis as any).crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  return `aw-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function cwFormatValue(value: any): string {
  if (value === undefined) return '（空）';
  if (value === null) return 'null';
  if (typeof value === 'string') return value === '' ? '（空文本）' : value;
  try { return JSON.stringify(value, null, 2); } catch { return String(value); }
}

function cwFormatFieldInput(field: any, raw: any): any {
  if (field.type === 'boolean') return raw === true;
  if (field.type === 'number') return raw === undefined || raw === null ? '' : String(raw);
  if (field.type === 'string') return typeof raw === 'string' ? raw : '';
  if (field.type === 'array' || field.type === 'object') {
    return raw === undefined ? '' : (typeof raw === 'string' ? raw : JSON.stringify(raw, null, 2));
  }
  return null;
}

function cwCandidateFieldValue(state: any, field: any): any {
  const candidate = state?.candidate && typeof state.candidate === 'object' ? state.candidate : {};
  return Object.hasOwn(candidate, field.fieldId) ? candidate[field.fieldId] : field.currentValue;
}

function cwHasCandidateFieldValue(state: any, field: any): boolean {
  const value = cwCandidateFieldValue(state, field);
  if (field.type === 'null') return value === null;
  if (field.type === 'array') return Array.isArray(value);
  if (field.type === 'object') return Boolean(value && typeof value === 'object' && !Array.isArray(value));
  if (field.type === 'number') return Number.isFinite(value);
  return value !== undefined && typeof value === field.type;
}

function cwKnownAuthorRecoveryMessage(guide: any, proposal: any, unresolved: boolean): string | null {
  if (!guide?.blocked || unresolved || ['confirmed', 'closed'].includes(guide.phase)) return null;
  if (proposal) return '本次制作失败，原草稿已保留；可手工修订、确认或拒绝提案。不会再次请求模型。';
  if (guide.drafted === false && guide.acceptedDraft == null)
    return guide.question
      ? '本次未生成草稿。当前输入和原问题仍保留，可以关闭工作台。'
      : '本次未生成草稿。你的想法仍在输入框中，可以关闭工作台。';
  return '当前没有待确认提案。先前草稿记录仍保留，可以关闭工作台。';
}

function cwExtractCandidateValues(state: any): Record<string, any> {
  const out: Record<string, any> = {};
  const registry = Array.isArray(state?.registry) ? state.registry : [];
  for (const field of registry) {
    out[field.fieldId] = cwFormatFieldInput(field, cwCandidateFieldValue(state, field));
  }
  return out;
}

function cwMergeProposalValues(registry: any[], baseValues: Record<string, any>, proposal: any): Record<string, any> {
  if (!proposal || typeof proposal !== 'object') return baseValues;
  const byId = new Map<string, any>((Array.isArray(registry) ? registry : []).map((f: any) => [f.fieldId, f]));
  const next: Record<string, any> = { ...baseValues };
  if (Array.isArray(proposal.differences)) {
    for (const diff of proposal.differences) {
      const field = byId.get(diff?.fieldId);
      if (field && Object.hasOwn(diff, 'after')) next[field.fieldId] = cwFormatFieldInput(field, diff.after);
    }
  }
  if (Array.isArray(proposal.changes)) {
    for (const row of proposal.changes) {
      const field = byId.get(row?.fieldId);
      if (field && Object.hasOwn(row, 'value')) next[field.fieldId] = cwFormatFieldInput(field, row.value);
    }
  }
  return next;
}

function cwProposalFieldIds(proposal: any, editableIds: string[]): string[] {
  if (!proposal || typeof proposal !== 'object') return [];
  const raw: string[] = [];
  if (Array.isArray(proposal.targetSelection)) raw.push(...proposal.targetSelection);
  if (Array.isArray(proposal.changes)) raw.push(...proposal.changes.map((r: any) => r?.fieldId));
  if (Array.isArray(proposal.differences)) raw.push(...proposal.differences.map((d: any) => d?.fieldId));
  return [...new Set(raw.filter(id => typeof id === 'string' && editableIds.includes(id)))];
}

function cwFieldLabel(fieldId: string): { label: string; hint?: string } {
  const found = DSH_BLANK_FIELDS.find(row => row.fieldId === fieldId);
  if (found) return { label: found.label, hint: found.hint };
  if (fieldId === 'first_mes') return { label: '开场正文（first_mes）' };
  return { label: fieldId };
}

function cwUnwrapProposal(value: any): any | null {
  if (!value || typeof value !== 'object') return null;
  if (value.proposal && typeof value.proposal === 'object' && value.proposal.binding) return value.proposal;
  if (value.binding && typeof value.binding === 'object') return value;
  return null;
}

function cwUnwrapState(value: any): any | null {
  if (!value || typeof value !== 'object') return null;
  if (value.state && typeof value.state === 'object' && value.state.checkpoint) return value.state;
  if (value.checkpoint && Array.isArray(value.registry)) return value;
  return null;
}

function cwTriggerBlobDownload(bytes: Uint8Array, contentType: string, filename: string): boolean {
  try {
    const blob = new Blob([bytes], { type: contentType || 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.rel = 'noopener';
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  } catch {
    return false;
  }
}

const cwSessionCache = new WeakMap<object, Map<string, any>>();
type GuideState = { cancellation?: { turn: string; status: string } | null; lastFailure?: { code: string; message: string; unknown: boolean } | null; phase?: string; sequence?: number; blocked?: boolean; conversation?: { role: 'user' | 'assistant'; kind: string; text: string }[]; brief: string | null; question: { id: string; text: string } | null; answer: string | null; drafted: boolean; busy: boolean; recovered?: boolean; persistedAuthorInputs?: { text: string; mode: string }[] };
type ProjectMeta = { projectId: string; title?: string; checkpoint?: any; isBlank?: boolean; sourceWorkId?: string; sourceSessionId?: string; openingGuide?: boolean; openingDialogue?: boolean; publication?: 'native-lore'; readOnly?: boolean };

function cwReadCache(service: any, runtimeId: string): any | null {
  if (!service || typeof service !== 'object' || !runtimeId) return null;
  return cwSessionCache.get(service)?.get(runtimeId) ?? null;
}

function cwWriteCache(service: any, runtimeId: string, snapshot: any | null): void {
  if (!service || typeof service !== 'object' || !runtimeId) return;
  let byRuntime = cwSessionCache.get(service);
  if (!snapshot) {
    byRuntime?.delete(runtimeId);
    return;
  }
  if (!byRuntime) {
    byRuntime = new Map();
    cwSessionCache.set(service, byRuntime);
  }
  byRuntime.set(runtimeId, snapshot);
}

export function WorkshopAssistant({
  runtimeId,
  chosenWork,
  origin,
  livePlay,
  visible,
  service,
  draftStorage,
  capturedProject,
  canNativeEdit,
  busy: shellBusy,
  onSwitchToNativeEdit,
  onReturnOrigin,
  onStartTrialPlay,
  renderFields,
  showFields = false,
  onAgentDraftPort,
}: any) {
  const supported = Boolean(service && typeof service.supportsRuntime === 'function' && service.supportsRuntime(runtimeId));
  const caps = service?.capabilities ?? { locateWork: false, modelProposal: false, createBlankWork: false, publication: false };
  const nativeLoreReady = service?.kind === 'http' && caps.nativeLore?.includes(runtimeId) && typeof service.publishNativeLore === 'function';
  const nativeOriginReady = Boolean(origin && origin.runtimeId === runtimeId && origin.workId === chosenWork?.workId
    && origin.sessionId && livePlay?.readiness === 'ready' && livePlay.runtimeId === origin.runtimeId
    && livePlay.workId === origin.workId && livePlay.sessionId === origin.sessionId);
  const modelProposal = caps.modelProposal && !nativeLoreReady;
  const dialogueReady = runtimeId === 'dsh-tavern' && caps.openingDialogue === true && service?.kind === 'http';
  const draftResumeReady = dialogueReady && caps.unconfirmedDialogueResume === true && typeof service?.openUnconfirmedDialogue === 'function';
  const authorCancelReady = dialogueReady && caps.authorCancel === true
    && typeof service?.pendingAuthorCancellation === 'function' && typeof service?.cancelAuthorDialogue === 'function'
    && typeof service?.readAuthorCancellation === 'function';
  const guideReady = runtimeId === 'dsh-tavern' && (caps.openingGuide === true || dialogueReady) && service?.kind === 'http';
  const capturedAdaptation = capturedProject?.service === service ? parseStoryCaptureAdaptationResult(capturedProject.result ?? {
    kind: 'proposal', projectId: capturedProject.projectId, proposal: { binding: capturedProject.binding },
  }) : null;
  const capturedQuestion = capturedAdaptation?.kind === 'question';
  const diagnosisReady = runtimeId === 'dsh-tavern' && caps.openingDiagnosis === true && service?.kind === 'http';
  const draftDiagnosticsReady = runtimeId === 'dsh-tavern' && service?.kind === 'http' && caps.draftListDiagnostics === true;
  const initialCache = supported ? cwReadCache(service, runtimeId) : null;
  const draftTimelineReady = runtimeId === 'dsh-tavern' && caps.draftTimeline === true
    && typeof service?.readDraftTimeline === 'function';
  const [timelineResult, setTimelineResult] = useState<any>(null);
  const [timelineFailure, setTimelineFailure] = useState<any>(null);
  const [draftResumeInput, setDraftResumeInput] = useState(false);
  const timelineView = useRef<object | null>(null);

  const [operationBusy, setBusy] = useState(false);
  const [error, setError] = useState<any>(null);
  const [notice, setNotice] = useState(() => initialCache?.notice ?? '');
  const [projects, setProjects] = useState<any[] | null>(() => initialCache?.projects ?? null);
  const [corruptedDrafts, setCorruptedDrafts] = useState<CorruptedDraft[]>(() => draftDiagnosticsReady ? initialCache?.corruptedDrafts ?? [] : []);
  const [appliedRead, setAppliedRead] = useState<any>(null);
  const appliedReadView = useRef<object | null>(null);
  useLayoutEffect(() => {
    appliedReadView.current = visible ? {} : null;
    setAppliedRead(null);
    return () => { appliedReadView.current = null; };
  }, [service, runtimeId, visible, projects]);
  const [pendingColdProject, setPendingColdProject] = useState<any>(() => initialCache?.pendingColdProject ?? null);
  const [projectMeta, setProjectMeta] = useState<ProjectMeta | null>(() => initialCache?.projectMeta ?? null);
  const [wbState, setWbState] = useState<any>(() => initialCache?.wbState ?? null);
  const closeProjectId = pendingColdProject?.projectId ?? wbState?.projectId ?? projectMeta?.projectId ?? null;
  const closeAttempt = service?.kind === 'http' ? service.pendingAuthorClose?.(closeProjectId) : null;
  const currentAuthorReady = runtimeId === 'dsh-tavern' && caps.currentAuthorStop === true
    && typeof service?.pendingCurrentAuthor === 'function' && typeof service?.stopCurrentAuthor === 'function'
    && typeof service?.readCurrentAuthor === 'function';
  const pendingCurrentAuthor = currentAuthorReady ? service.pendingCurrentAuthor(closeProjectId) : null;
  const [, redrawCurrentAuthor] = useState(0);
  const currentObservation = useRef<object | null>(null);
  const [currentAuthorFeedback] = useState(createCurrentAuthorFeedback);
  const busy = operationBusy || Boolean(closeAttempt) || Boolean(pendingCurrentAuthor);
  const closeView = useRef<object | null>(null);
  useLayoutEffect(() => { closeView.current = {}; return () => { closeView.current = null; }; }, [service, runtimeId, closeProjectId]);
  const [guideInfo, setGuideInfo] = useState<{ projectId: string; state: GuideState } | null>(() => initialCache?.guideInfo ?? null);
  const [diagnosis, setDiagnosis] = useState<{ finding: string; evidence: string; binding: any } | null>(() => initialCache?.diagnosis ?? null);
  const [diagnoseProject, setDiagnoseProject] = useState<string | null>(null);
  const [diagnosisDraft, setDiagnosisDraft] = useState('');
  const [resultRevision, setResultRevision] = useState(0);
  const [revealGuide, setRevealGuide] = useState(false);
  const [mode, setMode] = useState<'model' | 'author' | 'preserve'>(() => initialCache?.mode ?? (modelProposal ? 'model' : 'author'));
  const inputProjectId = wbState?.projectId ?? projectMeta?.projectId ?? null;
  const inputIdentity = { runtimeId, projectId: inputProjectId, mode,
    checkpoint: wbState?.checkpoint ?? projectMeta?.checkpoint,
    guided: Boolean(projectMeta?.openingGuide && projectMeta.projectId === inputProjectId),
    guide: guideInfo?.projectId === inputProjectId ? guideInfo.state : null,
    readOnly: projectMeta?.projectId === inputProjectId && projectMeta?.readOnly === true };
  // A new resume input uses the original scoped draft storage but never overwrites
  // the failed turn's unsent input at its guide/question key.
  const resumeInputIdentity = draftResumeInput ? { ...inputIdentity, mode: 'model', guided: false } : inputIdentity;
  // Only this automatic field edit keeps the current unsent input at its original mode key.
  const [fieldInputSource, setFieldInputSource] = useState<any>(null);
  const keepFieldInputSource = Boolean(mode === 'author' && fieldInputSource
    && fieldInputSource.service === service && fieldInputSource.storage === draftStorage
    && fieldInputSource.targetKey === workshopAuthorInputKey(inputIdentity));
  useLayoutEffect(() => {
    if (fieldInputSource && !keepFieldInputSource) setFieldInputSource(null);
  }, [fieldInputSource, keepFieldInputSource]);
  const [authorInput, setAuthorInput, authorInputError, authorInputRestored, authorInputScoped, resetAuthorInputView] = useWorkshopAuthorInputDraft({
    storage: draftStorage, service, initial: initialCache?.authorInput ?? '', ...resumeInputIdentity,
    mode: draftResumeInput ? 'model' : keepFieldInputSource ? fieldInputSource.mode : mode,
  });
  const [selectedFields, setSelectedFields] = useState<string[]>(() => initialCache?.selectedFields ?? []);
  const [values, setValues] = useState<Record<string, any>>(() => initialCache?.values ?? {});
  const [dirty, setDirty] = useState(() => initialCache?.dirty ?? false);
  const [rejectReason, setRejectReason] = useState('');
  const [receipt, setReceipt] = useState<{ status: 'committed' | 'unknown'; kind?: 'attempt'; binding?: any; confirmationId?: string; checkpoint?: any } | null>(() => initialCache?.receipt ?? null);
  const [writeLocked, setWriteLocked] = useState(() => initialCache?.writeLocked ?? false);
  const [appliedCopy, setAppliedCopy] = useState<{ projectId: string; candidateSha256?: string; workId: string; revision?: string; title?: string } | null>(() => initialCache?.appliedCopy ?? null);
  const [applyDispatchedProject, setApplyDispatchedProject] = useState<string | null>(() => initialCache?.applyDispatchedProject ?? null);
  const [downloadReceipt, setDownloadReceipt] = useState<{ filename: string; size: number } | null>(() => initialCache?.downloadReceipt ?? null);
  const [previewTarget, setPreviewTarget] = useState<{ projectId: string; candidateSha256: string; runtimeId: string; workId: string; sessionId: string; intent: 'resume'; title?: string } | null>(() => initialCache?.previewTarget ?? null);
  const [previewLockedKey, setPreviewLockedKey] = useState<string | null>(() => initialCache?.previewLockedKey ?? null);
  const [activeKey, setActiveKey] = useState<{ service: any; runtimeId: string }>({ service, runtimeId });
  const applyResultView = useRef<object | null>(null);
  const applyResultAttempt = useRef<any>(null);
  const recoveryView = useRef<{ service: any; key: string; checking: boolean } | null>(null);
  const nativeReceiptView = useRef<object | null>(null);
  const opInFlight = useRef(false);
  const guideView = useRef<object | null>(null);
  const diagnosisView = useRef<object | null>(null);
  useLayoutEffect(() => {
    guideView.current = {};
    return () => { guideView.current = null; };
  }, [service, runtimeId]);
  useLayoutEffect(() => {
    diagnosisView.current = {};
    return () => { diagnosisView.current = null; };
  }, [service, runtimeId, origin?.runtimeId, origin?.workId, origin?.sessionId, chosenWork?.workId]);

  useEffect(() => {
    if (activeKey.service === service && activeKey.runtimeId === runtimeId) return;
    setActiveKey({ service, runtimeId });
    const cached = supported ? cwReadCache(service, runtimeId) : null;
    setError(null);
    setNotice(cached?.notice ?? '');
    setProjects(cached?.projects ?? null);
    setCorruptedDrafts(draftDiagnosticsReady ? cached?.corruptedDrafts ?? [] : []);
    setPendingColdProject(cached?.pendingColdProject ?? null);
    setProjectMeta(cached?.projectMeta ?? null);
    setWbState(cached?.wbState ?? null);
    setGuideInfo(cached?.guideInfo ?? null);
    setDiagnosis(cached?.diagnosis ?? null);
    setDiagnoseProject(null);
    setDiagnosisDraft('');
    setMode(cached?.mode ?? (modelProposal ? 'model' : 'author'));
    if (!draftStorage || !authorInputScoped) setAuthorInput(cached?.authorInput ?? '');
    setSelectedFields(cached?.selectedFields ?? []);
    setValues(cached?.values ?? {});
    setDirty(cached?.dirty ?? false);
    setRejectReason('');
    setReceipt(cached?.receipt ?? null);
    setWriteLocked(cached?.writeLocked ?? false);
    setAppliedCopy(cached?.appliedCopy ?? null);
    setApplyDispatchedProject(cached?.applyDispatchedProject ?? null);
    setDownloadReceipt(cached?.downloadReceipt ?? null);
    setPreviewTarget(cached?.previewTarget ?? null);
    setPreviewLockedKey(cached?.previewLockedKey ?? null);
  }, [service, runtimeId, supported, modelProposal, draftDiagnosticsReady, activeKey]);

  useEffect(() => {
    if (!modelProposal && mode === 'model') setMode('author');
  }, [modelProposal, mode]);

  useEffect(() => {
    if (!supported || activeKey.service !== service || activeKey.runtimeId !== runtimeId) return;
    cwWriteCache(service, runtimeId, {
      notice, projects, corruptedDrafts, pendingColdProject, projectMeta, wbState, guideInfo, diagnosis, mode, authorInput, selectedFields, values, dirty,
      receipt, writeLocked, appliedCopy, applyDispatchedProject, downloadReceipt, previewTarget, previewLockedKey,
    });
  }, [
    supported, service, runtimeId, activeKey, notice, projects, corruptedDrafts, pendingColdProject, projectMeta, wbState, guideInfo, diagnosis, mode,
    authorInput, selectedFields, values, dirty, receipt, writeLocked, appliedCopy,
    applyDispatchedProject, downloadReceipt, previewTarget, previewLockedKey,
  ]);

  const applyWorkbenchState = (nextState: any, meta?: ProjectMeta, preserveDraft = false) => {
    const prevProjectId = wbState?.projectId ?? projectMeta?.projectId ?? null;
    const nextProjectId = nextState?.projectId ?? meta?.projectId ?? null;
    const isNewProject = Boolean(nextProjectId && nextProjectId !== prevProjectId);
    const isBlank = meta?.isBlank ?? (isNewProject ? false : Boolean(projectMeta?.isBlank));
    const sourceWorkId = meta && Object.hasOwn(meta, 'sourceWorkId')
      ? meta.sourceWorkId : (isNewProject ? undefined : projectMeta?.sourceWorkId);
    setWbState(nextState);
    if (meta) setProjectMeta({ projectId: meta.projectId, title: meta.title, checkpoint: nextState?.checkpoint, isBlank,
      ...(meta.openingGuide ? { openingGuide: true } : {}), ...(meta.openingDialogue ? { openingDialogue: true } : {}), ...(sourceWorkId ? { sourceWorkId } : {}),
      ...(meta.publication ? { publication: meta.publication } : {}),
      ...(meta.readOnly === true ? { readOnly: true } : {}),
      ...(meta.sourceSessionId ? { sourceSessionId: meta.sourceSessionId } : {}) });
    if (preserveDraft && !isNewProject) return;
    const registry = Array.isArray(nextState?.registry) ? nextState.registry : [];
    const editableIds = registry
      .filter((f: any) => f.consumer?.status === 'verified' && Array.isArray(f.operations) && f.operations.includes('set-value'))
      .map((f: any) => f.fieldId);
    const proposalIds = cwProposalFieldIds(nextState?.proposal, editableIds);
    setSelectedFields(prev => {
      if (proposalIds.length > 0) return proposalIds;
      if (!isNewProject) {
        const kept = prev.filter(id => editableIds.includes(id));
        if (kept.length > 0) return kept;
      }
      if (isBlank) return editableIds.slice(0, 6);
      if (editableIds.includes('first_mes')) return ['first_mes'];
      return editableIds.slice(0, 6);
    });
    const baseValues = cwExtractCandidateValues(nextState);
    setValues(nextState?.proposal ? cwMergeProposalValues(registry, baseValues, nextState.proposal) : baseValues);
    setDirty(false);
  };

  useEffect(() => {
    if (!pendingCurrentAuthor || !visible) return;
    const timer = setInterval(() => { void handleCurrentAuthorObservation(false); }, 500);
    return () => clearInterval(timer);
  }, [pendingCurrentAuthor?.request, visible, service, closeProjectId]);

  const runOp = async (fn: () => Promise<void>, clearError = true, allowClose = false) => {
    if (opInFlight.current || shellBusy || pendingCurrentAuthor || closeAttempt && !allowClose) return;
    opInFlight.current = true;
    setBusy(true);
    if (clearError) setError(null);
    try { await fn(); } finally { opInFlight.current = false; setBusy(false); }
  };

  const currentProjectId = wbState?.projectId ?? projectMeta?.projectId ?? null;
  const currentCheckpoint = wbState?.checkpoint ?? projectMeta?.checkpoint ?? null;
  const timelineScope = JSON.stringify([visible, runtimeId, currentProjectId, currentCheckpoint]);
  useLayoutEffect(() => {
    timelineView.current = visible && draftTimelineReady && currentProjectId ? {} : null;
    setTimelineResult(null); setTimelineFailure(null); setDraftResumeInput(false);
    return () => { timelineView.current = null; };
  }, [service, timelineScope, draftTimelineReady]);
  const confirmationView = useRef<object | null>(null);
  useLayoutEffect(() => {
    confirmationView.current = visible ? {} : null;
    return () => { confirmationView.current = null; };
  }, [service, runtimeId, currentProjectId, visible]);
  const readOnly = projectMeta?.projectId === currentProjectId && projectMeta?.readOnly === true;
  const registry: any[] = Array.isArray(wbState?.registry) ? wbState.registry : [];
  const proposal = wbState?.proposal ?? null;
  const editingLocatedDshSource = runtimeId === 'dsh-tavern' && Boolean(projectMeta?.sourceWorkId)
    && !projectMeta?.isBlank && proposal === null && mode === 'author';
  const needsOriginalValue = (field: any) => editingLocatedDshSource && !cwHasCandidateFieldValue(wbState, field);
  const selectedOriginalValueMissing = registry.some(field => selectedFields.includes(field.fieldId) && needsOriginalValue(field));
  const isGuidedProject = Boolean(projectMeta?.openingGuide && projectMeta.projectId === currentProjectId);
  const currentGuide = isGuidedProject && guideInfo?.projectId === currentProjectId ? guideInfo?.state : null;
  const isDialogueProject = Boolean(isGuidedProject && projectMeta?.openingDialogue);
  const dialogueView = useRef<object | null>(null);
  const authorObservation = useRef<object | null>(null);
  const [authorObservationBusy, setAuthorObservationBusy] = useState(false);
  useLayoutEffect(() => {
    dialogueView.current = {};
    authorObservation.current = null; setAuthorObservationBusy(false);
    return () => { dialogueView.current = null; authorObservation.current = null; };
  }, [service, runtimeId, currentProjectId, isDialogueProject]);
  const pendingAuthor = authorCancelReady && isDialogueProject && !readOnly
    ? service.pendingAuthorCancellation(currentProjectId) : null;
  const guideLocked = isDialogueProject ? service?.hasLockedAuthorDialogue?.(currentProjectId)
    : isGuidedProject && service?.hasLockedOpeningGuide?.(currentProjectId, currentGuide?.question?.id ?? null);
  const guideUnresolved = isDialogueProject && typeof service?.hasUnresolvedAuthorMutation === 'function'
    ? service.hasUnresolvedAuthorMutation(currentProjectId) : guideLocked;
  const knownDialogueRecoveryMessage = isDialogueProject
    ? cwKnownAuthorRecoveryMessage(currentGuide, proposal, guideUnresolved) : null;
  const exactDiagnosisOrigin = Boolean(diagnosisReady && wbState && projectMeta?.projectId === currentProjectId && origin?.runtimeId === runtimeId
    && origin.workId === chosenWork?.workId && origin.workId === projectMeta?.sourceWorkId
    && origin.sessionId && origin.sessionId === projectMeta?.sourceSessionId);
  const shownDiagnosis = exactDiagnosisOrigin && proposal && diagnosis?.binding.projectId === currentProjectId
    && diagnosis?.binding.digest === proposal.binding?.digest ? diagnosis : null;
  const diagnosisDispatch = exactDiagnosisOrigin ? service.openingDiagnosisDispatch(currentProjectId) : null;
  const confirmedCheckpoint = runtimeId === 'dsh-tavern'
    ? currentConfirmationCheckpoint(wbState, receipt?.binding ?? null)
    : receipt?.status === 'committed' ? (receipt.checkpoint ?? currentCheckpoint) : null;
  const nativeProjectCurrent = Boolean(nativeLoreReady && nativeOriginReady && projectMeta?.publication === 'native-lore'
    && projectMeta.projectId === currentProjectId && projectMeta.sourceWorkId === origin.workId
    && projectMeta.sourceSessionId === origin.sessionId);
  const loreOrigin = nativeProjectCurrent && runtimeId === 'rph' && livePlay.branchId
    ? { ...origin, branchId: livePlay.branchId } : origin;
  const loreInput = { projectId: currentProjectId, checkpoint: confirmedCheckpoint, origin: loreOrigin };
  const nativePublication = nativeProjectCurrent ? service.getNativeLorePublication(loreInput) : null;
  const isConfirmedCurrent = Boolean(
    confirmedCheckpoint && currentCheckpoint
    && confirmedCheckpoint.projectId === currentCheckpoint.projectId
    && confirmedCheckpoint.sequence === currentCheckpoint.sequence
    && confirmedCheckpoint.version === currentCheckpoint.version
    && confirmedCheckpoint.candidateSha256 === currentCheckpoint.candidateSha256
    && (runtimeId !== 'dsh-tavern' && !nativeLoreReady || confirmedCheckpoint.headSha256 === currentCheckpoint.headSha256)
  );
  const canReadNativeLore = visible && nativeProjectCurrent && isConfirmedCurrent && nativePublication?.status === 'locked'
    && service.canReadNativeLorePublication?.(loreInput);
  const loreViewKey = canReadNativeLore ? JSON.stringify([confirmedCheckpoint, runtimeId, origin.workId, origin.sessionId, loreOrigin.branchId]) : null;
  useLayoutEffect(() => {
    if (!loreViewKey) return;
    nativeReceiptView.current = {};
    return () => { nativeReceiptView.current = null; };
  }, [service, loreViewKey]);
  const alreadyDispatched = Boolean(
    currentProjectId && (applyDispatchedProject === currentProjectId || service?.hasDispatchedApply?.(currentProjectId))
  );
  const appliedForCurrent = Boolean(
    appliedCopy && currentProjectId && appliedCopy.projectId === currentProjectId
    && (!appliedCopy.candidateSha256 || appliedCopy.candidateSha256 === confirmedCheckpoint?.candidateSha256)
  );
  const applyResultIdentity = JSON.stringify([visible, runtimeId, currentProjectId, confirmedCheckpoint, currentCheckpoint,
    origin?.runtimeId ?? null, origin?.workId ?? null, origin?.sessionId ?? null, projectMeta?.sourceWorkId ?? null, projectMeta?.sourceSessionId ?? null]);
  useLayoutEffect(() => {
    applyResultView.current = visible ? {} : null;
    applyResultAttempt.current = null;
    return () => { applyResultView.current = null; applyResultAttempt.current = null; };
  }, [service, applyResultIdentity]);
  const canReadApplyResult = Boolean(visible && isConfirmedCurrent && !appliedForCurrent && alreadyDispatched
    && confirmedCheckpoint.headSha256 === currentCheckpoint?.headSha256
    && applyResultAttempt.current?.view === applyResultView.current && applyResultView.current
    && typeof service.getApplyResultAttempt === 'function'
    && service.getApplyResultAttempt(applyResultAttempt.current.input));
  const previewKey = currentProjectId && confirmedCheckpoint?.candidateSha256
    ? `${currentProjectId}:${confirmedCheckpoint.candidateSha256}`
    : null;
  const previewRecoveryOrigin = projectMeta?.isBlank ? null : origin;
  // This lease owns preview-result consumption, not service completion or normal busy feedback.
  const previewLease = useRef<object | null>(null);
  const previewLeaseIdentity = JSON.stringify([runtimeId, currentProjectId, confirmedCheckpoint, currentCheckpoint,
    appliedCopy?.projectId ?? null, appliedCopy?.candidateSha256 ?? null, appliedCopy?.workId ?? null,
    origin?.runtimeId ?? null, origin?.workId ?? null, origin?.sessionId ?? null, readOnly]);
  const previewLeaseEligible = visible && supported && activeKey.service === service && activeKey.runtimeId === runtimeId;
  useLayoutEffect(() => {
    previewLease.current = previewLeaseEligible ? {} : null;
    return () => { previewLease.current = null; };
  }, [service, previewLeaseIdentity, previewLeaseEligible]);
  const recoveryInput = { projectId: currentProjectId, checkpoint: confirmedCheckpoint, expectedWorkId: appliedCopy?.workId, origin: previewRecoveryOrigin };
  const recoveryEligible = supported && activeKey.service === service && activeKey.runtimeId === runtimeId
    && runtimeId === 'dsh-tavern' && (projectMeta?.isBlank || origin?.runtimeId === runtimeId)
    && caps.recoverPreview === true && isConfirmedCurrent && confirmedCheckpoint && appliedForCurrent
    && confirmedCheckpoint.headSha256 === currentCheckpoint.headSha256;
  const recoveryViewKey = recoveryEligible ? JSON.stringify([currentProjectId, confirmedCheckpoint.sequence, confirmedCheckpoint.version,
    confirmedCheckpoint.headSha256, confirmedCheckpoint.candidateSha256, appliedCopy?.workId, previewRecoveryOrigin?.workId ?? null, previewRecoveryOrigin?.sessionId ?? null]) : null;
  useLayoutEffect(() => {
    if (!recoveryViewKey) return;
    recoveryView.current = { service, key: recoveryViewKey, checking: false };
    return () => { recoveryView.current = null; };
  }, [service, recoveryViewKey]);
  const recoveredPreview = recoveryEligible ? service.getRecoveredPreview?.(recoveryInput) : null;
  const serviceCachedPreview = currentProjectId && confirmedCheckpoint
    ? (service?.getCachedPreview?.(currentProjectId, confirmedCheckpoint) ?? null)
    : null;
  const cachedPreviewForCurrent = (
    previewTarget
    && currentProjectId
    && confirmedCheckpoint?.candidateSha256
    && previewTarget.projectId === currentProjectId
    && previewTarget.candidateSha256 === confirmedCheckpoint.candidateSha256
  ) ? previewTarget : (serviceCachedPreview ?? recoveredPreview);
  const previewLockedForCurrent = !cachedPreviewForCurrent && Boolean(
    previewKey && (previewLockedKey === previewKey || service?.hasDispatchedPreview?.(currentProjectId, confirmedCheckpoint))
  );
  const canRecoverCurrent = recoveryEligible && previewLockedForCurrent && service.canRecoverPreview?.(recoveryInput);

  // The conversation tools use this exact workbench's pending fields. They never
  // confirm/apply an original card, and retain the original author owner gates.
  const agentDraftOwner = useRef<any>(null);
  const agentDraftCallbacks = useRef<any>(null);
  agentDraftOwner.current = { wbState, values, dirty, readOnly, busy, shellBusy, writeLocked, guideUnresolved,
    pendingColdProject, projectMeta, currentProjectId, currentCheckpoint, timelineResult };
  const agentDraftPort = useMemo(() => {
    let attached = false;
    const gate = () => {
      const current = agentDraftOwner.current;
      if (!attached || current.readOnly || current.busy || current.shellBusy || current.writeLocked || current.guideUnresolved || current.pendingColdProject)
        throw Object.assign(new Error('原作者项目尚未就绪或仍在核对结果'), { code: 'AGENT_DRAFT_BUSY' });
      return current;
    };
    const validate = (input: any, state = agentDraftOwner.current.wbState) => {
      const fields = state?.registry ?? DSH_BLANK_FIELDS.map(row => ({ ...row, type: 'string', consumer: { status: 'verified' }, operations: ['set-value'] }));
      for (const change of input.changes) {
        const field = fields.find((row: any) => row.fieldId === change.id);
        if (!field || field.consumer?.status !== 'verified' || !field.operations?.includes('set-value') || change.delete || typeof change.value !== field.type)
          throw Object.assign(new Error(`原作者字段 ${change.id} 不支持此修改`), { code: 'CREATOR_INPUT_INVALID' });
      }
    };
    const write = (input: any, current = gate()) => {
      if (!current.wbState) throw Object.assign(new Error('请先从原入口打开或新建作者项目'), { code: 'CREATOR_PROJECT_NOT_OPEN' });
      validate(input, current.wbState);
      setValues((previous: any) => ({ ...previous, ...Object.fromEntries(input.changes.map((row: any) => [row.id, row.value])) }));
      setSelectedFields((previous: string[]) => [...new Set([...previous, ...input.changes.map((row: any) => row.id)])]);
      setMode('author'); setDirty(true); setNotice(`Agent 已修改工作草稿：${input.summary}。请核对 Diff，再用原提案/确认入口提交。`);
      return { draftOnly: true, projectId: current.wbState.projectId };
    };
    return {
      attach(value: boolean) { attached = value; }, isCurrent: () => attached,
      readCard() { const current = gate(); return { fields: current.wbState ? { ...cwExtractCandidateValues(current.wbState), ...current.values } : {},
        projectId: current.currentProjectId, checkpoint: current.currentCheckpoint, draftOnly: true }; },
      validateChanges(input: any) { gate(); validate(input); },
      applyChanges: write,
      async createDraft(input: any) {
        const current = gate();
        if (current.wbState || current.projectMeta) throw Object.assign(new Error('请先明确关闭当前项目，才可新建草稿'), { code: 'CREATOR_PROJECT_BUSY' });
        if (!caps.createBlankWork || typeof service.createBlankWork !== 'function') throw Object.assign(new Error('原新作草稿能力尚未连接'), { code: 'CREATOR_CAPABILITY_UNAVAILABLE' });
        validate(input);
        if (opInFlight.current) throw Object.assign(new Error('作者操作进行中'), { code: 'CREATOR_PROJECT_BUSY' });
        opInFlight.current = true; setBusy(true);
        try {
          const result = await service.createBlankWork({ runtimeId });
          if (!result.ok) throw result.error;
          let state = cwUnwrapState(result.value);
          if (!state) {
            const entered = await service.enterAuthorWorkbench({ projectId: result.value.projectId, checkpoint: result.value.checkpoint });
            if (!entered.ok) throw entered.error;
            state = cwUnwrapState(entered.value);
          }
          if (!state) throw Object.assign(new Error('原新作项目没有返回完整草稿'), { code: 'CREATOR_RESULT_INVALID' });
          if (!attached) throw Object.assign(new Error('新作项目已建立，请回原工坊核对；不自动再建'), { code: 'CREATOR_PROJECT_NOT_OPEN' });
          validate(input, state);
          applyWorkbenchState(state, { projectId: state.projectId, isBlank: true, title: 'Agent 新作草稿' });
          return write(input, { wbState: state });
        } finally { opInFlight.current = false; setBusy(false); }
      },
      async readHistory() {
        const current = gate();
        if (!draftTimelineReady || !current.currentProjectId) throw Object.assign(new Error('原作者时间线尚未连接'), { code: 'CREATOR_CAPABILITY_UNAVAILABLE' });
        const result = await service.readDraftTimeline({ projectId: current.currentProjectId });
        if (!result.ok) throw result.error;
        setTimelineResult(result.value);
        return authorDraftTimelineView(result.value.timeline ?? result.value).entries.map((row: any) => ({ id: row.id, label: row.label }));
      },
      async rollbackDraft(id: string) {
        gate(); const outcome = await agentDraftCallbacks.current.rollback({ entryId: id, authorInput: '从对话工坊恢复此版本，保留旧版本。' });
        if (!outcome.ok) throw outcome.error;
        return outcome.value;
      },
    };
  }, [service, runtimeId, chosenWork?.workId, draftTimelineReady, caps.createBlankWork]);
  useLayoutEffect(() => {
    if (!supported || runtimeId !== 'dsh-tavern') return;
    agentDraftPort.attach(true); onAgentDraftPort?.(agentDraftPort);
    return () => { agentDraftPort.attach(false); onAgentDraftPort?.(null); };
  }, [agentDraftPort, supported, onAgentDraftPort, runtimeId]);

  if (!supported) {
    return (
      <OriginalWorkbenchShell state="unavailable" composer={<OriginalWorkbenchComposer disabled
        placeholder="此运行系统的制作助手未连接" context={chosenWork && `当前卡：${chosenWork.title}`} />}>
        <div className="od-ws-assistant-head">
          <div>
            <h2>制作助手</h2>
            <p className="od-ws-boundary-note">游戏外制作工作台 · 不向当前游戏发送聊天消息</p>
          </div>
          <span className="od-ws-cap-pill is-unmounted">后端待装配</span>
        </div>
        <div className="od-ws-unavailable-card" role="status">
          <strong>{runtimeLabel(runtimeId)} 的制作助手未连接</strong>
          <p>此处暂不能预览、确认或试玩独立副本。</p>
          {chosenWork && (
            <p className="od-ws-target-meta">
              已精准定位当前作品：<strong>{chosenWork.title}</strong>（<code>{runtimeId}</code> · <code>{chosenWork.workId}</code>）
            </p>
          )}
          {chosenWork && !canNativeEdit && <p>此作品没有可用的原生编辑入口。</p>}
          <div className="od-ws-action-row">

            {canNativeEdit && onSwitchToNativeEdit && (
              <button type="button" className="mrs-primary" disabled={shellBusy} onClick={onSwitchToNativeEdit}>
                转到原生编辑
              </button>
            )}
            {origin && onReturnOrigin && (
              <button type="button" className="mrs-quiet" disabled={shellBusy} onClick={() => void onReturnOrigin()}>
                返回原档继续游玩
              </button>
            )}
          </div>
        </div>
      </OriginalWorkbenchShell>
    );
  }

  const handleLocateCurrent = () => runOp(async () => {
    if (!chosenWork || ((runtimeId === 'dsh-tavern' || nativeLoreReady) && !nativeOriginReady)) return;
    const view = diagnosisView.current;
    const sessionId = origin && origin.runtimeId === runtimeId && origin.workId === chosenWork.workId ? origin.sessionId : undefined;
    const res = await service.locateWork({ runtimeId, workId: chosenWork.workId, sessionId });
    if (nativeLoreReady && view !== diagnosisView.current) return;
    if (!res.ok) { setError(res.error); return; }
    const val = res.value ?? {};
    const nextState = cwUnwrapState(val);
    const nextProjectId = val.projectId ?? nextState?.projectId ?? null;
    if (nativeLoreReady && (val.publication !== 'native-lore' || !nextProjectId || nextState?.projectId !== nextProjectId)) {
      setError({ code: 'CREATOR_NATIVE_LORE_PUBLICATION_SCOPE', message: '当前原档未返回可用的原端工坊项目。' });
      return;
    }
    const sameProject = Boolean(nextProjectId && nextProjectId === currentProjectId);
    if (!sameProject) {
      setReceipt(null);
      setWriteLocked(false);
      setAppliedCopy(null);
      setDownloadReceipt(null);
      setPreviewTarget(null);
      setPreviewLockedKey(null);
      resetAuthorInputView();
      setRejectReason('');
    }
    if (nextState) {
      applyWorkbenchState(nextState, { projectId: nextProjectId ?? nextState.projectId, title: val.title ?? chosenWork.title,
        isBlank: false, sourceWorkId: chosenWork.workId, sourceSessionId: sessionId,
        ...(nativeLoreReady ? { publication: 'native-lore' } : {}) });
      setNotice(`已定位并载入《${val.title ?? chosenWork.title}》的工坊项目（与游戏聊天隔离）。`);
    } else {
      setWbState(null);
      setProjectMeta({ projectId: val.projectId, title: val.title ?? chosenWork.title, checkpoint: val.checkpoint, isBlank: false,
        sourceWorkId: chosenWork.workId, sourceSessionId: sessionId });
      setNotice(`已定位到项目 ${val.projectId}，请点击「进入作者工作台」开始起草与预览差异。`);
    }
  });

  const handleListProjects = () => runOp(async () => {
    const view = guideView.current;
    const res = await service.listProjects();
    if (!view || view !== guideView.current) return;
    if (!res.ok) { setError(res.error); return; }
    const list = Array.isArray(res.value?.projects) ? res.value.projects : (Array.isArray(res.value) ? res.value : []);
    const sameSurface = list.filter((item: any) => item?.publication !== 'native-lore');
    setProjects(sameSurface);
    setCorruptedDrafts(draftDiagnosticsReady && Array.isArray(res.value?.corruptedDrafts) ? res.value.corruptedDrafts : []);
    setNotice(sameSurface.length ? `已读取 ${sameSurface.length} 个工坊项目。` : '当前没有已有工坊项目。');
  });

  const handleReadAppliedCopy = (item: any) => runOp(async () => {
    const input = service.getPendingAppliedCopyRead?.(item.projectId) ?? { projectId: item.projectId, checkpoint: item.checkpoint };
    if (runtimeId !== 'dsh-tavern' || !caps.appliedCopyRead || !service.canReadAppliedCopy?.(input)) return;
    const view = appliedReadView.current;
    setAppliedRead(null);
    const res = await service.readAppliedCopy(input);
    if (!view || view !== appliedReadView.current) return;
    if (!res.ok) { setError(res.error); return; }
    if (!['projectId', 'sequence', 'version', 'headSha256', 'candidateSha256'].every(key => item.checkpoint?.[key] === res.value.checkpoint[key])) {
      setNotice('上次核对已收束；项目列表的确认头已变，请再明确核对当前副本。');
      return;
    }
    setAppliedRead(res.value);
    setNotice('已核对成功工作副本；此回执只读，不会打开或新建试玩存档。');
  });

  const isConfirmedColdEdit = (item: any) => runtimeId === 'dsh-tavern' && item.cold === true && item.confirmedEdit === true;
  const appliedReadInput = (item: any) => service.getPendingAppliedCopyRead?.(item.projectId) ?? { projectId: item.projectId, checkpoint: item.checkpoint };

  const handleSelectProject = (item: any) => isConfirmedColdEdit(item) ? handleReadAppliedCopy(item) : runOp(async () => {
    const { projectId } = item;
    const view = guideView.current;
    const res = item.resumable === true && item.cold !== false
      ? await service.openUnconfirmedDialogue({ projectId, checkpoint: item.checkpoint })
      : item.cold === true
      ? await service.openProject({ projectId, checkpoint: item.checkpoint })
      : await service.readProject(projectId);
    if (view !== guideView.current) return;
    if (!res.ok) {
      if (res.error.unknown && (item.resumable === true || item.cold === true || service.hasPendingColdOpen?.(projectId))) {
        setPendingColdProject(item);
        if (readOnly && currentProjectId === projectId) { setWbState(null); setGuideInfo(null); }
      }
      setError(res.error); return;
    }
    const val = res.value ?? {};
    if (val.publication === 'native-lore') return;
    if (item.captured === true && (val.projectId !== projectId || cwUnwrapState(val)?.projectId !== projectId || val.isBlank !== true)) {
      setError({ code: 'CREATOR_RESULT_INVALID', message: '改编项目读回与原项目不符，请核对原项目。' }); return;
    }
    if (val.readOnly === true && !isConfirmedColdProjectSnapshot(val, item.checkpoint ?? val.state?.checkpoint)) {
      setPendingColdProject(item);
      if (readOnly && currentProjectId === projectId) { setWbState(null); setGuideInfo(null); }
      setError({ code: 'CREATOR_RESULT_INVALID', message: '冷项目未读全六字段保存稿，请核对状态或关闭。', unknown: true });
      return;
    }
    let reopenedGuide: GuideState | null = item.cold === false && val.resumable === true ? val.guide : null;
    if (!reopenedGuide && (guideReady || (caps.confirmedProjectOpen && val.readOnly === true)) && val.isBlank === true) {
      const guide = await service.readOpeningGuide({ projectId });
      if (view !== guideView.current) return;
      if (guide.ok) reopenedGuide = guide.value.guide;
      else if (guide.error.code !== 'DSHT_OPENING_GUIDE_UNAVAILABLE') {
        setError(guide.error);
        if (val.readOnly !== true) return;
      }
    }
    if (pendingColdProject?.projectId === projectId) setPendingColdProject(null);
    setReceipt(null);
    setWriteLocked(false);
    setAppliedCopy(null);
    setDownloadReceipt(null);
    setPreviewTarget(null);
    setPreviewLockedKey(null);
    resetAuthorInputView();
    setRejectReason('');
    const reopenedState = cwUnwrapState(val);
    if (val.readOnly === true) {
      if (!reopenedState || reopenedState.projectId !== projectId) {
        setError({ code: 'CREATOR_RESULT_INVALID', message: '冷项目状态与所选项目不符。' }); return;
      }
      applyWorkbenchState(reopenedState, { projectId, title: val.title ?? projectId, isBlank: Boolean(val.isBlank),
        readOnly: true, openingGuide: true });
      setGuideInfo(reopenedGuide ? { projectId, state: reopenedGuide } : null);
      setNotice('已冷打开同一确认项目。当前只读，可查看保存稿、读取状态和关闭。');
      return;
    }
    if (reopenedGuide && reopenedState?.projectId === projectId) {
      applyWorkbenchState(reopenedState, { projectId, title: val.title ?? projectId, isBlank: true, openingGuide: true, openingDialogue: Boolean(reopenedGuide.phase) });
      setGuideInfo({ projectId, state: reopenedGuide! });
      setNotice(val.resumable === true ? reopenedState.proposal == null && reopenedGuide.blocked === true && reopenedGuide.drafted === false
        ? '已恢复原输入与制作对话。读取草稿时间线后，可明确发起新的修稿。'
        : '已恢复同一未确认草稿与原制作对话，可继续修改后确认。' : '已读取原新作引导项目。');
      return;
    }
    if (reopenedGuide) { setError({ code: 'CREATOR_RESULT_INVALID', message: '原引导项目状态与所选项目不符。' }); return; }
    setWbState(null);
    setProjectMeta({ projectId: val.projectId ?? projectId, title: val.title ?? projectId, checkpoint: val.checkpoint, isBlank: Boolean(val.isBlank) });
    setNotice(`已选中项目 ${val.title ?? projectId}。`);
  });

  const handleCreateBlank = (guided = false) => runOp(async () => {
    if (guided && !guideReady) return;
    const view = guideView.current;
    const res = guided ? dialogueReady ? await service.createAuthorDialogueWork({ runtimeId })
      : await service.createGuidedBlankWork({ runtimeId }) : await service.createBlankWork({ runtimeId });
    if (view !== guideView.current) return;
    if (!res.ok) { setError(res.error); return; }
    const val = res.value ?? {};
    const nextState = cwUnwrapState(val);
    if (guided && (!nextState || nextState.projectId !== val.projectId || val.isBlank !== true)) {
      setError({ code: 'CREATOR_RESULT_INVALID', message: '新作引导没有返回准确的空白作者项目。' }); return;
    }
    setReceipt(null);
    setWriteLocked(false);
    setAppliedCopy(null);
    setDownloadReceipt(null);
    setPreviewTarget(null);
    setPreviewLockedKey(null);
    resetAuthorInputView();
    setRejectReason('');
    if (nextState) {
      applyWorkbenchState(nextState, { projectId: val.projectId ?? nextState.projectId, title: val.title ?? '新建空白作品', isBlank: true, openingGuide: guided, openingDialogue: guided && dialogueReady });
      if (guided) {
        setGuideInfo(null);
        setNotice(dialogueReady ? '已开好新作项目。写下想法，按实际问题继续交流；草稿生成后也可直接说明修改要求。' : '已开好新作项目。在下方写一句想法，制作助手可能追问一句，再给出开场草稿。');
        const guide = await service.readOpeningGuide({ projectId: val.projectId });
        if (view !== guideView.current) return;
        if (!guide.ok) setError(guide.error);
        else setGuideInfo({ projectId: val.projectId, state: guide.value.guide });
      } else setNotice('已创建空白 DSH 作品草稿（6 项核心字段），可在确认前预览与修订，不会直接写入作品库。');
    } else {
      setWbState(null);
      setProjectMeta({ projectId: val.projectId, title: val.title ?? '新建空白作品', checkpoint: val.checkpoint, isBlank: true });
      setNotice(`已创建空白草稿项目 ${val.projectId}，请点击「进入作者工作台」。`);
    }
  });

  const handleEnterWorkbench = () => runOp(async () => {
    if (!projectMeta?.projectId || !projectMeta?.checkpoint || readOnly) return;
    const res = await service.enterAuthorWorkbench({ projectId: projectMeta.projectId, checkpoint: projectMeta.checkpoint });
    if (!res.ok) { setError(res.error); return; }
    const nextState = cwUnwrapState(res.value);
    if (!nextState) { setError({ code: 'CREATOR_RESULT_INVALID', message: '制作助手未返回有效工作台状态。' }); return; }
    applyWorkbenchState(nextState, projectMeta);
    setNotice('已进入游戏外作者工作台。');
  });

  const parseFieldValue = (field: any): { ok: boolean; value?: any } => {
    const raw = values[field.fieldId];
    if (field.type === 'boolean') return { ok: true, value: raw === true };
    if (field.type === 'number') {
      if (raw === '' || raw === undefined || !Number.isFinite(Number(raw))) return { ok: false };
      return { ok: true, value: Number(raw) };
    }
    if (field.type === 'string') return { ok: true, value: typeof raw === 'string' ? raw : '' };
    if (field.type === 'null') return { ok: true, value: null };
    if (field.type === 'array' || field.type === 'object') {
      if (typeof raw !== 'string' || !raw.trim()) return { ok: false };
      try {
        const parsed = JSON.parse(raw);
        if (field.type === 'array' && !Array.isArray(parsed)) return { ok: false };
        if (field.type === 'object' && (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))) return { ok: false };
        return { ok: true, value: parsed };
      } catch { return { ok: false }; }
    }
    return { ok: false };
  };

  const buildAuthorChanges = (): { ok: boolean; changes: any[] } => {
    const list: any[] = [];
    for (const field of registry) {
      if (!selectedFields.includes(field.fieldId)) continue;
      const parsed = parseFieldValue(field);
      if (!parsed.ok) return { ok: false, changes: [] };
      list.push({ op: 'set-value', fieldId: field.fieldId, value: parsed.value });
    }
    if (list.length === 0 || list.length !== selectedFields.length) return { ok: false, changes: [] };
    return { ok: true, changes: list };
  };

  const reloadGuide = async (projectId: string, preserveError = false, authorityView?: object | null) => {
    const authorityCurrent = () => authorityView === undefined || Boolean(authorityView && authorityView === confirmationView.current);
    if (!authorityCurrent()) return null;
    const view = guideView.current;
    const dialogue = dialogueView.current;
    const res = await service.readOpeningGuide({ projectId });
    if (!authorityCurrent() || view !== guideView.current || (isDialogueProject && dialogue !== dialogueView.current)) return null;
    if (!res.ok) { setGuideInfo(null); setError(res.error); return null; }
    const state = res.value.guide as GuideState;
    setGuideInfo({ projectId, state });
    if (isDialogueProject) {
      if (service.hasLockedAuthorDialogue(projectId)) {
        const failure = state.lastFailure;
        if (failure && typeof failure.code === 'string' && typeof failure.message === 'string' && typeof failure.unknown === 'boolean')
          setError((previous: any) => previous ?? { code: failure.code, message: failure.message, unknown: failure.unknown });
      } else if (!preserveError) setError(null);
    }
    return state;
  };

  const hasUnresolvedAuthorMutation = (projectId: string) => typeof service.hasUnresolvedAuthorMutation === 'function'
    ? service.hasUnresolvedAuthorMutation(projectId) : service.hasLockedAuthorDialogue(projectId);
  const settleDialogueBeforeMutation = async (projectId: string) => {
    if (!isDialogueProject || !hasUnresolvedAuthorMutation(projectId)) return true;
    const state = await reloadGuide(projectId);
    if (!state) return false;
    if (hasUnresolvedAuthorMutation(projectId)) {
      setNotice('本笔作者结果仍待核对，保留未提交字段，不会追加修订或确认。');
      return false;
    }
    return true;
  };

  const handleReadGuide = () => runOp(async () => {
    if (!guideReady || !isGuidedProject || !currentProjectId) return;
    const view = guideView.current, dialogue = dialogueView.current;
    const state = await reloadGuide(currentProjectId);
    if (view !== guideView.current || !state) return;
    if (isDialogueProject) {
      if (dirty) { setNotice('已读取作者对话；手工字段尚未提交，保留当前编辑值。'); return; }
      const result = await service.authorWorkbenchGetState({ projectId: currentProjectId });
      if (view !== guideView.current || dialogue !== dialogueView.current) return;
      if (!result.ok) { setError(result.error); return; }
      const nextState = cwUnwrapState(result.value);
      if (nextState?.projectId !== currentProjectId) { setError({ code: 'CREATOR_RESULT_INVALID', message: '原作者草稿与当前项目不符。' }); return; }
      applyWorkbenchState(nextState, projectMeta ?? undefined);
      const accepted = state.conversation?.filter(row => row.role === 'user').at(-1);
      const cancelled = authorCancelReady && state.cancellation?.turn === `dialogue:${state.sequence}`
        && state.cancellation?.status === 'cancelled';
      if (!service.hasLockedAuthorDialogue(currentProjectId) && accepted && !cancelled) setAuthorInput(value => value.trim() === accepted.text ? '' : value);
      setRevealGuide(Boolean(state.question)); setResultRevision(value => value + 1);
      setNotice(state.blocked ? hasUnresolvedAuthorMutation(currentProjectId)
        ? '本笔作者结果尚未收束，保留原稿与错误，不会重复发送。'
        : cwKnownAuthorRecoveryMessage(state, nextState.proposal, false) ?? '已读取原作者对话与当前草稿。'
        : cancelled ? '已确认取消本次制作，保留原输入、问题与草稿。' : '已读取原作者对话与当前草稿。');
      return;
    }
    if (proposal || receipt) return;
    if (!state.drafted) {
      if (guideLocked && state.question && !state.busy
        && !service.hasLockedOpeningGuide(currentProjectId, state.question.id)) {
        setAuthorInput(value => value.trim() === state.brief ? '' : value);
        setRevealGuide(true);
        setResultRevision(value => value + 1);
        setNotice('已读回制作助手的原问题。请在下方写新的回答。');
      }
      return;
    }
    const result = await service.authorWorkbenchGetState({ projectId: currentProjectId });
    if (view !== guideView.current) return;
    if (!result.ok) { setError(result.error); return; }
    const nextState = cwUnwrapState(result.value);
    if (nextState?.projectId !== currentProjectId) { setError({ code: 'CREATOR_RESULT_INVALID', message: '原引导草稿与当前项目不符。' }); return; }
    if (nextState.proposal || guideLocked) {
      try {
        if (parseExactBinding(nextState.proposal?.binding).projectId !== currentProjectId) throw new Error('wrong project');
      } catch {
        setError({ code: 'CREATOR_RESULT_INVALID', message: '没有读到当前项目可核对的开场提案。' });
        return;
      }
    }
    applyWorkbenchState(nextState, projectMeta ?? undefined);
    if (nextState.proposal) {
      if (guideLocked) setAuthorInput(value => value.trim() === (state.answer ?? state.brief) ? '' : value);
      setRevealGuide(false);
      setResultRevision(value => value + 1);
      setNotice('已读回本项目的开场草稿。请先核对差异。');
    }
  }, !isDialogueProject);

  const handleSendGuide = () => runOp(async () => {
    if (readOnly) return;
    if (!guideReady || !isGuidedProject || !currentProjectId || !currentGuide || (!isDialogueProject && currentGuide.drafted) || currentGuide.busy || currentGuide.blocked
      || guideLocked || (!isDialogueProject && proposal !== null) || (isDialogueProject && (dirty || !dialogueReady || wbState?.checkpoint?.version > 0 || (receipt?.status === 'committed' && Boolean(proposal && sameConfirmationBinding(receipt.binding, proposal.binding))) || ['confirmed', 'closed'].includes(currentGuide.phase ?? ''))) || writeLocked || !authorInput.trim()) return;
    const view = guideView.current, dialogue = dialogueView.current;
    const input = { projectId: currentProjectId, text: authorInput,
      ...(currentGuide.question ? { replyTo: currentGuide.question.id } : {}) };
    const res = isDialogueProject ? await service.submitAuthorDialogue({ ...input, sequence: currentGuide.sequence,
      ...(!currentGuide.question && proposal ? { binding: proposal.binding } : {}) }) : await service.submitOpeningGuide(input);
    if (view !== guideView.current || (isDialogueProject && dialogue !== dialogueView.current)) return;
    if (!res.ok) { setError(res.error); return; }
    if (isDialogueProject && authorCancelReady && res.value.kind === 'cancelled') {
      await reloadGuide(currentProjectId);
      if (view !== guideView.current || dialogue !== dialogueView.current) return;
      setNotice(service.hasLockedAuthorDialogue(currentProjectId)
        ? '原生取消已返回，作者状态仍待核对；保留原输入与草稿。'
        : '已确认取消本次制作，保留原输入、问题与草稿。');
      return;
    }
    setAuthorInput('');
    setDirty(false);
    if (res.value.kind === 'proposal') {
      applyWorkbenchState({ ...wbState, proposal: res.value.proposal });
      setRevealGuide(false);
      setResultRevision(value => value + 1);
      setNotice('开场草稿已生成。先核对下方差异，再决定是否确认。');
    } else {
      setRevealGuide(true);
      setNotice('制作助手有一个开场问题。');
    }
    await reloadGuide(currentProjectId);
    if (view !== guideView.current) return;
    if (res.value.kind === 'question') setResultRevision(value => value + 1);
  });

  const handleCurrentAuthorObservation = async (cancel: boolean) => {
    const pending = service.pendingCurrentAuthor?.(closeProjectId);
    if (!currentAuthorReady || !pending || shellBusy || currentObservation.current) return;
    const token = {}, view = diagnosisView.current, request = pending.request;
    currentObservation.current = token; redrawCurrentAuthor(value => value + 1);
    try {
      const result = await (cancel ? service.stopCurrentAuthor : service.readCurrentAuthor)({projectId:pending.projectId,request});
      if (view !== diagnosisView.current || currentObservation.current !== token) return;
      const live = service.pendingCurrentAuthor(pending.projectId);
      if (live && live.request !== request) return;
      if (!result.ok) { setError(result.error); return; }
      const labels: Record<string,string> = { pending:'原作者仍在准备或生成，保留当前稿。', requested:'已请求停止，等待原任务结束与资源释放。',
        cancelled:'本次制作已停止并确认释放，原输入与稿保留。', completed:'原任务已完成并确认释放，请核对原提案。',
        failed:'原任务失败并已收束，原错误与稿保留。', 'cleanup-unknown':'资源释放尚未确认，保留原请求与稿。',
        'cancel-failed':'停止失败，保留原请求与原错误，不重复取消。' };
      const stoppedError = currentAuthorFeedback.confirmStopped({service,projectId:pending.projectId,view}, request, result);
      if (stoppedError) setError((previous: any) => previous === stoppedError ? null : previous);
      setNotice(labels[result.value.status] ?? '原作者结果待核对，保留原请求与稿。');
    } finally {
      if (currentObservation.current === token) { currentObservation.current = null; redrawCurrentAuthor(value => value + 1); }
    }
  };

  const handleAuthorObservation = async (cancel: boolean) => {
    if (!authorCancelReady || !isDialogueProject || readOnly || !pendingAuthor || shellBusy || authorObservation.current) return;
    const view = guideView.current, dialogue = dialogueView.current, token = {};
    const { projectId, turn } = pendingAuthor;
    authorObservation.current = token; setAuthorObservationBusy(true);
    try {
      const res = await (cancel ? service.cancelAuthorDialogue : service.readAuthorCancellation)({ projectId, turn });
      if (view !== guideView.current || dialogue !== dialogueView.current || authorObservation.current !== token
        || service.pendingAuthorCancellation(projectId)?.turn !== turn) return;
      if (!res.ok) { setError(res.error); return; }
      const status = res.value.status;
      const labels: Record<string, string> = {
        running: '原任务仍在运行，取消尚未确认。', requested: '已请求取消，等待原任务结束与资源释放。',
        completed: '原任务已完成；请读取作者状态核对本次结果。', failed: '原任务失败，保留原错误与草稿，请读取状态核对。',
        cleanup_unknown: '原任务的资源释放尚未确认，保留原输入与草稿。',
        cancelled: '原生取消已确认，等待原作者请求收束。',
      };
      setNotice(labels[status]);
      if (!opInFlight.current && !service.pendingAuthorCancellation(projectId)?.inFlight) {
        if (status === 'completed') { await handleReadGuide(); return; }
        const state = await reloadGuide(projectId);
        if (view !== guideView.current || dialogue !== dialogueView.current || authorObservation.current !== token) return;
        if (state && !service.hasLockedAuthorDialogue(projectId) && state.cancellation?.turn === turn
          && state.cancellation.status === 'cancelled') setNotice('已确认取消本次制作，保留原输入、问题与草稿。');
      }
    } finally {
      if (authorObservation.current === token) { authorObservation.current = null; setAuthorObservationBusy(false); }
    }
  };

  const readDiagnosis = async (projectId: string, view: object | null) => {
    const res = await service.readOpeningDiagnosis({ projectId });
    if (view !== diagnosisView.current) return undefined;
    if (!res.ok) { setError(res.error); return undefined; }
    setDiagnosis(res.value.diagnosis);
    return res.value.diagnosis;
  };

  const handleReadDiagnosis = () => runOp(async () => {
    if (!exactDiagnosisOrigin) return;
    const view = diagnosisView.current;
    const note = await readDiagnosis(currentProjectId, view);
    if (!note || view !== diagnosisView.current || proposal?.binding?.digest === note.binding.digest) return;
    if (dirty) { setNotice('诊断属于另一版提案。请先保留当前未提交改动，再重新读取工作台。'); return; }
    const state = await service.authorWorkbenchGetState({ projectId: currentProjectId });
    if (view !== diagnosisView.current) return;
    if (!state.ok) { setError(state.error); return; }
    const next = cwUnwrapState(state.value);
    if (next?.projectId === currentProjectId && next.proposal?.binding?.digest === note.binding.digest) {
      applyWorkbenchState(next, projectMeta ?? undefined);
      setRevealGuide(false);
      setResultRevision(value => value + 1);
    }
  });

  const handleDiagnoseOpening = () => runOp(async () => {
    if (readOnly) return;
    if (!exactDiagnosisOrigin || diagnoseProject !== currentProjectId || diagnosisDispatch || proposal || writeLocked || !diagnosisDraft.trim()) return;
    const view = diagnosisView.current;
    const task = service.diagnoseOpening({ projectId: currentProjectId, text: diagnosisDraft });
    const feedback = currentAuthorFeedback.capture({service,projectId:currentProjectId,view}, service.pendingCurrentAuthor?.(currentProjectId));
    redrawCurrentAuthor(value => value + 1);
    const res = await task;
    if (view !== diagnosisView.current) return;
    if (!res.ok) {
      const visibleError = currentAuthorFeedback.visibleFailure(feedback, res.error);
      if (visibleError) setError(visibleError);
      return;
    }
    const { finding, evidence, proposal: nextProposal } = res.value;
    setDiagnosis({ finding, evidence, binding: nextProposal.binding });
    applyWorkbenchState({ ...wbState, proposal: nextProposal });
    setDiagnosisDraft('');
    setDiagnoseProject(null);
    setRevealGuide(false);
    setResultRevision(value => value + 1);
    setNotice('已检查当前卡的原开场。先看引句和改动，再决定是否确认。');
  });

  const handleReadDraftTimeline = () => runOp(async () => {
    if (!draftTimelineReady || !currentProjectId) return;
    const view = timelineView.current;
    const res = await service.readDraftTimeline({ projectId: currentProjectId });
    if (!view || view !== timelineView.current) return;
    if (!res.ok) { setTimelineFailure(res.error); return; }
    if (res.value?.projectId !== currentProjectId || !['projectId', 'sequence', 'version', 'headSha256', 'candidateSha256']
      .every(key => res.value.checkpoint?.[key] === currentCheckpoint?.[key])) {
      setTimelineFailure({ code: 'AUTHOR_DRAFT_STALE', message: '项目确认头已变化，请先重新读取项目状态。' }); return;
    }
    setTimelineFailure(null); setTimelineResult(res.value);
  }, false);

  const handleDraftRollback = async ({ entryId, authorInput }: { entryId: string; authorInput: string }) => {
    let outcome: any = { ok: false, error: { code: 'CREATOR_PROJECT_BUSY', message: '当前作者操作尚未结束，请先核对原结果。' } };
    await runOp(async () => {
    if (!draftTimelineReady || typeof service?.rollbackDraftTimeline !== 'function' || readOnly || writeLocked
      || proposal || guideUnresolved || !timelineResult || !currentProjectId) return;
    const view = timelineView.current;
    const result = await service.rollbackDraftTimeline({ projectId: currentProjectId,
      checkpoint: timelineResult.checkpoint, entryId, authorInput });
    if (!view || view !== timelineView.current) return;
    if (!result.ok) {
      outcome = result;
      setTimelineFailure(result.error);
      if (result.error?.unknown || result.error?.commitStatus === 'unknown') setWriteLocked(true);
      return;
    }
    const nextProposal = cwUnwrapProposal(result.value);
    if (!nextProposal) {
      outcome = { ok: false, error: { code: 'CREATOR_RESULT_INVALID', message: '回滚提案尚未读完整，请核对原项目状态。', unknown: true } };
      setTimelineFailure(outcome.error);
      setWriteLocked(true); return;
    }
    setTimelineFailure(null); setMode('author');
    applyWorkbenchState({ ...wbState, proposal: nextProposal }, projectMeta ?? { projectId: currentProjectId });
    setResultRevision(value => value + 1);
    setNotice('已创建回滚提案。核对字段差异后再确认；原版本和记录保留。');
    outcome = result;
    }, false);
    return outcome;
  };
  agentDraftCallbacks.current = { rollback: handleDraftRollback };

  const draftRecovery = timelineResult?.timeline?.recovery;
  const canResumeDraft = Boolean(caps.authorDraftResume === true && typeof service?.resumeAuthorDraft === 'function'
    && isDialogueProject && !readOnly && !writeLocked && !guideUnresolved
    && draftRecovery?.state === 'failed-draft-preserved' && draftRecovery.canStartNewRequest === true && draftRecovery.resume);
  const handlePrepareDraftResume = () => {
    if (!canResumeDraft || busy || shellBusy) return;
    setFieldInputSource(null); setDraftResumeInput(true);
    setNotice('请填写新的修稿要求，再明确提交。上一失败回合与原稿保留。');
  };
  const handleResumeDraft = () => runOp(async () => {
    if (!draftResumeInput || !canResumeDraft || !authorInput.trim() || !currentProjectId) return;
    const view = timelineView.current, dialogue = dialogueView.current;
    const result = await service.resumeAuthorDraft({ projectId: currentProjectId, ...draftRecovery.resume, text: authorInput });
    if (!view || view !== timelineView.current || dialogue !== dialogueView.current) return;
    if (!result.ok) { setTimelineFailure(result.error); return; }
    if (result.value?.kind === 'cancelled') {
      await reloadGuide(currentProjectId); setNotice('本次新修稿已停止，原稿与输入保留。'); return;
    }
    setAuthorInput(''); setDirty(false); setDraftResumeInput(false); setTimelineResult(null); setTimelineFailure(null);
    if (result.value?.kind === 'proposal') {
      applyWorkbenchState({ ...wbState, proposal: result.value.proposal });
      setRevealGuide(false); setNotice('新修稿提案已生成，请核对差异。先前失败记录保留。');
    } else { setRevealGuide(true); setNotice('本次新修稿有一个问题，请沿原对话回答。'); }
    setResultRevision(value => value + 1); await reloadGuide(currentProjectId);
  }, false);

  const handleSubmitProposal = () => runOp(async () => {
    if (readOnly) return;
    if (!wbState || writeLocked) return;
    if (proposal !== null) {
      if (mode === 'preserve' && !isGuidedProject && !shownDiagnosis) return;
      const view = diagnosisView.current;
      const built = buildAuthorChanges();
      if (!built.ok) { setError({ code: 'CREATOR_INPUT_INVALID', message: '请检查已选字段的有效值后再修订提案。' }); return; }
      if (!await settleDialogueBeforeMutation(wbState.projectId)) return;
      const res = await service.reviseAuthorWorkbench({
        projectId: wbState.projectId,
        binding: proposal.binding,
        changes: built.changes,
      });
      if (!res.ok) { setError(res.error); return; }
      const nextProposal = cwUnwrapProposal(res.value);
      if (!nextProposal) { setError({ code: 'CREATOR_RESULT_INVALID', message: '制作助手未返回有效的修订提案与绑定信息。' }); return; }
      setWbState((prev: any) => ({ ...prev, proposal: nextProposal }));
      setResultRevision(value => value + 1);
      setValues(prev => cwMergeProposalValues(registry, prev, nextProposal));
      setDirty(false);
      setNotice('提案已修订，请核对下方差异后再决定是否确认。');
      if (isDialogueProject) await reloadGuide(wbState.projectId);
      if (shownDiagnosis && view === diagnosisView.current) await readDiagnosis(wbState.projectId, view);
      return;
    }
    if (!authorInput.trim() || isGuidedProject) return;

    let payload: any;
    if (mode === 'model') {
      if (selectedFields.length === 0) { setError({ code: 'CREATOR_INPUT_INVALID', message: '请至少选择一个目标字段。' }); return; }
      // Contract: mode:'model' MUST NOT include `changes`.
      payload = { projectId: wbState.projectId, mode: 'model', authorInput: authorInput.trim(), targetSelection: selectedFields };
    } else if (mode === 'preserve') {
      payload = { projectId: wbState.projectId, mode: 'preserve', authorInput: authorInput.trim(), targetSelection: [], changes: [] };
    } else {
      if (selectedOriginalValueMissing) return;
      const built = buildAuthorChanges();
      if (!built.ok) { setError({ code: 'CREATOR_INPUT_INVALID', message: '请先选择字段并填写有效值。' }); return; }
      payload = { projectId: wbState.projectId, mode: 'author', authorInput: authorInput.trim(), targetSelection: selectedFields, changes: built.changes };
    }

    const view = diagnosisView.current;
    const task = service.proposeAuthorWorkbench(payload);
    const feedback = currentAuthorFeedback.capture({service,projectId:wbState.projectId,view}, service.pendingCurrentAuthor?.(wbState.projectId));
    redrawCurrentAuthor(value => value + 1);
    const res = await task;
    if (view !== diagnosisView.current) return;
    if (!res.ok) {
      const visibleError = currentAuthorFeedback.visibleFailure(feedback, res.error);
      if (visibleError) setError(visibleError);
      return;
    }
    const nextProposal = cwUnwrapProposal(res.value);
    if (!nextProposal) { setError({ code: 'CREATOR_RESULT_INVALID', message: '制作助手未返回有效的提案与绑定信息。' }); return; }
    setWbState((prev: any) => ({ ...prev, proposal: nextProposal }));
    setResultRevision(value => value + 1);
    const editableIds = registry
      .filter((f: any) => f.consumer?.status === 'verified' && Array.isArray(f.operations) && f.operations.includes('set-value'))
      .map((f: any) => f.fieldId);
    const proposalIds = cwProposalFieldIds(nextProposal, editableIds);
    if (proposalIds.length > 0) setSelectedFields(proposalIds);
    setValues(cwMergeProposalValues(registry, cwExtractCandidateValues(wbState), nextProposal));
    setDirty(false);
    setNotice('已生成结构化提案与差异预览，确认前不会写入项目或作品库。');
  }, !isDialogueProject || !guideLocked);

  const handleConfirmProposal = () => runOp(async () => {
    if (readOnly) return;
    if (!wbState || !proposal || dirty || writeLocked) return;
    const view = confirmationView.current;
    if (!await settleDialogueBeforeMutation(wbState.projectId)) return;
    if (!view || view !== confirmationView.current) return;
    if (runtimeId === 'dsh-tavern') {
      const projectId = wbState.projectId, binding = Object.freeze({ ...parseExactBinding(proposal.binding) });
      setReceipt({ status: 'unknown', kind: 'attempt', binding });
      const result = await service.confirmAuthorWorkbench({ projectId, binding, requestId: cwMakeRequestId() });
      if (view !== confirmationView.current) return;
      if (!result.ok) {
        setError(result.error);
        if (result.error?.unknown || result.error?.commitStatus === 'unknown') setWriteLocked(true);
        else setReceipt(null);
        return;
      }
      const stateResult = await service.authorWorkbenchGetState({ projectId });
      if (view !== confirmationView.current) return;
      const state = stateResult.ok ? cwUnwrapState(stateResult.value) : null;
      const nextReceipt = confirmationReceiptFromState(state, binding, result.value.commit, result.value.confirmationId);
      if (state?.projectId === projectId) applyWorkbenchState(state, projectMeta ?? { projectId });
      if (nextReceipt?.status === 'committed') {
        setReceipt(nextReceipt); setWriteLocked(!state || Boolean(state.uncertainty));
        setNotice('已确认本次项目修订（尚未应用到原生作品库，原卡与原档不变）。');
      } else {
        setReceipt({ status: 'unknown', kind: 'attempt', binding }); setWriteLocked(true);
        if (!stateResult.ok) setError(stateResult.error);
        setNotice('本次确认结果仍待核对，保留提案身份；请重新读取状态或核对未知提交。');
      }
      if (isDialogueProject && view === confirmationView.current) await reloadGuide(projectId, true, view);
      return;
    }
    const res = await service.confirmAuthorWorkbench({
      projectId: wbState.projectId,
      binding: proposal.binding,
      requestId: cwMakeRequestId(),
    });
    if (!res.ok) {
      setError(res.error);
      if (res.error?.unknown || res.error?.commitStatus === 'unknown') {
        setWriteLocked(true);
        setReceipt({ status: 'unknown' });
      }
      return;
    }
    const confirmed = res.value;
    if (confirmed.stateRead === 'failed') {
      setWriteLocked(true);
      setReceipt({ status: 'unknown', confirmationId: confirmed.confirmationId });
      setNotice('确认已提交但状态读回失败，已锁定写入；请使用「重新读取状态」或「核对未知提交」。');
      return;
    }
    const nextCheckpoint = confirmed.checkpoint ?? confirmed.receipt?.checkpoint ?? confirmed.state?.checkpoint ?? null;
    setReceipt({ status: 'committed', confirmationId: confirmed.confirmationId, checkpoint: nextCheckpoint });
    const stateRes = await service.authorWorkbenchGetState({ projectId: wbState.projectId });
    const refreshedState = stateRes.ok ? cwUnwrapState(stateRes.value) : null;
    const confirmedState = cwUnwrapState(confirmed);
    if (refreshedState) {
      applyWorkbenchState(refreshedState, projectMeta ?? { projectId: wbState.projectId });
    } else if (confirmedState) {
      applyWorkbenchState(confirmedState, projectMeta ?? { projectId: wbState.projectId });
    } else if (nextCheckpoint) {
      setWbState((prev: any) => ({ ...prev, checkpoint: nextCheckpoint, version: nextCheckpoint.version, proposal: null }));
    }
    setNotice('已确认项目修订（尚未应用到原生作品库，原卡与原档不变）。');
    if (isDialogueProject) await reloadGuide(wbState.projectId);
  }, !isDialogueProject || !guideLocked);

  const handleRejectProposal = () => runOp(async () => {
    if (readOnly) return;
    if (!wbState || !proposal || !rejectReason.trim() || writeLocked) return;
    if (!await settleDialogueBeforeMutation(wbState.projectId)) return;
    const res = await service.rejectAuthorWorkbench({
      projectId: wbState.projectId,
      binding: proposal.binding,
      reason: rejectReason.trim(),
    });
    if (!res.ok) { setError(res.error); return; }
    const nextState = cwUnwrapState(res.value);
    if (nextState) applyWorkbenchState(nextState, projectMeta ?? { projectId: wbState.projectId });
    else setWbState((prev: any) => ({ ...prev, proposal: null }));
    setRejectReason('');
    setNotice('已拒绝当前提案。');
    if (isDialogueProject) await reloadGuide(wbState.projectId);
  }, !isDialogueProject || !guideLocked);

  const handleReloadState = () => runOp(async () => {
    if (!currentProjectId) return;
    const view = confirmationView.current, binding = receipt?.binding ?? null;
    applyResultAttempt.current = null;
    const res = await service.authorWorkbenchGetState({ projectId: currentProjectId });
    if (!view || view !== confirmationView.current) return;
    if (!res.ok) {
      if (readOnly && res.error.unknown) {
        setPendingColdProject({ projectId: currentProjectId, title: projectMeta?.title, checkpoint: currentCheckpoint, cold: true, readOnly: true });
        setWbState(null); setGuideInfo(null);
      }
      setError(res.error); return;
    }
    if (readOnly && !isConfirmedColdProjectSnapshot(res.value, currentCheckpoint)) {
      setPendingColdProject({ projectId: currentProjectId, title: projectMeta?.title, checkpoint: currentCheckpoint, cold: true, readOnly: true });
      setWbState(null); setGuideInfo(null);
      setError({ code: 'CREATOR_RESULT_INVALID', message: '冷项目未读全六字段保存稿，请核对状态或关闭。', unknown: true });
      return;
    }
    const nextState = cwUnwrapState(res.value);
    if (nextState) {
      applyWorkbenchState(nextState, projectMeta ?? { projectId: currentProjectId }, dirty);
      if (runtimeId === 'dsh-tavern') setReceipt(confirmationReceiptFromState(nextState, binding));
      setWriteLocked(Boolean(nextState.uncertainty));
      setNotice('已重新读取最新工作台状态。');
    }
    if (isDialogueProject && view === confirmationView.current) await reloadGuide(currentProjectId, true, view);
  }, false);

  const handleReconcile = () => runOp(async () => {
    if (readOnly || !currentProjectId) return;
    const view = confirmationView.current, binding = receipt?.binding ?? null;
    if (!view) return;
    const res = await service.reconcileAuthorWorkbench({ projectId: currentProjectId });
    if (view !== confirmationView.current) return;
    if (!res.ok) { setError(res.error); return; }
    const stateRes = await service.authorWorkbenchGetState({ projectId: currentProjectId });
    if (view !== confirmationView.current) return;
    if (!stateRes.ok) { setError(stateRes.error); return; }
    const nextState = cwUnwrapState(stateRes.value);
    if (nextState?.projectId !== currentProjectId) { setError({ code: 'CREATOR_RESULT_INVALID', message: '核对状态与当前项目不符。', unknown: true }); return; }
    applyWorkbenchState(nextState, projectMeta ?? { projectId: currentProjectId }, dirty);
    setWriteLocked(Boolean(nextState.uncertainty));
    if (runtimeId === 'dsh-tavern') setReceipt(confirmationReceiptFromState(nextState, binding));
    else if (res.value.status === 'committed') setReceipt({ status: 'committed', checkpoint: nextState.checkpoint });
    else setReceipt(null);
    setNotice('未知提交核对结果：' + res.value.status + '。');
    if (isDialogueProject && view === confirmationView.current) await reloadGuide(currentProjectId, true, view);
  }, false);

  const handleCloseWorkbench = () => runOp(async () => {
    if (!currentProjectId || writeLocked) return;
    const closedId = currentProjectId, view = closeView.current;
    const res = await service.closeAuthorWorkbench({ projectId: closedId });
    if (!view || view !== closeView.current) return;
    if (!res.ok) { setError(res.error); return; }
    if (service.kind === 'http' && res.value?.closed !== true) { setError({ code: 'CREATOR_RESULT_INVALID', message: '原工作台未明确关闭，保留当前稿。', unknown: true }); return; }
    setWbState(null);
    setReceipt(null);
    setAppliedCopy(null);
    setDownloadReceipt(null);
    setPreviewTarget(null);
    setPreviewLockedKey(null);
    resetAuthorInputView();
    setRejectReason('');
    if (service.kind === 'http') {
      setProjectMeta(null);
      setProjects(prev => Array.isArray(prev) ? prev.filter(item => item?.projectId !== closedId) : prev);
    }
    setNotice('已关闭当前作者工作台会话。');
    if (res.value?.resumable === true && draftResumeReady) {
      const listView = guideView.current;
      const list = await service.listProjects();
      if (!listView || listView !== guideView.current) return;
      if (!list.ok) { setError(list.error); return; }
      setProjects(Array.isArray(list.value?.projects) ? list.value.projects.filter((item: any) => item?.publication !== 'native-lore') : []);
      setCorruptedDrafts(draftDiagnosticsReady && Array.isArray(list.value?.corruptedDrafts) ? list.value.corruptedDrafts : []);
      setNotice('已关闭并保存未确认草稿，可从项目列表继续编辑。');
    }
  }, true, true);

  const handleClosePendingColdProject = () => runOp(async () => {
    if (!pendingColdProject?.projectId) return;
    const closedId = pendingColdProject.projectId, view = closeView.current;
    const res = await service.closeAuthorWorkbench({ projectId: closedId });
    if (!view || view !== closeView.current) return;
    if (!res.ok) { setError(res.error); return; }
    if (res.value?.closed !== true) {
      setError({ code: 'CREATOR_RESULT_INVALID', message: '未收到明确关闭回执，冷开结果仍待核对。', unknown: true }); return;
    }
    setPendingColdProject(null);
    if (currentProjectId === closedId) { setWbState(null); setGuideInfo(null); setProjectMeta(null); setReceipt(null); }
    setProjects(prev => Array.isArray(prev) ? prev.filter(item => item?.projectId !== closedId) : prev);
    setNotice('已关闭待核对的冷开项目。');
  }, true, true);

  const handleReadAuthorClose = () => runOp(async () => {
    if (!closeAttempt || !closeProjectId || typeof service.readAuthorClose !== 'function') return;
    const view = closeView.current, request = closeAttempt.request;
    const res = await service.readAuthorClose({ projectId: closeProjectId });
    if (!view || view !== closeView.current || service.pendingAuthorClose?.(closeProjectId)?.request !== request) return;
    if (!res.ok) { setError(res.error); return; }
    if (res.value.state === 'failed') { setError(res.value.error); return; }
    setError(null);
    setNotice(res.value.state === 'succeeded' ? '原项目释放已核对，请明确完成关闭；当前工作台与稿仍保留。'
      : res.value.state === 'pending' ? '原关闭仍在处理，未清工作台，不会重复关闭。' : '原关闭结果仍未知，保留同请求与当前稿。');
  }, false, true);

  const handleReadApplyResult = () => runOp(async () => {
    const attempt = applyResultAttempt.current, view = applyResultView.current;
    if (!canReadApplyResult || !attempt || attempt.view !== view) return;
    const result = await service.authorWorkbenchGetState({ projectId: attempt.input.projectId });
    if (!view || applyResultView.current !== view || applyResultAttempt.current !== attempt) return;
    if (!result.ok) { setError(result.error); return; }
    if (result.value?.appliedReceipt == null) { setNotice('应用结果仍待核对；保留本次请求与当前稿，不会重复应用。'); return; }
    try {
      const value = parseExactAppliedReceipt(result.value.appliedReceipt, { ...attempt.input, currentCheckpoint: result.value.checkpoint });
      setAppliedCopy({ projectId: value.projectId, candidateSha256: value.checkpoint.candidateSha256, workId: value.workId, title: attempt.title });
      setApplyDispatchedProject(value.projectId);
      applyResultAttempt.current = null;
      setError(null);
      setNotice('已核对独立副本，现可试玩或导出。');
    } catch (error: any) { setError({ code: error.code, message: error.message }); }
  }, false);

  const handleApplyConfirmed = () => runOp(async () => {
    if (readOnly) return;
    if (!currentProjectId || !confirmedCheckpoint || alreadyDispatched) return;
    const view = applyResultView.current;
    const input = { projectId: currentProjectId, checkpoint: parseExactCheckpoint(confirmedCheckpoint),
      ...(origin ? { origin: { runtimeId: origin.runtimeId, workId: origin.workId, sessionId: origin.sessionId } } : {}) };
    const attempt = { view, input, title: projectMeta?.title ?? chosenWork?.title };
    applyResultAttempt.current = attempt;
    const res = await service.applyConfirmed({
      projectId: currentProjectId,
      checkpoint: confirmedCheckpoint,
      ...(origin ? { origin } : {}),
    });
    if (!view || applyResultView.current !== view || applyResultAttempt.current !== attempt) return;
    if (!res.ok) {
      setError(res.error);
      if (res.error?.unknown || service.hasDispatchedApply?.(currentProjectId)) {
        setApplyDispatchedProject(currentProjectId);
      } else applyResultAttempt.current = null;
      return;
    }
    applyResultAttempt.current = null;
    setApplyDispatchedProject(currentProjectId);
    setAppliedCopy({
      projectId: currentProjectId,
      candidateSha256: confirmedCheckpoint.candidateSha256,
      workId: res.value.workId,
      revision: res.value.revision,
      title: res.value.title ?? projectMeta?.title ?? chosenWork?.title,
    });
    setNotice(`已应用到独立工作副本 ${res.value.workId}（原卡与原档未修改）。`);
  });

  const handlePublishNativeLore = () => runOp(async () => {
    if (readOnly) return;
    if (!nativeProjectCurrent || !isConfirmedCurrent || nativePublication) return;
    const view = diagnosisView.current;
    const res = await service.publishNativeLore(loreInput);
    if (view !== diagnosisView.current) return;
    if (!res.ok) { setError(res.error); return; }
    setNotice('确认稿已入库为独立试作，尚未开始试玩。');
  });

  const handleReadNativeLore = () => runOp(async () => {
    const view = nativeReceiptView.current;
    if (!canReadNativeLore || !view) return;
    const isCurrent = () => nativeReceiptView.current === view;
    const res = await service.readNativeLorePublication({ ...loreInput, isCurrent });
    if (!isCurrent()) return;
    if (!res.ok) { setError(res.error); return; }
    setError(null);
    setNotice('已核对原端入库回执，尚未开始试玩。');
  }, false);

  const handlePreviewNativeLore = () => runOp(async () => {
    if (readOnly) return;
    if (!nativeProjectCurrent || !isConfirmedCurrent || nativePublication?.status !== 'published' || !onStartTrialPlay) return;
    const { trialTarget, returnTarget } = nativePublication.value;
    const started = await onStartTrialPlay({ ...trialTarget, returnTarget, source: 'publication' });
    if (!started) setNotice('未能打开试玩新版，请查看上方状态提示。已入库的独立试作保持。');
  });

  const handleDownloadConfirmed = () => runOp(async () => {
    if (readOnly) return;
    if (!currentProjectId || !confirmedCheckpoint || !appliedForCurrent) return;
    const res = await service.downloadConfirmed({ projectId: currentProjectId, checkpoint: confirmedCheckpoint });
    if (!res.ok) { setError(res.error); return; }
    const ok = cwTriggerBlobDownload(res.value.bytes, res.value.contentType, res.value.filename);
    setDownloadReceipt({ filename: res.value.filename, size: res.value.size });
    setNotice(ok ? `已开始下载原格式作品包 ${res.value.filename}（${res.value.size} B）。` : `已取得作品包 ${res.value.filename}（${res.value.size} B），但浏览器下载未启动。`);
  });

  const handlePreviewConfirmed = () => runOp(async () => {
    if (readOnly) return;
    if (!currentProjectId || !confirmedCheckpoint || !appliedForCurrent || !onStartTrialPlay) return;
    if (previewLockedForCurrent) return;
    if (cachedPreviewForCurrent === recoveredPreview && recoveredPreview
      && (recoveryView.current?.service !== service || recoveryView.current.key !== recoveryViewKey)) return;
    const lease = previewLease.current;
    const stillCurrent = () => Boolean(lease && previewLease.current === lease);
    if (!stillCurrent()) return;
    let target = cachedPreviewForCurrent;
    if (!target) {
      const res = await service.previewConfirmed({
        projectId: currentProjectId,
        checkpoint: confirmedCheckpoint,
        ...(appliedCopy?.workId ? { expectedWorkId: appliedCopy.workId } : {}),
        ...(projectMeta?.isBlank ? { origin: null } : origin ? { origin } : {}),
      });
      if (!stillCurrent()) return;
      if (!res.ok) {
        setError(res.error?.code === 'DSHT_CREATOR_PREVIEW_PLUGIN_NOT_ACTIVE' && !res.error?.unknown
          ? { ...res.error, message: '副本插件尚未在本进程生效，未创建试玩档。已应用副本保留；保存并正常冷启动后，从作品库选择同一副本试玩，不要再次应用。' }
          : res.error);
        if (previewKey && (res.error?.unknown || res.error?.code === 'CREATOR_PREVIEW_DISPATCHED' || service.hasDispatchedPreview?.(currentProjectId, confirmedCheckpoint))) {
          setPreviewLockedKey(previewKey);
        }
        return;
      }
      target = res.value;
    }
    if (appliedCopy?.workId && target.workId !== appliedCopy.workId) {
      setError({ code: 'CREATOR_PREVIEW_WORK_MISMATCH', message: `试玩副本标识（${target.workId}）与已应用独立副本（${appliedCopy.workId}）不一致，已拒绝打开。` });
      return;
    }
    if (origin && (
      (origin.runtimeId === target.runtimeId && origin.workId === target.workId)
      || (target.intent === 'resume' && origin.sessionId === target.sessionId)
    )) {
      setError({ code: 'CREATOR_PREVIEW_ORIGIN_COLLISION', message: '试玩回执与当前原档作品或原会话重合，来源、返回档与发布副本不可互换，已拒绝打开。' });
      return;
    }
    if (!cachedPreviewForCurrent && target.intent === 'resume' && target.sessionId && confirmedCheckpoint.candidateSha256) {
      setPreviewTarget({
        projectId: currentProjectId,
        candidateSha256: confirmedCheckpoint.candidateSha256,
        runtimeId: target.runtimeId,
        workId: target.workId,
        sessionId: target.sessionId,
        intent: 'resume',
        ...(target.title ? { title: target.title } : {}),
      });
    }
    const started = await onStartTrialPlay({
      runtimeId: target.runtimeId,
      workId: target.workId,
      intent: target.intent,
      ...(target.sessionId ? { sessionId: target.sessionId } : {}),
      title: target.title ?? appliedCopy?.title ?? projectMeta?.title,
      source: 'publication',
      stillCurrent,
    });
    if (!stillCurrent()) return;
    if (!started) setNotice('未能打开试玩新版，请查看上方状态提示。');
  });

  const handleRecoverPreview = () => {
    if (readOnly) return;
    const view = recoveryView.current;
    if (!canRecoverCurrent || !view || view.service !== service || view.key !== recoveryViewKey || view.checking) return;
    return runOp(async () => {
      view.checking = true;
      const isCurrent = () => recoveryView.current === view;
      try {
        const res = await service.recoverPreview({ ...recoveryInput, isCurrent });
        if (!isCurrent()) return;
        if (!res.ok) { setError(res.error); return; }
        setError(null);
        setNotice('已核对到原试玩存档。点击「继续试玩新版」打开该存档。');
      } finally { view.checking = false; }
    }, false);
  };

  const guidedInput = isGuidedProject && (proposal === null || isDialogueProject && !dirty);
  const diagnosisInput = Boolean(diagnoseProject && diagnoseProject === currentProjectId && proposal === null);
  const editMode = readOnly || isGuidedProject || shownDiagnosis ? 'author' : mode;
  const guideDisabled = readOnly || !guideReady || !currentGuide || (!isDialogueProject && currentGuide.drafted)
    || (isDialogueProject && (!dialogueReady || wbState?.checkpoint?.version > 0 || (receipt?.status === 'committed' && Boolean(proposal && sameConfirmationBinding(receipt.binding, proposal.binding))) || ['confirmed', 'closed'].includes(currentGuide.phase ?? '')))
    || currentGuide.busy || currentGuide.blocked || guideLocked || writeLocked || busy || shellBusy;
  const diagnosisDisabled = readOnly || !exactDiagnosisOrigin || Boolean(diagnosisDispatch) || writeLocked || busy || shellBusy;
  const showWorkbench = wbState && (!nativeLoreReady || nativeProjectCurrent);
  const composer = showWorkbench ? <OriginalWorkbenchComposer
    value={diagnosisInput ? diagnosisDraft : authorInput}
    placeholder={draftResumeInput ? '填写这次新的修稿要求，原失败回合和原稿会保留…' : readOnly ? '已确认保存稿以只读方式打开，可查看内容或关闭项目' : guidedInput ? currentGuide?.question ? '回答制作助手的开场问题…' : isDialogueProject && proposal ? '说明想怎样修改当前草稿…' : '写一句你想做的作品…'
      : diagnosisInput ? '这个原开场，哪里想请制作助手看看？' : '输入给制作助手的改稿指令（游戏外草稿，不会向当前游戏发送聊天消息）…'}
    disabled={draftResumeInput ? !canResumeDraft || busy || shellBusy : readOnly || (guidedInput ? guideDisabled : diagnosisInput ? diagnosisDisabled : writeLocked || proposal !== null || busy)}
    onChange={value => { if (diagnosisInput) setDiagnosisDraft(value); else { setAuthorInput(value); if (!guidedInput) setDirty(true); } }}
    submitDisabled={draftResumeInput ? !canResumeDraft || busy || shellBusy || !authorInput.trim() : readOnly || (guidedInput ? guideDisabled || !authorInput.trim() : diagnosisInput ? diagnosisDisabled || !diagnosisDraft.trim()
      : writeLocked || busy || selectedOriginalValueMissing || (proposal === null && !authorInput.trim()) || (editMode !== 'preserve' && selectedFields.length === 0) || (proposal !== null && editMode === 'preserve'))}
    submitLabel={draftResumeInput ? '提交新的修稿' : readOnly ? '只读项目' : guidedInput ? currentGuide?.question ? '回答制作助手' : isDialogueProject && proposal ? '请助手修改草稿' : '提交开场想法' : diagnosisInput ? '检查当前开场' : proposal === null ? '生成提案与差异预览' : '修订提案'}
    onSubmit={() => void (draftResumeInput ? handleResumeDraft() : guidedInput ? handleSendGuide() : diagnosisInput ? handleDiagnoseOpening() : handleSubmitProposal())}
    context={`当前项目：${projectMeta?.title || wbState.projectId}`}
    cancellation={pendingCurrentAuthor ? {
      action: pendingCurrentAuthor.cancelRequested ? 'read-current-author' : 'stop-current-author',
      label: pendingCurrentAuthor.cancelRequested ? '读取停止结果' : '停止本次制作',
      disabled: Boolean(currentObservation.current) || pendingCurrentAuthor.observing || shellBusy,
      onAction: () => void handleCurrentAuthorObservation(!pendingCurrentAuthor.cancelRequested),
    } : pendingAuthor ? {
      action: pendingAuthor.cancelRequested ? 'read-author-cancel' : 'cancel-author',
      label: pendingAuthor.cancelRequested ? '读取取消结果' : '取消本次制作',
      disabled: authorObservationBusy || pendingAuthor.observing || shellBusy,
      onAction: () => void handleAuthorObservation(!pendingAuthor.cancelRequested),
    } : undefined}
  /> : <OriginalWorkbenchComposer disabled placeholder="进入作者工作台后即可填写改稿指令"
    context={projectMeta ? `已选项目：${projectMeta.title || projectMeta.projectId}` : chosenWork && `当前卡：${chosenWork.title}`} />;

  // Field pages render the existing project state; they do not own a second draft or dispatch path.
  const fieldSourceCurrent = Boolean(showWorkbench && projectMeta?.projectId === currentProjectId
    && chosenWork?.runtimeId === runtimeId && projectMeta?.sourceWorkId === chosenWork?.workId
    && (!projectMeta?.sourceSessionId || origin?.runtimeId === runtimeId && origin?.workId === chosenWork?.workId
      && origin?.sessionId === projectMeta.sourceSessionId));
  const fieldWriteLocked = readOnly || busy || shellBusy || writeLocked || proposal !== null || receipt !== null
    || Boolean(guideLocked || pendingAuthor) || isGuidedProject;
  const getPageField = (id: string) => {
    const field = fieldSourceCurrent ? registry.find(row => row.fieldId === id && row.type === 'string') : null;
    const available = Boolean(field && cwHasCandidateFieldValue(wbState, field));
    return { available, value: available ? values[id] ?? '' : '',
      editable: available && !fieldWriteLocked && field.consumer?.status === 'verified'
        && Array.isArray(field.operations) && field.operations.includes('set-value') };
  };
  const getWorldbookPageFields = () => fieldSourceCurrent ? registry.filter(field => field.type === 'string'
    && typeof field.pointer === 'string' && /^\/data\/character_book\/entries\/(?:0|[1-9]\d*)\/content$/.test(field.pointer)
    && getPageField(field.fieldId).available).map(field => ({ fieldId: field.fieldId, pointer: field.pointer,
      impact: typeof field.impact === 'string' ? field.impact : '', ...getPageField(field.fieldId) })) : [];
  const setPageField = (id: string, value: string) => {
    if (!getPageField(id).editable || typeof value !== 'string') return;
    if (mode !== 'author' && authorInputScoped && authorInput.trim()) {
      const targetKey = workshopAuthorInputKey({ ...inputIdentity, mode: 'author' });
      if (targetKey) setFieldInputSource({ service, storage: draftStorage, targetKey, mode });
    }
    setMode('author'); setDirty(true);
    setSelectedFields(previous => [...new Set([...previous, id])]);
    setValues(previous => ({ ...previous, [id]: value }));
  };
  return (
    <Fragment>
    {showFields && typeof renderFields === 'function' && renderFields({
      current: fieldSourceCurrent, busy: Boolean(busy || shellBusy), getField: getPageField, setField: setPageField,
      scopeKey: fieldSourceCurrent ? JSON.stringify([runtimeId, chosenWork.workId, currentProjectId]) : 'unread',
      getWorldbookFields: getWorldbookPageFields,
      status: !fieldSourceCurrent ? '先在制作助手定位当前作品并读取独立工作副本。此页不会自动读取或修改另一张卡。'
        : fieldWriteLocked ? '当前工作副本只读或等待核对；到制作助手处理原提案与确认。原卡与原档未改写。'
          : '这里编辑同一工作副本的实际字段。继续到制作助手填写改稿说明，再预览差异与确认；原卡与原档不改写。',
    })}
    <OriginalWorkbenchShell state="ready" composer={composer} resultRevision={resultRevision} revealGuide={revealGuide} hidden={showFields}>
      <div className="od-ws-assistant-head">
        <div>
          <h2>制作助手</h2>
          <p className="od-ws-boundary-note">游戏外作者工作台 · 此处指令与确认仅作用于作品项目草稿，不会向当前游戏发送聊天消息</p>
        </div>
        <div className="od-ws-cap-group">
          <span className={`od-ws-cap-pill ${modelProposal || isDialogueProject && dialogueReady ? 'is-ready' : 'is-unmounted'}`}>
            {readOnly ? '已确认项目 · 只读' : isDialogueProject && dialogueReady ? '多轮制作助手已接入' : modelProposal ? '模型提案已授权' : '仅显式字段'}
          </span>
          <span className={`od-ws-cap-pill ${nativeLoreReady || caps.publication ? 'is-ready' : 'is-unmounted'}`}>
            {nativeLoreReady ? '原端世界书试作' : caps.publication ? '发布/导出已挂载' : '发布端口未挂载'}
          </span>
        </div>
      </div>

      {runtimeId === 'dsh-tavern' && chosenWork && !nativeOriginReady && <p className="od-ws-notice" role="status" data-ws-region="current-work-locate-guide">
        请先从《{chosenWork.title}》的游玩或存档入口打开原会话，再从游玩页进入工坊定位；不会自动选档或新建会话。
      </p>}
      {runtimeId==='dsh-tavern'&&capturedAdaptation&&capturedAdaptation.kind!=='cancelled'&&<div className="od-ws-notice" role="status" data-ws-region="captured-project">
        <p>{capturedQuestion ? '作者有一个问题，继续制作。先读取原项目，再回答当前问题。' : '长剧情改编草稿已生成。请读取原项目后核对字段差异，再决定是否确认。'}</p>
        <button type="button" className="mrs-primary" data-ws-action="open-captured-project" disabled={busy||shellBusy||Boolean(currentProjectId&&currentProjectId!==capturedAdaptation.projectId)} onClick={()=>void handleSelectProject({projectId:capturedAdaptation.projectId,cold:false,captured:true})}>{capturedQuestion ? '读取问题，继续制作' : '在工坊核对新草稿'}</button>
        {currentProjectId&&currentProjectId!==capturedAdaptation.projectId&&<p>当前另一份草稿仍打开；请先关闭它，原稿会保留。</p>}
      </div>}
      <div className="od-ws-toolbar">
        {caps.locateWork && chosenWork && (
          <button type="button" className="mrs-primary" data-ws-action="locate-current" disabled={busy || shellBusy || ((runtimeId === 'dsh-tavern' || nativeLoreReady) && !nativeOriginReady)} onClick={() => void handleLocateCurrent()}>
            定位当前作品项目
          </button>
        )}
        {!nativeLoreReady && <button type="button" className="mrs-quiet" data-ws-action="list-projects" disabled={busy || shellBusy} onClick={() => void handleListProjects()}>
          读取工坊项目列表
        </button>}
        {caps.createBlankWork && !nativeLoreReady && (
          <button type="button" className="mrs-quiet" data-ws-action="create-blank" disabled={busy || shellBusy} onClick={() => void handleCreateBlank()}>
            新建空白作品
          </button>
        )}
        {runtimeId === 'dsh-tavern' && (
          <button type="button" className="btn-secondary" data-ws-action="create-guided-blank" disabled={!guideReady || busy || shellBusy}
            title={guideReady ? undefined : '当前宿主未挂载新作引导'} onClick={() => void handleCreateBlank(true)}>
            从一句想法开始
          </button>
        )}
      </div>

      {nativeLoreReady && !nativeOriginReady && <p className="od-ws-notice" role="status">请从当前游玩的原档进入工坊，再定位这张作品。</p>}

      {authorInputError && <p className="od-ws-field-hint" role="status" data-author-input-error={authorInputError.code}>
        {authorInputError.message} <code>{authorInputError.code}</code>
      </p>}
      {authorInputRestored && <p className="od-ws-field-hint" role="status" data-author-input-restored="true">已恢复当前项目的未发送输入。</p>}
      {keepFieldInputSource && <p className="od-ws-field-hint" role="status" data-author-input-mode-source="preserved">手工字段已转为显式编辑，当前未发送说明沿原草稿保留。手动切换制作模式会读取该模式的原稿。</p>}
      {notice && <p className="od-ws-notice" role="status">{notice}</p>}
      {error && (
        <div className="mrs-error od-ws-error" role="alert">
          <strong>{error.message || '制作助手操作失败'}</strong>
          {error.code && <p><code>{error.code}</code></p>}
        </div>
      )}
      {closeAttempt && <div className="mrs-notice" role="status" data-region="od-ws-close-recovery" data-project-id={closeProjectId}>
        <p>{closeAttempt.outcome?.state === 'succeeded' ? '已核对原项目释放，请明确完成关闭。' : '原工作台关闭结果待核对，当前稿与差异保留。'}</p>
        <button type="button" className="mrs-quiet" data-ws-action="read-close-outcome" disabled={operationBusy || shellBusy}
          onClick={() => void handleReadAuthorClose()}>核对关闭工作台结果</button>
        {closeAttempt.outcome?.state === 'succeeded' && <button type="button" className="mrs-quiet" data-ws-action="complete-close" disabled={operationBusy || shellBusy}
          onClick={() => void (pendingColdProject ? handleClosePendingColdProject() : handleCloseWorkbench())}>完成关闭工作台</button>}
      </div>}
      {appliedRead && <div className="mrs-notice" role="status" data-region="od-ws-applied-copy-read" data-project-id={appliedRead.projectId}>
        <p>已核对工作副本：<code>{appliedRead.work.workId}</code> · 修订 <code>{appliedRead.work.revision}</code></p>
        <p>原生身份：<code>{appliedRead.work.nativeId}</code></p>
        <p>记录的原档：<code>{appliedRead.returnTarget.workId}</code> · <code>{appliedRead.returnTarget.sessionId}</code></p>
        <p>当前是只读核对，未打开试玩存档。</p>
      </div>}
      {pendingColdProject && <div className="mrs-notice" role="status">
        <p>《{pendingColdProject.title || pendingColdProject.projectId}》的冷开结果待核对，不会重复打开。</p>
        <button type="button" className="mrs-quiet" data-ws-action="read-pending-cold-project" disabled={busy || shellBusy}
          onClick={() => void handleSelectProject({ ...pendingColdProject, cold: false })}>读取冷开项目状态</button>
        <button type="button" className="mrs-quiet" data-ws-action="close-pending-cold-project" disabled={busy || shellBusy}
          onClick={() => void handleClosePendingColdProject()}>关闭待核对项目</button>
      </div>}

      {Array.isArray(projects) && projects.length > 0 && !wbState && (
        <WorkshopProjectList projects={projects} projectId={projectMeta?.projectId} busy={busy || shellBusy} runtimeId={runtimeId}
          caps={caps} service={service} draftResumeReady={draftResumeReady} isConfirmedColdEdit={isConfirmedColdEdit}
          appliedReadInput={appliedReadInput} onSelect={handleSelectProject} onReadApplied={handleReadAppliedCopy} />
      )}
      {draftDiagnosticsReady && activeKey.service === service && activeKey.runtimeId === runtimeId &&
        <WorkshopDraftDiagnostics drafts={corruptedDrafts} />}

      {projectMeta && !wbState && !projectMeta.readOnly && (
        <div className="od-ws-enter-card">
          <p>
            已选项目：<strong>{projectMeta.title || projectMeta.projectId}</strong>（<code>{projectMeta.projectId}</code>）
          </p>
          <button
            type="button"
            className="mrs-primary"
            data-ws-action="enter-workbench"
            disabled={busy || !projectMeta.checkpoint}
            onClick={() => void handleEnterWorkbench()}
          >
            进入作者工作台
          </button>
        </div>
      )}

      {isDialogueProject ? currentGuide?.conversation?.map((row, index, rows) => (
        <OriginalWorkbenchGuideMessage key={index} role={row.role}
          region={row.kind === 'question' && index === rows.length - 1 ? 'od-ws-opening-question' : undefined}>
          {row.kind === 'draft' ? '已生成作品草稿，见下方差异。' : row.kind === 'manual-revision' ? '已手工修订当前字段。' : row.text}
        </OriginalWorkbenchGuideMessage>
      )) : <>
        {currentGuide?.brief && <OriginalWorkbenchGuideMessage role="user">{currentGuide.brief}</OriginalWorkbenchGuideMessage>}
        {currentGuide?.question && <OriginalWorkbenchGuideMessage role="assistant" region="od-ws-opening-question">{currentGuide.question.text}</OriginalWorkbenchGuideMessage>}
        {currentGuide?.answer && <OriginalWorkbenchGuideMessage role="user">{currentGuide.answer}</OriginalWorkbenchGuideMessage>}
      </>}
      {readOnly && currentGuide?.recovered === true && <div data-region="od-ws-persisted-author-inputs">
        <p className="od-ws-fields-title">已保存的作者输入</p>
        <p className="od-ws-field-hint">原提问与独立回答未保存；以下为项目记录中的作者原文。</p>
        {currentGuide.persistedAuthorInputs?.map((row, index) => <OriginalWorkbenchGuideMessage key={index} role="user">
          <span className="od-ws-field-hint">{row.mode}</span><p>{row.text}</p>
        </OriginalWorkbenchGuideMessage>)}
      </div>}
      {shownDiagnosis && <OriginalWorkbenchGuideMessage role="assistant" region="od-ws-opening-diagnosis">
        <p>{shownDiagnosis.finding}</p>
        <p>原开场：「{shownDiagnosis.evidence}」</p>
      </OriginalWorkbenchGuideMessage>}

      {showWorkbench && (
        <div className="od-ws-workbench" data-region="od-workshop-assistant-workbench" data-project-id={wbState.projectId}>
          <div className="od-ws-wb-meta">
            <span>项目：<code>{wbState.projectId}</code></span>
            <span>检查点：<code>seq:{String(wbState.checkpoint?.sequence ?? 0)} / v:{String(wbState.version ?? 0)}</code></span>
            <span className="od-ws-flag-pill">{readOnly ? '已确认 · 只读冷开' : nativeLoreReady
              ? nativePublication?.status === 'published' ? '独立试作已入库' : nativePublication?.status === 'locked' ? '入库结果待核对' : '尚未入库'
              : appliedForCurrent ? '已应用到独立副本' : '未应用到原生库'}</span>
            <span className="od-ws-flag-pill">{wbState.runtimeVerified ? '已运行验证' : '未运行验证'}</span>
            {projectMeta?.isBlank && !readOnly && <span className="od-ws-flag-pill is-accent">空白建卡（6 项核心字段）</span>}
          </div>
          {chosenWork && projectMeta?.sourceWorkId
            && chosenWork.workId !== projectMeta.sourceWorkId
            && chosenWork.workId !== appliedCopy?.workId && (
              <p className="od-ws-notice" role="status">
                当前工作台打开的是《{projectMeta.title || projectMeta.projectId}》（<code>{projectMeta.sourceWorkId}</code>），与左侧选中的《{chosenWork.title}》（<code>{chosenWork.workId}</code>）不同；如需改稿新作品，请先关闭或重新定位当前作品项目。
              </p>
            )}

          {(writeLocked || Boolean(wbState?.uncertainty) || isDialogueProject && currentGuide?.blocked && currentGuide?.lastFailure?.unknown === true) && (
            <div className="mrs-notice od-ws-lock-banner" role="alert">
              <p>上一次提交结果尚未确认，已锁定后续写入（不自动重试）。请核对未知提交或重新读取状态。</p>
              <div className="od-ws-action-row">
                <button type="button" className="mrs-primary" data-ws-action="reconcile" disabled={busy} onClick={() => void handleReconcile()}>核对未知提交</button>
                <button type="button" className="mrs-quiet" data-ws-action="reload" disabled={busy} onClick={() => void handleReloadState()}>重新读取状态</button>
              </div>
            </div>
          )}

          {draftTimelineReady && <div className="od-stack" data-region="od-ws-timeline-panel">
            <WorkshopDraftTimeline timeline={timelineResult?.timeline ?? null}
              busy={busy || shellBusy || Boolean(guideUnresolved)} readOnly={readOnly}
              onRefresh={handleReadDraftTimeline}
              onCreateRollback={!writeLocked && !proposal && !guideUnresolved && typeof service?.rollbackDraftTimeline === 'function'
                ? handleDraftRollback : undefined}
              recovery={timelineResult?.timeline?.recovery}
              onNewRevision={canResumeDraft ? handlePrepareDraftResume : undefined} />
            {draftResumeInput && <div className="od-ws-action-row" role="status">
              <span>新的修稿输入已打开，尚未发送。</span>
              <button type="button" className="mrs-quiet" disabled={busy || shellBusy} onClick={() => setDraftResumeInput(false)}>返回原稿与失败输入</button>
            </div>}
            {timelineFailure && <div role="alert" className="mrs-error" data-region="od-ws-timeline-error">
              <p>{timelineFailure.message}</p><code>{timelineFailure.code}</code>
            </div>}
          </div>}

          {isGuidedProject && <div data-region="od-ws-opening-guide" aria-label="新作引导对话">
            {guideUnresolved && !proposal && <p className="od-ws-notice" role="status">{isDialogueProject
              ? '本笔作者结果仍待核对；可读取状态，不会重复发送。'
              : '上一次作者请求已派发或回执未明；可读取状态，不会重复发送。'}</p>}
            {knownDialogueRecoveryMessage && <p className="od-ws-notice" role="status">{knownDialogueRecoveryMessage}</p>}
            <button type="button" className="mrs-quiet" data-ws-action="reload-opening-guide" disabled={!(guideReady || (readOnly && caps.confirmedProjectOpen)) || busy || shellBusy}
              onClick={() => void (readOnly ? runOp(async () => { await reloadGuide(currentProjectId); }) : handleReadGuide())}>{readOnly ? '读取保存的作者输入' : '读取新作引导状态'}</button>
          </div>}

          {!readOnly && !isGuidedProject && runtimeId === 'dsh-tavern' && origin && !projectMeta?.isBlank && <div className="od-ws-action-row">
            {!diagnosisInput && <button type="button" className="btn-secondary" data-ws-action="open-opening-diagnosis"
              disabled={diagnosisDisabled || Boolean(proposal)} title={diagnosisReady ? undefined : '当前宿主未挂载开场诊断'}
              onClick={() => { if (diagnoseProject !== currentProjectId) setDiagnosisDraft(''); setDiagnoseProject(currentProjectId); }}>诊断当前卡的开场</button>}
            {diagnosisInput && <button type="button" className="mrs-quiet" disabled={busy} onClick={() => setDiagnoseProject(null)}>返回字段编辑</button>}
            {exactDiagnosisOrigin && <button type="button" className="mrs-quiet" data-ws-action="read-opening-diagnosis"
              disabled={busy || shellBusy} onClick={() => void handleReadDiagnosis()}>读取开场诊断</button>}
            {diagnosisDispatch === 'locked' && <p className="od-ws-notice" role="status">上一次诊断已派发或回执未明；可读取结果，不会重复发送。</p>}
          </div>}

          {readOnly && <div className="od-ws-fields" data-region="od-ws-confirmed-fields">
            <p className="od-ws-fields-title">已确认保存稿（只读）</p>
            {registry.map((field: any) => <div key={field.fieldId} className="od-ws-field-row" data-field-id={field.fieldId}>
              <label className="od-ws-field-label"><span><strong>{cwFieldLabel(field.fieldId).label}</strong> <code>{field.fieldId}</code></span>
                <textarea rows={2} readOnly aria-label={cwFieldLabel(field.fieldId).label} value={cwFormatValue(field.currentValue)} />
              </label>
            </div>)}
          </div>}
          {!readOnly && ((!isGuidedProject && !diagnosisInput) || proposal !== null) && <div className="od-ws-composer">
            {!isGuidedProject && !shownDiagnosis && <label className="od-ws-field-label">
              <span>提案方式</span>
              <select
                value={mode}
                disabled={writeLocked || proposal !== null || busy}
                onChange={event => { setFieldInputSource(null); setMode(event.target.value as 'model' | 'author' | 'preserve'); setDirty(true); }}
              >
                {modelProposal && <option value="model">制作助手模型提案（生成差异预览，不直接写盘）</option>}
                <option value="author">显式字段编辑</option>
                <option value="preserve">保持记录（不改字段）</option>
              </select>
            </label>}

            {editMode !== 'preserve' && (
              <div className="od-ws-fields" data-region="od-ws-fields">
                <p className="od-ws-fields-title">
                  {editMode === 'model'
                    ? (proposal !== null ? '可在下方直接微调模型提案的字段值，再点击「修订提案」更新差异：' : '选择交由制作助手改写的已验证字段：')
                    : '选择并编辑已验证字段：'}
                </p>
                {registry.map((field: any) => {
                  const editable = !writeLocked && field.consumer?.status === 'verified'
                    && Array.isArray(field.operations) && field.operations.includes('set-value');
                  const missingOriginal = needsOriginalValue(field);
                  const showEditor = !missingOriginal && (editMode === 'author' || (editMode === 'model' && proposal !== null));
                  const checked = selectedFields.includes(field.fieldId);
                  const meta = cwFieldLabel(field.fieldId);
                  const fieldHint = meta.hint || (typeof field.impact === 'string' && field.impact.trim() ? field.impact.trim() : undefined);
                  return (
                    <div key={field.fieldId} className="od-ws-field-row" data-field-id={field.fieldId}>
                      <label className="od-ws-field-check">
                        <input
                          type="checkbox"
                          disabled={!editable || proposal !== null || busy}
                          checked={checked}
                          onChange={event => {
                            const on = event.target.checked;
                            setDirty(true);
                            setSelectedFields(prev => on ? [...new Set([...prev, field.fieldId])] : prev.filter(id => id !== field.fieldId));
                          }}
                        />
                        <span><strong>{meta.label}</strong> <code>{field.fieldId}</code> <small>[{field.type}]</small></span>
                      </label>
                      {fieldHint && <p className="od-ws-field-hint">{fieldHint}</p>}
                      {checked && missingOriginal && <p className="od-ws-field-hint" role="status">
                        尚未读取到原值。请点「重新读取状态」，或取消选择此字段。
                      </p>}
                      {checked && showEditor && field.type === 'string' && (
                        <textarea
                          rows={2}
                          disabled={!editable || busy}
                          value={values[field.fieldId] ?? ''}
                          onChange={event => { setDirty(true); setValues(prev => ({ ...prev, [field.fieldId]: event.target.value })); }}
                        />
                      )}
                      {checked && showEditor && field.type === 'number' && (
                        <input
                          type="number"
                          disabled={!editable || busy}
                          value={values[field.fieldId] ?? ''}
                          onChange={event => { setDirty(true); setValues(prev => ({ ...prev, [field.fieldId]: event.target.value })); }}
                        />
                      )}
                      {checked && showEditor && field.type === 'boolean' && (
                        <label className="od-ws-inline-bool">
                          <input
                            type="checkbox"
                            disabled={!editable || busy}
                            checked={values[field.fieldId] === true}
                            onChange={event => { setDirty(true); setValues(prev => ({ ...prev, [field.fieldId]: event.target.checked })); }}
                          />
                          <span>{values[field.fieldId] === true ? 'true' : 'false'}</span>
                        </label>
                      )}
                      {checked && showEditor && (field.type === 'array' || field.type === 'object') && (
                        <textarea
                          rows={3}
                          placeholder="JSON"
                          disabled={!editable || busy}
                          value={values[field.fieldId] ?? ''}
                          onChange={event => { setDirty(true); setValues(prev => ({ ...prev, [field.fieldId]: event.target.value })); }}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            )}

          </div>}

          {!readOnly && proposal !== null && <OriginalWorkbenchResult>
            <OriginalWorkbenchDiff
              key={`${wbState.projectId}:${proposal.binding?.digest ?? ''}`}
              summary="差异预览（确认前不写入）"
              bindingDigest={proposal.binding?.digest ?? ''}
              actions={<div className="od-ws-diff-actions od-fill">
                <button
                  type="button"
                  className="btn-primary"
                  data-ws-action="confirm"
                  disabled={dirty || writeLocked || busy}
                  onClick={() => void handleConfirmProposal()}
                >
                  确认提案
                </button>
                <input
                  type="text"
                  aria-label="拒绝原因"
                  placeholder="填写拒绝原因…"
                  value={rejectReason}
                  disabled={writeLocked || busy}
                  onChange={event => setRejectReason(event.target.value)}
                />
                <button
                  type="button"
                  className="btn-secondary"
                  data-ws-action="reject"
                  disabled={dirty || writeLocked || busy || !rejectReason.trim()}
                  onClick={() => void handleRejectProposal()}
                >
                  拒绝提案
                </button>
              </div>}
            >
              {Array.isArray(proposal.differences) && proposal.differences.length > 0 ? proposal.differences.map((diff: any) => (
                <OriginalWorkbenchDiffField key={diff.fieldId} fieldId={diff.fieldId}
                  label={`${cwFieldLabel(diff.fieldId).label} (${diff.fieldId})`}
                  before={cwFormatValue(diff.before)} after={cwFormatValue(diff.after)} />
              )) : <p>本次提案未改变字段内容。</p>}
              {dirty && <p className="od-ws-field-hint">输入已修改，请先修订提案后再确认。</p>}
            </OriginalWorkbenchDiff>
          </OriginalWorkbenchResult>}

          {!readOnly && isConfirmedCurrent && (
            <div className="od-ws-publish-card" data-region="od-ws-publication">
              <h3>已确认修订 · 发布与试玩</h3>
              {nativeLoreReady ? (
                nativePublication?.status === 'published' ? (
                  <div className="od-ws-applied-block">
                    <p className="od-ws-target-meta">已入库独立试作：<code>{nativePublication.value.trialTarget.workId}</code> · 原卡与原档保持不变</p>
                    <div className="od-ws-action-row">
                      <button type="button" className="mrs-primary" data-ws-action="preview-native-lore"
                        disabled={busy || shellBusy || !onStartTrialPlay} onClick={() => void handlePreviewNativeLore()}>试玩新版（独立新会话）</button>
                    </div>
                  </div>
                ) : nativePublication ? (
                  <div className="od-ws-applied-block">
                    <p role="status">{nativePublication.status === 'pending' ? '正在等待原端入库回执。' : nativePublication.status === 'different'
                      ? '此项目已有另一确认稿入库，本稿不会覆盖或重新导入。' : canReadNativeLore
                        ? '入库结果未明。可核对本次回执，不会重新导入。' : '试作入库未取得可用回执。请核对原端作品库，不会重新导入。'}</p>
                    {canReadNativeLore && <div className="od-ws-action-row">
                      <button type="button" className="mrs-quiet" data-ws-action="read-native-lore-publication" disabled={busy || shellBusy}
                        onClick={() => void handleReadNativeLore()}>核对入库结果</button>
                    </div>}
                  </div>
                ) : (
                  <div className="od-ws-action-row">
                    <button type="button" className="mrs-primary" data-ws-action="publish-native-lore"
                      disabled={busy || shellBusy} onClick={() => void handlePublishNativeLore()}>入库为独立试作</button>
                    <span className="od-ws-field-hint">不覆写原卡与原档，也不会自动开始试玩。</span>
                  </div>
                )
              ) : !caps.publication ? (
                <p role="status">
                  项目修订已确认（<code>applied: false</code> · <code>runtimeVerified: false</code>）。当前宿主尚未挂载原生发布与导出端口，原卡与原档保持不变。
                </p>
              ) : !appliedForCurrent ? (
                alreadyDispatched ? (
                  <div className="od-ws-applied-block">
                    <p role="status">本次应用已派发，结果待核对；不会重复应用或自动试玩。</p>
                    <div className="od-ws-action-row">
                      <button type="button" className="mrs-quiet" data-ws-action="read-apply-result"
                        disabled={busy || shellBusy || !canReadApplyResult} onClick={() => void handleReadApplyResult()}>核对应用结果</button>
                    </div>
                  </div>
                ) : (
                  <div className="od-ws-action-row">
                    <button
                      type="button"
                      className="mrs-primary"
                      data-ws-action="apply-confirmed"
                      disabled={busy || shellBusy}
                      onClick={() => void handleApplyConfirmed()}
                    >
                      应用到独立副本
                    </button>
                    <span className="od-ws-field-hint">只写入独立工作副本，不覆写原卡与原档；每个项目仅派发一次。</span>
                  </div>
                )
              ) : (
                <div className="od-ws-applied-block">
                  <p className="od-ws-target-meta">
                    已应用独立副本：<code>{appliedCopy?.workId}</code>
                    {appliedCopy?.revision ? <> · 修订 <code>{appliedCopy.revision}</code></> : null}
                    {' · '}原卡与原档保持不变
                  </p>
                  <div className="od-ws-action-row">
                    <button
                      type="button"
                      className="mrs-primary"
                      data-ws-action="preview-confirmed"
                      disabled={busy || shellBusy || previewLockedForCurrent}
                      onClick={() => void handlePreviewConfirmed()}
                    >
                      {cachedPreviewForCurrent ? '继续试玩新版（已建副本会话）' : '试玩新版（独立副本）'}
                    </button>
                    {canRecoverCurrent && (
                      <button type="button" className="mrs-quiet" data-ws-action="recover-preview"
                        disabled={busy || shellBusy} onClick={() => void handleRecoverPreview()}>
                        核对原试玩档
                      </button>
                    )}
                    <button
                      type="button"
                      className="mrs-quiet"
                      data-ws-action="download-confirmed"
                      disabled={busy || shellBusy}
                      onClick={() => void handleDownloadConfirmed()}
                    >
                      导出原 .dshcard
                    </button>
                  </div>
                  {previewLockedForCurrent && (
                    <p role="alert">本次试玩请求已发送，当前项目不再重复开局。请按错误提示处理，或核对原回执和作品库。</p>
                  )}
                  {downloadReceipt && (
                    <p className="od-ws-field-hint" data-download-file={downloadReceipt.filename}>
                      已导出：{downloadReceipt.filename}（{downloadReceipt.size} B）
                    </p>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="od-ws-wb-footer">
            <button type="button" className="mrs-quiet" data-ws-action="reload" disabled={busy} onClick={() => void handleReloadState()}>重新读取状态</button>
            <button type="button" className="mrs-quiet" data-ws-action="close" disabled={busy || writeLocked} onClick={() => void handleCloseWorkbench()}>关闭工作台</button>
            {caps.closeOutcomeQuery && !closeAttempt && !service.canQueryAuthorClose?.(currentProjectId) && <p className="od-ws-field-hint">当前项目未取得关闭核对所需的准确原来源；仍可按原接口关闭。</p>}
          </div>
        </div>
      )}
    </OriginalWorkbenchShell>
    </Fragment>
  );
}

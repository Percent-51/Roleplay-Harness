import { receivedCreatorOwnerError } from './creator-owner-ipc.candidate.mjs';
import { isDeepStrictEqual } from 'node:util';
import { dshBlankCreatorSource } from './creator-new-work.candidate.mjs';
import { createDshOpeningGuideProject } from './creator-opening-guide.candidate.mjs';
import { createDshAuthorDialogueProject, isDshAuthorDialogueReply } from './creator-author-dialogue.candidate.mjs';
import { bindCreatorProjectToNativeOwner } from './creator-project-publication.candidate.mjs';
import { createProjectDraftTimeline } from './author-draft-timeline-project.mjs';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { basename, join } from 'node:path';
import { createBoundedProjectIO } from '../../client/creator-panel/src/host/bounded-project-io.mjs';
import { captureDshDialogueDraft, writeClosedDshDialogueDraft, consumeDshDialogueDraft,
  dshDialogueProjectRoot, validateDshDialogueDraftSnapshot } from './creator-dialogue-draft-resume.candidate.mjs';
import { validateDshAuthorCancelledReceipt, publicDshAuthorCancellation, validateDshAuthorFailedReceipt } from './creator-author-cancel-parent.mjs';
export { discoverDshAuthorDialogueDrafts } from './creator-dialogue-draft-resume.candidate.mjs';

const authorFlow = 'opening-guide@1';
const fail = (code, message) => { throw Object.assign(new Error(message), { code }); };
const isBlank = value => value?.kind === 'new' && value.nativeSource === null && value.returnTarget === null;
const noRawProposal = async () => fail('DSHT_OPENING_GUIDE_INPUT', '此项目从自然语言入口起草；已有草稿请审改差异');

/** Trusted host port, deliberately separate from ordinary blank and current-card projects. */
export async function openGuidedBlankDshCreatorProject({ native, projectRoot, io, authorize, dialogue = false,
  draftResume = false, resume = null, authorCancel = false } = {}) {
  if (typeof native?.withReservation !== 'function' || typeof authorize !== 'function') {
    throw new TypeError('Opening guide requires the trusted native owner and project authorization');
  }
  const selectedFlow = dialogue ? 'opening-dialogue@1' : authorFlow;
  const cancellationConfigured = dialogue && authorCancel === true;
  const cancellationReady = () => cancellationConfigured && native.capabilities?.authorCancel === true && native.capabilities?.openingDialogue === true;
  const ready = () => (!dialogue || native.capabilities?.openingDialogue === true) && native.capabilities?.source === true && native.capabilities?.author === true && native.capabilities?.openingGuide === true;
  const allowed = (operation, projectId = null) => {
    if (authorize({ operation, projectId, origin: null }) !== true) fail('CREATOR_PROJECT_FORBIDDEN', '当前作者无权操作此开场项目');
  };
  if (!ready()) fail('DSHT_OPENING_GUIDE_UNAVAILABLE', '原生开场引导未就绪');
  if (draftResume && (!dialogue || native.capabilities?.unconfirmedDialogueResume !== true))
    fail('CREATOR_OWNER_UNAVAILABLE', '原生未提供自然草稿恢复');
  allowed('open');

  return native.withReservation(null, async lease => {
    const observed = await lease.request({ operation: 'source', kind: 'new' });
    if (!isBlank(observed) || !isDeepStrictEqual(observed.creator, dshBlankCreatorSource())) {
      fail('CREATOR_BLANK_SOURCE_INVALID', '原生未提供无原档的六字段空白来源');
    }
    allowed('open');
    let verifiedFailure = null;
    if (resume?.snapshot.failure) {
      const verified = await lease.request({operation:'read-failed-draft',projectId:resume.snapshot.projectId,
        descriptionId:null,witness:resume.snapshot.failure});
      if (!isDeepStrictEqual(verified,resume.snapshot.failure)) fail('DSHT_AUTHOR_FAILED_COLD_SCOPE','原失败读回不符');
      verifiedFailure = structuredClone(verified);
    }
    let description, lastAttempt = resume?.snapshot.failure?.draftScope.turn ?? (resume ? 'dialogue-completed' : null), occupied = false,
      dialogueStep = resume ? resume.snapshot.guide.sequence + 1 : 1,
      activeAuthor = null, lastCancelled = null, lastCancelledGuard = null;
    const dialog = (dialogue ? createDshAuthorDialogueProject : createDshOpeningGuideProject)({ dataRoot: projectRoot, io,
      ...(draftResume && !resume && { projectId: basename(projectRoot) }),
      assertCurrent: ({ operation, projectId }) => allowed(operation, projectId),
      ...(resume && { resume: { snapshot: resume.snapshot, consume: () => consumeDshDialogueDraft(projectRoot, resume.snapshot),
        ...(resume.snapshot.proposal === null && {restoreEmpty(scope) {
          validateDshDialogueDraftSnapshot(resume.snapshot);
          if (resume.snapshot.contract !== 'dsh-author-dialogue-draft-resume@2' || !verifiedFailure ||
            !isDeepStrictEqual(verifiedFailure,resume.snapshot.failure) || scope.projectId !== resume.snapshot.projectId ||
            scope.sessionId !== resume.snapshot.sessionId || !isDeepStrictEqual(scope.checkpoint,resume.snapshot.checkpoint) ||
            verifiedFailure.projectId !== scope.projectId || verifiedFailure.draftScope.sessionId !== scope.sessionId ||
            !isDeepStrictEqual(verifiedFailure.draftScope.checkpoint,scope.checkpoint))
            fail('DSHT_AUTHOR_FAILED_COLD_SCOPE','无稿恢复须同已核私有失败的项目、编辑Session与完整检查点。');
          return true;
        }}) } }),
      ...(cancellationConfigured && { allowCancellation: true }),
      async call(agentId, messages, { turn, draftScope, onDispatch, onCancelled, onFailed, resumeDraft }) {
        if (agentId !== 'creator-document' || !ready()) fail('DSHT_OPENING_GUIDE_UNAVAILABLE', '原生开场引导未就绪');
        const maySend = dialogue
          ? (lastAttempt === null || lastAttempt === 'dialogue-completed' || lastAttempt === 'dialogue-cancelled' ||
            resumeDraft && lastAttempt === resumeDraft.failedTurn && native.capabilities?.authorDraftResume === true) &&
            turn === `dialogue:${dialogueStep}` && typeof onDispatch === 'function'
          : (lastAttempt === null && turn === 'brief') || (lastAttempt === 'question-received' && turn === 'answer');
        if (!maySend) {
          fail('DSHT_OPENING_GUIDE_TURN', '这次制作已派发，请核对原结果，不重复请求');
        }
        return native.withReservation(null, async authorLease => {
          allowed('model', projectId);
          if (cancellationConfigured && (!cancellationReady() || typeof authorLease.observeAuthorCancellation !== 'function' ||
              typeof authorLease.assertAuthorCancellationGeneration !== 'function' || typeof onCancelled !== 'function'))
            fail('DSHT_AUTHOR_CANCEL_UNAVAILABLE', '本次原作者没有同租约取消接口');
          lastAttempt = turn;lastCancelled = null;lastCancelledGuard = null;
          const captured = { lease: authorLease, turn };activeAuthor = captured;
          try {
            if (dialogue) onDispatch();
            const result = await authorLease.request({ operation: 'author', projectId, descriptionId: description.descriptionId,
              openingGuideTurn: turn, messages, ...(draftScope && {draftScope}), ...(resumeDraft&&{resumeDraft}) });
            allowed('model', projectId);
            if (typeof result?.text !== 'string' || !result.text.trim()) fail('CREATOR_MODEL_REPLY_INVALID', '原作者没有返回已完成的文本');
            return result.text;
          } catch (error) {
            if (dialogue && error.authorFailure && typeof onFailed === 'function') {
              try {
                allowed('model', projectId);
                const proof = validateDshAuthorFailedReceipt(error.authorFailure, error,
                  { projectId, descriptionId: description.descriptionId, turn });
                // This is the same author request/lease, not a fresh status query.
                if (typeof authorLease.assertAuthorFailureGeneration !== 'function')
                  fail('DSHT_AUTHOR_FAILURE_UNCONFIRMED', '原父端缺本次作者代际见证');
                authorLease.assertAuthorFailureGeneration();onFailed(proof, error);
              } catch (verificationError) {
                Object.defineProperty(error, 'authorFailureVerificationError', { value: verificationError, configurable: true });
              }
            }
            if (cancellationConfigured && error.code === 'DSHT_CREATOR_AUTHOR_CANCELLED') {
              try {
                allowed('model', projectId);
                if (!cancellationReady()) fail('DSHT_AUTHOR_CANCEL_UNAVAILABLE', '原取消能力已改变');
                const receipt = await authorLease.observeAuthorCancellation('read-author-cancel', turn);
                const proof = validateDshAuthorCancelledReceipt(receipt, { projectId, descriptionId: description.descriptionId, turn });
                allowed('model', projectId);authorLease.assertAuthorCancellationGeneration();
                lastCancelledGuard = authorLease.assertAuthorCancellationGeneration;onCancelled(proof, error);
              } catch (verificationError) {
                Object.defineProperty(error, 'cancellationVerificationError', { value: verificationError, configurable: true });
              }
            }
            throw error;
          } finally { if (activeAuthor === captured) activeAuthor = null; }
        });
      },
    });
    const { projectId } = dialog;
    const resumeDescriptionId = resume ? randomUUID() : null;
    let historicalFailureRestored = false;
    const build = () => {
      if (!isBlank(description) || description.projectId !== projectId || typeof description.descriptionId !== 'string' ||
          !description.descriptionId || description.authorFlow !== selectedFlow || !isDeepStrictEqual(description.creator, observed.creator)) {
        fail('CREATOR_BLANK_SOURCE_CHANGED', '原生绑定没有确认本次引导项目与来源');
      }
      allowed('open', projectId);
      if (resume?.snapshot.failure && !historicalFailureRestored) {
        dialog.workbench.restoreFailedDraft(receivedCreatorOwnerError(description.restoredFailure));
        historicalFailureRestored = true;
      }
      // The desk can only authorize a specific author dispatch after it has
      // this project ID. Opening a project has not dispatched author work.
      const wb = dialog.workbench;
      const publication = bindCreatorProjectToNativeOwner({ native, descriptionId: description.descriptionId, origin: null, authorize,
        session: { ...dialog.project, close: dialog.close, propose: noRawProposal,
          revise: wb.revise, reject: wb.reject, confirm: wb.confirm, reconcile: wb.reconcile } });
      const exclusive = (task, recoverPending = false) => async (...args) => {
        if (occupied || native.awaitingNative && !recoverPending) fail('CREATOR_PROJECT_BUSY', '工坊正在等原作者或原操作回执');
        occupied = true;
        try { return await task(...args); }
        finally { occupied = false; }
      };
      const submit = async input => {
        const result = await wb.submit(input);
        if (dialogue) {
          lastAttempt = result.kind === 'cancelled' ? 'dialogue-cancelled' : 'dialogue-completed';
          lastCancelled = result.kind === 'cancelled' ? { turn: result.turn, status: 'cancelled', cancelRequested: true } : null;
          dialogueStep++;
        }
        else if (result.kind === 'question') lastAttempt = 'question-received';
        return result;
      };
      const reconcileDialogue=async(...args)=>{
        const result=await wb.reconcile(...args);
        const turn=dialogue?dialog.getReconciledDialogueTurn?.():null;
        if(dialogue&&turn===`dialogue:${dialogueStep}`&&lastAttempt===turn){
          lastAttempt='dialogue-completed';dialogueStep++;
        }
        return result;
      };
      let closeResult, closeFailure, closeSnapshot = null;
      const close = async () => {
        if (closeFailure) throw closeFailure;
        if (closeResult) return closeResult;
        if (draftResume && !publication.isNativeRevoked()) {
          const { state, guide } = await wb.getState();
          const failure = wb.captureFailedDraft?.();
          if (failure) {
            const verified = await native.withReservation(null, async ownerLease => ownerLease.request({operation:'read-failed-draft',
              projectId,descriptionId:description.descriptionId,witness:failure}));
            closeSnapshot = captureDshDialogueDraft(state, guide, verified);
          } else closeSnapshot = captureDshDialogueDraft(state, guide);
          if (closeSnapshot?.contract !== 'dsh-author-dialogue-draft-resume@2' && closeSnapshot && (!['dialogue-completed', 'dialogue-cancelled'].includes(lastAttempt) || dialogueStep !== guide.sequence + 1))
            fail('RESUME_INVALID', '原作者回合尚未明确结算');
        }
        const result = await publication.close();
        try { if (closeSnapshot) writeClosedDshDialogueDraft(projectRoot, closeSnapshot); }
        catch (error) { closeFailure = error; throw error; }
        closeResult = { ...result, ...(closeSnapshot && { resumable: true }) };
        return closeResult;
      };
      const observeCancellation = async (operation, turn) => {
        allowed(operation, projectId);const captured = activeAuthor;
        if (operation === 'read-author-cancel' && cancellationReady() && !captured && !occupied && lastCancelled?.turn === turn) {
          lastCancelledGuard();return Object.freeze({ ...lastCancelled });
        }
        if (!cancellationReady() || !captured || captured.turn !== turn) fail('DSHT_AUTHOR_CANCEL_STALE', '本项目没有该在途作者回合');
        const result = await captured.lease.observeAuthorCancellation(operation, turn);
        allowed(operation, projectId);
        if (activeAuthor !== captured) fail('DSHT_AUTHOR_CANCEL_STALE', '该作者观察未在原在途回合内返回');
        if (result?.projectId !== projectId || result?.descriptionId !== description.descriptionId || result?.turn !== turn)
          fail('DSHT_AUTHOR_CANCEL_SCOPE', '原取消回执不属于本项目回合');
        return publicDshAuthorCancellation(result);
      };
      const timeline = createProjectDraftTimeline({ projectRoot, io, sourceDocument: observed.creator.source.document,
        session: dialog.project, getState: async () => {
          const state = await publication.workbench.getState();
          const current = (await wb.getState()).state;
          if (!isDeepStrictEqual(state.checkpoint, current.checkpoint)) fail('CHECKPOINT_STALE', '读取期间项目已变化。');
          return current;
        }, assertCurrent: () => allowed('state', projectId) });
      const resumeTasks = new Map();
      return Object.freeze({ projectId, title: '新人物', ...(draftResume && { resumable: true }),
        getDraftTimeline: exclusive(async () => {
          const value = await timeline.read();
          const { state, guide } = await wb.getState();
          if (!isDeepStrictEqual(value.checkpoint, state.checkpoint)) fail('CHECKPOINT_STALE', '读取恢复状态期间项目已变化。');
          const suppliedRecovery = dialogue && native.capabilities?.authorDraftResume === true ? wb.getDraftRecovery?.() : null;
          const recovery = suppliedRecovery ?? (guide.blocked === true ? {
            state: guide.lastFailure?.unknown === false && guide.lastFailure?.commitStatus === 'not_committed'
              ? 'failed-draft-preserved' : 'awaiting-original-result',
            canStartNewRequest: false,
            message: guide.lastFailure?.unknown === false && guide.lastFailure?.commitStatus === 'not_committed'
              ? '本次修稿失败，原稿保留。可以手工修订；此宿主尚未提供同项目新请求续修入口。'
              : '原修稿结果或释放尚待核对，保留本次原错误与稿，不会重新请求模型。',
          } : { state: 'ready', canStartNewRequest: false,
            message: state.version > 0 ? '可比较历史并创建手工回滚提案。' : '可沿原自然作者入口继续审改。' });
          return { ...value, timeline: Object.freeze({ ...value.timeline, recovery: Object.freeze(recovery) }) };
        }),
        ...(dialogue&&native.capabilities?.authorDraftResume===true&&{
        readDraftResumeResult(input){
          allowed('state',projectId);
          const prior=resumeTasks.get(input.resumeRef);
          if(!prior)return null;
          if(!isDeepStrictEqual(prior.input,input))fail('DSHT_AUTHOR_DRAFT_RESUME_SCOPE','已登记的恢复引用不能改变输入。');
          return {task:prior.task};
        },
        resumeAuthorDraft(input){
          const prior=resumeTasks.get(input.resumeRef);
          if(prior){allowed('state',projectId);if(!isDeepStrictEqual(prior.input,input))fail('DSHT_AUTHOR_DRAFT_RESUME_SCOPE','已登记的恢复引用不能改变输入。');return prior.task;}
          allowed('model',projectId);
          if(native.awaitingNative||activeAuthor||occupied)fail('CREATOR_PROJECT_BUSY','原作者或工坊操作尚未结束。');
          const recovery=wb.getDraftRecovery();
          if(recovery.resume?.failedTurn===input.failedTurn)dialogueStep=Number(input.failedTurn.slice('dialogue:'.length))+1;
          // Validate and consume the private failure synchronously before
          // caching. Rejected public scope must not poison a valid resumeRef.
          occupied=true;
          let accepted;
          try{accepted=wb.resumeDraft(input);}catch(error){occupied=false;throw error;}
          const task=Promise.resolve(accepted).then(result=>{
            lastAttempt=result.kind==='cancelled'?'dialogue-cancelled':'dialogue-completed';dialogueStep++;
            lastCancelled=result.kind==='cancelled'?{turn:result.turn,status:'cancelled',cancelRequested:true}:null;
            return result;
          }).finally(()=>{occupied=false;});
          resumeTasks.set(input.resumeRef,{input:structuredClone(input),task});return task;
        }}),
        rollbackDraftTimeline: exclusive(input => {
          allowed('propose', projectId);
          return wb.proposeDraftRollback(state => timeline.rollbackInput(input, state));
        }),
        workbench: Object.freeze({
          async getState() { return (await wb.getState()).state; },
          async getGuideState() { return (await wb.getState()).guide; },
          submit: exclusive(submit),
          ...(cancellationConfigured && {
            cancelAuthor: turn => observeCancellation('cancel-author', turn),
            readAuthorCancellation: turn => observeCancellation('read-author-cancel', turn),
          }),
          ...(dialogue && { reviseFromText: exclusive((binding, text) => submit({ binding, text })) }),
          propose: noRawProposal,
          revise: exclusive(wb.revise), reject: exclusive(wb.reject), confirm: exclusive(wb.confirm), reconcile: exclusive(dialogue?reconcileDialogue:wb.reconcile),
        }),
        apply: exclusive(publication.apply), download: exclusive(publication.download), preview: exclusive(publication.preview),
        ...(typeof publication.readPreview === 'function' && { readPreview: exclusive(publication.readPreview, true) }),
        ...(typeof publication.readAppliedReceipt === 'function' && { readAppliedReceipt: exclusive(publication.readAppliedReceipt) }),
        ...(typeof publication.prepareAppliedReceiptRead === 'function' && { prepareAppliedReceiptRead: exclusive(publication.prepareAppliedReceiptRead, true) }),
        close: exclusive(close),
      });
    };
    try {
      description = await lease.request(resume
        ? { operation: 'resume-unconfirmed-dialogue', projectId, descriptionId: resumeDescriptionId, snapshot: resume.snapshot }
        : { operation: 'describe', kind: 'new', authorFlow: selectedFlow, projectId, projectRoot });
      return build();
    } catch (error) {
      if (resume && (error.code === 'DSHT_CREATOR_OWNER_UNKNOWN' || native.awaitingNative)) {
        let recovered, recovering = false, terminalFailure, failedNativeClosed = false, failedLocalClosed = false;
        const closeFailed = async () => {
          if (!failedNativeClosed) {
            await native.withReservation(null, async cleanupLease => {
              let status;
              try { status = await cleanupLease.request({ operation: 'status', projectId, descriptionId: resumeDescriptionId }); }
              catch (cause) { if (cause.code !== 'DSHT_CREATOR_OWNER_DESCRIPTION') throw cause; }
              if (status && status.revoked !== true) await cleanupLease.request({ operation: 'revoke', projectId, descriptionId: resumeDescriptionId });
            });
            failedNativeClosed = true;
          }
          if (!failedLocalClosed) { await dialog.close();failedLocalClosed = true; }
          return { closed: true };
        };
        const recoverOpen = async () => {
          if (recovered) return recovered;
          if (terminalFailure) throw terminalFailure;
          if (recovering) fail('CREATOR_PROJECT_BUSY', '原重开仍在核对');
          recovering = true;
          try {
            allowed('state', projectId);
            if (typeof native.recoverDraftResumeReceipt !== 'function') throw error;
            const terminal = await native.recoverDraftResumeReceipt({ projectId, descriptionId: resumeDescriptionId });
            if (!terminal.ok) {
              terminalFailure = Object.assign(new Error(terminal.error?.message || '原草稿重开失败', { cause: error }),
                { code: terminal.error?.code || 'DSHT_CREATOR_OWNER' });
              throw terminalFailure;
            }
            description = terminal.value;recovered = build();return recovered;
          } finally { recovering = false; }
        };
        const pendingProject = Object.freeze({ projectId, title: resume.snapshot.guide.acceptedDraft?.fields.name ?? '未完成新作', recoverOpen,
          async getDraftTimeline() { return (await recoverOpen()).getDraftTimeline(); },
          async rollbackDraftTimeline(input) { return (await recoverOpen()).rollbackDraftTimeline(input); },
          workbench: Object.freeze({
            async getState() { return (await recoverOpen()).workbench.getState(); },
            async getGuideState() { return (await recoverOpen()).workbench.getGuideState(); },
          }),
          async close() {
            if (terminalFailure) return closeFailed();
            try { return (await recoverOpen()).close(); }
            catch (cause) { if (terminalFailure) return closeFailed();throw cause; }
          },
        });
        Object.defineProperty(error, 'draftResumeProject', { value: pendingProject });throw error;
      }
      const cleanup = [];
      if (resume && !description) {
        try {
          let status;
          try { status = await lease.request({ operation: 'status', projectId, descriptionId: resumeDescriptionId }); }
          catch (cause) { if (cause.code !== 'DSHT_CREATOR_OWNER_DESCRIPTION') throw cause; }
          if (status && status.revoked !== true) await lease.request({ operation: 'revoke', projectId, descriptionId: resumeDescriptionId });
        } catch (cause) { cleanup.push(cause); }
      }
      if (description?.projectId === projectId && description.descriptionId) {
        try { await lease.request({ operation: 'revoke', projectId, descriptionId: description.descriptionId }); }
        catch (cause) { cleanup.push(cause); }
      }
      try { await dialog.close(); } catch (cause) { cleanup.push(cause); }
      if (cleanup.length) throw Object.assign(new AggregateError([error, ...cleanup], '打开引导工坊失败，未确认清理完成', { cause: error }), { code: error.code });
      throw error;
    }
  });
}

export const openDshAuthorDialogueProject = options => openGuidedBlankDshCreatorProject({ ...options, dialogue:true });
openGuidedBlankDshCreatorProject.draftTimeline = true;
openDshAuthorDialogueProject.draftTimeline = true;

/** A separate writable cold entry; the confirmed-only open contract is unchanged. */
export async function resumeDshAuthorDialogueProject({ native, projectsRoot, projectId, expected, authorize, authorCancel = false } = {}) {
  const projectRoot = dshDialogueProjectRoot(projectsRoot, projectId);
  const file = join(projectRoot, 'draft-resume.json');
  if (fs.lstatSync(file).isSymbolicLink()) fail('CREATOR_PROJECT_SCOPE', '恢复文件不能是链接');
  const snapshot = validateDshDialogueDraftSnapshot(JSON.parse(fs.readFileSync(file, 'utf8')));
  if (!isDeepStrictEqual(expected, snapshot.checkpoint) || snapshot.projectId !== projectId)
    fail('CHECKPOINT_STALE', '选择的完整草稿头已变更');
  return openGuidedBlankDshCreatorProject({ native, projectRoot, io: createBoundedProjectIO({ dataRoot: projectRoot }),
    authorize, dialogue: true, draftResume: true, resume: { snapshot }, authorCancel });
}

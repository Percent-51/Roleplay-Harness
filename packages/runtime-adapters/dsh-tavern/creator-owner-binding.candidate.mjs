import { createCreatorPreviewReceiptRecovery } from './creator-preview-receipt.candidate.mjs';

import { createConfirmedOpenRecovery } from './creator-confirmed-open-recovery.candidate.mjs';

import { createAppliedStatusRecovery } from './creator-applied-status-recovery.candidate.mjs';

import { createDshAuthorCancelObservation } from './creator-author-cancel-parent.mjs';

const runtimeId = 'dsh-tavern';
export class CreatorOriginReadFailure extends Error {
  constructor(cause) {
    super('无法确认原存档就绪，未开始试玩。可再次点击试玩。', { cause });
    this.code = 'CREATOR_ORIGIN_READ_FAILED';
  }
}
export const creatorBindingService = 'dshCreatorOwnerBinding';
export const creatorBindingMutations = new Set(['playOpen', 'playClose', 'playSubmit', 'playAction', 'playCancel']);
export const creatorBindingError = (code, message) => Object.assign(new Error(message), { code });
const fail = (code, message) => { throw creatorBindingError(code, message); };

/** The state is the original unified-play lifecycle's state; never infer an
 * active game from browser input, files, catalog results or a child ticket. */
export function createCreatorOwnerBinding({ state, getOwner, usable, refreshOrigin, listSessions }) {
  let stopObserver, lastRequest, pendingDraftResume;
  const recovery = createCreatorPreviewReceiptRecovery({ refreshOrigin, listSessions });
  const coldRecovery = createConfirmedOpenRecovery({ state, getOwner, usable });
  const appliedStatusRecovery = createAppliedStatusRecovery({ state, getOwner, usable });
  const busy = () => Boolean(state.creatorLease || getOwner()?.pendingCount);
  const matches = (origin, current) => Boolean(current && origin?.runtimeId === runtimeId &&
    origin.workId === current.workId && origin.sessionId === current.sessionId);
  const changed = () => fail('CREATOR_ORIGIN_CHANGED', '当前已打开的原档与制作来源不同');
  function readOrigin() {
    if (!usable() || !state.binding?.confirmed || !state.creatorReady) return null;
    return Object.freeze({ runtimeId, workId: state.binding.workId, sessionId: state.binding.sessionId });
  }
  const port = Object.freeze({
    get capabilities() {
      const owner = usable() ? getOwner() : null;
      const original = owner?.capabilities ?? null;
      return recovery.enabled(owner) ? { ...original, recoverPreview: true } : original;
    },
    async observeCurrentAuthor(input) {
      const owner = getOwner();
      if (!usable() || owner?.capabilities?.currentAuthorStop !== true || state.creatorStopping || state.creatorMutations)
        fail('DSHT_CURRENT_AUTHOR_STOP_UNAVAILABLE', '原工程作者未提供可信当次控制与终态');
      if (!['current-author-pending', 'stop-current-author', 'read-current-author'].includes(input?.operation))
        fail('CURRENT_AUTHOR_STOP_SCOPE', '只允许当前卡作者观察接口');
      const openEpoch = state.creatorOpenEpoch, closeEpoch = state.closeEpoch;
      const result = await owner.request(input);
      if (!usable() || getOwner() !== owner || state.creatorOpenEpoch !== openEpoch || state.closeEpoch !== closeEpoch)
        fail('CREATOR_OWNER_CHANGED', '当次作者代际已改变，保留原请求');
      return result;
    },
    get awaitingNative() { return Boolean(getOwner()?.pendingCount); },
    readOrigin,
    captureConfirmedProjectScope: () => coldRecovery.captureScope(),
    recoverAppliedReceiptStatus: scope => appliedStatusRecovery.read(scope),
    recoverConfirmedProjectReceipt: claim => coldRecovery.read(claim),
    async recoverDraftResumeReceipt(claim) {
      const captured = pendingDraftResume, owner = getOwner();
      const current = () => {
        if (!captured || getOwner() !== captured.owner || !usable() || lastRequest !== captured.context ||
            state.creatorOpenEpoch !== captured.context.openEpoch || state.closeEpoch !== captured.context.closeEpoch ||
            claim.projectId !== captured.input.projectId || claim.descriptionId !== captured.input.descriptionId)
          fail('CREATOR_DRAFT_RESUME_SCOPE', '核对不是原草稿重开');
      };
      current();
      if (state.creatorLease || state.creatorMutations || state.creatorStopping || owner.pendingCount > 1)
        fail('CREATOR_OWNER_BUSY', '原草稿重开尚有其他操作');
      const lease = state.creatorLease = {};
      try {
        let terminal = captured.terminal;
        if (!terminal && owner.pendingCount) terminal = await owner.recoverPending();
        current();terminal ??= captured.terminal;
        if (!terminal) throw captured.error;
        if (terminal.operation !== 'resume-unconfirmed-dialogue' || typeof terminal.requestId !== 'string' ||
            owner.pendingCount || terminal.ok && (terminal.value?.projectId !== claim.projectId || terminal.value.descriptionId !== claim.descriptionId))
          fail('CREATOR_DRAFT_RESUME_SCOPE', '原终态未结算准确草稿重开');
        pendingDraftResume = undefined;return terminal;
      } finally { if (state.creatorLease === lease) state.creatorLease = null; }
    },
    installStopObserver(observer) {
      if (stopObserver || typeof observer?.beforeStop !== 'function' || typeof observer.resumeAfterFailedStop !== 'function') {
        throw new TypeError('An instance may own only one workbench stop observer');
      }
      stopObserver = observer;
      return () => { if (stopObserver === observer) stopObserver = undefined; };
    },
    async recoverPreviewReceipt(origin, receipt) {
      const owner = getOwner();
      const { context } = recovery.requireClaim(owner, origin, receipt);
      if (state.creatorLease || state.creatorMutations || state.creatorStopping) {
        fail('CREATOR_OWNER_BUSY', '原档或制作操作正在进行，请等原回执');
      }
      const lease = state.creatorLease = {};
      try {
        const assertCurrent = () => {
          if (state.creatorLease !== lease || !usable() || getOwner() !== owner) {
            fail('CREATOR_OWNER_CHANGED', '原生制作进程已切换，请核对原结果');
          }
          if (lastRequest !== context || state.creatorOpenEpoch !== context.openEpoch ||
              state.closeEpoch !== context.closeEpoch || origin !== null && (!state.binding?.confirmed || !matches(origin, state.binding))) changed();
        };
        return await recovery.read(owner, origin, receipt, assertCurrent);
      } finally { state.creatorLease = null; }
    },
    async withReservation(origin, operation, { requireFreshOrigin = false } = {}) {
      const owner = getOwner();
      if (!usable() || !owner?.capabilities) fail('CREATOR_OWNER_UNAVAILABLE', '本实例原生制作端未就绪');
      if (busy() || state.creatorMutations) fail('CREATOR_OWNER_BUSY', '原档或制作操作正在进行，请等原回执');
      const active = readOrigin();
      const refresh = requireFreshOrigin && origin !== null;
      if (origin !== null && !matches(origin, refresh ? state.binding?.confirmed && state.binding : active)) changed();
      if (typeof operation !== 'function') throw new TypeError('An explicit trusted owner operation is required');
      const lease = state.creatorLease = {};
      try {
        const assertLease = () => {
          if (state.creatorLease !== lease || !usable() || getOwner() !== owner) fail('CREATOR_OWNER_CHANGED', '原生制作进程已切换，请核对原结果');
        };
        let admitted = active;
        if (refresh) {
          const scope = Object.freeze({ runtimeId, workId: state.binding.workId, sessionId: state.binding.sessionId });
          let snapshot;
          try { snapshot = await refreshOrigin(scope); }
          catch (cause) {
            assertLease();
            if (cause?.code === 'INVALID_RUNTIME_REPLY') throw cause;
            throw new CreatorOriginReadFailure(cause);
          }
          assertLease();
          admitted = readOrigin();
          if (!matches(scope, admitted) || !matches(scope, snapshot) || snapshot.readiness !== 'ready') changed();
        }
        let authorObservation = null, assertAuthorGeneration = null, assertAuthorFailureGeneration = null;
        const observesAuthor = origin === null && owner.capabilities.openingDialogue === true && owner.capabilities.authorCancel === true;
        return await operation(Object.freeze({ origin: origin === null ? null : admitted,
          assertAuthorFailureGeneration() {
            if (!assertAuthorFailureGeneration) fail('DSHT_AUTHOR_FAILURE_UNCONFIRMED', '本租约没有原作者失败代际');
            assertLease();assertAuthorFailureGeneration();
          },
          ...(observesAuthor && { observeAuthorCancellation(operation, turn) {
            assertLease();
            if (!authorObservation) fail('DSHT_AUTHOR_CANCEL_STALE', '本租约没有当前作者回合');
            return authorObservation(operation, turn);
          }, assertAuthorCancellationGeneration() {
            if (!assertAuthorGeneration) fail('DSHT_AUTHOR_CANCEL_STALE', '本租约没有原作者代际');
            assertAuthorGeneration();
          } }), async request(input, { appliedReceiptCheckpoint } = {}) {
          assertLease();
          // This binding is the only requester on this owner. A later ordinary
          // request cannot stand in for this dispatch even if it is also preview.
          const context = lastRequest = { openEpoch: state.creatorOpenEpoch, closeEpoch: state.closeEpoch };
          const draftAttempt = input.operation === 'resume-unconfirmed-dialogue'
            ? { owner, input: structuredClone(input), context } : null;
          assertAuthorFailureGeneration = input.operation === 'author' ? () => {
            if (!usable() || getOwner() !== owner || state.creatorStopping || state.creatorMutations || lastRequest !== context ||
                state.creatorOpenEpoch !== context.openEpoch || state.closeEpoch !== context.closeEpoch) {
              fail('CREATOR_OWNER_CHANGED', '本次原作者代际已改变，未确认取消');
            }
          } : null;
          assertAuthorGeneration = observesAuthor ? assertAuthorFailureGeneration : null;
          authorObservation = observesAuthor ? createDshAuthorCancelObservation({ input, request: value => owner.request(value),
            assertCurrent() { assertLease(); assertAuthorGeneration(); } }) : null;
          if (!authorObservation) assertAuthorGeneration = null;
          const coldAttempt = coldRecovery.capture(owner, input, context, () => lastRequest === context);
          const statusAttempt = appliedStatusRecovery.capture(owner, input, context, () => lastRequest === context, origin, appliedReceiptCheckpoint);
          try {
            const value = await owner.request(input, coldAttempt || statusAttempt || draftAttempt ? {
              onUnconfirmedSettlement: terminal => {
                coldRecovery.settled(coldAttempt, terminal);appliedStatusRecovery.settled(statusAttempt, terminal);
                if (draftAttempt) draftAttempt.terminal = terminal;
              },
            } : undefined);
            coldRecovery.completed(coldAttempt);appliedStatusRecovery.completed(statusAttempt);
            recovery.rememberConfirmed(value, owner, origin === null ? null : admitted, input, context);
            return value;
          }
          catch (error) {
            if (draftAttempt && error.code === 'DSHT_CREATOR_OWNER_UNKNOWN') {
              draftAttempt.error = error;pendingDraftResume = draftAttempt;
            }
            coldRecovery.failed(coldAttempt, error);appliedStatusRecovery.failed(statusAttempt, error);
            recovery.remember(error, owner, origin === null ? null : admitted, input, context);
            throw error;
          }
        } }));
      } finally { state.creatorLease = null; }
    },
  });
  return { port, busy, beforeStop: () => stopObserver?.beforeStop(), resumeAfterFailedStop: () => stopObserver?.resumeAfterFailedStop() };
}

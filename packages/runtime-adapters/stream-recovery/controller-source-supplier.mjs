const fail = () => Object.assign(new Error('当前游玩controller接点缺失或重复'), { code: 'STREAM_CONTINUATION_SOURCE' });
const once = (source, before, after) => {
  if (typeof source !== 'string' || source.split(before).length !== 2) throw fail();
  return source.replace(before, () => after);
};

const methods = String.raw`
  const continuationPlans = new WeakMap();
  let continuationOwner = null;
  let continuationRequest = null;
  const continuationError = (code, message) => Object.assign(new Error(message), { code, publicMessage: message });
  function assertContinuation(owner) {
    if (!owner || continuationOwner !== owner || disposed || pendingClose || !state.play
      || owner.binding !== epoch || owner.key !== draftKey(state.play) || owner.capability !== capabilityEpoch
      || state.requestOutcomeCapabilities[state.play.runtimeId] !== true
      || state.playOperation !== owner.operation || state.operation || state.manager || state.active) {
      throw continuationError('STREAM_RECOVERY_CHANGED', '当前会话或读取资格已变化，请重新核对。');
    }
  }
  const streamContinuation = createExplicitStreamContinuation({
    newRequestId: requestId,
    async read(input) {
      const owner = continuationOwner;
      assertContinuation(owner);
      if (draftKey(input) !== owner.key) throw continuationError('STREAM_RECOVERY_SCOPE', '继续行动不属于当前会话。');
      const result = await call('playRead', input, owner.requestSequence);
      assertContinuation(owner);
      const snapshot = accept(result, input, { preserveDraft: true, requestOutcomeQuery: true, requestSequence: owner.requestSequence });
      const submission = uncertainSubmission;
      if (submission && submission.binding === epoch && submission.key === owner.key
        && submission.recovery === state.sendRecovery && submission.recovery.requestId === input.requestId) {
        settleSubmissionQuery(snapshot, submission, state.play);
      }
      return snapshot;
    },
    async submit(input) {
      const owner = continuationOwner;
      assertContinuation(owner);
      return mutate('playSubmit', { text: input.text, requestId: input.requestId, gesture: input.gesture }, { continuation: owner });
    },
  });
  function beginContinuation(operation) {
    if (disposed || pendingClose || !state.play || state.playOperation || state.operation || state.manager || state.active
      || continuationOwner || !['rph', 'sillytavern'].includes(state.play.runtimeId)
      || state.requestOutcomeCapabilities[state.play.runtimeId] !== true) return null;
    const owner = { operation, binding: epoch, key: draftKey(state.play), capability: capabilityEpoch,
      requestSequence: beginErrorRequest() };
    continuationOwner = owner;
    ++readToken;
    publish({ playOperation: operation });
    return owner;
  }
  function finishContinuation(owner) {
    if (continuationOwner !== owner) return;
    continuationOwner = null;
    if (state.playOperation === owner.operation) publish({ playOperation: null });
  }
  function getContinuationRequest() {
    return !disposed && state.play && continuationRequest?.binding === epoch
      && continuationRequest.key === draftKey(state.play) ? continuationRequest.input : null;
  }
  async function inspectContinuation(originalRequestId = getContinuationRequest()?.requestId) {
    const owner = beginContinuation('inspectContinuation');
    if (!owner) return null;
    try {
      const plan = await streamContinuation.inspect({ ...identity(state.play), requestId: originalRequestId });
      assertContinuation(owner);
      continuationPlans.set(plan, { binding: owner.binding, key: owner.key, capability: owner.capability });
      return plan;
    } catch (error) {
      if (!disposed && owner.binding === epoch) publish({ stale: true,
        playError: report(error, 'inspectContinuation', state.play?.runtimeId, owner.requestSequence) });
      return null;
    } finally { finishContinuation(owner); }
  }
  async function continueNew(plan, { gesture = 'click' } = {}) {
    if (!['click', 'enter'].includes(gesture)) throw new TypeError('gesture must be click or enter');
    const recorded = continuationPlans.get(plan), active = state.play;
    if (!recorded || disposed || !active || recorded.binding !== epoch || recorded.key !== draftKey(active)
      || recorded.capability !== capabilityEpoch || plan.kind !== 'continue-new' || uncertainSubmission
      || state.stale || busy(active) || active.readiness === 'mounting' || !state.draft.trim()) return false;
    const owner = beginContinuation('continueNew');
    if (!owner) return false;
    const key = owner.key, sentDraft = state.draft, sentVersion = draftVersions.get(key) ?? 0;
    owner.draftVersion = sentVersion;
    try {
      const sent = await streamContinuation.continueNew(plan, { text: sentDraft, gesture });
      if (sent && !disposed && owner.binding === epoch && state.play && draftKey(state.play) === key
        && drafts.get(key) === sentDraft && (draftVersions.get(key) ?? 0) === sentVersion) {
        drafts.set(key, ''); saveView(active, true); publish({ draft: '', draftFocus: null });
      }
      return sent;
    } catch (error) {
      if (!disposed && owner.binding === epoch) publish({ stale: true,
        playError: report(error, 'continueNew', active.runtimeId, owner.requestSequence) });
      return false;
    } finally { finishContinuation(owner); }
  }
`;

const querySettlement = String.raw`        const outcome = snapshot.requestOutcome;
        // 只清这次未确认发送的原稿；后来改过再改回也不能清。
        if ((outcome.state === 'accepted' || (outcome.state === 'terminal' && outcome.outcome === 'completed'))
          && !unreadViews.has(submission.key) && drafts.get(submission.key) === submission.text
          && (draftVersions.get(submission.key) ?? 0) === submission.draftVersion) {
          drafts.set(submission.key, ''); draftVersions.set(submission.key, submission.draftVersion + 1);
          saveView(active, true); publish({ draft: '', draftFocus: null });
        }
        const resolved = ['terminal', 'not-accepted'].includes(outcome.state);
        if (resolved) uncertainSubmission = null;
        publish({ sendRecoveryResult: outcome, ...(resolved ? { sendRecovery: null } : {}) });`;

/** Build-only cumulative source: no service startup or runtime source rewriting. */
export function supplyExplicitContinuationController({ source } = {}) {
  let body = once(source, "import { createRuntimeShellController } from './controller.mjs';",
    "import { createExplicitStreamContinuation } from '../../runtime-adapters/stream-recovery/explicit-continuation.mjs';\nimport { createRuntimeShellController } from './controller.mjs';");
  body = once(body, querySettlement, '        settleSubmissionQuery(snapshot, submission, active);');
  body = once(body, '  async function mutate(method, extra, { quickReply = false } = {}) {',
    '\n  function settleSubmissionQuery(snapshot, submission, active) {\n' + querySettlement + '\n  }\n'
      + methods + '\n  async function mutate(method, extra, { quickReply = false, continuation = null } = {}) {');
  body = once(body, '    if (disposed || pendingClose || !active || state.playOperation || active.pendingAcceptance) return false;',
    "    if (continuation) assertContinuation(continuation);\n    if (disposed || pendingClose || !active || (state.playOperation && !continuation) || active.pendingAcceptance) return false;");
  body = once(body, "    const draftVersion = draftVersions.get(draftKey(active)) ?? 0;\n    quickReplyAction = null;",
    "    const draftVersion = continuation ? continuation.draftVersion : draftVersions.get(draftKey(active)) ?? 0;\n    quickReplyAction = null;");
  body = once(body, "      const value = await call(method, { ...identity(active), ...extra }, errorSequence);",
    "      if (method === 'playSubmit') continuationRequest = { binding, key: draftKey(active),\n        input: Object.freeze({ ...identity(active), requestId: extra.requestId }) };\n      const value = await call(method, { ...identity(active), ...extra }, errorSequence);");
  body = once(body, '    refresh, open, read,', '    refresh, open, read, getContinuationRequest, inspectContinuation, continueNew,');
  return Object.freeze({ contract: 'explicit-stream-continuation-controller-source@1',
    target: 'packages/client/runtime-shell/play-controller.mjs', before: source, body,
    dependencies: ['packages/runtime-adapters/stream-recovery/explicit-continuation.mjs'], runtimeHooks: 0 });
}

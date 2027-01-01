/**
 * C01 cumulative browser panel (`c01-cumulative-panel@5`, pure browser module, no imports, no node
 * globals). This is the accepted 0327 panel@5 browser wiring copied verbatim except for the host /
 * panel contract names: attach/prefill choice/echo/draft edit/clear/send result/dedupe/retry/stale/
 * dispose behavior is unchanged.
 *
 * v2 (review HOLD 0421 repair):
 *   - the iframe `#action-input` is the visible editing surface of the ONE outer controller draft:
 *     bridge `draft-edit` messages call the additive controller `applyDraftEdit` (or, for old
 *     controllers, a locally binding-checked `applyDraftSet`) and every controller draft change is
 *     echoed back into the iframe through `subscribeDraft`;
 *   - every write path (edit / clear / send / append / prefill choice) re-checks the LIVE binding
 *     and lifecycle immediately before writing; stale instances/turns/requests reject with zero
 *     write. Old `applyDraftSet`/C03 replace semantics are untouched (new entries carry the checks);
 *   - de-duplication is per interaction / per in-flight event, not per lifetime: an in-flight
 *     actionId refuses a concurrent second event, a replayed eventId is ignored, and after a
 *     completed (successful or failed) interaction a NEW independent click is allowed again, so
 *     clear → edit → clear and failure → retry both work;
 *   - a committed `action_draft` proposal is rendered as a VISIBLE choice in the frame
 *     (replace / append / dismiss) and applying it is a normal checked draft write.
 *
 * The panel owns no draft/store/RPC: everything goes through the injected controller and rpc.
 */
export const CUMULATIVE_HOST_CONTRACT = 'creator-panel-cumulative-host@1';
export const CUMULATIVE_PANEL_CONTRACT = 'c01-cumulative-panel@5';

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = value => typeof value === 'string' && value.trim() !== '';
const HEX64 = /^[a-f0-9]{64}$/u;

function panelError(code, message) {
  return Object.assign(new Error(message), { name: 'CumulativePanelError', code });
}

function unwrapRpc(result) {
  if (isObject(result) && result.ok === true) return isObject(result.value) ? result.value : null;
  if (isObject(result) && result.ok === false) return null;
  return isObject(result) ? result : null;
}

function assertPrepared(prepared) {
  if (!isObject(prepared)) throw panelError('PREPARED_INVALID', 'prepared host result is required');
  if (prepared.contract !== CUMULATIVE_HOST_CONTRACT) throw panelError('PREPARED_INVALID', 'prepared host contract differs');
  if (prepared.status !== 'ready') throw panelError('PREPARED_INVALID', 'prepared host result is not ready');
  if (!text(prepared.sessionId) || !text(prepared.document) || !text(prepared.token) || !text(prepared.nonce)) {
    throw panelError('PREPARED_INVALID', 'prepared session/token/nonce/document missing');
  }
  if (!HEX64.test(prepared.bindingKey ?? '')) throw panelError('PREPARED_INVALID', 'prepared bindingKey must be 64 hex');
  if (!Number.isSafeInteger(prepared.epoch) || prepared.epoch < 0) throw panelError('PREPARED_INVALID', 'prepared epoch invalid');
  if (!Number.isSafeInteger(prepared.lifecycleGeneration) || prepared.lifecycleGeneration < 0) {
    throw panelError('PREPARED_INVALID', 'prepared lifecycleGeneration invalid');
  }
  if (!isObject(prepared.binding) || !text(prepared.binding.projectId) || !text(prepared.binding.instanceId)) {
    throw panelError('PREPARED_INVALID', 'prepared binding is invalid');
  }
  if (!Array.isArray(prepared.actions)) throw panelError('PREPARED_INVALID', 'prepared actions required');
  for (const action of prepared.actions) {
    if (!isObject(action) || !text(action.id)) throw panelError('PREPARED_INVALID', 'prepared action row invalid');
  }
}

/**
 * @param {object} options
 * @param {HTMLIFrameElement} options.iframe
 * @param {object} options.prepared ready result of `creator-panel-cumulative-host@1`
 * @param {object} options.controller the existing single creator-panel controller
 * @param {(input: object) => Promise<object>} options.rpc host call transport
 * @param {() => string|null} [options.makeRequestId]
 * @param {(status: object) => void} [options.onStatus]
 */
export function createCumulativePanel({ iframe, prepared, controller, rpc, makeRequestId = null, onStatus = () => {} } = {}) {
  if (!iframe || typeof iframe !== 'object' || !('srcdoc' in iframe)) throw panelError('IFRAME_INVALID', 'an existing iframe element is required');
  assertPrepared(prepared);
  if (!controller || typeof controller.getDraft !== 'function' || typeof controller.applyDraftSet !== 'function'
    || typeof controller.submitText !== 'function') {
    throw panelError('CONTROLLER_INVALID', 'the existing single controller is required');
  }
  if (typeof rpc !== 'function') throw panelError('RPC_INVALID', 'the host rpc transport is required');
  const status = typeof onStatus === 'function' ? onStatus : () => {};
  const view = iframe.ownerDocument?.defaultView ?? (typeof window !== 'undefined' ? window : null);
  if (!view || typeof view.addEventListener !== 'function') throw panelError('WINDOW_INVALID', 'iframe window target is unavailable');

  const expected = Object.freeze({
    bindingKey: prepared.bindingKey,
    instanceId: prepared.binding.instanceId,
    epoch: prepared.epoch,
    lifecycleGeneration: prepared.lifecycleGeneration,
  });
  const binding = prepared.binding;
  const projectId = binding.projectId;
  const instanceId = binding.instanceId;
  const requestId = binding.requestId ?? null;
  const turnId = binding.turnId ?? null;
  const actionIds = new Set(prepared.actions.map(action => action.id));
  const writes = [];
  const statuses = [];
  let episode = 0;
  let disposed = false;
  let queue = Promise.resolve();
  let interactionSeq = 0;
  let lastEchoText = null;
  let currentOffer = null;
  const inflight = new Set();
  const processedEventIds = new Set();
  const processedClickEventIds = new Set();

  const report = entry => {
    try { status(Object.freeze({ ...entry })); } catch { /* status sinks never break the panel */ }
  };
  const reportError = (code, details) => {
    statuses.push({ kind: 'error', code, at: episode });
    report({ kind: 'error', code, ...(details === undefined ? {} : { details }) });
    // The player must see the authoritative rejection instead of a silent no-op.
    postToFrame({ kind: 'status-line', level: 'error', text: String(code) });
  };
  const reportNotice = textValue => {
    statuses.push({ kind: 'notice', text: textValue, at: episode });
    report({ kind: 'notice', text: textValue });
    postToFrame({ kind: 'status-line', level: 'notice', text: textValue });
  };

  function postToFrame(payload) {
    try {
      const win = iframe.contentWindow;
      if (!win || typeof win.postMessage !== 'function') return false;
      win.postMessage({ __c01Parent: true, token: prepared.token, nonce: prepared.nonce, ...payload }, '*');
      return true;
    } catch { return false; }
  }
  function echoDraft(value) {
    if (typeof value !== 'string') return;
    lastEchoText = value;
    postToFrame({ kind: 'draft-echo', text: value });
  }

  /**
   * Live binding/lifecycle guard used by every write path. It reads the controller's own current
   * binding (additive getDraftBinding) and active selection state at the actual write moment.
   */
  const preparedInitial = binding.initial === true || (requestId === null && turnId === null);
  // Lifecycle fence: once this frame sees a non-active authority it is retired forever; a later
  // reopen must use a NEW frame (a fresh panel) and never revives this one.
  let lifecycleFenced = false;
  let attachLifecycleEpoch = null;
  try {
    const attachBinding = typeof controller.getDraftBinding === 'function' ? controller.getDraftBinding() : null;
    if (isObject(attachBinding) && Number.isSafeInteger(attachBinding.lifecycleEpoch)) attachLifecycleEpoch = attachBinding.lifecycleEpoch;
  } catch { attachLifecycleEpoch = null; }
  /**
   * Real active-lifecycle guard (independent of historical identity equality): creator and
   * imported-work carrier both need a live `play.status === 'ok'` that points at the same active
   * instance. A retained carrier/turn after close/reopen is history, never write permission.
   */
  function lifecycleIssue() {
    if (disposed) return 'DISPOSED';
    if (lifecycleFenced) return 'DRAFT_BINDING_STALE';
    const fence = () => { lifecycleFenced = true; return 'DRAFT_BINDING_STALE'; };
    if (typeof controller.isConnected === 'function' && controller.isConnected() === false) return 'HOST_UNAVAILABLE';
    if (typeof controller.getDraftBinding === 'function') {
      const live = controller.getDraftBinding();
      if (!isObject(live)) return fence();
      if (live.active === false) return fence();
      if (attachLifecycleEpoch !== null && live.lifecycleEpoch !== attachLifecycleEpoch) return fence();
      if (typeof live.projectId !== 'string' || live.projectId === '' || live.projectId !== projectId) return 'DRAFT_WORK_MISMATCH';
      if (typeof live.instanceId !== 'string' || live.instanceId === '' || live.instanceId !== instanceId) return fence();
    }
    const state = typeof controller.getState === 'function' ? controller.getState() : null;
    if (isObject(state)) {
      const play = isObject(state.play) ? state.play : null;
      const carrier = isObject(state.carrier) ? state.carrier : null;
      if (play !== null && play.status !== 'ok') return fence();
      if (carrier !== null && (typeof carrier.instanceId !== 'string' || carrier.instanceId === '')) return fence();
      if (carrier !== null && (play === null || play.instanceId !== carrier.instanceId || play.projectId !== carrier.projectId)) return fence();
      if (play === null && carrier !== null) return fence();
      const selectedId = isObject(state.selected) ? state.selected.projectId : null;
      if (typeof selectedId === 'string' && selectedId !== '' && selectedId !== projectId) return 'DRAFT_WORK_MISMATCH';
    }
    return null;
  }
  function bindingIssue() {
    const lifecycle = lifecycleIssue();
    if (lifecycle !== null) return lifecycle;
    if (typeof controller.getDraftBinding === 'function') {
      const live = controller.getDraftBinding();
      // A missing/empty current authority is NOT evidence that this old frame is still current:
      // no project/instance identity means no draft write or submit from this panel.
      if (!isObject(live)) return 'DRAFT_BINDING_STALE';
      if (typeof live.projectId !== 'string' || live.projectId === '' || live.projectId !== projectId) return 'DRAFT_WORK_MISMATCH';
      if (typeof live.instanceId !== 'string' || live.instanceId === '' || live.instanceId !== instanceId) return 'DRAFT_BINDING_STALE';
      const liveCommitted = typeof live.turnId === 'string' && live.turnId !== '';
      if (preparedInitial) {
        // First screen (no committed turn when the frame was read): authorized by the live
        // project/instance/lifecycle. As soon as the world has a committed turn the old initial
        // frame must stop writing. The openPlay request id is never treated as a turn id.
        if (liveCommitted) return 'DRAFT_BINDING_STALE';
        if (requestId !== null && (typeof live.requestId !== 'string' || live.requestId === '' || live.requestId !== requestId)) {
          return 'DRAFT_BINDING_STALE';
        }
      } else {
        if (requestId !== null && (typeof live.requestId !== 'string' || live.requestId !== requestId)) return 'DRAFT_BINDING_STALE';
        if (turnId !== null && (typeof live.turnId !== 'string' || live.turnId !== turnId)) return 'DRAFT_BINDING_STALE';
        if (typeof live.committed === 'boolean' && live.committed === false) return 'DRAFT_BINDING_STALE';
      }
    }
    const state = typeof controller.getState === 'function' ? controller.getState() : null;
    if (isObject(state)) {
      const selectedId = isObject(state.selected) ? state.selected.projectId : null;
      if (typeof selectedId === 'string' && selectedId !== '' && selectedId !== projectId) return 'DRAFT_WORK_MISMATCH';
      const activeInstance = (isObject(state.carrier) && state.carrier.instanceId)
        || (isObject(state.play) && state.play.instanceId)
        || (isObject(state.turn) && state.turn.instanceId)
        || null;
      if (typeof activeInstance === 'string' && activeInstance !== '' && activeInstance !== instanceId) return 'DRAFT_BINDING_STALE';
    }
    return null;
  }
  function refuse(code) {
    reportError(code);
    return false;
  }
  function bindingFields() {
    return { projectId, instanceId, requestId, turnId, expected };
  }
  /**
   * Records a successful draft write only when the controller's own additive op reports it.
   * A rejected/skipped op is surfaced to the player and never accounted as a write or silently
   * dropped: the controller's authoritative draft result remains the visible one.
   */
  function recordDraftWrite(kind, row) {
    let op = null;
    try { op = typeof controller.getDraftOp === 'function' ? controller.getDraftOp() : null; } catch { op = null; }
    if (isObject(op)) {
      if (op.status === 'rejected') {
        reportError(typeof op.code === 'string' && op.code !== '' ? op.code : 'DRAFT_WRITE_REJECTED');
        return false;
      }
      if (op.status === 'skipped') return false;
    }
    writes.push({ kind, at: episode, ...row });
    return true;
  }

  function applyLocalEdit(value) {
    const issue = bindingIssue();
    if (issue !== null) { refuse(issue); return false; }
    if (typeof controller.applyDraftEdit === 'function') {
      controller.applyDraftEdit({ ...bindingFields(), text: value, intentId: `${prepared.sessionId}:edit:${++interactionSeq}` });
      return recordDraftWrite('edit', { bytes: value.length });
    }
    // Old controller: the locally checked replace keeps the old documented replace path.
    controller.applyDraftSet(value);
    writes.push({ kind: 'edit', bytes: value.length, at: episode });
    return true;
  }
  function applyLocalClear() {
    const issue = bindingIssue();
    if (issue !== null) { refuse(issue); return false; }
    if (typeof controller.clearDraft === 'function') {
      controller.clearDraft({ ...bindingFields(), intentId: `${prepared.sessionId}:clear:${++interactionSeq}` });
      return recordDraftWrite('clear', {});
    }
    controller.applyDraftSet('');
    writes.push({ kind: 'clear', at: episode });
    return true;
  }

  // Offer the committed action_draft only as a visible, operable prefill choice; never overwrite.
  function syncPrefill() {
    if (disposed) return null;
    let prefill = null;
    try { prefill = typeof controller.getDraftPrefill === 'function' ? controller.getDraftPrefill() : null; } catch { prefill = null; }
    currentOffer = isObject(prefill) && text(prefill.text) && text(prefill.token) ? prefill : null;
    if (currentOffer === null) { postToFrame({ kind: 'prefill-clear' }); return null; }
    postToFrame({ kind: 'prefill-offer', text: currentOffer.text });
    return currentOffer;
  }
  if (isObject(prepared.draftProposal) && text(prepared.draftProposal.text)) {
    let current = null;
    try { current = controller.getDraft(); } catch { current = null; }
    if (current !== prepared.draftProposal.text && typeof controller.proposeDraftPrefill === 'function') {
      try {
        controller.proposeDraftPrefill({ ...bindingFields(), text: prepared.draftProposal.text });
      } catch (error) { reportError(error?.code ?? 'DRAFT_PREFILL_FAILED'); }
    }
  }
  syncPrefill();

  // Echo every authoritative draft change into the iframe editing surface (no echo loops).
  const draftListener = value => {
    if (disposed) return;
    if (typeof value !== 'string') return;
    echoDraft(value);
  };
  const draftUnsubscribe = typeof controller.subscribeDraft === 'function' ? controller.subscribeDraft(draftListener) : null;
  try { currentOffer = syncPrefill() ?? currentOffer; } catch { /* best effort */ }
  if (typeof controller.getDraft === 'function') {
    try { echoDraft(controller.getDraft()); } catch { /* no draft yet */ }
  }

  function messageOf(event) {
    if (disposed) return null;
    if (event.source !== iframe.contentWindow) return null;
    const data = event.data;
    if (!isObject(data) || data.__c01ActionDock !== true) return null;
    if (data.token !== prepared.token || data.nonce !== prepared.nonce) return null;
    return data;
  }

  function onPrefillChoice(data) {
    const choice = data.choice;
    if (!['replace', 'append', 'dismiss'].includes(choice)) { reportError('PREFILL_CHOICE_INVALID'); return; }
    const offer = currentOffer;
    if (offer === null) { reportError('PREFILL_NONE'); return; }
    const issue = choice === 'dismiss' ? (disposed ? 'DISPOSED' : null) : bindingIssue();
    if (issue !== null) { refuse(issue); return; }
    if (typeof controller.applyDraftPrefill !== 'function') { reportError('CONTROLLER_PREFILL_UNAVAILABLE'); return; }
    controller.applyDraftPrefill({ token: offer.token, mode: choice });
    if (!recordDraftWrite('prefill-' + choice, {})) {
      currentOffer = null;
      postToFrame({ kind: 'prefill-clear' });
      return;
    }
    currentOffer = null;
    postToFrame({ kind: 'prefill-clear' });
  }

  function onDraftEdit(data) {
    if (typeof data.text !== 'string') { reportError('DRAFT_EDIT_INVALID'); return; }
    if (typeof data.eventId === 'number' && Number.isSafeInteger(data.eventId)) {
      if (processedEventIds.has(data.eventId)) return;
      processedEventIds.add(data.eventId);
    }
    if (lastEchoText !== null && data.text === lastEchoText) return; // echo round-trip, not a user edit
    applyLocalEdit(data.text);
  }

  async function confirmAction(actionId, clickEpisode, clickEventId) {
    if (disposed || clickEpisode !== episode) return;
    if (clickEventId !== null) processedClickEventIds.add(clickEventId);
    const value = unwrapRpc(await rpc({
      operation: 'confirm', sessionId: prepared.sessionId, actionId, expected,
    }));
    if (disposed || clickEpisode !== episode) return;
    if (value === null) { reportError('HOST_UNAVAILABLE'); return; }
    if (value.status === 'unavailable' || value.contract !== CUMULATIVE_HOST_CONTRACT) {
      reportError(typeof value.code === 'string' && value.code !== '' ? value.code : 'HOST_RESULT_INVALID');
      return;
    }
    if (value.status !== 'confirmed') { reportError('HOST_RESULT_INVALID'); return; }
    if (value.sessionId !== prepared.sessionId || value.bindingKey !== prepared.bindingKey) {
      reportError('STALE_BINDING');
      return;
    }
    const intent = value.intent;
    if (!isObject(intent) || typeof intent.kind !== 'string') { reportError('HOST_RESULT_INVALID'); return; }

    if (intent.kind === 'notice') {
      if (typeof intent.text !== 'string' || intent.text === '') { reportError('HOST_RESULT_INVALID'); return; }
      const issue = bindingIssue();
      if (issue !== null) { refuse(issue); return; }
      reportNotice(intent.text);
      return;
    }
    if (intent.kind === 'clear') {
      applyLocalClear();
      return;
    }
    if (intent.kind === 'send') {
      const issue = bindingIssue();
      if (issue !== null) { refuse(issue); return; }
      const requestIdForSend = typeof makeRequestId === 'function' ? makeRequestId() : requestId;
      await controller.submitText({
        projectId, instanceId, requestId: requestIdForSend,
        text: controller.getDraft(),
      });
      if (disposed || clickEpisode !== episode) return;
      const postLifecycle = lifecycleIssue();
      if (postLifecycle !== null) { refuse(postLifecycle); return; }
      const state = typeof controller.getState === 'function' ? controller.getState() : null;
      const outcome = isObject(state) && isObject(state.action) ? state.action : null;
      if (outcome === null || outcome.status !== 'ok') {
        // No success accounting when the controller kept the action failed/rejected/busy.
        reportError(outcome !== null && typeof outcome.code === 'string' && outcome.code !== '' ? outcome.code : 'SEND_REJECTED');
        return;
      }
      if (outcome.requestId !== requestIdForSend) {
        // This ok belongs to an older request (closed play submitText is a no-op): it is not this
        // send's success; never account it.
        reportError('SEND_RESULT_MISMATCH');
        return;
      }
      writes.push({ kind: 'send', actionId, at: clickEpisode, requestId: requestIdForSend });
      return;
    }
    if (intent.kind === 'append') {
      if (typeof intent.text !== 'string' || intent.text === '') { reportError('HOST_RESULT_INVALID'); return; }
      if (typeof controller.appendDraft !== 'function') { reportError('CONTROLLER_APPEND_UNAVAILABLE'); return; }
      const issue = bindingIssue();
      if (issue !== null) { refuse(issue); return; }
      // Each independent interaction gets a fresh intentId; a replayed event is stopped by the
      // per-event dedupe above, so retry/new clicks are not swallowed while duplicates still write once.
      const intentId = `${prepared.sessionId}:${actionId}:${prepared.epoch}:${++interactionSeq}`;
      controller.appendDraft({ ...bindingFields(), text: intent.text, intentId });
      recordDraftWrite('append', { actionId, text: intent.text, intentId });
      return;
    }
    reportError('HOST_RESULT_INVALID');
  }

  function enqueueAction(actionId, clickEventId) {
    if (inflight.has(actionId)) { reportError('ACTION_IN_FLIGHT'); return; }
    inflight.add(actionId);
    const clickEpisode = episode;
    queue = queue.then(
      () => confirmAction(actionId, clickEpisode, clickEventId).catch(error => {
        if (disposed || clickEpisode !== episode) return;
        reportError(error?.code ?? 'PANEL_CONFIRM_FAILED');
      }).finally(() => { if (clickEpisode === episode) inflight.delete(actionId); }),
      () => { if (clickEpisode === episode) inflight.delete(actionId); },
    );
  }

  function onMessage(event) {
    // The bridge reports readiness only after its own listeners exist: replay the authoritative
    // draft + a pending visible prefill offer then (messages sent before load are lost).
    const ready = event.data;
    if (event.source === iframe.contentWindow && isObject(ready)
      && ready.contract === 'creator-panel-iframe-ready@1' && ready.token === prepared.token) {
      try { echoDraft(controller.getDraft()); } catch { /* no draft yet */ }
      syncPrefill();
      return;
    }
    const data = messageOf(event);
    if (data === null) return;
    if (data.kind === 'draft-edit') { onDraftEdit(data); return; }
    if (data.kind === 'prefill-choice') { onPrefillChoice(data); return; }
    const actionId = data.actionId;
    if (typeof actionId !== 'string' || !actionIds.has(actionId)) return;
    const clickEventId = typeof data.eventId === 'number' && Number.isSafeInteger(data.eventId) ? data.eventId : null;
    if (clickEventId !== null && processedClickEventIds.has(clickEventId)) return;
    enqueueAction(actionId, clickEventId);
  }

  view.addEventListener('message', onMessage);
  try {
    iframe.srcdoc = prepared.document;
    postToFrame({ kind: 'draft-echo', text: typeof controller.getDraft === 'function' ? controller.getDraft() : '' });
    syncPrefill();
  } catch (error) {
    view.removeEventListener('message', onMessage);
    if (typeof draftUnsubscribe === 'function') draftUnsubscribe();
    throw panelError('IFRAME_ATTACH_FAILED', error?.message ?? 'iframe srcdoc assignment failed');
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    episode += 1;
    inflight.clear();
    if (typeof draftUnsubscribe === 'function') draftUnsubscribe();
    view.removeEventListener('message', onMessage);
    postToFrame({ kind: 'prefill-clear' });
    try {
      iframe.srcdoc = '';
      if (typeof iframe.removeAttribute === 'function') iframe.removeAttribute('srcdoc');
    } catch { /* clearing the frame is best effort; the listener is already gone */ }
  }

  return Object.freeze({
    contract: CUMULATIVE_PANEL_CONTRACT,
    dispose,
    syncPrefill,
    inspect() {
      return Object.freeze({
        contract: CUMULATIVE_PANEL_CONTRACT,
        disposed,
        episode,
        actionIds: Object.freeze([...actionIds]),
        inflight: Object.freeze([...inflight]),
        writes: Object.freeze(writes.map(row => Object.freeze({ ...row }))),
        statuses: Object.freeze(statuses.map(row => Object.freeze({ ...row }))),
        expected,
        prefill: currentOffer === null ? null : Object.freeze({ token: currentOffer.token, text: currentOffer.text }),
      });
    },
  });
}

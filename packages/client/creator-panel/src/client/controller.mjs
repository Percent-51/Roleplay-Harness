import { BOUND_MEMORY_REPAIR_CONTRACT, BoundMemoryRepairInputSchema, parseBoundMemoryRepairResult } from '../shared/bound-memory-repair.mjs';
/**
 * DSH 原生作品面板的只读 controller（C98：接正式 query 封套）。
 *
 * 宿主只能注入两个只读函数（浏览器侧由 remote-query 提供）：
 *   listProjects(): Promise<{ok:true,value:{contract,projects:ProjectRow[]}} | {ok:false,error:{code,message}}>
 *   readProject({projectId}): Promise<{ok:true,value:{contract,project:ProjectRow}} | {ok:false,error}>
 *
 * 公共 DTO 由 `src/shared/query-contract.mjs` 定义并校验；controller 不再自定义行形状，
 * 也不猜测旧的 `confirmedVersion`。公共面只暴露
 * getState / subscribe / refresh / select / isConnected / dispose，原错无公共出口。
 */
import { QUERY_ERROR_CODE, parseOpenPlayResume, parseClosePlayResult } from '../shared/query-contract.mjs';
import { parseSubmitDiagnostic } from '../shared/submit-diagnostic.mjs';

function safeSubmitDiagnostic(value, identity) {
  try { return parseSubmitDiagnostic(value, identity); } catch { return null; }
}

/**
 * Submit failure -> action state. Only the fixed v3 `commit` proof may turn a
 * failed submit into "certainly not committed" (retryable) or "unknown" (read
 * first); everything else keeps the old `unavailable` state. No message/code
 * text is interpreted — only fixed diagnostic fields.
 *
 * R2 fix (review P1): a submit diagnostic with commit:'unknown' ALWAYS means the
 * business submit may have been dispatched and its proof read was unavailable.
 * It must stay 'unknown' (read first, normal submit blocked) even when its code is
 * the boundary HOST_CALL marker; the old "upstream unavailable" surface is reserved
 * for failures that carry NO submit diagnostic at all (host/availability/gate
 * failures that were never dispatched), never inferred from a boundary code.
 */
function submitFailureStatus(diagnostic) {
  if (diagnostic === null || diagnostic === undefined) return 'unavailable';
  if (diagnostic.commit === 'none') return 'error';
  if (diagnostic.commit === 'unknown') return 'unknown';
  return 'unavailable';
}

function safeOpenPlayResume(value) {
  try { return value === undefined ? null : parseOpenPlayResume(value); } catch { return null; }
}

/**
 * R2 合同（review 反例 P1）：`action.status === 'unknown'` 表示提交结果尚未被权威读取确认。
 * 既有读取确认路径就是 `readTurn`：当同一 project/instance/request 的回合结果为 ok（权威已提交）
 * 或 absent（权威未提交）时，该 unknown 已有决定性结论，才允许换 carrier；读失败/unavailable、
 * 无回合呈现或身份不符都仍是“未读取确认”。只用既有 state 判定，不新增第二读确认。
 */
export function isUnknownActionReadConfirmed(action, turn) {
  if (action === null || action === undefined || action.status !== 'unknown') return true;
  if (turn === null || turn === undefined) return false;
  if (turn.projectId !== action.projectId || turn.instanceId !== action.instanceId) return false;
  if (turn.requestId !== action.requestId) return false;
  return turn.status === 'ok' || turn.status === 'absent';
}

export const PANEL_STATUS = Object.freeze({
  disconnected: 'disconnected',
  loading: 'loading',
  ready: 'ready',
  empty: 'empty',
  error: 'error'
});

export const PANEL_CODE = Object.freeze({
  disconnected: 'creatorPanel.disconnected',
  loading: 'creatorPanel.loading',
  empty: 'creatorPanel.empty',
  // 能力详情是补充读：失败不推翻详情，只用固定码告诉呈现层。
  availabilityFailed: 'creatorPanel.availabilityUnavailable',
  handoffFailed: 'creatorPanel.handoffUnavailable',
  unavailable: 'creatorPanel.unavailable',
  selectFailed: 'creatorPanel.selectFailed',
  // 文字动作：输入/连接问题与上游失败分开记码。
  actionRejected: 'creatorPanel.actionRejected',
  actionUnavailable: 'creatorPanel.actionUnavailable',
  // v3 submit proof: certain zero-commit failure vs unprovable outcome (read first).
  actionNotCommitted: 'creatorPanel.actionNotCommitted',
  actionUncertain: 'creatorPanel.actionUncertain',
  recoveryUnavailable: 'creatorPanel.recoveryUnavailable',
  turnUnavailable: 'creatorPanel.turnUnavailable',
  openPlayRejected: 'creatorPanel.openPlayRejected',
  openPlayUnavailable: 'creatorPanel.openPlayUnavailable',
  // CL-INT-001：兼容说明。来源可重读的拒绝与上游不可用分开记码。
  compatibilityRefused: 'creatorPanel.compatibilityRefused',
  importUnavailable: 'creatorPanel.importUnavailable',
  importRejected: 'creatorPanel.importRejected',
  compatibilityUnavailable: 'creatorPanel.compatibilityUnavailable',
  // R9 native generation: local preconditions/transport failures vs upstream refusal.
  nativeGenerationUnavailable: 'creatorPanel.nativeGenerationUnavailable',
  nativeGenerationRejected: 'creatorPanel.nativeGenerationRejected',
  nativeGenerationFailed: 'creatorPanel.nativeGenerationFailed'
});

/* C01-ACTION-DOCK-DRAFT-DELTA@1 — additive draft append/prefill codes. Old PANEL_* enums untouched. */
export const DRAFT_CODE = Object.freeze({
  disposed: 'DRAFT_DISPOSED',
  hostUnavailable: 'DRAFT_HOST_UNAVAILABLE',
  workMismatch: 'DRAFT_WORK_MISMATCH',
  bindingStale: 'DRAFT_BINDING_STALE',
  expectedInvalid: 'DRAFT_EXPECTED_INVALID',
  textInvalid: 'DRAFT_TEXT_INVALID',
  prefillNone: 'DRAFT_PREFILL_NONE',
  prefillTokenStale: 'DRAFT_PREFILL_TOKEN_STALE',
  prefillCurrentStale: 'DRAFT_PREFILL_CURRENT_STALE',
  prefillModeInvalid: 'DRAFT_PREFILL_MODE_INVALID'
});

export const DRAFT_WRITE_CONTRACT = 'c01-action-dock-draft-write@1';
export const DRAFT_PREFILL_CONTRACT = 'c01-action-dock-draft-prefill@1';
export const DRAFT_BINDING_CONTRACT = 'c01-action-dock-draft-binding@1';
export const DRAFT_PREFILL_MODES = Object.freeze(['replace', 'append', 'dismiss']);
/* Controller-issued binding key prefix. Host-side keys (sourceSha256/generation shape)
   are only identity-sniffed; opaque host metadata is recorded, never fabricated as verified. */
export const DRAFT_BINDING_KEY_PREFIX = 'dbk1:';

function freezeState(state) {
  return Object.freeze({
    ...state,
    projects: Object.freeze(state.projects),
    selected: state.selected,
    detail: state.detail,
    action: state.action ?? null,
    turn: state.turn ?? null,
    play: state.play ?? null,
    compatibility: state.compatibility ?? null,
    importSource: state.importSource ?? null,
    bound: state.bound ?? null,
    memoryRepair: state.memoryRepair ?? null,
    failedRecovery: state.failedRecovery ?? null,
    authorWorkbench: state.authorWorkbench ?? null,
    // C01-ACTION-DOCK-DRAFT-DELTA@1 — additive state fields only (old fields untouched).
    draftPrefill: state.draftPrefill ?? null,
    draftWrite: state.draftWrite ?? null,
    // R1 唯一活跃游玩：carrier 上下文与其它 active play 字段同寿命（显式传 undefined 即清空）。
    carrier: state.carrier ?? null
  });
}

/**
 * @param {object} options
 * @param {() => Promise<unknown>} [options.listProjects]
 * @param {(input: {projectId: string}) => Promise<unknown>} [options.readProject]
 */
export function createCreatorPanelController(options = {}) {
  const listProjects = typeof options.listProjects === 'function' ? options.listProjects : null;
  const readProject = typeof options.readProject === 'function' ? options.readProject : null;
  const submitTextAction = typeof options.submitTextAction === 'function' ? options.submitTextAction : null;
  const readTurnResult = typeof options.readTurnResult === 'function' ? options.readTurnResult : null;
  const openPlay = typeof options.openPlay === 'function' ? options.openPlay : null;
  const closePlayAction = typeof options.closePlay === 'function' ? options.closePlay : null;
  // CL-INT-001：兼容说明的只读宿主函数（浏览器侧由 remote-query 提供）。
  const readCompatibility = typeof options.readCompatibility === 'function' ? options.readCompatibility : null;
  // CL-IMPORT-RPC-031：来源导入（浏览器侧由 remote-query 提供）。
  const importSourceAction = typeof options.importSource === 'function' ? options.importSource : null;
  // CL-DRAFT-ACTION-INTEGRATION-1752：C03 draft.set 事件取回（host 侧 producer），只填草稿。
  const draftActionsAction = typeof options.draftActions === 'function' ? options.draftActions : null;
  const readBoundSession = typeof options.readBoundSession === 'function' ? options.readBoundSession : null;
  const recoverFailedRequestAction = typeof options.recoverFailedRequest === 'function' ? options.recoverFailedRequest : null;
  const repairBoundMemory = typeof options.repairBoundMemory === 'function' ? options.repairBoundMemory : null;
  let repairPending = false;
  const authorEnterHook = typeof options.enterAuthorWorkbench === 'function' ? options.enterAuthorWorkbench : null;
  const authorStateHook = typeof options.authorWorkbenchGetState === 'function' ? options.authorWorkbenchGetState : null;
  const authorProposeHook = typeof options.proposeAuthorWorkbench === 'function' ? options.proposeAuthorWorkbench : null;
  const authorReviseHook = typeof options.reviseAuthorWorkbench === 'function' ? options.reviseAuthorWorkbench : null;
  const authorRejectHook = typeof options.rejectAuthorWorkbench === 'function' ? options.rejectAuthorWorkbench : null;
  const authorConfirmHook = typeof options.confirmAuthorWorkbench === 'function' ? options.confirmAuthorWorkbench : null;
  const authorReconcileHook = typeof options.reconcileAuthorWorkbench === 'function' ? options.reconcileAuthorWorkbench : null;
  const authorCloseHook = typeof options.closeAuthorWorkbench === 'function' ? options.closeAuthorWorkbench : null;
  // R9 native generation: two explicit stages provided by remote-query (never the workflow itself).
  const nativePrepareHook = typeof options.prepareNativeGeneration === 'function' ? options.prepareNativeGeneration : null;
  const nativeBuildHook = typeof options.buildNativeGeneration === 'function' ? options.buildNativeGeneration : null;
  // R1 唯一活跃游玩：host 按精确 imported 身份路由的两个新钩子（wiring 映射到 remote-query）。
  // reopenPlay({requestId, projectId, instanceId}) -> canonical open-play DTO；
  // readLatestTurn({requestId, projectId, instanceId}) -> canonical turn-result@3 DTO。
  const reopenPlayHook = typeof options.reopenPlay === 'function' ? options.reopenPlay : null;
  const readLatestTurnHook = typeof options.readLatestTurn === 'function' ? options.readLatestTurn : null;
  const connected = listProjects !== null && readProject !== null;
  const actionReady = connected && submitTextAction !== null;

  /* C01-ACTION-DOCK-DRAFT-DELTA@1 — additive private state (one draft, one proposal).
     draftValue is still the only client draft; nothing here creates a second draft. */
  let draftPrefillState = null;
  let draftWriteState = null;
  let draftBindingSeq = 0;
  let draftBindingKeySeen = null;
  let draftTokenSeq = 0;
  const draftIntentSeen = new Set();

  function draftComposeAppend(text) {
    let cursor = draftValue.trim();
    if (cursor !== '' && !cursor.endsWith('\n')) cursor += '\n';
    return cursor + text;
  }

  function draftFreezeExpected(expected) {
    if (expected === undefined || expected === null) return null;
    if (typeof expected !== 'object' || Array.isArray(expected)) return null;
    return Object.freeze({ ...expected });
  }

  function draftIdentityKey(binding) {
    const parts = [binding.projectId, binding.instanceId, binding.requestId, binding.turnId]
      .map(value => value === null || value === undefined ? '' : String(value));
    return DRAFT_BINDING_KEY_PREFIX + parts.join('\u0001');
  }

  /**
   * C01-ACTION-DOCK-DRAFT-DELTA@5: a historical turn identity is NOT permission to write.
   * New draft paths only work while the play/carrier lifecycle is really active: open/close in
   * flight (lifecyclePending/playPending, status opening/closing) and settled closed/
   * close-unconfirmed states are inactive; await-late results are dropped by callers/re-checks.
   */
  function draftLifecycleInactiveReason() {
    if (disposed) return DRAFT_CODE.disposed;
    if (!connected || !hostAvailable) return DRAFT_CODE.hostUnavailable;
    if (lifecyclePending === true || playPending === true) return DRAFT_CODE.bindingStale;
    const carrier = state.carrier;
    const play = state.play;
    const validPlay = play !== null && typeof play === 'object' && play.status === 'ok'
      && typeof play.projectId === 'string' && play.projectId !== ''
      && typeof play.instanceId === 'string' && play.instanceId !== '';
    // A retained carrier is a recovery/history context, not an active write authority: it is only
    // active while the public play lifecycle is really ok and points at the same carrier instance.
    const activeCarrier = validPlay && carrier !== null && typeof carrier === 'object'
      && typeof carrier.projectId === 'string' && carrier.projectId !== ''
      && typeof carrier.instanceId === 'string' && carrier.instanceId !== ''
      && carrier.projectId === play.projectId && carrier.instanceId === play.instanceId;
    if (!activeCarrier && !validPlay) return DRAFT_CODE.bindingStale;
    return null;
  }
  let draftAuthorityEpoch = null;
  let draftObservedPlaySeq = null;
  let draftObservedTurn = null;
  let draftObservedAction = null;
  /**
   * C01-ACTION-DOCK-DRAFT-DELTA@5: only turn/action objects published in the CURRENT play
   * lifecycle epoch can name a committed write identity. A close/reopen epoch change invalidates
   * historical turn/action authority until a NEW turn/action object is published (readTurn /
   * submit / latest read). History stays visible for old contracts, but it is not write permission.
   */
  function draftObserveAuthority() {
    if (draftObservedPlaySeq !== playSeq) {
      draftObservedPlaySeq = playSeq;
      draftAuthorityEpoch = null;
      draftObservedTurn = null;
      draftObservedAction = null;
    }
    if (state.turn !== draftObservedTurn) {
      draftObservedTurn = state.turn;
      if (state.turn !== null && typeof state.turn === 'object' && state.turn.status === 'ok'
        && typeof state.turn.turnId === 'string' && state.turn.turnId !== '') draftAuthorityEpoch = playSeq;
    }
    if (state.action !== draftObservedAction) {
      draftObservedAction = state.action;
      if (state.action !== null && typeof state.action === 'object' && state.action.status === 'ok'
        && typeof state.action.turnId === 'string' && state.action.turnId !== '') draftAuthorityEpoch = playSeq;
    }
  }
  function draftActiveBinding() {
    const carrier = state.carrier;
    const turn = state.turn;
    const play = state.play;
    const selected = state.selected;
    const inactive = draftLifecycleInactiveReason();
    let projectId = null;
    if (selected !== null && typeof selected.projectId === 'string' && selected.projectId !== '') projectId = selected.projectId;
    else if (carrier !== null && typeof carrier.projectId === 'string' && carrier.projectId !== '') projectId = carrier.projectId;
    else if (play !== null && typeof play.projectId === 'string' && play.projectId !== '') projectId = play.projectId;
    let instanceId = null;
    if (inactive === null) {
      if (carrier !== null && typeof carrier.instanceId === 'string' && carrier.instanceId !== '') instanceId = carrier.instanceId;
      else if (play !== null && play.status === 'ok' && typeof play.instanceId === 'string' && play.instanceId !== '') instanceId = play.instanceId;
    }
    let requestId = null;
    let turnId = null;
    const authorityCurrent = draftAuthorityEpoch === playSeq;
    if (authorityCurrent && instanceId !== null && turn !== null && typeof turn === 'object' && turn.instanceId === instanceId
      && typeof turn.turnId === 'string' && turn.turnId !== '') {
      turnId = turn.turnId;
      requestId = typeof turn.requestId === 'string' && turn.requestId !== '' ? turn.requestId : null;
    }
    // A successful first submit makes the live binding committed even before readTurn arrives
    // (the initial screen must stop authorizing draft writes at that moment).
    const action = state.action;
    if (authorityCurrent && turnId === null && instanceId !== null && action !== null && typeof action === 'object' && action.status === 'ok'
      && action.instanceId === instanceId && typeof action.turnId === 'string' && action.turnId !== '') {
      turnId = action.turnId;
      if (typeof action.requestId === 'string' && action.requestId !== '') requestId = action.requestId;
    }
    if (requestId === null && instanceId !== null && play !== null && play.status === 'ok' && play.instanceId === instanceId
      && typeof play.requestId === 'string' && play.requestId !== '') requestId = play.requestId;
    const binding = { projectId, instanceId, requestId, turnId, active: inactive === null, committed: turnId !== null, lifecycleEpoch: playSeq, bindingKey: null, epoch: draftBindingSeq };
    binding.bindingKey = draftIdentityKey(binding);
    if (draftBindingKeySeen !== binding.bindingKey) {
      draftBindingKeySeen = binding.bindingKey;
      draftBindingSeq += 1;
    }
    binding.epoch = draftBindingSeq;
    return Object.freeze(binding);
  }

  function draftExpectedIssue(expected, binding) {
    if (expected === undefined || expected === null) return null;
    if (typeof expected !== 'object' || Array.isArray(expected)) return DRAFT_CODE.expectedInvalid;
    if (expected.initial === true && binding.committed === true) return DRAFT_CODE.bindingStale;
    if (expected.projectId !== undefined) {
      if (typeof expected.projectId !== 'string' || expected.projectId === '') return DRAFT_CODE.expectedInvalid;
      if (binding.projectId === null || expected.projectId !== binding.projectId) return DRAFT_CODE.workMismatch;
    }
    if (expected.instanceId !== undefined) {
      if (typeof expected.instanceId !== 'string' || expected.instanceId === '') return DRAFT_CODE.expectedInvalid;
      if (binding.instanceId === null || expected.instanceId !== binding.instanceId) return DRAFT_CODE.bindingStale;
    }
    if (expected.requestId !== undefined) {
      if (expected.requestId !== null && typeof expected.requestId !== 'string') return DRAFT_CODE.expectedInvalid;
      const wantedRequest = requestedValue(expected.requestId);
      if (wantedRequest !== binding.requestId) return DRAFT_CODE.bindingStale;
    }
    if (expected.turnId !== undefined) {
      if (expected.turnId !== null && typeof expected.turnId !== 'string') return DRAFT_CODE.expectedInvalid;
      const wantedTurn = requestedValue(expected.turnId);
      if (wantedTurn !== binding.turnId) return DRAFT_CODE.bindingStale;
    }
    if (expected.epoch !== undefined && !Number.isSafeInteger(expected.epoch)) return DRAFT_CODE.expectedInvalid;
    if (expected.bindingKey !== undefined) {
      if (typeof expected.bindingKey !== 'string' || expected.bindingKey === '') return DRAFT_CODE.expectedInvalid;
      if (expected.bindingKey.startsWith(DRAFT_BINDING_KEY_PREFIX)) {
        if (expected.bindingKey !== binding.bindingKey) return DRAFT_CODE.bindingStale;
        if (expected.epoch !== undefined && expected.epoch !== binding.epoch) return DRAFT_CODE.bindingStale;
      } else if (expected.bindingKey.includes('\u0000')) {
        const segments = expected.bindingKey.split('\u0000');
        if (segments[0] !== (binding.projectId === null ? '' : binding.projectId)) return DRAFT_CODE.workMismatch;
        if (segments[1] !== (binding.instanceId === null ? '' : binding.instanceId)) return DRAFT_CODE.bindingStale;
        if (segments.length > 3 && segments[3] !== (binding.turnId === null ? '' : binding.turnId)) return DRAFT_CODE.bindingStale;
      }
    }
    return null;
  }

  function requestedValue(value) {
    return value === undefined ? null : value;
  }

  function draftCheckIntent(input) {
    if (disposed) return { code: DRAFT_CODE.disposed, binding: null };
    if (!connected || !hostAvailable) return { code: DRAFT_CODE.hostUnavailable, binding: null };
    const binding = draftActiveBinding();
    if (binding.active === false) return { code: DRAFT_CODE.bindingStale, binding };
    if (typeof input.projectId !== 'string' || input.projectId === '') return { code: DRAFT_CODE.workMismatch, binding };
    if (binding.projectId === null || input.projectId !== binding.projectId) return { code: DRAFT_CODE.workMismatch, binding };
    if (typeof input.instanceId !== 'string' || input.instanceId === '' || binding.instanceId === null
      || input.instanceId !== binding.instanceId) return { code: DRAFT_CODE.bindingStale, binding };
    const wantedRequest = requestedValue(input.requestId);
    const wantedTurn = requestedValue(input.turnId);
    if (binding.committed) {
      // Committed world: the draft writer must name the exact committed request/turn. An old
      // initial binding (nulls) or a previous turn is stale even if project/instance still match.
      if (typeof wantedRequest !== 'string' || wantedRequest === '' || binding.requestId === null
        || wantedRequest !== binding.requestId) return { code: DRAFT_CODE.bindingStale, binding };
      if (typeof wantedTurn !== 'string' || wantedTurn === '' || binding.turnId === null
        || wantedTurn !== binding.turnId) return { code: DRAFT_CODE.bindingStale, binding };
    } else {
      // Initial world (no committed turn yet): authorize the first-screen editor by the live
      // project/instance/lifecycle, not by a fabricated turn. The openPlay request id is an open
      // request, never a turn: it may match the live open request but cannot stand in for turnId.
      if (wantedTurn !== null) return { code: DRAFT_CODE.bindingStale, binding };
      if (wantedRequest !== null && (binding.requestId === null || wantedRequest !== binding.requestId)) {
        return { code: DRAFT_CODE.bindingStale, binding };
      }
    }
    const expectedIssue = draftExpectedIssue(input.expected, binding);
    if (expectedIssue !== null) return { code: expectedIssue, binding };
    return { code: null, binding };
  }

  function draftRecord(op, status, code, extra) {
    const record = { contract: DRAFT_WRITE_CONTRACT, op, status, code: code === undefined ? null : code, draftLength: draftValue.length };
    if (extra !== undefined && extra !== null) Object.assign(record, extra);
    draftWriteState = Object.freeze(record);
    return draftWriteState;
  }

  function draftPublishState() {
    publish({ ...currentBase(), status: state.status, code: state.code });
  }

  function draftReject(op, code, extra) {
    draftRecord(op, 'rejected', code, extra);
    draftPublishState();
    return draftValue;
  }

  /**
   * Additive append: source fillActionDraft semantics over the one draftValue.
   * Re-reads the live state at write time; rejects with an additive code and zero write.
   */
  function draftAppendDraft(input) {
    const op = 'append';
    const body = input !== null && typeof input === 'object' ? input : {};
    if (disposed) {
      draftRecord(op, 'rejected', DRAFT_CODE.disposed);
      return draftValue;
    }
    if (!connected || !hostAvailable) return draftReject(op, DRAFT_CODE.hostUnavailable);
    const text = body.text;
    if (typeof text !== 'string' || text.trim() === '') return draftReject(op, DRAFT_CODE.textInvalid);
    const check = draftCheckIntent(body);
    if (check.code !== null) {
      return draftReject(op, check.code, { bindingKey: check.binding === null ? null : check.binding.bindingKey });
    }
    const intentId = typeof body.intentId === 'string' && body.intentId !== '' ? body.intentId : null;
    if (intentId !== null && draftIntentSeen.has(intentId)) {
      draftRecord(op, 'duplicate', null, { intentId });
      draftPublishState();
      return draftValue;
    }
    if (intentId !== null) draftIntentSeen.add(intentId);
    draftValue = draftComposeAppend(text);
    draftRecord(op, 'ok', null, {
      intentId,
      bindingKey: check.binding.bindingKey,
      epoch: check.binding.epoch,
      appendedLength: text.length
    });
    notifyDraft();
    draftPublishState();
    return draftValue;
  }

  /** Additive visible prefill proposal. Never writes the draft itself. */
  function draftProposeDraftPrefill(input) {
    const op = 'propose-prefill';
    const body = input !== null && typeof input === 'object' ? input : {};
    if (disposed) {
      draftRecord(op, 'rejected', DRAFT_CODE.disposed);
      return null;
    }
    if (!connected || !hostAvailable) {
      draftRecord(op, 'rejected', DRAFT_CODE.hostUnavailable);
      draftPublishState();
      return null;
    }
    const text = body.text;
    if (typeof text !== 'string' || text.trim() === '') {
      draftRecord(op, 'rejected', DRAFT_CODE.textInvalid);
      draftPublishState();
      return null;
    }
    const check = draftCheckIntent(body);
    if (check.code !== null) {
      draftRecord(op, 'rejected', check.code);
      draftPublishState();
      return null;
    }
    if (text === draftValue) {
      draftRecord(op, 'skipped', null, { reason: 'text-equals-draft' });
      draftPublishState();
      return null;
    }
    if (draftPrefillState !== null && draftPrefillState.text === text
      && draftPrefillState.current === draftValue
      && draftPrefillState.bindingKey === check.binding.bindingKey
      && draftPrefillState.epoch === check.binding.epoch) {
      draftRecord(op, 'duplicate', null, { token: draftPrefillState.token });
      return draftPrefillState;
    }
    draftTokenSeq += 1;
    const proposalId = 'prefill-' + draftTokenSeq;
    draftPrefillState = Object.freeze({
      contract: DRAFT_PREFILL_CONTRACT,
      status: 'proposed',
      token: proposalId,
      text,
      current: draftValue,
      projectId: check.binding.projectId,
      instanceId: check.binding.instanceId,
      requestId: check.binding.requestId,
      turnId: check.binding.turnId,
      bindingKey: check.binding.bindingKey,
      epoch: check.binding.epoch,
      expected: draftFreezeExpected(body.expected)
    });
    draftRecord(op, 'ok', null, { token: draftPrefillState.token });
    draftPublishState();
    return draftPrefillState;
  }

  /** Additive explicit choice over the current proposal: replace | append | dismiss. */
  function draftApplyDraftPrefill(input) {
    const op = 'apply-prefill';
    const body = input !== null && typeof input === 'object' ? input : {};
    if (disposed) {
      draftRecord(op, 'rejected', DRAFT_CODE.disposed);
      return draftValue;
    }
    if (!connected || !hostAvailable) return draftReject(op, DRAFT_CODE.hostUnavailable);
    if (!DRAFT_PREFILL_MODES.includes(body.mode)) return draftReject(op, DRAFT_CODE.prefillModeInvalid);
    if (draftPrefillState === null) return draftReject(op, DRAFT_CODE.prefillNone);
    if (body.token !== draftPrefillState.token) {
      return draftReject(op, DRAFT_CODE.prefillTokenStale, { token: draftPrefillState.token });
    }
    if (body.mode === 'dismiss') {
      draftPrefillState = null;
      draftRecord(op, 'ok', null, { mode: 'dismiss' });
      draftPublishState();
      return draftValue;
    }
    const binding = draftActiveBinding();
    if (binding.bindingKey !== draftPrefillState.bindingKey || binding.epoch !== draftPrefillState.epoch) {
      return draftReject(op, DRAFT_CODE.bindingStale, { bindingKey: binding.bindingKey });
    }
    const expectedIssue = draftExpectedIssue(draftPrefillState.expected, binding);
    if (expectedIssue !== null) return draftReject(op, expectedIssue);
    if (draftValue !== draftPrefillState.current) return draftReject(op, DRAFT_CODE.prefillCurrentStale);
    const proposal = draftPrefillState;
    draftPrefillState = null;
    if (body.mode === 'replace') {
      draftRecord(op, 'ok', null, { mode: 'replace' });
      applyDraftSet(proposal.text);
      return draftValue;
    }
    draftValue = draftComposeAppend(proposal.text);
    draftRecord(op, 'ok', null, { mode: 'append' });
    notifyDraft();
    draftPublishState();
    return draftValue;
  }

  function draftGetPrefill() {
    return draftPrefillState;
  }

  function draftGetBinding() {
    if (disposed) return null;
    return draftActiveBinding();
  }

  function draftGetOp() {
    return draftWriteState;
  }

  /**
   * C01-ACTION-DOCK-DRAFT-DELTA@5: the iframe input and the outer draft are the same authority.
   * A typed edit replaces the draft only after the live binding/lifecycle check; old applyDraftSet
   * keeps its exact replace semantics (this is a separate additive entry with prerequisites).
   */
  function draftApplyEdit(input) {
    const op = 'edit';
    const body = input !== null && typeof input === 'object' ? input : {};
    if (disposed) {
      draftRecord(op, 'rejected', DRAFT_CODE.disposed);
      return draftValue;
    }
    if (!connected || !hostAvailable) return draftReject(op, DRAFT_CODE.hostUnavailable);
    if (typeof body.text !== 'string') return draftReject(op, DRAFT_CODE.textInvalid);
    const check = draftCheckIntent(body);
    if (check.code !== null) {
      return draftReject(op, check.code, { bindingKey: check.binding === null ? null : check.binding.bindingKey });
    }
    if (body.text === draftValue) {
      draftRecord(op, 'skipped', null, { reason: 'text-unchanged' });
      return draftValue;
    }
    const text = body.text;
    draftValue = text;
    draftRecord(op, 'ok', null, {
      bindingKey: check.binding.bindingKey,
      epoch: check.binding.epoch,
      bytes: typeof text === 'string' ? text.length : null
    });
    notifyDraft();
    draftPublishState();
    return draftValue;
  }

  /** C01-ACTION-DOCK-DRAFT-DELTA@5: clear only through the same live binding check. */
  function draftClearDraft(input) {
    const op = 'clear';
    const body = input !== null && typeof input === 'object' ? input : {};
    if (disposed) {
      draftRecord(op, 'rejected', DRAFT_CODE.disposed);
      return draftValue;
    }
    if (!connected || !hostAvailable) return draftReject(op, DRAFT_CODE.hostUnavailable);
    const check = draftCheckIntent(body);
    if (check.code !== null) {
      return draftReject(op, check.code, { bindingKey: check.binding === null ? null : check.binding.bindingKey });
    }
    if (draftValue === '') {
      draftRecord(op, 'skipped', null, { reason: 'draft-already-empty' });
      draftPublishState();
      return draftValue;
    }
    draftRecord(op, 'ok', null, { bindingKey: check.binding.bindingKey, epoch: check.binding.epoch });
    applyDraftSet('');
    return draftValue;
  }

  let state = freezeState({
    status: connected ? 'loading' : 'disconnected',
    code: connected ? PANEL_CODE.loading : PANEL_CODE.disconnected,
    projects: [],
    selected: null,
    detail: null,
    availability: null,
    availabilityCode: null,
    handoff: null,
    handoffCode: null,
    action: null,
    turn: null,
    play: null,
    compatibility: null,
    importSource: null,
    bound: null,
    failedRecovery: null,
    authorWorkbench: null,
    carrier: null
  });
  let hostAvailable = connected;
  let listToken = 0;
  let selectToken = 0;
  // D-C-ACTION-LATE-01：动作/回合/实例的迟到结果必须按请求序号与选择身份丢弃，不得写入当前状态。
  let actionSeq = 0;
  let turnSeq = 0;
  let playSeq = 0;
  let playPending = false;
  // Track real calls independently of selection state; selecting another work
  // must not hide a still-running close/open/submit operation.
  let lifecyclePending = false;
  let submitPending = false;
  // CL-INT-001：兼容说明同样按请求序号 + 选择身份 + 修订丢弃迟到结果。
  let compatSeq = 0;
  let importSeq = 0;
  let boundSeq = 0;
  let recoverySeq = 0;
  let authorSeq = 0;
  let authorPending = false;
  const authorPendingWrites = new Map();
  let disposed = false;
  let privateError = null;
  const listeners = new Set();

  // CL-UI-CONSUMER-INTEGRATION-1609：显式草稿的唯一权威（不 trim、不自动发送、不记账）。
  // 只保存调用方给出的原文；空白-only 也是合法草稿，发送边界仍由 submitText 原判断承担。
  let draftValue = '';
  const draftListeners = new Set();
  // 每作品/实例各自草稿：切作品/开关实例不得把另一个作品的未提交文字带过去；
  // 旧草稿按自己的身份保留，返回原上下文时恢复；未知提交的原文仍在当前 draft 中。
  const draftsByContext = new Map();
  function draftContextKey(snapshot) {
    const carrier = snapshot?.carrier ?? null;
    if (carrier !== null && typeof carrier.projectId === 'string') {
      return 'carrier:' + carrier.projectId + ':' + (typeof carrier.instanceId === 'string' && carrier.instanceId !== ''
        ? carrier.instanceId : String(carrier.versionId ?? ''));
    }
    const play = snapshot?.play ?? null;
    if (play !== null && typeof play.projectId === 'string') {
      return 'play:' + play.projectId + ':' + (typeof play.instanceId === 'string' && play.instanceId !== ''
        ? play.instanceId : String(play.versionId ?? ''));
    }
    const selected = snapshot?.selected ?? null;
    if (selected !== null && typeof selected.projectId === 'string') return 'selected:' + selected.projectId;
    return 'idle';
  }
  let draftContext = draftContextKey(state);

  function notifyDraft() {
    for (const listener of Array.from(draftListeners)) {
      try { listener(draftValue); } catch { /* 订阅者异常不得打断其余订阅或提交语义 */ }
    }
  }

  function applyDraftSet(text) {
    if (disposed) return draftValue;
    if (typeof text !== 'string') return draftValue;
    if (text === draftValue) return draftValue;
    draftValue = text;
    notifyDraft();
    publish(state);
    return draftValue;
  }

  function composeFor(next) {
    const projectId = next.selected?.projectId;
    if (!actionReady || typeof projectId !== 'string' || projectId === '') return null;
    const action = next.action?.projectId === projectId ? next.action : null;
    const turn = next.turn?.projectId === projectId ? next.turn : null;
    const busy = action?.status === 'busy';
    const failed = action !== null && ['unknown', 'error', 'rejected', 'unavailable'].includes(action.status);
    return Object.freeze({
      contract: 'creator-panel-compose@1', projectId,
      status: busy ? 'submitting' : failed ? 'failed' : 'idle',
      draft: draftValue,
      result: turn?.status === 'ok' && typeof turn.text === 'string' ? turn.text : null,
      code: busy ? 'creatorPanel.composeBusy'
        : failed ? (action.status === 'rejected' ? 'creatorPanel.composeRejected' : 'creatorPanel.composeUnavailable') : null
    });
  }

  function publish(next) {
    if (disposed) return;
    const nextContext = draftContextKey(next);
    if (nextContext !== draftContext) {
      draftsByContext.set(draftContext, draftValue);
      draftContext = nextContext;
      const restored = draftsByContext.get(nextContext) ?? '';
      if (restored !== draftValue) {
        draftValue = restored;
        notifyDraft();
      }
    }
    state = freezeState({ ...next, draftPrefill: draftPrefillState, draftWrite: draftWriteState, compose: composeFor(next) });
    draftObserveAuthority();
    for (const listener of Array.from(listeners)) {
      try { listener(state); } catch { /* 订阅方异常不得打断面板 */ }
    }
  }

  function currentBase() {
    return { projects: state.projects, selected: state.selected, detail: state.detail, availability: state.availability, availabilityCode: state.availabilityCode, handoff: state.handoff, handoffCode: state.handoffCode, action: state.action, turn: state.turn, play: state.play, compatibility: state.compatibility, importSource: state.importSource, bound: state.bound, authorWorkbench: state.authorWorkbench, memoryRepair: state.memoryRepair, failedRecovery: state.failedRecovery, carrier: state.carrier };
  }

  // 迟到结果只有在发起时的选择代次与选择身份都未变时，才有权写入公开状态。
  function selectionId() {
    return state.selected === null ? null : state.selected.projectId;
  }
  function hasProject(projectId) {
    return state.projects.some((row) => row.projectId === projectId);
  }

  /** 封套不合法或传输失败都归为“不可用”，不冒部分成功。 */
  function isOk(envelope) {
    return envelope !== null && typeof envelope === 'object' && envelope.ok === true
      && envelope.value !== null && typeof envelope.value === 'object';
  }

  const acceptedBoundContracts = Object.freeze(new Set([
    'creator-panel-bound-product-session@1',
    'creator-panel-bound-product-session@2',
    'creator-panel-bound-product-session@3'
  ]));
  async function loadBound(requestId = null, expectedInstanceId = null) {
    if (disposed || !hostAvailable || readBoundSession === null) return state;
    const token = ++boundSeq, selectAt = selectToken, playAt = playSeq;
    const stale = () => disposed || !hostAvailable || token !== boundSeq || selectAt !== selectToken || playAt !== playSeq;
    let envelope;
    try {
      envelope = await readBoundSession({ requestId });
    } catch (error) {
      if (stale()) return state;
      privateError = error;
      publish({ ...state, bound: { contract: 'creator-panel-bound-product-session@1', status: 'unavailable', reason: 'read-failed', instanceId: null, packageId: null, packageDigest: null, version: null, requestCount: 0, requests: [], selected: null } });
      return state;
    }
    if (stale()) return state;
    if (!isOk(envelope) || !acceptedBoundContracts.has(envelope.value?.contract)
      || (expectedInstanceId !== null && envelope.value.instanceId !== expectedInstanceId)
      || (requestId !== null && envelope.value.status === 'ready' && envelope.value.selected?.requestId !== requestId)) {
      privateError = envelope?.error ?? envelope;
      publish({ ...state, bound: { contract: 'creator-panel-bound-product-session@1', status: 'unavailable', reason: 'read-failed', instanceId: null, packageId: null, packageDigest: null, version: null, requestCount: 0, requests: [], selected: null } });
      return state;
    }
    publish({ ...state, bound: envelope.value });
    return state;
  }

  async function refresh() {
    void loadBound();
    if (disposed || !connected || !hostAvailable) return state;
    // R2 P1-A：与 carrier 切换同一真实状态门——在途提交/开/关/修复或 unknown 未读取确认时，
    // 刷新目录同样不得清掉当前活跃游玩/输入；直接保持当前 state（公开方法自守，不靠 DOM 禁用）。
    if (carrierSwitchRefused()) return state;
    const token = ++listToken;
    // R1 唯一活跃游玩：刷新 creator 目录/选择时清 carrier 上下文（屏上不并存两个 active）。
    publish({ status: 'loading', code: PANEL_CODE.loading, ...currentBase(), carrier: null });
    let envelope;
    try {
      envelope = await listProjects();
    } catch (error) {
      if (disposed || token !== listToken) return state;
      privateError = error;
      publish({ status: 'error', code: PANEL_CODE.unavailable, ...currentBase() });
      return state;
    }
    if (disposed || token !== listToken) return state; // 迟到目录不得覆盖更新的请求

    if (!isOk(envelope)) {
      privateError = envelope?.error ?? envelope;
      // 失联/撤销：状态必须是 error，且旧响应对后续请求失效。
      publish({ status: 'error', code: PANEL_CODE.unavailable, ...currentBase() });
      return state;
    }
    const projects = Array.isArray(envelope.value.projects) ? envelope.value.projects : null;
    if (projects === null) {
      privateError = Object.assign(new Error('creatorPanel: project list missing'), { code: QUERY_ERROR_CODE.INVALID_RESULT });
      publish({ status: 'error', code: PANEL_CODE.unavailable, ...currentBase() });
      return state;
    }
    const seen = new Set();
    for (const row of projects) {
      if (seen.has(row?.projectId)) {
        privateError = Object.assign(new Error('creatorPanel: duplicate projectId'), { code: QUERY_ERROR_CODE.INVALID_RESULT });
        publish({ status: 'error', code: PANEL_CODE.unavailable, ...currentBase() });
        return state;
      }
      seen.add(row?.projectId);
    }

    // 重连/刷新后按目录重建选择：只认 id，标题以新目录为准（不沿用旧代标题，避免误显别项目）。
    const matched = state.selected === null
      ? null
      : projects.find((row) => row.projectId === state.selected.projectId) ?? null;
    const selected = matched === null
      ? null
      : Object.freeze({ projectId: matched.projectId, title: matched.title });
    // 详情只在它仍属于当前选择时保留；否则丢弃，绝不把上一代/别的项目摘要留在面板上。
    const detail = selected !== null && state.detail !== null && state.detail.projectId === selected.projectId
      ? state.detail
      : null;
    // 能力详情与详情同生命周期：只保留仍属于当前选择的那份。
    const availability = selected !== null && state.availability !== null
      && state.availability.projectId === selected.projectId ? state.availability : null;
    const availabilityCode = availability === null ? null : state.availabilityCode;
    const handoff = selected !== null && state.handoff !== null && state.handoff.projectId === selected.projectId ? state.handoff : null;
    const handoffCode = handoff === null ? null : state.handoffCode;
    // 动作/回合/实例与详情同生命周期：只保留仍属于当前选择的那些，避免刷新后把别的作品的实例留在面板上。
    const action = selected !== null && state.action !== null && state.action.projectId === selected.projectId ? state.action : null;
    const turn = selected !== null && state.turn !== null && state.turn.projectId === selected.projectId ? state.turn : null;
    const play = selected !== null && state.play !== null && state.play.projectId === selected.projectId ? state.play : null;
    // 兼容说明只保留仍属于当前选择、且修订仍一致的那份（版本变了就是过期证据）。
    const compatibility = selected !== null && state.compatibility !== null
      && state.compatibility.projectId === selected.projectId
      && detail !== null && state.compatibility.authorRevision === detail.authorRevision
      ? state.compatibility : null;
    const refreshSelectAt = selectToken;
    const refreshAuthorAt = authorSeq;
    let refreshedDetail = detail;
    let refreshedHandoff = handoff;
    let supplementFailed = false;
    if (selected !== null) {
      const supplement = await readProjectSupplement(selected.projectId,
        () => !disposed && token === listToken && refreshSelectAt === selectToken && refreshAuthorAt === authorSeq,
        state.authorWorkbench?.projectId === selected.projectId
          ? state.authorWorkbench.data?.state?.checkpoint ?? state.authorWorkbench.data?.checkpoint ?? null
          : null);
      if (supplement === null) return state;
      supplementFailed = supplement.failed;
      if (!supplementFailed) {
        if (supplement.detail !== null) refreshedDetail = supplement.detail;
        if (supplement.handoff !== null) refreshedHandoff = supplement.handoff;
      } else {
        // 补充读失败：不把上次详情/交接缓存冒充最新成功；保留选择并走既有“重新读取详情”恢复入口。
        refreshedDetail = null;
        refreshedHandoff = null;
      }
    }
    const reconciledProjects = supplementFailed
      ? projects
      : reconcileProjectsAuthorRevision(projects, refreshedDetail, refreshedHandoff);
    publish({
      status: projects.length === 0 ? 'empty' : 'ready',
      code: projects.length === 0 ? PANEL_CODE.empty : null,
      projects: reconciledProjects,
      selected,
      detail: refreshedDetail,
      availability: refreshedDetail?.authorRevision === detail?.authorRevision ? availability : null,
      availabilityCode: refreshedDetail?.authorRevision === detail?.authorRevision ? availabilityCode : null,
      handoff: refreshedHandoff,
      handoffCode: supplementFailed ? PANEL_CODE.handoffFailed : null,
      action,
      turn,
      play,
      compatibility: compatibility?.authorRevision === refreshedDetail?.authorRevision ? compatibility : null,
      authorWorkbench: selected !== null && state.authorWorkbench?.projectId === selected.projectId ? state.authorWorkbench : null,
      bound: state.bound,
      importSource: state.importSource
    });
    return state;
  }

  const readAvailability = typeof options.readProjectAvailability === 'function' ? options.readProjectAvailability : null;
  const readHandoff = typeof options.readProjectHandoff === 'function' ? options.readProjectHandoff : null;

  // R8: refresh the selected project's detail/handoff through the same read
  // path after an authoritative workbench checkpoint. Failures preserve the
  // previous public value; no checkpoint is fabricated.
  async function readProjectSupplement(projectId, current, expectedCheckpoint = null) {
    let detail = null;
    let handoff = null;
    let failed = false;
    if (readProject !== null) {
      try {
        const envelope = await readProject({ projectId });
        if (!current()) return null;
        if (isOk(envelope) && envelope.value?.project !== null && typeof envelope.value?.project === 'object'
          && envelope.value.project.projectId === projectId) detail = envelope.value.project;
        else failed = true;
      } catch {
        if (!current()) return null;
        failed = true;
      }
    }
    if (readHandoff !== null) {
      try {
        const envelope = await readHandoff({ projectId });
        if (!current()) return null;
        if (isOk(envelope) && envelope.value !== null && typeof envelope.value === 'object'
          && envelope.value.projectId === projectId) handoff = envelope.value;
        else failed = true;
      } catch {
        if (!current()) return null;
        failed = true;
      }
    }
    // Detail exposes only authorRevision; the complete checkpoint belongs to handoff.
    if (expectedCheckpoint !== null) {
      const keys = ['projectId', 'sequence', 'headSha256', 'version', 'candidateSha256'];
      if (handoff?.checkpoint === null || typeof handoff?.checkpoint !== 'object'
        || !keys.every(key => Object.hasOwn(expectedCheckpoint, key)
          && Object.hasOwn(handoff.checkpoint, key)
          && handoff.checkpoint[key] === expectedCheckpoint[key])) failed = true;
    }
    if (detail !== null && handoff !== null
      && (handoff.checkpoint?.projectId !== projectId
        || handoff.authorRevision !== handoff.checkpoint?.version
        || detail.authorRevision !== handoff.checkpoint?.version)) failed = true;
    if (expectedCheckpoint !== null && (detail === null || handoff === null)) failed = true;
    // Do not publish a mixed generation when only one of the reads succeeded.
    if (failed) { detail = null; handoff = null; }
    return Object.freeze({ detail, handoff, failed,
      partial: readProject !== null || readHandoff !== null });
  }

  /**
   * P15 author facts: after the same query returns detail + handoff for the selected project,
   * reconcile only that catalog row's authorRevision to the authoritative detail value.
   * This does not change query@1 output, version ids/status, or other rows; the number still
   * comes from checkpoint.version. If handoff is present it must agree on project/version.
   */
  function reconcileProjectsAuthorRevision(projects, detail, handoff) {
    if (!Array.isArray(projects) || detail === null || detail === undefined
      || typeof detail.projectId !== 'string' || detail.projectId === ''
      || !Number.isSafeInteger(detail.authorRevision) || detail.authorRevision < 0) return projects;
    if (handoff !== null && handoff !== undefined) {
      const checkpoint = handoff.checkpoint;
      if (typeof handoff !== 'object' || typeof checkpoint !== 'object' || checkpoint === null
        || handoff.projectId !== detail.projectId
        || checkpoint.projectId !== detail.projectId
        || handoff.authorRevision !== detail.authorRevision
        || checkpoint.version !== detail.authorRevision) return projects;
    }
    let changed = false;
    const next = projects.map((row) => {
      if (row === null || typeof row !== 'object' || row.projectId !== detail.projectId
        || row.authorRevision === detail.authorRevision) return row;
      changed = true;
      return Object.freeze({ ...row, authorRevision: detail.authorRevision });
    });
    return changed ? Object.freeze(next) : projects;
  }

  async function select(projectId) {
    if (disposed || !connected || !hostAvailable) return state;
    if (typeof projectId !== 'string' || projectId === '') return state;
    // R2 P1-A：换作品（选择另一 creator 项目）与 openCarrierPlay 共用同一真实状态门；
    // 在途/unknown 未读取确认时拒绝切换，原活跃游玩/输入完整保持，旧动作不会被挂到新作品上。
    if (carrierSwitchRefused()) return state;
    // R1 唯一活跃游玩：选择 creator 作品即退出 carrier 上下文（同一时刻只有一条 active）。
    if (state.carrier !== null) publish({ ...state, carrier: null });
    const token = ++selectToken;
    authorSeq += 1;
    if (state.authorWorkbench !== null) publish({ ...state, authorWorkbench: null });
    playPending = false;
    let envelope;
    try {
      envelope = await readProject({ projectId });
    } catch (error) {
      if (disposed || token !== selectToken) return state;
      privateError = error;
      publish({ ...state, code: PANEL_CODE.selectFailed });
      return state;
    }
    if (disposed || token !== selectToken) return state; // 迟到摘要不得覆盖新选择

    if (!isOk(envelope)) {
      privateError = envelope?.error ?? envelope;
      publish({ ...state, code: PANEL_CODE.selectFailed });
      return state;
    }
    const detail = envelope.value.project;
    if (detail === null || typeof detail !== 'object' || detail.projectId !== projectId) {
      privateError = Object.assign(new Error('creatorPanel: detail identity mismatch'), { code: QUERY_ERROR_CODE.INVALID_RESULT });
      publish({ ...state, code: PANEL_CODE.selectFailed });
      return state;
    }
    if (!hasProject(detail.projectId)) {
      privateError = Object.assign(new Error('creatorPanel: project no longer listed'), { code: QUERY_ERROR_CODE.INVALID_RESULT });
      publish({ ...state, code: PANEL_CODE.selectFailed });
      return state;
    }

    const selected = Object.freeze({ projectId: detail.projectId, title: detail.title });
    // 能力详情是**补充读**：失败不推翻已经成功的详情，但要留下固定码供呈现层解释。
    let availability = null;
    let availabilityCode = null;
    if (typeof readAvailability === 'function') {
      try {
        const envelopeA = await readAvailability({ projectId });
        if (disposed || token !== selectToken) return state;
        if (isOk(envelopeA) && envelopeA.value !== null && typeof envelopeA.value === 'object'
          && envelopeA.value.projectId === projectId) {
          availability = envelopeA.value;
        } else {
          availabilityCode = PANEL_CODE.availabilityFailed;
        }
      } catch (error) {
        if (disposed || token !== selectToken) return state;
        availabilityCode = PANEL_CODE.availabilityFailed;
        if (privateError === null) privateError = error;
      }
    }
    // 交接状态也是**补充读**：失败不推翻详情，同样只留固定码。
    let handoff = null;
    let handoffCode = null;
    if (typeof readHandoff === 'function') {
      try {
        const envelopeH = await readHandoff({ projectId });
        if (disposed || token !== selectToken) return state;
        if (isOk(envelopeH) && envelopeH.value !== null && typeof envelopeH.value === 'object'
          && envelopeH.value.projectId === projectId) {
          handoff = envelopeH.value;
        } else {
          handoffCode = PANEL_CODE.handoffFailed;
        }
      } catch (error) {
        if (disposed || token !== selectToken) return state;
        handoffCode = PANEL_CODE.handoffFailed;
        if (privateError === null) privateError = error;
      }
    }

    // D-C-AVAIL-01：等待补充读期间 refresh 可能已移除该项目——不得把旧选择/详情复活为 ready。
    if (disposed || token !== selectToken) return state;
    if (!hasProject(projectId)) {
      privateError = Object.assign(new Error('creatorPanel: project changed during supplementary read'), {
        code: QUERY_ERROR_CODE.INVALID_RESULT
      });
      return state;
    }
    // 选择变更时，旧项目的实例/回合/动作必须随选择一起丢弃（不跨作品复用）。
    // 同一 query 的 detail/handoff 已核过身份/版本/checkpoint；用权威 detail 校正选中目录行的
    // authorRevision，避免目录旧行与详情/交接显示不一致（仍只是 checkpoint.version）。
    const reconciledProjects = reconcileProjectsAuthorRevision(state.projects, detail, handoff);
    publish({ status: 'ready', code: null, projects: reconciledProjects, selected, detail, availability, availabilityCode, handoff, handoffCode, action: null, turn: null, play: null, compatibility: null, importSource: state.importSource, bound: state.bound, memoryRepair: null, failedRecovery: null, carrier: null });
    return state;
  }

  /**
   * CL-INT-001：读取当前选择的兼容说明（纯数据）。
   * 不可发请求时（断连/加载中/错误态/未选/无详情）直接返回当前状态，由控件禁用与说明承担反馈。
   * 重复在途不重复调用；迟到结果按 请求序号 + 选择代次 + 作品 + 修订 丢弃。
   */
  /**
   * CL-IMPORT-RPC-031：导入可信来源索引。单在途不双调用；迟到结果按请求序号与选择代次丢弃。
   * 成功只表示“已导入、尚未确认”；随后至多一次原 refresh，目录真实包含 projectId 才 select。
   */
  async function importSourceForSelection(input) {
    if (disposed) return state;
    const sourceId = input !== null && typeof input === 'object' ? input.sourceId : undefined;
    const requestId = input !== null && typeof input === 'object' ? input.requestId : undefined;
    if (!hostAvailable || importSourceAction === null || typeof sourceId !== 'string' || sourceId === ''
      || typeof requestId !== 'string' || requestId === '') {
      publish({ ...currentBase(), status: state.status, code: state.code, importSource: { status: 'unavailable', sourceId: sourceId ?? null, requestId: requestId ?? null, projectId: null, code: PANEL_CODE.importUnavailable, listed: false } });
      return state;
    }
    if (state.importSource !== null && state.importSource.status === 'busy') return state;
    const token = ++importSeq;
    const selectAt = selectToken;
    const current = () => !disposed && token === importSeq && selectAt === selectToken;
    // CL-IMPORT-SELECTION-FIX-039：迟到结果不写当前页；仅当没有更新的导入请求接管时终止本次 live busy。
    // 置 null 只表示“当前页没有活动的导入状态”，不声称宿主已取消或确定未创建；新请求的状态不被旧完成清除。
    const dropStaleImport = () => {
      if (!disposed && token === importSeq) {
        publish({ ...currentBase(), status: state.status, code: state.code, importSource: null });
      }
      return state;
    };
    publish({ ...currentBase(), status: state.status, code: state.code, importSource: { status: 'busy', sourceId, requestId, projectId: null, code: null, listed: false } });
    let envelope;
    try {
      envelope = await importSourceAction({ sourceId, requestId });
    } catch (error) {
      if (!current()) return dropStaleImport();
      if (privateError === null) privateError = error;
      publish({ ...currentBase(), status: state.status, code: state.code, importSource: { status: 'unavailable', sourceId, requestId, projectId: null, code: PANEL_CODE.importUnavailable, listed: false } });
      return state;
    }
    if (!current()) return dropStaleImport();
    if (!isOk(envelope) || envelope.value === null || typeof envelope.value !== 'object'
      || envelope.value.sourceId !== sourceId || envelope.value.requestId !== requestId
      || typeof envelope.value.projectId !== 'string' || envelope.value.projectId === '') {
      const refused = envelope?.error?.code === QUERY_ERROR_CODE.REFUSED;
      publish({ ...currentBase(), status: state.status, code: state.code, importSource: { status: refused ? 'rejected' : 'unavailable', sourceId, requestId, projectId: null, code: refused ? PANEL_CODE.importRejected : PANEL_CODE.importUnavailable, listed: false } });
      return state;
    }
    const projectId = envelope.value.projectId;
    publish({ ...currentBase(), status: state.status, code: state.code, importSource: { status: 'ok', sourceId, requestId, projectId, code: null, listed: false } });
    try { await refresh(); } catch { /* 已保留导入事实 */ }
    if (!current()) return state;
    if (state.projects.some((row) => row.projectId === projectId)) {
      publish({ ...currentBase(), status: state.status, code: state.code, importSource: { status: 'ok', sourceId, requestId, projectId, code: null, listed: true } });
      await select(projectId);
    }
    return state;
  }
  async function readCompatibilityForSelection() {
    if (disposed) return state;
    const detail = state.detail;
    const selected = state.selected;
    const usable = connected && hostAvailable && readCompatibility !== null
      && selected !== null && detail !== null && detail.projectId === selected.projectId
      && state.status !== 'loading' && state.status !== 'error';
    if (!usable) return state;
    if (state.compatibility !== null && state.compatibility.status === 'loading') return state;

    const projectId = detail.projectId;
    const authorRevision = detail.authorRevision;
    const token = ++compatSeq;
    const selectAt = selectToken;
    const current = () => !disposed && token === compatSeq && selectAt === selectToken
      && state.selected !== null && state.selected.projectId === projectId
      && state.detail !== null && state.detail.projectId === projectId
      && state.detail.authorRevision === authorRevision;
    const fail = (status, code) => {
      publish({
        ...currentBase(),
        status: state.status,
        code: state.code,
        compatibility: { status, projectId, authorRevision, code, result: null }
      });
      return state;
    };

    publish({
      ...currentBase(),
      status: state.status,
      code: state.code,
      compatibility: { status: 'loading', projectId, authorRevision, code: null, result: null }
    });

    let envelope;
    try {
      envelope = await readCompatibility({ projectId, authorRevision });
    } catch (error) {
      if (!current()) return state;
      if (privateError === null) privateError = error;
      return fail('unavailable', PANEL_CODE.compatibilityUnavailable);
    }
    if (!current()) return state;
    if (!isOk(envelope)) {
      const code = envelope?.error?.code;
      const refused = code === QUERY_ERROR_CODE.COMPATIBILITY_REFUSED || code === QUERY_ERROR_CODE.REFUSED;
      return fail(refused ? 'refused' : 'unavailable',
        refused ? PANEL_CODE.compatibilityRefused : PANEL_CODE.compatibilityUnavailable);
    }
    const value = envelope.value;
    if (value === null || typeof value !== 'object'
      || value.projectId !== projectId || value.authorRevision !== authorRevision) {
      if (privateError === null) {
        privateError = Object.assign(new Error('creatorPanel: compatibility identity mismatch'), { code: QUERY_ERROR_CODE.INVALID_RESULT });
      }
      return fail('unavailable', PANEL_CODE.compatibilityUnavailable);
    }
    publish({
      ...currentBase(),
      status: state.status,
      code: state.code,
      compatibility: { status: 'ok', projectId, authorRevision, code: null, result: value }
    });
    return state;
  }

  function authorProjectId() {
    return state.selected === null ? null : state.selected.projectId;
  }

  function authorRememberPending(projectId, receipt) {
    if (projectId !== null && receipt !== null && typeof receipt === 'object') authorPendingWrites.set(projectId, receipt);
  }
  function authorPendingFor(projectId) {
    return projectId === null ? null : authorPendingWrites.get(projectId) ?? null;
  }
  function authorClearPending(projectId) {
    if (projectId !== null) authorPendingWrites.delete(projectId);
  }

  // ---- R9 native generation -------------------------------------------------
  const GENERATION_CHECKPOINT_FIELDS = Object.freeze(['projectId', 'sequence', 'headSha256', 'version', 'candidateSha256']);
  const isObjectLike = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

  /** Accept only an own five-field checkpoint; anything else will be refused locally. */
  function fiveFieldCheckpoint(value) {
    if (!isObjectLike(value)) return null;
    const keys = Object.keys(value);
    if (keys.length !== GENERATION_CHECKPOINT_FIELDS.length
      || !GENERATION_CHECKPOINT_FIELDS.every((key) => Object.hasOwn(value, key))) return null;
    if (typeof value.projectId !== 'string' || value.projectId === '') return null;
    if (!Number.isSafeInteger(value.sequence) || value.sequence < 0) return null;
    if (typeof value.headSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(value.headSha256)) return null;
    if (!Number.isSafeInteger(value.version) || value.version < 0) return null;
    if (typeof value.candidateSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(value.candidateSha256)) return null;
    return Object.freeze({
      projectId: value.projectId, sequence: value.sequence, headSha256: value.headSha256,
      version: value.version, candidateSha256: value.candidateSha256
    });
  }

  function sameFiveFieldCheckpoint(a, b) {
    return a !== null && b !== null && GENERATION_CHECKPOINT_FIELDS.every((key) => a[key] === b[key]);
  }

  /**
   * Confirmed means: the current authoritative workbench data carries a confirmed
   * author record whose candidate sha256 is the current checkpoint candidate.
   * Receipts alone are not confirmation facts for generation.
   */
  function authorWorkbenchConfirmed(workbench) {
    if (!isObjectLike(workbench) || workbench.status !== 'ready') return false;
    const data = isObjectLike(workbench.data) ? workbench.data : null;
    const checkpoint = data === null ? null : data.checkpoint;
    const stateValue = data === null ? null : data.state;
    const records = isObjectLike(stateValue) && Array.isArray(stateValue.authorRecords?.confirmed)
      ? stateValue.authorRecords.confirmed : null;
    if (checkpoint === null || records === null || records.length === 0) return false;
    const last = records[records.length - 1];
    const sha = isObjectLike(last) && isObjectLike(last.candidate) ? last.candidate.sha256 : null;
    return typeof sha === 'string' && sha !== '' && sha === checkpoint.candidateSha256;
  }

  function generationState(phase, status, errorCode, versionId = null) {
    return Object.freeze({
      phase,
      status: status ?? null,
      error: errorCode === null || errorCode === undefined ? null : Object.freeze({ code: errorCode }),
      versionId: typeof versionId === 'string' && versionId !== '' ? versionId : null
    });
  }

  /** Publish only authorWorkbench.generation; every author fact stays untouched. */
  function publishAuthorGeneration(projectId, generation) {
    const previous = state.authorWorkbench;
    if (previous === null || previous.projectId !== projectId) return;
    publish({ ...currentBase(), status: state.status, code: state.code,
      authorWorkbench: Object.freeze({ ...previous, generation }) });
  }

  function withoutConditionPreview(data) {
    if (data === null || data === undefined) return data;
    const copy = { ...data };
    delete copy.conditionPreview;
    return copy;
  }

  function authorFailure(projectId, envelope) {
    const failure = envelope !== null && typeof envelope === 'object' && envelope.ok === false
      && envelope.error !== null && typeof envelope.error === 'object' ? envelope.error : null;
    const code = typeof failure?.code === 'string' ? failure.code : 'creatorPanel.authorWorkbenchUnavailable';
    const previous = state.authorWorkbench;
    const receipt = previous?.receipt ?? null;
    const writeLocked = previous?.writeLocked === true || failure?.unknown === true;
    publish({ ...currentBase(), status: state.status, code: state.code,
      authorWorkbench: { status: 'error', projectId, code, data: withoutConditionPreview(previous?.data ?? null),
        ...(failure === null ? {} : { stage: failure.stage ?? null, action: failure.action ?? null,
          unknown: failure.unknown === true, commitStatus: failure.commitStatus ?? null }),
        ...(receipt === null ? {} : { receipt }), writeLocked } });
    return state;
  }

  function authorBusy(projectId) {
    const previous = state.authorWorkbench;
    publish({ ...currentBase(), status: state.status, code: state.code,
      authorWorkbench: { status: 'busy', projectId, data: previous?.data ?? null,
        ...(previous?.receipt === undefined ? {} : { receipt: previous.receipt }),
        ...(previous?.writeLocked === undefined ? {} : { writeLocked: previous.writeLocked }) } });
  }

  async function authorGetStateInternal(projectId, token, selectAt) {
    const current = () => !disposed && token === authorSeq && selectAt === selectToken
      && authorProjectId() === projectId;
    let envelope;
    try { envelope = await authorStateHook({ projectId }); }
    catch { if (current()) authorFailure(projectId, null); return state; }
    if (!current()) return state;
    if (envelope === null || typeof envelope !== 'object' || envelope.ok !== true
      || envelope.value?.state === null || typeof envelope.value?.state !== 'object') {
      return authorFailure(projectId, envelope);
    }
    const previous = state.authorWorkbench;
    const data = previous?.data ?? null;
    const committedKnown = previous?.receipt?.status === 'committed';
    let detail = state.detail;
    let handoff = state.handoff;
    let supplementFailed = false;
    // committed confirmation needs a fresh authoritative supplement; a prior supplemental read
    // failure leaves detail/handoff null and must be recoverable by the next explicit read too.
    if (committedKnown || state.detail === null) {
      const supplement = await readProjectSupplement(projectId, current, envelope.value.state.checkpoint);
      if (supplement === null) return state;
      supplementFailed = supplement.failed;
      if (!supplementFailed) {
        if (supplement.detail !== null) detail = supplement.detail;
        if (supplement.handoff !== null) handoff = supplement.handoff;
      } else {
        // 补充读失败：不发布上次缓存为最新成功；author workbench 事实仍可保留，详情走重新读取入口。
        detail = null;
        handoff = null;
      }
    }
    if (committedKnown && !supplementFailed) authorClearPending(projectId);
    const reconciledProjects = reconcileProjectsAuthorRevision(state.projects, detail, handoff);
    const nextData = { ...(data ?? {}), contract: envelope.value.contract, projectId,
      checkpoint: envelope.value.state.checkpoint, state: envelope.value.state };
    // Optional author-preview projection: replace when host returned it; omit (not null) when the
    // host has no provider/old response, so a stale preview can never survive a trusted state read.
    if (envelope.value.conditionPreview === undefined) delete nextData.conditionPreview;
    else nextData.conditionPreview = envelope.value.conditionPreview;
    publish({ ...currentBase(), status: state.status, code: state.code,
      projects: reconciledProjects,
      detail,
      handoff,
      handoffCode: supplementFailed ? PANEL_CODE.handoffFailed : null,
      authorWorkbench: { status: 'ready', projectId,
        data: nextData,
        receipt: committedKnown && !supplementFailed ? null : (previous?.receipt ?? null),
        writeLocked: committedKnown && !supplementFailed ? false : previous?.writeLocked === true } });
    return state;
  }

  async function enterAuthorWorkbench(checkpoint) {
    const projectId = authorProjectId();
    if (disposed || !hostAvailable || typeof authorEnterHook !== 'function' || projectId === null
      || checkpoint === null || typeof checkpoint !== 'object') {
      if (projectId !== null) {
        publish({ ...currentBase(), status: state.status, code: state.code,
          authorWorkbench: { status: 'unavailable', projectId, code: 'creatorPanel.authorWorkbenchUnavailable' } });
      }
      return state;
    }
    if (authorPending) return state;
    authorPending = true;
    const token = ++authorSeq;
    const selectAt = selectToken;
    authorBusy(projectId);
    try {
      let envelope;
      try { envelope = await authorEnterHook({ projectId, checkpoint }); }
      catch { if (!disposed && token === authorSeq) authorFailure(projectId, null); return state; }
      if (!(!disposed && token === authorSeq && selectAt === selectToken && authorProjectId() === projectId)) return state;
      if (envelope === null || typeof envelope !== 'object' || envelope.ok !== true
        || envelope.value?.state === null || typeof envelope.value?.state !== 'object') {
        return authorFailure(projectId, envelope);
      }
      const pendingReceipt = authorPendingFor(projectId);
      publish({ ...currentBase(), status: state.status, code: state.code,
        authorWorkbench: { status: 'ready', projectId, data: envelope.value,
          ...(pendingReceipt === null ? {} : { receipt: pendingReceipt }), writeLocked: pendingReceipt !== null } });
      return state;
    } finally {
      authorPending = false;
    }
  }

  async function authorWorkbenchGetState() {
    const projectId = authorProjectId();
    if (disposed || !hostAvailable || projectId === null || typeof authorStateHook !== 'function'
      || state.authorWorkbench?.status !== 'ready' || state.authorWorkbench.projectId !== projectId) return state;
    if (authorPending) return state;
    authorPending = true;
    const token = ++authorSeq;
    const selectAt = selectToken;
    authorBusy(projectId);
    try { return await authorGetStateInternal(projectId, token, selectAt); }
    finally { authorPending = false; }
  }

  async function authorPropose(input) {
    const projectId = authorProjectId();
    if (disposed || projectId === null || typeof authorProposeHook !== 'function'
      || !hostAvailable
      || state.authorWorkbench?.status !== 'ready' || state.authorWorkbench.projectId !== projectId
      || state.authorWorkbench?.writeLocked === true
      || input === null || typeof input !== 'object') return state;
    if (authorPending) return state;
    authorPending = true;
    const token = ++authorSeq;
    const selectAt = selectToken;
    authorBusy(projectId);
    try {
      let envelope;
      try { envelope = await authorProposeHook({ projectId, ...input }); }
      catch { if (!disposed && token === authorSeq) authorFailure(projectId, null); return state; }
      if (!(!disposed && token === authorSeq && selectAt === selectToken && authorProjectId() === projectId)) return state;
      if (envelope === null || typeof envelope !== 'object' || envelope.ok !== true
        || envelope.value?.proposal === null || typeof envelope.value?.proposal !== 'object') {
        return authorFailure(projectId, envelope);
      }
      const data = state.authorWorkbench.data;
      publish({ ...currentBase(), status: state.status, code: state.code,
        authorWorkbench: { status: 'ready', projectId,
          data: { ...data, state: { ...data.state, proposal: envelope.value.proposal } } } });
      return state;
    } finally { authorPending = false; }
  }

  async function authorRevise(input) {
    const projectId = authorProjectId();
    if (disposed || projectId === null || typeof authorReviseHook !== 'function'
      || !hostAvailable
      || state.authorWorkbench?.status !== 'ready' || state.authorWorkbench.projectId !== projectId
      || state.authorWorkbench?.writeLocked === true
      || input === null || typeof input !== 'object') return state;
    if (authorPending) return state;
    authorPending = true;
    const token = ++authorSeq;
    const selectAt = selectToken;
    authorBusy(projectId);
    try {
      let envelope;
      try { envelope = await authorReviseHook({ projectId, binding: input.binding, changes: input.changes }); }
      catch { if (!disposed && token === authorSeq) authorFailure(projectId, null); return state; }
      if (!(!disposed && token === authorSeq && selectAt === selectToken && authorProjectId() === projectId)) return state;
      if (envelope === null || typeof envelope !== 'object' || envelope.ok !== true
        || envelope.value?.proposal === null || typeof envelope.value?.proposal !== 'object') {
        return authorFailure(projectId, envelope);
      }
      const data = state.authorWorkbench.data;
      publish({ ...currentBase(), status: state.status, code: state.code,
        authorWorkbench: { status: 'ready', projectId,
          data: { ...data, state: { ...data.state, proposal: envelope.value.proposal } } } });
      return state;
    } finally { authorPending = false; }
  }

  async function authorReject(reason) {
    const projectId = authorProjectId();
    const binding = state.authorWorkbench?.data?.state?.proposal?.binding ?? null;
    if (disposed || projectId === null || binding === null || typeof authorRejectHook !== 'function'
      || !hostAvailable
      || state.authorWorkbench?.status !== 'ready' || state.authorWorkbench.projectId !== projectId
      || state.authorWorkbench?.writeLocked === true
      || typeof reason !== 'string' || reason.trim() === '') return state;
    if (authorPending) return state;
    authorPending = true;
    const token = ++authorSeq;
    const selectAt = selectToken;
    authorBusy(projectId);
    try {
      let envelope;
      try { envelope = await authorRejectHook({ projectId, binding, reason }); }
      catch { if (!disposed && token === authorSeq) authorFailure(projectId, null); return state; }
      if (!(!disposed && token === authorSeq && selectAt === selectToken && authorProjectId() === projectId)) return state;
      if (envelope === null || typeof envelope !== 'object' || envelope.ok !== true
        || envelope.value?.state === null || typeof envelope.value?.state !== 'object') {
        return authorFailure(projectId, envelope);
      }
      const data = state.authorWorkbench.data;
      publish({ ...currentBase(), status: state.status, code: state.code,
        authorWorkbench: { status: 'ready', projectId,
          data: { ...withoutConditionPreview(data), checkpoint: envelope.value.state.checkpoint, state: envelope.value.state, receipt: null } } });
      return state;
    } finally { authorPending = false; }
  }

  async function authorConfirm(requestId) {
    const projectId = authorProjectId();
    const binding = state.authorWorkbench?.data?.state?.proposal?.binding ?? null;
    const dispatchable = !disposed && hostAvailable && projectId !== null && binding !== null
      && typeof authorConfirmHook === 'function' && state.authorWorkbench?.status === 'ready'
      && state.authorWorkbench.projectId === projectId && state.authorWorkbench?.writeLocked !== true
      && typeof requestId === 'string' && requestId !== '';
    if (!dispatchable) {
      // A rejected new action must never overwrite an existing authoritative/unknown receipt.
      if (projectId !== null && state.authorWorkbench?.projectId === projectId) {
        publish({ ...currentBase(), status: state.status, code: state.code,
          authorWorkbench: { ...state.authorWorkbench,
            actionError: { code: 'creatorPanel.authorConfirmUnavailable', projectId } } });
      }
      return state;
    }
    if (authorPending) return state;
    authorPending = true;
    const token = ++authorSeq;
    const selectAt = selectToken;
    const pendingFact = { status: 'in_flight', projectId, sessionId: binding.sessionId,
      requestId, binding, unknown: true };
    // Register the unresolved fact before dispatch: select/disconnect can invalidate this token
    // but must not lose a possibly committed confirmation.
    authorPendingWrites.set(projectId, pendingFact);
    authorBusy(projectId);
    try {
      let envelope = null;
      let thrown = null;
      try { envelope = await authorConfirmHook({ projectId, binding, requestId }); }
      catch (error) { thrown = error; }
      let receipt;
      let actionError = null;
      if (thrown !== null) {
        const raw = thrown !== null && typeof thrown === 'object' ? thrown : {};
        const commitStatus = raw.commitStatus === 'unknown' || raw.commitStatus === 'committed'
          ? raw.commitStatus : null;
        receipt = { status: 'unknown', projectId, sessionId: binding.sessionId, requestId, binding,
          code: typeof raw.code === 'string' ? raw.code : 'creatorPanel.authorConfirmUnknown',
          unknown: true, stage: raw.stage ?? 'confirm', action: raw.action ?? 'confirm',
          ...(commitStatus === null ? {} : { commitStatus }) };
      } else if (envelope === null || typeof envelope !== 'object' || envelope.ok !== true) {
        const failure = envelope !== null && typeof envelope === 'object'
          && envelope.error !== null && typeof envelope.error === 'object' ? envelope.error : null;
        const possible = failure?.unknown === true || failure?.commitStatus === 'unknown'
          || failure?.commitStatus === 'committed';
        if (possible) {
          receipt = { status: 'unknown', projectId, sessionId: binding.sessionId, requestId, binding,
            code: typeof failure?.code === 'string' ? failure.code : 'creatorPanel.authorConfirmUnknown',
            unknown: true, stage: failure?.stage ?? 'confirm', action: failure?.action ?? 'confirm',
            ...(failure?.commitStatus === undefined ? {} : { commitStatus: failure.commitStatus }) };
        } else {
          receipt = { status: 'failed', projectId, requestId, binding,
            code: typeof failure?.code === 'string' ? failure.code : 'creatorPanel.authorConfirmUnavailable',
            unknown: false, stage: failure?.stage ?? null, action: failure?.action ?? null };
          actionError = { code: receipt.code, projectId };
        }
      } else {
        receipt = { status: 'committed', projectId, sessionId: binding.sessionId, requestId, binding,
          result: envelope.value, stateRead: envelope.value.stateRead, unknown: false };
      }
      if (receipt.status === 'unknown' || receipt.status === 'committed') authorRememberPending(projectId, receipt);
      else authorClearPending(projectId);
      const current = !disposed && token === authorSeq && selectAt === selectToken
        && authorProjectId() === projectId;
      if (current) {
        if (receipt.status === 'failed') {
          publish({ ...currentBase(), status: state.status, code: state.code,
            authorWorkbench: { ...state.authorWorkbench, status: 'ready', projectId,
              data: withoutConditionPreview(state.authorWorkbench?.data),
              actionError } });
        } else {
          publish({ ...currentBase(), status: state.status, code: state.code,
            authorWorkbench: { ...state.authorWorkbench, status: 'ready', projectId,
              data: withoutConditionPreview(state.authorWorkbench?.data),
              writeLocked: true, receipt } });
        }
      }
      return state;
    } finally { authorPending = false; }
  }

  async function authorReconcile() {
    const projectId = authorProjectId();
    if (disposed || projectId === null || typeof authorReconcileHook !== 'function'
      || typeof authorStateHook !== 'function' || !hostAvailable
      || (state.authorWorkbench?.status !== 'ready' && state.authorWorkbench?.status !== 'error')
      || state.authorWorkbench.projectId !== projectId
      || (state.authorWorkbench?.receipt === null || state.authorWorkbench?.receipt === undefined)) return state;
    if (authorPending) return state;
    authorPending = true;
    const token = ++authorSeq;
    const selectAt = selectToken;
    authorBusy(projectId);
    try {
      let envelope;
      try { envelope = await authorReconcileHook({ projectId }); }
      catch { if (!disposed && token === authorSeq) authorFailure(projectId, null); return state; }
      if (!(!disposed && token === authorSeq && selectAt === selectToken && authorProjectId() === projectId)) return state;
      if (envelope === null || typeof envelope !== 'object' || envelope.ok !== true) return authorFailure(projectId, envelope);
      const reconciled = envelope.value.status;
      let authoritative;
      try { authoritative = await authorStateHook({ projectId }); }
      catch { if (!disposed && token === authorSeq && selectAt === selectToken && authorProjectId() === projectId) authorFailure(projectId, null); return state; }
      if (!(!disposed && token === authorSeq && selectAt === selectToken && authorProjectId() === projectId)) return state;
      if (authoritative === null || typeof authoritative !== 'object' || authoritative.ok !== true
        || authoritative.value?.state === null || typeof authoritative.value?.state !== 'object') {
        return authorFailure(projectId, authoritative);
      }
      const stillCurrent = () => !disposed && token === authorSeq && selectAt === selectToken
        && authorProjectId() === projectId;
      if (!stillCurrent()) return state;
      // Reconcile resolves an unknown receipt; then perform the same authoritative detail/handoff
      // reread as an explicit workbench reload. A successful reread must clear prior read failures.
      let detail = state.detail;
      let handoff = state.handoff;
      let supplementFailed = false;
      const supplement = await readProjectSupplement(projectId, stillCurrent, authoritative.value.state.checkpoint);
      if (supplement === null) return state;
      if (!stillCurrent()) return state;
      supplementFailed = supplement.failed;
      if (!supplementFailed) {
        if (supplement.detail !== null) detail = supplement.detail;
        if (supplement.handoff !== null) handoff = supplement.handoff;
      } else {
        detail = null;
        handoff = null;
      }
      const reconciledProjects = reconcileProjectsAuthorRevision(state.projects, detail, handoff);
      authorClearPending(projectId);
      publish({ ...currentBase(), status: state.status, code: state.code,
        projects: reconciledProjects,
        detail,
        handoff,
        handoffCode: supplementFailed ? PANEL_CODE.handoffFailed : null,
        authorWorkbench: { status: 'ready', projectId, writeLocked: false, receipt: null,
          data: { ...withoutConditionPreview(state.authorWorkbench?.data), checkpoint: authoritative.value.state.checkpoint,
            state: authoritative.value.state },
          reconcile: { status: reconciled } } });
      return state;
    } finally { authorPending = false; }
  }

  async function authorClose() {
    const projectId = authorProjectId();
    if (disposed || projectId === null || typeof authorCloseHook !== 'function' || !hostAvailable
      || state.authorWorkbench === null || state.authorWorkbench.projectId !== projectId
      || state.authorWorkbench?.writeLocked === true) return state;
    if (authorPending) return state;
    authorPending = true;
    const token = ++authorSeq;
    try {
      let envelope;
      try { envelope = await authorCloseHook({ projectId }); }
      catch { if (!disposed && token === authorSeq) authorFailure(projectId, null); return state; }
      if (!(!disposed && token === authorSeq && authorProjectId() === projectId)) return state;
      if (envelope === null || typeof envelope !== 'object' || envelope.ok !== true) return authorFailure(projectId, envelope);
      publish({ ...currentBase(), status: state.status, code: state.code,
        authorWorkbench: { status: 'closed', projectId } });
      return state;
    } finally { authorPending = false; }
  }

  /**
   * R9 native generation (single implementation for both stages).
   * Dispatch is explicit and local: the controller sends exactly
   * {projectId, checkpoint, requestId} built from the current authoritative
   * workbench checkpoint. It never enters/opens/confirms/proposes implicitly,
   * never guesses a checkpoint, and never touches author facts on failure.
   * Late results after selection/dispose are dropped. One in-flight gate blocks
   * a second prepare/build and any concurrent author write.
   */
  async function nativeGeneration(phase, input) {
    if (disposed) return state;
    const projectId = authorProjectId();
    const hook = phase === 'prepare' ? nativePrepareHook : nativeBuildHook;
    const previous = state.authorWorkbench;
    const inputProjectId = isObjectLike(input) ? input.projectId : undefined;
    const requestId = isObjectLike(input) ? input.requestId : undefined;
    const providedCheckpoint = fiveFieldCheckpoint(isObjectLike(input) ? input.checkpoint : undefined);
    const currentCheckpoint = previous !== null && isObjectLike(previous.data) ? fiveFieldCheckpoint(previous.data.checkpoint) : null;
    const dispatchable = !disposed && hostAvailable && projectId !== null && hook !== null
      && inputProjectId === projectId
      && typeof requestId === 'string' && requestId !== ''
      && providedCheckpoint !== null && currentCheckpoint !== null
      && sameFiveFieldCheckpoint(providedCheckpoint, currentCheckpoint)
      && previous !== null && previous.status === 'ready' && previous.projectId === projectId
      && previous.writeLocked !== true
      && authorWorkbenchConfirmed(previous);
    if (!dispatchable) {
      if (previous !== null && previous.projectId === projectId) {
        publishAuthorGeneration(projectId, generationState('error', null, PANEL_CODE.nativeGenerationUnavailable));
      }
      return state;
    }
    // Explicit busy gate: a second generation/author write never dispatches.
    if (authorPending) return state;
    authorPending = true;
    const token = ++authorSeq;
    const selectAt = selectToken;
    const selectedAt = selectionId();
    const current = () => !disposed && token === authorSeq && selectAt === selectToken
      && selectedAt === selectionId() && authorProjectId() === projectId;
    publishAuthorGeneration(projectId, generationState('busy', null, null));
    try {
      let envelope;
      try {
        envelope = await hook({ projectId, checkpoint: { ...providedCheckpoint }, requestId });
      } catch (error) {
        if (current()) {
          if (privateError === null) privateError = error;
          publishAuthorGeneration(projectId, generationState('error', null, PANEL_CODE.nativeGenerationFailed));
        }
        return state;
      }
      if (!current()) return state;
      if (envelope === null || typeof envelope !== 'object' || envelope.ok !== true
        || envelope.value === null || typeof envelope.value !== 'object') {
        const code = isObjectLike(envelope?.error) && typeof envelope.error.code === 'string' && envelope.error.code !== ''
          ? envelope.error.code : PANEL_CODE.nativeGenerationFailed;
        publishAuthorGeneration(projectId, generationState('error', null, code));
        return state;
      }
      const value = envelope.value;
      if (value.projectId !== projectId || value.requestId !== requestId) {
        publishAuthorGeneration(projectId, generationState('error', null, PANEL_CODE.nativeGenerationRejected));
        return state;
      }
      if (phase === 'prepare') {
        if (value.phase !== 'prepared' || value.status !== 'unapproved') {
          publishAuthorGeneration(projectId, generationState('error', null, PANEL_CODE.nativeGenerationRejected));
          return state;
        }
        publishAuthorGeneration(projectId, generationState('prepared', 'unapproved', null));
      } else {
        if (value.phase !== 'built' || value.status !== 'generated-unapproved'
          || typeof value.versionId !== 'string' || value.versionId === '') {
          publishAuthorGeneration(projectId, generationState('error', null, PANEL_CODE.nativeGenerationRejected));
          return state;
        }
        publishAuthorGeneration(projectId, generationState('built', 'generated-unapproved', null, value.versionId));
      }
      return state;
    } finally { authorPending = false; }
  }

  async function prepareNativeGeneration(input) {
    return nativeGeneration('prepare', input);
  }

  async function buildNativeGeneration(input) {
    return nativeGeneration('build', input);
  }

  /* --------------- R1 唯一活跃游玩：carrier 上下文 / 重开 / 权威 latest 正文 --------------- */

  /** 协议级 correlation requestId（只用于发起 RPC，绝不冒充权威 turn requestId）。 */
  function protocolRequestId() {
    const c = globalThis.crypto;
    if (c !== undefined && c !== null && typeof c.randomUUID === 'function') return c.randomUUID();
    return `panel-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }

  function carrierPlayFailure(projectId, versionId, requestId, instanceId, code) {
    return Object.freeze({
      status: 'unavailable',
      projectId: typeof projectId === 'string' && projectId !== '' ? projectId : null,
      requestId: typeof requestId === 'string' && requestId !== '' ? requestId : null,
      versionId: typeof versionId === 'string' && versionId !== '' ? versionId : null,
      instanceId: typeof instanceId === 'string' && instanceId !== '' ? instanceId : null,
      code
    });
  }

  /**
   * 建立 carrier 上下文并清空 creator 选择身份：屏上同一时刻只允许一条 active play，
   * 因此 Panel 里既有的 ComposeFacts（由 carrier 合成 compose 驱动）是唯一游玩面。
   */
  function enterCarrierContext(projectId, versionId, instanceId) {
    publish({
      status: state.status,
      code: state.code,
      projects: state.projects,
      selected: null,
      detail: null,
      availability: null,
      availabilityCode: null,
      handoff: null,
      handoffCode: null,
      action: null,
      turn: null,
      play: null,
      compatibility: null,
      importSource: state.importSource,
      bound: null,
      memoryRepair: null,
      failedRecovery: null,
      authorWorkbench: null,
      carrier: Object.freeze({
        projectId,
        versionId,
        instanceId: typeof instanceId === 'string' && instanceId !== '' ? instanceId : null
      })
    });
  }

  function carrierTurnShape(status, projectId, instanceId, requestId, patch = {}) {
    return Object.freeze({
      contract: 'creator-panel-turn-result@3',
      status,
      projectId,
      instanceId,
      requestId: typeof requestId === 'string' && requestId !== '' ? requestId : null,
      turnId: null,
      text: null,
      display: null,
      code: null,
      ...patch
    });
  }

  /**
   * 只读 latest-cursor：hook `readLatestTurn`（host 路由到 imported adapter 的权威最近回合）。
   * - ok：publish 权威正文（requestId = 权威 turn requestId，绝不使用 correlation id）；
   * - absent：publish absent（该 requestId 是该实例没有完成回合的权威结论）；
   * - 传输失败/结果不合法：publish unavailable（固定码），不伪 absent、不锁死其它状态。
   * 迟到结果按 turnSeq + playSeq + carrier.instanceId 丢弃。
   */
  async function readLatestCarrierTurnInternal(input) {
    if (disposed) return state;
    const carrier = state.carrier;
    if (carrier === null) return state;
    const explicit = input !== null && typeof input === 'object' ? input.instanceId : undefined;
    const instanceId = typeof explicit === 'string' && explicit !== ''
      ? explicit
      : (typeof carrier.instanceId === 'string' && carrier.instanceId !== '' ? carrier.instanceId : null);
    if (instanceId === null) return state;
    const projectId = carrier.projectId;
    const requestId = protocolRequestId();
    const token = ++turnSeq;
    const playAt = playSeq;
    const stale = () => disposed || token !== turnSeq || playAt !== playSeq
      || state.carrier === null || state.carrier.instanceId !== instanceId;
    if (!hostAvailable || readLatestTurnHook === null) {
      publish({ ...currentBase(), status: state.status, code: state.code,
        turn: carrierTurnShape('unavailable', projectId, instanceId, requestId, { code: PANEL_CODE.turnUnavailable }) });
      return state;
    }
    let envelope = null;
    try {
      envelope = await readLatestTurnHook({ requestId, projectId, instanceId });
    } catch (error) {
      if (privateError === null) privateError = error;
      envelope = null;
    }
    if (stale()) return state;
    if (!isOk(envelope) || envelope.value === null || typeof envelope.value !== 'object') {
      publish({ ...currentBase(), status: state.status, code: state.code,
        turn: carrierTurnShape('unavailable', projectId, instanceId, requestId, { code: PANEL_CODE.turnUnavailable }) });
      return state;
    }
    const value = envelope.value;
    if (value.status === 'ok' && typeof value.text === 'string') {
      publish({
        ...currentBase(), status: state.status, code: state.code, failedRecovery: null,
        turn: carrierTurnShape('ok', projectId, instanceId, value.requestId, {
          turnId: typeof value.turnId === 'string' ? value.turnId : null,
          text: value.text,
          display: value.display ?? null,
          code: null
        })
      });
      return state;
    }
    if (value.status === 'absent') {
      publish({
        ...currentBase(), status: state.status, code: state.code,
        turn: carrierTurnShape('absent', projectId, instanceId,
          typeof value.requestId === 'string' ? value.requestId : requestId,
          { code: value.code ?? null })
      });
      return state;
    }
    publish({ ...currentBase(), status: state.status, code: state.code,
      turn: carrierTurnShape('unavailable', projectId, instanceId, requestId, { code: PANEL_CODE.turnUnavailable }) });
    return state;
  }

  /**
   * R2 合同（review 反例 P1）：carrier 切换（开始/继续）只能由公开方法自己守住真实状态机。
   * 提交/开/关/重开/记忆修复在途，或 action 结果 unknown 且尚未经既有 readTurn 读取确认时，
   * 必须拒绝切换：不 publish、不 enterCarrierContext、不调用原 api.openPlay/reopenPlay，
   * 原 carrier/play/action/turn/selected/draft 完整保持。不能只靠禁用 DOM 按钮掩盖公开方法。
   */
  function carrierSwitchRefused() {
    // R2 guard is about switching away from an ACTIVE play whose submit is unread. After the
    // player explicitly closed the play, the unknown belongs to the closed instance and must
    // not permanently lock the library (continue/new game). Recovery stays available on that
    // instance after reopening, with the original request/input.
    const activePlay = state.play !== null && state.play.status === 'ok';
    return repairPending || lifecyclePending || submitPending || playPending
      || (activePlay && state.action?.status === 'unknown' && !isUnknownActionReadConfirmed(state.action, state.turn));
  }

  /**
   * R1：开始导入作品的游玩。先设 carrier 上下文（清 creator 选择），再走**既有** openPlay
   * （host 按精确 imported 身份路由到 imported adapter 的 newPlay）；成功后 best-effort 读 latest。
   * 失败（refused/unavailable）→ 既有 rejected/unavailable play 状态，并清 carrier。
   */
  async function openCarrierPlayInternal(input) {
    // R2：真实状态门必须在最前面——在途/未确认时直接返回当前 state，
    // 不 publish、不 enterCarrierContext、不调 api.openPlay，原活跃游玩完整保留。
    if (disposed || carrierSwitchRefused()) return state;
    const projectId = input !== null && typeof input === 'object' ? input.projectId : undefined;
    const versionId = input !== null && typeof input === 'object' ? input.versionId : undefined;
    const requestIdInput = input !== null && typeof input === 'object' ? input.requestId : undefined;
    if (typeof projectId !== 'string' || projectId === '' || typeof versionId !== 'string' || versionId === '') {
      publish({ ...currentBase(), status: state.status, code: state.code,
        carrier: null,
        play: carrierPlayFailure(projectId, versionId, requestIdInput, null, PANEL_CODE.openPlayUnavailable) });
      return state;
    }
    const requestId = typeof requestIdInput === 'string' && requestIdInput !== ''
      ? requestIdInput : protocolRequestId();
    enterCarrierContext(projectId, versionId, null);
    const after = await api.openPlay({ projectId, versionId, requestId });
    if (disposed) return state;
    const play = after === null || typeof after !== 'object' ? null : after.play;
    if (play === null || play === undefined || play.status !== 'ok'
      || typeof play.instanceId !== 'string' || play.instanceId === '' || state.carrier === null) {
      if (state.carrier !== null) publish({ ...state, carrier: null });
      return state;
    }
    const openedVersionId = typeof play.versionId === 'string' && play.versionId !== ''
      ? play.versionId : versionId;
    publish({ ...state, carrier: Object.freeze({ projectId, versionId: openedVersionId, instanceId: play.instanceId }) });
    await readLatestCarrierTurnInternal({ instanceId: play.instanceId });
    return state;
  }

  /**
   * R1：继续（重开）导入作品的既有实例。新 hook `reopenPlay`（host 路由到 imported adapter 的
   * 原实例 reopen，返回 canonical open-play DTO）；成功后发布与 openPlay ok 相同的 play 状态并
   * best-effort 读权威 latest。被拒绝 → rejected + 清 carrier；不可用 → unavailable + 保留身份待重试。
   */
  async function continueCarrierPlayInternal(input) {
    // R2：真实状态门（原 repair/lifecycle/submit 门保留）+ 新增 playPending / unknown 未确认门；
    // 拒绝时直接返回当前 state，不 publish、不 enterCarrierContext、不调 reopenPlay。
    if (disposed || carrierSwitchRefused()) return state;
    const projectId = input !== null && typeof input === 'object' ? input.projectId : undefined;
    const versionId = input !== null && typeof input === 'object' ? input.versionId : undefined;
    const instanceId = input !== null && typeof input === 'object' ? input.instanceId : undefined;
    const requestIdInput = input !== null && typeof input === 'object' ? input.requestId : undefined;
    if (typeof projectId !== 'string' || projectId === '' || typeof instanceId !== 'string' || instanceId === ''
      || typeof versionId !== 'string' || versionId === '') {
      publish({ ...currentBase(), status: state.status, code: state.code,
        play: carrierPlayFailure(projectId, versionId, requestIdInput, instanceId, PANEL_CODE.openPlayUnavailable) });
      return state;
    }
    const requestId = typeof requestIdInput === 'string' && requestIdInput !== ''
      ? requestIdInput : protocolRequestId();
    if (!hostAvailable || reopenPlayHook === null) {
      enterCarrierContext(projectId, versionId, instanceId);
      publish({ ...state, status: state.status, code: state.code,
        play: carrierPlayFailure(projectId, versionId, requestId, instanceId, PANEL_CODE.openPlayUnavailable) });
      return state;
    }
    enterCarrierContext(projectId, versionId, instanceId);
    const token = ++playSeq;
    playPending = true;
    lifecyclePending = true;
    const selectAt = selectToken;
    const selectedAt = selectionId();
    publish({ ...state, status: state.status, code: state.code,
      play: { status: 'opening', projectId, requestId, versionId, instanceId, code: null } });
    let envelope = null;
    try {
      envelope = await reopenPlayHook({ requestId, projectId, instanceId });
    } catch (error) {
      if (privateError === null) privateError = error;
      envelope = null;
    } finally {
      lifecyclePending = false;
    }
    if (disposed || token !== playSeq || selectAt !== selectToken || selectedAt !== selectionId()
      || state.carrier === null || state.carrier.instanceId !== instanceId) return state;
    playPending = false;
    const value = isOk(envelope) ? envelope.value : null;
    if (value !== null && typeof value === 'object' && value.status === 'ok'
      && typeof value.instanceId === 'string' && value.instanceId !== '') {
      const dtoVersionId = typeof value.versionId === 'string' && value.versionId !== ''
        ? value.versionId : versionId;
      publish({ ...currentBase(), status: state.status, code: state.code,
        play: { status: 'ok', projectId, requestId: value.requestId, versionId: dtoVersionId, instanceId: value.instanceId, code: null },
        carrier: Object.freeze({ projectId, versionId: dtoVersionId, instanceId: value.instanceId }) });
      await readLatestCarrierTurnInternal({ instanceId: value.instanceId });
      return state;
    }
    if (value !== null && typeof value === 'object' && value.status === 'refused') {
      publish({ ...currentBase(), status: state.status, code: state.code,
        play: { status: 'rejected', projectId, requestId: requestId, versionId, instanceId: null, code: PANEL_CODE.openPlayRejected },
        carrier: null });
      return state;
    }
    publish({ ...currentBase(), status: state.status, code: state.code,
      play: carrierPlayFailure(projectId, versionId, requestId, instanceId, PANEL_CODE.openPlayUnavailable) });
    return state;
  }

  const api = Object.freeze({
    /** 已绑定产品会话：只允许选中当前服务实际返回的 requestId，不接受任意输入。 */
    async selectBoundRequest(requestId) {
      if (disposed || repairPending || readBoundSession === null) return state;
      const bound = state.bound;
      if (bound === null || (bound.status !== 'ready' && bound.status !== 'empty')
        || !bound.requests.some((item) => item.requestId === requestId)) return state;
      await loadBound(requestId);
      return state;
    },
    /**
     * 兼容新增：为当前作品打开该版本的游玩实例（E newPlay 的项目作用域入口）。
     * 拒绝与不可用分开：前者是版本/包不满足，后者是上游缺失或抛错。
     */
    async openPlay(input) {
      if (disposed || repairPending || lifecyclePending || submitPending) return state;
      const projectId = typeof input === 'object' && input !== null ? input.projectId : undefined;
      const versionId = typeof input === 'object' && input !== null ? input.versionId : undefined;
      const requestId = typeof input === 'object' && input !== null ? input.requestId : undefined;
      const bad = typeof projectId !== 'string' || projectId === '' || typeof versionId !== 'string' || versionId === ''
        || typeof requestId !== 'string' || requestId === '';
      if (bad || !hostAvailable || typeof openPlay !== 'function') {
        publish({ ...currentBase(), status: state.status, code: state.code, play: { status: 'unavailable', projectId, requestId: requestId ?? null, versionId: versionId ?? null, code: PANEL_CODE.openPlayUnavailable } });
        return state;
      }
      const token = ++playSeq;
      playPending = true;
      lifecyclePending = true;
      const selectAt = selectToken;
      const selectedAt = selectionId();
      const priorPlay = state.play;
      const restoring = priorPlay?.projectId === projectId && ['closed', 'close-unconfirmed'].includes(priorPlay.status);
      const failedPlay = code => restoring ? { ...priorPlay, status: 'close-unconfirmed', requestId, code }
        : { status: code === PANEL_CODE.openPlayRejected ? 'rejected' : 'unavailable', projectId, requestId, versionId, code };
      publish({ ...currentBase(), status: state.status, code: state.code,
        turn: restoring ? state.turn : null,
        play: { ...(restoring ? priorPlay : {}), status: 'opening', projectId, versionId, requestId, code: null } });
      let envelope;
      try {
        try { envelope = await openPlay({ projectId, versionId, requestId }); }
        finally { lifecyclePending = false; }
      } catch (error) {
        if (disposed || token !== playSeq || selectAt !== selectToken || selectedAt !== selectionId()) return state;
        playPending = false;
        publish({ ...currentBase(), status: state.status, code: state.code, play: failedPlay(PANEL_CODE.openPlayRejected) });
        return state;
      }
      if (disposed) return state;
      if (disposed || token !== playSeq || selectAt !== selectToken || selectedAt !== selectionId()) return state;
      playPending = false;
      const value = isOk(envelope) ? envelope.value : null;
      if (value !== null && typeof value === 'object' && value.status === 'ok' && typeof value.instanceId === 'string') {
        const resume = safeOpenPlayResume(value.resume);
        if (resume === null) {
          publish({ ...currentBase(), status: state.status, code: state.code, play: { status: 'ok', projectId, requestId, versionId, instanceId: value.instanceId, code: null } });
          await loadBound(null, value.instanceId);
          return state;
        }
        const turnStatus = resume.status;
        const turnText = turnStatus === 'ok' ? resume.text : null;
        const turnDisplay = turnStatus === 'ok' ? resume.display : null;
        publish({
          ...currentBase(),
          status: state.status,
          code: state.code,
          play: { status: 'ok', projectId, requestId, versionId, instanceId: value.instanceId, code: null },
          action: {
            status: 'ok', projectId, requestId: resume.requestId, instanceId: value.instanceId,
            turnId: resume.turnId, version: resume.version, replayed: false, maybeSubmitted: false,
            code: null, message: null
          },
          turn: {
            status: turnStatus, projectId, requestId: resume.requestId, instanceId: value.instanceId,
            turnId: resume.turnId, text: turnText, display: turnDisplay,
            code: turnStatus === 'unavailable' ? PANEL_CODE.turnUnavailable : null
          }
        });
        await loadBound(resume.requestId, value.instanceId);
        return state;
      }
      if (value !== null && typeof value === 'object' && value.status === 'refused') {
        publish({ ...currentBase(), status: state.status, code: state.code, play: failedPlay(PANEL_CODE.openPlayRejected) });
        return state;
      }
      publish({ ...currentBase(), status: state.status, code: state.code, play: failedPlay(PANEL_CODE.openPlayUnavailable) });
      return state;
    },
    /**
     * R1 唯一活跃游玩（导入作品）：开始该版本的游玩。走既有 openPlay（host 精确身份路由），
     * 成功自动 best-effort 读权威 latest 正文。公开面返回 state。
     */
    async openCarrierPlay(input) {
      return openCarrierPlayInternal(input);
    },
    /** R1 唯一活跃游玩（导入作品）：重开既有实例（新 hook reopenPlay），成功自动读 latest。 */
    async continueCarrierPlay(input) {
      return continueCarrierPlayInternal(input);
    },
    /** R1 P1-B：只读 carrier 实例的权威最近正文（结果写 state.turn；不提交、不调模型）。 */
    async readLatestCarrierTurn(input) {
      return readLatestCarrierTurnInternal(input);
    },
    async repairMemory(input) {
      if (disposed || repairPending || lifecyclePending || submitPending || !hostAvailable || repairBoundMemory === null) return state;
      let identity;
      try { identity = BoundMemoryRepairInputSchema.parse(input); } catch { return state; }
      const bound = state.bound;
      if (bound?.status !== 'ready' || bound.instanceId !== identity.instanceId || bound.selected?.requestId !== identity.requestId) return state;
      const selectedAt = selectToken, playAt = playSeq;
      repairPending = true;
      publish({ ...state, memoryRepair: { ...identity, status: 'busy', version: null } });
      let result = { contract: BOUND_MEMORY_REPAIR_CONTRACT, ...identity, status: 'unconfirmed', version: null };
      try {
        const envelope = await repairBoundMemory(identity);
        if (isOk(envelope)) result = parseBoundMemoryRepairResult(envelope.value, identity);
        else privateError = envelope?.error ?? envelope;
      } catch (error) { privateError = error; }
      finally { repairPending = false; }
      if (disposed || !hostAvailable || selectedAt !== selectToken || playAt !== playSeq
        || state.bound?.instanceId !== identity.instanceId || state.bound?.selected?.requestId !== identity.requestId) return state;
      publish({ ...state, memoryRepair: result });
      await loadBound(identity.requestId, identity.instanceId);
      return state;
    },
    async closePlay(input) {
      if (disposed || repairPending || lifecyclePending || submitPending || !hostAvailable || closePlayAction === null) return state;
      const play = state.play;
      const projectId = input?.projectId, instanceId = input?.instanceId, requestId = input?.requestId;
      // R1 唯一活跃游玩：carrier active 时没有 creator selection，允许 projectId 命中 carrier 身份。
      const carrierProjectId = state.carrier === null ? null : state.carrier.projectId;
      const identityOk = projectId === selectionId() || (carrierProjectId !== null && projectId === carrierProjectId);
      if (!play || !['ok', 'closed', 'close-unconfirmed'].includes(play.status)
        || !identityOk || play.projectId !== projectId || play.instanceId !== instanceId
        || typeof requestId !== 'string' || requestId === '') return state;
      const token = ++playSeq, selectedAt = selectToken;
      lifecyclePending = true;
      // Pending body reads must not revive an older open-state transition.
      turnSeq += 1;
      publish({ ...state, play: { ...play, status: 'closing', requestId, code: null } });
      let value = null;
      try {
        const envelope = await closePlayAction({ projectId, instanceId, requestId });
        if (isOk(envelope)) value = parseClosePlayResult(envelope.value, { projectId, instanceId, requestId });
        else privateError = envelope?.error ?? envelope;
      } catch (error) { privateError = error; }
      finally { lifecyclePending = false; }
      // R1：carrier active 时没有 creator selection；关闭后的迟到门必须同样接受 carrier 身份。
      const closeSelectionStill = selectionId() === projectId
        || (state.carrier !== null && state.carrier.projectId === projectId);
      if (disposed || token !== playSeq || selectedAt !== selectToken || !closeSelectionStill) return state;
      publish({ ...state, play: { ...play, requestId, status: value?.status === 'closed' ? 'closed' : 'close-unconfirmed', code: null } });
      await loadBound();
      return state;
    },
    /**
     * 兼容新增：读取同回合正文。只暴露展示文本与回合身份，不解释其它上游字段。
     * 失败只留固定码，不推翻已有的 action 状态。
     */
    async readTurn(input) {
      if (disposed) return state;
      const projectId = typeof input === 'object' && input !== null ? input.projectId : undefined;
      const instanceId = typeof input === 'object' && input !== null ? input.instanceId : undefined;
      const requestId = typeof input === 'object' && input !== null ? input.requestId : undefined;
      const turnId = typeof input === 'object' && input !== null ? (input.turnId ?? null) : null;
      const bad = typeof projectId !== 'string' || projectId === '' || typeof instanceId !== 'string' || instanceId === ''
        || typeof requestId !== 'string' || requestId === '' || (turnId !== null && typeof turnId !== 'string');
      if (bad || !hostAvailable || typeof readTurnResult !== 'function') {
        publish({ ...currentBase(), status: state.status, code: state.code, turn: { status: 'unavailable', projectId, requestId: requestId ?? null, instanceId: instanceId ?? null, code: PANEL_CODE.turnUnavailable } });
        return state;
      }
      const token = ++turnSeq;
      const playAt = playSeq;
      const openWasPending = playPending;
      const selectAt = selectToken;
      const selectedAt = selectionId();
      const staleRead = () => disposed || token !== turnSeq || selectAt !== selectToken
        || selectedAt !== selectionId() || playAt !== playSeq
        || (openWasPending && (playPending || state.play?.status !== 'ok'));
      let envelope;
      try {
        envelope = await readTurnResult({ projectId, instanceId, requestId, turnId });
      } catch (error) {
        if (staleRead()) return state;
        if (privateError === null) privateError = error;
        publish({ ...currentBase(), status: state.status, code: state.code, turn: { status: 'unavailable', projectId, requestId, instanceId, code: PANEL_CODE.turnUnavailable } });
        return state;
      }
      if (staleRead()) return state;
      if (!isOk(envelope) || envelope.value === null || typeof envelope.value !== 'object') {
        publish({ ...currentBase(), status: state.status, code: state.code, turn: { status: 'unavailable', projectId, requestId, instanceId, code: PANEL_CODE.turnUnavailable } });
        return state;
      }
      const value = envelope.value;
      const clearsRecovery = value.status === 'ok' && state.failedRecovery !== null
        && state.failedRecovery?.requestId === requestId;
      publish({
        ...currentBase(),
        status: state.status,
        code: state.code,
        ...(clearsRecovery ? { failedRecovery: null } : {}),
        turn: { status: value.status, projectId, requestId: value.requestId, instanceId: value.instanceId, turnId: value.turnId, text: value.text, display: value.display ?? null, code: value.code }
      });
      if (value.status === 'ok') await loadBound(requestId, instanceId);
      return state;
    },
    /**
     * R3-A：显式失败请求恢复（只读）。浏览器只提供三身份；原 input 由 host 封存
     * attempt 给出，不会由客户端提供，也不会创建新 requestId。committed 由调用方
     * 再走既有 readTurn 读回，本方法绝不提交。
     */
    async recoverFailedRequest(input) {
      if (disposed) return state;
      const projectId = typeof input === 'object' && input !== null ? input.projectId : undefined;
      const instanceId = typeof input === 'object' && input !== null ? input.instanceId : undefined;
      const requestId = typeof input === 'object' && input !== null ? input.requestId : undefined;
      const ids = { projectId, instanceId, requestId };
      const bad = typeof projectId !== 'string' || projectId === '' || typeof instanceId !== 'string' || instanceId === ''
        || typeof requestId !== 'string' || requestId === '' || requestId.length > 160;
      if (bad || !hostAvailable || recoverFailedRequestAction === null) {
        publish({ ...currentBase(), status: state.status, code: state.code,
          failedRecovery: { status: 'unavailable', code: PANEL_CODE.recoveryUnavailable, ...ids } });
        return state;
      }
      const token = ++recoverySeq;
      const selectAt = selectToken;
      const selectedAt = selectionId();
      publish({ ...currentBase(), status: state.status, code: state.code,
        failedRecovery: { status: 'loading', code: null, ...ids } });
      let envelope;
      try { envelope = await recoverFailedRequestAction({ projectId, instanceId, requestId }); }
      catch (error) {
        if (disposed || token !== recoverySeq || selectAt !== selectToken || selectedAt !== selectionId()) return state;
        if (privateError === null) privateError = error;
        publish({ ...currentBase(), status: state.status, code: state.code,
          failedRecovery: { status: 'unavailable', code: PANEL_CODE.recoveryUnavailable, ...ids } });
        return state;
      }
      if (disposed || token !== recoverySeq || selectAt !== selectToken || selectedAt !== selectionId()) return state;
      if (!isOk(envelope) || envelope.value === null || typeof envelope.value !== 'object') {
        publish({ ...currentBase(), status: state.status, code: state.code,
          failedRecovery: { status: 'unavailable', code: PANEL_CODE.recoveryUnavailable, ...ids } });
        return state;
      }
      const value = envelope.value;
      // Only the fixed DTO fields cross into controller state; no attempt packets or raw errors.
      publish({ ...currentBase(), status: state.status, code: state.code,
        failedRecovery: { status: value.status, code: value.code, projectId: value.projectId,
          instanceId: value.instanceId, requestId: value.requestId, attemptId: value.attemptId,
          baseVersion: value.baseVersion, commit: value.commit,
          input: value.input, turnId: value.turnId, version: value.version } });
      return state;
    },
    /**
     * 兼容新增动作接缝：提交一段文字。**只更新提交状态**，不冒充同回合正文结果。
     * 双提交保护：同一 controller 在途时再次调用直接返回当前状态。
     */
    async submitText(input) {
      if (disposed || repairPending || lifecyclePending || submitPending
        || ['closing', 'closed', 'close-unconfirmed'].includes(state.play?.status)) return state;
      const projectId = typeof input === 'object' && input !== null ? input.projectId : undefined;
      const instanceId = typeof input === 'object' && input !== null ? input.instanceId : undefined;
      const requestId = typeof input === 'object' && input !== null ? input.requestId : undefined;
      const text = typeof input === 'object' && input !== null ? input.text : undefined;
      const validText = typeof text === 'string' && text.trim() !== '';
      if (!actionReady || !hostAvailable) {
        publish({ ...currentBase(), status: state.status, code: state.code, action: { status: 'unavailable', projectId, requestId: requestId ?? null, instanceId: instanceId ?? null, code: PANEL_CODE.actionUnavailable } });
        return state;
      }
      if (typeof projectId !== 'string' || projectId === '' || typeof instanceId !== 'string' || instanceId === ''
        || typeof requestId !== 'string' || requestId === '' || !validText) {
        publish({ ...currentBase(), status: state.status, code: state.code, action: { status: 'rejected', projectId, requestId: requestId ?? null, instanceId: instanceId ?? null, code: PANEL_CODE.actionRejected } });
        return state;
      }
      if (state.action !== null && state.action.status === 'busy') return state;
      publish({ ...currentBase(), status: state.status, code: state.code, action: { status: 'busy', projectId, requestId, instanceId, code: null } });
      const token = ++actionSeq;
      const selectAt = selectToken;
      const selectedAt = selectionId();
      let envelope;
      submitPending = true;
      try {
        try { envelope = await submitTextAction({ projectId, instanceId, requestId, text }); }
        finally { submitPending = false; }
      } catch (error) {
        if (disposed || token !== actionSeq || selectAt !== selectToken || selectedAt !== selectionId()) return state;
        if (privateError === null) privateError = error;
        const diagnostic = safeSubmitDiagnostic(error?.diagnostic ?? error?.details,
          { projectId, instanceId, requestId });
        const failureStatus = submitFailureStatus(diagnostic);
        publish({ ...currentBase(), status: state.status, code: state.code, action: {
          status: failureStatus, projectId, requestId, instanceId,
          code: failureStatus === 'error' ? PANEL_CODE.actionNotCommitted
            : failureStatus === 'unknown' ? PANEL_CODE.actionUncertain : PANEL_CODE.actionUnavailable,
          ...(diagnostic === null ? {} : { diagnostic })
        } });
        return state;
      }
      if (disposed || token !== actionSeq || selectAt !== selectToken || selectedAt !== selectionId()) return state;
      if (!isOk(envelope) || envelope.value === null || typeof envelope.value !== 'object') {
        const diagnostic = safeSubmitDiagnostic(envelope?.error?.diagnostic,
          { projectId, instanceId, requestId });
        const failureStatus = submitFailureStatus(diagnostic);
        publish({ ...currentBase(), status: state.status, code: state.code, action: {
          status: failureStatus, projectId, requestId, instanceId,
          code: failureStatus === 'error' ? PANEL_CODE.actionNotCommitted
            : failureStatus === 'unknown' ? PANEL_CODE.actionUncertain : PANEL_CODE.actionUnavailable,
          ...(diagnostic === null ? {} : { diagnostic })
        } });
        return state;
      }
      const value = envelope.value;
      // A successful submit (including a same-request replay) resolves the recovered failure;
      // the recovery panel must not keep offering a retry afterwards.
      publish({
        ...currentBase(),
        status: state.status,
        code: state.code,
        failedRecovery: value.status === 'ok' ? null : state.failedRecovery,
        action: {
          status: value.status,
          projectId,
          requestId: value.requestId,
          instanceId: value.instanceId,
          turnId: value.turnId,
          version: value.version,
          replayed: value.replayed,
          maybeSubmitted: value.maybeSubmitted,
          code: value.code,
          message: value.message
        }
      });
      if (value.status === 'ok') await loadBound(requestId, instanceId);
      return state;
    },
    /** CL-INT-001：读当前选择的兼容说明；结果写 `state.compatibility`。 */
    readCompatibility: readCompatibilityForSelection,
    /** CL-IMPORT-RPC-031：导入可信来源；结果写 state.importSource。 */
    importSource: importSourceForSelection,
    /**
     * CL-DRAFT-ACTION-INTEGRATION-1752：取回 host 侧 C03 draft.set 事件并**只填草稿**。
     * 不自动发送、不调模型、不写账本；事件由 remote 合同二次校验后到达。
     */
    async requestDraftActions(input) {
      if (disposed) return state;
      const projectId = input !== null && typeof input === 'object' ? input.projectId : undefined;
      if (!hostAvailable || draftActionsAction === null || typeof projectId !== 'string' || projectId === '') return state;
      let envelope;
      try {
        envelope = await draftActionsAction({ projectId });
      } catch (error) {
        if (privateError === null) privateError = error;
        return state;
      }
      if (!isOk(envelope) || envelope.value === null || typeof envelope.value !== 'object' || !Array.isArray(envelope.value.events)) return state;
      for (const event of envelope.value.events) {
        if (event !== null && typeof event === 'object' && event.kind === 'draft.set' && typeof event.text === 'string') {
          applyDraftSet(event.text);
        }
      }
      return state;
    },
    enterAuthorWorkbench,
    authorWorkbenchGetState,
    authorPropose,
    authorRevise,
    authorReject,
    authorConfirm,
    authorReconcile,
    authorClose,
    // R9 native generation: explicit two-stage calls over the current confirmed workbench.
    prepareNativeGeneration,
    buildNativeGeneration,
    getState: () => state,
    // CL-UI-CONSUMER-INTEGRATION-1609：显式草稿入口（原文保真；不触发提交）。
    applyDraftSet,
    appendDraft: draftAppendDraft,
    proposeDraftPrefill: draftProposeDraftPrefill,
    applyDraftPrefill: draftApplyDraftPrefill,
    applyDraftEdit: draftApplyEdit,
    clearDraft: draftClearDraft,
    getDraftPrefill: draftGetPrefill,
    getDraftBinding: draftGetBinding,
    getDraftOp: draftGetOp,
    getDraft: () => draftValue,
    subscribeDraft(listener) {
      if (typeof listener !== 'function') return () => {};
      draftListeners.add(listener);
      return () => { draftListeners.delete(listener); };
    },
    // 已销毁的 controller 不得再声称连接：面板读不到它，但它仍可能被旧引用查询。
    isConnected: () => !disposed && connected && hostAvailable,
    /** 由集成方在 Remote 撤销/重供时调用；撤销即失效在途 token，旧结果不得复活。 */
    setHostAvailable(available) {
      if (disposed) return state;
      const next = available === true;
      if (next === hostAvailable) return state;
      hostAvailable = next;
      if (!next) {
        listToken += 1;
        selectToken += 1;
        compatSeq += 1;
        importSeq += 1;
        boundSeq += 1;
        authorSeq += 1;
        playPending = false;
        // 旧的列表/选择保留为只读可见数据，但连接不可用；在途导入/已绑定会话读取作废。
        publish({ status: 'error', code: PANEL_CODE.unavailable, ...currentBase(), importSource: null, bound: null, memoryRepair: null });
      } else {
        // 重连：保留选中 id 以待恢复，但丢弃上一代的详情，避免显示过期的版本/摘要。
        // 重连：实例/回合/动作都属于上一代，必须丢弃（不把旧回合当新实例结果）。
        // 兼容说明同理：上一代的证据不得冒充当前修订。
        compatSeq += 1;
        publish({ status: state.status, code: state.code, projects: state.projects, selected: state.selected, detail: null, availability: null, availabilityCode: null, handoff: null, handoffCode: null, action: null, turn: null, play: null, compatibility: null, importSource: state.importSource, bound: null });
        void loadBound();
      }
      return state;
    },
    subscribe(listener) {
      if (typeof listener !== 'function') return () => {};
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    refresh,
    select,
    dispose() {
      disposed = true;
      listToken += 1;
      selectToken += 1;
      compatSeq += 1;
      boundSeq += 1;
      playPending = false;
      privateError = null;
      listeners.clear();
      draftListeners.clear();
      draftPrefillState = null;
      draftWriteState = null;
      draftBindingKeySeen = null;
      draftBindingSeq = 0;
      draftIntentSeen.clear();
    }
  });

  return api;
}

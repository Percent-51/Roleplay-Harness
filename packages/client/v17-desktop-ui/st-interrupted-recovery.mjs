function cleanStr(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function explicitBranchId(snapshot) {
  return (
    cleanStr(snapshot?.branchId) ||
    cleanStr(snapshot?.memoryScope?.branchId) ||
    cleanStr(snapshot?.stShellState?.scope?.branchId) ||
    ''
  );
}

function reject(reason) {
  return {
    valid: false,
    reason,
    canApplySnapshot: false,
    allowRestoreDraft: false,
    allowResendPrompt: false,
    clearHint: false,
    interruptedReply: null,
    recoveryUnavailable: false,
    message: '',
  };
}

export function extractStInterruptedHint(snapshot, { isTrial = false } = {}) {
  if (isTrial || !snapshot || typeof snapshot !== 'object') return null;
  if (snapshot.runtimeId !== 'sillytavern' || snapshot.protocol === 'lwn/v1') return null;
  const requestId = cleanStr(snapshot.interruptedRequestId);
  if (!requestId) return null;
  const workId = cleanStr(snapshot.workId);
  const sessionId = cleanStr(snapshot.sessionId);
  const branchId = explicitBranchId(snapshot);
  if (!workId || !sessionId || !branchId) return null;
  return {
    scope: { runtimeId: 'sillytavern', workId, sessionId, branchId },
    requestId,
    key: `${workId}::${sessionId}::${branchId}::${requestId}`,
    baseSnapshotRevision: snapshot.revision != null ? String(snapshot.revision) : '',
  };
}

export function sameExactStInterruptedScope(scope, snapshot) {
  if (!scope || !snapshot || typeof scope !== 'object' || typeof snapshot !== 'object') return false;
  if (scope.runtimeId !== 'sillytavern' || snapshot.runtimeId !== 'sillytavern') return false;
  if (snapshot.protocol === 'lwn/v1') return false;
  const sWork = cleanStr(scope.workId);
  const sSession = cleanStr(scope.sessionId);
  const sBranch = cleanStr(scope.branchId);
  if (!sWork || !sSession || !sBranch) return false;
  const workId = cleanStr(snapshot.workId);
  const sessionId = cleanStr(snapshot.sessionId);
  const branchId = explicitBranchId(snapshot);
  if (!workId || !sessionId || !branchId) return false;
  return sWork === workId && sSession === sessionId && sBranch === branchId;
}

export function interpretStInterruptedInspection({ expectedScope, expectedRequestId, response } = {}) {
  const reqId = cleanStr(expectedRequestId);
  if (!reqId || !expectedScope || !response || typeof response !== 'object') {
    return reject('scope-or-id-mismatch');
  }
  if (!sameExactStInterruptedScope(expectedScope, response)) {
    return reject('scope-mismatch');
  }
  const outcome = response.requestOutcome && typeof response.requestOutcome === 'object' && !Array.isArray(response.requestOutcome)
    ? response.requestOutcome
    : null;
  const receivedReqId = cleanStr(outcome?.requestId);
  if (!outcome || !receivedReqId || receivedReqId !== reqId) {
    return reject('missing-or-mismatched-outcome-id');
  }
  const evidence = response.requestEvidence && typeof response.requestEvidence === 'object' && !Array.isArray(response.requestEvidence)
    ? response.requestEvidence
    : null;
  const rawIr = evidence?.interruptedReply && typeof evidence.interruptedReply === 'object' && !Array.isArray(evidence.interruptedReply)
    ? evidence.interruptedReply
    : null;
  const interruptedReply = rawIr
    ? {
        draft: typeof rawIr.draft === 'string' ? rawIr.draft : '',
        text: typeof rawIr.text === 'string' ? rawIr.text : '',
        baseRevision: rawIr.baseRevision ?? null,
        hasAttachments: rawIr.hasAttachments === true,
      }
    : null;
  const recoveryUnavailable = response.interruptedReplyError === 'ST_RECOVERY_UNAVAILABLE';

  // Case A: terminal completed (note: real completed replies may omit requestEvidence).
  if (outcome.state === 'terminal' && outcome.outcome === 'completed') {
    if (evidence && (evidence.committed === false || Boolean(rawIr))) {
      return reject('contradictory-outcome-evidence');
    }
    return {
      valid: true,
      status: 'completed',
      canApplySnapshot: true,
      allowRestoreDraft: false,
      allowResendPrompt: false,
      clearHint: true,
      interruptedReply: null,
      recoveryUnavailable: false,
      message: '上次中断的请求已确认完成并保存，已同步最新回复，无需重发。',
    };
  }

  // Case B: still accepted/running.
  if (outcome.state === 'accepted') {
    if (evidence && (evidence.committed === true || Boolean(rawIr))) {
      return reject('contradictory-outcome-evidence');
    }
    return {
      valid: true,
      status: 'accepted',
      canApplySnapshot: false,
      allowRestoreDraft: false,
      allowResendPrompt: false,
      clearHint: false,
      interruptedReply: null,
      recoveryUnavailable: false,
      message: '该请求仍在后台处理中，请稍后再核对，切勿重复发送。',
    };
  }

  // Case C: terminal failed/cancelled or not-accepted.
  const isFailureLike =
    (outcome.state === 'terminal' && (outcome.outcome === 'failed' || outcome.outcome === 'cancelled'))
    || outcome.state === 'not-accepted';
  if (isFailureLike) {
    if (evidence?.committed === true) {
      return reject('contradictory-outcome-evidence');
    }
    if (evidence?.committed !== false) {
      return reject('missing-uncommitted-evidence');
    }
    return {
      valid: true,
      status: outcome.outcome === 'cancelled' ? 'cancelled' : 'failed',
      canApplySnapshot: false,
      allowRestoreDraft: Boolean(interruptedReply?.draft),
      allowResendPrompt: true,
      clearHint: false,
      interruptedReply,
      recoveryUnavailable,
      message: recoveryUnavailable
        ? '当前暂时无法读取本地中断稿（不代表没有中断稿），可稍后再试核对；原档未写入这一楼，不代表上游未计费。'
        : '上一次发送未写入原档楼层（不代表上游未计费）。下方仅作纯文本核对，可按需取回原输入后发起新的发送。',
    };
  }

  // Case D: unknown outcome — protect original ID, forbid resend.
  if (outcome.state === 'unknown') {
    if (evidence?.committed === true) {
      return reject('contradictory-outcome-evidence');
    }
    return {
      valid: true,
      status: 'unknown',
      canApplySnapshot: false,
      allowRestoreDraft: false,
      allowResendPrompt: false,
      clearHint: false,
      interruptedReply,
      recoveryUnavailable,
      message: recoveryUnavailable
        ? '当前暂时无法读取本地中断稿（不代表没有中断稿），且原请求状态仍未确认；已保护原号，请稍后再核对，切勿直接重发。'
        : '原请求结果尚未确认（unknown），已保护原号，切勿直接重发；可先核对下方纯文本记录或稍后再次核对。',
    };
  }

  return reject('invalid-outcome-state');
}

export function resolveStDraftRestore({
  currentComposerValue = '',
  draftText = '',
  hasAttachments = false,
  forceOverwrite = false,
  expectedOverwriteValue = null,
} = {}) {
  const draft = typeof draftText === 'string' ? draftText : '';
  if (!draft) {
    return {
      applied: false,
      blockedByExistingDraft: false,
      reason: 'empty-draft',
      message: '未找到可取回的原始输入。',
    };
  }
  const current = String(currentComposerValue ?? '');
  if (current.trim().length > 0) {
    if (!forceOverwrite) {
      return {
        applied: false,
        blockedByExistingDraft: true,
        reason: 'existing-draft',
        expectedOverwriteValue: current,
        message: '输入框已有新内容，未覆盖你的新草稿。请先清空输入框，或点「确认替换为原稿」。',
      };
    }
    if (typeof expectedOverwriteValue !== 'string' || expectedOverwriteValue !== current) {
      return {
        applied: false,
        blockedByExistingDraft: true,
        reason: 'existing-draft-changed',
        expectedOverwriteValue: current,
        message: '输入框中的新草稿在确认前已变化，已中止覆盖；请核对最新内容后再确认替换。',
      };
    }
  }
  return {
    applied: true,
    blockedByExistingDraft: false,
    nextValue: draft,
    message: hasAttachments
      ? '已取回原输入草稿（未自动发送；原消息附带的附件需重新选择）。'
      : '已取回原输入草稿（未自动发送，请确认后作为新消息发送）。',
  };
}

export function canExecuteStInterruptedAction({
  action = 'inspect',
  curState = null,
  liveSnapshot = null,
  inPlayView = true,
  isTrial = false,
  isStreaming = false,
  navCurrent = true,
  buttonKey = '',
  buttonRequestId = '',
} = {}) {
  if (!inPlayView || isTrial || isStreaming || !navCurrent) {
    return { allowed: false, reason: 'inactive-or-busy' };
  }
  const hint = curState?.hint;
  if (!hint || !cleanStr(hint.key) || !cleanStr(hint.requestId)) {
    return { allowed: false, reason: 'missing-hint' };
  }
  if (curState.dismissedKey === hint.key) {
    return { allowed: false, reason: 'hint-dismissed' };
  }
  if (!sameExactStInterruptedScope(hint.scope, liveSnapshot)) {
    return { allowed: false, reason: 'scope-mismatch' };
  }
  const btnKey = cleanStr(buttonKey);
  if (btnKey && btnKey !== hint.key) {
    return { allowed: false, reason: 'stale-button-key' };
  }
  const btnReqId = cleanStr(buttonRequestId);
  if (btnReqId && btnReqId !== hint.requestId) {
    return { allowed: false, reason: 'stale-button-request-id' };
  }
  if (action === 'inspect') {
    if (curState.loading === true) {
      return { allowed: false, reason: 'already-loading' };
    }
    return { allowed: true };
  }
  if (action === 'restore') {
    if (curState.loading === true) {
      return { allowed: false, reason: 'loading-in-progress' };
    }
    if (!curState.inspection?.valid || !curState.inspection?.allowRestoreDraft || !curState.inspection?.interruptedReply?.draft) {
      return { allowed: false, reason: 'restore-not-allowed' };
    }
    if (curState.inspectionHintKey !== hint.key || curState.inspectionRequestId !== hint.requestId) {
      return { allowed: false, reason: 'inspection-hint-mismatch' };
    }
    if (typeof curState.inspectedNavCheck === 'function' && !curState.inspectedNavCheck()) {
      return { allowed: false, reason: 'inspection-nav-stale' };
    }
    return { allowed: true };
  }
  return { allowed: true };
}

export function verifyStDeleteMessageReceipt(receipt, expectedRevision) {
  if (!receipt || typeof receipt !== 'object') return { ok: false };
  if (receipt.status !== 'applied') return { ok: false };
  if (!Number.isSafeInteger(receipt.revision)) return { ok: false };
  if (Number.isSafeInteger(expectedRevision)) {
    if (receipt.revision <= expectedRevision) return { ok: false };
  } else if (receipt.revision < 0) {
    return { ok: false };
  }
  return { ok: true, revision: receipt.revision };
}

export function classifyStDeleteMessageError(error) {
  const code = String(error?.code || '');
  if (code === 'ST_HISTORY_CHECKPOINT_REQUIRED') {
    return {
      kind: 'checkpoint-required',
      message: '该楼层缺少可核对的结算依据，已保留原存档（未删除）。如需改写后续走向，请从有检查点的更早楼层另开分支。'
    };
  }
  const msg = String(error?.message || '');
  if (
    code === 'RPH_02_NO_RECEIPT'
    || code === 'REQUEST_OUTCOME_UNKNOWN'
    || error?.aborted === true
    || error?.name === 'AbortError'
    || /Failed to fetch|NetworkError|Load failed|ERR_NETWORK|network error/i.test(msg)
  ) {
    return {
      kind: 'no-receipt',
      message: '未收到删除回执，正在重读原档核对修订与目标楼层。'
    };
  }
  if (code === 'SESSION_MESSAGE_DELETE_UNSUPPORTED' || error?.unsupported === true) {
    return {
      kind: 'unsupported',
      message: '当前引擎不支持单条删除消息，原消息已保留；如需改写走向，可从对应楼层另开分支。'
    };
  }
  return {
    kind: 'other',
    message: msg || '删除消息失败，请以当前存档为准。'
  };
}

function parseNonNegativeRev(value) {
  if (Number.isSafeInteger(value) && value >= 0) return value;
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
    const n = Number(value.trim());
    if (Number.isSafeInteger(n) && n >= 0) return n;
  }
  return null;
}

export function describeStDeleteReconcileRead(snapshot, targetMessageId, expectedRevision) {
  const rows = Array.isArray(snapshot?.messages)
    ? snapshot.messages
    : (Array.isArray(snapshot?.stShellState?.snapshot?.messages) ? snapshot.stShellState.snapshot.messages : null);
  if (!rows || rows.length === 0) {
    return '未收到删除回执，重读返回的楼层信息不完整，请刷新原档核对目标楼层。';
  }
  const target = String(targetMessageId || '');
  const hasKnownIds = rows.some(row => row && (row.messageId !== undefined || row.id !== undefined));
  if (!hasKnownIds) {
    return '未收到删除回执，重读返回的楼层标识不完整，请刷新原档核对目标楼层。';
  }
  const stillPresent = rows.some(row => {
    const rid = row?.messageId !== undefined ? row.messageId : row?.id;
    return rid !== undefined && String(rid) === target;
  });
  if (stillPresent) {
    return '未收到删除回执，重读原档确认目标楼层仍在；请核对当前修订与内容。';
  }
  const readRev = parseNonNegativeRev(snapshot?.revision);
  const expRev = parseNonNegativeRev(expectedRevision);
  if (readRev !== null && expRev !== null && readRev > expRev) {
    return '未收到删除回执，重读原档确认修订已更新且目标楼层已不在列表中。';
  }
  return '未收到删除回执，已重读最新原档但暂无法确认删除是否生效，请核对当前楼层。';
}

/**
 * Builds a persistent `state.stInterruptedState` entry from a failed/cancelled
 * `playRead` response ONLY when the response carries a matching branch scope,
 * matching `interruptedRequestId`, and verified `committed === false` evidence
 * (`interpretStInterruptedInspection` valid & failed/cancelled).
 * Never mutates saved messages, never triggers resend, never runs on trial sessions.
 */
export function captureVerifiedStInterruptedState({
  expectedScope,
  expectedRequestId,
  response,
  isTrial = false,
} = {}) {
  if (isTrial || !expectedScope || !response || typeof response !== 'object') return null;
  const reqId = cleanStr(expectedRequestId);
  if (!reqId) return null;
  const hint = extractStInterruptedHint(response, { isTrial: false });
  if (!hint || hint.requestId !== reqId) return null;
  if (!sameExactStInterruptedScope(expectedScope, response)) return null;
  const inspection = interpretStInterruptedInspection({
    expectedScope,
    expectedRequestId: reqId,
    response,
  });
  if (!inspection?.valid || (inspection.status !== 'failed' && inspection.status !== 'cancelled')) {
    return null;
  }
  return {
    hint,
    loading: false,
    inspection,
    confirmOverwrite: false,
    dismissedKey: '',
  };
}

import { hasLwnInterruptedDraft } from './lwn-play.mjs';

export const PLAY_RECOVERY_STORAGE_KEY = 'rph.pendingPlayRecovery.v1';
export const PLAY_RECOVERY_TTL_MS = 24 * 60 * 60 * 1000;
export const PLAY_RECOVERY_MAX_ENTRIES = 12;

export const PLAY_STAGE_LABELS = Object.freeze({
  waiting: '接续上轮',
  preparing: '准备上下文',
  retrieval: '检索世界书与记忆',
  host: '主持',
  actor: '人物',
  actors: '人物',
  arbiter: '判官',
  model: '模型响应',
  reasoning: '模型思考',
  tool: '工具调用',
  writing: '正文生成',
  narrator: '主笔',
  chronicler: '场记',
  director: '导演调度',
  recall: '世界书召回',
  writer: '正文生成',
  narrative: '正文生成',
  settlement: '回合结算',
  archive: '记忆归档',
  options: '行动建议',
  memory: '记忆更新',
  queued: '排队等待',
  running: '后台生成',
  done: '已完成',
  completed: '已完成',
  failed: '已失败',
  cancelled: '已中止',
});

export function isTransportDropError(error) {
  if (!error) return false;
  // The bridge can discard a successful POST after a revision change. Check the
  // frozen request just as for a lost response; never retry the submission.
  if (error.code === 'PLAY_ARCHIVE_RETIRED') return true;
  if (error?.code === 'RPH_02_NO_RECEIPT' || error?.aborted || error?.name === 'AbortError') return true;
  return /Failed to fetch|NetworkError|Load failed|ERR_NETWORK|network error/i.test(String(error?.message || ''));
}

export function resolveRecoveryBranchId(snapshot, fallback = null) {
  if (snapshot && typeof snapshot === 'object') {
    if (snapshot.runtimeId === 'agent-tavern' && snapshot.memoryScope?.branchId) {
      return String(snapshot.memoryScope.branchId).trim();
    }
    if (snapshot.branchId) return String(snapshot.branchId).trim();
    if (snapshot.memoryScope?.branchId) return String(snapshot.memoryScope.branchId).trim();
  }
  return fallback ? String(fallback).trim() : null;
}

export function normalizeRecoveryScope(input) {
  if (!input || typeof input !== 'object') return null;
  const runtimeId = String(input.runtimeId || '').trim();
  const workId = String(input.workId || '').trim();
  const sessionId = String(input.sessionId || '').trim();
  if (!runtimeId || !workId || !sessionId) return null;
  const branchId = resolveRecoveryBranchId(input, input.branchId || null);
  const openingId = input.openingId
    ? String(input.openingId).trim()
    : (input.opening?.id ? String(input.opening.id).trim() : null);
  return { runtimeId, workId, sessionId, branchId, ...(openingId ? { openingId } : {}) };
}

export function buildPlayReadQuery(scope, requestId) {
  const s = normalizeRecoveryScope(scope?.scope || scope);
  if (!s) return null;
  const q = {
    runtimeId: s.runtimeId,
    workId: s.workId,
    sessionId: s.sessionId,
    ...(s.branchId ? { branchId: s.branchId } : {}),
    ...(s.runtimeId === 'cooperative-rp-runtime' && s.openingId ? { openingId: s.openingId } : {}),
    ...(requestId ? { requestId } : {}),
  };
  return q;
}

export function samePlayRecoveryScope(left, right) {
  const a = normalizeRecoveryScope(left?.scope || left);
  const b = normalizeRecoveryScope(right?.scope || right);
  if (!a || !b) return false;
  if (a.runtimeId !== b.runtimeId || a.workId !== b.workId || a.sessionId !== b.sessionId) return false;
  if (a.branchId && b.branchId && a.branchId !== b.branchId) return false;
  if (a.openingId && b.openingId && a.openingId !== b.openingId) return false;
  return true;
}

// Only a normal send can own the draft. A retry-stage receipt has a separate
// review action, even when both were interrupted on the very same floor.
export function discoverAtSend(openScope, snapshot) {
  const scope = normalizeRecoveryScope(openScope);
  if (scope?.runtimeId !== 'agent-tavern' || snapshot?.trial || !scope.branchId ||
      !samePlayRecoveryScope(scope, snapshot) || resolveRecoveryBranchId(snapshot) !== scope.branchId) return null;
  const sends = snapshot.unresolvedRequests?.filter(row => row.error?.code === 'REQUEST_OUTCOME_UNKNOWN');
  if (sends?.length !== 1) return null;
  const [{ requestId, runId }] = sends;
  if (typeof requestId !== 'string' || !requestId.trim() || requestId !== runId) return null;
  return { ...scope, requestId, hostPending: true };
}

export function canAcknowledgeRecovery(notice, snapshot, viewed = snapshot) {
  return notice?.scope?.runtimeId === 'agent-tavern' && notice.requiresReview === true &&
    samePlayRecoveryScope(notice.scope, snapshot) && snapshot?.revision != null &&
    samePlayRecoveryScope(viewed, snapshot) && viewed.revision === snapshot.revision &&
    Boolean(resolveRecoveryBranchId(snapshot)) && resolveRecoveryBranchId(viewed) === resolveRecoveryBranchId(snapshot) &&
    resolveRecoveryBranchId(notice.scope) === resolveRecoveryBranchId(snapshot) &&
    viewed.memoryScope?.workspaceId === snapshot.memoryScope?.workspaceId &&
    snapshot.requestOutcome?.state === 'unknown' &&
    Boolean(notice.requestId) && snapshot.requestOutcome?.requestId === notice.requestId &&
    snapshot.requestEvidence?.requiresReview === true;
}

export function formatPlayStageLabel(stage) {
  const key = String(stage || '').trim();
  if (!key) return '';
  return PLAY_STAGE_LABELS[key] || key;
}

export function extractRequestEvidence(snapshot) {
  const ev = snapshot?.requestEvidence;
  if (!ev || typeof ev !== 'object') return null;
  return {
    ...(typeof ev.committed === 'boolean' ? { committed: ev.committed } : {}),
    ...(ev.turnId ? { turnId: String(ev.turnId) } : {}),
    ...(ev.pendingStage ? { pendingStage: String(ev.pendingStage) } : {}),
    ...(typeof ev.requiresReview === 'boolean' ? { requiresReview: ev.requiresReview } : {}),
    ...(ev.reviewed === true ? { reviewed: true } : {}),
    ...(typeof ev.modelInvoked === 'boolean' ? { modelInvoked: ev.modelInvoked } : {}),
    ...(typeof ev.saveState === 'string' && ev.saveState.trim() ? { saveState: ev.saveState.trim() } : {}),
  };
}

export function extractRecoveryProgress(snapshot, progress = null) {
  const src = progress && typeof progress === 'object'
    ? progress
    : (snapshot?.playProgress && typeof snapshot.playProgress === 'object'
      ? snapshot.playProgress
      : (snapshot?.requestOutcome?.progress && typeof snapshot.requestOutcome.progress === 'object'
        ? snapshot.requestOutcome.progress
        : null));
  const stage = String(
    src?.stage
    ?? src?.phase
    ?? snapshot?.requestEvidence?.pendingStage
    ?? snapshot?.requestOutcome?.stage
    ?? snapshot?.lwRecovery?.stage
    ?? ''
  ).trim();
  const settledRaw = src?.settledStages ?? snapshot?.requestOutcome?.settledStages;
  const settledStages = Array.isArray(settledRaw)
    ? settledRaw.map(item => String(item || '').trim()).filter(Boolean)
    : [];
  const label = formatPlayStageLabel(stage);
  const rawElapsed = Number(src?.elapsedMs);
  const elapsedMs = Number.isFinite(rawElapsed) && rawElapsed >= 0 ? rawElapsed : null;
  const elapsedLabel = elapsedMs === null
    ? ''
    : (elapsedMs >= 60000
      ? `${Math.floor(Math.floor(elapsedMs / 1000) / 60)}分${Math.floor(elapsedMs / 1000) % 60}秒`
      : (elapsedMs >= 1000 ? `${(elapsedMs / 1000).toFixed(1)}s` : `${Math.round(elapsedMs)}ms`));
  return {
    stage,
    stageLabel: label,
    elapsedMs,
    elapsedLabel,
    settledStages,
    raw: src,
  };
}

export function hasPendingStagedRepair(snapshot) {
  if (!snapshot || typeof snapshot !== 'object') return false;
  // 同一楼只剩平台建议时仍需读回，但不要求玩家补算已提交的状态。
  const waitingForOptions = snapshot.runtimeId === 'agent-tavern' && snapshot.optionsPendingTurnId &&
    snapshot.optionsPendingTurnId === snapshot.settlementPendingTurnId;
  return Boolean(
    snapshot.settlement?.status === 'failed'
    || (snapshot.settlementPendingTurnId && !waitingForOptions)
    || snapshot.lwChronicler?.status === 'failed'
    || snapshot.lwRecovery?.id
    || snapshot.requestOutcome?.recoverableStage
    || ['settlement', 'archive', 'chronicler'].includes(String(snapshot.requestEvidence?.pendingStage || ''))
  );
}

const RECOVERY_STAGE_LABELS = Object.freeze({
  host: '主持',
  actor: '人物',
  arbiter: '仲裁',
  narrator: '主笔',
  writing: '主笔',
  chronicler: '场记',
  settlement: '结算',
});

export function countCompletedRecoverySteps(completed) {
  if (typeof completed === 'number') {
    return Number.isFinite(completed) && completed > 0 ? Math.trunc(completed) : 0;
  }
  if (completed && typeof completed === 'object' && !Array.isArray(completed)) {
    let sum = 0;
    for (const val of Object.values(completed)) {
      const n = Number(val);
      if (Number.isFinite(n) && n > 0) sum += Math.trunc(n);
    }
    return sum;
  }
  return 0;
}

export function describeStagedRecoveryBanner(snapshot) {
  if (!snapshot || typeof snapshot !== 'object') return null;
  if (snapshot.protocol === 'lw-work/v1' && snapshot.lwRecovery?.id) {
    const rec = snapshot.lwRecovery;
    const rawStage = String(rec.stage || '').trim();
    const stageLbl = RECOVERY_STAGE_LABELS[rawStage] || formatPlayStageLabel(rawStage) || '安全起点';
    const completed = countCompletedRecoverySteps(rec.completed);
    return {
      kind: 'lw-recovery',
      recoveryId: String(rec.id),
      stage: rawStage,
      stageLabel: stageLbl,
      completed,
      text: `上轮尚未生成正文${completed > 0 ? `（已保留 ${completed} 步结果）` : ''}，可从${stageLbl}继续。`,
      actionLabel: `从${stageLbl}继续`,
    };
  }
  return null;
}

function hasStagedRepairForThisRequest(snapshot, evidence, receipt) {
  if (!snapshot || typeof snapshot !== 'object') return false;
  if (receipt?.state === 'not-accepted' || evidence?.committed === false) return false;
  const waitingForOptions = snapshot.runtimeId === 'agent-tavern' && snapshot.optionsPendingTurnId &&
    snapshot.optionsPendingTurnId === snapshot.settlementPendingTurnId;
  const evTurnId = evidence?.turnId || null;
  const evPendingStage = String(evidence?.pendingStage || '');
  if (['settlement', 'archive', 'chronicler'].includes(evPendingStage)) return true;
  if (snapshot.requestOutcome?.recoverableStage) return true;
  if (evidence?.committed === true) {
    if (snapshot.settlementPendingTurnId && !waitingForOptions && (!evTurnId || snapshot.settlementPendingTurnId === evTurnId)) return true;
    if (snapshot.settlement?.status === 'failed' && (!evTurnId || !snapshot.settlement?.turnId || snapshot.settlement.turnId === evTurnId)) return true;
    if (snapshot.lwChronicler?.status === 'failed' && (!evTurnId || !snapshot.lwChronicler?.turnId || snapshot.lwChronicler.turnId === evTurnId)) return true;
    if (snapshot.lwChronicler?.status === 'pending' && (!evTurnId || !snapshot.lwChronicler?.turnId || snapshot.lwChronicler.turnId === evTurnId)) return true;
    return false;
  }
  if (receipt && typeof receipt === 'object') {
    return Boolean(snapshot.protocol === 'lw-work/v1' && snapshot.lwRecovery?.id && receipt.state === 'terminal');
  }
  return hasPendingStagedRepair(snapshot);
}

export function interpretPlayRecoveryOutcome({ pending, snapshot, progress = null, mode = 'reconcile' } = {}) {
  const scope = normalizeRecoveryScope(pending?.scope || pending);
  const requestId = String(pending?.requestId || '').trim();
  // Reject unrelated evidence before deriving flags: even an unknown outcome
  // can otherwise apply another branch's committed snapshot.
  const receivedId = snapshot?.requestOutcome?.requestId;
  const sameScope = samePlayRecoveryScope(snapshot, scope);
  // A receipt-only review can block sending, but is never a playable snapshot.
  const receiptOnly = scope && requestId && receivedId === requestId && !snapshot.scope &&
    !snapshot.runtimeId && !snapshot.workId && !snapshot.sessionId && !snapshot.branchId && !snapshot.memoryScope;
  // An ordinary LWN reopen can contain newer turns but no receipt for this send.
  // Do not let it fall through to the legacy message-count heuristic.
  const unverifiedLwn = snapshot?.protocol === 'lwn/v1' && (
    !scope?.branchId || scope.branchId !== snapshot.branchId || !requestId || receivedId !== requestId ||
    (snapshot.requestOutcome.outcome === 'completed' && snapshot.requestEvidence?.committed !== true));
  if (unverifiedLwn || (!sameScope && !receiptOnly) || (requestId && receivedId && receivedId !== requestId)) {
    snapshot = null;
    progress = null;
  }
  const receipt = snapshot?.requestOutcome && typeof snapshot.requestOutcome === 'object' ? snapshot.requestOutcome : null;
  const evidence = extractRequestEvidence(snapshot);
  const progressInfo = receipt?.state === 'not-accepted'
    ? { stage: '', stageLabel: '', elapsedMs: null, elapsedLabel: '', settledStages: [], raw: null }
    : extractRecoveryProgress(snapshot, progress);
  const requestStagedRepair = hasStagedRepairForThisRequest(snapshot, evidence, receipt);
  const elapsedSuffix = progressInfo.elapsedLabel ? `，已用 ${progressInfo.elapsedLabel}` : '';
  const stageSuffix = progressInfo.stageLabel
    ? `（当前阶段：${progressInfo.stageLabel}${elapsedSuffix}）`
    : (progressInfo.elapsedLabel ? `（已用 ${progressInfo.elapsedLabel}）` : '');

  const unknownBase = (customMsg) => ({
    status: 'unknown',
    phaseState: 'pending-review',
    snapshotApplied: Boolean(evidence?.committed === true || requestStagedRepair),
    clearClue: false,
    hasStagedRepair: requestStagedRepair,
    evidence,
    committed: evidence?.committed === true,
    requiresReview: evidence?.requiresReview === true,
    modelInvoked: typeof evidence?.modelInvoked === 'boolean' ? evidence.modelInvoked : null,
    saveState: evidence?.saveState ?? null,
    ...progressInfo,
    message: customMsg || (pending?.hostPending && !receipt
      ? '上次发送没有完整回执。请核对原档和模型用量，不要重复发送。'
      : evidence?.requiresReview === true
        ? `刚才那条消息的结果未能确认${evidence?.committed === true ? '（存档里似乎已保存回复）' : ''}，请先核对剧情内容，确认无误后点「已核对，解除发送锁」解锁输入，不要重复发送旧消息。`
        : evidence?.committed === true
          ? `上一轮回复已经写进存档了${evidence.pendingStage ? `（还有未完步骤：${formatPlayStageLabel(evidence.pendingStage)}）` : ''}，已暂停重发；请先刷新核对或补完未完步骤。`
          : evidence?.modelInvoked === true
            ? '刚才那条消息已发往模型，为免重复扣费，已暂停重发。你的输入草稿还在，请先点「刷新核对」看看回复是否已生成。'
            : (mode === 'check'
              ? '暂未确认上一轮消息是否已保存，你的输入草稿还在，请稍后再点「刷新核对」，不要重复发送。'
              : '暂未确认本轮结果，你的输入草稿已保留，请先刷新核对，不要重复发送。')
    ),
  });

  if (!snapshot || !sameScope) return { ...unknownBase(), snapshotApplied: false };

  if (receipt) {
    if (receipt.state === 'accepted') {
      return {
        status: 'accepted',
        phaseState: 'working',
        snapshotApplied: false,
        clearClue: false,
        hasStagedRepair: false,
        evidence,
        committed: evidence?.committed === true,
        requiresReview: false,
        ...progressInfo,
        message: mode === 'check'
          ? `后台仍在生成这轮回复${stageSuffix}，请稍后再点「刷新核对」或点击停止，不要重复发送。`
          : `后台仍在生成这轮回复${stageSuffix}，请稍后刷新核对或点击停止，不要重复发送。`,
      };
    }
    if (receipt.state === 'terminal' && receipt.outcome === 'completed') {
      if (scope.runtimeId === 'cooperative-rp-runtime' && snapshot.lwLastSubmission) {
        const latest = snapshot.lwLastSubmission;
        const turnId = evidence?.turnId;
        // An older request may be verified, but never by borrowing the newest turn.
        if (receipt.requestId !== requestId || evidence?.committed !== true || !turnId ||
            (latest.requestId === requestId ? turnId !== latest.turnId : turnId === latest.turnId)) {
          return { ...unknownBase('提交号与楼层回执未能对应，请核对原档。'), snapshotApplied: false, committed: false };
        }
      }
      const waitingForOptions = snapshot.runtimeId === 'agent-tavern' && snapshot.optionsPendingTurnId &&
        snapshot.optionsPendingTurnId === snapshot.settlementPendingTurnId;
      const evTurnId = evidence?.turnId || null;
      const pendingSettlementForTurn = Boolean(
        snapshot.settlementPendingTurnId
        && !waitingForOptions
        && (!evTurnId || snapshot.settlementPendingTurnId === evTurnId)
      );
      const settlementFailedForTurn = Boolean(
        snapshot.settlement?.status === 'failed'
        && (!evTurnId || !snapshot.settlement?.turnId || snapshot.settlement.turnId === evTurnId)
      );
      const chroniclerPendingForTurn = Boolean(
        snapshot.lwChronicler?.status === 'pending'
        && (!evTurnId || !snapshot.lwChronicler?.turnId || snapshot.lwChronicler.turnId === evTurnId)
      );
      const chroniclerFailedForTurn = Boolean(
        snapshot.lwChronicler?.status === 'failed'
        && (!evTurnId || !snapshot.lwChronicler?.turnId || snapshot.lwChronicler.turnId === evTurnId)
      );
      const evPendingStage = String(evidence?.pendingStage || '');
      const archiveOnlyPendingForTurn = Boolean(
        settlementFailedForTurn
        && snapshot.settlement?.stateCommitted === true
        && snapshot.settlement?.code === 'SETTLEMENT_ARCHIVE_PENDING'
      );
      const realSettlementFailedForTurn = Boolean(settlementFailedForTurn && !archiveOnlyPendingForTurn);
      const hasFailedStageForTurn = Boolean(
        archiveOnlyPendingForTurn
        || realSettlementFailedForTurn
        || chroniclerFailedForTurn
        || (!evTurnId && snapshot.lwRecovery?.id)
      );
      const stillWorkingStage = !hasFailedStageForTurn && Boolean(
        pendingSettlementForTurn
        || chroniclerPendingForTurn
        || ['settlement', 'archive', 'chronicler'].includes(evPendingStage)
      );
      const pendingLabel = progressInfo.stageLabel || (chroniclerPendingForTurn ? '场记' : '回合结算');
      const elapsedNote = progressInfo.elapsedLabel ? `（已用 ${progressInfo.elapsedLabel}）` : '';
      const failedMessage = archiveOnlyPendingForTurn
        ? '正文与状态已保存，仅记忆尚未写入，请补写记忆（不会再次结算），不要重复发送。'
        : (realSettlementFailedForTurn
          ? '正文已保存，但本轮状态尚未更新，请先补算状态再继续，不要重复发送。'
          : `正文已保存，但${chroniclerFailedForTurn ? '场记' : pendingLabel}未完成，请先补算再继续，不要重复发送。`);
      return {
        status: 'completed',
        phaseState: hasFailedStageForTurn ? 'pending-review' : (stillWorkingStage ? 'working' : 'completed'),
        snapshotApplied: true,
        clearClue: true,
        hasStagedRepair: hasFailedStageForTurn || stillWorkingStage,
        evidence,
        committed: true,
        requiresReview: false,
        ...progressInfo,
        // LWN may commit a silent turn; an older receipt also returns the latest page.
        message: hasFailedStageForTurn
          ? failedMessage
          : stillWorkingStage
            ? `正文已保存，后台仍在${pendingLabel}中${elapsedNote}，请稍候核对，不要重复发送。`
            : (snapshot.protocol === 'lwn/v1' ? '这次输入已保存，可以继续。' : '已同步本轮最新回复'),
      };
    }
    if (receipt.state === 'terminal' || receipt.state === 'not-accepted') {
      const staged = requestStagedRepair;
      const notStarted = receipt.state === 'not-accepted';
      const cancelled = receipt.state === 'terminal' && receipt.outcome === 'cancelled';
      const committedTrue = evidence?.committed === true;
      const committedFalse = evidence?.committed === false;
      const unsavedSt = scope?.runtimeId === 'sillytavern' && receipt.state === 'terminal' &&
        receipt.outcome === 'failed' && committedFalse && snapshot.requestEvidence.interruptedReply;
      let terminalMsg;
      if (staged) {
        terminalMsg = '正文已保存，请补算缺失阶段，不要重复发送。';
      } else if (unsavedSt) {
        terminalMsg = '本轮未保存，原档没有增加这一楼。请先核对草稿，再次发送可能另计费。';
      } else if (notStarted) {
        terminalMsg = '原档尚未收到这条发送（未开始，未写入楼层），草稿已保留，可自行决定是否发送。';
      } else if (committedTrue) {
        terminalMsg = cancelled
          ? '本轮已中止，但原档已保存对应楼层，请先核对原档再继续，不要重复发送。'
          : '本轮执行失败，但原档已保存对应楼层，请先核对原档再继续，不要重复发送。';
      } else if (committedFalse) {
        terminalMsg = cancelled
          ? '本轮已中止且未写入楼层（不代表上游未计费），请核对原档与草稿后再决定。'
          : '本轮执行失败且未写入楼层（不代表上游未计费），请核对原档与草稿后再决定。';
      } else {
        terminalMsg = cancelled
          ? '本轮已中止，未返回落盘凭据，请先核对原档楼层后再决定，不要盲目重发。'
          : '本轮执行失败，未返回落盘凭据，请先核对原档楼层后再决定，不要盲目重发。';
      }
      return {
        status: 'failed',
        phaseState: notStarted ? 'not-started' : (cancelled ? 'cancelled' : 'failed'),
        snapshotApplied: staged || committedTrue,
        clearClue: true,
        hasStagedRepair: staged,
        evidence,
        committed: committedTrue,
        requiresReview: false,
        ...progressInfo,
        message: terminalMsg,
      };
    }
    // An acknowledgement can be durable even when the response to the click
    // was lost. It does not turn the unknown provider outcome into a success.
    if (mode === 'check' && pending.query && scope.runtimeId === 'agent-tavern' && scope.branchId &&
        resolveRecoveryBranchId(snapshot) === scope.branchId && receipt.state === 'unknown' &&
        requestId && receipt.requestId === requestId && receipt.runId === requestId &&
        evidence?.reviewed === true && !evidence.requiresReview) {
      return {
        status: 'reviewed', phaseState: 'reviewed', snapshotApplied: true, clearClue: true,
        evidence, committed: evidence.committed === true, requiresReview: false,
        hasStagedRepair: requestStagedRepair, ...progressInfo,
        message: evidence.committed === true
          ? '已核对，原档中已有这条回复。请勿重复发送。'
          : '已核对，未找到这条回复的保存凭据。请先检查原档和用量，再决定是否发送。',
      };
    }
    // The draft can be recovered without treating the pending turn as committed.
    if (receipt.state === 'unknown' && evidence?.committed !== true && hasLwnInterruptedDraft(snapshot)
      && snapshot.interruptedRequest.requestId === requestId) {
      return { ...unknownBase(), recoverInterrupted: true };
    }
    // receipt.state === 'unknown' (even if committed:true, NEVER auto-replay!)
    return unknownBase();
  }

  // Fallback reconciliation when host snapshot does not include requestOutcome
  if (pending?.query && (scope.runtimeId === 'agent-tavern' || pending?.isTrial || snapshot.lwLastSubmission)) {
    return unknownBase();
  }

  const opening = pending?.opening;
  if (opening?.protocol === 'lw-work/v1' || snapshot.protocol === 'lw-work/v1') {
    const latest = snapshot.messages?.at(-1);
    const beforeTurnCount = Number(opening?.turnCount ?? pending?.beforeTurnCount ?? -1);
    const prevChronTurnId = opening?.lwChronicler?.turnId ?? pending?.beforeChroniclerTurnId ?? null;
    const prevMsgTurnId = opening?.messages?.at(-1)?.turnId ?? pending?.beforeLastTurnId ?? null;
    const sameOpening = !opening?.opening?.id || !snapshot.opening?.id || snapshot.opening.id === opening.opening.id;
    const committedFloor = sameOpening
      && beforeTurnCount >= 0
      && Number(snapshot.turnCount) > beforeTurnCount
      && latest?.role === 'assistant'
      && Boolean(String(latest.text || '').trim())
      && latest.turnNumber === snapshot.turnCount
      && Boolean(latest.turnId)
      && latest.turnId === snapshot.lwChronicler?.turnId
      && latest.turnId !== prevChronTurnId
      && latest.turnId !== prevMsgTurnId;
    if (committedFloor) {
      return {
        status: 'completed',
        snapshotApplied: true,
        clearClue: true,
        hasStagedRepair: hasPendingStagedRepair(snapshot),
        evidence,
        committed: true,
        requiresReview: false,
        ...progressInfo,
        message: '已同步新楼，请核对本轮结果。',
      };
    }
    return unknownBase();
  }

  const beforeCount = Number(pending?.beforeCount);
  const rows = snapshot.messages || snapshot.stShellState?.snapshot?.messages || [];
  const latestRow = rows.at(-1);
  const latestText = String(latestRow?.text ?? latestRow?.content ?? '').trim();
  if (Number.isFinite(beforeCount) && rows.length > beforeCount && latestRow?.role === 'assistant' && latestText) {
    return {
      status: 'completed',
      snapshotApplied: true,
      clearClue: true,
      hasStagedRepair: hasPendingStagedRepair(snapshot),
      evidence,
      committed: true,
      requiresReview: false,
      ...progressInfo,
      message: '已同步本轮最新回复',
    };
  }

  return unknownBase();
}

export function evaluatePlaySubmitGuard(notice, currentScope, { allowUnknownOverride = false } = {}) {
  if (!notice || !samePlayRecoveryScope(notice, currentScope)) {
    return { allowed: true, reason: '', requireConfirm: false, requireAcknowledge: false, message: '' };
  }
  if (notice.status === 'accepted') {
    return {
      allowed: false,
      reason: 'accepted',
      requireConfirm: false,
      requireAcknowledge: false,
      message: '后台仍在生成上一轮回复，请先点「刷新核对」或「停止本轮」，暂不可重复发送。',
    };
  }
  if (notice.requiresReview === true) {
    return {
      allowed: false,
      reason: 'requires-review',
      requireConfirm: false,
      requireAcknowledge: true,
      message: '上一轮回复已经写进存档或结果待核对，确认无误后点「已核对，解除发送锁」即可解锁输入。',
    };
  }
  if (notice.committed === true) {
    return {
      allowed: false,
      reason: 'committed',
      requireConfirm: false,
      requireAcknowledge: false,
      message: '上一轮回复已经写进存档了，已暂停重发；请先点「刷新核对」同步最新内容。',
    };
  }
  if (notice.scope?.hostPending) {
    return { allowed: false, reason: 'unknown', requireConfirm: false, requireAcknowledge: false,
      message: '上次发送还没有完整回执，请先核对原档，不要重复发送。' };
  }
  if (notice.status === 'unknown' && !allowUnknownOverride) {
    return {
      allowed: false,
      reason: 'unknown',
      requireConfirm: true,
      requireAcknowledge: false,
      message: '刚才那条消息结果尚未确认，为免重复扣费已暂停发送；请先点「刷新核对」，或确认后再继续发送。',
    };
  }
  return { allowed: true, reason: '', requireConfirm: false, requireAcknowledge: false, message: '' };
}

function resolveStorage(storage) {
  if (storage && typeof storage.getItem === 'function' && typeof storage.setItem === 'function') return storage;
  try {
    return globalThis.localStorage || null;
  } catch {
    return null;
  }
}

function clueKey({ runtimeId, workId, sessionId, branchId, openingId }) {
  return JSON.stringify([runtimeId, workId, sessionId, branchId, openingId]);
}

function matchingClueKey(map, scope) {
  const key = clueKey(scope);
  if (map[key]) return key;
  // Earlier callers sometimes omitted the branch or opening. Never guess among siblings.
  const keys = Object.keys(map).filter(k => samePlayRecoveryScope(map[k], scope));
  return keys.length === 1 ? keys[0] : null;
}

export function loadPendingPlayClues(storage, now = Date.now()) {
  const store = resolveStorage(storage);
  if (!store) return {};
  try {
    const raw = store.getItem(PLAY_RECOVERY_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    const clean = {};
    for (const [, item] of Object.entries(parsed)) {
      if (!item || typeof item !== 'object') continue;
      const scope = normalizeRecoveryScope(item);
      const reqId = String(item.requestId || '').trim();
      const updatedAt = Number(item.updatedAt || 0);
      if (!scope || !reqId) continue;
      if (updatedAt > 0 && now - updatedAt > PLAY_RECOVERY_TTL_MS) continue;
      clean[clueKey(scope)] = {
        ...scope,
        ...(item.hostPending === true && { hostPending: true }),
        requestId: reqId,
        status: item.status === 'accepted' ? 'accepted' : 'unknown',
        committed: item.committed === true,
        requiresReview: item.requiresReview === true,
        beforeCount: Number.isFinite(Number(item.beforeCount)) ? Number(item.beforeCount) : null,
        beforeRev: item.beforeRev ?? null,
        beforeTurnCount: Number.isFinite(Number(item.beforeTurnCount)) ? Number(item.beforeTurnCount) : null,
        beforeChroniclerTurnId: item.beforeChroniclerTurnId ?? null,
        beforeLastTurnId: item.beforeLastTurnId ?? null,
        stage: String(item.stage || ''),
        message: String(item.message || ''),
        updatedAt: updatedAt || now,
      };
    }
    return clean;
  } catch {
    return {};
  }
}

function writePendingPlayClues(map, storage) {
  const store = resolveStorage(storage);
  if (!store) return;
  try {
    const entries = Object.entries(map)
      .sort((a, b) => Number(b[1]?.updatedAt || 0) - Number(a[1]?.updatedAt || 0))
      .slice(0, PLAY_RECOVERY_MAX_ENTRIES);
    if (entries.length === 0) {
      store.removeItem(PLAY_RECOVERY_STORAGE_KEY);
    } else {
      store.setItem(PLAY_RECOVERY_STORAGE_KEY, JSON.stringify(Object.fromEntries(entries)));
    }
  } catch {}
}

export function savePendingPlayClue(clue, storage, now = Date.now()) {
  const scope = normalizeRecoveryScope(clue?.scope || clue);
  const requestId = String(clue?.requestId || '').trim();
  if (!scope || !requestId) return null;
  const map = loadPendingPlayClues(storage, now);
  const prior = map[clueKey(scope)];
  const hostPending = clue.hostPending === true || clue.scope?.hostPending === true ||
    (prior?.requestId === requestId && prior.hostPending);
  const entry = {
    ...scope,
    ...(hostPending && { hostPending: true }),
    requestId,
    status: clue?.status === 'accepted' ? 'accepted' : 'unknown',
    committed: clue?.committed === true,
    requiresReview: clue?.requiresReview === true,
    beforeCount: Number.isFinite(Number(clue?.beforeCount)) ? Number(clue.beforeCount) : null,
    beforeRev: clue?.beforeRev ?? null,
    beforeTurnCount: Number.isFinite(Number(clue?.beforeTurnCount)) ? Number(clue.beforeTurnCount) : null,
    beforeChroniclerTurnId: clue?.beforeChroniclerTurnId ?? null,
    beforeLastTurnId: clue?.beforeLastTurnId ?? null,
    stage: String(clue?.stage || ''),
    message: String(clue?.message || ''),
    updatedAt: now,
  };
  map[clueKey(scope)] = entry;
  writePendingPlayClues(map, storage);
  return entry;
}

export function findPendingPlayClue(scope, storage, now = Date.now()) {
  const normalized = normalizeRecoveryScope(scope?.scope || scope);
  if (!normalized) return null;
  const map = loadPendingPlayClues(storage, now);
  const key = matchingClueKey(map, normalized);
  return key ? map[key] : null;
}

export function clearPendingPlayClue(target, storage, now = Date.now()) {
  const map = loadPendingPlayClues(storage, now);
  const requestId = typeof target === 'string' ? target : String(target?.requestId || '').trim();
  let key;
  if (typeof target === 'string' || (requestId && Object.keys(target).length === 1)) {
    const keys = Object.keys(map).filter(k => map[k].requestId === requestId);
    if (keys.length !== 1) return false;
    key = keys[0];
  } else {
    const scope = normalizeRecoveryScope(target?.scope || target);
    if (!scope) return false;
    key = matchingClueKey(map, scope);
    if (!key || (requestId && map[key].requestId !== requestId)) return false;
  }
  delete map[key];
  writePendingPlayClues(map, storage);
  return true;
}

import { settlementTurnId } from '../runtime-shell/settlement-diagnostic.mjs';

const branch = play => play?.memoryScope?.branchId ?? play?.branchId;

// A trial and a published work can have identical text and floor numbers.
export function sameAtSession(first, other) {
  return first?.runtimeId === 'agent-tavern' && other?.runtimeId === first.runtimeId &&
    Boolean(first.workId && first.sessionId && branch(first)) &&
    first.workId === other.workId && first.sessionId === other.sessionId && branch(first) === branch(other) &&
    first.memoryScope?.workspaceId === other.memoryScope?.workspaceId &&
    first.trial?.id === other.trial?.id && first.trial?.sourceRevision === other.trial?.sourceRevision;
}

export function atSettlementIssue(play) {
  const issue = play?.settlement;
  if (play?.runtimeId !== 'agent-tavern' || play.settlementPendingTurnId || issue?.status !== 'failed' ||
      !issue.turnId || issue.turnId !== settlementTurnId(play)) return;
  if (issue.stateCommitted === true && issue.code === 'SETTLEMENT_ARCHIVE_PENDING') {
    return { turnId: issue.turnId, action: '补写记忆', message: '状态已更新，记忆尚未写入。补写不会再次结算。' };
  }
  if (issue.stateCommitted !== false) return;
  let reason = '正文已保存，本轮状态尚未更新。';
  if (issue.protocol === 'merge') reason += '上次面板数据有误。可先编辑原文再补算，或重新生成本楼。';
  else if (issue.code === 'MODEL_UPSTREAM_FAILED') reason += '结算服务没有正常返回，请检查连接后再试。';
  else if (issue.code === 'DECLARED_OWNER_REJECTED') reason += '无法确认变化属于哪位角色。';
  else if (['STATE_DELTA_REJECTED', 'STATE_CORRECTION_INCOMPLETE', 'MODEL_SETTLEMENT_INVALID'].includes(issue.code))
    reason += '返回的变化没通过检查，整笔都没有记入。';
  return { turnId: issue.turnId, action: '仅重算状态', message: reason + '补算可能使用模型。' };
}

// A successful action without memory excerpts normally has no diagnostic.
// A read after a broken connection must additionally prove this exact request.
export function atSettlementResult(before, play, lookupRequestId) {
  const previous = atSettlementIssue(before);
  const unknown = '正文已保留，请重新打开本档核对处理结果。';
  if (!previous || !sameAtSession(before, play) || settlementTurnId(play) !== previous.turnId) return unknown;
  const outcome = play.requestOutcome;
  if (lookupRequestId !== undefined) {
    if (!lookupRequestId || outcome?.requestId !== lookupRequestId) return unknown;
    if (outcome.state === 'accepted') return '这轮还在处理，请稍候。';
    if (outcome.state !== 'terminal') return unknown;
    if (outcome.outcome !== 'completed') {
      const failed = outcome.outcome === 'failed' && outcome.error?.code === play.settlement?.code && atSettlementIssue(play);
      return failed ? failed.message : unknown;
    }
  }
  if (play.settlementPendingTurnId) return '这轮还在处理，请稍候。';
  const issue = atSettlementIssue(play);
  if (issue) return issue.message;
  const result = play.settlement;
  if (result && (result.turnId !== previous.turnId || result.stateCommitted !== true || result.status !== 'settled')) return unknown;
  // Finishing the archive records a receipt without advancing the story revision.
  if (before.settlement.code === 'SETTLEMENT_ARCHIVE_PENDING') return '记忆已补写，状态未重复结算。';
  if (!(Number(play.revision) > Number(before.revision))) return unknown;
  const turn = play.messages.find(row => row.messageId === previous.turnId);
  return turn.settlementPartial ? '仅部分状态已更新，请核对本楼未记入的变化。' : '本轮结算已完成，正文未改动。';
}

function pendingStage(play, requestId) {
  return play?.unresolvedRequests?.find(row => row.error?.code === 'AT_STAGE_OUTCOME_UNKNOWN' &&
    row.requestId && row.runId === row.requestId && (requestId === undefined || row.requestId === requestId));
}

// A missing retry receipt is independent of the player's next draft and its send receipt.
export function createAtStageReview({ snapshot, read, action }) {
  let checking, lost;
  const stale = () => new Error('存档已变化，请重新核对原档。');
  function notice(play) {
    if (!sameAtSession(play, play)) return;
    const pending = pendingStage(play);
    const requestId = pending?.requestId ?? (sameAtSession(lost?.play, play) ? lost.requestId : null);
    if (!requestId) return;
    const queried = play.requestOutcome?.requestId === requestId && play.requestOutcome.state;
    const confirm = Boolean(pending && queried === 'unknown' && play.requestEvidence?.requiresReview === true);
    const message = pending?.error.message || (queried === 'accepted' ? '上次操作还在处理，请稍后核对。' : '连接已中断，请先核对上次操作。');
    return { requestId, confirm, message: message + (confirm ? ' 确认不会重发。' : ''),
      label: confirm ? '已核对，保留当前进度' : '核对上次操作' };
  }
  return {
    notice,
    // Keep a way back even if reading the original receipt also lost its connection.
    remember(play, requestId, receipt) {
      if (!requestId || !sameAtSession(play, snapshot())) return;
      if (receipt?.requestOutcome?.requestId === requestId && ['terminal', 'not-accepted'].includes(receipt.requestOutcome.state)) return;
      const { runtimeId, workId, sessionId, memoryScope, branchId, trial } = play;
      lost = { play: { runtimeId, workId, sessionId, memoryScope, branchId,
        ...(trial && { trial: { id: trial.id, sourceRevision: trial.sourceRevision } }) }, requestId };
    },
    async check(requestId, confirm) {
      const play = snapshot(), item = notice(play);
      if (!item || item.requestId !== requestId || item.confirm !== confirm || checking === play) return;
      checking = play;
      const { runtimeId, workId, sessionId } = play;
      const scope = { runtimeId, workId, sessionId, branchId: branch(play) };
      try {
        let fresh = await read({ ...scope, requestId });
        if (snapshot() !== play) return;
        if (!sameAtSession(play, fresh) || fresh.requestOutcome?.requestId !== requestId) throw stale();
        const state = fresh.requestOutcome.state;
        if (state === 'accepted') return { fresh, message: '还在处理，请稍后核对。' };
        if (state === 'unknown' && !pendingStage(fresh, requestId) && !pendingStage(play, requestId)) throw stale();
        if (pendingStage(fresh, requestId)) {
          if (state !== 'unknown' || fresh.requestEvidence?.requiresReview !== true) throw stale();
          if (!confirm || play.revision !== fresh.revision)
            return { fresh, message: '请核对当前状态和模型用量，再确认保留当前进度。' };
          fresh = await action({ ...scope, actionId: 'request:acknowledge',
            payload: { requestId, expectedRevision: fresh.revision, confirmed: true } });
          if (snapshot() !== play) return;
          if (!sameAtSession(play, fresh) || fresh.revision !== play.revision || pendingStage(fresh, requestId)) throw stale();
        }
        if (lost?.requestId === requestId && sameAtSession(lost.play, play)) lost = null;
        return { fresh, message: '已读回存档，未重新发送。' };
      } finally {
        if (checking === play) checking = null;
      }
    },
  };
}

export function canEditAt(play, messageId) {
  return play?.runtimeId === 'agent-tavern' && Boolean(play.messageMutation?.targets?.some(row =>
    row.messageId === messageId && row.kinds.includes('edit')));
}

export function atEditForm(edit) {
  if (edit.check) return { label: '核对修订结果', readOnly: true,
    hint: '还没确认保存结果。按原请求核对，不会再提交。' };
  if (edit.confirmation) return { label: '确认修订', readOnly: true,
    hint: '只修改这条原文，后续剧情和已结算的状态会保留。未完成的结算仍需单独补算。' };
  return { label: '下一步', readOnly: false, hint: '这里是原文。请保留仍要使用的占位符和面板数据。' };
}

// The host owns the editor and its confirmation. Keep only this view's draft
// and use the saved revision's request ID to resolve an interrupted confirmation.
export function createAtMessageEditor({ snapshot, action, read }) {
  let edit;
  const current = item => item && item === edit && sameAtSession(item.play, snapshot());
  const send = (item, kind, payload, requestId = crypto.randomUUID()) =>
    action({ ...item.scope, requestId, actionId: 'message:' + kind, payload });
  const stale = () => new Error('原楼已变化，请复制要保留的修改，重新打开这条消息。');
  function checkHead(item, play) {
    if (!sameAtSession(item.play, play) || item.play.revision !== play.revision || !canEditAt(play, item.messageId)) throw stale();
  }
  return {
    get current() { return current(edit) && edit.editId ? edit : null; },
    get busy() { return Boolean(current(edit) && edit.busy); },
    reset() { edit = null; },
    async open(messageId) {
      if (current(edit)) return;
      const play = snapshot();
      if (!sameAtSession(play, play) || !canEditAt(play, messageId)) throw new Error('这条消息不能编辑。');
      const { runtimeId, workId, sessionId } = play;
      const item = edit = { play, scope: { runtimeId, workId, sessionId, branchId: branch(play) }, messageId, busy: true };
      try {
        const response = await send(item, 'edit', { messageId });
        if (!current(item)) return;
        checkHead(item, snapshot());
        checkHead(item, response);
        const editor = response.messageMutation.editor;
        if (!editor?.editId || editor.messageId !== messageId || typeof editor.text !== 'string') throw stale();
        item.editId = editor.editId;
        item.text = editor.text;
        return item;
      } finally {
        item.busy = false;
        if (edit === item && !item.editId) edit = null;
      }
    },
    async save() {
      const item = this.current;
      if (!item || item.busy) return;
      item.busy = true;
      try {
        if (!item.check) checkHead(item, snapshot());
        if (!item.confirmation) {
          if (!item.text.trim()) throw new Error('原文不能为空。');
          const response = await send(item, 'save-edit', { editId: item.editId, text: item.text });
          if (!current(item)) return;
          checkHead(item, snapshot());
          checkHead(item, response);
          const confirm = response.messageMutation.confirmation;
          if (confirm?.kind !== 'edit' || !confirm.confirmationId || confirm.messageId !== item.messageId) throw stale();
          item.confirmation = confirm.confirmationId;
          return { review: true };
        }
        let response;
        if (!item.check) {
          item.check = crypto.randomUUID();
          try { response = await send(item, 'confirm', { confirmationId: item.confirmation }, item.check); }
          catch (error) {
            if (!current(item)) return;
            if (error?.code === 'PLAY_ACTION_STALE') throw stale();
            // The host may already have applied this exact edit. Read before offering any other action.
          }
        }
        if (!response && current(item)) response = await read({ ...item.scope, requestId: item.check });
        if (!current(item)) return;
        if (!sameAtSession(item.play, response)) throw stale();
        const message = response.messages?.find(row => row.messageId === item.messageId);
        if (!message?.revisions?.some(row => row.operation === 'edit' && row.requestId === item.check)) {
          if (response.requestOutcome?.state === 'terminal' && response.requestOutcome.outcome !== 'completed') throw stale();
          throw new Error('还没确认本次修订，请核对原请求。');
        }
        edit = null;
        return { saved: response };
      } finally { item.busy = false; }
    },
    async cancel() {
      const item = this.current;
      if (!item || item.busy) return;
      edit = null;
      if (item.check) return;
      if (item.confirmation) await send(item, 'cancel', { confirmationId: item.confirmation });
      else await send(item, 'cancel-edit', { editId: item.editId });
    },
  };
}

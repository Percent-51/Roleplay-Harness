import { workshopCardUiData } from './workshop-session.mjs';
import { visibleAuthorText } from '../../compatibility/html-author-panels.mjs';

// The draft, including any blank alternate slots, need not match the published card.
export function trialOpenings(card) {
  if (!card) return [];
  const { first_mes, alternate_greetings } = workshopCardUiData(card);
  const count = Array.isArray(card.openings) ? card.openings.length :
    (first_mes ? 1 : 0) + (Array.isArray(alternate_greetings) ? alternate_greetings.length : 0);
  return Array.from({ length: count }, (_, index) => '开场白 ' + (index + 1));
}

// Keep the two controls together across same-edition refreshes. Never put this
// per-view choice into the saved draft, the published work or a play session.
export function trialChoice(card, draft, previous, control) {
  if (!card || !draft?.card) return;
  const key = JSON.stringify([card.id, card.runtimeId, card.workId, card.projectId, card.targetRuntime,
    draft.revision, draft.sourceRevision, Boolean(draft.sourceChanged)]);
  const choice = previous?.key === key ? previous : { key, engine: card.targetRuntime, opening: '0' };
  if (!control) return choice;
  return control.hasAttribute('data-guided-engine')
    ? { ...choice, engine: control.value } : { ...choice, opening: control.value };
}

export function trialRequest(draft, opening) {
  const { revision, sourceRevision, sourceChanged } = draft;
  const input = { expectedRevision: revision };
  if (sourceRevision != null && !sourceChanged) input.expectedSourceRevision = sourceRevision;
  if (opening !== undefined) {
    const index = Number(opening);
    if (String(index) !== opening || !Number.isSafeInteger(index) || index < 0 || index >= trialOpenings(draft.card).length)
      throw new Error('草稿的开场白已变化，请重新选择。');
    input.openingIndex = index;
  }
  return input;
}

export function trialMatchesDraft(play, source, engine, request, draft) {
  const trial = play?.trial;
  return Boolean(trial?.isolated && trial.id && play.sessionId && play.workId === trial.id && play.workId !== source.workId &&
    play.runtimeId === engine && trial.source?.runtimeId === source.runtimeId && trial.source.workId === source.workId &&
    trial.sourceRevision === request.expectedRevision && draft?.card && !draft.dirty && !draft.busy && !draft.loadError &&
    draft.revision === request.expectedRevision && (draft.sourceChanged ? undefined : draft.sourceRevision ?? undefined) === request.expectedSourceRevision);
}

// Never use an identity copied from a shelf entry to enable a trial panel.
export function isTrialInteraction(card, play) {
  const identity = play?.cardUiIdentity, scope = play?.memoryScope, st = play?.stShellState;
  if (!play?.trial?.isolated || play.trial.id !== card.workId || play.trial.source?.workId === card.workId ||
      !identity?.workspaceId || !identity.cardRevision || identity.workspaceId !== scope?.workspaceId || !scope.branchId ||
      !['runtimeId', 'workId', 'sessionId'].every(key => card[key] && card[key] === play[key] && card[key] === scope[key]) ||
      identity.runtimeId !== card.runtimeId || identity.workId !== card.workId) return false;
  if (!st) return card.runtimeId === 'agent-tavern';
  return ['workspaceId', 'runtimeId', 'workId', 'cardRevision'].every(key => st.cardIdentity?.[key] === identity[key]) &&
    ['workspaceId', 'runtimeId', 'workId', 'sessionId', 'branchId'].every(key => st.scope?.[key] === scope[key]);
}

// Only the public display after the author's rules and panel split, never the saved message.
export function plainStDisplay(prose, panel) {
  return visibleAuthorText(prose ?? '') || (panel ? '这条消息的内容在互动面板中。' : '');
}

// A retry is a read, not a new permission decision or another launch.
export async function rereadTrial(trial, snapshot, { read, current, apply }) {
  if (!current()) return;
  const { runtimeId, workId, sessionId } = trial.card;
  const next = await read({ runtimeId, workId, sessionId });
  if (!current()) return;
  if (!isTrialInteraction(trial.card, next) || next.memoryScope.branchId !== snapshot.memoryScope?.branchId ||
      next.trial.sourceRevision !== snapshot.trial.sourceRevision || next.trial.source?.workId !== snapshot.trial.source?.workId ||
      next.trial.source?.runtimeId !== snapshot.trial.source?.runtimeId ||
      snapshot.cardUiIdentity?.cardRevision && next.cardUiIdentity.cardRevision !== snapshot.cardUiIdentity.cardRevision)
    throw new Error('未能核对本次试玩版本，请回工坊重新打开草稿。');
  trial.permission = null;
  apply(next);
}

export function evaluateTrialLaunchGuard({ card, draft, pendingProposals = 0, busy = false } = {}) {
  if (busy) {
    return { allowed: false, code: 'TRIAL_BUSY', reason: '草稿正在保存或处理中，请等待完成后再隔离试玩。', warning: '' };
  }
  if (draft?.conflict) {
    return { allowed: false, code: 'TRIAL_DRAFT_CONFLICT', reason: '当前草稿存在未解决的版本冲突，请先处理冲突后再试玩。', warning: '' };
  }
  if (draft?.saveError) {
    return { allowed: false, code: 'TRIAL_SAVE_ERROR', reason: '当前草稿保存失败，请先修复或重新读取后再试玩。', warning: '' };
  }
  if (draft?.dirty) {
    return { allowed: false, code: 'TRIAL_UNSAVED_CHANGES', reason: '当前有尚未保存的修改（含正则或世界书），请先保存草稿后再试玩，以免误用旧稿。', warning: '' };
  }
  if (card?.projectId && !(Number.isInteger(draft?.revision) && draft.revision >= 1)) {
    return { allowed: false, code: 'TRIAL_NO_SAVED_REVISION', reason: '新卡尚无已保存草稿版本，请先确认并保存至少一块内容后再试玩。', warning: '' };
  }
  return {
    allowed: true,
    code: '',
    reason: '',
    warning: pendingProposals > 0
      ? `当前有 ${pendingProposals} 项待审提案尚未批准，本次隔离试玩仅基于已保存草稿（第 ${draft?.revision ?? 0} 版），不会自动包含未批改动。`
      : ''
  };
}

export function assertTrialBelongsToWork(play, sourceWork) {
  return Boolean(
    play?.trial?.isolated === true
    && sourceWork?.runtimeId
    && sourceWork?.workId
    && play.workId
    && play.workId !== sourceWork.workId
    && play.trial.source?.runtimeId === sourceWork.runtimeId
    && play.trial.source?.workId === sourceWork.workId
  );
}

/**
 * Describe which exact work/version a play view represents using ONLY real host fields.
 * Never invents versions or treats an old/dirty/pending-excluded trial as verifying newer edits.
 * `trial.sourceRevision` is the numeric working-copy draft revision actually played (W1 17:48:14).
 */
export function describeWorkshopTrialVersion({
  play = null,
  draft = null,
  sourceWork = null,
  pendingProposals = 0
} = {}) {
  const pendingCount = Number.isInteger(pendingProposals) && pendingProposals > 0 ? pendingProposals : 0;
  const draftRev = Number.isInteger(draft?.revision) && draft.revision >= 0
    ? draft.revision
    : null;
  if (!play || typeof play !== 'object') {
    return {
      status: 'unknown',
      label: '尚未打开试玩或作品',
      detail: '未取得当前打开的作品或试玩会话信息。',
      trialRevision: null,
      draftRevision: draftRev,
      isStale: true,
      excludesPending: pendingCount > 0,
      verifiedForCurrentDraft: false
    };
  }
  if (!play.trial?.isolated) {
    return {
      status: 'official',
      label: '正式作品',
      detail: '当前打开的是正式作品存档，不是工坊隔离试玩稿。',
      trialRevision: null,
      draftRevision: draftRev,
      isStale: false,
      excludesPending: false,
      verifiedForCurrentDraft: false
    };
  }
  const trialRev = Number.isInteger(play.trial.sourceRevision) && play.trial.sourceRevision >= 0
    ? play.trial.sourceRevision
    : null;
  if (trialRev === null) {
    return {
      status: 'unknown',
      label: '试玩版本未明',
      detail: '未取得本次隔离试玩对应的草稿版本号，不能用此次结果代表新稿通过。',
      trialRevision: null,
      draftRevision: draftRev,
      isStale: true,
      excludesPending: pendingCount > 0,
      verifiedForCurrentDraft: false
    };
  }
  const expectedRuntime = sourceWork?.runtimeId ?? draft?.card?.runtimeId ?? null;
  const expectedWorkId = sourceWork?.workId ?? draft?.card?.workId ?? null;
  if (!expectedRuntime || !expectedWorkId || !play.trial.source?.runtimeId || !play.trial.source?.workId) {
    return {
      status: 'unknown',
      label: '试玩归属未明',
      detail: '缺少当前作品或试玩来源身份，不能判定此试玩属于当前工作稿。',
      trialRevision: trialRev,
      draftRevision: draftRev,
      isStale: true,
      excludesPending: pendingCount > 0,
      verifiedForCurrentDraft: false
    };
  }
  const expectedSource = { runtimeId: expectedRuntime, workId: expectedWorkId };
  if (!play.trial.id || !play.workId || play.workId === expectedWorkId || play.workId !== play.trial.id || !assertTrialBelongsToWork(play, expectedSource)) {
    return {
      status: 'wrong_work',
      label: '非当前作品试玩稿',
      detail: '当前试玩页属于另一部作品，或与正式作品编号重合，请回到工坊重新启动本作品的隔离试玩。',
      trialRevision: trialRev,
      draftRevision: draftRev,
      isStale: true,
      excludesPending: pendingCount > 0,
      verifiedForCurrentDraft: false
    };
  }
  if (draftRev === null) {
    return {
      status: 'unknown',
      label: '试玩版本未明',
      detail: `当前试玩来自草稿第 ${trialRev} 版，但缺少当前工作稿修订信息，无法确认是否仍为最新草稿。`,
      trialRevision: trialRev,
      draftRevision: null,
      isStale: true,
      excludesPending: pendingCount > 0,
      verifiedForCurrentDraft: false
    };
  }
  if (trialRev !== draftRev) {
    return {
      status: 'stale_revision',
      label: `旧版试玩稿（第 ${trialRev} 版 ≠ 当前第 ${draftRev} 版）`,
      detail: `当前试玩的是草稿第 ${trialRev} 版，工作稿已更新到第 ${draftRev} 版；不能用这次试玩结果代表最新草稿通过。`,
      trialRevision: trialRev,
      draftRevision: draftRev,
      isStale: true,
      excludesPending: pendingCount > 0,
      verifiedForCurrentDraft: false
    };
  }
  if (draft?.dirty) {
    return {
      status: 'dirty_draft',
      label: `隔离试玩 · 草稿第 ${trialRev} 版（未含本地改动）`,
      detail: `当前试玩的是已保存的草稿第 ${trialRev} 版，尚未包含编辑框中未保存的改动。`,
      trialRevision: trialRev,
      draftRevision: draftRev,
      isStale: true,
      excludesPending: pendingCount > 0,
      verifiedForCurrentDraft: false
    };
  }
  if (pendingCount > 0) {
    return {
      status: 'excludes_pending',
      label: `隔离试玩 · 已保存草稿第 ${trialRev} 版（未含 ${pendingCount} 项待审）`,
      detail: `本次隔离试玩基于已保存的草稿第 ${trialRev} 版；尚有 ${pendingCount} 项待审提案未批准，未包含在此次试玩中。`,
      trialRevision: trialRev,
      draftRevision: draftRev,
      isStale: false,
      excludesPending: true,
      verifiedForCurrentDraft: true
    };
  }
  const sourceChanged = Boolean(draft?.sourceChanged);
  return {
    status: 'current_draft',
    label: `隔离试玩 · 草稿第 ${trialRev} 版（与当前稿一致）`,
    detail: sourceChanged
      ? `当前试玩版本与草稿第 ${trialRev} 版一致；原作已改版，此稿可另建作品（仅表示版本对应，不代表玩法已验证）。`
      : `当前试玩版本与已保存草稿第 ${trialRev} 版一致（仅表示版本对应，不代表玩法已验证）。`,
    trialRevision: trialRev,
    draftRevision: draftRev,
    isStale: false,
    excludesPending: false,
    verifiedForCurrentDraft: true
  };
}

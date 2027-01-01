// Transient author request guard; the original server owns accepted history and persistence.
export function createAuthorDialogueActions({ enabled, authorCancel = false, postJson, parseBinding, fail, definitelyNotDispatched,
  draftResume = false, prepareResume }) {
  const guides = new Map(), pending = new Map();
  const resumed = new Map();
  const cancellationEnabled = enabled === true && authorCancel === true;
  const unavailable = () => fail('CREATOR_CAPABILITY_UNAVAILABLE', '当前宿主未挂载多轮制作助手。');
  const validGuide = guide => guide && ['brief', 'question', 'proposal', 'confirmed', 'closed'].includes(guide.phase)
    && Number.isSafeInteger(guide.sequence) && guide.sequence >= 0 && typeof guide.busy === 'boolean'
    && typeof guide.blocked === 'boolean' && typeof guide.drafted === 'boolean'
    && (guide.question === null || typeof guide.question?.id === 'string' && guide.question.id.length > 0
      && typeof guide.question.text === 'string' && guide.question.text.length > 0)
    && Array.isArray(guide.conversation) && guide.conversation.every(row => row && ['user', 'assistant'].includes(row.role)
      && ['brief', 'answer', 'revision', 'question', 'draft', 'manual-revision', 'rejection'].includes(row.kind) && typeof row.text === 'string');
  const knownFailure = guide => !guide?.busy && guide?.blocked === true
    && typeof guide.lastFailure?.code === 'string' && guide.lastFailure.code.length > 0
    && typeof guide.lastFailure.message === 'string' && guide.lastFailure.message.length > 0 && guide.lastFailure.unknown === false
    && (guide.cancellation == null || guide.cancellation.turn === `dialogue:${guide.sequence}`
      && ['failed', 'completed'].includes(guide.cancellation.status) && Object.keys(guide.cancellation).length === 2);
  async function readOpeningDialogue({ projectId, acceptGuide } = {}) {
    if (!enabled) return unavailable();
    if (typeof projectId !== 'string' || !projectId) return fail('CREATOR_INPUT_INVALID', '缺少 projectId');
    const attempt = pending.get(projectId);
    const startedAfterDispatch = attempt && !attempt.inFlight;
    const res = await postJson('read-opening-guide', { projectId });
    if (!res.ok) return res;
    if (res.value?.guide?.phase === undefined) {
      if (acceptGuide && acceptGuide(res.value?.guide) !== true)
        return fail('CREATOR_RESULT_INVALID', '原草稿与制作对话不一致，保留核对入口。', { unknown: true });
      return res; // Old guide/cold DTO keeps its original validator when no new acceptance callback is supplied.
    }
    const guide = res.value.guide;
    if (!validGuide(guide)) return fail('CREATOR_RESULT_INVALID', '制作助手没有返回有效的原多轮状态。');
    // A read begun before another dispatch cannot publish or unlock that dispatch's state.
    if (pending.get(projectId) !== attempt || attempt?.inFlight) return fail('CREATOR_PROJECT_BUSY', '作者请求已变化，请重新读取同项目状态。');
    if (acceptGuide && acceptGuide(guide) !== true) return fail('CREATOR_RESULT_INVALID', '原草稿与制作对话不一致，保留核对入口。', { unknown: true });
    guides.set(projectId, structuredClone(guide));
    const accepted = guide.conversation.filter(row => row.role === 'user').at(-1);
    const cancellation = guide.cancellation;
    const matchingCancellation = cancellationEnabled && attempt && cancellation?.turn === attempt.turn;
    const cancelled = matchingCancellation && cancellation.status === 'cancelled'
      && Object.keys(cancellation).length === 2;
    const acceptedInput = accepted?.text === attempt?.text && accepted?.kind === attempt?.kind;
    if (startedAfterDispatch && guide.sequence === attempt.sequence + 1 && !guide.busy && !guide.blocked
      && (matchingCancellation || attempt.resultCancelled ? cancelled : acceptedInput)) pending.delete(projectId);
    // 已知失败只退休在途/取消入口；原blocked仍禁止再次模型派发。
    if (startedAfterDispatch && guide.sequence === attempt.sequence + 1 && !attempt.observing && knownFailure(guide)
      && (!attempt.cancellationObserved || ['failed', 'completed'].includes(attempt.status)
        || matchingCancellation && ['failed', 'completed'].includes(cancellation.status))
      && (!attempt.cancelRequested || attempt.cancellationObserved && ['failed', 'completed'].includes(attempt.status)
        || matchingCancellation && ['failed', 'completed'].includes(cancellation.status))) pending.delete(projectId);
    return res;
  }
  async function submitAuthorDialogue({ projectId, text, sequence, replyTo, binding } = {}) {
    if (!enabled) return unavailable();
    const guide = guides.get(projectId);
    if (!guide || sequence !== guide.sequence || typeof text !== 'string' || !text.trim())
      return fail('CREATOR_INPUT_INVALID', '请先读取当前作者状态，再提交想法或回答。');
    if (pending.has(projectId) || guide.busy || guide.blocked) return fail('CREATOR_PROJECT_BUSY', '本笔作者请求仍待核对，不会重复发送。');
    if (['confirmed', 'closed'].includes(guide.phase)) return fail('DSHT_AUTHOR_DIALOGUE_CONFIRMED', '此作品已确认或关闭，不能在本对话中继续改稿。');
    let payload = { projectId, text: text.trim() }, action = 'submit-opening-guide', kind = 'brief';
    if (guide.question) {
      if (replyTo !== guide.question.id || binding !== undefined) return fail('CREATOR_INPUT_INVALID', '该问题已过期，请读取当前工坊。');
      payload.replyTo = replyTo; kind = 'answer';
    } else if (guide.phase === 'proposal') {
      try {
        const exact = parseBinding(binding);
        if (exact.projectId !== projectId || exact.digest !== guide.acceptedDraft?.binding?.digest || replyTo !== undefined) throw new Error('stale');
        payload.binding = exact;
      } catch { return fail('CREATOR_BINDING_INVALID', '请读取当前草案，再说明修改要求。'); }
      action = 'revise-opening-dialogue'; kind = 'revision';
    } else if (replyTo !== undefined || binding !== undefined) return fail('CREATOR_INPUT_INVALID', '首句想法不包含旧问题或草案绑定。');
    const attempt = { sequence, text: payload.text, kind, inFlight: true,
      ...(cancellationEnabled && { turn: `dialogue:${sequence + 1}`, cancelRequested: false, status: 'running', observing: false }) };
    pending.set(projectId, attempt);
    try {
      const res = await postJson(action, payload);
      if (!res.ok) {
        if (!res.error.unknown && definitelyNotDispatched.has(res.error.code)) pending.delete(projectId);
        return res;
      }
      const result = res.value;
      if (cancellationEnabled && result?.kind === 'cancelled' && result.turn === attempt.turn) {
        attempt.resultCancelled = true; attempt.status = 'cancelled'; attempt.cancelRequested = true;
        return res;
      }
      if (result?.kind === 'question' && typeof result.question?.id === 'string' && result.question.id
        && typeof result.question.text === 'string' && result.question.text) return res;
      if (result?.kind === 'proposal') {
        try { if (parseBinding(result.proposal?.binding).projectId === projectId) return res; } catch { /* Keep this same unknown attempt. */ }
      }
      return fail('CREATOR_RESULT_INVALID', '作者回执无法识别，请核对同一项目，不会重复发送。', { unknown: true });
    } finally { attempt.inFlight = false; }
  }
  const resumeNotDispatched = new Set([...(definitelyNotDispatched ?? []), 'CREATOR_CONFIRMED_READ_ONLY', 'CREATOR_CHECKPOINT_INVALID',
    'CREATOR_CLOSE_UNRESOLVED', 'CHECKPOINT_STALE', 'AUTHOR_DRAFT_RESUME_STALE', 'AUTHOR_DRAFT_RESUME_UNAVAILABLE',
    'AUTHOR_DRAFT_ACTION_PENDING', 'AUTHOR_DRAFT_RESUME_INPUT_INVALID', 'DSHT_AUTHOR_RESUME_STALE',
    'DSHT_AUTHOR_RESUME_UNAVAILABLE', 'DSHT_AUTHOR_RESUME_INPUT', 'DSHT_AUTHOR_RESUME_NOT_ALLOWED']);
  async function resumeAuthorDraft(input = {}) {
    if (!enabled || !draftResume || typeof prepareResume !== 'function') return unavailable();
    const fields = ['projectId', 'sessionId', 'failedTurn', 'checkpoint', 'resumeRef', 'text'];
    if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).length !== fields.length
      || !fields.every(field => Object.hasOwn(input, field))) return fail('CREATOR_INPUT_INVALID', '续修需要本项目原恢复引用与新输入。');
    const checkpointKeys = ['projectId', 'sequence', 'headSha256', 'version', 'candidateSha256'];
    if (!input.checkpoint || typeof input.checkpoint !== 'object' || Array.isArray(input.checkpoint)
      || Object.keys(input.checkpoint).length !== checkpointKeys.length || !checkpointKeys.every(key => Object.hasOwn(input.checkpoint, key)))
      return fail('CREATOR_CHECKPOINT_INVALID', '续修需要完整五字段原检查点。');
    const identity = JSON.stringify(fields.map(field => field === 'checkpoint' && input.checkpoint
      ? checkpointKeys.map(key => input.checkpoint[key]) : input[field]));
    const key = typeof input.projectId === 'string' && typeof input.resumeRef === 'string'
      ? JSON.stringify([input.projectId, input.resumeRef]) : null;
    const remembered = key && resumed.get(key);
    if (remembered) {
      if (identity !== remembered.input) return fail('AUTHOR_DRAFT_RESUME_STALE', '这份恢复引用已经用于另一笔明确输入，不会再次派发。');
      return remembered.result ?? fail('CREATOR_PROJECT_BUSY', '本次续修已接受，等待原新请求结果，不会重复派发。', { unknown: true });
    }
    let prepared;
    try { prepared = prepareResume(input); }
    catch (error) { return fail(error.code ?? 'CREATOR_INPUT_INVALID', error.message); }
    const { payload, snapshot } = prepared, { projectId, text } = payload;
    if (pending.has(projectId) || guides.get(projectId)?.busy) return fail('CREATOR_PROJECT_BUSY', '原作者请求尚待核对，不能开启新的续修。');
    const sequence = Number(payload.failedTurn.slice('dialogue:'.length));
    const attempt = { sequence, text, kind: 'revision', inFlight: true, turn: `dialogue:${sequence + 1}`,
      cancelRequested: false, status: 'running', observing: false };
    const rememberedResume = { input: identity, result: null };
    resumed.set(key, rememberedResume); pending.set(projectId, attempt);
    try {
      const result = await postJson('resume-author-draft', payload);
      if (!result.ok) {
        if (!result.error?.unknown && resumeNotDispatched.has(result.error?.code)) {
          if (pending.get(projectId) === attempt) pending.delete(projectId);
          resumed.delete(key);
        }
        rememberedResume.result = result.error?.code === 'CREATOR_RESULT_INVALID'
          ? fail(result.error.code, result.error.message, { unknown: true, commitStatus: 'unknown' }) : result;
        return rememberedResume.result;
      }
      const value = result.value;
      if (cancellationEnabled && value?.kind === 'cancelled' && value.turn === attempt.turn) {
        attempt.resultCancelled = true; attempt.status = 'cancelled'; attempt.cancelRequested = true;
        rememberedResume.result = result; return result;
      }
      let valid = value?.kind === 'question' && typeof value.question?.id === 'string' && value.question.id
        && typeof value.question.text === 'string' && value.question.text;
      if (value?.kind === 'proposal') {
        try {
          const bound = parseBinding(value.proposal?.binding);
          valid = bound.projectId === projectId && bound.sessionId === payload.sessionId && bound.baseVersion === snapshot.checkpoint.version
            && bound.baseCandidateSha256 === snapshot.checkpoint.candidateSha256
            && bound.profileSha256 === snapshot.timeline.profileSha256 && bound.sourceArchiveDigest === snapshot.timeline.sourceArchiveDigest
            && !snapshot.timeline.requests.some(row => row.requestId === bound.requestId)
            && !snapshot.timeline.proposals.some(row => row.binding.proposalId === bound.proposalId);
        } catch { valid = false; }
      }
      rememberedResume.result = valid ? result : fail('CREATOR_RESULT_INVALID', '续修没有返回同项目的新原提案或问题，请核对原新请求。', { unknown: true, commitStatus: 'unknown' });
      return rememberedResume.result;
    } finally { attempt.inFlight = false; }
  }
  async function observeAuthorCancellation(action, { projectId, turn } = {}) {
    const attempt = pending.get(projectId);
    if (!cancellationEnabled) return unavailable();
    if (!attempt || turn !== attempt.turn) return fail('DSHT_AUTHOR_CANCEL_STALE', '取消或查询不属于当前作者回合。');
    if (attempt.observing || action === 'cancel-author' && attempt.cancelRequested)
      return fail('CREATOR_PROJECT_BUSY', '本次取消已请求或正在核对，请等待结果。');
    attempt.observing = true;
    if (action === 'cancel-author') { attempt.cancelRequested = true; attempt.status = 'requesting'; }
    try {
      const res = await postJson(action, { projectId, turn });
      if (pending.get(projectId) !== attempt) return fail('DSHT_AUTHOR_CANCEL_STALE', '作者回合已变化，旧取消结果不再发布。');
      if (!res.ok) return res;
      const value = res.value;
      if (!value || Object.keys(value).length !== 3 || value.turn !== turn
        || !['running', 'requested', 'completed', 'failed', 'cancelled', 'cleanup_unknown'].includes(value.status)
        || typeof value.cancelRequested !== 'boolean'
        || ['requested', 'cancelled'].includes(value.status) && value.cancelRequested !== true)
        return fail('CREATOR_RESULT_INVALID', '取消结果不是当前作者回合，请明确读取核对。', { unknown: action === 'cancel-author' });
      attempt.status = value.status;
      attempt.cancellationObserved = true;
      attempt.cancelRequested = attempt.cancelRequested || value.cancelRequested;
      return res;
    } finally { attempt.observing = false; }
  }
  return Object.freeze({
    ...(cancellationEnabled && {
      pendingAuthorCancellation: projectId => {
        const attempt = pending.get(projectId);
        return attempt ? Object.freeze({ projectId, turn: attempt.turn, inFlight: attempt.inFlight,
          cancelRequested: attempt.cancelRequested, status: attempt.status, observing: attempt.observing }) : null;
      },
      cancelAuthorDialogue: input => observeAuthorCancellation('cancel-author', input),
      readAuthorCancellation: input => observeAuthorCancellation('read-author-cancel', input),
    }),
    createAuthorDialogueWork: ({ runtimeId } = {}) => !enabled ? Promise.resolve(unavailable())
      : runtimeId !== 'dsh-tavern' ? Promise.resolve(fail('CREATOR_INPUT_INVALID', '多轮制作助手只支持已公告的 Agent-Tavern 运行系统。'))
      : postJson('create-author-dialogue', { runtimeId }),
    readOpeningDialogue, submitAuthorDialogue, resumeAuthorDraft,
    hasLockedAuthorDialogue: projectId => pending.has(projectId) || Boolean(guides.get(projectId)?.busy || guides.get(projectId)?.blocked),
    hasUnresolvedAuthorMutation: projectId => pending.has(projectId) || Boolean(guides.get(projectId)?.busy
      || guides.get(projectId)?.blocked && !knownFailure(guides.get(projectId))),
  });
}

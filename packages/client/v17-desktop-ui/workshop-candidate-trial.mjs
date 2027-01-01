// Standalone controller & pure HTML renderer for unapproved AT candidate trial review.
// Bridge contract: window.roleplayCandidateTrials.{preview, requestRun, stop, read, discard}.
// Each bridge method accepts one object argument and returns
//   Promise<{ ok: true, value } | { ok: false, error: { code, message?, executionId? } }>.
// When the bridge is absent, this module NEVER falls back to normal RPC.

const BRIDGE_METHODS = ['preview', 'requestRun', 'stop', 'read', 'discard'];

export const CANDIDATE_TRIAL_ERROR_LABELS = Object.freeze({
  BRIDGE_UNAVAILABLE: '当前环境未提供候选试玩受控入口，已保留原有已存稿试玩，未发送任何普通请求。',
  AGENT_CHAT_STALE: '改卡对话已更新，请重读对话、底本与选组后再重新预览。',
  AGENT_DRAFT_CHANGED: '当前草稿已变化，旧预览与旧选稿已失效；请重读底本与选组后再预览。',
  WORKSHOP_TRIAL_CONFLICT: '试玩状态与当前对话、底本或选组冲突，请重读后再试。',
  WORKSHOP_TRIAL_APPROVAL_REQUIRED: '缺少本次独立确认授权，未启动候选试玩。',
  WORKSHOP_TRIAL_STALE: '预览、输入或人设/预设/环境已变化，旧执行号已失效；请重新核选并预览。',
  WORKSHOP_TRIAL_UNRESOLVED: '该次执行结果仍待核实，请只按原执行号查询结果与用量，切勿重新发送。',
  WORKSHOP_TRIAL_RECORD_UNAVAILABLE: '暂无法读取原执行记录，请保留原执行号并核对本局用量，切勿自动重试。',
  WORKSHOP_TRIAL_INTERRUPTED: '宿主在两句之间中断，已核清未派发的剩余输入；原执行号不能续发，如需再试请重新预览并开新局。',
  WORKSHOP_TRIAL_POLICY: '当前环境不符合未批准候选试玩策略（如插件授权生效、状态异常或外接检索），暂不可启动试玩。',
  WORKSHOP_TRIAL_INVALID_INPUT: '预览参数不完整或类型不符合契约，请核对会话、底本修订、选组与测试输入。',
  WORKSHOP_TRIAL_BAD_RESPONSE: '候选试玩桥返回了无法识别的回执，请先按原执行号查询，切勿盲目重发。'
});

const PHASE_LABELS = Object.freeze({
  idle: '未预览',
  previewing: '正在预览',
  preview_ready: '预览已就绪',
  running: '试玩执行中',
  stopping: '正在停止',
  reading: '正在核对原号',
  completed: '已完成',
  stopped: '已在问题楼停止',
  interrupted: '已中断（可核清剩余句）',
  failed: '执行失败',
  cancelled: '已取消',
  unknown: '结果待核实',
  pending: '结果待核实',
  error: '操作失败'
});

const SETTLED_TERMINAL_PHASES = new Set(['completed', 'stopped', 'interrupted', 'failed', 'cancelled']);
const STALE_PREVIEW_ERROR_CODES = new Set([
  'AGENT_CHAT_STALE',
  'AGENT_DRAFT_CHANGED',
  'WORKSHOP_TRIAL_CONFLICT',
  'WORKSHOP_TRIAL_STALE'
]);
const UNRESOLVED_ERROR_CODES = new Set([
  'WORKSHOP_TRIAL_UNRESOLVED',
  'WORKSHOP_TRIAL_RECORD_UNAVAILABLE'
]);

function defaultEsc(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function isNonNegSafeInt(v) {
  return Number.isSafeInteger(v) && v >= 0;
}

function normalizeStr(v) {
  return typeof v === 'string' ? v.trim() : '';
}

function normalizeSourceRevision(v) {
  // Backend strictly requires typeof sourceRevision === 'string' (never coerce Number).
  return typeof v === 'string' && v.trim().length > 0 ? v.trim() : '';
}

function scopeKeyOf(scope) {
  const rt = normalizeStr(scope?.runtimeId);
  const wid = normalizeStr(scope?.workId);
  const cid = normalizeStr(scope?.chatId);
  if (!rt || !wid || !cid) return '';
  return `${rt}::${wid}::${cid}`;
}

export function describeCandidateTrialError(code, fallbackMessage = '') {
  const key = normalizeStr(code);
  if (key && CANDIDATE_TRIAL_ERROR_LABELS[key]) {
    return CANDIDATE_TRIAL_ERROR_LABELS[key];
  }
  const msg = normalizeStr(fallbackMessage);
  return msg || (key ? `候选试玩失败（${key}）` : '候选试玩操作失败');
}

export function getCandidateTrialBridge(win = globalThis.window) {
  const bridge = win?.roleplayCandidateTrials;
  if (!bridge || typeof bridge !== 'object') return null;
  for (const name of BRIDGE_METHODS) {
    if (typeof bridge[name] !== 'function') return null;
  }
  return bridge;
}

export function hasCandidateTrialBridge(win = globalThis.window) {
  return getCandidateTrialBridge(win) !== null;
}

export function normalizeReviewGroups(copy) {
  const groups = Array.isArray(copy?.groups) ? copy.groups : [];
  const out = [];
  const seen = new Set();
  for (const g of groups) {
    const copyId = typeof g === 'string'
      ? normalizeStr(g)
      : normalizeStr(g?.copyId ?? g?.id ?? g?.groupId);
    if (!copyId || seen.has(copyId)) continue;
    seen.add(copyId);
    if (typeof g === 'string') {
      out.push({ copyId, title: '', summary: '', delta: null });
    } else {
      out.push({
        copyId,
        title: normalizeStr(g?.title),
        summary: normalizeStr(g?.summary),
        delta: g?.delta !== undefined ? g.delta : null
      });
    }
  }
  return out;
}

export function extractCopyIdsFromReviewCopy(copy, explicitCopyIds = null) {
  const availableIds = normalizeReviewGroups(copy).map((g) => g.copyId);
  const seen = new Set(availableIds);
  if (Array.isArray(explicitCopyIds)) {
    const out = [];
    const picked = new Set();
    for (const raw of explicitCopyIds) {
      const id = normalizeStr(raw);
      if (id && !picked.has(id) && (seen.size === 0 || seen.has(id))) {
        picked.add(id);
        out.push(id);
      }
    }
    return out;
  }
  return availableIds;
}

function normalizeSelectedCopyIdList(ids) {
  if (!Array.isArray(ids)) return [];
  const out = [];
  const seen = new Set();
  for (const raw of ids) {
    const id = normalizeStr(raw);
    if (id && !seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

function hasValidPreviewConfirmationEnvelope(preview) {
  if (!preview || typeof preview !== 'object') return false;
  if (preview.available !== true) return false;
  if (!normalizeStr(preview.executionId)) return false;
  if (!Array.isArray(preview.target?.groups) || preview.target.groups.length === 0) return false;
  if (!Array.isArray(preview.target?.steps) || preview.target.steps.length === 0) return false;
  if (!preview.plan || typeof preview.plan !== 'object') return false;
  return true;
}

export function normalizeCandidateTrialPrompts(prompts) {
  if (Array.isArray(prompts)) {
    return prompts.map((p) => (typeof p === 'string' ? p.trim() : '')).filter(Boolean);
  }
  if (typeof prompts === 'string') {
    return prompts.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  }
  return [];
}

export function normalizeWatchEntries(watchEntries) {
  if (Array.isArray(watchEntries)) {
    return watchEntries.map((e) => normalizeStr(e)).filter(Boolean);
  }
  if (typeof watchEntries === 'string') {
    return watchEntries.split(/[\s,，;；]+/).map((e) => e.trim()).filter(Boolean);
  }
  return [];
}

export function normalizeWatchHud(watchHud) {
  if (watchHud === undefined || watchHud === null) {
    return { ok: true, value: undefined };
  }
  if (typeof watchHud === 'boolean') {
    return {
      ok: false,
      error: {
        code: 'WORKSHOP_TRIAL_INVALID_INPUT',
        message: 'watchHud 不能为布尔值，请填写不重复的 HUD 数值项键名数组或留空省略。'
      }
    };
  }
  let parts;
  if (Array.isArray(watchHud)) {
    for (const item of watchHud) {
      if (typeof item !== 'string') {
        return {
          ok: false,
          error: {
            code: 'WORKSHOP_TRIAL_INVALID_INPUT',
            message: 'watchHud 必须为字符串数组（HUD 数值项键名）或省略。'
          }
        };
      }
    }
    parts = watchHud.map((item) => item.trim()).filter(Boolean);
  } else if (typeof watchHud === 'string') {
    parts = watchHud.split(/[\s,，;；]+/).map((item) => item.trim()).filter(Boolean);
  } else {
    return {
      ok: false,
      error: {
        code: 'WORKSHOP_TRIAL_INVALID_INPUT',
        message: 'watchHud 必须为字符串数组（HUD 数值项键名）或省略。'
      }
    };
  }
  if (!parts.length) {
    return { ok: true, value: undefined };
  }
  const unique = [];
  const seen = new Set();
  for (const key of parts) {
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(key);
    }
  }
  return { ok: true, value: unique };
}

function planSignatureOf({ prompts = [], openingIndex = 0, watchHud = undefined, watchEntries = [], copyIds = [] } = {}) {
  return JSON.stringify({
    prompts: Array.isArray(prompts) ? prompts : [],
    openingIndex: isNonNegSafeInt(openingIndex) ? openingIndex : 0,
    watchHud: Array.isArray(watchHud) ? watchHud : null,
    watchEntries: Array.isArray(watchEntries) ? watchEntries : [],
    copyIds: normalizeSelectedCopyIdList(copyIds).sort()
  });
}

function currentFormPlanSignature(s) {
  const prompts = normalizeCandidateTrialPrompts(s.promptsText);
  const openingIndex = isNonNegSafeInt(s.openingIndex) ? s.openingIndex : 0;
  const hudRes = normalizeWatchHud(s.watchHudText);
  const watchHud = hudRes.ok ? hudRes.value : ['__invalid__'];
  const watchEntries = normalizeWatchEntries(s.watchEntriesText);
  return planSignatureOf({ prompts, openingIndex, watchHud, watchEntries, copyIds: s.selectedCopyIds });
}

export function buildCandidateTrialPreviewPayload({
  sessionId = '',
  source = null,
  runtimeId = '',
  workId = '',
  chatId = '',
  copy = null,
  copyIds = null,
  expectedChatRevision = null,
  editChats = null,
  expectedRevision = null,
  expectedSourceRevision = null,
  cardRead = null,
  prompts = [],
  openingIndex = 0,
  watchHud = undefined,
  watchEntries = undefined
} = {}) {
  const sid = normalizeStr(sessionId);
  const rt = normalizeStr(source?.runtimeId ?? runtimeId);
  const wid = normalizeStr(source?.workId ?? workId);
  const cid = normalizeStr(chatId);

  const chatList = Array.isArray(editChats?.chats) ? editChats.chats : [];
  const matchedChat = cid ? chatList.find((c) => normalizeStr(c?.chatId ?? c?.id) === cid) : null;
  const resolvedChatRev = expectedChatRevision ?? matchedChat?.revision ?? editChats?.revision;

  const resolvedRev = expectedRevision ?? cardRead?.revision ?? cardRead?.card?.revision;
  const rawSrcRev = expectedSourceRevision ?? cardRead?.sourceRevision ?? cardRead?.card?.sourceRevision;
  const resolvedSrcRev = normalizeSourceRevision(rawSrcRev);

  const availableGroups = normalizeReviewGroups(copy);
  const availableIds = availableGroups.map((g) => g.copyId);
  const availableSet = new Set(availableIds);
  let resolvedCopyIds = [];
  if (Array.isArray(copyIds)) {
    const requestedIds = normalizeSelectedCopyIdList(copyIds);
    if (availableSet.size > 0 && requestedIds.some((id) => !availableSet.has(id))) {
      return {
        ok: false,
        error: {
          code: 'WORKSHOP_TRIAL_STALE',
          message: '所选修改组已变更或移除，整次选择已失效；请重新核选全部组后再预览。'
        }
      };
    }
    if (!requestedIds.length) {
      return {
        ok: false,
        error: {
          code: 'WORKSHOP_TRIAL_INVALID_INPUT',
          message: '请显式勾选至少一个要试玩的修改组（copyIds）。'
        }
      };
    }
    resolvedCopyIds = requestedIds;
  } else if (availableIds.length > 1) {
    return {
      ok: false,
      error: {
        code: 'WORKSHOP_TRIAL_INVALID_INPUT',
        message: '当前有多个待审修改组，请显式勾选完整选组（copyIds），不会自动全选。'
      }
    };
  } else if (availableIds.length === 1) {
    resolvedCopyIds = [availableIds[0]];
  }
  const resolvedPrompts = normalizeCandidateTrialPrompts(prompts);
  const resolvedOpening = isNonNegSafeInt(openingIndex) ? openingIndex : 0;

  const hudRes = normalizeWatchHud(watchHud);
  if (!hudRes.ok) {
    return hudRes;
  }

  const missing = [];
  if (!sid) missing.push('sessionId');
  if (!rt) missing.push('runtimeId');
  if (!wid) missing.push('workId');
  if (!cid) missing.push('chatId');
  if (!isNonNegSafeInt(resolvedChatRev)) missing.push('expectedChatRevision');
  if (!isNonNegSafeInt(resolvedRev)) missing.push('expectedRevision');
  if (!resolvedSrcRev) missing.push('expectedSourceRevision(string)');
  if (!resolvedCopyIds.length) missing.push('copyIds');
  if (!resolvedPrompts.length) missing.push('prompts');

  if (missing.length) {
    return {
      ok: false,
      error: {
        code: 'WORKSHOP_TRIAL_INVALID_INPUT',
        message: `缺少候选试玩预览所需字段：${missing.join('、')}`
      }
    };
  }

  const payload = {
    sessionId: sid,
    source: { runtimeId: rt, workId: wid },
    chatId: cid,
    expectedChatRevision: resolvedChatRev,
    expectedRevision: resolvedRev,
    expectedSourceRevision: resolvedSrcRev,
    copyIds: resolvedCopyIds,
    prompts: resolvedPrompts,
    openingIndex: resolvedOpening
  };

  if (hudRes.value !== undefined) {
    payload.watchHud = hudRes.value;
  }
  const normalizedEntries = normalizeWatchEntries(watchEntries);
  if (normalizedEntries.length) {
    payload.watchEntries = normalizedEntries;
  }
  return { ok: true, payload };
}

function normalizeBridgeResult(raw) {
  if (!raw || typeof raw !== 'object') {
    return {
      ok: false,
      error: {
        code: 'WORKSHOP_TRIAL_BAD_RESPONSE',
        message: CANDIDATE_TRIAL_ERROR_LABELS.WORKSHOP_TRIAL_BAD_RESPONSE
      }
    };
  }
  if (raw.ok === true) {
    return { ok: true, value: raw.value };
  }
  if (raw.ok === false && raw.error && typeof raw.error === 'object') {
    const code = normalizeStr(raw.error.code) || 'WORKSHOP_TRIAL_BAD_RESPONSE';
    const message = normalizeStr(raw.error.message) || describeCandidateTrialError(code);
    const outErr = { code, message };
    const execId = normalizeStr(raw.error.executionId);
    if (execId) outErr.executionId = execId;
    return { ok: false, error: outErr };
  }
  return {
    ok: false,
    error: {
      code: 'WORKSHOP_TRIAL_BAD_RESPONSE',
      message: CANDIDATE_TRIAL_ERROR_LABELS.WORKSHOP_TRIAL_BAD_RESPONSE
    }
  };
}

function createEmptyScopeBucket() {
  return {
    revisions: {
      expectedChatRevision: null,
      expectedRevision: null,
      expectedSourceRevision: null
    },
    preview: null,
    previewConsumed: false,
    previewPlanSignature: '',
    previewRevisions: null,
    previewCopyIds: [],
    availableGroups: [],
    reviewCopyKnown: false,
    selectedCopyIds: [],
    copySelectionTouched: false,
    activeExecutionId: '',
    activePhase: '',
    lastExecutionId: '',
    selectedExecutionId: '',
    unresolvedExecutionId: '',
    executionIds: [],
    viewedRecord: null,
    rounds: [],
    issue: null,
    pending: null,
    stopped: null,
    report: null,
    usage: null,
    cost: null,
    current: null,
    uncertain: false,
    busy: false,
    phase: 'idle',
    error: null,
    promptsText: '',
    openingIndex: 0,
    watchHudText: '',
    watchEntriesText: ''
  };
}

function cloneSnapshot(s) {
  const sigMatches = Boolean(s.previewPlanSignature) && s.previewPlanSignature === currentFormPlanSignature(s);
  return {
    active: s.active,
    bridgeAvailable: s.bridgeAvailable,
    scope: s.scope ? { ...s.scope } : null,
    revisions: { ...s.revisions },
    sequence: s.scopeSequence,
    previewSequence: s.previewSequence,
    busy: s.busy,
    phase: s.phase,
    uncertain: Boolean(s.uncertain || s.unresolvedExecutionId),
    unresolvedExecutionId: s.unresolvedExecutionId || '',
    current: s.current,
    preview: s.preview ? { ...s.preview } : null,
    previewConsumed: s.previewConsumed,
    previewCopyIds: [...s.previewCopyIds],
    availableGroups: s.availableGroups.map((g) => ({ ...g })),
    reviewCopyKnown: Boolean(s.reviewCopyKnown),
    selectedCopyIds: [...s.selectedCopyIds],
    activeExecutionId: s.activeExecutionId,
    activePhase: s.activePhase,
    lastExecutionId: s.lastExecutionId,
    selectedExecutionId: s.selectedExecutionId || s.lastExecutionId || '',
    executionIds: [...s.executionIds],
    viewedExecutionId: s.viewedRecord?.executionId || '',
    viewedRecord: s.viewedRecord ? { ...s.viewedRecord } : null,
    target: s.viewedRecord?.target || null,
    plan: s.viewedRecord?.plan || null,
    rounds: [...s.rounds],
    issue: s.issue ? { ...s.issue } : null,
    pending: s.pending ? { ...s.pending } : null,
    stopped: s.stopped ? { ...s.stopped } : null,
    report: s.report || null,
    usage: s.usage !== null && typeof s.usage === 'object' ? { ...s.usage } : s.usage,
    cost: s.cost !== null && typeof s.cost === 'object' ? { ...s.cost } : s.cost,
    error: s.error ? { ...s.error } : null,
    promptsText: s.promptsText,
    openingIndex: s.openingIndex,
    watchHudText: s.watchHudText,
    watchEntriesText: s.watchEntriesText,
    canRequestRun: Boolean(
      s.bridgeAvailable
      && !s.busy
      && !s.activeExecutionId
      && !s.unresolvedExecutionId
      && !s.uncertain
      && s.phase !== 'unknown'
      && s.phase !== 'pending'
      && s.phase !== 'running'
      && s.phase !== 'stopping'
      && !s.previewConsumed
      && hasValidPreviewConfirmationEnvelope(s.preview)
      && sigMatches
    ),
    canStop: Boolean(
      s.bridgeAvailable
      && Boolean(s.activeExecutionId)
      && (s.activePhase === 'running' || s.activePhase === 'stopping')
    ),
    canRead: Boolean(
      s.bridgeAvailable
      && Boolean(s.scope?.chatId)
      && Boolean(s.selectedExecutionId || s.lastExecutionId || s.activeExecutionId || s.scope?.sessionId)
    ),
    canDiscard: Boolean(
      s.bridgeAvailable
      && !s.previewConsumed
      && Boolean(s.preview?.executionId)
    )
  };
}

export function createWorkshopCandidateTrialController({
  getBridge = () => getCandidateTrialBridge(),
  onChange = null
} = {}) {
  const byScopeKey = new Map();
  const state = {
    active: false,
    bridgeAvailable: false,
    scope: null,
    scopeSequence: 0,
    previewSequence: 0,
    readSequence: 0,
    activeReadSeq: 0,
    ...createEmptyScopeBucket()
  };

  const SCOPE_FIELDS = [
    'revisions', 'preview', 'previewConsumed', 'previewPlanSignature', 'previewRevisions', 'previewCopyIds',
    'availableGroups', 'reviewCopyKnown', 'selectedCopyIds', 'copySelectionTouched',
    'activeExecutionId', 'activePhase', 'lastExecutionId', 'selectedExecutionId', 'unresolvedExecutionId', 'executionIds',
    'viewedRecord',
    'rounds', 'issue', 'pending', 'stopped', 'report', 'usage', 'cost', 'current',
    'uncertain', 'busy', 'phase', 'error',
    'promptsText', 'openingIndex', 'watchHudText', 'watchEntriesText'
  ];

  function saveCurrentScopeBucket(key) {
    if (!key) return;
    const saved = {};
    for (const k of SCOPE_FIELDS) {
      const v = state[k];
      if (Array.isArray(v)) saved[k] = [...v];
      else if (v && typeof v === 'object') saved[k] = { ...v };
      else saved[k] = v;
    }
    byScopeKey.set(key, saved);
  }

  function loadScopeBucket(key) {
    const src = (key && byScopeKey.get(key)) || createEmptyScopeBucket();
    for (const k of SCOPE_FIELDS) {
      const v = src[k];
      if (Array.isArray(v)) state[k] = [...v];
      else if (v && typeof v === 'object') state[k] = { ...v };
      else state[k] = v;
    }
  }

  function resolveBridge() {
    const b = typeof getBridge === 'function' ? getBridge() : null;
    const valid = Boolean(b && typeof b === 'object' && BRIDGE_METHODS.every((m) => typeof b[m] === 'function'));
    state.bridgeAvailable = valid;
    return valid ? b : null;
  }

  function emit() {
    if (typeof onChange === 'function') {
      onChange(getSnapshot());
    }
  }

  function getSnapshot() {
    resolveBridge();
    return cloneSnapshot(state);
  }

  function setError(code, message = '', executionId = '') {
    const c = normalizeStr(code) || 'WORKSHOP_TRIAL_BAD_RESPONSE';
    const err = {
      code: c,
      message: describeCandidateTrialError(c, message)
    };
    const eid = normalizeStr(executionId);
    if (eid) err.executionId = eid;
    state.error = err;
    return err;
  }

  function clearPreviewState() {
    state.preview = null;
    state.previewConsumed = false;
    state.previewPlanSignature = '';
    state.previewRevisions = null;
    state.previewCopyIds = [];
  }

  function clearViewedRecord() {
    state.viewedRecord = null;
    state.rounds = [];
    state.issue = null;
    state.pending = null;
    state.stopped = null;
    state.report = null;
    state.usage = null;
    state.cost = null;
    state.current = null;
    state.lastExecutionId = '';
  }

  function cloneJsonSafe(v) {
    if (!v || typeof v !== 'object') return null;
    try {
      return structuredClone(v);
    } catch {
      return Array.isArray(v) ? [...v] : { ...v };
    }
  }

  function releaseOwnReadBusy(seq = null) {
    if (state.activeReadSeq > 0 && (seq === null || state.activeReadSeq === seq)) {
      state.activeReadSeq = 0;
      if (!state.activeExecutionId && state.phase !== 'previewing' && state.phase !== 'running' && state.phase !== 'stopping') {
        state.busy = false;
        return true;
      }
    }
    return false;
  }

  function isTargetMismatchedWithState(target) {
    if (!target || typeof target !== 'object') return false;
    const revMismatch = state.revisions.expectedRevision !== null
      && target.revision !== undefined
      && target.revision !== null
      && target.revision !== state.revisions.expectedRevision;
    const targetSrcRev = typeof target.sourceRevision === 'string' && target.sourceRevision.trim()
      ? target.sourceRevision.trim()
      : null;
    const srcMismatch = state.revisions.expectedSourceRevision !== null
      && targetSrcRev !== null
      && targetSrcRev !== state.revisions.expectedSourceRevision;
    if (revMismatch || srcMismatch) return true;
    const targetGroups = normalizeReviewGroups(target);
    if ((state.reviewCopyKnown || state.availableGroups.length > 0) && targetGroups.length > 0) {
      const availSet = new Set(state.availableGroups.map((g) => g.copyId));
      if (targetGroups.some((g) => !availSet.has(g.copyId))) return true;
    }
    return false;
  }

  function markViewedRecordStaleBeforeReread({ bumpSequence = true } = {}) {
    if (!state.viewedRecord) return false;
    let releasedBusy = false;
    if (bumpSequence) {
      state.readSequence += 1;
      releasedBusy = releaseOwnReadBusy();
    }
    if (state.viewedRecord.current === true || state.current === true) {
      state.current = null;
      state.viewedRecord = {
        ...state.viewedRecord,
        current: null,
        staleBeforeReread: true
      };
      return true;
    }
    return releasedBusy;
  }

  function applyReviewCopyInternal(copy) {
    const prevGroups = state.availableGroups;
    const nextGroups = normalizeReviewGroups(copy);
    const nextIds = nextGroups.map((g) => g.copyId);
    const nextSet = new Set(nextIds);
    const hadSelected = state.selectedCopyIds.length > 0;
    const selectedMissing = hadSelected && state.selectedCopyIds.some((id) => !nextSet.has(id));
    const previewIds = state.previewCopyIds.length
      ? state.previewCopyIds
      : normalizeReviewGroups(state.preview?.target).map((g) => g.copyId);
    const hasUnusedPreview = Boolean(state.preview?.executionId) && !state.previewConsumed;
    const isPreviewing = state.phase === 'previewing';
    const previewMissing = (hasUnusedPreview || isPreviewing) && previewIds.length > 0 && previewIds.some((id) => !nextSet.has(id));

    state.reviewCopyKnown = true;
    state.availableGroups = nextGroups;
    let viewedInvalidated = false;
    if (prevGroups.length > 0 && nextGroups.length === 0) {
      state.readSequence += 1;
      if (releaseOwnReadBusy()) viewedInvalidated = true;
    }
    if (state.viewedRecord && state.viewedRecord.current === true) {
      const viewedGroups = normalizeReviewGroups(state.viewedRecord.target);
      if (viewedGroups.length > 0 && viewedGroups.some((g) => !nextSet.has(g.copyId))) {
        viewedInvalidated = markViewedRecordStaleBeforeReread() || viewedInvalidated;
      }
    }
    if (selectedMissing || previewMissing) {
      state.previewSequence += 1;
      state.selectedCopyIds = [];
      state.copySelectionTouched = true;
      discardCurrentUnusedPreview();
      if (state.phase === 'preview_ready' || state.phase === 'previewing') {
        state.phase = 'idle';
        state.busy = false;
      }
      setError('AGENT_DRAFT_CHANGED', '已选修改组已变更或移除，整次选择与旧预览已失效；请重新核选全部组后再预览。');
      return { invalidated: true, groups: nextGroups };
    }
    return { invalidated: viewedInvalidated, groups: nextGroups };
  }

  function fireBestEffortDiscard(sessionId, executionId) {
    const sid = normalizeStr(sessionId);
    const eid = normalizeStr(executionId);
    if (!sid || !eid) return;
    const bridge = resolveBridge();
    if (!bridge) return;
    try {
      const p = bridge.discard({ sessionId: sid, executionId: eid });
      if (p && typeof p.catch === 'function') {
        p.catch(() => {});
      }
    } catch {
      // Best-effort cleanup of stale unused preview.
    }
  }

  function discardCurrentUnusedPreview() {
    if (state.previewConsumed || !state.preview?.executionId) {
      clearPreviewState();
      return false;
    }
    const sid = state.scope?.sessionId || '';
    const eid = state.preview.executionId;
    clearPreviewState();
    fireBestEffortDiscard(sid, eid);
    return true;
  }

  function applyExecutionRecord(value, { fromRun = false } = {}) {
    if (!value || typeof value !== 'object') {
      clearViewedRecord();
      state.phase = 'unknown';
      state.uncertain = true;
      state.busy = false;
      setError('WORKSHOP_TRIAL_BAD_RESPONSE', '执行回执为空或格式无效', state.selectedExecutionId);
      return;
    }

    const eid = normalizeStr(value.executionId);
    const rawPhase = normalizeStr(value.phase || value.status);
    const target = cloneJsonSafe(value.target);
    const plan = cloneJsonSafe(value.plan);

    // Always rebuild viewed execution fields atomically so nothing bleeds from a previously viewed record.
    // Preserve any existing unresolvedExecutionId lock until we receive a definitive receipt for THAT exact id.
    clearViewedRecord();
    let staleBeforeReread = false;
    state.current = typeof value.current === 'boolean' ? value.current : null;
    if (state.current === true && isTargetMismatchedWithState(target)) {
      state.current = null;
      staleBeforeReread = true;
    } else if (state.current === false) {
      staleBeforeReread = false;
    }
    state.error = null;
    state.uncertain = Boolean(state.unresolvedExecutionId);

    const settleUnresolvedIfMatched = () => {
      if (eid && state.unresolvedExecutionId && eid === state.unresolvedExecutionId) {
        state.unresolvedExecutionId = '';
        state.uncertain = false;
      }
    };
    const lockUnresolvedIfEmpty = () => {
      if (!state.unresolvedExecutionId && eid) {
        state.unresolvedExecutionId = eid;
      }
      state.uncertain = true;
    };

    const rawUsage = value.report?.usage !== undefined ? value.report.usage : value.usage;
    const rawCost = value.report?.cost !== undefined ? value.report.cost : value.cost;
    state.usage = rawUsage === undefined || rawUsage === null
      ? null
      : (typeof rawUsage === 'object' ? { ...rawUsage } : rawUsage);
    state.cost = rawCost === undefined || rawCost === null
      ? null
      : (typeof rawCost === 'object' ? { ...rawCost } : rawCost);

    if (eid) {
      state.lastExecutionId = eid;
      state.selectedExecutionId = eid;
    }
    if (Array.isArray(value.executionIds)) {
      state.executionIds = value.executionIds.map((id) => normalizeStr(id)).filter(Boolean);
      if (!state.selectedExecutionId && state.executionIds.length) {
        state.selectedExecutionId = state.executionIds[0];
      }
    }

    const finalizeViewedRecord = () => {
      state.viewedRecord = eid ? {
        executionId: eid,
        phase: state.phase,
        target,
        plan,
        current: state.current,
        staleBeforeReread,
        report: state.report,
        rounds: [...state.rounds],
        usage: state.usage,
        cost: state.cost,
        stopped: state.stopped,
        issue: state.issue,
        pending: state.pending
      } : null;
    };

    const matchesActive = Boolean(state.activeExecutionId && eid && eid === state.activeExecutionId);

    if (value.pending) {
      state.rounds = Array.isArray(value.rounds) ? [...value.rounds] : [];
      state.issue = value.issue && typeof value.issue === 'object' ? { ...value.issue } : null;
      state.pending = { ...value.pending };
      state.phase = 'unknown';
      lockUnresolvedIfEmpty();
      state.busy = false;
      if (fromRun && matchesActive) {
        state.activeExecutionId = '';
        state.activePhase = '';
      }
      finalizeViewedRecord();
      setError('WORKSHOP_TRIAL_UNRESOLVED', '存在已登记但未确认回执的输入，请只按原执行号查询。', state.unresolvedExecutionId || state.lastExecutionId);
      return;
    }

    if (rawPhase === 'pending' || rawPhase === 'unknown') {
      state.rounds = Array.isArray(value.rounds) ? [...value.rounds] : [];
      state.issue = value.issue && typeof value.issue === 'object' ? { ...value.issue } : null;
      state.phase = 'unknown';
      lockUnresolvedIfEmpty();
      state.busy = false;
      if (fromRun && matchesActive) {
        state.activeExecutionId = '';
        state.activePhase = '';
      }
      finalizeViewedRecord();
      setError('WORKSHOP_TRIAL_UNRESOLVED', value.issue?.message || '', state.unresolvedExecutionId || state.lastExecutionId);
      return;
    }

    if (rawPhase === 'running' || rawPhase === 'stopping') {
      state.rounds = Array.isArray(value.rounds) ? [...value.rounds] : [];
      state.issue = value.issue && typeof value.issue === 'object' ? { ...value.issue } : null;
      state.phase = rawPhase;
      settleUnresolvedIfMatched();
      state.busy = false;
      if (eid) {
        state.activeExecutionId = eid;
        state.activePhase = rawPhase;
      }
      finalizeViewedRecord();
      return;
    }

    if (rawPhase === 'completed' || rawPhase === 'stopped') {
      const report = value.report && typeof value.report === 'object' ? { ...value.report } : null;
      state.report = report;
      state.rounds = Array.isArray(report?.rounds)
        ? [...report.rounds]
        : (Array.isArray(value.rounds) ? [...value.rounds] : []);
      state.stopped = report?.stopped && typeof report.stopped === 'object'
        ? { ...report.stopped }
        : (value.stopped && typeof value.stopped === 'object' ? { ...value.stopped } : null);
      state.phase = rawPhase;
      settleUnresolvedIfMatched();
      if (matchesActive) {
        state.activeExecutionId = '';
        state.activePhase = '';
      }
      state.busy = false;
      finalizeViewedRecord();
      return;
    }

    if (rawPhase === 'interrupted') {
      state.rounds = Array.isArray(value.rounds) ? [...value.rounds] : [];
      state.issue = value.issue && typeof value.issue === 'object'
        ? { ...value.issue }
        : { code: 'WORKSHOP_TRIAL_INTERRUPTED' };
      state.phase = 'interrupted';
      settleUnresolvedIfMatched();
      if (matchesActive) {
        state.activeExecutionId = '';
        state.activePhase = '';
      }
      state.busy = false;
      finalizeViewedRecord();
      return;
    }

    if (SETTLED_TERMINAL_PHASES.has(rawPhase)) {
      state.rounds = Array.isArray(value.rounds) ? [...value.rounds] : [];
      state.issue = value.issue && typeof value.issue === 'object' ? { ...value.issue } : null;
      state.phase = rawPhase;
      settleUnresolvedIfMatched();
      if (matchesActive) {
        state.activeExecutionId = '';
        state.activePhase = '';
      }
      state.busy = false;
      finalizeViewedRecord();
      return;
    }

    // Unknown or unexpected phase -> fail safe to uncertain.
    state.rounds = Array.isArray(value.rounds) ? [...value.rounds] : [];
    state.issue = value.issue && typeof value.issue === 'object' ? { ...value.issue } : null;
    state.phase = 'unknown';
    lockUnresolvedIfEmpty();
    state.busy = false;
    finalizeViewedRecord();
    setError('WORKSHOP_TRIAL_UNRESOLVED', '', state.unresolvedExecutionId || state.lastExecutionId);
  }

  function enterScope({
    runtimeId = '',
    workId = '',
    chatId = '',
    sessionId = '',
    expectedChatRevision = null,
    expectedRevision = null,
    expectedSourceRevision = null,
    reviewCopy = undefined
  } = {}) {
    const nextScope = {
      runtimeId: normalizeStr(runtimeId),
      workId: normalizeStr(workId),
      chatId: normalizeStr(chatId),
      sessionId: normalizeStr(sessionId)
    };
    const prevKey = scopeKeyOf(state.scope);
    const nextKey = scopeKeyOf(nextScope);
    const sessionChanged = Boolean(state.scope?.sessionId && nextScope.sessionId && state.scope.sessionId !== nextScope.sessionId);

    if (prevKey !== nextKey || sessionChanged) {
      state.scopeSequence += 1;
      state.previewSequence += 1;
      state.readSequence += 1;
      state.activeReadSeq = 0;
      // Discard unused preview bound to the previous scope/session before switching.
      discardCurrentUnusedPreview();
      if (state.phase === 'previewing' || state.phase === 'preview_ready') {
        state.phase = 'idle';
        state.busy = false;
      }
      if (prevKey) {
        saveCurrentScopeBucket(prevKey);
      }
      loadScopeBucket(nextKey);
    }

    state.scope = nextScope;
    state.active = true;

    // Compare revisions BEFORE updating stored revisions so stale previews are invalidated cleanly.
    const nextChatRev = expectedChatRevision !== null ? expectedChatRevision : state.revisions.expectedChatRevision;
    const nextRev = expectedRevision !== null ? expectedRevision : state.revisions.expectedRevision;
    const nextSrcRev = expectedSourceRevision !== null ? normalizeSourceRevision(expectedSourceRevision) || expectedSourceRevision : state.revisions.expectedSourceRevision;
    const revChanged = (
      (state.revisions.expectedChatRevision !== null && nextChatRev !== state.revisions.expectedChatRevision)
      || (state.revisions.expectedRevision !== null && nextRev !== state.revisions.expectedRevision)
      || (state.revisions.expectedSourceRevision !== null && nextSrcRev !== state.revisions.expectedSourceRevision)
    );
    if (revChanged) {
      state.previewSequence += 1;
      const hadPreview = discardCurrentUnusedPreview();
      if (state.phase === 'preview_ready' || state.phase === 'previewing') {
        state.phase = 'idle';
        state.busy = false;
      }
      if (hadPreview) {
        setError('AGENT_DRAFT_CHANGED');
      }
    }
    const draftRevChanged = (
      (state.revisions.expectedRevision !== null && nextRev !== state.revisions.expectedRevision)
      || (state.revisions.expectedSourceRevision !== null && nextSrcRev !== state.revisions.expectedSourceRevision)
    );
    state.revisions = {
      expectedChatRevision: nextChatRev,
      expectedRevision: nextRev,
      expectedSourceRevision: nextSrcRev
    };
    const firstTimeViewedMismatch = Boolean(
      state.viewedRecord
      && state.viewedRecord.current === true
      && !state.viewedRecord.staleBeforeReread
      && isTargetMismatchedWithState(state.viewedRecord.target)
    );
    if (draftRevChanged || firstTimeViewedMismatch) {
      state.readSequence += 1;
      releaseOwnReadBusy();
      markViewedRecordStaleBeforeReread({ bumpSequence: false });
    }

    if (reviewCopy !== undefined) {
      applyReviewCopyInternal(reviewCopy);
    }

    if (nextKey) {
      saveCurrentScopeBucket(nextKey);
    }
    resolveBridge();
    emit();
    return getSnapshot();
  }

  function syncReviewCopy(copy) {
    const res = applyReviewCopyInternal(copy);
    const key = scopeKeyOf(state.scope);
    if (key) saveCurrentScopeBucket(key);
    if (res.invalidated) emit();
    return res;
  }

  function toggleCopyId(copyId, checked) {
    const id = normalizeStr(copyId);
    if (!id) return { invalidated: false };
    const next = new Set(state.selectedCopyIds);
    if (checked) next.add(id);
    else next.delete(id);
    return setFormFields({ selectedCopyIds: [...next] });
  }

  function leave() {
    state.active = false;
    state.scopeSequence += 1;
    state.previewSequence += 1;
    state.readSequence += 1;
    discardCurrentUnusedPreview();
    if (state.phase === 'previewing' || state.phase === 'preview_ready') {
      state.phase = 'idle';
      state.busy = false;
    }
    const key = scopeKeyOf(state.scope);
    if (key) saveCurrentScopeBucket(key);
    emit();
    return getSnapshot();
  }

  function notifyDraftChanged({
    expectedChatRevision = undefined,
    expectedRevision = undefined,
    expectedSourceRevision = undefined
  } = {}) {
    const nextChatRev = expectedChatRevision !== undefined ? expectedChatRevision : state.revisions.expectedChatRevision;
    const nextRev = expectedRevision !== undefined ? expectedRevision : state.revisions.expectedRevision;
    const nextSrcRev = expectedSourceRevision !== undefined
      ? (normalizeSourceRevision(expectedSourceRevision) || expectedSourceRevision)
      : state.revisions.expectedSourceRevision;

    const changed = (
      nextChatRev !== state.revisions.expectedChatRevision
      || nextRev !== state.revisions.expectedRevision
      || nextSrcRev !== state.revisions.expectedSourceRevision
    );

    if (changed) {
      state.previewSequence += 1;
      const hadPreview = discardCurrentUnusedPreview();
      state.revisions = {
        expectedChatRevision: nextChatRev,
        expectedRevision: nextRev,
        expectedSourceRevision: nextSrcRev
      };
      if (state.phase === 'preview_ready' || state.phase === 'previewing') {
        state.phase = 'idle';
        state.busy = false;
      }
      if (hadPreview) {
        setError('AGENT_DRAFT_CHANGED');
      }
      const key = scopeKeyOf(state.scope);
      if (key) saveCurrentScopeBucket(key);
      emit();
    }
    return getSnapshot();
  }

  function setFormFields({ promptsText, openingIndex, watchHudText, watchEntriesText, selectedExecutionId, selectedCopyIds } = {}) {
    let planChanged = false;
    if (typeof promptsText === 'string' && promptsText !== state.promptsText) {
      state.promptsText = promptsText;
      planChanged = true;
    }
    if (openingIndex !== undefined) {
      const parsed = Number(openingIndex);
      if (isNonNegSafeInt(parsed) && parsed !== state.openingIndex) {
        state.openingIndex = parsed;
        planChanged = true;
      }
    }
    if (typeof watchHudText === 'string' && watchHudText !== state.watchHudText) {
      state.watchHudText = watchHudText;
      planChanged = true;
    }
    if (typeof watchEntriesText === 'string' && watchEntriesText !== state.watchEntriesText) {
      state.watchEntriesText = watchEntriesText;
      planChanged = true;
    }
    if (Array.isArray(selectedCopyIds)) {
      const nextIds = normalizeSelectedCopyIdList(selectedCopyIds);
      const prevSig = JSON.stringify([...state.selectedCopyIds].sort());
      const nextSig = JSON.stringify([...nextIds].sort());
      state.copySelectionTouched = true;
      if (prevSig !== nextSig) {
        state.selectedCopyIds = nextIds;
        planChanged = true;
      }
    }
    if (typeof selectedExecutionId === 'string') {
      state.selectedExecutionId = normalizeStr(selectedExecutionId);
    }

    let invalidated = false;
    if (planChanged) {
      const hasPendingPreview = Boolean(state.preview?.executionId) && !state.previewConsumed;
      const isPreviewing = state.phase === 'previewing';
      if ((hasPendingPreview || isPreviewing) && currentFormPlanSignature(state) !== state.previewPlanSignature) {
        state.previewSequence += 1;
        discardCurrentUnusedPreview();
        if (state.phase === 'preview_ready' || state.phase === 'previewing') {
          state.phase = 'idle';
          state.busy = false;
        }
        setError('WORKSHOP_TRIAL_STALE', '测试输入或核对项已修改，旧预览已丢弃；请重新预览后再试玩。');
        invalidated = true;
      }
    }

    const key = scopeKeyOf(state.scope);
    if (key) saveCurrentScopeBucket(key);
    if (invalidated) emit();
    return { invalidated };
  }

  async function preview(input = {}) {
    const bridge = resolveBridge();
    if (!bridge) {
      const err = setError('BRIDGE_UNAVAILABLE');
      state.phase = 'error';
      emit();
      return { ok: false, error: err };
    }

    if (input.copy !== undefined) {
      const syncRes = applyReviewCopyInternal(input.copy);
      if (syncRes.invalidated && input.copyIds === undefined) {
        const key = scopeKeyOf(state.scope);
        if (key) saveCurrentScopeBucket(key);
        emit();
        return { ok: false, error: state.error };
      }
    }

    const effectiveCopyIds = input.copyIds !== undefined
      ? input.copyIds
      : (state.selectedCopyIds.length > 0 || state.copySelectionTouched ? state.selectedCopyIds : null);

    const built = buildCandidateTrialPreviewPayload({
      sessionId: input.sessionId ?? state.scope?.sessionId,
      source: input.source ?? (state.scope ? { runtimeId: state.scope.runtimeId, workId: state.scope.workId } : null),
      chatId: input.chatId ?? state.scope?.chatId,
      copy: input.copy,
      copyIds: effectiveCopyIds,
      expectedChatRevision: input.expectedChatRevision ?? state.revisions.expectedChatRevision,
      editChats: input.editChats,
      expectedRevision: input.expectedRevision ?? state.revisions.expectedRevision,
      expectedSourceRevision: input.expectedSourceRevision ?? state.revisions.expectedSourceRevision,
      cardRead: input.cardRead,
      prompts: input.prompts ?? state.promptsText,
      openingIndex: input.openingIndex ?? state.openingIndex,
      watchHud: input.watchHud !== undefined ? input.watchHud : (state.watchHudText ? state.watchHudText : undefined),
      watchEntries: input.watchEntries ?? (state.watchEntriesText ? state.watchEntriesText : undefined)
    });

    if (!built.ok) {
      state.error = built.error;
      state.phase = 'error';
      emit();
      return built;
    }

    const { payload } = built;
    const nextScope = {
      runtimeId: payload.source.runtimeId,
      workId: payload.source.workId,
      chatId: payload.chatId,
      sessionId: payload.sessionId
    };
    const prevKey = scopeKeyOf(state.scope);
    const nextKey = scopeKeyOf(nextScope);
    if (prevKey && prevKey !== nextKey) {
      discardCurrentUnusedPreview();
      saveCurrentScopeBucket(prevKey);
      loadScopeBucket(nextKey);
    } else {
      discardCurrentUnusedPreview();
    }

    state.scope = nextScope;
    state.revisions = {
      expectedChatRevision: payload.expectedChatRevision,
      expectedRevision: payload.expectedRevision,
      expectedSourceRevision: payload.expectedSourceRevision
    };
    state.promptsText = payload.prompts.join('\n');
    state.openingIndex = payload.openingIndex;
    state.watchHudText = Array.isArray(payload.watchHud) ? payload.watchHud.join(', ') : '';
    state.watchEntriesText = Array.isArray(payload.watchEntries) ? payload.watchEntries.join(', ') : '';
    state.selectedCopyIds = [...payload.copyIds];
    state.previewCopyIds = [...payload.copyIds];
    state.active = true;

    const myPlanSig = planSignatureOf({
      prompts: payload.prompts,
      openingIndex: payload.openingIndex,
      watchHud: payload.watchHud,
      watchEntries: payload.watchEntries,
      copyIds: payload.copyIds
    });
    state.previewPlanSignature = myPlanSig;

    state.previewSequence += 1;
    state.readSequence += 1;
    const myScopeSeq = state.scopeSequence;
    const myPreviewSeq = state.previewSequence;
    const myKey = scopeKeyOf(state.scope);
    state.busy = true;
    state.phase = 'previewing';
    state.error = null;
    if (myKey) saveCurrentScopeBucket(myKey);
    emit();

    let raw;
    try {
      raw = await bridge.preview(payload);
    } catch (error) {
      if (myScopeSeq !== state.scopeSequence || myPreviewSeq !== state.previewSequence || scopeKeyOf(state.scope) !== myKey || !state.active) {
        return { ok: false, stale: true };
      }
      state.busy = false;
      state.phase = 'error';
      const err = setError(error?.code || 'WORKSHOP_TRIAL_BAD_RESPONSE', error?.message);
      if (myKey) saveCurrentScopeBucket(myKey);
      emit();
      return { ok: false, error: err };
    }

    const res = normalizeBridgeResult(raw);
    if (myScopeSeq !== state.scopeSequence || myPreviewSeq !== state.previewSequence || scopeKeyOf(state.scope) !== myKey || !state.active) {
      // Late out-of-order reply: discard unused executionId if backend minted one.
      if (res.ok && res.value?.executionId) {
        fireBestEffortDiscard(payload.sessionId, res.value.executionId);
      }
      return { ok: false, stale: true };
    }

    state.busy = false;
    if (!res.ok) {
      clearPreviewState();
      state.phase = 'error';
      state.error = res.error;
      if (myKey) saveCurrentScopeBucket(myKey);
      emit();
      return res;
    }

    const val = res.value || {};
    const execId = normalizeStr(val.executionId);
    const isAvailable = val.available === true && Boolean(execId);

    state.preview = {
      available: isAvailable,
      executionId: isAvailable ? execId : '',
      status: normalizeStr(val.status) || 'unapproved',
      target: val.target || null,
      plan: val.plan || null,
      models: val.models || null,
      code: normalizeStr(val.code),
      message: normalizeStr(val.message)
    };
    state.previewConsumed = false;
    state.previewPlanSignature = myPlanSig;
    state.previewRevisions = { ...state.revisions };
    state.previewCopyIds = [...payload.copyIds];
    if (!state.activeExecutionId && !state.uncertain && !state.unresolvedExecutionId) {
      state.readSequence += 1;
      clearViewedRecord();
    }
    state.phase = 'preview_ready';
    if (!isAvailable && val.code) {
      state.error = {
        code: val.code,
        message: describeCandidateTrialError(val.code, val.message)
      };
    } else {
      state.error = null;
    }
    if (myKey) saveCurrentScopeBucket(myKey);
    emit();
    return res;
  }

  async function requestRun({ sessionId, executionId } = {}) {
    const bridge = resolveBridge();
    if (!bridge) {
      const err = setError('BRIDGE_UNAVAILABLE');
      emit();
      return { ok: false, error: err };
    }

    if (state.uncertain || state.unresolvedExecutionId || state.phase === 'unknown' || state.phase === 'pending') {
      const err = setError('WORKSHOP_TRIAL_UNRESOLVED', '', state.unresolvedExecutionId || state.lastExecutionId);
      emit();
      return { ok: false, error: err };
    }

    const sid = normalizeStr(sessionId ?? state.scope?.sessionId);
    const eid = normalizeStr(executionId ?? state.preview?.executionId);
    if (!sid || !eid || !hasValidPreviewConfirmationEnvelope(state.preview) || state.previewConsumed || state.preview.executionId !== eid) {
      const err = setError('WORKSHOP_TRIAL_STALE', '当前没有满足独立确认要件（target.groups、target.steps、plan）的已确认预览执行号，请重新预览。');
      emit();
      return { ok: false, error: err };
    }

    if (!state.previewPlanSignature || currentFormPlanSignature(state) !== state.previewPlanSignature) {
      discardCurrentUnusedPreview();
      state.phase = 'idle';
      const err = setError('WORKSHOP_TRIAL_STALE', '测试输入或核对项已修改，旧预览已丢弃；请重新预览后再试玩。');
      emit();
      return { ok: false, error: err };
    }

    state.previewSequence += 1;
    state.readSequence += 1;
    const myScopeSeq = state.scopeSequence;
    const myKey = scopeKeyOf(state.scope);
    state.previewConsumed = true;
    state.activeExecutionId = eid;
    state.activePhase = 'running';
    state.lastExecutionId = eid;
    state.selectedExecutionId = eid;
    state.busy = true;
    state.phase = 'running';
    state.error = null;
    if (myKey) saveCurrentScopeBucket(myKey);
    emit();

    let raw;
    try {
      raw = await bridge.requestRun({ sessionId: sid, executionId: eid });
    } catch (error) {
      if (myScopeSeq !== state.scopeSequence || scopeKeyOf(state.scope) !== myKey) {
        return { ok: false, stale: true };
      }
      // Clear any previously viewed record (e.g. read(B)) so A's uncertain failure never mixes under B's report.
      state.readSequence += 1;
      clearViewedRecord();
      if (eid) {
        state.lastExecutionId = eid;
        state.selectedExecutionId = eid;
        state.unresolvedExecutionId = eid;
      }
      // Lost/uncertain receipt: lock against resending requestRun and preserve executionId for read.
      state.busy = false;
      state.activeExecutionId = '';
      state.activePhase = '';
      state.phase = 'unknown';
      state.uncertain = true;
      const err = setError(
        'WORKSHOP_TRIAL_UNRESOLVED',
        error?.message ? `回执未确认（${error.message}），请只按原执行号查询结果，切勿重新发送。` : '',
        eid
      );
      if (myKey) saveCurrentScopeBucket(myKey);
      emit();
      return { ok: false, error: err };
    }

    if (myScopeSeq !== state.scopeSequence || scopeKeyOf(state.scope) !== myKey) {
      return { ok: false, stale: true };
    }

    const res = normalizeBridgeResult(raw);
    if (!res.ok) {
      state.readSequence += 1;
      clearViewedRecord();
      state.busy = false;
      state.activeExecutionId = '';
      state.activePhase = '';
      const code = res.error.code;
      const errExecId = res.error.executionId || eid;
      if (errExecId) {
        state.lastExecutionId = errExecId;
        state.selectedExecutionId = errExecId;
      }

      if (UNRESOLVED_ERROR_CODES.has(code)) {
        if (errExecId) state.unresolvedExecutionId = errExecId;
        state.phase = 'unknown';
        state.uncertain = true;
      } else if (STALE_PREVIEW_ERROR_CODES.has(code)) {
        clearPreviewState();
        state.phase = 'error';
      } else {
        state.phase = 'error';
      }
      state.error = { ...res.error, executionId: errExecId };
      if (myKey) saveCurrentScopeBucket(myKey);
      emit();
      return res;
    }

    state.readSequence += 1;
    applyExecutionRecord(res.value, { fromRun: true });
    if (myKey) saveCurrentScopeBucket(myKey);
    emit();
    return res;
  }

  async function stop({ sessionId, executionId } = {}) {
    const bridge = resolveBridge();
    if (!bridge) {
      const err = setError('BRIDGE_UNAVAILABLE');
      emit();
      return { ok: false, error: err };
    }
    const sid = normalizeStr(sessionId ?? state.scope?.sessionId);
    const eid = normalizeStr(executionId ?? state.activeExecutionId);
    if (!sid || !eid) {
      const err = setError('WORKSHOP_TRIAL_INVALID_INPUT', '当前没有可停止的运行中候选试玩执行号。');
      emit();
      return { ok: false, error: err };
    }

    const myScopeSeq = state.scopeSequence;
    const myKey = scopeKeyOf(state.scope);
    const viewingActive = !state.selectedExecutionId || state.selectedExecutionId === eid;
    if (eid === state.activeExecutionId) {
      state.activePhase = 'stopping';
    }
    if (viewingActive) {
      state.phase = 'stopping';
    }
    state.busy = true;
    emit();

    let raw;
    try {
      raw = await bridge.stop({ sessionId: sid, executionId: eid });
    } catch (error) {
      if (myScopeSeq !== state.scopeSequence || scopeKeyOf(state.scope) !== myKey) {
        return { ok: false, stale: true };
      }
      state.readSequence += 1;
      clearViewedRecord();
      if (eid) {
        state.lastExecutionId = eid;
        state.selectedExecutionId = eid;
        state.unresolvedExecutionId = eid;
      }
      state.busy = false;
      if (eid === state.activeExecutionId) {
        state.activeExecutionId = '';
        state.activePhase = '';
      }
      state.phase = 'unknown';
      state.uncertain = true;
      const err = setError('WORKSHOP_TRIAL_UNRESOLVED', error?.message || '', eid);
      if (myKey) saveCurrentScopeBucket(myKey);
      emit();
      return { ok: false, error: err };
    }

    if (myScopeSeq !== state.scopeSequence || scopeKeyOf(state.scope) !== myKey) {
      return { ok: false, stale: true };
    }

    const res = normalizeBridgeResult(raw);
    if (!res.ok) {
      state.readSequence += 1;
      clearViewedRecord();
      const errExecId = res.error.executionId || eid;
      if (errExecId) {
        state.lastExecutionId = errExecId;
        state.selectedExecutionId = errExecId;
      }
      state.busy = false;
      if (UNRESOLVED_ERROR_CODES.has(res.error.code)) {
        if (errExecId) state.unresolvedExecutionId = errExecId;
        state.phase = 'unknown';
        state.uncertain = true;
      } else {
        state.phase = 'error';
      }
      state.error = { ...res.error, ...(errExecId ? { executionId: errExecId } : {}) };
      if (myKey) saveCurrentScopeBucket(myKey);
      emit();
      return res;
    }

    state.readSequence += 1;
    applyExecutionRecord(res.value);
    if (myKey) saveCurrentScopeBucket(myKey);
    emit();
    return res;
  }

  async function read({ sessionId, chatId, executionId } = {}) {
    const bridge = resolveBridge();
    if (!bridge) {
      const err = setError('BRIDGE_UNAVAILABLE');
      emit();
      return { ok: false, error: err };
    }
    const sid = normalizeStr(sessionId ?? state.scope?.sessionId);
    const cid = normalizeStr(chatId ?? state.scope?.chatId);
    const eid = executionId !== undefined
      ? normalizeStr(executionId)
      : (state.selectedExecutionId || state.lastExecutionId);
    if (!sid || !cid) {
      const err = setError('WORKSHOP_TRIAL_INVALID_INPUT', '查询原执行记录缺少会话号或对话号。');
      emit();
      return { ok: false, error: err };
    }

    // Defect 1 fix: browsing an execution record (especially current:false history) invalidates any unused preview ticket
    // so the author can never accidentally launch a previous unused preview from under an old report view.
    state.previewSequence += 1;
    discardCurrentUnusedPreview();

    state.readSequence += 1;
    const myReadSeq = state.readSequence;
    const myScopeSeq = state.scopeSequence;
    const myKey = scopeKeyOf(state.scope);
    const myDraftRevision = state.revisions.expectedRevision;
    const mySourceRevision = state.revisions.expectedSourceRevision;
    const requestedExecId = eid;
    const req = { sessionId: sid, chatId: cid };
    if (eid) req.executionId = eid;

    state.activeReadSeq = myReadSeq;
    state.busy = true;
    emit();

    let raw;
    try {
      raw = await bridge.read(req);
    } catch (error) {
      if (
        myReadSeq !== state.readSequence
        || myScopeSeq !== state.scopeSequence
        || scopeKeyOf(state.scope) !== myKey
        || state.revisions.expectedRevision !== myDraftRevision
        || state.revisions.expectedSourceRevision !== mySourceRevision
      ) {
        if (releaseOwnReadBusy(myReadSeq)) {
          if (myKey) saveCurrentScopeBucket(myKey);
          emit();
        }
        return { ok: false, stale: true };
      }
      // Clear any previously viewed record so a failed read(exB) never leaves exA's body under exB's error.
      clearViewedRecord();
      if (eid) state.selectedExecutionId = eid;
      if (!state.unresolvedExecutionId && eid) state.unresolvedExecutionId = eid;
      releaseOwnReadBusy(myReadSeq);
      state.phase = 'unknown';
      state.uncertain = true;
      const err = setError('WORKSHOP_TRIAL_RECORD_UNAVAILABLE', error?.message || '', eid);
      if (myKey) saveCurrentScopeBucket(myKey);
      emit();
      return { ok: false, error: err };
    }

    if (
      myReadSeq !== state.readSequence
      || myScopeSeq !== state.scopeSequence
      || scopeKeyOf(state.scope) !== myKey
      || state.revisions.expectedRevision !== myDraftRevision
      || state.revisions.expectedSourceRevision !== mySourceRevision
    ) {
      if (releaseOwnReadBusy(myReadSeq)) {
        if (myKey) saveCurrentScopeBucket(myKey);
        emit();
      }
      return { ok: false, stale: true };
    }

    const res = normalizeBridgeResult(raw);
    if (!res.ok) {
      clearViewedRecord();
      releaseOwnReadBusy(myReadSeq);
      const code = res.error.code;
      const errExecId = res.error.executionId || eid;
      if (errExecId) {
        state.selectedExecutionId = errExecId;
      }
      if (UNRESOLVED_ERROR_CODES.has(code)) {
        if (!state.unresolvedExecutionId && errExecId) state.unresolvedExecutionId = errExecId;
        state.phase = 'unknown';
        state.uncertain = true;
      } else {
        state.phase = 'error';
      }
      state.error = { ...res.error, ...(errExecId ? { executionId: errExecId } : {}) };
      if (myKey) saveCurrentScopeBucket(myKey);
      emit();
      return res;
    }

    if (requestedExecId) {
      const returnedExecId = normalizeStr(res.value?.executionId);
      if (!returnedExecId || returnedExecId !== requestedExecId) {
        releaseOwnReadBusy(myReadSeq);
        if (state.viewedRecord?.executionId) {
          state.selectedExecutionId = state.viewedRecord.executionId;
        }
        const cleanId = (v) => String(v ?? '').replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').trim().slice(0, 80);
        const safeReq = cleanId(requestedExecId);
        const safeRet = cleanId(returnedExecId) || '空';
        const safeKept = cleanId(state.viewedRecord?.executionId);
        const err = {
          code: 'WORKSHOP_TRIAL_BAD_RESPONSE',
          message: `查询执行号 ${safeReq} 时返回了不匹配的记录（${safeRet}），已拒绝采信；当前仍保留原报告${safeKept ? `（${safeKept}）` : ''}。`,
          executionId: requestedExecId,
        };
        state.error = err;
        if (myKey) saveCurrentScopeBucket(myKey);
        emit();
        return { ok: false, stale: true, error: err };
      }
    }

    releaseOwnReadBusy(myReadSeq);
    applyExecutionRecord(res.value);
    if (myKey) saveCurrentScopeBucket(myKey);
    emit();
    return res;
  }

  async function discard({ sessionId, executionId } = {}) {
    const sid = normalizeStr(sessionId ?? state.scope?.sessionId);
    const eid = normalizeStr(executionId ?? (!state.previewConsumed ? state.preview?.executionId : ''));
    const bridge = resolveBridge();
    if (!bridge) {
      const err = setError('BRIDGE_UNAVAILABLE');
      emit();
      return { ok: false, error: err };
    }
    if (!sid || !eid) {
      clearPreviewState();
      if (state.phase === 'preview_ready') state.phase = 'idle';
      emit();
      return { ok: true, value: { discarded: false } };
    }

    // Clear unused preview synchronously so run button disables immediately.
    if (state.preview?.executionId === eid && !state.previewConsumed) {
      clearPreviewState();
      if (state.phase === 'preview_ready') state.phase = 'idle';
    }
    state.previewSequence += 1;
    const key = scopeKeyOf(state.scope);
    if (key) saveCurrentScopeBucket(key);
    emit();

    let raw;
    try {
      raw = await bridge.discard({ sessionId: sid, executionId: eid });
    } catch (error) {
      const err = setError(error?.code || 'WORKSHOP_TRIAL_BAD_RESPONSE', error?.message, eid);
      return { ok: false, error: err };
    }
    return normalizeBridgeResult(raw);
  }

  return {
    getSnapshot,
    enterScope,
    syncReviewCopy,
    toggleCopyId,
    leave,
    notifyDraftChanged,
    setFormFields,
    preview,
    requestRun,
    stop,
    read,
    discard
  };
}

function isProvided(v) {
  return v !== undefined && v !== null;
}

function formatTrialValue(v) {
  if (v === null) return 'null';
  if (v === undefined) return '未提供（缺证）';
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}

function renderObjectFieldsLine(obj, preferredKeys, esc) {
  if (!obj || typeof obj !== 'object') return '未提供（缺证）';
  const keys = [];
  const seen = new Set();
  for (const k of preferredKeys) {
    if (Object.prototype.hasOwnProperty.call(obj, k)) {
      keys.push(k);
      seen.add(k);
    }
  }
  for (const k of Object.keys(obj)) {
    if (!seen.has(k)) keys.push(k);
  }
  if (!keys.length) return '无字段';
  return keys.map((k) => `${esc(k)}=${esc(formatTrialValue(obj[k]))}`).join(' · ');
}

export function renderCandidateTrialPanelHTML(snapshot, { esc = defaultEsc, sessionKey = '', hasPendingGroups = true } = {}) {
  const s = snapshot || {};
  const phaseLabel = PHASE_LABELS[s.phase] || s.phase || '未预览';
  const preview = s.preview || null;
  const availableGroups = Array.isArray(s.availableGroups) ? s.availableGroups : [];
  const selectedCopyIdSet = new Set(Array.isArray(s.selectedCopyIds) ? s.selectedCopyIds : []);
  const groups = Array.isArray(preview?.target?.groups) ? preview.target.groups : [];
  const steps = Array.isArray(preview?.target?.steps) ? preview.target.steps : [];
  const plan = preview?.plan && typeof preview.plan === 'object' ? preview.plan : null;
  const rounds = Array.isArray(s.rounds) ? s.rounds : [];
  const executionIds = Array.isArray(s.executionIds) ? s.executionIds : [];
  const selectedExecId = s.selectedExecutionId || s.lastExecutionId || '';
  const remainingPrompts = Number.isInteger(s.issue?.remainingPrompts) ? s.issue.remainingPrompts : null;
  const skAttr = sessionKey ? ` data-session-key="${esc(sessionKey)}"` : '';

  const selectableGroupsHtml = hasPendingGroups && availableGroups.length
    ? `<div class="ws-ct-selectable-groups" style="display:flex;flex-direction:column;gap:4px;">
        <div style="font-size:11.5px;color:var(--text-muted);">选择待试玩修改组（${availableGroups.length > 1 ? '多组请显式勾选，不会自动全选' : '单组'}；已选 ${selectedCopyIdSet.size}/${availableGroups.length}）</div>
        ${availableGroups.map((g) => {
          const id = g?.copyId ?? g?.id ?? g?.groupId ?? '';
          const title = g?.title || '';
          const summary = g?.summary && g.summary !== title ? ` · ${g.summary}` : '';
          const checked = selectedCopyIdSet.has(id);
          return `<label style="display:flex;align-items:flex-start;gap:6px;font-size:12px;padding:4px 8px;border-radius:6px;border:1px solid var(--border-subtle);background:var(--bg-elevated, var(--bg-surface));cursor:pointer;">
            <input type="checkbox" data-ws-ct-field="copyId" data-copy-id="${esc(id)}" value="${esc(id)}"${checked ? ' checked' : ''} />
            <span><strong>${esc(id)}</strong>${title ? `：${esc(title)}` : ''}${esc(summary)}</span>
          </label>`;
        }).join('')}
      </div>`
    : '';

  const groupsHtml = groups.length
    ? `<div class="ws-ct-groups" style="display:flex;flex-direction:column;gap:4px;">
        <div style="font-size:11.5px;color:var(--text-muted);">预览确认组与差额（${groups.length}）</div>
        ${groups.map((g) => {
          const id = g?.copyId ?? g?.id ?? g?.groupId ?? '';
          const title = g?.title || g?.summary || '';
          const delta = g?.delta !== undefined && g?.delta !== null ? ` · 差额 ${typeof g.delta === 'string' ? g.delta : JSON.stringify(g.delta)}` : '';
          return `<div style="font-size:12px;padding:4px 8px;border-radius:6px;background:var(--bg-elevated, var(--bg-surface));border:1px solid var(--border-subtle);">${esc(id)}${title ? `：${esc(title)}` : ''}${esc(delta)}</div>`;
        }).join('')}
      </div>`
    : '';

  const stepsHtml = steps.length
    ? `<div class="ws-ct-steps" style="font-size:11.5px;color:var(--text-muted);">应用次序：${esc(steps.map((st) => (typeof st === 'string' ? st : (st?.copyId || st?.id || st?.label || JSON.stringify(st)))).join(' → '))}</div>`
    : '';

  const planHtml = plan
    ? `<div class="ws-ct-plan" style="font-size:11.5px;color:var(--text-muted);padding:4px 8px;border-radius:6px;border:1px solid var(--border-subtle);overflow-wrap:anywhere;">试玩计划：${esc(formatTrialValue(plan))}</div>`
    : '';

  const totalsObj = s.report?.totals && typeof s.report.totals === 'object' ? s.report.totals : null;
  const totalsHtml = totalsObj
    ? `<div class="ws-ct-totals" style="font-size:11.5px;color:var(--text-muted);padding:4px 8px;border-radius:6px;border:1px solid var(--border-subtle);overflow-wrap:anywhere;">总计：${renderObjectFieldsLine(totalsObj, ['rounds', 'injectedEntries', 'errors', 'leaks'], esc)}</div>`
    : '';

  const showUsageBlock = Boolean(
    rounds.length > 0
    || s.report
    || isProvided(s.usage)
    || isProvided(s.cost)
    || s.phase === 'completed'
    || s.phase === 'stopped'
    || s.phase === 'interrupted'
  );
  const usageSummaryHtml = showUsageBlock
    ? `${totalsHtml}<div class="ws-ct-usage" style="font-size:11.5px;color:var(--text-muted);padding:4px 8px;border-radius:6px;border:1px solid var(--border-subtle);overflow-wrap:anywhere;">
        用量：${esc(isProvided(s.usage) ? formatTrialValue(s.usage) : '未提供（缺证）')} · 代价：${esc(isProvided(s.cost) ? formatTrialValue(s.cost) : '未提供（缺证）')}
      </div>`
    : '';

  const viewedRecord = s.viewedRecord && typeof s.viewedRecord === 'object' && normalizeStr(s.viewedRecord.executionId)
    ? s.viewedRecord
    : null;
  const viewedExecId = viewedRecord ? normalizeStr(viewedRecord.executionId) : '';
  const viewedTarget = viewedRecord?.target && typeof viewedRecord.target === 'object' ? viewedRecord.target : null;
  const viewedGroups = normalizeReviewGroups(viewedTarget);
  const viewedRevision = viewedTarget && isProvided(viewedTarget.revision) ? viewedTarget.revision : null;
  const viewedSourceRevision = viewedTarget && typeof viewedTarget.sourceRevision === 'string' && viewedTarget.sourceRevision.trim()
    ? viewedTarget.sourceRevision.trim()
    : null;
  const viewedPlan = viewedRecord?.plan && typeof viewedRecord.plan === 'object' ? viewedRecord.plan : null;
  const selectedIdsSorted = normalizeSelectedCopyIdList(s.selectedCopyIds).sort();
  const viewedIdsSorted = viewedGroups.map((g) => g.copyId).sort();
  const formGroupsMismatch = Boolean(
    hasPendingGroups
    && viewedRecord
    && viewedGroups.length > 0
    && JSON.stringify(selectedIdsSorted) !== JSON.stringify(viewedIdsSorted)
  );

  const viewedRevConflict = Boolean(
    viewedRecord
    && (
      (s.revisions?.expectedRevision !== null && s.revisions?.expectedRevision !== undefined && viewedRevision !== null && viewedRevision !== s.revisions.expectedRevision)
      || (typeof s.revisions?.expectedSourceRevision === 'string' && s.revisions.expectedSourceRevision.trim() && viewedSourceRevision !== null && viewedSourceRevision !== s.revisions.expectedSourceRevision.trim())
    )
  );
  const viewedGroupsMissing = Boolean(
    s.reviewCopyKnown === true
    && viewedGroups.length > 0
    && (() => {
      const availSet = new Set(availableGroups.map((g) => g.copyId));
      return viewedGroups.some((g) => !availSet.has(g.copyId));
    })()
  );
  const viewedIsStaleBeforeReread = Boolean(viewedRecord && viewedRecord.current !== false && (viewedRecord.staleBeforeReread === true || viewedRevConflict || viewedGroupsMissing));
  const viewedIsEffectivelyCurrent = Boolean(viewedRecord && viewedRecord.current === true && !viewedIsStaleBeforeReread);

  const reportIdentityHtml = viewedRecord
    ? `<div class="ws-ct-report-identity" style="font-size:11.5px;padding:6px 8px;border-radius:6px;border:1px solid var(--border-subtle);background:var(--bg-elevated, var(--bg-surface));display:flex;flex-direction:column;gap:3px;overflow-wrap:anywhere;">
        <div><strong>本份报告身份</strong> · 执行号：${esc(viewedExecId)}</div>
        <div><strong>试玩修改组：</strong>${viewedGroups.length ? viewedGroups.map((g) => `${esc(g.copyId)}${(g.title || g.summary) ? `：${esc(g.title || g.summary)}` : ''}`).join('、') : '未提供（缺证）'}</div>
        <div><strong>稿件修订：</strong>${viewedRevision !== null ? esc(viewedRevision) : '未提供（缺证）'} · <strong>底本：</strong>${viewedSourceRevision !== null ? esc(viewedSourceRevision) : '未提供（缺证）'}</div>
        <div><strong>试玩输入计划：</strong>${viewedPlan ? esc(formatTrialValue(viewedPlan)) : '未提供（缺证）'}</div>
        ${viewedIsEffectivelyCurrent
          ? `<div class="ws-ct-current-note">相对原修订与本报告所选修改组仍有效（不代表与当前表单勾选项相同）${formGroupsMismatch ? ' · <strong>与当前表单勾选修改组不同</strong>' : ''}</div>`
          : viewedIsStaleBeforeReread
            ? `<div class="ws-ct-stale-note">工作稿或所选修改组已变化；重读确认前暂不作为现稿依据，原报告仍可查阅。</div>`
            : viewedRecord.current === false
              ? `<div class="ws-ct-historical-note">原报告仍可查阅，但已不对应现稿或当前所选修改组。</div>`
              : ''}
      </div>`
    : '';

  const unresolvedExecId = normalizeStr(s.unresolvedExecutionId);
  const showSelector = executionIds.length > 0
    || Boolean(unresolvedExecId)
    || Boolean(selectedExecId && !executionIds.includes(selectedExecId));
  const selectorOptions = [];
  if (unresolvedExecId && !executionIds.includes(unresolvedExecId)) {
    selectorOptions.push(`<option value="${esc(unresolvedExecId)}" data-unregistered="true"${unresolvedExecId === selectedExecId ? ' selected' : ''}>待核实原号（未登记历史）：${esc(unresolvedExecId)}</option>`);
  }
  if (selectedExecId && selectedExecId !== unresolvedExecId && !executionIds.includes(selectedExecId)) {
    selectorOptions.push(`<option value="${esc(selectedExecId)}" data-unregistered="true" selected>未登记原号：${esc(selectedExecId)}</option>`);
  }
  for (const id of executionIds) {
    selectorOptions.push(`<option value="${esc(id)}"${id === selectedExecId ? ' selected' : ''}>${esc(id)}${id === unresolvedExecId ? '（待核实原号）' : ''}</option>`);
  }
  const historySelectorHtml = showSelector
    ? `<label style="font-size:11.5px;color:var(--text-muted);display:flex;align-items:center;gap:6px;flex-wrap:wrap;">历史执行记录
        <select data-ws-ct-field="selectedExecutionId" style="padding:2px 6px;border-radius:6px;border:1px solid var(--border-subtle);background:var(--bg-surface);color:var(--text-primary);">
          ${selectorOptions.join('')}
        </select>
      </label>`
    : '';

  const unresolvedLockHtml = unresolvedExecId
    ? `<div class="ws-ct-unresolved-lock" role="alert" style="font-size:12px;padding:6px 8px;border-radius:6px;border:1px solid var(--accent);background:var(--bg-surface);">
        未决原号锁：<strong>${esc(unresolvedExecId)}</strong>。查别号或预览不会解锁，请选定该原号查询核实。${viewedExecId && viewedExecId !== unresolvedExecId ? `（当前仅在浏览历史 ${esc(viewedExecId)}）` : ''}
      </div>`
    : '';

  const roundsHtml = rounds.length
    ? `<div class="ws-ct-rounds" style="display:flex;flex-direction:column;gap:6px;">
        <div style="font-size:11.5px;color:var(--text-muted);">已核实楼层（${rounds.length}）</div>
        ${rounds.map((r, idx) => {
          const roundNo = r?.round ?? (idx + 1);
          const reqId = r?.requestId ? ` · 请求 ${r.requestId}` : '';
          const turnId = r?.turnId ? ` · 楼 ${r.turnId}` : '';
          const summary = r?.summary || r?.status || '';
          const replyText = typeof r?.reply === 'string' ? r.reply : null;

          const hasChanged = Boolean(r?.variables && Object.prototype.hasOwnProperty.call(r.variables, 'changed') && isProvided(r.variables.changed));
          let changedText = '未提供（缺证）';
          if (hasChanged) {
            const ch = r.variables.changed;
            if (ch === false || (Array.isArray(ch) && ch.length === 0) || (typeof ch === 'object' && !Array.isArray(ch) && Object.keys(ch).length === 0)) {
              changedText = '无变化';
            } else {
              changedText = formatTrialValue(ch);
            }
          }

          let hudHtml = '未提供（缺证）';
          if (Array.isArray(r?.variables?.hud)) {
            hudHtml = r.variables.hud.length
              ? r.variables.hud.map((h) => {
                const hk = isProvided(h?.key) ? esc(h.key) : '未提供';
                const hb = isProvided(h?.before) ? esc(formatTrialValue(h.before)) : '未提供';
                const ha = isProvided(h?.after) ? esc(formatTrialValue(h.after)) : '未提供';
                return `<div>${hk}: ${hb} → ${ha}</div>`;
              }).join('')
              : '无条目';
          }

          let hudDiffText = '未提供（缺证）';
          if (Array.isArray(r?.display?.hudDifferences)) {
            hudDiffText = r.display.hudDifferences.length
              ? formatTrialValue(r.display.hudDifferences)
              : '无差异';
          }

          const injectionHtml = r?.injection && typeof r.injection === 'object'
            ? renderObjectFieldsLine(r.injection, ['method', 'injectedCount', 'injectedIds', 'retainedIds', 'exact', 'writerRequests'], esc)
            : '未提供（缺证）';

          const topWriterReqs = r?.writerRequests !== undefined ? r.writerRequests : r?.injection?.writerRequests;
          const topSettlementRules = r?.settlementRules !== undefined ? r.settlementRules : r?.settlement?.settlementRules;
          const topSettlementReqs = r?.settlementRequests !== undefined ? r.settlementRequests : r?.settlement?.settlementRequests;

          const writerReqHtml = isProvided(topWriterReqs)
            ? `${Array.isArray(topWriterReqs) ? `（${topWriterReqs.length} 条）` : ''}${esc(formatTrialValue(topWriterReqs))}`
            : '未提供（缺证）';
          const settlementRulesHtml = isProvided(topSettlementRules)
            ? `${Array.isArray(topSettlementRules) ? `（${topSettlementRules.length} 条）` : ''}${esc(formatTrialValue(topSettlementRules))}`
            : '未提供（缺证）';
          const settlementReqHtml = isProvided(topSettlementReqs)
            ? `${Array.isArray(topSettlementReqs) ? `（${topSettlementReqs.length} 条）` : ''}${esc(formatTrialValue(topSettlementReqs))}`
            : '未提供（缺证）';

          let settlementHtml;
          if (r?.settlement && typeof r.settlement === 'object') {
            settlementHtml = renderObjectFieldsLine(r.settlement, ['status', 'code', 'stateCommitted', 'partial', 'settlementCalls', 'settlementRules', 'settlementRequests'], esc);
          } else if (isProvided(topSettlementRules) || isProvided(topSettlementReqs)) {
            settlementHtml = '未上报结算异常（请按实收规则/请求核对，不自动判成功）';
          } else {
            settlementHtml = '未提供（缺证）';
          }

          const roundUsageHtml = (isProvided(r?.usage) || isProvided(r?.cost))
            ? `<div style="font-size:11px;color:var(--text-muted);">本楼用量：${esc(isProvided(r?.usage) ? formatTrialValue(r.usage) : '未提供（缺证）')} · 代价：${esc(isProvided(r?.cost) ? formatTrialValue(r.cost) : '未提供（缺证）')}</div>`
            : '';

          let writerAdoptionText = '';
          if (viewedExecId) {
            if (r?.injection?.method === 'no-writer') {
              writerAdoptionText = '未调用主笔（no-writer），无采稿帧';
            } else if (!r?.writerAdoption || typeof r.writerAdoption !== 'object') {
              writerAdoptionText = '未提供（旧报告或未点名核条，不倒推）';
            } else if (r.writerAdoption.kind === 'final' || r.writerAdoption.kind === 'tool-fallback') {
              const targetReqId = normalizeStr(r.writerAdoption.requestId);
              const writerRows = Array.isArray(r?.writerRequests)
                ? r.writerRequests
                : (Array.isArray(r?.injection?.writerRequests) ? r.injection.writerRequests : []);
              const matches = targetReqId
                ? writerRows.filter((row) => row && typeof row === 'object' && row.requestId === targetReqId && row.phase === 'writer')
                : [];
              if (matches.length === 1) {
                const matched = matches[0];
                const kindLabel = r.writerAdoption.kind === 'final' ? '正常末答（final）' : '空停沿用工具轮原稿（tool-fallback）';
                const entriesText = isProvided(matched.entries) ? formatTrialValue(matched.entries) : '未提供（缺证）';
                writerAdoptionText = `${kindLabel} · 请求 ${matched.requestId} · 条目 ${entriesText}`;
              } else {
                writerAdoptionText = '未证实（采稿帧匹配不唯一或缺失，不判已收到或没收到）';
              }
            } else {
              writerAdoptionText = '未证实（unknown：不能归到单一主笔帧，不判已收到或没收到）';
            }
          }
          const writerAdoptionHtml = viewedExecId
            ? `<div class="ws-ct-writer-adoption" style="font-size:11.5px;"><strong>采稿帧核对：</strong>${esc(writerAdoptionText)}</div>`
            : '';

          return `<div class="ws-ct-round" style="font-size:12px;padding:6px 8px;border-radius:6px;border:1px solid var(--border-subtle);display:flex;flex-direction:column;gap:4px;overflow-wrap:anywhere;">
            <div><strong>第 ${esc(roundNo)} 句</strong>${esc(reqId)}${esc(turnId)}${summary ? ` · ${esc(summary)}` : ''}</div>
            <div style="font-size:11.5px;"><strong>原答：</strong>${replyText !== null ? esc(replyText) : '未提供（缺证）'}</div>
            <div style="font-size:11.5px;"><strong>变量变更：</strong>${esc(changedText)}</div>
            <div style="font-size:11.5px;"><strong>HUD 对比：</strong>${hudHtml}</div>
            <div style="font-size:11.5px;"><strong>显示 HUD 差异：</strong>${esc(hudDiffText)}</div>
            <div style="font-size:11.5px;"><strong>注入核对：</strong>${injectionHtml}</div>
            ${writerAdoptionHtml}
            <div style="font-size:11.5px;"><strong>主笔请求：</strong>${writerReqHtml}</div>
            <div style="font-size:11.5px;"><strong>结算规则：</strong>${settlementRulesHtml}</div>
            <div style="font-size:11.5px;"><strong>结算请求：</strong>${settlementReqHtml}</div>
            <div style="font-size:11.5px;"><strong>结算明细：</strong>${settlementHtml}</div>
            ${roundUsageHtml}
          </div>`;
        }).join('')}
      </div>`
    : '';

  const stoppedHtml = s.phase === 'stopped' && s.stopped
    ? `<div class="ws-ct-stopped" role="status" style="font-size:12px;padding:6px 8px;border-radius:6px;border:1px solid var(--border-subtle);background:var(--bg-surface);">
        <strong>已停止${s.stopped.reason ? `：${esc(s.stopped.reason)}` : ''}</strong>
        ${Number.isInteger(s.stopped.remainingPrompts) ? ` · 未派发剩余句数：${esc(s.stopped.remainingPrompts)}` : ''}
      </div>`
    : '';

  const activeBannerHtml = s.activeExecutionId && selectedExecId && s.activeExecutionId !== selectedExecId
    ? `<div class="ws-ct-active-other" role="status" style="font-size:12px;padding:6px 8px;border-radius:6px;border:1px solid var(--accent);background:var(--bg-surface);">
        后台仍有运行中的试玩：<strong>${esc(s.activeExecutionId)}</strong>（当前正在查看历史记录 ${esc(selectedExecId)}）。点击「停止试玩」将停止 ${esc(s.activeExecutionId)}。
      </div>`
    : '';

  const interruptedHtml = s.phase === 'interrupted'
    ? `<div class="ws-ct-interrupted" role="status" style="font-size:12px;padding:6px 8px;border-radius:6px;border:1px solid var(--accent);background:var(--bg-surface);">
        <strong>${esc(s.issue?.code || 'WORKSHOP_TRIAL_INTERRUPTED')}</strong>
        ${remainingPrompts !== null ? ` · 未派发剩余句数：${esc(remainingPrompts)}` : ''}
        <div>原执行号不能续发；如需再试，请重新预览并独立确认新局。</div>
      </div>`
    : '';

  const pendingHtml = s.pending
    ? `<div class="ws-ct-pending" role="alert" style="font-size:12px;padding:6px 8px;border-radius:6px;border:1px solid var(--accent);background:var(--bg-surface);">
        结果待核实（未决）：${s.pending.requestId ? `请求 ${esc(s.pending.requestId)}` : ''}${s.pending.round !== undefined ? ` · 第 ${esc(s.pending.round)} 句` : ''}。请仅点「查询原号结果」，切勿重发。
      </div>`
    : '';

  const historicalHtml = s.current === false
    ? `<div class="ws-ct-historical" style="font-size:11.5px;color:var(--text-muted);">当前查看的是历史执行记录（不再对应当前选择，不可续发）。</div>`
    : '';

  const unavailableHtml = !s.bridgeAvailable
    ? `<div class="ws-ct-unavailable" role="status" style="font-size:12px;padding:6px 8px;border-radius:6px;border:1px solid var(--border-subtle);background:var(--bg-surface);">${esc(CANDIDATE_TRIAL_ERROR_LABELS.BRIDGE_UNAVAILABLE)}</div>`
    : '';

  const errorHtml = s.error
    ? `<div class="ws-ct-error" role="alert" data-error-code="${esc(s.error.code)}" style="font-size:12px;padding:6px 8px;border-radius:6px;border:1px solid var(--accent);background:var(--bg-surface);">${esc(s.error.message)}${s.error.code ? `（${esc(s.error.code)}）` : ''}</div>`
    : '';

  const badgeExecId = s.activeExecutionId
    || (s.phase === 'preview_ready' && preview?.executionId ? preview.executionId : '')
    || viewedExecId
    || s.lastExecutionId
    || preview?.executionId
    || '';
  const execBadge = badgeExecId
    ? `<span class="ws-ct-exec-badge" style="font-size:11px;color:var(--text-muted);">执行号：${esc(badgeExecId)}</span>`
    : '';

  const formHtml = hasPendingGroups
    ? `<div style="display:flex;flex-direction:column;gap:6px;">
      <label style="font-size:11.5px;color:var(--text-muted);">测试输入（每行一句）
        <textarea data-ws-ct-field="prompts" rows="3" style="width:100%;margin-top:4px;padding:6px 8px;border-radius:6px;border:1px solid var(--border-subtle);background:var(--bg-surface);color:var(--text-primary);">${esc(s.promptsText || '')}</textarea>
      </label>
      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;font-size:11.5px;color:var(--text-muted);">
        <label>开场序号 <input type="number" min="0" step="1" data-ws-ct-field="openingIndex" value="${esc(s.openingIndex ?? 0)}" style="width:64px;padding:2px 6px;border-radius:6px;border:1px solid var(--border-subtle);background:var(--bg-surface);color:var(--text-primary);" /></label>
        <label>核对 HUD 键 <input type="text" data-ws-ct-field="watchHud" placeholder="逗号分隔数值项键名（可留空）" value="${esc(s.watchHudText || '')}" style="width:180px;padding:2px 6px;border-radius:6px;border:1px solid var(--border-subtle);background:var(--bg-surface);color:var(--text-primary);" /></label>
        <label>点名条目 <input type="text" data-ws-ct-field="watchEntries" placeholder="逗号分隔条目 ID" value="${esc(s.watchEntriesText || '')}" style="width:160px;padding:2px 6px;border-radius:6px;border:1px solid var(--border-subtle);background:var(--bg-surface);color:var(--text-primary);" /></label>
      </div>
    </div>`
    : `<div class="ws-ct-history-mode" style="font-size:11.5px;color:var(--text-muted);">当前没有待审选组；仍可在此按原执行号查询本对话历史候选试玩记录或停止运行中的任务。</div>`;

  return `<section class="ws-candidate-trial-panel" data-ws-ct-phase="${esc(s.phase || 'idle')}" data-ws-ct-mode="${hasPendingGroups ? 'review' : 'history'}"${skAttr} style="display:flex;flex-direction:column;gap:8px;padding:10px;border-radius:10px;background:var(--bg-surface);border:1px solid var(--border-subtle);">
    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
      <div style="display:flex;align-items:center;gap:6px;">
        <span class="pill-badge" style="font-size:11px;">未批准候选试玩</span>
        <span style="font-size:12px;font-weight:600;">${esc(phaseLabel)}</span>
      </div>
      ${execBadge}
    </div>
    ${activeBannerHtml}
    ${unresolvedLockHtml}
    ${unavailableHtml}
    ${historicalHtml}
    ${preview && preview.available === false ? `<div style="font-size:12px;color:var(--text-muted);">仅完成技术复检，当前不可启动候选试玩${preview.code ? `（${esc(preview.code)}）` : ''}。</div>` : ''}
    ${selectableGroupsHtml}
    ${groupsHtml}
    ${stepsHtml}
    ${planHtml}
    ${reportIdentityHtml}
    ${usageSummaryHtml}
    ${historySelectorHtml}
    ${formHtml}
    <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
      ${hasPendingGroups ? `<button type="button" class="btn-secondary" data-action="ws-ct-preview"${skAttr} ${!s.bridgeAvailable || s.busy ? 'disabled' : ''}>生成预览</button>
      <button type="button" class="btn-primary" data-action="ws-ct-run"${skAttr} ${s.canRequestRun ? '' : 'disabled'}>确认并试玩</button>` : ''}
      <button type="button" class="btn-secondary" data-action="ws-ct-stop"${skAttr}${s.activeExecutionId ? ` data-execution-id="${esc(s.activeExecutionId)}"` : ''} ${s.canStop ? '' : 'disabled'}>停止试玩</button>
      <button type="button" class="btn-secondary" data-action="ws-ct-read"${skAttr} ${s.canRead ? '' : 'disabled'}>查询原号结果</button>
      ${hasPendingGroups ? `<button type="button" class="btn-ghost" data-action="ws-ct-discard"${skAttr} ${s.canDiscard ? '' : 'disabled'}>丢弃预览</button>` : ''}
    </div>
    ${stoppedHtml}
    ${interruptedHtml}
    ${pendingHtml}
    ${roundsHtml}
    ${errorHtml}
  </section>`;
}

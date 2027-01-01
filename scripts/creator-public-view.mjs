/**
 * C51 creator public projection: pure, no I/O, no session access.
 *
 * The goal is not to "sanitize by keyword". It is a field whitelist:
 * author-visible text/binding/version/status are copied exactly; internal
 * diagnostics (rawReply, cause, stack, absolute paths, recordPath) never enter.
 */
export const CREATOR_PUBLIC_VIEW_CONTRACT = 'c51-creator-public-view@1';

const STATUS = new Set(['idle', 'model_pending', 'proposal_ready', 'saving', 'commit_unknown', 'closing', 'closed', 'committed', 'already_committed']);
const STAGES = new Set(['getState', 'propose', 'revise', 'reject', 'confirm', 'reconcile', 'close', 'network', 'http', 'panel', 'proposal', 'save', 'preflight', 'project_commit', 'unknown']);
const COMMIT_STATUS = new Set(['unknown', 'not_committed', 'committed']);
const ACTIONS = new Set(['read_state', 'reconcile', 'close_and_reopen', 'stop']);

const ERROR_MAP = Object.freeze({
  PROPOSAL_STALE: { message: '提案已过期；请重新读取状态，再决定是否修订或确认。', action: 'read_state' },
  BASE_STALE: { message: '候选基础已变化；请重新读取状态，不要沿用旧绑定。', action: 'read_state' },
  BINDING_INVALID: { message: '绑定信息不完整或无效；请重新读取状态。', action: 'read_state' },
  TEXT_INVALID: { message: '作者文本不满足要求；请修改后重试。', action: 'read_state' },
  SESSION_MISMATCH: { message: '该绑定属于其他会话；请重新读取当前会话。', action: 'read_state' },
  PROJECT_MISMATCH: { message: '该绑定属于其他项目；请重新读取当前项目。', action: 'read_state' },
  SESSION_CLOSED: { message: '会话已关闭；请正常重开会话后再操作。', action: 'close_and_reopen' },
  COMMIT_UNKNOWN: { message: '提交结果未知；请只读核对，不要自动重试。', action: 'reconcile', unknown: true, commitStatus: 'unknown' },
  SAVE_FAILED: { message: '候选保存未完成；请先读取状态核对，确认前不要自动重试。', action: 'reconcile' },
  RECOVERY_CONFLICT: { message: '恢复记录与当前项目不一致；请停止写入并保留现场。', action: 'stop', unknown: true },
  RECOVERY_UNRESOLVED: { message: '未知写入尚不能安全核对；请保留 owner 与现场。', action: 'stop', unknown: true },
  CHECKPOINT_STALE: { message: '检查点已过期；请重新读取当前项目。', action: 'read_state' },
  PROJECT_BUSY: { message: '项目已有其他所有者；请正常关闭后再试。', action: 'stop' },
  OWNER_MISMATCH: { message: '项目所有权已变化；请停止写入并重新打开。', action: 'stop', unknown: true },
  COMMIT_POSTCHECK_FAILED: { message: '提交后校验未完成；请只读核对，不要自动重试。', action: 'reconcile', unknown: true },
  NETWORK_UNKNOWN: { message: '网络结果未知；请只读核对，不要自动重发。', action: 'reconcile', unknown: true, commitStatus: 'unknown' },
  UNKNOWN_ERROR: { message: '操作结果无法确认；请只读核对，不要自动重试。', action: 'reconcile', unknown: true, commitStatus: 'unknown' }
});

function safeStage(stage) { return STAGES.has(stage) ? stage : 'unknown'; }
function safeStatus(status) { return STATUS.has(status) ? status : 'unknown'; }
function safeCommitStatus(value) { return COMMIT_STATUS.has(value) ? value : null; }
function safeString(value) { return typeof value === 'string' ? value : null; }
function safeInt(value) { return Number.isSafeInteger(value) && value >= 0 ? value : null; }

export function projectFailure(error) {
  const rawCode = typeof error?.code === 'string' ? error.code : null;
  const known = rawCode !== null && Object.hasOwn(ERROR_MAP, rawCode);
  const spec = known ? ERROR_MAP[rawCode] : ERROR_MAP.UNKNOWN_ERROR;
  const requestedCommit = safeCommitStatus(error?.commitStatus);
  const commitStatus = spec.commitStatus ?? requestedCommit;
  const unknown = spec.unknown === true || (commitStatus === 'unknown');
  return {
    contract: CREATOR_PUBLIC_VIEW_CONTRACT,
    ok: false,
    code: known ? rawCode : 'UNKNOWN_ERROR',
    message: spec.message,
    stage: safeStage(error?.stage),
    action: ACTIONS.has(spec.action) ? spec.action : 'reconcile',
    retryable: false,
    autoRetry: false,
    unknown,
    ...(commitStatus ? { commitStatus } : {}),
    ...(known ? {} : { internalCode: 'redacted' })
  };
}

function safeBinding(binding) {
  if (!binding || typeof binding !== 'object' || Array.isArray(binding)) return null;
  const out = {};
  for (const key of ['projectId', 'sessionId', 'requestId', 'proposalId']) if (typeof binding[key] === 'string') out[key] = binding[key];
  if (Number.isSafeInteger(binding.baseVersion) && binding.baseVersion >= 0) out.baseVersion = binding.baseVersion;
  for (const key of ['baseCandidateSha256', 'digest']) if (typeof binding[key] === 'string') out[key] = binding[key];
  return Object.keys(out).length ? out : null;
}

function safeCandidate(candidate) {
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) return null;
  const out = {};
  if (Number.isSafeInteger(candidate.bytes) && candidate.bytes >= 0) out.bytes = candidate.bytes;
  if (typeof candidate.sha256 === 'string') out.sha256 = candidate.sha256;
  return Object.keys(out).length ? out : null;
}

function safeDifferences(value) {
  if (!Array.isArray(value)) return [];
  return value.map((item) => {
    if (!item || typeof item !== 'object') return null;
    const out = {};
    for (const key of ['personId', 'field', 'before', 'after']) if (typeof item[key] === 'string') out[key] = item[key];
    return Object.keys(out).length ? out : null;
  }).filter(Boolean);
}

function safeProposal(proposal) {
  if (!proposal || typeof proposal !== 'object' || Array.isArray(proposal)) return null;
  const out = {
    binding: safeBinding(proposal.binding),
    personId: proposal.personId === 'a' ? 'a' : null,
    motive: safeString(proposal.motive),
    before: safeString(proposal.before),
    after: safeString(proposal.after),
    changed: proposal.changed === true,
    differences: safeDifferences(proposal.differences),
    applied: proposal.applied === true,
    runtimeVerified: proposal.runtimeVerified === true
  };
  return out.motive === null ? null : out;
}

function safeCheckpoint(value) {
  if (!value || typeof value !== 'object') return null;
  const out = {};
  if (typeof value.projectId === 'string') out.projectId = value.projectId;
  if (Number.isSafeInteger(value.sequence) && value.sequence >= 0) out.sequence = value.sequence;
  for (const key of ['headSha256', 'candidateSha256']) if (typeof value[key] === 'string') out[key] = value[key];
  if (Number.isSafeInteger(value.version) && value.version >= 0) out.version = value.version;
  return Object.keys(out).length ? out : null;
}

function safeExplicit(items) {
  if (!Array.isArray(items)) return [];
  return items.map((item) => {
    if (!item || typeof item !== 'object') return null;
    const out = { text: safeString(item.text) };
    for (const key of ['requestId', 'sessionId']) if (typeof item[key] === 'string') out[key] = item[key];
    return out.text === null ? null : out;
  }).filter(Boolean);
}

function safeSuggestions(items) {
  if (!Array.isArray(items)) return [];
  return items.map((item) => {
    if (!item || typeof item !== 'object') return null;
    const out = { binding: safeBinding(item.binding), motive: safeString(item.motive), origin: safeString(item.origin), status: safeString(item.status) };
    return out.motive === null ? null : out;
  }).filter(Boolean);
}

function safeRejected(items) {
  if (!Array.isArray(items)) return [];
  return items.map((item) => {
    if (!item || typeof item !== 'object') return null;
    const out = { motive: safeString(item.motive), reason: safeString(item.reason) };
    return out.motive === null ? null : out;
  }).filter(Boolean);
}

function safeConfirmed(items) {
  if (!Array.isArray(items)) return [];
  return items.map((item) => {
    if (!item || typeof item !== 'object') return null;
    const out = {
      authorInput: safeString(item.authorInput), motive: safeString(item.motive),
      version: safeInt(item.version), binding: safeBinding(item.binding), candidate: safeCandidate(item.candidate)
    };
    return out.motive === null ? null : out;
  }).filter(Boolean);
}

export function projectState(state) {
  if (!state || typeof state !== 'object') return projectFailure({ code: 'STATE_INVALID', stage: 'getState' });
  const records = state.authorRecords && typeof state.authorRecords === 'object' ? state.authorRecords : {};
  const lastFailure = state.lastFailure ? projectFailure(state.lastFailure) : null;
  const uncertainty = state.uncertainty && typeof state.uncertainty === 'object'
    ? { unknown: true, ...(Number.isSafeInteger(state.uncertainty.sequence) ? { sequence: state.uncertainty.sequence } : {}) }
    : null;
  const status = safeStatus(state.status);
  if (status === 'unknown') {
    return {
      contract: CREATOR_PUBLIC_VIEW_CONTRACT,
      ok: false,
      code: 'STATE_UNKNOWN',
      message: '当前会话状态无法确认；请只读核对，不要写入。',
      stage: 'getState',
      action: 'read_state',
      retryable: false,
      autoRetry: false,
      unknown: true,
      status: 'unknown'
    };
  }
  return {
    contract: CREATOR_PUBLIC_VIEW_CONTRACT,
    ok: true,
    status,
    projectId: safeString(state.projectId),
    sessionId: safeString(state.sessionId),
    version: safeInt(state.version),
    checkpoint: safeCheckpoint(state.checkpoint),
    candidate: safeCandidate(state.candidate),
    proposal: safeProposal(state.proposal),
    authorRecords: {
      explicit: safeExplicit(records.explicit),
      suggestions: safeSuggestions(records.suggestions),
      rejected: safeRejected(records.rejected),
      confirmed: safeConfirmed(records.confirmed)
    },
    lastFailure,
    uncertainty,
    applied: false,
    runtimeVerified: false,
    ...(typeof state.agentDefinitionSha256 === 'string' ? { agentDefinitionSha256: state.agentDefinitionSha256 } : {})
  };
}

export function projectProject(value) {
  if (!value || typeof value !== 'object') return projectFailure({ code: 'STATE_INVALID', stage: 'reconcile' });
  const records = value.authorRecords && typeof value.authorRecords === 'object' ? value.authorRecords : {};
  return {
    contract: CREATOR_PUBLIC_VIEW_CONTRACT,
    ok: true,
    projectId: safeString(value.projectId),
    version: safeInt(value.version),
    checkpoint: safeCheckpoint(value.checkpoint),
    candidate: safeCandidate(value.candidate),
    authorRecords: {
      explicit: safeExplicit(records.explicit),
      suggestions: safeSuggestions(records.suggestions),
      rejected: safeRejected(records.rejected),
      confirmed: safeConfirmed(records.confirmed)
    },
    applied: false,
    runtimeVerified: false,
    ...(typeof value.agentDefinitionSha256 === 'string' ? { agentDefinitionSha256: value.agentDefinitionSha256 } : {})
  };
}

function safeReconcile(value) {
  if (!value || typeof value !== 'object') return projectFailure({ code: 'UNKNOWN_ERROR', stage: 'reconcile' });
  const status = ['committed', 'not_committed', 'no_uncertainty'].includes(value.status) ? value.status : 'unknown';
  if (status === 'unknown') return projectFailure({ code: 'UNKNOWN_ERROR', stage: 'reconcile' });
  return {
    contract: CREATOR_PUBLIC_VIEW_CONTRACT,
    ok: true,
    status,
    ...(value.project ? { project: projectProject(value.project) } : {})
  };
}

export function projectCreatorSuccess(method, value) {
  const safeMethod = ['getState', 'propose', 'revise', 'reject', 'confirm', 'reconcile'].includes(method) ? method : 'unknown';
  if (safeMethod === 'getState' || safeMethod === 'reject' || safeMethod === 'confirm') {
    const projected = projectState(value);
    if (projected.ok === false) return projected;
    return { contract: CREATOR_PUBLIC_VIEW_CONTRACT, ok: true, method: safeMethod, result: projected };
  }
  if (safeMethod === 'propose' || safeMethod === 'revise') {
    const projected = safeProposal(value);
    if (projected === null) return projectFailure({ code: 'UNKNOWN_ERROR', stage: safeMethod });
    return { contract: CREATOR_PUBLIC_VIEW_CONTRACT, ok: true, method: safeMethod, result: projected };
  }
  if (safeMethod === 'reconcile') {
    const projected = safeReconcile(value);
    if (projected.ok === false) return projected;
    return { contract: CREATOR_PUBLIC_VIEW_CONTRACT, ok: true, method: 'reconcile', result: projected };
  }
  return projectFailure({ code: 'UNKNOWN_ERROR', stage: 'unknown' });
}

export function projectCreatorOutcome(method, outcome) {
  if (!outcome || typeof outcome !== 'object') return projectFailure({ code: 'UNKNOWN_ERROR', stage: method });
  if (outcome.ok === false) return projectFailure(outcome.error ?? outcome);
  return projectCreatorSuccess(method, outcome.result ?? outcome.value ?? outcome);
}

export const CREATOR_PUBLIC_ACTIONS = Object.freeze([...ACTIONS]);

import { createCurrentCardAuthorActions } from './current-card-author-actions.mjs';
import { createAuthorDialogueActions } from './author-dialogue-actions.mjs';

const CW_HASH_RE = /^[a-f0-9]{64}$/;
const CW_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const CW_CHECKPOINT_KEYS = Object.freeze(['projectId', 'sequence', 'headSha256', 'version', 'candidateSha256']);
const CW_BINDING_KEYS = Object.freeze([
  'projectId', 'sessionId', 'requestId', 'proposalId', 'baseVersion',
  'baseCandidateSha256', 'profileSha256', 'sourceArchiveDigest', 'changesDigest', 'digest',
]);

export const DSH_BLANK_FIELDS = Object.freeze([
  Object.freeze({ fieldId: 'name', label: '作品 / 角色名称', hint: '新作品与主角名称' }),
  Object.freeze({ fieldId: 'player', label: '玩家身份（创作上下文）', hint: '用于建卡校验与作者上下文，原 V3 卡不另存独立字段，请将玩家角色融入场景与开场' }),
  Object.freeze({ fieldId: 'description', label: '人物描述', hint: '外貌、背景与核心设定' }),
  Object.freeze({ fieldId: 'personality', label: '性格特征', hint: '说话方式、情绪习惯与底线' }),
  Object.freeze({ fieldId: 'scenario', label: '场景设定', hint: '当前时间地点、关系与玩家处境' }),
  Object.freeze({ fieldId: 'first_mes', label: '开场正文', hint: '新会话首条开场，确认并应用后可在试玩新版中查看' }),
]);

const cwIsObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

const cwFail = (code, message, extra = {}) => Object.freeze({
  ok: false,
  error: Object.freeze({ code, message, retryable: false, autoRetry: false, ...extra }),
});

const cwNonEmptyText = value => typeof value === 'string' && value.length > 0;

export function parseExactCheckpoint(value) {
  if (!cwIsObject(value)) throw Object.assign(new TypeError('checkpoint must be an object'), { code: 'CREATOR_CHECKPOINT_INVALID' });
  const keys = Object.keys(value);
  if (keys.length !== CW_CHECKPOINT_KEYS.length || !CW_CHECKPOINT_KEYS.every(key => Object.hasOwn(value, key))) {
    throw Object.assign(new TypeError('checkpoint must have exact five fields'), { code: 'CREATOR_CHECKPOINT_INVALID' });
  }
  if (!cwNonEmptyText(value.projectId)
    || !Number.isSafeInteger(value.sequence) || value.sequence < 0
    || !Number.isSafeInteger(value.version) || value.version < 0
    || typeof value.headSha256 !== 'string' || !CW_HASH_RE.test(value.headSha256)
    || typeof value.candidateSha256 !== 'string' || !CW_HASH_RE.test(value.candidateSha256)) {
    throw Object.assign(new TypeError('checkpoint field value invalid'), { code: 'CREATOR_CHECKPOINT_INVALID' });
  }
  return Object.freeze({
    projectId: value.projectId,
    sequence: value.sequence,
    headSha256: value.headSha256,
    version: value.version,
    candidateSha256: value.candidateSha256,
  });
}

// This optional receipt is only consumed for the original unresolved apply attempt.
export function parseExactAppliedReceipt(value, { projectId, checkpoint, currentCheckpoint, origin } = {}) {
  const invalid = () => { throw Object.assign(new TypeError('应用回执与本次项目、完整确认头或独立副本不一致。'), { code: 'CREATOR_APPLY_RECEIPT_INVALID' }); };
  try {
    if (!cwIsObject(value) || Object.keys(value).length !== 4
      || !['projectId', 'checkpoint', 'applied', 'workId'].every(key => Object.hasOwn(value, key))) invalid();
    const expected = parseExactCheckpoint(checkpoint), actual = parseExactCheckpoint(value.checkpoint), current = parseExactCheckpoint(currentCheckpoint);
    if (projectId !== expected.projectId || value.projectId !== projectId || value.applied !== true || !cwNonEmptyText(value.workId)
      || !CW_CHECKPOINT_KEYS.every(key => actual[key] === expected[key] && current[key] === expected[key])
      || origin?.workId === value.workId) invalid();
    return Object.freeze({ projectId, checkpoint: expected, applied: true, workId: value.workId });
  } catch (error) {
    if (error.code === 'CREATOR_APPLY_RECEIPT_INVALID') throw error;
    invalid();
  }
}

// Only confirmed-cold snapshots have this six-string contract; warm callers keep their original schema.
export function isConfirmedColdProjectSnapshot(value, expected = value?.state?.checkpoint) {
  try {
    const checkpoint = parseExactCheckpoint(expected);
    const state = value?.state;
    const stateCheckpoint = parseExactCheckpoint(state?.checkpoint);
    const reply = Object.hasOwn(value, 'checkpoint') ? parseExactCheckpoint(value.checkpoint) : stateCheckpoint;
    const fields = DSH_BLANK_FIELDS.map(row => row.fieldId);
    return value?.readOnly === true && value?.projectId === checkpoint.projectId && state?.projectId === checkpoint.projectId
      && state.version === checkpoint.version
      && CW_CHECKPOINT_KEYS.every(key => reply[key] === checkpoint[key] && stateCheckpoint[key] === checkpoint[key])
      && Array.isArray(state.registry) && state.registry.length === fields.length
      && new Set(state.registry.map(row => row?.fieldId)).size === fields.length
      && state.registry.every(row => cwIsObject(row) && fields.includes(row.fieldId) && row.type === 'string'
        && Object.hasOwn(row, 'currentValue') && typeof row.currentValue === 'string');
  } catch { return false; }
}

/** 未确认草稿直接消费原 state/guide，不能借已确认稿的只读 DTO。 */
export function isUnconfirmedDialogueSnapshot(value, expected) {
  try {
    const checkpoint = parseExactCheckpoint(expected), state = value?.state, guide = value?.guide;
    const reply = parseExactCheckpoint(state?.checkpoint);
    const sameScope = value.projectId === checkpoint.projectId && value.resumable === true && value.isBlank === true && value.readOnly !== true
      && state.projectId === checkpoint.projectId && state.version === 0 && checkpoint.version === 0
      && CW_CHECKPOINT_KEYS.every(key => reply[key] === checkpoint[key]);
    // A cold known failure is readable before any proposal exists. This only
    // accepts the original state; the private timeline owner still issues the
    // new resumeRef and USER authority for any subsequent model execution.
    const failed = guide?.blocked === true && guide.busy === false && guide.lastFailure?.unknown === false
      && guide.lastFailure.commitStatus === 'not_committed' && cwNonEmptyText(guide.lastFailure.code)
      && cwNonEmptyText(guide.lastFailure.message);
    if (sameScope && state.proposal === null) {
      return failed && value.authorDraftResume === true && state.status === 'idle' && state.uncertainty === null
        && typeof state.sessionId === 'string' && CW_UUID_RE.test(state.sessionId)
        && guide.drafted === false && guide.acceptedDraft === null
        && Number.isSafeInteger(guide.sequence) && guide.sequence > 0
        && ['explicit', 'suggestions', 'rejected', 'confirmed'].every(key => Array.isArray(state.authorRecords?.[key]) && state.authorRecords[key].length === 0)
        && Array.isArray(guide.conversation) && guide.conversation.every(row => row && ['user', 'assistant'].includes(row.role)
          && ['brief', 'answer', 'revision', 'question', 'draft', 'manual-revision', 'rejection'].includes(row.kind) && typeof row.text === 'string')
        && (guide.phase === 'brief' && guide.question === null && guide.conversation.length === 0
          || guide.phase === 'question' && typeof guide.question?.id === 'string' && CW_UUID_RE.test(guide.question.id)
            && cwNonEmptyText(guide.question.text) && guide.conversation.at(-1)?.role === 'assistant'
            && guide.conversation.at(-1)?.kind === 'question' && guide.conversation.at(-1)?.text === guide.question.text);
    }
    const binding = parseExactBinding(state?.proposal?.binding);
    const changes = state.proposal.changes;
    return sameScope
      && binding.projectId === state.projectId && binding.baseVersion === 0 && binding.baseCandidateSha256 === reply.candidateSha256
      && Array.isArray(changes) && changes.length === DSH_BLANK_FIELDS.length
      && DSH_BLANK_FIELDS.every(({ fieldId }) => changes.some(row => row.op === 'set-value' && row.fieldId === fieldId && cwNonEmptyText(row.value)
        && guide?.acceptedDraft?.fields?.[fieldId] === row.value))
      && CW_BINDING_KEYS.every(key => guide?.acceptedDraft?.binding?.[key] === binding[key])
      && ['proposal', 'question'].includes(guide.phase) && guide.drafted === true && guide.busy === false
      && (guide.blocked === false || failed && value.authorDraftResume === true)
      && Array.isArray(guide.conversation) && guide.conversation.length > 0;
  } catch { return false; }
}

export function parseExactBinding(value) {
  if (!cwIsObject(value)) throw Object.assign(new TypeError('binding must be an object'), { code: 'CREATOR_BINDING_INVALID' });
  const keys = Object.keys(value);
  if (keys.length !== CW_BINDING_KEYS.length || !CW_BINDING_KEYS.every(key => Object.hasOwn(value, key))) {
    throw Object.assign(new TypeError('binding must have exact ten fields'), { code: 'CREATOR_BINDING_INVALID' });
  }
  const uuidFields = ['projectId', 'sessionId', 'requestId', 'proposalId'];
  const hashFields = ['baseCandidateSha256', 'profileSha256', 'sourceArchiveDigest', 'changesDigest', 'digest'];
  if (!uuidFields.every(key => typeof value[key] === 'string' && CW_UUID_RE.test(value[key]))
    || !hashFields.every(key => typeof value[key] === 'string' && CW_HASH_RE.test(value[key]))
    || !Number.isSafeInteger(value.baseVersion) || value.baseVersion < 0) {
    throw Object.assign(new TypeError('binding field value invalid'), { code: 'CREATOR_BINDING_INVALID' });
  }
  const out = {};
  for (const key of CW_BINDING_KEYS) out[key] = value[key];
  return Object.freeze(out);
}

function cwParseChangeRow(row) {
  if (!cwIsObject(row)) throw Object.assign(new TypeError('change must be an object'), { code: 'CREATOR_INPUT_INVALID' });
  const keys = Object.keys(row);
  if (keys.length !== 3 || row.op !== 'set-value' || !cwNonEmptyText(row.fieldId) || !Object.hasOwn(row, 'value')) {
    throw Object.assign(new TypeError('change row invalid'), { code: 'CREATOR_INPUT_INVALID' });
  }
  const val = row.value;
  if (!(val === null || typeof val === 'string' || typeof val === 'boolean' || (typeof val === 'number' && Number.isFinite(val)))) {
    throw Object.assign(new TypeError('change scalar value invalid'), { code: 'CREATOR_INPUT_INVALID' });
  }
  return Object.freeze({ op: 'set-value', fieldId: row.fieldId, value: val });
}

function cwNormalizeSelection(selection) {
  if (!Array.isArray(selection) || !selection.every(item => cwNonEmptyText(item))) {
    throw Object.assign(new TypeError('targetSelection must be string[]'), { code: 'CREATOR_INPUT_INVALID' });
  }
  return Object.freeze([...new Set(selection)]);
}

/**
 * Build the strict wire payload for proposeAuthorWorkbench.
 * Contract (DSH creator-workbench-candidate/CONTRACT.md):
 * - mode:'model' MUST NOT carry a `changes` property and requires explicit host authorization.
 * - mode:'author' preserves exact { projectId, mode, authorInput, targetSelection, changes }.
 * - mode:'preserve' preserves exact { projectId, mode, authorInput, targetSelection: [], changes: [] }.
 */
export function buildAuthorProposalPayload({ projectId, mode, authorInput, targetSelection, changes, modelProposalAllowed = false } = {}) {
  if (!cwNonEmptyText(projectId)) throw Object.assign(new TypeError('projectId is required'), { code: 'CREATOR_INPUT_INVALID' });
  if (!cwNonEmptyText(authorInput)) throw Object.assign(new TypeError('authorInput is required'), { code: 'CREATOR_INPUT_INVALID' });
  if (mode === 'model') {
    if (modelProposalAllowed !== true) {
      throw Object.assign(new Error('当前宿主未授权制作助手模型提案'), { code: 'CREATOR_MODEL_PROPOSAL_NOT_AUTHORIZED' });
    }
    const targets = cwNormalizeSelection(targetSelection);
    if (targets.length === 0) throw Object.assign(new TypeError('model proposal requires targetSelection'), { code: 'CREATOR_INPUT_INVALID' });
    return Object.freeze({ projectId, mode: 'model', authorInput, targetSelection: targets });
  }
  if (mode === 'preserve') {
    const targets = cwNormalizeSelection(targetSelection ?? []);
    const typed = Array.isArray(changes) ? changes : [];
    if (targets.length !== 0 || typed.length !== 0) {
      throw Object.assign(new TypeError('preserve mode requires empty selection and changes'), { code: 'CREATOR_INPUT_INVALID' });
    }
    return Object.freeze({ projectId, mode: 'preserve', authorInput, targetSelection: Object.freeze([]), changes: Object.freeze([]) });
  }
  if (mode === 'author') {
    const targets = cwNormalizeSelection(targetSelection);
    if (targets.length === 0) throw Object.assign(new TypeError('author mode requires targetSelection'), { code: 'CREATOR_INPUT_INVALID' });
    if (!Array.isArray(changes) || changes.length === 0) {
      throw Object.assign(new TypeError('author mode requires changes'), { code: 'CREATOR_INPUT_INVALID' });
    }
    const seen = new Set();
    const typed = changes.map(row => {
      const parsed = cwParseChangeRow(row);
      if (seen.has(parsed.fieldId)) throw Object.assign(new TypeError('duplicate change fieldId'), { code: 'CREATOR_INPUT_INVALID' });
      seen.add(parsed.fieldId);
      return parsed;
    });
    return Object.freeze({ projectId, mode: 'author', authorInput, targetSelection: targets, changes: Object.freeze(typed) });
  }
  throw Object.assign(new TypeError('unsupported proposal mode'), { code: 'CREATOR_INPUT_INVALID' });
}

export function cwSameOriginEndpoint(endpoint) {
  if (typeof endpoint !== 'string' || !endpoint.startsWith('/') || endpoint.startsWith('//')) return null;
  return endpoint.replace(/\/+$/, '');
}

function cwNormalizeError(error, fallbackCode = 'CREATOR_WORKBENCH_FAILED', fallbackMessage = '工坊请求失败') {
  if (cwIsObject(error?.error)) return cwNormalizeError(error.error, fallbackCode, fallbackMessage);
  const code = cwNonEmptyText(error?.code) ? error.code : fallbackCode;
  const message = cwNonEmptyText(error?.message) ? error.message : fallbackMessage;
  const commitStatus = ['known', 'unknown', 'committed', 'not_committed'].includes(error?.commitStatus)
    ? error.commitStatus : undefined;
  const unknown = error?.unknown === true || commitStatus === 'unknown';
  return Object.freeze({ code, message, retryable: false, autoRetry: false, unknown, ...(commitStatus ? { commitStatus } : {}) });
}

function cwParseEnvelope(raw) {
  if (!cwIsObject(raw)) return cwFail('CREATOR_RESULT_INVALID', '工坊服务返回了无效结果');
  if (raw.ok === false) return Object.freeze({ ok: false, error: cwNormalizeError(raw.error ?? raw) });
  if (raw.contract === 'creator-panel-author-error@1') return Object.freeze({ ok: false, error: cwNormalizeError(raw.error ?? raw) });
  if (raw.ok === true && Object.hasOwn(raw, 'value')) {
    if (cwIsObject(raw.value) && raw.value.contract === 'creator-panel-author-error@1') {
      return Object.freeze({ ok: false, error: cwNormalizeError(raw.value.error ?? raw.value) });
    }
    return Object.freeze({ ok: true, value: raw.value });
  }
  return Object.freeze({ ok: true, value: raw });
}

const cwExactKeys = (value, keys) => cwIsObject(value) && Object.keys(value).length === keys.length
  && keys.every(key => Object.hasOwn(value, key));
const cwScalarType = value => value === null ? 'null' : typeof value;
const cwFreezeJson = value => {
  if (value && typeof value === 'object') { Object.values(value).forEach(cwFreezeJson); Object.freeze(value); }
  return value;
};

/** Validate the original JSON projection without importing the Node timeline builder. */
export function parseAuthorDraftTimelineResult(value, projectId, { authorDraftResume = false } = {}) {
  const invalid = () => { throw Object.assign(new TypeError('时间线未返回同项目、完整确认链与原字段声明。'), { code: 'CREATOR_RESULT_INVALID' }); };
  try {
    if (!cwExactKeys(value, ['projectId', 'checkpoint', 'timeline']) || value.projectId !== projectId) invalid();
    const checkpoint = parseExactCheckpoint(value.checkpoint), timeline = value.timeline;
    const timelineKeys = ['format', 'projectId', 'sourceId', 'profileSha256', 'sourceArchiveDigest',
      'checkpoint', 'registry', 'versions', 'proposals', 'requests'];
    if (cwIsObject(timeline) && Object.hasOwn(timeline, 'recovery')) timelineKeys.push('recovery');
    if (checkpoint.projectId !== projectId || !cwExactKeys(timeline, timelineKeys)
      || timeline.format !== 'dsh-author-draft-timeline@1' || timeline.projectId !== projectId
      || !cwNonEmptyText(timeline.sourceId) || typeof timeline.profileSha256 !== 'string' || !CW_HASH_RE.test(timeline.profileSha256)
      || typeof timeline.sourceArchiveDigest !== 'string' || !CW_HASH_RE.test(timeline.sourceArchiveDigest)
      || !CW_CHECKPOINT_KEYS.every(key => parseExactCheckpoint(timeline.checkpoint)[key] === checkpoint[key])
      || !Array.isArray(timeline.registry) || timeline.registry.length === 0
      || !Array.isArray(timeline.versions) || timeline.versions.length !== checkpoint.version + 1
      || !Array.isArray(timeline.proposals) || !Array.isArray(timeline.requests)) invalid();
    if (Object.hasOwn(timeline, 'recovery')) {
      const recovery = timeline.recovery, keys = ['state', 'canStartNewRequest', 'message'];
      if (cwIsObject(recovery) && Object.hasOwn(recovery, 'errorCode')) keys.push('errorCode');
      if (cwIsObject(recovery) && Object.hasOwn(recovery, 'resume')) keys.push('resume');
      if (!cwExactKeys(recovery, keys) || !['ready', 'failed-draft-preserved', 'awaiting-original-result'].includes(recovery.state)
        || ![true, false].includes(recovery.canStartNewRequest) || !cwNonEmptyText(recovery.message)
        || Object.hasOwn(recovery, 'errorCode') && !cwNonEmptyText(recovery.errorCode)) invalid();
      if (recovery.canStartNewRequest) {
        const resume = recovery.resume, match = /^dialogue:([1-9]\d*)$/.exec(resume?.failedTurn ?? '');
        if (!authorDraftResume || recovery.state !== 'failed-draft-preserved'
          || !cwExactKeys(resume, ['resumeRef', 'sessionId', 'failedTurn', 'checkpoint'])
          || typeof resume.resumeRef !== 'string' || !CW_UUID_RE.test(resume.resumeRef) || typeof resume.sessionId !== 'string' || !CW_UUID_RE.test(resume.sessionId)
          || !match || !Number.isSafeInteger(Number(match[1])) || Number(match[1]) >= Number.MAX_SAFE_INTEGER
          || !CW_CHECKPOINT_KEYS.every(key => parseExactCheckpoint(resume.checkpoint)[key] === checkpoint[key])) invalid();
      } else if (Object.hasOwn(recovery, 'resume')) invalid();
    }
    const ids = new Set(), pointers = new Set();
    for (const row of timeline.registry) {
      if (!cwExactKeys(row, ['fieldId', 'pointer', 'type', 'operations', 'consumer'])
        || !cwNonEmptyText(row.fieldId) || ids.has(row.fieldId) || typeof row.pointer !== 'string'
        || !row.pointer.startsWith('/') || /~(?![01])/.test(row.pointer) || pointers.has(row.pointer)
        || !['string', 'number', 'boolean', 'null'].includes(row.type)
        || !Array.isArray(row.operations) || row.operations.some(op => op !== 'set-value')
        || new Set(row.operations).size !== row.operations.length
        || !cwExactKeys(row.consumer, ['status', 'evidence'])
        || !['verified', 'pending', 'unsupported'].includes(row.consumer.status)
        || typeof row.consumer.evidence !== 'string'
        || row.consumer.status === 'verified' && !cwNonEmptyText(row.consumer.evidence)) invalid();
      ids.add(row.fieldId); pointers.add(row.pointer);
    }
    const fieldsValid = fields => cwExactKeys(fields, [...ids]) && timeline.registry.every(row =>
      cwScalarType(fields[row.fieldId]) === row.type && (row.type !== 'number' || Number.isFinite(fields[row.fieldId])));
    const boundValid = raw => {
      const bound = parseExactBinding(raw);
      return bound.projectId === projectId && bound.profileSha256 === timeline.profileSha256
        && bound.sourceArchiveDigest === timeline.sourceArchiveDigest && bound.baseVersion <= checkpoint.version;
    };
    for (const [version, row] of timeline.versions.entries()) {
      if (!cwIsObject(row) || row.id !== `version:${version}` || row.version !== version || !fieldsValid(row.fields)) invalid();
      if (version === 0) {
        if (!cwExactKeys(row, ['id', 'kind', 'version', 'fields']) || row.kind !== 'source') invalid();
      } else if (!cwExactKeys(row, ['id', 'kind', 'status', 'version', 'binding', 'authorInput', 'candidate', 'fields'])
        || row.kind !== 'confirmed' || row.status !== 'confirmed' || !boundValid(row.binding)
        || row.binding.baseVersion !== version - 1 || !cwNonEmptyText(row.authorInput)
        || !cwExactKeys(row.candidate, ['bytes', 'sha256']) || !Number.isSafeInteger(row.candidate.bytes)
        || row.candidate.bytes < 0 || typeof row.candidate.sha256 !== 'string' || !CW_HASH_RE.test(row.candidate.sha256)) invalid();
    }
    if (checkpoint.version > 0 && timeline.versions.at(-1).candidate.sha256 !== checkpoint.candidateSha256) invalid();
    for (const [index, row] of timeline.proposals.entries()) {
      if (!cwExactKeys(row, ['id', 'kind', 'confirmed', 'origin', 'phase', 'status', 'baseVersion', 'binding', 'fields'])
        || row.id !== `proposal:${index}` || row.kind !== 'proposal' || !['author', 'model'].includes(row.origin)
        || !['initial', 'revision'].includes(row.phase)
        || !['inactive', 'pending', 'revised', 'superseded', 'rejected', 'confirmed'].includes(row.status)
        || row.confirmed !== (row.status === 'confirmed') || !boundValid(row.binding)
        || row.baseVersion !== row.binding.baseVersion || !fieldsValid(row.fields)) invalid();
    }
    const requestIds = new Set();
    for (const row of timeline.requests) {
      if (!cwExactKeys(row, ['requestId', 'sessionId', 'text', 'mode', 'targetSelection', 'proposalIds'])
        || typeof row.requestId !== 'string' || !CW_UUID_RE.test(row.requestId) || requestIds.has(row.requestId)
        || typeof row.sessionId !== 'string' || !CW_UUID_RE.test(row.sessionId)
        || !cwNonEmptyText(row.text) || !['author', 'preserve', 'model'].includes(row.mode)
        || !Array.isArray(row.targetSelection) || row.targetSelection.some(id => !ids.has(id))
        || new Set(row.targetSelection).size !== row.targetSelection.length || !Array.isArray(row.proposalIds)) invalid();
      requestIds.add(row.requestId);
      const expected = timeline.proposals.filter(item => item.binding.requestId === row.requestId).map(item => item.id);
      if (expected.length !== row.proposalIds.length || expected.some((id, index) => id !== row.proposalIds[index])
        || timeline.proposals.some(item => item.binding.requestId === row.requestId && item.binding.sessionId !== row.sessionId)) invalid();
    }
    if (timeline.proposals.some(row => !requestIds.has(row.binding.requestId))) invalid();
    return cwFreezeJson(structuredClone({ projectId, checkpoint, timeline }));
  } catch { invalid(); }
}

// Original R2 target validation; only names/key-array equality are browser-adapted.
const cwCloseThrow = (code, message) => { throw Object.assign(new Error(message), { code }); };
function cwCloseFields(value, keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).sort().join('|') !== [...keys].sort().join('|')) cwCloseThrow('DSHT_CLOSE_INPUT', '关闭身份字段不符');
}
function cwCloseTarget(target) {
  if (target?.kind === 'creator') {
    cwCloseFields(target, ['kind', 'projectId', 'origin']);
    if (!cwNonEmptyText(target.projectId)) cwCloseThrow('DSHT_CLOSE_INPUT', '关闭需要原 projectId');
    if (target.origin !== null) {
      cwCloseFields(target.origin, ['runtimeId', 'workId', 'sessionId']);
      if (target.origin.runtimeId !== 'dsh-tavern' || !cwNonEmptyText(target.origin.workId) || !cwNonEmptyText(target.origin.sessionId))
        cwCloseThrow('DSHT_CLOSE_INPUT', '关闭需要准确原档');
    }
  } else if (target?.kind === 'play') {
    cwCloseFields(target, ['kind', 'runtimeId', 'workId', 'sessionId']);
    if (target.runtimeId !== 'dsh-tavern' || !cwNonEmptyText(target.workId) || !cwNonEmptyText(target.sessionId))
      cwCloseThrow('DSHT_CLOSE_INPUT', '关闭需要准确第三作品和 Session');
  } else cwCloseThrow('DSHT_CLOSE_INPUT', '关闭目标类型无效');
  return structuredClone(target);
}
function cwCreatorCloseRequest(value, projectId) {
  cwCloseFields(value, ['owner', 'requestId', 'target']);
  cwCloseFields(value.owner, ['scopeId', 'generation', 'pid']);
  if (!cwNonEmptyText(value.requestId) || !cwNonEmptyText(value.owner.scopeId) || !cwNonEmptyText(value.owner.generation)
    || !Number.isSafeInteger(value.owner.pid) || value.owner.pid <= 0 || value.target?.kind !== 'creator'
    || value.target.projectId !== projectId) cwCloseThrow('DSHT_CLOSE_INPUT', '关闭需要同项目和完整原owner/request身份。');
  return { owner: { ...value.owner }, requestId: value.requestId, target: cwCloseTarget(value.target) };
}
function cwCreatorCloseOutcome(value, request) {
  if (!cwIsObject(value) || !['unknown', 'pending', 'succeeded', 'failed'].includes(value.state)
    || typeof value.settled !== 'boolean' || !cwIsObject(value.confirmed)) cwCloseThrow('CREATOR_RESULT_INVALID', '关闭结果格式无效。');
  const reply = cwCreatorCloseRequest({ owner: value.owner, requestId: value.requestId, target: value.target }, request.target.projectId);
  const equal = (a, b) => ['scopeId', 'generation', 'pid'].every(key => a[key] === b[key]);
  const origin = request.target.origin, replyOrigin = reply.target.origin;
  if (reply.requestId !== request.requestId || !equal(reply.owner, request.owner)
    || (origin === null ? replyOrigin !== null : replyOrigin === null || !['runtimeId', 'workId', 'sessionId'].every(key => origin[key] === replyOrigin[key]))
    || value.settled !== ['succeeded', 'failed'].includes(value.state)
    || Object.keys(value.confirmed).some(key => key !== 'released' || value.confirmed[key] !== true)
    || value.state === 'succeeded' && (value.confirmed.released !== true || value.result?.closed !== true)
    || value.state === 'failed' && !cwIsObject(value.error)) cwCloseThrow('CREATOR_RESULT_INVALID', '关闭结果不属于原请求或未证明原项目释放。');
  return structuredClone(value);
}

export function createHttpCreatorWorkbenchService(boot, fetchImpl = globalThis.fetch) {
  const endpoint = cwSameOriginEndpoint(boot?.endpoint);
  if (boot?.enabled !== true || !endpoint || typeof fetchImpl !== 'function') return null;
  const runtimeIds = Array.isArray(boot.runtimeIds) && boot.runtimeIds.length
    ? Object.freeze([...new Set(boot.runtimeIds.filter(cwNonEmptyText))])
    : Object.freeze(['dsh-tavern']);
  const caps = cwIsObject(boot.capabilities) ? boot.capabilities : {};
  const nativeLore = Object.freeze(['rph', 'sillytavern'].filter(id => runtimeIds.includes(id)
    && Array.isArray(caps.nativeLore) && caps.nativeLore.includes(id)));
  const capabilities = Object.freeze({
    locateWork: caps.locateWork === true,
    modelProposal: caps.modelProposal === true,
    createBlankWork: caps.createBlankWork === true,
    publication: caps.publication === true,
    confirmedProjectOpen: runtimeIds.includes('dsh-tavern') && caps.confirmedProjectOpen === true,
    unconfirmedDialogueResume: runtimeIds.includes('dsh-tavern') && caps.openingDialogue === true && caps.unconfirmedDialogueResume === true,
    ...(runtimeIds.includes('dsh-tavern') && caps.draftListDiagnostics === true && { draftListDiagnostics: true }),
    appliedCopyRead: runtimeIds.includes('dsh-tavern') && caps.appliedCopyRead === true,
    draftTimeline: runtimeIds.includes('dsh-tavern') && caps.draftTimeline === true,
    authorDraftResume: runtimeIds.includes('dsh-tavern') && caps.draftTimeline === true && caps.openingDialogue === true && caps.authorDraftResume === true,
    recoverPreview: caps.publication === true && caps.recoverPreview === true,
    openingDialogue: runtimeIds.includes('dsh-tavern') && caps.openingDialogue === true,
    ...(runtimeIds.includes('dsh-tavern') && caps.openingDialogue === true && caps.authorCancel === true && { authorCancel: true }),
    openingGuide: runtimeIds.includes('dsh-tavern') && caps.openingGuide === true,
    currentAuthorStop: runtimeIds.includes('dsh-tavern') && caps.currentAuthorStop === true,
    openingDiagnosis: runtimeIds.includes('dsh-tavern') && caps.openingDiagnosis === true,
    nativeLore,
    nativeLoreReadReceipt: nativeLore.length > 0 && caps.nativeLoreReadReceipt === true,
    ...(runtimeIds.includes('dsh-tavern') && caps.closeOutcomeQuery === true && { closeOutcomeQuery: true, closeOwner: structuredClone(caps.closeOwner) }),
  });

  const nativeLorePublications = new Map();
  const sameOrigin = (a, b) => Boolean(a && b && ['runtimeId', 'workId', 'sessionId'].every(key => a[key] === b[key]));
  const sameCheckpoint = (a, b) => Boolean(a && b && CW_CHECKPOINT_KEYS.every(key => a[key] === b[key]));
  const returnMatchesOrigin = (target, origin) => sameOrigin(target, origin)
    && (origin.branchId == null || target.branchId === origin.branchId);
  const loreBeforeDispatch = new Set(['CHECKPOINT_STALE', 'CREATOR_PROJECT_BUSY', 'PROJECT_NOT_OPEN', 'CREATOR_PROJECT_FORBIDDEN',
    'CREATOR_ORIGIN_CHANGED', 'CREATOR_INPUT_INVALID', 'CREATOR_SOURCE_CHANGED', 'CREATOR_NATIVE_LORE_SCOPE']);
  const loreUnknown = (code, message) => cwFail(code, message, { unknown: true, commitStatus: 'unknown' });
  function parseLorePublication(raw, checkpoint, origin) {
    const { checkpoint: reply, returnTarget, trialTarget } = raw ?? {};
    let parsed;
    try { parsed = parseExactCheckpoint(reply); } catch { return null; }
    if (!sameCheckpoint(parsed, checkpoint) || !returnMatchesOrigin(returnTarget, origin) || returnTarget.intent !== 'resume'
      || (origin.runtimeId === 'rph' && !cwNonEmptyText(returnTarget.branchId))
      || trialTarget?.runtimeId !== origin.runtimeId || trialTarget.intent !== 'new' || trialTarget.sessionId != null
      || !cwNonEmptyText(trialTarget.workId) || trialTarget.workId === origin.workId) return null;
    return Object.freeze({ checkpoint, returnTarget: Object.freeze({ ...returnTarget }), trialTarget: Object.freeze({ ...trialTarget }) });
  }
  function lockedLoreAttempt({ projectId, checkpoint, origin } = {}) {
    if (!capabilities.nativeLoreReadReceipt || !nativeLore.includes(origin?.runtimeId)) return null;
    const attempt = nativeLorePublications.get(projectId);
    if (attempt?.status !== 'locked' || !sameOrigin(attempt.origin, origin) || attempt.origin.branchId !== origin.branchId) return null;
    let parsed;
    try { parsed = parseExactCheckpoint(checkpoint); } catch { return null; }
    return sameCheckpoint(attempt.checkpoint, parsed) ? attempt : null;
  }

  const openingGuideInFlight = new Set();
  const openingGuideRecovery = new Map();
  const rememberGuideTurn = (projectId, turn) => {
    const spent = spentOpeningGuideTurns.get(projectId) ?? new Set();
    spent.add(turn);
    spentOpeningGuideTurns.set(projectId, spent);
  };
  const guideTurnLocked = (projectId, replyTo) => {
    const recovery = openingGuideRecovery.get(projectId);
    return Boolean(recovery && (recovery.kind === 'unknown' || (replyTo !== undefined && recovery.replyTo !== replyTo)));
  };
  const spentOpeningGuideTurns = new Map();
  const diagnosisDispatched = new Map();
  const guideUnavailable = () => cwFail('CREATOR_CAPABILITY_UNAVAILABLE', '当前宿主未挂载新作引导。');
  const diagnosisUnavailable = () => cwFail('CREATOR_CAPABILITY_UNAVAILABLE', '当前宿主未挂载原卡开场诊断。');
  const validGuideQuestion = question => cwIsObject(question) && cwNonEmptyText(question.id) && cwNonEmptyText(question.text);
  const validDiagnosis = (diagnosis, binding, projectId) => {
    if (!cwNonEmptyText(diagnosis?.finding) || !cwNonEmptyText(diagnosis?.evidence)) return false;
    try { return parseExactBinding(binding).projectId === projectId; } catch { return false; }
  };
  const guideDefinitelyNotDispatched = new Set(['CREATOR_MODEL_PROPOSAL_NOT_AUTHORIZED',
    'CREATOR_INPUT_INVALID', 'PROJECT_NOT_OPEN', 'CREATOR_PROJECT_BUSY', 'DSHT_OPENING_GUIDE_UNAVAILABLE', 'DSHT_OPENING_GUIDE_INPUT']);

  const dispatchedApply = new Set();
  const applyResultAttempts = new Map();
  const applyOrigin = origin => cwIsObject(origin) ? Object.freeze({ runtimeId: origin.runtimeId, workId: origin.workId, sessionId: origin.sessionId }) : null;
  const sameApplyOrigin = (a, b) => a === null && b === null || Boolean(a && b && ['runtimeId', 'workId', 'sessionId'].every(key => a[key] === b[key]));
  function pendingApplyResult({ projectId, checkpoint, origin } = {}) {
    const attempt = applyResultAttempts.get(projectId);
    if (!attempt || attempt.succeeded || !sameCheckpoint(attempt.checkpoint, checkpoint) || !sameApplyOrigin(attempt.origin, applyOrigin(origin))) return null;
    return attempt;
  }
  function checkApplyResultRead(result, projectId) {
    const attempt = applyResultAttempts.get(projectId);
    if (!result.ok || !attempt || attempt.succeeded || result.value?.appliedReceipt == null) return result;
    try {
      const value = result.value;
      if (value.projectId !== projectId || value.state?.projectId && value.state.projectId !== projectId) throw Object.assign(new Error('读取项目与原应用项目不一致。'), { code: 'CREATOR_APPLY_RECEIPT_INVALID' });
      const receipt = parseExactAppliedReceipt(value.appliedReceipt, { ...attempt, currentCheckpoint: value.checkpoint });
      if (value.state?.checkpoint && !sameCheckpoint(parseExactCheckpoint(value.state.checkpoint), attempt.checkpoint)) throw Object.assign(new Error('当前项目头与原应用确认头不一致。'), { code: 'CREATOR_APPLY_RECEIPT_INVALID' });
      return Object.freeze({ ok: true, value: Object.freeze({ ...value, appliedReceipt: receipt }) });
    } catch (error) { return { ok: false, error: cwNormalizeError(error, 'CREATOR_APPLY_RECEIPT_INVALID') }; }
  }
  const dispatchedPreview = new Set();
  const previewReceipts = new Map();
  const unknownPreviews = new Map();
  const recoveredPreviews = new Map();
  const previewKeyOf = (projectId, checkpoint) => {
    if (!cwNonEmptyText(projectId) || !cwIsObject(checkpoint) || !cwNonEmptyText(checkpoint.candidateSha256)) return null;
    return `${projectId}:${checkpoint.candidateSha256}`;
  };
  function recoveryKeyOf(projectId, checkpoint, { expectedWorkId, origin } = {}) {
    if (!cwNonEmptyText(expectedWorkId)) return null;
    if (origin !== null && (origin?.runtimeId !== 'dsh-tavern'
      || !cwNonEmptyText(origin.workId) || !cwNonEmptyText(origin.sessionId) || origin.workId === expectedWorkId)) return null;
    let parsed;
    try { parsed = parseExactCheckpoint(checkpoint); } catch { return null; }
    if (parsed.projectId !== projectId) return null;
    return JSON.stringify([parsed, expectedWorkId, ...(origin === null ? [null] : [origin.runtimeId, origin.workId, origin.sessionId])]);
  }
  const PRE_DISPATCH_PREVIEW_CODES = new Set([
    'CREATOR_NOT_APPLIED',
    'CHECKPOINT_STALE',
    'CREATOR_PROJECT_BUSY',
    'CREATOR_PROJECT_FORBIDDEN',
    'PROJECT_NOT_OPEN',
    'CREATOR_OWNER_BUSY',
    'CREATOR_OWNER_UNAVAILABLE',
    'CREATOR_ORIGIN_CHANGED',
    'CREATOR_INPUT_INVALID',
  ]);
  const PRE_DISPATCH_APPLY_CODES = new Set([
    'CHECKPOINT_STALE',
    'CREATOR_PROJECT_BUSY',
    'CREATOR_PROJECT_FORBIDDEN',
    'PROJECT_NOT_OPEN',
    'CREATOR_OWNER_BUSY',
    'CREATOR_OWNER_UNAVAILABLE',
    'CREATOR_ORIGIN_CHANGED',
    'CREATOR_INPUT_INVALID',
  ]);

  const closeTargets = new Map(), authorCloses = new Map();
  const closeBlocked = () => cwFail('CREATOR_CLOSE_UNRESOLVED', '原关闭结果待核对，不会重投或改变同项目。', { unknown: true });
  function rememberCloseTarget(action, payload, value) {
    if (!capabilities.closeOutcomeQuery || !cwIsObject(value) || !cwNonEmptyText(value.projectId)
      || value.publication === 'native-lore' || value.state && value.state.projectId !== value.projectId) return;
    let target;
    if (action === 'locate-work' && payload.runtimeId === 'dsh-tavern' && cwNonEmptyText(payload.workId) && cwNonEmptyText(payload.sessionId))
      target = { kind: 'creator', projectId: value.projectId, origin: { runtimeId: payload.runtimeId, workId: payload.workId, sessionId: payload.sessionId } };
    else if (value.isBlank === true && ['open-project', 'open-unconfirmed-dialogue', 'read-project', 'state', 'create-blank-work', 'create-guided-blank-work', 'create-author-dialogue'].includes(action)
      && (!payload.projectId || payload.projectId === value.projectId)) target = { kind: 'creator', projectId: value.projectId, origin: null };
    if (target) closeTargets.set(value.projectId, cwCloseTarget(target));
  }
  const readOnlyProjects = new Set();
  const pendingColdOpens = new Map();
  const confirmedColdHeads = new Map();
  const pendingAppliedReads = new Map(), appliedReadsInFlight = new Set();
  function appliedReadInput(input) {
    if (!cwIsObject(input) || Object.keys(input).length !== 2 || !CW_UUID_RE.test(input.projectId)) throw new TypeError('须有准确项目和确认头');
    const checkpoint = parseExactCheckpoint(input.checkpoint);
    if (checkpoint.projectId !== input.projectId) throw new TypeError('项目与确认头不一致');
    return Object.freeze({ projectId: input.projectId, checkpoint });
  }
  function appliedReadResult(value, expected) {
    const exact = (value, keys) => cwIsObject(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
    if (!exact(value, ['projectId', 'checkpoint', 'work', 'returnTarget', 'readOnly', 'cold', 'runtimeVerified'])
      || value.projectId !== expected.projectId || !sameCheckpoint(parseExactCheckpoint(value.checkpoint), expected.checkpoint)
      || !exact(value.work, ['workId', 'nativeId', 'revision']) || !cwNonEmptyText(value.work.workId) || !cwNonEmptyText(value.work.nativeId)
      || !Number.isSafeInteger(value.work.revision) || value.work.revision < 0
      || !exact(value.returnTarget, ['runtimeId', 'workId', 'sessionId', 'intent']) || value.returnTarget.runtimeId !== 'dsh-tavern'
      || value.returnTarget.intent !== 'resume' || !cwNonEmptyText(value.returnTarget.workId) || !cwNonEmptyText(value.returnTarget.sessionId)
      || value.readOnly !== true || value.cold !== true || value.runtimeVerified !== false) throw new TypeError('原端未返回同一确认的副本核对结果');
    return Object.freeze({ projectId: expected.projectId, checkpoint: expected.checkpoint,
      work: Object.freeze({ ...value.work }), returnTarget: Object.freeze({ ...value.returnTarget }), readOnly: true, cold: true, runtimeVerified: false });
  }
  function invalidColdSnapshot(projectId, expected, originalError) {
    if (expected) pendingColdOpens.set(projectId, { kind: 'confirmed', checkpoint: expected });
    if (originalError) return Object.freeze({ ok: false, error: Object.freeze({ ...originalError, unknown: true }) });
    return cwFail('CREATOR_RESULT_INVALID', '冷项目未读全同一检查点的六字段保存稿；请读取状态核对或关闭，不会再次打开。', { unknown: true });
  }
  const readOnlyWriteActions = new Set(['propose', 'revise', 'reject', 'confirm', 'reconcile', 'rollback-draft-timeline', 'resume-author-draft',
    'submit-opening-guide', 'revise-opening-dialogue', 'diagnose-opening', 'apply', 'preview', 'publish-native-lore', 'cancel-author']);
  const readOnlyFailure = () => cwFail('CREATOR_CONFIRMED_READ_ONLY', '已确认项目当前以只读方式冷打开');
  async function postJson(action, payload) {
    if (authorCloses.has(payload?.projectId) && !['close', 'close-outcome'].includes(action)) return closeBlocked();
    if (readOnlyProjects.has(payload?.projectId) && readOnlyWriteActions.has(action)) return readOnlyFailure();
    let response;
    try {
      response = await fetchImpl(`${endpoint}/${action}`, {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(payload ?? {}),
      });
    } catch (error) {
      const unknownAction = action === 'close' || action === 'read-applied-copy' || action === 'open-project' || action === 'open-unconfirmed-dialogue' || action === 'confirm' || action === 'apply' || action === 'preview' || action === 'submit-opening-guide' || action === 'revise-opening-dialogue' || action === 'diagnose-opening' || action === 'publish-native-lore' || action === 'cancel-author' || action === 'stop-current-author' || action === 'rollback-draft-timeline' || action === 'resume-author-draft';
      return cwFail('CREATOR_TRANSPORT_FAILED', error?.message || '无法连接工坊服务', {
        unknown: unknownAction,
        ...(unknownAction ? { commitStatus: 'unknown' } : {}),
      });
    }
    let body = null;
    try { body = await response.json(); } catch { body = null; }
    if (!response.ok) {
      const explicitError = cwIsObject(body) && (body.ok === false || body.contract === 'creator-panel-author-error@1')
        && cwIsObject(body.error) && cwNonEmptyText(body.error.code) && cwNonEmptyText(body.error.message);
      if ((action === 'close' || action === 'open-project' || action === 'open-unconfirmed-dialogue' || action === 'read-applied-copy' || action === 'revise-opening-dialogue' || action === 'cancel-author' || action === 'rollback-draft-timeline' || action === 'resume-author-draft' || action === 'submit-opening-guide' && capabilities.openingDialogue) && !explicitError) {
        const error = cwNormalizeError(body?.error ?? body, `HTTP_${response.status}`, `工坊服务返回 HTTP ${response.status}`);
        return Object.freeze({ ok: false, error: Object.freeze({ ...error, unknown: true, commitStatus: 'unknown' }) });
      }
      return Object.freeze({
        ok: false,
        error: cwNormalizeError(body?.error ?? body, `HTTP_${response.status}`, `工坊服务返回 HTTP ${response.status}`),
      });
    }
    const result = cwParseEnvelope(body);
    if (result.ok) rememberCloseTarget(action, payload, result.value);
    if (['open-project', 'open-unconfirmed-dialogue'].includes(action) && !result.ok && result.error.code === 'CREATOR_RESULT_INVALID') {
      return cwFail('CREATOR_RESULT_INVALID', result.error.message, { unknown: true });
    }
    if (result.ok && ['open-project', 'read-project', 'state'].includes(action)
      && result.value?.readOnly === true && result.value?.projectId === payload?.projectId) {
      readOnlyProjects.add(payload.projectId);
    }
    return result;
  }

  const currentProjects = new Set();
  const currentAuthors = createCurrentCardAuthorActions({enabled:capabilities.currentAuthorStop, postJson});
  const draftTimelines = new Map(), draftRollbacks = new Map();
  function prepareDraftResume(input) {
    const fields = ['projectId', 'sessionId', 'failedTurn', 'checkpoint', 'resumeRef', 'text'];
    if (!cwExactKeys(input, fields) || typeof input.text !== 'string' || !input.text.trim()) throw Object.assign(new Error('请明确说明本次新的修稿要求。'), { code: 'CREATOR_INPUT_INVALID' });
    const snapshot = draftTimelines.get(input.projectId), recovery = snapshot?.timeline.recovery, resume = recovery?.resume;
    const checkpoint = parseExactCheckpoint(input.checkpoint);
    if (!snapshot || recovery?.canStartNewRequest !== true || !resume || checkpoint.projectId !== input.projectId
      || !sameCheckpoint(checkpoint, snapshot.checkpoint) || !sameCheckpoint(checkpoint, resume.checkpoint)
      || !['sessionId', 'failedTurn', 'resumeRef'].every(key => input[key] === resume[key])) {
      throw Object.assign(new Error('请读取本项目当前失败回合的合法恢复入口。'), { code: 'AUTHOR_DRAFT_RESUME_STALE' });
    }
    return { payload: { projectId: input.projectId, sessionId: resume.sessionId, failedTurn: resume.failedTurn,
      checkpoint, resumeRef: resume.resumeRef, text: input.text }, snapshot };
  }
  const dialogueActions = createAuthorDialogueActions({ enabled: capabilities.openingDialogue, authorCancel: capabilities.authorCancel === true, postJson,
    parseBinding: parseExactBinding, fail: cwFail, definitelyNotDispatched: guideDefinitelyNotDispatched,
    draftResume: capabilities.authorDraftResume, prepareResume: prepareDraftResume });
  const timelineUnavailable = () => cwFail('CREATOR_CAPABILITY_UNAVAILABLE', '当前宿主未挂载草稿时间线。');
  const rollbackBeforeDispatch = new Set(['CREATOR_INPUT_INVALID', 'CREATOR_CHECKPOINT_INVALID', 'CHECKPOINT_STALE',
    'CREATOR_CONFIRMED_READ_ONLY', 'PROJECT_NOT_OPEN', 'CREATOR_PROJECT_FORBIDDEN', 'CREATOR_PROJECT_BUSY',
    'CREATOR_CLOSE_UNRESOLVED', 'AUTHOR_DRAFT_UNAVAILABLE', 'AUTHOR_DRAFT_ACTION_PENDING', 'AUTHOR_DRAFT_SCHEMA_CHANGED',
    'AUTHOR_DRAFT_NO_CHANGES', 'AUTHOR_DRAFT_INPUT_INVALID', 'AUTHOR_DRAFT_ENTRY_MISSING', 'AUTHOR_DRAFT_STALE']);
  function rollbackProposalValid(value, snapshot, selected) {
    try {
      const proposal = value?.proposal, binding = parseExactBinding(proposal?.binding), current = snapshot.timeline.versions.at(-1);
      const differences = snapshot.timeline.registry.filter(row => current.fields[row.fieldId] !== selected.fields[row.fieldId]);
      if (!cwExactKeys(value, ['proposal']) || !cwIsObject(proposal) || binding.projectId !== snapshot.projectId
        || binding.baseVersion !== snapshot.checkpoint.version || binding.baseCandidateSha256 !== snapshot.checkpoint.candidateSha256
        || binding.profileSha256 !== snapshot.timeline.profileSha256 || binding.sourceArchiveDigest !== snapshot.timeline.sourceArchiveDigest
        || snapshot.timeline.requests.some(row => row.requestId === binding.requestId)
        || snapshot.timeline.proposals.some(row => row.binding.proposalId === binding.proposalId)
        || proposal.applied !== false || proposal.runtimeVerified !== false || proposal.changed !== true
        || !Array.isArray(proposal.targetSelection) || !Array.isArray(proposal.changes)
        || !Array.isArray(proposal.differences) || differences.length === 0
        || proposal.targetSelection.length !== differences.length || proposal.changes.length !== differences.length
        || proposal.differences.length !== differences.length) return false;
      if (new Set(proposal.changes.map(row => row?.fieldId)).size !== differences.length
        || new Set(proposal.differences.map(row => row?.fieldId)).size !== differences.length) return false;
      // Original domain sorts changes by fieldId, but keeps targetSelection in registry order.
      return differences.every((row, index) => {
        const change = proposal.changes.find(item => item.fieldId === row.fieldId);
        const difference = proposal.differences.find(item => item.fieldId === row.fieldId);
        return proposal.targetSelection[index] === row.fieldId && cwExactKeys(change, ['op', 'fieldId', 'value'])
          && change.op === 'set-value' && change.value === selected.fields[row.fieldId]
          && cwExactKeys(difference, ['fieldId', 'before', 'after'])
          && difference.before === current.fields[row.fieldId] && difference.after === selected.fields[row.fieldId];
      });
    } catch { return false; }
  }
  return Object.freeze({
    ...dialogueActions,
    kind: 'http',
    runtimeIds,
    capabilities,
    supportsRuntime: runtimeId => runtimeIds.includes(runtimeId),
    async readDraftTimeline({ projectId } = {}) {
      if (!capabilities.draftTimeline) return timelineUnavailable();
      if (!cwNonEmptyText(projectId)) return cwFail('CREATOR_INPUT_INVALID', '缺少 projectId');
      const result = await postJson('read-draft-timeline', { projectId });
      if (!result.ok) return result;
      try {
        const value = parseAuthorDraftTimelineResult(result.value, projectId, { authorDraftResume: capabilities.authorDraftResume });
        draftTimelines.set(projectId, value);
        return Object.freeze({ ok: true, value });
      } catch (error) {
        draftTimelines.delete(projectId);
        return cwFail('CREATOR_RESULT_INVALID', error.message);
      }
    },
    async rollbackDraftTimeline({ projectId, checkpoint, entryId, authorInput } = {}) {
      if (!capabilities.draftTimeline) return timelineUnavailable();
      let parsed;
      try { parsed = parseExactCheckpoint(checkpoint); }
      catch (error) { return { ok: false, error: cwNormalizeError(error, 'CREATOR_CHECKPOINT_INVALID') }; }
      if (parsed.projectId !== projectId) return cwFail('CREATOR_CHECKPOINT_INVALID', '项目与检查点不匹配');
      if (!cwNonEmptyText(entryId) || typeof authorInput !== 'string' || !authorInput.trim()) return cwFail('CREATOR_INPUT_INVALID', '请选择草稿并明确说明本次回滚意图。');
      const snapshot = draftTimelines.get(projectId);
      if (!snapshot || !sameCheckpoint(snapshot.checkpoint, parsed)) return cwFail('AUTHOR_DRAFT_STALE', '请先读取同一项目当前时间线。');
      const selected = [...snapshot.timeline.versions, ...snapshot.timeline.proposals].find(row => row.id === entryId);
      if (!selected) return cwFail('AUTHOR_DRAFT_ENTRY_MISSING', '所选草稿不在当前时间线中。');
      const key = JSON.stringify([parsed, entryId, authorInput]);
      const existing = draftRollbacks.get(key);
      if (existing) return existing.result ?? cwFail('CREATOR_PROJECT_BUSY', '这次回滚仍在等待原结果，不会再次派发。', { unknown: true });
      if ([...draftRollbacks.values()].some(row => row.projectId === projectId && sameCheckpoint(row.checkpoint, parsed)
        && (!row.result || row.result.error?.unknown === true))) return cwFail('CREATOR_PROJECT_BUSY', '原回滚结果待核对，不会为同一确认头再派发。', { unknown: true });
      const attempt = { projectId, checkpoint: parsed, result: null };
      draftRollbacks.set(key, attempt);
      const result = await postJson('rollback-draft-timeline', { projectId, checkpoint: parsed, entryId, authorInput });
      attempt.result = !result.ok ? result.error?.code === 'CREATOR_RESULT_INVALID'
        ? Object.freeze({ ok: false, error: Object.freeze({ ...result.error, unknown: true, commitStatus: 'unknown' }) }) : result
        : rollbackProposalValid(result.value, snapshot, selected)
        ? Object.freeze({ ok: true, value: cwFreezeJson(structuredClone(result.value)) })
        : cwFail('CREATOR_RESULT_INVALID', '回滚未返回同项目的新原提案与准确字段差额；请读取原结果。', { unknown: true, commitStatus: 'unknown' });
      if (!attempt.result.ok && attempt.result.error?.unknown !== true && rollbackBeforeDispatch.has(attempt.result.error?.code)) draftRollbacks.delete(key);
      return attempt.result;
    },
    getNativeLorePublication({ projectId, checkpoint, origin } = {}) {
      const record = nativeLorePublications.get(projectId) ?? null;
      if (record?.status !== 'published') return record && Object.freeze({ status: record.status });
      return sameCheckpoint(record.value.checkpoint, checkpoint) && returnMatchesOrigin(record.value.returnTarget, origin)
        ? record : Object.freeze({ status: 'different' });
    },
    canReadNativeLorePublication: input => Boolean(lockedLoreAttempt(input)),
    async readNativeLorePublication({ projectId, checkpoint, origin, isCurrent } = {}) {
      const attempt = lockedLoreAttempt({ projectId, checkpoint, origin });
      if (!attempt || !isCurrent?.()) return cwFail('CREATOR_NATIVE_LORE_PUBLICATION_SCOPE', '没有同一原档和确认稿的待核对入库。');
      if (attempt.checking) return cwFail('CREATOR_PROJECT_BUSY', '正在核对本次试作的入库结果。');
      attempt.checking = true;
      try {
        const res = await postJson('read-native-lore-publication', { projectId, checkpoint: attempt.checkpoint });
        if (!res.ok) return res;
        const value = cwIsObject(res.value) && Object.keys(res.value).length === 3
          ? parseLorePublication(res.value, attempt.checkpoint, attempt.origin) : null;
        if (!value) return loreUnknown('CREATOR_NATIVE_LORE_RECEIPT_MISMATCH', '原端回执与本次确认稿或原档不符，不会重新入库。');
        if (!isCurrent()) return cwFail('CREATOR_ORIGIN_CHANGED', '已离开本次工坊，未采纳这份回执。');
        nativeLorePublications.set(projectId, Object.freeze({ status: 'published', value }));
        return Object.freeze({ ok: true, value });
      } finally { attempt.checking = false; }
    },
    async publishNativeLore({ projectId, checkpoint, origin } = {}) {
      if (!nativeLore.includes(origin?.runtimeId) || !cwNonEmptyText(origin.workId) || !cwNonEmptyText(origin.sessionId)) {
        return cwFail('CREATOR_NATIVE_LORE_PUBLICATION_SCOPE', '请从已接入的当前原档定位工坊项目。');
      }
      let parsed;
      try { parsed = parseExactCheckpoint(checkpoint); } catch (error) { return { ok: false, error: cwNormalizeError(error, 'CREATOR_CHECKPOINT_INVALID') }; }
      if (projectId !== parsed.projectId) return cwFail('CREATOR_CHECKPOINT_INVALID', '项目与检查点不匹配');
      if (nativeLorePublications.has(projectId)) {
        return cwFail('CREATOR_NATIVE_LORE_PUBLICATION_EXISTS', '这个项目已发过入库请求，不会再次导入。');
      }
      const { runtimeId, workId, sessionId, branchId } = origin;
      const original = Object.freeze({ runtimeId, workId, sessionId, branchId });
      const lock = () => nativeLorePublications.set(projectId, { status: 'locked', checkpoint: parsed, origin: original, checking: false });
      nativeLorePublications.set(projectId, Object.freeze({ status: 'pending' }));
      const res = await postJson('publish-native-lore', { projectId, checkpoint: parsed });
      if (!res.ok) {
        if (!res.error?.unknown && (loreBeforeDispatch.has(res.error?.code) || res.error?.commitStatus === 'not_committed')) {
          nativeLorePublications.delete(projectId);
        } else lock();
        return res;
      }
      const value = parseLorePublication(res.value, parsed, original);
      if (!value) {
        lock();
        return loreUnknown('CREATOR_NATIVE_LORE_RECEIPT_MISMATCH', '试作入库回执未能对上当前确认稿或原档，不会重新导入或打开试玩。');
      }
      nativeLorePublications.set(projectId, Object.freeze({ status: 'published', value }));
      return Object.freeze({ ok: true, value });
    },
    hasDispatchedApply: projectId => dispatchedApply.has(projectId),
    getApplyResultAttempt: input => pendingApplyResult(input),
    hasDispatchedPreview: (projectId, checkpoint) => {
      const key = previewKeyOf(projectId, checkpoint);
      return key ? dispatchedPreview.has(key) : false;
    },
    getCachedPreview: (projectId, checkpoint) => {
      const key = previewKeyOf(projectId, checkpoint);
      return key ? (previewReceipts.get(key) ?? null) : null;
    },
    getRecoveredPreview: ({ projectId, checkpoint, expectedWorkId, origin } = {}) =>
      recoveredPreviews.get(recoveryKeyOf(projectId, checkpoint, { expectedWorkId, origin })) ?? null,
    canRecoverPreview: ({ projectId, checkpoint, expectedWorkId, origin } = {}) => capabilities.recoverPreview
      && unknownPreviews.has(recoveryKeyOf(projectId, checkpoint, { expectedWorkId, origin })),
    recoverPreview: async ({ projectId, checkpoint, expectedWorkId, origin, isCurrent } = {}) => {
      if (!capabilities.recoverPreview) return cwFail('CREATOR_CAPABILITY_UNAVAILABLE', '当前宿主未挂载原试玩档核对。');
      const key = recoveryKeyOf(projectId, checkpoint, { expectedWorkId, origin });
      const attempt = unknownPreviews.get(key);
      if (!attempt || !isCurrent?.()) return cwFail('CREATOR_PREVIEW_RECEIPT_NOT_FOUND', '没有可核对的本次试玩回执，不会再次开局。');
      if (attempt.checking) return cwFail('CREATOR_PROJECT_BUSY', '正在核对本次试玩档。');
      attempt.checking = true;
      try {
        const res = await postJson('read-preview', { projectId, checkpoint: parseExactCheckpoint(checkpoint) });
        if (!res.ok) return res;
        const target = res.value;
        if (!cwIsObject(target) || target.runtimeId !== 'dsh-tavern' || target.workId !== expectedWorkId
          || target.intent !== 'resume' || !cwNonEmptyText(target.sessionId)
          || (origin?.runtimeId === target.runtimeId && origin?.workId === target.workId) || origin?.sessionId === target.sessionId) {
          return cwFail('CREATOR_RESULT_INVALID', '原试玩档回执与已应用副本或当前原档不符，未打开试玩档。');
        }
        const value = Object.freeze({ runtimeId: target.runtimeId, workId: target.workId, sessionId: target.sessionId, intent: 'resume' });
        if (isCurrent()) {
          recoveredPreviews.set(key, value);
          unknownPreviews.delete(key);
        }
        return Object.freeze({ ok: true, value });
      } finally { attempt.checking = false; }
    },
    listProjects: () => postJson('list-projects', {}),
    getPendingAppliedCopyRead: projectId => pendingAppliedReads.get(projectId) ?? null,
    canReadAppliedCopy(input) {
      if (!capabilities.appliedCopyRead) return false;
      try {
        const expected = appliedReadInput(input), pending = pendingAppliedReads.get(expected.projectId);
        return !appliedReadsInFlight.has(expected.projectId) && (!pending || sameCheckpoint(pending.checkpoint, expected.checkpoint));
      } catch { return false; }
    },
    async readAppliedCopy(input) {
      if (!capabilities.appliedCopyRead) return cwFail('CREATOR_CAPABILITY_UNAVAILABLE', '当前宿主未挂载成功副本核对。');
      let expected;
      try { expected = appliedReadInput(input); } catch { return cwFail('CREATOR_CHECKPOINT_INVALID', '核对副本需要准确项目和完整确认头。'); }
      const pending = pendingAppliedReads.get(expected.projectId);
      if (appliedReadsInFlight.has(expected.projectId)) return cwFail('CREATOR_PROJECT_BUSY', '正在核对该项目的工作副本。');
      if (pending && !sameCheckpoint(pending.checkpoint, expected.checkpoint)) return cwFail('CREATOR_PROJECT_BUSY', '上次核对未确认，请先核对原确认头的结果。', { unknown: true });
      appliedReadsInFlight.add(expected.projectId);
      try {
        const result = await postJson('read-applied-copy', expected);
        if (!result.ok) {
          if (result.error.unknown || result.error.code === 'CREATOR_RESULT_INVALID') {
            pendingAppliedReads.set(expected.projectId, expected);
            return Object.freeze({ ok: false, error: Object.freeze({ ...result.error, unknown: true }) });
          }
          pendingAppliedReads.delete(expected.projectId);
          return result;
        }
        let value;
        try { value = appliedReadResult(result.value, expected); }
        catch { pendingAppliedReads.set(expected.projectId, expected); return cwFail('CREATOR_RESULT_INVALID', '副本回执与原项目确认头不一致，请核对同一次结果。', { unknown: true }); }
        pendingAppliedReads.delete(expected.projectId);
        return Object.freeze({ ok: true, value });
      } finally { appliedReadsInFlight.delete(expected.projectId); }
    },
    hasPendingColdOpen: projectId => pendingColdOpens.has(projectId),
    openUnconfirmedDialogue: async ({ projectId, checkpoint } = {}) => {
      if (!capabilities.unconfirmedDialogueResume) return cwFail('CREATOR_CAPABILITY_UNAVAILABLE', '当前宿主未启用未确认草稿继续编辑。');
      if (pendingColdOpens.has(projectId)) return cwFail('CREATOR_PROJECT_BUSY', '草稿重开结果待核对，请读取原项目状态，不会再次打开。', { unknown: true });
      let parsed;
      try { parsed = parseExactCheckpoint(checkpoint); }
      catch (error) { return { ok: false, error: cwNormalizeError(error, 'CREATOR_CHECKPOINT_INVALID') }; }
      if (parsed.projectId !== projectId || parsed.version !== 0) return cwFail('CREATOR_CHECKPOINT_INVALID', '继续编辑需要所选未确认草稿的完整项目头。');
      pendingColdOpens.set(projectId, { kind: 'dialogue', checkpoint: parsed });
      const result = await postJson('open-unconfirmed-dialogue', { projectId, checkpoint: parsed });
      if (!result.ok) {
        if (!result.error.unknown) pendingColdOpens.delete(projectId);
        return result;
      }
      if (!isUnconfirmedDialogueSnapshot(result.value, parsed)) return cwFail('CREATOR_RESULT_INVALID', '未读全所选草稿与原对话，请读取原项目状态或关闭。', { unknown: true });
      pendingColdOpens.delete(projectId);
      return result;
    },
    openProject: async ({ projectId, checkpoint } = {}) => {
      if (!capabilities.confirmedProjectOpen) return cwFail('CREATOR_CAPABILITY_UNAVAILABLE', '当前宿主未挂载已确认项目冷开');
      if (pendingColdOpens.has(projectId)) return cwFail('CREATOR_PROJECT_BUSY', '冷开结果待核对，请读取原项目状态，不会再次打开。', { unknown: true });
      let parsed;
      try { parsed = parseExactCheckpoint(checkpoint); }
      catch (error) { return { ok: false, error: cwNormalizeError(error, 'CREATOR_CHECKPOINT_INVALID') }; }
      if (parsed.projectId !== projectId) return cwFail('CREATOR_CHECKPOINT_INVALID', '项目与检查点不匹配');
      pendingColdOpens.set(projectId, { kind: 'confirmed', checkpoint: parsed });
      const result = await postJson('open-project', { projectId, checkpoint: parsed });
      if (!result.ok) {
        if (!result.error.unknown) pendingColdOpens.delete(projectId);
        return result;
      }
      if (!isConfirmedColdProjectSnapshot(result.value, parsed)) return invalidColdSnapshot(projectId, parsed);
      confirmedColdHeads.set(projectId, parsed);
      pendingColdOpens.delete(projectId);
      return result;
    },
    readProject: async projectId => {
      if (!cwNonEmptyText(projectId)) return cwFail('CREATOR_INPUT_INVALID', '缺少 projectId');
      const result = await postJson('read-project', { projectId });
      const pending = pendingColdOpens.get(projectId);
      const expected = pending?.checkpoint ?? confirmedColdHeads.get(projectId);
      if (pending?.kind === 'dialogue') {
        if (!result.ok) return result;
        const guide = await dialogueActions.readOpeningDialogue({ projectId,
          acceptGuide: guide => isUnconfirmedDialogueSnapshot({ ...result.value, guide }, expected) });
        if (!guide.ok) return guide;
        const value = { ...result.value, guide: guide.value.guide };
        if (!isUnconfirmedDialogueSnapshot(value, expected)) return cwFail('CREATOR_RESULT_INVALID', '原草稿重开状态仍未完整，保留核对入口。', { unknown: true });
        pendingColdOpens.delete(projectId);
        return Object.freeze({ ok: true, value });
      }
      if (!result.ok) return expected && result.error.code === 'CREATOR_RESULT_INVALID'
        ? invalidColdSnapshot(projectId, expected, result.error) : result;
      const value = result.value;
      if (expected || value?.readOnly === true) {
        const head = expected ?? value.state?.checkpoint;
        if (!isConfirmedColdProjectSnapshot(value, head)) return invalidColdSnapshot(projectId, head);
        confirmedColdHeads.set(projectId, head);
        pendingColdOpens.delete(projectId);
      }
      return checkApplyResultRead(result, projectId);
    },
    locateWork: ({ runtimeId, workId, sessionId } = {}) => {
      if (!capabilities.locateWork) return Promise.resolve(cwFail('CREATOR_CAPABILITY_UNAVAILABLE', '当前宿主未启用作品定位接口'));
      if (!cwNonEmptyText(runtimeId) || !cwNonEmptyText(workId)) {
        return Promise.resolve(cwFail('CREATOR_INPUT_INVALID', '定位当前作品需要准确 runtimeId 与 workId'));
      }
      const payload = { runtimeId, workId, ...(cwNonEmptyText(sessionId) ? { sessionId } : {}) };
      return postJson('locate-work', payload).then(result => {
        if (result.ok && runtimeId === 'dsh-tavern' && result.value?.projectId) currentProjects.add(result.value.projectId);
        return result;
      });
    },
    createBlankWork: ({ runtimeId } = {}) => {
      if (!capabilities.createBlankWork) return Promise.resolve(cwFail('CREATOR_CAPABILITY_UNAVAILABLE', '当前宿主未启用新建空白作品接口'));
      if (!cwNonEmptyText(runtimeId) || !runtimeIds.includes(runtimeId)) {
        return Promise.resolve(cwFail('CREATOR_INPUT_INVALID', '当前运行系统不支持新建空白作品'));
      }
      return postJson('create-blank-work', { runtimeId });
    },
    createGuidedBlankWork: ({ runtimeId } = {}) => {
      if (!capabilities.openingGuide) return Promise.resolve(guideUnavailable());
      if (runtimeId !== 'dsh-tavern') return Promise.resolve(cwFail('CREATOR_INPUT_INVALID', '新作引导只支持已公告的 Agent-Tavern 运行系统。'));
      return postJson('create-guided-blank-work', { runtimeId });
    },
    readOpeningGuide: async ({ projectId } = {}) => {
      if (!capabilities.openingGuide && !capabilities.openingDialogue && !capabilities.confirmedProjectOpen) return guideUnavailable();
      if (!cwNonEmptyText(projectId)) return cwFail('CREATOR_INPUT_INVALID', '缺少 projectId');
      const attempt = openingGuideRecovery.get(projectId);
      const res = capabilities.openingDialogue ? await dialogueActions.readOpeningDialogue({ projectId })
        : await postJson('read-opening-guide', { projectId });
      if (!res.ok) return res;
      const guide = res.value?.guide;
      if (capabilities.openingDialogue && guide?.phase !== undefined) return res;
      if (!cwIsObject(guide) || !(guide.question === null || validGuideQuestion(guide.question))
        || ![guide.brief, guide.answer].every(value => value === null || cwNonEmptyText(value))
        || typeof guide.drafted !== 'boolean' || typeof guide.busy !== 'boolean') {
        return cwFail('CREATOR_RESULT_INVALID', '制作助手没有返回有效的原问答状态。');
      }
      if ((readOnlyProjects.has(projectId) || guide.recovered === true) && (!readOnlyProjects.has(projectId)
        || guide.recovered !== true || guide.brief !== null
        || guide.question !== null || guide.answer !== null || !guide.drafted || guide.busy
        || !Array.isArray(guide.persistedAuthorInputs) || !guide.persistedAuthorInputs.every(row =>
          cwIsObject(row) && typeof row.text === 'string' && cwNonEmptyText(row.mode)))) {
        return cwFail('CREATOR_RESULT_INVALID', '冷项目没有返回有效的持久作者输入。');
      }
      // Only a read started after an uncertain brief can prove its original question.
      // Reading an old question after an uncertain answer is never proof that it is safe to answer again.
      if (attempt?.kind === 'unknown' && attempt.replyTo === null && openingGuideRecovery.get(projectId) === attempt
        && guide.brief === attempt.text && guide.question && guide.answer === null && !guide.busy && !guide.drafted) {
        rememberGuideTurn(projectId, null);
        openingGuideRecovery.set(projectId, { kind: 'question-recovered', replyTo: guide.question.id });
      }
      return res;
    },
    hasLockedOpeningGuide: guideTurnLocked,
    submitOpeningGuide: async ({ projectId, text, replyTo } = {}) => {
      if (!capabilities.openingGuide) return guideUnavailable();
      if (!cwNonEmptyText(projectId) || typeof text !== 'string' || !text.trim()
        || (replyTo !== undefined && !cwNonEmptyText(replyTo))) return cwFail('CREATOR_INPUT_INVALID', '请输入作品想法或回答当前问题。');
      if (openingGuideInFlight.has(projectId)) return cwFail('CREATOR_PROJECT_BUSY', '制作助手正在等原请求回执。');
      const turn = replyTo ?? null;
      if (guideTurnLocked(projectId, turn)) return cwFail('DSHT_OPENING_GUIDE_TURN', '上一次作者请求已经派发或结果未明，不会再次发送。');
      if (spentOpeningGuideTurns.get(projectId)?.has(turn)) return cwFail('DSHT_OPENING_GUIDE_TURN', '这一步已完成，请重新读取原制作助手的状态。');
      const sentText = text.trim();
      const markUnknown = () => openingGuideRecovery.set(projectId, { kind: 'unknown', replyTo: turn, text: sentText });
      openingGuideInFlight.add(projectId);
      try {
        const res = await postJson('submit-opening-guide', { projectId, text: sentText, ...(replyTo !== undefined ? { replyTo } : {}) });
        if (!res.ok) {
          if (res.error.unknown || !guideDefinitelyNotDispatched.has(res.error.code)) markUnknown();
          return res;
        }
        const result = res.value;
        rememberGuideTurn(projectId, turn);
        if (result?.kind === 'question' && replyTo === undefined && validGuideQuestion(result.question)) return res;
        if (result?.kind === 'proposal') {
          try { if (parseExactBinding(result.proposal?.binding).projectId === projectId) return res; } catch { /* Bad author receipt, never resubmit. */ }
        }
        markUnknown();
        return cwFail('CREATOR_RESULT_INVALID', '作者回执无法识别，已停止本项目的重复发送。');
      } finally { openingGuideInFlight.delete(projectId); }
    },
    subscribeCurrentAuthor: currentAuthors.subscribeCurrentAuthor,
    hasPendingCurrentAuthor: currentAuthors.hasPendingCurrentAuthor,
    pendingCurrentAuthor: currentAuthors.pendingCurrentAuthor,
    stopCurrentAuthor: currentAuthors.stopCurrentAuthor,
    readCurrentAuthor: currentAuthors.readCurrentAuthor,
    openingDiagnosisDispatch: projectId => diagnosisDispatched.get(projectId) ?? null,
    diagnoseOpening: async ({ projectId, text } = {}) => {
      if (!capabilities.openingDiagnosis) return diagnosisUnavailable();
      if (!cwNonEmptyText(projectId) || typeof text !== 'string' || !text.trim()) return cwFail('CREATOR_INPUT_INVALID', '请填写当前开场想检查的问题。');
      if (diagnosisDispatched.has(projectId)) return cwFail('DSHT_CREATOR_OWNER_MODEL', '本项目的开场诊断已派发，请读取原结果。');
      diagnosisDispatched.set(projectId, 'pending');
      const res = await currentAuthors.run(projectId, 'current-diagnosis', () => postJson('diagnose-opening', { projectId, text: text.trim() }));
      if (!res.ok) {
        if (!res.error.unknown && (guideDefinitelyNotDispatched.has(res.error.code) || res.error.code === 'DSHT_OPENING_DIAGNOSIS_UNAVAILABLE')) {
          diagnosisDispatched.delete(projectId);
        } else diagnosisDispatched.set(projectId, 'locked');
        return res;
      }
      if (!validDiagnosis(res.value, res.value?.proposal?.binding, projectId)) {
        diagnosisDispatched.set(projectId, 'locked');
        return cwFail('CREATOR_RESULT_INVALID', '诊断回执缺原文引句或不对应当前提案，未显示。');
      }
      diagnosisDispatched.set(projectId, 'accepted');
      return res;
    },
    readOpeningDiagnosis: async ({ projectId } = {}) => {
      if (!capabilities.openingDiagnosis) return diagnosisUnavailable();
      if (!cwNonEmptyText(projectId)) return cwFail('CREATOR_INPUT_INVALID', '缺少 projectId');
      const res = await postJson('read-opening-diagnosis', { projectId });
      if (!res.ok) return res;
      const diagnosis = res.value?.diagnosis;
      if (diagnosis === null) return res;
      if (!validDiagnosis(diagnosis, diagnosis?.binding, projectId)) return cwFail('CREATOR_RESULT_INVALID', '诊断记录不对应当前项目。');
      if (diagnosisDispatched.get(projectId) !== 'pending') diagnosisDispatched.set(projectId, 'accepted');
      return res;
    },
    enterAuthorWorkbench: ({ projectId, checkpoint } = {}) => {
      try {
        const parsed = parseExactCheckpoint(checkpoint);
        if (projectId !== parsed.projectId) return Promise.resolve(cwFail('CREATOR_CHECKPOINT_INVALID', '项目与检查点不匹配'));
        return postJson('enter', { projectId, checkpoint: parsed });
      } catch (error) {
        return Promise.resolve({ ok: false, error: cwNormalizeError(error, 'CREATOR_CHECKPOINT_INVALID') });
      }
    },
    authorWorkbenchGetState: async ({ projectId } = {}) => {
      if (!cwNonEmptyText(projectId)) return cwFail('CREATOR_INPUT_INVALID', '缺少 projectId');
      const result = await postJson('state', { projectId });
      const pending = pendingColdOpens.get(projectId);
      const expected = confirmedColdHeads.get(projectId) ?? pending?.checkpoint;
      if (pending?.kind === 'dialogue') {
        if (!result.ok) return result;
        const guide = await dialogueActions.readOpeningDialogue({ projectId,
          acceptGuide: guide => isUnconfirmedDialogueSnapshot({ ...result.value, guide }, expected) });
        if (!guide.ok) return guide;
        pendingColdOpens.delete(projectId);
        return Object.freeze({ ok: true, value: { ...result.value, guide: guide.value.guide } });
      }
      if (!result.ok && expected && result.error.code === 'CREATOR_RESULT_INVALID') {
        return invalidColdSnapshot(projectId, expected, result.error);
      }
      if (result.ok && (expected || result.value?.readOnly === true)
        && !isConfirmedColdProjectSnapshot(result.value, expected ?? result.value.state?.checkpoint)) {
        return invalidColdSnapshot(projectId, expected ?? result.value.state?.checkpoint);
      }
      return checkApplyResultRead(result, projectId);
    },
    proposeAuthorWorkbench: input => {
      try {
        const payload = buildAuthorProposalPayload({ ...input, modelProposalAllowed: capabilities.modelProposal });
        return payload.mode === 'model' && currentProjects.has(payload.projectId) ? currentAuthors.run(payload.projectId, 'current-proposal', () => postJson('propose', payload)) : postJson('propose', payload);
      } catch (error) {
        return Promise.resolve({ ok: false, error: cwNormalizeError(error, 'CREATOR_INPUT_INVALID') });
      }
    },
    reviseAuthorWorkbench: ({ projectId, binding, changes } = {}) => {
      try {
        if (!cwNonEmptyText(projectId)) return Promise.resolve(cwFail('CREATOR_INPUT_INVALID', '缺少 projectId'));
        const parsedBinding = parseExactBinding(binding);
        if (!Array.isArray(changes)) return Promise.resolve(cwFail('CREATOR_INPUT_INVALID', '修订内容无效'));
        const typed = changes.map(cwParseChangeRow);
        return postJson('revise', { projectId, binding: parsedBinding, changes: typed });
      } catch (error) {
        return Promise.resolve({ ok: false, error: cwNormalizeError(error, 'CREATOR_INPUT_INVALID') });
      }
    },
    rejectAuthorWorkbench: ({ projectId, binding, reason } = {}) => {
      try {
        if (!cwNonEmptyText(projectId) || typeof reason !== 'string' || !reason.trim()) {
          return Promise.resolve(cwFail('CREATOR_INPUT_INVALID', '拒绝提案需要非空原因'));
        }
        return postJson('reject', { projectId, binding: parseExactBinding(binding), reason: reason.trim() });
      } catch (error) {
        return Promise.resolve({ ok: false, error: cwNormalizeError(error, 'CREATOR_INPUT_INVALID') });
      }
    },
    confirmAuthorWorkbench: ({ projectId, binding, requestId } = {}) => {
      try {
        if (!cwNonEmptyText(projectId) || !cwNonEmptyText(requestId)) {
          return Promise.resolve(cwFail('CREATOR_INPUT_INVALID', '确认提案需要 projectId 与 requestId'));
        }
        return postJson('confirm', { projectId, binding: parseExactBinding(binding), requestId });
      } catch (error) {
        return Promise.resolve({ ok: false, error: cwNormalizeError(error, 'CREATOR_BINDING_INVALID') });
      }
    },
    reconcileAuthorWorkbench: ({ projectId } = {}) => cwNonEmptyText(projectId)
      ? postJson('reconcile', { projectId })
      : Promise.resolve(cwFail('CREATOR_INPUT_INVALID', '缺少 projectId')),
    pendingAuthorClose: projectId => authorCloses.get(projectId)?.view ?? null,
    canQueryAuthorClose: projectId => capabilities.closeOutcomeQuery === true && closeTargets.has(projectId),
    async readAuthorClose({ projectId } = {}) {
      const attempt = authorCloses.get(projectId);
      if (!attempt) return cwFail('CREATOR_CLOSE_NOT_REQUESTED', '当前项目没有待核对的原关闭请求。');
      if (attempt.inFlight) return closeBlocked();
      attempt.inFlight = true;
      attempt.view = Object.freeze({ request: attempt.request, outcome: null });
      try {
        const res = await postJson('close-outcome', { projectId, closeRequest: attempt.request });
        if (!res.ok) return res;
        let outcome;
        try { outcome = cwCreatorCloseOutcome(res.value, attempt.request); }
        catch (error) { return cwFail(error.code ?? 'CREATOR_RESULT_INVALID', error.message, { unknown: true }); }
        attempt.view = Object.freeze({ request: attempt.request, outcome });
        return Object.freeze({ ok: true, value: outcome });
      } finally { attempt.inFlight = false; }
    },
    closeAuthorWorkbench: async ({ projectId } = {}) => {
      if (!cwNonEmptyText(projectId)) return cwFail('CREATOR_INPUT_INVALID', '缺少 projectId');
      let attempt = authorCloses.get(projectId);
      if (attempt && (attempt.inFlight || attempt.view.outcome?.state !== 'succeeded')) return closeBlocked();
      if (!attempt && capabilities.closeOutcomeQuery && closeTargets.has(projectId)) {
        let request;
        try { request = cwCreatorCloseRequest({ owner: capabilities.closeOwner, requestId: globalThis.crypto.randomUUID(), target: closeTargets.get(projectId) }, projectId); }
        catch (error) { return cwFail(error.code ?? 'CREATOR_INPUT_INVALID', error.message); }
        attempt = { request, inFlight: false, view: Object.freeze({ request, outcome: null }) };
        authorCloses.set(projectId, attempt);
      }
      if (attempt) { attempt.inFlight = true; attempt.view = Object.freeze({ request: attempt.request, outcome: null }); }
      try {
        const result = await postJson('close', { projectId, ...(attempt ? { closeRequest: attempt.request } : {}) });
        if (!result.ok) return result;
        if (result.value?.closed !== true) return cwFail('CREATOR_RESULT_INVALID', '未收到明确关闭回执；原工作台与输入保留。', { unknown: true });
        pendingColdOpens.delete(projectId); confirmedColdHeads.delete(projectId);
        authorCloses.delete(projectId); closeTargets.delete(projectId);
        return result;
      } finally { if (attempt) attempt.inFlight = false; }
    },
    applyConfirmed: async ({ projectId, checkpoint, origin } = {}) => {
      if (!capabilities.publication) return cwFail('CREATOR_PUBLICATION_UNAVAILABLE', '当前宿主未挂载原生发布端口');
      let parsed;
      try { parsed = parseExactCheckpoint(checkpoint); } catch (error) { return { ok: false, error: cwNormalizeError(error, 'CREATOR_CHECKPOINT_INVALID') }; }
      if (projectId !== parsed.projectId) return cwFail('CREATOR_CHECKPOINT_INVALID', '项目与检查点不匹配');
      if (dispatchedApply.has(projectId)) {
        return cwFail('DSH_AUTHOR_ALREADY_DISPATCHED', '该项目已派发过原生应用，禁止重复派发，请先核对现场');
      }
      dispatchedApply.add(projectId);
      applyResultAttempts.set(projectId, { projectId, checkpoint: parsed, origin: applyOrigin(origin), succeeded: false });
      const res = await postJson('apply', { projectId, checkpoint: parsed });
      if (!res.ok) {
        if (!res.error?.unknown && (
          PRE_DISPATCH_APPLY_CODES.has(res.error?.code)
          || (res.error?.code === 'CREATOR_ORIGIN_READ_FAILED' && res.error?.commitStatus === 'not_committed')
        )) {
          dispatchedApply.delete(projectId);
          applyResultAttempts.delete(projectId);
        }
        return res;
      }
      if (res.value?.applied !== true || !cwNonEmptyText(res.value?.workId)) {
        return cwFail('CREATOR_RESULT_INVALID', '原生应用未返回有效副本身份');
      }
      if (cwIsObject(origin) && cwNonEmptyText(origin.workId) && res.value.workId === origin.workId) {
        return cwFail('CREATOR_APPLY_ORIGIN_COLLISION', '原生应用返回的副本标识与当前原卡重合，已拒绝采用。');
      }
      applyResultAttempts.get(projectId).succeeded = true;
      return res;
    },
    downloadConfirmed: async ({ projectId, checkpoint } = {}) => {
      if (readOnlyProjects.has(projectId)) return readOnlyFailure();
      if (!capabilities.publication) return cwFail('CREATOR_PUBLICATION_UNAVAILABLE', '当前宿主未挂载原生导出端口');
      let parsed;
      try { parsed = parseExactCheckpoint(checkpoint); } catch (error) { return { ok: false, error: cwNormalizeError(error, 'CREATOR_CHECKPOINT_INVALID') }; }
      if (projectId !== parsed.projectId) return cwFail('CREATOR_CHECKPOINT_INVALID', '项目与检查点不匹配');
      let response;
      try {
        response = await fetchImpl(`${endpoint}/download`, {
          method: 'POST',
          credentials: 'same-origin',
          cache: 'no-store',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ projectId, checkpoint: parsed }),
        });
      } catch (error) {
        return cwFail('CREATOR_TRANSPORT_FAILED', error?.message || '导出请求失败');
      }
      if (!response.ok) {
        let body = null;
        try { body = await response.json(); } catch { body = null; }
        return { ok: false, error: cwNormalizeError(body?.error ?? body, `HTTP_${response.status}`, `导出返回 HTTP ${response.status}`) };
      }
      const contentType = response.headers?.get?.('content-type') || 'application/octet-stream';
      const disposition = response.headers?.get?.('content-disposition') || '';
      const filenameMatch = /filename\*?=(?:UTF-8''|")?([^";\r\n]+)/i.exec(disposition);
      const filename = filenameMatch ? decodeURIComponent(filenameMatch[1].replace(/"$/, '')) : `${projectId}.dshcard`;
      let buffer;
      try { buffer = await response.arrayBuffer(); }
      catch (error) { return cwFail('CREATOR_TRANSPORT_FAILED', error?.message || '导出内容读取失败'); }
      const bytes = new Uint8Array(buffer);
      if (bytes.byteLength === 0) return cwFail('CREATOR_EXPORT_EMPTY', '导出的作品包为空');
      return Object.freeze({ ok: true, value: Object.freeze({ bytes, contentType, filename, size: bytes.byteLength }) });
    },
    previewConfirmed: async ({ projectId, checkpoint, expectedWorkId, origin } = {}) => {
      if (!capabilities.publication) return cwFail('CREATOR_PUBLICATION_UNAVAILABLE', '当前宿主未挂载试玩副本解析端口');
      let parsed;
      try { parsed = parseExactCheckpoint(checkpoint); } catch (error) { return { ok: false, error: cwNormalizeError(error, 'CREATOR_CHECKPOINT_INVALID') }; }
      if (projectId !== parsed.projectId) return cwFail('CREATOR_CHECKPOINT_INVALID', '项目与检查点不匹配');
      const previewKey = previewKeyOf(projectId, parsed);
      const recoveryKey = capabilities.recoverPreview ? recoveryKeyOf(projectId, parsed, { expectedWorkId, origin }) : null;
      if (previewKey && previewReceipts.has(previewKey)) {
        return Object.freeze({ ok: true, value: previewReceipts.get(previewKey) });
      }
      if (previewKey && dispatchedPreview.has(previewKey)) {
        return cwFail('CREATOR_PREVIEW_DISPATCHED', '该项目试玩档已派发，请核对原回执，禁止重复开局', {
          unknown: true,
          commitStatus: 'unknown',
        });
      }
      if (previewKey) dispatchedPreview.add(previewKey);
      const res = await postJson('preview', { projectId, checkpoint: parsed });
      if (!res.ok) {
        if (recoveryKey && res.error?.unknown === true) unknownPreviews.set(recoveryKey, { checking: false });
        if (previewKey && !res.error?.unknown && (
          PRE_DISPATCH_PREVIEW_CODES.has(res.error?.code)
          || (res.error?.code === 'CREATOR_ORIGIN_READ_FAILED' && res.error?.commitStatus === 'not_committed')
        )) {
          dispatchedPreview.delete(previewKey);
        }
        return res;
      }
      const target = res.value;
      if (!cwIsObject(target) || !cwNonEmptyText(target.runtimeId) || !cwNonEmptyText(target.workId)) {
        return cwFail('CREATOR_RESULT_INVALID', '试玩副本目标无效，缺少准确 runtimeId 或 workId');
      }
      if (cwNonEmptyText(expectedWorkId) && target.workId !== expectedWorkId) {
        return cwFail('CREATOR_PREVIEW_WORK_MISMATCH', `试玩副本标识（${target.workId}）与已应用独立副本（${expectedWorkId}）不一致，已拒绝打开。`);
      }
      if (cwIsObject(origin) && (
        (origin.runtimeId === target.runtimeId && origin.workId === target.workId)
        || (target.intent === 'resume' && cwNonEmptyText(origin.sessionId) && origin.sessionId === target.sessionId)
      )) {
        return cwFail('CREATOR_PREVIEW_ORIGIN_COLLISION', '试玩回执与当前原档作品或原会话重合，来源、返回档与发布副本不可互换，已拒绝打开。');
      }
      if (target.intent === 'resume') {
        if (!cwNonEmptyText(target.sessionId)) {
          return cwFail('CREATOR_RESULT_INVALID', '试玩副本以 resume 返回时必须携带准确 sessionId');
        }
        const value = Object.freeze({
          runtimeId: target.runtimeId,
          workId: target.workId,
          sessionId: target.sessionId,
          intent: 'resume',
          ...(cwNonEmptyText(target.title) ? { title: target.title } : {}),
        });
        if (previewKey) previewReceipts.set(previewKey, value);
        return Object.freeze({ ok: true, value });
      }
      if (target.intent === 'new') {
        if (target.sessionId !== undefined && target.sessionId !== null) {
          return cwFail('CREATOR_RESULT_INVALID', '试玩副本以 new 返回时不得携带 sessionId');
        }
        if (previewKey) dispatchedPreview.delete(previewKey);
        return Object.freeze({
          ok: true,
          value: Object.freeze({
            runtimeId: target.runtimeId,
            workId: target.workId,
            intent: 'new',
            ...(cwNonEmptyText(target.title) ? { title: target.title } : {}),
          }),
        });
      }
      return cwFail('CREATOR_RESULT_INVALID', '试玩副本目标无效，仅接受绑定原会话（intent: resume + sessionId）或新会话目标（intent: new）');
    },
  });
}

export function createRemoteCreatorWorkbenchService(remoteHost, options = {}) {
  if (!cwIsObject(remoteHost) || typeof remoteHost.listProjects !== 'function') return null;
  const runtimeIds = Array.isArray(options.runtimeIds) && options.runtimeIds.length
    ? Object.freeze([...new Set(options.runtimeIds.filter(cwNonEmptyText))])
    : Object.freeze(['dsh-tavern']);
  const capabilities = Object.freeze({
    locateWork: false,
    modelProposal: options.modelProposal === true,
    createBlankWork: false,
    publication: false,
  });

  async function call(method, args = []) {
    if (typeof remoteHost[method] !== 'function') {
      return cwFail('CREATOR_CAPABILITY_UNAVAILABLE', `当前宿主未提供 ${method}`);
    }
    try {
      const raw = args.length === 0 ? await remoteHost[method]() : await remoteHost[method](...args);
      return cwParseEnvelope(raw);
    } catch (error) {
      return Object.freeze({
        ok: false,
        error: cwNormalizeError(error?.details ?? error, 'CREATOR_PANEL_HOST_UNAVAILABLE', error?.message || '工坊远端调用失败'),
      });
    }
  }

  return Object.freeze({
    kind: 'remote',
    runtimeIds,
    capabilities,
    supportsRuntime: runtimeId => runtimeIds.includes(runtimeId),
    hasDispatchedApply: () => false,
    hasDispatchedPreview: () => false,
    getCachedPreview: () => null,
    listProjects: () => call('listProjects', []),
    readProject: async projectId => {
      if (!cwNonEmptyText(projectId)) return cwFail('CREATOR_INPUT_INVALID', '缺少 projectId');
      const detail = await call('readProject', [{ projectId }]);
      if (!detail.ok) return detail;
      const project = cwIsObject(detail.value?.project) ? detail.value.project : detail.value;
      let checkpoint = detail.value?.checkpoint ?? project?.checkpoint ?? null;
      let handoff = null;
      if (!checkpoint && typeof remoteHost.readProjectHandoff === 'function') {
        const handoffRes = await call('readProjectHandoff', [{ projectId }]);
        if (handoffRes.ok && cwIsObject(handoffRes.value)) {
          handoff = handoffRes.value;
          if (cwIsObject(handoffRes.value.checkpoint)) checkpoint = handoffRes.value.checkpoint;
        }
      }
      return Object.freeze({
        ok: true,
        value: Object.freeze({
          ...(cwIsObject(detail.value) ? detail.value : {}),
          projectId: project?.projectId ?? projectId,
          title: project?.title ?? detail.value?.title ?? projectId,
          checkpoint,
          ...(handoff ? { handoff } : {}),
        }),
      });
    },
    locateWork: () => Promise.resolve(cwFail('CREATOR_CAPABILITY_UNAVAILABLE', '当前宿主仅挂载项目读写，尚未挂载游玩定位接口')),
    createBlankWork: () => Promise.resolve(cwFail('CREATOR_CAPABILITY_UNAVAILABLE', '当前宿主尚未挂载空白建卡接口')),
    enterAuthorWorkbench: ({ projectId, checkpoint } = {}) => {
      try {
        const parsed = parseExactCheckpoint(checkpoint);
        if (projectId !== parsed.projectId) return Promise.resolve(cwFail('CREATOR_CHECKPOINT_INVALID', '项目与检查点不匹配'));
        return call('enterAuthorWorkbench', [{ projectId, checkpoint: parsed }]);
      } catch (error) {
        return Promise.resolve({ ok: false, error: cwNormalizeError(error, 'CREATOR_CHECKPOINT_INVALID') });
      }
    },
    authorWorkbenchGetState: ({ projectId } = {}) => cwNonEmptyText(projectId)
      ? call('authorWorkbenchGetState', [{ projectId }])
      : Promise.resolve(cwFail('CREATOR_INPUT_INVALID', '缺少 projectId')),
    proposeAuthorWorkbench: input => {
      try {
        const payload = buildAuthorProposalPayload({ ...input, modelProposalAllowed: capabilities.modelProposal });
        return call('proposeAuthorWorkbench', [payload]);
      } catch (error) {
        return Promise.resolve({ ok: false, error: cwNormalizeError(error, 'CREATOR_INPUT_INVALID') });
      }
    },
    reviseAuthorWorkbench: ({ projectId, binding, changes } = {}) => {
      try {
        if (!cwNonEmptyText(projectId)) return Promise.resolve(cwFail('CREATOR_INPUT_INVALID', '缺少 projectId'));
        const parsedBinding = parseExactBinding(binding);
        if (!Array.isArray(changes)) return Promise.resolve(cwFail('CREATOR_INPUT_INVALID', '修订内容无效'));
        return call('reviseAuthorWorkbench', [{ projectId, binding: parsedBinding, changes: changes.map(cwParseChangeRow) }]);
      } catch (error) {
        return Promise.resolve({ ok: false, error: cwNormalizeError(error, 'CREATOR_INPUT_INVALID') });
      }
    },
    rejectAuthorWorkbench: ({ projectId, binding, reason } = {}) => {
      try {
        if (!cwNonEmptyText(projectId) || typeof reason !== 'string' || !reason.trim()) {
          return Promise.resolve(cwFail('CREATOR_INPUT_INVALID', '拒绝提案需要非空原因'));
        }
        return call('rejectAuthorWorkbench', [{ projectId, binding: parseExactBinding(binding), reason: reason.trim() }]);
      } catch (error) {
        return Promise.resolve({ ok: false, error: cwNormalizeError(error, 'CREATOR_INPUT_INVALID') });
      }
    },
    confirmAuthorWorkbench: ({ projectId, binding, requestId } = {}) => {
      try {
        if (!cwNonEmptyText(projectId) || !cwNonEmptyText(requestId)) {
          return Promise.resolve(cwFail('CREATOR_INPUT_INVALID', '确认提案需要 projectId 与 requestId'));
        }
        return call('confirmAuthorWorkbench', [{ projectId, binding: parseExactBinding(binding), requestId }]);
      } catch (error) {
        return Promise.resolve({ ok: false, error: cwNormalizeError(error, 'CREATOR_BINDING_INVALID') });
      }
    },
    reconcileAuthorWorkbench: ({ projectId } = {}) => cwNonEmptyText(projectId)
      ? call('reconcileAuthorWorkbench', [{ projectId }])
      : Promise.resolve(cwFail('CREATOR_INPUT_INVALID', '缺少 projectId')),
    closeAuthorWorkbench: ({ projectId } = {}) => cwNonEmptyText(projectId)
      ? call('closeAuthorWorkbench', [{ projectId }])
      : Promise.resolve(cwFail('CREATOR_INPUT_INVALID', '缺少 projectId')),
    applyConfirmed: () => Promise.resolve(cwFail('CREATOR_PUBLICATION_UNAVAILABLE', '当前宿主尚未挂载原生发布端口')),
    downloadConfirmed: () => Promise.resolve(cwFail('CREATOR_PUBLICATION_UNAVAILABLE', '当前宿主尚未挂载原生导出端口')),
    previewConfirmed: () => Promise.resolve(cwFail('CREATOR_PUBLICATION_UNAVAILABLE', '当前宿主尚未挂载试玩副本解析端口')),
  });
}

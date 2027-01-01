import { projectFailure } from './creator-public-view.mjs';

export const CREATOR_DOCUMENT_PUBLIC_VIEW_CONTRACT = 'creator-document-public-view@1';
const contract = CREATOR_DOCUMENT_PUBLIC_VIEW_CONTRACT;
const methods = ['getState', 'propose', 'revise', 'reject', 'confirm', 'reconcile'];
const statuses = ['idle', 'model_pending', 'proposal_ready', 'saving', 'commit_unknown', 'closing', 'closed'];
const stages = new Set(['getState', 'propose', 'revise', 'reject', 'confirm', 'reconcile', 'close', 'network', 'http',
  'panel', 'proposal', 'save', 'preflight', 'project_commit', 'unknown', 'request', 'model', 'candidate', 'postcheck']);
const localErrors = Object.freeze({
  REQUEST_INVALID: '作者提案格式无效；请核对模式和字段。',
  SELECTION_INVALID: '字段选择无效；请重新选择允许编辑的字段。',
  CHANGES_INVALID: '字段变化格式无效；请核对新值。',
  FIELD_NOT_ALLOWED: '字段未注册，不能编辑。',
  CONSUMER_UNVERIFIED: '字段消费者尚未验证，不能编辑。',
  TYPE_MISMATCH: '新值类型与字段声明不符。',
  DATA_INVALID: '新值必须是有效的 JSON 数据。',
  PROPOSAL_INVALID: '提案格式无效；请重新读取状态。',
  PROPOSAL_JSON_INVALID: '提案不是有效的 JSON；请重新读取状态。',
  AUTHOR_MODEL_FAILED: '本次制作未完成；原草稿保留，可手工修订、确认或拒绝，不会再次请求模型。',
  STALE_RESPONSE: '迟到结果已失效；请读取当前状态。',
  VIEW_INVALID: '公开状态不完整或不一致；请停止当前面板并由宿主重建。',
});
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const hash = /^[0-9a-f]{64}$/;
const bindingKeys = ['projectId', 'sessionId', 'requestId', 'proposalId', 'baseVersion', 'baseCandidateSha256',
  'profileSha256', 'sourceArchiveDigest', 'changesDigest', 'digest'];
function requireValue(ok) { if (!ok) throw new Error('invalid document view'); }
function object(value) { requireValue(value !== null && typeof value === 'object' && !Array.isArray(value)); return value; }
function text(value) { requireValue(typeof value === 'string'); return value; }
function integer(value) { requireValue(Number.isSafeInteger(value) && value >= 0); return value; }
function bool(value) { requireValue(typeof value === 'boolean'); return value; }
function scalar(value) {
  requireValue(value === null || typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value)));
  return value;
}
function choice(value, choices) { requireValue(choices.includes(value)); return value; }
function id(value) { requireValue(typeof value === 'string' && uuid.test(value)); return value; }
function digest(value) { requireValue(typeof value === 'string' && hash.test(value)); return value; }
function array(value, project) { requireValue(Array.isArray(value)); return value.map(project); }
function strings(value) {
  const out = array(value, text);
  requireValue(new Set(out).size === out.length);
  return out;
}
function binding(value) {
  object(value);
  return Object.fromEntries(bindingKeys.map((key, index) => [key, index < 4 ? id(value[key]) : index === 4 ? integer(value[key]) : digest(value[key])]));
}
function candidate(value) { object(value); return { bytes: integer(value.bytes), sha256: digest(value.sha256) }; }
function checkpoint(value) {
  object(value);
  return { projectId: id(value.projectId), sequence: integer(value.sequence), headSha256: digest(value.headSha256),
    version: integer(value.version), candidateSha256: digest(value.candidateSha256) };
}
function changes(value) {
  const seen = new Set();
  return array(value, item => {
    object(item);
    const fieldId = text(item.fieldId);
    requireValue(fieldId !== '' && !seen.has(fieldId)); seen.add(fieldId);
    return { op: choice(item.op, ['set-value']), fieldId, value: scalar(item.value) };
  });
}
function proposal(value) {
  if (value === null) return null;
  object(value);
  return { binding: binding(value.binding), changes: changes(value.changes), targetSelection: strings(value.targetSelection),
    changed: bool(value.changed), differences: array(value.differences, item => {
      object(item);
      return { fieldId: text(item.fieldId), before: scalar(item.before), after: scalar(item.after) };
    }), applied: choice(value.applied, [false]), runtimeVerified: choice(value.runtimeVerified, [false]) };
}
function commit(value) {
  object(value);
  return { binding: binding(value.binding), changes: changes(value.changes), authorInput: text(value.authorInput),
    version: integer(value.version), candidate: candidate(value.candidate) };
}
function records(value) {
  object(value);
  return {
    explicit: array(value.explicit, item => {
      object(item);
      return { requestId: id(item.requestId), sessionId: id(item.sessionId), text: text(item.text),
        mode: choice(item.mode, ['author', 'preserve', 'model']), targetSelection: strings(item.targetSelection) };
    }),
    suggestions: array(value.suggestions, item => {
      object(item);
      return { binding: binding(item.binding), changes: changes(item.changes), origin: choice(item.origin, ['author', 'model']),
        phase: choice(item.phase, ['initial', 'revision']), status: choice(item.status, ['inactive', 'pending', 'revised', 'superseded', 'rejected', 'confirmed']) };
    }),
    rejected: array(value.rejected, item => {
      object(item);
      return { binding: binding(item.binding), changes: changes(item.changes), reason: text(item.reason) };
    }),
    confirmed: array(value.confirmed, commit),
  };
}
function registry(value) {
  const seen = new Set();
  return array(value, item => {
    object(item); object(item.consumer);
    const fieldId = text(item.fieldId);
    requireValue(fieldId !== '' && !seen.has(fieldId)); seen.add(fieldId);
    const type = choice(item.type, ['string', 'number', 'boolean', 'null']);
    const operations = array(item.operations, op => choice(op, ['set-value']));
    const consumer = { status: choice(item.consumer.status, ['verified', 'pending', 'unsupported']), evidence: text(item.consumer.evidence) };
    const result = { fieldId, pointer: text(item.pointer), type, operations, consumer, impact: text(item.impact) };
    if (consumer.status === 'verified' && operations.includes('set-value') && Object.hasOwn(item, 'currentValue')) {
      const currentValue = scalar(item.currentValue);
      requireValue((currentValue === null ? 'null' : typeof currentValue) === type);
      result.currentValue = currentValue;
    }
    return result;
  });
}
function project(value) {
  object(value); object(value.compatibility);
  const result = {
    projectId: id(value.projectId), sourceId: text(value.sourceId), profileId: text(value.profileId),
    profileSha256: digest(value.profileSha256), sourceArchiveDigest: digest(value.sourceArchiveDigest),
    sourceManifestDigest: digest(value.sourceManifestDigest), checkpoint: checkpoint(value.checkpoint),
    version: integer(value.version), candidate: candidate(value.candidate), registry: registry(value.registry),
    compatibility: { supported: strings(value.compatibility.supported), unsupported: strings(value.compatibility.unsupported) },
    authorRecords: records(value.authorRecords), applied: choice(value.applied, [false]), runtimeVerified: choice(value.runtimeVerified, [false]),
  };
  requireValue(result.checkpoint.projectId === result.projectId && result.checkpoint.version === result.version
    && result.checkpoint.candidateSha256 === result.candidate.sha256);
  return result;
}
function sessionState(value) {
  const result = { ...project(value), sessionId: id(value.sessionId), status: choice(value.status, statuses),
    proposal: proposal(value.proposal), lastFailure: value.lastFailure === null ? null : projectCreatorDocumentFailure(object(value.lastFailure)),
    uncertainty: value.uncertainty === null ? null : { sequence: integer(object(value.uncertainty).sequence) } };
  if (result.proposal) {
    const bound = result.proposal.binding;
    requireValue(bound.projectId === result.projectId && bound.sessionId === result.sessionId
      && bound.profileSha256 === result.profileSha256 && bound.sourceArchiveDigest === result.sourceArchiveDigest
      && bound.baseVersion === result.version && bound.baseCandidateSha256 === result.candidate.sha256);
  }
  return result;
}

export function projectCreatorDocumentFailure(error, context) {
  const code = typeof error?.code === 'string' ? error.code : '';
  const stage = stages.has(error?.stage) ? error.stage : 'unknown';
  if (Object.hasOwn(localErrors, code)) {
    const commitStatus = ['unknown', 'committed', 'not_committed'].includes(error?.commitStatus) ? error.commitStatus : null;
    const unknown = code === 'VIEW_INVALID' || error?.unknown === true || commitStatus === 'unknown';
    const message = code === 'AUTHOR_MODEL_FAILED' && typeof context?.hasDraft === 'boolean'
      ? unknown ? '本笔制作结果仍待核对；请读取状态，不会再次请求模型。'
        : context.hasDraft ? localErrors[code]
          : '本次未生成草稿；请保留你的想法，可关闭工作台，不会再次请求模型。'
      : localErrors[code];
    return { contract, ok: false, code, message, stage,
      action: code === 'VIEW_INVALID' ? 'stop' : 'read_state', retryable: false, autoRetry: false,
      unknown,
      ...(commitStatus ? { commitStatus } : {}) };
  }
  const shared = projectFailure(error);
  return { contract, ok: false, code: shared.code, message: shared.message, stage, action: shared.action,
    retryable: false, autoRetry: false, unknown: shared.unknown,
    ...(shared.commitStatus ? { commitStatus: shared.commitStatus } : {}) };
}

export function projectCreatorDocumentSuccess(method, value) {
  try {
    let result;
    if (method === 'getState' || method === 'reject') result = sessionState(value);
    else if (method === 'propose' || method === 'revise') {
      result = proposal(value); requireValue(result !== null);
    } else if (method === 'confirm') {
      object(value);
      result = { status: choice(value.status, ['committed', 'already_committed']), projectId: id(value.projectId),
        version: integer(value.version), checkpoint: checkpoint(value.checkpoint), candidate: candidate(value.candidate),
        commit: commit(value.commit), applied: choice(value.applied, [false]), runtimeVerified: choice(value.runtimeVerified, [false]) };
      requireValue(result.projectId === result.checkpoint.projectId && result.version === result.checkpoint.version
        && result.candidate.sha256 === result.checkpoint.candidateSha256 && result.commit.binding.projectId === result.projectId
        && result.commit.version <= result.version);
    } else if (method === 'reconcile') {
      object(value);
      result = { status: choice(value.status, ['committed', 'not_committed', 'no_uncertainty']),
        ...(value.project === undefined ? {} : { project: project(value.project) }) };
    } else requireValue(false);
    return { contract, ok: true, method, result };
  } catch {
    return projectCreatorDocumentFailure({ code: 'VIEW_INVALID', stage: stages.has(method) ? method : 'unknown' });
  }
}

function publicError(failure) {
  const error = new Error(failure.message);
  delete error.stack;
  return Object.assign(error, failure);
}
export function createCreatorDocumentWorkbenchClient(options = {}) {
  const session = options?.session;
  if (!session || methods.some(name => typeof session[name] !== 'function')) {
    throw publicError(projectCreatorDocumentFailure({ code: 'VIEW_INVALID' }));
  }
  const captured = Object.fromEntries(methods.map(name => [name, session[name].bind(session)]));
  return Object.fromEntries(methods.map(name => [name, async (...args) => {
    let value;
    try { value = await captured[name](...args); }
    catch (error) { throw publicError(projectCreatorDocumentFailure(error)); }
    const projected = projectCreatorDocumentSuccess(name, value);
    if (!projected.ok) throw publicError(projected);
    return projected.result;
  }]));
}

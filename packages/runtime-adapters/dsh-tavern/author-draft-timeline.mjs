import { isDeepStrictEqual } from 'node:util';
import { decodePointer } from '../../../scripts/creator-document-profile.mjs';

export const AUTHOR_DRAFT_TIMELINE_FORMAT = 'dsh-author-draft-timeline@1';
const fail = (code, message) => { throw Object.assign(new Error(message), { code }); };
const need = (value, code, message) => { if (!value) fail(code, message); };
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const copy = value => structuredClone(value);
const frozen = value => {
  if (value && typeof value === 'object') { for (const child of Object.values(value)) frozen(child); Object.freeze(value); }
  return value;
};
const typeOf = value => value === null ? 'null' : typeof value;
const nonempty = value => typeof value === 'string' && value.trim().length > 0;
const schemaError = message => fail('AUTHOR_DRAFT_SCHEMA_CHANGED', message);

function registryOf(state) {
  need(object(state) && Array.isArray(state.registry) && state.registry.length > 0,
    'AUTHOR_DRAFT_STATE_INVALID', '时间线需要原项目的完整字段声明。');
  const ids = new Set(), paths = new Set();
  return state.registry.map(row => {
    if (!object(row) || !nonempty(row.fieldId) || ids.has(row.fieldId) || !nonempty(row.pointer)
      || paths.has(row.pointer) || !['string', 'number', 'boolean', 'null'].includes(row.type)) schemaError('字段声明重复或类型不受原文档契约支持。');
    decodePointer(row.pointer); ids.add(row.fieldId); paths.add(row.pointer);
    return { fieldId: row.fieldId, pointer: row.pointer, type: row.type,
      operations: copy(row.operations), consumer: copy(row.consumer) };
  });
}
function location(document, pointer) {
  const parts = decodePointer(pointer); let value = document, parent, key;
  for (const part of parts) {
    if (!value || typeof value !== 'object' || !Object.hasOwn(value, part)) schemaError('原文档不再包含已声明字段。');
    parent = value; key = part; value = value[part];
  }
  return { parent, key, value };
}
function fieldsOf(document, registry) {
  return Object.fromEntries(registry.map(field => {
    const value = location(document, field.pointer).value;
    if (typeOf(value) !== field.type || typeof value === 'number' && !Number.isFinite(value)) schemaError('原字段值与当前声明类型不一致。');
    return [field.fieldId, copy(value)];
  }));
}
function patch(document, changes, registry) {
  need(Array.isArray(changes), 'AUTHOR_DRAFT_RECORD_INVALID', '原草稿记录缺少字段 changes。');
  const next = copy(document), seen = new Set();
  for (const change of changes) {
    const field = registry.find(row => row.fieldId === change?.fieldId);
    if (!field || seen.has(field.fieldId) || change.op !== 'set-value' || !Object.hasOwn(change, 'value')
      || typeOf(change.value) !== field.type || typeof change.value === 'number' && !Number.isFinite(change.value))
      schemaError('原草稿记录含未声明、重复或异型字段。');
    seen.add(field.fieldId); const target = location(next, field.pointer); target.parent[target.key] = copy(change.value);
  }
  return next;
}
function checkpointOf(state) {
  const cp = state?.checkpoint;
  need(object(cp) && cp.projectId === state.projectId && Number.isSafeInteger(cp.sequence) && cp.sequence >= 0
    && cp.version === state.version && Number.isSafeInteger(cp.version) && cp.version >= 0
    && nonempty(cp.headSha256) && nonempty(cp.candidateSha256), 'AUTHOR_DRAFT_STATE_INVALID', '时间线需要当前完整项目检查点。');
  return copy(cp);
}
function actionReady(state, execution) {
  if (state.readOnly === true || ['closed', 'closing', 'saving', 'model_pending', 'commit_unknown'].includes(state.status)
    || state.uncertainty != null || state.lastFailure?.unknown === true || state.lastFailure?.commitStatus === 'unknown') return false;
  if (execution?.state === 'idle') return true;
  const receipt = execution?.receipt;
  return execution?.state === 'terminal' && receipt?.agentDisposed === true
    && receipt?.ownerRevoked === true && receipt?.leaseReleased === true;
}
function entriesOf(timeline) {
  need(timeline?.format === AUTHOR_DRAFT_TIMELINE_FORMAT, 'AUTHOR_DRAFT_TIMELINE_INVALID', '不是当前作者时间线。');
  return [...timeline.versions, ...timeline.proposals];
}
function entryOf(timeline, id) {
  const entry = entriesOf(timeline).find(row => row.id === id);
  need(entry, 'AUTHOR_DRAFT_ENTRY_MISSING', '这份草稿不在当前项目时间线中。'); return entry;
}

/** Pure projection of the original source and author records; no second store or IO. */
export function createAuthorDraftTimeline({ state, sourceDocument } = {}) {
  const registry = registryOf(state), checkpoint = checkpointOf(state), records = state.authorRecords;
  need(object(sourceDocument) && object(records) && ['explicit', 'suggestions', 'rejected', 'confirmed'].every(key => Array.isArray(records[key])),
    'AUTHOR_DRAFT_STATE_INVALID', '时间线需要原 source 文档和完整作者记录。');
  const documents = [copy(sourceDocument)];
  const versions = [{ id: 'version:0', kind: 'source', version: 0, fields: fieldsOf(sourceDocument, registry) }];
  for (const record of records.confirmed) {
    need(record.version === versions.length && record.binding?.projectId === state.projectId
      && record.binding.baseVersion === record.version - 1, 'AUTHOR_DRAFT_RECORD_INVALID', '确认版本不是原项目的连续链。');
    const document = patch(documents.at(-1), record.changes, registry); documents.push(document);
    versions.push({ id: 'version:' + record.version, kind: 'confirmed', status: 'confirmed', version: record.version,
      binding: copy(record.binding), authorInput: record.authorInput, candidate: copy(record.candidate), fields: fieldsOf(document, registry) });
  }
  need(versions.length - 1 === state.version, 'AUTHOR_DRAFT_RECORD_INVALID', '确认记录数量与当前版本不一致。');
  const latest = versions.at(-1).fields;
  for (const row of state.registry) if (row.consumer?.status === 'verified') {
    if (!Object.hasOwn(row, 'currentValue') || !isDeepStrictEqual(row.currentValue, latest[row.fieldId]))
      schemaError('重放草稿与当前字段不同；先读取同项目最新状态。');
  }
  const proposals = records.suggestions.map((record, index) => {
    const binding = record.binding;
    need(binding?.projectId === state.projectId && Number.isSafeInteger(binding.baseVersion) && documents[binding.baseVersion],
      'AUTHOR_DRAFT_RECORD_INVALID', '提案不属于该项目或原 baseVersion。');
    return { id: 'proposal:' + index, kind: 'proposal', confirmed: record.status === 'confirmed', origin: record.origin, phase: record.phase, status: record.status,
      baseVersion: binding.baseVersion, binding: copy(binding),
      fields: fieldsOf(patch(documents[binding.baseVersion], record.changes, registry), registry) };
  });
  const requests = records.explicit.map(record => ({ ...copy(record),
    proposalIds: proposals.filter(row => row.binding.requestId === record.requestId).map(row => row.id) }));
  return frozen({ format: AUTHOR_DRAFT_TIMELINE_FORMAT, projectId: state.projectId, sourceId: state.sourceId,
    profileSha256: state.profileSha256, sourceArchiveDigest: state.sourceArchiveDigest, checkpoint, registry, versions, proposals, requests });
}

export function diffAuthorDraftEntries({ timeline, fromId, toId } = {}) {
  const from = entryOf(timeline, fromId), to = entryOf(timeline, toId);
  return frozen(timeline.registry.flatMap(field => isDeepStrictEqual(from.fields[field.fieldId], to.fields[field.fieldId]) ? []
    : [{ fieldId: field.fieldId, type: field.type, before: copy(from.fields[field.fieldId]), after: copy(to.fields[field.fieldId]) }]));
}

/** Returns only an original manual propose input. The original Session owns a fresh binding and confirmation. */
export function createAuthorDraftRollback({ timeline, state, entryId, authorInput, execution } = {}) {
  need(actionReady(state, execution), 'AUTHOR_DRAFT_ACTION_PENDING', '原作者结果或资源释放仍待核对，暂不能创建回滚提案。');
  need(nonempty(authorInput), 'AUTHOR_DRAFT_INPUT_INVALID', '请明确说明本次回滚意图。');
  const registry = registryOf(state), checkpoint = checkpointOf(state);
  need(timeline?.projectId === state.projectId && timeline.profileSha256 === state.profileSha256
    && timeline.sourceArchiveDigest === state.sourceArchiveDigest && isDeepStrictEqual(timeline.checkpoint, checkpoint),
    'AUTHOR_DRAFT_STALE', '项目或检查点已变更，请刷新时间线。');
  if (!isDeepStrictEqual(registry, timeline.registry)) schemaError('字段声明已变化，请先处理旧稿与当前字段的映射。');
  const selected = entryOf(timeline, entryId), current = timeline.versions.at(-1);
  const differences = diffAuthorDraftEntries({ timeline, fromId: current.id, toId: selected.id });
  need(differences.length > 0, 'AUTHOR_DRAFT_NO_CHANGES', '这版与当前确认稿相同，无需回滚。');
  const changes = differences.map(row => {
    const field = registry.find(field => field.fieldId === row.fieldId);
    if (field.consumer?.status !== 'verified' || !isDeepStrictEqual(field.operations, ['set-value']))
      schemaError('所选旧稿包含当前不能无损编辑的字段。');
    return { op: 'set-value', fieldId: row.fieldId, value: copy(row.after) };
  });
  return frozen({ mode: 'author', authorInput, targetSelection: changes.map(row => row.fieldId), changes });
}

export function authorDraftRecoveryState({ state, execution } = {}) {
  const ready = actionReady(state ?? {}, execution);
  if (!ready) return frozen({ state: 'awaiting-original-result', canStartNewRequest: false,
    message: '本次结果或资源释放尚未确认。保留当前稿，核对原请求后再继续。' });
  if (state.lastFailure == null) return frozen({ state: 'ready', canStartNewRequest: true,
    message: '当前草稿可继续编辑。' });
  return frozen({ state: 'failed-draft-preserved', canStartNewRequest: true,
    errorCode: state.lastFailure.code, message: '本次修稿失败，原草稿已保留。你可以手工编辑，或明确发起一次新的修稿。' });
}

export function createAuthorDraftRecoveryRequest({ state, execution, authorInput, targetSelection } = {}) {
  need(authorDraftRecoveryState({ state, execution }).canStartNewRequest, 'AUTHOR_DRAFT_ACTION_PENDING', '请先核对原请求及资源释放。');
  need(nonempty(authorInput) && Array.isArray(targetSelection) && targetSelection.length > 0,
    'AUTHOR_DRAFT_INPUT_INVALID', '新修稿需要明确输入与所选字段。');
  const registry = registryOf(state), seen = new Set();
  for (const id of targetSelection) {
    const field = registry.find(row => row.fieldId === id);
    if (!field || seen.has(id) || field.consumer?.status !== 'verified' || !isDeepStrictEqual(field.operations, ['set-value']))
      schemaError('新修稿只能选择当前明确可编辑的字段。');
    seen.add(id);
  }
  return frozen({ mode: 'model', authorInput, targetSelection: [...targetSelection] });
}

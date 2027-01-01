// Browser-safe shared wire contract. No Node dependency or remote schema loading.
export const EDITOR_REMOTE = 'creator-panel-template-editor@1';
const object = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const text = v => typeof v === 'string' && v.trim() !== '';
const hash = v => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const integer = v => Number.isSafeInteger(v) && v >= 0;
const check = ok => { if (!ok) throw Object.assign(new Error('结构编辑数据不符合接口合同'), { code: 'EDITOR_WIRE_INVALID' }); };
const exact = (v, keys) => check(object(v) && Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k)));
export function wireJson(v) {
  const seen = new Set();
  function visit(row) {
    if (row === null || typeof row === 'string' || typeof row === 'boolean') return;
    if (typeof row === 'number') { check(Number.isFinite(row)); return; }
    check(object(row) || Array.isArray(row)); check(!seen.has(row)); seen.add(row);
    check([Object.prototype, Array.prototype, null].includes(Object.getPrototypeOf(row)));
    if (Array.isArray(row)) check(Object.keys(row).length === row.length && Object.keys(row).every((k, i) => k === String(i)));
    for (const k of Reflect.ownKeys(row)) {
      if (Array.isArray(row) && k === 'length') continue;
      const d = Object.getOwnPropertyDescriptor(row, k); check(typeof k === 'string' && d.enumerable && Object.hasOwn(d, 'value')); visit(d.value);
    }
    seen.delete(row);
  }
  visit(v); return JSON.parse(JSON.stringify(v));
}
export function parseEditorCheckpoint(v, projectId) {
  exact(v, ['projectId', 'sequence', 'headSha256', 'version', 'candidateSha256']);
  check(text(v.projectId) && (!projectId || v.projectId === projectId) && integer(v.sequence) && integer(v.version) && hash(v.headSha256) && hash(v.candidateSha256)); return v;
}
function identity(v) {
  exact(v, ['descriptorId', 'descriptorVersion', 'adapterId', 'adapterVersion', 'template']);
  check(['descriptorId', 'descriptorVersion', 'adapterId', 'adapterVersion'].every(k => text(v[k])));
  exact(v.template, ['id', 'version']); check(text(v.template.id) && text(v.template.version));
}
function binding(v, projectId) {
  exact(v, ['projectId', 'sessionId', 'requestId', 'proposalId', 'baseVersion', 'baseCandidateSha256', 'profileSha256', 'sourceArchiveDigest', 'changesDigest', 'digest']);
  check(['projectId', 'sessionId', 'requestId', 'proposalId'].every(k => text(v[k])) && integer(v.baseVersion));
  check(['baseCandidateSha256', 'profileSha256', 'sourceArchiveDigest', 'changesDigest', 'digest'].every(k => hash(v[k])));
  if (projectId) check(v.projectId === projectId);
}
function operations(rows) {
  check(Array.isArray(rows) && rows.length > 0);
  for (const row of rows) {
    check(text(row.moduleId));
    if (row.op === 'set-field' || row.op === 'unset-field') {
      exact(row, ['op', 'moduleId', 'fieldId', ...(Object.hasOwn(row, 'itemId') ? ['itemId'] : []), ...(row.op === 'set-field' ? ['value'] : [])]);
      check(text(row.fieldId) && (!Object.hasOwn(row, 'itemId') || text(row.itemId)));
    } else if (row.op === 'insert-item') { exact(row, ['op', 'moduleId', 'item', 'beforeId']); check(object(row.item) && (row.beforeId === null || text(row.beforeId))); }
    else if (row.op === 'remove-item' || row.op === 'move-item') {
      exact(row, ['op', 'moduleId', 'itemId', ...(row.op === 'move-item' ? ['beforeId'] : [])]); check(text(row.itemId));
      if (row.op === 'move-item') check(row.beforeId === null || text(row.beforeId));
    } else check(false);
  }
}
function selection(v, projectId) { exact(v, ['projectId', 'checkpoint', 'editorIdentity']); check(v.projectId === projectId); parseEditorCheckpoint(v.checkpoint, projectId); identity(v.editorIdentity); }
const plainOps = ['state', 'describe', 'reconcile', 'release'];
export const WRITE_OPERATIONS = Object.freeze(['propose', 'revise', 'confirm', 'reject']);
export const EditorRemoteInput = Object.freeze({ parse(input) {
  const v = wireJson(input); check(object(v) && text(v.projectId) && text(v.requestId));
  const base = ['operation', 'requestId', 'projectId'];
  if (v.operation === 'open') { exact(v, [...base, 'expected']); parseEditorCheckpoint(v.expected, v.projectId); }
  else {
    check(text(v.grantId));
    exact(v, [...base, 'grantId', ...(!plainOps.includes(v.operation) ? ['input'] : [])]);
    if (v.operation === 'read') selection(v.input, v.projectId);
    else if (v.operation === 'propose') {
      exact(v.input, ['mode', 'authorInput', 'operations', 'checkpoint', 'editorIdentity']);
      check(v.input.mode === 'author' && text(v.input.authorInput)); operations(v.input.operations); parseEditorCheckpoint(v.input.checkpoint, v.projectId); identity(v.input.editorIdentity);
    } else if (v.operation === 'revise') { exact(v.input, ['binding', 'operations']); binding(v.input.binding, v.projectId); operations(v.input.operations); }
    else if (v.operation === 'confirm') binding(v.input, v.projectId);
    else if (v.operation === 'reject') { exact(v.input, ['binding', 'reason']); binding(v.input.binding, v.projectId); check(typeof v.input.reason === 'string'); }
    else check(plainOps.includes(v.operation));
  }
  return v;
} });
export const EDITOR_PUBLIC_ERRORS = Object.freeze({
  EDITOR_FORBIDDEN: '当前没有此作品的编辑权限，或编辑入口已失效',
  EDITOR_STALE: '工程或提案已改变，请重新读取后编辑',
  EDITOR_INPUT_INVALID: '修改内容不符合模板要求，请检查字段与引用',
  EDITOR_REFERENCE: '资料引用不存在或仍在使用，请检查关联对象',
  EDITOR_ASSOCIATION: '人物与开局状态不一致，请一并调整人物的初始值和知识',
  EDITOR_UNAVAILABLE: '当前作者工程尚未提供结构编辑入口',
  EDITOR_ACTION_FAILED: '编辑操作失败，请核对工程状态后继续',
  EDITOR_WRITE_UNKNOWN: '修改结果尚未确定，请先核对，勿重复提交'
});
function proposal(v, projectId) {
  exact(v, ['binding', 'operations', 'changes', 'differences', 'changed', 'applied', 'runtimeVerified']);
  binding(v.binding, projectId); operations(v.operations); operations(v.changes);
  check(JSON.stringify(v.operations) === JSON.stringify(v.changes) && Array.isArray(v.differences) && typeof v.changed === 'boolean' && v.applied === false && v.runtimeVerified === false);
  for (const row of v.differences) check(object(row) && text(row.op) && text(row.moduleId) && Array.isArray(row.related));
}
export function parseEditorState(v, projectId) {
  exact(v, ['projectId', 'checkpoint', 'editorIdentity', 'version', 'status', 'proposal', 'uncertainty', 'lastFailure']);
  check(v.projectId === projectId && integer(v.version)); parseEditorCheckpoint(v.checkpoint, projectId); identity(v.editorIdentity); check(v.version === v.checkpoint.version);
  check(['idle', 'proposal_ready', 'model_pending', 'saving', 'commit_unknown', 'closing', 'closed'].includes(v.status));
  if (v.proposal !== null) proposal(v.proposal, projectId);
  if (v.uncertainty !== null) { exact(v.uncertainty, ['pending']); check(v.uncertainty.pending === true); }
  if (v.lastFailure !== null) { exact(v.lastFailure, ['code', 'message']); check(Object.hasOwn(EDITOR_PUBLIC_ERRORS, v.lastFailure.code) && v.lastFailure.message === EDITOR_PUBLIC_ERRORS[v.lastFailure.code]); }
  return v;
}
function descriptor(v) {
  check(object(v) && v.contract === 'rpw-template-editor@1');
  for (const key of ['descriptorId', 'descriptorVersion', 'adapterId', 'adapterVersion', 'documentContract', 'buildAdapterId']) check(text(v[key]));
  check(text(v.template?.id) && text(v.template?.version) && Array.isArray(v.modules) && Array.isArray(v.layout?.pages));
  for (const m of v.modules) check(text(m.moduleId) && text(m.typeId) && text(m.typeVersion) && ['object', 'collection'].includes(m.kind) && object(m.schema) && Array.isArray(m.fields));
  for (const page of v.layout.pages) check(text(page.id) && Array.isArray(page.moduleIds) && page.moduleIds.every(text));
}
export function parseEditorRemoteResult(input, request) {
  const v = wireJson(input); const r = request ?? v;
  check(v.contract === EDITOR_REMOTE && ['ok', 'error'].includes(v.status));
  for (const key of ['operation', 'projectId', 'requestId']) check(text(v[key]) && v[key] === r[key]);
  check(v.grantId === null || text(v.grantId));
  if (r.operation !== 'open') check(v.grantId === r.grantId);
  if (v.status === 'error') {
    exact(v, ['contract', 'status', 'operation', 'requestId', 'projectId', 'grantId', 'error', 'outcome']);
    exact(v.error, ['code', 'message', ...(Object.hasOwn(v.error, 'location') ? ['location'] : [])]); check(Object.hasOwn(EDITOR_PUBLIC_ERRORS, v.error.code) && v.error.message === EDITOR_PUBLIC_ERRORS[v.error.code]);
    if (Object.hasOwn(v.error, 'location')) check(text(v.error.location) && v.error.code === 'EDITOR_INPUT_INVALID');
    check(['refused', 'unknown'].includes(v.outcome)); return v;
  }
  exact(v, ['contract', 'status', 'operation', 'requestId', 'projectId', 'grantId', 'value']);
  if (v.operation === 'open' || v.operation === 'state') {
    check(text(v.grantId)); parseEditorState(v.value, v.projectId);
    if (v.operation === 'open' && request) check(Object.keys(request.expected).every(k => request.expected[k] === v.value.checkpoint[k]));
  } else if (v.operation === 'describe') descriptor(v.value);
  else if (v.operation === 'read') {
    selection({ projectId: v.value.projectId, checkpoint: v.value.checkpoint, editorIdentity: v.value.editorIdentity }, v.projectId);
    exact(v.value, ['projectId', 'checkpoint', 'editorIdentity', 'modules']); check(Array.isArray(v.value.modules));
    for (const row of v.value.modules) { exact(row, ['moduleId', 'value', 'editability', 'references']); check(text(row.moduleId) && typeof row.editability === 'boolean' && Array.isArray(row.references)); }
    if (request) {
      check(Object.keys(v.value.checkpoint).every(k => v.value.checkpoint[k] === request.input.checkpoint[k]));
      check(['descriptorId', 'descriptorVersion', 'adapterId', 'adapterVersion'].every(k => v.value.editorIdentity[k] === request.input.editorIdentity[k]));
      check(['id', 'version'].every(k => v.value.editorIdentity.template[k] === request.input.editorIdentity.template[k]));
    }
  } else if (v.operation === 'propose' || v.operation === 'revise') proposal(v.value, v.projectId);
  else if (v.operation === 'reject') parseEditorState(v.value, v.projectId);
  else if (v.operation === 'confirm' || v.operation === 'reconcile') {
    exact(v.value, ['status', 'state']); check((v.operation === 'confirm' ? ['committed', 'already_committed'] : ['committed', 'not_committed', 'no_uncertainty']).includes(v.value.status)); parseEditorState(v.value.state, v.projectId);
  } else { check(v.operation === 'release'); exact(v.value, ['released']); check(v.value.released === true); }
  return v;
}
export function editorRemoteProtocol({ packageId, serviceKey, namespace }) {
  const codec = (typeSymbol, parse) => ({ mode: 'strict', typeSymbol, create: () => ({ parse }) });
  return { schemas: [{ name: 'TemplateEditorInput', create: () => EditorRemoteInput }, { name: 'TemplateEditorResult', create: () => ({ parse: parseEditorRemoteResult }) }],
    descriptors: [{ id: `${packageId}#${namespace}/templateEditor`, service: serviceKey, namespace, method: 'templateEditor', invocation: { kind: 'direct' },
      parameters: [{ name: 'input', wire: 'input', source: 'json', codec: codec('TemplateEditorInput', EditorRemoteInput.parse) }], result: codec('TemplateEditorResult', parseEditorRemoteResult) }] };
}

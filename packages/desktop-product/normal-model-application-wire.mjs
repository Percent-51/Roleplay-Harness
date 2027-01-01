export const MODEL_DEFAULT_ENDPOINT = '/api/product-model-default';
export const MODEL_DEFAULT_BOOTSTRAP = '__RPH_MODEL_DEFAULT_APPLICATION__';
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const exact = (value, keys) => record(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const text = value => typeof value === 'string' && value.length > 0;
const selectionKeys = ['provider', 'model', 'reasoningEffort'];
export function validModelSelection(value) {
  return record(value) && Object.keys(value).every(key => selectionKeys.includes(key)) && text(value.provider) && text(value.model)
    && (value.reasoningEffort === undefined || text(value.reasoningEffort));
}
export function validateModelDefaultRequest(value, instanceId) {
  const keys = value?.action === 'readDefault' ? ['action','instanceId'] : value?.action === 'saveDefault'
    ? ['action','instanceId','selection','expectedRevision'] : ['action','instanceId','expectedRevision'];
  if (!exact(value, keys) || !['readDefault','saveDefault','applyDefault'].includes(value.action)
    || value.instanceId !== instanceId || value.action !== 'readDefault' && (!Number.isSafeInteger(value.expectedRevision) || value.expectedRevision < 0)
    || value.action === 'saveDefault' && !validModelSelection(value.selection)) throw Object.assign(new Error('模型默认请求格式无效。'), { code: 'MODEL_DEFAULT_INPUT' });
  return value;
}
const copySelection = value => { if (!validModelSelection(value)) throw new TypeError('MODEL_DEFAULT_BAD_STATE'); return {
  provider:value.provider, model:value.model, ...(value.reasoningEffort === undefined ? {} : {reasoningEffort:value.reasoningEffort}),
}; };
const defaultStates = ['unread','saved','composition','unknown','unchanged'];
const nativeStates = ['pending-application','applying','prepared','application-failed'];
export function projectModelDefaultState(value) {
  if (!record(value)) throw new TypeError('MODEL_DEFAULT_BAD_STATE');
  const state = (row, allowed) => {
    if (!record(row) || !allowed.includes(row.state)) throw new TypeError('MODEL_DEFAULT_BAD_STATE');
    return {state:row.state, ...(row.selection === undefined ? {} : {selection:copySelection(row.selection)}),
      ...(Number.isSafeInteger(row.revision) ? {revision:row.revision} : {}),
      ...(text(row.reason) && /^[a-z][a-z0-9-]{0,95}$/.test(row.reason) ? {reason:row.reason} : {}),
      ...(typeof row.reused === 'boolean' ? {reused:row.reused} : {}),
      ...(row.writeCompleted === true ? {writeCompleted:true} : {})};
  };
  return { ...(value.selection === undefined ? {} : {selection:copySelection(value.selection)}),
    ...(Number.isSafeInteger(value.revision) ? {revision:value.revision} : {}),
    default:state(value.default,defaultStates),native:state(value.native,nativeStates),
    ...(['active','retiring','retired'].includes(value.lifecycle) ? {lifecycle:value.lifecycle} : {}),
    ...(typeof value.busy === 'boolean' ? {busy:value.busy} : {}),
    ...(value.defaultCommitted === true ? {defaultCommitted:true} : {}),
    ...(typeof value.canApply === 'boolean' ? {canApply:value.canApply} : {}) };
}

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const id = value => typeof value === 'string' && value.trim().length > 0;
const invalid = () => { throw Object.assign(new Error('保存操作回执不属于当前作品或原请求'), { code: 'INVALID_RUNTIME_REPLY', publicMessage: '保存操作回执未确认，请核对原请求。' }); };

export function validateForkResult(value, source) {
  if (!object(value) || value.runtimeId !== source.runtimeId || value.workId !== source.workId
    || value.sourceSessionId !== source.sessionId || !id(value.sessionId) || value.sessionId === source.sessionId || !id(value.branchId)) invalid();
  for (const key of ['requiresRestart', 'checkpointIncluded', 'generated'])
    if (Object.hasOwn(value, key) && typeof value[key] !== 'boolean') invalid();
  return { runtimeId: value.runtimeId, workId: value.workId, sourceSessionId: value.sourceSessionId,
    sessionId: value.sessionId, branchId: value.branchId,
    ...Object.fromEntries(['requiresRestart', 'checkpointIncluded', 'generated'].filter(key => Object.hasOwn(value, key)).map(key => [key, value[key]])) };
}
export function validateCloseReceipt(value, source) {
  if (!object(value) || value.status !== 'closed') invalid();
  for (const key of ['runtimeId', 'workId', 'sessionId']) if (Object.hasOwn(value, key) && value[key] !== source[key]) invalid();
  if (Object.hasOwn(value, 'saved') && typeof value.saved !== 'boolean') invalid();
  for (const key of ['sourceRevision', 'revision']) if (Object.hasOwn(value, key) && !id(value[key])) invalid();
  return { status: 'closed', ...Object.fromEntries(['runtimeId', 'workId', 'sessionId', 'saved', 'sourceRevision', 'revision']
    .filter(key => Object.hasOwn(value, key)).map(key => [key, value[key]])) };
}
export function messageActionId(play, operation) {
  if (!['edit','save-edit','cancel-edit','regenerate','retry','delete','confirm','cancel'].includes(operation)) return null;
  for (const prefix of ['message:', 'rph-message-mutation:']) {
    const actionId = prefix + operation;
    if (play?.actions?.some(row => row.actionId === actionId)) return actionId;
  }
  return null;
}
export function isMessageAction(actionId) {
  return ['message:', 'rph-message-mutation:'].some(prefix => actionId?.startsWith(prefix));
}
export function uncertainOperationError(error) {
  return error?.unknown === true || !error?.code || ['RPH_02_NO_RECEIPT','INVALID_RUNTIME_REPLY','INVALID_HTTP_REPLY','RUNTIME_HTTP_ERROR','RUNTIME_TRANSPORT_ERROR','REQUEST_OUTCOME_UNKNOWN'].includes(error.code);
}

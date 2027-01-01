import { ContractError } from '../../harness-v1/contracts.mjs';

/** 只合并方法名称；参数、值与错误仍属于原 store 契约。 */
export const STORAGE_PORT_METHODS = Object.freeze(['open', 'read', 'write', 'list', 'close', 'coldRead']);
export const STORAGE_READ_METHODS = Object.freeze({
  snapshot: 'snapshot', snapshotAt: 'snapshotAt', conversation: 'readConversation',
  records: 'readRecords', recordHead: 'readRecordHead', completed: 'findCompleted',
  latestCompleted: 'findLatestCompleted', saveSurface: 'readSaveSurface'
});
export const STORAGE_COLD_READ_METHODS = Object.freeze({
  saveSurface: 'readSaveSurface', records: 'readRecords', latestCompleted: 'findLatestCompleted'
});

export function storageReadMethod(query = { kind: 'snapshot' }, cold = false) {
  const methods = cold ? STORAGE_COLD_READ_METHODS : STORAGE_READ_METHODS;
  if (!query || !Object.hasOwn(methods, query.kind)) {
    throw new ContractError('storage_query_invalid', 'unknown storage read operation');
  }
  return methods[query.kind];
}

export function readStore(store, instanceId, query = { kind: 'snapshot' }) {
  const method = storageReadMethod(query);
  if (query.kind === 'snapshotAt') return store[method](instanceId, query.version);
  if (query.kind === 'completed') return store[method](instanceId, query.requestId);
  if (query.kind === 'recordHead') return store[method](instanceId, query.recordKind);
  return store[method](instanceId);
}

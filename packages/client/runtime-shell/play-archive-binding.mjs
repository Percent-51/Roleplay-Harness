export const ARCHIVE_METHODS = Object.freeze(['list', 'create', 'update', 'suppress', 'restore', 'search', 'currentContext', 'directory', 'readByIds', 'archiveDiaries', 'undoDiaryArchive', 'deduplicateArchive', 'listDeduplications', 'undoDeduplication', 'exportMemories', 'importMemories']);
const fields = ['workspaceId', 'runtimeId', 'workId', 'sessionId', 'branchId'];
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const id = value => typeof value === 'string' && !!value.trim();
const invalid = () => { throw Object.assign(new Error('档案绑定不属于当前游戏范围。'), { code: 'INVALID_RUNTIME_REPLY' }); };

/** Copy only the issued public capability; scope is a reply witness, never RPC authority. */
export function validatePlayArchiveBinding(value, play) {
  if (!object(value) || Object.keys(value).some(key => !['bindingId', 'scope', 'bindingKey', 'methods', 'capabilities', 'contractVersion', 'snapshotRevision', 'memoryCapabilities'].includes(key))
    || !id(value.bindingId) || !id(value.bindingKey) || !object(value.scope)
    || Object.keys(value.scope).length !== fields.length || !fields.every(key => id(value.scope[key]) && value.scope[key] === play?.memoryScope?.[key])
    || !['runtimeId', 'workId', 'sessionId'].every(key => value.scope[key] === play?.[key])
    || !Array.isArray(value.methods) || !value.methods.includes('list')
    || new Set(value.methods).size !== value.methods.length || value.methods.some(method => !ARCHIVE_METHODS.includes(method))) invalid();
  if (value.capabilities !== undefined && (!object(value.capabilities)
    || Object.keys(value.capabilities).some(key => key !== 'presentation')
    || typeof value.capabilities.presentation !== 'boolean')) invalid();
  const memory = value.memoryCapabilities;
  if (['contractVersion','snapshotRevision','memoryCapabilities'].some(key => Object.hasOwn(value,key)) &&
      (value.contractVersion !== 'rph-memory@1' || !id(value.snapshotRevision) || !object(memory) ||
       !Array.isArray(memory.collections) || !memory.collections.every(id) || !Array.isArray(memory.actions) || !memory.actions.every(id) ||
       typeof memory.recall?.enabled !== 'boolean' || typeof memory.summary?.manual !== 'boolean')) invalid();
  return { ...(memory && { contractVersion: value.contractVersion, snapshotRevision: value.snapshotRevision, memoryCapabilities: structuredClone(memory) }),
    bindingId: value.bindingId, bindingKey: value.bindingKey,
    scope: Object.fromEntries(fields.map(key => [key, value.scope[key]])), methods: [...value.methods],
    ...(value.capabilities ? { capabilities: { presentation: value.capabilities.presentation } } : {}) };
}

export function createPlayArchiveRemote(binding, invoke) {
  return { bindingId: binding.bindingId, bindingKey: binding.bindingKey, scope: binding.scope,
    ...(binding.capabilities ? { capabilities: { presentation: binding.capabilities.presentation } } : {}),
    ...(binding.memoryCapabilities && { memory: Object.fromEntries(['describe','list','get','resolveSource','mutate','summarize','job','configure']
      .map(method => [method, (input = {}) => invoke('memory',method,{ ...input, bindingId: binding.bindingId })])) }),
    service: Object.fromEntries(binding.methods.map(method => [method, (...args) => invoke('archive', method, { bindingId: binding.bindingId, args })])) };
}

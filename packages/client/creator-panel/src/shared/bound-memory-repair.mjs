export const BOUND_MEMORY_REPAIR_CONTRACT = 'creator-panel-bound-memory-repair@1';
const id = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/.test(value);
function exact(value, keys) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).length !== keys.length || keys.some(key => !Object.hasOwn(value, key))) throw new Error('bound memory repair fields invalid');
}
export const BoundMemoryRepairInputSchema = Object.freeze({ parse(value) {
  exact(value, ['instanceId', 'requestId', 'repairId']);
  if (![value.instanceId, value.requestId, value.repairId].every(id)) throw new Error('bound memory repair identity invalid');
  return Object.freeze({ instanceId: value.instanceId, requestId: value.requestId, repairId: value.repairId });
} });
export function parseBoundMemoryRepairResult(value, expected = undefined) {
  const identity = BoundMemoryRepairInputSchema.parse(expected === undefined
    ? { instanceId: value?.instanceId, requestId: value?.requestId, repairId: value?.repairId } : expected);
  exact(value, ['contract', 'instanceId', 'requestId', 'repairId', 'status', 'version']);
  if (value.contract !== BOUND_MEMORY_REPAIR_CONTRACT
    || Object.keys(identity).some(key => value[key] !== identity[key])
    || !['saved', 'failed', 'unconfirmed'].includes(value.status)
    || (value.version !== null && (!Number.isSafeInteger(value.version) || value.version < 0))
    || (value.status === 'saved' && !(value.version >= 1))) throw new Error('bound memory repair result invalid');
  return Object.freeze({ contract: BOUND_MEMORY_REPAIR_CONTRACT, ...identity, status: value.status, version: value.version });
}

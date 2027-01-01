// Same trusted factory supplies private Runtime memory and public detached scope.
import { isDeepStrictEqual } from 'node:util';
import { fail } from '../protocol.mjs';

const dimensions = ['workspaceId', 'runtimeId', 'workId', 'sessionId', 'branchId'];
const runtimeId = 'cooperative-rp-runtime';
const nonempty = value => typeof value === 'string' && value.trim().length > 0;
const synchronous = (callback, label, ...args) => {
  const value = callback(...args);
  if (value?.then) {
    void Promise.resolve(value).catch(() => {});
    fail('COOPERATIVE_MEMORY_PUBLICATION', label + '须同步返回');
  }
  return value;
};
function detachedScope(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Reflect.ownKeys(value).length !== dimensions.length || dimensions.some(key => {
        const field = Object.getOwnPropertyDescriptor(value, key);
        return !field || !Object.hasOwn(field, 'value') || !nonempty(field.value);
      })) fail('COOPERATIVE_MEMORY_SCOPE', '记忆公开范围须为准确五个字符串字段');
  return Object.fromEntries(dimensions.map(key => [key, value[key]]));
}

export function createCooperativeMemoryPublication({ memoryForInstance, work, instanceId, workPrograms } = {}) {
  if (memoryForInstance === undefined) return {};
  if (typeof memoryForInstance !== 'function') throw new TypeError('memoryForInstance must be a synchronous function');
  const workId = work?.id;
  if (!nonempty(workId) || !nonempty(instanceId)) fail('COOPERATIVE_MEMORY_SCOPE', '记忆供应须使用实际Work和实例');
  const supplied = synchronous(memoryForInstance, '实例记忆factory', { work, instanceId,
    ...(workPrograms === undefined ? {} : { workPrograms }) });
  if (!supplied || typeof supplied !== 'object' || Array.isArray(supplied) ||
      Reflect.ownKeys(supplied).length !== 2 || !Object.hasOwn(supplied, 'memory') || !Object.hasOwn(supplied, 'readScope') ||
      !supplied.memory || typeof supplied.memory !== 'object' || Array.isArray(supplied.memory) ||
      typeof supplied.memory.enabled !== 'boolean' || typeof supplied.readScope !== 'function' ||
      supplied.memory.readScope !== supplied.readScope)
    fail('COOPERATIVE_MEMORY_PUBLICATION', 'factory须返回memory及同一readScope');
  const originalReader = supplied.readScope;
  const initial = detachedScope(synchronous(originalReader, '实例五维范围'));
  if (initial.runtimeId !== runtimeId || initial.workId !== workId || initial.sessionId !== instanceId)
    fail('COOPERATIVE_MEMORY_SCOPE', '记忆五维与实际自研Work/实例不一致');
  function readMemoryScope() {
    if (work.id !== workId || supplied.readScope !== originalReader || supplied.memory.readScope !== originalReader)
      fail('COOPERATIVE_MEMORY_SCOPE', '记忆factory或Work身份已改变');
    const current = detachedScope(synchronous(originalReader, '当前五维范围'));
    if (!isDeepStrictEqual(current, initial)) fail('COOPERATIVE_MEMORY_SCOPE', '当前五维范围已改变');
    return current;
  }
  return { memory: { ...supplied.memory, readScope: readMemoryScope }, readMemoryScope };
}

export function cooperativeMemorySnapshot(row) {
  if (row.readMemoryScope === undefined) return {};
  if (typeof row.readMemoryScope !== 'function') fail('COOPERATIVE_MEMORY_PUBLICATION', '绑定row缺同步公开范围入口');
  const scope = detachedScope(synchronous(row.readMemoryScope, '公开五维范围'));
  if (scope.runtimeId !== runtimeId || scope.workId !== row.workId || scope.sessionId !== row.sessionId)
    fail('COOPERATIVE_MEMORY_SCOPE', '公开记忆范围与当前row不一致');
  return { memoryScope: scope };
}

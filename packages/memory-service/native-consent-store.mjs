import { memoryError, scopeKey } from './index.mjs';

const PREFIX = 'roleplay_harness_memory_consent@1:';
function validate(record) {
  if (!record || Object.keys(record).sort().join(',') !== 'audience,enabled,revision'
    || typeof record.enabled !== 'boolean' || !Number.isSafeInteger(record.revision) || record.revision < 1
    || record.audience !== (record.enabled ? 'public-narrative' : null)) {
    throw memoryError('MEMORY_CONTROL_RECORD', '原生记忆授权记录无效');
  }
  return record;
}

/** Reuse the owning native store and its durable transaction/lock; never open another store. */
export function createNativeMemoryConsentStore(store) {
  if (typeof store?.get !== 'function' || typeof store?.transact !== 'function') {
    throw memoryError('MEMORY_CONTROL_BINDING', '需要原生get/transact持久接口');
  }
  return Object.freeze({
    ...(typeof store.getSync === 'function' && { readConsentSync(scope) {
      const value = store.getSync(PREFIX + scopeKey(scope));
      return value === undefined ? null : structuredClone(validate(value));
    } }),
    async readConsent(scope) {
      const value = await store.get(PREFIX + scopeKey(scope));
      return value === undefined ? null : structuredClone(validate(value));
    },
    async writeConsent(scope, { expectedRevision, next }) {
      const key = PREFIX + scopeKey(scope);
      validate(next);
      if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0 || next.revision !== expectedRevision + 1) {
        throw memoryError('MEMORY_CONTROL_RECORD', '授权必须由当前修订推进一次');
      }
      const candidate = structuredClone(next);
      return store.transact(records => {
        const current = Object.hasOwn(records, key) ? validate(records[key]) : null;
        if ((current?.revision ?? 0) !== expectedRevision) {
          throw memoryError('MEMORY_CONTROL_CHANGED', '另一窗口已改变该范围授权，请读取当前状态');
        }
        records[key] = candidate;
        return structuredClone(candidate);
      });
    },
  });
}

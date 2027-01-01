import { memoryError, scopeKey } from '../index.mjs';
import { readCurrentMemorySources } from '../current-sources.mjs';

/** Construct in the original plugin's onBinding callback, before the owner
 * wraps sync in its consent queue. The caller invokes this reader within that
 * same queue; capturing native sync avoids recursively acquiring it. */
export function createDshCurrentMemorySourceReader({ binding, service, getSession } = {}) {
  if (typeof binding?.sync !== 'function' || typeof binding?.scope !== 'function'
    || typeof getSession !== 'function' || typeof service?.history !== 'function'
    || typeof service?.pendingRepairs !== 'function') {
    throw memoryError('MEMORY_CONTROL_BINDING', '当前来源需要同一原生binding/service及当前Session读取接口');
  }
  const synchronize = binding.sync.bind(binding), boundScope = binding.scope.bind(binding);
  return async scope => {
    const identity = Object.freeze({ ...scope });
    const key = scopeKey(identity), session = getSession(identity.sessionId);
    const assertCurrent = () => {
      const bound = session && boundScope(session);
      if (!session || getSession(identity.sessionId) !== session || !bound || scopeKey(bound) !== key) {
        throw memoryError('MEMORY_NATIVE_IDENTITY', '当前来源不属于同一原生Session或完整记忆范围');
      }
    };
    assertCurrent();
    return readCurrentMemorySources({ service, scope: identity, reconcileNative: async () => {
      await synchronize(session);
      assertCurrent();
    } });
  };
}

import { memoryError, scopeKey } from './index.mjs';

/** Source visibility uses the same native reconciliation and repair boundary as injection. */
export async function readCurrentMemorySources({ service, scope, reconcileNative }) {
  scopeKey(scope);
  if (typeof reconcileNative !== 'function' || typeof service?.pendingRepairs !== 'function' || typeof service?.history !== 'function') {
    throw memoryError('MEMORY_CONTROL_BINDING', '来源显示需要原生当前核对及记忆历史/repair接口');
  }
  await reconcileNative(Object.freeze({ ...scope }));
  if (service.pendingRepairs(scope).length) {
    throw memoryError('MEMORY_REPAIR_REQUIRED', '该范围记忆同步未完成，不能显示为当前可用来源');
  }
  return service.history(scope).filter(item => item.active && item.audience === 'public-narrative');
}

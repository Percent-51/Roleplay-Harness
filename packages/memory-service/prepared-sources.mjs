import { isDeepStrictEqual } from 'node:util';
import { memoryError, scopeKey } from './index.mjs';
import { readCurrentMemorySources } from './current-sources.mjs';

const packetSource = ({ ref, kind, speaker, text, provenance }) => ({ ref, kind, speaker, text, provenance });

/** The native owner calls this inside its save/consent queue, before the last dispatch check. */
export async function assertPreparedMemorySources({ service, scope, items, reconcileNative, loadCurrentSources }) {
  if (!Array.isArray(items)) throw memoryError('MEMORY_PACKET', '派发来源须为宿主保存的完整准备结果');
  const prepared = structuredClone(items);
  let current;
  if (loadCurrentSources === undefined) {
    current = await readCurrentMemorySources({ service, scope, reconcileNative });
  } else {
    scopeKey(scope);
    if (typeof loadCurrentSources !== 'function' || typeof service?.pendingRepairs !== 'function') {
      throw memoryError('MEMORY_CONTROL_BINDING', '原生只读来源检查需要当前reader及同一记忆repair接口');
    }
    current = await loadCurrentSources(Object.freeze({ ...scope }));
    if (service.pendingRepairs(scope).length) {
      throw memoryError('MEMORY_REPAIR_REQUIRED', '该范围记忆同步未完成，不能派发已准备来源');
    }
    if (!Array.isArray(current)) throw memoryError('MEMORY_CONTROL_BINDING', '原生当前来源reader须返回完整来源数组');
    current = current.filter(item => item.active && item.audience === 'public-narrative'
      && item.ref && ['runtimeId', 'workId', 'sessionId', 'branchId'].every(key => item.ref[key] === scope[key]));
  }
  for (const item of prepared) {
    const saved = current.find(source => source.ref.sourceId === item?.ref?.sourceId
      && source.ref.revision === item?.ref?.revision);
    if (!saved || !isDeepStrictEqual(packetSource(saved), item)) {
      throw memoryError('MEMORY_SOURCE_CHANGED', '已准备的记忆来源已改变，请明确重新准备当前请求');
    }
  }
}

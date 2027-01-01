import { isAbsolute, resolve } from 'node:path';
import { memoryError } from '../../../memory-service/index.mjs';
import { createNativeMemoryConsentStore } from '../../../memory-service/native-consent-store.mjs';

const recordsOf = value => {
  if (value === undefined) return {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw memoryError('MEMORY_CONTROL_RECORD', '原native记忆授权文件须为范围记录对象');
  return structuredClone(value);
};

/** No root/store/file is opened here. The original native index owns the
 * narrow readRecords/updateRecords port and its transaction/durability. */
export function createNativeProfileMemoryConsentStore(port, expectedDataRoot) {
  if (typeof expectedDataRoot !== 'string' || !isAbsolute(expectedDataRoot) || typeof port?.dataRoot !== 'string'
      || !isAbsolute(port.dataRoot) || resolve(port.dataRoot) !== resolve(expectedDataRoot))
    throw memoryError('MEMORY_CONTROL_BINDING', '持久授权port必须来自同原native dataRoot');
  if (typeof port.readRecords !== 'function' || typeof port.updateRecords !== 'function')
    throw memoryError('MEMORY_CONTROL_BINDING', '缺少同原profileData的可信read/update事务接口');
  const storeFor = assertCurrent => createNativeMemoryConsentStore({
    async get(key) { return recordsOf(await port.readRecords())[key]; },
    async transact(update) {
      let result;
      await port.updateRecords(current => {
        assertCurrent?.();
        const records = recordsOf(current);
        result = update(records);
        return records;
      });
      return result;
    },
  });
  const ordinary = storeFor();
  const writeConsent = (scope, change, assertion) => {
    if (assertion === undefined) return ordinary.writeConsent(scope, change);
    if (typeof assertion?.assertCurrent !== 'function') throw memoryError('MEMORY_CONTROL_BINDING', '原玩家控制写入须提供可信同步身份见证');
    assertion.assertCurrent();
    return storeFor(assertion.assertCurrent).writeConsent(scope, change);
  };
  Object.defineProperty(writeConsent, 'nativeMemoryGuardedWriteVersion', { value: 1 });
  return Object.freeze({ readConsent: ordinary.readConsent, writeConsent });
}

import { isDeepStrictEqual } from 'node:util';
import { memoryError } from './index.mjs';

/** Capture at the trusted native preparation point; compare in the same message encoding. */
export function createPreparedMemoryRequestGuard(messages) {
  if (!Array.isArray(messages)) throw memoryError('MEMORY_PACKET', '宿主准备结果须为完整messages数组');
  const prepared = structuredClone(messages);
  return Object.freeze({
    assertMessages(actual) {
      if (!Array.isArray(actual) || !isDeepStrictEqual(prepared, actual)) {
        throw memoryError('MEMORY_PACKET_CHANGED', '实际请求与宿主准备结果不一致，请明确重新准备当前请求');
      }
    },
  });
}

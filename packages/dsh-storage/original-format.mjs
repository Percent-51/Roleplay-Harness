import * as nativeFs from 'node:fs';
import * as nativeAsyncFs from 'node:fs/promises';
import { BackendRegistry } from './vendor/deepseek-harness/registry.mjs';
import { writeAtomic, writeAtomicSync } from './vendor/deepseek-harness/atomic.mjs';

export { BackendRegistry } from './vendor/deepseek-harness/registry.mjs';

export function dshStorageEnabled(value = process.env.RPH_DSH_STORAGE ?? 'off') {
  if (value !== 'on' && value !== 'off') throw new TypeError('dshStorage must be on or off');
  return value === 'on';
}

/** 原格式是独立数据形式；不声称它满足上游 KV envelope 的 schema。 */
export function registerOriginalBackend(name, backend) {
  const registry = new BackendRegistry();
  registry.register(name, backend);
  return registry;
}

export function createOriginalJsonBackend({ sync = false, fs = sync ? nativeFs : nativeAsyncFs } = {}) {
  return {
    document: sync ? {
      read: filename => fs.readFileSync(filename, 'utf8'),
      write: (filename, text) => writeAtomicSync(filename, text, fs),
    } : {
      read: filename => fs.readFile(filename, 'utf8'),
      write: (filename, text) => writeAtomic(filename, text, fs),
    },
    // 文件 handle 在每次调用内关闭，backend 不持有内存存档或常驻连接。
    close: async () => {},
  };
}

export const originalLiveChatRegistry = registerOriginalBackend('live_chat', createOriginalJsonBackend());

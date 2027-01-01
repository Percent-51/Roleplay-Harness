import { createSqliteStore } from '../../harness-v1/sqlite-store.mjs';
import { readStore, storageReadMethod } from './storage-port.mjs';

/** 桌面只包装现有 SQLite；不接管业务或改变原实现。 */
export function createSqliteStoragePort(options) {
  const store = createSqliteStore(options);
  return Object.freeze({
    open: binding => store.openInstance(binding),
    read: (instanceId, query) => readStore(store, instanceId, query),
    write: request => store.commit(request),
    list: () => store.listInstances(),
    close: instanceId => store.close(instanceId),
    coldRead(binding, query = { kind: 'saveSurface' }) {
      const method = storageReadMethod(query, true);
      // 独立临时 owner，不关闭另一个调用者已经打开的只读上下文。
      const coldStore = createSqliteStore({ dataRoot: store.dataRoot });
      try { return coldStore.openInstanceReadOnly(binding)[method](); }
      finally { coldStore.close(); }
    }
  });
}

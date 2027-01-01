import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { memoryError, openMemoryService } from './index.mjs';

const methods = ['confirmedIds', 'suspendCompletion', 'stageRepair', 'pendingRepairs', 'recordRepairFailure',
  'repairHistory', 'syncSaved', 'reconcileCurrent', 'history', 'retireScope', 'search'];

/** Retains one v1 database under the native host that owns open/stop. The
 * caller still decides which exact native scopes must touch persistence. */
export function createDeferredMemoryService({ path, databaseFactory = file => new DatabaseSync(file) } = {}) {
  if (typeof path !== 'string' || !path.trim()) throw memoryError('MEMORY_INPUT', 'path须为非空字符串');
  const file = resolve(path);
  let opened, closed = false;
  function current() {
    if (closed) throw memoryError('MEMORY_CLOSED', '记忆服务已关闭');
    if (opened) return opened;
    let database;
    try {
      opened = openMemoryService({ path: file, databaseFactory(name) {
        database = databaseFactory(name);
        return database;
      } });
    } catch (error) {
      // The v1 opener itself closes an unsupported schema. A partial init that
      // throws earlier has not produced a service, so release only this handle.
      if (database && database.isOpen !== false) {
        try { database.close(); }
        catch (cleanupError) { error.memoryOpenCleanupError = cleanupError; }
      }
      throw error;
    }
    return opened;
  }
  const close = () => {
    if (closed) return;
    opened?.close();
    closed = true;
    opened = undefined;
  };
  const service = Object.freeze({
    repairIdentityBindingVersion: 1,
    ...Object.fromEntries(methods.map(method => [method, (...args) => current()[method](...args)])),
    close,
  });
  return Object.freeze({ service, ensureAvailable() { current(); }, close });
}

import { AsyncLocalStorage } from 'node:async_hooks';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { hostError } from './batch1-02-host-support.mjs';

export const tracksPhysicalCall = Symbol('tracksPhysicalCall');
const submit = new AsyncLocalStorage();
export function markModelInvocation() {
  const current = submit.getStore();
  if (current) current.invoked = true;
}
export const modelInvoked = () => submit.getStore()?.invoked;

function actionChoicesAllowed(dataRoot) {
  try {
    const prefs = JSON.parse(readFileSync(join(dataRoot, 'rph-0.2', 'ui-prefs.json'), 'utf8'));
    return prefs !== null && typeof prefs === 'object' && !Array.isArray(prefs) &&
      (!Object.hasOwn(prefs, 'showActionChoices') || prefs.showActionChoices === true);
  } catch (error) { return error.code === 'ENOENT'; }
}

// Slot selection, metering and credentials may all yield after generation starts.
// Check again in the last synchronous section before each physical attempt.
export function checkPlayDispatch({ dataRoot, context, assertMemoryAccess }) {
  if (dataRoot && context?.scene === 'at' && context.role === 'options' && !actionChoicesAllowed(dataRoot))
    throw hostError('OPTIONS_NOT_REQUESTED', '本轮不使用平台行动建议。');
  if (assertMemoryAccess === undefined) return;
  try {
    const result = assertMemoryAccess();
    if (result === undefined || result === true) return;
    if (result?.then) void Promise.resolve(result).catch(() => {});
  } catch { /* Do not forward private source data from the check. */ }
  throw Object.assign(hostError('MEMORY_CONTEXT_STALE', '本轮引用的记忆已变更或无法核实，请先检查原存档和手记。'),
    { retryable: false });
}

// Injected providers own their own network stack. Their callable port is the boundary.
export function trackedPort(port, methods) {
  if (!port || port[tracksPhysicalCall]) return port;
  const tracked = Object.create(port, Object.getOwnPropertyDescriptors({ ...port }));
  for (const key of methods) if (typeof port[key] === 'function') {
    Object.defineProperty(tracked, key, { enumerable:true, value(...args) {
      checkPlayDispatch({ assertMemoryAccess: args[0]?.assertMemoryAccess });
      markModelInvocation();
      return port[key](...args);
    } });
  }
  return tracked;
}

export function withModelInvocation(runtime, operation) {
  if (!['agent-tavern','sillytavern'].includes(runtime)) return operation();
  return submit.run({ invoked:false }, async () => {
    try { return await operation(); }
    catch (error) {
      if (!Object.isExtensible(error)) error = Object.assign(new Error(error?.message ?? '模型请求未完成'),error);
      error.modelInvoked = modelInvoked() || error.modelInvoked === true;
      const uncertain = error.unknown || ['TURN_BUSY','ST_SESSION_BUSY','REQUEST_ID_CONFLICT','REQUEST_OUTCOME_UNKNOWN'].includes(error.code);
      error.saveState ??= error.committed ? 'saved' : uncertain || error.modelInvoked ? 'unknown' : 'not-committed';
      throw error;
    }
  });
}

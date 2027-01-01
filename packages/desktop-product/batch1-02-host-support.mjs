import * as fs from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';

export const hostError = (code, message) => Object.assign(new Error(message), { code });
export const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
export function fields(value, allowed, code = 'HOST_02_INPUT') {
  if (!object(value) || Object.keys(value).some(key => !allowed.includes(key)))
    throw hostError(code, '参数包含未授权字段或不是对象');
}
export function required(value, name) {
  if (typeof value !== 'string' || !value.trim()) throw hostError('HOST_02_INPUT', `${name}须为非空字符串`);
  return value;
}
export function dependency(value, name) {
  if (typeof value !== 'function') throw hostError('HOST_02_BINDING', `宿主须提供${name}`);
  return value;
}

// Dependency errors may contain file paths, URLs or credentials. Only the Node diagnostic gets them.
export function diagnose(onDiagnostic, error) {
  if (onDiagnostic) { try { onDiagnostic(error); } catch { /* Diagnostics do not decide the operation. */ } }
}
export async function privateCall(fn, code, message, onDiagnostic) {
  try { return await fn(); }
  catch (error) { diagnose(onDiagnostic, error); throw hostError(code, message); }
}
export function synchronousProof(fn, code, message, onDiagnostic) {
  let result;
  try { result = fn(); }
  catch (error) { diagnose(onDiagnostic, error); throw hostError(code, message); }
  if (result?.then) {
    void Promise.resolve(result).catch(error => diagnose(onDiagnostic, error));
    throw hostError('HOST_02_BINDING', '档案访问与上下文证明必须同步提供');
  }
  if (result === false) throw hostError(code, message);
  return result;
}
export async function authorize(assertAccess, scope, onDiagnostic) {
  const result = await privateCall(() => assertAccess(scope), 'HOST_02_ACCESS', '宿主未授权本次操作', onDiagnostic);
  if (result === false) throw hostError('HOST_02_ACCESS', '宿主未授权本次操作');
}

// One serialized owner per resolved file in this Node process; never replace a failed write with RAM state.
const queues = new Map();
export function createAtomicJsonFile({ file, fsOps = fs }) {
  const path = resolve(required(file, 'file'));
  const load = async () => {
    let content;
    try { content = await fsOps.readFile(path, 'utf8'); }
    catch (error) { if (error.code === 'ENOENT') return undefined; throw error; }
    return JSON.parse(content);
  };
  const commit = async value => {
    const bytes = JSON.stringify(value, null, 2);
    const temporary = `${path}.${randomUUID()}.tmp`;
    await fsOps.mkdir(dirname(path), { recursive: true });
    let handle, created = false;
    try {
      handle = await fsOps.open(temporary, 'wx', 0o600); created = true;
      await handle.writeFile(bytes, 'utf8'); await handle.sync(); await handle.close(); handle = undefined;
      for (let retry = 0; ; retry++) {
        try {
          await fsOps.rename(temporary, path);
          created = false;
          break;
        } catch (error) {
          if (retry >= 5 || !['EPERM', 'EBUSY', 'EACCES'].includes(error?.code)) throw error;
          await new Promise(resolve => setTimeout(resolve, 10 * 2 ** retry));
        }
      }
    } catch (error) {
      if (handle) { try { await handle.close(); } catch (closeError) { error.closeError = closeError; } }
      if (created) { try { await fsOps.rm(temporary, { force: true }); } catch (cleanupError) { error.cleanupError = cleanupError; } }
      throw error;
    }
  };
  return Object.freeze({
    async read() { await queues.get(path); return load(); },
    change(transform) {
      const task = (queues.get(path) ?? Promise.resolve()).then(async () => {
        const { value, result } = await transform(await load());
        await commit(value); return result;
      });
      // The caller retains the rejection; the queue tail only releases the next operation.
      const tail = task.then(() => undefined, () => undefined);
      queues.set(path, tail);
      void tail.then(() => { if (queues.get(path) === tail) queues.delete(path); });
      return task;
    },
  });
}

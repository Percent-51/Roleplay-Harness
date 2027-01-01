// Copyright (c) 2026 DeepSeek. MIT; see ../LICENSE and ../NOTICE.md.
// Minimal atomic JSON scope file shared by the goal and todo stores. It keeps
// one serialized writer per resolved path and publishes with a fsynced
// exclusive temporary file, never replacing a failed write with RAM state.
import { randomUUID } from 'node:crypto';
import { mkdir, open, readFile, rename, rm } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

const queues = new Map();

export function createScopeJsonStore(file) {
  if (typeof file !== 'string' || !file) throw new TypeError('Scope JSON path required');
  const path = resolve(file);
  const load = async () => {
    let content;
    try { content = await readFile(path, 'utf8'); }
    catch (error) { if (error.code === 'ENOENT') return undefined; throw error; }
    return JSON.parse(content);
  };
  const commit = async value => {
    const temporary = `${path}.${randomUUID()}.tmp`;
    await mkdir(dirname(path), { recursive: true });
    let handle, created = false;
    try {
      handle = await open(temporary, 'wx', 0o600); created = true;
      await handle.writeFile(JSON.stringify(value, null, 2), 'utf8');
      await handle.sync(); await handle.close(); handle = undefined;
      await rename(temporary, path); created = false;
    } catch (error) {
      if (handle) { try { await handle.close(); } catch (closeError) { error.closeError = closeError; } }
      if (created) { try { await rm(temporary, { force: true }); } catch (cleanupError) { error.cleanupError = cleanupError; } }
      throw error;
    }
  };
  return Object.freeze({
    path,
    async read() { await queues.get(path); return load(); },
    change(transform) {
      const task = (queues.get(path) ?? Promise.resolve()).then(async () => {
        const { value, result } = await transform(await load());
        await commit(value); return result;
      });
      const tail = task.then(() => undefined, () => undefined);
      queues.set(path, tail);
      void tail.then(() => { if (queues.get(path) === tail) queues.delete(path); });
      return task;
    },
  });
}

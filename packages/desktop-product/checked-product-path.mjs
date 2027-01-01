import * as fs from 'node:fs/promises';
import { resolve, isAbsolute } from 'node:path';
import { hostError, required } from './batch1-02-host-support.mjs';

export const badPath = () => hostError('REAL_HOST_PATH', '作品来源必须是受控目录中的普通文件');
export function absoluteRoot(value) {
  required(value, 'root'); if (!isAbsolute(value)) throw badPath(); return resolve(value);
}
// Check every existing component, including junctions. Read-only owners never acquire a NativeStore writer lock.
export async function checkedPath(value) {
  const path = absoluteRoot(value);
  let cursor = path;
  for (;;) {
    try { if ((await fs.lstat(cursor)).isSymbolicLink()) throw badPath(); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    const parent = resolve(cursor, '..'); if (parent === cursor) break; cursor = parent;
  }
  return path;
}

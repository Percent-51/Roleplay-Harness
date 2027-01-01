// SPDX-License-Identifier: AGPL-3.0
import { DatabaseSync } from 'node:sqlite';
import { resolve, toNamespacedPath } from 'node:path';

// Keep logical paths portable. Only the native SQLite boundary needs Windows
// extended names. Leave space below MAX_PATH for rollback journals and WAL.
export function sqliteFilename(file) {
  if (process.platform !== 'win32' || typeof file !== 'string' || !file || file === ':memory:' || file.startsWith('file:')) return file;
  const absolute = resolve(file);
  if (absolute.length < 240) return file;
  const native = toNamespacedPath(absolute);
  // Node 24/26 Win32 VFS: a 1032-byte native filename opens; 1033 fails with SQLITE_CANTOPEN.
  if (Buffer.byteLength(native) > 1032) {
    throw Object.assign(new Error('存档路径过长，请将数据目录或备份目标移到较浅的文件夹后重试。'), { code: 'SQLITE_PATH_TOO_LONG' });
  }
  return native;
}

export function openSqlite(file, options = {}) {
  return new DatabaseSync(sqliteFilename(file), options);
}

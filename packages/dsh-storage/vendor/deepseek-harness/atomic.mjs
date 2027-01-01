// Copyright (c) 2026 DeepSeek. MIT; see LICENSE and NOTICE.md.
// packages/storage/storage-json/src/atomic.ts, with injectable IO and a
// synchronous adaptation for the existing synchronous Agent-Tavern store.
import * as nativeFs from 'node:fs';
import * as nativeAsyncFs from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';

export async function writeAtomic(path, data, fs = nativeAsyncFs) {
  const tmp = join(dirname(path), `.${randomUUID()}.tmp`);
  try {
    const handle = await fs.open(tmp, 'wx', 0o600);
    try {
      await handle.writeFile(data, 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }
    await fs.rename(tmp, path);
    await fsyncDirectory(dirname(path), fs);
  } catch (error) {
    // 与原 LC writer 一致：清理失败不得遮住导致保存失败的原始错误。
    await fs.rm(tmp, { force: true }).catch(() => {});
    throw error;
  }
}

export async function fsyncDirectory(path, fs = nativeAsyncFs) {
  if (process.platform === 'win32') return;
  const handle = await fs.open(path, 'r');
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

export function writeAtomicSync(path, data, fs = nativeFs) {
  const tmp = join(dirname(path), `.${randomUUID()}.tmp`);
  try {
    const fd = fs.openSync(tmp, 'wx', 0o600);
    try {
      fs.writeFileSync(fd, data, 'utf8');
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, path);
    if (process.platform !== 'win32') {
      const directory = fs.openSync(dirname(path), 'r');
      try { fs.fsyncSync(directory); }
      finally { fs.closeSync(directory); }
    }
  } catch (error) {
    try { fs.rmSync(tmp, { force: true }); } catch { /* preserve original write error */ }
    throw error;
  }
}

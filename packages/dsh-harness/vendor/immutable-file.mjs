// Copyright (c) 2026 DeepSeek. MIT; see ../LICENSE and ../NOTICE.md.
// Adapted from attachment/attachment-local/src/store.ts publication and the
// existing dsh-storage atomic writer: staged fsync, exclusive link, cleanup.
import { open, link, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';

export async function publishImmutableFile(target, data) {
  const temporary = join(dirname(target), `.${randomUUID()}.tmp`);
  let staged = false;
  try {
    const handle = await open(temporary, 'wx', 0o600);
    staged = true;
    try { await handle.writeFile(data); await handle.sync(); }
    finally { await handle.close(); }
    try { await link(temporary, target); }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
    await unlink(temporary); staged = false;
    if (process.platform !== 'win32') {
      const directory = await open(dirname(target), 'r');
      try { await directory.sync(); } finally { await directory.close(); }
    }
  } catch (error) {
    if (staged) await unlink(temporary).catch(() => {});
    throw error;
  }
}

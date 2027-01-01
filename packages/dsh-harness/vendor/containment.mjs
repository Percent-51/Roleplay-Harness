// Copyright (c) 2026 DeepSeek. MIT; see ../LICENSE and ../NOTICE.md.
// Adapted from fs/fs-sandbox/src/containment.ts; Node errno stays unchanged.
import { stat } from 'node:fs/promises';
import { dirname, sep } from 'node:path';

function isLexicallyUnder(path, root, caseSensitive) {
  const target = caseSensitive ? path : path.toLowerCase();
  const base = caseSensitive ? root : root.toLowerCase();
  return target === base || target.startsWith(base.endsWith(sep) ? base : base + sep);
}

async function statIfPresent(path) {
  try { return await stat(path, { bigint: true }); }
  catch (error) { if (['ENOENT', 'ENOTDIR'].includes(error.code)) return undefined; throw error; }
}

export async function isPathUnder(path, root, caseSensitive = process.platform !== 'win32') {
  if (isLexicallyUnder(path, root, caseSensitive)) return true;
  const rootInfo = await statIfPresent(root);
  if (!rootInfo) return false;
  let ancestor = path;
  while (true) {
    const info = await statIfPresent(ancestor);
    if (info && info.dev === rootInfo.dev && info.ino === rootInfo.ino) return true;
    const parent = dirname(ancestor);
    if (parent === ancestor) return false;
    ancestor = parent;
  }
}

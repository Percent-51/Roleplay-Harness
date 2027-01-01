import { mkdir, realpath, lstat } from 'node:fs/promises';
import { dirname, isAbsolute, resolve, join } from 'node:path';
import { isPathUnder } from './vendor/containment.mjs';

const denied = message => Object.assign(new Error(message), { code: 'FS_SANDBOX_DENIED' });

/** Resolve every read and write against one canonical root; model paths never grant access. */
export function createFsSandbox({ root }) {
  if (typeof root !== 'string' || !isAbsolute(root)) throw new TypeError('Sandbox root must be an absolute directory');
  const absoluteRoot = resolve(root);
  let ready;
  const canonicalRoot = () => ready ??= mkdir(absoluteRoot, { recursive: true, mode: 0o700 }).then(() => realpath(absoluteRoot));
  return Object.freeze({
    root: absoluteRoot,
    async resolve(path, { allowMissing = false } = {}) {
      if (typeof path !== 'string' || !path || path.includes('\0')) throw denied('沙盒路径必须为非空路径');
      if (path.split(/[\\/]/u).includes('..')) throw denied('沙盒禁止 .. 路径穿越');
      const base = await canonicalRoot(), requested = resolve(base, path);
      if (!await isPathUnder(requested, base)) throw denied('路径位于附件沙盒之外');
      let canonical, existing = requested;
      const suffix = [];
      while (true) {
        try { canonical = await realpath(existing); break; }
        catch (error) {
          if (!allowMissing || error.code !== 'ENOENT') throw error;
          let entry;
          try { entry = await lstat(existing); }
          catch (cause) { if (cause.code !== 'ENOENT') throw cause; }
          if (entry?.isSymbolicLink()) throw denied('符号链接目标不存在，不能证明其位于附件沙盒内');
          const parent = dirname(existing);
          if (parent === existing) throw error;
          suffix.unshift(existing.slice(parent.length + (parent.endsWith('/') || parent.endsWith('\\') ? 0 : 1)));
          existing = parent;
        }
      }
      if (!await isPathUnder(canonical, base)) throw denied('符号链接指向附件沙盒之外');
      return join(canonical, ...suffix);
    },
  });
}

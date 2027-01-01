import path, { resolve, join, isAbsolute, relative, sep, dirname } from 'node:path';
import { lstatSync } from 'node:fs';

// Also embedded verbatim in the generated launchers before the product modules load.
export function portableRoots(path, stat, program, data, testOnly) {
  const reject = () => { throw Object.assign(Error('PORTABLE_DATA_ROOT'), { code: 'PORTABLE_DATA_ROOT' }); };
  if (testOnly && !/^E:[\\/]/i.test(data)) reject();
  for (const value of [program, data]) {
    if (typeof value !== 'string' || !/^[a-z]:[\\/]/i.test(value) || /[\r\n\0]/.test(value)) reject();
    const target = path.resolve(value);
    if (target === path.parse(target).root) reject();
    for (let cursor = target;; cursor = path.dirname(cursor)) {
      try {
        const info = stat(cursor);
        if (info.isSymbolicLink() || !info.isDirectory()) reject();
      } catch (error) {
        if (error.code !== 'ENOENT' || path.dirname(cursor) === cursor) throw error;
      }
      if (path.dirname(cursor) === cursor) break;
    }
  }
  for (const [a, b] of [[program, data], [data, program]]) {
    const rel = path.relative(a, b);
    if (!path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep)) reject();
  }
  return path.resolve(data);
}

export function portableWorkshopScope(dataRoot) {
  return Object.freeze({ [workshopRoot]: join(dataRoot, 'workshop') });
}
const workshopRoot = Symbol('portableWorkshopRoot');

export function desktop02DataRoot(dataRoot, installedDataRoot, code, localAppData = process.env.LOCALAPPDATA, portableProgramRoot) {
  const fail = () => Object.assign(new Error(installedDataRoot === undefined
    ? '须显式指定独立 E 盘数据根' : '安装版须使用当前用户独立 RoleplayHarness02 数据根'), { code });
  if (portableProgramRoot !== undefined) {
    if (installedDataRoot !== undefined) throw fail();
    return portableRoots(path, lstatSync, portableProgramRoot, dataRoot, process.env.RPH_PORTABLE_TEST_E_ONLY === '1');
  }
  if (installedDataRoot === undefined) {
    if (typeof dataRoot !== 'string' || !/^E:[\\/]/i.test(dataRoot)) throw fail();
    return dataRoot;
  }
  if (typeof installedDataRoot !== 'string' || !isAbsolute(installedDataRoot)
    || typeof localAppData !== 'string' || !isAbsolute(localAppData)) throw fail();
  const expected = resolve(join(localAppData, 'RoleplayHarness02'));
  if (resolve(installedDataRoot).toLowerCase() !== expected.toLowerCase()
    || (dataRoot !== undefined && (typeof dataRoot !== 'string' || resolve(dataRoot).toLowerCase() !== expected.toLowerCase()))) throw fail();
  return expected;
}

/** Installed/portable callers are scoped to a single workshop subtree. */
export function desktop02WorkshopPath(value, installedDataRoot, code) {
  const fail = () => Object.assign(new Error('工坊路径须来自开发目录或当前数据根的 workshop 子树'), { code });
  if (typeof value !== 'string' || !isAbsolute(value)) throw fail();
  if (installedDataRoot === undefined) {
    if (!/^[DE]:[\\/]/i.test(value)) throw fail();
    return value;
  }
  const root = installedDataRoot?.[workshopRoot] ?? join(desktop02DataRoot(undefined, installedDataRoot, code), 'workshop');
  const target = resolve(value), rel = relative(root, target);
  if (isAbsolute(rel) || rel === '..' || rel.startsWith('..' + sep)) throw fail();
  for (let cursor = target;; cursor = dirname(cursor)) {
    try { if (lstatSync(cursor).isSymbolicLink()) throw fail(); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (dirname(cursor) === cursor) break;
  }
  return target;
}

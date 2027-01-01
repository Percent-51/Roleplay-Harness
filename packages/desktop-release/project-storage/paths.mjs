import { lstat, mkdir, realpath } from 'node:fs/promises';
import { dirname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const repositoryRoot = fileURLToPath(new URL('../../../', import.meta.url));
export const storageError = (code, message) => Object.assign(new Error(message), { code });
export function containsPath(root, target) {
  const part = relative(root, target);
  return part === '' || (!isAbsolute(part) && part !== '..' && !part.startsWith('..' + sep));
}
export async function assertUnlinkedPath(target) {
  let cursor = resolve(target);
  while (true) {
    try {
      const stat = await lstat(cursor);
      if (stat.isSymbolicLink() || !stat.isDirectory()) throw storageError('PROJECT_STORAGE_PATH', `路径不是普通目录：${cursor}`);
      if (resolve(await realpath(cursor)).toLowerCase() !== cursor.toLowerCase()) throw storageError('PROJECT_STORAGE_PATH', `路径含重解析链接：${cursor}`);
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
    const parent = dirname(cursor); if (parent === cursor) break; cursor = parent;
  }
  return resolve(target);
}
// 仅用于 Windows 工程测试：独立桌面宿主和旧测试共用同一个数据卷。
const desktopTestVolume = 'E:', workspaceVolume = 'D:';
export const desktopTestStorageRoot = process.platform === 'win32' ? join(desktopTestVolume + sep, 'RPH-Storage') : null;
export function workspaceReserveBytes(path) {
  return process.platform === 'win32' && parse(resolve(path)).root.toUpperCase() === workspaceVolume + sep ? 40 * 2 ** 30 : 0;
}

export function projectTempRoot({ storageRoot, desktopTempRoot }, retention) {
  return retention === true || retention === 'unit' || retention === 'ui' ? desktopTempRoot : join(storageRoot, 'temp');
}

export function projectStoragePaths({ root, repository = repositoryRoot, env = process.env, retention } = {}) {
  const selected = root ?? env.RPH_PROJECT_STORAGE_ROOT ?? '.local/project-storage';
  if (typeof selected !== 'string' || !selected) throw storageError('PROJECT_STORAGE_PATH', '专用输出根必须是非空路径。');
  const storageRoot = resolve(repository, selected);
  if (storageRoot.split(/[\\/]/u).some(part => part.toLowerCase() === '.git')) throw storageError('PROJECT_STORAGE_PATH', '输出根不能位于.git内。');
  if (containsPath(storageRoot, resolve(repository))) throw storageError('PROJECT_STORAGE_PATH', '输出根不能是仓库本身或仓库祖先。');
  // 同一清退队列可同时有桌面与离线任务。只有默认根允许选用独立桌面宿主的 E 盘目录。
  const isolated = desktopTestStorageRoot && root === undefined && env.RPH_PROJECT_STORAGE_ROOT === undefined;
  const desktopTempRoot = isolated ? join(desktopTestStorageRoot, '.local', 'project-storage', 'temp') : join(storageRoot, 'temp');
  const tempRoot = projectTempRoot({ storageRoot, desktopTempRoot }, retention);
  return { repositoryRoot: resolve(repository), storageRoot, tempRoot, desktopTempRoot,
    buildRoot: join(storageRoot, 'builds'), recordRoot: join(storageRoot, 'records') };
}
export async function ensureProjectStorage(paths) {
  await assertUnlinkedPath(paths.storageRoot);
  for (const directory of [paths.storageRoot, paths.tempRoot, paths.buildRoot, paths.recordRoot]) {
    await assertUnlinkedPath(directory);
    await mkdir(directory, { recursive: true }); await assertUnlinkedPath(directory);
  }
  return paths;
}

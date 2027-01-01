import { access } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { isAbsolute, join, resolve } from 'node:path';
import { projectStoragePaths, assertUnlinkedPath, containsPath, storageError, repositoryRoot } from './paths.mjs';

/** 返回真正调用原unpacked-driver的维护命令；plan不pack，不创建NEW_OUTPUT。 */
export async function planManagedUnpackedBuild({ resourceFile, preparedRoot, outputRoot, root, repository = repositoryRoot, execute = false } = {}) {
  if ([resourceFile, preparedRoot].some(value => typeof value !== 'string' || !isAbsolute(value))) throw storageError('PROJECT_BUILD_INPUT', 'RESOURCE与PREPARED须显式绝对路径。');
  if (typeof execute !== 'boolean') throw new TypeError('execute须为boolean。');
  const paths = projectStoragePaths({ root, repository });
  const output = outputRoot === undefined ? join(paths.buildRoot, randomUUID(), 'unpacked') : resolve(outputRoot);
  if (outputRoot !== undefined && !isAbsolute(outputRoot)) throw storageError('PROJECT_BUILD_INPUT', '显式NEW_OUTPUT须绝对路径。');
  if (containsPath(preparedRoot, output) || containsPath(output, preparedRoot)) throw storageError('DESKTOP_BUILD_INPUT', '新pack输出不能覆盖准备产物。');
  await assertUnlinkedPath(output);
  try { await access(output); throw storageError('DESKTOP_OUTPUT_EXISTS', 'pack输出已存在，指定新的输出。'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  return { format: 'roleplay-harness-managed-unpacked-command@1', cwd: resolve(repository), executable: process.execPath,
    args: [join(repository, 'tools/project-run.mjs'), '--kind', 'build', '--storage-root', paths.storageRoot, '--',
      join(repository, 'packages/desktop-release/unpacked-driver.mjs'), execute ? '--execute' : '--plan', resourceFile, preparedRoot, output],
    preparedRoot, outputRoot: output, executed: false };
}

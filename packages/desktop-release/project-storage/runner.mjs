import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { desktopTestStorageRoot, ensureProjectStorage, projectStoragePaths, storageError } from './paths.mjs';
import { checkSpace, registerSuccess, sweep, validatePolicy } from './retention.mjs';

/** 只在新child环境选temp；不改当前process.env，不推定孙进程已经结束。 */
export async function runProjectNode(args, options = {}, dependencies = {}) {
  if (!Array.isArray(args) || args.some(arg => typeof arg !== 'string')) throw new TypeError('Node args须为字符串数组。');
  const kind = options.kind ?? 'command';
  if (!['test', 'build', 'command'].includes(kind)) throw storageError('PROJECT_RUN_USAGE', 'kind须为test/build/command。');
  const { retention, workload } = options;
  if (retention !== undefined) validatePolicy(kind, retention);
  if (retention && args.at(-1) === '--test') throw storageError('PROJECT_RUN_USAGE', '自动清退只用于明确指定的测试，请提供测试文件。');
  if (workload !== undefined && workload !== 'bulk') throw storageError('PROJECT_RUN_USAGE', '大批量任务使用 --workload bulk。');
  if (retention && (args.includes('--execute') || args.includes('--plan'))) throw storageError('PROJECT_RUN_USAGE', '不自动退役发行或预演任务。');
  const bulk = workload === 'bulk' || (args.includes('--test') && (args.at(-1) === '--test' || args.includes('tests/*.test.mjs')));
  const paths = await ensureProjectStorage(projectStoragePaths(options));
  const parent = options.env ?? process.env;
  if (kind !== 'command' || bulk) {
    const roots = [paths.storageRoot, paths.tempRoot, parent.RPH_TEST_OUTPUT, parent.RPH_TEST_BUILD, parent.RPH_STORAGE_ROOT]
      .filter(Boolean).map(path => resolve(options.cwd ?? process.cwd(), path));
    // 旧测试仍会向此固定根写入，不要只看仓库所在卷的余量。
    if (!retention && desktopTestStorageRoot && (bulk || args.includes('--test'))) {
      try { if ((await stat(desktopTestStorageRoot)).isDirectory()) roots.push(desktopTestStorageRoot); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
    const reserveWorkspace = retention === 'offline' || (kind === 'build' && retention !== undefined);
    await checkSpace(new Set(roots), bulk, dependencies, reserveWorkspace);
  }
  const id = randomUUID(), recordRoot = join(paths.recordRoot, id);
  const tempRoot = join(paths.tempRoot, id), buildRoot = join(paths.buildRoot, id);
  await mkdir(recordRoot); await mkdir(tempRoot); if (kind === 'build') await mkdir(buildRoot);
  const env = { ...parent, TEMP: tempRoot, TMP: tempRoot, TMPDIR: tempRoot,
    RPH_PROJECT_RUN_ID: id, RPH_PROJECT_BUILD_ROOT: buildRoot };
  if (kind === 'build' && retention) env.RPH_STORAGE_ROOT ??= paths.storageRoot;
  if (kind === 'test' && retention) {
    env.RPH_TEST_OUTPUT ??= tempRoot;
    if (env.RPH_TEST_BUILD === undefined) {
      env.RPH_STORAGE_ROOT ??= tempRoot;
      env.RPH_TEST_BUILD = join(env.RPH_STORAGE_ROOT, 'builds');
      if (env.RPH_STORAGE_ROOT === tempRoot) await mkdir(env.RPH_TEST_BUILD);
    }
  }
  const executable = options.executable ?? process.execPath, cwd = options.cwd ?? process.cwd();
  const record = { format: 'roleplay-harness-project-run@1', id, owner: 'project-run', kind,
    repositoryRoot: paths.repositoryRoot, cwd, tempRoot, buildRoot, command: { executable, args },
    ...(retention ? { retention } : {}), state: 'running', startedAt: new Date().toISOString(), pid: null };
  // 先留未知在途记录；spawn失败也不会被误当ended。
  await writeFile(join(recordRoot, 'started.json'), JSON.stringify(record, null, 2) + '\n', { flag: 'wx' });
  let child, spawnFailure, pidRecordingError, pidRecording = Promise.resolve();
  const outcome = await new Promise((fulfil) => {
    try { child = (dependencies.spawn ?? spawn)(executable, args, { cwd, env, stdio: options.stdio ?? 'inherit', shell: false }); }
    catch (error) { spawnFailure = error; fulfil({ code: null, signal: null }); return; }
    record.pid = child.pid ?? null;
    pidRecording = writeFile(join(recordRoot, 'process.json'), JSON.stringify({ id, pid: record.pid }, null, 2) + '\n', { flag: 'wx' })
      .catch(error => { pidRecordingError = error; });
    child.once('error', error => { spawnFailure = error; });
    child.once('close', (code, signal) => fulfil({ code, signal }));
  });
  // spawn后即记录PID；只等待该次写入结束，不覆盖启动前像。
  await pidRecording;
  const terminal = { ...record, state: spawnFailure ? 'failed' : 'exited', endedAt: new Date().toISOString(),
    exitCode: outcome.code, signal: outcome.signal, error: spawnFailure ? { name: spawnFailure.name, code: spawnFailure.code, message: spawnFailure.message } : null,
    descendantsEnded: false };
  let recordingError = pidRecordingError;
  try { await writeFile(join(recordRoot, 'terminal.json'), JSON.stringify(terminal, null, 2) + '\n', { flag: 'wx' }); }
  catch (error) { recordingError = error; }
  let maintenance;
  if (retention && !recordingError && !spawnFailure && outcome.code === 0 && outcome.signal === null) {
    try {
      await registerSuccess(paths, terminal);
      maintenance = await sweep(paths, dependencies);
    } catch (error) { recordingError = error; }
  }
  return { ...outcome, error: spawnFailure, recordingError, terminal, recordRoot, tempRoot, buildRoot, maintenance };
}

export function parseProjectRunArgs(args) {
  const separator = args.indexOf('--');
  if (separator < 0) throw storageError('PROJECT_RUN_USAGE', '用法：node tools/project-run.mjs [--kind test|build|command] [--storage-root ROOT] -- 原Node参数');
  const options = {};
  for (let index = 0; index < separator; index += 2) {
    const name = args[index], value = args[index + 1];
    if (!value || index + 1 >= separator || !['--kind', '--storage-root', '--retention', '--workload'].includes(name)) throw storageError('PROJECT_RUN_USAGE', 'runner选项须为具名值，--之后才是Node参数。');
    options[name === '--storage-root' ? 'root' : name.slice(2)] = value;
  }
  return { args: args.slice(separator + 1), options };
}

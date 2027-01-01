import * as fs from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { containsPath, releasePath } from './layout.mjs';
import { inspectInstallerHelperPe } from './installer-helper-compile.mjs';
import { INSTALLER_ASSETS } from './nsis-driver.mjs';

const fail = message => Object.assign(new Error(message), { code: 'DESKTOP_INSTALLER_ASSET_SUPPLY' });
const failures = new WeakMap();
export const installerAssetsFailureEvidence = error => failures.get(error) ?? null;

async function ordinary(path, io, directory = false) {
  const stat = await io.lstat(path);
  if (stat.isSymbolicLink() || !(directory ? stat.isDirectory() : stat.isFile())
    || resolve(await io.realpath(path)).toLowerCase() !== resolve(path).toLowerCase()) throw fail(`不是准确普通输入：${path}`);
  return stat;
}
async function writeNew(path, body, io) {
  const handle = await io.open(path, 'wx');
  let primary;
  try { await handle.writeFile(body); await handle.sync(); }
  catch (error) { primary = error; throw error; }
  finally { try { await handle.close(); } catch (error) { if (!primary) throw error; } }
}

/** Join a completed original helper supply to one frozen installer-ui group. No build/install. */
export async function prepareInstallerAssetsSupply({ resources, helperSupply, outputRoot }, { fileSystem: io = fs } = {}) {
  if (!isAbsolute(outputRoot ?? '')) throw fail('须给新资产输出绝对路径。');
  const output = resolve(outputRoot), groups = resources?.groups?.filter(row => row.destination === 'installer-ui');
  if (groups?.length !== 1) throw fail('需要唯一原 installer-ui 组。');
  const group = groups[0];
  if (!isAbsolute(group.sourceRoot ?? '') || !Array.isArray(group.files) || !group.files.length
    || new Set(group.files).size !== group.files.length || !Array.isArray(group.licenseFiles) || !group.licenseFiles.length
    || new Set(group.licenseFiles).size !== group.licenseFiles.length || group.licenseFiles.some(file => !group.files.includes(file))) throw fail('原品牌组须有完整无重复库存及许可。');
  if (group.files.includes('window-frame.dll') || group.files.includes('LICENSE.helper-DSH-MIT.txt')) throw fail('原组已有 helper 目标，保原供应，不覆盖。');
  if (helperSupply?.format !== 'rph-original-installer-helper-supply@1' || helperSupply.complete !== true
    || helperSupply.activeWrites !== 0 || helperSupply.supplied !== true || helperSupply.dllExecuted !== false
    || helperSupply.compilerResult?.processExitCode !== 0 || helperSupply.compilerResult?.launcherExitCode !== 0
    || helperSupply.compilerResult?.originalReceipt?.scriptSucceeded !== true
    || helperSupply.compilerResult?.originalReceipt?.nativeExitCode !== 0 || !isAbsolute(helperSupply.sourceFile ?? '')
    || !isAbsolute(helperSupply.originalDll ?? '')) throw fail('需要真实完整原 helper 成功供件。');
  const licenses = helperSupply.licenseFiles;
  if (!Array.isArray(licenses) || licenses.length !== 1 || licenses[0].path !== 'LICENSE'
    || !isAbsolute(licenses[0].sourceFile ?? '')) throw fail('缺原 helper LICENSE 来源。');
  const roots = [group.sourceRoot, dirname(helperSupply.sourceFile), dirname(helperSupply.originalDll), dirname(licenses[0].sourceFile)];
  if (roots.some(root => containsPath(root, output) || containsPath(output, root))) throw fail('新输出不能覆盖原品牌或 helper 来源。');
  await ordinary(group.sourceRoot, io, true); await ordinary(dirname(output), io, true);
  // access is not used as an existence oracle; preserve non-ENOENT errors and old roots.
  try { await io.lstat(output); throw fail('输出已存在，保原 partial/产物。'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  const captured = [];
  for (const file of group.files) {
    const sourceFile = releasePath(group.sourceRoot, file);
    await ordinary(sourceFile, io);
    captured.push({ file, sourceFile, body: await io.readFile(sourceFile) });
  }
  if (INSTALLER_ASSETS.filter(name => name !== 'window-frame.dll').some(name => !group.files.includes(name))) throw fail('原品牌组缺准确安装资产。');
  await ordinary(helperSupply.sourceFile, io);
  const dll = await io.readFile(helperSupply.sourceFile), pe = inspectInstallerHelperPe(dll);
  await ordinary(helperSupply.originalDll, io);
  if (!(await io.readFile(helperSupply.originalDll)).equals(dll)
    || dll.length !== helperSupply.bytes || !isDeepStrictEqual(pe, helperSupply.pe)
    || helperSupply.files?.length !== 1 || helperSupply.files[0].path !== 'window-frame.dll'
    || resolve(helperSupply.files[0].sourceFile) !== resolve(helperSupply.sourceFile) || helperSupply.files[0].bytes !== dll.length) throw fail('helper 文件与完整供件不一致。');
  await ordinary(licenses[0].sourceFile, io);
  const license = await io.readFile(licenses[0].sourceFile);
  if (license.length !== licenses[0].bytes || !license.equals(Buffer.from(licenses[0].base64 ?? '', 'base64'))) throw fail('helper 原许可正文漂移。');
  captured.push({ file: 'window-frame.dll', sourceFile: helperSupply.sourceFile, body: dll },
    { file: 'LICENSE.helper-DSH-MIT.txt', sourceFile: licenses[0].sourceFile, body: license });
  const evidence = { copied: [], supplied: false, partialPreserved: true, autoRetry: false, diagnosticErrors: [] };
  let created = false;
  try {
    await io.mkdir(output); created = true; const assets = join(output, 'assets'); await io.mkdir(assets);
    for (const row of captured) {
      const target = releasePath(assets, row.file); await io.mkdir(dirname(target), { recursive: true });
      await writeNew(target, row.body, io);
      if (!(await io.readFile(target)).equals(row.body)) throw fail(`复制后正文不一致：${row.file}`);
      evidence.copied.push(row.file);
    }
    const selected = { ...group, sourceRoot: assets, files: captured.map(row => row.file),
      licenseFiles: [...group.licenseFiles, 'LICENSE.helper-DSH-MIT.txt'] };
    const updated = { ...resources, groups: resources.groups.map(row => row === group ? selected : row) };
    const resourceFile = join(output, 'RESOURCE-INPUTS.json');
    await writeNew(resourceFile, JSON.stringify(updated, null, 2) + '\n', io);
    const result = { format: 'rph-installer-asset-supply@1', complete: true, activeWrites: 0,
      resourceFile, group: selected, files: captured.map(({ file, sourceFile, body }) => ({ file, sourceFile, bytes: body.length })),
      helper: { pe, originalScript: helperSupply.originalScript, originalArguments: helperSupply.originalArguments,
        sourceFiles: helperSupply.sourceFiles, licenseFiles: licenses, compilerResult: helperSupply.compilerResult },
      originalInterfaces: resources.originalInterfaces, supplied: true, installerBuilt: false, installed: false, started: false, aclModified: false };
    evidence.supplied = true;
    await writeNew(join(output, 'ASSET-SUPPLY.json'), JSON.stringify(result, null, 2) + '\n', io);
    return result;
  } catch (error) {
    try { if (created) await writeNew(join(output, 'FAILURE.json'), JSON.stringify({ ...evidence,
      originalError: { code: error.code, message: error.message } }, null, 2) + '\n', io); }
    catch (secondary) { evidence.diagnosticErrors.push(secondary); }
    failures.set(error, evidence); throw error;
  }
}

export async function runInstallerAssetsSupply(args) {
  if (args.length !== 4 || args[0] !== '--prepare') throw fail('用法：--prepare RESOURCE-INPUTS.json HELPER-FILE-SUPPLY.json NEW-ASSET-OUTPUT');
  return prepareInstallerAssetsSupply({ resources: JSON.parse(await fs.readFile(resolve(args[1]), 'utf8')),
    helperSupply: JSON.parse(await fs.readFile(resolve(args[2]), 'utf8')), outputRoot: resolve(args[3]) });
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runInstallerAssetsSupply(process.argv.slice(2)).then(value => console.log(JSON.stringify(value, null, 2)), error => {
    console.error(error); console.error(installerAssetsFailureEvidence(error)); process.exitCode = 1;
  });
}

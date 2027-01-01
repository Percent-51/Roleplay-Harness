import { access, lstat, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildWindowsCandidate } from './builder.mjs';
import { FIXED_RUNTIME, PRODUCT, containsPath } from './layout.mjs';

const error = (code, message) => Object.assign(new Error(message), { code });

/** 新dir能力只选择原builder目标，不改变既有NSIS调用或pack hooks。 */
export function createUnpackedBuilder(builder) {
  if (typeof builder?.build !== 'function' || typeof builder.createTargets !== 'function'
    || !builder.Platform?.WINDOWS || builder.DIR_TARGET !== 'dir') throw new TypeError('需要固定builder的Windows dir目标接口。');
  return { build(options) {
    return builder.build({ ...options,
      targets: builder.createTargets([builder.Platform.WINDOWS], builder.DIR_TARGET, 'x64') });
  } };
}

export async function loadUnpackedTools(resourceInputs) {
  const api = resourceInputs.originalInterfaces;
  const require = createRequire(pathToFileURL(api.builder));
  const manifest = JSON.parse(await readFile(require.resolve('electron-builder/package.json'), 'utf8'));
  if (manifest.version !== FIXED_RUNTIME.builder) throw error('DESKTOP_BUILDER_VERSION', '固定electron-builder版本不符。');
  const builder = require(api.builder);
  const tools = { builder };
  for (const name of ['installWindowsDirectoryInstaller', 'prepareWindowsAsarUnpack', 'verifyWindowsAsarUnpack',
    'officePackageDirectories', 'verifyDesktopRuntime', 'resolvePrimaryRuntime']) {
    const descriptor = api[name];
    if (!descriptor?.module || descriptor.export !== name) throw error('DESKTOP_BUILD_INTERFACE', `缺准确原接口：${name}`);
    tools[name] = (await import(pathToFileURL(descriptor.module).href))[name];
    if (typeof tools[name] !== 'function') throw error('DESKTOP_BUILD_INTERFACE', `原接口未导出：${name}`);
  }
  return tools;
}

/** ①实际pack时调用；导入与plan阶段不运行builder、安装器、Host或下载。 */
export async function buildWindowsUnpackedCandidate(input, tools) {
  const { stageRoot, outputDir, electronDist, installerUi } = input;
  for (const value of [stageRoot, outputDir, electronDist, installerUi]) {
    if (typeof value !== 'string' || !isAbsolute(value)) throw error('DESKTOP_BUILD_INPUT', '准备产物、输出和工具根须显式绝对路径。');
  }
  if (containsPath(stageRoot, outputDir) || containsPath(outputDir, stageRoot)) throw error('DESKTOP_BUILD_INPUT', '新pack输出不能覆盖准备产物。');
  try { await access(outputDir); throw error('DESKTOP_OUTPUT_EXISTS', 'pack输出已存在，请保留原产物并指定新输出。'); }
  catch (failure) { if (failure.code !== 'ENOENT') throw failure; }
  const prepared = JSON.parse(await readFile(join(stageRoot, 'PREPARED.json'), 'utf8'));
  if (prepared.format !== 'roleplay-harness-desktop-preparation@1' || prepared.product?.version !== PRODUCT.version
    || prepared.runtime?.dsh !== FIXED_RUNTIME.dsh || prepared.runtime?.electron !== FIXED_RUNTIME.electron) {
    throw error('DESKTOP_BUILD_INPUT', '需要本产品正常prepare生成的准确PREPARED输入。');
  }
  for (const file of [join(electronDist, 'electron.exe'), join(installerUi, 'icon.png'), join(installerUi, 'tray.ico')]) {
    const stat = await lstat(file);
    if (!stat.isFile() || stat.isSymbolicLink()) throw error('DESKTOP_BUILD_INPUT', `工具或图标不是普通固定文件：${file}`);
  }
  if (typeof tools?.resolvePrimaryRuntime !== 'function') throw new TypeError('缺原resolvePrimaryRuntime接口。');
  await tools.resolvePrimaryRuntime(join(stageRoot, 'runtime', 'primary-runtime'));
  const artifacts = await buildWindowsCandidate(input, { ...tools, builder: createUnpackedBuilder(tools.builder) });
  const appOutDir = join(outputDir, 'win-unpacked');
  const executable = join(appOutDir, `${PRODUCT.name}.exe`);
  const resourcesRoot = join(appOutDir, 'resources');
  for (const file of [executable, join(resourcesRoot, 'app.asar'), join(resourcesRoot, 'product', 'desktop-release.json')]) {
    const stat = await lstat(file);
    if (!stat.isFile() || stat.isSymbolicLink()) throw error('DESKTOP_BUILD_OUTPUT', `缺普通运行产物：${file}`);
  }
  await tools.resolvePrimaryRuntime(join(resourcesRoot, 'runtime', 'primary-runtime'));
  const result = { format: 'roleplay-harness-unpacked-build@1', product: PRODUCT, runtime: FIXED_RUNTIME,
    target: 'dir', appOutDir, executable, resourcesRoot, artifacts, installerBuilt: false, installed: false, started: false };
  await writeFile(join(outputDir, 'UNPACKED.json'), JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
  return result;
}

export async function runUnpackedDriver(args, dependencies = {}) {
  if (![4, 5].includes(args.length) || !['--plan', '--execute'].includes(args[0])) {
    throw error('DESKTOP_BUILD_USAGE', '用法：node unpacked-driver.mjs --plan|--execute RESOURCE-INPUTS.json PREPARED_ROOT NEW_OUTPUT [RESULT.json]');
  }
  const [mode, resourceFile, stage, output, resultFile] = args;
  const resources = JSON.parse(await readFile(resolve(resourceFile), 'utf8'));
  const assets = resources.groups.find(group => group.destination === 'installer-ui');
  if (!assets) throw error('DESKTOP_BUILD_INPUT', 'RESOURCE缺已准备安装品牌资产组。');
  const input = { stageRoot: resolve(stage), outputDir: resolve(output), electronDist: resources.electronDist,
    installerUi: assets.sourceRoot, installerLanguages: [] };
  const plan = { format: 'roleplay-harness-unpacked-plan@1', input, originalInterfaces: resources.originalInterfaces,
    builderEnvironment: resources.builderEnvironment, target: 'dir', asar: true, installerBuilt: false,
    expectedExecutable: join(input.outputDir, 'win-unpacked', `${PRODUCT.name}.exe`),
    nsisRemaining: resources.remainingInputs, executed: false };
  if (mode === '--plan') {
    if (resultFile) await writeFile(resolve(resultFile), JSON.stringify(plan, null, 2) + '\n', { flag: 'wx' });
    return plan;
  }
  const keys = Object.keys(resources.builderEnvironment ?? {});
  const before = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  try {
    for (const key of keys) process.env[key] = resources.builderEnvironment[key];
    const tools = dependencies.tools ?? await loadUnpackedTools(resources);
    return await buildWindowsUnpackedCandidate(input, tools);
  } finally {
    for (const key of keys) if (before[key] === undefined) delete process.env[key]; else process.env[key] = before[key];
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runUnpackedDriver(process.argv.slice(2)).then(value => console.log(JSON.stringify(value, null, 2)), failure => {
    console.error(failure); process.exitCode = 1;
    process.once('exit', () => { process.exitCode = 1; });
  });
}

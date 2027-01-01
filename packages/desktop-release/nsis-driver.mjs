import { access, copyFile, lstat, mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildWindowsCandidate } from './builder.mjs';
import { prepareInstallerUi } from './installer.mjs';
import { loadUnpackedTools } from './unpacked-driver.mjs';
import { PRODUCT, FIXED_RUNTIME, containsPath, releasePath } from './layout.mjs';
import { withRegistrationBuildProjection, registrationBuildFailureEvidence } from './registration-build-projection.mjs';

const fail = (code, message) => Object.assign(new Error(message), { code });
export const INSTALLER_ASSETS = Object.freeze(['window-frame.dll', 'icon.png', 'tray.ico', 'brand.bmp',
  'brand-2x.bmp', 'brand-dark.bmp', 'brand-dark-2x.bmp', 'uninstaller-sidebar.bmp']);

async function fixedFile(root, file) {
  const path = releasePath(root, file);
  const stat = await lstat(path);
  if (!stat.isFile() || stat.isSymbolicLink() || !containsPath(root, await realpath(path))) {
    throw fail('DESKTOP_INSTALLER_INPUT', `安装构建输入不是固定普通文件：${file}`);
  }
  return path;
}

export async function inspectNsisInput(input) {
  if (input.retainPreviousInstallation !== undefined && typeof input.retainPreviousInstallation !== 'boolean') throw fail('DESKTOP_INSTALLER_INPUT', 'retainPreviousInstallation存在时必须为明确布尔值。');
  const { stageRoot, outputDir, electronDist, assetRoot, upstreamRoot, licenseFiles } = input;
  for (const root of [stageRoot, outputDir, electronDist, assetRoot, upstreamRoot]) {
    if (typeof root !== 'string' || !isAbsolute(root)) throw fail('DESKTOP_INSTALLER_INPUT', '所有构建根须显式绝对路径。');
  }
  for (const root of [stageRoot, electronDist, assetRoot, upstreamRoot]) {
    if (containsPath(root, outputDir) || containsPath(outputDir, root)) {
      throw fail('DESKTOP_INSTALLER_INPUT', '新安装器输出不能覆盖准备产物或固定输入。');
    }
  }
  try { await access(outputDir); throw fail('DESKTOP_OUTPUT_EXISTS', '安装器输出已存在，保留原产物并选择新目录。'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  const prepared = JSON.parse(await readFile(join(stageRoot, 'PREPARED.json'), 'utf8'));
  if (prepared.format !== 'roleplay-harness-desktop-preparation@1' || prepared.product?.name !== PRODUCT.name
    || prepared.product?.version !== PRODUCT.version || prepared.runtime?.dsh !== FIXED_RUNTIME.dsh
    || prepared.runtime?.electron !== FIXED_RUNTIME.electron) {
    throw fail('DESKTOP_INSTALLER_INPUT', '需要当前产品正常prepare的PREPARED身份。');
  }
  const assetStat = await lstat(assetRoot);
  if (!assetStat.isDirectory() || assetStat.isSymbolicLink()) throw fail('DESKTOP_INSTALLER_INPUT', '品牌资产根不是固定目录。');
  const assets = await realpath(assetRoot);
  const missing = [];
  for (const name of INSTALLER_ASSETS) {
    try { await fixedFile(assets, name); }
    catch (error) {
      if (name !== 'window-frame.dll' || error.code !== 'ENOENT') throw error;
      missing.push({ name, code: 'DESKTOP_INSTALLER_HELPER', message: '缺原window-frame.dll，先完成受管x86 helper编译。' });
    }
  }
  if (!Array.isArray(licenseFiles) || !licenseFiles.length || new Set(licenseFiles).size !== licenseFiles.length) {
    throw fail('DESKTOP_INSTALLER_INPUT', '安装品牌资产须携带明确许可文件。');
  }
  for (const name of licenseFiles) {
    if (INSTALLER_ASSETS.includes(name) || ['installer.nsh', 'strings.nsh', 'locales.json'].includes(name)) {
      throw fail('DESKTOP_INSTALLER_INPUT', '许可文件不能覆盖原安装UI目标。');
    }
    await fixedFile(assets, name);
  }
  await fixedFile(await realpath(electronDist), 'electron.exe');
  return { missing, assetRoot: assets, preparedFormat: prepared.format };
}

export async function loadNsisTools(resources) {
  const tools = await loadUnpackedTools(resources);
  for (const name of ['readInstallerLocales', 'renderInstallerStrings']) {
    const descriptor = resources.originalInterfaces[name];
    if (!descriptor?.module || descriptor.export !== name) throw fail('DESKTOP_BUILD_INTERFACE', `缺准确原接口：${name}`);
    tools[name] = (await import(pathToFileURL(descriptor.module).href))[name];
    if (typeof tools[name] !== 'function') throw fail('DESKTOP_BUILD_INTERFACE', `原接口未导出：${name}`);
  }
  return tools;
}

export async function buildNsisCandidate(input, tools) {
  const checked = await inspectNsisInput(input);
  if (checked.missing.length) throw fail(checked.missing[0].code, checked.missing[0].message);
  if (['readInstallerLocales', 'renderInstallerStrings', 'resolvePrimaryRuntime'].some(name => typeof tools?.[name] !== 'function')) {
    throw new TypeError('缺原locale／primary接口。');
  }
  await tools.resolvePrimaryRuntime(join(input.stageRoot, 'runtime', 'primary-runtime'));
  const locales = tools.readInstallerLocales();
  await mkdir(input.outputDir);
  const installerUi = join(input.outputDir, 'installer-ui');
  const ui = await prepareInstallerUi({ upstreamRoot: input.upstreamRoot, outputDir: installerUi,
    assetRoot: checked.assetRoot, locales, renderInstallerStrings: tools.renderInstallerStrings, retainPreviousInstallation: input.retainPreviousInstallation });
  for (const file of input.licenseFiles) {
    const target = releasePath(installerUi, file);
    await mkdir(dirname(target), { recursive: true });
    await copyFile(releasePath(checked.assetRoot, file), target, constants.COPYFILE_EXCL);
  }
  const buildInput = { stageRoot: input.stageRoot, outputDir: input.outputDir,
    electronDist: input.electronDist, installerUi, installerLanguages: ui.installerLanguages, installerLicenseFiles: input.licenseFiles };
  const artifacts = input.retainPreviousInstallation === true
    ? await withRegistrationBuildProjection({ upstreamRoot: input.upstreamRoot, installerUi }, tools.installWindowsDirectoryInstaller,
      installWindowsDirectoryInstaller => buildWindowsCandidate(buildInput, { ...tools, installWindowsDirectoryInstaller }))
    : await buildWindowsCandidate(buildInput, tools);
  const executable = join(input.outputDir, `roleplay-harness-${PRODUCT.version}-win-x64-candidate.exe`);
  const appOutDir = join(input.outputDir, 'win-unpacked');
  const resourcesRoot = join(appOutDir, 'resources');
  for (const path of [executable, join(appOutDir, `${PRODUCT.name}.exe`), join(resourcesRoot, 'app.asar'),
    join(resourcesRoot, 'product', 'desktop-release.json')]) {
    const stat = await lstat(path);
    if (!stat.isFile() || stat.isSymbolicLink()) throw fail('DESKTOP_INSTALLER_OUTPUT', `缺普通安装产物：${path}`);
  }
  for (const file of input.licenseFiles) {
    const target = await fixedFile(resourcesRoot, `licenses/desktop-installer/${file}`);
    if (!(await readFile(target)).equals(await readFile(releasePath(checked.assetRoot, file)))) {
      throw fail('DESKTOP_INSTALLER_OUTPUT', `安装许可正文与固定来源不一致：${file}`);
    }
  }
  await tools.resolvePrimaryRuntime(join(resourcesRoot, 'runtime', 'primary-runtime'));
  const result = { format: 'roleplay-harness-nsis-build@1', product: PRODUCT, runtime: FIXED_RUNTIME,
    target: 'nsis', executable, appOutDir, resourcesRoot, installerUi, installerLanguages: ui.installerLanguages,
    licenseFiles: input.licenseFiles, artifacts, installerBuilt: true, installed: false, started: false,
    ...(input.retainPreviousInstallation === true ? { previousInstallationRetention: { enabled: true, receipt: ui.retention.runtimeReceipt, actualUpgradeVerified: false, dataRollbackIncluded: false } } : {}) };
  await writeFile(join(input.outputDir, 'NSIS.json'), JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
  return result;
}

export async function runNsisDriver(args, dependencies = {}) {
  if (![4, 5].includes(args.length) || !['--plan', '--execute'].includes(args[0])
    || (args[0] === '--execute' && args.length === 5)) {
    throw fail('DESKTOP_BUILD_USAGE', '用法：node nsis-driver.mjs --plan|--execute RESOURCE-INPUTS.json PREPARED_ROOT NEW_OUTPUT [PLAN.json]');
  }
  const [mode, resourceFile, stage, output, planFile] = args;
  const resources = JSON.parse(await readFile(resolve(resourceFile), 'utf8'));
  const assets = resources.groups?.filter(group => group.destination === 'installer-ui');
  if (assets?.length !== 1) throw fail('DESKTOP_INSTALLER_INPUT', 'RESOURCE须给一个准确固定品牌资产组。');
  const input = { stageRoot: resolve(stage), outputDir: resolve(output), electronDist: resources.electronDist,
    assetRoot: assets[0].sourceRoot, licenseFiles: assets[0].licenseFiles, upstreamRoot: resources.upstreamRoot,
    ...(Object.hasOwn(resources, 'retainPreviousInstallation') ? { retainPreviousInstallation: resources.retainPreviousInstallation } : {}) };
  const inspection = await inspectNsisInput(input);
  const plan = { format: 'roleplay-harness-nsis-plan@1', input, originalInterfaces: resources.originalInterfaces,
    builderEnvironment: resources.builderEnvironment, target: 'nsis', asar: true,
    missing: inspection.missing, canBuild: !inspection.missing.length, executed: false,
    expectedExecutable: join(input.outputDir, `roleplay-harness-${PRODUCT.version}-win-x64-candidate.exe`) };
  if (mode === '--plan') {
    if (planFile) {
      const target = resolve(planFile);
      if ([input.stageRoot, input.assetRoot, input.electronDist, input.upstreamRoot, input.outputDir].some(root => containsPath(root, target))) {
        throw fail('DESKTOP_INSTALLER_INPUT', 'plan记录不能写入固定输入或尚未创建的pack输出。');
      }
      await writeFile(target, JSON.stringify(plan, null, 2) + '\n', { flag: 'wx' });
    }
    return plan;
  }
  if (inspection.missing.length) throw fail(inspection.missing[0].code, inspection.missing[0].message);
  const keys = Object.keys(resources.builderEnvironment ?? {});
  const before = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  try {
    for (const key of keys) process.env[key] = resources.builderEnvironment[key];
    const tools = dependencies.tools ?? await loadNsisTools(resources);
    return await buildNsisCandidate(input, tools);
  } finally {
    for (const key of keys) if (before[key] === undefined) delete process.env[key]; else process.env[key] = before[key];
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runNsisDriver(process.argv.slice(2)).then(value => console.log(JSON.stringify(value, null, 2)), error => {
    console.error(error);
    const evidence = registrationBuildFailureEvidence(error); if (evidence) console.error(evidence);
    process.exitCode = 1;
    process.once('exit', () => { process.exitCode = 1; });
  });
}

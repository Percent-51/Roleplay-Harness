import { copyFile, lstat, mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { projectInstallerTemplate } from './shell-projection.mjs';
import { PRODUCT, containsPath } from './layout.mjs';
import { projectInstallationRetention } from './installation-retention-projection.mjs';
import { loadRegistrationBuildInputs, projectRegistryAddInstallInfo, projectCustomInstallRegistration } from './registration-build-projection.mjs';

export function productInstallerLocales(locales) {
  return locales.map(locale => {
    const project = fields => Object.fromEntries(Object.entries(fields).map(([key, value]) =>
      [key, value.replaceAll('DeepSeek Harness', PRODUCT.name)]));
    return { ...locale, strings: project(locale.strings), uninstaller: project(locale.uninstaller) };
  });
}

/** 最终build前准备新的NSIS目录；helper/品牌资产由①固定输入，不运行上游品牌生成器。 */
export async function prepareInstallerUi({ upstreamRoot, outputDir, assetRoot, locales, renderInstallerStrings, retainPreviousInstallation = false }) {
  const scripts = join(upstreamRoot, 'apps', 'desktop', 'scripts');
  const template = projectInstallerTemplate(await readFile(join(scripts, 'installer.nsh'), 'utf8'), {
    installerSourceDir: join(upstreamRoot, 'apps', 'desktop', 'installer'), installerBuildDir: outputDir,
    restartBannerFile: join(scripts, 'restart-banner.nsh'),
  });
  const names = ['window-frame.dll', 'icon.png', 'tray.ico', 'brand.bmp', 'brand-2x.bmp',
    'brand-dark.bmp', 'brand-dark-2x.bmp', 'uninstaller-sidebar.bmp'];
  // 确认固定资产齐全后创建，原目标已存在就保留，不覆盖旧准备产物。
  const assets = await realpath(assetRoot);
  for (const name of names) {
    const path = join(assets, name);
    const stat = await lstat(path);
    if (!stat.isFile() || stat.isSymbolicLink() || !containsPath(assets, await realpath(path))) throw new Error(`安装器资产不是固定普通文件：${name}`);
  }
  const strings = renderInstallerStrings(productInstallerLocales(locales));
  const directoryScript = join(scripts, 'installer-directories.nsh');
  const directoryStat = await lstat(directoryScript);
  if (!directoryStat.isFile() || directoryStat.isSymbolicLink() || !containsPath(await realpath(scripts), await realpath(directoryScript))) throw new Error('安装目录事务模板不是原固定普通文件。');
  const retention = projectInstallationRetention(await readFile(directoryScript, 'utf8'), { retainPreviousInstallation });
  const registration = retainPreviousInstallation ? projectRegistryAddInstallInfo((await loadRegistrationBuildInputs(upstreamRoot)).registrySource) : null;
  const installerSource = retainPreviousInstallation ? projectCustomInstallRegistration(template.source).source : template.source;
  const directorySource = retention.source;
  await mkdir(outputDir);
  for (const name of names) await copyFile(join(assetRoot, name), join(outputDir, name));
  await writeFile(join(outputDir, 'installer.nsh'), installerSource, { flag: 'wx' });
  if (registration) await writeFile(join(outputDir, 'registration-transaction.nsh'), registration.source, { flag: 'wx' });
  await writeFile(join(outputDir, 'strings.nsh'), strings, { flag: 'wx' });
  await writeFile(join(outputDir, 'installer-directories.nsh'), directorySource, { flag: 'wx' });
  await writeFile(join(outputDir, 'locales.json'), JSON.stringify(productInstallerLocales(locales), null, 2) + '\n', { flag: 'wx' });
  return { outputDir, changes: template.changes, files: names, buildFiles: ['installer.nsh', 'strings.nsh', 'installer-directories.nsh', 'locales.json', ...(registration ? ['registration-transaction.nsh'] : [])], installerLanguages: locales.map(locale => locale.id), retention };
}

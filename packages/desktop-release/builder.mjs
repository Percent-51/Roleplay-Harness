import { join, relative, sep } from 'node:path';
import { PRODUCT, FIXED_RUNTIME, releasePath } from './layout.mjs';

/** 只建立本产品 builder 配置，构造无安装、签名、上传或子进程副作用。 */
export function createWindowsBuilderConfig({ stageRoot, electronDist, outputDir, installerUi, installerLanguages, installerLicenseFiles = [] }) {
  return {
    appId: PRODUCT.appId, productName: PRODUCT.name, artifactName: 'roleplay-harness-${version}-win-x64-candidate.${ext}',
    directories: { app: join(stageRoot, 'app'), output: outputDir },
    extraMetadata: { name: PRODUCT.packageName, version: PRODUCT.version, main: 'desktop-release/bootstrap.mjs',
      author: { name: 'Roleplay Harness contributors' }, dshDesktopAppId: PRODUCT.appId },
    electronVersion: FIXED_RUNTIME.electron, electronDist, electronFuses: { runAsNode: true },
    asar: true, asarUnpack: ['**/*.{node,dll,exe}', '**/*.so.*'],
    files: ['desktop-release/**/*', 'lib/**/*', 'renderer/**/*', 'package.json', 'node_modules/**/*', 'dsh/**/*',
      '!**/*.tsbuildinfo', '!**/*.{js,cjs,mjs,ts,css}.map', '!**/.local/**', '!**/.git/**'],
    extraResources: [{ from: join(stageRoot, 'runtime'), to: 'runtime' }, { from: join(stageRoot, 'product'), to: 'product' },
      // electron-builder 的默认 filter 会排除 from 根下的 node_modules；显式以该目录为源保持已冻结生产闭包。
      { from: join(stageRoot, 'product', 'node_modules'), to: 'product/node_modules' },
      { from: join(installerUi, 'icon.png'), to: 'icon.png' }, { from: join(installerUi, 'tray.ico'), to: 'tray.ico' },
      ...installerLicenseFiles.map(file => ({ from: releasePath(installerUi, file), to: `licenses/desktop-installer/${file}` }))],
    win: { target: [{ target: 'nsis', arch: ['x64'] }], icon: join(installerUi, 'icon.png'),
      forceCodeSigning: false, signExecutable: false },
    protocols: [{ name: PRODUCT.name, schemes: [PRODUCT.protocol] }],
    nsis: { oneClick: false, perMachine: false, allowElevation: false, allowToChangeInstallationDirectory: false, installerLanguages,
      deleteAppDataOnUninstall: false, include: join(installerUi, 'installer.nsh'),
      installerSidebar: join(installerUi, 'uninstaller-sidebar.bmp'), uninstallerSidebar: join(installerUi, 'uninstaller-sidebar.bmp'),
      uninstallDisplayName: PRODUCT.name, differentialPackage: false },
    publish: null, detectUpdateChannel: false,
  };
}

/** ①授权最终构建后调用；复用锁定 builder 和原 directory installer，默认不发布。 */
export async function buildWindowsCandidate(inputs, { builder, installWindowsDirectoryInstaller,
  prepareWindowsAsarUnpack, verifyWindowsAsarUnpack, officePackageDirectories, verifyDesktopRuntime } = {}) {
  if (typeof builder?.build !== 'function' || [installWindowsDirectoryInstaller, prepareWindowsAsarUnpack,
    verifyWindowsAsarUnpack, officePackageDirectories, verifyDesktopRuntime].some(fn => typeof fn !== 'function')) {
    throw new TypeError('必须提供固定 builder、原 directory installer、原 runtime/ASAR 验证与 office 资源接口。');
  }
  installWindowsDirectoryInstaller();
  const config = createWindowsBuilderConfig(inputs);
  const dsh = join(inputs.stageRoot, 'app', 'dsh');
  let windowsCode;
  config.beforePack = async context => {
    const office = await officePackageDirectories(dsh, { platform: 'win32', arch: 'x64' });
    context.packager.config.asarUnpack.push(...office.map(directory => `${relative(join(inputs.stageRoot, 'app'), directory).split(sep).join('/')}/**/*`));
    windowsCode = await prepareWindowsAsarUnpack(context, dsh);
  };
  config.afterPack = async context => {
    await verifyDesktopRuntime(dsh, FIXED_RUNTIME.dsh, { platform: 'win32', arch: 'x64' });
    await verifyWindowsAsarUnpack(dsh, context.packager.getResourcesDir(context.appOutDir), windowsCode);
  };
  return builder.build({ config, publish: 'never' });
}

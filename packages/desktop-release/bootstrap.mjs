import { mkdir, readFile, access } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { desktopLayout, validateReleaseManifest, PRODUCT } from './layout.mjs';
import { initializeProductProfile } from './first-profile.mjs';

/** 原 Desktop main 导入之前完成产品身份、数据根和正常 profile。 */
export async function launchDesktop({ app, resourcesPath, env = process.env, importModule = url => import(url),
  initProfile, fs = { mkdir, readFile, access }, initialize = initializeProductProfile } = {}) {
  const paths = desktopLayout({ appRoot: app.getAppPath(), resourcesRoot: resourcesPath, localAppData: env.LOCALAPPDATA });
  const manifest = validateReleaseManifest(JSON.parse(await fs.readFile(join(paths.product, 'desktop-release.json'), 'utf8')));
  // 实际成品有更新源就拒绝，不能只依赖 builder 配置推断零更新网络。
  try {
    await fs.access(join(resourcesPath, 'app-update.yml'));
    throw Object.assign(new Error('本地候选意外包含更新源。'), { code: 'DESKTOP_RELEASE_UPDATE_SOURCE' });
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
  const appManifest = JSON.parse(await fs.readFile(join(paths.appRoot, 'package.json'), 'utf8'));
  if (appManifest.dshMandatoryUpdatePolicy !== undefined) {
    throw Object.assign(new Error('本地候选意外包含 mandatory policy。'), { code: 'DESKTOP_RELEASE_UPDATE_SOURCE' });
  }
  app.setName(PRODUCT.name);
  await fs.mkdir(paths.shellData, { recursive: true });
  app.setPath('userData', paths.shellData);
  Object.assign(env, { DSH_HOME: paths.dshHome, DSH_AGENTS_HOME: paths.agentsHome,
    RPH_DESKTOP_PRODUCT_ROOT: paths.product, RPH_DESKTOP_INSTANCE_ROOT: paths.data, RPH_DESKTOP_PRIMARY_RUNTIME: paths.primaryRuntime,
    RPH_DESKTOP_MAIN_RUNTIME_ANCHOR: join(paths.runtime, 'node_modules', '@deepseek-ai', 'dsh', 'package.json'),
    RPH_DESKTOP_DSH_HOME: paths.dshHome });
  const resolve = createRequire(join(paths.runtime, 'node_modules', '@deepseek-ai', 'dsh', 'package.json'));
  const initializeDshProfile = initProfile ?? (await importModule(pathToFileURL(resolve.resolve('@deepseek-ai/dsh-app-boot')).href)).initProfile;
  // profile持久配置不保存安装路径；正常DSH runtime anchor解析本产品包，迁移安装位置仍可再次启动。
  const patch = '[]\n';
  const profile = await initialize({ profileDir: paths.profile,
    bundles: [...manifest.baseBundles, '@world-runtime/desktop-release'], patch, initProfile: initializeDshProfile });
  await importModule(pathToFileURL(paths.shellMain).href);
  return { paths, profile };
}

// 仅 Electron manifest.main 执行；普通 Node 测试导入不启动外壳。
if (process.versions.electron && process.type === 'browser') {
  const { app, dialog } = await import('electron');
  try { await launchDesktop({ app, resourcesPath: process.resourcesPath }); }
  catch (error) {
    // Electron官方showErrorBox支持ready之前的启动错误；ESM失败不能等待ready再报告。
    dialog.showErrorBox('Roleplay Harness 启动失败', `${error.code ?? 'DESKTOP_START'}\n${error.message}`);
    app.exit(1);
  }
}

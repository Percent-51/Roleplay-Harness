import { isAbsolute, join, relative, resolve, sep } from 'node:path';

export const PRODUCT = Object.freeze({ name: 'Roleplay Harness', version: '0.1.0',
  packageName: 'roleplay-harness-desktop', appId: 'local.roleplay-harness.desktop', protocol: 'roleplay-harness' });
export const FIXED_RUNTIME = Object.freeze({ dsh: '0.2.2-rc.2', electron: '44.7.0', builder: '26.17.0', pnpm: '11.28.5' });
const fail = message => Object.assign(new Error(message), { code: 'DESKTOP_RELEASE_INPUT' });

export function releasePath(root, path) {
  if (typeof path !== 'string' || !path || isAbsolute(path) || path.includes('\\')
    || path.split('/').some(part => !part || part === '.' || part === '..') || /[\x00-\x1f:]/u.test(path)) {
    throw fail('安装清单必须使用不越界的相对路径。');
  }
  return join(root, ...path.split('/'));
}
export function containsPath(root, path) {
  const rel = relative(root, path);
  return rel === '' || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`));
}
export function desktopLayout({ appRoot, resourcesRoot, localAppData }) {
  for (const value of [appRoot, resourcesRoot, localAppData]) {
    if (typeof value !== 'string' || !isAbsolute(value)) throw fail('应用、资源和用户数据根必须由安装环境显式提供。');
  }
  const data = join(localAppData, 'RoleplayHarness', 'data');
  const shellData = join(localAppData, 'RoleplayHarness', 'shell');
  if (containsPath(appRoot, data) || containsPath(resourcesRoot, data)) throw fail('用户数据不能位于安装资源内。');
  return Object.freeze({ appRoot, resourcesRoot, data, shellData,
    dshHome: join(data, 'home'), agentsHome: join(data, 'agents-home'),
    profile: join(data, 'home', 'profiles', 'desktop'), runtime: join(appRoot, 'dsh'),
    product: join(resourcesRoot, 'product'), primaryRuntime: join(resourcesRoot, 'runtime', 'primary-runtime'),
    shellMain: join(appRoot, 'lib', 'main.js') });
}

/** 0.2 显式安装布局；旧0.1 PRODUCT/desktopLayout合同不变。 */
export function desktop02Layout({ manifest, installationRoot, dataRoot, protectedDataRoots = [] }) {
  if (manifest?.format !== 'release-compliance-02/v1' || manifest.product?.version !== '0.2.0'
    || manifest.product.name !== undefined && manifest.product.name !== PRODUCT.name
    || manifest.product.appId !== undefined && manifest.product.appId !== PRODUCT.appId)
    throw fail('需要本次0.2正式产物manifest及原产品身份。');
  if (![installationRoot, dataRoot, ...protectedDataRoots].every(value => typeof value === 'string' && isAbsolute(value)))
    throw fail('0.2程序根与全部用户数据根须显式提供。');
  const program = resolve(installationRoot), data = resolve(dataRoot);
  const protectedRoots = [...new Set([data, ...protectedDataRoots.map(value => resolve(value))])];
  if (protectedRoots.some(root => containsPath(program, root) || containsPath(root, program)))
    throw fail('0.2安装程序与用户数据根不能相互包含。');
  return Object.freeze({ installationRoot: program, dataRoot: data,
    protectedDataRoots: Object.freeze(protectedRoots), resourcesRoot: join(program, 'resources'),
    productRoot: join(program, 'resources', 'app', 'product'),
    product: Object.freeze({ ...PRODUCT, version: manifest.product.version }),
    registrationManifest: join(program, 'resources', 'product', 'desktop-release.json') });
}
export function validateReleaseManifest(manifest) {
  if (manifest?.format !== 'roleplay-harness-desktop-release@1' || manifest.product?.version !== PRODUCT.version
    || manifest.product?.name !== PRODUCT.name || manifest.runtime?.dsh !== FIXED_RUNTIME.dsh
    || manifest.runtime?.electron !== FIXED_RUNTIME.electron) throw fail('产品或固定运行组件版本不匹配。');
  if (!Array.isArray(manifest.baseBundles) || manifest.baseBundles.length === 0
    || manifest.baseBundles.some(id => typeof id !== 'string' || !/^@deepseek-ai\/dsh-[a-z0-9-]+$/u.test(id))) {
    throw fail('必须保留明确的原 Desktop Web 基础 bundles。');
  }
  releasePath(process.cwd(), manifest.entry);
  if (Object.hasOwn(manifest, 'fixedTextExecution') && typeof manifest.fixedTextExecution !== 'boolean') {
    throw fail('fixedTextExecution 存在时必须为布尔值。');
  }
  if (Object.hasOwn(manifest, 'boundAudioImport') && typeof manifest.boundAudioImport !== 'boolean') {
    throw fail('boundAudioImport 存在时必须为布尔值。');
  }
  if (manifest.dshMandatoryUpdatePolicy !== undefined || manifest.update !== undefined) throw fail('本地候选不配置官方更新或 mandatory policy。');
  if (manifest.entry.startsWith('tests/') || manifest.entry.startsWith('analysis/')) throw fail('安装版入口不能使用测试或候选目录。');
  return manifest;
}

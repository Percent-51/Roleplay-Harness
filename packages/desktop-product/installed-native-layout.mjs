import { readFile, realpath } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { containsPath } from '../desktop-release/layout.mjs';

const fail = message => Object.assign(new Error(message), { code: 'DESKTOP_NATIVE_LAYOUT' });
async function prospective(path, canonical) {
  const tail = []; let parent = resolve(path);
  for (;;) {
    try { return join(await canonical(parent), ...tail.reverse()); }
    catch (error) {
      if (error.code !== 'ENOENT' || dirname(parent) === parent) throw error;
      tail.push(basename(parent)); parent = dirname(parent);
    }
  }
}

/** Native CLI 0.2.1 remains separate from the Desktop 0.2.2 runtime. No profile or service is created. */
export async function resolveInstalledNativeLayout({ productRoot, instanceRoot } = {},
  { read = readFile, canonical = realpath } = {}) {
  if (![productRoot, instanceRoot].every(path => typeof path === 'string' && isAbsolute(path))) {
    throw fail('原生运行资源与实例根必须是安装环境给出的绝对路径。');
  }
  const product = await canonical(productRoot), resources = dirname(product);
  const instance = await prospective(instanceRoot, canonical);
  if (containsPath(resources, instance) || containsPath(instance, resources)) {
    throw fail('原生实例和作者项目不得与安装资源重叠。');
  }
  const sourceRoot = await canonical(join(product, 'runtime', 'dsh-tavern', 'source'));
  const runtimeRoot = await canonical(join(resources, 'runtime', 'dsh-tavern-runtime'));
  if (!containsPath(product, sourceRoot) || !containsPath(resources, runtimeRoot)) {
    throw fail('原生固定来源解析到了安装资源根之外。');
  }
  const dependencyAnchor = join(runtimeRoot, 'node_modules', '@deepseek-ai', 'dsh', 'package.json');
  const [source, runtime] = await Promise.all([
    read(join(sourceRoot, 'package.json'), 'utf8').then(JSON.parse),
    read(dependencyAnchor, 'utf8').then(JSON.parse),
  ]);
  if (source.name !== 'dsh-profile-tavern' || source.version !== '3.3.0'
    || runtime.name !== '@deepseek-ai/dsh' || runtime.version !== '0.2.1-rc.2') {
    throw fail('Tavern来源须为3.3.0，原生CLI及Markdown须使用独立0.2.1-rc.2。');
  }
  const nativeInstance = join(instance, 'dsh-tavern');
  return {
    sourceRoot, runtimeRoot, dependencyAnchor,
    cli: join(runtimeRoot, 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js'),
    instanceRoot: nativeInstance,
    profile: { host: 'cli', dshVersion: runtime.version,
      profileDir: join(nativeInstance, 'home', 'profiles', 'tavern'),
      dataRoot: join(nativeInstance, 'home', 'profile-data', 'tavern', 'data'),
      pluginPath: join(sourceRoot, 'tavern-plugin') },
    creatorProjectRoot: join(instance, 'creator-workbench', 'projects'),
    workbenchInstanceRoot: instance,
  };
}

import { readFile, realpath } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { readPublicExecutionResources } from '../runtime-adapters/sillytavern/public-execution-source.mjs';
import { containsPath } from '../desktop-release/layout.mjs';

const fail = message => Object.assign(new Error(message), { code: 'DESKTOP_RUNTIME_LAYOUT' });
export const publicStTree = 'resources/text-runtime-fixed/sillytavern/public-agpl-v1';
export const publicStIndex = 'resources/st-public-index.json';

export async function installedStReceipt(product, { read = readFile, canonical = realpath } = {}) {
  const index = join(product, publicStIndex), root = join(product, publicStTree);
  if (await canonical(index) !== index || await canonical(root) !== root) throw fail('公开运行资源不能重定向');
  const receipt = JSON.parse(await read(index, 'utf8'));
  const fixedExecutionSource = { ...receipt, root };
  await readPublicExecutionResources({ fixedExecutionSource });
  return fixedExecutionSource;
}

async function prospectivePath(path, canonical) {
  let parent = resolve(path);
  const tail = [];
  for (;;) {
    try { return join(await canonical(parent), ...tail.reverse()); }
    catch (error) {
      if (error.code !== 'ENOENT' || dirname(parent) === parent) throw error;
      tail.push(basename(parent)); parent = dirname(parent);
    }
  }
}

/** New installed usage only: manifests and version, never a source projector or startup write. */
export async function resolveFixedTextRuntimes({ productRoot, instanceRoot } = {},
  { read = readFile, canonical = realpath } = {}) {
  if (![productRoot, instanceRoot].every(value => typeof value === 'string' && isAbsolute(value))) {
    throw fail('产品资源与实例根必须由安装环境提供绝对路径。');
  }
  const product = await canonical(productRoot), resources = dirname(product);
  const instance = await prospectivePath(instanceRoot, canonical);
  if (containsPath(resources, instance) || containsPath(instance, resources)) {
    throw fail('用户实例根不得与安装资源重叠。');
  }
  const fixedExecutionSource = await installedStReceipt(product, { read, canonical });
  const distributionRoot = join(product, 'runtime/sillytavern');
  const pkg = JSON.parse(await read(join(distributionRoot, 'package.json'), 'utf8'));
  if (pkg.name !== 'sillytavern' || pkg.version !== '1.19.0' || pkg.license !== 'AGPL-3.0') {
    throw fail('固定 ST 发行需要 sillytavern/1.19.0/AGPL-3.0。');
  }
  return {
    sillytavern: { distributionRoot, dataRoot: join(instance, 'st-data'), controlRoot: join(instance, 'st-control'),
      fixedExecutionSource },
  };
}

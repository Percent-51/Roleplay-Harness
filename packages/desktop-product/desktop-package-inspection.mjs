import { builtinModules, createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import * as projectIo from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertHostCompliance02, assertClientCompliance02 } from './rph-0.2-compliance.mjs';
import { projectNativeEditingReleaseSource } from '../compatibility/native-editing-release-projection.mjs';
import { createWorkCoverAssetRoute } from '../client/creator-panel/src/host/work-cover-asset-route.mjs';
import { absoluteRoot, checkedPath } from './checked-product-path.mjs';
import { hostError } from './batch1-02-host-support.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const defaultCoverFile = fileURLToPath(new URL('../client/creator-panel/lib/assets/work-default-cover.png', import.meta.url));
const builtins = new Set(builtinModules.flatMap(name => [name, `node:${name}`]));

// Inspect the real entry as data, without executing the working host before release pinning.
export async function inspectDesktopSources({ clientBundlePath, sourceOverrides, extendedCatalog, release }) {
  clientBundlePath = await checkedPath(clientBundlePath);
  const client = await readFile(clientBundlePath), text = client.toString('utf8');
  if (!text.includes('mountRph02Client') || !text.includes('RPH02')) throw hostError('DESKTOP_02_CLIENT', '客户端未导出0.2挂载入口');
  assertClientCompliance02(text);
  const licensePath = join(dirname(clientBundlePath), 'client.dependencies-LICENSE.txt');
  await checkedPath(licensePath); const licenses = await readFile(licensePath);
  if (!licenses.length) throw hostError('DESKTOP_02_LICENSE', '须携当前客户端依赖许可证');
  assertClientCompliance02(licenses.toString('utf8'));
  // Keep the graph local to this inspection. Validate a file and all its
  // parents before its one read, even when using a frozen source override.
  const modules = new Set();
  async function dependencies(file) {
    await checkedPath(file);
    const rel = relative(root, file);
    if (!rel || rel.startsWith('..' + sep) || rel === '..') throw hostError('DESKTOP_02_DEPENDENCY', 'Node相对依赖必须留在产品源码闭包');
    const name = rel.split(sep).join('/');
    release?.checkNames([name]);
    const original = sourceOverrides?.get(name)?.toString('utf8') ?? await readFile(file, 'utf8');
    const source = projectNativeEditingReleaseSource(file, original);
    assertHostCompliance02(source);
    const targets = [], require = createRequire(file);
    // Static statements start a line; generated bootstrap strings are not Node imports.
    for (const match of source.matchAll(/^\s*(?:import\s+(?:(?:[^;]+?)\s+from\s*)?|export\s+(?:[^;]+?)\s+from\s*)['"]([^'"]+)['"]/gm)) {
      const spec = match[1]; if (builtins.has(spec)) continue;
      if (!spec.startsWith('.')) throw hostError('DESKTOP_02_DEPENDENCY', '存在未纳入包的外部Node依赖');
      require.resolve(spec);
      targets.push(resolve(dirname(file), spec));
    }
    return targets;
  }
  async function visit(entry) {
    const queue = [];
    function enqueue(file) {
      if (modules.has(file)) return;
      modules.add(file);
      queue.push(file);
    }
    enqueue(absoluteRoot(entry));
    // Bound concurrent file reads to the default Node I/O pool. Drain every
    // started read on failure, and expand the graph in declaration order.
    for (let next = 0; next < queue.length;) {
      const batch = queue.slice(next, next + 4);
      next += batch.length;
      const results = await Promise.allSettled(batch.map(dependencies));
      for (const result of results) {
        if (result.status === 'rejected') throw result.reason;
        for (const target of result.value) enqueue(target);
      }
    }
  }
  await visit(join(import.meta.dirname, 'rph-0.2-desktop-entry.mjs'));
  if (extendedCatalog && projectIo.existsSync(extendedCatalog)) await visit(extendedCatalog);
  const browserPath = join(import.meta.dirname, 'rph-0.2-real-host-browser.mjs');
  const browser = await readFile(await checkedPath(browserPath));
  const cover = await createWorkCoverAssetRoute({ assetFile: await checkedPath(defaultCoverFile) });
  assertHostCompliance02(browser.toString('utf8'));
  if (/\b(?:import|require)\s*\(?\s*['"]node:/.test(browser.toString('utf8'))) throw hostError('DESKTOP_02_CLIENT', '浏览器companion不可依赖Node');
  return { client, browser, licenses, cover, manifest: Object.freeze({
    entry: 'packages/desktop-product/rph-0.2-desktop-entry.mjs',
    nodeFiles: [...modules].map(file => relative(root, file).split(sep).join('/')).sort(),
    browserFiles: ['packages/desktop-product/rph-0.2-real-host-browser.mjs'],
    assets: [{ source: clientBundlePath, target: 'assets/rph-0.2/client.js', bytes: client.length },
      { source: licensePath, target: 'assets/rph-0.2/client.dependencies-LICENSE.txt', bytes: licenses.length },
      { source: defaultCoverFile, target: 'packages/client/creator-panel/lib/assets/work-default-cover.png', bytes: 2242861 }],
  }) };
}

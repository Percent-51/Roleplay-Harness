import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isAbsolute, join, posix } from 'node:path';
import { FIXED_STORY_ASSETS, FIXED_STORY_RESOURCE_ROOT, assertFixedStoryManifest } from './fixed-story-asset-reader.mjs';

export const NATIVE_STORY_SOURCE_SUPPLY = 'dsh-native-story-installation-source@1';
const repo = fileURLToPath(new URL('../../../../', import.meta.url));
const pluginFile = 'packages/runtime-adapters/dsh-tavern/unified-play/native-plugin.mjs';
const readerFile = 'packages/runtime-adapters/dsh-tavern/installation/fixed-story-asset-reader.mjs';
const fixedSourceFile = 'packages/runtime-adapters/dsh-tavern/installation/fixed-story-asset-source.mjs';
const streamFile = 'packages/runtime-adapters/dsh-tavern/unified-play/assistant-stream.mjs';
const collectorImports = "import { collectUnifiedPlayAssets } from './build.mjs';\nimport { collectNativeStoryAssets } from './build-native-story.mjs';";
const loading = `  if (!config?.sourceRoot) throw new TypeError('Unified native plugin requires fixed sourceRoot');
  const nativeStory = config.nativeStory === true;
  const { assets, styles, stylesheetOwners = {} } = await (nativeStory ? collectNativeStoryAssets : collectUnifiedPlayAssets)({ sourceRoot: config.sourceRoot,
    dependencyAnchor: config.dependencyAnchor ?? process.env.DSH_TAVERN_HOST_DEPENDENCY_ANCHOR });`;
const fixedImport = "import { loadInstalledStoryAssets } from '../installation/fixed-story-asset-source.mjs';";
const fixedLoading = `  if (config?.nativeStory !== true) throw new TypeError('Installed Story plugin requires nativeStory:true');
  const nativeStory = true;
  const { assets, styles, stylesheetOwners = {} } = await loadInstalledStoryAssets(config);`;
const fail = (message, details = {}) => Object.assign(new Error(message), { code: 'DSHT_NATIVE_STORY_INSTALL_SOURCE', ...details });
function once(source, before, after, file) {
  if (source.split(before).length !== 2) throw fail('安装投影唯一源码接头漂移', { file, before });
  return source.replace(before, after);
}
const target = file => 'product/' + file;
function walk(node, visit) {
  if (!node || typeof node !== 'object') return;
  if (typeof node.type === 'string') visit(node);
  for (const value of Object.values(node)) if (Array.isArray(value)) value.forEach(child => walk(child, visit));
  else if (value && typeof value === 'object') walk(value, visit);
}
export function projectFixedStoryNativePlugin(source) {
  return once(once(source, collectorImports, fixedImport, pluginFile), loading, fixedLoading, pluginFile);
}
export function restoreCanonicalStoryNativePlugin(source) {
  return once(once(source, fixedLoading, loading, pluginFile), fixedImport, collectorImports, pluginFile);
}

/** Exact CLI profile fragment; caller owns application and supplies the original workspace. */
export function normalStoryProfilePatch({ productRoot, workspaceRoot, timeoutMs } = {}) {
  if (![productRoot, workspaceRoot].every(value => typeof value === 'string' && isAbsolute(value)))
    throw fail('normal Story profile需要安装product根与原workspace根');
  const name = pathToFileURL(join(productRoot, ...pluginFile.split('/'))).href;
  const config = { nativeStory: true, fixedStoryAssetRoot: FIXED_STORY_RESOURCE_ROOT, workspaceRoot,
    ...(timeoutMs === undefined ? {} : { timeoutMs }) };
  return { id: 'roleplay-harness-unified-play', name, config,
    patch: '- insert:\n    - id: roleplay-harness-unified-play\n      name: ' + JSON.stringify(name) + '\n      config: ' + JSON.stringify(config) + '\n' };
}

/** Build metadata projection only; every runtime field preserves the admitted BUILD value. */
export function projectFixedStoryRuntimeManifest(build) {
  assertFixedStoryManifest(build);
  const { project, version, commit, license } = build.source;
  return { source: { project, version, commit, license }, entry: build.entry,
    sameExecutionFactory: build.sameExecutionFactory, assets: build.assets.map(({ name, bytes }) => ({ name, bytes })),
    styles: [...build.styles], stylesheetOwners: { ...build.stylesheetOwners }, nativeRoutes: { ...build.nativeRoutes } };
}
/** Build-only, return-only. Canonical dev plugin and current source/live tree never change. */
export async function supplyNativeStoryInstallationSource({ buildRoot, admittedBuild, parse,
  productModulesTargetRoot = 'product' } = {}) {
  if (typeof buildRoot !== 'string' || !isAbsolute(buildRoot) ||
    !(admittedBuild instanceof Uint8Array) || typeof parse !== 'function' || productModulesTargetRoot !== 'product')
    throw fail('需要准确build根、完整准入BUILD、原parser和product根');
  const admittedBuildBytes = await readFile(join(buildRoot, 'BUILD.json'));
  if (!admittedBuildBytes.equals(Buffer.from(admittedBuild))) throw fail('实际BUILD不等主控准入前像');
  const originalManifest = assertFixedStoryManifest(JSON.parse(admittedBuildBytes.toString('utf8')));
  const manifest = projectFixedStoryRuntimeManifest(originalManifest), manifestSource = JSON.stringify(manifest, null, 2) + '\n';
  const manifestBytes = Buffer.from(manifestSource), resources = [];
  for (const row of manifest.assets) {
    const bytes = await readFile(join(buildRoot, ...row.name.split('/')));
    if (bytes.length !== row.bytes) throw fail('实际资产不等原BUILD字节数', { asset: row.name });
    resources.push({ path: target(FIXED_STORY_RESOURCE_ROOT + '/' + row.name), source: bytes, origin: 'admitted-native-story-build' });
  }
  resources.push({ path: target(FIXED_STORY_RESOURCE_ROOT + '/BUILD.json'), source: manifestBytes, origin: 'fixed-native-story-runtime-manifest-projection' });
  const fixedSource = `import { readFixedStoryAssets, FIXED_STORY_RESOURCE_ROOT } from './fixed-story-asset-reader.mjs';\n` +
    `const root = new URL('../../../../runtime/dsh-tavern/story-assets/', import.meta.url);\n` +
    `const manifestSource = ${JSON.stringify(manifestSource)};\n` +
    `export async function loadInstalledStoryAssets(config) {\n` +
    `  if (config?.fixedStoryAssetRoot !== FIXED_STORY_RESOURCE_ROOT) throw Object.assign(new Error('固定Story配置根不等安装供源'), {code:'DSHT_FIXED_STORY_ASSET'});\n` +
    `  return readFixedStoryAssets({root, manifestSource});\n}\n`;
  const moduleSources = [], canonicalDependencies = [], projections = [], queue = [pluginFile, readerFile], seen = new Set();
  while (queue.length) {
    const file = queue.shift(); if (seen.has(file)) continue; seen.add(file);
    if (!file.startsWith('packages/runtime-adapters/dsh-tavern/') || /(?:^|\/)(?:analysis|tests|\.local)(?:\/|$)/u.test(file))
      throw fail('原Story static依赖越出本域', { file });
    const before = file === fixedSourceFile ? fixedSource : await readFile(join(repo, ...file.split('/')), 'utf8');
    let source = file === pluginFile ? projectFixedStoryNativePlugin(before) : before;
    if (source !== before) projections.push({ path: target(file), before, after: source,
      kind: file === pluginFile ? 'canonical-asset-loading-only' : 'official-fixed-assistant-stream-import' });
    if (file === pluginFile && restoreCanonicalStoryNativePlugin(source) !== before) throw fail('canonical投影不能逐字还原');
    const tree = parse(source, { ecmaVersion: 'latest', sourceType: 'module' });
    walk(tree, node => {
      if (node.type === 'Identifier' && /^(?:registerHooks|collectNativeStoryAssets|collectUnifiedPlayAssets)$/u.test(node.name))
        throw fail('normal Story图仍含runtime collector或hook', { file });
      const dependency = ['ImportDeclaration', 'ExportNamedDeclaration', 'ExportAllDeclaration', 'ImportExpression'].includes(node.type);
      if (!dependency || !node.source) return;
      const spec = node.source.value;
      if (typeof spec !== 'string') {
        if (file === streamFile && node.type === 'ImportExpression' && source.slice(node.start, node.end) === "import(pathToFileURL(require.resolve('@deepseek-ai/dsh-llm/assistant-stream')).href)") return;
        throw fail('normal Story图仍含未定动态import', { file });
      }
      if (spec.startsWith('node:')) return;
      const destination = posix.normalize(posix.join(posix.dirname(target(file)), spec));
      if (!spec.startsWith('.') || !destination.startsWith('product/')) throw fail('原Story依赖未固定供应', { file, spec });
      queue.push(destination.slice('product/'.length));
    });
    const row = { path: target(file), source, origin: file === fixedSourceFile ? 'fixed-native-story-inventory' : 'canonical-native-story-module' };
    if ([pluginFile, readerFile, fixedSourceFile].includes(file)) moduleSources.push(row);
    else canonicalDependencies.push(row);
  }
  const pluginTarget = target(pluginFile), roots = [pluginTarget];
  return { contract: NATIVE_STORY_SOURCE_SUPPLY, assetContract: FIXED_STORY_ASSETS, productModulesTargetRoot,
    moduleSources, canonicalDependencies, resources, roots, projections, manifest, manifestBytes, admittedBuildBytes, originalManifest,
    manifestProjection: { before: originalManifest, after: manifest, keptFields: Object.keys(manifest),
      removedFields: Object.keys(originalManifest).filter(key => !(key in manifest)),
      originalBytes: admittedBuildBytes.length, runtimeBytes: manifestBytes.length },
    canonicalBytes: Buffer.byteLength(projections.find(row => row.path === pluginTarget).before),
    assetCount: manifest.assets.length, styles: manifest.styles, resourceRoot: target(FIXED_STORY_RESOURCE_ROOT),
    normalPlugin: { id: 'roleplay-harness-unified-play', moduleTarget: pluginTarget,
      moduleFromProductRoot: pluginFile, config: { nativeStory: true, fixedStoryAssetRoot: FIXED_STORY_RESOURCE_ROOT },
      ownerSuppliedConfig: ['workspaceRoot', 'timeoutMs'], placement: 'one insert beside existing ordered normal-user-author; no author owner addition' },
    existingInstallationProjections: [{path: target(streamFile), owner: 'assemble-installed-product-source.mjs:mergedRead',
      expression: "import(pathToFileURL(require.resolve('@deepseek-ai/dsh-llm/assistant-stream')).href)", supplyRawOverride: false}],
    runtimeHooks: 0, runtimeCollectors: 0, modelRequests: 0,
    writeMode: 'return-only; parent merges modules/resources and single Story profile entry at build' };
}

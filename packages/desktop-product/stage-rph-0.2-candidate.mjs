import { BUILTIN_LW_STANDARD_PACKAGES } from '../cooperative-rp-runtime/work-package/builtin-package-registry.mjs';
import { publicStResources, assertPublicAssets } from './installation/public-st-resources.mjs';
import * as fs from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { builtinModules } from 'node:module';
import { dirname, resolve, relative, isAbsolute, sep, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { inspectDesktopSources } from './desktop-package-inspection.mjs';
import { assertClientCompliance02 } from './rph-0.2-compliance.mjs';
import { checkedBuildOutput } from './build-rph-0.2-client.mjs';
import { verifyRelease02, RELEASE_02_COMPONENT_IDS, RELEASE_02_NOTICES, DISPLAY_PARSERS_BASE } from '../../scripts/verify-02-release-compliance.mjs';
import { OFFICIAL_RUNTIME_IDS_02 } from './rph-0.2-runtime-policy.mjs';
import { projectNativeEditingReleaseSource } from '../compatibility/native-editing-release-projection.mjs';
import { createDshReleaseSupply } from './dsh-release-dependency-supply.mjs';
import { ORIGINAL_UI_LIBRARY_RESOURCES } from '../agent-tavern-runtime/original-ui-libraries.mjs';

const repository = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const builtins = new Set(builtinModules.flatMap(id => [id, 'node:' + id]));
const fail = (code, message) => Object.assign(new Error(message), { code });
const browserResources = ['packages/runtime-adapters/sillytavern/bridge.js'];
const defaultCoverResource = 'packages/client/creator-panel/lib/assets/work-default-cover.png';
// Static data files are still ordinary-file checked, but are not Node modules.
const staticBundles = ['packages/compatibility/st-compat/vendor/ejs-sandbox/ejs.js',
  'packages/compatibility/st-compat/vendor/original-ui/jquery-3.5.1.min.js',
  'packages/compatibility/st-compat/vendor/ejs-sandbox/lodash.min.js',
  ...ORIGINAL_UI_LIBRARY_RESOURCES.map(file => relative(repository, fileURLToPath(file)).replaceAll('\\', '/')).filter(name => name.includes('/helper-globals/') && name.endsWith('.js'))];
const staticDataFiles = new Set(staticBundles);
// The stage lease resolves original-bridge.js to the work's bridge, not a Node import.
staticDataFiles.add('packages/cooperative-rp-runtime/work-package/apocalypse-anchor-bridge.mjs');
staticDataFiles.add('packages/runtime-adapters/sillytavern/bootstrap.js');
// 作者面板库是浏览器资源，不是 Node 模块入口。
for (const name of ['vue.runtime.global.prod.js', 'vue-router.global.prod.js', 'schema-globals.js',
  'showdown.min.js', 'toastr.min.js']) {
  staticDataFiles.add('packages/compatibility/st-compat/vendor/helper-globals/' + name);
}
const authorPanelResources = ['main.cjs', 'primary-preload.cjs', 'guest-preload.cjs']
  .map(name => 'packages/desktop-release/author-panel-runtime/' + name);
const desktopResources = [...authorPanelResources, 'packages/desktop-release/author-panel-runtime/candidate-confirm.html',
  'packages/desktop-release/author-panel-runtime/candidate-confirm-preload.cjs'];
export const LWN_RELEASE_WORK = 'packages/cooperative-rp-runtime/works/packages/apocalypse/lwn-campus.json';
export const LWN_RELEASE_WORKS = Object.freeze([
  LWN_RELEASE_WORK,
  'packages/desktop-product/lwn-shelf/apocalypse-4.0.0-r3.json',
  'packages/desktop-product/lwn-shelf/apocalypse-4.0.0-r2.json',
  'packages/desktop-product/lwn-shelf/apocalypse-4.0.0.json',
]);
const legacyCatalog = 'packages/desktop-product/rph-0.2-builtin-works.mjs';
const releaseCatalog = 'packages/desktop-product/rph-0.2-release-works.mjs';
const checkLivingInventory = files => {
  const names = [...files].filter(name => name.startsWith('packages/cooperative-rp-runtime/works/') ||
    name.startsWith('packages/desktop-product/lwn-shelf/'));
  if (names.length !== LWN_RELEASE_WORKS.length || !LWN_RELEASE_WORKS.every(name => names.includes(name)))
    throw fail('PREVIEW_INVENTORY', '活世界随包作品与准入清单不一致：' + names.join(', '));
};
const hostModule = name => `packages/desktop-product/rph-0.2-${name}.mjs`;
const requiredWiring = new Map([
  ...['st-shell-host', 'agent-tavern-host', 'living-world-host', 'lw-package-host', 'draft-workshop', 'assembly']
    .map(name => [hostModule(name), ['requestOutcome']]),
  [hostModule('bootstrap-runtimes'), ['withSessionBatch', 'requestOutcomeQuery']],
  [hostModule('trusted-bootstrap'), ['migrationPorts', 'withSessionBatch', 'panelResourceOwner']],
  [hostModule('real-host-adapter'), ['createExternalMigrationService02', 'migration?.bootstrap', 'migration.handler', 'createStPanelResourceHost', 'loadPanelResource']],
  [hostModule('external-migration-service'), ['externalMigration', 'memoryExecution']],
  [hostModule('desktop-entry'), ['EXTERNAL_MIGRATION_ENDPOINT_02', 'bootstrap.externalMigration']],
]);
export const PREVIEW_RUNTIME_FILES = Object.freeze([
  ...requiredWiring.keys(),
  ...['chat', 'assets'].map(name => `packages/desktop-product/external-migration/${name}.mjs`),
  ...['index', 'input', 'project', 'assets'].map(name => `packages/compatibility/external-chat-migration/${name}.mjs`),
  hostModule('candidate-launch'),
  'packages/compatibility/st-panel-declarations.mjs', 'packages/desktop-product/st-panel-resource-host.mjs',
  'packages/web-research-plugin/ssrf.mjs',
  'packages/desktop-product/workshop-skills.mjs', 'packages/dsh-harness/author-goals.mjs',
  'packages/compatibility/st-shell-semantics.mjs', 'packages/compatibility/st-shell-session.mjs',
  ...['engine', 'message-history', 'legacy-card-compat', 'writer-state-projection', 'settlement-request', 'settlement-output-schema', 'writer-output-contract']
    .map(name => `packages/agent-tavern-runtime/${name}.mjs`),
  ...['engine', 'scene-delivery', 'scene-handoff', 'scene-authority', 'turn-evidence', 'foreground-recovery', 'recording', 'skills', 'store']
    .map(name => `packages/cooperative-rp-runtime/team-engine/${name}.mjs`),
  'packages/cooperative-rp-runtime/setting-library/resolver.mjs', 'packages/cooperative-rp-runtime/setting-library/tools.mjs',
  'packages/cooperative-rp-runtime/work-package/desktop-host-adapter.mjs',
]);

// 在原发行完整性门之外核对版本：一份自洽的旧库存也可能完全缺少新能力。
// 这里仅比对未经发行投影的产品模块，不执行候选中的任何代码。
export async function verifyPreviewPayload(root, client, { portable = false, release } = {}) {
  const manifest = JSON.parse(await fs.readFile(join(root, 'release-02.json'), 'utf8'));
  return inspectPreview(root, client, manifest, portable, release);
}

async function inspectPreview(root, client, manifest, portable, release) {
  const prefix = portable ? 'resources/app/product/' : '';
  const android = client.entryPoint === 'packages/client/v27-mobile-ui/entry.mjs';
  const androidHost = 'packages/mobile-android/full-app/android-host.mjs';
  const expectedEntry = portable ? 'resources/app/host-runner.mjs' : android ? androidHost : hostModule('trusted-bootstrap');
  const bundle = 'assets/rph-0.2/client.js';
  if ((android && portable) || (!android && client.entryPoint !== 'packages/client/v17-desktop-ui/entry.mjs') ||
      !manifest.entries.includes(expectedEntry) || !manifest.bundles.includes(prefix + bundle))
    throw fail('PREVIEW_ENTRY', '候选入口或客户端登记不匹配：' + expectedEntry);
  const runtimeFiles = [...PREVIEW_RUNTIME_FILES, ...(android ? [androidHost] : desktopResources)];
  if (manifest.product?.livingWorld === 'lwn/v1') {
    checkLivingInventory(manifest.files.map(row => row.path.slice(prefix.length)));
    runtimeFiles.push(hostModule('lwn-port'), 'packages/desktop-product/lwn/host.mjs', legacyCatalog, ...LWN_RELEASE_WORKS);
    if (release && manifest.product.sourceRevision !== release.head) throw fail('PREVIEW_STALE', '两端冻结提交不一致');
  }
  for (const name of [bundle, ...runtimeFiles]) {
    const path = prefix + name, rows = manifest.files.filter(row => row.path === path);
    if (rows.length !== 1 || !rows[0].size) throw fail('PREVIEW_INVENTORY', '成品清单缺失、为空或重复：' + path);
    const file = resolve(root, path);
    if (!(await fs.lstat(file)).isFile() || await fs.realpath(file) !== file)
      throw fail('PREVIEW_FILE', '成品不是普通文件：' + path);
    const actual = await fs.readFile(file);
    const sourceName = name === legacyCatalog ? releaseCatalog : name;
    const current = name === bundle ? client.bytes : release?.sourceOverrides.get(sourceName) ?? await fs.readFile(join(repository, sourceName));
    if (actual.length !== rows[0].size || !actual.equals(current))
      throw fail('PREVIEW_STALE', '成品与本次发行源码或显式入口编译结果不符：' + path);
    for (const key of requiredWiring.get(name) ?? []) if (!actual.includes(key))
      throw fail('PREVIEW_WIRING', `${path} 缺少 ${key}`);
  }
  return { entryPoint: client.entryPoint, modules: client.modules, runtimeFiles };
}

for (const name of desktopResources.filter(name => name.endsWith('preload.cjs'))) staticDataFiles.add(name);
const lwPackageRoots = BUILTIN_LW_STANDARD_PACKAGES.map(entry =>
  relative(repository, dirname(entry.workJsonPath)).split(sep).join('/') + '/');
const builtinPluginRoots = [
  'packages/translation-plugin/plugin/',
  'packages/local-plugins/examples/scene-audio/',
];
const isBundledDirectory = name => [...lwPackageRoots, ...builtinPluginRoots].includes(name + '/');
const isLwPackageAsset = name => lwPackageRoots.some(root => name.startsWith(root)) || builtinPluginRoots.some(root => name.startsWith(root));
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const relativeName = name => {
  if (typeof name !== 'string' || !name || isAbsolute(name) || /[:\\\x00-\x1f]/.test(name) || name.split('/').some(part => !part || part === '.' || part === '..'))
    throw fail('CANDIDATE_02_PATH', '供件须为仓库内安全相对路径');
  return name;
};
const components = Object.freeze({
  sillytavern: ['packages/runtime-adapters/sillytavern/fixed-native-adapter.mjs', 'packages/runtime-adapters/sillytavern/bootstrap.js', 'packages/runtime-adapters/sillytavern/managed-native-stop.mjs'],
  'dsh-tavern': ['packages/runtime-adapters/dsh-tavern/index.mjs'],
  'cooperative-rp-runtime': ['packages/cooperative-rp-runtime/runtime.mjs'],
  'open-runtime-slot': ['packages/desktop-product/rph-0.2-runtime-policy.mjs'],
  'clean-room-card-mapper': ['packages/compatibility/clean-room-card-mapper.mjs'],
  'charx-and-portable-backup': ['packages/compatibility/charx-and-portable-backup.mjs'],
  'unified-memory': ['packages/memory-service/v2/index.mjs'],
  'same-origin-gateway': ['packages/desktop-product/unified-same-origin-gateway.mjs'],
  'two-level-agents': ['packages/desktop-product/batch1-02-agent-bridge.mjs'],
  'agent-skills': ['packages/agent-skills/index.mjs'],
});
export const SOURCE_COMPONENT_ENTRIES_02 = components;
function intakeCode(source) {
  const chars = source.split('');
  const erase = (start, end) => { for (let i = start; i < end; i++) if (chars[i] !== '\n') chars[i] = ' '; };
  const quoted = (start, quote) => { let i = start + 1; while (i < source.length) { if (source[i] === '\\') i += 2; else if (source[i++] === quote) break; } return i; };
  function template(start) {
    let i = start + 1;
    while (i < source.length) {
      if (source[i] === '\\') { i += 2; continue; }
      if (source[i] === '`') return i + 1;
      if (source[i] === '$' && source[i + 1] === '{') {
        let depth = 1; i += 2;
        while (i < source.length && depth) {
          if (['"', "'"].includes(source[i])) i = quoted(i, source[i]);
          else if (source[i] === '`') i = template(i);
          else { if (source[i] === '{') depth++; if (source[i] === '}') depth--; i++; }
        }
      } else i++;
    }
    return i;
  }
  for (let i = 0; i < source.length;) {
    if (['"', "'"].includes(source[i])) { const end = quoted(i, source[i]); erase(i + 1, end - 1); i = end; }
    else if (source[i] === '`') { const end = template(i); erase(i, end); i = end; }
    else if (source.slice(i, i + 2) === '//') { const end = source.indexOf('\n', i); const stop = end < 0 ? source.length : end; erase(i, stop); i = stop; }
    else if (source.slice(i, i + 2) === '/*') { const end = source.indexOf('*/', i + 2); const stop = end < 0 ? source.length : end + 2; erase(i, stop); i = stop; }
    else i++;
  }
  return chars.join('');
}
/** Static source intake. The final independent scanner checks the copied graph and rejects computed loads. */
export async function collectSources(root, entryFiles, supply, sourceOverrides, release) {
  const files = new Map(supply.files);
  const visited = new Set();
  async function visit(name) {
    name = relativeName(name); if (visited.has(name)) return; visited.add(name);
    // Directory resource URLs are inventoried recursively by refreshRph02CandidateResources.
    if (isBundledDirectory(name)) return;
    release?.checkNames([name]);
    const external = supply.externalFile?.(name);
    const source = external ?? resolve(root, ...name.split('/')), actual = await fs.realpath(source);
    const rel = relative(root, actual);
    if ((!external && (rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel))) || actual !== source || !(await fs.lstat(source)).isFile())
      throw fail('CANDIDATE_02_SOURCE', '运行源越界或不是普通文件');
    const raw = sourceOverrides.get(name) ?? await fs.readFile(source);
    let bytes = /\.[cm]?js$/.test(name) ? Buffer.from(projectNativeEditingReleaseSource('/' + name, raw.toString('utf8'))) : raw;
    files.set(name, bytes);
    if (!/\.[cm]?js$/.test(name) || browserResources.includes(name) || staticDataFiles.has(name) || isLwPackageAsset(name)) return;
    const supplied = await supply.module(name, bytes);
    bytes = supplied.bytes; files.set(name, bytes);
    for (const target of supplied.targets) await visit(target);
  }
  for (const name of entryFiles) await visit(name);
  return files;
}

/** 冻结正文保留；制卡资源和已接入的 DSH 运行目录每次从当前源码重新供应。 */
export async function refreshRph02CandidateResources({ sourceRoot = repository, files, sourceOverrides = new Map(), dependencySupply, dependencyRoot, unavailableResources = [], lwnOnly = false }) {
  sourceRoot = resolve(sourceRoot);
  const cardRoot = 'packages/agent-skills/card-authoring/';
  const runtimeRoots = ['packages/agent-tavern-runtime/dsh-runtime/', 'packages/cooperative-rp-runtime/dsh-runtime/'];
  const names = [...files.keys()];
  const cardEnabled = names.some(name => name.startsWith(cardRoot)) || files.has('packages/agent-skills/catalog.mjs');
  const dshEnabled = names.some(name => runtimeRoots.some(root => name.startsWith(root))) || files.has('packages/agent-tavern-runtime/generation-adapter.mjs');
  const lwPkgEnabled = !lwnOnly && (names.some(name => isLwPackageAsset(name)) || files.has('packages/cooperative-rp-runtime/work-package/desktop-host-adapter.mjs'));
  const pluginPkgEnabled = files.has('packages/translation-plugin/service.mjs') || files.has('packages/desktop-product/rph-0.2-trusted-bootstrap.mjs');
  const roots = [...(cardEnabled ? [cardRoot] : []), ...(dshEnabled ? runtimeRoots : []), ...(lwPkgEnabled ? lwPackageRoots : []), ...(pluginPkgEnabled ? builtinPluginRoots : [])];
  const refreshed = new Set(), result = new Map(files), entries = [];
  for (const name of names) if (roots.some(root => name.startsWith(root))) { result.delete(name); refreshed.add(name); }
  async function inventory(directory) {
    const absolute = resolve(sourceRoot, directory);
    if (await fs.realpath(absolute) !== absolute || !(await fs.lstat(absolute)).isDirectory())
      throw fail('CANDIDATE_02_SOURCE', '刷新资源目录须为无链接普通目录');
    for (const name of (await fs.readdir(absolute)).sort()) {
      if (name === 'node_modules' || name === '.gitignore') continue;
      if (name === '.git') throw fail('CANDIDATE_02_SOURCE', '刷新资源不能包含 .git');
      const target = relativeName(directory + name), stat = await fs.lstat(resolve(sourceRoot, target));
      if (stat.isSymbolicLink()) throw fail('CANDIDATE_02_SOURCE', '刷新资源不能含链接');
      if (stat.isDirectory()) await inventory(target + '/');
      else if (stat.isFile()) entries.push(target);
      else throw fail('CANDIDATE_02_SOURCE', '刷新资源须为普通文件');
    }
  }
  for (const root of roots) await inventory(root);
  if (!roots.length) return { files: result, refreshed, dependencySupply };
  for (const [name, bytes] of sourceOverrides) if (roots.some(root => name.startsWith(root))) {
    const current = await fs.readFile(resolve(sourceRoot, relativeName(name)));
    if (!current.equals(bytes)) throw fail('CANDIDATE_02_SOURCE', '自动刷新资源不能被过期冻结替换覆盖：' + name);
  }
  const supply = dependencySupply ?? (dshEnabled ? await createDshReleaseSupply(sourceRoot, { unavailableResources, dependencyRoot, lwnOnly }) : undefined);
  if (dshEnabled) for (const [name, bytes] of supply.files) { result.set(name, bytes); refreshed.add(name); }
  const visited = new Set();
  async function visit(name) {
    relativeName(name);
    if (visited.has(name)) return;
    visited.add(name);
    const owned = roots.some(root => name.startsWith(root));
    if (!owned && result.has(name)) return;
    const absolute = supply?.externalFile?.(name) ?? resolve(sourceRoot, name);
    if (await fs.realpath(absolute) !== absolute || !(await fs.lstat(absolute)).isFile())
      throw fail('CANDIDATE_02_SOURCE', '刷新运行源须为无链接普通文件');
    const raw = owned ? await fs.readFile(absolute) : sourceOverrides.get(name) ?? await fs.readFile(absolute);
    let bytes = /\.[cm]?js$/.test(name) ? Buffer.from(projectNativeEditingReleaseSource('/' + name, raw.toString('utf8'))) : raw;
    result.set(name, bytes); refreshed.add(name);
    if (!/\.[cm]?js$/.test(name) || browserResources.includes(name) || staticDataFiles.has(name) || isLwPackageAsset(name)) return;
    if (!supply) throw fail('CANDIDATE_02_SOURCE', '制卡资源中的运行模块未供应依赖闭包：' + name);
    const loaded = await supply.module(name, bytes);
    result.set(name, loaded.bytes);
    for (const target of loaded.targets) await visit(target);
  }
  for (const name of entries) await visit(name);
  return { files: result, refreshed, dependencySupply: supply };
}

export function refreshedDependencyInventory(previous, supply, refreshed) {
  if (!supply) return previous;
  const unique = rows => [...new Map(rows.map(row => [JSON.stringify(row), row])).values()];
  return { format: 'dsh-exact-lock-supply/v1', platform: supply.platform, packages: supply.inventory, omitted: supply.omitted,
    loads: unique([...(previous?.loads ?? []).filter(row => !refreshed.has(row.path)), ...supply.loads]),
    projections: unique([...(previous?.projections ?? []).filter(row => !refreshed.has(row.path)),
      ...supply.projections.map(({ before, after, ...row }) => row)]) };
}

export async function stageRph02Candidate({ destination, clientBundlePath, stDistributionRoot, sourceRoot = repository, dependencyRoot, componentEntries = components,
  extraResources = [], licenses = [], auditedDynamicImports = [], entryFiles = ['packages/desktop-product/rph-0.2-candidate-launch.mjs'],
  sourceCandidate, clientInputsPath, clientMetafilePath, sourceOverrides = new Map(), unavailableResources = [], sourceOmissions = [], lwnOnly = false, release, androidPayload, targetPlatform = 'win32-x64' } = {}) {
  if (dependencyRoot !== undefined && (sourceCandidate || release || sourceOverrides.size || targetPlatform !== 'win32-x64'))
    throw fail('CANDIDATE_02_SOURCE', '库外依赖仅用于 Windows 同版源码重建，不与冻结输入混用');
  if (targetPlatform !== 'win32-x64' && (targetPlatform !== 'android-arm64' || !lwnOnly || sourceCandidate))
    throw fail('CANDIDATE_02_PLATFORM', 'Android 只接受由本次源码构建的新版活世界候选');
  extraResources = [...new Set([...extraResources, ...(targetPlatform === 'win32-x64' ? desktopResources : authorPanelResources),
    ...ORIGINAL_UI_LIBRARY_RESOURCES.map(file => relative(repository, fileURLToPath(file)).replaceAll('\\', '/'))])];
  if (typeof destination !== 'string' || !/^[A-Z]:[\\/]/i.test(destination)) throw fail('CANDIDATE_02_DESTINATION', '候选目录须是本地绝对路径');
  destination = resolve(destination); sourceRoot = resolve(sourceRoot);
  // Existing E: evidence callers may stage outside builds. Other drives use the preview builder's boundary.
  if (!/^E:/i.test(destination)) {
    try { checkedBuildOutput(destination); }
    catch (error) { throw fail('CANDIDATE_02_DESTINATION', error.message); }
  }
  if (!(sourceOverrides instanceof Map) || [...sourceOverrides].some(([name, bytes]) => relativeName(name) !== name || !Buffer.isBuffer(bytes)) ||
    !Array.isArray(unavailableResources) || unavailableResources.some(name => relativeName(name) !== name) ||
    !Array.isArray(sourceOmissions) || new Set(sourceOmissions).size !== sourceOmissions.length || sourceOmissions.some(name => relativeName(name) !== name))
    throw fail('CANDIDATE_02_SOURCE', '已批准的冻结源替换须为精确路径与完整字节');
  for (let cursor = dirname(destination); ; cursor = dirname(cursor)) {
    try { if ((await fs.lstat(cursor)).isSymbolicLink()) throw fail('CANDIDATE_02_DESTINATION', '候选父目录不能是链接'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (dirname(cursor) === cursor) break;
  }
  if (!RELEASE_02_COMPONENT_IDS.every(id => Array.isArray(componentEntries[id]) && componentEntries[id].length))
    throw fail('CANDIDATE_02_COMPONENT', '须供应全部十组运行组件');
  let frozenManifest, compilation;
  const ordinary = async file => {
    file = resolve(file);
    if (!(await fs.lstat(file)).isFile() || await fs.realpath(file) !== file)
      throw fail('CANDIDATE_02_SOURCE', '供件须为无链接的普通文件');
    return fs.readFile(file);
  };
  if (lwnOnly) {
    if (sourceCandidate) throw fail('PREVIEW_INVENTORY', '新版活世界只从本次源码组装，不沿用旧作品库存');
    sourceOverrides = new Map(sourceOverrides);
    sourceOverrides.set(legacyCatalog, await ordinary(join(sourceRoot, releaseCatalog)));
    // The old stage injector is an asset of the retired LW frame, not an LWN dependency.
    unavailableResources = [...unavailableResources, 'packages/cooperative-rp-runtime/work-package/apocalypse-anchor-bridge.mjs'];
  }
  let packaged, sourceFiles, dependencySupply;
  if (sourceCandidate !== undefined) {
    sourceCandidate = resolve(sourceCandidate);
    const contained = (root, file) => { const rel = relative(root, file); return !rel || rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel); };
    if (contained(sourceCandidate, destination) || contained(destination, sourceCandidate))
      throw fail('CANDIDATE_02_DESTINATION', '新候选须与原冻结根分离');
    frozenManifest = JSON.parse(await ordinary(join(sourceCandidate, 'release-02.json')));
    if (frozenManifest.product?.kind !== 'source-candidate' || !Array.isArray(frozenManifest.files))
      throw fail('CANDIDATE_02_SOURCE', '须供应完整冻结源码候选清单');
    sourceFiles = new Map();
    for (const item of frozenManifest.files) {
      const name = relativeName(item.path);
      if (sourceFiles.has(name)) throw fail('CANDIDATE_02_SOURCE', '原库存含重复路径');
      sourceFiles.set(name, await ordinary(join(sourceCandidate, name)));
    }
    // 冻结基线的明确收件也必须进入实际 Node 闭包，而非仅登记源路径。
    if (sourceOverrides.size || extraResources.length) {
      dependencySupply = await createDshReleaseSupply(sourceRoot, { unavailableResources });
      const visited = new Set();
      const visit = async name => {
        name = relativeName(name);
        if (visited.has(name)) return;
        visited.add(name);
        if (isBundledDirectory(name)) return;
        if (sourceFiles.has(name) && !sourceOverrides.has(name)) return;
        const raw = sourceOverrides.get(name) ?? await ordinary(resolve(sourceRoot, ...name.split('/')));
        const bytes = /\.[cm]?js$/.test(name) ? Buffer.from(projectNativeEditingReleaseSource('/' + name, raw.toString('utf8'))) : raw;
        sourceFiles.set(name, bytes);
        if (!/\.[cm]?js$/.test(name) || browserResources.includes(name) || staticDataFiles.has(name) || isLwPackageAsset(name)) return;
        const supplied = await dependencySupply.module(name, bytes);
        sourceFiles.set(name, supplied.bytes);
        for (const target of supplied.targets) await visit(target);
      };
      for (const name of [...sourceOverrides.keys(), ...extraResources]) await visit(name);
      for (const [name, bytes] of dependencySupply.files) if (!sourceFiles.has(name)) sourceFiles.set(name, bytes);
    }
    if (!sourceFiles.has('assets/rph-0.2/client.js') || !sourceFiles.has('assets/rph-0.2/client.dependencies-LICENSE.txt'))
      throw fail('CANDIDATE_02_SOURCE', '冻结库存缺完整客户端或许可证');
    const client = await ordinary(clientBundlePath);
    const license = await ordinary(join(dirname(resolve(clientBundlePath)), 'client.dependencies-LICENSE.txt'));
    if (!client.toString('utf8').includes('mountRph02Client') || !client.toString('utf8').includes('RPH02') || !license.length)
      throw fail('CANDIDATE_02_CLIENT', '须供应完整0.2客户端和许可证');
    assertClientCompliance02(client.toString('utf8')); assertClientCompliance02(license.toString('utf8'));
    packaged = { client, licenses: license };
    if (!clientInputsPath || !clientMetafilePath) throw fail('CANDIDATE_02_CLIENT_INPUTS', '冻结源合并须供应真实编译输入和metafile');
  } else {
    // Only the old development catalog has an optional extension. Never load its runtime for LWN.
    const extendedCatalog = lwnOnly ? undefined : (await import('./rph-0.2-builtin-works.mjs')).extendedCatalog;
    packaged = await inspectDesktopSources({ clientBundlePath, sourceOverrides, extendedCatalog, release });
    dependencySupply = await createDshReleaseSupply(sourceRoot, { unavailableResources, targetPlatform, dependencyRoot, lwnOnly });
    sourceFiles = await collectSources(sourceRoot, [...packaged.manifest.nodeFiles, ...packaged.manifest.browserFiles,
      ...Object.values(componentEntries).flat(), 'packages/social-chat-runtime/index.mjs',
      'packages/desktop-product/rph-0.2-candidate-launch.mjs', 'scripts/verify-02-release-compliance.mjs', ...entryFiles, ...extraResources], dependencySupply, sourceOverrides, release);
    const helpFiles = await fs.readdir(join(sourceRoot, 'docs/user-guide-0.2'));
    for (const name of helpFiles) {
      if (!/^[a-z0-9-]+\.md$/i.test(name)) throw fail('CANDIDATE_02_HELP', '帮助供件包含未声明文件');
      const file = join(sourceRoot, 'docs/user-guide-0.2', name);
      if ((await fs.lstat(file)).isSymbolicLink()) throw fail('CANDIDATE_02_HELP', '帮助供件不能是链接');
      sourceFiles.set('docs/user-guide-0.2/' + name, await fs.readFile(file));
    }
  }
  const refresh = await refreshRph02CandidateResources({ sourceRoot, files: sourceFiles, sourceOverrides, dependencySupply, unavailableResources, lwnOnly });
  sourceFiles = refresh.files; dependencySupply = refresh.dependencySupply;
  const notices = new Set(lwnOnly ? [...licenses, ...RELEASE_02_NOTICES] : licenses);
  if (sourceFiles.has(DISPLAY_PARSERS_BASE + '.mjs') && !sourceFiles.has(DISPLAY_PARSERS_BASE + '.LICENSE'))
    notices.add(DISPLAY_PARSERS_BASE + '.LICENSE');
  for (const name of notices) {
    const nameOnly = relativeName(name);
    if (!/(?:license|copying|notice)(?:\.[^/]*)?$/i.test(nameOnly)) throw fail('CANDIDATE_02_LICENSE', '许可证须使用明确许可证文件名');
    const notice = await ordinary(resolve(sourceRoot, ...nameOnly.split('/')));
    if (!notice.toString('utf8').trim()) throw fail('CANDIDATE_02_LICENSE', '许可证和通知不能为空：' + nameOnly);
    sourceFiles.set(nameOnly, notice);
  }
  if (!sourceFiles.has(defaultCoverResource)) sourceFiles.set(defaultCoverResource, await ordinary(join(sourceRoot, defaultCoverResource)));
  if (clientInputsPath !== undefined || clientMetafilePath !== undefined) {
    if (!clientInputsPath || !clientMetafilePath) throw fail('CANDIDATE_02_CLIENT_INPUTS', '编译输入与metafile须成对供应');
    const inputsBytes = await ordinary(clientInputsPath), metafileBytes = await ordinary(clientMetafilePath);
    const inputs = JSON.parse(inputsBytes), metafile = JSON.parse(metafileBytes);
    const names = Object.keys(inputs), metaNames = Object.keys(metafile.inputs ?? {});
    if (!names.length || names.length !== metaNames.length || names.some(name => !metaNames.includes(name)))
      throw fail('CANDIDATE_02_CLIENT_INPUTS', '编译镜像与metafile输入集合不一致');
    for (const name of names) {
      relativeName(name);
      const item = inputs[name], bytes = Buffer.from(item.source ?? '', 'base64');
      if (item.encoding !== 'base64' || bytes.length !== item.bytes || bytes.toString('base64') !== item.source || metafile.inputs[name].bytes !== item.bytes)
        throw fail('CANDIDATE_02_CLIENT_INPUTS', '编译镜像字节与实际输入记录不一致');
    }
    const outputs = Object.values(metafile.outputs ?? {});
    if (outputs.length !== 1 || outputs[0].bytes !== packaged.client.length)
      throw fail('CANDIDATE_02_CLIENT_INPUTS', '完整客户端长度与正式编译输出不一致');
    compilation = { inputsBytes, metafileBytes, inputs: names.length };
  }
  for (const name of sourceOmissions) {
    if (refresh.refreshed.has(name)) {
      if (sourceFiles.has(name)) throw fail('CANDIDATE_02_SOURCE', '自动刷新资源不能从完整闭包移除：' + name);
      continue;
    }
    if (!sourceFiles.delete(name)) throw fail('CANDIDATE_02_SOURCE', '明确移除的原库存资源不存在：' + name);
  }
  sourceFiles.set('assets/rph-0.2/client.js', packaged.client);
  sourceFiles.set('assets/rph-0.2/client.dependencies-LICENSE.txt', packaged.licenses);
  const fixed = await publicStResources(stDistributionRoot ?? join(sourceRoot, 'analysis/multi-runtime-20261115/vendor/SillyTavern-1.19.0'));
  for (const [name, bytes] of fixed) sourceFiles.set(name, bytes);
  assertPublicAssets(sourceFiles.keys());
  // ST's checked HTTP graph and the stage lease use browser URLs, not Node resolution.
  // Keep every module in the content scan and require the actual lease providers in inventory.
  const browserModules = [...fixed.keys()].filter(name => /\.m?js$/.test(name));
  const work = 'packages/cooperative-rp-runtime/';
  const sdk = 'work-package/sdk-v2-protocol.mjs';
  const original = 'works/packages/apocalypse/ui/bridge.js';
  for (const [entry, dependencies] of [
    ['work-package/apocalypse-anchor-bridge.mjs', [original, 'work-package/apocalypse-anchor-stage.mjs']],
    [original, [sdk, 'work-package/stage-session.mjs']],
    ['works/packages/yunyang/ui/app/city.js', [sdk, 'work-package/stage-session.mjs', 'works/packages/yunyang/ui/ui-config.json',
      'works/packages/yunyang/ui/app/engine/heroines.js', 'works/packages/yunyang/ui/app/lw-save-store.js']],
  ]) {
    if (lwnOnly || !sourceFiles.has(work + entry)) continue;
    for (const name of dependencies) if (!sourceFiles.has(work + name))
      throw fail('CANDIDATE_02_SOURCE', `舞台缺少浏览器依赖：${name}`);
    browserModules.push(work + entry);
  }
  if (lwnOnly) checkLivingInventory(sourceFiles.keys());
  release?.checkNames(sourceFiles.keys());
  // Claim a new target only: failures never overwrite an earlier candidate or publish a success marker.
  if (compilation) for (const file of [destination + '.client.inputs.json', destination + '.client.metafile.json']) {
    try { await fs.lstat(file); throw fail('CANDIDATE_02_DESTINATION', '编译证据目标已存在，不能覆盖'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  await fs.mkdir(dirname(destination), { recursive: true }); await fs.mkdir(destination);
  for (const [name, bytes] of sourceFiles) {
    const file = join(destination, ...name.split('/')); await fs.mkdir(dirname(file), { recursive: true });
    await fs.writeFile(file, bytes, { flag: 'wx', mode: 0o600 });
  }
  const manifest = { ...(frozenManifest ?? { format: 'release-compliance-02/v1', product: { version: '0.2.0', kind: 'source-candidate',
      ...(lwnOnly && { livingWorld: 'lwn/v1' }), ...(release && { sourceRevision: release.head }) },
    runtimeIds: ['sillytavern', 'dsh-tavern', 'cooperative-rp-runtime'],
    playerRuntimeIds: [...OFFICIAL_RUNTIME_IDS_02],
    extensionSlots: [{ id: 'social-group-chat', runtimeId: 'social-chat-runtime', enabled: true }],
    entries: entryFiles, bundles: ['assets/rph-0.2/client.js', ...browserModules, ...browserResources.filter(name => sourceFiles.has(name)), ...staticBundles.filter(name => sourceFiles.has(name))],
    components: componentEntries, packages: {},
    ...(dependencySupply ? {dependencySupply: {format: 'dsh-exact-lock-supply/v1', platform: dependencySupply.platform,
      packages: dependencySupply.inventory, omitted: dependencySupply.omitted, loads: dependencySupply.loads,
      projections: dependencySupply.projections.map(({before, after, ...row}) => row)}} : {}) }),
    ...(frozenManifest ? {
      entries: [...new Set([...frozenManifest.entries, ...entryFiles])],
      bundles: [...new Set([...frozenManifest.bundles, ...browserModules, ...staticBundles.filter(name => sourceFiles.has(name))])],
      ...(dependencySupply ? { dependencySupply: refreshedDependencyInventory(frozenManifest.dependencySupply, dependencySupply, refresh.refreshed) } : {}),
    } : {}),
    packages: { ...Object.fromEntries(Object.entries(frozenManifest?.packages ?? {}).filter(([, name]) => !refresh.refreshed.has(name) || sourceFiles.has(name))), electron: 'electron.exe' },
    files: [...sourceFiles].map(([path, bytes]) => {
      const old = frozenManifest?.files.find(item => item.path === path);
      // Preserve the approved Node inventory digest; the final gate checks actual copied bytes.
      return old && !fixed.has(path) && !sourceOverrides.has(path) && !refresh.refreshed.has(path) && !['assets/rph-0.2/client.js', 'assets/rph-0.2/client.dependencies-LICENSE.txt'].includes(path) ? old : { path, size: bytes.length, sha256: digest(bytes) };
    }) };
  // Android commits this marker last on the phone. It describes the program
  // files, not itself, and must enter the same inventory and both release gates.
  if (androidPayload) {
    if (targetPlatform !== 'android-arm64') throw fail('CANDIDATE_02_PLATFORM', '运行标记只适用于 Android');
    const client = androidPayload.client &&
      await inspectPreview(destination, androidPayload.client, manifest, false, release);
    const marker = androidPayload.createMarker(manifest.files, client, compilation?.inputs);
    const path = 'payload-manifest.json', bytes = Buffer.from(JSON.stringify(marker, null, 2));
    await fs.writeFile(join(destination, path), bytes, { flag: 'wx', mode: 0o600 });
    manifest.files.push({ path, size: bytes.length, sha256: digest(bytes) });
  }
  await release?.verify(destination, manifest.files);
  const manifestPath = join(destination, 'release-02.json'); await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2), { flag: 'wx' });
  const options = { roots: [destination], bundles: manifest.bundles.map(name => join(destination, name)), manifestPath, auditedDynamicImports };
  const verification = await verifyRelease02(options);
  if (!verification.ok) throw Object.assign(fail('CANDIDATE_02_COMPLIANCE', '候选被整包硬闸门拒收，目录仅供排障'), { verification });
  {
    const auditPath = join(dirname(destination), '.audit-' + randomUUID() + '.json');
    if (auditedDynamicImports.length) await fs.writeFile(auditPath, JSON.stringify(auditedDynamicImports), { flag: 'wx', mode: 0o600 });
    const result = spawnSync(process.execPath, [join(destination, 'scripts/verify-02-release-compliance.mjs'),
      '--roots', destination, ...options.bundles.flatMap(file => ['--bundle', file]), '--manifest', manifestPath,
      ...(auditedDynamicImports.length ? ['--audited-dynamic-imports', auditPath] : []), '--json'], { encoding: 'utf8' });
    if (auditedDynamicImports.length) await fs.unlink(auditPath);
    if (result.status !== 0) throw Object.assign(fail('CANDIDATE_02_COMPLIANCE_CLI', '整包CLI闸门拒收，不交付候选'), { cliStatus: result.status });
  }
  let clientCompilation;
  if (compilation) {
    const inputsPath = destination + '.client.inputs.json', metafilePath = destination + '.client.metafile.json';
    await fs.writeFile(inputsPath, compilation.inputsBytes, { flag: 'wx' });
    await fs.writeFile(metafilePath, compilation.metafileBytes, { flag: 'wx' });
    clientCompilation = { inputsPath, metafilePath, inputs: compilation.inputs };
  }
  return { destination, manifestPath, manifest, verification, cliExitCode: 0, sourceCandidate: true,
    ...(dependencySupply ? {dependencySupply: {inventory: dependencySupply.inventory, omitted: dependencySupply.omitted,
      loads: dependencySupply.loads, projections: dependencySupply.projections}} : {}),
    ...(clientCompilation ? { clientCompilation } : {}),
    composition: frozenManifest ? 'frozen-source-client-intake' : JSON.stringify(componentEntries) === JSON.stringify(components) ? 'full-runtime-sources' : 'custom-source-intake' };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const args = process.argv.slice(2), options = {};
    for (let index = 0; index < args.length; index += 2) {
      if (!['--destination', '--client-bundle', '--license', '--resource'].includes(args[index]) || !args[index + 1]) throw fail('CANDIDATE_02_ARGUMENT', '参数无效');
      const key = { '--destination': 'destination', '--client-bundle': 'clientBundlePath', '--license': 'licenses', '--resource': 'extraResources' }[args[index]];
      if (['licenses', 'extraResources'].includes(key)) (options[key] ??= []).push(args[index + 1]); else options[key] = args[index + 1];
    }
    const result = await stageRph02Candidate(options);
    console.log(JSON.stringify({ ok: true, files: result.manifest.files.length, scope: result.verification.scope, sourceCandidate: true }));
  } catch (error) { console.error(JSON.stringify({ ok: false, code: error.code ?? 'CANDIDATE_02_STAGE_FAILED',
    ...(error.verification ? { issues: error.verification.issues.map(({ rule, gate }) => ({ rule, gate })) } : {}) })); process.exitCode = 1; }
}

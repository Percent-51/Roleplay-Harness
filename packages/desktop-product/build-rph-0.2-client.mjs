import { createRequire } from 'node:module';
import { mkdir, writeFile, access, readFile, realpath, lstat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { assertClientCompliance02 } from './rph-0.2-compliance.mjs';
import { resolve, dirname, relative, parse, sep, isAbsolute } from 'node:path';
import { projectThreeRuntimeSource } from '../client/runtime-shell/three-runtime-build-policy.mjs';

const modulesRoot = process.env.RPH_CLIENT_NODE_MODULES ? resolve(process.env.RPH_CLIENT_NODE_MODULES) :
  fileURLToPath(new URL('../../analysis/multi-runtime-20261115/dsh-tavern/distribution/source/dsh-tavern-c8f31d62689092646517cb05955101e0bad2fb69/tavern-plugin/node_modules/', import.meta.url));
const storage = process.env.RPH_STORAGE_ROOT;
if (storage !== undefined && !isAbsolute(storage)) throw new Error('RPH_STORAGE_ROOT 必须是绝对路径');
const builds = resolve(storage || resolve(homedir(), 'RPH-Storage'), 'builds');

export function checkedBuildOutput(output) {
  const destination = resolve(output);
  const roots = [builds];
  if (!storage && process.platform === 'win32') roots.push(resolve(parse(destination).root, 'RPH-Storage', 'builds'));
  if (!roots.some(root => {
    const rel = relative(root, destination);
    return rel && rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel);
  })) throw new Error('构建输出须在 RPH_STORAGE_ROOT 的 builds 子目录内');
  return destination;
}

export async function buildRph02Client({ output = resolve(builds, 'rph-0.2-assembly-20261127/client.js'), ...options } = {}) {
  const destination = checkedBuildOutput(output);
  try { await access(destination); throw new Error('0.2 client output already exists; preserve before replacing'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  const { result, mirror } = await compileClient(options);
  await mkdir(dirname(destination), { recursive: true }); await writeFile(destination, result.outputFiles[0].contents, { flag: 'wx' });
  await writeFile(resolve(dirname(destination), 'client.metafile.json'), JSON.stringify(result.metafile, null, 2), { flag: 'wx' });
  await writeFile(resolve(dirname(destination), 'client.inputs.json'), JSON.stringify(Object.fromEntries(mirror)), { flag: 'wx' });
  const notices = [];
  const imported = new Set(Object.values(result.metafile.inputs).flatMap(input =>
    input.imports.map(item => item.original?.split('/')[0])));
  for (const name of ['react', 'react-dom', 'scheduler']) {
    if (imported.has(name))
      notices.push(`\n--- ${name} ---\n${await readFile(resolve(modulesRoot, name, 'LICENSE'), 'utf8')}`);
  }
  const vendor = 'packages/compatibility/st-compat/vendor/';
  const included = new Set(Object.keys(result.metafile.inputs));
  for (const [source, license] of [['acorn.mjs', 'acorn.LICENSE'], ['entities.mjs', 'entities.LICENSE'],
    ['yaml.mjs', 'yaml.LICENSE'], ['showdown.mjs', 'showdown.LICENSE'], ['cica-stscript/parser.mjs', 'cica-stscript/LICENSE']]) {
    if (included.has(vendor + source)) {
      const body = await readFile(new URL('../compatibility/st-compat/vendor/' + license, import.meta.url), 'utf8');
      notices.push('\n--- ' + vendor + source + ' ---\n' + body);
    }
  }
  await writeFile(resolve(dirname(destination), 'client.dependencies-LICENSE.txt'), notices.join('\n'), { flag: 'wx' });
  return { output: destination, bytes: result.outputFiles[0].contents.length, inputs: Object.keys(result.metafile.inputs).length, recordedInputs: mirror.size };
}

// pnpm links both the JS API and its platform binary inside one node_modules.
// Locate the binary from the real API path, just as esbuild does when spawning it.
async function suppliedCompiler(dependencyRoot) {
  if (!isAbsolute(dependencyRoot) || process.platform !== 'win32' || process.arch !== 'x64' || process.env.ESBUILD_BINARY_PATH)
    throw new Error('库外编译器仅接受 Windows x64 绝对目录，不能覆盖 ESBUILD_BINARY_PATH');
  const base = resolve(dependencyRoot, 'packages/client/creator-panel/node_modules');
  if (await realpath(base) !== base) throw new Error('外供 node_modules 根目录不能是链接');
  async function inside(file) {
    const actual = await realpath(file), path = relative(base, actual);
    if (path === '..' || path.startsWith('..' + sep) || isAbsolute(path) || !(await lstat(actual)).isFile())
      throw new Error('编译器文件不在供件目录内');
    return actual;
  }
  const panel = new URL('../client/creator-panel/', import.meta.url);
  const { default: YAML } = await import('../compatibility/st-compat/vendor/yaml.mjs');
  const lock = YAML.parse(await readFile(new URL('pnpm-lock.yaml', panel), 'utf8'));
  const version = JSON.parse(await readFile(new URL('package.json', panel))).devDependencies.esbuild;
  const platform = '@esbuild/win32-x64';
  const main = await inside(resolve(base, 'esbuild/lib/main.js'));
  const api = JSON.parse(await readFile(await inside(resolve(dirname(main), '../package.json'))));
  if (!version || lock.importers?.['.']?.devDependencies?.esbuild?.version !== version ||
      lock.snapshots?.['esbuild@' + version]?.optionalDependencies?.[platform] !== version ||
      !lock.packages?.[platform + '@' + version] || api.name !== 'esbuild' || api.version !== version ||
      api.main !== 'lib/main.js' || api.optionalDependencies?.[platform] !== version)
    throw new Error('编译器与本次源码的精确锁不一致');
  const local = createRequire(main);
  const binary = await inside(local.resolve(platform + '/esbuild.exe'));
  const native = JSON.parse(await readFile(await inside(resolve(dirname(binary), 'package.json'))));
  if (native.name !== platform || native.version !== version || !native.os?.includes('win32') || !native.cpu?.includes('x64'))
    throw new Error('编译器二进制与平台锁不一致');
  return local(main);
}

async function compileClient({ entry = '../client/runtime-shell/rph-0.2-client.tsx', frozenInputsPath, updatedInputs = [], intakeSources, release, dependencyRoot }) {
  const supplied = dependencyRoot !== undefined;
  if (supplied && (release || frozenInputsPath !== undefined || intakeSources || entry !== '../client/v17-desktop-ui/entry.mjs'))
    throw new Error('库外重建只接受当前 Windows 客户端源码');
  const { build } = supplied ? await suppliedCompiler(dependencyRoot) :
    createRequire(new URL('../client/creator-panel/package.json', import.meta.url))('esbuild');
  const root = fileURLToPath(new URL('../../', import.meta.url)), mirror = new Map();
  const frozen = frozenInputsPath === undefined ? undefined : JSON.parse(await readFile(frozenInputsPath, 'utf8'));
  if (release && (frozen || intakeSources)) throw new Error('提交冻结不能与旧客户端镜像混用');
  // 同批收件：明确选定的正文覆盖冻结版，新 import 的直接依赖由原编译器收集。
  if (intakeSources !== undefined && (!(intakeSources instanceof Map) || !frozen
    || [...intakeSources].some(([path, bytes]) => typeof path !== 'string' || !Buffer.isBuffer(bytes)))) throw new Error('Intake sources require frozen inputs and exact source bytes');
  if (!Array.isArray(updatedInputs) || new Set(updatedInputs).size !== updatedInputs.length
    || updatedInputs.some(path => typeof path !== 'string' || !frozen || !Object.hasOwn(frozen, path))) throw new Error('Explicit frozen inputs must own every updated input');
  const updates = new Set(updatedInputs);
  const result = await build({ absWorkingDir: root, entryPoints: [fileURLToPath(new URL(entry, import.meta.url))],
    bundle: true, write: false, platform: 'browser', format: 'iife', globalName: 'RPH02', metafile: true, target: ['chrome120'], jsx: 'automatic',
    loader: { '.css': 'text', '.html': 'text', '.woff2': 'dataurl' },
    plugins: [{ name: 'actual-02-input-record', setup(builder) {
      builder.onResolve({ filter: /(?:^|\/)runtime-registry\.mjs$/ }, () => ({ path: fileURLToPath(new URL('../client/runtime-shell/three-runtime-policy.mjs', import.meta.url)) }));
      builder.onResolve({ filter: /card-collection-entry\/index\.mjs$/ }, () => ({ path: fileURLToPath(new URL('../runtime-adapters/native-editing/card-collection-entry/traditional.mjs', import.meta.url)) }));
      builder.onLoad({ filter: /./ }, async args => {
        const path = relative(root, args.path).replaceAll('\\', '/');
        if (supplied && (isAbsolute(path) || path.startsWith('../') || path.split('/').includes('node_modules') ||
            await realpath(args.path) !== args.path)) throw new Error('客户端输入不在本次源码内：' + path);
        if (frozen && !updates.has(path) && !intakeSources?.has(path) && (!intakeSources || Object.hasOwn(frozen, path))) {
          const row = frozen[path];
          if (!row || row.encoding !== 'base64' || typeof row.source !== 'string') throw new Error('Build requested an input outside the frozen inventory: ' + path);
          const bytes = Buffer.from(row.source, 'base64');
          if (bytes.length !== row.bytes) throw new Error('Frozen input size mismatch: ' + path);
          mirror.set(path, row);
          const loader = path.endsWith('.tsx') ? 'tsx' : path.endsWith('.ts') ? 'ts' : /\.(css|html)$/.test(path) ? 'text' : path.endsWith('.woff2') ? 'dataurl' : 'js';
          return { contents: loader === 'dataurl' ? bytes : bytes.toString('utf8'), loader };
        }
        const bytes = release?.sourceOverrides.get(path) ?? intakeSources?.get(path) ?? await readFile(args.path);
        const text = /\.(?:tsx?|m?js|css|html)$/.test(path) ? projectThreeRuntimeSource('/' + path, bytes.toString('utf8')) : null;
        const changed = text !== null && text !== bytes.toString('utf8');
        const actual = changed ? Buffer.from(text) : bytes;
        mirror.set(path, { bytes: actual.length, encoding: 'base64', source: actual.toString('base64'),
          ...(changed ? { projection: 'three-runtime-02', before: bytes.toString('base64') } : {}) });
        return changed || intakeSources?.has(path) || release?.sourceOverrides.has(path) ? { contents: text ?? bytes, loader: path.endsWith('.tsx') ? 'tsx' : path.endsWith('.ts') ? 'ts' : /\.(css|html)$/.test(path) ? 'text' : path.endsWith('.woff2') ? 'dataurl' : 'js' } : undefined;
      });
    } }],
    nodePaths: supplied ? [] : [modulesRoot], logLevel: 'silent' });
  const inputs = Object.keys(result.metafile.inputs), body = result.outputFiles[0].text;
  release?.checkNames(inputs);
  release?.check();
  if (frozen && (!intakeSources && mirror.size !== Object.keys(frozen).length || updatedInputs.some(path => !mirror.has(path)))) throw new Error('Frozen input inventory was not fully consumed');
  if (inputs.some(path => /batch1-02-.*host|batch1-02-agent-bridge|original-card-codec|rph-0.2-assembly/.test(path)) || /require\(["']node:|node:zlib/.test(body)) throw new Error('Node owner leaked into browser bundle');
  assertClientCompliance02(body);
  if (inputs.some(path => path.endsWith('/card-collection-entry/rph-original.mjs')))
    throw new Error('0.2 distribution contains a retired platform or its attributed constructor');
  return { result, mirror };
}

const entries = { v17: 'v17-desktop-ui', v27: 'v27-mobile-ui' };
export function inspectReleaseClient(version, metafile, bytes) {
  if (!Object.hasOwn(entries, version)) throw new Error('正式客户端须显式选择 v17 或 v27');
  const base = 'packages/client/' + entries[version] + '/';
  const entryPoint = base + 'entry.mjs', outputs = Object.values(metafile.outputs);
  if (outputs.length !== 1 || outputs[0].entryPoint !== entryPoint || outputs[0].bytes !== bytes.length)
    throw new Error('客户端不是指定入口的单一产物：' + entryPoint);
  const modules = [entryPoint, base + 'app.mjs', base + 'external-migration.mjs', 'packages/client/v17-desktop-ui/api-bridge.mjs'];
  if (version === 'v27') modules.push(base + 'host.mjs');
  for (const name of ['st-panel-assets', 'st-panel-memory', 'st-author-panel-runtime'])
    modules.push(`packages/client/runtime-shell/${name}.mjs`);
  for (const name of modules) if (!metafile.inputs[name] || !(outputs[0].inputs[name]?.bytesInOutput > 0))
    throw new Error('正式客户端未实际包含：' + name);
  const body = bytes.toString('utf8');
  for (const key of ['requestOutcome', 'externalMigration', '/api/rph-0.2/external-migration',
    version === 'v17' ? 'createDesktopExternalMigrationModal' : 'mountMobileExternalMigrationPage'])
    if (!body.includes(key)) throw new Error('正式客户端缺少接线：' + key);
  return { entryPoint, modules };
}

// 桌面可以接收冻结候选；以当前显式入口的真正输出核对，不能只信候选自带的编译记录。
export async function compileReleaseClient(version, release, dependencyRoot) {
  if (!Object.hasOwn(entries, version)) throw new Error('正式客户端须显式选择 v17 或 v27');
  const { result } = await compileClient({ entry: `../client/${entries[version]}/entry.mjs`, release, dependencyRoot });
  const bytes = Buffer.from(result.outputFiles[0].contents);
  return { ...inspectReleaseClient(version, result.metafile, bytes), bytes };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) console.log(JSON.stringify(await buildRph02Client({ entry: '../client/v17-desktop-ui/entry.mjs' })));

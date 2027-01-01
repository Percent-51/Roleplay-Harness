import * as fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import {builtinModules, createRequire} from 'node:module';
import {resolve, relative, dirname, sep, isAbsolute, posix} from 'node:path';
import {parse} from '../compatibility/st-compat/vendor/acorn.mjs';

const builtins = new Set(builtinModules.flatMap(name => [name, 'node:' + name]));
const runtimes = ['packages/agent-tavern-runtime/dsh-runtime', 'packages/cooperative-rp-runtime/dsh-runtime'];
const builtinCatalog = 'packages/desktop-product/rph-0.2-builtin-works.mjs';
const failure = (code, message, details) => Object.assign(new Error(message), {code, ...details});
const slash = value => value.split(sep).join('/');
const within = (root, file) => { const local = relative(root, file); return !isAbsolute(local) && local !== '..' && !local.startsWith('..' + sep); };
const sameObject = (a, b) => JSON.stringify(Object.entries(a ?? {}).sort()) === JSON.stringify(Object.entries(b ?? {}).sort());
const supported = (values, current) => !values || !values.includes('!' + current) && (values.every(value => value.startsWith('!')) || values.includes(current));

/** Syntax-aware dependencies: template/comment text is not executable import syntax. */
export function releaseDependencies(source, file) {
  const tree = parse(source, {ecmaVersion: 'latest', sourceType: file.endsWith('.cjs') ? 'script' : 'module', allowReturnOutsideFunction: true});
  const dependencies = [], dynamic = [];
  const literal = node => node?.type === 'Literal' && typeof node.value === 'string';
  const nodes = [tree];
  while (nodes.length) {
    const node = nodes.pop();
    if ((node.type === 'ImportDeclaration' || node.type === 'ExportNamedDeclaration' || node.type === 'ExportAllDeclaration') && literal(node.source))
      dependencies.push({specifier: node.source.value, start: node.source.start, end: node.source.end, kind: 'import'});
    if (node.type === 'ImportExpression') {
      if (literal(node.source)) dependencies.push({specifier: node.source.value, start: node.source.start, end: node.source.end, kind: 'import'});
      else dynamic.push({expression: source.slice(node.start, node.end), kind: 'import'});
    }
    if (node.type === 'CallExpression' && node.callee.type === 'Identifier' && ['require', 'require2'].includes(node.callee.name)) {
      if (node.arguments.length === 1 && literal(node.arguments[0])) {
        const argument = node.arguments[0]; dependencies.push({specifier: argument.value, start: argument.start, end: argument.end, kind: 'require'});
      } else dynamic.push({expression: source.slice(node.start, node.end), kind: 'require'});
    }
    if (node.type === 'NewExpression' && node.callee.name === 'URL' && node.arguments.length === 2 && literal(node.arguments[0]) &&
      source.slice(node.arguments[1].start, node.arguments[1].end) === 'import.meta.url' && node.arguments[0].value.startsWith('.')) {
      const argument = node.arguments[0]; dependencies.push({specifier: argument.value, start: argument.start, end: argument.end, kind: 'resource'});
    }
    for (const [key, value] of Object.entries(node)) {
      if (key === 'start' || key === 'end') continue;
      if (Array.isArray(value)) for (const child of value) { if (child?.type) nodes.push(child); }
      else if (value?.type) nodes.push(value);
    }
  }
  return {dependencies, dynamic};
}

/** Exact, local npm supply. The caller owns writing, scanning and assembly. */
export async function createDshReleaseSupply(root, {unavailableResources = [], targetPlatform = 'win32-x64', dependencyRoot, lwnOnly = false} = {}) {
  root = resolve(root);
  if (dependencyRoot !== undefined && (!isAbsolute(dependencyRoot) || targetPlatform !== 'win32-x64'))
    throw failure('DSH_SUPPLY_ROOT', '库外依赖须指定 Windows 构建机上的绝对目录');
  const modules = dependencyRoot === undefined ? root : resolve(dependencyRoot);
  const runtimeOf = name => runtimes.find(runtime => name.startsWith(runtime + '/'));
  const moduleRuntime = name => runtimes.find(runtime => name.startsWith(runtime + '/node_modules/'));
  if (process.platform !== 'win32' || process.arch !== 'x64' || !['win32-x64', 'android-arm64'].includes(targetPlatform))
    throw failure('DSH_SUPPLY_PLATFORM', '请使用 Windows x64 供件机，目标限 Windows x64 或 Android ARM64');
  const [targetOS, targetCPU] = targetPlatform.split('-');
  const files = new Map(), packages = new Map(), inventory = [], projections = [], loads = [], omitted = [];
  const read = async name => {
    const runtime = moduleRuntime(name);
    const base = runtime ? resolve(modules, runtime, 'node_modules') : root;
    const file = resolve(runtime ? modules : root, name);
    if (!within(base, file) || !(await fs.lstat(file)).isFile() || await fs.realpath(file) !== file)
      throw failure('DSH_SUPPLY_FILE', '依赖供件须为对应根内的无链接普通文件', {path: name});
    return fs.readFile(file);
  };
  const add = async name => { if (!files.has(name)) files.set(name, await read(name)); };
  for (const runtime of runtimes) {
    // Existing callers without dsh retain their original preconditions.
    try { await fs.access(resolve(root, runtime, 'package-lock.json')); }
    catch (error) { if (error.code === 'ENOENT' && dependencyRoot === undefined) continue; throw error; }
    const lock = JSON.parse(await read(runtime + '/package-lock.json'));
    const manifest = JSON.parse(await read(runtime + '/package.json'));
    if (lock.lockfileVersion !== 3 || !sameObject(lock.packages?.['']?.dependencies, manifest.dependencies))
      throw failure('DSH_SUPPLY_LOCK', 'dsh 根依赖与精确锁不一致', {runtime});
    await add(runtime + '/package.json'); await add(runtime + '/package-lock.json');
    for (const [local, locked] of Object.entries(lock.packages)) {
      if (!local) continue;
      if (!local.startsWith('node_modules/') || local.includes('\\') || local.split('/').some(part => !part || part === '.' || part === '..')) throw failure('DSH_SUPPLY_LOCK', '锁包含不支持的依赖位置', {runtime, local});
      if (!supported(locked.os, targetOS) || !supported(locked.cpu, targetCPU)) {
        if (!locked.optional) throw failure('DSH_SUPPLY_PLATFORM', '必需依赖不支持当前平台', {runtime, local});
        omitted.push({runtime, path: local, version: locked.version, reason: 'other-platform-optional'}); continue;
      }
      const name = runtime + '/' + local, bytes = await read(name + '/package.json'), metadata = JSON.parse(bytes);
      const packageName = local.slice(local.lastIndexOf('node_modules/') + 13);
      if (metadata.name !== packageName || metadata.version !== locked.version || !sameObject(metadata.dependencies, locked.dependencies))
        throw failure('DSH_SUPPLY_LOCK', '已安装包与精确锁不一致', {path: name, expected: locked.version, actual: metadata.version});
      packages.set(name, metadata); files.set(name + '/package.json', bytes);
      let notices = (await fs.readdir(resolve(modules, name))).filter(file => /^(?:licen[cs]e|copying|notice)(?:[.-].*)?$/i.test(file)).map(file => name + '/' + file);
      // Koffi publishes its native slice without a separate license copy; the
      // same-version parent package owns the original MIT copyright notice.
      if (!notices.length && metadata.name === '@koromix/koffi-win32-x64') {
        const parent = JSON.parse(await read(runtime + '/node_modules/koffi/package.json'));
        if (parent.version === metadata.version && parent.license === metadata.license)
          notices = [runtime + '/node_modules/koffi/LICENSE.txt'];
      }
      if (!notices.length) throw failure('DSH_SUPPLY_LICENSE', '依赖缺原许可文件', {path: name});
      for (const file of notices) await add(file);
      inventory.push({runtime, path: name, name: metadata.name, version: metadata.version, license: metadata.license, notices});
    }
  }
  const owner = file => [...packages.keys()].find(name => file.startsWith(name + '/') && !file.slice(name.length).includes('/node_modules/'));
  // Keep logical package paths in the release inventory. Only a locked package
  // may supply bytes from outside the candidate, including on the refresh pass.
  function externalFile(name) {
    const runtime = moduleRuntime(name);
    if (dependencyRoot === undefined || !runtime) return undefined;
    const pkg = owner(name);
    if (!pkg) throw failure('CANDIDATE_02_DEPENDENCY', '库外依赖未列入本运行时的锁', {path: name});
    const file = resolve(modules, name);
    if (!within(resolve(modules, pkg), file)) throw failure('DSH_SUPPLY_OUTSIDE', '依赖文件超出原包', {path: name});
    return file;
  }
  const selectExport = value => {
    if (typeof value === 'string') return value;
    if (value && typeof value === 'object') for (const [condition, target] of Object.entries(value))
      if (['node', 'import', 'default'].includes(condition)) { const selected = selectExport(target); if (selected) return selected; }
  };
  function targetOf(file, specifier, kind) {
    if (builtins.has(specifier)) return undefined;
    const bare = !specifier.startsWith('.');
    const external = dependencyRoot !== undefined && (bare || moduleRuntime(file));
    const runtime = runtimeOf(file);
    if (external && !runtime) throw failure('CANDIDATE_02_DEPENDENCY', '只有已登记运行时可取库外依赖', {source: file, specifier});
    const base = external ? modules : root;
    const anchor = resolve(base, file);
    const target = kind === 'resource' ? resolve(dirname(anchor), specifier) : createRequire(anchor).resolve(specifier);
    let name = slash(relative(base, target));
    if (!within(base, target) || (external && moduleRuntime(name) !== runtime))
      throw failure('DSH_SUPPLY_OUTSIDE', '依赖解析到了对应根外', {path: file, specifier});
    if (bare) {
      const packageRoot = owner(name);
      if (!packageRoot) throw failure('CANDIDATE_02_DEPENDENCY', '裸依赖未登记在 dsh 精确锁中', {source: file, specifier});
      if (kind === 'import') {
        const metadata = packages.get(packageRoot), suffix = specifier.slice(metadata.name.length), key = suffix ? '.' + suffix : '.';
        const exports = metadata.exports, selected = selectExport(exports && Object.keys(exports).some(key => key.startsWith('.')) ? exports[key] : key === '.' ? exports : undefined);
        if (selected) {
          name = posix.join(packageRoot, selected);
          if (external && owner(name) !== packageRoot) throw failure('DSH_SUPPLY_OUTSIDE', '导出入口超出所选依赖包', {path: file, specifier});
        }
      }
    }
    return name;
  }
  function projectPlatform(file, source) {
    // Only the fixed optional catalog may be absent. All its transitive imports remain mandatory when supplied.
    if (file === builtinCatalog &&
        !existsSync(resolve(root, 'packages/cooperative-rp-runtime/works/extended-catalog.mjs'))) {
      const hook = "existsSync(extendedCatalog) ? await import('../cooperative-rp-runtime/works/extended-catalog.mjs') : null";
      if (source.split(hook).length !== 2) throw failure('DSH_SUPPLY_PROJECTION', '可选作品登记入口改变');
      return source.replace(hook, 'null');
    }
    if (/\/koffi\/src\/koffi\/src\/static\.(?:cjs|js)$/.test(file)) {
      const tree = parse(source, {ecmaVersion: 'latest', sourceType: file.endsWith('.cjs') ? 'script' : 'module'}), edits = [];
      const walk = node => {
        if (node.type === 'IfStatement' && node.test.type === 'BinaryExpression' && node.test.left.name === 'pkg' && node.test.right.type === 'Literal' && node.test.right.value !== 'win32-x64') edits.push({start: node.start, end: node.end, after: ''});
        else for (const value of Object.values(node)) if (Array.isArray(value)) value.forEach(child => { if (child?.type) walk(child); }); else if (value?.type) walk(value);
      }; walk(tree);
      for (const edit of edits.sort((a, b) => b.start - a.start)) source = source.slice(0, edit.start) + edit.after + source.slice(edit.end);
    }
    // Only the optional Win32 file-lock implementation imports Koffi. The
    // Android build cannot ship or resolve kernel32 or a Windows .node binary.
    if (targetOS === 'android' && (file.endsWith('/@deepseek-ai/dsh-session-persistence-jsonl/lib/index.js') ||
        file.endsWith('/@deepseek-ai/dsh-session-persistence-jsonl/lib/worker.cjs'))) {
      const tree = parse(source, { ecmaVersion: 'latest', sourceType: file.endsWith('.cjs') ? 'script' : 'module' });
      const hooks = tree.body.filter(node => node.type === 'FunctionDeclaration' && node.id.name === 'win32');
      const body = hooks[0]?.body;
      if (hooks.length !== 1 || !source.slice(body.start, body.end).includes('(await import("koffi")).default.load("kernel32.dll")'))
        throw failure('DSH_SUPPLY_PROJECTION', 'JSONL 的 Windows 文件锁入口已变化', { path: file });
      source = source.slice(0, body.start) + '{ throw new Error("Win32 session locks require Windows"); }' + source.slice(body.end);
    }
    if (file.endsWith('/@deepseek-ai/node-addon-system/lib/flock.js')) {
      const tree = parse(source, {ecmaVersion: 'latest', sourceType: 'module'}), node = tree.body.find(node => node.type === 'FunctionDeclaration' && node.id.name === 'loadBinding');
      const original = source.slice(node.start, node.end), branch = original.slice(original.indexOf('const { platform, arch }'), original.indexOf("    let filename ="));
      if (!branch.includes('ERR_FLOCK_UNSUPPORTED_PLATFORM')) throw failure('DSH_SUPPLY_PROJECTION', '原 flock 平台拒绝分支改变');
      source = source.slice(0, node.start) + 'function loadBinding() {\n    ' + branch + '\n}' + source.slice(node.end);
    }
    if (file.endsWith('/@deepseek-ai/dsh-session-persistence-jsonl/lib/index.js')) {
      const tree = parse(source, {ecmaVersion: 'latest', sourceType: 'module'}), node = tree.body.find(node => node.type === 'FunctionDeclaration' && node.id.name === 'workerSpawn');
      const branch = node?.body.body.find(node => node.type === 'IfStatement');
      if (!branch || !source.slice(branch.start, branch.end).includes('"./worker.cjs"')) throw failure('DSH_SUPPLY_PROJECTION', '原 JSONL 编译 worker 分支改变');
      source = source.slice(0, node.start) + 'function workerSpawn(request) {\n' + source.slice(branch.consequent.start, branch.consequent.end) + '\n}' + source.slice(node.end);
    }
    return source;
  }
  async function module(file, raw) {
    const before = raw.toString('utf8');
    // LWN occupies the old catalog's address, not its optional LW import graph.
    const shippingCatalog = lwnOnly && file === builtinCatalog;
    if (shippingCatalog && !raw.equals(await read('packages/desktop-product/rph-0.2-release-works.mjs')))
      throw failure('DSH_SUPPLY_PROJECTION', '新版活世界登记与本次发行源不一致');
    const platformSource = shippingCatalog ? before : projectPlatform(file, before);
    const {dependencies, dynamic} = releaseDependencies(platformSource, file), edits = [], targets = [];
    for (const dependency of dependencies) {
      const target = targetOf(file, dependency.specifier, dependency.kind); if (!target) continue;
      if (dependency.kind === 'resource' && unavailableResources.includes(target)) {
        loads.push({path: file, kind: 'resource', target, disposition: 'not-supplied-external-native-owner'});
        continue;
      }
      if (targetOS === 'android' && (target.includes('/node_modules/koffi/') || target.endsWith('.node')))
        throw failure('DSH_SUPPLY_PLATFORM', 'Android 数据层不得依赖桌面原生扩展', { path: file, target });
      targets.push(target);
      const exact = posix.relative(posix.dirname(file), target), specifier = exact.startsWith('.') ? exact : './' + exact;
      if (specifier !== dependency.specifier) edits.push({...dependency, target, after: JSON.stringify(specifier)});
      loads.push({path: file, kind: dependency.kind, specifier: dependency.specifier, target});
    }
    for (const item of dynamic) {
      if (/\/koffi\/src\/koffi\/index\.(?:js|cjs)$/.test(file) && ['require(name)', 'require2(name)'].includes(item.expression)) {
        const runtime = runtimes.find(runtime => file.startsWith(runtime + '/'));
        const target = runtime + '/node_modules/@koromix/koffi-win32-x64/index.js';
        targets.push(target); loads.push({path: file, ...item, targets: [target], condition: 'win32-x64 fixed supply; upstream native loader'});
      } else if (owner(file)) throw failure('DSH_SUPPLY_DYNAMIC', 'dsh 计算式加载尚未审计', {path: file, ...item});
    }
    let after = platformSource;
    for (const edit of edits.sort((a, b) => b.start - a.start)) after = after.slice(0, edit.start) + edit.after + after.slice(edit.end);
    if (after !== before) projections.push({path: file, before, after, edits, kind: platformSource !== before ? targetOS + '-runtime-and-exact-resolution' : 'exact-node-resolution'});
    return {bytes: Buffer.from(after), targets};
  }
  return {platform: targetPlatform, files, inventory, projections, loads, omitted, module, externalFile};
}

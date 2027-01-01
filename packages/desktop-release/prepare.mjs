import { access, copyFile, lstat, mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { lstatSync, readFileSync } from 'node:fs';
import { PRODUCT, FIXED_RUNTIME, containsPath, releasePath, validateReleaseManifest } from './layout.mjs';

const fail = (code, message) => Object.assign(new Error(message), { code });
const dependencySourceDirectory = (path, directoryIndex) => {
  if (!/\.(?:[cm]?js|ts)$/iu.test(path)) return false;
  const parts = path.split('/'), modules = parts.indexOf('node_modules');
  const packageEnd = modules + (parts[modules + 1]?.startsWith('@') ? 2 : 1);
  return modules >= 0 && parts[packageEnd] && directoryIndex > packageEnd;
};
const privatePath = path => path.split('/').some((part, index) => ['.git', '.local', 'backups'].includes(part.toLowerCase())
    || (['credentials', 'secrets'].includes(part.toLowerCase()) && !dependencySourceDirectory(path, index)))
  || /(?:^|\/)(?:\.env(?:\..*)?|secrets\.json|auth\.json|[^/]*\.(?:sqlite(?:3)?|db|jsonl|log))$/iu.test(path)
  || /(?:^|\/)app-update\.yml$/u.test(path);
const secretText = /\bsk-[A-Za-z0-9_-]{16,}|Bearer\s+[A-Za-z0-9._-]{16,}/u;
const developerPath = /[A-Za-z]:[\\/](?:Workplace|Users[\\/][^\\/]+[\\/]\.codex|Homework)[\\/]/iu;
const bootstrapNames = ['bootstrap.mjs', 'layout.mjs', 'first-profile.mjs', 'product-plugin.mjs', 'product-stop-control.mjs'];
const bundleNames = ['product-plugin.mjs', 'product-stop-control.mjs', 'layout.mjs', 'package.json', 'cordis.patch.yml'];
function hasRuntimeDevelopmentPath(text, file, typescript) {
  if (!developerPath.test(text)) return false;
  if (!typescript || !/\.(?:[cm]?js|ts)$/iu.test(file)) return true;
  const ast = typescript.createSourceFile(file, text, typescript.ScriptTarget.Latest, true);
  if (ast.parseDiagnostics.length) throw fail('DESKTOP_PRODUCT_CLOSURE', `固定输入有语法错误：${file}`);
  const comments = [];
  const visit = node => {
    comments.push(...typescript.getLeadingCommentRanges(text, node.pos) ?? [],
      ...typescript.getTrailingCommentRanges(text, node.end) ?? []);
    for (const child of node.getChildren(ast)) visit(child);
  };
  visit(ast);
  const matches = new RegExp(developerPath.source, 'giu');
  for (const match of text.matchAll(matches)) {
    if (!comments.some(range => range.pos <= match.index && range.end >= match.index + match[0].length)) return true;
  }
  return false;
}
const generatedFiles = [...bootstrapNames.map(name => `app/desktop-release/${name}`),
  ...bundleNames.map(name => `app/node_modules/@world-runtime/desktop-release/${name}`),
  'app/lib/main.js', 'app/package.json', 'product/desktop-release.json', 'PREPARED.json'];

export function validateGeneratedTargets(rows) {
  const reserved = new Set(generatedFiles);
  for (const row of rows) {
    if (reserved.has(row.target)) throw fail('DESKTOP_FIXED_INVENTORY', `输入与本域生成目标冲突：${row.target}`);
  }
}

/** 产品file URL有自己的正常node_modules闭包，不能借兄弟app.asar的模块。 */
export async function validateProductPackages(rows, externalPackages = []) {
  const manifests = new Map();
  for (const row of rows) {
    const match = /^product\/node_modules\/((?:@[^/]+\/)?[^/]+)\/package\.json$/u.exec(row.target);
    if (match) {
      const pkg = JSON.parse(await readFile(row.source, 'utf8'));
      if (pkg.name !== match[1] || typeof pkg.version !== 'string') throw fail('DESKTOP_PRODUCT_CLOSURE', `产品生产包manifest不符：${match[1]}`);
      manifests.set(match[1], pkg);
    }
  }
  const visit = (name, seen = new Set()) => {
    if (seen.has(name)) return;
    seen.add(name);
    const pkg = manifests.get(name);
    if (!pkg) throw fail('DESKTOP_PRODUCT_CLOSURE', `产品入口缺少实际固定生产包：${name}`);
    for (const dependency of Object.keys(pkg.dependencies ?? {})) visit(dependency, seen);
    for (const dependency of Object.keys(pkg.peerDependencies ?? {})) {
      if (!pkg.peerDependenciesMeta?.[dependency]?.optional) visit(dependency, seen);
    }
  };
  for (const name of externalPackages) visit(name);
}

/** 显式库存：不复制工作区、未知目录、软链接、用户存档或测试凭据。 */
export async function inspectFixedFiles({ sourceRoot, files, licenseFiles, destination, typescript }) {
  if (!Array.isArray(files) || files.length === 0 || new Set(files).size !== files.length
    || !Array.isArray(licenseFiles) || licenseFiles.length === 0 || licenseFiles.some(file => !files.includes(file))) {
    throw fail('DESKTOP_FIXED_INVENTORY', '每份固定输入须给完整无重复文件清单，并包含原许可证。');
  }
  const root = await realpath(sourceRoot);
  const rows = [];
  for (const file of files) {
    const path = releasePath(root, file);
    if (privatePath(file)) throw fail('DESKTOP_PRIVATE_INPUT', `发行输入含私有文件：${file}`);
    const stat = await lstat(path);
    if (!stat.isFile() || stat.isSymbolicLink() || !containsPath(root, await realpath(path))) throw fail('DESKTOP_FIXED_INVENTORY', `输入不是范围内普通文件：${file}`);
    const bytes = await readFile(path);
    if (/\.(?:m?js|cjs|ts|json|ya?ml|html|css)$/u.test(file)) {
      const text = bytes.toString('utf8');
      if (secretText.test(text)) throw fail('DESKTOP_PRIVATE_INPUT', `发行输入含明文凭据：${file}`);
      if (hasRuntimeDevelopmentPath(text, file, typescript)) throw fail('DESKTOP_DEVELOPMENT_PATH', `发行输入依赖开发绝对路径：${file}`);
    }
    rows.push({ source: path, file, bytes: stat.size, target: `${destination}/${file}` });
  }
  return rows;
}

/** 原始正文中的相对模块依赖用 TS AST 核对；不靠复制 tests/ 逃过安装闭包。 */

// These are SOURCE-admitted callsites, not a directory/package-name exemption.
const nativeSource = 'product/runtime/dsh-tavern/source';
const nativeRuntime = 'runtime/dsh-tavern-runtime';
const sourceImporter = nativeSource + '/tavern-plugin/lib/index.js';
const uploadImporter = nativeRuntime + '/node_modules/@deepseek-ai/dsh-client-file-upload/lib/';
const scopedCallsites = new Map([
  ['product/packages/runtime-adapters/dsh-tavern/unified-play/extract-frame-runtime.mjs', 'acorn', 'original-source-createRequire', nativeSource + '/node_modules', '8.15.0'],
  ['product/packages/client/creator-panel/product-host.mjs', '@deepseek-ai/dsh-llm', 'normal-product-node-import', 'product/node_modules', '0.2.2-rc.2'],
  ['product/packages/client/creator-panel/src/host/lifecycle.mjs', '@deepseek-ai/dsh-typert-protocol', 'normal-product-node-import', 'product/node_modules', '0.2.2-rc.2'],
  ...[['parse5', '7.1.2'], ['postcss', '8.4.31'], ['postcss-value-parser', '4.2.0']].map(([name, version]) =>
    ['product/packages/work-carrier/ui-extract.mjs', name, 'normal-product-node-import', 'product/node_modules', version]),
  [sourceImporter, 'marked', 'original-source-node-import', nativeSource + '/node_modules', '16.3.0'],
  ...['@deepseek-ai/dsh-tools', '@deepseek-ai/dsh-skill-filesystem'].map(name =>
    [sourceImporter, name, 'original-native-profile-runtime-resolution', nativeRuntime + '/node_modules', '0.2.1-rc.2']),
  ...[['index.js', '@deepseek-ai/cordis', '4.0.5'], ['index.js', '@deepseek-ai/dsh-typert-protocol', '0.2.1-rc.2'],
    ['index.js', '@deepseek-ai/dsh-brand', '0.2.1-rc.2'], ['types/index.js', '@deepseek-ai/cordis', '4.0.5'],
    ['types/index.js', '@deepseek-ai/dsh-typert-protocol', '0.2.1-rc.2']].map(([file, name, version]) =>
    [uploadImporter + file, name, 'original-native-runtime-node-import', nativeRuntime + '/node_modules', version]),
].map(([importer, specifier, kind, root, version]) => [importer + '\0' + specifier, { kind, root, version }]));
const profileLinks = new Map([
  ['dsh-better-sidebar', nativeSource + '/node_modules/dsh-better-sidebar'],
  ['dsh-tavern-plugin', nativeSource + '/tavern-plugin'],
  ...['dsh-dream-skin', 'dsh-tavern-remote', 'dsh-asset-library', 'dsh-tavern-stage', 'dsh-tavern-tts'].map(name =>
    [name, nativeSource + '/tavern-plugin/packages/' + name]),
]);
const profileEvidencePath = 'analysis/multi-runtime-20261115/coordination-inbox/renewal-0.1-20261122/installed-product-source-intake-20261123/entry-delta-20261124/native-peer-resolution-1795453650444/RESULT.json';

function packageEntry(pkg, mode) {
  const select = value => {
    if (typeof value === 'string') return value;
    if (Array.isArray(value)) {
      for (const item of value) { const selected = select(item); if (selected !== undefined) return selected; }
    } else if (value && typeof value === 'object') {
      for (const [condition, target] of Object.entries(value)) {
        if (['node', mode, 'default'].includes(condition)) { const selected = select(target); if (selected !== undefined) return selected; }
      }
    }
  };
  if (pkg.exports !== undefined) {
    const value = typeof pkg.exports === 'object' && pkg.exports !== null && !Array.isArray(pkg.exports)
      && Object.keys(pkg.exports).some(key => key.startsWith('.')) ? pkg.exports['.'] : pkg.exports;
    const target = select(value);
    if (typeof target !== 'string' || !target.startsWith('./')) throw fail('DESKTOP_PRODUCT_CLOSURE', '固定包缺少当前Node条件的明确exports入口。');
    return target.slice(2);
  }
  if (typeof pkg.main !== 'string' || !pkg.main) throw fail('DESKTOP_PRODUCT_CLOSURE', '固定包缺少明确main入口。');
  return pkg.main.startsWith('./') ? pkg.main.slice(2) : pkg.main;
}

function validateAcornRequire(ast, call, typescript) {
  const ts = typescript;
  const imported = (name, module) => ast.statements.some(statement => ts.isImportDeclaration(statement)
    && statement.moduleSpecifier.text === module && statement.importClause?.namedBindings?.elements?.some(item =>
      item.name.text === name && (item.propertyName?.text ?? name) === name));
  let scope = call.parent;
  while (scope && !ts.isFunctionDeclaration(scope)) scope = scope.parent;
  if (!scope || !imported('createRequire', 'node:module') || !imported('join', 'node:path') || !imported('resolve', 'node:path')) {
    throw fail('DESKTOP_PRODUCT_CLOSURE', 'acorn调用缺少原source createRequire来源。');
  }
  const declarations = [];
  const visit = node => { if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) declarations.push(node); ts.forEachChild(node, visit); };
  visit(scope);
  const original = (name, text) => declarations.filter(node => node.name.text === name).length === 1
    && declarations.find(node => node.name.text === name)?.initializer?.getText(ast) === text;
  if (!original('plugin', "join(resolve(sourceRoot), 'tavern-plugin')")
    || !original('require', "createRequire(join(plugin, 'package.json'))")) {
    throw fail('DESKTOP_PRODUCT_CLOSURE', 'acorn调用不对应原sourceRoot/plugin package.json解析anchor。');
  }
}

function createScopedPackageValidator(rows, modules, supplied, typescript) {
  if (!Array.isArray(supplied)) throw fail('DESKTOP_PRODUCT_CLOSURE', 'scope登记必须为明确SOURCE数组。');
  const targets = new Map(rows.map(row => [row.target, row])), registrations = new Map(), consumed = new Set();
  const ordinary = target => {
    releasePath(process.cwd(), target);
    const row = targets.get(target);
    if (!row) throw fail('DESKTOP_PRODUCT_CLOSURE', 'scope缺少已inspect普通目标：' + target);
    const stat = lstatSync(row.source);
    if (!stat.isFile() || stat.isSymbolicLink()) throw fail('DESKTOP_PRODUCT_CLOSURE', 'scope目标不是原普通文件：' + target);
    return row;
  };
  const manifest = target => JSON.parse(readFileSync(ordinary(target).source, 'utf8'));
  const validatePeer = row => {
    const evidence = row.profileResolutionEvidence;
    if (!evidence || evidence.path !== profileEvidencePath || typeof evidence.source !== 'string'
      || readFileSync(releasePath(process.cwd(), evidence.path), 'utf8') !== evidence.source) {
      throw fail('DESKTOP_PRODUCT_CLOSURE', 'native peer缺少已准原CLI完整解析证据。');
    }
    const proof = JSON.parse(evidence.source);
    const nativeAnchor = nativeRuntime + '/node_modules/@deepseek-ai/dsh/package.json';
    if (row.anchor !== nativeAnchor || manifest(nativeAnchor).version !== '0.2.1-rc.2'
      || proof.hostStarts !== 0 || proof.modelRequests !== 0 || proof.sourceChanged !== false
      || proof.links?.length !== profileLinks.size || proof.linkedRoots?.length !== profileLinks.size) {
      throw fail('DESKTOP_PRODUCT_CLOSURE', 'native peer证据与原0.2.1 profile闭包不符。');
    }
    const suffix = (physical, relative) => typeof physical === 'string' && physical.replaceAll('\\', '/').endsWith('/' + relative);
    if (!suffix(proof.installAnchor, 'dsh-tavern-runtime/node_modules/@deepseek-ai/dsh/package.json')
      || !suffix(proof.importer, 'dsht-product/runtime/dsh-tavern/source/tavern-plugin/lib/index.js')) {
      throw fail('DESKTOP_PRODUCT_CLOSURE', 'native peer证据来源anchor漂移。');
    }
    for (const [name, root] of profileLinks) {
      const link = proof.links.find(item => item.name === name), linked = proof.linkedRoots.find(item => item.name === name);
      const relative = 'dsht-product/runtime/dsh-tavern/source/' + root.slice(nativeSource.length + 1);
      if (!link?.junction || !suffix(link.link, 'home/profiles/tavern/node_modules/' + name)
        || !suffix(link.target, relative) || !suffix(linked?.realPath, relative) || manifest(root + '/package.json').name !== name) {
        throw fail('DESKTOP_PRODUCT_CLOSURE', 'native peer七profile链接供应不完整：' + name);
      }
    }
    for (const name of ['@deepseek-ai/dsh-tools', '@deepseek-ai/dsh-skill-filesystem']) {
      const after = proof.after?.find(item => item.name === name), before = proof.before?.find(item => item.name === name);
      const relative = 'dsh-tavern-runtime/node_modules/' + name + '/lib/index.js';
      ordinary(nativeRuntime + '/node_modules/' + name + '/lib/index.js');
      if (before?.code !== 'MODULE_NOT_FOUND' || !suffix(after?.resolved, relative) || after.resolved !== after.nativeExpected) {
        throw fail('DESKTOP_PRODUCT_CLOSURE', 'native peer未证明原CLI精确运行目标：' + name);
      }
    }
  };
  for (const row of supplied) {
    if (!row || ['importer', 'specifier', 'expression', 'source', 'originalResolverKind', 'anchor', 'target', 'manifestTarget', 'version']
      .some(key => typeof row[key] !== 'string' || !row[key])) throw fail('DESKTOP_PRODUCT_CLOSURE', 'scope登记字段不完整。');
    const key = row.importer + '\0' + row.specifier, approved = scopedCallsites.get(key);
    if (!approved || approved.kind !== row.originalResolverKind || approved.version !== row.version
      || row.manifestTarget !== approved.root + '/' + row.specifier + '/package.json'
      || modules.get(row.importer) !== row.source) throw fail('DESKTOP_PRODUCT_CLOSURE', 'scope不对应已准调用者／当前SOURCE／版本：' + row.importer + ' → ' + row.specifier);
    if (registrations.has(key)) throw fail('DESKTOP_PRODUCT_CLOSURE', '重复scope登记：' + row.importer + ' → ' + row.specifier);
    if (readFileSync(ordinary(row.importer).source, 'utf8') !== row.source) throw fail('DESKTOP_PRODUCT_CLOSURE', 'scope物理SOURCE与登记不符：' + row.importer);
    ordinary(row.anchor); ordinary(row.target);
    const expectedAnchor = approved.kind === 'original-source-createRequire' ? nativeSource + '/tavern-plugin/package.json'
      : approved.kind === 'original-native-profile-runtime-resolution' ? nativeRuntime + '/node_modules/@deepseek-ai/dsh/package.json' : row.importer;
    if (row.anchor !== expectedAnchor) throw fail('DESKTOP_PRODUCT_CLOSURE', 'scope解析anchor不符：' + row.importer);
    const pkg = manifest(row.manifestTarget);
    if (pkg.name !== row.specifier || pkg.version !== row.version) throw fail('DESKTOP_PRODUCT_CLOSURE', 'scope固定包manifest版本不符：' + row.specifier);
    if (approved.kind === 'original-native-profile-runtime-resolution') validatePeer(row);
    registrations.set(key, { row, approved, pkg });
  }
  return {
    consume(path, specifier, node, ast) {
      const key = path + '\0' + specifier, registration = registrations.get(key);
      if (!registration || consumed.has(key) || registration.row.expression !== node.getText(ast)) {
        throw fail('DESKTOP_PRODUCT_CLOSURE', '缺少准确未漂移scope登记：' + path + ' → ' + specifier);
      }
      const { row, approved, pkg } = registration;
      const requireCall = typescript.isCallExpression(node) && typescript.isIdentifier(node.expression) && node.expression.text === 'require';
      if ((approved.kind === 'original-source-createRequire') !== requireCall) throw fail('DESKTOP_PRODUCT_CLOSURE', 'scope import／require来源不符：' + path);
      if (requireCall) validateAcornRequire(ast, node, typescript);
      const relative = packageEntry(pkg, requireCall ? 'require' : 'import');
      releasePath(process.cwd(), relative);
      if (row.target !== approved.root + '/' + specifier + '/' + relative) throw fail('DESKTOP_PRODUCT_CLOSURE', 'scope目标不对应当前Node exports／main：' + path);
      consumed.add(key);
    },
    finish() {
      for (const [key, { row }] of registrations) if (!consumed.has(key)) throw fail('DESKTOP_PRODUCT_CLOSURE', 'scope登记未消费：' + row.importer + ' → ' + row.specifier);
    },
  };
}

export function validateProductModuleClosure(files, { typescript, entry, externalPackages = [], executionRegistrations = [],
  moduleCoordinates = 'product-relative', fixedFileRows = [], scopedPackageRegistrations = [] }) {
  if (!['product-relative', 'resources'].includes(moduleCoordinates)) throw fail('DESKTOP_PRODUCT_CLOSURE', '未知模块库存坐标。');
  const resourcesCoordinates = moduleCoordinates === 'resources';
  const validateResourceTarget = path => {
    releasePath(process.cwd(), path);
    if (!/^(?:product|runtime)\//u.test(path) || /(?:^|\/)(?:tests|analysis|\.local)(?:\/|$)/u.test(path)) {
      throw fail('DESKTOP_PRODUCT_CLOSURE', `执行输入不在准入resources库存：${path}`);
    }
  };
  const fixedTargets = new Set();
  if (resourcesCoordinates) {
    for (const row of files) validateResourceTarget(row.path);
    if (!Array.isArray(fixedFileRows)) throw fail('DESKTOP_PRODUCT_CLOSURE', '固定literal依赖须来自inspect普通文件行。');
    for (const row of fixedFileRows) {
      if (!row || typeof row.source !== 'string' || typeof row.target !== 'string') {
        throw fail('DESKTOP_PRODUCT_CLOSURE', '固定literal依赖须给当前inspect source及target。');
      }
      releasePath(process.cwd(), row.target);
      if (/^(?:product|runtime)\//u.test(row.target)) fixedTargets.add(row.target);
    }
  }
  const byPath = new Map(files.map(row => [row.path, row.source]));
  if (!byPath.has(entry)) throw fail('DESKTOP_PRODUCT_ENTRY', '冻结产品入口不在固定库存中。');
  if (!Array.isArray(executionRegistrations)) throw fail('DESKTOP_PRODUCT_CLOSURE', '执行登记必须为明确SOURCE数组。');
  const registrations = new Map(), consumed = new Set();
  for (const row of executionRegistrations) {
    if (!row || typeof row.path !== 'string' || typeof row.expression !== 'string' || !row.expression
      || typeof row.source !== 'string' || row.role !== 'explicit-original-controlled-loader') {
      throw fail('DESKTOP_PRODUCT_CLOSURE', '执行登记须给准确path、AST expression、完整source及已声明role。');
    }
    releasePath(process.cwd(), row.path);
    const path = !resourcesCoordinates && row.path.startsWith('product/') ? row.path.slice('product/'.length) : row.path;
    if (!byPath.has(path) || byPath.get(path) !== row.source) {
      throw fail('DESKTOP_PRODUCT_CLOSURE', `执行登记不对应当前冻结SOURCE：${row.path}`);
    }
    const key = `${path}\0${row.expression}`;
    if (registrations.has(key)) throw fail('DESKTOP_PRODUCT_CLOSURE', `重复执行登记：${row.path} → ${row.expression}`);
    registrations.set(key, row);
  }
  const scoped = resourcesCoordinates ? createScopedPackageValidator(fixedFileRows, byPath, scopedPackageRegistrations, typescript) : null;
  const resolveParts = (base, specifier) => {
    const parts = base.split('/'); parts.pop();
    for (const part of specifier.split('/')) {
      if (part === '..') { if (!parts.length) throw fail('DESKTOP_PRODUCT_CLOSURE', '相对依赖越出产品库存。'); parts.pop(); }
      else if (part !== '.' && part) parts.push(part);
    }
    return parts.join('/');
  };
  for (const [path, source] of byPath) {
    if (!/\.(?:m?js|cjs|ts)$/u.test(path)) continue;
    const ast = typescript.createSourceFile(path, source, typescript.ScriptTarget.Latest, true);
    if (ast.parseDiagnostics.length) throw fail('DESKTOP_PRODUCT_CLOSURE', `冻结产品源码有语法错误：${path}`);
    const visit = node => {
      let literal;
      if (typescript.isImportDeclaration(node) || typescript.isExportDeclaration(node)) literal = node.moduleSpecifier;
      else if (typescript.isCallExpression(node) && (node.expression.kind === typescript.SyntaxKind.ImportKeyword
        || (typescript.isIdentifier(node.expression) && node.expression.text === 'require'))) {
        literal = node.arguments[0];
        if (!literal || !typescript.isStringLiteralLike(literal)) {
          const key = `${path}\0${node.getText(ast)}`;
          if (!registrations.has(key)) throw fail('DESKTOP_PRODUCT_CLOSURE', `冻结输入有未登记动态模块依赖：${path}`);
          consumed.add(key);
        }
      }
      if (literal && typescript.isStringLiteralLike(literal)) {
        const spec = literal.text;
        if (spec.startsWith('node:')) return;
        if (spec.startsWith('.')) {
          const target = resolveParts(path, spec);
          if (resourcesCoordinates) validateResourceTarget(target);
          if (/^(?:tests|analysis|\.local)\//u.test(target) || (!byPath.has(target) && !fixedTargets.has(target))) {
            throw fail('DESKTOP_PRODUCT_CLOSURE', `缺少固定相对依赖：${path} → ${spec}`);
          }
        } else if (scoped) {
          scoped.consume(path, spec, node, ast);
        } else if (!externalPackages.some(id => spec === id || spec.startsWith(`${id}/`))) {
          throw fail('DESKTOP_PRODUCT_CLOSURE', `未登记固定外部依赖：${path} → ${spec}`);
        }
      }
      typescript.forEachChild(node, visit);
    };
    visit(ast);
  }
  scoped?.finish();
  for (const key of registrations.keys()) {
    if (!consumed.has(key)) throw fail('DESKTOP_PRODUCT_CLOSURE', `执行登记未对应当前computed表达式：${registrations.get(key).path}`);
  }
}

/** 仅①最终构建使用；先核所有输入，再写唯一新分发产物，不覆盖旧产物。 */
export async function prepareDesktopCandidate({ outputRoot, groups, manifest, typescript, productModules, externalPackages, productExternalPackages, executionRegistrations, scopedPackageRegistrations,
  moduleCoordinates = 'product-relative', compileShellMain, bootstrapSourceRoot, verifyDesktopRuntime, resolvePrimaryRuntime } = {}) {
  validateReleaseManifest(manifest);
  if (!['product-relative', 'resources'].includes(moduleCoordinates)) throw fail('DESKTOP_PRODUCT_CLOSURE', '未知模块库存坐标。');
  const resourcesCoordinates = moduleCoordinates === 'resources';
  if (!resourcesCoordinates) validateProductModuleClosure(productModules, { typescript, entry: manifest.entry, externalPackages, executionRegistrations });
  try { await access(outputRoot); throw fail('DESKTOP_OUTPUT_EXISTS', '分发产物目录已存在，保留原产物。'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  const allowed = new Set(['app/lib', 'app/renderer', 'app/node_modules', 'app/dsh', 'product', 'runtime', 'installer-ui']);
  const rows = [];
  for (const group of groups) {
    releasePath(outputRoot, group.destination);
    if (![...allowed].some(root => group.destination === root || group.destination.startsWith(`${root}/`))) {
      throw fail('DESKTOP_FIXED_INVENTORY', '固定资源目标不在产物布局内。');
    }
    const inputRoot = await realpath(group.sourceRoot);
    if (containsPath(inputRoot, outputRoot) || containsPath(outputRoot, inputRoot)) throw fail('DESKTOP_FIXED_INVENTORY', '输出必须与全部固定输入根分离。');
    rows.push(...await inspectFixedFiles({ ...group, typescript }));
  }
  if (!rows.some(row => row.target === `product/${manifest.entry}`)) throw fail('DESKTOP_PRODUCT_ENTRY', '产品入口没有物化输入。');
  const seen = new Set();
  for (const row of rows) {
    if (seen.has(row.target)) throw fail('DESKTOP_FIXED_INVENTORY', `重复物化目标：${row.target}`);
    seen.add(row.target);
  }
  validateGeneratedTargets(rows);
  await validateProductPackages(rows, resourcesCoordinates ? productExternalPackages ?? externalPackages : externalPackages);
  if (!seen.has('app/dsh/desktop-runtime.json') || !seen.has('runtime/primary-runtime/runtime.json')) {
    throw fail('DESKTOP_RUNTIME_MISSING', '缺少已准备的固定DSH和primary runtime描述符。');
  }
  if (typeof verifyDesktopRuntime !== 'function' || typeof resolvePrimaryRuntime !== 'function') {
    throw new TypeError('必须提供原 verifyDesktopRuntime 和 resolvePrimaryRuntime；描述符存在不等于固定 runtime 已验证。');
  }
  const runtimeGroups = groups.filter(group => group.destination === 'app/dsh');
  if (runtimeGroups.length !== 1) throw fail('DESKTOP_FIXED_INVENTORY', 'DSH runtime 必须来自一份完整已物化输入。');
  const descriptor = await verifyDesktopRuntime(runtimeGroups[0].sourceRoot, FIXED_RUNTIME.dsh, { platform: 'win32', arch: 'x64' });
  const runtimeFiles = rows.filter(row => row.target.startsWith('app/dsh/')).map(row => row.file).sort();
  const recordedFiles = [...descriptor.files.map(row => row.path), 'desktop-runtime.json'].sort();
  if (JSON.stringify(runtimeFiles) !== JSON.stringify(recordedFiles)) {
    throw fail('DESKTOP_FIXED_INVENTORY', 'DSH 固定清单必须完整保留原 verified descriptor 全部文件。');
  }
  const primaryFiles = rows.filter(row => row.target.startsWith('runtime/primary-runtime/'));
  const primarySourceRoot = dirname(primaryFiles.find(row => row.target.endsWith('/runtime.json')).source);
  const primaryDescriptor = JSON.parse(await readFile(join(primarySourceRoot, 'runtime.json'), 'utf8'));
  const primary = await resolvePrimaryRuntime(primarySourceRoot);
  if (!primary?.node || !primary?.pnpm || !primaryDescriptor.pythonPackages || !Object.keys(primaryDescriptor.pythonPackages).length) {
    throw fail('DESKTOP_RUNTIME_MISSING', 'Desktop 必须提供完整原 Python distribution map、Node 和 pnpm payload。');
  }
  const sourceRows = resourcesCoordinates ? rows : rows.filter(row => row.target.startsWith('product/'));
  for (const module of productModules) {
    const row = sourceRows.find(item => (resourcesCoordinates ? item.target : item.target.slice('product/'.length)) === module.path);
    if (!row || await readFile(row.source, 'utf8') !== module.source) throw fail('DESKTOP_PRODUCT_CLOSURE', `已核模块与物化源码不一致：${module.path}`);
  }
  if (resourcesCoordinates) validateProductModuleClosure(productModules, { typescript, entry: `product/${manifest.entry}`,
    externalPackages, executionRegistrations, moduleCoordinates, fixedFileRows: rows, scopedPackageRegistrations });
  // 编译器注入在Mock中可替换，生产必须用已核原shell源和构建时AST投影。
  if (typeof compileShellMain !== 'function') throw new TypeError('缺少固定原 Desktop main 编译接头。');
  const compiledMain = await compileShellMain();
  if (typeof compiledMain?.source !== 'string' || !compiledMain.source || !compiledMain.dependencies) {
    throw fail('DESKTOP_SHELL_SOURCE_CHANGED', 'Desktop main 构建须给源码和准确生产外部依赖。');
  }
  for (const [name, version] of Object.entries(compiledMain.dependencies)) {
    const row = rows.find(row => row.target === `app/node_modules/${name}/package.json`);
    if (!row) throw fail('DESKTOP_PRODUCT_CLOSURE', `缺少壳生产依赖：${name}`);
    const pkg = JSON.parse(await readFile(row.source, 'utf8'));
    if (pkg.name !== name || pkg.version !== version) throw fail('DESKTOP_PRODUCT_CLOSURE', `壳生产依赖版本不匹配：${name}`);
  }
  const bootstrapRoot = await realpath(bootstrapSourceRoot);
  if (containsPath(bootstrapRoot, outputRoot) || containsPath(outputRoot, bootstrapRoot)) throw fail('DESKTOP_FIXED_INVENTORY', '输出必须与本域源码分离。');
  await mkdir(outputRoot); // 原子目录创建争用时原EEXIST不覆盖。
  for (const row of rows) {
    const target = releasePath(outputRoot, row.target);
    await mkdir(dirname(target), { recursive: true });
    await copyFile(row.source, target);
  }
  const bootstrapDir = join(outputRoot, 'app', 'desktop-release');
  await mkdir(bootstrapDir, { recursive: true });
  for (const name of bootstrapNames) await copyFile(join(bootstrapSourceRoot, name), join(bootstrapDir, name));
  // 正常选中bundle沿installAnchor祖先node_modules可见；不改原 sealed dsh 输入。
  const runtimePackage = join(outputRoot, 'app', 'node_modules', '@world-runtime', 'desktop-release');
  await mkdir(runtimePackage, { recursive: true });
  for (const name of bundleNames) {
    await copyFile(join(bootstrapSourceRoot, name), join(runtimePackage, name));
  }
  await mkdir(join(outputRoot, 'app', 'lib'), { recursive: true });
  await writeFile(join(outputRoot, 'app', 'lib', 'main.js'), compiledMain.source, { flag: 'wx' });
  await writeFile(join(outputRoot, 'product', 'desktop-release.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });
  await writeFile(join(outputRoot, 'app', 'package.json'), JSON.stringify({ name: PRODUCT.packageName, productName: PRODUCT.name,
    version: PRODUCT.version, private: true, type: 'module', main: 'desktop-release/bootstrap.mjs',
    author: { name: 'Roleplay Harness contributors' }, dependencies: { ...compiledMain.dependencies,
      '@world-runtime/desktop-release': PRODUCT.version }, dshDesktopAppId: PRODUCT.appId }, null, 2) + '\n', { flag: 'wx' });
  const projectedRuntime = join(outputRoot, 'app', 'dsh');
  await verifyDesktopRuntime(projectedRuntime, FIXED_RUNTIME.dsh, { platform: 'win32', arch: 'x64' });
  await resolvePrimaryRuntime(join(outputRoot, 'runtime', 'primary-runtime'));
  const result = { format: 'roleplay-harness-desktop-preparation@1', product: PRODUCT, runtime: FIXED_RUNTIME,
    inputFiles: rows.map(({ target, bytes }) => ({ path: target, bytes })),
    generatedFiles,
    packageBuilt: false, installed: false };
  await writeFile(join(outputRoot, 'PREPARED.json'), JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
  return result;
}

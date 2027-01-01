import { readFile } from 'node:fs/promises';
import { isAbsolute, join, posix } from 'node:path';
import { isBuiltin } from 'node:module';

export const DSH_MEMORY_NATIVE_SOURCE_SUPPLY = 'dsh-memory-native-source-supply@1';
const plugin = 'packages/memory-service/dsh-tavern/plugin-completion-admission-r2.candidate.mjs';
const destination = 'product/runtime/dsh-tavern/source';
const nativeRoots = ['tavern-plugin/lib/domain/native-conversation-storage.js', 'tavern-plugin/lib/domain/request-lineage.js'];
const packages = [
  { name: 'marked', version: '16.3.0', mode: 'import', entry: 'lib/marked.esm.js', license: 'MIT' },
  { name: 'jsdom', version: '26.1.0', mode: 'require', entry: 'lib/api.js', license: 'MIT' },
  { name: 'chevrotain', version: '11.2.0', mode: 'import', entry: 'lib/src/api.js', license: 'Apache-2.0' },
];
const failure = (message, details) => Object.assign(new Error(message), { code: 'DSH_MEMORY_NATIVE_SOURCE', details });
const text = value => typeof value === 'string' ? value : Buffer.from(value).toString('utf8');
function canonical(path) {
  if (typeof path !== 'string' || !path || path.includes('\\') || isAbsolute(path)
    || /^[A-Za-z]:/u.test(path) || posix.normalize(path) !== path || path.split('/').some(part => !part || part === '..' || part === '.'))
    throw failure('需要规范且不越界的源码相对目标', { path });
  return path;
}
const relativeImport = (from, to) => {
  const value = posix.relative(posix.dirname(from), to);
  return value.startsWith('.') ? value : './' + value;
};

/** 仅最终 product 布局的显式构建供件；不改旧 plugin，不安装、不执行原生模块或注册 hook。 */
export async function supplyDshMemoryNativeSource({ typescript: ts, nativeInventory,
  memoryModuleSources, admittedPluginSource } = {}, { read = readFile } = {}) {
  if (!ts?.createSourceFile || nativeInventory?.destination !== destination || !isAbsolute(nativeInventory?.sourceRoot ?? '')
    || !Array.isArray(nativeInventory.files) || !Array.isArray(memoryModuleSources) || memoryModuleSources.length !== 31
    || typeof admittedPluginSource !== 'string') throw failure('需要原TS解析器、准确native组和冻结31件／完整plugin前像');
  const files = new Set(nativeInventory.files.map(canonical));
  const memory = memoryModuleSources.map(row => ({ path: canonical(row.path), source: text(row.source ?? row.bytes), origin: 'memory-admitted-input' }));
  if (new Set(memory.map(row => row.path)).size !== 31 || memory.some(row => !row.path.startsWith('packages/memory-service/')))
    throw failure('31件必须是唯一正式memory路径');
  const current = memory.find(row => row.path === plugin)?.source;
  if (current !== admittedPluginSource) throw failure('plugin完整批准前像已漂移', { path: plugin });
  async function readNative(file) {
    canonical(file);
    if (!files.has(file)) throw failure('所选native源不在原冻结组', { file });
    return read(join(nativeInventory.sourceRoot, ...file.split('/')), 'utf8');
  }
  const manifestSource = text(await readNative('package.json'));
  if (JSON.parse(manifestSource).version !== '3.3.0') throw failure('需要原Tavern3.3.0库存');
  let after = current;
  const changes = nativeRoots.map(file => {
    const before = `import(pathToFileURL(join(config.sourceRoot, '${file}')).href)`;
    if (current.split(before).length !== 2) throw failure('两处固定import前像须各唯一一次', { file });
    const target = destination + '/' + file;
    const replacement = `import(${JSON.stringify(relativeImport('product/' + plugin, target))})`;
    after = after.replace(before, replacement);
    return { file, target, before, after: replacement };
  });
  const native = new Map(), edges = [], bare = [], queue = [...nativeRoots];
  for (const file of queue) {
    if (native.has(file)) continue;
    const source = text(await readNative(file));
    const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
    if (ast.parseDiagnostics.length) throw failure('原native源码解析失败', { file });
    native.set(file, source);
    function dependency(node, argument) {
      if (!argument || !ts.isStringLiteralLike(argument)) throw failure('原native仍有未供计算型import', { file, expression: node.getText(ast) });
      const specifier = argument.text;
      if (isBuiltin(specifier)) return;
      if (!specifier.startsWith('.')) {
        const mode = ts.isCallExpression(node) && node.expression.kind !== ts.SyntaxKind.ImportKeyword ? 'require' : 'import';
        bare.push({ file, specifier, mode }); return;
      }
      const target = canonical(posix.join(posix.dirname(file), specifier));
      edges.push({ file, specifier, target }); queue.push(target);
    }
    function walk(node) {
      if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) dependency(node, node.moduleSpecifier);
      else if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword
        || ts.isIdentifier(node.expression) && node.expression.text === 'require')) dependency(node, node.arguments[0]);
      ts.forEachChild(node, walk);
    }
    walk(ast);
  }
  const externalEvidence = [];
  for (const expected of packages) {
    const uses = bare.filter(row => row.specifier === expected.name);
    if (!uses.length || uses.some(row => row.mode !== expected.mode)) throw failure('原包使用方式不等固定ESM／CJS供件', { name: expected.name });
    const root = 'node_modules/' + expected.name, manifestFile = root + '/package.json';
    const packageSource = text(await readNative(manifestFile)), manifest = JSON.parse(packageSource);
    const exportTarget = manifest.exports?.['.']?.[expected.mode] ?? manifest.exports?.['.']?.default;
    const actual = expected.mode === 'require' ? manifest.main : exportTarget;
    if (manifest.name !== expected.name || manifest.version !== expected.version || manifest.license !== expected.license
      || actual?.replace(/^\.\//u, '') !== expected.entry)
      throw failure('原包版本／入口／许可不等准确库存', { name: expected.name });
    const entryFile = root + '/' + expected.entry;
    const entrySource = text(await readNative(entryFile));
    const licenses = [...files].filter(file => file.startsWith(root + '/') && /\/(?:LICENSE|NOTICE)(?:[.\/-]|$)/iu.test(file));
    if (!licenses.length) throw failure('原包许可文件未供', { name: expected.name });
    externalEvidence.push({ ...expected, uses, entryFile, target: destination + '/' + entryFile,
      entryBytes: Buffer.byteLength(entrySource), manifestFile, manifestSource: packageSource,
      licenseFiles: licenses, packageInventoryFiles: [...files].filter(file => file.startsWith(root + '/')).length });
  }
  if (bare.some(row => !packages.some(expected => expected.name === row.specifier)))
    throw failure('原native出现清单外bare依赖', { bare });
  const nativeRows = [...native].map(([file, source]) => ({ path: destination + '/' + file, source, origin: 'original-native-fixed-inventory' }));
  return {
    contract: DSH_MEMORY_NATIVE_SOURCE_SUPPLY, productModulesTargetRoot: 'product',
    nativeSourceTargetRoot: destination, sourceVersion: '3.3.0',
    roots: memory.map(row => row.path), moduleSources: [...memory, ...nativeRows],
    resources: [{ path: destination + '/package.json', source: manifestSource, origin: 'original-native-manifest' }],
    replacementSources: [{ path: plugin, before: current, after, origin: DSH_MEMORY_NATIVE_SOURCE_SUPPLY }],
    projection: { path: plugin, beforeBytes: Buffer.byteLength(current), afterBytes: Buffer.byteLength(after), changes },
    sourceInventory: { destination, sourceRoot: nativeInventory.sourceRoot, files: [...files],
      scope: '保完整原冻结组及传递依赖／LICENSE／NOTICE，95模块不代整包文件数' },
    inventory: { memoryModules: memory.length, nativeModules: native.size, modules: memory.length + native.size,
      nativeBytes: [...native.values()].reduce((sum, source) => sum + Buffer.byteLength(source), 0), nativeEdges: edges },
    externalPackages: packages.map(row => row.name), externalEvidence,
    consumerContract: '最终同组sourceRoot布局；完整前像replacement；外部包追加既有列表；原组全量保供',
    defaultOffUnchanged: true, writeMode: 'return-only', runtimeHooks: 0, modelRequests: 0, nativeModulesExecuted: 0,
  };
}

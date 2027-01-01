import { readFile } from 'node:fs/promises';
import { join, posix } from 'node:path';
import { DSH_MEMORY_NATIVE_SOURCE_SUPPLY } from './dsh-native-source-supplier.mjs';

export const DSH_MEMORY_NATIVE_LITERAL_SUPPLY = 'dsh-memory-native-literal-supply@1';
const root = 'product/runtime/dsh-tavern/source';
const fail = (message, details) => Object.assign(new Error(message), { code: 'DSH_MEMORY_NATIVE_LITERAL', details });
const relative = (from, to) => {
  const path = posix.relative(posix.dirname(from), to);
  return path.startsWith('.') ? path : './' + path;
};

/** Final-layout supply only: retain native module URLs/instances and project seven package arguments. */
export async function supplyDshMemoryNativeLiteral({ typescript: ts, admittedSupply, nativeInventory } = {},
  { read = readFile } = {}) {
  if (!ts?.createSourceFile || admittedSupply?.contract !== DSH_MEMORY_NATIVE_SOURCE_SUPPLY
    || nativeInventory?.destination !== root || admittedSupply.nativeSourceTargetRoot !== root
    || !Array.isArray(nativeInventory.files) || !Array.isArray(admittedSupply.externalEvidence))
    throw fail('需要已准原supplier、准确同target库存和原TS解析器');
  const rows = new Map(admittedSupply.moduleSources.map(row => [row.path, row]));
  const files = new Set(nativeInventory.files), expected = new Map();
  for (const pkg of admittedSupply.externalEvidence) {
    if (!pkg.target.startsWith(root + '/node_modules/') || !files.has(pkg.entryFile)
      || !files.has(pkg.manifestFile)) throw fail('原包准确入口或manifest未供', { name: pkg.name });
    const manifestSource = await read(join(nativeInventory.sourceRoot, ...pkg.manifestFile.split('/')), 'utf8');
    if (manifestSource !== pkg.manifestSource) throw fail('原包完整manifest已漂移', { name: pkg.name });
    for (const use of pkg.uses) {
      const target = root + '/' + use.file;
      if (!expected.has(target)) expected.set(target, []);
      expected.get(target).push({ ...use, packageTarget: pkg.target, version: pkg.version });
    }
  }
  const changes = [], replacementSources = [];
  for (const [target, uses] of expected) {
    const row = rows.get(target), file = target.slice(root.length + 1);
    if (!row || !files.has(file)) throw fail('caller不在原供源和准确库存', { target });
    const before = await read(join(nativeInventory.sourceRoot, ...file.split('/')), 'utf8');
    if (before !== row.source) throw fail('caller完整批准前像已漂移', { target });
    const ast = ts.createSourceFile(file, before, ts.ScriptTarget.Latest, true);
    if (ast.parseDiagnostics.length) throw fail('caller原源码解析失败', { target });
    const edits = [], remaining = [...uses];
    function visit(node) {
      let argument, mode;
      if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
        argument = node.moduleSpecifier; mode = 'import';
      } else if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword
        || ts.isIdentifier(node.expression) && node.expression.text === 'require')) {
        argument = node.arguments[0]; mode = node.expression.kind === ts.SyntaxKind.ImportKeyword ? 'import' : 'require';
      }
      if (argument && ts.isStringLiteralLike(argument)) {
        const index = remaining.findIndex(use => use.specifier === argument.text && use.mode === mode);
        if (index >= 0) {
          const use = remaining.splice(index, 1)[0], after = JSON.stringify(relative(target, use.packageTarget));
          edits.push({ start: argument.getStart(ast), end: argument.end, before: argument.getText(ast), after,
            expression: node.getText(ast), mode, specifier: use.specifier, version: use.version, target: use.packageTarget });
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(ast);
    if (remaining.length) throw fail('七原调用表达式不等准确库存', { target, remaining });
    if (uses.some(use => use.mode === 'require')) {
      const declarations = [];
      const collect = node => { if (ts.isVariableDeclaration(node) && node.name.getText(ast) === 'require') declarations.push(node); ts.forEachChild(node, collect); };
      collect(ast);
      const imported = ast.statements.some(node => ts.isImportDeclaration(node) && node.moduleSpecifier.text === 'node:module'
        && node.importClause?.namedBindings?.elements?.some(item => item.name.text === 'createRequire'
          && (item.propertyName?.text ?? item.name.text) === 'createRequire'));
      if (!imported || declarations.length !== 1 || declarations[0].initializer?.getText(ast) !== 'createRequire(import.meta.url)')
        throw fail('CJS调用须保原createRequire(import.meta.url)绑定', { target });
    }
    let after = before;
    for (const edit of [...edits].sort((a, b) => b.start - a.start)) after = after.slice(0, edit.start) + edit.after + after.slice(edit.end);
    rows.set(target, { ...row, source: after, origin: DSH_MEMORY_NATIVE_LITERAL_SUPPLY });
    changes.push(...edits.map(edit => ({ ...edit, importer: target })));
    replacementSources.push({ path: target, before, after, origin: DSH_MEMORY_NATIVE_LITERAL_SUPPLY });
  }
  return { ...admittedSupply, contract: DSH_MEMORY_NATIVE_LITERAL_SUPPLY,
    moduleSources: [...rows.values()], replacementSources: [...admittedSupply.replacementSources, ...replacementSources],
    literalProjection: { changedNativeFiles: replacementSources.length, packageArguments: changes.length, changes,
      targetRootUnchanged: root, sharedNativeModuleInstances: 'same final file URLs; no second bundle or copy' },
    sourceInventory: { ...admittedSupply.sourceInventory, ...nativeInventory },
    consumerContract: '原31与同target64；两plugin lazy固定路径；五native caller七package参数literal；原包/原resolver/原实例保',
    nativeModulesExecuted: 0, runtimeHooks: 0, modelRequests: 0, writeMode: 'return-only' };
}

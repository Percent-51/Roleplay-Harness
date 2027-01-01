import { readFile } from 'node:fs/promises';
import { dirname, resolve, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { builtinModules } from 'node:module';
import { validateProductModuleClosure } from '../../../desktop-release/prepare.mjs';

const root = fileURLToPath(new URL('../../../../', import.meta.url));
const installation = 'packages/client/creator-panel/installation';
const conditionRoot = 'analysis/harness-v3-delivery/n1100-compat/K11/semantic-integration-2118/c01-display-condition-projection-1354';
const projectionPath = `${conditionRoot}/condition-projection.mjs`;
export const FIXED_DISPLAY_CONDITION_TARGET = `${installation}/fixed-display-condition.bundle.mjs`;
const sourceRootNames = new Set(['ROOT', 'K11', 'R7', 'P1308', 'P0840', 'DECISION', 'SOURCE_APPROVAL', 'MATERIAL_GRANT', 'CONTROLS', 'DOCUMENT']);
const fail = message => { throw Object.assign(new Error(message), { code: 'C01_FIXED_DISPLAY_BUILD' }); };

/** The original reconstruction stays intact; only its eleven exact read addresses move. */
export function projectFixedConditionResourcePaths(source, { typescript: ts }) {
  const ast = ts.createSourceFile(projectionPath, source, ts.ScriptTarget.Latest, true);
  if (ast.parseDiagnostics.length) fail('原条件重建源语法错误。');
  const edits = [], roles = [];
  for (const node of ast.statements) {
    if (!ts.isVariableStatement(node)) continue;
    const declarations = node.declarationList.declarations;
    if (declarations.length === 1 && ts.isIdentifier(declarations[0].name) && sourceRootNames.has(declarations[0].name.text)) {
      edits.push({ start: node.getStart(ast), end: node.end, after: '' });
    }
    for (const declaration of declarations) {
      if (!ts.isIdentifier(declaration.name) || declaration.name.text !== 'FIXED') continue;
      const init = declaration.initializer;
      if (!ts.isCallExpression(init) || init.arguments.length !== 1 || !ts.isObjectLiteralExpression(init.arguments[0]))
        fail('原FIXED结构变化。');
      for (const item of init.arguments[0].properties) {
        if (!ts.isPropertyAssignment(item) || !ts.isIdentifier(item.name) || !ts.isObjectLiteralExpression(item.initializer))
          fail('原FIXED角色结构变化。');
        const path = item.initializer.properties.find(property => ts.isPropertyAssignment(property)
          && ts.isIdentifier(property.name) && property.name.text === 'path');
        if (!path) continue;
        const role = item.name.text;
        roles.push(role);
        edits.push({ start: path.initializer.getStart(ast), end: path.initializer.end,
          after: `fixedConditionResource(${JSON.stringify(role)})` });
      }
    }
  }
  if (edits.length !== sourceRootNames.size + 11 || roles.length !== 11) fail('须准确映射原11份资源，禁止漏项或泛改。');
  let projected = source;
  for (const edit of edits.sort((a, b) => b.start - a.start)) projected = projected.slice(0, edit.start) + edit.after + projected.slice(edit.end);
  projected = `import { fileURLToPath as conditionFilePath } from 'node:url';\n`
    + `const fixedConditionResource = role => conditionFilePath(new URL('./fixed-display-resources/condition/' + role + '.json', import.meta.url));\n`
    + projected;
  return { source: projected, roles, edits: edits.map(edit => ({ ...edit, before: source.slice(edit.start, edit.end) })) };
}

/** Build-time supplier. No original source, current consumer or installed resource is modified. */
export async function buildFixedDisplayConditionSource({ esbuild, typescript }) {
  if (esbuild?.version !== '0.28.2' || typeof typescript?.createSourceFile !== 'function') fail('须原esbuild0.28.2与TS AST。');
  const original = await import(pathToFileURL(resolve(root, projectionPath)).href);
  const resources = [];
  for (const [role, spec] of Object.entries(original.FIXED)) {
    if (!spec.path) continue;
    const bytes = await readFile(spec.path);
    if (bytes.length !== spec.bytes) fail(`原固定资源字节已漂移：${role}`);
    resources.push({ path: `${installation}/fixed-display-resources/condition/${role}.json`,
      source: bytes.toString('utf8'), sourcePath: spec.path, bytes: bytes.length,
      approvedIdentity: { bytes: spec.bytes, sha256: spec.sha256 }, role });
  }
  const parserPackages = [];
  const parserEntries = new Map();
  for (const [name, version, entry] of [['parse5', '8.0.1', 'dist/index.js'], ['postcss', '8.5.28', 'lib/postcss.mjs'], ['acorn', '8.18.0', 'dist/acorn.mjs']]) {
    const packageRoot = resolve(root, '..', 'dsh-builds', 'rc2-ddac9676', 'node_modules', '.pnpm', `${name}@${version}`, 'node_modules', name);
    const manifest = JSON.parse(await readFile(resolve(packageRoot, 'package.json'), 'utf8'));
    if (manifest.name !== name || manifest.version !== version) fail(`原parser版本漂移：${name}`);
    parserEntries.set(pathToFileURL(resolve(packageRoot, entry)).href, resolve(packageRoot, entry));
    parserPackages.push({ name, version, sourceRoot: packageRoot });
    const license = name === 'parse5' ? 'LICENSE' : name === 'postcss' ? 'LICENSE' : 'LICENSE';
    const licenseSource = await readFile(resolve(packageRoot, license), 'utf8');
    resources.push({ path: `${installation}/fixed-display-resources/licenses/${name}-${version}.txt`, source: licenseSource,
      sourcePath: resolve(packageRoot, license), bytes: Buffer.byteLength(licenseSource), role: 'parser-license' });
  }
  let projection;
  const result = await esbuild.build({ absWorkingDir: root,
    entryPoints: [resolve(root, installation, 'fixed-display-condition-entry.mjs')], outfile: FIXED_DISPLAY_CONDITION_TARGET,
    bundle: true, write: false, format: 'esm', platform: 'node', target: 'node24', metafile: true, legalComments: 'eof',
    banner: { js: "import { createRequire as fixedDisplayRequire } from 'node:module'; const require = fixedDisplayRequire(import.meta.url);" },
    plugins: [{ name: 'fixed-condition-source', setup(build) {
      build.onResolve({ filter: /.*/ }, args => builtinModules.includes(args.path)
        ? { path: args.path.startsWith('node:') ? args.path : `node:${args.path}`, external: true } : undefined);
      build.onResolve({ filter: /^file:\/\// }, args => {
        const path = parserEntries.get(new URL(args.path).href);
        if (!path) fail('未登记的固定parser file URL。');
        return { path };
      });
      build.onLoad({ filter: /condition-projection\.mjs$/ }, async args => {
        if (resolve(args.path) !== resolve(root, projectionPath)) fail('条件源码路径不准确。');
        projection = projectFixedConditionResourcePaths(await readFile(args.path, 'utf8'), { typescript });
        return { contents: projection.source, loader: 'js', resolveDir: dirname(args.path) };
      });
    } }] });
  if (result.outputFiles.length !== 1 || resources.filter(row => row.role !== 'parser-license').length !== 11)
    fail('固定条件输出或11资源不完整。');
  const source = result.outputFiles[0].text;
  validateProductModuleClosure([{ path: FIXED_DISPLAY_CONDITION_TARGET, source }],
    { typescript, entry: FIXED_DISPLAY_CONDITION_TARGET, externalPackages: [] });
  return { target: FIXED_DISPLAY_CONDITION_TARGET, source, resources, projections: projection.edits,
    parserPackages, metafile: result.metafile,
    inputs: Object.entries(result.metafile.inputs).map(([path, row]) => ({ path, bytes: row.bytes })),
    scope: 'condition-reconstruction-and-original-provider',
    originalProjectionSource: projectionPath,
    evidenceOnlySourcePaths: resources.filter(row => row.role !== 'parser-license').map(row => ({ role: row.role,
      path: row.path, original: relative(root, row.sourcePath).replaceAll('\\', '/'), identity: row.approvedIdentity })) };
}

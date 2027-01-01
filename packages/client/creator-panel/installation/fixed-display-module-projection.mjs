import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../../../', import.meta.url));
const renewal = 'analysis/harness-v3-delivery/renewal-20261114';
const compat = 'analysis/harness-v3-delivery/n1100-compat';
const parserRoot = resolve(root, '..', 'dsh-builds', 'rc2-ddac9676', 'node_modules', '.pnpm');
const parser = (name, version, entry) => resolve(parserRoot, `${name}@${version}`, 'node_modules', name, entry);
const parse5 = parser('parse5', '8.0.1', 'dist/index.js');
const postcss = parser('postcss', '8.5.28', 'lib/postcss.mjs');
const acorn = parser('acorn', '8.18.0', 'dist/acorn.mjs');
const specs = [
  [`${renewal}/compat/appearance-visibility/codex-r4/src/continuation.mjs`, {
    'moduleUrl(IMPORT_PATHS.harnessSqliteContinuation)': 'harness-v1/sqlite-continuation.mjs',
    'moduleUrl(IMPORT_PATHS.harnessExecutionCoordinator)': 'harness-v1/execution-coordinator.mjs',
    "moduleUrl(pinnedPath('iframe-host-service'))": `${compat}/ui-host-candidate-0531/iframe-host-service.mjs`,
    "moduleUrl(pinnedPath('ui-host-provider'))": `${compat}/ui-host-candidate-0531/c01-provider.mjs`,
    'moduleUrl(IMPORT_PATHS.productApprovedProductBinding)': 'packages/client/creator-panel/src/host/c01-approved-product-binding.mjs',
  }],
  [`${renewal}/compat/appearance-visibility/dsh-r3/src/composer.mjs`, {
    "moduleUrl(pinnedPath('ui-fidelity-display-projection'))": `${renewal}/compat/ui-fidelity/src/display-projection.mjs`,
    "moduleUrl(pinnedPath('r2-public-display'))": `${renewal}/compat/ui-fidelity/r2-current-provider/src/public-display.mjs`,
    "moduleUrl(pinnedPath('public-identity-frame'))": `${renewal}/compat/public-identity-panel-0718/identity-frame.mjs`,
    "moduleUrl(pinnedPath('local-nav'))": `${renewal}/compat/ui-local-navigation/src/local-nav.mjs`,
  }],
  [`${renewal}/compat/ui-fidelity/r2-current-provider/src/public-display.mjs`, {
    'pathToFileURL(PINS.provider.file).href': 'packages/client/creator-panel/src/host/assignment-player-state-provider.mjs',
  }],
  [`${renewal}/compat/public-identity-panel-0718/identity-frame.mjs`, {
    'pathToFileURL(PINS.frame.file).href': `${compat}/K15/c01-panel-fidelity-repair-0410/adapter.mjs`,
    'pathToFileURL(PINS.provider.file).href': 'packages/client/creator-panel/src/host/assignment-player-state-provider.mjs',
  }],
  [`${compat}/K15/c01-panel-fidelity-adapter-0322/adapter.mjs`, {
    PROVIDER: `${compat}/ui-host-candidate-0531/revisions/r2-0648/c01-provider.mjs`,
    FRAME: `${compat}/ui-host-candidate-0531/source-frame.mjs`,
  }],
  ...['c01-provider.mjs', 'revisions/r2-0648/c01-provider.mjs'].map(path => [`${compat}/ui-host-candidate-0531/${path}`, {
    'pathToFileURL(PARSERS.parse5.entry).href': parse5,
  }]),
  [`${compat}/K11/semantic-integration-2118/c01-css-resource-fidelity-0347/c01-css-resource-contract.mjs`, {
    'pathToFileURL(CSSTREE_ENTRY).href': parser('css-tree', '3.2.1', 'lib/index.js'),
  }],
  [`${compat}/K10/semantic-integration-2118/c01-actions-1403/c01-static-actions.mjs`, {
    'pathToFileURL(parse5Entry).href': parse5,
    'pathToFileURL(acornEntry).href': parser('acorn', '8.17.0', 'dist/acorn.mjs'),
    "pathToFileURL(path.resolve(import.meta.dirname, '../../../../../../adapters/rph-v3/png-card-source.mjs')).href": 'adapters/rph-v3/png-card-source.mjs',
  }],
];
const exactSources = new Map(specs.map(([path, expressions]) => [resolve(root, path), expressions]));
const uiParserSource = resolve(root, `${compat}/K11/semantic-integration-2118/c01-ui-fidelity-source-0238/c01-ui-source-contract.mjs`);
const relativeImport = (sourcePath, target) => {
  const value = relative(dirname(sourcePath), resolve(root, target)).replaceAll('\\', '/');
  return JSON.stringify(value.startsWith('.') ? value : `./${value}`);
};
const fail = message => { throw Object.assign(new Error(message), { code: 'C01_FIXED_DISPLAY_MODULE_PROJECTION' }); };

/** Only enumerated fixed imports move. Snapshot execution and current policy validators stay owned by their runtime. */
export function projectFixedDisplayModuleImports(source, { path, typescript: ts } = {}) {
  const sourcePath = resolve(path), rules = exactSources.get(sourcePath) ?? {};
  const ast = ts.createSourceFile(sourcePath, source, ts.ScriptTarget.Latest, true);
  if (ast.parseDiagnostics.length) fail('原显示模块语法错误。');
  const edits = [], counts = new Map();
  function walk(node) {
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const argument = node.arguments[0], expression = argument.getText(ast);
      let after, targets;
      if (Object.hasOwn(rules, expression)) {
        targets = [rules[expression]];
        after = `import(${relativeImport(sourcePath, targets[0])})`;
      } else if (sourcePath === uiParserSource && expression === 'pathToFileURL(entry.path).href') {
        // Original readExact/closure validation is still immediately before this dispatch.
        targets = [parse5, postcss, acorn];
        after = `({parse5:()=>import(${relativeImport(sourcePath, parse5)}),postcss:()=>import(${relativeImport(sourcePath, postcss)}),acorn:()=>import(${relativeImport(sourcePath, acorn)})})[name]()`;
      }
      if (after !== undefined) {
        edits.push({ start: node.getStart(ast), end: node.end, before: node.getText(ast), after, targets });
        counts.set(expression, (counts.get(expression) ?? 0) + 1);
      }
    }
    ts.forEachChild(node, walk);
  }
  walk(ast);
  for (const expression of Object.keys(rules)) if (counts.get(expression) !== 1) fail(`固定显示import须准确命中一次：${expression}`);
  if (sourcePath === uiParserSource && counts.get('pathToFileURL(entry.path).href') !== 1) fail('固定UI parser dispatch须准确命中一次。');
  let projected = source;
  for (const edit of [...edits].sort((a, b) => b.start - a.start)) projected = projected.slice(0, edit.start) + edit.after + projected.slice(edit.end);
  return { source: projected, edits, originalPath: relative(root, sourcePath).replaceAll('\\', '/'),
    userExecutableImportsProjected: false, completeInstallation: false };
}

export const FIXED_DISPLAY_MODULE_PROJECTION_SOURCES = Object.freeze([...exactSources.keys(), uiParserSource]);

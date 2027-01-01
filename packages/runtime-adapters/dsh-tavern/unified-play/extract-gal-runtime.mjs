import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';

const defaultRoots = ['bindStageNavigation', 'bindStageViews', 'stageSessionInputs',
  'GalStageHost', 'GalStageToggle', 'GalStageOpeningEntry', 'galStageLifetime', 'galStageShortcut',
  'galStageAvailable', 'galEnter', 'galLeave', 'galActive', 'stageSessions', 'BgmStage'];

/** Extract the native stage host declarations and the selected BGM entry's
 * original registration, never the application factory or apply. Bindings are real host services supplied by the work document, not
 * replacement implementations of the stage engine. The returned module is an
 * uninstalled candidate; collecting it has no browser or native side effects. */
export async function extractNativeGalRuntime({ sourceRoot, roots = defaultRoots, bindings = [] }) {
  const plugin = join(resolve(sourceRoot), 'tavern-plugin');
  const require = createRequire(join(plugin, 'package.json'));
  const ts = require('typescript');
  const filename = join(plugin, 'lib/client.js');
  const text = await readFile(filename, 'utf8');
  const options = { allowJs: true, noLib: true, noResolve: true, target: ts.ScriptTarget.Latest };
  const compilerHost = ts.createCompilerHost(options), original = compilerHost.getSourceFile;
  compilerHost.getSourceFile = (path, ...args) => resolve(path) === resolve(filename)
    ? ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS) : original(path, ...args);
  const program = ts.createProgram([filename], options, compilerHost);
  const file = program.getSourceFile(filename), checker = program.getTypeChecker();
  let factory;
  function find(node) {
    if (ts.isPropertyAssignment(node) && node.name.getText(file) === 'factory' &&
        ts.isParenthesizedExpression(node.initializer) && ts.isArrowFunction(node.initializer.expression)) factory = node.initializer.expression;
    ts.forEachChild(node, find);
  }
  find(file);
  if (!factory || !ts.isBlock(factory.body)) throw new Error('DSHT_GAL_FACTORY_CHANGED');
  const declarations = new Map(), byName = new Map(), order = [];
  const symbol = node => checker.getSymbolAtLocation(node);
  function names(pattern) {
    if (ts.isIdentifier(pattern)) return [pattern];
    return pattern.elements.flatMap(element => ts.isOmittedExpression(element) ? [] : names(element.name));
  }
  function add(pattern, node, source) {
    const identifiers = names(pattern);
    const entry = { names: identifiers.map(name => name.text), node, source };
    for (const name of identifiers) { declarations.set(symbol(name), entry); byName.set(name.text, { entry, symbol: symbol(name) }); }
    order.push(entry);
  }
  for (const statement of factory.body.statements) {
    if (ts.isVariableStatement(statement)) {
      const kind = statement.declarationList.flags & ts.NodeFlags.Const ? 'const' : statement.declarationList.flags & ts.NodeFlags.Let ? 'let' : 'var';
      for (const declaration of statement.declarationList.declarations) {
        add(declaration.name, declaration, `${kind} ${declaration.getText(file)};`);
      }
    } else if ((ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) && statement.name) {
      add(statement.name, statement, statement.getText(file));
    }
  }
  const external = new Set(bindings);
  for (const name of external) if (!byName.has(name) || !/^[A-Za-z_$][\w$]*$/.test(name)) throw new Error(`DSHT_GAL_BINDING_UNKNOWN:${name}`);
  const selected = new Set(), usedBindings = new Set(), usedModules = new Set();
  function references(node) {
    if (ts.isShorthandPropertyAssignment(node)) select(checker.getShorthandAssignmentValueSymbol(node));
    if (ts.isIdentifier(node)) select(symbol(node));
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'require') {
      if (node.arguments.length !== 1 || !ts.isStringLiteral(node.arguments[0])) throw new Error('DSHT_GAL_DYNAMIC_REQUIRE');
      usedModules.add(node.arguments[0].text);
    }
    ts.forEachChild(node, references);
  }
  function select(key) {
    const entry = declarations.get(key);
    if (external.has(key?.name)) { usedBindings.add(key.name); return; }
    if (!entry || selected.has(entry)) return;
    if (entry.names.some(name => external.has(name))) throw new Error(`DSHT_GAL_PARTIAL_BINDING:${entry.names.join(',')}`);
    selected.add(entry);
    references(entry.node);
  }
  for (const root of roots) {
    if (!byName.has(root) || external.has(root)) throw new Error(`DSHT_GAL_ROOT_MISSING:${root}`);
    select(byName.get(root).symbol);
  }
  const sideEffects = [];
  if (selected.has(byName.get('BgmStage')?.entry)) {
    const originalSymbol = name => byName.get(name)?.symbol;
    const named = (node, name) => ts.isIdentifier(node) && node.text === name && symbol(node) === originalSymbol(name);
    const propertyName = node => ts.isIdentifier(node) || ts.isStringLiteral(node) ? node.text : null;
    const registrations = factory.body.statements.filter(statement => {
      if (!ts.isIfStatement(statement) || statement.elseStatement || !ts.isExpressionStatement(statement.thenStatement)) return false;
      const guard = statement.expression, call = statement.thenStatement.expression;
      if (!ts.isBinaryExpression(guard) || guard.operatorToken.kind !== ts.SyntaxKind.EqualsEqualsEqualsToken ||
          !ts.isTypeOfExpression(guard.left) || !named(guard.left.expression, 'stageEntries') ||
          !ts.isStringLiteral(guard.right) || guard.right.text !== 'object') return false;
      if (!ts.isCallExpression(call) || !ts.isPropertyAccessExpression(call.expression) ||
          !named(call.expression.expression, 'stageEntries') || call.expression.name.text !== 'register' ||
          call.arguments.length !== 1 || !ts.isObjectLiteralExpression(call.arguments[0])) return false;
      const properties = call.arguments[0].properties;
      const ids = properties.filter(property => ts.isPropertyAssignment(property) && propertyName(property.name) === 'id');
      const renders = properties.filter(property => ts.isPropertyAssignment(property) && propertyName(property.name) === 'render');
      if (ids.length !== 1 || !ts.isStringLiteral(ids[0].initializer) || ids[0].initializer.text !== 'bgm' || renders.length !== 1) return false;
      const render = renders[0].initializer, body = ts.isArrowFunction(render) ? render.body : null;
      return !!body && ts.isCallExpression(body) && ts.isPropertyAccessExpression(body.expression) &&
        named(body.expression.expression, 'React') && body.expression.name.text === 'createElement' &&
        body.arguments.length === 2 && named(body.arguments[0], 'BgmStage');
    });
    if (registrations.length !== 1) throw new Error('DSHT_GAL_BGM_REGISTRATION_CHANGED');
    // Keep only this original entry registration. The original expression does
    // not retain register's off handle; no new cleanup or other side effects.
    references(registrations[0]);
    sideEffects.push(registrations[0].getText(file));
  }
  const actualBindings = [...usedBindings].sort();
  const declarationsSource = order.filter(entry => selected.has(entry)).map(entry => entry.source).join('\n');
  // Node-only require branches remain original source. In the browser they are
  // unreachable; any unexpected request is an explicit error, never {}.
  const source = `// AGPL-3.0; fixed dsh-tavern c8f31d6/3.3.0 native Gal declarations.\n` +
    `export function createNativeGalRuntime({modules,bindings}) {\n` +
    `if (typeof window === 'undefined' || !window.document) throw new Error('DSHT_GAL_BROWSER_REQUIRED');\n` +
    `for (const key of ${JSON.stringify(actualBindings)}) if (!Object.hasOwn(bindings,key)) throw new Error('DSHT_GAL_HOST_BINDING:'+key);\n` +
    `const {${actualBindings.join(',')}}=bindings;\n` +
    `const require=name=>{if (!Object.hasOwn(modules,name)) throw new Error('DSHT_GAL_HOST_MODULE:'+name);return modules[name];};\n` +
    declarationsSource + (sideEffects.length ? `\n${sideEffects.join('\n')}` : '') + `\nreturn {${roots.join(',')}};\n}\n`;
  return { source, roots, bindings: actualBindings, modules: [...usedModules].sort(),
    declarations: order.filter(entry => selected.has(entry)).flatMap(entry => entry.names) };
}

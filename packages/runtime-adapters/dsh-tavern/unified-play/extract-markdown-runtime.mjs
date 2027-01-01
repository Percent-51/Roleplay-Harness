import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve, relative, isAbsolute } from 'node:path';

/** Read the fixed compiled Markdown declaration without running its app boot.
 * TypeScript's binder distinguishes minified locals from module dependencies;
 * spelling-based reference scanning is not sufficient for this built source.
 */
export async function extractOfficialMarkdown({ sourceRoot, dependencyAnchor }) {
  if (!dependencyAnchor) throw new Error('DSHT_MARKDOWN_DEPENDENCY_ANCHOR_REQUIRED');
  const require = createRequire(join(resolve(sourceRoot), 'tavern-plugin/package.json'));
  const installed = createRequire(dependencyAnchor), ts = require('typescript');
  const frontend = dirname(installed.resolve('@deepseek-ai/dsh-web-frontend/dist/index.html'));
  const metadata = JSON.parse(await readFile(join(frontend, '../package.json'), 'utf8'));
  if (metadata.version !== '0.2.1-rc.2') throw new Error(`DSHT_MARKDOWN_VERSION:${metadata.version}`);
  const html = await readFile(join(frontend, 'index.html'), 'utf8');
  const script = /<script\b[^>]*\bsrc="\.\/(assets\/[^"/]+\.js)"/.exec(html)?.[1];
  if (!script) throw new Error('DSHT_MARKDOWN_ENTRY_CHANGED');
  const filename = join(frontend, script), text = await readFile(filename, 'utf8');
  const options = { allowJs: true, noLib: true, noResolve: true, target: ts.ScriptTarget.Latest };
  const host = ts.createCompilerHost(options), originalGet = host.getSourceFile;
  host.getSourceFile = (path, ...args) => resolve(path) === resolve(filename)
    ? ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS) : originalGet(path, ...args);
  const program = ts.createProgram([filename], options, host), file = program.getSourceFile(filename), checker = program.getTypeChecker();
  const declarations = new Map(), ordered = [], imports = new Map(), effects = [];
  const symbol = node => checker.getSymbolAtLocation(node);
  for (const statement of file.statements) {
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (!ts.isIdentifier(declaration.name)) throw new Error('DSHT_MARKDOWN_TOP_LEVEL_PATTERN_CHANGED');
        const kind = statement.declarationList.flags & ts.NodeFlags.Const ? 'const' : statement.declarationList.flags & ts.NodeFlags.Let ? 'let' : 'var';
        const entry = { name: declaration.name.text, node: declaration, position: declaration.pos, text: `${kind} ${declaration.getText(file)};` };
        declarations.set(symbol(declaration.name), entry); ordered.push(entry);
      }
    } else if ((ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) && statement.name) {
      const entry = { name: statement.name.text, node: statement, position: statement.pos, text: statement.getText(file) };
      declarations.set(symbol(statement.name), entry); ordered.push(entry);
    } else if (ts.isImportDeclaration(statement)) {
      const clause = statement.importClause;
      if (clause?.name) imports.set(symbol(clause.name), statement);
      for (const binding of clause?.namedBindings?.elements ?? []) imports.set(symbol(binding.name), statement);
    } else if (ts.isExpressionStatement(statement)) effects.push(statement);
  }
  const roots = new Map(), domRoots = [];
  function visit(node) {
    if (ts.isPropertyAssignment(node) && node.name.getText(file) === 'MarkdownText' && ts.isIdentifier(node.initializer)) {
      roots.set(node.initializer.text, symbol(node.initializer));
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
  if (roots.size !== 1) throw new Error('DSHT_MARKDOWN_EXPORT_CHANGED');
  // Use the ReactDOM factory bundled alongside this very React instance. A
  // separately bundled react-dom could bind a different Hooks dispatcher.
  for (const entry of ordered) {
    if (!ts.isFunctionDeclaration(entry.node)) continue;
    const members = new Set();
    function member(node) {
      if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
          ts.isPropertyAccessExpression(node.left)) members.add(node.left.name.text);
      ts.forEachChild(node, member);
    }
    member(entry.node);
    if (members.has('createRoot') && members.has('flushSync') && members.has('unmountComponentAtNode')) domRoots.push(entry);
  }
  if (domRoots.length !== 1) throw new Error('DSHT_MARKDOWN_REACT_DOM_CHANGED');
  const [rootName, rootSymbol] = [...roots][0], selected = new Set(), usedImports = new Set();
  const component = declarations.get(rootSymbol)?.node.initializer;
  if (!component || !ts.isCallExpression(component) || !ts.isPropertyAccessExpression(component.expression) ||
      component.expression.name.text !== 'memo' || !ts.isIdentifier(component.expression.expression)) throw new Error('DSHT_MARKDOWN_REACT_CHANGED');
  const reactName = component.expression.expression.text;
  function select(key) {
    if (imports.has(key)) { usedImports.add(imports.get(key)); return; }
    const entry = declarations.get(key);
    if (!entry || selected.has(entry)) return;
    selected.add(entry);
    function references(node) {
      if (ts.isIdentifier(node)) select(symbol(node));
      ts.forEachChild(node, references);
    }
    references(entry.node);
  }
  function references(node) {
    if (ts.isIdentifier(node)) select(symbol(node));
    ts.forEachChild(node, references);
  }
  select(rootSymbol); select(symbol(domRoots[0].node.name));
  // Some published primitives initialize shared state outside declarations
  // (focus modality and syntax-highlighter warmup in this fixed release).
  // Retain only effects that actually reference selected module symbols, then
  // close their dependencies too. Never pull in the application boot block.
  const selectedEffects = new Set();
  let changed;
  do {
    changed = false;
    for (const effect of effects) {
      if (selectedEffects.has(effect)) continue;
      let related = false;
      function touches(node) {
        if (ts.isIdentifier(node) && selected.has(declarations.get(symbol(node)))) related = true;
        ts.forEachChild(node, touches);
      }
      touches(effect);
      if (related) { selectedEffects.add(effect); references(effect); changed = true; }
    }
  } while (changed);
  if (!selected.size) throw new Error('DSHT_MARKDOWN_DECLARATION_MISSING');
  const source = [...usedImports].map(statement => statement.getText(file)).join('\n') + '\n' +
    [...ordered.filter(entry => selected.has(entry)), ...[...selectedEffects].map(node => ({ position: node.pos, text: node.getText(file) }))]
      .sort((a, b) => a.position - b.position).map(entry => entry.text).join('\n') +
    `\nexport { ${rootName} as MarkdownText };\nexport function createMarkdownRoot(container) {
      const dom = ${domRoots[0].name}(), root = dom.createRoot(container);
      return { update(props) { dom.flushSync(() => root.render(${reactName}.createElement(${rootName}, props))); },
        dispose() { dom.flushSync(() => root.unmount()); } };
    }\n`;
  return { source, frontend, entry: script, version: metadata.version, license: metadata.license,
    declarations: ordered.filter(entry => selected.has(entry)).map(entry => entry.name),
    effects: [...selectedEffects].map(node => node.getText(file)),
    imports: [...usedImports].map(statement => statement.moduleSpecifier.text), typescript: ts.version };
}

/** Collect the published dependency graph under a work-only asset namespace.
 * Relative paths stay intact for Vite's language preload map and KaTeX fonts.
 */
export async function collectOfficialMarkdownAssets(options) {
  const extracted = await extractOfficialMarkdown(options);
  const require = createRequire(join(resolve(options.sourceRoot), 'tavern-plugin/package.json'));
  const { parse } = require('acorn'), assets = new Map(), directory = join(extracted.frontend, 'assets');
  const entryName = 'official-markdown-runtime.mjs';
  function safe(name) {
    const path = resolve(directory, name), child = relative(directory, path);
    if (!child || child.startsWith('..') || isAbsolute(child)) throw new Error(`DSHT_MARKDOWN_ASSET_PATH:${name}`);
    if (path === resolve(extracted.frontend, extracted.entry)) throw new Error('DSHT_MARKDOWN_APP_ENTRY_DEPENDENCY');
    return child.replaceAll('\\', '/');
  }
  async function collect(name, supplied) {
    name = safe(name);
    if (assets.has(name)) return;
    const bytes = supplied ?? await readFile(join(directory, name));
    assets.set(name, bytes);
    const text = bytes.toString(), deps = new Set();
    if (/\.(?:m?js)$/.test(name)) {
      const tree = parse(text, { ecmaVersion: 'latest', sourceType: 'module' });
      function visit(node) {
        if (!node || typeof node !== 'object') return;
        // Published preload maps contain relative JS/CSS paths as literals;
        // static/dynamic import specifiers are included by the same rule.
        if (node.type === 'Literal' && typeof node.value === 'string' && /^\.\.?\//.test(node.value) && /\.(?:m?js|css)$/.test(node.value)) deps.add(node.value);
        for (const value of Object.values(node)) if (Array.isArray(value)) value.forEach(visit); else if (value && typeof value === 'object') visit(value);
      }
      visit(tree);
    } else if (name.endsWith('.css')) {
      for (const match of text.matchAll(/url\(\s*["']?([^\s"')]+)["']?\s*\)/g)) if (!/^(?:data:|https?:|\/|#)/.test(match[1])) deps.add(match[1]);
    }
    for (const dep of deps) await collect(join(dirname(name), dep));
  }
  await collect(entryName, Buffer.from(extracted.source));
  const html = await readFile(join(extracted.frontend, 'index.html'), 'utf8');
  const styles = [...html.matchAll(/<link\b[^>]*\brel="stylesheet"[^>]*\bhref="\.\/assets\/([^"/]+\.css)"/g)].map(match => match[1]);
  if (styles.length !== 2) throw new Error('DSHT_MARKDOWN_STYLES_CHANGED');
  for (const name of styles) await collect(name);
  assets.set('LICENSE', await readFile(join(extracted.frontend, '../LICENSE')));
  return { ...extracted, assets, styles, entryName };
}

// This plan is private to the compiler/host; never copy URLs into play snapshots.
const plans = new WeakMap();
export const stageModulePlan = app => plans.get(app);

// Evaluate no code. Only direct calls in the same top-level scope can use these
// bindings. A nested function or block can shadow even a top-level const.
function pinnedSpecifiers(program) {
  const bindings = new Map(), uses = new WeakMap();
  function fixed(node) {
    if (node?.type === 'Literal' && typeof node.value === 'string') return node.value;
    if (node?.type === 'Identifier') return bindings.get(node.name);
    if (node?.type !== 'TemplateLiteral' || node.expressions.length !== 1) return;
    const [left, right] = node.quasis.map(q => q.value.cooked);
    const variable = node.expressions[0];
    if (variable.type !== 'Identifier' || (right && !right.startsWith('/'))) return;
    const part = bindings.get(variable.name);
    if (!part) return;
    if (!left && part.startsWith('https://') && URL.canParse(part)) return part + right;
    if (left.startsWith('https://') && (left.endsWith('@') || left.endsWith('/')) &&
        /^v?[0-9]{1,9}[.][0-9]{1,9}[.][0-9]{1,9}$/.test(part) && URL.canParse(left) && left.indexOf('/', 8) !== -1) {
      return left + part + right;
    }
  }
  function use(expr) {
    const node = expr?.type === 'AwaitExpression' ? expr.argument : expr;
    const spec = node?.type === 'ImportExpression' ? node.source :
      node?.type === 'CallExpression' && node.callee.name === 'fetch' && node.arguments.length === 1 ? node.arguments[0] : null;
    if (!spec) return;
    const text = fixed(spec);
    if (text) uses.set(spec, text);
  }
  for (const stmt of program.body) {
    if (stmt.type === 'ExpressionStatement') use(stmt.expression);
    if (stmt.type !== 'VariableDeclaration') continue;
    for (const { id, init } of stmt.declarations) {
      use(init);
      if (stmt.kind !== 'const' || id.type !== 'Identifier') continue;
      const text = fixed(init);
      if (text && text.length <= 2048) bindings.set(id.name, text);
    }
  }
  return uses;
}

// The authority must end before interpolation. Never interpret the suffix as a host.
export function resourceBase(node) {
  const value = node.type === 'TemplateLiteral' ? node.quasis[0].value.cooked : node.value;
  if (typeof value !== 'string' || value.length > 2048 || !/^https:\/\/[^/?#\\]+\//.test(value) ||
      !/[\/@]$/.test(value) || /[\s?#\\{}$<>]/.test(value) || !URL.canParse(value)) return;
  const url = new URL(value);
  if (!url.port && !url.username && !url.password && url.hostname.includes('.') && !/\.\d+$/.test(url.hostname)) return url.href;
}

export function rememberStageModule(app, program) {
  const pinned = pinnedSpecifiers(program), bases = new Set();
  const entries = [], stack = [[program, true]];
  let module = false, denied = false, limited = false;
  function declare(kind, literal, required = false) {
    const specifier = literal?.type === 'Literal' ? literal.value :
      literal?.type === 'TemplateLiteral' && !literal.expressions.length ? literal.quasis[0].value.cooked : pinned.get(literal);
    if (typeof specifier !== 'string' || specifier.length > 2048 || !URL.canParse(specifier)) {
      if (required) denied = true;
      return;
    }
    const url = new URL(specifier);
    if (!specifier.startsWith('https://') || url.username || url.password || url.port || url.hash || url.search ||
        /[{}<>\s]/.test(specifier)) {
      if (required) denied = true;
      return;
    }
    if (entries.some(e => e.url === url.href && e.kind === kind)) return;
    if (entries.length >= 16) { limited = true; return; }
    entries.push({ url: url.href, kind });
  }
  while (stack.length) {
    const [node, top] = stack.pop();
    const base = resourceBase(node);
    if (base && bases.size < 32) bases.add(base);
    const declaration = ['ImportDeclaration', 'ExportNamedDeclaration', 'ExportDefaultDeclaration', 'ExportAllDeclaration'].includes(node.type);
    if (declaration || node.type === 'MetaProperty' && node.meta.name === 'import' ||
        top && (node.type === 'AwaitExpression' || node.type === 'ForOfStatement' && node.await)) module = true;
    if ((declaration || node.type === 'ImportExpression') && node.source) declare('module', node.source, declaration);
    if (node.type === 'CallExpression' && (node.callee.name === 'fetch' ||
        ['window', 'globalThis'].includes(node.callee.object?.name) && node.callee.property?.name === 'fetch')) declare('fetch', node.arguments[0]);
    const outer = top && !['FunctionExpression', 'FunctionDeclaration', 'ArrowFunctionExpression'].includes(node.type);
    for (const child of Object.values(node)) if (child && typeof child === 'object') stack.push([child, outer]);
  }
  plans.set(app, { module, entries, denied, limited, bases: [...bases] });
  return app;
}

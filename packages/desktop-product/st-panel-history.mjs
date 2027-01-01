import { authorAssetSpans } from '../compatibility/html-author-panels.mjs';
import { decodeHTMLAttribute } from '../compatibility/st-compat/vendor/entities.mjs';
import { parse } from '../compatibility/st-compat/vendor/acorn.mjs';

// The same wrapper can surround every reply. Parse its program once per
// immutable rule, not once per floor, and never scan the captured story as code.
const declarations = new WeakMap();
function* syntax(source) {
  const stack = [parse(source, { ecmaVersion: 'latest', sourceType: 'script' })];
  while (stack.length) {
    const node = stack.pop();
    yield node;
    for (const field of Object.values(node)) for (const item of Array.isArray(field) ? field : [field])
      if (item && typeof item.type === 'string') stack.push(item);
  }
}
const member = (node, name) => node?.type === 'MemberExpression' && !node.computed && !node.optional && node.property.name === name;

function opensStaticPage(text) {
  let found = false;
  for (const node of syntax(text)) {
    if (node.type !== 'AssignmentExpression' || !member(node.left, 'srcdoc')) continue;
    const value = node.right;
    const read = value.type === 'LogicalExpression' && value.operator === '||' && value.right.value === '' ? value.left : value;
    if (found || node.operator !== '=' || read.type !== 'CallExpression' || !member(read.callee, 'getAttribute') ||
        read.arguments.length !== 1 || read.arguments[0].value !== 'data-boot') return false;
    found = true;
  }
  return found;
}

// Locate real window accesses, not matching words in comments, strings or the
// encoded template. Only these expressions are redirected in the isolated copy.
function frameProgram(doc) {
  const script = /^\s*<script\s*>([\s\S]+)<\/script\s*>\s*$/id.exec(doc);
  if (!script || /<\/script\b/i.test(script[1])) return;
  const offset = script.indices[1][0];
  const declarations = new Map(), reads = [], templates = [], renderers = [], builders = [];
  for (const node of syntax(script[1])) {
    if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier') {
      const { name } = node.id;
      declarations.set(name, declarations.has(name) ? null : node.init);
    }
    if (member(node, 'parent') || member(node, 'frameElement')) reads.push(node);
    if (node.type !== 'CallExpression') continue;
    if (member(node.callee, 'renderUiTemplateString')) renderers.push(node.callee.object);
    if (member(node.callee, 'buildExecutableHtmlDocument')) builders.push(node.callee.object);
    if (node.callee.name === 'atob' && node.arguments.length === 1) templates.push(node.arguments[0]);
  }
  const refs = reads.filter(({ object }) => object.type === 'Identifier' &&
    (object.name === 'window' || declarations.get(object.name)?.name === 'window'));
  if (!refs.some(node => member(node, 'frameElement')) || templates.length !== 1 ||
      renderers.length !== 1 || builders.length !== 1 || renderers[0].type !== 'Identifier' ||
      renderers[0].name !== builders[0].name) return;
  // Both calls must use the same tool object read from the local parent alias.
  // Redirect only that read, without publishing any platform-specific globals.
  const tools = declarations.get(renderers[0].name);
  if (tools?.type !== 'MemberExpression' || tools.computed || tools.optional || tools.object.type !== 'Identifier') return;
  const parent = declarations.get(tools.object.name);
  if (!member(parent, 'parent') || !refs.includes(parent)) return;
  const literal = templates[0], encoded = literal.value;
  if (typeof encoded !== 'string' || !encoded || script[1].slice(literal.start + 1, literal.end - 1) !== encoded) return;
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes.toString('base64') !== encoded || !Buffer.from(bytes.toString('utf8')).equals(bytes)) return;
  return { template: [offset + literal.start + 1, offset + literal.end - 1],
    reads: [...refs.map(node => [offset + node.start, offset + node.end, node.property.name]),
      [offset + tools.start, offset + tools.end, 'tools']] };
}

function declaration(source) {
  const slots = [...source.matchAll(/\$(?:[0-9&$'\x60]|<[^>]+>)/g)];
  if (slots.length !== 1 || slots[0][0] !== '$&') return;
  const gap = slots[0].index;
  let boot, launcher;
  const controls = [];
  for (const { start, end } of authorAssetSpans(source)) {
    if (start <= gap && gap < end) return;
    const tag = source.slice(start, end), open = /^<[a-z][\w:-]*/i.exec(tag);
    if (!open || !tag.includes('data-boot') || /^<(?:style|script|title|textarea)\b/i.test(tag)) continue;
    const attrs = /\s+([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>\x60=]+)))?/gyd;
    let at = open[0].length;
    while (at < tag.length) {
      attrs.lastIndex = at;
      const match = attrs.exec(tag);
      if (!match) break;
      at = attrs.lastIndex;
      const name = match[1].toLowerCase(), span = match.indices[2] ?? match.indices[3];
      if (!span || !['data-boot', 'onclick'].includes(name)) continue;
      const text = tag.slice(...span), range = span.map(i => start + i);
      if (name === 'data-boot') {
        if (boot) return;
        boot = range;
      } else if (text.includes('data-boot')) {
        if (launcher && launcher !== text) return;
        launcher = text;
        controls.push(range);
      }
    }
    if (!/^\s*\/?>$/.test(tag.slice(at))) return;
  }
  if (!boot || !launcher || !opensStaticPage(decodeHTMLAttribute(launcher))) return;
  const program = frameProgram(decodeHTMLAttribute(source.slice(...boot).replace(/\r\n?/g, '\n')));
  if (program) return { gap, boot, controls, program };
}

export function fixedHistoryPage(rule, html) {
  const source = rule.replaceString;
  if (typeof source !== 'string' || !source.includes('data-boot')) return;
  if (!declarations.has(rule)) {
    let result;
    try { result = declaration(source); }
    catch (error) { if (!(error instanceof SyntaxError)) throw error; }
    declarations.set(rule, result);
  }
  const plan = declarations.get(rule);
  if (!plan || html.length < source.length - 2 || !html.startsWith(source.slice(0, plan.gap)) ||
      !html.endsWith(source.slice(plan.gap + 2))) return;
  const place = span => span[0] < plan.gap ? span : span.map(i => i + html.length - source.length);
  return { id: rule.id, boot: place(plan.boot), controls: plan.controls.map(place), ...plan.program };
}

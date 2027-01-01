import { authorAssetSpans } from '../../html-author-panels.mjs';
import { parse } from '../vendor/acorn.mjs';
import { decodeHTMLAttribute } from '../vendor/entities.mjs';

const syntax = { ecmaVersion: 'latest', sourceType: 'script' };
const id = (node, name) => node?.type === 'Identifier' && node.name === name;
const prop = (node, name) => node?.type === 'MemberExpression' && !node.computed && !node.optional && id(node.property, name);
const call = (node, count) => node?.type === 'CallExpression' && !node.optional && node.arguments.length === count;
const literal = node => node?.type === 'Literal' && typeof node.value === 'string';
const unique = rows => rows.length === 1 ? rows[0] : undefined;

function* nodes(root) {
  const stack = [root];
  while (stack.length) {
    const node = stack.pop(); yield node;
    for (const field of Object.values(node)) for (const child of Array.isArray(field) ? field : [field])
      if (child && typeof child.type === 'string') stack.push(child);
  }
}

// Compare the handler itself, never values in adjacent data attributes or body text.
function action(html) {
  let found;
  for (const { start, end } of authorAssetSpans(html)) {
    const tag = html.slice(start, end), open = /^<([a-z][\w:-]*)\b/i.exec(tag);
    if (!open || !/\sonclick\s*=/i.test(tag) || !tag.includes('atob') || !tag.includes('srcdoc')) continue;
    const attrs = /\s+([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>\x60=]+)))?/gy;
    let at = open[0].length;
    for (;;) {
      attrs.lastIndex = at;
      const item = attrs.exec(tag);
      if (!item) break;
      at = attrs.lastIndex;
      if (item[1].toLowerCase() !== 'onclick') continue;
      if (found || !item[2] && !item[3]) return;
      found = { tag: open[1].toLowerCase(), source: decodeHTMLAttribute(item[2] ?? item[3]) };
    }
    if (tag.slice(at).trim() !== '>') return;
  }
  return found;
}

function decodedArgument(expr) {
  if (!call(expr, 1) || !prop(expr.callee, 'decode')) return;
  const reader = expr.callee.object, bytes = expr.arguments[0];
  if (reader.type !== 'NewExpression' || !id(reader.callee, 'TextDecoder') || reader.arguments.length ||
      !call(bytes, 2) || !prop(bytes.callee, 'from') || !id(bytes.callee.object, 'Uint8Array')) return;
  const [decode, map] = bytes.arguments, input = decode.arguments?.[0];
  if (!call(decode, 1) || !id(decode.callee, 'atob') || !literal(input) || input.raw.slice(1, -1) !== input.value ||
      !['ArrowFunctionExpression', 'FunctionExpression'].includes(map.type) || map.async || map.generator ||
      map.params.length !== 1 || map.params[0].type !== 'Identifier') return;
  const statement = map.body.type === 'BlockStatement' && unique(map.body.body);
  const value = statement?.type === 'ReturnStatement' ? statement.argument : map.body;
  if (call(value, 1) && prop(value.callee, 'charCodeAt') && id(value.callee.object, map.params[0].name) &&
      value.arguments[0].value === 0) return input.value;
}

function configExpression(node) {
  // Only literal angle-bracket escaping can follow serialization. The result
  // is also checked independently against the canonical JSON on attachment.
  const escaped = new Set();
  while (call(node, 2) && prop(node.callee, 'replace')) {
    const [regex, text] = node.arguments, ch = regex.regex?.pattern;
    if (regex.regex?.flags !== 'g' || !['<', '>'].includes(ch) || escaped.has(ch)) return false;
    escaped.add(ch);
    const code = ch === '<' ? 'u003c' : 'u003e';
    if (text.value !== '\\' + code && !(text.type === 'BinaryExpression' && text.operator === '+' && text.right.value === code &&
        call(text.left, 1) && prop(text.left.callee, 'fromCharCode') && id(text.left.callee.object, 'String') &&
        text.left.arguments[0].value === 92)) return false;
    node = node.callee.object;
  }
  return call(node, 1) && prop(node.callee, 'stringify') && id(node.callee.object, 'JSON');
}

// Follow the fixed decoder output to a fresh frame. Some launchers check
// the source for emptiness before filling its single JSON slot.
function declaration(handler) {
  const program = parse(handler, syntax);
  const entry = unique(program.body.map(s => s.expression).filter(node => call(node, 1) &&
    node.callee.type === 'FunctionExpression' && node.arguments[0].type === 'ThisExpression'));
  if (!entry) return;
  const body = entry.callee.body.body, tree = [...nodes(entry.callee.body)];
  const decoder = unique(tree.filter(n => call(n, 1) && id(n.callee, 'atob')));
  const assignment = unique(tree.filter(n => n.type === 'AssignmentExpression' && prop(n.left, 'srcdoc')));
  if (!decoder || assignment?.operator !== '=' || assignment.left.object.type !== 'Identifier') return;
  const creator = unique(body.filter(s => s.type === 'FunctionDeclaration' && s.start < assignment.start && s.end > assignment.end));
  if (!creator || creator.params.length !== 1 || creator.params[0].type !== 'Identifier') return;
  const use = unique(body.map(s => s.expression).filter(n => call(n, 1) && id(n.callee, creator.id.name)));
  if (!use || tree.filter(n => id(n, creator.id.name)).length !== 2) return;
  const encoded = decodedArgument(use.arguments[0]);
  if (!encoded) return;
  const frame = assignment.left.object.name, parameter = creator.params[0].name;
  const inner = [...nodes(creator.body)];
  const create = unique(inner.filter(n => n.type === 'VariableDeclarator' && id(n.id, frame)))?.init;
  if (!call(create, 1) || !prop(create.callee, 'createElement') || create.arguments[0].value !== 'iframe' ||
      create.end > assignment.start || !creator.body.body.some(s => s.expression === assignment)) return;
  const expr = assignment.right;
  if (!call(expr, 2) || !prop(expr.callee, 'replace') || !id(expr.callee.object, parameter)) return;
  const reads = new Set([expr.callee.object]);
  for (const { test } of creator.body.body) if (test?.type === 'UnaryExpression' && test.operator === '!') reads.add(test.argument);
  if (inner.some(n => id(n, parameter) && !reads.has(n))) return;
  const [marker, value] = expr.arguments;
  if (!literal(marker) || !/^\/\*[^*]+\*\/null$/.test(marker.value)) return;
  if (!configExpression(value)) return;
  const holder = unique(creator.body.body.map(s => s.expression).filter(n => n?.type === 'AssignmentExpression' &&
    n.operator === '=' && id(n.right, frame) && n.left.type === 'MemberExpression' && !n.left.computed));
  if (!holder || holder.left.object.type !== 'Identifier') return;
  return { encoded, marker: marker.value, body, tree, holder: holder.left };
}

function registeredExit({ body, tree, holder }, name) {
  const aliases = new Set(['window']);
  for (const statement of body) if (statement.type === 'VariableDeclaration') {
    for (const { id: key, init } of statement.declarations) if (key.type === 'Identifier' && id(init, 'window')) aliases.add(key.name);
  }
  if (!aliases.has(holder.object.name)) return false;
  const binding = unique(tree.filter(n => n.type === 'AssignmentExpression' && prop(n.left, name) &&
    aliases.has(n.left.object.name)));
  if (binding?.operator !== '=' || !body.some(s => s.expression === binding)) return false;
  const fn = binding.right;
  if (!['ArrowFunctionExpression', 'FunctionExpression'].includes(fn.type) || fn.params.length || fn.async || fn.generator) return false;
  const local = [...nodes(fn.body)];
  const removal = unique(local.filter(n => call(n, 0) && prop(n.callee, 'remove')));
  if (!removal) return false;
  let target = removal.callee.object;
  if (target.type === 'Identifier') {
    const variable = unique(local.filter(n => n.type === 'VariableDeclarator' && id(n.id, target.name)));
    if (!variable || variable.start >= removal.start) return false;
    target = variable.init;
  }
  return prop(target, holder.property.name) && aliases.has(target.object.name);
}

function childPlan(plan) {
  const { encoded, marker } = plan;
  const binary = atob(encoded);
  if (btoa(binary) !== encoded) return;
  const html = new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(binary, c => c.charCodeAt(0)));
  const at = html.indexOf(marker);
  if (!/^\s*<!doctype\s+html\s*>/i.test(html) || at === -1 || at !== html.lastIndexOf(marker)) return;
  let slot, draft, close, closeName;
  for (const { start, end } of authorAssetSpans(html)) {
    const raw = html.slice(start, end);
    if (!/^<script\b/i.test(raw)) continue;
    const script = /^(<script\s*>)([\s\S]*)<\/script\s*>$/i.exec(raw);
    if (!script) return;
    const offset = start + script[1].length;
    const ast = parse(script[2], syntax);
    for (const node of nodes(ast)) {
      if (node.type === 'VariableDeclarator' && node.init?.type === 'Literal' && node.init.value === null &&
          offset + node.init.end === at + marker.length && offset + node.id.end < at) slot = [at, at + marker.length];
      if (node.type !== 'CallExpression' || !prop(node.callee?.object, 'parent') || !id(node.callee.object.object, 'window')) continue;
      const callee = node.callee, range = [offset + callee.start, offset + callee.end];
      if (prop(callee, 'triggerSlash') && call(node, 1) && node.arguments[0].type === 'Identifier' && !draft) draft = range;
      else if (!callee.computed && !callee.optional && call(node, 0) && !close && registeredExit(plan, callee.property.name)) {
        close = range; closeName = callee.property.name;
      } else return;
    }
  }
  if (slot && draft && close) return { encoded, slot, draft, close, closeName };
}

/** The caller owns the rule / message / revision check. Never evaluate author code here. */
export function fixedChildDocument(replaceString, panelHtml) {
  if (typeof replaceString !== 'string' || typeof panelHtml !== 'string' || !replaceString.includes('srcdoc') ||
      !replaceString.includes('atob')) return;
  try {
    const original = action(replaceString), projected = action(panelHtml);
    if (!original || original.tag !== projected?.tag || original.source !== projected.source) return;
    const plan = declaration(original.source);
    if (plan) return childPlan(plan);
  } catch { return; } // Unparseable source is not a fixed declaration.
}

/** Self-contained for the isolated loader. Only the host-proven slot is variable. */
export function matchFixedChild(template, actual, slot) {
  if (typeof template !== 'string' || typeof actual !== 'string' || !Array.isArray(slot) || slot.length !== 2) return;
  const [start, end] = slot;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end > template.length || start >= end ||
      !/^\/\*[^*]+\*\/null$/.test(template.slice(start, end))) return;
  const stop = actual.length - (template.length - end);
  if (stop <= start || !actual.startsWith(template.slice(0, start)) || !actual.endsWith(template.slice(end))) return;
  const text = actual.slice(start, stop);
  if (!text.startsWith('{') || !text.endsWith('}')) return;
  try {
    const value = JSON.parse(text, (key, entry) => {
      if (key === '__proto__') throw new TypeError(); // Not a plain data key in a JS object initializer.
      return entry;
    });
    const serialized = JSON.stringify(value).replaceAll('<', '\\u003c').replaceAll('>', '\\u003e');
    if (serialized === text) return text;
  } catch { return; }
}

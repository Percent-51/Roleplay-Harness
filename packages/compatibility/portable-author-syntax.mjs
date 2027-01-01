import { authorAssetSpans } from './html-author-panels.mjs';
import { decodeHTMLAttribute } from './st-compat/vendor/entities.mjs';
import { parse, tokenizer, tokTypes } from './st-compat/vendor/acorn.mjs';
import { parsePanelSlash } from './st-compat/panel-slash-commands.mjs';

// Use the product's own tag boundaries: quoted attributes, raw text, and
// comments are not independent script tags. Decoded text has different offsets.
function* inlineScriptSources(html) {
  for (const { start, end } of authorAssetSpans(html)) {
    const tag = html.slice(start, end);
    const open = /^<([a-z][\w:-]*)/i.exec(tag);
    if (!open || !/^<script[\s>]|\son[a-z]+\s*=/i.test(tag)) continue;
    const attr = /\s+([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>]+)))?/dgy;
    let at = open[0].length;
    const attrs = new Map();
    while (at < tag.length) {
      attr.lastIndex = at;
      const hit = attr.exec(tag);
      if (!hit) break;
      const name = hit[1].toLowerCase();
      if (attrs.has(name)) break;
      attrs.set(name, hit);
      at = attr.lastIndex;
    }
    const close = /^\s*\/?>/.exec(tag.slice(at));
    if (!close) continue;
    for (const [name, hit] of attrs) {
      if (!/^on[a-z]+$/.test(name)) continue;
      const source = hit[2] ?? hit[3];
      if (source && source === decodeHTMLAttribute(source))
        yield { source, offset: start + (hit.indices[2] ?? hit.indices[3])[0], handler: true };
    }
    if (open[1].toLowerCase() !== 'script' || attrs.has('src')) continue;
    const type = attrs.get('type')?.slice(2).find(v => v !== undefined);
    if (type && !/^(?:module|(?:text|application)\/(?:java|ecma)script)$/i.test(type)) continue;
    const closing = /<\/script\s*>$/i.exec(tag);
    const body = at + close[0].length;
    if (closing && closing.index >= body) yield { source: tag.slice(body, closing.index), offset: start + body };
  }
}

// A single key segment appended to a dynamic prefix is not an absolute path.
// Match the actual binary operation, not a nearby '+' in a comment or unary +.
function appendedSegment(node) {
  const { left, right } = node;
  if (node.type !== 'BinaryExpression' || node.operator !== '+' || right.type !== 'Literal' || typeof right.value !== 'string') return false;
  const tail = left.type === 'BinaryExpression' && left.operator === '+' ? left.right : left;
  if (tail.type === 'Literal' && tail.value === '<') return /^\/script>$/i.test(right.value);
  return (tail.type === 'Identifier' || tail.type === 'MemberExpression') && /^\/[a-z_][a-z0-9_]*\/?$/i.test(right.value);
}

function callSuffix(node) {
  const { callee, arguments: args } = node;
  if (args.length !== 1) return;
  const member = callee.type === 'MemberExpression' && !callee.computed ? callee.property.name : null;
  const direct = callee.type === 'Identifier' && callee.name === 'triggerSlash' ||
    member === 'triggerSlash' && callee.object.type === 'Identifier' && callee.object.name === 'window';
  let arg = args[0];
  if (direct) while (arg.type === 'BinaryExpression' && arg.operator === '+') arg = arg.left;
  if (arg.type !== 'Literal' || typeof arg.value !== 'string') return;
  if (member === 'endsWith' && /^\/[a-z0-9_-]+(?:\.[a-z0-9_-]+)+$/i.test(arg.value)) return arg;
  if (!(direct || member === 'push') || !/^\/[a-z]+\s/i.test(arg.value)) return;
  // Author buttons often append player text to the /send prefix; the command
  // itself is not an absolute path. No grant or action follows from parsing it.
  if (direct && arg !== args[0] && /^\/send\s+$/i.test(arg.value)) return arg;
  try { parsePanelSlash(arg.value); return arg; } catch { return; }
}

// A named inventory and its alias table must corroborate each other in the same
// script. Only the unquoted *property key* qualifies; values are still scanned.
function catalogKeys(objects, offset, result, sensitiveKey) {
  const labels = [], aliases = [];
  for (const props of objects) {
    const rows = new Map(props.map(row => [row.key?.name ?? row.key?.value, row.value]));
    if (rows.size !== props.length || rows.size < 2 || props.some(row => row.type !== 'Property' || row.computed || row.kind !== 'init')) continue;
    const key = props.find(row => row.key.name === 'token').key;
    const named = new Map(), terms = new Map();
    for (const [id, value] of rows) {
      if (value.type === 'ArrayExpression' && value.elements.every(item => typeof item?.value === 'string')) {
        terms.set(id, value.elements.map(item => item.value));
      } else if (value.type === 'ObjectExpression' && value.properties.every(item => item.type === 'Property' &&
          !item.computed && item.value.type === 'Literal' && !sensitiveKey(String(item.key.name ?? item.key.value)))) {
        const name = value.properties.find(item => (item.key.name ?? item.key.value) === 'name')?.value.value;
        if (typeof name === 'string' && name) named.set(id, name);
      }
    }
    if (terms.size === rows.size) aliases.push({ key, terms });
    if (named.size === rows.size) labels.push({ key, named });
  }
  for (const { key, named } of labels) for (const { key: other, terms } of aliases) {
    if (terms.size === named.size && [...named].every(([id, name]) => terms.get(id)?.includes(name))) {
      result.add(offset + key.start);
      result.add(offset + other.start);
    }
  }
}

// In a map over static web resources, changing a single URL component is
// not a reference to a local file. Require the actual receiver and a source
// component present in every address, not a variable named “url”.
function mappedResource(node, block, comments, slashes, offset) {
  const { callee, arguments: [callback] } = node;
  if (callee.type !== 'MemberExpression' || callee.computed || callee.property.name !== 'map' ||
      callee.object.type !== 'Identifier' || node.arguments.length !== 1 ||
      !['ArrowFunctionExpression', 'FunctionExpression'].includes(callback?.type) || callback.params[0]?.type !== 'Identifier') return;
  const first = callback.body.type === 'BlockStatement' ? callback.body.body[0] : callback.body;
  const call = first?.type === 'VariableDeclaration' ? first.declarations[0].init : first?.type === 'ReturnStatement' ? first.argument : first;
  if (call?.type !== 'CallExpression' || call.callee.type !== 'MemberExpression' || call.callee.computed ||
      call.callee.property.name !== 'replace' || call.callee.object.type !== 'Identifier' ||
      call.callee.object.name !== callback.params[0].name || call.arguments.length !== 2 ||
      !call.arguments.every(arg => arg.type === 'Literal' && /^\/[a-z0-9_-]+\/$/i.test(arg.value) && arg.raw.slice(1, -1) === arg.value)) return;
  const [from, to] = call.arguments;
  const declaration = block?.body.find(row => row.end < node.start && row.kind === 'const' && row.declarations?.length === 1 &&
    row.declarations[0].id.name === callee.object.name);
  const list = declaration?.declarations[0].init;
  if (list?.type !== 'ArrayExpression' || !list.elements.length || !list.elements.every(item => {
    if (item?.type !== 'Literal' || typeof item.value !== 'string') return false;
    const url = URL.parse(item.value);
    return url && ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password && url.pathname.includes(from.value);
  })) return;
  for (const arg of call.arguments) slashes.add(offset + arg.start + 1);
  // A comment immediately introducing that list may repeat this exact pair.
  // No other comment, value or path in the script is exempted.
  const comment = comments.get(declaration.start);
  if (!comment) return;
  const parts = [...comment.value.matchAll(/\/[^\s]+/g)];
  if (parts.length === 2 && parts[0][0] === from.value && parts[1][0] === to.value)
    for (const part of parts) slashes.add(offset + comment.start + 2 + part.index);
}

// In a RegExp pattern, JS source contains two backslashes for one escape.
// Follow only the pattern's direct string concatenation, not flags or values
// passed to a helper. Never evaluate the pattern or any author expression.
function patternEscapes(node, slashes, offset) {
  if (node.callee.type !== 'Identifier' || node.callee.name !== 'RegExp' || !node.arguments.length) return;
  const stack = [node.arguments[0]];
  while (stack.length) {
    const part = stack.pop();
    if (part.type === 'BinaryExpression' && part.operator === '+') stack.push(part.left, part.right);
    if (part.type !== 'Literal' || typeof part.value !== 'string') continue;
    for (const hit of part.raw.matchAll(/(?<!\\)\\\\[nrtvfsSwWdDbB](?=[|$)*+?\]}])/g))
      slashes.add(offset + part.start + hit.index);
  }
}

function inspect({ source, offset, handler }, syntax, sensitiveKey) {
  const { slashes, keys } = syntax;
  let tree;
  const comments = [];
  try {
    tree = parse(source, { ecmaVersion: 'latest', allowReturnOutsideFunction: true, allowAwaitOutsideFunction: true,
      allowImportExportEverywhere: true, onComment: comments });
  } catch (error) {
    if (!(error instanceof SyntaxError || error instanceof RangeError)) throw error;
    // Preserve the original regexp-token policy for incomplete script fragments.
    if (handler) return;
    const found = [];
    try {
      for (const token of tokenizer(source, { ecmaVersion: 'latest' }))
        if (token.type === tokTypes.regexp) found.push(token.start, token.end - token.value.flags.length - 1);
    } catch (invalid) { if (invalid instanceof SyntaxError) return; throw invalid; }
    for (const position of found) slashes.add(offset + position);
    return;
  }
  const before = new Map();
  for (const row of comments) {
    let end = row.end;
    while (end < source.length && /\s/.test(source[end])) end++;
    before.set(end, row);
  }
  const stack = [{ node: tree }], objects = [];
  while (stack.length) {
    const { node, parentBlock } = stack.pop();
    const block = node.type === 'Program' || node.type === 'BlockStatement' ? node :
      node.type === 'ArrowFunctionExpression' ? undefined : parentBlock;
    if (!handler && (node.type === 'NewExpression' || node.type === 'CallExpression')) patternEscapes(node, slashes, offset);
    if (node.type === 'CallExpression') {
      const arg = callSuffix(node);
      if (arg) slashes.add(offset + arg.start + 1);
      else if (!handler) mappedResource(node, block, before, slashes, offset);
    } else if (!handler) {
      if (node.type === 'Literal' && node.regex) {
        slashes.add(offset + node.start);
        slashes.add(offset + node.end - node.regex.flags.length - 1);
      } else if (appendedSegment(node)) slashes.add(offset + node.right.start + 1);
      else if (node.type === 'ObjectExpression' && node.properties.some(row => row.key?.name === 'token')) objects.push(node.properties);
    }
    for (const child of Object.values(node)) {
      if (Array.isArray(child)) { for (const entry of child) if (entry?.type) stack.push({ node: entry, parentBlock: block }); }
      else if (child?.type) stack.push({ node: child, parentBlock: block });
    }
  }
  if (objects.length > 1) catalogKeys(objects, offset, keys, sensitiveKey);
  return true;
}

export function inspectAuthorSyntax(value, html, sensitiveKey) {
  const syntax = { slashes: new Set(), keys: new Set(), parsed: [] };
  const pieces = html ? inlineScriptSources(value) : [{ source: value, offset: 0 }];
  for (const piece of pieces) syntax.parsed.push(inspect(piece, syntax, sensitiveKey) === true);
  return syntax;
}

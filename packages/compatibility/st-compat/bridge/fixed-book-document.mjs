import { crc32, inflateRawSync } from 'node:zlib';
import { isValidBase64 } from '../../base64.mjs';
import { authorAssetSpans } from '../../html-author-panels.mjs';
import { uniqueMembers } from '../session-update-object-paths.mjs';
import { parse } from '../vendor/acorn.mjs';

// The same bound as the one-level document probe in stage-app-compiler.
const maxBytes = 4 * 1024 * 1024;
const one = list => list?.length === 1 ? list[0] : undefined;
const id = node => node?.type === 'Identifier' ? node.name : undefined;
const literal = node => node?.type === 'Literal' ? node.value : undefined;
const call = (node, n) => node?.type === 'CallExpression' && !node.optional && node.arguments.length === n;
const field = (node, key) => node?.type === 'MemberExpression' && !node.computed && id(node.property) === key;
const at = (node, base, key) => node?.type === 'MemberExpression' && node.computed && !node.optional &&
  id(node.object) === base && id(node.property) === key;
const binding = (row, kind = 'const') => row?.kind === kind ? one(row.declarations) : undefined;
const constant = node => typeof literal(node) === 'string' && node.value.trim() && !/[{}\p{Cc}]/u.test(node.value);

function named(node, path, optional = false) {
  const parts = path.split('.');
  while (parts.length > 1) {
    if (!field(node, parts.pop()) || node.optional !== optional) return false;
    node = node.object;
  }
  return id(node) === parts[0];
}

// Match the actual current-card read, not a string, fallback database or cache.
function currentRows(view, list, owner) {
  let root = binding(view)?.init;
  if (root?.type !== 'ChainExpression') return;
  root = root.expression;
  for (const key of ['proxy', 'component', '_vnode']) {
    if (!field(root, key) || !root.optional) return;
    root = root.object;
  }
  const vm = id(binding(view)?.id), rows = binding(list), fallback = rows?.init;
  if (vm && call(root, 1) && named(root.callee, owner + '.document.getElementById') && literal(root.arguments[0]) === 'app' &&
      fallback?.operator === '||' && fallback.right.type === 'ArrayExpression' && !fallback.right.elements.length &&
      fallback.left.type === 'ChainExpression' && named(fallback.left.expression, vm + '.currentCharacter.worldInfo', true)) return id(rows.id);
}

function selectedHeader(loop, list, asset, version) {
  if (loop?.type !== 'ForOfStatement' || loop.await || !list || id(loop.right) !== list) return;
  const row = id(binding(loop.left)?.id), guard = one(loop.body.body);
  if (!row || guard?.type !== 'IfStatement' || guard.alternate || guard.test.operator !== '&&') return;
  const { left: check, right: prefix } = guard.test, content = row + '.content';
  if (check.operator !== '===' || check.left.operator !== 'typeof' || !named(check.left.argument, content) ||
      literal(check.right) !== 'string' || !call(prefix, 1) || !named(prefix.callee, content + '.startsWith')) return;
  const header = literal(prefix.arguments[0]);
  if (typeof header !== 'string' || !/^[^{}\p{Cc}]+\n$/u.test(header) || !header.trim()) return;
  const body = guard.consequent.body;
  if (body?.length !== 2) return;
  const parsed = binding(body[0]), name = id(parsed?.id), read = parsed?.init, test = body[1];
  if (!name || !call(read, 1) || !named(read.callee, 'JSON.parse')) return;
  // The loop binding already covers the iterable; the inner const covers
  // its own initializer. Both scopes must still reach the outer version,
  // the result slot and the JSON parser, but only the loop reads list.
  if (row === list || name === row || [version, asset, 'JSON'].some(key => key === row || key === name)) return;
  const slice = read.arguments[0];
  if (!call(slice, 1) || !named(slice.callee, content + '.slice') || literal(slice.arguments[0]) !== header.length ||
      test.type !== 'IfStatement' || test.alternate || test.test.operator !== '===' ||
      !named(test.test.left, name + '.version') || id(test.test.right) !== version || test.consequent.body?.length !== 2) return;
  const [accept, stop] = test.consequent.body, assign = accept.expression;
  if (assign?.operator === '=' && id(assign.left) === asset && id(assign.right) === name &&
      stop.type === 'BreakStatement' && !stop.label) return header;
}

// These are inert source literals. Do not load the writer's script installer,
// manager, or decoder, even when the book itself is readable.
function scriptInstall(block, doc, decoder) {
  if (block?.length !== 4) return false;
  const [create, set, add, remove] = block, script = binding(create), name = id(script?.id);
  const assign = set.expression, insert = add.expression, drop = remove.expression;
  return name && name !== doc.split('.')[0] && call(script.init, 1) && named(script.init.callee, doc + '.createElement') &&
    literal(script.init.arguments[0]) === 'script' &&
    assign?.operator === '=' && named(assign.left, name + '.textContent') &&
    (decoder ? named(assign.right, decoder + '.decoder') : typeof literal(assign.right) === 'string') &&
    call(insert, 1) && named(insert.callee, doc + '.head.appendChild') &&
    id(insert.arguments[0]) === name && call(drop, 0) && named(drop.callee, name + '.remove');
}

function unpackedFrom(payload, put, asset, manager, version) {
  const bytes = binding(payload), read = bytes?.init;
  if (!id(bytes?.id) || !call(read, 2) || !named(read.callee, 'Uint8Array.from')) return false;
  const [decode, convert] = read.arguments, param = id(one(convert.params));
  if (!call(decode, 1) || id(decode.callee) !== 'atob' || !named(decode.arguments[0], asset + '.gzip') ||
      !param || convert.type !== 'ArrowFunctionExpression' || convert.async || !call(convert.body, 1) ||
      !named(convert.body.callee, param + '.charCodeAt') || literal(convert.body.arguments[0]) !== 0 ||
      !call(put, 2) || !named(put.callee, manager + '.definitions.set') || id(put.arguments[0]) !== version) return false;
  const result = put.arguments[1], reader = result.callee?.object;
  if (!call(result, 1) || !field(result.callee, 'decode') || reader?.type !== 'NewExpression' ||
      id(reader.callee) !== 'TextDecoder' || reader.arguments.length) return false;
  const zip = result.arguments[0];
  return call(zip, 1) && named(zip.callee, 'fflate.gunzipSync') && id(zip.arguments[0]) === id(bytes.id);
}

function registration(init, collect, register, manager, version) {
  const data = binding(init), values = id(data?.id);
  if (!values || data.init?.type !== 'ObjectExpression' || data.init.properties.length ||
      !call(register, 3) || !named(register.callee, manager + '.register') || id(register.arguments[0]) !== 'frameElement' ||
      id(register.arguments[1]) !== version || id(register.arguments[2]) !== values ||
      !call(collect, 1) || !field(collect.callee, 'forEach')) return false;
  const selector = collect.callee.object, callback = collect.arguments[0], element = id(one(callback.params));
  if (!call(selector, 1) || !named(selector.callee, 'document.querySelectorAll') ||
      literal(selector.arguments[0]) !== '[data-native-binding]' || !element || callback.type !== 'ArrowFunctionExpression' ||
      element === values || callback.async || callback.body.operator !== '=') return false;
  const { left, right } = callback.body;
  return left.type === 'MemberExpression' && left.computed && id(left.object) === values && named(left.property, element + '.dataset.nativeBinding') &&
    named(right, element + '.textContent');
}

function sourceDeclaration(source) {
  const entry = one(parse(source, { ecmaVersion: 'latest' }).body)?.expression, fn = entry?.callee;
  if (!call(entry, 0) || fn.type !== 'FunctionExpression' || fn.id || fn.async || fn.generator || fn.params.length) return;
  const attempt = one(fn.body.body);
  if (attempt?.type !== 'TryStatement' || attempt.finalizer) return;
  const body = attempt.block.body, [start] = body;
  if (start?.kind !== 'const' || start.declarations.length !== 2 || body.length < 7) return;
  const [host, slot] = start.declarations, owner = id(host.id), key = id(slot.id);
  if (!owner || !key || id(host.init) !== 'parent' || !constant(slot.init)) return;
  const [install, refs, open, values, collect, register] = body.slice(-6);
  const check = install.test;
  if (!body.slice(1, -6).every(s => s.type === 'BlockStatement' && scriptInstall(s.body, owner + '.document')) ||
      install.type !== 'IfStatement' || install.alternate || check.operator !== '||' || check.left.operator !== '!' ||
      !at(check.left.argument, owner, key) || check.right.operator !== '!==' || !field(check.right.left, 'revision') ||
      !at(check.right.left.object, owner, key) || !Number.isSafeInteger(literal(check.right.right)) ||
      !scriptInstall(install.consequent.body, owner + '.document') || refs.kind !== 'const' || refs.declarations.length !== 2) return;
  const [local, fixed] = refs.declarations, manager = id(local.id), version = id(fixed.id);
  if (!manager || !version || !at(local.init, owner, key) || !constant(fixed.init) ||
      open.type !== 'IfStatement' || open.alternate || open.test.operator !== '!' || open.consequent.body?.length !== 11 ||
      !registration(values, collect.expression, register.expression, manager, version)) return;
  const has = open.test.argument, steps = open.consequent.body;
  if (!call(has, 1) || !named(has.callee, manager + '.definitions.has') || id(has.arguments[0]) !== version) return;
  const [view, rows, init, loop, missing] = steps;
  const localAsset = binding(init, 'let'), asset = id(localAsset?.id);
  if (!asset || localAsset.init || missing.type !== 'IfStatement' || missing.alternate || missing.test.operator !== '!' ||
      id(missing.test.argument) !== asset || missing.consequent.type !== 'ThrowStatement' ||
      !scriptInstall(steps.slice(5, 9), 'document', asset) || !unpackedFrom(steps[9], steps[10].expression, asset, manager, version)) return;
  // Inside the definitions block a local declaration hides the outer name
  // even before its initializer. Comparing identifier spelling is not enough.
  const protectedNames = new Set([owner, manager, version, 'JSON', 'document', 'Uint8Array', 'atob', 'TextDecoder', 'fflate']);
  if (steps.some(step => step.declarations?.some(row => protectedNames.has(id(row.id)))) ||
      [owner, key, manager, version, id(binding(values)?.id)].some(name =>
        ['parent', 'document', 'JSON', 'frameElement', 'Uint8Array', 'atob', 'TextDecoder', 'fflate'].includes(name))) return;
  const header = selectedHeader(loop, currentRows(view, rows, owner), asset, version);
  if (header) return { header, version: fixed.init.value };
}

// A page may append static elements after </html>. Keep those bytes (including
// state text), but never use a second page or an incomplete document.
function documentSpans(source) {
  if (!/^\s*<!doctype\s+html>\s*<html\b/i.test(source) || source.includes('\uE000')) return;
  const spans = authorAssetSpans(source);
  const outline = ['!doctype', 'html', 'head', '/head', 'body', '/body', '/html'];
  let next = 0;
  for (const { start, end } of spans) {
    const tag = source.slice(start, end);
    const part = /^<(!doctype|\/?(?:html|head|body))(?=[\s>])/i.exec(tag);
    if (part && part[1].toLowerCase() !== outline[next++]) return;
    if (tag.includes('{{')) return;
    const raw = /^<(script|style|textarea|title)\b/i.exec(tag);
    if (raw && !tag.toLowerCase().endsWith('</' + raw[1].toLowerCase() + '>')) return;
  }
  if (next === outline.length) return spans;
}

const dotted = /^[\p{L}_$][\p{L}\p{N}_$-]*(?:\.[\p{L}\p{N}_$-]+)*$/u;
function readLoader(source) {
  const spans = documentSpans(source), fields = new Set();
  if (!spans) return;
  let script, body = false, cursor = 0;
  for (const [i, { start, end }] of spans.entries()) {
    const tag = source.slice(start, end);
    if (/^<(?:template|noscript|pre|code|svg|math|textarea|iframe|xmp|plaintext)\b/i.test(tag) ||
        source.slice(cursor, start).includes('{{')) return;
    cursor = end;
    if (/^<body\b/i.test(tag)) body = true;
    if (/^<script\b/i.test(tag)) {
      const block = /^<script>([\s\S]+)<\/script>$/i.exec(tag);
      if (!body || script || !block) return;
      script = block[1];
    } else if (/\bdata-native-binding\b/i.test(tag)) {
      const attr = /^<div\s+data-native-binding=(['"])([^'"]+)\1\s*>$/i.exec(tag), name = attr?.[2];
      const close = spans[i + 1];
      if (!body || script || !name || !dotted.test(name) || fields.has(name) || /^(?:this|else)(?:\.|$)/.test(name) ||
          name.split('.').some(key => ['constructor', '__proto__', 'prototype'].includes(key)) ||
          !close || source.slice(close.start, close.end).toLowerCase() !== '</div>' ||
          source.slice(end, close.start) !== '{{' + name + '}}') return;
      fields.add(name);
      cursor = close.start;
    } else if (script && !/^<\/(?:body|html)>$/i.test(tag)) return;
    if (/^<\/body>/i.test(tag)) body = false;
  }
  if (!script || !fields.size || body || source.slice(cursor).trim()) return;
  const spec = sourceDeclaration(script);
  if (spec) return { ...spec, paths: [...fields] };
}

// Only plain text nodes can receive values. The original loader binds a
// complete object as JSON and a leaf as text, as renderAuthorStateTemplate does.
function usesBindings(html, paths) {
  const spans = documentSpans(html);
  if (!spans) return false;
  const missing = new Set(paths), bindings = new Set(paths);
  let cursor = 0, body = false, tail = false, inElement = false;
  for (const { start, end } of spans) {
    const tag = html.slice(start, end);
    const text = html.slice(cursor, start);
    if (text.includes('{{') || text.includes('}}')) {
      if (!(body || tail && inElement) || /[<>]|\{\{\{|\}\}\}/u.test(text)) return false;
      let last = 0;
      for (const item of text.matchAll(/\{\{\s*([^{}]+?)\s*\}\}/gu)) {
        if (!bindings.has(item[1]) || /\{\{|\}\}/.test(text.slice(last, item.index))) return false;
        missing.delete(item[1]);
        last = item.index + item[0].length;
      }
      if (/\{\{|\}\}/.test(text.slice(last))) return false;
    }
    if (/^<(?:iframe|noscript|template|xmp|plaintext)\b/i.test(tag)) return false;
    if (/^<body\b/i.test(tag)) body = true;
    if (/^<\/body>/i.test(tag)) body = false;
    if (/^<\/html>/i.test(tag)) tail = true;
    inElement = /^<[a-z]/i.test(tag) && !/^<(?:script|style|title|textarea)\b/i.test(tag);
    cursor = end;
  }
  return !missing.size && tail && !html.slice(cursor).trim();
}

// A single header without optional fields, one exact deflate stream and
// one trailer. Unlike gunzip, this cannot concatenate a second document.
function unpack(encoded) {
  if (encoded.length > 4 * Math.ceil(maxBytes / 3) || !isValidBase64(encoded)) return;
  const packed = Buffer.from(encoded, 'base64');
  if (packed.length <= 18 || packed.length > maxBytes || packed.toString('base64') !== encoded ||
      packed.readUInt32BE(0) !== 0x1f8b0800) return;
  const size = packed.readUInt32LE(packed.length - 4);
  if (!size || size > maxBytes) return;
  const stream = packed.subarray(10, -8);
  const { buffer, engine } = inflateRawSync(stream, { info: true, maxOutputLength: size });
  if (engine.bytesWritten !== stream.length || buffer.length !== size || crc32(buffer) !== packed.readUInt32LE(packed.length - 8)) return;
  return { html: new TextDecoder('utf-8', { fatal: true }).decode(buffer), compressedBytes: packed.length, bytes: buffer.length };
}

// Probe the original declaration once, without opening a book or evaluating code.
export function fixedBookLoader(html) {
  if (typeof html !== 'string' || !html.includes('data-native-binding')) return;
  try { return readLoader(html); }
  catch (error) {
    if (!(error instanceof SyntaxError || error instanceof RangeError)) throw error;
  }
}

/** Host only. A matching document is not a script grant or permission to read another row. */
export function fixedBookDocument(html, originalEntries, readable) {
  if (typeof html !== 'string' || !html.includes('data-native-binding') || !Array.isArray(originalEntries) ||
      !Array.isArray(readable) || originalEntries.length !== readable.length) return;
  try {
    const spec = fixedBookLoader(html);
    if (!spec) return;
    const { header, version, paths } = spec;
    const matches = row => row && Object.hasOwn(row, 'content') && typeof row.content === 'string' && row.content.startsWith(header);
    const index = originalEntries.findIndex(matches);
    if (index < 0 || originalEntries.findLastIndex(matches) !== index || readable.findIndex(matches) !== index ||
        readable.findLastIndex(matches) !== index) return;
    const original = originalEntries[index], row = readable[index];
    if (![original, row].every(entry => Object.hasOwn(entry, 'enabled') && entry.enabled === false) ||
        original.comment !== row.comment || original.content !== row.content) return;
    const json = row.content.slice(header.length), data = JSON.parse(json);
    if (data?.version !== version || typeof data.gzip !== 'string' || typeof data.decoder !== 'string' ||
        !data.decoder.trim() || Object.keys(data).length !== 3 || !uniqueMembers(json, data)) return;
    const doc = unpack(data.gzip);
    if (!doc || !usesBindings(doc.html, paths)) return;
    return { index, name: header.slice(0, -1), version, paths, ...doc };
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof RangeError ||
        ['ERR_BUFFER_TOO_LARGE', 'ERR_ENCODING_INVALID_ENCODED_DATA', 'Z_BUF_ERROR', 'Z_DATA_ERROR'].includes(error.code)) return;
    throw error;
  }
}

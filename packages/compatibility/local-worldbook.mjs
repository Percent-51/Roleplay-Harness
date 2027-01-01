import { createHash } from 'node:crypto';
import { gunzipSync, gzipSync, inflateRawSync } from 'node:zlib';
import { isValidBase64 } from './base64.mjs';
import { authorAssetSpans } from './html-author-panels.mjs';
import { parseDisplayAttributes } from './play-display-regex.mjs';
import { parse } from './st-compat/vendor/acorn.mjs';

const maxText = 32 * 1024 * 1024, maxCompressed = 16 * 1024 * 1024, maxJson = 64 * 1024 * 1024;
const maxEntries = 100_000;
const invalid = (kind, message) => Object.assign(new Error(`本地世界书：${message}`), { code: `CARD_LOCAL_WORLDBOOK_${kind}` });
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);

// Tokenize markup, not arbitrary occurrences in comments, JS strings or another frame's attributes.
function* dataBlocks(html) {
  for (const { start, end } of authorAssetSpans(html)) {
    const frame = html.slice(start, end);
    if (!/^<iframe\s/i.test(frame) || !/\sdata-lwb-boot\b/i.test(frame)) continue;
    const frameAttrs = parseDisplayAttributes(frame.slice(7, -1));
    const attrs = new Map(frameAttrs);
    const doc = attrs.get('srcdoc');
    if (!attrs.has('data-lwb-boot') || !doc) continue;
    for (const span of authorAssetSpans(doc)) {
      const script = doc.slice(span.start, span.end);
      if (!/^<script\s/i.test(script)) continue;
      const opening = /^<script\b((?:[^"'<>]|"[^"]*"|'[^']*')*)>/i.exec(script);
      if (!opening) continue;
      const scriptAttrs = parseDisplayAttributes(opening[1]);
      const fields = new Map(scriptAttrs);
      if (fields.get('id') !== 'c' || fields.get('type')?.toLowerCase() !== 'text/plain') continue;
      const closing = /<\/script\s*>$/i.exec(script);
      if (!closing) throw invalid('DATA', '数据块未闭合');
      const body = script.slice(opening[0].length, closing.index);
      const encoded = body.replace(/[\t\n\r ]/g, '');
      yield { encoded, contiguous: body.includes(encoded), start, frame, doc, boot: attrs.get('data-lwb-boot'),
        uniqueAttributes: attrs.size === frameAttrs.length && fields.size === scriptAttrs.length };
    }
  }
}

function encodedBook(source, locate) {
  let encoded, length = 0;
  const rules = source.extensions.regex_scripts ?? source.regex_scripts;
  if (!Array.isArray(rules)) throw invalid('MISSING', '缺少承载数据的正则列表');
  for (const [index, rule] of rules.entries()) {
    const html = rule?.replaceString ?? rule?.replace_string ?? rule?.replacement ?? rule?.replace;
    if (typeof html !== 'string') continue;
    length += html.length;
    if (length > maxText) throw invalid('LIMIT', '正则替换文本超出上限');
    if (!/data-lwb-boot/i.test(html)) continue;
    for (const block of dataBlocks(html)) {
      if (encoded !== undefined && encoded !== block.encoded) throw invalid('CONFLICT', '存在不同的数据包');
      encoded = block.encoded;
      locate?.(block, index);
    }
  }
  if (!encoded) throw invalid('MISSING', '未找到声明的数据包');
  return encoded;
}

// A desktop import maps once for the draft and once for the runtime. The ST host also
// reloads the original on subsequent turns. Only the last exact payload is retained;
// declarations, native entries and writable projections are never shared between cards.
let lastPackage;
function decodePackage(encoded, digest, validate) {
  if (lastPackage?.encoded === encoded && lastPackage.digest === digest) return lastPackage;
  if (encoded.length > 4 * Math.ceil(maxCompressed / 3)) throw invalid('LIMIT', '压缩包超过 16 MiB');
  if (!isValidBase64(encoded)) throw invalid('DATA', '数据块不是有效 Base64');
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes.length > maxCompressed) throw invalid('LIMIT', '压缩包超过 16 MiB');
  if (digest !== undefined && (typeof digest !== 'string' || createHash('sha256').update(bytes).digest('hex') !== digest.toLowerCase()))
    throw invalid('INTEGRITY', '压缩包与 packageSha256 声明不符');
  let book;
  try {
    const json = gunzipSync(bytes, { maxOutputLength: maxJson });
    book = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(json));
  } catch (cause) {
    if (cause.code === 'ERR_BUFFER_TOO_LARGE') throw invalid('LIMIT', '解压后超过 64 MiB');
    throw invalid('DATA', '无法读取 gzip UTF-8 JSON 数据');
  }
  if (book?.formatVersion !== 1 || !Array.isArray(book.entries)) throw invalid('DATA', '需要 v1 数据包和 entries 数组');
  if (book.entries.length > maxEntries) throw invalid('LIMIT', '条目数超过上限');
  const ids = new Set();
  for (const [index, entry] of book.entries.entries()) {
    const id = entry?.id;
    if (!object(entry) || !(Number.isSafeInteger(id) || typeof id === 'string' && id.trim()) || typeof entry.content !== 'string' ||
      entry.keys !== undefined && (!Array.isArray(entry.keys) || entry.keys.some(key => typeof key !== 'string')))
      throw invalid('DATA', `压缩包第 ${index + 1} 条结构无效`);
    if (ids.has(id)) throw invalid('CONFLICT', `压缩包第 ${index + 1} 条 ID 重复`);
    ids.add(id);
  }
  validate(book);
  lastPackage = { encoded, digest, book, ids };
  return lastPackage;
}

export const isLocalWorldbookMarker = row => /^lwb-marker-/.test(row?.comment);

// The workshop only needs the source layout. Check the same IDs and counts as
// the runtime without cloning the whole payload for a page of native entries.
function localWorldbookParts(source, validate, locate) {
  const declaration = source.extensions?.local_worldbook;
  if (declaration === undefined) return undefined;
  const { entryCount, nativeEntryCount, formatVersion, version, packageSha256 } = declaration ?? {};
  if (formatVersion !== 1 || !Number.isSafeInteger(entryCount) || !Number.isSafeInteger(nativeEntryCount) ||
    nativeEntryCount < 0 || entryCount < nativeEntryCount) throw invalid('DECLARATION', '版本或条目数声明无效');
  if (entryCount > maxEntries) throw invalid('LIMIT', '声明条目数超过上限');
  const book = source.character_book ?? {};
  const rows = book.entries ?? [];
  if (!Array.isArray(rows) && !object(rows)) throw invalid('DATA', '原生条目列表无效');
  const native = [], markerIndexes = [];
  for (const [index, row] of Object.values(rows).entries()) {
    if (isLocalWorldbookMarker(row)) markerIndexes.push(index);
    else native.push(row);
  }
  if (native.some(row => !object(row))) throw invalid('DATA', '原生条目结构无效');
  if (native.length !== nativeEntryCount) throw invalid('COUNT', `声明原生 ${nativeEntryCount} 条，实际 ${native.length} 条`);
  const { book: payload, ids: packedIds } = decodePackage(encodedBook(source, locate), packageSha256, validate);
  if (version !== undefined && payload.version !== version) throw invalid('CONFLICT', '数据包版本与声明不符');
  const total = payload.entries.length + native.length;
  if (total !== entryCount) throw invalid('COUNT', `声明共 ${entryCount} 条，实际 ${total} 条（压缩 ${payload.entries.length}，原生 ${native.length}）`);
  const ids = new Set();
  for (const [offset, entry] of native.entries()) {
    const index = payload.entries.length + offset;
    const id = entry.id ?? entry.uid ?? index;
    if (!Number.isSafeInteger(id) && !(typeof id === 'string' && id.trim()))
      throw invalid('DATA', `合并后第 ${index + 1} 条 ID 无效`);
    if (packedIds.has(id) || ids.has(id)) throw invalid('CONFLICT', `合并后第 ${index + 1} 条 ID 冲突`);
    ids.add(id);
  }
  return { book, native, payload, markerIndexes };
}

function layoutOf(parts) {
  if (!parts) return;
  const { native, payload, markerIndexes } = parts;
  return { entryCount: payload.entries.length + native.length, packedEntryCount: payload.entries.length,
    nativeEntryCount: native.length, markerIndexes };
}

export function localWorldbookLayout(source, validate) {
  return layoutOf(localWorldbookParts(source, validate));
}

// The import preview needs the original ST book, not a cloned or adapted catalog.
export function localWorldbookCounts(source, validate) {
  const parts = localWorldbookParts(source, validate);
  if (!parts) return;
  const { payload, native } = parts;
  let enabled = 0;
  for (const rows of [payload.entries, native]) {
    for (const row of rows) {
      if (row.enabled !== false && row.disable !== true && row.disabled !== true) enabled++;
    }
  }
  return { total: payload.entries.length + native.length, enabled };
}

const keywordFields = ['keys', 'key', 'secondary_keys', 'keysecondary', 'secondaryKeywords'];
function matchesPackedEntry(entry, includes) {
  if (includes(entry.comment) || includes(entry.name) || includes(entry.content)) return true;
  for (const owner of [entry, entry.extensions]) {
    if (!owner) continue;
    for (const field of keywordFields) {
      const value = owner[field];
      if (Array.isArray(value) ? value.some(includes) : includes(value)) return true;
    }
  }
  return false;
}

// Keep the verified payload private to this revision. A later decode can replace
// the shared cache without changing which rows an existing reader returns.
export function localWorldbookReader(source, validate) {
  const parts = localWorldbookParts(source, validate);
  if (!parts) return;
  const entries = parts.payload.entries;
  return {
    layout: layoutOf(parts),
    page(offset, limit, needle) {
      const items = [];
      const includes = value => typeof value === 'string' && value.toLowerCase().includes(needle);
      let total = needle ? 0 : entries.length;
      for (let index = needle ? 0 : offset; index < entries.length; index++) {
        if (needle) {
          if (!matchesPackedEntry(entries[index], includes)) continue;
          total++;
          if (total <= offset || items.length === limit) continue;
        } else if (items.length === limit) break;
        items.push({ index, entry: structuredClone(entries[index]) });
      }
      return { total, items };
    },
  };
}

export function sameLocalWorldbookPayload(before, after) {
  return encodedBook(before) === encodedBook(after);
}

// The v1 bootstrap starts with a literal configuration. Inspect that declaration,
// never the result of running the installer or its worker.
function bootConfiguration(doc) {
  let script, identifiers = 0;
  for (const { start, end } of authorAssetSpans(doc)) {
    const tag = doc.slice(start, end);
    const opening = /^<[a-z][\w:-]*\b((?:[^"'<>]|"[^"]*"|'[^']*')*)>/i.exec(tag);
    if (!opening) continue;
    const attrs = parseDisplayAttributes(opening[1]);
    if (!attrs) return;
    for (const [key, value] of attrs) if (key === 'id' && value === 'c') identifiers++;
    if (!/^<script>/i.test(tag)) continue;
    if (script !== undefined || !/<\/script>$/i.test(tag)) return;
    script = tag.slice(8, -9);
  }
  if (!script || identifiers !== 1) return;
  try {
    const { body } = parse(script, { ecmaVersion: 'latest' });
    const call = body[0]?.expression;
    if (body.length !== 1 || call?.type !== 'CallExpression' || call.callee.type !== 'FunctionExpression') return;
    const first = call.callee.body.body[0];
    const objects = first?.declarations?.filter(row => row.init?.type === 'ObjectExpression');
    if (objects?.length !== 1) return;
    const { start, end } = objects[0].init;
    const text = script.slice(start, end), config = JSON.parse(text);
    if (JSON.stringify(config) === text) return config;
  } catch (error) {
    if (!(error instanceof SyntaxError || error instanceof RangeError)) throw error;
  }
}

// Reading accepts more containers than editing. A rewrite must retain all JSON
// members exactly, and cannot discard optional gzip fields or a second member.
function losslessPackage(encoded, payload) {
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes.toString('base64') !== encoded || bytes.readUInt32BE(0) !== 0x1f8b0800) return false;
  const stream = bytes.subarray(10, -8);
  const { engine, buffer } = inflateRawSync(stream, { info: true, maxOutputLength: maxJson });
  return engine.bytesWritten === stream.length && buffer.equals(Buffer.from(JSON.stringify(payload)));
}

/** Only the explicitly requested editing page and an atomic draft patch open this view. */
export function localWorldbookContentEditor(source, validate) {
  let carrier, count = 0;
  const parts = localWorldbookParts(source, validate, (block, index) => { carrier = { ...block, index }; count++; });
  if (!parts || count !== 1 || !carrier.uniqueAttributes || !carrier.contiguous || !carrier.boot) return;
  const { book, markerIndexes, payload } = parts;
  const { extensions } = source, declaration = extensions.local_worldbook;
  const { packageSha256, version, entryCount } = declaration;
  if (!packageSha256 || typeof version !== 'string' || !version.trim() ||
      (extensions.regex_scripts != null && source.regex_scripts != null)) return;
  const { encoded, frame, doc, index, start, boot } = carrier;
  const rules = extensions.regex_scripts ?? source.regex_scripts, rule = rules[index];
  const fields = ['replaceString', 'replace_string', 'replacement', 'replace'].filter(name => rule[name] != null);
  const offset = frame.indexOf(encoded);
  if (fields.length !== 1 || offset < 0 || offset !== frame.lastIndexOf(encoded) ||
      !doc.includes(encoded) || doc.indexOf(encoded) !== doc.lastIndexOf(encoded)) return;
  const config = bootConfiguration(doc);
  if (config?.id !== boot || config.version !== version || config.entryCount !== entryCount || !object(config.markers)) return;
  const markers = Object.values(config.markers), rows = Object.values(book.entries ?? []);
  const reserved = new Set(markerIndexes.map(i => rows[i].content));
  if (!markers.length || reserved.size !== markerIndexes.length || reserved.size !== markers.length ||
      markers.some(text => typeof text !== 'string' || !text || !reserved.delete(text)) || !losslessPackage(encoded, payload)) return;

  const [field] = fields, position = start + offset;
  return {
    packageSha256, markers,
    entryAt: i => structuredClone(payload.entries[i]),
    replace(i, content) {
      // Neither the shared decoded package nor a previous revision's reader is writable.
      const entries = payload.entries.slice();
      entries[i] = { ...entries[i], content };
      const json = Buffer.from(JSON.stringify({ ...payload, entries }));
      if (json.length > maxJson) throw invalid('LIMIT', '解压后超过 64 MiB');
      const bytes = gzipSync(json, { level: 9 });
      if (bytes.length > maxCompressed) throw invalid('LIMIT', '压缩包超过 16 MiB');
      const html = rule[field];
      const edited = html.slice(0, position) + bytes.toString('base64') + html.slice(position + encoded.length);
      const nextRules = rules.with(index, { ...rule, [field]: edited });
      const next = { ...source, extensions: { ...extensions,
        local_worldbook: { ...declaration, packageSha256: createHash('sha256').update(bytes).digest('hex') } } };
      (extensions.regex_scripts ? next.extensions : next).regex_scripts = nextRules;
      const checked = localWorldbookParts(next, validate);
      if (checked.payload.entries[i]?.content !== content) throw invalid('INTEGRITY', '重读正文与校改稿不符');
      return next;
    },
  };
}

// Compiling the ST master book must distinguish an authored card field from
// an alias expanded here. Keep that distinction off the rows and exports.
const expandedNativeKeys = new WeakSet();
export function hasAuthoredCardEntryFields(entry) {
  return !expandedNativeKeys.has(entry) && (Object.hasOwn(entry, 'keys') ||
    Object.hasOwn(entry, 'secondary_keys') || Object.hasOwn(entry, 'insertion_order'));
}

export function expandLocalWorldbook(source, validate) {
  const parts = localWorldbookParts(source, validate);
  if (!parts) return;
  const { book, native, payload } = parts;
  const entries = structuredClone([...payload.entries, ...native]);
  for (const entry of entries) {
    if (entry.id == null && entry.uid != null) entry.id = entry.uid;
    if ((entry.key != null || entry.keysecondary != null) && !hasAuthoredCardEntryFields(entry))
      expandedNativeKeys.add(entry);
    for (const [name, alias] of [['keys', 'key'], ['secondary_keys', 'keysecondary']]) {
      const value = entry[name] ?? entry[alias];
      if (typeof value === 'string') {
        entry[name] = value.split(',').map(key => key.trim()).filter(Boolean);
        if (name === 'keys') entry.rphKeysFromString = true;
      } else if (Array.isArray(value)) entry[name] = value;
    }
  }
  return { ...book, entries };
}

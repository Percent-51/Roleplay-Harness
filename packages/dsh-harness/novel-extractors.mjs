// SPDX-License-Identifier: MIT
// Zero-dependency text extractors for attachment-store.mjs.
//
// The DSH reference document packages route Office/PDF work through
// office-kit/LibreOffice and therefore cannot be reused in this pure-Node
// boundary. The ZIP reader and the small PDF text scanner below are
// self-contained so attachment ingestion keeps zero external npm/runtime
// dependencies. Reference: upstream DSH packages/document and
// packages/attachment (MIT), inspected for boundary
// behavior only; no LibreOffice or Poppler process is started.

import { inflateRawSync, inflateSync } from 'node:zlib';
import { extname, posix } from 'node:path';

const ZIP_LOCAL = 0x04034b50;
const ZIP_CENTRAL = 0x02014b50;
const ZIP_EOCD = 0x06054b50;

const fail = (code, message) => {
  throw Object.assign(new Error(message), { code });
};

function bytesOf(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    fail('NOVEL_EXTRACT_INPUT_INVALID', '文字提取器参数须为对象');
  const value = input.buffer ?? input.data ?? input.bytes;
  if (!(value instanceof Uint8Array))
    fail('NOVEL_EXTRACT_INPUT_INVALID', '文字提取器需要 buffer 或 data 字节');
  return Buffer.from(value);
}

function normalizeZipName(value) {
  let name = String(value).replace(/\\/gu, '/');
  while (name.startsWith('./')) name = name.slice(2);
  return name;
}

function safeZipName(name) {
  if (!name || name.startsWith('/') || /^[A-Za-z]:/u.test(name) || name.split('/').includes('..'))
    fail('NOVEL_ZIP_PATH_INVALID', `ZIP 条目路径不安全：${name}`);
  return name;
}

function decodeZipName(bytes, flags) {
  if (flags & 0x800) return bytes.toString('utf8');
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return bytes.toString('latin1');
  }
}

/** Minimal ZIP central-directory reader: stored and raw-deflate entries only. */
function readZip(buffer) {
  if (buffer.length < 22) fail('NOVEL_ZIP_INVALID', 'ZIP 文件过短');
  let eocd = -1;
  const first = Math.max(0, buffer.length - 22 - 0xffff);
  for (let index = buffer.length - 22; index >= first; index--) {
    if (buffer.readUInt32LE(index) === ZIP_EOCD) { eocd = index; break; }
  }
  if (eocd < 0) fail('NOVEL_ZIP_INVALID', 'ZIP 缺少中央目录结束记录');
  const commentLength = buffer.readUInt16LE(eocd + 20);
  if (eocd + 22 + commentLength !== buffer.length)
    fail('NOVEL_ZIP_EOCD_INVALID', 'ZIP 中央目录结束记录的注释长度与文件不一致');
  const disk = buffer.readUInt16LE(eocd + 4);
  const directoryDisk = buffer.readUInt16LE(eocd + 6);
  const entriesOnDisk = buffer.readUInt16LE(eocd + 8);
  const total = buffer.readUInt16LE(eocd + 10);
  const directorySize = buffer.readUInt32LE(eocd + 12);
  const directoryOffset = buffer.readUInt32LE(eocd + 16);
  if (disk !== 0 || directoryDisk !== 0 || entriesOnDisk !== total)
    fail('NOVEL_ZIP_MULTIDISK', '不支持分卷 ZIP');
  const directoryEnd = directoryOffset + directorySize;
  if (directoryOffset > eocd || directoryEnd > eocd)
    fail('NOVEL_ZIP_INVALID', 'ZIP 中央目录超出 EOCD 范围');
  const entries = new Map();
  let cursor = directoryOffset;
  for (let index = 0; index < total; index++) {
    if (cursor + 46 > directoryEnd || buffer.readUInt32LE(cursor) !== ZIP_CENTRAL)
      fail('NOVEL_ZIP_INVALID', 'ZIP 中央目录损坏');
    const flags = buffer.readUInt16LE(cursor + 8);
    const method = buffer.readUInt16LE(cursor + 10);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const uncompressedSize = buffer.readUInt32LE(cursor + 24);
    const nameLength = buffer.readUInt16LE(cursor + 28);
    const extraLength = buffer.readUInt16LE(cursor + 30);
    const commentLength = buffer.readUInt16LE(cursor + 32);
    const localOffset = buffer.readUInt32LE(cursor + 42);
    const nameEnd = cursor + 46 + nameLength;
    if (nameEnd + extraLength + commentLength > directoryEnd)
      fail('NOVEL_ZIP_INVALID', 'ZIP 条目越过中央目录边界');
    const name = normalizeZipName(decodeZipName(buffer.subarray(cursor + 46, nameEnd), flags));
    if (flags & 0x1) fail('NOVEL_ZIP_ENCRYPTED', `ZIP 条目已加密，不支持：${name}`);
    if (name && !name.endsWith('/')) {
      safeZipName(name);
      if (localOffset + 30 > directoryOffset || buffer.readUInt32LE(localOffset) !== ZIP_LOCAL)
        fail('NOVEL_ZIP_INVALID', `ZIP 本地头损坏：${name}`);
      if (buffer.readUInt16LE(localOffset + 6) & 0x1)
        fail('NOVEL_ZIP_ENCRYPTED', `ZIP 条目已加密，不支持：${name}`);
      const localNameLength = buffer.readUInt16LE(localOffset + 26);
      const localExtraLength = buffer.readUInt16LE(localOffset + 28);
      const dataStart = localOffset + 30 + localNameLength + localExtraLength;
      if (dataStart + compressedSize > directoryOffset)
        fail('NOVEL_ZIP_INVALID', `ZIP 条目数据越过中央目录边界：${name}`);
      entries.set(name, { method, compressedSize, uncompressedSize, dataStart });
    }
    cursor = nameEnd + extraLength + commentLength;
  }
  if (cursor !== directoryEnd) fail('NOVEL_ZIP_INVALID', 'ZIP 中央目录长度与 EOCD 不一致');
  const lookup = requested => {
    let name = normalizeZipName(requested);
    if (name.startsWith('/')) name = name.slice(1);
    safeZipName(name);
    if (entries.has(name)) return name;
    const lower = name.toLowerCase();
    for (const key of entries.keys()) if (key.toLowerCase() === lower) return key;
    return undefined;
  };
  return Object.freeze({
    names: [...entries.keys()],
    has: name => lookup(name) !== undefined,
    read(name) {
      const key = lookup(name);
      if (!key) fail('NOVEL_ZIP_ENTRY_MISSING', `ZIP 缺少条目 ${name}`);
      const entry = entries.get(key);
      const compressed = buffer.subarray(entry.dataStart, entry.dataStart + entry.compressedSize);
      let result;
      if (entry.method === 0) {
        if (entry.compressedSize !== entry.uncompressedSize)
          fail('NOVEL_ZIP_SIZE_MISMATCH', `ZIP 条目存储长度与声明不一致：${key}`);
        result = Buffer.from(compressed);
      } else if (entry.method === 8) {
        try { result = inflateRawSync(compressed); }
        catch (error) {
          throw Object.assign(new Error(`ZIP 条目无法解压：${key}`), {
            code: 'NOVEL_ZIP_DEFLATE_INVALID', cause: error,
          });
        }
      } else {
        fail('NOVEL_ZIP_METHOD_UNSUPPORTED', `ZIP 条目 ${key} 使用了不支持的压缩方法 ${entry.method}`);
      }
      if (result.length !== entry.uncompressedSize)
        fail('NOVEL_ZIP_SIZE_MISMATCH', `ZIP 条目解压后长度与声明不一致：${key}`);
      return result;
    },
  });
}

const XML_ENTITIES = Object.freeze({
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0',
});

function decodeXmlEntities(value) {
  return String(value).replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]+);/giu, (match, body) => {
    if (body[0] === '#') {
      const code = body[1].toLowerCase() === 'x'
        ? Number.parseInt(body.slice(2), 16) : Number.parseInt(body.slice(1), 10);
      if (Number.isSafeInteger(code) && code >= 0 && code <= 0x10ffff)
        return String.fromCodePoint(code);
      return match;
    }
    return XML_ENTITIES[body.toLowerCase()] ?? match;
  });
}

function docxHeadingLevel(body) {
  const style = /<w:pStyle\b[^>]*\bw:val\s*=\s*["']([^"']+)["']/iu.exec(body)?.[1];
  if (style) {
    const level = /heading\s*([1-6])/iu.exec(style) ?? /标题\s*([1-6])/u.exec(style);
    if (level) return Number(level[1]);
    if (/^title$/iu.test(style)) return 1;
  }
  const outline = /<w:outlineLvl\b[^>]*\bw:val\s*=\s*["'](\d+)["']/iu.exec(body)?.[1];
  if (outline !== undefined) {
    const level = Number(outline);
    if (Number.isSafeInteger(level) && level >= 0 && level < 6) return level + 1;
  }
  return 0;
}

function docxParagraphText(body) {
  let value = '';
  const token = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:(br|cr)\b[^>]*\/?>|<w:tab\b[^>]*\/?>/giu;
  let match;
  while ((match = token.exec(body))) {
    if (match[1] !== undefined) value += decodeXmlEntities(match[1]);
    else if (match[2]) value += '\n';
    else value += '\t';
  }
  value = value.replace(/\r/gu, '');
  const lines = value.split('\n').map(line => line.replace(/[ \t]+$/u, ''));
  while (lines.length && !lines[0].trim()) lines.shift();
  while (lines.length && !lines.at(-1).trim()) lines.pop();
  if (!lines.length) return '';
  const heading = docxHeadingLevel(body);
  lines[0] = heading ? `${'#'.repeat(heading)} ${lines[0].trim()}` : lines[0].trimStart();
  return lines.join('\n');
}

function extractDocx(buffer) {
  const zip = readZip(buffer);
  const documentName = zip.names.find(name => name.toLowerCase() === 'word/document.xml');
  if (!documentName) fail('NOVEL_DOCX_DOCUMENT_MISSING', 'DOCX 缺少 word/document.xml');
  const xml = zip.read(documentName).toString('utf8');
  const paragraphs = [];
  const paragraph = /<w:p\b[^>]*>([\s\S]*?)<\/w:p>/giu;
  let match;
  while ((match = paragraph.exec(xml))) {
    const text = docxParagraphText(match[1]);
    if (text) paragraphs.push(text);
  }
  if (!paragraphs.length) {
    const fallback = [];
    for (const text of xml.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/giu))
      fallback.push(decodeXmlEntities(text[1]));
    if (!fallback.join('').trim()) fail('NOVEL_DOCX_EMPTY', 'DOCX 没有可读取的正文段落');
    return fallback.join('');
  }
  return paragraphs.join('\n');
}

function htmlToText(html) {
  let value = html.replace(/<!--[\s\S]*?-->/gu, '');
  value = value.replace(/<(script|style|head)\b[^>]*>[\s\S]*?<\/\1\s*>/giu, '');
  value = value.replace(/<h([1-6])\b[^>]*>/giu, (_, level) => `\n${'#'.repeat(Number(level))} `);
  value = value.replace(/<\/h[1-6]\s*>/giu, '\n');
  value = value.replace(/<br\s*\/?>/giu, '\n');
  value = value.replace(/<\/(?:p|div|section|article|blockquote|li|tr|pre|table|ul|ol)\s*>/giu, '\n');
  value = value.replace(/<(?:p|div|section|article|blockquote|li|tr|pre|table|ul|ol)\b[^>]*>/giu, '\n');
  value = value.replace(/<td\b[^>]*>/giu, '\t');
  value = value.replace(/<[^>]+>/gu, '');
  value = decodeXmlEntities(value);
  return value.split('\n')
    .map(line => line.replace(/[ \t\f\v]+/gu, ' ').trim())
    .filter(Boolean)
    .join('\n')
    .replace(/\n{3,}/gu, '\n\n');
}

function parseAttributes(source) {
  const result = {};
  const attribute = /([A-Za-z_:][-A-Za-z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/gu;
  for (const match of source.matchAll(attribute))
    result[match[1].toLowerCase()] = decodeXmlEntities(match[2] ?? match[3] ?? '');
  return result;
}

function resolveZipPath(base, href) {
  let value = String(href).replace(/\\/gu, '/').split('#')[0].split('?')[0];
  try { value = decodeURIComponent(value); } catch { /* Keep the archive spelling. */ }
  if (value.startsWith('/')) value = value.slice(1);
  const resolved = posix.normalize(posix.join(base, value)).replace(/^\.\//u, '');
  if (resolved === '..' || resolved.startsWith('../') || resolved.startsWith('/'))
    fail('NOVEL_EPUB_PATH_INVALID', `EPUB 章节路径越界：${href}`);
  return resolved;
}

function extractEpub(buffer) {
  const zip = readZip(buffer);
  const containerName = zip.names.find(name => name.toLowerCase() === 'meta-inf/container.xml');
  if (!containerName) fail('NOVEL_EPUB_CONTAINER_MISSING', 'EPUB 缺少 META-INF/container.xml');
  const container = zip.read(containerName).toString('utf8');
  const fullPath = /<rootfile\b[^>]*\bfull-path\s*=\s*["']([^"']+)["']/iu.exec(container)?.[1];
  if (!fullPath) fail('NOVEL_EPUB_OPF_MISSING', 'EPUB container.xml 未声明 OPF 包文档');
  const opfPath = resolveZipPath('', fullPath);
  if (!zip.has(opfPath)) fail('NOVEL_EPUB_OPF_MISSING', `EPUB 声明的 OPF 不存在：${fullPath}`);
  const opf = zip.read(opfPath).toString('utf8');
  const manifest = new Map();
  for (const match of opf.matchAll(/<item\b([^>]*)\/?>/giu)) {
    const attributes = parseAttributes(match[1]);
    if (attributes.id && attributes.href) manifest.set(attributes.id, attributes);
  }
  const spine = [];
  for (const match of opf.matchAll(/<itemref\b([^>]*)\/?>/giu)) {
    const idref = parseAttributes(match[1]).idref;
    if (!idref) fail('NOVEL_EPUB_SPINE_INVALID', 'EPUB spine 存在缺少 idref 的 itemref');
    spine.push(idref);
  }
  if (!spine.length) fail('NOVEL_EPUB_SPINE_MISSING', 'EPUB 缺少阅读顺序 spine');
  const base = posix.dirname(opfPath);
  const chapters = [];
  for (const idref of spine) {
    const item = manifest.get(idref);
    if (!item?.href) fail('NOVEL_EPUB_SPINE_INVALID', `EPUB spine 的 idref 在 manifest 中无对应文档：${idref}`);
    const path = resolveZipPath(base, item.href);
    if (!zip.has(path)) fail('NOVEL_EPUB_CHAPTER_MISSING', `EPUB 章节文件不存在：${item.href}`);
    const text = htmlToText(zip.read(path).toString('utf8'));
    if (!text) fail('NOVEL_EPUB_CHAPTER_EMPTY', `EPUB 章节没有可读取的正文：${item.href}`);
    chapters.push(text);
  }
  return chapters.join('\n\n');
}

function hexToUtf16Be(hex) {
  let value = String(hex).replace(/\s+/gu, '');
  if (value.length % 2) value = `0${value}`;
  const bytes = Buffer.from(value, 'hex');
  let result = '';
  for (let index = 0; index + 1 < bytes.length; index += 2)
    result += String.fromCharCode((bytes[index] << 8) | bytes[index + 1]);
  return result;
}

function incrementUtf16Hex(hex, amount) {
  let value = String(hex).replace(/\s+/gu, '');
  if (value.length % 4) value = value.padStart(Math.ceil(value.length / 4) * 4, '0');
  const units = [];
  for (let index = 0; index < value.length; index += 4) units.push(Number.parseInt(value.slice(index, index + 4), 16));
  if (!units.length) return '';
  units[units.length - 1] = (units[units.length - 1] + amount) & 0xffff;
  return units.map(unit => unit.toString(16).padStart(4, '0')).join('');
}

function cmapKey(code, digits) {
  return code.toString(16).toUpperCase().padStart(Math.ceil(digits / 2) * 2, '0');
}

function parseToUnicode(text) {
  const map = new Map();
  for (const block of text.matchAll(/beginbfchar([\s\S]*?)endbfchar/giu)) {
    for (const pair of block[1].matchAll(/<([0-9a-f]+)>\s*<([0-9a-f]+)>/giu))
      map.set(pair[1].toUpperCase().padStart(Math.ceil(pair[1].length / 2) * 2, '0'), hexToUtf16Be(pair[2]));
  }
  for (const block of text.matchAll(/beginbfrange([\s\S]*?)endbfrange/giu)) {
    const range = /<([0-9a-f]+)>\s*<([0-9a-f]+)>\s*(?:<([0-9a-f]+)>|\[([\s\S]*?)\])/giu;
    for (const match of block[1].matchAll(range)) {
      const low = Number.parseInt(match[1], 16), high = Number.parseInt(match[2], 16);
      if (!Number.isSafeInteger(low) || !Number.isSafeInteger(high) || high < low || high - low > 0xffff) continue;
      if (match[4] !== undefined) {
        const destinations = [...match[4].matchAll(/<([0-9a-f]+)>/giu)].map(row => row[1]);
        for (let offset = 0; offset <= high - low && offset < destinations.length; offset++)
          map.set(cmapKey(low + offset, match[1].length), hexToUtf16Be(destinations[offset]));
      } else {
        for (let offset = 0; offset <= high - low; offset++)
          map.set(cmapKey(low + offset, match[1].length), hexToUtf16Be(incrementUtf16Hex(match[3], offset)));
      }
    }
  }
  return map;
}

function readPdfObjects(buffer) {
  const text = buffer.toString('latin1');
  const headers = [];
  const object = /(?:^|[\r\n])\s*(\d+)\s+(\d+)\s+obj\b/gu;
  let match;
  while ((match = object.exec(text)))
    headers.push({ number: Number(match[1]), start: object.lastIndex });
  const raw = new Map();
  for (let index = 0; index < headers.length; index++) {
    const { number, start } = headers[index];
    const boundary = headers[index + 1]?.start ?? text.length;
    let end = text.indexOf('endobj', start);
    if (end < 0 || end > boundary) end = boundary;
    raw.set(number, { start, body: text.slice(start, end) });
  }
  const objects = new Map();
  for (const [number, row] of raw) {
    let dictionary = row.body;
    let stream;
    const streamIndex = row.body.indexOf('stream');
    if (streamIndex >= 0) {
      dictionary = row.body.slice(0, streamIndex);
      let dataStart = row.start + streamIndex + 6;
      if (text[dataStart] === '\r') dataStart++;
      if (text[dataStart] === '\n') dataStart++;
      const streamEnd = row.body.indexOf('endstream', streamIndex + 6);
      if (streamEnd < 0)
        fail('NOVEL_PDF_STREAM_INVALID', `PDF 对象 ${number} 的流缺少 endstream`);
      const absoluteEnd = row.start + streamEnd;
      const indirect = /\/Length\s+(\d+)\s+(\d+)\s+R\b/u.exec(dictionary);
      const direct = /\/Length\s+(\d+)\b/u.exec(dictionary);
      let dataEnd;
      if (indirect) {
        const lengthBody = raw.get(Number(indirect[1]))?.body;
        const declared = lengthBody === undefined ? undefined : /^\s*(\d+)\s*$/u.exec(lengthBody)?.[1];
        if (declared === undefined)
          fail('NOVEL_PDF_LENGTH_INVALID', `PDF 对象 ${number} 的间接 /Length 对象 ${indirect[1]} 无法读取`);
        dataEnd = dataStart + Number(declared);
      } else if (direct) dataEnd = dataStart + Number(direct[1]);
      else dataEnd = absoluteEnd;
      if (dataEnd > absoluteEnd || dataEnd > buffer.length)
        fail('NOVEL_PDF_STREAM_INVALID', `PDF 对象 ${number} 的流长度与 endstream 不一致`);
      stream = buffer.subarray(dataStart, dataEnd);
    }
    objects.set(number, { body: dictionary, stream });
  }
  return objects;
}

function pdfStreamBytes(object) {
  if (!object?.stream) return null;
  if (/\/Subtype\s*\/Image\b/iu.test(object.body)) return null;
  const filter = /\/Filter\s*(\[[^\]]*\]|\/[A-Za-z0-9]+)/iu.exec(object.body)?.[1] ?? '';
  if (!filter) return object.stream;
  const names = [...filter.matchAll(/\/([A-Za-z0-9]+)/gu)].map(row => row[1]);
  if (names.length > 1)
    fail('NOVEL_PDF_FILTER_UNSUPPORTED', `PDF 流使用了多重过滤器：${names.join(' ')}`);
  if (!names.length || !['FlateDecode', 'Fl'].includes(names[0])) return null;
  try { return inflateSync(object.stream); }
  catch (error) {
    throw Object.assign(new Error('PDF FlateDecode 流无法解压'), {
      code: 'NOVEL_PDF_FLATE_INVALID', cause: error,
    });
  }
}

function pdfBalancedDict(text, start) {
  let index = start, depth = 0;
  while (index < text.length) {
    if (text[index] === '<' && text[index + 1] === '<') { depth++; index += 2; }
    else if (text[index] === '>' && text[index + 1] === '>') {
      depth--; index += 2;
      if (depth === 0) return { body: text.slice(start + 2, index - 2), next: index };
    } else index++;
  }
  fail('NOVEL_PDF_CONTENT_INVALID', 'PDF 字典未闭合');
}

function pdfValueAfter(text, key) {
  const match = new RegExp(`/${key}\\b`, 'iu').exec(text);
  if (!match) return null;
  let index = match.index + match[0].length;
  while (index < text.length && /\s/u.test(text[index])) index++;
  if (text[index] === '<' && text[index + 1] === '<') return { dictionary: pdfBalancedDict(text, index) };
  if (text[index] === '[') {
    const end = text.indexOf(']', index + 1);
    if (end < 0) fail('NOVEL_PDF_CONTENT_INVALID', 'PDF 数组未闭合');
    return { array: text.slice(index + 1, end) };
  }
  const reference = /^(\d+)\s+(\d+)\s+R/u.exec(text.slice(index));
  if (reference) return { reference: Number(reference[1]) };
  return null;
}

function pdfResourceBody(objects, pageBody) {
  let body = pageBody;
  const seen = new Set();
  while (body) {
    const value = pdfValueAfter(body, 'Resources');
    if (value?.dictionary) return value.dictionary.body;
    if (value?.reference !== undefined) return objects.get(value.reference)?.body ?? '';
    const parent = pdfValueAfter(body, 'Parent');
    if (parent?.reference === undefined || seen.has(parent.reference)) return '';
    seen.add(parent.reference);
    body = objects.get(parent.reference)?.body ?? '';
  }
  return '';
}

function pdfFontInfo(objects, reference) {
  const font = objects.get(reference);
  if (!font) fail('NOVEL_PDF_FONT_MISSING', `PDF 字体对象 ${reference} 不存在`);
  const toUnicode = /\/ToUnicode\s+(\d+)\s+0\s+R/iu.exec(font.body)?.[1];
  let cmap = null;
  if (toUnicode) {
    const stream = pdfStreamBytes(objects.get(Number(toUnicode)));
    if (!stream) fail('NOVEL_PDF_CMAP_UNREADABLE', `PDF 字体 ${reference} 的 ToUnicode 无法读取`);
    cmap = parseToUnicode(stream.toString('latin1'));
    if (!cmap.size) fail('NOVEL_PDF_CMAP_EMPTY', `PDF 字体 ${reference} 的 ToUnicode 没有映射`);
  }
  // Identity-H is a CID encoding, not Unicode. Without a ToUnicode map the
  // two-byte codes are glyph ids, so decoding them as UTF-16BE invents text.
  // Only a bare hex string with a UTF-16BE BOM is treated as Unicode text.
  const identityH = /\/Subtype\s*\/Type0\b/iu.test(font.body)
    && /\/Encoding\s*\/(?:Identity-[HV])\b/iu.test(font.body);
  return { cmap, identityH };
}

function pdfPageFonts(objects, pageBody) {
  const resources = pdfResourceBody(objects, pageBody);
  const value = pdfValueAfter(resources, 'Font');
  if (!value) return new Map();
  const body = value.dictionary?.body ?? (value.reference !== undefined ? objects.get(value.reference)?.body : '');
  if (body === undefined) return new Map();
  const fonts = new Map();
  for (const match of body.matchAll(/\/([^\s/<>\[\](){}]+)\s+(\d+)\s+0\s+R/gu))
    fonts.set(match[1], pdfFontInfo(objects, Number(match[2])));
  return fonts;
}

function pdfPageBodies(objects) {
  const pages = [], seen = new Set();
  const walk = reference => {
    if (seen.has(reference)) return;
    seen.add(reference);
    const object = objects.get(reference);
    if (!object) return;
    if (/\/Type\s*\/Page\b/iu.test(object.body) && !/\/Type\s*\/Pages\b/iu.test(object.body)) {
      pages.push(object.body); return;
    }
    const kids = /\/Kids\s*\[([\s\S]*?)\]/iu.exec(object.body)?.[1];
    if (!kids) return;
    for (const row of kids.matchAll(/(\d+)\s+0\s+R/gu)) walk(Number(row[1]));
  };
  for (const object of objects.values()) {
    if (!/\/Type\s*\/Catalog\b/iu.test(object.body)) continue;
    const root = /\/Pages\s+(\d+)\s+0\s+R/iu.exec(object.body)?.[1];
    if (root) walk(Number(root));
  }
  if (!pages.length) {
    for (const object of objects.values())
      if (/\/Type\s*\/Page\b/iu.test(object.body) && !/\/Type\s*\/Pages\b/iu.test(object.body))
        pages.push(object.body);
  }
  return pages;
}

function pdfPageContent(objects, pageBody) {
  const value = pdfValueAfter(pageBody, 'Contents');
  if (!value) return '';
  const references = [];
  if (value.reference !== undefined) references.push(value.reference);
  else if (value.array !== undefined)
    for (const row of value.array.matchAll(/(\d+)\s+0\s+R/gu)) references.push(Number(row[1]));
  return references.map(reference => {
    const object = objects.get(reference);
    if (!object) fail('NOVEL_PDF_CONTENT_MISSING', `PDF 页面内容对象 ${reference} 不存在`);
    const stream = pdfStreamBytes(object);
    if (!stream) fail('NOVEL_PDF_CONTENT_UNREADABLE', `PDF 页面内容对象 ${reference} 无法读取`);
    return stream.toString('latin1');
  }).join('\n');
}

function decodePdfUtf16Be(bytes) {
  let result = '';
  for (let index = 0; index + 1 < bytes.length; index += 2)
    result += String.fromCharCode((bytes[index] << 8) | bytes[index + 1]);
  return result;
}

function decodePdfBytes(bytes, font, hex) {
  if (font?.cmap?.size) {
    const lengths = [...new Set([...font.cmap.keys()].map(key => key.length))].sort((a, b) => b - a);
    let result = '', index = 0;
    while (index < bytes.length) {
      let matched = false;
      for (const length of lengths) {
        if (index + length / 2 > bytes.length) continue;
        const key = bytes.subarray(index, index + length / 2).toString('hex').toUpperCase();
        if (font.cmap.has(key)) {
          result += font.cmap.get(key); index += length / 2; matched = true; break;
        }
      }
      if (!matched)
        fail('NOVEL_PDF_CMAP_UNMAPPED', `PDF 字体码 ${bytes.subarray(index).toString('hex').toUpperCase()} 无法通过 ToUnicode 解码`);
    }
    return result;
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff)
    return decodePdfUtf16Be(bytes.subarray(2));
  if (font?.identityH)
    fail('NOVEL_PDF_FONT_UNMAPPED', 'PDF Identity-H 字体缺少 ToUnicode，CID 不是 Unicode，拒绝输出错字');
  if (bytes.some(byte => byte >= 0x80))
    fail('NOVEL_PDF_FONT_UNMAPPED', 'PDF 字体既无 ToUnicode 也不是 Identity-H，拒绝猜测高字节编码');
  return bytes.toString('latin1');
}

function readPdfLiteral(text, start) {
  let index = start + 1, depth = 1;
  const bytes = [];
  while (index < text.length) {
    const character = text[index++];
    if (character === '\\') {
      const escaped = text[index++];
      if (escaped === 'n') bytes.push(10);
      else if (escaped === 'r') bytes.push(13);
      else if (escaped === 't') bytes.push(9);
      else if (escaped === 'b') bytes.push(8);
      else if (escaped === 'f') bytes.push(12);
      else if (escaped === '\r') { if (text[index] === '\n') index++; }
      else if (escaped === '\n') { /* escaped line continuation */ }
      else if (escaped >= '0' && escaped <= '7') {
        let octal = escaped;
        while (octal.length < 3 && text[index] >= '0' && text[index] <= '7') octal += text[index++];
        bytes.push(Number.parseInt(octal, 8) & 0xff);
      } else bytes.push((escaped ?? '').charCodeAt(0) & 0xff);
    } else if (character === '(') { depth++; bytes.push(40); }
    else if (character === ')') {
      depth--;
      if (depth === 0) break;
      bytes.push(41);
    } else bytes.push(character.charCodeAt(0) & 0xff);
  }
  return { token: { type: 'string', value: Buffer.from(bytes) }, next: index };
}

function readPdfToken(text, start) {
  let index = start;
  while (index < text.length && /\s/u.test(text[index])) index++;
  if (index >= text.length) return null;
  const character = text[index];
  if (character === '%') {
    while (index < text.length && text[index] !== '\n' && text[index] !== '\r') index++;
    return readPdfToken(text, index);
  }
  if (character === '(') return readPdfLiteral(text, index);
  if (character === '<' && text[index + 1] !== '<') {
    const end = text.indexOf('>', index + 1);
    if (end < 0) fail('NOVEL_PDF_CONTENT_INVALID', 'PDF 十六进制字符串未闭合');
    let hex = text.slice(index + 1, end).replace(/\s+/gu, '');
    if (hex.length % 2) hex += '0';
    return { token: { type: 'string', value: Buffer.from(hex, 'hex'), hex: true }, next: end + 1 };
  }
  if (character === '<' && text[index + 1] === '<') {
    let depth = 0;
    while (index < text.length) {
      if (text[index] === '<' && text[index + 1] === '<') { depth++; index += 2; }
      else if (text[index] === '>' && text[index + 1] === '>') {
        depth--; index += 2; if (depth === 0) break;
      } else index++;
    }
    return { token: { type: 'dictionary' }, next: index };
  }
  if (character === '[') {
    index++;
    const values = [];
    while (index < text.length) {
      const next = readPdfToken(text, index);
      if (!next) break;
      index = next.next;
      if (next.token.type === 'delimiter' && next.token.value === ']') break;
      if (next.token.type === 'string' || next.token.type === 'number') values.push(next.token);
    }
    return { token: { type: 'array', value: values }, next: index };
  }
  if (character === ']' || character === ')' || character === '>') {
    return { token: { type: 'delimiter', value: character }, next: index + 1 };
  }
  if (character === '/') {
    index++;
    const begin = index;
    while (index < text.length && !/[\s()<>\[\]{}/%]/u.test(text[index])) index++;
    return { token: { type: 'name', value: text.slice(begin, index) }, next: index };
  }
  const number = /^[+-]?(?:\d+\.?\d*|\.\d+)/u.exec(text.slice(index));
  if (number) return { token: { type: 'number', value: Number(number[0]) }, next: index + number[0].length };
  if (character === "'" || character === '"') return { token: { type: 'operator', value: character }, next: index + 1 };
  const begin = index;
  while (index < text.length && !/[\s()<>\[\]{}/%]/u.test(text[index])) index++;
  if (index === begin) index++;
  return { token: { type: 'operator', value: text.slice(begin, index) }, next: index };
}

function pdfContentText(content, fonts) {
  let index = 0, operands = [], font = null, output = '', inText = false;
  const newline = () => { if (output && !output.endsWith('\n')) output += '\n'; };
  while (index < content.length) {
    const next = readPdfToken(content, index);
    if (!next) break;
    index = next.next;
    const token = next.token;
    if (token.type !== 'operator') { operands.push(token); continue; }
    if (token.value === 'BT') { inText = true; operands = []; font = null; continue; }
    if (token.value === 'ET') {
      if (inText) newline();
      inText = false; operands = []; continue;
    }
    if (!inText) { operands = []; continue; }
    if (token.value === 'Tf' && operands.length >= 2) {
      const name = operands.at(-2);
      if (name.type === 'name') font = name.value;
    } else if (token.value === 'Tj' || token.value === "'" || token.value === '"') {
      if (token.value !== 'Tj') newline();
      const string = [...operands].reverse().find(value => value.type === 'string');
      if (string) output += decodePdfBytes(string.value, fonts.get(font), string.hex);
    } else if (token.value === 'TJ') {
      const array = [...operands].reverse().find(value => value.type === 'array');
      if (array) {
        for (const item of array.value) {
          if (item.type === 'string') output += decodePdfBytes(item.value, fonts.get(font), item.hex);
          else if (item.type === 'number' && item.value <= -120 && !output.endsWith(' ')) output += ' ';
        }
      }
    } else if (token.value === 'Td' || token.value === 'TD' || token.value === 'T*' || token.value === 'Tm') {
      newline();
    }
    operands = [];
  }
  return output;
}

function extractPdf(buffer) {
  if (!buffer.subarray(0, 1024).includes(Buffer.from('%PDF-')))
    fail('NOVEL_PDF_INVALID', 'PDF 缺少 %PDF- 文件头');
  const objects = readPdfObjects(buffer);
  if (!objects.size) fail('NOVEL_PDF_INVALID', 'PDF 没有可读取的对象');
  const pages = pdfPageBodies(objects);
  let output = '';
  if (pages.length) {
    for (const page of pages) {
      const content = pdfPageContent(objects, page);
      if (!/\bBT\b/u.test(content)) continue;
      output += pdfContentText(content, pdfPageFonts(objects, page));
      if (output && !output.endsWith('\n')) output += '\n';
    }
  } else {
    for (const object of objects.values()) {
      const stream = pdfStreamBytes(object);
      if (!stream) continue;
      const content = stream.toString('latin1');
      if (!/\bBT\b/u.test(content)) continue;
      output += pdfContentText(content, new Map());
      if (output && !output.endsWith('\n')) output += '\n';
    }
  }
  return output.split(/\r?\n/u)
    .map(line => line.replace(/\u0000/gu, '').replace(/[ \t]+/gu, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

/**
 * Create the zero-dependency `extractText` hook for createAttachmentStore().
 * Accepts the store's `{ data, name, mime }` and the public `{ buffer, ext }`
 * spelling. Returns `null` for an unsupported format, so the store keeps the
 * original bytes and reports the format as non-text instead of guessing.
 */
export function createNovelTextExtractor() {
  return function extractNovelText(input) {
    const buffer = bytesOf(input);
    const name = typeof input.name === 'string' ? input.name : '';
    const extension = String(input.ext ?? extname(name)).toLowerCase();
    const mime = String(input.mime ?? '').toLowerCase();
    if (extension === '.docx' || mime.includes('wordprocessingml')) return extractDocx(buffer);
    if (extension === '.epub' || mime.includes('epub')) return extractEpub(buffer);
    if (extension === '.pdf' || mime === 'application/pdf' || buffer.subarray(0, 5).toString('latin1') === '%PDF-')
      return extractPdf(buffer);
    return null;
  };
}
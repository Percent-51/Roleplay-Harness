import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, open } from 'node:fs/promises';
import { extname, isAbsolute, join } from 'node:path';
import { isValidBase64 } from '../compatibility/base64.mjs';
import { createFsSandbox } from './fs-sandbox.mjs';
import { fileLeafName, utf8Prefix } from './vendor/file-leaf-name.mjs';
import { publishImmutableFile } from './vendor/immutable-file.mjs';

const ID_PATTERN = /^sha256:([a-f0-9]{64})$/u;
const TEXT_EXTENSIONS = new Set(['.txt', '.md', '.markdown', '.json', '.jsonl', '.csv', '.tsv', '.yaml', '.yml', '.xml', '.html', '.log']);
const MIME = { '.txt': 'text/plain', '.md': 'text/markdown', '.markdown': 'text/markdown', '.json': 'application/json',
  '.jsonl': 'application/x-ndjson', '.csv': 'text/csv', '.tsv': 'text/tab-separated-values', '.yaml': 'text/yaml', '.yml': 'text/yaml',
  '.xml': 'application/xml', '.html': 'text/html', '.log': 'text/plain', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif', '.webp': 'image/webp', '.zip': 'application/zip', '.pdf': 'application/pdf',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' };
const HEADING = /^(?:第([零〇一二三四五六七八九十百千万亿两\d]+)([章卷回节])(?:\s|[：:、.．]|$)?|\s*(#{1,6})\s+)(.*)$/u;
const failure = (code, message) => Object.assign(new Error(message), { code });

async function readRange(handle, start, length) {
  const bytes = Buffer.alloc(length);
  let offset = 0;
  while (offset < length) {
    const result = await handle.read(bytes, offset, length - offset, start + offset);
    if (!result.bytesRead) throw failure('ATTACHMENT_READ_FAILED', '附件读取期间被截断，原行索引不再匹配');
    offset += result.bytesRead;
  }
  return bytes;
}

function attachmentKey(id) {
  const match = ID_PATTERN.exec(id);
  if (!match) throw Object.assign(failure('INVALID_ATTACHMENT_REF', '请提供本会话摄入后返回的 attachmentId（可先调用 list_attachments 查看）'), { recoverableTool: true });
  return match[1];
}

function decodeText(bytes, encoding) {
  if (encoding && !['utf8', 'utf-8', 'gb18030', 'gbk', 'GBK', 'GB18030'].includes(encoding))
    throw failure('ATTACHMENT_ENCODING_UNSUPPORTED', `不支持文本编码 ${encoding}`);
  const candidates = encoding ? [encoding.toLowerCase() === 'gbk' ? 'gb18030' : encoding.toLowerCase()] : ['utf-8', 'gb18030'];
  let original;
  for (const candidate of candidates) {
    try { return { text: new TextDecoder(candidate, { fatal: true, ignoreBOM: true }).decode(bytes), sourceEncoding: candidate === 'utf8' ? 'utf-8' : candidate }; }
    catch (error) { original ??= error; }
  }
  throw Object.assign(original, { code: 'ATTACHMENT_DECODE_FAILED' });
}

function binaryMime(bytes) {
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png';
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'image/jpeg';
  if (/^GIF8[79]a$/u.test(bytes.subarray(0, 6).toString('ascii'))) return 'image/gif';
  if (bytes.subarray(0, 4).toString('ascii') === '%PDF') return 'application/pdf';
  if (bytes[0] === 80 && bytes[1] === 75 && [3, 5, 7].includes(bytes[2])) return 'application/zip';
  if (bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
}

function textIndex(bytes) {
  const lineOffsets = [0];
  for (let index = 0; index < bytes.length; index++) {
    if (bytes[index] === 13) {
      if (bytes[index + 1] === 10) index++;
      lineOffsets.push(index + 1);
    } else if (bytes[index] === 10) lineOffsets.push(index + 1);
  }
  const chapters = [];
  let volume;
  for (let index = 0; index < lineOffsets.length; index++) {
    const text = bytes.subarray(lineOffsets[index], lineOffsets[index + 1] ?? bytes.length).toString('utf8').trim();
    const match = HEADING.exec(text);
    if (!match) continue;
    const chapter = chapters.length + 1, kind = match[2] ?? 'markdown';
    const row = { chapter, title: text, kind, startLine: index + 1, endLine: lineOffsets.length,
      ...(match[1] ? { number: match[1] } : { level: match[3].length }), ...(volume ? { volume } : {}) };
    if (chapters.length) chapters.at(-1).endLine = index;
    if (kind === '卷') { volume = chapter; delete row.volume; }
    chapters.push(row);
  }
  return { lineCount: lineOffsets.length, lineOffsets, chapters };
}

async function incoming(input) {
  if (Buffer.isBuffer(input) || input instanceof Uint8Array) return { bytes: Buffer.from(input), name: 'file' };
  if (typeof input === 'string') input = { path: input };
  if (!input || typeof input !== 'object') throw failure('ATTACHMENT_INPUT_INVALID', '附件须为路径、字节或文本');
  if (input.path !== undefined) {
    if (typeof input.path !== 'string' || !isAbsolute(input.path)) throw failure('ATTACHMENT_INPUT_INVALID', '附件源路径须为绝对路径');
    return { ...input, name: input.name ?? input.path, bytes: await readFile(input.path) };
  }
  if (input.buffer !== undefined || input.data instanceof Uint8Array || input.content instanceof Uint8Array) {
    const data = input.buffer ?? input.data ?? input.content;
    if (!(data instanceof Uint8Array)) throw failure('ATTACHMENT_INPUT_INVALID', 'buffer 须为 Buffer 或 Uint8Array');
    return { ...input, bytes: Buffer.from(data) };
  }
  if (input.base64 !== undefined || input.encoding === 'base64') {
    const data = input.base64 ?? input.content;
    if (!isValidBase64(data))
      throw failure('ATTACHMENT_INPUT_INVALID', 'base64 附件须为完整标准 base64 字符串');
    return { ...input, encoding: undefined, bytes: Buffer.from(data, 'base64') };
  }
  const text = input.text ?? input.content;
  if (typeof text !== 'string') throw failure('ATTACHMENT_INPUT_INVALID', '附件缺少 path、buffer、base64 或文本 content');
  return { ...input, encoding: 'utf-8', bytes: Buffer.from(text, 'utf8'), textInput: true };
}

/** Session-owned immutable files, with normalized UTF-8 text and durable line/chapter indexes. */
export function createAttachmentStore({ root, extractText } = {}) {
  const sandbox = createFsSandbox({ root });
  if (extractText !== undefined && typeof extractText !== 'function') throw new TypeError('extractText must be a function');
  const paths = async id => {
    const digest = attachmentKey(id), directory = join('files', digest.slice(0, 2), digest);
    return { directory, metadata: join(directory, 'metadata.json'), content: join(directory, 'content'), index: join(directory, 'index.json'), extracted: join(directory, 'extracted.txt') };
  };
  const get = async id => {
    const row = await paths(id);
    try { return JSON.parse(await readFile(await sandbox.resolve(row.metadata), 'utf8')); }
    catch (error) { if (error.code === 'ENOENT') throw failure('ATTACHMENT_NOT_FOUND', '附件不在当前会话作用域'); throw error; }
  };
  const readIndex = async id => {
    const metadata = await get(id);
    if (!metadata.textReadable) throw failure('ATTACHMENT_TEXT_UNSUPPORTED', `附件 ${metadata.name} 已保存；此格式需要宿主提供文字提取器`);
    const row = await paths(id), index = JSON.parse(await readFile(await sandbox.resolve(row.index), 'utf8'));
    return { metadata, row, index };
  };
  const readLines = async (id, { startLine = 1, endLine, chapter } = {}) => {
    const { metadata, row, index } = await readIndex(id);
    let selected;
    if (chapter !== undefined) {
      if (!Number.isSafeInteger(chapter) || chapter < 1 || !index.chapters[chapter - 1]) throw failure('ATTACHMENT_CHAPTER_INVALID', '章节号须为 doc_outline 返回的 chapter');
      selected = index.chapters[chapter - 1]; startLine = selected.startLine; endLine = selected.endLine;
    }
    endLine ??= Math.min(index.lineCount, startLine + 199);
    if (Number.isSafeInteger(startLine) && Number.isSafeInteger(endLine) && startLine >= 1 && startLine <= index.lineCount && endLine > index.lineCount) {
      endLine = index.lineCount;
    }
    if (!Number.isSafeInteger(startLine) || !Number.isSafeInteger(endLine) || startLine < 1 || startLine > index.lineCount || endLine < startLine)
      throw Object.assign(failure('ATTACHMENT_LINE_RANGE_INVALID', `行区间须在 1–${index.lineCount} 之内`), { recoverableTool: true });
    const start = index.lineOffsets[startLine - 1], end = index.lineOffsets[endLine] ?? (metadata.extractedSize ?? metadata.size);
    const handle = await open(await sandbox.resolve(metadata.extracted ? row.extracted : row.content), 'r');
    let bytes;
    try { bytes = await readRange(handle, start, end - start); }
    finally { await handle.close(); }
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    return { attachmentId: id, name: metadata.name, startLine, endLine, lineCount: index.lineCount,
      ...(selected ? { chapter: selected.chapter, title: selected.title } : {}), text,
      lines: text.split(/\r\n|\n|\r/u).slice(0, endLine - startLine + 1).map((line, index) => ({ number: startLine + index, text: line })),
      nextLine: endLine < index.lineCount ? endLine + 1 : null };
  };
  return Object.freeze({
    root: sandbox.root,
    async ingest(input) {
      if (input?.attachmentId !== undefined) return get(input.attachmentId);
      const source = await incoming(input), name = fileLeafName(source.name), extension = extname(name).toLowerCase();
      const detected = binaryMime(source.bytes), mime = extension === '.docx' && detected === 'application/zip' ? MIME[extension] : detected ?? MIME[extension] ?? 'application/octet-stream';
      let bytes = source.bytes, text, sourceEncoding = null, extracted;
      const declaredText = source.textInput || TEXT_EXTENSIONS.has(extension) || source.encoding !== undefined;
      const possibleText = !detected && !MIME[extension] && !source.bytes.some(byte => byte < 32 && ![9, 10, 13].includes(byte));
      if (declaredText || possibleText) {
        let decoded;
        try { decoded = decodeText(source.bytes, declaredText ? source.encoding : 'utf-8'); }
        catch (error) { if (declaredText) throw error; }
        if (decoded) {
          text = decoded.text; sourceEncoding = decoded.sourceEncoding; bytes = Buffer.from(text, 'utf8');
        }
      }
      if (text === undefined && extractText) {
        const result = await extractText({ data: source.bytes, name, mime });
        if (result !== undefined && result !== null) {
          text = typeof result === 'string' ? result : result.text;
          if (typeof text !== 'string') throw failure('ATTACHMENT_EXTRACT_INVALID', '文字提取器须返回文本或 { text }');
          extracted = Buffer.from(text, 'utf8');
        }
      }
      const sha256 = createHash('sha256').update(bytes).digest('hex'), attachmentId = `sha256:${sha256}`, row = await paths(attachmentId);
      const index = text === undefined ? undefined : textIndex(extracted ?? bytes);
      const size = bytes.length, metadata = { attachmentId, name, size, bytes: size, mime: text !== undefined && !detected && mime === 'application/octet-stream' ? 'text/plain' : mime,
        sha256, encoding: text !== undefined ? 'utf-8' : null, sourceEncoding, sourceSize: source.bytes.length,
        lineCount: index?.lineCount ?? 0, chapterCount: index?.chapters.length ?? 0, textReadable: text !== undefined,
        ...(extracted ? { extracted: true, extractedSize: extracted.length } : {}),
        summary: `${name}；${size} 字节${index ? `；${index.lineCount} 行，${index.chapters.length} 个章节标题；使用 doc_outline / fs_read / fs_grep 按需读取` : '；二进制附件'}`,
        ...(text !== undefined && (extracted ?? bytes).length <= 4096 ? { preview: utf8Prefix(text, 4096) } : {}) };
      await mkdir(await sandbox.resolve(row.directory, { allowMissing: true }), { recursive: true, mode: 0o700 });
      await publishImmutableFile(await sandbox.resolve(row.content, { allowMissing: true }), bytes);
      if (extracted) await publishImmutableFile(await sandbox.resolve(row.extracted, { allowMissing: true }), extracted);
      if (index) await publishImmutableFile(await sandbox.resolve(row.index, { allowMissing: true }), JSON.stringify(index));
      await publishImmutableFile(await sandbox.resolve(row.metadata, { allowMissing: true }), JSON.stringify(metadata));
      return get(attachmentId);
    },
    get,
    async list() {
      const base = await sandbox.resolve('files', { allowMissing: true });
      let prefixes;
      try { prefixes = await readdir(base, { withFileTypes: true }); }
      catch (error) { if (error.code === 'ENOENT') return []; throw error; }
      const rows = [];
      for (const prefix of prefixes.filter(entry => entry.isDirectory() && /^[a-f0-9]{2}$/u.test(entry.name))) {
        const directory = await sandbox.resolve(join('files', prefix.name));
        for (const entry of await readdir(directory, { withFileTypes: true }))
          if (entry.isDirectory() && /^[a-f0-9]{64}$/u.test(entry.name)) rows.push(await get(`sha256:${entry.name}`));
      }
      return rows;
    },
    async readText(id) {
      const { metadata, row } = await readIndex(id);
      return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await readFile(await sandbox.resolve(metadata.extracted ? row.extracted : row.content)));
    },
    async outline(id) { const { index } = await readIndex(id); return index.chapters; },
    readLines,
    async *iterateLines(id) {
      const { metadata, row, index } = await readIndex(id);
      const handle = await open(await sandbox.resolve(metadata.extracted ? row.extracted : row.content), 'r');
      try {
        for (let startLine = 1; startLine <= index.lineCount; startLine += 1024) {
          const endLine = Math.min(startLine + 1023, index.lineCount), start = index.lineOffsets[startLine - 1], end = index.lineOffsets[endLine] ?? (metadata.extractedSize ?? metadata.size);
          const bytes = await readRange(handle, start, end - start);
          const text = bytes.toString('utf8'), lines = text.split(/\r\n|\n|\r/u);
          for (let index = 0; index <= endLine - startLine; index++) yield { number: startLine + index, text: lines[index] };
        }
      } finally { await handle.close(); }
    },
  });
}

import { randomUUID } from 'node:crypto';
import { open, mkdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { createFsSandbox } from './fs-sandbox.mjs';
import { encodeSegment } from './vendor/spill-segment.mjs';
import { fileLeafName, utf8Prefix } from './vendor/file-leaf-name.mjs';

export const DEFAULT_SPILL_THRESHOLD_BYTES = 10 * 1024;
const ID_PATTERN = /^spill:([a-f0-9-]{36})$/u;
const invalid = message => Object.assign(new Error(message), { code: 'SPILL_INPUT_INVALID', recoverableTool: true });
const continuationByte = byte => (byte & 0xc0) === 0x80;

/** Oversized tool results become private artifacts, never an inline fallback after a write failure. */
export function createSpillStore({ root, thresholdBytes = DEFAULT_SPILL_THRESHOLD_BYTES } = {}) {
  const sandbox = createFsSandbox({ root });
  if (!Number.isSafeInteger(thresholdBytes) || thresholdBytes < 512) throw new TypeError('Spill threshold must be at least 512 bytes');
  const saveText = async ({ content, suggestedName = 'tool-result.txt', owner, source } = {}) => {
    if (typeof content !== 'string') throw invalid('溢出内容须为文本');
    const id = randomUUID(), spillId = `spill:${id}`;
    const directory = join('objects', id), name = utf8Prefix(encodeSegment(fileLeafName(suggestedName)), 150);
    await mkdir(await sandbox.resolve(directory, { allowMissing: true }), { recursive: true, mode: 0o700 });
    const handle = await open(await sandbox.resolve(join(directory, 'content.txt'), { allowMissing: true }), 'wx', 0o600);
    try { await handle.writeFile(content, 'utf8'); await handle.sync(); } finally { await handle.close(); }
    return { spillId, locator: spillId, bytes: Buffer.byteLength(content, 'utf8'), name,
      ...(owner ? { owner } : {}), ...(source ? { source } : {}),
      retrievalHint: `使用 read_spill({ spillId: '${spillId}', offset: 0, limit: 4096 }) 续读；随后使用 nextOffset` };
  };
  return Object.freeze({
    root: sandbox.root, thresholdBytes, saveText,
    async guard(value, { toolName = 'tool' } = {}) {
      const wireText = JSON.stringify(value) ?? 'null';
      if (Buffer.byteLength(wireText, 'utf8') <= thresholdBytes) return value;
      const text = typeof value === 'string' ? value : wireText;
      const saved = await saveText({ content: text, suggestedName: `${toolName}.txt` });
      const previewBudget = Math.min(1024, Math.floor(thresholdBytes / 8));
      const result = { spilled: true, spillId: saved.spillId, bytes: saved.bytes, encoding: typeof value === 'string' ? 'utf-8' : 'utf-8-json',
        summary: '', retrievalHint: saved.retrievalHint };
      const available = thresholdBytes - Buffer.byteLength(JSON.stringify(result), 'utf8');
      // JSON can expand a control byte to six ASCII bytes; reserve against
      // the same serialization used by the tool transport, including metadata.
      result.summary = utf8Prefix(text, Math.min(previewBudget, Math.max(0, Math.floor(available / 6))));
      return result;
    },
    async read({ spillId, offset = 0, limit = 4096 } = {}) {
      const match = ID_PATTERN.exec(spillId);
      if (!match) throw invalid('请提供当前会话返回的 spillId');
      if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1) throw invalid('offset 须为非负整数，limit 须为正整数');
      // A text page is re-encoded inside JSON by the Agent transport. Six bytes
      // per source byte covers escaped control characters, plus the envelope.
      const maximum = Math.max(1, Math.min(8192, Math.max(1024, thresholdBytes - 1024)));
      limit = Math.min(limit, maximum);
      let target;
      try { target = await sandbox.resolve(join('objects', match[1], 'content.txt')); }
      catch (error) { if (error.code === 'ENOENT') throw Object.assign(new Error('溢出文件不在当前会话作用域'), { code: 'SPILL_NOT_FOUND', recoverableTool: true }); throw error; }
      const totalBytes = (await stat(target)).size;
      if (offset > totalBytes) throw invalid(`offset 超出溢出文件 ${totalBytes} 字节`);
      const handle = await open(target, 'r');
      let bytes, readBytes;
      try {
        bytes = Buffer.alloc(Math.min(limit + 4, totalBytes - offset));
        readBytes = (await handle.read(bytes, 0, bytes.length, offset)).bytesRead;
      } finally { await handle.close(); }
      bytes = bytes.subarray(0, readBytes);
      if (bytes.length && continuationByte(bytes[0])) throw invalid('offset 必须使用上一页返回的 nextOffset，不能位于 UTF-8 字符中间');
      let end = Math.min(limit, bytes.length);
      while (end > 0 && end < bytes.length && continuationByte(bytes[end])) end--;
      if (end === 0 && bytes.length) { end = 1; while (end < bytes.length && continuationByte(bytes[end])) end++; }
      const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
      let text = decoder.decode(bytes.subarray(0, end));
      let page = { spillId, offset, limit, text, bytes: end, totalBytes, nextOffset: offset + end < totalBytes ? offset + end : null };
      while (end > 1 && Buffer.byteLength(JSON.stringify(page), 'utf8') > thresholdBytes) {
        end = Math.max(1, Math.floor(end * 0.7));
        while (end > 0 && end < bytes.length && continuationByte(bytes[end])) end--;
        if (end === 0 && bytes.length) { end = 1; while (end < bytes.length && continuationByte(bytes[end])) end++; }
        text = decoder.decode(bytes.subarray(0, end));
        page = { spillId, offset, limit, text, bytes: end, totalBytes, nextOffset: offset + end < totalBytes ? offset + end : null };
      }
      return page;
    },
  });
}

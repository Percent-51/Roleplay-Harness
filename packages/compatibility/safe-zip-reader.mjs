import { crc32, inflateRawSync } from 'node:zlib';

const fail = (code, message) => Object.assign(new Error(message), { code });
export const PORTABLE_ZIP_LIMITS = Object.freeze({ maxArchiveBytes: 64 * 1024 * 1024,
  maxEntryBytes: 16 * 1024 * 1024, maxTotalBytes: 128 * 1024 * 1024, maxEntries: 4096, maxRatio: 100 });
export function limitsFor(options = {}) {
  const limits = { ...PORTABLE_ZIP_LIMITS, ...options };
  for (const [key, value] of Object.entries(limits)) {
    if (!Object.hasOwn(PORTABLE_ZIP_LIMITS, key) || !Number.isSafeInteger(value) || value < 1)
      throw fail('ZIP_LIMIT', 'ZIP 限制必须是已知的正整数配置');
  }
  return limits;
}
export function relativeId(value, directory = false) {
  if (typeof value !== 'string' || !value || value.length > 512 || /[\\:%?#<>"|*\x00-\x1f\x7f]/.test(value) || value.startsWith('/'))
    throw fail('ZIP_PATH', '包内路径不是安全相对标识');
  const id = directory && value.endsWith('/') ? value.slice(0, -1) : value;
  if (id.split('/').some(part => !part || part === '.' || part === '..' || /[. ]$/.test(part) ||
    /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part))) throw fail('ZIP_PATH', '包内路径包含非法分量');
  return id;
}
export function utf8(bytes) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { throw fail('PORTABLE_ENCODING', '载荷不是有效 UTF-8'); }
}
export const snapshotPath = /^works\/[^/]+\/snapshot\.json$/;
const snapshotLimit = 96 * 1024 * 1024;

export function readSafeZip(input, options = {}) {
  return readZip(input, options, false);
}

/** ZIP parser implemented from the container layout, with no third-party source. */
export function readZip(input, options, portable, owned = false) {
  const limits = limitsFor(options);
  if (!(input instanceof Uint8Array)) throw fail('ZIP_INPUT', 'ZIP 输入必须是字节');
  // Only an internally assembled archive may lend slices to its entries.
  const bytes = owned && Buffer.isBuffer(input) ? input : Buffer.from(input);
  if (bytes.length < 22 || bytes.length > limits.maxArchiveBytes) throw fail('ZIP_LIMIT', 'ZIP 输入大小不在限制内');
  let eocd = -1;
  for (let offset = bytes.length - 22; offset >= Math.max(0, bytes.length - 65557); offset--) {
    if (bytes.readUInt32LE(offset) === 0x06054b50 && offset + 22 + bytes.readUInt16LE(offset + 20) === bytes.length) { eocd = offset; break; }
  }
  if (eocd < 0) throw fail('ZIP_STRUCTURE', 'ZIP 缺少完整结束记录');
  const count = bytes.readUInt16LE(eocd + 10), centralSize = bytes.readUInt32LE(eocd + 12), centralOffset = bytes.readUInt32LE(eocd + 16);
  if (bytes.readUInt16LE(eocd + 4) || bytes.readUInt16LE(eocd + 6) || bytes.readUInt16LE(eocd + 8) !== count ||
    count === 65535 || centralSize === 0xffffffff || centralOffset === 0xffffffff) throw fail('ZIP_UNSUPPORTED', '不支持多卷或 ZIP64');
  if (count > limits.maxEntries) throw fail('ZIP_LIMIT', 'ZIP 条目数量超限');
  if (centralOffset + centralSize !== eocd) throw fail('ZIP_STRUCTURE', 'ZIP 中央目录边界无效');
  const names = new Set(), spans = [], entries = [];
  let offset = centralOffset, total = 0;
  function extraFields(start, size) {
    const end = start + size;
    while (start < end) {
      if (start + 4 > end) throw fail('ZIP_STRUCTURE', 'ZIP 扩展字段被截断');
      const type = bytes.readUInt16LE(start), length = bytes.readUInt16LE(start + 2);
      if ([0x0001, 0x7075, 0x9901].includes(type)) throw fail('ZIP_UNSUPPORTED', '不支持 ZIP64、替代路径或加密扩展');
      start += 4 + length;
      if (start > end) throw fail('ZIP_STRUCTURE', 'ZIP 扩展字段越界');
    }
  }
  for (let index = 0; index < count; index++) {
    if (offset + 46 > eocd || bytes.readUInt32LE(offset) !== 0x02014b50) throw fail('ZIP_STRUCTURE', 'ZIP 中央目录条目被截断');
    const flags = bytes.readUInt16LE(offset + 8), method = bytes.readUInt16LE(offset + 10), expectedCrc = bytes.readUInt32LE(offset + 16);
    const packed = bytes.readUInt32LE(offset + 20), size = bytes.readUInt32LE(offset + 24);
    const nameLength = bytes.readUInt16LE(offset + 28), extraLength = bytes.readUInt16LE(offset + 30), commentLength = bytes.readUInt16LE(offset + 32);
    const localOffset = bytes.readUInt32LE(offset + 42), end = offset + 46 + nameLength + extraLength + commentLength;
    if (end > eocd || !nameLength) throw fail('ZIP_STRUCTURE', 'ZIP 中央目录字段越界');
    if (flags & ~0x080e || ![0, 8].includes(method) || bytes.readUInt16LE(offset + 34) ||
      [packed, size, localOffset].includes(0xffffffff)) throw fail('ZIP_UNSUPPORTED', '不支持加密或此 ZIP 编码');
    const rawName = bytes.subarray(offset + 46, offset + 46 + nameLength);
    if (!(flags & 0x0800) && rawName.some(byte => byte > 127)) throw fail('ZIP_UNSUPPORTED', '非 ASCII 文件名必须声明 UTF-8');
    const name = utf8(rawName), isDirectory = name.endsWith('/'), id = relativeId(name, isDirectory), folded = id.toLowerCase();
    if (names.has(folded)) throw fail('ZIP_PATH', 'ZIP 存在重复或大小写碰撞条目');
    names.add(folded);
    const mode = bytes.readUInt32LE(offset + 38) >>> 16;
    if (mode && ![0, 0x8000, 0x4000].includes(mode & 0xf000) || isDirectory && size !== 0)
      throw fail('ZIP_PATH', 'ZIP 不允许链接或特殊文件');
    const maxEntry = portable && !Object.hasOwn(options ?? {}, 'maxEntryBytes') && snapshotPath.test(id)
      ? snapshotLimit : limits.maxEntryBytes;
    if (size > maxEntry || (total += size) > limits.maxTotalBytes || size > Math.max(1, packed) * limits.maxRatio)
      throw fail('ZIP_LIMIT', 'ZIP 解压大小或膨胀率超限');
    extraFields(offset + 46 + nameLength, extraLength);
    if (localOffset + 30 > centralOffset || bytes.readUInt32LE(localOffset) !== 0x04034b50) throw fail('ZIP_STRUCTURE', 'ZIP 本地条目头无效');
    const localNameLength = bytes.readUInt16LE(localOffset + 26), localExtraLength = bytes.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength, dataEnd = dataStart + packed;
    if (dataEnd > centralOffset || localNameLength !== nameLength || !bytes.subarray(localOffset + 30, localOffset + 30 + nameLength).equals(rawName) ||
      bytes.readUInt16LE(localOffset + 6) !== flags || bytes.readUInt16LE(localOffset + 8) !== method)
      throw fail('ZIP_STRUCTURE', 'ZIP 中央目录与本地条目不一致');
    extraFields(localOffset + 30 + localNameLength, localExtraLength);
    let spanEnd = dataEnd;
    if (flags & 8) {
      let descriptor = dataEnd;
      if (descriptor + 4 <= centralOffset && bytes.readUInt32LE(descriptor) === 0x08074b50) descriptor += 4;
      if (descriptor + 12 > centralOffset || bytes.readUInt32LE(descriptor) !== expectedCrc ||
        bytes.readUInt32LE(descriptor + 4) !== packed || bytes.readUInt32LE(descriptor + 8) !== size)
        throw fail('ZIP_STRUCTURE', 'ZIP 数据描述符不一致');
      spanEnd = descriptor + 12;
    } else if (bytes.readUInt32LE(localOffset + 14) !== expectedCrc || bytes.readUInt32LE(localOffset + 18) !== packed || bytes.readUInt32LE(localOffset + 22) !== size)
      throw fail('ZIP_STRUCTURE', 'ZIP 本地大小或校验和不一致');
    let content;
    if (method === 0) content = owned ? bytes.subarray(dataStart, dataEnd) : Buffer.from(bytes.subarray(dataStart, dataEnd));
    else {
      try {
        const result = inflateRawSync(bytes.subarray(dataStart, dataEnd), { maxOutputLength: Math.max(1, size), info: true });
        if (result.engine.bytesWritten !== packed) throw fail('ZIP_STRUCTURE', 'ZIP 压缩流含尾随数据');
        content = result.buffer;
      } catch (error) { if (error.code === 'ZIP_STRUCTURE') throw error; throw fail('ZIP_DEFLATE', 'ZIP 压缩流损坏或超限'); }
    }
    if (content.length !== size || crc32(content) !== expectedCrc) throw fail('ZIP_INTEGRITY', 'ZIP 内容大小或 CRC32 不匹配');
    spans.push([localOffset, spanEnd]);
    if (!isDirectory) entries.push({ id, bytes: content });
    offset = end;
  }
  spans.sort((a, b) => a[0] - b[0]);
  let consumed = 0;
  for (const [start, end] of spans) { if (start !== consumed) throw fail('ZIP_STRUCTURE', 'ZIP 条目重叠或含未声明数据'); consumed = end; }
  if (offset !== eocd || consumed !== centralOffset) throw fail('ZIP_STRUCTURE', 'ZIP 含未声明条目或前缀数据');
  const fileNames = new Set(entries.map(entry => entry.id.toLowerCase()));
  for (const name of names) {
    const parts = name.split('/'); parts.pop();
    while (parts.length) {
      if (fileNames.has(parts.join('/'))) throw fail('ZIP_PATH', 'ZIP 文件与目录路径冲突');
      parts.pop();
    }
  }
  return entries;
}

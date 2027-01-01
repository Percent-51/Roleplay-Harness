// SPDX-License-Identifier: AGPL-3.0
// Original ZIP32/PNG streaming implementation. Split carrier concept: ElecKoi
// contributors, studio 2.1.336 (see lw-nextgen-contract.md for provenance).
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { link, lstat, mkdir, mkdtempDisposable, open, opendir, realpath, rename } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, extname, isAbsolute, join, relative, resolve, toNamespacedPath } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { crc32, createDeflateRaw, createInflateRaw } from 'node:zlib';
import { relativeId, utf8 } from '../../compatibility/safe-zip-reader.mjs';

const MiB = 1024 * 1024;
export const SLICE_BYTES = 4 * MiB;
export const PACKAGE_LIMITS = Object.freeze({ maxBytes: 128 * MiB, maxEntries: 4096,
  maxTotal: 256 * MiB, maxEntry: 96 * MiB, maxText: 8 * MiB, maxRatio: 100,
  maxCoverPixels: 16 * MiB, maxChunks: 8192 });
const signature = Buffer.from('89504e470d0a1a0a', 'hex');
const textFile = /\.(?:json|txt|md|html?|css|m?js|svg|geojson)$/i;
const format = 'rph-package/v1';
function check(valid, message, code = 'PACKAGE_INVALID') {
  if (!valid) throw Object.assign(new Error(message), { code });
}
function limit(valid) { check(valid, '作品包容量、文件数或膨胀率超限', 'PACKAGE_LIMIT'); }
function budget(options) {
  for (const [key, value] of Object.entries(options ?? {})) {
    limit(Object.hasOwn(PACKAGE_LIMITS, key) && Number.isSafeInteger(value) && value > 0 && value <= PACKAGE_LIMITS[key]);
  }
  return { ...PACKAGE_LIMITS, ...options };
}
function inventory(limits) {
  let total = 0, count = 0;
  const paths = new Map();
  return (name, size) => {
    const parts = relativeId(name).split('/');
    check(parts.length <= 64 && name.normalize('NFC') === name, '作品包路径过深或未规范化');
    let path = '';
    for (const part of parts) {
      path = path ? path + '/' + part : part;
      const key = path.toUpperCase();
      const directory = path !== name;
      check(!paths.has(key) || (directory && paths.get(key) === path), '作品包内有重复路径或目录冲突', 'ZIP_PATH');
      paths.set(key, directory ? path : null);
    }
    total += size;
    limit(++count <= limits.maxEntries && total <= limits.maxTotal && size <= limits.maxEntry &&
      (!textFile.test(name) || size <= limits.maxText));
  };
}
async function readAt(file, position, length) {
  const bytes = Buffer.allocUnsafe(length);
  let n = 0;
  while (n < length) {
    const { bytesRead } = await file.read(bytes, n, length - n, position + n);
    check(bytesRead, '作品包被截断');
    n += bytesRead;
  }
  return bytes;
}
async function writeAt(file, position, bytes) {
  let n = 0;
  while (n < bytes.length) {
    const { bytesWritten } = await file.write(bytes, n, bytes.length - n, position + n);
    check(bytesWritten, '写入作品包失败');
    n += bytesWritten;
  }
}
async function* blocks(file, pos, length) {
  while (length) {
    const bytes = await readAt(file, pos, Math.min(65536, length));
    yield bytes;
    pos += bytes.length;
    length -= bytes.length;
  }
}
async function digest(file, length) {
  const hash = createHash('sha256');
  for await (const data of blocks(file, 0, length)) hash.update(data);
  return hash.digest('hex');
}

// Fixed ZIP profile: local headers and central entries agree byte for byte.
function header(row, central) {
  const name = Buffer.from(row.name);
  const base = central ? 6 : 4;
  const h = Buffer.alloc(central ? 46 : 30);
  h.writeUInt32LE(central ? 0x02014b50 : 0x04034b50);
  if (central) {
    h.writeUInt16LE(20, 4);
    h.writeUInt32LE(row.offset, 42);
  }
  h.writeUInt16LE(20, base);
  h.writeUInt16LE(0x800, base + 2);
  h.writeUInt16LE(row.method, base + 4);
  h.writeUInt16LE(33, base + 8); // 1980-01-01
  h.writeUInt32LE(row.crc, base + 10);
  h.writeUInt32LE(row.packed, base + 14);
  h.writeUInt32LE(row.size, base + 18);
  h.writeUInt16LE(name.length, base + 22);
  return Buffer.concat([h, name]);
}
export async function inspectRphDirectory(source, options) {
  const limits = budget(options);
  const accept = inventory(limits), rows = [];
  async function visit(prefix) {
    for await (const entry of await opendir(join(source, prefix))) {
      const name = prefix + entry.name;
      const stat = await lstat(join(source, name));
      check(stat.isFile() || stat.isDirectory(), '作品目录不接受链接或特殊文件', 'ZIP_PATH');
      if (stat.isDirectory()) {
        check(name.split('/').length < 64, '作品目录过深');
        await visit(relativeId(name) + '/');
      } else {
        accept(name, stat.size);
        rows.push({ name, size: stat.size });
      }
    }
  }
  await visit('');
  check(rows.some(r => r.name === 'work.json'), '缺少 work.json');
  rows.sort((a, b) => a.name < b.name ? -1 : 1);
  return rows;
}
async function writeZip(source, output, limits) {
  const rows = await inspectRphDirectory(source, limits);
  let pos = 0;
  const append = async data => {
    limit(pos + data.length <= limits.maxBytes);
    await writeAt(output, pos, data);
    pos += data.length;
  };
  for (const row of rows) {
    row.offset = pos;
    const start = pos + 30 + Buffer.byteLength(row.name);
    async function encode(method) {
      pos = start;
      row.method = method;
      row.crc = 0;
      let read = 0;
      async function* measured() {
        for await (const bytes of createReadStream(join(source, row.name))) {
          read += bytes.length;
          check(read <= row.size, '打包期间文件发生变化');
          row.crc = crc32(bytes, row.crc);
          yield bytes;
        }
      }
      await pipeline(measured(), ...(method ? [createDeflateRaw()] : []), async stream => {
        for await (const bytes of stream) await append(bytes);
      });
      check(read === row.size, '打包期间文件发生变化');
      row.packed = pos - start;
    }
    await encode(textFile.test(row.name) && row.size > 64 ? 8 : 0);
    if (row.method && (row.packed >= row.size || row.size > row.packed * limits.maxRatio)) await encode(0);
    await writeAt(output, row.offset, header(row, false));
  }
  const central = pos;
  for (const row of rows) await append(header(row, true));
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(rows.length, 8);
  end.writeUInt16LE(rows.length, 10);
  end.writeUInt32LE(pos - central, 12);
  end.writeUInt32LE(central, 16);
  await append(end);
  await output.truncate(pos);
  return { format, archiveBytes: pos, sliceCount: Math.ceil(pos / SLICE_BYTES), packageRevision: await digest(output, pos) };
}
async function readDirectory(file, size, limits) {
  check(size >= 22, 'ZIP 尾缺失');
  const end = await readAt(file, size - 22, 22);
  const count = end.readUInt16LE(10), central = end.readUInt32LE(16);
  check(end.readUInt32LE() === 0x06054b50 && !end.readUInt32LE(4) && end.readUInt16LE(8) === count &&
    central + end.readUInt32LE(12) === size - 22 && !end.readUInt16LE(20), 'ZIP 目录边界无效');
  limit(count <= limits.maxEntries);
  const accept = inventory(limits), entries = [];
  let cursor = central, offset = 0;
  for (let i = 0; i < count; i++) {
    const h = await readAt(file, cursor, 46);
    const len = h.readUInt16LE(28);
    check(len > 0 && len <= 2048 && h.readUInt32LE() === 0x02014b50, 'ZIP 目录条目无效');
    const name = utf8(await readAt(file, cursor + 46, len));
    const row = { name, method: h.readUInt16LE(10), crc: h.readUInt32LE(16), packed: h.readUInt32LE(20),
      size: h.readUInt32LE(24), offset, start: offset + 30 + len };
    accept(name, row.size);
    limit(row.size <= Math.max(1, row.packed) * limits.maxRatio);
    check((row.method === 0 && row.packed === row.size || row.method === 8 && textFile.test(name)) &&
      header(row, true).subarray(0, 46).equals(h), '不支持的 ZIP 编码、属性或目录偏移');
    check(row.start + row.packed <= central && (await readAt(file, offset, 30 + len)).equals(header(row, false)),
      'ZIP 文件头与目录不一致');
    entries.push(row);
    cursor += 46 + len;
    offset = row.start + row.packed;
  }
  check(cursor === size - 22 && offset === central && entries.some(e => e.name === 'work.json'), '作品包缺少入口或有未声明区域');
  return entries;
}
async function extract(file, row, dest) {
  const decoder = row.method ? createInflateRaw() : null;
  let size = 0, crc = 0;
  async function* verify(stream) {
    for await (const bytes of stream) {
      size += bytes.length;
      limit(size <= row.size);
      crc = crc32(bytes, crc);
      yield bytes;
    }
    check(size === row.size && crc === row.crc && (!decoder || decoder.bytesWritten === row.packed), 'ZIP 条目长度或 CRC 不符');
  }
  if (dest) await mkdir(dirname(join(dest, row.name)), { recursive: true });
  const sink = dest ? createWriteStream(join(dest, row.name), { flags: 'wx' }) : async stream => {
    for await (const _ of stream) { /* inspect verifies without retaining files */ }
  };
  await pipeline(blocks(file, row.start, row.packed), ...(decoder ? [decoder] : []), verify, sink);
}

function uint(value) {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(value);
  return b;
}
async function* chunk(type, length, source) {
  const tag = Buffer.from(type);
  yield uint(length);
  yield tag;
  let crc = crc32(tag);
  for await (const data of source) {
    crc = crc32(data, crc);
    yield data;
  }
  yield uint(crc);
}
async function* carrier(cover, zip, info) {
  const end = (await cover.stat()).size - 12;
  yield* blocks(cover, 0, end);
  const json = Buffer.from(JSON.stringify(info));
  yield* chunk('rpHD', json.length, [json]);
  for (let i = 0; i < info.sliceCount; i++) {
    const start = i * SLICE_BYTES, len = Math.min(SLICE_BYTES, info.archiveBytes - start);
    async function* slice() {
      yield uint(i);
      yield* blocks(zip, start, len);
    }
    yield* chunk('rpBD', len + 4, slice());
  }
  yield* blocks(cover, end, 12);
}
async function parsePng(file, limits, { cover = false, headerOnly = false, zip } = {}) {
  const size = (await file.stat()).size;
  limit(size <= limits.maxBytes);
  check((await readAt(file, 0, 8)).equals(signature), 'PNG 签名错误');
  let pos = 8, sawImage = false, index = 0, written = 0, info, count = 0;
  while (pos + 12 <= size) {
    limit(++count <= limits.maxChunks);
    const h = await readAt(file, pos, 8);
    const len = h.readUInt32BE(), type = h.toString('latin1', 4);
    check(pos + len + 12 <= size && /^[A-Za-z]{4}$/.test(type) && (pos === 8 ? type === 'IHDR' && len === 13 : type !== 'IHDR'), 'PNG 块无效');
    if (type === 'IHDR') {
      const dims = await readAt(file, pos + 8, 8);
      const pixels = dims.readUInt32BE() * dims.readUInt32BE(4);
      limit(pixels > 0 && pixels <= limits.maxCoverPixels);
    }
    if (type === 'IDAT' && len) sawImage = true;
    if (type === 'IEND') check(len === 0 && pos + 12 === size && sawImage, '封面不完整');
    if (info) check(type === 'rpBD' || type === 'IEND', '作品分片必须连续');
    let crc = crc32(h.subarray(4));
    if (type === 'rpHD') {
      check(!cover && sawImage && !info && len <= 65536, '预检头重复或过大');
      const json = await readAt(file, pos + 8, len);
      crc = crc32(json, crc);
      info = JSON.parse(utf8(json));
      check(info?.format === format && Number.isSafeInteger(info.archiveBytes) && info.archiveBytes > 0 &&
        info.archiveBytes <= limits.maxBytes && info.sliceCount === Math.ceil(info.archiveBytes / SLICE_BYTES) &&
        /^[a-f0-9]{64}$/.test(info.packageRevision), '预检头内容错误');
    } else if (type === 'rpBD') {
      check(info && index < info.sliceCount && len === Math.min(SLICE_BYTES, info.archiveBytes - written) + 4,
        '作品分片大小不符');
      const id = await readAt(file, pos + 8, 4);
      check(id.readUInt32BE() === index++, '作品分片顺序错误');
      crc = crc32(id, crc);
      for await (const data of blocks(file, pos + 12, len - 4)) {
        crc = crc32(data, crc);
        await writeAt(zip, written, data);
        written += data.length;
      }
    } else if (!headerOnly) {
      for await (const data of blocks(file, pos + 8, len)) crc = crc32(data, crc);
    }
    if (!headerOnly || info) check(crc === (await readAt(file, pos + len + 8, 4)).readUInt32BE(), 'PNG 块 CRC 不符');
    if (headerOnly && info) return info;
    if (type === 'IEND') {
      check(cover || info && index === info.sliceCount && written === info.archiveBytes, '没有完整作品载荷，请发送原始文件');
      return cover ? count : info;
    }
    pos += len + 12;
  }
  check(false, 'PNG 被截断');
}
export async function readPackageHeader(path) {
  await using file = await open(path, 'r');
  return await parsePng(file, PACKAGE_LIMITS, { headerOnly: true });
}
export async function packRphPackage({ sourceDir, output, cover, limits: options }) {
  const limits = budget(options);
  const root = await realpath(sourceDir), dir = await realpath(dirname(resolve(output)));
  const rel = relative(root, dir);
  check(isAbsolute(rel) || rel === '..' || /^\.\.[/\\]/.test(rel), '输出目录不能位于作品工程内');
  const png = extname(output).toLowerCase() === '.png';
  check(png ? Boolean(cover) : extname(output).toLowerCase() === '.rphpack', '需要独立作品包或带封面的 PNG');
  await using staging = await mkdtempDisposable(toNamespacedPath(join(dir, '.export-')));
  const archive = join(staging.path, 'payload.zip');
  await using zip = await open(archive, 'wx+');
  const info = await writeZip(root, zip, limits);
  const result = png ? join(staging.path, 'card.png') : archive;
  if (png) {
    await using image = await open(cover, 'r');
    const chunks = await parsePng(image, limits, { cover: true });
    limit(chunks + 1 + info.sliceCount <= limits.maxChunks);
    const overhead = 12 + Buffer.byteLength(JSON.stringify(info)) + info.sliceCount * 16;
    limit((await image.stat()).size + overhead + info.archiveBytes <= limits.maxBytes);
    await pipeline(carrier(image, zip, info), createWriteStream(result, { flags: 'wx' }));
  }
  await link(result, output); // exclusive publication; never truncate a previous export
  return info;
}
async function unpack(source, options, install) {
  const limits = budget(options.limits);
  const root = install ? await realpath(options.root) : tmpdir();
  await using staging = await mkdtempDisposable(toNamespacedPath(join(root, '.import-')));
  const upload = join(staging.path, 'upload');
  let received = 0;
  await pipeline(typeof source === 'string' ? createReadStream(source) : source, async function* (stream) {
    for await (const data of stream) {
      check(data instanceof Uint8Array, '需要二进制上传');
      received += data.byteLength;
      limit(received <= limits.maxBytes);
      yield data;
    }
  }, createWriteStream(upload, { flags: 'wx' }));
  await using input = await open(upload, 'r');
  const png = (await readAt(input, 0, 8)).equals(signature);
  await using extracted = png ? await open(join(staging.path, 'payload.zip'), 'wx+') : null;
  const info = png ? await parsePng(input, limits, { zip: extracted }) : null;
  const zip = extracted ?? input, size = (await zip.stat()).size;
  const packageRevision = await digest(zip, size);
  check(!info || info.packageRevision === packageRevision, '作品载荷与封面摘要不符');
  if (install) check(options.expectedRevision === packageRevision, '请重新体检并确认此修订', 'PACKAGE_REVISION');
  const entries = await readDirectory(zip, size, limits);
  const dest = install ? join(staging.path, 'tree') : null;
  for (const row of entries) await extract(zip, row, dest);
  const result = { format, packageRevision, archiveBytes: size, bytes: received,
    totalBytes: entries.reduce((sum, row) => sum + row.size, 0), entries: entries.length };
  if (install) {
    if (options.validate) await options.validate(dest);
    result.directory = join(root, packageRevision);
    await rename(dest, result.directory);
  }
  return result;
}
export const inspectRphPackage = (source, options = {}) => unpack(source, options, false);
export const installRphPackage = (source, options) => unpack(source, options, true);

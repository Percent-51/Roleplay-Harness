// PNG 载体块级读写 @2（r3 返修 F3/F4：Adam7 全量像素结构 + 按 IHDR/Adam7 期望长度约束解压）。
// 作品块为私有块 `rpWK`：r=ancillary、p=private、W=保留位(大写)、K=unsafe-to-copy。
// 旧试验块 `wORK` 明确拒绝（E_PNG_LEGACY_CHUNK），不静默降级为普通图片，也不自动迁移。
// 注入作品块时原样保留所有非作品块（含 IDAT 与未知 ancillary），不改可见图像数据；导出后自检剥离等原字节。
// 图像校验（validatePngImage）：
//   - 解析 IHDR 后、解压前先按 IHDR/Adam7 计算期望原始像素流字节数（安全整数校验）；
//   - 以 maxOutputLength=expected 约束 inflate，超界在完整展开前拒绝（F4），不做无界先展开；
//   - 非交错逐行 / 交错按 Adam7 七 pass 逐行校验 filter 0..4 与总长度（F3），合法交错 PNG 仍通过。
import { crc32, inflateSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import {
  CarrierError, ERR, PNG_SIGNATURE, PNG_WORK_CHUNK, PNG_LEGACY_WORK_CHUNKS, toBuffer,
} from './contract.mjs';

const CHUNK_TYPE = /^[A-Za-z]{4}$/;
const MAX_CHUNK_LENGTH = 0x7fffffff;
const CRITICAL_KNOWN = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND']);
const CHANNELS = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
const VALID_DEPTHS = {
  0: [1, 2, 4, 8, 16],
  2: [8, 16],
  3: [1, 2, 4, 8],
  4: [8, 16],
  6: [8, 16],
};

// Adam7 七 pass（PNG 规范）：x0/y0 为 pass 内第一个像素的 0-based 坐标，dx/dy 为像素步长。
// passWidth  = width  <= x0 ? 0 : ceil((width  - x0) / dx)
// passHeight = height <= y0 ? 0 : ceil((height - y0) / dy)
// 空 pass 不占任何字节；每行字节 = 1（filter）+ ceil(passWidth * channels * bitDepth / 8)。
const ADAM7_PASSES = Object.freeze([
  { pass: 1, x0: 0, y0: 0, dx: 8, dy: 8 },
  { pass: 2, x0: 4, y0: 0, dx: 8, dy: 8 },
  { pass: 3, x0: 0, y0: 4, dx: 4, dy: 8 },
  { pass: 4, x0: 2, y0: 0, dx: 4, dy: 4 },
  { pass: 5, x0: 0, y0: 2, dx: 2, dy: 4 },
  { pass: 6, x0: 1, y0: 0, dx: 2, dy: 2 },
  { pass: 7, x0: 0, y0: 1, dx: 1, dy: 2 },
]);

const MAX_SAFE = Number.MAX_SAFE_INTEGER;

function serializeChunk(type, data) {
  const out = Buffer.allocUnsafe(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'latin1');
  data.copy(out, 8);
  const crc = crc32(out.subarray(4, 8 + data.length)) >>> 0;
  out.writeUInt32BE(crc, 8 + data.length);
  return out;
}

function sha256OfIdat(chunks) {
  const hash = createHash('sha256');
  for (const chunk of chunks) hash.update(chunk.data);
  return hash.digest('hex');
}

function validateIhdr(data) {
  if (data.length !== 13) throw new CarrierError(ERR.PNG_STRUCTURE, 'IHDR must be 13 bytes');
  const width = data.readUInt32BE(0);
  const height = data.readUInt32BE(4);
  const bitDepth = data[8];
  const colorType = data[9];
  const compression = data[10];
  const filter = data[11];
  const interlace = data[12];
  if (width < 1 || width > MAX_CHUNK_LENGTH || height < 1 || height > MAX_CHUNK_LENGTH) {
    throw new CarrierError(ERR.PNG_STRUCTURE, `invalid IHDR dimensions ${width}x${height}`);
  }
  if (!(colorType in CHANNELS)) throw new CarrierError(ERR.PNG_STRUCTURE, `invalid IHDR colorType ${colorType}`);
  if (!VALID_DEPTHS[colorType].includes(bitDepth)) {
    throw new CarrierError(ERR.PNG_STRUCTURE, `invalid IHDR bitDepth ${bitDepth} for colorType ${colorType}`);
  }
  if (compression !== 0) throw new CarrierError(ERR.PNG_STRUCTURE, `invalid IHDR compression ${compression}`);
  if (filter !== 0) throw new CarrierError(ERR.PNG_STRUCTURE, `invalid IHDR filter method ${filter}`);
  if (interlace !== 0 && interlace !== 1) throw new CarrierError(ERR.PNG_STRUCTURE, `invalid IHDR interlace ${interlace}`);
  return { width, height, bitDepth, colorType, compression, filter, interlace };
}

/** 严格解析 PNG 结构（签名/块长度/CRC/IHDR 参数/IDAT 连续/IEND 结束/未知 critical）。 */
export function parsePng(input) {
  const bytes = toBuffer(input);
  if (bytes.length < PNG_SIGNATURE.length) throw new CarrierError(ERR.NOT_PNG, 'shorter than PNG signature');
  if (!bytes.subarray(0, 8).equals(PNG_SIGNATURE)) throw new CarrierError(ERR.NOT_PNG, 'PNG signature mismatch');
  const chunks = [];
  let offset = 8;
  let ihdr = null;
  let seenIdat = false;
  let idatClosed = false;
  let seenPlte = false;
  let iend = false;
  while (offset < bytes.length) {
    if (offset + 12 > bytes.length) throw new CarrierError(ERR.PNG_TRUNCATED, `truncated chunk header at ${offset}`);
    const length = bytes.readUInt32BE(offset);
    if (length > MAX_CHUNK_LENGTH) throw new CarrierError(ERR.PNG_STRUCTURE, `chunk length ${length} exceeds PNG limit`);
    const type = bytes.toString('latin1', offset + 4, offset + 8);
    if (!CHUNK_TYPE.test(type)) throw new CarrierError(ERR.PNG_STRUCTURE, `invalid chunk type at ${offset}`);
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    const crcEnd = dataEnd + 4;
    if (crcEnd > bytes.length) throw new CarrierError(ERR.PNG_TRUNCATED, `chunk ${type} exceeds file length`);
    const data = bytes.subarray(dataStart, dataEnd);
    const declaredCrc = bytes.readUInt32BE(dataEnd);
    const actualCrc = crc32(bytes.subarray(offset + 4, dataEnd)) >>> 0;
    if (declaredCrc !== actualCrc) {
      throw new CarrierError(ERR.PNG_CRC, `chunk ${type} crc ${declaredCrc} != ${actualCrc}`, { type, offset });
    }
    // 结构/顺序规则
    if (chunks.length === 0) {
      if (type !== 'IHDR') throw new CarrierError(ERR.PNG_STRUCTURE, 'first chunk must be IHDR');
      ihdr = validateIhdr(data);
    } else if (type === 'IHDR') {
      throw new CarrierError(ERR.PNG_STRUCTURE, 'duplicate IHDR chunk');
    }
    if (type === 'PLTE') {
      if (seenIdat) throw new CarrierError(ERR.PNG_STRUCTURE, 'PLTE after IDAT');
      seenPlte = true;
    }
    if (type === 'IDAT') {
      if (idatClosed) throw new CarrierError(ERR.PNG_STRUCTURE, 'IDAT chunks must be consecutive');
      seenIdat = true;
    } else if (seenIdat && type !== 'IEND') {
      idatClosed = true;
    }
    if (!CRITICAL_KNOWN.has(type) && type[0] === type[0].toUpperCase()) {
      throw new CarrierError(ERR.PNG_STRUCTURE, `unknown critical PNG chunk ${type}`);
    }
    if (type === 'IEND') {
      if (data.length !== 0) throw new CarrierError(ERR.PNG_STRUCTURE, 'IEND must be empty');
      iend = true;
      chunks.push({ type, data, crc: declaredCrc, offset });
      offset = crcEnd;
      break;
    }
    chunks.push({ type, data, crc: declaredCrc, offset });
    offset = crcEnd;
  }
  if (!iend) throw new CarrierError(ERR.PNG_STRUCTURE, 'PNG has no terminating IEND');
  if (offset < bytes.length) throw new CarrierError(ERR.PNG_TRAILING, `trailing bytes after IEND (${bytes.length - offset})`);
  if (!seenIdat) throw new CarrierError(ERR.PNG_STRUCTURE, 'PNG has no IDAT image data');
  if (ihdr.colorType === 3 && !seenPlte) throw new CarrierError(ERR.PNG_STRUCTURE, 'colorType 3 requires PLTE');
  const idatChunks = chunks.filter((chunk) => chunk.type === 'IDAT');
  const image = {
    width: ihdr.width,
    height: ihdr.height,
    bitDepth: ihdr.bitDepth,
    colorType: ihdr.colorType,
    interlace: ihdr.interlace,
    idatChunks: idatChunks.length,
    idatSha256: sha256OfIdat(idatChunks),
  };
  return { bytes, chunks, image, ihdr };
}

function checkedAdd(a, b, label) {
  if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b) || a < 0 || b < 0) {
    throw new CarrierError(ERR.PNG_IMAGE, `${label}: operands are not non-negative safe integers (${a} + ${b})`);
  }
  const sum = a + b;
  if (!Number.isSafeInteger(sum)) {
    throw new CarrierError(ERR.PNG_IMAGE,
      `${label}: exceeds Number.MAX_SAFE_INTEGER (${a} + ${b}); refusing unbounded PNG image length`);
  }
  return sum;
}

function checkedMul(a, b, label) {
  if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b) || a < 0 || b < 0) {
    throw new CarrierError(ERR.PNG_IMAGE, `${label}: operands are not non-negative safe integers (${a} * ${b})`);
  }
  if (a === 0 || b === 0) return 0;
  if (a > Math.floor(MAX_SAFE / b) || !Number.isSafeInteger(a * b)) {
    throw new CarrierError(ERR.PNG_IMAGE,
      `${label}: exceeds Number.MAX_SAFE_INTEGER (${a} * ${b}); refusing unbounded PNG image length`);
  }
  return a * b;
}

/**
 * 按 IHDR/Adam7 计算期望原始像素流长度（解压前、有界）。
 * 非交错 = height * (1 + ceil(width*channels*bitDepth/8))；
 * 交错 = 七个 pass 的 passHeight * (1 + ceil(passWidth*channels*bitDepth/8)) 之和，空 pass 跳过。
 * 所有中间乘积/加和做安全整数校验；溢出或非安全 → E_PNG_IMAGE（解压前拒绝，不静默）。
 */
function pixelLayout(ihdr) {
  const channels = CHANNELS[ihdr.colorType];
  const bitsPerPixel = checkedMul(channels, ihdr.bitDepth, 'PNG bits per pixel');
  if (ihdr.interlace === 0) {
    const rowBits = checkedMul(ihdr.width, bitsPerPixel, 'PNG scanline bits');
    const rowBytes = 1 + Math.ceil(rowBits / 8);
    const pixelBytes = checkedMul(ihdr.height, rowBytes, 'PNG pixel stream bytes');
    return {
      bitsPerPixel,
      pixelBytes,
      passes: [{ pass: 0, width: ihdr.width, height: ihdr.height, bytes: pixelBytes, rowBytes }],
    };
  }
  let pixelBytes = 0;
  const passes = [];
  for (const spec of ADAM7_PASSES) {
    const passWidth = ihdr.width <= spec.x0 ? 0 : Math.ceil((ihdr.width - spec.x0) / spec.dx);
    const passHeight = ihdr.height <= spec.y0 ? 0 : Math.ceil((ihdr.height - spec.y0) / spec.dy);
    if (passWidth === 0 || passHeight === 0) {
      passes.push({ pass: spec.pass, width: passWidth, height: passHeight, bytes: 0, rowBytes: 0 });
      continue;
    }
    const rowBits = checkedMul(passWidth, bitsPerPixel, `Adam7 pass ${spec.pass} scanline bits`);
    const rowBytes = 1 + Math.ceil(rowBits / 8);
    const bytes = checkedMul(passHeight, rowBytes, `Adam7 pass ${spec.pass} bytes`);
    pixelBytes = checkedAdd(pixelBytes, bytes, 'Adam7 pixel stream bytes');
    passes.push({ pass: spec.pass, width: passWidth, height: passHeight, bytes, rowBytes });
  }
  return { bitsPerPixel, pixelBytes, passes };
}

function validateFilters(raw, ihdr, layout) {
  if (ihdr.interlace === 0) {
    const { bytes: pixelBytes, rowBytes } = layout.passes[0];
    for (let row = 0; row < ihdr.height; row += 1) {
      const filterByte = raw[row * rowBytes];
      if (filterByte > 4) {
        throw new CarrierError(ERR.PNG_IMAGE, `invalid scanline filter ${filterByte} at row ${row}`, { row, filterByte });
      }
    }
    return pixelBytes;
  }
  let offset = 0;
  for (const entry of layout.passes) {
    if (entry.bytes === 0) continue;
    for (let row = 0; row < entry.height; row += 1) {
      const filterByte = raw[offset];
      if (filterByte > 4) {
        throw new CarrierError(ERR.PNG_IMAGE,
          `invalid scanline filter ${filterByte} at Adam7 pass ${entry.pass} row ${row}`,
          { pass: entry.pass, row, filterByte });
      }
      offset += entry.rowBytes;
    }
  }
  if (offset !== raw.length) {
    throw new CarrierError(ERR.PNG_IMAGE,
      `Adam7 pass structure consumed ${offset} bytes != pixel stream ${raw.length} bytes`,
      { expectedBytes: raw.length, consumedBytes: offset });
  }
  return offset;
}

/**
 * 真实图像数据校验（F3/F4 返修）：
 * 1) 解析 IHDR 后、解压前按 IHDR/Adam7 计算准确期望原始像素流长度（安全整数校验）；
 * 2) 用期望长度作为 inflate 的 maxOutputLength，超界在完整展开前 E_PNG_IMAGE；
 * 3) 非交错逐行 / 交错按七 pass 逐行校验 filter 0..4，总长严格等于期望长度。
 * @param {Buffer|Uint8Array|string} input PNG 字节
 * @param {{inflate?: (data: Buffer, options: {maxOutputLength: number}) => Buffer}} [options]
 *        inflate 可注入（默认 node:zlib inflateSync）；注入实现仍会收到 maxOutputLength。
 */
export function validatePngImage(input, options = {}) {
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    throw new CarrierError(ERR.INPUT, 'validatePngImage options must be an object');
  }
  const inflate = options.inflate === undefined ? inflateSync : options.inflate;
  if (typeof inflate !== 'function') throw new CarrierError(ERR.INPUT, 'validatePngImage options.inflate must be a function');
  const parsed = parsePng(input);
  const { width, height, bitDepth, colorType, interlace } = parsed.ihdr;
  const channels = CHANNELS[colorType];
  const bytesPerPixel = Math.ceil((channels * bitDepth) / 8);
  const layout = pixelLayout(parsed.ihdr);
  const expected = layout.pixelBytes;
  const idatData = Buffer.concat(parsed.chunks.filter((chunk) => chunk.type === 'IDAT').map((chunk) => chunk.data));
  let raw;
  try {
    raw = inflate(idatData, { maxOutputLength: expected });
  } catch (error) {
    const reason = error && (error.code || error.message) ? (error.code || error.message) : String(error);
    throw new CarrierError(ERR.PNG_IMAGE,
      `PNG image IDAT inflate rejected (bounded by IHDR/Adam7 expected ${expected} bytes): ${reason}`,
      { expectedBytes: expected, maxOutputLength: expected, cause: (error && error.code) || null });
  }
  if (!Buffer.isBuffer(raw)) {
    if (raw instanceof Uint8Array) raw = Buffer.from(raw);
    else throw new CarrierError(ERR.PNG_IMAGE, 'injected inflate must return bytes', { expectedBytes: expected });
  }
  if (raw.length !== expected) {
    throw new CarrierError(ERR.PNG_IMAGE,
      `pixel stream ${raw.length} bytes != expected ${expected} bytes (bounded by IHDR/Adam7)`,
      { expectedBytes: expected, maxOutputLength: expected, actualBytes: raw.length });
  }
  const pixelBytes = validateFilters(raw, parsed.ihdr, layout);
  return {
    valid: true,
    width,
    height,
    bitDepth,
    colorType,
    interlace,
    bytesPerPixel,
    pixelBytes,
    idatSha256: parsed.image.idatSha256,
    idatChunks: parsed.image.idatChunks,
    passes: layout.passes.map(({ pass, width: passWidth, height: passHeight, bytes }) => ({
      pass, width: passWidth, height: passHeight, bytes,
    })),
  };
}

/**
 * 提取作品载荷。返回 {kind:'png-carrier'|'ordinary-image', image, strippedBytes, payload, chunk}。
 * 旧试验块存在 → E_PNG_LEGACY_CHUNK（明确边界）；多个 rpWK → E_PNG_DUPLICATE_PAYLOAD。
 */
export function inspectPng(input) {
  const parsed = parsePng(input);
  const legacy = parsed.chunks.filter((chunk) => PNG_LEGACY_WORK_CHUNKS.includes(chunk.type));
  if (legacy.length > 0) {
    throw new CarrierError(ERR.PNG_LEGACY_CHUNK,
      `PNG contains legacy trial work chunk ${legacy[0].type}; rph-work-carrier@2 uses private chunk ${PNG_WORK_CHUNK}. Re-export from the work source (no auto-migration)`,
      { legacyChunks: legacy.map((chunk) => chunk.type) });
  }
  const workChunks = parsed.chunks.filter((chunk) => chunk.type === PNG_WORK_CHUNK);
  if (workChunks.length > 1) {
    throw new CarrierError(ERR.PNG_DUPLICATE_PAYLOAD, `PNG has ${workChunks.length} ${PNG_WORK_CHUNK} work chunks`);
  }
  if (workChunks.length === 0) {
    return { kind: 'ordinary-image', image: parsed.image, parsed, strippedBytes: parsed.bytes, payload: null, chunk: null };
  }
  const work = workChunks[0];
  if (work.offset <= 8) throw new CarrierError(ERR.PNG_STRUCTURE, 'work chunk must appear after IHDR');
  const stripped = Buffer.concat([
    PNG_SIGNATURE,
    ...parsed.chunks.filter((chunk) => chunk.type !== PNG_WORK_CHUNK).map((chunk) => serializeChunk(chunk.type, chunk.data)),
  ]);
  return {
    kind: 'png-carrier',
    image: parsed.image,
    parsed,
    strippedBytes: stripped,
    payload: Buffer.from(work.data),
    chunk: { type: work.type, length: work.data.length },
  };
}

/** 把载荷注入合法 plain PNG（IEND 之前的私有 rpWK 单块），其余块字节保真。 */
export function injectWorkChunk(input, payload) {
  const base = toBuffer(input);
  const inspected = inspectPng(base);
  if (inspected.kind !== 'ordinary-image') {
    throw new CarrierError(ERR.PNG_DUPLICATE_PAYLOAD, 'base PNG already contains a work payload');
  }
  validatePngImage(base);
  const workChunk = serializeChunk(PNG_WORK_CHUNK, toBuffer(payload));
  const pieces = [PNG_SIGNATURE];
  for (const chunk of inspected.parsed.chunks) {
    if (chunk.type === 'IEND') {
      pieces.push(workChunk, serializeChunk('IEND', Buffer.alloc(0)));
      break;
    }
    pieces.push(serializeChunk(chunk.type, chunk.data));
  }
  const bytes = Buffer.concat(pieces);
  const stripped = Buffer.concat([
    PNG_SIGNATURE,
    ...inspected.parsed.chunks.map((chunk) => serializeChunk(chunk.type, chunk.data)),
  ]);
  if (!stripped.equals(base)) {
    throw new CarrierError(ERR.COVER_INVALID, 'PNG serialization changed visible image bytes');
  }
  return { bytes, image: inspected.image, strippedBytes: stripped, chunk: { type: PNG_WORK_CHUNK, length: workChunk.length - 12 } };
}

export { PNG_WORK_CHUNK };

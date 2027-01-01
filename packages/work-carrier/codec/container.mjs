// 版本化载荷容器 v2（PNG 与独立归档共用同一份字节格式）。
// 布局（与 @1 二进制相同，版本号=2，清单语义为 @2）：
//   'RPHW' | version u8 | flags u8 | reserved u16 | manifestLen u32 | bodyLen u32
//   manifest canonical JSON (utf8) | [compLen u32 | rawLen u32 | deflateRaw(entryBytes)] * N
//   'ENDP' | crc32 u32  （crc 覆盖 header+body）
// 关键顺序：先解析清单并做**声明期**路径/版本/文件集合/预算校验，再按声明受限解压；
// 不会先无限制展开条目再查预算。只做数据编解码，不解压到目录、不执行内容。
import { deflateRawSync, inflateRawSync, crc32 } from 'node:zlib';
import {
  CarrierError, ERR, HEADER_BYTES, TRAILER_BYTES, PAYLOAD_MAGIC, PAYLOAD_TRAILER,
  PAYLOAD_VERSION, canonicalJson, sha256Hex, toBuffer,
} from './contract.mjs';
import { validateManifestDeclarations, validateDecodedFiles } from './manifest.mjs';

const DEFLATE_OPTIONS = { level: 9, memLevel: 9, windowBits: 15 };

/** 编码：manifest 已严格校验；entries 为 [{path, bytes, declaredBytes}]，顺序与 manifest.entries 一致。 */
export function encodePayload(manifest, entries) {
  if (entries.length !== manifest.entries.length) {
    throw new CarrierError(ERR.PAYLOAD_LENGTH, 'entry table does not match manifest entries');
  }
  const manifestJson = Buffer.from(canonicalJson(manifest), 'utf8');
  const blocks = [];
  let rawTotal = 0;
  for (const entry of entries) {
    const raw = toBuffer(entry.bytes);
    if (raw.length !== entry.declaredBytes) {
      throw new CarrierError(ERR.ENTRY_SIZE, `entry ${entry.path} raw length ${raw.length} != declared ${entry.declaredBytes}`);
    }
    const compressed = deflateRawSync(raw, DEFLATE_OPTIONS);
    const block = Buffer.allocUnsafe(8 + compressed.length);
    block.writeUInt32BE(compressed.length, 0);
    block.writeUInt32BE(raw.length, 4);
    compressed.copy(block, 8);
    blocks.push(block);
    rawTotal += raw.length;
  }
  if (rawTotal !== manifest.totalBytes) {
    throw new CarrierError(ERR.PAYLOAD_LENGTH, `raw total ${rawTotal} != manifest.totalBytes ${manifest.totalBytes}`);
  }
  const bodyLength = manifestJson.length + blocks.reduce((sum, block) => sum + block.length, 0);
  const header = Buffer.alloc(HEADER_BYTES);
  header.write(PAYLOAD_MAGIC, 0, 'latin1');
  header[4] = PAYLOAD_VERSION;
  header[5] = 0; // flags: 无额外编码
  header.writeUInt16BE(0, 6);
  header.writeUInt32BE(manifestJson.length, 8);
  header.writeUInt32BE(bodyLength, 12);
  const body = Buffer.concat([manifestJson, ...blocks]);
  const withoutCrc = Buffer.concat([header, body, Buffer.from(PAYLOAD_TRAILER, 'latin1')]);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(withoutCrc) >>> 0, 0);
  return Buffer.concat([withoutCrc, checksum]);
}

/**
 * 解码：严格校验 header/长度/CRC → 解析清单 → 声明期校验（路径/扩展闭包/预算，未解压）
 * → 按声明 rawLen 受限解压（maxOutputLength=声明长度）→ 逐文件身份校验。
 * @returns {manifest, manifestBytes, declarations, entries, table, payloadLength}
 */
export function decodePayload(input, budget) {
  const bytes = toBuffer(input);
  if (bytes.length < HEADER_BYTES + TRAILER_BYTES) {
    throw new CarrierError(ERR.PAYLOAD_TRUNCATED, `payload shorter than header+trailer (${bytes.length})`);
  }
  if (bytes.toString('latin1', 0, 4) !== PAYLOAD_MAGIC) {
    throw new CarrierError(ERR.PAYLOAD_MAGIC, 'missing RPHW payload magic');
  }
  const version = bytes[4];
  if (version !== PAYLOAD_VERSION) {
    throw new CarrierError(ERR.PAYLOAD_VERSION,
      `unsupported payload version ${version} (this carrier reads version ${PAYLOAD_VERSION}; @1 trial artifacts are not auto-migrated)`);
  }
  const flags = bytes[5];
  const reserved = bytes.readUInt16BE(6);
  if (flags !== 0 || reserved !== 0) {
    throw new CarrierError(ERR.PAYLOAD_VERSION, `unsupported payload flags=${flags} reserved=${reserved}`);
  }
  const manifestLength = bytes.readUInt32BE(8);
  const bodyLength = bytes.readUInt32BE(12);
  const expectedTotal = HEADER_BYTES + bodyLength + TRAILER_BYTES;
  if (bytes.length !== expectedTotal) {
    throw new CarrierError(ERR.PAYLOAD_LENGTH,
      `payload length ${bytes.length} != declared ${expectedTotal}`, { actual: bytes.length, expected: expectedTotal });
  }
  if (manifestLength > bodyLength || manifestLength < 2) {
    throw new CarrierError(ERR.PAYLOAD_LENGTH, `invalid manifestLength ${manifestLength} bodyLength ${bodyLength}`);
  }
  if (budget && budget.maxManifestBytes !== null && manifestLength > budget.maxManifestBytes) {
    throw new CarrierError(ERR.BUDGET_MANIFEST,
      `manifest ${manifestLength} bytes exceeds host policy ${budget.maxManifestBytes}`,
      { resource: 'manifestBytes', actual: manifestLength, limit: budget.maxManifestBytes });
  }
  const trailerStart = HEADER_BYTES + bodyLength;
  if (bytes.toString('latin1', trailerStart, trailerStart + 4) !== PAYLOAD_TRAILER) {
    throw new CarrierError(ERR.PAYLOAD_TRUNCATED, 'missing ENDP trailer');
  }
  const declaredCrc = bytes.readUInt32BE(trailerStart + 4);
  const actualCrc = crc32(bytes.subarray(0, trailerStart + 4)) >>> 0;
  if (declaredCrc !== actualCrc) {
    throw new CarrierError(ERR.PAYLOAD_CRC, `payload crc32 ${declaredCrc} != ${actualCrc}`);
  }
  const manifestBytes = bytes.subarray(HEADER_BYTES, HEADER_BYTES + manifestLength);
  let manifest;
  try {
    manifest = JSON.parse(manifestBytes.toString('utf8'));
  } catch (error) {
    throw new CarrierError(ERR.MANIFEST_JSON, `manifest is not valid JSON: ${error.message}`);
  }
  // ① 声明期校验：路径/版本/文件集合/扩展闭包/预算全部在解压前完成。
  const declarations = validateManifestDeclarations(manifest, budget, { manifestBytes });
  const expected = declarations.entries;
  const table = [];
  let cursor = HEADER_BYTES + manifestLength;
  let rawTotal = 0;
  let index = 0;
  while (cursor < trailerStart) {
    if (index >= expected.length) {
      throw new CarrierError(ERR.ENTRY_EXTRA,
        `carrier has more entry blocks than the ${expected.length} declared in manifest`);
    }
    if (cursor + 8 > trailerStart) throw new CarrierError(ERR.PAYLOAD_TRUNCATED, 'truncated entry block header');
    const compressedLength = bytes.readUInt32BE(cursor);
    const rawLength = bytes.readUInt32BE(cursor + 4);
    cursor += 8;
    const declaration = expected[index];
    if (rawLength !== declaration.bytes) {
      throw new CarrierError(ERR.ENTRY_SIZE,
        `${declaration.path}: block declares ${rawLength} bytes != manifest ${declaration.bytes}`);
    }
    if (compressedLength === 0 || cursor + compressedLength > trailerStart) {
      throw new CarrierError(ERR.PAYLOAD_TRUNCATED, 'entry block exceeds payload body');
    }
    const compressed = bytes.subarray(cursor, cursor + compressedLength);
    cursor += compressedLength;
    // ② 受限解压：输出上界=清单声明长度（预算已在声明期对 declared bytes 检查过）。
    let raw;
    try {
      raw = inflateRawSync(compressed, { maxOutputLength: Math.max(rawLength, 1) });
    } catch (error) {
      throw new CarrierError(ERR.ENTRY_INFLATE, `${declaration.path}: inflate failed: ${error.code || error.message}`);
    }
    if (raw.length !== rawLength) {
      throw new CarrierError(ERR.ENTRY_SIZE, `${declaration.path}: inflated ${raw.length} bytes != declared ${rawLength}`);
    }
    rawTotal += raw.length;
    table.push({ rawLength, bytes: raw, sha256: sha256Hex(raw) });
    index += 1;
  }
  if (cursor !== trailerStart) throw new CarrierError(ERR.PAYLOAD_LENGTH, 'entry table does not end at body boundary');
  if (rawTotal !== declarations.actuals.totalBytes) {
    throw new CarrierError(ERR.ENTRY_SIZE, `decoded total ${rawTotal} != manifest totalBytes ${declarations.actuals.totalBytes}`);
  }
  // ③ 解码后逐文件身份校验（数量/字节/sha256）。
  const entries = validateDecodedFiles(declarations, table);
  return { manifest, manifestBytes, declarations, entries, table, payloadLength: bytes.length };
}

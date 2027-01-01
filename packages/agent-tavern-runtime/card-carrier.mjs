import { deflateSync, inflateSync } from 'node:zlib';
import { normalizePack, PACK_FORMAT } from './pack.mjs';
import { failure, freeze } from './protocol.mjs';
import { createPngCardContainer } from '../compatibility/png-card-container.mjs';
import { createCardContainer } from '../compatibility/card-container.mjs';

export const CARD_FORMAT = 'agent-tavern-card/v1';
export const CARD_DISPLAY_NAME = 'Agent-Tavern（Agent 酒馆）';
export const CARD_PNG_KEYWORD = 'agent-tavern-card';
const runtime = 'agent-tavern';
const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const header = { rphRuntime: runtime, displayName: CARD_DISPLAY_NAME, schemaVersion: PACK_FORMAT, packFormat: CARD_FORMAT };
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

// Walk descriptors, not getters or toJSON: a carrier must not silently drop data.
function canonical(value, ancestors = new Set()) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'number' && Number.isFinite(value) && !Object.is(value, -0)) return JSON.stringify(value);
  if (!value || typeof value !== 'object' || ancestors.has(value) ||
    !Array.isArray(value) && ![Object.prototype, null].includes(Object.getPrototypeOf(value))) {
    throw failure('CARD_DATA_INVALID', '载体只接受无损、无循环的纯JSON数据');
  }
  const array = Array.isArray(value), descriptors = Object.getOwnPropertyDescriptors(value);
  const keys = Reflect.ownKeys(descriptors);
  if (keys.some(key => {
    if (array && key === 'length') return false;
    return typeof key !== 'string' || !descriptors[key].enumerable || !Object.hasOwn(descriptors[key], 'value');
  })) {
    throw failure('CARD_DATA_INVALID', 'JSON不能保存访问器、Symbol或隐藏属性');
  }
  ancestors.add(value);
  let result;
  if (array) {
    const indices = keys.filter(key => key !== 'length');
    if (indices.length !== value.length || indices.some((key, index) => key !== String(index))) {
      throw failure('CARD_DATA_INVALID', 'JSON不能无损保存稀疏数组或数组附加属性');
    }
    result = `[${indices.map(key => canonical(descriptors[key].value, ancestors)).join(',')}]`;
  } else {
    result = `{${keys.sort().map(key => `${JSON.stringify(key)}:${canonical(descriptors[key].value, ancestors)}`).join(',')}}`;
  }
  ancestors.delete(value);
  return result;
}
function jsonText(value) {
  return canonical(value);
}
function checkedCard(value) {
  const card = JSON.parse(jsonText(value));
  if (!card || typeof card !== 'object' || Array.isArray(card)) throw failure('CARD_HEADER_MISSING', '作品卡需要标准头与pack正文');
  const missing = [...Object.keys(header), 'pack'].filter(key => !Object.hasOwn(card, key));
  if (missing.length) throw failure('CARD_HEADER_MISSING', '作品卡头或正文缺失', { fields: missing });
  if (card.rphRuntime !== runtime) throw failure('CARD_RUNTIME_MISMATCH', '作品卡运行系统不匹配');
  if (card.packFormat !== CARD_FORMAT) throw failure('CARD_VERSION_UNSUPPORTED', '不支持此作品卡版本');
  if (card.schemaVersion !== PACK_FORMAT) throw failure('CARD_SCHEMA_VERSION_UNSUPPORTED', '不支持此作品包schema版本');
  if (card.displayName !== CARD_DISPLAY_NAME || Object.keys(card).some(key => ![...Object.keys(header), 'pack'].includes(key))) {
    throw failure('CARD_HEADER_INVALID', '作品卡头存在错误值或未知字段');
  }
  try { normalizePack(card.pack); }
  catch (error) { throw failure('CARD_SCHEMA_INVALID', `作品包校验失败：${error.message}`, { causeCode: error.code ?? 'PACK_INVALID' }); }
  return freeze(card);
}
export function createAgentTavernCard(pack, { unifiedContainer = false } = {}) {
  if (unifiedContainer) return cardContainer.validate({ ...header, pack });
  return checkedCard({ ...header, pack });
}
export function exportAgentTavernJson(card, { unifiedContainer = false } = {}) {
  if (unifiedContainer) return cardContainer.write(card);
  return jsonText(checkedCard(card));
}

// PNG CRC32 covers the four type bytes and chunk data, never its length field.
const crcTable = Uint32Array.from({ length: 256 }, (_, start) => {
  let value = start;
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1;
  return value >>> 0;
});
function crc32(bytes) {
  let value = 0xffffffff;
  for (const byte of bytes) value = (value >>> 8) ^ crcTable[(value ^ byte) & 255];
  return (value ^ 0xffffffff) >>> 0;
}
function isCarrier(type, data) {
  if (!['iTXt', 'tEXt'].includes(type)) return false;
  const end = data.indexOf(0);
  return end >= 0 && data.subarray(0, end).toString('latin1') === CARD_PNG_KEYWORD;
}
const pngErrors = {
  signature: 'PNG签名不合法', truncatedHeader: 'PNG块头被截断', truncatedData: 'PNG块数据被截断',
  type: 'PNG块类型非法', firstHeader: 'PNG首块必须是IHDR', uniqueHeader: 'PNG需要唯一13字节IHDR',
  imageHeader: 'PNG图像头不合法', palette: 'PNG调色板不合法', dataOrder: 'PNG像素块顺序不合法',
  end: 'PNG结束块不合法或缺少像素块', missingEnd: 'PNG缺少IEND',
};
const pngContainer = createPngCardContainer({ crc32, maxChunkLength: Infinity, maxDimension: 0x7fffffff,
  readBytes(input) {
    if (!(input instanceof Uint8Array)) throw failure('CARD_PNG_INVALID', 'PNG封面需要字节数据');
    return Buffer.from(input);
  },
  invalid(reason, type) {
    if (reason === 'crc') throw failure('CARD_PNG_CRC_INVALID', `PNG块${type}校验和不匹配`);
    throw failure('CARD_PNG_INVALID', reason === 'critical' ? `不支持PNG关键块${type}` : pngErrors[reason]);
  },
});
const chunk = pngContainer.chunk;
function pngChunks(input) {
  return pngContainer.chunks(input).map(({ type, payload, raw }) =>
    ({ type, data: payload, bytes: raw, carrier: isCarrier(type, payload) }));
}
function decodeUtf8(bytes, code = 'CARD_JSON_INVALID') {
  try { return utf8.decode(bytes); }
  catch { throw failure(code, '正文不是有效UTF-8'); }
}
function parseJson(text) {
  try { return JSON.parse(text); }
  catch { throw failure('CARD_JSON_INVALID', '作品卡JSON语法不合法'); }
}
function metadataPayload(row) {
  const start = row.data.indexOf(0) + 1, data = row.data.subarray(start);
  if (row.type === 'tEXt') {
    const text = data.toString('latin1');
    if (!text.startsWith('base64:')) {
      if (data.some(byte => byte > 127)) throw failure('CARD_PNG_METADATA_INVALID', 'tEXt中文正文需要UTF-8 base64标记');
      return { text, png: { chunkType: 'tEXt', compress: false } };
    }
    const encoded = text.slice(7);
    if (!encoded.length || encoded.length % 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(encoded)) throw failure('CARD_PNG_METADATA_INVALID', 'tEXt正文base64不合法');
    const decoded = Buffer.from(encoded, 'base64');
    if (decoded.toString('base64') !== encoded) throw failure('CARD_PNG_METADATA_INVALID', 'tEXt正文base64不合法');
    return { text: decodeUtf8(decoded, 'CARD_PNG_METADATA_INVALID'), png: { chunkType: 'tEXt', compress: false } };
  }
  if (data.length < 4 || ![0, 1].includes(data[0]) || data[1] !== 0) throw failure('CARD_PNG_METADATA_INVALID', 'iTXt压缩声明非法');
  const languageEnd = data.indexOf(0, 2), translatedEnd = languageEnd < 0 ? -1 : data.indexOf(0, languageEnd + 1);
  if (translatedEnd < 0 || data.subarray(2, languageEnd).some(byte => byte > 127)) throw failure('CARD_PNG_METADATA_INVALID', 'iTXt文本头不完整');
  decodeUtf8(data.subarray(languageEnd + 1, translatedEnd), 'CARD_PNG_METADATA_INVALID');
  let payload = data.subarray(translatedEnd + 1);
  if (data[0] === 1) {
    try { payload = inflateSync(payload); }
    catch { throw failure('CARD_PNG_METADATA_INVALID', 'iTXt压缩正文无法解包'); }
  }
  return { text: decodeUtf8(payload, 'CARD_PNG_METADATA_INVALID'), png: { chunkType: 'iTXt', compress: data[0] === 1 } };
}
function writePng(coverPng, text, { chunkType = 'iTXt', compress = false } = {}) {
  const rows = pngChunks(coverPng);
  if (rows.filter(row => row.carrier).length > 1) throw failure('CARD_PNG_METADATA_DUPLICATE', 'PNG含重复作品卡载体');
  const payload = Buffer.from(text, 'utf8'), keyword = Buffer.from(`${CARD_PNG_KEYWORD}\0`, 'latin1');
  const data = chunkType === 'tEXt' ? Buffer.concat([keyword, Buffer.from(`base64:${payload.toString('base64')}`, 'ascii')]) :
    Buffer.concat([keyword, Buffer.from([compress ? 1 : 0, 0, 0, 0]), compress ? deflateSync(payload, { level: 9 }) : payload]);
  const preserved = rows.filter(row => !row.carrier && row.type !== 'IEND').map(row => row.bytes);
  return Buffer.concat([signature, ...preserved, chunk(chunkType, data), rows.at(-1).bytes]);
}
const cardContainer = createCardContainer({ validate: checkedCard,
  json: { bytes: input => Buffer.from(input), decode: decodeUtf8, parse: parseJson, serialize: jsonText },
  png: {
    matches: bytes => bytes.subarray(0, 4).equals(signature.subarray(0, 4)),
    read(bytes) {
      const rows = pngChunks(bytes), carriers = rows.filter(row => row.carrier);
      if (!carriers.length) throw failure('CARD_PNG_METADATA_MISSING', 'PNG未包含作品卡载体');
      if (carriers.length !== 1) throw failure('CARD_PNG_METADATA_DUPLICATE', 'PNG含重复作品卡载体');
      const { text, png } = metadataPayload(carriers[0]);
      return { text, png, coverPng: Buffer.concat([signature, ...rows.filter(row => !row.carrier).map(row => row.bytes)]) };
    },
    write: (coverPng, encodeJson, options) => writePng(coverPng, encodeJson(), options),
  },
});
export function exportAgentTavernPng(coverPng, card, { chunkType = 'iTXt', compress = false, unifiedContainer = false } = {}) {
  if (!['iTXt', 'tEXt'].includes(chunkType) || typeof compress !== 'boolean' || chunkType === 'tEXt' && compress) {
    throw failure('CARD_PNG_METADATA_INVALID', 'PNG载体只支持iTXt压缩或tEXt非压缩');
  }
  if (unifiedContainer) return cardContainer.write(card, { coverPng, chunkType, compress });
  return writePng(coverPng, exportAgentTavernJson(card), { chunkType, compress });
}
export function importAgentTavernCard(input, { unifiedContainer = false } = {}) {
  try {
    if (unifiedContainer) {
      const result = cardContainer.read(input);
      return { ok: true, ...result, pack: result.card.pack };
    }
    if (input instanceof Uint8Array) {
      const bytes = Buffer.from(input);
      if (bytes.subarray(0, 4).equals(signature.subarray(0, 4))) {
        const rows = pngChunks(bytes), carriers = rows.filter(row => row.carrier);
        if (!carriers.length) throw failure('CARD_PNG_METADATA_MISSING', 'PNG未包含作品卡载体');
        if (carriers.length !== 1) throw failure('CARD_PNG_METADATA_DUPLICATE', 'PNG含重复作品卡载体');
        const { text, png } = metadataPayload(carriers[0]), card = checkedCard(parseJson(text));
        const coverPng = Buffer.concat([signature, ...rows.filter(row => !row.carrier).map(row => row.bytes)]);
        return { ok: true, format: 'png', card, pack: card.pack, coverPng, png };
      }
      const card = checkedCard(parseJson(decodeUtf8(bytes)));
      return { ok: true, format: 'json', card, pack: card.pack };
    }
    const card = checkedCard(typeof input === 'string' ? parseJson(input) : input);
    return { ok: true, format: 'json', card, pack: card.pack };
  } catch (error) {
    return { ok: false, error: { code: error.code ?? 'CARD_DATA_INVALID', message: error.message,
      ...(error.fields ? { fields: error.fields } : {}), ...(error.causeCode ? { causeCode: error.causeCode } : {}) } };
  }
}

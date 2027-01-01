import { crc32 } from 'node:zlib';

const fail = (code, message) => Object.assign(new Error(message), { code });
const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const credentialKeys = new Set(['apikey', 'apisecret', 'authorization', 'accesstoken', 'refreshtoken', 'password', 'proxypassword', 'clientsecret', 'secretkey']);
function checkPayload(value, path = []) {
  if (!value || typeof value !== 'object') return;
  for (const [key, child] of Object.entries(value)) {
    if (credentialKeys.has(key.replaceAll(/[_-]/g, '').toLowerCase()))
      throw fail('ORIGINAL_EXPORT_CREDENTIAL', `载荷含凭据字段 ${[...path, key].join('.')}，请移除该字段后再导出`);
    checkPayload(child, [...path, key]);
  }
}
function parseJson(input) {
  const card = JSON.parse((typeof input === 'string' ? input : Buffer.from(input).toString('utf8')).replace(/^\uFEFF/, ''));
  if (!card || typeof card !== 'object' || Array.isArray(card)) throw fail('ORIGINAL_CARD_FORMAT', '原卡必须是 JSON 对象');
  return card;
}
export const importOriginalCardJson = parseJson;
export function exportOriginalCardJson(card) {
  if (!card || typeof card !== 'object' || Array.isArray(card)) throw fail('ORIGINAL_CARD_FORMAT', '原卡必须是 JSON 对象');
  checkPayload(card); return Buffer.from(JSON.stringify(card, null, 2), 'utf8');
}
export const exportOriginalPresetJson = exportOriginalCardJson;

/** Only chunk structure/CRC is needed: keep pixel bytes, no image re-render or digest. */
function chunksOf(input) {
  const bytes = Buffer.from(input), chunks = [];
  if (!bytes.subarray(0, 8).equals(signature)) throw fail('ORIGINAL_PNG_FORMAT', '请选择 PNG 原卡图片');
  let offset = 8;
  while (offset < bytes.length) {
    if (offset + 12 > bytes.length) throw fail('ORIGINAL_PNG_FORMAT', 'PNG 数据块不完整');
    const length = bytes.readUInt32BE(offset), end = offset + 12 + length;
    if (end > bytes.length) throw fail('ORIGINAL_PNG_FORMAT', 'PNG 数据块不完整');
    const type = bytes.toString('ascii', offset + 4, offset + 8), data = bytes.subarray(offset + 8, end - 4);
    if (crc32(bytes.subarray(offset + 4, end - 4)) !== bytes.readUInt32BE(end - 4)) throw fail('ORIGINAL_PNG_CRC', 'PNG 数据块校验失败');
    chunks.push({ type, data, raw: bytes.subarray(offset, end) }); offset = end;
    if (type === 'IEND') break;
  }
  if (chunks[0]?.type !== 'IHDR' || !chunks.some(chunk => chunk.type === 'IDAT') || chunks.at(-1)?.type !== 'IEND'
    || offset !== bytes.length) throw fail('ORIGINAL_PNG_FORMAT', 'PNG 缺少图像块或结束块');
  return chunks;
}
function cardKeyword(chunk) {
  if (chunk.type !== 'tEXt') return null;
  const zero = chunk.data.indexOf(0);
  return zero < 0 ? null : chunk.data.toString('latin1', 0, zero).toLowerCase();
}
export function importOriginalCardPng(input) {
  const chunks = chunksOf(input), chunk = chunks.find(row => cardKeyword(row) === 'ccv3') ?? chunks.find(row => cardKeyword(row) === 'chara');
  if (!chunk) throw fail('ORIGINAL_PNG_NO_CARD', 'PNG 中没有 chara 或 ccv3 原卡数据块');
  const encoded = chunk.data.subarray(chunk.data.indexOf(0) + 1).toString('ascii');
  return parseJson(Buffer.from(encoded, 'base64'));
}
function textChunk(keyword, encoded) {
  const data = Buffer.from(`${keyword}\0${encoded}`, 'ascii'), bytes = Buffer.alloc(12 + data.length);
  bytes.writeUInt32BE(data.length); bytes.write('tEXt', 4, 'ascii'); data.copy(bytes, 8);
  bytes.writeUInt32BE(crc32(bytes.subarray(4, bytes.length - 4)), bytes.length - 4); return bytes;
}
export function exportOriginalCardPng(originalPngBytes, card) {
  const encoded = exportOriginalCardJson(card).toString('base64');
  const kept = chunksOf(originalPngBytes).filter(chunk => !['chara', 'ccv3'].includes(cardKeyword(chunk)));
  const payloads = [textChunk('chara', encoded)];
  if (card.spec === 'chara_card_v3') payloads.push(textChunk('ccv3', encoded));
  return Buffer.concat([signature, ...kept.slice(0, -1).map(chunk => chunk.raw), ...payloads, kept.at(-1).raw]);
}

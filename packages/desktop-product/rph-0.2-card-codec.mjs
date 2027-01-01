import { crc32, gzipSync } from 'node:zlib';
import { parseCleanRoomCard, replaceablePngCardTextIndexes } from '../compatibility/clean-room-card-mapper.mjs';

export function importOriginalCardJson(input) {
  const value = typeof input === 'string' || input instanceof Uint8Array ? JSON.parse(Buffer.from(input).toString('utf8')) : structuredClone(input);
  parseCleanRoomCard({ name: '数据验证', extensions: { payload: value } });
  return value;
}
export const exportOriginalCardJson = value => Buffer.from(JSON.stringify(importOriginalCardJson(value), null, 2));
export const exportOriginalPresetJson = exportOriginalCardJson;
export const importOriginalCardPng = bytes => parseCleanRoomCard(bytes).original;
const chunk = (type, data) => {
  const output = Buffer.alloc(data.length + 12); output.writeUInt32BE(data.length); output.write(type, 4); data.copy(output, 8);
  output.writeUInt32BE(crc32(output.subarray(4, -4)), output.length - 4); return output;
};
// Only accept the image-only projection from the generic importer. The embedded
// reader strips every text carrier, so a mixed cover cannot pass this round trip.
export function encodeEmbeddedV2Png(cover, sourceCard) {
  const encoded = gzipSync(JSON.stringify(sourceCard)).toString('base64');
  const marker = chunk('tEXt', Buffer.from('eleckoi-card\0' + encoded));
  const bytes = Buffer.concat([cover.subarray(0, -12), marker, cover.subarray(-12)]);
  const parsed = parseCleanRoomCard(bytes);
  if (parsed.sourceCard?.version !== 2 || !parsed.cover.bytes.equals(cover))
    throw Object.assign(new Error('原格式导出须使用导入时的纯图封面'), { code: 'ST_IMPORT_SOURCE' });
  return { bytes, parsed };
}
export function exportOriginalCardPng(bytes, card) {
  const source = Buffer.from(bytes), pieces = [source.subarray(0, 8)], texts = [];
  // Existing original-card exports retain non-card chunks; new generic imports use stripped covers.
  let offset = 8;
  while (offset < source.length) {
    if (offset + 12 > source.length) throw new Error('PNG 数据块被截断');
    const end = offset + 12 + source.readUInt32BE(offset); if (end > source.length) throw new Error('PNG 数据块被截断');
    const type = source.toString('ascii', offset + 4, offset + 8), payload = source.subarray(offset + 8, end - 4);
    if (crc32(source.subarray(offset + 4, end - 4)) !== source.readUInt32BE(end - 4)) throw new Error('PNG 数据块校验失败');
    if (type === 'IEND') {
      const oldCards = replaceablePngCardTextIndexes(texts);
      const value = importOriginalCardJson(card), key = value.spec === 'chara_card_v3' ? 'ccv3' : 'chara';
      pieces.push(chunk('tEXt', Buffer.from(key + '\0' + Buffer.from(JSON.stringify(value)).toString('base64'))), source.subarray(offset, end));
      return Buffer.concat(pieces.filter((_, index) => !oldCards.has(index)));
    }
    if (['tEXt', 'iTXt', 'zTXt'].includes(type)) texts.push({ type, data: payload, index: pieces.length });
    pieces.push(source.subarray(offset, end));
    offset = end;
  }
  throw new Error('PNG 结束块缺失');
}

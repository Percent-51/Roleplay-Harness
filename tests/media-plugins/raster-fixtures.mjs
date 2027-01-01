import { deflateSync } from 'node:zlib';

const cache = new Map();
/** A valid flat RGB PNG at the selected dimensions; generated locally, not by a media model. */
export function sizedPng(width, height) {
  const key = `${width}x${height}`;
  if (cache.has(key)) return cache.get(key);
  const chunk = (name, bytes) => {
    const type = Buffer.from(name), result = Buffer.alloc(bytes.length + 12);
    result.writeUInt32BE(bytes.length); type.copy(result, 4); bytes.copy(result, 8);
    let crc = 0xffffffff;
    for (const byte of Buffer.concat([type, bytes])) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
    }
    result.writeUInt32BE((crc ^ 0xffffffff) >>> 0, bytes.length + 8);
    return result;
  };
  const header = Buffer.alloc(13); header.writeUInt32BE(width); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 2;
  const pixels = Buffer.alloc((width * 3 + 1) * height, 190);
  for (let row = 0; row < height; row++) pixels[row * (width * 3 + 1)] = 0;
  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))]);
  cache.set(key, png);
  return png;
}

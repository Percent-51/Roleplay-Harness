/** Image headers provide the returned dimensions without decoding or altering the provider's bytes. */
export function rasterSize(data, mediaType) {
  if (mediaType === 'image/png' && data.length >= 24) return [data.readUInt32BE(16), data.readUInt32BE(20)];
  if (mediaType === 'image/gif' && data.length >= 10) return [data.readUInt16LE(6), data.readUInt16LE(8)];
  if (mediaType === 'image/webp' && data.length >= 30) {
    const chunk = data.toString('ascii', 12, 16);
    if (chunk === 'VP8X') return [data.readUIntLE(24, 3) + 1, data.readUIntLE(27, 3) + 1];
    if (chunk === 'VP8L') {
      const bits = data.readUInt32LE(21);
      return [(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1];
    }
    if (chunk === 'VP8 ') return [data.readUInt16LE(26) & 0x3fff, data.readUInt16LE(28) & 0x3fff];
  }
  if (mediaType === 'image/jpeg') {
    let cursor = 2;
    while (cursor + 3 < data.length) {
      if (data[cursor++] !== 0xff) return null;
      while (data[cursor] === 0xff) cursor++;
      const marker = data[cursor++];
      if (marker === 0xd9 || marker === 0xda) return null;
      if (marker === 0x01 || marker >= 0xd0 && marker <= 0xd7) continue;
      if (cursor + 2 > data.length) return null;
      const length = data.readUInt16BE(cursor);
      if (length < 2 || cursor + length > data.length) return null;
      if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker) && length >= 7)
        return [data.readUInt16BE(cursor + 5), data.readUInt16BE(cursor + 3)];
      cursor += length;
    }
  }
  return null;
}

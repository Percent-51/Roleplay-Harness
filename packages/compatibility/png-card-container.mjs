// 只处理 PNG 容器；载体头、JSON、关键词和元数据策略仍由调用者拥有。
const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const depths = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] };

/** 保留原 reader 的字节归属、限制、错误分类及首次错误顺序。 */
export function createPngCardContainer({ crc32, readBytes, invalid, maxChunkLength, maxDimension,
  combinedFrameError = false, combinedInitialHeader = false }) {
  function chunk(type, payload) {
    const out = Buffer.alloc(payload.length + 12);
    out.writeUInt32BE(payload.length); out.write(type, 4, 4, 'latin1'); payload.copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, -4)) >>> 0, out.length - 4);
    return out;
  }
  function chunks(input) {
    const bytes = readBytes(input);
    if (!bytes.subarray(0, 8).equals(signature)) invalid('signature');
    const rows = [];
    let offset = 8, hasData = false, endedData = false, palette = false, color;
    while (offset < bytes.length) {
      if (offset + 12 > bytes.length) invalid('truncatedHeader');
      const size = bytes.readUInt32BE(offset), end = offset + size + 12;
      const type = bytes.subarray(offset + 4, offset + 8).toString('latin1');
      const badType = !/^[A-Za-z]{2}[A-Z][A-Za-z]$/.test(type);
      if (combinedFrameError) {
        if (size > maxChunkLength || end > bytes.length || badType) invalid('frame');
      } else {
        if (size > maxChunkLength || end > bytes.length) invalid('truncatedData');
        if (badType) invalid('type');
      }
      const payload = bytes.subarray(offset + 8, end - 4);
      if ((crc32(bytes.subarray(offset + 4, end - 4)) >>> 0) !== bytes.readUInt32BE(end - 4)) invalid('crc', type);
      if (combinedInitialHeader) {
        if (!rows.length && (type !== 'IHDR' || size !== 13 || !payload.readUInt32BE() || !payload.readUInt32BE(4))) invalid('initialHeader');
        if (rows.length && type === 'IHDR') invalid('duplicateHeader');
      } else {
        if (!rows.length && type !== 'IHDR') invalid('firstHeader');
        if (type === 'IHDR' && (rows.length || size !== 13)) invalid('uniqueHeader');
      }
      if (type === 'IHDR') {
        const width = payload.readUInt32BE(), height = payload.readUInt32BE(4), depth = payload[8]; color = payload[9];
        if (!width || !height || width > maxDimension || height > maxDimension || !depths[color]?.includes(depth) ||
          payload[10] !== 0 || payload[11] !== 0 || ![0, 1].includes(payload[12])) invalid('imageHeader');
      } else if (type === 'PLTE') {
        if (palette || hasData || !size || size % 3 || size > 768 || [0, 4].includes(color)) invalid('palette');
        palette = true;
      } else if (type === 'IDAT') {
        if (endedData || color === 3 && !palette) invalid('dataOrder');
        hasData = true;
      } else if (type === 'IEND') {
        if (!hasData || size || end !== bytes.length) invalid('end');
      } else if (type[0] === type[0].toUpperCase()) invalid('critical', type);
      if (hasData && type !== 'IDAT') endedData = true;
      rows.push({ type, payload, raw: bytes.subarray(offset, end) });
      offset = end;
    }
    if (rows.at(-1)?.type !== 'IEND') invalid('missingEnd');
    return rows;
  }
  return { chunk, chunks };
}

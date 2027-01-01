/** 仅调整像素 codec 的输入；原 PNG、metadata 和 chunk CRC 不改写。 */
export function reorderLeadingPngTextForPixelDecodeCandidate(input) {
  if (!(input instanceof Uint8Array) || input.length < 8) return input;
  const signature = [137, 80, 78, 71, 13, 10, 26, 10];
  for (let i = 0; i < signature.length; i++) if (input[i] !== signature[i]) return input;
  // PNG CRC32仅作输入适用性判别；坏CRC原样交原codec，不修复或重算写回。
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let value = n;
    for (let bit = 0; bit < 8; bit++) value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1;
    crcTable[n] = value >>> 0;
  }

  const chunks = [], leadingText = [];
  let offset = 8, lastIdat = -1, idatEnded = false, complete = false;
  while (offset < input.length) {
    if (input.length - offset < 12) return input;
    const size = input[offset] * 0x1000000 + input[offset + 1] * 0x10000
      + input[offset + 2] * 0x100 + input[offset + 3];
    if (size > 0x7fffffff || size > input.length - offset - 12) return input;
    const end = offset + size + 12;
    let crc = 0xffffffff;
    for (let i = offset + 4; i < end - 4; i++) crc = crcTable[(crc ^ input[i]) & 255] ^ (crc >>> 8);
    const expectedCrc = (input[end - 4] * 0x1000000 + input[end - 3] * 0x10000
      + input[end - 2] * 0x100 + input[end - 1]) >>> 0;
    if (((crc ^ 0xffffffff) >>> 0) !== expectedCrc) return input;
    for (let i = offset + 4; i < offset + 8; i++) {
      const code = input[i];
      if (!((code >= 65 && code <= 90) || (code >= 97 && code <= 122))) return input;
    }
    if (input[offset + 6] >= 97) return input; // PNG 保留位必须为大写。
    const name = String.fromCharCode(...input.subarray(offset + 4, offset + 8));
    if (!chunks.length && (name !== 'IHDR' || size !== 13)) return input;
    if (chunks.length && name === 'IHDR') return input;
    const chunk = { start: offset, end, name };
    chunks.push(chunk);
    if (name === 'IDAT') {
      if (idatEnded) return input;
      lastIdat = chunks.length - 1;
    } else if (lastIdat !== -1) {
      idatEnded = true;
    }
    if (name === 'tEXt') {
      const start = offset + 8, dataEnd = start + size;
      let delimiter = start;
      while (delimiter < dataEnd && input[delimiter] !== 0) delimiter++;
      const keywordLength = delimiter - start;
      if (delimiter === dataEnd || keywordLength < 1 || keywordLength > 79) return input;
      if (input[start] === 32 || input[delimiter - 1] === 32) return input;
      for (let i = start; i < delimiter; i++) {
        const code = input[i];
        if (!((code >= 32 && code <= 126) || code >= 161)) return input;
        if (code === 32 && input[i - 1] === 32) return input;
      }
      for (let i = delimiter + 1; i < dataEnd; i++) if (input[i] === 0) return input;
      if (lastIdat === -1) leadingText.push(chunk);
    }
    if (name === 'IEND') {
      if (size !== 0 || end !== input.length || lastIdat === -1) return input;
      complete = true;
    }
    offset = end;
  }
  if (!complete || !leadingText.length) return input;

  // 按完整原 chunk 复制，不重新编码或重算 CRC；文本相对顺序也保留。
  const output = new Uint8Array(input.length);
  output.set(input.subarray(0, 8));
  let writeOffset = 8, textIndex = 0;
  const append = chunk => {
    output.set(input.subarray(chunk.start, chunk.end), writeOffset);
    writeOffset += chunk.end - chunk.start;
  };
  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i];
    if (chunk === leadingText[textIndex]) textIndex++;
    else append(chunk);
    if (i === lastIdat) for (const text of leadingText) append(text);
  }
  return output;
}

/** 固定 ST 1.19.0 完整原源码门；生成可直接装入原 jimp.js URL 的自含候选。 */
export function projectSt119JimpPngPixelInputCandidate(source) {
  const expected = `import { createJimp } from '@jimp/core';

// Optimized image formats
import webp from '@jimp/wasm-webp';
import png from '@jimp/wasm-png';
import jpeg from '@jimp/wasm-jpeg';
import avif from '@jimp/wasm-avif';

// Other image formats
import bmp, { msBmp } from '@jimp/js-bmp';
import gif from '@jimp/js-gif';
import tiff from '@jimp/js-tiff';

// Plugins
import * as blit from '@jimp/plugin-blit';
import * as circle from '@jimp/plugin-circle';
import * as color from '@jimp/plugin-color';
import * as contain from '@jimp/plugin-contain';
import * as cover from '@jimp/plugin-cover';
import * as crop from '@jimp/plugin-crop';
import * as displace from '@jimp/plugin-displace';
import * as fisheye from '@jimp/plugin-fisheye';
import * as flip from '@jimp/plugin-flip';
import * as mask from '@jimp/plugin-mask';
import * as resize from '@jimp/plugin-resize';
import * as rotate from '@jimp/plugin-rotate';
import * as threshold from '@jimp/plugin-threshold';
import * as quantize from '@jimp/plugin-quantize';

const defaultPlugins = [
    blit.methods,
    circle.methods,
    color.methods,
    contain.methods,
    cover.methods,
    crop.methods,
    displace.methods,
    fisheye.methods,
    flip.methods,
    mask.methods,
    resize.methods,
    rotate.methods,
    threshold.methods,
    quantize.methods,
];

// A custom jimp that uses WASM for optimized formats and JS for the rest
const Jimp = createJimp({
    formats: [webp, png, jpeg, avif, bmp, msBmp, gif, tiff],
    plugins: [...defaultPlugins],
});

const JimpMime = {
    bmp: bmp().mime,
    gif: gif().mime,
    jpeg: jpeg().mime,
    png: png().mime,
    tiff: tiff().mime,
};

export default Jimp;

export { Jimp, JimpMime };
`;
  if (typeof source !== 'string' || source !== expected) {
    throw Object.assign(new Error('Fixed ST 1.19.0 jimp.js source differs'), { code: 'ST_PNG_PIXEL_SOURCE_DRIFT' });
  }
  const wrapper = `
${reorderLeadingPngTextForPixelDecodeCandidate.toString()}

function png(...args) {
    const format = originalPng.apply(this, args);
    const decode = format.decode;
    format.decode = function (input, ...decodeArgs) {
        return decode.call(this, reorderLeadingPngTextForPixelDecodeCandidate(input), ...decodeArgs);
    };
    return format;
}
`;
  return source.replace("import png from '@jimp/wasm-png';", "import originalPng from '@jimp/wasm-png';")
    .replace('\nconst defaultPlugins = [', `${wrapper}\nconst defaultPlugins = [`);
}

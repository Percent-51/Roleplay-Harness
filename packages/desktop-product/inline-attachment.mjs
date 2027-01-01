import { isValidBase64 } from '../compatibility/base64.mjs';
import { imageMediaType } from '../media-plugins/image-type.mjs';
import { rasterSize } from '../media-plugins/raster-size.mjs';

export function inlineBytes(base64, limit, invalid, tooLarge) {
  if (typeof base64 !== 'string' || !base64) throw invalid();
  if (base64.length > 4 * Math.ceil(limit / 3)) throw tooLarge();
  if (!isValidBase64(base64)) throw invalid();
  const data = Buffer.from(base64,'base64');
  if (data.length > limit) throw tooLarge();
  if (data.toString('base64') !== base64) throw invalid();
  return data;
}

export function inlineImage(base64, invalid, tooLarge, limit = 5 * 1024 * 1024) {
  const data = inlineBytes(base64, limit, invalid, tooLarge);
  const mediaType = imageMediaType(data);
  if (!['image/png','image/jpeg','image/webp'].includes(mediaType)) throw invalid();
  const [width,height] = rasterSize(data,mediaType) ?? [];
  if (!width || !height || width > 16384 || height > 16384 || width * height > 40000000) throw invalid();
  if (mediaType === 'image/png' && (data.readUInt32BE(8) !== 13 || data.toString('ascii',12,16) !== 'IHDR'
    || data.toString('ascii',data.length-8,data.length-4) !== 'IEND')) throw invalid();
  if (mediaType === 'image/jpeg' && data.readUInt16BE(data.length-2) !== 0xffd9) throw invalid();
  if (mediaType === 'image/webp' && data.readUInt32LE(4) !== data.length-8) throw invalid();
  return { data, mediaType, width, height };
}

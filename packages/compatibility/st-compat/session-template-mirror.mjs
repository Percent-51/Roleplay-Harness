import { isDeepStrictEqual } from 'node:util';
import { authorAssetSpans } from '../html-author-panels.mjs';
import { isValidBase64 } from '../base64.mjs';
import { imageMediaType } from '../../media-plugins/image-type.mjs';
import { rasterSize } from '../../media-plugins/raster-size.mjs';
import { tokenizer } from './vendor/acorn.mjs';

// Look only at complete string values in an authored resource map. A URL in
// arbitrary prose, a comment, a function call or a concatenation is not one.
function* localImages(html) {
  for (const { start, end } of authorAssetSpans(html)) {
    const part = html.slice(start, end), head = /^<script\b[^>]*>/i.exec(part);
    if (!head || !part.includes('data:image/')) continue;
    const code = part.slice(head[0].length).replace(/<\/script\s*>$/i, '');
    let before, key, colon, value;
    for (const token of tokenizer(code, { ecmaVersion: 'latest' })) {
      if (value?.type.label === 'string' && value.value.startsWith('data:image/') &&
          colon?.type.label === ':' && key?.type.label === 'string' && ['{', ','].includes(before?.type.label) &&
          [',', '}'].includes(token.type.label)) {
        const offset = start + head[0].length;
        yield { start: offset + value.start, end: offset + value.end };
      }
      before = key; key = colon; colon = value; value = token;
    }
  }
}

function matchingImage(local, remote) {
  const match = /^"data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/=]+)"$/.exec(local);
  if (!match || !isValidBase64(match[2]) || !/^"https:\/\/[^\s"'\\`<>{}]+"$/.test(remote)) return false;
  const url = new URL(remote.slice(1, -1));
  const extension = /\.(png|jpe?g|webp|gif)$/i.exec(url.pathname)?.[1].toLowerCase();
  if (!extension || url.username || url.password || 'image/' + (extension === 'jpg' ? 'jpeg' : extension) !== match[1]) return false;
  const bytes = Buffer.from(match[2], 'base64');
  return bytes.toString('base64') === match[2] && imageMediaType(bytes) === match[1] &&
    Boolean(rasterSize(bytes, match[1])?.every(n => n > 0));
}

// The primary declaration remains authoritative. Compare all other bytes,
// including the map keys and surrounding code; never fetch or copy old URLs.
export function localizedSessionMirror(primary, mirror) {
  if (primary.length !== 1 || mirror.length !== 1 || !primary[0] || !mirror[0]) return false;
  const { htmlTemplate: local, ...row } = primary[0], { htmlTemplate: remote, ...other } = mirror[0];
  if (row.enabled !== true || typeof row.variableSchema !== 'string' || !row.variableSchema.trim() ||
      typeof local !== 'string' || typeof remote !== 'string' || !local.includes('data:image/') || !isDeepStrictEqual(row, other)) return false;
  let a = 0, b = 0;
  try {
    for (const { start, end } of localImages(local)) {
      if (!remote.startsWith(local.slice(a, start), b)) return false;
      b += start - a;
      const value = local.slice(start, end);
      if (remote.startsWith(value, b)) b += value.length;
      else {
        const close = remote.indexOf('"', b + 1);
        if (close < 0 || !matchingImage(value, remote.slice(b, close + 1))) return false;
        b = close + 1;
      }
      a = end;
    }
  } catch (error) {
    if (!(error instanceof SyntaxError) && error.code !== 'ERR_INVALID_URL') throw error;
    return false;
  }
  return a > 0 && local.slice(a) === remote.slice(b);
}

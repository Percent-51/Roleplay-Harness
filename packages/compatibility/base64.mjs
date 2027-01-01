/** Linear scan without repeated capture groups; padding is allowed only at the end. */
export function isValidBase64(encoded) {
  if (typeof encoded !== 'string' || encoded.length % 4 !== 0) return false;
  const padding = encoded.endsWith('==') ? 2 : encoded.endsWith('=') ? 1 : 0;
  return encoded.indexOf('=') === (padding ? encoded.length - padding : -1)
    && !/[^A-Za-z0-9+/=]/.test(encoded);
}

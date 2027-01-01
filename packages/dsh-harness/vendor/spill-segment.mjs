// Copyright (c) 2026 DeepSeek. MIT; see ../LICENSE and ../NOTICE.md.
// Adapted from spill/spill-local/src/store.ts (types removed).
export function encodeSegment(raw) {
  if (raw.length === 0) return '~';
  if (raw === '.') return '~002E';
  if (raw === '..') return '~002E~002E';
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i), ch = String.fromCharCode(code);
    out += ch !== '~' && /^[A-Za-z0-9._-]$/.test(ch) ? ch : '~' + code.toString(16).toUpperCase().padStart(4, '0');
  }
  return out;
}

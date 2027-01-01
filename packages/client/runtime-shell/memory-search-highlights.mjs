/** UTF-8 source spans become safe text fragments; overlapping aliases render once. */
export function memoryHighlightParts(text, matches = [], field = 'text') {
  const bytes = new TextEncoder().encode(text), decode = value => new TextDecoder().decode(value);
  const ranges = matches.filter(row => row.field === field && row.start >= 0 && row.end <= bytes.length && row.end > row.start)
    .map(row => ({ start: row.start, end: row.end })).sort((a, b) => a.start - b.start || b.end - a.end);
  const merged = [];
  for (const range of ranges) {
    const last = merged.at(-1);
    if (last && range.start <= last.end) last.end = Math.max(last.end, range.end);
    else merged.push({ ...range });
  }
  const parts = []; let at = 0;
  for (const range of merged) {
    if (range.start > at) parts.push({ text: decode(bytes.subarray(at, range.start)), hit: false });
    parts.push({ text: decode(bytes.subarray(range.start, range.end)), hit: true }); at = range.end;
  }
  if (at < bytes.length) parts.push({ text: decode(bytes.subarray(at)), hit: false });
  return parts;
}

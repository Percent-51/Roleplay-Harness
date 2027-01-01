import { protectedSpans } from '../compatibility/workshop-semantics.mjs';

/** Keep the host's existing opaque spans, plus card macros and machine-state envelopes. */
export function translationSegments(text) {
  const protectedRanges = protectedSpans(text, { protectExamples: true, lineFences: true });
  // Preserve inline legacy fences. A closer already paired by the line
  // scanner must not be read as another opening that consumes the next line.
  const inline = [];
  let span = 0;
  for (const match of text.matchAll(/~~~[^\n]*\n[\s\S]*?(?:~~~|$)/g)) {
    while (span < protectedRanges.length && protectedRanges[span].end <= match.index) span++;
    if (!protectedRanges[span] || match.index < protectedRanges[span].start)
      inline.push({ start: match.index, end: match.index + match[0].length });
  }
  protectedRanges.push(...inline);
  const patterns = [
    /\{\{[\s\S]*?\}\}|<%[\s\S]*?%>/g,
    /<(status|UpdateVariable|ui)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi,
    /<<<([A-Za-z][\w:-]*)>>>[\s\S]*?(?:<<<(?:END_|\/)\1>>>|$)/g,
    /!\[[^\]]*\]\([^)]*\)|\]\([^)]*\)|https?:\/\/[^\s<>]+|&(?:#\d+|#x[\da-f]+|[a-z]+);/gi,
  ];
  for (const pattern of patterns) for (const match of text.matchAll(pattern))
    protectedRanges.push({ start: match.index, end: match.index + match[0].length });
  protectedRanges.sort((a, b) => a.start - b.start || b.end - a.end);
  const ranges = [];
  for (const range of protectedRanges) {
    if (range.start <= (ranges.at(-1)?.end ?? -1)) ranges.at(-1).end = Math.max(ranges.at(-1).end, range.end);
    else ranges.push({ ...range });
  }
  const quotes = /“([^”]+)”|「([^」]+)」|『([^』]+)』|"((?:\\.|[^"\\])+?)"|‘([^’]+)’|(?<!\w)'([^'\n]+)'(?!\w)/g;
  // Quotes in attributes, examples and private blocks cannot open or close
  // dialogue. Keep UTF-16 offsets so a quote may still span a macro.
  const visible = [];
  let offset = 0;
  for (const { start, end } of ranges) {
    visible.push(text.slice(offset, start), ' '.repeat(end - start));
    offset = end;
  }
  visible.push(text.slice(offset));
  const dialogueRanges = [...visible.join('').matchAll(quotes)]
    .map(match => ({ start: match.index + 1, end: match.index + match[0].length - 1 }));
  const segments = [];
  const add = (start, end, dialogue) => {
    const source = text.slice(start, end), leading = source.length - source.trimStart().length;
    const trimmed = source.trim();
    if (!trimmed || !/[\p{L}\p{N}]/u.test(trimmed)) return;
    segments.push({ id: `s${segments.length}`, start: start + leading, end: start + leading + trimmed.length, text: trimmed, dialogue });
  };
  let nextDialogue = 0;
  const scan = (start, end) => {
    const lines = (from, to, dialogue) => {
      let offset = from;
      for (const line of text.slice(from, to).split('\n')) { add(offset, offset + line.length, dialogue); offset += line.length + 1; }
    };
    let cursor = start;
    while (nextDialogue < dialogueRanges.length && dialogueRanges[nextDialogue].end <= start) nextDialogue++;
    for (let i = nextDialogue; i < dialogueRanges.length; i++) {
      const range = dialogueRanges[i];
      if (range.start >= end) break;
      const from = Math.max(start, range.start), to = Math.min(end, range.end);
      lines(cursor, Math.max(cursor, from === range.start ? from - 1 : from), false);
      lines(from, to, true);
      cursor = to === range.end ? Math.min(end, to + 1) : to;
    }
    lines(cursor, end, false);
  };
  let cursor = 0;
  for (const range of ranges) { scan(cursor, range.start); cursor = range.end; }
  scan(cursor, text.length);
  return segments;
}

export function applyTranslationSegments(text, segments, translations) {
  let cursor = 0, output = '';
  for (const segment of segments) {
    output += text.slice(cursor, segment.start) + (translations.get(segment.id) ?? segment.text);
    cursor = segment.end;
  }
  return output + text.slice(cursor);
}

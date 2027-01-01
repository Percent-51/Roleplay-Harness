import { researchError } from './ssrf.mjs';

const entities = Object.freeze({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  ndash: '–', mdash: '—', hellip: '…', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', copy: '©' });

function decodeText(text) {
  return text.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (original, value) => {
    if (!value.startsWith('#')) return entities[value.toLowerCase()] ?? original;
    const code = value[1].toLowerCase() === 'x' ? parseInt(value.slice(2), 16) : parseInt(value.slice(1), 10);
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : '';
  });
}

// Each input character is visited a bounded number of times, including malformed tags.
function* htmlTokens(input) {
  const lower = input.toLowerCase();
  let cursor = 0, rawName = '';
  while (cursor < input.length) {
    if (rawName) {
      let end = lower.indexOf(`</${rawName}`, cursor);
      while (end >= 0 && !/[\s>]/.test(input[end + rawName.length + 2] ?? ''))
        end = lower.indexOf(`</${rawName}`, end + rawName.length + 2);
      if (end < 0) return;
      const close = input.indexOf('>', end);
      if (close < 0) return;
      yield { type: 'tag', value: `</${rawName}>` };
      cursor = close + 1; rawName = '';
      continue;
    }
    if (input[cursor] !== '<') {
      const end = input.indexOf('<', cursor);
      const next = end < 0 ? input.length : end;
      yield { type: 'text', value: input.slice(cursor, next) };
      cursor = next; continue;
    }
    if (input.startsWith('<!--', cursor)) {
      const end = input.indexOf('-->', cursor + 4);
      if (end < 0) return;
      cursor = end + 3; continue;
    }
    if (input[cursor + 1] === '!') {
      const end = input.indexOf('>', cursor + 2);
      if (end < 0) return;
      cursor = end + 1; continue;
    }
    const start = cursor;
    const letterIndex = cursor + (input[cursor + 1] === '/' ? 2 : 1);
    if (!/[a-z]/i.test(input[letterIndex] ?? '')) {
      yield { type: 'text', value: '<' }; cursor++; continue;
    }
    let quote = '';
    cursor = letterIndex + 1;
    while (cursor < input.length) {
      const character = input[cursor];
      if (quote) { if (character === quote) quote = ''; }
      else if (character === '"' || character === "'") quote = character;
      else if (character === '>') break;
      cursor++;
    }
    if (cursor === input.length) return;
    const value = input.slice(start, ++cursor);
    yield { type: 'tag', value };
    rawName = value.match(/^<(script|style|noscript)(?:\s|\/?>)/i)?.[1].toLowerCase() ?? '';
  }
}

function isHiddenElement(token, offset) {
  let cursor = offset;
  while (cursor < token.length) {
    while (/[\s/>]/.test(token[cursor] ?? '') && cursor < token.length) cursor++;
    const start = cursor;
    while (cursor < token.length && !/[\s=/>]/.test(token[cursor])) cursor++;
    const name = token.slice(start, cursor).toLowerCase();
    if (!name) { cursor++; continue; }
    while (/\s/.test(token[cursor] ?? '') && cursor < token.length) cursor++;
    let value = '';
    if (token[cursor] === '=') {
      cursor++;
      while (/\s/.test(token[cursor] ?? '') && cursor < token.length) cursor++;
      const quote = token[cursor] === '"' || token[cursor] === "'" ? token[cursor++] : '';
      const valueStart = cursor;
      if (quote) {
        const end = token.indexOf(quote, cursor);
        cursor = end < 0 ? token.length : end;
      } else while (cursor < token.length && !/[\s>]/.test(token[cursor])) cursor++;
      value = token.slice(valueStart, cursor).toLowerCase();
      if (quote) cursor++;
    }
    if (name === 'hidden' || name === 'aria-hidden' && value === 'true'
      || name === 'role' && ['navigation', 'banner', 'contentinfo'].includes(value)
      || ['class', 'id'].includes(name) && /\b(?:navbox|navbar|sidebar|mw-navigation|toc|menu|breadcrumb)\b/.test(value)) return true;
  }
  return false;
}

export function extractHtmlText(html, { maxBytes = 1_500_000, maxChars = 6000, maxWords = 2000 } = {}) {
  if (typeof html !== 'string') throw researchError('WEB_INPUT', '网页正文必须为字符串。');
  for (const [key, value] of Object.entries({ maxBytes, maxChars, maxWords })) {
    if (!Number.isSafeInteger(value) || value < 1) throw researchError('WEB_INPUT', `${key} 必须为正整数。`);
  }
  const inputBytes = Buffer.byteLength(html, 'utf8');
  const bytes = Buffer.from(html.slice(0, maxBytes), 'utf8');
  // TextDecoder discards a partial UTF-8 code point rather than emitting replacement text.
  const decoder = new TextDecoder();
  const input = decoder.decode(bytes.subarray(0, maxBytes), { stream: inputBytes > maxBytes });
  const chunks = [], titleChunks = [], stack = [], positions = new Map();
  const voidTags = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
  const hiddenTags = new Set(['script', 'style', 'noscript', 'nav', 'header', 'footer', 'aside', 'template', 'svg', 'iframe', 'head']);
  let title = false, hiddenCount = 0;
  function closeTag(name) {
    const index = positions.get(name)?.at(-1);
    if (index === undefined) return;
    while (stack.length > index) {
      const row = stack.pop();
      positions.get(row.name).pop();
      if (row.hidden) hiddenCount--;
    }
  }
  for (const { type, value: token } of htmlTokens(input)) {
    if (type === 'tag') {
      const tag = token.match(/^<(\/?)\s*([a-z][\w:-]*)/i);
      if (!tag) continue;
      const name = tag[2].toLowerCase();
      if (tag[1]) {
        closeTag(name);
        if (name === 'title') title = false;
      } else {
        const hidden = hiddenTags.has(name) || isHiddenElement(token, tag[0].length);
        if (!voidTags.has(name) && !token.endsWith('/>')) {
          if (!positions.has(name)) positions.set(name, []);
          positions.get(name).push(stack.length);
          stack.push({ name, hidden });
          if (hidden) hiddenCount++;
        }
        if (name === 'title') title = true;
      }
      if (!hiddenCount && /^(?:p|div|main|article|section|br|li|h[1-6]|tr|td|hr)$/.test(name)) chunks.push('\n');
      continue;
    }
    if (title) titleChunks.push(decodeText(token));
    else if (!hiddenCount) chunks.push(decodeText(token));
  }
  const text = chunks.join('').replace(/[\t\r ]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  const characters = Array.from(text);
  let excerpt = characters.slice(0, maxChars).join('');
  const segments = new Intl.Segmenter('zh', { granularity: 'word' }).segment(excerpt);
  let words = 0;
  for (const segment of segments) {
    if (segment.isWordLike && ++words > maxWords) { excerpt = excerpt.slice(0, segment.index).trimEnd(); break; }
  }
  return { title: titleChunks.join('').replace(/\s+/g, ' ').trim().slice(0, 500), excerpt,
    truncated: inputBytes > maxBytes || excerpt.length < text.length };
}

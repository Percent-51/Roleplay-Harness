import { hideProtocolBlocksOnly, isTransparentNarrativeTag, parseDisplayAttributes, stPublicSource } from '../../play-display-regex.mjs';
import { expandHostMacros } from '../display-host-macros.mjs';
import { authorAssetSpans, htmlAuthorPanelFences, isExecutableAuthorFragment } from '../../html-author-panels.mjs';
import { protectedSpans, replaceWithProtectedBoundaries } from '../../workshop-semantics.mjs';
import { streamingBlockDeletions } from './index.mjs';

// The common opaque-region scanner expects an exact closing delimiter.
// Move optional closing whitespace in the scan copy only: every region ends
// at the same UTF-16 offset and all output still comes from the original.
function previewSpans(text) {
  const aligned = text.replace(/(<\/[a-z][\w:-]*)(\s+)>/gi, '$2$1>');
  return protectedSpans(aligned, { protectExamples: true, lineFences: true });
}

function omitBlocks(text, { regex, opener, starts }) {
  if (!regex.ignoreCase && !text.includes(opener[0])) return text;
  const spans = previewSpans(text);
  const closed = replaceWithProtectedBoundaries(text, regex, '', spans);
  if (closed !== text && !regex.global) return closed;

  // With a whole-block wildcard, a surviving opening is awaiting its close.
  // Examples and literal attributes cannot start a new control block.
  const remaining = closed === text ? spans : previewSpans(closed);
  for (const hit of closed.matchAll(starts)) {
    if (!remaining.some(span => span.start < hit.index && hit.index < span.end)) return closed.slice(0, hit.index);
  }
  if (opener.endsWith('\n')) return closed;
  const last = closed.lastIndexOf(opener[0]);
  if (last < 0 || closed.length - last >= opener.length) return closed;
  const tail = closed.slice(last);
  const prefix = regex.ignoreCase ? opener.toLowerCase().startsWith(tail.toLowerCase()) : opener.startsWith(tail);
  return prefix ? closed.slice(0, last) : closed;
}

// Do not parse a half-written attribute as prose. Comparisons such as "2 < 3"
// are not tags. A dangling UTF-16 high surrogate belongs to the next chunk.
function beforePartialTag(text) {
  const at = text.search(/<(?:$|!|%|\/?[a-z]|\/$|<<?$)|[\ud800-\udbff]$/i);
  return at < 0 ? text : text.slice(0, at);
}

const lineBreak = /^(?:div|p|section|article|li|tr|h[1-6]|blockquote)$/;
const emptyTag = /^(?:area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/;
const opaque = /^(?:script|style|title)$/;

// Only the first direct summary of a closed details is visible. The scope
// cannot be ended by a stray closing tag for an ancestor outside that details.
function previewMarkup(text) {
  if (!text.includes('<')) return beforePartialTag(text);
  const parts = [], stack = [];
  let cursor = 0, separate = false;
  const visible = () => stack.at(-1)?.visible ?? true;
  function write(value) {
    if (!value || !visible()) return;
    if (separate && parts.length && !parts.at(-1).endsWith('\n') && !value.startsWith('\n')) parts.push('\n');
    separate = false;
    parts.push(value);
  }
  for (const { start, end } of authorAssetSpans(text)) {
    const segment = text.slice(cursor, start), prose = beforePartialTag(segment);
    write(prose);
    if (segment !== prose) return parts.join('');
    cursor = end;
    const token = text.slice(start, end);
    const tag = /^<(\/?)([a-z][\w:-]*)/i.exec(token);
    if (!tag) continue; // comments and document declarations
    const name = tag[2].toLowerCase();
    if (opaque.test(name)) continue; // authorAssetSpans includes the entire raw-text region
    if (tag[1]) {
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i].name === name) {
          if (stack[i].visible && lineBreak.test(name)) separate = true;
          stack.length = i;
          break;
        }
        if (stack[i].name === 'details') break;
      }
      continue;
    }
    if (emptyTag.test(name)) {
      if (name === 'br' || name === 'hr') write('\n');
      continue;
    }
    const attrs = Object.fromEntries(parseDisplayAttributes(token.slice(tag[0].length, -1)) ?? []);
    const parent = stack.at(-1);
    const summary = name === 'summary' && parent?.name === 'details' && !parent.summarized;
    if (summary) parent.summarized = true;
    const shown = (summary ? parent.shown : visible()) && !Object.hasOwn(attrs, 'hidden') &&
      !/^(?:html|head|template|iframe|object|noscript)$/.test(name) &&
      !/(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\s*(?:!\s*important\s*)?(?:;|$)/i.test(attrs.style ?? '');
    stack.push({ name, shown, visible: shown && (name !== 'details' || Object.hasOwn(attrs, 'open')) });
  }
  write(beforePartialTag(text.slice(cursor)));
  return parts.join('');
}

// Literal examples do not participate in protocol stripping. Keep outer tags
// until projection so a hidden code block stays hidden. Actual HTML documents
// belong to the final panel, not to a live stream of source code.
function projectPreview(source) {
  const project = text => previewMarkup(hideProtocolBlocksOnly(text, { streaming: true }));
  if (!/[\x60~]|<(?:pre|code|textarea)\b/i.test(source)) return project(source);
  const examples = [], pieces = [];
  let cursor = 0;
  // Escape existing NULs so the original text cannot name a saved example.
  const literal = value => value.replaceAll('\0', '\0\0');
  function save(value) {
    pieces.push('\0' + examples.length + '\0');
    examples.push(value);
  }
  for (const { start, end } of previewSpans(source)) {
    const block = source.slice(start, end);
    if (source[start] === '\x60' || source[start] === '~') {
      pieces.push(literal(source.slice(cursor, start)));
      const html = /^\x60{3}(?:html)?[ \t]*\r?\n/i.test(block);
      if (!html || (/\n\x60{3}[ \t]*$/.test(block) && !htmlAuthorPanelFences(block).length && !isExecutableAuthorFragment(block))) save(block);
    } else {
      const open = /^<(pre|code|textarea)(?=[\s>])(?:[^"'<>]|"[^"]*"|'[^']*')*>/i.exec(block);
      if (!open) continue;
      const close = new RegExp('</' + open[1] + '\\s*>', 'i').exec(block.slice(open[0].length));
      pieces.push(literal(source.slice(cursor, start)));
      if (close) {
        const stop = open[0].length + close.index;
        const inside = block.slice(open[0].length, stop);
        // In textarea, angle brackets are literal text, even in an example of markup.
        const raw = open[1].toLowerCase() === 'textarea';
        pieces.push(literal(raw ? '<span' + open[0].slice(9) : open[0]));
        save(raw ? inside : previewMarkup(inside));
        pieces.push(raw ? '</span>' : close[0], literal(block.slice(stop + close[0].length)));
      }
    }
    cursor = end;
  }
  if (!pieces.length) return project(source);
  pieces.push(literal(source.slice(cursor)));
  return project(pieces.join('')).replace(/\0(\d*)\0/g, (_, index) => index === '' ? '\0' : examples[index]);
}

/** Request-local raw deltas never leave this buffer. Reproject once per read
 * version, not once per token. Full author rendering belongs to the saved turn. */
export function createStStreamDisplay(rules, options) {
  const blocks = streamingBlockDeletions(rules, options).filter(({ tag }) => !isTransparentNarrativeTag(tag))
    .map(({ tag, regex, opener = '<' + tag + '>' }) => {
      const start = opener.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return { regex, opener, starts: new RegExp(start, regex.ignoreCase ? 'giu' : 'gu') };
    });
  let raw = '', projected = '';
  return {
    append(delta) { raw += delta; projected = undefined; },
    replace(text) { raw = text; projected = undefined; },
    get text() {
      if (projected === undefined) {
        const source = blocks.length ? blocks.reduce(omitBlocks, stPublicSource(raw, { streaming: true })) : raw;
        const expanded = options.identity ? expandHostMacros(source, options.identity) : source;
        projected = projectPreview(expanded);
      }
      return projected;
    },
  };
}

// SPDX-License-Identifier: AGPL-3.0
import { escapeDisplayHtml, parseDisplayAttributes, safeDisplayCss } from './play-display-regex.mjs';
import { decodeHTML } from './st-compat/vendor/entities.mjs';

const unverified = () => new Error('PUBLIC_PROSE_UNVERIFIED');
export class EmptyDisplayProse extends Error {}

const prose = new Set('section article main div span p strong b em i u s small mark h1 h2 h3 h4 h5 h6 ul ol li blockquote sup sub'.split(' '));
const empty = new Set(['br', 'hr', 'img', 'input', 'col', 'wbr', 'meta', 'source']);
const line = new Set(['p', 'div', 'section', 'article', 'li', 'blockquote', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6']);

// No cascade or layout emulation. Allow ordinary static typography and positive sizes only.
const decoration = /^(?:box-sizing|border(?:-[a-z-]+)?|background(?:-color)?|box-shadow|padding(?:-[a-z]+)?|margin(?:-[a-z]+)?|font-(?:family|weight|style)|letter-spacing|white-space|word-break|word-wrap|overflow-wrap|text-shadow|text-align|text-decoration)$/;
const positive = /^(?:[1-9]\d*(?:\.\d+)?|0?\.\d*[1-9]\d*)(?:px|%|em|rem)?$/;

// CSS Grid 7.2: check track breadths without expanding the repeat or simulating layout.
function visibleColumns(value) {
  const repeat = /^repeat\(\s*(?:auto-fill|auto-fit|[1-9]\d*)\s*,\s*(.+)\)$/u.exec(value);
  const tracks = repeat ? repeat[1].trim() : value;
  const range = /^minmax\(\s*([^,()]+),\s*([^,()]+)\)$/u.exec(tracks);
  const positiveTrack = (size, fixed = false) => {
    const part = /^([.\d]+)(px|%|em|rem|fr)$/u.exec(size);
    return part && (!fixed || part[2] !== 'fr') && positive.test(part[1]);
  };
  if (range) return positiveTrack(range[1].trim(), true) && positiveTrack(range[2].trim());
  return tracks.split(/\s+/u).every(size => positiveTrack(size));
}

function visibleFont(value) {
  const parts = /^(?:(?:normal|bold|italic|[1-9]00)\s+){0,2}([.\d]+(?:px|%|em|rem))(?:\s*\/\s*([.\d]+(?:px|%|em|rem)?))?\s+[\p{L}\p{N}_"', -]+$/u.exec(value);
  return parts && positive.test(parts[1]) && (!parts[2] || positive.test(parts[2]));
}
function visibleStyle(style) {
  if (/\\|\/\*|var\s*\(|[{}@]/i.test(style)) throw unverified();
  for (const declaration of style.split(';')) {
    if (!declaration.trim()) continue;
    const colon = declaration.indexOf(':');
    if (colon < 1) throw unverified();
    const key = declaration.slice(0, colon).trim().toLowerCase();
    const value = declaration.slice(colon + 1).trim().toLowerCase().replace(/\s*!\s*important$/, '');
    // A typography reset is local; it cannot reopen an ancestor we skipped.
    if (decoration.test(key) || key === 'all' && value === 'initial') continue;
    if (key === 'display' && value === 'none' || key === 'visibility' && value === 'hidden' || key === 'opacity' && value === '0') return false;
    if (key === 'color' && /^#[\da-f]{3}(?:[\da-f]{3})?$/.test(value)) continue;
    if (key === 'position' && value === 'relative' || key === 'overflow' && value === 'hidden') continue;
    if (key === 'display' && ['block', 'inline', 'inline-block', 'flex', 'inline-flex', 'grid', 'inline-grid'].includes(value)) continue;
    if (['align-items', 'justify-content', 'gap', 'row-gap', 'column-gap', 'flex-wrap', 'text-transform', 'font-variant-numeric'].includes(key)) continue;
    if (key === 'grid-template-columns' && visibleColumns(value)) continue;
    if (key === 'background-image' && value === 'none') continue;
    if (key === 'font' && visibleFont(value)) continue;
    if (['width', 'max-width', 'height', 'line-height', 'font-size'].includes(key) && positive.test(value)) continue;
    if (key === 'width' && value.startsWith('min(') && value.endsWith(')') &&
        value.slice(4, -1).split(',').every(size => positive.test(size.trim()))) continue;
    throw unverified();
  }
  return true;
}

// This is a reader of the sanitizer's balanced serialization, NOT a parser of author HTML.
// Only text nodes can contribute. A child cannot reopen a discarded ancestor.
export function readSanitizedProse(html, { keepEmphasis = false } = {}) {
  const stack = [], parts = [];
  let skip = false, emphasis = 0;
  for (const [token] of html.matchAll(/[^<]+|<[^<>]*>|</g)) {
    if (!token.startsWith('<')) {
      if (!skip) parts.push(decodeHTML(token));
      continue;
    }
    const tag = /^<(\/?)([a-z][a-z0-9]*)([^>]*)>$/i.exec(token);
    if (!tag) throw unverified();
    const [, close, name, raw] = tag;
    if (/^(?:style|script|iframe|template|link)$/i.test(name)) throw unverified();
    if (close) {
      const parent = stack.pop();
      if (parent?.name !== name) throw unverified();
      if (parent.emphasis && --emphasis === 0) parts.push({ tag: '</em>' });
      if (!skip && line.has(name)) parts.push('\n');
      skip = parent.skip;
    } else if (empty.has(name)) {
      if (!skip && (name === 'br' || name === 'hr')) parts.push('\n');
    } else {
      stack.push({ name, skip });
      if (skip || !prose.has(name)) { skip = true; continue; }
      const attrs = parseDisplayAttributes(raw);
      if (!attrs) throw unverified();
      for (const [key, value] of attrs) {
        // A draft control can be a prose element, including a span or div.
        if (key === 'hidden' || key === 'inert' || key === 'data-card-status' ||
            key === 'data-display-action' && value === 'fill-draft' ||
            key === 'aria-hidden' && value.trim().toLowerCase() !== 'false') skip = true;
        if (key === 'style' && !visibleStyle(value)) skip = true;
      }
      if (!skip && keepEmphasis && (name === 'em' || name === 'i')) {
        stack.at(-1).emphasis = true;
        if (emphasis++ === 0) parts.push({ tag: '<em>' });
      }
    }
  }
  if (stack.length) throw unverified();
  if (!keepEmphasis) return checkedProseText(parts.join(''));
  // Validate the text before adding our own emphasis markers. Never let
  // encoded markup or an attribute become a range delimiter for speech.
  checkedProseText(parts.filter(part => typeof part === 'string').join(''));
  return parts.map(part => part.tag ?? part).join('').trim();
}

export function checkedProseText(value) {
  if (typeof value !== 'string') throw unverified();
  const text = value.trim();
  if (/<\/?[a-z!][^>]*>|<%|\{\{|\x60{3}|~~~|\uE000/iu.test(text)) throw unverified();
  if (!/[\p{L}\p{N}]/u.test(text)) throw new EmptyDisplayProse('PUBLIC_PROSE_EMPTY');
  return text;
}

// Unlike speech, a layout must reproduce every visible node, not skip a
// control or flatten a container. Only accept the sanitizer's inline subset.
export function readSanitizedProseBlocks(html) {
  const blocks = [], stack = [];
  const paragraphs = html.includes('<p>');
  let inParagraph = false, plain = '', fragment = '';
  function finish() {
    if (stack.length) throw unverified();
    // v17 renderProseBlocksHtml promotes pipe-separated rows to a table.
    // Treat its separator as structural, never as a standalone prose line.
    if (plain.includes('|')) for (const row of plain.split('\n')) {
      const cells = row.trim().replace(/^\||\|$/g, '').split('|');
      if (cells.length > 1 && cells.every(cell => /^:?-{2,}:?$/.test(cell.trim()))) throw unverified();
    }
    if (plain.trim()) blocks.push({ blockId: 'b' + blocks.length, text: plain, html: fragment });
    else if (fragment.trim() || inParagraph) throw unverified();
    plain = fragment = '';
  }
  for (const [token] of html.matchAll(/[^<]+|<[^<>]*>|</g)) {
    if (token === '<p>') {
      if (inParagraph) throw unverified();
      inParagraph = true;
    } else if (token === '</p>') {
      if (!inParagraph) throw unverified();
      finish();
      inParagraph = false;
    } else if (paragraphs && !inParagraph) {
      if (token.trim()) throw unverified();
    } else if (token === '<br>') {
      plain += '\n';
      fragment += token;
    } else if (token.startsWith('<')) {
      const tag = /^<(\/?)(em|i|b|strong|u|s)>$/.exec(token);
      if (!tag) throw unverified();
      if (!tag[1]) stack.push(tag[2]);
      else if (stack.pop() !== tag[2]) throw unverified();
      fragment += token;
    } else {
      const text = decodeHTML(token);
      const lines = inParagraph ? [text] : text.split(/\r\n?|\n/);
      for (const [index, line] of lines.entries()) {
        if (index) finish();
        plain += line;
        fragment += escapeDisplayHtml(line);
      }
    }
  }
  if (inParagraph) throw unverified();
  finish();
  if (!blocks.length) throw new EmptyDisplayProse();
  return blocks;
}

// The reader drops an entire inline style for a blocked image. Check the
// discarded declarations too: an image must never turn hidden text into prose.
function blockedBackground(original) {
  const tag = /^<([a-z][a-z0-9]*)\s+([^<>]*)>$/i.exec(original);
  if (!tag || !prose.has(tag[1].toLowerCase())) return false;
  const styles = parseDisplayAttributes(tag[2])?.filter(([key]) => key === 'style');
  if (styles?.length !== 1) return false;
  const style = styles[0][1];
  const rest = style.replace(/((?:^|;)\s*background(?:-image)?\s*:[^;()]*?)url\(\s*(['"]?)https?:\/\/[^\s;'"()\\]+\2\s*\)/i, '$1none');
  if (rest === style) return false;
  try { safeDisplayCss(rest); } catch { return false; }
  return visibleStyle(rest);
}

export function isolatedDisplayDiagnostic(row) {
  if (row?.code === 'DISPLAY_MARKUP_BLOCKED') {
    if (row.reason === 'script') return true;
    return row.reason === 'unsafe-css' && typeof row.original === 'string' && blockedBackground(row.original);
  }
  // The disabled button and its entire subtree are excluded by readSanitizedProse().
  return row?.code === 'DISPLAY_CONTROL_UNSUPPORTED' && row.reason === 'onclick' && /^<button\s/i.test(row.original);
}

/** Input: sanitized, panel-free reader HTML only. Never inspect a raw message or a view's text fallback. */
export function readPublicDisplayProse(view, options) {
  const { html, css = '', diagnostics = [] } = view ?? {};
  if (typeof html !== 'string' || typeof css !== 'string' || !Array.isArray(diagnostics) || view.displayError ||
      !diagnostics.every(isolatedDisplayDiagnostic)) throw unverified();
  const scene = readSanitizedProse(html, options);
  // A stylesheet can suppress arbitrary descendants. Never approximate its cascade by scraping text.
  if (css.trim()) throw unverified();
  return scene;
}

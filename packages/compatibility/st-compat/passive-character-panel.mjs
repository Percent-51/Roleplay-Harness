import { isDeepStrictEqual } from 'node:util';
import { cardTemplateSources } from '../clean-room-card-mapper.mjs';
import { authorAssetSpans } from '../html-author-panels.mjs';
import { readLegacyTemplateExtension } from '../legacy-template-namespace.mjs';
import { displayStatePath, escapeDisplayHtml, safeDisplayCss, sanitizeDisplayHtml } from '../play-display-regex.mjs';
import { passiveDraftOffers } from './passive-draft-offers.mjs';
import { parseDisplayDocument, parseDisplayStylesheet } from './vendor/display-parsers.mjs';

// The two containers can be mirrors, not two panels. Neither a matching ID nor
// an arbitrary similarly named extension can claim the other container's state.
function characterTemplate(original, placement, updateMode) {
  const source = original.data ?? original.character ?? original;
  const rows = [source.uiTemplates, source.ui_templates, readLegacyTemplateExtension(source.extensions)]
    .filter(value => value !== undefined);
  if (!rows.length || rows.some(list => !Array.isArray(list) || list.length !== 1 || !isDeepStrictEqual(list, rows[0]))) return;
  const sources = cardTemplateSources(original);
  if (sources.length !== rows.length || !sources.every(({ direct }) => direct?.index === 0)) return;
  const [template] = rows[0];
  if (template?.enabled !== true || template.disabled || template.scope !== 'character' || template.placement !== placement ||
      template.updateMode !== updateMode || typeof template.id !== 'string' || !template.id.trim() ||
      typeof template.htmlTemplate !== 'string' || !template.htmlTemplate.trim() || template.script || template.javascript ||
      !template.initialVariableState || typeof template.initialVariableState !== 'object' || Array.isArray(template.initialVariableState)) return;
  return template;
}

// sanitizeDisplayHtml canonicalizes tags, escapes attribute delimiters and
// separates styles. Its other callers can translate events into draft actions;
// this projection must reject even those translated instructions.
const layout = new Set(('section article main aside header footer div span p strong b em i u s small mark h1 h2 h3 h4 h5 h6 ' +
  'ul ol li dl dt dd table thead tbody tfoot tr th td caption colgroup col blockquote pre code br hr details summary ' +
  'nav input label figure figcaption time abbr sup sub kbd samp var wbr').split(' '));
const binding = /\{\{\s*([\w\u4e00-\u9fff-]+)\s*\}\}/g;
const resource = /\\|(?:url|(?:-webkit-)?image-set|src)\s*\(|@(?:font-face|import|namespace)|(?:https?|file|data|blob):/i;

// Unlike a read-only preview, the default view replaces an authored template.
// An unrecognized field may carry a second source of styles or behavior.
const staticFields = new Set(['id', 'name', 'title', 'enabled', 'disabled', 'scope', 'order', 'placement',
  'updateMode', 'htmlTemplate', 'css', 'initialVariableState', 'variableSchema']);

function preservesLayout(source, safe) {
  const tags = [], styles = [];
  let cursor = 0;
  for (const { start, end } of authorAssetSpans(source)) {
    if (source.slice(cursor, start).includes('<')) return false;
    cursor = end;
    const token = source.slice(start, end);
    if (token.startsWith('<!--')) continue;
    const style = /^<style\s*>([\s\S]*)<\/style\s*>$/i.exec(token);
    if (style) {
      if (style[1].trim()) styles.push(safeDisplayCss(style[1]));
      continue;
    }
    const tag = /^<\/?([a-z0-9]+)(?=[\s/>])/i.exec(token);
    if (!tag || !layout.has(tag[1].toLowerCase())) return false;
    tags.push(tag[0].toLowerCase());
  }
  // No auto-closed/rearranged elements or rewritten style blocks: selectors
  // such as :has(), :empty and :checked depend on the original structure.
  return !source.slice(cursor).includes('<') && styles.join('\n') === safe.css &&
    isDeepStrictEqual(tags, safe.html.match(/<\/?[a-z0-9]+\b/g) ?? []);
}

function passiveMarkup(template, state, onOffers, verified) {
  const { htmlTemplate, initialVariableState: initial } = template;
  const top = template.placement === 'top';
  if (/<%|\bdata-[\w-]+\s*=|javascript:/i.test(htmlTemplate)) return;
  if (verified && (template.id !== template.id.trim() || template.id === 'original-opening' ||
      Object.keys(template).some(key => !staticFields.has(key)))) return;
  const safe = sanitizeDisplayHtml(htmlTemplate);
  if (!safe.html.trim() || safe.removed.some(key => top || !/^on[a-z]+$/.test(key))) return;
  if (verified && !preservesLayout(htmlTemplate, safe)) return;
  const css = [safe.css, safeDisplayCss(template.css ?? '')].filter(Boolean).join('\n');
  if (resource.test(css) || css.includes('{{') || css.includes('<%')) return;
  const pieces = safe.html.split(/(<[^>]*>)/);
  const bindings = !top && (verified || onOffers) ? new Map() : undefined;
  let count = 0;
  for (const [index, piece] of pieces.entries()) {
    if (piece.startsWith('<')) {
      const tag = /^<\/?([a-z0-9]+)\b/.exec(piece)?.[1];
      if (!layout.has(tag) || piece.includes('{{') || /\sdata-|\son\w+=/.test(piece) || resource.test(piece) ||
          tag === 'input' && !piece.includes(' type="radio"') ||
          piece.includes(' role="button"') && !piece.includes(' aria-disabled="true"')) return;
      continue;
    }
    // Bind only scalar text. Inserting a span for the empty string would break
    // selectors such as :empty. Never scan the substituted text a second time.
    if (/[{]{2}|[}]{2}/.test(piece.replace(binding, ''))) return;
    let complete = true;
    pieces[index] = piece.replace(binding, (_, key) => {
      displayStatePath(key);
      if (!Object.hasOwn(initial, key) || !Object.hasOwn(state, key) ||
          !['string', 'number', 'boolean'].includes(typeof initial[key]) || typeof state[key] !== typeof initial[key]) {
        complete = false;
        return '';
      }
      count++;
      bindings?.set(key, String(state[key]));
      return escapeDisplayHtml(state[key]);
    });
    if (!complete) return;
  }
  if ((!count && !top) || count !== htmlTemplate.split('{{').length - 1) return;
  const panel = { id: template.id, placement: template.placement, mode: 'passive-state/v1', html: pieces.join(''), css };
  if (top) return { ...panel, source: 'verified-top/v1' };
  if (verified) panel.source = 'verified-controls/v1';
  if (bindings) {
    const offers = passiveDraftOffers({ source: htmlTemplate, diagnostics: safe.diagnostics, panel, bindings });
    if (verified && !offers) return;
    if (offers?.offers.length) onOffers?.(offers);
  }
  return panel;
}

export function passiveCharacterPanel(compiled, publicState, onOffers, { ejsEnabled = false } = {}) {
  if (compiled.family !== 'st-card' || typeof ejsEnabled !== 'boolean' ||
      compiled.cardUi.iframe !== ejsEnabled || compiled.authorScripts?.enabled !== ejsEnabled ||
      compiled.sessionTemplate || compiled.authorState || compiled.surfaces.length || compiled.stageApps.length) return;
  const template = characterTemplate(compiled.original, 'bottom', 'main');
  if (!template) return;
  try {
    return passiveMarkup(template, publicState, onOffers, ejsEnabled);
  } catch (error) {
    if (error.code !== 'DISPLAY_CSS' && error.code !== 'DISPLAY_BINDING') throw error;
  }
}

// A width must be a real declaration in a literal style attribute. A string
// containing the same spelling in a custom property or a title is not a slot.
function widthSlots(html) {
  const pending = [parseDisplayDocument(html)], slots = [];
  while (pending.length) {
    const node = pending.pop();
    for (const child of node.childNodes ?? []) pending.push(child);
    if (node.tagName === 'input' || node.tagName === 'label') return;
    for (const { name, value } of node.attrs ?? []) {
      if (/^(?:on|data-)|^(?:role|tabindex)$/.test(name)) return;
      if (!value.includes('{{')) continue;
      const loc = node.sourceCodeLocation?.attrs?.style;
      if (name !== 'style' || !loc) return;
      const raw = html.slice(loc.startOffset, loc.endOffset);
      if (/^style\s*=\s*(["'])([\s\S]*)\1$/i.exec(raw)?.[2] !== value) return;
      // Keep source offsets identical while parsing, never put a live value in the parser.
      const masked = value.replace(binding, token => '0'.repeat(token.length));
      const start = loc.endOffset - value.length - 1;
      for (const decl of parseDisplayStylesheet(masked).nodes) {
        if (decl.type !== 'decl') return;
        const offset = decl.source.start.offset;
        const match = /^width\s*:\s*(\{\{\s*([\w\u4e00-\u9fff-]+)\s*\}\})%(?=\s*(?:;|$))/i.exec(value.slice(offset));
        if (!match) continue;
        displayStatePath(match[2]);
        const at = start + offset + match[0].indexOf('{{');
        slots.push({ start: at, end: at + match[1].length, key: match[2] });
      }
    }
  }
  if (slots.length) return slots.sort((a, b) => a.start - b.start);
}

function compileTopReader(template) {
  const { variableState, initialVariableState, htmlTemplate, ...metadata } = template;
  if (variableState !== undefined && !isDeepStrictEqual(variableState, initialVariableState)) return;
  const slots = widthSlots(htmlTemplate);
  if (!slots) return;
  const render = state => {
    let cursor = 0, html = '';
    for (const { start, end, key } of slots) {
      const value = state[key];
      if (!Object.hasOwn(state, key) || !Number.isFinite(value) || value < 0 || value > 100) return;
      html += htmlTemplate.slice(cursor, start) + String(value);
      cursor = end;
    }
    return passiveMarkup({ ...metadata, initialVariableState, htmlTemplate: html + htmlTemplate.slice(cursor) }, state, undefined, true);
  };
  if (render(initialVariableState)) return render;
}

// Cache ownership, not public values or permission. A missing current value
// must not re-enable the same raw template as a message-level fallback.
const topReaders = new WeakMap();
export function topCharacterPanelReader(compiled, { ejsEnabled } = {}) {
  if (compiled.family !== 'st-card' || compiled.cardUi.iframe !== true || compiled.authorScripts?.enabled !== true || ejsEnabled !== true ||
      compiled.sessionTemplate || compiled.authorState || compiled.surfaces.length || compiled.stageApps.length) return;
  if (!topReaders.has(compiled)) {
    const template = characterTemplate(compiled.original, 'top', 'merge');
    let reader;
    try {
      if (template) reader = compileTopReader(template);
    } catch (error) {
      if (error.name !== 'CssSyntaxError' && error.code !== 'DISPLAY_CSS' && error.code !== 'DISPLAY_BINDING') throw error;
    }
    topReaders.set(compiled, reader);
  }
  return topReaders.get(compiled);
}

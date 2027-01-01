// Browser ESM: static markup and read-only state bindings, never author-code execution.
import { authorAssetSpans, htmlAuthorPanelFences, inlinePanelGroup, newHtmlAuthorPanelFences, panelCapturesLocal, panelTransfer, splitHtmlAuthorPanels } from './html-author-panels.mjs';
import { decodeHTML, decodeHTMLAttribute } from './st-compat/vendor/entities.mjs';
import { selectsLocalRadio, staticDisplayAction, staticDraftAttribute, staticLocalView, staticStepView, validLocalView,
  staticChoicePlan, validChoicePlan } from './static-display-actions.mjs';
import { protectedSpans, replaceWithProtectedBoundaries } from './workshop-semantics.mjs';
import { finishedDisclosure } from './finished-disclosure.mjs';
const issue = (code, message) => Object.assign(new Error(message), { code });
const tags = new Set('section article main aside header footer div span p strong b em i u s small mark h1 h2 h3 h4 h5 h6 ul ol li dl dt dd table thead tbody tfoot tr th td caption colgroup col blockquote pre code br hr a img audio video canvas source details summary nav button input label textarea select optgroup option fieldset legend output progress meter form figure figcaption time abbr sup sub kbd samp var wbr html head body title meta'.split(' '));
const svgTags = new Map('svg g circle ellipse path polygon polyline rect line text tspan defs linearGradient radialGradient stop clipPath mask pattern use title desc filter feTurbulence feColorMatrix feGaussianBlur feBlend feComposite feFlood feOffset feMerge feMergeNode'.split(' ').map(name => [name.toLowerCase(), name]));
const svgAttributes = new Map('viewBox preserveAspectRatio d points cx cy r rx ry x y x1 y1 x2 y2 width height fill fill-opacity fill-rule stroke stroke-width stroke-opacity stroke-dasharray stroke-dashoffset stroke-linecap stroke-linejoin stroke-miterlimit opacity transform pathLength gradientUnits gradientTransform offset stop-color stop-opacity clip-path clip-rule mask patternUnits patternContentUnits patternTransform text-anchor dominant-baseline font-size font-family focusable filter type baseFrequency numOctaves stitchTiles stdDeviation result in in2 values mode operator dx dy flood-color flood-opacity seed'.split(' ').map(name => [name.toLowerCase(), name]));
const voidTags = new Set(['br', 'hr', 'img', 'input', 'col', 'wbr', 'meta', 'source']);
// A Markdown converter can leave a paragraph end tag *inside* a following
// disclosure. Close the paragraph before the block, as the HTML reader does.
const paragraphBreaks = new Set(('article aside blockquote details div dl dt dd fieldset figcaption figure footer form ' +
  'h1 h2 h3 h4 h5 h6 header hr li main nav ol p pre section summary table ul').split(' '));
const paragraphBoundaries = new Set(['button', 'caption', 'html', 'table', 'td', 'th']);
const blockedTags = new Set(['script', 'iframe', 'object', 'embed', 'math', 'template', 'noscript', 'xmp', 'plaintext', 'foreignobject', 'animate', 'animatetransform', 'set', 'link', 'base']);
const privateParts = /^(?:__proto__|constructor|prototype|api[_-]?key|access[_-]?token|authorization|password|secret|cookie|credentials)$/i;
export const escapeDisplayHtml = value => String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/** Inspect the same sanitized static button declaration consumed by static-display-host. */
export function staticDisplayControlDeclarations(input) {
  const safe = sanitizeDisplayHtml(input), controls = [];
  for (const match of safe.html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/gi)) {
    const attrs = Object.fromEntries(attributes(match[1]) ?? []);
    controls.push({ label: decodeHTML(match[2].replace(/<[^>]*>/g, '')).trim(),
      text: attrs['data-display-fill-text'] ?? null, action: attrs['data-display-action'] ?? null,
      enabled: !Object.hasOwn(attrs, 'disabled'), mountable: true });
  }
  return { controls, removed: safe.removed, diagnostics: safe.diagnostics };
}
const decodeEntities = decodeHTML;
function decodeCssEscapes(css) {
  return css.replace(/\\([0-9a-fA-F]{1,6})\s?|\\([^\r\n\f0-9a-fA-F])/g, (_, hex, ch) => {
    if (ch !== undefined) return ch;
    const code = parseInt(hex, 16);
    if (!Number.isFinite(code) || code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return '\ufffd';
    return String.fromCodePoint(code);
  });
}
const unsafeCssPattern = /[<\u0000-\u0008\u000b\u000c\u000e-\u001f]|url\s*\(|@(?:import|namespace|charset)|expression\s*\(|(?:^|[;{}\s])behavior\s*:|-moz-binding/i;
export function safeDisplayCss(css = '') {
  if (typeof css !== 'string') throw issue('DISPLAY_CSS', 'CSS 必须为文本');
  // Keep original embedded artwork and local paint servers, never external resources.
  const checked = css.replace(/^\s*@charset\s+(?:"[\w-]+"|'[\w-]+')\s*;/i, '').replace(/url\s*\(\s*(?:"([^"]*)"|'([^']*)'|([^\s)'";]*))\s*\)/gi, (whole, double, single, bare) => {
    const value = (double ?? single ?? bare ?? '').trim();
    return /^#[\w-]+$/.test(value) || safeEmbeddedImage(value) ? '' : whole;
  });
  if (unsafeCssPattern.test(checked) || unsafeCssPattern.test(decodeCssEscapes(checked)))
    throw issue('DISPLAY_CSS', 'CSS 包含外部资源或执行语法');
  return css;
}
function safeEmbeddedAudio(value) {
  return /^data:audio\/(?:mpeg|mp3|ogg|wav|webm|aac|flac|mp4);base64,[a-z\d+/=\s]+$/i.test(value);
}
function safeEmbeddedVideo(value) {
  return /^data:video\/(?:mp4|webm|ogg);base64,[a-z\d+/=\s]+$/i.test(value);
}
function sanitizeStyleBlockCss(css = '') {
  if (typeof css !== 'string') throw issue('DISPLAY_CSS', 'CSS 必须为文本');
  let stripped = false;
  // Strip CSS comments so benign author comments like /* <div> */ never drop the stylesheet.
  let cleaned = css.replace(/\/\*[\s\S]*?\*\//g, '');
  // Strip harmless @charset and unsafe @import / @namespace rules instead of dropping the whole stylesheet.
  cleaned = cleaned.replace(/@charset\s+(?:"[\w-]+"|'[\w-]+')\s*;/gi, '');
  cleaned = cleaned.replace(/@(?:import|namespace)\s+(?:url\(\s*(?:"[^"]*"|'[^']*'|[^)]*)\s*\)|"[^"]*"|'[^']*')[^;{}]*(?:;|$)|@(?:import|namespace)\b[^;{}]*(?:;|$)/gi, () => { stripped = true; return ''; });
  // Replace non-local / non-embedded-image url(...) with none while keeping safe #id and data:image/* URIs.
  cleaned = cleaned.replace(/url\s*\(\s*(?:"([^"]*)"|'([^']*)'|([^)'";]*))\s*\)/gi, (whole, double, single, bare) => {
    const value = (double ?? single ?? bare ?? '').trim();
    if (/^#[\w-]+$/.test(value) || safeEmbeddedImage(value)) return whole;
    stripped = true;
    return 'none';
  });
  // Strip legacy script-bearing CSS properties individually rather than discarding the entire card theme.
  cleaned = cleaned.replace(/expression\s*\([^)]*\)/gi, () => { stripped = true; return 'none'; });
  cleaned = cleaned.replace(/(^|[;{}\s])(?:behavior|-moz-binding)\s*:[^;{}]*/gi, (_whole, lead) => { stripped = true; return lead; });
  cleaned = cleaned.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
  // Escape literal '<' inside quoted CSS strings so it cannot break out of <style>.
  cleaned = cleaned.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, token => token.replace(/</g, '\\3c '));
  safeDisplayCss(cleaned);
  return { css: cleaned, stripped };
}
function unclosedStyleCssEnd(tail) {
  if (!/^\s*(?:\/\*[\s\S]*?\*\/\s*)*(?:@(?:media|keyframes|supports|font-face|import|charset|layer|container|namespace)\b|:root\b|[.#*a-zA-Z\[][^{}<>]{0,160}\{)/i.test(tail))
    return -1;
  let depth = 0, quote = null, escaped = false;
  for (let idx = 0; idx < tail.length; idx++) {
    const ch = tail[idx];
    if (quote) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '/' && tail[idx + 1] === '*') {
      const end = tail.indexOf('*/', idx + 2);
      if (end < 0) return tail.length;
      idx = end + 1;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === '{') { depth++; continue; }
    if (ch === '}') { if (depth > 0) depth--; continue; }
    if (ch === '<' && depth === 0 && /^<\/?(?:div|section|main|article|header|footer|aside|nav|table|p|h[1-6]|ul|ol|details|form|canvas|body|head|html)\b/i.test(tail.slice(idx))) {
      return idx;
    }
  }
  return tail.length;
}
function safeEmbeddedImage(value) {
  if (/^data:image\/(?:png|jpeg|gif|webp);base64,[a-z\d+/=]+$/i.test(value)) return true;
  const svg = /^data:image\/svg\+xml(?:;(?:charset=)?[\w-]+)?(;base64)?,([\s\S]*)$/i.exec(value);
  if (!svg) return false;
  try {
    const source = svg[1] ? atob(svg[2]) : decodeURIComponent(svg[2]);
    const clean = sanitizeDisplayHtml(source);
    return /^\s*<svg\b/i.test(source) && clean.removed.length === 0 && !clean.css;
  } catch { return false; }
}
export { attributes as parseDisplayAttributes };
function attributes(source) {
  const result = []; let rest = source;
  while (rest.trim()) {
    rest = rest.trimStart();
    if (rest === '/') break;
    // HTML attribute names may contain stray quotes from an authoring error.
    // Keep the preceding parsed style; the attribute allowlist rejects these names.
    const match = /^([^\s/=>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/.exec(rest);
    if (!match) return null;
    const name = match[1].toLowerCase();
    let value = match[2] ?? match[3] ?? match[4] ?? '', length = match[0].length;
    // Recover the observed same-quote font-family authoring error only when
    // a complete font list and the enclosing style value can be identified.
    // A quote followed by an event attribute is not a CSS font declaration.
    if (name === 'style' && /(?:^|;)\s*font-family\s*:\s*$/i.test(value) && (match[2] !== undefined || match[3] !== undefined)) {
      const quote = match[2] !== undefined ? '"' : "'", tail = quote + rest.slice(length);
      const family = /^(?:'[^'<>;\r\n]+'|"[^"<>;\r\n]+"|[\w -]+)(?:\s*,\s*(?:'[^'<>;\r\n]+'|"[^"<>;\r\n]+"|[\w -]+))*\s*;/.exec(tail);
      const suffix = family && new RegExp(`^([^${quote}<>]*)${quote}(?=\\s|/|$)`).exec(tail.slice(family[0].length));
      if (suffix) { value += family[0] + suffix[1]; length += family[0].length - 1 + suffix[0].length; }
    }
    result.push([name, decodeHTMLAttribute(value)]); rest = rest.slice(length);
  }
  return result;
}
function tagEnd(source, start) {
  let quote = null, beforeValue = false, unquotedValue = false;
  for (let i = start + 1; i < source.length; i++) {
    const c = source[i];
    if (quote) { if (c === quote) quote = null; continue; }
    if (c === '>') return i + 1;
    if (unquotedValue) { if (/\s/.test(c)) unquotedValue = false; continue; }
    if (beforeValue) {
      if (/\s/.test(c)) continue;
      if (c === '"' || c === "'") quote = c; else unquotedValue = true;
      beforeValue = false;
    } else if (c === '=') beforeValue = true;
  }
  return -1;
}
/** CSS is returned separately: never put it in the host document's style tree. */
export function sanitizeDisplayHtml(input = '') {
  return sanitize(input);
}

/** UTF-16 ranges in the input itself, not a search for the displayed caption.
 * Closing a tag implicitly for display cannot attribute later prose to it. */
export function staticDraftRanges(input) {
  const ranges = [];
  if (input.includes('<') && /data-(?:prompt|slash|display-action)|onclick/iu.test(input)) sanitize(input, ranges);
  return ranges;
}

// A later pass can no longer distinguish a passive name from a span whose
// event was stripped. Inspect only this header, while its source is intact.
function plainIdTabLabel(source, start) {
  let seenSpan = false, inSpan = false;
  for (let i = source.indexOf('<', start); i !== -1;) {
    const end = tagEnd(source, i);
    if (end < 0) return false;
    const token = source.slice(i, end);
    if (!inSpan && /^<\/div\s*>$/i.test(token)) return true;
    if (inSpan && /^<\/span\s*>$/i.test(token)) inSpan = false;
    else {
      const span = !seenSpan && /^<span(\s[\s\S]*)?>$/i.exec(token);
      if (!span) return false;
      const attrs = attributes(span[1] ?? '');
      if (!attrs || attrs.some(([key]) => !['style', 'class', 'title'].includes(key))) return false;
      seenSpan = inSpan = true;
    }
    i = source.indexOf('<', end);
  }
  return false;
}

function sanitize(input, drafts) {
  const source = String(input), output = [], stack = [], css = [], removed = [], diagnostics = [];
  const draftStarts = drafts && [];
  let idTabDepth;
  const closeThrough = (index, end) => {
    if (idTabDepth !== undefined && index <= idTabDepth) idTabDepth = undefined;
    if (draftStarts) {
      const start = draftStarts[index];
      if (start !== undefined && end !== undefined) {
        // Nested controls are one span in the original outer declaration.
        while (drafts.length && drafts.at(-1).start > start) drafts.pop();
        drafts.push({ start, end });
      }
      draftStarts.length = index;
    }
    while (stack.length > index) {
      const closed = stack.pop();
      output.push(`</${svgTags.get(closed) ?? closed}>`);
    }
  };
  const closeParagraph = end => {
    for (let index = stack.length - 1; index >= 0; index--) {
      if (stack[index] === 'p') return closeThrough(index, end);
      if (paragraphBoundaries.has(stack[index]) || paragraphBreaks.has(stack[index])) return;
    }
  };
  const radioTargets = /<label\b/i.test(source) && /\bonclick\s*=/i.test(source) ? new Map() : null;
  const localLabels = [];
  const stepOwners = new Map();
  let stepView, scripts = 0;
  let attributeDiagnostic;
  const reject = (reason, original, start, classification = 'dangerous') => {
    const explanation = classification === 'unsupported' ? '该属性或格式尚未支持静态映射' :
      reason === 'script' ? '静态模板不执行脚本，包括外链脚本和父窗访问代码' :
      reason === 'unsafe-css' || reason.startsWith('svg:') ? '样式含外部资源或执行语法' :
      /^on/.test(reason) ? '静态模板不执行事件代码' :
      ['src', 'href', 'xlink:href'].includes(reason) ? '资源只允许安全内嵌图片或文档内锚点，不访问网络或文件' :
      '该标签或属性包含执行、嵌套文档或外部访问能力';
    removed.push(reason);
    if (reason.startsWith('attribute:')) {
      if (!attributeDiagnostic) {
        attributeDiagnostic = { code: 'DISPLAY_MARKUP_BLOCKED', reason: 'attribute:*', classification, original, start, end: start + original.length, count: 0, attributes: {} };
        diagnostics.push(attributeDiagnostic);
      }
      attributeDiagnostic.count++;
      attributeDiagnostic.attributes[reason] = (attributeDiagnostic.attributes[reason] ?? 0) + 1;
      attributeDiagnostic.message = `已拦截 ${attributeDiagnostic.count} 处未支持的属性：该属性或格式尚未支持静态映射`;
    } else diagnostics.push({ code: 'DISPLAY_MARKUP_BLOCKED', reason, message: `已拦截 ${reason}：${explanation}`,
      classification, original, start, end: start + original.length });
  };
  let i = 0;
  while (i < source.length) {
    if (source[i] !== '<') {
      const next = source.indexOf('<', i), end = next < 0 ? source.length : next;
      output.push(escapeDisplayHtml(decodeEntities(source.slice(i, end)))); i = end; continue;
    }
    if (source.startsWith('<!--', i)) { const end = source.indexOf('-->', i + 4); i = end < 0 ? source.length : end + 3; continue; }
    const end = tagEnd(source, i);
    if (end < 0) {
      // Malformed quoted srcdoc is still a nested document, not display text.
      // Without a trustworthy tag boundary, keep the entire rejected source
      // in diagnostics rather than printing its HTML/CSS/JS to the player.
      const blocked = /^<\s*([a-zA-Z][\w-]*)\b/.exec(source.slice(i));
      if (blockedTags.has(blocked?.[1].toLowerCase())) reject(blocked[1].toLowerCase(), source.slice(i), i);
      else output.push(escapeDisplayHtml(source.slice(i)));
      break;
    }
    const start = i, token = source.slice(i, end), match = /^<\s*(\/?)\s*([a-zA-Z][\w-]*)([\s\S]*?)>$/.exec(token); i = end;
    if (/^<!doctype\s+html\s*>$/i.test(token)) { output.push('<!doctype html>'); continue; }
    if (!match) { output.push(escapeDisplayHtml(token)); continue; }
    const closing = !!match[1], name = match[2].toLowerCase();
    if (!closing && (blockedTags.has(name) || name === 'style')) {
      const tail = source.slice(i), close = new RegExp(`<\\/\\s*${name}\\s*>`, 'i').exec(tail);
      const content = close ? tail.slice(0, close.index) : tail;
      if (name === 'script') {
        scripts++;
        if (scripts === 1 && close && !match[3].trim() && !stack.includes('svg')) stepView = staticStepView(content);
      }
      if (name === 'style' && !close) {
        const cssEnd = !stack.includes('pre') && !stack.includes('code') ? unclosedStyleCssEnd(tail) : -1;
        if (cssEnd < 0) { output.push(escapeDisplayHtml(token)); continue; }
        const cssChunk = tail.slice(0, cssEnd);
        try {
          const sanitizedCss = sanitizeStyleBlockCss(cssChunk);
          if (sanitizedCss.css.trim()) css.push(sanitizedCss.css);
          if (sanitizedCss.stripped) reject('unsafe-css', '@import/external-url', start);
        } catch { reject('unsafe-css', source.slice(start, i + cssEnd), start); }
        i += cssEnd;
        continue;
      }
      if (name === 'style') {
        try {
          const sanitizedCss = sanitizeStyleBlockCss(content);
          if (sanitizedCss.css.trim()) css.push(sanitizedCss.css);
          if (sanitizedCss.stripped) reject('unsafe-css', '@import/external-url', start);
        } catch { reject('unsafe-css', source.slice(start, i + close.index + close[0].length), start); }
      }
      else reject(name, source.slice(start, close ? i + close.index + close[0].length : ['link', 'base', 'embed'].includes(name) ? end : source.length), start);
      // Void resource tags cannot consume the following safe panel.
      i = close ? i + close.index + close[0].length : ['link', 'base', 'embed'].includes(name) ? end : source.length; continue;
    }
    if (blockedTags.has(name)) { reject(name, token, start); continue; }
    const inSvg = name === 'svg' || stack.includes('svg');
    if (inSvg ? !svgTags.has(name) : !tags.has(name)) { output.push(escapeDisplayHtml(token)); continue; }
    if (closing) {
      if (name === 'p') { closeParagraph(end); continue; }
      const index = stack.lastIndexOf(name);
      if (index >= 0) closeThrough(index, end);
      continue;
    }
    const attrs = attributes(match[3]);
    if (!attrs) { reject('malformed-attribute', token, start, 'unsupported'); continue; }
    if (!inSvg && paragraphBreaks.has(name)) closeParagraph();
    if (name === 'meta' && !((attrs.some(([key, value]) => key === 'charset' && /^[\w-]+$/.test(value))) ||
      attrs.some(([key, value]) => key === 'name' && /^(?:viewport|color-scheme)$/i.test(value)))) { reject('meta', token, start); continue; }
    const clean = [], seen = new Set();
    const declared = Object.fromEntries(attrs.slice().reverse());
    if (declared.id && name === 'div' && !inSvg && !attrs.some(([k]) => /^(on|data-|disabled|readonly)/.test(k)))
      stepOwners.set(declared.id, output.length);
    const eventSource = attrs.find(([key]) => key === 'onclick')?.[1];
    const carried = declared['data-rph-local-view'];
    const parsedView = name === 'div' && !inSvg && (eventSource?.includes('getElementById') || eventSource?.includes('closest'))
      ? staticLocalView(eventSource) : null;
    // A malformed declaration cannot bind a tab or turn it into a draft.
    const idTab = name === 'div' && !inSvg && (parsedView?.startsWith('id-tab ') ||
      carried === 'id-tab' || carried?.startsWith('id-tab '));
    const inIdTab = idTabDepth !== undefined;
    if (idTab && !inIdTab) idTabDepth = stack.length;
    // Never reinterpret the same header or its contents as a composer action.
    const tabOnly = idTab || inIdTab;
    if (radioTargets && declared.id) {
      radioTargets.set(declared.id, !radioTargets.has(declared.id) && !inSvg && name === 'input' && declared.type === 'radio' &&
        !Object.hasOwn(declared, 'disabled') && declared['aria-disabled'] !== 'true' &&
        !attrs.some(([key]) => key.startsWith('on') || ['data-display-action', 'data-slash', 'data-prompt'].includes(key)));
    }
    const control = ['button', 'input', 'a'].includes(name) || declared.role === 'button' || eventSource !== undefined ||
      Object.hasOwn(declared, 'data-prompt') || Object.hasOwn(declared, 'data-slash');
    const explicit = !tabOnly && declared['data-display-action'] === 'fill-draft';
    const slash = Object.hasOwn(declared, 'data-slash');
    const single = slash && !inSvg && attrs.filter(([k]) => k === 'data-slash').length === 1 &&
      !attrs.some(([k]) => k.startsWith('on') || k === 'data-prompt' || k.startsWith('data-display-') ||
        /^data-(?:choice|action|command)(?:-|$)/.test(k) || k === 'data-rph-choice' || k === 'data-rph-local-view' ||
        k === 'formaction' || k === 'href');
    const action = explicit || tabOnly ? null : slash ? (single ? staticDraftAttribute(declared['data-slash']) : null) :
      Object.hasOwn(declared, 'data-prompt') ? { text: declared['data-prompt'] } : control && eventSource ? staticDisplayAction(eventSource) : null;
    // AT is sanitized twice. Preserve only the closed, data-only local declaration on re-entry.
    let localView;
    if (name === 'div' && !inSvg && !inIdTab && !explicit && !action && !Object.hasOwn(declared, 'disabled') && declared['aria-disabled'] !== 'true' &&
        !attrs.some(([k]) => k.startsWith('data-display-') || k === 'data-slash' || k === 'data-prompt') &&
        attrs.filter(([k]) => k.startsWith('on') || k === 'data-rph-local-view').length === 1) {
      if (parsedView) localView = parsedView;
      else if (validLocalView(carried)) localView = carried;
      if (idTab && (attrs.length !== Object.keys(declared).length ||
          attrs.some(([k]) => !['class', 'id', 'title', 'style', 'onclick', 'data-rph-local-view'].includes(k)) ||
          !plainIdTabLabel(source, end))) localView = null;
    }
    let choice;
    const button = name === 'button' && declared.type === 'button';
    const choiceData = declared['data-rph-choice'];
    if ((button || localView?.startsWith('pages ')) && !inSvg && !tabOnly && !action && !explicit && !Object.hasOwn(declared, 'disabled') &&
        declared['aria-disabled'] !== 'true' && !attrs.some(([k]) => k === 'data-slash' || k === 'data-prompt' ||
          k.startsWith('data-display-') && !(k === 'data-display-action' && button && !eventSource && declared[k] === 'local-choice')) &&
        attrs.filter(([k]) => k.startsWith('on') || k === 'data-rph-choice').length === 1) {
      if (eventSource?.includes('closest')) choice = staticChoicePlan(eventSource, localView);
      else if (validChoicePlan(choiceData) && choiceData.startsWith('pick ') !== button) choice = choiceData;
    }
    if (choice) {
      clean.push('data-rph-choice="' + choice + '"');
      if (button) clean.push('data-display-action="local-choice"');
    }
    const unsupported = !localView && !choice && !explicit && !action && (idTab ||
      (inIdTab && (control || Object.hasOwn(declared, 'data-display-action'))) || (control && (eventSource !== undefined || slash)));
    const localLabel = radioTargets && !inIdTab && unsupported && !inSvg && name === 'label' && !Object.hasOwn(declared, 'data-slash') &&
      !Object.hasOwn(declared, 'disabled') && declared['aria-disabled'] !== 'true' &&
      attrs.filter(([key]) => key.startsWith('on')).length === 1 && selectsLocalRadio(eventSource, declared.for);
    if (localView) {
      clean.push(`data-rph-local-view="${localView}"`);
    } else if (localLabel) {
      localLabels.push({ index: output.length, target: declared.for, original: token, start, end });
    } else if (unsupported) {
      const reason = Object.hasOwn(declared, 'data-slash') ? 'data-slash' : 'onclick';
      const message = reason === 'data-slash' ? '不支持的控件：静态显示仅支持单独的普通文本或纯 /send 文本填草稿' : '不支持的控件：该事件无法安全映射为只填草稿';
      diagnostics.push({ code: 'DISPLAY_CONTROL_UNSUPPORTED', reason, classification: 'unsupported', message, original: token, start, end });
      clean.push('disabled', 'aria-disabled="true"', `title="${escapeDisplayHtml(message)}"`);
    } else if (action) {
      clean.push(action.selector ? `data-display-fill-selector="${escapeDisplayHtml(action.selector)}"` : `data-display-fill-text="${escapeDisplayHtml(action.text)}"`);
      clean.push('data-display-action="fill-draft"');
    }
    let externalImage = false;
    for (const [key, value] of attrs) {
      if (seen.has(key)) continue; seen.add(key);
      if (unsupported && (key === 'data-slash' || key === 'data-prompt')) continue;
      if (key === 'data-rph-local-view' || key === 'data-rph-choice' || key === 'data-display-action' && value === 'local-choice') continue;
      if (key === 'onclick' && control) { if (unsupported && !localLabel) removed.push(key); continue; }
      if (name === 'label' && unsupported && key === 'for') continue;
      if ((action || unsupported) && ['data-display-action', 'data-display-fill-text', 'data-display-fill-selector'].includes(key) ||
        unsupported && !localLabel && ['title', 'disabled', 'aria-disabled'].includes(key)) continue;
      if (/^on|^srcdoc$|^formaction$|^action$|^srcset$|^poster$/i.test(key)) { reject(key, token, start); continue; }
      if (key === 'xmlns' && inSvg && value === 'http://www.w3.org/2000/svg') { clean.push(`xmlns="${value}"`); continue; }
      if (['class', 'id', 'title', 'role', 'colspan', 'rowspan', 'width', 'height', 'alt', 'lang', 'dir', 'tabindex', 'name', 'label', 'for', 'value', 'placeholder', 'rows', 'cols', 'maxlength', 'min', 'max', 'step', 'datetime'].includes(key) || /^(?:data|aria)-[\w-]+$/.test(key))
        clean.push(`${key}="${escapeDisplayHtml(value)}"`);
      else if (['hidden', 'open', 'checked', 'selected', 'disabled', 'readonly', 'required', 'multiple'].includes(key) || ['audio', 'video'].includes(name) && ['controls', 'loop', 'muted', 'playsinline'].includes(key)) clean.push(key);
      else if (key === 'preload' && ['audio', 'video'].includes(name) && /^(?:none|metadata|auto|)$/i.test(value)) clean.push(`preload="${escapeDisplayHtml(value)}"`);
      else if (key === 'type' && name === 'source' && /^(?:audio|video)\/[\w.+-]+$/i.test(value)) clean.push(`type="${escapeDisplayHtml(value)}"`);
      else if (key === 'type' && ['button', 'input'].includes(name)) {
        if (/^(?:button|text|number|radio|checkbox|range|hidden|search|email|tel|url|date|time|color)$/.test(value)) clean.push(`type="${value}"`);
        else reject('input-type', token, start);
      }
      else if (name === 'meta' && ['charset', 'content'].includes(key)) clean.push(`${key}="${escapeDisplayHtml(value)}"`);
      else if (key === 'style') { try { clean.push(`style="${escapeDisplayHtml(safeDisplayCss(value))}"`); } catch { reject('unsafe-css', token, start); } }
      else if (key === 'href' && name === 'a') {
        const compact = value.replace(/[\s\u0000-\u001f\u007f]/g, '');
        if (/^#[\w-]*$/.test(compact)) clean.push(`href="${escapeDisplayHtml(compact)}"`); else reject('href', token, start);
      } else if (key === 'src' && ['audio', 'video', 'source'].includes(name)) {
        if (safeEmbeddedAudio(value) || safeEmbeddedVideo(value)) clean.push(`src="${escapeDisplayHtml(value)}"`);
        else reject('src', token, start);
      } else if (key === 'src' && name === 'img') {
        if (safeEmbeddedImage(value)) clean.push(`src="${escapeDisplayHtml(value)}"`);
        else {
          if (/^https?:\/\//i.test(value)) {
            clean.push(`data-display-image-url="${escapeDisplayHtml(value)}"`, 'hidden'); externalImage = true;
          }
          reject('src', token, start);
        }
      } else if (inSvg && ['href', 'xlink:href'].includes(key)) {
        if (/^#[\w-]+$/.test(value)) clean.push(`href="${escapeDisplayHtml(value)}"`); else reject(key, token, start);
      } else if (inSvg && svgAttributes.has(key)) {
        try { safeDisplayCss(value); clean.push(`${svgAttributes.get(key)}="${escapeDisplayHtml(value)}"`); } catch { reject(`svg:${key}`, token, start); }
      } else reject(`attribute:${key}`, token, start, 'unsupported');
    }
    const selfClosing = inSvg && /\/\s*>$/.test(token);
    if (drafts && (action || explicit)) {
      if (voidTags.has(name) || selfClosing) drafts.push({ start, end });
      else draftStarts[stack.length] = start;
    }
    output.push(`<${inSvg ? svgTags.get(name) : name}${clean.length ? ' ' + clean.join(' ') : ''}${selfClosing ? '/' : ''}>`); if (!voidTags.has(name) && !selfClosing) stack.push(name);
    if (externalImage) output.push('<span data-display-image-notice role="status">图片需网络授权</span>');
    if (name === 'textarea' || name === 'title' && !inSvg) {
      const close = new RegExp(`<\\/\\s*${name}\\s*>`, 'i').exec(source.slice(i));
      const textEnd = close ? i + close.index : source.length;
      output.push(escapeDisplayHtml(decodeEntities(source.slice(i, textEnd)))); i = textEnd;
    }
  }
  if (scripts === 1 && stepView && stepOwners.has(stepView.owner)) {
    const index = stepOwners.get(stepView.owner);
    output[index] = output[index].replace('<div ', '<div data-rph-local-view="' + stepView.plan + '" ');
  }
  // Resolve forward references against unique, surviving controls only. An
  // unsupported label must not activate its target via the browser default.
  for (const { index, target, ...location } of localLabels) {
    const enabled = radioTargets.get(target);
    const message = '不支持的控件：未找到唯一可用的本页单选目标';
    const binding = enabled ? `for="${escapeDisplayHtml(target)}"` : `disabled aria-disabled="true" title="${message}"`;
    output[index] = `<label ${binding}` + output[index].slice(6);
    if (!enabled) {
      removed.push('onclick');
      diagnostics.push({ code: 'DISPLAY_CONTROL_UNSUPPORTED', reason: 'onclick', classification: 'unsupported', message, ...location });
    }
  }
  closeThrough(0);
  return { html: output.join(''), css: css.filter(Boolean).join('\n'), removed: [...new Set(removed)], diagnostics };
}
/** Split already sanitized document markup; fragment callers keep their original path. */
export function displayDocumentParts(html) {
  const root = /<html\b([^>]*)>/i.exec(html), body = /<body\b([^>]*)>/i.exec(html);
  if (!root && !body && !/^\s*<!doctype html>/i.test(html)) return null;
  const head = /<head\b[^>]*>([\s\S]*?)<\/head>/i.exec(html);
  // A regex replacement can insert a whole document between two paragraphs.
  // Strip document chrome, never the surrounding narrative or a second body.
  const stripChrome = text => text.replace(/<!doctype html>|<\/?(?:html|body)\b[^>]*>|<head\b[^>]*>[\s\S]*?<\/head>/gi, '');
  if (body) {
    const start = body.index + body[0].length, end = html.indexOf('</body>', start);
    if (stripChrome(html.slice(0, body.index)).trim() || end !== -1 && stripChrome(html.slice(end + 7)).trim() ||
        /<body\b/i.test(html.slice(start)))
      return { htmlAttributes: '', bodyAttributes: '', head: '', body: stripChrome(html) };
  }
  const content = body ? html.slice(body.index + body[0].length).replace(/<\/body>[\s\S]*$/i, '') : stripChrome(html);
  return { htmlAttributes: root?.[1] ?? '', bodyAttributes: body?.[1] ?? '', head: head?.[1] ?? '', body: content };
}
export function displayStatePath(key) {
  const path = String(key).replace(/^stat_data\./, '').split('.');
  if (path.some(part => !/^[\w\u4e00-\u9fff-]+$/.test(part) || privateParts.test(part))) throw issue('DISPLAY_BINDING', '变量绑定路径无效或非公开字段');
  return path;
}
function stateValue(state, path) {
  let value = state;
  for (const key of path) value = value && typeof value === 'object' && Object.hasOwn(value, key) ? value[key] : undefined;
  return value === undefined || value === null ? '—' : typeof value === 'object' ? JSON.stringify(value) : String(value);
}
/** Compile static fallback HTML and a declarative, read-only public-state binding list. */
export function compileDisplayTemplate({ html = '', css = '', initialState = {} } = {}) {
  const bindings = [], safe = sanitizeDisplayHtml(html);
  if (safe.removed.length) throw Object.assign(issue('DISPLAY_TEMPLATE_UNSAFE', '模板含无法静态映射的内容'), { diagnostics: safe.diagnostics, original: String(html) });
  const combinedCss = [safe.css, safeDisplayCss(css)].filter(Boolean).join('\n');
  // Bind only text nodes. A span inserted in an attribute is not a valid binding.
  const bound = safe.html.split(/(<[^>]*>)/g).map(piece => piece.startsWith('<') ? piece : piece.replace(/\{\{\s*(?:stat_data\.)?([\w.\u4e00-\u9fff-]+)\s*\}\}/g, (whole, key) => {
    if (['user', 'char'].includes(key)) return whole;
    const path = displayStatePath(key), marker = `binding-${bindings.length}`;
    bindings.push({ marker, path }); return `<span data-card-state="${marker}">${escapeDisplayHtml(stateValue(initialState, path))}</span>`;
  })).join('');
  if (/\{\{\s*(?:stat_data\.)?[\w.\u4e00-\u9fff-]+\s*\}\}/.test(bound.replace(/\{\{\s*(?:user|char)\s*\}\}/gi, '')))
    throw issue('DISPLAY_BINDING', '变量只能绑定文本内容，属性绑定需要适配');
  return { html: bound, css: combinedCss, bindings };
}
// Trusted generated code for opaque custom-ui frames; it cannot call actions or reach a parent API.
function subscribeBindings(bindings, root) {
  const api = window.RPH_UI;
  if (!api || typeof api.subscribe !== 'function') return;
  const render = snapshot => {
    const values = snapshot?.values ?? {};
    for (const binding of bindings) {
      let value = values;
      for (const key of binding.path) value = value && typeof value === 'object' && Object.hasOwn(value, key) ? value[key] : undefined;
      const text = value == null ? '—' : typeof value === 'object' ? JSON.stringify(value) : String(value);
      for (const node of root.querySelectorAll(`[data-card-state="${binding.marker}"]`)) node.textContent = text;
    }
  };
  let unsubscribe;
  const connect = () => { unsubscribe = api.subscribe(render); };
  // Host's subscribe can fire before template nodes have been parsed.
  if (root.readyState === 'loading') window.addEventListener('DOMContentLoaded', connect, { once: true }); else connect();
  window.addEventListener('pagehide', () => unsubscribe?.(), { once: true });
}
export function createDisplayBindingScript(bindings) {
  for (const binding of bindings) { displayStatePath(binding.path.join('.')); if (!/^binding-\d+$/.test(binding.marker)) throw issue('DISPLAY_BINDING', '绑定标识无效'); }
  return bindings.length ? `(${subscribeBindings.toString()})(${JSON.stringify(bindings).replace(/</g, '\\u003c')},document);` : '';
}

const hiddenNames = ['UpdateVariable', 'ui_template_updates', 'initvar', 'StatusPlaceHolderImpl', 'think', 'thinking', 'thought', 'analysis', 'reasoning', 'scratchpad', 'cot', 'ui'];
const streamNames = [...hiddenNames, 'status'];
function holdStreamingTail(input, streaming) {
  let cut = input.length;
  if (streaming) {
    // Hidden payloads may contain status-like text; they are not public status blocks.
    let probe = input;
    for (const name of hiddenNames) probe = probe.replace(new RegExp(`<\\s*${name}\\b[^>]*>[\\s\\S]*?(?:<\\s*\\/\\s*${name}\\s*>|$)`, 'gi'), block => ' '.repeat(block.length));
    const opening = /<\s*status\b[^>]*>/gi; let match;
    while ((match = opening.exec(probe))) {
      const close = /<\s*\/\s*status\s*>/i.exec(probe.slice(opening.lastIndex));
      if (!close) { cut = Math.min(cut, match.index); break; }
      opening.lastIndex += close.index + close[0].length;
    }
    if (/[\ud800-\udbff]$/.test(input)) cut = Math.min(cut, input.length - 1);
  }
  const last = input.lastIndexOf('<');
  if (last >= 0) {
    const tail = input.slice(last).toLowerCase().replace(/^<\s*/, '<').replace(/^<\/\s*/, '</').trimEnd();
    // '<' alone is ambiguous: hold only while streaming, reveal after completion.
    const names = streaming ? streamNames : hiddenNames;
    if ((streaming && tail === '<') || names.some(name => [`<${name.toLowerCase()}>`, `</${name.toLowerCase()}>`].some(full => full.startsWith(tail) && tail !== full))) cut = Math.min(cut, last);
  }
  return { visible: input.slice(0, cut), deferred: input.slice(cut) };
}
function hideInternalBlocks(input, streaming = false) {
  const names = new Set(hiddenNames.map(name => `tag:${name.toLowerCase()}`));
  return removeAuthorBlockRanges(input, authorBlockRanges(input).filter(block => names.has(block.key)), [], streaming);
}
function compileRegex(source, flags = '') {
  if (typeof source !== 'string' || !source) throw issue('DISPLAY_REGEX', '缺少查找表达式');
  if (source.startsWith('/')) {
    const end = source.lastIndexOf('/'); if (end < 1) throw issue('DISPLAY_REGEX', '表达式分隔符不完整');
    return new RegExp(source.slice(1, end), source.slice(end + 1) || flags);
  }
  return new RegExp(source, flags);
}
const authorWrapperTokens = /<<<(\/?\p{L}[\p{L}\p{N}_:.-]*)>>>|<\s*\/?\s*([A-Za-z][\w:.-]*)(?:[^"'<>]|"[^"]*"|'[^']*')*>/gu;
const machineName = /(?:^|[_.:-])(?:state|status|delta|update|patch|data|json|snapshot|variables?)(?:[_.:-]v?\d+)?$/iu;
function machinePayload(name, value) {
  if (!machineName.test(name)) return false;
  try {
    const parsed = JSON.parse(value);
    return parsed !== null && typeof parsed === 'object';
  } catch { return false; }
}

function authorBlockRanges(source) {
  const blocks = [], stack = [];
  // A marker such as <<<ui.patch>>> is not an unclosed <ui> example. Keep the
  // offsets of real code fences and HTML intact when finding protected spans.
  const examples = source.includes('<<<')
    ? protectedSpans(source.replace(/<<<(?=\/?\p{L}[\p{L}\p{N}_:.-]*>>>)/gu, '   '), { protectExamples: true }) : [];
  let rawTextEnd = 0;
  for (const match of source.matchAll(authorWrapperTokens)) {
    if (match.index < rawTextEnd) continue;
    const [token, marker, tag] = match, name = (marker ?? tag).replace(/^\//, '').toLowerCase();
    if (marker && examples.some(span => span.start <= match.index && span.end > match.index)) continue;
    const top = stack.at(-1);
    // Angle brackets inside JSON strings are data, not nested author tags.
    if (tag && top?.marker && machineName.test(top.marker) && /^\s*[[{]/u.test(source.slice(top.openEnd, match.index))) continue;
    if (marker?.startsWith('END_') && top?.marker === marker.slice(4)) {
      stack.pop();
      const machine = machinePayload(top.marker, source.slice(top.openEnd, match.index));
      blocks.push({ ...top, closeStart: match.index, end: match.index + token.length, complete: true, machine });
      continue;
    }
    let closing = marker ? marker.startsWith('/') : /^<\s*\//.test(token);
    const known = tag && (tags.has(name) || svgTags.has(name) || blockedTags.has(name) || name === 'style');
    if (known) {
      if (!closing && ['script', 'style'].includes(name)) {
        const close = new RegExp(`<\\s*\\/\\s*${name}\\s*>`, 'i').exec(source.slice(match.index + token.length));
        rawTextEnd = close ? match.index + token.length + close.index + close[0].length : source.length;
      }
      continue;
    }
    const key = `${marker ? 'marker' : 'tag'}:${name}`, start = match.index, end = start + token.length;
    // Some author protocols use the same triple-angle delimiter at both ends.
    if (marker && stack.some(block => block.key === key)) closing = true;
    if (closing) {
      const index = stack.findLastIndex(block => block.key === key);
      if (index < 0) { blocks.push({ key, start, end, openEnd: end, closeStart: end, complete: false }); continue; }
      while (stack.length > index + 1) blocks.push({ ...stack.pop(), closeStart: start, end: start, complete: false });
      const opened = stack.pop();
      blocks.push({ ...opened, closeStart: start, end, complete: true,
        ...(marker && (machinePayload(opened.marker, source.slice(opened.openEnd, start)) ? { machine: true }
          : /(?:^|[_.:-])(?:console|panel|display)(?:[_.:-]v?\d+)?$/iu.test(opened.marker) ? { machine: false } : {})) });
    } else if (tag && /\/\s*>$/.test(token)) blocks.push({ key, start, end, openEnd: end, closeStart: end, complete: false });
    else stack.push({ key, start, openEnd: end, marker });
  }
  while (stack.length) blocks.push({ ...stack.pop(), closeStart: source.length, end: source.length, complete: false });
  return blocks;
}
// The offsets refer to the original text, not to the shortened history projection.
export function machineHistoryRanges(source) {
  if (!source.includes('<<<')) return [];
  const blocks = authorBlockRanges(source).filter(row => row.machine);
  const ranges = [];
  for (const { start, end } of blocks.sort((a, b) => a.start - b.start || b.end - a.end)) {
    if (!ranges.length || start >= ranges.at(-1).end) ranges.push({ start, end });
  }
  return ranges;
}
// History is not a display surface: no HTML sanitizing, author substitutions or prose rewriting.
export function projectMachineHistory(source) {
  return omitOrderedRanges(source, machineHistoryRanges(source));
}
function transformedAuthorBlocks(before, after, consumed, offset) {
  const remaining = authorBlockRanges(before).filter(block => block.complete).map(block => ({
    value: before.slice(block.start, block.end),
    consumed: consumed.some(range => range.start === offset + block.start && range.end === offset + block.end),
  }));
  const result = [];
  for (const block of authorBlockRanges(after)) {
    if (!block.complete) continue;
    const value = after.slice(block.start, block.end), index = remaining.findIndex(row => row.value === value);
    if (index < 0 || remaining[index].consumed) result.push({ start: block.start, end: block.end });
    if (index >= 0) remaining.splice(index, 1);
  }
  return result;
}
function shiftConsumedAuthorBlocks(consumed, edits) {
  return consumed.flatMap(range => {
    let start = range.start, end = range.end;
    for (const edit of edits) {
      if (edit.start <= range.start && edit.end >= range.end) {
        if (!(range.groupHtml || range.independent) || !edit.pass || range.start < edit.pass.start || range.end > edit.pass.end) return [];
        return [{ ...range, start: start + edit.pass.shift, end: end + edit.pass.shift }];
      }
      if (edit.start < range.start && edit.end > range.start || edit.start < range.end && edit.end > range.end) return [];
      const shift = edit.length - (edit.end - edit.start);
      if (edit.end <= range.start) start += shift;
      if (edit.end <= range.end) end += shift;
    }
    return [{ ...range, start, end }];
  });
}
// In an inline script these punctuation pairs normally belong to the author's
// JS. Workshop substitutions escape literal dollars in the outer replacement.
// Index the declaration, never the matched text or a macro's expansion.
export function scriptDollarOffsets(template, decodePairs = false) {
  if (!/\$[$&`']/.test(template) || !/<script\b/i.test(template)) return null;
  const offsets = new Set();
  for (const { start, end } of authorAssetSpans(template)) {
    if (!/^<script[\s>]/i.test(template.slice(start, start + 8))) continue;
    const body = tagEnd(template, start);
    if (body < 0 || body >= end || !/<\/\s*script\s*>$/i.test(template.slice(body, end))) continue;
    for (const match of template.slice(body, end).matchAll(/\$[$&`']/g)) {
      if (!decodePairs || match[0] !== '$$') offsets.add(body + match.index);
    }
  }
  return offsets;
}

function expandReplacement(template, match, captures, offset, input, groups, trimStrings, authorOutput, literals, onInput, edits) {
  const trim = value => {
    let result = String(value ?? '');
    for (const text of trimStrings) if (typeof text === 'string' && text) result = result.split(text).join('');
    onInput?.(result === value ? result : '', match);
    // Author rules are sequential HTML transformations; sanitize once after all rules.
    // Product-owned templates still treat captures as text.
    return authorOutput ? result : escapeDisplayHtml(result);
  };
  const expand = (token, part, at) => {
    if (literals?.has(at)) return token;
    if (token === '{{match}}' || part === '&') return trim(match);
    if (part === '$') return '$';
    if (part === '`' || part === "'") {
      onInput?.('', match);
      return part === '`' ? input.slice(0, offset) : input.slice(offset + match.length);
    }
    if (part.startsWith('<')) return groups ? trim(groups[part.slice(1, -1)]) : token;
    const index = Number(part); if (index > 0 && index <= captures.length) return trim(captures[index - 1]);
    if (part.length === 2 && Number(part[0]) > 0 && Number(part[0]) <= captures.length) return trim(captures[Number(part[0]) - 1]) + part[1];
    return token;
  };
  return template.replace(/\{\{match\}\}|\$(\$|&|`|'|\d{1,2}|<[^>]+>)/g, (token, part, at) => {
    const value = expand(token, part, at);
    if (edits && !literals?.has(at)) edits.push({ start: at, end: at + token.length, length: value.length });
    return value;
  });
}
const statusCss = '.card-state{box-sizing:border-box;max-width:100%;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;padding:12px}.card-state span{overflow-wrap:anywhere}.card-state strong{display:block}';
/** A remaining public status is display content, not an unclaimed hidden protocol. */
export function consumeStatusBlocks(source, edits = []) {
  return replaceWithProtectedBoundaries(source, /<\s*status\b[^>]*>([\s\S]*?)<\s*\/\s*status\s*>/gi,
    (whole, body, offset) => {
      const opening = '<section data-card-status="true">', closing = '</section>', openingLength = whole.indexOf('>') + 1;
      edits.push({ start: offset, end: offset + openingLength, length: opening.length },
        { start: offset + openingLength + body.length, end: offset + whole.length, length: closing.length });
      return opening + body + closing;
    });
}
const systemControlLine = /^[ \t]*\[SYSTEM(?:\s*:|\])[^\r\n]*(?:\r?\n|$)/gim;
/** Display-only control lines; quoted examples, HTML assets and saved text stay intact. */
export function hideSystemControlLines(source, streaming = false) {
  const visible = replaceWithProtectedBoundaries(source, systemControlLine, '');
  if (!streaming) return visible;
  const start = visible.lastIndexOf('\n') + 1, tail = visible.slice(start).trimStart().toUpperCase();
  return tail && '[SYSTEM'.startsWith(tail) ? visible.slice(0, start) : visible;
}
// Boundary recovery follows dsh-tavern display-source.js: incomplete blocks
// remove their delimiter, not the rest of a completed reply. Streaming still
// holds an unfinished payload until its boundary is known.
// CoT thinking & variable-update payloads must NEVER unwrap when unclosed.
const unclosedHideKeys = new Set(['tag:think', 'tag:thinking', 'tag:thought', 'tag:updatevariable', 'tag:initvar']);
const transparentNarrativeKeys = new Set(['tag:gametxt']);
export function isTransparentNarrativeTag(name) {
  return typeof name === 'string' && transparentNarrativeKeys.has(`tag:${name.toLowerCase()}`);
}
function stripMvuMetaProtocolLeaks(source, original = source) {
  source = stripPrivateDecisionLogs(source, original);
  source = stripLigeProtocolResidue(source, original);
  if (!source.includes('$__META_EXTENSIBLE__$')) return source;
  // A protocol reader can contain the marker as a JS string. Only its
  // surrounding prose can carry a leaked payload, not the reader itself.
  if (!/<script\b/i.test(source)) return stripMvuMetaText(source);
  let cursor = 0, result = '';
  for (const { start, end } of authorAssetSpans(source)) {
    if (!/^<script[\s>]/i.test(source.slice(start, start + 8))) continue;
    result += stripMvuMetaText(source.slice(cursor, start)) + source.slice(start, end);
    cursor = end;
  }
  return result + stripMvuMetaText(source.slice(cursor));
}
function stripPrivateDecisionLogs(source, original = source) {
  if (!source.includes('【判定日志')) return source;
  const examples = templateExamples(source, original);
  let next = 0, cursor = 0, hidden = false, text = '';
  for (const marker of source.matchAll(/【判定日志(开始|结束)】/g)) {
    while (examples[next]?.end <= marker.index) next++;
    if (examples[next]?.start <= marker.index) continue;
    if (!hidden) text += source.slice(cursor, marker.index);
    hidden = marker[1] === '开始';
    cursor = marker.index + marker[0].length;
  }
  return hidden ? text : text + source.slice(cursor);
}
function stripLigeProtocolResidue(source, original = source) {
  const hasLigeProtocol = /<<<LIGE_(?:STATE|DELTA)_V1\b/i.test(original);
  const cleaned = hasLigeProtocol ? source
    .replace(/<<<LIGE_STATE_V1\b[\s\S]*?(?:<<\s*>\s*>|$)/gi, '')
    .replace(/<<<LIGE_DELTA_V1\b[\s\S]*?(?:>\s+>|$)/gi, '') : source;
  return hasLigeProtocol ? cleaned.replace(/<<>>|> >/g, '') : cleaned;
}
function stripMvuMetaText(source) {
  // 1. Strip fenced blocks carrying MVU meta marker.
  let cleaned = source.replace(/(^|\r?\n)```[^\r\n]*\r?\n[\s\S]*?\$__META_EXTENSIBLE__\$[\s\S]*?\r?\n```[ \t]*(?=\r?\n|$)/g, '$1');
  // 2. Strip balanced JSON arrays/objects containing $__META_EXTENSIBLE__$.
  while (cleaned.includes('$__META_EXTENSIBLE__$')) {
    const markerAt = cleaned.indexOf('$__META_EXTENSIBLE__$');
    // Walk backward to find an enclosing '[' or '{' on the same JSON structure.
    let containerStart = -1;
    let scanDepth = 0;
    for (let idx = markerAt - 1; idx >= 0; idx--) {
      const ch = cleaned[idx];
      if (ch === ']' || ch === '}') scanDepth++;
      else if (ch === '[' || ch === '{') {
        if (scanDepth === 0) { containerStart = idx; break; }
        scanDepth--;
      }
    }
    if (containerStart >= 0) {
      let depth = 0, inStr = false, esc = false, containerEnd = -1;
      for (let idx = containerStart; idx < cleaned.length; idx++) {
        const ch = cleaned[idx];
        if (inStr) {
          if (esc) esc = false;
          else if (ch === '\\') esc = true;
          else if (ch === '"') inStr = false;
          continue;
        }
        if (ch === '"') { inStr = true; continue; }
        if (ch === '[' || ch === '{') depth++;
        else if (ch === ']' || ch === '}') {
          depth--;
          if (depth === 0) { containerEnd = idx + 1; break; }
        }
      }
      if (containerEnd > markerAt) {
        cleaned = cleaned.slice(0, containerStart) + cleaned.slice(containerEnd);
        continue;
      }
    }
    // 3. Fallback: strip the bare line carrying $__META_EXTENSIBLE__$.
    const lineStart = cleaned.lastIndexOf('\n', markerAt) + 1;
    const nextNl = cleaned.indexOf('\n', markerAt);
    const lineEnd = nextNl < 0 ? cleaned.length : nextNl + 1;
    cleaned = cleaned.slice(0, lineStart) + cleaned.slice(lineEnd);
  }
  return cleaned;
}
function stripEncodedUpdates(source, original) {
  return source.replace(/&lt;ui_template_updates\b[^&]*?&gt;[\s\S]*?&lt;\/ui_template_updates&gt;/gi,
    example => original.includes(example) ? example : '');
}
// Only a literal example in the source is exempt. A decoration rule that
// wraps a settled update in <pre> must not turn it into a public example.
function templateExamples(source, original) {
  if (!/`|~~~|<(?:pre|code)\b/i.test(original)) return [];
  const examples = text => protectedSpans(text, { protectExamples: true, lineFences: true }).filter(({ start, end }) =>
    /^(?:`|~~~|<(?:pre|code)\b)/i.test(text.slice(start, end)));
  if (original === source) return examples(source);
  const allowed = new Set(examples(original).map(({ start, end }) => original.slice(start, end)));
  return examples(source).filter(({ start, end }) => allowed.has(source.slice(start, end)));
}
// Only classify surviving display blocks. Prompt history and whole-block author
// replacements keep their original semantics.
function standaloneMachineTag(source, block) {
  const name = block.key.slice(4);
  if (!machineName.test(name) || source.slice(block.start, block.openEnd).toLowerCase() !== '<' + name + '>' ||
      source.slice(block.closeStart, block.end).toLowerCase() !== '</' + name + '>') return false;
  const lineStart = source.lastIndexOf('\n', block.start - 1) + 1;
  const lineEnd = source.indexOf('\n', block.end);
  if (source.slice(lineStart, block.start).trim() || source.slice(block.end, lineEnd < 0 ? source.length : lineEnd).trim()) return false;
  return machinePayload(name, source.slice(block.openEnd, block.closeStart));
}
function removeAuthorBlockRanges(source, blocks, consumed, streaming, original = source) {
  let examples;
  const edits = blocks.flatMap(block => {
    if (block.complete && (block.key === 'tag:ui_template_updates' ||
        block.key.startsWith('tag:') && standaloneMachineTag(source, block))) {
      examples ??= templateExamples(source, original);
      if (examples.some(span => span.start < block.start && span.end > block.end)) return [];
      return [{ start: block.start, end: block.end }];
    }
    if (block.machine === true) return [{ start: block.start, end: block.end }];
    const transparent = (block.machine === false && block.complete && block.key.startsWith('marker:'))
      || transparentNarrativeKeys.has(block.key)
      || (!block.complete && !streaming && !unclosedHideKeys.has(block.key))
      || consumed.some(range => range.contains
        ? !protocolHideKeys.has(block.key) && block.start >= range.start && block.end <= range.end
        : range.start === block.start && range.end === block.end);
    if (!transparent) return [{ start: block.start, end: block.end }];
    return [{ start: block.start, end: block.openEnd }, ...(block.complete ? [{ start: block.closeStart, end: block.end }] : [])];
  });
  return omitOrderedRanges(source, edits.sort((a, b) => a.start - b.start || b.end - a.end));
}
function omitOrderedRanges(source, edits) {
  let visible = '', cursor = 0;
  for (const edit of edits) {
    if (edit.start < cursor) continue;
    visible += source.slice(cursor, edit.start); cursor = edit.end;
  }
  return visible + source.slice(cursor);
}
/** Hide complete unclaimed payloads; incomplete final wrappers retain their text. */
export function escapeUnconsumedBlocks(source, consumed = [], { streaming = false, original, declaredDocument = false, dialogs } = {}) {
  const unmodified = source;
  source = stripPrivateDecisionLogs(stripLigeProtocolResidue(source, original ?? source), original ?? source);
  const blocks = authorBlockRanges(source);
  // A native dialog is a control in a verified page, not a prose wrapper.
  // Keep inspecting its children, including any machine-only records.
  const hidden = declaredDocument || dialogs ? blocks.filter(block => {
    if (block.key !== 'tag:dialog' || !block.complete) return true;
    return !declaredDocument && (source !== unmodified || dialogs.get(block.start) !== block.end);
  }) : blocks;
  return stripMvuMetaProtocolLeaks(removeAuthorBlockRanges(source, hidden, consumed, streaming, original), original ?? source);
}
const protocolHideKeys = new Set(['updatevariable', 'update', 'update_analysis', 'jsonpatch', 'json_patch', 'think', 'thinking', 'thought',
  'analysis', 'reasoning', 'scratchpad', 'cot', 'ui', 'ui_template_updates', 'initvar', 'statusplaceholderimpl'].map(name => `tag:${name}`));

// History reuses the final display pass. A rule mentioning a hidden slot is
// only a reason to inspect a row, never proof that the slot was displayed.
export function hiddenPanelRecords(rules) {
  const plan = [];
  for (const rule of rules ?? []) {
    if (!rule || rule.disabled || rule.enabled === false || rule.promptOnly || rule.placement && !rule.placement.includes(2) ||
        rule.substituteRegex || rule.cleanRoomUi?.renderMode === 'passive-static-fallback' ||
        ['prompt', 'prompt_only', 'system', 'input', 'user', 'user_input'].includes(rule.scope ?? rule.target)) continue;
    const replaceString = rule.replaceString ?? rule.replace_string ?? rule.replacement ?? rule.replace ?? '';
    if (rule.scope === 'host-ejs-display' || /<%/.test(replaceString)) return [];
    plan.push({ findRegex: rule.findRegex ?? rule.find_regex ?? rule.pattern ?? rule.regex,
      flags: rule.flags, replaceString, trimStrings: rule.trimStrings, minDepth: rule.minDepth, maxDepth: rule.maxDepth });
  }
  return plan.some(rule => /<pre\b[^<>]*\shidden\b/i.test(rule.replaceString)) ? plan : [];
}

export function panelSourceGuard(source) {
  const privateBlocks = authorBlockRanges(source).filter(block => protocolHideKeys.has(block.key));
  const opaque = protectedSpans(source, { protectExamples: true }), containers = new Map();
  // Use the sanitizer's exact discarded ranges, including unclosed blocks and
  // void resources. A declared frame can start its own replacement, but its
  // fallback contents must never become a second panel or history source.
  for (const span of sanitizeDisplayHtml(source).diagnostics) if (blockedTags.has(span.reason)) opaque.push(span);
  for (const match of source.matchAll(systemControlLine)) privateBlocks.push({ start: match.index, end: match.index + match[0].length });
  for (const span of authorAssetSpans(source)) {
    const tag = source.slice(span.start, span.end);
    if (/^<(?:textarea|title)\b/i.test(tag)) { opaque.push(span); continue; }
    const token = /^<(\/?)([\w:-]+)/.exec(tag);
    if (!token) continue;
    const name = token[2].toLowerCase();
    if (voidTags.has(name) || ['area', 'base', 'embed', 'link', 'param', 'track', 'script', 'style'].includes(name)) continue;
    const stack = containers.get(name) ?? [];
    if (token[1]) {
      const range = stack.pop();
      if (range) range.end = span.end;
      continue;
    }
    const hidden = ['template', 'example', 'pre', 'code'].includes(name) ||
      attributes(tag.slice(token[0].length, -1))?.some(([key, value]) => key === 'hidden' ||
        key === 'aria-hidden' && value.toLowerCase() === 'true' || key === 'style' && /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\b/i.test(value));
    const range = hidden ? { start: span.start, end: source.length } : null;
    if (range) opaque.push(range);
    stack.push(range);
    containers.set(name, stack);
  }
  return (start, end) => privateBlocks.some(block => block.start < end && block.end > start) ||
    opaque.some(span => span.start < start && span.end > start);
}

// Read only text-only pre elements. srcdoc, comments, scripts and quoted
// attributes are never searched for additional declarations.
export function hiddenSlots(html, { declaration = false, frameMarker } = {}) {
  // Named capture syntax in a text body isn't an HTML child. Keep its offsets.
  const source = declaration ? html.replace(/\$<[\w]+>/g, token => '_'.repeat(token.length)) : html;
  const slots = [], spans = authorAssetSpans(source);
  for (const [i, span] of spans.entries()) {
    const opening = html.slice(span.start, span.end), close = spans[i + 1];
    if (!/^<pre\s/i.test(opening) || !close || !/^<\/pre\s*>$/i.test(html.slice(close.start, close.end))) continue;
    if (declaration && /\$(?:[$&`'\d<])|\{\{|<(?:user|char|bot)>|<%/i.test(opening)) continue;
    if (frameMarker && html.slice(span.end, close.start).includes(frameMarker)) continue;
    const attrs = Object.fromEntries(attributes(opening.slice(4, -1)) ?? []);
    if (Object.hasOwn(attrs, 'hidden') && /^[\w -]+$/.test(attrs.class ?? ''))
      slots.push({ start: span.start, className: attrs.class, text: decodeHTML(html.slice(span.end, close.start)), html: html.slice(span.start, close.end) });
  }
  return slots;
}

export function isHiddenPanelSlot(template) {
  return /^\s*<pre\b/i.test(template) && hiddenSlots(template, { declaration: true }).some(slot => slot.html === template.trim());
}

// Mark only text slots that already existed in the unexpanded declaration.
// A capture must never turn an attribute or a frame placeholder into a slot.
// The private attribute survives static cleanup, but never leaves this pass.
export function renderPanelShell(group, expand, collect) {
  let shell = group.shell;
  if (group.documentAssets) {
    // Keep static styles in place. Empty private protocol delimiters are not
    // player text and must not suppress the entire page at the source guard.
    const safe = sanitizeDisplayHtml(expand(shell));
    const parts = safe.html.split(group.marker);
    safe.html = parts.length !== group.documentAssets.length + 1 ? '' : parts.map((part, index) => {
      const asset = group.documentAssets[index];
      if (!asset || asset.metadata && protocolHideKeys.has('tag:' + asset.metadata)) return part;
      if (asset.style !== undefined) safeDisplayCss(asset.style);
      return part + (asset === group.frames[0] ? group.marker : asset.html);
    }).join('');
    return { safe, slots: [] };
  }
  const declarations = collect ? hiddenSlots(shell, { declaration: true, frameMarker: group.marker }) : [];
  if (!declarations.length) return { safe: sanitizeDisplayHtml(expand(shell)), slots: [] };
  const stamp = ` data-rph-slot-${crypto.getRandomValues(new Uint32Array(4)).join('-')}=""`;
  for (const { start } of declarations.toReversed()) shell = shell.slice(0, start + 4) + stamp + shell.slice(start + 4);
  const safe = sanitizeDisplayHtml(expand(shell));
  const slots = hiddenSlots(safe.html).filter(slot => slot.html.startsWith(`<pre${stamp}`))
    .map(({ className, text, html }) => ({ className, text, html: html.replace(stamp, '') }));
  safe.html = safe.html.replaceAll(stamp, '');
  return { safe, slots };
}

export function readHiddenPanelRecords(source, rules, depth = 0) {
  if (!rules.length) return [];
  return renderPlayDisplay({ text: source, rules, depth, authorOutput: true, collectAuthorPanels: true, collectPanelRecords: true }).panelRecords;
}
const reasoningTag = /^(?:think|thinking|thought|analysis|reasoning|scratchpad|cot)$/i;
const exampleTag = /^(?:code|pre|example|examples|sample|script|style|textarea|template|html|ui_template_updates|initvar|updatevariable|ui)$/i;

// A card may use its own tags to rebuild a journal. Keep their exact text,
// but never supply reasoning, settlement instructions or host control lines.
export function panelHistorySource(source) {
  const text = stPublicSource(source);
  const cuts = authorBlockRanges(text).filter(block => block.machine || protocolHideKeys.has(block.key));
  return hideSystemControlLines(omitOrderedRanges(text, cuts.sort((a, b) => a.start - b.start || b.end - a.end)));
}

// ST only. Work on the original assistant text: a decoration can remove the
// delimiter, and a cached replacement can already contain the private prefix.
export function stPublicSource(source, { streaming = false } = {}) {
  if (!/<\s*(?:think|thinking|thought|analysis|reasoning|scratchpad|cot)(?=[\s>])/i.test(source)) return source;
  const stack = [], boundaries = [], examples = [];
  const tokens = /<!--|<%|^ {0,3}(?:~{3,}|\x60{3,})|\x60+|<\s*(\/?)\s*([a-z][\w:.-]*)(?:[^'"<>]|"[^"]*"|'[^']*')*>|^ {0,3}(【正文开始】|【正文结束】)[ \t]*\r?$/gim;
  let match;
  while ((match = tokens.exec(source))) {
    const [token, closing, tag, marker] = match;
    if (!tag && !marker) {
      // A literal example may itself contain closing tags or an entire fake pair.
      const fence = token.trimStart();
      if (fence === '<!--' || fence === '<%') {
        const terminator = fence === '<!--' ? '-->' : '%>';
        const end = source.indexOf(terminator, tokens.lastIndex);
        if (end < 0) break;
        tokens.lastIndex = end + terminator.length;
      } else if (fence.length >= 3 && (match.index === 0 || source[match.index - 1] === '\n')) {
        const end = new RegExp('^ {0,3}' + fence[0] + '{' + fence.length + ',}[ \\t]*\\r?$', 'gm');
        end.lastIndex = tokens.lastIndex;
        if (!end.exec(source)) break;
        tokens.lastIndex = end.lastIndex;
      } else {
        const end = source.indexOf(fence, tokens.lastIndex);
        if (end < 0) {
          if (stack.length) break;
          continue;
        }
        tokens.lastIndex = end + fence.length;
      }
      continue;
    }
    const name = tag?.toLowerCase();
    if (tag && exampleTag.test(name)) {
      if (closing && examples.at(-1) === name) examples.pop();
      else if (!closing && !/\/\s*>$/.test(token)) examples.push(name);
      continue;
    }
    if (examples.length) continue;
    if (marker) boundaries.push({ marker, start: match.index });
    else if (reasoningTag.test(name)) {
      if (closing && stack.at(-1)?.name === name) {
        // A pair quoted inside a completed inner thought belongs to that thought.
        boundaries.length = stack.pop().priorBoundaries;
      } else if (!closing && !/\/\s*>$/.test(token)) {
        stack.push({ name, start: match.index, priorBoundaries: boundaries.length });
      }
    }
  }
  if (!stack.length) return source;
  const prefix = source.slice(0, stack[0].start);
  const [begin, end] = boundaries;
  if (streaming || boundaries.length !== 2 || begin.marker !== '【正文开始】' || end.marker !== '【正文结束】' ||
      begin.start < stack[0].start) return prefix;
  const next = stack.find(row => row.start > begin.start);
  const separator = prefix && !prefix.endsWith('\n') ? '\n' : '';
  return prefix + separator + source.slice(begin.start, next?.start);
}

// A missing reply is narrower than a blank transcript: the latter can have
// a real stage, status slot or an application instead of ordinary prose.
export function stReasoningOnly(source) {
  const text = source.trimStart();
  if (!text) return true;
  if (!text.startsWith('<')) return false;
  const body = stPublicSource(source);
  if (!body.trim()) return true;
  const thoughts = authorBlockRanges(body).filter(block => block.complete && block.key.startsWith('tag:') &&
    (block.key === 'tag:update_analysis' || reasoningTag.test(block.key.slice(4))));
  return thoughts.length > 0 && !omitOrderedRanges(body, thoughts.sort((a, b) => a.start - b.start || b.end - a.end)).trim();
}

/** Native ST display mode: hide only explicit thinking/protocol blocks; unwrap other custom author tags transparently. */
export function hideProtocolBlocksOnly(source, { streaming = false, original } = {}) {
  // ST live previews and interrupted-reply checkpoints share this path.
  if (streaming) source = stPublicSource(source, { streaming });
  const blocks = authorBlockRanges(source);
  const transparentRanges = blocks
    .filter(block => !block.key.startsWith('marker:') && !protocolHideKeys.has(block.key))
    .map(block => ({ start: block.start, end: block.end }));
  return stripMvuMetaProtocolLeaks(removeAuthorBlockRanges(source, blocks, transparentRanges, streaming, original), original ?? source);
}
const displayTemplate = rule => String(rule.replaceString ?? rule.replace_string ?? rule.replacement ?? rule.replace ?? '');
const displayPattern = rule => compileRegex(rule.findRegex ?? rule.find_regex ?? rule.pattern ?? rule.regex, rule.flags ?? '');

function wholeDocument(template) {
  if (!/^\s*(?:<!doctype\s+html\b[^>]*>\s*)?<html\b/i.test(template)) return false;
  const [page, extra] = htmlAuthorPanelFences(template);
  return Boolean(page && !extra && page.html === page.document && page.html === template.trim());
}

function workshopDocumentTemplate(rule) {
  const template = rule.replacement;
  if (typeof template !== 'string' || template !== rule.replaceString || !template.includes('$$') ||
      rule.regex !== rule.findRegex || !rule.regex || rule.disabled || rule.enabled === false || rule.promptOnly ||
      rule.substituteRegex || rule.trimStrings?.length || /\{\{|<%|<(?:char|user|bot)>/i.test(template)) return;
  if (wholeDocument(template)) return template;
}

// Only the host selects this dialect, before libraries, macros or message text
// can be introduced. An escaped $$1 is JS data, not a numbered slot.
export function workshopCaptureDocument(rule, rules) {
  const template = rule.replacement;
  if (rule.scope !== 'character' || !rule.id || typeof template !== 'string' || !template.includes('$$')) return false;
  for (const [token] of template.matchAll(/\$(?:\$|[1-9]\d?|<[^>]+>)/g)) {
    if (token === '$$') continue;
    return Boolean(workshopDocumentTemplate(rule)) &&
      [rule.replace_string, rule.replace].every(value => value == null || value === template) &&
      !rules.some(other => other !== rule && (rule.id === other.id || displayTemplate(other).trim() === template.trim()));
  }
  return false;
}

// The workshop's String.replace consumes one layer of dollar escaping. Only
// prepare a static, whole-page substitution; in particular a decoded $1 must
// remain part of the author's script, never become a new outer capture.
export function workshopOpeningDocument(rule, source) {
  const template = workshopDocumentTemplate(rule);
  if (!template) return;
  let match;
  try { match = displayPattern(rule).exec(source); } catch { return; }
  if (match?.length !== 1 || match[0] !== source) return;
  const offsets = scriptDollarOffsets(template);
  if (!offsets?.size) return;
  const html = template.replace(/\$\$/g, (pair, at) => offsets.has(at) ? '$' : pair);
  if (html !== template && !/\$[$&`']/.test(html)) return html;
}

// A terminal assertion is a scope declaration, not a claim on the entire payload.
// RegExp.source escapes both closing slashes, regardless of the input delimiter.
function declaredScope(pattern) {
  const at = pattern.lastIndexOf('(?=(?:(?!<');
  if (at < 1) return;
  const suffix = pattern.slice(at).replaceAll('\\/', '/');
  const name = /^\(\?=\(\?:\(\?!<\/\?([a-z][\w.-]*)>/i.exec(suffix)?.[1];
  if (!name || suffix !== '(?=(?:(?!</?' + name + '>)[\\s\\S])*?</' + name + '>)') return;
  // The assertion must govern the entire consuming expression, not just its last branch.
  let level = 0, inClass = false;
  for (let i = 0; i < at; i++) {
    const c = pattern[i];
    if (c === '\\') { if (++i === at) return; continue; }
    if (inClass) { if (c === ']') inClass = false; continue; }
    if (c === '[') inClass = true;
    if (c === '(') level++;
    if (c === ')') level--;
    if (c === '|' && !level) return;
  }
  if (!level && !inClass) return name;
}

const reservedScope = /(?:^|[_.:-])(?:private|secret|hidden|command|cmd|tool|system|prompt|instructions?|panel|ui|state|status|data|json|patch|update|variables?|brief|judgement|analysis|reasoning|think|thinking|cot|scratchpad)(?:$|[_.:-])/i;
const staticParagraph = /^<(p|div|aside|span|strong|em|b|i)\b[^<>]*>[\s\S]*<\/\1>$/i;
function presentation(template) {
  return staticParagraph.test(template) && /\$[1-9]/.test(template.replace(/<[^<>]*>/g, '')) &&
    !/\$(?![1-9](?!\d))|\{\{|<<<|~~~|\x60|\son\w+\s*=|\bhidden\b|display\s*:\s*none|<(?!\/?(?:p|div|aside|span|strong|em|b|i)\b)/i.test(template);
}

/** Track source ranges through actual replacements, never infer provenance from the resulting CSS or HTML. */
export function scopedDisplayProof(source, rules) {
  const candidates = new Set();
  for (const rule of rules) for (const pattern of [rule?.findRegex, rule?.regex, rule?.pattern, rule?.find_regex]) {
    if (typeof pattern !== 'string' || !pattern.includes('(?=(?:(?!<')) continue;
    const name = declaredScope(pattern.startsWith('/') ? pattern.slice(1, pattern.lastIndexOf('/')) : pattern);
    if (name) candidates.add(name);
  }
  if (!candidates.size) return;
  const blocks = authorBlockRanges(source);
  const opaque = protectedSpans(source, { protectExamples: true });
  // A source HTML container (including hidden data or a folded panel) is not a direct child.
  const containers = [];
  for (const span of authorAssetSpans(source)) {
    const token = source.slice(span.start, span.end), tag = /^<(\/?)([a-z][\w:-]*)\b/i.exec(token);
    const name = tag?.[2].toLowerCase();
    if (!tag || !tags.has(name) && !svgTags.has(name) && !blockedTags.has(name)) continue;
    if (tag[1]) {
      const open = containers.findLast(row => row.name === name && row.end === source.length);
      if (open) open.end = span.end;
    } else if (!/\/>$/.test(token) && !voidTags.has(name)) {
      containers.push({ name, start: span.start, end: source.length });
    }
  }
  opaque.push(...containers);
  const regions = [];
  for (const block of blocks) {
    if (!block.complete || !block.key.startsWith('tag:') || protocolHideKeys.has(block.key)) continue;
    const name = source.slice(block.start + 1, block.openEnd - 1);
    if (!candidates.has(name) || reservedScope.test(name) || machineName.test(name) ||
        source.slice(block.closeStart, block.end) !== '</' + name + '>' ||
        blocks.some(other => other.start < block.start && other.end > block.start) ||
        opaque.some(span => span.start < block.start && span.end > block.start)) continue;
    const children = blocks.filter(row => row.start >= block.openEnd && row.end <= block.closeStart);
    const leaves = children.filter(row => row.complete && row.key.startsWith('tag:') &&
      !children.some(other => other.start < row.start && other.end > row.start) &&
      !protocolHideKeys.has(row.key) && !reservedScope.test(row.key.slice(4)) && !machineName.test(row.key) &&
      !/[<>\x60]|\[SYSTEM\b|【判定日志|\{\{|\$__META_|^\s*\//im.test(source.slice(row.openEnd, row.closeStart)) &&
      !opaque.some(span => span.start < row.start && span.end > row.start));
    if (leaves.length) regions.push({ name, start: block.start, end: block.end, leaves, shown: [] });
  }
  if (!regions.length) return;
  return {
    observe(before, after, regex, template, edits, eligible) {
      const scope = eligible && presentation(template) && declaredScope(regex.source);
      for (const region of regions) {
        if (region.invalid) continue;
        if (scope === region.name) region.declared = true;
        if (before === after) continue;
        const original = before.slice(region.start, region.end);
        const offset = after.indexOf(original);
        if (offset >= 0 && after.lastIndexOf(original) === offset) {
          const delta = offset - region.start;
          for (const row of [region, ...region.leaves, ...region.shown]) {
            row.start += delta; row.end += delta;
          }
          continue;
        }
        const moved = shiftConsumedAuthorBlocks([region], edits)[0];
        if (!moved || !edits.length) { region.invalid = true; continue; }
        const approved = eligible && presentation(template);
        const kept = [], pattern = regex.source.replaceAll('\\/', '/');
        let delta = 0;
        for (const edit of edits) {
          const start = edit.start + delta;
          delta += edit.length - (edit.end - edit.start);
          if (edit.start < region.start || edit.end > region.end) continue;
          const leaf = region.leaves.find(row => row.start === edit.start && row.end === edit.end);
          const tag = leaf?.key.slice(4);
          const local = region.shown.find(row => row.start <= edit.start && row.end >= edit.end);
          if (approved && leaf && !edit.foreignCapture && pattern.toLowerCase().startsWith('<' + tag + '>') &&
              pattern.toLowerCase().endsWith('</' + tag + '>') && staticParagraph.test(after.slice(start, start + edit.length))) {
            kept.push({ start, end: start + edit.length });
          } else if (local && approved && !edit.foreignCapture && local.start === edit.start && local.end === edit.end) {
            kept.push({ start, end: start + edit.length });
          } else if (local && (!approved || edit.foreignCapture || scope !== region.name)) local.invalid = true;
        }
        region.shown = [...shiftConsumedAuthorBlocks(region.shown.filter(row => !row.invalid), edits), ...kept];
        const untouched = region.leaves.filter(row => !edits.some(edit => edit.start < row.end && edit.end > row.start));
        region.leaves = shiftConsumedAuthorBlocks(untouched, edits);
        region.start = moved.start; region.end = moved.end;
      }
    },
    project(value, edits = []) {
      for (const region of regions.toReversed()) {
        if (region.invalid || !region.declared || !region.shown.length) continue;
        const { start, end, name } = region;
        if (!value.startsWith('<' + name + '>', start) || !value.slice(start, end).endsWith('</' + name + '>')) continue;
        const html = region.shown.sort((a, b) => a.start - b.start).map(row => value.slice(row.start, row.end)).join('\n');
        value = value.slice(0, start) + html + value.slice(end);
        edits.unshift({ start, end, length: html.length });
      }
      return value;
    },
  };
}

// The plain reader has no disclosure control. Keep a repaired summary, not its private body.
function omitRepairedBody(html, label) {
  // Later author rules may decorate the label or put another disclosure inside the body.
  for (const summary of html.matchAll(/<summary\b[^>]*>([\s\S]*?)<\/summary>/gi)) {
    if (decodeEntities(summary[1].replace(/<[^>]*>/g, '')) !== decodeEntities(label)) continue;
    const body = summary.index + summary[0].length;
    let depth = 1;
    for (const tag of html.slice(body).matchAll(/<\/?details\b[^>]*>/gi)) {
      depth += tag[0][1] === '/' ? -1 : 1;
      if (!depth) return html.slice(0, body) + html.slice(body + tag.index);
    }
    return html.slice(0, body);
  }
  return html;
}

// Compare every piece outside complete inline program bodies. A record
// spanning two programs, an attribute, or any visible text must stay removed.
function outsidePrograms(html) {
  const pieces = [];
  let cursor = 0;
  for (const { start, end } of authorAssetSpans(html)) {
    if (!/^<script[\s>]/i.test(html.slice(start, start + 8))) continue;
    const body = tagEnd(html, start);
    if (body < 0 || body >= end) continue;
    const close = /<\/script\s*>$/i.exec(html.slice(body, end));
    const attrs = attributes(html.slice(start + 7, body - 1));
    if (!close || !attrs || attrs.some(([key, value]) => key === 'src' ||
        key === 'type' && !['', 'text/javascript', 'application/javascript', 'module'].includes(value.trim().toLowerCase()))) continue;
    pieces.push(html.slice(cursor, body));
    cursor = body + close.index;
  }
  pieces.push(html.slice(cursor));
  return pieces;
}

// A whole-page wrapper may pass the original through one substitution. A
// duplicate, a rewrite followed by an undo, or two joined slots lose proof.
function survivingDeclarations(pages, visible, edits, carried) {
  return pages.flatMap(page => {
    const { start, html } = page;
    if (!carried?.has(page) && edits.some(edit => edit.start < start + html.length && edit.end > start)) return [];
    const next = visible.indexOf(html);
    return next >= 0 && next === visible.lastIndexOf(html) ? [{ ...page, start: next }] : [];
  });
}

function declaredPanelSource(panel, start, rules, pages) {
  const { html, sourceEntryId } = panel;
  const page = pages.find(row => row.start === start && row.html === html && row.sourceEntryId === sourceEntryId);
  if (!page) return;
  const declaration = page.declaration.trim();
  const owners = rules.filter((rule, i) => rule &&
    (String(rule.id ?? `display-${i}`) === sourceEntryId || displayTemplate(rule).trim() === declaration ||
      displayTemplate(rule).trim() === html));
  if (owners.length !== 1) return;
  const rule = owners[0];
  if ([rule.replaceString, rule.replace_string, rule.replacement, rule.replace].some(value => value != null && value !== page.declaration)) return;
  return page;
}

// A slot can move a fixed control without authoring it. Project the original
// pair through this substitution only. A lookalike inside the slot has no span.
function staticDialogPositions(template, html, edits, leading) {
  const positions = new Map();
  for (const block of authorBlockRanges(template)) {
    if (block.key !== 'tag:dialog' || !block.complete) continue;
    let shift = -leading;
    for (const edit of edits) {
      if (edit.start >= block.end) break;
      if (edit.end > block.start) { shift = undefined; break; }
      shift += edit.length - (edit.end - edit.start);
    }
    if (shift === undefined) continue;
    const start = block.start + shift, end = block.end + shift;
    if (html.slice(start, end) === template.slice(block.start, block.end)) positions.set(start, end);
  }
  return positions;
}

function onlyDeclaredProgramChanged(html, cleaned) {
  if (cleaned === html) return false;
  const before = outsidePrograms(html), after = outsidePrograms(cleaned);
  return before.length > 1 && before.length === after.length && before.every((piece, i) => piece === after[i]);
}

/** Stateless: pass the complete accumulated message on each streaming update. */
export function renderPlayDisplay({ text = '', rules = [], streaming = false, depth, isEdit = false, macros = {}, runtimeId,
  includeStaticFallbacks = false, boundSurfaceIds = [], authorOutput = false, collectAuthorPanels = false, collectPanelRecords = false, cardTitle } = {}) {
  if (typeof text !== 'string' || !Array.isArray(rules) || typeof includeStaticFallbacks !== 'boolean' ||
    !Array.isArray(boundSurfaceIds) || boundSurfaceIds.some(id => typeof id !== 'string' || !id.trim()))
    throw issue('DISPLAY_INPUT', '显示管线需要消息文本、规则数组与合法的静态降级选择');
  const held = authorOutput ? { visible: text, deferred: '' } : holdStreamingTail(text, streaming);
  const statuses = [], diagnostics = [], appliedRuleIds = [], suppressedStaticFallbackRuleIds = [], panelTrace = [];
  let consumedAuthorBlocks = [], panelGroups = [], standalone = [], declarations = [], hasRuleOutput = false;
  const panelRecords = [];
  let visible = authorOutput ? held.visible : hideInternalBlocks(held.visible, streaming);
  const completeStatus = /<\s*status\s*>([^<>]*)<\s*\/\s*status\s*>/gi;
  for (const match of authorOutput ? [] : visible.matchAll(completeStatus)) {
    const values = match[1].split('|').map(value => value.trim()); if (values.length === 4) statuses.push({ location: values[0], time: values[1], stamina: values[2], affection: values[3] });
  }
  let repairedSummary;
  const proof = authorOutput && !streaming ? scopedDisplayProof(visible, rules) : undefined;
  const eligible = rule => rule && rule.disabled !== true && rule.enabled !== false && rule.promptOnly !== true &&
    !['prompt', 'prompt_only', 'system', 'input', 'user', 'user_input'].includes(rule.scope ?? rule.target) &&
    (rule.placement === undefined || Array.isArray(rule.placement) && rule.placement.includes(2)) && !(isEdit && rule.runOnEdit === false);
  const needsDepth = rule => (rule.minDepth != null || rule.maxDepth != null) && depth === undefined;
  const outsideDepth = rule => rule.minDepth != null && rule.minDepth >= 0 && depth < rule.minDepth ||
    rule.maxDepth != null && rule.maxDepth >= 0 && depth > rule.maxDepth;
  const applicable = rule => eligible(rule) && !needsDepth(rule) && !outsideDepth(rule) && !rule.substituteRegex &&
    rule.cleanRoomUi?.renderMode !== 'passive-static-fallback' && !displayTemplate(rule).includes('{{');
  for (const [index, rule] of rules.entries()) {
    if (!eligible(rule)) continue;
    const id = rule.id ?? `display-${index}`;
    const fallback = rule.cleanRoomUi;
    if (fallback?.renderMode === 'passive-static-fallback' &&
      (!includeStaticFallbacks || boundSurfaceIds.includes(fallback.surfaceId) || statuses.length > 0)) {
      suppressedStaticFallbackRuleIds.push(id); continue;
    }
    if (needsDepth(rule)) { diagnostics.push({ id, code: 'DISPLAY_DEPTH_REQUIRED' }); continue; }
    if (outsideDepth(rule)) continue;
    if (rule.substituteRegex && rule.substituteRegex !== 0) { diagnostics.push({ id, code: 'DISPLAY_REGEX_MACRO_UNSUPPORTED' }); continue; }
    try {
      const regex = displayPattern(rule);
      const declaration = displayTemplate(rule);
      const expandIdentity = text => text.replace(/\{\{(user|char)\}\}/g, (whole, key) => Object.hasOwn(macros, key) ? escapeDisplayHtml(macros[key]) : whole);
      const template = expandIdentity(declaration);
      if (/\{\{(?!match\}\})[^}]+\}\}/.test(template)) { diagnostics.push({ id, code: 'DISPLAY_REPLACEMENT_MACRO_UNSUPPORTED' }); continue; }
      const before = visible;
      const authorEdits = [], transformedBlocks = [], groupsAdded = [], slotsAdded = [];
      // A local JS replacement may contain a literal $1 when the outer rule
      // has no such capture. Record actual use, not speculation from spelling.
      const candidate = authorOutput && collectAuthorPanels && !streaming && !collectPanelRecords &&
        template === declaration && /<script[\s>]/i.test(template);
      const templateEdits = candidate && /<dialog\b/i.test(template) ? [] : undefined;
      let fromInput = false;
      const carried = declarations.length ? new Set() : null;
      const onInput = candidate || carried ? (value, match) => {
        fromInput = true;
        for (const page of declarations) if (value.includes(page.html) && match.includes(page.html)) carried.add(page);
      } : undefined;
      let replacementShift = 0, group, excluded, singleSlot, literals;
      // Both rule chains retain full regex context and share markup boundary checks.
      const protectedRanges = (!authorOutput && !hasRuleOutput) || /[<>]/.test(regex.source) || regex.source.includes('```')
        ? [] : protectedSpans(before).filter(span => before[span.start] === '<' ||
          /^```\s*html\b/i.test(before.slice(span.start, span.end)));
      visible = replaceWithProtectedBoundaries(before, regex, (...args) => {
        const groups = typeof args.at(-1) === 'object' ? args.pop() : undefined;
        const input = args.pop(), offset = args.pop(), match = args.shift();
        if (authorOutput && !streaming && offset === 0 && match === input && template.startsWith('<details') &&
            template.includes('（流式输出中）') && applicable(rule) && !rule.trimStrings?.length) {
          const repair = finishedDisclosure(input, rules, index, { applicable, compile: displayPattern, template: displayTemplate });
          if (repair) {
            const { boundary, complete, closed, label } = repair;
            const folded = expandReplacement(displayTemplate(rules[index - 1]), closed, complete.slice(1), 0, closed, complete.groups, [], true);
            repairedSummary = label;
            authorEdits.push({ start: 0, end: boundary, length: folded.length });
            return folded + input.slice(boundary);
          }
        }
        if (authorOutput && literals === undefined) literals = scriptDollarOffsets(template,
          runtimeId === 'agent-tavern' && rule.workshopScriptDollars === true && args.length > 0 && template === rule.replacement);
        let replacement = expandReplacement(template, match, args, offset, input, groups, rule.trimStrings ?? [], authorOutput, literals, onInput, templateEdits);
        if (authorOutput) {
          if (collectAuthorPanels) {
            if (group === undefined) {
              group = inlinePanelGroup(declaration) ?? false;
              if (group && !collectPanelRecords && template !== declaration) group = inlinePanelGroup(template) ?? false;
            }
            singleSlot ??= !group && isHiddenPanelSlot(declaration);
          }
          if (group || singleSlot) {
            excluded ??= panelSourceGuard(before);
            if (excluded(offset, offset + match.length) || !panelCapturesLocal(group, regex, input, offset, match)) return match;
          }
          if (singleSlot) {
            replacement = expandReplacement(template, match, args, offset, input, groups, rule.trimStrings ?? [], false);
            const start = offset + replacementShift;
            if (collectPanelRecords) slotsAdded.push({ start, end: start + replacement.length, html: replacement });
          }
          if (group) {
            // Captures outside the original frames are text, never guest code or controls.
            const { safe, slots } = renderPanelShell(group, shell => expandReplacement(collectPanelRecords ? expandIdentity(shell) : shell,
              match, args, offset, input, groups, rule.trimStrings ?? [], false), collectPanelRecords);
            const groupHtml = group.restore(safe.html);
            if (groupHtml) {
              const start = offset + replacementShift;
              replacement = (safe.css ? `<style>${safe.css}</style>` : '') + groupHtml;
              groupsAdded.push({ start, end: start + replacement.length, sourceEntryId: String(id), html: replacement,
                frames: group.frames, nested: group.nested, groupHtml: replacement, slots });
              diagnostics.push(...safe.diagnostics.map(row => ({ ...row, ruleId: id })));
            }
          }
          for (const block of transformedAuthorBlocks(match, replacement, consumedAuthorBlocks, offset))
            transformedBlocks.push({ start: offset + replacementShift + block.start, end: offset + replacementShift + block.end });
          const transfer = !group && !singleSlot && panelGroups.some(row => row.start >= offset && row.end <= offset + match.length)
            ? panelTransfer(declaration, regex, input, offset, match, replacement) : undefined;
          authorEdits.push({ start: offset, end: offset + match.length, length: replacement.length, transfer, pass: transfer?.pass,
            ...(proof && args.some(value => value && !match.includes(value)) && { foreignCapture: true }) });
          replacementShift += replacement.length - match.length;
        }
        return replacement;
      }, protectedRanges);
      if (visible !== before) hasRuleOutput = true;
      proof?.observe(before, visible, regex, template, authorEdits, applicable(rule));
      appliedRuleIds.push(id);
      if (authorOutput) consumedAuthorBlocks = [...shiftConsumedAuthorBlocks(consumedAuthorBlocks, authorEdits), ...transformedBlocks];
      if (collectAuthorPanels) {
        if (carried && visible !== before) declarations = survivingDeclarations(declarations, visible, authorEdits, carried);
        panelGroups = [...shiftConsumedAuthorBlocks(panelGroups, authorEdits), ...groupsAdded];
        standalone = [...shiftConsumedAuthorBlocks(standalone, authorEdits), ...slotsAdded];
        if (authorEdits.some(edit => edit.transfer)) {
          // One global rule can also hit ordinary prose. Keep its ordinary
          // document detection local to those hits, outside the carried pages.
          let shift = 0;
          for (const edit of authorEdits) {
            const at = edit.start + shift;
            if (edit.transfer) {
              for (const page of edit.transfer.documents) panelGroups.push({ start: at + page.start,
                end: at + page.end, html: page.html, independent: true, sourceEntryId: String(id) });
            } else {
              panelTrace.push({ ruleId: id, authorPanels: newHtmlAuthorPanelFences(before.slice(edit.start, edit.end),
                visible.slice(at, at + edit.length), template) });
            }
            shift += edit.length - (edit.end - edit.start);
          }
        } else if (!group && visible !== before) {
          const authorPanels = newHtmlAuthorPanelFences(before, visible, template);
          panelTrace.push({ ruleId: id, authorPanels });
          if (candidate && authorEdits.length === 1 && authorPanels.length === 1) {
            const [html] = authorPanels;
            const [edit] = authorEdits;
            const output = visible.slice(edit.start, edit.start + edit.length);
            const leading = output.length - output.trimStart().length;
            const start = edit.start + leading;
            if (html === output.trim() && !text.includes(html) && !before.includes(html) &&
                visible.indexOf(html) === start && visible.lastIndexOf(html) === start) {
              const page = { start, html, declaration, sourceEntryId: String(id) };
              if (!fromInput && html === declaration.trim()) declarations.push(page);
              else if (templateEdits && wholeDocument(declaration)) {
                const dialogs = staticDialogPositions(declaration, html, templateEdits, leading);
                if (dialogs.size) declarations.push({ ...page, dialogs });
              }
            }
          }
        }
      }
    } catch (cause) { diagnostics.push({ id, code: 'DISPLAY_REGEX_INVALID', message: cause.message }); }
  }
  let defaultStatus = false;
  if (!authorOutput) visible = hideInternalBlocks(visible, streaming).replace(completeStatus, (whole, body) => {
    const values = body.split('|').map(value => value.trim()); if (values.length !== 4) return escapeDisplayHtml(whole);
    defaultStatus = true;
    return `<section class="card-state">${['地点', '时间', '体力', '好感'].map((label, i) => `<div><strong>${label}</strong><span>${escapeDisplayHtml(values[i])}</span></div>`).join('')}</section>`;
  });
  // Consume only after author rules, so the original status replacement still wins.
  if (authorOutput) {
    const edits = [];
    if (proof) {
      visible = proof.project(visible, edits);
      if (declarations.length && edits.length) declarations = survivingDeclarations(declarations, visible, edits);
      consumedAuthorBlocks = shiftConsumedAuthorBlocks(consumedAuthorBlocks, edits);
      panelGroups = shiftConsumedAuthorBlocks(panelGroups, edits);
      standalone = shiftConsumedAuthorBlocks(standalone, edits);
      edits.length = 0;
    }
    visible = consumeStatusBlocks(visible, edits);
    if (declarations.length && edits.length) declarations = survivingDeclarations(declarations, visible, edits);
    consumedAuthorBlocks = shiftConsumedAuthorBlocks(consumedAuthorBlocks, edits);
    panelGroups = shiftConsumedAuthorBlocks(panelGroups, edits);
    standalone = shiftConsumedAuthorBlocks(standalone, edits);
  }
  if (panelGroups.length || standalone.length) {
    const excluded = panelSourceGuard(visible);
    panelGroups = panelGroups.filter(group => group.independent || !excluded(group.start, group.end));
    standalone = standalone.filter(slot => !excluded(slot.start, slot.end)).sort((a, b) => a.start - b.start);
    // Keep a common coordinate system before removing panel ranges from prose.
    for (const slot of standalone) slot.position = slot.start;
  }
  for (const group of panelGroups) {
    const html = visible.slice(group.start, group.end);
    if (group.independent || html === group.html) continue;
    // Allow later static decoration, never substitute or promote a new frame.
    const changed = !group.nested && inlinePanelGroup(html);
    group.html = html; group.groupHtml = undefined;
    if (!changed || changed.frames.length !== group.frames.length || changed.frames.some((frame, i) => frame.html !== group.frames[i].html)) continue;
    const safe = sanitizeDisplayHtml(changed.shell), restored = changed.restore(safe.html);
    if (restored) {
      group.groupHtml = (safe.css ? `<style>${safe.css}</style>` : '') + restored;
      if (group.slots.length) {
        const remaining = hiddenSlots(safe.html).map(slot => slot.html);
        group.slots = group.slots.filter(slot => {
          const index = remaining.indexOf(slot.html);
          if (index < 0) return false;
          remaining.splice(index, 1); return true;
        });
      }
    }
  }
  const positions = [];
  const panels = collectAuthorPanels ? splitHtmlAuthorPanels(visible, panelTrace, cardTitle, panelGroups, positions) : { text: visible };
  if (authorOutput && panels.authorPanels) {
    const panelEdits = [];
    for (const [index, panel] of panels.authorPanels.entries()) {
      const start = positions[index], end = start + panel.html.length;
      if (panel.groupHtml) {
        panel.html = panel.groupHtml; delete panel.groupHtml; panel.grouped = true;
        panelEdits.push({ start, end, length: 0 }); continue;
      }
      const panelBlocks = consumedAuthorBlocks.filter(range => range.start >= start && range.end <= end)
        .map(range => ({ start: range.start - start, end: range.end - start }));
      const page = declaredPanelSource(panel, start, rules, declarations);
      const fixed = page && !page.dialogs;
      const declaredDocument = fixed && /^(?:<!doctype\s+html\b[^>]*>\s*)?<html\b/i.test(panel.html);
      const cleaned = stripEncodedUpdates(escapeUnconsumedBlocks(panel.html, panelBlocks,
        { streaming, original: text, declaredDocument, dialogs: page?.dialogs }), text)
        .replace(/<\/?gametxt\b[^>]*>/gi, '')
        .replace(/&lt;\/?gametxt\b[^&]*?&gt;/gi, '');
      if (!fixed || page.declaration !== panel.html || !onlyDeclaredProgramChanged(panel.html, cleaned)) panel.html = cleaned;
      panelEdits.push({ start, end, length: 0 });
    }
    consumedAuthorBlocks = shiftConsumedAuthorBlocks(consumedAuthorBlocks, panelEdits);
    standalone = shiftConsumedAuthorBlocks(standalone, panelEdits);
  }
  visible = panels.text;
  // Only the observer pass inserts markers, after all author replacements.
  // A removed or privately wrapped slot cannot survive final display cleanup.
  if (collectPanelRecords) {
    for (const group of panelGroups) if (group.groupHtml) panelRecords.push({ position: group.start, slots: group.slots });
    let marker = '\uE000RPH_RECORD_';
    while (visible.includes(marker)) marker += '_';
    for (const [index, slot] of standalone.entries()) {
      if (visible.slice(slot.start, slot.end) !== slot.html) continue;
      slot.marker = `${marker}${index}\uE001`;
    }
    const edits = [];
    for (const slot of standalone.toReversed()) if (slot.marker) {
      visible = visible.slice(0, slot.start) + slot.marker + visible.slice(slot.end);
      edits.unshift({ start: slot.start, end: slot.end, length: slot.marker.length });
    }
    consumedAuthorBlocks = shiftConsumedAuthorBlocks(consumedAuthorBlocks, edits);
  }
  if (authorOutput) visible = escapeUnconsumedBlocks(visible, consumedAuthorBlocks, { streaming, original: text });
  else {
    const transparentBlocks = authorBlockRanges(visible).filter(block => transparentNarrativeKeys.has(block.key));
    if (transparentBlocks.length) visible = removeAuthorBlockRanges(visible, transparentBlocks, [], streaming);
    visible = stripMvuMetaProtocolLeaks(visible, text);
  }
  visible = stripEncodedUpdates(hideSystemControlLines(visible, streaming), text)
    .replace(/<\/?gametxt\b[^>]*>/gi, '')
    .replace(/&lt;\/?gametxt\b[^&]*?&gt;/gi, '');
  const safe = sanitizeDisplayHtml(visible);
  if (collectPanelRecords) {
    for (const slot of standalone) if (slot.marker && safe.html.includes(slot.marker))
      panelRecords.push({ position: slot.position, slots: hiddenSlots(slot.html) });
    const records = panelRecords.sort((a, b) => a.position - b.position).flatMap(row => row.slots);
    return { panelRecords: records.map(({ className, text }) => ({ className, text })) };
  }
  // Only the plain reader drops hidden data fields. Their values remain in
  // the document for the original form; visible textareas are still prose.
  const readerHtml = repairedSummary ? omitRepairedBody(safe.html, repairedSummary) : safe.html;
  const readable = readerHtml.replace(/<pre\b[^>]*\shidden(?=\s|>)[^>]*>[\s\S]*?<\/pre>/gi, '')
    .replace(/<textarea\b([^>]*)>[\s\S]*?<\/textarea>/gi, (block, raw) => {
      const attrs = Object.fromEntries(attributes(raw) ?? []);
      const style = decodeCssEscapes(attrs.style ?? '').replace(/\/\*[\s\S]*?\*\//g, '');
      return Object.hasOwn(attrs, 'hidden') || /(?:^|;)\s*display\s*:\s*none\s*(?:!\s*important\s*)?(?:;|$)/i.test(style) ? '' : block;
    });
  const plain = decodeEntities(readable.replace(/<br>/g, '\n').replace(/<\/(?:p|div|section|li|tr|h[1-6])>/g, '\n').replace(/<[^>]*>/g, ''));
  if (authorOutput) for (const block of plain.matchAll(/```\s*(【[^】\r\n]+】)[\s\S]*?```/g)) {
    diagnostics.push({ code: 'DISPLAY_AUTHOR_FENCE_UNCONSUMED', marker: block[1],
      message: `${block[1]} 命名块在显示规则处理后仍然可见；需要卡自己的显示规则或已接入的模板协议消费` });
  }
  return { html: safe.html, text: plain, css: [safe.css, defaultStatus ? statusCss : ''].filter(Boolean).join('\n'),
    fragments: [{ kind: 'static_html', html: safe.html }], status: statuses, deferred: held.deferred, diagnostics: [...diagnostics, ...safe.diagnostics],
    appliedRuleIds, suppressedStaticFallbackRuleIds, removedMarkup: safe.removed, requiresIsolation: true,
    ...(panels.authorPanel ? { authorPanel: panels.authorPanel, authorPanels: panels.authorPanels } : {}) };
}

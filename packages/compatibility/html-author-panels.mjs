// Adapted from dsh-tavern tavern-plugin/src/client/html-sketch.js.
// Copyright flizzywine and dsh-tavern contributors, AGPL-3.0.
// Full license: packages/agent-tavern-runtime/vendor/LICENSE.upstream.
// Document detection references TavernHelper 4.12.2 src/util/is_frontend.ts
// (PolyForm Noncommercial 1.0.0); see docs/third-party-licenses.md.
import { decodeHTMLAttribute } from './st-compat/vendor/entities.mjs';
import { parse } from './st-compat/vendor/acorn.mjs';
/** An explicitly mounted top template owns its exact opening copy. Other
 * identical message panels remain independent; this is not global deduplication. */
export function removeDeclaredTopPanelCopies(text, templates) {
  let visible = text;
  for (const template of templates) {
    if (template.placement !== 'top' || typeof template.html !== 'string' || !template.html.trim()) continue;
    visible = visible.split(template.html).join('');
  }
  return visible;
}

/** 显示装饰不得改写带引号的属性、脚本或样式源码。 */
export function authorAssetSpans(text) {
  const spans = [], tokens = /<!--[\s\S]*?-->|<!doctype\b(?:[^"'<>]|"[^"]*"|'[^']*')*>|<\/?([a-z][\w:-]*)(?:[^"'<>]|"[^"]*"|'[^']*')*>/gi;
  let rawTextEnd = 0;
  for (const match of text.matchAll(tokens)) {
    if (match.index < rawTextEnd) continue;
    const start = match.index, token = match[0], name = match[1]?.toLowerCase();
    let end = start + token.length;
    if (!token.startsWith('</') && ['script', 'style', 'textarea', 'title'].includes(name)) {
      const closing = new RegExp(`<\\/\\s*${name}\\s*>`, 'i').exec(text.slice(end));
      end = closing ? end + closing.index + closing[0].length : text.length;
      rawTextEnd = end;
    }
    spans.push({ start, end });
  }
  return spans;
}

export function isExecutableAuthorFragment(text) {
  return /<script\b|\bon[a-z]+\s*=/i.test(text);
}

/** Read prose without counting executable source or explicitly hidden payloads. */
export function visibleAuthorText(html, { preserveLines = false } = {}) {
  const parts = [], stack = [], tokens = /<!--[\s\S]*?-->|<!doctype\b(?:[^"'<>]|"[^"]*"|'[^']*')*>|<\/?([a-z][\w:-]*)(?:[^"'<>]|"[^"]*"|'[^']*')*>/gi;
  let cursor = 0, rawTextEnd = 0;
  for (const match of html.matchAll(tokens)) {
    if (match.index < rawTextEnd) continue;
    const visible = !stack.some(row => row.hidden);
    if (visible) parts.push(html.slice(cursor, match.index));
    const token = match[0], name = match[1]?.toLowerCase(), end = match.index + token.length;
    cursor = end;
    if (!name) continue;
    const boundary = preserveLines && visible &&
      /^(?:br|hr|p|div|section|details|summary|article|aside|blockquote|header|footer|main|h[1-6]|pre|li|tr|th|td|plot|\w+_status|updatevariable)$/.test(name);
    if (token.startsWith('</')) {
      const index = stack.findLastIndex(row => row.name === name);
      if (boundary && index >= 0) parts.push('\n');
      if (index >= 0) stack.splice(index);
      continue;
    }
    if (['script', 'style', 'title', 'textarea', 'template'].includes(name)) {
      const close = new RegExp(`<\\/\\s*${name}\\s*>`, 'i').exec(html.slice(end));
      cursor = rawTextEnd = close ? end + close.index + close[0].length : html.length;
      continue;
    }
    const hidden = /\shidden(?:\s|=|\/?\s*>)/i.test(token)
      || /\bstyle\s*=\s*(?:"[^"]*(?:display\s*:\s*none|visibility\s*:\s*hidden)|'[^']*(?:display\s*:\s*none|visibility\s*:\s*hidden))/i.test(token);
    if (boundary && !hidden) parts.push('\n');
    if (!['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr'].includes(name) && !/\/\s*>$/.test(token))
      stack.push({ name, hidden });
  }
  if (!stack.some(row => row.hidden)) parts.push(html.slice(cursor));
  const text = decodeHTMLAttribute(parts.join(''));
  return preserveLines ? text.replace(/\r\n?/g, '\n').replace(/[^\S\n]+/g, ' ').trim() : text.replace(/\s+/g, ' ').trim();
}

/** 隐藏的作者原始数据不另占一个最小高度正文框。 */
export function hasVisibleAuthorContent(html) {
  const stack = [], tokens = /<!--[\s\S]*?-->|<\/?([a-z][\w:-]*)(?:[^"'<>]|"[^"]*"|'[^']*')*>/gi;
  let cursor = 0, rawTextEnd = 0;
  for (const match of html.matchAll(tokens)) {
    if (match.index < rawTextEnd) continue;
    if (!stack.some(row => row.hidden) && html.slice(cursor, match.index).trim()) return true;
    const token = match[0], name = match[1]?.toLowerCase(), end = match.index + token.length;
    cursor = end;
    if (!name) continue;
    if (token.startsWith('</')) {
      const index = stack.findLastIndex(row => row.name === name);
      if (index >= 0) stack.splice(index);
      continue;
    }
    if (['script', 'style', 'title', 'textarea'].includes(name)) {
      const close = new RegExp(`<\\/\\s*${name}\\s*>`, 'i').exec(html.slice(end));
      cursor = rawTextEnd = close ? end + close.index + close[0].length : html.length;
      if (name === 'textarea' && !stack.some(row => row.hidden)) return true;
      continue;
    }
    const hidden = /\shidden(?:\s|=|\/?\s*>)/i.test(token) || /\bstyle\s*=\s*(?:"[^"]*display\s*:\s*none|'[^']*display\s*:\s*none)/i.test(token);
    if (!hidden && !stack.some(row => row.hidden) && ['img', 'canvas', 'audio', 'video', 'input', 'select', 'button', 'iframe'].includes(name)) return true;
    if (!['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr'].includes(name) && !/\/\s*>$/.test(token)) stack.push({ name, hidden });
  }
  return !stack.some(row => row.hidden) && !!html.slice(cursor).trim();
}

// Only the regex tracker assigns a hit to a document that it saw before
// subsequent decoration. A paragraph alone cannot establish that provenance.
function undecoratedPanelBody(html, source, sources) {
  if (!source.hit || !source.sourceEntryId || !html.startsWith('<p') ||
      sources.some(other => other !== source && other.start < source.end && source.start < other.end)) return;
  const start = /^(<p(?:[ \t]+(?:class|style)=(?:"[^"<>\r\n]*"|'[^'<>\r\n]*'))*>)```html[ \t]*<\/p>\r?\n/i.exec(html);
  if (!start) return;
  const last = html.lastIndexOf('\n') + 1;
  if (last <= start[0].length || html.slice(last) !== start[1] + '```</p>') return;
  const body = html.slice(start[0].length, html[last - 2] === '\r' ? last - 2 : last - 1);
  if (body.includes('```') || !isExecutableAuthorFragment(body)) return;
  // A closing paragraph inside an unterminated script/style is author data.
  if (!authorAssetSpans(html).some(span => span.start === last)) return;
  return body;
}

/** 沿每次正则修改维护来源范围，后续装饰不能丢失面板归属。 */
export function splitSurvivingHtmlAuthorPanels(text, sources, cardTitle = '作者面板', { executableFragments = true, acceptGroup } = {}) {
  // The opening can own a wider range. It may not unpack a group's children
  // separately, even when a later rule invalidated the group.
  const groups = sources.filter(source => source.groupHtml);
  const overlapsGroup = range => groups.some(group => range.start < group.end && range.end > group.start);
  const documents = htmlAuthorPanelFences(text).filter(panel => !overlapsGroup(panel)), selected = [];
  for (const source of sources) {
    if (source.groupHtml) {
      if (text.slice(source.start, source.end) === source.groupHtml && acceptGroup?.(source))
        selected.push({ ...source, document: source.groupHtml, grouped: true });
      continue;
    }
    const owned = documents.filter(panel => panel.start >= source.start && panel.end <= source.end);
    if (owned.length) selected.push(...owned.map(panel => ({ ...panel, sourceEntryId: source.sourceEntryId, hit: source.hit })));
    else if (!overlapsGroup(source)) {
      const html = text.slice(source.start, source.end);
      if (executableFragments && isExecutableAuthorFragment(html)) {
        // A trailing author comment is not a second document. Keep it out
        // of the iframe along with the Markdown delimiters.
        const fenced = /^\s*```html[ \t]*\r?\n([\s\S]*?)\r?\n```[ \t]*(?:\s*<!--(?:(?!-->)[\s\S])*-->)*\s*$/i.exec(html);
        selected.push({ ...source, html, document: fenced?.[1] ?? undecoratedPanelBody(html, source, sources) ?? html });
      }
    }
  }
  const panels = selected.sort((a, b) => a.start - b.start || b.end - a.end)
    .filter((panel, index, rows) => !rows.slice(0, index).some(parent => panel.start >= parent.start && panel.end <= parent.end));
  let visible = '', cursor = 0;
  for (const panel of panels) { visible += text.slice(cursor, panel.start); cursor = panel.end; }
  return { text: visible + text.slice(cursor), authorPanels: panels.map(panel => ({ html: panel.document, hit: panel.hit, ...(panel.grouped ? { grouped: true } : {}),
    cardTitle, sourceEntryId: String(panel.sourceEntryId) })) };
}

/** 将内联 srcdoc 交给既有作者隔离文档，避免再嵌套一个会被净化删除的 frame。 */
export function inlineAuthorDocument(html) {
  return inlineAuthorFrame(html).html;
}

export function inlineAuthorFrame(html) {
  const frame = /^\s*<iframe\b(?:[^"'<>]|"[^"]*"|'[^']*')*>/i.exec(html);
  if (!frame) return { html };
  const attrs = frameAttributes(frame[0]);
  if (!attrs.has('srcdoc')) return { html };
  const result = { html: attrs.get('srcdoc') };
  const pixels = value => /^\d+$/.test(value?.trim()) ? Number(value) : NaN;
  const width = pixels(attrs.get('width')), height = pixels(attrs.get('height'));
  if (Number.isSafeInteger(width) && width > 0 && Number.isSafeInteger(height) && height > 0) {
    result.viewport = { width, height };
  }
  return result;
}

function frameAttributes(tag) {
  const attrs = new Map();
  for (const match of tag.matchAll(/\s([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
    const key = match[1].toLowerCase();
    if (!attrs.has(key)) attrs.set(key, decodeHTMLAttribute(match[2] ?? match[3] ?? match[4]));
  }
  return attrs;
}

// Only fixed document endpoints are declarations. A cache-busting timestamp
// can vary, but no capture, macro, query value or computed path can grant a URL.
export function declaredRemoteDocuments(html, depth = 0) {
  if (!html?.includes('https://') || depth > 1) return [];
  const entries = new Map();
  function add(value) {
    if (entries.size >= 512 || typeof value !== 'string' || value.length > 2048 || !/^https:\/\//i.test(value) ||
        /[\s\\{}$<>?#]/.test(value) || !URL.canParse(value)) return;
    const url = new URL(value);
    if (url.username || url.password || url.port) return;
    entries.set(url.href, { kind: 'remote-document', domain: url.hostname, url: url.href });
  }
  function address(expr) {
    if (expr?.type === 'Literal') return expr.value;
    if (expr?.type === 'TemplateLiteral' && !expr.expressions.length) return expr.quasis[0].value.cooked;
    if (expr?.type !== 'BinaryExpression' || expr.operator !== '+') return;
    const { left, right } = expr;
    if (right.type === 'CallExpression' && !right.callee.computed && right.callee.object?.name === 'Date' && right.callee.property?.name === 'now' &&
        !right.arguments.length && typeof left.value === 'string' && /\?(?:t|_|timestamp)=$/.test(left.value))
      return left.value.split('?')[0];
  }
  for (const { start, end } of authorAssetSpans(html)) {
    const tag = html.slice(start, end);
    if (/^<iframe\b/i.test(tag)) {
      const attrs = frameAttributes(tag);
      if (!attrs.has('srcdoc')) add(attrs.get('src'));
      else for (const item of declaredRemoteDocuments(attrs.get('srcdoc'), depth + 1)) add(item.url);
      continue;
    }
    const script = /^<script\b((?:[^"'<>]|"[^"]*"|'[^']*')*)>([\s\S]*?)<\/script\s*>$/i.exec(tag);
    if (!script || !script[2].includes('https://')) continue;
    const attrs = frameAttributes(script[1]);
    if (attrs.has('src') || !/^(?:module|(?:text|application)\/(?:java|ecma)script)?$/i.test(attrs.get('type') ?? '')) continue;
    let tree;
    try { tree = parse(script[2], { ecmaVersion: 'latest', sourceType: 'module' }); } catch { continue; }
    const stack = [tree], pages = [];
    let writesDocument = false;
    while (stack.length) {
      const node = stack.pop();
      if (node.type === 'CallExpression') {
        const { callee, arguments: args } = node;
        if (!callee.computed && callee.object?.name === 'document' && ['write', 'writeln'].includes(callee.property?.name)) writesDocument = true;
        if (callee.name === 'fetch' || !callee.computed && callee.object?.name === 'window' && callee.property?.name === 'fetch') {
          const value = address(args[0]);
          if (typeof value === 'string' && /\.(?:html?|txt)$/i.test(value)) pages.push(value);
        }
        if (!callee.computed && callee.property?.name === 'load' && callee.object?.callee?.name === '$' &&
            /\.(?:html?|txt)$/i.test(address(args[0]))) add(address(args[0]));
      }
      for (const child of Object.values(node)) if (child && typeof child === 'object') stack.push(child);
    }
    if (writesDocument) pages.forEach(add);
  }
  return [...entries.values()];
}

/** Each document owns its body, styles and script globals. Only fragments
 * belonging to the very same replacement may share that environment. */
export function composeAuthorPanelDocuments(panels) {
  const parts = [];
  let previous, previousHit;
  for (const { hit, ...panel } of panels) {
    const independent = !hit || panel.grouped || /^\s*(?:<!doctype\b|<iframe\b)/i.test(panel.html) || /<(?:html|body|head)(?:\s|>)/i.test(panel.html);
    if (!independent && previous && hit === previousHit && previous.sourceEntryId === panel.sourceEntryId) {
      previous.html += '\n' + panel.html;
      continue;
    }
    const part = { ...panel, html: panel.grouped ? panel.html : inlineAuthorDocument(panel.html) };
    parts.push(part);
    previousHit = hit;
    previous = independent ? undefined : part;
  }
  return parts.length === 1 ? parts[0] : { ...parts[0], additionalPanels: parts.slice(1) };
}

export function htmlAuthorPanelFences(text) {
  const fence = /(^|\r?\n)```(?:html)?[ \t]*\r?\n([\s\S]*?)\r?\n```[ \t]*(?=\r?\n|$)/gi;
  const panels = [];
  for (const match of text.matchAll(fence)) {
    const body = match[2];
    const isDocument = /<(?:html|head|body)(?:\s|>)/i.test(body)
      || (/<style\b[\s\S]*?<\/style\s*>/i.test(body) && /<div\b/i.test(body));
    if (!isDocument) continue;
    const start = match.index + match[1].length;
    panels.push({ start, end: match.index + match[0].length, html: match[0].slice(match[1].length), document: body });
  }
  // Some display rules emit the document directly, without a Markdown fence.
  // Keep source offsets and bytes; quoted srcdoc and raw-text contents are not documents.
  const tokens = /<!--[\s\S]*?-->|<!doctype\b(?:[^"'<>]|"[^"]*"|'[^']*')*>|<\/?([a-z][\w:-]*)(?:[^"'<>]|"[^"]*"|'[^']*')*>/gi;
  let start = null, doctype = null, depth = 0, rawTextEnd = 0, frameStart = null, frameDepth = 0;
  for (const match of text.matchAll(tokens)) {
    if (match.index < rawTextEnd || panels.some(panel => match.index >= panel.start && match.index < panel.end)) continue;
    const [token, tag] = match;
    if (/^<!doctype\b/i.test(token)) { doctype = { start: match.index, end: match.index + token.length }; continue; }
    if (!tag) continue;
    const name = tag.toLowerCase(), closing = token.startsWith('</');
    // A declared inline srcdoc is an author document too. Its quoted payload
    // is one token, never scanned as parent markup or truncated by its size.
    if (name === 'iframe' && !depth) {
      if (!closing) {
        if (!frameDepth && /\bsrcdoc\s*=/i.test(token)) frameStart = match.index;
        frameDepth++;
      } else if (frameDepth && !--frameDepth && frameStart !== null) {
        const end = match.index + token.length, html = text.slice(frameStart, end);
        panels.push({ start: frameStart, end, html, document: html }); frameStart = null;
      }
    }
    if (name === 'html') {
      if (!closing) {
        if (!depth) start = doctype && !text.slice(doctype.end, match.index).trim() ? doctype.start : match.index;
        depth++;
      } else if (depth && !--depth) {
        const end = match.index + token.length, html = text.slice(start, end);
        panels.push({ start, end, html, document: html }); start = null;
      }
    }
    doctype = null;
    if (!closing && ['script', 'style', 'textarea', 'title'].includes(name)) {
      const end = new RegExp(`<\\/\\s*${name}\\s*>`, 'i').exec(text.slice(match.index + token.length));
      rawTextEnd = end ? match.index + token.length + end.index + end[0].length : text.length;
    }
  }
  return panels.sort((a, b) => a.start - b.start);
}

// Both display engines may carry an issued range through one verbatim reference.
// The prefix and suffix must stand on their own: never carry a slot into an
// attribute, a hidden wrapper, a fenced example or an executable body.
function independentDecoration(fragment) {
  if (!fragment) return true;
  if (fragment.includes('`')) return false;
  const stack = [];
  let at = 0;
  for (const span of authorAssetSpans(fragment)) {
    if (fragment.slice(at, span.start).includes('<')) return false;
    at = span.end;
    const tag = fragment.slice(span.start, span.end);
    const name = /^<\/?([\w:-]+)/.exec(tag)?.[1]?.toLowerCase();
    if (!name || ['script', 'style', 'textarea', 'title'].includes(name)) return false;
    if (tag.startsWith('</')) {
      if (stack.pop() !== name) return false;
    } else if (!['br', 'hr', 'img', 'input', 'source', 'wbr'].includes(name)) stack.push(name);
  }
  return !stack.length && !fragment.slice(at).includes('<');
}

// Replace callbacks omit capture positions. Preserve lookaround context and
// prove the exact occurrence, including when several captures have equal text.
function captureRanges(regex, input, offset, match) {
  const probe = new RegExp(regex.source, regex.flags.replace(/[gyd]/g, '') + 'dy');
  probe.lastIndex = offset;
  const hit = probe.exec(input);
  if (hit?.index === offset && hit[0] === match) return hit.indices;
}

export function panelCapturesLocal(group, regex, input, offset, match) {
  if (!group?.nested || !/\(\?<?[=!]/.test(regex.source)) return true;
  return captureRanges(regex, input, offset, match)?.every(range =>
    !range || range[0] >= offset && range[1] <= offset + match.length) ?? false;
}

function panelPassThrough(template, references, regex, input, offset, match, replacement) {
  if (references.length !== 1) return;
  const [{ 0: token, index }] = references;
  const left = template.slice(0, index), right = template.slice(index + token.length);
  if (!independentDecoration(left) || !independentDecoration(right)) return;
  let start = offset, end = offset + match.length;
  if (token !== '$&' && token !== '{{match}}' && token !== '$0') {
    if (!/^\$(?:[1-9]\d?|<[^>]+>)$/.test(token)) return;
    const indices = captureRanges(regex, input, offset, match);
    const range = token[1] === '<' ? indices?.groups?.[token.slice(2, -1)] : indices?.[Number(token.slice(1))];
    if (!range || range[0] < start || range[1] > end) return;
    [start, end] = range;
  }
  if (start === end || replacement !== left + input.slice(start, end) + right) return;
  return { start, end, shift: offset + left.length - start };
}

// A rule consuming an existing group can issue its own literal pages, never
// the pages inside a capture (even when the capture occurs more than once).
export function panelTransfer(template, regex, input, offset, match, replacement) {
  const references = [...template.matchAll(/\$(?:[$&`']|\d{1,2}|<[^>]+>)|\{\{[^{}]*\}\}|<(?:user|char|bot)>/gi)];
  const pass = panelPassThrough(template, references, regex, input, offset, match, replacement);
  const first = references[0]?.index ?? template.length, last = references.at(-1)?.index ?? -1;
  const documents = [];
  for (const page of htmlAuthorPanelFences(template)) {
    const delta = page.end <= first ? 0 : replacement.length - template.length;
    if (page.start <= last && page.end > first) continue;
    const start = page.start + delta, end = page.end + delta;
    if (start >= 0 && replacement.slice(start, end) === page.html) documents.push({ start, end, html: page.html });
  }
  return { pass, documents };
}

/** Observe new fences after native replacement without changing its substitution semantics. */
export function newHtmlAuthorPanelFences(before, after, template) {
  if (!htmlAuthorPanelFences(template).length) return [];
  const remaining = htmlAuthorPanelFences(before).map(row => row.html);
  return htmlAuthorPanelFences(after).flatMap(row => {
    const index = remaining.indexOf(row.html);
    if (index >= 0) { remaining.splice(index, 1); return []; }
    return [row.html];
  });
}

/** Keep a declared srcdoc and its static siblings together. Only the frames
 * already present verbatim in the declaration bypass static sanitization. */
function hasHiddenSibling(html) {
  if (/<(?:pre|span)\b(?:[^<>"']|"[^"]*"|'[^']*')*?\shidden(?=\s|=|>)/i.test(html)) return true;
  return [...html.matchAll(/<textarea\b[^<>]*>/gi)].some(([tag]) =>
    /\shidden(?:\s|=|>)/i.test(tag) || /\sstyle\s*=\s*(?:"[^"]*display\s*:\s*none\b|'[^']*display\s*:\s*none\b)/i.test(tag));
}

// Inspect the declaration, before any captured markup exists. Only text slots
// inside a hidden sibling of the fixed document can supply this new group.
function nestedPanelData(shell, marker) {
  const stack = [], root = {}, parents = new Set(), frames = [];
  let cursor = 0;
  function text(value) {
    if (!value.trim()) return true;
    if (value.trim() === marker) {
      frames.push(stack.at(-1) ?? root);
      return true;
    }
    const node = stack.at(-1);
    if (!node?.key || !node.hiddenOwner || !/^\s*(?:\$(?:[0-9]{1,2}|&)|\{\{match\}\})\s*$/i.test(value)) return false;
    parents.add(node.hiddenOwner.parent);
    return true;
  }
  for (const span of authorAssetSpans(shell)) {
    if (!text(shell.slice(cursor, span.start))) return false;
    cursor = span.end;
    const tag = shell.slice(span.start, span.end);
    const close = /^<\/(\w+)\s*>$/.exec(tag);
    if (close) {
      if (stack.pop()?.name !== close[1].toLowerCase()) return false;
      continue;
    }
    const open = /^<(div|section|article|aside|span|output|p|b|i|small|strong|ul|li|dl|dt|dd)\b/i.exec(tag);
    if (!open || /\$|\{\{|<%/.test(tag)) return false;
    const parent = stack.at(-1) ?? root;
    const node = { name: open[1].toLowerCase(), parent, hiddenOwner: parent.hiddenOwner };
    const attrs = /\s+([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/gy;
    let at = open[0].length;
    while (at < tag.length - 1) {
      attrs.lastIndex = at;
      const attr = attrs.exec(tag);
      if (!attr) break;
      const key = attr[1].toLowerCase();
      if (key === 'hidden') node.hiddenOwner ??= node;
      if (key === 'data-key') node.key = (attr[2] ?? attr[3] ?? attr[4] ?? '').trim();
      at = attrs.lastIndex;
    }
    if (tag.slice(at).trim() !== '>') return false;
    stack.push(node);
  }
  return text(shell.slice(cursor)) && !stack.length && frames.length === 1 && parents.size === 1 && parents.has(frames[0]);
}

function launcherAttributes(tag, start, raw) {
  const attrs = new Map(), token = /\s+([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>`=]+)))?/gy;
  let at = start;
  while (at < tag.length - 1) {
    token.lastIndex = at;
    const attr = token.exec(tag);
    if (!attr) break;
    const name = attr[1].toLowerCase();
    if (attrs.has(name) || /^(?:on.+|src|href|formaction|data-(?:slash|display-action|prompt))$/.test(name)) return;
    const text = attr[2] ?? attr[3] ?? attr[4] ?? '';
    if (raw) {
      const quoted = attr[2] !== undefined || attr[3] !== undefined;
      const start = token.lastIndex - text.length - Number(quoted);
      // HTML separates attributes with ASCII whitespace only.
      if (/[^\S\t\n\f\r ]/.test(tag.slice(at, start))) return;
      raw.set(name, { text, quoted, start });
    }
    attrs.set(name, decodeHTMLAttribute(text));
    at = token.lastIndex;
  }
  if (tag.slice(at).trim() === '>') return attrs;
}

// A hiding rule need only match one element on the path to the field. Do not
// guess that a selector outside this literal subset is unrelated to the path.
function mayHideOpeningPath(selector, path, quirks) {
  const match = /^(\*|[a-z][\w-]*)?((?:[.#][\w-]+)*)(?:\[\s*type\s*=\s*(["']?)([\w-]+)\3\s*\])?$/i.exec(selector.trim());
  if (!match) return true;
  const tag = match[1]?.toLowerCase(), type = match[4]?.toLowerCase();
  const key = text => quirks ? text.toLowerCase() : text;
  const qualifiers = key(match[2]).match(/[.#][\w-]+/g) ?? [];
  for (const [node, attrs] of path) {
    if (tag && tag !== '*' && tag !== node.tagName) continue;
    if (type && attrs.get('type')?.toLowerCase() !== type) continue;
    const classes = key(attrs.get('class') ?? '').split(/[\t\n\f\r ]+/);
    if (qualifiers.every(q => q[0] === '#' ? key(attrs.get('id') ?? '') === q.slice(1) : classes.includes(q.slice(1)))) return true;
  }
  return false;
}

function hidesOpeningPath(css, path, quirks, parseStylesheet) {
  let hidden = false;
  const sheet = parseStylesheet(css);
  sheet.walkDecls(decl => {
    const prop = decl.prop.toLowerCase(), value = decl.value.trim().toLowerCase();
    // The initial frame of a fade-in is not a static rule on the element.
    const rule = decl.parent;
    if (rule.parent?.name?.toLowerCase() === 'keyframes' && /^(?:from|0%)$/i.test(rule.selector)) return;
    if (!prop.includes('\\')) {
      if (!['display', 'visibility', 'content-visibility', 'opacity'].includes(prop)) return;
      const uncertain = /[\\(]/.test(value);
      const invisible = prop === 'opacity' ? Number(value.replace(/%$/, '')) <= 0 : ['none', 'hidden', 'collapse'].includes(value);
      if (!uncertain && !invisible) return;
    }
    if (rule.type === 'rule' && rule.parent?.name?.toLowerCase() !== 'keyframes' &&
        !rule.selectors.some(selector => mayHideOpeningPath(selector, path, quirks))) return;
    hidden = true;
    return false;
  });
  return hidden;
}

// Only the literal, quoted value at its original offset belongs to this input.
// Use the inert document tree for ancestry; template.content is not mounted.
export function openingNameFields(document, guardFor, parseDocument, parseStylesheet) {
  if (!/^\s*(?:<!doctype\s+html\b[^>]*>\s*)?<html(?:\s|>)/i.test(document) ||
      !/<\/html\s*>\s*$/i.test(document)) return [];
  const tree = parseDocument(document);
  const root = tree.childNodes.find(node => node.tagName === 'html');
  const body = root?.childNodes.find(node => node.tagName === 'body');
  const bodyStart = body?.sourceCodeLocation?.startTag?.startOffset;
  if (!root?.sourceCodeLocation?.endTag || bodyStart === undefined) return [];
  const { startOffset, endOffset } = root.sourceCodeLocation.startTag;
  if (!launcherAttributes(document.slice(startOffset, endOffset), '<html'.length)) return [];
  const excluded = guardFor(document.slice(bodyStart));
  const fields = [], styles = [], path = new Map(), implicitEnds = new Set(), pending = [root];
  let scripted = false;
  while (pending.length) {
    const node = pending.pop(), loc = node.sourceCodeLocation;
    for (const child of node.childNodes) if (child.tagName) pending.push(child);
    if (node.tagName === 'style') styles.push(node.childNodes.map(part => part.value).join(''));
    if (node.namespaceURI !== root.namespaceURI || !loc?.startTag) continue;
    if (node.tagName === 'script' && loc.endTag) scripted = true;
    // An input token can implicitly pop a malformed select. Its recovered
    // sibling position does not prove that it was outside the source control.
    if (node.tagName === 'select' && !loc.endTag) implicitEnds.add(loc.endOffset);
    if (node.tagName !== 'input' || !loc.attrs?.value) continue;
    const { startOffset: start, endOffset: end } = loc.startTag;
    const tag = document.slice(start, end);
    if (!tag.includes('{{user}}') || start < bodyStart || end > (body.sourceCodeLocation.endTag?.startOffset ?? document.length) ||
        excluded(start - bodyStart, end - bodyStart)) continue;
    const raw = new Map();
    const attrs = launcherAttributes(tag.replace(/([\t\n\f\r "'])\/>$/, '$1>'), '<input'.length, raw);
    const value = raw.get('value');
    if (!attrs || raw.get('type')?.text.toLowerCase() !== 'text' || !value?.quoted || value.text !== '{{user}}' ||
        start + value.start < loc.attrs.value.startOffset || start + value.start + value.text.length >= loc.attrs.value.endOffset ||
        attrs.has('style') || [...attrs].some(([key, text]) => key !== 'value' && /\{\{|<%|\$\{|<(?:user|char|bot)>/i.test(key + text))) continue;
    for (let parent = node; parent?.tagName && !path.has(parent); parent = parent.parentNode) {
      const name = parent.tagName, attributes = new Map(parent.attrs.map(a => [a.name, a.value]));
      if (parent.namespaceURI !== root.namespaceURI || ['pre', 'code', 'example', 'object', 'datalist', 'select', 'noscript'].includes(name) ||
          (name === 'dialog' || name === 'details') && !attributes.has('open') ||
          attributes.has('hidden') || attributes.get('aria-hidden')?.trim().toLowerCase() === 'true') return [];
      path.set(parent, attributes);
      if (attributes.has('style')) styles.push(attributes.get('style'));
    }
    fields.push({ start, offset: start + value.start });
  }
  if (!scripted || !fields.length || !path.has(body) || fields.some(field => implicitEnds.has(field.start))) return [];
  try {
    if (styles.some(css => hidesOpeningPath(css, path, tree.mode === 'quirks', parseStylesheet))) return [];
  } catch (error) {
    if (error.name !== 'CssSyntaxError') throw error;
    return [];
  }
  return fields.map(field => field.offset);
}

// The hidden document itself must look up its containing element. An
// unrelated page or a script example beside a button is still independent.
function readsContainingElement(source) {
  for (const { start, end } of authorAssetSpans(source)) {
    const script = /^<script\b((?:[^<>"']|"[^"]*"|'[^']*')*)>([\s\S]*?)<\/script\s*>$/i.exec(source.slice(start, end));
    if (!script || !script[2].includes('frameElement')) continue;
    const attrs = frameAttributes(script[1]);
    if (attrs.has('src') || !/^(?:module|(?:text|application)\/(?:java|ecma)script)?$/i.test(attrs.get('type') ?? '')) continue;
    let tree;
    try { tree = parse(script[2], { ecmaVersion: 'latest', sourceType: attrs.get('type') === 'module' ? 'module' : 'script' }); }
    catch { continue; }
    const stack = [tree];
    while (stack.length) {
      const node = stack.pop();
      if (node.type === 'MemberExpression' && !node.computed && ['parentElement', 'parentNode', 'closest'].includes(node.property.name)) {
        const ref = node.object;
        if (ref.name === 'frameElement' || !ref.computed && ref.property?.name === 'frameElement' &&
          ['window', 'self', 'globalThis'].includes(ref.object?.name)) return true;
      }
      for (const child of Object.values(node)) if (child && typeof child === 'object') stack.push(child);
    }
  }
  return false;
}

// A fixed launcher has a visible control and a hidden controller in one
// declaration. Inspect the outer tree, not markup quoted by the srcdoc.
function fixedPanelLauncher(shell, marker, frames) {
  if (frames.length !== 1 || !/<button\b/i.test(shell) || /\$|\{\{|<%|`|<(?:user|char|bot)>/i.test(shell)) return false;
  const stack = [], root = {}, buttons = [];
  let cursor = 0, owner;
  const text = value => {
    if (!value.includes(marker)) return !/[<>]/.test(value);
    if (owner || value.trim() !== marker) return false;
    owner = stack.at(-1);
    return owner?.hidden && !owner.parent.hidden;
  };
  for (const { start, end } of authorAssetSpans(shell)) {
    if (!text(shell.slice(cursor, start))) return false;
    cursor = end;
    const tag = shell.slice(start, end);
    if (/^<style\b/i.test(tag) && /<\/style\s*>$/i.test(tag) && !tag.includes(marker)) continue;
    const close = /^<\/(\w+)\s*>$/.exec(tag);
    if (close) {
      if (stack.pop()?.name !== close[1].toLowerCase()) return false;
      continue;
    }
    const open = /^<(div|section|article|aside|header|footer|main|nav|h[1-6]|span|p|b|i|em|small|strong|button)\b/i.exec(tag);
    if (!open || tag.includes(marker)) return false;
    const parent = stack.at(-1) ?? root, attrs = launcherAttributes(tag, open[0].length);
    if (!attrs) return false;
    const hidden = parent.hidden || attrs.has('hidden') || attrs.get('aria-hidden')?.toLowerCase() === 'true' ||
      /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\b/i.test(attrs.get('style') ?? '');
    const node = { name: open[1].toLowerCase(), parent, hidden };
    if (node.name === 'button') {
      if (hidden || attrs.has('disabled')) return false;
      buttons.push(node);
    }
    stack.push(node);
  }
  if (!text(shell.slice(cursor)) || stack.length || !owner || buttons.length !== 1) return false;
  let branch = buttons[0];
  while (branch && branch.parent !== owner.parent) branch = branch.parent;
  if (!branch) return false;
  const tag = /^(<iframe\b(?:[^<>"']|"[^"]*"|'[^']*')*>)\s*<\/iframe\s*>$/i.exec(frames[0].html);
  if (!tag) return false;
  const attrs = launcherAttributes(tag[1], '<iframe'.length), flags = attrs?.get('sandbox')?.toLowerCase().split(/\s+/);
  return flags?.includes('allow-scripts') && flags.includes('allow-same-origin') && readsContainingElement(attrs.get('srcdoc') ?? '');
}

// A complete document can be the envelope of a group, rather than an app
// with its own runtime. Prove this on the unexpanded declaration. Only the
// fixed controller, local styles and empty metadata bypass fragment cleanup.
function fixedDocumentAssets(template) {
  if (!/<textarea\b/i.test(template) || !/<button\b/i.test(template)) return;
  const spans = authorAssetSpans(template), stack = [], assets = [];
  let cursor = 0, owner, controller, frame, hasButton = false, hasHead = false, hasBody = false;
  const dynamic = /\$|\{\{|<%|`|<(?:user|char|bot)>/i;
  const resources = /\\|@(?:import|namespace|charset)|(?:url|image-set|image|src|expression)\s*\(|-moz-binding|behavior\s*:/i;
  for (let i = 0; i < spans.length; i++) {
    const { start, end } = spans[i], text = template.slice(cursor, start), tag = template.slice(start, end);
    if (dynamic.test(text) || /[<>]/.test(text)) return;
    cursor = end;
    if (!i && /^<!doctype\s+html\s*>$/i.test(tag)) continue;
    const close = /^<\/(\w+)\s*>$/.exec(tag);
    if (close) {
      if (stack.pop()?.name !== close[1].toLowerCase()) return;
      continue;
    }
    const parent = stack.at(-1), inBody = stack[1]?.name === 'body';
    if (/^<iframe\b/i.test(tag)) {
      const next = spans[++i];
      if (frame || !inBody || !parent?.hidden || !next || !/^\s*<\/iframe\s*>$/i.test(template.slice(end, next.end))) return;
      const attrs = launcherAttributes(tag, '<iframe'.length), flags = attrs?.get('sandbox')?.toLowerCase().split(/\s+/);
      if (!flags?.includes('allow-scripts') || !flags.includes('allow-same-origin') || !attrs.has('srcdoc')) return;
      if ([...attrs].some(([key, value]) => key !== 'srcdoc' && dynamic.test(key + value)) ||
          /\{\{|<%|<(?:user|char|bot)>/i.test(tag) || resources.test(attrs.get('style') ?? '')) return;
      cursor = next.end;
      controller = { parent, source: attrs.get('srcdoc') };
      const html = template.slice(start, cursor);
      frame = { start, end: cursor, html, document: html };
      assets.push(frame);
      continue;
    }
    if (/^<textarea\b/i.test(tag)) {
      const field = /^(<textarea\b(?:[^<>"']|"[^"]*"|'[^']*')*>)\s*\$(?:[1-9]\d?|&)\s*<\/textarea\s*>$/i.exec(tag);
      if (!field || !inBody || dynamic.test(field[1]) || !parent?.hidden || owner && owner !== parent) return;
      const attrs = launcherAttributes(field[1], '<textarea'.length);
      if (!attrs?.has('hidden') || resources.test(attrs.get('style') ?? '')) return;
      owner = parent;
      continue;
    }
    if (dynamic.test(tag)) return;
    const sheet = /^<style\s*>([^<]*)<\/style\s*>$/i.exec(tag);
    if (sheet && (inBody || parent?.name === 'head') && !resources.test(sheet[1]) && !/[\x00-\x08\x0b\x0e-\x1f]/.test(sheet[1])) {
      assets.push({ start, end, html: tag, style: sheet[1] });
      continue;
    }
    // Empty protocol elements have no display text or attributes. Escaping
    // them as unknown tags would print the protocol in the story.
    const metadata = /^<([a-z]\w*_\w+)>$/i.exec(tag);
    if (metadata && parent?.name === 'body' && spans[i + 1] &&
        template.slice(end, spans[i + 1].end) === `</${metadata[1]}>`) {
      cursor = spans[++i].end;
      assets.push({ start, end: cursor, html: template.slice(start, cursor), metadata: metadata[1].toLowerCase() });
      continue;
    }
    const open = /^<(html|head|meta|body|div|section|article|aside|header|footer|main|nav|h[1-6]|span|p|b|i|em|small|strong|button|output)(?=\s|>)/i.exec(tag);
    if (!open) return;
    const name = open[1].toLowerCase(), attrs = launcherAttributes(tag, open[0].length);
    if (!attrs || attrs.has('http-equiv') || attrs.has('srcdoc') || attrs.has('srcset')) return;
    const style = attrs.get('style') ?? '';
    if (resources.test(style.replace(/url\(\s*(["']?)data:image\/(?:png|jpeg|webp|gif);base64,[a-z0-9+/=]+\1\s*\)/gi, ''))) return;
    if (name === 'html') {
      if (parent) return;
    } else if (name === 'head') {
      if (parent?.name !== 'html' || hasHead || hasBody) return;
      hasHead = true;
    } else if (name === 'body') {
      if (parent?.name !== 'html' || hasBody) return;
      hasBody = true;
    } else if (name === 'meta') {
      if (parent?.name !== 'head' || !(attrs.has('charset') || /^(?:viewport|color-scheme)$/i.test(attrs.get('name')))) return;
      continue;
    } else if (!inBody) return;
    const hidden = parent?.hidden || attrs.has('hidden') || attrs.get('aria-hidden')?.toLowerCase() === 'true' ||
      /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\b/i.test(style);
    if (name === 'button' && !hidden && !attrs.has('disabled')) hasButton = true;
    stack.push({ name, hidden });
  }
  if (stack.length || !hasButton || !frame || !owner || owner !== controller.parent) return;
  for (const { start, end } of authorAssetSpans(controller.source)) {
    const tag = controller.source.slice(start, end);
    const open = /^<([a-z][\w:-]*)((?:[^<>"']|"[^"]*"|'[^']*')*)>/i.exec(tag);
    if (!open) continue;
    const name = open[1].toLowerCase(), attrs = frameAttributes(open[2]);
    if (['link', 'iframe', 'object', 'embed', 'base', 'frame'].includes(name) ||
        ['src', 'srcset', 'href', 'xlink:href', 'http-equiv', 'poster', 'background', 'action', 'formaction'].some(key => attrs.has(key)) ||
        resources.test(attrs.get('style') ?? '') || name === 'style' && resources.test(tag)) return;
  }
  if (!readsContainingElement(controller.source)) return;
  return { assets, frame };
}

export function inlinePanelGroup(template) {
  if (!/<iframe\b/i.test(template)) return;
  const capturedDiv = /^\s*<div\s+style\s*=\s*(["'])\s*display\s*:\s*none\s*;?\s*\1\s*>\s*\$[1-9]\d?\s*<\/div>\s*<iframe\b/i.test(template);
  if (!capturedDiv && !hasHiddenSibling(template) && !/data-key|<button\b/i.test(template)) return;
  const pages = htmlAuthorPanelFences(template);
  const document = pages.length === 1 && pages[0].html === template.trim() &&
    /^<(?:!doctype\b|html\b)/i.test(pages[0].html) && fixedDocumentAssets(template);
  const frames = document ? [document.frame] : pages, assets = document ? document.assets : frames;
  if (!frames.length || frames.some(frame => !/^<iframe\b/i.test(frame.html) || /\{\{match\}\}|\$(?:[$&`']|\d|<)/.test(frame.html))) return;
  const marker = '\uE000RPH_INLINE_FRAME\uE001';
  if (template.includes(marker)) return;
  let shell = '', cursor = 0;
  for (const asset of assets) { shell += template.slice(cursor, asset.start) + marker; cursor = asset.end; }
  shell += template.slice(cursor);
  const singleCapture = capturedDiv && frames.length === 1 && !template.slice(frames[0].end).trim();
  if (/\$[`']/.test(shell)) return;
  const nested = Boolean(document) || !singleCapture && !hasHiddenSibling(shell);
  if (nested && !document &&
      (frames.some(frame => /\{\{|<%|<(?:user|char|bot)>/i.test(frame.html) ||
        !/^<iframe\b(?:[^<>"']|"[^"]*"|'[^']*')*?\ssrcdoc\s*=/i.test(frame.html)) ||
        !nestedPanelData(shell, marker) && !fixedPanelLauncher(shell, marker, frames))) return;
  // renderPanelShell restores checked style and metadata first. Only the original
  // controller markers may remain in its sanitized output at this point.
  return { shell, frames, marker, nested, ...(document && { documentAssets: assets }), restore(html) {
    const parts = html.split(marker);
    if (parts.length !== frames.length + 1) return;
    return parts.map((part, index) => part + (frames[index]?.html ?? '')).join('');
  } };
}

/** Only exact, surviving products of matched rules become executable author panels. */
export function splitHtmlAuthorPanels(text, trace, cardTitle = '作者面板', groups = [], positions) {
  const issued = [];
  for (const row of trace) {
    const replacements = row.authorPanels ?? (row.matches ?? []).map(match => match.replacement).filter(value => typeof value === 'string');
    for (const replacement of replacements) for (const panel of htmlAuthorPanelFences(replacement))
      issued.push({ html: panel.html, cardTitle, sourceEntryId: String(row.ruleId) });
  }
  let visible = '', cursor = 0;
  const authorPanels = [];
  const surviving = groups.filter(group => group.groupHtml);
  const documents = htmlAuthorPanelFences(text).filter(panel => !surviving.some(group => panel.start >= group.start && panel.end <= group.end));
  for (const panel of [...documents, ...surviving].sort((a, b) => a.start - b.start)) {
    if (panel.groupHtml) {
      positions?.push(panel.start);
      authorPanels.push({ html: panel.html, groupHtml: panel.groupHtml, sourceEntryId: panel.sourceEntryId, cardTitle });
      visible += text.slice(cursor, panel.start); cursor = panel.end;
      continue;
    }
    const owner = groups.find(row => row.independent && row.start === panel.start && row.end === panel.end && row.html === panel.html);
    const index = issued.findLastIndex(row => row.html === panel.html);
    if (!owner && index < 0) continue;
    positions?.push(panel.start);
    authorPanels.push(owner ? { html: panel.html, sourceEntryId: owner.sourceEntryId, cardTitle } : issued.splice(index, 1)[0]);
    visible += text.slice(cursor, panel.start); cursor = panel.end;
  }
  return { text: visible + text.slice(cursor), ...(authorPanels.length ? { authorPanel: authorPanels[0], authorPanels } : {}) };
}

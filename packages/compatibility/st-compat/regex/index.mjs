// Independent browser ESM. Returned markup must use the host's existing isolation.
import { authorAssetSpans, htmlAuthorPanelFences, inlinePanelGroup, isExecutableAuthorFragment, panelCapturesLocal, panelTransfer } from '../../html-author-panels.mjs';
import { escapeDisplayHtml, hiddenSlots, isHiddenPanelSlot, panelSourceGuard, parseDisplayAttributes, renderPanelShell, safeDisplayCss, scriptDollarOffsets } from '../../play-display-regex.mjs';
import { protectedSpans, replaceWithProtectedBoundaries } from '../../workshop-semantics.mjs';
import { finishedDisclosure } from '../../finished-disclosure.mjs';
import { isWorkshopSource } from '../../clean-room-runtime-family.mjs';
import { decodeHTML } from '../vendor/entities.mjs';
export const ST_REGEX_PLACEMENT = Object.freeze({ MD_DISPLAY: 0, USER_INPUT: 1, AI_OUTPUT: 2, SLASH_COMMAND: 3, WORLD_INFO: 5, REASONING: 6 });
const own = (value, key) => value != null && Object.hasOwn(value, key);
const error = (code, message, details = {}) => Object.assign(new Error(message), { code, ...details });

const macroToken = /\{\{([^{}]+)\}\}|<(USER|CHAR|BOT)>/gi;
function macrosIn(text, macros, transform = value => value) {
  return text.replace(macroToken, (whole, name, legacy) => {
    const identity = (legacy ?? name).trim().toLowerCase();
    const key = legacy ? (identity === 'user' ? 'user' : 'char')
      : ['user', 'char', 'persona', 'time', 'date', 'weekday', 'isodate', 'isotime'].includes(identity) ? identity : name;
    if (!own(macros, key)) {
      if (key === 'user' || key === 'char' || /^(get|format)_message_variable::/i.test(key))
        throw error('ST_REGEX_MACRO_REQUIRED', '正则宏需要宿主供给', { macro: key });
      return whole;
    }
    return transform(String(macros[key]));
  });
}
function escapeMacro(text) {
  return text.replace(/[\n\r\t\v\f\0.^$*+?{}[\]\\/|()]/g, token =>
    ({ '\n': '\\n', '\r': '\\r', '\t': '\\t', '\v': '\\v', '\f': '\\f', '\0': '\\0' })[token] ?? '\\' + token);
}
function compile(rule, macros) {
  if (typeof rule.findRegex !== 'string' || !rule.findRegex) throw error('ST_REGEX_INVALID', '正则表达式为空');
  const mode = Number(rule.substituteRegex ?? 0);
  if (![0, 1, 2].includes(mode)) throw error('ST_REGEX_MACRO_MODE', '查找表达式宏模式无效', { mode });
  let pattern = mode ? macrosIn(rule.findRegex, macros, mode === 2 ? escapeMacro : value => value) : rule.findRegex;
  try {
    let flags = rule.flags ?? '';
    if (typeof flags !== 'string') throw new SyntaxError('regex flags must be text');
    if (pattern.startsWith('/')) {
      const end = pattern.lastIndexOf('/');
      if (end === 0) throw new SyntaxError('missing regex delimiter');
      flags = pattern.slice(end + 1) || flags;
      pattern = pattern.slice(1, end);
    }
    const inline = /^\(\?([ims]+)\)/.exec(pattern);
    if (inline) {
      pattern = pattern.slice(inline[0].length);
      flags += [...inline[1]].filter(flag => !flags.includes(flag)).join('');
    }
    return new RegExp(pattern, flags);
  } catch (cause) { throw error('ST_REGEX_INVALID', '卡片正则表达式无效', { cause }); }
}

// Compilation only: never run an author's expression against sample text or
// guess how a live macro will change the expression and its delimiters.
export function inspectStRegexPattern(rule) {
  if (typeof rule?.findRegex !== 'string') return { status: 'invalid', code: 'ST_REGEX_INVALID' };
  if ([1, 2].includes(Number(rule.substituteRegex)) && rule.findRegex.search(macroToken) !== -1)
    return { status: 'dynamic' };
  try {
    compile(rule);
    return { status: 'valid' };
  } catch (cause) {
    if (cause.code !== 'ST_REGEX_INVALID' && cause.code !== 'ST_REGEX_MACRO_MODE') throw cause;
    return { status: 'invalid', code: cause.code };
  }
}

// Bind the dialect to the actual card declarations, not to a rule id (global
// rules can use the same id) or to the length or contents of an HTML skin.
export function workshopRegexRules(compiled) {
  if (!compiled.original || !isWorkshopSource(compiled.original)) return;
  return new Set(compiled.rules.filter(rule => {
    if (typeof rule.regex !== 'string' || !rule.regex || typeof rule.replacement !== 'string' || rule.replacement !== rule.replaceString) return false;
    // An empty flag suffix uses the separate flags field in compile().
    return rule.findRegex === rule.regex || rule.findRegex === `/${rule.regex}/` || rule.findRegex === `/${rule.regex}/${rule.flags}`;
  }));
}

function applicable(rule, phase, placement, { depth, isEdit, workshopRules }) {
  if (!rule || rule.disabled || rule.enabled === false) return false;
  const workshop = (placement === ST_REGEX_PLACEMENT.AI_OUTPUT || placement === ST_REGEX_PLACEMENT.USER_INPUT) && workshopRules?.has(rule);
  const stage = workshop ? phase === (rule.promptOnly && !rule.markdownOnly ? 'prompt' : 'display')
    : phase === 'raw' ? !rule.markdownOnly && !rule.promptOnly
    : phase === 'display' ? !!rule.markdownOnly : !!rule.promptOnly;
  if (!stage || !Array.isArray(rule.placement) || !rule.placement.includes(placement)) return false;
  if (isEdit && !rule.runOnEdit) return false;
  if (typeof depth === 'number') {
    if (rule.minDepth != null && !isNaN(rule.minDepth) && rule.minDepth >= -1 && depth < rule.minDepth) return false;
    if (rule.maxDepth != null && !isNaN(rule.maxDepth) && rule.maxDepth >= 0 && depth > rule.maxDepth) return false;
  }
  return true;
}

// A numbered capture is private in the preview only when the author's one
// substitution is wholly inside the body of a closed disclosure. Never infer
// this from a rule name, a summary label, or merely finding "details".
function foldsOneCapture(template) {
  if (typeof template !== 'string') return false;
  const html = template.trim();
  if (!/^<details(?=[\s>])/i.test(html) || !/^[^$]*\$1(?!\d)[^$]*$/.test(html) || /\{\{|<%/.test(html)) return false;
  const slot = html.indexOf('$1'), tags = [];
  for (const { start, end } of authorAssetSpans(html)) {
    if (start <= slot && slot < end) return false;
    const tag = /^<(\/?(?:details|summary))(?=[\s>])/i.exec(html.slice(start, end));
    if (tag) tags.push({ name: tag[1].toLowerCase(), start, end });
  }
  if (tags.map(tag => tag.name).join(' ') !== 'details summary /summary /details' ||
      tags[2].end > slot || tags[3].start <= slot || tags[3].end !== html.length) return false;
  const attrs = parseDisplayAttributes(html.slice(8, tags[0].end - 1));
  return attrs !== null && !attrs.some(([name]) => name === 'open');
}

function literalBoundary(expression) {
  let text = '';
  for (let i = 0; i < expression.length; i++) {
    const token = expression[i];
    if (token === '\\') {
      const escaped = expression[++i];
      if (escaped === 'n' || escaped === 'r' || escaped === 't') {
        text += { n: '\n', r: '\r', t: '\t' }[escaped];
        continue;
      }
      if (!escaped || !'^$\\.*+?()[]{}|/'.includes(escaped)) return;
      text += escaped;
    } else if ('^$.*+?()[]{}|'.includes(token)) return;
    else text += token;
  }
  return text;
}

function disclosureOpener(regex) {
  // The only variable portion must be one unconditional all-text capture.
  const pair = /^(.*?)(?:\\s\*)?\((\[\\s\\S\]|\[\\S\\s\]|\.)\*\?\)(?:\\s\*)?(.+)$/u.exec(regex.source);
  if (!pair || (pair[2] === '.' && !regex.dotAll)) return;
  const open = literalBoundary(pair[1]), close = literalBoundary(pair[3]);
  if (open && close && (/^[<\p{Ps}]/u.test(open) || (open.endsWith('\n') && close.startsWith('\n')))) return open;
}

function blockDeletionTag(regex) {
  const pair = /^<([\p{L}_][\p{L}\p{N}_:-]*)>(.+)<\/\1>$/u.exec(regex.source.replaceAll('\\/', '/'));
  if (!pair) return;
  const body = pair[2].replace(/^\((?:\?:)?(.+)\)$/, '$1');
  if (['[\\s\\S]*', '[\\s\\S]*?', '[\\S\\s]*', '[\\S\\s]*?'].includes(body) ||
      regex.dotAll && (body === '.*' || body === '.*?')) return pair[1];
}

// Only unconditional paired blocks can be omitted before final rendering.
export function streamingBlockDeletions(rules, options) {
  const deletions = [];
  for (const phase of ['raw', 'display']) for (const [ruleIndex, rule] of rules.entries()) {
    const placement = ST_REGEX_PLACEMENT.AI_OUTPUT;
    if (!applicable(rule, phase, placement, options)) continue;
    const folded = rule.replaceString !== '';
    if (folded && !foldsOneCapture(rule.replaceString)) continue;
    let regex;
    try { regex = compile(rule, options.macros); }
    catch (cause) {
      // Preview discovery is not an execution phase. The normal phase still
      // owns strict validation, including the preflight for continuation.
      if (!cause.code?.startsWith('ST_REGEX_')) throw cause;
      options.onDiagnostic?.({ kind: 'regex', code: cause.code, phase, placement, ruleIndex, ruleId: rule.id });
      continue;
    }
    if (regex.sticky) continue;
    if (folded) {
      const opener = disclosureOpener(regex);
      if (opener) deletions.push({ opener, regex });
      continue;
    }
    const tag = blockDeletionTag(regex);
    if (tag) deletions.push({ tag, regex });
  }
  return deletions;
}

function expandReplacement(template, captures, offset, input, groups, trims, macros,
    { encode = value => value, literals, transfer, choices, origin } = {}) {
  let shift = 0;
  return template.replace(/\{\{([^{}]+)\}\}|\$(\$|&|`|'|\d{1,2}|<[^>]*>)|<(USER|CHAR|BOT)>/gi, (token, macro, part, legacy, at) => {
    if (literals?.has(at)) return token;
    const insert = value => {
      if (choices && !choices.accepts(at, at + token.length, value)) choices = undefined;
      return encode(value);
    };
    const field = (text, from, suffix = '') => {
      if (origin?.fields) {
        const start = at + shift;
        origin.fields.push({ start, end: start + text.length, from });
        shift += text.length + suffix.length - token.length;
      }
      return text + suffix;
    };
    const captured = (value, from, suffix) => {
      const text = insert(trims.reduce((result, trim) => result.replaceAll(trim, ''), String(value ?? '')));
      return field(text, text === value ? from : undefined, suffix);
    };
    if (transfer) {
      // A capture as long as the entire input can only start at zero. With a
      // single substitution, its template offset is also its output offset.
      const source = part === '&' || part === '0' ? captures[0] :
        part?.startsWith('<') ? groups?.[part.slice(1, -1)] : Number(part) > 0 ? captures[Number(part)] : undefined;
      transfer.offset = transfer.offset === undefined && source?.length === input.length ? at : null;
    }
    if (choices && macro !== undefined && !own(macros, macro)) {
      const choice = choices.select(at);
      if (choice !== undefined) return field(choice);
    }
    if (legacy !== undefined || macro !== undefined) return macrosIn(token, macros, value => {
      if (origin && /^(?:get|format)_message_variable::/i.test(macro)) origin.variable = true;
      return field(insert(value));
    });
    if (part === '$') { shift--; return '$'; }
    if (part === '&') return field(insert(captures[0]), offset);
    if (part === '`') return field(input.slice(0, offset), 0);
    if (part === "'") {
      const start = offset + captures[0].length;
      return field(input.slice(start), start);
    }
    if (part.startsWith('<')) {
      const key = part.slice(1, -1);
      return groups === undefined ? token : captured(groups[key], origin?.indices?.groups?.[key]?.[0]);
    }
    if (part === '0') return captured(captures[0], offset); // Existing ST whole-match extension.
    const number = Number(part);
    if (number > 0 && number < captures.length) return captured(captures[number], origin?.indices?.[number]?.[0]);
    const first = Number(part[0]);
    if (part.length === 2 && first > 0 && first < captures.length) return captured(captures[first], origin?.indices?.[first]?.[0], part[1]);
    return token;
  });
}

// Inspect only literal author markup, never tags supplied by a capture or by the model.
function decorationBody(template) {
  if (!/<(?:span|div)\s/i.test(template) || /\{\{|\$[<\x60']/.test(template)) return;
  const stack = [];
  let valid = true;
  const body = template.replace(/<[^<>]*>/g, tag => {
    const open = /^<(span|div)((?:\s+(?:class|style)=(?:"[^"$]*"|'[^'$]*'))+)\s*>$/i.exec(tag);
    const close = /^<\/(span|div)>$/i.exec(tag);
    if (open && /\sstyle=/i.test(open[2])) stack.push(open[1].toLowerCase());
    else if (!close || stack.pop() !== close[1].toLowerCase()) valid = false;
    return '';
  });
  if (valid && !stack.length && body !== template && !/[<>]/.test(body)) return body;
}

// Prove that removing the one verbatim input leaves exactly the static
// decoration on screen. Each trace row uses its own input coordinates.
export function onlyDisplayDecoration({ trace, sourceText, text }, cleaned, html) {
  if (!trace?.length || !sourceText || !html) return false;
  let start = 0;
  for (const { matches } of trace) {
    if (matches.length !== 1 || matches[0].inputOffset === undefined) return false;
    start += matches[0].inputOffset;
  }
  if (!text.startsWith(sourceText, start)) return false;
  const shell = text.slice(0, start) + text.slice(start + sourceText.length);
  // Markdown can normalize whitespace or create controls. Compare the text
  // before conversion and verify the structure the player actually sees.
  return shell === cleaned && decorationBody(html) !== undefined &&
    !authorAssetSpans(shell).some(tag => tag.start < start && tag.end > start);
}

// Keep source indentation out of a prose line-break rule. Script/style placeholders
// are created by renderStMessage only after verifying the original opening.
function openingIndentation(text, tags) {
  const positions = new Set();
  let index = 0;
  for (const panel of htmlAuthorPanelFences(text)) {
    if (!panel.document.includes('\uE000CARD_ASSET_') || !/^\s*(?:<!doctype\s+html\b[^>]*>\s*)?<html\b/i.test(panel.document)) continue;
    let previous;
    while (index < tags.length && tags[index].start < panel.end) {
      const tag = tags[index++];
      if (tag.start < panel.start) continue;
      if (previous && tag.start > previous.end) {
        const gap = text.slice(previous.end, tag.start);
        if (!gap.replace(/\uE000CARD_ASSET_\d+\uE001/g, '').trim()) {
          for (const hit of gap.matchAll(/[\r\n]/g)) positions.add(previous.end + hit.index);
        }
      }
      previous = tag;
    }
  }
  return positions;
}

// An isolated page will be lifted out of its wrapper. Do not lift content
// from a collapsed container. A rule ending on a void element (e.g. an
// illustration or a line break) cannot conceal a container or its children.
function visibleLayoutCss(css, inline) {
  try { safeDisplayCss(css); } catch { return false; }
  if (css.includes('\\')) return false;
  const hidden = /(?:display\s*:\s*none|visibility\s*:\s*(?:hidden|collapse)|content-visibility\s*:\s*hidden)\b/i;
  const source = css.replace(/\/\*[^]*?\*\//g, '');
  if (!hidden.test(source)) return true;
  if (inline) return false;
  const pieces = source.split(/[{}]/);
  return pieces.every((part, i) => !hidden.test(part) || i > 0 && pieces[i - 1].split(',').every(selector => {
    const subject = /(?:^|[\s>+~])([a-z]+)$/i.exec(selector.trim());
    return subject && voidTags.has(subject[1].toLowerCase());
  }));
}

// The only new markup that can preserve an opening's provenance is a
// balanced, static text decoration. A surrounding story may have several
// such runs; an individual edit must wrap just one run.
export function openingStyleText(markup, { prose = false } = {}) {
  const stack = [], runs = [];
  let cursor = 0, closed = false;
  for (const { start, end } of authorAssetSpans(markup)) {
    const text = markup.slice(cursor, start), tag = markup.slice(start, end);
    cursor = end;
    if (/[<>]/.test(text)) return;
    if (text.trim()) {
      if (!prose && (!stack.length || runs.length)) return;
      runs.push(text);
    }
    if (prose && /^<!--[^]*?-->$/.test(tag)) continue;
    const close = /^<\/(div|span|blockquote)\s*>$/i.exec(tag);
    if (close) {
      if (stack.pop() !== close[1].toLowerCase()) return;
      closed = true;
      continue;
    }
    const open = /^<(div|span|blockquote)\s+style\s*=\s*(?:"([^"<>]*)"|'([^'<>]*)')\s*>$/i.exec(tag);
    if (!open || !prose && (closed || runs.length)) return;
    const css = open[2] ?? open[3];
    if (/[&${}]|\/\*|url\s*\(/i.test(css) || !visibleLayoutCss(css, true)) return;
    stack.push(open[1].toLowerCase());
  }
  const tail = markup.slice(cursor);
  if (stack.length || /[<>]/.test(tail)) return;
  if (prose) return runs.join('') + tail;
  if (!tail.trim() && closed && runs.length === 1) return runs[0];
}

function openingDecoration(template) {
  if (/\{\{|<%/.test(template)) return;
  // The angle brackets of a named reference are not HTML. Inspect one
  // substitution slot, then verify its actual expansion at each match.
  const ref = /^[^$]*(\$(?:&|\d{1,2}|<[^>$]+>))[^$]*$/.exec(template)?.[1];
  if (!ref && template.includes('$')) return;
  const slot = openingStyleText(ref ? template.replace(ref, () => '$0') : template);
  if (slot && (!ref || slot.includes('$0'))) return { ref, slot };
}

function openingTextEdit(template, { ref, slot }, replacement, captures, groups, regex, input, offset, allowPunctuation) {
  const match = captures[0];
  if (!match.trim() || /[<>\uE000\uE001]/.test(match)) return false;
  if (!ref) return slot === match && template === replacement;
  const capture = ref[1] === '<' ? groups?.[ref.slice(2, -1)] : captures[ref === '$&' ? 0 : Number(ref.slice(1))];
  if (!capture || template.replace(ref, () => capture) !== replacement ||
      !panelCapturesLocal({ nested: true }, regex, input, offset, match)) return false;
  if (slot.replace('$0', () => capture) === match) return true;
  // Only the original text inside paired delimiters may shed punctuation.
  const inner = /^[\p{Ps}\p{Pi}]([^]*)[\p{Pe}\p{Pf}]$/u.exec(match.trim());
  return allowPunctuation && slot === '$0' && (capture === match.trim() || inner?.[1].trim() === capture.trim());
}

// An option without a value attribute submits its text. Locate it in this
// rule's input: previous decorations may have moved it or wrapped its text.
function implicitOptions(input, { pages, parseDisplayDocument }) {
  const ranges = [];
  for (const { displayed, scripted } of pages) {
    if (!scripted || !displayed || !/<option\b/i.test(displayed)) continue;
    const base = input.indexOf(displayed);
    if (base < 0 || input.lastIndexOf(displayed) !== base) continue;
    const pending = [parseDisplayDocument(displayed)];
    while (pending.length) {
      const node = pending.pop(), loc = node.sourceCodeLocation;
      if (node.tagName === 'option' && loc?.startTag && !node.attrs.some(attr => attr.name === 'value'))
        ranges.push({ start: base + loc.startTag.endOffset, end: base + (loc.endTag?.startOffset ?? loc.endOffset) });
      for (const child of node.childNodes ?? []) pending.push(child);
      if (node.content) pending.push(node.content);
    }
  }
  return ranges;
}

function changesOptionText(input, { start, end }, offset, match, replacement) {
  // Only called for an already verified style wrapper. Whitespace outside
  // its one non-empty run is also text, and markup can split an HTML entity.
  if (replacement.replace(/<[^>]+>/g, '') !== match) return true;
  const source = input.slice(start, end);
  return source.includes('&') && decodeHTML(source) !==
    decodeHTML(input.slice(start, offset)) + decodeHTML(match) + decodeHTML(input.slice(offset + match.length, end));
}

// Follow actual matches without re-running the rule. The protected script
// markers distinguish even two otherwise identical opening documents.
function projectOpeningText(pages, before, after, ordered, edits) {
  for (const page of pages) {
    const text = page.displayed;
    if (!text || after.includes(text)) continue;
    page.displayed = undefined;
    const start = before.indexOf(text), end = start + text.length;
    if (start < 0 || before.lastIndexOf(text) !== start) continue;
    let cursor = start, next = '';
    for (const hit of ordered) {
      if (hit.end <= start || hit.start >= end) continue;
      if (hit.start < cursor || hit.end > end || !edits.has(hit)) { cursor = -1; break; }
      next += before.slice(cursor, hit.start) + hit.replacement;
      cursor = hit.end;
    }
    if (cursor >= 0) {
      next += before.slice(cursor, end);
      if (after.includes(next)) page.displayed = next;
    }
  }
}

// Entire post decorators may put the prose in one capture and the page in
// another. Keep issued offsets only when references partition the input in
// order and the actual replacement contains each slice verbatim exactly once.
function documentPasses(template, regex, input, replacement) {
  const references = /\$(?:&|\d{1,2}|<[^<>]+>)/g;
  const marker = '\uE002';
  if (template.includes(marker) || !template.includes('$') || !template.includes('<')) return;
  const shell = template.replace(references, marker);
  const stack = [];
  let at = 0;
  for (const { start, end } of authorAssetSpans(shell)) {
    if (/[^\s\uE002]/.test(shell.slice(at, start))) return;
    const tag = shell.slice(start, end);
    if (tag.includes(marker)) return;
    at = end;
    if (tag.startsWith('<!--') && tag.endsWith('-->')) continue;
    const close = /^<\/(div|span)\s*>$/i.exec(tag);
    if (close) {
      if (stack.pop() !== close[1].toLowerCase()) return;
      continue;
    }
    const style = /^<style>([^]*)<\/style>$/i.exec(tag);
    const open = /^<(div|span)(?:\s+(?:class|style)=(?:"[^"<>]*"|'[^'<>]*'))*\s*>$/i.exec(tag);
    if (!open && !style) return;
    if (!visibleLayoutCss(style ? style[1] : tag.slice(1, -1), !!open)) return;
    if (open) stack.push(open[1].toLowerCase());
  }
  if (stack.length || /[^\s\uE002]/.test(shell.slice(at))) return;
  const probe = new RegExp(regex.source, regex.flags.replace(/[gyd]/g, '') + 'dy');
  const found = probe.exec(input);
  if (found?.[0] !== input) return;
  const ranges = [];
  let cursor = 0, shift = 0, last = 0;
  for (const match of template.matchAll(references)) {
    const part = match[0].slice(1);
    const range = part.startsWith('<') ? found.indices.groups?.[part.slice(1, -1)]
      : found.indices[part === '&' ? 0 : Number(part)];
    if (!range || range[0] !== cursor) return;
    if (!replacement.startsWith(template.slice(last, match.index), last + shift)) return;
    last = match.index + match[0].length;
    const [start, end] = range;
    const position = match.index + shift;
    if (!replacement.startsWith(input.slice(start, end), position)) return;
    ranges.push({ start, end, shift: position - start });
    shift += end - start - match[0].length;
    cursor = end;
  }
  if (cursor === input.length && replacement.slice(last + shift) === template.slice(last)) return ranges;
}

function visibleDocuments(text) {
  const excluded = panelSourceGuard(text);
  return new Map(htmlAuthorPanelFences(text).filter(doc => !excluded(doc.start, doc.end)).map(doc => [doc.start, doc]));
}

/** Exact ST phase. Unmatched spans are never trimmed, sanitized or reconstructed. */
export function runStRegexPhase(text, rules, { phase, isUser = false, placement = isUser ? ST_REGEX_PLACEMENT.USER_INPUT : ST_REGEX_PLACEMENT.AI_OUTPUT, macros = {}, ...options } = {}) {
  if (typeof text !== 'string' || !Array.isArray(rules)) throw error('ST_REGEX_INPUT', '正则需要正文和规则数组');
  if (!['raw', 'display', 'prompt'].includes(phase)) throw error('ST_REGEX_PHASE', '须明确正则执行阶段');
  let value = text;
  let authorPanelSources = options.authorPanelSources ?? [];
  const trace = [];
  const literalPages = new Map(), wrapped = new Set();
  for (const [index, rule] of rules.entries()) {
    if (!value || !applicable(rule, phase, placement, options)) continue;
    const id = rule.id ?? `regex-${index}`;
    const matches = [], before = value, transfers = new Map();
    const openingEdits = options.openingProof && new Set();
    let optionRanges;
    let group, excluded, singleSlot, literals, template, capturedDiv, indentation, partition, originalPages, prepareChoices;
    try {
      const regex = compile(rule, macros);
      if (typeof rule.replaceString !== 'string') throw error('ST_REGEX_REPLACEMENT', '替换表达式必须为文本', { ruleId: id });
      const trims = (rule.trimStrings ?? []).map(item => macrosIn(item, macros));
      template = rule.replaceString.replace(/\{\{match\}\}/gi, '$0');
      const openingSlot = openingEdits && !trims.length && !Number(rule.substituteRegex) &&
        options.openingProof.rules.includes(rule) && openingDecoration(template);
      const body = options.promptHistory && phase === 'raw' && placement === ST_REGEX_PLACEMENT.AI_OUTPUT
        ? decorationBody(template) : undefined;
      // Global replace may collect all hits before invoking any callback.
      // Only a later capture copying an existing tag needs actual group offsets.
      const priorTags = options.ruleTemplates?.hasRanges;
      const substitutions = options.ruleTemplates && (priorTags || template.includes('<%') ||
        /\{\{(?:get|format)_message_variable::/i.test(template)) ? new Map() : undefined;
      const groupsAt = priorTags && /\$(?:\d|<)/.test(template) ? [] : undefined;
      const onIndices = groupsAt && (indices => groupsAt.push(indices));
      let hitIndex = 0;
      const replace = options.protectAuthorAssets ? (pattern, callback) => {
        const spans = authorAssetSpans(before);
        if (options.authoredOpening && (phase === 'display' || options.displayRaw) && /^\s*<br\s*\/?>\s*$/i.test(template))
          indentation = openingIndentation(before, spans);
        // A later dialogue highlighter must not decorate the hidden record.
        // Whole-panel replacement still follows the normal provenance checks.
        for (const source of authorPanelSources) if (source.dataLength !== undefined)
          spans.push({ start: source.start, end: source.start + source.dataLength });
        // A display rule may consume an entire update, but cannot peel off its tags.
        if (options.protectTemplateUpdates && (phase === 'display' || options.displayRaw) && /<ui_template_updates\b/i.test(before)) {
          let scan = before;
          const tail = options.settledTail;
          if (tail?.source === before) {
            spans.push(tail);
            // Only the author's own complete section deletion can disambiguate
            // mentions in the original prefix. Keep examples at their offsets.
            if (template === '' && !regex.sticky && !Number(rule.substituteRegex) && tail.rules?.includes(rule)) {
              const tag = blockDeletionTag(regex);
              if (tag && tag.toLowerCase() !== 'ui_template_updates')
                scan = before.slice(0, tail.start).replace(/(<\/?)ui_template_updates\b/gi, '$1xx_template_updates');
            }
          }
          for (const span of protectedSpans(scan, { protectExamples: true })) {
            const block = before.slice(span.start, span.end);
            if (/^<ui_template_updates\b/i.test(block) && block.toLowerCase().endsWith('</ui_template_updates>') ||
              /^(?:`|<(?:pre|code)\b)/i.test(block) && /<ui_template_updates\b/i.test(block)) spans.push(span);
          }
        }
        return replaceWithProtectedBoundaries(before, pattern, callback, spans, onIndices);
      } : (pattern, callback) => onIndices ? replaceWithProtectedBoundaries(before, pattern, callback, [], onIndices)
        : before.replace(pattern, callback);
      value = replace(regex, (...args) => {
        const indices = groupsAt?.[hitIndex++];
        const groups = typeof args.at(-1) === 'object' ? args.pop() : undefined;
        const input = args.pop(), offset = args.pop();
        const match = args[0];
        if (indentation?.has(offset) && /^(?:\r\n?|\n)$/.test(match)) return match;
        if (body !== undefined && expandReplacement(body, args, offset, input, groups, trims, macros) === match) return match;
        if (options.finalDisplay && phase === 'display' && placement === ST_REGEX_PLACEMENT.AI_OUTPUT &&
            offset === 0 && match === input && template.includes('（流式输出中）') && template.startsWith('<details')) {
          const repaired = finishedDisclosure(input, rules, index, {
            applicable: candidate => applicable(candidate, 'display', placement, options),
            compile: candidate => compile(candidate, macros), template: candidate => candidate.replaceString,
          });
          if (repaired) {
            const { boundary, complete, closed } = repaired;
            const replacement = expandReplacement(rules[index - 1].replaceString, complete, 0, closed, complete.groups, [], macros);
            matches.push({ start: 0, end: boundary, inputLength: boundary, replacementLength: replacement.length,
              replacement, completedBy: rules[index - 1].id });
            return replacement + input.slice(boundary);
          }
        }
        // A visual raw rule may own the launcher too. Never group prompt or stored text.
        if (group === undefined) {
          const candidate = (phase === 'display' || options.projectVisualRaw) && options.inlineCardRules?.includes(rule) &&
            !template.includes('<%') && inlinePanelGroup(template);
          // inlinePanelGroup already checked the static style and frame declaration.
          capturedDiv = candidate && placement === ST_REGEX_PLACEMENT.AI_OUTPUT && candidate.frames.length === 1 &&
            /^\s*<div\b[^<>]*>\s*\$[1-9]\d?\s*<\/div>\s*$/i.test(template.slice(0, candidate.frames[0].start)) &&
            !template.slice(candidate.frames[0].end).trim();
          group = candidate && (phase === 'display' || /<textarea\b/i.test(template) || capturedDiv) ? candidate : false;
        }
        singleSlot ??= !group && phase === 'display' && options.collectPanelRecords && options.inlineCardRules?.includes(rule) &&
          !/<%|\$[`']/.test(template) && isHiddenPanelSlot(template);
        let replacement, slots = [];
        const transfer = options.trackHistoryInput && !group && !singleSlot && !trims.length &&
          offset === 0 && match.length === input.length ? {} : undefined;
        if (group || singleSlot) {
          excluded ??= panelSourceGuard(before);
          if (excluded(offset, offset + match.length) || !panelCapturesLocal(group, regex, input, offset, match)) return match;
        }
        const origin = substitutions && { indices, fields: group || singleSlot ? undefined : [] };
        if (group) {
          const rendered = renderPanelShell(group, shell => expandReplacement(shell, args, offset, input, groups, trims, macros,
            { encode: escapeDisplayHtml, origin }), options.collectPanelRecords);
          const { safe } = rendered, restored = group.restore(safe.html);
          if (!restored) return match;
          slots = rendered.slots;
          replacement = (safe.css ? `<style>${safe.css}</style>` : '') + restored;
        } else {
          if (literals === undefined && (phase === 'display' || options.displayRaw)) {
            literals = scriptDollarOffsets(template);
            // A workshop replacement escaped its own dollar signs for String.replace.
            // Decode those pairs once in the declared template, never in a capture.
            if (literals?.size && options.workshopRules?.has(rule)) {
              for (const at of literals) if (template[at + 1] === '$') literals.delete(at);
            }
          }
          if (prepareChoices === undefined) {
            const eligible = phase === 'display' && !singleSlot && !options.workshopRules?.has(rule) &&
              options.displayChoices && /\{\{random::/i.test(template) && !/<%|\$[\x60']/.test(template);
            prepareChoices = eligible ? options.displayChoices(rule, template, input) ?? null : null;
          }
          replacement = expandReplacement(template, args, offset, input, groups, trims, macros,
            { encode: singleSlot ? escapeDisplayHtml : undefined, literals, transfer, choices: prepareChoices?.(offset, match), origin });
          if (singleSlot) slots = hiddenSlots(replacement);
        }
        const openingEdit = openingSlot && openingTextEdit(template, openingSlot, replacement, args, groups, regex, input, offset, phase === 'display');
        if (openingEdit) {
          optionRanges ??= implicitOptions(input, options.openingProof);
          const option = optionRanges.find(row => offset >= row.start && offset + match.length <= row.end);
          if (option && changesOptionText(input, option, offset, match, replacement)) return match;
        }
        // Keep the offsets of template openers actually written by the rule. A capture,
        // macro or literal message containing the same bytes is still reader text.
        let templateStarts;
        if (options.trackEjs && !group && !singleSlot && template.includes('<%') && replacement.includes('<%')) {
          const masked = expandReplacement(template.replaceAll('<%', '  '), args, offset, input, groups, trims, macros, { literals });
          templateStarts = [...replacement.matchAll(/<%/g)].map(hit => hit.index).filter(i => !masked.startsWith('<%', i));
        }
        matches.push({ start: offset, end: offset + match.length, inputLength: match.length, replacementLength: replacement.length,
          ...(transfer?.offset != null ? { inputOffset: transfer.offset } : {}),
          ...(templateStarts?.length ? { templateStarts } : {}),
          ...(options.trackAuthorPanels && /^\s*<(?:UpdateVariable|VariableUpdate|Update|JSONPatch)\b/i.test(match)
            ? { updateReceipt: true } : {}),
          ...(slots.length ? { slots } : {}),
          ...(options.includeReplacements || options.trackAuthorPanels ? { replacement } : {}) });
        if (origin?.variable || origin?.fields && replacement.includes('<%')) substitutions.set(matches.at(-1), origin);
        if (openingEdit) openingEdits.add(matches.at(-1));
        if (!group && !singleSlot && authorPanelSources.some(source => source.groupHtml &&
          source.start >= offset && source.end <= offset + match.length)) {
          transfers.set(matches.at(-1), panelTransfer(template, regex, input, offset, match, replacement));
        }
        if (phase === 'display' && options.collectPanelRecords && !group && !singleSlot && !trims.length &&
            offset === 0 && match.length === input.length && options.inlineCardRules?.includes(rule) &&
            authorPanelSources.some(source => literalPages.has(source.hit))) {
          partition = documentPasses(template, regex, input, replacement);
        }
        return replacement;
      });
      options.ruleTemplates?.replace(matches, substitutions);
    } catch (cause) {
      if (!cause.code?.startsWith('ST_REGEX_')) throw cause;
      cause.ruleId = id;
      if (!options.onRuleError) throw cause;
      options.onRuleError({ kind: 'regex', code: cause.code, ruleId: id, ruleIndex: index, phase, placement,
        cause: cause.cause?.name });
      continue;
    }
    // Carry the per-render proof across prefix edits, not across a replacement
    // of the update itself. The new prefix cannot vouch for another deletion.
    const tail = options.settledTail;
    if (matches.length && tail?.source === before) {
      if (matches.some(match => match.end > tail.start)) tail.source = undefined;
      else {
        const shift = value.length - before.length;
        tail.source = value;
        tail.start += shift;
        tail.end += shift;
        tail.rules = undefined;
      }
    }
    if (options.trackAuthorPanels && matches.length) {
      const ordered = [...matches].sort((a, b) => a.start - b.start);
      if (openingEdits) projectOpeningText(options.openingProof.pages, before, value, ordered, openingEdits);
      authorPanelSources = authorPanelSources.flatMap(source => {
        // A following receipt rule often consumes whitespace on both sides
        // of its tag. Only shrink the surviving edge, never an owned byte of
        // markup. Group and slot ownership still requires exact equality.
        if (!source.groupHtml && !source.slotHtml) {
          for (const match of ordered) {
            if (match.start >= source.end || match.end <= source.start) continue;
            if (match.start > source.start && match.end > source.end && !before.slice(match.start, source.end).trim())
              source = { ...source, end: match.start };
            if (match.start < source.start && match.end < source.end && !before.slice(source.start, match.end).trim())
              source = { ...source, start: match.end };
          }
        }
        const shift = ordered.filter(match => match.end <= source.start)
          .reduce((sum, match) => sum + match.replacementLength - match.inputLength, 0);
        const covering = ordered.find(match => match.start <= source.start && match.end >= source.end);
        if (covering) {
          let pass = transfers.get(covering)?.pass;
          if (!pass && partition && literalPages.has(source.hit) && ordered.length === 1) {
            // A page supplied by a capture is not a literal declaration.
            originalPages ??= visibleDocuments(before);
            const page = originalPages.get(source.start);
            if (page?.end !== source.end) return [];
            pass = partition.find(part => part.start <= source.start && part.end >= source.end);
            if (pass) wrapped.add(source.hit);
          }
          if (!pass || source.start < pass.start || source.end > pass.end) return [];
          return [{ ...source, start: source.start + shift + pass.shift, end: source.end + shift + pass.shift }];
        }
        if (ordered.some(match => match.start < source.start && match.end > source.start ||
          match.start < source.end && match.end > source.end)) return [];
        const inside = ordered.filter(match => match.start >= source.start && match.start < source.end &&
          match.end <= source.end && match.end > source.start)
          .reduce((sum, match) => sum + match.replacementLength - match.inputLength, 0);
        return [{ ...source, start: source.start + shift, end: source.end + shift + inside }];
      });
      if (singleSlot || htmlAuthorPanelFences(template).length || isExecutableAuthorFragment(template)) {
        let shift = 0;
        for (const match of ordered) {
          if (group || singleSlot) {
            authorPanelSources.push({ start: match.start + shift, end: match.start + shift + match.replacementLength,
              sourceEntryId: id, ...(match.slots ? { slots: match.slots } : {}),
              ...(capturedDiv ? { dataLength: match.replacement.search(/<iframe\b/i) } : {}),
              ...(group ? { groupHtml: match.replacement } : { slotHtml: match.replacement }) });
            shift += match.replacementLength - match.inputLength;
            continue;
          }
          const transfer = transfers.get(match);
          const documents = transfer?.documents ?? htmlAuthorPanelFences(match.replacement);
          const hit = `${phase}:${index}:${match.start}`;
          if (phase === 'display' && options.collectPanelRecords && documents.length === 1 &&
              /^(?:<!doctype\s+html\s*>\s*)?<html(?:\s|>)/i.test(rule.replaceString) &&
              documents[0].html === rule.replaceString && match.replacement === rule.replaceString &&
              options.inlineCardRules?.includes(rule) && options.inlineCardRules.filter(item => item.id === id).length === 1) {
            literalPages.set(hit, rule.replaceString);
          }
          if (documents.length) authorPanelSources.push(...documents.map(panel => ({ start: match.start + shift + panel.start,
            end: match.start + shift + panel.end, sourceEntryId: id, hit })));
          else if (!transfer) authorPanelSources.push({ start: match.start + shift, end: match.start + shift + match.replacementLength, sourceEntryId: id });
          shift += match.replacementLength - match.inputLength;
        }
      }
    }
    if (matches.length) trace.push({ ruleId: id, ruleIndex: index, phase, placement, matches });
  }
  if (wrapped.size) {
    const pages = visibleDocuments(value);
    authorPanelSources = authorPanelSources.filter(source => {
      if (!wrapped.has(source.hit)) return true;
      const page = pages.get(source.start);
      return page?.end === source.end && page.html === literalPages.get(source.hit);
    });
  }
  return { text: value, matched: trace.length > 0, appliedRuleIds: trace.map(row => row.ruleId), trace,
    ...(options.trackAuthorPanels ? { authorPanelSources } : {}) };
}

const voidTags = new Set('area base br col embed hr img input link meta param source track wbr'.split(' '));
const htmlBlocks = new Set('html head body title style script noscript template section article main aside header footer div span p strong b em i u s small mark h1 h2 h3 h4 h5 h6 ul ol li dl dt dd table thead tbody tfoot tr th td caption colgroup blockquote pre code a details summary nav button label textarea select optgroup option fieldset legend output progress meter form figure figcaption time abbr sup sub kbd samp var svg g circle ellipse path polygon polyline rect line text tspan defs lineargradient radialgradient stop clippath mask pattern use desc iframe object math xmp plaintext foreignobject animate animatetransform set'.split(' '));
const streamingBlockTags = new Set([...htmlBlocks, ...'updatevariable status ui think thinking analysis cot ui_template_updates initvar'.split(' ')]);

// A decoration can add a closing '>' to a cut-off callback and expose its
// remainder as prose. Inspect the original tag, before any regex replacement.
export function beforeIncompleteEventTag(text) {
  if (!/\son[a-z]+\s*=/i.test(text)) return text;
  const tag = /<([a-z][\w:-]*)(?=\s)/gi;
  const attr = /\s+([^\s"'<>/=]+)(?:\s*=\s*(?:"[^"]*(?:"|$)|'[^']*(?:'|$)|[^\s'"<>]+))?/y;
  const end = text.trimEnd().length;
  for (let start; (start = tag.exec(text)); ) {
    const name = start[1].toLowerCase();
    if (!htmlBlocks.has(name) && !voidTags.has(name)) continue;
    let event = false;
    attr.lastIndex = tag.lastIndex;
    for (let field; (field = attr.exec(text)); ) {
      tag.lastIndex = attr.lastIndex;
      if (/^on[a-z]+$/i.test(field[1]) && field[0].includes('=')) event = true;
    }
    if (!event || tag.lastIndex < end) continue;
    const example = protectedSpans(text, { protectExamples: true, lineFences: true }).some(span =>
      span.start < start.index && start.index < span.end && !/^<(?:!doctype|html)\b/i.test(text.slice(span.start, span.end)));
    if (!example) return text.slice(0, start.index);
  }
  return text;
}

/** Hold incomplete tokens and recognized blocks, not arbitrary unclosed prose tags. */
export function splitStStreamingText(text, rules = []) {
  const blockTags = new Set(streamingBlockTags);
  for (const rule of rules) {
    if (!rule || rule.disabled || rule.enabled === false) continue;
    // A literal closing tag in an author rule declares a block that needs closure.
    const pattern = String(rule.findRegex ?? rule.regex ?? '').replaceAll('\\/', '/');
    for (const [, name] of pattern.matchAll(/<\/([A-Za-z][\w:-]*)/g)) blockTags.add(name.toLowerCase());
  }
  const stack = []; let cut = text.length, i = 0;
  while (i < text.length) {
    const start = text.indexOf('<', i);
    if (start < 0) break;
    if (text.startsWith('<<<', start)) {
      const end = text.indexOf('>>>', start + 3);
      if (end < 0) { cut = Math.min(cut, start); break; }
      const marker = text.slice(start + 3, end);
      if (/^[A-Za-z][\w]*$/.test(marker)) {
        const closing = marker.startsWith('END_'), name = closing ? marker.slice(4) : marker;
        if (closing) {
          const at = stack.findLastIndex(row => row.kind === 'marker' && row.name === name);
          if (at >= 0) stack.splice(at);
        } else stack.push({ kind: 'marker', name, start });
      }
      i = end + 3; continue;
    }
    if (text.startsWith('<!--', start)) {
      const end = text.indexOf('-->', start + 4);
      if (end < 0) { cut = Math.min(cut, start); break; }
      i = end + 3; continue;
    }
    let quote = null, end = -1;
    for (let at = start + 1; at < text.length; at++) {
      const c = text[at];
      if (quote) { if (c === quote) quote = null; }
      else if (c === '"' || c === "'") quote = c;
      else if (c === '>') { end = at; break; }
      else if (c === '<') break;
    }
    if (end < 0) {
      const tail = text.slice(start);
      if (tail === '<' || /^<\/?[A-Za-z][^<>]*$/.test(tail) || ['<!', '<!-', '<!--', '</', '<<'].includes(tail))
        cut = Math.min(cut, start);
      i = start + 1; continue;
    }
    const token = text.slice(start, end + 1), parsed = /^<(\/?)([A-Za-z][\w:-]*)(?:\s[^<>]*)?\/?\s*>$/.exec(token);
    if (parsed) {
      const name = parsed[2].toLowerCase();
      if (parsed[1]) {
        const at = stack.findLastIndex(row => row.kind === 'tag' && row.name === name);
        if (at >= 0) stack.splice(at);
      } else if (blockTags.has(name) && !voidTags.has(name) && !/\/\s*>$/.test(token)) stack.push({ kind: 'tag', name, start });
    }
    i = end + 1;
  }
  if (stack.length) cut = Math.min(cut, stack[0].start);
  if (/[\ud800-\udbff]$/.test(text)) cut = Math.min(cut, text.length - 1);
  return { text: text.slice(0, cut), deferred: text.slice(cut) };
}

const isDisplayOnlyVisualRawRule = rule =>
  !rule?.markdownOnly && !rule?.promptOnly && typeof rule?.replaceString === 'string' &&
  rule.replaceString.length >= 2048 && /(?:<!doctype\s+html|<html\b|<style\b|<script\b|data:image\/)/i.test(rule.replaceString);

/** Raw-stage rules run once, then only the requested projection stage runs. */
export function applyStRegex(text, rules, { channel, streaming = false, sourceProcessed = false, ...options } = {}) {
  if (!['display', 'prompt'].includes(channel)) throw error('ST_REGEX_CHANNEL', '须明确正则运行通道');
  if (typeof text !== 'string' || !Array.isArray(rules)) throw error('ST_REGEX_INPUT', '正则需要正文和规则数组');
  const placement = options.placement ?? (options.isUser ? ST_REGEX_PLACEMENT.USER_INPUT : ST_REGEX_PLACEMENT.AI_OUTPUT);
  const rawRules = channel === 'prompt' ? rules.filter(rule => !isDisplayOnlyVisualRawRule(rule)) : rules;
  const streamRules = streaming ? rules.filter(rule =>
    (!sourceProcessed && applicable(rule, 'raw', placement, options)) || applicable(rule, channel, placement, options)) : [];
  const held = streaming ? splitStStreamingText(text, streamRules) : { text, deferred: '' };
  const raw = sourceProcessed ? { text: held.text, trace: [] } : runStRegexPhase(held.text, rawRules, { ...options, phase: 'raw',
    promptHistory: channel === 'prompt',
    displayRaw: channel === 'display',
    projectVisualRaw: channel === 'display' && options.trackAuthorPanels === true });
  const projection = runStRegexPhase(raw.text, rules, { ...options, finalDisplay: channel === 'display' && !streaming,
    authorPanelSources: raw.authorPanelSources ?? options.authorPanelSources, phase: channel });
  const trace = [...raw.trace, ...projection.trace];
  return { text: projection.text, sourceText: text, deferred: held.deferred, matched: trace.length > 0,
    appliedRuleIds: [...new Set(trace.map(row => row.ruleId))], trace, channel, requiresIsolation: channel === 'display',
    ...(options.trackAuthorPanels ? { authorPanelSources: projection.authorPanelSources } : {}) };
}

export function applyStDisplayRegex(text, rules, options = {}) {
  return applyStRegex(text, rules, { ...options, channel: 'display' });
}
export function applyStPromptRegex(text, rules, options = {}) {
  return applyStRegex(text, rules, { ...options, channel: 'prompt' });
}

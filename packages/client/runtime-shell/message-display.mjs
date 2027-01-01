// Display-only: never mutate the saved message or reuse prompt-hiding rules.
import { renderPlayDisplay, sanitizeDisplayHtml } from '../../compatibility/play-display-regex.mjs';
import { projectCardTemplateOutput } from '../../compatibility/card-output-display.mjs';
import { protectedSpans } from '../../compatibility/workshop-semantics.mjs';
import { htmlAuthorPanelFences } from '../../compatibility/html-author-panels.mjs';
import { displayHostMacros, expandHostMacros } from '../../compatibility/st-compat/display-host-macros.mjs';
import { runStRegexPhase } from '../../compatibility/st-compat/regex/index.mjs';
const internalNames = ['status', 'updatevariable', 'ui', 'think'];

/** 宿主异步显示只执行存活的作者替换，已保存正文及其中的字面 EJS 不再求值。
 * 沙箱由调用方提供，浏览器模块不引入 Node 依赖。 */
export async function projectMessageDisplayAsync(input, options = {}) {
  const { renderEjs, rules = [], isUser = false, depth, activeSurfaceIds = [], cardTitle,
    data = {}, userName, persona, lastMessageId, now, random, templateProtocol } = options;
  if (!renderEjs || isUser) return projectMessageDisplay(input, options);
  const source = typeof input === 'string' ? input : '';
  const blockDisplay = projectCardTemplateOutput(source, templateProtocol, { streaming: false });
  const macros = displayHostMacros({ rules, text: blockDisplay.text, char: cardTitle, user: userName,
    persona, data, lastMessageId, now, random });
  const originalSource = expandHostMacros(blockDisplay.text, macros);
  let text = originalSource, slots = [];
  const panelProducts = [], diagnostics = [];
  for (const [index, rule] of rules.entries()) {
    if (!rule || rule.disabled || rule.enabled === false || rule.promptOnly ||
      ['prompt', 'prompt_only', 'system', 'input', 'user', 'user_input'].includes(rule.scope ?? rule.target) ||
      rule.placement && !rule.placement.includes(2) || rule.cleanRoomUi?.renderMode === 'passive-static-fallback' ||
      /^import-ui-\d+$/.test(rule.id ?? '') && activeSurfaceIds.includes(rule.id)) continue;
    const id = rule.id ?? `display-${index}`;
    if ((rule.minDepth != null || rule.maxDepth != null) && depth === undefined) {
      diagnostics.push({ id, code: 'DISPLAY_DEPTH_REQUIRED' }); continue;
    }
    if (rule.substituteRegex) { diagnostics.push({ id, code: 'DISPLAY_REGEX_MACRO_UNSUPPORTED' }); continue; }
    const replacement = rule.replaceString ?? rule.replace_string ?? rule.replacement ?? rule.replace ?? '';
    const normalized = { ...rule, id, markdownOnly: true, promptOnly: false,
      placement: [2], findRegex: rule.findRegex ?? rule.find_regex ?? rule.pattern ?? rule.regex,
      replaceString: expandHostMacros(String(replacement), macros) };
    if (/\{\{(?!match\}\})[^}]+\}\}/.test(normalized.replaceString)) {
      diagnostics.push({ id, code: 'DISPLAY_REPLACEMENT_MACRO_UNSUPPORTED' }); continue;
    }
    // 捕获、trim 与原生替换仍由已有 ST 正则引擎处理。
    const expression = normalized.findRegex ?? '', delimiter = expression.startsWith('/') ? expression.lastIndexOf('/') : -1;
    const flags = delimiter > 0 ? expression.slice(delimiter + 1) || normalized.flags || '' : normalized.flags || '';
    const patternSource = delimiter > 0 ? expression.slice(1, delimiter) : expression;
    const scannerRule = { ...normalized, findRegex: `/${patternSource}/${flags.includes('g') ? flags : flags + 'g'}` };
    let result;
    try { result = runStRegexPhase(text, [scannerRule], { phase: 'display', depth, macros, includeReplacements: true }); }
    catch (error) { diagnostics.push({ id, code: 'DISPLAY_REGEX_INVALID', message: error.message }); continue; }
    let matches = result.trace[0]?.matches ?? [];
    // 用等长标记区分作者模板与捕获正文中的 EJS，求值时保留捕获的字面标签。
    const captureTrace = normalized.replaceString.includes('<%')
      ? runStRegexPhase(text, [{ ...scannerRule, replaceString: normalized.replaceString.replaceAll('<%', '\uE002\uE003') }],
        { phase: 'display', depth, macros, includeReplacements: true }).trace[0]?.matches ?? [] : matches;
    const pattern = normalized.findRegex ?? '';
    const protectedRanges = /[<>]/.test(pattern) || pattern.includes('```') ? [] : protectedSpans(text)
      .filter(span => text[span.start] === '<' || /^```\s*html\b/i.test(text.slice(span.start, span.end)));
    matches = matches.filter(match => !protectedRanges.some(span =>
      match.start > span.start && match.start < span.end || match.end > span.start && match.end < span.end));
    if (!flags.includes('g')) matches = matches.slice(0, 1);
    // 外层包装若保留了整段匹配正文，原替换实例仍属于其原位置。
    const inherited = [];
    let inheritedShift = 0;
    for (const match of matches) {
      const matchedText = text.slice(match.start, match.end);
      if (matchedText) for (const previous of slots.filter(slot => slot.start >= match.start && slot.end <= match.end)) {
        let offset = match.replacement.indexOf(matchedText);
        while (offset !== -1) {
          inherited.push({ ...previous, start: match.start + inheritedShift + offset + previous.start - match.start,
            end: match.start + inheritedShift + offset + previous.end - match.start });
          offset = match.replacement.indexOf(matchedText, offset + matchedText.length);
        }
      }
      inheritedShift += match.replacementLength - match.inputLength;
    }
    // 沿后续规则移动替换区间，与 ST displayMessageAsync 一样按实例位置回填。
    slots = slots.filter(slot => !matches.some(match => match.start < slot.end && match.end > slot.start &&
      !(match.start >= slot.start && match.end <= slot.end && (match.start > slot.start || match.end < slot.end))));
    for (const slot of slots) {
      const shift = matches.filter(match => match.end <= slot.start)
        .reduce((sum, match) => sum + match.replacementLength - match.inputLength, 0);
      const inside = matches.filter(match => match.start >= slot.start && match.start < slot.end && match.end <= slot.end)
        .reduce((sum, match) => sum + match.replacementLength - match.inputLength, 0);
      slot.start += shift; slot.end += shift + inside;
    }
    slots.push(...inherited);
    let shift = 0;
    for (const match of matches) {
      const start = match.start + shift, end = start + match.replacementLength;
      if (normalized.replaceString.includes('<%') && match.replacement.includes('<%') && !slots.some(slot => slot.start <= start && slot.end >= end))
        slots.push({ start, end, ruleId: normalized.id, kind: 'template' });
      const captured = captureTrace.find(row => row.start === match.start)?.replacement ?? '';
      for (const literal of captured.matchAll(/<%/g)) {
        const position = start + literal.index;
        if (!inherited.some(slot => slot.kind === 'template' && position >= slot.start && position < slot.end))
          slots.push({ start: position, end: position + 2, kind: 'literal' });
      }
      for (const panel of htmlAuthorPanelFences(match.replacement)) panelProducts.push({ html: panel.html, ruleId: normalized.id });
      shift += match.replacementLength - match.inputLength;
    }
    for (const match of [...matches].reverse()) text = text.slice(0, match.start) + match.replacement + text.slice(match.end);
  }
  const templateSlots = slots.filter(row => row.kind === 'template');
  const outerSlots = templateSlots.filter((slot, index) => !templateSlots.some((other, otherIndex) => other !== slot &&
    other.start <= slot.start && other.end >= slot.end &&
    (other.start < slot.start || other.end > slot.end || otherIndex > index)));
  for (const slot of outerSlots.sort((a, b) => b.start - a.start)) {
    let original = text.slice(slot.start, slot.end);
    for (const literal of slots.filter(row => row.kind === 'literal' && row.start >= slot.start && row.end <= slot.end)
      .sort((a, b) => b.start - a.start)) {
      const offset = literal.start - slot.start;
      original = original.slice(0, offset) + '<%%' + original.slice(offset + 2);
    }
    const rendered = await renderEjs(original, slot.ruleId);
    for (const panel of htmlAuthorPanelFences(rendered)) panelProducts.push({ html: panel.html, ruleId: slot.ruleId });
    text = text.slice(0, slot.start) + rendered + text.slice(slot.end);
  }
  // 同步阅读器只接纳规则新产出的文档；消息标记保留原规则的面板身份。
  const renderedText = text, panelEdits = [];
  const panelRules = htmlAuthorPanelFences(text).flatMap((panel, index) => {
    const owner = panelProducts.findLast(row => row.html === panel.html);
    if (!owner) return [];
    const marker = `\uE000AT_DISPLAY_PANEL_${options.panelKey ?? 'message'}_${index}\uE001`;
    panelEdits.push({ ...panel, marker });
    return [{ id: owner.ruleId, findRegex: marker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
      replaceString: panel.html.replaceAll('$', () => '$$'), placement: [2] }];
  });
  for (const panel of panelEdits.reverse()) text = text.slice(0, panel.start) + panel.marker + text.slice(panel.end);
  // 通过已有阅读器重放完成的转换，保留未消费私有块与新作者包装的区别。
  const displayRules = [{ id: `at-display-${options.panelKey ?? 'message'}`, scope: 'host-ejs-display',
    findRegex: '(?!)', pattern: originalSource, replaceString: renderedText, replace: text, placement: [2] }, ...panelRules];
  const view = projectMessageDisplay(renderedText, { ...options, templateProtocol: undefined, rules: displayRules });
  return { ...view, diagnostics: [...blockDisplay.diagnostics, ...diagnostics, ...(view.diagnostics ?? [])], renderedText, displayText: renderedText, displayRules };
}

export function projectMessageDisplay(input, { isUser = false, runtimeId, rules, streaming = false, depth, activeSurfaceIds = [], includeStaticFallbacks = false, templateProtocol, cardTitle, data = {}, userName, persona, lastMessageId, now, random } = {}) {
  const source = typeof input === 'string' ? input : '';
  if (isUser) return { text: source, statuses: [], staticHtml: false };
  // displayText 保持完整求值文本，供翻译及其他文本消费者使用。
  // 已有规则字段携带原文与面板身份，阅读器据此重放，不再执行原显示规则。
  const completed = rules?.findLast(rule => rule.scope === 'host-ejs-display' && rule.replaceString === source);
  if (completed) return projectMessageDisplay(completed.pattern, { isUser, runtimeId, streaming, depth,
    activeSurfaceIds, includeStaticFallbacks, cardTitle, data, userName, persona, lastMessageId, now, random,
    rules: [{ id: completed.id, findRegex: '^' + completed.pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$',
      replaceString: completed.replace.replaceAll('$', () => '$$'), placement: [2] },
    ...rules.filter(rule => rule.scope !== 'host-ejs-display')] });
  const blockDisplay = projectCardTemplateOutput(source, templateProtocol, { streaming }), raw = blockDisplay.text;
  if (Array.isArray(rules) || runtimeId === 'sillytavern' || runtimeId === 'agent-tavern') {
    const cardRules = rules ?? [];
    const panelRules = cardRules.filter(rule => htmlAuthorPanelFences(rule.replaceString ?? rule.replacement ?? '').length);
    const warnings = [];
    const macros = displayHostMacros({ rules: panelRules, text: raw, char: cardTitle, user: userName, persona, data, lastMessageId, now, random,
      onWarning: warning => warnings.push(warning) });
    const displayRules = cardRules.map(rule => {
      const template = rule.replaceString ?? rule.replacement;
      if (typeof template !== 'string') return rule;
      if (panelRules.includes(rule)) return { ...rule, replaceString: expandHostMacros(template, macros) };
      if (/\{\{\s*(?:user|char|persona)\s*\}\}|<(?:user|char|bot)>/i.test(template)) return { ...rule,
        replaceString: expandHostMacros(template, { user: macros.user, char: macros.char, persona: macros.persona }) };
      return rule;
    });
    const view = renderPlayDisplay({ text: expandHostMacros(raw, macros), runtimeId, rules: displayRules.filter(rule =>
      rule.cleanRoomUi?.renderMode !== 'passive-static-fallback' &&
      !(/^import-ui-\d+$/.test(rule.id ?? '') && activeSurfaceIds.includes(rule.id))), streaming, depth,
      includeStaticFallbacks, boundSurfaceIds: activeSurfaceIds, authorOutput: true, collectAuthorPanels: true, cardTitle });
    // A suppressed initial-state copy may also carry the card's display CSS.
    // Retain only its sanitized stylesheet, never its stale values or markup.
    const templates = cardRules.filter(rule => rule.cleanRoomUi?.renderMode === 'passive-static-fallback')
      .map(rule => ({ ruleId: rule.id, safe: sanitizeDisplayHtml(rule.replaceString ?? '') }));
    const templateCss = templates.map(row => row.safe.css).filter(Boolean).join('\n');
    const html = formatInlineCjkBoldHtml(view.html);
    return { text: view.text, html, css: [view.css, templateCss].filter(Boolean).join('\n'), statuses: [], staticHtml: /<[^>]+>/.test(html),
      diagnostics: [...blockDisplay.diagnostics, ...view.diagnostics, ...warnings, ...templates.flatMap(row => row.safe.diagnostics.map(diagnostic => ({ ...diagnostic, ruleId: row.ruleId })))],
      ...(view.authorPanel ? { authorPanel: view.authorPanel, authorPanels: view.authorPanels } : {}) };
  }
  const tags = /<\/?(status|UpdateVariable|ui|think)\b[^>]*>/gi;
  let cursor = 0, text = '', match; const statuses = [];
  while ((match = tags.exec(raw))) {
    text += raw.slice(cursor, match.index);
    if (match[0].startsWith('</')) { cursor = tags.lastIndex; continue; }
    const name = match[1].toLowerCase(), start = tags.lastIndex;
    if (/\/\s*>$/.test(match[0])) { cursor = start; continue; }
    let depth = 1, end;
    while ((end = tags.exec(raw))) {
      if (end[1].toLowerCase() !== name) continue;
      if (end[0].startsWith('</')) depth--; else if (!/\/\s*>$/.test(end[0])) depth++;
      if (!depth) break;
    }
    if (!end) { cursor = raw.length; break; }
    if (name === 'status') {
      const value = projectMessageDisplay(raw.slice(start, end.index)).text.trim();
      if (value) statuses.push(value);
    }
    cursor = tags.lastIndex;
  }
  text += raw.slice(cursor);
  // Hold only a known internal opening/closing prefix at the stream tail.
  text = text.replace(/<\/?([a-z]+)(?:\s[^<>]*)?$/i, (tail, name) =>
    internalNames.some(value => value.startsWith(name.toLowerCase())) ? '' : tail);
  if (/<(?:section|div|article|table|style|details|ul|ol|dl)\b/i.test(text)) {
    const view = renderPlayDisplay({ text, streaming });
    return { text: view.text, html: formatInlineCjkBoldHtml(view.html), css: view.css, statuses, staticHtml: true, diagnostics: [...blockDisplay.diagnostics, ...view.diagnostics] };
  }
  return { text, statuses, staticHtml: false, diagnostics: blockDisplay.diagnostics };
}

/**
 * Converts unparsed inline **...** spans (commonly left raw by CommonMark flanking rules
 * when CJK full-width punctuation such as ： 、 。 ） sits right before closing **)
 * into <strong>...</strong> inside text nodes only, preserving tags and code/pre/style/script blocks.
 */
export function formatInlineCjkBoldHtml(html) {
  const input = String(html ?? '');
  if (!input.includes('**')) return input;
  const parts = input.split(/(<(?:code|pre|script|style)\b[\s\S]*?<\/(?:code|pre|script|style)>|<[^>]+>)/gi);
  for (let i = 0; i < parts.length; i += 2) {
    if (!parts[i] || !parts[i].includes('**')) continue;
    parts[i] = parts[i].replace(/(?<!\\)\*\*([^\s*\r\n](?:[^*\r\n]*?[^\s*\r\n])?)\*\*/g, '<strong>$1</strong>');
  }
  return parts.join('');
}

/** Safe inline bold formatter for already HTML-escaped plain prose paragraphs. */
export function formatInlineProseBold(escapedText) {
  return formatInlineCjkBoldHtml(escapedText);
}

export function statusDisplayRows(text) {
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const rows = Object.entries(parsed).filter(([, value]) => value === null || ['string', 'number', 'boolean'].includes(typeof value));
      if (rows.length) return rows.map(([label, value]) => ({ label, value: String(value ?? '') }));
    }
  } catch { /* Non-JSON status retains its original values. */ }
  return text.split(/\s*\|\s*|\r?\n/u).filter(value => value.trim()).map(value => {
    const field = value.match(/^((?=[^:：]*\p{L})[^:：]+)[:：]\s*(.*)$/u);
    return field ? { label: field[1].trim(), value: field[2] } : { label: null, value };
  });
}

/** Color narration without removing punctuation, consuming data or adding DOM nodes. */
export function messageNarrationRanges(text) {
  const preserved = protectedSpans(text);
  // Unconsumed blocks remain literal data, including their quoted JSON strings.
  const blocks = /<<<([A-Za-z][\w:-]*)>>>[\s\S]*?<<<\/?\1>>>|<([A-Za-z][\w:-]*)\b[^<>]*>[\s\S]*?<\/\2\s*>/g;
  for (const match of text.matchAll(blocks)) preserved.push({ start: match.index, end: match.index + match[0].length });
  for (const match of text.matchAll(/“[^”]*”|「[^」]*」|『[^』]*』|"(?:\\.|[^"\\])*"/g))
    preserved.push({ start: match.index, end: match.index + match[0].length });
  preserved.sort((a, b) => a.start - b.start);
  const ranges = [];
  let cursor = 0;
  for (const span of preserved) {
    if (span.start > cursor && text.slice(cursor, span.start).trim()) ranges.push({ start: cursor, end: span.start });
    cursor = Math.max(cursor, span.end);
  }
  if (cursor < text.length && text.slice(cursor).trim()) ranges.push({ start: cursor, end: text.length });
  return ranges;
}

/** Share the browser's paint registry across messages; each effect owns only its ranges. */
export function highlightMessageNarration(root) {
  const document = root.ownerDocument, win = document.defaultView;
  // Non-rendering DOM test hosts do not implement the browser's paint API.
  if (!win.CSS?.highlights || !win.Highlight) return () => {};
  const key = 'at-message-narration', registry = win.CSS.highlights;
  const highlight = registry.get(key) ?? new win.Highlight();
  const walker = document.createTreeWalker(root, win.NodeFilter.SHOW_TEXT), nodes = [];
  let offset = 0;
  while (walker.nextNode()) {
    const node = walker.currentNode, end = offset + node.textContent.length;
    nodes.push({ node, start: offset, end }); offset = end;
  }
  const ranges = messageNarrationRanges(root.textContent).map(({ start, end }) => {
    const first = nodes.find(row => row.end > start), last = nodes.find(row => row.end >= end);
    const range = document.createRange();
    range.setStart(first.node, start - first.start); range.setEnd(last.node, end - last.start);
    highlight.add(range); return range;
  });
  if (ranges.length) registry.set(key, highlight);
  return () => {
    for (const range of ranges) highlight.delete(range);
    if (!highlight.size) registry.delete(key);
  };
}

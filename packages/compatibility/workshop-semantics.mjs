import { splitStStreamingText } from './st-compat/regex/index.mjs';
import { rollLegacyWorkshopDice } from './st-compat/legacy-workshop-card/dice.mjs';
import { newHtmlAuthorPanelFences } from './html-author-panels.mjs';

const error = (code, message, details = {}) => Object.assign(new Error(message), { code, ...details });
const numeric = (value, fallback) => value == null || value === '' || !Number.isFinite(Number(value)) ? fallback : Number(value);
const boolean = (value, fallback) => value == null ? fallback : typeof value === 'string' && /^(true|false)$/i.test(value)
  ? value.toLowerCase() === 'true' : !!value;

/** Saved per-work authorization; it never infers a dialect from author content. */
export function workshopSemanticsPolicy(value) {
  if (value === undefined) return undefined;
  if (!value || typeof value !== 'object' || Array.isArray(value) || typeof value.enabled !== 'boolean' ||
    Object.keys(value).some(key => !['enabled', 'scanDepth', 'maxDepth', 'repairSplitQuantifiers'].includes(key)))
    throw error('WORKSHOP_SEMANTICS_INVALID', '逐卡触发语义需要enabled、scanDepth和maxDepth');
  const policy = { enabled: value.enabled, scanDepth: value.scanDepth ?? 2, maxDepth: value.maxDepth ?? 0 };
  if (Object.hasOwn(value, 'repairSplitQuantifiers')) {
    if (typeof value.repairSplitQuantifiers !== 'boolean' || value.repairSplitQuantifiers && !value.enabled)
      throw error('WORKSHOP_SEMANTICS_INVALID', '修复拆分量词需要启用逐卡触发语义和布尔开关');
    policy.repairSplitQuantifiers = value.repairSplitQuantifiers;
  }
  for (const key of ['scanDepth', 'maxDepth']) if (!Number.isSafeInteger(policy[key]) || policy[key] < 0)
    throw error('WORKSHOP_SEMANTICS_INVALID', '扫描窗口须为非负整数', { field: key });
  return policy;
}

/** Scan chronological, merged chat; retain source identities for the consumer trace. */
export function workshopChatMessages(history) {
  const messages = [];
  for (const [index, message] of history.entries()) {
    if (!message || typeof message !== 'object' || message.role === 'system') continue;
    const next = { ...message, content: String(message.content || ''),
      sourceIndices: message.sourceIndices ?? message._sourceIndexes ?? [index] };
    const previous = messages.at(-1);
    if (previous?.role === next.role && ['user', 'assistant'].includes(next.role) &&
      previous._preventContextMerge !== true && next._preventContextMerge !== true) {
      previous.content = [previous.content, next.content].filter(Boolean).join('\n\n');
      previous.sourceIndices = [...previous.sourceIndices, ...next.sourceIndices];
    } else messages.push(next);
  }
  return messages;
}

const positions = ['system_top', 'global_note', 'before_char', 'after_char', 'at_depth', 'user_top', 'assistant_top'];
const aliases = { before_character: 'before_char', after_character: 'after_char', character_top: 'before_char',
  character_bottom: 'after_char', before_examples: 'before_char', after_examples: 'after_char', example_top: 'before_char',
  example_bottom: 'after_char', an_top: 'global_note', author_note: 'global_note', an_bottom: 'global_note' };

function worldbookEntry(original, index) {
  const fields = { ...original };
  for (const [key, value] of Object.entries(original.extensions ?? {})) if (value != null) fields[key] = value;
  const field = (names, fallback) => names.map(name => fields[name]).find(value => value != null) ?? fallback;
  let placement = typeof fields.position === 'number' ? ['before_char', 'after_char', 'global_note', 'global_note', 'at_depth'][fields.position]
    : typeof fields.position === 'string' ? fields.position.toLowerCase().replaceAll(' ', '_') : 'at_depth';
  placement = aliases[placement] ?? placement;
  if (!positions.includes(placement)) placement = 'at_depth';
  let keys = fields.keys || fields.key || [];
  // The local-book importer splits scalar lists for ST; an overriding extensions.keys is independent.
  const keyArray = Array.isArray(keys) && (keys !== original.keys || original.rphKeysFromString !== true);
  if (typeof keys === 'string') keys = keys.split(/[,，]/).map(key => key.trim()).filter(Boolean);
  if (!Array.isArray(keys)) keys = [];
  return { id: original.id ?? index, index, source: 'author-rule', title: field(['comment'], '') || 'Entry',
    content: field(['content'], ''), enabled: boolean(field(['enabled'], true), true) &&
    !boolean(field(['disable', 'disabled'], false), false), keys, keyArray,
    useRegex: boolean(field(['use_regex', 'useRegex'], false), false), constant: boolean(field(['constant'], false), false),
    placement, role: ['system_top', 'global_note'].includes(placement) ? 'system' : placement === 'assistant_top' ? 'assistant' : 'user',
    depth: numeric(field(['depth'], 4), 4), order: numeric(field(['insertion_order', 'order'], 0), 0),
    scanDepth: numeric(field(['scan_depth', 'scanDepth'], null), null),
    probability: Math.min(100, Math.max(0, numeric(field(['probability'], 100), 100))),
    useProbability: boolean(field(['useProbability', 'use_probability'], true), true) };
}

function keyRegex(key) {
  let pattern = key, flags = 'i';
  const wrapped = /^\/([\s\S]*)\/([dgimsuvy]*)$/.exec(pattern);
  if (wrapped) { pattern = wrapped[1]; flags = wrapped[2]; }
  flags = flags.replaceAll('g', '');
  if (!flags.includes('i')) flags += 'i';
  if (/\\[pP]\{/.test(pattern) && !flags.includes('u')) flags += 'u';
  return new RegExp(pattern, flags);
}

// Only an explicit repair request may reinterpret adjacent array elements. A
// lost separator inside a bracket expression cannot be reconstructed this way.
function splitRange(left, right) {
  const end = /(\.|\[\\s\\S\])\{(\d+)$/.exec(left), start = /^(\d+)\}/.exec(right);
  if (!end || !start || !Number.isSafeInteger(Number(start[1])) || Number(end[2]) > Number(start[1])) return false;
  let bracket = false;
  for (let i = 0; i < end.index; i++) {
    if (left[i] === '\\') { if (++i === end.index) return false; }
    else if (left[i] === '[') bracket = true;
    else if (left[i] === ']') bracket = false;
  }
  return !bracket;
}

const originalPatterns = new WeakMap(), repairedPatterns = new WeakMap();
function compiledKeys(keys, repair) {
  const cache = repair ? repairedPatterns : originalPatterns;
  if (cache.has(keys)) return cache.get(keys);
  const patterns = [], texts = keys.map(key => String(key || '').trim());
  for (let first = 0; first < texts.length; first++) {
    let key = texts[first], last = first;
    if (!key) continue;
    if (repair) while (last + 1 < texts.length && splitRange(key, texts[last + 1])) key += ',' + texts[++last];
    // Non-Unicode regexp syntax also accepts a dangling quantifier as literal text.
    if (last > first && /\{\d+$/.test(key)) {
      patterns.push(...compiledKeys(keys.slice(first, last + 1), false));
      first = last;
      continue;
    }
    try {
      const regex = keyRegex(key);
      patterns.push({ key, regex, ...(last > first ? { first, last } : {}) });
      first = last;
    } catch (cause) {
      if (last > first) {
        // Failed joins leave the entire original run, including diagnostics, intact.
        patterns.push(...compiledKeys(keys.slice(first, last + 1), false));
        first = last;
      } else patterns.push({ key, error: cause.message });
    }
  }
  if (Object.isFrozen(keys) && keys.every(key => typeof key === 'string')) cache.set(keys, patterns);
  return patterns;
}

/** Local review only. Use the exact matcher's eligible joins without evaluating them on chat. */
export function previewWorkshopTriggers(book) {
  const samples = [];
  let regexEntries = 0, affectedEntries = 0, joins = 0;
  for (const [index, original] of book.entries.entries()) {
    const row = worldbookEntry(original, index);
    if (!row.enabled || row.constant || !row.useRegex || !row.keys.length) continue;
    regexEntries++;
    if (!row.keyArray || row.keys.length < 2 || !row.keys.some(key => /\{\d+\s*$/.test(key))) continue;
    const before = joins;
    for (const { first, last, key } of compiledKeys(row.keys, true)) {
      if (first === undefined) continue;
      joins++;
      if (samples.length < 3 && key.length <= 240) samples.push({ index, first, last,
        parts: row.keys.slice(first, last + 1).map(part => String(part).trim()), key });
    }
    if (joins > before) affectedEntries++;
  }
  return regexEntries ? { regexEntries, affectedEntries, joins, samples } : undefined;
}

/** Independent dialect selection; no ST grouping, secondary keys or cooldown gates. */
export function selectWorkshopWorldbook({ book, history, settings = { scanDepth: 2, maxDepth: 0 }, selection } = {}) {
  const messages = workshopChatMessages(history), buffers = new Map(), entries = [], trace = [];
  let cursor = selection?.cursor ?? 0, used = 0;
  const replay = { seed: selection?.seed, cursor, rng: selection?.rolls ? 'explicit-rolls/v1' : 'legacy-workshop-counter32/v1', draws: [] };
  const draw = entryId => {
    if (!(typeof selection?.seed === 'string' && selection.seed || Number.isSafeInteger(selection?.seed)))
      throw error('ST_WORLDBOOK_SEED_REQUIRED', '概率选择需要显式种子');
    let roll;
    if (selection.rolls) {
      roll = selection.rolls[used++];
      if (!Number.isFinite(roll) || roll < 0 || roll >= 1) throw error('ST_WORLDBOOK_ROLL_REQUIRED', '概率选择需要0（含）到1（不含）的roll');
    } else roll = (rollLegacyWorkshopDice({ notation: '1d4294967296', seed: selection.seed, cursor }).rolls[0] - 1) / 4294967296;
    replay.draws.push({ cursor: cursor++, roll, kind: 'probability', entryId });
    return roll;
  };
  for (const [index, original] of book.entries.entries()) {
    const { keyArray, ...row } = worldbookEntry(original, index);
    if (!row.enabled) continue;
    const rawDepth = Math.max(0, row.scanDepth ?? settings.scanDepth ?? 2);
    const scanDepth = settings.maxDepth > 0 ? Math.min(rawDepth, settings.maxDepth) : rawDepth;
    const start = Math.max(0, messages.length - scanDepth);
    row.trace = { source: row.source, entryId: row.id, entryIndex: index, placement: row.placement,
      reason: row.constant ? 'constant' : 'keyword', scanDepth, requestedDepth: row.placement === 'at_depth' ? row.depth : null,
      scannedMessageIndices: messages.slice(start).flatMap(message => message.sourceIndices), matchedKeys: [] };
    if (!row.constant) {
      if (!scanDepth || !row.keys.length) continue;
      if (row.useProbability && row.probability < 100) {
        const roll = row.probability > 0 ? draw(row.id) : null, passed = roll != null && roll * 100 < row.probability;
        row.trace.probabilitySelection = { probability: row.probability, roll, passed };
        if (!passed) { trace.push({ ...row.trace, disposition: 'probability-rejected', messageIndex: null }); continue; }
      }
      if (!buffers.has(scanDepth)) buffers.set(scanDepth, messages.slice(-scanDepth).map(message => message.content).join('\n'));
      const text = buffers.get(scanDepth);
      if (!text) continue;
      if (!row.useRegex) {
        const lower = text.toLowerCase();
        row.trace.matchedKeys = row.keys.map(key => String(key || '').trim()).filter(key => key && lower.includes(key.toLowerCase()));
      } else {
        const repair = settings.enabled === true && settings.repairSplitQuantifiers === true && keyArray;
        const matches = [];
        for (const { key, regex, error, first, last } of compiledKeys(row.keys, repair)) {
          if (!regex) { trace.push({ ...row.trace, reason: 'invalid-key-regex', key, error, messageIndex: null }); continue; }
          regex.lastIndex = 0;
          if (regex.test(text)) {
            matches.push(key);
            if (first !== undefined) (row.trace.repairedKeyRanges ??= []).push({ first, last });
          }
        }
        row.trace.matchedKeys = matches;
      }
      if (!row.trace.matchedKeys.length) continue;
    }
    entries.push(row);
  }
  // Constant-first priority is separate from ascending insertion within each position.
  entries.sort((a, b) => Number(b.constant) - Number(a.constant) || b.order - a.order || a.index - b.index);
  return { entries, trace, ...(replay.draws.length ? { replay: { ...replay, nextCursor: cursor } } : {}) };
}

/** Insert at the current role-counted anchor, including earlier worldbook injections. */
export function insertWorkshopWorldbook(entries, { system = [], character = [], chat = [] } = {}) {
  const ordered = [...entries].sort((a, b) => a.order - b.order || a.index - b.index);
  const group = placement => ordered.filter(row => row.placement === placement);
  const text = rows => rows.map(row => `[${row.title || 'Entry'}]\n${row.content}`).join('\n\n');
  const messages = system.map(message => ({ ...message }));
  const systemRows = [...group('system_top'), ...group('global_note')];
  if (systemRows.length) messages.push({ role: 'system', content: text(systemRows), worldbookEntryIds: systemRows.map(row => row.id) });
  const characterRows = [...group('before_char'), ...group('after_char')];
  messages.push({ role: 'user', content: [text(group('before_char')), ...character.map(row => typeof row.content === 'string'
    ? row.content : JSON.stringify(row.content)), text(group('after_char'))].filter(Boolean).join('\n\n'),
    worldbookEntryIds: characterRows.map(row => row.id) });
  const safeTarget = messages.length;
  const sourceChat = workshopChatMessages(chat).map((message, index) => ({ ...message, workshopChatIndex: index }));
  messages.push(...sourceChat);
  for (const row of group('at_depth')) {
    let remaining = row.depth + 1, anchor = safeTarget;
    for (let i = messages.length - 1; i >= safeTarget; i--) if (['user', 'assistant'].includes(messages[i].role) && --remaining <= 0) {
      anchor = i; break;
    }
    messages.splice(anchor, 0, { role: 'user', content: text([row]), kind: 'worldbook',
      worldbookEntryId: row.id, worldbookEntryIds: [row.id], source: row.source });
  }
  for (const [placement, role] of [['user_top', 'user'], ['assistant_top', 'assistant']]) {
    const rows = group(placement), target = messages.findLast(message => message.role === role);
    if (rows.length && target) {
      target.content = text(rows) + '\n\n' + target.content;
      target.worldbookEntryIds = [...(target.worldbookEntryIds ?? []), ...rows.map(row => row.id)];
    }
  }
  const trace = entries.map(row => {
    const messageIndex = messages.findIndex(message => message.worldbookEntryIds?.includes(row.id));
    return { ...row.trace, messageIndex: messageIndex < 0 ? null : messageIndex,
      disposition: messageIndex < 0 ? 'no-target-not-injected' : 'injected',
      actualDepth: row.placement === 'at_depth' ? messages.slice(messageIndex + 1).filter(message => message.workshopChatIndex != null).length : null };
  });
  return { messages, entries, trace, matched: entries.length > 0 };
}

export function buildWorkshopWorldbookPrompt({ book, history, context, settings, selection } = {}) {
  const selected = selectWorkshopWorldbook({ book, history, settings, selection });
  const result = insertWorkshopWorldbook(selected.entries, context ?? { chat: history });
  result.trace.push(...selected.trace);
  if (selected.replay) result.replay = selected.replay;
  return result;
}

function normalizeRegex(original) {
  let pattern = original.regex || original.findRegex || '';
  let flags = original.flags || original.regexFlags || 'g';
  const wrapped = /^\/([\s\S]*)\/([gimsuy]*)$/.exec(pattern);
  if (wrapped) { pattern = wrapped[1]; flags = wrapped[2] || original.regexFlags || 'g'; }
  pattern = pattern.replace(/\(\?([sim])\)/g, (_, flag) => { if (!flags.includes(flag)) flags += flag; return ''; });
  return { pattern, flags, replacement: original.replacement || original.replaceString || '',
    enabled: original.disabled === undefined ? original.enabled !== false : !original.disabled,
    placement: Array.isArray(original.placement) ? original.placement : [1, 2],
    promptOnly: !!original.promptOnly && !original.markdownOnly };
}

// Static inspection shares runtime normalization, but never runs author patterns or scripts.
export function inspectWorkshopPattern(rule, { keyword = false, inlineFlags = false } = {}) {
  try {
    if (keyword) { keyRegex(rule); return {}; }
    const raw = rule.findRegex ?? rule.find_regex ?? rule.pattern ?? rule.regex ?? rule.find;
    if (typeof raw !== 'string' || !raw) return {error:'缺少查找表达式'};
    const end = raw.lastIndexOf('/');
    if (raw.startsWith('/') && !end) return {error:'缺少正则结束分隔符'};
    let pattern = raw.startsWith('/') ? raw.slice(1,end) : raw;
    let flags = (raw.startsWith('/') && raw.slice(end+1)) || rule.flags || rule.regexFlags || '';
    if (inlineFlags) {
      pattern = pattern.replace(/^\(\?([ims]+)\)/, (_, inline) => {
        for (const flag of inline) if (!flags.includes(flag)) flags += flag;
        return '';
      });
    }
    const regex = new RegExp(pattern,flags);
    // The first alternative always succeeds. Only the compiler's capture layout
    // is used, never the author expression on story text.
    const empty = new RegExp('(?:)|(?:' + regex.source + ')',regex.flags).exec('');
    const missing = new Set();
    const replacement = rule.replaceString ?? rule.replace_string ?? rule.replacement ?? rule.replace ?? '';
    for (const [,number,name] of String(replacement).matchAll(/\$(?:\$|(\d{1,2})|<([^>]+)>)/g)) {
      if (name && !Object.hasOwn(empty.groups ?? {},name)) missing.add('$<' + name + '>');
      if (number && Number(number) >= empty.length && (number.length === 1 || Number(number[0]) >= empty.length || number[0] === '0')) missing.add('$' + number);
    }
    return { missing:[...missing] };
  } catch (cause) { return {error:cause.message}; }
}

export function inspectWorkshopEntry(row, index) {
  const entry = worldbookEntry({ ...row, keys: row.keys ?? row.key ?? row.keywords },index);
  const ext = row.extensions ?? {};
  return { ...entry, id: row.id ?? row.uid ?? index,
    prevent: ext.prevent_recursion ?? ext.preventRecursion ?? row.prevent_recursion ?? row.preventRecursion,
    exclude: ext.exclude_recursion ?? ext.excludeRecursion ?? row.exclude_recursion ?? row.excludeRecursion };
}

const knownMacro = /^(?:user|char|persona|trim|time|date|weekday|isodate|isotime|lastMessage|lastUserMessage|lastCharMessage|random|pick|roll|\/\/)(?:$|:|\s)/i;
export function inspectWorkshopText(text) {
  const references = [];
  const record = (kind, name, offset) => references.push({ kind, name, offset });
  for (const match of text.matchAll(/\{\{\s*([^{}]+?)\s*\}\}/gu)) {
    const token = match[1];
    if (knownMacro.test(token) || token.startsWith('//')) continue;
    const [verb, key] = token.split('::');
    if (key && /^(?:setvar|addvar|incvar|decvar|getvar|get_message_variable|format_message_variable)$/i.test(verb)) {
      record(/^(?:get|format)/i.test(verb) ? 'read' : 'write', key.trim(), match.index);
    } else if (/^[\p{L}\p{N}_$.-]+$/u.test(token)) record('binding', token, match.index);
    else record('macro', verb, match.index);
  }
  for (const m of text.matchAll(/\b(getvar|setvar|setLocalVar)\(\s*(['"])([^'"\n]+)\2/gi))
    record(m[1].toLowerCase() === 'getvar' ? 'read' : 'write', m[3], m.index);
  for (const m of text.matchAll(/\/(setvar|getvar)\s+(?:key=)?([\p{L}\p{N}_.-]+)/giu))
    record(m[1].toLowerCase() === 'getvar' ? 'read' : 'write', m[2], m.index);
  for (const m of text.matchAll(/(?:\b(?:src|href|action|poster)\s*=|\b(?:fetch|url|import)\s*\(|@import\s+)\s*['"]?((?:https?:)?\/\/[^\s'"<>\)]+|javascript:)/gi))
    record('external', m[1], m.index);
  return references;
}

// 状态证据按完整行配对；不要让较短的内层示例提前结束外栏。
function lineFenceEnd(text, start) {
  let line = start;
  while (line > 0 && start - line < 3 && text[line - 1] === ' ') line--;
  if (line && text[line - 1] !== '\n' && text[line - 1] !== '\r') return;
  const marker = text[start];
  let end = start + 3;
  while (text[end] === marker) end++;
  if (marker === '`') {
    for (let i = end; i < text.length && text[i] !== '\n' && text[i] !== '\r'; i++)
      if (text[i] === '`') return; // 同行代码仍按原有行内规则处理。
  }
  const closing = /^ {0,3}(`{3,}|~{3,})[ \t]*$/gm;
  closing.lastIndex = end;
  for (let match; (match = closing.exec(text)); ) {
    if (match[1][0] === marker && match[1].length >= end - start) return closing.lastIndex;
  }
  return text.length;
}

/** Token scanner protects attributes and opaque blocks without parsing or executing HTML. */
export function protectedSpans(text, { protectExamples = false, lineFences = false } = {}) {
  const spans = [], thinking = [], token = /```|`|~{3,}|<!--|<!doctype\b[^>]*>|<\s*\/?\s*(?:thinking|think|cot)\s*>|<\/?[A-Za-z][\w:-]*(?:"[^"]*"|'[^']*'|[^'"<>])*>/gi;
  let thinkingStart;
  let match;
  while ((match = token.exec(text))) {
    const start = match.index, value = match[0];
    let end = token.lastIndex, terminator;
    if (lineFences && (value === '```' || value[0] === '~')) {
      const fenceEnd = lineFenceEnd(text, start);
      if (fenceEnd !== undefined) {
        if (!thinking.length) spans.push({ start, end: fenceEnd });
        token.lastIndex = fenceEnd;
        continue;
      }
    }
    if (value[0] === '~') continue;
    const thought = protectExamples
      ? /^<\s*(\/?)\s*(thinking|think|cot|analysis|analyze|reasoning|thought|scratchpad|update_analysis)(?=\s|>)/i.exec(value)
      : /^<\s*(\/?)\s*(thinking|think|cot)\s*>$/i.exec(value);
    if (thought) {
      const tag = thought[2].toLowerCase();
      if (!thought[1]) {
        if (!thinking.length) thinkingStart = start;
        if (protectExamples || !thinking.includes(tag)) thinking.push(tag);
      } else if (thinking.at(-1) === tag) {
        thinking.pop();
        if (!thinking.length) spans.push({ start: thinkingStart, end });
      } else if (!thinking.length) spans.push({ start, end });
      continue;
    }
    if (value === '```') terminator = '```';
    else if (value === '`') {
      const close = text.indexOf('`', end);
      if (close <= end) continue;
      end = close + 1;
    } else if (value === '<!--') terminator = '-->';
    else if (/^<!doctype/i.test(value)) terminator = '</html>';
    else if (/^<ui_template_updates(?=\s|>)/i.test(value)) {
      // Match the consumer's closing delimiter on the original text. A space
      // before '>' must not swallow the next protected example or real block.
      // Inside a thought a bare opening can be a mention. It must not claim
      // the closing delimiter of a later, independent UI block.
      const delimiter = thinking.length ? /<\/ui_template_updates\s*>|<ui_template_updates(?=\s|>)/gi : /<\/ui_template_updates\s*>/gi;
      delimiter.lastIndex = end;
      const next = delimiter.exec(text);
      if (next?.[0][1] === '/') end = delimiter.lastIndex;
      else if (!thinking.length) end = text.length;
    } else {
      const tag = /^<(html|script|style)\b/i.exec(value)?.[1] ??
        (protectExamples && /^<(pre|code|textarea|template|ui|initvar)\b/i.exec(value)?.[1]);
      if (tag) terminator = `</${tag}>`;
    }
    if (terminator) {
      // Terminators are fixed tag names, a fence or a comment end. Searching
      // the original string keeps offsets even when case folding changes size.
      const closing = new RegExp(terminator, 'gi');
      closing.lastIndex = end;
      end = closing.exec(text) ? closing.lastIndex : text.length;
    }
    if (!thinking.length) spans.push({ start, end });
    token.lastIndex = end;
  }
  if (thinking.length) spans.push({ start: thinkingStart, end: text.length });
  return spans;
}

/** Preserve full regex context; reject only matches that cut into protected markup. */
export function replaceWithProtectedBoundaries(text, regex, replacement, spans = protectedSpans(text), onIndices) {
  if (!spans.length && !onIndices) return text.replace(regex, replacement);
  const guarded = new RegExp(regex.source, regex.flags);
  const flags = regex.global ? regex.flags : regex.flags + 'g';
  const scanner = new RegExp(regex.source, onIndices && !regex.hasIndices ? flags + 'd' : flags);
  guarded.exec = function (input) {
    scanner.lastIndex = this.global || this.sticky ? this.lastIndex : 0;
    let match;
    while ((match = scanner.exec(input))) {
      const start = match.index, end = start + match[0].length;
      if (spans.some(span => start > span.start && start < span.end || end > span.start && end < span.end)) {
        scanner.lastIndex = start + ((scanner.unicode || scanner.unicodeSets) && input.codePointAt(start) > 0xffff ? 2 : 1);
        continue;
      }
      if (this.global || this.sticky) this.lastIndex = scanner.lastIndex;
      onIndices?.(match.indices);
      return match;
    }
    if (this.global || this.sticky) this.lastIndex = 0;
    return null;
  };
  return text.replace(guarded, replacement);
}

/** Single array pass per projection; native JS replacement deliberately has no ST macros. */
export function applyWorkshopRegex(text, rules, { channel, role = 'assistant', isUser = false, depth = 0,
  macros = {}, streaming = false, includeAuthorPanels = false, displayProof } = {}) {
  if (!['display', 'prompt'].includes(channel)) throw error('WORKSHOP_REGEX_CHANNEL', '须明确正则运行通道');
  if (isUser) role = 'user';
  const source = String(text ?? '').replace(/\{\{\s*user\s*\}\}/gi, () => String(macros.user ?? '').trim());
  const held = streaming ? splitStStreamingText(source, rules) : { text: source, deferred: '' };
  let value = held.text;
  const trace = [];
  const ordered = rules.map((rule, index) => ({ rule, index })).sort((a, b) =>
    Number((a.rule.name || a.rule.scriptName) === 'NAI画图正则') - Number((b.rule.name || b.rule.scriptName) === 'NAI画图正则'));
  for (const { rule, index } of role === 'system' ? [] : ordered) {
    const normalized = normalizeRegex(rule), ruleId = rule.id ?? `regex-${index}`;
    if (!normalized.enabled || !normalized.pattern || normalized.promptOnly !== (channel === 'prompt') ||
      role === 'user' && !normalized.placement.includes(1) || role === 'assistant' && !normalized.placement.includes(2) ||
      rule.minDepth != null && depth < rule.minDepth || rule.maxDepth != null && depth > rule.maxDepth) continue;
    try {
      const regex = new RegExp(normalized.pattern, normalized.flags);
      const before = value;
      const proof = channel === 'display' && !streaming && displayProof;
      const edits = [], template = normalized.replacement;
      // Only simple numbered slots are needed for scoped paragraphs. Leave all other
      // replacement syntax to native JS, without crediting it with a proved edit.
      const replacement = proof && typeof template === 'string' && !/\$(?![1-9](?!\d))/.test(template) ? (match, ...args) => {
        if (typeof args.at(-1) === 'object') args.pop();
        args.pop();
        const start = args.pop();
        const result = template.replace(/\$([1-9])/g, (token, n) => n <= args.length ? args[n - 1] ?? '' : token);
        edits.push({ start, end: start + match.length, length: result.length,
          foreignCapture: args.some(value => value && !match.includes(value)) });
        return result;
      } : template;
      value = replaceWithProtectedBoundaries(value, regex, replacement,
        /[<>]/.test(normalized.pattern) || normalized.pattern.includes('```') ? [] : protectedSpans(value));
      if (proof) proof.observe(before, value, regex, template, edits, !rule.disabled && rule.enabled !== false &&
        !rule.promptOnly && !rule.substituteRegex && !['prompt', 'prompt_only', 'system', 'input', 'user', 'user_input'].includes(rule.scope ?? rule.target));
      if (value !== before) trace.push({ ruleId, ruleIndex: index, phase: channel, disposition: 'applied',
        ...(includeAuthorPanels ? { authorPanels: newHtmlAuthorPanelFences(before, value, normalized.replacement) } : {}) });
    } catch (cause) {
      trace.push({ ruleId, ruleIndex: index, phase: channel, disposition: 'invalid-regex', error: cause.message });
    }
  }
  return { text: value, sourceText: text, deferred: held.deferred, trace,
    matched: trace.some(row => row.disposition === 'applied'), appliedRuleIds: trace.filter(row => row.disposition === 'applied').map(row => row.ruleId),
    channel, requiresIsolation: channel === 'display' };
}

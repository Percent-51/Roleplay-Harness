import { protectedSpans } from '../workshop-semantics.mjs';
import { assertLegacyWorkshopJson, legacyWorkshopError } from './legacy-workshop-card/variables.mjs';
import { uniqueMembers } from './session-update-object-paths.mjs';

const opening = '<ui_template_updates>', closing = '</ui_template_updates>';

// Rename just the delimiter in the scanner's copy. A quoted tag in ordinary
// prose must not swallow the rest of the reply as an opaque update block.
function markers(text) {
  const scan = text.replace(/(<\/?)ui_template_updates\b/gi, '$1xx_template_updates');
  const result = [], sections = new Map();
  for (const { start, end } of protectedSpans(scan, { protectExamples: true, lineFences: true })) {
    const raw = text.slice(start, end);
    if (/^<\/?ui_template_updates\b/i.test(raw)) {
      result.push({ value: raw.toLowerCase(), start, end });
      continue;
    }
    // A self-contained author section can mention a label in prose. An
    // unclosed section, or an inline mention of its name, cannot end one.
    const token = /^<(\/?)([\w:-]+)>$/.exec(raw);
    if (!token) continue;
    const name = token[2].toLowerCase();
    if (!token[1]) {
      if (!start || text[start - 1] === '\n' || text[start - 1] === '\r') sections.set(name, result.length);
    } else {
      const first = result[sections.get(name)];
      if (first) first.sectionEnd = end;
      sections.delete(name);
    }
  }
  return result;
}

function templateDirective(text) {
  const tokens = markers(text);
  for (const [i, mark] of tokens.entries()) {
    if (mark.value !== opening) continue;
    const prefix = text.slice(text.lastIndexOf('\n', mark.start) + 1, mark.start).trim().replace(/^\d+[.、]\s*/, '');
    const close = tokens[i + 1];
    if (/^(?:每轮|每次回复)?(?:正文|回复)?(?:末尾|结尾)?(?:必须)?(?:输出|提交)$/u.test(prefix) &&
        close?.value === closing && /^\{[\s\S]*\}$/.test(text.slice(mark.end, close.start).trim()) &&
        /JSON/i.test(text.slice(mark.end, close.start) + text.slice(close.end).split('\n', 1)[0])) return true;
    if (/^按(?:系统|原作)要求的$/u.test(prefix) && /^\s*(?:纯|裸)?\s*JSON\s*对象格式输出/iu.test(text.slice(mark.end))) return true;
  }
  return false;
}

function localRule(entry) {
  return entry?.sourceBook === undefined && entry?.constant === true && entry.enabled !== false &&
    !entry.disable && !entry.disabled && typeof entry.content === 'string';
}

function bookDirective(text) {
  if (!text.includes(closing) || !/JSON/i.test(text)) return false;
  const tokens = markers(text);
  for (const [i, mark] of tokens.entries()) {
    const close = tokens[i + 1];
    if (mark.value !== opening || close?.value !== closing) continue;
    const body = text.slice(mark.end, close.start).trim();
    if (!/^(?:\{[\s\S]*\}|与|和)$/.test(body)) continue;
    const before = text.slice(0, mark.start).trimEnd();
    const line = before.slice(before.lastIndexOf('\n') + 1).trim().replace(/^\d+[.、]\s*/, '');
    if (/^(?:每轮(?:回复)?(?:正文)?(?:写完)?后[，,]?\s*)?必须(?:追加|提交|输出)(?:且只追加)?(?:一个|一组|一份)?(?:变量块|更新块|面板记录|JSON 对象)(?:[，,。:：]|$)/u.test(line) ||
        /^必须且只能包裹在一对(?:完整的)?$/u.test(line)) return true;
  }
  return false;
}

// Only the original, enabled, mirrored declaration can nominate an entry.
// A skin description, a different writer's protocol or a linked book cannot.
export function objectUpdateSource(template, entries) {
  const rules = template.variableSchema?._update_rules;
  if (typeof rules !== 'string' || !rules.trim()) return;
  if (/<\/?ui_template_updates\b/i.test(rules)) return templateDirective(rules) ? { source: 'template' } : undefined;
  const indexes = [];
  for (const [index, entry] of entries.entries()) {
    if (localRule(entry) && bookDirective(entry.content)) indexes.push(index);
  }
  if (indexes.length) return { source: 'book', indexes };
}

// A single primary template has no second copy to establish a binding.
// Its own instruction or an exact book-to-template reference must do so.
function* instructionLines(text) {
  const tokens = markers(text);
  for (const [i, mark] of tokens.entries()) {
    if (mark.value !== opening || mark.sectionEnd) continue;
    const start = text.lastIndexOf('\n', mark.start) + 1;
    // A line introduced as a quotation is not a standalone instruction.
    if (start && /[:：]\s*$/u.test(text.slice(text.lastIndexOf('\n', start - 2) + 1, start))) continue;
    const prefix = text.slice(start, mark.start).trim();
    const end = text.indexOf('\n', mark.end);
    const suffix = text.slice(mark.end, end < 0 ? undefined : end).trim();
    yield { prefix, suffix, close: tokens[i + 1]?.value === closing };
  }
}

function fieldShape(text, initial, typed) {
  let fields;
  try { fields = JSON.parse(text); }
  catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return;
  }
  if (!fields || Array.isArray(fields) || typeof fields !== 'object' || !uniqueMembers(text, fields) ||
      Object.keys(fields).length !== Object.keys(initial).length) return;
  const kind = value => value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
  for (const [key, value] of Object.entries(initial)) {
    if (!Object.hasOwn(fields, key)) return;
    const field = fields[key];
    if ((typed ? field?.type : kind(field)) !== kind(value)) return;
    if (typed && Object.hasOwn(field, 'defaultValue') && kind(field.defaultValue) !== field.type) return;
  }
  return fields;
}

function declaresFinalBlock(schema, initial) {
  const [line, other] = instructionLines(schema);
  if (!line || other || !/^每轮(?:正文|回复)结束后[、，,]?且必须是全文最?末尾[，,]输出$/u.test(line.prefix) ||
      !/^变量块[；;，,]只写本轮(?:有明确)?变化的字段[，,。；;]/u.test(line.suffix)) return false;
  // A full example can corroborate the declared fields, never authorize writing.
  const examples = [...schema.matchAll(/^完整示范(?:（[^\r\n]*）)?[：:]\s*\r?\n(\{[^\r\n]*\})\s*$/gmu)];
  return examples.length === 1 && fieldShape(examples[0][1], initial, false);
}

function directRoot({ prefix, suffix, close }) {
  return close && /^(?:\[协议格式\]\s*)?变量块根对象直接是变量键[，,]禁止套[^。\r\n]+。变量块必须整体包裹在$/u.test(prefix) &&
    /^(?:与|和)\s*<\/ui_template_updates>\s*之间[，,。]/u.test(suffix);
}

function namedRule({ prefix, suffix }, id) {
  const owner = /^当前模板标识为([^。]+)。每轮(?:结尾|末尾)用一个$/u.exec(prefix);
  if (owner) return owner[1] === id && /^标签包住裸\s*JSON\s*对象[，,]直接以字段名为键[，,。]/u.test(suffix) &&
    /。仅更新已发生的变化[，,。]/u.test(suffix) ? 'direct' : 'conflict';
  if (/^每轮(?:结尾|末尾)只输出一个$/u.test(prefix)) {
    const bound = /^块[，,]内容为当前([^。；，]+)模板的裸\s*JSON\s*对象[；;，,。]/u.exec(suffix);
    return bound?.[1] === id ? 'companion' : 'conflict';
  }
}

export function singleObjectUpdates(template, entries) {
  const { id, variableSchema, initialVariableState } = template;
  if (typeof variableSchema !== 'string' || template.updateInstructions || id !== id.trim()) return;
  const typed = variableSchema.trimStart().startsWith('{');
  const fields = typed && fieldShape(variableSchema, initialVariableState, true);
  if (typed ? !fields : !declaresFinalBlock(variableSchema, initialVariableState)) return;
  const indexes = [];
  let direct = false;
  for (const [index, entry] of entries.entries()) {
    if (!localRule(entry) || !entry.content.includes(opening)) continue;
    let required = false;
    for (const line of instructionLines(entry.content)) {
      const named = namedRule(line, id);
      if (named === 'conflict') return;
      if (named === 'direct' || !typed && directRoot(line)) {
        direct = true;
        required = true;
      } else if (named === 'companion') required = true;
    }
    if (required) indexes.push(index);
  }
  if (!direct) return;
  return { updateSource: typed ? { ...template, variableSchema: fields } : template,
    objectRule: { source: 'book', indexes, single: typed ? 'fields' : 'template' } };
}

function sameRule(definition, book, index) {
  const original = definition.book.entries[index], entry = book.entries[index];
  return localRule(entry) && localRule(original) && (entry.id ?? index) === (original.id ?? index) &&
    entry.content === original.content;
}

export function currentObjectRule(definition, book, index) {
  const rule = definition.sessionUpdates?.objectRule;
  if (!rule?.indexes?.includes(index)) return false;
  if (!rule.single) return sameRule(definition, book, index);
  // A receipt names the first of a fixed set of jointly required declarations.
  return index === rule.indexes[0] && rule.indexes.every(i => sameRule(definition, book, i));
}

// Resolve on the final preset placement. Selection and token-budget traces
// alone do not prove that the writer received this instruction.
export function deliveredObjectRule(definition, book, { entries, messages }) {
  const rule = definition.sessionUpdates.objectRule;
  const delivered = row => row.sourceBook === undefined && !entries.some(other => other !== row && other.id === row.id) &&
    messages.some(m => m.kind === 'worldbook' && m.worldbookEntryId === row.id && m.content === row.content ||
      m.kind === 'preset_depth_prompt' && m.worldbookEntryIds?.includes(row.id) && m.content.includes(row.content));
  if (rule.single) {
    const first = rule.indexes[0];
    if (currentObjectRule(definition, book, first) && rule.indexes.every(index => {
      const original = definition.book.entries[index];
      return entries.some(row => row.index === index && row.id === (original.id ?? index) &&
        row.content === original.content && delivered(row));
    })) return first;
    return;
  }
  for (const row of entries) {
    if (currentObjectRule(definition, book, row.index) && bookDirective(row.content) && delivered(row)) return row.index;
  }
}

export function directObjectTail(text) {
  const tokens = markers(text);
  let sectionEnd = 0;
  for (const [i, mark] of tokens.entries()) {
    sectionEnd = Math.max(sectionEnd, mark.sectionEnd ?? 0);
    if (mark.value === opening && mark.end < sectionEnd && tokens[i + 1]?.value !== closing &&
        /\S/u.test(text[mark.start - 1]) && !/[\s<"{\[]/u.test(text[mark.end])) continue;
    const rawBlock = text.slice(mark.start).trimEnd();
    const start = mark.start, end = start + rawBlock.length;
    try {
      if (mark.value !== opening || !rawBlock.toLowerCase().endsWith(closing))
        throw legacyWorkshopError('LEGACY_WORKSHOP_VALUE', '面板记录须为回复末尾的一组完整对象');
      // Parse up to the terminal delimiter, not the first closing label inside
      // a quoted JSON value. Two real submissions cannot parse as one object.
      const rawBody = rawBlock.slice(opening.length, -closing.length);
      let values;
      try { values = JSON.parse(rawBody); }
      catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
        throw legacyWorkshopError('LEGACY_WORKSHOP_JSON', '面板记录需要完整 JSON');
      }
      assertLegacyWorkshopJson(values);
      if (!uniqueMembers(rawBody, values)) throw legacyWorkshopError('LEGACY_WORKSHOP_PATH', '面板记录含有重复字段');
      return { protocolId: 'json:ui_template_updates', rawBlock, rawBody, values, start, end };
    } catch (error) {
      // Only this parser knows which mentions it skipped. Local settlement
      // can recheck the selected block without serializing it on an ST error.
      if (error.code?.startsWith('LEGACY_WORKSHOP_')) Object.defineProperties(error, {
        rawBlock: { value: rawBlock }, templateSpan: { value: { start, end } },
      });
      throw error;
    }
  }
}

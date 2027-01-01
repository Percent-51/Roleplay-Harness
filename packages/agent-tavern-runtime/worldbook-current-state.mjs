import { randomUUID } from 'node:crypto';
import { expandHostMacros } from '../compatibility/st-compat/display-host-macros.mjs';
import { evaluateStMacros } from '../compatibility/st-compat/macros.mjs';
import { messageVariableJson } from '../compatibility/st-compat/message-variable-macros.mjs';
import { applyStPromptRegex } from '../compatibility/st-compat/regex/index.mjs';
import { worldbookRegexDepth } from '../compatibility/st-compat/worldbook/index.mjs';

// Match only self-contained choices and dice in the author's source. Never
// run the full ST macro pass over an inserted name, state value or message.
const draw = /\{\{(?:random\s?::?|roll[ :])[^{}]+\}\}/gi;
export function hasBookDraw(source) {
  return source?.includes('{{') && source.search(draw) >= 0;
}

export function drawnBookEntry(entry, session) {
  if (!hasBookDraw(entry.content)) return entry;
  // Each entry advances its own ST dice stream. Recursion, getwi, capacity
  // trials and length continuation start at the same committed boundary.
  const seed = JSON.stringify([session.sessionId, session.branchId, session.openingIndex ?? 0,
    session.turns.at(-1)?.id, entry.id]);
  const selection = { seed, cursor: 0 };
  const content = entry.content.replace(draw, token => evaluateStMacros(token, {}, { selection }));
  return { ...entry, content };
}

// Normalize the legacy spelling before inserting any values. A name can itself
// contain {{char}} and must not become another macro after expanding <user>.
export function expandBookMacros(source, macros) {
  const text = source.replace(/<(user|char|bot)>/gi, (_, name) => name.toLowerCase() === 'user' ? '{{user}}' : '{{char}}');
  return expandHostMacros(text, macros);
}

export function bookMacroScope(macros) {
  const { user, char, persona } = macros;
  return persona ? { ...macros, persona: expandBookMacros(persona, { user, char }) } : macros;
}

// EJS reads the replacement as part of the template. Quote delimiters in
// host-supplied values only, never in the author's expressions or their output.
export function literalTemplateMacros(macros) {
  return Object.fromEntries(Object.entries(macros).map(([key, value]) => [key,
    typeof value === 'string' ? value.replaceAll('<%', '<%%').replaceAll('%>', '%%>') : value]));
}

// Same prompt-side preprocessing as ST's templateProjection, including the
// declared depth of the row being read (not the depth of the caller).
export function worldbookTemplateSource(entry, rules, macros) {
  return applyStPromptRegex(entry.content ?? '', rules, { placement: 5, isUser: false, macros,
    depth: worldbookRegexDepth(entry) }).text;
}

// Same delimiters as the prompt sandbox, including EJS's two literal escapes.
// Only an authored text slot can bind state, not JS string literals or output.
function* slots(source) {
  let code = false;
  for (const match of source.matchAll(/<%%|%%>|<%|%>|\{\{([^{}]+)\}\}/gu)) {
    const [token, name] = match;
    if (!name) {
      if (token === '<%') code = true;
      if (token === '%>') code = false;
      continue;
    }
    const variable = !code && /^(get|format)_message_variable::([^{}]+)$/iu.exec(name);
    const path = variable ? variable[2].trim() : '';
    const current = /^stat_data(?=$|\.|\[\d+\])/u.test(path);
    yield { token, index: match.index, current, path, formatted: current && variable[1].toLowerCase() === 'format' };
  }
}

export function hasCurrentStateSlot(source) {
  if (!source?.includes('stat_data')) return false;
  for (const slot of slots(source)) if (slot.current) return true;
  return false;
}

// The selector still expands its own key macros. For an activated body, resolve
// host names and author references in one pass over the original, never over data.
export function bindCurrentState(source, macros, state) {
  if (!hasCurrentStateSlot(source)) return;
  const template = source.includes('<%'), values = [], parts = [];
  const nonce = template ? randomUUID() : null;
  let offset = 0;
  for (const { token, index, current, path, formatted } of slots(source)) {
    if (!current) continue;
    parts.push(expandBookMacros(source.slice(offset, index), macros));
    if (template) {
      parts.push(`[${nonce}:${values.length}]`);
      values.push({ path, formatted, token });
    } else parts.push(messageVariableJson({ stat_data: state }, path, formatted));
    offset = index + token.length;
  }
  parts.push(expandBookMacros(source.slice(offset), macros));
  const text = parts.join('');
  if (!template) return { text };
  // The sandbox decides which slots survive. State never becomes template code;
  // a conditional or loop can suppress or repeat its own slot.
  const marker = new RegExp(`\\[${nonce}:(\\d+)\\]`, 'gu');
  return {
    text,
    original: output => output.replace(marker, (token, index) => values[index]?.token ?? token),
    restore: output => output.replace(marker, (token, index) => {
      const item = values[index];
      return item ? messageVariableJson({ stat_data: state }, item.path, item.formatted) : token;
    }),
  };
}

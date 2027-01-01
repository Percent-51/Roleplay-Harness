import { messageVariableJson } from './message-variable-macros.mjs';
import { escapeDisplayHtml } from '../play-display-regex.mjs';
import { rollLegacyWorkshopDice } from './legacy-workshop-card/dice.mjs';
import { legacyWorkshopError } from './legacy-workshop-card/variables.mjs';

const own = (value, key) => value != null && Object.hasOwn(value, key);

// cyrb53, Copyright (c) 2018 bryc, Public domain (or MIT if needed).
// Adapted from SillyTavern 1.19.0 public/scripts/utils.js:getStringHash.
function stringHash(text) {
  if (typeof text !== 'string') return 0;
  let first = 0xdeadbeef, second = 0x41c6ce57;
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    first = Math.imul(first ^ code, 2654435761);
    second = Math.imul(second ^ code, 1597334677);
  }
  first = Math.imul(first ^ first >>> 16, 2246822507) ^ Math.imul(second ^ second >>> 13, 3266489909);
  second = Math.imul(second ^ second >>> 16, 2246822507) ^ Math.imul(first ^ first >>> 13, 3266489909);
  return 4294967296 * (2097151 & second) + (first >>> 0);
}

/*
Adapted from seedrandom 3.0.5: numeric seed, ARC4 initialization and first double.
Copyright 2019 David Bau.

Permission is hereby granted, free of charge, to any person obtaining
a copy of this software and associated documentation files (the
"Software"), to deal in the Software without restriction, including
without limitation the rights to use, copy, modify, merge, publish,
distribute, sublicense, and/or sell copies of the Software, and to
permit persons to whom the Software is furnished to do so, subject to
the following conditions:

The above copyright notice and this permission notice shall be
included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT.
IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY
CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT,
TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE
SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
*/
function seededPickRoll(seed) {
  const key = [], text = `${seed}\0`;
  let smear = 0;
  for (let index = 0; index < text.length; index++) {
    const at = index & 255;
    smear ^= key[at] * 19;
    key[at] = (smear + text.charCodeAt(index)) & 255;
  }
  const state = Array.from({ length: 256 }, (_, index) => index);
  let first = 0, second = 0;
  for (let index = 0; index < 256; index++) {
    const value = state[index];
    second = (second + key[index % key.length] + value) & 255;
    state[index] = state[second]; state[second] = value;
  }
  second = 0;
  const draw = count => {
    let result = 0;
    while (count--) {
      first = (first + 1) & 255;
      const value = state[first];
      second = (second + value) & 255;
      state[first] = state[second]; state[second] = value;
      result = result * 256 + state[(state[first] + state[second]) & 255];
    }
    return result;
  };
  draw(256);
  let numerator = draw(6), denominator = 256 ** 6, extra = 0;
  while (numerator < 2 ** 52) {
    numerator = (numerator + extra) * 256;
    denominator *= 256; extra = draw(1);
  }
  while (numerator >= 2 ** 53) {
    numerator /= 2; denominator /= 2; extra >>>= 1;
  }
  return (numerator + extra) / denominator;
}

function listItems(text) {
  if (text.includes('::')) return text.split('::');
  return text.replace(/\\,/g, '##�COMMA�##').split(',')
    .map(item => item.trim().replace(/##�COMMA�##/g, ','));
}

function lastText(history, role, readOrigins) {
  const row = history.findLast(message => {
    if (message.swipes && message.swipe_id >= message.swipes.length) return false;
    if (!role) return true;
    const system = message.role === 'system' || message.is_system;
    const user = message.role === 'user' || message.is_user;
    return !system && (role === 'user' ? user : !user);
  });
  readOrigins?.history(row?.id);
  return row?.content ?? row?.mes ?? '';
}

function localMacroValue(variable) {
  return variable?.trim?.() === '' || Number.isNaN(Number(variable)) ? variable || '' : Number(variable);
}

// Only the selected ST writer can opt in. Resolve the original flat nodes,
// never a matching spelling in their results. Ambiguous rows keep their old path.
export function projectStPromptReads(source, macros, options) {
  if (typeof source !== 'string' || !/\{\{(?:last(?:user|char)?message\}\}|getvar::)/i.test(source) ||
      /<%|\\[{}]|\{\{\{|\}\}\}/.test(source)) return;
  const parts = source.split(/(\{\{[^{}]*\}\}|<(?:user|char|bot)>)/i);
  for (const [index, text] of parts.entries()) {
    if (index % 2 === 0) {
      if (text.includes('{{') || text.includes('}}')) return;
    } else if (text.startsWith('{{')) {
      const body = text.slice(2, -2);
      if (/<(?:user|char|bot|group|charifnotgroup)>/i.test(body)) return;
      const read = /^getvar::(.+)$/is.exec(body);
      if (read) {
        if (!read[1].trim() || read[1].includes('::')) return;
      } else if (!body.startsWith('//') && !/^(?:user|char|persona|trim|time|date|weekday|isodate|isotime|last(?:user|char)?message)$/i.test(body) &&
          !/^(?:(?:get|format)_message_variable::|roll[ :]|(?:random|pick)\s?::?)[\s\S]+$/i.test(body)) return;
    }
    parts[index] = { text, pending: index % 2 === 1 };
  }
  return evaluateStMacros(source, macros, options, parts);
}

/** ST 1.19.0 macro ordering, with injected chat data, clock and replay cursor. */
export function evaluateStMacros(text, macros = {}, { html = false, history = [], variables = {}, messageData, onStateExpansion, readOrigins,
  now = () => new Date(), locale = 'en-US', selection, chatId, chatIdHash, clockFormats } = {}, parts) {
  const original = String(text ?? '');
  let output = original, randomSelection = selection;
  const value = result => html ? escapeDisplayHtml(result) : String(result);
  const replace = (pattern, resolve, variable = false) => {
    if (!parts) {
      const insert = (...args) => value(resolve(...args));
      output = readOrigins ? readOrigins.replace(output, pattern, insert, variable) : output.replace(pattern, insert);
      return;
    }
    // As in String.replace, positions include prior passes' results but not
    // replacements earlier in this pass. Keep the hash of the complete input.
    let offset = 0;
    for (const part of parts) {
      const { text } = part;
      if (part.pending) {
        pattern.lastIndex = 0;
        const match = pattern.exec(text);
        if (match && match[0] === text) {
          part.text = value(resolve(...match, offset - (part.trimmed ?? 0)));
          if (variable) readOrigins?.variable();
          part.pending = false;
        }
      }
      offset += text.length;
    }
  };
  const roll = notation => {
    randomSelection ??= { seed: globalThis.crypto.randomUUID(), cursor: 0 };
    const result = rollLegacyWorkshopDice({ notation, ...randomSelection });
    randomSelection.cursor = result.nextCursor;
    return result.total;
  };
  replace(/{{roll[ : ]([^}]+)}}/gi, (source, formula) => {
    formula = formula.trim();
    if (/^\d+$/.test(formula)) formula = `1d${formula}`;
    const match = /^([1-9]\d*)?d([1-9]\d*)([+-]\d+)?$/i.exec(formula);
    if (!match) return '';
    if (Number(match[1] ?? 1) > 1000) return source;
    return roll(formula);
  });
  replace(/{{getvar::([^}]+)}}/gi, (_, name) => localMacroValue(own(variables, name.trim()) ? variables[name.trim()] : undefined), true);
  if (messageData && typeof messageData === 'object') {
    replace(/\{\{(get|format)_message_variable::([^{}]+)\}\}/gi, (token, mode, path) => {
      const formatted = mode.toLowerCase() === 'format';
      const text = messageVariableJson(messageData, path, formatted);
      if (onStateExpansion && path.trim() === 'stat_data' && original.includes(token)) onStateExpansion(text, formatted);
      return text;
    }, true);
  }
  const trim = /(?:\r?\n)*{{trim}}(?:\r?\n)*/gi;
  if (!parts) replace(trim, () => '');
  else if (/{{pick\s?:/i.test(original)) {
    // Pick positions have always excluded the line breaks removed at this
    // stage. Measure them here, but apply trim only to the final joined text.
    let preceding = '', trimmed = 0;
    for (const part of parts) {
      if (part.pending && !/^{{trim}}$/i.test(part.text)) {
        trimmed += preceding.length - preceding.replace(trim, '').length;
        part.trimmed = trimmed;
        preceding = '';
      } else preceding += part.text;
    }
  }
  for (const key of ['user', 'char', 'persona']) {
    replace(new RegExp(`{{${key}}}`, 'gi'), whole => {
      if (!own(macros, key)) return key === 'persona' ? '' : whole;
      const resolved = typeof macros[key] === 'function' ? macros[key]() : macros[key];
      if (key !== 'persona') return resolved;
      return String(resolved ?? '').trim().replace(/{{(user|char)}}/gi, (token, name) => {
        const at = name.toLowerCase();
        return own(macros, at) ? String(typeof macros[at] === 'function' ? macros[at]() : macros[at]) : token;
      });
    });
  }
  // Legacy SillyTavern <USER> / <CHAR> / <BOT> tokens (case-insensitive, macros.js).
  replace(/<(user|char|bot)>/gi, (whole, tag) => {
    const key = tag.toLowerCase() === 'user' ? 'user' : 'char';
    if (!own(macros, key)) return whole;
    return typeof macros[key] === 'function' ? macros[key]() : macros[key];
  });
  replace(/{{lastMessage}}/gi, () => lastText(history, undefined, readOrigins));
  replace(/{{lastUserMessage}}/gi, () => lastText(history, 'user', readOrigins));
  replace(/{{lastCharMessage}}/gi, () => lastText(history, 'assistant', readOrigins));
  replace(/\{\{\/\/([\s\S]*?)\}\}/gm, () => '');
  const clock = stClockMacros(now, locale);
  replace(/{{(time|date|weekday|isodate|isotime)}}/gi, (_, key) => clockFormats?.[key.toLowerCase()] ?? clock[key.toLowerCase()]);
  replace(/{{random\s?::?([^}]+)}}/gi, (_, list) => {
    const items = listItems(list);
    return items[roll(`1d${items.length}`) - 1];
  });
  const chatHash = chatIdHash ?? stringHash(chatId ?? selection?.seed ?? '');
  const contentHash = stringHash(original);
  replace(/{{pick\s?::?([^}]+)}}/gi, (_, list, offset) => {
    const items = listItems(list), seed = stringHash(`${chatHash}-${contentHash}-${offset}`);
    return items[Math.floor(seededPickRoll(seed) * items.length)];
  });
  return parts ? parts.map(part => part.text).join('').replace(trim, '') : output;
}

// Read one local instant, and only format fields the author actually uses.
export function stClockMacros(now, locale = 'en-US') {
  let instant;
  const date = () => instant ??= typeof now === 'function' ? now() : now;
  const pad = n => String(n).padStart(2, '0');
  const format = options => new Intl.DateTimeFormat(locale, options).format(date()).replace(/[\u202f\u00a0]/g, ' ');
  const values = {};
  return {
    get isodate() { return `${String(date().getFullYear()).padStart(4, '0')}-${pad(date().getMonth() + 1)}-${pad(date().getDate())}`; },
    get isotime() { return `${pad(date().getHours())}:${pad(date().getMinutes())}`; },
    get time() { return values.time ??= format({ hour: 'numeric', minute: '2-digit' }); },
    get date() { return values.date ??= format({ year: 'numeric', month: 'long', day: 'numeric' }); },
    get weekday() { return values.weekday ??= format({ weekday: 'long' }); },
  };
}

// The existing EJS guest receives fixed source, not host callbacks. Keep its
// macro/dice algorithms identical to the ordinary stMacros entry point.
export const ST_MACRO_SANDBOX_SOURCE = [
  `const own = ${own.toString()};`,
  `const escapeDisplayHtml = ${escapeDisplayHtml.toString()};`,
  `const legacyWorkshopError = ${legacyWorkshopError.toString()};`,
  rollLegacyWorkshopDice.toString(), stringHash.toString(), seededPickRoll.toString(),
  listItems.toString(), lastText.toString(), localMacroValue.toString(), messageVariableJson.toString(),
  stClockMacros.toString(), evaluateStMacros.toString(),
].join('\n');

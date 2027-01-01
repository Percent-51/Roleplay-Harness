import { messageVariableMacros } from './message-variable-macros.mjs';
import { stClockMacros } from './macros.mjs';

/** Resolve only host macros; clock and randomness are injectable for replay. */
export function displayHostMacros({ rules = [], text = '', char, user, persona = '', data = {}, now = new Date(), random = Math.random, messageVariables = true,
  lastMessageId, onWarning } = {}) {
  const macros = Object.assign(stClockMacros(now), { char, user: user || '你', persona, lastMessageId: lastMessageId == null ? '' : String(lastMessageId) },
    messageVariables ? messageVariableMacros([...rules, { replaceString: text }], data) : {});
  let warned = false;
  for (const rule of [...rules, { replaceString: text }]) {
    for (const value of [rule.findRegex, rule.replaceString, ...(rule.trimStrings ?? [])]) {
      if (typeof value !== 'string') continue;
      if (!warned && lastMessageId == null && value.includes('{{lastMessageId}}')) {
        warned = true;
        const warning = { code: 'ST_HOST_MACRO_EMPTY', macro: 'lastMessageId', message: '宿主未提供聊天消息序号，lastMessageId 展开为空串' };
        if (onWarning) onWarning(warning); else console.warn(warning.message);
      }
      for (const [, name, choices] of value.matchAll(/\{\{(random::([^{}]+))\}\}/g)) {
        if (Object.hasOwn(macros, name)) continue;
        const items = choices.split('::');
        const draw = random();
        if (!Number.isFinite(draw) || draw < 0 || draw >= 1)
          throw Object.assign(new Error('显示宏随机源须返回0（含）到1（不含）'), { code: 'ST_REGEX_MACRO_RANDOM' });
        macros[name] = items[Math.floor(draw * items.length)];
      }
    }
  }
  return macros;
}

/** Shared prompt/display projection; unknown macros retain their existing contract. */
export function expandHostMacros(text, macros) {
  const legacy = text.replace(/<(USER|CHAR|BOT)>/gi, (whole, name) => {
    const key = name.toLowerCase() === 'user' ? 'user' : 'char';
    return Object.hasOwn(macros, key) && macros[key] !== undefined ? String(macros[key]) : whole;
  });
  return legacy.replace(/\{\{([^{}]+)\}\}/g, (whole, name) => {
    const identity = name.trim().toLowerCase();
    const key = ['user', 'char', 'persona', 'time', 'date', 'weekday', 'isodate', 'isotime'].includes(identity) ? identity : name;
    return Object.hasOwn(macros, key) && macros[key] !== undefined ? String(macros[key]) : whole;
  });
}

/** Expand string values before JSON serialization so names retain proper escaping. */
export function projectHostMacroValues(value, macros) {
  if (typeof value === 'string') return expandHostMacros(value, macros);
  if (Array.isArray(value)) return value.map(item => projectHostMacroValues(item, macros));
  if (value !== null && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, projectHostMacroValues(item, macros)]));
  return value;
}

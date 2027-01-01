// 参考 SillyTavern contributors 1.19.0 (AGPL-3.0)，PromptManager、MacroCstWalker、
// variable-macros.js 和 variables.js。仅本次提示投影，不接浏览器聊天存储。
// 许可见 worldbook/NOTICE.md；适用范围见 docs/st-preset-variable-prompts.md。
const reserved = new Set(['main', 'jailbreak', 'nsfw', 'enhanceDefinitions', 'charDescription', 'charPersonality',
  'worldInfoBefore', 'worldInfoAfter', 'scenario', 'personaDescription', 'dialogueExamples', 'chatHistory']);

function read(value) {
  return value?.trim?.() === '' || Number.isNaN(Number(value)) ? value || '' : Number(value);
}

function add(previous, value) {
  const current = read(previous) || 0;
  if (typeof current === 'string' && current.startsWith('[')) {
    let items;
    try { items = JSON.parse(current); } catch { /* Ordinary text starting with a bracket. */ }
    if (Array.isArray(items)) return JSON.stringify([...items, value]);
  }
  if (Number.isNaN(Number(current)) || Number.isNaN(Number(value))) return String(current || '') + value;
  const total = Number(current) + Number(value);
  return Number.isNaN(total) ? previous : total;
}

// Keep trim boundaries from the source. A name or previous message containing
// the same spelling is ordinary text, even when two fragments form a new tag.
function joinSections(sections) {
  return sections.map((text, index) => {
    if (index) text = text.replace(/^(?:\r?\n)+/, '');
    if (index < sections.length - 1 && text.endsWith('\n')) text = text.replace(/(?:\r?\n)+$/, '');
    return text;
  }).join('');
}

/** Already filtered prompt_order positions, before depth placement or budget retries.
 * Return only completed rows. Any ambiguous operation leaves the whole group to
 * the existing expansion path; neither the caller's variables nor RNG is touched.
 */
export function projectPresetVariables({ preset, prompts }, names, { history, variables }) {
  if (!prompts?.some(row => /\{\{setvar::/i.test(row.content)) ||
      preset.experimental_macro_engine === false || preset.power_user?.experimental_macro_engine === false) return;
  const local = new Map(), readOnly = new Set(), completed = new Map();
  let lastUser;
  const identities = text => text.replace(/<(user|char|bot)>/gi, (_, tag) =>
    tag.toLowerCase() === 'user' ? names.user : names.char);
  for (const [index, row] of prompts.entries()) {
    const source = row.content ?? '';
    if (typeof source !== 'string' || /<%|\\[{}]|\{\{\{|\}\}\}/.test(source)) return;
    if (!source.includes('{{')) continue;
    const variableRow = /\{\{(?:getvar|setvar|addvar)::/i.test(source);
    if (variableRow && (row.marker || row.system_prompt || reserved.has(row.identifier) || (row.role ?? 'system') !== 'system')) return;
    const sections = [''];
    // Only split the authored string. Even positions are literal text; odd
    // positions are complete flat macros. A leftover delimiter is ambiguous.
    const tokens = source.split(/(\{\{[^{}]*\}\})/);
    for (const [at, token] of tokens.entries()) {
      const section = sections.length - 1;
      if (at % 2 === 0) {
        if (token.includes('{{') || token.includes('}}')) return;
        if (variableRow) sections[section] += identities(token);
        continue;
      }
      const body = token.slice(2, -2);
      if (body.startsWith('//')) continue;
      if (!variableRow) {
        // Independent prompts keep full-string pick seeds and the original
        // random cursor. Unknown scopes cannot be treated as unconditional.
        if (!/^(?:user|char|persona|trim|time|date|weekday|isodate|isotime|last(?:user|char)?message|random|pick|roll|get_message_variable|format_message_variable)(?:$|:|\s)/i.test(body)) return;
        continue;
      }
      const [command, ...args] = body.split('::');
      const op = command.toLowerCase();
      if (op === 'trim' && !args.length) { sections.push(''); continue; }
      if ((op === 'user' || op === 'char') && !args.length) {
        sections[section] += names[op];
        continue;
      }
      if (op === 'lastusermessage' && !args.length) {
        lastUser ??= history.findLast(item => item.role === 'user' && !(item.swipes && item.swipe_id >= item.swipes.length))?.content ?? '';
        sections[section] += lastUser;
        continue;
      }
      const key = args[0]?.trim();
      if (!key || !/^[\p{L}\p{N}_.-]+$/u.test(key)) return;
      if (op === 'getvar' && args.length === 1) {
        if (local.has(key)) {
          sections[section] += read(local.get(key));
        } else {
          readOnly.add(key);
          if (Object.hasOwn(variables, key)) sections[section] += read(variables[key]);
        }
        continue;
      }
      if ((op !== 'setvar' && op !== 'addvar') || args.length !== 2 || readOnly.has(key) ||
          (op === 'addvar' && !local.has(key)) || /<(?:group|charifnotgroup)>/i.test(args[1])) return;
      const value = identities(args[1]).trim();
      local.set(key, op === 'setvar' ? value : add(local.get(key), value));
    }
    if (variableRow) completed.set(index, joinSections(sections));
  }
  return completed;
}

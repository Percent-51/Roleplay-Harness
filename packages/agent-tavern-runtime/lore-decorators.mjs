import { failure } from './protocol.mjs';

/** Translate author decorations into the existing worldbook consumer's fields. */
export function normalizeLoreDecorators(entry) {
  const extensions = { ...entry.extensions };
  let content = String(entry.content ?? entry.text ?? '');
  let greetingIndices;
  // Directive matching trims its own line. Keep the author's CRLF in every retained line.
  const lines = content.split('\n'), retained = [];
  let header = true;
  for (const line of lines) {
    const match = header && line.trim().match(/^@@(is_greeting|position|depth|role)\s+(.+)$/);
    if (!match) {
      retained.push(line);
      if (line.trim()) header = false;
      continue;
    }
    const [, name, raw] = match, value = raw.trim();
    if (name === 'is_greeting') {
      greetingIndices = value.split(/[\s,]+/).map(Number);
      if (!greetingIndices.length || greetingIndices.some(index => !Number.isSafeInteger(index) || index < 0))
        throw failure('ST_WORLDBOOK_DECORATOR', '@@is_greeting需要非负开场索引');
    } else if (name === 'depth') {
      if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)))
        throw failure('ST_WORLDBOOK_DECORATOR', '@@depth需要非负整数');
      extensions.depth = Number(value);
    } else if (name === 'role') {
      const role = ({ 0: 'system', 1: 'user', 2: 'assistant' })[value] ?? value;
      if (!['system', 'user', 'assistant'].includes(role))
        throw failure('ST_WORLDBOOK_DECORATOR', '@@role需要system、user或assistant');
      extensions.role = role;
    } else extensions.position = /^\d+$/.test(value) ? Number(value) : value;
  }
  content = retained.join('\n');
  for (const name of ['prevent_recursion', 'exclude_recursion']) {
    if (extensions[name] === undefined && entry[name] !== undefined) extensions[name] = entry[name];
  }
  if ([entry, extensions].some(row => row['Non-recursable'] === true || row.non_recursable === true || row.nonRecursable === true)) {
    extensions.prevent_recursion = true;
    extensions.exclude_recursion = true;
  }
  // A consumed position or greeting must not turn a second header into a
  // standalone condition. The same structured fields can also be authored directly.
  return { ...entry, content, ...(Object.keys(extensions).length ? { extensions } : {}),
    ...(retained.length !== lines.length && content.startsWith('@@if ') ? { mixedPromptHeader: true } : {}),
    ...(greetingIndices ? { greetingIndices } : {}) };
}

export function loreAvailableForGreeting(entry, session) {
  return !entry.greetingIndices || entry.greetingIndices.includes(session.openingIndex ?? 0);
}

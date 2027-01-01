import { isExecutableAuthorFragment } from './html-author-panels.mjs';

// Lookahead must never suppress the author's fallback. The owning pass reports bad rules.
function tryPattern(compile, rule) {
  try { return compile(rule); }
  catch (cause) {
    if (cause instanceof SyntaxError || cause.code === 'DISPLAY_REGEX' || cause.code?.startsWith('ST_REGEX_')) return;
    throw cause;
  }
}

// A streaming disclosure can consume an entire finished reply if its closing
// tag is missing. Only the author's own header and paired rule can split it.
export function finishedDisclosure(input, rules, index, { applicable, compile, template }) {
  const full = rules[index - 1], pending = template(rules[index]);
  const label = /^\[([^\[\]<>\r\n]+)\][ \t]*\r?\n/.exec(input)?.[1];
  if (!label || !pending.includes('<summary>' + label + '（流式输出中）</summary>') ||
      !applicable(full) || full.trimStrings?.length ||
      typeof template(full) !== 'string' || template(full).trim() !== pending.replace('（流式输出中）', '').trim() ||
      !/^[^$]*\$1(?!\d)[^$]*$/.test(pending) || !pending.trimEnd().endsWith('</details>') ||
      isExecutableAuthorFragment(pending) || input.includes('[/' + label + ']')) return;
  let boundary, headerEnd;
  const matchedPatterns = new Set();
  for (const next of rules.slice(index + 1)) {
    if (!applicable(next) || !/^\s*<header\b/i.test(template(next))) continue;
    const pattern = tryPattern(compile, next);
    if (!pattern) return;
    if (!pattern.global || !pattern.multiline) continue;
    let seen = false;
    for (const hit of input.matchAll(pattern)) {
      if (!hit[0].trim() || !/\r?\n\r?\n$/.test(input.slice(Math.max(0, hit.index - 4), hit.index))) return;
      if (seen) continue; // Later scenes have their own heading, not another preamble.
      // Distinct header formats can overlap (e.g. a specific format followed by a general one).
      // Only agree on the original span; leave replacement and precedence to the author.
      const end = hit.index + hit[0].length;
      if (boundary !== undefined && (boundary !== hit.index || headerEnd !== end)) return;
      const signature = pattern.toString();
      if (matchedPatterns.has(signature)) return;
      matchedPatterns.add(signature);
      boundary = hit.index;
      headerEnd = end;
      seen = true;
    }
  }
  if (!boundary) return;
  const prefix = input.slice(0, boundary);
  if (!/\r?\n\r?\n$/.test(prefix) || /[<>\[\]\x60]/.test(prefix.slice(label.length + 2))) return;
  const closed = prefix + '[/' + label + ']';
  const complete = tryPattern(compile, full)?.exec(closed);
  if (complete?.[0] !== closed || complete.length !== 2 || !complete[1]?.trim() ||
      complete[1].trim() !== prefix.slice(label.length + 2).trim()) return;
  return { boundary, closed, complete, label };
}

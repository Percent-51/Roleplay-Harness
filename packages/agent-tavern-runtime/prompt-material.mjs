import { projectHostMacroValues } from '../compatibility/st-compat/display-host-macros.mjs';

// AT only: a clock, floor number or EJS expression belongs to the current tail.
export const dynamicPromptText = text => typeof text === 'string' &&
  /<%|\{\{\s*(?!user\s*\}\}|char\s*\}\}|persona\s*\}\})[^{}]+\}\}/iu.test(text);

export function splitPromptMaterial(value, macros) {
  if (typeof value === 'string') return dynamicPromptText(value)
    ? { fixed: '', dynamic: projectHostMacroValues(value, macros) }
    : { fixed: projectHostMacroValues(value, { user: macros.user, char: macros.char, persona: macros.persona }) };
  if (!value || typeof value !== 'object') return { fixed: value };
  const fixed = Array.isArray(value) ? [] : {}, dynamic = Array.isArray(value) ? [] : {};
  let changed = false;
  for (const [key, row] of Object.entries(value)) {
    const parts = splitPromptMaterial(row, macros);
    fixed[key] = parts.fixed;
    if (parts.dynamic !== undefined) { dynamic[key] = parts.dynamic; changed = true; }
    else if (Array.isArray(value)) dynamic[key] = null;
  }
  return { fixed, ...(changed ? { dynamic } : {}) };
}

export function staticWorldbookEntry(row) {
  const fields = { ...row, ...row.extensions };
  const floatingDynamicDepth = row.constant !== true
    && ['at_depth', 'atDepth', 4].includes(fields.position)
    && Number(fields.depth) >= 2 && Number(fields.depth) <= 4;
  return row.enabled !== false && !row.disabled && !row.disable &&
    !floatingDynamicDepth &&
    !dynamicPromptText(row.content ?? row.text) && !dynamicPromptText(row.comment ?? row.title) &&
    !/@@|<script\b|```\s*(?:javascript|js|typescript|ts|ejs)\b|\[(?:mvu_update|GENERATE:|RENDER:|Preprocessing)|<\/?(?:UpdateVariable|JSONPatch)\b/iu.test((row.content ?? row.text ?? '') + '\n' + (row.comment ?? row.title ?? '')) &&
    !fields.dynamic && !['dynamic', 'runtime'].includes(fields.tavern_channel ?? fields.channel);
}

/** An authored anchor, current state or explicit timing belongs to this invocation, not to replay. */
export function liveWorldbookEntry(row, { groupIsCategory, invocationAnchors } = {}) {
  const fields = { ...row, ...row?.extensions };
  if (groupIsCategory && !Object.hasOwn(row.extensions ?? {}, 'group')) delete fields.group;
  return invocationAnchors?.has(row.id) ||
    (fields.tavern_channel ?? fields.channel) === 'tail' ||
    ['cooldown', 'sticky', 'delay', 'group', 'vectorized', 'delay_until_recursion', 'delayUntilRecursion'].some(key => !!fields[key]) ||
    fields.useProbability !== false && fields.use_probability !== false && (fields.probability ?? 100) !== 100;
}

// A historical read can stand for a current entry only under the original
// author's timing and visibility rules, even on a normalized import.
export function staticReceiptEntry(corpus, { id, title }) {
  const entry = corpus.byId.get(id);
  if (!entry || !title || entry.title !== title || title.includes('{{') || entry.text.includes('{{')) return;
  const original = corpus.originals?.get(id) ?? entry;
  if (staticWorldbookEntry(original) && !liveWorldbookEntry(original, corpus)) return entry;
}

export function fixedWorldbookEntry(row) {
  return row.constant === true && staticWorldbookEntry(row) && !liveWorldbookEntry(row);
}

/** Group only by source and category marks actually present in the author's titles. */
export function publicSettingDirectory(pack, lore) {
  const originals = new Map((pack.stCompatibility?.worldbook.entries ?? []).map(row => [row.id, row]));
  const groups = new Map();
  for (const row of lore.filter(row => !row.constant)) {
    const original = originals.get(row.id), title = original?.comment || row.title;
    const category = title.match(/^(?:【[^】]+】|\[[^\]]+\])/u)?.[0];
    const source = original?.world ?? pack.stCompatibility?.worldbook.name ?? pack.title;
    const key = JSON.stringify([source, category]);
    if (!groups.has(key)) groups.set(key, { source, ...(category ? { title: category } : {}), items: [] });
    groups.get(key).items.push({ id: row.id, title, keywords: row.keywords, ...(row.agentHint ? { agentHint: row.agentHint } : {}) });
  }
  return { entryCount: lore.filter(row => !row.constant).length, groups: [...groups.values()] };
}

export function promptSettingDirectory(directory, items = directory.items.filter(row => row.deferred)) {
  return { entryCount: directory.entryCount,
    items,
    required_entries: directory.required_entries, cooling_entries: directory.cooling_entries,
    ...(items.length ? { instruction: directory.instruction } : {}) };
}

/** Keep the original late emphasis without sending its body twice. */
export function staticProtocolAnchor(entries, originals) {
  const late = new Set(['at_depth', 'assistant_top', 'user_top', 4]);
  const names = entries.flatMap(row => {
    const original = originals.get(row.id) ?? row, fields = { ...original, ...original.extensions };
    const title = original.comment || original.title || row.title || row.id;
    return late.has(fields.position ?? original.placement) &&
      /输出|格式|协议|状态|叙事|文风|写作|规范|output|format|protocol|status|narrative|style|mvu/iu.test(title + '\n' + (original.content ?? original.text ?? '')) ? [title] : [];
  });
  if (!names.length) return '';
  let content = '按前缀条目';
  const ending = '的原格式与规范输出。';
  for (const name of [...new Set(names)]) {
    const candidate = content + (content === '按前缀条目' ? '：' : '、') + name;
    if (Buffer.byteLength(candidate + ending) <= 200) content = candidate;
  }
  if (content === '按前缀条目') {
    content += '：';
    for (const char of names[0]) {
      if (Buffer.byteLength(content + char + '…' + ending) > 200) break;
      content += char;
    }
    content += '…';
  }
  return content + ending;
}

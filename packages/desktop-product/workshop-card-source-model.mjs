// Projected from this project's original worldbook/regex/template draft models.
// Shared by the author host and content browser; keeps complete raw containers without a runtime engine dependency.
import { writeWorldbookFields } from './workshop-worldbook-fields.mjs';
import { legacyStorageKey } from '../compatibility/legacy-template-namespace.mjs';
const read = (value, path) => path.reduce((node, key) => node?.[key], value);
const baseOf = card => card.data && typeof card.data === 'object' ? ['data'] : [];
export const legacyUiTemplateKey = legacyStorageKey('ui', 'templates');
export function originalUiTemplatePaths(card) {
  const base = baseOf(card), roots = base.length ? [base, []] : [[]], paths = [];
  const add = path => { if (Array.isArray(read(card, path))) paths.push(path); };
  for (const prefix of roots) for (const scope of [prefix, [...prefix, 'extensions']])
    for (const key of ['uiTemplates', 'ui_templates']) add([...scope, key]);
  // Preserve the existing primary source even for cards with both body and root declarations.
  for (const prefix of roots) add([...prefix, 'extensions', legacyUiTemplateKey]);
  return paths;
}
export function createSourceDraft(card) {
  let current = structuredClone(card);
  return { runtimeId: 'sillytavern', snapshot: () => ({ card: structuredClone(current) }), replaceSection({ path, value }) {
    const next = structuredClone(current); let node = next;
    for (const key of path.slice(0, -1)) node = node[key] ??= {};
    Object.defineProperty(node, path.at(-1), { value: structuredClone(value), enumerable: true, writable: true, configurable: true });
    current = next; return { card: structuredClone(current) };
  } };
}
export const readOriginalDraftSection = (snapshot, target, path) => structuredClone(read(snapshot[target], path));
function containers(card, names, nested, wrapped) {
  const base = baseOf(card), paths = [];
  for (const prefix of [base, []]) for (const scope of nested ? [prefix, [...prefix, 'extensions']] : [prefix])
    for (const name of names) {
      const path = [...scope, name];
      if (read(card, path) !== undefined && !paths.some(row => JSON.stringify(row) === JSON.stringify(path))) paths.push(path);
    }
  if (!paths.length) paths.push([...base, ...(nested ? ['extensions'] : []), names[0]]);
  return paths.map(path => {
    const value = read(card, path), entries = wrapped && value && !Array.isArray(value) ? value.entries : value ?? [];
    return { path, value, entries, wrapped: wrapped && !Array.isArray(value),
      error: !Array.isArray(entries) || entries.some(row => !row || typeof row !== 'object') ? '原容器不是对象条目数组，请在完整原文中核对' : null };
  });
}
export const describeOriginalWorldbooks = card => containers(card, ['character_book', 'worldbook', 'world_book', 'lorebook', 'worldInfo'], false, true);
export const describeOriginalRegexes = card => containers(card, ['regex_scripts', 'regexScripts', 'regex', 'regexes'], true, false);
const field = (entry, names, fallback) => {
  for (const key of names) {
    if (entry.extensions?.[key] != null) return { path: ['extensions', key], value: entry.extensions[key] };
    if (entry[key] != null) return { path: [key], value: entry[key] };
  }
  return { path: [names[0]], value: fallback };
};
export function describeWorldbookEntry(entry, index) {
  const fields = { content: field(entry, ['content'], ''), title: field(entry, ['comment', 'title', 'name'], ''),
    keys: field(entry, ['keys', 'key'], []), secondary: field(entry, ['secondary_keys', 'keysecondary', 'secondaryKeywords'], []),
    position: field(entry, ['position'], 'before_char'), depth: field(entry, ['depth'], 4), scanDepth: field(entry, ['scan_depth', 'scanDepth'], null), constant: field(entry, ['constant'], false),
    enabled: field(entry, ['enabled'], true), disabled: field(entry, ['disable', 'disabled'], false),
    probability: field(entry, ['probability'], 100), useProbability: field(entry, ['useProbability', 'use_probability'], false) };
  return { title: String(fields.title.value || `未命名条目 ${index + 1}`), fields,
    constant: fields.constant.value === true || fields.constant.value === 'true' };
}
export function describeRegexEntry(entry, index) {
  const find = ['findRegex', 'regex', 'find'].find(key => entry[key] !== undefined) ?? 'findRegex';
  const replacement = ['replaceString', 'replacement', 'replace'].find(key => entry[key] !== undefined) ?? 'replaceString';
  const pattern = /^\/([\s\S]*)\/([^/\r\n]*)$/.exec(entry[find] ?? '');
  return { title: entry.scriptName || entry.name || `未命名正则 ${index + 1}`, flags: pattern?.[2] || entry.flags || '',
    fields: { name: { key: entry.scriptName !== undefined ? 'scriptName' : entry.name !== undefined ? 'name' : 'scriptName' },
      find: { key: find }, replacement: { key: replacement }, flags: { key: 'flags' } },
    enabled: !entry.disabled && entry.enabled !== false, placement: entry.placement ?? [],
    markdownOnly: !!entry.markdownOnly, promptOnly: !!entry.promptOnly };
}
function updateContainer(draft, list, { path, index }, update) {
  const card = draft.snapshot().card, all = list(card), selected = all.find(row => JSON.stringify(row.path) === JSON.stringify(path));
  if (!selected || selected.error || !selected.entries[index]) throw new Error(selected?.error ?? '条目不存在，请重新读取');
  const entries = structuredClone(selected.entries);
  entries[index] = update(entries[index]) ?? entries[index];
  const value = selected.wrapped ? { ...selected.value, entries } : entries;
  let snapshot;
  for (const row of all) if (JSON.stringify(row.value) === JSON.stringify(selected.value)) snapshot = draft.replaceSection({ path: row.path, value });
  return snapshot;
}
export function changeOriginalWorldbook(draft, input) {
  return updateContainer(draft, describeOriginalWorldbooks, input, entry => {
    if (['keys', 'secondary', 'enabled', 'disabled'].includes(input.key)) {
      const key = input.key === 'secondary' ? 'secondary_keys' : input.key;
      return writeWorldbookFields(entry, { [key]: input.value });
    }
    const model = describeWorldbookEntry(entry, input.index), property = model.fields[input.key === 'scan_depth' ? 'scanDepth' : input.key];
    if (!property) throw new Error('世界书字段不在编辑范围');
    const write = (path, value) => { let node = entry; for (const key of path.slice(0, -1)) node = node[key] ??= {}; node[path.at(-1)] = value; };
    let value = input.value;
    if (input.key === 'position' && typeof property.value === 'number' && typeof value === 'string') {
      const positions = ['before_char', 'after_char', 'global_note', 'global_note', 'at_depth'];
      if (positions.includes(value)) value = positions.indexOf(value);
    }
    write(property.path, value);
  });
}
export function changeOriginalRegex(draft, input) {
  return updateContainer(draft, describeOriginalRegexes, input, entry => {
    const model = describeRegexEntry(entry, input.index);
    if (input.key === 'find') entry[model.fields.find.key] = input.value;
    else if (input.key === 'replacement') entry[model.fields.replacement.key] = input.value;
    else if (input.key === 'flags') {
      const pattern = /^\/([\s\S]*)\/([^/\r\n]*)$/.exec(entry[model.fields.find.key] ?? '');
      entry.flags = input.value; if (pattern) entry[model.fields.find.key] = `/${pattern[1]}/${input.value}`;
    } else if (input.key === 'enabled') { entry.disabled = !input.value; if (Object.hasOwn(entry, 'enabled')) entry.enabled = input.value; }
    else if (['placement', 'markdownOnly', 'promptOnly'].includes(input.key)) entry[input.key] = input.value;
    else throw new Error('正则字段不在编辑范围');
  });
}

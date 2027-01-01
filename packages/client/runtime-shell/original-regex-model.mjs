import { originalCardBodyPath } from '../../runtime-adapters/native-editing/original-workshop-draft.mjs';
import { createCardCollectionEntry } from '../../runtime-adapters/native-editing/card-collection-entry/traditional.mjs';
import { runStRegexPhase } from '../../compatibility/st-compat/regex/index.mjs';
import { applyWorkshopRegex } from '../../compatibility/workshop-semantics.mjs';

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const read = (value, path) => path.reduce((node, key) => node?.[key], value);
const wrapped = value => typeof value === 'string' ? /^\/([\s\S]*)\/([^/\r\n]*)$/.exec(value) : null;
const field = (entry, names, fallback, truthy = false) => {
  const key = names.find(name => truthy ? Boolean(entry[name]) : entry[name] != null) ?? names[0];
  return { key, value: entry[key] ?? fallback };
};
export const regexPlacements = [[1, '用户输入'], [2, 'AI 输出'], [3, '斜杠命令'], [5, '世界书'], [6, '推理'], [0, '旧显示位置 · 仅原生']];

/** Enumerate full source containers, including unequal mirrors, never the mapped/skipped list. */
export function describeOriginalRegexes(card, runtimeId) {
  const base = originalCardBodyPath(card), paths = [];
  for (const prefix of [base, []]) for (const scope of [prefix, [...prefix, 'extensions']])
    for (const name of ['regex_scripts', 'regexScripts', 'regex', 'regexes']) {
      const path = [...scope, name];
      if (read(card, path) !== undefined && !paths.some(other => JSON.stringify(other) === JSON.stringify(path))) paths.push(path);
    }
  if (!paths.length) paths.push(runtimeId === 'sillytavern' ? [...base, 'extensions', 'regex_scripts'] : [...base, 'regexScripts']);
  return paths.map(path => {
    const value = read(card, path), entries = value ?? [];
    return { path, value, entries, error: !Array.isArray(entries) ? '原正则容器不是脚本数组，请在完整原文中核对。'
      : entries.some(entry => !object(entry)) ? '原正则容器含非对象脚本，请在完整原文中核对。' : null };
  });
}

export function describeRegexEntry(entry, index, runtimeId) {
  const st = runtimeId === 'sillytavern';
  const find = field(entry, st ? ['findRegex'] : ['regex', 'findRegex'], '', !st);
  const replacement = field(entry, st ? ['replaceString'] : ['replacement', 'replaceString'], '', !st);
  const flags = field(entry, st ? ['flags'] : ['flags', 'regexFlags'], st ? '' : 'g', !st), pattern = wrapped(find.value);
  const name = field(entry, st ? ['scriptName', 'name'] : ['name', 'scriptName'], '');
  const effectiveFlags = pattern ? pattern[2] || (st ? flags.value : entry.regexFlags || 'g') : flags.value;
  return { title: name.value || `未命名正则 ${index + 1}`, fields: { name, find, replacement, flags }, flags: effectiveFlags,
    enabled: st ? !entry.disabled && entry.enabled !== false : entry.disabled === undefined ? entry.enabled !== false : !entry.disabled,
    markdownOnly: Boolean(entry.markdownOnly), promptOnly: Boolean(entry.promptOnly),
    placement: Array.isArray(entry.placement) ? entry.placement : st ? [] : [1, 2],
    minDepth: entry.minDepth ?? '', maxDepth: entry.maxDepth ?? '', missingFind: typeof find.value !== 'string' || !find.value };
}

/** One raw property edit; every other property stays attached to its original container. */
export function changeOriginalRegex(draft, { path, index, key, value, action = 'edit' }) {
  const card = draft.snapshot().card, containers = describeOriginalRegexes(card, draft.runtimeId);
  const container = containers.find(row => JSON.stringify(row.path) === JSON.stringify(path));
  if (!container || container.error) throw new Error(container?.error ?? '正则容器已变化，请重新打开当前脚本。');
  const entries = structuredClone(container.entries);
  if (action === 'add') {
    const entry = createCardCollectionEntry({ runtimeId: 'sillytavern', fieldId: 'regex', existingValue: entries });
    if (draft.runtimeId === 'sillytavern') { entry.scriptName = '新正则脚本'; entry.placement = [2]; }
    else { entry.name = '新正则脚本'; entry.regex = ''; entry.replacement = ''; entry.flags = 'g'; entry.enabled = true; entry.placement = [1, 2]; }
    entries.push(entry);
  } else {
    if (!entries[index]) throw new Error('当前正则脚本已移除。');
    if (action === 'remove') entries.splice(index, 1);
    else {
      const entry = entries[index], row = describeRegexEntry(entry, index, draft.runtimeId);
      if (key === 'enabled') {
        if (draft.runtimeId === 'sillytavern' || Object.hasOwn(entry, 'disabled')) entry.disabled = !value;
        if (draft.runtimeId !== 'sillytavern' || Object.hasOwn(entry, 'enabled')) entry.enabled = value;
      } else if (key === 'flags') {
        const pattern = wrapped(row.fields.find.value);
        entry[row.fields.flags.key] = value;
        if (pattern) entry[row.fields.find.key] = `/${pattern[1]}/${value}`;
      } else if (row.fields[key]) entry[row.fields[key].key] = value;
      else if (['markdownOnly', 'promptOnly', 'placement', 'minDepth', 'maxDepth'].includes(key)) entry[key] = value;
      else throw new Error('正则字段不在当前编辑范围。');
    }
  }
  let snapshot;
  for (const mirror of containers) if (JSON.stringify(mirror.value) === JSON.stringify(container.value))
    snapshot = draft.replaceSection({ path: mirror.path, value: entries });
  return snapshot;
}

/** Single-rule execution delegates matching, flags, substitutions and gates to the existing engine. */
export function previewOriginalRegex(entry, text, runtimeId, { phase = 'display', placement = 2, depth = 0 } = {}) {
  const row = describeRegexEntry(entry, 0, runtimeId), st = runtimeId === 'sillytavern';
  if (row.missingFind) return { text, matched: false, status: '这条不会被应用：缺少查找表达式' };
  if (!row.enabled) return { text, matched: false, status: '脚本已关闭' };
  const stage = st ? phase === 'raw' ? !row.markdownOnly && !row.promptOnly : phase === 'display' ? row.markdownOnly : row.promptOnly
    : phase !== 'raw' && (row.promptOnly && !row.markdownOnly) === (phase === 'prompt');
  if (!stage) return { text, matched: false, status: '当前阶段不适用' };
  if (!row.placement.includes(placement) || !st && ![1, 2].includes(placement)) return { text, matched: false, status: '当前位置不适用' };
  const minApplies = entry.minDepth != null && (st ? entry.minDepth >= -1 : true), maxApplies = entry.maxDepth != null && (st ? entry.maxDepth >= 0 : true);
  if (minApplies && depth < entry.minDepth || maxApplies && depth > entry.maxDepth) return { text, matched: false, status: '当前深度不适用' };
  try {
    const result = st ? runStRegexPhase(text, [entry], { phase, placement, depth })
      : applyWorkshopRegex(text, [entry], { channel: phase, role: placement === 1 ? 'user' : 'assistant', depth });
    const invalid = result.trace.find(trace => trace.disposition === 'invalid-regex');
    if (invalid) return { text: result.text, matched: false, error: invalid.error };
    return { ...result, status: result.matched ? '已命中' : st ? '未命中' : '未产生替换' };
  } catch (cause) {
    return { text, matched: false, error: `${cause.code ? `${cause.code}：` : ''}${cause.message}${cause.cause?.message ? ` · ${cause.cause.message}` : ''}` };
  }
}

import { describeOriginalCardContents } from '../client/runtime-shell/work-detail-contents.mjs';
import { describeOriginalWorldbooks, describeWorldbookEntry, describeOriginalRegexes, describeRegexEntry } from './workshop-card-source-model.mjs';
import { parseCardInitVariables } from '../compatibility/st-compat/card-formats.mjs';
import YAML from '../compatibility/st-compat/vendor/yaml.mjs';
import { isDeepStrictEqual } from 'node:util';
import { hostError } from './batch1-02-host-support.mjs';

export const CARD_INSPECTION_KINDS = ['basic', 'character', 'opening', 'worldbook', 'variable', 'regex', 'ui', 'system'];
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
export const sourceValue = (value, path) => path.reduce((node, key) => node?.[key], value);
export const sourcePath = path => path.reduce((text, key) => typeof key === 'number' ? `${text}[${key}]`
  : /^[A-Za-z_$][\w$]*$/.test(key) ? `${text}${text ? '.' : ''}${key}` : `${text}[${JSON.stringify(key)}]`, '');
const pointer = path => path.map(key => String(key).replaceAll('~', '~0').replaceAll('/', '~1')).join('/');
const address = (path, inner) => sourcePath(path) + (inner ? '#/' + pointer(inner) : '');

/** Parses only our JSON-field address syntax; never evaluates an author path as code. */
export function parseSourcePath(text) {
  if (typeof text !== 'string' || !text) throw hostError('CARD_BLOCK_PATH', '请提供自省接口返回的字段路径。');
  const path = []; let index = 0;
  while (index < text.length && text[index] !== '#') {
    if (text[index] === '.') { index++; continue; }
    if (text[index] === '[') {
      const token = /^\[(\d+|"(?:[^"\\]|\\.)*")\]/.exec(text.slice(index));
      if (!token) throw hostError('CARD_BLOCK_PATH', '方括号路径必须使用数组序号或 JSON 字符串。');
      path.push(token[1][0] === '"' ? JSON.parse(token[1]) : Number(token[1])); index += token[0].length;
    } else {
      const token = /^[A-Za-z_$][\w$]*/.exec(text.slice(index));
      if (!token) throw hostError('CARD_BLOCK_PATH', '字段路径格式无效。');
      path.push(token[0]); index += token[0].length;
    }
  }
  let inner;
  if (index < text.length) {
    if (!text.slice(index).startsWith('#/') || /~(?![01])/u.test(text.slice(index))) throw hostError('CARD_BLOCK_PATH', '编码字段须使用 RFC 6901 指针。');
    inner = text.slice(index + 2).split('/').map(key => key.replaceAll('~1', '/').replaceAll('~0', '~'));
  }
  if (address(path, inner) !== text) throw hostError('CARD_BLOCK_PATH', '请原样使用自省接口返回的规范路径。');
  return { path, inner };
}

/** Existing container descriptors supply raw locations; this layer adds a traversable API tree. */
export function inspectCardSource(card) {
  const base = object(card.data) ? ['data'] : object(card.character) ? ['character'] : [], body = sourceValue(card, base);
  const groups = Object.fromEntries(CARD_INSPECTION_KINDS.map(kind => [kind, []])), diagnostics = [];
  const diagnose = (code, path, message) => diagnostics.push({ code, path: sourcePath(path), message });
  const unique = paths => paths.filter((path, index) => paths.findIndex(other => isDeepStrictEqual(other, path)) === index);
  const scopes = unique([base, [...base, 'extensions'], [], ['extensions']]);
  const containers = names => unique(scopes.flatMap(path => names.map(key => [...path, key])))
    .filter(path => sourceValue(card, path) !== undefined);
  const node = (kind, path, label, editable = true, meta = {}, inner) => {
    const raw = sourceValue(card, path), value = inner ? sourceValue(meta.encoding === 'yaml' ? parseCardInitVariables(raw) : JSON.parse(raw), inner) : raw;
    return { blockId: `${kind}:${address(path, inner)}`, kind, label, path: address(path, inner), value: value === undefined ? null : structuredClone(value),
      editable, meta: { ...meta, present: value !== undefined }, children: [] };
  };
  const fields = (kind, path, labels, editable = true) => labels.map(([key, label]) => node(kind, [...path, key], label, editable));
  const rawChildren = (kind, path, value, editable, encoding, inner) => Object.entries(value ?? {}).map(([key, child]) => {
    const next = inner ? [...inner, key] : [...path, Array.isArray(value) ? Number(key) : key];
    const item = node(kind, inner ? path : next, key, editable, encoding ? { encoding } : {}, inner ? next : undefined);
    if (object(child) || Array.isArray(child)) item.children = rawChildren(kind, inner ? path : next, child, editable, encoding, inner ? next : undefined);
    return item;
  });
  const basic = node('basic', base, '基本信息', false);
  basic.value = null;
  basic.children = fields('basic', base, [['name', '名称'], ['description', '描述'], ['creator', '作者'], ['character_version', '版本'], ['tags', '标签'], ['creator_notes', '作者说明']]);
  groups.basic.push(basic);
  const characters = unique([[...base, 'characters'], ['characters']]).filter(path => Array.isArray(sourceValue(card, path)));
  const characterPaths = characters.length ? characters.flatMap(path => sourceValue(card, path).map((_, index) => [...path, index])) : [base];
  for (const path of characterPaths) {
    if (!object(sourceValue(card, path))) { diagnose('CARD_CHARACTER_SHAPE', path, '此角色不是对象，无法按字段编辑。'); continue; }
    const item = node('character', path, sourceValue(card, [...path, 'name']) || '未命名角色', false);
    item.value = null;
    item.children = fields('character', path, [['name', '名称'], ['description', '描述'], ['personality', '性格'], ['scenario', '场景'], ['first_mes', '首条消息'], ['mes_example', '示例对话']]); groups.character.push(item);
    if (sourceValue(card, [...path, 'first_mes']) !== undefined) groups.opening.push(node('opening', [...path, 'first_mes'], '首条开场'));
  }
  for (const path of unique([...containers(['alternate_greetings', 'alternateGreetings']), ...characterPaths.flatMap(path =>
    ['alternate_greetings', 'alternateGreetings'].filter(key => sourceValue(card, [...path, key]) !== undefined).map(key => [...path, key]))])) {
    const entries = sourceValue(card, path);
    if (!Array.isArray(entries)) { diagnose('CARD_OPENING_SHAPE', path, '备选开场不是数组。'); continue; }
    entries.forEach((_, index) => groups.opening.push(node('opening', [...path, index], `备选开场 ${index + 1}`)));
  }
  for (const book of describeOriginalWorldbooks(card)) {
    if (book.error) { diagnose('CARD_WORLDBOOK_SHAPE', book.path, book.error); continue; }
    book.entries.forEach((entry, index) => {
      const path = [...book.path, ...(book.wrapped ? ['entries'] : []), index], description = describeWorldbookEntry(entry, index);
      const get = (names, fallback) => {
        for (const key of names) if (entry.extensions?.[key] !== undefined) return entry.extensions[key];
        for (const key of names) if (entry[key] !== undefined) return entry[key];
        return fallback;
      };
      const recursive = get(['recursive'], false) || get(['delay_until_recursion', 'delayUntilRecursion'], false) || get(['exclude_recursion', 'excludeRecursion'], true) === false;
      const item = node('worldbook', path, description.title, false, { entryIndex: index, entryId: entry.id ?? index, containerPath: sourcePath(book.path),
        keywords: description.fields.keys.value, secondaryKeywords: description.fields.secondary.value, constant: description.constant,
        probability: get(['probability'], 100), useProbability: get(['useProbability', 'use_probability'], true), position: description.fields.position.value,
        depth: description.fields.depth.value, recursive: Boolean(recursive), excludeRecursion: get(['exclude_recursion', 'excludeRecursion'], false),
        preventRecursion: get(['prevent_recursion', 'preventRecursion'], false), delayUntilRecursion: get(['delay_until_recursion', 'delayUntilRecursion'], false), group: get(['group'], '') });
      item.children = rawChildren('worldbook', path, entry, true); groups.worldbook.push(item);
    });
  }
  for (const container of describeOriginalRegexes(card)) {
    if (container.error) { diagnose('CARD_REGEX_SHAPE', container.path, container.error); continue; }
    container.entries.forEach((entry, index) => {
      const path = [...container.path, index], description = describeRegexEntry(entry, index);
      const item = node('regex', path, description.title, false, { find: entry[description.fields.find.key], replacement: entry[description.fields.replacement.key],
        flags: description.flags, scope: entry.scope, placement: entry.placement, markdownOnly: entry.markdownOnly, promptOnly: entry.promptOnly, enabled: description.enabled });
      item.children = rawChildren('regex', path, entry, true); groups.regex.push(item);
    });
  }
  const templatePaths = unique(scopes.flatMap(path => Object.keys(sourceValue(card, path) ?? {}).filter(key => {
    const normalized = key.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
    return normalized === 'ui_templates' || normalized.endsWith('_ui_templates');
  }).map(key => [...path, key])));
  for (const path of templatePaths) {
    const entries = sourceValue(card, path);
    if (!Array.isArray(entries)) { diagnose('CARD_UI_SHAPE', path, 'UI 模板不是数组。'); continue; }
    entries.forEach((entry, index) => {
      if (!object(entry)) { diagnose('CARD_UI_SHAPE', [...path, index], 'UI 模板不是对象。'); return; }
      const prefix = [...path, index], item = node('ui', prefix, entry.name ?? entry.id ?? `UI 模板 ${index + 1}`, false,
        { templateId: entry.id, bindings: entry.bindings ?? entry.binding, enabled: entry.enabled !== false && !entry.disabled });
      item.children = Object.keys(entry).map(key => node('ui', [...prefix, key], key, ['htmlTemplate', 'html', 'template', 'content'].includes(key)));
      groups.ui.push(item);
    });
  }
  const variableOwners = unique([...scopes, ...templatePaths.flatMap(path => (Array.isArray(sourceValue(card, path)) ? sourceValue(card, path) : []).map((_, index) => [...path, index])),
    ...scopes.map(path => [...path, 'mvu'])]);
  const schemas = variableOwners.flatMap(path => ['variableSchema', 'variable_schema', 'schema'].filter(key => sourceValue(card, [...path, key]) !== undefined && (key !== 'schema' || path.at(-1) === 'mvu')).map(key => [...path, key]));
  for (const path of schemas) {
    const raw = sourceValue(card, path); let value = raw, encoding;
    if (typeof raw === 'string') { try { value = JSON.parse(raw); encoding = 'json'; } catch { value = null; } }
    if (!object(value)) { groups.variable.push(node('variable', path, '变量声明原文', true, { source: 'variableSchema' })); continue; }
    const prefix = object(value.properties) ? ['properties'] : [], entries = sourceValue(value, prefix);
    for (const [key, declaration] of Object.entries(entries)) {
      if (!prefix.length && ['type', '$schema', 'required', 'items', 'additionalProperties'].includes(key)) continue;
      const inner = [...prefix, key], item = node('variable', encoding ? path : [...path, ...inner], key, !object(declaration),
        { source: path.at(-2) === 'mvu' ? 'MVU' : 'variableSchema', ...(encoding ? { encoding } : {}),
          type: declaration?.type, initial: declaration?.initialValue ?? declaration?.initial ?? declaration?.defaultValue ?? declaration?.default,
          updateRule: declaration?.updateRule ?? declaration?.updateRules ?? declaration?.update ?? declaration?.rules }, encoding ? inner : undefined);
      if (object(declaration)) item.children = rawChildren('variable', encoding ? path : [...path, ...inner], declaration, true, encoding, encoding ? inner : undefined);
      groups.variable.push(item);
    }
  }
  const initialPaths = unique(variableOwners.flatMap(path => ['initialVariableState', 'initial_variable_state', 'variables', 'stat_data'].filter(key => object(sourceValue(card, [...path, key]))).map(key => [...path, key])));
  for (const path of containers(['tavern_helper'])) {
    const helper = sourceValue(card, path);
    if (object(helper?.variables)) initialPaths.push([...path, 'variables']);
  }
  for (const path of unique(initialPaths)) for (const [key, value] of Object.entries(sourceValue(card, path))) {
    const item = node('variable', [...path, key], key, true, { source: 'MVU', initial: value, type: Array.isArray(value) ? 'array' : value === null ? 'null' : typeof value });
    if (object(value) || Array.isArray(value)) item.children = rawChildren('variable', [...path, key], value, true); groups.variable.push(item);
  }
  for (const entry of groups.worldbook) if (/\[initvar\]/iu.test(entry.label)) {
    const path = [...parseSourcePath(entry.path).path, 'content'];
    try {
      const variables = parseCardInitVariables(sourceValue(card, path));
      if (!object(variables)) { diagnose('CARD_INITVAR_SHAPE', path, 'InitVar 初始化需要对象。'); continue; }
      for (const [key, value] of Object.entries(variables)) {
        const item = node('variable', path, key, true, { source: 'InitVar', encoding: 'yaml', initial: value, type: Array.isArray(value) ? 'array' : value === null ? 'null' : typeof value }, [key]);
        if (object(value) || Array.isArray(value)) item.children = rawChildren('variable', path, value, true, 'yaml', [key]); groups.variable.push(item);
      }
    } catch (cause) { diagnose('CARD_INITVAR_PARSE', path, `InitVar 无法解析：${cause.message}`); }
  }
  const system = node('system', base, '系统提示与后置指令', false);
  system.value = null;
  system.children = fields('system', base, [['system_prompt', '系统提示'], ['post_history_instructions', '后置指令']]); groups.system.push(system);
  const known = new Set(['tavern_helper', 'regex_scripts', 'regexScripts', 'regex', 'regexes', 'variableSchema', 'variable_schema', 'mvu', 'initialVariableState', 'initial_variable_state', 'variables', 'stat_data']);
  for (const path of scopes.filter(path => path.at(-1) === 'extensions')) for (const key of Object.keys(sourceValue(card, path) ?? {})) {
    if (known.has(key) || templatePaths.some(template => isDeepStrictEqual(template, [...path, key]))) continue;
    diagnose('CARD_EXTENSION_UNKNOWN', [...path, key], '此扩展保留原文，只读展示；未声明专用编辑或预览行为。');
    groups.basic.push(node('basic', [...path, key], `扩展：${key}`, false, { extension: true }));
  }
  if (!body?.name) diagnose('CARD_NAME_MISSING', [...base, 'name'], '卡片没有名称。');
  if (!groups.opening.length) diagnose('CARD_OPENING_MISSING', [...base, 'first_mes'], '卡片没有开场。');
  let summary;
  try { summary = describeOriginalCardContents(card); } catch (cause) { diagnose('CARD_CONTENTS_INVALID', base, cause.message); }
  return { groups, diagnostics, summary, counts: Object.fromEntries(CARD_INSPECTION_KINDS.map(kind => [kind, groups[kind].length])) };
}

export function findCardBlock(model, path) {
  const visit = nodes => { for (const node of nodes) { if (node.path === path) return node; const found = visit(node.children); if (found) return found; } };
  return visit(Object.values(model.groups).flat());
}

export function applyCardBlockChanges(card, changes) {
  if (!Array.isArray(changes) || !changes.length) throw hostError('CARD_BLOCK_INPUT', '请提供要修改的字段路径与值。');
  const model = inspectCardSource(card), next = structuredClone(card);
  const write = (target, path, value) => {
    for (const key of path.slice(0, -1)) {
      if (!Object.hasOwn(target, key)) Object.defineProperty(target, key, { value: {}, enumerable: true, writable: true, configurable: true });
      target = target[key];
    }
    Object.defineProperty(target, path.at(-1), { value: structuredClone(value), enumerable: true, writable: true, configurable: true });
  };
  for (const change of changes) {
    const block = findCardBlock(model, change.path);
    if (!block?.editable) throw hostError('CARD_BLOCK_READONLY', '该路径不可编辑或已不在当前卡中，请重新自省。');
    const { path, inner } = parseSourcePath(change.path);
    if (inner) {
      const decoded = block.meta.encoding === 'yaml' ? YAML.parseDocument(sourceValue(next, path), { schema: 'core' }) : JSON.parse(sourceValue(next, path));
      if (block.meta.encoding === 'yaml') { decoded.setIn(inner, change.value); write(next, path, String(decoded)); }
      else { write(decoded, inner, change.value); write(next, path, JSON.stringify(decoded, null, 2)); }
    } else write(next, path, change.value);
  }
  return next;
}

import { compileStShellWorldbook } from '../compatibility/st-shell-session.mjs';
import { buildSeededStWorldbookPrompt } from '../compatibility/st-compat/worldbook/seeded-selection.mjs';
import { adaptDeclarativeWorldbookPositions } from '../compatibility/st-compat/declarative-worldbook-positions.mjs';
import { isWorkshopSource, resolveCardRuntimeFamily } from '../compatibility/clean-room-runtime-family.mjs';
import { mapCleanRoomCard } from '../compatibility/clean-room-card-mapper.mjs';
import { runStRegexPhase } from '../compatibility/st-compat/regex/index.mjs';
import { messageVariableMacros } from '../compatibility/st-compat/message-variable-macros.mjs';
import { compileLegacyWorkshopCard, renderLegacyWorkshopPanels, parseLegacyWorkshopUpdate } from '../compatibility/st-compat/legacy-workshop-card/index.mjs';
import { renderCardMarkdown, parseCardInitVariables } from '../compatibility/st-compat/card-formats.mjs';
import { staticDisplayControlDeclarations, stPublicSource } from '../compatibility/play-display-regex.mjs';
import { authorAssetSpans } from '../compatibility/html-author-panels.mjs';
import { selectStWorldbook } from '../compatibility/st-compat/worldbook/index.mjs';
import { discoverLegacyWorkshopProtocols } from '../compatibility/st-compat/legacy-workshop-card/updates.mjs';
import { parse } from '../compatibility/st-compat/vendor/acorn.mjs';
import { mvuLiteral } from '../compatibility/st-compat/mvu-commands.mjs';
import { mergeStVariables } from '../compatibility/st-shell-semantics.mjs';
import { statusBarIssues } from './workshop-status-bar.mjs';

export const OPENING_ACTION_CONTRACT = Object.freeze({ slot: 'first_mes', element: 'button',
  fill: { available: true, attribute: 'data-display-action', value: 'fill-draft', textAttribute: 'data-display-fill-text',
    effect: '只填入玩家输入框，不发送、不调用模型、不改变量' },
  send: { available: false, missing: '静态开场控件没有获授权的直接发送入口' } });

const originalError = error => ({ code: error.code ?? error.name, message: error.message,
  ...Object.fromEntries(Object.entries(error).filter(([key]) => !['code', 'message', 'stack'].includes(key))) });

const activeEntry = entry => entry.enabled !== false && !entry.disabled && !entry.disable;
const contextExcerpt = (text, match) => {
  const at = match.kind === 'text' ? text.toLowerCase().indexOf(match.resolvedKey.toLowerCase()) : 0;
  return text.slice(Math.max(0, at - 24), Math.max(0, at) + 96);
};

function cardTechTexts(data, book) {
  const texts = ['first_mes', 'description', 'personality', 'scenario', 'mes_example', 'system_prompt', 'post_history_instructions']
    .filter(field => typeof data[field] === 'string').map(field => ({ field, text: data[field] }));
  for (const [index, text] of (data.alternate_greetings ?? []).entries())
    if (typeof text === 'string') texts.push({ field: `alternate_greetings[${index}]`, text });
  if (typeof data.extensions?.depth_prompt?.prompt === 'string')
    texts.push({ field: 'extensions.depth_prompt.prompt', text: data.extensions.depth_prompt.prompt });
  for (const [entryIndex, entry] of book.entries.entries()) texts.push({ field: 'character_book',
    entryIndex, entryId: entry.id ?? entryIndex, text: entry.content ?? '' });
  return texts;
}

const initVarName = entry => [entry.name, entry.comment].some(name => typeof name === 'string' && /\[InitVar\]/i.test(name));
const initVarEntry = (entry, index) => ({ entryId: entry.id ?? index, entryIndex: index,
  name: entry.name ?? entry.comment ?? '', enabled: activeEntry(entry) });

function initVarContent(entry) {
  return entry.content.trim().replace(/^```(?:json5?|jsonc|yaml|yml)?\s*\r?\n([\s\S]*?)\r?\n```$/i, '$1');
}

/** Parse the original InitVar dialect without evaluating card code. */
function parseInitVar(entry) {
  const content = initVarContent(entry);
  if (/^[\[({]/.test(content)) return parseInitVarJson5(content);
  let yamlError;
  try {
    const value = parseCardInitVariables(content);
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch (error) { yamlError = error; }
  try { return parseInitVarJson5(content); }
  catch (error) { if (yamlError) throw yamlError; throw error; }
}

function parseInitVarJson5(content) {
  const program = parse('(' + content + '\n)', { ecmaVersion: 'latest', preserveParens: true });
  if (program.body.length !== 1 || program.body[0].type !== 'ExpressionStatement') throw new SyntaxError('[InitVar] 只能包含一份 JSON/JSON5 数据');
  const wrapper = program.body[0].expression;
  if (wrapper.type !== 'ParenthesizedExpression') throw new SyntaxError('[InitVar] 需要 JSON/JSON5 数据');
  const validateNode = node => {
    if (node?.type === 'Literal' && !node.regex && !node.bigint) return;
    if (node?.type === 'UnaryExpression' && ['-', '+'].includes(node.operator) &&
        node.argument.type === 'Literal' && typeof node.argument.value === 'number') return;
    if (node?.type === 'ArrayExpression') { node.elements.forEach(validateNode); return; }
    if (node?.type === 'ObjectExpression') {
      for (const property of node.properties) {
        if (property.type !== 'Property' || property.computed || property.method || property.kind !== 'init' ||
            !(property.key.type === 'Identifier' || property.key.type === 'Literal' && typeof property.key.value === 'string'))
          throw new SyntaxError('[InitVar] 对象须使用 JSON/JSON5 字段');
        validateNode(property.value);
      }
      return;
    }
    throw new SyntaxError('[InitVar] 只允许 JSON/JSON5 数据，不允许模板字符串、括号表达式或调用');
  };
  validateNode(wrapper.expression);
  const value = mvuLiteral(wrapper.expression);
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new SyntaxError('[InitVar] 根节点须为对象');
  return value;
}

const initVarPathKey = parts => (Array.isArray(parts) ? parts : String(parts ?? '').split('.')).join('\u0000');

function initVarPaths(value, prefix = [], paths = new Set()) {
  if (!value || typeof value !== 'object') return paths;
  if (Array.isArray(value)) {
    for (const [index, child] of value.entries()) {
      const path = [...prefix, String(index)];
      paths.add(initVarPathKey(path));
      initVarPaths(child, path, paths);
    }
    return paths;
  }
  for (const [key, child] of Object.entries(value)) {
    if (key.startsWith('$')) continue;
    const path = [...prefix, key];
    paths.add(initVarPathKey(path));
    initVarPaths(child, path, paths);
  }
  return paths;
}

function collectMvuInitialState(book) {
  const entries = [], issues = [];
  let effective = {};
  for (const [entryIndex, entry] of book.entries.entries()) {
    if (!initVarName(entry)) continue;
    const location = initVarEntry(entry, entryIndex);
    try {
      const value = parseInitVar(entry), declared = [...initVarPaths(value)];
      entries.push({ ...location, ok: true, paths: declared.map(path => path.split('\u0000').join('.')) });
      // Original owner merges entries in order; a later scalar/array root replaces the earlier subtree.
      effective = mergeStVariables(effective, value);
    } catch (error) {
      entries.push({ ...location, ok: false, error: originalError(error) });
      issues.push({ kind: 'mvu-initvar-json', entryId: location.entryId, entryIndex, error: originalError(error),
        message: '[InitVar] 正文不是合法 JSON/JSON5 数据；检查引号、逗号与括号，初值中不要写可执行表达式。' });
    }
  }
  const paths = entries.some(entry => entry.ok) ? initVarPaths(effective) : new Set();
  return { entries, paths, effective, present: entries.length > 0, parsed: entries.some(entry => entry.ok), issues };
}

function displayRules(data) {
  const rows = [];
  for (const [path, value] of [
    ['extensions.regex_scripts', data.extensions?.regex_scripts],
    ['extensions.regexScripts', data.extensions?.regexScripts],
    ['extensions.regex_scripts_global', data.extensions?.regex_scripts_global],
    ['regex_scripts', data.regex_scripts], ['regexScripts', data.regexScripts],
  ]) if (Array.isArray(value)) for (const [index, rule] of value.entries()) rows.push({ path, index, rule });
  return rows;
}

const isEnabledRule = rule => rule && rule.disabled !== true && rule.disable !== true && rule.enabled !== false;
const normalizePath = value => String(value ?? '').replace(/\[(\d+)\]/g, '.$1').replace(/^\/+/, '').split('/').filter(Boolean).join('.');

function variableReferencePath(text) {
  const result = [];
  for (const match of String(text ?? '').matchAll(/\{\{\s*get_message_variable::([^{}]+?)\s*\}\}/gi)) {
    const raw = match[1].trim();
    if (!raw) continue;
    if (!raw.startsWith('stat_data.')) {
      const bare = normalizePath(raw);
      if (bare && !bare.split('.')[0].startsWith('$')) result.push({ path: bare, missingPrefix: true, raw });
      continue;
    }
    const path = normalizePath(raw.slice('stat_data.'.length));
    if (path && !path.split('.')[0].startsWith('$')) result.push({ path, missingPrefix: false, raw });
  }
  return result;
}

/** Same template containers as compileLegacyWorkshopCard: uiTemplates / ui_templates plus extensions mirrors. */
function uiTemplateSources(data) {
  const sources = [];
  for (const name of ['uiTemplates', 'ui_templates']) if (Array.isArray(data[name])) sources.push({ path: name, rows: data[name] });
  if (Array.isArray(data.extensions?.uiTemplates)) sources.push({ path: 'extensions.uiTemplates', rows: data.extensions.uiTemplates });
  for (const [name, value] of Object.entries(data.extensions ?? {}))
    if (name !== 'uiTemplates' && /(?:^|_)ui_templates$/.test(name) && Array.isArray(value))
      sources.push({ path: 'extensions.' + name, rows: value });
  return sources;
}

function displayReferences(data, firstMes) {
  const rows = [];
  for (const ref of variableReferencePath(firstMes)) rows.push({ source: 'first_mes', field: 'first_mes', ...ref });
  for (const { path, index, rule } of displayRules(data)) {
    if (!isEnabledRule(rule)) continue;
    const ruleId = rule.id ?? rule.scriptName ?? 'regex-' + index;
    for (const text of [rule.replaceString, rule.findRegex, ...(Array.isArray(rule.trimStrings) ? rule.trimStrings : [])])
      for (const ref of variableReferencePath(text)) rows.push({ source: 'regex', field: path + '[' + index + ']',
        ruleId, ruleName: rule.scriptName ?? rule.name ?? '', ...ref });
  }
  const templates = uiTemplateSources(data).flatMap(({ path, rows }) => rows.map((row, index) => ({ row, index, path })));
  for (const { row, index, path } of templates) if (isEnabledRule(row)) {
    const text = [row.htmlTemplate, row.html, row.css].filter(value => typeof value === 'string').join('\n');
    for (const ref of variableReferencePath(text)) rows.push({ source: 'ui-template', field: path + '[' + index + ']',
      templateId: row.id ?? 'ui-template-' + index, ...ref });
  }
  return [...new Map(rows.map(row => [row.source + '\u0000' + row.field + '\u0000' + (row.ruleId ?? row.templateId ?? '') + '\u0000' + row.raw, row])).values()];
}

function pathExists(paths, path) {
  const parts = Array.isArray(path) ? path : normalizePath(path).split('.').filter(Boolean);
  return !parts.length || paths.has(initVarPathKey(parts));
}

function missingStaticPath(paths, path, { parent = false } = {}) {
  const parts = Array.isArray(path) ? path : normalizePath(path).split('.').filter(Boolean);
  if (!parts.length) return undefined;
  const target = parent && parts.length > 1 ? parts.slice(0, -1) : parts;
  return pathExists(paths, target) ? undefined : target.join('.');
}

function decodeJsonPointer(value) {
  return String(value ?? '').split('/').filter(Boolean).map(part => part.replace(/~1/g, '/').replace(/~0/g, '~'));
}


/** Read static path targets per JSON Patch operation; a nested value object never hides the outer path. */
function jsonPatchOperations(source) {
  const rows = [];
  const collect = operation => {
    const fields = {};
    for (const property of operation.properties ?? []) {
      if (property.type !== 'Property' || property.computed || property.kind !== 'init') continue;
      const key = property.key.type === 'Identifier' ? property.key.name
        : property.key.type === 'Literal' && typeof property.key.value === 'string' ? property.key.value : undefined;
      if (key !== 'op' && key !== 'path') continue;
      // Only a string literal is a static path target; a variable path stays dynamic and is not judged.
      const value = property.value.type === 'Literal' && typeof property.value.value === 'string' ? property.value.value
        : key === 'op' && property.value.type === 'Identifier' ? property.value.name : undefined;
      if (value !== undefined) fields[key] = value;
    }
    if (fields.path === undefined) return;
    const path = decodeJsonPointer(fields.path);
    if (!path.length) return;
    rows.push({ path, pathText: path.join('.'), parent: String(fields.op ?? '').toLowerCase() === 'add' });
  };
  try {
    const program = parse('(' + source + '\n)', { ecmaVersion: 'latest' });
    const expression = program.body[0]?.expression;
    const operations = expression?.type === 'ArrayExpression' ? expression.elements
      : expression?.type === 'ObjectExpression' ? [expression] : null;
    if (!operations) throw new SyntaxError('JSONPatch 须为操作数组');
    for (const operation of operations) if (operation?.type === 'ObjectExpression') collect(operation);
    return rows;
  } catch {
    // 非严格 JSON 的旧卡仍尽量读出静态 path；无法确认 op 时只核对根键，避免把新增叶误判为脱节。
    return [...String(source).matchAll(/["']?path["']?\s*:\s*(["'])([^"']+)\1/gi)].flatMap(match => {
      const path = decodeJsonPointer(match[2]);
      return path.length ? [{ path, pathText: path.join('.'), parent: true }] : [];
    });
  }
}

function updateReferences(texts) {
  const rows = [];
  for (const { text, field, entryIndex, entryId } of texts) {
    const location = { field, ...(entryIndex === undefined ? {} : { entryIndex, entryId }) };
    for (const match of text.matchAll(/_\.\s*(set|add|assign)\s*\(\s*(['"])(.*?)\2\s*(?=[,)])/gu)) {
      const path = normalizePath(match[3]);
      if (!path || /\$\{|\+/.test(match[3])) continue;
      rows.push({ ...location, dialect: '_.' + match[1], path: path.split('.'), pathText: path, parent: true });
    }
    for (const match of text.matchAll(/<JSONPatch\b[^>]*>([\s\S]*?)<\/JSONPatch\s*>/gi))
      for (const operation of jsonPatchOperations(match[1]))
        rows.push({ ...location, dialect: 'JSONPatch', ...operation });
  }
  return rows;
}

function hasUpdateRule(text) {
  return /<UpdateVariable\b|<Update\b|\[mvu_update\]/i.test(text) ||
    /_\.\s*(?:set|add|assign)\s*\(/u.test(text) || /<JSONPatch\b/i.test(text);
}

function statusPlaceholder(text) {
  return /<StatusPlaceHolderImpl\s*\/?>/i.test(text);
}

function isReplyDisplay(rule) {
  return isEnabledRule(rule) && rule.markdownOnly === true &&
    (!Array.isArray(rule.placement) || rule.placement.includes(2));
}

// A literal in a script, an attribute, or a comment is not an opening status slot.
function statusSlots(text) {
  if (!statusPlaceholder(text)) return [];
  return authorAssetSpans(text).filter(({ start, end }) => /^<StatusPlaceHolderImpl\s*\/?>$/i.test(text.slice(start, end)));
}

function openingConsumesStatus(text, data, initial, slots, diagnostics) {
  // Reuse the importer's rule order, placement defaults and flags without mapping a second copy of the book.
  const declarations = source => Object.fromEntries(Object.entries(source ?? {}).filter(([key]) =>
    ['name', 'char_name', '角色名', 'regex_scripts', 'regexScripts', 'regex', 'regexes'].includes(key)));
  const { card } = mapCleanRoomCard({ input: { ...declarations(data), extensions: declarations(data.extensions) } });
  const rules = card.data.extensions.regex_scripts.filter(isEnabledRule);
  const options = { depth: 0, protectAuthorAssets: true, protectTemplateUpdates: true, includeReplacements: true,
    onRuleError: ({ kind, ruleId, code, phase }) => diagnostics.push({ kind, ruleId, code, phase }),
    macros: { user: '你', char: card.data.name, ...messageVariableMacros(rules, { stat_data: initial.effective }) } };
  // A raw deletion must not prove a display. A prompt-only rule never runs on this channel.
  const raw = runStRegexPhase(text, rules, { ...options, phase: 'raw', displayRaw: true });
  text = raw.text;
  let current = statusSlots(text);
  if (current.length < slots.length) return false;
  for (const rule of rules) {
    if (!isReplyDisplay(rule)) continue;
    const project = source => runStRegexPhase(source, [rule], { ...options, phase: 'display' });
    const next = project(text);
    if (!next.matched) continue;
    const remaining = statusSlots(next.text);
    if (remaining.length < current.length) {
      // Keep this step's real neighbours (including earlier rewrites). A generic tag matcher
      // would consume a tag with an unrelated name at the same position, too.
      const control = text.replace(/<StatusPlaceHolderImpl\s*\/?>/gi, unrelatedTag);
      const other = project(control).trace[0]?.matches ?? [];
      const edits = next.trace[0].matches;
      let proved = 0, index = 0, comparison = 0;
      for (const { start, end } of current) {
        while (edits[index]?.end <= start) index++;
        while (other[comparison]?.end <= start) comparison++;
        const edit = edits[index], generic = other[comparison];
        if (!edit || edit.start > start || edit.end < end || !edit.replacement.trim() || statusPlaceholder(edit.replacement)) continue;
        if (generic && generic.start <= start && generic.end >= end) continue;
        // Copying the surrounding punctuation while dropping the tag is still a deletion.
        if (edit.replacement === text.slice(edit.start, start) + text.slice(end, edit.end)) continue;
        proved++;
        index++; // One greedy match across two slots is not two proved replacements.
      }
      if (proved < current.length - remaining.length) return false;
    }
    current = remaining;
    text = next.text;
  }
  return !current.length;
}

function unrelatedTag(marker) {
  return marker.replace(/[A-Z]/g, 'X').replace(/[a-z]/g, 'x');
}

function regexConsumesPlaceholder(rule, marker) {
  if (!isReplyDisplay(rule)) return false;
  if (typeof rule.findRegex !== 'string' || !rule.findRegex.trim() || typeof rule.replaceString !== 'string' || !rule.replaceString.trim()) return false;
  let pattern = rule.findRegex, flags = String(rule.flags ?? '');
  if (pattern.startsWith('/')) {
    const end = pattern.lastIndexOf('/');
    if (end <= 0) return false;
    flags = pattern.slice(end + 1) || flags;
    pattern = pattern.slice(1, end);
  }
  let regex;
  try { regex = new RegExp(pattern, flags); }
  catch { return false; }
  // The match must consume the token, not append at its end or wrap every tag.
  if (regex.exec(marker)?.[0] !== marker) return false;
  regex.lastIndex = 0;
  const unrelated = unrelatedTag(marker);
  if (regex.exec(unrelated)?.[0] === unrelated) return false;
  regex.lastIndex = 0;
  const replacement = rule.replaceString.replace(/\{\{match\}\}|\$0(?!\d)/gi, () => '$&');
  const result = marker.replace(regex, replacement);
  return !!result.trim() && !statusPlaceholder(result);
}

// A panel may read message state directly without a text macro. Parse only
// executable script bodies; prose, comments and similarly named fields aren't reads.
function readsMessageState(html) {
  if (typeof html !== 'string' || !/getMvuData|stat_data/.test(html)) return false;
  const member = (node, name) => node?.type === 'MemberExpression' &&
    (node.computed ? node.property.value : node.property.name) === name;
  const globalRef = (node, name) => node?.name === name ||
    member(node, name) && ['window', 'self', 'globalThis'].includes(node.object.name);
  const messageRead = call => {
    if (call.type !== 'CallExpression') return false;
    if (globalRef(call.callee, 'getAllVariables')) return true;
    if (!globalRef(call.callee, 'getVariables')) return false;
    const [scope] = call.arguments;
    if (!scope) return true;
    return scope.type === 'ObjectExpression' && scope.properties.some(property =>
      !property.computed && (property.key?.name ?? property.key?.value) === 'type' && property.value?.value === 'message');
  };
  for (const { start, end } of authorAssetSpans(html)) {
    const script = /^<script\b((?:[^<>"']|"[^"]*"|'[^']*')*)>([\s\S]*?)<\/script\s*>$/i.exec(html.slice(start, end));
    if (!script || /\ssrc\s*=/i.test(script[1])) continue;
    const type = /\stype\s*=\s*["']?([^\s"'>]+)/i.exec(script[1])?.[1]?.toLowerCase();
    if (type && !/^(?:module|(?:text|application)\/(?:java|ecma)script)$/.test(type)) continue;
    let tree;
    try { tree = parse(script[2], { ecmaVersion: 'latest', sourceType: type === 'module' ? 'module' : 'script' }); }
    catch { continue; }
    const stack = [tree];
    while (stack.length) {
      const node = stack.pop();
      if (node.type === 'CallExpression' && member(node.callee, 'getMvuData') && globalRef(node.callee.object, 'Mvu')) return true;
      if (member(node, 'stat_data') && messageRead(node.object)) return true;
      for (const child of Object.values(node)) if (child && typeof child === 'object') stack.push(child);
    }
  }
  return false;
}

function hasStateDisplay(data, display, rules) {
  if (display.length || readsMessageState(data.first_mes)) return true;
  if (rules.some(({ rule }) => isReplyDisplay(rule) && readsMessageState(rule.replaceString))) return true;
  return uiTemplateSources(data).some(({ rows }) => rows.some(row => isEnabledRule(row) &&
    (readsMessageState(row.htmlTemplate) || readsMessageState(row.html))));
}

function crossCheckMvu(book, data, texts, initial, diagnostics, ordinarySt) {
  const issues = [];
  const display = displayReferences(data, data.first_mes ?? '');
  const activeBookTexts = [];
  for (const [entryIndex, entry] of book.entries.entries()) if (activeEntry(entry) && !initVarName(entry))
    activeBookTexts.push({ field: 'character_book', entryIndex, entryId: entry.id ?? entryIndex,
      entryName: entry.name ?? entry.comment ?? '', text: entry.content ?? '' });
  const examples = texts.filter(row => row.field === 'mes_example');
  const updates = updateReferences([...activeBookTexts, ...examples]);
  // MVU cards commonly mark the update entry in its name/comment title; path extraction still reads content only.
  const updateRules = activeBookTexts.filter(row => hasUpdateRule(row.entryName) || hasUpdateRule(row.text));
  const opening = ordinarySt && typeof data.first_mes === 'string' && statusPlaceholder(data.first_mes) &&
    !data.first_mes.includes('<%') ? stPublicSource(data.first_mes) : undefined;
  const slots = opening === undefined ? [] : statusSlots(opening);
  const declarations = [...examples, ...activeBookTexts];
  if (opening === undefined && typeof data.first_mes === 'string') declarations.unshift({ field: 'first_mes', text: data.first_mes });
  const placeholderTexts = declarations.filter(row => statusPlaceholder(row.text));
  const markers = new Set(placeholderTexts.flatMap(row => row.text.match(/<StatusPlaceHolderImpl\s*\/?>/gi)));
  if (slots.length) placeholderTexts.unshift({ field: 'first_mes', text: opening });
  const rules = displayRules(data);
  // Instructions can name the same token without the opening's neighbours. Test that spelling only once.
  for (const { start, end } of slots) markers.delete(opening.slice(start, end));
  if (!slots.length && !markers.size) markers.add('<StatusPlaceHolderImpl/>');
  const consumer = (!slots.length || openingConsumesStatus(opening, data, initial, slots, diagnostics)) &&
    [...markers].every(marker => rules.some(({ rule }) => regexConsumesPlaceholder(rule, marker)));
  for (const ref of display) if (initial.parsed) {
    if (ref.missingPrefix) {
      issues.push({
        kind: 'mvu-display-missing-stat-data',
        ...ref,
        message: `状态栏宏 {{get_message_variable::${ref.raw}}} 漏写了 stat_data. 前缀；原生 ST MVU 须写作 {{get_message_variable::stat_data.${ref.path}}}，否则运行时会显示为空。`,
      });
    } else if (!pathExists(initial.paths, ref.path)) {
      issues.push({
        kind: 'mvu-display-path',
        ...ref,
        message: '状态栏显示引用了 [InitVar] 中不存在的变量路径「' + ref.path + '」；核对根键与叶子拼写，或先补初始化。',
      });
    }
  }
  for (const ref of updates) if (initial.parsed) {
    const missing = missingStaticPath(initial.paths, ref.path, { parent: ref.parent });
    if (missing) issues.push({ kind: 'mvu-update-path', ...ref, missingPath: missing,
      message: '世界书更新写入了 [InitVar] 中不存在的静态路径「' + ref.pathText + '」；核对根键或先补初始化。' });
  }
  if (initial.parsed && !updateRules.length) {
    if (placeholderTexts.length || consumer || hasStateDisplay(data, display, rules)) issues.push({
      kind: 'mvu-init-no-update', paths: [...initial.paths].map(path => path.split('\u0000').join('.')),
      message: '变量只初始化不更新：有 [InitVar] 和状态栏显示，但没有启用中的世界书更新规则（<UpdateVariable> / <Update> / _.set / <JSONPatch> / [mvu_update]）。',
    });
    else {
      const bindings = data.extensions?.clean_room_mapping?.uiBindings;
      for (const binding of Array.isArray(bindings) ? bindings : []) {
        if (!binding?.bindings?.length || !rules.some(({ rule }) => isReplyDisplay(rule) &&
            rule.id === (binding.staticFallbackRuleId ?? binding.surfaceId) && rule.replaceString === binding.staticHtml)) continue;
        diagnostics.push({ kind: 'display-update-unverified', surfaceId: binding.surfaceId,
          message: '识别到导入面板的显示绑定。请在试玩中核对变更是否写入存档，并在下一轮继续生效。' });
      }
    }
  }
  if (placeholderTexts.length && !consumer) issues.push({
    kind: 'mvu-placeholder-no-consumer', placeholders: placeholderTexts.map(row => row.field),
    message: '状态栏占位符没有消费正则：<StatusPlaceHolderImpl/> 需要一条启用的 markdownOnly 显示正则实际匹配并替换它。',
  });
  if ((display.length > 0 || updateRules.length > 0 || placeholderTexts.length > 0) && !initial.present) {
    const misnamed = book.entries
      .map((entry, entryIndex) => ({ entryIndex, entryId: entry.id ?? entryIndex, name: entry.name ?? entry.comment ?? '' }))
      .filter(row => /initvar/i.test(row.name));
    issues.push({
      kind: 'mvu-initvar-missing',
      ...(misnamed.length ? { misnamedEntries: misnamed } : {}),
      message: misnamed.length
        ? `检测到 MVU 状态栏或更新规则，但缺少带方括号的 [InitVar] 条目（发现「${misnamed[0].name}」未带方括号）；请将初值条目名称改为包含 [InitVar]（如 "[InitVar] 初始变量"），否则游玩时不会扫描加载初值。`
        : '检测到 MVU 状态栏或更新规则（get_message_variable / UpdateVariable / StatusPlaceHolderImpl），但世界书缺少名称包含 [InitVar] 的初值条目；请补充一个 enabled:false 的 [InitVar] 初值条目。',
    });
  }
  return { mvu: initial.present, initialized: initial.parsed, entries: initial.entries, paths: [...initial.paths].map(path => path.split('\u0000').join('.')),
    displayReferences: display, updateReferences: updates, updateRules: updateRules.length,
    placeholders: placeholderTexts.map(row => row.field), placeholderConsumer: consumer, issues };
}
function validateUpdateProtocols(texts, issues) {
  const mvuTexts = texts.filter(row => /<\/?UpdateVariable\b/i.test(row.text));
  const payloads = [];
  for (const { text, ...location } of mvuTexts) {
    const stack = [];
    for (const match of text.matchAll(/<(\/?)(UpdateVariable)\b[^>]*>/gi)) {
      const name = match[2].toLowerCase();
      if (!match[1]) stack.push(name);
      else if (stack.pop() !== name) {
        stack.push('unmatched'); break;
      }
    }
    if (stack.length) issues.push({ kind: 'mvu-update-tag-unclosed', ...location,
      message: '<UpdateVariable>/<JSONPatch> 标签未闭合或嵌套顺序错误；补齐对应结束标签。' });
    for (const match of text.matchAll(/<UpdateVariable\b[^>]*>([\s\S]*?)<\/UpdateVariable\s*>/gi)) {
      payloads.push({ ...location, text: match[1] });
      const patches = [];
      for (const tag of match[1].matchAll(/<(\/?)(JSONPatch)\b[^>]*>/gi)) {
        if (!tag[1]) patches.push(tag[2]);
        else if (!patches.pop()) { patches.push('unmatched'); break; }
      }
      if (patches.length) issues.push({ kind: 'mvu-update-tag-unclosed', ...location,
        message: '<UpdateVariable> 内的 <JSONPatch> 标签未闭合；补齐对应结束标签。' });
    }
  }
  if (payloads.some(row => /_\s*\.\s*set\s*\(/u.test(row.text)) && payloads.some(row => /<JSONPatch\b/i.test(row.text)))
    issues.push({ kind: 'mvu-update-dialect-mixed', fields: payloads.map(({ text, ...location }) => location),
      message: '<UpdateVariable> 更新协议混写了 _.set 与 <JSONPatch>；整张卡选择一种方言，统一规则与示例。' });
  for (const { text, ...location } of texts) {
    if (!/<\/ui_template_updates\s*>/i.test(text)) continue;
    // 每个 <START> 是独立示例；代码围栏或行内代码外的教学说明不属于示例输出。
    for (const section of text.split(/<START>/i)) {
      const quoted = [...section.matchAll(/(`{3,}|~{3,})[^\r\n]*\r?\n([\s\S]*?)\r?\n\1|`([^`\r\n]+)`/g)];
      for (const match of section.matchAll(/<ui_template_updates\b[^>]*>[\s\S]*?<\/ui_template_updates\s*>/gi)) {
        const end = match.index + match[0].length;
        const quote = location.field === 'character_book'
          ? quoted.find(row => row.index <= match.index && row.index + row[0].length >= end) : undefined;
        const tail = quote ? (quote[2] ?? quote[3]).slice((quote[2] ?? quote[3]).indexOf(match[0]) + match[0].length) : section.slice(end);
        if (tail.trim()) issues.push({ kind: 'template-update-not-last', ...location, trailing: tail.trim(),
          message: '更新块须压在绝对末尾：按钮 HTML 和说明文字放在 <ui_template_updates> 之前，结束标签之后仅留空白。' });
      }
    }
  }
}

async function validateEjsTexts(result, texts, data, book) {
  const { createSandboxedEjsRenderer } = await import('../compatibility/st-compat/ejs-template-renderer.mjs');
  const renderer = createSandboxedEjsRenderer();
  const context = { variables: {}, variableScopes: { global: {}, initial: {}, local: {}, message: {} }, messages: [],
    worldbooks: [{ name: book.name ?? data.name ?? '', entries: book.entries }], user: '玩家', char: data.name ?? '',
    userName: '玩家', charName: data.name ?? '', assistantName: data.name ?? '' };
  result.ejs = [];
  for (const { text, ...location } of texts) {
    const locals = location.entryIndex === undefined ? context : { ...context,
      world_info: { ...book.entries[location.entryIndex], uid: book.entries[location.entryIndex].uid ?? location.entryId,
        world: book.name ?? data.name ?? '' } };
    const rendered = await renderer.render(text, locals, { destination: location.field.startsWith('first_mes') ||
      location.field.startsWith('alternate_greetings') ? 'display' : 'prompt' });
    result.ejs.push({ ...location, ok: rendered.ok, ...(rendered.ok ? { text: rendered.text } : { error: rendered.error }) });
    if (!rendered.ok) result.issues.push({ kind: 'ejs-error', ...location, error: rendered.error,
      message: rendered.error.code === 'ST_EJS_SYNTAX' ? 'EJS 语法错误：检查 <%/%>、引号与括号配对。'
        : rendered.error.code === 'ST_EJS_TIMEOUT' ? 'EJS 求值超时：移除死循环，缩减循环和重运算。'
          : 'EJS 首轮空状态求值失败：变量读取提供 defaults，并核对只读沙箱支持的 API。' });
  }
  result.passed = result.issues.length === 0;
  return result;
}

function diagnoseWorldbookKeys(book, data, diagnostics) {
  for (const [index, entry] of book.entries.entries()) {
    if (!activeEntry(entry) || entry.constant) continue;
    const ext = entry.extensions ?? {};
    if ((ext.use_regex ?? ext.useRegex ?? entry.use_regex ?? entry.useRegex) === true) continue;
    for (const key of entry.keys ?? []) if (typeof key === 'string' && /^\p{Script=Han}$/u.test(key.trim())) {
      diagnostics.push({ kind: 'worldbook-broad-key', entryId: entry.id ?? index, entryIndex: index, key,
        message: `单字键「${key}」可能命中无关句子。请核对同场景负例，必要时换成更具体的称谓、物件或行动短语。` });
    }
  }
  for (const field of ['first_mes', 'scenario']) {
    if (!data[field]) continue;
    const detectionTrace = [];
    try {
      // Diagnose lexical selection only; probability/group draws are not evidence of keyword quality.
      selectStWorldbook(book, [{ id: field, role: 'assistant', content: data[field] }], {
        macros: { user: '玩家', char: data.name ?? '' }, detectionTrace, selectProbabilityGroups: rows => rows,
      });
    } catch (error) {
      diagnostics.push({ kind: 'worldbook-context-error', field, error: originalError(error) });
    }
    for (const row of detectionTrace) if (row.reason === 'keyword' && !book.entries[row.entryIndex].constant) {
      diagnostics.push({ kind: 'worldbook-context-key', entryId: row.entryId, entryIndex: row.entryIndex, field,
        matchedKeys: row.matchedKeys, excerpts: row.matchedKeys.map(match => contextExcerpt(data[field], match)),
        message: '条件键已命中开场或核心场景；这次命中本身不判失败。请用同场景、不涉及本条内容的负例核对是否准常驻，并保留开场与前轮历史。' });
    }
  }
}

function validateTemplateProtocols(book, compiled, issues) {
  // 编译器只返回启用模板；协议前提是声明了可变字段，与卡型、玩法钩子或关系数值无关。
  const stateTemplates = compiled.templates.filter(template => template.fields.some(field => !field.readonly));
  if (!stateTemplates.length) return;
  const candidates = [], covered = new Set();
  for (const [index, entry] of book.entries.entries()) {
    const protocols = discoverLegacyWorkshopProtocols({ character_book: { entries: [{ ...entry, enabled: true }] } });
    if (!/<ui_template_updates\b/i.test(entry.content ?? '') && !protocols.length) continue;
    const candidate = { entryId: entry.id ?? index, entryIndex: index, enabled: activeEntry(entry), constant: !!entry.constant,
      position: entry.extensions?.position ?? entry.position, depth: entry.extensions?.depth ?? entry.depth,
      role: entry.extensions?.role ?? entry.role ?? 0 };
    candidates.push(candidate);
    if (!candidate.enabled || !candidate.constant || !['at_depth', 'atDepth', 4].includes(candidate.position) || candidate.depth !== 0) continue;
    const ext = entry.extensions ?? {};
    const useProbability = Object.hasOwn(ext, 'useProbability') ? ext.useProbability ?? true
      : entry.useProbability ?? entry.use_probability ?? true;
    const probability = Object.hasOwn(ext, 'probability') ? ext.probability ?? 100 : entry.probability ?? 100;
    if (useProbability && probability < 100) {
      issues.push({ kind: 'template-update-protocol-probability', entryId: candidate.entryId, probability,
        message: '每轮必需的状态更新协议会被当前概率规则跳过；将有效 probability 设为100，或明确 useProbability:false。' });
      continue;
    }
    try {
      const selected = selectStWorldbook({ entries: [entry] }, [], { selectProbabilityGroups: rows => rows });
      const rule = selected[0];
      if (!rule || rule.placement !== 'at_depth' || rule.depth !== 0 || rule.role !== 'system') continue;
      const parsed = parseLegacyWorkshopUpdate({ ...compiled, protocols }, entry.content);
      for (const template of stateTemplates) {
        const fields = new Set(parsed.updates.filter(row => row.templateId === template.id).map(row => row.field));
        for (const block of parsed.blocks) for (const target of block.targets ?? []) if (target.templateId === template.id)
          target.fields.forEach(field => fields.add(field));
        if (template.fields.filter(field => !field.readonly).every(field => fields.has(field.field))) {
          covered.add(template.id);
        }
      }
    } catch (error) {
      issues.push({ kind: 'template-update-protocol-error', entryId: candidate.entryId, entryIndex: index,
        error: originalError(error), message: '更新协议示例须能由当前状态解析器消费，模板 ID、字段与类型必须和声明一致。' });
    }
  }
  for (const template of stateTemplates) if (!covered.has(template.id)) {
    issues.push({ kind: 'template-update-protocol-missing', templateId: template.id, paths: template.sourcePaths, candidates,
      message: `状态模板「${template.id}」缺少可消费的启用常驻更新协议；同块提供 constant:true、enabled:true、position:'at_depth'、depth:0、role:'system' 的条目及包含该模板全部可变字段的更新示例，不能只写协议名称。` });
  }
}

const RANDOM_CACHE_BUST_RE = /\{\{\s*(?:random|pick|roll)\s*(?:::|:|\s)/i;
const CREATOR_NOTES_JARGON_RE = /<UpdateVariable\b|<JSONPatch\b|\bat_depth\b|\bdepth_prompt\b|\bregisterMvuSchema\b|\bselectiveLogic\b/i;
const CCV3_DECORATOR_RE = /^@@([a-z_]+)(?:\s+([^\r\n]*))?$/gim;
const EMBEDED_ASSET_RE = /\bembeded:\/\/[^\s"'`<>)]+/gi;
const SCHEMA_EXTERNAL_IMPORT_RE = /(?:^|\n)\s*import\s+(?:[\s\S]*?\s+from\s+)?['"][^'"]+['"]/;

function collectTavernHelperScripts(data) {
  const buckets = [
    data.extensions?.tavern_helper?.scripts,
    data.extensions?.tavernHelper?.scripts,
    data.tavern_helper?.scripts,
    data.tavernHelper?.scripts,
  ];
  const scripts = [];
  for (const list of buckets) {
    if (!Array.isArray(list)) continue;
    for (const [index, row] of list.entries()) {
      if (!row || typeof row !== 'object') continue;
      if (row.enabled === false || row.disabled === true) continue;
      const content = typeof row.content === 'string' ? row.content : typeof row.code === 'string' ? row.code : '';
      if (content) scripts.push({ index, id: row.id ?? row.name ?? `script-${index}`, name: row.name ?? '', content });
    }
  }
  return scripts;
}

// Aho–Corasick：按 UTF-16 码元匹配，和原来的 String.includes 一样。
// 每个键只需知道「没出现 / 只在原位置 i 出现 / 多处出现」，不展开每次命中。
function crossReferencedEntryIds(rows) {
  const targets = rows.filter(row => !(row.preventRec && row.excludeRec) && row.keys.length);
  if (targets.length < 3) return [];
  const root = { next: new Map() }, terminals = new Map();
  for (const row of targets) for (const key of row.keys) {
    if (terminals.has(key)) continue;
    let node = root;
    for (let i = 0; i < key.length; i++) {
      const char = key[i];
      if (!node.next.has(char)) node.next.set(char, { next: new Map() });
      node = node.next.get(char);
    }
    terminals.set(key, node);
  }
  const advance = (node, char) => {
    while (node !== root && !node.next.has(char)) node = node.suffix;
    return node.next.get(char) ?? root;
  };
  const queue = [root];
  for (const node of queue) for (const [char, child] of node.next) {
    child.suffix = node === root ? root : advance(node.suffix, char);
    queue.push(child);
  }
  const mention = (node, index) => {
    if (node.source === undefined) node.source = index;
    else if (node.source !== index) node.source = -1;
  };
  for (const { content, entryIndex } of rows) {
    let node = root;
    for (let i = 0; i < content.length; i++) {
      node = advance(node, content[i]);
      if (node !== root) mention(node, entryIndex);
    }
  }
  // 长词和未走完的前缀中也可能含有完整短词。从深到浅各合并一次。
  for (let i = queue.length - 1; i > 0; i--) {
    const node = queue[i];
    if (node.source !== undefined && node.suffix !== root) mention(node.suffix, node.source);
  }
  return targets.filter(row => row.keys.some(key => {
    const source = terminals.get(key).source;
    return source !== undefined && source !== row.entryIndex;
  })).map(row => row.entryId);
}

function diagnoseCrossEcoAndCache(book, data, issues, diagnostics) {
  // 1. CCv3 recognition (nickname, embeded:// assets, @@decorators)
  const nickname = typeof data.nickname === 'string' && data.nickname.trim() ? data.nickname.trim() : null;
  const embededRefs = new Set();
  const decorators = [];
  const scanEmbeded = text => {
    if (typeof text !== 'string') return;
    for (const m of text.matchAll(EMBEDED_ASSET_RE)) embededRefs.add(m[0]);
  };
  for (const field of ['description', 'personality', 'scenario', 'first_mes', 'mes_example', 'creator_notes']) scanEmbeded(data[field]);
  for (const text of data.alternate_greetings ?? []) scanEmbeded(text);

  // 2. Top-level static {{random}} cache-busting check
  for (const field of ['description', 'personality', 'scenario', 'system_prompt', 'post_history_instructions']) {
    if (typeof data[field] === 'string' && RANDOM_CACHE_BUST_RE.test(data[field])) {
      diagnostics.push({
        kind: 'prefix-cache-random-macro',
        field,
        message: `顶层静态字段 ${field} 含 {{random}}/{{pick}}/{{roll}} 宏，每轮跳变会击穿前缀缓存；请移至开场白或按需触发条目。`,
      });
    }
  }

  // 3. creator_notes industrial jargon check
  if (typeof data.creator_notes === 'string' && CREATOR_NOTES_JARGON_RE.test(data.creator_notes)) {
    diagnostics.push({
      kind: 'creator-notes-jargon',
      field: 'creator_notes',
      message: 'creator_notes 含内部协议或工业黑话（如 <UpdateVariable>/JSONPatch/at_depth/selectiveLogic）；建议只保留给玩家和作者看的自然说明。',
    });
  }

  // 4. Worldbook MVU [InitVar] enabled check, timing fields validation, CCv3 decorators & group recursion risk
  const activeConditional = [];
  for (const [index, entry] of book.entries.entries()) {
    const entryId = entry.id ?? index;
    const ext = entry.extensions ?? {};
    scanEmbeded(entry.content);
    if (typeof entry.content === 'string' && entry.content.includes('@@')) {
      for (const m of entry.content.matchAll(CCV3_DECORATOR_RE)) {
        decorators.push({ entryId, entryIndex: index, name: m[1].toLowerCase(), arg: (m[2] ?? '').trim() });
      }
    }
    if (initVarName(entry) && activeEntry(entry)) {
      diagnostics.push({
        kind: 'mvu-initvar-enabled',
        entryId,
        entryIndex: index,
        message: '[InitVar] 初值条目处于启用态（enabled:true）；MVU 开局会自动扫描禁用条目，请改为 enabled:false 避免白耗上下文并污染缓存。',
      });
    }
    if (activeEntry(entry) && entry.constant && typeof entry.content === 'string' && RANDOM_CACHE_BUST_RE.test(entry.content)) {
      diagnostics.push({
        kind: 'prefix-cache-random-macro',
        field: 'character_book',
        entryId,
        entryIndex: index,
        message: '常驻蓝灯世界书条目含 {{random}}/{{pick}}/{{roll}} 宏，每轮跳变会击穿前缀缓存。',
      });
    }
    for (const timingKey of ['sticky', 'cooldown', 'delay', 'group_weight']) {
      const rawVal = Object.hasOwn(ext, timingKey) ? ext[timingKey] : entry[timingKey];
      if (rawVal === undefined || rawVal === null) continue;
      if (typeof rawVal !== 'number' || !Number.isFinite(rawVal) || rawVal < 0) {
        issues.push({
          kind: 'worldbook-timing-invalid',
          entryId,
          entryIndex: index,
          field: timingKey,
          value: rawVal,
          message: `世界书条目门控参数 ${timingKey} 须为非负有限数值（当前为 ${String(rawVal)}）。`,
        });
      }
    }
    if (activeEntry(entry) && !entry.constant && !initVarName(entry)) {
      const preventRec = Boolean(ext.prevent_recursion ?? entry.prevent_recursion ?? entry.preventRecursion);
      const excludeRec = Boolean(ext.exclude_recursion ?? entry.exclude_recursion ?? entry.excludeRecursion);
      const keys = (entry.keys ?? []).filter(k => typeof k === 'string' && k.trim().length >= 2).map(k => k.trim());
      activeConditional.push({ entryId, entryIndex: index, keys, content: String(entry.content ?? ''), preventRec, excludeRec });
    }
  }

  // Group-cast recursion risk: >= 3 conditional entries cross-referencing each other's keys without Non-recursable
  if (activeConditional.length >= 3) {
    const risky = crossReferencedEntryIds(activeConditional);
    if (risky.length >= 3) {
      diagnostics.push({
        kind: 'worldbook-group-recursion-risk',
        entryIds: risky,
        message: `检测到 ${risky.length} 条按需条目互相包含彼此触发词但未锁 Non-recursable（prevent_recursion + exclude_recursion），群像对话易引发连锁全员炸包。`,
      });
    }
  }

  // 5. MVU schema.ts zero-import hard check
  for (const script of collectTavernHelperScripts(data)) {
    const looksLikeMvuSchema = /registerMvuSchema|\bschema(?:\.ts)?\b/i.test(`${script.name}\n${script.content}`);
    if (looksLikeMvuSchema && SCHEMA_EXTERNAL_IMPORT_RE.test(script.content)) {
      issues.push({
        kind: 'mvu-schema-external-import',
        scriptId: script.id,
        scriptName: script.name,
        message: `MVU Schema 脚本「${script.name || script.id}」包含外部 import 语句；酒馆助手沙箱已全局提供 z 与 registerMvuSchema，请移除所有外部 import。`,
      });
    }
  }

  return {
    spec: data.spec ?? (nickname || embededRefs.size || decorators.length ? 'chara_card_v3' : 'chara_card_v2'),
    nickname,
    embededRefs: [...embededRefs],
    decorators,
  };
}

/** Read-only composition of existing owners. No storage, session, model, or writer. */
export function validateCardTech(card, { worldbookCases = [], buttonRequirements = [] } = {}) {
  const issues = [], worldbook = [], templates = [], diagnostics = [];
  issues.push(...statusBarIssues('sillytavern', card));
  const data = card.data ?? card, family = resolveCardRuntimeFamily(card);
  const book = compileStShellWorldbook(card);
  const texts = cardTechTexts(data, book);
  validateUpdateProtocols(texts, issues);
  const initial = collectMvuInitialState(book);
  const mvuCrossCheck = crossCheckMvu(book, data, texts, initial, diagnostics, family === 'st-card' && !isWorkshopSource(card));
  issues.push(...initial.issues, ...mvuCrossCheck.issues);
  diagnoseWorldbookKeys(book, data, diagnostics);
  const ccv3 = diagnoseCrossEcoAndCache(book, data, issues, diagnostics);
  for (const test of worldbookCases) {
    const detectionTrace = [];
    const source = family === 'declarative-card' ? adaptDeclarativeWorldbookPositions(book, test.messages.length).book : book;
    try {
      const result = buildSeededStWorldbookPrompt({ book: source, history: test.messages, detectionTrace,
        selection: test.selection, macros: { user: '玩家', char: data.name ?? '' } });
      const entries = book.entries.map((entry, index) => {
        const scans = detectionTrace.filter(row => row.entryIndex === index), injected = result.trace.filter(row =>
          row.entryIndex === index && row.messageIndex != null && row.disposition !== 'not-injected');
        return { entryId: entry.id ?? index, entryIndex: index, scans, scanDepth: scans[0]?.scanDepth ?? null,
          scannedMessageIds: [...new Set(scans.flatMap(row => row.scannedMessageIds))],
          matchedKeys: scans.flatMap(row => row.matchedKeys), injected: injected.length > 0, injectionTrace: injected };
      });
      const matches = entries.filter(row => row.entryId === test.entryId);
      const target = matches.length === 1 ? matches[0] : undefined;
      if (matches.length > 1) issues.push({ kind: 'worldbook-entry-ambiguous', case: test.name, entryId: test.entryId,
        entryIndexes: matches.map(row => row.entryIndex), message: `世界书 ID ${test.entryId} 对应多条设定，请先修正重复编号再验证。` });
      else if (test.entryId !== undefined && !target) issues.push({ kind: 'worldbook-entry-missing', case: test.name, entryId: test.entryId });
      if (target && test.expectedInjected !== undefined && target.injected !== test.expectedInjected)
        issues.push({ kind: 'worldbook-injection-mismatch', case: test.name, entryId: target.entryId, expected: test.expectedInjected, actual: target.injected,
          ...(test.expectedInjected === false ? { matchedKeys: target.matchedKeys, scannedMessageIds: target.scannedMessageIds,
            message: '声明的不命中历史仍注入了本条；按 matchedKeys 和扫描消息删除无区分度的键或修正 scan_depth，不把条件条目改成常驻或停用来通过。' } : {}) });
      if (target && test.expectedScanDepth !== undefined && target.scanDepth !== test.expectedScanDepth)
        issues.push({ kind: 'worldbook-scan-depth-mismatch', case: test.name, entryId: target.entryId, expected: test.expectedScanDepth, actual: target.scanDepth });
      worldbook.push({ name: test.name, entries, trace: result.trace });
    } catch (error) { issues.push({ kind: 'worldbook-error', case: test.name, error: originalError(error) }); }
  }
  try {
    const compiled = compileLegacyWorkshopCard(card);
    validateTemplateProtocols(book, compiled, issues);
    for (const template of compiled.templates) {
      const unbound = [...template.html.matchAll(/\{\{\s*([^{}]+?)\s*\}\}/g)].map(match => match[1])
        .filter(name => !name.startsWith('get_message_variable::') && !Object.hasOwn(template.initial, name));
      for (const field of new Set(unbound)) issues.push({ kind: 'template-unbound-path', templateId: template.id, paths: template.sourcePaths, field });
      try {
        const rendered = renderLegacyWorkshopPanels({ ...compiled, templates: [template] });
        templates.push({ templateId: template.id, paths: template.sourcePaths, mounted: rendered.surfaces.length > 0,
          adaptationItems: rendered.adaptationItems });
        if (template.scripted && !template.panelBindings) issues.push({ kind: 'template-action-or-script-missing', templateId: template.id, paths: template.sourcePaths });
      } catch (error) { issues.push({ kind: 'template-error', paths: template.sourcePaths, error: originalError(error) }); }
    }
  } catch (error) { issues.push({ kind: 'template-error', error: originalError(error) }); }
  const opening = staticDisplayControlDeclarations(renderCardMarkdown(data.first_mes ?? ''));
  for (const requirement of buttonRequirements) {
    const control = opening.controls.find(row => row.label === requirement.label && row.enabled && row.mountable);
    if (!control) issues.push({ kind: 'button-missing', label: requirement.label, slot: 'first_mes' });
    else if (requirement.action !== 'fill' || control.action !== 'fill-draft' || control.text !== requirement.text)
      issues.push({ kind: 'button-action-missing', label: requirement.label, requested: requirement.action,
        actual: control.action, text: control.text, missing: requirement.action === 'send' ? OPENING_ACTION_CONTRACT.send.missing : '缺少准确的 fill-draft 文本声明' });
  }
  const result = { passed: issues.length === 0, worldbook, templates, opening: { ...opening, actionContract: OPENING_ACTION_CONTRACT }, mvuCrossCheck, ccv3, issues, diagnostics };
  const ejsTexts = texts.filter(row => row.text.includes('<%'));
  return ejsTexts.length ? validateEjsTexts(result, ejsTexts, data, book) : result;
}

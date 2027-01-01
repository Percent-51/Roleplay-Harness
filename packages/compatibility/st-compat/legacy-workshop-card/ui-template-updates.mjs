import { mergeStVariables } from '../../st-shell-semantics.mjs';
import { assertLegacyWorkshopJson, legacyWorkshopError, validateLegacyWorkshopValue } from './variables.mjs';
import { protectedSpans } from '../../workshop-semantics.mjs';
import { parseLegacyWorkshopUpdateLines } from './update-lines.mjs';

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const semanticUpdateFields = new Set(['id', 'variables', 'field', 'fields', 'path', 'paths', 'target', 'targets', 'targetid', 'target_id',
  'template', 'templateid', 'template_id', 'op', 'operation', 'value', 'values', 'patch', 'delta', 'updates']);

/** Retain the author's envelope choice; variable storage remains with the caller. */
export function uiTemplateUpdateDialect(template) {
  const schema = template.variableSchema;
  const rules = typeof schema === 'string' ? schema : schema?._update_rules ?? '';
  return { directOnly: /(?:禁止|不要|不加|不用|不得).{0,40}(?:updates\/variables|id\/variables|外层包装)/u.test(rules) };
}

function blockEvidence(block) {
  return { rawBlock: block.rawBlock, rawBody: block.rawBody,
    templateSpan: { start: block.start, end: block.end } };
}

function updateError(code, reason, block, details = {}) {
  return legacyWorkshopError(code, `${reason}；更新块原文：${block.rawBlock}`, {
    ...details, ...blockEvidence(block),
  });
}

function targetPatches(value, templates, block, directOnly = false, namespaced = true) {
  const stateful = templates.filter(row => row.fields.length > 0);
  const soleTemplate = templates.length === 1 ? templates[0] : stateful.length === 1 ? stateful[0] : null;
  const sharedFlatTemplate = patch => !namespaced && object(patch) && Object.keys(patch).length
    ? [...stateful].sort((a, b) => b.fields.length - a.fields.length)
      .find(row => Object.keys(patch).every(key => row.fields.some(field => field.field === key))) ?? null
    : null;
  if (directOnly) {
    const target = soleTemplate ?? sharedFlatTemplate(value);
    if (!target)
      throw updateError('UI_TEMPLATE_UPDATE_PATH', '多个启用模板的更新块缺少明确模板 ID', block);
    return [{ template: target, patch: value }];
  }
  const directTarget = soleTemplate && object(value) && Object.keys(value).every(key =>
    soleTemplate.fields.some(field => field.field === key)) ? soleTemplate : sharedFlatTemplate(value);
  if (directTarget) return [{ template: directTarget, patch: value }];
  // 显式成员形状 {id, variables}（多模板协议的单个成员）语义唯一：id 指向具体模板。
  // 按成员解析而不是当变量 patch，否则 id/variables 会被报成"变量未声明"；未知 id
  // 由成员校验按原语义报 UI_TEMPLATE_UPDATE_PATH。成员形状与数组成员同一套判据：
  // 数组里允许的字符串说明字段（reason 等）在单个成员里同样允许，否则同一条更新
  // 放进数组能过、单独输出就报"变量未声明：id"。
  const memberShape = object(value) && Object.hasOwn(value, 'id') && Object.hasOwn(value, 'variables');
  const singleMember = memberShape &&
    Object.entries(value).every(([key, field]) => ['id', 'variables'].includes(key) ||
      (typeof field === 'string' && !semanticUpdateFields.has(key.toLowerCase())));
  if (memberShape && !singleMember)
    throw updateError('UI_TEMPLATE_UPDATE_FORMAT', '不认识的模板更新项，需要 {id,variables}', block);
  if (singleMember) value = [value];
  const envelope = object(value) && Object.hasOwn(value, 'updates');
  let rows;
  if (envelope) {
    if (Object.keys(value).length !== 1 || !Array.isArray(value.updates))
      throw updateError('UI_TEMPLATE_UPDATE_FORMAT', '不认识的 updates 包装，需要 updates 数组', block);
    rows = value.updates;
  } else if (Array.isArray(value)) rows = value;
  else if (object(value) && Object.keys(value).length && Object.keys(value).every(id => templates.some(row => row.id === id)))
    rows = Object.entries(value).map(([id, variables]) => ({ id, variables }));
  if (rows) return rows.map(row => {
    if (!object(row) || !object(row.variables) ||
      (Object.hasOwn(row, 'id') ? typeof row.id !== 'string' : !soleTemplate) ||
      Object.entries(row).some(([key, value]) => !['id', 'variables'].includes(key) &&
        (typeof value !== 'string' || semanticUpdateFields.has(key.toLowerCase()))))
      throw updateError('UI_TEMPLATE_UPDATE_FORMAT', '不认识的模板更新项，需要 {id,variables}', block);
    const templateId = Object.hasOwn(row, 'id') ? row.id : soleTemplate.id;
    const template = templates.find(template => template.id === templateId);
    if (!template) throw updateError('UI_TEMPLATE_UPDATE_PATH', `目标模板不存在或未启用：${templateId}`, block, { templateId });
    if (template.updateDialect?.directOnly)
      throw updateError('UI_TEMPLATE_UPDATE_FORMAT', `模板 ${templateId} 声明禁止外层包装，须直接输出变量对象`, block, { templateId });
    return { template, patch: row.variables };
  });
  if (!object(value)) throw updateError('UI_TEMPLATE_UPDATE_FORMAT', '更新块需要变量对象或显式模板更新数组', block);
  if (!soleTemplate)
    throw updateError('UI_TEMPLATE_UPDATE_PATH', '多个启用模板的更新块缺少明确模板 ID', block);
  return [{ template: soleTemplate, patch: value }];
}

// Produce an ordinary root patch so schema, readonly and audit checks stay shared.
function expandLeafPaths(template, current, patch, block) {
  const roots = Object.create(null);
  for (const [field, value] of Object.entries(patch)) {
    const parts = field.split('.'), root = parts[0];
    const invalid = () => { throw updateError('UI_TEMPLATE_UPDATE_PATH', '叶子路径无效或数组下标已失效：' + field,
      block, { templateId: template.id, field, path: parts }); };
    if (!template.fields.some(row => row.field === root) || !Object.hasOwn(current, root) ||
        parts.some(key => !key || ['__proto__', 'constructor', 'prototype'].includes(key))) invalid();
    if (!Object.hasOwn(roots, root)) roots[root] = structuredClone(current[root]);
    let parent = roots;
    for (const [index, key] of parts.entries()) {
      const last = index === parts.length - 1;
      if (Array.isArray(parent)) {
        if (!/^(0|[1-9][0-9]*)$/.test(key)) invalid();
        if (last && Number(key) === parent.length) {
          parent.push(structuredClone(value));
          break;
        }
      } else if (!object(parent)) invalid();
      if (!Object.hasOwn(parent, key)) invalid();
      const before = parent[key];
      if (!last) { parent = before; continue; }
      if (before !== null && typeof before === 'object' || value !== null && typeof value === 'object' ||
          before !== null && (value === null || typeof before !== typeof value)) invalid();
      parent[key] = value;
    }
  }
  return roots;
}

function checkPatch(template, current, patch, block, validateDictionary, path = []) {
  for (const [key, value] of Object.entries(patch)) {
    const parts = [...path, key], field = parts.join('.');
    if (!path.length && !template.fields.some(row => row.field === key)) {
      const pathLike = /[.\[\]]/.test(key);
      throw updateError(pathLike ? 'UI_TEMPLATE_UPDATE_PATH' : 'UI_TEMPLATE_UPDATE_UNDECLARED',
        pathLike ? `路径不匹配：${key}；须按原对象层级输出` : `变量未声明：${key}`, block, { templateId: template.id, field, path: parts });
    }
    if (!object(current) || !Object.hasOwn(current, key))
      throw updateError('UI_TEMPLATE_UPDATE_PATH', `路径不匹配：${field}`, block, { templateId: template.id, field, path: parts });
    if (object(value)) {
      const definition = !path.length && template.fields.find(row => row.field === key);
      if (current[key] === null && definition?.type === 'any') continue;
      if (!object(current[key])) throw updateError('UI_TEMPLATE_UPDATE_PATH', `路径不匹配：${field} 不是对象`, block, { templateId: template.id, field, path: parts });
      if (!validateDictionary?.(parts, current[key], value))
        checkPatch(template, current[key], value, block, validateDictionary, parts);
    }
  }
}

export function applyTemplatePatch(template, current, input, block, mergeVariables, updates, validateDictionary, expandObjectPaths) {
  const patch = template.updateDialect?.leafPaths ? expandLeafPaths(template, current, input, block) :
    expandObjectPaths ? expandObjectPaths(template, current, input, block) : input;
  checkPatch(template, current, patch, block, validateDictionary);
  const next = mergeVariables(current, patch, template);
  for (const key of Object.keys(patch)) {
    const definition = template.fields.find(row => row.field === key);
    try {
      validateLegacyWorkshopValue(definition, next[key]);
      if (definition.readonly && !same(next[key], definition.initial))
        throw legacyWorkshopError('LEGACY_WORKSHOP_READONLY', '固定变量不得更新', { field: key });
    } catch (error) {
      Object.assign(error, { ...blockEvidence(block), templateId: template.id });
      error.message += `；更新块原文：${block.rawBlock}`; throw error;
    }
    if (updates && (block.authorProtocolId || !same(current[key], next[key]))) updates.push({ templateId: template.id, field: key,
      before: structuredClone(current[key]), value: structuredClone(next[key]), source: 'author-rule',
      protocolId: block.protocolId, span: { start: block.start, end: block.end } });
  }
  return next;
}

// Reading a frame must not replay a patch. Share the exact same ranges,
// including incomplete or invalid blocks, with the authoritative consumer.
export function templateRanges(text, { streaming, protectExamples = false, lineFences = false }) {
  const blocks = [];
  let deferredAt = text.length;
  const protectedRanges = protectedSpans(text, { protectExamples, lineFences });
  for (const { start, end } of protectedRanges) {
    const rawBlock = text.slice(start, end);
    const opening = /^<ui_template_updates(?=\s|>)(?:"[^"]*"|'[^']*'|[^'"<>])*>/i.exec(rawBlock);
    if (!opening) continue;
    const closing = /<\/ui_template_updates\s*>$/i.exec(rawBlock);
    const rawBody = rawBlock.slice(opening[0].length, closing?.index);
    const block = { protocolId: 'json:ui_template_updates', source: 'author-rule', start, end, rawBody, rawBlock };
    if (!closing) return { blocks, protectedRanges, deferredAt: start, incomplete: block };
    blocks.push(block);
  }
  if (streaming) {
    const partial = /<[^<>]*$/u.exec(text);
    if (partial && ('<ui_template_updates>'.startsWith(partial[0].toLowerCase()) || /^<ui_template_updates\s/i.test(partial[0])) &&
        !protectedRanges.some(span => span.start <= partial.index && partial.index < span.end)) deferredAt = partial.index;
  }
  return { blocks, protectedRanges, deferredAt };
}

export function frameMessageText(text, streaming = false) {
  if (!streaming && !/<ui_template_updates(?=\s|>)/i.test(text)) return text;
  const { blocks, deferredAt } = templateRanges(text, { lineFences: true, streaming });
  let cursor = 0, visible = '';
  for (const block of blocks) { visible += text.slice(cursor, block.start); cursor = block.end; }
  return visible + text.slice(cursor, deferredAt);
}

// A line declared in a worldbook and the generic UI grammar share this decoder.
export function uiTemplateLineValues(rawValues, block) {
  try {
    const value = Object.fromEntries(Object.entries(rawValues).map(([key, raw]) => {
      try { return [key, JSON.parse(raw)]; }
      catch (error) {
        if (/^["\[{]/.test(raw)) throw error;
        return [key, raw];
      }
    }));
    assertLegacyWorkshopJson(value);
    return value;
  } catch (cause) {
    throw updateError('UI_TEMPLATE_UPDATE_FORMAT', '更新行的值不是有效 JSON', block, { cause });
  }
}

export function applyUiTemplateBlock(templates, block, candidate, updates, { namespaced = true,
  mergeVariables = mergeStVariables, onPatch, validateDictionary, expandObjectPaths, lineProtocol } = {}) {
  let value = block.values, directOnly = !!lineProtocol;
  if (!directOnly) {
    try { value = JSON.parse(block.rawBody); assertLegacyWorkshopJson(value); }
    catch (cause) {
      if (!(cause instanceof SyntaxError))
        throw updateError('UI_TEMPLATE_UPDATE_FORMAT', `更新块不是有效 JSON：${cause.message}`, block, { cause });
      try {
        value = uiTemplateLineValues(parseLegacyWorkshopUpdateLines(block.rawBody, block.protocolId), block);
        directOnly = true;
      } catch (lineCause) {
        throw updateError('UI_TEMPLATE_UPDATE_FORMAT', `更新块不是有效 JSON：${cause.message}`, block, { cause, lineCause });
      }
    }
  }
  if (directOnly) block.protocolId = 'kv:ui_template_updates';
  // Keep protocol-only fields in the evidence. A key declared nowhere still
  // goes through normal UI validation rather than silently disappearing.
  const input = lineProtocol ? Object.fromEntries(Object.entries(value).filter(([key]) =>
    !['delta', 'flags'].includes(key) && (!lineProtocol.fields.some(field => field.field === key) ||
      templates.some(template => template.fields.some(field => field.field === key))))) : value;
  const patches = lineProtocol && !Object.keys(input).length ? [] : targetPatches(input, templates, block, directOnly, namespaced);
  block.values = value; block.templateIds = patches.map(row => row.template.id);
  block.targets = patches.map(row => ({ templateId: row.template.id, fields: Object.keys(row.patch) }));
  for (const { template, patch: input } of patches) {
    const current = namespaced ? candidate[template.id] : candidate;
    if (!object(current)) throw updateError('UI_TEMPLATE_UPDATE_PATH', `状态缺少模板命名空间：${template.id}`, block, { templateId: template.id });
    const next = applyTemplatePatch(template, current, input, block, mergeVariables, updates, validateDictionary, expandObjectPaths);
    onPatch?.(input, template.id);
    if (namespaced) candidate[template.id] = next;
    else candidate = next;
  }
  return candidate;
}

export function checkUiTemplateTail(incomplete, streaming) {
  if (incomplete && !streaming) throw updateError('UI_TEMPLATE_UPDATE_FORMAT', '更新块未完整结束', incomplete);
}

/** Shared candidate consumer; namespaces and durable application belong to the existing hosts. */
export function consumeUiTemplateUpdates(templates, text, state, { streaming = false, namespaced = true, protectExamples = false,
  lineFences = false, mergeVariables = mergeStVariables, onPatch, validateDictionary, expandObjectPaths } = {}) {
  assertLegacyWorkshopJson(state);
  let candidate = structuredClone(state);
  const updates = [];
  const { blocks, deferredAt, incomplete } = templateRanges(text, { streaming, protectExamples, lineFences });
  const options = { namespaced, mergeVariables, onPatch, validateDictionary, expandObjectPaths };
  for (const block of blocks) candidate = applyUiTemplateBlock(templates, block, candidate, updates, options);
  checkUiTemplateTail(incomplete, streaming);
  return { source: 'author-rule', matched: blocks.length > 0, candidate, updates, blocks,
    deferred: text.slice(deferredAt), sourceText: text };
}

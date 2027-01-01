import { assertLegacyWorkshopJson, legacyWorkshopError, validateLegacyWorkshopValue } from './variables.mjs';
import { mergeStVariables } from '../../st-shell-semantics.mjs';
import { applyTemplatePatch, applyUiTemplateBlock, checkUiTemplateTail, templateRanges, uiTemplateLineValues } from './ui-template-updates.mjs';
import { parseLegacyWorkshopUpdateLines } from './update-lines.mjs';
const own = (value, key) => value != null && Object.hasOwn(value, key);

function protocolField(name, hint) {
  const definition = { field: name, type: 'string', source: 'author-rule' };
  if (/^\d+\s*至\s*\d+.*整数/.test(hint)) {
    const [minimum, maximum] = hint.match(/\d+/g).slice(0, 2).map(Number);
    Object.assign(definition, { type: 'integer', minimum, maximum });
  } else if (/^\d+$/.test(hint)) definition.type = 'integer';
  else if (/^true(?:\s*或\s*false)?$|^false$/.test(hint)) definition.type = 'boolean';
  else if (/^(?:YYYY-MM-DD|\d{4}-\d{2}-\d{2})$/.test(hint)) definition.format = 'date';
  else if (/^(?:HH:MM|\d{2}:\d{2})$/.test(hint)) definition.format = 'time';
  else if (/^Cxx$/.test(hint)) definition.pattern = '^C(?:0[1-9]|1[0-6])$';
  else if (/、|或/.test(hint) && !/当前|本轮|实际/.test(hint)) definition.enum = hint.split(/、|或/).map(row => row.trim());
  return definition;
}

/** Public machine templates only: never inspect HTML scripts or execute source. */
export function discoverLegacyWorkshopProtocols(data) {
  const texts = [];
  for (const [index, row] of (data.character_book?.entries ?? []).entries()) {
    if (row.enabled === false || row.disabled || row.disable) continue;
    texts.push({ text: row.content ?? '', path: `character_book.entries[${index}].content` });
  }
  const source = data.uiTemplates == null ? 'ui_templates' : 'uiTemplates';
  for (const [index, template] of (data[source] ?? []).entries()) {
    if (template.enabled === false || template.disabled) continue;
    const text = template.variableSchema?._update_rules;
    if (typeof text === 'string') texts.push({ text, path: `${source}[${index}].variableSchema._update_rules` });
  }
  const found = new Map();
  for (const { text, path } of texts) {
    const patterns = [
      { regex: /<([A-Za-z][\w-]*)>\s*\r?\n([^<>]*?)\r?\n<\/\1>/g, kind: 'xml' },
      { regex: /<<<([A-Z][A-Z0-9_]*)[ \t]*\r?\n([\s\S]*?)\r?\n>>>/g, kind: 'triple' },
    ];
    for (const { regex, kind } of patterns) for (const match of text.matchAll(regex)) {
      const lines = match[2].trim().split(/\r?\n/);
      if (!lines.length || lines.some(line => !/^[A-Za-z][\w]*=/.test(line))) continue;
      const fields = lines.map(line => { const at = line.indexOf('='); return protocolField(line.slice(0, at), line.slice(at + 1).trim()); });
      const name = match[1], id = `${kind}:${name}`;
      const existing = found.get(id);
      if (!existing) found.set(id, { id, name, kind, fields, source: 'author-rule', sourcePaths: [path] });
      else {
        existing.sourcePaths.push(path);
        // The fullest public machine template controls required lines; shorter duplicates are recorded.
        if (fields.length > existing.fields.length) existing.fields = fields;
      }
    }
  }
  return [...found.values()];
}

function parseTyped(raw, definition) {
  let value = raw;
  if (definition.type === 'boolean') {
    if (!['true', 'false'].includes(raw)) throw legacyWorkshopError('LEGACY_WORKSHOP_VALUE', '布尔状态须为true或false', { field: definition.field });
    value = raw === 'true';
  } else if (['integer', 'number'].includes(definition.type)) {
    if (!(definition.type === 'integer' ? /^-?\d+$/ : /^-?(?:\d+(?:\.\d+)?|\.\d+)$/).test(raw))
      throw legacyWorkshopError('LEGACY_WORKSHOP_VALUE', '数值状态格式无效', { field: definition.field });
    value = Number(raw);
  } else if (['array', 'object'].includes(definition.type)) {
    try { value = JSON.parse(raw); }
    catch (cause) { throw legacyWorkshopError('LEGACY_WORKSHOP_VALUE', '复合变量须为JSON', { field: definition.field, cause }); }
  }
  validateLegacyWorkshopValue(definition, value);
  if (definition.format === 'date') {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(raw) || !Number.isFinite(Date.parse(raw + 'T00:00:00Z')) || new Date(raw + 'T00:00:00Z').toISOString().slice(0, 10) !== raw)
      throw legacyWorkshopError('LEGACY_WORKSHOP_VALUE', '游戏日期无效', { field: definition.field });
  }
  if (definition.format === 'time' && !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(raw)) throw legacyWorkshopError('LEGACY_WORKSHOP_VALUE', '游戏时间无效', { field: definition.field });
  if (definition.pattern && !new RegExp(definition.pattern).test(raw)) throw legacyWorkshopError('LEGACY_WORKSHOP_VALUE', '状态编码无效', { field: definition.field });
  return value;
}

function assignField(state, template, definition, value) {
  if (definition.readonly && JSON.stringify(value) !== JSON.stringify(definition.initial))
    throw legacyWorkshopError('LEGACY_WORKSHOP_READONLY', '固定变量不得更新', { field: definition.field });
  validateLegacyWorkshopValue(definition, value);
  if (!state[template.id]) throw legacyWorkshopError('LEGACY_WORKSHOP_STATE', '状态缺少模板命名空间', { templateId: template.id });
  state[template.id][definition.field] = structuredClone(value);
}

// XML 和逐行协议是整字段赋值。模板补丁则必须重新展开原输入，不能沿用原结果中的兄弟值。
export function replayLegacyWorkshopUpdate(compiled, state, steps) {
  const candidate = structuredClone(state);
  for (const step of steps) {
    const template = compiled.templates.find(row => row.id === step.templateId);
    if (!template || !own(candidate, template.id)) throw legacyWorkshopError('LEGACY_WORKSHOP_STATE', '缺少原模板');
    if (own(step, 'patch')) {
      candidate[template.id] = applyTemplatePatch(template, candidate[template.id], step.patch, {}, mergeStVariables);
    } else {
      const definition = template.fields.find(row => row.field === step.field);
      if (!definition || ['delta', 'flags'].includes(step.field)) throw legacyWorkshopError('LEGACY_WORKSHOP_STATE', '缺少原字段');
      assignField(candidate, template, definition, step.value);
    }
  }
  return candidate;
}

function declaredValues(compiled, protocol, body, uiBlock) {
  const rawValues = parseLegacyWorkshopUpdateLines(body, protocol.id), values = {};
  const decoded = uiBlock && uiTemplateLineValues(rawValues, uiBlock);
  const raw = key => typeof decoded?.[key] === 'string' ? decoded[key] : rawValues[key];
  for (const definition of protocol.fields) {
    if (!own(rawValues, definition.field)) throw legacyWorkshopError('LEGACY_WORKSHOP_MISSING', '完整状态块缺少作者必需字段', { protocolId: protocol.id, field: definition.field });
    // A named UI variable has the most specific author type (e.g. unbounded day).
    const explicit = compiled.templates.flatMap(template => template.fields).find(row => row.field === definition.field);
    const effective = { ...definition, ...explicit };
    if (effective.enum?.some(value => typeof value === 'string' && value.includes('Cxx')) && raw('heroine_id'))
      effective.enum = effective.enum.map(value => value.replaceAll('Cxx', raw('heroine_id')));
    values[definition.field] = parseTyped(raw(definition.field), effective);
  }
  for (const [name, value] of Object.entries(rawValues)) if (!own(values, name)) {
    const explicit = compiled.templates.flatMap(template => template.fields).find(row => row.field === name);
    values[name] = explicit ? parseTyped(raw(name), explicit) : value;
  }
  return decoded ?? values;
}

export function parseLegacyWorkshopUpdate(compiled, text, state = compiled.initialState, { streaming = false, captureOperations = false } = {}) {
  if (typeof text !== 'string') throw legacyWorkshopError('LEGACY_WORKSHOP_UPDATE', '状态输入须为完整累计正文');
  assertLegacyWorkshopJson(state);
  const candidate = structuredClone(state), updates = [];
  const ui = templateRanges(text, { streaming });
  const blocks = [...ui.blocks];
  const steps = captureOperations && !streaming ? [] : undefined;
  let deferredAt = ui.deferredAt;
  // The UI scanner already recognizes tag case and attributes. Apply the
  // fullest line declaration once, regardless of the spelling in this reply.
  const isUi = protocol => protocol.kind === 'xml' && protocol.name.toLowerCase() === 'ui_template_updates';
  const lineProtocol = compiled.protocols.filter(isUi).sort((a, b) => b.fields.length - a.fields.length)[0];
  if (lineProtocol) {
    if (!streaming && ui.incomplete)
      throw legacyWorkshopError('LEGACY_WORKSHOP_INCOMPLETE', '状态块未完整结束', { protocolId: lineProtocol.id });
    for (const block of ui.blocks) {
      block.authorProtocolId = lineProtocol.id;
      block.values = declaredValues(compiled, lineProtocol, block.rawBody, block);
    }
  }
  // Ordinary XML tags have their own span too. Only the marker itself is
  // allowed, not a marker inside another tag, protected region or UI data.
  const hidden = (at, marker) => ui.protectedRanges.some(b =>
    b.start <= at && at < b.end && !(b.start === at && b.end === at + marker.length));
  for (const protocol of compiled.protocols) {
    if (isUi(protocol)) continue;
    const opening = protocol.kind === 'xml' ? `<${protocol.name}>` : `<<<${protocol.name}`;
    const closing = protocol.kind === 'xml' ? `</${protocol.name}>` : '>>>';
    let cursor = 0;
    while (true) {
      const start = text.indexOf(opening, cursor); if (start < 0) break;
      if (hidden(start, opening)) { cursor = start + opening.length; continue; }
      const bodyStart = start + opening.length, end = text.indexOf(closing, bodyStart);
      if (end < 0) {
        if (!streaming) throw legacyWorkshopError('LEGACY_WORKSHOP_INCOMPLETE', '状态块未完整结束', { protocolId: protocol.id });
        deferredAt = Math.min(deferredAt, start); break;
      }
      const values = declaredValues(compiled, protocol, text.slice(bodyStart, end));
      const block = { protocolId: protocol.id, source: 'author-rule', start, end: end + closing.length, values };
      blocks.push(block);
      cursor = block.end;
    }
    if (streaming) {
      const last = text.lastIndexOf('<');
      if (last >= 0 && opening.startsWith(text.slice(last)) && text.slice(last) !== opening && !hidden(last, opening)) deferredAt = Math.min(deferredAt, last);
      // Partial triple marker starts at the first of the terminal angle brackets.
      const marker = /<+[^<>]*$/.exec(text);
      if (marker && opening.startsWith(marker[0]) && !hidden(marker.index, opening)) deferredAt = Math.min(deferredAt, marker.index);
    }
  }
  blocks.sort((a, b) => a.start - b.start);
  const onPatch = steps && ((patch, templateId) => steps.push({ templateId, patch }));
  for (const block of blocks) {
    if (own(block, 'rawBody')) {
      applyUiTemplateBlock(compiled.templates, block, candidate, updates, { onPatch, lineProtocol });
      continue;
    }
    for (const template of compiled.templates) for (const definition of template.fields) {
      if (['delta', 'flags'].includes(definition.field) || !own(block.values, definition.field)) continue;
      const before = candidate[template.id]?.[definition.field];
      const value = block.values[definition.field];
      assignField(candidate, template, definition, value);
      steps?.push({ templateId: template.id, field: definition.field, value });
      updates.push({ templateId: template.id, field: definition.field, before, value, source: 'author-rule', protocolId: block.protocolId,
        span: { start: block.start, end: block.end } });
    }
  }
  checkUiTemplateTail(ui.incomplete, streaming);
  return { source: 'author-rule', matched: blocks.length > 0, candidate, updates, blocks,
    deferred: text.slice(deferredAt), sourceText: text, ...(steps && { steps }) };
}

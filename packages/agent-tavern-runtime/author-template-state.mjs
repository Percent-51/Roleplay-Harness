import { isDeepStrictEqual } from 'node:util';
import { cardTemplateSources } from '../compatibility/clean-room-card-mapper.mjs';
import { legacyStorageKey } from '../compatibility/legacy-template-namespace.mjs';
import { localizedSessionMirror } from '../compatibility/st-compat/session-template-mirror.mjs';
import { mainModelObjectUpdates } from '../compatibility/st-compat/main-model-object-rule.mjs';
import { compileLegacyWorkshopVariables } from '../compatibility/st-compat/legacy-workshop-card/variables.mjs';
import { uiTemplateUpdateDialect } from '../compatibility/st-compat/legacy-workshop-card/ui-template-updates.mjs';
import { failure, object } from './protocol.mjs';

const invalid = (message, details) => failure('AUTHOR_STATE_INVALID', message, details);
const extensionKey = legacyStorageKey('ui', 'templates');
const containers = ['uiTemplates', 'ui_templates', 'extensions.uiTemplates', 'extensions.ui_templates', 'extensions.' + extensionKey];

// Only AT's explicitly granted intake uses these addresses. The mapper also
// inventories loose aliases and wrappers; a mapped value is not a write grant.
export function grantedTemplateSource(original) {
  const body = original.data ?? original.character ?? original;
  const legacy = body.uiTemplates ?? body.extensions?.[extensionKey];
  if (object(legacy) && Object.values(legacy).some(row => row?.enabled !== false && !row?.disabled && row?.updateMode))
    throw invalid('原面板更新需要直接数组，不能按对象成员推断模板目标。');
  const groups = new Map(), other = new Set();
  for (const { template: row, direct, path } of cardTemplateSources(original)) {
    if (row.enabled === false || row.disabled) continue;
    const name = direct && (direct.extension ? 'extensions.' + direct.key : direct.key);
    if (!direct || direct.key.includes('.') || !containers.includes(name)) {
      other.add(path.slice(0, -1).reduce((value, key) => value[key], original));
      continue;
    }
    if (!groups.has(name)) groups.set(name, { rows: (direct.extension ? body.extensions : body)[direct.key], active: [] });
    const { index } = direct;
    groups.get(name).active.push({ row, index, sourcePath: path.slice(0, -1).join('.') + `[${index}]` });
  }
  const names = containers.filter(name => groups.has(name));
  if (!names.some(name => groups.get(name).active.some(({ row }) => row.updateMode))) return;
  const selected = groups.get(names[0]);
  const different = names.some(name => !isDeepStrictEqual(groups.get(name).rows, selected.rows));
  // The old reader displayed the body and updated from uiTemplates or the
  // exact legacy extension. Only this pair may differ by localized images.
  const localized = different && names.length === 2 && !other.size && names[1] === 'extensions.' + extensionKey &&
    selected.rows === (body.uiTemplates ?? body.ui_templates) && localizedSessionMirror(selected.rows, body.extensions[extensionKey]);
  if (different && !localized)
    throw invalid('多处原模板声明不一致，请先核对要使用的版本。', { containers: names });
  const extendsProtocol = !localized && !isDeepStrictEqual(legacy, selected.rows);
  if ([...other].some(rows => !isDeepStrictEqual(rows, selected.rows))) {
    // Keep existing mixed-source, flat imports intact. A newly recognized
    // container may not claim the mapper’s other panels as shared state.
    if (!extendsProtocol) return;
    throw invalid('另有来源不同的面板，不能确认原变量归属。', { container: names[0] });
  }
  if (extendsProtocol) for (const { row, sourcePath } of selected.active) {
    if (row.disable || !['merge', 'auto'].includes(row.updateMode) ||
        row.scope !== undefined && row.scope !== 'character' || !object(row.initialVariableState))
      throw invalid('原面板缺少明确的更新方式、人物作用域或模板初值。', { sourcePath });
  }
  // A passive copy may explain a mapper definition, never supply a target.
  const mirrors = [...names.map(name => groups.get(name).rows), ...other];
  return { ...selected, extendsProtocol, mirrors };
}

// Use the import mapper's container names, not substring matches against a
// template title. A separate active source must keep its old UI and values.
function hasOtherSources(root, rows) {
  if (!object(root)) return false;
  if (root.mvu?.schema || root.clean_room_mapping?.mvu) return true;
  for (const [key, value] of Object.entries(root)) {
    const name = key.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
    if (/(?:^|_)(?:variables|variable_state|initial_variable_state|stat_data|variable_definitions|variable_descriptions|variable_schema)$/.test(name)) return true;
    if (!/(?:^|_)(?:ui_templates?|status_templates)$/.test(name) || value == null || value === rows) continue;
    if (Array.isArray(value) && value.every(row => row?.enabled === false || row?.disabled === true)) continue;
    if (!isDeepStrictEqual(value, rows)) return true;
  }
  return false;
}

// A mapper may already have flattened homonyms, and its adaptation list need not
// include a working static template. Bind the UI and state from the same rows.
export function independentTemplateSources(original, initialData, groupInitial, selected) {
  if (!selected) return;
  const source = original.data ?? original.character ?? original;
  const { active, rows } = selected;
  if (active.length < 2 || !active.every(({ row }) => ['merge', 'auto'].includes(row.updateMode) &&
    (row.scope === undefined || row.scope === 'character') && object(row.initialVariableState))) return;
  // A separate root protocol or opening initializer isn't a set of panel-local
  // declarations. Never discard or reinterpret it to make the templates fit.
  if (initialData.sources.some(path => path.startsWith('character_book.')) ||
      initialData.openingStates.some(row => row.state !== undefined) || groupInitial.some(row => row.state !== undefined)) return;
  for (const root of new Set([source, source.extensions, original, original.extensions]))
    if (hasOtherSources(root, rows)) return;
  validateTemplateIds(active);
  return active;
}

// A text schema and a book entry can agree while another importer has
// supplied the values. Only the explicitly selected panel may own this table.
export function mainModelGrant(original, selected, initialData, groupInitial) {
  if (!selected?.active.some(({ row }) => row.updateMode === 'mainModel')) return;
  const source = original.data ?? original.character ?? original;
  const candidate = mainModelObjectUpdates(original, source.character_book?.entries);
  const [item] = selected.active;
  if (!candidate || candidate.updateSource !== item.row || selected.mirrors.length !== 1 ||
      [source, source.extensions, original, original.extensions].some(root => hasOtherSources(root, selected.rows)) ||
      typeof source.first_mes !== 'string' || !source.first_mes.trim() || initialData.openingStates.length !== 1 ||
      initialData.openingStates[0].state !== undefined || initialData.errors.length || groupInitial.length ||
      !isDeepStrictEqual(initialData.sources, [item.sourcePath + '.initialVariableState']) ||
      !isDeepStrictEqual(initialData.initial, item.row.initialVariableState))
    throw invalid('原主笔单表需要同源的面板初值、唯一的默认开场和本地常驻原条。');
  validateTemplateIds(selected.active);
  return candidate.objectRule;
}

function validateTemplateIds(active) {
  const ids = new Set();
  for (const { row, sourcePath } of active) {
    if (typeof row.id !== 'string' || !row.id.trim() || ids.has(row.id) || ['__proto__', 'constructor', 'prototype'].includes(row.id))
      throw invalid('更新面板需要明确且不重复的原模板 ID，请核对模板声明。', { sourcePath });
    ids.add(row.id);
  }
}

// One flat key can have only one new body-update owner. Never replace a
// functioning MVU command channel or borrow a missing root from another panel.
export function validateFlatTemplateGrant(source, active, templates, openings) {
  if (source.mvu?.schema || source.extensions?.mvu?.schema || openings.some(row => row.commandRoots !== undefined))
    throw invalid('原卡另有 MVU 更新协议，不能同时改用面板更新。');
  validateTemplateIds(active);
  const owners = new Set();
  for (const [index, { row, sourcePath }] of active.entries()) {
    const { fields } = templates[index];
    if (!fields.length) throw invalid('面板没有可核对的原变量初值。', { sourcePath });
    for (const { field } of fields) {
      if (owners.has(field)) throw invalid('多个面板不能共用同一个平铺写入目标。', { sourcePath, field });
      if (!Object.hasOwn(row.initialVariableState, field) || openings.some(item => item.state && !Object.hasOwn(item.state, field)))
        throw invalid('原面板或开场缺少对应的变量初值。', { sourcePath, field });
      owners.add(field);
    }
  }
}

function closedObject(properties) {
  return { type: 'object', properties, required: Object.keys(properties), additionalProperties: false };
}

// An array member description belongs to the array, never to a writable key
// containing brackets. Require the whole path on one actual member.
export function templateArrayPath(key, initial) {
  const marker = key.indexOf('[].');
  if (marker < 1 || Object.hasOwn(initial, key)) return;
  const name = key.slice(0, marker), path = key.slice(marker + 3).split('.');
  let array = initial;
  for (const part of name.split('.')) {
    if (!part || !object(array) || !Object.hasOwn(array, part)) return;
    array = array[part];
  }
  if (Array.isArray(array) && array.some(item => {
    let value = item;
    for (const member of path) {
      if (!member || !object(value) || !Object.hasOwn(value, member)) return false;
      value = value[member];
    }
    return true;
  })) return name;
}

export function compileTemplateFields({ row, index, sourcePath }, dataSchema) {
  const { initial, fields } = compileLegacyWorkshopVariables(row, index);
  const schema = row.variableSchema;
  const definitions = schema?.schema?.properties ?? schema?.fieldDefinitions ?? schema?.properties ?? schema;
  const origin = schema?.schema?.properties ? '.schema.properties' : schema?.fieldDefinitions ? '.fieldDefinitions'
    : schema?.properties ? '.properties' : '';
  const properties = dataSchema ? [] : undefined;
  for (const field of fields) {
    const key = field.field;
    const item = Array.isArray(definitions) ? definitions.findIndex(item => (item?.key ?? item?.name ?? item?.id) === key) : -1;
    const declaration = Array.isArray(definitions) ? definitions[item] : object(definitions) ? definitions[key] : undefined;
    field.sourcePath = declaration === undefined ? sourcePath + '.initialVariableState.' + key
      : sourcePath + '.variableSchema' + origin + (item >= 0 ? `[${item}]` : '.' + key);
    if (field.constraintSourcePath) field.constraintSourcePath = sourcePath + '.variableSchema._update_rules';
    if (dataSchema) properties.push([key, dataSchema(declaration, initial[key], true)]);
  }
  return { initial, fields, properties: properties && Object.fromEntries(properties) };
}

export function compileTemplateState(sources, dataSchema) {
  const uiTemplates = [], variableUpdateRules = [];
  const stateSchema = Object.fromEntries(sources.map(source => {
    const { row, sourcePath } = source;
    const { initial, fields, properties } = compileTemplateFields(source, dataSchema);
    const schema = row.variableSchema;
    uiTemplates.push({ id: row.id, sourcePath, fields, updateDialect: uiTemplateUpdateDialect(row) });
    if (schema != null) variableUpdateRules.push({ source: 'variableSchema', sourcePath: sourcePath + '.variableSchema',
      title: row.id, text: typeof schema === 'string' ? schema : JSON.stringify(schema) });
    return [row.id, { type: 'object', initial, label: row.id, schema: closedObject(properties) }];
  }));
  const schema = closedObject(Object.fromEntries(Object.entries(stateSchema).map(([id, rule]) => [id, rule.schema])));
  return { stateSchema, variableUpdateRules, declaration: { enabled: true, protocol: 'merge', namespaced: true,
    schemaAuthored: true, schema, sources: sources.map(item => item.sourcePath + '.initialVariableState'), uiTemplates } };
}

function closedOver(schema, values) {
  if (schema?.type !== 'object' || schema.additionalProperties !== false || !object(schema.properties) ||
      !Array.isArray(schema.required)) return false;
  const keys = Object.keys(values), required = new Set(schema.required);
  return keys.length === Object.keys(schema.properties).length && keys.length === schema.required.length &&
    keys.every(key => Object.hasOwn(schema.properties, key) && required.has(key));
}

// Cold loads must not pair the next surviving row with a removed, disabled or
// differently ordered template. The public shell also verifies the actual source.
export function validateTemplateState(pack) {
  const { authorState: declaration, stateSchema } = pack, templates = declaration.uiTemplates;
  if (declaration.protocol !== 'merge' || declaration.schemaAuthored !== true || !Array.isArray(templates) || templates.length < 2 ||
      templates.length !== Object.keys(stateSchema).length || declaration.sources.length !== templates.length ||
      !closedOver(declaration.schema, stateSchema))
    throw invalid('独立面板的变量声明不完整');
  const paths = new Map();
  let container, last = -1;
  for (const [i, { id, sourcePath, fields }] of templates.entries()) {
    const location = typeof sourcePath === 'string' && /^(.+)\[(0|[1-9]\d*)\]$/.exec(sourcePath);
    const index = Number(location?.[2]);
    if (!location || !containers.includes(location[1].replace(/^(?:data|character)\./, '')) ||
        !Number.isSafeInteger(index) || index <= last || i && container !== location[1] ||
        !id.trim() || paths.has(id) || !Object.hasOwn(stateSchema, id) ||
        declaration.sources[i] !== sourcePath + '.initialVariableState') throw invalid('面板的原始位置或模板 ID 不匹配', { sourcePath });
    const rule = stateSchema[id];
    const belongs = path => typeof path === 'string' && path.startsWith(sourcePath + '.');
    if (!object(rule?.initial) || rule.type !== 'object' || !closedOver(rule.schema, rule.initial) ||
        !isDeepStrictEqual(rule.schema, declaration.schema.properties[id]) || Object.keys(rule.initial).length !== fields.length ||
        fields.length !== new Set(fields.map(field => field?.field)).size || fields.some(field =>
          !object(field) || typeof field.field !== 'string' || !Object.hasOwn(rule.initial, field.field) ||
          !belongs(field.sourcePath) || field.constraintSourcePath !== undefined && !belongs(field.constraintSourcePath) ||
          !isDeepStrictEqual(field.initial, rule.initial[field.field])))
      throw invalid('面板的原变量、类型或初值不匹配', { sourcePath });
    container = location[1]; last = index; paths.set(id, sourcePath);
  }
  if (Array.isArray(pack.ui.author_templates)) for (const row of pack.ui.author_templates)
    if (!paths.has(row?.id) || paths.get(row.id) !== row.sourcePath)
      throw invalid('显示面板和变量来自不同的原声明', { templateId: row?.id });
}

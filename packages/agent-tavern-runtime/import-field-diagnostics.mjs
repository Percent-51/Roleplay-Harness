import { object } from './protocol.mjs';
import { templateArrayPath } from './author-template-state.mjs';
import { diagnoseDeclaredBodyStateBlocks } from './body-state-diagnostics.mjs';

const supportedTypes = new Set(['integer', 'number', 'boolean', 'string', 'enum', 'text', 'array', 'object', 'null', 'any']);
const segment = /^[\w$\u4e00-\u9fff-]+$/u;
const reserved = new Set(['__proto__', 'constructor', 'prototype']);

const displayClosers = new Map([['<状态栏>', '</状态栏>'], ['〔微信〕', '〔/微信〕'], ['〔朋友圈〕', '〔/朋友圈〕']]);

// Only a complete, standalone example identifies a display field. Keep
// ordinary declarations outside that occurrence, including same-name ones.
function collectAssignments(text, path, add, displayFields) {
  let block, pending = [];
  for (const line of text.split(/\r?\n/u)) {
    const marker = line.trim();
    if (displayClosers.has(marker)) {
      for (const field of pending) add(field, path);
      block = marker;
      pending = [];
    } else if (block && marker === displayClosers.get(block)) {
      if (pending.length) displayFields.push({ block, source: path, fields: [...new Set(pending)] });
      block = undefined;
      pending = [];
    } else {
      const field = /^\s*([\w$\u4e00-\u9fff.-]+)=/u.exec(line)?.[1];
      if (!field) continue;
      if (block) pending.push(field);
      else add(field, path);
    }
  }
  for (const field of pending) add(field, path);
}

/** Compare authored field paths with the imported schema without changing either. */
export function diagnoseImportedFields({ initial, definitions = [], templateSources, flatTemplates,
  mappedDefinitions = definitions.map((declaration, index) => ({ declaration, index })), source, stateSchema, displayRules = [] }) {
  const fields = new Map();
  const add = (field, sourcePath, type) => {
    if (typeof field !== 'string') return;
    const row = fields.get(field) ?? { field, sources: [] };
    if (!row.sources.includes(sourcePath)) row.sources.push(sourcePath);
    if (type !== undefined) row.declaredType = type;
    fields.set(field, row);
  };
  const dataFields = (value, field, sourcePath) => {
    if (object(value) && Object.keys(value).length) {
      for (const [key, child] of Object.entries(value)) dataFields(child, field ? `${field}.${key}` : key, `${sourcePath}.${key}`);
    } else if (field) add(field, sourcePath);
  };
  if (templateSources) {
    for (const { row, sourcePath } of templateSources)
      dataFields(initial[row.id], row.id, sourcePath + '.initialVariableState');
  } else {
    dataFields(initial, '', 'initialState');
    for (const { row, sourcePath } of flatTemplates ?? [])
      dataFields(row.initialVariableState, '', sourcePath + '.initialVariableState');
  }
  const schemaFields = (declaration, field, sourcePath) => {
    const properties = declaration?.schema?.properties ?? declaration?.fieldDefinitions ?? declaration?.properties;
    if (properties !== undefined) {
      const rows = Array.isArray(properties) ? properties.map(row => [row?.key ?? row?.name ?? row?.id, row]) : Object.entries(properties);
      if (rows.length) {
        for (const [key, child] of rows) if (typeof key === 'string')
          schemaFields(child, field ? `${field}.${key}` : key, `${sourcePath}.${key}`);
        return;
      }
    }
    if (field) add(field, sourcePath, declaration?.type);
  };
  const schemas = (templateSources ?? flatTemplates ?? []).map(({ row, sourcePath }) => ({
    declaration: row.variableSchema, root: templateSources ? row.id : '', path: sourcePath + '.variableSchema',
    panel: templateSources ? initial[row.id] : row.initialVariableState,
  }));
  if (!templateSources) for (const { declaration, index } of mappedDefinitions)
    schemas.push({ declaration, root: '', path: `definitions[${index}]` });
  for (const { declaration, root, path, panel } of schemas) {
    if (!object(declaration) && !Array.isArray(declaration)) continue;
    if (declaration.properties || declaration.schema?.properties || declaration.fieldDefinitions)
      schemaFields(declaration, root, path);
    else {
      const rows = Array.isArray(declaration) ? declaration.map(row => [row?.key ?? row?.name ?? row?.id, row]) : Object.entries(declaration);
      for (const [key, child] of rows) {
        if (typeof key !== 'string' || panel && key === '_update_rules' && !Object.hasOwn(panel, key)) continue;
        const array = panel && templateArrayPath(key, panel);
        if (array) add(root ? `${root}.${array}` : array, `${path}.${key}`);
        else schemaFields(child, root ? `${root}.${key}` : key, `${path}.${key}`);
      }
    }
  }
  const ruleTexts = [
    ...['system_prompt', 'post_history_instructions'].flatMap(key => typeof source?.[key] === 'string' ? [{ text: source[key], path: key }] : []),
    ...(source?.character_book?.entries ?? []).map((row, index) => ({ text: row.content, path: `character_book.entries[${index}].content` })),
  ];
  const displayFields = [];
  for (const { text, path } of ruleTexts) {
    if (typeof text !== 'string') continue;
    collectAssignments(text, path, add, displayFields);
    for (const block of text.matchAll(/\b([A-Za-z]\w*)_START([\s\S]*?)\1_END/gu))
      for (const match of block[2].matchAll(/^\s*([^=\s]+)=[^\r\n]*$/gmu)) add(match[1], path);
    // A wildcard plus an explicit same-root list is a declaration, not a general mention.
    for (const clause of text.split(/[。\n]/u)) {
      const roots = new Set([...clause.matchAll(/\b([A-Za-z]\w*)\.\*/gu)].map(match => match[1]));
      if (!roots.size) continue;
      for (const match of clause.matchAll(/\b([A-Za-z]\w*(?:\.[A-Za-z]\w*)+)\b/gu))
        if (roots.has(match[1].split('.')[0])) add(match[1], path);
    }
  }
  const classify = row => {
    const path = row.field.split('.');
    if (path.some(key => !segment.test(key) || reserved.has(key))) return 'invalid-name';
    const type = row.declaredType;
    const outside = () => type !== undefined && type !== null && type !== '' && !supportedTypes.has(type) &&
      !(typeof type === 'string' && /^array<(?:integer|number|boolean|string|text|object|null|any)>$/u.test(type))
      ? 'unsupported-type' : 'outside-schema';
    // An already accepted dotted root is one literal field, not a nested path.
    let rule = stateSchema[row.field];
    if (rule) return null;
    rule = stateSchema[path[0]];
    if (!rule) return outside();
    let schema = rule.schema ?? { type: rule.type };
    for (const key of path.slice(1)) {
      if (rule.schemaInferred || schema.type === 'any') return null;
      if (schema.type !== 'object') return 'nested-too-deep';
      if (Object.hasOwn(schema.properties ?? {}, key)) schema = schema.properties[key];
      else return schema.additionalProperties === false ? outside() : null;
    }
    return null;
  };
  const accepted = [], dropped = [];
  for (const row of fields.values()) {
    const reason = classify(row);
    (reason ? dropped : accepted).push(reason ? { ...row, reason } : row);
  }
  const bodyStateBlocks = diagnoseDeclaredBodyStateBlocks([...ruleTexts,
    { text: source?.first_mes, path: 'first_mes' },
    ...(source?.alternate_greetings ?? []).map((text, index) => ({ text, path: `alternate_greetings[${index}]` })),
    ...displayRules.map((row, index) => ({ text: row.replaceString ?? row.replacement, path: `displayRules[${index}].replaceString` })),
  ]);
  return { declaredCount: fields.size, acceptedCount: accepted.length, droppedCount: dropped.length,
    schemaRootCount: Object.keys(stateSchema).length, accepted, dropped,
    ...(displayFields.length ? { displayFields } : {}),
    ...(bodyStateBlocks.length ? { bodyStateBlocks } : {}) };
}

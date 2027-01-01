import { decodePointer } from '../../scripts/creator-document-profile.mjs';
import { check, copy, exact } from '../../scripts/creator-project-store.mjs';
import { isDeepStrictEqual as same } from 'node:util';

const schemaKeys = new Set(['type', 'properties', 'items', 'required', 'additionalProperties', 'enum',
  'minimum', 'maximum', 'minLength', 'maxLength', 'minItems', 'maxItems']);
const types = new Set(['object', 'array', 'string', 'number', 'integer', 'boolean', 'null']);
function issue(code, message, detail) {
  throw Object.assign(new Error(message), { code, detail });
}
export function editorJson(value) {
  const visit = (item, ancestors = new Set()) => {
    if (item === null || ['string', 'boolean'].includes(typeof item)) return;
    if (typeof item === 'number' && Number.isFinite(item)) return;
    check(item && typeof item === 'object' && !ancestors.has(item), 'EDITOR_JSON', 'JSON data required');
    const proto = Object.getPrototypeOf(item);
    check(proto === Object.prototype || proto === Array.prototype || proto === null, 'EDITOR_JSON', 'plain JSON data required');
    ancestors.add(item);
    if (Array.isArray(item)) check(Object.keys(item).length === item.length && Object.keys(item).every((key, i) => key === String(i)),
      'EDITOR_JSON', 'dense JSON arrays required');
    for (const key of Reflect.ownKeys(item)) {
      if (Array.isArray(item) && key === 'length') continue;
      const d = Object.getOwnPropertyDescriptor(item, key);
      check(typeof key === 'string' && d?.enumerable && Object.hasOwn(d, 'value'), 'EDITOR_JSON', 'JSON properties required');
      // Valid opaque source keys are data. Editable field keys and pointers are checked separately.
      visit(d.value, ancestors);
    }
    ancestors.delete(item);
  };
  visit(value); return copy(value);
}
function schemaDefinition(schema) {
  check(schema && typeof schema === 'object' && !Array.isArray(schema), 'EDITOR_SCHEMA', 'schema must be an object');
  for (const key of Object.keys(schema)) check(schemaKeys.has(key), 'EDITOR_SCHEMA', 'unsupported schema keyword: ' + key);
  const declared = Array.isArray(schema.type) ? schema.type : [schema.type];
  check(declared.length > 0 && declared.every(type => types.has(type)), 'EDITOR_SCHEMA', 'explicit supported type required');
  for (const key of ['minLength', 'maxLength', 'minItems', 'maxItems']) if (key in schema) {
    check(Number.isSafeInteger(schema[key]) && schema[key] >= 0, 'EDITOR_SCHEMA', 'invalid ' + key);
  }
  for (const key of ['minimum', 'maximum']) if (key in schema) check(Number.isFinite(schema[key]), 'EDITOR_SCHEMA', 'invalid ' + key);
  if ('additionalProperties' in schema) check(typeof schema.additionalProperties === 'boolean', 'EDITOR_SCHEMA', 'additionalProperties must be boolean');
  if ('required' in schema) check(Array.isArray(schema.required) && schema.required.every(v => typeof v === 'string'), 'EDITOR_SCHEMA', 'required must be strings');
  if ('enum' in schema) check(Array.isArray(schema.enum) && schema.enum.length > 0, 'EDITOR_SCHEMA', 'enum must not be empty');
  for (const [minimum, maximum] of [['minLength', 'maxLength'], ['minItems', 'maxItems'], ['minimum', 'maximum']]) {
    if (minimum in schema && maximum in schema) check(schema[minimum] <= schema[maximum], 'EDITOR_SCHEMA', 'contradictory range');
  }
  if ('properties' in schema) {
    check(schema.properties !== null && typeof schema.properties === 'object' && !Array.isArray(schema.properties), 'EDITOR_SCHEMA', 'properties must be an object');
    for (const child of Object.values(schema.properties)) schemaDefinition(child);
  }
  if ('items' in schema) schemaDefinition(schema.items);
}
function validate(schema, value, location) {
  const declared = Array.isArray(schema.type) ? schema.type : [schema.type];
  const matches = type => type === 'null' ? value === null : type === 'array' ? Array.isArray(value)
    : type === 'object' ? value !== null && typeof value === 'object' && !Array.isArray(value)
      : type === 'integer' ? Number.isSafeInteger(value) : typeof value === type;
  const fail = message => issue('EDITOR_VALUE', message, { location });
  if (!declared.some(matches)) fail('字段类型不符合声明');
  if (schema.enum && !schema.enum.some(v => same(v, value))) fail('字段不在可选值中');
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) fail('数值低于下限');
    if (schema.maximum !== undefined && value > schema.maximum) fail('数值高于上限');
  }
  if (typeof value === 'string') {
    const length = [...value].length;
    if (schema.minLength !== undefined && length < schema.minLength) fail('文字短于下限');
    if (schema.maxLength !== undefined && length > schema.maxLength) fail('文字长于上限');
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) fail('成员数量不足');
    if (schema.maxItems !== undefined && value.length > schema.maxItems) fail('成员数量超过上限');
    if (schema.items) value.forEach((item, i) => validate(schema.items, item, location + '/' + i));
  } else if (value && typeof value === 'object') {
    for (const key of schema.required ?? []) if (!Object.hasOwn(value, key)) fail('缺少必填字段：' + key);
    for (const [key, child] of Object.entries(value)) {
      if (Object.hasOwn(schema.properties ?? {}, key)) validate(schema.properties[key], child, location + '/' + key);
      else if (schema.additionalProperties === false) fail('未声明字段：' + key);
    }
  }
}
function locate(document, pointer) {
  let value = document;
  for (const key of decodePointer(pointer)) {
    check(value && typeof value === 'object' && Object.hasOwn(value, key), 'EDITOR_PATH', 'module binding missing');
    value = value[key];
  }
  return value;
}
export function createEditorEngine({ descriptor: input, adapter: suppliedAdapter = {} }) {
  const adapter = {};
  for (const key of ['validate', 'afterOperation', 'references']) {
    check(suppliedAdapter[key] === undefined || typeof suppliedAdapter[key] === 'function', 'EDITOR_ADAPTER', 'invalid adapter hook: ' + key);
    adapter[key] = suppliedAdapter[key];
  }
  Object.freeze(adapter);
  const descriptor = editorJson(input);
  check(descriptor.contract === 'rpw-template-editor@1', 'EDITOR_DESCRIPTOR', 'unsupported editor contract');
  for (const key of ['descriptorId', 'descriptorVersion', 'adapterId', 'adapterVersion', 'documentContract', 'buildAdapterId']) {
    check(typeof descriptor[key] === 'string' && descriptor[key] !== '', 'EDITOR_DESCRIPTOR', 'missing ' + key);
  }
  check(typeof descriptor.template?.id === 'string' && typeof descriptor.template?.version === 'string', 'EDITOR_DESCRIPTOR', 'exact template required');
  check(Array.isArray(descriptor.modules), 'EDITOR_DESCRIPTOR', 'modules required');
  const ids = new Set();
  for (const module of descriptor.modules) {
    check(typeof module.moduleId === 'string' && module.moduleId !== '' && !ids.has(module.moduleId), 'EDITOR_DESCRIPTOR', 'unique module IDs required');
    for (const key of ['typeId', 'typeVersion']) check(typeof module[key] === 'string' && module[key] !== '', 'EDITOR_DESCRIPTOR', 'module ' + key + ' required');
    ids.add(module.moduleId); decodePointer(module.pointer);
    check(['object', 'collection'].includes(module.kind), 'EDITOR_DESCRIPTOR', 'unsupported module kind');
    schemaDefinition(module.schema);
    check(module.schema.type === (module.kind === 'collection' ? 'array' : 'object'), 'EDITOR_DESCRIPTOR', 'module/schema kind mismatch');
    if (module.kind === 'collection') check(typeof module.idField === 'string' && module.idField !== '', 'EDITOR_DESCRIPTOR', 'stable idField required');
    const fields = new Set(); const keys = new Set();
    check(Array.isArray(module.fields), 'EDITOR_DESCRIPTOR', 'fields required');
    for (const field of module.fields) {
      check(typeof field.fieldId === 'string' && !fields.has(field.fieldId), 'EDITOR_DESCRIPTOR', 'unique field IDs required');
      fields.add(field.fieldId);
      check(typeof field.key === 'string' && !keys.has(field.key) && !['__proto__', 'constructor', 'prototype'].includes(field.key), 'EDITOR_DESCRIPTOR', 'unique safe field keys required');
      keys.add(field.key);
      const shape = module.kind === 'collection' ? module.schema.items : module.schema;
      check(Object.hasOwn(shape?.properties ?? {}, field.key), 'EDITOR_DESCRIPTOR', 'field requires declared schema property');
    }
  }
  check(Array.isArray(descriptor.layout?.pages) && descriptor.layout.pages.length > 0, 'EDITOR_DESCRIPTOR', 'layout pages required');
  const pageIds = new Set();
  for (const page of descriptor.layout.pages) {
    check(typeof page.id === 'string' && page.id !== '' && !pageIds.has(page.id), 'EDITOR_DESCRIPTOR', 'unique page IDs required');
    pageIds.add(page.id);
    check(Array.isArray(page.moduleIds) && new Set(page.moduleIds).size === page.moduleIds.length && page.moduleIds.every(id => ids.has(id)),
      'EDITOR_DESCRIPTOR', 'page must reference declared modules');
  }
  const editorIdentity = Object.fromEntries(['descriptorId', 'descriptorVersion', 'adapterId', 'adapterVersion', 'template'].map(k => [k, descriptor[k]]));
  function validateDocument(document) {
    for (const module of descriptor.modules) {
      const value = locate(document, module.pointer); validate(module.schema, value, module.moduleId);
      if (module.kind === 'collection') {
        const itemIds = value.map(item => item[module.idField]);
        check(itemIds.every(id => typeof id === 'string' && id.trim() !== '') && new Set(itemIds).size === itemIds.length,
          'EDITOR_ITEM_ID', '成员ID必须非空且唯一');
      }
    }
    adapter.validate?.(document);
  }
  function apply(document, inputOperations) {
    const operations = editorJson(inputOperations);
    check(Array.isArray(operations) && operations.length > 0, 'EDITOR_OPERATIONS', 'nonempty ordered operations required');
    const next = editorJson(document);
    const differences = [];
    for (const [index, operation] of operations.entries()) {
      const module = descriptor.modules.find(m => m.moduleId === operation.moduleId);
      check(module !== undefined, 'EDITOR_MODULE', 'module is not declared');
      check(module.editable !== false, 'EDITOR_READ_ONLY', 'module is read-only');
      const value = locate(next, module.pointer);
      const before = copy(value);
      let fieldChange;
      const collection = module.kind === 'collection';
      const find = id => {
        const i = value.findIndex(item => item[module.idField] === id);
        check(i >= 0, 'EDITOR_ITEM_MISSING', 'member ID not found'); return i;
      };
      if (['set-field', 'unset-field'].includes(operation.op)) {
        exact(operation, ['op', 'moduleId', ...(collection ? ['itemId'] : []), 'fieldId', ...(operation.op === 'set-field' ? ['value'] : [])], 'EDITOR_OPERATION');
        const field = module.fields.find(f => f.fieldId === operation.fieldId);
        check(field !== undefined, 'EDITOR_FIELD', 'field is not declared');
        check(field.readOnly !== true && (!collection || field.key !== module.idField), 'EDITOR_READ_ONLY', 'field is read-only');
        const object = collection ? value[find(operation.itemId)] : value;
        fieldChange = { beforeExists: Object.hasOwn(object, field.key),
          ...(Object.hasOwn(object, field.key) ? { before: copy(object[field.key]) } : {}) };
        if (operation.op === 'unset-field') {
          const shape = collection ? module.schema.items : module.schema;
          check(!(shape.required ?? []).includes(field.key), 'EDITOR_REQUIRED', 'required field cannot be removed');
          delete object[field.key];
        } else object[field.key] = copy(operation.value);
        fieldChange.afterExists = Object.hasOwn(object, field.key);
        if (fieldChange.afterExists) fieldChange.after = copy(object[field.key]);
      } else {
        check(collection, 'EDITOR_OPERATION', 'collection operation requires collection module');
        const inserting = operation.op === 'insert-item';
        check(inserting || ['remove-item', 'move-item'].includes(operation.op), 'EDITOR_OPERATION', 'unsupported operation');
        exact(operation, ['op', 'moduleId', ...(inserting ? ['item', 'beforeId'] : operation.op === 'move-item' ? ['itemId', 'beforeId'] : ['itemId'])], 'EDITOR_OPERATION');
        if (inserting) {
          const id = operation.item?.[module.idField];
          check(typeof id === 'string' && id !== '' && !value.some(item => item[module.idField] === id), 'EDITOR_ITEM_ID', 'new stable ID required');
          const position = operation.beforeId === null ? value.length : find(operation.beforeId);
          value.splice(position, 0, copy(operation.item));
        } else {
          check(operation.op !== 'move-item' || operation.beforeId !== operation.itemId, 'EDITOR_OPERATION', 'cannot move before self');
          const [item] = value.splice(find(operation.itemId), 1);
          if (operation.op === 'move-item') value.splice(operation.beforeId === null ? value.length : find(operation.beforeId), 0, item);
        }
      }
      const related = adapter.afterOperation?.({ document: next, module, before, operation, index }) ?? [];
      differences.push({ ...copy(operation), ...(fieldChange ?? { before, after: copy(value) }), related: copy(related) });
    }
    validateDocument(next);
    return { document: next, operations, differences };
  }
  function freeze(value) {
    if (value && typeof value === 'object') { for (const child of Object.values(value)) freeze(child); Object.freeze(value); }
    return value;
  }
  freeze(descriptor); freeze(editorIdentity);
  return Object.freeze({ descriptor, editorIdentity, validateDocument, apply,
    read(document) { validateDocument(document); return descriptor.modules.map(module => ({
      moduleId: module.moduleId, value: copy(locate(document, module.pointer)), editability: module.editable !== false,
      references: copy(adapter.references?.(document, module) ?? [])
    })); }
  });
}

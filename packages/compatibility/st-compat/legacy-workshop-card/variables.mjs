const own = (value, key) => value != null && Object.hasOwn(value, key);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
export const legacyWorkshopError = (code, message, details = {}) => Object.assign(new Error(message), { code, ...details });
export function assertLegacyWorkshopJson(value) {
  if (value !== null && typeof value === 'object') {
    if (!Array.isArray(value) && ![Object.prototype, null].includes(Object.getPrototypeOf(value)))
      throw legacyWorkshopError('LEGACY_WORKSHOP_JSON', '卡片声明须为 JSON 数据');
    for (const [key, item] of Object.entries(value)) {
      if (['__proto__', 'prototype', 'constructor'].includes(key)) throw legacyWorkshopError('LEGACY_WORKSHOP_PATH', '变量键无效');
      assertLegacyWorkshopJson(item);
    }
  } else if (value !== null && !['string', 'number', 'boolean'].includes(typeof value) || typeof value === 'number' && !Number.isFinite(value))
    throw legacyWorkshopError('LEGACY_WORKSHOP_JSON', '卡片声明须为 JSON 数据');
}

export function normalizeLegacyWorkshopType(type, initial, field) {
  if (type == null || typeof type === 'string' && !type.trim())
    type = initial === null ? 'null' : Array.isArray(initial) ? 'array' : typeof initial;
  const aliases = { text: 'string', enum: 'string' };
  type = typeof type === 'string' ? aliases[type] ?? type : type;
  const item = typeof type === 'string' ? /^array<([^<>]+)>$/.exec(type) : null;
  if (item) {
    normalizeLegacyWorkshopType(item[1] === 'text' ? 'string' : item[1], undefined, field);
    if (item[1] === 'enum') throw legacyWorkshopError('LEGACY_WORKSHOP_TYPE', '数组元素类型需适配', { field, type });
    return 'array';
  }
  if (!['number', 'integer', 'boolean', 'string', 'array', 'object', 'null', 'any'].includes(type))
    throw legacyWorkshopError('LEGACY_WORKSHOP_TYPE', '变量类型需适配', { field, type });
  return type;
}

export function normalizeLegacyWorkshopField(field, declaration, initial, path) {
  const definition = typeof declaration === 'string' ? { description: declaration } : declaration ?? {};
  const text = definition.description ?? '';
  const untyped = definition.type == null || typeof definition.type === 'string' && !definition.type.trim();
  let type = initial === null && untyped ? 'any' : normalizeLegacyWorkshopType(definition.type, initial, field);
  const declaredItem = /^array<([^<>]+)>$/.exec(definition.type)?.[1] ?? definition.items?.type;
  const itemType = declaredItem === undefined ? undefined : normalizeLegacyWorkshopType(declaredItem, undefined, field);
  if (/正整数|整数/.test(text) && ['number', 'integer'].includes(type)) type = 'integer';
  const bound = value => value == null || typeof value === 'string' && !value.trim() ? undefined : value;
  let minimum = bound(definition.minimum) ?? bound(definition.min), maximum = bound(definition.maximum) ?? bound(definition.max);
  // Only a leading, standalone domain declaration is a bound. Event deltas,
  // conditional gates and tier tables elsewhere in prose remain author text.
  const range = /^\s*([\p{L}_\s]{0,24})[:：]?\s*(-?\d+(?:\.\d+)?)\s*[–—~～-]\s*(-?\d+(?:\.\d+)?)(?=\s*(?:$|[，。；;,（(]|(?:的)?整数(?:$|[，。；;\s])))/u.exec(text);
  if (['number', 'integer'].includes(type) && range && !/每|增加|减少|触发|奖励|增量|变化|档位|期间|阶段|解锁|门槛/.test(range[1]) &&
    !/没有上限|无上限|不是\s*0[–—-]100/.test(text)) {
    minimum ??= Number(range[2]); maximum ??= Number(range[3]);
  }
  if (['number', 'integer'].includes(type) && /正整数/.test(text)) minimum ??= 1;
  const numericType = ['number', 'integer'].includes(type) && typeof initial === 'string' ? type : undefined;
  if (numericType) type = 'string';
  const enumeration = definition.enum ?? definition.values;
  const row = { field, type, initial: structuredClone(initial), label: definition.label == null || typeof definition.label === 'string' && !definition.label.trim() ? field : definition.label,
    source: 'author-rule', sourcePath: path };
  if (minimum !== undefined) row.minimum = minimum;
  if (maximum !== undefined) row.maximum = maximum;
  if (enumeration && typeof enumeration.includes !== 'function')
    throw legacyWorkshopError('LEGACY_WORKSHOP_TYPE', '枚举声明需要可选值列表', { field });
  if (enumeration) row.enum = structuredClone(enumeration);
  if (itemType) row.itemType = itemType;
  if (numericType) row.numericType = numericType;
  if (definition.update === '固定不变') row.readonly = true;
  validateLegacyWorkshopValue(row, initial);
  return row;
}

export function validateLegacyWorkshopValue(definition, value) {
  const { field, type } = definition;
  const fail = () => { throw legacyWorkshopError('LEGACY_WORKSHOP_VALUE', '变量值不符合作者声明', { field, type }); };
  if (type === 'array') {
    if (!Array.isArray(value)) fail();
    if (definition.itemType) value.forEach(row => validateLegacyWorkshopValue({ field, type: definition.itemType }, row));
  } else if (type === 'object') { if (!object(value)) fail(); }
  else if (type === 'null') { if (value !== null) fail(); }
  else if (type === 'any') { /* JSON validity is checked below. */ }
  else if (type === 'integer') { if (!Number.isSafeInteger(value)) fail(); }
  else if (typeof value !== type) fail();
  const numericType = definition.numericType ?? (['integer', 'number'].includes(type) ? type : undefined);
  if (numericType) {
    if (definition.numericType && !/^-?\d+(?:\.\d+)?$/.test(value)) fail();
    const numeric = definition.numericType ? Number(value) : value;
    if (!Number.isFinite(numeric) || numericType === 'integer' && !Number.isSafeInteger(numeric) ||
      numeric < (definition.minimum ?? -Infinity) || numeric > (definition.maximum ?? Infinity)) fail();
  }
  if (definition.enum && !definition.enum.includes(value)) fail();
  assertLegacyWorkshopJson(value);
  return value;
}

export function compileLegacyWorkshopVariables(template, templateIndex) {
  const schema = template.variableSchema ?? {}, definitions = schema.fieldDefinitions ?? schema.properties ?? schema;
  const initial = structuredClone(template.initialVariableState ?? {});
  assertLegacyWorkshopJson(initial);
  const names = new Set([...Object.keys(initial), ...Object.entries(definitions).filter(([name, value]) =>
    !name.startsWith('_') && object(value) && own(value, 'type')).map(([name]) => name)]);
  const fields = [];
  for (const field of names) {
    const definition = definitions[field];
    if (!own(initial, field)) {
      if (!definition || !own(definition, 'default')) throw legacyWorkshopError('LEGACY_WORKSHOP_INITIAL', '变量缺少初始值', { field });
      initial[field] = structuredClone(definition.default);
    }
    const normalized = normalizeLegacyWorkshopField(field, definition, initial[field], `templates[${templateIndex}].variableSchema.${schema.fieldDefinitions ? 'fieldDefinitions.' : ''}${field}`);
    const integerRule = /限\s*(-?\d+)\s*[–—~～-]\s*(-?\d+)\s*整数/.exec(schema._update_rules ?? '');
    if (normalized.type === 'number' && integerRule && normalized.minimum === Number(integerRule[1]) && normalized.maximum === Number(integerRule[2])) {
      normalized.type = 'integer';
      normalized.constraintSourcePath = `templates[${templateIndex}].variableSchema._update_rules`;
      validateLegacyWorkshopValue(normalized, initial[field]);
    }
    fields.push(normalized);
  }
  const gauges = fields.filter(row => ['number', 'integer'].includes(row.type) && Number.isFinite(row.minimum) && Number.isFinite(row.maximum))
    .map(row => ({ id: row.field, label: row.label, min: row.minimum, max: row.maximum, initial: row.initial, source: 'author-rule' }));
  const flags = fields.filter(row => row.type === 'boolean').map(row => ({ id: row.field, label: row.label, initial: row.initial, source: 'author-rule', kind: 'card-state' }));
  return { fields, initial, gauges, flags, variables: fields.filter(row => !gauges.some(gauge => gauge.id === row.field) && row.type !== 'boolean') };
}

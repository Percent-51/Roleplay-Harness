const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const clone = value => JSON.parse(JSON.stringify(value));

/** Schema text is an author declaration, not a source for inferred descriptions. */
function schemaValue(value) {
  if (value === undefined || value === '') return { value: {}, encoded: typeof value === 'string' };
  if (object(value)) return { value, encoded: false };
  if (typeof value === 'string') {
    try { const parsed = JSON.parse(value); if (object(parsed)) return { value: parsed, encoded: true }; }
    catch { /* Ordinary prose is a supported schema format; show it intact. */ }
  }
  return { value: null, encoded: false };
}

export function describeTemplateVariables(template) {
  const stateKey = ['initialVariableState', 'variableState', 'variables'].find(key => object(template[key]) || Array.isArray(template[key])) ?? 'initialVariableState';
  const state = template[stateKey] ?? {}, schema = schemaValue(template.variableSchema);
  const declarations = schema.value && (object(schema.value.properties) ? schema.value.properties : schema.value);
  // JSON Schema root metadata is not a variable declaration.
  const schemaKeys = schema.value && !object(schema.value.properties) && ['type', '$schema', '$ref', 'items', 'required'].some(key => Object.hasOwn(schema.value, key)) ? [] : Object.keys(declarations ?? {});
  const names = [...new Set([...Object.keys(state), ...schemaKeys])];
  return { stateKey, prose: schema.value ? null : typeof template.variableSchema === 'string' ? template.variableSchema : '',
    rows: names.map(name => {
      const declaration = declarations?.[name];
      return { name, present: Object.hasOwn(state, name), value: state[name],
        description: typeof declaration === 'string' ? declaration : object(declaration) && typeof declaration.description === 'string' ? declaration.description : '',
        editableDescription: Boolean(declarations) };
    }) };
}

/** Only patch the owning declaration field; keep schema shape and unknown metadata. */
export function changeTemplateVariable(template, name, field, value) {
  const next = clone(template), model = describeTemplateVariables(next);
  if (field === 'value') {
    const state = next[model.stateKey] ?? {};
    Object.defineProperty(state, name, { value: clone(value), enumerable: true, configurable: true, writable: true });
    next[model.stateKey] = state;
  } else {
    const schema = schemaValue(next.variableSchema), declarations = schema.value && (object(schema.value.properties) ? schema.value.properties : schema.value);
    if (!declarations) throw new Error('变量说明是普通文字，请编辑完整说明原文');
    const previous = declarations[name];
    Object.defineProperty(declarations, name, { value: object(previous) ? { ...previous, description: value } : value, enumerable: true, configurable: true, writable: true });
    next.variableSchema = schema.encoded ? JSON.stringify(schema.value, null, 2) : schema.value;
  }
  return next;
}

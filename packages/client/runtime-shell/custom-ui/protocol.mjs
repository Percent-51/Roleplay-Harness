export const uiError = (code, message) => Object.assign(new Error(message), { code });
export const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
export const freeze = value => {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
};
export function fields(value, allowed) {
  if (!object(value) || Object.keys(value).some(key => !allowed.includes(key))) throw uiError('CUSTOM_UI_INPUT', '参数包含未开放字段');
}
export function required(value, name) {
  if (typeof value !== 'string' || !value.trim()) throw uiError('CUSTOM_UI_INPUT', `${name}不能为空`);
  return value;
}
export const privateKey = key => new Set(['apikey','apikeys','apisecret','authorization','accesstoken','refreshtoken','password','clientsecret',
  'secret','secretkey','privatekey','credentials','credential','token','path','localpath','filepath','privatepath','directory','cwd','endpoint',
  'proto','constructor','prototype']).has(key.replaceAll(/[_-]/g, '').toLowerCase());
export function privateString(value) {
  let decoded = value;
  try { decoded = decodeURIComponent(value); } catch { /* Plain author text need not be URI encoded. */ }
  return /\b[a-z]:[\\/]|\\\\[^\\\s]+\\|file:\/\/|\/(?:Users|home|root|tmp|var|etc|private|mnt)\//i.test(decoded)
    || /Bearer\s+\S+|(?:api[_-]?key|authorization|access[_-]?token)\s*[:=]\s*\S+/i.test(decoded);
}
/** Public projection only; strict mode rejects an action instead of changing its meaning by stripping fields. */
export function safeJson(value, strict = false) {
  const seen = new Set();
  const reject = () => { if (strict) throw uiError('CUSTOM_UI_PRIVATE_DATA', '载荷含私有字段、路径或非 JSON 数据'); return undefined; };
  const visit = input => {
    if (input === null || typeof input === 'boolean') return input;
    if (typeof input === 'number') return Number.isFinite(input) ? input : reject();
    if (typeof input === 'string') return privateString(input) ? reject() : input;
    if (!input || typeof input !== 'object' || seen.has(input) || !Array.isArray(input) &&
      ![Object.prototype, null].includes(Object.getPrototypeOf(input))) return reject();
    seen.add(input);
    let result;
    if (Array.isArray(input)) result = input.map(visit).filter(row => row !== undefined);
    else {
      result = {};
      for (const [key, child] of Object.entries(input)) {
        if (privateKey(key)) { reject(); continue; }
        const safe = visit(child); if (safe !== undefined) result[key] = safe;
      }
    }
    seen.delete(input); return result;
  };
  return visit(value);
}

// In JSON, a serialized regexp and the next escaped quote can look like a UNC
// path. Check the unescaped fields as well as the source, never rewrite them.
function publicBookResource(text) {
  const start = text.indexOf('{');
  if (start < 0 || (start > 0 && text.indexOf('\n') !== start - 1)) return false;
  const heading = text.slice(0, start);
  const json = text.slice(start);
  if (privateString(heading) || !json.includes('\\"') || privateString(json.replaceAll('\\"', '"'))) return false;
  try {
    const data = JSON.parse(json);
    // An exact round trip also rules out duplicate keys and changed values.
    return object(data) && JSON.stringify(safeJson(data, true)) === json;
  } catch { return false; }
}

/** Input: projectHelperWorldbook entries after the host has checked the binding. */
export function safeBoundBookEntries(entries) {
  return entries.map(entry => {
    const projected = safeJson(entry);
    if (object(projected) && !Object.hasOwn(projected, 'content') && Object.hasOwn(entry, 'content') &&
        typeof entry.content === 'string' && publicBookResource(entry.content)) projected.content = entry.content;
    return projected;
  });
}

const schemaKeys = ['type','properties','required','additionalProperties','enum','items','minLength','maxLength','minimum','maximum','minItems','maxItems'];
export function checkedSchema(input) {
  fields(input, schemaKeys);
  if (!['object','string','number','integer','boolean','array'].includes(input.type)) throw uiError('CUSTOM_UI_SCHEMA', '动作 schema 类型未开放');
  for (const key of ['minLength','maxLength','minimum','maximum','minItems','maxItems']) if (input[key] !== undefined &&
    (typeof input[key] !== 'number' || !Number.isFinite(input[key]) || !['minimum','maximum'].includes(key) && (!Number.isSafeInteger(input[key]) || input[key] < 0)))
    throw uiError('CUSTOM_UI_SCHEMA', '动作 schema 界限无效');
  if (input.type === 'object') {
    if (!object(input.properties) || input.additionalProperties !== false || !Array.isArray(input.required ?? []) ||
      (input.required ?? []).some(key => !Object.hasOwn(input.properties, key))) throw uiError('CUSTOM_UI_SCHEMA', '对象动作须声明 properties 与严格未知键边界');
    for (const [key, schema] of Object.entries(input.properties)) {
      if (privateKey(key)) throw uiError('CUSTOM_UI_SCHEMA', '不能声明私有字段动作'); checkedSchema(schema);
    }
  }
  if (input.type === 'array') checkedSchema(input.items);
  if (input.enum !== undefined && (!Array.isArray(input.enum) || !input.enum.length)) throw uiError('CUSTOM_UI_SCHEMA', 'enum 必须是非空数组');
  return freeze(structuredClone(input));
}
export function validatePayload(schema, input) {
  const value = safeJson(input, true);
  const fail = () => { throw uiError('CUSTOM_UI_PAYLOAD', '动作载荷不符合已声明的结构或界限'); };
  const check = (rule, data) => {
    if (rule.enum && !rule.enum.some(item => JSON.stringify(item) === JSON.stringify(data))) fail();
    if (rule.type === 'object') {
      if (!object(data) || Object.keys(data).some(key => !Object.hasOwn(rule.properties, key)) || (rule.required ?? []).some(key => !Object.hasOwn(data, key))) fail();
      for (const [key, item] of Object.entries(data)) check(rule.properties[key], item);
    } else if (rule.type === 'array') {
      if (!Array.isArray(data) || data.length < (rule.minItems ?? 0) || data.length > (rule.maxItems ?? Infinity)) fail(); data.forEach(item => check(rule.items, item));
    } else if (rule.type === 'string') {
      if (typeof data !== 'string' || data.length < (rule.minLength ?? 0) || data.length > (rule.maxLength ?? Infinity)) fail();
    } else if (rule.type === 'boolean') { if (typeof data !== 'boolean') fail(); }
    else if (typeof data !== 'number' || rule.type === 'integer' && !Number.isSafeInteger(data) || data < (rule.minimum ?? -Infinity) || data > (rule.maximum ?? Infinity)) fail();
  };
  check(schema, value); return freeze(value);
}

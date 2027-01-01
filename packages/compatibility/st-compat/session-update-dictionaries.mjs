import { isDeepStrictEqual } from 'node:util';
import { protectedSpans } from '../workshop-semantics.mjs';
import { legacyWorkshopError } from './legacy-workshop-card/variables.mjs';
import { uniqueMembers } from './session-update-object-paths.mjs';

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const name = value => /^[\p{L}\p{M}\p{N}_-]+$/u.test(value) && !['__proto__', 'constructor', 'prototype'].includes(value);

// A typed dictionary declares both the value shape and permission to add
// entries on the same line. Examples in prose are not field declarations.
function typedDictionary(text) {
  const match = /^\((string|object)\)\s*[:：]\s*([\p{L}\p{N}_-]+)\s*->\s*([^（）]+)（([^（）]+)）[；。;]?$/u.exec(text);
  if (!match) return;
  const [, type, , shape, notes] = match;
  const clauses = notes.split(/[，；;]/).map(part => part.trim());
  // String declarations may include quoted examples and an empty-value note.
  // Do not take an embedded permission out of a longer condition or negation.
  if (type === 'string' && /^如\s*"[^"]*"(?:、"[^"]*")*$/u.test(clauses[0])) clauses.shift();
  if (type === 'string' && /^[\p{L}\p{N}_-]+可改空字符串$/u.test(clauses.at(-1))) clauses.pop();
  if (clauses.length !== 1 || !/^允许新增[\p{L}\p{N}_-]*键$/u.test(clauses[0])) return;
  if (type === 'string') return /^[\p{L}\p{N}_\-/]+$/u.test(shape.trim()) ? { type } : undefined;
  const list = /^\{([^{}]+)\}$/.exec(shape.trim());
  if (!list) return;
  const fields = {};
  for (const entry of list[1].split(',')) {
    const field = /^"([^"]+)"\s*:\s*(string|number|boolean)$/.exec(entry.trim());
    if (!field || !name(field[1]) || Object.hasOwn(fields, field[1])) return;
    fields[field[1]] = field[2];
  }
  return { type, fields };
}

function validTypedValue(rule, value) {
  if (rule.type === 'string') return typeof value === 'string';
  return object(value) && Object.keys(value).length === Object.keys(rule.fields).length &&
    Object.entries(value).every(([key, v]) => Object.hasOwn(rule.fields, key) && typeof v === rule.fields[key]);
}

// A stable id is one literal member, including spaces and middle dots in names.
// It is never a selector, an array index expression or a JS object member.
function recordKey(key) {
  return key.trim() === key && key !== '' && key !== 'prototype' && key !== '_schema' &&
    !Object.hasOwn(Object.prototype, key) && !/[.\[\]\p{Cc}]/u.test(key);
}

function validRecord(value, previous) {
  if (Array.isArray(value)) return value.every(item => validRecord(item, item));
  if (!object(value)) return value !== null;
  if (!Object.keys(value).length) return object(previous);
  return Object.entries(value).every(([key, item]) => recordKey(key) && validRecord(item, previous?.[key]));
}

// These JSON field tables distinguish one dynamic member from all fixed
// neighbours. Neither a literal {id} elsewhere nor a field example grants it.
function recordDictionaries(text, initial) {
  let table;
  try { table = JSON.parse(text); } catch { return []; }
  if (!object(table) || typeof table._更新规则 !== 'string' || !uniqueMembers(text, table) ||
      Object.hasOwn(table, '_update_rules')) return [];
  const sentences = table._更新规则.split('。').map(part => part.trim());
  const declares = (token, instruction, preamble) => {
    const candidates = sentences.filter(part => part.includes(token));
    if (candidates.length !== 1) return false;
    const [first, second] = candidates[0].split(/[；;]/u).map(part => part.trim());
    return first === instruction || first === preamble && second === instruction;
  };
  if (!declares('.{id}', '仅标明 .{id} 的对象可按稳定标识增单项', '固定键只取原名，分层嵌套') ||
      !declares('动态单项移除', '动态单项移除才置 null', '普通更新只发变动项')) return [];
  const nested = '提交嵌套对象，不写点号扁平键';
  const delta = '普通更新只发新增项或该键内变动的字段，未变单项与字段不发、不重写整组；移除只把对应键置 null，空对象不是删除';
  const result = [];
  for (const [field, description] of Object.entries(table)) {
    if (!name(field) || !recordKey(field) || !object(initial?.[field]) || typeof description !== 'string') continue;
    // Read the two complete directives in order. Fragments of a conditional,
    // an example or two conflicting instructions cannot be combined.
    const [header, ...body] = description.split('。').map(part => part.trim());
    if (header !== '对象，动态路径：' + field + '.{id}' || body.some(part => part.includes('.{id}'))) continue;
    const index = body.findIndex(part => part === nested || part === '键不含点号、方括号或对象保留名；' + nested);
    if (index < 0 || body[index + 1] !== delta || body.some((part, i) => i !== index && i !== index + 1 &&
        /提交嵌套对象|普通更新只发新增项|移除只把对应键/u.test(part))) continue;
    if (Object.entries(initial[field]).every(([id, row]) => recordKey(id) && object(row) && validRecord(row, row)))
      result.push({ path: [field], record: true });
  }
  return result;
}

// A row can point at a separate, closed set of names or ids. Neither the
// examples in its description nor keys accumulated in a save define that set.
function indexedDictionaries(text, initial) {
  if (!object(initial)) return [];
  const rows = new Map();
  for (const line of text.trim().split(/\r?\n/)) {
    const row = /^([^：]+)：(.+)$/u.exec(line.trim());
    if (!row || !name(row[1]) || !recordKey(row[1]) || rows.has(row[1]) || !Object.hasOwn(initial, row[1])) return [];
    rows.set(row[1], row[2]);
  }
  if (rows.size !== Object.keys(initial).length) return [];

  const sources = new Map();
  for (const [field, description] of rows) {
    const names = /^([1-9]\d*) 个(\p{L}+) → .+。键固定为：([^。]+)，不得增删。$/u.exec(description);
    const ids = /^([1-9]\d*) 名(\p{L}+)，键为固定英文 id，值为「[^「」]+」.*[，。]不得新增或删除 id。$/u.exec(description);
    if (!names && !ids) continue;
    const [, count, group] = names ?? ids;
    const reference = names ? field + ' 里的' + group + '名' : group + ' id';
    const source = initial[field];
    // Keep an ambiguous reference unavailable even when one of the lists is malformed.
    const unique = !sources.has(reference);
    sources.set(reference, null);
    if (!unique || !object(source)) continue;
    const keys = names ? names[3].split('、') : Object.keys(source);
    if (keys.length === Number(count) && new Set(keys).size === keys.length && Object.keys(source).length === keys.length &&
        keys.every(key => recordKey(key) && (!ids || /^[A-Za-z][A-Za-z0-9_-]*$/.test(key)) &&
          Object.hasOwn(source, key) && typeof source[key] === 'string'))
      sources.set(reference, { field, group, byId: Boolean(ids) });
  }

  const result = [];
  for (const [field, description] of rows) {
    const [format, directive, extra] = description.split('。（动态键：');
    if (!directive || extra !== undefined || !object(initial[field]) ||
        /动态键|新增键|\.\{id\}|键固定为|不得增删|只读|示例[：，]/u.test(format)) continue;
    const declaration = /^([^。]+)\.\{id\}，可新增键，键为([^；]+)；要删掉某一项时把它的值写成空串 ""。）$/u.exec(directive);
    const value = /^\p{L}+，(\p{L}+(?: id)?) → 「[^「」]+」(?:[，。]|$)/u.exec(format);
    if (!declaration || declaration[1] !== field || !value) continue;
    const source = sources.get(declaration[2]);
    if (!source) continue;
    const matches = source.byId ? value[1] === 'id' || value[1] === source.group + ' id' : value[1] === source.group;
    if (!matches) continue;
    if (Object.entries(initial[field]).every(([key, v]) => Object.hasOwn(initial[source.field], key) && typeof v === 'string'))
      result.push({ path: [field], index: source.field });
  }
  return result;
}

// Parse only standalone declarations from the original template. Do not
// infer a dictionary from an empty object, a displayed example or a save.
export function sessionDictionaries({ variableSchema, initialVariableState, enabled, updateInstructions }) {
  if (enabled !== true || typeof variableSchema !== 'string') return [];
  if ((updateInstructions === undefined || updateInstructions === '') &&
      variableSchema.trimStart().startsWith('{') && variableSchema.includes('动态路径：')) {
    const records = recordDictionaries(variableSchema, initialVariableState);
    if (records.length) return records;
  }
  const spans = protectedSpans(variableSchema, { protectExamples: true, lineFences: true });
  if (!spans.length && (updateInstructions === undefined || updateInstructions === '') && variableSchema.includes('（动态键：')) {
    const indexed = indexedDictionaries(variableSchema, initialVariableState);
    if (indexed.length) return indexed;
  }
  const declarations = new Map();
  let span = 0;
  for (const line of variableSchema.matchAll(/^[^\r\n]+/gm)) {
    while (spans[span]?.end <= line.index) span++;
    if (spans[span]?.start < line.index + line[0].length) continue;
    const allow = /^允许新增键\s+([^\s{}]+)\.\{id\}$/.exec(line[0].trim());
    const fields = /^-\s+([^\s{}]+)\.\{id\}\s+字段仅限[：:]\s*\{([^{}]+)\}$/.exec(line[0].trim());
    const typed = /^-\s+([^\s{}]+)\.\{id\}\s+(\(.*)$/.exec(line[0].trim());
    if (!allow && !fields && !typed) continue;
    const key = (allow ?? fields ?? typed)[1];
    const rule = declarations.get(key) ?? { count: 0, lists: [], typed: [] };
    if (allow) rule.count++;
    else if (fields) rule.lists.push(fields[2].split(/[,，]/).map(field => field.trim()));
    else rule.typed.push(typedDictionary(typed[2]));
    declarations.set(key, rule);
  }
  const dictionaries = [];
  for (const [key, { count, lists, typed }] of declarations) {
    const path = key.split('.');
    if (!path.every(name)) continue;
    let parent = initialVariableState;
    for (const part of path) parent = object(parent) && Object.hasOwn(parent, part) ? parent[part] : undefined;
    if (!object(parent)) continue;
    if (typed.length) {
      const [rule] = typed;
      if (rule && typed.length === 1 && !count && !lists.length && Object.entries(parent).every(([id, value]) =>
        name(id) && id !== '_schema' && validTypedValue(rule, value))) dictionaries.push({ path, ...rule });
      continue;
    }
    if (count !== 1 || lists.length !== 1) continue;
    const sample = parent._schema, [fields] = lists;
    if (!object(sample) || sample.id !== '_schema' || !fields.every(name) ||
        new Set(fields).size !== fields.length || fields.length !== Object.keys(sample).length ||
        !fields.every(field => Object.hasOwn(sample, field) && ['string', 'boolean', 'number'].includes(typeof sample[field]))) continue;
    dictionaries.push({ path, sample: structuredClone(sample) });
  }
  return dictionaries;
}

// The callback is created at the two ST settlement entry points, never held
// in a message, a save, a client-supplied declaration or an authored script.
export function dictionaryValidator({ dictionaries, fields }, state) {
  if (!dictionaries?.length) return;
  const written = new Map();
  return (path, current, patch) => {
    const rule = dictionaries.find(row => isDeepStrictEqual(row.path, path));
    if (!rule) return false;
    const { sample } = rule;
    const reject = () => { throw legacyWorkshopError('LEGACY_WORKSHOP_PATH', '字典记录不符合原模板声明'); };
    if (rule.record || rule.index) {
      const index = rule.index && fields.find(row => row.field === rule.index)?.initial;
      if (rule.index) {
        const actual = state?.[rule.index];
        if (!object(index) || !object(actual) || Object.keys(index).length !== Object.keys(actual).length ||
            !Object.keys(index).every(key => Object.hasOwn(actual, key) && typeof actual[key] === 'string')) reject();
      }
      if (!written.has(rule)) written.set(rule, new Set());
      const ids = written.get(rule);
      for (const [id, changes] of Object.entries(patch)) {
        if (!recordKey(id) || ids.has(id)) reject();
        ids.add(id);
        const exists = Object.hasOwn(current, id);
        if (rule.index) {
          if (!Object.hasOwn(index, id) || typeof changes !== 'string' ||
              (exists ? typeof current[id] !== 'string' : changes === '')) reject();
          continue;
        }
        if (exists && !object(current[id])) reject();
        if (changes === null && exists) continue;
        if (!object(changes) || !validRecord(changes, current[id])) reject();
      }
      return true;
    }
    if (rule.type) {
      for (const [id, changes] of Object.entries(patch)) {
        if (!name(id) || id === '_schema') reject();
        const exists = Object.hasOwn(current, id);
        if (exists && !validTypedValue(rule, current[id])) reject();
        if (rule.type === 'object' && !object(changes)) reject();
        const value = rule.type === 'object' && exists ? { ...current[id], ...changes } : changes;
        if (!validTypedValue(rule, value)) reject();
      }
      return true;
    }
    if (!isDeepStrictEqual(current._schema, sample)) reject();
    for (const [id, changes] of Object.entries(patch)) {
      if (id === '_schema') {
        if (!isDeepStrictEqual(changes, sample)) reject();
        continue;
      }
      if (!name(id) || !object(changes)) reject();
      const exists = Object.hasOwn(current, id);
      if (exists ? !object(current[id]) || current[id].id !== id : changes.id !== id) reject();
      const row = exists ? { ...current[id], ...changes } : changes;
      if (row.id !== id || Object.entries(row).some(([key, value]) =>
        !Object.hasOwn(sample, key) || typeof value !== typeof sample[key])) reject();
    }
    return true;
  };
}

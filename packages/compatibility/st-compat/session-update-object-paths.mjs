import { legacyWorkshopError } from './legacy-workshop-card/variables.mjs';

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);

// On a parsed document, only object members contribute colons outside strings.
// A repeated (even escaped) key must not disappear into JSON.parse's last value.
export function uniqueMembers(text, parsed) {
  const count = json => json.replace(/"(?:[^"\\]|\\.)*"/gu, '').split(':').length;
  return count(text) === count(JSON.stringify(parsed));
}

// A text declaration may be a labelled field list with one quoted rule per
// line. Read these as separate strings; never use this grammar for a reply.
function fieldTable(source) {
  if (object(source)) return source;
  if (typeof source !== 'string') return;
  const text = source.trim();
  const label = /^"variableSchema"\s*:\s*/u.exec(text);
  if ((!label && !text.startsWith('{')) || !text.includes('"_update_rules"')) return;
  const body = text.slice(label?.[0].length ?? 0);
  try {
    const table = JSON.parse(body);
    if (object(table) && uniqueMembers(body, table)) return table;
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    if (!label) return;
    const lines = body.split(/\r?\n/u).map(line => line.trim()).filter(Boolean);
    const end = lines.indexOf('],');
    if (lines[0] !== '{' || !/^"_update_rules"\s*:\s*\[$/u.test(lines[1]) || end < 3) return;
    try {
      const rules = lines.slice(2, end).map(line => JSON.parse(line.replace(/,$/u, '')));
      const fields = '{' + lines.slice(end + 1).join('\n');
      const table = JSON.parse(fields);
      if (!Object.hasOwn(table, '_update_rules') && uniqueMembers(fields, table)) return { ...table, _update_rules: rules };
    } catch (cause) {
      if (!(cause instanceof SyntaxError)) throw cause;
    }
  }
}

const pathTerm = /点(?:号|分)?路径/u;
const directive = /^(?:只能|仅能|仅可|必须)(?:用|使用|采用)点(?:号|分)?路径(?:(?:单独|逐项)?(?:修改|更新|提交|写入)(?:变化的)?(?:字段|变量)?)?$/u;

// Require a standalone command inside the rules. A conditional statement
// can agree with it but cannot enable a notation by itself.
function requiresObjectPaths(rules, instructions) {
  if (!Array.isArray(rules)) return false;
  let required = false;
  for (const [index, rule] of [...rules, instructions ?? ''].entries()) {
    if (typeof rule !== 'string') return false;
    if (pathTerm.test(rule) && /[“”「」『』"'<>`]|~~~/u.test(rule.slice(0, rule.search(pathTerm)))) return false;
    for (const part of rule.split(/[。；;.]/u)) {
      const sentence = part.trim();
      if (/嵌套对象|对象层级/u.test(sentence) && !/^(?:禁止|不要|不得|严禁|不能)/u.test(sentence)) return false;
      if (!pathTerm.test(sentence)) continue;
      const [clause, ...examples] = sentence.split(/[，,]例如/u);
      if (examples.some(example => pathTerm.test(example))) return false;
      const condition = /^(?:若|如果)[^，,]+[，,](.+)$/u.exec(clause);
      if (!directive.test(condition ? condition[1] : clause)) return false;
      if (!condition && index < rules.length) required = true;
    }
  }
  return required;
}

// undefined: no object leaf. null: a literal key overlaps that path.
function leafType(state, parts) {
  let value = state;
  const parents = [];
  for (const part of parts) {
    if (!object(value) || !Object.hasOwn(value, part)) return;
    parents.push(value);
    value = value[part];
  }
  if (value !== null && typeof value === 'object') return;
  // Check joined names only after proving the whole path actually exists.
  for (const [i, parent] of parents.entries()) {
    let name = parts[i];
    for (let j = i + 1; j < parts.length; j++) {
      name += '.' + parts[j];
      if (Object.hasOwn(parent, name)) return null;
    }
  }
  return value === null ? 'null' : typeof value;
}

export function sessionObjectPaths(template, instructions = template.updateInstructions) {
  if (template.enabled !== true) return;
  const table = fieldTable(template.variableSchema);
  if (!requiresObjectPaths(table?._update_rules, instructions)) return;
  const paths = {};
  for (const [field, description] of Object.entries(table)) {
    if (!field.includes('.') || typeof description !== 'string' || !description.trim()) continue;
    const parts = field.split('.');
    if (parts.some(key => !/^[\p{L}\p{M}\p{N}_-]+$/u.test(key) || ['__proto__', 'constructor', 'prototype'].includes(key))) continue;
    const type = leafType(template.initialVariableState, parts);
    if (type !== undefined) paths[field] = type;
  }
  if (Object.keys(paths).length) return paths;
}

// One closure per reply: a later row or block cannot overwrite a prior path
// through another spelling. No callback is carried in the card or the save.
export function objectPathExpander({ objectPaths }) {
  if (!objectPaths) return;
  const ordinary = new Set(), expanded = new Set(), seen = new Set();
  let checked;
  return (template, current, input, block) => {
    if (block.protocolId === 'json:ui_template_updates' && checked !== block) {
      if (!uniqueMembers(block.rawBody, block.values))
        throw legacyWorkshopError('UI_TEMPLATE_UPDATE_PATH', '更新对象含有重复字段', { templateId: template.id, rawBlock: block.rawBlock });
      checked = block;
    }
    const patch = Object.create(null);
    for (const [field, value] of Object.entries(input)) {
      const invalid = () => { throw legacyWorkshopError('UI_TEMPLATE_UPDATE_PATH', '对象路径不唯一或与声明不符',
        { templateId: template.id, field, rawBlock: block.rawBlock }); };
      if (!Object.hasOwn(objectPaths, field)) {
        if (expanded.has(field)) invalid();
        ordinary.add(field);
        patch[field] = value;
        continue;
      }
      if (block.protocolId && block.protocolId !== 'json:ui_template_updates') invalid();
      const parts = field.split('.'), root = parts[0], type = objectPaths[field];
      if (!type || seen.has(field) || ordinary.has(root) || leafType(current, parts) !== type ||
          (value === null ? 'null' : typeof value) !== type) invalid();
      expanded.add(root);
      seen.add(field);
      let parent = patch;
      for (const key of parts.slice(0, -1)) parent = parent[key] ??= Object.create(null);
      parent[parts.at(-1)] = value;
    }
    return patch;
  };
}

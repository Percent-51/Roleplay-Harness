import { isDeepStrictEqual } from 'node:util';
import { readLegacyTemplateExtension } from '../legacy-template-namespace.mjs';
import { assertStJson, stError } from '../st-shell-semantics.mjs';
import { normalizeLegacyWorkshopField, validateLegacyWorkshopValue } from './legacy-workshop-card/variables.mjs';

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const fixed = schema => schema?.readonly === true || schema?.readOnly === true ||
  schema?.immutable === true || schema?.update === '固定不变';
const child = (schema, key) => {
  const fields = schema?.fieldDefinitions ?? schema?.properties ?? schema;
  return object(fields) && Object.hasOwn(fields, key) ? fields[key] : undefined;
};
const invalid = () => { throw stError('ST_STATE_EDIT_PATH', '需要角色底栏当前声明的完整字段，不能增删或重排原数据'); };
const readonly = () => { throw stError('ST_STATE_EDIT_READONLY', '作者声明该变量固定不变'); };

// sessionFooter already resolved mirrors and conflicting owners. Look up the
// exact declaration, not a slot guessed from the order of rendered panels.
function declaredRoot(compiled, templateId, field) {
  if (compiled.contract !== 'st-shell-card/v1' || !compiled.cardUi?.iframe || !compiled.authorScripts?.enabled ||
      compiled.dialect || compiled.mvu?.core || compiled.mvuSubmitUpdate?.enabled ||
      typeof templateId !== 'string' || compiled.sessionTemplate?.id !== templateId ||
      typeof field !== 'string' || !field.trim()) invalid();
  const source = compiled.original.data ?? compiled.original.character ?? compiled.original;
  const rows = source.uiTemplates ?? source.ui_templates ?? readLegacyTemplateExtension(source.extensions);
  const owners = rows.filter(row => row?.id === templateId);
  const [row] = owners;
  if (owners.length !== 1 || row.enabled === false || row.disabled || row.scope !== 'character' ||
      row.placement !== 'bottom' || row.updateMode !== 'merge' || !Object.hasOwn(row.initialVariableState, field)) invalid();
  const schema = child(row.variableSchema, field);
  const update = compiled.sessionUpdates;
  const definition = update ? update.fields?.find(item => item.field === field) :
    normalizeLegacyWorkshopField(field, schema, row.initialVariableState[field], field);
  if (!definition || (update && update.id !== templateId)) invalid();
  if (fixed(definition) || fixed(schema) || fixed(child(compiled.variableSchema, field))) readonly();
  return { definition, schema };
}

// Arrays are evidence of the original order, never replacements. A page can
// decorate a row for display; none of its new attributes enter the save.
function compareRows(before, after, path, omitted) {
  if (!Array.isArray(after) || before.length !== after.length || Object.keys(after).length !== before.length) invalid();
  for (const [i, row] of before.entries()) {
    if (!Object.hasOwn(after, i)) invalid();
    const proposed = after[i];
    if (isDeepStrictEqual(row, proposed)) continue;
    if (!object(row) || !object(proposed)) invalid();
    for (const key of Object.keys(row)) {
      if (!Object.hasOwn(proposed, key) || !isDeepStrictEqual(row[key], proposed[key])) invalid();
    }
    for (const [key, value] of Object.entries(proposed)) {
      if (Object.hasOwn(row, key)) continue;
      if (!key.trim() || value === null || typeof value === 'object') invalid();
      omitted.push([...path, String(i), key]);
    }
  }
}

/** Construct the candidate from existing keys, never from a page-supplied object. */
export function templateStatePatch(compiled, state, { templateId, field, value }) {
  const { definition, schema } = declaredRoot(compiled, templateId, field);
  if (!Object.hasOwn(state, field)) invalid();
  assertStJson(value);
  const changes = [], omitted = [];
  function diff(before, after, path, local, shared) {
    if (before === after) return before;
    if (Array.isArray(before)) {
      compareRows(before, after, path, omitted);
      return before;
    }
    if (object(before)) {
      if (!object(after) || Object.keys(before).length !== Object.keys(after).length) invalid();
      const offset = changes.length, result = { ...before };
      for (const key of Object.keys(before)) {
        if (!Object.hasOwn(after, key)) invalid();
        result[key] = diff(before[key], after[key], [...path, key], child(local, key), child(shared, key));
      }
      if (changes.length !== offset && (fixed(local) || fixed(shared))) readonly();
      return result;
    }
    if (fixed(local) || fixed(shared)) readonly();
    if (before === null || after === null || typeof before !== typeof after)
      throw stError('ST_STATE_EDIT_TYPE', '变量值类型须与原值一致');
    changes.push({ path, before, after });
    return after;
  }
  const next = diff(state[field], value, [templateId, field], schema, child(compiled.variableSchema, field));
  validateLegacyWorkshopValue(definition, next);
  return { changes, omitted, next };
}

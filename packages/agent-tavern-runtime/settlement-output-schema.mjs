import { appendSchema, allowsAppend, allowsMemberUpdates, memberUpdateSchema } from './settlement-normalize.mjs';
import { actionCollections } from './action-sources.mjs';
import { settlementBlockOwner } from './author-settlement.mjs';

function formulaEventsSchema(declaration) {
  const variants = [];
  const variant = (fields, properties) => {
    if (!fields.length) return;
    variants.push({ type: 'object', properties: { field: { type: 'string', enum: fields }, ...properties },
      required: ['field', ...Object.keys(properties)], additionalProperties: false });
  };
  variant(declaration.eventFields, { increase: { type: 'integer', minimum: 1 } });
  const periodic = declaration.rules.filter(rule => declaration.periodicFields.includes(rule.target));
  const adjustment = { operation: { type: 'string', enum: ['before-period', 'after-period'] }, amount: { type: 'number' } };
  variant(periodic.filter(rule => !rule.array).map(rule => rule.target), adjustment);
  variant(periodic.filter(rule => rule.array).map(rule => rule.array), { ...adjustment, name: { type: 'string', minLength: 1 } });
  variant(periodic.map(rule => rule.array ?? rule.target), { operation: { type: 'string', enum: ['period-only'] } });
  return { type: 'array', items: variants.length > 1 ? { anyOf: variants } : variants[0] ?? false };
}

/** Output shape only; the existing store owns business validation. */
export function settlementOutputSchema(pack, { omitOptions, catalog, directionEnabled, includeMemoryExcerpts, declaredFormulas, lightDirector, state }) {
  const owner = settlementBlockOwner(pack);
  const custom = pack.settlementSchema && structuredClone(pack.settlementSchema);
  if (custom && owner === 'mainModel') {
    custom.properties ??= {};
    custom.properties.stateDelta = { type: 'object', properties: {}, additionalProperties: false };
    custom.required ??= [];
    if (!custom.required.includes('stateDelta')) custom.required.push('stateDelta');
  }
  if (custom && omitOptions && (owner === 'mainModel' || !declaredFormulas && !lightDirector)) {
    delete custom.properties?.options;
    delete custom.properties?.optionIds;
    if (Array.isArray(custom.required)) custom.required = custom.required.filter(key => !['options', 'optionIds'].includes(key));
  }
  if (custom && !declaredFormulas && !lightDirector) {
    return { name: 'agent_tavern_settlement', schema: custom };
  }
  const derived = new Set(declaredFormulas?.ownedFields.filter(key => !declaredFormulas.periodicFields.includes(key)));
  const merge = owner === 'merge';
  const choices = actionCollections(pack, state);
  const stateProperties = owner === 'mainModel' ? {} : Object.fromEntries(Object.entries(pack.stateSchema)
    .filter(([key]) => !derived.has(key)).map(([key, rule]) => {
    // Inferred ST schemas constrain root membership only; the store accepts any JSON
    // value there, so the delivered schema must not pin the one-time initial type.
    const value = rule.schemaInferred === true ? {}
      : rule.type === 'enum' ? (rule.enum ? { enum: rule.enum } : {}) : { type: rule.type };
    if (merge && pack.authorState?.namespaced) {
      const properties = Object.fromEntries(Object.entries(rule.schema.properties).map(([field, schema]) =>
        [field, schema.type === 'any' ? {} : { type: schema.type }]));
      return [key, { type: 'object', properties, additionalProperties: false }];
    }
    if (merge) return [key, value];
    const set = { type: 'object', properties: { set: value }, required: ['set'], additionalProperties: false };
    if (allowsAppend(pack, rule) && !choices.has(key)) return [key, { anyOf: [set, appendSchema] }];
    if (allowsMemberUpdates(pack, rule)) {
      const members = memberUpdateSchema(state?.[key] ?? rule.initial ?? {}, member => !choices.has(`${key}.${member}`));
      if (members) return [key, { anyOf: [members, set] }];
    }
    const add = { type: 'object', properties: { add: { type: 'number' } }, required: ['add'], additionalProperties: false };
    return [key, ['integer', 'number'].includes(rule.type) ? { anyOf: [set, add] } : set];
  }));
  const optionsKey = catalog ? 'optionIds' : 'options';
  const properties = {
    ...(declaredFormulas ? { formulaEvents: formulaEventsSchema(declaredFormulas) } : {}),
    [optionsKey]: { type: 'array', minItems: 2, maxItems: 4, items: catalog ? { type: 'string' }
      : { type: 'object', properties: { label: { type: 'string' }, input: { type: 'string' } },
        required: ['label', 'input'], additionalProperties: false } },
    advanceOutline: { anyOf: [{ type: 'boolean' }, { type: 'object' }, { type: 'null' }] },
    ...(directionEnabled ? { turnDirection: { anyOf: [{ type: 'object' }, { type: 'null' }] } } : {}),
    ...(lightDirector ? { predictedLoreIds: { type: 'array', maxItems: 3, items: { type: 'string' } } } : {}),
    ...(includeMemoryExcerpts ? { memoryExcerpts: { type: 'array', items: { type: 'object' } } } : {}),
    stateDelta: { type: 'object', properties: stateProperties, additionalProperties: false },
  };
  if (omitOptions) delete properties[optionsKey];
  if (custom) {
    custom.properties ??= {};
    if (declaredFormulas) custom.properties.formulaEvents = properties.formulaEvents;
    if (lightDirector) { custom.properties.turnDirection = properties.turnDirection; custom.properties.predictedLoreIds = properties.predictedLoreIds; }
    for (const key of derived) if (custom.properties.stateDelta?.properties)
      delete custom.properties.stateDelta.properties[key];
    if (custom.properties.stateDelta?.required)
      custom.properties.stateDelta.required = custom.properties.stateDelta.required.filter(key => !declaredFormulas?.ownedFields.includes(key));
    return { name: 'agent_tavern_settlement', schema: custom };
  }
  return { name: 'agent_tavern_settlement', schema: { type: 'object', properties,
    required: omitOptions ? ['stateDelta'] : ['stateDelta', optionsKey], additionalProperties: false } };
}

import { isDeepStrictEqual } from 'node:util';
import { parseCardInitVariables, parseOpeningInitVariables } from '../compatibility/st-compat/card-formats.mjs';
import { classicMvuInitialForImport, compileMvuHelpers } from '../compatibility/st-compat/mvu-helpers.mjs';
import { classicMvuSetSource } from '../compatibility/st-compat/mvu-commands.mjs';
import { diagnoseScripts } from '../compatibility/st-compat/script-capabilities.mjs';
import { inferMvuSchema, assertMvuSchema } from '../compatibility/st-compat/mvu-protocol.mjs';
import { findUpdateMarkupBlocks } from '../compatibility/st-compat/mvu-update-markup.mjs';
import { declaresMvuSubmit, mergeStVariables, parseStVariableUpdate } from '../compatibility/st-shell-semantics.mjs';
import { readLegacyTemplateExtension } from '../compatibility/legacy-template-namespace.mjs';
import { compileLegacyWorkshopVariables, normalizeLegacyWorkshopField, normalizeLegacyWorkshopType, validateLegacyWorkshopValue } from '../compatibility/st-compat/legacy-workshop-card/variables.mjs';
import { compileTemplateFields, compileTemplateState } from './author-template-state.mjs';
import { consumeTemplateReply, templateRoot } from './author-template-updates.mjs';
import { consumeObjectReply } from './author-object-rule.mjs';
import { uiTemplateUpdateDialect } from '../compatibility/st-compat/legacy-workshop-card/ui-template-updates.mjs';
import { clone, failure, jsonData, object } from './protocol.mjs';
import { authorJsonStateDomains, mergeAuthorJsonState } from './author-json-state.mjs';

/** 旧平铺档按字段投影，新导入的独立面板先按 ID 确认本档来源。 */
export function uiTemplatePayload(pack, state) {
  return pack.authorState.uiTemplates.map(template => {
    const values = pack.authorState.namespaced ? state[template.id] : state;
    if (!object(values)) throw failure('AUTHOR_STATE_INVALID', '本档缺少已声明的面板状态', { templateId: template.id });
    const names = new Set((template.fields ?? []).map(row => row.field));
    return { id: template.id, variables: Object.fromEntries(Object.entries(values).filter(([key]) => names.has(key))) };
  });
}

const keywords = ['type', 'properties', 'required', 'additionalProperties', 'items', 'enum',
  'minimum', 'maximum', 'minLength', 'maxLength', 'minItems', 'maxItems'];
function inferred(value, mergeSlots = false) {
  const schema = inferMvuSchema(value);
  const flexible = node => {
    delete node.required;
    if (mergeSlots && node.type === 'null') node.type = 'any';
    Object.values(node.properties ?? {}).forEach(flexible);
  };
  flexible(schema);
  return schema;
}
function dataSchema(declaration, initial, mergeSlots = false) {
  if (!object(declaration)) return inferred(initial, mergeSlots);
  const schema = Object.fromEntries(keywords.filter(key => Object.hasOwn(declaration, key))
    .map(key => [key, clone(declaration[key])]));
  if (schema.type == null || typeof schema.type === 'string' && !schema.type.trim())
    schema.type = inferred(initial, mergeSlots).type;
  schema.type = normalizeLegacyWorkshopType(schema.type, initial);
  if (['number', 'integer'].includes(schema.type) && typeof initial === 'string') {
    const field = normalizeLegacyWorkshopField('initial', declaration, initial, 'variableSchema');
    schema.type = field.type;
    delete schema.minimum;
    delete schema.maximum;
  }
  if (schema.type === 'object') {
    schema.properties = Object.fromEntries(Object.entries(declaration.properties ?? {}).map(([key, value]) =>
      [key, dataSchema(value, initial?.[key], mergeSlots)]));
    for (const [key, value] of Object.entries(initial ?? {})) schema.properties[key] ??= inferred(value, mergeSlots);
    schema.additionalProperties ??= declaration.properties === undefined;
  }
  if (schema.type === 'array') {
    const itemType = /^array<([^<>]+)>$/.exec(declaration.type)?.[1];
    if (declaration.items || itemType) schema.items = dataSchema(declaration.items ?? { type: itemType }, initial?.[0], mergeSlots);
  }
  return schema;
}

// The narrow legacy reader is also used outside AT intake. It does not grant
// the broader set of direct array addresses available to a reviewed AT import.
function legacyStateTemplates(source) {
  const rows = source.uiTemplates ?? readLegacyTemplateExtension(source.extensions) ?? [];
  return Object.entries(rows).filter(([, row]) => row.enabled !== false && !row.disabled)
    .map(([index, row]) => ({ row, index }));
}

/** One initial-data owner for both ordinary intake and explicitly granted schemas. */
export function collectCardInitialState(mapped, selectedBook, templates, { classicMvu = false } = {}) {
  const original = mapped.originalCard ?? JSON.parse(Buffer.from(mapped.unmappedOriginal.data, 'base64').toString('utf8')).card;
  const source = original.data ?? original.character ?? original;
  let initial = clone(mapped.card.data.extensions.clean_room_mapping.mvu.stat_data);
  const sources = [];
  if (source.initialVariableState) initial = mergeStVariables(initial, source.initialVariableState);
  const book = selectedBook ?? (source.extensions?.local_worldbook ? mapped.originalWorldbook : source.character_book);
  let initIndex;
  for (const [index, row] of (book?.entries ?? []).entries()) {
    if (!/\[initvar\]/iu.test(row.comment ?? row.name ?? '')) continue;
    initIndex = index;
    initial = mergeStVariables(initial, parseCardInitVariables(row.content));
    sources.push(`character_book.entries[${index}]`);
  }
  for (const { row, index, sourcePath } of templates ?? legacyStateTemplates(source)) {
    if (!row.initialVariableState) continue;
    initial = mergeStVariables(initial, row.initialVariableState);
    sources.push((sourcePath ?? `uiTemplates[${index}]`) + '.initialVariableState');
  }
  const { first_mes, alternate_greetings, extensions } = mapped.card.data;
  // Only the verified bundle mapper issues this projection. An ordinary
  // input can contain an identically named field on its original card.
  const seeds = extensions.embedded_opening_states;
  const describedInit = classicMvu && !seeds && initIndex !== undefined
    ? classicMvuInitialForImport({ original, mapped, book, initial }) : undefined;
  const states = seeds && new Map(seeds.versions.map(row => [row.id, row.initialState]));
  const openings = [{ text: first_mes, sourcePath: 'first_mes', seed: seeds?.first, slot: 'first' },
    ...(alternate_greetings ?? []).map((text, i) => ({ text, sourcePath: `alternate_greetings[${i}]`,
      seed: seeds?.alternates[i], slot: `alternates[${i}]` }))]
    .filter(row => row.text);
  const openingStates = openings.map(({ text, sourcePath, seed, slot }) => {
    if (!seed) return parseOpeningInitVariables(text, sourcePath, initial, { describedInit });
    const state = seed.variableVersionId === null ? {} : states.get(seed.variableVersionId);
    if (!state) throw failure('CARD_EMBEDDED', '开场绑定的变量版本已缺失');
    const opening = parseOpeningInitVariables(text, sourcePath, state);
    opening.state ??= state;
    opening.sources.unshift(`data.extensions.embedded_opening_states.${slot}.variableVersionId`);
    return opening;
  });
  return { initial, sources, openingStates, errors: openingStates.flatMap(row => row.errors),
    ...(describedInit && { describedInit, classicInitIndex: initIndex }) };
}

/** Explicit intake grant; read authored data without enabling its scripts or lore. */
export function compileAuthorState(mapped, grant, initialData, { stCompatibility = false, independent, templates, mainModel } = {}) {
  if (grant === undefined) return null;
  if (!object(grant) || Object.keys(grant).some(key => key !== 'enabled') || typeof grant.enabled !== 'boolean')
    throw failure('AUTHOR_STATE_INVALID', '原状态导入需逐卡声明 enabled 布尔值');
  if (!grant.enabled) return null;
  if (independent) return compileTemplateState(independent, dataSchema);
  const original = mapped.originalCard ?? JSON.parse(Buffer.from(mapped.unmappedOriginal.data, 'base64').toString('utf8')).card;
  const source = original.data ?? original.character ?? original;
  const { initial, sources } = initialData ?? collectCardInitialState(mapped, undefined, templates);
  const definitions = clone(mapped.card.data.extensions.clean_room_mapping.mvu.definitions);
  const mvuSchema = source.mvu?.schema ?? source.extensions?.mvu?.schema;
  if (mvuSchema) assertMvuSchema(mvuSchema);
  for (const schema of [source.variableSchema, mvuSchema])
    if (schema) definitions.push(schema);
  const modes = new Set(), uiTemplates = [];
  let schemaAuthored = Boolean(mvuSchema || source.variableSchema);
  for (const entry of templates ?? legacyStateTemplates(source)) {
    const { row: template, index, sourcePath } = entry;
    if (template.variableSchema) { definitions.push(template.variableSchema); schemaAuthored = true; }
    if (template.updateMode) modes.add(template.updateMode);
    const { fields } = sourcePath ? compileTemplateFields(entry) : compileLegacyWorkshopVariables(template, index);
    uiTemplates.push({ id: template.id ?? `legacy-workshop-template-${index}`, ...(sourcePath && { sourcePath }),
      fields, updateDialect: uiTemplateUpdateDialect(template) });
  }
  if ([...modes].some(mode => mode !== 'merge' && mode !== 'auto' && !(mainModel && mode === 'mainModel')))
    throw failure('AUTHOR_STATE_INVALID', '原模板更新模式尚未接入', { modes: [...modes] });
  const mergeMode = modes.has('merge') || modes.has('auto');
  // Upstream rebuilds inferred schema from current data after updates. Only authored
  // schemas are permanent constraints; the ST opt-in fixes root membership instead.
  const schemaInferred = stCompatibility && !mergeMode && !schemaAuthored;
  const properties = {};
  for (const [key, value] of Object.entries(initial)) {
    let declaration;
    for (const candidate of definitions) {
      const fields = candidate?.schema?.properties ?? candidate?.fieldDefinitions ?? candidate?.properties ?? candidate;
      const found = Array.isArray(fields) ? fields.find(row => (row.key ?? row.name ?? row.id) === key) : fields?.[key];
      if (found !== undefined) declaration = found;
    }
    properties[key] = dataSchema(declaration, value, mergeMode && !mvuSchema);
  }
  const schema = mvuSchema ? clone(mvuSchema) : { type: 'object', properties, required: Object.keys(initial), additionalProperties: false };
  if (mvuSchema) {
    for (const [key, declaration] of Object.entries(mvuSchema.properties ?? {})) {
      if (!Object.hasOwn(initial, key)) throw failure('AUTHOR_STATE_INVALID', `原状态字段 ${key} 缺少初值`);
      properties[key] = clone(declaration);
    }
  }
  assertMvuSchema(schema);
  const stateSchema = Object.fromEntries(Object.entries(initial).map(([key, value]) => [key,
    { type: properties[key].type, initial: value, label: key, schema: properties[key],
      ...(schemaInferred ? { schemaInferred: true } : {}) }]));
  return { stateSchema, declaration: { enabled: true, protocol: mainModel ? 'mainModel' : mergeMode ? 'merge' : 'MVU', schema, sources,
    ...(initialData?.classicInitIndex !== undefined && { classicInitIndex: initialData.classicInitIndex }),
    ...(schemaAuthored ? { schemaAuthored: true } : {}),
    ...(uiTemplates.length ? { uiTemplates } : {}) } };
}

export function validateAuthorState(declaration) {
  if (!object(declaration) || declaration.enabled !== true || !['merge', 'MVU', 'mainModel'].includes(declaration.protocol) ||
    Object.keys(declaration).some(key => !['enabled', 'protocol', 'schema', 'sources', 'uiTemplates', 'schemaAuthored', 'commandRoots', 'namespaced', 'classicInitIndex'].includes(key)) ||
    declaration.namespaced !== undefined && declaration.namespaced !== true ||
    declaration.schemaAuthored !== undefined && typeof declaration.schemaAuthored !== 'boolean' ||
    !Array.isArray(declaration.sources)) throw failure('AUTHOR_STATE_INVALID', '原状态授权或协议声明无效');
  assertMvuSchema(declaration.schema);
  if (declaration.classicInitIndex !== undefined && (!Number.isSafeInteger(declaration.classicInitIndex) ||
      declaration.classicInitIndex < 0 || declaration.protocol !== 'MVU' || declaration.schemaAuthored ||
      declaration.namespaced || declaration.uiTemplates))
    throw failure('AUTHOR_STATE_INVALID', '经典 MVU 初值须来自原卡的唯一初值条目');
  if (declaration.commandRoots !== undefined && (declaration.protocol !== 'MVU' || !Array.isArray(declaration.commandRoots)
      || declaration.commandRoots.some(key => typeof key !== 'string' || !Object.hasOwn(declaration.schema.properties ?? {}, key))))
    throw failure('AUTHOR_STATE_INVALID', '开场变量命令只能管理已声明的 MVU 根键');
  if (declaration.uiTemplates !== undefined && (!Array.isArray(declaration.uiTemplates) || declaration.uiTemplates.some(row =>
    !object(row) || typeof row.id !== 'string' || !Array.isArray(row.fields))))
    throw failure('AUTHOR_STATE_INVALID', '原模板更新目标声明无效');
}

// Opening views retain the same frozen book and scripts. Check them once at
// pack load, not at every command or settlement projection.
const classicBooks = new WeakMap();
export function bindClassicMvuBook(pack) {
  const index = pack.authorState?.classicInitIndex;
  const invalid = () => failure('AUTHOR_STATE_INVALID', '经典 MVU 的原书初值、开场或核心声明已不匹配，请从原卡重新导入。');
  for (const [openings, states] of [[pack.openings, pack.openingStates], [pack.groupOpenings, pack.groupOpeningStates]]) {
    if (index === undefined) {
      if (states?.some(state => state?.authorState?.classicInitIndex !== undefined)) throw invalid();
      continue;
    }
    for (const [slot, text] of (openings ?? []).entries()) {
      const selected = states?.[slot], declaration = selected?.authorState;
      // Parse initializers only: do not run the opening commands a second time.
      if (parseOpeningInitVariables(text, 'opening').state !== undefined) {
        if (!declaration || declaration.classicInitIndex !== undefined) throw invalid();
      } else if (selected && (declaration?.classicInitIndex !== index || declaration.sources.length !== 1 ||
          !/\.update$/.test(declaration.sources[0]))) throw invalid();
    }
  }
  if (index === undefined) return;
  const entries = pack.stCompatibility?.worldbook.entries, scripts = pack.originalHelper?.scripts;
  if (!scripts?.length || pack.externalWorldbooks?.length || pack.variableUpdateRules?.length ||
      entries?.[index]?.id !== 'lore-' + index || !isDeepStrictEqual(pack.authorState.sources, ['character_book.entries[' + index + ']']))
    throw invalid();
  for (const [slot, row] of entries.entries()) {
    if (declaresMvuSubmit(row) || /\[initvar\]/iu.test(row.comment ?? row.name ?? '') !== (slot === index)) throw invalid();
  }
  const plan = compileMvuHelpers(scripts);
  const initial = classicMvuSetSource(plan, scripts, diagnoseScripts(scripts, plan),
    parseCardInitVariables(entries[index].content), { $meta: pack.stateSchema.$meta?.initial });
  if (!initial) throw invalid();
  classicBooks.set(pack.stCompatibility, { index, scripts, initial });
}

/** Only the author-script save boundary calls this; model proposals never establish roots. */
export function prepareAuthorStateInitialization(pack, session, state) {
  if (!pack.stCompatibility || session.turns.length || session.pendingInput) return;
  jsonData(state);
  if (!object(state)) throw failure('AUTHOR_STATE_INVALID', '作者初值需要 JSON 对象');
  const selected = (session.openingMode === 'group' ? pack.groupOpeningStates : pack.openingStates)?.[session.openingIndex ?? 0];
  const current = session.authorStateInitialization ?? selected ?? pack;
  const stateSchema = clone(current.stateSchema);
  const declaration = current.authorState ?? pack.authorState;
  // An authored root schema is a real constraint, unlike an empty import-time inference.
  if (declaration?.schemaAuthored || declaration?.schema && !Object.values(stateSchema).every(field => field.schemaInferred === true) && Object.keys(stateSchema).length) return;
  const added = Object.keys(state).filter(key => !Object.hasOwn(stateSchema, key));
  if (!added.length) return;
  for (const key of added) {
    const schema = inferred(state[key]);
    stateSchema[key] = { type: schema.type, initial: clone(state[key]), label: key, schema, schemaInferred: true };
  }
  session.authorStateInitialization = { stateSchema,
    ...(declaration ? { authorState: { ...clone(declaration), schema: { ...clone(declaration.schema),
      properties: Object.fromEntries(Object.entries(stateSchema).map(([key, field]) => [key, clone(field.schema ?? inferred(field.initial))])),
      required: Object.keys(stateSchema) } } } : {}) };
}

/** The projected writable roots and the reducer use the same structured command evidence. */
export function mvuAuthority(pack, text, before) {
  const owned = new Set(pack.authorState.commandRoots);
  const blocks = findUpdateMarkupBlocks(text, 'update');
  if (blocks.some(block => !block.closed)) throw failure('ST_VARIABLE_INCOMPLETE', 'MVU 变量更新块未完整结束');
  if (!blocks.length && !findUpdateMarkupBlocks(text, 'patch').length) return { owned, state: before };
  const index = pack.authorState.classicInitIndex;
  const book = index === undefined ? undefined : classicBooks.get(pack.stCompatibility);
  if (index !== undefined && (book?.index !== index || book.scripts !== pack.originalHelper?.scripts))
    throw failure('AUTHOR_STATE_INVALID', '没有本作已核对的经典 MVU 初值');
  const update = parseStVariableUpdate(text, before, undefined, { core: true, writeRoots: owned,
    ...(book && { describedInit: book.initial, atomicCommands: true }),
    ...(pack.stCompatibility ? { tolerant: true, schema: pack.authorState.schema } : {}) });
  return { owned, state: update.state, errors: update.errors };
}

/** Convert original protocol proposals to the store's internal net operations once. */
export function originalStateProposal(pack, text, result, before, onTemplateBlocks, objectTemplate) {
  if (!pack.authorState?.enabled) return result;
  const patch = result.stateDelta ?? {};
  jsonData(patch);
  if (!object(patch)) throw failure('STATE_DELTA_INVALID', '状态增量需要对象');
  if (pack.authorState.protocol === 'mainModel') {
    if (Object.keys(patch).length) throw failure('STATE_DELTA_INVALID', '主笔单表只接受本楼原答，后台状态变化须为空对象。');
    if (!objectTemplate) return { ...result, stateDelta: {} };
    const update = consumeObjectReply(objectTemplate, text, before);
    onTemplateBlocks?.(update.blocks.map(({ targets }) => ({ targets: clone(targets) })));
    return { ...result, stateDelta: netOperations(before, update.candidate) };
  }
  if (pack.authorState.protocol === 'merge') {
    const domains = authorJsonStateDomains(pack), namespaced = pack.authorState.namespaced === true;
    const templates = pack.authorState.uiTemplates ?? [];
    const mergeVariables = (current, delta, template) =>
      mergeAuthorJsonState(current, delta, namespaced ? domains[template.id] : domains);
    const update = objectTemplate ? consumeObjectReply(objectTemplate, text, before)
      : consumeTemplateReply(templates, text, before, namespaced, domains, mergeVariables);
    // The net delta loses same-value writes. Let a read-only check see the
    // actual targets without replaying the parser or exposing block values.
    onTemplateBlocks?.(update.blocks.map(({ targets }) => ({ targets: clone(targets) })));
    const remaining = clone(patch);
    // A body block owns the addressed fields, including same-value writes. It
    // does not own every other field or the same key in a sibling template.
    for (const block of update.blocks) for (const target of block.targets) {
      const owner = namespaced ? remaining[target.templateId] : remaining;
      if (object(owner)) for (const key of target.fields) delete owner[templateRoot(templates[0], key)];
    }
    if (!namespaced) {
      const next = update.settle ? update.settle(remaining) : mergeVariables(update.candidate, remaining);
      const stateDelta = netOperations(before, next);
      if (templates.length === 1) {
        const [template] = templates;
        for (const { field, readonly } of template.fields) {
          if (readonly === true && Object.hasOwn(remaining, field) && Object.hasOwn(stateDelta, field))
            throw failure('STATE_DELTA_INVALID', '固定变量不得更新', { templateId: template.id, field });
        }
      }
      return { ...result, stateDelta };
    }
    const next = update.candidate;
    for (const [id, changes] of Object.entries(remaining)) {
      const template = templates.find(item => item.id === id);
      if (!template || !object(changes))
        throw failure('STATE_DELTA_INVALID', '请按原模板 ID 提交这块面板的变量对象', { templateId: id });
      const values = mergeVariables(next[id], changes, template);
      for (const key of Object.keys(changes)) {
        const field = template.fields.find(row => row.field === key);
        if (!field) throw failure('STATE_DELTA_INVALID', '该面板没有声明此变量', { templateId: id, field: key });
        validateLegacyWorkshopValue(field, values[key]);
        if (field.readonly && !isDeepStrictEqual(values[key], next[id][key]))
          throw failure('STATE_DELTA_INVALID', '固定变量不得更新', { templateId: id, field: key });
      }
      next[id] = values;
    }
    return { ...result, stateDelta: netOperations(before, next) };
  }
  const { owned, state, errors } = mvuAuthority(pack, text, before);
  if (!owned.size && !errors) return result;
  const delta = clone(patch);
  for (const key of owned) delete delta[key];
  Object.assign(delta, netOperations(before, state));
  return { ...result, stateDelta: delta, ...(errors ? { stateDeltaSkipped: errors } : {}) };
}

function netOperations(before, after) {
  return Object.fromEntries([...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter(key => !isDeepStrictEqual(before[key], after[key])).map(key => [key, { set: clone(after[key]) }]));
}

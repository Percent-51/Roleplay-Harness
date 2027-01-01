import { mapParsedCleanRoomCard, parseCleanRoomCard } from '../compatibility/clean-room-card-mapper.mjs';
import { importCharx } from '../compatibility/charx-and-portable-backup.mjs';
import { resolveExternalWorldbooks } from '../compatibility/external-worldbooks.mjs';
import { compileDisplayTemplate, safeDisplayCss } from '../compatibility/play-display-regex.mjs';
import { clone, failure, freeze, identifier, jsonData, object, requireText } from './protocol.mjs';
import { openStoryActionCatalog, validateActionCatalog } from './action-catalog.mjs';
import { preserveLegacyCardRules, validateLegacyCardRules, legacyWorldbookRows } from './legacy-card-compat.mjs';
import { workRecallLexicon } from '../memory-service/v2/work-recall.mjs';
import { validateWriterIsolation } from './writer-isolation.mjs';
import { publicationDeclaration } from '../publication-guard/index.mjs';
import { validateTargetLength } from './target-length.mjs';
import { validateWritingSpecification } from '../writing-presets/specification.mjs';
import { settingInjectionPolicy } from './setting-injection.mjs';
import { workshopSemanticsPolicy } from '../compatibility/workshop-semantics.mjs';
import { bindClassicMvuBook, collectCardInitialState, compileAuthorState, validateAuthorState } from './author-state.mjs';
import { bindTemplateUpdates, validateTemplateUpdates } from './author-template-updates.mjs';
import { grantedTemplateSource, independentTemplateSources, mainModelGrant, validateFlatTemplateGrant, validateTemplateState } from './author-template-state.mjs';
import { validateMvuState } from '../compatibility/st-compat/mvu-protocol.mjs';
import { collectOriginalCardUi } from './original-card-ui.mjs';
import { bindImportedOpening } from './opening-display-source.mjs';
import { displayHostMacros, expandHostMacros, projectHostMacroValues } from '../compatibility/st-compat/display-host-macros.mjs';
import { authorRuleProjection } from './author-state-rules.mjs';
import { declaredFormulasEnabled, extractDeclaredFormulas } from './declared-formulas.mjs';
import { activeOwnerRules, extractDeclaredOwners, naturalOwnersFor } from './declared-owners.mjs';
import { isDeepStrictEqual } from 'node:util';
import { parseOpeningInitVariables } from '../compatibility/st-compat/card-formats.mjs';
import { diagnoseImportedFields } from './import-field-diagnostics.mjs';
import { collectOriginalHelper, validateOriginalHelper } from './helper-read-projection.mjs';
import { validateStyleRecall } from './style-recall.mjs';
import { normalizeEnginePreset, normalizeHotPush } from './engine-preset.mjs';

export const PACK_FORMAT = 'agent-tavern-pack/v1';
export const CARD_SOURCE_FAMILY = Object.freeze({ native: 'native', st: 'legacy-st', workshop: 'legacy-workshop' });

function validateCardOrigin(origin) {
  if (!object(origin) || !Object.values(CARD_SOURCE_FAMILY).includes(origin.family))
    throw failure('PACK_INVALID', 'cardOrigin.family 需要已知的作品来源');
  if (origin.differences === undefined) return;
  if (!Array.isArray(origin.differences)) throw failure('PACK_INVALID', 'cardOrigin.differences 需要数组');
  for (const [index, row] of origin.differences.entries()) {
    if (!object(row) || typeof row.kind !== 'string' || !row.kind.trim() || typeof row.behavior !== 'string' || !row.behavior.trim())
      throw failure('PACK_INVALID', `cardOrigin.differences[${index}] 需要非空文本 kind 和 behavior`);
  }
}

const scalarTypes = ['integer', 'number', 'boolean', 'string', 'enum'];
const types = [...scalarTypes, 'array', 'object', 'null'];
export function validateState(schema, state) {
  if (!object(state) || Object.keys(state).length !== Object.keys(schema).length ||
    Object.keys(state).some(key => !Object.hasOwn(schema, key))) throw failure('STATE_INVALID', '变量表须恰好覆盖声明变量');
  for (const [key, rule] of Object.entries(schema)) {
    const value = state[key];
    if (rule.schemaInferred === true) { jsonData(value); continue; }
    if (rule.schema) {
      validateMvuState({ [key]: value }, { id: 'at-author-state', version: 1,
        schema: { type: 'object', properties: { [key]: rule.schema }, required: [key], additionalProperties: false } });
      if (!scalarTypes.includes(rule.type)) continue;
    }
    const valid = rule.type === 'integer' ? Number.isSafeInteger(value) : rule.type === 'number' ? typeof value === 'number' && Number.isFinite(value)
      : rule.type === 'boolean' ? typeof value === 'boolean' : rule.type === 'enum' ? rule.enum.includes(value)
      : rule.type === 'array' ? Array.isArray(value) : rule.type === 'object' ? object(value)
      : rule.type === 'null' ? value === null : typeof value === 'string';
    if (!valid || ['number', 'integer'].includes(rule.type) && (value < (rule.min ?? -Infinity) || value > (rule.max ?? Infinity)) ||
      typeof value === 'string' && value.length > (rule.maxLength ?? Infinity)) throw failure('STATE_INVALID', `变量 ${key} 类型或边界不合法`);
  }
  return clone(state);
}
export function initialState(pack, session) {
  pack = packForSession(pack, session);
  const state = Object.fromEntries(Object.entries(pack.stateSchema).map(([key, rule]) => [key, clone(rule.initial)]));
  if (session?.userName === undefined) return state;
  const { user, char } = displayHostMacros({ user: session.userName, char: pack.characters[0].name, messageVariables: false });
  return projectHostMacroValues(state, { user, char });
}
// Moving an unrelated entry changes the display index, not the identity of an approved source.
function formulaBinding({ rules, calendar }) {
  const binding = rule => ({ ...rule, sources: rule.sources.map(source =>
    source.source === 'worldbook' && source.entryId
      ? { ...source, sourcePath: source.sourcePath.replace(/^worldbook\[\d+\]/u, 'worldbook') } : source) });
  return { rules: rules.map(binding), calendar: calendar && binding(calendar) };
}

// Only the numeric entry position may drift; the entry ID, key index and declaration still bind.
function sameNaturalOwners(approved, current) {
  if (isDeepStrictEqual(approved, current)) return true;
  if (!Array.isArray(approved?.bindings) || !Array.isArray(current?.bindings)) return false;
  const aligned = clone(current);
  for (const [i, binding] of aligned.bindings.entries()) {
    for (const [j, alias] of binding.aliases.entries()) {
      const path = approved.bindings[i]?.aliases?.[j]?.sourcePath;
      if (!/^stCompatibility\.worldbook\.entries\[\d+\]$/u.test(path)) return false;
      alias.fieldPath = path + alias.fieldPath.slice(alias.sourcePath.length);
      alias.sourcePath = path;
    }
  }
  return isDeepStrictEqual(approved, aligned);
}

export function checkedNaturalOwners(pack) {
  const current = naturalOwnersFor(pack);
  if (!sameNaturalOwners(pack.naturalOwners, current))
    throw failure('PACK_INVALID', '自然叙事归属的身份或别名来源已变化，请重新核对原卡。');
  return current;
}

// Compare executable declarations, not starting balances or the names occupying a slot.
export function changedRuleGroups(selected, { formulas, owners }) {
  const changed = [];
  if (formulas) {
    const actual = extractDeclaredFormulas(selected);
    if (!isDeepStrictEqual(formulaBinding(formulas), formulaBinding(actual))) changed.push('formulas');
  }
  if (owners) {
    const actual = extractDeclaredOwners(selected);
    if (!isDeepStrictEqual(owners.groups, actual.groups) || (owners.natural &&
        !sameNaturalOwners(owners.natural, naturalOwnersFor(selected, actual))) ||
        !isDeepStrictEqual(owners.rejected.filter(row => row.blocked), actual.rejected.filter(row => row.blocked))) changed.push('owners');
  }
  return changed;
}

const selectedPacks = new WeakMap();
export function validateRuleAdoption(pack, previous) {
  // An edited pack may keep a reviewed binding, not create one by copying
  // a template or changing the protocol of a previously approved work.
  if (previous && pack.authorState?.enabled &&
      (pack.authorState.protocol === 'mainModel' || previous.authorState?.protocol === 'mainModel') &&
      (!isDeepStrictEqual(pack.authorState, previous.authorState) ||
       !isDeepStrictEqual(pack.variableUpdateRules, previous.variableUpdateRules)))
    throw failure('AT_RULES_STALE', '主笔单表的原条、初值或声明已变，请从来源卡重新核对后另建。');
  const initIndex = pack.authorState?.classicInitIndex;
  if (previous && initIndex !== undefined && (pack.id !== previous.id || previous.authorState?.classicInitIndex !== initIndex ||
      !isDeepStrictEqual(pack.stCompatibility.worldbook.entries[initIndex], previous.stCompatibility?.worldbook.entries[initIndex]) ||
      !isDeepStrictEqual(pack.originalHelper.scripts, previous.originalHelper?.scripts)))
    throw failure('AT_RULES_STALE', '经典 MVU 的初值条目或核心来源已变，请从来源卡重新核对后另建。');
  if (pack.declaredOwners !== 'on' && pack.declaredFormulas !== 'on') return;
  const people = activeOwnerRules(pack);
  const formulas = pack.declaredFormulas === 'on' && extractDeclaredFormulas(pack);
  if (people && formulas) {
    const fields = new Set([...people.groups, ...people.blocked].flatMap(row => row.fields));
    if (formulas.ownedFields.some(field => fields.has(field))) throw failure('PACK_INVALID', '公式与人物归属不能同时管理同一字段');
  }
  if (previous && ((people && (previous.declaredOwners !== 'on' || !sameNaturalOwners(previous.naturalOwners, pack.naturalOwners))) ||
      (formulas && previous.declaredFormulas !== 'on') ||
      changedRuleGroups(pack, { formulas: formulas && extractDeclaredFormulas(previous),
        owners: people && { ...extractDeclaredOwners(previous), natural: previous.naturalOwners } }).length))
    throw failure('AT_RULES_STALE', '已启用的规则发生变化，请从来源卡重新核对后另建。');
  for (const [openingMode, states] of [['single', pack.openingStates], ['group', pack.groupOpeningStates]])
    for (const [openingIndex, state] of (states ?? []).entries()) if (state) packForSession(pack, { openingMode, openingIndex });
}

/** A selected greeting's state and schema travel together; the original pack stays immutable. */
export function packForSession(pack, session) {
  const group = session?.openingMode === 'group';
  const openings = group ? pack.groupOpenings : pack.openings;
  const index = session?.openingIndex ?? (session?.opening === undefined ? undefined : openings?.indexOf(session.opening));
  const selected = (group ? pack.groupOpeningStates : pack.openingStates)?.[index];
  const state = session?.authorStateInitialization ?? selected;
  if (!state) return pack;
  if (session?.authorStateInitialization &&
      (pack.authorState?.classicInitIndex !== undefined || state.authorState?.classicInitIndex !== undefined)) {
    // Helper initialization can extend the schema, not change the selected
    // greeting's source. A missing declaration would fall back to the main book.
    const expected = (selected ?? pack).authorState;
    if (!state.authorState || state.authorState.classicInitIndex !== expected?.classicInitIndex ||
        state.authorState.protocol !== expected.protocol || !isDeepStrictEqual(state.authorState.sources, expected.sources))
      throw failure('AUTHOR_STATE_INVALID', '本档初始化与所选开场的经典 MVU 初值来源不符。');
  }
  const rules = pack.declaredFormulas === 'on' || pack.declaredOwners === 'on';
  const cacheable = rules && Object.isFrozen(pack) && Object.isFrozen(state);
  const cached = cacheable && selectedPacks.get(pack)?.get(state);
  if (cached) return cached;
  const active = { ...pack, stateSchema: state.stateSchema,
    ...(state.authorState ? { authorState: state.authorState } : {}) };
  // An independent initialization can happen to repeat the base values. It
  // did not bind the original table and book together at intake.
  if (pack.variableUpdateRules?.some(rule => rule.templateBinding?.objectBook))
    active.variableUpdateRules = pack.variableUpdateRules.map(rule => {
      if (!rule.templateBinding?.objectBook) return rule;
      const { templateBinding, ...declaration } = rule;
      return declaration;
    });
  if (!rules) return active;
  if (cacheable) Object.freeze(active);
  if (active.authorState?.enabled && ['MVU', 'merge', 'mainModel'].includes(active.authorState.protocol) ||
      changedRuleGroups(active, { formulas: pack.declaredFormulas === 'on' && extractDeclaredFormulas(pack),
        owners: pack.declaredOwners === 'on' && { ...extractDeclaredOwners(pack), natural: pack.naturalOwners } }).length)
    throw failure('PACK_INVALID', '当前开场或初始化改变了已确认的 AT 规则，请重新核对作品。');
  if (cacheable) {
    if (!selectedPacks.has(pack)) selectedPacks.set(pack, new WeakMap());
    selectedPacks.get(pack).set(state, active);
  }
  return active;
}

function importedStateSchema(initial) {
  return Object.fromEntries(Object.entries(initial).map(([key, value]) => {
    const type = value === null ? 'null' : Array.isArray(value) ? 'array'
      : typeof value === 'number' ? Number.isSafeInteger(value) ? 'integer' : 'number' : typeof value;
    return [key, { type, initial: value, label: key }];
  }));
}
export function applyStateDelta(schema, state, delta = {}) {
  jsonData(delta);
  if (!object(delta)) throw failure('STATE_DELTA_INVALID', '状态增量需要对象');
  const next = clone(state);
  for (const [key, operation] of Object.entries(delta)) {
    if (!Object.hasOwn(schema, key)) throw failure('STATE_DELTA_INVALID', `变量 ${key} 未声明`, { field: key, reason: 'undeclared-key' });
    if (!object(operation) || Object.keys(operation).length !== 1) throw failure('STATE_DELTA_INVALID', `变量 ${key} 需要且只能包含一个 set 或 add 操作`,
      { field: key, reason: 'operation-shape', operationKeys: object(operation) ? Object.keys(operation) : [] });
    if (Object.hasOwn(operation, 'set')) next[key] = operation.set;
    else if (Object.hasOwn(operation, 'add') && ['integer', 'number'].includes(schema[key].type) && typeof operation.add === 'number' && Number.isFinite(operation.add)) next[key] += operation.add;
    else if (Object.hasOwn(operation, 'add')) throw failure('STATE_DELTA_INVALID', `变量 ${key} 的增量操作非法`);
    else throw failure('STATE_DELTA_INVALID', `变量 ${key} 的操作名未声明`,
      { field: key, reason: 'operation-shape', operationKeys: Object.keys(operation) });
    if (schema[key].readonly && next[key] !== state[key]) throw failure('STATE_DELTA_INVALID', `变量 ${key} 由作者声明固定不变`);
  }
  return validateState(schema, next);
}
// A compatibility key is a literal JSON property, not an expression or a
// wildcard. Keep the older dotted syntax separate from single labels.
function importedLabel(key) {
  if (key.includes('.')) return /^[\w\u4e00-\u9fff-]+(?:\.[\w\u4e00-\u9fff-]+)+$/.test(key) &&
    !key.split('.').some(segment => ['__proto__', 'constructor', 'prototype'].includes(segment));
  return /[\p{L}\p{N}]/u.test(key) && /^[\p{L}\p{M}\p{N}\p{Pc}\p{Pd}\p{Script_Extensions=Han}*$]+$/u.test(key);
}

const identityKey = /^(?:\{\{\s*(?:user|char)\s*\}\}|<(?:user|char|bot)>)$/i;

// This exception belongs to one greeting, not to the pack's ordinary keys.
// Recheck the actual command on pack intake, including a normalized reimport.
function openingIdentityRoots(pack, selected, greeting) {
  if (!pack.stCompatibility || !object(selected.stateSchema)) return;
  const names = Object.keys(selected.stateSchema).filter(key => identityKey.test(key));
  if (!names.length) return;
  const declaration = selected.authorState;
  if (Boolean(declaration) !== Boolean(pack.authorState) || declaration &&
    (declaration.protocol !== 'MVU' || declaration.schemaAuthored || pack.authorState.protocol !== 'MVU' || pack.authorState.schemaAuthored)) return;
  const { commandRoots, state } = parseOpeningInitVariables(greeting, 'opening', initialState(pack));
  return new Set(names.filter(key => commandRoots?.includes(key) &&
    (!declaration || Array.isArray(declaration.commandRoots) && declaration.commandRoots.includes(key) && selected.stateSchema[key]?.schemaInferred === true) &&
    isDeepStrictEqual(state[key], selected.stateSchema[key]?.initial)));
}

/** Only the new-session path binds data. Never interpolate a player into executable source. */
export function bindOpeningIdentity(pack, openingMode, openingIndex, identity) {
  const selected = (openingMode === 'group' ? pack.groupOpeningStates : pack.openingStates)?.[openingIndex];
  if (!selected || !Object.keys(selected.stateSchema).some(key => identityKey.test(key))) return;
  const conflict = () => failure('OPENING_IDENTITY_INVALID', '这个开场无法用当前名字建立独立的角色记录。请换一个名字或选择其他开场。');
  function bindKey(key) {
    if (!identityKey.test(key)) return key;
    const name = expandHostMacros(key, identity);
    if (!importedLabel(name) || /[.*$]/u.test(name) || ['__proto__', 'prototype', 'constructor'].includes(name)) throw conflict();
    return name;
  }
  function fields(source, project) {
    const result = new Map();
    for (const [key, value] of Object.entries(source)) {
      const name = bindKey(key);
      if (result.has(name)) throw conflict();
      result.set(name, project(value, key, name));
    }
    return Object.fromEntries(result);
  }
  const data = value => Array.isArray(value) ? value.map(data) : object(value) ? fields(value, data) : value;
  const schema = node => ({ ...node,
    ...(node.properties && { properties: fields(node.properties, schema) }),
    ...(node.required && { required: node.required.map(bindKey) }),
    ...(node.items && { items: schema(node.items) }) });
  const stateSchema = fields(selected.stateSchema, (rule, key, name) => {
    if (key === name) return rule;
    // The command executor treats this first path component as an envelope.
    if (name === 'stat_data') throw conflict();
    return { ...rule, initial: data(rule.initial), ...(rule.label === key && { label: name }),
      ...(rule.schema && { schema: schema(rule.schema) }) };
  });
  const declaration = selected.authorState;
  if (!declaration) return { stateSchema };
  const root = declaration.schema;
  const authorState = { ...declaration, commandRoots: declaration.commandRoots.map(bindKey), schema: { ...root,
    properties: fields(root.properties, (item, key, name) => key === name ? item : schema(item)),
    ...(root.required && { required: root.required.map(bindKey) }) } };
  validateAuthorState(authorState);
  return { stateSchema, authorState };
}

// Validate the authored binding once against the base schema. An independent
// opening may give a field a different type; the view rechecks the active pair.
export function normalizePack(input) {
  const pack = normalizePackData(input);
  bindClassicMvuBook(pack);
  const hud = pack.ui.hud;
  if (hud?.differences === undefined) return pack;
  if (!Array.isArray(hud.differences)) throw failure('PACK_INVALID', '固定面板的 differences 须为数组');
  const listed = new Set(hud.fields);
  for (const [index, row] of hud.differences.entries()) {
    const field = 'ui.hud.differences.' + index;
    if (!object(row) || Object.keys(row).some(key => !['label', 'left', 'right', 'floorZero'].includes(key)) ||
        typeof row.label !== 'string' || !row.label.trim() || row.floorZero !== undefined && typeof row.floorZero !== 'boolean')
      throw failure('PACK_INVALID', '差额行只接受非空标签、左右键和可选布尔值 floorZero', { field });
    if (!hudDifferenceType(pack, listed, row))
      throw failure('PACK_INVALID', '差额两端须为固定面板明列的不同公开键，同为 integer 或同为 number', { field });
  }
  return pack;
}

export function hudDifferenceType(pack, listed, { left, right }) {
  if (pack.authorState?.namespaced || left === right) return;
  for (const key of [left, right]) {
    if (typeof key !== 'string' || !key.trim() || key.includes('.') || !listed.has(key) || !Object.hasOwn(pack.stateSchema, key)) return;
  }
  const type = pack.stateSchema[left].type;
  if ((type === 'integer' || type === 'number') && type === pack.stateSchema[right].type) return type;
}

function normalizePackData(input, identityRoots) {
  jsonData(input);
  const pack = clone(input);
  if (pack.format !== PACK_FORMAT) throw failure('PACK_INVALID', '作品包格式无效');
  if (pack.cardOrigin !== undefined) validateCardOrigin(pack.cardOrigin);
  if (pack.originalHelper !== undefined) validateOriginalHelper(pack.originalHelper);
  if (pack.styleRecall !== undefined) validateStyleRecall(pack.styleRecall);
  if (pack.enginePreset !== undefined) pack.enginePreset = normalizeEnginePreset(pack.enginePreset);
  if (pack.hotPush !== undefined) pack.hotPush = normalizeHotPush(pack.hotPush);
  declaredFormulasEnabled(pack);
  if (pack.declaredOwners !== undefined && !['on', 'off'].includes(pack.declaredOwners))
    throw failure('PACK_INVALID', 'declaredOwners需要on或off');
  if (pack.settingInjection !== undefined) pack.settingInjection = settingInjectionPolicy(pack.settingInjection);
  identifier(pack.id, '作品ID'); requireText(pack.title, '标题'); requireText(pack.version, '版本');
  if (pack.targetLength !== undefined) pack.targetLength = validateTargetLength(pack.targetLength);
  if (pack.worldbookNumericTargets !== undefined && typeof pack.worldbookNumericTargets !== 'boolean')
    throw failure('PACK_INVALID', 'worldbookNumericTargets需要布尔值');
  if (pack.authorArithmetic !== undefined && typeof pack.authorArithmetic !== 'boolean')
    throw failure('PACK_INVALID', 'authorArithmetic需要布尔值');
  if (pack.writingPresetId !== undefined) identifier(pack.writingPresetId, '写作预设ID');
  if (pack.writingSpecification !== undefined) pack.writingSpecification = validateWritingSpecification(pack.writingSpecification, { partial: true });
  workRecallLexicon(pack.id, pack.memoryRecall);
  requireText(pack.premise, '故事前提');
  pack.storyMode ??= 'scripted';
  if (!['scripted', 'open'].includes(pack.storyMode)) throw failure('PACK_INVALID', 'storyMode需要scripted或open');
  if (!Array.isArray(pack.characters) || !pack.characters.length || !Array.isArray(pack.chapters) || !pack.chapters.length ||
    !Array.isArray(pack.openings) || !pack.openings.length || !object(pack.stateSchema)) throw failure('PACK_INVALID', '作品需要角色、剧本、开场与变量表');
  const unique = (rows, label) => {
    const ids = new Set();
    for (const row of rows) { identifier(row.id, `${label}ID`); if (ids.has(row.id)) throw failure('PACK_INVALID', `${label}ID重复`); ids.add(row.id); }
  };
  unique(pack.characters, '角色'); unique(pack.chapters, '幕');
  pack.characters.forEach(row => { requireText(row.name, '角色名'); requireText(row.profile, '人设'); });
  publicationDeclaration(pack);
  pack.openings.forEach(row => requireText(row, '开场白'));
  if (pack.groupOpenings !== undefined) {
    if (!Array.isArray(pack.groupOpenings)) throw failure('PACK_INVALID', '群聊开场需要数组');
    pack.groupOpenings.forEach(row => requireText(row, '群聊开场白'));
  }
  pack.rules ??= []; pack.worldbook ??= []; pack.ui ??= {}; pack.displayRules ??= []; pack.adaptation ??= [];
  if (!Array.isArray(pack.rules) || !Array.isArray(pack.worldbook) || !Array.isArray(pack.displayRules) || !Array.isArray(pack.adaptation) || !object(pack.ui)) throw failure('PACK_INVALID', '作品目录结构无效');
  if (!pack.stCompatibility) pack.worldbook.forEach((row, index) => {
    if (!object(row)) throw failure('PACK_INVALID', '世界条目需要对象');
    const path = row.categoryPath ?? row.category;
    if (path !== undefined) {
      const parts = typeof path === 'string' ? path.split('/') : path;
      if (!Array.isArray(parts) || !parts.length || parts.some(part => typeof part !== 'string' || !part.trim() || part.includes('/')))
        throw failure('PACK_INVALID', '分类路径须为非空层级，使用数组或 / 分隔');
      row.categoryPath = parts.map(part => part.trim()).join('/');
    }
    if (row.id === undefined) row.id = 'native-' + index;
  });
  pack.rules.forEach(row => requireText(row, '世界规则')); unique(pack.worldbook, '世界条目');
  if (pack.stCompatibility !== undefined) validateLegacyCardRules(pack.stCompatibility);
  if (pack.authorState !== undefined) validateAuthorState(pack.authorState);
  if (pack.authorState?.namespaced) validateTemplateState(pack);
  if (pack.authorState?.enabled && ['MVU', 'merge', 'mainModel'].includes(pack.authorState.protocol) || pack.authorSettlement?.stateProtocol === 'XB_STATE') {
    for (const key of ['declaredFormulas', 'declaredOwners']) if (pack[key] === 'on') {
      if (pack.authorState?.protocol === 'mainModel') throw failure('PACK_INVALID', key + '不能与主笔单表同时开启');
      throw failure('PACK_INVALID', `${key}不能与已拥有状态执行权的MVU/merge/XB_STATE协议同时开启`);
    }
  }
  if (pack.variableUpdateRules !== undefined && (!Array.isArray(pack.variableUpdateRules) || pack.variableUpdateRules.some(row =>
    !object(row) || typeof row.sourcePath !== 'string' || typeof row.text !== 'string')))
    throw failure('PACK_INVALID', '原变量更新说明需要来源路径与原文');
  if (pack.workshopSemantics !== undefined) {
    pack.workshopSemantics = workshopSemanticsPolicy(pack.workshopSemantics);
    if (!pack.stCompatibility) throw failure('PACK_INVALID', '逐卡触发语义需要原卡兼容材料');
  }
  for (const row of pack.worldbook) {
    if (row.enabled !== undefined && typeof row.enabled !== 'boolean') throw failure('PACK_INVALID', '世界书启用开关需要布尔值');
    requireText(row.title, '设定标题'); requireText(row.text, '设定正文');
    row.keywords ??= []; row.knownBy ??= ['player']; row.constant ??= false;
    if (!Array.isArray(row.keywords) || !Array.isArray(row.knownBy) || typeof row.constant !== 'boolean') throw failure('PACK_INVALID', '设定检索或授权无效');
    [...row.keywords, ...row.knownBy].forEach(value => requireText(value, '设定关键词或读者'));
    if (row.properNames !== undefined) {
      if (!Array.isArray(row.properNames)) throw failure('PACK_INVALID', 'properNames需要作者显式专名数组');
      row.properNames.forEach(value => requireText(value, '作者专名'));
    }
    if (row.aliases !== undefined) {
      if (!Array.isArray(row.aliases)) throw failure('PACK_INVALID', 'aliases需要别名数组');
      row.aliases.forEach(value => requireText(value, '条目别名'));
    }
    if (row.linkedEntities !== undefined) {
      if (!Array.isArray(row.linkedEntities)) throw failure('PACK_INVALID', 'linkedEntities需要关联实体ID数组');
      row.linkedEntities.forEach(value => requireText(value, '关联实体ID'));
    }
    if (row.agentHint !== undefined) {
      if (typeof row.agentHint !== 'string') throw failure('PACK_INVALID', 'agentHint需要字符串');
      row.agentHint = row.agentHint.trim();
    }
    if (row.excludeActors !== undefined) {
      if (!Array.isArray(row.excludeActors)) throw failure('PACK_INVALID', 'excludeActors需要排除读者数组');
      row.excludeActors.forEach(value => requireText(value, '排除读者'));
      row.excludeActors = [...new Set(row.excludeActors)];
    }
    if (row.relatedEntryIds !== undefined) {
      if (!Array.isArray(row.relatedEntryIds)) throw failure('PACK_INVALID', 'relatedEntryIds需要关联设定ID数组');
      row.relatedEntryIds.forEach(value => requireText(value, '关联设定ID'));
      row.relatedEntryIds = [...new Set(row.relatedEntryIds)];
    }
  }
  validateWriterIsolation(pack);
  validateTemplateUpdates(pack);
  for (const [key, rule] of Object.entries(pack.stateSchema)) {
    const validKey = /^[\w$\u4e00-\u9fff-]+$/.test(key) || pack.stCompatibility !== undefined && (importedLabel(key) || identityRoots?.has(key));
    const validType = types.includes(rule?.type) || pack.authorState?.enabled && ['object', 'array', 'null', 'any'].includes(rule?.type);
    if (!validKey || !object(rule) || !validType || !Object.hasOwn(rule, 'initial')) throw failure('PACK_INVALID', '变量声明无效',
      { field: key, reason: !validKey ? 'state-key-syntax' : 'state-rule-structure' });
    if (Object.keys(rule).some(name => !['type', 'initial', 'label', 'min', 'max', 'enum', 'maxLength', 'readonly', ...(pack.authorState?.enabled ? ['schema', 'schemaInferred'] : [])].includes(name))) throw failure('PACK_INVALID', '变量声明包含未知字段');
    if (rule.schemaInferred !== undefined && typeof rule.schemaInferred !== 'boolean') throw failure('PACK_INVALID', '推断 schema 标记需要布尔值');
    if (rule.readonly !== undefined && typeof rule.readonly !== 'boolean') throw failure('PACK_INVALID', '固定变量声明需要布尔值');
    if (rule.label !== undefined) requireText(rule.label, '变量标签');
    for (const name of ['min', 'max']) if (rule[name] !== undefined && (!['integer', 'number'].includes(rule.type) || typeof rule[name] !== 'number' || !Number.isFinite(rule[name]))) throw failure('PACK_INVALID', '变量数值界限无效');
    if (rule.min > rule.max || rule.maxLength !== undefined && (!Number.isSafeInteger(rule.maxLength) || rule.maxLength < 0 || !['string', 'enum'].includes(rule.type))) throw failure('PACK_INVALID', '变量界限无效');
    if (rule.type === 'enum' && (!Array.isArray(rule.enum) || !rule.enum.length || rule.enum.some(value => typeof value !== 'string') || new Set(rule.enum).size !== rule.enum.length)) throw failure('PACK_INVALID', '枚举需要不同的文本选项');
  }
  if (pack.authorStateRules !== undefined && (!Array.isArray(pack.authorStateRules) || pack.authorStateRules.some(row => !object(row) ||
    !['worldbook', 'mvu-definition', 'variableSchema'].includes(row.source) ||
    ['entryId', 'title', 'text'].some(key => typeof row[key] !== 'string' || !row[key].trim()))))
    throw failure('PACK_INVALID', '作者状态规则需要来源、条目ID、标题与原文');
  Object.assign(pack, authorRuleProjection(pack));
  validateState(pack.stateSchema, initialState(pack));
  if (pack.naturalOwners !== undefined && pack.declaredOwners === 'on') pack.naturalOwners = checkedNaturalOwners(pack);
  if (pack.authorState?.enabled) validateMvuState(initialState(pack), { id: pack.id, version: 1, schema: pack.authorState.schema });
  for (const [statesKey, openingsKey] of [['openingStates', 'openings'], ['groupOpeningStates', 'groupOpenings']]) {
    if (pack[statesKey] === undefined) continue;
    if (!Array.isArray(pack[statesKey]) || !Array.isArray(pack[openingsKey]) || pack[statesKey].length !== pack[openingsKey].length)
      throw failure('PACK_INVALID', '开场初值须与开场白逐项对应');
    for (const [index, selected] of pack[statesKey].entries()) {
      if (selected === null) continue;
      if (!object(selected) || Object.keys(selected).some(key => !['stateSchema', 'authorState'].includes(key)))
        throw failure('PACK_INVALID', '开场状态声明无效');
      if (selected.authorState?.protocol === 'mainModel')
        throw failure('AUTHOR_STATE_INVALID', '不能从另选开场授予主笔原表写入权。');
      const candidate = { ...pack, ...selected };
      delete candidate.openingStates;
      delete candidate.groupOpeningStates;
      normalizePackData(candidate, openingIdentityRoots(pack, selected, pack[openingsKey][index]));
    }
  }
  if (pack.actionCatalog !== undefined) validateActionCatalog(pack.actionCatalog, pack.stateSchema);
  const allBeats = [];
  for (const chapter of pack.chapters) {
    requireText(chapter.title, '幕标题'); requireText(chapter.outline, '幕大纲');
    if (!Array.isArray(chapter.beats) || !chapter.beats.length) throw failure('PACK_INVALID', '每幕需要至少一个节点');
    for (const beat of chapter.beats) {
      requireText(beat.title, '节点标题'); requireText(beat.outline, '节点大纲'); allBeats.push(beat);
      if (beat.afterTurns !== undefined && (!Number.isSafeInteger(beat.afterTurns) || beat.afterTurns < 1)) throw failure('PACK_INVALID', '节点轮数门槛无效');
      beat.when ??= [];
      if (!Array.isArray(beat.when)) throw failure('PACK_INVALID', '推进条件需要数组');
      for (const condition of beat.when) {
        if (!object(condition) || Object.keys(condition).some(key => !['key', 'op', 'value'].includes(key)) || !Object.hasOwn(pack.stateSchema, condition.key) ||
          !['eq', 'gte', 'lte'].includes(condition.op)) throw failure('PACK_INVALID', '推进条件无效');
        const rule = pack.stateSchema[condition.key];
        if (condition.op !== 'eq' && !['number', 'integer'].includes(rule.type)) throw failure('PACK_INVALID', '只有数值可以比较大小');
        validateState(pack.stateSchema, { ...initialState(pack), [condition.key]: condition.value });
      }
    }
  }
  unique(allBeats, '节点');
  if (Object.keys(pack.ui).some(key => !['hud', 'inline_card', 'panel_stage', 'author_templates'].includes(key))) throw failure('PACK_INVALID', 'UI 类型无效');
  for (const [kind, surface] of Object.entries(pack.ui)) {
    if (kind === 'author_templates') {
      if (!Array.isArray(surface)) throw failure('PACK_INVALID', '作者模板需要数组');
      const ids = new Set();
      for (const row of surface) {
        if (!object(row) || Object.keys(row).some(key => !['id', 'title', 'html', 'css', 'script', 'placement', 'order', ...(pack.authorState?.namespaced ? ['sourcePath'] : [])].includes(key)) ||
          ['id', 'title', 'html', 'css', 'script'].some(key => typeof row[key] !== 'string') || !row.id || ids.has(row.id) ||
          !['top', 'bottom'].includes(row.placement) || !Number.isFinite(row.order)) throw failure('PACK_INVALID', '作者模板声明无效');
        ids.add(row.id);
      }
      continue;
    }
    if (!object(surface) || Object.keys(surface).some(key => !['title', 'fields', 'html', 'css'].includes(key) &&
        !(kind === 'hud' && key === 'differences'))) throw failure('PACK_INVALID', 'UI 只接收声明式字段');
    if (surface.title !== undefined) requireText(surface.title, `${kind}标题`);
    if (surface.fields !== undefined && (!Array.isArray(surface.fields) || surface.fields.some(key => !Object.hasOwn(pack.stateSchema, key)))) throw failure('PACK_INVALID', 'HUD 只能绑定已声明变量');
    const compiled = compileDisplayTemplate({ html: surface.html ?? '', css: surface.css ?? '', initialState: initialState(pack) });
    if (compiled.bindings.some(row => row.path.length !== 1 || !Object.hasOwn(pack.stateSchema, row.path[0]))) throw failure('PACK_INVALID', 'UI 文本绑定只能读取声明的轻量变量');
    safeDisplayCss(surface.css ?? '');
  }
  return freeze(pack);
}

// The mapper appends panel schemas after the card's definitions. Consume only
// those copies (including mirrors), keeping equal card-level declarations.
function remainingDefinitions(definitions, mirrors) {
  const counts = new Map();
  for (const group of mirrors ?? []) for (const row of group) {
    if (row.enabled === false || row.disabled === true || row.variableSchema == null) continue;
    const text = JSON.stringify(row.variableSchema);
    counts.set(text, (counts.get(text) ?? 0) + 1);
  }
  const rows = [];
  for (let index = definitions.length - 1; index >= 0; index--) {
    const declaration = definitions[index];
    if (counts.size) {
      const text = JSON.stringify(declaration), count = counts.get(text);
      if (count) {
        if (count === 1) counts.delete(text);
        else counts.set(text, count - 1);
        continue;
      }
    }
    rows.push({ declaration, index });
  }
  return rows.reverse();
}

export function importCardToPack({ input, id = 'imported-story', version = '1', preserveStCompatibility = false, worldbookNumericTargets, workshopSemantics, authorState, declaredFormulas, sourceMetadata, files, readWorldbook } = {}) {
  const bytes = input instanceof Uint8Array ? Buffer.from(input) : null;
  let mapped, externalWorldbooks = [], importWarnings = [];
  if (bytes && bytes.subarray(0, 2).equals(Buffer.from('PK'))) {
    mapped = importCharx(bytes, { externalWorldbooks: true, sourceMetadata, files, readWorldbook });
    externalWorldbooks = mapped.externalWorldbooks;
    importWarnings = mapped.importWarnings;
  } else {
    const parsed = parseCleanRoomCard(input);
    const resolved = resolveExternalWorldbooks({ original: parsed.original, sourceMetadata, files, readWorldbook });
    mapped = mapParsedCleanRoomCard(parsed, { worldbook: resolved.worldbook, replaceWorldbook: resolved.externalWorldbooks[0]?.mode === 'replace' });
    mapped.originalCard = parsed.original;
    if (resolved.worldbook) {
      mapped.originalWorldbook = resolved.worldbook;
      mapped.worldbookIdSupplied = resolved.worldbookIdSupplied;
    }
    externalWorldbooks = resolved.externalWorldbooks;
    importWarnings = resolved.importWarnings;
  }
  const data = mapped.card.data, adaptation = mapped.agentAdaptationItems.map(row => ({ kind: row.kind, reason: row.reason, original: row.original }));
  const original = mapped.originalCard ?? JSON.parse(Buffer.from(mapped.unmappedOriginal.data, 'base64').toString('utf8')).card;
  const rawSource = original.data ?? original.character ?? original;
  const source = (rawSource.extensions?.local_worldbook || externalWorldbooks[0]?.mode === 'replace') && mapped.originalWorldbook
    ? { ...rawSource, character_book: mapped.originalWorldbook } : rawSource;
  const cardMetadata = {};
  if (preserveStCompatibility) {
    for (const [field, names] of Object.entries({ creator_notes: ['creator_notes', 'creatorNotes', '作者备注'],
      tags: ['tags', '标签'], creator: ['creator'], character_version: ['character_version'], nickname: ['nickname'] })) {
      const name = names.find(name => Object.hasOwn(source, name));
      if (name !== undefined) cardMetadata[field] = clone(source[name]);
    }
  }
  const templateSource = preserveStCompatibility && authorState?.enabled === true ? grantedTemplateSource(original) : undefined;
  const originalHelper = preserveStCompatibility ? collectOriginalHelper(source) : undefined;
  const initialData = collectCardInitialState(mapped, source.character_book, templateSource?.active, {
    classicMvu: authorState?.enabled === true && !externalWorldbooks.length && !templateSource && !!originalHelper?.scripts.length,
  });
  adaptation.push(...initialData.errors);
  const groupOpenings = (data.group_only_greetings ?? []).filter(Boolean);
  const groupInitial = groupOpenings.map((text, index) => parseOpeningInitVariables(text, `group_only_greetings[${index}]`,
    initialData.initial, { describedInit: initialData.describedInit }));
  adaptation.push(...groupInitial.flatMap(row => row.errors));
  const independent = independentTemplateSources(original, initialData, groupInitial, templateSource);
  const stateOptions = { stCompatibility: preserveStCompatibility, templates: templateSource?.active };
  const mainModel = mainModelGrant(original, templateSource, initialData, groupInitial);
  const authored = compileAuthorState(mapped, authorState, initialData, { ...stateOptions, independent, mainModel });
  const flatTemplates = independent ? undefined : templateSource?.active;
  if (flatTemplates && templateSource.extendsProtocol)
    validateFlatTemplateGrant(source, flatTemplates, authored.declaration.uiTemplates, [...initialData.openingStates, ...groupInitial]);
  const flatSchemas = flatTemplates?.filter(({ row }) => row.variableSchema != null) ?? [];
  const mappedDefinitions = independent ? [] : remainingDefinitions(data.extensions.clean_room_mapping.mvu.definitions, templateSource?.mirrors);
  const variableUpdateRules = authored?.variableUpdateRules ?? (preserveStCompatibility ? mappedDefinitions.map(({ declaration, index }) => ({
    sourcePath: `clean_room_mapping.mvu.definitions[${index}]`,
    text: typeof declaration === 'string' ? declaration : JSON.stringify(declaration),
  })) : []);
  const sourceRoot = original.data ? 'data.' : original.character ? 'character.' : '';
  const originalSchemas = [];
  const collectSchemas = (container, path, legacy) => {
    for (const key of ['variableSchema', 'variable_schema']) if (container[key] !== undefined)
      originalSchemas.push({ sourcePath: `${path}${key}`, value: container[key], legacy: legacy && key === 'variableSchema',
        enabled: container.enabled !== false && !container.disable && !container.disabled });
  };
  collectSchemas(source, sourceRoot, true);
  for (const name of ['uiTemplates', 'ui_templates']) {
    for (const [index, template] of Object.entries(source[name] ?? {})) {
      if (object(template)) collectSchemas(template, `${sourceRoot}${name}[${index}].`, name === 'uiTemplates');
    }
  }
  // The mapping table combines descriptive prose and structural declarations.
  // Only free text traceable to the original description field is non-structural.
  const hasFixedSchema = () => {
    if (source.mvu?.schema || source.extensions?.mvu?.schema || originalSchemas.some(row => row.enabled)) return true;
    const definitions = data.extensions.clean_room_mapping.mvu.definitions;
    if (!definitions.length) return false;
    const prose = [rawSource, rawSource.extensions, ...(rawSource === original ? [] : [original, original.extensions])]
      .flatMap(container => [container?.variable_descriptions, container?.variableDescriptions]).filter(value => typeof value === 'string');
    return definitions.length !== prose.length || definitions.some(value => !prose.includes(value));
  };
  const stateForOpening = row => {
    if (row.state === undefined) return null;
    if (Object.keys(row.state).some(key => identityKey.test(key)) && hasFixedSchema())
      throw failure('PACK_INVALID', '已声明变量结构的开场不能按名字改写变量键');
    const inheritsBook = row.sources.length === 1 && row.sources[0].endsWith('.update');
    const selected = compileAuthorState(mapped, authorState, { initial: row.state, sources: row.sources,
      ...(inheritsBook && { classicInitIndex: initialData.classicInitIndex }) }, stateOptions);
    if (selected?.declaration.protocol === 'MVU' && row.commandRoots?.length) selected.declaration.commandRoots = row.commandRoots;
    return { stateSchema: selected?.stateSchema ?? importedStateSchema(row.state),
      ...(selected ? { authorState: selected.declaration } : {}) };
  };
  const openingStates = initialData.openingStates.map(stateForOpening);
  const groupOpeningStates = groupInitial.map(stateForOpening);
  for (const rule of independent ? [] : variableUpdateRules) {
    const origins = originalSchemas.filter(row => row.value !== undefined &&
      (typeof row.value === 'string' ? row.value : JSON.stringify(row.value)) === rule.text);
    const origin = origins.find(row => row.enabled) ?? origins[0];
    if (!origin) continue;
    if (!origin.enabled) rule.enabled = false;
    // 原提示和补漏器沿用相对路径；审核按原件层级寻址，不能借此扩大旧执行资格。
    if (origin.legacy) { rule.source = 'variableSchema'; rule.sourcePath = origin.sourcePath.slice(sourceRoot.length); }
    if (rule.sourcePath !== origin.sourcePath) rule.formulaSourcePath = origin.sourcePath;
  }
  for (const { row, sourcePath } of flatSchemas) variableUpdateRules.push({ source: 'variableSchema',
    sourcePath: sourcePath + '.variableSchema', text: typeof row.variableSchema === 'string' ? row.variableSchema : JSON.stringify(row.variableSchema) });
  const stateSchema = authored?.stateSchema ?? importedStateSchema(initialData.initial);
  const fieldDiagnostics = diagnoseImportedFields({ initial: independent ? Object.fromEntries(Object.entries(stateSchema)
    .map(([id, rule]) => [id, rule.initial])) : initialData.initial,
    templateSources: independent, flatTemplates, mappedDefinitions, source, stateSchema, displayRules: data.extensions.regex_scripts });
  const ui = {}, openingDeclarations = [];
  if (preserveStCompatibility) {
    const templates = collectOriginalCardUi(source, row => openingDeclarations.push(row), independent, templateSource);
    if (templates.length) ui.author_templates = templates;
  }
  for (const surface of mapped.mappedCustomUiSurfaces ?? []) {
    if (ui.author_templates && /^import-ui-\d+$/.test(surface.id)) continue;
    if (ui[surface.kind]) { adaptation.push({ kind: 'ui', reason: '同类多个表面需要作者合并', original: { id: surface.id } }); continue; }
    const bindings = data.extensions.clean_room_mapping.uiBindings.find(row => row.surfaceId === surface.id)?.bindings ?? [];
    if (bindings.some(row => row.path.length !== 1 || !Object.hasOwn(stateSchema, row.path[0]))) {
      adaptation.push({ kind: 'ui-binding', reason: '嵌套或未声明变量需要轻量状态重建', original: { id: surface.id } }); continue;
    }
    const fields = bindings.filter(row => row.path.length === 1 && Object.hasOwn(stateSchema, row.path[0])).map(row => row.path[0]);
    let html = surface.html;
    for (const binding of bindings) {
      if (!/^binding-\d+$/.test(binding.marker)) throw failure('PACK_INVALID', '映射器绑定标识无效');
      const span = new RegExp(`<span data-card-state="${binding.marker}">[\\s\\S]*?<\\/span>`, 'g');
      html = html.replace(span, () => `{{${binding.path[0]}}}`);
    }
    ui[surface.kind] = { title: surface.title, html, css: surface.css, fields: [...new Set(fields)] };
  }
  const book = (data.character_book?.entries ?? []).filter(row => row.enabled !== false);
  const semantics = workshopSemanticsPolicy(workshopSemantics);
  const scalarSchema = Object.fromEntries(Object.entries(stateSchema).filter(([, rule]) => scalarTypes.includes(rule.type)));
  const stCompatibility = preserveStCompatibility ? preserveLegacyCardRules(mapped, scalarSchema, semantics) : undefined;
  const nativeBook = !mapped.originalWorldbook && !externalWorldbooks.length && !rawSource.extensions?.local_worldbook
    ? stCompatibility?.worldbook : undefined;
  bindTemplateUpdates(authored, source, templateSource, variableUpdateRules, nativeBook, mainModel);
  if (stCompatibility) {
    for (let index = adaptation.length - 1; index >= 0; index--) {
      if (adaptation[index].kind !== 'worldbook-position') continue;
      const row = JSON.parse(Buffer.from(adaptation[index].original.data, 'base64').toString('utf8'));
      if (['before_char', 'before', 0, 'after_char', 'after', 1, 'at_depth', 'atDepth', 4].includes(row.extensions?.position ?? row.position))
        adaptation.splice(index, 1);
    }
  }
  if (data.extensions.tavern_helper.scripts.length) adaptation.push({ kind: 'script', reason: originalHelper?.scripts.length
    ? '启用 Helper 脚本沿桌面独立执行文档加载；写入 API 尚未接入' : '作者执行逻辑需要原创声明式重建，未启用', count: data.extensions.tavern_helper.scripts.length });
  const pack = normalizePack({ format: PACK_FORMAT, id, version, title: data.name,
    ...(externalWorldbooks.length ? { externalWorldbooks } : {}),
    ...(importWarnings.length ? { importWarnings } : {}),
    ...(declaredFormulas === undefined ? {} : { declaredFormulas }),
    ...(worldbookNumericTargets === undefined ? {} : { worldbookNumericTargets }),
    ...(semantics === undefined ? {} : { workshopSemantics: semantics }),
    ...(authored ? { authorState: authored.declaration } : {}),
    ...(openingStates.some(Boolean) ? { openingStates } : {}),
    ...(groupOpenings.length ? { groupOpenings } : {}),
    ...(groupOpeningStates.some(Boolean) ? { groupOpeningStates } : {}),
    ...(variableUpdateRules.length ? { variableUpdateRules } : {}),
    premise: data.scenario || `与${data.name}共同续写一段故事。`,
    characters: [{ id: 'lead', name: data.name,
      ...(typeof data.nickname === 'string' && data.nickname.trim() ? { nickname: data.nickname } : {}), profile: [data.description, data.personality,
      ...(stCompatibility?.examples ? [] : [data.mes_example])].filter(Boolean).join('\n') || data.name },
      ...Object.entries(stateSchema).filter(([key, rule]) => /^char\d+_name$/.test(key) &&
        typeof rule.initial === 'string' && rule.initial.trim()).map(([key, rule]) => ({
        id: key.slice(0, -5), name: rule.initial, profile: `${key}: ${rule.initial}`,
      }))],
    rules: [data.system_prompt, data.post_history_instructions].filter(Boolean),
    ...(stCompatibility ? { stCompatibility } : {}),
    ...(originalHelper ? { originalHelper } : {}),
    ...(preserveStCompatibility ? { cardMetadata } : {}),
    worldbook: stCompatibility ? legacyWorldbookRows(stCompatibility) : book.map((row, index) => ({ id: `lore-${index}`, title: row.comment || `设定${index + 1}`, text: row.content,
      keywords: row.keys ?? [], constant: row.constant === true, knownBy: ['player'] })),
    chapters: [{ id: 'story', title: '故事进行中', outline: data.scenario || '随玩家行动自然推进，保持人物一致。',
      ...(data.scenario && { rphOutlineSource: 'premise' }),
      beats: [{ id: 'open-story', title: '自由续写', outline: '回应玩家行动；不代替玩家作决定。' }] }],
    storyMode: 'open', suggestionMode: 'scene', actionCatalog: openStoryActionCatalog(),
    stateSchema, fieldDiagnostics, openings: [data.first_mes, ...(data.alternate_greetings ?? [])].filter(Boolean).length ?
      [data.first_mes, ...(data.alternate_greetings ?? [])].filter(Boolean) : [`${data.name}抬起头，等你开口。`],
    ui, displayRules: data.extensions.regex_scripts, adaptation });
  bindImportedOpening(pack, source, data.extensions.regex_scripts, openingDeclarations);
  return { pack, cover: mapped.cover, assets: mapped.assets ?? [], adaptation: pack.adaptation, originalCard: original,
    fieldDiagnostics: pack.fieldDiagnostics,
    importWarnings: pack.importWarnings ?? [] };
}

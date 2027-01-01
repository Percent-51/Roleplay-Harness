import { isDeepStrictEqual } from 'node:util';
import { declaresMvuSubmit } from '../compatibility/st-shell-semantics.mjs';
import { dictionaryValidator, sessionDictionaries } from '../compatibility/st-compat/session-update-dictionaries.mjs';
import { objectPathExpander, sessionObjectPaths, uniqueMembers } from '../compatibility/st-compat/session-update-object-paths.mjs';
import { compileSessionUpdates, declaresLeafPaths, replayTemplatePatch } from '../compatibility/st-compat/session-template-updates.mjs';
import { objectUpdateSource } from '../compatibility/st-compat/session-object-updates.mjs';
import { mainModelObjectRule } from '../compatibility/st-compat/main-model-object-rule.mjs';
import { legacyStorageKey, readLegacyTemplateExtension } from '../compatibility/legacy-template-namespace.mjs';
import { compileTemplateFields } from './author-template-state.mjs';
import { consumeUiTemplateUpdates, uiTemplateUpdateDialect } from '../compatibility/st-compat/legacy-workshop-card/ui-template-updates.mjs';
import { mergeAuthorJsonState } from './author-json-state.mjs';
import { writerLore } from './writer-isolation.mjs';
import { failure, freeze, object } from './protocol.mjs';

function memberRules(row) {
  if (typeof row.variableSchema !== 'string') return;
  if (declaresLeafPaths(row)) {
    if (Object.keys(row.initialVariableState).some(key => key.includes('.'))) return;
    return { leafPaths: true };
  }
  const dictionaries = sessionDictionaries(row);
  if (dictionaries.length) return { dictionaries };
  const objectPaths = sessionObjectPaths(row);
  if (objectPaths && Object.values(objectPaths).some(Boolean)) return { objectPaths };
}

// The shared mapper can see several copies. Use only the already resolved
// source, never a second search by ID or by an example in a book.
export function bindTemplateUpdates(authored, source, selected, variableUpdateRules, nativeBook, mainModel) {
  if (authored?.declaration.protocol !== (mainModel ? 'mainModel' : 'merge') || authored.declaration.namespaced || selected?.rows.length !== 1) return;
  const [{ row, sourcePath }] = selected.active;
  const entries = source.character_book?.entries ?? [];
  if (row.enabled !== true || row.disable || row.updateMode !== authored.declaration.protocol || row.scope !== 'character' ||
      row.placement !== 'bottom' || typeof row.id !== 'string' || !row.id.trim() || row.id === 'original-opening' ||
      typeof row.htmlTemplate !== 'string' || !row.htmlTemplate.trim() || source.mvu?.schema || source.extensions?.mvu?.schema ||
      Object.values(entries).some(declaresMvuSubmit)) return;
  const initial = Object.fromEntries(Object.entries(authored.stateSchema).map(([key, rule]) => [key, rule.initial]));
  if (!isDeepStrictEqual(initial, row.initialVariableState)) return;
  const rules = variableUpdateRules.filter(rule => rule.sourcePath === sourcePath + '.variableSchema');
  if (rules.length !== 1) return;
  const binding = { id: row.id, ...(row.updateInstructions !== undefined && { updateInstructions: row.updateInstructions }) };
  if (mainModel || nativeBook && object(row.variableSchema) && uiTemplateUpdateDialect(row).directOnly) {
    if (!nativeBook || !Array.isArray(entries) || entries.length !== nativeBook.entries.length) return;
    if (mainModel) {
      if (rules[0].text !== row.variableSchema) return;
    } else {
      const mirror = readLegacyTemplateExtension(source.extensions);
      const addresses = [source, source.extensions].flatMap(container => Object.keys(container ?? {})
        .filter(key => key === 'uiTemplates' || /(?:^|_)ui_templates$/.test(key)));
      if (addresses.length !== 2 || selected.mirrors.length !== 2 || selected.rows !== source.uiTemplates ||
          !isDeepStrictEqual(mirror, selected.rows) || rules[0].text !== JSON.stringify(row.variableSchema)) return;
    }
    const rule = mainModel ?? objectUpdateSource(row, entries);
    if (rule?.source !== 'book') return;
    const matches = bookMatches(nativeBook.entries, rule.indexes);
    if (!matches || matches.some(({ index, sourceId, text }) => {
      const raw = entries[index];
      return (raw.id ?? raw.uid) !== sourceId || raw.content !== text;
    })) return;
    binding.objectBook = { sourcePath, schemaText: rules[0].text, entries: matches };
    rules[0].templateBinding = binding;
    return;
  }
  const members = memberRules(row);
  if (!members || rules[0].text !== row.variableSchema) return;
  rules[0].templateBinding = binding;
  Object.assign(authored.declaration.uiTemplates[0], members);
}

// Synthetic lore IDs locate the original slot; only an explicit, unambiguous
// author ID can establish identity across the two representations.
function bookMatches(rows, indexes) {
  const ids = new Set(), duplicates = new Set();
  for (const [index, row] of rows.entries()) {
    if (row.id !== 'lore-' + index || row.sourceBook !== undefined || declaresMvuSubmit(row)) return;
    if (!row.sourceIdExplicit) continue;
    const key = String(row.sourceId);
    if (ids.has(key)) duplicates.add(key);
    ids.add(key);
  }
  const matches = [];
  for (const index of indexes) {
    const row = rows[index];
    if (row.sourceIdExplicit !== true || duplicates.has(String(row.sourceId)) ||
        !(Number.isSafeInteger(row.sourceId) || typeof row.sourceId === 'string' && row.sourceId.trim()) ||
        row.constant !== true || row.enabled === false || row.disable || row.disabled) return;
    matches.push({ index, entryId: row.id, sourceId: row.sourceId, text: row.content });
  }
  return matches;
}

const mainModelPaths = new Set(['', 'data.', 'character.'].map(root =>
  root + 'extensions.' + legacyStorageKey('ui', 'templates') + '[0]'));
const mainTables = new WeakMap();

// A stale link withdraws the optional merge reader. A mainModel table has
// no other writer; normalization verifies its source before freezing the pack.
export function boundObjectTemplate(pack) {
  const cached = mainTables.get(pack);
  if (cached && Object.isFrozen(pack)) return cached;
  const { authorState, stateSchema, variableUpdateRules = [] } = pack;
  const tables = authorState?.uiTemplates;
  const mainModel = authorState?.protocol === 'mainModel';
  if (authorState?.enabled !== true || !mainModel && authorState.protocol !== 'merge' || authorState.namespaced ||
      pack.authorSettlement?.stateProtocol || tables?.length !== 1 || !tables[0].updateDialect?.directOnly ||
      pack.externalWorldbooks?.length) return;
  const [table] = tables, { sourcePath, fields, id } = table;
  if (mainModel && (pack.openings.length !== 1 || pack.groupOpenings?.length || pack.openingStates || pack.groupOpeningStates ||
      !authorState.schemaAuthored || authorState.sources.length !== 1 || variableUpdateRules.length !== 1 || !mainModelPaths.has(sourcePath))) return;
  const rules = variableUpdateRules.filter(row => row.sourcePath === sourcePath + '.variableSchema');
  const [rule] = rules, binding = rule?.templateBinding, book = binding?.objectBook;
  const panels = pack.ui?.author_templates, rows = pack.stCompatibility?.worldbook?.entries;
  if (!book || book.sourcePath !== sourcePath || binding.id !== id || rules.length !== 1 ||
      !mainModel && !/^(?:data\.|character\.)?uiTemplates\[0\]$/.test(sourcePath) ||
      rule.source !== 'variableSchema' || rule.enabled === false || rule.disable || rule.disabled || rule.text !== book.schemaText ||
      panels?.length !== 1 || panels[0].id !== id || panels[0].placement !== 'bottom' ||
      [table, panels[0]].some(row => row.enabled === false || row.disable || row.disabled) ||
      !authorState.sources.includes(sourcePath + '.initialVariableState') || !Array.isArray(rows) ||
      !Array.isArray(fields) || fields.length !== Object.keys(stateSchema).length ||
      fields.some(field => !object(field) || !Object.hasOwn(stateSchema, field.field) ||
        !isDeepStrictEqual(stateSchema[field.field].initial, field.initial))) return;
  let variableSchema = rule.text;
  if (!mainModel) {
    try { variableSchema = JSON.parse(rule.text); }
    catch (error) {
      if (error instanceof SyntaxError) return;
      throw error;
    }
    if (!object(variableSchema)) return;
  }
  const original = { id, enabled: true, initialVariableState: Object.fromEntries(fields.map(row => [row.field, row.initial])),
    variableSchema, updateInstructions: binding.updateInstructions,
    ...(mainModel && { scope: 'character', placement: 'bottom', updateMode: 'mainModel' }) };
  if (!isDeepStrictEqual(uiTemplateUpdateDialect(original), table.updateDialect)) return;
  const objectRule = mainModel ? mainModelObjectRule(original, rows) : objectUpdateSource(original, rows);
  if (objectRule?.source !== 'book') return;
  const entries = bookMatches(rows, objectRule.indexes);
  if (!entries || !isDeepStrictEqual(entries, book.entries)) return;
  for (const { entryId, text } of entries) {
    const visible = pack.worldbook.filter(row => row.id === entryId);
    const [row] = visible;
    if (visible.length !== 1 || row.text !== text || row.constant !== true || row.enabled === false ||
        row.disable || row.disabled || row.sourceBook !== undefined) return;
    if (mainModel && !writerLore(pack).includes(row)) return;
  }
  const template = compileSessionUpdates(original, original.updateInstructions, false, objectRule);
  if (!template.unsupported && isDeepStrictEqual(fields, compileTemplateFields({ row: original, index: 0, sourcePath }).fields))
    return { template, entries };
}

const memberKeys = ['dictionaries', 'leafPaths', 'objectPaths'];
const hasMembers = row => memberKeys.some(key => Object.hasOwn(row, key));

// Serialized metadata is a binding, not a second source of permissions. Old
// compiled works without the binding never acquire it on load or replay.
export function boundMemberTemplate(pack) {
  const { authorState, stateSchema, variableUpdateRules = [] } = pack;
  const templates = authorState?.uiTemplates;
  if (templates?.length !== 1 || !hasMembers(templates[0])) return;
  const [template] = templates;
  const { sourcePath, fields } = template;
  const rules = variableUpdateRules.filter(row => row.sourcePath === sourcePath + '.variableSchema');
  const binding = rules[0]?.templateBinding;
  const panels = pack.ui.author_templates;
  const initial = Object.fromEntries(fields.filter(object).map(row => [row.field, row.initial]));
  const original = { id: template.id, enabled: true, initialVariableState: initial,
    variableSchema: rules[0]?.text, updateInstructions: binding?.updateInstructions };
  const recorded = Object.fromEntries(memberKeys.filter(key => Object.hasOwn(template, key)).map(key => [key, template[key]]));
  if (!pack.stCompatibility || authorState.protocol !== 'merge' || authorState.namespaced ||
      !Array.isArray(panels) || panels.length !== 1 || panels[0]?.id !== template.id || panels[0].placement !== 'bottom' ||
      binding?.id !== template.id || typeof sourcePath !== 'string' ||
      !authorState.sources.includes(sourcePath + '.initialVariableState') || rules.length !== 1 ||
      rules[0].source !== 'variableSchema' || rules[0].enabled === false || rules[0].disable || rules[0].disabled ||
      fields.length !== Object.keys(stateSchema).length || Object.keys(initial).length !== fields.length ||
      fields.some(row => !Object.hasOwn(stateSchema, row.field) || !isDeepStrictEqual(stateSchema[row.field]?.initial, row.initial)) ||
      !isDeepStrictEqual(template.updateDialect, uiTemplateUpdateDialect(original)) ||
      !isDeepStrictEqual(recorded, memberRules(original))) return;
  return original;
}

export function validateTemplateUpdates(pack) {
  if (pack.authorState?.protocol === 'mainModel') {
    const bound = boundObjectTemplate(pack);
    if (!bound) throw failure('AUTHOR_STATE_INVALID', '无法核对主笔单表的模板、初值与常驻原条。');
    mainTables.set(pack, freeze(bound));
  } else if (pack.variableUpdateRules?.some(rule => mainModelPaths.has(rule.templateBinding?.objectBook?.sourcePath)))
    throw failure('AUTHOR_STATE_INVALID', '主笔单表的原书绑定不能用于其他更新协议。');
  if (pack.authorState?.uiTemplates?.some(hasMembers) && !boundMemberTemplate(pack))
    throw failure('AUTHOR_STATE_INVALID', '写入范围与原模板的声明或初值不一致。');
}

// Targets in the editor are the author's exact spellings. The settlement
// owner, in contrast, is the root actually addressed after expansion.
export function templateRoot(template, key) {
  return template?.leafPaths || template?.objectPaths && Object.hasOwn(template.objectPaths, key) ? key.split('.')[0] : key;
}

export function consumeTemplateReply(templates, text, before, namespaced, domains, mergeVariables) {
  const [template] = templates;
  if (template?.dictionaries) return consumeDictionaryReply(template, text, before, domains);
  if (!template?.leafPaths && !template?.objectPaths)
    return consumeUiTemplateUpdates(templates, text, before, { namespaced, lineFences: true, mergeVariables });
  const target = template.leafPaths ? { ...template, updateDialect: { ...template.updateDialect, leafPaths: true } } : template;
  const expand = objectPathExpander(target);
  const update = consumeUiTemplateUpdates([target], text, before, {
    namespaced: false, protectExamples: true, lineFences: true, mergeVariables,
    expandObjectPaths(owner, current, input, block) {
      try { return expand(owner, current, input, block); }
      catch (error) {
        if (error.code === 'UI_TEMPLATE_UPDATE_PATH') error.templateSpan = { start: block.start, end: block.end };
        throw error;
      }
    },
  });
  if (template.leafPaths) for (const block of update.blocks) {
    if (block.protocolId === 'json:ui_template_updates' && !uniqueMembers(block.rawBody, block.values))
      throw failure('UI_TEMPLATE_UPDATE_PATH', '叶子路径含有重复字段。', {
        rawBlock: block.rawBlock, templateSpan: { start: block.start, end: block.end },
      });
  }
  return update;
}

function rejectMember(error, block) {
  if (error.code === 'LEGACY_WORKSHOP_PATH') error = failure('UI_TEMPLATE_UPDATE_PATH', error.message);
  else if (error.code !== 'LEGACY_WORKSHOP_VALUE') throw error;
  if (block && !error.templateSpan)
    Object.assign(error, { rawBlock: block.rawBlock, templateSpan: { start: block.start, end: block.end } });
  throw error;
}

// A fresh validator covers ALL blocks of one reply. The shared patch reducer
// checks the current row types and implements the author's actual removals.
function consumeDictionaryReply(template, text, before, domains) {
  const validate = dictionaryValidator(template, before);
  let currentBlock;
  const indexed = template.dictionaries.filter(row => row.index);
  const record = template.dictionaries.some(row => row.record);
  function merge(current, delta) {
    if (!Object.keys(delta).length) return current;
    const encoded = Object.keys(domains).filter(key => Object.hasOwn(delta, key));
    if (encoded.length) {
      const values = mergeAuthorJsonState(current, Object.fromEntries(encoded.map(key => [key, delta[key]])), domains);
      delta = { ...delta };
      for (const key of encoded) delta[key] = values[key];
    }
    return replayTemplatePatch(template, current, delta);
  }
  try {
    const update = consumeUiTemplateUpdates([template], text, before, {
      namespaced: false, protectExamples: true, lineFences: true, validateDictionary: validate,
      expandObjectPaths(_, current, input, block) {
        const first = currentBlock !== block;
        currentBlock = block;
        if (block.protocolId === 'json:ui_template_updates' ? first && !uniqueMembers(block.rawBody, block.values) :
          template.dictionaries.some(row => (row.record || row.index) && Object.hasOwn(input, row.path[0])))
          throw failure('LEGACY_WORKSHOP_PATH', '字典记录需要键名不重复的 JSON。');
        return input;
      },
      mergeVariables: record ? merge : (current, delta) => mergeAuthorJsonState(current, delta, domains),
    });
    return { ...update, settle(remaining) {
      try {
        const next = merge(update.candidate, remaining);
        if (indexed.length) {
          const check = dictionaryValidator(template, next);
          for (const { path } of indexed) check(path, next[path[0]], {});
        }
        return next;
      } catch (error) { rejectMember(error); }
    } };
  } catch (error) { rejectMember(error, currentBlock); }
}

import { estimateWorldBookTokens } from './vendor/dsh-worldbook-budget.mjs';
import { templateArrayPath } from './author-template-state.mjs';
import { staticWorldbookEntry } from './prompt-material.mjs';

export const AUTHOR_STATE_RULE_LIMITS = Object.freeze({ maxEntries: 1024, maxCharacters: 131072, maxTokens: 98304 });
const titleSignal = /规则|设定|系统|更新|计算|公式|每日|每回合|结算|变量|rules?|update|formula/iu;
const stateSignal = /变量|数值|状态|时间|小时|日期|月份|季节|粮食|金币|钱|资源|库存|储备|好感|信任|民意|声望|体力|生命|经验|等级|进度|variable|state|inventory|money|coins?/iu;
const maintenance = /公式|扣除|扣减|累加|重置|进位|增减|赋值|增加[^。\n]{0,40}(?:\d|点|单位|%|天)|减少[^。\n]{0,40}(?:\d|点|单位|%|天)|(?:必须|应|需|自动|实时|每次|每轮|每日|每天|每回合|每当|当|若)[^。\n]{0,80}(?:更新|计算|消耗|刷新|同步|记录|维护)|update|subtract|increment|reset/iu;
const condition = /每次|每轮|每日|每天|每回合|每当|当[^。\n]{0,100}(?:时|后|则)|若[^。\n]{0,100}(?:则|必须|需)|计算公式|扣除|扣减|every|when/iu;

function stateReferences(pack) {
  return [...new Set(Object.entries(pack.stateSchema).flatMap(([key, rule]) => [key, rule.label]).filter(Boolean))];
}
function relevance(rule, references) {
  const text = `${rule.title}\n${rule.text}`;
  return references.reduce((count, key) => count + Number(text.includes(key)), 0);
}

// 只沿作者真实声明的对象成员下探；路径仅用于定位原文，不创建可写键。
export function* fieldReferences(text, schema, { adjustment = false, keys = Object.keys(schema) } = {}) {
  for (const root of keys) {
    if (!text.includes(root)) continue;
    const rule = schema[root];
    const visit = function* (path, value) {
      const escaped = path.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
      // A signed amount next to a numeric key can locate an author clause. It is
      // not an arithmetic program. Don't promote an incidental mention in prose.
      const name = `(?<![\\w$.-])${escaped}(?![\\w$.-])`;
      const pattern = adjustment ? `(?:^|[：:、，,；;。])[^\\S\\n]*${name}[^\\S\\n]*(?:扣|加|减|[+＋−－-]=?)[^\\S\\n]*\\d` : name;
      if ((!adjustment || typeof value === 'number') && new RegExp(pattern, 'mu').test(text)) yield { root, path };
      if (!text.includes(path + '.') || !value || typeof value !== 'object' || Array.isArray(value)) return;
      for (const key of Object.keys(value)) {
        const child = `${path}.${key}`;
        if (text.includes(child) && !Object.hasOwn(schema, child)) yield* visit(child, value[key]);
      }
    };
    yield* visit(root, rule.initial);
  }
}

/** 候选信号不能单独把人物资料或地点描写判为状态维护规则。 */
export function maintenanceTargets(text, stateSchema) {
  if (!/只维护|原位替换|就地更新|replace in place/iu.test(text)) return [];
  return [...fieldReferences(text, stateSchema)].map(row => row.path);
}

export function identifyWorldbookStateRule(row, stateSchema = {}) {
  if (row.enabled === false || row.disabled || row.disable) return { selected: false, reason: 'disabled' };
  const title = row.title ?? row.comment ?? row.id;
  const text = row.text ?? row.content ?? '';
  if (/\[initvar\]|\[initialvariables\]/iu.test(title)) return { selected: false, reason: 'initial-state-data' };
  const body = text.split('【运行逻辑简述】')[0];
  const declared = !fieldReferences(body, stateSchema).next().done;
  const protocol = /\[mvu_update\]|UpdateVariable|JSONPatch|_\.set\s*\(|变量定义|variable\s*definitions?/iu.test(body + '\n' + title);
  const residentRule = row.constant === true && /规则|更新|计算|公式|结算|变量|rules?|update|formula/iu.test(title);
  const upkeep = declared && maintenanceTargets(body, stateSchema).length > 0;
  const stateRelated = declared || protocol || residentRule && stateSignal.test(body);
  if (!stateRelated || !maintenance.test(body) && !protocol && !upkeep) return { selected: false, reason: 'no-state-maintenance' };
  const matchedBy = [upkeep && 'declared-field-maintenance', protocol && 'explicit-update-protocol', titleSignal.test(title) && 'title', condition.test(body) && 'condition-action',
    row.constant === true && body.length >= 240 && 'resident-long'].filter(Boolean);
  if (!matchedBy.length) return { selected: false, reason: 'no-rule-signal' };
  return { selected: true, rule: { source: 'worldbook', entryId: row.id, title, text,
    constant: row.constant === true, matchedBy } };
}

// The same field name in a book can be useful context for several panels. It
// does not make either copy a writer of the other's state or declaration.
function templateRuleViews(pack) {
  if (!pack.authorState?.namespaced) return [pack];
  return pack.authorState.uiTemplates.map(({ id, sourcePath, fields }) => ({
    templateId: id, initial: pack.stateSchema[id].initial,
    stateSchema: Object.fromEntries(fields.map(field => [field.field, field])),
    variableUpdateRules: pack.variableUpdateRules?.filter(rule => rule.sourcePath === sourcePath + '.variableSchema'),
  }));
}

// A panel binding is an address, not a formula. A label shared by two
// declarations (even one outside this panel) cannot name either field.
function hudLabels(schema, fields) {
  const labels = new Map();
  if (!fields?.length) return labels;
  const visible = new Set(fields);
  for (const [key, rule] of Object.entries(schema)) {
    const name = rule.label;
    if (!name || Object.hasOwn(schema, name) || name.includes('.') &&
        [...fieldReferences(name, schema)].some(row => row.path === name)) continue;
    const usable = visible.has(key) && !rule.readonly && !rule.schemaInferred &&
      (rule.type === 'integer' || rule.type === 'number');
    labels.set(name, usable && !labels.has(name) ? key : null);
  }
  for (const [name, key] of labels) if (!key) labels.delete(name);
  return labels;
}

// Only locate a complete short clause. Neither its sign nor the amount is
// interpreted by the engine; the reader receives the entire original entry.
function labelledAdjustments(body, labels) {
  if (!labels.size) return;
  if (!/[加减扣增+＋−－-]/u.test(body)) return;
  const matches = new Map();
  for (const clause of body.split(/[：:、，,；;。\n]/u)) {
    const text = clause.trim();
    const amount = /(?:才[ \t]*)?(?:扣除?|增加|减少|加|减|[+＋−－-]=?)[ \t]*(?:\d+(?:\.\d+)?|[零〇一二三四五六七八九十百千万两]+)$/u.exec(text);
    if (!amount) continue;
    const label = text.slice(0, amount.index).trimEnd();
    const key = labels.get(label);
    if (key) matches.set(key, label);
  }
  if (matches.size) return Object.fromEntries(matches);
}

// 同一原卡的开场可有不同变量表或面板。只复用不可变原件在同一组绑定下的命中。
const bookRules = new WeakMap();
function selectedBookRules(pack) {
  const { worldbook, stateSchema } = pack;
  if (!worldbook?.length) return { rows: [], byId: new Map(), adjustments: new Map() };
  const fields = pack.ui?.hud?.fields;
  const cached = bookRules.get(worldbook)?.get(stateSchema);
  if (cached && cached.fields === fields) return cached;
  const selected = { rows: [], byId: new Map(), adjustments: new Map(), fields };
  const views = templateRuleViews(pack);
  const labels = hudLabels(stateSchema, fields);
  let reusable = Object.isFrozen(worldbook) && stateSchema && Object.isFrozen(stateSchema) && Object.isFrozen(fields);
  for (const [index, row] of worldbook.entries()) {
    reusable &&= Object.isFrozen(row);
    for (const view of views) {
      const result = identifyWorldbookStateRule(row, view.stateSchema);
      const ordinary = result.reason === 'no-state-maintenance' || result.reason === 'no-rule-signal';
      const checkKeys = ordinary && /\d/u.test(row.text);
      const checkLabels = labels.size && (ordinary || result.selected);
      if ((checkKeys || checkLabels) && staticWorldbookEntry(row)) {
        const body = row.text.split('【运行逻辑简述】')[0];
        const fieldLabels = labelledAdjustments(body, labels);
        if (fieldLabels || checkKeys && !fieldReferences(body, view.stateSchema, { adjustment: true }).next().done)
          selected.adjustments.set(row.id, { index, fieldLabels, slot: result.selected ? selected.rows.length : undefined });
      }
      if (!result.selected) continue;
      selected.rows.push({ index, rule: result.rule });
      selected.byId.set(result.rule.entryId, result.rule);
      break;
    }
  }
  if (reusable) {
    if (!bookRules.has(worldbook)) bookRules.set(worldbook, new WeakMap());
    bookRules.get(worldbook).set(stateSchema, selected);
  }
  return selected;
}

// matchedBy marks an engine extraction, not an independent author declaration.
const extracted = row => row.source === 'worldbook' && Array.isArray(row.matchedBy) && row.matchedBy.length > 0;

// Recheck its ID before activation and budgeting: a rename, shorter replacement
// or retired source cannot be reconciled by comparing text lengths.
export function authorRuleProjection(pack, { refreshOnly = false, beforeEdit } = {}) {
  let { authorStateRules: rules, authorStateRulesBudget: previous } = pack;
  const changed = new Set();
  if (rules && (rules.some(extracted) || beforeEdit && previous)) {
    const { byId } = selectedBookRules(pack);
    if (beforeEdit && previous) {
      // A deactivated rule is absent from the cache. Detect its return by the
      // approved source transition, not by guessing from a missing receipt.
      const prior = selectedBookRules(beforeEdit).byId;
      for (const id of byId.keys()) if (!prior.has(id)) changed.add(id);
    }
    for (const row of rules) {
      if (!extracted(row)) continue;
      const current = byId.get(row.entryId);
      if (!current || current.title !== row.title || current.text !== row.text || current.constant !== row.constant)
        changed.add(row.entryId);
    }
    if (changed.size) {
      // Splitting or joining identical declarations also changes which original
      // represents them. Reconcile those old budget slots, not unrelated omissions.
      for (const row of rules) if (extracted(row)) changed.add(row.entryId);
      const independent = rules.filter(row => !extracted(row));
      const explicitIds = new Set(independent.filter(row => row.source === 'worldbook').map(row => row.entryId));
      rules = independent.concat(collectAuthorStateRules(pack).filter(row => extracted(row) && !explicitIds.has(row.entryId)));
    }
  }
  if (refreshOnly && rules === pack.authorStateRules) return;
  const result = budgetAuthorStateRules(rules ?? collectAuthorStateRules(pack), pack.stateSchema,
    undefined, authorStateFieldRules(pack));
  if (previous && changed.size) {
    // Update the old slot in place. An intentional edit is not a partial supply;
    // omitted material from other sources still needs its original audit trail.
    const current = new Map(result.budget.decisions.filter(row => row.source === 'worldbook').map(row => [row.entryId, row]));
    previous = { ...previous, decisions: previous.decisions?.map(row =>
      row.source === 'worldbook' && changed.has(row.entryId) ? current.get(row.entryId) : row).filter(Boolean) };
  }
  if (result.budget.originalEntries || changed.size) return {
    authorStateRules: result.rules,
    authorStateRulesBudget: mergeAuthorStateRuleBudgets(result.budget, previous),
  };
}

function readsFieldSources(pack) {
  return !pack.authorState?.enabled && !pack.settlementSchema && !pack.authorSettlement?.stateProtocol &&
    pack.declaredFormulas !== 'on' && pack.declaredOwners !== 'on';
}

// Older extractors may have recorded fewer signals or listed them in another order.
function sameExtractionSource(row, original) {
  return extracted(row) && row.entryId === original.entryId && row.title === original.title &&
    row.text === original.text && !!row.constant === original.constant;
}

// Promoting a short field adjustment still requires the current extraction.
function sameExtraction(row, original) {
  return sameExtractionSource(row, original) && row.matchedBy.length === original.matchedBy.length &&
    row.matchedBy.every((signal, i) => signal === original.matchedBy[i]);
}

// Check the selector's recorded position, not text in a direction or a
// variable rule. Neither a missing selection nor a lookup proves a veto.
export function rejectedPromptEntries(pack, injectionTrace) {
  const book = pack.stCompatibility?.worldbook;
  const rejected = new Set();
  if (!book || pack.cardOrigin?.family !== 'legacy-st' || pack.workshopSemantics?.enabled || book.groupIsCategory) return rejected;
  for (const mark of injectionTrace ?? []) {
    if (mark.messageIndex !== null || mark.reason !== 'prompt-condition-false' || mark.disposition !== 'prompt-condition-rejected') continue;
    const id = mark.entryId;
    if (typeof id !== 'string') continue;
    const index = Number(id.slice(5)), row = book.entries[index];
    if (id === 'lore-' + index && row?.id === id && row.content.startsWith('@@if ')) rejected.add(id);
  }
  return rejected;
}

// Only rules inferred from ordinary conditional lore follow its activation. A separately
// declared rule, protocol or executable ledger has its own source of authority.
export function conditionalStateRuleIds(pack, rejected = new Set()) {
  const ids = new Set();
  if (!pack.stCompatibility || !readsFieldSources(pack)) return ids;
  const book = pack.stCompatibility.worldbook;
  const inferred = new Map();
  for (const { rule } of selectedBookRules(pack).rows) {
    if (rule.constant && !rejected.has(rule.entryId)) continue;
    if (rule.matchedBy.every(signal => signal === 'title' || signal === 'condition-action' || signal === 'resident-long'))
      inferred.set(rule.entryId, rule);
  }
  if (!inferred.size) return ids;
  for (const row of book.entries) {
    const rule = inferred.get(row.id);
    if (!rule || row.content !== rule.text) continue;
    if (rejected.has(row.id) || !row.constant && Array.isArray(row.keys) && row.keys.some(key => typeof key === 'string' && key.trim())) ids.add(row.id);
  }
  for (const id of pack.authorSettlement?.ruleEntryIds ?? []) ids.delete(id);
  for (const row of pack.variableUpdateRules ?? []) if (row.source === 'worldbook') ids.delete(row.sourcePath);
  for (const row of pack.authorStateRules ?? []) {
    if (row.source !== 'worldbook' || !ids.has(row.entryId)) continue;
    const original = inferred.get(row.entryId);
    if (!sameExtractionSource(row, original)) ids.delete(row.entryId);
  }
  return ids;
}

// Only the settlement reader may see these short forms, never the global rule
// extractor, formula engine or the writer's worldbook selector.
export function needsStateSelection(pack) {
  return conditionalStateRuleIds(pack).size > 0 || readsFieldSources(pack) && selectedBookRules(pack).adjustments.size > 0;
}

export function settlementBookRules(pack, ids, selectedIds, getCorpus) {
  const { rows, adjustments } = selectedBookRules(pack);
  if (!ids?.length || !adjustments.size || !readsFieldSources(pack) || pack.stCompatibility && !selectedIds) return rows;
  const active = selectedIds && new Set(selectedIds);
  const eligible = ids.filter(id => adjustments.has(id) && (!active || active.has(id)));
  if (!eligible.length) return rows;
  const { byId, originals } = getCorpus();
  const explicit = new Set();
  for (const row of pack.authorStateRules ?? []) {
    if (row.source !== 'worldbook') continue;
    const extracted = rows[adjustments.get(row.entryId)?.slot]?.rule;
    if (!extracted || !sameExtraction(row, extracted)) explicit.add(row.entryId);
  }
  const book = rows.slice();
  for (const id of eligible) {
    const row = byId.get(id), original = originals.get(id);
    const { index, fieldLabels, slot } = adjustments.get(id);
    if (!row || !original || explicit.has(id) || !staticWorldbookEntry(original) ||
        (original.content ?? original.text) !== row.text || pack.worldbook[index].text !== row.text) continue;
    if (slot !== undefined) {
      book[slot] = { ...book[slot], fieldLabels };
      continue;
    }
    book.push({ index, fieldLabels, rule: { source: 'worldbook', entryId: id, title: row.title,
      text: row.text, constant: row.constant === true, matchedBy: ['field-adjustment'] } });
  }
  return book.sort((a, b) => a.index - b.index);
}

/** 原作者规则仅作资料，收集与预算阶段均不执行作者代码。 */
export function collectAuthorStateRules(pack, excluded, book = selectedBookRules(pack).rows) {
  const rules = (pack.variableUpdateRules ?? []).map((row, index) => ({
    source: row.source ?? 'mvu-definition', entryId: row.sourcePath, title: row.title ?? `原变量说明 ${index + 1}`, text: row.text,
  }));
  for (const { rule } of book) rules.push({ ...rule, matchedBy: [...rule.matchedBy] });
  const seen = new Set();
  return rules.filter(row => {
    if (row.source === 'worldbook' && excluded?.has(row.entryId)) return false;
    const text = row.text.trim();
    const identity = pack.authorState?.namespaced && row.source === 'variableSchema' ? row.entryId : text;
    if (!text || seen.has(identity)) return false;
    seen.add(identity); return true;
  });
}

/** 原键与作者声明的直接对应，不把显示标签或适配报告当成 schema。 */
export function authorStateFieldRules(pack, excluded, book = selectedBookRules(pack).rows) {
  if (!pack.authorState?.namespaced) return fieldRulesFor(pack, excluded, book);
  return templateRuleViews(pack).flatMap(view => fieldRulesFor(view, excluded, book)
    .map(row => ({ ...row, templateId: view.templateId })));
}

function fieldRulesFor(pack, excluded, book) {
  const fields = new Map();
  const add = (key, sourcePath, declaration, authorField = key, origin = {}) => {
    if (!Object.hasOwn(pack.stateSchema, key) || declaration == null) return;
    const sources = fields.get(key) ?? [];
    if (!sources.some(row => (row.authorField ?? key) === authorField && row.source === origin.source &&
      (origin.source !== 'worldbook' || row.sourcePath === sourcePath) && JSON.stringify(row.declaration) === JSON.stringify(declaration)))
      sources.push({ sourcePath, ...(authorField === key ? {} : { authorField }), ...origin, declaration });
    fields.set(key, sources);
  };
  for (const row of pack.variableUpdateRules ?? []) {
    let definition;
    try { definition = JSON.parse(row.text); } catch {
      // 原 schema 为说明文本时只摘逐字引用段落，不解析为机器字段或公式。
      for (const [index, paragraph] of row.text.split(/\n\s*\n/u).entries())
        for (const key of Object.keys(pack.stateSchema))
          if (paragraph.includes(key)) add(key, `${row.sourcePath}#paragraph-${index}`, paragraph);
      continue;
    }
    const declarations = definition?.schema?.properties ?? definition?.fieldDefinitions ?? definition?.properties ?? definition;
    const declarationPath = row.sourcePath + (definition?.schema?.properties != null ? '.schema.properties'
      : definition?.fieldDefinitions != null ? '.fieldDefinitions' : definition?.properties != null ? '.properties' : '');
    if (Array.isArray(declarations)) {
      for (const [index, declaration] of declarations.entries()) {
        const key = declaration?.key ?? declaration?.name ?? declaration?.id;
        if (typeof key === 'string') add(key, `${declarationPath}[${index}]`, declaration);
      }
    } else if (declarations && typeof declarations === 'object') {
      const owner = pack.authorState?.uiTemplates?.find(template => template.sourcePath &&
        row.sourcePath === template.sourcePath + '.variableSchema');
      const initial = pack.templateId ? pack.initial : owner && Object.fromEntries(owner.fields.map(field => [field.field, field.initial]));
      for (const [key, declaration] of Object.entries(declarations)) {
        if (Object.hasOwn(pack.stateSchema, key)) { add(key, `${declarationPath}.${key}`, declaration); continue; }
        const array = initial && templateArrayPath(key, initial);
        if (array) { add(array.split('.')[0], `${declarationPath}.${key}`, declaration, key); continue; }
        const [root, ...path] = key.split('.');
        let value = pack.stateSchema[root]?.initial;
        if (!path.length || !Object.hasOwn(pack.stateSchema, root)) continue;
        const exists = path.every(segment => {
          if (value == null || typeof value !== 'object' || !Object.hasOwn(value, segment)) return false;
          value = value[segment]; return true;
        });
        if (exists) add(root, `${declarationPath}.${key}`, declaration, key);
      }
    }
  }
  for (const field of pack.stCompatibility?.variableDefinitions ?? [])
    for (const source of field.declarationSources ?? []) add(field.field, source.sourcePath, source.declaration);
  for (const { index, rule, fieldLabels } of book) {
    if (excluded?.has(rule.entryId)) continue;
    const { entryId, title, text } = rule;
    const source = { source: 'worldbook', entryId, title };
    const origin = fieldLabels ? { ...source, fieldLabels } : source;
    const path = `worldbook[${index}].text`;
    if (fieldLabels) for (const key of Object.keys(fieldLabels)) add(key, path, text, key, origin);
    for (const { root, path: field } of fieldReferences(text, pack.stateSchema))
      add(root, path, text, field, root === field ? origin : source);
  }
  const rules = [];
  for (const key of Object.keys(pack.stateSchema)) for (const source of fields.get(key) ?? []) {
    const existing = rules.find(row => row.sourcePath === source.sourcePath && row.authorField === source.authorField &&
      JSON.stringify(row.declaration) === JSON.stringify(source.declaration));
    if (existing) existing.keys.push(key);
    else rules.push({ keys: [key], ...source });
  }
  return rules;
}

function referencedKeys(text, stateSchema) {
  return Object.entries(stateSchema).filter(([key, rule]) => text.includes(key) || rule.label && text.includes(rule.label))
    .map(([key]) => key);
}

function omittedRanges(ranges, length) {
  const omitted = [];
  let start = 0;
  for (const [from, to] of ranges) {
    if (from > start) omitted.push([start, from]);
    start = to;
  }
  if (start < length) omitted.push([start, length]);
  return omitted;
}

/** 分层保留完整原条目；预算不足时整条省略，不拆开触发条件与执行说明。 */
export function budgetAuthorStateRules(rules, stateSchema, limits = AUTHOR_STATE_RULE_LIMITS, fieldRules = [],
  { currentState, relevantText = '', relevantKeys = [] } = {}) {
  const references = stateReferences({ stateSchema });
  const fieldRuleKeys = [...new Set(fieldRules.flatMap(row => row.keys).filter(key => Object.hasOwn(stateSchema, key)))];
  const turnKeys = new Set([...referencedKeys(relevantText, stateSchema),
    ...relevantKeys.filter(key => Object.hasOwn(stateSchema, key))]);
  const currentKeys = new Set(Object.keys(currentState ?? {}).filter(key => Object.hasOwn(stateSchema, key)));
  const ranked = rules.map((rule, index) => ({ rule, index, keys: referencedKeys(rule.text, stateSchema),
    relevance: relevance(rule, references), ranges: [], tokens: estimateWorldBookTokens(rule.text) }));
  const keyCounts = new Map();
  for (const row of ranked) for (const key of row.keys) keyCounts.set(key, (keyCounts.get(key) ?? 0) + 1);
  const peak = ranked.reduce((best, row) => !best || row.keys.length > best.keys.length ? row : best, null);
  for (const row of ranked) {
    row.uniqueKeys = row.keys.filter(key => !fieldRuleKeys.includes(key) && keyCounts.get(key) === 1);
    row.relevantKeys = row.keys.filter(key => turnKeys.has(key));
    row.tier = row.relevantKeys.length ? 'turn' : row.keys.some(key => currentKeys.has(key)) ? 'current-state' : 'other';
    row.highestKeyCoverage = row === peak && row.keys.length > 0;
    row.protected = row.uniqueKeys.length > 0 || row.highestKeyCoverage;
  }
  const tierOrder = { turn: 0, 'current-state': 1, other: 2 };
  ranked.sort((a, b) => tierOrder[a.tier] - tierOrder[b.tier] || Number(b.protected) - Number(a.protected) || b.keys.length - a.keys.length ||
    b.relevance - a.relevance || Number(b.rule.constant === true) - Number(a.rule.constant === true) || a.index - b.index);
  let characters = 0, tokens = 0, entries = 0;
  for (const row of ranked) {
    row.reason = entries >= limits.maxEntries ? 'maxEntries'
      : characters + row.rule.text.length > limits.maxCharacters ? 'maxCharacters'
        : tokens + row.tokens > limits.maxTokens ? 'maxTokens' : null;
    if (row.reason) continue;
    row.ranges = [[0, row.rule.text.length]];
    characters += row.rule.text.length; tokens += row.tokens; entries++;
  }
  const selected = ranked.filter(row => row.ranges.length).map(row => ({ ...row.rule }));
  const suppliedKeys = [...new Set(selected.flatMap(row => referencedKeys(row.text, stateSchema)))];
  const coveredKeys = new Set([...fieldRuleKeys, ...suppliedKeys]);
  const originalKeys = new Set([...fieldRuleKeys, ...ranked.flatMap(row => row.keys)]);
  const lostKeys = Object.keys(stateSchema).filter(key => originalKeys.has(key) && !coveredKeys.has(key));
  const unavailableKeys = Object.keys(stateSchema).filter(key => !originalKeys.has(key));
  const decisions = ranked.map((row, rank) => {
    const text = row.ranges.length ? row.rule.text : '', completeInput = row.ranges.length > 0;
    const full = completeInput && row.rule.truncated !== true;
    const reason = full ? 'supplied' : completeInput ? 'previousBudget' : row.reason;
    return { source: row.rule.source, entryId: row.rule.entryId, title: row.rule.title, rank,
      status: full ? 'full' : text ? 'partial' : 'omitted', reason, constant: row.rule.constant === true,
      relevance: row.relevance, referencedKeys: row.keys, uniqueKeys: row.uniqueKeys, highestKeyCoverage: row.highestKeyCoverage,
      tier: row.tier, relevantKeys: row.relevantKeys,
      originalCharacters: row.rule.text.length, suppliedCharacters: text.length, sourceRanges: row.ranges,
      omittedRanges: omittedRanges(row.ranges, row.rule.text.length),
      unsuppliedKeys: row.keys.filter(key => !referencedKeys(text, stateSchema).includes(key)),
      lostKeys: row.keys.filter(key => lostKeys.includes(key)) };
  });
  const partialEntries = selected.filter(row => row.truncated).length, omittedEntries = rules.length - selected.length;
  return { rules: selected, budget: { ...limits, truncated: partialEntries > 0 || omittedEntries > 0,
    omittedEntries, partialEntries, originalEntries: rules.length, suppliedEntries: selected.length,
    originalCharacters: rules.reduce((sum, row) => sum + row.text.length, 0), characters, estimatedTokens: tokens,
    fieldRuleKeys, suppliedKeys, lostKeys, unavailableKeys, decisions } };
}

/** 完整来源恢复后更新实际供给；仍缺少的旧来源继续保留省略审计。 */
export function mergeAuthorStateRuleBudgets(current, previous) {
  if (!previous) return current;
  const identity = row => JSON.stringify([row.source, row.entryId, row.title]);
  const latest = new Map(current.decisions.map(row => [identity(row), row]));
  const decisions = (previous.decisions ?? []).map(row => {
    const update = latest.get(identity(row));
    if (!update) return row.status === 'omitted' ? { ...row, omittedRanges: [[0, row.originalCharacters]] } : { ...row, status: 'omitted', reason: 'previousBudget',
      suppliedCharacters: 0, sourceRanges: [], omittedRanges: [[0, row.originalCharacters]], unsuppliedKeys: [...row.referencedKeys] };
    latest.delete(identity(row));
    if (update.status === 'full' && (row.status === 'full' || update.originalCharacters >= row.originalCharacters)) return { ...update };
    if (update.reason === 'previousBudget' || update.status === 'full') return { ...row, status: 'partial',
      suppliedCharacters: update.suppliedCharacters, omittedRanges: omittedRanges(row.sourceRanges ?? [], row.originalCharacters),
      tier: update.tier, relevantKeys: update.relevantKeys, rebudgetRanges: update.sourceRanges };
    return { ...update, originalCharacters: Math.max(row.originalCharacters, update.originalCharacters),
      omittedRanges: omittedRanges(update.sourceRanges, Math.max(row.originalCharacters, update.originalCharacters)),
      unsuppliedKeys: [...new Set([...row.unsuppliedKeys, ...update.unsuppliedKeys])] };
  }).concat([...latest.values()]);
  // An old omission can explain a missing source, not the set of fields in
  // this revision. Keep its audit trail even if the author removed the key.
  const referenced = new Set(decisions.flatMap(row => row.referencedKeys));
  const missing = new Set([...current.lostKeys, ...current.unavailableKeys]);
  const lostKeys = [...referenced].filter(key => missing.has(key));
  for (const row of decisions) row.lostKeys = row.referencedKeys.filter(key => lostKeys.includes(key));
  const omittedEntries = decisions.filter(row => row.status === 'omitted').length;
  const partialEntries = decisions.filter(row => row.status === 'partial').length;
  return { ...current, originalEntries: decisions.length, originalCharacters: decisions.reduce((sum, row) => sum + row.originalCharacters, 0),
    omittedEntries, partialEntries, suppliedEntries: decisions.length - omittedEntries,
    truncated: omittedEntries > 0 || partialEntries > 0, decisions, lostKeys,
    unavailableKeys: current.unavailableKeys.filter(key => !referenced.has(key)) };
}

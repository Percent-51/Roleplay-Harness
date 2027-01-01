import { normalizeLegacyWorkshopField } from '../compatibility/st-compat/legacy-workshop-card/variables.mjs';
import { collectCardWorldbook } from '../compatibility/clean-room-card-mapper.mjs';
import { buildSeededStWorldbookPrompt } from '../compatibility/st-compat/worldbook/seeded-selection.mjs';
import { conditionalPromptEntry } from '../compatibility/st-compat/worldbook/prompt-decorators.mjs';
import { hasEjsTemplate } from '../compatibility/st-compat/ejs-template-renderer.mjs';
import { applyStPromptRegex, applyStDisplayRegex } from '../compatibility/st-compat/regex/index.mjs';
import { renderPlayDisplay, scopedDisplayProof } from '../compatibility/play-display-regex.mjs';
import { displayHostMacros, expandHostMacros, projectHostMacroValues } from '../compatibility/st-compat/display-host-macros.mjs';
import { clone, failure, jsonData, object } from './protocol.mjs';
import { createLoreResolver, writerLore, usesStCharacterFilters } from './writer-isolation.mjs';
import { insertStWorldbook, hasCategoricalWorldbookGroups, worldbookRegexDepth } from '../compatibility/st-compat/worldbook/index.mjs';
import { applyWorkshopRegex, buildWorkshopWorldbookPrompt, insertWorkshopWorldbook, protectedSpans } from '../compatibility/workshop-semantics.mjs';
import { projectMachineHistory } from '../compatibility/play-display-regex.mjs';
import { nativeHistoryReply } from './memory-source-labels.mjs';
import { projectCardTemplateOutput } from '../compatibility/card-output-display.mjs';
import { htmlAuthorPanelFences, splitHtmlAuthorPanels } from '../compatibility/html-author-panels.mjs';
import { savedMessages } from './message-history.mjs';
import { dynamicPromptText, splitPromptMaterial, fixedWorldbookEntry } from './prompt-material.mjs';
import { normalizeLoreDecorators, loreAvailableForGreeting } from './lore-decorators.mjs';
import { needsStateSelection } from './author-state-rules.mjs';
import { bindCurrentState, bookMacroScope, drawnBookEntry, expandBookMacros, literalTemplateMacros, worldbookTemplateSource } from './worldbook-current-state.mjs';

export function legacyContextText(context, binding) {
  const blocks = [];
  for (const [key, value] of Object.entries(context)) {
    if (value === undefined || value === null || Array.isArray(value) && !value.length) continue;
    if (key === 'instructions') {
      if (Array.isArray(value)) blocks.push(...value);
      else blocks.push(value);
      continue;
    }
    if (key === 'memory' && binding && (value.items?.length || value.truncated && context.memoryDirectory))
      binding.prefix = [...blocks, '<memory>\n'].join('\n');
    if (key === 'memoryDirectory' && binding?.locateDirectory)
      binding.directoryPrefix = [...blocks, '<memoryDirectory>\n'].join('\n');
    blocks.push(`<${key}>\n${typeof value === 'string' ? value : JSON.stringify(value)}\n</${key}>`);
  }
  return blocks.join('\n');
}

export const ST_COMPAT_FORMAT = 'agent-tavern-st-compat/v1';

function mergeVariableDeclarations(key, candidates, initial) {
  const merged = {}, descriptions = [], sources = [];
  const aliases = { min: 'minimum', max: 'maximum', values: 'enum' };
  const conflict = () => { throw failure('ST_VARIABLE_CONFLICT', `变量${key}有不一致的作者声明`); };
  for (const { declaration, sourcePath } of candidates) {
    const definition = typeof declaration === 'string' ? { description: declaration } : declaration ?? {};
    sources.push({ sourcePath, declaration: clone(declaration) });
    if (definition.description) descriptions.push(definition.description);
    for (const [name, value] of Object.entries(definition)) {
      if (name === 'description' || value == null || typeof value === 'string' && !value.trim()) continue;
      const property = aliases[name] ?? name;
      if (property === 'label') { merged.label ??= value; continue; }
      if (Object.hasOwn(merged, property) && JSON.stringify(merged[property]) !== JSON.stringify(value)) conflict();
      merged[property] = clone(value);
    }
  }
  // Check independently inferred domain bounds too; concatenation must not hide
  // a second incompatible range. Keep every source description for consumers.
  const inferred = {};
  for (const { declaration, sourcePath } of candidates) {
    const field = normalizeLegacyWorkshopField(key, { ...(typeof declaration === 'string' ? { description: declaration } : declaration ?? {}),
      ...(merged.type === undefined ? {} : { type: merged.type }) }, initial, sourcePath);
    for (const name of ['minimum', 'maximum', 'enum', 'itemType', 'readonly']) {
      if (field[name] === undefined) continue;
      if (Object.hasOwn(inferred, name) && JSON.stringify(inferred[name]) !== JSON.stringify(field[name])) conflict();
      inferred[name] = clone(field[name]);
    }
  }
  if (merged.readonly !== undefined && (typeof merged.readonly !== 'boolean' ||
    inferred.readonly !== undefined && merged.readonly !== inferred.readonly)) conflict();
  const field = normalizeLegacyWorkshopField(key, { ...merged, description: descriptions.join('\n'), ...inferred }, initial, `variables.${key}`);
  if (merged.readonly !== undefined) field.readonly = merged.readonly;
  return { ...field, declarationSources: sources };
}

/** Only the new intake opts into preserved ST rules; old converters keep their contract. */
export function preserveLegacyCardRules(mapped, stateSchema, semantics) {
  const original = mapped.originalCard ?? JSON.parse(Buffer.from(mapped.unmappedOriginal.data, 'base64').toString('utf8')).card;
  const source = original.data ?? original.character ?? original;
  const worldbook = clone(mapped.originalWorldbook ?? source.character_book ?? mapped.card.data.character_book ?? { entries: [] });
  if (!Array.isArray(worldbook.entries)) throw failure('ST_WORLDBOOK_INPUT', '传统卡世界书需要entries');
  if (hasCategoricalWorldbookGroups(source)) {
    worldbook.groupIsCategory = true;
    const importNormalizations = [];
    const inheritScanDepth = (value, sourcePath) => {
      for (const key of ['scan_depth', 'scanDepth']) if (value?.[key] === 0) {
        value[key] = null;
        importNormalizations.push({ sourcePath: `${sourcePath}.${key}`, originalValue: 0,
          normalizedValue: null, reason: 'upstream-workshop-scan-depth-export-bug' });
      }
    };
    inheritScanDepth(worldbook, 'character_book');
    for (const [index, entry] of worldbook.entries.entries()) {
      inheritScanDepth(entry, `character_book.entries[${index}]`);
      inheritScanDepth(entry.extensions, `character_book.entries[${index}].extensions`);
    }
    if (importNormalizations.length) worldbook.importNormalizations = importNormalizations;
  }
  // Alias books use mapBook's normalized rules, but its synthetic IDs are not author IDs.
  const supplied = mapped.worldbookIdSupplied ?? (source.character_book?.entries ?? collectCardWorldbook(original).entries)
    .map(entry => entry.id != null);
  worldbook.entries = worldbook.entries.map((entry, index) => {
    const normalized = mapped.card.data.character_book?.entries[index] ?? {};
    // A mapper-assigned id must not displace an author's uid, including in the fallback title.
    const authorId = supplied[index] ? entry.id : entry.uid;
    return normalizeLoreDecorators({ ...entry, keys: entry.keys ?? normalized.keys ?? [], content: entry.content ?? normalized.content ?? '',
      secondary_keys: entry.secondary_keys ?? normalized.secondary_keys ?? [],
      constant: entry.constant ?? normalized.constant ?? false,
      id: `lore-${index}`, sourceId: authorId ?? entry.id ?? index, sourceIdExplicit: authorId != null });
  });
  const declarations = mapped.card.data.extensions.clean_room_mapping.mvu.definitions;
  const variableDefinitions = [];
  for (const [key, rule] of Object.entries(stateSchema)) {
    const candidates = [];
    for (const [index, candidate] of declarations.entries()) {
      const fields = candidate?.fieldDefinitions ?? candidate?.properties ?? candidate;
      const found = Array.isArray(fields) ? fields.find(row => (row.key ?? row.name ?? row.id) === key) : fields?.[key];
      if (found !== undefined) candidates.push({ declaration: found, sourcePath: `definitions[${index}].${key}` });
    }
    if (!candidates.length) continue;
    const field = mergeVariableDeclarations(key, candidates, rule.initial);
    if (!['integer', 'number', 'boolean', 'string', 'any'].includes(field.type))
      throw failure('ST_VARIABLE_TYPE', `变量${key}不属于当前轻量状态类型`);
    if (field.enum) {
      if (field.enum.some(value => typeof value !== 'string')) throw failure('ST_VARIABLE_TYPE', '轻量枚举只接受文本');
      rule.type = 'enum'; rule.enum = clone(field.enum);
    } else if (field.type !== 'any') rule.type = field.type;
    if (field.minimum !== undefined && !field.numericType) rule.min = field.minimum;
    if (field.maximum !== undefined && !field.numericType) rule.max = field.maximum;
    rule.label = field.label;
    if (field.readonly) rule.readonly = true;
    variableDefinitions.push(field);
  }
  const originalRegex = source.extensions?.regex_scripts ?? source.regex_scripts ?? [];
  const hasExamplePosition = worldbook.entries.some(row => [5, 6, 'before_em', 'after_em'].includes(row.extensions?.position ?? row.position));
  return { format: ST_COMPAT_FORMAT, worldbook, variableDefinitions,
    ...(hasExamplePosition && source.mes_example ? { examples: source.mes_example } : {}),
    ...(semantics?.enabled ? { regexScripts: clone(originalRegex) } : {}) };
}

export function validateLegacyCardRules(value) {
  if (!object(value) || value.format !== ST_COMPAT_FORMAT || !object(value.worldbook) ||
    !Array.isArray(value.worldbook.entries) || !Array.isArray(value.variableDefinitions) ||
    value.regexScripts !== undefined && !Array.isArray(value.regexScripts) ||
    value.examples !== undefined && typeof value.examples !== 'string' ||
    Object.keys(value).some(key => !['format', 'worldbook', 'variableDefinitions', 'regexScripts', 'examples'].includes(key)))
    throw failure('PACK_INVALID', '传统卡兼容声明无效');
}

export function legacyWorldbookRows(compatibility) {
  return compatibility.worldbook.entries.filter(row => row.enabled !== false && !row.disabled && !row.disable &&
    typeof row.content === 'string' && row.content.trim())
    .map(row => {
      const atExt = row.extensions?.rph_at && typeof row.extensions.rph_at === 'object' ? row.extensions.rph_at : null;
      const agentHint = typeof row.agentHint === 'string' ? row.agentHint : (typeof atExt?.agentHint === 'string' ? atExt.agentHint : undefined);
      const excludeActors = Array.isArray(row.excludeActors) ? row.excludeActors : (Array.isArray(atExt?.excludeActors) ? atExt.excludeActors : undefined);
      const relatedEntryIds = Array.isArray(row.relatedEntryIds) ? row.relatedEntryIds : (Array.isArray(atExt?.relatedEntryIds) ? atExt.relatedEntryIds : undefined);
      return { id: row.id, title: row.comment || `设定${row.sourceId}`, text: row.content,
        keywords: (row.keys ?? []).filter(key => typeof key !== 'string' || key.trim()), constant: row.constant === true, knownBy: row.knownBy ?? ['player'],
        ...(row.contextRole === undefined ? {} : { contextRole: row.contextRole }),
        ...(row.entityId === undefined ? {} : { entityId: row.entityId }),
        ...(agentHint ? { agentHint } : {}),
        ...(excludeActors?.length ? { excludeActors } : {}),
        ...(relatedEntryIds?.length ? { relatedEntryIds } : {}) };
    });
}

// Both projections come from the same floor. Never infer a removal from a tag alone.
function onlyTemplateTailRemoved(turn, stable, current) {
  const open = '<ui_template_updates>', close = '</ui_template_updates>';
  if (!turn?.settled || turn.pendingArchive || turn.truncated || turn.text !== stable || !current.trim() ||
      !stable.startsWith(current) || !stable.startsWith(open, current.length) || !stable.endsWith(close) ||
      stable.indexOf(open) !== current.length || stable.indexOf(close) !== stable.length - close.length) return false;
  if (!protectedSpans(stable, { protectExamples: true, lineFences: true }).some(span =>
    span.start === current.length && span.end === stable.length)) return false;
  try {
    const raw = stable.slice(current.length + open.length, -close.length);
    const value = JSON.parse(raw);
    jsonData(value);
    // A duplicate key would disappear on parsing. Keep ambiguous source material intact.
    const members = json => json.replace(/"(?:[^"\\]|\\.)*"/gu, '').split(':').length;
    return object(value) && members(raw) === members(JSON.stringify(value));
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof RangeError || error.code === 'INPUT_INVALID') return false;
    throw error;
  }
}

// Author activation is final at this point. Feed the planner and the writer
// the same bodies, before adjacent entries can be merged into one message.
// A silent body must not undo a draw, a cooldown or a recursive match.
function projectSelectedEntries(result, pack, render, finish) {
  const pending = [], silent = new Set();
  for (const row of result.entries) {
    if (render && row.renderedContent === undefined && hasEjsTemplate(row.content)) pending.push(row);
    else if (!row.content.trim()) silent.add(row.id);
  }
  function deliver() {
    if (!silent.size) return finish(result);
    const entries = result.entries.filter(row => !silent.has(row.id));
    const mark = row => row.messageIndex != null && silent.has(row.entryId)
      ? { ...row, disposition: 'not-injected', reason: 'empty-content', messageIndex: null } : row;
    const projection = { ...result, entries, trace: result.trace.map(mark), matched: entries.length > 0 };
    if (result.execution?.injectionTrace) projection.execution = { ...result.execution,
      injectionTrace: result.execution.injectionTrace.map(mark) };
    return finish(projection);
  }
  if (!pending.length) return deliver();
  return (async () => {
    const authors = new Map(pack.stCompatibility.worldbook.entries.map(row => [row.id, row]));
    for (const row of pending) {
      const text = await render(authors.get(row.id), row.content);
      row.content = text;
      row.renderedContent = text;
      if (!text.trim()) silent.add(row.id);
    }
    return deliver();
  })();
}

// The selector calls test after its visibility checks. A capacity retry or
// recursive template pass must see the same decision for the same original.
export function createPromptConditions(pack, readVariables) {
  const book = pack.stCompatibility?.worldbook;
  if (!book || pack.cardOrigin?.family !== 'legacy-st' || pack.workshopSemantics?.enabled || book.groupIsCategory) return;
  const decisions = new Map(), anchors = new Set(), rejected = new Set();
  let variables;
  return { anchors, rejected, test(entry) {
    if (entry.mixedPromptHeader || !entry.content?.startsWith('@@if ')) return;
    const id = entry.id;
    if (!decisions.has(id)) {
      // Filtering and position adaptation can change the selector index. AT
      // assigns an independent ID to each original, even with duplicate uids.
      const index = Number(id.slice(5)), original = book.entries[index];
      if (id !== 'lore-' + index || original?.id !== id || original.content !== entry.content) return;
      const result = conditionalPromptEntry(original, variables ??= readVariables());
      decisions.set(id, result);
      if (result) anchors.add(id);
      if (result?.matches === false) rejected.add(id);
    }
    return decisions.get(id)?.matches;
  }, project(entry) {
    const result = decisions.get(entry.id);
    return result?.matches ? { ...entry, content: result.body } : entry;
  } };
}

export function buildLegacyWriterMessages({ pack, session, characterFilterContext, historyRows, input, triggerOnly = false, recentTurns, prefix, tail, worldbookSelection, settingPlanner, renderRecursiveEntry, userPersonaDesc, binding, promptConditions,
  publicIds = new Set(writerLore(pack, session, undefined, characterFilterContext).map(row => row.id)), resolveLoreId = createLoreResolver(pack, session, publicIds) }) {
  const persona = typeof userPersonaDesc === 'string' ? userPersonaDesc : session.userPersonaDesc ?? '';
  if (pack.workshopSemantics?.enabled) return buildWorkshopWriterMessages({ pack, session, input, triggerOnly, recentTurns, prefix, tail, worldbookSelection, settingPlanner, renderRecursiveEntry, userPersonaDesc: persona, publicIds, binding });
  const allSaved = historyRows ?? savedMessages(session, { textOnly: true });
  const macros = displayHostMacros({ rules: pack.displayRules, char: pack.characters[0].nickname ?? pack.characters[0].name, user: session.userName, persona, messageVariables: false,
    lastMessageId: allSaved.length - (triggerOnly || session.pendingInput ? 1 : 0) });
  const projectPrompt = (text, options, rules = pack.displayRules) => pack.stCompatibility.worldbook.groupIsCategory
    ? applyWorkshopRegex(text, rules, { ...options, channel: 'prompt' })
    : applyStPromptRegex(text, rules, options);
  const stableRules = pack.displayRules.filter(stablePromptRule), notes = [];
  const saved = allSaved.filter(row => row.command !== 'comment' &&
    (triggerOnly || !session.pendingInput || row.messageId !== 'user-' + session.pendingInput.turnId));
  // World info follows the current prompt projection, not the stable cache prefix
  // or its correction notes. Keep every floor even outside the recent window.
  const scanPrompt = pack.cardOrigin?.family === 'legacy-st' && !pack.stCompatibility.worldbook.groupIsCategory;
  const depthAt = index => saved.length - index - (triggerOnly ? 1 : 0);
  const scanHistory = saved.map(row => ({ id: row.messageId, role: row.role, content: row.text }));
  const projected = new Map();
  function promptAt(row, floor) {
    if (!projected.has(floor)) {
      const options = { isUser: row.role === 'user', macros, depth: depthAt(floor) };
      projected.set(floor, projectPrompt(row.content, options).text);
    }
    return projected.get(floor);
  }
  const windowStart = Math.max(0, session.turns.length - (recentTurns ?? session.turns.length));
  const retained = new Set(session.turns.slice(windowStart).flatMap(turn => [turn.id, 'user-' + turn.id]));
  const selected = [];
  for (const [floor, row] of saved.entries()) {
    if (row.messageId === 'opening') continue;
    if (row.afterTurns === undefined ? retained.has(row.messageId) : row.afterTurns >= windowStart) selected.push(floor);
  }
  const settled = new Map(session.turns.slice(windowStart).filter(t => t.settled).map(t => [t.id, t]));
  const history = selected.map((floor, index) => {
    const row = saved[floor];
    const options = { isUser: row.role === 'user', macros,
      depth: scanPrompt ? depthAt(floor) : selected.length - index - (triggerOnly ? 1 : 0) };
    const turn = row.role === 'assistant' && settled.get(row.messageId);
    const narrative = turn ? projectMachineHistory : text => text;
    let content = narrative(projectPrompt(row.text, { ...options, macros: { user: macros.user, char: macros.char } }, stableRules).text);
    const current = narrative(scanPrompt ? promptAt(scanHistory[floor], floor) : projectPrompt(row.text, options).text);
    if (current !== content && !row.command && onlyTemplateTailRemoved(turn, content, current)) content = current;
    if (current !== content) notes.push({ messageId: row.messageId, role: row.role, depth: options.depth, text: current });
    return { role: row.role, content, ...(row.role === 'assistant' ? { historyTurnId: row.messageId }
      : row.messageId.startsWith('user-') ? { historyTurnId: row.messageId.slice(5) } : {}) };
  });
  if (triggerOnly && !history.length) {
    const openingOnly = scanPrompt && saved.length === 1 && saved[0].messageId === 'opening';
    history.push({ role: 'assistant', content: openingOnly ? promptAt(scanHistory[0], 0) : projectPrompt(session.opening, { macros, depth: 0 }).text });
  }
  const hasAssistantTop = pack.stCompatibility.worldbook.entries.some(row => publicIds.has(row.id) &&
    (row.extensions?.position ?? row.position) === 'assistant_top');
  if (windowStart === 0 && !triggerOnly)
    history.unshift({ id: 'opening', role: 'assistant', content: projectPrompt(session.opening,
      { macros: { user: macros.user, char: macros.char } }, stableRules).text });
  const normalizationTrace = [], positionMappings = new Map();
  for (const row of pack.stCompatibility.worldbook.entries) {
    if (row.enabled === false || row.disabled || row.disable || !loreAvailableForGreeting(row, session)) continue;
    if (typeof row.content === 'string' && !row.content.trim())
      normalizationTrace.push({ source: 'author-rule', entryId: row.id, reason: 'empty-content', disposition: 'not-injected', messageIndex: null });
    const emptyKeys = (row.keys ?? []).filter(key => typeof key === 'string' && !key.trim()).length;
    if (emptyKeys) normalizationTrace.push({ source: 'author-rule', entryId: row.id, reason: 'empty-keyword', ignoredKeyCount: emptyKeys, messageIndex: null });
  }
  const book = { ...pack.stCompatibility.worldbook,
    entries: pack.stCompatibility.worldbook.entries.filter(row => publicIds.has(row.id)).map(originalRow => {
        const row = originalRow;
        if (pack.stCompatibility.worldbook.groupIsCategory && !Object.hasOwn(row.extensions ?? {}, 'group') && row.group)
          normalizationTrace.push({ source: 'author-rule', entryId: row.id, reason: 'group-category', originalGroup: originalRow.group, messageIndex: null });
        const position = row.extensions?.position ?? row.position;
        if (!['global_note', 'user_top', 'assistant_top'].includes(position)) return row;
        positionMappings.set(row.id, position);
        if (position === 'user_top' || position === 'assistant_top') {
          const anchor = position === 'user_top' ? history.length : history.findLastIndex(message => message.role === 'assistant');
          return { ...row, extensions: { ...row.extensions, position: 'at_depth',
            depth: history.length + 1 - anchor, role: position === 'user_top' ? 'user' : 'assistant' } };
        }
        return { ...row, extensions: { ...row.extensions, position: 'before_char', role: 'system' } };
      }) };
  const dynamic = { ...tail };
  delete dynamic.input;
  delete dynamic.opening;
  delete dynamic.recentTurns;
  delete dynamic.recalledWorldbook;
  if (notes.length) dynamic.historyPromptNotes = { instruction: '以下是旧历史在本轮的送模正则差分；与对应原记录有差异时，以本轮差分为准，不把它当成新事件。', notes };
  const dynamicMessage = { role: 'system', kind: 'writer-context', content: legacyContextText(dynamic, binding) };
  const latest = triggerOnly ? dynamicMessage : { id: 'current-input', role: 'user', content: projectPrompt(input, { isUser: true, macros, depth: 0 }).text };
  if (!triggerOnly) {
    if (scanPrompt) projected.set(scanHistory.length, latest.content);
    scanHistory.push({ id: latest.id, role: latest.role, content: input });
  }
  const context = { authorNote: session.authorNote, character: [{ role: 'system', content: prefix }],
    examples: pack.stCompatibility.examples ? [{ role: 'system', kind: 'mes_example',
      content: projectPrompt(pack.stCompatibility.examples, { macros }).text }] : [],
    chat: [...history, dynamicMessage, ...(triggerOnly ? [] : [latest])] };
  const previousReplay = session.turns.findLast(turn => turn.worldbookExecution?.replay)?.worldbookExecution.replay;
  const selection = worldbookSelection ?? { seed: previousReplay?.seed ?? session.sessionId, cursor: previousReplay?.nextCursor ?? 0 };
  const previousTurn = session.turns.at(-1);
  const effects = name => (previousTurn?.worldbookExecution?.[name] ?? []).flatMap(effect => {
    const entryId = resolveLoreId(effect.entryId, previousTurn.cardVersion);
    return entryId === undefined ? [] : [{ ...effect, entryId }];
  });
  const rendered = new Map(), projections = new Map();
  const bookMacros = scanPrompt && bookMacroScope(macros);
  const templateMacros = scanPrompt && literalTemplateMacros(bookMacros);
  const drawn = new Map();
  function entryAt(index) {
    if (!drawn.has(index)) {
      const entry = book.entries[index];
      drawn.set(index, drawnBookEntry(promptConditions ? promptConditions.project(entry) : entry, session));
    }
    return drawn.get(index);
  }
  function projection(row) {
    if (projections.has(row.id)) return projections.get(row.id);
    const entry = entryAt(row.index);
    // Neither a draw nor a player's name can turn a plain original into an executable template.
    const authored = hasEjsTemplate(book.entries[row.index].content);
    const source = authored ? worldbookTemplateSource(entry, pack.displayRules, templateMacros) : entry.content;
    const render = authored && hasEjsTemplate(source);
    const names = render ? templateMacros : bookMacros;
    const bound = bindCurrentState(source, names, session.state);
    const text = bound?.text ?? (authored ? expandBookMacros(source, names) : row.content);
    const view = { authored, text, bound, render };
    projections.set(row.id, view);
    return view;
  }
  const retainActivation = needsStateSelection(pack);
  function select() {
    // Capture the executor's selection before a prompt regex, static reuse or tool look-up can change the delivery.
    const pending = [], atInsertion = [], selectedIds = [];
    const result = buildSeededStWorldbookPrompt({ book, history: scanHistory, macros, selection,
      entryCondition: promptConditions?.test,
      characterFilterContext, characterFilters: usesStCharacterFilters(pack),
      contentForMessage: scanPrompt ? promptAt : undefined,
      contentForEntry: scanPrompt ? (_, index) => expandBookMacros(entryAt(index).content ?? '', bookMacros) : undefined,
      recursionContentForEntry: scanPrompt ? row => {
        const view = projection(row);
        if (!view.render) return view.text;
        if (rendered.has(row.id)) return rendered.get(row.id);
        if (renderRecursiveEntry) pending.push(row);
        return '';
      } : undefined,
      insertionContentForEntry: (scanPrompt || retainActivation) && (row => {
        if (retainActivation || promptConditions?.rejected.size) selectedIds.push(row.id);
        if (!scanPrompt) return row.content;
        if (pending.length) return row.content;
        const view = projection(row);
        if (view.render && !rendered.has(row.id)) {
          // Without state placeholders, the final per-entry pass can render
          // directly. Only a bound slot needs its restoration before insertion.
          if (view.bound && renderRecursiveEntry) atInsertion.push(row);
          return view.text;
        }
        // Only plain entries have a post-selection regex pass. Templates
        // already consumed theirs before rendering for the recursive scan.
        const text = view.authored ? rendered.get(row.id) ?? view.text
          : applyStPromptRegex(view.text, pack.displayRules, { placement: 5, macros,
            depth: worldbookRegexDepth(book.entries[row.index]) }).text;
        if (view.authored || hasEjsTemplate(text)) row.renderedContent = text;
        return view.bound && !text.trim() ? '' : text;
      }),
      cooldowns: effects('cooldowns'), stickies: effects('stickies'), context });
    if (pending.length) return renderPending(pending);
    // preventRecursion and a non-recursive book still need the same single render.
    if (atInsertion.length) return renderPending(atInsertion);
    if ((retainActivation || promptConditions?.rejected.size) && !result.execution) result.execution = { format: 'st-worldbook-execution/v1',
      messageCount: scanHistory.length, selectedIds, cooldowns: [] };
    // A probability rejection may already carry the complete selector trace.
    // Otherwise retain only the vetoes needed by this floor's settlement.
    if (promptConditions?.rejected.size && !result.execution.injectionTrace)
      result.execution.injectionTrace = result.trace.filter(row => row.reason === 'prompt-condition-false')
        .map(({ entryId, messageIndex, reason, disposition }) => ({ entryId, messageIndex, reason, disposition }));
    return projectSelectedEntries(result, pack, renderRecursiveEntry, finishSelection);
  }
  async function renderPending(rows) {
    for (const row of rows) {
      const { text, bound } = projection(row);
      // A mixed state template contains request-local placeholders. Its stable
      // source, not those placeholders, identifies a retry of the same entry.
      rendered.set(row.id, await renderRecursiveEntry(book.entries[row.index], bound ? row.content : text, bound));
    }
    return select();
  }
  return select();

  function finishSelection(result) {
    // The previous direction can quote its references. Withhold it as a
    // unit only after this invocation has actually vetoed a source.
    if (promptConditions?.rejected.size && dynamic.turnDirectionSources?.some(ref => promptConditions.rejected.has(ref.entryId))) {
      delete dynamic.turnDirection;
      delete dynamic.turnDirectionSources;
      delete dynamic.turnDirectionMode;
      delete dynamic.turnDirectionInstruction;
      if (!settingPlanner) dynamicMessage.content = legacyContextText(dynamic, binding);
    }
    if (settingPlanner) {
      const plan = settingPlanner(result.entries);
      // The setting plan is built from raw entry titles, so it is the one prompt-side
      // surface the caller's macro projection has not covered yet.
      const project = value => projectHostMacroValues(value, macros);
      dynamic.directory = project(plan.promptDirectory);
      dynamicMessage.content = legacyContextText(dynamic, binding);
      const original = result;
      const prompt = insertStWorldbook(plan.entries, context);
      // Author-trigger trace retains its original meaning; supplementation has its own trace.
      result = { ...original, ...prompt, trace: prompt.trace.filter(row => row.source !== 'supplement'), settingPlan: plan };
      const cooled = new Set(plan.staticLoreContextEntries.map(row => row.id));
      for (const row of original.trace) {
        if (row.messageIndex == null) result.trace.push(row);
        else if (cooled.has(row.entryId)) result.trace.push({ ...row, disposition: 'static-cooldown', messageIndex: null });
      }
    }
    result.trace = [...result.trace.map(row => positionMappings.has(row.entryId) ?
      { ...row, originalPosition: positionMappings.get(row.entryId), positionAdapted: true } : row), ...normalizationTrace];
    return cacheLegacyWorldbook(result, { pack, prefix, history, latest, scene: triggerOnly ? undefined : dynamicMessage, context, macros });
  }
}

const stablePromptRule = rule => rule.minDepth == null && rule.maxDepth == null &&
  !dynamicPromptText([rule.findRegex, rule.replaceString, ...(rule.trimStrings ?? [])].join('\n'));

// Receipts and source excerpts need the author's change alone, before the
// machine-history pass. A native pack must opt in on both source and rule.
export function writerTurnProjection(pack, session, { authorOnly = false, nativePairs } = {}) {
  if (!pack.stCompatibility) {
    const rules = pack.cardOrigin?.family !== 'native' ? [] : pack.displayRules.filter(rule =>
      (rule.disabled === false || rule.enabled === true) && !rule.disabled && rule.enabled !== false &&
      rule.promptOnly === true && !rule.markdownOnly && rule.cleanRoomUi?.renderMode !== 'passive-static-fallback' &&
      Array.isArray(rule.placement) && rule.placement.length === 1 && rule.placement[0] === 2 &&
      rule.minDepth == null && rule.maxDepth == null &&
      ![rule.findRegex, rule.replaceString, ...(rule.trimStrings ?? [])].some(value => /<%|\{\{|<(?:user|char|bot)>/iu.test(value)));
    if (authorOnly && !rules.length) return;
    return turn => {
      const text = rules.length && turn.settled === true && !turn.pendingArchive && !turn.truncated
        ? applyStPromptRegex(turn.text, rules, { sourceProcessed: true }).text : turn.text;
      if (nativePairs && !authorOnly && turn.settled) {
        const pair = { player: turn.input, ...nativeHistoryReply(text) };
        nativePairs.set(turn, pair);
        return { input: turn.input, text: pair.reply };
      }
      return { input: turn.input, text: !authorOnly && turn.settled ? projectMachineHistory(text) : text };
    };
  }
  const workshop = pack.workshopSemantics?.enabled;
  const rules = (workshop ? pack.stCompatibility.regexScripts ?? pack.displayRules : pack.displayRules).filter(stablePromptRule);
  const macros = { user: session.userName || '你', char: workshop ? pack.characters[0].name : pack.characters[0].nickname ?? pack.characters[0].name };
  const project = (text, role) => {
    if (!rules.length) return text;
    const options = { macros, isUser: role === 'user', depth: 1 };
    return workshop || pack.stCompatibility.worldbook.groupIsCategory
      ? applyWorkshopRegex(text, rules, { ...options, ...(workshop && { role }), channel: 'prompt' }).text
      : applyStPromptRegex(text, rules, options).text;
  };
  return turn => {
    const text = project(turn.text, 'assistant');
    return { input: project(turn.input, 'user'), text: !authorOnly && turn.settled ? projectMachineHistory(text) : text };
  };
}

// A currently untouched line may become masked at the next depth, after the summary was generated.
export function changesHistoricalPrompt(pack) {
  if (!pack.stCompatibility) return false;
  const workshop = pack.workshopSemantics?.enabled;
  const workshopRegex = workshop || pack.stCompatibility.worldbook.groupIsCategory;
  const rules = workshop ? pack.stCompatibility.regexScripts ?? pack.displayRules : pack.displayRules;
  return rules.some(rule => {
    if (!rule.promptOnly || stablePromptRule(rule)) return false;
    if (workshopRegex) {
      if (rule.markdownOnly || (rule.disabled === undefined ? rule.enabled === false : rule.disabled)) return false;
      if (!Array.isArray(rule.placement)) return true;
    } else if (rule.disabled || rule.enabled === false || !Array.isArray(rule.placement)) return false;
    return rule.placement.includes(1) || rule.placement.includes(2);
  });
}

/** Keep author selection, but never inject a changing block into committed dialogue. AT only. */
function cacheLegacyWorldbook(result, { pack, prefix, history, latest, scene, context, macros, workshop = false }) {
  const originalById = new Map(pack.stCompatibility.worldbook.entries.map(row => [row.id, row]));
  const anchors = row => !workshop && ['before_em', 'after_em'].includes(row.placement);
  const isFixed = row => fixedWorldbookEntry(originalById.get(row.id) ?? row);
  const examples = context.examples ?? [];
  const exampleEntries = result.entries.filter(anchors);
  const dynamicExample = !workshop && (examples.some(row => dynamicPromptText(row.content)) || exampleEntries.some(row => !isFixed(row)));
  const fixed = result.entries.filter(row => isFixed(row) && !(dynamicExample && anchors(row)))
    .sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
  const fixedIds = new Set(fixed.map(row => row.id));
  const changing = result.entries.filter(row => !fixedIds.has(row.id) && !anchors(row));
  const insert = workshop ? insertWorkshopWorldbook : insertStWorldbook;
  const fixedContext = workshop ? { system: [{ role: 'system', content: prefix }], character: context.character } :
    { character: [{ role: 'system', content: prefix }], examples: dynamicExample ? [] : examples };
  const fixedPrompt = insert(fixed.map(row => ({ ...row,
    placement: anchors(row) || ['before_char', 'after_char', 'system_top'].includes(row.placement) ? row.placement : 'after_char' })), fixedContext);
  // Keep before_char before the character material, but retain the runtime role instruction first.
  if (!workshop) {
    const prefixIndex = fixedPrompt.messages.findIndex(row => row.content === prefix);
    if (prefixIndex > 0) {
      const split = prefix.indexOf('\n');
      fixedPrompt.messages[prefixIndex].content = prefix.slice(split + 1);
      fixedPrompt.messages.unshift({ role: 'system', content: prefix.slice(0, split) });
    }
  }
  for (const message of fixedPrompt.messages) message.cacheStatic = true;
  const currentPrompt = insert(changing.map(row => ({ ...row, placement: workshop ? 'global_note' : 'at_depth', depth: 0 })),
    { chat: [...(scene ? [scene] : []), latest] });
  if (workshop) for (const message of currentPrompt.messages)
    if (message.worldbookEntryIds?.length) message.role = 'user';
  currentPrompt.messages = currentPrompt.messages.filter(message => message.content !== '' || message === latest);
  const messages = [...fixedPrompt.messages, ...history, ...currentPrompt.messages];
  if (dynamicExample) {
    const group = insertStWorldbook(exampleEntries, { examples });
    messages.splice(messages.length - 1, 0, ...group.messages);
  }
  if (context.authorNote) {
    const note = typeof context.authorNote === 'string' ? context.authorNote : context.authorNote.content ?? context.authorNote.text;
    if (note) messages.splice(messages.length - 1, 0, { role: 'system', kind: 'author_note', content: note });
  }
  const messageIndexes = new Map();
  for (const [index, message] of messages.entries()) {
    if (message.worldbookEntryId) messageIndexes.set(message.worldbookEntryId, index);
    for (const id of message.worldbookEntryIds ?? []) messageIndexes.set(id, index);
  }
  const trace = result.trace.map(row => {
    const index = messageIndexes.get(row.entryId);
    return index == null ? row : { ...row, messageIndex: index, cachePlacement: fixedIds.has(row.entryId) ? 'fixed-prefix' : 'dynamic-tail' };
  });
  if (result.settingPlan) for (const row of result.settingPlan.trace) row.messageIndex = messageIndexes.get(row.entryId) ?? null;
  return { ...result, messages, trace };
}

function buildWorkshopWriterMessages({ pack, session, input, triggerOnly, recentTurns, prefix, tail, worldbookSelection, settingPlanner, renderRecursiveEntry, userPersonaDesc, publicIds, binding }) {
  const persona = typeof userPersonaDesc === 'string' ? userPersonaDesc : session.userPersonaDesc ?? '';
  const rules = pack.stCompatibility.regexScripts ?? pack.displayRules, macros = displayHostMacros({ rules,
    char: pack.characters[0].name, user: session.userName, persona, messageVariables: false, lastMessageId: session.turns.length * 2 + 1 });
  const project = (text, role, depth, selectedRules = rules) => applyWorkshopRegex(text, selectedRules,
    { channel: 'prompt', role, depth, macros: selectedRules === rules ? macros : { user: macros.user, char: macros.char } }).text;
  const raw = [{ id: 'opening', role: 'assistant', content: session.opening }, ...session.turns.flatMap(turn => [
    { id: `${turn.id}:player`, role: 'user', content: turn.input }, { id: turn.id, role: 'assistant', content: turn.text },
  ]), { id: 'current-input', role: 'user', content: input }];
  const book = { ...pack.stCompatibility.worldbook, entries: pack.stCompatibility.worldbook.entries.filter(row => publicIds.has(row.id)) };
  const turns = recentTurns ? session.turns.slice(-recentTurns) : [];
  const sourceHistory = [{ id: 'opening', role: 'assistant', content: session.opening },
    ...turns.flatMap((turn, index) => [
      { id: `${turn.id}:player`, role: 'user', content: turn.input },
      { id: turn.id, role: 'assistant', content: turn.text },
    ])];
  const stableRules = rules.filter(stablePromptRule), notes = [];
  const history = sourceHistory.map((row, index) => {
    const depth = sourceHistory.length - index;
    const turn = index && row.role === 'assistant' && turns[index / 2 - 1];
    const narrative = turn?.settled ? projectMachineHistory : text => text;
    const content = narrative(project(row.content, row.role, depth, stableRules));
    const current = narrative(project(row.content, row.role, depth));
    if (current !== content && onlyTemplateTailRemoved(turn, content, current)) return { ...row, content: current };
    if (current !== content) notes.push({ messageId: row.id, role: row.role, depth, text: current });
    return { ...row, content };
  });
  const latest = { id: 'current-input', role: 'user', content: project(input, 'user', 0) };
  const dynamic = { ...tail };
  for (const key of ['input', 'opening', 'recentTurns', 'recalledWorldbook']) delete dynamic[key];
  if (notes.length) dynamic.historyPromptNotes = { instruction: '以下是本轮送模正则差分；以差分理解对应旧历史，不视为新事件。', notes };
  const characterMaterial = splitPromptMaterial(pack.characters, macros);
  const context = { system: [{ role: 'system', content: typeof prefix === 'string' ? prefix : JSON.stringify(prefix) }],
    character: [{ content: characterMaterial.fixed }], chat: [...history, latest] };
  const result = buildWorkshopWorldbookPrompt({ book, history: raw, context, settings: pack.workshopSemantics, selection: worldbookSelection });
  if (result.replay || needsStateSelection(pack)) {
    const prior = savedMessages(session, { textOnly: true, pending: false }).filter(row => row.command !== 'comment');
    result.execution = { format: 'st-worldbook-execution/v1', messageCount: prior.length + (triggerOnly ? 0 : 1),
      selectedIds: result.entries.map(row => row.id), cooldowns: [], ...(result.replay && { replay: result.replay }) };
  }
  return projectSelectedEntries(result, pack, renderRecursiveEntry, finishSelection);

  function finishSelection(result) {
    if (settingPlanner) {
      const original = result, plan = settingPlanner(result.entries);
      dynamic.directory = projectHostMacroValues(plan.promptDirectory, macros);
      const prompt = insertWorkshopWorldbook(plan.entries, context);
      result = { ...original, ...prompt, settingPlan: plan, trace: [...prompt.trace, ...original.trace.filter(row => row.messageIndex == null)] };
    }
    const cached = cacheLegacyWorldbook(result, { pack, prefix, history, latest, context, macros, workshop: true });
    const latestIndex = cached.messages.findIndex(row => row.id === 'current-input');
    cached.messages.splice(latestIndex, 0, { role: 'system', kind: 'writer-context', content: legacyContextText(dynamic, binding) });
    for (const row of [...cached.trace, ...(cached.settingPlan?.trace ?? [])])
      if (row.messageIndex >= latestIndex) row.messageIndex++;
    return cached;
  }
}

export function renderLegacyPlayDisplay({ pack, text, streaming = false, data = {}, now, random, lastMessageId, userName }) {
  const blockDisplay = projectCardTemplateOutput(text, pack.authorState?.enabled && pack.authorState.protocol === 'merge'
    ? { templates: pack.authorState.uiTemplates, state: data, namespaced: pack.authorState.namespaced === true } : undefined, { streaming });
  const rules = (pack.stCompatibility?.regexScripts ?? pack.displayRules)
    .filter(rule => rule.cleanRoomUi?.renderMode !== 'passive-static-fallback'), warnings = [];
  const macros = displayHostMacros({ rules, text, data, now, random, char: pack.characters[0].name, user: userName,
    lastMessageId, onWarning: warning => warnings.push(warning) });
  const source = expandHostMacros(blockDisplay.text, macros);
  if (pack.workshopSemantics?.enabled || pack.stCompatibility?.worldbook.groupIsCategory) {
    const displayProof = streaming ? undefined : scopedDisplayProof(source, rules);
    const projection = applyWorkshopRegex(source, rules, { channel: 'display', streaming, macros, includeAuthorPanels: true, displayProof });
    const panels = splitHtmlAuthorPanels(displayProof ? displayProof.project(projection.text) : projection.text, projection.trace, pack.title);
    const display = renderPlayDisplay({ text: panels.text, rules: [], authorOutput: true });
    return { ...display, diagnostics: [...blockDisplay.diagnostics, ...display.diagnostics, ...warnings],
      deferred: blockDisplay.deferred + projection.deferred, appliedRuleIds: projection.appliedRuleIds, regexTrace: projection.trace,
      ...(panels.authorPanel ? { authorPanel: panels.authorPanel, authorPanels: panels.authorPanels } : {}) };
  }
  const projection = applyStDisplayRegex(source, rules, { streaming, depth: 0, macros, includeReplacements: true });
  const panels = splitHtmlAuthorPanels(projection.text, projection.trace.filter(row =>
    htmlAuthorPanelFences(rules[row.ruleIndex].replaceString ?? '').length), pack.title);
  const display = renderPlayDisplay({ text: panels.text, rules: [], authorOutput: true });
  return { ...display, diagnostics: [...blockDisplay.diagnostics, ...display.diagnostics, ...warnings],
    deferred: blockDisplay.deferred + projection.deferred, appliedRuleIds: projection.appliedRuleIds, regexTrace: projection.trace,
    ...(panels.authorPanel ? { authorPanel: panels.authorPanel, authorPanels: panels.authorPanels } : {}) };
}

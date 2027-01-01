import { characterFilterReason, characterFilterTrace } from './character-filter.mjs';

// Pure data layer: history is chronological, depth is measured from its end.
const own = (value, key) => value != null && Object.hasOwn(value, key);
const error = (code, message, details = {}) => Object.assign(new Error(message), { code, ...details });
const isUnsetDepth = value => value === null || value === undefined || (typeof value === 'string' && value.trim() === '');
const firstSet = (...values) => values.find(value => !isUnsetDepth(value));
const numericDepth = value => typeof value === 'string' && /^\s*\d+\s*$/.test(value) ? Number(value.trim()) : value;
const atDepth = position => position === 4 || position === 'at_depth' || position === 'atDepth';
const insertionDepth = entry => firstSet(entry.extensions?.depth, entry.depth, 4);

// Template snapshots also contain dormant entries. Selection owns validation
// of bad insertion depths; preparing an unselected row must not fail a turn.
export function worldbookRegexDepth(entry) {
  if (!atDepth(entry.extensions?.position ?? entry.position)) return undefined;
  const depth = numericDepth(insertionDepth(entry));
  return Number.isSafeInteger(depth) && depth >= 0 ? depth : undefined;
}

const depthValue = (value, label, fallback) => {
  if (isUnsetDepth(value)) {
    if (fallback !== undefined) return depthValue(fallback, label);
    throw error('ST_WORLDBOOK_DEPTH', `${label}必须为非负整数`);
  }
  const resolved = numericDepth(value);
  if (!Number.isSafeInteger(resolved) || resolved < 0) throw error('ST_WORLDBOOK_DEPTH', `${label}必须为非负整数`);
  return resolved;
};
const entryKeyList = value => Array.isArray(value)
  ? value
  : typeof value === 'string' && value.trim()
    ? value.split(',').map(part => part.trim()).filter(Boolean)
    : [];
const macroText = (value, macros) => String(value ?? '').replace(/\{\{([^{}]+)\}\}/g,
  (whole, name) => own(macros, name) ? String(macros[name]) : whole);
const escapeRegex = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const cjk = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3000-\u303f\uff00-\uffef]/u;
export function estimateStTokens(text = '') {
  let units = 0;
  for (const char of text) units += cjk.test(char) ? 4 : char.length;
  return Math.ceil(units / 4);
}
const matchSources = [
  ['match_persona_description', 'matchPersonaDescription', 'personaDescription'],
  ['match_character_description', 'matchCharacterDescription', 'characterDescription'],
  ['match_character_personality', 'matchCharacterPersonality', 'characterPersonality'],
  ['match_character_depth_prompt', 'matchCharacterDepthPrompt', 'characterDepthPrompt'],
  ['match_scenario', 'matchScenario', 'scenario'],
  ['match_creator_notes', 'matchCreatorNotes', 'creatorNotes'],
];

function parseStRegexKey(resolved) {
  const match = resolved.match(/^\/([\w\W]+?)\/([gimsuy]*)$/);
  if (!match) return { wrapped: false, regex: null };
  const [, rawPattern, flags] = match;
  if (/(^|[^\\])\//.test(rawPattern)) return { wrapped: false, regex: null };
  const pattern = rawPattern.replace(/\\\//g, '/');
  try {
    return { wrapped: true, regex: new RegExp(pattern, flags) };
  } catch (cause) {
    return { wrapped: true, regex: null, error: cause };
  }
}

function matchKey(key, resolved, source, options, diagnostics) {
  // SillyTavern 1.19.0 world-info.js matchKeys: only /pattern/flags (parseRegexFromString) is
  // evaluated as RegExp; bare keys remain plaintext even when Character Card V2 sets use_regex: true.
  const parsed = parseStRegexKey(resolved);
  if (parsed.regex) {
    return parsed.regex.test(source.text) ? { key, resolvedKey: resolved, kind: 'regex' } : null;
  }
  if (parsed.error && diagnostics) {
    const seen = options.regexDiagnosticsSeen, id = `${options.entryId ?? ''}\u0000${key}`;
    if (!seen?.has(id)) {
      seen?.add(id);
      diagnostics.push({ entryId: options.entryId ?? null, key, wrapped: true, message: parsed.error.message });
    }
  }
  const haystack = options.caseSensitive ? source.text : (source.folded ??= source.text.toLowerCase());
  const needle = options.caseSensitive ? resolved : resolved.toLowerCase();
  const matches = options.wholeWords && needle.split(/\s+/).length === 1
    ? new RegExp(`(?:^|\\W)(${escapeRegex(needle)})(?:$|\\W)`).test(haystack)
    : haystack.includes(needle);
  return matches ? { key, resolvedKey: resolved, kind: 'text' } : null;
}

// ST 1.19.0 checkWorldInfo expands a key for activation. WorldInfoBuffer.getScore
// tests the original key, including duplicates, against that very same buffer.
function matchKeys(keys, source, options, macros, grouped) {
  const hits = [];
  let score = 0;
  for (const key of keys) {
    if (typeof key !== 'string') throw error('ST_WORLDBOOK_KEY', '关键词必须为文本');
    const resolved = macroText(key, macros).trim();
    // Only the activation pattern is diagnostic: /{{user}}/u can be valid
    // after expansion even when the unexpanded score key is plain text.
    const hit = resolved && matchKey(key, resolved, source, options, options.regexDiagnostics);
    if (hit) hits.push(hit);
    const scored = grouped && key !== resolved ? matchKey(key, key, source, options) : hit;
    if (scored) score++;
  }
  return { hits, score };
}

function field(entry, ext, extended, aliases, inherited) {
  if (own(ext, extended)) return ext[extended] ?? inherited;
  for (const key of aliases) if (own(entry, key)) return entry[key] ?? inherited;
  return inherited;
}

/** Reuse the original carrier-format discriminator; top-level groups are categories there. */
export function hasCategoricalWorldbookGroups(source) {
  return Object.keys(source.extensions ?? {}).some(key => {
    const [namespace, family] = key.split('_', 2);
    return namespace === 'rp' && family === 'hub';
  });
}

/** Normalize upstream categorical-export scan_depth:0 bug to inherit global scanDepth; pure ST scanDepth:0 stays untouched. */
export function normalizeCategoricalWorldbook(worldbook, source) {
  if (!worldbook || !hasCategoricalWorldbookGroups(source)) return worldbook;
  worldbook.groupIsCategory = true;
  const importNormalizations = Array.isArray(worldbook.importNormalizations) ? [...worldbook.importNormalizations] : [];
  const inheritScanDepth = (value, sourcePath) => {
    for (const key of ['scan_depth', 'scanDepth']) if (value?.[key] === 0) {
      value[key] = null;
      importNormalizations.push({
        sourcePath: `${sourcePath}.${key}`,
        originalValue: 0,
        normalizedValue: null,
        reason: 'upstream-workshop-scan-depth-export-bug',
      });
    }
  };
  inheritScanDepth(worldbook, 'character_book');
  const entries = Array.isArray(worldbook.entries)
    ? worldbook.entries.map((entry, index) => [index, entry])
    : Object.entries(worldbook.entries ?? {});
  for (const [index, entry] of entries) {
    inheritScanDepth(entry, `character_book.entries[${index}]`);
    inheritScanDepth(entry?.extensions, `character_book.entries[${index}].extensions`);
  }
  if (importNormalizations.length) worldbook.importNormalizations = importNormalizations;
  return worldbook;
}

export function stWorldbookGroup(entry, book) {
  return book.groupIsCategory && !own(entry.extensions, 'group') ? '' : field(entry, entry.extensions ?? {}, 'group', ['group'], '');
}

function assertSupported(entry, ext, id, probabilityGroupConsumer, book) {
  const probability = field(entry, ext, 'probability', ['probability'], 100);
  const probabilistic = field(entry, ext, 'useProbability', ['useProbability', 'use_probability'], true);
  const unsupported = [];
  if (!probabilityGroupConsumer && probabilistic && probability !== 100) unsupported.push('probability');
  if (!probabilityGroupConsumer && stWorldbookGroup(entry, book)) unsupported.push('group');
  for (const [name, aliases] of [
    ['vectorized', ['vectorized']], ['sticky', ['sticky']],
    ['cooldown', ['cooldown']],
  ]) if (field(entry, ext, name, aliases, false) && !(probabilityGroupConsumer && ['cooldown', 'sticky'].includes(name))) unsupported.push(name);
  if (unsupported.length) throw error('ST_WORLDBOOK_SHIM_REQUIRED', '命中条目需要额外世界书执行器', { entryId: id, unsupported });
}

/** Select only active entries; trace records why and which raw chat window was scanned. */
export function selectStWorldbook(book, messages, { characterFilterContext, characterFilters = true, scanDepth = 4, sourceBookScanDepth, caseSensitive = false, wholeWords = false, recursive: recursiveOption, maxRecursionSteps, macros = {}, selectProbabilityGroups, scanSources = [], activeStickyIds = new Set(), activeStickyIndexes, recursionTrace = [], regexDiagnostics = [], detectionTrace, contentForEntry, recursionContentForEntry, contentForMessage, globalScanData = {}, worldInfoBudget, entryCondition } = {}) {
  if (Array.isArray(book)) book = { entries: book };
  if (!book || !Array.isArray(book.entries) || !Array.isArray(messages) || messages.some(row => typeof row?.content !== 'string'))
    throw error('ST_WORLDBOOK_INPUT', '世界书需要 entries 和原始消息数组');
  if (contentForMessage !== undefined && typeof contentForMessage !== 'function')
    throw error('ST_WORLDBOOK_INPUT', '聊天扫描投影须为函数');
  if (selectProbabilityGroups !== undefined && typeof selectProbabilityGroups !== 'function')
    throw error('ST_WORLDBOOK_INPUT', '概率/竞争组消费者须为函数');
  if (!Array.isArray(scanSources) || scanSources.some(value => typeof value !== 'string'))
    throw error('ST_WORLDBOOK_INPUT', '额外世界书扫描源须为文本数组');
  const visible = messages.flatMap((row, index) => row.is_hidden === true ? [] : [{ row, index }]);
  const countTokens = worldInfoBudget?.countTokens ?? estimateStTokens;
  let budget;
  if (worldInfoBudget && worldInfoBudget.enabled !== false) {
    budget = Math.round((worldInfoBudget.budgetPercent ?? worldInfoBudget.world_info_budget ?? 25) * worldInfoBudget.maxContext / 100) || 1;
    const cap = worldInfoBudget.budgetCap ?? worldInfoBudget.world_info_budget_cap ?? 0;
    if (cap > 0 && budget > cap) budget = cap;
  }
  let budgetOverflowed = false, allActivatedText = '';
  const inheritedDepth = depthValue(firstSet(book.scan_depth, book.scanDepth, scanDepth, 4), '扫描深度');
  const externalDepth = sourceBookScanDepth === undefined ? inheritedDepth : depthValue(sourceBookScanDepth, '外部扫描深度');
  const recursive = Boolean(book.recursive_scanning ?? book.recursiveScanning ?? recursiveOption ?? false);
  if (recursive && !selectProbabilityGroups)
    throw error('ST_WORLDBOOK_SHIM_REQUIRED', '递归世界书需要递归执行器', { unsupported: ['recursive_scanning'] });
  const activated = [], examined = new Set(), recursionSourceIds = [];
  // ST treats each injection and each recursion pass as a separate scan segment.
  const joiner = '\n\x01', scanSegments = [...scanSources];
  // In the ST session a repeated author id does not make two rows one candidate.
  const stickyAt = (id, index) => activeStickyIndexes ? activeStickyIndexes.has(index) : activeStickyIds.has(id);
  const activationPriority = (a, b) => Number(stickyAt(b.id, b.index)) - Number(stickyAt(a.id, a.index)) ||
    b.order - a.order || a.index - b.index;
  const maximum = book.max_recursion_steps ?? book.maxRecursionSteps ?? maxRecursionSteps ?? 0;
  const regexDiagnosticsSeen = new Set();
  // Adapted from SillyTavern contributors, checkWorldInfo (AGPL-3.0).
  // Delay values are tiers, not loop counts. See NOTICE.md and LICENSE.upstream.
  const filtered = new Map();
  for (const [index, entry] of book.entries.entries()) {
    if (entry.enabled === false || entry.disabled || entry.disable) continue;
    const reason = characterFilters && characterFilterReason(entry, characterFilterContext);
    if (reason) {
      filtered.set(index, reason);
      recursionTrace.push(characterFilterTrace(entry, index, reason));
    } else if (entryCondition?.(entry, index) === false) {
      filtered.set(index, 'prompt-condition-false');
      recursionTrace.push({ source: 'author-rule', entryId: entry.id ?? index, entryIndex: index,
        reason: 'prompt-condition-false', disposition: 'prompt-condition-rejected', messageIndex: null });
    }
  }
  const delayLevels = [...new Set(book.entries.map((entry, index) => !filtered.has(index) && field(entry, entry.extensions ?? {},
    'delay_until_recursion', ['delayUntilRecursion', 'delay_until_recursion'], false)).filter(Boolean)
    .map(value => value === true ? 1 : value))].sort((a, b) => a - b);
  let currentDelayLevel = delayLevels.shift() ?? 0;
  let iteration = 0;
  while (true) {
    const buffers = new Map(), selected = [];
    for (const [index, entry] of book.entries.entries()) {
      const ext = entry.extensions ?? {}, id = entry.id ?? index;
      const disabled = entry.enabled === false || entry.disabled || entry.disable || filtered.has(index);
      const defaultDepth = entry.sourceBook === undefined ? inheritedDepth : externalDepth;
      const rawScan = field(entry, ext, 'scan_depth', ['scanDepth', 'scan_depth'], firstSet(ext.scanDepth, defaultDepth));
      const scan = disabled ? (isUnsetDepth(rawScan) ? defaultDepth : rawScan) : depthValue(rawScan, '条目扫描深度', defaultDepth);
      const detection = detectionTrace && { entryId: id, entryIndex: index, recursionIteration: iteration, scanDepth: scan,
        scannedMessageIds: [], matchedKeys: [], reason: filtered.get(index) ?? 'disabled' };
      if (detection) detectionTrace.push(detection);
      if (disabled) continue;
      const activationDelay = field(entry, ext, 'delay', ['delay'], 0);
      if (!Number.isSafeInteger(activationDelay) || activationDelay < 0)
        throw error('ST_WORLDBOOK_SELECTION_INPUT', '条目delay须为非负整数', { entryId: id });
      if (messages.length < activationDelay) {
        recursionTrace.push({ source: 'author-rule', entryId: id, entryIndex: index, reason: 'delay',
          disposition: 'delay-rejected', messageIndex: null, delaySelection: { delay: activationDelay, messageCount: messages.length } });
        continue;
      }
      const sticky = stickyAt(id, index);
      if (examined.has(activeStickyIndexes ? index : id)) continue;
      const delay = field(entry, ext, 'delay_until_recursion', ['delayUntilRecursion', 'delay_until_recursion'], false);
      const recursionDelay = delay ? { requestedLevel: delay === true ? 1 : delay, currentLevel: currentDelayLevel,
        scanState: iteration ? 'recursion' : 'initial' } : null;
      if (delay && !sticky && (!iteration || delay > currentDelayLevel)) {
        recursionTrace.push({ source: 'author-rule', entryId: id, entryIndex: index, recursionIteration: iteration,
          recursionDelay, reason: 'delay-until-recursion', disposition: 'recursion-delayed', messageIndex: null });
        continue;
      }
      if (iteration && recursive && !sticky && field(entry, ext, 'exclude_recursion', ['excludeRecursion'], false)) continue;
      const options = {
        caseSensitive: field(entry, ext, 'case_sensitive', ['caseSensitive', 'case_sensitive'], book.case_sensitive ?? book.caseSensitive ?? caseSensitive),
        wholeWords: field(entry, ext, 'match_whole_words', ['matchWholeWords', 'match_whole_words'], book.match_whole_words ?? book.matchWholeWords ?? wholeWords),
        entryId: id,
        regexDiagnostics,
        regexDiagnosticsSeen,
      };
      if (!buffers.has(scan)) {
        const start = Math.max(0, visible.length - scan);
        const rows = visible.slice(start).reverse();
        const chatBuffer = scan === 0 ? '' : '\x01' + rows.map(({ row, index }) => {
          const text = contentForMessage ? contentForMessage(row, index) : row.content;
          if (typeof text !== 'string') throw error('ST_WORLDBOOK_INPUT', '聊天扫描投影须返回文本');
          return text.trim();
        }).join(joiner);
        const tail = scan === 0 || !scanSegments.length ? '' : joiner + scanSegments.join(joiner);
        buffers.set(scan, { buffer: chatBuffer, variants: new Map(), tail, start });
      }
      const { buffer: sharedBuffer, variants, tail, start } = buffers.get(scan);
      const additionalSources = scan === 0 ? [] : matchSources.filter(([extended, alias, source]) =>
        field(entry, ext, extended, [alias, extended], false) && globalScanData[source]).map(([, , source]) => source);
      const variant = additionalSources.join(',');
      if (!variants.has(variant)) variants.set(variant, {
        text: sharedBuffer + additionalSources.map(source => joiner + globalScanData[source]).join('') + tail,
      });
      const buffer = variants.get(variant);
      if (detection) { detection.scannedMessageIds = visible.slice(start).map(({ row }) => row.id ?? null); detection.reason = 'not-matched'; }
      const primaryKeys = entryKeyList(entry.keys ?? entry.key);
      const secondaryKeys = entryKeyList(entry.secondary_keys ?? entry.keysecondary);
      const grouped = stWorldbookGroup(entry, book);
      const primary = matchKeys(primaryKeys, buffer, options, macros, grouped);
      const secondary = matchKeys(secondaryKeys, buffer, options, macros, grouped);
      const scoreLogic = ext.selectiveLogic ?? entry.selectiveLogic ?? 0;
      const groupScore = !primaryKeys.length ? 0 : primary.score +
        (scoreLogic === 0 || scoreLogic === 3 && secondary.score === secondaryKeys.length ? secondary.score : 0);
      let matchedKeys = [], secondaryMatches = [], logic = null;
      if (!entry.constant && !sticky) {
        matchedKeys = primary.hits;
        if (detection) detection.matchedKeys = matchedKeys;
        if (!matchedKeys.length) continue;
        if (entry.selective && secondaryKeys.length) {
          logic = scoreLogic;
          if (![0, 1, 2, 3].includes(logic)) throw error('ST_WORLDBOOK_LOGIC', '副关键词逻辑无效', { entryId: id });
          secondaryMatches = secondary.hits;
          const any = secondaryMatches.length > 0, all = secondaryMatches.length === secondaryKeys.length;
          if (![any, !all, !any, all][logic]) continue;
        }
      }
      assertSupported(entry, ext, id, selectProbabilityGroups, book);
      if (detection) detection.reason = sticky ? 'sticky' : entry.constant ? 'constant' : 'keyword';
      const position = ext.position ?? entry.position;
      const positionDefaulted = position == null || typeof position === 'string' && position.trim() === '';
      const placement = positionDefaulted ? 'at_depth' : ['before_char', 'before', 0].includes(position) ? 'before_char'
        : ['after_char', 'after', 1].includes(position) ? 'after_char'
          : atDepth(position) ? 'at_depth'
            : ['assistant_top', 'system_top', 'user_top'].includes(position) ? position
              : [2, 'an_top'].includes(position) ? 'an_top' : [3, 'an_bottom', 'global_note'].includes(position) ? 'an_bottom'
                : [5, 'before_em'].includes(position) ? 'before_em' : [6, 'after_em'].includes(position) ? 'after_em' : null;
      if (!placement) throw error('ST_WORLDBOOK_SHIM_REQUIRED', '命中条目需要额外位置执行器', { entryId: id, unsupported: ['position'], position });
      const depth = positionDefaulted ? 0 : depthValue(insertionDepth(entry), '插入深度');
      const rawRole = ext.role ?? entry.role ?? 0;
      const role = typeof rawRole === 'string' ? rawRole : ['system', 'user', 'assistant'][rawRole];
      if (!['system', 'user', 'assistant'].includes(role)) throw error('ST_WORLDBOOK_ROLE', '条目消息角色无效', { entryId: id });
      const order = entry.insertion_order ?? entry.order ?? 100;
      if (!Number.isFinite(order)) throw error('ST_WORLDBOOK_ORDER', '条目插入顺序必须为数字', { entryId: id });
      const trace = { source: 'author-rule', entryId: id, entryIndex: index, reason: sticky ? 'sticky' : entry.constant ? 'constant' : 'keyword',
        matchedKeys, secondaryKeys: secondaryMatches, selectiveLogic: logic,
        scanDepth: scan, scannedMessageIndices: visible.slice(start).map(({ index }) => index),
        scannedMessageIds: visible.slice(start).map(({ row }) => row.id ?? null), placement,
        ...(additionalSources.length ? { scannedSources: additionalSources } : {}),
        requestedDepth: placement === 'at_depth' ? depth : null,
        actualDepth: placement === 'at_depth' ? Math.min(depth, messages.length) : null,
        ...(book.groupIsCategory && entry.group && !own(ext, 'group') ? { categoryGroup: entry.group } : {}),
        ...(iteration ? { recursionIteration: iteration, recursionSourceIds: scan === 0 ? [] : recursionSourceIds.slice() } : {}),
        ...(recursionDelay ? { recursionDelay } : {}),
        ...(positionDefaulted ? { positionDefaulted: true, originalPosition: position ?? null,
          positionDefaultReason: position == null ? 'missing' : 'empty' } : {}),
        ...(position === 'global_note' ? { originalPosition: position } : {}) };
      selected.push({ source: 'author-rule', id, index, content: contentForEntry ? contentForEntry(entry, index) : macroText(entry.content, macros), placement, depth, role, order, constant: !!entry.constant, trace,
        ...(placement === 'assistant_top' ? { title: entry.comment || 'Entry' } : {}) });
      Object.defineProperty(selected.at(-1), 'groupScore', { value: groupScore });
    }
    const ordered = selected.sort((a, b) => a.order - b.order || a.index - b.index);
    let newContent = '';
    const priorTokens = budget === undefined ? 0 : countTokens(allActivatedText);
    const ignoresBudget = row => field(book.entries[row.index], book.entries[row.index].extensions ?? {}, 'ignore_budget', ['ignoreBudget', 'ignore_budget'], false);
    const rejectBudget = (row, tokens) => {
      recursionTrace.push({ ...row.trace, reason: 'token-budget', disposition: 'budget-rejected', messageIndex: null,
        budgetSelection: { budget, tokens, overflowed: true, ignoreBudget: false } });
      return false;
    };
    // SillyTavern 1.19.0 checkWorldInfo: probability and budget share source priority;
    // overflow stops subsequent normal rolls, but ignoreBudget entries still pass.
    const budgetConsumer = budget === undefined ? undefined : {
      canProcess(row) {
        return !budgetOverflowed || ignoresBudget(row) || rejectBudget(row, priorTokens + countTokens(newContent));
      },
      accept(row) {
        newContent += `${row.content}\n`;
        const tokens = priorTokens + countTokens(newContent), ignoreBudget = !!ignoresBudget(row);
        if (!ignoreBudget && tokens >= budget) {
          budgetOverflowed = true;
          return rejectBudget(row, tokens);
        }
        row.trace = { ...row.trace, budgetSelection: { budget, tokens, overflowed: budgetOverflowed, ignoreBudget } };
        return true;
      },
    };
    // Losing a group draw is not a failed probability check. Only a scan
    // already warranted below may consider such an entry again.
    const reconsider = new Set();
    const chosen = selectProbabilityGroups ? selectProbabilityGroups(ordered, book, { activated, iteration, budgetConsumer, reconsider })
      : budgetConsumer ? ordered.slice().sort(activationPriority).filter(row => budgetConsumer.canProcess(row) && budgetConsumer.accept(row)) : ordered;
    for (const row of ordered) if (!reconsider.has(row)) examined.add(activeStickyIndexes ? row.index : row.id);
    activated.push(...chosen);
    if (maximum > 0 && iteration + 1 >= maximum) break;
    const recursionRows = chosen.filter(row => !field(book.entries[row.index], book.entries[row.index].extensions ?? {},
      'prevent_recursion', ['preventRecursion'], false));
    let continueRecursion = recursive && !budgetOverflowed && recursionRows.length > 0;
    if (!continueRecursion && delayLevels.length) {
      currentDelayLevel = delayLevels.shift();
      continueRecursion = true;
    }
    if (!continueRecursion) break;
    // The scan reads this pass in activation order, independently of final prompt placement.
    recursionRows.sort(activationPriority);
    for (const row of recursionRows) recursionSourceIds.push(row.id);
    const segment = recursionRows.map(row => recursionContentForEntry ? recursionContentForEntry(row) : row.content)
      .filter(Boolean).join('\n');
    if (segment) {
      scanSegments.push(segment);
      allActivatedText = segment + '\n' + allActivatedText;
    }
    iteration++;
  }
  return activated.sort((a, b) => a.order - b.order || a.index - b.index);
}

/** Assemble the prompt using original chat anchors, never the length after an insertion. */
export function insertStWorldbook(selected, { beforeCharacter = [], character = [], afterCharacter = [], examples = [], chat = [], afterChat = [], authorNote = {} } = {}) {
  const messages = [], trace = [], byAnchor = new Map(), chatIndices = [];
  const inject = row => {
    const messageIndex = messages.length;
    const notePlacement = ['an_top', 'an_bottom'].includes(row.placement);
    const depth = notePlacement ? authorNote.depth ?? 4 : row.depth;
    messages.push({ role: row.role, content: row.content, kind: 'worldbook', worldbookEntryId: row.id, source: row.source ?? 'author-rule' });
    trace.push({ ...row.trace, messageIndex, chatInsertionIndex: row.placement === 'at_depth' || notePlacement ? Math.max(0, chat.length - depth) : null,
      actualDepth: row.placement === 'at_depth' || notePlacement ? Math.min(depth, chat.length) : null,
      ...(notePlacement ? { authorNoteDepth: depth, sourcePosition: row.placement === 'an_top' ? 2 : 3 } : {}) });
  };
  const ordered = [...selected].filter(row => {
    if (row.content) return true;
    trace.push({ ...row.trace, disposition: 'not-injected', reason: 'empty-content', messageIndex: null });
    return false;
  }).sort((a, b) => a.order - b.order || a.index - b.index);
  ordered.filter(row => row.placement === 'system_top').forEach(inject);
  messages.push(...beforeCharacter);
  ordered.filter(row => row.placement === 'before_char').forEach(inject);
  messages.push(...character);
  ordered.filter(row => row.placement === 'after_char').forEach(inject);
  messages.push(...afterCharacter);
  ordered.filter(row => row.placement === 'before_em').forEach(inject);
  messages.push(...examples);
  ordered.filter(row => row.placement === 'after_em').forEach(inject);
  const userTop = ordered.filter(row => row.placement === 'user_top');
  const lastUserIndex = chat.findLastIndex(row => row.role === 'user');
  for (const row of ordered.filter(row => row.placement === 'at_depth')) {
    const anchor = Math.max(0, chat.length - row.depth);
    if (!byAnchor.has(anchor)) byAnchor.set(anchor, []);
    byAnchor.get(anchor).push(row);
  }
  for (let i = 0; i <= chat.length; i++) {
    if (i === Math.max(0, chat.length - (authorNote.depth ?? 4))) {
      const noteRows = ordered.filter(row => ['an_top', 'an_bottom'].includes(row.placement));
      if ((noteRows.length || authorNote.content) && authorNote.enabled !== false) {
        const noteRole = typeof authorNote.role === 'number' ? ['system', 'user', 'assistant'][authorNote.role] : authorNote.role ?? 'system';
        for (const row of noteRows.filter(row => row.placement === 'an_top')) inject({ ...row, role: noteRole });
        if (authorNote.content) messages.push({ role: noteRole, content: authorNote.content, kind: 'author_note' });
        for (const row of noteRows.filter(row => row.placement === 'an_bottom')) inject({ ...row, role: noteRole });
      } else for (const row of noteRows) trace.push({ ...row.trace, messageIndex: null, disposition: 'author-note-disabled' });
    }
    (byAnchor.get(i) ?? []).forEach(inject);
    if (i === lastUserIndex) for (const row of userTop) {
      inject({ ...row, role: 'user' });
      Object.assign(trace.at(-1), { targetMessageId: chat[i].id ?? null, sourcePosition: 'user_top',
        chatInsertionIndex: i, mode: 'before-existing-user' });
    }
    if (i < chat.length) { chatIndices[i] = messages.length; messages.push({ ...chat[i] }); }
  }
  if (lastUserIndex === -1) for (const row of userTop) trace.push({ ...row.trace, messageIndex: null,
    sourcePosition: 'user_top', disposition: 'no-user-not-injected' });
  const assistantTop = ordered.filter(row => row.placement === 'assistant_top');
  if (assistantTop.length) {
    const targetIndex = chat.findLastIndex(row => row.role === 'assistant'), target = chat[targetIndex];
    const messageIndex = targetIndex === -1 ? -1 : chatIndices[targetIndex];
    if (messageIndex !== -1) {
      const message = messages[messageIndex];
      message.content = assistantTop.map(row => `[${row.title}]\n${row.content}`).join('\n\n') + '\n\n' + message.content;
      message.worldbookEntryIds = [...(message.worldbookEntryIds ?? []), ...assistantTop.filter(row => row.content.trim()).map(row => row.id)];
    }
    for (const row of assistantTop) trace.push({ ...row.trace, messageIndex: messageIndex === -1 ? null : messageIndex,
      targetMessageId: target?.id ?? null, sourcePosition: 'assistant_top', mode: 'prefix-existing-assistant',
      disposition: messageIndex === -1 ? 'no-assistant-not-injected' : 'injected', chatInsertionIndex: null, actualDepth: null });
  }
  messages.push(...afterChat);
  return { messages, entries: ordered, trace, matched: ordered.length > 0 };
}

/** Consumer entry: one call selects, sorts and inserts all entries for this request. */
export function buildStWorldbookPrompt({ book, history, context = {}, ...options } = {}) {
  const recursionTrace = [];
  const selected = selectStWorldbook(book, history, { ...options, recursionTrace });
  const result = insertStWorldbook(selected, { ...context, chat: context.chat ?? history });
  result.trace.push(...recursionTrace);
  return result;
}

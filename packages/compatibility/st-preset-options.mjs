// 只读参考 SillyTavern contributors，1.19.0 PromptManager.js / openai.js（AGPL-3.0）。
// 本模块适配现有消息装配接口；完整许可沿 st-compat/worldbook/LICENSE.upstream 供应。
import { isWorkshopSource } from './clean-room-runtime-family.mjs';

export function stPromptOrder(preset) {
  const groups = preset.prompt_order;
  if (!Array.isArray(groups) || !groups.length) return;
  if (groups[0]?.identifier) return groups;
  return (groups.find(row => String(row?.character_id) === '100001') ?? groups[0])?.order;
}

// PromptManager.getPromptById selects the first definition. Order entries are
// separate references and may enable the same definition more than once.
export function stPromptDefinitions(prompts) {
  const definitions = new Map();
  for (const prompt of prompts) {
    if (!definitions.has(prompt.identifier)) definitions.set(prompt.identifier, prompt);
  }
  return definitions;
}

// ST openai.js prepares these materials separately, after PromptManager has
// filtered the ordered prompts. A missed trigger drops the custom placement,
// not the material. Never invent a marker absent from the imported layout.
const systemMaterials = ['worldInfoBefore', 'worldInfoAfter', 'charDescription', 'charPersonality', 'scenario', 'personaDescription'];

function promptRows(order, definitions, generationType) {
  const rows = [], unplaced = new Set();
  const type = generationType === undefined ? undefined : String(generationType || 'normal').toLowerCase().trim();
  for (const { identifier, enabled } of order) {
    const prompt = definitions.get(identifier);
    if (!prompt) continue;
    if (type === undefined) {
      if (enabled === true) rows.push(prompt);
      continue;
    }
    const triggers = prompt.injection_trigger;
    if (enabled === true && (!Array.isArray(triggers) || !triggers.length || triggers.includes(type))) {
      rows.push(prompt);
    } else if (identifier === 'main') {
      // The empty anchor can take a character override only if enabled.
      rows.push({ ...prompt, content: '', forbid_overrides: enabled !== true || prompt.forbid_overrides });
    } else if (enabled === true && systemMaterials.includes(identifier)) {
      unplaced.add(identifier);
    }
  }
  for (const identifier of systemMaterials) {
    if (unplaced.has(identifier)) rows.push({ identifier, role: 'system', marker: true });
  }
  return rows;
}

export function stPresetPromptContent(row, data) {
  if (row.forbid_overrides !== true) {
    if (row.identifier === 'main' && data.system_prompt) return data.system_prompt;
    if (row.identifier === 'jailbreak' && data.post_history_instructions) return data.post_history_instructions;
  }
  return row.content ?? '';
}

export function stPresetOptions(value, { generationType } = {}) {
  const preset = value?.preset ?? value;
  if (!preset) return {};
  const explicit = value?.preset ? { ...preset.generation, ...value.generation } : preset.generation ?? {};
  const settings = preset.world_info_settings ?? {};
  const contextLength = explicit.contextLength ?? preset.contextLength ?? preset.openai_max_context;
  const maxOutputTokens = explicit.maxOutputTokens ?? preset.maxOutputTokens ?? preset.openai_max_tokens;
  const temperature = explicit.temperature ?? preset.temperature ?? preset.temp_openai;
  // The editors clear top_p by removing the original field. No second stored override.
  const topP = preset.top_p ?? undefined;
  const stream = explicit.stream ?? preset.stream ?? preset.stream_openai;
  const generation = Object.fromEntries(Object.entries({ temperature, topP, maxOutputTokens, stream }).filter(([, item]) => item !== undefined));
  const contextBudget = contextLength === undefined ? undefined : { maxContext: contextLength, ...(maxOutputTokens === undefined ? {} : { maxOutputTokens }) };
  const budgetPercent = settings.world_info_budget ?? preset.world_info_budget;
  const budgetCap = settings.world_info_budget_cap ?? preset.world_info_budget_cap;
  const worldInfoBudget = contextLength === undefined && budgetPercent === undefined && budgetCap === undefined ? undefined
    : { ...(contextLength === undefined ? {} : { maxContext: contextLength }), budgetPercent: budgetPercent ?? 25,
      ...(budgetCap === undefined ? {} : { budgetCap }) };
  const order = Array.isArray(preset.prompts) && preset.prompts.length ? stPromptOrder(preset) : undefined;
  const definitions = Array.isArray(order) ? stPromptDefinitions(preset.prompts) : undefined;
  return { preset, generation, contextBudget, worldInfoBudget,
    scanDepth: explicit.scanDepth ?? preset.scanDepth ?? preset.scan_depth ?? settings.world_info_depth,
    caseSensitive: explicit.caseSensitive ?? preset.caseSensitive ?? preset.world_info_case_sensitive ?? settings.world_info_case_sensitive ?? settings.caseSensitive,
    wholeWords: explicit.wholeWords ?? explicit.matchWholeWords ?? preset.wholeWords ?? preset.matchWholeWords ?? preset.world_info_match_whole_words ?? settings.world_info_match_whole_words ?? settings.matchWholeWords,
    recursive: explicit.recursive ?? preset.recursive ?? preset.world_info_recursive ?? settings.world_info_recursive ?? settings.recursive,
    maxRecursionSteps: explicit.maxRecursionSteps ?? preset.maxRecursionSteps ?? preset.world_info_max_recursion_steps ?? settings.world_info_max_recursion_steps ?? settings.maxRecursionSteps,
    ...(definitions ? { prompts: promptRows(order, definitions, generationType) } : {}) };
}

const supplied = value => value != null && (typeof value !== 'string' || value.trim() !== '');

// Only a native setting actually present on this preset outranks an embedded header.
// The selector still owns entry overrides. Global rows retain their original fallback.
export function stActiveWorldbookSettings({ compiled, book, presetOptions, scanDepth, recursive }) {
  const original = compiled.original;
  const source = original?.data ?? original?.character ?? original;
  const settings = presetOptions.preset?.world_info_settings;
  const native = settings && compiled.family === 'st-card' && source?.character_book &&
    !source.extensions?.local_worldbook && !book.groupIsCategory && !isWorkshopSource(original);
  const fallback = [scanDepth, presetOptions.scanDepth, 4].find(supplied);
  const inherited = [book.scan_depth, book.scanDepth, fallback].find(supplied);
  const activeDepth = native && supplied(settings.world_info_depth);
  // Recursion traverses one graph; never change its switch for another bound book.
  const activeRecursion = native && typeof settings.world_info_recursive === 'boolean' &&
    !book.entries.some(entry => entry.sourceBook !== undefined);
  const header = book.recursive_scanning ?? book.recursiveScanning;
  const option = recursive ?? presetOptions.recursive;
  return { scanDepth: activeDepth ? fallback : inherited,
    recursive: Boolean(activeRecursion ? option : header ?? option),
    sourceBookScanDepth: activeDepth ? inherited : undefined };
}

export function assembleStPreset({ rows, defaultMessages, trace, data, personaDescription, window, panelMessage, bookSources = new Map() }) {
  const world = placement => trace.filter(row => row.placement === placement && Number.isInteger(row.messageIndex))
    .map(row => defaultMessages[row.messageIndex]);
  const worldBefore = [...world('system_top'), ...world('before_char')];
  const worldAfter = world('after_char');
  const examples = [...world('before_em'), ...defaultMessages.filter(row => row.kind === 'mes_example'), ...world('after_em')];
  const consumed = new Set([...worldBefore, ...worldAfter, ...examples]);
  const history = defaultMessages.filter(row => !consumed.has(row) && (row.id || row.kind === 'depth_prompt' || row.kind === 'author_note' || row.kind === 'worldbook'));
  // The temporary user slot follows history but never contributes to its depth.
  if (panelMessage) history.push(panelMessage);
  const block = (content, role, kind) => content ? [{ role, content, kind }] : [];
  const markerContent = {
    worldInfoBefore: worldBefore.map(row => row.content).join('\n'),
    worldInfoAfter: worldAfter.map(row => row.content).join('\n'),
    charDescription: data.description, charPersonality: data.personality,
    scenario: data.scenario, personaDescription,
  };
  const messages = [];
  // Keep provenance with the exact projected message, outside the writer's text.
  const asRole = (item, role) => {
    const copy = { ...item, role };
    if (bookSources.has(item)) bookSources.set(copy, bookSources.get(item));
    return copy;
  };
  const collectionMarker = row => ['chatHistory', 'dialogueExamples'].includes(row.identifier);
  for (const row of rows.filter(item => item.injection_position !== 1 || collectionMarker(item))) {
    const role = row.role ?? 'system';
    const kind = row.identifier;
    const marker = { worldInfoBefore: worldBefore, worldInfoAfter: worldAfter, dialogueExamples: examples, chatHistory: history,
      charDescription: block(data.description, role, 'description'), charPersonality: block(data.personality, role, 'personality'),
      scenario: block(data.scenario, role, 'scenario'), personaDescription: block(personaDescription, role, 'personaDescription') };
    if (kind === 'chatHistory') messages.push(...history);
    else if (kind === 'dialogueExamples') messages.push(...examples.map(item => asRole(item, 'system')));
    else if (Object.hasOwn(marker, kind)) messages.push(...marker[kind].map(item => asRole(item, role)));
    else messages.push(...block(row.content, role, kind));
  }
  messages.push(...defaultMessages.filter(row => ['variables', 'setting_boundary', 'provisional_entities'].includes(row.kind)));
  const groups = new Map();
  for (const row of rows.filter(item => item.injection_position === 1 && !collectionMarker(item))) {
    // 原生先将角色、世界书、人设正文填入 marker，再应用预设 role/depth/order。
    const content = Object.hasOwn(markerContent, row.identifier) ? markerContent[row.identifier] : row.content;
    if (!content) continue;
    const depth = row.injection_depth ?? 4, order = row.injection_order ?? 100, role = row.role ?? 'system';
    const key = `${depth}:${order}:${role}`;
    if (!groups.has(key)) groups.set(key, { depth, order, role, contents: [], ids: [], sources: [] });
    const group = groups.get(key);
    group.contents.push(content);
    const entries = row.identifier === 'worldInfoBefore' ? worldBefore : row.identifier === 'worldInfoAfter' ? worldAfter : [];
    for (const entry of entries) if (entry.content.trim()) {
      group.ids.push(entry.worldbookEntryId);
      group.sources.push(...(bookSources.get(entry) ?? []));
    }
  }
  // 原生按尾部深度计数；同深度、顺序、角色的提示合并，角色优先级沿原反向历史注入。
  const injections = [...groups.values()].sort((a, b) => b.depth - a.depth || a.order - b.order
    || ['assistant', 'user', 'system'].indexOf(a.role) - ['assistant', 'user', 'system'].indexOf(b.role));
  for (const group of injections) {
    const anchor = Math.max(0, window.length - group.depth);
    const index = anchor < window.length ? messages.findIndex(row => row.id === window[anchor].id)
      : window.length ? messages.findLastIndex(row => row.id === window.at(-1).id) + 1
      : panelMessage ? messages.indexOf(panelMessage) : messages.findIndex(row => row.kind === 'variables');
    const message = { role: group.role, content: group.contents.join('\n'), kind: 'preset_depth_prompt',
      ...(group.ids.length && { worldbookEntryIds: group.ids }) };
    if (group.sources.length) bookSources.set(message, group.sources);
    messages.splice(index < 0 ? messages.length : index, 0, message);
  }
  return messages;
}

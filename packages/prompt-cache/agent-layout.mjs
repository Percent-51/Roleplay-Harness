import { promptCacheConfig, stableStringify } from './prefix.mjs';
import { promptJson, promptJsonMessage } from './prompt-json.mjs';
import { dynamicPromptText, fixedWorldbookEntry } from '../agent-tavern-runtime/prompt-material.mjs';

/** Only the host's adjacent scene notice may cross the current input. No authored slot moves. */
export function alignLegacyWriterInput(request) {
  const { messages } = request;
  const index = messages.findIndex(row => row.id === 'current-input' && row.role === 'user');
  const chatAnchor = request.worldbookTrace?.some(row => row.messageIndex != null &&
    (row.placement === 'at_depth' || row.originalPosition === 'user_top' || row.originalPosition === 'assistant_top'));
  if (chatAnchor || index < 1 || index === messages.length - 1 || messages[index - 1].kind !== 'writer-context') {
    request.cache.writerLayout = 'author-position';
    return;
  }
  [messages[index - 1], messages[index]] = [messages[index], messages[index - 1]];
  for (const issue of request.assetProjection?.diagnostics ?? []) {
    if (issue.messageIndex === index) issue.messageIndex--;
    else if (issue.messageIndex === index - 1) issue.messageIndex++;
  }
  request.cache.writerLayout = 'input-before-context';
}

/** Reorder existing, already-authorized material. Disabled returns the original object. */
export function agentWriterLayout(request, { pack, session, recentTurns = session.turns.length, promptCache } = {}) {
  if (pack.stCompatibility || !promptCacheConfig(pack.promptCache ?? { enabled: true }, promptCache)) return request;
  const system = request.messages.find(message => message.role === 'system');
  const fixed = promptJson(system.content, value => value.format === pack.format && Array.isArray(value.characters) && Array.isArray(value.constantWorldbook));
  const { characters, constantWorldbook, ...world } = fixed.value;
  // Old standalone layout callers supplied a single unmarked user row. Never
  // choose between multiple authored rows by inspecting their JSON shape.
  const index = request.messages.findIndex(row => row.nativeWriterTail);
  if (index < 0 && request.messages.filter(row => row.role === 'user').length !== 1) return request;
  const dynamic = index >= 0 ? { index, value: JSON.parse(request.messages[index].content) }
    : promptJsonMessage(request.messages, 'user', value => Object.hasOwn(value, 'authoritativeState') && Array.isArray(value.recentTurns));
  const continuation = request.messages.slice(dynamic.index + 1);
  const { recentTurns: history, opening, ...tail } = dynamic.value;
  const rules = (system.content.slice(0, fixed.start) + system.content.slice(fixed.end)).split('\n').filter(line => line.length);
  const content = [...rules, stableStringify(world), stableStringify({ constantWorldbook }),
    stableStringify({ characters })].join('\n');
  const authored = request.messages.slice(0, dynamic.index).filter(message => message !== system);
  const fixedIds = new Set(pack.worldbook.filter(fixedWorldbookEntry).map(row => row.id));
  const fixedMessages = authored.filter(message => fixedIds.has(message.worldbookEntryId));
  const changing = authored.filter(message => !fixedMessages.includes(message));
  const turns = session.turns.slice(-recentTurns);
  const messages = [{ role: 'system', content },
    ...fixedMessages,
    ...(!session.turns.length || recentTurns > 0 && session.turns.length <= recentTurns
      ? [{ role: 'assistant', content: session.opening }] : []),
    ...history.flatMap((row, index) => [{ role: 'user', id: turns[index].id + ':player', content: row.input }, { role: 'assistant', content: row.text,
      historyTurnId: turns[index].id }]),
    ...changing, { ...request.messages[dynamic.index], content: JSON.stringify(tail) }, ...continuation];
  // Lore messages survive by identity; opening and history change their positions.
  const positions = new Map(messages.map((message, index) => [message, index]));
  for (const row of new Set([...(request.worldbookTrace ?? []), ...(request.settingInjectionTrace ?? [])])) {
    if (!Number.isSafeInteger(row.messageIndex)) continue;
    const message = request.messages[row.messageIndex];
    if (positions.has(message)) row.messageIndex = positions.get(message);
  }
  const staticPrefixBytes = Buffer.byteLength(content), dynamicBytes = messages.slice(1)
    .reduce((sum, row) => sum + Buffer.byteLength(row.content), 0);
  return { ...request, messages, cache: { ...request.cache, staticPrefixBytes, dynamicBytes,
    staticShare: staticPrefixBytes / (staticPrefixBytes + dynamicBytes) } };
}

export function agentSettlementLayout(request, { pack, promptCache, sourceMaterial, originalVariableRules, budgetedAuthorRules } = {}) {
  // Only the AT producer supplies the unexpanded source. Other callers retain the opt-in layout API.
  const native = sourceMaterial && pack.promptCache === undefined && promptCache === undefined;
  if (!native && !promptCacheConfig(pack.promptCache, promptCache)) return request;
  const { value } = promptJsonMessage(request.messages, 'user', row => Object.hasOwn(row, 'stateSchema') && Object.hasOwn(row, 'authoritativeState'));
  const system = request.messages.find(message => message.role === 'system');
  const fixed = {}, mixed = {}, tail = { ...value };
  // Check source values before expansion: a projected floor number looks just like a literal.
  // A mixed declaration stays intact, including the field-to-source mapping and conditions.
  for (const key of ['stateSchema', 'storyMode', 'originalStateProtocol', 'variableSchema', 'declaredFormulaRules',
    'formulaEventFields', 'cardUndeclaredFormulas', 'directorMode', 'publicLoreDirectory', 'stateFieldRules']) {
    if (!Object.hasOwn(tail, key)) continue;
    if (dynamicPromptText(JSON.stringify(sourceMaterial?.[key] ?? tail[key]))) continue;
    fixed[key] = tail[key];
    delete tail[key];
  }
  const rules = budgetedAuthorRules ?? value.originalVariableRules ?? originalVariableRules;
  if (rules) {
    const sources = sourceMaterial?.originalVariableRules;
    if (value.originalVariableRulesBudget?.truncated || (!sources && value.dynamicOriginalVariableRules?.length)) {
      tail.originalVariableRules = rules;
    } else {
      // Only complete lists have the producer's source order. Never split a condition from its action.
      const stable = [], changing = [];
      for (const [i, rule] of rules.entries()) {
        const dynamic = dynamicPromptText(JSON.stringify(sources?.[i] ?? rule));
        (dynamic ? changing : stable).push(rule);
      }
      if (changing.length) mixed.originalVariableRules = [...stable, ...changing];
      else fixed.originalVariableRules = stable;
      delete tail.originalVariableRules;
    }
  }
  if (native) return { ...request, messages: [system, { role: 'user', content: JSON.stringify({ ...fixed, ...mixed, ...tail }) }] };
  if (tail.dynamicOriginalVariableRules?.length)
    tail.dynamicOriginalVariableRulesInstruction = 'dynamicOriginalVariableRules是原规则中动态宏的本轮展开，按对应entryId读取，同时核对source和title，不重复执行。';
  return { ...request, messages: [{ ...system, content: system.content + '\n' + stableStringify(fixed) },
    { role: 'user', content: JSON.stringify({ ...mixed, ...tail }) }] };
}

/** 继承槽超窗后，只有需要重新选材的声明退回本轮 JSON。协议和其余固定字段保持原样。 */
export function reclaimSettlementDeclarations(system, payload) {
  const boundary = system.content.lastIndexOf('\n');
  if (boundary < 0 || system.content[boundary + 1] !== '{') return;
  const fixed = JSON.parse(system.content.slice(boundary + 1));
  for (const key of ['originalVariableRules', 'stateFieldRules', 'publicLoreDirectory']) {
    if (!Object.hasOwn(fixed, key)) continue;
    payload[key] = fixed[key];
    delete fixed[key];
  }
  system.content = system.content.slice(0, boundary + 1) + stableStringify(fixed);
}

export function agentInquiryLayout(request, { pack, promptCache } = {}) {
  if (!promptCacheConfig(pack.promptCache, promptCache)) return request;
  const { value } = promptJsonMessage(request.messages, 'user', row => Object.hasOwn(row, 'actor') && Object.hasOwn(row, 'knownWorldbook') && Object.hasOwn(row, 'inquiry'));
  const system = request.messages.find(message => message.role === 'system');
  const { actor, knownWorldbook, inquiry } = value;
  return { ...request, messages: [{ ...system, content: system.content + '\n'
    + stableStringify({ knownWorldbook }) + '\n' + stableStringify({ actor }) },
  { role: 'user', content: JSON.stringify({ inquiry }) }] };
}

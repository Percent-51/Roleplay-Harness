import { createStShellSession } from '../compatibility/st-shell-session.mjs';
import { stActiveWorldbookSettings, stPresetOptions, stPresetPromptContent } from '../compatibility/st-preset-options.mjs';
import { quickCheck, proveHistory, compareDelivery, blockedDelivery, capabilityDiff } from './workshop-precheck.mjs';

// makeRequest is private. Stop at the first permission boundary after lastRequest
// is sealed. This disposable session has neither a transport nor a persistence port.
async function assemble(options, text) {
  const stop = Symbol('assembled');
  const forbidden = () => { throw new Error('预检不得进入生成或提交'); };
  const session = createStShellSession({ ...options, model: { generate: forbidden }, commit: forbidden,
    projectState: ({ state }) => state,
    assertAccess(binding) {
      if (binding.capability === 'model.generate') throw stop;
      return options.assertAccess(binding);
    } });
  try { await session.send(text); }
  catch (error) {
    if (error !== stop) throw error;
    return session.lastRequest();
  } finally { await session.close(); }
  throw new Error('预检未在组包后停止');
}

function project(request, recursive, differences) {
  const selected = new Map(request.worldbook.map(row => [row.index, row]));
  const hits = [], omitted = [];
  for (const { entryIndex, messageIndex } of request.worldbookDelivery) {
    const row = selected.get(entryIndex);
    if (!row) continue; // The same row can be placed at multiple preset slots.
    const { id, trace } = row;
    hits.push({ id: String(id), entryIndex, messageIndex, reason: trace.reason,
      recursionIteration: trace.recursionIteration ?? 0, scanDepth: trace.scanDepth });
    selected.delete(entryIndex);
  }
  for (const [entryIndex, row] of selected) omitted.push({ id: String(row.id), entryIndex, reason: 'selected-not-in-packet' });
  const traces = request.worldbookTrace ?? [];
  for (const row of traces) if (row.disposition === 'budget-rejected')
    omitted.push({ id: String(row.entryId), entryIndex: row.entryIndex, reason: row.reason, budget: row.budgetSelection });
  const context = request.contextBudget;
  if (context?.droppedMessageIds.length) differences.push({ kind: 'context-window', cause: 'budget', evidence: 'dropped-message-ids' });
  const worldbookLimit = traces.find(row => row.budgetSelection)?.budgetSelection.budget;
  return { hits, omitted, recursive, budget: context || worldbookLimit != null ? { context, worldbookLimit } : null };
}

export async function compareSt(input, { compiled, initialSnapshot, bindings, states, templatesEnabled }) {
  const { book, revision } = await bindings.worldbookFor();
  const stPreset = await bindings.stPresetFor(), preset = stPresetOptions(stPreset, { generationType: 'normal' });
  const history = initialSnapshot.messages.filter(row => !row.is_hidden);
  const quick = quickCheck(book.entries, history.map(row => row.content), input.text, { includeEntryIndex: true });
  const seen = new Set(), repeatedIds = new Set();
  for (const [index, entry] of book.entries.entries()) {
    const id = String(entry.id ?? index);
    if (seen.has(id)) repeatedIds.add(id);
    seen.add(id);
  }
  const differences = [], pending = compiled.pendingRuntime ?? {};
  const capability = key => differences.push(capabilityDiff(key, states[key] ?? 'unsupported'));
  if (pending.remoteScriptDomains?.length || states.remote_script !== 'unsupported') capability('remote_script');
  if (pending.rollPool) capability('script.rollPool');
  if (compiled.mvuSubmitUpdate?.declared && states['mvu.submit_update'] !== 'allowed') capability('mvu.submit_update');
  if (pending.scriptDiagnostics?.some(row => row.enabled)) {
    capability('script.events');
    if (pending.scriptDiagnostics.some(row => row.enabled && row.dependencies.includes('model'))) capability('generateRaw');
  }
  if (pending.openingScript || compiled.authorScripts?.present) capability('card_iframe');
  const data = compiled.card.data;
  const externalHistory = bindings.readExternalHistory?.();
  if (!templatesEnabled && [data.description, data.scenario, data.system_prompt, data.first_mes, data.personality,
    data.mes_example, data.post_history_instructions, data.extensions?.depth_prompt?.prompt,
    !externalHistory?.authorNote ? initialSnapshot.authorNote?.content : undefined,
    ...book.entries.map(row => row.content), ...(preset.prompts ?? []).map(row => stPresetPromptContent(row, data))]
    .some(value => value?.includes('<%')))
    differences.push({ ...capabilityDiff('card_iframe', states.card_iframe), kind: 'template', evidence: 'ejs-disabled' });
  const [persona, globalRegex, allowCardRegex, instruction] = await Promise.all([bindings.personaFor(),
    bindings.globalRegexFor(), bindings.allowCardRegex(), bindings.writingInstructionFor?.()]);
  const options = { compiled, scope: input.scope, initialSnapshot, now: new Date(), stPreset,
    assertAccess: bindings.assertAccess, definitionRevision: bindings.definitionRevision,
    readExternalHistory: () => externalHistory,
    userName: bindings.userName, personaDescription: bindings.personaDescription, personaFor: () => persona,
    globalRegex, allowCardRegex, writingInstructionFor: () => instruction,
    worldbookFor: () => ({ book, revision }),
    // A selected EJS block is an explicit boundary, never raw text presented as an evaluated result.
    ...(templatesEnabled && { ejsRenderer: { render() {
      throw Object.assign(new Error('动态模板需要隔离试玩'), { code: 'ST_EJS_DYNAMIC' });
    } } }) };
  const { recursive, scanDepth } = stActiveWorldbookSettings({ compiled, book, presetOptions: preset });
  let request;
  try { request = await assemble(options, input.text); }
  catch (error) { return compareDelivery(input, quick, blockedDelivery(error, differences), differences, undefined, repeatedIds); }
  const result = project(request, recursive, differences);
  const retained = new Set(request.messages.map(row => row.id));
  result.history = { historyMessages: history.length, retained: history.filter(row => retained.has(row.id)).length, scanDepth };
  const proof = await proveHistory(quick, result, book, async extended => {
    const probe = await assemble({ ...options, worldbookFor: () => ({ book: extended, revision }) }, input.text);
    return project(probe, recursive, []).hits;
  });
  return compareDelivery(input, quick, result, differences, proof, repeatedIds);
}

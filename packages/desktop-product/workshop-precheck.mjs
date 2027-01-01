// Use the workbench's actual default simulation, not a second host-side matcher.
import { simulateWorldbookTriggers } from '../compatibility/workshop-worldbook-simulator.mjs';
import { workshopWorldbookUiEntry } from '../client/v17-desktop-ui/workshop-session.mjs';
import { writerLoreContext } from '../agent-tavern-runtime/setting-injection.mjs';
import { activeHelperScripts } from '../agent-tavern-runtime/helper-read-projection.mjs';
import { originalCardTemplates } from '../agent-tavern-runtime/original-card-ui.mjs';
import { savedMessages } from '../agent-tavern-runtime/message-history.mjs';
import { authorAssetSpans } from '../compatibility/html-author-panels.mjs';
import { parseDisplayAttributes } from '../compatibility/play-display-regex.mjs';

export function quickCheck(entries, history, text, { includeEntryIndex = false } = {}) {
  const sampleText = [...history, text].join('\n');
  const result = simulateWorldbookTriggers({ entries: entries.map(workshopWorldbookUiEntry), sampleText, maxDisplay: entries.length, includeEntryIndex });
  const hits = [], overBudget = [];
  for (const { id, entryIndex, reason, tokens, withinBudget } of result.items)
    (withinBudget ? hits : overBudget).push({ id, ...(includeEntryIndex && { entryIndex }), reason, tokens });
  return { hits, overBudget, budgetTokens: result.budgetTokens, estimatedTokens: result.totalTokens,
    ...(includeEntryIndex && result.regexErrors.length && { invalidKeyIndexes: result.regexErrors.map(row => row.entryIndex) }),
    historyMessages: history.length, invalidKeys: result.regexErrors.map(row => row.entryId) };
}

export function capabilityDiff(capability, state) {
  return { kind: 'capability', capability, state, cause: ['needsApproval', 'denied'].includes(state)
    ? 'pending_capability' : 'execution_env', evidence: 'not-executed' };
}

// Replay only when a quick hit is unexplained. Keep settings, cursor, content and
// history fixed; change the search depth only, never the actual delivery report.
export async function proveHistory(quick, result, book, replay) {
  const indexed = quick.hits[0]?.entryIndex !== undefined;
  const key = indexed ? row => row.entryIndex : row => String(row.id);
  const missing = new Set(quick.hits.map(key));
  for (const row of [...result.hits, ...result.omitted]) missing.delete(key(row));
  if (!missing.size) return new Set();
  const entries = book.entries.map((row, index) => missing.has(indexed ? index : String(row.id ?? index))
    ? { ...row, extensions: { ...row.extensions, scan_depth: quick.historyMessages + 1 } } : row);
  try {
    const hits = await replay({ ...book, entries });
    return new Set(hits.map(key).filter(id => missing.has(id)));
  } catch (error) {
    // A newly reached dynamic block or excess budget limits the proof, not the real packet.
    result.history.probeBlocked = blockedDelivery(error, []).blocked;
    return new Set();
  }
}

export function compareDelivery(input, quick, authoritative, differences, historyProof = new Set(), repeatedIds) {
  const { scope, cardRevision, expectedRevision: revision } = input;
  const { hits, omitted, blocked } = authoritative;
  // ST compares positions; AT keeps its own runtime IDs. Only ambiguous labels need disambiguation.
  const key = repeatedIds ? row => row.entryIndex : row => row.id;
  const label = ({ id, entryIndex }) => repeatedIds?.has(id) ? { id, entryIndex } : { id };
  const byKey = rows => new Map(rows.map(row => [key(row), row]));
  const expected = byKey(quick.hits), actual = byKey(hits), withheld = byKey(omitted), over = byKey(quick.overBudget);
  const limit = authoritative.budget?.worldbookLimit ?? authoritative.budget?.injectionLayers?.physicalTokenLimit;
  if (limit != null && limit !== quick.budgetTokens) differences.push({ kind: 'limit', cause: 'budget',
    evidence: 'different-worldbook-limits', quick: quick.budgetTokens, authoritative: limit });
  for (const [i, id] of quick.invalidKeys.entries()) differences.push({ kind: 'quick',
    ...label({ id, entryIndex: quick.invalidKeyIndexes?.[i] }), cause: 'execution_env', evidence: 'invalid-key' });
  for (const row of over.values()) differences.push({ kind: 'quick-limit', ...label(row), cause: 'budget', evidence: 'estimate-over-budget' });
  for (const row of omitted) if (['token-budget', 'context-window-overflow'].includes(row.reason))
    differences.push({ kind: 'engine-limit', ...label(row), cause: 'budget', evidence: row.reason });
  if (!blocked) {
    for (const [id, row] of expected) {
      if (actual.has(id)) continue;
      const reason = withheld.get(id)?.reason;
      if (['token-budget', 'context-window-overflow'].includes(reason)) continue;
      const history = historyProof.has(id);
      const recursion = row.reason === 'recursion' && authoritative.recursive === false;
      differences.push({ kind: 'quick-only', ...label(row), cause: history ? 'history' : recursion ? 'recursive_depth' : 'execution_env',
        evidence: history ? 'matched-with-full-window' : recursion ? 'engine-recursion-disabled' : reason ?? 'not-selected-by-engine' });
    }
    for (const row of hits) if (!expected.has(key(row))) {
      const depth = row.recursionIteration ?? 0;
      differences.push({ kind: 'engine-only', ...label(row),
        cause: over.has(key(row)) ? 'budget' : depth > 1 ? 'recursive_depth' : 'execution_env',
        evidence: over.has(key(row)) ? 'quick-limit' : depth > 1 ? `recursion:${depth}` : row.reason });
    }
    // Compare relative positions only: an extra entry is not a reorder of the entire suffix.
    const left = quick.hits.filter(row => actual.has(key(row))), right = hits.filter(row => expected.has(key(row)));
    const index = left.findIndex((row, i) => !right[i] || key(row) !== key(right[i]));
    if (index !== -1 || left.length !== right.length) differences.push({ kind: 'order', cause: 'execution_env',
      evidence: 'insertion-vs-message-order', firstIndex: index < 0 ? left.length : index,
      quick: left.map(row => row.id), authoritative: right.map(row => row.id),
      ...(repeatedIds?.size && { quickIndexes: left.map(key), authoritativeIndexes: right.map(key) }) });
  }
  return { scope, cardRevision, revision, readOnly: true, matched: differences.length === 0, quick, authoritative, differences };
}

export function blockedDelivery(error, differences) {
  const code = error.code;
  const budget = ['ST_CONTEXT_BUDGET_EXCEEDED', 'CONTEXT_EXCEEDED', 'SETTING_CONTEXT_EXCEEDED'].includes(code);
  if (!budget && !code?.startsWith('ST_EJS_') && code !== 'ST_MVU_DENIED') throw error;
  differences.push({ kind: 'blocked', cause: budget ? 'budget' : code === 'ST_MVU_DENIED' ? 'pending_capability' : 'execution_env', evidence: code });
  return { blocked: code, hits: [], omitted: [], history: null, budget: budget ? {
    fixedTokens: error.fixedTokens, available: error.available, contextWindow: error.contextWindow } : null };
}

// Check the original display declarations, not the optional state protocol.
// The frame checks these author hooks before mounting. Do not run a program,
// include injected libraries, or mistake example markup for a live tag.
function panelNeedsFrame({ html, script }) {
  if (script.trim()) return true;
  let inert = 0;
  for (const { start, end } of authorAssetSpans(html)) {
    const tag = /^<(\/?)([\w:-]+)((?:[^"'<>]|"[^"]*"|'[^']*')*)>/.exec(html.slice(start, end));
    if (!tag) continue;
    const name = tag[2].toLowerCase();
    if (name === 'template') inert = tag[1] ? Math.max(0, inert - 1) : inert + 1;
    if (inert || tag[1]) continue;
    const attrs = new Map(parseDisplayAttributes(tag[3]));
    if (attrs.has('onclick') || name === 'iframe' && attrs.has('srcdoc')) return true;
    if (name !== 'script' || attrs.has('data-original-ui-library')) continue;
    const type = attrs.get('type');
    if (!type || /^(?:(?:text|application)\/(?:java|ecma)script|module)$/i.test(type)) return true;
  }
  return false;
}

export async function compareAt(input, pack, session, capabilities, inspect) {
  const { corpus } = writerLoreContext({ pack, session, recentTurns: 0 });
  const entries = corpus.lore.map(row => corpus.raw ? corpus.originals.get(row.id) :
    { ...row, comment: row.title, keys: row.keywords, content: row.text });
  const history = savedMessages(session, { textOnly: true, pending: false }).filter(row => row.command !== 'comment' && !row.is_hidden);
  const quick = quickCheck(entries, history.map(row => row.text), input.text);
  const differences = [];
  if (capabilities?.remoteScriptDomains.length) differences.push(capabilityDiff('remote_script', capabilities.states.remote_script));
  if (activeHelperScripts(pack).length || originalCardTemplates(pack).some(panelNeedsFrame))
    differences.push(capabilityDiff('card_iframe', capabilities?.states.card_iframe ?? 'unsupported'));
  if (pack.stCompatibility && (entries.some(row => row.content?.includes('<%')) || JSON.stringify(pack.characters).includes('<%') ||
      session.opening.includes('<%') || pack.stCompatibility.examples?.includes('<%') || pack.displayRules.some(row => row.replaceString?.includes('<%')))) differences.push({ kind: 'template', cause: 'execution_env', evidence: 'at-sandbox-template' });
  let result;
  try { result = await inspect(); }
  catch (error) { return compareDelivery(input, quick, blockedDelivery(error, differences), differences); }
  const { worldbook, contextSelection: window } = result;
  const traces = new Map(worldbook.trace.map(row => [row.entryId, row]));
  const hits = worldbook.hits.map(({ id, reason, messageIndex, estimatedTokens }) => ({ id: String(id), reason, messageIndex,
    estimatedTokens, recursionIteration: traces.get(id)?.recursionIteration ?? 0 }));
  const omitted = [...worldbook.deferred, ...worldbook.notDelivered].map(({ id, reason, disposition }) =>
    ({ id: String(id), reason, disposition }));
  if (window.historyOmitted || window.memoryOmitted) differences.push({ kind: 'window', evidence: window.reason,
    cause: window.reason === 'model-context-window' ? 'budget' : 'history' });
  const actual = { hits, omitted, history: window, budget: worldbook.budget };
  let proof;
  if (pack.stCompatibility && !pack.workshopSemantics?.enabled) {
    const book = pack.stCompatibility.worldbook;
    actual.recursive = Boolean(book.recursive_scanning ?? book.recursiveScanning);
    proof = await proveHistory(quick, actual, book, async extended => (await inspect(extended)).worldbook.hits);
  }
  return compareDelivery(input, quick, actual, differences, proof);
}

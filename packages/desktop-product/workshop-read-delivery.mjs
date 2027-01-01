import { estimateWorldBookTokens } from '../agent-tavern-runtime/vendor/dsh-worldbook-budget.mjs';
import { hostError } from './batch1-02-host-support.mjs';
import { estimateModelInput, estimateToolCallTokens, modelMessageRow } from './model-request-capacity.mjs';

function pagePrefix(page, chars, length) {
  const text = chars.slice(0, length).join('');
  const bytes = Buffer.byteLength(text);
  return { ...page, text, bytes, nextOffset: page.offset + bytes < page.totalBytes ? page.offset + bytes : null };
}

// A frequently cited rule may have a much larger reverse directory than
// body. Preserve the requested text before spending space on navigation.
function* worldbookFields(row) {
  const { referencedBy, revision, sourceRevision, batchBasis, total, entries, matched, updateCheck } = JSON.parse(row.content);
  yield { revision, sourceRevision, batchBasis, total, matched, referencedByCount: referencedBy?.length };
  if (updateCheck) {
    const { blocks, changedRoots, ...verdict } = updateCheck;
    yield { updateCheck: { ...verdict, blockCount: blocks?.length, changedRootCount: changedRoots?.length } };
    if (blocks) yield { updateCheck };
  }
  yield { entries };
}

// Keep locators usable even if the selected field contains a large object.
// A group that doesn't fit stays in the original spill, never an empty list.
function* stateFields(row) {
  const { revision, sourceRevision, sourceChanged, batchBasis, keys, ruleRefs, displayByKey, templateIssues, stateScope,
    authorProtocol, declaredFormulas, declaredOwners, supportsStatusBar, openingOverrides, opening, stateSchema, hud } = JSON.parse(row.content);
  yield { revision, sourceRevision, sourceChanged, batchBasis, keyCount: keys.length, ruleRefCount: ruleRefs?.length, stateScope };
  yield { keys };
  if (ruleRefs) yield { ruleRefs };
  yield { authorProtocol, declaredFormulas, declaredOwners, supportsStatusBar };
  if (opening) yield { opening };
  if (openingOverrides) yield { openingOverrides };
  if (displayByKey) yield { displayByKey, templateIssues };
  if (stateSchema) yield { stateSchema };
  if (hud) yield { hud };
}

// A check can contain a scan of the entire book for each example. Keep the
// verdict and the requested evidence separate from this lossless full report.
function* validationFields(row, batch) {
  const { passed, revision, technicalValidationId, submitTool, candidateState, issues, diagnostics, worldbook } = JSON.parse(row.content);
  yield { passed, revision, technicalValidationId, submitTool, issueCount: issues?.length, diagnosticCount: diagnostics?.length,
    candidateStateScope: candidateState?.stateScope };
  if (issues?.length) yield { issues };
  if (candidateState) yield { candidateState };
  if (!worldbook?.length) return;
  const call = batch.find(message => message.role === 'assistant')?.tool_calls?.find(item => item.id === row.tool_call_id);
  if (!call) return;
  const input = JSON.parse(call.function.arguments);
  const cases = (call.function.name === 'tool_invoke' ? input.args : input)?.worldbookCases;
  // A failed example can be absent from the trace. Never shift the following
  // results by one or use a duplicate title/ID to choose a different entry.
  if (cases?.length !== worldbook.length) return;
  const worldbookTargets = [];
  for (const [index, result] of worldbook.entries()) {
    const test = cases[index];
    if (test.name !== result.name) return;
    const matches = result.entries.filter(entry => entry.entryId === test.entryId);
    if (matches.length !== 1) return;
    const { entryId, entryIndex, injected, scanDepth, scannedMessageIds, matchedKeys } = matches[0];
    worldbookTargets.push({ name: result.name, entryId, entryIndex, injected, scanDepth, scannedMessageIds, matchedKeys });
  }
  yield { worldbookTargets };
}

// One trial can consume several model calls per turn. Its original replies
// and diagnostics stay at the same cursor even when only checks fit here.
function* trialFields(row) {
  const { isolated, mode, engine, sourceRevision, trialRecord, pendingChangesExcluded, opening, totals, stopped, rounds } = JSON.parse(row.content);
  yield { isolated, mode, engine, sourceRevision, trialRecord, pendingChangesExcluded, openingIndex: opening?.index,
    openingErrorCount: opening?.errors?.length, totals, stopped };
  yield { roundChecks: rounds.map(({ round, replyChars, settlement, injection, errors, leaks }) => ({
    round, replyChars, injectedCount: injection?.injectedCount ?? null,
    errorCount: errors?.length, leakCount: leaks?.length, settlement,
  })) };
  if (rounds.some(turn => turn.variables?.hud)) {
    yield { hudByRound: rounds.map(({ round, variables }) => ({ round, hud: variables?.hud })) };
  }
  if (rounds.some(turn => turn.display?.hudDifferences)) {
    yield { hudDifferencesByRound: rounds.map(({ round, display }) => ({ round, hudDifferences: display?.hudDifferences ?? [] })) };
  }
  if (rounds.some(turn => turn.settlementRules)) {
    yield { rulesByRound: rounds.map(({ round, injection, settlementRules }) => {
      const watched = new Set(settlementRules?.map(rule => rule.entryId));
      const reported = ids => injection?.exact && Array.isArray(ids) ? ids.filter(id => watched.has(id)) : null;
      return { round, injectedIds: reported(injection?.injectedIds),
        ...(injection?.retainedIds !== undefined && { retainedIds: reported(injection.retainedIds) }), settlementRules };
    }) };
    if (rounds.some(turn => turn.writerRequests)) {
      yield { ruleRequestsByRound: rounds.map(({ round, writerRequests, writerAdoption, settlementRequests }) =>
        ({ round, writerRequests, writerAdoption, settlementRequests })) };
    }
  }
}

// A completed read can be followed by an answer. A partial one must leave
// room for the next call on the same object, not the original discovery call.
function actionBudget(batch, reads, maxAutoOutputTokens) {
  const ceiling = maxAutoOutputTokens ?? Infinity;
  const calls = new Map();
  for (const row of batch) {
    if (row.role !== 'assistant') continue;
    for (const call of row.tool_calls ?? []) calls.set(call.id, call.function);
  }
  return (row, page) => {
    const id = row.tool_call_id;
    if (page && page.nextOffset !== null) {
      const input = { spillId: page.spillId, offset: page.nextOffset };
      if (page.limit !== undefined) input.limit = page.limit;
      const needed = estimateToolCallTokens({ id, name: 'read_spill', input });
      return needed > ceiling ? Infinity : needed;
    }
    const call = calls.get(id);
    const needed = estimateToolCallTokens({ id, name: call?.name ?? reads.get(row),
      input: call ? JSON.parse(call.arguments) : {} });
    return Math.min(needed, ceiling);
  };
}

// Per public run. Only successful bridge reads enter this table, never names
// supplied by the model, old conversation rows, SDK results or other handlers.
export function createWorkshopReadDelivery({ contextWindow, tools, spill, maxTokens, maxAutoOutputTokens, checkCurrent }) {
  if (!Number.isSafeInteger(contextWindow) || contextWindow < 1) return;
  // Compaction can replace a row with a history locator under the same call ID.
  // Never spill that locator as if it were the original content.
  const reads = new WeakMap();
  const barePointers = new WeakMap();
  const savedReads = new WeakMap();
  return {
    hasReads: false,
    record(row, name) { reads.set(row, name); this.hasReads = true; },
    async prepare(history, batch, reminder) {
      await checkCurrent();
      const messages = [...history, ...batch];
      const actions = new Map();
      const budget = maxTokens == null ? actionBudget(batch, reads, maxAutoOutputTokens) : null;
      if (budget) {
        for (const row of batch) {
          if (!reads.has(row)) continue;
          const page = reads.get(row) === 'read_spill' ? JSON.parse(row.content) : undefined;
          actions.set(row, budget(row, page));
        }
      }
      const fits = () => {
        let reserve = maxTokens ?? 1;
        for (const value of actions.values()) reserve = Math.max(reserve, value);
        const input = reminder ? [...messages, reminder] : messages;
        return estimateModelInput(input.map(modelMessageRow), tools) + reserve <= contextWindow;
      };
      if (fits()) return messages;

      // Previously delivered details can yield space to a new page without
      // spilling a pointer into another pointer or modifying a prior packet.
      let reduced = false;
      for (const [index, row] of history.entries()) {
        if (!barePointers.has(row)) continue;
        messages[index] = barePointers.get(row);
        reduced = true;
      }
      if (reduced && fits()) return messages;

      const reports = [];
      const finish = () => {
        // First reserve all tool receipts and continuation cursors. Only then
        // put back whole groups of evidence that still fit in this packet.
        for (const { index, row, pointer, fields } of reports) {
          const bare = messages[index];
          let value = pointer;
          for (const group of fields) {
            const previous = messages[index];
            const candidate = { ...value, ...group };
            messages[index] = { ...row, content: JSON.stringify(candidate) };
            if (fits()) {
              value = candidate;
              barePointers.set(messages[index], bare);
            } else {
              messages[index] = previous;
              if (value === pointer) break;
            }
          }
        }
        return messages;
      };

      // Replace whole receipts, not arbitrary fragments of the author's text.
      // Do not mutate the previous request (it may still be held for accounting).
      const candidates = [];
      for (const [index, row] of messages.entries()) {
        if (!reads.has(row)) continue;
        candidates.push({ index, row, name: reads.get(row), prior: index < history.length,
          cost: estimateWorldBookTokens(JSON.stringify(row.content)) });
      }
      candidates.sort((a, b) => Number(b.prior) - Number(a.prior) || b.cost - a.cost);
      const pages = [];
      for (const { index, row, name, prior, cost } of candidates) {
        let pointer;
        if (name === 'read_spill') {
          const page = JSON.parse(row.content);
          if (!prior) { pages.push({ index, row, page }); continue; }
          pointer = { spilled: true, spillId: page.spillId, offset: page.offset, bytes: page.bytes,
            retrievalHint: '已读页，按 spillId 和 offset 调用 read_spill 回查' };
        } else {
          // Repricing a warning must not create another spill of the same row.
          const saved = savedReads.get(row) ?? await spill.saveText({ content: row.content, suggestedName: name + '.json' });
          savedReads.set(row, saved);
          pointer = { spilled: true, spillId: saved.spillId, bytes: saved.bytes, encoding: 'utf-8-json',
            retrievalHint: saved.retrievalHint };
        }
        const content = JSON.stringify(pointer);
        if (estimateWorldBookTokens(JSON.stringify(content)) >= cost) continue;
        if (budget && !prior) {
          const next = budget(row, { spillId: pointer.spillId, nextOffset: 0 });
          if (!Number.isFinite(next)) continue;
          actions.set(row, next);
        }
        messages[index] = { ...row, content };
        if (!prior && name === 'read_at_state') reports.push({ index, row, pointer, fields: stateFields(row) });
        if (!prior && name === 'read_at_worldbook') reports.push({ index, row, pointer, fields: worldbookFields(row) });
        if (!prior && name === 'validate_card_tech') reports.push({ index, row, pointer, fields: validationFields(row, batch) });
        if (!prior && name === 'run_workshop_trial') reports.push({ index, row, pointer, fields: trialFields(row) });
        if (fits()) return finish();
      }

      // A requested continuation must make progress on the original byte cursor.
      // Keep every page represented before spending the remaining space.
      const resize = ({ index, row, page, chars }, length) => {
        const part = pagePrefix(page, chars, length);
        messages[index].content = JSON.stringify(part);
        if (budget) actions.set(row, budget(row, part));
      };
      const adjustable = [];
      for (const item of pages) {
        item.chars = Array.from(item.page.text);
        if (item.chars.length <= 1) continue;
        // Do not turn a complete last page into an unusable continuation
        // when a different page in this batch could be shortened instead.
        if (budget && !Number.isFinite(budget(item.row, pagePrefix(item.page, item.chars, 1)))) continue;
        messages[item.index] = { ...item.row };
        resize(item, 1);
        reads.set(messages[item.index], 'read_spill');
        adjustable.push(item);
      }
      if (!fits()) throw hostError('MODEL_OUTPUT_CAP_INVALID', '工坊上下文不足以保留工具回执和续读位置，请缩短历史或切换更大窗口。');
      for (const item of adjustable) {
        let low = 1, high = item.chars.length;
        // At EOF the continuation disappears, so test the full page separately.
        resize(item, high);
        if (fits()) continue;
        high--;
        while (low < high) {
          const mid = Math.ceil((low + high) / 2);
          resize(item, mid);
          if (fits()) low = mid;
          else high = mid - 1;
        }
        resize(item, low);
      }
      return finish();
    },
  };
}

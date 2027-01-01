import { memoryV2Error, memoryV2SourceKey } from './scope.mjs';
import { appendMemoryRecallPacket, createMemoryRecallPacket, memoryV2PartialCoverage } from './packet.mjs';
import { validateRecallBudget } from './budget.mjs';
import { addedRecallMessageBytes, recallEstimatorIdentity, assertRecallEstimatorIdentity } from './estimator.mjs';

const tokenCount = n => {
  if (!Number.isSafeInteger(n) || n < 0) throw memoryV2Error('MEMORY_V2_TOKENIZER', '本地tokenizer须返回准确非负整数');
  return n;
};
const estimatedCount = n => {
  if (!Number.isSafeInteger(n) || n < 0) throw memoryV2Error('MEMORY_V2_ESTIMATOR', '本地估计器须返回非负整数估计值');
  return n;
};

/** Full sources only; ordinary relations are atomic, explicit supplement envelopes permit partial selection. */
export async function selectBudgetedRecall({ scope, messages, groups, budget, countTokens, estimateTokens,
  boundEstimatorIdentity, messageFormat = 'text-append', signal, assertRemaining = () => {} }) {
  const bounds = validateRecallBudget(budget), estimated = bounds.budgetMode === 'estimated';
  const counter = estimated ? estimateTokens : countTokens, checkCount = estimated ? estimatedCount : tokenCount;
  const identity = estimated ? Object.freeze({ ...(boundEstimatorIdentity ?? recallEstimatorIdentity(counter)) }) : null;
  if (estimated) assertRecallEstimatorIdentity(counter, identity);
  const measurement = estimated ? { budgetMode: 'estimated', estimator: { ...identity } } : null;
  if (!Array.isArray(groups) || groups.length > bounds.maxCandidates || typeof counter !== 'function') {
    throw memoryV2Error('MEMORY_V2_SELECTION', estimated ? '需要有界原话组及明确模式的本地计数接口' : '需要有界原话组及本地tokenizer');
  }
  if (!groups.length) return { items: [], packet: null, messages, addedTokens: 0, skippedGroups: [],
    ...(estimated ? { addedBytes: 0, originalTokens: null, measurement,
      tokenMeaning: 'estimated full-message differential; not target-tokenizer or SDK billed tokens' } : {}) };
  const measure = async value => {
    if (estimated) assertRecallEstimatorIdentity(counter, identity);
    const count = await counter(value, { signal });
    if (estimated) assertRecallEstimatorIdentity(counter, identity);
    return checkCount(count);
  };
  signal?.throwIfAborted(); assertRemaining();
  const originalTokens = await measure(messages);
  signal?.throwIfAborted(); assertRemaining();
  // Only trusted future/name-supplement envelopes permit partial whole-source selection.
  // Atomic subgroups and all ordinary alias/name groups retain full-group admission.
  if (groups.length === 1 && ['role-future-independent-sources', 'role-name-supplement-sources'].includes(groups[0].kind)
    && groups[0].indivisible === false) {
    const group = groups[0], skippedGroups = [];
    if (!Array.isArray(group.items) || !group.items.length || group.items.length > bounds.maxCandidates
      || !Array.isArray(group.priorityItems) || !Number.isSafeInteger(group.omittedCandidateCount)
      || group.omittedCandidateCount < 0 || typeof group.priorityComplete !== 'boolean'
      || !Array.isArray(group.indivisibleGroups)) throw memoryV2Error('MEMORY_V2_SELECTION', '独立补充来源须提供准确完整候选与优先原组');
    const candidates = new Map();
    for (const item of group.items) {
      const key = memoryV2SourceKey(item.ref);
      if (candidates.has(key)) throw memoryV2Error('MEMORY_V2_SELECTION', 'future候选不能重复ref');
      candidates.set(key, item);
    }
    const priorityKeys = new Set();
    for (const item of group.priorityItems) {
      const key = memoryV2SourceKey(item.ref);
      if (priorityKeys.has(key) || JSON.stringify(candidates.get(key)) !== JSON.stringify(item)) {
        throw memoryV2Error('MEMORY_V2_SELECTION', '优先原组须准确对应完整候选');
      }
      priorityKeys.add(key);
    }
    const ordered = [...group.priorityItems, ...group.items.filter(item => !priorityKeys.has(memoryV2SourceKey(item.ref)))];
    const atomicByKey = new Map();
    for (const unit of group.indivisibleGroups) {
      if (!Array.isArray(unit) || unit.length < 2) throw memoryV2Error('MEMORY_V2_SELECTION', '已证关系须保完整来源组');
      for (const item of unit) {
        const key = memoryV2SourceKey(item.ref);
        if (atomicByKey.has(key) || JSON.stringify(candidates.get(key)) !== JSON.stringify(item)) {
          throw memoryV2Error('MEMORY_V2_SELECTION', '已证关系来源组不能重复或缺原文');
        }
        atomicByKey.set(key, unit);
      }
    }
    const visited = new Set(), units = [];
    for (const item of ordered) {
      const key = memoryV2SourceKey(item.ref);
      if (visited.has(key)) continue;
      const unit = atomicByKey.get(key) ?? [item]; units.push(unit);
      for (const member of unit) visited.add(memoryV2SourceKey(member.ref));
    }
    const coverage = memoryV2PartialCoverage();
    const trial = async (items, partial) => {
      signal?.throwIfAborted(); assertRemaining();
      if (!items.length || items.length > bounds.maxItems) return { rejected: { reason: 'item-budget' } };
      const sorted = [...items].sort((a, b) => a.order - b.order || a.ref.sourceId.localeCompare(b.ref.sourceId));
      const packet = createMemoryRecallPacket({ scope, items: sorted, ...(partial ? { recallCoverage: coverage } : {}) });
      const nextMessages = appendMemoryRecallPacket(messages, packet, { messageFormat });
      const addedBytes = estimated ? addedRecallMessageBytes(messages, nextMessages) : 0;
      if (estimated && addedBytes > bounds.maxAddedBytes) return { rejected: { reason: 'byte-budget', addedBytes } };
      const addedTokens = await measure(nextMessages) - originalTokens;
      signal?.throwIfAborted(); assertRemaining();
      if (addedTokens < 0) throw memoryV2Error(estimated ? 'MEMORY_V2_ESTIMATOR' : 'MEMORY_V2_TOKENIZER', '追加记忆的完整请求计数不能小于原请求');
      if (addedTokens > bounds.maxAddedTokens) return { rejected: { reason: 'token-budget', addedTokens } };
      return { items: sorted, packet, messages: nextMessages, addedTokens, addedBytes,
        ...(partial ? { recallCoverage: coverage } : {}) };
    };
    const finish = value => {
      const { addedBytes, ...plain } = value;
      return { ...plain, originalTokens, skippedGroups, ...(estimated ? { addedBytes, measurement } : {}),
        tokenMeaning: estimated ? 'estimated full-message differential; not target-tokenizer or SDK billed tokens'
          : 'local target-model full-message differential; not SDK billed tokens' };
    };
    const all = await trial(ordered, group.omittedCandidateCount > 0);
    if (!all.rejected) return finish(all);
    skippedGroups.push({ index: 0, ...all.rejected });
    let selected = [], accepted = null;
    if (group.priorityComplete && group.priorityItems.length && group.priorityItems.length <= bounds.maxItems) {
      const originalGroup = await trial(group.priorityItems, false);
      if (!originalGroup.rejected) {
        const withNotice = await trial(group.priorityItems, true);
        // The new weak extension and its warning may not evict an already usable original group.
        if (withNotice.rejected) return finish(originalGroup);
        selected = [...group.priorityItems]; accepted = withNotice;
      }
    }
    for (const [index, unit] of units.entries()) {
      if (unit.every(item => selected.some(previous => memoryV2SourceKey(previous.ref) === memoryV2SourceKey(item.ref)))) continue;
      const nextItems = [...selected, ...unit];
      // Accurate tokenization need not be additive/monotone: coverage follows actual
      // omitted sources, not whether the warning happens to make the packet cheaper.
      const partial = group.omittedCandidateCount > 0 || nextItems.length < ordered.length;
      const next = await trial(nextItems, partial);
      if (next.rejected) { skippedGroups.push({ index, ...next.rejected }); continue; }
      selected.push(...unit); accepted = next;
      if (selected.length === bounds.maxItems) break;
    }
    if (!accepted) return finish({ items: [], packet: null, messages, addedTokens: 0, addedBytes: 0 });
    return finish(accepted);
  }
  const selected = new Map(), skippedGroups = [];
  let packet = null, addedTokens = 0, addedBytes = 0, selectedMessages = messages;
  for (let i = 0; i < groups.length; i++) {
    signal?.throwIfAborted(); assertRemaining();
    const group = groups[i];
    if (!Array.isArray(group.items) || !group.items.length) {
      throw memoryV2Error('MEMORY_V2_SELECTION', '每个锚点组须有完整原话');
    }
    const merged = new Map(selected);
    for (const item of group.items) {
      const key = memoryV2SourceKey(item.ref);
      const previous = merged.get(key);
      if (previous && JSON.stringify(previous) !== JSON.stringify(item)) {
        throw memoryV2Error('MEMORY_V2_SELECTION', '同一ref不能附不同原文或出处');
      }
      merged.set(key, item);
    }
    if (merged.size > bounds.maxItems) { skippedGroups.push({ index: i, reason: 'item-budget' }); continue; }
    const items = [...merged.values()].sort((a, b) => a.order - b.order || a.ref.sourceId.localeCompare(b.ref.sourceId));
    const nextPacket = createMemoryRecallPacket({ scope, items });
    const nextMessages = appendMemoryRecallPacket(messages, nextPacket, { messageFormat });
    const nextBytes = estimated ? addedRecallMessageBytes(messages, nextMessages) : 0;
    if (estimated) { signal?.throwIfAborted(); assertRemaining(); }
    if (estimated && nextBytes > bounds.maxAddedBytes) {
      skippedGroups.push({ index: i, reason: 'byte-budget', addedBytes: nextBytes }); continue;
    }
    const nextTotal = await measure(nextMessages);
    signal?.throwIfAborted(); assertRemaining();
    const difference = nextTotal - originalTokens;
    if (difference < 0) throw memoryV2Error(estimated ? 'MEMORY_V2_ESTIMATOR' : 'MEMORY_V2_TOKENIZER',
      '追加记忆的完整请求计数不能小于原请求');
    if (difference > bounds.maxAddedTokens) { skippedGroups.push({ index: i, reason: 'token-budget', addedTokens: difference }); continue; }
    selected.clear(); for (const [key, item] of merged) selected.set(key, item);
    packet = nextPacket; selectedMessages = nextMessages; addedTokens = difference; addedBytes = nextBytes;
    if (selected.size === bounds.maxItems) break;
  }
  return { items: [...selected.values()].sort((a, b) => a.order - b.order || a.ref.sourceId.localeCompare(b.ref.sourceId)),
    packet, messages: selectedMessages, addedTokens, skippedGroups, originalTokens,
    ...(estimated ? { addedBytes, measurement } : {}),
    tokenMeaning: estimated ? 'estimated full-message differential; not target-tokenizer or SDK billed tokens'
      : 'local target-model full-message differential; not SDK billed tokens' };
}

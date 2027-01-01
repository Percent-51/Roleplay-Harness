import { isDeepStrictEqual } from 'node:util';
import { applyStJsonPatch, assertStJson, mergeStVariables, stError } from '../st-shell-semantics.mjs';
import { applyMvuCommands } from './mvu-commands.mjs';
import { replayLegacyWorkshopUpdate } from './legacy-workshop-card/updates.mjs';
import { replayTemplatePatch } from './session-template-updates.mjs';
import { editStState } from './state-edit.mjs';

export function unavailableReplay() {
  return stError('ST_HISTORY_CHECKPOINT_REQUIRED', '后续回复缺少可核对的结算依据，不能安全单删该楼');
}

// This record belongs to the message owner, never the author-editable swipe_info.extra.
export function recordSettlement(row, slot, operations, continuing, definitionRevision, regenerated, sessionUpdates, pairSource) {
  const prior = row.settlementReplay?.[slot];
  if (!operations || (continuing && (!prior || prior.definitionRevision !== definitionRevision))) {
    if (row.settlementReplay) delete row.settlementReplay[slot];
    return;
  }
  const record = continuing ? prior : { definitionRevision, operations: [] };
  if (!continuing) {
    if (sessionUpdates?.fields) record.templateWritesComplete = true;
    // Regeneration keeps the currently selected reply's helper variables. The
    // two versions may be edited independently after this point.
    const source = regenerated?.settlementReplay?.[regenerated.swipe_id ?? 0];
    if (!regenerated) record.cardWrites = [];
    else if (source?.definitionRevision === definitionRevision && Array.isArray(source.cardWrites))
      record.cardWrites = structuredClone(source.cardWrites);
  }
  const start = pairSource && Array.isArray(record.operations) ? record.operations.length : undefined;
  for (const operation of operations) record.operations.push(structuredClone(operation));
  // Even a text-only continuation replaces the previous notification. Manual
  // edits append to operations later and never move this generation boundary.
  if (start !== undefined) record.pairSegment = { slot, ...pairSource, start, end: record.operations.length };
  else if (continuing) delete record.pairSegment;
  (row.settlementReplay ??= {})[slot] = record;
}

// A write to the same value is still a write. A diff of two snapshots cannot
// distinguish it from inheritance, or a whole-domain replacement from a merge.
export function recordCardWrite(row, options, mode, value) {
  const receipt = row.settlementReplay?.[row.swipe_id ?? 0];
  if (!Array.isArray(receipt?.cardWrites)) return;
  const { type, script_id } = options;
  receipt.cardWrites.push({ type, ...(type === 'script' ? { script_id } : {}), mode, value: structuredClone(value) });
}

const emptyDomains = { chat: {}, character: {}, script: {} };
export function sameCardDomains(left, right) {
  return isDeepStrictEqual(left.cardVariableDomains ?? emptyDomains, right.cardVariableDomains ?? emptyDomains);
}

function applyCardWrites(writes, base) {
  const domains = structuredClone(base.cardVariableDomains ?? emptyDomains);
  for (const write of writes) {
    if (!write || !Object.hasOwn(write, 'value')) throw unavailableReplay();
    const { type, script_id, mode, value } = write;
    if (!['chat', 'character', 'script'].includes(type) || !['merge', 'replace'].includes(mode)) throw unavailableReplay();
    const script = type === 'script';
    if (Object.keys(write).length !== (script ? 4 : 3)) throw unavailableReplay();
    if (script) {
      if (typeof script_id !== 'string' || !script_id) throw unavailableReplay();
      assertStJson({ [script_id]: true });
    }
    const table = script ? domains.script : domains, key = script ? script_id : type;
    const current = Object.hasOwn(table, key) ? table[key] : {};
    table[key] = mode === 'merge' ? mergeStVariables(current, value) : structuredClone(value);
  }
  return domains;
}

export function rebaseCardDomains(row, slot, point, nextBase, revision, before = row.settlementCheckpoint) {
  const receipt = row.settlementReplay?.[slot];
  if (!before || !point?.cardVariableDomains || point.definitionRevision !== revision ||
      receipt?.definitionRevision !== revision || !Array.isArray(receipt.cardWrites)) throw unavailableReplay();
  try {
    const original = applyCardWrites(receipt.cardWrites, before);
    if (!isDeepStrictEqual(original, point.cardVariableDomains)) throw unavailableReplay();
    return applyCardWrites(receipt.cardWrites, nextBase);
  } catch (error) {
    if (!error.code && !(error instanceof TypeError)) throw error;
    throw unavailableReplay();
  }
}

function subscriptionStart(row, slot, receipt) {
  if (!Object.hasOwn(receipt, 'pairSegment')) return 0; // Older receipts are checked by the caller.
  const { pairSegment: segment, operations } = receipt;
  if (segment?.slot !== slot || typeof segment.revision !== 'string' || !/^[1-9]\d*$/.test(segment.revision) ||
      segment.revision !== row.swipeRevisions?.[slot] || !Number.isSafeInteger(segment.start) || !Number.isSafeInteger(segment.end) ||
      segment.start < 0 || segment.start > segment.end || segment.end > operations.length) throw unavailableReplay();
  // The last generation owns exactly this interval. Only later manual edits
  // may follow it; earlier edits or continuations are part of its input.
  for (let i = segment.start; i < operations.length; i++) {
    if ((operations[i]?.kind === 'manual') !== (i >= segment.end)) throw unavailableReplay();
  }
  return segment.start;
}

function apply(operations, base, compiled, pairStart) {
  let state = base, before = base, manual = false;
  for (const [index, operation] of operations.entries()) {
    if (index === pairStart) before = state;
    if (!operation || !Object.hasOwn(operation, 'value')) throw unavailableReplay();
    const { kind, value } = operation;
    if (kind === 'manual') {
      const next = editStState(state, value);
      // A real manual change replaces the pair from generation, but a save
      // of the same value does not. This can differ on the two bases.
      if (pairStart !== undefined && index >= pairStart && !isDeepStrictEqual(state, next)) {
        before = state;
        manual = true;
      }
      state = next;
    } else if (compiled.legacy) {
      if (kind !== 'legacy' || !Array.isArray(value)) throw unavailableReplay();
      state = replayLegacyWorkshopUpdate(compiled.legacy, state, value);
    } else if (kind === 'merge') state = mergeStVariables(state, value);
    else if (kind === 'template' && compiled.sessionUpdates?.fields)
      state = replayTemplatePatch(compiled.sessionUpdates, state, value);
    else if (kind === 'commands') state = applyMvuCommands(state, value, { core: compiled.mvu.core === true });
    else if (kind === 'described-commands') {
      const { writes } = operation;
      if (!compiled.mvu?.core || !compiled.mvu.describedInit || !Array.isArray(writes) ||
          !writes.some(write => typeof write.description === 'string')) throw unavailableReplay();
      // A prior deletion may already have replaced the old checkpoint. Keep
      // the original whole-value writes on both bases and verify every slot.
      const whole = new Set(writes.filter(write => write.description === null).map(write => write.index));
      const described = { initial: compiled.mvu.describedInit, writes: [], whole };
      state = applyMvuCommands(state, value, { described });
      if (!isDeepStrictEqual(writes, described.writes)) throw unavailableReplay();
    } else if (kind === 'patch' && compiled.mvuProtocol?.enabled) state = applyStJsonPatch(state, value);
    else if (kind === 'patch') {
      const result = applyStJsonPatch(state, value, compiled.mvu);
      if (compiled.mvu.tolerant && result.errors.length) throw unavailableReplay();
      state = compiled.mvu.tolerant ? result.state : result;
    } else throw unavailableReplay();
  }
  return { state, before: pairStart === operations.length ? state : before, manual };
}

export function rebaseSettlement(row, slot, recorded, nextBase, compiled, revision, pair) {
  const oldBase = row.settlementCheckpoint.state;
  if (!recorded || !oldBase) throw unavailableReplay();
  if (isDeepStrictEqual(oldBase, nextBase)) return structuredClone(recorded);
  const receipt = row.settlementReplay?.[slot];
  // Earlier footer receipts omitted whole submissions with no net change. A
  // recorded template operation covers a single reply, but not a continuation
  // whose own same-value submission could have disappeared.
  if (receipt?.templateWritesComplete !== true && compiled.sessionUpdates?.fields?.some(({ field }) =>
    !isDeepStrictEqual(oldBase[field], nextBase[field])) &&
    (!Array.isArray(receipt?.operations) || !receipt.operations.some(op => op?.kind === 'template') ||
      row.revisions?.some(edit => edit.operation === 'continue'))) throw unavailableReplay();
  if (!receipt) {
    if (!compiled.mvuProtocol?.enabled && !compiled.legacy && !row.settlementReplay && !row.revisions?.some(edit => edit.operation === 'continue') &&
        slot === (row.swipe_id ?? 0) && row.variableUpdate?.status === 'missing' &&
        isDeepStrictEqual(oldBase, recorded)) return structuredClone(nextBase);
    throw unavailableReplay();
  }
  if (receipt.definitionRevision !== revision || !Array.isArray(receipt.operations) ||
      row.variableRepairLog?.some(entry => entry.swipeId === slot)) throw unavailableReplay();
  try {
    assertStJson(receipt.operations);
    const pairStart = pair ? subscriptionStart(row, slot, receipt) : undefined;
    const original = apply(receipt.operations, oldBase, compiled, pairStart);
    if (!isDeepStrictEqual(original.state, recorded)) throw unavailableReplay();
    // A stable-key edit may have only one field. Never replay that edit as
    // the creation of a new row, or remove a different row under the same id.
    for (const rule of compiled.sessionUpdates?.dictionaries ?? []) {
      if (!rule.record && !rule.index) continue;
      const [field] = rule.path;
      for (const { kind, value } of receipt.operations) {
        if (kind !== 'template' || !Object.hasOwn(value, field)) continue;
        for (const id of Object.keys(value[field]))
          if (!isDeepStrictEqual(oldBase[field]?.[id], nextBase[field]?.[id])) throw unavailableReplay();
      }
    }
    const replay = apply(receipt.operations, nextBase, compiled, pairStart);
    if (pair) {
      pair.original = original.before;
      pair.replayed = replay.before;
      // A manual correction may have hidden the original generation's use of
      // message metadata. An equal-value edit on the new base cannot replace it.
      pair.requireStateOnly = original.manual && !replay.manual && receipt.pairSegment?.extraInput !== false;
    }
    return replay.state;
  } catch (error) {
    if (!error.code && !(error instanceof TypeError)) throw error;
    throw unavailableReplay();
  }
}

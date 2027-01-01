import { selectStWorldbook, insertStWorldbook, stWorldbookGroup } from './index.mjs';
import { rollLegacyWorkshopDice } from '../legacy-workshop-card/dice.mjs';

const error = (code, message, details = {}) => Object.assign(new Error(message), { code, ...details });
function field(row, extension, aliases, fallback) {
  if (Object.hasOwn(row.extensions ?? {}, extension)) return row.extensions[extension] ?? fallback;
  for (const name of aliases) if (Object.hasOwn(row, name)) return row[name] ?? fallback;
  return fallback;
}
const seedValid = seed => typeof seed === 'string' && seed.length > 0 || typeof seed === 'number' && Number.isSafeInteger(seed);

// Keep a single lookup for an immutable book. Whether an id is ambiguous is
// a property of the entire source, not just the enabled or matching subset.
const sourcePositions = new WeakMap();
function positionsOf(entries) {
  if (sourcePositions.has(entries)) return sourcePositions.get(entries);
  const positions = new Map();
  for (const [index, entry] of entries.entries()) {
    const id = entry.id ?? index;
    positions.set(id, positions.has(id) ? null : index);
  }
  if (Object.isFrozen(entries) && entries.every(Object.isFrozen)) sourcePositions.set(entries, positions);
  return positions;
}

/** Explicit seeded consumer. The ordinary worldbook entry keeps its original errors. */
export function buildSeededStWorldbookPrompt({ book, history, context = {}, selection, cooldowns = [], stickies = [], insertionContentForEntry, entrySourceFor, ...options } = {}) {
  const rejected = [], recursionTrace = options.recursionTrace ?? [];
  const entries = Array.isArray(book) ? book : book?.entries ?? [];
  let replay, positions, executionNeeded = cooldowns.length > 0 || stickies.length > 0 ||
    entries.some(row => field(row, 'delay', ['delay'], 0) > 0);
  // Ordinary ST owns raw row identities. Existing id-based callers (including
  // AT) do not opt into positional receipts or change their v1 format.
  const keyOf = entrySourceFor ? row => row.index : row => row.id;
  function effectKey(effect) {
    if (!entrySourceFor) return effect.entryId;
    const index = (positions ??= positionsOf(entries)).get(effect.entryId);
    if (index !== null) return effect.entryIndex === undefined && effect.entrySource === undefined ? index : undefined;
    const i = effect.entryIndex;
    if (Number.isSafeInteger(i) && i >= 0 && i < entries.length && (entries[i].id ?? i) === effect.entryId &&
        effect.entrySource === entrySourceFor(i)) return i;
  }
  function effectFor(row, duration) {
    const effect = { entryId: row.id, start: history.length, end: history.length + duration };
    if (entrySourceFor && (positions ??= positionsOf(entries)).get(row.id) === null) {
      effect.entryIndex = row.index;
      effect.entrySource = entrySourceFor(row.index);
    }
    return effect;
  }
  // A public selection trace already carries the original entryIndex. The
  // local source binding belongs only to persistent effects, not that trace.
  function cooldownSelection({ entryId, start, end }, active) {
    return { entryId, start, end, messageCount: history.length, active };
  }
  function activeEffects(effects) {
    const active = new Map();
    for (const effect of effects) if (history.length > effect.start && history.length < effect.end) {
      const key = effectKey(effect);
      if (key !== undefined) active.set(key, effect);
    }
    return active;
  }
  const nextStickies = activeEffects(stickies), nextCooldowns = activeEffects(cooldowns);
  const activeKeys = new Set(nextStickies.keys());
  const isSticky = row => activeKeys.has(keyOf(row));
  const stickyKeys = entrySourceFor ? { activeStickyIndexes: activeKeys } : { activeStickyIds: activeKeys };
  let cursor = selection?.cursor ?? 0, used = 0;
  const selected = selectStWorldbook(book, history, { ...options, ...stickyKeys, recursionTrace, selectProbabilityGroups(rows, source, { activated, iteration, budgetConsumer, reconsider }) {
    const rules = new Map(rows.map(row => {
      const author = source.entries[row.index];
      const group = stWorldbookGroup(author, source);
      const probability = field(author, 'probability', ['probability'], 100);
      const useProbability = field(author, 'useProbability', ['useProbability', 'use_probability'], true);
      const cooldown = field(author, 'cooldown', ['cooldown'], 0);
      const sticky = field(author, 'sticky', ['sticky'], 0);
      if (!Number.isSafeInteger(cooldown) || cooldown < 0 || !Number.isSafeInteger(sticky) || sticky < 0)
        throw error('ST_WORLDBOOK_SELECTION_INPUT', '条目冷却与sticky须为非负整数', { entryId: row.id });
      return [keyOf(row), { group, probability, useProbability, cooldown, sticky, author }];
    }));
    if (!iteration) {
      for (const effect of stickies) if (history.length >= effect.end) {
        const key = effectKey(effect);
        if (key === undefined) continue;
        const author = entrySourceFor ? entries[key] : entries.find((row, index) => (row.id ?? index) === key);
        const duration = author ? field(author, 'cooldown', ['cooldown'], 0) : 0;
        if (duration) {
          nextCooldowns.delete(key);
          nextCooldowns.set(key, effectFor({ id: effect.entryId, index: key }, duration));
        }
      }
    }
    const ruleFor = row => rules.get(keyOf(row));
    if (rows.some(row => ruleFor(row).cooldown || ruleFor(row).sticky)) executionNeeded = true;
    rows = rows.filter(row => {
      const active = nextCooldowns.get(keyOf(row));
      if (!active || isSticky(row)) return true;
      rejected.push({ ...row.trace, cooldownSelection: cooldownSelection(active, true),
        disposition: 'cooldown-rejected', messageIndex: null });
      return false;
    });
    function startEffects(row, trace) {
      const rule = ruleFor(row), key = keyOf(row);
      if (rule.cooldown && !nextCooldowns.has(key)) {
        const effect = effectFor(row, rule.cooldown);
        nextCooldowns.set(key, effect);
        if (trace) row.trace = { ...row.trace, cooldownSelection: cooldownSelection(effect, false) };
      }
      if (rule.sticky && !isSticky(row)) nextStickies.set(key, effectFor(row, rule.sticky));
    }
    const advanced = rows.filter(row => ruleFor(row).group || ruleFor(row).useProbability && ruleFor(row).probability !== 100);
    if (!advanced.length) {
      if (budgetConsumer) rows = [...rows].sort((a, b) => Number(isSticky(b)) - Number(isSticky(a)) || b.order - a.order || a.index - b.index)
        .filter(row => budgetConsumer.canProcess(row) && budgetConsumer.accept(row));
      for (const row of rows) startEffects(row, false);
      return rows;
    }
    executionNeeded = true;
    if (!seedValid(selection?.seed)) throw error('ST_WORLDBOOK_SEED_REQUIRED', '概率/竞争组需要显式种子');
    const { seed, rolls } = selection;
    if (!Number.isSafeInteger(cursor) || cursor < 0 || rolls !== undefined && (!Array.isArray(rolls) || rolls.some(value => !Number.isFinite(value) || value < 0 || value >= 1)))
      throw error('ST_WORLDBOOK_ROLL_INPUT', '概率/竞争组需要非负游标及0（含）到1（不含）的roll数组');
    replay ??= { seed, cursor, rng: rolls ? 'explicit-rolls/v1' : 'legacy-workshop-counter32/v1', draws: [] };
    const draw = purpose => {
      const at = cursor;
      let value;
      if (rolls) {
        if (used >= rolls.length) throw error('ST_WORLDBOOK_ROLL_REQUIRED', '概率/竞争组roll数组已用尽', { cursor });
        value = rolls[used++]; cursor++;
      } else {
        const rolled = rollLegacyWorkshopDice({ notation: '1d4294967296', seed, cursor });
        cursor = rolled.nextCursor; value = (rolled.rolls[0] - 1) / 4294967296;
      }
      replay.draws.push({ cursor: at, roll: value, ...purpose });
      return value;
    };
    const remaining = new Set(rows);
    const groups = new Map();
    for (const row of rows) {
      const { author, group, probability } = ruleFor(row);
      // ST clamps 0–100 only in its editor input; a stored 200 still passes every roll there, so keep the
      // original value and reject just non-numeric/NaN probabilities.
      if (typeof group !== 'string' || !Number.isFinite(probability))
        throw error('ST_WORLDBOOK_SELECTION_INPUT', '条目概率须为数字且竞争组名须为文本', { entryId: row.id });
      if (!group) continue;
      for (const name of group.split(/,\s*/).filter(Boolean)) {
        if (!groups.has(name)) groups.set(name, []);
        groups.get(name).push(row);
      }
    }
    const previousWinners = new Map();
    if (groups.size) for (const row of activated) {
      // ST splits candidates, but compares a prior winner's entire group with the current key.
      const name = stWorldbookGroup(source.entries[row.index], source);
      if (groups.has(name) && !previousWinners.has(name)) previousWinners.set(name, row);
    }
    // Score the whole scan before resolving any priority or weighted contest.
    // Losing one group cannot lower the high score in another group.
    const scoring = row => field(ruleFor(row).author, 'use_group_scoring', ['useGroupScoring'],
      source.use_group_scoring ?? source.useGroupScoring ?? false);
    const scoreLosses = new Map();
    for (const [group, members] of groups) {
      if (previousWinners.has(group) || !members.some(scoring) || members.some(isSticky)) continue;
      const maxScore = members.reduce((max, row) => Math.max(max, row.groupScore), 0);
      for (const row of members) if (row.groupScore < maxScore && scoring(row) && !scoreLosses.has(row)) {
        scoreLosses.set(row, { group, reason: 'score', score: row.groupScore, maxScore, selected: false });
      }
    }
    // Source priority is descending order; insertion remains the original ascending order.
    for (const [group, members] of groups) {
      let ordered = [...members].filter(row => remaining.has(row)).sort((a, b) => b.order - a.order || a.index - b.index);
      if (!ordered.length) continue;
      const stickyMembers = ordered.filter(row => isSticky(row));
      if (stickyMembers.length) {
        for (const row of ordered) if (!isSticky(row)) {
          remaining.delete(row);
          rejected.push({ ...row.trace, groupSelection: { group, winnerId: stickyMembers[0].id, reason: 'sticky', selected: false },
            disposition: 'group-rejected', messageIndex: null });
        }
        continue;
      }
      const previous = previousWinners.get(group);
      if (previous) {
        for (const row of ordered) {
          remaining.delete(row);
          rejected.push({ ...row.trace, groupSelection: { group, winnerId: previous.id, reason: 'already-activated', selected: false },
            disposition: 'group-rejected', messageIndex: null });
        }
        continue;
      }
      if (scoreLosses.size) {
        ordered = ordered.filter(row => {
          const loss = scoreLosses.get(row);
          if (!loss) return true;
          if (remaining.delete(row)) {
            reconsider.add(row);
            rejected.push({ ...row.trace, groupSelection: loss, disposition: 'group-rejected', messageIndex: null });
          }
          return false;
        });
        if (!ordered.length) continue;
      }
      const priority = ordered.filter(row => field(ruleFor(row).author, 'group_override', ['groupOverride', 'group_override'], false));
      let winner = ordered[0], roll = null;
      const weights = ordered.map(row => field(ruleFor(row).author, 'group_weight', ['groupWeight', 'group_weight'], 100));
      if (weights.some(weight => !Number.isFinite(weight) || weight <= 0))
        throw error('ST_WORLDBOOK_SELECTION_INPUT', '竞争组权重须为正数', { group });
      if (priority.length) winner = priority[0];
      else if (ordered.length > 1) {
        const total = weights.reduce((sum, weight) => sum + weight, 0);
        if (!Number.isFinite(total)) throw error('ST_WORLDBOOK_SELECTION_INPUT', '竞争组总权重须为有限数字', { group });
        roll = draw({ kind: 'group', group });
        const threshold = roll * total;
        let cumulative = 0;
        winner = ordered.find((row, index) => { cumulative += weights[index]; return threshold <= cumulative; });
      }
      for (const row of ordered) {
        const groupSelection = { group, winnerId: winner.id, candidateIds: ordered.map(row => row.id), weights,
          roll, reason: priority.length ? 'override' : ordered.length > 1 ? 'weighted' : 'single', selected: row === winner };
        row.trace = { ...row.trace, groupSelection };
        if (row !== winner) {
          remaining.delete(row);
          reconsider.add(row);
          rejected.push({ ...row.trace, disposition: 'group-rejected', messageIndex: null });
        }
      }
    }
    for (const row of [...remaining].sort((a, b) => (budgetConsumer ? Number(isSticky(b)) - Number(isSticky(a)) : 0) || b.order - a.order || a.index - b.index)) {
      if (budgetConsumer && !budgetConsumer.canProcess(row)) { remaining.delete(row); continue; }
      const { probability, useProbability } = ruleFor(row);
      if (useProbability && probability !== 100 && !isSticky(row)) {
        const roll = draw({ kind: 'probability', entryId: row.id });
        const passed = roll * 100 <= probability;
        row.trace = { ...row.trace, probabilitySelection: { probability, roll, passed } };
        if (!passed) {
          remaining.delete(row);
          rejected.push({ ...row.trace, disposition: 'probability-rejected', messageIndex: null });
          continue;
        }
      }
      if (budgetConsumer && !budgetConsumer.accept(row)) remaining.delete(row);
    }
    // Only an exact group name will still occupy this key on the next scan.
    if (reconsider.size) for (const [group, members] of groups) {
      if (previousWinners.has(group) || members.some(row => remaining.has(row) && ruleFor(row).group === group)) {
        for (const row of members) reconsider.delete(row);
      }
    }
    replay.nextCursor = cursor;
    for (const row of remaining) startEffects(row, true);
    return rows.filter(row => remaining.has(row));
  } });
  // Preserve activated IDs, timing effects and draws even when projection removes a body.
  if (insertionContentForEntry) for (const row of selected) row.content = insertionContentForEntry(row);
  const result = insertStWorldbook(selected, { ...context, chat: context.chat ?? history });
  result.trace.push(...rejected, ...recursionTrace);
  const trace = rejected.filter(row => row.reason === 'constant' && row.disposition === 'probability-rejected').map(row => ({
    entryId: row.entryId, probability: row.probabilitySelection.probability,
    roll: row.probabilitySelection.roll, disposition: 'rejected-by-probability',
  }));
  if (replay) result.replay = replay;
  if (executionNeeded) result.execution = { format: 'st-worldbook-execution/v1', messageCount: history.length,
    selectedIds: selected.map(row => row.id), cooldowns: [...nextCooldowns.values()],
    ...(nextStickies.size || stickies.length ? { stickies: [...nextStickies.values()] } : {}), ...(replay ? { replay } : {}),
    ...(trace.length ? { trace, injectionTrace: result.trace.map(row => ({ entryId: row.entryId,
      messageIndex: row.messageIndex, disposition: row.disposition ?? (Number.isInteger(row.messageIndex) ? 'injected' : 'not-injected'),
      reason: row.reason ?? 'not-recorded' })) } : {}) };
  return result;
}

export function validateWorldbookExecution(value, entryIds, messageCount) {
  const fail = () => { throw error('SAVE_INVALID', '世界书持久回放记录无效'); };
  if (!value || value.format !== 'st-worldbook-execution/v1' || value.messageCount !== messageCount ||
    Object.keys(value).some(key => !['format', 'messageCount', 'selectedIds', 'cooldowns', 'stickies', 'replay', 'trace', 'injectionTrace'].includes(key)) ||
    !Array.isArray(value.selectedIds) || value.selectedIds.some(id => !entryIds.has(id)) || new Set(value.selectedIds).size !== value.selectedIds.length ||
    !Array.isArray(value.cooldowns) || value.stickies !== undefined && !Array.isArray(value.stickies)) fail();
  if (value.trace !== undefined) {
    if (!Array.isArray(value.trace)) fail();
    for (const row of value.trace) if (!row || Object.keys(row).sort().join(',') !== 'disposition,entryId,probability,roll' ||
      !entryIds.has(row.entryId) || !Number.isFinite(row.probability) || !Number.isFinite(row.roll) ||
      row.roll < 0 || row.roll >= 1 || row.disposition !== 'rejected-by-probability') fail();
  }
  if (value.injectionTrace !== undefined) {
    if (!Array.isArray(value.injectionTrace)) fail();
    for (const row of value.injectionTrace) if (!row || !entryIds.has(row.entryId) ||
      Object.keys(row).sort().join(',') !== 'disposition,entryId,messageIndex,reason' ||
      !(row.messageIndex === null || Number.isSafeInteger(row.messageIndex) && row.messageIndex >= 0) ||
      typeof row.disposition !== 'string' || typeof row.reason !== 'string') fail();
  }
  for (const effects of [value.cooldowns, value.stickies ?? []]) {
    const ids = new Set();
    for (const effect of effects) {
      if (!effect || Object.keys(effect).sort().join(',') !== 'end,entryId,start' || !entryIds.has(effect.entryId) || ids.has(effect.entryId) ||
        !Number.isSafeInteger(effect.start) || !Number.isSafeInteger(effect.end) || effect.start < 0 || effect.start > messageCount || effect.end <= messageCount) fail();
      ids.add(effect.entryId);
    }
  }
  if (value.replay) {
    const replay = value.replay;
    if (!seedValid(replay.seed) || !Number.isSafeInteger(replay.cursor) || replay.cursor < 0 || !Number.isSafeInteger(replay.nextCursor) ||
      replay.nextCursor < replay.cursor || !['explicit-rolls/v1', 'legacy-workshop-counter32/v1'].includes(replay.rng) || !Array.isArray(replay.draws)) fail();
    if (replay.nextCursor !== replay.cursor + replay.draws.length) fail();
    for (const [index, draw] of replay.draws.entries()) if (!draw || draw.cursor !== replay.cursor + index ||
      !Number.isFinite(draw.roll) || draw.roll < 0 || draw.roll >= 1 || !['group', 'probability'].includes(draw.kind) ||
      draw.kind === 'group' && typeof draw.group !== 'string' || draw.kind === 'probability' && !entryIds.has(draw.entryId)) fail();
  }
}

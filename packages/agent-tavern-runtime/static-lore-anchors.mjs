import { liveWorldbookEntry, staticWorldbookEntry } from './prompt-material.mjs';

// Only ordinary system background is portable. Depth, examples, author notes,
// scripts and timed entries keep their original compositor and cooldown policy.
export function portableStaticLore(corpus, row) {
  const source = corpus.originals.get(row.id), visible = corpus.byId.get(row.id);
  if (!source || !visible || visible.title !== row.title || visible.text !== row.text || source.constant) return false;
  const role = source.extensions?.role ?? source.role;
  if (role != null && !['system', 0].includes(role)) return false;
  const position = source.extensions?.position ?? source.position ?? 'before_char';
  return ['before_char', 'after_char', 0, 1].includes(position) &&
    staticWorldbookEntry(source) && !liveWorldbookEntry(source, corpus);
}

const frame = rows => ({ role: 'system', content: JSON.stringify({ retainedStaticLore: rows }), staticLore: true });
const body = ({ id, title, text }) => ({ id, title, text });

/** Replay in receipt order, never in this turn's relevance or trigger order. */
export function projectStaticLore(request, plan, lore, pack, insert, omitHistoryOnly = false) {
  const { corpus, history, version } = lore;
  const remaining = new Map(plan.staticLoreContextEntries.map(row => [row.id, row]));
  const locations = new Map(), historical = [];
  const traces = new Set([...(request.worldbookTrace ?? []), ...request.settingInjectionTrace]);
  const cooldown = plan.context.injectionLayers.cooldownTurns;
  const native = lore.anchorSupplements;
  const supplements = native ? [] : undefined;
  const verbatim = native || corpus.groupIsCategory;
  const suffix = native ? ':supplement' : ':author-rule';
  if ((pack.stCompatibility || native) && !pack.workshopSemantics?.enabled && cooldown) {
    const anchors = new Map();
    for (const message of request.messages) {
      const id = native ? message.id?.replace(/:player$/u, '') : message.historyTurnId;
      if (id && !anchors.has(id)) anchors.set(id, message);
    }
    const current = new Set(plan.entries.map(row => row.id));
    const omitted = new Set();
    const before = new Map();
    for (const [at, turn] of history.entries()) {
      const anchor = anchors.get(turn.id);
      if (!anchor) continue;
      const rows = [];
      for (const receipt of turn.staticLoreInjection ?? []) {
        const { id } = receipt;
        if (current.has(id) || locations.has(id) || omitted.has(id) || !portableStaticLore(corpus, receipt) ||
            receipt.version !== version(id, true) + suffix) continue;
        if (omitHistoryOnly && !remaining.has(id)) {
          omitted.add(id);
          continue;
        }
        const row = body(receipt);
        if (!remaining.delete(id)) historical.push(row);
        rows.push(row);
      }
      if (!rows.length) continue;
      // Keep strict-card cooldown envelopes. Category cards use verbatim
      // system messages, exactly as on the first delivery (no JSON escaping).
      const frames = verbatim ? rows.map(row => ({ role: 'system', content: row.text,
        kind: 'worldbook-history', staticLore: true, worldbookEntryId: row.id })) : [frame(rows)];
      before.set(anchor, frames);
      supplements?.push({ at, rows });
      rows.forEach((row, i) => locations.set(row.id, frames[verbatim ? i : 0]));
    }
    // This compositor already maps ordinary nonconstant character background
    // to the tail. Move the original message objects, not their rendered text.
    const scene = native ? request.messages.findLast(m => m.role === 'user' && !m.worldbookEntryId)
      : request.messages.find(m => m.kind === 'writer-context');
    const fresh = new Set();
    if (scene && verbatim) {
      const originals = new Map(request.messages.filter(m => m.worldbookEntryId && m.kind === 'worldbook')
        .map(m => [m.worldbookEntryId, m]));
      for (const row of plan.staticLoreInjection) {
        if (native && !row.version.endsWith(suffix)) continue;
        const message = originals.get(row.id);
        if (message?.role === 'system' && message.content === row.text && portableStaticLore(corpus, row)) fresh.add(message);
      }
      if (fresh.size) before.set(scene, fresh);
    }
    if (before.size) {
      const messages = [];
      for (const message of request.messages) {
        for (const item of before.get(message) ?? []) messages.push(item);
        if (!fresh.has(message)) messages.push(message);
      }
      const indexes = new Map(messages.map((message, index) => [message, index]));
      for (const row of traces) if (Number.isInteger(row.messageIndex)) {
        const old = request.messages[row.messageIndex];
        if (fresh.has(old)) row.cachePlacement = 'static-origin';
        if (indexes.has(old)) row.messageIndex = indexes.get(old);
      }
      request.messages = messages;
      for (const [id, message] of locations) locations.set(id, indexes.get(message));
    }
    if (omitted.size) plan.context.injectionLayers.omittedHistoryOnlyEntryCount = omitted.size;
    plan.retainHistorical(historical);
  }
  if (remaining.size) {
    const scene = request.messages.findIndex(m => m.kind === 'writer-context');
    // A trigger-only request has no current user: never split an old dialogue pair.
    const triggerOnly = scene >= 0 && !request.messages.some(m => m.id === 'current-input');
    const index = insert(request, [frame([...remaining.values()])], triggerOnly ? scene + 1 : undefined);
    for (const id of remaining.keys()) locations.set(id, index);
  }
  for (const row of traces) if (row.disposition === 'static-cooldown') {
    row.historyMessageIndex = locations.get(row.entryId);
    if (pack.stCompatibility || native) row.cachePlacement = remaining.has(row.entryId) ? 'dynamic-tail' : 'static-history';
  }
  // Report only installed historical frames. Keep the receipt order within
  // each reply, even though the comparison starts at the newest reply.
  if (supplements?.length) {
    const sources = [];
    for (const { at, rows } of supplements.reverse()) for (const row of rows) {
      if (Number.isInteger(locations.get(row.id))) sources.push({ row, at });
    }
    if (sources.length) return sources;
  }
}

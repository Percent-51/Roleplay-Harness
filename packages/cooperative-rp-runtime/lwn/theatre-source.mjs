import { estimate, fitsContent, modelInput } from './continuity.mjs';
import { playerHistory } from './experience.mjs';
import { guestPointer } from './guest-witness.mjs';
import { requireLwn } from './work.mjs';

// This is a space reservation only. Continuity still owns the actual rows,
// their authorization, any recall and the subsequent pre-commit checks.
function recent({ work, store }, branch, viewer, meeting, present) {
  const { branchId, state } = branch;
  if (viewer === 'player' && state.turn) {
    const [turn] = store.readRecentTurns({ branchId, limit: 1 });
    if (turn && !turn.hiddenFromContext) return playerHistory(turn);
  } else if (viewer !== 'player') {
    const n = meeting ? guestPointer(store, branchId, meeting, state.turn).prior : state.actors[viewer]?.lwnLastWitness;
    if (n) {
      const seen = store.readVisibleTurn({ branchId, turnNumber: n, viewer: { role: 'actor', actorId: viewer } });
      if (seen) return { turnNumber: n, perceptions: seen.perceptions };
    }
  }
  return work.openingFor(viewer, present);
}

export function project(pieces, total = 0) {
  const ordered = [...pieces].sort((a, b) => a.row.order - b.row.order || a.offset - b.offset);
  const material = [], examples = [];
  let previous;
  for (const piece of ordered) {
    const rows = piece.row.kind === 'material' ? material : examples;
    if (previous?.row === piece.row && previous.offset + previous.text.length === piece.offset) {
      rows[rows.length - 1] += piece.text;
    } else rows.push(piece.text);
    previous = piece;
  }
  return { ...(ordered.length < total && { partialSource: true }), material, examples };
}

// After a real refusal, avoid re-counting a nearly full packet for every
// later posting. This is a lower bound only: raw text omits JSON escaping.
// Merging two adjacent excerpts can save one encoded separator (5 ASCII
// units), plus one token of rounding. Actual admission uses the whole packet.
export function remainingMatches(packet, budget, minimum) {
  if (budget.countTokens) return;
  const messages = [{ role: 'user', content: JSON.stringify(minimum) }];
  const used = estimate(JSON.stringify(modelInput({ ...packet, messages })));
  const ceiling = budget.contextWindow - budget.maxTokens + Math.ceil(5 / 4) + 1;
  return piece => {
    const cost = estimate(piece.text);
    return used.history + cost.history <= ceiling && used.host + cost.host <= ceiling;
  };
}

// Exponential probes avoid both one count per sentence and materializing a
// million-character manuscript just to discover that the first page is full.
export function extend(kept, pieces, accepts, afterMiss) {
  let batch = [], size = 1, possible;
  function flush() {
    if (accepts([...kept, ...batch])) {
      for (const part of batch) kept.add(part);
      size *= 2;
      possible = undefined;
      return true;
    }
    let low = 0, high = batch.length;
    while (low + 1 < high) {
      const mid = Math.floor((low + high) / 2);
      if (accepts([...kept, ...batch.slice(0, mid)])) low = mid;
      else high = mid;
    }
    for (const part of batch.slice(0, low)) kept.add(part);
    if (!afterMiss) return false;
    size = 1;
    if (low || !possible) possible = afterMiss();
    // Only the first rejected original is known not to fit. A later
    // matching exception may be much smaller than the ledger before it.
    for (const piece of batch.slice(low + 1)) {
      if (possible && !possible(piece)) continue;
      if (accepts([...kept, piece])) {
        kept.add(piece);
        possible = undefined;
      } else if (!possible) possible = afterMiss();
    }
    return true;
  }
  for (const piece of pieces) {
    if (kept.has(piece) || (possible && !possible(piece))) continue;
    batch.push(piece);
    if (batch.length < size) continue;
    if (!flush()) return;
    batch = [];
  }
  if (batch.length) flush();
}

// These are references into one viewer's compiled grants, never wire fields.
// A completed entry is extra context for this exact dispatch, not a new hit.
export function sourceSelection() {
  return { visible: new Set(), reading: new Set(), complete: new Set(), compared: new Set() };
}

// The bookmark doesn't grant access. Resolve its position within the exact
// reader's current directories, which are already in manuscript order.
export function reopenEntry({ scopes }, { order, bind }, visible, budget) {
  for (const { pieces } of scopes) {
    let low = 0, high = pieces.length;
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if (pieces[mid].row.order < order) low = mid + 1;
      else high = mid;
    }
    const row = pieces[low]?.row;
    if (row?.order !== order || row.kind !== 'material') continue;
    if (!budget.countTokens && pieces[low].rowMinimum > budget.contextWindow - budget.maxTokens) return;
    // An ordinary hit already has its own chance to expand below.
    for (const piece of visible) if (piece.row === row) return;
    return { row, bind };
  }
  requireLwn(false, 'LWN_STALE_SOURCE');
}

export function withEntryContext(packet, budget, selection) {
  const { visible, reading, complete, compared, previous } = selection;
  complete.clear();
  // Carry a bookmark forward only from a dispatch that actually included it.
  // Losing a tool later can free space, but cannot reopen an unseen entry.
  selection.previous = undefined;
  const missing = new Map();
  const available = budget.countTokens ? Infinity : budget.contextWindow - budget.maxTokens;
  for (const pieces of [visible, reading]) for (const piece of pieces) {
    const { row, text, rowMinimum } = piece;
    if (rowMinimum > available || text === row.text) continue;
    missing.set(row, (missing.get(row) ?? row.text.length) - text.length);
  }
  const candidates = [...missing.keys()].filter(row => missing.get(row) > 0)
    .sort((a, b) => missing.get(a) - missing.get(b));
  if (!candidates.length && !compared.size && !previous) return packet;
  const body = JSON.parse(packet.messages[0].content);
  if (!body.partialSource) return packet;

  // Restore whole entries only after all chosen originals, the actor's own
  // experiences and the actual tools have their space. Never evict a page.
  const inFront = new Set(Array.from(visible, piece => piece.row));
  let result = packet;
  function accept(rows, again, bookmark) {
    const full = new Set(rows), delivered = new Set();
    function* restore(parts) {
      for (const piece of parts) {
        const { row } = piece;
        if (!full.has(row)) yield piece;
        else if (!delivered.has(row)) {
          delivered.add(row);
          yield { row, offset: 0, text: row.text };
        }
      }
      for (const piece of again) {
        if (!full.has(piece.row) && inFront.has(piece.row) === (parts === visible)) yield piece;
      }
      if (bookmark && parts === reading) yield { row: bookmark, offset: 0, text: bookmark.text };
    }
    const expanded = { ...body, ...project(restore(visible)) };
    if (reading.size || bookmark) {
      expanded.reading = { ...(body.reading ?? { history: [] }), ...project(restore(reading)) };
    }
    const content = JSON.stringify(expanded);
    const offered = bookmark && !body.reading ? { ...packet,
      system: packet.system + 'reading 是刚查过的设定，未必与现在有关，结合后来经历自己判断。' } : packet;
    if (!fitsContent(offered, content, budget)) return false;
    result = { ...offered, messages: [{ role: 'user', content }] };
    return true;
  }
  // Keep a clause deliberately rechecked alongside a new result even when
  // the rest of the same entry will no longer fit. It isn't a new result.
  if (compared.size) {
    const requested = [...compared];
    compared.clear();
    extend(compared, requested, parts => accept([], parts));
  }
  extend(complete, candidates, rows => accept(rows, compared));
  if (previous && accept(complete, compared, previous.row)) {
    previous.bind();
    selection.previous = previous;
  }
  return result;
}

export function reserveSources(ports, branch, viewer, meeting, present, packet, context, kept = new Set()) {
  const { work, budget } = ports;
  const current = viewer === 'player' ? [{ excerpt: context.beforeArrival === undefined ? context.inputText
    : context.beforeArrival + (context.arrived ?? context.departure) + context.inputText }] : context.current;
  const { scopes, related } = work.theatreSources(meeting ? work.guestReader : viewer, current, budget);
  const total = scopes.reduce((n, scope) => n + scope.pieces.length, 0);
  if (!total) return;
  const latest = recent(ports, branch, viewer, meeting, present);
  const base = { ...context, history: latest ? [latest] : [] };
  delete base.partialSource;
  const fits = pieces => fitsContent(packet, JSON.stringify({ ...base, ...project(pieces, total) }), budget);
  extend(kept, related(false), fits);
  // Never reserve a prefix of an oversized directory. Try the personal
  // sheet first and only keep whole short directories alongside the handoff.
  for (const scope of scopes.toReversed()) {
    if (!scope.resident || !scope.pieces.length) continue;
    const candidate = new Set([...kept, ...scope.pieces]);
    if (fits(candidate)) for (const piece of scope.pieces) kept.add(piece);
  }
  delete context.partialSource;
  Object.assign(context, project(kept, total));
  if (kept.size === total) return;
  return content => {
    const sent = JSON.parse(content);
    delete sent.partialSource;
    function accept(pieces) {
      const candidate = JSON.stringify({ ...sent, ...project(pieces, total) });
      if (!fitsContent(packet, candidate, budget)) return false;
      content = candidate;
      return true;
    }
    // The actual envelope now includes history, optional memory, relations,
    // tools and their system text. Never cut those to make a supplement fit.
    // The built-in history estimate charges at least a quarter token per
    // UTF-16 unit. A custom meter needs growing probes instead. Omit the
    // partial marker on probes: the complete packet won't have it either.
    const length = scopes.reduce((n, scope) => n + scope.length, 0);
    function fitsAll() {
      if (!budget.countTokens) return length / 4 <= budget.contextWindow - budget.maxTokens
        && accept(scopes.flatMap(scope => scope.pieces));
      const probe = [];
      let next = 1;
      for (const scope of scopes) for (const piece of scope.pieces) {
        probe.push(piece);
        if (probe.length === total) return accept(probe);
        if (probe.length < next) continue;
        if (!fitsContent(packet, JSON.stringify({ ...sent, ...project(probe) }), budget)) return false;
        next *= 2;
      }
    }
    if (fitsAll()) return content;
    const later = ports.mode.preview && (() => remainingMatches(packet, budget, { ...sent, ...project(kept, total) }));
    extend(kept, related(false), accept, later);
    extend(kept, related(true), accept, later);
    return content;
  };
}

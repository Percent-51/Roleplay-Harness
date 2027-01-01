import { isDeepStrictEqual } from 'node:util';
import { historyExcerpt } from './history-page.mjs';
import { memoryClues } from './retrieval.mjs';
import { requireLwn } from './work.mjs';

// Fit an entire supplement, dropping the fewest oldest ordinary rows from the encoded view.
// A listener's evidence can be inline; opening and the latest complete row always stay.
export function makeRoom(original, evidenceTurn, fit, pinnedTurns) {
  const required = row => !row.turnNumber || row.turnNumber === evidenceTurn || row === original.at(-1)
    || pinnedTurns?.has(row.turnNumber);
  const minimum = original.filter(required);
  if (minimum.length === original.length || !fit(minimum)) return false;
  let low = 0, high = original.length - minimum.length;
  while (low + 1 < high) {
    const skip = Math.floor((low + high) / 2);
    let dropped = 0;
    const rows = original.filter(row => required(row) || dropped++ >= skip);
    if (fit(rows)) high = skip;
    else low = skip;
  }
  return true;
}

const recallTool = {
  name: 'recall', description: '说话前若想起后来也许有变化，可单独回看一次。afterTurn 填 recalledHistory 中与眼前线索相合的旧楼号。',
  parameters: { type: 'object', additionalProperties: false, required: ['afterTurn'],
    properties: { afterTurn: { type: 'integer', minimum: 1 } } },
};
const reminder = 'recalledHistory 是你当时收到的原话，不证明现在仍是如此。';
const followup = 'recallFollowup.history 只是紧接的本人经历，未必有关。没有补充也照常接话，不推断他人经历。';

// Automatic association needs two independent clues in a single original.
// A deliberate query can also be an exact short name, including a single bigram.
export function searchClue(text, explicit, full) {
  const [group] = memoryClues([{ excerpt: text }], full);
  if (!explicit) return group;
  const exact = text.trim().toLowerCase();
  const pair = exact.match(/[\p{L}\p{N}]{2}/u)?.[0];
  if (!pair) return;
  const literal = value => value.toLowerCase().includes(exact);
  return { terms: group?.terms ?? [pair], literal, matches: value => literal(value) || group?.matches(value) };
}

// Only deliberately written queries have separate leads. Do not tokenize a
// player's input or an actor's observation to decide what they must mean.
export function writtenClues(text) {
  const phrase = searchClue(text, true, true);
  if (!phrase) return [];
  const groups = [phrase];
  const terms = text.trim().toLowerCase().split(/\s+/u);
  if (terms.length > 1) for (const term of new Set(terms)) {
    const clue = searchClue(term, true, true);
    if (clue) groups.push({ ...clue, matches: clue.literal });
  }
  return groups;
}

export function* locateClue(store, branchId, actorId, beforeTurn, group, explicit, foundLiteral) {
  const hits = new Map();
  function postings(gram, before) {
    const numbers = store.locateWitnessTurns({ actorId, branchId, beforeTurn: before, gram });
    requireLwn(Array.isArray(numbers) && numbers.length <= 4 && numbers.every((n, i) => Number.isSafeInteger(n)
      && n > 0 && n < before && (!i || n > numbers[i - 1])), 'LWN_STALE_SOURCE');
    return numbers;
  }
  let lower = 0, upper = beforeTurn;
  for (const gram of group.terms) {
    const numbers = postings(gram, beforeTurn);
    for (const n of numbers) hits.set(n, (hits.get(n) ?? 0) + 1);
    // The index returns both ends of each posting list in one snapshot.
    // An unseen complete phrase must lie in the gap of *every* term.
    if (numbers.length < 4) upper = 0;
    else {
      lower = Math.max(lower, numbers[1]);
      upper = Math.min(upper, numbers[2]);
    }
  }
  // At equal relevance preserve both the earliest account and its latest update.
  const ranked = [...hits.keys()].filter(n => explicit || hits.get(n) >= 2)
    .sort((a, b) => hits.get(b) - hits.get(a) || a - b);
  const groups = Map.groupBy(ranked, n => hits.get(n));
  for (const numbers of groups.values()) {
    // A cold posting isn't a receipt. Keep trying newer candidates until an
    // actual literal fits, then let the earliest account compete as before.
    if (group.latestFirst) {
      while (numbers.length && !foundLiteral()) yield numbers.pop();
    }
    if (numbers.length <= 2) yield* numbers;
    else yield* [numbers[0], numbers.at(-1), ...numbers.slice(1, -1)];
  }
  // Only a deliberate phrase lookup may advance the cursor. No scan on a
  // normal turn, and never use an index hit in place of a signed passage.
  if (!explicit || !foundLiteral || (group.terms.length < 2 && !group.singleTermPhrase)) return;
  while (upper > lower + 1 && !foundLiteral()) {
    const middle = postings(group.terms[0], upper).filter(n => n > lower);
    if (!middle.length) return;
    upper = middle[0];
    for (const n of middle.reverse()) {
      if (!hits.has(n)) yield n;
      if (foundLiteral()) return;
    }
  }
}

// Intersect postings within each current perception. No score or index hit
// authorizes a read; the original still has to match in one delivered excerpt.
function candidates(store, branchId, actorId, beforeTurn, clues, windowedRecall) {
  const postings = new Map(), scores = new Map();
  for (const { terms } of clues) {
    const counts = new Map();
    for (const gram of windowedRecall ? terms : terms.slice(0, Math.floor(48 / clues.length))) {
      if (!postings.has(gram)) {
        const numbers = store.locateWitnessTurns({ branchId, actorId, gram, beforeTurn });
        requireLwn(Array.isArray(numbers) && numbers.length <= 4 && numbers.every(n =>
          Number.isSafeInteger(n) && n > 0 && n < beforeTurn), 'LWN_STALE_SOURCE');
        postings.set(gram, new Set(numbers));
      }
      for (const n of postings.get(gram)) counts.set(n, (counts.get(n) ?? 0) + 1);
    }
    for (const [n, count] of counts) if (count >= 2) scores.set(n, Math.max(count, scores.get(n) ?? 0));
  }
  const ranked = [...scores.keys()].sort((a, b) => scores.get(b) - scores.get(a) || a - b);
  if (windowedRecall) return ranked;
  return [...new Set([...ranked.slice(0, 6), ...ranked.sort((a, b) => scores.get(b) - scores.get(a) || b - a).slice(0, 2)])];
}

const noteKind = 'lwn-personal-note';

// The cold index remembers a choice, never a copy of the actor's words.
export function archivePersonalNotes(state, sources, archivedAtTurn) {
  for (const source of sources) if (source.selfNote !== undefined) {
    const entry = { kind: noteKind, itemId: source.author, title: '', payload: {}, archivedAtTurn };
    state.pendingArchives = [...(state.pendingArchives ?? []), entry];
  }
}

// One request, one actor. Keep only selected originals as dependencies.
export function personalMemory({ store, branchId, actorId, head, current, single, read, fits, windowedRecall }) {
  const originals = new Map(), used = new Map(), starts = new Set(), delivered = new Set();
  let clues, windowStart, offered, exchangeTurn, fitsFollowup;
  let page, noteTurn;
  // Bind the outer edge of this actor's actual inbox, not the player's page.
  // A hidden row terminates the page; a second lookup cannot bridge it.
  function rememberPage(rows, boundary, excluded, reading) {
    page = { rows, limited: boundary.limited, hidden: boundary.hidden ?? 0, direct: boundary.exchangeTurn, excluded, reading };
  }
  function latestNote() {
    const rows = store.readArchivedEntries({ branchId, kind: noteKind, itemId: actorId, throughTurn: head });
    if (!rows.length) return;
    const [entry] = rows;
    const n = entry.archivedAtTurn;
    requireLwn(rows.length === 1 && entry.kind === noteKind && entry.itemId === actorId && entry.title === ''
      && isDeepStrictEqual(entry.payload, {}) && Number.isSafeInteger(n) && n > 0 && n <= head, 'LWN_STALE_SOURCE');
    return n;
  }
  function personalNote(packet, content) {
    if (!page || !head || !page.limited && !page.rows.length) return content;
    const n = latestNote();
    if (!n) return content;
    const result = ownPage(packet, content, n, 'selfNote');
    if (noteTurn) {
      const system = packet.system + 'selfNote 是你当时留给自己的想法，不是旁人的证词。后来有变化，按后来的经历自己判断。';
      if (fits({ ...packet, system }, result)) packet.system = system;
    }
    return result;
  }
  // A familiar face may originally have been just a silhouette. Their own
  // words, then and since, are better evidence than another person's label.
  function firstReply(packet, content, n, returning) {
    return ownPage(packet, content, n, 'performance', returning);
  }
  // A reminder grants no new audience. Fill a gap only from the owner's
  // complete page, without replacing newer evidence or a private note.
  function intention(packet, content, n) {
    content = ownPage(packet, content, n, 'nextMove', false);
    if (content === null || !page || n <= page.hidden || page.excluded.has(n)) return content;
    const view = JSON.parse(content);
    let recalled = view.recalledHistory ?? [];
    const present = new Set([...view.history, ...recalled].map(row => row.turnNumber));
    if (!present.has(n) || !present.has(page.rows[0]?.turnNumber)) return content;

    // A long exchange can cut the continuous tail short. Only try gaps in
    // the inbox already fetched, newest first, without displacing any page.
    for (const row of page.rows) {
      if (row.turnNumber <= n) break;
      if (page.excluded.has(row.turnNumber) || present.has(row.turnNumber)) continue;
      const recalledHistory = [...recalled, row].sort((a, b) => a.turnNumber - b.turnNumber);
      const candidate = JSON.stringify({ ...view, recalledHistory });
      if (!fits(packet, candidate)) continue;
      include(row);
      recalled = recalledHistory;
      present.add(row.turnNumber);
      content = candidate;
    }
    return content;
  }
  function ownPage(packet, content, n, kind, replaceOlder = true) {
    if (!page || n <= page.hidden || page.excluded.has(n)) return content;
    const view = JSON.parse(content);
    const previous = view.recalledHistory ?? [];
    if ([...view.history, ...previous].some(row => row.turnNumber === n)) {
      if (kind === 'selfNote') noteTurn = n;
      return content;
    }
    const source = read(n);
    if (!source?.row.perceptions.some(p => p.author === actorId && p.relation === 'own'
      && p.kind === kind && p.excerpt.trim())) return content;
    const recalledHistory = [...previous, source.row].sort((a, b) => a.turnNumber - b.turnNumber);
    function accept(history) {
      const candidate = JSON.stringify({ ...view, history, recalledHistory });
      if (!fits(packet, candidate)) return false;
      content = candidate;
      return true;
    }
    if (accept(view.history) || replaceOlder && makeRoom(view.history, page.direct, accept, noteTurn && new Set([noteTurn]))) {
      used.set(n, source);
      if (kind === 'selfNote') noteTurn = n;
    } else if (kind === 'nextMove') {
      // Only a verified intention that failed to fit can defer this speaker.
      return null;
    }
    return content;
  }
  function reader(sent) {
    if (!page) return;
    const visible = [...sent.history, ...(sent.recalledHistory ?? []), ...(sent.reading?.history ?? [])];
    const seen = new Set(visible.map(row => row.turnNumber));
    const missing = page.limited || page.rows.some(row => row.turnNumber && !seen.has(row.turnNumber));
    // The last direct exchange may be pinned *before* several more recent
    // observations. The first displayed number is not a coverage boundary.
    function* matching(group, exact, foundLiteral) {
      for (const row of page.rows) {
        if (!seen.has(row.turnNumber) && row.perceptions?.some(p => group.matches(p.excerpt))) yield row.turnNumber;
      }
      if (page.limited) {
        const before = page.rows.at(-1)?.turnNumber ?? head + 1;
        // Only the actor's explicit lookup can distinguish a longer literal
        // like C-17 from its sole indexed pair. A bare 17 needs no deeper probe.
        const clue = { ...group, latestFirst: exact,
          singleTermPhrase: group.terms.length === 1 && !group.literal(group.terms[0]) };
        yield* locateClue(store, branchId, actorId, before, clue, true, foundLiteral);
      }
    }
    // The last accepted performance can point back to a signed page, never
    // grant it. Reopen from this branch and bind both ends only if shown.
    const last = seen.has(head) && !page.excluded.has(head) ? page.reading : undefined;
    function previousReceipt() {
      const anchor = used.get(head) ?? read(head);
      requireLwn(anchor && isDeepStrictEqual(anchor.reading, last), 'LWN_STALE_SOURCE');
      return anchor;
    }
    const entry = last?.entry === undefined ? undefined : { order: last.entry, bind() {
      used.set(head, previousReceipt());
    } };
    function* previous() {
      if (!last?.pages) return;
      const anchor = previousReceipt();
      for (const { turnNumber, revision } of last.pages) {
        if (turnNumber <= page.hidden || page.excluded.has(turnNumber)) return;
        if (seen.has(turnNumber)) continue;
        const source = read(turnNumber);
        if (!source || source.revision !== revision) return;
        yield { row: source.row, bind() {
          used.set(head, anchor);
          used.set(turnNumber, source);
        } };
      }
    }
    // A pinned note records a belief at one instant. Its immediate sequel
    // need not repeat the subject. Only the author's own next performance
    // qualifies, never the next result from the inverted index.
    function afterNote(groups = clues) {
      if (!missing || !noteTurn || noteTurn >= head || !groups?.length) return;
      const next = noteTurn + 1;
      if (seen.has(next) || page.excluded.has(next) || noteTurn <= page.hidden) return;
      const anchor = visible.find(row => row.turnNumber === noteTurn);
      const matched = anchor?.perceptions.some(p => {
        const note = p.author === actorId && historyExcerpt(p, 'own', 'selfNote');
        return note && groups.some(group => group.matches(note));
      });
      if (!matched) return;
      const source = read(next, { replyOnly: true });
      if (!source?.row.perceptions.some(p => p.author === actorId && p.relation === 'own' && p.kind === 'performance')) return;
      originals.set(next, source);
      return source.row;
    }
    // Only follow a clue the person actually read. The shared physical
    // record cannot lend the player's page or grant a missing receipt.
    function* laterActions(groups, follow) {
      if (!missing || !groups.length) return;
      for (const row of [...visible]) {
        if (!row.turnNumber || row.turnNumber <= page.hidden || page.excluded.has(row.turnNumber)) continue;
        for (const p of row.perceptions ?? []) {
          const own = p.author === actorId && historyExcerpt(p, 'own', 'performance');
          if (!own || !groups.some(g => g.matches(own))) continue;
          for (const { at, excerpt } of follow(row.turnNumber, own)) {
            if (seen.has(at) || page.excluded.has(at) || at <= page.hidden) continue;
            const source = read(at);
            if (!source?.row.perceptions.some(r => r.author === actorId && r.relation === 'own'
              && r.kind === 'performance' && r.excerpt.includes(excerpt))) continue;
            originals.set(at, source);
            yield source.row;
          }
        }
      }
    }
    function protectedTurns() {
      const pinned = new Set();
      if (noteTurn) pinned.add(noteTurn);
      for (const row of page.rows) {
        if (!row.turnNumber || !seen.has(row.turnNumber)) continue;
        if (row.perceptions.some(p => p.kind === 'selfNote') || clues?.length && matched(row)) pinned.add(row.turnNumber);
      }
      return pinned;
    }
    // A previous loan limits renewal, not what this person can see today.
    function borrowed(row) {
      return last?.pages?.some(ref => ref.turnNumber === row.turnNumber);
    }
    return { direct: page.direct, noteTurn, missing, previous, entry, afterNote, laterActions, borrowed, protectedTurns, *find(group) {
      if (!missing) return;
      // Near matches keep their original order, so the literal pass may
      // encounter them in a different order. Count them without keeping pages.
      let remainingNear = 0;
      for (const exact of [true, false]) {
        let literal = false;
        for (const n of matching(group, exact, () => literal)) {
          if (seen.has(n) || page.excluded.has(n) || n <= page.hidden) continue;
          const original = read(n);
          if (!original?.row.perceptions.some(p => group.matches(p.excerpt))) continue;
          const full = original.row.perceptions.some(p => group.literal(p.excerpt));
          if (exact && !full) remainingNear++;
          if (full !== exact) continue;
          originals.set(n, original);
          yield original.row;
          // bind() has retained the signed source only if the page fit.
          originals.delete(n);
          if (exact && seen.has(n)) literal = true;
          if (!exact && --remainingNear === 0) return;
        }
        if (!remainingNear) return;
      }
    }, bind(row) {
      include(row);
      if (!seen.has(row.turnNumber)) visible.push(row);
      seen.add(row.turnNumber);
      return { turnNumber: row.turnNumber, revision: used.get(row.turnNumber).revision };
    } };
  }
  function matched(row) {
    return row.perceptions.some(p => clues.some(group => group.matches(p.excerpt)));
  }
  function isStart(row) {
    return row.turnNumber < windowStart && matched(row);
  }
  // Older hits are selected against the first cut. A second cut can put a
  // relevant reply on neither side of it. Reuse only this reader's signed
  // page, before compacting it or substituting names for its authors.
  function keepDisplaced(packet, content) {
    if (!page || !clues?.length) return content;
    const view = JSON.parse(content);
    const { history, recalledHistory = [] } = view;
    const first = history[0]?.turnNumber;
    if (!first || first <= windowStart) return content;
    const present = new Set(recalledHistory.map(r => r.turnNumber));
    const lost = [];
    for (const row of page.rows) {
      if (row.turnNumber < windowStart) break;
      if (row.turnNumber < first && !present.has(row.turnNumber) && matched(row)) lost.push(row);
    }
    if (!lost.length) return content;
    const newest = lost[0];
    const pinned = new Set([newest.turnNumber]);
    for (const row of history) if (matched(row) || row.perceptions.some(p => p.kind === 'selfNote')) pinned.add(row.turnNumber);
    // Discard ordinary background first, then older matches. Preserve the
    // most recent exchange and keep the actual packet in chronological order.
    const order = [...history.slice(0, -1), ...lost.reverse(), history.at(-1)];
    const moved = new Set(lost);
    let fixed = recalledHistory;
    function accept(rows) {
      const recalled = [...fixed, ...rows.filter(r => moved.has(r))].sort((a, b) => a.turnNumber - b.turnNumber);
      const candidate = JSON.stringify({ ...view, history: rows.filter(r => !moved.has(r)), recalledHistory: recalled });
      if (!fits(packet, candidate)) return false;
      content = candidate;
      return true;
    }
    if (accept(order) || makeRoom(order, page.direct, accept, pinned)) return content;

    // The first cut already held this newer match. Only automatic hits
    // whose every current cue it covers can yield their place to it.
    const hits = (row, group) => row.perceptions.some(p => group.matches(p.excerpt));
    const other = clues.filter(group => !hits(newest, group));
    const replaceable = recalledHistory.filter(row => originals.has(row.turnNumber)
      && row.turnNumber < windowStart && row.turnNumber !== page.direct
      && !row.perceptions.some(p => p.kind === 'selfNote') && !other.some(group => hits(row, group)));
    if (!replaceable.length) return content;
    for (const row of replaceable) moved.add(row);
    fixed = recalledHistory.filter(row => !moved.has(row));
    makeRoom([...order.slice(0, -1), ...replaceable, order.at(-1)], page.direct, accept, pinned);
    return content;
  }
  function find(beforeTurn, hiddenAt, excluded) {
    windowStart = beforeTurn;
    if (beforeTurn <= 1) return [];
    clues = memoryClues(current, windowedRecall);
    const found = [];
    for (const n of candidates(store, branchId, actorId, beforeTurn, clues, windowedRecall)) {
      if (excluded.has(n) || (hiddenAt && n <= hiddenAt)) continue;
      const original = read(n);
      if (!original || !matched(original.row)) continue;
      originals.set(n, original);
      found.push(original.row);
    }
    found.sort((a, b) => a.turnNumber - b.turnNumber);
    // A repeat after a withdrawal is a separate event. For preview, reserve
    // room for the latest match first, then different accounts. Older
    // identical pages still compete for space; delivery is chronological.
    const latest = windowedRecall && found.at(-1);
    const distinct = latest ? [latest] : [], repeats = [];
    const seen = new Set(latest ? [JSON.stringify(latest.perceptions)] : []);
    for (const [i, row] of found.entries()) {
      if (row === latest) break;
      // Consecutive, identical hearings with no other perception or reply
      // can share an automatic cue. Their actual pages remain searchable.
      if (windowedRecall && row.perceptions.length === 1 && row.perceptions[0].relation === 'heard'
        && found[i + 1].turnNumber === row.turnNumber + 1
        && isDeepStrictEqual(row.perceptions, found[i + 1].perceptions)) continue;
      const key = JSON.stringify(row.perceptions);
      if (!seen.has(key)) distinct.push(row);
      else if (windowedRecall) repeats.push(row);
      seen.add(key);
    }
    if (windowedRecall) return distinct.concat(repeats);
    return distinct.length <= 3 ? distinct : [distinct[0], distinct[1], distinct.at(-1)];
  }
  function include(row) {
    const original = originals.get(row.turnNumber) ?? read(row.turnNumber);
    requireLwn(original && isDeepStrictEqual(original.row, row), 'LWN_STALE_SOURCE');
    used.set(row.turnNumber, original);
  }
  function verify() {
    if (noteTurn) requireLwn(latestNote() === noteTurn, 'LWN_STALE_SOURCE');
    for (const [n, source] of used) requireLwn(isDeepStrictEqual(read(n), source), 'LWN_STALE_SOURCE');
  }
  function prepare(packet, content, direct) {
    // An empty clue list still allows ordinary recall, but never a follow-up.
    if (clues === undefined) return content;
    const sent = JSON.parse(content);
    exchangeTurn = direct;
    for (const row of sent.recalledHistory ?? []) {
      delivered.add(row.turnNumber);
      include(row);
      if (isStart(row)) starts.add(row.turnNumber);
    }
    originals.clear();
    if (!starts.size) return content;
    const system = packet.system + reminder;
    const tools = [...packet.tools, structuredClone(recallTool)];
    const empty = { afterTurn: Math.max(...starts), history: [] };
    // Budget both envelopes without asking whether a neighbour exists.
    const next = { system: system + followup, tools: packet.tools };
    fitsFollowup = base => fits(next, JSON.stringify({ ...base, recallFollowup: empty }));
    function accept(history) {
      const base = { ...sent, history };
      const initial = JSON.stringify(base);
      if (!fits({ ...packet, system, tools }, initial) || !fitsFollowup(base)) return false;
      offered = base;
      content = initial;
      return true;
    }
    if (single && (accept(sent.history) || makeRoom(sent.history, direct, accept))) {
      packet.tools = tools;
      packet.system = system;
    } else if (fits({ ...packet, system }, content)) packet.system = system;
    return content;
  }
  // A subsequent format-window cut must also govern the offered recall and neighbour exclusions.
  function retain(history) {
    if (!offered) return true;
    const base = { ...offered, history };
    if (!fitsFollowup(base)) return false;
    offered = base;
    return true;
  }
  function continuation(packet, result, tools) {
    const { toolCalls, text, finishReason } = result;
    const args = toolCalls[0]?.arguments;
    requireLwn(offered && text === '' && finishReason === 'tool_calls' && !result.tool_calls
      && toolCalls.length === 1 && args && Object.keys(args).length === 1
      && Number.isSafeInteger(args.afterTurn) && args.afterTurn > 0, 'LWN_TOOL');
    const base = offered;
    for (const row of base.history) delivered.add(row.turnNumber);
    offered = undefined;
    const afterTurn = starts.has(args.afterTurn) ? args.afterTurn : undefined;
    const next = { ...packet, tools: structuredClone(tools), system: packet.system + followup,
      callContext: { scene: 'lwn', phase: 'actor-recall' } };
    const history = [];
    let content = JSON.stringify({ ...base, recallFollowup: { afterTurn, history } });
    requireLwn(fits(next, content), 'LWN_BUDGET');
    if (afterTurn) for (let n = afterTurn + 1; n <= Math.min(afterTurn + 2, head); n++) {
      if (delivered.has(n)) break;
      const original = read(n);
      if (!original) break;
      const recallFollowup = { afterTurn, history: [...history, original.row] };
      function accept(rows) {
        const candidate = JSON.stringify({ ...base, history: rows, recallFollowup });
        if (!fits(next, candidate)) return false;
        content = candidate;
        return true;
      }
      if (!accept(base.history) && !makeRoom(base.history, exchangeTurn, accept)) break;
      history.push(original.row);
      used.set(n, original);
    }
    return { ...next, messages: [{ role: 'user', content }] };
  }
  return { find, isStart, keepDisplaced, prepare, retain, continuation, verify, rememberPage, reader, personalNote, firstReply, intention };
}

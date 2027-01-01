import { fitsContent } from './continuity.mjs';
import { sentExcerpt } from './history-page.mjs';
import { makeRoom, writtenClues } from './memory.mjs';
import { extend, project, remainingMatches, reopenEntry } from './theatre-source.mjs';

const lookup = {
  name: 'look_back',
  description: '若旧约、来历或规矩会改变你现在的选择，可用短称、物名或原话核对。reading 是你可知的原文，不保证现在仍然如此。'
    + '几个线索可用空格分开，读出新线索可继续追查，够用就直接接戏，不必复述。',
  parameters: { type: 'object', additionalProperties: false, required: ['query'],
    properties: { query: { type: 'string', minLength: 1 } } },
};

// The same person can read before speaking or deciding how to spend their day.
// A query cannot change the actor, branch, current perceptions or signal.
export async function performWithReading({ work, budget }, packet, perform, {
  memory, selection, guest, parting, optional, inspection, speakers, conversation, handlingFrom, laterEffort, handlingOnly,
}) {
  const body = JSON.parse(packet.messages[0].content);
  const { actorId } = packet;
  const inbox = handlingOnly ? undefined : memory.reader(body);
  const book = !handlingOnly && body.partialSource && work.theatreSources(guest ? work.guestReader : actorId, [], budget);
  let looking = !handlingOnly && inspection?.look;
  const spareOnly = inspection?.spareOnly;
  // A full inbox may have to move a page to make room for seeing. In
  // that case the displaced page must still be available for recall.
  const displaced = looking && !spareOnly && inbox && !fitsContent({ ...packet, tools: [...packet.tools, looking] },
    packet.messages[0].content, budget);
  const missing = inbox?.missing || displaced;
  let readingAvailable = !handlingOnly && (missing || body.partialSource);
  if (!readingAvailable && !looking && !handlingFrom) return perform(packet, optional);
  const material = book ? (missing ? '你亲历的旧事和可读的设定' : '你可读的设定') : '你亲历的旧事';
  const { visible, reading: pieces, complete, compared } = selection;
  if (conversation && book && inbox?.entry) selection.previous = reopenEntry(book, inbox.entry, visible, budget);
  const queries = new Set(), readPages = [];
  let receipts = [];
  const direct = inbox?.direct ?? guest?.prior;
  const chosen = new Set();
  if (inbox?.noteTurn) chosen.add(inbox.noteTurn);
  // This is a decision on a particular page, not a general search. A
  // lookup must not erase the plan or a later change already in view.
  if (body.reconsider) for (const { turnNumber } of body.history) {
    if (turnNumber >= body.reconsider.turnNumber) chosen.add(turnNumber);
  }
  let reading, compare, sightReport, focus, rechecked;

  // Remember a specific entry, not a whole search result or an arbitrary
  // item from it. Seeing one sentence doesn't imply seeing the entire rule.
  function fullyRead(row) {
    if (complete.has(row)) return true;
    let n = 0;
    for (const list of [visible, pieces]) for (const piece of list) {
      if (piece.row === row) n += piece.text.length;
    }
    return n === row.text.length;
  }

  // A lookup is not itself a story. Only the response actually adopted by
  // the caller can carry these private references into the next exchange.
  function finish(part) {
    const whisper = part.name === 'whisper' && part.address?.notes.whisper !== undefined;
    if (conversation && !part.corrected && !part.unusable
      && (!part.name || part.name === 'remember' || part.name === 'say_aloud' || part.name === 'relay' || whisper)) {
      if (adjacent && !inbox.borrowed(adjacent)) readPages.push(adjacent);
      if (readPages.length) part.notes = { ...part.notes, readPages: readPages.sort((a, b) => b.turnNumber - a.turnNumber) };
      if (focus && fullyRead(focus)) part.notes = { ...part.notes, readEntry: focus.order };
    }
    return part;
  }

  // A new result takes precedence. A fruitless search cannot make the
  // previous page new again, or silently take it away from the answer.
  function continueReading(envelope) {
    if (!conversation || !inbox?.missing || reading && !compare?.size) return envelope;
    let result = envelope, history = body.history;
    const prior = [];
    const system = reading ? envelope.system : envelope.system + 'reading 是你刚才翻过的旧页，未必与现在有关。留意后来的更正。';
    for (const source of inbox.previous()) {
      if (reading && !compare.has(source.row.turnNumber)) continue;
      const copy = structuredClone(source.row);
      speakers?.page(copy);
      const bind = parting && parting.project(actorId, [copy]);
      const previous = reading
        ? { ...reading, history: [...receipts, copy, ...prior].sort((a, b) => a.turnNumber - b.turnNumber) }
        : { history: [copy, ...prior] };
      function accept(rows) {
        const content = JSON.stringify({ ...body, history: rows, reading: previous });
        if (!fitsContent({ ...envelope, system }, content, budget)) return false;
        history = rows;
        result = { ...envelope, system, messages: [{ role: 'user', content }] };
        return true;
      }
      if (!accept(history)) {
        if (prior.length) break;
        const pinned = inbox.protectedTurns().union(chosen);
        // An automatic loan cannot replace a later experience already in view.
        // A deliberate comparison after a lookup keeps its own selection rules.
        if (!reading) for (const row of history) {
          if (row.turnNumber > source.row.turnNumber) pinned.add(row.turnNumber);
        }
        if (!makeRoom(history, direct, accept, pinned)) break;
      }
      source.bind();
      guest?.bind(JSON.stringify({ history: [source.row] }));
      bind?.();
      prior.unshift(copy);
    }
    return result;
  }

  // Reserve the latest ordinary row, the last direct exchange and everything
  // the actor has explicitly brought back. Only displace older background.
  function fit(envelope, reading, keepHistory = false) {
    function accept(history) {
      const content = JSON.stringify({ ...body, history, reading });
      if (!fitsContent(envelope, content, budget)) return false;
      body.history = history;
      packet.messages = [{ role: 'user', content }];
      return true;
    }
    return accept(body.history) || !handlingOnly && !keepHistory && makeRoom(body.history, direct, accept, chosen);
  }

  // An older intention and the actor's next actual reply belong in time
  // order. Never drop a tool, a recent exchange or a borrowed page for it.
  const nextReply = inbox?.afterNote();
  // Only the envelope that produced the accepted answer can lend this
  // extra page. Looking at an object or a new source can displace it.
  let adjacent;
  function withContext(base) {
    adjacent = undefined;
    const offered = continueReading(base);
    if (!nextReply) return offered;
    const view = JSON.parse(offered.messages[0].content);
    if (view.reading?.history.some(row => row.turnNumber === nextReply.turnNumber)) return offered;
    let result = offered;
    adjacent = deliver(inbox, nextReply, copy => {
      const recalledHistory = [...(view.recalledHistory ?? []), copy].sort((a, b) => a.turnNumber - b.turnNumber);
      const content = JSON.stringify({ ...view, recalledHistory });
      if (!fitsContent(offered, content, budget)) return false;
      result = { ...offered, messages: [{ role: 'user', content }] };
      return true;
    });
    return result;
  }

  function deliver(reader, row, accept) {
    const copy = structuredClone(row);
    speakers?.page(copy);
    const bind = parting && parting.project(actorId, [copy]);
    if (!accept(copy)) return;
    const ref = reader.bind(row);
    guest?.bind(JSON.stringify({ history: [row] }));
    bind?.();
    return ref;
  }

  function* matching(group) {
    for (const piece of book.lookup(group)) {
      if (visible.has(piece) || pieces.has(piece) || compared.has(piece)) continue;
      if (selection.previous?.row === piece.row) {
        rechecked = true;
        continue;
      }
      if (complete.has(piece.row)) compared.add(piece);
      else yield piece;
    }
  }

  function withLookup(base) {
    return { ...base,
      system: base.system + material + '没有全在眼前。需要才用 look_back，没翻到不表示没发生。',
      tools: [...base.tools, lookup] };
  }

  function offer(reading) {
    const recall = readingAvailable && withLookup(packet);
    // A resident acting independently keeps the same history, reply and
    // exit options. Only the final envelope can spend spare room on a look.
    if (spareOnly && looking) return recall && fit(recall, reading) ? recall : packet;
    if (looking) {
      const base = recall || packet;
      const both = { ...base, tools: [...base.tools, looking] };
      if (fit(both, reading)) return both;
    }
    if (recall && fit(recall, reading)) return recall;
    if (looking && recall) {
      const justLook = { ...packet, tools: [...packet.tools, looking] };
      if (fit(justLook, reading)) return justLook;
    }
  }

  while (readingAvailable || looking || handlingFrom) {
    const offered = offer(reading);
    if (!offered && !handlingFrom) break;
    const outgoing = withContext({ ...(offered ?? packet), messages: packet.messages });
    const part = await perform(outgoing, optional, sightReport, spareOnly && looking, handlingFrom);
    if (part.name === 'check_own') {
      handlingFrom = undefined;
      const system = packet.system + 'myHandling 只列你亲历的经手原话，不是余量。没看见的交接和后事不能据此断定。';
      if (part.handling) body.myHandling = part.handling;
      if (part.handling && fit({ ...packet, system }, reading)) packet.system = system;
      else {
        delete body.myHandling;
        const missed = packet.system + '没有核全本人的经手经历，不能当作没有。';
        if (fit({ ...packet, system: missed }, reading)) packet.system = missed;
      }
      if (!handlingOnly && !readingAvailable && !queries.size) readingAvailable = memory.reader(body)?.missing;
      continue;
    }
    if (part.name === 'look_here') {
      looking = undefined;
      const sight = await inspection.inspect();
      let seen = false;
      if (sight) {
        const current = body.current;
        body.current = [...current, ...(sight.views ?? [sight.view])];
        seen = fit(packet, reading);
        if (seen) sight.bind();
        else body.current = current;
      }
      const result = seen ? '你刚才看清的是 current 中 observation 的部分。其余仍凭你原先的见闻。'
        : '你刚才没看清。只听说不算在手里，不替人拿出、交给你或同意打开。你可按自己的打算问、拒绝、等一等或忙别的。';
      const system = packet.system + result;
      // With no new observation, reserve the existing history and the
      // next turn of lookup before spending spare room on the notice.
      const next = { ...packet, system };
      if (fit(!seen && readingAvailable ? withLookup(next) : next, reading, !seen)) {
        packet.system = system;
        sightReport = result;
      }
      if (seen && !readingAvailable) readingAvailable = memory.reader(body)?.missing;
      continue;
    }
    if (part.name !== lookup.name) return finish(part);
    // A returned passage can displace an ordinary row from the next view.
    // Previously read originals stay bound, but the old envelope is gone.
    const sent = JSON.parse(outgoing.messages[0].content);
    body.history = sent.history;
    const reader = memory.reader(sent);
    const query = part.args.query.trim().toLowerCase();
    const groups = query.isWellFormed() && !queries.has(query) ? writtenClues(query) : [];
    queries.add(query);
    // The reader skips visible pages. Protect the latest literal for every
    // lead before the first hit can displace another lead's evidence.
    for (const group of groups) {
      const latest = sent.history.findLast(row => row.turnNumber && row.perceptions.some(item => {
        const words = sentExcerpt(item);
        return words && group.literal(words);
      }));
      if (latest) chosen.add(latest.turnNumber);
    }
    rechecked = false;
    const oldSize = pieces.size;
    const before = pieces.size + receipts.length;
    function takePage(row, keepHistory = false) {
      const ref = deliver(reader, row, copy => {
        const history = [...receipts, copy].sort((a, b) => a.turnNumber - b.turnNumber);
        if (!fit(keepHistory ? offered : packet, { ...project(pieces), history }, keepHistory)) return false;
        receipts = history;
        return true;
      });
      if (ref) readPages.push(ref);
    }
    for (const group of groups) {
      if (reader) for (const row of reader.find(group)) takePage(row);
      if (book) {
        const readingFrom = list => ({ ...project(list), history: receipts });
        // Ignore even mandatory history for the optimistic bound; fit() still
        // protects the actual handoff and all receipts when admitting a hit.
        extend(pieces, matching(group), list => fit(packet, readingFrom(list)), () =>
          remainingMatches(packet, budget, { ...body, history: [], reading: readingFrom(pieces) }));
      }
    }
    const followup = reader?.afterNote(groups);
    if (followup) takePage(followup, true);
    if (reader && laterEffort) {
      for (const row of reader.laterActions(groups, laterEffort)) takePage(row, true);
    }
    if (pieces.size + receipts.length === before) {
      readingAvailable = false;
      const system = packet.system + '没有带回更多原文，不等于没发生。现在按已有经历接戏。';
      if (fitsContent({ ...packet, system }, packet.messages[0].content, budget)) packet.system = system;
      continue;
    }
    if (conversation && pieces.size > oldSize) {
      const added = [...pieces].slice(oldSize);
      const { row } = added[0];
      focus = !rechecked && row.kind === 'material' && added.every(p => p.row === row) ? row : undefined;
    }
    // A page already visible from the last exchange isn't a new hit. If the
    // actor asked for it alongside new sources, let it compete for spare room
    // after those sources, without renewing its receipt or authorizing a loop.
    const selected = new Set(receipts.map(row => row.turnNumber));
    compare = new Set(sent.reading?.history.filter(row => !selected.has(row.turnNumber)
      && row.perceptions.some(p => groups.some(group => group.matches(p.excerpt)))).map(row => row.turnNumber));
    reading = { ...project(pieces), history: receipts };
  }
  return finish(await perform(withContext(packet), optional, sightReport));
}

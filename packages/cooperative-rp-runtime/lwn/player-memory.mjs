import { isDeepStrictEqual } from 'node:util';
import { fitsContent } from './continuity.mjs';
import { checkSource, exchangeByline, playerHistory } from './experience.mjs';
import { locateClue, makeRoom, searchClue, writtenClues } from './memory.mjs';
import { recallsPerformance } from './retrieval.mjs';
import { contactFor, latestSignatures } from './theatre-acquaintances.mjs';
import { requireLwn } from './work.mjs';

// A leading space is outside the authored actor ID domain. The two texts are
// indexed separately; a player's conjecture is not a statement by the story.
const actorId = ' lwn:player';
export { actorId as playerIndex };
export function playerReceipt(input, story) {
  const perceptions = [{ kind: 'input', excerpt: input }];
  if (story) perceptions.push({ kind: 'story', excerpt: story });
  return { actorId, perceptionOnly: true, perceptions };
}

export const playerHistorySearch = {
  name: 'search_history', description: '需要时用旧称或原话翻查一次窗外往事，随后直接接戏。仅填文字线索。',
  parameters: { type: 'object', additionalProperties: false, required: ['query'],
    properties: { query: { type: 'string', minLength: 1 } } },
};
export const previewSearch = { ...playerHistorySearch, description: '需要时用旧称或原话翻查窗外往事，几个线索可用空格分开。只查一次，随后接戏。' };
const reminder = 'recalledHistory 是玩家当时的输入和所见正文，未必仍然如此；不能当作旁人的记忆或本次交棒原文。';
const afterSearch = '已翻查一次。historySearch.turnNumbers 是本次查到并带回的楼号；没有也继续接戏，不代表从未发生。';

export function signedPlayerPage(store, work, turn) {
  checkSource(turn, work);
  const { turnId, revision, inputText: input, narrativeText: story } = turn;
  const signed = store.trustedStatements(turn);
  const receipt = signed.filter(row => row.actorId === actorId);
  requireLwn(isDeepStrictEqual(receipt, [playerReceipt(input, story)]), 'LWN_STALE_SOURCE');
  const { sources, stop } = turn.trace.lwn;
  const performances = work.experiment === 'preview' && sources.filter(s => s.origin === 'story'
    && s.kind === 'performance').map(({ author, start, end, receivers, locationId, destinationId, atOrigin }) => {
    const text = story.slice(start, end);
    const own = author !== 'player' && receivers.includes(author) && signed.some(r => r.actorId === author
      && r.perceptions?.some(p => p.kind === 'performance' && p.relation === 'own'
        && p.author === author && p.excerpt === text));
    const person = own && text.trim() && contactFor(turn.trace.lwn, author);
    return { text, own, author, ...(person && { person }), ...(own && !atOrigin && !destinationId && { site: locationId }) };
  });
  // A person may have received the first joint greeting without speaking.
  // Keep the bylines for lookup only; only row ever goes into the packet.
  const greeting = work.experiment === 'preview' && sources.find(s => s.origin === 'input' && !s.public);
  const addressed = greeting && (greeting.address ?? greeting.receivers).flatMap(id => {
    const person = contactFor(turn.trace.lwn, id);
    if (!person?.origin?.grantSlot || !greeting.receivers.includes(id)) return [];
    return signed.some(r => r.actorId === id && r.perceptions?.some(p => p.author === 'player'
      && p.excerpt === greeting.original)) ? [person] : [];
  });
  return { turnId, revision, requestId: turn.trace.submitRequestId, row: playerHistory(turn), ...(stop && { stop }),
    performances, ...(addressed?.length && { addressed }) };
}

export function playerMemory({ work, store, budget }, branch, inputText, past) {
  const { branchId, state } = branch;
  const used = new Map();
  const laterReplies = new Set();
  let initial = true, selected = [];

  function read(turnNumber, optional = false) {
    const turn = store.readTurnByNumber({ branchId, turnNumber });
    if (optional && turn?.hiddenFromContext) return;
    requireLwn(turn?.branchId === branchId && turn.turnNumber === turnNumber && turn.turnId
      && Number.isSafeInteger(turn.revision) && !turn.hiddenFromContext && turn.tier === 'lwn', 'LWN_STALE_SOURCE');
    return signedPlayerPage(store, work, turn);
  }

  function verify() {
    for (const [n, original] of used) requireLwn(isDeepStrictEqual(read(n), original), 'LWN_STALE_SOURCE');
  }

  function bindPage(n, original) {
    requireLwn(!used.has(n) || isDeepStrictEqual(used.get(n), original), 'LWN_STALE_SOURCE');
    used.set(n, original);
  }

  // Reuse the exact links used by history search. The only words shown
  // here belong to the published introduction and the person's own reply.
  function introduced(n) {
    const cache = new Map();
    function page(i) {
      if (!cache.has(i)) cache.set(i, read(i, true));
      return cache.get(i);
    }
    const first = page(n);
    if (!first) return [];
    const people = [];
    for (const { id, origin, initial, reply } of past.exchanges(first, page)) {
      if (!origin.grantSlot) continue;
      people.push({ id, ref: String(people.length + 1), excerpt: origin.excerpt, reply: reply?.text,
        bind() { used.set(n, first); used.set(origin.grantTurn, initial); } });
    }
    return people;
  }

  // An address printed above a reply is not an address for everybody
  // mentioned in it. Show the front the original, public introduction,
  // without turning that description into a name or a new grant.
  function withBylines(packet, event) {
    if (!event && !packet.tools.some(tool => tool.name === 'guest')) return packet;
    const body = JSON.parse(packet.messages[0].content);
    const source = event?.audience ?? body;
    if (!source.contacts || !source.history) return packet;
    const rows = [...source.history, ...(source.recalledHistory ?? [])];
    const signatures = [...latestSignatures(rows)].sort((a, b) => b[1].turnNumber - a[1].turnNumber);
    if (!signatures.length) return packet;
    const system = packet.system + (event
      ? 'firstSeen 用 hereBefore 的出场原段指认人，不是当下在做的事，不表示看见了这次变化。辨不清就不代选。'
      : 'firstSeen 只是这页署名者当初出场的原段，不保证人在这里或说法属实。'
        + '他提过、指过的人不是他自己。只在旁白里出现过的人也可以用 guest 从其实际出场页接手，别把话交给唯一有署名的旁人。');
    const firstSeen = [];
    const cache = new Map(used);
    function page(n) {
      if (!cache.has(n)) cache.set(n, read(n, true));
      return cache.get(n);
    }
    let sent = packet;
    for (const [credit, { turnNumber, ref }] of signatures) {
      if (event && !event.observers.has(ref)) continue;
      // The first joint receipt can have several separate recipients.
      const grant = Number(String(credit).split('/')[0]);
      if (!Number.isSafeInteger(grant) || grant <= (work.lifeStart ?? 0) || grant > turnNumber) continue;
      const current = page(turnNumber), initial = page(grant);
      if (!current || !initial) continue;
      const person = initial.performances.map(p => p.person).concat(initial.addressed ?? [])
        .find(p => p && exchangeByline(p.origin) === credit);
      if (!person || person.turnNumber <= (work.lifeStart ?? 0) || person.turnNumber >= grant) continue;
      const first = page(person.turnNumber);
      if (!first) continue;
      const { origin } = person;
      requireLwn(latestSignatures([current.row]).get(credit)?.ref === ref && origin.requestId === first.requestId
        && origin.revision === first.revision && Number.isSafeInteger(origin.start) && origin.start >= 0
        && origin.excerpt?.trim() && first.row.story.startsWith(origin.excerpt, origin.start), 'LWN_STALE_SOURCE');
      // The event writer has no right to the player's letters or even the
      // rest of this page. Match the actual span, not a similar description.
      if (event) {
        const entry = event.scenes.get(person.turnNumber);
        if (!entry) continue;
        requireLwn(entry.turnId === first.turnId && entry.revision === first.revision, 'LWN_STALE_SOURCE');
        const offset = origin.start - entry.start;
        if (offset < 0 || !entry.view.scene.startsWith(origin.excerpt, offset)) continue;
      }
      const card = { ref, then: origin.excerpt };
      const content = JSON.stringify({ ...body, firstSeen: [...firstSeen, card] });
      if (!fitsContent({ ...packet, system }, content, budget)) continue;
      for (const p of [current, initial, first]) used.set(p.row.turnNumber, p);
      firstSeen.push(card);
      sent = { ...packet, system, messages: [{ role: 'user', content }] };
    }
    return sent;
  }

  // The player can work alone for several pages between a question and
  // its answer. Keep the last actual exchange distinct from that scenery.
  // A silent receipt or a newer phone call cannot stand in for a reply.
  function atScene(content, nearby) {
    const view = JSON.parse(content);
    const rows = [...view.history, ...(view.recalledHistory ?? [])];
    const displayed = new Map(rows.map(row => [row.turnNumber, row]));
    const participants = new Map();
    let turnNumber = 0, hasGuest = false;
    function consider(n, id, ref) {
      if (!n || n < (state.lwnPrevious?.turnNumber ?? 0) || !displayed.has(n)) return;
      if (n < turnNumber) return;
      if (n > turnNumber) participants.clear();
      turnNumber = n;
      participants.set(id, ref);
    }
    for (const { id } of view.contacts) consider(state.actors[id]?.lwnLastExchange, id, id);
    for (const { turnNumber: n, ref } of latestSignatures(rows).values()) {
      const person = nearby(displayed.get(n), ref.slice('guest:'.length));
      if (!person) continue;
      hasGuest = true;
      if (person.direct === n) consider(n, person.id, ref);
    }
    const result = { hasGuest, turnNumber };
    const cited = displayed.get(turnNumber);
    if (!turnNumber || turnNumber === state.turn || cited.via || !cited.story) return result;
    const original = used.get(turnNumber) ?? read(turnNumber);
    requireLwn(original.row.input === cited.input && original.row.story === cited.story, 'LWN_STALE_SOURCE');
    const voices = original.performances.filter(p => p.own && p.site === state.locationId
      && participants.has(p.author) && p.text.trim()).map(p => ({ by: participants.get(p.author), text: p.text }));
    if (!voices.length) return result;
    // Add the reminder only to a final foreground envelope with room
    // left after the tools, introductions and primary sources all fit.
    result.remind = packet => {
      const { inputText, ...front } = JSON.parse(packet.messages[0].content);
      const system = packet.system + 'lastExchangeHere 是此前当面接过戏的人自己的言行。别把后来旁白、草稿或本人的打算当成履行。';
      const candidate = JSON.stringify({ ...front, lastExchangeHere: { turnNumber, voices }, inputText });
      if (!fitsContent({ ...packet, system }, candidate, budget)) return packet;
      used.set(turnNumber, original);
      return { ...packet, system, messages: [{ role: 'user', content: candidate }] };
    };
    return result;
  }

  // An exact name on an already loaded page can be the introduction or a
  // correction. Protect both ends, using the same signed spans as a lookup.
  function inView(history, groups) {
    const hits = new Map();
    for (const group of groups) {
      function found({ turnNumber, input, story }) {
        if (!turnNumber || !(group.literal(input) || group.literal(story))) return false;
        const page = hits.get(turnNumber) ?? read(turnNumber);
        requireLwn(page.row.input === input && page.row.story === story, 'LWN_STALE_SOURCE');
        if (!group.literal(input) && !page.performances.some(p => group.literal(p.text))) return false;
        hits.set(turnNumber, page);
        return true;
      }
      if (history.findLast(found)) history.find(found);
    }
    return hits;
  }

  function prepare(packet, content, query, revisitTurn, optional = false) {
    const first = initial;
    initial = false;
    const explicit = query !== undefined;
    if (explicit) requireLwn(query.trim() && query.isWellFormed(), 'LWN_TOOL');
    const base = JSON.parse(content);
    const beforeTurn = base.history[0]?.turnNumber ?? state.turn + 1;
    const preview = work.experiment === 'preview';
    const inquiry = explicit && preview && !optional;
    if (beforeTurn <= 1 && !inquiry) return content;
    const groups = explicit && preview ? writtenClues(query)
      : [(first || explicit) && searchClue(query ?? inputText, explicit, preview)].filter(Boolean);
    // The window before adding a lookup result is not the delivered one.
    // An older match must not displace the latest wording already in reach.
    const recent = inquiry ? inView(base.history, groups) : new Map();
    if (beforeTurn <= 1 && !recent.size) return content;
    const system = packet.system + reminder;
    const follow = { ...packet, system: system + afterSearch };
    const offer = { ...packet, system, tools: [...packet.tools, work.experiment === 'preview' ? previewSearch : playerHistorySearch] };
    const plain = { ...packet, system };
    let history = base.history;
    const retained = [];
    const matches = new Set();
    // A departure can have no name in its prose. A name is a lookup hint,
    // never a destination, a delivery decision or a shortcut to actor memory.
    const departures = new Set();
    if (work.experiment === 'preview' && state.lwnStop?.inTransit) departures.add(state.lwnStop.arrival);
    if (work.experiment === 'preview') for (const id of state.lwnAway ?? []) {
      const ref = state.actors[id]?.lwnDeparture;
      if (ref && (query ?? inputText).includes(work.nameOf(id))) departures.add(ref.turnNumber);
    }
    function fit(envelope, originals, preserve = true) {
      const recalledHistory = originals.map(source => source.row).sort((a, b) => a.turnNumber - b.turnNumber);
      const outside = recalledHistory.map(row => row.turnNumber).filter(n => matches.has(n));
      function accept(rows) {
        const body = { ...base, history: rows, recalledHistory };
        if (explicit) {
          const inside = recent.size ? rows.filter(row => recent.has(row.turnNumber)).map(row => row.turnNumber) : [];
          body.historySearch = { turnNumbers: [...outside, ...inside] };
        }
        const candidate = JSON.stringify(body);
        if (!fitsContent(envelope, candidate, budget)) return false;
        if (envelope === offer && !fitsContent(follow, JSON.stringify({ ...base, history: rows,
          recalledHistory: [], historySearch: { turnNumbers: [] } }), budget)) return false;
        history = rows;
        content = candidate;
        return true;
      }
      if (accept(history)) return true;
      const pinned = new Set([...departures, ...laterReplies]);
      if (preserve) for (const n of recent.keys()) pinned.add(n);
      return makeRoom(history, revisitTurn, accept, pinned);
    }
    const envelope = explicit ? follow : plain;
    if (explicit) {
      // If the hits alone exceed the window, keep a real recent suffix. Do
      // not fail an otherwise usable turn, or advertise missing evidence.
      if (!fit(follow, []) && !(recent.size && fit(follow, [], false))) {
        if (optional) return;
        if (beforeTurn <= 1) return content;
        requireLwn(recent.size, 'LWN_BUDGET');
        recent.clear();
        requireLwn(fit(follow, []), 'LWN_BUDGET');
      }
      for (const { turnNumber } of history) if (recent.has(turnNumber)) bindPage(turnNumber, recent.get(turnNumber));
    }
    function include(original) {
      const { input, story } = original.row;
      // Identical replies can belong to different guests. Only the very same
      // receipt can replace a row that may be used to address one of them.
      const same = row => departures.has(original.row.turnNumber) || row.guestReply || original.row.guestReply
        || row.voices || original.row.voices || row.place || original.row.place
        ? row.turnNumber === original.row.turnNumber : row.input === input && row.story === story;
      if (history.some(same) || retained.some(source => same(source.row))) return true;
      if (!fit(envelope, [...retained, original])) return false;
      retained.push(original);
      return true;
    }
    // The post-arrival handoff can cite this exact row, even if the route
    // came from a manual search and was not in the original automatic hits.
    if (revisitTurn && !history.some(row => row.turnNumber === revisitTurn)) include(read(revisitTurn));
    for (const n of departures) {
      if (n >= beforeTurn) continue;
      const original = read(n, true);
      if (!original) continue;
      if (explicit && n !== state.lwnStop?.arrival) matches.add(n);
      include(original);
    }
    const originals = new Map();
    for (const group of groups) {
      if (beforeTurn <= 1) break;
      let literal = false;
      const deeper = explicit && preview ? () => literal : undefined;
      for (const n of locateClue(store, branchId, actorId, beforeTurn, group, explicit, deeper)) {
        if (!originals.has(n)) originals.set(n, read(n));
        const original = originals.get(n);
        const { input, story } = original.row;
        const match = original.performances ? original.performances.some(({ text, own }) => group.matches(text)
          || group === groups[0] && own && recallsPerformance(query ?? inputText, text)) : group.matches(story);
        if (!match && !group.matches(input)) continue;
        if (deeper && (group.literal(input) || original.performances.some(p => group.literal(p.text)))) literal = true;
        if (matches.has(n)) continue;
        if (explicit) matches.add(n);
        include(original);
      }
    }
    // A search is another independent model call. Carry the automatic matches
    // forward after the new hits, even if the requested term yielded nothing.
    for (const original of selected) if (original.row.turnNumber < beforeTurn) include(original);
    // A name may only occur on the day two people met. Preserve exact hits
    // first, then follow real replies without claiming they matched the query.
    if (explicit && past) {
      const readPage = n => {
        if (!originals.has(n)) originals.set(n, read(n, true));
        return originals.get(n);
      };
      const encounters = retained.filter(p => matches.has(p.row.turnNumber));
      for (const first of encounters) {
        for (const { initial, reply, latest } of past.exchanges(first, readPage)) {
          // An older promise alone can reverse the speaker's later choice.
          if (latest && !include(latest)) continue;
          if (latest) {
            laterReplies.add(latest.row.turnNumber);
            used.set(initial.row.turnNumber, initial);
          }
          if (reply) include(initial);
        }
      }
    }
    if (explicit) {
      const body = JSON.parse(content);
      body.historySearch.query = query;
      const full = JSON.stringify(body);
      if (fitsContent(follow, full, budget)) content = full;
    }
    if (first && fit(offer, retained)) packet.tools = offer.tools;
    else if (!explicit && !retained.length) return content;
    packet.system = envelope.system;
    selected = retained;
    for (const original of retained) used.set(original.row.turnNumber, original);
    return content;
  }
  // A gap in the writer's view can include a later change. Take a page
  // from this life only; bind just the pages actually used in the check.
  function inspectionPage(n) {
    if (n <= (work.lifeStart ?? 0) || n > state.turn) return;
    const original = read(n, true);
    if (!original) return;
    return { row: original.row, performances: original.performances, bind: () => bindPage(n, original) };
  }

  // The writer has proposed an address, not a search for the person.
  // A prior mention can explain the wording. It has no visit or byline
  // authority, and it cannot cross a life, a branch or a missing receipt.
  function earlierName(clue, before) {
    for (const n of locateClue(store, branchId, actorId, before, clue, true, () => false)) {
      const page = inspectionPage(n);
      if (!page) continue;
      const { input, story, unconfirmed } = page.row;
      const words = clue.literal(input) ? { input } : !unconfirmed && clue.literal(story) && { story };
      if (words) return { row: { turnNumber: n, ...words }, bind: page.bind };
    }
  }
  return { prepare, verify, introduced, withBylines, atScene, inspectionPage, earlierName, laterReplies };
}

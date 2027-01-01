import { isDeepStrictEqual } from 'node:util';
import { formatInstruction } from './entry.mjs';
import { actorFormatInstruction } from './performance.mjs';
import { historyPage, recallPage } from './history-page.mjs';
import { contactSource, checkSource, hasExchange, playerHistory, projectSources, witnessSite } from './experience.mjs';
import { matchesExperience } from './retrieval.mjs';
import { makeRoom, personalMemory } from './memory.mjs';
import { departureView } from './outside.mjs';
import { readInbox, receiptPage } from './inbox.mjs';
import { readTeamStoreChangeStamp } from '../team-engine/store.mjs';
import { actorHistory } from '../team-engine/turn-evidence.mjs';
import { verifyOffstageReceipt } from './offstage.mjs';
import { verifyDistance, verifyVisit } from './theatre-visit.mjs';
import { verifyWhileAway } from './theatre-interval.mjs';
import { verifyConversationReply } from './theatre-relay.mjs';
import { sceneIndex } from './places.mjs';
import { sceneHistory } from './scene-history.mjs';
import { checkGuestReceipt, guestPointer } from './guest-witness.mjs';
import { contactMode, lwnMode, requireLwn } from './work.mjs';
import { estimateHistoryTokens } from '../../agent-tavern-runtime/history-compaction.mjs';
import { estimateWorldBookTokens } from '../../agent-tavern-runtime/vendor/dsh-worldbook-budget.mjs';

export function estimate(text) {
  return { history: estimateHistoryTokens(text), host: estimateWorldBookTokens(text) };
}

export function modelInput({ system, messages, tools }) {
  return { messages: [{ role: 'system', content: system }, ...messages],
    tools: tools.map(fn => ({ type: 'function', function: fn })) };
}

// Both estimators add quarters or fifths and round once. Only a whole-token
// suffix may be added after rounding without rescanning a long user message.
const suffixUnits = estimate(JSON.stringify(actorFormatInstruction).slice(1, -1).repeat(20));
const wholeSuffix = suffixUnits.history % 20 === 0 && suffixUnits.host % 20 === 0;

function contentCost(packet, content, countTokens, retry = false) {
  const input = modelInput({ ...packet, messages: [{ role: 'user', content }] });
  let initial;
  if (countTokens) {
    initial = countTokens(input);
    requireLwn(Number.isSafeInteger(initial) && initial > 0, 'LWN_WINDOW');
  } else {
    const { history, host } = estimate(JSON.stringify(input));
    initial = Math.max(history, host);
    if (retry && wholeSuffix) return { initial, correction:
      Math.max(history + suffixUnits.history / 20, host + suffixUnits.host / 20) };
  }
  const correction = retry ? contentCost({ ...packet, system: packet.system + actorFormatInstruction },
    content, countTokens).initial : initial;
  return { initial, correction };
}

export function fitsContent(packet, content, { contextWindow, maxTokens, countTokens }) {
  return contentCost(packet, content, countTokens).initial <= contextWindow - maxTokens;
}

// Corrections reuse the initial user message. Fit their actual, mutually exclusive
// envelopes only after optional material, tools and compact history are settled.
export function fitCorrections(packet, content, budget, instructions, tools, evidenceTurn, memory) {
  const retries = instructions.map(suffix => ({ system: packet.system + suffix, tools }));
  const fitsRetries = text => retries.map(retry => fitsContent(retry, text, budget)).every(Boolean);
  if (fitsRetries(content)) return content;
  const base = JSON.parse(content);
  makeRoom(base.history, evidenceTurn, history => {
    const candidate = JSON.stringify({ ...base, history });
    if (!fitsRetries(candidate) || !fitsContent(packet, candidate, budget)
      || (memory && !memory.retain(history))) return false;
    content = candidate;
    return true;
  });
  // If even the minimum cannot be retried, preserve the original valid first attempt.
  return content;
}

export function validateWindow({ contextWindow, maxTokens, countTokens }) {
  requireLwn(Number.isSafeInteger(contextWindow) && Number.isSafeInteger(maxTokens)
    && maxTokens > 0 && contextWindow > maxTokens
    && (countTokens === undefined || typeof countTokens === 'function'), 'LWN_WINDOW');
}

// One branch and a paged set of source rows per engine. Cached projections
// never include the current stimulus, a tool ref, or the result of a search.
export function createContinuity(store, work, options) {
  validateWindow(options);
  const { contextWindow, maxTokens, countTokens, exclusive } = options;
  const { localMeetings, listenerTimeline, contactReturn, journey, witnessTimeline, exchange,
    privateContact, guestWitness, personalInbox, historyPage: pageEnabled, recallPage: recallEnabled,
    play, theatre, sceneHistory: localHistory } = lwnMode(work.experiment);
  const first = (work.lifeStart ?? 0) + 1;
  const cache = new Map();
  const recallReads = [];
  const historyReads = [];
  const sceneReads = [];
  let sceneState;
  const memories = [];
  const costs = new WeakMap();
  let branchId, head, revision, oldest, cycleOriginState;

  function verifyStories(items) {
    // A direct rewrite can change text without increasing the branch revision.
    // A returning actor can have two cached ranges separated by a long absence.
    // Verify each populated range, never the gap between them.
    for (const n of items.keys()) {
      if (items.has(n + 1)) continue;
      let limit = 1;
      while (items.has(n - limit)) limit++;
      const rows = store.readStoryTurns({ branchId, beforeTurn: n + 1, limit });
      requireLwn(rows.length === limit && rows.every((row, i) => {
        const turn = items.get(row.turnNumber)?.turn;
        return turn && (!personalInbox || (row.turnNumber === n - limit + 1 + i
          && (row.branchId === undefined || row.branchId === branchId)))
          && row.turnId === turn.turnId && row.inputText === turn.inputText
          && row.narrativeText === turn.narrativeText && !!row.hiddenFromContext === !!turn.hiddenFromContext;
      }), 'LWN_STALE_SOURCE');
    }
  }

  // A byline identifies the performer of one whole draft, not everyone quoted
  // in it. Neither a prior address nor the last nonempty story is a substitute.
  function performer(turn, locationId) {
    const rows = turn.trace.lwn.sources.filter(s => s.origin === 'story');
    const [row] = rows;
    if (rows.length !== 1 || row.kind !== 'performance' || row.start !== 0 || !turn.narrativeText
      || row.end !== turn.narrativeText.length || row.relayTo || row.transition === 'leave'
      || (row.destinationId ?? row.locationId) !== locationId
      || row.receivers.length !== 1 || row.receivers[0] !== row.author || !work.nameOf(row.author)) return;
    const receipts = store.trustedStatements(turn).filter(r => r.actorId === row.author);
    if (receipts.length === 1 && receipts[0].perceptions?.some(p => p.author === row.author
      && p.relation === 'own' && p.kind === 'performance' && p.excerpt === turn.narrativeText)) return row.author;
  }

  function verifyCredit({ author, locationId, turnId, revision: version, story }) {
    const turn = store.readTurnByNumber({ branchId, turnNumber: head });
    requireLwn(turn?.branchId === branchId && turn.turnNumber === head && turn.turnId === turnId
      && turn.revision === version && !turn.hiddenFromContext && turn.narrativeText === story, 'LWN_STALE_SOURCE');
    checkSource(turn, work);
    requireLwn(performer(turn, locationId) === author, 'LWN_STALE_SOURCE');
  }

  // Called after any recognition supplement has displaced older rows. A page in the
  // cross-turn cache is a candidate, not evidence that its contents are still current.
  function useHistory(content, front) {
    const body = JSON.parse(content);
    const items = new Map();
    for (const { turnNumber } of body.history) {
      if (turnNumber === 0) continue;
      const source = cache.get(turnNumber)?.turn;
      requireLwn(source?.branchId === branchId && source.turnNumber === turnNumber && !source.hiddenFromContext,
        'LWN_STALE_SOURCE');
      const { turnId, inputText, narrativeText } = source;
      items.set(turnNumber, { turn: { turnId, inputText, narrativeText } });
    }
    // Each final envelope has a separate proof, even for two audiences on the same turn.
    if (!items.size) return content;
    const scope = { items, branchId, revision: work.revision };
    historyReads.push(scope);
    if (!front || !items.has(head)) return content;
    const { locationId, actors } = front.state;
    const turn = cache.get(head).turn;
    const author = performer(turn, locationId);
    if (!author || actors[author]?.locationId !== locationId || !body.contacts.some(c => c.id === author)) return content;
    const candidate = JSON.stringify({ ...body, lastPerformanceBy: author });
    if (!fitsContent(front.packet, candidate, options)) return content;
    scope.credit = { author, locationId, turnId: turn.turnId, revision: turn.revision, story: turn.narrativeText };
    return candidate;
  }

  // The last front page has already been bound by useHistory. Retain the
  // player's own uninterrupted activity, never a discarded proposal or
  // someone else's words. No additional page is read or authorised here.
  function ownActivity(locationId, roadStart) {
    const rows = [];
    const scope = historyReads.at(-1);
    for (let n = head; scope?.items.has(n); n--) {
      const turn = cache.get(n)?.turn;
      if (!turn || turn.turnId !== scope.items.get(n).turn.turnId) break;
      const { sources } = turn.trace.lwn;
      const [scene] = sources;
      if (roadStart !== undefined && n > roadStart && scene.origin === 'input'
        && scene.kind === 'action' && scene.author === 'player' && scene.locationId === locationId
        && !scene.remote && !scene.destinationId && scene.original === turn.inputText) {
        rows.push({ turnNumber: n, input: turn.inputText });
        continue;
      }
      if (sources.length !== 1 || scene.origin !== 'story' || scene.author !== 'player'
        || scene.locationId !== locationId || scene.receivers.length || scene.public) break;
      rows.push({ turnNumber: n, input: turn.inputText });
    }
    return rows.reverse();
  }

  // A solo landing can have two sources: the walk and the first view inside.
  // The view belongs to the writer, never to a prospective listener.
  function arrivalScene(locationId) {
    const scope = historyReads.at(-1);
    const turn = cache.get(head)?.turn;
    if (!turn || scope?.items.get(head)?.turn.turnId !== turn.turnId || turn.hiddenFromContext) return;
    const { sources, stop } = turn.trace.lwn;
    const [edge, scene] = sources;
    if (stop?.inTransit || sources.length !== 2 || !['input', 'arrival'].includes(edge.origin)
      || edge.author !== 'player' || edge.destinationId !== locationId || edge.locationId === locationId
      || edge.public || edge.receivers.length || edge.withActor || edge.withActors || edge.passenger
      || scene.origin !== 'story' || scene.author !== 'player' || scene.kind !== 'performance'
      || scene.start !== 0 || scene.end !== turn.narrativeText.length || scene.locationId !== locationId
      || scene.receivers.length || scene.public || scene.unresolvedContact) return;
    scope.arrival = { turnId: turn.turnId, revision: turn.revision, sources };
    scope.stamp = undefined;
    return { turnNumber: head, story: turn.narrativeText };
  }

  function verify() {
    if (!personalInbox) {
      if (!exclusive) verifyStories(cache);
      return;
    }
    for (const scope of historyReads) {
      requireLwn(scope.branchId === branchId && scope.revision === work.revision, 'LWN_STALE_SOURCE');
      const stamp = readTeamStoreChangeStamp(store);
      if (typeof stamp === 'symbol' && scope.stamp === stamp) continue;
      verifyStories(scope.items);
      if (scope.credit) verifyCredit(scope.credit);
      if (scope.arrival) {
        const turn = store.readTurnByNumber({ branchId, turnNumber: head });
        requireLwn(turn?.turnId === scope.arrival.turnId && turn.revision === scope.arrival.revision
          && isDeepStrictEqual(turn.trace.lwn.sources, scope.arrival.sources), 'LWN_STALE_SOURCE');
      }
      scope.stamp = typeof stamp === 'symbol' && stamp === readTeamStoreChangeStamp(store) ? stamp : undefined;
    }
  }

  function release() {
    recallReads.length = 0;
    historyReads.length = 0;
    sceneReads.length = 0;
    sceneState = undefined;
    cycleOriginState = undefined;
    memories.length = 0;
  }

  function begin(branch) {
    release();
    cycleOriginState = branch.cycleOriginState;
    const next = branch.state.turn;
    if (localHistory) sceneState = branch.state;
    if (branchId !== branch.branchId || next !== head + 1 || branch.revision !== revision + 1) cache.clear();
    else verify();
    branchId = branch.branchId;
    head = next;
    revision = branch.revision;
    oldest = head + 1;
    for (const n of cache.keys()) if (n < head - contextWindow + 1) cache.delete(n);
  }

  function read(n) {
    if (!cache.has(n)) {
      const limit = cache.has(n - 1) ? 1 : Math.min(16, n);
      const rows = store.readRecentTurns({ branchId, beforeTurn: n + 1, limit });
      for (const turn of rows) cache.set(turn.turnNumber, { turn, views: new Map() });
    }
    oldest = Math.min(n, oldest);
    const item = cache.get(n);
    requireLwn(item && (!guestWitness || (item.turn.branchId === branchId && item.turn.turnNumber === n)), 'LWN_STALE_SOURCE');
    return item;
  }

  function publicHistory(turn, audience, locationId) {
    const visible = turn.trace.lwn.sources.filter(s => (locationId === undefined
      || (s.locationId === locationId && (audience.length || !s.receivers.length)))
      && audience.every(id => s.receivers.includes(id)));
    const perceptions = projectSources(visible, 'public', turn.inputText, turn.trace.lwn.story, work);
    if (localMeetings) {
      // Guest identity is resolved from this call's opaque choice, not an ID in scene history.
      for (const p of perceptions) if (p.kind === 'performance' && !work.nameOf(p.author)) p.author = 'public';
    }
    if (perceptions.length) return { turnNumber: turn.turnNumber, perceptions };
  }

  function actorProjection(turn, viewer, required = false, paged = false) {
    const { turnNumber } = turn;
    // Same signature filter and recipient projection as readVisibleTurn, on the native page's own row.
    const seen = paged ? { turnNumber, ...actorHistory({ actorResponses: store.trustedStatements(turn) }, viewer) }
      : store.readVisibleTurn({ branchId, turnNumber, viewer: { role: 'actor', actorId: viewer }, beforeTurn: head + 1 });
    if (guestWitness || required) {
      const expected = projectSources(turn.trace.lwn.sources, viewer, turn.inputText, turn.narrativeText, work);
      if (!required && !expected.length && !seen) return;
      requireLwn((!required || expected.length) && seen?.turnNumber === turnNumber
        && isDeepStrictEqual(seen.perceptions, expected), 'LWN_STALE_SOURCE');
    }
    if (work.experiment === 'preview') {
      verifyWhileAway(store, work, turn, viewer);
      verifyConversationReply(store, work, turn, viewer);
    }
    if (turn.trace.lwn.offstage) verifyOffstageReceipt(store, work, turn, viewer);
    const input = contactSource(turn.trace.lwn.sources);
    const meeting = input?.metAgain ? input : turn.trace.lwn.sources[1];
    if (meeting?.metAgain && meeting.receivers.includes(viewer) && work.nameOf(viewer)) {
      verifyVisit({ store, work }, { branchId, cycleOriginState }, turn, viewer);
    }
    if (input?.remote && input.receivers.includes(viewer) && work.nameOf(viewer)) {
      verifyDistance({ store, work }, { branchId, cycleOriginState }, turn, viewer);
    }
    if (seen?.perceptions?.length) return { turnNumber, perceptions: seen.perceptions };
  }

  function project({ turn, views }, viewer, audience, locationId) {
    requireLwn(turn, 'LWN_STALE_SOURCE');
    if (contactMode(work.experiment) && viewer === 'public') requireLwn(locationId, 'LWN_MOVEMENT');
    if (turn.hiddenFromContext) return;
    const key = viewer === 'public' ? JSON.stringify([locationId, audience]) : null;
    const prior = views.get(viewer);
    if (prior?.key === key) return prior.row;
    checkSource(turn, work);
    let row;
    if (viewer === 'player') row = playerHistory(turn);
    else if (viewer === 'public') row = publicHistory(turn, audience, locationId);
    else row = actorProjection(turn, viewer);
    views.set(viewer, { key, row });
    return row;
  }

  function signed(item, actorId, source, audience) {
    const { turn } = item;
    const privateExit = privateContact && source?.transition === 'leave' && source.public === false;
    if ((!source?.public && !privateExit) || source.author !== actorId || source.origin !== 'story'
      || source.kind !== 'performance' || !source.receivers.includes(actorId)) return false;
    const excerpt = turn.narrativeText.slice(source.start, source.end);
    return excerpt.trim() && project(item, actorId, audience)?.perceptions.some(p =>
      p.author === actorId && p.relation === 'own' && p.kind === 'performance' && !!p.private === !!privateExit && p.excerpt === excerpt);
  }

  // Only this actor's signed return can bypass the interval. The turn before
  // arrival points to their last departure on this branch, including after a fork.
  function departureBefore(item, viewer, audience) {
    const { turn } = item;
    if (turn.hiddenFromContext || turn.turnNumber < 3) return;
    if (item.jumps?.has(viewer)) return item.jumps.get(viewer);
    const arrival = turn.trace?.lwn?.sources.find(s => s.author === viewer && s.transition === 'return');
    if (!arrival || !signed(item, viewer, arrival, audience)) return;
    const before = store.readTurnState({ branchId, turnNumber: turn.turnNumber - 1 });
    const actor = before?.actors[viewer];
    const ref = actor?.lwnDeparture;
    if (!ref || before.workId !== work.revision || (!contactReturn && actor.locationId !== null) || before.present.includes(viewer)
      || ref.locationId !== before.locationId || ref.localPoint !== (before.localPoint ?? null)
      || !Number.isSafeInteger(ref.turnNumber) || ref.turnNumber < 1 || ref.turnNumber >= turn.turnNumber - 1) return;
    const earlier = read(ref.turnNumber);
    const departure = earlier.turn.trace?.lwn?.sources[ref.sourceIndex];
    if (departure?.transition !== 'leave' || !signed(earlier, viewer, departure, audience)) return;
    if (contactReturn) {
      requireLwn(arrival.locationId === before.locationId, 'LWN_DEPARTURE');
      departureView({ work, store, branch: { branchId, state: before }, actorId: viewer });
    }
    item.jumps ??= new Map();
    item.jumps.set(viewer, ref.turnNumber);
    return ref.turnNumber;
  }

  // Read the snapshot just outside the scan, not the head: a newer receipt may already be in history.
  function lastWitness(viewer, cutoff) {
    if (cutoff < first) return {};
    const snapshot = store.readTurnState({ branchId, turnNumber: cutoff });
    const actor = snapshot?.actors?.[viewer];
    requireLwn(snapshot?.workId === work.revision && snapshot.turn === cutoff && actor, 'LWN_STALE_SOURCE');
    const n = actor.lwnLastWitness;
    requireLwn(n === undefined || (Number.isSafeInteger(n) && n > 0 && n <= cutoff), 'LWN_STALE_SOURCE');
    const direct = exchange ? actor.lwnLastExchange : undefined;
    requireLwn(direct === undefined || (Number.isSafeInteger(direct) && direct > 0 && direct <= n), 'LWN_STALE_SOURCE');
    return { prior: n, direct };
  }

  function witnessAt(viewer, turnNumber, direct = false, guest, inspect, original) {
    const turn = original ?? store.readTurnByNumber({ branchId, turnNumber });
    requireLwn(turn?.branchId === branchId && turn.turnNumber === turnNumber, 'LWN_STALE_SOURCE');
    if (turn.hiddenFromContext) return;
    checkSource(turn, work);
    if (guest) {
      const { meeting, locationId } = guest;
      const state = store.readTurnState({ branchId, turnNumber });
      requireLwn(meeting.id === viewer && state?.workId === work.revision && state.turn === turnNumber
        && (witnessSite(turn.trace.lwn, viewer, state.locationId) === locationId
          || (work.experiment === 'preview' && meeting.lastMove > turnNumber))
        && direct === hasExchange(turn.trace.lwn, viewer), 'LWN_STALE_SOURCE');
      checkGuestReceipt(turn.trace.lwn, meeting, state.locationId);
    }
    if (direct) requireLwn(hasExchange(turn.trace.lwn, viewer), 'LWN_STALE_SOURCE');
    const row = actorProjection(turn, viewer, true, !!original);
    inspect?.(turn);
    return row;
  }

  function readingBy(turn, actorId) {
    const own = turn.trace.lwn.sources.find(row => row.author === actorId && (row.readPages || row.readEntry !== undefined));
    if (own) return { pages: own.readPages, entry: own.readEntry };
  }

  function memoryFor(actorId, current, single, guest, onReceipt) {
    const memory = personalMemory({ store, branchId, head, actorId, current, single,
      windowedRecall: work.experiment === 'preview',
      fits: (packet, content) => fitsContent(packet, content, options),
      read(turnNumber, { replyOnly = false } = {}) {
        const turn = store.readTurnByNumber({ branchId, turnNumber });
        requireLwn(turn?.branchId === branchId && turn.turnNumber === turnNumber && turn.turnId
          && Number.isSafeInteger(turn.revision), 'LWN_STALE_SOURCE');
        if (turn.hiddenFromContext) return;
        // Guests have no fixed actor snapshot. A posting must resolve to the
        // same guest's own receipt, at that location and with the same origin.
        if (!guest) checkSource(turn, work);
        const point = guest ? guestPointer(store, branchId, guest.meeting, turnNumber) : lastWitness(actorId, turnNumber);
        if (replyOnly && point.direct !== turnNumber) return;
        const row = guest ? witnessAt(actorId, turnNumber, point.direct === turnNumber, guest, undefined, turn)
          : actorProjection(turn, actorId);
        requireLwn((point.prior === turnNumber) === !!row
          && (point.direct === turnNumber) === hasExchange(turn.trace.lwn, actorId), 'LWN_STALE_SOURCE');
        if (!row) return;
        onReceipt?.(turn);
        return { row, turnId: turn.turnId, revision: turn.revision,
          ...(turnNumber === head && { reading: readingBy(turn, actorId) }),
          inputText: turn.inputText, narrativeText: turn.narrativeText };
      },
    });
    memories.push(memory);
    return { ...memory, single, onReceipt };
  }

  function recall(viewer, current, audience, windowStart, locationId, witness, direct, scenePage) {
    const scene = viewer === 'public';
    const local = scene && journey;
    if (windowStart <= 1 || viewer === 'player' || (scene && !local && work.experiment !== 'p2b2r2')) return [];
    if (local && (!locationId || !current.length)) return [];
    const query = current.map(s => s.excerpt).join(' ').slice(-256);
    const actorId = local ? sceneIndex(locationId) : viewer;
    const hits = store.recallWitness({ branchId, actorId, query, windowStart, beforeTurn: head + 1 });
    const rows = [];
    for (const { turn: n } of hits) {
      const known = [witness, direct].find(row => row?.turnNumber === n);
      if (known) {
        rows.push(known);
        continue;
      }
      if (scenePage) {
        requireLwn(Number.isSafeInteger(n) && n > 0 && n < windowStart, 'LWN_STALE_SOURCE');
        const row = scenePage.candidate(n);
        if (row?.perceptions.some(p => matchesExperience(current, p.excerpt))) rows.push(row);
        continue;
      }
      const item = cache.get(n) ?? { turn: store.readTurnByNumber({ branchId, turnNumber: n }), views: new Map() };
      if (scene || guestWitness) requireLwn(item.turn?.branchId === branchId && item.turn.turnNumber === n && n < windowStart, 'LWN_STALE_SOURCE');
      if (local && item.turn.hiddenFromContext) continue;
      // A local index hit may be wholly outside the current audience. Only check the source as a dependency
      // when its authorized projection actually fits the outgoing packet; never cache an unchecked preview.
      const row = local ? publicHistory(item.turn, audience, locationId) : project(item, viewer, audience);
      if (!row) continue;
      // Index terms can belong to a different audience on the very same turn.
      if (scene && !row.perceptions.some(p => matchesExperience(current, p.excerpt))) continue;
      rows.push(row);
    }
    return rows.sort((a, b) => a.turnNumber - b.turnNumber);
  }

  function recent(viewer, current, audience) {
    const start = Math.max(first, head - 7);
    const rows = [];
    for (let n = head; n >= start; n--) {
      const row = project(read(n), viewer, audience);
      if (row) rows.unshift(row);
    }
    return [...recall(viewer, current, audience, start), ...rows];
  }

  function fit(packet, context, viewer, audience, excluded, locationId, supplement, prior, meeting, requiredExchange,
    memory, correctionTools) {
    const rows = [];
    const guest = meeting && { meeting, locationId };
    const scenePage = localHistory && viewer === 'public'
      && sceneHistory(store, work, branchId, sceneState, locationId, audience, publicHistory);
    const inbox = personalInbox && packet.role === 'actor' && (guest || work.nameOf(viewer)) ? new Map() : null;
    const stamp = inbox && !guest ? readTeamStoreChangeStamp(store) : undefined;
    let witness, direct, exchangeTurn, hiddenAt;
    const room = contextWindow - maxTokens;
    const listening = listenerTimeline && packet.callContext?.privateOpportunity;
    const old = listening ? context.recalledExperience?.turnNumber : undefined;
    const inHistory = size => old !== undefined && old >= (rows[size - 1]?.turnNumber ?? head + 1) - 1;
    function encode(size, inline = inHistory(size)) {
      const history = rows.slice(0, size).reverse();
      if (!listening) return JSON.stringify({ ...context, history });
      const { current, recalledExperience, ...background } = context;
      if (inline) {
        const index = history.findIndex(row => row.turnNumber > old);
        history.splice(index < 0 ? history.length : index, 0, recalledExperience);
        return JSON.stringify({ ...background, history, current });
      }
      return JSON.stringify({ ...background, history, recalledExperience, current });
    }
    function completePacket(size, extra, windowStart, acceptedExchange) {
      let content;
      if (prior && size && rows[0].turnNumber === prior.turnNumber) {
        const history = rows.slice(0, size).reverse();
        const candidate = JSON.stringify({ ...context, history, previousPlayerAddress: prior.ref });
        // A format retry must reuse the exact same user message, including any optional hint.
        const correction = { ...packet, system: packet.system + formatInstruction };
        if (fitsContent(packet, candidate, options) && fitsContent(correction, candidate, options)) {
          prior.include(rows[0], cache.get(prior.turnNumber).turn);
          content = candidate;
        } else content = JSON.stringify({ ...context, history });
      } else content = encode(size);
      if (supplement) content = supplement(content);
      // Relations and material may have displaced ordinary history. Never renegotiate that choice for an extra row.
      if (extra) {
        const recalledHistory = [...(context.recalledHistory ?? []), extra].sort((a, b) => a.turnNumber - b.turnNumber);
        // JSON omitted the empty recall slot. Restore it ahead of the private note and supplements.
        const base = JSON.parse(content);
        const { outsideExperience, recalledMaterial, relationHint, relations, ...body } = base;
        const candidate = JSON.stringify(base.recalledHistory ? { ...base, recalledHistory }
          : { ...body, recalledHistory, outsideExperience, recalledMaterial, relationHint, relations });
        if (fitsContent(packet, candidate, options)) {
          content = candidate;
          context.recalledHistory = recalledHistory;
        }
      }
      if (memory && work.experiment === 'preview' && windowStart !== undefined) {
        content = memory.keepDisplaced(packet, content);
      }
      const measure = text => contentCost(packet, text, countTokens, memory.single || play);
      let page;
      // Guest binding verifies the literal perceptions in the outgoing packet;
      // preserve that representation rather than the fixed cast's compact page.
      if (!guest && recallEnabled && memory && context.recalledHistory?.length) {
        // Mentioned relations may have displaced an exchange that fit before supplementation.
        page = recallPage({ content, rows, inbox, measure, room, windowStart, theatre,
          extra: extra ?? acceptedExchange, isStart: memory.isStart });
        if (page) {
          content = page.content;
          context.recalledHistory = page.recalledHistory;
        }
      }
      if (memory) content = memory.prepare(packet, content, exchangeTurn);
      // Only the final envelope counts, never a candidate tried while fitting the budget.
      if (inbox) {
        const sent = JSON.parse(content);
        if (requiredExchange && !sent.history.some(r => r.turnNumber === requiredExchange)
          && !sent.recalledHistory?.some(r => r.turnNumber === requiredExchange)) return null;
        page ??= !guest && pageEnabled && memory && historyPage({ sent, content, rows, inbox, measure, theatre });
        if (page) content = page.content;
        let receipts = page?.history ?? sent.history;
        if (correctionTools) {
          const fitted = fitCorrections(packet, content, options, [actorFormatInstruction], correctionTools, exchangeTurn, memory);
          if (fitted !== content) {
            content = fitted;
            const retained = new Set(JSON.parse(content).history.map(row => row.turnNumber));
            receipts = receipts.filter(row => retained.has(row.turnNumber));
          }
        }
        // The parsed envelope and origin stay private to this fit. begin() drops all such proofs.
        const verified = typeof stamp === 'symbol' && stamp === readTeamStoreChangeStamp(store)
          ? { stamp, branchId, head, revision: work.revision, viewer } : undefined;
        for (const row of receipts) {
          const origin = inbox.get(row.turnNumber);
          if (origin) {
            if (page?.recalledHistory) {
              requireLwn(origin.turnId && Number.isSafeInteger(origin.revision), 'LWN_STALE_SOURCE');
              origin.checkRevision = true;
            }
            recallReads.push({ row, viewer, audience, guest, origin, verified });
          }
        }
      }
      if (scenePage) {
        sceneReads.push(scenePage.bind(content));
        return content;
      }
      if (context.recalledExperience) recallReads.push({ row: context.recalledExperience, viewer, audience,
        fromExchange: context.recalledExperience.turnNumber === exchangeTurn });
      for (const row of context.recalledHistory ?? []) recallReads.push({ row, viewer, audience, locationId, guest,
        fromWitness: row === witness, fromExchange: row.turnNumber === exchangeTurn });
      return content;
    }
    const input = (size, inline) => modelInput({ ...packet, messages: [{ role: 'user', content: encode(size, inline) }] });
    const sums = [{ history: 0, host: 0 }];
    function add(row) {
      if (!countTokens) {
        // The user JSON is escaped once more on the wire. Round each cached
        // contribution up, then use the full envelope only on a rounding edge.
        if (!costs.has(row)) costs.set(row, estimate(JSON.stringify(JSON.stringify(row)).slice(1, -1)));
        const cost = costs.get(row);
        const last = sums.at(-1);
        const comma = rows.length ? 0.25 : 0;
        sums.push({ history: last.history + cost.history + comma, host: last.host + cost.host + comma });
      }
      rows.push(row);
    }
    function fixedCost() {
      if (countTokens) return;
      // The selected experience stays mandatory in either layout. Cache both empty envelopes;
      // adding the first ordinary history row beside an inline experience costs one comma.
      const tail = estimate(JSON.stringify(input(0, false)));
      const inline = old === undefined ? null : estimate(JSON.stringify(input(0, true)));
      return { tail, inline };
    }
    let fixed = fixedCost();
    function fits(size) {
      if (countTokens) {
        const count = countTokens(input(size));
        requireLwn(Number.isSafeInteger(count) && count > 0, 'LWN_WINDOW');
        return count <= room;
      }
      const inline = inHistory(size);
      const base = inline ? fixed.inline : fixed.tail;
      const upper = Math.max(base.history + sums[size].history, base.host + sums[size].host)
        + (inline && size ? 0.25 : 0);
      if (upper <= room) return true;
      if (upper - size - 1 >= room) return false;
      const exact = estimate(JSON.stringify(input(size)));
      return Math.max(exact.host, exact.history) <= room;
    }
    if (!fits(0)) return null;
    let probe = 8;
    const canSkip = (contactReturn || work.experiment === 'p2b2r2') && !!work.nameOf(viewer);
    let empty = 0;
    let start = Math.max(first, head - contextWindow + 1);
    let complete = true;
    function acceptRow(row) {
      add(row);
      if (rows.length >= contextWindow) return false;
      if (rows.length !== probe) return true;
      probe *= 2;
      return fits(rows.length);
    }
    if (scenePage) {
      start = first;
      complete = scenePage.scan(acceptRow);
    } else if (inbox) {
      start = first;
      let reading;
      const page = readInbox({ head, excluded,
        page: typeof stamp === 'symbol' ? receiptPage(store, branchId, viewer) : undefined,
        locate: cutoff => guest ? guestPointer(store, branchId, meeting, cutoff) : lastWitness(viewer, cutoff),
        receipt: (n, direct, cutoff, original) => witnessAt(viewer, n, direct, guest, turn => {
          requireLwn(direct === hasExchange(turn.trace.lwn, viewer), 'LWN_STALE_SOURCE');
          if (n === head && direct) reading = readingBy(turn, viewer);
          if (canSkip) departureBefore({ turn, views: new Map() }, viewer, audience);
          memory?.onReceipt?.(turn);
          inbox.set(n, { turnId: turn.turnId, revision: turn.revision, direct, cutoff });
        }, original),
        add: acceptRow,
      });
      complete = !page.limited;
      exchangeTurn = page.exchangeTurn;
      hiddenAt = page.hidden;
      if (work.experiment === 'preview') memory?.rememberPage(rows, page, excluded, reading);
    } else for (let n = head; n >= start; n--) {
      const item = read(n);
      const omit = excluded.has(n);
      const departure = canSkip && departureBefore(item, viewer, audience);
      if (departure) {
        start = Math.max(first, start - (n - departure - 1));
        n = departure + 1;
      }
      if (omit) continue;
      const row = project(item, viewer, audience, locationId);
      if (!row) {
        // Another place or a long absence must not turn a sparse view into a full archive scan.
        if (contactMode(work.experiment) && ++empty >= 64) {
          complete = false;
          if (guest || (witnessTimeline && work.nameOf(viewer))) {
            const { prior, direct: lastDirect } = guest ? guestPointer(store, branchId, meeting, n - 1)
              : lastWitness(viewer, n - 1);
            exchangeTurn = lastDirect;
            if (prior === undefined && !guest) {
              const opening = work.openingFor(viewer, audience);
              if (opening) add(opening);
            } else if (prior !== undefined && !excluded.has(prior)) witness = witnessAt(viewer, prior, prior === exchangeTurn, guest);
            if (exchangeTurn !== undefined && exchangeTurn !== prior && !excluded.has(exchangeTurn)) {
              direct = witnessAt(viewer, exchangeTurn, true, guest);
            }
          }
          break;
        }
        continue;
      }
      add(row);
      if (rows.length === probe) {
        if (!fits(probe)) { complete = false; break; }
        probe *= 2;
      }
    }
    if (start === first && complete && (viewer !== 'public' || !locationId || locationId === work.opening.locationId)) {
      const opening = work.openingFor(viewer, audience);
      if (opening) add(opening);
    }
    function largest(upper) {
      if (fits(upper)) return upper;
      let lower = 0;
      while (lower + 1 < upper) {
        const size = Math.floor((lower + upper) / 2);
        if (fits(size)) lower = size;
        else upper = size;
      }
      return lower;
    }
    let accepted = largest(rows.length);
    if (head < first && accepted !== rows.length) return null;
    if (complete && start === first && accepted === rows.length) return completePacket(accepted);
    const windowStart = rows[accepted - 1]?.turnNumber ?? head + 1;
    // The legacy short-cue lookup flattens current into one string. During
    // a group exchange only the per-perception inbox search may rank hits.
    const separate = memory && work.experiment === 'preview' && context.current.length > 1;
    const hits = separate ? [] : recall(viewer, context.current, audience, windowStart, locationId, witness, direct, scenePage)
      .filter(row => !excluded.has(row.turnNumber) && (!hiddenAt || row.turnNumber > hiddenAt));
    const selected = [];
    const onlyOpeningMissing = complete && rows.at(-1)?.turnNumber === 0 && accepted === rows.length - 1;
    const preferred = memory && !onlyOpeningMissing ? memory.find(windowStart, hiddenAt, excluded) : [];
    const candidates = [...preferred, ...hits.reverse().filter(hit => !preferred.some(row => row.turnNumber === hit.turnNumber))];
    for (const hit of candidates) {
      context.recalledHistory = [hit, ...selected];
      if (preferred.length) context.recalledHistory.sort((a, b) => a.turnNumber - b.turnNumber);
      fixed = fixedCost();
      if (fits(accepted ? 1 : 0)) selected.unshift(hit);
    }
    if (candidates.length) {
      if (preferred.length) selected.sort((a, b) => a.turnNumber - b.turnNumber);
      if (selected.length) context.recalledHistory = selected;
      else delete context.recalledHistory;
      fixed = fixedCost();
      accepted = largest(accepted);
    }
    if (witness && !hits.includes(witness)) {
      context.recalledHistory = [...selected, witness].sort((a, b) => a.turnNumber - b.turnNumber);
      fixed = fixedCost();
      if (!fits(accepted)) {
        if (selected.length) context.recalledHistory = selected;
        else delete context.recalledHistory;
      }
    }
    let acceptedExchange;
    if (inbox && exchangeTurn && !excluded.has(exchangeTurn) && !selected.some(r => r.turnNumber === exchangeTurn)) {
      acceptedExchange = rows.slice(0, accepted).find(r => r.turnNumber === exchangeTurn);
      if (!acceptedExchange) direct = witnessAt(viewer, exchangeTurn, true, guest);
    }
    return completePacket(accepted, direct && !hits.includes(direct) ? direct : undefined, windowStart, acceptedExchange);
  }

  function verifyRecall() {
    for (const verifyScene of sceneReads) verifyScene();
    // Recall can point outside every cached page. A rewrite need not advance revision.
    const stamp = personalInbox && recallReads.length ? readTeamStoreChangeStamp(store) : undefined;
    for (const { row, viewer, audience, locationId, fromWitness, fromExchange, guest, origin, verified } of recallReads) {
      if (verified && verified.stamp === stamp && verified.branchId === branchId && verified.head === head
        && verified.revision === work.revision && verified.viewer === viewer) continue;
      const { turnNumber } = row;
      if (origin) {
        const point = guest ? guestPointer(store, branchId, guest.meeting, origin.cutoff) : lastWitness(viewer, origin.cutoff);
        requireLwn(point.prior === turnNumber && (point.direct === turnNumber) === origin.direct, 'LWN_STALE_SOURCE');
        const current = witnessAt(viewer, turnNumber, origin.direct, guest, turn => {
          requireLwn(turn.turnId === origin.turnId && (!origin.checkRevision || turn.revision === origin.revision), 'LWN_STALE_SOURCE');
        });
        requireLwn(isDeepStrictEqual(row, current), 'LWN_STALE_SOURCE');
        continue;
      }
      if (fromWitness || fromExchange) {
        requireLwn(isDeepStrictEqual(row, witnessAt(viewer, turnNumber, fromExchange, guest)), 'LWN_STALE_SOURCE');
        continue;
      }
      const turn = store.readTurnByNumber({ branchId, turnNumber });
      requireLwn(turn?.branchId === branchId && turn.turnNumber === turnNumber && isDeepStrictEqual(row,
        project({ turn, views: new Map() }, viewer, audience, locationId)), 'LWN_STALE_SOURCE');
    }
  }

  function finish() {
    verify();
    verifyRecall();
    for (const memory of memories) memory.verify();
    for (const n of cache.keys()) if (n < oldest) cache.delete(n);
  }
  return { begin, recent, fit, finish, verifyRecall, useHistory, ownActivity, arrivalScene, memoryFor, release };
}

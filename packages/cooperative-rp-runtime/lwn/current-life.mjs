import { isDeepStrictEqual } from 'node:util';
import { closingTime, finishWorld, localTime } from './calendar.mjs';
import { checkSource, dangerScene } from './experience.mjs';
import { fitsContent } from './continuity.mjs';
import { locateClue, makeRoom, searchClue, writtenClues } from './memory.mjs';
import { playerIndex, playerReceipt, previewSearch, signedPlayerPage } from './player-memory.mjs';
import { firstExchange, originalExchanges } from './theatre-portraits.mjs';
import { verifiedStop } from './theatre-revisit.mjs';
import { interveningHere } from './theatre-traces.mjs';
import { requireLwn } from './work.mjs';

// Keep the story and all its request IDs intact. The new life has no contact,
// site, appointment, or personal-note authority over an earlier one. This is
// a read view, not a second database and not a native store change stamp.
function currentPages(store, start) {
  return Object.freeze({
    getActiveBranchId: store.getActiveBranchId,
    readBranch: store.readBranch,
    readForeground: store.readForeground,
    trustedStatements: store.trustedStatements,
    readTurnState: key => key.turnNumber >= start ? store.readTurnState(key) : undefined,
    readTurnByNumber: key => key.turnNumber > start ? store.readTurnByNumber(key) : undefined,
    readVisibleTurn: key => key.turnNumber > start ? store.readVisibleTurn(key) : undefined,
    readStoryTurns: key => store.readStoryTurns(key).filter(row => row.turnNumber > start),
    readRecentTurns: key => store.readRecentTurns(key).filter(row => row.turnNumber > start),
    readArchivedEntries: key => store.readArchivedEntries(key).filter(row => row.archivedAtTurn > start),
    // Select both ends within this life. Older matches must not displace
    // the first agreement or its correction before the caller sees them.
    locateWitnessTurns: key => store.locateWitnessTurns({ ...key, afterTurn: start }).filter(n => n > start),
    recallWitness: key => store.recallWitness(key).filter(row => row.turn > start),
  });
}

function endOfLife(turn, work) {
  const record = turn.trace.lwn.return;
  const { ending, from, start } = record;
  requireLwn(typeof ending === 'string' && ending.trim()
    && turn.narrativeText === ending + '\n\n' + work.calendar.returnPoint.awakening, 'LWN_STALE_SOURCE');
  // Older saves recorded only the player's ending. Never invent a later
  // offstage event for them, or read that event as the player's memory.
  if (Object.hasOwn(record, 'aftermath')) requireLwn(isDeepStrictEqual(record.aftermath,
    closingTime(work.calendar, from, start.count)), 'LWN_STALE_SOURCE');
  return ending;
}

function verifyAwakening(store, work, page) {
  const { branchId, turnNumber } = page;
  const then = store.readTurnState({ branchId, turnNumber });
  const { time, locationId } = work.calendar.returnPoint;
  requireLwn(then?.workId === work.revision && then.turn === turnNumber && then.time === time
    && then.locationId === locationId && isDeepStrictEqual(then.lwnLife, page.trace.lwn.return.start), 'LWN_STALE_SOURCE');
}

function returnedPage(store, work, branchId, mark) {
  const turn = store.readTurnByNumber({ branchId, turnNumber: mark.since });
  requireLwn(turn?.branchId === branchId && turn.turnNumber === mark.since && turn.tier === 'lwn'
    && turn.turnId && Number.isSafeInteger(turn.revision) && isDeepStrictEqual(turn.trace?.lwn?.return?.start, mark),
  'LWN_STALE_SOURCE');
  checkSource(turn, work);
  endOfLife(turn, work);
  const receipt = playerReceipt(turn.inputText, turn.narrativeText);
  requireLwn(isDeepStrictEqual(store.trustedStatements(turn).filter(row => row.actorId === receipt.actorId), [receipt]),
    'LWN_STALE_SOURCE');
  return turn;
}

// The snapshot on the death page is already at the new anchor. Date the
// player's decision against the old scene, never against the awakening.
function lastSetting(store, work, turn) {
  const { previous, cause, from, locationId, start, sceneRevisions, withResponses } = turn.trace.lwn.return;
  const { branchId, turnNumber } = turn;
  requireLwn(Number.isSafeInteger(previous) && previous > 0 && start.since === turnNumber
    && (withResponses === undefined || withResponses === true && sceneRevisions !== undefined)
    && (sceneRevisions === undefined ? previous === turnNumber - 1
      : Array.isArray(sceneRevisions) && sceneRevisions.length > 1 && previous + sceneRevisions.length === turnNumber),
  'LWN_STALE_SOURCE');
  const key = { branchId, turnNumber: previous };
  const before = store.readTurnByNumber(key);
  if (before?.hiddenFromContext) return;
  requireLwn(before?.branchId === branchId && before.turnNumber === previous && before.tier === 'lwn'
    && before.turnId && Number.isSafeInteger(before.revision) && !before.trace?.lwn?.return
    && typeof cause === 'string' && cause.trim(), 'LWN_STALE_SOURCE');
  checkSource(before, work);
  requireLwn(dangerScene(before.trace.lwn, locationId)?.story.includes(cause), 'LWN_STALE_SOURCE');
  const receipt = playerReceipt(before.inputText, before.narrativeText);
  requireLwn(isDeepStrictEqual(store.trustedStatements(before).filter(r => r.actorId === receipt.actorId), [receipt]),
    'LWN_STALE_SOURCE');
  const then = store.readTurnState(key);
  requireLwn(then?.turn === previous && then.workId === work.revision && then.time === from
    && Number.isSafeInteger(from) && from >= 0 && then.locationId === locationId
    && (then.lwnLife?.count ?? 0) + 1 === start.count, 'LWN_STALE_SOURCE');
  const place = then.lwnStop ? verifiedStop(store, before, then).name : work.authoredSite(locationId)?.name;
  requireLwn(place, 'LWN_STALE_SOURCE');
  let intervening;
  if (sceneRevisions) {
    intervening = interveningHere(store, work, before, then, turnNumber - 1, withResponses);
    if (!intervening || !isDeepStrictEqual(sceneRevisions, [before.revision, ...intervening.map(p => p.revision)])) return;
  }
  return { id: before.turnId, revision: before.revision, locationId, intervening, lastReturn: then.lwnLife?.since,
    context: { place, recordedAt: localTime(work.calendar, from) } };
}

// A clock the player remembers seeing is not the future of the world after
// their death. Only follow prior returns on a voluntary look back; no scan
// of the intervening turns or use of a number guessed from the text.
function* earlierChoices(mark, setting, read) {
  let before = mark.since, scene = setting;
  for (let life = mark.count - 1; life > 0 && scene?.lastReturn; life--) {
    const n = scene.lastReturn;
    requireLwn(Number.isSafeInteger(n) && n > 0 && n < before, 'LWN_STALE_SOURCE');
    const entry = read(n);
    if (!entry) return;
    requireLwn(entry.ended && entry.view.life === life, 'LWN_STALE_SOURCE');
    if (!entry.scene) return;
    yield { n, entry, at: { life, ...entry.scene.context } };
    before = n;
    scene = entry.scene;
  }
}

// An old voice is not a current contact. No page numbers, party or
// location keys may cross the boundary between lives.
function personalPast(store, work, { branchId, state }, mark, page) {
  let initial = true, setting, awakening;
  const used = new Map();
  const proofsOnly = new Map();
  const moments = new Map();
  const identified = new Set();
  function past(n) {
    const turn = store.readTurnByNumber({ branchId, turnNumber: n });
    requireLwn(turn?.branchId === branchId && turn.turnNumber === n && n > 0 && n < mark.since
      && turn.tier === 'lwn' && turn.turnId && Number.isSafeInteger(turn.revision), 'LWN_STALE_SOURCE');
    if (turn.hiddenFromContext) return;
    const original = signedPlayerPage(store, work, turn);
    const snapshot = store.readTurnState({ branchId, turnNumber: n });
    const start = snapshot?.lwnLife;
    const ended = turn.trace.lwn.return;
    requireLwn(snapshot?.workId === work.revision && snapshot.turn === n
      && (!start || (Number.isSafeInteger(start.count) && start.count > 0 && start.count < mark.count
        && Number.isSafeInteger(start.since) && start.since > 0 && start.since <= n))
      && (ended ? start?.since === n && isDeepStrictEqual(ended.start, start) : start?.since !== n), 'LWN_STALE_SOURCE');
    const life = ended ? start.count : (start?.count ?? 0) + 1;
    const { unconfirmed, attemptedMove, via } = original.row;
    const scene = ended ? lastSetting(store, work, turn) : undefined;
    const story = ended ? endOfLife(turn, work) : turn.narrativeText;
    const view = { life, input: turn.inputText, story, ...(unconfirmed && { unconfirmed }),
      ...(attemptedMove && { attemptedMove }), ...(via && { via }), ...scene?.context };
    return { ...original, ended: !!ended, scene, view };
  }
  function atTheTime(original) {
    const key = { branchId, turnNumber: original.row.turnNumber };
    const turn = store.readTurnByNumber(key);
    const then = store.readTurnState(key);
    requireLwn(turn?.turnId === original.turnId && then?.workId === work.revision && then.turn === key.turnNumber
      && Number.isSafeInteger(then.time) && then.time >= 0, 'LWN_STALE_SOURCE');
    const { sources, stop } = turn.trace.lwn;
    const local = !original.view.via && !stop?.inTransit && sources.every(s => s.kind !== 'performance'
      || s.locationId === then.locationId && !s.destinationId && !s.atOrigin);
    const place = local && (then.lwnStop ? verifiedStop(store, turn, then).name : work.authoredSite(then.locationId)?.name);
    return { recordedAt: localTime(work.calendar, then.time), ...(place && { place }) };
  }
  function recognize(original, read) {
    const voices = [], proofs = [];
    const { view, row, performances } = original;
    for (const { author, person, text, own } of performances) {
      if (!own || !text.trim()) continue;
      const line = text === view.story ? {} : { excerpt: text };
      const name = work.nameOf(author);
      if (name) {
        voices.push({ name, ...line });
        continue;
      }
      if (!person?.origin) continue;
      const first = read(person.turnNumber);
      if (!first || first.view.life !== view.life) continue;
      const grant = firstExchange(first, read, author, person.origin, row.turnNumber);
      if (!grant || grant.initial.view.life !== view.life) continue;
      proofs.push(first, grant.initial);
      voices.push({ firstSeen: person.origin.excerpt, ...line });
    }
    return { voices, proofs };
  }
  function offer(packet, content, budget, query, revisitTurn, laterReplies) {
    if (packet.role !== 'player' || page.hiddenFromContext) return content;
    const first = initial;
    initial = false;
    const body = JSON.parse(content);
    const { ending } = page.trace.lwn.return;
    const extra = { life: mark.count, ending, earlier: [] };
    const reply = { ...packet, system: packet.system
      + 'formerLife 是你上一世的末刻和以前的亲历，不是本世事实、在场或他人记忆。life 分世。lastChoice 是当时的选择，不代表成功；recordedAt 只标当时见闻或选择的钟，不替传闻定时。firstOpening 是最初印象。可查旧称和原话，不必常提。' };
    const clues = query ? writtenClues(query) : [searchClue(body.inputText ?? '', false, true)].filter(Boolean);
    let history = body.history, pinned, included = false;
    function fit(requested = false) {
      function accept(rows) {
        const candidate = JSON.stringify({ ...body, history: rows, formerLife: extra });
        if (!fitsContent(reply, candidate, budget)) return false;
        content = candidate;
        included = true;
        packet.system = reply.system;
        history = rows;
        return true;
      }
      if (accept(history)) return true;
      if (!requested) return false;
      // Displacing a current-life hit can invert a correction or mistake a
      // namesake for the person remembered. Keep the actual route as well.
      if (!pinned) {
        pinned = new Set(laterReplies);
        pinned.add(state.lwnStop?.arrival);
        for (const id of state.lwnAway ?? []) pinned.add(state.actors[id]?.lwnDeparture?.turnNumber);
        for (const row of history) {
          if (clues.some(c => c.matches(row.input ?? '') || c.matches(row.story ?? '')
            || c.matches(row.attemptedMove ?? ''))) pinned.add(row.turnNumber);
        }
      }
      return makeRoom(history, revisitTurn, accept, pinned);
    }
    const hasEnding = fit();
    const requested = !!query && clues.some(clue => clue.literal(page.inputText));
    if (hasEnding || requested) {
      const scene = setting ?? lastSetting(store, work, page);
      extra.lastChoice = { input: page.inputText, ...scene?.context };
      if (fit(requested)) setting = scene;
      else {
        extra.lastChoice = { input: page.inputText };
        if (!fit(requested)) delete extra.lastChoice;
      }
    }
    // A complete current lifetime can still have missing older lives. Reserve
    // that choice before adding incidental background from the old scene.
    if (first && packet.tools.length && body.history[0]?.turnNumber === 0) {
      const tools = [...packet.tools, previewSearch];
      if (fitsContent({ ...packet, tools }, content, budget)) {
        packet.tools = tools;
        reply.tools = tools;
      }
    }
    if (!hasEnding && !query) return content;
    const byTurn = new Map();
    function add(n, row, requested = false) {
      if (!row || byTurn.has(n)) return;
      const previous = extra.earlier;
      byTurn.set(n, row.view);
      extra.earlier = [...byTurn.keys()].sort((a, b) => a - b).map(i => byTurn.get(i));
      if (fit(requested)) used.set(n, row);
      else {
        byTurn.delete(n);
        extra.earlier = previous;
      }
    }
    const loaded = new Map([...proofsOnly, ...used]);
    function read(n) {
      if (!loaded.has(n)) loaded.set(n, past(n));
      return loaded.get(n);
    }
    const toDate = new Set(moments.keys());
    if (!query) add(mark.since - 1, read(mark.since - 1));
    for (const clue of clues) {
      let literal = false;
      const deeper = query ? () => literal : undefined;
      for (const n of locateClue(store, branchId, playerIndex, mark.since, clue, !!query, deeper)) {
        const row = read(n);
        if (!row) continue;
        const { input, story } = row.view;
        if (query && (clue.literal(input) || clue.literal(story))) literal = true;
        if (clue.matches(input) || clue.matches(story)) {
          add(n, row, !!query);
          toDate.add(n);
        }
      }
    }
    const matches = query ? [...byTurn.keys()] : [];
    if (query) {
      // The original opening has no indexed turn. Match a deliberate phrase
      // in the player's text only, after any signed replies to that query.
      if (clues.some(clue => clue.literal(work.openingText))) {
        extra.firstOpening = work.openingText;
        if (!fit(true)) delete extra.firstOpening;
      }
      add(mark.since - 1, read(mark.since - 1));
    }
    if (setting?.intervening) {
      // Recover the help sought and received in order with the original scene.
      for (let n = mark.since - 1; n >= page.trace.lwn.return.previous; n--) {
        add(n, read(n));
        if (!byTurn.has(n)) break;
      }
    }
    // Don't forget a previous hit when a deliberate follow-up found nothing.
    for (const [n, row] of used) add(n, row);
    // A first impression may be the only mention of a name. Follow the
    // same receipts as a present-day search, never the new life's cast.
    const recalled = new Set(matches);
    for (const n of matches) {
      const first = read(n);
      for (const { initial, reply, latest } of originalExchanges(store, branchId, mark.since - 1, first, read)) {
        if (initial.view.life !== first.view.life || latest && latest.view.life !== first.view.life) continue;
        // If only one fits, prefer the later change to an older promise.
        if (latest) {
          add(latest.row.turnNumber, latest);
          if (!byTurn.has(latest.row.turnNumber)) continue;
          proofsOnly.set(initial.row.turnNumber, initial);
          recalled.add(latest.row.turnNumber);
        }
        if (reply) {
          add(initial.row.turnNumber, initial);
          recalled.add(initial.row.turnNumber);
        }
      }
    }
    const ordered = [...byTurn.keys()].sort((a, b) => a - b);
    const encounters = [];
    for (const [index, n] of ordered.entries()) {
      if (!recalled.has(n) && !identified.has(n)) continue;
      const original = read(n);
      if (original.ended) continue;
      const { voices, proofs } = recognize(original, read);
      if (!voices.length) continue;
      const moment = moments.get(n) ?? atTheTime(original);
      extra.encounters = [...encounters, { entry: index + 1, ...moment, voices }];
      if (!encounters.length) reply.system += 'encounters 的 entry 是 earlier 第几段，从1起。voices 标当时的本人称呼或初见原段，地点和钟只指当时。';
      if (fit()) {
        encounters.push(extra.encounters.at(-1));
        identified.add(n);
        toDate.delete(n);
        moments.set(n, moment);
        for (const proof of proofs) proofsOnly.set(proof.row.turnNumber, proof);
      } else {
        if (encounters.length) extra.encounters = encounters;
        else delete extra.encounters;
        reply.system = packet.system;
      }
    }
    if (included && (query || awakening)) {
      const { locationId, time } = work.calendar.returnPoint;
      extra.awoke = { place: work.authoredSite(locationId).name, recordedAt: localTime(work.calendar, time) };
      reply.system = packet.system + 'awoke 仅是这一世醒来时的地点和钟，失去知觉期间的事仍不知道。';
      if (fit()) awakening = true;
      else {
        delete extra.awoke;
        reply.system = packet.system;
      }
    }
    // A scene has a date even without a speaker. Keep the actual pages,
    // bylines and return point first. A death snapshot is already a new life.
    for (const [index, n] of ordered.entries()) {
      if (!toDate.has(n)) continue;
      const original = read(n);
      if (original.ended) continue;
      const moment = moments.get(n) ?? atTheTime(original);
      extra.earlier[index] = { ...original.view, ...moment };
      if (fit()) moments.set(n, moment);
      else extra.earlier[index] = original.view;
    }
    // Ordinary memories, explicit matches, bylines and this awakening all
    // take priority. A comparison mustn't displace any of those originals.
    if (extra.awoke && extra.lastChoice?.recordedAt && mark.count > 1) {
      reply.system = packet.system + 'priorChoices 只是更早各世最后一次选择时的地点和钟点，不是此后发生的事。';
      const prior = [];
      for (const { n, entry, at } of earlierChoices(mark, setting, read)) {
        prior.unshift(at);
        extra.priorChoices = prior;
        if (!fit()) break;
        proofsOnly.set(n, entry);
      }
    }
    if (first && mark.count > 1 && packet.tools.some(t => t.name === previewSearch.name)) {
      const tools = packet.tools.map(t => t.name !== previewSearch.name ? t
        : { ...t, description: t.description + '也可翻查自己历次最后选择时的钟点，不必记得原话。' });
      if (fitsContent({ ...packet, tools }, content, budget)) packet.tools = tools;
    }
    return content;
  }
  return { offer, verify() {
    if (awakening) verifyAwakening(store, work, page);
    if (setting) requireLwn(isDeepStrictEqual(lastSetting(store, work, page), setting), 'LWN_STALE_SOURCE');
    for (const [n, receipt] of used) requireLwn(isDeepStrictEqual(past(n), receipt), 'LWN_STALE_SOURCE');
    for (const [n, receipt] of proofsOnly) {
      if (!used.has(n)) requireLwn(isDeepStrictEqual(past(n), receipt), 'LWN_STALE_SOURCE');
    }
    for (const [n, then] of moments) requireLwn(isDeepStrictEqual(atTheTime(used.get(n)), then), 'LWN_STALE_SOURCE');
  } };
}

export function currentLife(store, work, branch) {
  const { branchId, state } = branch;
  const mark = state.lwnLife;
  requireLwn(work.afterReturn && Number.isSafeInteger(mark.since) && mark.since > 0 && mark.since <= state.turn
    && Number.isSafeInteger(mark.count) && mark.count > 0 && mark.count < mark.since, 'LWN_STALE_SOURCE');
  const page = returnedPage(store, work, branchId, mark);
  const past = personalPast(store, work, branch, mark, page);
  const context = Object.freeze({ ...work, ...work.afterReturn, lifeStart: mark.since });
  return { work: context, store: currentPages(store, mark.since),
    offer: past.offer,
    verify() {
      past.verify();
      const now = returnedPage(store, work, branchId, mark);
      requireLwn(page.turnId === now.turnId && page.revision === now.revision
        && page.hiddenFromContext === now.hiddenFromContext && page.narrativeText === now.narrativeText
        && page.inputText === now.inputText && isDeepStrictEqual(page.trace.lwn.return, now.trace.lwn.return), 'LWN_STALE_SOURCE');
    } };
}

export function restartAtAnchor(work, branch, death) {
  const { state, cycleOriginState } = branch;
  const point = work.calendar.returnPoint;
  const { present, locationId, time } = work.afterReturn.opening;
  requireLwn(cycleOriginState?.workId === work.revision && cycleOriginState.turn === 0
    && !cycleOriginState.lwnLife && locationId === point.locationId, 'LWN_STALE_SOURCE');
  const fresh = structuredClone(cycleOriginState);
  const start = { since: state.turn + 1, count: (state.lwnLife?.count ?? 0) + 1 };
  fresh.locationId = locationId;
  fresh.present = [...present];
  fresh.time = time;
  fresh.lwnLife = start;
  const aftermath = finishWorld(work, state, start.count);
  return { fresh, record: { ...death, from: state.time, locationId: state.locationId, start,
    ...(aftermath && { aftermath }) } };
}

import { isDeepStrictEqual } from 'node:util';
import { fitsContent } from './continuity.mjs';
import { checkSource, playerHistory } from './experience.mjs';
import { locateClue, makeRoom, searchClue } from './memory.mjs';
import { playerReceipt } from './player-memory.mjs';
import { sceneReferences } from './scene-continuity.mjs';
import { requireLwn, theatreReturnMode } from './work.mjs';

// A place receipt is separate from the player's words and the residents'
// perceptions. Neither the location key nor the route is a model address.
const actorId = ' lwn:stop';
export function stopReceipt(stop, walk) {
  return { actorId, perceptionOnly: true, perceptions: [{ kind: 'place', excerpt: stop.name, ...stop, ...(walk && { walk }) }] };
}

export function verifiedStop(store, turn, snapshot) {
  const { stop, walk } = turn.trace.lwn;
  const visit = snapshot?.lwnStageVisit;
  const receipt = store.readVisibleTurn({ branchId: turn.branchId, turnNumber: turn.turnNumber, viewer: { role: 'actor', actorId } });
  requireLwn(stop && visit && isDeepStrictEqual(stop, snapshot.lwnStop)
    && isDeepStrictEqual(walk, snapshot.lwnWalk) && (walk === undefined || stop.inTransit && walk)
    && stop.locationId === snapshot.locationId && stop.name === snapshot.lwnPlace && stop.anchor === visit.locationId
    && Number.isSafeInteger(stop.origin) && stop.origin > 0 && stop.origin <= stop.arrival
    && Number.isSafeInteger(stop.arrival) && stop.arrival === snapshot.lwnPrevious?.turnNumber && stop.arrival <= turn.turnNumber
    && receipt?.turnNumber === turn.turnNumber && isDeepStrictEqual(receipt.perceptions, stopReceipt(stop, walk).perceptions)
    && isDeepStrictEqual(store.trustedStatements(turn).filter(row => row.actorId === actorId), [stopReceipt(stop, walk)]),
  'LWN_STALE_SOURCE');
  return stop;
}

// Bind only the cited player row, its actual arrival and the first creation.
// A previous revisit has a direct origin, never a chain of citations to walk.
export function revisitPicker({ store, work }, branch, anchor, crossing, proofs) {
  const { branchId, state } = branch;
  const presented = new Map();
  let used;
  function read(turnNumber) {
    const key = { branchId, turnNumber };
    const turn = store.readTurnByNumber(key);
    requireLwn(turn?.branchId === branchId && turn.turnNumber === turnNumber && turn.turnId
      && Number.isSafeInteger(turn.revision) && !turn.hiddenFromContext && turn.tier === 'lwn'
      && turn.trace?.lwn?.binding?.experiment === work.experiment, 'LWN_STALE_SOURCE');
    checkSource(turn, work);
    const snapshot = store.readTurnState(key);
    const receipt = playerReceipt(turn.inputText, turn.narrativeText);
    requireLwn(snapshot?.workId === work.revision && snapshot.turn === turnNumber
      && isDeepStrictEqual(store.trustedStatements(turn).filter(row => row.actorId === receipt.actorId), [receipt]),
    'LWN_STALE_SOURCE');
    const stop = verifiedStop(store, turn, snapshot);
    return { turnId: turn.turnId, revision: turn.revision, row: playerHistory(turn), stop };
  }

  // A sign can outlive every dialogue in the current window. The index
  // locates a receipt, never a destination or a person. Bind only pages
  // actually given to the writer; a different shop may have the same sign.
  function* earlierStops(name, beforeTurn, { soloArrival = false, related = false, visible = [] } = {}) {
    if (work.experiment !== 'preview' || beforeTurn <= 1) return;
    const clue = searchClue(name, true, true);
    if (!clue) return;
    const places = new Set();
    let represented;
    const numbers = locateClue(store, branchId, actorId, beforeTurn, clue, true, () => places.size > 0);
    for (const n of numbers) {
      const cited = read(n);
      const { stop, row } = cited;
      if (!row.place || row.unconfirmed || row.via || places.has(stop.locationId)) continue;
      if (row.place !== name && !(related && clue.matches(row.place))) continue;
      if (stop.anchor !== anchor && !(soloArrival && canReturnVia(work, anchor, stop.anchor))) continue;
      places.add(stop.locationId);
      represented ??= new Set(visible.map(page => {
        const current = read(page.turnNumber);
        requireLwn(isDeepStrictEqual(current.row, page), 'LWN_STALE_SOURCE');
        return current.stop.locationId;
      }));
      if (represented.has(stop.locationId)) continue;
      yield { row, bind: () => presented.set(n, cited) };
    }
  }

  // A bare sign is a usable reference only in a complete account. Each
  // recorded use of it has to name the very same store, not just the same
  // street. The chosen page still goes through select and crossing below.
  function singleAddress(rows) {
    let last, first;
    for (const row of rows) {
      const cited = read(row.turnNumber);
      requireLwn(isDeepStrictEqual(cited.row, row), 'LWN_STALE_SOURCE');
      const { stop } = cited;
      if (stop.inTransit || stop.anchor !== anchor) return;
      first ??= stop;
      if (stop.locationId !== first.locationId || stop.origin !== first.origin) return;
      presented.set(row.turnNumber, cited);
      if (!row.via && !row.unconfirmed) last = String(row.turnNumber);
    }
    return last;
  }

  function select(packet, from, name, excerpt, together) {
    if (!name || (together && !excerpt.includes(name))) return;
    const { history, recalledHistory = [] } = JSON.parse(packet);
    const seen = [...history, ...recalledHistory].find(row => row.turnNumber > 0 && String(row.turnNumber) === from);
    if (!seen || seen.place !== name || seen.turnNumber > state.turn) return;
    const cited = read(seen.turnNumber);
    requireLwn(isDeepStrictEqual(cited.row, seen), 'LWN_STALE_SOURCE');
    const { stop } = cited;
    if (stop.inTransit) return;
    if (stop.locationId === state.locationId) return;
    const across = stop.anchor !== anchor;
    if (across && (together || !canReturnVia(work, anchor, stop.anchor))) return;
    const arrival = proofs.get(stop.arrival) ?? crossing(stop.arrival, true);
    if (!arrival) return;
    const origin = stop.origin === stop.arrival ? arrival : proofs.get(stop.origin) ?? crossing(stop.origin, true);
    if (!origin) return;
    requireLwn(isDeepStrictEqual(arrival.stop, stop) && origin.stop?.origin === stop.origin
      && origin.stop.locationId === stop.locationId && origin.stop.anchor === stop.anchor && origin.stop.name === name
      && !origin.edge.revisit, 'LWN_STALE_SOURCE');
    proofs.set(stop.origin, origin);
    proofs.set(stop.arrival, arrival);
    used = cited;
    return { destinationId: stop.locationId, destination: name,
      revisit: { from: seen.turnNumber, origin: stop.origin, ...(across && { via: stop.anchor }) } };
  }
  return { select, earlierStops, singleAddress, verify() {
    for (const [n, cited] of presented) requireLwn(isDeepStrictEqual(read(n), cited), 'LWN_STALE_SOURCE');
    if (!used) return;
    requireLwn(isDeepStrictEqual(read(used.row.turnNumber), used)
      && (used.stop.anchor === anchor || canReturnVia(work, anchor, used.stop.anchor)), 'LWN_STALE_SOURCE');
  } };
}

// A changed shop sign need not be a second shop. Compare only a place the
// front has actually selected. This is shared by an explicit step through
// the door and by a scene which starts with the player already inside.
export async function checkOldSign(ports, stage, part, page, helpers, target) {
  const place = target?.destination ?? part.args.place;
  const first = page.history.find(row => row.turnNumber > 0);
  if (!first || stage.road && (stage.arrival.companion || stage.arrival.companions?.length)) return;
  const before = stage.road ? stage.arrival.turnNumber : page.history.at(-1).turnNumber + 1;
  const visible = [...page.history, ...(page.recalledHistory ?? [])].filter(p => p.turnNumber > 0 && p.turnNumber < before);
  const clue = searchClue(place, true, true);
  const related = clue && visible.some(row => row.place && !row.unconfirmed && !row.via && clue.matches(row.place));
  const leads = [...stage.earlierStops(place, Math.min(before, first.turnNumber), { soloArrival: true, related: true })];
  let earlierName;
  if (!related && !leads.length) {
    if (!part.lookup && !visible.some(p => p.place && !p.unconfirmed && !p.via)) return;
    const mentioned = visible.some(row => row.input.includes(place) || !row.unconfirmed && row.story.includes(place));
    if (!mentioned) {
      earlierName = clue && helpers.archive.earlierName(clue, before);
      if (!earlierName) return;
    }
  }
  return await findFormerStop(ports, stage, part, page, helpers, { leads, target, earlierName, before })
    ?? { unconfirmed: true };
}

// The current road is not a receipt for an earlier visit. Keep the same
// search opportunity that was available to this writer, never a new one.
export async function findFormerStop({ budget }, stage, part, page, { signal, tool, selectOnly, archive },
  { leads, target, earlierName, before = stage.arrival.turnNumber } = {}) {
  const place = target?.destination ?? part.args.place;
  const { draft, ...published } = page;
  function earlier({ history, recalledHistory = [] }) {
    return [...history, ...recalledHistory].filter(row => row.turnNumber > 0 && row.turnNumber < before
      && row.place && !row.via && !row.unconfirmed);
  }
  const check = tool('at_stop', 'ref 指上次确实在这里停留过的一楼，必须有 place。只认原址。', { ref: { type: 'string', minLength: 1 } });
  const inquiry = { role: 'player', signal, maxTokens: budget.maxTokens,
    system: 'checkPlace 是这次认出的地方，来路不是过去的地址。只根据已发表的来路和 inputText 确认是否已回到曾停留过的同一处。'
      + '若能确定，用 at_stop 指出以前到过的那一页，街名和店号可以不同。同行人、同名、路过、只在门外或尚未到达都不算。'
      + '拿不准答未确认，不认人，不写故事。', tools: [check] };
  if (target && part.args.excerpt) published.movement = part.args.excerpt;
  if (earlierName) {
    inquiry.system += 'earlierName 只说明以前在哪段话里见过这个称呼，不能拿它当停留页。';
    published.earlierName = earlierName.row;
  }
  const separate = leads && tool('new_place', '确已到一处新的地方，并非回访。即使同名也不要借用别人家的旧事。', {});
  if (separate) {
    inquiry.tools.push(separate);
    inquiry.system += '以前在别处听说、打听过这家店不算去过。确实新到这里用 new_place。';
  }
  let content = JSON.stringify({ ...published, checkPlace: place });
  let choices = earlier(page);
  const tools = choices.length || leads?.length ? [check] : [];
  if (separate) tools.push(separate);
  const packet = { ...inquiry, tools };
  if (part.lookup) {
    packet.tools.push(part.lookup);
    packet.system += '来路像是回熟人处、旧址不在眼前时，先用 search_history 查当初的称呼、人名或原话，不用刚听说的新店号。';
  }
  if (leads?.length) {
    let history = published.history;
    const recalled = [...published.recalledHistory ?? []];
    for (const lead of leads) {
      const recalledHistory = [...recalled, lead.row].sort((a, b) => a.turnNumber - b.turnNumber);
      const fit = rows => {
        const body = JSON.stringify({ ...published, history: rows, recalledHistory, checkPlace: place });
        if (!fitsContent(packet, body, budget)) return false;
        content = body;
        history = rows;
        return true;
      };
      if (fit(history) || makeRoom(history, before, fit, sceneReferences(published))) {
        lead.bind();
        recalled.push(lead.row);
      }
    }
    choices = earlier(JSON.parse(content));
    if (!choices.some(row => leads.some(lead => lead.row.turnNumber === row.turnNumber))) return;
  }
  if (!packet.tools.length) return;
  if (!fitsContent(packet, content, budget)) {
    if (!earlierName) return;
    const fit = history => {
      const body = JSON.stringify({ ...published, history, checkPlace: place });
      if (!fitsContent(packet, body, budget)) return false;
      content = body;
      return true;
    };
    if (!makeRoom(page.history, before, fit, sceneReferences(page))) return;
    choices = earlier(JSON.parse(content));
  }
  earlierName?.bind();
  let decision = await selectOnly({ ...packet, messages: [{ role: 'user', content }] });
  if (decision?.name === 'search_history') {
    const { query } = decision.args;
    if (!query.trim() || !query.isWellFormed()) return;
    content = archive.prepare(inquiry, content, query, undefined, true);
    if (!content) return;
    choices = earlier(JSON.parse(content));
    if (!choices.length && !separate) return;
    decision = await selectOnly({ ...inquiry, messages: [{ role: 'user', content }] });
  }
  if (separate && decision?.name === 'new_place') return target ?? stage.footing(place, undefined, part.playerContent);
  if (decision?.name !== 'at_stop') return;
  const old = choices.find(row => String(row.turnNumber) === decision.args.ref);
  if (!old) return;
  return target ? stage.select(old.place, part.args.excerpt, false, decision.args.ref, content)
    : stage.footing(old.place, decision.args.ref, content);
}

// The original visit identifies the stop, not a right to travel in reverse.
export function canReturnVia(work, from, via) {
  if (!theatreReturnMode(work.experiment) || from === via) return false;
  if (via === work.opening.locationId) return true;
  const destination = work.authoredSite?.(via);
  return !!destination && work.authoredSite(from)?.allows?.(destination.name, via) === true;
}

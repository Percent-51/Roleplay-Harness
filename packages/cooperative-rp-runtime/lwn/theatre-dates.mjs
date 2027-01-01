import { isDeepStrictEqual } from 'node:util';
import { readTeamStoreChangeStamp } from '../team-engine/store.mjs';
import { localTime, nextLocalMinute, recordedAt, sceneAt } from './calendar.mjs';
import { fitsContent } from './continuity.mjs';
import { checkSource, directPerformance } from './experience.mjs';
import { historyExcerpt } from './history-page.mjs';
import { makeRoom } from './memory.mjs';
import { playerReceipt } from './player-memory.mjs';
import { receiptClock, receiptMinute } from './theatre-stage.mjs';
import { requireLwn } from './work.mjs';

// A date belongs to an already authorised page. It neither supplies that
// page nor dates the incident someone happened to be talking about.
export function receiptDates({ store, work, budget }, branch) {
  const { branchId, state } = branch;
  const used = new Map();
  let verified;

  function read(turnNumber) {
    const key = { branchId, turnNumber };
    const page = store.readTurnByNumber(key);
    const snapshot = store.readTurnState(key);
    requireLwn(page?.branchId === branchId && page.turnNumber === turnNumber && page.turnId
      && !page.hiddenFromContext && Number.isSafeInteger(page.revision) && page.trace?.lwn?.revision === work.revision
      && snapshot?.turn === turnNumber && snapshot.workId === work.revision, 'LWN_STALE_SOURCE');
    return receiptClock(store, work, branch, page, snapshot);
  }

  function dateReader(packet, clock, current, changesAt, invitations) {
    const sources = new Map();
    return function dateFor(row, n, field = 'recordedAt', site) {
      if (!(n > (work.lifeStart ?? 0) && n <= state.turn) || current && (n > changesAt
        || n === changesAt && !site && !packet.actorId)) return;
      const source = used.get(n) ?? sources.get(n) ?? read(n);
      sources.set(n, source);
      if (invitations && row.perceptions && source.invitation?.joined.includes(packet.actorId)) {
        const [attempt] = row.perceptions;
        if (attempt?.author === 'player' && attempt.addressedToMe && attempt.shared
          && historyExcerpt(attempt, 'observed', 'attempt') === source.invitation.excerpt) {
          const date = recordedAt(work.calendar, source.invitedAt, clock);
          if (date) invitations.push({ turnNumber: n, row: attempt, source, date, field: 'recordedAt' });
        }
      }
      const time = receiptMinute(source, packet.actorId, site);
      if (time === undefined) return;
      const date = recordedAt(work.calendar, time, clock);
      if (date) return { turnNumber: n, row, source, date, field };
    };
  }

  function delivered(packet, content, items) {
    for (const { turnNumber, source } of items) {
      if (!used.has(turnNumber)) verified = undefined;
      used.set(turnNumber, source);
    }
    return { ...packet, messages: [{ ...packet.messages[0], content }] };
  }

  // Use only space left after the ordinary receipts and choices have fit.
  function offerMeeting(packet, meetingTurns) {
    const view = JSON.parse(packet.messages[0].content);
    const { clock, firstMeeting } = view;
    if (!clock || view.self?.id !== packet.actorId || !firstMeeting?.length) return packet;
    const turns = meetingTurns(packet.actorId, firstMeeting);
    const dateFor = dateReader(packet, clock, !recordedAt(work.calendar, state.time, clock), state.lwnClockAt ?? 0);
    const items = firstMeeting.map((row, i) => dateFor(row, turns[i])).filter(Boolean);
    if (!items.length) return packet;
    for (const { row, date } of items) row.recordedAt = date;
    const content = JSON.stringify(view);
    return fitsContent(packet, content, budget) ? delivered(packet, content, items) : packet;
  }

  function offer(packet, exchange, now, departureTurn) {
    const [message] = packet.messages;
    const view = JSON.parse(message.content);
    const { history = [], recalledHistory = [], reading } = view;
    const original = exchange && (packet.role === 'player' ? view.earlier : view.current);
    // Some between-place choices deliberately omit today's scene. Show
    // only the local clock, not the other party's whereabouts or plans.
    if (!view.clock && !original) return packet;
    const needsClock = !view.clock;
    const clock = view.clock ?? localTime(work.calendar, now);
    if (needsClock) view.clock = clock;
    // Spend only space left over after tools, original lines and requested
    // pages. Protect the last receipt, then explicit lookups, then context.
    const latest = history.at(-1);
    const rows = [...history.slice(0, -1), ...recalledHistory, ...(reading?.history ?? [])];
    if (latest) rows.push(latest);
    const current = !recordedAt(work.calendar, state.time, clock);
    const changesAt = state.lwnClockAt ?? 0;
    if (!needsClock && current && !changesAt) return packet;
    const candidates = [], invitations = [];
    const self = packet.role === 'actor' && view.self?.id === packet.actorId;
    const dateFor = dateReader(packet, clock, current, changesAt, self && invitations);
    function remember(...args) {
      const candidate = dateFor(...args);
      if (candidate) candidates.push(candidate);
    }
    for (const row of rows) remember(row, row.turnNumber);
    // An action and the words that follow share one receipt. Only the
    // next delivery advances to another page and its own clock.
    const chainStart = candidates.length;
    const lineReceipts = exchange?.deliveries?.flatMap(delivery => delivery.lines.map(() => delivery));
    original?.forEach((row, i) => {
      const receipt = i >= exchange.shared.length ? exchange.latest
        : lineReceipts?.[i - exchange.originalCount] ?? exchange.last;
      remember(row, receipt.turn.turnNumber, 'recordedAt', receipt.site);
    });
    // The signed departure is already in current, not in the history window.
    // An exchange, by contrast, may span two different dates.
    if (departureTurn && !exchange && packet.role === 'actor' && view.self?.id === packet.actorId && view.current?.length) {
      remember(view, departureTurn, 'currentRecordedAt');
    }
    const address = packet.role === 'actor' && view.self?.id === packet.actorId && view.firstAddress;
    if (!candidates.length && !invitations.length && !needsClock && !address) return packet;
    let result;
    function fit(items) {
      for (const { row, date, field } of items) row[field] = date;
      const content = JSON.stringify(view);
      for (const { row, field } of items) delete row[field];
      if (!fitsContent(packet, content, budget)) return false;
      result = { content, items };
      return true;
    }
    // Keep the dates on the direct lines together. Duplicate dates in the
    // ordinary history are optional, even for these same turn numbers.
    const chain = lineReceipts?.length && original ? candidates.slice(chainStart) : [];
    const acrossDays = lineReceipts?.length === 1 && exchange.originalCount > 0
      && original?.length === exchange.originalCount + 1 && chain.length === original.length
      && chain.length === exchange.shared.length
      && chain[0].date.day !== chain.at(-1).date.day
      && original.every((row, i) => row.excerpt === exchange.shared[i].excerpt);
    const daysField = packet.role === 'player' ? 'earlierDays' : 'currentDays';
    // A review can reuse a previously dated message with a different tool
    // budget. Refit the same lines without stacking two representations.
    if (acrossDays) {
      delete view[daysField];
      for (const [i, { source }] of chain.entries()) {
        const { turn } = i < exchange.originalCount ? exchange.last : lineReceipts[0];
        requireLwn(turn.branchId === branchId && turn.turnId === source.turnId && turn.revision === source.revision,
          'LWN_STALE_SOURCE');
      }
    }
    let daySources = [];
    function fitDates(items) {
      if (fit(items)) return true;
      if (!chain.length || lineReceipts.length === 1 && !acrossDays) return makeRoom(items, undefined, fit);
      const add = rows => fit([...rows, ...chain]);
      const historyDates = items.slice(0, chainStart);
      if (makeRoom(historyDates, undefined, add) || fit(chain)) return true;
      requireLwn(acrossDays, 'LWN_BUDGET');
      // Keep the entire column in the view during later optional fits.
      // The receipts still participate in verify(), not in row decoration.
      view[daysField] = chain.map(item => item.date.day);
      if (fit([])) daySources = chain;
      else {
        delete view[daysField];
        fit([]);
      }
      const extra = historyDates.filter(item => !chain.some(line => line.turnNumber === item.turnNumber));
      if (extra.length && !fit(extra)) makeRoom(extra, undefined, fit);
      return true;
    }
    // If even the departure date alone did not fit, keep the history dates
    // that were available before the departure was offered.
    if (candidates.length && !fitDates(candidates) && candidates.length > 1 && candidates.at(-1).row === view) {
      fitDates(candidates.slice(0, -1));
    }
    // The guest's verified first address can outlive the full page. Never
    // displace a date already in view to date this shorter copy.
    if (address?.excerpt && !daySources.some(item => item.turnNumber === address.turnNumber)
      && !result?.items.some(item => item.turnNumber === address.turnNumber)) {
      const extra = dateFor(address, address.turnNumber);
      if (extra) fit([...(result?.items ?? []), extra]);
    }
    // An invitation can predate the incident even when that incident is
    // happening now. Never trade an existing page date for this detail.
    if (invitations.length) {
      const retained = result?.items ?? [];
      const add = items => fit([...retained, ...items]);
      if (!add(invitations)) makeRoom(invitations, undefined, add);
    }
    if (!result && !(needsClock && fit([]))) return packet;
    return delivered(packet, result.content, daySources.length ? [...result.items, ...daySources] : result.items);
  }

  function verify() {
    if (!used.size) return;
    const stamp = readTeamStoreChangeStamp(store);
    if (typeof stamp === 'symbol' && stamp === verified) return;
    for (const [n, source] of used) requireLwn(isDeepStrictEqual(source, read(n)), 'LWN_STALE_SOURCE');
    verified = typeof stamp === 'symbol' && stamp === readTeamStoreChangeStamp(store) ? stamp : undefined;
  }
  return { offer, offerMeeting, verify };
}

// A private reminder is not an event on the author's calendar. It tells us
// when to ask, never what the person decided or where the player will be.
export function offerCheckBack(packet, content, budget, tool) {
  const later = tool('check_back', '现在还早，自己确有打算稍后再考虑时，留一次提醒。只给和 clock 同一日历的未来日序与时刻。不通知别人，不保证赴约。', {
    toDay: { type: 'string', pattern: '^[0-9]+$', description: '当地日序。' },
    toTime: { type: 'string', minLength: 1, description: '当地 24 小时时刻，例如 12:30。' },
  });
  const tools = [...packet.tools, later];
  if (fitsContent({ ...packet, tools }, content, budget)) packet.tools = tools;
}

// Local intentions share the calendar and transaction with calls, but
// not their delivery rules. A new conversation does not cancel a thought.
const localKind = 'lwn-think-here';

// Resolve relative choices against the original encounter, not the scene
// in progress when somebody eventually has time to act.
export function localReminder(calendar, { time, locationId }, notBefore) {
  const { day } = localTime(calendar, time);
  if (notBefore === 'scene_end') {
    const scene = sceneAt(calendar.sceneWindows?.[locationId], time);
    if (scene && localTime(calendar, scene.until).day === day) return { at: scene.until, sceneThen: scene.text };
    return;
  }
  const at = nextLocalMinute(calendar, time, { toDay: String(day), toTime: notBefore });
  if (at !== undefined) return { at };
}

// Read one address, never all the people who have lived at this place.
export function localPlan(store, branchId, state, id) {
  const entries = store.readArchivedEntries({ branchId, kind: localKind, itemId: id, throughTurn: state.turn });
  if (!entries.length) return;
  const [entry] = entries;
  const { archivedAtTurn: turnNumber, payload } = entry;
  requireLwn(entries.length === 1 && entry.kind === localKind && entry.itemId === id
    && Number.isSafeInteger(turnNumber) && turnNumber <= state.turn, 'LWN_STALE_SOURCE');
  if (turnNumber < state.lwnHerePlans.since || isDeepStrictEqual(payload, {})) return;
  requireLwn(Number.isSafeInteger(payload?.at) && payload.at >= state.lwnHerePlans.at, 'LWN_STALE_SOURCE');
  return { turnNumber, at: payload.at };
}

// Walk the current stay's reminder index, not turns or the cast. A page
// is an as-of view: on the next, older page a cancelled or replaced plan
// may reappear. Only its owner's entry at the current head may be used.
export function dueLocalPlans(store, branchId, state, now) {
  const { count, since } = state.lwnHerePlans;
  const seen = new Set(), active = [];
  let throughTurn = state.turn;
  while (throughTurn >= since && active.length < count) {
    const rows = store.readArchivedEntries({ branchId, kind: localKind, throughTurn });
    if (!rows.length) break;
    let oldest = throughTurn;
    for (const { kind, itemId: id, archivedAtTurn, payload } of rows) {
      requireLwn(kind === localKind && id && Number.isSafeInteger(archivedAtTurn) && archivedAtTurn <= throughTurn,
        'LWN_STALE_SOURCE');
      oldest = Math.min(oldest, archivedAtTurn);
      if (archivedAtTurn < since || seen.has(id)) continue;
      seen.add(id);
      if (isDeepStrictEqual(payload, {})) continue;
      const date = localPlan(store, branchId, state, id);
      if (date) active.push({ id, ...date });
    }
    throughTurn = oldest - 1;
  }
  requireLwn(active.length === count, 'LWN_STALE_SOURCE');
  return active.filter(date => date.at <= now).sort((a, b) => a.at - b.at || a.turnNumber - b.turnNumber);
}

// The hot clock is a lower bound. Replacing the first plan may leave it
// early, but only the owner's actual signed page can trigger a choice.
function fileLocalPlans(store, calendar, before, next, request, data, here) {
  const reply = data.sources.at(-1);
  if (!before.lwnHerePlans && !reply?.notBefore) return;
  const active = here && !data.passage?.event && localTime(calendar, before.time).day === localTime(calendar, next.time).day
    ? before.lwnHerePlans : undefined;
  const archivedAtTurn = before.turn + 1;
  const changed = new Set();
  if (request.consideredHere) changed.add(request.consideredHere);
  for (const row of data.sources) if (row.nextMove || row.transition === 'leave') changed.add(row.author);
  const group = active ? { ...active } : { since: archivedAtTurn, count: 0 };
  for (const id of changed) {
    const previous = active && localPlan(store, data.branchId, before, id);
    const scheduled = id === reply.author && reply.notBefore !== undefined;
    if (!previous && !scheduled) continue;
    const payload = {};
    if (previous) group.count--;
    if (scheduled) {
      const reminder = localReminder(calendar, next, reply.notBefore);
      requireLwn(here && !data.passage?.event && reply.nextMove && reminder, 'LWN_STALE_SOURCE');
      payload.at = reminder.at;
      group.at = group.count ? Math.min(group.at, reminder.at) : reminder.at;
      group.count++;
    }
    const entry = { kind: localKind, itemId: id, title: '', payload, archivedAtTurn };
    next.pendingArchives = [...(next.pendingArchives ?? []), entry];
  }
  requireLwn(group.count >= 0, 'LWN_STALE_SOURCE');
  if (group.count) next.lwnHerePlans = group;
  else delete next.lwnHerePlans;
}

// Store only the date and the address of the actual exchange. As with the
// crossing it belongs to, it has no authority after leaving this stop.
export function fileCallDates(store, calendar, before, next, request, data) {
  const { nextCheck, checkedAt } = request;
  const here = before.locationId === next.locationId && !next.lwnStop?.inTransit
    && before.lwnPrevious?.turnNumber === next.lwnPrevious?.turnNumber;
  fileLocalPlans(store, calendar, before, next, request, data, here);
  if (!before.lwnCallDates && !nextCheck) return;
  const today = localTime(calendar, next.time).day;
  const pending = here ? (before.lwnCallDates ?? []).filter(({ id, turnNumber, at }) =>
    turnNumber !== checkedAt && id !== nextCheck?.id && localTime(calendar, at).day >= today
    && !data.sources.some(source => source.receivers.includes(id))) : [];
  if (nextCheck) {
    requireLwn(here && data.passage?.to === next.time && nextCheck.at > next.time
      && data.sources.length === 1 && data.sources[0].author === 'player', 'LWN_STALE_SOURCE');
    data.nextCheck = { ...nextCheck, turnNumber: before.turn + 1 };
    pending.push(data.nextCheck);
    pending.sort((a, b) => a.at - b.at || a.turnNumber - b.turnNumber);
  }
  if (pending.length) next.lwnCallDates = pending;
  else delete next.lwnCallDates;
}

export function dueCalls(calendar, state, to) {
  if (!state.lwnCallDates) return [];
  const today = localTime(calendar, to).day;
  return state.lwnCallDates.filter(date => date.at <= to && localTime(calendar, date.at).day === today);
}

export function dueCall(calendar, state, to) {
  return dueCalls(calendar, state, to)[0];
}

// One person spoke with the player just before the player went on alone.
// The exchange is a reason to ask, never proof they agreed or set out.
export function beforeTheWalk(work, state, turn) {
  return turn.turnNumber + 1 === state.lwnPrevious?.turnNumber
    && directPerformance(turn.trace.lwn, work);
}

// The index is not proof. Read the actual appointment and the intervening
// page where the opportunity was reserved, even outside the recent window.
export function datedCall({ store, work }, { branchId, state }, date) {
  const { turnNumber, direct, id, revision, at, reason } = date;
  requireLwn(Number.isSafeInteger(direct) && direct > (work.lifeStart ?? 0)
    && Number.isSafeInteger(turnNumber) && direct < turnNumber && turnNumber <= state.turn
    && Number.isSafeInteger(at) && ['road', 'personal'].includes(reason), 'LWN_STALE_SOURCE');
  const key = { branchId, turnNumber };
  const reminder = store.readTurnByNumber(key);
  const call = store.readTurnByNumber({ branchId, turnNumber: direct });
  if (reminder?.hiddenFromContext || call?.hiddenFromContext) return;
  requireLwn(reminder?.branchId === branchId && reminder.turnNumber === turnNumber && reminder.turnId
    && call?.branchId === branchId && call.turnNumber === direct && call.turnId && call.revision === revision, 'LWN_STALE_SOURCE');
  checkSource(reminder, work);
  checkSource(call, work);
  const data = reminder.trace.lwn;
  const then = store.readTurnState(key);
  const { sources } = call.trace.lwn;
  requireLwn(isDeepStrictEqual(data.nextCheck, date) && data.status === 'completed' && !data.return && !data.passage?.event
    && data.sources.length === 1 && data.sources[0].author === 'player' && !data.sources[0].receivers.length
    && then?.workId === work.revision && then.turn === turnNumber && then.time === data.passage?.to && then.time < at
    && then.locationId === state.locationId && then.lwnPrevious?.turnNumber === state.lwnPrevious?.turnNumber
    && then.lwnCallDates?.some(row => isDeepStrictEqual(row, date))
    && (sources[0]?.remote ? sources[0].origin === 'input' && sources[1]?.author === id
      : sources.at(-1)?.author === id && beforeTheWalk(work, state, call)), 'LWN_STALE_SOURCE');
  const original = playerReceipt(reminder.inputText, reminder.narrativeText);
  requireLwn(isDeepStrictEqual(store.trustedStatements(reminder).filter(r => r.actorId === original.actorId), [original]),
    'LWN_STALE_SOURCE');
  return { call, turnId: reminder.turnId, revision: reminder.revision, passage: data.passage };
}

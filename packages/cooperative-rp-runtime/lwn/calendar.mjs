import { applyWorldEventCommit } from '../setting-library/tools.mjs';
import { isEntryEligible } from '../setting-library/resolver.mjs';
import { requireLwn } from './work.mjs';

export const clockTimePattern = /^(?:[01]?\d|2[0-3]):[0-5]\d$/u;
const day = 24 * 60;
const minute = n => Number.isSafeInteger(n) && n >= 0;
const label = value => typeof value === 'string' && value.isWellFormed() && value.trim();
const fields = (value, names) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).every(key => names.includes(key));

// Only authored, unconditional changes belong here. A rumour or a character's
// contingent fate must not be promoted to a scheduled fact.
function pointOfReturn(value, start, places) {
  requireLwn(fields(value, ['time', 'locationId', 'scene', 'awakening', 'companions'])
    && minute(value.time) && value.time <= start && places?.site(value.locationId)
    && label(value.scene) && label(value.awakening), 'LWN_CALENDAR');
  const { time, locationId, scene, awakening } = value;
  const point = { time, locationId, scene, awakening };
  if (Object.hasOwn(value, 'companions')) {
    const raw = value.companions;
    requireLwn(fields(raw, ['soloDeaths', 'minuteOfDay', 'positions']) && minute(raw.soloDeaths)
      && minute(raw.minuteOfDay) && raw.minuteOfDay < day && Array.isArray(raw.positions) && raw.positions.length
      && [...raw.positions].every(name => label(name) && name === name.trim())
      && new Set(raw.positions).size === raw.positions.length, 'LWN_CALENDAR');
    point.companions = Object.freeze({ soloDeaths: raw.soloDeaths, minuteOfDay: raw.minuteOfDay,
      positions: Object.freeze([...raw.positions]) });
  }
  return Object.freeze(point);
}

function localPressures(source, places) {
  if (!Object.hasOwn(source, 'local')) return {};
  const { local } = source;
  requireLwn(local && typeof local === 'object' && !Array.isArray(local)
    && Object.entries(local).every(([id, text]) => places?.site(id) && label(text)), 'LWN_CALENDAR');
  return { local: Object.freeze({ __proto__: null, ...local }) };
}

// Public conditions at one place, not events. The time range is part of
// the work revision; no flag or history entry is required to expire it.
function sceneWindows(source, places) {
  if (!Object.hasOwn(source, 'sceneWindows')) return {};
  const byPlace = source.sceneWindows;
  requireLwn(byPlace && typeof byPlace === 'object' && !Array.isArray(byPlace), 'LWN_CALENDAR');
  const compiled = Object.create(null);
  for (const [id, windows] of Object.entries(byPlace)) {
    requireLwn(places?.site(id) && Array.isArray(windows) && windows.length, 'LWN_CALENDAR');
    let end = 0;
    compiled[id] = Object.freeze(Array.from(windows, item => {
      requireLwn(fields(item, ['from', 'until', 'text']) && minute(item.from) && item.from >= end
        && minute(item.until) && item.until > item.from && label(item.text), 'LWN_CALENDAR');
      const { from, until, text } = item;
      end = until;
      return Object.freeze({ from, until, text });
    }));
  }
  return { sceneWindows: Object.freeze(compiled) };
}

export function sceneAt(windows, time) {
  if (!windows) return;
  let start = 0, end = windows.length;
  while (start < end) {
    const i = Math.floor((start + end) / 2);
    const item = windows[i];
    if (time < item.from) end = i;
    else if (time >= item.until) start = i + 1;
    else return item;
  }
}

export function compileCalendar(raw, places) {
  requireLwn(fields(raw, ['time', 'minuteOfDay', 'phase', 'situation', 'local', 'events', 'returnPoint', 'sceneWindows'])
    && minute(raw.time) && minute(raw.minuteOfDay) && raw.minuteOfDay < day
    && label(raw.phase) && label(raw.situation) && Array.isArray(raw.events), 'LWN_CALENDAR');
  const { time, minuteOfDay, phase, situation } = raw;
  const ids = new Set();
  let previous = time;
  const events = Array.from(raw.events, event => {
    requireLwn(fields(event, ['id', 'at', 'phase', 'situation', 'local', 'onset'])
      && label(event.id) && event.id === event.id.trim() && !ids.has(event.id)
      && minute(event.at) && event.at > previous && label(event.phase)
      && label(event.situation) && label(event.onset), 'LWN_CALENDAR');
    const { id, at, phase, situation, onset } = event;
    ids.add(id);
    previous = at;
    return Object.freeze({ id, at, phase, situation, onset, ...localPressures(event, places) });
  });
  const returnPoint = Object.hasOwn(raw, 'returnPoint') && pointOfReturn(raw.returnPoint, time, places);
  return Object.freeze({ time, minuteOfDay, phase, situation, events: Object.freeze(events),
    ...localPressures(raw, places), ...sceneWindows(raw, places), ...(returnPoint && { returnPoint }) });
}

export function calendarEntries(calendar) {
  return calendar.events.map(({ id, at, phase, onset }) => ({
    id, title: id, family: 'event_node', text: onset, once: true, mode: 'conditional',
    timeWindow: { fromMinute: at }, effects: { setPhase: phase }, initialVisibility: { scope: 'world_only' },
  }));
}

const unit = { type: 'string', pattern: '^[0-9]+$' };
export function passageTool(tool) {
  return tool('elapse', '确实过了一段时间才用。报当地终点同时填 toDay 和 toTime，当天也一样。只知道经过多久就填 days、hours、minutes。二选一，数字用字符串。约定、回忆或一面之词不走时。',
    { toDay: { ...unit, description: '与 toTime 同填。当地日序与 clock.day 同起点，零点换日。' },
      toTime: { type: 'string', description: '与 toDay 同填。当地 24 小时时刻，如 06:20。' },
      days: unit, hours: unit, minutes: unit }, []);
}

// The model chooses the moment in the fiction. The calendar, not the
// writer, converts it to elapsed minutes and stops at the next event.
function duration({ toDay, toTime, ...elapsed }, calendar, from) {
  if (Object.values(elapsed).some(value => !/^\d+$/u.test(value))) return;
  const span = Number(elapsed.days ?? 0) * day + Number(elapsed.hours ?? 0) * 60 + Number(elapsed.minutes ?? 0);
  if (toDay === undefined && toTime === undefined) return span;
  if (!/^\d+$/u.test(toDay) || !clockTimePattern.test(toTime)) return;
  const [hours, minutes] = toTime.split(':').map(Number);
  const midnight = Number(toDay) * day;
  if (!minute(midnight)) return;
  const target = midnight - calendar.minuteOfDay + hours * 60 + minutes;
  if (!minute(target) || target <= from) return;
  const delta = target - from;
  if (!Object.keys(elapsed).length || span === delta) return delta;
}

// Same local clock as elapse, without advancing it or applying events.
export function nextLocalMinute(calendar, from, { toDay, toTime }) {
  const span = duration({ toDay, toTime }, calendar, from);
  if (span) return from + span;
}

export function localTime(calendar, time) {
  const offset = time % day + calendar.minuteOfDay;
  const digits = n => String(n).padStart(2, '0');
  return { day: Math.floor(time / day) + Math.floor(offset / day),
    time: digits(Math.floor(offset / 60) % 24) + ':' + digits(offset % 60) };
}

// Validate the page clock even when the date would be omitted as current.
// The minute heard at a particular site still comes from receiptMinute.
export function verifyAppointmentClock({ turn, snapshot }, before) {
  const { passage } = turn.trace.lwn;
  requireLwn(before?.turn === turn.turnNumber - 1 && before.workId === snapshot.workId
    && Number.isSafeInteger(before.time) && before.time >= 0 && (passage
      ? passage.from === before.time && Number.isSafeInteger(passage.to) && passage.to > passage.from
        && snapshot.time === passage.to && snapshot.lwnClockAt === turn.turnNumber
      : snapshot.time === before.time && snapshot.lwnClockAt === before.lwnClockAt), 'LWN_STALE_SOURCE');
}

// A clock on a receipt dates the encounter, not everything mentioned in it.
export function recordedAt(calendar, time, clock) {
  requireLwn(minute(time), 'LWN_STALE_SOURCE');
  const then = localTime(calendar, time);
  requireLwn(then.day < clock.day || (then.day === clock.day && then.time <= clock.time), 'LWN_STALE_SOURCE');
  if (then.day !== clock.day || then.time !== clock.time) return then;
}

// The old world's clock is not the awakening clock. Only unconditional
// calendar events can pass without the player's presence or another choice.
export function closingTime(calendar, from, count) {
  const rule = calendar.returnPoint?.companions;
  if (!rule) return;
  requireLwn(minute(from) && Number.isSafeInteger(count) && count > 0, 'LWN_STALE_SOURCE');
  const local = (from % day + calendar.minuteOfDay) % day;
  const to = from + ((rule.minuteOfDay - local + day) % day || day);
  requireLwn(minute(to), 'LWN_CALENDAR');
  const events = calendar.events.filter(e => e.at > from && e.at <= to).map(e => e.id);
  const phase = (calendar.events.findLast(e => e.at <= to) ?? calendar).phase;
  return { to, phase, events, forcedSoloCount: Math.min(count, rule.soloDeaths) };
}

export function finishWorld(work, state, count) {
  const close = closingTime(work.calendar, state.time, count);
  if (!close) return;
  const { state: final } = applyWorldEventCommit(work.library, state, {
    advanceMinutes: close.to - state.time, eventIds: close.events, bumpTurn: false,
  });
  requireLwn(final.time === close.to && final.phase === close.phase
    && final.completedEvents.length === state.completedEvents.length + close.events.length
    && close.events.every((id, i) => final.completedEvents[state.completedEvents.length + i] === id), 'LWN_CALENDAR');
  return close;
}

export function worldTime(work, state) {
  const { calendar, library } = work;
  const current = calendar.events.findLast(event => event.at <= state.time) ?? calendar;
  requireLwn(minute(state.time) && current.phase === state.phase
    && calendar.events.every(event => (event.at <= state.time) === state.completedEvents.includes(event.id)),
  'LWN_CALENDAR');
  let passage;
  function now(person, present = !person) {
    const clock = localTime(calendar, state.time);
    const sceneNow = present && !state.lwnStop?.inTransit && sceneAt(calendar.sceneWindows?.[state.locationId], state.time)?.text;
    const view = sceneNow ? { clock, sceneNow } : { clock };
    if (person) return view;
    const moment = calendar.events.findLast(event => event.at <= state.time) ?? calendar;
    const local = moment.local?.[state.locationId];
    return { ...view, situation: moment.situation, ...(local && { local }),
      ...(state.lwnClockAt && { measuredAt: state.lwnClockAt }),
      ...(passage && { elapsedMinutes: passage.to - passage.from }),
      ...(passage?.event && { happeningNow: moment.onset }) };
  }
  function span(minutes) {
    if (!minute(minutes) || !minutes || !minute(state.time + minutes)) return;
    const from = state.time;
    const next = library.index.calendarEvents.find(node => node.timeWindow.fromMinute > from);
    const event = next && next.timeWindow.fromMinute <= from + minutes ? next : undefined;
    const to = event ? event.timeWindow.fromMinute : from + minutes;
    return { from, to, event };
  }
  function advance({ from, to, event }) {
    requireLwn(from === state.time, 'LWN_CALENDAR');
    if (event) requireLwn(isEntryEligible(event, { ...state, time: to }).ok, 'LWN_CALENDAR');
    const update = applyWorldEventCommit(library, state, { advanceMinutes: to - from, bumpTurn: false,
      eventIds: event ? [event.id] : [] }).state;
    const { time, phase, completedEvents, triggeredOnce } = update;
    Object.assign(state, { time, phase, completedEvents, triggeredOnce, lwnClockAt: state.turn + 1 });
    passage = { from: passage?.from ?? from, to, ...(event && { event: event.id }) };
    return passage;
  }
  function plan(args) {
    if (passage) return;
    if (!Object.hasOwn(args, 'until')) return span(duration(args, calendar, state.time));
    if (args.until !== 'scene_end' || Object.keys(args).length !== 1 || state.lwnStop?.inTransit) return;
    const scene = sceneAt(calendar.sceneWindows?.[state.locationId], state.time);
    if (scene) return span(scene.until - state.time);
  }
  function pass(args) {
    const proposed = plan(args);
    if (proposed) return advance(proposed);
  }
  // A cut that explicitly ended before departure can be followed by the
  // actual walk. All other elapsed time already includes any journey.
  function journey(destinationId, minutes, beforeDeparture) {
    if (!minutes || passage !== beforeDeparture || passage?.event) return;
    const proposed = span(minutes);
    requireLwn(proposed, 'LWN_CALENDAR');
    const { from, to, event } = proposed;
    return { interrupted: !!event, ...(!event && { arrival: localTime(calendar, to) }),
      complete() {
        const result = advance(proposed);
        // The clock may include a wait before setting out. Only this leg
        // counts towards the distance covered when the next event struck.
        if (event) state.lwnWalk = { destinationId, turnNumber: state.turn + 1, from, remaining: minutes - (to - from) };
        return result;
      } };
  }
  return { now, plan, pass, journey };
}

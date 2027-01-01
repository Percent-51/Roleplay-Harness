import { validateCooperativeVisualUi, visualUiScopeKey } from './cooperative-visual-ui.mjs';
import { applyTurnSurfacePatch } from './turn-resonance-consumer.mjs';
import { uiError } from './custom-ui/protocol.mjs';

const ports = new Map();
const same = (a, b) => visualUiScopeKey(a?.memoryScope) === visualUiScopeKey(b?.memoryScope);
const running = value => ['running', 'cancelling'].includes(value?.generation?.state);
export const TURN_SURFACE_POLL_MS = 100;
export const TURN_SURFACE_POLL_LIMIT_MS = 120_000;
export function getTurnResonancePort(scope) { return ports.get(visualUiScopeKey(scope)); }

/** Side effects still go through the original controller; only reads are polled. */
export function attachTurnResonanceService(original, { pollMs = TURN_SURFACE_POLL_MS, limitMs = TURN_SURFACE_POLL_LIMIT_MS } = {}) {
  const entries = new Map(); let controller = null;
  const current = entry => controller && same(controller.getSnapshot().play, entry.play) && !['playClose', 'playOpen'].includes(controller.getSnapshot().playOperation);
  function stop(entry) { ++entry.epoch; clearTimeout(entry.timer); clearTimeout(entry.deadline); entry.timer = null; entry.deadline = null; }
  function notify(entry, error = null) {
    const display = error ? { projection: entry.committed, cards: entry.cards, status: 'revoked' }
      : applyTurnSurfacePatch(entry.committed, entry.capability);
    entry.display = { ...display, capability: entry.capability, busy: running(entry.play), error };
    for (const fn of entry.listeners) fn(entry.display);
  }
  function schedule(entry) {
    if (entry.stopped || !entry.listeners.size || !running(entry.play) || entry.timer || entry.reading || !current(entry)) return;
    entry.deadline ??= setTimeout(() => {
      stop(entry); entry.stopped = true; notify(entry, uiError('TURN_SURFACE_POLL_TIMEOUT', '本轮状态读取已超时，请读取当前状态核对。'));
    }, limitMs);
    const epoch = entry.epoch, requestId = entry.play.generation.runId;
    entry.timer = setTimeout(async () => {
      entry.timer = null;
      if (entry.epoch !== epoch || !current(entry)) return;
      entry.reading = true;
      try {
        const reply = await original.playRead(identity(entry.play));
        if (entry.epoch !== epoch || !current(entry)) return;
        if (reply.generation?.runId !== requestId) throw uiError('TURN_SURFACE_REQUEST_CHANGED', '在途状态不属于当前请求，请读取核对。');
        accept(reply);
        if (!running(reply)) {
          stop(entry);
          if (!await controller.read({ background: true }) && current(entry)) notify(entry, uiError('TURN_SURFACE_BODY_UNCONFIRMED', '状态已收敛，正文尚未确认，请读取当前状态。'));
        }
      } catch (error) { if (entry.epoch === epoch) { stop(entry); entry.stopped = true; notify(entry, error); } }
      finally { entry.reading = false; if (entry.epoch === epoch) schedule(entry); }
    }, pollMs);
  }
  const identity = play => ({ runtimeId: play.runtimeId, workId: play.workId, sessionId: play.sessionId });
  function accept(play) {
    if (!play?.visualUi?.turnResonance) return;
    const projection = validateCooperativeVisualUi(play.visualUi, play), capability = projection.turnResonance;
    const key = visualUiScopeKey(projection.snapshot.scope); let entry = entries.get(key);
    if (!entry) {
      entry = { play, committed: projection, cards: capability.cards, capability, listeners: new Set(), epoch: 0, timer: null, deadline: null, reading: false };
      const port = {
        subscribe(listener) { entry.listeners.add(listener); listener(entry.display); schedule(entry); return () => { entry.listeners.delete(listener); if (!entry.listeners.size) stop(entry); }; },
        getSnapshot: () => entry.display,
        async action(actionId, params) {
          if (!current(entry) || running(entry.play)) return false;
          const result = await controller.action(actionId, params);
          if (!result) notify(entry, uiError('TURN_SURFACE_ACTION_UNCONFIRMED', '操作未确认，请读取当前状态后再决定是否重试。'));
          return result;
        },
        async read() { if (!current(entry)) return false; const result = await controller.read({ background: true }); if (result) { entry.stopped = false; schedule(entry); } return result; },
      };
      entry.port = port; entries.set(key, entry); ports.set(key, port);
    }
    if (projection.snapshot.revision < entry.committed.snapshot.revision) throw uiError('TURN_SURFACE_STALE', '状态回执已陈旧。');
    if (entry.play.generation.runId !== play.generation.runId) { stop(entry); entry.stopped = false; }
    entry.play = play; entry.committed = projection; entry.capability = capability; entry.cards = capability.cards;
    notify(entry); schedule(entry);
  }
  const service = Object.fromEntries(Object.entries(original).map(([method, invoke]) => [method, async input => {
    const readingEntry = method === 'playRead' ? [...entries.values()].find(entry => identityMatches(entry.play, input)) : null;
    const readEpoch = readingEntry?.epoch;
    if (method === 'playClose') for (const entry of entries.values()) if (identityMatches(entry.play, input)) stop(entry);
    let reply;
    try { reply = await invoke(input); }
    catch (error) {
      if (!readingEntry || readingEntry.epoch === readEpoch && current(readingEntry))
        for (const entry of entries.values()) if (identityMatches(entry.play, input)) { stop(entry); entry.stopped = true; notify(entry, error); }
      throw error;
    }
    if (method === 'playClose' && reply?.status === 'closed') {
      for (const [key, entry] of entries) if (identityMatches(entry.play, input)) { stop(entry); entries.delete(key); if (ports.get(key) === entry.port) ports.delete(key); }
    } else if (!readingEntry || readingEntry.epoch === readEpoch && current(readingEntry)) {
      try { accept(reply); }
      catch (error) {
        for (const entry of entries.values()) if (identityMatches(entry.play, input)) { stop(entry); entry.stopped = true; notify(entry, error); }
        throw error;
      }
    }
    return reply;
  }]));
  service.bindTurnResonanceConsumer = owner => {
    if (controller) throw new TypeError('turn resonance service already has a controller'); controller = owner;
    const unsubscribe = owner.subscribe(() => { for (const entry of entries.values()) { if (!current(entry)) stop(entry); else schedule(entry); } });
    return () => { unsubscribe(); controller = null; for (const [key, entry] of entries) { stop(entry); if (ports.get(key) === entry.port) ports.delete(key); } entries.clear(); };
  };
  return service;
}
const identityMatches = (a, b) => ['runtimeId', 'workId', 'sessionId'].every(key => a?.[key] === b?.[key]);

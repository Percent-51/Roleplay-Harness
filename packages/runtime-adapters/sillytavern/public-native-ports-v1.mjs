// SPDX-License-Identifier: AGPL-3.0
import { ST_PLAY_MESSAGE_ID } from './unified-play.mjs';
import { createSt119SaveVerifier } from './unified-save-verifier.mjs';
import { registerStHelperMessageWrites, subscribeStHelperMessageBinding } from './unified-browser-runtime.mjs';

const error = (code, message, cause) => Object.assign(new Error(message, { cause }), { code });
const stale = () => error('ST_PUBLIC_DOCUMENT_STALE', 'Reopen the current character message document');
const busy = () => error('ST_PUBLIC_BUSY', 'Finish the pending native operation first');
const worldOf = character => character.data?.extensions?.world ?? null;

// A row is not owned by its position in the transcript. Require one live row
// and refuse to infer a common identity for historical, conflicting variants.
function locate(context, messageId) {
  const matches = context.chat.filter(row => row.extra?.[ST_PLAY_MESSAGE_ID] === messageId);
  if (matches.length !== 1) throw stale();
  const [row] = matches;
  const swipe = Array.isArray(row.swipes) ? row.swipe_id ?? 0 : null;
  if (typeof row.mes !== 'string' || (swipe !== null && (!Number.isSafeInteger(swipe) || swipe < 0 ||
      row.swipes[swipe] !== row.mes))) throw stale();
  for (const info of row.swipe_info ?? []) {
    if (info?.extra && Object.hasOwn(info.extra, ST_PLAY_MESSAGE_ID) && info.extra[ST_PLAY_MESSAGE_ID] !== messageId) throw stale();
  }
  return { row, swipe };
}

/** One installation per dedicated native document. Only the trusted host may issue owners. */
export function installPublicNativePorts({ runtime, st, getContext, confirmCharacter, fetchImpl = globalThis.fetch }) {
  const owners = new Map();
  let revision = 0, pauses = 0, pending = null, confirming = false, uncertain = null;
  registerStHelperMessageWrites(async () => {
    if (uncertain) throw uncertain;
    await pending;
  }, () => {
    pauses++;
    let resumed = false;
    return () => { if (!resumed) { resumed = true; pauses--; } };
  });
  subscribeStHelperMessageBinding(() => {
    revision++;
    for (const owner of owners.values()) owner.close();
  });

  async function openDocument({ workId, sessionId, managedDocumentId, messageId }) {
    if (confirming || pending || pauses) throw busy();
    const identity = Object.freeze({ workId, sessionId, managedDocumentId, messageId });
    if (Object.values(identity).some(value => typeof value !== 'string' || !value.trim())) throw stale();
    const epoch = revision;
    const bound = () => {
      const binding = runtime.getHelperMessageBinding();
      const context = getContext();
      if (!binding || binding.retired || revision !== epoch || binding.workId !== workId ||
          binding.sessionId !== sessionId || binding.managedDocumentId !== managedDocumentId ||
          context.groupId || context.chatId !== sessionId || context.characters[context.characterId]?.avatar !== workId) throw stale();
      return context;
    };
    const initial = bound();
    const { row, swipe } = locate(initial, messageId);
    const { chat, characterId, eventSource } = initial;
    const character = initial.characters[characterId];
    const world = worldOf(character);
    const integrity = initial.chatMetadata?.integrity;
    if (!integrity) throw stale();
    function current() {
      const context = bound();
      const now = locate(context, messageId);
      if (context.chatMetadata?.integrity !== integrity || context.chat !== chat || context.characterId !== characterId || context.characters[characterId] !== character ||
          worldOf(character) !== world || now.row !== row || now.swipe !== swipe) throw stale();
      return context;
    }
    confirming = true;
    try {
      if (await confirmCharacter(identity) !== true) throw error('ST_PUBLIC_DENIED', 'Character access was not confirmed');
      current();
      if (pending || pauses) throw busy();
    } finally { confirming = false; }

    const stops = new Set();
    function close() {
      if (owners.get(messageId) === document) owners.delete(messageId);
      for (const stop of stops) stop();
    }
    function check() {
      if (owners.get(messageId) !== document) throw stale();
      try { return current(); } catch (cause) { close(); throw cause; }
    }
    function on(event, listener, { once = false } = {}) {
      check();
      if (typeof listener !== 'function' || typeof event !== 'string' || !event) throw new TypeError('Expected event and callback');
      function stop() {
        if (stops.delete(stop)) eventSource.removeListener(event, deliver);
      }
      function deliver(...args) {
        if (!stops.has(stop)) return;
        try { check(); } catch { return; }
        if (once) stop();
        return listener(...args);
      }
      eventSource.on(event, deliver);
      stops.add(stop);
      return Object.freeze({ stop });
    }
    function readMessage() {
      check();
      return { messageId, swipe, text: row.mes };
    }
    async function readWorldbook() {
      const context = check();
      if (typeof world !== 'string' || !world.trim()) throw error('ST_PUBLIC_NO_WORLD', 'No character worldbook is bound');
      const data = await context.loadWorldInfo(world);
      check();
      if (!data) throw error('ST_PUBLIC_NO_WORLD', 'Bound worldbook is unavailable');
      return { name: world, data: structuredClone(data) };
    }
    const verify = createSt119SaveVerifier({ workId, sessionId, getContext: current, fetchImpl });
    function writable() {
      check();
      if (st.isGenerating() || st.isChatSaving || st.worldRuntimeExecution?.busy?.() ||
          st.worldRuntimeExecution?.editing?.() || (st.swipeState !== undefined && st.swipeState !== 'none')) throw busy();
    }
    async function commit(expectedText, text) {
      writable();
      if (row.mes !== expectedText) throw error('ST_PUBLIC_CONFLICT', 'Message changed while queuing the edit');
      const changes = [[row, 'mes', text]];
      if (swipe !== null) changes.push([row.swipes, swipe, text]);
      const activeInfo = swipe === null ? null : row.swipe_info?.[swipe];
      for (const extra of new Set([row.extra, activeInfo?.extra])) {
        if (extra && Object.hasOwn(extra, 'display_text')) changes.push([extra, 'display_text', text]);
      }
      const before = changes.map(([obj, key]) => obj[key]);
      try {
        for (const [obj, key, value] of changes) obj[key] = value;
        await verify();
        check();
      } catch (cause) {
        // Never save the prior transcript into a newly selected session. If
        // the native owner moved, require a reload rather than claiming undo.
        try {
          current();
          if (changes.some(([obj, key, value]) => obj[key] !== value)) throw stale();
          changes.forEach(([obj, key], i) => { obj[key] = before[i]; });
          await verify();
        } catch (rollback) {
          uncertain = error('ST_PUBLIC_ROLLBACK_UNCONFIRMED', 'Reload before continuing: rollback not verified',
            new AggregateError([cause, rollback]));
          throw uncertain;
        }
        throw cause;
      }
      const saved = readMessage();
      try { await getContext().updateMessageBlock(chat.indexOf(row), row); }
      catch (cause) { throw error('ST_PUBLIC_SAVED_REFRESH_FAILED', 'Saved; refresh the native display', cause); }
      return saved;
    }
    async function writeMessage({ expectedText, text }) {
      if (uncertain) throw uncertain;
      if (pending || pauses || confirming) throw busy();
      writable();
      if (typeof text !== 'string' || expectedText !== row.mes) throw error('ST_PUBLIC_CONFLICT', 'Read the current message before editing');
      pending = Promise.resolve().then(() => commit(expectedText, text));
      try { return await pending; } finally { pending = null; }
    }
    const document = Object.freeze({ identity, on, readMessage, writeMessage, readWorldbook, close });
    owners.get(messageId)?.close();
    owners.set(messageId, document);
    return document;
  }
  return Object.freeze({ openDocument });
}

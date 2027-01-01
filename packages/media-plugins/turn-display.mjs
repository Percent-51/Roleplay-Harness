import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { projectMessageDisplay } from '../client/runtime-shell/message-display.mjs';
import { sanitizeDisplayHtml } from '../compatibility/play-display-regex.mjs';
import { EmptyDisplayProse, readPublicDisplayProse, readSanitizedProseBlocks } from '../compatibility/public-display-prose.mjs';
import { hostError } from '../desktop-product/batch1-02-host-support.mjs';
import { turnBody } from './turn-text.mjs';
import { mediaMessageStamp } from './turn-binding.mjs';

const stale = () => hostError('MEDIA_MESSAGE_STALE', '阅读页或楼层已变化，请在当前存档重新选择。');
const unverified = () => hostError('MEDIA_DISPLAY_UNVERIFIED', '无法确认本楼可见正文，未发送媒体请求。请重开本档后核对。');

function mediaProse(view, row, runtimeId, message, check, signal) {
  if (view?.displayError || typeof view?.html !== 'string' || view.css?.trim()) throw unverified();
  try {
    const safe = sanitizeDisplayHtml(view.html);
    const prose = readPublicDisplayProse({ ...safe, diagnostics: [...view.diagnostics ?? [], ...safe.diagnostics] }, { keepEmphasis: true });
    // Some native readers leave inline Markdown in a text node. Keep its
    // emphasis for speech, but never read inline code or a link target.
    const narrative = turnBody(prose);
    const body = narrative.replace(/\n(?:[ \t]*\n)+/g, '\n').trim();
    if (!body) throw new EmptyDisplayProse();
    // The reader has already produced and sanitized this exact view. Keep
    // block extraction and the per-message conflict token off the speech path.
    function layout() {
      check();
      const stamp = mediaMessageStamp(runtimeId, message);
      if (stamp !== mediaMessageStamp(runtimeId, row)) throw stale();
      if (view.layoutBlocked || view.authorPanel || view.authorPanels?.length || view.diagnostics?.length ||
          safe.diagnostics.length || safe.removed.length || narrative !== prose) throw unverified();
      let blocks;
      try { blocks = readSanitizedProseBlocks(safe.html); }
      catch { throw unverified(); }
      const displayRevision = createHash('sha256').update(JSON.stringify([
        message.messageId, stamp, safe.html, blocks,
      ])).digest('hex');
      return { displayRevision, blocks };
    }
    return { body, check, signal, layout };
  } catch (error) {
    if (error instanceof EmptyDisplayProse) throw hostError('MEDIA_SCOPE_EMPTY', '本楼没有可供朗读或配图的正文。');
    throw unverified();
  }
}

function nativeInputs(snapshot) {
  return { rules: snapshot.displayRules ?? [], templateProtocol: snapshot.originalUi?.templateProtocol,
    lastMessageId: snapshot.messages.length - 1 };
}

// ST and imported AT cards already have a display projection. Do not run
// scripts, templates or random macros again when a player asks for audio.
function displayedRows(snapshot) {
  const shell = snapshot.stShellState;
  const views = new Map();
  for (const view of shell?.display ?? []) {
    views.set(view.id, views.has(view.id) ? null : {
      html: view.authorPanel ? view.cleanedHtml : view.html,
      css: view.css, displayError: view.displayError,
      layoutBlocked: Boolean(view.authorPanel || view.authorPanels?.length || view.panelRecords?.length ||
        view.removedMarkup?.length || view.diagnostics?.length || view.templateDecoration),
    });
  }
  const hidden = new Set(shell?.snapshot?.messages?.filter(row => row.is_hidden).map(row => row.id));
  const rows = new Map();
  for (const [index, message] of snapshot.messages.entries()) {
    const { messageId, role, text, displayText, swipeId } = message;
    if (rows.has(messageId) || role !== 'assistant' || message.streaming || message.is_hidden || hidden.has(messageId)) {
      rows.set(messageId, null);
      continue;
    }
    rows.set(messageId, { messageId, role, text, displayText, swipeId, swipe_id: message.swipe_id,
      revision: message.revision, revisions: message.revisions, index, view: views.get(messageId) });
  }
  return rows;
}

// Retain only the current reader window. A playRead used for a write check
// does not itself issue a display: it must agree with the live page.
export function createTurnMediaReader() {
  let page;
  function publish(snapshot, signal) {
    if (!signal || signal.aborted || !Array.isArray(snapshot?.messages)) return;
    if (page?.signal === signal && Number(page.revision) > Number(snapshot.revision)) return;
    if (page?.signal !== signal) signal.addEventListener('abort', () => {
      if (page?.signal === signal) page = undefined;
    }, { once: true });
    const staged = snapshot.stShellState || snapshot.runtimeId === 'sillytavern' || snapshot.cardSourceFamily === 'legacy-st';
    page = { signal, scope: snapshot.memoryScope, revision: snapshot.revision, rows: displayedRows(snapshot),
      native: staged ? undefined : nativeInputs(snapshot) };
  }
  function bind() {
    const signal = page?.signal;
    return (snapshot, message) => {
      if (!signal || signal.aborted || signal !== page?.signal || snapshot.revision !== page.revision ||
          !isDeepStrictEqual(snapshot.memoryScope, page.scope)) throw stale();
      const row = page.rows.get(message.messageId);
      if (!row || message.role !== 'assistant' || message.streaming || message.is_hidden || row.text !== message.text ||
          row.swipeId !== message.swipeId) throw stale();
      const observed = page;
      const check = () => {
        if (signal.aborted || !page || page.signal !== signal || page.revision !== observed.revision ||
            page !== observed && (!isDeepStrictEqual(page.scope, observed.scope) || !isDeepStrictEqual(page.native, observed.native) ||
              !isDeepStrictEqual(page.rows.get(message.messageId), row))) throw stale();
      };
      if (!page.native) return mediaProse(row.view, row, snapshot.runtimeId, message, check, signal);
      // Native AT has no staged HTML. Use the same completed display values
      // and depth as the reader, not the transcript or an automatic translation.
      if (row.displayText !== message.displayText || snapshot.messages[row.index] !== message ||
          !isDeepStrictEqual(nativeInputs(snapshot), page.native)) throw stale();
      // A new draw or a different clock cannot establish what the player saw.
      const unavailable = () => { throw unverified(); };
      let view;
      try {
        view = projectMessageDisplay(row.displayText ?? row.text, {
          ...page.native, runtimeId: snapshot.runtimeId, depth: page.native.lastMessageId - row.index,
          now: unavailable, random: unavailable,
        });
      } catch { throw unverified(); }
      return mediaProse(view, row, snapshot.runtimeId, message, check, signal);
    };
  }
  return { publish, bind };
}

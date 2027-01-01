export const ST_HELPER_AUTHOR_SEND_REVISION = 'helper-author-send-local-r1';
const ACTION = 'helper-author-send';
const fail = (code, message) => Object.assign(new Error(message), { code });

/** One native/controller, no source supply or installation as an import side effect. */
export function createStHelperAuthorSendCandidate({ getPlay, uuid = () => globalThis.crypto.randomUUID() }) {
  if (typeof getPlay !== 'function' || typeof uuid !== 'function') throw fail('ST_HELPER_AUTHOR_BINDING', 'Original play and UUID suppliers are required');
  const active = new Map(); let native = null;
  const matches = (record, request) => record && request.actionId === ACTION
    && request.payload?.eventId === record.eventId && request.payload.messageId === record.identity.messageId
    && request.payload.documentId === record.identity.documentId;
  function decorateNative(binding) {
    if (native || typeof binding?.send !== 'function' || typeof binding?.read !== 'function')
      throw fail('ST_HELPER_AUTHOR_BINDING', 'Decorate the single original native binding exactly once');
    native = binding;
    return { ...binding,
      supportsAction: request => request.actionId === ACTION ? !!matches(active.get(request.payload?.eventId), request)
        : binding.supportsAction?.(request) === true,
      async action(request) {
        if (request.actionId !== ACTION) return binding.action(request);
        const record = active.get(request.payload?.eventId);
        if (!matches(record, request) || record.started) throw fail('ST_HELPER_AUTHOR_STALE', 'Original author click record is unavailable or already consumed');
        record.assertCurrent(); record.started = true;
        return binding.send({ text: record.text });
      },
    };
  }
  function bindDocument({ document, identity, assertCurrent, matchReviewedClick, allowReviewedControlRefresh = null }) {
    if (!native || !document?.addEventListener || typeof assertCurrent !== 'function' || typeof matchReviewedClick !== 'function'
      || (allowReviewedControlRefresh !== null && typeof allowReviewedControlRefresh !== 'function')
      || ['workId', 'sessionId', 'messageId', 'documentId'].some(key => typeof identity?.[key] !== 'string' || !identity[key]))
      throw fail('ST_HELPER_AUTHOR_BINDING', 'Bound original document, identity and reviewed click matcher are required');
    assertCurrent();
    const capturedIdentity = Object.freeze({ ...identity }), records = new WeakMap();
    let currentClick = null, disposed = false;
    function current() {
      if (disposed) throw fail('ST_HELPER_AUTHOR_STALE', 'Original author document has retired');
      assertCurrent();
    }
    // Owner-private: the source supplier wraps the exact reviewed handler, not
    // a document capture listener whose microtask can precede target dispatch.
    function runReviewedClick(event, operation) {
      if (typeof operation !== 'function') throw fail('ST_HELPER_AUTHOR_BINDING', 'Original handler callback is required');
      current();
      const previous = currentClick;
      currentClick = event?.type === 'click' && event.isTrusted === true && event.target?.ownerDocument === document
        && matchReviewedClick(event) ? event : null;
      try { return operation(); }
      finally { currentClick = previous; }
    }
    function sendMessage(text) {
      try {
        current();
        const event = currentClick;
        if (!event) throw fail('ST_HELPER_AUTHOR_CLICK_REQUIRED', 'Sending requires this reviewed original user click');
        if (typeof text !== 'string') throw fail('ST_HELPER_AUTHOR_INPUT', 'Original author message must be a string');
        const previous = records.get(event);
        if (previous) {
          if (previous.text !== text) throw fail('ST_HELPER_AUTHOR_CONFLICT', 'One original click cannot send different texts');
          return previous.promise;
        }
        if (active.size || native.read().busy) throw fail('ST_PLAY_BUSY', 'Wait for the current original action to settle');
        const assertClickCurrent = (dispatch = false) => {
          current();
          let allowed = event.target?.isConnected && matchReviewedClick(event);
          if (!allowed && dispatch && event.target && !event.target.isConnected && allowReviewedControlRefresh) {
            allowed = allowReviewedControlRefresh(event) === true;
          }
          if (event.target?.ownerDocument !== document || !allowed)
            throw fail('ST_HELPER_AUTHOR_STALE', 'The reviewed original control changed before dispatch');
        };
        assertClickCurrent();
        const record = { eventId: uuid(), identity: capturedIdentity, text, assertCurrent: () => assertClickCurrent(true), started: false };
        const request = { workId: capturedIdentity.workId, sessionId: capturedIdentity.sessionId, requestId: uuid(), actionId: ACTION,
          payload: { eventId: record.eventId, messageId: capturedIdentity.messageId, documentId: capturedIdentity.documentId } };
        records.set(event, record); active.set(record.eventId, record);
        record.promise = (async () => {
          const play = getPlay();
          if (typeof play?.playAction !== 'function' || typeof play?.awaitActionSettlement !== 'function')
            throw fail('ST_HELPER_AUTHOR_BINDING', 'Original action acceptance and settlement controller is required');
          await play.playAction(request);
          const snapshot = await play.awaitActionSettlement(request);
          if (snapshot.generation.error) throw Object.assign(new Error(snapshot.generation.error.message), snapshot.generation.error);
          if (snapshot.generation.state === 'cancelled') throw fail('ST_HELPER_AUTHOR_CANCELLED', 'Original author send was cancelled');
          if (snapshot.generation.state !== 'idle') throw fail('ST_HELPER_AUTHOR_UNSETTLED', 'Original author send lacks a successful terminal receipt');
        })().finally(() => active.delete(record.eventId));
        return record.promise;
      } catch (error) { return Promise.reject(error); }
    }
    return Object.freeze({ sendMessage, runReviewedClick,
      dispose() { if (disposed) return; disposed = true; currentClick = null; },
    });
  }
  return Object.freeze({ decorateNative, bindDocument, get pending() { return active.size; } });
}

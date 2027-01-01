/** Isolated ST context: references the guest's existing APIs, never the primary window.
 * Behaviour references: TavernHelper 4.12.1 predefine.js (PolyForm-NC),
 * CicaTavern web/compat.js (AGPL-3.0-only). No third-party code copied. */
export function installAuthorFacade(read, events, report, ejsEnabled, openingSwipe) {
  const copy = value => JSON.parse(JSON.stringify(value));
  const types = Object.freeze({ MESSAGE_SENT: 'message_sent', MESSAGE_RECEIVED: 'message_received',
    MESSAGE_UPDATED: 'message_updated', CHARACTER_MESSAGE_RENDERED: 'character_message_rendered',
    CHAT_CHANGED: 'chat_id_changed', GENERATION_ENDED: 'generation_ended', APP_READY: 'app_ready' });

  // SillyTavern 1.20.1 replays APP_READY to late listeners. In a panel the
  // snapshot and helper are local: wait for its DOM, not for remote assets.
  // An author-emitted event must not substitute for this lifecycle signal.
  const waiting = new Map();
  let mounted = true, ready = window.document?.readyState !== 'loading';
  if (!ready) window.document.addEventListener('DOMContentLoaded', () => {
    ready = true;
    for (const [listener, invoke] of waiting) {
      waiting.delete(listener);
      invoke();
    }
  }, { once: true });
  window.addEventListener?.('pagehide', () => { mounted = false; waiting.clear(); }, { once: true });

  const on = (name, callback) => {
    if (name !== types.APP_READY) return events.on(name, callback);
    if (mounted) {
      // Capture the registering script's diagnostics, also for async handlers.
      const invoke = window.errorCatched(callback);
      if (ready) invoke();
      else waiting.set(callback, invoke);
    }
    return { stop: () => waiting.delete(callback) };
  };
  const off = (name, callback) => name === types.APP_READY ? waiting.delete(callback) : events.off(name, callback);
  const once = (name, callback) => {
    if (name === types.APP_READY) return on(name, callback);
    const binding = events.on(name, (...args) => { binding.stop(); return callback(...args); });
    return binding;
  };
  const context = {
    get chat() {
      const { messages, cardTitle } = read();
      const chat = copy(messages.map((row, index) => {
        const picker = index === 0 ? openingSwipe : undefined;
        const slot = row.swipe_id ?? picker?.swipeId ?? 0;
        return { name: row.name ?? (row.role === 'user' ? '玩家' : cardTitle),
          mes: row.content ?? row.text ?? '', is_user: row.role === 'user', is_system: row.role === 'system' || row.is_hidden === true,
          extra: row.extra ?? {}, variables: [row.variables?.[slot] ?? row.data ?? {}] };
      }));
      if (openingSwipe && chat[0]) {
        const { swipeId, swipeCount } = openingSwipe;
        const [active] = chat[0].variables;
        // An old frame can receive a new snapshot before it is unmounted.
        if ((messages[0].swipe_id ?? swipeId) !== swipeId) {
          chat[0].variables = [];
          return chat;
        }
        chat[0].swipe_id = swipeId;
        chat[0].variables = new Array(swipeCount);
        chat[0].variables[swipeId] = active;
        // Pickers check Array.isArray and length. No alternate text or checkpoints leave the host.
        chat[0].swipes = new Array(swipeCount);
      }
      return chat;
    },
    get chatMetadata() { return { variables: window.getVariables({ type: 'chat' }) }; },
    get name1() { return read().userName ?? '玩家'; },
    get name2() { return read().cardTitle; },
    getCurrentChatId: () => read().sessionId,
    getVariables: (...args) => window.getVariables(...args),
    getAllVariables: (...args) => window.getAllVariables(...args),
    getChatMessages: (...args) => window.getChatMessages(...args),
    replaceVariables: (...args) => window.replaceVariables(...args),
    updateVariablesWith: (...args) => window.updateVariablesWith(...args),
    setChatMessages: (...args) => window.setChatMessages(...args),
    executeSlashCommandsWithOptions: async command => ({ pipe: await window.triggerSlash(command), isError: false }),
    eventSource: { on, once, removeListener: off, emit: events.emit }, eventTypes: types,
  };
  if (openingSwipe) {
    // SillyTavern 1.20.1 st-context.js / script.js (AGPL-3.0): an explicit
    // picker target takes precedence over direction. Never infer a new generation.
    context.swipe = Object.freeze({
      async to(_event, _direction, options) {
        const target = options?.forceSwipeId;
        if (options?.forceMesId !== 0 || !Number.isSafeInteger(target) || target < 0 || target >= openingSwipe.swipeCount ||
            Object.keys(options).some(key => !['source', 'forceMesId', 'forceSwipeId'].includes(key)))
          throw new TypeError('请选择已有的开场版本');
        return window.setChatMessages([{ message_id: 0, swipe_id: target }]);
      },
    });
  }
  if (typeof ejsEnabled === 'boolean') {
    context.extensionSettings = Object.freeze({ EjsTemplate: Object.freeze({ enabled: ejsEnabled }) });
  }
  context.getContext = () => context;
  Object.defineProperty(window, 'SillyTavern', { configurable: true, value: Object.freeze(context) });
  window.tavern_events = types;
  window.eventOn = on;
  window.eventOff = window.eventRemoveListener = off;
  const helper = window.TavernHelper;
  if (helper?.eventOn) {
    const api = { ...helper, eventOn: on, ...(helper.eventOff && { eventOff: off }) };
    if (typeof helper.generate === 'function') {
      // TavernHelper 4.13.2 event.ts / responseGenerator.ts (PolyForm-NC):
      // the final text is a different signal from a stream or a chat message.
      const signals = Object.freeze({ GENERATION_ENDED: 'js_generation_ended',
        STREAM_TOKEN_RECEIVED_FULLY: 'js_stream_token_received_fully' });
      window.iframe_events = signals;
      let sequence = 0;
      api.generate = async input => {
        // This ID belongs only to this document. The host receipt stays private.
        const id = 'panel-generation-' + ++sequence;
        const text = await helper.generate(input);
        if (mounted && typeof text === 'string' && text) {
          void events.emit(signals.GENERATION_ENDED, text, id).catch(report);
        }
        return text;
      };
    }
    window.TavernHelper = Object.freeze(api);
  }
  window.eventOnce = once;
  window.eventEmit = async (name, ...args) => {
    try { await events.emit(name, ...args); } catch (cause) { report(cause); throw cause; }
  };
}

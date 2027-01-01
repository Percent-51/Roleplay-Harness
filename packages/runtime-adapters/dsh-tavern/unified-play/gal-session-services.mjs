import { createNativeConversationSource } from './native-conversation-client.mjs';

/** Assemble the original Gal read services over an authenticated Session.
 * rpc/readNative/signals remain caller-owned capabilities. No endpoint,
 * admission, Agent, save, or replacement stage state is implemented here. */
export async function createGalSessionServices({ sessionId, readNative, rpc: send, signals,
  createServices, conversationModules }) {
  if (typeof sessionId !== 'string' || !sessionId || typeof readNative !== 'function' ||
      typeof send !== 'function' || typeof signals?.subscribe !== 'function' ||
      typeof createServices !== 'function') throw new TypeError('DSHT_GAL_SESSION_INPUT');
  let disposed = false, native, views, coordination;
  const subscriptions = new Set();
  const identify = id => {
    if (disposed) throw new Error('DSHT_GAL_SESSION_DISPOSED');
    if (id !== sessionId) throw new Error('DSHT_VIEW_IDENTITY');
  };
  function rpc(method, args = {}, id = sessionId, request) {
    try {
      identify(id);
      if (args?.sessionId !== undefined && args.sessionId !== sessionId) throw new Error('DSHT_VIEW_IDENTITY');
    } catch (error) { return Promise.reject(error); }
    return send(method, args, id, request);
  }
  function retain(release) {
    let released = false;
    const stop = () => { if (released) return; released = true; subscriptions.delete(stop); release(); };
    subscriptions.add(stop); return stop;
  }
  const tavernSessionSignals = { subscribe(id, ...args) { identify(id); return retain(signals.subscribe(id, ...args)); } };
  const services = createServices({ modules: {}, bindings: { rpc } });
  function scope(module) {
    return {
      getSnapshot(id) { identify(id); return module.getSnapshot(id); },
      subscribe(id, ...args) { identify(id); return retain(module.subscribe(id, ...args)); },
      invalidate(id = sessionId) { identify(id); return module.invalidate(id); },
      setView(id, view) { identify(id); return module.setView(id, view); },
    };
  }
  const bubbleStore = {
    get(id) { identify(id); return services.bubbleStore.get(id); },
    load(id, renew) { identify(id); return services.bubbleStore.load(id, renew); },
    set(id, value) { identify(id); return services.bubbleStore.set(id, value); },
    invalidate(id) { identify(id); return services.bubbleStore.invalidate(id); },
    subscribe(fn) { identify(sessionId); return retain(services.bubbleStore.subscribe(fn)); },
    watch(id) { identify(id); return retain(services.bubbleStore.watch(id)); },
  };
  function dispose() {
    if (disposed) return;
    disposed = true;
    const errors = [];
    for (const stop of [...subscriptions].reverse()) try { stop(); } catch (error) { errors.push(error); }
    try { views?.evict(sessionId); } catch (error) { errors.push(error); }
    try { native?.dispose(); } catch (error) { errors.push(error); }
    if (errors.length) throw new AggregateError(errors, 'DSHT_GAL_SESSION_DISPOSE');
  }
  try {
    // Keep original RPC result shapes, complete view and full native records.
    // Reads are passive; nothing resumes or creates an Agent for assembly.
    const view = await rpc('getSession', { fullView: true });
    if (!view?.view) throw new Error('DSHT_GAL_SESSION_VIEW');
    const initial = await readNative();
    native = createNativeConversationSource({ sessionId, ...conversationModules, initial });
    const settings = await rpc('getDialogueBubbles', { sessionId });
    const sync = await rpc('syncSession', { kind: 'candidate' });
    bubbleStore.set(sessionId, settings);
    views = services.createLiveTavernViewModule({
      deduplicateViews: true, loadTimeoutMs: 10000, timeoutRetryDelayMs: 5000,
      shouldPoll: value => !!value?.activity?.busy, pollWhileBusy: false,
      async load(id, request) {
        const result = await rpc('getSession', { fullView: true }, id, request);
        const snapshot = await readNative(request);
        identify(id);
        // The original view controller revokes this read on last unsubscribe,
        // replacement or timeout. Its native follow adapter may finish despite
        // abort; do not let that retired result publish into the live Chat.
        request.signal.throwIfAborted();
        native.update(snapshot);
        return result;
      },
    });
    views.seed(sessionId, view.view);
    coordination = services.createTavernCoordinationEventModule({
      onView(id) { views.invalidate(id); },
      connect(id, handlers) {
        return services.createTavernCoordinationConnection({
          load: request => rpc('syncSession', { kind: 'candidate' }, id, request),
          subscribe: (message, error, connected) => tavernSessionSignals.subscribe(id, 'tavern-state', message, error, connected),
          view: result => services.coordinationView(result, id), handlers,
        });
      },
    });
    coordination.setView(sessionId, services.coordinationView(sync, sessionId));
    const liveTavernView = scope(views);
    liveTavernView.select = (id, paths) => {
      identify(id); const selected = views.select(id, paths);
      return { getSnapshot() { identify(id); return selected.getSnapshot(); },
        subscribe(fn) { identify(id); return retain(selected.subscribe(fn)); } };
    };
    return { context: { sessions: native.sessions, get: name => ['uiConversation', 'conversation'].includes(name) ? native.uiConversation : undefined },
      bindings: { rpc, liveTavernView, tavernCoordination: scope(coordination), bubbleStore, tavernSessionSignals },
      native, dispose, cardPath: view.view.card?.path,
      getSnapshot: () => ({ sessionId, disposed, subscriptions: subscriptions.size, conversation: native.getSnapshot() }) };
  } catch (error) {
    try { dispose(); } catch (cleanup) { throw new AggregateError([error, cleanup], 'DSHT_GAL_SESSION_STARTUP'); }
    throw error;
  }
}

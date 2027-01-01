/** Only the fixed original native transport/registry/gateway/signal services.
 * Each original fiber owns its effect lifetime. No complete client UI, Agent,
 * replacement remote namespace, fake signal, or automatic tool response. */
export async function createGalRemoteConnection({ window: host, sessionId, modules, transport, report }) {
  if (!host?.document || typeof sessionId !== 'string' || !sessionId || typeof report !== 'function')
    throw new TypeError('DSHT_GAL_REMOTE_INPUT');
  const ctx = new modules.cordis.Context(), fibers = [], subscriptions = new Set();
  let signals, disposed = false, disposal, lastError;
  async function dispose() {
    if (disposal) return disposal;
    disposed = true;
    disposal = (async () => {
      const errors = [];
      for (const stop of [...subscriptions]) try { stop(); } catch (error) { errors.push(error); }
      for (const fiber of [...fibers].reverse()) try { await fiber.dispose(); } catch (error) { errors.push(error); }
      if (errors.length) throw new AggregateError(errors, 'DSHT_GAL_REMOTE_DISPOSE');
    })();
    return disposal;
  }
  try {
    const actualTransport = transport ?? { streamBaseUrl: `${host.location.origin}/`, fetch: (input, options) => {
      const target = new URL(input.startsWith('/') ? input : `/${input}`, host.location.origin);
      if (target.origin !== host.location.origin) throw new Error('DSHT_VIEW_ORIGIN');
      return host.fetch(target, options);
    } };
    const add = async plugin => { const fiber = ctx.plugin(plugin); fibers.push(fiber); await fiber; };
    await add({ name: 'dsh-gal-original-connection', apply: context => modules.connection.installConnection(context,
      { location: host.location, interactions: 'answer', transport: actualTransport }) });
    await add({ name: 'dsh-gal-original-typert', ...modules.registry });
    await add({ name: 'dsh-gal-original-gateway', ...modules.gateway });
    await add({ name: 'dsh-gal-original-signals', ...modules.remote });
    signals = ctx.get('tavernSessionSignals');
    if (typeof signals?.subscribe !== 'function') throw new Error('DSHT_GAL_REMOTE_NOT_MOUNTED');
    return {
      signals: { subscribe(id, kind, listener, onError, onConnect) {
        if (disposed) throw new Error('DSHT_GAL_REMOTE_DISPOSED');
        if (id !== sessionId) throw new Error('DSHT_VIEW_IDENTITY');
        let released = false;
        const release = signals.subscribe(id, kind, listener, error => {
          lastError = error;
          // Reporting is an observer, not a replacement for the original
          // failure or a reason to abort delivery to the other subscriptions.
          try { report(error); } catch {}
          onError?.(error);
        }, () => { lastError = undefined; onConnect?.(); });
        const stop = () => { if (released) return; released = true; subscriptions.delete(stop); release(); };
        subscriptions.add(stop); return stop;
      } }, dispose,
      getSnapshot: () => ({ sessionId, disposed, subscriptions: subscriptions.size,
        connectionState: ctx.get('connection')?.state.getSnapshot(), error: lastError }),
    };
  } catch (error) {
    try { await dispose(); } catch (cleanup) { throw new AggregateError([error, cleanup], 'DSHT_GAL_REMOTE_STARTUP'); }
    throw error;
  }
}

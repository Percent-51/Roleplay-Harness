/** Mount only the native stage plugin and its work views, not Tavern's client
 * apply, tabs or library. The caller supplies the authenticated native session
 * context and owns the document's existing save/retire barrier. Not installed
 * by the current frozen surface/build entry. */
export function mountNativeGalHost({ window: host, root, runtime, plugin, React, ReactDOM, context, sessionId, report, choiceProps }) {
  if (!host || root?.ownerDocument !== host.document || !context?.sessions || typeof context.get !== 'function' ||
      typeof sessionId !== 'string' || !sessionId || typeof report !== 'function') throw new Error('DSHT_GAL_HOST_INPUT');
  const effects = [], services = new Map(), failures = [];
  let renderer, disposed = false;
  const notify = error => { failures.push(error); report(error); };
  // The fixed frontend uses React 18: createRoot's onUncaughtError is ignored.
  // Keep its actual Error and expose post-mount render failures in this document.
  class GalRenderBoundary extends React.Component {
    constructor(props) { super(props); this.state = { failed: false, error: null }; }
    static getDerivedStateFromError(error) { return { failed: true, error }; }
    componentDidCatch(error) { notify(error); }
    render() {
      return this.state.failed ? React.createElement('p', { role: 'alert', 'data-native-gal-error': '' },
        `舞台显示失败：${String(this.state.error?.message ?? this.state.error)}`) : this.props.children;
    }
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    const errors = [];
    for (const action of [() => { if (renderer) ReactDOM.flushSync(() => renderer.unmount()); },
      ...effects.splice(0).reverse()]) {
      try { action(); } catch (error) { errors.push(error); }
    }
    services.clear();
    if (errors.length) throw new AggregateError(errors, 'DSHT_GAL_HOST_DISPOSE');
  }
  const stage = {
    registrations: [({ createNavigation }) => runtime.bindStageNavigation(createNavigation, context),
      ({ createViews }) => runtime.bindStageViews(createViews),
      () => runtime.galStageShortcut(), () => runtime.galStageLifetime()],
    sessionInputs: () => runtime.stageSessionInputs(context), report: notify,
  };
  try {
    plugin.apply({
      get: name => name === 'tavernStageFrontend' ? stage : services.get(name),
      provide(name, value) { if (services.has(name)) throw new Error(`DSHT_GAL_DUPLICATE_SERVICE:${name}`); services.set(name, value); },
      effect(run) { const release = run(); if (release) effects.push(release); },
    });
    // The original optional plugin catches activation failures. Require actual
    // native registrations and session assembly, not merely a returned apply.
    if (failures.length) throw failures[0];
    if (!runtime.galStageAvailable.get() || !runtime.stageSessions.owner) throw new Error('DSHT_GAL_NATIVE_NOT_MOUNTED');
    renderer = ReactDOM.createRoot(root, { onRecoverableError: notify });
    ReactDOM.flushSync(() => renderer.render(React.createElement(GalRenderBoundary, null,
      React.createElement(runtime.GalStageToggle, { sessionId }),
      React.createElement(runtime.GalStageOpeningEntry, { sessionId }),
      React.createElement(runtime.GalStageHost, { sessionId, ...(choiceProps?{choiceProps}:{}) }))));
    if (failures.length) throw failures[0];
    return { dispose,
      enter(target) { if (disposed) throw new Error('DSHT_GAL_HOST_DISPOSED'); runtime.galEnter(sessionId, target); },
      leave() { if (!disposed) runtime.galLeave(); },
      getSnapshot() { return { disposed, available: !disposed && runtime.galStageAvailable.get(),
        active: disposed ? '' : runtime.galActive.get(), errors: [...failures] }; },
    };
  } catch (error) {
    try { dispose(); } catch (cleanup) { throw new AggregateError([error, cleanup], 'DSHT_GAL_HOST_STARTUP'); }
    throw error;
  }
}

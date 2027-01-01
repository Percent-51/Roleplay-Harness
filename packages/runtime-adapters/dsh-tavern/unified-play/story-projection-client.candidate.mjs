/** The original StoryTranscript assistant content/media is mounted by the
 * Session's one native runtime. Public row UI and native save stay caller-owned. */
export function mountStoryProjection({ window: host, root, sessionId, runtime, React, ReactDOM, report, nativeStageEntry = false }) {
  if (!host?.document || root?.ownerDocument !== host.document || !sessionId ||
      typeof runtime?.UnifiedStoryProjection !== 'function' || typeof ReactDOM?.createRoot !== 'function' ||
      typeof report !== 'function') throw new TypeError('DSHT_STORY_PUBLICATION_INPUT');
  if (nativeStageEntry && [runtime.GalStageToggle, runtime.GalStageOpeningEntry].some(component => typeof component !== 'function'))
    throw new TypeError('DSHT_STORY_NATIVE_STAGE_ENTRY');
  let disposed = false;
  class Boundary extends React.Component {
    constructor(props) { super(props); this.state = { error: null }; }
    static getDerivedStateFromError(error) { return { error }; }
    componentDidCatch(error) { report(error); }
    render() { return this.state.error ? React.createElement('p', { role: 'alert' }, this.state.error.message) : this.props.children; }
  }
  const renderer = ReactDOM.createRoot(root);
  return {
    update(props) {
      if (disposed) throw new Error('DSHT_STORY_PUBLICATION_RETIRED');
      if (props?.sessionId !== sessionId || props.row?.role !== 'assistant' || !props.row?.projection)
        throw new Error('DSHT_STORY_PUBLICATION_IDENTITY');
      // These are the SAME native owner's view components, mounted into its
      // authenticated message peer. A real click keeps the original synchronous
      // galEnter and browser gesture; the hidden execution remains the stage.
      ReactDOM.flushSync(() => renderer.render(React.createElement(Boundary, null,
        nativeStageEntry && props.latest === true ? React.createElement(React.Fragment, null,
          React.createElement(runtime.GalStageToggle, { sessionId }),
          React.createElement(runtime.GalStageOpeningEntry, { sessionId })) : null,
        React.createElement(runtime.UnifiedStoryProjection, props))));
    },
    dispose() { if (!disposed) { ReactDOM.flushSync(() => renderer.unmount()); disposed = true; } },
    getSnapshot: () => ({ sessionId, disposed }),
  };
}

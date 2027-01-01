const authorSurfaceIdentityKeys = ['runtimeId', 'workId', 'sessionId'];
const authorSurfaceSameIdentity = (a, b) => a && b && authorSurfaceIdentityKeys.every(key => a[key] === b[key]);
const authorSurfaceDocumentUrl = value => { const url = new URL(value); url.hash = ''; return url.href; };

/** 当前Root真实frame的本地寿命；不提供作者能力、通信、stage或Send。 */
export function createAuthorSurfaceLifetime({ controller, getFrame, getContext }) {
  let disposed = false, loaded = null, token = null, generation = 0, interactionEpoch = 0, anchor = null, ambiguous = false;
  const invalidate = () => { token = null; ++interactionEpoch; };
  const retireLoad = () => { invalidate(); loaded = null; };
  function mounted(context, frame) {
    const container = context?.host?.querySelector('#view-play');
    return Boolean(context?.frozenMounted && frame?.isConnected && container?.contains(frame));
  }
  function observeBoundary(frame, play) {
    let url;
    try { url = authorSurfaceDocumentUrl(play?.surface?.url); } catch { return; }
    if (anchor && frame && (frame !== anchor.frame || url !== anchor.documentUrl)) { anchor = null; ambiguous = false; }
    if (anchor && frame === anchor.frame && url === anchor.documentUrl && play && authorSurfaceIdentityKeys.every(key => typeof play[key] === 'string')
      && !authorSurfaceSameIdentity(play, anchor.identity)) { ambiguous = true; retireLoad(); }
    if (!anchor && frame && play && authorSurfaceIdentityKeys.every(key => typeof play[key] === 'string'))
      anchor = { frame, documentUrl: url, identity: Object.freeze(Object.fromEntries(authorSurfaceIdentityKeys.map(key => [key, play[key]]))) };
  }
  function currentLoad() {
    const context = getContext(), frame = getFrame(), play = controller.getSnapshot().play;
    observeBoundary(frame, play);
    if (ambiguous || !loaded || loaded.frame !== frame || !authorSurfaceSameIdentity(play, loaded.identity) || play.surface?.url !== loaded.surfaceUrl
      || frame?.contentWindow !== loaded.sourceWindow || !mounted(context, frame)) return null;
    try { if (authorSurfaceDocumentUrl(frame.getAttribute('src')) !== loaded.documentUrl) return null; } catch { return null; }
    return { context, frame, snapshot: controller.getSnapshot() };
  }
  function interactive(value) {
    if (!value) return false;
    const { context, frame, snapshot } = value;
    if (!context.visible || context.nav !== 'play' || context.takeover || context.presentationVisible || context.inspect
      || snapshot.manager || snapshot.active || snapshot.operation || snapshot.playOperation || snapshot.stale || snapshot.sendRecovery
      || snapshot.play?.readiness === 'mounting' || snapshot.play?.pendingAcceptance) return false;
    for (let node = frame; node; node = node.parentElement) {
      if (node.hidden || node.hasAttribute('inert') || node.getAttribute('aria-hidden') === 'true'
        || node.style?.display === 'none' || node.style?.visibility === 'hidden') return false;
    }
    return true;
  }
  const update = () => {
    if (disposed) return;
    const value = currentLoad();
    if (!value) { if (loaded) retireLoad(); return; }
    if (!interactive(value) && token) invalidate();
  };
  const unsubscribe = controller.subscribe(update);
  return Object.freeze({
    update,
    mutations(records) {
      if (disposed) return;
      const frame = getFrame();
      if (!frame) return;
      let relevant = false, retired = false;
      const blocks = (node, name, value) => {
        if (name === 'hidden' || name === 'inert') return value !== null;
        if (name === 'aria-hidden') return value === 'true';
        if (name !== 'style' || value === null) return false;
        const probe = node.ownerDocument.createElement('div');
        probe.style.cssText = value;
        return probe.style.display === 'none' || probe.style.visibility === 'hidden';
      };
      for (const record of records) {
        const node = record.target, name = record.attributeName;
        if (record.type !== 'attributes' || !(node === frame || node.contains(frame))
          || !['hidden', 'inert', 'aria-hidden', 'style', 'src'].includes(name)
          || (name === 'src' && node !== frame)) continue;
        relevant = true;
        // An intermediate blocked value is the next record's oldValue, even
        // when hidden then restored in one microtask before this callback.
        if (blocks(node, name, record.oldValue) || blocks(node, name, node.getAttribute(name))) retired = true;
      }
      if (retired) invalidate();
      if (relevant) update();
    },
    load(event, renderedPlay) {
      if (disposed) return false;
      // A late old-element event cannot revoke or grant the current frame.
      const frame = getFrame();
      if (event?.currentTarget !== frame) return false;
      const context = getContext(), play = controller.getSnapshot().play;
      if (!authorSurfaceSameIdentity(renderedPlay, play) || renderedPlay.surface?.url !== play.surface?.url) return false;
      observeBoundary(frame, play);
      if (ambiguous) return false;
      retireLoad(); ++generation;
      if (!play?.surface || !mounted(context, frame) || !frame?.contentWindow) return false;
      let url;
      try { url = authorSurfaceDocumentUrl(play.surface.url); if (authorSurfaceDocumentUrl(frame.getAttribute('src')) !== url) return false; }
      catch { return false; }
      loaded = { frame, sourceWindow: frame.contentWindow, surfaceUrl: play.surface.url, documentUrl: url,
        identity: Object.freeze(Object.fromEntries(authorSurfaceIdentityKeys.map(key => [key, play[key]]))), generation };
      anchor = { frame, documentUrl: url, identity: loaded.identity };
      return true;
    },
    capture() {
      if (disposed) return null;
      update();
      if (!interactive(currentLoad())) return null;
      if (!token) token = Object.freeze({ ...loaded.identity, frame: loaded.frame, sourceWindow: loaded.sourceWindow,
        documentUrl: loaded.documentUrl, generation: loaded.generation, interactionEpoch });
      return token;
    },
    current(value) {
      if (disposed || !value) return false;
      update();
      return value === token && interactive(currentLoad());
    },
    invalidate,
    error(event) { if (!disposed && event?.currentTarget === getFrame()) retireLoad(); },
    dispose() { if (disposed) return; disposed = true; retireLoad(); unsubscribe(); },
  });
}

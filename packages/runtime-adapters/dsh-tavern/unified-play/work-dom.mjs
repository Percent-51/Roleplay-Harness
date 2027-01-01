const peerKey = '__dshUnifiedWorkDomPeer';
const same = (a, b) => a && b && ['ticket', 'sessionId', 'surfaceId', 'surfaceVersion', 'documentId'].every(key => a[key] === b[key]);

/** Register only this attached work document. No host UI or chat clone. */
export function registerWorkDomPeer({ window: host, root, identity, runtime, available = () => true }) {
  if (host[peerKey]) throw new Error('DSHT_DOM_PEER_ATTACHED');
  const peer = { identity: { ...identity }, available, layers(sessionId, messageId) {
    if (sessionId !== identity.sessionId || host[peerKey] !== peer || !available()) return [];
    return runtime.tavernScriptLayers(root, sessionId, messageId);
  } };
  host[peerKey] = peer;
  return () => { if (host[peerKey] === peer) delete host[peerKey]; };
}

/** WindowProxy exposes indexed child windows across a cross-origin parent;
 * only same-origin work documents can expose the exact native-approved peer.
 * Accessing an unrelated origin is neither necessary nor permitted by SOP.
 */
function siblingWindows(host) {
  const result = [];
  const parent = host.parent;
  if (!parent || parent === host) return result;
  for (let index = 0; index < parent.frames.length; index++) result.push(parent.frames[index]);
  return result;
}

export function createExecutionWorkDom({ window: host, identity, windows = () => siblingWindows(host) }) {
  let manifest = [], disposed = false, readyToAnnounce = false;
  const connected = new Map(), pending = new Set();
  const previous = Object.getOwnPropertyDescriptor(host, '__dshTavernScriptLayers');
  const previousCleanup = Object.getOwnPropertyDescriptor(host, '__dshTavernScriptPeerWindows');
  function find(item, requireAvailable = true) {
    if (!item.documentId || requireAvailable && !item.ready) return null;
    for (const candidate of windows()) {
      try {
        if (candidate.location.origin !== host.location.origin) continue;
        const peer = candidate[peerKey];
        if (same(peer?.identity, { ...item, ticket: identity.ticket, sessionId: identity.sessionId }) && (!requireAvailable || peer.available())) return { peer, window: candidate };
      } catch (error) {
        if (error.name !== 'SecurityError') throw error;
        // The browser's origin boundary is authoritative. Do not probe further.
      }
    }
    return null;
  }
  function announce(messageId) {
    host.dispatchEvent(new host.CustomEvent('dsh-tavern-message-rendered', { detail: { sessionId: identity.sessionId, messageId } }));
  }
  function flush() {
    if (!readyToAnnounce || !isReady()) return;
    for (const id of pending) announce(id);
    pending.clear();
  }
  function isReady() { return !disposed && manifest.every(item => Boolean(find(item))); }
  function layers(sessionId, messageId) {
    if (disposed || sessionId !== identity.sessionId) return [];
    const result = [];
    for (const item of manifest) {
      const found = find(item);
      if (found) result.push(...found.peer.layers(sessionId, messageId));
    }
    return result;
  }
  function cleanupPeers(sessionId) {
    if (disposed || sessionId !== identity.sessionId) return [];
    const result = new Set();
    for (const item of manifest) {
      // A saved/frozen peer no longer accepts normal script DOM operations,
      // but its retiring realm's callbacks must still be removed. Identity,
      // version, origin and native manifest membership remain mandatory.
      const found = find(item, false);
      if (!found) continue;
      result.add(found.window);
      for (const frame of found.window.document.querySelectorAll('iframe.dsh-tavern-message-frame')) {
        if (frame.__dshTavernSessionId !== sessionId) continue;
        try { if (frame.contentDocument) result.add(frame.contentWindow); }
        catch (error) { if (error.name !== 'SecurityError') throw error; }
      }
    }
    return [...result];
  }
  Object.defineProperty(host, '__dshTavernScriptLayers', { configurable: true, value: layers });
  Object.defineProperty(host, '__dshTavernScriptPeerWindows', { configurable: true, value: cleanupPeers });
  return {
    refresh(next) {
      if (disposed) throw new Error('DSHT_DOM_PEER_DISPOSED');
      if (!Array.isArray(next)) throw new Error('DSHT_DOM_PEER_MANIFEST');
      manifest = next;
      const liveMessages = new Set(manifest.map(item => item.messageId));
      for (const id of pending) if (!liveMessages.has(id)) pending.delete(id);
      const keep = new Set();
      for (const item of manifest) {
        const found = find(item);
        if (!found) continue;
        const key = JSON.stringify([item.surfaceId, item.surfaceVersion, item.documentId, item.messageId]); keep.add(key);
        if (connected.has(key)) continue;
        const receive = event => {
          const detail = event.detail;
          if (detail?.sessionId !== identity.sessionId || !Number.isSafeInteger(detail.messageId) || !find(item)) return;
          pending.add(detail.messageId); flush();
        };
        found.window.addEventListener('dsh-tavern-message-rendered', receive);
        connected.set(key, () => found.window.removeEventListener('dsh-tavern-message-rendered', receive));
        if (Number.isSafeInteger(item.messageId)) pending.add(item.messageId);
      }
      for (const [key, release] of connected) if (!keep.has(key)) { release(); connected.delete(key); }
      flush(); return isReady();
    },
    isReady, layers,
    setRuntimeReady(value) { readyToAnnounce = value; flush(); },
    dispose() {
      disposed = true; for (const release of connected.values()) release(); connected.clear(); pending.clear();
      if (Object.getOwnPropertyDescriptor(host, '__dshTavernScriptLayers')?.value === layers) {
        if (previous) Object.defineProperty(host, '__dshTavernScriptLayers', previous); else delete host.__dshTavernScriptLayers;
      }
      if (Object.getOwnPropertyDescriptor(host, '__dshTavernScriptPeerWindows')?.value === cleanupPeers) {
        if (previousCleanup) Object.defineProperty(host, '__dshTavernScriptPeerWindows', previousCleanup); else delete host.__dshTavernScriptPeerWindows;
      }
    },
  };
}

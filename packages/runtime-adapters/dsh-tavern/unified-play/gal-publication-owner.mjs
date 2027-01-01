import { mountNativeGalPublication } from './gal-publication-client.mjs';

const peerKey = '__dshUnifiedWorkDomPeer';
const same = (a, b) => a && b && ['ticket', 'sessionId', 'surfaceId', 'surfaceVersion', 'documentId']
  .every(key => a[key] === b[key]);

/** One Gal factory's message publications. The caller supplies authenticated
 * peer roots and the original projection props; this module owns no Session,
 * second runtime, voice player, model or native endpoint. */
export function createGalPublicationOwner({ window: host, sessionId, ticket, runtime, modules, readPeers, report }) {
  if (!host?.document || !sessionId || !ticket || typeof readPeers !== 'function' || typeof report !== 'function')
    throw new TypeError('DSHT_GAL_PUBLICATION_OWNER_INPUT');
  let state = 'open'; const mounted = new Map();
  function verify(item) {
    const { window: peerWindow, root, identity, props, partIndex } = item;
    if (props?.sessionId !== sessionId || typeof props.text !== 'string' ||
      typeof props.voiceScope !== 'string' || !props.voiceScope) throw new Error('DSHT_GAL_PUBLICATION_IDENTITY');
    if (!identity || identity.ticket !== ticket || identity.sessionId !== sessionId ||
      !['surfaceId', 'surfaceVersion', 'documentId'].every(key => typeof identity[key] === 'string' && identity[key]) ||
      !Number.isSafeInteger(partIndex) || partIndex < 0 || props?.sessionId !== sessionId ||
      !peerWindow || peerWindow === host || peerWindow.location.origin !== host.location.origin ||
      root?.ownerDocument !== peerWindow.document || !root.isConnected ||
      !same(peerWindow[peerKey]?.identity, identity) || !peerWindow[peerKey].available())
      throw new Error('DSHT_GAL_PUBLICATION_PEER_IDENTITY');
    return JSON.stringify([identity.surfaceId, identity.surfaceVersion, identity.documentId, partIndex]);
  }
  function refresh() {
    if (state !== 'open') throw new Error('DSHT_GAL_PUBLICATION_OWNER_NOT_OPEN');
    const peers = readPeers(); if (!Array.isArray(peers)) throw new TypeError('DSHT_GAL_PUBLICATION_PEERS');
    const next = new Map(), roots = new Set();
    // Validate the complete candidate before touching any current message.
    for (const item of peers) {
      const key = verify(item); if (next.has(key)) throw new Error('DSHT_GAL_PUBLICATION_PEER_DUPLICATE');
      if (roots.has(item.root)) throw new Error('DSHT_GAL_PUBLICATION_ROOT_DUPLICATE');
      roots.add(item.root);
      next.set(key, item);
    }
    for (const [key, row] of mounted) if (!next.has(key) || next.get(key).root !== row.root) {
      row.mount.dispose(); mounted.delete(key);
    }
    for (const [key, item] of next) {
      let row = mounted.get(key);
      if (!row) {
        row = { root: item.root, mount: mountNativeGalPublication({ window: item.window, root: item.root,
          sessionId, runtime, React: modules.React, ReactDOM: modules.ReactDOM, report }) };
        mounted.set(key, row);
      }
      row.mount.update(item.props);
    }
    return { sessionId, publications: mounted.size };
  }
  return {
    refresh,
    async prepare(kind) {
      if (!['beforeSubmit', 'prepareClose', 'prepareRetire'].includes(kind)) throw new Error('DSHT_GAL_WORK_COMMAND');
      if (state === 'prepared') return { prepared: true };
      if (state !== 'open') throw new Error('DSHT_GAL_PUBLICATION_OWNER_NOT_OPEN');
      state = 'preparing'; const failures = [];
      for (const [key, row] of mounted) try { row.mount.dispose(); mounted.delete(key); }
      catch (error) { failures.push(error); }
      if (failures.length) {
        state = 'failed';
        throw failures.length === 1 ? failures[0] : new AggregateError(failures, 'DSHT_GAL_PUBLICATION_PREPARE');
      }
      // Original effect cleanups may enqueue asynchronous lease releases.
      // The enclosing Gal owner awaits resourceOwner + pack IO after this.
      state = 'prepared'; return { prepared: true };
    },
    resume() {
      if (state !== 'prepared') throw new Error('DSHT_GAL_PUBLICATION_OWNER_NOT_PREPARED');
      state = 'open'; return refresh();
    },
    retire() {
      if (state === 'retired') return { retired: true };
      if (state !== 'prepared' || mounted.size) throw new Error('DSHT_GAL_PUBLICATION_OWNER_NOT_PREPARED');
      state = 'retired'; return { retired: true };
    },
    getSnapshot: () => ({ sessionId, state, publications: mounted.size }),
  };
}

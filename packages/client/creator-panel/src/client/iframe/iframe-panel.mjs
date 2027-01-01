/**
 * r2 revision of the existing iframe attachment (frozen 0531 iframe-panel.mjs untouched).
 *
 * Changes vs the frozen attachment, exactly the GPT-1405 blocker-1 fixes:
 *  1. parses the r3-initial iframe contract revision, so a ready result with an explicit
 *     initial binding ({initial:true, storeVersion:0, turnId:null, requestId:null}) is legal;
 *  2. live() is binding-mode aware: the initial frame stays valid only while the same
 *     approved project/instance still has no committed turn; after a real commit the initial
 *     frame becomes stale and is disposed/released;
 *  3. the initial frame is strictly read-only: selfSend/confirm reject locally with
 *     ACTION_UNAVAILABLE (no write RPC), and a forged proposal-pending ack is refused instead of
 *     surfacing a writer UI;
 *  4. committed/clarification writes, handshake, guard and release semantics are otherwise the
 *     same frozen behavior.
 */
import { createBrowserIframeHostAdapter } from './browser-host-adapter.mjs';
import { createHostWriteGuard, guardDraftController } from './iframe-host-transport.mjs';
import { parseIframeResult, bindingKey } from '../../shared/iframe-contract.mjs';

function unwrap(value) {
  if (value?.ok !== true) throw new Error('Iframe host is unavailable');
  const result = parseIframeResult(value.value);
  if (result.status === 'unavailable') throw new Error(result.code);
  return result;
}
const readOnlyError = () => Object.assign(new Error('ACTION_UNAVAILABLE'), { name: 'IframePanelError', code: 'ACTION_UNAVAILABLE' });

// Attach to the existing controller. This object has no independent draft or store.
export function attachPanelIframe({ windowTarget, frame, prepared, controller, rpc, onPending, onError }) {
  const ready = parseIframeResult(prepared);
  const key = bindingKey(ready.binding);
  const initial = ready.binding.initial === true;
  const lifecycle = { instanceId: ready.binding.instanceId, generation: ready.binding.generation, disposed: false };
  const guard = createHostWriteGuard({ binding: ready.binding, lifecycle });
  const writer = initial ? null : guardDraftController({ controller, guard, binding: ready.binding });
  let disposed = false;
  let confirming = false;
  const live = () => {
    guard.assertLive();
    const state = controller.getState();
    if (!controller.isConnected() || state.selected?.projectId !== ready.binding.projectId) throw new Error('STALE_BINDING');
    if (initial) {
      // The initial frame is only for the zero-commit first screen of the approved instance.
      // Any committed turn of this instance means the initial binding must be released.
      const turn = state.turn;
      if (turn?.status === 'ok' && turn.projectId === ready.binding.projectId
        && turn.instanceId === ready.binding.instanceId) throw new Error('STALE_BINDING');
      return;
    }
    if (state.turn?.instanceId !== ready.binding.instanceId || state.turn?.turnId !== ready.binding.turnId) {
      throw new Error('STALE_BINDING');
    }
  };
  const consumer = {
    async selfSend(selectionId) {
      if (initial) throw readOnlyError();
      live();
      const value = unwrap(await rpc({ operation: 'selfSend', sessionId: ready.sessionId, selectionId }));
      live();
      if (value.status !== 'pending') throw new Error('ACTION_UNAVAILABLE');
      return value;
    },
    async confirm(input) {
      if (initial) throw readOnlyError();
      live();
      const value = unwrap(await rpc({ operation: 'confirm', sessionId: ready.sessionId, ...input }));
      live();
      if (value.status !== 'confirmed' || value.sessionId !== ready.sessionId || bindingKey(value.binding) !== key) throw new Error('STALE_BINDING');
      // No await between the local lease check and the unique controller write.
      writer.applyDraftSet(value.text);
      return Object.freeze({ status: 'draft-applied' });
    },
    dispose() {}
  };
  const adapter = createBrowserIframeHostAdapter({ windowTarget, frame, binding: ready.binding,
    lifecycle, originPolicy: { mode: 'opaque' }, consumer, writeGuard: guard,
    handshakeLease: { token: ready.token },
    onAck(ack) {
      if (ack.status === 'proposal-pending') {
        // No writer UI can be opened from an initial/read-only frame, even if the frame forges one.
        if (initial) { onError(readOnlyError()); return; }
        onPending({ proposalId: ack.proposalId, actionId: ack.actionId });
      } else if (ack.status === 'rejected') {
        const code = typeof ack.code === 'string' && ack.code !== '' ? ack.code : 'ACTION_UNAVAILABLE';
        onError(Object.assign(new Error(code), { name: 'IframePanelError', code }));
      }
    }, onError });
  const handshake = event => {
    if (disposed || event.source !== frame.contentWindow || event.origin !== 'null'
      || event.data?.contract !== 'creator-panel-iframe-ready@1' || event.data.token !== ready.token) return;
    try { live(); adapter.markFrameReady({ token: event.data.token }); }
    catch (error) { onError(Object.assign(new Error('FRAME_NOT_READY'), { name: 'IframePanelError', code: 'FRAME_NOT_READY', cause: error })); }
  };
  windowTarget.addEventListener('message', handshake);
  const unsubscribe = controller.subscribe(() => { try { live(); } catch { dispose(); } });
  function dispose() {
    if (disposed) return;
    disposed = true;
    lifecycle.disposed = true;
    guard.dispose();
    adapter.dispose();
    windowTarget.removeEventListener('message', handshake);
    unsubscribe();
    Promise.resolve(rpc({ operation: 'release', sessionId: ready.sessionId })).catch(() => onError(new Error('RELEASE_FAILED')));
  }
  return Object.freeze({
    confirm: async proposal => {
      if (initial) throw readOnlyError();
      if (confirming) {
        const error = Object.assign(new Error('IFRAME_HOST_CONFIRM_IN_FLIGHT'), { name: 'IframePanelError', code: 'IFRAME_HOST_CONFIRM_IN_FLIGHT' });
        onError(error);
        throw error;
      }
      confirming = true;
      try { live(); return await adapter.confirmFromHostUi(proposal); }
      finally { confirming = false; }
    }, dispose,
    inspect: () => adapter.inspect()
  });
}

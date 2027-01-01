import { createCumulativePanel } from '../host/cumulative-display/cumulative-panel.mjs';
import { appendMapIntentToDraft, isTrustedMapMessage } from '../host/cumulative-display/cumulative-final-browser.mjs';

/** Automatic caller for the formal app. Uses the existing controller, never creates one. */
export function attachCumulativeApp({ mainFrame, mapFrame, prepared, controller, rpc, onStatus = () => {},
  EventSourceClass = globalThis.EventSource, fetchImpl = globalThis.fetch,
  makeRequestId = () => globalThis.crypto.randomUUID(), handshakeTimeoutMs = 8000 } = {}) {
  const win = mainFrame.ownerDocument.defaultView;
  let lifecycle = null, retired = false, panel = null, mounted = false;
  let stream, timer, unsubscribe;
  const attachedBinding = controller.getDraftBinding();
  const report = value => onStatus(value);
  const controllerIsLive = () => {
    const live = controller.getDraftBinding();
    return live.active === true && live.projectId === prepared.main.binding.projectId
      && live.instanceId === prepared.main.binding.instanceId
      && live.lifecycleEpoch === attachedBinding.lifecycleEpoch;
  };
  const isLive = () => !retired && controllerIsLive() && lifecycle?.open === true
    && lifecycle.generation === prepared.main.binding.hostLifecycleGeneration;
  const binding = { ...prepared.main.binding, displaySessionId: prepared.map.sessionId,
    displayGeneration: prepared.map.generation, displayNonce: prepared.map.iframeHost.nonce,
    hostLifecycleGuard: () => lifecycle };
  // Each accepted helper checks this live authority at the actual write point, including edits.
  const guardedController = { ...controller,
    isConnected: () => isLive() && (typeof controller.isConnected !== 'function' || controller.isConnected()),
    getDraftBinding: () => {
    const live = controller.getDraftBinding();
    return isLive() ? live : { ...live, active: false };
  } };
  function retire(code) {
    if (retired) return;
    retired = true;
    lifecycle = { open: false, generation: lifecycle?.generation ?? null };
    clearTimeout(timer);
    unsubscribe?.();
    stream?.close();
    panel?.dispose();
    win.removeEventListener('message', onMapMessage);
    mainFrame.srcdoc = ''; mapFrame.srcdoc = '';
    if (code) report({ kind: 'error', code });
  }
  async function onMapMessage(event) {
    if (!isLive() || !isTrustedMapMessage(event, mapFrame) || event.data?.contract !== 'c01-map-frame-intent@1') return;
    const result = await rpc({ operation: 'mapMessage', sessionId: prepared.sessionId, message: event.data }).catch(() => null);
    if (!isLive()) return;
    if (result?.ok !== true || result.value?.status !== 'intent' || result.value.value === null) return;
    const appended = appendMapIntentToDraft({ intent: result.value.value, controller: guardedController, binding });
    if (appended.rejected) report({ kind: 'error', code: appended.code });
    else if (appended.appended) report({ kind: 'notice', text: '已将前往地点加入草稿；发送后才推进回合。' });
  }
  function mount() {
    if (mounted || !isLive()) return;
    mounted = true;
    panel = createCumulativePanel({ iframe: mainFrame, prepared: prepared.main, controller: guardedController,
      makeRequestId, onStatus: report,
      rpc: async input => {
        if (!isLive()) return { ok: false, error: { code: 'STALE_BINDING' } };
        const response = await rpc({ operation: 'confirm', sessionId: prepared.sessionId, actionId: input.actionId });
        if (!isLive() || response?.value?.status !== 'confirmed') return { ok: false, error: { code: 'STALE_BINDING' } };
        return { ok: response.ok, value: response.value.value };
      } });
    mapFrame.srcdoc = prepared.map.iframeHost.document;
    report({ kind: 'ready' });
  }
  win.addEventListener('message', onMapMessage);
  timer = setTimeout(() => retire('HOST_LIFECYCLE_HANDSHAKE_TIMEOUT'), handshakeTimeoutMs);
  // Controller changes are synchronous; do not wait for SSE delivery or React effect cleanup.
  unsubscribe = controller.subscribe(() => {
    if (!controllerIsLive()) retire('HOST_SESSION_REVOKED');
  });
  try {
    stream = new EventSourceClass(prepared.hostLifecycleBridge.url);
    stream.onmessage = event => {
      if (retired) return;
      try {
        const next = JSON.parse(event.data);
        if (next?.contract !== 'c01-cumulative-host-lifecycle-guard@1'
          || typeof next.open !== 'boolean' || !Number.isSafeInteger(next.generation)) {
          retire('HOST_LIFECYCLE_INVALID'); return;
        }
        lifecycle = next;
        void fetchImpl(prepared.hostLifecycleBridge.url + '/ack?open=' + next.open + '&generation=' + next.generation,
          { method: 'GET', cache: 'no-store', mode: 'cors', credentials: 'omit' }).catch(() => {});
        if (!isLive()) { retire('HOST_SESSION_REVOKED'); return; }
        clearTimeout(timer);
        mount();
      } catch { retire('HOST_LIFECYCLE_INVALID'); }
    };
    stream.onerror = () => retire('HOST_LIFECYCLE_STREAM_CLOSED');
  } catch { retire('HOST_LIFECYCLE_UNAVAILABLE'); }
  return Object.freeze({ dispose: () => retire(null), inspect: () => ({ retired, mounted, lifecycle, panel: panel?.inspect() ?? null }) });
}

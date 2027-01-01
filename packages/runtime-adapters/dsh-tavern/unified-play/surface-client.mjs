import { createWorkScriptHost } from './script-host.mjs';
import { mountOpeningSetup } from './opening-setup-client.mjs';
import { mountNativeMarkdown } from './markdown-client.mjs';
import { registerWorkDomPeer } from './work-dom.mjs';

const openingMethods = new Set(['callOpeningRuntime', 'saveOpeningSelection', 'replaceOpeningWorldbook', 'getOpeningPreparation']);
const storageMethods = new Set(['getFrameStorage', 'updateFrameStorage']);
const sessionPatchMethods = new Set(['getSessionPatchStatus', 'getSessionPatchClient', 'confirmSessionPatch']);

const nativeMethods = new Set(['getFrameStorage', 'updateFrameStorage', 'getSession', 'captureDisplayRuntime',
  'generateTavernHelper', 'generateTavernHelperRaw', 'stopTavernHelperGeneration', 'stopAllTavernHelperGeneration',
  'createTavernHelperMessages', 'updateTavernHelperPrompts', 'updateTavernHelperVariables', 'updateTavernHelperMessages',
  'getTavernHelperWorldbook', 'replaceTavernHelperWorldbook', 'patchTavernHelperWorldbook', 'switchSessionOpening',
  'getDialogueBubbles', 'getCardFaceBlobs', 'appendPlayerInput', 'executeFullTemplateCommand',
  'getTavernHelperContext', 'saveTavernExtensionSettings', 'loadTavernWorldInfo', 'saveTavernWorldInfo', 'saveTavernChatData',
  'claimTavernScriptWork', 'startTavernScriptWork', 'getTavernScriptWorkState', 'completeTavernHelperEvent',
  'heartbeatTavernScriptRuntime', 'releaseTavernHelperRuntime', 'recordTavernCompatibilityCalls', 'recordMvuRuntimeDiagnostic']);

export function createWorkSurfaceCall({ sessionId, request = fetch, sessionPatch }) {
  let boundSessionId = sessionId;
  let openingId = null;
  let validateNative;
  const page = sessionPatch && (() => {
    const host = sessionPatch.window, key = Symbol.for('dsh-tavern.session-patch-page');
    if (!host[key]) host[key] = Array.from(host.crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
    return host[key];
  })();
  return async function call(method, input) {
    if (method === 'sessionPatchRpc' && (!page || !boundSessionId || !sessionPatchMethods.has(input.method))) throw new Error('DSHT_SESSION_PATCH_RPC');
    if (method === 'openingRpc' && (!openingId || !openingMethods.has(input.method) || input.args?.id !== openingId || input.sessionId)) {
      throw new Error('DSHT_OPENING_RPC_UNSUPPORTED');
    }
    if (method === 'workRpc' && ((openingId && !storageMethods.has(input.method)) || !boundSessionId || !nativeMethods.has(input.method) || input.sessionId && input.sessionId !== boundSessionId ||
      input.args?.sessionId && input.args.sessionId !== boundSessionId)) throw Object.assign(new Error(`DSHT_WORK_RPC_UNSUPPORTED:${input.method}:${
        !boundSessionId ? 'unbound' : !nativeMethods.has(input.method) ? 'method' : openingId && !storageMethods.has(input.method) ? 'opening' : 'session'}`), { code: 'DSHT_WORK_RPC_UNSUPPORTED' });
    const isRpc = method === 'workRpc' || method === 'openingRpc' || method === 'sessionPatchRpc';
    const path = isRpc ? `/api/dsh-tavern/${input.method}` : '/api/roleplay-harness-play';
    const body = isRpc ? { ...input.args, ...(method !== 'openingRpc' ? { sessionId: boundSessionId } : {}), ...(page ? { _sessionPatchPage: page } : {}) } : { method, input };
    const response = await request(path, { method: 'POST', credentials: 'same-origin',
      ...(input?.signal ? { signal: input.signal } : {}), ...(input?.keepalive ? { keepalive: true } : {}),
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const result = await response.json();
    if (!response.ok || result.ok !== true) throw Object.assign(new Error(typeof result.error === 'string' ? result.error :
      result.error?.message || result.message || `HTTP ${response.status}`),
      { code: result.errorCode || result.code || result.error?.code || 'DSHT_NATIVE_HTTP', retryable: result.error?.retryable === true });
    if (method === 'render:attach') {
      if (!result.value?.sessionId || boundSessionId && boundSessionId !== result.value.sessionId) throw new Error('DSHT_VIEW_IDENTITY');
      boundSessionId = result.value.sessionId;
      openingId = result.value.value?.kind === 'opening' ? result.value.value.content.opening?.preparationId : null;
      if (sessionPatch && !openingId) validateNative = await sessionPatch.install({
        rpc: (method, args = {}) => call('sessionPatchRpc', { method, args }),
        readNative: () => call('render:readNative', input),
      });
    }
    if (method === 'render:readNative' && validateNative) validateNative(result.value);
    return isRpc ? result : result.value;
  };
}

/** A work-only document. No library, input box, host navigation or client apply. */
export async function mountWorkSurface({ window: host, root, runtime, createMarkdownRoot, call, identity, pollMs = 200 }) {
  const rows = new Map(), inFlight = new Set(), failures = new Map();
  let value, stopped = false, timer, prepared = false, handling = false, releasePreparation, setupForm, releaseDomPeer;
  let openingRequestId;
  const status = host.document.createElement('p');
  status.setAttribute('role', 'alert'); status.hidden = true; root.before(status);
  function show(error) { status.hidden = false; status.textContent = `${error.code || 'DSHT_RENDER'}: ${error.message}`; }
  const bridge = (method, input = {}) => call(`render:${method}`, { ...identity, ...input });
  async function track(task, key) {
    inFlight.add(task);
    try { const result = await task; failures.delete(key); return result; }
    catch (error) { failures.set(key, error); show(error); throw error; }
    finally { inFlight.delete(task); }
  }
  async function rpc(method, args = {}, sessionId) {
    const key = JSON.stringify([method, args, sessionId]);
    if (prepared) {
      const error = Object.assign(new Error('作品正在保存关闭，请保留界面'), { code: 'DSHT_CLOSING' });
      failures.set(key, error); show(error); throw error;
    }
    if (value?.kind === 'opening' && sessionId) throw new Error('DSHT_OPENING_RPC_UNSUPPORTED');
    const task = call(value?.kind === 'opening' && !storageMethods.has(method) ? 'openingRpc' : 'workRpc', { ...identity, method, args, sessionId });
    inFlight.add(task);
    try { const result = await task; failures.delete(key); return result; }
    catch (error) { failures.set(key, error); show(error); throw error; }
    finally { inFlight.delete(task); }
  }
  runtime.configureFrameRuntime({ rpc });
  let scripts;
  let releaseStorage;
  function resize() {
    host.parent.postMessage({ type: 'runtime-surface-resize', height: Math.ceil((setupForm?.panel ?? root).getBoundingClientRect().height) }, '*');
  }
  const workObserver = new host.MutationObserver(resize);
  workObserver.observe(root, { childList: true, subtree: true, characterData: true, attributes: true });
  function draw(row, snapshot) {
    const documents = [snapshot.visibleDocument, snapshot.pendingDocument].filter(Boolean);
    const tokens = new Set(documents.map(document => document.token));
    for (const [token, entry] of row.frames) if (!tokens.has(token)) {
      entry.document.ref(null); entry.node.remove(); row.frames.delete(token); row.ready.delete(token);
    }
    for (const document of documents) {
      let entry = row.frames.get(document.token);
      if (!entry) {
        const node = host.document.createElement('iframe');
        node.className = 'dsh-tavern-message-frame';
        node.title = '人物卡消息界面'; node.referrerPolicy = 'no-referrer';
        if (!document.trustedCardMode) node.setAttribute('sandbox', 'allow-scripts');
        node.style.cssText = 'display:block;width:100%;border:0';
        node.srcdoc = document.html; row.box.append(node); document.ref(node);
        entry = { node, document }; row.frames.set(document.token, entry);
      }
      const pending = document === snapshot.pendingDocument;
      Object.assign(entry.node.style, { height: `${snapshot.height}px`, position: pending ? 'absolute' : 'relative',
        opacity: pending ? '0' : '1', pointerEvents: pending ? 'none' : 'auto', top: '0', left: '0' });
      entry.node.setAttribute('aria-hidden', String(pending));
    }
    resize();
  }
  function isReady() {
    return [...rows.values()].every(row => !row.lifecycle || !row.lifecycle.snapshot().pendingDocument &&
      row.ready.has(row.lifecycle.snapshot().visibleDocument.token));
  }
  async function ready() { if (value && isReady()) await bridge('ready', { value }); }
  function receive(event) {
    if (event.data?.type !== 'dsh-tavern-frame-ready') return;
    for (const row of rows.values()) for (const [token, entry] of row.frames ?? []) {
      if (token === event.data.token && entry.node.contentWindow === event.source) {
        row.ready.add(token);
        // The official listener also receives this event and promotes its pending
        // document; acknowledge only after that synchronous lifecycle transition.
        queueMicrotask(() => { ready().catch(show); resize(); });
      }
    }
  }
  host.addEventListener('message', receive);
  function destroy(row) {
    row.releaseLayer?.(); row.layerColors?.dispose(); row.markdown?.dispose(); row.stop?.(); for (const entry of row.frames.values()) entry.document.ref(null); row.box.remove();
  }
  async function update(next) {
    if (JSON.stringify(value) === JSON.stringify(next)) return;
    const parts = next.content.projection.parts;
    if (!Array.isArray(parts)) throw new Error('DSHT_PROJECTION_PARTS_MISSING');
    for (const part of parts) if (!['markdown', 'html'].includes(part?.kind)) throw new Error(`DSHT_PROJECTION_PART_UNSUPPORTED:${part?.kind}`);
    if (parts.some(part => part.kind === 'markdown') && typeof createMarkdownRoot !== 'function') throw new Error('DSHT_MARKDOWN_RUNTIME_REQUIRED');
    const retiring = [...rows].filter(([index, row]) => !parts[index] || row.kind !== parts[index].kind);
    if (retiring.length) {
      root.inert = true;
      try {
        for (const [, row] of retiring) await row.lifecycle?.flushRuntime();
        await runtime.flushFrameStorage(); await drain();
        for (const [index, row] of retiring) { destroy(row); rows.delete(index); }
      } finally { root.inert = prepared; }
    }
    for (const [index, part] of parts.entries()) {
      let row = rows.get(index);
      if (!row) {
        const box = host.document.createElement('div'); box.style.position = 'relative'; root.append(box);
        row = { box, kind: part.kind, frames: new Map(), ready: new Set() }; rows.set(index, row);
      }
      if (root.children[index] !== row.box) root.insertBefore(row.box, root.children[index] ?? null);
      if (part.kind === 'markdown') {
        if (!row.native) { row.native = host.document.createElement('div'); row.box.append(row.native); }
        const layer = next.content.scriptLayer;
        const layerKey = layer ? JSON.stringify([layer.sessionId, layer.messageId, part.text]) : null;
        if (row.layerKey !== layerKey) {
          row.releaseLayer?.(); row.layerColors?.dispose(); row.layer?.remove();
          row.releaseLayer = row.layerColors = row.layer = null; row.layerKey = null;
        }
        row.markdown ??= mountNativeMarkdown({ window: host, root: row.native, runtime, createMarkdownRoot, resize });
        row.markdown.update({ text: part.text || '', streaming: next.content.streaming === true,
          fileMentions: next.content.mentions, ...(part.markdownProps ?? {}) });
        if (layer && !row.layer) {
          row.box.classList.add('dsh-tavern-script-part');
          row.layer = host.document.createElement('div'); row.layer.className = 'mes_text dsh-tavern-script-layer';
          for (const [name, val] of Object.entries({ 'data-dsh-script-layer': '', 'data-session': layer.sessionId, 'data-mesid': String(layer.messageId) })) row.layer.setAttribute(name, val);
          row.box.append(row.layer);
          row.releaseLayer = runtime.mountTavernScriptLayer({ native: row.native, layer: row.layer, sessionId: layer.sessionId, messageId: layer.messageId });
          row.layerColors = runtime.installTavernTextColors(row.layer, {}, runtime.findTavernQuoteRanges);
          row.layerKey = layerKey;
        }
      } else if (part.kind === 'html') {
        const props = { ...next.content, projection: undefined, content: part.content ?? part.html ?? '', partIndex: index, ...part.runtimeProps, eager: true,
          ...(next.kind === 'opening' ? {
            onSelectOpening: id => { track(bridge('openingSelection', { openingId: id }), 'opening-selection').catch(() => {}); },
            onSubmitOpening: (text, options) => {
              openingRequestId ??= host.crypto.randomUUID();
              return track(bridge('queueOpening', { requestId: openingRequestId, text, userName: options?.playerName }), 'opening-command');
            },
          } : {}) };
        if (!row.lifecycle) {
          row.lifecycle = runtime.createTavernMessageFrameLifecycle(props, { window: host, rpc,
            invalidate: () => {}, executeSlash: (line, id) => scripts.execute(line, id) });
          row.stop = row.lifecycle.start(snapshot => draw(row, snapshot));
          draw(row, row.lifecycle.snapshot());
        } else row.lifecycle.update(props);
      } else throw new Error(`DSHT_PROJECTION_PART_UNSUPPORTED:${part.kind}`);
    }
    value = next;
    root.inert = prepared || value.content.openingAbandoned === true;
    if (setupForm) setupForm.panel.inert = root.inert;
    ready().catch(show); resize();
  }
  async function drain() {
    while (inFlight.size) await Promise.allSettled([...inFlight]);
    if (failures.size) throw failures.values().next().value;
  }
  async function command(command) {
    root.inert = true;
    if (setupForm) setupForm.panel.inert = true;
    try {
      if (command.kind === 'resume' || command.kind === 'resumeRetire') { prepared = false; return; }
      if (command.kind === 'retire') {
        if (!prepared) throw new Error('DSHT_RETIRE_NOT_SAVED');
        return;
      }
      if (command.kind !== 'detach') {
        prepared = false;
        if (command.kind === 'beforeSubmit' && value.content.turn === command.latestTurn) {
          await runtime.flushTavernSessionFramesBeforeGenerate(value.content.sessionId);
        }
        for (const row of rows.values()) await row.lifecycle?.flushRuntime();
        await runtime.flushFrameStorage();
        await drain();
        prepared = command.kind === 'prepareClose' || command.kind === 'prepareRetire';
      } else {
        await runtime.flushFrameStorage();
        await drain();
      }
    } finally { root.inert = prepared || value.content.openingAbandoned === true; if (setupForm) setupForm.panel.inert = root.inert; }
  }
  async function poll() {
    if (stopped || handling) return;
    try {
      const next = await bridge('poll');
      await scripts.refresh();
      if (!next.command) await update(next.value);
      if (!prepared) await ready();
      if (next.command) {
        handling = true;
        try {
          await command(next.command);
          await bridge('acknowledge', { commandId: next.command.id });
          if (next.command.kind === 'detach' || next.command.kind === 'retire') {
            // All fallible save work preceded the ACK. Only after the native
            // bridge accepted it do we dispose the retained DOM.
            stopped = true;
            for (const row of rows.values()) destroy(row);
            releaseDomPeer?.();
            workObserver.disconnect();
            releasePreparation?.(); setupForm?.dispose();
            await releaseStorage?.(); root.replaceChildren(); host.removeEventListener('message', receive); scripts.stop();
          }
        }
        catch (error) {
          prepared = false; root.inert = false; if (setupForm) setupForm.panel.inert = false; show(error);
          await bridge('acknowledge', { commandId: next.command.id, error: { code: error.code || 'DSHT_RENDER_SAVE', message: error.message } });
        } finally { handling = false; }
      }
    } catch (error) {
      show(error);
      try { await bridge('fail', { error: { code: error.code || 'DSHT_RENDER', message: error.message } }); } catch (_) {}
    }
    finally { if (!stopped) timer = host.setTimeout(poll, pollMs); }
  }
  const attached = await bridge('attach');
  identity = { ...identity, sessionId: attached.sessionId, surfaceVersion: attached.surfaceVersion ?? identity.surfaceVersion };
  releaseStorage = runtime.installFrameStorageBridge(host);
  releaseDomPeer = registerWorkDomPeer({ window: host, root, identity, runtime, available: () => !stopped && !prepared && !handling });
  // Set kind before the original lifecycle initializes its private draft RPCs.
  const first = attached.value;
  scripts = first.kind === 'opening' ? { refresh: async () => {}, stop() {}, execute() { throw new Error('DSHT_OPENING_RPC_UNSUPPORTED'); } }
    : createWorkScriptHost({ window: host, runtime, rpc, bridge, sessionId: attached.sessionId, track, report: show });
  // rpc() may be invoked synchronously while mounting the original lifecycle.
  const mountingOpening = first.kind === 'opening';
  if (mountingOpening) value = { kind: 'opening' };
  await scripts.refresh();
  await update(first);
  if (mountingOpening && first.content.opening.preparationId) {
    releasePreparation = runtime.retainOpeningPreparation(first.content.opening.preparationId, { window: host,
      call: (method, args) => call('openingRpc', { ...identity, method, args }), onError: show });
  }
  if (first.content.opening?.setup) setupForm = mountOpeningSetup({ window: host, root, runtime,
    setup: first.content.opening.setup, card: first.content.opening.card, start: values => runtime.startOpeningSetup(root, values, host), resize });
  timer = host.setTimeout(poll, pollMs);
  return { poll, snapshot: () => ({ value, rows, prepared }),
    // Test/host teardown only, not a successful native playClose receipt.
    dispose() { stopped = true; host.clearTimeout(timer); host.removeEventListener('message', receive);
      workObserver.disconnect();
      scripts.stop(); releasePreparation?.(); setupForm?.dispose(); for (const row of rows.values()) { row.markdown?.dispose(); row.stop?.(); for (const entry of row.frames.values()) entry.document.ref(null); }
      releaseDomPeer?.(); for (const row of rows.values()) { row.releaseLayer?.(); row.layerColors?.dispose(); }
      return releaseStorage?.(); } };
}

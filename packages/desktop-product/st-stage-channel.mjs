import { randomUUID } from 'node:crypto';
import { derivedAsset } from './st-panel-declarations.mjs';
import { panelAsset } from './st-panel-resource-host.mjs';
import { stageStorage, stageStoragePath } from './st-stage-storage.mjs';
import { frameDatabase, openWebSession } from './st-stage-web-session.mjs';
import { localApplicationImages } from './st-application-image.mjs';

// A fixed, author-free relay. The per-frame ticket never enters the opaque guest.
function relay(parentOrigin) {
  window.addEventListener('message', event => {
    if (event.origin !== parentOrigin || event.source !== parent || event.ports.length !== 2) return;
    const [control, guest] = event.ports;
    const ticket = event.data;
    let alive = true, running = 0;
    const controller = new AbortController();
    async function post(body, closing = false) {
      const timeout = AbortSignal.timeout(15000);
      const response = await fetch('/stage-channel', { credentials: 'omit', redirect: 'error', method: 'POST',
        headers: { 'content-type': 'application/json', 'x-stage-ticket': ticket }, body,
        signal: closing ? timeout : AbortSignal.any([timeout, controller.signal]) });
      if (response.status === 403) return { error: 'ST_STAGE_APP_STALE' };
      return response.json();
    }
    function close() {
      if (!alive) return;
      alive = false;
      controller.abort();
      guest.close(); control.close();
      post('{"op":"close"}', true).catch(() => {});
    }
    control.onmessage = close;
    guest.addEventListener('close', close);
    guest.onmessage = async ({ data }) => {
      if (!alive) return;
      if (typeof data?.diagnostic === 'string' && data.diagnostic.length <= 48) { control.postMessage(data.diagnostic); return; }
      if (!Number.isSafeInteger(data?.id)) return;
      const { id, request } = data;
      if (running >= 4) { guest.postMessage({ id, error: 'QuotaExceededError' }); return; }
      running++;
      try {
        if (!['commit', 'read', 'asset', 'plan'].includes(request?.op)) throw Error();
        const body = JSON.stringify(request);
        const reply = body.length > 17 * 1024 * 1024 ? { error: 'QuotaExceededError' } : await post(body);
        if (alive) guest.postMessage({ id, ...reply });
      } catch { guest.postMessage({ id, error: 'InvalidStateError' }); }
      finally { running--; }
    };
  });
}

const faults = new Set(['DataError', 'ConstraintError', 'AbortError', 'DataCloneError', 'QuotaExceededError', 'InvalidStateError']);
const limit = 17 * 1024 * 1024;
export function stageChannels(parentOrigin, origin) {
  const live = new Map();
  function retire(ticket) {
    const lease = live.get(ticket);
    live.delete(ticket);
    lease?.applicationLifetime?.abort();
  }
  // The public frame id only locates a lease. The issuing archive, current
  // display, live grant and original source remain authoritative.
  function applicationAccess(frameId, bindingId, source) {
    for (const lease of live.values()) {
      if (!lease.applicationLifetime || lease.frameId !== frameId || lease.applicationBinding !== bindingId) continue;
      if (!lease.current()) return;
      const { messageId, panelIndex, sourceEntryId, appId } = lease.applicationSource;
      if (source.messageId !== messageId || source.panelIndex !== panelIndex ||
          source.sourceEntryId !== sourceEntryId || source.appId !== appId) return;
      return { applicationSignal: lease.applicationLifetime.signal, imageReady: lease.imageMode === 'create' };
    }
  }
  async function serve(request, response) {
    const { headers, method, url } = request;
    if (url === '/stage-relay' && method === 'GET' && headers['sec-fetch-dest'] === 'iframe') {
      const nonce = randomUUID();
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8',
        'content-security-policy': "default-src 'none'; script-src 'nonce-" + nonce + "'; connect-src 'self'; base-uri 'none'; frame-ancestors " + parentOrigin });
      return response.end('<!doctype html><script nonce="' + nonce + '">(' + relay + ')(' + JSON.stringify(parentOrigin) + ')</script>');
    }
    const ticket = headers['x-stage-ticket'], lease = live.get(ticket);
    if (!lease || method !== 'POST' || url !== '/stage-channel' || headers.origin !== origin ||
        headers['content-type'] !== 'application/json') return response.writeHead(403).end();
    const reply = result => response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(result));
    const check = () => {
      if (response.destroyed || live.get(ticket) !== lease || !lease.current()) throw new DOMException('', 'InvalidStateError');
    };
    try {
      let size = 0;
      const chunks = [];
      for await (const chunk of request) {
        if ((size += chunk.length) > limit) return reply({ error: 'QuotaExceededError' });
        chunks.push(chunk);
      }
      const input = JSON.parse(Buffer.concat(chunks).toString());
      if (input.op === 'close') { retire(ticket); return reply({}); }
      const { plan, resource, dataRoot, scope } = lease;
      if (lease.frame && input.web !== true || input.name === frameDatabase)
        return reply({ error: 'InvalidStateError' });
      if (input.web === true) {
        if (!lease.web) return reply({ error: 'InvalidStateError' });
        if (lease.applicationBinding && input.op === 'commit' && Array.isArray(input.edits)) {
          for (const pair of input.edits) if (Array.isArray(pair) && pair.length === 2)
            pair[1] = localApplicationImages(pair[1]);
        }
        const path = await stageStoragePath(dataRoot);
        if (!await lease.valid()) throw new DOMException('', 'InvalidStateError');
        return reply({ value: lease.web(path, input, check) });
      }
      if (input.op === 'plan') {
        if (!await lease.valid()) throw new DOMException('', 'InvalidStateError');
        check();
        return reply({ value: plan });
      }
      if (input.op === 'asset') {
        let entry = Number.isInteger(input.index) && plan?.entries[input.index];
        if (plan && !Object.hasOwn(input, 'index')) {
          const sources = [...plan.entries, ...plan.sources, ...plan.bases.map(url => ({ url, kind: 'base' }))];
          if (derivedAsset(sources, input.url, input.kind)) entry = { url: input.url, kind: input.kind };
        }
        if (!entry) return reply({ error: 'ST_STAGE_MODULE_DENIED' });
        const key = entry.kind + ':' + entry.url;
        if (lease.used.size >= 96 || lease.used.has(key)) return reply({ error: 'ST_STAGE_MODULE_LIMIT' });
        lease.used.add(key);
        const guard = async () => {
          if (!await lease.valid()) throw new DOMException('', 'InvalidStateError');
          check(); resource(entry);
        };
        try {
          await guard();
          const { size, value } = await panelAsset(entry, AbortSignal.timeout(8000), guard, {
            enabled: () => true, // Only compatible application frames hold a live channel.
            resourceVersion: (_, kind, url) => resource({ kind, url }),
          });
          lease.bytes += size;
          if (lease.bytes > 24 * 1024 * 1024) return reply({ error: 'ST_STAGE_MODULE_LIMIT' });
          await guard();
          return reply({ value: { contentType: value.contentType, body: value.bodyBase64 } });
        } catch (error) {
          if (error.name === 'InvalidStateError' || error.code === 'PLAY_ARCHIVE_RETIRED') {
            retire(ticket);
            return response.writeHead(403).end();
          }
          return reply({ error: error.code === 'CUSTOM_UI_CAPABILITY_DENIED' ? 'ST_STAGE_MODULE_DENIED' : 'ST_STAGE_MODULE_UNAVAILABLE' });
        }
      }
      const path = await stageStoragePath(dataRoot);
      if (!await lease.valid()) throw new DOMException('', 'InvalidStateError');
      return reply({ value: stageStorage(path, scope, input, check) });
    } catch (error) { return reply({ error: faults.has(error.name) ? error.name : 'InvalidStateError' }); }
  }
  return { serve, applicationAccess, clear() { for (const ticket of live.keys()) retire(ticket); }, activate(ticket, lease) {
    if (live.size >= 128) return false;
    const web = lease.webStorage && openWebSession(lease.scope, lease.frame, lease.storageAppId);
    const applicationLifetime = lease.applicationBinding ? new AbortController() : undefined;
    live.set(ticket, { ...lease, web, applicationLifetime, used: new Set(), bytes: 0 });
    return true;
  } };
}

// Serialized into the carrier before document.write. No browser network fallback.
export async function installStageChannel(port, script, installIdb, types, installAssets, installWebStorage, installFrame, frameStorage, application) {
  const pending = new Map(), assets = new Map(), diagnostics = new Set();
  let seq = 0;
  port.onmessage = ({ data: { id, value, error } }) => {
    const job = pending.get(id);
    if (!job) return;
    pending.delete(id);
    clearTimeout(job.timeout);
    if (error) job.reject(new DOMException(error, error));
    else job.resolve(value);
  };
  function send(request) {
    return new Promise((resolve, reject) => {
      const id = ++seq;
      const timeout = setTimeout(() => {
        pending.delete(id);
        reject(new DOMException('InvalidStateError', 'InvalidStateError'));
      }, 16000);
      pending.set(id, { resolve, reject, timeout });
      port.postMessage({ id, request });
    });
  }
  if (!frameStorage) installIdb(send, types(), () => report('QuotaExceededError', 'storage'));
  function report(code, resource = 'module') {
    if (diagnostics.has(code)) return;
    diagnostics.add(code);
    port.postMessage({ diagnostic: code });
    console.warn(code);
    document.documentElement?.setAttribute('data-stage-' + resource + '-error', code);
    window.dispatchEvent(new CustomEvent('st.stage/diagnostic', { detail: { code, resource } }));
  }
  if (installWebStorage) await installWebStorage(send, code => report(code, 'storage'), installFrame, frameStorage, application);
  if (frameStorage) return '';
  let plan;
  try { plan = await send({ op: 'plan' }); }
  catch (error) { report(['ST_STAGE_APP_STALE', 'InvalidStateError'].includes(error.name) ? 'ST_STAGE_APP_STALE' : 'ST_STAGE_MODULE_UNAVAILABLE'); return ''; }
  if (!plan) return '';
  async function load(index, request = { index }) {
    if (!assets.has(index)) assets.set(index, send({ op: 'asset', ...request }));
    try {
      const { body, contentType } = await assets.get(index);
      return new Blob([Uint8Array.from(atob(body), c => c.charCodeAt(0))], { type: contentType });
    } catch (error) {
      report(['ST_STAGE_APP_STALE', 'ST_STAGE_MODULE_DENIED', 'ST_STAGE_MODULE_LIMIT'].includes(error.name) ? error.name : 'ST_STAGE_MODULE_UNAVAILABLE');
      throw error;
    }
  }
  installAssets(async (url, kind) => {
    const blob = await load(kind + ':' + url, { url, kind });
    if (kind !== 'image') return blob.text();
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  }, [], true);
  if (!script) return '';
  window.fetch = async (input, init) => {
    const simple = !init || Object.keys(init).every(key => key === 'signal' || key === 'method' && init[key] === 'GET' || key === 'cache');
    const address = typeof input === 'string' && URL.canParse(input) && simple ? new URL(input) : null;
    if (address && /^\?(?:t|_|timestamp)=\d{10,13}$/.test(address.search)) address.search = '';
    const url = address?.href;
    const index = plan.entries.findIndex(e => e.kind === 'fetch' && e.url === url);
    if (url && index < 0) return new Response(await load('fetch:' + url, { url, kind: 'fetch' }));
    if (index < 0) { report('ST_STAGE_MODULE_DENIED'); throw new TypeError('ST_STAGE_MODULE_DENIED'); }
    return new Response(await load(index));
  };
  document.addEventListener('securitypolicyviolation', event => {
    if (event.effectiveDirective.startsWith('script-src') && /^https?:/.test(event.blockedURI)) report('ST_STAGE_MODULE_DENIED');
  });
  if (plan.denied) report('ST_STAGE_MODULE_DENIED');
  if (plan.limited) report('ST_STAGE_MODULE_LIMIT');
  const imports = Object.create(null);
  const queue = plan.entries.entries();
  const deadline = performance.now() + 8000;
  async function prepare() {
    for (const [index, entry] of queue) {
      if (entry.kind !== 'module') continue;
      if (performance.now() >= deadline) { report('ST_STAGE_MODULE_LIMIT'); return; }
      try { imports[entry.url] = URL.createObjectURL(await load(index)); }
      catch { /* Missing mappings remain blocked by CSP. */ }
    }
  }
  await Promise.all([prepare(), prepare(), prepare()]);
  return Object.keys(imports).length ? '<script type="importmap">' + JSON.stringify({ imports }) + '</scr' + 'ipt>' : '';
}

import { withOriginalUiLibraries } from '../agent-tavern-runtime/original-ui-libraries.mjs';
import { installPanelAssets } from '../compatibility/st-compat/guest-assets.mjs';
import { stageChannels, installStageChannel } from './st-stage-channel.mjs';
import { installStageIdb } from './st-stage-idb.mjs';
import { installFrameWebStorage, installStageWebStorage } from './st-stage-web-storage.mjs';
import { stageTypes } from './st-stage-storage.mjs';
import { stageSchemaScript } from './st-stage-schema.mjs';
import { installApplicationText } from './st-stage-app-text.mjs';
import { installApplicationImages } from './st-stage-app-image.mjs';
import { authorAppImageProtocol } from '../compatibility/st-compat/bridge/author-app-image.mjs';
import { authorAppTextProtocol } from '../compatibility/st-compat/bridge/author-app-text.mjs';
import { randomUUID } from 'node:crypto';
import { hostError } from './batch1-02-host-support.mjs';

// Runs inside the opaque guest. Both endpoints are new: no relay, lease or shell port is forwarded.
function installLocalChildren() {
  async function mount(source) {
    const blob = source instanceof Blob;
    if (blob ? source.type.split(';')[0].trim() !== 'text/html' : typeof source !== 'string')
      throw new TypeError('需要本地 HTML 文本或 text/html Blob');
    if ((blob ? source : new Blob([source])).size > 8 * 1024 * 1024) throw new RangeError('子页超过 8 MiB');
    const html = blob ? await source.text() : source;
    const frame = document.createElement('iframe');
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.referrerPolicy = 'no-referrer';
    const { port1, port2 } = new MessageChannel();
    function close() {
      frame.removeEventListener('load', connect);
      port1.close(); port2.close();
      frame.remove();
    }
    function connect() {
      if (frame.ownerDocument !== document || frame.hasAttribute('src') || frame.srcdoc !== html || !frame.contentWindow) return close();
      frame.contentWindow.postMessage({ type: 'st.stage/child' }, '*', [port2]);
    }
    frame.addEventListener('load', connect, { once: true });
    frame.srcdoc = html;
    return { frame, port: port1, close };
  }
  Object.defineProperty(window, 'RphStageChildren', { value: Object.freeze({ mount }) });
}

// Only an empty carrier crosses the anonymous HTTP origin. Its one-shot port
// belongs to this document, not to the next navigation of the same WindowProxy.
function receiveDocument(parentOrigin, frameId, libraries, schema, module, children, install, idb, types, assets, webStorage, frameWeb, frameStorage, text, protocol) {
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = async ({ data: { html: data, identity, storageAppId }, ports }) => {
    port1.close();
    if (typeof data !== 'string') return;
    document.open();
    if (ports.length && children) children();
    const application = text && ports[1] ? { install: text, protocol, port: ports[1] } : undefined;
    const imports = ports.length ? await install(ports[0], !!schema, idb, types, assets,
      !schema || storageAppId ? webStorage : undefined, frameWeb, frameStorage, application) : '';
    if (application && !frameStorage) text(protocol, application.port);
    if (module) {
      // Only the author script immediately following the shell's mount point.
      data = data.replace(/(<div id="rph-stage-app-root"[^>]*><\/div>)<script>/i, '$1<script type="module">');
    }
    // Only the issued application frame receives fixed helper globals, before any author code.
    if (schema && identity) data = data.replace(/<div id="rph-stage-app-root"[^>]*><\/div>/i, tag => tag + imports + schema.replace('__STAGE_IDENTITY__', () => JSON.stringify(identity).replaceAll('<', '\\\\x3c')));
    document.write(libraries ? data.replace(/<head\b[^>]*>/i, head => head + libraries) : data);
    document.close();
  };
  parent.postMessage({ type: 'st.stage/ready', frameId }, parentOrigin, [port2]);
}

// A selector application serializes this same factory into its single child.
// The ability to read previously saved images survives closing the provider.
function applicationProtocol(imageMode) {
  return `function applicationProtocol() {
    const text = (${authorAppTextProtocol})();
    const pictures = (${authorAppImageProtocol})();
    return { complete: text.complete, parseImage: pictures.parse, installImages: ${installApplicationImages},
      settings: () => ({ ...text.settings(), ...(${imageMode === 'create' || imageMode === 'gallery'} &&
        pictures.settings({readOnly: ${imageMode === 'gallery'}})) }) };
  }`;
}

export function createStageFrames(parentOrigin) {
  // Browsers scope cookies by hostname, not port. The application only listens
  // on IPv4 loopback and routes the localhost authority exclusively here.
  const host = 'localhost:' + new URL(parentOrigin).port, origin = 'http://' + host;
  const channels = stageChannels(parentOrigin, origin);
  const pending = new Map(), watchers = new Set();
  let epoch = 0, owner;
  const publish = response => response.write('data: ' + epoch + '\n\n');
  function retire(sessionId) {
    if (sessionId && sessionId !== owner) return;
    owner = undefined;
    pending.clear();
    channels.clear();
    epoch++;
    watchers.forEach(publish);
  }
  function issue(sessionId, mode, valid, application = false, identity, access, module = false) {
    if (owner && owner !== sessionId) retire();
    owner = sessionId;
    for (const [key, lease] of pending) if (lease.expiresAt <= Date.now()) pending.delete(key);
    if (pending.size >= 64) throw hostError('ST_STAGE_FRAME_LIMIT', '待加载的舞台过多');
    const frameId = randomUUID(), expiresAt = Date.now() + 30000;
    const path = '/stage/' + frameId;
    const frameStorage = access?.frame?.kind;
    const channel = (application || frameStorage) && mode === 'compatible' && access ? randomUUID() : undefined;
    pending.set(path, { frameId, expiresAt, mode, epoch, valid, application, script: !!identity, channel, access, module });
    return { url: origin + path, mode, frameId, expiresAt, epoch, ...(identity && { identity }), ...(channel && { channel }),
      ...(channel && access.applicationBinding && { applicationText: true }),
      ...(channel && frameStorage && { frameStorage }) };
  }
  async function serve(request, response) {
    const { headers, method, url } = request;
    response.setHeader('cache-control', 'no-store');
    response.setHeader('referrer-policy', 'no-referrer');
    response.setHeader('x-content-type-options', 'nosniff');
    if (headers.host !== host || headers.cookie || headers.authorization) return response.writeHead(403).end();
    if (url === '/stage-relay' || url === '/stage-channel') return channels.serve(request, response);
    if (method !== 'GET' ||
        headers['sec-fetch-dest'] && headers['sec-fetch-dest'] !== 'iframe') return response.writeHead(403).end();
    // A local form is an alternate presentation of the very same single-use
    // panel. Never attach it to script applications or issue a second lease.
    const localForms = url.endsWith('?localForms=1');
    const path = localForms ? url.slice(0, -'?localForms=1'.length) : url;
    const lease = pending.get(path);
    pending.delete(path);
    // The host gives card scripts an identity; a panel document is a page,
    // not a script runner, and can handle local form events in either mode.
    if (!lease || (localForms && lease.script) || !await lease.valid() || lease.expiresAt <= Date.now() || lease.epoch !== epoch)
      return response.writeHead(410).end();
    let imageMode;
    if (lease.channel && lease.access.applicationBinding && lease.access.images) {
      imageMode = await lease.access.images(lease.access.applicationSource);
      if (!await lease.valid() || lease.epoch !== epoch || lease.expiresAt <= Date.now())
        return response.writeHead(410).end();
    }
    if (lease.channel && !channels.activate(lease.channel, { ...lease.access, frameId: lease.frameId, valid: lease.valid, imageMode }))
      return response.writeHead(429).end();
    const compatible = lease.mode === 'compatible';
    const sandbox = localForms ? 'sandbox allow-scripts allow-forms' : 'sandbox allow-scripts';
    const csp = [sandbox, "default-src 'none'", "script-src 'unsafe-inline'" + (compatible ? " 'unsafe-eval' blob:" : ''),
      compatible ? 'worker-src blob:' : "worker-src 'none'", "style-src 'unsafe-inline'", 'font-src data:',
      compatible ? 'img-src data: blob:' : 'img-src data:', compatible ? 'media-src data: blob:' : 'media-src data:',
      "connect-src 'none'", 'frame-src about:', "object-src 'none'", "base-uri 'none'", "form-action 'none'",
      'frame-ancestors ' + parentOrigin].join('; ');
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': csp });
    const libraries = lease.application ? withOriginalUiLibraries({ placement: 'helper', html: '', script: '' }).html : '';
    const guest = lease.channel ? ',' + [lease.application ? installLocalChildren : 'null', installStageChannel,
      ...(lease.application ? [installStageIdb, stageTypes, installPanelAssets] : ['null', 'null', 'null']),
      installStageWebStorage, installFrameWebStorage, Boolean(lease.access.frame),
      ...(lease.access.applicationBinding ? [installApplicationText, applicationProtocol(imageMode)] : [])].join(',') : '';
    response.end('<!doctype html><meta charset="utf-8"><script>(' + receiveDocument.toString() + ')(' +
      JSON.stringify(parentOrigin) + ',' + JSON.stringify(lease.frameId) + ',' +
      JSON.stringify(libraries).replaceAll('<', '\\x3c') + ',' +
      JSON.stringify(lease.script ? stageSchemaScript(compatible) : '').replaceAll('<', '\\x3c') + ',' + lease.module + guest + ')</script>');
  }
  return { origin, host, issue, serve, retire, applicationAccess: channels.applicationAccess,
    watch(response) {
      response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
      watchers.add(response);
      response.once('close', () => {
        watchers.delete(response);
        if (!watchers.size) channels.clear();
      });
      publish(response);
    },
    close() { retire(); for (const response of watchers) response.end(); watchers.clear(); },
  };
}

// Serialized into the trusted boot module. Changing CSP cannot revoke code in
// an existing document: destroy the browsing context on authority changes.
export function installStageFrames() {
  const mounted = new Map();
  let stream, epoch, relay;
  const removed = new MutationObserver(() => {
    for (const [frame, owner] of mounted) if (!frame.isConnected) owner.dispose();
  });
  function connect(lease, guest, iframe) {
    const origin = 'http://localhost:' + location.port;
    if (!relay) {
      const frame = document.createElement('iframe');
      frame.hidden = true;
      frame.referrerPolicy = 'no-referrer';
      frame.src = origin + '/stage-relay';
      relay = new Promise(resolve => {
        frame.onload = () => resolve(frame.contentWindow);
        document.body.append(frame);
      });
    }
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = ({ data: code }) => {
      const storage = code === 'ST_STAGE_STORAGE_FAILED' || code === 'QuotaExceededError';
      if (!mounted.has(iframe) || !storage && !['ST_STAGE_APP_STALE', 'ST_STAGE_MODULE_DENIED', 'ST_STAGE_MODULE_UNAVAILABLE', 'ST_STAGE_MODULE_LIMIT'].includes(code)) return;
      iframe.dispatchEvent(new CustomEvent('st.stage/diagnostic', { bubbles: true, detail: { code, resource: storage ? 'storage' : 'module' } }));
    };
    relay.then(target => target.postMessage(lease.channel, origin, [port2, guest]));
    return () => { port1.postMessage('close'); port1.close(); };
  }
  function watch() {
    if (stream) return;
    const events = new EventSource('/desktop02-stage-events');
    stream = events;
    events.onmessage = event => {
      if (stream !== events) return;
      epoch = Number(event.data);
      for (const frame of mounted.values()) {
        if (frame.epoch !== epoch) frame.dispose();
        else frame.start();
      }
    };
    events.onerror = () => {
      if (stream === events) for (const frame of mounted.values()) frame.dispose();
    };
  }
  function mount(iframe, lease, html, connectApplication) {
    return new Promise((resolve, reject) => {
      if (!(iframe instanceof HTMLIFrameElement) || !iframe.isConnected || iframe.hasAttribute('srcdoc') ||
          iframe.hasAttribute('src') || mounted.has(iframe) || typeof html !== 'string' ||
          lease.url !== 'http://localhost:' + location.port + '/stage/' + lease.frameId || !/^[a-f0-9-]{36}$/.test(lease.frameId))
        throw new Error('ST_STAGE_FRAME_INPUT');
      if (epoch !== undefined && lease.epoch < epoch) throw new Error('ST_STAGE_APP_STALE');
      // Only the trusted app mount opts in. The namespace comes from the
      // verified entry, never from HTML supplied by the card or a raw carrier.
      const storageAppId = iframe.dataset.rphStageKind === 'card-script' && lease.identity?.storageAppId;
      if (storageAppId && iframe.dataset.rphStageApp !== storageAppId) throw new Error('ST_STAGE_APP_STALE');
      let disconnect, disconnectApplication;
      if (!mounted.size) removed.observe(document, { childList: true, subtree: true });
      const timeout = setTimeout(dispose, 15000);
      function detach() { clearTimeout(timeout); window.removeEventListener('message', ready); }
      function dispose() {
        if (mounted.get(iframe)?.dispose !== dispose) return;
        mounted.delete(iframe);
        disconnectApplication?.();
        disconnect?.();
        detach(); iframe.remove();
        if (!mounted.size) { removed.disconnect(); stream.close(); stream = undefined; epoch = undefined; }
        reject(new Error('ST_STAGE_APP_STALE'));
      }
      function ready(event) {
        if (event.source !== iframe.contentWindow || event.origin !== 'null' || event.data?.type !== 'st.stage/ready' ||
            event.data.frameId !== lease.frameId || event.ports.length !== 1) return;
        detach();
        const ports = [];
        if (lease.channel) {
          const { port1, port2 } = new MessageChannel();
          disconnect = connect(lease, port1, iframe);
          ports.push(port2);
          if (lease.applicationText === true && connectApplication) {
            const text = new MessageChannel();
            disconnectApplication = connectApplication(text.port1);
            ports.push(text.port2);
          }
        }
        event.ports[0].postMessage({ html, identity: lease.identity, storageAppId }, ports);
        event.ports[0].close();
        html = null;
        resolve(dispose);
      }
      // Keep only the local form capability selected by the trusted author
      // bridge. Never inherit other sandbox flags from the supplied element.
      const localForms = iframe.sandbox.contains('allow-forms');
      function start() {
        if (iframe.hasAttribute('src')) return;
        iframe.setAttribute('sandbox', localForms ? 'allow-scripts allow-forms' : 'allow-scripts');
        iframe.referrerPolicy = 'no-referrer';
        window.addEventListener('message', ready);
        iframe.src = localForms ? lease.url + '?localForms=1' : lease.url;
      }
      mounted.set(iframe, { epoch: lease.epoch, dispose, start });
      watch();
      if (epoch === lease.epoch) start();
    });
  }
  window.RPH02StageFrames = Object.freeze({ mount });
}

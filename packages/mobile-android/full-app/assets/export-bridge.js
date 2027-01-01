// Loaded by FullAppActivity only in the local top document. The port stays private.
(() => {
  if (window !== window.top || window.RPHAndroidExport) return;
  function install(event) {
    if (!event.isTrusted || (event.source && event.source !== window)
        || event.data !== 'rph:export-v1' || ![1, 2].includes(event.ports.length)) return;
    window.removeEventListener('message', install);
    const [port, shell] = event.ports;
    if (shell) shell.onmessage = ({ data }) => {
      shell.onmessage = null;
      const [marker, initial, opening] = data.split('\n');
      if (!/^application\/x-rph-[a-f0-9-]{36}$/.test(marker)) return;
      let insets = initial;
      window.addEventListener('rph:android-insets', e => { insets = JSON.stringify(e.detail); });
      const sendShell = (method, fields) => shell.postMessage(JSON.stringify({ method, ...fields }));
      window.RPHAndroidShell = Object.freeze({
        isAndroidFullApp: () => true,
        getSafeAreaInsets: () => insets,
        setSystemBars: (color, dark) => sendShell('setSystemBars', { color, dark }),
        setTurnBusy: busy => sendShell('setTurnBusy', { busy }),
        openMaintenance: action => sendShell('openMaintenance', { action }),
        onBackResult: handled => sendShell('onBackResult', { handled }),
        openExternalUrl(url) {
          if (typeof url !== 'string' || !url.startsWith('https://')) return false;
          sendShell('openExternalUrl', { url });
          return true;
        },
      });
      // WebView's file callback has no frame identity. Tag the top input only
      // for its default action, including programmatic clicks on detached inputs.
      const tag = input => {
        if (!(input instanceof HTMLInputElement) || input.type !== 'file' || input.ownerDocument !== document) return;
        const accept = input.accept;
        if (accept.includes(marker)) return;
        const tagged = [accept, marker].filter(Boolean).join(',');
        input.accept = tagged;
        setTimeout(() => { if (input.accept === tagged) input.accept = accept; }, 0);
      };
      document.addEventListener('click', e => tag(e.composedPath()[0]), true);
      for (const key of ['click', 'showPicker']) {
        const original = HTMLInputElement.prototype[key];
        if (original) HTMLInputElement.prototype[key] = function (...args) {
          tag(this);
          return original.apply(this, args);
        };
      }
      window.dispatchEvent(new Event('rph:android-shell-ready'));
      sendShell('documentReady');
      if (opening === 'opening') {
        // Only this document's private port can retire its launch film. The event
        // carries no authority or state; the top-level client owns the marker.
        let waiting = true;
        function stopWatching() {
          waiting = false;
          window.removeEventListener('rph:startup-state', reportStartup);
          window.removeEventListener('pagehide', stopWatching);
        }
        function reportStartup() {
          const state = document.documentElement.dataset.rphStartupState;
          if (!waiting || (state !== 'ready' && state !== 'failed')) return;
          stopWatching();
          sendShell('startupState', { state });
        }
        window.addEventListener('rph:startup-state', reportStartup);
        window.addEventListener('pagehide', stopWatching);
        reportStartup();
      }
    };
    let busy = false;
    const error = code => Object.assign(new Error(code), { code });
    const send = message => new Promise((resolve, reject) => {
      port.onmessage = ({ data }) => data.startsWith('error:') ? reject(error(data.slice(6))) : resolve(data);
      port.postMessage(message);
    });
    async function save(blob, fileName) {
      if (busy) throw error('BUSY');
      if (!(blob instanceof Blob) || typeof fileName !== 'string' || !fileName.trim()) throw error('INVALID_FILE');
      busy = true;
      try {
        const mime = blob.type.split(';')[0] || 'application/octet-stream';
        const status = await send(JSON.stringify({ fileName, mime, bytes: blob.size }));
        if (status === 'cancelled') return { status };
        if (status !== 'ready') throw error('TRANSFER_FAILED');
        // Acknowledging one chunk at a time bounds memory even for large backup ZIPs.
        for (let offset = 0; offset < blob.size; offset += 49152) {
          const chunk = new Uint8Array(await blob.slice(offset, offset + 49152).arrayBuffer());
          const ack = await send(btoa(String.fromCharCode(...chunk)));
          if (ack !== String(offset + chunk.length)) throw error('TRANSFER_FAILED');
        }
        if (await send('!finish') !== 'saved') throw error('TRANSFER_FAILED');
        return { status: 'saved', bytes: blob.size };
      } catch (cause) {
        port.postMessage('!abort');
        throw typeof cause?.code === 'string' ? cause : error('TRANSFER_FAILED');
      } finally {
        port.onmessage = null;
        busy = false;
      }
    }
    window.RPHAndroidExport = Object.freeze({ save });
    window.dispatchEvent(new Event('rph:android-export-ready'));
  }
  window.addEventListener('message', install);
})();

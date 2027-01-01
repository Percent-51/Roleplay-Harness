// Runs synchronously before native ST scripts. Binds native fetch/XHR to one document generation.
(() => {
  if (window.__managedDocument) return;
  const parameters = new URLSearchParams(location.hash.slice(1));
  const token = parameters.get('managed') || parameters.get('manager');
  if (!token) return;
  const id = crypto.randomUUID();
  const originalFetch = window.fetch.bind(window);
  const pending = new Set();
  let retired = false;
  let retirementStateReader = null;
  const writesNativeData = url => /\/(?:save|edit(?:-[^/]+)?|create|delete|rename|import|upload|write|remove|restore|merge-attributes|duplicate|install|update|move|download|change-password|make-snapshot|restore-snapshot|set(?:-[^/]+)?)$/.test(url.pathname)
    || url.pathname.startsWith('/api/users/');
  const ready = originalFetch('/__managed/attach', { method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Managed-Token': token }, body: JSON.stringify({ documentId: id }) })
    .then(async response => { if (!response.ok) throw new Error(`ST document attach HTTP ${response.status}`); return response.json(); });
  ready.catch(error => { document.documentElement.dataset.managedRuntime = 'error'; console.error(error); });
  window.__managedDocument = { id, token, ready, pending,
    setRetirementStateReader(reader) {
      if (typeof reader !== 'function') throw new TypeError('ST retirement state reader must be a function');
      retirementStateReader = reader;
    } };
  window.fetch = (input, init = {}) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url, location.href);
    if (url.origin !== location.origin || !(url.pathname.startsWith('/api/') || url.pathname === '/csrf-token')) return originalFetch(input, init);
    const operation = ready.then(() => {
      if (retired) throw Object.assign(new Error('ST native document was retired'), { code: 'ST_DOCUMENT_RETIRED' });
      const headers = new Headers(init.headers ?? (input instanceof Request ? input.headers : undefined));
      headers.set('X-Managed-Token', token);
      headers.set('X-Managed-Document', id);
      return originalFetch(input, { ...init, headers });
    });
    if (writesNativeData(url)) {
      pending.add(operation);
      operation.finally(() => pending.delete(operation)).catch(() => {});
    }
    return operation;
  };
  const open = XMLHttpRequest.prototype.open;
  const send = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url, ...args) {
    const target = new URL(url, location.href);
    this.__managedNative = target.origin === location.origin && (target.pathname.startsWith('/api/') || target.pathname === '/csrf-token');
    this.__managedStorage = this.__managedNative && writesNativeData(target);
    return open.call(this, method, url, ...args);
  };
  XMLHttpRequest.prototype.send = function (...args) {
    if (!this.__managedNative) return send.apply(this, args);
    const request = this;
    const operation = ready.then(() => new Promise((resolve, reject) => {
      if (retired) { reject(Object.assign(new Error('ST native document was retired'), { code: 'ST_DOCUMENT_RETIRED' })); return; }
      request.setRequestHeader('X-Managed-Token', token);
      request.setRequestHeader('X-Managed-Document', id);
      request.addEventListener('loadend', resolve, { once: true });
      try { send.apply(request, args); } catch (error) { reject(error); }
    }));
    if (request.__managedStorage) {
      pending.add(operation);
      operation.finally(() => pending.delete(operation)).catch(() => {});
    }
  };
  if (new URL(location.href).searchParams.get('unifiedExecution') === '1') {
    window.addEventListener('pagehide', () => {
      retired = true;
      let state = {};
      try { if (retirementStateReader) state = retirementStateReader(); }
      catch { state = { nativeBusy: true }; }
      // Keep the current document's exact capability. A late old-page signal
      // cannot retire a replacement; the adapter checks both token and id.
      originalFetch('/__managed/retire-document', { method: 'POST', keepalive: true,
        headers: { 'Content-Type': 'application/json', 'X-Managed-Token': token, 'X-Managed-Document': id },
        body: JSON.stringify({ documentId: id, nativeBusy: state.nativeBusy }) }).catch(() => {});
    }, { once: true });
  }
})();

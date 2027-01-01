// Serialized into an opaque author document. This is a media renderer, not a
// fetch implementation. Only the host can resolve a URL to checked bytes.
export function installDynamicMedia(request, base) {
  const byElement = new WeakMap();
  const rawSet = Element.prototype.setAttribute, rawRemove = Element.prototype.removeAttribute;
  const urlOf = value => {
    if (typeof value !== 'string' || !value.trim() || !URL.canParse(value, base)) return;
    const url = new URL(value, base);
    if (url.protocol === 'https:' && !url.username && !url.password && !url.port && !url.hash) return url.href;
  };
  const live = (node, item) => node.ownerDocument === document && (!item.connected || node.isConnected);
  const methods = [];
  for (const [cls, key] of [[HTMLImageElement, 'src'], [HTMLMediaElement, 'src'],
    [HTMLSourceElement, 'src'], [HTMLVideoElement, 'poster']]) {
    const prop = Object.getOwnPropertyDescriptor(cls.prototype, key);
    const items = new WeakMap();
    const set = function(value, inserted) {
      const raw = String(value), url = urlOf(raw);
      if (!url || this.hasAttribute('integrity') || this.hasAttribute('srcset')) {
        if (key === 'src') byElement.delete(this);
        items.delete(this);
        if (!inserted) prop.set.call(this, raw);
        return;
      }
      if (inserted && items.get(this)?.url === url) return;
      const item = { url, connected: this.isConnected, waiting: true };
      items.set(this, item);
      // Do not let a browser CSP error from a parser-created element masquerade
      // as an upstream error. The request below delivers its own result.
      if (this.hasAttribute(key)) rawRemove.call(this, key);
      const current = () => items.get(this) === item && live(this, item) && !this.hasAttribute(key) &&
        !this.hasAttribute('integrity') && !this.hasAttribute('srcset');
      if (key === 'src') byElement.set(this, item);
      void request(url).then(text => {
        if (!current()) return;
        item.waiting = false;
        prop.set.call(this, text);
        if (this instanceof HTMLSourceElement && this.parentElement instanceof HTMLMediaElement && !this.parentElement.currentSrc)
          this.parentElement.load();
      }, () => {
        if (!current()) return;
        item.waiting = false;
        this.dispatchEvent(new Event('error'));
      });
    };
    methods.push({ cls, key, set, items });
    Object.defineProperty(cls.prototype, key, { ...prop,
      get() { return items.get(this)?.url ?? prop.get.call(this); },
      set(value) { set.call(this, value, false); },
    });
  }
  const method = (node, name) => {
    if (name !== 'src' && name !== 'poster') return;
    for (const entry of methods) if (entry.key === name && node instanceof entry.cls) return entry;
  };
  Element.prototype.setAttribute = function(name, value) {
    const target = method(this, String(name).toLowerCase());
    if (target) return target.set.call(this, value, false);
    return rawSet.call(this, name, value);
  };
  Element.prototype.removeAttribute = function(name) {
    const target = method(this, String(name).toLowerCase());
    if (target) {
      target.items.delete(this);
      if (target.key === 'src') byElement.delete(this);
    }
    return rawRemove.call(this, name);
  };
  document.addEventListener('error', event => {
    if (event.isTrusted && byElement.get(event.target)?.waiting) event.stopImmediatePropagation();
  }, true);
  const styles = new WeakMap();
  function background(node) {
    const original = node.style?.backgroundImage;
    if (!original || styles.get(node) === original) return;
    const paths = [...original.matchAll(/url\("([^"]+)"\)/g)].filter(row => urlOf(row[1]));
    if (!paths.length) return;
    styles.set(node, original);
    void Promise.all(paths.map(async row => {
      try { return 'url("' + await request(urlOf(row[1])) + '")'; } catch { return 'none'; }
    })).then(values => {
      if (!node.isConnected || node.ownerDocument !== document || node.style.backgroundImage !== original) return;
      let next = original;
      for (let i = paths.length - 1; i >= 0; i--) {
        const { index, 0: part } = paths[i];
        next = next.slice(0, index) + values[i] + next.slice(index + part.length);
      }
      node.style.backgroundImage = next;
      styles.delete(node);
    });
  }
  function inspect(node) {
    if (!node.isConnected) return;
    for (const key of ['src', 'poster']) {
      if (!node.hasAttribute(key)) continue;
      const raw = node.getAttribute(key);
      if (urlOf(raw)) method(node, key)?.set.call(node, raw, true);
    }
    background(node);
  }
  const observer = new MutationObserver(records => {
    for (const record of records) {
      if (record.type === 'attributes') inspect(record.target);
      for (const node of record.addedNodes) if (node.nodeType === 1 && node.isConnected) {
        inspect(node);
        node.querySelectorAll('img[src],source[src],audio[src],video[src],video[poster],[style]').forEach(inspect);
      }
    }
  });
  observer.observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['src', 'poster', 'style'] });
  window.addEventListener('pagehide', () => observer.disconnect(), { once: true });
}

export function installFooterRequests(token, install) {
  const host = parent, pending = new Map();
  let seq = 0;
  window.addEventListener('message', ({ source, data }) => {
    if (source !== host || data?.token !== token || data.type !== 'st.author-panel-resource') return;
    const item = pending.get(data.requestId);
    if (!item) return;
    pending.delete(data.requestId);
    if (data.error) item.reject(new Error(data.error.code));
    else item.resolve(data.text);
  });
  window.addEventListener('pagehide', () => pending.clear(), { once: true });
  install(url => new Promise((resolve, reject) => {
    const requestId = 'footer:' + ++seq;
    pending.set(requestId, { resolve, reject });
    host.postMessage({ type: 'st.author-panel', kind: 'footer-media', token, requestId, url }, '*');
  }));
}

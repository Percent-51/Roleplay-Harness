/** Installed only in the isolated guest. The host checks each URL against the issuing app. */
export function installPanelAssets(request, declaredRemoteDocs = [], compatible = false, declaredImages = []) {
  const entries = new WeakMap();
  const nativeSet = Element.prototype.setAttribute;
  for (const [type, attr, kind] of [[HTMLScriptElement, 'src', 'script'], [HTMLLinkElement, 'href', 'css'], [HTMLImageElement, 'src', 'image']]) {
    const raw = Object.getOwnPropertyDescriptor(type.prototype, attr);
    const assign = function(value, inserted) {
      let url = String(value);
      if (URL.canParse(url)) url = new URL(url).href;
      entries.delete(this);
      if (!/^https:\/\//i.test(url) || this.integrity || kind === 'css' && this.rel !== 'stylesheet')
        return raw.set.call(this, value);
      const entry = { url }; entries.set(this, entry);
      void request(url, kind).then(text => {
        if (entries.get(this) !== entry) return;
        if (kind === 'image') {
          if (inserted && (!this.isConnected || this.ownerDocument !== document || this.getAttribute('src') !== url)) {
            entries.delete(this);
            return;
          }
          raw.set.call(this, text); return;
        }
        if (!this.isConnected) return;
        const node = document.createElement(kind === 'script' ? 'script' : 'style');
        if (kind === 'script' && this.type === 'module') {
          node.type = 'module';
          const src = URL.createObjectURL(new Blob([text], { type: 'text/javascript' }));
          node.onload = node.onerror = event => {
            URL.revokeObjectURL(src);
            this.dispatchEvent(new Event(event.type));
          };
          raw.set.call(node, src);
          this.after(node);
          return;
        }
        node.textContent = text; this.after(node);
        this.dispatchEvent(new Event('load'));
      }, () => {
        if (entries.get(this) === entry && (!inserted || this.isConnected && this.getAttribute('src') === url))
          this.dispatchEvent(new Event('error'));
      });
    };
    const set = function(value) { return assign.call(this, value, false); };
    // HTML fragment parsing bypasses both JS setters. Only new, connected
    // images with an exact issued URL may use the existing image channel.
    if (kind === 'image' && compatible && declaredImages.length) {
      const allowed = new Set(declaredImages);
      const inspect = image => {
        const url = image.getAttribute('src');
        if (image instanceof HTMLImageElement && image.isConnected && image.ownerDocument === document &&
            !image.hasAttribute('srcset') && !image.hasAttribute('integrity') && !entries.has(image) && allowed.has(url))
          assign.call(image, url, true);
      };
      new MutationObserver(rows => {
        for (const row of rows) for (const node of row.addedNodes) {
          if (node.nodeType !== 1 || !node.isConnected) continue;
          if (node.localName === 'img') inspect(node);
          else node.querySelectorAll('img[src]').forEach(inspect);
        }
      }).observe(document, { subtree: true, childList: true });
    }
    Object.defineProperty(type.prototype, attr, { ...raw, set, get() { return entries.get(this)?.url ?? raw.get.call(this); } });
    type.prototype.setAttribute = function(name, value) {
      if (String(name).toLowerCase() === attr) set.call(this, value); else nativeSet.call(this, name, value);
    };
  }
  if (compatible || declaredRemoteDocs.length) {
    const allowed = new Set(declaredRemoteDocs.filter(u => typeof u === 'string' && /^https:\/\//i.test(u)));
    const matchDeclared = rawUrl => {
      const text = String(rawUrl ?? '').trim();
      if (allowed.has(text)) return text;
      try {
        const parsed = new URL(text);
        if (compatible && parsed.protocol === 'https:' && !parsed.search && !parsed.hash && /[.](?:html?|txt)$/i.test(parsed.pathname)) return parsed.href;
        const base = `${parsed.origin}${parsed.pathname}`;
        for (const candidate of allowed) {
          try {
            const c = new URL(candidate);
            if (`${c.origin}${c.pathname}` === base) return candidate;
          } catch {}
        }
      } catch {}
      return '';
    };
    const nativeFetch = typeof window.fetch === 'function' ? window.fetch.bind(window) : null;
    window.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : (input && typeof input.url === 'string' ? input.url : '');
      const exact = matchDeclared(url);
      if (exact) {
        const text = await request(exact, 'remote-document');
        return new Response(text, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
      }
      if (nativeFetch) return nativeFetch(input, init);
      throw new TypeError('网络请求受沙盒隔离限制');
    };
  }
}

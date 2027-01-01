// Serialized into one opaque application. The same author may fetch a file,
// assign img.src and later build an album with HTML. Parsed album rows are
// lookups only. Only the host can identify a just-delivered illustration.
export function installApplicationImages(parse, request) {
  const failed = () => new TypeError('图片未取得，请核对配图设置和本次操作。');
  const local = value => /^rph-image:[0-9a-f]{64}$/.test(value);
  function picture(value) {
    if (local(value)) return true;
    if (!value.startsWith('https:')) return false;
    return Boolean(parse(value));
  }
  const previous = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    if (!picture(url)) return previous(input, init);
    if ((init?.method ?? input.method ?? 'GET') !== 'GET' || init?.body != null || init?.headers !== undefined ||
        input instanceof Request && !input.headers.keys().next().done) throw failed();
    const signal = init?.signal ?? input.signal;
    signal?.throwIfAborted();
    const result = await request(url, local(url), signal);
    signal?.throwIfAborted();
    const comma = result.indexOf(',');
    const type = result.slice(5, result.indexOf(';'));
    const bytes = Uint8Array.fromBase64 ? Uint8Array.fromBase64(result.slice(comma + 1))
      : Uint8Array.from(atob(result.slice(comma + 1)), c => c.charCodeAt(0));
    return new Response(new Blob([bytes], { type }));
  };

  const proto = HTMLImageElement.prototype;
  const raw = Object.getOwnPropertyDescriptor(proto, 'src');
  const attribute = proto.setAttribute, remove = proto.removeAttribute;
  const slots = new WeakMap();
  function show(img, url, inserted) {
    const old = slots.get(img);
    if (old && old.url === url) return;
    slots.delete(img);
    let valid;
    try { valid = picture(url); }
    catch {
      remove.call(img, 'src');
      queueMicrotask(() => img.dispatchEvent(new Event('error')));
      return;
    }
    if (!valid) {
      if (!inserted) raw.set.call(img, url);
      return;
    }
    const slot = { url };
    slots.set(img, slot);
    remove.call(img, 'src');
    request(url, inserted || local(url), undefined, inserted && !local(url)).then(result => {
      if (slots.get(img) === slot) raw.set.call(img, result);
    }, () => {
      if (slots.get(img) !== slot) return;
      slots.delete(img);
      img.dispatchEvent(new Event('error'));
    });
  }
  Object.defineProperty(proto, 'src', { ...raw,
    get() { return slots.get(this)?.url ?? raw.get.call(this); },
    set(value) { show(this, String(value), false); },
  });
  proto.setAttribute = function(name, value) {
    if (String(name).toLowerCase() === 'src') show(this, String(value), false);
    else attribute.call(this, name, value);
  };
  proto.removeAttribute = function(name) {
    if (String(name).toLowerCase() === 'src') slots.delete(this);
    remove.call(this, name);
  };
  function read(img) {
    if (img instanceof HTMLImageElement && !slots.has(img) && img.isConnected && img.ownerDocument === document &&
        !img.hasAttribute('srcset') && !img.hasAttribute('integrity')) show(img, img.getAttribute('src') ?? '', true);
  }
  new MutationObserver(rows => {
    for (const row of rows) for (const node of row.addedNodes) {
      if (node.nodeType !== 1 || !node.isConnected) continue;
      if (node.localName === 'img') read(node);
      else node.querySelectorAll('img[src]').forEach(read);
    }
  }).observe(document, { childList: true, subtree: true });
}

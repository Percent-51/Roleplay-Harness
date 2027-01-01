// Both installers are serialized. A nested document receives only its own
// entries and an edit sink; it never receives the relay or a storage namespace.
export function installFrameWebStorage(rows, emit, applicationSettings) {
  function storage(values, durable) {
    const change = edit => {
      if (durable) emit(edit);
      if (edit.op === 'clear') values.clear();
      else if (edit.op === 'remove') values.delete(edit.key);
      else values.set(edit.key, edit.value);
    };
    const api = {
      get length() { return values.size; },
      key(index) { return [...values.keys()][Number(index) >>> 0] ?? null; },
      getItem(key) {
        key = String(key);
        if (durable && applicationSettings && key === 'silly_tavern_settings' && !values.has(key))
          return JSON.stringify(applicationSettings);
        return values.get(key) ?? null;
      },
      setItem(key, value) {
        key = String(key); value = String(value);
        if (values.get(key) === value) return;
        const next = new Map(values).set(key, value);
        if (key.length > 1024 || next.size > 64 || new TextEncoder().encode(JSON.stringify([...next])).byteLength > 256 * 1024)
          throw new DOMException('面板存储超过配额', 'QuotaExceededError');
        change({ op: 'set', key, value });
      },
      removeItem(key) { key = String(key); if (values.has(key)) change({ op: 'remove', key }); },
      clear() { if (values.size) change({ op: 'clear' }); },
    };
    // Named storage properties do not replace methods on the prototype.
    for (const name of Object.keys(api)) Object.defineProperty(api, name, { enumerable: false });
    return new Proxy(Object.create(api), {
      get(obj, key, receiver) { return key in obj ? Reflect.get(obj, key, receiver) : values.get(key); },
      has(obj, key) { return key in obj || values.has(key); },
      set(obj, key, value) {
        if (typeof key !== 'string' || key in obj) return Reflect.set(obj, key, value);
        api.setItem(key, value); return true;
      },
      deleteProperty(obj, key) {
        if (key in obj || typeof key !== 'string') return Reflect.deleteProperty(obj, key);
        api.removeItem(key); return true;
      },
      ownKeys(obj) { return [...new Set([...Reflect.ownKeys(obj), ...[...values.keys()].filter(key => key !== 'length')])]; },
      getOwnPropertyDescriptor(obj, key) {
        return Reflect.getOwnPropertyDescriptor(obj, key) ?? (key !== 'length' && values.has(key)
          ? { configurable: true, enumerable: true, writable: true, value: values.get(key) } : undefined);
      },
    });
  }
  if (rows) Object.defineProperty(window, 'localStorage', { value: storage(new Map(rows), true) });
  Object.defineProperty(window, 'sessionStorage', { value: storage(new Map(), false) });
}

export async function installStageWebStorage(send, report, install, frameStorage, application) {
  const pages = new Map(), pending = new Map();
  let stamp, fault, writing = false;
  function failed(error) {
    fault = error;
    report(error.name === 'QuotaExceededError' ? error.name : 'ST_STAGE_STORAGE_FAILED');
  }
  try {
    const result = await send({ op: 'read', web: true });
    stamp = result.stamp;
    for (const { layer, index, rows } of result.pages) pages.set(layer + ':' + index, new Map(rows));
  } catch (error) { failed(error); }
  async function flush() {
    try {
      while (pending.size) {
        const [id, { index, layer, clear, edits }] = pending.entries().next().value;
        pending.delete(id);
        const receipt = await send({ op: 'commit', web: true, stamp, index, layer, clear, edits: [...edits] });
        stamp = receipt.stamp;
      }
    } catch (error) { failed(error); }
    finally { writing = false; }
  }
  function read(index, layer) {
    if (fault) return;
    const id = layer + ':' + index;
    if (!pages.has(id)) pages.set(id, new Map());
    return [...pages.get(id)];
  }
  function write(index, layer, edit) {
    if (fault) throw fault;
    const id = layer + ':' + index, values = pages.get(id);
    if (!pending.has(id)) pending.set(id, { index, layer, clear: false, edits: new Map() });
    const batch = pending.get(id);
    if (edit.op === 'clear') { values.clear(); batch.edits.clear(); batch.clear = true; }
    else {
      if (edit.op === 'remove') values.delete(edit.key);
      else values.set(edit.key, edit.value);
      batch.edits.set(edit.key, edit.op === 'remove' ? null : edit.value);
    }
    if (!writing) { writing = true; queueMicrotask(flush); }
  }
  if (!frameStorage) return install(read(0, 'frame'), edit => write(0, 'frame', edit), application?.protocol().settings());
  if (fault) return;
  Object.defineProperty(window, '__rphTakeFrameStorage', { configurable: true, value() {
    delete window.__rphTakeFrameStorage;
    return { read, write, install, application };
  } });
}

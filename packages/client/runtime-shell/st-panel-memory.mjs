const sessions = new WeakMap();

function lru(limit, budget) {
  const rows = new Map();
  let bytes = 0;
  function drop(key) {
    bytes -= rows.get(key)?.size ?? 0;
    rows.delete(key);
  }
  return {
    read(key) {
      const row = rows.get(key);
      if (row) { rows.delete(key); rows.set(key, row); }
      return row?.value;
    },
    write(key, value, size) {
      drop(key);
      if (size > budget) return;
      rows.set(key, { value, size }); bytes += size;
      while (rows.size > limit || bytes > budget) drop(rows.keys().next().value);
    },
    clear() { rows.clear(); bytes = 0; },
  };
}

export function clearPanelCaches(session) {
  const entry = sessions.get(session);
  if (!entry) return;
  sessions.delete(session);
  entry.controller.abort(); entry.resources.controller.abort(); entry.resources.assets.clear(); entry.panels.clear();
}

const resourceCache = () => ({ controller: new AbortController(), assets: lru(64, 24 * 1024 * 1024) });
export function revokePanelResources(session) {
  const entry = sessions.get(session);
  if (!entry) return;
  entry.resources.controller.abort(); entry.resources.assets.clear(); entry.resources = resourceCache();
}

function panelCaches(session, win) {
  const scope = session.scope ?? {};
  const identity = JSON.stringify([scope.workspaceId, scope.runtimeId, scope.workId, scope.sessionId,
    scope.branchId, session.cardIdentity?.cardRevision]);
  if (sessions.get(session)?.identity !== identity) {
    clearPanelCaches(session);
    // EventTarget checks the signal against its own window's DOM realm.
    const controller = new (win?.AbortController ?? AbortController)();
    const entry = { identity, controller, resources: resourceCache(), panels: lru(12, 16 * 1024 * 1024) };
    sessions.set(session, entry);
    const owner = new WeakRef(session);
    win?.addEventListener('pagehide', () => clearPanelCaches(owner.deref()), { once: true, signal: controller.signal });
  }
  return sessions.get(session);
}

export function panelResourceCache(session, win) {
  return panelCaches(session, win).resources;
}

export function panelDatabase(session, win, messageId, panelIndex, declaration) {
  const entry = panelCaches(session, win), key = JSON.stringify([messageId, panelIndex, declaration]);
  return {
    get seed() { return entry.panels.read(key) ?? ''; },
    isFirstSchema({ initializing, untouched, value }) {
      if (initializing !== true || untouched !== true || this.seed || typeof value !== 'string') return false;
      // The flag alone does not prove that a guest only created empty stores.
      try {
        const images = JSON.parse(value);
        if (!Array.isArray(images) || images.length !== 1) return false;
        const [name, image] = images[0];
        return typeof name === 'string' && Number.isSafeInteger(image.version) && image.version > 0 &&
          image.bytes === 0 && Array.isArray(image.stores) && image.stores.every(([, table]) =>
            Array.isArray(table.rows) && table.rows.length === 0 && Array.isArray(table.indexes));
      } catch { return false; }
    },
    write(value) {
      if (entry.controller.signal.aborted || typeof value !== 'string') return;
      entry.panels.write(key, value, (key.length + value.length) * 2);
    },
  };
}

// Only the bootstrap's first port belongs to this frame lease. Ordinary database
// images are never a source of executable content for a different document.
export function openingAssetLease(session, win, role, authorize, recover, onError, onCommitted) {
  const source = session.openingProgram;
  if (!source || !['opening', 'footer'].includes(role)) return;
  const cache = panelCaches(session, win);
  const current = () => !cache.controller.signal.aborted && cache[role] === lease && session.openingProgram === source;
  let port, waiting, delivered, recovered = false, serial = Promise.resolve();
  const matches = (a, b) => a && b && a.db === b.db && a.version === b.version && a.table === b.table;
  function wake() {
    if (!waiting || recovered || !matches(cache.asset, waiting)) return;
    recovered = true;
    void Promise.resolve().then(async () => {
      if (current() && await authorize() && current() && matches(cache.asset, waiting)) await recover();
    }).catch(lease.fail);
  }
  async function receive(data) {
    if (!current() || !data) return;
    if (typeof data.db !== 'string' || typeof data.table !== 'string' || !Number.isSafeInteger(data.version) || data.version < 1) {
      if (role === 'footer') port.postMessage({ id: data.id, observed: null });
      return;
    }
    if (!await authorize() || !current()) return;
    if (role === 'opening') {
      if (matches(cache.asset, data)) cache.asset = undefined;
      if (typeof data.code !== 'string' || !data.code || typeof data.pver !== 'string' || !data.pver ||
          data.code !== JSON.parse(source.literal)) return;
      cache.asset = data;
      cache.footer?.wake();
      onCommitted?.();
      return;
    }
    // A commit between the version read and the program read must not splice
    // two snapshots into a single readonly transaction.
    const asset = matches(cache.asset, data) && (data.observed === undefined || data.observed === cache.asset.pver)
      ? cache.asset : undefined;
    const value = data.key === '__panel' ? asset?.code : data.key === '__pver' ? asset?.pver : undefined;
    port.postMessage({ id: data.id, value, observed: asset?.pver ?? null });
    if (data.key === '__panel') {
      if (!asset) delivered = undefined;
      else if (!delivered?.()) {
        // One stable receipt for this commit and resource grant, not just its version label.
        const { signal } = cache.resources.controller;
        const receipt = () => current() && delivered === receipt && cache.asset === asset && !signal.aborted;
        delivered = receipt;
      }
      waiting = asset ? undefined : data;
      wake();
    }
  }
  const lease = {
    wake,
    // A fresh commit (even with the same version string) retires prior reads.
    programRead() { return delivered?.() ? delivered : undefined; },
    bind(channel) {
      if (!current() || port || !channel) return;
      port = channel;
      port.onmessage = ({ data }) => { serial = serial.then(() => receive(data)).catch(lease.fail); };
    },
    close() {
      if (cache[role] === lease) delete cache[role];
      cache.controller.signal.removeEventListener('abort', lease.close);
      port?.close();
    },
    fail(error) { lease.close(); onError(error); },
  };
  cache[role]?.close();
  cache[role] = lease;
  cache.controller.signal.addEventListener('abort', lease.close, { once: true });
  return lease;
}

/** Serialized into one opaque guest. Never falls through to the player's browser database. */
export function installPanelMemory(token, seed, assetRole) {
  const databases = new Map(), host = parent;
  let assetPort, sequence = 0;
  const pending = new Map();
  if (assetRole) {
    const { port1, port2 } = new MessageChannel();
    assetPort = port1;
    port1.onmessage = ({ data }) => { pending.get(data.id)?.(data); pending.delete(data.id); };
    host.postMessage({ type: 'original-ui:storage', token, op: 'opening-asset', port: port2 }, '*', [port2]);
  }
  // Keep committed images separate: a transaction on another database may still abort.
  const committed = new Map();
  if (seed) {
    try {
      for (const [name, image] of JSON.parse(seed)) {
        const stores = new Map(image.stores.map(([key, store]) => [key, { ...store,
          rows: new Map(store.rows), indexes: new Map(store.indexes) }]));
        databases.set(name, { ...image, name, stores, queue: [] }); committed.set(name, image);
      }
    } catch { databases.clear(); committed.clear(); }
  }
  const publish = (data, initializing) => {
    if (!token) return;
    committed.set(data.name, { version: data.version, bytes: data.bytes, stores: [...data.stores].map(([key, store]) =>
      [key, { keyPath: store.keyPath, indexes: [...store.indexes], rows: [...store.rows] }]) });
    host.postMessage({ type: 'original-ui:storage', token, op: 'database', initializing,
      untouched: initializing && window.navigator?.userActivation?.hasBeenActive === false,
      value: JSON.stringify([...committed]) }, '*');
  };
  const fail = name => { throw new DOMException(name, name); };
  const names = map => Object.assign([...map.keys()], { contains: key => map.has(key) });
  const event = (target, name, detail = {}) => {
    const value = Object.assign(new Event(name, { cancelable: true }), detail);
    target.dispatchEvent(value);
    target[`on${name}`]?.(value);
    return value.defaultPrevented;
  };
  const read = (row, path) => Array.isArray(path) ? path.map(part => read(row, part)) :
    path.split('.').reduce((value, part) => value?.[part], row);
  const type = key => {
    if (typeof key === 'number' && !Number.isNaN(key)) return 1;
    if (typeof key === 'string') return 2;
    if (Array.isArray(key) && key.every(type)) return 3;
    return 0;
  };
  const cmp = (a, b) => {
    const left = type(a), right = type(b);
    if (!left || !right) fail('DataError');
    if (left !== right) return left - right;
    if (left === 3) {
      for (let i = 0; i < Math.min(a.length, b.length); i++) {
        const result = cmp(a[i], b[i]); if (result) return result;
      }
      return a.length - b.length;
    }
    return a < b ? -1 : a > b ? 1 : 0;
  };
  const matches = (key, query) => query == null || (query instanceof IDBKeyRange ? query.includes(key) : !cmp(query, key));
  // Serialize transactions within a database. Requests queued by onsuccess or its
  // promise continuations belong to that transaction until its next idle task.
  function transaction(data, scope, mode) {
    const tx = Object.assign(new EventTarget(), { mode, error: null });
    const requests = [], undo = [];
    const writes = assetRole === 'opening' && mode !== 'readonly' ? new Map() : null;
    const observed = assetRole === 'footer' && mode === 'readonly' ? new Map() : null;
    let active = true, scheduled = false;
    function finish(error) {
      if (!active) return;
      active = false;
      if (error) {
        tx.error = error;
        for (const restore of undo.reverse()) restore();
        for (const { req } of requests) { req.error = error; event(req, 'error'); }
        event(tx, 'abort');
      } else {
        if (mode !== 'readonly') publish(data, mode === 'versionchange' && !undo.length);
        if (writes) for (const [table, pair] of writes) assetPort.postMessage({ db: data.name, version: data.version, table, ...pair });
        event(tx, 'complete');
      }
      data.queue.splice(data.queue.indexOf(schedule), 1);
      data.queue[0]?.();
    }
    function schedule() {
      if (!active || scheduled || data.queue[0] !== schedule) return;
      scheduled = true;
      setTimeout(async () => {
        if (!active) return;
        if (!requests.length) return finish();
        const { req, execute } = requests.shift();
        try {
          const result = execute(req);
          req.result = result instanceof Promise ? await result : result;
          if (!active) return;
          event(req, 'success');
        } catch (error) {
          req.error = error;
          if (!event(req, 'error')) { tx.error = error; event(tx, 'error'); finish(error); }
        }
        scheduled = false;
        schedule();
      }, 0);
    }
    function request(execute, req = new EventTarget()) {
      if (!active) fail('TransactionInactiveError');
      req.transaction = tx;
      requests.push({ req, execute }); schedule();
      return req;
    }
    tx.abort = () => finish(new DOMException('已中止', 'AbortError'));
    tx.objectStore = name => {
      if (!data.stores.has(name) || mode !== 'versionchange' && !scope.includes(name)) fail('NotFoundError');
      const { rows, indexes, keyPath } = data.stores.get(name);
      function change(key, value, add = false) {
        if (mode === 'readonly') fail('ReadOnlyError');
        if (!type(key)) fail('DataError');
        const id = JSON.stringify(key), old = rows.get(id);
        if (add && old) fail('ConstraintError');
        if (value !== undefined) for (const spec of indexes.values()) {
          if (!spec.unique) continue;
          const next = read(value, spec.keyPath);
          if (type(next) && [...rows.values()].some(row => row !== old && type(read(row.value, spec.keyPath)) &&
              !cmp(read(row.value, spec.keyPath), next))) fail('ConstraintError');
        }
        const size = value === undefined ? 0 : new TextEncoder().encode(JSON.stringify([key, value])).length;
        const delta = size - (old?.size ?? 0);
        if (data.bytes + delta > 8 * 1024 * 1024 || !old && rows.size >= 4096) fail('QuotaExceededError');
        undo.push(() => { data.bytes -= delta; if (old) rows.set(id, old); else rows.delete(id); });
        data.bytes += delta;
        if (writes && (key === '__panel' || key === '__pver')) {
          if (!writes.has(name)) writes.set(name, {});
          writes.get(name)[key === '__panel' ? 'code' : 'pver'] = value;
        }
        if (value === undefined) rows.delete(id); else rows.set(id, { key, value, size });
        return structuredClone(key);
      }
      function write(value, key, add) {
        const copy = structuredClone(value);
        const primary = keyPath == null ? structuredClone(key) : read(copy, keyPath);
        return request(() => change(primary, copy, add));
      }
      function reader(index) {
        const select = query => {
          const result = [];
          for (const row of rows.values()) {
            const key = index ? read(row.value, index.keyPath) : row.key;
            if (type(key) && matches(key, query)) result.push({ key, primaryKey: row.key, value: row.value });
          }
          return result.sort((a, b) => cmp(a.key, b.key) || cmp(a.primaryKey, b.primaryKey));
        };
        const cursor = (query, direction, keysOnly) => {
          let pending;
          function next(req) {
            if (!pending) {
              pending = select(query);
              if (direction === 'prev') pending.reverse();
            }
            const row = pending.shift(); if (!row) return null;
            const item = structuredClone(row);
            if (keysOnly) delete item.value;
            return Object.assign(item, { continue: () => request(next, req),
              delete: () => request(() => { change(row.primaryKey); }),
              update: value => write(value, row.primaryKey, false) });
          }
          return request(next);
        };
        return { get: query => request(() => {
          if (!index && observed && (query === '__panel' || query === '__pver')) {
            return new Promise(resolve => {
              const id = ++sequence;
              pending.set(id, reply => { observed.set(name, reply.observed); resolve(reply.value); });
              assetPort.postMessage({ id, db: data.name, version: data.version, table: name, key: query, observed: observed.get(name) });
            });
          }
          return structuredClone(select(query)[0]?.value);
        }),
          getKey: query => request(() => structuredClone(select(query)[0]?.primaryKey)),
          getAll: (query, limit) => request(() => structuredClone(select(query).slice(0, limit).map(row => row.value))),
          getAllKeys: (query, limit) => request(() => structuredClone(select(query).slice(0, limit).map(row => row.primaryKey))),
          count: query => request(() => select(query).length),
          openCursor: (query, dir) => cursor(query, dir, false), openKeyCursor: (query, dir) => cursor(query, dir, true) };
      }
      return { ...reader(), name, keyPath, transaction: tx, get indexNames() { return names(indexes); },
        createIndex(label, path, options = {}) {
          if (mode !== 'versionchange' || !active) fail('InvalidStateError');
          if (indexes.has(label)) fail('ConstraintError');
          indexes.set(label, { keyPath: path, unique: options.unique });
          return this.index(label);
        },
        index(label) { if (!indexes.has(label)) fail('NotFoundError'); return reader(indexes.get(label)); },
        add: (value, key) => write(value, key, true), put: (value, key) => write(value, key, false),
        delete: key => request(() => { change(key); }), clear: () => request(() => { for (const { key } of rows.values()) change(key); }) };
    };
    data.queue.push(schedule); schedule();
    return tx;
  }
  const factory = { cmp, open(name, version) {
    name = String(name);
    const req = new EventTarget();
    setTimeout(() => {
      let data = databases.get(name);
      if (!data) { data = { name, version: 0, stores: new Map(), queue: [], bytes: 0 }; databases.set(name, data); }
      const oldVersion = data.version, next = version ?? (oldVersion || 1);
      let closed = false;
      try {
        if (next < oldVersion) fail('VersionError');
        req.result = { name, version: next, get objectStoreNames() { return names(data.stores); },
          createObjectStore(label, { keyPath = null } = {}) {
            if (!req.transaction) fail('InvalidStateError');
            if (data.stores.has(label)) fail('ConstraintError');
            data.stores.set(label, { keyPath, indexes: new Map(), rows: new Map() });
            return req.transaction.objectStore(label);
          },
          transaction(stores, mode = 'readonly') {
            if (closed) fail('InvalidStateError');
            const scope = [stores].flat();
            if (scope.some(key => !data.stores.has(key))) fail('NotFoundError');
            if (!['readonly', 'readwrite'].includes(mode)) fail('InvalidAccessError');
            return transaction(data, scope, mode);
          }, close() { closed = true; } };
        if (next > oldVersion) {
          const before = structuredClone(data.stores);
          req.transaction = transaction(data, [], 'versionchange');
          req.transaction.addEventListener('abort', () => {
            data.version = oldVersion; data.stores = before; req.error = req.transaction.error; req.transaction = null; event(req, 'error');
          });
          req.transaction.addEventListener('complete', () => { req.transaction = null; event(req, 'success'); });
          data.version = next;
          event(req, 'upgradeneeded', { oldVersion, newVersion: next });
        } else event(req, 'success');
      } catch (error) {
        if (req.transaction) req.transaction.abort(); else { req.error = error; event(req, 'error'); }
      }
    }, 0);
    return req;
  } };
  Object.defineProperty(window, 'indexedDB', { value: factory });
}

/** Blob URLs stay in the issuing guest. In default high-compat sandbox mode,
 *  in-frame JS/HTML/CSS loaders are also permitted inside the opaque no-credentials iframe. */
export function installPanelBlobUrls(highCompat = false) {
  if (typeof URL.createObjectURL !== 'function' || typeof URL.revokeObjectURL !== 'function') return;
  const issued = new Set();
  const create = URL.createObjectURL.bind(URL), revoke = URL.revokeObjectURL.bind(URL);
  const allowedPattern = highCompat
    ? /^(?:image\/(?:png|webp|jpeg|gif|avif)|audio\/[\w.+-]+|video\/(?:webm|mp4)|application\/(?:json|javascript|ecmascript)|text\/(?:plain|javascript|html|css))(?:;|$)/i
    : /^(?:image\/(?:png|webp|jpeg|gif|avif)|audio\/[\w.+-]+|video\/(?:webm|mp4)|application\/json|text\/plain)(?:;|$)/i;
  URL.createObjectURL = blob => {
    if (!(blob instanceof Blob) || !allowedPattern.test(blob.type) || blob.size > 16 * 1024 * 1024)
      throw new DOMException(highCompat ? '限本地图片、音视频、文本、JSON 或帧内脚本样式' : '限本地图片、音视频、纯文本或 JSON', 'NotSupportedError');
    const url = create(blob); issued.add(url); return url;
  };
  URL.revokeObjectURL = url => { if (issued.delete(url)) revoke(url); };
  addEventListener('pagehide', () => { for (const url of issued) revoke(url); issued.clear(); }, { once: true });
}

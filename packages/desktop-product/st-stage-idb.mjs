// Serialized into an opaque document. Only the closure has the request port.
export function installStageIdb(send, { key, value, label, extract, fail, generatedPath, readValue, indexKey }, onQuota) {
  const names = items => Object.assign(items.map(x => x.name), { contains(name) { return this.includes(name); } });
  const find = (items, name) => items.find(x => x.name === name) ?? fail('NotFoundError');
  const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  async function pack(blobs) {
    const files = [];
    for (const { path, blob } of blobs) {
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let data = '';
      // Bounded multiples of three keep padding in the last chunk only.
      const chunk = 3 * 8192;
      for (let i = 0; i < bytes.length; i += chunk)
        data += btoa(String.fromCharCode(...bytes.subarray(i, i + chunk)));
      files.push([path, blob.type, data]);
    }
    return files;
  }
  const compare = (a, b) => {
    if (typeof a !== typeof b) return (typeof a === 'number' || typeof b === 'object') ? -1 : 1;
    if (!Array.isArray(a)) return a === b ? 0 : a < b ? -1 : 1;
    for (let i = 0; i < Math.min(a.length, b.length); i++) {
      const order = compare(a[i], b[i]);
      if (order) return order;
    }
    return Math.sign(a.length - b.length);
  };
  function emit(target, type, fields) {
    const event = Object.assign(new Event(type), fields);
    target.dispatchEvent(event);
    target['on' + type]?.call(target, event);
  }
  function failure(request, error) {
    request.error = error;
    request.readyState = 'done';
    emit(request, 'error');
  }
  let tail = Promise.resolve();
  function serial(task) { tail = tail.then(task, task); }
  function transaction(db, schema, selected, mode, upgrade) {
    const jobs = [], tx = Object.assign(new EventTarget(), { db, mode, error: null });
    let active = true, abort = false, image, quotaFailure;
    function check(write) {
      if (!active || abort) fail('TransactionInactiveError');
      if (write && mode === 'readonly') fail('ReadOnlyError');
    }
    tx.abort = () => { check(); abort = true; };
    function enqueue(run, request = Object.assign(new EventTarget(), { transaction: tx, readyState: 'pending' })) {
      check();
      jobs.push({ run, request });
      return request;
    }
    function objectStore(name) {
      check();
      if (mode !== 'versionchange' && !selected.includes(name)) fail('NotFoundError');
      const meta = find(schema.stores, name);
      const store = () => find(image.stores, name);
      function write(add, item, explicit) {
        check(true);
        const blobs = [];
        let data;
        try { data = value(item, blobs); }
        catch (error) {
          // A caught size error must not commit just the removal of the old
          // item, or signal a successful save for an empty transaction.
          if (error?.name === 'QuotaExceededError') quotaFailure = error;
          throw error;
        }
        if (meta.keyPath !== null && explicit !== undefined) fail();
        const input = meta.keyPath === null ? explicit : extract(data, meta.keyPath);
        const generate = input === undefined && meta.nextKey !== undefined;
        const provided = generate ? undefined : structuredClone(key(input));
        return enqueue(async () => {
          const target = store(), { rows } = target;
          const id = generate ? target.nextKey : provided;
          if (generate) {
            if (!Number.isSafeInteger(id)) fail('ConstraintError');
            if (meta.keyPath !== null) {
              const fields = meta.keyPath.split('.');
              let node = data;
              const last = fields.pop();
              for (const field of fields) {
                if (!node || typeof node !== 'object' || Array.isArray(node)) fail();
                if (!Object.hasOwn(node, field)) node[field] = {};
                node = node[field];
              }
              if (!node || typeof node !== 'object' || Array.isArray(node)) fail();
              node[last] = id;
            }
          }
          if (typeof id === 'number' && id >= target.nextKey) target.nextKey = Math.min(2 ** 53, Math.floor(id) + 1);
          const at = rows.findIndex(([k]) => equal(k, id));
          if (add && at >= 0) fail('ConstraintError');
          const row = [id, data];
          if (blobs.length) row.push(await pack(blobs));
          for (const index of meta.indexes) {
            if (!index.unique) continue;
            const field = indexKey(row, index.keyPath);
            if (field === undefined) continue;
            if (rows.some((other, i) => i !== at && equal(indexKey(other, index.keyPath), field))) fail('ConstraintError');
          }
          rows[at < 0 ? rows.length : at] = row;
          return structuredClone(id);
        });
      }
      function remove(query) {
        check(true);
        const matches = filter(query, true);
        return enqueue(() => { store().rows = store().rows.filter(([k]) => !matches(k)); });
      }
      function filter(query, required = false) {
        if (!required && query == null) return () => true;
        if (query instanceof IDBKeyRange) return k => query.includes(k);
        const test = structuredClone(key(query));
        return k => equal(k, test);
      }
      function reader(index) {
        function matching(query, required) {
          const matches = filter(query, required);
          return () => {
            const result = [];
            for (const pair of store().rows) {
              const primaryKey = pair[0];
              const field = index ? indexKey(pair, index.keyPath) : primaryKey;
              if (field === undefined) continue;
              if (matches(field)) result.push({ key: field, primaryKey, pair });
            }
            return result.sort((a, b) => compare(a.key, b.key) || compare(a.primaryKey, b.primaryKey));
          };
        }
        function query(range, field, all, count) {
          const rows = matching(range, !all);
          const copy = row => field === 'value' ? readValue(row.pair) : structuredClone(row[field]);
          return enqueue(() => {
            const selected = rows();
            if (all) return selected.slice(0, count).map(copy);
            return selected.length ? copy(selected[0]) : undefined;
          });
        }
        function cursor(range, direction = 'next', keys = false) {
          if (!['prev', 'next'].includes(direction)) fail('NotSupportedError');
          const list = matching(range);
          let rows, position = 0;
          function next() {
            if (!rows) rows = direction === 'prev' ? list().reverse() : list();
            if (position >= rows.length) return null;
            const { key, primaryKey, pair } = rows[position++];
            const row = structuredClone({ key, primaryKey });
            if (!keys) row.value = readValue(pair);
            let moved = false;
            return Object.assign(row, { direction, delete: () => remove(row.primaryKey), continue() {
              if (moved || arguments.length) fail('InvalidStateError');
              moved = true;
              enqueue(next, request);
            } });
          }
          const request = enqueue(next);
          return request;
        }
        return {
          get: q => query(q, 'value'), getKey: q => query(q, 'primaryKey'),
          getAll: (q, n) => query(q, 'value', true, n), getAllKeys: (q, n) => query(q, 'primaryKey', true, n),
          count(q) { const rows = matching(q); return enqueue(() => rows().length); },
          openCursor: cursor, openKeyCursor: (q, d) => cursor(q, d, true),
        };
      }
      return { ...reader(), name, transaction: tx, keyPath: meta.keyPath, autoIncrement: meta.nextKey !== undefined,
        add: (v, k) => write(true, v, k), put: (v, k) => write(false, v, k), delete: remove,
        clear() { check(true); return enqueue(() => { store().rows = []; }); },
        get indexNames() { return names(meta.indexes); },
        index: id => reader(find(meta.indexes, id)),
        createIndex(id, keyPath, options = {}) {
          check(true);
          if (!upgrade || options.multiEntry) fail('NotSupportedError');
          if (names(meta.indexes).contains(id)) fail('ConstraintError');
          meta.indexes.push({ name: label(id), keyPath, unique: !!options.unique });
          return reader(meta.indexes.at(-1));
        },
      };
    }
    tx.objectStore = objectStore;
    async function run() {
      try {
        const snapshot = upgrade ?? await send({ op: 'read', name: db.name });
        image = snapshot.image;
        if (image.version !== db.version) fail('VersionError');
        if (upgrade) upgrade.start(tx);
        // Requests enqueued by success callbacks (including promise continuations)
        // still belong to this transaction. Never replay callbacks after a CAS loss.
        do {
          if (abort) fail('AbortError');
          const job = jobs.shift();
          if (job) {
            const { request, run } = job;
            try {
              const result = run();
              request.result = result instanceof Promise ? await result : result;
              if (abort) fail('AbortError');
            } catch (error) { failure(request, error); throw error; }
            request.readyState = 'done';
            emit(request, 'success');
          }
          await Promise.resolve();
        } while (jobs.length);
        active = false;
        if (abort) fail('AbortError');
        if (quotaFailure) throw quotaFailure;
        if (mode !== 'readonly') await send({ op: 'commit', name: db.name, image, stamp: snapshot.stamp });
      } catch (error) {
        active = false;
        tx.error = error;
        if (onQuota && (quotaFailure || error?.name === 'QuotaExceededError')) queueMicrotask(onQuota);
        for (const { request } of jobs) failure(request, new DOMException('AbortError', 'AbortError'));
        emit(tx, 'error');
        emit(tx, 'abort');
        if (upgrade) throw error;
        return;
      }
      emit(tx, 'complete');
    }
    if (upgrade) return run();
    serial(run);
    return tx;
  }
  function open(name, version) {
    label(name);
    if (version !== undefined && (!Number.isSafeInteger(version) || version < 1)) fail('VersionError');
    const request = Object.assign(new EventTarget(), { readyState: 'pending', transaction: null });
    serial(async () => {
      try {
        const snapshot = await send({ op: 'read', name });
        const schema = snapshot.image, oldVersion = schema.version;
        version ??= oldVersion || 1;
        if (oldVersion > version) fail('VersionError');
        let closed = false;
        const db = request.result = Object.assign(new EventTarget(), { name, version,
          close() { closed = true; },
          createObjectStore(id, { keyPath = null, autoIncrement } = {}) {
            if (!request.transaction) fail('InvalidStateError');
            if (autoIncrement) generatedPath(keyPath);
            if (names(schema.stores).contains(id)) fail('ConstraintError');
            schema.stores.push({ name: label(id), keyPath, indexes: [], rows: [], ...(autoIncrement ? { nextKey: 1 } : {}) });
            return request.transaction.objectStore(id);
          },
          transaction(stores, mode = 'readonly') {
            if (closed || request.transaction) fail('InvalidStateError');
            if (!['readonly', 'readwrite'].includes(mode)) fail('NotSupportedError');
            const selected = [stores].flat();
            for (const id of selected) find(schema.stores, id);
            return transaction(db, schema, selected, mode);
          },
        });
        Object.defineProperty(db, 'objectStoreNames', { get: () => names(schema.stores) });
        if (oldVersion < version) {
          schema.version = version;
          snapshot.start = tx => {
            request.transaction = tx;
            emit(request, 'upgradeneeded', { oldVersion, newVersion: version });
          };
          await transaction(db, schema, [], 'versionchange', snapshot);
          request.transaction = null;
        }
        for (const store of schema.stores) store.rows = [];
      } catch (error) { failure(request, error); return; }
      request.readyState = 'done';
      emit(request, 'success');
    });
    return request;
  }
  Object.defineProperty(window, 'indexedDB', { value: Object.freeze({ open, cmp: (a, b) => compare(key(a), key(b)) }) });
}

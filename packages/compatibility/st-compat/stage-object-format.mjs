// Also serialized into the guest. Revalidate all data at the host boundary.
export function stageTypes() {
  function fail(name = 'DataError') { throw new DOMException(name, name); }
  function label(x) {
    if (typeof x !== 'string' || !x.length || x.length > 256 || x.includes('\0') || !x.isWellFormed()) fail();
    return x;
  }
  function key(x, depth = 0) {
    if (Number.isFinite(x) || typeof x === 'string' && x.length <= 1024) return x;
    if (!Array.isArray(x) || !x.length || x.length > 16 || depth >= 4) fail();
    for (const part of x) key(part, depth + 1);
    if (JSON.stringify(x).length > 4096) fail();
    return x;
  }
  const valueLimit = 4 * 1024 * 1024;
  const byteSize = x => new TextEncoder().encode(JSON.stringify(x)).length;
  function value(x, blobs) {
    let count = 0, bytes = 0;
    const path = [];
    function visit(item, depth) {
      if (++count > 100000 || depth > 48) fail('DataCloneError');
      if (item === null || typeof item === 'boolean' || typeof item === 'string' || Number.isFinite(item)) return item;
      // Only the guest captures a binary value. Host input must already be JSON.
      if (blobs && item instanceof Blob && Object.getPrototypeOf(item) === Blob.prototype) {
        const blob = structuredClone(item);
        // [value,[attachment,...]] adds five bytes for the first attachment,
        // then a comma per additional one. The value includes null placeholders.
        bytes += (blobs.length ? 1 : 5) + 4 * Math.ceil(blob.size / 3) + byteSize([path, blob.type, '']);
        if (bytes > valueLimit) fail('QuotaExceededError');
        blobs.push({ path: path.slice(), blob });
        return null;
      }
      if (typeof item !== 'object' || (!Array.isArray(item) && ![null, Object.prototype].includes(Object.getPrototypeOf(item)))) fail('DataCloneError');
      const fields = Object.keys(item), array = Array.isArray(item);
      if (array && (item.length !== fields.length || fields.some((field, i) => field !== String(i)))) fail('DataCloneError');
      // Snapshot the input once, before any asynchronous blob read. A second
      // pass over an author getter could read a different value or attachment.
      const copy = blobs ? (array ? [] : Object.create(null)) : item;
      for (const field of fields) {
        path.push(field);
        const child = visit(item[field], depth + 1);
        if (blobs) copy[field] = child;
        path.pop();
      }
      return copy;
    }
    const data = visit(x, 0);
    if (bytes + byteSize(data) > valueLimit) fail('QuotaExceededError');
    return data;
  }
  function slot(row, path) {
    if (!Array.isArray(path) || path.length > 48) fail();
    let node = row, field = 1;
    for (const name of path) {
      node = node[field];
      if (typeof name !== 'string' || !node || typeof node !== 'object' || !Object.hasOwn(node, name)) fail();
      field = name;
    }
    return { node, field };
  }
  function readValue(row, validateOnly = false) {
    if (row.length === 2) return structuredClone(row[1]);
    const files = row[2];
    if (row.length !== 3 || !Array.isArray(files) || !files.length) fail();
    if (byteSize([row[1], files]) > valueLimit) fail('QuotaExceededError');
    const copy = [row[0], structuredClone(row[1])];
    for (const file of files) {
      if (!Array.isArray(file) || file.length !== 3) fail();
      const [path, type, data] = file, { node, field } = slot(copy, path);
      if (node[field] !== null || typeof type !== 'string' || /[^ -~]|[A-Z]/.test(type) || typeof data !== 'string') fail();
      let bytes;
      try { bytes = atob(data); } catch { fail(); }
      if (btoa(bytes) !== data) fail();
      // Filling a slot consumes it, including the root. Never touch the wire image.
      if (validateOnly) node[field] = true;
      else {
        const raw = new Uint8Array(bytes.length);
        for (let i = 0; i < raw.length; i++) raw[i] = bytes.charCodeAt(i);
        node[field] = new Blob([raw], { type });
      }
    }
    return copy[1];
  }
  function extract(obj, path) {
    if (Array.isArray(path)) return path.map(part => extract(obj, part));
    return path.split('.').reduce((v, k) => v != null && Object.hasOwn(v, k) ? v[k] : undefined, obj);
  }
  function indexKey(row, path) {
    const raw = extract(row[1], path);
    if (Array.isArray(raw) && raw.includes(undefined)) return;
    // Skip an indexed blob, not unrelated JSON fields on the same row.
    if (row.length === 3) {
      const binary = (name, value) => {
        if (value !== null) return false;
        const fields = name.split('.');
        return row[2].some(([slot]) => slot.length === fields.length && slot.every((s, i) => s === fields[i]));
      };
      if (Array.isArray(path) ? path.some((name, i) => binary(name, raw[i])) : binary(path, raw)) return;
    }
    return raw;
  }
  function generatedPath(path) {
    if (path === null) return;
    if (typeof path !== 'string' || label(path).split('.').some(k => !k || ['__proto__', 'constructor', 'prototype'].includes(k))) fail();
  }
  return { fail, label, key, value, extract, generatedPath, readValue, indexKey };
}

const { fail, label, key, value, extract, generatedPath, readValue, indexKey } = stageTypes();
const quota = () => fail('QuotaExceededError');
export function validateStageImage(image) {
  function path(x) {
    if (!Array.isArray(x)) return label(x);
    if (!x.length || x.length > 16) fail();
    x.forEach(label);
  }
  function names(items) {
    if (!Array.isArray(items)) fail();
    if (items.length > 16) quota();
    if (new Set(items.map(item => label(item.name))).size !== items.length) fail();
  }
  if (!Number.isSafeInteger(image.version) || image.version < 1) fail();
  names(image.stores);
  let rows = 0;
  for (const store of image.stores) {
    if (store.keyPath !== null) path(store.keyPath);
    if (Object.hasOwn(store, 'nextKey')) {
      generatedPath(store.keyPath);
      if (!Number.isInteger(store.nextKey) || store.nextKey < 1 || store.nextKey > 2 ** 53) fail();
    }
    names(store.indexes);
    if (!Array.isArray(store.rows)) fail();
    rows += store.rows.length;
    if (rows > 4096) quota();
    const primary = new Set(), unique = new Map();
    for (const index of store.indexes) {
      path(index.keyPath);
      if (typeof index.unique !== 'boolean') fail();
      if (index.unique) unique.set(index, new Set());
    }
    for (const pair of store.rows) {
      if (!Array.isArray(pair) || ![2, 3].includes(pair.length)) fail();
      const id = JSON.stringify(key(pair[0])), data = value(pair[1]);
      if (pair.length === 3) readValue(pair, true);
      if (primary.has(id) || store.keyPath !== null && JSON.stringify(key(extract(data, store.keyPath))) !== id) fail();
      if (typeof pair[0] === 'number' && pair[0] >= store.nextKey && store.nextKey !== 2 ** 53) fail();
      primary.add(id);
      for (const [index, seen] of unique) {
        const raw = indexKey(pair, index.keyPath);
        if (raw === undefined) continue;
        const indexed = JSON.stringify(key(raw));
        if (seen.has(indexed)) fail('ConstraintError');
        seen.add(indexed);
      }
    }
  }
  return rows;
}

export const stageTable = 'CREATE TABLE IF NOT EXISTS objects(owner TEXT, name TEXT, stamp TEXT, rows INTEGER, body TEXT, PRIMARY KEY(owner,name))';
export function stageOwner(scope) {
  const parts = ['workspaceId', 'runtimeId', 'workId', 'sessionId', 'branchId'].map(k => scope[k]);
  if (parts.some(part => typeof part !== 'string' || !part)) fail('InvalidStateError');
  return JSON.stringify(parts);
}

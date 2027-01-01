import { isDeepStrictEqual } from 'node:util';
import { stageStorage, stageTypes } from './st-stage-storage.mjs';

const { fail } = stageTypes();
export const frameDatabase = 'rph:frame-local-storage:v1';

function records(image) {
  if (!image) return [];
  const [store] = image.stores;
  if (image.version !== 1 || image.stores.length !== 1 || store.name !== 'entries' || store.keyPath !== null ||
      store.indexes.length || store.nextKey !== undefined) fail();
  return store.rows;
}

function checkPage(rows) {
  if (!Array.isArray(rows)) fail();
  for (const pair of rows) {
    if (!Array.isArray(pair) || pair.length !== 2 || typeof pair[0] !== 'string' || pair[0].length > 1024 ||
        typeof pair[1] !== 'string') fail();
  }
  const values = new Map(rows);
  if (values.size !== rows.length) fail();
  if (values.size > 64 || Buffer.byteLength(JSON.stringify(rows)) > 256 * 1024) fail('QuotaExceededError');
  return values;
}

// A lease sees only one panel source. Keep one row per subdocument, not one
// SQLite database per frame. Existing standalone applications keep their layout.
export function openWebSession(scope, frame, scriptAppId) {
  const name = frame ? frameDatabase : scriptAppId ? 'rph:script-local-storage:v1:' + scriptAppId : 'rph:panel-local-storage:v1';
  const pageKey = (index, layer) => {
    if (!Number.isSafeInteger(index) || index < 0 || !['frame', 'nested'].includes(layer) ||
        (frame?.kind !== 'group' && (index !== 0 || layer !== 'frame'))) fail();
    return layer + ':' + index;
  };
  let stamp, seen;
  return (path, request, check) => {
    if (request.op === 'read') {
      if (seen) fail('InvalidStateError');
      const saved = stageStorage(path, scope, { op: 'read', name }, check);
      const rows = records(saved.stamp === null ? undefined : saved.image);
      const pages = frame ? rows.filter(([key]) => Array.isArray(key) && isDeepStrictEqual(key[0], frame.source))
        .map(([[, layer, index], rows]) => ({ layer, index, rows })) : [{ layer: 'frame', index: 0, rows }];
      seen = new Map(pages.map(({ index, layer, rows }) => [pageKey(index, layer), checkPage(rows)]));
      stamp = saved.stamp;
      return { stamp, pages };
    }
    if (!seen || request.op !== 'commit' || request.stamp !== stamp) fail('AbortError');
    const { index, layer, clear, edits } = request;
    const id = pageKey(index, layer), base = seen.get(id) ?? new Map();
    if (typeof clear !== 'boolean' || !Array.isArray(edits)) fail();
    const next = clear ? new Map() : new Map(base);
    const receipt = stageStorage(path, scope, { op: 'commit', name }, check, image => {
      const rows = records(image), key = frame && [frame.source, layer, index];
      const position = frame ? rows.findIndex(([k]) => isDeepStrictEqual(k, key)) : -1;
      const current = checkPage(frame ? rows[position]?.[1] ?? [] : rows);
      if (clear) {
        if (!isDeepStrictEqual(current, base)) fail('AbortError');
        current.clear();
      }
      for (const pair of edits) {
        if (!Array.isArray(pair) || pair.length !== 2) fail();
        const [k, value] = pair;
        if (typeof k !== 'string' || k.length > 1024 || (typeof value !== 'string' && value !== null)) fail();
        if (!clear && current.get(k) !== base.get(k)) fail('AbortError');
        if (value === null) { current.delete(k); next.delete(k); }
        else { current.set(k, value); next.set(k, value); }
      }
      const items = [...current];
      checkPage(items);
      if (frame) {
        if (position !== -1) rows.splice(position, 1);
        if (items.length) rows.push([key, items]);
      }
      return { version: 1, stores: [{ name: 'entries', keyPath: null, indexes: [], rows: frame ? rows : items }] };
    });
    // A successful merge does not make unseen keys visible to this old page.
    seen.set(id, next);
    stamp = receipt.stamp;
    return receipt;
  };
}

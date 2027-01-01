import { openSqlite } from '../storage-port/sqlite-file.mjs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { checkedPath } from './rph-0.2-real-host-files.mjs';

import { stageTypes, stageOwner, stageTable, validateStageImage } from '../compatibility/st-compat/stage-object-format.mjs';
export { stageTypes };
const { fail, label } = stageTypes();

// No disk handle survives a call. All sidecars are host-owned too.
export async function stageStoragePath(dataRoot) {
  const path = join(dataRoot, 'native', 'stage-objects.sqlite');
  for (const suffix of ['', '-journal', '-wal', '-shm']) await checkedPath(path + suffix);
  return path;
}

export function stageStorage(path, scope, request, check, merge) {
  const owner = stageOwner(scope), name = label(request.name);
  if (!['read', 'commit'].includes(request.op)) fail();
  check();
  const db = openSqlite(path);
  try {
    db.exec(stageTable);
    if (request.op === 'read') {
      const row = db.prepare('SELECT stamp,body FROM objects WHERE owner=? AND name=?').get(owner, name);
      return row ? { stamp: row.stamp, image: JSON.parse(row.body) } : { stamp: null, image: { version: 0, stores: [] } };
    }
    db.exec('BEGIN IMMEDIATE');
    const old = db.prepare('SELECT stamp,body FROM objects WHERE owner=? AND name=?').get(owner, name);
    if (!merge && (old?.stamp ?? null) !== request.stamp) fail('AbortError');
    const previous = old && JSON.parse(old.body);
    // Only the host's Web Storage adapter may apply a checked per-key change.
    // Ordinary IndexedDB commits always compare the full database stamp.
    const image = merge ? merge(previous) : request.image;
    const body = JSON.stringify(image), rows = validateStageImage(image);
    if (previous) for (const prior of previous.stores) {
      if (prior.nextKey === undefined) continue;
      const next = image.stores.find(store => store.name === prior.name);
      if (!next || next.nextKey === undefined || next.nextKey < prior.nextKey || next.keyPath !== prior.keyPath) fail();
    }
    const usage = db.prepare('SELECT count(*) AS n,total(rows) AS rows,total(length(CAST(body AS BLOB))) AS bytes FROM objects WHERE owner=? AND name<>?').get(owner, name);
    if (usage.n >= 8 || usage.rows + rows > 4096 || usage.bytes + Buffer.byteLength(body) > 16 * 1024 * 1024) fail('QuotaExceededError');
    const stamp = randomUUID();
    check();
    db.prepare('INSERT OR REPLACE INTO objects VALUES (?,?,?,?,?)').run(owner, name, stamp, rows, body);
    db.exec('COMMIT');
    return { stamp };
  } finally { db.close(); }
}

import { statSync } from 'node:fs';
import { fileHash, pathAt } from '../archive-transfer/bundle.mjs';
import { stFilename } from '../compatibility/portable-st-native.mjs';

// Only used at read-only discovery boundaries. Never turn a failed write into success.
export function unreadableStIndex(error) {
  return error.code === 'TRANSFER_SCHEMA' || error.code === 'ERR_SQLITE_ERROR' &&
    [1, 11, 26].includes(error.errcode & 255); // schema mismatch, corrupt or not a database
}

// The tuple must cover the same three inputs as stPlaySourceVersion. Fingerprint
// when binding an original, adopting, verifying a restore or relocating, never on the turn hot path.
export function stSourceReceipts({ charactersRoot, persistenceRoot, workId }) {
  const imported = /^import-([a-f0-9-]{36})\.png$/.exec(stFilename(workId));
  const native = pathAt(charactersRoot, workId);
  const retained = imported && pathAt(persistenceRoot, 'card-imports/' + imported[1] + '/draft.json');
  const published = pathAt(persistenceRoot, 'workshop/cards/' + workId + '/working-copy.json');
  return JSON.stringify([fileHash(native), retained && fileHash(retained),
    statSync(published, { throwIfNoEntry: false }) ? fileHash(published) : null]);
}

export function recordStSource(db, workId, origin, receipts) {
  db.exec(`CREATE TABLE IF NOT EXISTS definition_sources (
    workId TEXT PRIMARY KEY, origin TEXT NOT NULL, receipts TEXT NOT NULL)`);
  db.prepare('INSERT OR REPLACE INTO definition_sources (workId, origin, receipts) VALUES (?, ?, ?)')
    .run(workId, origin, receipts);
}

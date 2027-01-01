// Used by the native desktop menu as well as the offline writer. No renderer inputs.
import { randomUUID } from 'node:crypto';
import { lstatSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';

const uuid = value => typeof value === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(value);
function fail(code) { throw Object.assign(Error(code), { code }); }

function desktopFile(root) {
  if (!isAbsolute(root) || resolve(root) === dirname(resolve(root))) fail('TRANSFER_PATH');
  for (let dir = resolve(root);; dir = dirname(dir)) {
    if (!lstatSync(dir).isDirectory()) fail('TRANSFER_PATH');
    if (dir === dirname(dir)) break;
  }
  const file = join(root, '.archive-maintenance.json');
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (stat && (!stat.isFile() || stat.nlink !== 1)) fail('TRANSFER_PATH');
  return file;
}

export function desktopSnapshot(root) {
  try {
    const file = desktopFile(root);
    if (lstatSync(file).size > 4096) return null;
    const receipt = JSON.parse(readFileSync(file, 'utf8'));
    if (receipt.state !== 'committed' || !uuid(receipt.jobId) || !uuid(receipt.snapshotId) ||
        !['restoreLibrary', 'importSession'].includes(receipt.method)) return null;
    const base = join(root, '.archive-rescue'), dir = join(base, receipt.snapshotId);
    if (!lstatSync(base).isDirectory() || !lstatSync(dir).isDirectory()) return null;
    const manifest = lstatSync(join(dir, 'manifest.json'));
    if (manifest.isFile() && manifest.nlink === 1) return receipt.snapshotId;
  } catch { /* A damaged or absent reference grants no undo. */ }
  return null;
}

export function desktopPublication(root, method, snapshotId) {
  if (method !== 'rollbackSnapshot') desktopFile(root);
  const jobId = randomUUID();
  const assertUndo = () => {
    if (!uuid(snapshotId) || desktopSnapshot(root) !== snapshotId) fail('TRANSFER_STALE');
  };
  return publication(() => desktopFile(root), join(root, '.archive-' + jobId + '.tmp'), jobId, method,
    method === 'rollbackSnapshot' ? assertUndo : undefined);
}

export function androidPublication(root, dir, jobId, method, undoId) {
  const file = join(root, 'maintenance.json');
  const assertUndo = () => {
    let last;
    try { last = JSON.parse(readFileSync(file, 'utf8')); }
    catch { fail('TRANSFER_STALE'); }
    if (last?.state !== 'committed' || last.snapshotId !== undoId) fail('TRANSFER_STALE');
  };
  return publication(() => file, join(dir, 'receipt.tmp'), jobId, method, undoId ? assertUndo : undefined);
}

// Both notifications run synchronously under the same offline data-root lock.
function publication(destination, temp, jobId, method, assertUndo) {
  assertUndo?.();
  return (snapshotId, committed) => {
    if (!committed) assertUndo?.();
    const record = { jobId, state: committed ? 'committed' : 'pending', method,
      snapshotId: committed && !assertUndo ? snapshotId : null };
    try {
      const file = destination();
      writeFileSync(temp, JSON.stringify(record), { flag: 'wx', mode: 0o600, flush: true });
      renameSync(temp, file);
    } catch (error) {
      if (committed) fail('TRANSFER_RECEIPT_UNKNOWN');
      throw error;
    }
  };
}

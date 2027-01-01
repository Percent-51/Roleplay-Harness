/**
 * Shared client-side persistence & cross-restart reconciliation for idempotent
 * write operationIds (cardUpgrade / workshopSkills / localPlugins).
 * Strictly client-side clue storage; host ledger remains authoritative.
 */

const STORAGE_KEY = 'rph.pendingOps.v1';
const MAX_CLUES = 40;

function resolveStorage(storage) {
  if (storage && typeof storage.getItem === 'function') return storage;
  try { return globalThis.localStorage || null; } catch { return null; }
}

function readAll(storage) {
  const store = resolveStorage(storage);
  if (!store) return {};
  try {
    const raw = store.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function writeAll(map, storage) {
  const store = resolveStorage(storage);
  if (!store) return false;
  try {
    const entries = Object.entries(map || {})
      .filter(([, v]) => v && typeof v === 'object' && typeof v.operationId === 'string')
      .sort((a, b) => Number(b[1].updatedAt || 0) - Number(a[1].updatedAt || 0))
      .slice(0, MAX_CLUES);
    store.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(entries)));
    return true;
  } catch {
    return false;
  }
}

export function createOperationId(prefix = 'op') {
  const clean = String(prefix || 'op').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 16) || 'op';
  if (globalThis.crypto?.randomUUID) {
    return `${clean}_${globalThis.crypto.randomUUID()}`;
  }
  return `${clean}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export function savePendingOperation(key, record, { storage } = {}) {
  const k = String(key || '').trim();
  if (!k || !record?.operationId) return null;
  const map = readAll(storage);
  const entry = {
    operationId: String(record.operationId),
    kind: String(record.kind || ''),
    scope: record.scope || null,
    meta: record.meta || null,
    updatedAt: Date.now()
  };
  map[k] = entry;
  writeAll(map, storage);
  return entry;
}

export function loadPendingOperation(key, { storage } = {}) {
  const k = String(key || '').trim();
  if (!k) return null;
  const map = readAll(storage);
  return map[k] || null;
}

export function clearPendingOperation(key, operationId = '', { storage } = {}) {
  const k = String(key || '').trim();
  if (!k) return false;
  const map = readAll(storage);
  const existing = map[k];
  if (!existing) return false;
  if (operationId && existing.operationId !== operationId) return false;
  delete map[k];
  return writeAll(map, storage);
}

export function isUncertainReceiptError(error) {
  if (!error) return false;
  const code = String(error.code || '').toUpperCase();
  if (error.unknown === true) return true;
  return [
    'RPH_02_NO_RECEIPT',
    'OPERATION_UNKNOWN',
    'REQUEST_OUTCOME_UNKNOWN',
    'TOOL_OUTCOME_UNKNOWN',
    'TIMEOUT',
    'NETWORK_ERROR',
    'RUNTIME_TRANSPORT_ERROR',
    'INVALID_HTTP_REPLY',
    'INVALID_RUNTIME_REPLY'
  ].includes(code);
}

export async function reconcilePendingOperation({ key, operationId, readOperation, storage } = {}) {
  const opId = String(operationId || loadPendingOperation(key, { storage })?.operationId || '').trim();
  if (!opId || typeof readOperation !== 'function') {
    return { status: 'none', operationId: opId, receipt: null };
  }
  try {
    const receipt = await readOperation(opId);
    const st = String(receipt?.state || receipt?.status || '').toLowerCase();
    if (st === 'completed' || st === 'committed' || receipt?.saved === true || receipt?.adopted === true) {
      if (key) clearPendingOperation(key, opId, { storage });
      return { status: 'completed', operationId: opId, receipt };
    }
    if (st === 'failed' || st === 'rejected' || st === 'aborted' || st === 'cancelled') {
      if (key) clearPendingOperation(key, opId, { storage });
      return { status: 'failed', operationId: opId, receipt };
    }
    if (st === 'pending' || st === 'running' || st === 'accepted') {
      return { status: 'pending', operationId: opId, receipt };
    }
    return { status: 'unknown', operationId: opId, receipt };
  } catch (err) {
    if (String(err?.code || '').toUpperCase() === 'OPERATION_UNKNOWN') {
      return { status: 'unknown', operationId: opId, receipt: null, error: err };
    }
    return { status: 'error', operationId: opId, receipt: null, error: err };
  }
}

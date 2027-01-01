// Shared Workshop manual run recovery, citation receipt, and adopt-gate helpers for Desktop v17 & Mobile v27.
// Strictly aligns with docs/workshop-run-recovery.md and WORKFLOW.md (2026-12-25 G3 handoff).

import { renderSyncDiffRowHtml, summarizeProposalDiff } from './workshop-sync-diff.mjs';

const STORAGE_RUN_PREFIX = 'rph:ws-manual-run:';
const STORAGE_INPUT_PREFIX = 'rph:ws-input-draft:';
const DRAFT_ENVELOPE_TAG = 2;

let storageWriteSeq = 0;

function getPrimaryStorage(customStorage) {
  if (customStorage) return customStorage;
  try {
    return globalThis.localStorage || globalThis.sessionStorage || null;
  } catch {
    return null;
  }
}

function getLegacySessionStorage(customStorage, primary) {
  if (customStorage) return null;
  try {
    const sess = globalThis.sessionStorage || null;
    return sess && sess !== primary ? sess : null;
  } catch {
    return null;
  }
}

function readStorageCandidates(key, customStorage) {
  const candidates = [];
  const primary = getPrimaryStorage(customStorage);
  if (primary) {
    try {
      const val = primary.getItem(key);
      if (val != null) candidates.push({ target: customStorage ? 'custom' : 'primary', raw: val });
    } catch { /* quota or privacy mode */ }
  }
  const legacy = getLegacySessionStorage(customStorage, primary);
  if (legacy) {
    try {
      const legacyVal = legacy.getItem(key);
      if (legacyVal != null) candidates.push({ target: 'session', raw: legacyVal });
    } catch { /* ignore */ }
  }
  return candidates;
}

function nextWriteStamp(maxSeq = 0, maxTs = 0) {
  const now = Date.now();
  storageWriteSeq = Math.max(storageWriteSeq + 1, (Number(maxSeq) || 0) + 1);
  const updatedAt = Math.max(now, (Number(maxTs) || 0) + 1);
  return { seq: storageWriteSeq, updatedAt };
}

function writeStorageWithFallback(key, value, customStorage) {
  const primary = getPrimaryStorage(customStorage);
  let primaryWritten = false;
  if (primary) {
    try {
      primary.setItem(key, value);
      primaryWritten = true;
    } catch { /* quota or privacy mode */ }
  }
  const legacy = getLegacySessionStorage(customStorage, primary);
  if (legacy) {
    if (primaryWritten) {
      try {
        legacy.removeItem(key);
      } catch { /* ignore */ }
      return { saved: true, target: customStorage ? 'custom' : 'primary', fallback: false, persistenceFailed: false };
    }
    try {
      legacy.setItem(key, value);
      // Do NOT remove stale primary copy; newer (updatedAt, seq) in session wins on read.
      return { saved: true, target: 'session', fallback: true, persistenceFailed: false };
    } catch {
      // Preserve both existing stores untouched if fallback also fails.
      return { saved: false, target: 'none', fallback: false, persistenceFailed: true };
    }
  }
  if (primaryWritten) {
    return { saved: true, target: customStorage ? 'custom' : 'primary', fallback: false, persistenceFailed: false };
  }
  return { saved: false, target: 'none', fallback: false, persistenceFailed: true };
}

function parseDraftRecord(raw) {
  if (typeof raw !== 'string') return null;
  if (raw.startsWith('{') && raw.includes('"__rphDraftV"')) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && parsed.__rphDraftV === DRAFT_ENVELOPE_TAG && typeof parsed.text === 'string') {
        return {
          version: DRAFT_ENVELOPE_TAG,
          seq: Number.isFinite(Number(parsed.seq)) ? Number(parsed.seq) : 0,
          updatedAt: Number.isFinite(Number(parsed.updatedAt)) ? Number(parsed.updatedAt) : 0,
          text: parsed.text
        };
      }
    } catch { /* treat as plain legacy string */ }
  }
  return { version: 1, seq: 0, updatedAt: 0, text: raw };
}

function isNewerDraftCandidate(a, b) {
  if (!b) return true;
  if (a.updatedAt !== b.updatedAt) return a.updatedAt > b.updatedAt;
  if (a.seq !== b.seq) return a.seq > b.seq;
  return a.version > b.version;
}

function isActiveOrUnresolvedPhase(entry) {
  if (!entry) return false;
  return entry.busy === true || ['running', 'stopping', 'unknown'].includes(entry.phase);
}

function isNewerRunCandidate(a, b) {
  if (!b) return true;
  const aTs = Number.isFinite(Number(a.updatedAt)) ? Number(a.updatedAt) : 0;
  const bTs = Number.isFinite(Number(b.updatedAt)) ? Number(b.updatedAt) : 0;
  if (aTs !== bTs) return aTs > bTs;
  const aSeq = Number.isFinite(Number(a.writeSeq)) ? Number(a.writeSeq) : 0;
  const bSeq = Number.isFinite(Number(b.writeSeq)) ? Number(b.writeSeq) : 0;
  if (aSeq !== bSeq) return aSeq > bSeq;
  return isActiveOrUnresolvedPhase(a) && !isActiveOrUnresolvedPhase(b);
}

export function resolveWorkshopDraftScopeKey({ workId = '', sessionId = '', freeChat = false, isDefaultSession = false } = {}) {
  if (freeChat) {
    const sid = String(sessionId || '').trim();
    return sid ? `__free__:${sid}` : '__free__';
  }
  const work = String(workId || '').trim() || '__ws__';
  const sid = String(sessionId || '').trim();
  if (isDefaultSession || !sid || sid === 'default') return `${work}:default`;
  return `${work}:${sid}`;
}

function removeStorageItem(key, customStorage) {
  const primary = getPrimaryStorage(customStorage);
  if (primary) {
    try {
      primary.removeItem(key);
    } catch { /* ignore */ }
  }
  const legacy = getLegacySessionStorage(customStorage, primary);
  if (legacy) {
    try {
      legacy.removeItem(key);
    } catch { /* ignore */ }
  }
}

export function supportsWorkshopRunRecovery(api) {
  return Boolean(
    api?.getBoot?.()?.capabilities?.agentHarness?.runRecovery === true
    && typeof api?.agents?.readRun === 'function'
    && typeof api?.agents?.stopRun === 'function'
  );
}

export function supportsWorkshopReviewCopy(api) {
  return typeof api?.agents?.readReviewCopy === 'function';
}

export function supportsWorkshopEditReviewRecovery(api) {
  return Boolean(
    api?.getBoot?.()?.capabilities?.agentHarness?.editReview === true
    && typeof api?.agents?.recoverEditReview === 'function'
  );
}

export function normalizeUnresolvedSubagentIds(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seen = new Set();
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const id = item.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

function mergeUnresolvedSubagentIds(existing, incoming) {
  return normalizeUnresolvedSubagentIds([
    ...normalizeUnresolvedSubagentIds(existing),
    ...normalizeUnresolvedSubagentIds(incoming)
  ]);
}

export function hasUnresolvedSubagents(entry) {
  return Boolean(
    entry
    && entry.phase === 'unknown'
    && Array.isArray(entry.unresolvedSubagentIds)
    && entry.unresolvedSubagentIds.length > 0
  );
}

export function evaluateEditChatLedgerRecovery(entry, { requestId = '', sessionId = '', checkedPhase = '' } = {}) {
  const phase = String(checkedPhase || '').trim();
  const reqId = String(requestId || '').trim();
  const sessId = String(sessionId || '').trim();
  if (!entry) {
    return { canComplete: false, reason: 'NO_ENTRY', preserveParentReply: phase === 'completed', unresolvedSubagentIds: [] };
  }
  if (!reqId || reqId !== entry.requestId) {
    return { canComplete: false, reason: 'REQUEST_MISMATCH', preserveParentReply: false, unresolvedSubagentIds: [] };
  }
  if (sessId && entry.sessionId && sessId !== entry.sessionId) {
    return { canComplete: false, reason: 'SESSION_MISMATCH', preserveParentReply: false, unresolvedSubagentIds: [] };
  }
  if (hasUnresolvedSubagents(entry)) {
    return { canComplete: false, reason: 'UNRESOLVED_SUBAGENTS', preserveParentReply: phase === 'completed', unresolvedSubagentIds: [...entry.unresolvedSubagentIds] };
  }
  if (phase !== 'completed') {
    return { canComplete: false, reason: 'NOT_COMPLETED', preserveParentReply: false, unresolvedSubagentIds: [] };
  }
  return { canComplete: true, reason: 'LEDGER_COMPLETED', preserveParentReply: true, unresolvedSubagentIds: [] };
}

export function isUncertainWorkshopRunError(error) {
  if (!error) return false;
  if (error.unknown === true) return true;
  const code = String(error.code || '').toUpperCase();
  if (
    code === 'RPH_02_NO_RECEIPT'
    || code === 'AGENT_USAGE_RECORD_FAILED'
    || code === 'AGENT_RESPONSE_INVALID'
    || code === 'REQUEST_OUTCOME_UNKNOWN'
    || code === 'TOOL_OUTCOME_UNKNOWN'
    || code === 'TIMEOUT'
    || code === 'NETWORK_ERROR'
  ) {
    return true;
  }
  const msg = String(error.message || '');
  return error.name === 'TypeError' && /fetch|network|failed to fetch|load failed/i.test(msg);
}

export function isCancelledWorkshopRunError(error) {
  if (!error) return false;
  const code = String(error.code || '').toUpperCase();
  return code === 'AGENT_RUN_CANCELLED' || error.aborted === true || error.name === 'AbortError';
}

export function preserveInputOnFailure(currentInputValue, originalInput) {
  const current = String(currentInputValue ?? '');
  const original = String(originalInput ?? '');
  if (!original.trim()) return current;
  // Never overwrite newer text the author already typed after sending.
  if (current.trim().length > 0) return current;
  return original;
}

export function saveWorkshopInputDraft(scopeKey, text, storage) {
  if (!scopeKey) return { saved: false, target: 'none', fallback: false, persistenceFailed: false };
  const key = STORAGE_INPUT_PREFIX + scopeKey;
  const val = String(text ?? '');
  if (!val.trim()) {
    removeStorageItem(key, storage);
    return { saved: true, target: 'cleared', fallback: false, persistenceFailed: false };
  }
  let maxSeq = 0;
  let maxTs = 0;
  for (const c of readStorageCandidates(key, storage)) {
    const parsed = parseDraftRecord(c.raw);
    if (!parsed) continue;
    if (parsed.seq > maxSeq) maxSeq = parsed.seq;
    if (parsed.updatedAt > maxTs) maxTs = parsed.updatedAt;
  }
  const stamp = nextWriteStamp(maxSeq, maxTs);
  const envelope = JSON.stringify({
    __rphDraftV: DRAFT_ENVELOPE_TAG,
    seq: stamp.seq,
    updatedAt: stamp.updatedAt,
    text: val
  });
  return writeStorageWithFallback(key, envelope, storage);
}

export function loadWorkshopInputDraft(scopeKey, storage) {
  if (!scopeKey) return '';
  const key = STORAGE_INPUT_PREFIX + scopeKey;
  let best = null;
  for (const c of readStorageCandidates(key, storage)) {
    const parsed = parseDraftRecord(c.raw);
    if (!parsed) continue;
    if (isNewerDraftCandidate(parsed, best)) best = parsed;
  }
  return best ? best.text : '';
}

export function clearWorkshopInputDraft(scopeKey, storage) {
  if (!scopeKey) return;
  removeStorageItem(STORAGE_INPUT_PREFIX + scopeKey, storage);
}

export function createWorkshopRunTracker({ storage } = {}) {
  const entries = new Map();
  const sendingLocks = new Set();
  const standaloneReviewCopies = new Map();

  function persist(sessionKey, entry) {
    if (!sessionKey) return { saved: false, target: 'none', fallback: false, persistenceFailed: false };
    const key = STORAGE_RUN_PREFIX + sessionKey;
    if (!entry) {
      removeStorageItem(key, storage);
      return { saved: true, target: 'cleared', fallback: false, persistenceFailed: false };
    }
    let maxSeq = Number.isFinite(Number(entry.writeSeq)) ? Number(entry.writeSeq) : 0;
    let maxTs = Number.isFinite(Number(entry.updatedAt)) ? Number(entry.updatedAt) : 0;
    for (const c of readStorageCandidates(key, storage)) {
      try {
        const parsed = JSON.parse(c.raw);
        if (!parsed || typeof parsed !== 'object') continue;
        if (Number(parsed.writeSeq) > maxSeq) maxSeq = Number(parsed.writeSeq);
        if (Number(parsed.updatedAt) > maxTs) maxTs = Number(parsed.updatedAt);
      } catch { /* ignore */ }
    }
    const stamp = nextWriteStamp(maxSeq, maxTs);
    entry.writeSeq = stamp.seq;
    entry.updatedAt = stamp.updatedAt;
    const payload = {
      sessionId: entry.sessionId || '',
      requestId: entry.requestId || '',
      originalInput: entry.originalInput || '',
      phase: entry.phase || 'unknown',
      busy: Boolean(entry.busy),
      canStop: Boolean(entry.canStop),
      pendingCount: Number.isInteger(entry.pendingCount) ? entry.pendingCount : 0,
      code: entry.code || '',
      errorMessage: entry.errorMessage || '',
      sessionInvalid: Boolean(entry.sessionInvalid),
      reviewCopyState: entry.reviewCopyState || '',
      reviewCopyUnavailable: Boolean(entry.reviewCopyUnavailable),
      unresolvedSubagentIds: normalizeUnresolvedSubagentIds(entry.unresolvedSubagentIds),
      lastCheckPhase: typeof entry.lastCheckPhase === 'string' ? entry.lastCheckPhase : '',
      toolProgress: entry.toolProgress || null,
      guided: Boolean(entry.guided),
      stopRequested: Boolean(entry.stopRequested),
      stopEpoch: Number.isInteger(entry.stopEpoch) ? entry.stopEpoch : 0,
      stopDeliveryFailed: Boolean(entry.stopDeliveryFailed),
      stopRecoveredCheck: Boolean(entry.stopRecoveredCheck),
      activeCheckSeq: Number.isInteger(entry.activeCheckSeq) ? entry.activeCheckSeq : 0,
      lastAppliedCheckSeq: Number.isInteger(entry.lastAppliedCheckSeq) ? entry.lastAppliedCheckSeq : 0,
      writeSeq: entry.writeSeq,
      updatedAt: entry.updatedAt
    };
    try {
      const res = writeStorageWithFallback(key, JSON.stringify(payload), storage);
      entry.persistenceFailed = Boolean(res.persistenceFailed);
      entry.storageTarget = res.target;
      return res;
    } catch {
      entry.persistenceFailed = true;
      entry.storageTarget = 'none';
      return { saved: false, target: 'none', fallback: false, persistenceFailed: true };
    }
  }

  function hydrate(sessionKey) {
    if (!sessionKey) return null;
    if (entries.has(sessionKey)) return entries.get(sessionKey);
    try {
      const candidates = readStorageCandidates(STORAGE_RUN_PREFIX + sessionKey, storage);
      let best = null;
      for (const c of candidates) {
        try {
          const parsed = JSON.parse(c.raw);
          if (!parsed || typeof parsed !== 'object' || !parsed.sessionId || !parsed.requestId) continue;
          if (isNewerRunCandidate(parsed, best)) best = parsed;
        } catch { /* ignore corrupt candidate */ }
      }
      if (!best) return null;
      // After a full page reload, any previously active run must be verified via readRun before sending again.
      const persistedIds = normalizeUnresolvedSubagentIds(best.unresolvedSubagentIds);
      const hasPersistedUnresolved = persistedIds.length > 0;
      const nextPhase = hasPersistedUnresolved
        ? 'unknown'
        : (best.phase === 'running' ? 'unknown' : best.phase);
      const hydrated = {
        ...best,
        phase: nextPhase,
        busy: best.phase === 'running' ? false : Boolean(best.busy),
        canStop: false,
        stopEpoch: Number.isInteger(best.stopEpoch) ? best.stopEpoch : 0,
        stopDeliveryFailed: Boolean(best.stopDeliveryFailed),
        stopRecoveredCheck: false,
        activeCheckSeq: Number.isInteger(best.activeCheckSeq) ? best.activeCheckSeq : 0,
        lastAppliedCheckSeq: Number.isInteger(best.lastAppliedCheckSeq) ? best.lastAppliedCheckSeq : 0,
        unresolvedSubagentIds: persistedIds,
        lastCheckPhase: typeof best.lastCheckPhase === 'string' ? best.lastCheckPhase : '',
        reloaded: true
      };
      entries.set(sessionKey, hydrated);
      return hydrated;
    } catch {
      return null;
    }
  }

  function get(sessionKey) {
    return hydrate(sessionKey);
  }

  function isSendBlocked(sessionKey) {
    if (!sessionKey) return { blocked: false, reason: '' };
    if (sendingLocks.has(sessionKey)) {
      return { blocked: true, reason: '本会话上一条消息还在发送中，请等待或点击停止，输入已保留。' };
    }
    const entry = hydrate(sessionKey);
    if (!entry) return { blocked: false, reason: '' };
    if (entry.phase === 'running') {
      return { blocked: true, reason: '本轮助手正在执行，请等待完成或先点击停止，输入已保留。' };
    }
    if (entry.phase === 'stopping' || (entry.phase === 'cancelled' && entry.busy)) {
      return { blocked: true, reason: '正在停止并等待本轮已接受的写入排空，请稍候或核对状态。' };
    }
    if (entry.phase === 'unknown') {
      if (hasUnresolvedSubagents(entry)) {
        return {
          blocked: true,
          reason: `后台考据（${entry.unresolvedSubagentIds.join('、')}）结果尚未核实；父答可刷新查看，但同一会话禁止继续发送或换号重试，请先按原请求号点「核对上次执行」。`
        };
      }
      return { blocked: true, reason: '上一轮执行结果尚未核实，请先点「核对上次执行」，切勿重复发送。' };
    }
    if (entry.busy) {
      return { blocked: true, reason: '当前工坊会话仍在忙碌中，请等待排空后再发送。' };
    }
    return { blocked: false, reason: '' };
  }

  function acquireSendLock(sessionKey) {
    if (!sessionKey || sendingLocks.has(sessionKey)) return false;
    const stateCheck = isSendBlocked(sessionKey);
    if (stateCheck.blocked) return false;
    sendingLocks.add(sessionKey);
    return true;
  }

  function releaseSendLock(sessionKey) {
    if (sessionKey) sendingLocks.delete(sessionKey);
  }

  function startRun(sessionKey, { sessionId, requestId, originalInput = '', guided = false }) {
    const entry = {
      sessionId: String(sessionId || ''),
      requestId: String(requestId || ''),
      originalInput: String(originalInput || ''),
      phase: 'running',
      busy: true,
      canStop: true,
      pendingCount: 0,
      code: '',
      errorMessage: '',
      sessionInvalid: false,
      text: '',
      reviewCopyState: '',
      reviewCopyUnavailable: false,
      unresolvedSubagentIds: [],
      lastCheckPhase: '',
      toolProgress: null,
      reviewCopy: null,
      guided: Boolean(guided),
      stopRequested: false,
      stopEpoch: 0,
      stopDeliveryFailed: false,
      stopRecoveredCheck: false,
      activeCheckSeq: 0,
      lastAppliedCheckSeq: 0,
      reloaded: false,
      startedAt: Date.now(),
      updatedAt: Date.now()
    };
    entries.set(sessionKey, entry);
    persist(sessionKey, entry);
    return entry;
  }

  function markStopRequested(sessionKey, requestId) {
    const entry = hydrate(sessionKey);
    if (!entry || (requestId && entry.requestId !== requestId)) return null;
    entry.stopEpoch = (Number.isInteger(entry.stopEpoch) ? entry.stopEpoch : 0) + 1;
    entry.stopRequested = true;
    entry.stopDeliveryFailed = false;
    entry.stopRecoveredCheck = false;
    entry.canStop = false;
    if (entry.phase === 'running') entry.phase = 'stopping';
    entry.updatedAt = Date.now();
    persist(sessionKey, entry);
    return entry;
  }

  function markStopRequestFailed(sessionKey, requestId, options = {}) {
    const entry = hydrate(sessionKey);
    if (!entry || (requestId && entry.requestId !== requestId)) return null;
    if (!entry.stopRequested || hasUnresolvedSubagents(entry)) return entry;
    if (!['stopping', 'running'].includes(entry.phase)) return entry;
    const curEpoch = Number.isInteger(entry.stopEpoch) ? entry.stopEpoch : 0;
    if (Number.isInteger(options?.stopEpoch) && options.stopEpoch !== curEpoch) return entry;
    entry.stopDeliveryFailed = true;
    entry.stopRecoveredCheck = false;
    entry.canStop = false;
    entry.updatedAt = Date.now();
    persist(sessionKey, entry);
    return entry;
  }

  function beginActiveCheck(sessionKey, requestId) {
    const entry = hydrate(sessionKey);
    if (!entry || (requestId && entry.requestId !== requestId)) return null;
    const nextSeq = (Number.isInteger(entry.activeCheckSeq) ? entry.activeCheckSeq : 0) + 1;
    entry.activeCheckSeq = nextSeq;
    const stopEpoch = Number.isInteger(entry.stopEpoch) ? entry.stopEpoch : 0;
    const afterStopFailed = Boolean(
      entry.stopRequested === true
      && entry.stopDeliveryFailed === true
      && ['stopping', 'running'].includes(entry.phase)
      && !hasUnresolvedSubagents(entry)
    );
    return {
      activeCheck: true,
      sessionId: entry.sessionId,
      requestId: entry.requestId,
      checkSeq: nextSeq,
      stopEpoch,
      afterStopFailed
    };
  }

  function applyReceipt(sessionKey, receipt, options = {}) {
    const entry = hydrate(sessionKey);
    if (!entry || !receipt || typeof receipt !== 'object') return null;
    if (receipt.sessionId && entry.sessionId && receipt.sessionId !== entry.sessionId) return null;
    if (receipt.requestId && entry.requestId && receipt.requestId !== entry.requestId) return null;
    const curStopEpoch = Number.isInteger(entry.stopEpoch) ? entry.stopEpoch : 0;
    const lastCheckSeq = Number.isInteger(entry.lastAppliedCheckSeq) ? entry.lastAppliedCheckSeq : 0;
    const isActiveCheck = options?.activeCheck === true;
    if (isActiveCheck) {
      if (options.sessionId && entry.sessionId && options.sessionId !== entry.sessionId) return entry;
      if (options.requestId && entry.requestId && options.requestId !== entry.requestId) return entry;
      if (Number.isInteger(options.checkSeq) && options.checkSeq < lastCheckSeq) return entry;
      if (Number.isInteger(options.stopEpoch) && options.stopEpoch !== curStopEpoch) return entry;
      if (Number.isInteger(options.checkSeq)) {
        entry.lastAppliedCheckSeq = Math.max(lastCheckSeq, options.checkSeq);
      }
    }
    const nextPhase = typeof receipt.phase === 'string' ? receipt.phase : entry.phase;
    const alreadySettledTerminal = !entry.busy && ['completed', 'cancelled', 'failed', 'unavailable'].includes(entry.phase);
    if (alreadySettledTerminal && ['running', 'stopping'].includes(nextPhase)) {
      return entry;
    }
    const hadUnresolved = hasUnresolvedSubagents(entry);
    const incomingIds = Object.hasOwn(receipt, 'unresolvedSubagentIds')
      ? normalizeUnresolvedSubagentIds(receipt.unresolvedSubagentIds)
      : [];

    if (Number.isInteger(receipt.pendingCount)) entry.pendingCount = receipt.pendingCount;
    if (typeof receipt.code === 'string') entry.code = receipt.code;
    if (typeof receipt.text === 'string') entry.text = receipt.text;
    if (typeof receipt.reviewCopyState === 'string') entry.reviewCopyState = receipt.reviewCopyState;

    if (hadUnresolved || incomingIds.length > 0) {
      entry.unresolvedSubagentIds = mergeUnresolvedSubagentIds(entry.unresolvedSubagentIds, incomingIds);
      entry.phase = 'unknown';
      entry.busy = false;
      entry.canStop = false;
      entry.stopDeliveryFailed = false;
      entry.stopRecoveredCheck = false;
      if (nextPhase !== 'unknown') {
        entry.lastCheckPhase = nextPhase;
      }
    } else {
      const canRecoverStop = Boolean(
        isActiveCheck
        && options?.afterStopFailed === true
        && Number.isInteger(options?.stopEpoch)
        && options.stopEpoch === curStopEpoch
        && entry.stopRequested === true
        && entry.stopDeliveryFailed === true
        && nextPhase === 'running'
        && Boolean(receipt.busy)
        && Boolean(receipt.canStop)
      );
      entry.phase = nextPhase;
      entry.busy = Boolean(receipt.busy);
      if (canRecoverStop) {
        entry.stopRequested = false;
        entry.stopDeliveryFailed = false;
        entry.stopRecoveredCheck = true;
        entry.canStop = true;
      } else {
        entry.canStop = Boolean(receipt.canStop) && nextPhase === 'running' && !entry.stopRequested;
        if (nextPhase !== 'running' || !entry.busy) {
          entry.stopDeliveryFailed = false;
          entry.stopRecoveredCheck = false;
        }
      }
      entry.unresolvedSubagentIds = [];
      entry.lastCheckPhase = '';
    }
    if (receipt.toolProgress && typeof receipt.toolProgress === 'object') {
      entry.toolProgress = structuredClone(receipt.toolProgress);
    }
    entry.reloaded = false;
    entry.updatedAt = Date.now();
    persist(sessionKey, entry);
    return entry;
  }

  function applyRunError(sessionKey, requestId, error) {
    const entry = hydrate(sessionKey);
    if (!entry || (requestId && entry.requestId !== requestId)) return null;
    const hadUnresolved = hasUnresolvedSubagents(entry);
    const incomingErrIds = Object.hasOwn(error || {}, 'unresolvedSubagentIds')
      ? normalizeUnresolvedSubagentIds(error.unresolvedSubagentIds)
      : [];
    if (hadUnresolved || incomingErrIds.length > 0 || isUncertainWorkshopRunError(error)) {
      entry.unresolvedSubagentIds = mergeUnresolvedSubagentIds(entry.unresolvedSubagentIds, incomingErrIds);
      entry.phase = 'unknown';
      entry.busy = false;
      entry.canStop = false;
      if (hadUnresolved && !isUncertainWorkshopRunError(error)) {
        entry.lastCheckPhase = isCancelledWorkshopRunError(error) ? 'cancelled' : 'failed';
      } else {
        entry.code = String(error?.code || entry.code || 'REQUEST_OUTCOME_UNKNOWN');
      }
    } else if (isCancelledWorkshopRunError(error)) {
      entry.phase = 'cancelled';
      entry.busy = false;
      entry.canStop = false;
      entry.code = String(error?.code || 'AGENT_RUN_CANCELLED');
      entry.unresolvedSubagentIds = [];
      entry.lastCheckPhase = '';
    } else {
      entry.phase = 'failed';
      entry.busy = false;
      entry.canStop = false;
      entry.code = String(error?.code || 'AGENT_RUN_FAILED');
      entry.unresolvedSubagentIds = [];
      entry.lastCheckPhase = '';
    }
    if (typeof error?.reviewCopyState === 'string') entry.reviewCopyState = error.reviewCopyState;
    if (error?.reviewCopyUnavailable !== undefined) entry.reviewCopyUnavailable = Boolean(error.reviewCopyUnavailable);
    if (Number.isInteger(error?.pendingCount)) entry.pendingCount = error.pendingCount;
    if (error?.toolProgress && typeof error.toolProgress === 'object') {
      entry.toolProgress = structuredClone(error.toolProgress);
    }
    const sanitizedMsg = String(error?.message || '').trim().slice(0, 240);
    if (sanitizedMsg) entry.errorMessage = sanitizedMsg;
    entry.updatedAt = Date.now();
    persist(sessionKey, entry);
    return entry;
  }

  function reconcileRunCheckError(sessionKey, requestId, error, options = {}) {
    const entry = hydrate(sessionKey);
    if (!entry || (requestId && entry.requestId !== requestId)) {
      return { entry: entry || null, sessionInvalid: false, settled: false, stale: true };
    }
    if (options?.sessionId && entry.sessionId && options.sessionId !== entry.sessionId) {
      return { entry, sessionInvalid: false, settled: false, stale: true };
    }
    if (options?.requestId && entry.requestId && options.requestId !== entry.requestId) {
      return { entry, sessionInvalid: false, settled: false, stale: true };
    }
    const curStopEpoch = Number.isInteger(entry.stopEpoch) ? entry.stopEpoch : 0;
    const lastCheckSeq = Number.isInteger(entry.lastAppliedCheckSeq) ? entry.lastAppliedCheckSeq : 0;
    if (options?.activeCheck === true) {
      if (Number.isInteger(options.checkSeq) && options.checkSeq < lastCheckSeq) {
        return { entry, sessionInvalid: false, settled: false, stale: true };
      }
      if (Number.isInteger(options.stopEpoch) && options.stopEpoch !== curStopEpoch) {
        return { entry, sessionInvalid: false, settled: false, stale: true };
      }
    }
    const alreadySettledTerminal = !entry.busy && ['completed', 'cancelled', 'failed', 'unavailable'].includes(entry.phase);
    if (alreadySettledTerminal) {
      return { entry, sessionInvalid: false, settled: true, stale: true };
    }
    const code = String(error?.code || '').toUpperCase();
    // Per backend contract (batch1-02-agent-bridge.mjs), neither HTTP 403 nor AGENT_SESSION_INVALID
    // proves the prior run's outcome is safe or permits clearing requestId / unlocking resend.
    if (code !== 'AGENT_SESSION_INVALID') {
      return { entry, sessionInvalid: false, settled: false, stale: false };
    }
    if (options?.activeCheck === true && Number.isInteger(options.checkSeq)) {
      entry.lastAppliedCheckSeq = Math.max(lastCheckSeq, options.checkSeq);
    }
    entry.phase = 'unknown';
    entry.busy = false;
    entry.canStop = false;
    entry.stopDeliveryFailed = false;
    entry.stopRecoveredCheck = false;
    entry.sessionInvalid = true;
    entry.unresolvedSubagentIds = normalizeUnresolvedSubagentIds(entry.unresolvedSubagentIds);
    entry.code = 'AGENT_SESSION_INVALID';
    entry.errorMessage = '原进程会话已失效，服务端无法再按旧会话号查回本次回执；结果仍未确认，切勿直接重发。请先核对当前草稿版本与未批保护稿。';
    entry.updatedAt = Date.now();
    persist(sessionKey, entry);
    return { entry, sessionInvalid: true, settled: false, stale: false };
  }

  function setReviewCopy(sessionKey, copy, { sessionId = '' } = {}) {
    if (!sessionKey) return null;
    const record = {
      copy: copy || null,
      checked: true,
      sessionId: String(sessionId || ''),
      updatedAt: Date.now()
    };
    standaloneReviewCopies.set(sessionKey, record);
    const entry = hydrate(sessionKey);
    if (!entry) {
      return {
        sessionKey,
        sessionId: record.sessionId,
        reviewCopy: record.copy,
        reviewCopyChecked: true,
        standalone: true
      };
    }
    entry.reviewCopy = record.copy;
    entry.reviewCopyChecked = true;
    entry.updatedAt = record.updatedAt;
    return entry;
  }

  function getReviewCopy(sessionKey) {
    if (!sessionKey) return null;
    const standalone = standaloneReviewCopies.get(sessionKey);
    if (standalone) return standalone.copy;
    const entry = hydrate(sessionKey);
    return entry?.reviewCopy || null;
  }

  function getReviewCopyState(sessionKey) {
    if (!sessionKey) {
      return { checked: false, status: 'unchecked', copy: null, hasGroups: false };
    }
    const standalone = standaloneReviewCopies.get(sessionKey);
    const entry = hydrate(sessionKey);
    const checked = Boolean(standalone?.checked || entry?.reviewCopyChecked);
    if (!checked) {
      return { checked: false, status: 'unchecked', copy: null, hasGroups: false };
    }
    const copy = standalone ? (standalone.copy || null) : (entry?.reviewCopy || null);
    const hasGroups = Array.isArray(copy?.groups) && copy.groups.length > 0;
    const hasContent = Boolean(copy && (
      hasGroups
      || (copy.kind === 'edit' && (copy.summary || (Array.isArray(copy.changes) && copy.changes.length > 0)))
      || (copy.kind !== 'edit' && Object.keys(copy).length > 0)
    ));
    if (!copy || !hasContent) {
      return { checked: true, status: 'empty', copy, hasGroups: false };
    }
    return { checked: true, status: 'present', copy, hasGroups };
  }

  function clearReviewCopy(sessionKey) {
    if (!sessionKey) return;
    standaloneReviewCopies.delete(sessionKey);
    const entry = hydrate(sessionKey);
    if (entry) {
      entry.reviewCopy = null;
      entry.reviewCopyChecked = false;
    }
  }

  function completeRun(sessionKey, requestId, options = {}) {
    const entry = hydrate(sessionKey);
    if (!entry) return false;
    if (requestId && entry.requestId !== requestId) return false;
    if (options?.sessionId && entry.sessionId && options.sessionId !== entry.sessionId) return false;
    if (hasUnresolvedSubagents(entry)) {
      return false;
    }
    if (options?.fromEditChatLedger === true) {
      const reqId = String(requestId || '').trim();
      if (!reqId || reqId !== entry.requestId) {
        return false;
      }
    }
    entries.delete(sessionKey);
    persist(sessionKey, null);
    return true;
  }

  function canCompleteFromEditChatLedger(sessionKey, opts = {}) {
    const entry = hydrate(sessionKey);
    return evaluateEditChatLedgerRecovery(entry, opts);
  }

  function reconcileEditChatLedger(sessionKey, opts = {}) {
    const entry = hydrate(sessionKey);
    const decision = evaluateEditChatLedgerRecovery(entry, opts);
    if (decision.canComplete) {
      const completed = completeRun(sessionKey, opts.requestId, {
        fromEditChatLedger: true,
        sessionId: opts.sessionId
      });
      return { ...decision, completed, entry: completed ? null : hydrate(sessionKey) };
    }
    return { ...decision, completed: false, entry };
  }

  function dismiss(sessionKey) {
    const entry = hydrate(sessionKey);
    if (!entry) return false;
    if (entry.busy || entry.phase === 'running' || entry.phase === 'stopping' || entry.phase === 'unknown') {
      return false;
    }
    entries.delete(sessionKey);
    persist(sessionKey, null);
    return true;
  }

  function canStop(sessionKey, runRecoveryEnabled) {
    if (!runRecoveryEnabled) return false;
    const entry = hydrate(sessionKey);
    return Boolean(
      entry
      && entry.sessionId
      && entry.requestId
      && entry.phase === 'running'
      && entry.canStop === true
      && !entry.stopRequested
    );
  }

  return {
    get,
    isSendBlocked,
    acquireSendLock,
    releaseSendLock,
    startRun,
    markStopRequested,
    markStopRequestFailed,
    beginActiveCheck,
    applyReceipt,
    applyRunError,
    reconcileRunCheckError,
    setReviewCopy,
    getReviewCopy,
    getReviewCopyState,
    clearReviewCopy,
    completeRun,
    canCompleteFromEditChatLedger,
    reconcileEditChatLedger,
    dismiss,
    canStop
  };
}

const WORKSHOP_REJECTION_LABELS = {
  AGENT_DRAFT_CHANGED: '草稿已更新到新版本（例如你刚手工保存了修改），旧提案与旧保护稿已失效且不会覆盖你的新修改；请基于最新草稿重新让助手提议',
  AGENT_TECH_VALIDATION_REQUIRED: '涉及结构或变量改动，需先通过技术体检再送审',
  AGENT_WORLDBOOK_REDUCTION: '本次改动减少了世界书条目，需作者逐项确认后才可落盘',
  WORKSHOP_COPY_STALE: '当前草稿版本已变化（可能你已在别处或手工保存了新修改），旧操作与旧保护稿已失效且不会覆盖新稿；请刷新后基于最新草稿继续',
  AGENT_USAGE_RECORD_FAILED: '调用已完成但用量记账未确认，请先核对原稿切勿重发',
  PTC_TOOL_DENIED: '助手在只读脚本中尝试了未开放的操作，已停止；原稿与合法待审提案未受影响，请核对后继续',
  AGENT_TOOL_BLOCKED: '助手连续受阻已自动暂停；已保留原输入与已有进展，请核对草稿并补充指令后再继续',
  AGENT_AUTHORING_NOT_SUBMITTED: '助手尚未通过正式提案提交改动，本次未写入草稿',
  WORKSHOP_FILE_CONFLICT: '草稿文件修订发生冲突，已保留你的本地修改，请核对最新草稿后再保存',
  AGENT_REVIEW_STORAGE: '未批准保护稿记录读取异常，未自动覆写草稿，请核对当前稿后再继续'
};

export function describeWorkshopRejectionCode(code) {
  const key = String(code || '').trim();
  return WORKSHOP_REJECTION_LABELS[key] || '';
}

export function formatToolProgressSummary(toolProgress) {
  if (!toolProgress || typeof toolProgress !== 'object') return '';
  const parts = [];
  if (toolProgress.targetScope?.mode === 'section' && toolProgress.targetScope?.section) {
    parts.push(`分区：${toolProgress.targetScope.section}`);
  } else if (toolProgress.targetScope?.mode === 'full') {
    parts.push('范围：整卡');
  }
  if (Number.isInteger(toolProgress.batches) || Number.isInteger(toolProgress.results)) {
    parts.push(`工具批 ${toolProgress.batches ?? 0} · 回执 ${toolProgress.results ?? 0}`);
  }
  if (toolProgress.firstRejection?.tool) {
    const code = toolProgress.firstRejection.code || '';
    const human = describeWorkshopRejectionCode(code);
    const batch = Number.isInteger(toolProgress.firstRejection.batch) ? `第 ${toolProgress.firstRejection.batch} 批 ` : '';
    parts.push(`校验受阻：${batch}${toolProgress.firstRejection.tool}${human ? `（${human}）` : (code ? ` (${code})` : '')}`);
  } else if (toolProgress.firstMismatch?.kind) {
    parts.push(`工具核对偏差：${toolProgress.firstMismatch.name || toolProgress.firstMismatch.kind}`);
  }
  return parts.join(' · ');
}

export function formatReviewCopyStateNote(reviewCopyState, reviewCopyUnavailable = false) {
  const notes = [];
  if (reviewCopyUnavailable) {
    notes.push('本轮待审保护稿未能落盘备份，请先在当前页核对并处理待审提案后再关闭页面。');
  }
  if (reviewCopyState === 'saved') {
    notes.push('本次生成的未批准提案内容已保护，可点击「查看未批保护稿」核对或让助手取回重提（旧审批票不自动生效）。');
  } else if (reviewCopyState === 'earlier') {
    notes.push('此前同版本的未批准副本仍已保留，本轮中断未覆盖旧副本。');
  } else if (reviewCopyState === 'unavailable' && !reviewCopyUnavailable) {
    notes.push('未能确认未批准副本，请先核对当前草稿与待审提案。');
  }
  return notes.join(' ');
}

export function formatWorkshopRunStatus(entry) {
  if (!entry) return null;
  const phase = entry.phase;
  const progressText = formatToolProgressSummary(entry.toolProgress);
  const reviewNote = formatReviewCopyStateNote(entry.reviewCopyState, Boolean(entry.reviewCopyUnavailable));
  const persistenceNote = entry.persistenceFailed
    ? '本机存储写入失败，当前状态仅暂存于本页，请勿刷新页面或重复发送。'
    : '';
  const joinDetail = (parts) => [...parts, persistenceNote].filter(Boolean).join(' ');
  if (phase === 'running') {
    return {
      tone: 'accent',
      title: '工坊助手正在执行…',
      detail: joinDetail([progressText || '正在核对材料与工具，随时可点击停止。'])
    };
  }
  if (phase === 'stopping' || (phase === 'cancelled' && entry.busy)) {
    return {
      tone: 'warn',
      title: '正在停止，等待本轮排空收尾…',
      detail: joinDetail(['停止请求已发出；已接受的草稿写入与用量登记会正常排空，请稍候核对最终状态。'])
    };
  }
  if (phase === 'cancelled') {
    return {
      tone: 'neutral',
      title: '本轮手动执行已停止',
      detail: joinDetail([
        '已保存的改动和合法待审提案不受影响；停止不代表未发生模型费用。',
        entry.pendingCount > 0 ? `当前仍有 ${entry.pendingCount} 项待审提案等待确认。` : '',
        reviewNote,
        progressText
      ])
    };
  }
  if (phase === 'completed') {
    return {
      tone: 'ok',
      title: '已取回本轮执行结果',
      detail: joinDetail([
        entry.pendingCount > 0 ? `共有 ${entry.pendingCount} 项待审提案，请核对后操作。` : '',
        progressText
      ])
    };
  }
  if (phase === 'unknown') {
    if (hasUnresolvedSubagents(entry)) {
      const idsText = entry.unresolvedSubagentIds.join('、');
      const lastPhaseNote = entry.lastCheckPhase === 'unavailable'
        ? '后续查询未找到该记录，但此前已确认存在未决后台考据，仍禁止继续发送或换号重试。'
        : entry.lastCheckPhase === 'completed'
          ? '后续查询显示父轮已完成，但此前已确认的后台考据仍未决，不得按已完成解锁再发或清稿。'
          : (entry.lastCheckPhase === 'running' || entry.lastCheckPhase === 'stopping' || entry.lastCheckPhase === 'failed' || entry.lastCheckPhase === 'cancelled')
            ? `后续收到父轮状态（${entry.lastCheckPhase}），但已确认的后台考据仍未决，切勿解锁再发。`
            : '父答可刷新查看，但后台考据尚未确认完成，不得按已完成解锁再发或清稿；请先按原请求号点「核对上次执行」。';
      return {
        tone: 'danger',
        title: '后台考据未决（切勿重复发送）',
        detail: joinDetail([
          `未决子考据：${idsText}。${lastPhaseNote}`,
          entry.sessionInvalid && entry.errorMessage ? entry.errorMessage : '',
          reviewNote
        ])
      };
    }
    return {
      tone: 'danger',
      title: '上一轮执行结果待核实（切勿重复发送）',
      detail: joinDetail([
        entry.code === 'AGENT_USAGE_RECORD_FAILED'
          ? '上游调用已发生但用量记账未确认，请先核对服务状态与原草稿，禁止自动重投。'
          : (entry.sessionInvalid && entry.errorMessage)
            ? entry.errorMessage
            : '响应中断或页面已刷新，服务端可能已完成写入或产生费用。请先点「核对上次执行」按原请求号查询，不要重发或换会话重试。',
        reviewNote
      ])
    };
  }
  if (phase === 'unavailable') {
    return {
      tone: 'warn',
      title: '未查到原请求记录（已保护输入，未自动重发）',
      detail: joinDetail([
        entry.errorMessage || '可能因服务重启或会话切换导致原请求已失效。请先检查当前草稿版本和待审提案，确认无重复写入后再由你决定是否继续。',
        reviewNote
      ])
    };
  }
  const rejectionGuidance = describeWorkshopRejectionCode(entry.code);
  return {
    tone: 'danger',
    title: entry.code === 'PTC_TOOL_DENIED'
      ? '本轮脚本尝试未开放操作已停止（已保留输入与合法提案）'
      : entry.code === 'AGENT_TOOL_BLOCKED'
        ? '本轮助手因重复受阻已自动暂停'
        : (rejectionGuidance ? '本轮修改因草稿校验未落盘（已保留你的输入）' : '本轮执行未完成（已保留你的输入）'),
    detail: joinDetail([
      rejectionGuidance || entry.errorMessage || '',
      entry.pendingCount > 0 ? `仍有 ${entry.pendingCount} 项待审提案可继续处理。` : '',
      reviewNote,
      progressText
    ])
  };
}

export function formatStaleReviewCopyNotice({ currentRevision = null, priorCopyRevision = null } = {}) {
  const hasCurrent = Number.isInteger(currentRevision) && currentRevision >= 0;
  const hasPrior = Number.isInteger(priorCopyRevision) && priorCopyRevision >= 0;
  if (hasCurrent && hasPrior && currentRevision > priorCopyRevision) {
    return `原基于 r${priorCopyRevision} 的未批准保护稿因草稿已更新至 r${currentRevision} 而失效，已保护你的最新修改不被旧稿覆盖；如需继续调整，请基于 r${currentRevision} 重新让助手提议。`;
  }
  return '当前项目没有可找回的未批准保护稿（若你刚手工修改或保存了草稿，旧版本保护稿会自动失效以防覆盖你的新修改）。';
}

function renderReviewCopyBoxHTML(reviewCopy, {
  reviewCopyChecked = false,
  canRecoverEditReview = false,
  sessionKey = '',
  mobile = false,
  currentRevision = null,
  priorCopyRevision = null,
  esc = (s) => String(s ?? '')
} = {}) {
  if (!reviewCopyChecked) return '';
  if (!reviewCopy) {
    return `<div data-ws-review-copy-empty style="margin-top:4px;font-size:11.5px;color:var(--text-muted);">${esc(formatStaleReviewCopyNotice({ currentRevision, priorCopyRevision }))}</div>`;
  }
  const btnPrimary = mobile ? 'm-pill-btn is-accent' : 'btn-secondary btn-xs';
  const btnGhost = mobile ? 'm-pill-btn' : 'btn-ghost btn-xs';
  const editGroups = reviewCopy.kind === 'edit' && Array.isArray(reviewCopy.groups)
    ? reviewCopy.groups
    : [];
  const isStaleAgainstDraft = Number.isInteger(currentRevision)
    && Number.isInteger(reviewCopy.revision)
    && currentRevision > reviewCopy.revision;
  return `<div class="ws-review-copy-box" data-ws-review-copy style="margin-top:6px;padding:7px 9px;border-radius:8px;background:var(--bg-surface);border:1px solid var(--border-subtle);font-size:12px;line-height:1.5;">
          <strong>已保护的未批准内容（原稿 r${esc(reviewCopy.revision ?? '?')} · 旧审批票不自动生效）</strong>
          ${isStaleAgainstDraft ? `<div data-ws-review-copy-stale style="font-size:11.5px;color:var(--text-secondary);margin-top:2px;">草稿已更新至 r${esc(currentRevision)}（此保护稿基于 r${esc(reviewCopy.revision)} 的旧缓存，仅作辨认）；请先重新读取最新草稿与保护稿状态，再决定后续操作。</div>` : ''}
          ${reviewCopy.summary ? `<div>${esc(reviewCopy.summary)}</div>` : ''}
          ${Array.isArray(reviewCopy.changes) && reviewCopy.changes.length
            ? `<div>涉及字段：${esc(reviewCopy.changes.map(c => c.label || c.path || c.field || '').filter(Boolean).slice(0, 6).join('、'))}</div>`
            : ''}
          ${editGroups.length ? `
            <div style="display:flex;flex-direction:column;gap:6px;margin-top:6px;">
              ${editGroups.map((g) => {
                const scopeLabel = g.targetScope?.mode === 'section' && g.targetScope?.section
                  ? `分区：${g.targetScope.section}`
                  : (g.targetScope?.mode === 'full' ? '整卡' : '');
                const diffList = Array.isArray(g.diff) ? g.diff : [];
                const diffSummary = diffList.length ? summarizeProposalDiff(diffList) : null;
                const overviewText = diffSummary ? [diffSummary.changeBreakdownText || diffSummary.summaryText, diffSummary.coupledImpactHint].filter(Boolean).join(' · ') : '';
                const overviewHtml = overviewText
                  ? `<div data-ws-review-copy-overview style="font-size:11.5px;color:var(--text-muted);">${esc(overviewText)}</div>`
                  : '';
                const diffHtml = diffList.length ? `
                  <details data-ws-review-copy-diff style="margin-top:4px;">
                    <summary style="cursor:pointer;font-size:11.5px;color:var(--text-secondary);">查看修改前后对比（${diffList.length} 处变更）</summary>
                    ${mobile
                      ? `<div style="display:flex;flex-direction:column;gap:4px;margin-top:4px;">${diffList.map((row, rowIndex) => renderSyncDiffRowHtml(row, { rowIndex, variant: 'mobile', esc })).join('')}</div>`
                      : `<ul style="margin:4px 0 0;padding-left:16px;">${diffList.map((row, rowIndex) => renderSyncDiffRowHtml(row, { rowIndex, variant: 'desktop', esc })).join('')}</ul>`}
                  </details>
                ` : '';
                return `
                <div data-ws-review-copy-group="${esc(g.copyId || '')}" style="padding:6px 8px;border-radius:7px;background:var(--bg-elevated);border:1px solid var(--border-subtle);display:flex;flex-direction:column;gap:4px;">
                  <div><strong>${esc(g.summary || '未批准修改组')}</strong>${scopeLabel ? ` <span style="font-size:11px;color:var(--text-muted);">（${esc(scopeLabel)}）</span>` : ''}${g.worldbookReduction ? ` <span style="color:var(--danger, #b45309);">（世界书 ${esc(g.worldbookReduction.beforeCount)}→${esc(g.worldbookReduction.afterCount)} 条，需逐项确认）</span>` : ''}</div>
                  ${overviewHtml}
                  ${diffHtml}
                  ${canRecoverEditReview && g.copyId && !isStaleAgainstDraft ? `
                    <div style="display:flex;gap:6px;flex-wrap:wrap;">
                      <button type="button" class="${btnPrimary}" data-action="ws-recover-edit-review" data-recover-action="reopen" data-session-key="${esc(sessionKey)}" data-copy-id="${esc(g.copyId)}">重新校验并送审</button>
                      <button type="button" class="${btnGhost}" data-action="ws-recover-edit-review" data-recover-action="dismiss" data-session-key="${esc(sessionKey)}" data-copy-id="${esc(g.copyId)}">撤下此组保护稿</button>
                    </div>
                  ` : ''}
                </div>
              `;
              }).join('')}
            </div>
          ` : ''}
        </div>`;
}

export function renderWorkshopReviewCopyBannerHTML(reviewCopy, {
  canRecoverEditReview = false,
  sessionKey = '',
  mobile = false,
  currentRevision = null,
  priorCopyRevision = null,
  esc = (s) => String(s ?? '')
} = {}) {
  if (!reviewCopy) return '';
  const groups = reviewCopy.kind === 'edit' && Array.isArray(reviewCopy.groups) ? reviewCopy.groups : [];
  const countLabel = groups.length ? `${groups.length} 组未批准修改` : '未批准保护稿';
  const copyBlock = renderReviewCopyBoxHTML(reviewCopy, {
    reviewCopyChecked: true,
    canRecoverEditReview,
    sessionKey,
    mobile,
    currentRevision,
    priorCopyRevision,
    esc
  });
  const isStaleAgainstDraft = Number.isInteger(currentRevision)
    && Number.isInteger(reviewCopy.revision)
    && currentRevision > reviewCopy.revision;
  const headerTitle = isStaleAgainstDraft
    ? `旧版保护稿缓存（原基于 r${esc(reviewCopy.revision)} · 当前已更新至 r${esc(currentRevision)}）`
    : `发现待找回的未批准保护稿（${esc(countLabel)}）`;
  const headerDesc = isStaleAgainstDraft
    ? '此份缓存对应旧版草稿，仅作辨认；请先重新读取最新草稿与保护稿状态。'
    : '上次未批准的修改仍安全保留，不会自动写入草稿；请核对后选择重新送审或撤下。';
  return `
    <div class="${mobile ? 'm-card-group' : 'ws-run-recovery-banner'}" data-ws-review-copy-banner data-session-key="${esc(sessionKey)}" role="status" style="padding:9px 11px;border-radius:10px;border:1px solid var(--border-subtle);background:var(--bg-elevated);display:flex;flex-direction:column;gap:5px;margin-bottom:6px;">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
        <strong style="font-size:12.5px;">${headerTitle}</strong>
      </div>
      <span style="font-size:12px;color:var(--text-secondary);line-height:1.5;">${headerDesc}</span>
      ${copyBlock}
    </div>
  `;
}

export function renderWorkshopRunBannerHTML(entry, opts = {}) {
  const {
    runRecoveryEnabled = false,
    canReviewCopy = false,
    canRecoverEditReview = false,
    sessionKey = '',
    mobile = false,
    reviewCopy = null,
    esc = (s) => String(s ?? '')
  } = opts;
  if (!entry) {
    return reviewCopy
      ? renderWorkshopReviewCopyBannerHTML(reviewCopy, {
        canRecoverEditReview,
        sessionKey,
        mobile,
        currentRevision: opts.currentRevision ?? null,
        priorCopyRevision: opts.priorCopyRevision ?? null,
        esc
      })
      : '';
  }
  const info = formatWorkshopRunStatus(entry);
  if (!info) return '';
  const showStop = runRecoveryEnabled && entry.phase === 'running' && entry.canStop === true && !entry.stopRequested;
  const showCheck = runRecoveryEnabled && (
    ['stopping', 'unknown', 'failed', 'unavailable'].includes(entry.phase)
    || (entry.phase === 'cancelled' && entry.busy)
    || (entry.phase === 'running' && (entry.stopRecoveredCheck === true || entry.stopRequested === true || entry.canStop === false))
  );
  const showReviewCopy = Boolean(
    canReviewCopy
    && (entry.guided || canRecoverEditReview)
    && !entry.busy
    && (['saved', 'earlier'].includes(entry.reviewCopyState) || ['failed', 'cancelled', 'unknown', 'unavailable'].includes(entry.phase))
  );
  const canDismiss = !entry.busy && !['running', 'stopping', 'unknown'].includes(entry.phase);
  const btnPrimary = mobile ? 'm-pill-btn is-accent' : 'btn-secondary btn-xs';
  const btnGhost = mobile ? 'm-pill-btn' : 'btn-ghost btn-xs';
  const copyBlock = renderReviewCopyBoxHTML(entry.reviewCopy, {
    reviewCopyChecked: Boolean(entry.reviewCopyChecked),
    canRecoverEditReview,
    sessionKey,
    mobile,
    currentRevision: opts.currentRevision ?? null,
    priorCopyRevision: opts.priorCopyRevision ?? null,
    esc
  });
  const unresolvedSubagentsAttr = hasUnresolvedSubagents(entry)
    ? ` data-unresolved-subagent-ids="${esc(entry.unresolvedSubagentIds.join(','))}"`
    : '';
  return `
    <div class="${mobile ? 'm-card-group' : 'ws-run-recovery-banner'}" data-ws-run-banner data-run-phase="${esc(entry.phase)}" data-run-busy="${String(Boolean(entry.busy))}" data-session-key="${esc(sessionKey)}"${unresolvedSubagentsAttr} role="status" style="padding:9px 11px;border-radius:10px;border:1px solid var(--border-subtle);background:var(--bg-elevated);display:flex;flex-direction:column;gap:5px;margin-bottom:6px;">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
        <strong style="font-size:12.5px;">${esc(info.title)}</strong>
        <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
          ${showStop ? `<button type="button" class="${btnPrimary}" data-action="ws-stop-run" data-session-key="${esc(sessionKey)}">停止本轮</button>` : ''}
          ${entry.phase === 'stopping' || (entry.phase === 'cancelled' && entry.busy)
            ? `<button type="button" class="${btnGhost}" disabled>正在停止…</button>` : ''}
          ${showCheck ? `<button type="button" class="${btnPrimary}" data-action="ws-check-run" data-session-key="${esc(sessionKey)}">核对上次执行</button>` : ''}
          ${showReviewCopy ? `<button type="button" class="${btnGhost}" data-action="ws-read-review-copy" data-session-key="${esc(sessionKey)}">查看未批保护稿</button>` : ''}
          ${canDismiss ? `<button type="button" class="${btnGhost}" data-action="ws-dismiss-run-notice" data-session-key="${esc(sessionKey)}">知道了</button>` : ''}
        </div>
      </div>
      ${info.detail ? `<span style="font-size:12px;color:var(--text-secondary);line-height:1.5;">${esc(info.detail)}</span>` : ''}
      ${copyBlock}
    </div>
  `;
}

function safeDisplayUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (/^https?:\/\//i.test(s)) return s;
  return '';
}

export function normalizeWorkshopSearchReceipts(searches) {
  if (!Array.isArray(searches) || !searches.length) return [];
  const out = [];
  for (const batch of searches) {
    if (!batch || typeof batch !== 'object') continue;
    const receiptId = String(batch.receiptId || '').trim();
    const list = Array.isArray(batch.citations) ? batch.citations : [];
    const citations = list
      .filter((c) => c && typeof c === 'object')
      .map((c) => ({
        title: String(c.title || c.label || c.sourceUrl || c.url || '外部参考来源').trim(),
        url: safeDisplayUrl(c.sourceUrl || c.url || c.href || ''),
        domain: String(c.domain || c.host || '').trim(),
        excerpt: String(c.excerpt || c.snippet || '').trim()
      }));
    if (citations.length || receiptId) {
      out.push({ receiptId, citations });
    }
  }
  return out;
}

export function renderWorkshopSearchReceiptsHTML(searches, scopeRejections, { esc = (s) => String(s ?? ''), mobile = false } = {}) {
  const normalized = normalizeWorkshopSearchReceipts(searches);
  const rejections = Array.isArray(scopeRejections) ? scopeRejections.filter(Boolean) : [];
  if (!normalized.length && !rejections.length) return '';
  const totalCitations = normalized.reduce((sum, b) => sum + b.citations.length, 0);
  const searchBlock = normalized.length ? `
    <details class="ws-web-receipts" data-ws-web-receipts style="margin-top:6px;padding:7px 9px;border-radius:8px;border:1px solid var(--border-subtle);background:var(--bg-surface);font-size:12px;">
      <summary style="cursor:pointer;font-weight:600;color:var(--text-secondary);">
        资料检索回执（${normalized.length} 次检索 · ${totalCitations} 条引用来源 · 外部参考只读）
      </summary>
      <div style="display:flex;flex-direction:column;gap:6px;margin-top:6px;">
        ${normalized.map((batch, bi) => `
          <div style="display:flex;flex-direction:column;gap:4px;">
            ${batch.receiptId ? `<span style="font-size:11px;color:var(--text-muted);">回执 #${bi + 1} · ${esc(batch.receiptId)}</span>` : ''}
            ${batch.citations.map((c) => `
              <div style="padding:5px 7px;border-radius:6px;background:var(--bg-elevated);border:1px solid var(--border-subtle);display:flex;flex-direction:column;gap:2px;">
                <strong style="font-size:12px;">${esc(c.title)}</strong>
                ${c.url ? `<span style="font-size:11px;color:var(--text-muted);word-break:break-all;">${esc(c.url)}</span>` : (c.domain ? `<span style="font-size:11px;color:var(--text-muted);">${esc(c.domain)}</span>` : '')}
                ${c.excerpt ? `<span style="font-size:11.5px;color:var(--text-secondary);line-height:1.45;">${esc(c.excerpt.slice(0, 180))}${c.excerpt.length > 180 ? '…' : ''}</span>` : ''}
              </div>
            `).join('')}
          </div>
        `).join('')}
      </div>
    </details>
  ` : '';
  const rejectionBlock = rejections.length ? `
    <div class="ws-scope-rejections" data-ws-scope-rejections style="margin-top:5px;padding:6px 8px;border-radius:8px;border:1px solid var(--border-subtle);background:var(--bg-surface);font-size:11.5px;color:var(--text-muted);">
      本轮有 ${rejections.length} 项越出当前分区范围的写入请求已按「只改本区」拦截；如需改其他模块请切换为「修改整卡」。
    </div>
  ` : '';
  return `<div class="${mobile ? 'm-ws-receipts-wrap' : 'ws-receipts-wrap'}">${searchBlock}${rejectionBlock}</div>`;
}

export function computeAdoptDisabledReason({
  busy = false,
  guided = false,
  projectId = '',
  generationComplete = true,
  incompleteStepTitle = '',
  awaitingProposals = false,
  canEdit = true,
  dirty = false,
  saveError = ''
} = {}) {
  if (awaitingProposals) return '当前有待审核提案，请先批准或退回后再采用。';
  if (saveError) return '当前草稿存在未解决的保存错误，请先修复或重新读取后再采用。';
  if (busy) return '正在保存草稿或执行操作，请等待完成后再采用。';
  if (dirty) return '当前有尚未保存的修改，请先保存草稿后再采用。';
  if (projectId && (!canEdit || guided || !generationComplete)) {
    return incompleteStepTitle
      ? `采用前请先补齐必要内容：${incompleteStepTitle}`
      : '请先完成当前分步制卡的必要步骤后再采用。';
  }
  return '';
}

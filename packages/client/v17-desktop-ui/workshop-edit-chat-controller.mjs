// Shared dual-end controller for backend-authoritative ordinary card edit-chats.
// Reuses pure mapping/guards from G4's workshop-conversation.mjs without duplicating persistence.
// Strictly follows A1 22:00 / 23:01 / 23:14 / 23:21 contracts:
// - Enabled ONLY for registered non-project sillytavern / agent-tavern works when editChats===true.
// - Entering/switching reads `api.agents.readEditChats` WITHOUT calling `api.agents.open`.
// - Each chatId receives its own isolated runtime `sessionId` on active send.
// - Monotonic per-work read generation discards late read responses after chat switches.
// - Never retries `agents.run`; uncertain/failed/cancelled outcomes reconcile via read-only `readEditChats`.

import {
  applyEditChatError,
  applyEditChatReceipt,
  buildEditChatRunPayload,
  canSendOnEditChat,
  createBlankEditChatSession,
  describeEditChatError,
  markEditChatTurnPending,
  mergeEditChatsIntoBucket,
  projectEditChatToUiSession
} from './workshop-conversation.mjs';

const ELIGIBLE_RUNTIMES = new Set(['sillytavern', 'agent-tavern']);

export function canClearWorkshopDraftAfterConfirm({
  expectedScopeKey = '',
  actualScopeKey = '',
  expectedRequestId = '',
  actualRequestId = '',
  expectedEditGen = null,
  actualEditGen = null,
  currentDraftText = null,
  sentInputText = null
} = {}) {
  if (!expectedScopeKey || !actualScopeKey || expectedScopeKey !== actualScopeKey) return false;
  if (!expectedRequestId || !actualRequestId || expectedRequestId !== actualRequestId) return false;
  if (!Number.isInteger(expectedEditGen) || !Number.isInteger(actualEditGen) || expectedEditGen !== actualEditGen) {
    return false;
  }
  if (typeof currentDraftText !== 'string' || typeof sentInputText !== 'string') return false;
  // Strict verbatim equality — never trim whitespace (e.g. " 改名 " vs "改名").
  return currentDraftText === sentInputText;
}

/**
 * Pure cold-open recovery descriptor for failed/cancelled edit-chat turns (W1 03:28).
 * Strictly binds formal (runtimeId, workId, chatId, requestId, safe integer revision >= 0).
 * Never injects failed turns into committed `messages`, never defaults missing revision to 0,
 * never unlocks `unknown`, and never auto-sends.
 */
function isRealNonNegInt(v) {
  return Number.isSafeInteger(v) && v >= 0;
}

function normalizeScopeStr(v) {
  return typeof v === 'string' ? v.trim() : '';
}

export function getRecoverableEditChatInput(session, expectedScope = null) {
  if (!session || typeof session !== 'object') return null;
  const phase = String(session.last?.phase || '');
  if (phase !== 'failed' && phase !== 'cancelled') return null;
  const input = session.last?.input;
  if (typeof input !== 'string' || !input.length) return null;
  const runtimeId = normalizeScopeStr(session.runtimeId || session.scope?.runtimeId || expectedScope?.runtimeId);
  const workId = normalizeScopeStr(session.workId || session.scope?.workId || expectedScope?.workId);
  const chatId = normalizeScopeStr(session.chatId || session.id);
  const requestId = normalizeScopeStr(session.last?.requestId);
  const revision = session.revision;
  if (!runtimeId || !workId || !chatId || !requestId || !isRealNonNegInt(revision)) return null;
  if (expectedScope && typeof expectedScope === 'object') {
    if (normalizeScopeStr(expectedScope.runtimeId) && normalizeScopeStr(expectedScope.runtimeId) !== runtimeId) return null;
    if (normalizeScopeStr(expectedScope.workId) && normalizeScopeStr(expectedScope.workId) !== workId) return null;
    if (normalizeScopeStr(expectedScope.chatId) && normalizeScopeStr(expectedScope.chatId) !== chatId) return null;
    if (normalizeScopeStr(expectedScope.requestId) && normalizeScopeStr(expectedScope.requestId) !== requestId) return null;
    if (expectedScope.revision !== undefined && (!isRealNonNegInt(expectedScope.revision) || expectedScope.revision !== revision)) return null;
  }
  return { runtimeId, workId, chatId, requestId, phase, revision, input };
}

/**
 * Guards explicit user-initiated restore of a failed/cancelled `last.input` back into the draft box.
 * Enforces paired equality of all 5 identity fields (runtimeId, workId, chatId, requestId, safe integer revision >= 0)
 * across expectedScope, actualScope, AND recovered. Rejects empty objects, missing revisions, and unknown turns.
 */
export function resolveEditChatInputRestore({
  expectedScope = null,
  actualScope = null,
  recovered = null,
  currentDraft = '',
  confirmOverwrite = false
} = {}) {
  if (!recovered || typeof recovered !== 'object') return { ok: false, reason: 'missing' };
  const recPhase = String(recovered.phase || '');
  if (recPhase !== 'failed' && recPhase !== 'cancelled') return { ok: false, reason: 'invalid-phase' };
  if (typeof recovered.input !== 'string' || !recovered.input.length) return { ok: false, reason: 'missing' };
  if (!expectedScope || typeof expectedScope !== 'object' || !actualScope || typeof actualScope !== 'object') {
    return { ok: false, reason: 'scope-missing' };
  }
  for (const key of ['runtimeId', 'workId', 'chatId', 'requestId']) {
    const exp = normalizeScopeStr(expectedScope[key]);
    const act = normalizeScopeStr(actualScope[key]);
    const rec = normalizeScopeStr(recovered[key]);
    if (!exp || !act || !rec) return { ok: false, reason: `missing:${key}` };
    if (exp !== act || exp !== rec) return { ok: false, reason: `mismatch:${key}` };
  }
  if (!isRealNonNegInt(expectedScope.revision) || !isRealNonNegInt(actualScope.revision) || !isRealNonNegInt(recovered.revision)) {
    return { ok: false, reason: 'missing:revision' };
  }
  if (expectedScope.revision !== actualScope.revision || expectedScope.revision !== recovered.revision) {
    return { ok: false, reason: 'mismatch:revision' };
  }
  const cur = typeof currentDraft === 'string' ? currentDraft : '';
  if (cur.length > 0 && cur !== recovered.input && !confirmOverwrite) {
    return { ok: false, reason: 'draft-not-empty', needsConfirm: true };
  }
  return { ok: true, value: recovered.input, unchanged: cur === recovered.input };
}

export function isEligibleWorkshopEditChatWork({ card, api, toBackendRuntimeId } = {}) {
  const enabled = Boolean(
    api?.getBoot?.()?.capabilities?.agentHarness?.editChats === true
    && typeof api?.agents?.readEditChats === 'function'
  );
  if (!enabled || !card || typeof card !== 'object') {
    return { eligible: false, runtimeId: '', workId: '', workKey: '' };
  }
  if (card.projectId || card.draftOnly || card.autoDraftRunning || card.registered === false) {
    return { eligible: false, runtimeId: '', workId: '', workKey: '' };
  }
  const rawRt = card.runtimeId || (typeof toBackendRuntimeId === 'function' ? toBackendRuntimeId(card.systemId) : '');
  const runtimeId = String(rawRt || '').trim();
  if (!ELIGIBLE_RUNTIMES.has(runtimeId)) {
    return { eligible: false, runtimeId: '', workId: '', workKey: '' };
  }
  const workId = String(card.workId || '').trim();
  if (!workId || workId.startsWith('draft-')) {
    return { eligible: false, runtimeId: '', workId: '', workKey: '' };
  }
  return { eligible: true, runtimeId, workId, workKey: `${runtimeId}::${workId}` };
}

function defaultRequestId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `wsc-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e9).toString(36)}`;
}

function protectMergedBucketUnknowns(currentBucket, nextBucket, requestedChatId = '') {
  if (!nextBucket || !Array.isArray(nextBucket.sessions)) return nextBucket;
  const prevList = Array.isArray(currentBucket?.sessions) ? currentBucket.sessions : [];
  if (!prevList.length) return nextBucket;
  const prevById = new Map(prevList.map((s) => [s?.chatId || s?.id, s]).filter(([k]) => Boolean(k)));
  const merged = nextBucket.sessions.map((incoming) => {
    const cid = incoming?.chatId || incoming?.id;
    const prev = cid ? prevById.get(cid) : null;
    if (!prev || prev.last?.phase !== 'unknown') return incoming;
    const liveReqId = String(prev.last.requestId || '').trim();
    const prevRev = prev.persisted === true && Number.isInteger(prev.revision) ? prev.revision : 0;
    const incomingRev = Number.isInteger(incoming?.revision) ? incoming.revision : 0;
    const incomingReqId = String(incoming?.last?.requestId || '').trim();
    if (!incoming || incoming.loaded === false || !incoming.last) return prev;
    if (liveReqId && incomingReqId !== liveReqId) return prev;
    if (incomingRev <= prevRev) return prev;
    return incoming;
  });
  const seen = new Set(merged.map((s) => s?.chatId || s?.id).filter(Boolean));
  for (const prev of prevList) {
    const cid = prev?.chatId || prev?.id;
    if (cid && !seen.has(cid) && prev.last?.phase === 'unknown') {
      merged.unshift(prev);
      seen.add(cid);
    }
  }
  const prevActiveId = String(currentBucket?.activeSessionId || '').trim();
  const activeSessionId = requestedChatId && merged.some((s) => (s?.chatId || s?.id) === requestedChatId)
    ? requestedChatId
    : (prevActiveId && merged.some((s) => (s?.chatId || s?.id) === prevActiveId)
      ? prevActiveId
      : (nextBucket.activeSessionId && merged.some((s) => (s?.chatId || s?.id) === nextBucket.activeSessionId)
        ? nextBucket.activeSessionId
        : (merged[0]?.chatId || merged[0]?.id || null)));
  return { ...nextBucket, activeSessionId, sessions: merged };
}

export function createWorkshopEditChatController({
  api,
  variant = 'desktop',
  toBackendRuntimeId
} = {}) {
  const runtimeSessionsByChatKey = new Map();
  const openingByChatKey = new Map();
  const readGenerationByWorkKey = new Map();

  const workKeyOf = (scope) => `${String(scope?.runtimeId || '').trim()}::${String(scope?.workId || '').trim()}`;
  const chatKeyOf = (scope, chatId) => `${workKeyOf(scope)}::${String(chatId || '').trim()}`;

  const nextReadGen = (wKey) => {
    const next = (readGenerationByWorkKey.get(wKey) || 0) + 1;
    readGenerationByWorkKey.set(wKey, next);
    return next;
  };
  const currentReadGen = (wKey) => readGenerationByWorkKey.get(wKey) || 0;

  async function enterWork({ scope, currentBucket = null, activeDraftByChatId = null } = {}) {
    if (!scope?.runtimeId || !scope?.workId || typeof api?.agents?.readEditChats !== 'function') {
      return { stale: false, bucket: currentBucket, raw: null };
    }
    const wKey = workKeyOf(scope);
    const gen = nextReadGen(wKey);
    const raw = await api.agents.readEditChats({
      runtimeId: scope.runtimeId,
      workId: scope.workId
    });
    if (currentReadGen(wKey) !== gen) {
      return { stale: true, bucket: currentBucket, raw };
    }
    const rawBucket = mergeEditChatsIntoBucket(currentBucket, raw, { activeDraftByChatId, variant });
    const bucket = protectMergedBucketUnknowns(currentBucket, rawBucket);
    return { stale: false, bucket, raw };
  }

  async function selectChat({ scope, chatId, currentBucket = null, activeDraftByChatId = null, force = false } = {}) {
    const cid = String(chatId || '').trim();
    if (!cid) return { stale: false, bucket: currentBucket, raw: null };
    const sessions = Array.isArray(currentBucket?.sessions) ? currentBucket.sessions : [];
    const target = sessions.find((s) => (s?.chatId || s?.id) === cid) || null;
    const wKey = workKeyOf(scope);

    // Selecting a blank local (never-sent) chat does not call backend or create a fake persisted row.
    if (!force && target && target.persisted === false && target.last?.phase !== 'unknown') {
      nextReadGen(wKey);
      return {
        stale: false,
        bucket: { ...(currentBucket || {}), activeSessionId: cid, sessions },
        raw: null
      };
    }

    if (!force && target && target.persisted === true && target.loaded === true) {
      nextReadGen(wKey);
      return {
        stale: false,
        bucket: { ...(currentBucket || {}), activeSessionId: cid, sessions },
        raw: null
      };
    }

    if (!scope?.runtimeId || !scope?.workId || typeof api?.agents?.readEditChats !== 'function') {
      return { stale: false, bucket: currentBucket, raw: null };
    }

    const gen = nextReadGen(wKey);
    let raw;
    try {
      raw = await api.agents.readEditChats({
        runtimeId: scope.runtimeId,
        workId: scope.workId,
        chatId: cid
      });
    } catch (err) {
      if (currentReadGen(wKey) !== gen) return { stale: true, bucket: currentBucket, raw: null };
      if (String(err?.code || '').toUpperCase() === 'AGENT_CHAT_STALE' && target && (target.persisted === false || target.last?.phase === 'unknown')) {
        return {
          stale: false,
          bucket: { ...(currentBucket || {}), activeSessionId: cid, sessions },
          raw: null
        };
      }
      throw err;
    }
    if (currentReadGen(wKey) !== gen) {
      return { stale: true, bucket: currentBucket, raw };
    }
    const rawBucket = mergeEditChatsIntoBucket(currentBucket, raw, {
      requestedChatId: cid,
      activeDraftByChatId,
      variant
    });
    const bucket = protectMergedBucketUnknowns(currentBucket, rawBucket, cid);
    return { stale: false, bucket, raw };
  }

  function createBlankChat({ scope, currentBucket = null, chatId = '', title = '新对话' } = {}) {
    // A local blank becomes the active chat without a read of its own.
    if (scope?.runtimeId && scope?.workId) nextReadGen(workKeyOf(scope));
    const cid = String(chatId || '').trim() || `wsc-${defaultRequestId()}`;
    const blank = createBlankEditChatSession({ chatId: cid, title });
    const prev = Array.isArray(currentBucket?.sessions) ? currentBucket.sessions : [];
    return {
      session: blank,
      bucket: {
        ...(currentBucket || {}),
        activeSessionId: cid,
        sessions: [blank, ...prev]
      }
    };
  }

  async function ensureSessionForChat({ scope, chatId } = {}) {
    const cid = String(chatId || '').trim();
    if (!scope?.runtimeId || !scope?.workId || !cid) {
      throw new Error('缺少有效的改卡对话作用域或会话编号。');
    }
    const cKey = chatKeyOf(scope, cid);
    const existing = runtimeSessionsByChatKey.get(cKey);
    if (existing) return existing;
    if (openingByChatKey.has(cKey)) return openingByChatKey.get(cKey);
    if (typeof api?.agents?.open !== 'function') {
      throw new Error('当前环境不支持打开改卡助手会话。');
    }
    const opening = (async () => {
      const opened = await api.agents.open({
        kind: 'workshop',
        runtimeId: scope.runtimeId,
        workId: scope.workId
      });
      const sid = String(opened?.sessionId || '').trim();
      if (!sid) throw new Error('未能取得有效的改卡助手会话编号。');
      if (!runtimeSessionsByChatKey.has(cKey)) {
        runtimeSessionsByChatKey.set(cKey, sid);
      }
      return runtimeSessionsByChatKey.get(cKey);
    })();
    openingByChatKey.set(cKey, opening);
    try {
      return await opening;
    } finally {
      openingByChatKey.delete(cKey);
    }
  }

  function prepareSend({ session, requestId = '', input = '' } = {}) {
    const gate = canSendOnEditChat(session);
    if (!gate.allowed) {
      return { ok: false, ...gate };
    }
    const text = String(input ?? '');
    if (!text.trim()) {
      return { ok: false, allowed: false, code: 'AGENT_MESSAGES_INPUT', requestId: '', originalInput: '', reason: '请输入要修改或询问的内容。' };
    }
    const reqId = String(requestId || '').trim() || defaultRequestId();
    const editChat = buildEditChatRunPayload(session);
    const pendingSession = markEditChatTurnPending(session, { requestId: reqId, input: text });
    if (!pendingSession) {
      return { ok: false, allowed: false, code: 'AGENT_CHAT_UNRESOLVED', requestId: '', originalInput: '', reason: '当前会话尚不可发送，请先重新读取核对。' };
    }
    return {
      ok: true,
      requestId: reqId,
      editChat,
      pendingSession,
      messages: [{ role: 'user', text }]
    };
  }

  async function recheckChat({ scope, chatId, currentSession = null, expectedRequestId = '' } = {}) {
    const cid = String(chatId || currentSession?.chatId || currentSession?.id || '').trim();
    if (!cid || !scope?.runtimeId || !scope?.workId || typeof api?.agents?.readEditChats !== 'function') {
      return { ok: false, phase: 'unknown', session: currentSession, raw: null };
    }
    let raw;
    try {
      raw = await api.agents.readEditChats({
        runtimeId: scope.runtimeId,
        workId: scope.workId,
        chatId: cid
      });
    } catch (err) {
      if (String(err?.code || '').toUpperCase() === 'AGENT_CHAT_STALE') {
        try {
          const listRaw = await api.agents.readEditChats({
            runtimeId: scope.runtimeId,
            workId: scope.workId
          });
          const exists = Array.isArray(listRaw?.chats) && listRaw.chats.some((m) => m?.chatId === cid);
          if (!exists) {
            return { ok: false, phase: 'missing', session: currentSession, raw: listRaw };
          }
        } catch {
          return { ok: false, phase: 'unknown', session: currentSession, raw: null, error: describeEditChatError(err) };
        }
      }
      return { ok: false, phase: 'unknown', session: currentSession, raw: null, error: describeEditChatError(err) };
    }
    const meta = (Array.isArray(raw?.chats) ? raw.chats : []).find((m) => m?.chatId === cid) || null;
    const projected = raw?.chat ? projectEditChatToUiSession(raw.chat, { meta, variant }) : null;
    if (!projected) {
      return { ok: false, phase: 'missing', session: currentSession, raw };
    }
    // Never unlock an unresolved turn with a conflicting/different requestId or stale revision.
    // Applies to BOTH persisted chats AND first-send local blank chats (no remote record yet).
    if (currentSession?.last?.phase === 'unknown') {
      const liveReqId = String(currentSession.last.requestId || '').trim();
      const expReqId = String(expectedRequestId || '').trim();
      if (liveReqId && expReqId && liveReqId !== expReqId) {
        return { ok: false, phase: 'unknown', session: currentSession, raw, stale: true, conflict: true };
      }
      const prevRev = currentSession.persisted === true && Number.isInteger(currentSession.revision) ? currentSession.revision : 0;
      const incomingReqId = String(projected.last?.requestId || '').trim();
      if (liveReqId && incomingReqId !== liveReqId) {
        return { ok: false, phase: 'unknown', session: currentSession, raw, stale: true, conflict: true };
      }
      if (projected.revision <= prevRev) {
        return { ok: false, phase: 'unknown', session: currentSession, raw, stale: true };
      }
    } else if (currentSession?.persisted === true) {
      const prevRev = Number.isInteger(currentSession.revision) ? currentSession.revision : 0;
      if (projected.revision < prevRev) {
        return { ok: false, phase: currentSession.last?.phase || 'unknown', session: currentSession, raw, stale: true };
      }
    }
    return {
      ok: true,
      phase: projected.last?.phase || 'completed',
      session: projected,
      raw
    };
  }

  async function sendTurn({
    scope,
    session,
    input,
    requestId = '',
    buildRunParams = null,
    onPendingSession = null,
    onRunStarting = null
  } = {}) {
    const prep = prepareSend({ session, requestId, input });
    if (!prep.ok) {
      return { ok: false, blocked: true, error: prep, session, preserveDraftText: String(input ?? '') };
    }
    const { requestId: reqId, editChat, pendingSession, messages } = prep;
    const cid = editChat.chatId;
    if (typeof onPendingSession === 'function') {
      onPendingSession(pendingSession, reqId);
    }

    let sessionId = '';
    try {
      sessionId = await ensureSessionForChat({ scope, chatId: cid });
    } catch (err) {
      const errOut = applyEditChatError(session, err, { requestId: reqId, input: String(input ?? '') });
      return {
        ok: false,
        sessionId: '',
        requestId: reqId,
        session: errOut.session,
        error: errOut,
        rawError: err,
        unknown: Boolean(errOut.unknown),
        preserveDraftText: String(input ?? '')
      };
    }

    try {
      if (typeof onRunStarting === 'function') {
        onRunStarting({ sessionId, requestId: reqId, editChat, pendingSession });
      }
      const extra = typeof buildRunParams === 'function'
        ? (buildRunParams({ sessionId, requestId: reqId, editChat }) || {})
        : {};
      const runRes = await api.agents.run({
        ...extra,
        sessionId,
        requestId: reqId,
        editChat,
        messages
      });
      const replyText = runRes?.text ?? runRes?.reply ?? runRes?.summary ?? '';
      const applied = applyEditChatReceipt(pendingSession, runRes?.editChat, {
        requestId: reqId,
        userText: String(input ?? ''),
        assistantText: String(replyText),
        variant
      });
      if (applied) {
        return {
          ok: true,
          recovered: false,
          sessionId,
          requestId: reqId,
          session: applied,
          runResult: runRes
        };
      }
      // Receipt lacked a valid editChat envelope -> read-only verify instead of assuming success or resending.
      const checked = await recheckChat({ scope, chatId: cid, currentSession: pendingSession, expectedRequestId: reqId });
      if (checked.ok && checked.phase === 'completed' && checked.session?.last?.requestId === reqId) {
        return {
          ok: true,
          recovered: true,
          sessionId,
          requestId: reqId,
          session: checked.session,
          runResult: runRes
        };
      }
      // Never synthesize ok:true / last:null when editChats is enabled and the backend receipt is missing.
      // Keep the turn locked as unknown with its original requestId and input for read-only verification.
      const fallbackErr = describeEditChatError({ code: 'AGENT_RESPONSE_INVALID' });
      return {
        ok: false,
        sessionId,
        requestId: reqId,
        session: checked.ok ? checked.session : pendingSession,
        error: fallbackErr,
        rawError: Object.assign(new Error(fallbackErr.message), { code: 'AGENT_RESPONSE_INVALID', unknown: true }),
        unknown: true,
        preserveDraftText: String(input ?? '')
      };
    } catch (err) {
      const errOut = applyEditChatError(session, err, { requestId: reqId, input: String(input ?? '') });
      // NEVER retry agents.run; reconcile once via read-only readEditChats.
      const checked = await recheckChat({
        scope,
        chatId: cid,
        currentSession: errOut.session || pendingSession,
        expectedRequestId: reqId
      });
      if (checked.ok && checked.phase === 'completed' && checked.session?.last?.requestId === reqId) {
        return {
          ok: true,
          recovered: true,
          sessionId,
          requestId: reqId,
          session: checked.session,
          raw: checked.raw
        };
      }
      if (checked.ok && (checked.phase === 'failed' || checked.phase === 'cancelled')) {
        return {
          ok: false,
          recovered: false,
          sessionId,
          requestId: reqId,
          session: checked.session,
          error: errOut,
          rawError: err,
          unknown: false,
          preserveDraftText: checked.session?.last?.input || String(input ?? '')
        };
      }
      return {
        ok: false,
        recovered: false,
        sessionId,
        requestId: reqId,
        session: errOut.unknown ? (errOut.session || pendingSession) : (checked.ok ? checked.session : (errOut.session || session)),
        error: errOut,
        rawError: err,
        unknown: Boolean(errOut.unknown || checked.phase === 'unknown'),
        preserveDraftText: String(input ?? '')
      };
    }
  }

  return Object.freeze({
    enterWork,
    selectChat,
    createBlankChat,
    ensureSessionForChat,
    prepareSend,
    sendTurn,
    recheckChat,
    getRuntimeSessionId: (scope, chatId) => runtimeSessionsByChatKey.get(chatKeyOf(scope, chatId)) || '',
    resetRuntimeSessions: () => {
      runtimeSessionsByChatKey.clear();
      openingByChatKey.clear();
      readGenerationByWorkKey.clear();
    }
  });
}

// A bound project owns its review queue and history. Free chats have no such shared owner.
export function workshopBinding(card, chat, toBackendRuntimeId) {
  if (!card) {
    if (!chat?.id) throw new Error('请先选择创作对话。');
    return { key: `general:workshop:${chat.id}`, scope: { kind: 'general', runtimeId: null, workId: null } };
  }
  const runtimeId = card.runtimeId || toBackendRuntimeId(card.systemId);
  const workId = card.workId || card.id;
  return { key: `workshop:${runtimeId}:${workId}`, scope: { kind: 'workshop', runtimeId, workId } };
}

export function guidedDraftText(chat, interactions, input = '') {
  const lines = [];
  for (const message of chat.messages) {
    if (message.localNotice || !message.content) continue;
    if (message.role === 'user') lines.push(`作者：${message.content}`);
    else if (message.role === 'assistant' && lines.length) lines.push(`助手建议：${message.content}`);
  }
  for (const group of interactions ?? []) {
    if (group.status !== 'answered') continue;
    for (const question of group.questions) {
      const answer = group.answers?.find(row => row.id === question.id);
      if (!answer) continue;
      const value = [...(answer.selected ?? []), answer.custom].filter(Boolean).join('、');
      lines.push(`${question.question}\n作者回答：${value}`);
    }
  }
  if (input.trim()) lines.push(input);
  return lines.join('\n\n');
}

// Backend-authoritative manual edit-chat projection (A1 22:00 / W1 workshop-edit-chats.mjs).
// Dynamic desktop ports make browser localStorage unsuitable for committed chat history.
// No message/session/char truncation is applied here; host ledger is the single source of truth.

export function supportsWorkshopEditChats(api) {
  return Boolean(
    api?.getBoot?.()?.capabilities?.agentHarness?.editChats === true
    && typeof api?.agents?.readEditChats === 'function'
  );
}

const EDIT_CHAT_RUNTIMES = new Set(['sillytavern', 'agent-tavern']);

function resolveEditChatRuntimeId(card) {
  const raw = String(card?.runtimeId || card?.systemId || '').trim().toLowerCase();
  if (raw === 'sillytavern' || raw === 'silly-tavern' || raw === 'st') return 'sillytavern';
  if (raw === 'agent-tavern' || raw === 'at') return 'agent-tavern';
  return '';
}

export function shouldUseBackendWorkshopEditChats(card, api) {
  if (!card || card.projectId || card.draftOnly || card.autoDraftRunning) return false;
  const runtimeId = resolveEditChatRuntimeId(card);
  if (!EDIT_CHAT_RUNTIMES.has(runtimeId)) return false;
  const workId = String(card.workId || card.id || '').trim();
  if (!workId || workId.startsWith('draft-')) return false;
  return supportsWorkshopEditChats(api);
}

function projectCommittedMessage(msg, { variant = 'desktop' } = {}) {
  if (!msg || typeof msg !== 'object') return null;
  const role = msg.role === 'user' || msg.role === 'assistant' ? msg.role : '';
  if (!role) return null;
  const content = typeof msg.text === 'string' ? msg.text : (typeof msg.content === 'string' ? msg.content : '');
  const requestId = String(msg.requestId || '').trim();
  const out = {
    id: requestId ? `${requestId}:${role}` : '',
    role,
    content
  };
  if (variant === 'mobile') out.text = content;
  if (requestId) out.requestId = requestId;
  return out;
}

export function createBlankEditChatSession({ chatId, title = '新对话' } = {}) {
  const id = String(chatId || '').trim();
  if (!id) throw new Error('新建改卡对话缺少 chatId。');
  return {
    id,
    chatId: id,
    title: String(title || '新对话').trim() || '新对话',
    revision: 0,
    updatedAt: '',
    persisted: false,
    loaded: true,
    messages: [],
    last: null
  };
}

export function projectEditChatToUiSession(chat, { meta = null, variant = 'desktop' } = {}) {
  if (!chat || typeof chat !== 'object') return null;
  const chatId = String(chat.chatId || meta?.chatId || '').trim();
  if (!chatId) return null;
  const messages = (Array.isArray(chat.messages) ? chat.messages : [])
    .map((m) => projectCommittedMessage(m, { variant }))
    .filter(Boolean);
  const rawLast = chat.last && typeof chat.last === 'object' ? chat.last : null;
  const last = rawLast && ['completed', 'unknown', 'failed', 'cancelled'].includes(rawLast.phase)
    ? {
      requestId: String(rawLast.requestId || ''),
      phase: rawLast.phase,
      input: typeof rawLast.input === 'string' ? rawLast.input : ''
    }
    : null;
  const firstUserText = messages.find((m) => m.role === 'user')?.content || last?.input || '';
  const fallbackTitle = firstUserText.trim().split('\n', 1)[0]?.trim() || '新对话';
  return {
    id: chatId,
    chatId,
    title: String(meta?.title || fallbackTitle || '新对话').trim() || '新对话',
    revision: Number.isInteger(chat.revision) ? chat.revision : (Number.isInteger(meta?.revision) ? meta.revision : 0),
    updatedAt: String(meta?.updatedAt || chat.updatedAt || ''),
    persisted: true,
    loaded: true,
    messages,
    last
  };
}

export function isUncertainEditChatError(error) {
  if (!error) return false;
  if (error.unknown === true) return true;
  const code = String(error.code || '').toUpperCase();
  if (
    code === 'AGENT_CHAT_UNRESOLVED'
    || code === 'AGENT_RESPONSE_INVALID'
    || code === 'RPH_02_NO_RECEIPT'
    || code === 'AGENT_USAGE_RECORD_FAILED'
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

export function markEditChatTurnPending(session, { requestId = '', input = '' } = {}) {
  if (!session || typeof session !== 'object') return null;
  if (session.persisted === true && session.loaded === false) return null;
  if (session.last?.phase === 'unknown') return null;
  const reqId = String(requestId || '').trim();
  if (!reqId) return null;
  return {
    ...session,
    last: {
      requestId: reqId,
      phase: 'unknown',
      input: String(input ?? '')
    }
  };
}

function hasNonEmptyDraft(activeDraftByChatId, chatId) {
  if (!activeDraftByChatId || !chatId) return false;
  if (activeDraftByChatId instanceof Map) return Boolean(String(activeDraftByChatId.get(chatId) || '').trim());
  return Boolean(String(activeDraftByChatId[chatId] || '').trim());
}

export function mergeEditChatsIntoBucket(currentBucket, readResult, {
  requestedChatId = '',
  activeDraftByChatId = null,
  variant = 'desktop'
} = {}) {
  const existingList = Array.isArray(currentBucket?.sessions) ? currentBucket.sessions : [];
  const existingById = new Map(existingList.map((s) => [s.chatId || s.id, s]));
  const metas = Array.isArray(readResult?.chats) ? readResult.chats : [];
  const projectedSelected = readResult?.chat ? projectEditChatToUiSession(readResult.chat, {
    meta: metas.find((m) => m.chatId === readResult.chat.chatId) || null,
    variant
  }) : null;

  const isStaleAgainstPrev = (prev, incomingRev, incomingLast = null, hasDetail = false) => {
    if (!prev || typeof prev !== 'object') return false;
    const prevRev = prev.persisted === true && Number.isInteger(prev.revision) ? prev.revision : 0;
    const nextRev = Number.isInteger(incomingRev) ? incomingRev : 0;
    const prevUnresolved = prev.last?.phase === 'unknown';
    const prevReqId = prevUnresolved ? String(prev.last?.requestId || '').trim() : '';

    // Always protect an unresolved turn — BOTH persisted (e.g. rev 3) AND unpersisted first send (rev 0)!
    if (prevUnresolved) {
      if (!hasDetail || !incomingLast) return true;
      const incomingReqId = String(incomingLast.requestId || '').trim();
      if (prevReqId && incomingReqId !== prevReqId) return true;
      if (incomingLast.phase !== 'unknown' && nextRev <= prevRev) return true;
      return false;
    }
    if (prev.persisted !== true) return false;
    if (nextRev < prevRev) return true;
    return false;
  };

  const merged = [];
  const seenIds = new Set();

  for (const meta of metas) {
    if (!meta || typeof meta !== 'object') continue;
    const chatId = String(meta.chatId || '').trim();
    if (!chatId || seenIds.has(chatId)) continue;
    seenIds.add(chatId);
    const prev = existingById.get(chatId);
    if (projectedSelected && projectedSelected.chatId === chatId) {
      if (isStaleAgainstPrev(prev, projectedSelected.revision, projectedSelected.last, true)) {
        merged.push(prev);
      } else {
        merged.push(projectedSelected);
      }
      continue;
    }
    const metaRev = Number.isInteger(meta.revision) ? meta.revision : 0;
    if (isStaleAgainstPrev(prev, metaRev, null, false)) {
      merged.push(prev);
      continue;
    }
    const sameRevision = prev && prev.persisted && prev.loaded && prev.revision === metaRev;
    if (sameRevision) {
      merged.push({
        ...prev,
        title: String(meta.title || prev.title || '新对话').trim() || '新对话',
        updatedAt: String(meta.updatedAt || prev.updatedAt || '')
      });
    } else {
      merged.push({
        id: chatId,
        chatId,
        title: String(meta.title || prev?.title || '新对话').trim() || '新对话',
        revision: metaRev,
        updatedAt: String(meta.updatedAt || ''),
        persisted: true,
        loaded: false,
        messages: prev?.loaded && Array.isArray(prev.messages) ? prev.messages : [],
        last: null
      });
    }
  }

  // Keep any local blank (not yet persisted) chats AND any already-persisted in-memory chats
  // omitted by a stale/lagging backend read response so nothing silently vanishes.
  for (const prev of existingList) {
    const prevId = prev?.chatId || prev?.id;
    if (!prevId || seenIds.has(prevId)) continue;
    if (prev.persisted === false || (prev.persisted === true && Number.isInteger(prev.revision) && prev.revision > 0)) {
      seenIds.add(prevId);
      merged.push(prev);
    }
  }

  const reqId = String(requestedChatId || '').trim();
  const prevActiveId = String(currentBucket?.activeSessionId || '').trim();
  const prevActive = prevActiveId ? merged.find((s) => (s.chatId || s.id) === prevActiveId) : null;

  let activeSessionId = null;
  if (reqId && merged.some((s) => (s.chatId || s.id) === reqId)) {
    activeSessionId = reqId;
  } else if (prevActive) {
    // Never let a background/late read hijack the author's currently active session.
    void hasNonEmptyDraft(activeDraftByChatId, prevActiveId);
    activeSessionId = prevActiveId;
  } else if (readResult?.activeChatId && merged.some((s) => (s.chatId || s.id) === readResult.activeChatId)) {
    activeSessionId = readResult.activeChatId;
  } else {
    activeSessionId = merged[0]?.chatId || null;
  }

  return {
    activeSessionId,
    sessions: merged,
    source: 'backend-ledger'
  };
}

export function canSendOnEditChat(session) {
  if (!session || typeof session !== 'object') {
    return { allowed: false, code: 'AGENT_CHAT_STALE', requestId: '', originalInput: '', reason: '请先选择有效的改卡对话。' };
  }
  if (session.persisted === true && session.loaded === false) {
    return {
      allowed: false,
      code: 'AGENT_CHAT_LOAD_REQUIRED',
      requestId: '',
      originalInput: '',
      reason: '请先按会话号读取该对话的最新历史与状态，再继续发送。'
    };
  }
  if (session.last?.phase === 'unknown') {
    return {
      allowed: false,
      code: 'AGENT_CHAT_UNRESOLVED',
      requestId: String(session.last.requestId || ''),
      originalInput: typeof session.last.input === 'string' ? session.last.input : '',
      reason: '本对话上一轮结果尚未核实，请先按原请求号核对后再继续发送。'
    };
  }
  return { allowed: true, code: '', requestId: '', originalInput: '', reason: '' };
}

export function buildEditChatRunPayload(session) {
  if (!session || typeof session !== 'object') {
    throw new Error('缺少有效的改卡对话会话。');
  }
  const chatId = String(session.chatId || session.id || '').trim();
  if (!chatId) throw new Error('改卡对话缺少 chatId。');
  const expectedRevision = session.persisted ? (Number.isInteger(session.revision) ? session.revision : 0) : 0;
  return { chatId, expectedRevision };
}

export function applyEditChatReceipt(session, receiptEditChat, {
  requestId = '',
  userText = '',
  assistantText = '',
  variant = 'desktop'
} = {}) {
  if (!session || typeof session !== 'object' || !receiptEditChat || typeof receiptEditChat !== 'object') {
    return null;
  }
  const targetId = String(session.chatId || session.id || '').trim();
  const receiptChatId = String(receiptEditChat.chatId || '').trim();
  if (!targetId || !receiptChatId || receiptChatId !== targetId) return null;

  const reqId = String(requestId || '').trim();
  if (!reqId) return null;
  const nextRevision = receiptEditChat.revision;
  if (!Number.isInteger(nextRevision) || nextRevision <= 0) return null;

  const prevRev = session.persisted && Number.isInteger(session.revision) ? session.revision : 0;
  const prevLast = session.last && typeof session.last === 'object' ? session.last : null;

  // Monotonic revision gate: never roll back a newer revision with a stale/late receipt.
  if (nextRevision < prevRev) return null;

  // Unresolved request gate: only the matching active requestId with a strictly newer revision
  // may settle and unlock an unknown chat.
  if (prevLast?.phase === 'unknown') {
    if (prevLast.requestId && prevLast.requestId !== reqId) return null;
    if (nextRevision <= prevRev) return null;
  } else if (nextRevision === prevRev) {
    const isIdempotentReplay = session.persisted === true
      && prevLast?.phase === 'completed'
      && prevLast?.requestId === reqId;
    if (!isIdempotentReplay) return null;
  }

  const effectiveUserText = String(userText ?? '') !== ''
    ? String(userText ?? '')
    : (prevLast?.requestId === reqId && typeof prevLast.input === 'string' ? prevLast.input : '');
  const messages = Array.isArray(session.messages) ? [...session.messages] : [];
  const alreadyPresent = messages.some((m) => m.requestId === reqId && m.role === 'assistant');
  if (!alreadyPresent) {
    const uMsg = projectCommittedMessage({ requestId: reqId, role: 'user', text: effectiveUserText }, { variant });
    const aMsg = projectCommittedMessage({ requestId: reqId, role: 'assistant', text: String(assistantText ?? '') }, { variant });
    if (uMsg) messages.push(uMsg);
    if (aMsg) messages.push(aMsg);
  }
  const firstUser = messages.find((m) => m.role === 'user')?.content || effectiveUserText;
  return {
    ...session,
    id: targetId,
    chatId: targetId,
    title: session.persisted ? session.title : (firstUser.trim().split('\n', 1)[0]?.trim() || session.title || '新对话'),
    revision: nextRevision,
    persisted: true,
    loaded: true,
    messages,
    last: {
      requestId: reqId,
      phase: 'completed',
      input: effectiveUserText
    }
  };
}

export function describeEditChatError(error) {
  const code = String(error?.code || '').toUpperCase();
  const uncertain = isUncertainEditChatError(error);
  if (code === 'AGENT_CHAT_UNRESOLVED') {
    return { code, message: '本对话上一轮结果未核实，请先按原请求号核对；输入草稿已保留。', preserveDraft: true, reloadRequired: true, blockSend: true, unknown: true };
  }
  if (code === 'AGENT_CHAT_STALE') {
    return { code, message: '改卡对话记录已更新，请重新读取后再发送；输入草稿已保留。', preserveDraft: true, reloadRequired: true, blockSend: false, unknown: false };
  }
  if (code === 'AGENT_REQUEST_DUPLICATE') {
    return { code, message: '该请求已受理，未重复投递；请先读取最新对话状态。', preserveDraft: true, reloadRequired: true, blockSend: true, unknown: false };
  }
  if (code === 'AGENT_CHAT_STORAGE') {
    return { code, message: '无法核对改卡对话记录，已保留原件与当前输入草稿，请勿覆写。', preserveDraft: true, reloadRequired: false, blockSend: true, unknown: false };
  }
  if (code === 'AGENT_RESPONSE_INVALID') {
    return { code, message: '未能核实本轮回复结果，请保留原请求号并先核对状态。', preserveDraft: true, reloadRequired: true, blockSend: true, unknown: true };
  }
  if (uncertain) {
    return {
      code: code || 'REQUEST_OUTCOME_UNKNOWN',
      message: '请求断连或未收到确认回执，结果待核实；已锁定本对话并保留原请求号与草稿，请先核对再决定，切勿重复发送。',
      preserveDraft: true,
      reloadRequired: true,
      blockSend: true,
      unknown: true
    };
  }
  return {
    code: code || 'AGENT_CHAT_ERROR',
    message: String(error?.message || '改卡对话操作未完成，输入草稿已保留。'),
    preserveDraft: true,
    reloadRequired: false,
    blockSend: false,
    unknown: false
  };
}

export function applyEditChatError(session, error, { requestId = '', input = '' } = {}) {
  const info = describeEditChatError(error);
  if (!session || typeof session !== 'object') {
    return { session: null, ...info };
  }
  const prevLast = session.last && typeof session.last === 'object' ? session.last : null;
  const reqId = String(requestId || error?.requestId || '').trim();
  const reqInput = typeof input === 'string' && input !== ''
    ? input
    : (typeof error?.input === 'string' ? error.input : '');
  if (prevLast?.phase === 'unknown') {
    if (prevLast.requestId && reqId && reqId !== prevLast.requestId) {
      // Do not let a stale/other request error overwrite the active unresolved requestId or input.
      return { session, ...info };
    }
    return { session, ...info };
  }
  if (info.unknown) {
    // Only mark the CURRENT in-flight requestId & draft input as unknown;
    // never rewrite a previously completed turn's requestId/input into unknown.
    return {
      session: {
        ...session,
        last: {
          requestId: reqId,
          phase: 'unknown',
          input: reqInput
        }
      },
      ...info
    };
  }
  return { session, ...info };
}

export function reconcileEditChatFromRead(session, readChat, {
  currentInput = '',
  expectedRequestId = '',
  variant = 'desktop'
} = {}) {
  if (!readChat || typeof readChat !== 'object') {
    return { applied: false, stale: false, blocked: session?.last?.phase === 'unknown', session: session || null, restoreInput: '', shouldClearDraft: false };
  }
  const targetId = String(session?.chatId || session?.id || readChat.chatId || '').trim();
  const readChatId = String(readChat.chatId || '').trim();
  if (!targetId || !readChatId || readChatId !== targetId) {
    return { applied: false, stale: false, blocked: session?.last?.phase === 'unknown', session: session || null, restoreInput: '', shouldClearDraft: false };
  }
  const prevRev = session?.persisted && Number.isInteger(session.revision) ? session.revision : 0;
  const nextRev = Number.isInteger(readChat.revision) ? readChat.revision : 0;
  const prevLast = session?.last && typeof session.last === 'object' ? session.last : null;
  const readLast = readChat.last && typeof readChat.last === 'object' ? readChat.last : null;
  const readReqId = String(readLast?.requestId || '').trim();
  const prevUnresolvedReqId = prevLast?.phase === 'unknown' ? String(prevLast.requestId || '').trim() : '';
  const callerExpectedReqId = String(expectedRequestId || '').trim();
  const liveReqId = prevUnresolvedReqId || callerExpectedReqId;

  if (session?.persisted && nextRev < prevRev) {
    return {
      applied: false,
      stale: true,
      blocked: prevLast?.phase === 'unknown',
      session,
      restoreInput: '',
      shouldClearDraft: false
    };
  }
  // Current unresolved requestId ALWAYS takes priority over caller-supplied expectedRequestId.
  // If they conflict, reject immediately and NEVER unlock or clear draft!
  if (prevLast?.phase === 'unknown') {
    if (prevUnresolvedReqId && callerExpectedReqId && callerExpectedReqId !== prevUnresolvedReqId) {
      return {
        applied: false,
        stale: true,
        blocked: true,
        session,
        restoreInput: '',
        shouldClearDraft: false
      };
    }
    if (!prevUnresolvedReqId || readReqId !== prevUnresolvedReqId) {
      return {
        applied: false,
        stale: true,
        blocked: true,
        session,
        restoreInput: '',
        shouldClearDraft: false
      };
    }
    if (readLast?.phase !== 'unknown' && nextRev <= prevRev) {
      return {
        applied: false,
        stale: true,
        blocked: true,
        session,
        restoreInput: '',
        shouldClearDraft: false
      };
    }
  }
  const nextSession = projectEditChatToUiSession(readChat, { meta: session || null, variant });
  const phase = nextSession?.last?.phase || '';
  const lastInput = typeof nextSession?.last?.input === 'string' ? nextSession.last.input : '';
  const liveRaw = String(currentInput ?? '');
  const isSameSendEvidence = Boolean(liveReqId && readReqId === liveReqId);
  if (phase === 'unknown') {
    return {
      applied: true,
      stale: false,
      blocked: true,
      session: nextSession,
      restoreInput: liveRaw === '' ? lastInput : '',
      shouldClearDraft: false
    };
  }
  if (phase === 'failed' || phase === 'cancelled') {
    return {
      applied: true,
      stale: false,
      blocked: false,
      session: nextSession,
      restoreInput: liveRaw === '' ? lastInput : '',
      shouldClearDraft: false
    };
  }
  // Draft clearing requires explicit matching send identity AND exact verbatim equality (no trim!).
  const shouldClearDraft = Boolean(
    phase === 'completed'
    && isSameSendEvidence
    && liveRaw !== ''
    && liveRaw === lastInput
  );
  return {
    applied: true,
    stale: false,
    blocked: false,
    session: nextSession,
    restoreInput: '',
    shouldClearDraft
  };
}

// Per-editChat persistent interaction isolation helpers (c6f36f9 / IP19 ASK-RESUME & ASK-SWITCH).
// Guided projects, draftOnly cards, and general chats continue using sessionId untouched.
// Regular AT/ST edit-chats address interactions strictly by `{ runtimeId, workId, chatId }`
// without ever passing or falling back to a work-level `sessionId`.

export function supportsEditChatInteractions(api) {
  return Boolean(
    supportsWorkshopEditChats(api)
    && api?.getBoot?.()?.capabilities?.agentHarness?.interactions === true
    && typeof api?.agents?.listInteractions === 'function'
    && typeof api?.agents?.submitInteractionAnswer === 'function'
    && typeof api?.agents?.cancelInteraction === 'function'
  );
}

export function editChatInteractionScopeKey({ runtimeId = '', workId = '', chatId = '' } = {}) {
  const rt = String(runtimeId || '').trim();
  const wid = String(workId || '').trim();
  const cid = String(chatId || '').trim();
  if (!rt || !wid || !cid) return '';
  return `editchat:${rt}:${wid}:${cid}`;
}

export function buildEditChatInteractionTarget({ card = null, session = null, api = null } = {}) {
  if (!shouldUseBackendWorkshopEditChats(card, api)) {
    return { mode: 'session', editChat: null, scopeKey: '' };
  }
  const runtimeId = resolveEditChatRuntimeId(card);
  const workId = String(card?.workId || card?.id || '').trim();
  const chatId = String(session?.chatId || session?.id || '').trim();
  const scopeKey = editChatInteractionScopeKey({ runtimeId, workId, chatId });
  if (!session || !chatId || !scopeKey || session.persisted !== true) {
    return { mode: 'empty', editChat: null, scopeKey };
  }
  if (!supportsEditChatInteractions(api)) {
    return { mode: 'unsupported', editChat: null, scopeKey };
  }
  return {
    mode: 'editChat',
    editChat: { runtimeId, workId, chatId },
    scopeKey
  };
}

export function reconcileEditChatInteractionsResponse({
  currentScopeKey = '',
  responseScopeKey = '',
  currentSeq = 0,
  responseSeq = 0,
  interactions = []
} = {}) {
  if (!currentScopeKey || !responseScopeKey || currentScopeKey !== responseScopeKey) {
    return { applied: false, stale: true, reason: 'scope_mismatch', interactions: null };
  }
  if (Number(responseSeq) < Number(currentSeq)) {
    return { applied: false, stale: true, reason: 'out_of_order', interactions: null };
  }
  return {
    applied: true,
    stale: false,
    reason: '',
    interactions: Array.isArray(interactions) ? structuredClone(interactions) : []
  };
}

export function canSubmitEditChatInteraction({
  target = null,
  interactionId = '',
  currentInteractions = []
} = {}) {
  const id = String(interactionId || '').trim();
  if (!target || target.mode !== 'editChat' || !target.editChat || !id) {
    return {
      allowed: false,
      code: 'INTERACTION_NOT_IN_ACTIVE_CHAT',
      reason: '该追问不属于当前对话段，已阻止跨段提交，请重新核对当前对话。',
      payloadBase: null
    };
  }
  const list = Array.isArray(currentInteractions) ? currentInteractions : [];
  const item = list.find((row) => row && (row.interactionId === id || row.id === id)) || null;
  if (!item) {
    return {
      allowed: false,
      code: 'INTERACTION_NOT_IN_ACTIVE_CHAT',
      reason: '该追问不属于当前对话段，已阻止跨段提交，请重新核对当前对话。',
      payloadBase: null
    };
  }
  if (item.status && item.status !== 'pending') {
    return {
      allowed: false,
      code: 'INTERACTION_NOT_PENDING',
      reason: '该追问已处理，无需重复提交。',
      payloadBase: null
    };
  }
  return {
    allowed: true,
    code: '',
    reason: '',
    payloadBase: {
      editChat: {
        runtimeId: target.editChat.runtimeId,
        workId: target.editChat.workId,
        chatId: target.editChat.chatId
      },
      interactionId: id
    }
  };
}

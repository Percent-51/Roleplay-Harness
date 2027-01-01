// SPDX-License-Identifier: AGPL-3.0
// Shared trusted-client bridge for TavernHelper.generate -> stPanelGeneration
// See the panel generation contract in packages/desktop-product/docs/rph-0.2-api.md.

// The same dispatcher runs in the isolated document and the stage carrier.
// Only a legacy publisher (missing field) infers receipt from a longer chat.
export function panelMessageEvents(previousLength, messages, received) {
  const events = [];
  for (let i = previousLength; i < messages.length; i++) {
    if (messages[i].role === 'user') events.push(['message_sent', i]);
    else if (received === undefined) events.push(['message_received', i]);
  }
  if (received && ['normal', 'regenerate', 'continue'].includes(received.type)) {
    const last = messages.at(-1);
    if (last?.role === 'assistant' && !last.is_hidden && last.id && last.id === received.messageId)
      events.push(['message_received', messages.length - 1, received.type]);
  }
  return events;
}

const MAX_PROMPT_BYTES = 8192;
const DEFAULT_MAX_TOKENS = 1024;

// Only the trusted mount can supply a live frame and its cancellation signal.
// An ordinary panel.generate payload cannot select this path by adding fields.
const applicationInputs = new WeakMap();
const applicationReplies = new WeakMap();

export function applicationTextMount(iframe, lease, source, onPanelGenerate) {
  if (!lease?.applicationText || !source || typeof onPanelGenerate !== 'function') return;
  const { messageId, panelIndex, sourceEntryId } = source;
  return port => {
    let active, closed = false, lastId = 0, replyId;
    let gallery = Promise.resolve();
    const readers = new Map();
    const close = () => {
      closed = true;
      active?.controller.abort();
      for (const controller of readers.values()) controller.abort();
      port.close();
    };
    port.addEventListener('close', close, { once: true });
    port.onmessage = async ({ data }) => {
      if (closed || !iframe.isConnected) return close();
      if (data?.cancel === true) {
        if (active?.id === data.id) active.controller.abort();
        readers.get(data.id)?.abort();
        return;
      }
      const id = data?.id;
      if (!Number.isSafeInteger(id) || id <= lastId) return;
      lastId = id;
      const win = iframe.ownerDocument.defaultView;
      const visible = iframe.ownerDocument.visibilityState === 'visible' && iframe.getClientRects().length > 0;
      const activated = visible && win.navigator.userActivation?.isActive;
      const image = typeof data.image === 'string' && typeof data.readOnly === 'boolean' && data.body === undefined;
      // Opening an album may activate the document, but never proves a new
      // picture. Only our own last delivered reply can identify an inline one.
      const inlineReplyId = image && visible && data.readOnly && data.inline === true && replyId;
      const readOnly = image && (data.readOnly || !visible || !(activated || replyId));
      if (!readOnly && (active || !image && (typeof data.body !== 'string' || !activated))) {
        port.postMessage({ id });
        return;
      }
      const controller = new AbortController();
      if (readOnly) readers.set(id, controller);
      else {
        replyId = undefined;
        active = { id, controller };
      }
      // A gallery can contain many images, but the binding owns one live quote.
      // Queue lookups on this mount, not behind another application's prompt.
      gallery = gallery.then(async () => {
        try {
          if (closed || !iframe.isConnected || controller.signal.aborted) return;
          const application = image ? { frameId: lease.frameId, image: data.image, readOnly: readOnly && !inlineReplyId,
            ...(inlineReplyId && { inlineReplyId }) }
            : { frameId: lease.frameId, body: JSON.parse(data.body) };
          const rawInput = {};
          applicationInputs.set(rawInput, { application, signal: controller.signal });
          const result = await onPanelGenerate({ messageId, panelIndex, sourceEntryId, rawInput });
          if (closed || !iframe.isConnected || controller.signal.aborted) return;
          if (image) port.postMessage({ id, image: result.image });
          else {
            replyId = applicationReplies.get(result);
            port.postMessage({ id, text: result.text, stream: application.body.stream === true });
          }
        } catch {
          // The host owns charge and recovery details. Do not echo them to a card.
          if (!closed) port.postMessage({ id });
        } finally {
          if (readOnly) readers.delete(id);
          else active = undefined;
        }
      });
    };
    return close;
  };
}

// Only the parent document that received this exact result can offer to save it.
// Never attach generation IDs, archive bindings or approval data to the guest reply.
const openingReceipts = new WeakMap();

export function createPanelOpeningWriter({ session, messageId, panelIndex, sourceEntryId, cardTitle, checkPanelTurn, onDeclined }) {
  let receipt, pending, stageId, closed = false;
  const invalid = () => Object.assign(new Error('只能采用本面板刚生成的完整开场。'), { code: 'ST_OPENING_INPUT' });
  const empty = value => value && typeof value === 'object' && !Array.isArray(value) && !Object.keys(value).length;
  return {
    received(result) {
      if (closed) throw invalid();
      const issued = openingReceipts.get(result);
      pending?.abort();
      stageId = undefined;
      receipt = issued && issued.messageId === messageId && issued.panelIndex === panelIndex &&
        issued.sourceEntryId === sourceEntryId ? issued : undefined;
      if (receipt) openingReceipts.delete(result);
      return typeof result === 'string' ? result : String(result?.text ?? '');
    },
    async write(args) {
      if (closed) throw invalid();
      if (!session?.reviewGeneratedOpening) {
        if (typeof session?.setChatMessages !== 'function') throw invalid();
        return session.setChatMessages(...args);
      }
      const [rows, options = {}] = args;
      const row = rows?.[0];
      if (receipt && receipt.expectedRevision !== '0' && checkPanelTurn && session.reviewPanelTurn) {
        if (pending) throw invalid();
        const source = receipt, prior = stageId;
        receipt = stageId = undefined;
        pending = new AbortController();
        try {
          const staged = await session.reviewPanelTurn({ receipt: source, cardTitle, frameSignal: pending.signal,
            args, stageId: prior, checkPanelTurn, onDeclined });
          if (staged) {
            pending.signal.throwIfAborted();
            receipt = source;
            stageId = staged;
            return { status: 'staged', saved: false };
          }
          return;
        } finally { pending = undefined; }
      }
      if (pending || !receipt || args.length > 2 || !Array.isArray(rows) || rows.length !== 1 ||
          row?.message_id !== 0 || row.message !== receipt.text || !options || typeof options !== 'object' || Array.isArray(options) ||
          Object.keys(options).some(key => key !== 'refresh') || ![undefined, 'affected', 'all'].includes(options.refresh) ||
          Object.keys(row).some(key => !['message_id', 'message', 'name', 'role', 'is_hidden', 'extra', 'data'].includes(key)) ||
          (Object.hasOwn(row, 'name') && row.name !== cardTitle) || (Object.hasOwn(row, 'role') && row.role !== 'assistant') ||
          (Object.hasOwn(row, 'is_hidden') && row.is_hidden !== false) || (Object.hasOwn(row, 'extra') && !empty(row.extra)) ||
          (Object.hasOwn(row, 'data') && !empty(row.data))) throw invalid();
      const original = receipt;
      receipt = undefined;
      pending = new AbortController();
      try { await session.reviewGeneratedOpening(original, cardTitle, pending.signal); }
      finally { pending = undefined; }
    },
    close() { closed = true; receipt = stageId = undefined; pending?.abort(); }
  };
}

function unsupportedContext() {
  return Object.assign(new Error('此面板要求的生成方式暂不支持，未发送请求。'), { code: 'ST_PANEL_GENERATE_CONTEXT' });
}

function chatInjection(raw) {
  if (!Array.isArray(raw.injects) || raw.injects.length !== 1 || raw.should_stream !== false ||
      Object.keys(raw).some(key => !['injects', 'should_stream'].includes(key))) throw unsupportedContext();
  const [item] = raw.injects;
  const allowed = ['role', 'position', 'depth', 'content', 'should_write_to_chat', 'should_scan'];
  // The newer helper omits the legacy write flag on a temporary, depth-zero injection.
  const temporary = item?.position === 'in_chat' && item.depth === 0 &&
    typeof item.should_scan === 'boolean' && !('should_write_to_chat' in item);
  if (item?.role !== 'user' || !['in_chat', 'before_char'].includes(item.position) ||
      item.depth !== undefined && item.depth !== 0 || !temporary && item.should_write_to_chat !== false ||
      item.should_scan !== undefined && typeof item.should_scan !== 'boolean' ||
      Object.keys(item).some(key => !allowed.includes(key))) throw unsupportedContext();
  if (typeof item.content !== 'string' || !item.content.trim())
    throw Object.assign(new Error('临时消息没有正文。'), { code: 'ST_PANEL_GENERATE_INPUT' });
  return { content: item.content, context: { mode: 'chat', shouldScan: item.should_scan ?? false } };
}

export function normalizePanelGenerateArgs(raw) {
  if (applicationInputs.has(raw)) {
    const value = applicationInputs.get(raw);
    applicationInputs.delete(raw);
    return value;
  }
  let prompt = '';
  let maxTokens = DEFAULT_MAX_TOKENS;
  if (typeof raw === 'string') {
    prompt = raw;
  } else if (raw && typeof raw === 'object') {
    if (Object.hasOwn(raw, 'injects')) return chatInjection(raw);
    if (typeof raw.prompt === 'string' && raw.prompt.trim()) prompt = raw.prompt;
    else if (typeof raw.user_input === 'string' && raw.user_input.trim()) prompt = raw.user_input;
    else if (typeof raw.inject_prompt === 'string' && raw.inject_prompt.trim()) prompt = raw.inject_prompt;
    else if (typeof raw.input === 'string' && raw.input.trim()) prompt = raw.input;
    else if (typeof raw.text === 'string' && raw.text.trim()) prompt = raw.text;
    const rawMax = raw.maxTokens ?? raw.max_tokens;
    if (rawMax !== undefined && rawMax !== null && rawMax !== '') {
      const n = Number(rawMax);
      if (Number.isInteger(n) && n >= 1 && n <= 4096) maxTokens = n;
    }
  }
  const cleanPrompt = String(prompt ?? '').trim();
  if (!cleanPrompt) {
    throw Object.assign(new Error('卡内生成请求缺少非空提示正文。'), { code: 'ST_PANEL_GENERATE_INPUT' });
  }
  const byteLen = new TextEncoder().encode(cleanPrompt).byteLength;
  if (byteLen > MAX_PROMPT_BYTES) {
    throw Object.assign(new Error(`提示正文超过 ${MAX_PROMPT_BYTES} 字节上限（当前 ${byteLen} 字节）。`), { code: 'ST_PANEL_GENERATE_LIMIT' });
  }
  return { prompt: cleanPrompt, maxTokens };
}

export function buildStPanelGeneratePrepareRequest({
  snapshot,
  messageId,
  panelIndex = 0,
  sourceEntryId = null,
  prompt,
  maxTokens,
  content,
  context,
  application,
  approvalScope
} = {}) {
  const bindingId = snapshot?.archiveBinding?.bindingId;
  const scope = snapshot?.archiveBinding?.scope;
  const cardRevision = snapshot?.cardUiIdentity?.cardRevision;
  const expectedRevision = snapshot?.revision !== undefined && snapshot?.revision !== null
    ? String(snapshot.revision).trim()
    : '';
  if (!bindingId || !scope || typeof scope !== 'object') {
    throw Object.assign(new Error('当前存档未绑定正式会话上下文，无法发起卡内生成。'), { code: 'PLAY_ARCHIVE_RETIRED' });
  }
  if (!cardRevision || !expectedRevision) {
    throw Object.assign(new Error('当前卡片或存档修订缺失，请刷新后再试。'), { code: 'ST_PANEL_GENERATE_STALE' });
  }
  if (context !== undefined && (context?.mode !== 'chat' || typeof context.shouldScan !== 'boolean' ||
      typeof content !== 'string' || prompt !== undefined || maxTokens !== undefined || approvalScope === 'session'))
    throw unsupportedContext();
  if (application && (context || prompt !== undefined || content !== undefined || maxTokens !== undefined || approvalScope))
    throw unsupportedContext();
  const normalized = application ? { application } : context === undefined ? normalizePanelGenerateArgs({ prompt, maxTokens }) : { prompt: content, context };
  return {
    binding: {
      bindingId: String(bindingId),
      scope: {
        workspaceId: String(scope.workspaceId || ''),
        runtimeId: String(scope.runtimeId || ''),
        workId: String(scope.workId || ''),
        sessionId: String(scope.sessionId || ''),
        branchId: String(scope.branchId || '')
      }
    },
    prepareInput: {
      bindingId: String(bindingId),
      scope: {
        workspaceId: String(scope.workspaceId || ''),
        runtimeId: String(scope.runtimeId || ''),
        workId: String(scope.workId || ''),
        sessionId: String(scope.sessionId || ''),
        branchId: String(scope.branchId || '')
      },
      cardRevision: String(cardRevision),
      expectedRevision,
      messageId: String(messageId || 'opening'),
      panelIndex: Number.isSafeInteger(panelIndex) && panelIndex >= 0 ? panelIndex : 0,
      sourceEntryId: sourceEntryId == null ? null : String(sourceEntryId),
      ...normalized,
      ...(approvalScope === 'once' || approvalScope === 'session' ? { approvalScope } : {})
    }
  };
}

export function formatStPanelGenerateError(error) {
  const code = String(error?.code || '').trim();
  switch (code) {
    case 'HOST_02_INPUT':
      return '卡内生成参数不合法（HOST_02_INPUT）。';
    case 'PLAY_ARCHIVE_RETIRED':
    case 'PLAY_SCOPE_INVALID':
      return '当前存档或分支已切换（PLAY_ARCHIVE_RETIRED），请返回当前楼层后重新触发。';
    case 'ST_AUTHOR_PANEL_SCOPE':
      return '仅当前已启用助手楼的作者面板可发起受控生成（ST_AUTHOR_PANEL_SCOPE）。';
    case 'ST_PANEL_GENERATE_INPUT':
      return '卡内提示正文不合规（ST_PANEL_GENERATE_INPUT），仅支持纯文本且不得含角色伪装或密钥。';
    case 'ST_PANEL_GENERATE_CONTEXT':
      return '此面板要求的生成方式暂不支持，未发送请求。';
    case 'ST_CONTEXT_BUDGET_EXCEEDED':
    case 'MODEL_OUTPUT_CAP_INVALID':
      return '本次上下文和输出要求超出了当前模型或预设的容量，请核对设置。';
    case 'ST_PANEL_GENERATE_LIMIT':
      return '提示正文或最大生成长度超出限制（输入上限 8 KiB，输出 1–4096 Token）。';
    case 'ST_PANEL_GENERATE_MODEL':
      return '当前主力模型未就绪（ST_PANEL_GENERATE_MODEL），请先在设置中检查模型配置。';
    case 'ST_PANEL_GENERATE_DENIED':
      return '已取消或未确认本次卡内生成（ST_PANEL_GENERATE_DENIED），未产生调用。';
    case 'ST_PANEL_GENERATE_STALE':
      return '报价已过期、已使用，或存档/模型/卡片已变化（ST_PANEL_GENERATE_STALE），请重新发起确认。';
    case 'TURN_BUSY':
    case 'ST_SESSION_BUSY':
      return '当前会话仍在发送或结算中（TURN_BUSY），请稍后再试。';
    case 'ST_PANEL_GENERATE_CANCELLED':
      return '已中止本次卡内生成（ST_PANEL_GENERATE_CANCELLED）。';
    case 'ST_PANEL_GENERATE_TIMEOUT':
      return '本次卡内生成已超时，未自动重试，请先核对用量。';
    case 'ST_PANEL_GENERATE_FAILED':
      return '未能取得可交付的完整生成文本（ST_PANEL_GENERATE_FAILED）。';
    default:
      return String(error?.publicMessage || error?.message || '卡内生成未完成，未自动重试。');
  }
}

/**
 * Executes the strict 4-step stPanelGeneration contract from trusted host client code.
 * The guest receives only text or a validated raster, never the quote, approval or credentials.
 */
export async function runStPanelGenerationBridge({
  api,
  snapshot,
  messageId,
  panelIndex = 0,
  sourceEntryId = null,
  prompt,
  maxTokens,
  content,
  context,
  application,
  signal,
  approvalScope,
  confirmWithUser,
  onStateChange = () => {}
} = {}) {
  if (!api?.stPanelGeneration?.prepare || !api?.stPanelGeneration?.generate) {
    throw Object.assign(new Error('当前宿主未开放卡内受控生成服务（stPanelGeneration）。'), { code: 'ST_PANEL_GENERATE_DENIED' });
  }
  const { binding, prepareInput } = buildStPanelGeneratePrepareRequest({
    snapshot,
    messageId,
    panelIndex,
    sourceEntryId,
    prompt,
    maxTokens,
    content,
    context,
    application,
    approvalScope
  });
  const picture = application?.image !== undefined;
  let preview = picture ? '' : application ? JSON.stringify(application.body.messages, null, 2) : prepareInput.prompt;
  signal?.throwIfAborted();
  onStateChange({ phase: 'preparing', prompt: preview });
  let ticket = await api.stPanelGeneration.prepare(prepareInput);
  if (picture && ['attached', 'missing'].includes(ticket?.status)) {
    signal?.throwIfAborted();
    return { image: ticket.image };
  }
  if (!ticket || typeof ticket.requestId !== 'string' || !ticket.requestId) {
    throw Object.assign(new Error('宿主未返回有效报价单。'), { code: 'ST_PANEL_GENERATE_FAILED' });
  }
  const cancelActive = async () => {
    try {
      await api.stPanelGeneration.cancel({ ...binding, requestId: ticket.requestId });
    } catch { /* best-effort cancel */ }
  };
  const revokeActive = async () => {
    try {
      await api.stPanelGeneration.revoke({ ...binding, requestId: ticket.requestId });
    } catch { /* best-effort revoke */ }
  };

  if (application && (ticket.terms?.application !== true || Boolean(ticket.terms.image) !== picture ||
      picture && (application.readOnly || !['once', 'session'].includes(ticket.authorization) ||
        application.inlineReplyId && ticket.authorization !== 'once' ||
        typeof ticket.preview !== 'string' || !ticket.preview))) {
    await cancelActive();
    throw unsupportedContext();
  }
  if (picture) preview = ticket.preview;
  if (signal?.aborted) {
    await cancelActive();
    signal.throwIfAborted();
  }
  signal?.addEventListener('abort', cancelActive, { once: true });
  try {
    // Strictly honor prepare.authorization:
    // 'default' | 'card' | 'session' -> direct generate with ZERO modal interruption;
    // 'once' (or legacy ticket without authorization) -> require explicit confirmation (with optional 'session' scope upgrade).
    const authMode = typeof ticket.authorization === 'string' ? ticket.authorization : '';
    if (context && (authMode !== 'once' || ticket.terms?.context?.mode !== context.mode ||
        ticket.terms.context.shouldScan !== context.shouldScan || ticket.terms.scope !== undefined)) {
      await revokeActive();
      throw unsupportedContext();
    }
    const directAuthorized = picture ? authMode === 'session' : !context && (authMode === 'default' || authMode === 'card' || authMode === 'session'
      || ticket.sessionApproved === true || ticket.autoApproved === true);
    let confirmation = typeof ticket.confirmation === 'string' && ticket.confirmation ? ticket.confirmation : '';
    let approveApplicationSession = false;
    if (!directAuthorized) {
      onStateChange({ phase: 'confirming', ticket, prompt: preview, cancel: cancelActive, revoke: revokeActive });
      const decision = typeof confirmWithUser === 'function'
        ? await confirmWithUser({ ticket, prompt: preview, cardTitle: snapshot?.title || '', ...(signal && { signal }) })
        : false;
      signal?.throwIfAborted();
      const approved = decision === true || (decision && typeof decision === 'object' && decision.approved === true);
      const chosenScope = decision && typeof decision === 'object' && decision.scope === 'session' ? 'session' : 'once';
      if (!approved || picture && decision?.image !== true) {
        await revokeActive();
        onStateChange({ phase: 'revoked', ticket });
        throw Object.assign(new Error('玩家已拒绝本次卡内生成请求。'), { code: 'ST_PANEL_GENERATE_DENIED' });
      }
      if (application) {
        approveApplicationSession = chosenScope === 'session';
      } else if (!context && chosenScope === 'session' && ticket.terms?.scope !== 'session') {
        // Revoke the initial 'once' quote cleanly and re-prepare with approvalScope: 'session'
        await revokeActive();
        const sessionReq = buildStPanelGeneratePrepareRequest({
          snapshot,
          messageId,
          panelIndex,
          sourceEntryId,
          prompt,
          maxTokens,
          approvalScope: 'session'
        });
        ticket = await api.stPanelGeneration.prepare(sessionReq.prepareInput);
        if (!ticket || typeof ticket.requestId !== 'string' || !ticket.requestId) {
          throw Object.assign(new Error('宿主未返回有效会话报价单。'), { code: 'ST_PANEL_GENERATE_FAILED' });
        }
      }
      confirmation = await api.stPanelGeneration.approve(ticket.card,
        approveApplicationSession ? { ...ticket.terms, scope: 'session' } : ticket.terms);
    }

    signal?.throwIfAborted();
    onStateChange({ phase: 'generating', ticket, prompt: preview, cancel: cancelActive });
    try {
      const generated = await api.stPanelGeneration.generate({
        ...binding,
        requestId: ticket.requestId,
        ...(approveApplicationSession && { approvalScope: 'session' }),
        ...(confirmation ? { confirmation } : {})
      });
      if (picture) {
        signal?.throwIfAborted();
        onStateChange({ phase: 'done', ticket, authorization: authMode });
        return { image: generated?.image };
      }
      const text = typeof generated?.text === 'string' ? generated.text : '';
      onStateChange({ phase: 'done', ticket, text, authorization: ticket.authorization || authMode || 'once' });
      const result = { text };
      if (application && text) applicationReplies.set(result, ticket.requestId);
      if (context && prepareInput.messageId === 'opening' && text) {
        openingReceipts.set(result, { text, generationId: ticket.requestId, expectedRevision: prepareInput.expectedRevision,
          scope: binding.scope, cardRevision: prepareInput.cardRevision, messageId: prepareInput.messageId,
          panelIndex: prepareInput.panelIndex, sourceEntryId: prepareInput.sourceEntryId });
      }
      return result;
    } catch (err) {
      onStateChange({ phase: 'error', ticket, error: err });
      throw err;
    }
  } finally {
    signal?.removeEventListener('abort', cancelActive);
  }
}

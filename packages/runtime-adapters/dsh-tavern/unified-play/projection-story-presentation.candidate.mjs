import { runtimeError } from '../adapter.mjs';

function visibleFiles(content) {
  const attachments = [];
  for (const part of content) {
    if (part?.type !== 'file') continue;
    const { name, bytes } = part.attachment ?? {};
    // Storage supplies a display leaf name, not a path or retrieval handle.
    if (typeof name !== 'string' || !name.trim() || /[/\\:\x00-\x1f]/u.test(name) ||
        !Number.isSafeInteger(bytes) || bytes < 0) continue;
    attachments.push({ name, bytes });
  }
  return attachments.length ? { attachments } : {};
}

/** Apply only the official wire surface placement, never reconstruct Agent execution. */
export function currentSurface(records) {
  const nodes = [];
  for (const record of records) {
    if (record.type !== 'event') continue;
    const event = record.event;
    if (event.surfaceOp === 'append') nodes.push(event);
    else if (event.surfaceOp?.op === 'replace') {
      const first = nodes.findIndex(node => node.seq === event.surfaceOp.startSeq);
      const last = nodes.findIndex(node => node.seq === event.surfaceOp.endSeq);
      if (first < 0 || last < first) throw runtimeError('DSHT_NATIVE_REPLY', '原生surface替换端点缺失，不能返回不完整历史');
      nodes.splice(first, last - first + 1, event);
    }
  }
  return nodes;
}

export function projectNativePlay({ workId, sessionId, native, view, rendered, pendingOpening = false }) {
  if (native.opening?.header?.id !== sessionId || (view && view.card?.path !== workId)) {
    throw runtimeError('DSHT_VIEW_IDENTITY', '统一前台快照与原作品或会话不符');
  }
  const records = native.opening.records;
  if (!Array.isArray(records)) throw runtimeError('DSHT_NATIVE_REPLY', '原生历史缺少records');
  const nodes = currentSurface(records);
  const lastAssistant = new Map();
  for (const event of nodes) if (event.type === 'assistant/message') lastAssistant.set(event.data.turn, event);
  let messages = [];
  const ids = new Set();
  const userByRequest = new Map();
  for (const event of nodes) {
    if (!['user/message', 'assistant/message'].includes(event.type)) continue;
    const role = event.type === 'user/message' ? 'user' : 'assistant';
    const message = role === 'user' ? event.data : event.data?.message;
    if (!message?.id || ids.has(message.id) || !Array.isArray(message.content)) {
      throw runtimeError('DSHT_NATIVE_REPLY', '原生消息身份缺失或重复');
    }
    // Do not expose system prompts as user messages. Non-user tool inputs stay
    // on the native log; raw tools/reasoning parts remain with their own message.
    if (role === 'user' && !['user', 'retry', 'human'].includes(message.source?.kind)) continue;
    ids.add(message.id);
    const requestId = message.source?.rpcId;
    if (role === 'user' && typeof requestId === 'string' && requestId) {
      userByRequest.set(requestId, userByRequest.has(requestId) ? null : message);
    }
    const turn = event.data.turn;
    const projection = role === 'assistant' && lastAssistant.get(turn) === event
      ? view?.replyProjections?.find(item => item.turn === turn) : undefined;
    const text = projection ? (projection.text ?? projection.parts?.map(part => part.kind === 'markdown'
      ? part.text ?? '' : part.content ?? part.html ?? '').join('') ?? '')
      : message.content.filter(part => part.type === 'text').map(part => part.text).join('');
    messages.push({ messageId: message.id, role, text,
      native: { turn, seq: event.seq, parts: message.content },
      ...(role === 'user' ? visibleFiles(message.content) : {}),
      ...(rendered?.messages?.[message.id] ? { surface: rendered.messages[message.id] } : {}) });
  }
  if (view?.unifiedStoryRows) {
    const storyIds = new Set();
    const requestCounts = new Map();
    for (const row of view.unifiedStoryRows) {
      if (row.role === 'user' && typeof row.requestId === 'string' && row.requestId) {
        requestCounts.set(row.requestId, (requestCounts.get(row.requestId) ?? 0) + 1);
      }
    }
    messages = view.unifiedStoryRows.map(row => {
      if (!row.messageUid || storyIds.has(row.messageUid)) throw runtimeError('DSHT_NATIVE_REPLY', '原生故事消息身份缺失或重复');
      storyIds.add(row.messageUid);
      const event = lastAssistant.get(row.nativeTurn);
      const user = row.role === 'user' && requestCounts.get(row.requestId) === 1 ? userByRequest.get(row.requestId) : null;
      return { messageId: row.messageUid,
        role: ['user', 'assistant'].includes(row.role) ? row.role : 'system', text: row.text,
        native: { story: row.message, turn: row.nativeTurn, parts: event?.data?.message?.content ?? [], toolCalls: row.toolCalls },
        ...(user ? visibleFiles(user.content) : {}),
        ...(rendered?.messages?.[row.messageUid] ? { surface: rendered.messages[row.messageUid] } : {}) };
    });
  }
  const starts = records.filter(record => record.type === 'event' && record.event.type === 'turn/start');
  const latest = starts.at(-1)?.event;
  const end = latest && records.findLast(record => record.type === 'event' &&
    record.event.type === 'turn/end' && record.event.data.turn === latest.data.turn)?.event;
  const running = native.state.running || Boolean(native.state.queue?.length);
  const reason = end?.data?.reason;
  const state = running ? 'running' : reason?.kind === 'aborted' ? 'cancelled'
    : view?.foregroundError || ['error', 'interrupted'].includes(reason?.kind) ? 'error' : 'idle';
  const failure = view?.foregroundError ?? reason;
  const error = state === 'error' ? { code: failure.code || 'DSHT_TURN_FAILED',
    message: typeof failure === 'string' ? failure : failure.message || failure.error?.message || String(failure.kind), retryable: false } : null;
  return { runtimeId: 'dsh-tavern', workId, sessionId,
    revision: JSON.stringify([native.opening.cursor, view?.storageRevision ?? null, view?.updatedAt ?? null,
      native.opening.assistantStream?.revision ?? null, rendered?.revision ?? null, state]),
    readiness: pendingOpening || rendered?.readiness === 'mounting' ? 'mounting' : 'ready',
    messages, generation: { state, runId: latest ? String(latest.seq) : null, ...(error ? { error } : {}) },
    analysis: view?.activity?.busy ? { state: 'running' } : rendered?.analysis?.state !== 'idle' && rendered?.analysis
      ? rendered.analysis : { state: view?.settleStatus === 'error' ? 'error' : 'idle' },
    surface: rendered?.surface ?? null, actions: rendered?.actions ?? [],
    ...(rendered?.pendingAction ? { pendingAction: rendered.pendingAction } : {}),
    ...(rendered?.execution ? { execution: rendered.execution } : {}),
    ...(rendered?.executionPresentation ? {executionPresentation:rendered.executionPresentation} : {}),
    ...(rendered?.layers ? { layers: rendered.layers } : {}),
    // Native-only transient chunks are not mistaken for committed message rows.
    native: { assistantStream: native.opening.assistantStream ?? null, pendingInput: native.state.pendingInput,
      records, storyRevision: view?.unifiedStoryTranscript?.revision },
  };
}

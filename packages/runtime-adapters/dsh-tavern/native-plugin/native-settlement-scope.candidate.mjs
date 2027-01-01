const denied = () => Object.assign(new Error('原结算不属于当前已接纳 Send 的自动交接'), { code: 'DSHT_NATIVE_SETTLEMENT_SCOPE' });
const requireScope = value => { if (!value) throw denied(); };

/** Read-only process-local provenance. The native launcher owns the dependency
 * bindings; browser fields, session names and diagnostic logs grant nothing. */
export function createNativeSettlementScope({ backgroundAgentRunner: runner, getAgent, getSession, readChat,
  readChatForSession, inputEventForTurn, resolveSessionRoundAnchor }) {
  const admissions = new Map(), queued = new Map(), automatic = new Map();
  const events = session => session.snapshotEvents();
  const checkParent = (row, completed) => {
    requireScope(admissions.get(row.sessionId) === row && getSession(row.sessionId) === row.session &&
      getAgent(row.sessionId) === row.agent && row.agent.session === row.session);
    const list = events(row.session), start = list.findLast(event => event.type === 'turn/start');
    const input = inputEventForTurn(row.session, row.turn);
    requireScope(start?.seq === row.startSeq && start.data.turn === row.turn && input?.seq === row.inputSeq &&
      input.data.source?.kind === 'user' && input.data.source.rpcId === row.requestId);
    const end = list.findLast(event => event.seq > row.startSeq && event.type === 'turn/end');
    if (completed) requireScope(end?.data.turn === row.turn && end.data.reason?.kind === 'completed');
    else requireScope(!end && row.agent.phase?.kind === 'running' && row.agent.phase.turn === row.turn);
  };
  const checkChat = (row, chat) => {
    requireScope(chat?.id === row.chatId && chat.sessionId === row.sessionId && ['story', 'script'].includes(chat.mode));
    const commit = chat.nativeCommits?.[row.turn];
    requireScope(commit?.requestId === row.requestId && commit.turn === row.turn);
    const timeline = chat.timeline;
    requireScope(timeline?.schemaVersion === 1);
    const bodies = Object.values(timeline.operations || {}).filter(op => op.kind === 'body' && op.status === 'completed' &&
      op.committedBranchId === timeline.branchId).sort((a, b) => b.committedRevision - a.committedRevision);
    const body = bodies[0];
    requireScope(body?.turn === row.turn && body.background?.role === 'settlement' &&
      ['pending', 'running'].includes(body.background.phase));
    const replies = (chat.messages || []).filter(message => message.role === 'assistant' && message.turn === row.turn &&
      message.nativeAnchor?.turn === row.turn && message.nativeAnchor.input === row.inputSeq);
    requireScope(replies.length === 1);
    const resolved = resolveSessionRoundAnchor(row.session, replies[0].nativeAnchor);
    requireScope(resolved?.input != null && resolved.reply != null);
    if (row.bodyId) requireScope(body.id === row.bodyId && timeline.branchId === row.branchId &&
      body.committedRevision === row.revision);
    return body;
  };

  function captureForeground({ sessionId, requestId }) {
    const session = getSession(sessionId), agent = getAgent(sessionId);
    requireScope(typeof requestId === 'string' && requestId.length > 0 && session && agent?.session === session);
    const start = events(session).findLast(event => event.type === 'turn/start');
    const input = start && inputEventForTurn(session, start.data.turn);
    requireScope(input?.data?.source?.kind === 'user' && input.data.source.rpcId === requestId);
    const prior = admissions.get(sessionId);
    if (prior?.session === session && prior.startSeq === start.seq && prior.requestId === requestId) {
      checkParent(prior, false); return prior.receipt;
    }
    const row = { sessionId, requestId, session, agent, turn: start.data.turn, startSeq: start.seq, inputSeq: input.seq };
    admissions.set(sessionId, row);
    try { checkParent(row, false); } catch (error) { admissions.delete(sessionId); throw error; }
    row.receipt = Object.freeze({ resolveSettlement: request => resolve(row, request),
      release() { if (admissions.get(sessionId) === row) admissions.delete(sessionId); } });
    return row.receipt;
  }

  async function fromForeground(chatId, work) {
    if (!admissions.size) return work();
    const chat = await readChat(chatId), row = admissions.get(chat?.sessionId);
    if (!row) return work();
    checkParent(row, true);
    requireScope(!row.queued);
    row.chatId = chatId;
    const body = checkChat(row, chat);
    Object.assign(row, { queued: true, bodyId: body.id, branchId: chat.timeline.branchId, revision: body.committedRevision });
    queued.set(chatId, row);
    try { return await work(); }
    finally { if (queued.get(chatId) === row) queued.delete(chatId); }
  }

  async function runAutomatic(chatId, signal, work) {
    const row = queued.get(chatId);
    if (!row) return work();
    queued.delete(chatId);
    signal.throwIfAborted(); checkParent(row, true);
    automatic.set(signal, row);
    try { return await work(); }
    finally { if (automatic.get(signal) === row) automatic.delete(signal); }
  }

  async function resolve(row, request) {
    requireScope(request?.purpose === undefined && request?.signal instanceof AbortSignal &&
      request.sessionId !== row.sessionId);
    request.signal.throwIfAborted(); checkParent(row, true);
    const childId = request.sessionId, context = runner.activeRequestContext(childId), taskSignal = runner.activeRequestSignal(childId);
    requireScope(context?.task === 'settlement' && context.parentSessionId === row.sessionId &&
      context.turn === row.turn && context.operationId && automatic.get(taskSignal) === row);
    const child = getSession(childId), agent = getAgent(childId);
    requireScope(child && agent?.session === child && child.header?.parentSession === row.sessionId &&
      runner.requestSession(childId) === child && agent.phase?.kind === 'running');
    const childStart = events(child).findLast(event => event.type === 'turn/start');
    requireScope(childStart?.data.turn === agent.phase.turn);
    const operationId = context.operationId;
    const checkChild = () => {
      const list = events(child);
      requireScope(runner.activeRequestContext(childId) === context && runner.activeRequestSignal(childId) === taskSignal &&
        context.task === 'settlement' && context.parentSessionId === row.sessionId && context.turn === row.turn &&
        context.operationId === operationId && automatic.get(taskSignal) === row &&
        getSession(childId) === child && runner.requestSession(childId) === child && getAgent(childId) === agent &&
        child.header?.parentSession === row.sessionId && agent.phase?.kind === 'running' &&
        agent.phase.turn === childStart.data.turn && list.findLast(event => event.type === 'turn/start')?.seq === childStart.seq &&
        !list.some(event => event.seq > childStart.seq && event.type === 'turn/end'));
    };
    const check = async () => {
      request.signal.throwIfAborted(); taskSignal.throwIfAborted(); checkParent(row, true);
      checkChild();
      const chat = await readChatForSession(row.sessionId);
      // The read is asynchronous: liveness must be checked on BOTH sides.
      request.signal.throwIfAborted(); taskSignal.throwIfAborted(); checkParent(row, true);
      checkChild();
      const body = checkChat(row, chat), op = chat.timeline.operations[operationId];
      requireScope(op?.kind === 'agent' && op.role === 'settlement' && op.status === 'running' &&
        op.roundOperationId === body.id && op.startedSessionId === childId &&
        op.basedOn?.branchId === row.branchId && op.basedOn.revision === row.revision &&
        chat.timeline.revision >= row.revision && chat.timeline.participants?.background?.sessionId === childId);
      if (row.child) requireScope(row.child.context === context && row.child.operationId === op.id && row.child.startSeq === childStart.seq);
      return op;
    };
    const op = await check();
    row.child ??= { context, operationId: op.id, startSeq: childStart.seq };
    return Object.freeze({ parentSessionId: row.sessionId, requestId: row.requestId, chatId: row.chatId,
      turn: row.turn, roundOperationId: row.bodyId, operationId: op.id, childSessionId: childId,
      branchId: row.branchId, revision: row.revision, async assertCurrent() { await check(); return true; } });
  }
  return Object.freeze({ captureForeground, fromForeground, runAutomatic });
}

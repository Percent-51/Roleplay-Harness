import { captureNativeDirectorTask } from './native-director-task.candidate.mjs';
const denied = () => Object.assign(new Error('原导演请求不属于当前已接纳玩家回合的活动演出'), { code: 'DSHT_NATIVE_DIRECTOR_SCOPE' });
const requireScope = value => { if (!value) throw denied(); };

/** The run method stays in the native stage-owner closure. Only control is
 * provided to the trusted launcher; browser fields cannot attach a worker. */
export function createNativeDirectorRequest({ runner, getAgent, getSession, readChatForSession, getActivity,
  inputEventForTurn, resolveSessionRoundAnchor, captureStageTarget }) {
  const admissions = new Map(), active = new Map();
  let disposed = false;
  const events = session => session.snapshotEvents();
  function checkParent(row, runningOnly = false) {
    requireScope(!disposed && admissions.get(row.sessionId) === row && getAgent(row.sessionId) === row.agent &&
      getSession(row.sessionId) === row.session && row.agent.session === row.session);
    const list = events(row.session), start = list.findLast(event => event.type === 'turn/start');
    const input = inputEventForTurn(row.session, row.turn);
    requireScope(start?.seq === row.startSeq && start.data.turn === row.turn && input?.seq === row.inputSeq &&
      input.data.source?.kind === 'user' && input.data.source.rpcId === row.requestId);
    const end = list.findLast(event => event.seq > row.startSeq && event.type === 'turn/end');
    if (!end) requireScope(row.agent.phase?.kind === 'running' && row.agent.phase.turn === row.turn);
    else requireScope(!runningOnly && end.data.turn === row.turn && end.data.reason?.kind === 'completed');
    return !end;
  }
  function checkChat(row, chat, run) {
    requireScope(chat?.sessionId === row.sessionId && typeof chat.id === 'string' && chat.cardPath &&
      ['story', 'script'].includes(chat.mode) && chat.timeline?.schemaVersion === 1);
    const body = Object.values(chat.timeline.operations || {}).findLast(op => op.kind === 'body' && op.turn === row.turn);
    requireScope(body && ['running', 'foreground-completed', 'completed'].includes(body.status));
    const live = getActivity(chat);
    requireScope(live?.role === 'stage-director' && live.busy === true && live.phase === 'running' && live.operationId);
    const running = checkParent(row);
    let sourceKey = null;
    if (body.status === 'running') requireScope(running && body.basedOn?.branchId === chat.timeline.branchId);
    else {
      requireScope(!running && body.committedBranchId === chat.timeline.branchId &&
        chat.nativeCommits?.[row.turn]?.requestId === row.requestId);
      const index = chat.messages?.findLastIndex(message => message.role === 'assistant' && message.turn === row.turn);
      const message = chat.messages?.[index];
      requireScope(message?.nativeAnchor?.turn === row.turn && message.nativeAnchor.input === row.inputSeq);
      const anchor = resolveSessionRoundAnchor(row.session, message.nativeAnchor);
      requireScope(anchor?.input != null && anchor.reply != null);
      sourceKey = captureStageTarget(chat, index).sourceKey;
    }
    const current = { chatId: chat.id, cardPath: chat.cardPath, branchId: chat.timeline.branchId,
      bodyId: body.id, directorId: live.operationId, sourceKey };
    if (run) {
      for (const key of ['chatId', 'cardPath', 'branchId', 'bodyId', 'directorId']) requireScope(current[key] === run[key]);
      if (run.sourceKey) requireScope(current.sourceKey === run.sourceKey);
    }
    return current;
  }
  function captureForeground({ sessionId, requestId }) {
    requireScope(!disposed && typeof runner.activeRequestSignal === 'function');
    const session = getSession(sessionId), agent = getAgent(sessionId);
    requireScope(session && agent?.session === session && typeof requestId === 'string' && requestId);
    const start = events(session).findLast(event => event.type === 'turn/start');
    requireScope(start);
    const prior = admissions.get(sessionId);
    if (prior?.session === session && prior.startSeq === start.seq && prior.requestId === requestId) {
      checkParent(prior, true); return prior.receipt;
    }
    const input = inputEventForTurn(session, start.data.turn);
    // A rejected capture must not retire the already admitted native round.
    requireScope(agent.phase?.kind === 'running' && agent.phase.turn === start.data.turn &&
      input?.data.source?.kind === 'user' && input.data.source.rpcId === requestId &&
      !events(session).some(event => event.seq > start.seq && event.type === 'turn/end'));
    const row = { sessionId, requestId, agent, session, turn: start.data.turn, startSeq: start.seq, inputSeq: input?.seq };
    admissions.set(sessionId, row);
    try { checkParent(row, true); } catch (error) { admissions.delete(sessionId); throw error; }
    row.receipt = Object.freeze({ resolveDirector: request => resolveDirector(row, request),
      resolveDirectorTask: request => resolveDirector(row, request, true),
      release() { if (admissions.get(sessionId) === row) admissions.delete(sessionId); } });
    return row.receipt;
  }
  async function runFromOwner(input, work) {
    const row = admissions.get(input.sessionId);
    if (!row) return work();
    requireScope(input.task === 'stage-director' && input.persistent === false && input.turn === row.turn &&
      input.signal instanceof AbortSignal && !active.has(input.signal));
    input.signal.throwIfAborted(); checkParent(row);
    const chat = await readChatForSession(row.sessionId);
    input.signal.throwIfAborted(); checkParent(row);
    const run = { ...checkChat(row, chat), row, signal: input.signal, taskInput: input };
    active.set(input.signal, run);
    try { return await work(); }
    finally { if (active.get(input.signal) === run) active.delete(input.signal); }
  }
  async function resolveDirector(row, request, taskRequired = false) {
    requireScope(request?.purpose === undefined && request.signal instanceof AbortSignal && request.sessionId !== row.sessionId);
    const childId = request.sessionId, context = runner.activeRequestContext(childId), signal = runner.activeRequestSignal(childId);
    const run = active.get(signal), child = getSession(childId), agent = getAgent(childId);
    requireScope(run?.row === row && context?.task === 'stage-director' && context.parentSessionId === row.sessionId &&
      context.turn === row.turn && child && agent?.session === child && child.header?.parentSession === row.sessionId &&
      runner.requestSession(childId) === child && agent.phase?.kind === 'running');
    const start = events(child).findLast(event => event.type === 'turn/start');
    requireScope(start?.data.turn === agent.phase.turn);
    const task = taskRequired ? captureNativeDirectorTask(run.taskInput) : null;
    async function check() {
      const immediate = () => {
        request.signal.throwIfAborted(); signal.throwIfAborted(); checkParent(row);
        requireScope(active.get(signal) === run && runner.activeRequestContext(childId) === context &&
          runner.activeRequestSignal(childId) === signal && runner.requestSession(childId) === child &&
          getSession(childId) === child && getAgent(childId) === agent && child.header.parentSession === row.sessionId &&
          agent.phase?.kind === 'running' && agent.phase.turn === start.data.turn &&
          events(child).findLast(event => event.type === 'turn/start')?.seq === start.seq &&
          !events(child).some(event => event.seq > start.seq && event.type === 'turn/end'));
      };
      immediate();
      if (task) task.assertCurrent(undefined, context);
      const chat = await readChatForSession(row.sessionId);
      immediate(); checkChat(row, chat, run);
      if (task) task.assertCurrent(chat, context);
      return true;
    }
    await check();
    return Object.freeze({ parentSessionId: row.sessionId, childSessionId: childId, requestId: row.requestId,
      chatId: run.chatId, cardPath: run.cardPath, turn: row.turn, branchId: run.branchId,
      roundOperationId: run.bodyId, directorOperationId: run.directorId,
      ...(task ? { nativeTaskProvenance: true } : {}),
      ...(context.window ? { window: Object.freeze({ ...context.window }) } : {}), assertCurrent: check });
  }
  return Object.freeze({ runFromOwner, control: Object.freeze({ captureForeground }),
    dispose() { disposed = true; admissions.clear(); active.clear(); } });
}

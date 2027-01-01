import { isDeepStrictEqual } from 'node:util';
import { compileLwnWork, lwnMode, requireLwn } from '../../cooperative-rp-runtime/lwn/work.mjs';
import { createLwnEngine } from '../../cooperative-rp-runtime/lwn/engine.mjs';
import { worldTime } from '../../cooperative-rp-runtime/lwn/calendar.mjs';
import { validateWindow } from '../../cooperative-rp-runtime/lwn/continuity.mjs';
import { trialBackend } from '../../cooperative-rp-runtime/lwn/trial.mjs';
import { fields, hostError } from '../batch1-02-host-support.mjs';
import { historyHead, historyPage, historyTree, staleHistory } from '../play-history.mjs';
import { sessionStore, submissionKey } from './session-store.mjs';

const runtimeId = 'cooperative-rp-runtime';
const scopeError = 'PLAY_SCOPE_INVALID';
const valid = value => typeof value === 'string' && value.trim() && value.isWellFormed() && !value.includes('\0');
const pageSize = 50;

function publicError(error) {
  const code = error?.name === 'AbortError' ? 'LWN_CANCELLED'
    : /^(?:LWN_[A-Z0-9_]+|TURN_BUSY|PLAY_SCOPE_INVALID|PLAY_OPERATION_UNSUPPORTED)$/.test(error?.code)
      ? error.code : 'LWN_HOST_ERROR';
  const messages = { TURN_BUSY: '当前存档仍有未解决的请求。', PLAY_SCOPE_INVALID: '作品、存档或分支不匹配。',
    PLAY_OPERATION_UNSUPPORTED: '当前作品不支持此操作。', LWN_CANCELLED: '本次生成已取消。',
    LWN_REVISION: '存档与当前作品修订不匹配。', LWN_REQUEST_CONFLICT: '请求编号已用于另一条输入。' };
  return Object.assign(new Error(messages[code] ?? '操作未完成，请核对存档状态。'), { code });
}

// The public stop route supplies its own reason rather than an AbortError.
function submissionFailure(signal, error) {
  if (signal.aborted && signal.reason === error && error?.code === 'PLAY_SUBMIT_CANCELLED') {
    return new DOMException('已停止本次发送。', 'AbortError');
  }
  return error;
}

function upstreamFailure(error) {
  // A non-streaming HTTP rejection carries status, not an upstream stream marker.
  const serviceResponse = error?.code === 'MODEL_HTTP_FAILED' && Number.isInteger(error.status)
    && error.status >= 500 && error.status < 600;
  return (serviceResponse || error?.code === 'MODEL_UPSTREAM_FAILED' || error?.upstream === true)
    && !error.usageRecordError && error.name !== 'AbortError' && error.name !== 'TimeoutError'
    && !['MODEL_CONTENT_FILTERED', 'MODEL_REASONING_UNSUPPORTED', 'MODEL_CANCELLED', 'MODEL_ABORTED',
      'PLAY_SUBMIT_CANCELLED', 'LWN_CANCELLED', 'LWN_MODEL_STALLED'].includes(error.code);
}

const protect = method => async (...args) => {
  try { return await method(...args); }
  catch (error) { throw publicError(error); }
};

function compileEntry(entry, experiment) {
  const { workId, title, source, openingGrant, writingGuide, sceneOpening, publicRoutes } = entry ?? {};
  requireLwn(valid(workId) && valid(title) && Array.isArray(source?.blocks), 'LWN_WORK');
  const work = compileLwnWork(source, { experiment, openingGrant, writingGuide, sceneOpening, publicRoutes });
  return { workId, title, work };
}

export function createLwnHost({ workspaceId, storageRoot, works, retainedWorks = [], runModel, onUsage, contextWindow, maxTokens, countTokens,
  experiment = 'p2b2r2' }) {
  try {
    requireLwn(['p2b2r2', 'b13', 'b16', 'b17', 'b18', 'b19', 'b20', 'b21', 'b22', 'b23', 'b24', 'b25', 'b26', 'b27', 'b28', 'flow1', 'flow2', 'flow3', 'flow4', 'flow5', 'flow6', 'play', 'play2', 'play3', 'theatre', 'theatre-memory', 'theatre-guest', 'theatre-stage', 'theatre-relay', 'theatre-revisit', 'theatre-interval', 'theatre-parting', 'theatre-return', 'theatre-credit', 'theatre-landing', 'theatre-draft', 'theatre-continue', 'theatre-reunion', 'preview'].includes(experiment), 'LWN_EXPERIMENT');
    requireLwn(valid(workspaceId) && Array.isArray(works), scopeError);
    requireLwn(typeof runModel === 'function' && (onUsage === undefined || typeof onUsage === 'function'), 'LWN_TRIAL');
    const budget = { contextWindow, maxTokens, countTokens };
    validateWindow(budget);
    requireLwn(Array.isArray(retainedWorks) && (!retainedWorks.length || experiment === 'preview'), 'LWN_WORK');
    const catalog = new Map();
    for (const entry of works) {
      requireLwn(!catalog.has(entry?.workId), 'LWN_WORK');
      const current = compileEntry(entry, experiment);
      catalog.set(current.workId, { current, editions: new Map([[current.work.revision, current]]) });
    }
    for (const entry of retainedWorks) {
      const shelf = catalog.get(entry?.workId);
      requireLwn(shelf && entry.source?.id === shelf.current.work.sourceId, 'LWN_WORK');
      const item = compileEntry(entry, experiment);
      requireLwn(!shelf.editions.has(item.work.revision), 'LWN_WORK');
      shelf.editions.set(item.work.revision, item);
    }
    const directory = sessionStore(storageRoot, workspaceId);
    return host({ workspaceId, catalog, directory, runModel, onUsage, budget });
  } catch (error) { throw publicError(error); }
}

function host({ workspaceId, catalog, directory, runModel, onUsage, budget }) {
  const handles = new Map();
  let closing;

  function locate(input) {
    requireLwn(!closing, 'LWN_CLOSED');
    requireLwn(input?.runtimeId === runtimeId && catalog.has(input.workId)
      && (input.workspaceId === undefined || input.workspaceId === workspaceId), scopeError);
    return catalog.get(input.workId);
  }

  function identity(row, branchId) {
    const { workId, sessionId } = row;
    return { runtimeId, workId, sessionId, branchId };
  }

  function checkScope(input, row, branchId) {
    const scope = { workspaceId, ...identity(row, branchId) };
    if (input.memoryScope !== undefined) requireLwn(Object.entries(scope)
      .every(([key, expected]) => input.memoryScope?.[key] === expected), scopeError);
  }

  function attach({ item, sessionId, store }) {
    const row = { ...item, sessionId, store, active: null };
    const dispatch = async packet => {
      const active = row.active;
      active.stage = packet.callContext.phase;
      active.version++;
      try {
        return await runModel({ ...packet, callContext: { ...packet.callContext, workspaceId,
          ...identity(row, active.branchId), submitRequestId: active.requestId } });
      } catch (error) {
        // Never classify a later storage or metering failure as a provider failure.
        active.modelFailure = error;
        throw error;
      }
    };
    try {
      const { experiment } = row.work;
      row.engine = createLwnEngine({ work: row.work, store: row.store, experiment, ...budget, exclusive: true,
        backend: trialBackend(dispatch, onUsage, lwnMode(experiment)) });
      handles.set(row.sessionId, row);
      return row;
    } catch (error) { row.store.close(); throw error; }
  }

  function existing(input, opening = false) {
    const shelf = locate(input);
    requireLwn(valid(input.sessionId), scopeError);
    const row = handles.get(input.sessionId) ?? attach(directory.resume(shelf, input.sessionId));
    requireLwn(row.workId === shelf.current.workId, scopeError);
    const current = row.store.getActiveBranchId();
    const branchId = opening && input.branchId === undefined ? current : input.branchId;
    requireLwn(valid(branchId), scopeError);
    checkScope(input, row, branchId);
    if (branchId !== current) {
      requireLwn(opening && row.store.listBranches().some(branch => branch.branchId === branchId), scopeError);
      requireLwn(!row.active, 'TURN_BUSY');
      row.store.activateBranch({ branchId: current, targetBranchId: branchId,
        expectedRevision: String(row.store.readStoryHead(current).revision) });
    }
    return row;
  }

  function receipt(row, requestId, outcome) {
    if (requestId === undefined) return {};
    let partialReply = false;
    if (row.work.experiment === 'preview' && outcome === 'completed') {
      const branchId = row.store.getActiveBranchId();
      const found = row.store.findSubmission(branchId, submissionKey(branchId, requestId));
      const turn = found && row.store.readTurnByNumber({ branchId, turnNumber: found.turnNumber });
      partialReply = !!turn?.trace.lwn.missingReplies?.length;
    }
    if (outcome === 'completed' || outcome === 'failed') return {
      ...(partialReply && { partialReply }),
      requestOutcome: { requestId, state: 'terminal', outcome }, requestEvidence: { committed: outcome === 'completed' },
    };
    const accepted = row.active?.requestId === requestId;
    return { requestOutcome: accepted ? { requestId, state: 'accepted', runId: requestId } : { requestId, state: 'unknown' } };
  }

  function visibleMessages(work, turns, includeOpening) {
    const messages = [];
    if (includeOpening) messages.push({ id: 'opening', role: 'assistant', text: work.openingText, turnNumber: 0 });
    for (const { turnId, turnNumber, inputText, narrativeText } of turns) {
      messages.push({ id: turnId + ':user', role: 'user', text: inputText, turnNumber });
      if (narrativeText) messages.push({ id: turnId + ':assistant', role: 'assistant', text: narrativeText, turnNumber });
    }
    return messages;
  }

  // existing() can reopen a save; view() can reconcile a pending receipt.
  async function readHistory(method, input) {
    try {
      const page = method === 'historyPage';
      requireLwn(page || method === 'branchTree', 'PLAY_OPERATION_UNSUPPORTED');
      fields(input, ['scope', 'expectedRevision', ...(page ? ['beforeTurn', 'afterTurn', 'limit'] : [])], scopeError);
      const { scope, expectedRevision } = input;
      const row = handles.get(scope?.sessionId);
      requireLwn(row && !closing, scopeError);
      const { store, work } = row;
      const check = () => {
        requireLwn(!closing && handles.get(row.sessionId) === row && isDeepStrictEqual(scope,
          { workspaceId, ...identity(row, store.getActiveBranchId()) }), scopeError);
        requireLwn(!row.active, 'TURN_BUSY');
        const info = store.readStoryHead(scope.branchId);
        if (!info) throw staleHistory();
        return { head: historyHead({ scope, expectedRevision }, info.revision), turnCount: info.turnCount };
      };
      const { head, turnCount } = check();
      const result = page ? historyPage(head, input, turnCount, (start, end) => {
        const first = Math.max(1, start);
        const limit = end - first;
        const turns = limit ? store.readStoryTurns({ branchId: head.branchId, beforeTurn: end, limit }) : [];
        if (turns.length !== limit || turns.some((turn, i) => turn.turnNumber !== first + i)) throw staleHistory();
        return visibleMessages(work, turns, start === 0).map(({ id, role, text, turnNumber }) =>
          ({ messageId: id, role, text, turnNumber }));
      }) : historyTree(head, store.listBranches());
      if (check().turnCount !== turnCount) throw staleHistory();
      return result;
    } catch (error) {
      if (error?.code === 'REVISION_STALE') throw staleHistory();
      if (error?.code === 'HISTORY_RANGE_INVALID') throw hostError(error.code, '历史分页范围无效。');
      throw publicError(error);
    }
  }

  // The story clock, not the time requested in the player's last message.
  // Read the active branch, even when looking up an older receipt.
  function currentScene({ store, work }, head) {
    if (!work.calendar) return;
    const { state, revision } = store.readBranch(head.branchId);
    requireLwn(revision === head.revision && state.workId === work.revision && state.turn === head.turnCount,
      'LWN_CHANGED');
    const { clock } = worldTime(work, state).now(true);
    const stop = state.lwnStop;
    const place = stop?.inTransit ? '途中' : work.authoredSite?.(state.locationId)?.name
      ?? (stop?.locationId === state.locationId && stop.name === state.lwnPlace ? stop.name : undefined);
    return { ...(place && { place }), clock };
  }

  function view(row, requestId, checked) {
    const { store, work, active, title } = row;
    const head = store.readSaveSummary();
    const { branchId, revision, turnCount } = head;
    const scope = identity(row, branchId);
    let outcome;
    if (requestId !== undefined) {
      requireLwn(valid(requestId), 'LWN_REQUEST');
      if (checked) requireLwn(checked.branchId === branchId, scopeError);
      outcome = checked?.outcome ?? directory.inspect(row, branchId, requestId);
    }
    const interrupted = !active && directory.pending(row, branchId, outcome === 'completed' ? requestId : undefined);
    const failedDraft = !active && !interrupted && directory.failedDraft(row, head, requestId);
    const turns = store.readStoryTurns({ branchId, limit: pageSize });
    const messages = visibleMessages(work, turns, true);
    const lwnScene = currentScene(row, head);
    return { ...scope, memoryScope: { workspaceId, ...scope }, title, revision, turnCount, messages,
      ...(lwnScene && { lwnScene }),
      ...(interrupted && { interruptedRequest: { ...interrupted, turnNumber: turnCount } }),
      ...(failedDraft && { failedDraft }),
      hasEarlier: turnCount > turns.length, generation: active ? { state: 'running', runId: active.requestId } : { state: 'idle' },
      actions: [], surface: null, ...receipt(row, requestId, outcome) };
  }

  function open(input) {
    if (input && Object.hasOwn(input, 'sessionId')) return view(existing(input, true));
    const { current } = locate(input);
    requireLwn(input.branchId === undefined && input.memoryScope === undefined, scopeError);
    return view(attach(directory.create(current)));
  }

  async function send(input, signal) {
    let needsReceipt = false;
    let upstream = false;
    try {
      const row = existing(input);
      const { requestId, branchId, text } = input;
      requireLwn(valid(requestId) && valid(text), 'LWN_REQUEST');
      const record = directory.lookup(row, branchId, requestId, text);
      needsReceipt = !!record && record.state !== 'failed';
      const known = directory.inspectRecord(row, branchId, requestId, text, record);
      // Only a mismatch of this input during admission rejects the request.
      // A later conflict (e.g. another pending receipt) can block delivery.
      if (known === 'conflict') {
        needsReceipt = false;
        requireLwn(false, 'LWN_REQUEST_CONFLICT');
      }
      if (known) {
        needsReceipt = known !== 'failed';
        return view(row, requestId, { branchId, outcome: known });
      }
      requireLwn(!row.active, 'TURN_BUSY');
      requireLwn(!directory.pending(row, branchId), 'TURN_BUSY');
      const controller = new AbortController();
      const combined = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
      if (combined.aborted) throw submissionFailure(combined, combined.reason);
      directory.begin(row, branchId, requestId, text);
      needsReceipt = true;
      const done = Promise.withResolvers();
      const active = { requestId, branchId, controller, done: done.promise, started: Date.now(), stage: 'waiting', version: 0 };
      row.active = active;
      let failure;
      try {
        await row.engine.play({ branchId, submitRequestId: submissionKey(branchId, requestId), inputText: text, signal: combined });
      } catch (error) { failure = error; }
      finally {
        row.active = null;
        done.resolve();
      }
      const result = directory.inspect(row, branchId, requestId, text, !!failure);
      if (result !== 'completed') {
        needsReceipt = result !== 'failed';
        upstream = result === 'failed' && !combined.aborted && active.modelFailure === failure && upstreamFailure(failure);
        throw submissionFailure(combined, failure) ?? new Error('Unconfirmed submission');
      }
      return view(row, requestId, { branchId, outcome: result });
    } catch (error) {
      if (upstream) throw hostError('MODEL_UPSTREAM_FAILED', '本次模型服务未完成，内容未提交。');
      const clean = publicError(error);
      if (needsReceipt) clean.saveState = 'unknown';
      throw clean;
    }
  }

  function progress(input) {
    try {
      const { active } = existing(input);
      if (!active || (input.requestId !== undefined && input.requestId !== active.requestId)
        || (input.runId !== undefined && input.runId !== active.requestId)) return null;
      return { stage: active.stage, version: active.version, elapsedMs: Date.now() - active.started };
    } catch (error) { throw publicError(error); }
  }

  async function cancel(input) {
    const row = existing(input);
    const { runId } = input;
    requireLwn(valid(runId), 'LWN_REQUEST');
    const { active } = row;
    if (active?.requestId === runId) {
      const outcome = directory.inspect(row, input.branchId, runId);
      if (outcome === 'completed') return view(row, runId, { branchId: input.branchId, outcome });
      active.controller.abort();
      await active.done;
    }
    return view(row, runId);
  }

  function fork(input) {
    const row = existing(input);
    requireLwn(!row.active, 'TURN_BUSY');
    const { turnNumber, branchId } = input;
    const head = row.store.readSaveSummary();
    requireLwn(head.branchId === branchId && Number.isSafeInteger(turnNumber)
      && turnNumber >= 0 && turnNumber <= head.turnCount, scopeError);
    if (Object.hasOwn(input, 'interruptedRequestId')) {
      requireLwn(valid(input.interruptedRequestId) && turnNumber === head.turnCount
        && directory.pending(row, branchId)?.requestId === input.interruptedRequestId, scopeError);
    }
    directory.fork(row, head, turnNumber);
    return view(row);
  }

  function closeSession(input) {
    const row = existing(input);
    requireLwn(!row.active, 'TURN_BUSY');
    row.store.close();
    handles.delete(row.sessionId);
    return identity(row, input.branchId);
  }

  function close() {
    closing ??= Promise.resolve().then(async () => {
      for (const row of handles.values()) row.active?.controller.abort();
      await Promise.all([...handles.values()].map(row => row.active?.done));
      for (const row of handles.values()) row.store.close();
      handles.clear();
      directory.close();
    });
    return closing;
  }

  const unsupported = protect(() => requireLwn(false, 'PLAY_OPERATION_UNSUPPORTED'));
  return Object.freeze({
    hasWork: workId => catalog.has(workId),
    listWorks: () => [...catalog.values()].map(({ current: { workId, title } }) => ({ runtimeId, workId, title })),
    listSessions: protect(input => {
      const shelf = locate(input);
      return directory.list(shelf).map(row => ({ runtimeId, workId: shelf.current.workId, ...row }));
    }),
    open: protect(open), snapshot: protect(input => view(existing(input), input.requestId)), readHistory,
    send, cancel: protect(cancel), progress, fork: protect(fork), closeSession: protect(closeSession),
    action: unsupported, exportSaved: unsupported, close: protect(close),
  });
}

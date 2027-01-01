// Additive, uninstalled candidate. This file does not import or start the stock client.
// ST 1.19.0 executes generation/formatting in the browser; callers must supply its
// dedicated execution-document binding, never a hidden complete index.html.
import { projectStGroupProductRowIdentity } from './message-identity.mjs';
export const ST_PLAY_METADATA = 'world_runtime_unified_v1';
export const ST_PLAY_MESSAGE_ID = 'world_runtime_message_id';

function fail(code, message, retryable = false) {
  return Object.assign(new Error(message), { code, retryable });
}
function original(error) {
  return { code: error?.code || error?.error?.code || 'ST_NATIVE_ERROR',
    message: error?.message || error?.error?.message || String(error), retryable: !!error?.retryable };
}
function publicError(error) {
  if (!error || typeof error !== 'object' || Array.isArray(error) ||
      typeof error.code !== 'string' || typeof error.message !== 'string' || typeof error.retryable !== 'boolean') return null;
  return { code: error.code, message: error.message, retryable: error.retryable };
}
function unconfirmedNativeError(error) {
  const code = error?.code;
  return (typeof code === 'string' && (code.startsWith('ST_PLAY_SAVE_') || code.startsWith('ST_PLAY_RPC_'))) ||
    ['ST_PLAY_NATIVE_IDENTITY', 'ST_PLAY_NATIVE_SHAPE', 'ST_PLAY_NATIVE_BUSY', 'ST_PLAY_BUSY',
      'ST_PLAY_NATIVE_EDIT_ACTIVE', 'ST_NO_CONNECTION', 'ST_UNIFIED_DOCUMENT_DEPENDENCY',
      'ST_MANAGED_PROXY_ERROR', 'ST_NATIVE_UNAVAILABLE'].includes(code);
}
function id(value, name) {
  if (typeof value !== 'string' || !value.trim()) throw fail('ST_PLAY_INVALID_INPUT', `${name} must be a nonempty string`);
}
function copy(value) { return JSON.parse(JSON.stringify(value)); }

/**
 * Fixed-version native dependency boundary, usable in the dedicated browser realm
 * or through an authenticated RPC binding. No second transcript is maintained.
 * native.read() => {workId,sessionId,chat,metadata,busy,error?,surface,actions}
 * chat/metadata must be the live ST objects; all persistence remains native.
 * native.saveAndVerify() MUST read back chat+metadata, because ST save catches errors.
 */
export function createSillyTavernUnifiedPlay({ native, uuid = () => globalThis.crypto.randomUUID() }) {
  for (const name of ['open', 'read', 'send', 'cancel', 'saveAndVerify', 'detach']) {
    if (typeof native?.[name] !== 'function') throw fail('ST_PLAY_BINDING_REQUIRED', `Native execution binding lacks ${name}`);
  }
  let active = null, opening = false, closing = false, accepting = false, openUnknown = false;
  let task = null, run = null, acceptingRequestId = null, lastProjection = null, revision = uuid();
  let quickReplyDraftUpdate = null;
  let forkPublished = false;

  function check(input) {
    if (!active || input.workId !== active.workId || input.sessionId !== active.sessionId) {
      throw fail('ST_PLAY_IDENTITY', 'ST unified operation does not match the bound work/session');
    }
  }
  function readNative() {
    const state = native.read();
    if (!active || state.workId !== active.workId || state.sessionId !== active.sessionId) {
      throw fail('ST_PLAY_NATIVE_IDENTITY', 'ST native identity changed; keep the binding for explicit recovery');
    }
    if (!Array.isArray(state.chat) || !state.metadata || typeof state.metadata !== 'object') {
      throw fail('ST_PLAY_NATIVE_SHAPE', 'ST native chat/metadata is unavailable');
    }
    return state;
  }
  function journal(state, readOnly = false) {
    if (!Object.hasOwn(state.metadata, ST_PLAY_METADATA)) {
      if (readOnly) return {};
      state.metadata[ST_PLAY_METADATA] = { version: 1, identity: { ...active }, requests: {} };
    }
    const value = state.metadata[ST_PLAY_METADATA];
    if (value?.version !== 1 || !value.requests || Array.isArray(value.requests) || typeof value.requests !== 'object') {
      throw fail('ST_PLAY_JOURNAL_INVALID', 'ST unified request journal has an unsupported shape');
    }
    if (Object.hasOwn(value, 'currentRequestId') &&
        (typeof value.currentRequestId !== 'string' || !value.currentRequestId || !Object.hasOwn(value.requests, value.currentRequestId))) {
      throw fail('ST_PLAY_JOURNAL_INVALID', 'ST unified current request does not identify a retained journal record');
    }
    return value.requests;
  }
  function unknownOutcome() {
    return { code: 'ST_PLAY_REQUEST_OUTCOME_UNKNOWN',
      message: 'An accepted native action lacks a terminal receipt; inspect this session', retryable: false };
  }
  function ownsRecord(state, record) {
    // Native branch save inherits the parent's journal verbatim. Explicit new
    // record identity takes precedence without changing inherited history.
    const identity = record?.identity ?? state.metadata[ST_PLAY_METADATA]?.identity;
    return !identity || identity.workId === active.workId && identity.sessionId === active.sessionId;
  }
  function currentRecord(state) {
    const requests = journal(state), metadata = state.metadata[ST_PLAY_METADATA];
    const current = Object.hasOwn(metadata, 'currentRequestId') ? requests[metadata.currentRequestId] : null;
    return current && ownsRecord(state, current) ? current : Object.values(requests).filter(record => ownsRecord(state, record)).at(-1);
  }
  function unresolvedRequests(state, readOnly = false) {
    return Object.entries(journal(state, readOnly))
      .filter(([requestId, record]) => (!readOnly || record) && ownsRecord(state, record) && record.state === 'accepted' && requestId !== acceptingRequestId && !(task && record.runId === run?.runId))
      .map(([requestId, record]) => ({ requestId, runId: record.runId, error: unknownOutcome() }));
  }
  function requestOutcome(state, requestId) {
    const requests = journal(state, true);
    const record = Object.hasOwn(requests, requestId) ? requests[requestId] : null;
    const result = { requestId, state: 'unknown' };
    if (!record || typeof record !== 'object' || Array.isArray(record)) return result;
    if (!ownsRecord(state, record)) return result;
    if (Object.hasOwn(record, 'error')) {
      const error = publicError(record.error);
      if (!error) return result;
      result.error = error;
    }
    // A missing receipt, run association or request signature is not a negative ACK.
    if (typeof record.fingerprint !== 'string' || !record.fingerprint.trim() ||
        typeof record.runId !== 'string' || !record.runId.trim()) return result;
    result.runId = record.runId;
    if (!['accepted', 'idle', 'cancelled', 'error'].includes(record.state)) return result;
    // finish writes its terminal metadata before awaiting the original save.
    // That temporary record must not outrun the still-active accepted task.
    if ((task && requestId === run?.requestId && record.runId === run.runId) || requestId === acceptingRequestId) {
      result.state = 'accepted'; return result;
    }
    if (record.state === 'accepted') {
      if (!Object.hasOwn(record, 'nativeOutcome')) result.state = 'accepted';
      return result;
    }
    let outcome;
    if (Object.hasOwn(record, 'nativeOutcome')) {
      const value = record.nativeOutcome;
      if (!value || typeof value !== 'object' || Array.isArray(value) ||
          !['completed', 'failed', 'cancelled'].includes(value.outcome)) return result;
      outcome = value.outcome;
      if ((record.state === 'idle' && outcome !== 'completed') ||
          (record.state === 'cancelled' && outcome !== 'cancelled')) return result;
      if (outcome === 'failed' && (typeof record.error?.code !== 'string' || typeof record.error?.message !== 'string')) return result;
      if (outcome === 'failed' && unconfirmedNativeError(record.error)) return result;
    } else {
      // Legacy error conflates native failure and failed terminal persistence.
      outcome = record.state === 'idle' ? 'completed' : record.state === 'cancelled' ? 'cancelled' : null;
    }
    if (outcome) { result.state = 'terminal'; result.outcome = outcome;
      let kind;
      try { kind = JSON.parse(record.fingerprint).kind; } catch { /* Legacy non-JSON signatures carry no fork result. */ }
      if (outcome === 'completed' && kind === 'fork' && record.forkResult) result.result = copy(record.forkResult);
    }
    return result;
  }
  function messageIds(state) {
    const seen = new Set();
    for (const message of state.chat) {
      native.ensureMessageIdentity?.(message, uuid);
      message.extra ??= {};
      if (!Object.hasOwn(message.extra, ST_PLAY_MESSAGE_ID)) message.extra[ST_PLAY_MESSAGE_ID] = uuid();
      const value = message.extra[ST_PLAY_MESSAGE_ID];
      id(value, 'native message id');
      if (seen.has(value)) throw fail('ST_PLAY_MESSAGE_ID_COLLISION', 'ST native messages have duplicate stable IDs');
      seen.add(value);
    }
  }
  function snapshot(readOnlyJournal = false) {
    const state = readNative();
    messageIds(state);
    let generation = run ? { state: run.state, runId: run.runId, ...(run.error && { error: run.error }) }
      : { state: 'idle', runId: null };
    if (task && ['idle', 'cancelled'].includes(generation.state)) {
      generation.state = run.cancelRequested ? 'cancelling' : 'running';
    }
    if (state.busy && !task && run?.state !== 'error') {
      generation = { state: 'error', runId: run?.runId ?? null,
        error: { code: 'ST_PLAY_NATIVE_BUSY', message: 'Native ST work is still active outside this request', retryable: true } };
    }
    const unresolved = unresolvedRequests(state, readOnlyJournal);
    const value = {
      ...(accepting && !task && acceptingRequestId !== null && { pendingAcceptance: { requestId: acceptingRequestId } }),
      ...(unresolved.length && { unresolvedRequests: unresolved }),
      runtimeId: 'sillytavern', ...active,
      messages: state.chat.map(message => ({ messageId: message.extra[ST_PLAY_MESSAGE_ID],
        role: message.is_user ? 'user' : message.is_system ? 'system' : 'assistant',
        text: String(message.extra?.display_text ?? message.mes ?? ''),
        ...(state.messageIdentity ? state.messageIdentity(message) : projectStGroupProductRowIdentity(message)),
        ...(state.messageSurface && { surface: state.messageSurface(message, { nativeBusy: state.busy === true }) }) })),
      ...(quickReplyDraftUpdate && quickReplyDraftUpdate.runId === run?.runId && generation.state === 'idle' && { quickReplyDraftUpdate }),
      ...(state.messageMutation && { messageMutation: state.messageMutation }),
      generation, surface: state.surface ?? null, actions: state.actions ?? [],
    };
    const serialized = JSON.stringify(value);
    if (serialized !== lastProjection) { revision = uuid(); lastProjection = serialized; }
    return copy({ ...value, revision });
  }
  function available(input) {
    check(input);
    if (opening || closing || accepting || task || readNative().busy) {
      throw fail('ST_PLAY_BUSY', 'Wait for the active ST operation to finish', true);
    }
  }
  async function persist() {
    const state = readNative();
    messageIds(state);
    await native.saveAndVerify();
    readNative(); // Read-back success for a different character is not an ACK.
  }
  async function finish(record, operation, requestId, actionId) {
    let savingTerminal = false, operationReturned = false, nativeFault = false;
    try {
      const result = await operation();
      operationReturned = true;
      if (actionId === 'fork') { record.forkResult = copy(result); forkPublished = true; }
      const state = readNative();
      if (state.busy) throw fail('ST_PLAY_NATIVE_BUSY', 'Native operation returned before ST became idle', true);
      if (state.error) { nativeFault = true; throw state.error; }
      // Native cancel() reports a request, not a verified terminal cancellation.
      run.state = run.cancelRequested && state.cancelled === true ? 'cancelled' : 'idle';
      record.state = run.state;
      record.nativeOutcome = { outcome: run.state === 'cancelled' ? 'cancelled' : 'completed' };
      savingTerminal = true;
      await persist();
      if (actionId?.startsWith('st-qr:') && run.state === 'idle' && !run.cancelRequested && typeof result?.quickReplyDraft === 'string') {
        quickReplyDraftUpdate = { requestId, runId: run.runId, actionId, text: result.quickReplyDraft };
      }
    } catch (error) {
      run.state = 'error'; run.error = original(error);
      record.state = 'error'; record.error = run.error;
      // These original gates report binding/save/bridge uncertainty or refusal,
      // not the native operation's failure. Keep its public error unchanged.
      if (!savingTerminal && (!operationReturned || nativeFault) && !unconfirmedNativeError(run.error)) {
        let settled = nativeFault; // state.error was checked only after exact native idle.
        if (!operationReturned) {
          try { settled = !readNative().busy; }
          catch { settled = false; } // Failed binding verification cannot certify the original operation's terminal state.
        }
        if (settled) record.nativeOutcome = { outcome: 'failed' };
      }
      if (!savingTerminal) {
        try { await persist(); }
        catch (saveError) { run.error = { ...run.error, persistenceError: original(saveError) }; }
      }
      // A persistence failure remains explicit and is repaired only by an explicit
      // save/close. Do not silently repeat Send, overwrite chat, or create a session.
    } finally { task = null; }
  }
  async function submit(input, action = false) {
    check(input);
    id(input.requestId, 'requestId');
    if (!action && typeof input.text !== 'string') throw fail('ST_PLAY_INVALID_INPUT', 'text must be a string');
    if (action) id(input.actionId, 'actionId');
    const request = action ? { actionId: input.actionId, payload: input.payload ?? null } : { text: input.text };
    const fingerprint = JSON.stringify({ kind: action ? 'action' : 'send', ...request });
    const requests = journal(readNative());
    if (Object.hasOwn(requests, input.requestId)) {
      const record = requests[input.requestId];
      if (!ownsRecord(readNative(), record)) throw fail('ST_PLAY_REQUEST_CONFLICT', 'requestId belongs to inherited parent history, not this native session');
      if (record.fingerprint !== fingerprint) throw fail('ST_PLAY_REQUEST_CONFLICT', 'requestId was already used for another native action');
      if (accepting) throw fail('ST_PLAY_BUSY', 'ST is persisting the acceptance receipt', true);
      if (record.state === 'accepted' && (!task || record.runId !== run?.runId)) {
        throw fail('ST_PLAY_REQUEST_OUTCOME_UNKNOWN', 'Accepted native action has no terminal receipt; inspect the saved session, do not resend');
      }
      return snapshot();
    }
    available(input);
    if (forkPublished) throw fail('ST_PLAY_BUSY', 'Close the source document and resume its published branch before new actions');
    if (action && (typeof native.action !== 'function' ||
        !(input.actionId.startsWith('st-qr:') ? native.supportsAction?.(request)
          : native.supportsAction?.(request) || readNative().actions?.some(item => item.actionId === input.actionId)))) {
      throw fail('ST_PLAY_ACTION_UNSUPPORTED', 'This native work action is not available');
    }
    accepting = true;
    const record = { fingerprint, identity: { ...active }, state: 'accepted', runId: uuid() };
    // defineProperty avoids __proto__ changing the journal object's prototype.
    Object.defineProperty(requests, input.requestId, { value: record, enumerable: true, writable: true, configurable: true });
    readNative().metadata[ST_PLAY_METADATA].currentRequestId = input.requestId;
    acceptingRequestId = input.requestId;
    try {
      await persist(); // Durable acceptance BEFORE any native side effect.
      run = { runId: record.runId, requestId: input.requestId, state: 'running', cancelRequested: false };
      // A microtask prevents a sync-throwing native call from leaving task assigned
      // after finally has cleared it.
      quickReplyDraftUpdate = null;
      task = Promise.resolve().then(() => finish(record, () => action ? native.action(request) : native.send(request), input.requestId, request.actionId));
      return snapshot();
    } finally { accepting = false; acceptingRequestId = null; }
  }
  return {
    async playOpen(input) {
      id(input.workId, 'workId');
      if (!['new', 'resume'].includes(input.intent)) throw fail('ST_PLAY_INVALID_INPUT', 'Unified open requires new or resume');
      if (input.intent === 'resume') id(input.sessionId, 'sessionId');
      else if (input.sessionId != null) throw fail('ST_PLAY_INVALID_INPUT', 'New unified session must not include sessionId');
      if (opening || closing || accepting || task) throw fail('ST_PLAY_BUSY', 'ST unified binding is busy', true);
      if (active) {
        check(input);
        if (input.intent !== 'resume') throw fail('ST_PLAY_BUSY', 'Close ST before creating another session');
        await persist();
        return snapshot();
      }
      if (openUnknown && input.intent === 'new') throw fail('ST_PLAY_OPEN_OUTCOME_UNKNOWN', 'Inspect the original new-session result before creating another');
      opening = true;
      try {
        const result = await native.open(input);
        if (result?.workId !== input.workId || typeof result.sessionId !== 'string' || !result.sessionId ||
            (input.intent === 'resume' && result.sessionId !== input.sessionId)) {
          throw fail('ST_PLAY_NATIVE_IDENTITY', 'ST open returned another native identity');
        }
        active = { workId: result.workId, sessionId: result.sessionId };
        const state = readNative();
        // Current generation follows the latest durable request, not earlier unresolved history.
        // Accepted receipts still prevent replay; their historical risk is projected separately.
        const last = currentRecord(state);
        forkPublished = false; // Fence this issuing document, not the parent's future explicit resumes.
        run = last ? last.state === 'accepted'
          ? { runId: last.runId, state: 'error', error: unknownOutcome() }
          : { runId: last.runId, state: last.state, ...(last.error && { error: last.error }) }
          : null;
        await persist();
        openUnknown = false;
        return snapshot();
      } catch (error) { if (input.intent === 'new') openUnknown = true; throw error; }
      finally { opening = false; }
    },
    async playRead(input) {
      check(input);
      if (input.requestId === undefined) return snapshot();
      id(input.requestId, 'requestId');
      if (input.runtimeId !== undefined && input.runtimeId !== 'sillytavern') {
        throw fail('ST_PLAY_IDENTITY', 'ST request query does not match the bound runtime');
      }
      const outcome = requestOutcome(readNative(), input.requestId);
      return { ...snapshot(true), requestOutcome: copy(outcome) };
    },
    playSubmit: input => submit(input),
    playAction: input => submit(input, true),
    async playFork(input) {
      check(input);
      id(input.requestId, 'requestId');
      if (typeof native.fork !== 'function') throw fail('ST_PLAY_FORK_UNINSTALLED', 'This fixed document has no original bookmarks supplier');
      const scope = input.scope;
      if (!scope || ['workspaceId', 'workId', 'runtimeId', 'sessionId', 'branchId'].some(key => typeof scope[key] !== 'string' || !scope[key]) ||
          scope.workId !== active.workId || scope.runtimeId !== 'sillytavern' || scope.sessionId !== active.sessionId)
        throw fail('ST_PLAY_IDENTITY', 'Branch requires the exact source five-dimensional scope');
      if (input.anchor !== undefined) {
        if (!input.anchor || Object.keys(input.anchor).length !== 1) throw fail('ST_PLAY_INVALID_INPUT', 'Branch anchor requires only messageId');
        id(input.anchor.messageId, 'anchor.messageId');
      }
      const fingerprint = JSON.stringify({ kind: 'fork', scope: Object.fromEntries(['workspaceId', 'workId', 'runtimeId', 'sessionId', 'branchId'].map(key => [key, scope[key]])), anchor: input.anchor ?? null });
      const requests = journal(readNative());
      const previous = Object.hasOwn(requests, input.requestId) && requests[input.requestId];
      if (previous) {
        if (!ownsRecord(readNative(), previous)) throw fail('ST_PLAY_REQUEST_CONFLICT', 'requestId belongs to inherited parent history, not this native session');
        if (previous.fingerprint !== fingerprint) throw fail('ST_PLAY_REQUEST_CONFLICT', 'requestId was already used for another native action');
        if (accepting) throw fail('ST_PLAY_BUSY', 'ST is persisting the acceptance receipt', true);
        if (task && run?.requestId === input.requestId) await task;
        if (previous.forkResult) return copy(previous.forkResult);
        throw fail('ST_PLAY_REQUEST_OUTCOME_UNKNOWN', 'Accepted branch lacks a verified result; inspect the original native chat, do not replay');
      }
      const head = snapshot();
      if (typeof input.revision !== 'string' || input.revision !== head.revision)
        throw fail('ST_PLAY_REVISION_CONFLICT', 'Branch revision no longer matches the confirmed source');
      if (opening || closing || accepting || forkPublished) throw fail('ST_PLAY_BUSY', 'ST document is not accepting a new branch', true);
      accepting = true;
      try {
        // This page's accepted task includes its original persistence/extension tail.
        if (task) await task;
        await persist();
        const confirmed = snapshot();
        if (confirmed.revision !== input.revision) throw fail('ST_PLAY_REVISION_CONFLICT', 'Accepted save tail changed the branch head; read the confirmed source');
        const state = readNative();
        if (state.busy || state.messageMutation?.editor || state.messageMutation?.confirmation || state.messageMutation?.running)
          throw fail('ST_PLAY_BUSY', 'Confirm the original native edit/swipe before branching', true);
        const mesId = input.anchor ? state.chat.findIndex(row => row.extra?.[ST_PLAY_MESSAGE_ID] === input.anchor.messageId) : state.chat.length - 1;
        const row = state.chat[mesId];
        if (!row) throw fail('ST_PLAY_ANCHOR_INVALID', 'Branch requires a real row in the confirmed native source');
        const swipeId = Array.isArray(row.swipes) ? row.swipe_id ?? 0 : null;
        const record = { fingerprint, identity: { ...active }, state: 'accepted', runId: uuid() };
        // A source resumed from a pre-identity caller owns its existing journal.
        // Add only the new fork's baseline; the native writer inherits it intact.
        state.metadata[ST_PLAY_METADATA].identity ??= { ...active };
        Object.defineProperty(requests, input.requestId, { value: record, enumerable: true, writable: true, configurable: true });
        state.metadata[ST_PLAY_METADATA].currentRequestId = input.requestId;
        acceptingRequestId = input.requestId;
        await persist();
        run = { runId: record.runId, requestId: input.requestId, state: 'running', cancelRequested: false };
        task = Promise.resolve().then(() => finish(record, () => native.fork({ ...active, mesId, swipeId,
          messageId: row.extra[ST_PLAY_MESSAGE_ID] }), input.requestId, 'fork'));
        await task;
        if (record.forkResult) return copy(record.forkResult);
        throw fail(record.error?.code || 'ST_PLAY_REQUEST_OUTCOME_UNKNOWN', record.error?.message || 'Original branch did not produce a verified receipt');
      } finally { accepting = false; acceptingRequestId = null; }
    },
    async awaitActionSettlement(input) {
      check(input);
      const record = journal(readNative())[input.requestId];
      if (!record || record.runId !== run?.runId) throw fail('ST_PLAY_RUN_IDENTITY', 'Settlement must target the current accepted native action');
      const acceptedTask = task;
      if (acceptedTask) await acceptedTask;
      return snapshot();
    },
    async playCancel(input) {
      check(input);
      if (!run || run.runId !== input.runId) throw fail('ST_PLAY_RUN_IDENTITY', 'Cancel must target the current native run');
      if (!task) return snapshot();
      const current = run, previousState = run.state, previousRequested = run.cancelRequested;
      current.cancelRequested = true; current.state = 'cancelling';
      try { await native.cancel(); }
      catch (error) {
        if (task && run === current) { current.state = previousState; current.cancelRequested = previousRequested; }
        throw error;
      }
      return snapshot();
    },
    async playClose(input) {
      available(input);
      closing = true;
      try {
        await persist();
        const result = await native.detach();
        if (result?.status !== 'closed') throw fail('ST_PLAY_CLOSE_UNCONFIRMED', 'ST renderer did not confirm detachment');
        active = null; run = null; lastProjection = null;
        quickReplyDraftUpdate = null;
        forkPublished = false;
        return { status: 'closed' };
      } finally { closing = false; }
    },
  };
}

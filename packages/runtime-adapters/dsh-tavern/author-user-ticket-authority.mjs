import { readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

const fail = code => Object.assign(new Error(code), { code });
const id = /^main-dsh-author-linmou-[a-z0-9-]+$/u;
const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/iu;
const text = value => typeof value === 'string' && Boolean(value.trim());

/** Main's local ticket is shared by parent permission and native reserveAuthor.
 * It is never reconstructed from public JSON or the Creator reply. */
export function createMidtermAuthorTicketAuthority({ instanceRoot, installation, ticketFile, grantFile, ticketsRoot,
  openConnection, isAgentDisposed, allowDialogue = false, userAuthor, readRecord = path => JSON.parse(readFileSync(path, 'utf8')), now = Date.now,
  readTicket = () => JSON.parse(readFileSync(ticketFile, 'utf8')),
  readGrant = () => JSON.parse(readFileSync(grantFile, 'utf8')),
  bindDispatch, writeRecord = writeFile }) {
  if (![instanceRoot, installation, ticketsRoot].every(isAbsolute) || typeof openConnection !== 'function'
    || typeof isAgentDisposed !== 'function') throw new TypeError('Accurate main-owned paths and native dependencies are required');
  if (typeof bindDispatch !== 'function') throw new TypeError('Explicit original bindDispatch dependency required');
  if (userAuthor !== undefined && (!userAuthor || ['readAction', 'assertCurrent', 'assertQuery'].some(key => typeof userAuthor[key] !== 'function')))
    throw new TypeError('Trusted USER author action/current/query dependencies required');
  let active;
  const seen = new Set();
  function currentTicket() {
    if (userAuthor !== undefined) {
      const action = structuredClone(userAuthor.readAction());
      const origin = action?.origin;
      const dialogue = typeof allowDialogue !== 'undefined' && allowDialogue === true && origin === null
        && ['dialogue-brief', 'dialogue-answer', 'dialogue-revision', 'dialogue-resume'].includes(action?.operation);
      const resume = action?.draftResume;
      const validResume = action?.operation !== 'dialogue-resume' || resume &&
        isDeepStrictEqual(Object.keys(resume).sort(), ['checkpoint', 'failedTurn', 'resumeRef', 'sessionId', 'text']) &&
        uuid.test(resume.resumeRef) && /^dialogue:[1-9]\d*$/u.test(resume.failedTurn) && uuid.test(resume.sessionId) &&
        text(resume.text) && isDeepStrictEqual(resume.checkpoint, action.checkpoint);
      if (action?.format !== 'dsh-author-user-action@1' || action.purpose !== 'user-author'
        || !/^user-dsh-author-linmou-[a-z0-9-]+$/u.test(action.id) || !uuid.test(action.projectId)
        || !uuid.test(action.descriptionId) || !/^session-/u.test(action.sessionId) || !uuid.test(action.sessionId.slice(8))
        || action.instanceRoot !== instanceRoot || action.installation !== installation
        || !Number.isSafeInteger(action.expiresAt) || now() >= action.expiresAt || !text(action.expectedUser)
        || !action.checkpoint || !Number.isSafeInteger(action.checkpoint.version) || action.checkpoint.version < 0
        || !Number.isSafeInteger(action.checkpoint.sequence) || action.checkpoint.sequence < 0
        || !(['guided-brief', 'guided-answer', 'current-proposal', 'current-diagnosis'].includes(action.operation) || dialogue) || !validResume
        || origin !== null && (!origin || origin.runtimeId !== 'dsh-tavern' || !text(origin.workId) || !text(origin.sessionId))
        || userAuthor.assertCurrent(action) !== true) throw fail('DSHT_AUTHOR_USER_ACTION');
      return Object.freeze(action);
    }
    const ticket = readTicket();
    if (ticket?.format !== 'midterm-author-ticket@1' || !id.test(ticket.id) || !uuid.test(ticket.projectId)
      || !/^session-/u.test(ticket.sessionId) || !uuid.test(ticket.sessionId.slice(8))
      || ticket.instanceRoot !== instanceRoot || ticket.installation !== installation
      || !Number.isSafeInteger(ticket.expiresAt) || now() >= ticket.expiresAt || !text(ticket.expectedUser)
      || !(['guided-brief', 'guided-answer', 'current-proposal', 'current-diagnosis'].includes(ticket.operation)
        || allowDialogue === true && ticket.origin === null && ['dialogue-brief', 'dialogue-answer', 'dialogue-revision'].includes(ticket.operation))
      || ticket.origin !== null && (!ticket.origin || ticket.origin.runtimeId !== 'dsh-tavern'
        || !text(ticket.origin.workId) || !text(ticket.origin.sessionId))) throw fail('MIDTERM_AUTHOR_TICKET');
    const workId = ticket.origin?.workId ?? null;
    const expected = { format: 'private-test-model-grant@1', status: 'held', id: ticket.id, owner: 'main',
      runtimeId: 'dsh-tavern', instanceRoot, workId, sessionId: ticket.sessionId, maxResponses: 1 };
    if (!isDeepStrictEqual(readGrant(), expected)) throw fail('MIDTERM_AUTHOR_GRANT');
    return ticket;
  }
  function permission(scope) {
    try {
      const ticket = currentTicket();
      return scope?.operation === 'model' && scope.projectId === ticket.projectId
        && isDeepStrictEqual(scope.origin, ticket.origin) && (!active || active.ticket.id === ticket.id);
    } catch (error) {
      if (error.code === 'ENOENT' || ['MIDTERM_AUTHOR_TICKET', 'MIDTERM_AUTHOR_GRANT', 'DSHT_AUTHOR_USER_ACTION'].includes(error.code)) return false;
      throw error;
    }
  }
  async function reserveAuthor(input) {
    const ticket = currentTicket();
    if (active || seen.has(ticket.id) || userAuthor !== undefined && seen.has('user-session:' + ticket.sessionId)) throw fail('MIDTERM_AUTHOR_DUPLICATE');
    if (input?.projectId !== ticket.projectId || !uuid.test(input.descriptionId) || userAuthor !== undefined && ['current-proposal', 'current-diagnosis'].includes(ticket.operation) && input.descriptionId !== ticket.descriptionId || input.workId !== (ticket.origin?.workId ?? null)
      || typeof input.assertCurrent !== 'function' || !Array.isArray(input.messages) || input.messages.length !== 2
      || input.messages[0].role !== 'system' || input.messages[1].role !== 'user'
      || !text(input.messages[0].content) || input.messages[1].content !== ticket.expectedUser
      || input.assertCurrent() !== true) throw fail('MIDTERM_AUTHOR_INPUT');
    const messages = structuredClone(input.messages), runRoot = join(ticketsRoot, ticket.id);
    await mkdir(ticketsRoot, { recursive: true });
    await mkdir(runRoot); // Existing claim, successful or failed, cannot dispatch again.
    seen.add(ticket.id);
    if (userAuthor !== undefined) seen.add('user-session:' + ticket.sessionId);
    const binding = { ...ticket, ...(userAuthor !== undefined && { projectDescriptionId: ticket.descriptionId }), descriptionId: input.descriptionId, messages, workId: input.workId };
    let connection, dispatch, result = 'reserved', failureCode = null, responseId = null, closing;
    const state = { ticket, runRoot, sessionId: ticket.sessionId, nativeOutcome: null };
    active = state;
    const terminal = async (receipt, errors = []) => {
      try { await writeRecord(join(runRoot, 'TERMINAL.json'), JSON.stringify(receipt), { flag: 'wx' }); }
      catch (recordError) {
        const error = new AggregateError([...errors, recordError], '作者票据记录未写入；保留原阶段与关闭事实');
        error.code = 'MIDTERM_AUTHOR_TERMINAL_WRITE'; error.authorReceipt = receipt;
        throw error;
      }
      if (errors.length === 1) throw errors[0];
      if (errors.length) throw new AggregateError(errors, '作者执行及关闭失败');
    };
    const check = () => {
      const latest = currentTicket();
      if (active !== state || !isDeepStrictEqual(latest, ticket) || input.assertCurrent() !== true) throw fail('MIDTERM_AUTHOR_REVOKED');
      return true;
    };
    try {
      check();
      await writeRecord(join(runRoot, 'RESERVED.json'), JSON.stringify({ id: ticket.id, instanceRoot, installation,
        projectId: ticket.projectId, ...(userAuthor !== undefined && { projectDescriptionId: ticket.descriptionId }), descriptionId: input.descriptionId, sessionId: ticket.sessionId, workId: input.workId }), { flag: 'wx' });
      connection = await openConnection();
      check();
      dispatch = bindDispatch({ connection, admitted: binding, runRoot, assertCurrent: check }, { grantFile, now,
        ...(userAuthor !== undefined && { assertUserAdmission: check }) });
    } catch (error) {
      failureCode = error.code ?? error.name;
      let closeFailure;
      try { await connection?.close(); } catch (closingError) { closeFailure = closingError; }
      if (!closeFailure) active = undefined;
      await terminal({ id: ticket.id, status: 'reservation-failed',
        failureCode, connectionCreated: Boolean(connection), connectionClosed: !closeFailure,
        ...(closeFailure && { closeFailureCode: closeFailure.code ?? closeFailure.name }) },
      [error, ...(closeFailure ? [closeFailure] : [])]);
    }
    state.dispatch = { async *stream(options) {
      if (active !== state || options.sessionId !== ticket.sessionId) throw fail('MIDTERM_AUTHOR_INPUT');
      try {
        for await (const chunk of dispatch.stream(options)) {
          if (chunk.type === 'finish') { result = 'provider-completed'; responseId = chunk.replayState?.response?.responseId ?? null; }
          else result = 'streaming';
          yield chunk;
        }
      } catch (error) { result = 'failed'; failureCode = error.code ?? error.name; throw error; }
    } };
    return { sessionId: ticket.sessionId, release: () => closing ??= (async () => {
      const receipt = { id: ticket.id, sessionId: ticket.sessionId, status: 'cleanup-pending',
        providerStatus: result, providerCompleted: result === 'provider-completed', providerFailureCode: failureCode,
        responseId, nativeOutcome: state.nativeOutcome, connectionCreated: true, connectionClosed: false,
        agentDisposed: false, ownerRevoked: false };
      try {
        if (active !== state || isAgentDisposed(ticket.sessionId) !== true) throw fail('MIDTERM_AUTHOR_AGENT_NOT_DISPOSED');
        receipt.agentDisposed = true;
        try { receipt.ownerRevoked = input.assertCurrent() !== true; } catch { receipt.ownerRevoked = true; }
        if (!receipt.ownerRevoked) throw fail('MIDTERM_AUTHOR_OWNER_STILL_CURRENT');
        await connection.close();
        receipt.connectionClosed = true; active = undefined;
      } catch (error) {
        receipt.cleanupFailureCode = error.code ?? error.name;
        await terminal(receipt, [error]);
      }
      receipt.status = state.nativeOutcome?.status === 'failed' || result === 'failed' ? 'failed'
        : state.nativeOutcome?.status === 'completed' && result === 'provider-completed' ? 'completed'
        : 'closed-native-unobserved';
      await terminal(receipt);
    })() };
  }
  function readUserOutcome(query) {
    if (userAuthor === undefined || !query || !/^user-dsh-author-linmou-[a-z0-9-]+$/u.test(query.id)
      || !uuid.test(query.projectId) || !uuid.test(query.projectDescriptionId) || query.descriptionId !== undefined && !uuid.test(query.descriptionId) || !/^session-/u.test(query.sessionId)
      || !uuid.test(query.sessionId.slice(8)) || userAuthor.assertQuery(query) !== true) throw fail('DSHT_AUTHOR_USER_QUERY');
    const directory = join(ticketsRoot, query.id);
    const optional = file => { try { return readRecord(join(directory, file)); } catch (error) { if (error.code === 'ENOENT') return null; throw error; } };
    const reserved = optional('RESERVED.json'), receipt = optional('TERMINAL.json');
    if (reserved && (['id', 'projectId', 'projectDescriptionId', 'sessionId'].some(key => reserved[key] !== query[key])
      || query.descriptionId !== undefined && reserved.descriptionId !== query.descriptionId)) throw fail('DSHT_AUTHOR_USER_QUERY');
    if (receipt && (receipt.id !== query.id || receipt.sessionId !== undefined && receipt.sessionId !== query.sessionId)) throw fail('DSHT_AUTHOR_USER_QUERY');
    return { id: query.id, projectId: query.projectId, projectDescriptionId: query.projectDescriptionId,
      descriptionId: reserved?.descriptionId ?? null, sessionId: query.sessionId,
      state: receipt ? receipt.connectionClosed === true ? 'terminal' : 'cleanup-pending' : reserved ? 'pending' : 'unknown',
      ...(receipt && { receipt: structuredClone(receipt) }) };
  }
  return Object.freeze({ permission, reserveAuthor, ...(userAuthor !== undefined && { readUserOutcome }), observeNativeOutcome(sessionId, outcome) {
    if (!active || active.sessionId !== sessionId || active.nativeOutcome ||
      !outcome || !['completed', 'failed'].includes(outcome.status) ||
      outcome.status === 'completed' && (outcome.flushConfirmed !== true || outcome.agentDisposed !== true))
      throw fail('MIDTERM_AUTHOR_NATIVE_OUTCOME');
    active.nativeOutcome = structuredClone(outcome);
  }, async *stream(options) {
    if (!active?.dispatch || active.sessionId !== options.sessionId) throw fail('MIDTERM_AUTHOR_UNBOUND');
    yield* active.dispatch.stream(options);
  } });
}

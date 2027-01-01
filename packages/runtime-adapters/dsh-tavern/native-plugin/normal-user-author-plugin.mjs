import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { readFileSync, existsSync } from 'node:fs';
import { join, isAbsolute, relative, sep } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { createNativeUserConsumer } from '../native-user-consumer.mjs';
import { createNormalAuthorModelSelection, NORMAL_AUTHOR_MODEL_SELECTION } from './normal-author-model-selection.mjs';
import { createCurrentCardAuthorControl } from '../creator-current-author-control.mjs';
import { OPENING_DRAFT_TOOL } from '../creator-opening-draft-tool.candidate.mjs';

const dispatches = new WeakSet();
export const isNormalUserAuthorDispatch = value => dispatches.has(value);
const fail = code => Object.assign(new Error(code), { code });
const need = (value, code) => { if (!value) throw fail(code); };
const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/iu;
const text = value => typeof value === 'string' && Boolean(value.trim());
const below = (root, path) => { const part = relative(root, path); return part && part !== '..' && !part.startsWith('..' + sep) && !isAbsolute(part); };

/** Trusted child-local normal route. USER association and lifetime checks remain
 * owned by the canonical native consumer; the Agent owns its actual LLM call. */
export function createNormalUserAuthorDispatch({ consumer, descriptor, ctx, nativePid = process.pid,
  assertLifetime, maxTokens, now = Date.now } = {}) {
  need(descriptor?.format === 'clean-user-author-runtime@1' &&
    ['installation', 'instanceRoot', 'actionRoot'].every(key => isAbsolute(descriptor[key])) &&
    below(descriptor.instanceRoot, descriptor.actionRoot) && text(descriptor.lifetimeId) &&
    Number.isSafeInteger(descriptor.parentPid) && descriptor.parentPid > 0 &&
    Number.isSafeInteger(nativePid) && nativePid > 0 && typeof assertLifetime === 'function', 'DSHT_NORMAL_AUTHOR_DESCRIPTOR');
  need(consumer?.userAuthor && typeof consumer.dispatchNative === 'function' && typeof ctx?.get === 'function', 'DSHT_NORMAL_AUTHOR_BINDING');
  need(maxTokens === undefined || Number.isSafeInteger(maxTokens) && maxTokens > 0, 'DSHT_NORMAL_AUTHOR_BUDGET');
  const fixed = structuredClone(descriptor), ticketsRoot = join(fixed.actionRoot, 'tickets');
  const binding = { ownerIdentity: { generation: fixed.lifetimeId, pid: nativePid },
    runtimeGeneration: fixed.lifetimeId, runtimeVersion: '0.2.1-rc.2' };
  let live = true, active, currentAuthors;
  const reservations = new WeakSet(), pending = new Set();
  const selection = createNormalAuthorModelSelection({ binding,
    getServices: () => ({ agentDefaultModel: ctx.get('agentDefaultModel'), llm: ctx.get('llm') }),
    assertRuntimeCurrent: () => live && assertLifetime() === true });
  const currentTicket = () => {
    const action = consumer.userAuthor.readAction(), origin = action.origin;
    need(action.format === 'dsh-author-user-action@1' && action.purpose === 'user-author' &&
      /^user-dsh-author-linmou-[a-f\d-]{36}$/iu.test(action.id) && uuid.test(action.projectId) && uuid.test(action.descriptionId) &&
      /^session-/u.test(action.sessionId) && uuid.test(action.sessionId.slice(8)) &&
      action.instanceRoot === fixed.instanceRoot && action.installation === fixed.installation &&
      Number.isSafeInteger(action.expiresAt) && now() < action.expiresAt && text(action.expectedUser) &&
      Number.isSafeInteger(action.checkpoint?.version) && action.checkpoint.version >= 0 &&
      Number.isSafeInteger(action.checkpoint?.sequence) && action.checkpoint.sequence >= 0 &&
      (origin === null && ['guided-brief', 'guided-answer', 'dialogue-brief', 'dialogue-answer', 'dialogue-revision', 'dialogue-resume'].includes(action.operation) ||
        origin?.runtimeId === 'dsh-tavern' && text(origin.workId) && text(origin.sessionId) &&
        ['current-proposal', 'current-diagnosis'].includes(action.operation)) &&
      live && assertLifetime() === true && consumer.userAuthor.assertCurrent(action) === true, 'DSHT_AUTHOR_USER_ACTION');
    return structuredClone(action);
  };
  async function terminal(state, receipt) {
    try { await writeFile(join(state.runRoot, 'TERMINAL.json'), JSON.stringify(receipt), { flag: 'wx' }); }
    catch (error) { throw Object.assign(new AggregateError([error], '正常作者终态未持久化，保留原claim'),
      { code: 'MIDTERM_AUTHOR_TERMINAL_WRITE', authorReceipt: receipt }); }
    if (active === state) active = undefined;
  }
  async function reserve(input) {
    const ticket = currentTicket();
    need(!active, 'MIDTERM_AUTHOR_DUPLICATE');
    need(input?.projectId === ticket.projectId && uuid.test(input.descriptionId) &&
      (!['current-proposal', 'current-diagnosis'].includes(ticket.operation) || input.descriptionId === ticket.descriptionId) &&
      input.workId === (ticket.origin?.workId ?? null) && typeof input.assertCurrent === 'function' &&
      input.assertCurrent() === true && Array.isArray(input.messages) && input.messages.length === 2 &&
      input.messages[0].role === 'system' && text(input.messages[0].content) && input.messages[1].role === 'user' &&
      input.messages[1].content === ticket.expectedUser &&
      isDeepStrictEqual(input.draftScope, ticket.draftScope) &&
      (input.toolName === undefined || input.toolName === OPENING_DRAFT_TOOL && ticket.operation === 'current-diagnosis'), 'MIDTERM_AUTHOR_INPUT');
    const state = { ticket, input, runRoot: join(ticketsRoot, ticket.id), controller: new AbortController(), nativeOutcome: null };
    active = state;
    try {
      await mkdir(ticketsRoot, { recursive: true });
      await mkdir(state.runRoot); // Durable original claim; failures never permit a duplicate action.
    } catch (error) { if (active === state) active = undefined; throw error; }
    const receiptBase = { contract: 'dsh-normal-author-terminal@1', id: ticket.id, sessionId: ticket.sessionId,
      binding, projectId: ticket.projectId, projectDescriptionId: ticket.descriptionId,
      ...(ticket.draftScope && { draftScope: ticket.draftScope }), connectionCreated: false, connectionClosed: false };
    const check = () => {
      need(active === state && isDeepStrictEqual(currentTicket(), ticket) && input.assertCurrent() === true, 'MIDTERM_AUTHOR_REVOKED');
      state.controller.signal.throwIfAborted(); return true;
    };
    let prepared;
    try {
      await writeFile(join(state.runRoot, 'RESERVED.json'), JSON.stringify({ id: ticket.id,
        instanceRoot: fixed.instanceRoot, installation: fixed.installation, projectId: ticket.projectId,
        projectDescriptionId: ticket.descriptionId, descriptionId: input.descriptionId, sessionId: ticket.sessionId,
        workId: input.workId, binding, ...(ticket.draftScope && {draftScope:ticket.draftScope}) }), { flag: 'wx' });
      prepared = await selection.prepareReservation({ sessionId: ticket.sessionId, assertCurrent: check,
        signal: state.controller.signal, ...(maxTokens === undefined ? {} : { maxTokens }),
        ...(input.toolName === undefined ? {} : { toolName: input.toolName }) });
      need(prepared.status === 'ready', 'DSHT_NORMAL_AUTHOR_MODEL_MISSING');
      check();
    } catch (error) {
      try { await terminal(state, { ...receiptBase, status: 'reservation-failed',
        failureCode: error.code ?? error.name, agentDisposed: true, leaseReleased: true, ownerRevoked: true }); }
      catch (writing) { throw new AggregateError([error, writing], '正常作者预留失败且原终态未写入'); }
      throw error;
    }
    let closing;
    const reservation = Object.freeze({ sessionId: ticket.sessionId, agentOptions: prepared.agentOptions,
      assertCurrent: prepared.assertCurrent, modelSelection: prepared,
      bindAgent(control) {
        need(active === state && !state.control && control?.sessionId === ticket.sessionId &&
          typeof control.cancel === 'function', 'DSHT_NORMAL_AUTHOR_BINDING');
        state.session = ctx.get('agents').get(ticket.sessionId)?.session;
        state.control = Object.freeze({ sessionId: control.sessionId, cancel() {
          const result = control.cancel();
          if (result?.requested === true) state.cancelRequested = true;
          return result;
        } });
        if (!live) state.control.cancel();
        return state.control;
      },
      captureFailedDraft(error) {
        need(active !== state && state.nativeOutcome?.flushConfirmed === true && state.nativeOutcome.disposed === true &&
          state.nativeOutcome.reason?.kind === 'error' && ticket.draftScope && error.code === 'DSHT_CREATOR_AGENT_INCOMPLETE',
          'DSHT_AUTHOR_FAILED_COLD_UNCONFIRMED');
        const record = JSON.parse(readFileSync(join(fixed.actionRoot, 'author-' + ticket.id.slice('user-dsh-author-linmou-'.length) + '.json'), 'utf8'));
        return { contract: 'dsh-author-failed-cold@1', id: ticket.id, projectId: ticket.projectId,
          executionSessionId: ticket.sessionId, draftScope: structuredClone(ticket.draftScope),
          nativeIdentity: record.nativeIdentity, runtimeGeneration: record.lifetimeId,
          nativeOutcome: structuredClone(state.nativeOutcome), messages: structuredClone(input.messages),
          error: structuredClone(state.nativeOutcome.failureError) };
      },
      release: () => closing ??= (async () => {
        const receipt = { ...receiptBase, status: 'cleanup-pending', nativeOutcome: state.nativeOutcome,
          agentDisposed: false, ownerRevoked: false, leaseReleased: false };
        try {
          need(active === state && ctx.get('agents').get(ticket.sessionId) === undefined, 'MIDTERM_AUTHOR_AGENT_NOT_DISPOSED');
          receipt.agentDisposed = true;
          try { receipt.ownerRevoked = input.assertCurrent() !== true; } catch { receipt.ownerRevoked = true; }
          need(receipt.ownerRevoked, 'MIDTERM_AUTHOR_OWNER_STILL_CURRENT');
          receipt.leaseReleased = true;
          receipt.status = state.nativeOutcome?.status ?? 'closed-native-unobserved';
          await terminal(state, receipt);
        } catch (error) {
          if (error.code === 'MIDTERM_AUTHOR_TERMINAL_WRITE') throw error;
          receipt.cleanupFailureCode = error.code ?? error.name;
          try { await writeFile(join(state.runRoot, 'TERMINAL.json'), JSON.stringify(receipt), { flag: 'wx' }); }
          catch (writing) { throw Object.assign(new AggregateError([error, writing], '正常作者释放失败且终态未写入'), { code: 'MIDTERM_AUTHOR_TERMINAL_WRITE', authorReceipt: receipt }); }
          throw error;
        }
      })() });
    reservations.add(reservation); return reservation;
  }
  const dispatch = Object.freeze({ contract: NORMAL_AUTHOR_MODEL_SELECTION, openingDialogue: true, authorCancel: true,
    authorDraftResume: true,
    assertDraftResume(input) {
      const ticket = currentTicket();
      need(ticket.operation === 'dialogue-resume' && input.projectId === ticket.projectId &&
        input.descriptionId === ticket.descriptionId && isDeepStrictEqual(input.resumeDraft, ticket.draftResume) &&
        isDeepStrictEqual(input.resumeDraft.checkpoint, ticket.checkpoint), 'DSHT_AUTHOR_DRAFT_RESUME_SCOPE');
      return true;
    },
    reserveAuthor: reserve, reserveOpeningToolAuthor: reserve,
    assertReservation(reservation) {
      need(reservations.has(reservation), 'DSHT_NORMAL_AUTHOR_BINDING');
      selection.assertBinding(reservation.modelSelection.binding); return reservation.assertCurrent();
    },
    observeNativeOutcome(sessionId, outcome) {
      need(active?.ticket.sessionId === sessionId && !active.nativeOutcome &&
        ['completed', 'failed'].includes(outcome?.status) &&
        (outcome.status !== 'completed' || outcome.flushConfirmed === true && outcome.agentDisposed === true), 'MIDTERM_AUTHOR_NATIVE_OUTCOME');
      active.nativeOutcome = structuredClone(outcome);
      if (outcome.status === 'failed' && active.cancelRequested) {
        const session = active.session;
        const ending = session?.snapshotEvents().findLast(event => event.type === 'turn/end')?.data.reason;
        if (ending?.kind === 'aborted' && ending.reason?.kind === 'user' && ctx.get('agents').get(sessionId) === undefined)
          Object.assign(active.nativeOutcome, { cancelled: true, cancelReason: 'user', agentDisposed: true });
      }
    },
    dispatchNative(input, wire, run, deliver) {
      const task = Promise.resolve().then(() => consumer.dispatchNative(input, wire, run, deliver));
      pending.add(task); return task.finally(() => pending.delete(task));
    },
    beginCurrentAuthor() { return currentAuthors.begin(); },
    readCurrentAuthorPending(scope) { return currentAuthors.pending(scope); },
    stopCurrentAuthor(query) { return currentAuthors.stop(query); },
    readCurrentAuthor(query) { return currentAuthors.read(query); },
    readFailedDraft(witness) {
      need(live && assertLifetime() === true && witness?.contract === 'dsh-author-failed-cold@1' &&
        /^user-dsh-author-linmou-[a-f\d-]{36}$/iu.test(witness.id), 'DSHT_AUTHOR_FAILED_COLD_SCOPE');
      const requestId = witness.id.slice('user-dsh-author-linmou-'.length);
      const record = JSON.parse(readFileSync(join(fixed.actionRoot, 'author-' + requestId + '.json'), 'utf8'));
      const reserved = JSON.parse(readFileSync(join(ticketsRoot, witness.id, 'RESERVED.json'), 'utf8'));
      const terminal = JSON.parse(readFileSync(join(ticketsRoot, witness.id, 'TERMINAL.json'), 'utf8'));
      const retired = JSON.parse(readFileSync(join(fixed.actionRoot, 'author-' + requestId + '.retired.json'), 'utf8'));
      const action = record.action;
      need(record.format === 'native-user-request-association@1' && action.id === witness.id &&
        action.installation === fixed.installation && action.instanceRoot === fixed.instanceRoot && action.origin === null &&
        action.projectId === witness.projectId && action.sessionId === witness.executionSessionId &&
        isDeepStrictEqual(action.draftScope, witness.draftScope) && isDeepStrictEqual(record.nativeIdentity, witness.nativeIdentity) &&
        record.lifetimeId === witness.runtimeGeneration && Number.isSafeInteger(record.parentPid) && record.parentPid > 0 &&
        isDeepStrictEqual(terminal.binding.ownerIdentity,{generation:record.nativeIdentity.generation,pid:record.nativeIdentity.pid}) &&
        reserved.installation === fixed.installation && reserved.instanceRoot === fixed.instanceRoot &&
        isDeepStrictEqual(reserved.draftScope,witness.draftScope) && reserved.id === action.id && reserved.sessionId === action.sessionId &&
        reserved.projectId === action.projectId && reserved.projectDescriptionId === action.descriptionId &&
        isDeepStrictEqual(reserved.binding, terminal.binding) && terminal.binding.runtimeGeneration === record.lifetimeId &&
        terminal.id === action.id && terminal.sessionId === action.sessionId && terminal.projectId === action.projectId &&
        terminal.projectDescriptionId === action.descriptionId && isDeepStrictEqual(terminal.draftScope, witness.draftScope) &&
        terminal.status === 'failed' && terminal.agentDisposed === true && terminal.ownerRevoked === true && terminal.leaseReleased === true &&
        terminal.nativeOutcome?.status === 'failed' && terminal.nativeOutcome.disposed === true && terminal.nativeOutcome.flushConfirmed === true &&
        terminal.nativeOutcome.sessionId === action.sessionId && terminal.nativeOutcome.reason?.kind === 'error' &&
        isDeepStrictEqual(terminal.nativeOutcome, witness.nativeOutcome) && retired.id === action.id &&
        retired.lifetimeId === record.lifetimeId && witness.error?.code === 'DSHT_CREATOR_AGENT_INCOMPLETE' &&
        isDeepStrictEqual(record.input.messages, witness.messages) && isDeepStrictEqual(witness.error, terminal.nativeOutcome.failureError) &&
        record.input.openingGuideTurn === witness.draftScope.turn && isDeepStrictEqual(record.input.draftScope,witness.draftScope) &&
        witness.nativeOutcome.startSeq >= witness.nativeOutcome.firstSeq && witness.nativeOutcome.endSeq > witness.nativeOutcome.startSeq &&
        Number.isSafeInteger(witness.nativeOutcome.turn) && witness.nativeOutcome.turn > 0, 'DSHT_AUTHOR_FAILED_COLD_UNCONFIRMED');
      return structuredClone(witness);
    },
    readUserOutcome(query) {
      need(consumer.userAuthor.assertQuery(query) === true, 'DSHT_AUTHOR_USER_QUERY');
      const dir = join(ticketsRoot, query.id), optional = name => { try { return JSON.parse(readFileSync(join(dir, name), 'utf8')); }
        catch (error) { if (error.code === 'ENOENT') return null; throw error; } };
      const reserved = optional('RESERVED.json'), receipt = optional('TERMINAL.json');
      need(!reserved || ['id', 'projectId', 'projectDescriptionId', 'sessionId'].every(key => reserved[key] === query[key]) &&
        (query.descriptionId === undefined || query.descriptionId === reserved.descriptionId), 'DSHT_AUTHOR_USER_QUERY');
      need(!receipt || receipt.id === query.id && receipt.sessionId === query.sessionId, 'DSHT_AUTHOR_USER_QUERY');
      return { ...query, descriptionId: reserved?.descriptionId ?? null,
        state: receipt ? receipt.leaseReleased ? 'terminal' : 'cleanup-pending' : reserved ? 'pending' : 'unknown', ...(receipt && { receipt }) };
    },
    async dispose() {
      live = false; selection.dispose(); active?.controller.abort(fail('DSHT_NORMAL_AUTHOR_MODEL_STALE'));
      let cancelError;
      try { active?.control?.cancel(); } catch (error) { cancelError = error; }
      consumer.deregister();
      const results = await Promise.allSettled([...pending]);
      if (cancelError) throw cancelError;
      if (active) throw fail('DSHT_NORMAL_AUTHOR_CLEANUP_PENDING');
      // Completed failed calls have their own original error/receipt; they are
      // not fresh disposer failures once the original reservation is released.
      return { drained: results.length };
    },
  });
  currentAuthors = createCurrentCardAuthorControl({ consumer, dispatch });
  dispatches.add(dispatch); return dispatch;
}

export const inject = ['llm', 'agents'];
export async function apply(ctx, config) {
  const descriptor = JSON.parse(await readFile(config.userAuthorControlDescriptor, 'utf8'));
  let live = true;
  const consumer = createNativeUserConsumer({ admission: { mode: 'use', installation: descriptor.installation, instanceRoot: descriptor.instanceRoot },
    actionRoot: descriptor.actionRoot, lifetimeId: descriptor.lifetimeId, parentPid: descriptor.parentPid, nativePid: process.pid,
    assertSource: () => live && existsSync(descriptor.installation),
    assertLifetime: () => live && process.ppid === descriptor.parentPid });
  const dispatch = createNormalUserAuthorDispatch({ ctx, consumer, descriptor,
    assertLifetime: () => live && process.ppid === descriptor.parentPid, maxTokens: config.maxTokens });
  ctx.provide('dshCreatorAuthorDispatch', dispatch);
  ctx.provide('dshCreatorAuthorUserOutcome', dispatch.readUserOutcome);
  ctx.effect(() => async () => { live = false; await dispatch.dispose(); });
  const owner = await import('../creator-owner-plugin.candidate.mjs');
  await ctx.plugin({ name: 'roleplay-harness-normal-creator-owner', inject: owner.inject, apply: owner.apply }, config.creatorOwner);
}

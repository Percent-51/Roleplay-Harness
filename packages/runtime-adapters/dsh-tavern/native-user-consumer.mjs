import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, isAbsolute, relative, resolve, sep } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { isNativePlayerAttachmentInput, nativePlayerInputText } from './native-player-action-preparation.candidate.mjs';

const fail = code => Object.assign(new Error(code), { code });
const need = (value, code = 'NATIVE_USER_CONSUMER_SCOPE') => { if (!value) throw fail(code); };
const text = value => typeof value === 'string' && !!value.trim();
const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/iu;
const inside = (root, path) => { const r = relative(resolve(root), resolve(path)); return r && r !== '..' && !r.startsWith('..' + sep) && !isAbsolute(r); };
const copy = value => structuredClone(value);
const llmOwner = llm => llm?.[Symbol.for('cordis.original')] ?? llm;
const models = new Set(['submit-opening-guide', 'revise-opening-dialogue', 'diagnose-opening', 'resume-author-draft']);
const unknown = new Set(['DSHT_CREATOR_OWNER_UNKNOWN', 'DSHT_CREATOR_OWNER_DISCONNECTED', 'DSHT_CREATOR_OWNER_RECOVERY_UNKNOWN']);
const hasCode = (error, codes) => codes.has(error?.code) || error?.errors?.some(e => hasCode(e, codes)) || (error?.cause && hasCode(error.cause, codes));

/** Constructed by main/native bootstrap, never by a renderer DTO. actionRoot is
 * the existing private native lifetime request area, not a card/save root. */
export function createNativeUserConsumer({ admission, actionRoot, lifetimeId, parentPid, nativePid,
  assertSource, assertLifetime, now = Date.now, actionMs = 900000, maxPlayerResponses = 32,
  io = { readFileSync, writeFileSync, existsSync }, id = randomUUID } = {}) {
  need(admission?.mode === 'use' && ['installation', 'instanceRoot'].every(k => isAbsolute(admission[k])));
  need(isAbsolute(actionRoot) && inside(admission.instanceRoot, actionRoot) && text(lifetimeId)
    && Number.isSafeInteger(parentPid) && parentPid > 0 && typeof assertSource === 'function' && typeof assertLifetime === 'function');
  need(Number.isSafeInteger(actionMs) && actionMs > 0 && Number.isSafeInteger(maxPlayerResponses) && maxPlayerResponses > 0);
  const parentStorage = new AsyncLocalStorage(), nativeStorage = new AsyncLocalStorage(), execution = new AsyncLocalStorage();
  const descriptions = new Map(), requests = new Map(), players = new Map(), llms = new WeakSet(), authorSessions = new Map();
  let stopped = false, childIdentity;
  const path = (requestId, suffix = 'json') => { need(uuid.test(requestId)); return join(actionRoot, 'author-' + requestId + '.' + suffix); };
  function current() {
    need(!stopped && !io.existsSync(join(actionRoot, 'MODEL-REVOKED.json')), 'NATIVE_USER_CONSUMER_REVOKED');
    need(assertLifetime() === true, 'NATIVE_USER_CONSUMER_LIFETIME');
    need(assertSource() === true, 'NATIVE_USER_CONSUMER_SOURCE');
    return true;
  }
  function recordOf(requestId) {
    const record = JSON.parse(io.readFileSync(path(requestId), 'utf8'));
    need(record.format === 'native-user-request-association@1' && record.lifetimeId === lifetimeId
      && record.parentPid === parentPid && isDeepStrictEqual(record.nativeIdentity, childIdentity), 'NATIVE_USER_CONSUMER_ASSOCIATION');
    return record;
  }
  function actionCurrent(action) {
    current(); need(action && now() < action.expiresAt, 'NATIVE_USER_CONSUMER_EXPIRED');
    const requestId = action.id.slice('user-dsh-author-linmou-'.length), record = recordOf(requestId);
    need(isDeepStrictEqual(record.action, action) && !io.existsSync(path(requestId, 'retired.json')), 'NATIVE_USER_CONSUMER_AUTHOR_RETIRED');
    return true;
  }
  function authorAction() {
    const action = nativeStorage.getStore()?.action ?? parentStorage.getStore()?.action;
    need(action, 'NATIVE_USER_CONSUMER_AUTHOR_NOT_CAPTURED'); actionCurrent(action); return copy(action);
  }
  const userAuthor = Object.freeze({ readAction: authorAction, assertCurrent: actionCurrent,
    assertQuery(query) {
      need(query && /^user-dsh-author-linmou-[a-f\d-]{36}$/iu.test(query.id), 'NATIVE_USER_CONSUMER_QUERY');
      const record = recordOf(query.id.slice('user-dsh-author-linmou-'.length)), a = record.action;
      need(['projectId', 'sessionId'].every(k => query[k] === a[k]) && query.projectDescriptionId === a.descriptionId,
        'NATIVE_USER_CONSUMER_QUERY');
      return true; // Read/Close/Stop remain usable after model revocation/retirement.
    } });
  function retire(row) {
    if (row.retired || !row.action) return;
    io.writeFileSync(path(row.requestId, 'retired.json'), JSON.stringify({ lifetimeId, id: row.action.id }), { flag: 'wx' });
    row.retired = true;
  }
  const api = {
    userAuthor,
    bindChild(identity) {
      need(identity && text(identity.generation) && Number.isSafeInteger(identity.pid) && identity.pid > 0);
      if (childIdentity) need(isDeepStrictEqual(identity, childIdentity), 'NATIVE_USER_CONSUMER_CHILD_CHANGED');
      else childIdentity = copy(identity);
    },
    async withHttpRequest({ action, input, request, entry }, task) {
      const model = models.has(action) || action === 'propose' && input.mode === 'model';
      if (!model) return task();
      current(); need(entry?.project?.projectId === input.projectId && typeof entry.project.workbench?.getState === 'function');
      need(request instanceof Request && request.method === 'POST' && new URL(request.url).pathname.endsWith('/' + action));
      const state = await entry.project.workbench.getState(); current();
      need(state?.checkpoint && Number.isSafeInteger(state.checkpoint.version) && Number.isSafeInteger(state.checkpoint.sequence));
      if (action === 'resume-author-draft') need(input.sessionId === state.sessionId &&
        isDeepStrictEqual(input.checkpoint, state.checkpoint) && entry.origin === null && uuid.test(input.resumeRef) &&
        /^dialogue:[1-9]\d*$/u.test(input.failedTurn) && text(input.text), 'NATIVE_USER_CONSUMER_RESUME_SCOPE');
      const row = { requestId: id(), input: copy(input), actionName: action, projectId: input.projectId,
        origin: copy(entry.origin), editingSessionId: state.sessionId, checkpoint: copy(state.checkpoint), entry, request, retired: false };
      requests.set(row.requestId, row);
      return parentStorage.run(row, async () => {
        try { const result = await task(); retire(row); return result; }
        catch (error) { if (!hasCode(error, unknown)) retire(row); throw error; }
      });
    },
    parentPermission(fullPermission, scope) {
      const row = parentStorage.getStore();
      if (!row || row.retired || scope?.operation !== 'model' || scope.projectId !== row.projectId
        || !isDeepStrictEqual(scope.origin, row.origin)) return false;
      current();
      // Before the original project constructs its final two messages, this
      // admits ONLY this authenticated project request, never a model fetch.
      return row.action ? fullPermission(scope) === true : true;
    },
    observeDescription(input, value) {
      if (input.operation !== 'describe' && input.operation !== 'resume-unconfirmed-dialogue') return value;
      need(value?.projectId === input.projectId && uuid.test(value.descriptionId)
        && (input.operation !== 'resume-unconfirmed-dialogue' || value.descriptionId === input.descriptionId));
      descriptions.set(input.projectId, { descriptionId: value.descriptionId, origin: copy(value.returnTarget ?? null) });
      return value;
    },
    authorWire(input, ipcRequestId, identity) {
      if (input.operation !== 'author') return undefined;
      current(); api.bindChild(identity);
      const row = parentStorage.getStore(), description = descriptions.get(input.projectId);
      need(row && !row.action && !row.retired && row.projectId === input.projectId && description
        && input.descriptionId === description.descriptionId && uuid.test(ipcRequestId), 'NATIVE_USER_CONSUMER_AUTHOR_WIRE');
      need(Array.isArray(input.messages) && input.messages.length === 2 && input.messages[0].role === 'system'
        && input.messages[1].role === 'user' && input.messages.every(m => text(m.content)), 'NATIVE_USER_CONSUMER_MESSAGES');
      const operation = input.openingDiagnosis === true ? 'current-diagnosis' : row.origin !== null ? 'current-proposal'
        : input.openingGuideTurn === 'brief' ? 'guided-brief' : input.openingGuideTurn === 'answer' ? 'guided-answer'
          : row.actionName === 'resume-author-draft' ? 'dialogue-resume'
          : row.actionName === 'revise-opening-dialogue' ? 'dialogue-revision'
            : input.openingGuideTurn === 'dialogue:1' ? 'dialogue-brief' : 'dialogue-answer';
      if (input.draftScope) need(row.origin === null && input.draftScope.sessionId === row.editingSessionId &&
        isDeepStrictEqual(input.draftScope.checkpoint,row.checkpoint), 'NATIVE_USER_CONSUMER_DRAFT_SCOPE');
      const action = { format: 'dsh-author-user-action@1', purpose: 'user-author', id: 'user-dsh-author-linmou-' + row.requestId,
        installation: admission.installation, instanceRoot: admission.instanceRoot, projectId: input.projectId,
        descriptionId: description.descriptionId, checkpoint: row.checkpoint, origin: row.origin, operation,
        ...(input.draftScope && { draftScope: copy(input.draftScope) }),
        expectedUser: input.messages[1].content, sessionId: 'session-' + id(), expiresAt: now() + actionMs,
        ...(operation === 'dialogue-resume' && { draftResume: { resumeRef: row.input.resumeRef, sessionId: row.input.sessionId,
          failedTurn: row.input.failedTurn, checkpoint: row.input.checkpoint, text: row.input.text } }) };
      need(operation !== 'dialogue-resume' || isDeepStrictEqual(input.resumeDraft, action.draftResume), 'NATIVE_USER_CONSUMER_RESUME_SCOPE');
      const record = { format: 'native-user-request-association@1', lifetimeId, parentPid, nativeIdentity: childIdentity,
        ipcRequestId, input: copy(input), action };
      io.writeFileSync(path(row.requestId), JSON.stringify(record), { flag: 'wx' }); row.action = action;
      return Object.freeze({ lifetimeId, requestId: row.requestId, ipcRequestId, nativeIdentity: copy(childIdentity) });
    },
    dispatchNative(input, wire, dispatch, deliver) {
      if (input.operation !== 'author') return dispatch(input, deliver);
      current(); need(wire?.lifetimeId === lifetimeId && uuid.test(wire.requestId) && uuid.test(wire.ipcRequestId));
      if (nativePid !== undefined) need(wire.nativeIdentity?.pid === nativePid, 'NATIVE_USER_CONSUMER_NATIVE_PID');
      api.bindChild(wire.nativeIdentity);
      const record = recordOf(wire.requestId);
      need(record.ipcRequestId === wire.ipcRequestId && isDeepStrictEqual(record.input, input), 'NATIVE_USER_CONSUMER_NATIVE_WIRE');
      actionCurrent(record.action); authorSessions.set(record.action.sessionId, record.action);
      return nativeStorage.run(record, () => dispatch(input, deliver));
    },
    userPlayer: Object.freeze({
      readAction(scope) {
        current(); need(scope?.kind === 'foreground' && scope.parentAction);
        const parent = scope.parentAction, key = JSON.stringify([parent.parentSessionId, parent.requestId]);
        const prior = players.get(key);
        if (prior) { need(isDeepStrictEqual(prior.parent, parent), 'NATIVE_USER_CONSUMER_PLAYER_BINDING'); return copy(prior.action); }
        const attachment = Object.hasOwn(parent, 'input');
        need(parent.binding?.sessionId === parent.parentSessionId && text(parent.binding.workId)
          && (attachment ? isNativePlayerAttachmentInput(parent.input) && parent.text === nativePlayerInputText(parent.input) : text(parent.text)));
        const action = { format: attachment ? 'dsh-player-user-action@2' : 'dsh-player-user-action@1', purpose: 'user-player', id: 'user-dsh-player-' + id(),
          installation: admission.installation, instanceRoot: admission.instanceRoot, runRoot: join(actionRoot, 'player-' + id()),
          workId: parent.binding.workId, sessionId: parent.parentSessionId, requestId: parent.requestId, text: parent.text,
          expiresAt: now() + actionMs, maxResponses: maxPlayerResponses, ...(attachment && { input: copy(parent.input) }) };
        players.set(key, { action, parent: copy(parent) }); return copy(action);
      },
      assertCurrent(action) {
        current(); const row = players.get(JSON.stringify([action?.sessionId, action?.requestId]));
        need(row && isDeepStrictEqual(row.action, action) && now() < action.expiresAt, 'NATIVE_USER_CONSUMER_PLAYER_REVOKED');
        return true; // Original preparation/owner independently rechecks turn/seq/document.
      },
    }),
    registerLlm(llm) { current(); need(typeof llm?.stream === 'function'); llms.add(llmOwner(llm)); },
    async guardStream(llm, options, open, owner) {
      current(); need(llms.has(llmOwner(llm)), 'NATIVE_USER_CONSUMER_LLM');
      let scope, action = authorSessions.get(options.sessionId);
      if (action) actionCurrent(action);
      else { scope = await owner.current(options); await scope.assertCurrent(); }
      const token = { options, action, scope };
      try {
        const iterator = execution.run(token, () => open()[Symbol.asyncIterator]());
        let released = false;
        const release = () => { if (!released) { released = true; scope?.release?.(); } };
        return { [Symbol.asyncIterator]() { return this; },
          next: (...args) => execution.run(token, async () => { try { const result = await iterator.next(...args); if (result.done) release(); return result; } catch (error) { release(); throw error; } }),
          return: (...args) => execution.run(token, async () => { try { return await iterator.return?.(...args) ?? { done: true }; } finally { release(); } }),
          throw: (...args) => execution.run(token, async () => { try { return await iterator.throw(...args); } finally { release(); } }) };
      } catch (error) { scope?.release?.(); throw error; }
    },
    assertPiAi(options) {
      current(); const token = execution.getStore();
      need(token && ['sessionId', 'provider', 'model', 'signal'].every(k => options?.[k] === token.options[k]), 'NATIVE_USER_CONSUMER_PIAI');
      if (token.action) actionCurrent(token.action); else token.scope.assertSynchronous?.();
      return true;
    },
    async *sdkStream(llm, options, open, owner) {
      const iterator = await api.guardStream(llm, options, open, owner);
      for await (const chunk of iterator) yield chunk;
    },
    recoverParent(requestId, originalRecover) {
      const row = requests.get(requestId); need(row?.action && !row.retired);
      return parentStorage.run(row, originalRecover); // original recovery only; no dispatch/send.
    },
    acknowledgeParentLedger(requestId) {
      const row = requests.get(requestId); need(row?.action); retire(row);
    },
    revokeModels() {
      if (!io.existsSync(join(actionRoot, 'MODEL-REVOKED.json')))
        io.writeFileSync(join(actionRoot, 'MODEL-REVOKED.json'), JSON.stringify({ lifetimeId }), { flag: 'wx' });
    },
    deregister() { stopped = true; },
    status: () => ({ stopped, lifetimeId, authorRequests: [...requests.values()].map(r => ({ requestId: r.requestId,
      id: r.action?.id ?? null, retired: r.retired })), playerRequests: players.size }),
  };
  return Object.freeze(api);
}

/** DI is resolved from admitted lower modules before CLI first import. The
 * original observer/receipt/transport are prepared by original bootstrap. */
export function createNativeUserLifetime({ consumer, admission, modules, assertSource } = {}) {
  const { playerService, authorService, authorAuthority, playerAuthority, playerActions } = modules;
  need(typeof assertSource === 'function' && consumer?.userAuthor && consumer?.userPlayer);
  let preparation, actions;
  const a = Object.freeze({ ...admission, mode: 'use', openingDialogue: true, playerStage: true });
  return Object.freeze({ admission: a, consumer,
    prepare(options = {}) {
      need(!preparation); need(assertSource() === true);
      actions = playerActions.createDshPlayerUserActionPreparation({ admission: { ...a, runRoot: options.actionRoot },
        userPlayer: consumer.userPlayer, createAuthority: args => playerAuthority.createMidtermDshPlayerActionAuthority(args),
        ...(options.actionOptions ?? {}) });
      try { preparation = playerService.prepareMidtermNativePlayer(a, { beforeFetch: actions.beforeFetch,
        onInvocation: actions.onInvocation, ...(options.playerOptions ?? {}) }); return preparation; }
      catch (error) { actions.deregister(); throw error; }
    },
    nativePlugin(options = {}) {
      need(preparation); need(assertSource() === true);
      const plugin = playerService.createMidtermNativePlayerPlugin(a, { ...options, userAuthor: consumer.userAuthor,
        authorityFactory: authorAuthority.createMidtermAuthorTicketAuthority });
      return { ...plugin, async apply(ctx) { consumer.registerLlm(ctx.llm); return plugin.apply(ctx); } };
    },
    parentPlugin() {
      const plugin = authorService.createMidtermParentAuthorPlugin(a, { userAuthor: consumer.userAuthor });
      return { ...plugin, apply(ctx) { return plugin.apply({ ...ctx, provide(name, value) {
        return ctx.provide(name, name === 'dshCreatorAuthorPermission' ? scope => consumer.parentPermission(value, scope) : value);
      } }); } };
    },
    deregister() {
      const errors = []; consumer.deregister();
      for (const owner of [actions, preparation]) try { owner?.deregister(); } catch (error) { errors.push(error); }
      if (errors.length) throw errors.length === 1 ? errors[0] : new AggregateError(errors, 'USER native lifetime cleanup failed');
    },
  });
}

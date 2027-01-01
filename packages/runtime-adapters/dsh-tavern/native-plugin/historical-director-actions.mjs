import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual as equal } from 'node:util';

export const HISTORICAL_DIRECTOR_ACTION = 'dsh-stage-director-user-action@1';
const cleanupFailures=new WeakSet();
export function markHistoricalDirectorCleanupFailure(error){if(error&&typeof error==='object')cleanupFailures.add(error);return error;}
export function isHistoricalDirectorCleanupFailure(error){return cleanupFailures.has(error)||error?.errors?.some(isHistoricalDirectorCleanupFailure)||error?.cause&&isHistoricalDirectorCleanupFailure(error.cause);}
const scopeOwners = new WeakMap(), scopeProofs=new WeakMap(), scopeKey=Symbol('historical-director-scope');
function ownerOf(scope){if(scopeOwners.has(scope))return scopeOwners.get(scope);const proof=scope?.[scopeKey],row=scopeProofs.get(proof);if(!row)return null;for(const key of ['format','kind','parentAction','parentSessionId','sessionId','requestId','turn','historyAction','nativeTaskProvenance','assertSynchronous','release'])if(scope[key]!==row.scope[key])return null;scopeOwners.set(scope,row.owner);return row.owner;}
const fail = (code, message = code) => Object.assign(new Error(message), { code });
const need = (ok, code = 'DSHT_DIRECTOR_ACTION_SCOPE') => { if (!ok) throw fail(code); };
const clone = value => structuredClone(value);
const text = value => typeof value === 'string' && value.length > 0;
const messageFor = (chat, turn) => chat?.messages?.find(message => message.role === 'assistant' && Number(message.turn || (message.greeting ? 1 : 0)) === turn);
const documentOf = input => Object.fromEntries(['ticket', 'surfaceId', 'documentId', 'surfaceVersion'].filter(key => input[key] !== undefined).map(key => [key, input[key]]));
export const isHistoricalDirectorScope = scope => !!ownerOf(scope);
export function wrapHistoricalDirectorScope(scope,check) { const owner=ownerOf(scope);need(owner);const wrapped=Object.freeze({...scope,async assertCurrent(){check();await scope.assertCurrent();check();return true;}});scopeOwners.set(wrapped,owner);return wrapped; }
export function historicalDirectorBeforeFetch(scope, options) {
  const owner = ownerOf(scope); need(owner); return owner.beforeFetch(scope, options);
}
export function historicalDirectorOnInvocation(dto) {
  const owner = scopeOwners.get(dto?.scope); need(owner); return owner.onInvocation(dto);
}

/** Same-process capability owner, created only by the existing native Stage owner.
 * HTTP callers never receive the token; records remain owned until the original
 * Stage job's writes AND background runner's flush/dispose have settled. */
export function createHistoricalDirectorActions({ admission, dependencies: deps, isCurrent, now = Date.now, id = randomUUID } = {}) {
  need(admission && deps && typeof isCurrent === 'function');
  const closingDocuments=new Set(),closingTickets=new Set(),pendingRequests=new Set(),requestContext=new AsyncLocalStorage();
  const rows = new Map(), tokens = new WeakMap(), context = new AsyncLocalStorage();
  let retired = false;
  const current = () => need(!retired && isCurrent() === true && admission.mode !== 'inspect', 'DSHT_DIRECTOR_RUNTIME_STALE');
  function requestCurrent(request){current();need(!request?.cancelled&&!closingTickets.has(request?.document.ticket)&&!closingDocuments.has(JSON.stringify(request?.document)),'DSHT_DIRECTOR_DOCUMENT_CLOSING');}
  async function runRequest({document,identity},work){const request={document:documentOf(document),identity:clone(identity),cancelled:false};requestCurrent(request);need(typeof work==='function');request.done=new Promise((resolve,reject)=>{request.resolve=resolve;request.reject=reject;});request.done.catch(()=>{});pendingRequests.add(request);try{return await requestContext.run(request,()=>work(()=>requestCurrent(request)));}catch(error){request.error=error;throw error;}finally{if(request.error && !(request.cancelled&&['DSHT_DIRECTOR_DOCUMENT_CLOSING','DSHT_DIRECTOR_RUNTIME_STALE'].includes(request.error.code)))request.reject(request.error);else request.resolve();pendingRequests.delete(request);}}
  function cancelRequests(matches){const requests=[...pendingRequests].filter(matches);for(const request of requests)request.cancelled=true;return requests.map(request=>request.done);}
  function rowOf(token) { const row = tokens.get(token); need(row && rows.get(row.key) === row); return row; }
  function synchronous(row, { stopped = false } = {}) {
    current();need(row.ownerIdentity===admission.ownerIdentity&&row.runtimeGeneration===admission.runtimeGeneration&&row.runtimeVersion===admission.runtimeVersion,'DSHT_DIRECTOR_RUNTIME_STALE'); need(!row.released && !row.closed, 'DSHT_DIRECTOR_ACTION_RETIRED');
    need(now() < row.expiresAt, 'DSHT_DIRECTOR_ACTION_EXPIRED');
    need(row.lease.assertCurrent() === true, 'DSHT_DIRECTOR_DOCUMENT_STALE');
    need(deps.getSession(row.sessionId) === row.session && deps.getAgent(row.sessionId) === row.agent && row.agent?.session === row.session);
    if (!stopped) row.controller.signal.throwIfAborted();
    return true;
  }
  function assertChat(row, chat, fence, { beforeReset = false } = {}) {
    synchronous(row);
    need(chat?.id === row.chatId && chat.sessionId === row.sessionId && chat.cardPath === row.workId && chat.timeline?.branchId === row.branchId, 'DSHT_DIRECTOR_SOURCE_CHANGED');
    const message = messageFor(chat, row.turn);
    need(message && equal(message.nativeAnchor, row.nativeAnchor) && Number(message.stageDirectionGeneration || 0) === (beforeReset ? row.originalGeneration : row.generation), 'DSHT_DIRECTOR_SOURCE_CHANGED');
    need(text(fence) && fence === (beforeReset ? row.beforeFence : row.fence), 'DSHT_DIRECTOR_SOURCE_CHANGED');
    const anchor = deps.resolveSessionRoundAnchor(row.session, row.nativeAnchor);
    need(anchor?.input != null && anchor?.reply != null && equal(anchor, row.resolvedAnchor), 'DSHT_DIRECTOR_ANCHOR_STALE');
    return true;
  }
  function snapshot(row) { return { format: HISTORICAL_DIRECTOR_ACTION, requestId: row.requestId, stopId: row.stopId ?? null,
    sessionId: row.sessionId, turn: row.turn, status: row.status, leaseReleased: row.released, responses: row.responses,
    ...(row.error ? { error: { code: row.error.code, message: row.error.message } } : {}) }; }
  function release(row) { clearTimeout(row.timer); row.released = true; row.status = row.controller.signal.aborted ? 'cancelled' : row.error ? 'failed' : 'completed'; }
  function finish(row){if(row.settled || row.admissionStarted&&!row.admissionDone || row.job&&!row.jobDone)return;row.settled=true;if(row.error&&isHistoricalDirectorCleanupFailure(row.error)){clearTimeout(row.timer);row.status='cleanup-failed';}else release(row);if(row.error)row.rejectCompletion(row.error);else row.resolveCompletion();}
  async function runAdmission(token,work){const row=rowOf(token);need(!row.admissionStarted&&!row.job&&typeof work==='function');row.admissionStarted=true;try{return await work();}catch(error){row.error??=error;throw error;}finally{row.admissionDone=true;finish(row);}}
  async function admit({ identity, document, documentLease, chat, turn, fence, sourceKey }) {
    const request=requestContext.getStore();if(request){need(equal(request.document,documentOf(document))&&equal(request.identity,identity));requestCurrent(request);}
    current(); need(Number.isSafeInteger(turn) && turn > 0 && text(sourceKey) && text(fence));
    need(text(identity?.workId) && text(identity?.sessionId) && ['ticket', 'surfaceId', 'documentId'].every(key => text(document?.[key])));
    need(!closingTickets.has(document?.ticket)&&!closingDocuments.has(JSON.stringify(documentOf(document))), 'DSHT_DIRECTOR_DOCUMENT_CLOSING');
    const key = JSON.stringify([chat?.id, turn]);
    const old = rows.get(key); need(!old || old.released, 'DSHT_DIRECTOR_ACTION_BUSY');
    const binding = documentLease?.binding ?? await admission.currentBinding(); current();
    need(binding?.workId === identity.workId && binding.sessionId === identity.sessionId && chat?.sessionId === binding.sessionId && chat.cardPath === binding.workId);
    need(documentLease || typeof admission.captureDocumentLease === 'function', 'DSHT_DIRECTOR_DOCUMENT_LEASE_MISSING');
    const lease = documentLease ?? admission.captureDocumentLease(binding); need(lease?.assertCurrent?.() === true, 'DSHT_DIRECTOR_DOCUMENT_STALE');
    const session = deps.getSession(chat.sessionId), agent = deps.getAgent(chat.sessionId), message = messageFor(chat, turn);
    need(session && agent?.session === session && session.header?.origin !== 'subagent' && !admission.isAuthorSession(chat.sessionId));
    need(agent.phase?.kind !== 'running' && message?.greeting !== true && message?.nativeAnchor, 'DSHT_DIRECTOR_ORIGINAL_ROUND_REQUIRED');
    const anchor = deps.resolveSessionRoundAnchor(session, message.nativeAnchor);
    need(anchor?.input != null && anchor?.reply != null, 'DSHT_DIRECTOR_ANCHOR_STALE');
    if(request)requestCurrent(request);
    need(!closingTickets.has(document.ticket)&&!closingDocuments.has(JSON.stringify(documentOf(document))), 'DSHT_DIRECTOR_DOCUMENT_CLOSING');
    // The capability is created only after every pre-reset admission condition.
    const token = Object.freeze({ format: HISTORICAL_DIRECTOR_ACTION, parentAction: null });
    const row = { token, key, requestId: id(), identity: clone(identity), document: documentOf(document), binding: clone(binding),
      chatId: chat.id, workId: chat.cardPath, sessionId: chat.sessionId, branchId: chat.timeline.branchId, turn,
      session, agent, lease, nativeAnchor: clone(message.nativeAnchor), resolvedAnchor: clone(anchor), sourceKey,
      originalGeneration: Number(message.stageDirectionGeneration || 0), beforeFence: fence,
      ownerIdentity:admission.ownerIdentity,runtimeGeneration:admission.runtimeGeneration,runtimeVersion:admission.runtimeVersion,
      controller: new AbortController(), expiresAt: now() + 900000, responses: 0, released: false, closed: false, status: 'accepted',
      pending: new WeakMap(),claims:new WeakSet() };
    row.completion=new Promise((resolve,reject)=>{row.resolveCompletion=resolve;row.rejectCompletion=reject;});row.completion.catch(()=>{});
    tokens.set(token, row); rows.set(key, row);
    row.timer=setTimeout(()=>{if(!row.released){if(row.job)row.job.stopped=true;row.controller.abort(fail('DSHT_DIRECTOR_ACTION_EXPIRED'));}},900000);row.timer.unref?.();
    assertChat(row, chat, fence, { beforeReset: true });
    return token;
  }
  function bindReset(token, chat, fence) {
    const row = rowOf(token); synchronous(row); need(row.generation === undefined && !row.job);
    row.generation = row.originalGeneration + 1; row.fence = fence;
    assertChat(row, chat, fence); return true;
  }
  function attachJob(token, job, completion, fenceFor) {
    const row = rowOf(token); synchronous(row);
    need(!row.job && job.controller === row.controller && typeof completion?.then === 'function' && typeof fenceFor === 'function');
    row.job = job; row.stopId = job.stopId; row.fenceFor = fenceFor; row.status = 'running';
    row.jobCompletion=Promise.resolve(completion).then(()=>{row.jobDone=true;finish(row);},error=>{row.error??=error;row.jobDone=true;finish(row);});
    return snapshot(row);
  }
  async function acceptedWithoutJob(token, error) {
    const row = rowOf(token); need(!row.job); row.error??=error;row.admissionDone=true;finish(row); if (error) throw error;
  }
  function lookup(query, document, identity) {
    need(text(query?.requestId) && text(query?.stopId));
    const row = [...rows.values()].find(row => row.requestId === query.requestId);
    need(row && row.stopId === query.stopId && equal(row.document, documentOf(document)) && equal(row.identity, identity)
      && row.turn === query.turn, 'DSHT_DIRECTOR_ACTION_NOT_FOUND');
    return row;
  }
  async function stop(query, document, identity) {
    const row = lookup(query, document, identity); current();
    need(!row.released && row.job && row.job.historyAction === row.token, 'DSHT_DIRECTOR_ACTION_RETIRED');
    if(!row.cancelRequested){row.cancelRequested=true;row.controller.abort(fail('DSHT_DIRECTOR_CANCELLED', '本次历史舞台指导已停止'));row.job.stopped=true;}
    await row.completion; return snapshot(row);
  }
  function read(query, document, identity) { const row = lookup(query, document, identity); return snapshot(row); }
  async function close(document, identity) {
    closingDocuments.add(JSON.stringify(documentOf(document)));
    const pending=cancelRequests(request=>equal(request.document,documentOf(document))&&equal(request.identity,identity));
    const owned = [...rows.values()].filter(row => equal(row.document, documentOf(document)) && equal(row.identity, identity));
    for (const row of owned) row.closed = true;
    for (const row of owned) if (!row.released) { row.job && (row.job.stopped = true); row.controller.abort(fail('DSHT_DIRECTOR_CANCELLED')); }
    const results = await Promise.allSettled([...pending,...owned.filter(row => row.completion).map(row => row.completion)]);
    const failures = results.filter(result => result.status === 'rejected').map(result => result.reason);
    if (!failures.length && owned.some(row => !row.released)) failures.push(fail('DSHT_DIRECTOR_DRAIN_PENDING'));
    if (failures.length) throw failures.length === 1 ? failures[0] : new AggregateError(failures, '历史导演清退未完成');
    return { drained: true };
  }
  async function runStage(meta, input, proof, work) {
    const row = rowOf(meta.job.historyAction); synchronous(row);
    need(meta.kind === 'static' && meta.job === row.job && meta.jobs.get(meta.id) === row.job && meta.isLive());
    need(input.task === 'stage-director' && input.persistent === false && input.signal === row.controller.signal && input.turn === row.turn && input.sessionId === row.sessionId);
    need(proof?.kind === 'static' && proof.signal === input.signal && proof.prepared?.binding && typeof proof.assertAssetPackTaskCurrent === 'function');
    const check = async () => {
      synchronous(row); need(meta.jobs.get(meta.id) === row.job && !row.job.stopped && meta.isLive());
      proof.assertAssetPackTaskCurrent(proof.binding, proof.getCurrentBinding());
      const chat = await deps.readChat(row.chatId); synchronous(row); assertChat(row, chat, row.fenceFor(chat, row.turn));
      if(!row.lease.binding)need(equal(await admission.currentBinding(), row.binding));synchronous(row);
      return true;
    };
    await check();
    return context.run({ row, meta, proof, input, check },work);
  }
  async function currentScope(request) {
    const active = context.getStore(); if (!active) return null;
    const { row, input, check } = active; await check();
    need(request.signal instanceof AbortSignal && request.sessionId !== row.sessionId);
    const runner = deps.backgroundAgentRunner, session = deps.getSession(request.sessionId), agent = deps.getAgent(request.sessionId);
    const nativeContext = runner.activeRequestContext(request.sessionId), start = session?.snapshotEvents().findLast(event => event.type === 'turn/start');
    need(nativeContext?.task === 'stage-director' && nativeContext.parentSessionId === row.sessionId && nativeContext.turn === row.turn
      && runner.requestSession(request.sessionId) === session
      && session?.header?.parentSession === row.sessionId && agent?.session === session && start && agent.phase?.kind === 'running');
    const immediate = () => { synchronous(row); request.signal.throwIfAborted();
      need(runner.activeRequestContext(request.sessionId) === nativeContext && runner.requestSession(request.sessionId) === session
        && deps.getSession(request.sessionId) === session && deps.getAgent(request.sessionId) === agent
        && session.snapshotEvents().findLast(event => event.type === 'turn/start')?.seq === start.seq
        && !session.snapshotEvents().some(event => event.seq > start.seq && event.type === 'turn/end')); return true; };
    const scopeProof=Object.freeze({});
    const scope = Object.freeze({ [scopeKey]:scopeProof, kind: 'stage-director', format: HISTORICAL_DIRECTOR_ACTION, parentAction: null,
      parentSessionId: row.sessionId, sessionId: request.sessionId, requestId: row.requestId, turn: row.turn,
      historyAction: row.token, nativeTaskProvenance: true, assertSynchronous: immediate,
      async assertCurrent() { immediate(); await check(); immediate(); return true; }, release() {} });
    scopeOwners.set(scope, api);scopeProofs.set(scopeProof,{scope,owner:api}); return scope;
  }
  async function beforeFetch(scope, options) {
    const row = rowOf(scope.historyAction); need(ownerOf(scope) === api && options?.purpose === undefined && options.sessionId === scope.sessionId);
    await scope.assertCurrent();if(row.claims.has(options))return true; need(row.responses < 32, 'DSHT_DIRECTOR_RESPONSE_BUDGET');
    let queue = row.pending.get(options); if (!queue) row.pending.set(options, queue = []); queue.push(scope); return true;
  }
  function onInvocation(dto) {
    const { scope, options } = dto; const row = rowOf(scope.historyAction); scope.assertSynchronous();
    if(row.claims.has(options))return true;
    const queue = row.pending.get(options); need(ownerOf(scope) === api && queue?.[0] === scope
      && dto.kind === scope.kind && dto.sessionId === scope.sessionId && dto.requestId === scope.requestId, 'DSHT_DIRECTOR_INVOCATION_CONTEXT');
    queue.shift(); need(row.responses < 32, 'DSHT_DIRECTOR_RESPONSE_BUDGET'); row.responses++;row.claims.add(options); return true;
  }
  async function* streamChild(state,request,next){
    const active=context.getStore();need(active&&state?.input?.historicalDirectorAction===active.row.token&&state.input.signal instanceof AbortSignal&&state.session===deps.getSession(request.sessionId));
    const scope=await currentScope(request);let iterator;try{await scope.assertCurrent();await beforeFetch(scope,request);onInvocation({scope,options:request,kind:scope.kind,sessionId:scope.sessionId,requestId:scope.requestId});iterator=await next();for(;;){await scope.assertCurrent();const item=await iterator.next();await scope.assertCurrent();if(item.done)return item.value;yield item.value;}}finally{await iterator?.return?.();}
  }
  async function closeTicket(ticket,identity){closingTickets.add(ticket);const pending=cancelRequests(request=>request.document.ticket===ticket&&equal(request.identity,identity));const selected=[...rows.values()].filter(row=>row.document.ticket===ticket&&equal(row.identity,identity));const results=await Promise.allSettled([...pending,...selected.map(row=>close(row.document,identity))]);const errors=results.filter(result=>result.status==='rejected').map(result=>result.reason);if(errors.length)throw errors.length===1?errors[0]:new AggregateError(errors,'历史导演清退未完成');return{drained:true};}

  const api = Object.freeze({ runRequest, closeTicket,hasContext:()=>!!context.getStore(),streamChild,admit, bindReset, attachJob, runAdmission, acceptedWithoutJob, stop, read, close, runStage, currentScope, beforeFetch, onInvocation,
    signal(token) { return rowOf(token).controller.signal; }, controller(token) { return rowOf(token).controller; },
    receipt(token) { return snapshot(rowOf(token)); },
    assertBeforeReset(token, chat, fence) { return assertChat(rowOf(token), chat, fence, { beforeReset: true }); },
    assertCurrent(token, chat, fence) { return assertChat(rowOf(token), chat, fence); },
    isAction(token) { return tokens.has(token); },
    async dispose() { retired = true;const pending=cancelRequests(()=>true); for (const row of rows.values()) if (!row.released) { row.job && (row.job.stopped = true); row.controller.abort(fail('DSHT_DIRECTOR_RUNTIME_STALE')); }
      const results = await Promise.allSettled([...pending,...[...rows.values()].flatMap(row => row.completion ? [row.completion] : [])]);
      const errors = results.filter(result => result.status === 'rejected').map(result => result.reason); if (errors.length) throw errors.length === 1 ? errors[0] : new AggregateError(errors); },
  });
  return api;
}

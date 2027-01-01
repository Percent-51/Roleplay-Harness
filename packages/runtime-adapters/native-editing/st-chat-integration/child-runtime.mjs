import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { getStEditingAuthority } from '../st-authority/authority.mjs';
import { configureStChatResourceOwner } from '../st-authority/chat-resource-owner.mjs';
import { configureStChatProofPort } from '../st-authority/chat-proof-port.mjs';
import { createStTransportClaimRegistry } from '../st-authority/transport-claim.mjs';
import { createStTrustedTerminalRegistry } from '../st-authority/trusted-terminal.mjs';
import { installStChatIpcReceiver } from './private-ipc.mjs';

const fail = (code, message) => Object.assign(new Error(message), { code });
const scopeKey = value => JSON.stringify(['instanceId', 'workspaceId', 'runtimeId', 'workId', 'sessionId', 'branchId'].map(key => value?.[key]));
const socketKey = socket => JSON.stringify([socket.clientAddress, socket.clientPort, socket.serverAddress, socket.serverPort]);
const incomingTuple = request => ({ clientAddress: request.socket.remoteAddress, clientPort: request.socket.remotePort, serverAddress: request.socket.localAddress, serverPort: request.socket.localPort });
const name = value => typeof value === 'string' && value.length > 0 && path.basename(value) === value && !/[\\/\x00-\x1f<>:"|?*]/.test(value) && !['.', '..'].includes(value);
const bytes = value => Buffer.isBuffer(value) ? Buffer.from(value) : value?.type === 'Buffer' && Array.isArray(value.data) ? Buffer.from(value.data) : value instanceof Uint8Array ? Buffer.from(value) : (() => { throw fail('ST_CHAT_RAW_BODY', '完整原请求字节缺失'); })();
let installed = null;

/** Fixed child module, initialized after original DATA_ROOT/authority setup. */
export function initializeStTrustedChatChild({ binding, processChannel = process, authority = getStEditingAuthority(), writeAtomic,
  formatter = null, coordinateWorkspace = async (_scope, operation) => operation(), configureOwner = configureStChatResourceOwner,
  configureProof = configureStChatProofPort } = {}) {
  if (!binding || authority?.instanceId !== binding.instanceId || authority?.generation !== binding.generation || typeof writeAtomic !== 'function') throw new TypeError('same child authority/binding/atomic writer required');
  const preflights = new Map(), registrations = new Map(), authenticated = new WeakSet(), contexts = new WeakMap(), rawBodies = new WeakMap();
  const sources = new Map(), currentDocuments = new Map(), observations = new WeakMap();
  let state = 'open', terminal = null;
  const pending = new Set(), failures = [];
  const admission = () => { if (state !== 'open') throw fail('ST_CHAT_CHILD_RETIRED', '原child chat准入已关闭'); };
  const account = request => request?.user?.profile?.handle === binding.userHandle && request.user.profile.enabled === true && path.isAbsolute(request.user.directories?.root ?? '');
  const authorized = (request, scope) => account(request) && scope?.instanceId === binding.instanceId && scope.runtimeId === 'sillytavern' && binding.cardWorkIds.includes(scope.workId);
  const checkInput = input => {
    if (!input || input.generation !== binding.generation || input.userHandle !== binding.userHandle || !binding.cardWorkIds.includes(input.scope?.workId)
      || input.scope?.instanceId !== binding.instanceId || input.scope.runtimeId !== 'sillytavern'
      || ['workspaceId', 'sessionId', 'branchId'].some(key => typeof input.scope[key] !== 'string' || !input.scope[key])
      || ['documentId', 'requestId', 'runId'].some(key => typeof input[key] !== 'string' || !input[key])
      || input.identity?.kind !== 'single' || !name(input.identity.character) || !name(input.identity.fileName)
      || input.identity.character !== String(input.scope.workId).replace('.png', '')
      || !input.identity.fileName.endsWith('.jsonl') || input.identity.branchId !== input.scope.branchId) throw fail('ST_CHAT_PRIVATE_IDENTITY', '需要本代私有批准账号、scope与原聊天定位');
  };
  const track = operation => { pending.add(operation); operation.then(() => pending.delete(operation), error => { pending.delete(operation); failures.push(error); }); return operation; };
  const hasFormatter = ['formatCompleted', 'readCurrent', 'captureGeneration'].every(key => typeof formatter?.[key] === 'function');
  const owner = configureOwner({ authority, instanceId: binding.instanceId, generation: binding.generation, coverage: 'st-chat-writers@1',
    assertAuthorized: authorized, resolveChatIdentity(_request, scope) { return sources.get(scopeKey(scope))?.identity; }, writeAtomic,
    readTrustedNativeTerminal: hasFormatter ? (request, receipt) => terminal.readTrustedNativeTerminal(request, receipt) : null });
  const proofPort = configureProof({ owner, coordinateWorkspace, assertTrustedParent(request, input) { return authenticated.has(request) && authorized(request, input.scope); } });
  const assertCurrent = (request, record) => account(request) && authorized(request, record.scope) && currentDocuments.get(scopeKey(record.scope)) === record.documentId;
  const claims = createStTransportClaimRegistry({ generation: binding.generation, proofPort,
    assertTrustedRegistration(record) { return registrations.get(socketKey(record.socketTuple))?.leaseId === record.leaseId; },
    readAuthenticatedContext: request => contexts.get(request), readRawBody: request => rawBodies.get(request), assertCurrent });
  if (hasFormatter) terminal = createStTrustedTerminalRegistry({
    readGenerationContext: request => contexts.get(request)?.terminalContext,
    assertCurrent(request, context) { const record = contexts.get(request); return assertCurrent(request, record) && formatter.readCurrent({ request, context }) === context.formatRevision; },
    formatCompleted: input => formatter.formatCompleted(input),
    async readSavedRecords(request, context) { return (await owner.readWithProof(request, context.scope)).records; },
  });
  const receiver = installStChatIpcReceiver({ processChannel, generation: binding.generation, dispatch(action, input) {
    if (action === 'beginRetire') { api.beginRetire(); return { retiring: true }; }
    if (action === 'flush') return api.flush().then(() => ({ flushed: true }));
    if (action === 'retire') return api.retire().then(() => ({ retired: true }));
    admission();
    if (action === 'registerPreflight') {
      checkInput(input); const key = socketKey(input.socketTuple);
      if (preflights.has(key)) throw fail('ST_CHAT_SOCKET_REUSE', 'preflight专用socket不可重复');
      let resolve, reject; const ready = new Promise((yes, no) => { resolve = yes; reject = no; }); void ready.catch(() => {});
      const record = { ...input, ready, resolve, reject, claimed: false }; preflights.set(key, record);
      currentDocuments.set(scopeKey(input.scope), input.documentId); sources.set(scopeKey(input.scope), record);
      return { registered: true };
    }
    if (action === 'takeLease') { const record = preflights.get(socketKey(input.socketTuple)); if (!record) throw fail('ST_CHAT_PREFLIGHT_MISSING', '原认证preflight缺失'); return record.ready; }
    if (action === 'abandonPreflight') { const record = preflights.get(socketKey(input.socketTuple)); if (record) { record.reject(fail('ST_CHAT_PREFLIGHT_ABORTED', '原认证preflight未成功')); preflights.delete(socketKey(input.socketTuple)); } return { abandoned: !!record }; }
    if (action === 'registerGenerate') {
      checkInput(input); const source = preflights.get(socketKey(input.preflightSocketTuple));
      if (!source?.lease || source.lease.leaseId !== input.leaseId || source.lease.revision !== input.revision || !isDeepStrictEqual(source.scope, input.scope)
        || ['documentId', 'requestId', 'runId'].some(key => source[key] !== input[key])) throw fail('ST_CHAT_LEASE_IDENTITY', '真实认证lease与本笔generate不同');
      const record = { ...input, expectedBody: bytes(input.expectedBody), baselineRecords: source.baselineRecords };
      registrations.set(socketKey(input.socketTuple), record); preflights.delete(socketKey(input.preflightSocketTuple));
      return claims.registerTransportClaim(record);
    }
    throw fail('ST_CHAT_IPC_ACTION', '未知私有chat操作');
  } });
  const authenticatedMiddleware = async (request, _response, next) => {
    const key = socketKey(incomingTuple(request));
    const preflight = preflights.get(key), registration = registrations.get(key);
    if (!preflight && !registration) { next(); return; } // Original ordinary play.
    try {
      admission(); if (!account(request)) throw fail('ST_CHAT_AUTHENTICATION', '原账号认证与私有登记不同'); authenticated.add(request);
      if (preflight) {
        if (preflight.claimed || request.method !== 'POST' || request.path !== '/api/ping') throw fail('ST_CHAT_PREFLIGHT_PATH', '认证preflight只能使用原ping');
        preflight.claimed = true;
        const baseline = await owner.readWithProof(request, preflight.scope);
        const lease = await proofPort.acquire(request, { generation: binding.generation, scope: preflight.scope, expectedRevision: baseline.revision });
        preflight.baselineRecords = baseline.records; preflight.lease = lease; preflight.resolve(lease); next(); return;
      }
      if (request.method !== 'POST' || request.path !== '/api/backends/chat-completions/generate') throw fail('ST_CHAT_GENERATE_PATH', '专用登记仅原生成路径');
      let terminalContext = terminal ? formatter.captureGeneration({ request, registration, baselineRecords: registration.baselineRecords }) : null;
      if (terminalContext?.then) throw fail('ST_CHAT_FORMATTER_ASYNC', '真实formatter身份捕获必须同步');
      if (terminalContext && (!['openai', 'deepseek'].includes(terminalContext.provider) || !['normal', 'continue', 'swipe'].includes(terminalContext.mode)
        || terminalContext.group === true || terminalContext.quiet === true || terminalContext.tools === true || terminalContext.dynamicEvents === true)) terminalContext = null;
      contexts.set(request, { ...registration, terminalContext });
      const source = sources.get(scopeKey(registration.scope)); if (source) source.generationRequest = request;
      await claims.claimAuthenticatedGenerate(request); registrations.delete(key); next();
    } catch (error) {
      preflight?.reject(error);
      // A rejected authenticated claim never reaches the provider. Release its
      // existing short fence instead of blocking the next legitimate action.
      if (registration && authenticated.has(request)) {
        try { proofPort.release(request, { generation: binding.generation, scope: registration.scope, leaseId: registration.leaseId }); }
        catch { /* Original claim/auth error remains the caller's error. */ }
      }
      next(error);
    }
  };
  const api = Object.freeze({ owner, proofPort, receiver, claims,
    captureRawBody(request, _response, buffer) { if (request.url?.split('?')[0] === '/api/backends/chat-completions/generate') rawBodies.set(request, Buffer.from(buffer)); },
    authenticatedMiddleware(request, response, next) { return track(authenticatedMiddleware(request, response, next)); },
    observeFetch(request, fetchImpl, ...args) {
      const result = fetchImpl(...args); if (!terminal || !contexts.get(request)?.terminalContext) return result;
      // Return the exact provider Response; only the clone is observed.
      return Promise.resolve(result).then(response => {
        let operation;
        try { operation = terminal.observeProviderResponse(request, response.clone(), { signal: args[1]?.signal }); }
        catch (error) { operation = Promise.reject(error); }
        observations.set(request, track(operation)); return response;
      });
    },
    async committedSaved(file) {
      if (!terminal) return;
      const savingRequest = owner.currentOperation()?.request; if (!savingRequest) throw fail('ST_CHAT_SAVED_CONTEXT', '原atomic保存需要同账号context');
      for (const record of sources.values()) {
        const target = path.join(savingRequest.user.directories.chats, record.identity.character, record.identity.fileName);
        if (path.resolve(target) !== path.resolve(file) || !record.generationRequest) continue;
        const request = record.generationRequest;
        if (observations.has(request)) { const receipt = await terminal.verifySaved(request); await owner.admitCompleted(request, record.scope, receipt); observations.delete(request); }
      }
    },
    beginRetire() {
      state = 'retiring'; receiver.beginRetire(); claims.beginRetire(); terminal?.beginRetire();
      for (const record of preflights.values()) if (!record.lease) record.reject(fail('ST_CHAT_PREFLIGHT_RETIRED', '未完成的认证preflight已关新'));
    },
    async flush() { const results = await Promise.allSettled([receiver.flush(), claims.flush(), terminal?.flush(), ...pending]); const first = results.find(item => item.status === 'rejected'); if (first) throw first.reason; },
    async retire() { this.beginRetire(); await this.flush(); await receiver.retire(); await claims.retire(); await terminal?.retire(); proofPort.beginRetire(); owner.beginRetire(); state = 'closed'; },
    capabilities: Object.freeze({ authenticatedSocketClaim: true, actualIpcConnected: true, actualFormatter: !!terminal, completion: !!terminal }),
  });
  installed = api; return api;
}

export function stChatCaptureRawBody(...args) { installed?.captureRawBody(...args); }
export function stChatAuthenticatedMiddleware(request, response, next) { return installed ? installed.authenticatedMiddleware(request, response, next) : next(); }
export function stChatObservedFetch(request, fetchImpl, ...args) { return installed ? installed.observeFetch(request, fetchImpl, ...args) : fetchImpl(...args); }
export function stChatCommittedSaved(file) { return installed ? installed.committedSaved(file) : undefined; }

import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

const fail = (code, message) => Object.assign(new Error(message), { code });
const nonempty = value => typeof value === 'string' && value.length > 0;
const scopeKeys = ['instanceId', 'workspaceId', 'runtimeId', 'workId', 'sessionId', 'branchId'];
const identityKeys = ['generation', 'documentId', 'requestId', 'runId', 'revision', 'leaseId'];
const copyScope = scope => {
  if (!scope || scope.runtimeId !== 'sillytavern' || scopeKeys.some(key => !nonempty(scope[key])))
    throw fail('ST_TRANSPORT_SCOPE', '需要可信原六维ST scope');
  return Object.freeze(Object.fromEntries(scopeKeys.map(key => [key, scope[key]])));
};
const tuple = value => {
  if (!value || !nonempty(value.clientAddress) || !nonempty(value.serverAddress)
    || ![value.clientPort, value.serverPort].every(port => Number.isInteger(port) && port > 0 && port <= 65535))
    throw fail('ST_TRANSPORT_SOCKET', '需要实际专用upstream socket四元组');
  return Object.freeze({ clientAddress: value.clientAddress, clientPort: value.clientPort,
    serverAddress: value.serverAddress, serverPort: value.serverPort });
};
const socketKey = value => JSON.stringify(Object.values(value));
const bytes = value => {
  if (!Buffer.isBuffer(value) && !(value instanceof Uint8Array)) throw fail('ST_TRANSPORT_BODY', '需要原请求完整字节');
  return Buffer.from(value);
};
const synchronous = (fn, ...args) => {
  const value = fn(...args);
  if (value?.then) { void Promise.resolve(value).catch(() => {}); throw fail('ST_TRANSPORT_BINDING', '认证context/最终门必须同步'); }
  return value;
};

/** Private Node bootstrap only. Does not create sockets, IPC, HTTP routes or provider requests. */
export function createStTransportClaimRegistry({ generation, proofPort, assertTrustedRegistration,
  readAuthenticatedContext, readRawBody, assertCurrent } = {}) {
  if (!nonempty(generation) || typeof proofPort?.bindGenerateRequest !== 'function'
    || [assertTrustedRegistration, readAuthenticatedContext, readRawBody, assertCurrent].some(fn => typeof fn !== 'function'))
    throw new TypeError('完整同child transport owner与可信认证/raw-body接口必需');
  let state = 'open';
  const registrations = new Map(), usedSockets = new Set(), attempted = new WeakSet(), bindings = new WeakMap();
  const pending = new Set(), failures = [];
  const admit = () => { if (state !== 'open') throw fail('ST_TRANSPORT_RETIRED', '原transport准入已关闭'); };
  const track = callback => {
    const operation = Promise.resolve().then(callback);
    pending.add(operation);
    operation.then(() => pending.delete(operation), error => { pending.delete(operation); failures.push(error); });
    return operation;
  };
  const flush = async () => {
    const results = await Promise.allSettled([...pending]);
    const failed = results.find(result => result.status === 'rejected');
    if (failed) throw failed.reason;
  };
  return Object.freeze({
    contract: 'st-private-transport-claim@1',
    registerTransportClaim(input) {
      admit();
      if (!input || identityKeys.some(key => !nonempty(input[key])) || input.generation !== generation)
        throw fail('ST_TRANSPORT_GENERATION', '登记必须属于本child准确代际与原请求');
      const scope = copyScope(input.scope), socketTuple = tuple(input.socketTuple), key = socketKey(socketTuple);
      if (usedSockets.has(key)) throw fail('ST_TRANSPORT_REUSE', '专用socket不能复用或重复登记');
      const record = Object.freeze({ ...Object.fromEntries(identityKeys.map(name => [name, input[name]])),
        scope, socketTuple, expectedBody: bytes(input.expectedBody), claimId: randomUUID() });
      // Reserve synchronously, before trusted IPC validation can suspend.
      usedSockets.add(key);
      return track(async () => {
        if (await assertTrustedRegistration(record) !== true) throw fail('ST_TRANSPORT_PERMISSION', '可信parent登记未批准');
        admit();
        registrations.set(key, record);
        return Object.freeze({ claimId: record.claimId, generation });
      });
    },
    claimAuthenticatedGenerate(request) {
      admit();
      if (!request || typeof request !== 'object' || !request.socket) throw fail('ST_TRANSPORT_REQUEST', '需要实际原生成IncomingMessage');
      if (attempted.has(request)) throw fail('ST_TRANSPORT_REUSE', '同生成Request不得二次claim');
      const socketTuple = tuple({ clientAddress: request.socket.remoteAddress, clientPort: request.socket.remotePort,
        serverAddress: request.socket.localAddress, serverPort: request.socket.localPort });
      const key = socketKey(socketTuple), record = registrations.get(key);
      if (!record) throw fail('ST_TRANSPORT_UNREGISTERED', '实际socket未取得私有登记ACK');
      attempted.add(request); registrations.delete(key);
      return track(async () => {
        const context = synchronous(readAuthenticatedContext, request);
        if (!context || identityKeys.some(name => context[name] !== record[name])
          || !isDeepStrictEqual(copyScope(context.scope), record.scope))
          throw fail('ST_TRANSPORT_IDENTITY', '实际认证生成context与登记不同');
        const body = bytes(await readRawBody(request));
        admit();
        if (!body.equals(record.expectedBody)) throw fail('ST_TRANSPORT_BODY', '实际完整generate字节与登记不同');
        const current = synchronous(readAuthenticatedContext, request);
        if (!current || identityKeys.some(name => current[name] !== record[name])
          || !isDeepStrictEqual(copyScope(current.scope), record.scope)
          || synchronous(assertCurrent, request, record) !== true)
          throw fail('ST_TRANSPORT_IDENTITY', '原认证/文档/权限已变化');
        proofPort.bindGenerateRequest(request, { scope: record.scope, generation, leaseId: record.leaseId });
        const binding = Object.freeze({ generation, documentId: record.documentId, scope: record.scope,
          requestId: record.requestId, runId: record.runId, revision: record.revision, claimId: record.claimId });
        bindings.set(request, binding);
        return binding;
      });
    },
    readClaim(request) { return bindings.get(request) ?? null; },
    beginRetire() { if (state === 'open') state = 'retiring'; },
    flush,
    async retire() { if (state === 'closed') return; state = 'retiring'; await flush(); registrations.clear(); state = 'closed'; },
    inspect: () => Object.freeze({ state, pending: pending.size, registered: registrations.size, failures: failures.length }),
    capabilities: Object.freeze({ privateTransportClaim: true, actualGenerateCaller: false, actualIpcConnected: false }),
  });
}

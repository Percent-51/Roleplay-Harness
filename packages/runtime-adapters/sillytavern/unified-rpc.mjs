// Private RPC candidate. No sockets, native startup, automatic polling or model IO.
// The original adapter remains the authority for token/document/origin and storage.
export const ST_PLAY_RPC_PREFIX = '/__managed/unified-play/';
const REQUIRED_METHODS = Object.freeze(['playOpen', 'playRead', 'playSubmit', 'playCancel', 'playAction', 'playClose']);
const METHODS = Object.freeze([...REQUIRED_METHODS, 'playFork']);
const copy = value => JSON.parse(JSON.stringify(value));
const fail = (code, message, retryable = false) => Object.assign(new Error(message), { code, retryable });
const errorDTO = error => ({ code: error?.code || 'ST_NATIVE_ERROR',
  message: error?.message || String(error), retryable: !!error?.retryable });
function same(a, b) { return a && b && a.workId === b.workId && a.sessionId === b.sessionId; }
function validIdentity(value) {
  return value && ['workId', 'sessionId'].every(key => typeof value[key] === 'string' && value[key].length);
}
function match(identity, value) {
  if (!same(identity, value)) throw fail('ST_PLAY_RPC_IDENTITY', 'Unified RPC does not match its original ST work/session');
}
function validateResult(identity, method, value) {
  if (method === 'playClose') {
    if (value?.status !== 'closed') throw fail('ST_PLAY_RPC_CLOSE_UNCONFIRMED', 'ST execution document did not confirm close');
  } else if (method === 'playFork') {
    if (value?.runtimeId !== 'sillytavern' || value.workId !== identity.workId || value.sourceSessionId !== identity.sessionId ||
        typeof value.sessionId !== 'string' || !value.sessionId || value.sessionId === identity.sessionId || value.branchId !== value.sessionId ||
        value.requiresRestart !== true || value.checkpointIncluded !== true)
      throw fail('ST_PLAY_RPC_SHAPE', 'Original branch receipt has an invalid source/new chat identity');
  } else {
    match(identity, value);
    if (value.runtimeId !== 'sillytavern' || typeof value.revision !== 'string' ||
        !Array.isArray(value.messages) || !['idle', 'running', 'cancelling', 'cancelled', 'error'].includes(value.generation?.state)) {
      throw fail('ST_PLAY_RPC_SHAPE', 'ST execution document returned an invalid unified snapshot');
    }
  }
}

export function createStUnifiedRpcHost({ uuid = () => globalThis.crypto.randomUUID(), timeoutMs = 15000,
  setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  let identity = null, documentId = null, retired = false;
  const requests = new Map(), queue = [];
  function rejectPending(error) {
    for (const record of requests.values()) {
      if (!record.settled) { record.settled = true; clearTimer(record.timer); record.reject(error); }
    }
  }
  function authenticated(auth) {
    if (retired || !identity) throw fail('ST_PLAY_RPC_UNBOUND', 'No ST unified RPC session is bound');
    match(identity, auth);
    if (typeof auth.documentId !== 'string' || !auth.documentId) throw fail('ST_PLAY_RPC_DOCUMENT', 'Original managed document identity is required');
    if (documentId && documentId !== auth.documentId) {
      retired = true;
      rejectPending(fail('ST_PLAY_RPC_DOCUMENT_REPLACED', 'ST document changed; inspect native action outcomes before explicitly resuming'));
      throw fail('ST_PLAY_RPC_DOCUMENT_REPLACED', 'A new ST document cannot consume the previous RPC queue');
    }
    documentId ??= auth.documentId;
  }
  return {
    bind(value) {
      if (!validIdentity(value)) throw fail('ST_PLAY_RPC_IDENTITY', 'Exact native work/session is required before RPC binding');
      if (identity) throw fail('ST_PLAY_RPC_BUSY', 'Existing ST RPC binding must be explicitly retired before another');
      identity = { workId: value.workId, sessionId: value.sessionId };
    },
    retire() {
      retired = true;
      rejectPending(fail('ST_PLAY_RPC_RETIRED', 'ST execution channel was explicitly retired; no actions will be replayed'));
    },
    call(method, input) {
      if (!METHODS.includes(method)) return Promise.reject(fail('ST_PLAY_RPC_METHOD', 'Unknown ST unified execution method'));
      if (retired || !identity) return Promise.reject(fail('ST_PLAY_RPC_UNBOUND', 'ST execution RPC is not bound'));
      try { match(identity, input); } catch (error) { return Promise.reject(error); }
      const id = uuid();
      if (requests.has(id)) return Promise.reject(fail('ST_PLAY_RPC_ID_COLLISION', 'Transport IDs must be unique'));
      const command = copy({ id, method, input });
      return new Promise((resolve, reject) => {
        const record = { command, resolve, reject, delivered: false, settled: false, documentId: null, timer: null };
        requests.set(id, record); queue.push(id);
        record.timer = setTimer(() => {
          if (record.settled) return;
          record.settled = true;
          reject(fail(record.delivered ? 'ST_PLAY_RPC_OUTCOME_UNKNOWN' : 'ST_PLAY_RPC_NOT_DELIVERED', record.delivered
            ? 'ST action was handed to its document but no terminal receipt arrived; do not resend automatically'
            : 'ST execution document did not receive the action; no automatic retry was issued', !record.delivered));
        }, timeoutMs);
      });
    },
    poll(auth) {
      authenticated(auth);
      while (queue.length) {
        const record = requests.get(queue.shift());
        if (record.settled || record.delivered) continue;
        record.delivered = true; record.documentId = documentId;
        return copy(record.command); // Never requeue after an unacknowledged poll.
      }
      return null;
    },
    ack(auth, receipt) {
      authenticated(auth);
      const record = requests.get(receipt?.id);
      if (!record || !record.delivered || record.documentId !== auth.documentId) {
        throw fail('ST_PLAY_RPC_RECEIPT', 'ST RPC receipt has no matching delivered action in this document');
      }
      // A late receipt can explain history, but cannot resolve an expired caller
      // or overwrite another operation. No action is ever replayed from it.
      if (record.settled) return { accepted: false, reason: 'expired-or-settled' };
      if (receipt.ok !== true && receipt.ok !== false) throw fail('ST_PLAY_RPC_RECEIPT', 'ST RPC receipt requires an explicit success state');
      if (receipt.ok) validateResult(identity, record.command.method, receipt.value);
      else if (typeof receipt.error?.code !== 'string' || typeof receipt.error?.message !== 'string') {
        throw fail('ST_PLAY_RPC_RECEIPT', 'ST RPC original error is missing');
      }
      record.settled = true; clearTimer(record.timer);
      if (receipt.ok) record.resolve(copy(receipt.value));
      else record.reject(fail(receipt.error.code, receipt.error.message, !!receipt.error.retryable));
      return { accepted: true };
    },
  };
}

/** Browser realm driver; pollOnce is explicit and does not create a background job. */
export function createStUnifiedRpcBrowser({ play, transport }) {
  for (const method of REQUIRED_METHODS) if (typeof play?.[method] !== 'function') throw fail('ST_PLAY_RPC_BINDING', `ST play method missing: ${method}`);
  for (const name of ['poll', 'ack']) if (typeof transport?.[name] !== 'function') throw fail('ST_PLAY_RPC_BINDING', `ST authenticated transport missing: ${name}`);
  const receipts = new Map();
  let polling = false;
  return {
    async pollOnce() {
      if (polling) throw fail('ST_PLAY_RPC_POLL_BUSY', 'One ST document poll is already in progress');
      polling = true;
      try {
        const command = await transport.poll();
        if (!command) return { status: 'waiting' };
        if (typeof command.id !== 'string' || !command.id || !METHODS.includes(command.method)) {
          throw fail('ST_PLAY_RPC_METHOD', 'ST document received an invalid private command');
        }
        const signature = JSON.stringify({ method: command.method, input: command.input });
        let record = receipts.get(command.id);
        if (record && record.signature !== signature) throw fail('ST_PLAY_RPC_CONFLICT', 'Transport ID was reused for another ST command');
        if (!record) {
          record = { signature, receipt: null }; receipts.set(command.id, record);
          try { record.receipt = { id: command.id, ok: true, value: copy(await play[command.method](command.input)) }; }
          catch (error) { record.receipt = { id: command.id, ok: false, error: errorDTO(error) }; }
        }
        await transport.ack(copy(record.receipt));
        return { status: 'acknowledged', id: command.id };
      } finally { polling = false; }
    },
  };
}

/**
 * Authenticate candidate private routes with the ORIGINAL /__managed/command
 * handler, which checks the same token/document/origin before exposing a queue.
 * It consumes no body, so POST ACK still has its original request stream.
 */
export function createStUnifiedRpcBridgeHandler({ host, originalOnBridge, originalBeforeProxy, readBody }) {
  if (!host || typeof originalOnBridge !== 'function' || typeof originalBeforeProxy !== 'function' || typeof readBody !== 'function') {
    throw fail('ST_PLAY_RPC_BINDING', 'Original ST bridge authorization and bounded JSON body reader are required');
  }
  return async (request, response, url) => {
    const operation = url.pathname.slice(ST_PLAY_RPC_PREFIX.length);
    if (!url.pathname.startsWith(ST_PLAY_RPC_PREFIX) ||
        !((operation === 'poll' && request.method === 'GET') || (operation === 'ack' && request.method === 'POST'))) return false;
    let status = 200, output = '', headers = {};
    const probe = { setHeader(key, value) { headers[key] = value; },
      writeHead(code, values = {}) { status = code; headers = { ...headers, ...values }; return this; },
      end(value = '') { output += value; return this; } };
    const authRequest = Object.create(request);
    Object.defineProperty(authRequest, 'method', { value: 'GET' });
    // The old control queue can exist before attach. Its native API gate also
    // requires an actually attached document; a ticket alone cannot take RPC.
    if (!await originalBeforeProxy(authRequest, response, new URL('/api/chats/get', url))) return true;
    await originalOnBridge(authRequest, probe, new URL('/__managed/command', url));
    if (status !== 200) { response.writeHead(status, headers); response.end(output); return true; }
    try {
      const nativeCommand = JSON.parse(output);
      if (!validIdentity(nativeCommand) || !['open', 'close'].includes(nativeCommand.operation)) {
        throw fail('ST_PLAY_RPC_IDENTITY', 'Original ST bridge has no exact player-session command');
      }
      const auth = { workId: nativeCommand.workId, sessionId: nativeCommand.sessionId,
        documentId: request.headers['x-managed-document'] };
      const value = operation === 'poll' ? host.poll(auth) : host.ack(auth, await readBody(request));
      response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      response.end(JSON.stringify({ ok: true, value }));
    } catch (error) {
      response.writeHead(409, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      response.end(JSON.stringify({ ok: false, error: errorDTO(error) }));
    }
    return true;
  };
}

import { randomUUID } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createSillyTavernMemory, nativeScope } from '../../../memory-service/sillytavern/index-completion-admission.candidate.mjs';

const PREFIX = '/__managed/st-manager-retirement/';
const TICKET = 'x-st-manager-retirement-ticket';
const fail = (code, message) => Object.assign(new Error(message), { code });
const invalid = () => fail('ST_MEMORY_MANAGER_RECEIPT', '原管理退档回执不匹配或已消费');
const unknown = () => fail('ST_MEMORY_MANAGER_OUTCOME_UNKNOWN', '尚不能确认原会话文件操作结果，已保留退档见证');

export function createStStockManagerRetirement({ service, audience, readSaved, serialize, persistence }) {
  const guards = new AsyncLocalStorage();
  const core = createSillyTavernMemory({ enabled: true, service, audience, async readSaved(scope) {
    try { return await readSaved(scope); }
    finally { guards.getStore()(); }
  } });
  let pending = null;
  function match(ticket, lease) {
    if (!pending || pending.ticket !== ticket || pending.lease.documentId !== lease.documentId) throw invalid();
    return pending;
  }
  return {
    release() { pending = null; },
    reserveNative(ticket, lease, operation) {
      const record = match(ticket, lease);
      if (record.operation !== operation || record.forwarded) throw invalid();
      record.forwarded = true;
      return (body, status, reply) => {
        const source = operation === 'rename' ? body?.original_file : body?.chatfile;
        if (body?.is_group || body?.avatar_url !== record.scope.workId || typeof source !== 'string' ||
            source.replace(/\.jsonl$/u, '') !== record.scope.sessionId) return;
        if (status === 400) record.outcome = 'rejected-before-write';
        if (status === 200 && reply?.ok === true) {
          if (record.required) {
            // This is the already-admitted proxy's outcome, not a new action
            // from a live document. The root still checks its locks and exact ticket.
            record.confirmation = serialize(() => persistence.confirm(record.scope, ticket, () => {}));
            void record.confirmation.catch(() => {}); // Browser complete may never arrive.
          }
          record.outcome = 'committed';
          return record.confirmation;
        }
      };
    },
    async invoke(phase, body, lease, assertLease) {
      const guard = () => assertLease(lease, phase);
      return serialize(() => guards.run(guard, async () => {
        guard();
        if (phase === 'begin') {
          if (pending?.lease.documentId === lease.documentId) throw invalid();
          pending = null;
          if (typeof body?.workId !== 'string' || typeof body?.sessionId !== 'string' || !['rename', 'delete'].includes(body.operation)) throw invalid();
          const snapshot = await core.beforeRetire({ workId: body.workId, sessionId: body.sessionId });
          const scope = nativeScope(snapshot);
          const ticket = randomUUID();
          const required = await persistence.begin(scope, ticket, guard);
          guard();
          pending = { ticket, lease, snapshot, scope, required, operation: body.operation, forwarded: false, outcome: null };
          return { ticket };
        }
        const { snapshot, scope, required, ticket, forwarded, outcome, confirmation } = match(body?.ticket, lease);
        pending = null; // A terminal receipt never re-runs the native write or retirement.
        if (phase === 'cancel') {
          if (forwarded && outcome !== 'rejected-before-write') throw unknown();
          if (required) {
            const stillOriginal = await core.beforeRetire(scope);
            if (JSON.stringify(stillOriginal) !== JSON.stringify(snapshot)) throw unknown();
            persistence.clear(scope, ticket, false, guard);
          }
          return null;
        }
        if (phase !== 'complete') throw invalid();
        if (outcome !== 'committed') throw unknown();
        // Original core re-checks that the witnessed old native JSONL is gone.
        if (required) {
          // Already queued by the proxy before the outcome became visible.
          // Re-throw an atomic-write error without retrying or dropping the witness.
          await confirmation;
          await core.retired({ snapshot });
          persistence.clear(scope, ticket, true, guard);
        } else await core.verifyNativeRetired({ snapshot });
        guard();
        return null;
      }));
    },
  };
}

// Runs only from the controlled stock bridge, after APP_READY and before ready ACK.
function installStockManagerRetirement(managed, requestPrefix, retirementHeader) {
  const originalFetch = window.fetch;
  async function invoke(phase, value) {
    const response = await originalFetch(`${requestPrefix}${phase}`, { method: 'POST', cache: 'no-store',
      headers: { 'Content-Type': 'application/json', 'X-Managed-Token': managed.token, 'X-Managed-Document': managed.id },
      body: JSON.stringify(value) });
    const result = await response.json();
    if (!response.ok || !result.ok) throw Object.assign(new Error(result.error?.message || `ST retirement HTTP ${response.status}`), { code: result.error?.code });
    return result.value;
  }
  const notify = (label, error) => window.toastr.error(`${error.code || error.name}: ${error.message}`, label, { escapeHtml: true });
  window.fetch = function (input, options) {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url, location.href);
    const method = options?.method ?? (input instanceof Request ? input.method : 'GET');
    if (url.origin !== location.origin || method.toUpperCase() !== 'POST' ||
        !['/api/chats/rename', '/api/chats/delete'].includes(url.pathname)) return originalFetch.call(this, input, options);
    const operation = (async () => {
      const body = JSON.parse(options?.body ?? await input.clone().text());
      if (body.is_group) return originalFetch.call(this, input, options);
      const sessionId = String(body.chatfile ?? body.original_file).replace(/\.jsonl$/u, '');
      let receipt;
      try { receipt = await invoke('begin', { workId: body.avatar_url, sessionId, operation: url.pathname.endsWith('/rename') ? 'rename' : 'delete' }); }
      catch (error) { notify('原会话文件未修改：记忆退档前检失败', error); throw error; }
      let response;
      try {
        const headers = new Headers(options?.headers ?? (input instanceof Request ? input.headers : undefined));
        headers.set(retirementHeader, receipt.ticket);
        response = await originalFetch.call(this, input, { ...options, headers });
      }
      catch (error) {
        // Unknown transport outcome: don't silently replay the native mutation.
        await invoke('cancel', receipt).catch(cancelError => notify('原会话操作状态需重新读取', cancelError));
        throw error;
      }
      let didCommit = false;
      try { didCommit = response.ok && (await response.clone().json()).ok === true; }
      catch (error) { notify('原会话操作未确认', error); }
      try { await invoke(didCommit ? 'complete' : 'cancel', receipt); }
      catch (error) {
        notify(didCommit ? '原会话文件已更新，记忆同步失败' : '原会话操作未确认', error);
      }
      return response;
    })();
    managed.pending.add(operation);
    operation.finally(() => managed.pending.delete(operation)).catch(() => {});
    return operation;
  };
}

export function projectStStockManagerRetirementBridge(source) {
  const anchor = '  installNativeWorldImportSave();';
  if (source.split(anchor).length !== 2) throw fail('ST_MEMORY_MANAGER_SOURCE_DRIFT', 'ST 原管理启动锚点不匹配');
  return source.replace(anchor, `${anchor}\n  if (fragment.has('manager')) (${installStockManagerRetirement.toString()})(window.__managedDocument, ${JSON.stringify(PREFIX)}, ${JSON.stringify(TICKET)});`);
}

// Tap only a ticketed request. The original proxy still owns forwarding,
// response bytes and native write drainage; no stub can supply the native status.
function observeStockProxy(request, response, settle) {
  let requestBytes = 0, replyBytes = 0;
  const requestChunks = [], replyChunks = [];
  const save = (chunks, length, chunk, encoding) => {
    if (chunk == null || typeof chunk === 'function' || length > 16384) return length;
    const data = Buffer.from(chunk, typeof encoding === 'string' ? encoding : undefined);
    length += data.length;
    if (length <= 16384) chunks.push(data);
    return length;
  };
  request.pause(); // The original request.pipe starts consumption after its normal native gate.
  request.on('data', chunk => { requestBytes = save(requestChunks, requestBytes, chunk); });
  for (const method of ['write', 'end']) {
    const original = response[method];
    response[method] = function (chunk, encoding, ...rest) {
      replyBytes = save(replyChunks, replyBytes, chunk, encoding);
      return original.call(this, chunk, encoding, ...rest);
    };
  }
  response.once('finish', () => {
    if (requestBytes > 16384 || replyBytes > 16384) return;
    let body, reply;
    try { body = JSON.parse(Buffer.concat(requestChunks).toString('utf8')); } catch { return; }
    try { reply = JSON.parse(Buffer.concat(replyChunks).toString('utf8')); } catch { /* The original rejected response may be plain text. */ }
    settle(body, response.statusCode, reply);
  });
}

export function attachStStockManagerRetirement(service, { retirement, bridge, getLease, assertLease }) {
  const original = service.handle.bind(service);
  service.handle = async (request, response) => {
    if (request.headers.host !== `127.0.0.1:${service.port}`) return original(request, response);
    const url = new URL(request.url, service.baseUrl);
    if (request.method === 'GET' && url.pathname === '/__managed/bridge.js') {
      response.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' }).end(bridge);
      return;
    }
    if (request.method === 'POST' && ['/api/chats/rename', '/api/chats/delete'].includes(url.pathname) && request.headers[TICKET] !== undefined) {
      try {
        const lease = getLease(request);
        assertLease(lease, 'native-write');
        const ticket = request.headers[TICKET];
        delete request.headers[TICKET]; // Private witness is not forwarded into the unchanged ST API.
        observeStockProxy(request, response, retirement.reserveNative(ticket, lease, url.pathname.split('/').at(-1)));
      } catch (error) {
        response.writeHead(409, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        response.end(JSON.stringify({ error: { code: error.code, message: error.message } }));
        return;
      }
      return original(request, response);
    }
    if (!url.pathname.startsWith(PREFIX)) return original(request, response);
    const send = (status, value) => response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify(value));
    const phase = url.pathname.slice(PREFIX.length);
    if (request.method !== 'POST' || !['begin', 'complete', 'cancel'].includes(phase)) return send(404, { ok: false });
    try {
      const lease = getLease(request);
      assertLease(lease, phase);
      const chunks = []; let size = 0;
      for await (const chunk of request) {
        const bytes = Buffer.from(chunk); size += bytes.length;
        if (size > 3 * 16384) throw invalid();
        chunks.push(bytes);
      }
      const text = Buffer.concat(chunks).toString('utf8');
      if (text.length > 16384) throw invalid();
      const value = await retirement.invoke(phase, JSON.parse(text), lease, assertLease);
      send(200, { ok: true, value });
    } catch (error) { send(409, { ok: false, error: { code: error.code || 'ST_MEMORY_MANAGER_RECEIPT', message: error.message } }); }
  };
  return service;
}

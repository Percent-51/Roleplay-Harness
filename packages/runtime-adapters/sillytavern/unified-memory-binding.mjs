import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createSillyTavernMemory } from '../../memory-service/sillytavern/index.mjs';

export const ST_MEMORY_PREFIX = '/__managed/unified-memory/';
const METHODS = new Set(['prepare', 'saved', 'beforeRetire', 'retired']);
const fail = (code, message) => Object.assign(new Error(message), { code });
function filename(value, kind) {
  if (typeof value !== 'string' || !value || /[\\/\x00-\x1f<>:"|?*]/.test(value) || value === '.' || value === '..') {
    throw fail('ST_INVALID_ID', `Invalid ST ${kind}`);
  }
  return value;
}

/** Same original JSONL location/header contract, never a browser save claim. */
export function createStUnifiedMemoryReader(dataRoot) {
  if (!dataRoot) throw fail('ST_MEMORY_BINDING', 'ST memory requires the owning native dataRoot');
  const root = path.resolve(dataRoot);
  return async scope => {
    if (scope.runtimeId !== 'sillytavern') throw fail('ST_MEMORY_IDENTITY', 'ST memory cannot read another runtime');
    const work = filename(scope.workId, 'workId'), session = filename(scope.sessionId, 'sessionId');
    const text = await readFile(path.join(root, 'default-user', 'chats', work.replace('.png', ''), `${session}.jsonl`), 'utf8');
    const records = text.split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
    const header = records[0];
    if (!header || typeof header !== 'object' || Array.isArray(header) ||
        !['chat_metadata', 'user_name', 'character_name'].some(key => Object.hasOwn(header, key))) {
      throw fail('ST_SESSION_INVALID', 'ST session is missing a valid native header');
    }
    if (scope.branchId !== undefined && header.chat_metadata?.integrity !== scope.branchId) {
      throw fail('ST_MEMORY_SAVE_MISMATCH', 'Native ST branch integrity differs from the invoked memory scope');
    }
    return records;
  };
}

export function createStUnifiedMemoryBinding({ enabled = false, service, audience, readSaved, sourceAnchors } = {}) {
  if (!enabled) return { enabled: false };
  if (typeof readSaved !== 'function') throw fail('ST_MEMORY_BINDING', 'Native ST JSONL reader is required');
  const invocation = new AsyncLocalStorage();
  const retirements = new Map();
  const binding = createSillyTavernMemory({ enabled: true, service, audience, sourceAnchors, async readSaved(scope) {
    try { return await readSaved(scope); }
    finally { await invocation.getStore()?.(); }
  } });
  return { enabled: true, async invoke(method, args, identity, guard = null) {
    if (!METHODS.has(method)) throw fail('ST_MEMORY_METHOD', 'ST memory invoke method is not allowed');
    const snapshot = method === 'beforeRetire' ? args : args?.snapshot;
    if (!identity || snapshot?.workId !== identity.workId || (method === 'prepare' && snapshot?.sessionId !== identity.sessionId)) {
      throw fail('ST_MEMORY_IDENTITY', 'ST memory invocation differs from the attached native work or prepare session');
    }
    filename(snapshot?.workId, 'workId'); filename(snapshot?.sessionId, 'sessionId');
    const retirementKey = JSON.stringify([identity.documentId, snapshot.workId, snapshot.sessionId]);
    if (method === 'retired' && retirements.get(retirementKey) !== JSON.stringify(snapshot)) {
      throw fail('ST_MEMORY_RETIRE_UNBOUND', 'ST retirement lacks this attached document\'s verified beforeRetire snapshot');
    }
    const value = await invocation.run(guard, () => binding[method](args));
    if (method === 'beforeRetire') retirements.set(retirementKey, JSON.stringify(value));
    if (method === 'retired') retirements.delete(retirementKey);
    return value;
  } };
}

/** Original attached-document API and command capability both authorize every call. */
export function createStUnifiedMemoryBridgeHandler({ binding, originalOnBridge, originalBeforeProxy, readBody, getIdentity }) {
  if (!binding?.enabled) return async () => false;
  if ([originalOnBridge, originalBeforeProxy, readBody, getIdentity].some(value => typeof value !== 'function')) {
    throw fail('ST_MEMORY_BINDING', 'Original ST authorization and exact current player identity are required');
  }
  return async (request, response, url) => {
    if (!url.pathname.startsWith(ST_MEMORY_PREFIX)) return false;
    const method = url.pathname.slice(ST_MEMORY_PREFIX.length);
    const reply = (status, value) => { response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      response.end(JSON.stringify(value)); };
    if (request.method !== 'POST' || !METHODS.has(method)) {
      reply(404, { ok: false, error: { code: 'ST_MEMORY_METHOD', message: 'ST memory invoke method is not allowed' } }); return true;
    }
    async function authorize() {
      const authRequest = Object.create(request);
      Object.defineProperty(authRequest, 'method', { value: 'GET' });
      let status = 200, output = '', headers = {};
      const probe = { setHeader(key, value) { headers[key] = value; },
        writeHead(code, values = {}) { status = code; headers = { ...headers, ...values }; return this; },
        end(value = '') { output += value; return this; } };
      if (!await originalBeforeProxy(authRequest, probe, new URL('/api/chats/get', url))) {
        return { denied: { status, headers, output } };
      }
      await originalOnBridge(authRequest, probe, new URL('/__managed/command', url));
      if (status !== 200) return { denied: { status, headers, output } };
      const command = JSON.parse(output), identity = getIdentity();
      if (!identity || !['open', 'close'].includes(command?.operation) || command.workId !== identity.workId || command.sessionId !== identity.sessionId) {
        throw fail('ST_MEMORY_IDENTITY', 'Original ST command does not match the bound player session');
      }
      return { identity, documentId: request.headers['x-managed-document'] };
    }
    try {
      const first = await authorize();
      if (first.denied) { response.writeHead(first.denied.status, first.denied.headers).end(first.denied.output); return true; }
      const args = await readBody(request);
      // A body may arrive after a document was replaced. Recheck the real gates,
      // not merely the ticket captured before consuming this asynchronous stream.
      const current = await authorize();
      if (current.denied) { response.writeHead(current.denied.status, current.denied.headers).end(current.denied.output); return true; }
      if (current.identity !== first.identity || current.documentId !== first.documentId) throw fail('ST_MEMORY_IDENTITY', 'ST document changed during memory invocation');
      const value = await binding.invoke(method, args, { ...current.identity, documentId: current.documentId }, async () => {
        const latest = await authorize();
        if (latest.denied || latest.identity !== first.identity || latest.documentId !== first.documentId) {
          throw fail('ST_MEMORY_IDENTITY', 'Original ST document was revoked during native memory readback');
        }
      });
      reply(200, { ok: true, value: value ?? null });
    } catch (error) {
      reply(409, { ok: false, error: { code: error?.code || 'ST_MEMORY_ERROR', message: error?.message || String(error), retryable: !!error?.retryable } });
    }
    return true;
  };
}

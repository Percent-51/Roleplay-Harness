import http from 'node:http';
import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { address, check, clean, error, exchange, keyPair, limits, open, proof, readBody,
  request, same, seal, send, session } from './wire.mjs';
import { storage, choice, plans, checkedReceipt } from './archive.mjs';

export { readInvite, fingerprint } from './wire.mjs';
export { rollbackLanSnapshot, listLanReceipts } from './archive.mjs';
const pair = '/v1/pair', routes = ['/v1/plan', '/v1/put', '/v1/get', '/v1/ack'];
const keep = 'keep-both-branch';
function wipe(state) { state?.key.fill(0); state?.auth.fill(0); }
function fail(res, cause) {
  if (!res.destroyed && !res.headersSent) send(res, Buffer.from(clean(cause).code), 403);
}

export async function startLanSync(options) {
  const { host = '127.0.0.1', port = 0, codeTtlMs = 120000, sessionTtlMs = 600000 } = options;
  address(host, port, true);
  const { maxBytes, timeoutMs } = limits(options);
  check(Number.isInteger(codeTtlMs) && codeTtlMs > 0 && codeTtlMs <= 120000 &&
    Number.isInteger(sessionTtlMs) && sessionTtlMs > 0 && sessionTtlMs <= 600000, 'LAN_LIMIT');
  const store = await storage(options), keys = keyPair();
  const code = String(randomInt(1000000)).padStart(6, '0'), expiresAt = Date.now() + codeTtlMs;
  let state, attempts = 0, busy = false, closed = false, deadline, plan, pending, expiry;
  function handshake(body, res) {
    check(!state, 'LAN_PAIR_USED');
    check(Date.now() < expiresAt, 'LAN_PAIR_EXPIRED');
    check(attempts < 5, 'LAN_PAIR_LOCKED');
    const publicKey = body.toString('ascii', 0, 59), shared = exchange(keys.privateKey, publicKey);
    const { meta } = open(shared, pair + publicKey, body.subarray(59), 0);
    if (typeof meta?.code !== 'string' || !/^\d{6}$/.test(meta.code) || !same(code, meta.code)) {
      throw error(++attempts >= 5 ? 'LAN_PAIR_LOCKED' : 'LAN_PAIR_CODE');
    }
    const seed = randomBytes(32);
    state = session(shared, seed); deadline = Date.now() + sessionTtlMs;
    expiry = setTimeout(() => { wipe(state); plan = pending = null; }, sessionTtlMs).unref();
    send(res, seal(shared, 'paired:' + publicKey, { seed: seed.toString('base64url'), sessionTtlMs }));
    seed.fill(0); shared.fill(0); keys.privateKey = null;
  }
  async function route(path, meta, payload, alive, signal) {
    if (path === '/v1/plan') {
      plan = pending = null;
      const rows = await store.manifest();
      plan = { id: randomUUID(), entries: plans(meta.rows, rows) };
      return { meta: { rows, id: plan.id } };
    }
    if (path === '/v1/ack') {
      check(pending && pending.id === meta.id, 'LAN_STALE');
      const { key, own } = pending; pending = null;
      store.acknowledge(key, own, meta.after);
      return { meta: { ok: true } };
    }
    check(plan && plan.id === meta.id, 'LAN_STALE');
    const item = plan.entries.get(meta.key); plan = null;
    const direction = path === '/v1/get' ? 'pull' : 'push';
    choice(item, direction, meta.strategy);
    if (direction === 'push') return { meta: await store.receive(item, direction, meta.strategy, payload, alive, signal) };
    const result = await store.capture(item.key, item.remote);
    if (meta.strategy !== keep) pending = { id: meta.id, key: item.key, own: item.remote.digest };
    return { meta: { ok: true }, payload: result.payload };
  }
  async function handle(req, res) {
    const started = performance.now();
    const { url: path, headers, socket } = req;
    address(socket.remoteAddress, socket.remotePort);
    check(headers.host === host + ':' + server.address().port && !Object.keys(headers).some(name =>
      ['origin', 'forwarded', 'referer'].includes(name) || name.startsWith('x-forwarded-') || name.startsWith('sec-fetch-')), 'LAN_ORIGIN');
    if (req.method === 'GET' && path === '/v1/invite') return send(res, Buffer.from(keys.publicKey));
    check(req.method === 'POST' && (path === pair || routes.includes(path)), 'LAN_INPUT');
    if (path !== pair) {
      check(state && !closed && /^[\w-]{43}$/.test(headers['x-rph-mac']), 'LAN_AUTH');
      check(Date.now() < deadline, 'LAN_EXPIRED');
    }
    const body = await readBody(req, path === '/v1/put' ? maxBytes : 0);
    if (path === pair) return handshake(body, res);
    check(!closed && Date.now() < deadline, 'LAN_EXPIRED');
    const seq = Number(headers['x-rph-seq']);
    check(same(proof(state, path, seq, body), headers['x-rph-mac']), 'LAN_AUTH');
    check(seq === state.seq + 1, 'LAN_REPLAY');
    check(!busy, 'LAN_BUSY');
    const label = path + ':' + seq;
    const { meta, payload } = open(state.key, label, body, path === '/v1/put' ? maxBytes : 0);
    state.seq = seq; busy = true;
    const abort = new AbortController();
    res.once('close', () => { if (!res.writableFinished) abort.abort(); });
    function alive() {
      check(!closed && !res.destroyed && !socket.destroyed, 'LAN_DISCONNECTED');
      check(performance.now() - started < timeoutMs, 'LAN_TIMEOUT');
      check(Date.now() < deadline, 'LAN_EXPIRED');
    }
    try {
      alive();
      const value = await route(path, meta, payload, alive, abort.signal);
      alive();
      send(res, seal(state.key, 'reply:' + label, value.meta, value.payload));
    } catch (cause) {
      if (closed || Date.now() >= deadline) throw error('LAN_EXPIRED');
      if (!res.destroyed) send(res, seal(state.key, 'reply:' + label, { error: clean(cause).code }));
    } finally { busy = false; }
  }
  const handlers = new Set();
  const server = http.createServer({ maxHeaderSize: 4096, requestTimeout: timeoutMs, headersTimeout: timeoutMs }, (req, res) => {
    const timer = setTimeout(() => res.destroy(), timeoutMs).unref();
    res.on('close', () => clearTimeout(timer));
    const task = handle(req, res).catch(cause => fail(res, cause));
    handlers.add(task);
    task.finally(() => handlers.delete(task));
  });
  server.maxConnections = 8;
  server.setTimeout(timeoutMs, socket => socket.destroy());
  server.on('clientError', (_, socket) => socket.destroy());
  await new Promise((resolve, reject) => {
    server.once('error', () => reject(error('LAN_ADDRESS')));
    server.listen({ host, port, exclusive: true }, resolve);
  });
  return { invite: { host, port: server.address().port, publicKey: keys.publicKey }, code, expiresAt,
    status: () => Date.now() >= (deadline ?? expiresAt) || attempts >= 5 ? 'expired' : state ? 'paired' : 'listening',
    async close() {
      closed = true; clearTimeout(expiry); wipe(state); keys.privateKey = null; plan = pending = null;
      const done = new Promise(resolve => server.close(resolve));
      server.closeAllConnections(); await done;
      await Promise.allSettled(handlers);
    } };
}

export async function connectLanSync(options) {
  const { code } = options, invite = { ...options.invite }, config = limits(options);
  address(invite.host, invite.port);
  check(typeof code === 'string' && /^\d{6}$/.test(code), 'LAN_PAIR_CODE');
  const store = await storage(options), controller = new AbortController();
  const keys = keyPair(), shared = exchange(keys.privateKey, invite.publicKey);
  const body = Buffer.concat([Buffer.from(keys.publicKey), seal(shared, pair + keys.publicKey, { code })]);
  const response = await request(invite, pair, body, {}, config);
  const { meta: { seed, sessionTtlMs } } = open(shared, 'paired:' + keys.publicKey, response, 0);
  check(typeof seed === 'string' && /^[\w-]{43}$/.test(seed) && Number.isInteger(sessionTtlMs) &&
    sessionTtlMs > 0 && sessionTtlMs <= 600000, 'LAN_AUTH');
  const deadline = Date.now() + sessionTtlMs;
  const state = session(shared, Buffer.from(seed, 'base64url'));
  const expiry = setTimeout(() => wipe(state), Math.max(1, deadline - Date.now())).unref();
  shared.fill(0); keys.privateKey = null;
  let active = false, current;
  function alive() {
    check(!controller.signal.aborted, 'LAN_DISCONNECTED');
    check(Date.now() < deadline, 'LAN_EXPIRED');
  }
  async function exclusive(run) {
    check(!active, 'LAN_BUSY'); active = true;
    try { alive(); return await run(); } catch (cause) { throw clean(cause); } finally { active = false; }
  }
  async function call(path, meta, payload) {
    alive();
    const seq = ++state.seq, label = path + ':' + seq;
    const bytes = seal(state.key, label, meta, payload);
    const headers = { 'x-rph-mac': proof(state, path, seq, bytes), 'x-rph-seq': seq };
    let result;
    try {
      const data = await request(invite, path, bytes, headers, config, controller.signal);
      alive();
      result = open(state.key, 'reply:' + label, data, path === '/v1/get' ? config.maxBytes : 0);
    } catch (cause) {
      controller.abort(); wipe(state);
      throw cause;
    }
    if (result.meta.error) throw clean({ code: result.meta.error });
    return result;
  }
  return {
    status: () => controller.signal.aborted || Date.now() >= deadline ? 'expired' : 'connected',
    plan: () => exclusive(async () => {
      current = null;
      const rows = await store.manifest();
      const { meta } = await call('/v1/plan', { rows });
      const entries = plans(rows, meta.rows);
      current = { id: meta.id, items: new Map() };
      for (const item of entries.values()) current.items.set(randomUUID(), item);
      return Array.from(current.items, ([id, { key, ...item }]) => structuredClone({ id, ...item }));
    }),
    sync: ({ id, direction, strategy, confirm }) => exclusive(async () => {
      const item = current?.items.get(id);
      check(item, 'LAN_STALE');
      if (['identical', 'work-missing'].includes(item.status)) return { status: item.status, bytes: 0 };
      check(confirm === true, 'LAN_CONFIRM');
      choice(item, direction, strategy);
      const meta = { id: current.id, key: item.key, strategy }; current = null;
      let result;
      if (direction === 'push') {
        const { payload } = await store.capture(item.key, item.local);
        result = (await call('/v1/put', meta, payload)).meta;
      } else {
        const { payload } = await call('/v1/get', meta);
        result = await store.receive(item, direction, strategy, payload, alive);
        if (strategy !== keep) {
          try { await call('/v1/ack', { id: meta.id, after: result.after }); }
          catch { throw error('LAN_UNKNOWN'); }
        }
      }
      let receipt;
      try { receipt = checkedReceipt(result); } catch { throw error('LAN_UNKNOWN'); }
      check(receipt.status === item.status && receipt.bytes === (direction === 'push' ? item.local : item.remote).bytes, 'LAN_UNKNOWN');
      if (direction === 'push' && strategy !== keep) store.acknowledge(item.key, item.local.digest, result.after);
      return receipt;
    }),
    async close() { clearTimeout(expiry); controller.abort(); current = null; wipe(state); },
  };
}

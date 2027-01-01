import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile, open, unlink } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';

const bridgePath = fileURLToPath(new URL('./bridge.js', import.meta.url));
const bootstrapPath = fileURLToPath(new URL('./bootstrap.js', import.meta.url));
const nativeStopPreload = new URL('./managed-native-stop.mjs', import.meta.url).href;
const forbiddenPorts = new Set([3080, 3181, 3280]);

export async function assertFreePort(port) {
  if (!Number.isInteger(port) || port < 1024 || port > 65535 || forbiddenPorts.has(port)) {
    throw new Error(`ST unmanaged or forbidden port: ${port}`);
  }
  const probe = net.createServer();
  await new Promise((resolve, reject) => { probe.once('error', reject); probe.listen(port, '127.0.0.1', resolve); });
  await new Promise(resolve => probe.close(resolve));
}

export function cookieNamespace(port) {
  const prefix = `managed_st_${port}_`;
  return {
    upstream(cookie = '') {
      return cookie.split(';').map(item => item.trim()).filter(item => item.startsWith(prefix))
        .map(item => item.slice(prefix.length)).join('; ');
    },
    browser(cookies) {
      return cookies?.map(item => `${prefix}${item}`);
    },
  };
}

export class ManagedLease {
  constructor(dataRoot, controlRoot) {
    this.dataRoot = path.resolve(dataRoot);
    this.controlRoot = path.resolve(controlRoot);
    this.paths = [...new Set([path.join(this.controlRoot, '.managed-st.lock'), path.join(this.dataRoot, '.managed-st.lock')])];
    this.held = [];
    this.record = { id: randomUUID(), ownerPid: process.pid, childPid: null, dataRoot: this.dataRoot,
      controlRoot: this.controlRoot, createdAt: new Date().toISOString() };
  }
  async acquire() {
    // An exclusive lock is held in both directories; a different port is not a different data owner.
    for (const target of this.paths) {
      try { await writeFile(target, JSON.stringify(this.record), { flag: 'wx' }); }
      catch (error) {
        if (error.code === 'EEXIST') throw Object.assign(new Error('ST data/control directory already has an active or unrecovered lease'), { code: 'ST_DATA_LOCKED' });
        throw error;
      }
      this.held.push(target);
      // Preserve an independently readable recovery copy before the lock can ever be removed.
      await mkdir(path.join(this.controlRoot, 'leases'), { recursive: true });
      this.backup = path.join(this.controlRoot, 'leases', `${this.record.id}-${this.held.length}.json`);
      await writeFile(this.backup, JSON.stringify(this.record), { flag: 'wx' });
    }
  }
  async setChild(childPid) {
    this.record.childPid = childPid;
    const content = JSON.stringify(this.record);
    // Initial lease records are retained; these updates only add the owned native process identity.
    for (const target of this.held) await writeFile(target, content);
    await writeFile(path.join(this.controlRoot, 'leases', `${this.record.id}-process.json`), content, { flag: 'wx' });
  }
  async release() {
    for (const target of [...this.held].reverse()) {
      const current = JSON.parse(await readFile(target, 'utf8'));
      if (current.id !== this.record.id) throw new Error('ST lease identity changed; refusing to remove another owner lock');
      // A recovery copy is required even if acquiring the second directory failed.
      const recovery = path.join(this.controlRoot, 'leases', `${this.record.id}-released-${this.paths.indexOf(target)}.json`);
      await writeFile(recovery, JSON.stringify(current), { flag: 'wx' });
      await unlink(target);
      this.held = this.held.filter(item => item !== target);
    }
  }
}

/** Explicit stale-lock recovery. Never kills a process and never automatically steals an active lease. */
export async function recoverSillyTavernDataLock({ dataRoot, controlRoot, expectedLeaseId }) {
  if (!expectedLeaseId) throw new Error('ST recovery requires the recorded expectedLeaseId');
  const roots = { dataRoot: path.resolve(dataRoot), controlRoot: path.resolve(controlRoot) };
  const targets = [...new Set([path.join(roots.controlRoot, '.managed-st.lock'), path.join(roots.dataRoot, '.managed-st.lock')])];
  const records = [];
  for (const target of targets) {
    let record;
    try { record = JSON.parse(await readFile(target, 'utf8')); }
    catch (error) { if (error.code === 'ENOENT') continue; throw error; }
    if (record.id !== expectedLeaseId || record.dataRoot !== roots.dataRoot || record.controlRoot !== roots.controlRoot) throw new Error('ST recovery lease/root identity mismatch');
    for (const processId of [record.ownerPid, record.childPid].filter(Boolean)) {
      try { process.kill(processId, 0); throw new Error(`ST lease process ${processId} is still alive`); }
      catch (error) { if (error.code !== 'ESRCH') throw error; }
    }
    records.push({ target, record });
  }
  for (const { target, record } of records) {
    const backup = path.join(roots.controlRoot, 'leases', `${expectedLeaseId}-recovered-${randomUUID()}.json`);
    await mkdir(path.dirname(backup), { recursive: true });
    await writeFile(backup, JSON.stringify(record), { flag: 'wx' });
    await unlink(target);
  }
  return { status: 'recovered', removedLocks: records.length };
}

export class ManagedService {
  constructor({ distributionRoot, dataRoot, controlRoot, nativePort, port, onBridge, beforeProxy, onViewRequest, getProxySessionToken, inspectNativeProxy, spawnImpl = spawn, nodeExecutable = process.execPath, desktopParentOrigin }) {
    Object.assign(this, { distributionRoot: path.resolve(distributionRoot), dataRoot: path.resolve(dataRoot),
      controlRoot: path.resolve(controlRoot), nativePort, port, onBridge, beforeProxy, onViewRequest, getProxySessionToken, inspectNativeProxy, spawnImpl, nodeExecutable });
    if (desktopParentOrigin !== undefined && desktopParentOrigin !== 'dsh-app://app') throw new TypeError('Invalid managed ST desktop parent origin');
    this.frameAncestors = "frame-ancestors 'self' http://127.0.0.1:* http://localhost:*" + (desktopParentOrigin ? ` ${desktopParentOrigin}` : '');
    this.baseUrl = `http://127.0.0.1:${port}`;
    this.nativeUrl = `http://127.0.0.1:${nativePort}`;
    this.child = null;
    this.server = null;
    this.state = 'stopped';
    this.failure = null;
    this.cookies = cookieNamespace(port);
    this.sessionCookies = new Map();
    this.inflight = new Map();
  }

  async start() {
    if (this.state === 'ready') return;
    if (this.state === 'starting') throw new Error('ST service is already starting');
    if (this.child || this.server) throw new Error('ST service requires stop() before restart');
    this.state = 'starting';
    this.failure = null;
    try {
      if (this.port === this.nativePort) throw new Error('ST native and proxy ports must differ');
      await assertFreePort(this.port);
      await assertFreePort(this.nativePort);
      const pkg = JSON.parse(await readFile(path.join(this.distributionRoot, 'package.json'), 'utf8'));
      if (pkg.name !== 'sillytavern' || pkg.version !== '1.19.0' || pkg.license !== 'AGPL-3.0') {
        throw new Error('ST distribution does not match the reviewed 1.19.0 AGPL-3.0 release');
      }
      this.version = pkg.version;
      await mkdir(this.controlRoot, { recursive: true });
      await mkdir(this.dataRoot, { recursive: true });
      const marker = path.join(this.dataRoot, '.managed-st.json');
      let ownership;
      try { ownership = JSON.parse(await readFile(marker, 'utf8')); }
      catch (error) {
        if (error.code !== 'ENOENT') throw error;
        const { readdir } = await import('node:fs/promises');
        if ((await readdir(this.dataRoot)).length) throw new Error('Refusing nonempty unowned ST dataRoot');
        ownership = { runtime: 'sillytavern', controlRoot: this.controlRoot };
        await writeFile(marker, JSON.stringify(ownership), { flag: 'wx' });
      }
      if (ownership.runtime !== 'sillytavern' || ownership.controlRoot !== this.controlRoot) {
        throw new Error('ST dataRoot belongs to another manager');
      }
      this.lease = new ManagedLease(this.dataRoot, this.controlRoot);
      await this.lease.acquire();
      const configPath = path.join(this.controlRoot, 'config.yaml');
      try {
        await writeFile(configPath, JSON.stringify({
          listen: false, port: this.nativePort, dataRoot: this.dataRoot,
          browserLaunch: { enabled: false },
          enableServerPlugins: false, enableServerPluginsAutoUpdate: false,
          extensions: { enabled: true, autoUpdate: false, models: { autoDownload: false } },
        }, null, 2), { flag: 'wx' });
      } catch (error) { if (error.code !== 'EEXIST') throw error; }
      const log = await open(path.join(this.controlRoot, 'native.log'), 'a');
      const args = [...(process.platform === 'win32' ? ['--import', nativeStopPreload] : []), path.join(this.distributionRoot, 'server.js'), '--configPath', configPath,
        '--dataRoot', this.dataRoot, '--port', String(this.nativePort), '--listen', 'false', '--browserLaunchEnabled', 'false'];
      try {
        this.child = this.spawnImpl(this.nodeExecutable, args, {
          cwd: this.distributionRoot, windowsHide: true, stdio: ['ignore', log.fd, log.fd, ...(process.platform === 'win32' ? ['ipc'] : [])],
          env: { ...process.env, NODE_ENV: 'production' },
        });
      } finally {
        // spawn hooks may fail before returning a child; the parent still owns this log handle.
        await log.close();
      }
      const child = this.child;
      child.once('error', error => { this.failure = error; this.state = 'error'; });
      child.once('exit', (code, signal) => {
        this.nativeExit = {code,signal};
        if (this.child === child && !['stopped','stopping'].includes(this.state)) {
          this.failure = new Error(`ST owned process exited (${code ?? signal})`);
          this.state = 'error';
        }
      });
      const processFile = path.join(this.controlRoot, 'process.json');
      try {
        const previous = await readFile(processFile);
        await writeFile(path.join(this.controlRoot, 'leases', `${this.lease.record.id}-previous-process.json`), previous, { flag: 'wx' });
      } catch (error) { if (error.code !== 'ENOENT') throw error; }
      await writeFile(processFile, JSON.stringify({
        pid: child.pid, executable: this.nodeExecutable, args, dataRoot: this.dataRoot,
        nativePort: this.nativePort, port: this.port, startedAt: new Date().toISOString(),
      }, null, 2));
      await this.lease.setChild(child.pid);
      const deadline = Date.now() + 120000;
      while (true) {
        if (this.failure) throw this.failure;
        try {
          const health = await fetch(`${this.nativeUrl}/csrf-token`, { signal: AbortSignal.timeout(1500) });
          if (health.ok) break;
        } catch { /* startup polling only, original process errors remain above */ }
        if (Date.now() > deadline) throw new Error('ST startup timeout; inspect owned native.log');
        await new Promise(resolve => setTimeout(resolve, 250));
      }
      this.server = http.createServer((request, response) => this.handle(request, response));
      await new Promise((resolve, reject) => {
        this.server.once('error', reject);
        this.server.listen(this.port, '127.0.0.1', resolve);
      });
      this.state = 'ready';
    } catch (error) {
      try { await this.stop(); }
      catch (stopError) { error.stopError = stopError; }
      this.failure = error;
      this.state = 'error';
      throw error;
    }
  }

  async handle(request, response) {
    let finishNative;
    try {
      // A loopback proxy is not an arbitrary-host relay; reject DNS-rebinding hosts.
      if (request.headers.host !== `127.0.0.1:${this.port}`) {
        response.writeHead(403).end(); return;
      }
      const url = new URL(request.url, this.baseUrl);
      const documentNavigation = request.headers['sec-fetch-mode'] === 'navigate' &&
        ['document', 'iframe'].includes(request.headers['sec-fetch-dest']);
      if ((url.pathname === '/' || url.pathname === '/index.html') && request.method === 'GET' && documentNavigation &&
          this.onViewRequest && !this.onViewRequest(request, response, url)) return;
      if (url.pathname === '/__managed/license') {
        response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
        response.end(await readFile(path.join(this.distributionRoot, 'LICENSE'))); return;
      }
      if (url.pathname === '/__managed/bridge.js') {
        response.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
        response.end(await readFile(bridgePath)); return;
      }
      if (url.pathname === '/__managed/bootstrap.js') {
        response.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
        response.end(await readFile(bootstrapPath)); return;
      }
      if (url.pathname.startsWith('/__managed/')) {
        await this.onBridge(request, response, url); return;
      }
      const documentId = request.headers['x-managed-document'];
      // Drain persisted native mutations, not read-only remote metadata such as Horde models (which may hang offline).
      const writesNativeData = /\/(?:save|edit(?:-[^/]+)?|create|delete|rename|import|upload|write|remove|restore|merge-attributes|duplicate|install|update|move|download|change-password|make-snapshot|restore-snapshot|set(?:-[^/]+)?)$/.test(url.pathname)
        || url.pathname.startsWith('/api/users/');
      const storageRequest = documentId && url.pathname.startsWith('/api/') && request.method !== 'GET' && writesNativeData;
      if (storageRequest) {
        const pending = new Promise(resolve => { finishNative = resolve; });
        const records = this.inflight.get(documentId) ?? new Set();
        records.add(pending); this.inflight.set(documentId, records);
        const finish = finishNative;
        let done = false;
        finishNative = () => {
          if (done) return; done = true;
          records.delete(pending);
          if (!records.size) this.inflight.delete(documentId);
          finish();
        };
      }
      if (this.beforeProxy && !await this.beforeProxy(request, response, url)) { finishNative?.(); return; }
      const plan = this.inspectNativeProxy && await this.inspectNativeProxy(request, url);
      const rejection = plan?.deny ?? (plan?.stillCurrent && !plan.stillCurrent() ? { status: 409, code: 'managed-group-lease-expired' } : null);
      if (rejection) {
        finishNative?.();
        response.writeHead(rejection.status, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify({ error: rejection.code })); return;
      }
      if (plan && (request.aborted || response.destroyed)) { finishNative?.(); return; }
      const sessionToken = this.getProxySessionToken?.(request, url);
      let sessionCookies;
      if (sessionToken) {
        sessionCookies = this.sessionCookies.get(sessionToken);
        if (!sessionCookies) { sessionCookies = new Map(); this.sessionCookies.set(sessionToken, sessionCookies); }
      }
      const upstream = http.request(`${this.nativeUrl}${request.url}`, {
        method: request.method,
        headers: { ...request.headers, host: `127.0.0.1:${this.nativePort}`, 'accept-encoding': 'identity',
          cookie: sessionCookies ? [...sessionCookies].map(([name, value]) => `${name}=${value}`).join('; ') : this.cookies.upstream(request.headers.cookie) },
      }, result => {
        result.once('end', () => finishNative?.());
        result.once('error', () => finishNative?.());
        plan?.observeNativeRead?.(result);
        const headers = { ...result.headers };
        if (sessionCookies) {
          // ST cookie-session uses signed root-path cookies; the browser may reject them in a cross-site iframe.
          if (this.sessionCookies.get(sessionToken) === sessionCookies) for (const cookie of headers['set-cookie'] ?? []) {
            const [pair, ...attributes] = cookie.split(';'), equals = pair.indexOf('=');
            if (equals < 1) continue;
            const name = pair.slice(0, equals).trim(), value = pair.slice(equals + 1);
            const expired = attributes.some(attribute => /^\s*max-age\s*=\s*0\s*$/i.test(attribute)
              || /^\s*expires\s*=/i.test(attribute) && Date.parse(attribute.slice(attribute.indexOf('=') + 1)) <= Date.now());
            if (expired) sessionCookies.delete(name); else sessionCookies.set(name, value);
          }
          delete headers['set-cookie'];
        } else if (headers['set-cookie']) headers['set-cookie'] = this.cookies.browser(headers['set-cookie']);
        delete headers['x-frame-options'];
        // ST COOP/COEP defaults break cross-origin iframe embedding and are not needed by this managed view.
        delete headers['cross-origin-embedder-policy'];
        delete headers['cross-origin-opener-policy'];
        delete headers['cross-origin-resource-policy'];
        headers['content-security-policy'] = this.frameAncestors;
        headers['referrer-policy'] = 'no-referrer';
        if (plan?.transformNativeResponse) {
          const chunks = [];
          result.on('data', chunk => chunks.push(chunk));
          result.once('aborted', () => response.destroy());
          result.once('error', error => response.destroy(error));
          result.on('end', () => {
            const body = Buffer.concat(chunks);
            const transformed = plan.transformNativeResponse({ statusCode: result.statusCode, headers, body });
            // The supplier owns only this response transformation, not cookies,
            // request authorization or the original native mutation guard.
            const transformedHeaders = { ...transformed.headers };
            if (transformed.body !== body) {
              delete transformedHeaders['content-length']; delete transformedHeaders.etag;
            }
            response.writeHead(transformed.statusCode, transformedHeaders); response.end(transformed.body);
          });
        } else if (documentNavigation && (url.pathname === '/' || url.pathname === '/index.html') && headers['content-type']?.includes('text/html')) {
          const chunks = [];
          result.on('data', chunk => chunks.push(chunk));
          result.on('end', () => {
            delete headers['content-length']; delete headers.etag;
            // ST's <base href="/"> makes jQuery UI tabs treat local #anchors as remote when a view query exists.
            // Keep the native resource base at / while retaining this document's query for fragment resolution.
            const nativeBase = `${url.pathname}${url.search}`.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
            const html = Buffer.concat(chunks).toString('utf8')
              .replace('<base href="/">', `<base href="${nativeBase}">`)
              .replace(/<head>/i, '<head><script src="/__managed/bootstrap.js"></script>')
              .replace('</body>', '<script type="module" src="/__managed/bridge.js"></script></body>');
            response.writeHead(result.statusCode, headers); response.end(html);
          });
        } else {
          response.writeHead(result.statusCode, headers); result.pipe(response);
        }
      });
      upstream.on('error', () => { finishNative?.(); if (!response.headersSent) response.writeHead(502); response.end('ST_NATIVE_UNAVAILABLE'); });
      request.on('aborted', () => upstream.destroy());
      response.on('close', () => {
        // Do not abandon an accepted storage write: document replacement waits for the native response.
        if (!response.writableEnded && !storageRequest) upstream.destroy();
      });
      if (plan?.body) upstream.end(plan.body);
      else request.pipe(upstream);
    } catch {
      finishNative?.();
      if (!response.headersSent) response.writeHead(500);
      response.end('ST_MANAGED_PROXY_ERROR');
    }
  }

  async drainDocument(documentId) {
    const records = [...(this.inflight.get(documentId) ?? [])];
    if (!records.length) return;
    let timer;
    try {
      await Promise.race([Promise.all(records), new Promise((_, reject) => {
        timer = setTimeout(() => reject(Object.assign(new Error('ST previous document storage requests are still active'),
          { code: 'ST_DOCUMENT_DRAIN_TIMEOUT' })), 30000);
      })]);
    } finally { clearTimeout(timer); }
  }

  revokeSession(token) { this.sessionCookies.delete(token); }

  async stop() {
    if (this.stopping) return this.stopping;
    this.stopping = this.stopOwned();
    try { return await this.stopping; }
    catch (error) { this.failure = error; this.state = 'error'; throw error; }
    finally { this.stopping = null; }
  }

  async stopOwned() {
    // 原close ACK在adapter层；这里只排已经进入代理的存储写入。
    for (const documentId of this.inflight.keys()) await this.drainDocument(documentId);
    this.sessionCookies.clear();
    this.state = 'stopping';
    if (this.server) {
      this.server.closeAllConnections();
      await new Promise(resolve => this.server.close(resolve));
      this.server = null;
    }
    if (this.child) {
      const child = this.child;
      if (child.pid && child.exitCode === null && !child.signalCode) {
        await new Promise((resolve, reject) => {
          const requestId = randomUUID();
          const finish = error => { clearTimeout(timer); child.off('exit', exited); child.off('message', message); error ? reject(error) : resolve(); };
          const exited = (code, signal) => finish(code === 0 && signal === null ? null : Object.assign(
            new Error(`ST owned process did not exit normally (${code ?? signal})`), {code:'ST_NATIVE_STOP_EXIT',nativeExit:{code,signal}}));
          const message = value => { if (value?.type === 'st-native-normal-stop-rejected' && value.requestId === requestId)
            finish(Object.assign(new Error(value.message), {code:value.code})); };
          const timer = setTimeout(() => finish(Object.assign(new Error('ST original graceful shutdown did not complete'), {code:'ST_NATIVE_STOP_TIMEOUT'})), 30000);
          child.once('exit', exited);
          if (process.platform === 'win32') {
            child.on('message', message);
            if (!child.connected || typeof child.send !== 'function') return finish(Object.assign(new Error('ST owned Windows child has no normal-stop IPC'), {code:'ST_NATIVE_STOP_IPC'}));
            child.send({type:'st-native-normal-stop',requestId}, error => { if (error) finish(error); });
          } else if (!child.kill('SIGTERM')) finish(new Error('ST owned process did not accept termination'));
        });
      } else if (child.pid && (child.exitCode !== 0 || child.signalCode)) {
        throw Object.assign(new Error(`ST owned process did not exit normally (${child.exitCode ?? child.signalCode})`),
          {code:'ST_NATIVE_STOP_EXIT',nativeExit:{code:child.exitCode,signal:child.signalCode}});
      }
      this.child = null;
    }
    if (this.lease) { await this.lease.release(); this.lease = null; }
    this.state = 'stopped';
  }
}

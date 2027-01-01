import { createHash, randomUUID } from 'node:crypto';
import { isAbsolute, relative, sep } from 'node:path';

import { BROWSER_STORAGE_IPC } from './protocol.mjs';
export { BROWSER_STORAGE_IPC } from './protocol.mjs';
const prefix = 'about:blank#rph-storage:';
const descriptorKeys = ['instanceId', 'runtimeId', 'workId', 'sessionId', 'viewId', 'pageId', 'documentGroup', 'stableOrigins'];
const scopeKeys = descriptorKeys.slice(0, 4);
const fail = (code, message) => Object.assign(new Error(`browser storage: ${message}`), { code });
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
const identity = d => JSON.stringify(scopeKeys.map(key => d[key]));
const origin = value => {
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return undefined;
    return url.origin;
  } catch { return undefined; }
};
const exactOrigins = values => {
  if (!Array.isArray(values) || !values.length || values.some(v => typeof v !== 'string' || origin(v) !== v)) {
    throw fail('BROWSER_STORAGE_ORIGIN_INVALID', 'canonical approved HTTP(S) origins required');
  }
  return Object.freeze([...new Set(values)]);
};

/** 功能性四键身份摘要只用于生成短、跨进程稳定的 Electron partition 名，不验证源文件。 */
export function browserStoragePartition(descriptor) {
  return `persist:rph-card-${createHash('sha256').update(identity(descriptor)).digest('hex')}`;
}

/** 新原卡分支复用 BrowserWindow webview attach；不创建窗口或 WebContentsView。 */
export class DesktopBrowserStorageRealm {
  #issuers = new Map(); #grants = new Map(); #leases = new Map(); #scopes = new Map(); #sessions = new Map();
  constructor({ instanceId, browserStorageRoot, guestPreload, session, originRegistry, uuid = randomUUID }) {
    if (typeof instanceId !== 'string' || !instanceId || !isAbsolute(browserStorageRoot) || !isAbsolute(guestPreload)
      || typeof session?.fromPartition !== 'function' || typeof originRegistry?.assertBinding !== 'function') throw new TypeError('browser storage: main-owned instance/root/preload/session required');
    Object.assign(this, { instanceId, browserStorageRoot, guestPreload, session, originRegistry, uuid });
  }

  /** 仅已认证 Host owner 调用；generation 与 assertCurrent 是主控实际 Host witness。 */
  registerIssuer({ host, generation, assertCurrent }) {
    if (!host || !generation || typeof assertCurrent !== 'function') throw new TypeError('browser storage: authenticated issuer required');
    const issuer = Object.freeze({ issuerId: this.uuid() });
    this.#issuers.set(issuer, { host, generation, assertCurrent, active: true });
    this.#assertIssuer(issuer);
    return issuer;
  }
  #assertIssuer(issuer) {
    const row = this.#issuers.get(issuer);
    if (!row?.active) throw fail('BROWSER_STORAGE_ISSUER_RETIRED', 'issuer is not current');
    if (row.assertCurrent({ host: row.host, generation: row.generation }) === false) {
      throw fail('BROWSER_STORAGE_ISSUER_RETIRED', 'Host generation is not current');
    }
    return row;
  }

  /** source 属可信主控对象：原 flush/retire Promise 与真实 guest 初始化，不通过 renderer IPC 供应。 */
  async registerGrant(issuer, owner, descriptor, source) {
    this.#assertIssuer(issuer);
    if (!owner || owner.isDestroyed()) throw fail('BROWSER_STORAGE_OWNER_INVALID', 'live primary owner required');
    if (!descriptor || Object.keys(descriptor).some(key => !descriptorKeys.includes(key))
      || descriptorKeys.slice(0, 7).some(key => typeof descriptor[key] !== 'string' || !descriptor[key] || descriptor[key].length > 4096)
      || descriptor.instanceId !== this.instanceId) throw fail('BROWSER_STORAGE_DESCRIPTOR_INVALID', 'complete trusted document identity required');
    const d = Object.freeze({ ...descriptor, stableOrigins: exactOrigins(descriptor.stableOrigins) });
    if (!source || ['beginRetire', 'flush', 'retire', 'prepareGuest'].some(key => typeof source[key] !== 'function')
      || !d.stableOrigins.includes(origin(source.presentationURL))) throw fail('BROWSER_STORAGE_SOURCE_INVALID', 'approved wrapper URL and source lifecycle required');
    const bridgeOrigins = source.bridgeOrigins === undefined ? Object.freeze([]) : exactOrigins(source.bridgeOrigins);
    if (bridgeOrigins.length && typeof source.activateBridge !== 'function') throw fail('BROWSER_STORAGE_BRIDGE_INVALID', 'approved bridge origins require lease activation');
    await this.originRegistry.assertBinding(d);
    this.#assertIssuer(issuer);
    if (owner.isDestroyed()) throw fail('BROWSER_STORAGE_OWNER_INVALID', 'owner retired during grant registration');
    const grantId = this.uuid();
    this.#grants.set(grantId, { issuer, owner, descriptor: d, source: { ...source, bridgeOrigins }, used: false });
    return Object.freeze({ grantId });
  }

  acquire(owner, grantId) {
    if (typeof grantId !== 'string') throw fail('BROWSER_STORAGE_GRANT_REJECTED', 'opaque grantId required');
    const g = this.#grants.get(grantId);
    if (!g || g.owner !== owner || owner.isDestroyed()) throw fail('BROWSER_STORAGE_GRANT_REJECTED', 'grant does not belong to sender');
    this.#assertIssuer(g.issuer);
    if (g.used) throw fail('BROWSER_STORAGE_GRANT_USED', 'grant already consumed');
    const key = identity(g.descriptor);
    if (this.#scopes.has(key)) throw fail('BROWSER_STORAGE_SCOPE_BUSY', 'previous document has not flushed, retired and been destroyed');
    const partition = browserStoragePartition(g.descriptor);
    let browserSession = this.#sessions.get(partition);
    if (!browserSession) {
      browserSession = this.session.fromPartition(partition);
      const path = browserSession.getStoragePath();
      const part = typeof path === 'string' ? relative(this.browserStorageRoot, path) : undefined;
      if (part === undefined || part === '' || part === '..' || part.startsWith(`..${sep}`) || isAbsolute(part)) {
        throw fail('BROWSER_STORAGE_ROOT_REJECTED', 'persistent Electron session is outside approved browser root');
      }
      this.#configureSession(browserSession, key);
      this.#sessions.set(partition, browserSession);
    }
    const leaseId = this.uuid();
    const lease = { ...g, grantId, leaseId, key, partition, browserSession, state: 'reserved', attached: false,
      attachment: deferred(), bound: deferred(), guest: undefined, releaseInput: undefined, releasePromise: undefined,
      bridge: undefined, flushed: false, retired: false };
    this.#leases.set(leaseId, lease); this.#scopes.set(key, lease); g.used = true;
    return Object.freeze({ leaseId, partition, src: prefix + leaseId, descriptor: g.descriptor });
  }

  #owned(owner, leaseId) {
    const row = this.#leases.get(leaseId);
    if (!row || row.owner !== owner) throw fail('BROWSER_STORAGE_LEASE_REJECTED', 'lease does not belong to sender');
    return row;
  }
  assertCurrent(owner, leaseId, binding) {
    const row = this.#owned(owner, leaseId);
    this.#assertIssuer(row.issuer);
    if (owner.isDestroyed() || !['bound', 'preparing', 'active'].includes(row.state)
      || row.guest?.isDestroyed() || this.#scopes.get(row.key) !== row
      || binding && scopeKeys.some(key => binding[key] !== row.descriptor[key])) {
      throw fail('BROWSER_STORAGE_LEASE_RETIRED', 'document lease is not current');
    }
    return true;
  }
  // 仅可信 source 闭包持有；关闭后不授予新操作/Host资格，只排空已接本代事务。
  #assertDrain(row, binding) {
    if (this.#leases.get(row.leaseId) !== row || this.#scopes.get(row.key) !== row
      || row.owner.isDestroyed() || !row.guest || row.guest.isDestroyed() || row.flushed
      || !['preparing', 'active', 'retiring'].includes(row.state)
      || binding && scopeKeys.some(key => binding[key] !== row.descriptor[key])) {
      throw fail('BROWSER_STORAGE_DRAIN_RETIRED', 'accepted document drain witness is retired');
    }
    return true;
  }
  #witness(row) {
    return Object.freeze({ leaseId: row.leaseId, grantId: row.grantId, partition: row.partition,
      descriptor: row.descriptor });
  }

  /** 返回 true 表示属于新分支；旧 sidebar listener 必须仅对 true 跳过其原处理。 */
  willAttach(owner, event, preferences, params) {
    if (typeof params.src !== 'string' || !params.src.startsWith(prefix)) return false;
    const row = this.#leases.get(params.src.slice(prefix.length));
    try {
      if (!row || row.owner !== owner || row.state !== 'reserved' || row.attached || params.partition !== row.partition) {
        throw fail('BROWSER_STORAGE_ATTACH_REJECTED', 'unapproved attachment');
      }
      this.#assertIssuer(row.issuer);
      for (const key of Object.keys(preferences)) if (key !== 'disablePopups') Reflect.deleteProperty(preferences, key);
      Object.assign(preferences, { partition: row.partition, preload: this.guestPreload,
        additionalArguments: [`--rph-storage-lease=${row.leaseId}`], nodeIntegration: false,
        nodeIntegrationInWorker: false, nodeIntegrationInSubFrames: false, contextIsolation: true, sandbox: true,
        webSecurity: true, allowRunningInsecureContent: false, webviewTag: false, plugins: false,
        navigateOnDragDrop: false, disableDialogs: true, devTools: false });
      params.httpreferrer = ''; row.attached = true; row.state = 'attaching';
    } catch (error) { event.preventDefault(); throw error; }
    return true;
  }

  didAttach(owner, guest, attachInput) {
    const rows = [...this.#leases.values()].filter(row => row.owner === owner && row.attached && !row.guest && row.browserSession === guest.session);
    if (!rows.length) return false;
    if (rows.length !== 1) throw fail('BROWSER_STORAGE_ATTACH_REJECTED', 'ambiguous guest session');
    const row = rows[0]; row.guest = guest; row.attachment.resolve();
    guest.once('destroyed', () => {
      row.destroyed = true;
      row.releaseInput?.(); row.releaseInput = undefined;
      // 原 source 没有结清前不释放 scope，即使 Electron 已销毁。
      if (row.flushed && row.retired) this.#finishRelease(row);
    });
    guest.setWindowOpenHandler(() => ({ action: 'deny' }));
    const navigation = (event, url) => { if (!row.descriptor.stableOrigins.includes(origin(url))) event.preventDefault(); };
    guest.on('will-frame-navigate', event => navigation(event, event.url));
    guest.on('will-redirect', (event, url) => navigation(event, url));
    guest.on('will-attach-webview', event => event.preventDefault());
    guest.on('login', (event, _details, _auth, callback) => { event.preventDefault(); callback(); });
    guest.once('dom-ready', () => {
      if (guest.getURL() !== prefix + row.leaseId || row.state !== 'attaching') {
        row.bindError = fail('BROWSER_STORAGE_ATTACH_REJECTED', 'initial document is not approved lease');
        row.bound.resolve(); return;
      }
      try {
        this.#assertIssuer(row.issuer);
        row.releaseInput = attachInput(guest, row.leaseId);
        row.state = 'bound';
      } catch (error) { row.bindError = error; }
      row.bound.resolve();
    });
    return true;
  }

  async ready(owner, leaseId) {
    const row = this.#owned(owner, leaseId);
    // 每次公开调用先核准入，不能借已有成功Promise绕过退休或Host换代。
    this.#assertIssuer(row.issuer);
    if (owner.isDestroyed() || this.#scopes.get(row.key) !== row
      || !['reserved', 'attaching', 'bound', 'preparing', 'active'].includes(row.state)
      || row.guest?.isDestroyed()) {
      throw fail('BROWSER_STORAGE_LEASE_RETIRED', 'document ready admission is not current');
    }
    if (row.readyPromise) return row.readyPromise;
    row.readyPromise = (async () => {
      await row.bound.promise;
      if (row.bindError) throw row.bindError;
      this.assertCurrent(owner, leaseId); row.state = 'preparing';
      const witness = this.#witness(row);
      if (row.source.bridgeOrigins.length) {
        row.bridge = await row.source.activateBridge(witness);
        if (!row.bridge || typeof row.bridge.release !== 'function') throw fail('BROWSER_STORAGE_BRIDGE_INVALID', 'bridge activation must return release owner');
      }
      this.assertCurrent(owner, leaseId);
      await row.guest.loadURL(row.source.presentationURL);
      this.assertCurrent(owner, leaseId);
      // 此回调必须在真实 guest realm 调② raw ready；main 不提供假的 IndexedDB。
      await row.source.prepareGuest(row.guest, witness, binding => this.#assertDrain(row, binding),
        binding => this.assertCurrent(owner, leaseId, binding));
      this.assertCurrent(owner, leaseId); row.state = 'active';
      return witness;
    })();
    return row.readyPromise;
  }

  guestWitness(event, leaseId) {
    const row = this.#leases.get(leaseId);
    if (!row || row.guest !== event.sender || event.senderFrame !== event.sender.mainFrame
      || !row.descriptor.stableOrigins.includes(origin(event.senderFrame.url))) {
      throw fail('BROWSER_STORAGE_GUEST_REJECTED', 'event is not approved guest main frame');
    }
    this.assertCurrent(row.owner, leaseId);
    return this.#witness(row);
  }
  surface(event, leaseId, payload) {
    const witness = this.guestWitness(event, leaseId);
    if (!payload || Object.keys(payload).some(key => !['kind', 'height'].includes(key))
      || !['height', 'focus', 'surface-ready'].includes(payload.kind)
      || payload.kind === 'height' && (!Number.isFinite(payload.height) || payload.height < 0 || payload.height > 100000)
      || payload.kind !== 'height' && Object.hasOwn(payload, 'height')) throw fail('BROWSER_STORAGE_SURFACE_INVALID', 'invalid narrow surface event');
    const row = this.#leases.get(leaseId);
    row.owner.send(BROWSER_STORAGE_IPC.surfaceEvent, { ...witness, surface: { ...payload } });
  }

  #configureSession(browserSession, key) {
    browserSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    browserSession.setPermissionCheckHandler(() => false); browserSession.setDevicePermissionHandler(() => false);
    browserSession.setDisplayMediaRequestHandler((_request, callback) => callback({}));
    browserSession.on('will-download', event => event.preventDefault());
    browserSession.webRequest.onBeforeRequest((details, callback) => {
      const row = this.#scopes.get(key); const url = new URL(details.url);
      const network = ['http:', 'https:', 'ws:', 'wss:'].includes(url.protocol);
      const requestOrigin = network ? origin(details.url.replace(/^ws:/, 'http:').replace(/^wss:/, 'https:')) : undefined;
      const permitted = row && ['attaching', 'bound', 'preparing', 'active'].includes(row.state) && !row.owner.isDestroyed()
        && row.guest && !row.guest.isDestroyed() && details.webContentsId === row.guest.id;
      let current = false;
      if (permitted) { try { current = this.#assertIssuer(row.issuer) !== undefined; } catch {} }
      const content = current && row.state !== 'attaching' && row.descriptor.stableOrigins.includes(requestOrigin);
      const bridge = current && row.bridge && row.source.bridgeOrigins.includes(requestOrigin);
      callback({ cancel: network ? !(content || bridge)
        : !(current && (details.url === prefix + row.leaseId || row.state !== 'attaching' && ['data:', 'blob:'].includes(url.protocol))) });
    });
  }

  async release(owner, leaseId) {
    if (typeof leaseId !== 'string') throw fail('BROWSER_STORAGE_LEASE_REJECTED', 'opaque leaseId required');
    const row = this.#leases.get(leaseId);
    if (!row) return; // 已结清旧 opaque ID 的重复 release 不指向新 lease。
    if (row.owner !== owner) throw fail('BROWSER_STORAGE_LEASE_REJECTED', 'lease belongs to another owner');
    if (row.releasePromise) return row.releasePromise;
    row.stateBeforeRelease = row.state; row.state = 'retiring';
    if (!row.guest || !['bound', 'preparing', 'active'].includes(row.stateBeforeRelease)) {
      row.bindError ??= fail('BROWSER_STORAGE_LEASE_RETIRED', 'release before readiness'); row.bound.resolve();
    }
    row.releasePromise = (async () => {
      // 撤下一调用准入；已有准备必须真正回传，再原 source flush/retire。
      if (row.guest && !row.guest.isDestroyed()) row.guest.send('rph-desktop:storage-begin-retire', row.leaseId);
      row.releaseInput?.(); row.releaseInput = undefined;
      if (row.bridge) { await row.bridge.release(); row.bridge = undefined; }
      if (!row.admissionStopped) { await row.source.beginRetire(this.#witness(row)); row.admissionStopped = true; }
      if (row.readyPromise) { try { await row.readyPromise; } catch (error) { row.preparationError = error; } }
      if (row.bridge) { await row.bridge.release(); row.bridge = undefined; }
      if (!row.flushed) { await row.source.flush(this.#witness(row)); row.flushed = true; }
      if (row.guest && !row.guest.isDestroyed()) row.guest.send('rph-desktop:storage-revoke', row.leaseId);
      if (!row.retired) { await row.source.retire(this.#witness(row)); row.retired = true; }
      row.releaseInput?.(); row.releaseInput = undefined;
      if (row.attached && !row.guest) await row.attachment.promise;
      const guest = row.guest;
      if (guest && !guest.isDestroyed()) {
        const destroyed = new Promise(resolve => guest.once('destroyed', resolve));
        guest.close({ waitForBeforeUnload: false });
        await destroyed;
      }
      if (guest && !guest.isDestroyed()) throw fail('BROWSER_STORAGE_DESTROY_PENDING', 'guest destruction not confirmed');
      this.#finishRelease(row);
    })();
    try { await row.releasePromise; } catch (error) { row.releaseError = error; throw error; }
    finally { row.releasePromise = undefined; }
  }
  #finishRelease(row) {
    if (!row.flushed || !row.retired || row.guest && !row.guest.isDestroyed()) return;
    if (this.#leases.get(row.leaseId) === row) this.#leases.delete(row.leaseId);
    if (this.#scopes.get(row.key) === row) this.#scopes.delete(row.key);
    this.#grants.delete(row.grantId); row.state = 'released';
  }
  /** main-only backup inventory；不经 preload 返回磁盘路径。 */
  persistentStorageForBackup() {
    return Object.freeze([...this.#sessions.entries()].map(([partition, browserSession]) =>
      Object.freeze({ partition, path: browserSession.getStoragePath() })));
  }
  async releaseOwner(owner) {
    const rows = [...this.#leases.values()].filter(row => row.owner === owner);
    await Promise.all(rows.map(row => this.release(owner, row.leaseId)));
  }
  async retireIssuer(issuer) {
    const row = this.#issuers.get(issuer); if (!row) return;
    row.active = false;
    await Promise.all([...this.#leases.values()].filter(l => l.issuer === issuer).map(l => this.release(l.owner, l.leaseId)));
  }
  status(owner, leaseId) {
    const row = this.#owned(owner, leaseId);
    return Object.freeze({ ...this.#witness(row), state: row.state, flushed: row.flushed, retired: row.retired,
      guestDestroyed: row.guest?.isDestroyed() ?? false, error: row.releaseError ?? row.bindError });
  }
}

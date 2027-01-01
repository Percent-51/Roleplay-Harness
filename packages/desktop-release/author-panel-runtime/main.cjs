'use strict';
const path = require('node:path');
const { randomUUID } = require('node:crypto');

// 与 panelThemeVariables 的低优先级基础层同名。只接收变量值，不接收样式表、资源或命令。
const themeKeys = new Set(['text', 'secondary', 'surface', 'border', 'accent', 'soft', 'hover', 'radius', 'font', 'shadow']
  .map(key => '--cu-' + key));
function validTheme(packet) {
  if (!['light', 'dark'].includes(packet.themeMode) ||
    Object.keys(packet).some(key => !['type', 'token', 'themeMode', 'themeVars'].includes(key))) return false;
  const vars = packet.themeVars;
  if (vars === undefined) return true;
  if (!vars || typeof vars !== 'object' || Object.getPrototypeOf(vars) !== Object.prototype) return false;
  return Object.entries(vars).every(([name, value]) => themeKeys.has(name) && typeof value === 'string' &&
    value.length <= 256 && value.trim() && !/[;{}<>@\\\x00-\x1f]|\/\*/.test(value) &&
    !value.replace(/\b(?:rgba?|hsla?|oklch|color-mix)\(/gi, '').includes('('));
}

/** Narrow, in-memory author realm. The owner is the trusted application WebContents, never a card guest. */
function attachAuthorPanelRuntime({ window, electron, origin, timeoutMs = 12000, unmountedTimeoutMs, probeMs = 250 }) {
  const { session, ipcMain, powerMonitor } = electron, owner = window.webContents, leases = new Map();
  const effectiveUnmountedTimeoutMs = unmountedTimeoutMs ?? Math.max(timeoutMs, 15000);
  const MAX_PENDING_EARLY_PACKETS = 64;
  const fail = (code, message) => Object.assign(Error(message), { code });
  const approvedOwner = event => {
    if (event.sender !== owner || event.senderFrame !== owner.mainFrame || new URL(event.senderFrame.url).origin !== origin)
      throw fail('ST_AUTHOR_PANEL_OWNER', '作者面板请求不属于可信主窗口');
  };
  const owned = (event, id) => {
    approvedOwner(event); const row = leases.get(id);
    if (!row) throw fail('ST_AUTHOR_PANEL_RETIRED', '作者面板已关闭');
    return row;
  };
  const output = (row, data) => {
    if (!row.retired && !owner.isDestroyed()) owner.send('rph-author:surface', { leaseId: row.id, data });
  };
  const diagnostic = (row, code, message) => output(row, { type: 'st.author-panel', token: row.token,
    kind: 'error', scriptIndex: row.scriptIndex, error: { code, message } });
  const destroy = async row => {
    if (row.retirement) return row.retirement;
    row.retired = true; clearInterval(row.watchdog); leases.delete(row.id); row.pending = [];
    row.retirement = (async () => {
      if (row.guest && !row.guest.isDestroyed()) {
        // Distinct temporary partitions isolate renderer processes; crash ends even synchronous loops.
        row.guest.forcefullyCrashRenderer();
        row.guest.close({ waitForBeforeUnload: false });
      }
      // A unique, cache-disabled memory partition dies with Electron. Asking
      // Chromium to clear it while its first document is still attaching can
      // block shutdown before the owner has even told the save service to stop.
      if (!row.exiting || row.browserSession.isPersistent()) {
        await row.browserSession.clearStorageData(); await row.browserSession.clearCache();
      }
      await row.browserSession.closeAllConnections(); row.browserSession.protocol.unhandle(row.scheme);
    })();
    return row.retirement;
  };
  const release = (row, forced = false) => {
    if (forced || row.lifecycle !== 'helper' || !row.guest || row.guest.isDestroyed()) return destroy(row);
    if (row.cleanup) return row.cleanup;
    // Helper's normal unmount runs author pagehide cleanup. A stuck callback is
    // terminated by the existing heartbeat watchdog, not another timeout/retry.
    const guest = row.guest;
    let removed;
    const destroyed = new Promise(resolve => { removed = resolve; guest.once('destroyed', removed); });
    const cleanup = guest.executeJavaScript("window.dispatchEvent(new PageTransitionEvent('pagehide'))", false)
      .catch(error => { if (!row.retired) diagnostic(row, 'ORIGINAL_UI_SCRIPT', error.message); });
    row.cleanup = Promise.race([cleanup, destroyed]).then(() => {
      guest.removeListener('destroyed', removed); return destroy(row);
    });
    return row.cleanup;
  };
  const handlers = {
    'rph-author:create': async (event, input) => {
      approvedOwner(event);
      if (!input || input.enabled !== true || typeof input.html !== 'string' || typeof input.token !== 'string' ||
        !/^[\w-]{1,100}$/.test(input.token))
        throw fail('ST_AUTHOR_PANEL_DECLARATION', '作者脚本须逐卡授权并提供完整隔离文档');
      const id = randomUUID(), partition = 'rph-author-' + id;
      const authorized = input.resourceUrl ? new URL(input.resourceUrl, origin) : undefined;
      if (authorized && (authorized.origin !== origin || authorized.pathname !== '/api/rph-0.2/ui-capabilities' ||
        !/^[\w-]+$/.test(authorized.searchParams.get('originalUi') ?? '') || [...authorized.searchParams.keys()].some(key => key !== 'originalUi')))
        throw fail('ST_AUTHOR_PANEL_RESOURCE', '外置原面板只能绑定既有逐卡授权资源租约');
      const url = authorized?.href ?? `https://${id}.rph-author.invalid/panel`;
      const browserSession = session.fromPartition(partition, { cache: false });
      const row = { id, token: input.token, partition, url, scheme: new URL(url).protocol.slice(0, -1),
        browserSession, html: input.html, initial: true, scriptIndex: 0, retired: false, lifecycle: input.lifecycle,
        // Initial projection may arrive before the webview attaches or the runtime listens.
        ready: false, pending: [] };
      const authorizedRequest = target => {
        if (!authorized) return false;
        const candidate = new URL(target), kind = candidate.searchParams.get('kind');
        // A resource request must name its declared URL and kind. The bare endpoint is the
        // document itself and stays main-frame only, so card code cannot re-read it as data.
        return candidate.origin === authorized.origin && candidate.pathname === authorized.pathname &&
          candidate.searchParams.get('originalUi') === authorized.searchParams.get('originalUi') &&
          /^https?:\/\//i.test(candidate.searchParams.get('url') ?? '') &&
          ['script', 'module', 'css', 'binary', 'html', 'fetch'].includes(kind) &&
          [...candidate.searchParams.keys()].every(key => ['originalUi', 'url', 'kind'].includes(key));
      };
      leases.set(id, row);
      browserSession.setPermissionRequestHandler((_c, _p, callback) => callback(false));
      browserSession.setPermissionCheckHandler(() => false); browserSession.setDevicePermissionHandler(() => false);
      browserSession.on('will-download', event => { event.preventDefault(); diagnostic(row, 'ST_AUTHOR_PANEL_NETWORK_DENIED', '作者面板下载被拒绝'); });
      browserSession.protocol.handle(row.scheme, async request => {
        if (row.retired || request.method !== 'GET' || !(request.url === url || authorizedRequest(request.url))) return new Response('', { status: 403 });
        // CSP boundary: the author guest only gets string compilation ('unsafe-eval') when this
        // lease is both per-card approved (resourceUrl) and bound to that resource route.
        // Chromium probe: lease scripts load under this path source; new Function is the
        // blocked item (blockedURI=eval). No lease -> no eval; the host window never gets it.
        // webRequest still owns the per-request route and kind check, so same-origin APIs
        // (/api/state, credentials, config) and undeclared external URLs stay denied.
        const route = authorized ? authorized.origin + authorized.pathname : "'none'";
        const evalSource = authorized ? " 'unsafe-eval'" : '';
        // frame-src only admits inline frames (about:srcdoc / about:blank). Cards that ship a
        // large inline <iframe srcdoc> keep working inside the guest; external frame URLs stay
        // blocked here and by the webRequest sub-frame rule below.
        // Local submit handlers need allow-forms in *both* sandbox layers.
        // form-action still blocks the navigation even for an approved resource lease.
        const sandbox = input.localForms === true ? 'sandbox allow-scripts allow-forms' : 'sandbox allow-scripts';
        const policy = `${sandbox}; default-src 'none'; script-src 'unsafe-inline'${evalSource} ${route}; style-src 'unsafe-inline' ${route}; img-src data: blob: ${route}; font-src data: ${route}; media-src data: blob: ${route}; connect-src ${route}; frame-src about:; object-src 'none'; base-uri 'none'; form-action 'none'`;
        if (authorized) {
          // Only loopback capability endpoint is fetched here. It owns network_fetch admission and revocation.
          const response = await fetch(request.url, { credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(30000) });
          return new Response(await response.arrayBuffer(), { status: response.status, headers: {
            'content-type': response.headers.get('content-type') ?? 'application/octet-stream',
            'access-control-allow-origin': '*', 'cache-control': 'no-store',
            ...(request.url === url ? { 'content-security-policy': policy } : {}) } });
        }
        return new Response(row.html, { headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': policy } });
      });
      browserSession.webRequest.onBeforeRequest((details, callback) => {
        const initial = !row.retired && row.initial && details.url === url && details.resourceType === 'mainFrame';
        const permittedResource = !row.retired && details.resourceType !== 'mainFrame' && authorizedRequest(details.url);
        const localImage = !row.retired && ['image', 'font', 'media'].includes(details.resourceType) && /^(?:data|blob):/.test(details.url);
        // Inline frames only: about:srcdoc / about:blank created inside the guest. An external
        // frame URL (http/https/other) still fails here, and sub-frames never receive the
        // lease preload because ipc stays main-frame only (guest-preload checks event.source).
        const inlineFrame = !row.retired && details.resourceType === 'subFrame' && /^about:(?:srcdoc|blank)$/i.test(details.url);
        if (initial) row.initial = false;
        callback({ cancel: !(initial || permittedResource || localImage || inlineFrame) });
        if (!(initial || permittedResource || localImage || inlineFrame)) diagnostic(row, 'ST_AUTHOR_PANEL_NETWORK_DENIED', `作者面板直接请求被拒绝：${details.resourceType}`);
      });
      // A reserved-but-never-attached lease cannot retain its document forever.
      row.watchdog = setInterval(() => {
        if (row.retired) return;
        const minimized = typeof window.isMinimized === 'function' && window.isMinimized();
        if (minimized && !row.cleanup) {
          row.lastPong = Date.now();
          return;
        }
        const limitMs = row.guest ? timeoutMs : effectiveUnmountedTimeoutMs;
        if (Date.now() - row.lastPong > limitMs) {
          diagnostic(row, 'ST_AUTHOR_PANEL_TIMEOUT', `作者面板连续 ${limitMs}ms 无响应，已终止`);
          void release(row, true); return;
        }
        if (row.guest && !row.guest.isDestroyed()) row.guest.send('rph-author:ping', ++row.sequence);
      }, probeMs);
      row.sequence = 0; row.acknowledged = 0; row.lastPong = Date.now();
      return { leaseId: id, partition, src: url };
    },
    'rph-author:deliver': (event, id, packet) => {
      const row = owned(event, id);
      const theme = packet?.type === 'rph:theme-mode';
      if (packet?.token !== row.token || !(theme ? validTheme(packet) : ['st.author-panel-state', 'st.author-panel-resource', 'st.author-panel-result',
        'original-ui:state', 'original-ui:messages', 'original-ui:result', 'original-ui:storage-error'].includes(packet.type)))
        throw fail('ST_AUTHOR_PANEL_INPUT', '无效的作者面板状态或资源回传');
      if (!row.ready) {
        if (row.retired) throw fail('ST_AUTHOR_PANEL_RETIRED', '作者面板已关闭');
        // Snapshot types keep only the newest copy; early result/resource packets queue in arrival order with bounded capacity.
        if (theme || ['st.author-panel-state', 'original-ui:state', 'original-ui:messages'].includes(packet.type)) {
          row.pending = row.pending.filter(item => item.type !== packet.type).concat(packet);
          return;
        }
        if (row.pending.length >= MAX_PENDING_EARLY_PACKETS) {
          throw fail('ST_AUTHOR_PANEL_QUEUE_FULL', '作者面板就绪前待投递队列已满');
        }
        row.pending.push(packet);
        return;
      }
      if (!row.guest || row.guest.isDestroyed()) throw fail('ST_AUTHOR_PANEL_RETIRED', '作者面板未运行');
      row.guest.send('rph-author:input', packet);
    },
    'rph-author:release': (event, id) => { approvedOwner(event); return leases.has(id) ? release(leases.get(id)) : undefined; },
  };
  for (const [name, handler] of Object.entries(handlers)) ipcMain.handle(name, handler);
  const willAttach = (event, preferences, params) => {
    const row = [...leases.values()].find(row => row.url === params.src && row.partition === params.partition && !row.attached);
    if (!row) { event.preventDefault(); return; }
    for (const key of Object.keys(preferences)) delete preferences[key];
    Object.assign(preferences, { partition: row.partition, preload: path.join(__dirname, 'guest-preload.cjs'),
      additionalArguments: [`--rph-author-lease=${row.id}`, `--rph-author-token=${row.token}`],
      nodeIntegration: false, nodeIntegrationInWorker: false, nodeIntegrationInSubFrames: false,
      contextIsolation: true, sandbox: true, webSecurity: true, webviewTag: false, plugins: false,
      allowRunningInsecureContent: false, navigateOnDragDrop: false, disableDialogs: true, devTools: false });
    params.httpreferrer = ''; row.attached = true;
  };
  const didAttach = (_event, guest) => {
    const row = [...leases.values()].find(row => row.browserSession === guest.session && row.attached && !row.guest);
    if (!row) { guest.close({ waitForBeforeUnload: false }); return; }
    row.guest = guest; row.lastPong = Date.now();
    const deny = event => { event.preventDefault(); diagnostic(row, 'ST_AUTHOR_PANEL_NAVIGATION_DENIED', '作者面板自导航被拒绝'); };
    // Only the inline child frames the card builds itself (about:srcdoc / about:blank) may
    // navigate a sub-frame. Every main-frame navigation and every external frame URL is denied.
    const frameNavigation = details => {
      if (details.isMainFrame || !/^about:(?:srcdoc|blank)$/i.test(details.url ?? '')) deny(details);
    };
    guest.on('will-navigate', deny); guest.on('will-frame-navigate', frameNavigation); guest.on('will-redirect', deny);
    guest.setWindowOpenHandler(() => { diagnostic(row, 'ST_AUTHOR_PANEL_NAVIGATION_DENIED', '作者面板弹窗被拒绝'); return { action: 'deny' }; });
    guest.on('will-attach-webview', event => event.preventDefault());
    guest.on('login', (event, _d, _a, callback) => { event.preventDefault(); callback(); });
    guest.on('render-process-gone', (_event, details) => {
      if (!row.retired) { diagnostic(row, 'ST_AUTHOR_PANEL_RENDERER_GONE', `作者面板进程退出：${details.reason}`); void release(row, true); }
    });
    guest.once('destroyed', () => { if (!row.retired) void release(row, true); });
  };
  const guestRow = (event, id) => {
    const row = leases.get(id);
    return row && !row.retired && event.sender === row.guest && event.senderFrame === row.guest.mainFrame ? row : undefined;
  };
  const pong = (event, id, sequence) => {
    const row = guestRow(event, id);
    if (row && Number.isSafeInteger(sequence) && sequence > row.acknowledged && sequence <= row.sequence) {
      row.acknowledged = sequence; row.lastPong = Date.now();
    }
  };
  const packet = (event, id, data) => {
    const row = guestRow(event, id); if (!row || data?.token !== row.token) return;
    if (data.type === 'st.author-panel' && data.kind === 'script') { row.scriptIndex = data.scriptIndex; return; }
    if (data.type === 'st.author-panel' && data.kind === 'editing') {
      output(row, { type: 'st.author-panel', token: row.token, kind: 'editing' }); return;
    }
    if (data.type === 'st.author-panel' && data.kind === 'author-notice') {
      const { kind, text } = data.notice ?? {};
      if (['alert', 'confirm', 'prompt'].includes(kind) && typeof text === 'string')
        output(row, { type: 'st.author-panel', token: row.token, kind: 'author-notice', notice: { kind, text } });
      return;
    }
    if (data.type === 'st.author-panel' && data.kind === 'ready') {
      // The guest runtime reached load; deliver the projection held since create.
      row.ready = true;
      const held = row.pending.splice(0);
      for (const item of held) if (!row.guest.isDestroyed()) row.guest.send('rph-author:input', item);
    }
    if (['st.panel-size', 'original-ui:error', 'original-ui:command', 'original-ui:storage', 'original-ui:draft'].includes(data.type) ||
      data.type === 'st.author-panel' && ['resource', 'error', 'ready', 'api', 'fixed-draft'].includes(data.kind)) output(row, data);
  };
  const onPowerResume = () => {
    const now = Date.now();
    for (const row of leases.values()) {
      if (!row.retired) row.lastPong = now;
    }
  };
  owner.on('will-attach-webview', willAttach); owner.on('did-attach-webview', didAttach);
  ipcMain.on('rph-author:pong', pong); ipcMain.on('rph-author:output', packet);
  powerMonitor?.on?.('resume', onPowerResume);
  const onDestroyed = () => { void dispose(); };
  const dispose = async ({ exiting = false } = {}) => {
    owner.removeListener('destroyed', onDestroyed);
    owner.removeListener('will-attach-webview', willAttach); owner.removeListener('did-attach-webview', didAttach);
    for (const name of Object.keys(handlers)) ipcMain.removeHandler(name);
    ipcMain.removeListener('rph-author:pong', pong); ipcMain.removeListener('rph-author:output', packet);
    powerMonitor?.removeListener?.('resume', onPowerResume);
    await Promise.all([...leases.values()].map(row => {
      row.exiting = exiting;
      return release(row);
    }));
  };
  owner.once('destroyed', onDestroyed);
  return { dispose, inspect: () => [...leases.values()].map(row => ({ leaseId: row.id, partition: row.partition,
    guestId: row.guest?.id, pid: row.guest && !row.guest.isDestroyed() ? row.guest.getOSProcessId() : null })) };
}
module.exports = { attachAuthorPanelRuntime };

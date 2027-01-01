import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { createTrialUrlGuard } from '../workshop-auto-playtest/guard.mjs';
import { createElectronTrialDriver } from '../workshop-auto-playtest/electron-driver.mjs';

function createIpcTrialDriverFactory() {
  const pending = new Map();
  let listenerBound = false;
  const onMessage = message => {
    if (message?.type !== 'desktop02-trial-response') return;
    const entry = pending.get(message.reqId);
    if (!entry) return;
    pending.delete(message.reqId);
    if (message.ok) entry.resolve(message.value);
    else entry.reject(Object.assign(new Error(message.error?.message || '试玩浏览器调用失败'), { code: message.error?.code || 'TRIAL_DRIVER_ERROR' }));
  };
  const ensureListener = () => {
    if (listenerBound) return;
    listenerBound = true;
    process.on('message', onMessage);
  };
  const sendIpc = payload => new Promise((resolve, reject) => {
    if (typeof process.send !== 'function') {
      reject(Object.assign(new Error('当前宿主未连接 Electron 主进程 IPC'), { code: 'TRIAL_BROWSER_UNAVAILABLE' }));
      return;
    }
    ensureListener();
    const reqId = randomUUID();
    pending.set(reqId, { resolve, reject });
    process.send({ type: 'desktop02-trial-request', reqId, ...payload });
  });
  const factory = ({ allowedOrigin, cookie }) => {
    let guard = createTrialUrlGuard({ allowedOrigin });
    const driverId = randomUUID();
    let created = false, disposed = false, currentUrl = '';
    const denied = (message, code = 'TRIAL_URL_DENIED') => Object.assign(new Error(message), { code });
    const ensureCreated = async () => {
      if (disposed) throw denied('试玩浏览器已关闭', 'TRIAL_CLOSED');
      if (created) return;
      await sendIpc({ action: 'create', driverId, allowedOrigin: guard.allowedOrigin, cookie });
      created = true;
    };
    return Object.freeze({
      setUrlGuard(value) {
        if (value.allowedOrigin !== guard.allowedOrigin) throw denied('驱动与工具的授权 origin 不一致');
        guard = value;
      },
      async open(url) {
        guard.assert(url);
        await ensureCreated();
        const res = await sendIpc({ action: 'open', driverId, url });
        currentUrl = guard.assert(res.url);
        return { url: currentUrl };
      },
      async getUrl() {
        if (disposed) throw denied('试玩浏览器已关闭', 'TRIAL_CLOSED');
        if (!created) throw denied('请先打开隔离试玩页', 'TRIAL_NOT_OPEN');
        const res = await sendIpc({ action: 'getUrl', driverId });
        currentUrl = guard.assert(res.url);
        return currentUrl;
      },
      async evaluate(script, options) {
        if (disposed) throw denied('试玩浏览器已关闭', 'TRIAL_CLOSED');
        if (!created) throw denied('请先打开隔离试玩页', 'TRIAL_NOT_OPEN');
        const res = await sendIpc({ action: 'evaluate', driverId, script, userGesture: Boolean(options?.userGesture) });
        return res.value;
      },
      async capturePage() {
        if (disposed) throw denied('试玩浏览器已关闭', 'TRIAL_CLOSED');
        if (!created) throw denied('请先打开隔离试玩页', 'TRIAL_NOT_OPEN');
        const res = await sendIpc({ action: 'capturePage', driverId });
        return Buffer.from(res.base64, 'base64');
      },
      async getConsoleMessages() {
        if (disposed || !created) return [];
        const res = await sendIpc({ action: 'getConsoleMessages', driverId });
        return Array.isArray(res.messages) ? res.messages : [];
      },
      async dispose() {
        if (disposed) return;
        disposed = true;
        if (created) await sendIpc({ action: 'dispose', driverId }).catch(() => {});
      },
    });
  };
  return Object.freeze(Object.assign(factory, {
    async close() {
      if (listenerBound) {
        process.removeListener('message', onMessage);
        listenerBound = false;
      }
      for (const entry of pending.values()) entry.reject(Object.assign(new Error('试玩浏览器已关闭'), { code: 'TRIAL_CLOSED' }));
      pending.clear();
    },
  }));
}

function detectInstalledBrowserExecutable() {
  const roots = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles].filter(Boolean);
  const candidates = [];
  for (const root of roots) candidates.push(join(root, 'Microsoft', 'Edge', 'Application', 'msedge.exe'));
  for (const root of roots) candidates.push(join(root, 'Google', 'Chrome', 'Application', 'chrome.exe'));
  return candidates.find(file => existsSync(file));
}

/** Electron's isolated partition starts empty; seed only the host's authenticated origin cookie. */
function createCookieBrowserWindow(BrowserWindowClass, cookie) {
  return class TrialCookieBrowserWindow extends BrowserWindowClass {
    constructor(options) {
      super(options);
      const loadURL = this.loadURL.bind(this);
      this.loadURL = async url => {
        await this.webContents.session.cookies.set({ name: cookie.name, value: cookie.value, url: cookie.url });
        return loadURL(url);
      };
    }
  };
}

function createPlaywrightDriver({ allowedOrigin, getBrowser, cookie }) {
  let guard = createTrialUrlGuard({ allowedOrigin });
  let page, context, disposed = false;
  const messages = [], pageErrors = [], seenRequests = new Set();
  const denied = (message, code = 'TRIAL_URL_DENIED') => Object.assign(new Error(message), { code });
  // Only the plugin contract's inline child frames are exempt from the origin guard.
  const permitted = (url, resourceType) => {
    if (resourceType === 'subFrame' && ['about:blank', 'about:srcdoc'].includes(url)) return true;
    try { guard.assert(url); return true; } catch { return false; }
  };
  const record = row => messages.push(row);
  const bindPage = target => {
    target.on('console', message => record({ level: message.type(), message: message.text(),
      ...(message.location() ? { sourceId: message.location().url, line: message.location().lineNumber } : {}) }));
    target.on('pageerror', error => pageErrors.push({ message: error.message }));
    target.on('request', request => {
      const url = request.url();
      if (!seenRequests.has(url) && !permitted(url, request.resourceType())) {
        seenRequests.add(url);
        record({ level: 'error', message: `已拒绝试玩页面访问授权范围外地址：${new URL(url).origin}`, code: 'TRIAL_URL_DENIED' });
      }
    });
    target.on('popup', popup => { record({ level: 'error', message: '试玩页面不能打开新窗口', code: 'TRIAL_URL_DENIED' }); void popup.close(); });
    target.on('download', download => { record({ level: 'error', message: '试玩页面不能下载文件', code: 'TRIAL_URL_DENIED' }); void download.cancel(); });
    target.on('framenavigated', frame => {
      if (frame !== target.mainFrame() && ['about:blank', 'about:srcdoc'].includes(frame.url())) return;
      if (!permitted(frame.url())) record({ level: 'error', message: `已拒绝试玩子框架跳转：${frame.url()}`, code: 'TRIAL_URL_DENIED' });
    });
    return target;
  };
  const ensurePage = async () => {
    if (disposed) throw denied('试玩浏览器已关闭', 'TRIAL_CLOSED');
    if (page && !page.isClosed()) return page;
    const browser = await getBrowser();
    if (disposed) throw denied('试玩浏览器已关闭', 'TRIAL_CLOSED');
    context = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: false,
      serviceWorkers: 'block' });
    if (cookie) await context.addCookies([{ name: cookie.name, value: cookie.value, url: cookie.url }]);
    await context.route('**/*', async route => {
      const request = route.request(), url = request.url();
      if (permitted(url, request.resourceType())) return route.continue();
      record({ level: 'error', message: `已拒绝试玩页面加载授权范围外资源：${url}`, code: 'TRIAL_URL_DENIED' });
      await route.abort('blockedbyclient');
    });
    if (typeof context.routeWebSocket === 'function') await context.routeWebSocket(() => true, websocket => {
      const url = websocket.url();
      if (permitted(url)) return websocket.connectToServer();
      record({ level: 'error', message: '已拒绝试玩页面连接授权范围外 WebSocket：' + url, code: 'TRIAL_URL_DENIED' });
      return websocket.close({ code: 1008, reason: 'TRIAL_URL_DENIED' });
    });
    page = bindPage(await context.newPage());
    return page;
  };
  const current = () => {
    if (disposed) throw denied('试玩浏览器已关闭', 'TRIAL_CLOSED');
    if (!page || page.isClosed()) throw denied('请先打开隔离试玩页', 'TRIAL_NOT_OPEN');
    guard.assert(page.url());
    return page;
  };
  return Object.freeze({
    setUrlGuard(value) {
      if (value.allowedOrigin !== guard.allowedOrigin)
        throw denied('驱动与工具的授权 origin 不一致');
      guard = value;
    },
    async open(url) {
      guard.assert(url);
      messages.length = 0; pageErrors.length = 0; seenRequests.clear();
      const target = await ensurePage();
      await target.goto(url, { waitUntil: 'domcontentloaded' });
      return { url: current().url() };
    },
    getUrl() { return current().url(); },
    async evaluate(script) {
      const value = await current().evaluate(script);
      current();
      return value;
    },
    async capturePage() {
      return current().screenshot({ type: 'png' });
    },
    getPageErrors() { return pageErrors.map(row => ({ ...row })); },
    getConsoleMessages() { return messages.map(row => ({ ...row })); },
    async dispose() {
      if (disposed) return;
      disposed = true;
      try { await context?.close(); } finally { page = undefined; context = undefined; }
    },
  });
}

/**
 * Resolve the real trial browser once per host. A supplied factory or Electron BrowserWindow
 * takes precedence; otherwise use an already installed local Chromium/Edge, never download one.
 */
export async function resolveTrialBrowserDriverFactory({ trialBrowserDriverFactory, BrowserWindowClass, playwright } = {}) {
  if (trialBrowserDriverFactory !== undefined) {
    if (typeof trialBrowserDriverFactory !== 'function') throw new TypeError('trialBrowserDriverFactory 须为函数');
    return trialBrowserDriverFactory;
  }
  if (BrowserWindowClass !== undefined) {
    if (typeof BrowserWindowClass !== 'function') throw new TypeError('BrowserWindowClass 须为 Electron BrowserWindow 构造器');
    return ({ allowedOrigin, cookie }) => createElectronTrialDriver({
      BrowserWindowClass: cookie ? createCookieBrowserWindow(BrowserWindowClass, cookie) : BrowserWindowClass, allowedOrigin });
  }
  if (process.env.RPH_DESKTOP02_TRIAL_IPC === '1' && typeof process.send === 'function') {
    return createIpcTrialDriverFactory();
  }
  if (!playwright?.chromium) return null;
  const executablePath = detectInstalledBrowserExecutable();
  let browser, launching, closed = false;
  const launch = () => launching ??= (async () => {
    try {
      return await playwright.chromium.launch({ headless: true,
        ...(executablePath ? { executablePath } : {}),
        args: ['--disable-background-networking', '--disable-component-update', '--no-first-run'] });
    } catch (error) {
      launching = undefined;
      if (error?.message?.includes("Executable doesn't exist")) return null;
      throw error;
    }
  })();
  const closeBrowser = async () => {
    if (closed) return; closed = true;
    const current = browser ?? (await launching?.catch(() => null));
    if (current) await current.close();
  };
  const getBrowser = async () => {
    browser ??= await launch();
    if (!browser) throw Object.assign(new Error('本机没有可用的 Chromium/Edge 或 Playwright 浏览器'), { code: 'TRIAL_BROWSER_UNAVAILABLE' });
    return browser;
  };
  const factory = ({ allowedOrigin, cookie }) => {
    // Per-session dispose closes only its context; the owner browser closes via factory.close().
    return createPlaywrightDriver({ allowedOrigin, getBrowser, cookie });
  };
  return Object.freeze(Object.assign(factory, { close: closeBrowser }));
}

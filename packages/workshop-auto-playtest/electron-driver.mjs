import { randomUUID } from 'node:crypto';
import { createTrialUrlGuard } from './guard.mjs';

export function createElectronTrialDriver({ BrowserWindowClass, allowedOrigin, width = 1280, height = 900 }) {
  if (typeof BrowserWindowClass !== 'function') throw new TypeError('请注入 Electron BrowserWindowClass');
  let guard = createTrialUrlGuard({ allowedOrigin });
  let window, disposed = false, navigationError;
  const messages = [], listeners = [];
  const recordDenied = error => {
    navigationError = error;
    messages.push({ level: 'error', message: error.message, code: error.code });
  };
  const permitted = url => {
    try { guard.assert(url); return true; } catch (error) { recordDenied(error); return false; }
  };
  const listen = (target, event, handler) => { target.on(event, handler); listeners.push([target, event, handler]); };
  const ensureWindow = () => {
    if (disposed) throw Object.assign(new Error('试玩浏览器已关闭'), { code: 'TRIAL_CLOSED' });
    if (window && !window.isDestroyed()) return window;
    window = new BrowserWindowClass({ show: false, width, height,
      webPreferences: { sandbox: true, nodeIntegration: false, contextIsolation: true, webSecurity: true,
        partition: `trial-${randomUUID()}` } });
    const wc = window.webContents;
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    listen(wc, 'will-navigate', (event, url) => { if (!permitted(url)) event.preventDefault(); });
    listen(wc, 'will-redirect', (event, url) => { if (!permitted(url)) event.preventDefault(); });
    listen(wc, 'will-frame-navigate', event => {
      if (event.isMainFrame === false && ['about:blank', 'about:srcdoc'].includes(event.url)) return;
      if (!permitted(event.url)) event.preventDefault();
    });
    listen(wc, 'console-message', (_event, levelOrDetails, message, line, sourceId) => {
      messages.push(typeof levelOrDetails === 'object'
        ? { level: levelOrDetails.level, message: levelOrDetails.message, line: levelOrDetails.lineNumber, sourceId: levelOrDetails.sourceId }
        : { level: levelOrDetails, message, line, sourceId });
    });
    listen(wc.session, 'will-download', event => { event.preventDefault(); });
    wc.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    wc.session.setPermissionCheckHandler(() => false);
    wc.session.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, (details, callback) => {
      const inlineFrame = details.resourceType === 'subFrame' && ['about:blank', 'about:srcdoc'].includes(details.url);
      callback({ cancel: !inlineFrame && !permitted(details.url) });
    });
    return window;
  };
  const contents = () => {
    if (!window || window.isDestroyed() || disposed) throw Object.assign(new Error('请先打开隔离试玩页'), { code: 'TRIAL_NOT_OPEN' });
    if (navigationError) { const error = navigationError; navigationError = undefined; throw error; }
    guard.assert(window.webContents.getURL());
    return window.webContents;
  };
  return Object.freeze({
    setUrlGuard(value) {
      // 同一驱动不允许扩大创建时授权的 origin。
      if (value.allowedOrigin !== guard.allowedOrigin) throw Object.assign(new Error('驱动与工具的授权 origin 不一致'), { code: 'TRIAL_URL_DENIED' });
      guard = value;
    },
    async open(url) {
      guard.assert(url);
      navigationError = undefined; messages.length = 0;
      const target = ensureWindow();
      try { await target.loadURL(url); } catch (error) { throw navigationError ?? error; }
      return { url: contents().getURL() };
    },
    getUrl() { return contents().getURL(); },
    async evaluate(script, { userGesture = false } = {}) {
      const value = await contents().executeJavaScript(script, userGesture);
      contents();
      return value;
    },
    async capturePage() {
      const image = await contents().capturePage();
      return image.toPNG();
    },
    getConsoleMessages() { return messages.map(row => ({ ...row })); },
    async dispose() {
      if (disposed) return;
      disposed = true;
      for (const [target, event, handler] of listeners.splice(0)) target.removeListener(event, handler);
      if (window && !window.isDestroyed()) {
        try {
          const session = window.webContents.session;
          session.webRequest.onBeforeRequest(null);
          session.setPermissionRequestHandler(null);
          session.setPermissionCheckHandler(null);
        } finally { window.destroy(); }
      }
      window = undefined;
    },
  });
}

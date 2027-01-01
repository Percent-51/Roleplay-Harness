import clientStyles from './styles.css';
import readingSurface from '../runtime-shell/reading-surface.css';
import { DEFAULT_READING_THEME } from '../runtime-shell/reading-surface.mjs';
import shellHtml from './shell-body.html';
import { createV17ApiBridge } from '../v17-desktop-ui/api-bridge.mjs';
import { createV27InitialData } from './data.mjs';
import { brandAsset, inlineBrandHtml, SPLASH_BACKDROPS } from './brand-assets.mjs';
import { initV27MobileApp } from './app.mjs';

const stylesText = clientStyles + '\n' + readingSurface;
const mounts = new WeakMap();

function publishStartupStateOnce(doc, win, nextState) {
  if (nextState !== 'ready' && nextState !== 'failed') return false;
  if (!doc?.documentElement || !win) return false;
  try {
    if (win.top && win.top !== win) return false;
  } catch {
    return false;
  }
  if (doc.documentElement.dataset.rphStartupState) return false;
  doc.documentElement.dataset.rphStartupState = nextState;
  try {
    const EventCtor = typeof win.Event === 'function' ? win.Event : Event;
    win.dispatchEvent(new EventCtor('rph:startup-state'));
  } catch {}
  return true;
}

export async function mountRph02Client(container, bootstrap = {}, props = {}) {
  const fallbackDoc = typeof document !== 'undefined' ? document : null;
  const root = container || fallbackDoc?.getElementById?.('rph-02-root') || fallbackDoc?.body || null;
  const doc = root?.ownerDocument || fallbackDoc;
  const win = doc?.defaultView || (typeof window !== 'undefined' ? window : null);
  const hostMode = Boolean(bootstrap?.instanceId || win?.__RPH_02_BOOTSTRAP__);
  if (!root || !doc) {
    if (hostMode) publishStartupStateOnce(doc, win, 'failed');
    throw new TypeError('mountRph02Client requires a valid DOM container element');
  }
  if (mounts.has(root)) return mounts.get(root);
  const mount = (async () => {
    let dismissSplash = null;
    let unmounted = false;
    let api;
    let app;
    try {
      let previousTheme = null;
      try { previousTheme = JSON.parse(doc.defaultView?.localStorage?.getItem('rph:last-theme') || 'null'); } catch {}
      doc.documentElement.dataset.theme = previousTheme?.theme || DEFAULT_READING_THEME;
      if (previousTheme?.mode) doc.documentElement.dataset.themeMode = previousTheme.mode;
      if (previousTheme?.backgroundColor) doc.documentElement.style.backgroundColor = previousTheme.backgroundColor;

      let style = doc.getElementById('rph-v27-mobile-styles');
      if (!style) {
        style = doc.createElement('style');
        style.id = 'rph-v27-mobile-styles';
        doc.head.appendChild(style);
      }
      style.textContent = stylesText;
      let viewport = doc.querySelector('meta[name="viewport"]');
      if (!viewport) {
        viewport = doc.createElement('meta');
        viewport.name = 'viewport';
        doc.head.appendChild(viewport);
      }
      viewport.content = 'width=device-width, initial-scale=1, viewport-fit=cover';
      let favicon = doc.querySelector('link[rel="icon"]');
      if (!favicon) {
        favicon = doc.createElement('link');
        favicon.rel = 'icon';
        doc.head.appendChild(favicon);
      }
      favicon.href = brandAsset('assets/brand/rph-seal-pearl-navy-64.png');
      root.innerHTML = inlineBrandHtml(shellHtml);
      const splashShell = root.querySelector('#phone-shell') || root;
      const splashMode = (doc.documentElement.getAttribute('data-theme-mode') || 'light').toLowerCase() === 'dark' ? 'dark' : 'light';
      let lastCover = '';
      try { lastCover = String(doc.defaultView?.localStorage?.getItem('rph:last-cover') || '').trim(); } catch {}
      const backdropUrl = lastCover || SPLASH_BACKDROPS[splashMode] || '';
      const splash = doc.createElement('div');
      splash.className = `m-boot-splash is-${splashMode}`;
      splash.setAttribute('aria-hidden', 'true');
      splash.innerHTML = `
        <div class="m-boot-backdrop" ${backdropUrl ? `style="background-image:url('${backdropUrl.replace(/'/g, "%27")}');"` : ''}></div>
        <div class="m-boot-sheen" aria-hidden="true"></div>
        <div class="m-boot-splash-core">
          <div class="m-boot-logo-frame"><img class="m-boot-logo-img" src="${brandAsset('assets/brand/rph-seal-pearl-navy-256.png')}" width="96" height="96" alt=""></div>
          <span class="m-boot-brand-title">Roleplay Harness</span>
          <span class="m-boot-stage-text" hidden>正在载入作品库…</span>
        </div>
        <div class="m-boot-skeleton" aria-hidden="true">
          <div class="m-skel-head"><span class="m-skel-bar is-lg"></span></div>
          <div class="m-skel-list">
            <div class="m-skel-row"><span class="m-skel-thumb"></span><div class="m-skel-lines"><span class="m-skel-bar"></span><span class="m-skel-bar is-sm"></span></div></div>
            <div class="m-skel-row"><span class="m-skel-thumb"></span><div class="m-skel-lines"><span class="m-skel-bar"></span><span class="m-skel-bar is-sm"></span></div></div>
            <div class="m-skel-row"><span class="m-skel-thumb"></span><div class="m-skel-lines"><span class="m-skel-bar"></span><span class="m-skel-bar is-sm"></span></div></div>
            <div class="m-skel-row"><span class="m-skel-thumb"></span><div class="m-skel-lines"><span class="m-skel-bar"></span><span class="m-skel-bar is-sm"></span></div></div>
          </div>
        </div>
      `;
      splashShell.appendChild(splash);
      const stageEl = splash.querySelector('.m-boot-stage-text');
      const onStage = (ev) => {
        const label = ev?.detail?.label;
        if (stageEl && label) stageEl.textContent = label;
      };
      doc.defaultView?.addEventListener?.('rph:startup-stage', onStage);
      const skelTimer = setTimeout(() => {
        if (!splash.dataset.done) splash.classList.add('is-skeleton');
      }, 400);
      const stageTimer = setTimeout(() => {
        if (!splash.dataset.done && stageEl) stageEl.hidden = false;
      }, 1500);
      dismissSplash = (immediate = false) => {
        if (splash.dataset.done) {
          if (immediate && splash.isConnected) splash.remove();
          return;
        }
        splash.dataset.done = '1';
        clearTimeout(skelTimer);
        clearTimeout(stageTimer);
        doc.defaultView?.removeEventListener?.('rph:startup-stage', onStage);
        if (immediate) {
          splash.remove();
          return;
        }
        splash.classList.add('is-fading');
        setTimeout(() => splash.remove(), 260);
      };
      api = createV17ApiBridge(bootstrap, props);
      app = await initV27MobileApp({ root, bootstrap, api, data: createV27InitialData({ hostMode }) });
    } catch (error) {
      dismissSplash?.(true);
      if (hostMode) publishStartupStateOnce(doc, win, 'failed');
      throw error;
    }
    dismissSplash?.(true);
    if (hostMode) {
      const hasBlockingOverlay = Boolean(root.querySelector?.('.m-boot-splash'));
      const ready = Boolean(
        !unmounted
        && app.state?.host?.initialLoadReady === true
        && !app.state?.host?.safeModeActive
        && !app.state?.host?.maintenanceActive
        && !hasBlockingOverlay
      );
      publishStartupStateOnce(doc, win, ready ? 'ready' : 'failed');
    }
    return {
      api,
      state: app.state,
      unmount() {
        unmounted = true;
        dismissSplash?.(true);
        if (hostMode) publishStartupStateOnce(doc, win, 'failed');
        app.unmount?.();
        root.innerHTML = '';
        mounts.delete(root);
      }
    };
  })();
  mounts.set(root, mount);
  try { return await mount; }
  catch (error) { mounts.delete(root); throw error; }
}

export { createV17ApiBridge, initV27MobileApp };

if (typeof window !== 'undefined' && window.__RPH_02_BOOTSTRAP__) {
  const boot = () => {
    window.RPH02MobileReady = mountRph02Client(
      document.getElementById('rph-02-root') || document.body,
      window.__RPH_02_BOOTSTRAP__
    );
    window.RPH02MobileReady.catch(error => {
      const root = document.getElementById('rph-02-root') || document.body;
      root.textContent = `${error.code || 'RPH_02_MOBILE_BOOT'}: ${error.message}`;
      console.error(error);
    });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
  else boot();
}

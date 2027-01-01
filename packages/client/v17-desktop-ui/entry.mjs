// Single-file IIFE entry for Desktop 0.2 v17 UI (globalName: "RPH02").
// Injects v17 styles and shell DOM, initializes real backend API bridge and application.

import clientStyles from './styles.css';
import readingSurface from '../runtime-shell/reading-surface.css';
import { DEFAULT_READING_THEME } from '../runtime-shell/reading-surface.mjs';
import bodyHtml from "./shell-body.html";
import { BRAND_BADGE_SVG, SPLASH_BACKDROPS } from "./defaults.mjs";
import { SIDEBAR_BRAND_LOGO_DATA_URL } from "./sidebar-brand-asset.mjs";
import { createV17ApiBridge } from "./api-bridge.mjs";
import { initV17DesktopApp } from "./app.mjs";
import { installSidebarOrder } from "./sidebar-order.mjs";

const stylesText = clientStyles + '\n' + readingSurface;
const STYLE_ID = "rph-v17-styles";

function mountBootSplash(container) {
  if (typeof document === "undefined") return () => {};
  const mode = (document.documentElement.getAttribute("data-theme-mode") || "light").toLowerCase() === "dark" ? "dark" : "light";
  let lastCover = "";
  try { lastCover = String(localStorage.getItem("rph:last-cover") || "").trim(); } catch {}
  const backdropUrl = lastCover || SPLASH_BACKDROPS[mode] || "";
  const splash = document.createElement("div");
  splash.className = `rph-boot-splash is-${mode}`;
  splash.setAttribute("aria-hidden", "true");
  splash.innerHTML = `
    <div class="rph-boot-backdrop" ${backdropUrl ? `style="background-image:url('${backdropUrl.replace(/'/g, "%27")}');"` : ""}></div>
    <div class="rph-boot-sheen" aria-hidden="true"></div>
    <div class="rph-boot-splash-core">
      <div class="rph-boot-logo-frame"><img class="rph-boot-logo-img" src="${BRAND_BADGE_SVG}" width="96" height="96" alt=""></div>
      <span class="rph-boot-brand-title">Roleplay Harness</span>
      <span class="rph-boot-stage-text" hidden>正在载入作品库…</span>
    </div>
    <div class="rph-boot-skeleton" aria-hidden="true">
      <div class="rph-skel-rail">
        <span class="rph-skel-bar is-lg"></span>
        <span class="rph-skel-bar"></span>
        <span class="rph-skel-bar"></span>
        <span class="rph-skel-bar is-sm"></span>
      </div>
      <div class="rph-skel-main">
        <div class="rph-skel-head"><span class="rph-skel-bar is-lg"></span></div>
        <div class="rph-skel-grid">
          <span class="rph-skel-card"></span>
          <span class="rph-skel-card"></span>
          <span class="rph-skel-card"></span>
          <span class="rph-skel-card"></span>
        </div>
      </div>
    </div>
  `;
  container.appendChild(splash);
  const stageEl = splash.querySelector(".rph-boot-stage-text");
  const onStage = (ev) => {
    const label = ev?.detail?.label;
    if (stageEl && label) stageEl.textContent = label;
  };
  if (typeof window !== "undefined") window.addEventListener("rph:startup-stage", onStage);
  const skelTimer = setTimeout(() => {
    if (!done) splash.classList.add("is-skeleton");
  }, 400);
  const stageTimer = setTimeout(() => {
    if (!done && stageEl) stageEl.hidden = false;
  }, 1500);
  let done = false;
  const dismiss = (immediate = false) => {
    if (done) {
      if (immediate && splash.isConnected) splash.remove();
      return;
    }
    done = true;
    clearTimeout(skelTimer);
    clearTimeout(stageTimer);
    if (typeof window !== "undefined") window.removeEventListener("rph:startup-stage", onStage);
    if (immediate) {
      splash.remove();
      return;
    }
    splash.classList.add("is-fading");
    setTimeout(() => splash.remove(), 260);
  };
  return dismiss;
}

function publishStartupStateOnce(doc, win, nextState) {
  if (nextState !== "ready" && nextState !== "failed") return false;
  if (!doc?.documentElement || !win) return false;
  try {
    if (win.top && win.top !== win) return false;
  } catch {
    return false;
  }
  if (doc.documentElement.dataset.rphStartupState) return false;
  doc.documentElement.dataset.rphStartupState = nextState;
  try {
    const EventCtor = typeof win.Event === "function" ? win.Event : Event;
    win.dispatchEvent(new EventCtor("rph:startup-state"));
  } catch {}
  return true;
}

export async function mountRph02Client(container, bootstrap = {}, props = {}) {
  const doc = container?.ownerDocument || (typeof document !== "undefined" ? document : null);
  const win = doc?.defaultView || (typeof window !== "undefined" ? window : null);
  const isFormalHost = Boolean(bootstrap?.instanceId || win?.__RPH_02_BOOTSTRAP__);
  let dismissSplash = null;
  let removeSidebarOrder;
  let unmounted = false;
  let api;
  let app;

  try {
    if (!container || typeof container !== "object") {
      throw new TypeError("mountRph02Client requires a valid DOM container element");
    }

    if (typeof document !== "undefined") {
      let styleEl = document.getElementById(STYLE_ID);
      if (!styleEl) {
        styleEl = document.createElement("style");
        styleEl.id = STYLE_ID;
        document.head.appendChild(styleEl);
      }
      if (styleEl.textContent !== stylesText) {
        styleEl.textContent = stylesText;
      }
      let previousTheme = null;
      try { previousTheme = JSON.parse(localStorage.getItem('rph:last-theme') || 'null'); } catch {}
      if (previousTheme?.theme) document.documentElement.dataset.theme = previousTheme.theme;
      if (previousTheme?.mode) document.documentElement.dataset.themeMode = previousTheme.mode;
      if (previousTheme?.backgroundColor) document.documentElement.style.backgroundColor = previousTheme.backgroundColor;
      if (!document.documentElement.getAttribute("data-theme")) {
        document.documentElement.setAttribute("data-theme", DEFAULT_READING_THEME);
        document.documentElement.setAttribute("data-theme-mode", "light");
      }
      let favicon = document.querySelector('link[rel="icon"]');
      if (!favicon) {
        favicon = document.createElement("link");
        favicon.rel = "icon";
        document.head.appendChild(favicon);
      }
      favicon.href = BRAND_BADGE_SVG;
    }

    container.innerHTML = bodyHtml;
    removeSidebarOrder = installSidebarOrder(container);
    const brandImgs = container.querySelectorAll("#brand-mascot-badge img.brand-rph-img");
    brandImgs.forEach((imgEl) => { imgEl.src = SIDEBAR_BRAND_LOGO_DATA_URL; });
    dismissSplash = mountBootSplash(container);

    api = createV17ApiBridge(bootstrap, props);
    app = await initV17DesktopApp({ root: container, bootstrap, props, api });
  } catch (error) {
    removeSidebarOrder?.();
    dismissSplash?.(true);
    if (isFormalHost) publishStartupStateOnce(doc, win, "failed");
    throw error;
  }

  const finishStartup = (ok) => {
    dismissSplash?.(true);
    if (!isFormalHost) return;
    const hasBlockingOverlay = Boolean(container.querySelector?.(".rph-boot-splash"));
    const ready = Boolean(
      ok
      && !unmounted
      && app.state?.backendReady === true
      && Array.isArray(app.state?.cards)
      && !hasBlockingOverlay
    );
    publishStartupStateOnce(doc, win, ready ? "ready" : "failed");
  };

  if (app.initialHydrationPromise && typeof app.initialHydrationPromise.then === "function") {
    void app.initialHydrationPromise.then(
      (ok) => finishStartup(Boolean(ok)),
      () => finishStartup(false)
    );
  } else {
    finishStartup(false);
  }

  return {
    api,
    state: app.state,
    unmount() {
      unmounted = true;
      removeSidebarOrder?.();
      dismissSplash(true);
      if (isFormalHost) publishStartupStateOnce(doc, win, "failed");
      app.unmount?.();
      container.innerHTML = "";
    }
  };
}

export { createV17ApiBridge, initV17DesktopApp };

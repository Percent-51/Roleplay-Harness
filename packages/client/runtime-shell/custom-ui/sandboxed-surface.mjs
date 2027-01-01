import { DEFAULT_CARD_TYPES, DEFAULT_CARD_CSS, renderDefaultCard } from './default-cards.mjs';
import { memoryV2ScopeKey } from '../../../memory-service/v2/scope.mjs';
import { fields, freeze, required, uiError } from './protocol.mjs';
import { sanitizeDisplayHtml, safeDisplayCss, displayDocumentParts } from '../../../compatibility/play-display-regex.mjs';
import { staticDisplayInteractionRuntime, staticDisplayLayer } from '../static-display-host.mjs';
import { validLocalView } from '../../../compatibility/static-display-actions.mjs';

export const SURFACE_KINDS = Object.freeze(['inline_card', 'hud', 'panel_stage']);
const theme = {
  '--cu-surface': ['--bg-elevated', '#ffffff'], '--cu-text': ['--text-primary', '#182438'], '--cu-secondary': ['--text-secondary', '#435674'],
  '--cu-accent': ['--accent', '#2b7de9'], '--cu-soft': ['--accent-soft', 'rgba(43,125,233,.11)'], '--cu-hover': ['--bg-hover', '#dceafa'],
  '--cu-border': ['--border-subtle', 'rgba(56,114,184,.13)'], '--cu-radius': ['--radius-md', '14px'],
  '--cu-font': ['--font-ui', '"Microsoft YaHei UI","Segoe UI",system-ui,sans-serif'], '--cu-shadow': ['--shadow-card', '0 4px 18px rgba(43,102,186,.07)'],
};
const hostCss = `.cu-surface{width:100%;min-width:0;margin:12px 0;color:var(--text-primary,#182438);font:16px/1.5 var(--font-ui,system-ui);border:1px solid var(--border-subtle,#d9e5f2);border-radius:var(--radius-md,14px);background:var(--bg-panel,#fff);overflow:hidden}
.cu-surface-header,.cu-surface>summary{display:flex;align-items:center;gap:12px;padding:12px 16px;min-height:48px;list-style:none}.cu-surface h3{font:inherit;font-weight:600;margin:0;flex:1}.cu-surface>summary{cursor:pointer;font-weight:600}.cu-surface>summary::-webkit-details-marker{display:none}.cu-surface>summary::after{content:' ';width:8px;height:8px;border:solid currentColor;border-width:0 1.5px 1.5px 0;transform:rotate(45deg);margin-left:auto}.cu-surface[open]>summary::after{transform:rotate(225deg)}
.cu-surface iframe{display:block;border:0;width:100%;background:transparent}.cu-surface button{min-width:44px;min-height:44px;padding:8px 12px;border:1px solid var(--border-subtle,#d9e5f2);border-radius:10px;color:inherit;background:var(--bg-elevated,#fff);font:inherit;cursor:pointer}.cu-surface button:focus-visible,.cu-surface>summary:focus-visible{outline:2px solid var(--accent,#2b7de9);outline-offset:-3px}
dialog.cu-surface{padding:0;position:fixed;inset:auto 24px 24px auto;margin:0;width:min(560px,calc(100% - 48px));max-width:100%;max-height:calc(100% - 48px);overflow:auto;z-index:var(--custom-ui-layer,90);box-shadow:var(--shadow-card,0 4px 18px rgba(43,102,186,.07))}dialog.cu-surface[data-fullscreen=true]{inset:16px;margin:auto;width:calc(100% - 32px);height:calc(100% - 32px);max-width:none;max-height:none}dialog.cu-surface[data-fullscreen=true] iframe{height:calc(100% - 72px)!important}dialog.cu-surface::backdrop{background:var(--scrim,rgba(20,34,58,.36))}
@media(max-width:540px){.cu-surface-header,.cu-surface>summary{padding:8px 12px}dialog.cu-surface{inset:auto 8px 8px auto;width:calc(100% - 16px);max-height:calc(100% - 16px)}dialog.cu-surface[data-fullscreen=true]{inset:8px;width:calc(100% - 16px);height:calc(100% - 16px)}}`;
const random = win => {
  const bytes = new Uint8Array(16); win.crypto.getRandomValues(bytes); return [...bytes].map(value => value.toString(16).padStart(2, '0')).join('');
};
const encoded = value => JSON.stringify(value).replaceAll('<', '\\u003c').replaceAll('>', '\\u003e');

// A content box has intrinsic height; the iframe viewport is not its measurement source.
function observeContentHeight(notify) {
  const content = document.querySelector('[data-surface-content]');
  let frame = null, stopped = false, lastHeight = null;
  const measure = () => {
    frame = null; if (stopped || !content) return;
    // A skipped story floor can give its child a zero-width viewport. Measuring
    // wrapped text there produces one line per glyph; resize will remeasure it.
    if (!document.documentElement.clientWidth) return;
    const css = getComputedStyle(document.body);
    const outer = ['paddingTop', 'paddingBottom', 'borderTopWidth', 'borderBottomWidth', 'marginTop', 'marginBottom']
      .reduce((sum, key) => sum + (parseFloat(css[key]) || 0), 0);
    const natural = Math.ceil(Math.max(content.offsetHeight, content.scrollHeight) + outer);
    const height = Math.max(80, Math.min(24000, natural));
    // scrolling="no" on the parent iframe must not disable this scrollport.
    if (natural > 24000 && content.style.getPropertyValue('--rph-body-space') !== outer + 'px')
      content.style.setProperty('--rph-body-space', outer + 'px');
    if (natural > 24000 && !content.hasAttribute('data-rph-overflow')) {
      content.dataset.rphOverflow = 'true';
      content.tabIndex = 0; content.setAttribute('role', 'region');
      content.setAttribute('aria-label', '长面板，可在此上下滚动');
    } else if (natural <= 24000 && content.hasAttribute('data-rph-overflow')) {
      for (const attr of ['data-rph-overflow', 'tabindex', 'role', 'aria-label']) content.removeAttribute(attr);
    }
    if (height !== lastHeight && notify(height) !== false) lastHeight = height;
  };
  const schedule = () => {
    // A tall off-screen iframe may suspend rAF precisely while it needs to shrink.
    if (!stopped && frame === null) frame = setTimeout(measure, 16);
  };
  const watchImages = () => {
    if (!content) return;
    for (const img of content.querySelectorAll('img')) {
      if (img.dataset.rphResizeBound) continue;
      img.dataset.rphResizeBound = '1';
      if (!img.complete) img.addEventListener('load', schedule, { once: true });
    }
  };
  const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(schedule) : null;
  observer?.observe(content);
  const changes = new MutationObserver(() => { watchImages(); schedule(); }); changes.observe(content, { childList: true, subtree: true, characterData: true, attributes: true });
  watchImages();
  window.addEventListener('resize', schedule); window.addEventListener('load', schedule);
  const dispose = () => {
    stopped = true; observer?.disconnect(); changes.disconnect();
    window.removeEventListener('resize', schedule); window.removeEventListener('load', schedule);
    if (frame !== null) clearTimeout(frame);
    frame = null;
  };
  window.addEventListener('pagehide', dispose, { once: true }); schedule();
  return schedule;
}

const contentCss = 'html,body{height:auto;min-height:0;overflow-y:hidden} [data-surface-content]{display:flow-root;min-height:0;height:auto;margin:0} [data-surface-content][data-rph-overflow]{max-height:calc(24000px - var(--rph-body-space,0px));overflow-y:auto;scrollbar-gutter:stable}';
const viewportLockCss = 'html,body{height:100%;min-height:100%;margin:0;overflow:hidden} [data-surface-content]{height:100%;min-height:100%;margin:0}';

export function stabilizeIframeViewportUnits(css) {
  return String(css ?? '').replace(/(?<![\w-])(\d+(?:\.\d+)?)(?:d|s|l)?vh\b/gi, (_, n) =>
    `calc(${n} * var(--rph-vh, 7.2px))`);
}

function resolveViewportUnitPx(doc) {
  const inner = doc?.defaultView?.innerHeight;
  if (typeof inner === 'number' && Number.isFinite(inner) && inner >= 320 && inner <= 2400) {
    return (inner / 100).toFixed(2);
  }
  return '7.2';
}

export function resolveLockedViewportHeightPx(doc) {
  const inner = doc?.defaultView?.innerHeight;
  const base = Math.max(420, Math.min(1200, Math.round(parseFloat(resolveViewportUnitPx(doc)) * 78)));
  if (typeof inner === 'number' && Number.isFinite(inner) && inner >= 320 && inner <= 2400) {
    const cap = Math.max(240, Math.round(inner * 0.85));
    return Math.min(base, cap);
  }
  return base;
}

function stripNestedAtRules(css) {
  let out = '';
  let i = 0;
  const len = css.length;
  while (i < len) {
    if (css[i] === '@') {
      const start = i;
      while (i < len && css[i] !== '{' && css[i] !== ';') i++;
      if (i < len && css[i] === ';') { i++; continue; }
      if (i < len && css[i] === '{') {
        let depth = 1;
        i++;
        while (i < len && depth > 0) {
          if (css[i] === '{') depth++;
          else if (css[i] === '}') depth--;
          i++;
        }
        continue;
      }
      out += css.slice(start, i);
    } else {
      out += css[i++];
    }
  }
  return out;
}

// Only explicit root sizing/cropping or a fixed top-level container takes the viewport.
export function isViewportTakingSurface(html = '', css = '', { rootOnly = false } = {}) {
  const source = String(html ?? '').replace(/<!--[\s\S]*?-->|<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, '');
  const styles = [...source.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)].map(match => match[1]);
  const rawStylesheet = [...styles, String(css ?? '')].join('\n').replace(/\/\*[\s\S]*?\*\//g, '');
  const stylesheet = stripNestedAtRules(rawStylesheet);
  const rules = [...stylesheet.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(match => ({
    selectors: match[1].trim().split(',').map(selector => selector.trim()), declarations: match[2],
  }));
  const declarationsOf = text => Object.fromEntries([...text.matchAll(/(?:^|;)\s*([\w-]+)\s*:\s*([^;]+)(?=;|$)/g)]
    .map(match => [match[1].toLowerCase(), match[2].replace(/\s*!important\s*$/i, '').trim().toLowerCase()]));
  const attribute = (attrs, name) => new RegExp('(?:^|\\s)' + name + '\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\'|([^\\s>]+))', 'i').exec(attrs)?.slice(1).find(value => value !== undefined) ?? '';
  const matches = (selector, element) => {
    const simple = /^(html|body|[a-z][\w-]*)?((?:[.#][\w-]+)*)$/i.exec(selector);
    if (selector === ':root') return element.tag === 'html';
    if (!simple || !simple[0] || simple[1] && simple[1].toLowerCase() !== element.tag) return false;
    return [...simple[2].matchAll(/([.#])([\w-]+)/g)].every(([, prefix, value]) => prefix === '#'
      ? attribute(element.attrs, 'id') === value : attribute(element.attrs, 'class').split(/\s+/).includes(value));
  };
  const propertiesOf = element => {
    const props = {};
    for (const rule of rules) {
      if (rule.selectors.some(selector => matches(selector, element) || element.topLevel && matches(selector.replace(/^body\s*>\s*/i, ''), element)))
        Object.assign(props, declarationsOf(rule.declarations));
    }
    return Object.assign(props, declarationsOf(attribute(element.attrs, 'style')));
  };
  const fullHeight = value => /^(?:100%|100(?:d|s|l)?vh)$/.test(value ?? '');
  const isZero = value => /^0(?:px|%|em|rem|vh|vw)?$/.test(value ?? '');
  const isVisibleFixedViewport = props => {
    if (props.position !== 'fixed') return false;
    if (props.display === 'none' || props.visibility === 'hidden') return false;
    if (props.opacity !== undefined && Number(props.opacity) === 0) return false;
    if (props['pointer-events'] === 'none') return false;
    if (props['z-index'] !== undefined && Number(props['z-index']) < 0) return false;
    if (/^100(?:d|s|l)?vh$/.test(props.height ?? '')) return true;
    if (/^0(?:px)?(?:\s+0(?:px)?){0,3}$/.test(props.inset ?? '')) return true;
    if (isZero(props.top) && isZero(props.right) && isZero(props.bottom) && isZero(props.left)) return true;
    if (props.width === '100%' && props.height === '100%') return true;
    if (props.height === '100%' && isZero(props.top) && isZero(props.left)) return true;
    return false;
  };
  for (const tag of ['html', 'body']) {
    const root = new RegExp('<' + tag + '\\b([^>]*)>', 'i').exec(source);
    const props = propertiesOf({ tag, attrs: root?.[1] ?? '' });
    if (fullHeight(props.height) && (props.overflow === 'hidden' || props['overflow-y'] === 'hidden')) return true;
  }
  if (rootOnly) return false;
  const markup = source.replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, '');
  const body = /<body\b[^>]*>([\s\S]*?)(?:<\/body\s*>|$)/i.exec(markup)?.[1] ?? markup;
  let depth = 0;
  for (const match of body.matchAll(/<\/?([a-z][\w:-]*)\b([^>]*)>/gi)) {
    if (match[0][1] === '/') { depth = Math.max(0, depth - 1); continue; }
    const tag = match[1].toLowerCase();
    const hasHiddenAttr = /(?:^|\s)hidden(?:\s*=|\s|$)/i.test(match[2]);
    if (depth === 0 && !hasHiddenAttr) {
      const props = propertiesOf({ tag, attrs: match[2], topLevel: true });
      if (isVisibleFixedViewport(props)) return true;
    }
    if (!/^(?:area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/.test(tag) && !/\/\s*$/.test(match[2])) depth++;
  }
  return false;
}

function observeLockedViewportHeight(notify, height) {
  let sent = false;
  const report = () => { if (!sent && notify(height) !== false) sent = true; };
  report();
  return report;
}

export function resolveAuthorColorScheme(sourceHtml = '', hostThemeMode = 'light') {
  const hostMode = hostThemeMode === 'dark' ? 'dark' : 'light';
  if (hostMode !== 'dark') return 'light';
  const raw = String(sourceHtml ?? '');
  const metaMatch = /<meta\b[^>]*name\s*=\s*["']?color-scheme["']?[^>]*content\s*=\s*["']([^"']+)["']|<meta\b[^>]*content\s*=\s*["']([^"']+)["'][^>]*name\s*=\s*["']?color-scheme["']?/i.exec(raw);
  const declared = (metaMatch?.[1] ?? metaMatch?.[2] ?? '').toLowerCase();
  if (declared && /\blight\b/.test(declared) && !/\bdark\b/.test(declared)) return 'light';
  if (/(?:^|[;{]|\bstyle\s*=\s*["'])\s*color-scheme\s*:\s*(?:only\s+)?light\s*(?:!important)?\s*(?:;|}|["']|$)/i.test(raw) && !/color-scheme\s*:[^;{}]*\bdark\b/i.test(raw)) {
    return 'light';
  }
  return 'dark';
}

// Only these design tokens cross the document boundary. Never forward the
// host stylesheet, artwork, or token values containing resource references.
export function panelThemeVariables(doc, mode, target = doc?.documentElement) {
  if (!target || !doc.defaultView?.getComputedStyle) return {};
  const hostMode = doc.documentElement.dataset.themeMode;
  if (hostMode && hostMode !== mode) return {};
  const computed = doc.defaultView.getComputedStyle(target), vars = {};
  for (const [key, [source]] of Object.entries(theme)) {
    const value = computed.getPropertyValue(source).trim();
    if (value && value.length <= 256 && !/[;{}<>@\\\x00-\x1f]|\/\*/.test(value) &&
        !value.replace(/\b(?:rgba?|hsla?|oklch|color-mix)\(/gi, '').includes('(')) vars[key] = value;
  }
  return vars;
}

// The app's mode-only broadcast cannot distinguish two daylight palettes,
// and native webviews have no contentWindow. Use the existing lease if present.
export function watchPanelTheme(frame, send = packet => frame.contentWindow?.postMessage(packet, '*')) {
  const doc = frame.ownerDocument, root = doc.documentElement;
  const update = mode => {
    if (!frame.isConnected || !['dark', 'light'].includes(mode)) return;
    const themeMode = frame.dataset.colorSchemeLock === 'light' ? 'light' : mode;
    frame.style.colorScheme = themeMode;
    send({ type: 'rph:theme-mode', themeMode, themeVars: panelThemeVariables(doc, themeMode) });
  };
  const observer = new doc.defaultView.MutationObserver(() => update(root.dataset.themeMode));
  observer.observe(root, { attributes: true, attributeFilter: ['data-theme', 'data-theme-mode'] });
  return { update, close: () => observer.disconnect() };
}

export function iframeBaseThemeCss(themeMode = 'light', doc, target) {
  const dark = themeMode === 'dark';
  const vars = { ...Object.fromEntries(Object.entries(theme).map(([key, [, value]]) => [key, value])),
    '--cu-text': '#1c2432', '--cu-secondary': '#5a677a', '--cu-surface': '#f8fafc',
    ...(dark && { '--cu-text': '#eaf6ff', '--cu-secondary': '#9eb4cc', '--cu-surface': '#18232e',
      '--cu-accent': '#98cdeb', '--cu-border': 'rgba(148,184,224,.22)', '--cu-soft': 'rgba(148,184,224,.14)', '--cu-hover': '#273746' }),
    ...panelThemeVariables(doc, themeMode, target) };
  const tokens = Object.entries(vars).map(([key, value]) => key + ':' + value).join(';');
  return ':where(:root){color-scheme:' + (dark ? 'dark' : 'light') + ';' + tokens + ';--cu-muted:var(--cu-secondary);--cu-bg:var(--cu-surface);color:var(--cu-text);background-color:var(--cu-bg);font-family:var(--cu-font)}' +
    ':where(html,body){margin:0;padding:0;max-width:100%;overflow-x:hidden}' +
    ':where(*){scrollbar-width:thin;scrollbar-color:var(--cu-border) transparent}' +
    '::-webkit-scrollbar{width:6px;height:6px}::-webkit-scrollbar-thumb{background:var(--cu-border);border-radius:999px}';
}

// Serialized into an opaque guest. Only change the host's low-priority layer;
// author selectors and inline declarations keep their cascade and specificity.
export function iframeThemeHotUpdateRuntime(darkCss, lightCss) {
  const host = parent, root = document.documentElement;
  const lockedLight = root.dataset.colorSchemeLock === 'light';
  const style = document.querySelector('style[data-host-theme]');
  let appliedScheme;
  const adaptContrast = () => {
    if (!document.body || !style?.sheet) return;
    const rule = style.sheet.cssRules[0]?.style;
    if (!rule) return;
    // Only adjust the default ink or paper if the author supplied one side.
    const brightness = color => {
      const parts = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(color);
      return parts && (0.2126 * parts[1] + 0.7152 * parts[2] + 0.0722 * parts[3]);
    };
    const body = getComputedStyle(document.body), page = getComputedStyle(root);
    // A translucent host token was designed for an opaque app shell. Make
    // only our own backing solid; an author's background still takes priority.
    const translucent = /^rgba\((\d+, \d+, \d+), [\d.]+\)$/.exec(page.backgroundColor);
    if (translucent) rule.setProperty('--cu-bg', `rgb(${translucent[1]})`);
    const ink = brightness(body.color), paper = brightness(body.backgroundColor) ?? brightness(page.backgroundColor);
    if (ink == null || paper == null || Math.abs(ink - paper) >= 105) return;
    if (body.color === page.color && brightness(body.backgroundColor) != null) {
      rule.setProperty('--cu-text', paper > 140 ? '#1c2432' : '#eaf6ff');
    } else if (brightness(body.backgroundColor) == null) {
      rule.setProperty('--cu-bg', ink < 140 ? '#f8fafc' : '#18232e');
      // An explicit html background wins over our backing. In that case only
      // change inherited ink, never the author's own color declaration.
      if (brightness(page.backgroundColor) === paper && body.color === page.color)
        rule.setProperty('--cu-text', paper > 140 ? '#1c2432' : '#eaf6ff');
    }
  };
  adaptContrast();
  window.addEventListener('message', event => {
    if (event.source !== host) return;
    const data = event.data;
    if (data?.type === 'rph:panel-pagehide') { window.dispatchEvent(new Event('pagehide')); return; }
    if (data?.type === 'rph:viewport-vh' && typeof data.vhPx === 'string' && /^\d+(?:\.\d+)?$/.test(data.vhPx)) {
      root.style.setProperty('--rph-vh', `${data.vhPx}px`);
      return;
    }
    if (data?.type !== 'rph:theme-mode' || !['light', 'dark'].includes(data.themeMode)) return;
    const mode = lockedLight ? 'light' : data.themeMode;
    const meta = document.querySelector('meta[name="color-scheme"]');
    if (meta) meta.setAttribute('content', mode);
    if (style) {
      const swap = style.getAttribute?.('data-host-theme') !== mode;
      style.setAttribute('data-host-theme', mode);
      if (swap || data.themeVars) style.textContent = mode === 'dark' ? darkCss : lightCss;
      if (mode === data.themeMode && data.themeVars) {
        const rule = style.sheet?.cssRules[0]?.style;
        for (const key of ['text', 'secondary', 'surface', 'border', 'accent', 'soft', 'hover', 'radius', 'font', 'shadow']) {
          const name = '--cu-' + key, value = data.themeVars[name];
          if (typeof value === 'string' && value.trim() && value.length <= 256 && !/[;{}<>@\\\x00-\x1f]|\/\*/.test(value) &&
              !value.replace(/\b(?:rgba?|hsla?|oklch|color-mix)\(/gi, '').includes('(')) rule?.setProperty(name, value);
        }
      }
      adaptContrast();
    }
    if (appliedScheme && root.style.colorScheme === appliedScheme) root.style.removeProperty('color-scheme');
    if (!style?.sheet || !root.style.colorScheme && getComputedStyle(root).colorScheme === mode) {
      root.style.colorScheme = mode; appliedScheme = mode;
    }
  });
}

// Executed only inside the opaque iframe. It receives public snapshots and a per-surface channel, not a host object.
function childRuntime(sessionId, token, renderer, defaultType, actions, sizeContent) {
  let port, state = Object.freeze({ revision: null, values: Object.freeze({}) }), sequence = 0;
  const listeners = new Set(), requests = new Map();
  const freeze = value => { if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); } return value; };
  const resize = sizeContent(height => { if (!port) return false; port.postMessage({ type: 'resize', height }); });
  const emit = snapshot => {
    state = freeze(snapshot); for (const listener of listeners) { try { listener(state); } catch { /* One author widget cannot block another. */ } } resize();
  };
  const api = Object.freeze({
    getState: () => state,
    subscribe(listener) { listeners.add(listener); listener(state); return () => listeners.delete(listener); },
    invoke(actionId, payload = {}) {
      if (!port || state.revision === null) return Promise.reject(new Error('当前状态尚未连接'));
      if (!actions.includes(actionId)) return Promise.reject(new Error('当前表面未声明此动作'));
      const requestId = `${sessionId}:${++sequence}`;
      return new Promise((resolve, reject) => {
        requests.set(requestId, { resolve, reject });
        try { port.postMessage({ type: 'action', actionId, payload, requestId, expectedRevision: state.revision }); }
        catch (error) { requests.delete(requestId); reject(error); }
      });
    },
  });
  Object.defineProperty(window, 'RPH_UI', { value: api, writable: false, configurable: false });
  window.addEventListener('load', () => {
    // The original document owns this port. A navigated document never receives a new capability from the host.
    const channel = new MessageChannel(); port = channel.port1;
    port.onmessage = ({ data }) => {
      if (data.type === 'state') emit(data.snapshot);
      else if (data.type === 'state-update') {
        if (state.revision !== data.update.baseRevision) { port.postMessage({ type: 'state-request' }); return; }
        const values = { ...state.values, ...data.update.set }; for (const key of data.update.remove) delete values[key];
        emit({ ...state, revision: data.update.revision, values });
      } else if (data.type === 'action-result') {
        const pending = requests.get(data.requestId); if (!pending) return; requests.delete(data.requestId);
        if (data.ok) pending.resolve(data.result); else pending.reject(Object.assign(new Error(data.error.message), data.error));
      }
    };
    port.start(); parent.postMessage({ type: 'rph.custom-ui.connect', sessionId, token }, '*', [channel.port2]);
    port.postMessage({ type: 'ready' }); resize();
  });
  if (renderer && defaultType) {
    const actionState = {};
    const render = () => {
      const root = document.querySelector('[data-default-root]');
      root.replaceChildren(renderer(document, defaultType, state.values, { actions, onAction: api.invoke, actionState, onActionStateChange: render }));
    };
    api.subscribe(render);
  }
  window.addEventListener('pagehide', () => {
    port?.close(); port = undefined;
    for (const pending of requests.values()) pending.reject(Object.assign(new Error('界面已离开，请核对原动作结果'), { unknown: true })); requests.clear();
  });
}

export function buildSandboxDocument({ document: doc, declaration, nonce, sessionId, token, themeCss = '', themeMode = 'light', themeTarget, authorSource = (declaration.html ?? '') + '\n' + (declaration.css ?? '') }) {
  if (displayDocumentParts(declaration.html ?? '')) {
    const safe = sanitizeDisplayHtml(declaration.html), parts = displayDocumentParts(safe.html);
    if (safe.removed.length) throw Object.assign(uiError('CUSTOM_UI_DOCUMENT_UNSAFE', '完整文档包含被拦截内容'),
      { diagnostics: safe.diagnostics, original: declaration.html });
    const bodyDocument = buildSandboxDocument({ document: doc, declaration: { ...declaration, html: parts.body,
      css: [safe.css, declaration.css ?? ''].filter(Boolean).join('\n') }, nonce, sessionId, token, themeCss, themeMode, themeTarget, authorSource });
    return bodyDocument.replace('<html', `<html${parts.htmlAttributes}`).replace('</head>', `${parts.head}</head>`)
      .replace('<body>', `<body${parts.bodyAttributes}>`);
  }
  const template = doc.createElement('template'); template.innerHTML = declaration.html ?? '';
  for (const script of template.content.querySelectorAll('script')) {
    if (script.hasAttribute('src')) throw uiError('CUSTOM_UI_EXTERNAL_SCRIPT', '请把依赖打包进作品脚本，不加载外部 script');
    // HTML is not an author-script declaration, even if it carries a nonce attribute.
    script.removeAttribute('nonce');
  }
  const csp = `default-src 'none'; script-src 'nonce-${nonce}'; script-src-attr 'none'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; connect-src 'none'; frame-src 'none'; object-src 'none'; worker-src 'none'; base-uri 'none'; form-action 'none'`;
  const viewportLocked = isViewportTakingSurface(authorSource, declaration.css);
  const lockedPx = viewportLocked ? resolveLockedViewportHeightPx(doc) : null;
  const sizeContent = viewportLocked ? `notify=>(${observeLockedViewportHeight.toString()})(notify,${lockedPx})` : observeContentHeight.toString();
  const runtime = `(${childRuntime.toString()})(${encoded(sessionId)},${encoded(token)},${declaration.defaultCard ? renderDefaultCard.toString() : 'null'},${encoded(declaration.defaultCard ?? null)},${encoded(declaration.actions)},${sizeContent});(${iframeThemeHotUpdateRuntime.toString()})(${encoded(iframeBaseThemeCss('dark'))},${encoded(iframeBaseThemeCss('light'))});`;
  const author = (declaration.script ?? '').replaceAll(/<\/script/gi, '<\\/script');
  const vhPx = viewportLocked ? (lockedPx / 100).toFixed(2) : resolveViewportUnitPx(doc);
  const stableAuthorCss = stabilizeIframeViewportUnits((declaration.css ?? '').replaceAll(/<\/style/gi, '<\\/style'));
  const resolvedMode = resolveAuthorColorScheme(authorSource, themeMode);
  const schemeLock = resolveAuthorColorScheme(authorSource, 'dark') === 'light' ? ' data-color-scheme-lock="light"' : '';
  return `<!doctype html><html${schemeLock}${viewportLocked ? ' data-rph-viewport-lock="true"' : ''}><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="${resolvedMode}"><style data-host-theme="${resolvedMode}">${iframeBaseThemeCss(resolvedMode, doc, themeTarget)}</style><style>:root{--rph-vh:${vhPx}px;${themeCss}}${DEFAULT_CARD_CSS}\nbody{color:inherit}\n${stableAuthorCss}\n${viewportLocked ? viewportLockCss : contentCss}</style></head><body><div data-surface-content>${declaration.defaultCard ? '<main data-default-root></main>' : template.innerHTML}</div><script nonce="${nonce}">${runtime}</script><script nonce="${nonce}">${author}</script></body></html>`;
}

// Runs only inside the static frame. Never dispatch a host action or interpret author code.
function bindLocalViews(valid) {
  const attr = 'data-rph-local-view';
  const direct = (parent, name) => Array.from(parent.children).filter(n => n.classList.contains(name));
  const blocked = '[disabled],[aria-disabled="true"],[data-display-action],[data-prompt],[data-slash],a,label,form';
  const button = node => node.localName === 'button' && node.type === 'button' && !node.closest(blocked) && !node.children.length;
  const root = document.querySelector('[data-surface-content]');
  const idTabAttrForbidden = ['onclick', 'role', 'tabindex', 'disabled', 'aria-disabled', 'data-action', 'data-command', 'data-display-action', 'data-prompt', 'data-slash'];
  const hasForbiddenIdTabAttr = el => idTabAttrForbidden.some(name => el.hasAttribute(name)) ||
    Array.from(el.attributes || []).some(a => a.name.toLowerCase().startsWith('on'));
  const isPureIdTabLabel = node => {
    for (const child of node.childNodes) {
      if (child.nodeType === 3) continue;
      if (child.nodeType === 1 && child.localName === 'span' && !child.hasAttribute(attr) &&
          !child.matches(blocked) && !hasForbiddenIdTabAttr(child) && isPureIdTabLabel(child)) continue;
      return false;
    }
    return true;
  };
  const sameIdSet = (a, b) => {
    if (a.size !== b.size) return false;
    for (const id of a) if (!b.has(id)) return false;
    return true;
  };
  const allIdElements = Array.from(document.querySelectorAll('[id]'));
  const idTabNavs = new Set();
  for (const el of root.querySelectorAll('[data-rph-local-view]')) {
    const plan = el.getAttribute(attr);
    if (typeof plan === 'string' && plan.startsWith('id-tab ') && el.parentElement) {
      idTabNavs.add(el.parentElement);
    }
  }
  const paneRefCounts = new Map();
  const idTabCandidates = [];
  for (const nav of idTabNavs) {
    const tabs = Array.from(nav.children);
    const groupIds = new Set();
    let groupValid = nav.localName === 'div' && !nav.hasAttribute(attr) && !nav.closest(blocked) && tabs.length >= 2;
    const parent = nav.parentElement;
    if (groupValid && (!parent || !(parent === root || (parent.localName === 'div' && root.contains(parent))) || parent.closest(blocked))) {
      groupValid = false;
    }
    const parsed = [];
    let activeClass = '';
    const selectedIds = new Set();
    let expectedSet = null;
    for (let i = 0; i < tabs.length; i += 1) {
      const tab = tabs[i];
      const plan = tab.getAttribute(attr);
      if (typeof plan === 'string' && plan.startsWith('id-tab ') && valid(plan)) {
        const parts = plan.split(' ');
        for (let j = 3; j < parts.length; j += 1) groupIds.add(parts[j]);
      }
      if (!groupValid) continue;
      if (tab.localName !== 'div' || tab.matches(blocked) || tab.closest(blocked) || hasForbiddenIdTabAttr(tab) ||
          !isPureIdTabLabel(tab) || !valid(plan)) {
        groupValid = false;
        continue;
      }
      const [kind, cls, indexStr, selectedId, ...otherIds] = plan.split(' ');
      const ids = [selectedId, ...otherIds];
      const idSet = new Set(ids);
      if (kind !== 'id-tab' || Number(indexStr) !== i || ids.length !== tabs.length || selectedIds.has(selectedId)) {
        groupValid = false;
        continue;
      }
      if (!activeClass) activeClass = cls;
      else if (activeClass !== cls) { groupValid = false; continue; }
      if (!expectedSet) expectedSet = idSet;
      else if (!sameIdSet(expectedSet, idSet)) { groupValid = false; continue; }
      selectedIds.add(selectedId);
      parsed.push({ tab, selectedId });
    }
    for (const id of groupIds) paneRefCounts.set(id, (paneRefCounts.get(id) || 0) + 1);
    if (!groupValid || !expectedSet || selectedIds.size !== expectedSet.size) continue;
    const panes = [];
    let panesValid = true;
    for (const id of expectedSet) {
      const matches = allIdElements.filter(n => n.id === id);
      if (matches.length !== 1) { panesValid = false; break; }
      const pane = matches[0];
      if (pane.localName !== 'div' || pane.parentElement !== parent || pane === nav ||
          pane.hasAttribute(attr) || pane.matches(blocked) || idTabNavs.has(pane)) {
        panesValid = false;
        break;
      }
      panes.push(pane);
    }
    if (!panesValid) continue;
    const activeTabs = parsed.filter(item => item.tab.classList.contains(activeClass));
    const activePanes = panes.filter(p => p.classList.contains(activeClass));
    if (activeTabs.length !== 1 || activePanes.length !== 1 || activePanes[0].id !== activeTabs[0].selectedId) continue;
    idTabCandidates.push({ activeClass, parsed, panes, idSet: expectedSet });
  }
  for (const group of idTabCandidates) {
    let exclusive = true;
    for (const id of group.idSet) {
      if ((paneRefCounts.get(id) || 0) !== 1) { exclusive = false; break; }
    }
    if (!exclusive) continue;
    const { activeClass, parsed, panes } = group;
    const tabEls = parsed.map(item => item.tab);
    for (const item of parsed) {
      item.tab.addEventListener('click', event => {
        event.stopPropagation();
        for (const t of tabEls) t.classList.toggle(activeClass, t === item.tab);
        for (const p of panes) p.classList.toggle(activeClass, p.id === item.selectedId);
      });
    }
  }
  for (const owner of root.querySelectorAll('[data-rph-local-view]')) {
    const plan = owner.getAttribute(attr);
    if (!valid(plan) || owner.localName !== 'div' || owner.closest(blocked)) continue;
    const [kind, ...args] = plan.split(' ');
    if (kind === 'id-tab') continue;
    if (kind === 'steps') {
      const [id, page, active, back, forward, counter] = args;
      const unique = key => {
        const matches = Array.from(root.querySelectorAll('[id]')).filter(n => n.id === key);
        return matches.length === 1 ? matches[0] : null;
      };
      const prev = unique(back), next = unique(forward), count = counter && unique(counter);
      const pages = Array.from(owner.getElementsByClassName(page));
      if (unique(id) !== owner || owner.parentElement.closest('[' + attr + ']') || owner.querySelector('[' + attr + ']') ||
          ![prev, next].every(n => n && owner.contains(n) && button(n)) || pages.length < 2 ||
          counter && (!count || !owner.contains(count) || count.localName !== 'div' || count.children.length || count.closest(blocked)) ||
          !pages.every((n, i) => ['section', 'div', 'article'].includes(n.localName) && !n.closest(blocked) &&
            n.classList.contains(active) === (i === 0) && !n.getElementsByClassName(page).length &&
            !n.contains(prev) && !n.contains(next) && (!count || !n.contains(count)))) continue;
      let index = 0;
      const move = delta => {
        if (index + delta < 0 || index + delta >= pages.length) return;
        pages[index].classList.remove(active);
        index += delta;
        pages[index].classList.add(active);
        prev.disabled = index === 0; next.disabled = index === pages.length - 1;
        if (count) count.textContent = String(index + 1).padStart(2, '0') + ' / ' + String(pages.length).padStart(2, '0');
      };
      prev.disabled = true;
      prev.addEventListener('click', () => move(-1));
      next.addEventListener('click', () => move(1));
    } else if (kind === 'tabs') {
      const [panel, tab, pane, active, from, to] = args, parent = owner.parentElement;
      if (parent === root || !parent.classList.contains(panel) || parent.hasAttribute(attr) || owner.classList.contains(panel)) continue;
      const buttons = direct(owner, tab), panes = direct(parent, pane);
      if (buttons.length < 2 || buttons.length !== panes.length || buttons.length !== owner.children.length ||
          !buttons.every(button) || !panes.every(n => n !== owner && n.localName === 'div' && !n.hasAttribute(attr) && !n.matches(blocked)) ||
          Array.from(parent.children).some(n => n !== owner && n.hasAttribute(attr))) continue;
      const keys = new Set(buttons.map(n => n.getAttribute(from)));
      if (keys.size !== buttons.length || keys.has(null) || keys.has('') || !panes.every(n => keys.delete(n.getAttribute(to)))) continue;
      const selectedButtons = buttons.filter(n => n.classList.contains(active));
      const selectedPanes = panes.filter(n => n.classList.contains(active));
      if (selectedButtons.length !== 1 || selectedPanes.length !== 1 ||
          selectedButtons[0].getAttribute(from) !== selectedPanes[0].getAttribute(to)) continue;
      for (const b of buttons) b.addEventListener('click', event => {
        event.stopPropagation();
        const selected = b.getAttribute(from);
        for (const n of buttons) n.classList.toggle(active, n === b);
        for (const n of panes) n.classList.toggle(active, n.getAttribute(to) === selected);
      });
    } else if (kind === 'pages') {
      const [page, list, direction, ...excluded] = args;
      const lists = direct(owner, list);
      if (lists.length !== 1 || lists[0].localName !== 'div' || lists[0].hasAttribute(attr) || lists[0].matches(blocked)) continue;
      // A nav row may have decorative wrappers. It must be a sibling of the list,
      // never inside another widget, a chip, or the scrolling content itself.
      const buttons = [];
      const collect = (row, depth) => {
        for (const node of row.children) {
          if (node === lists[0] || node.hasAttribute(attr) || excluded.some(c => node.classList.contains(c))) continue;
          if (node.classList.contains(page)) buttons.push(node);
          else if (depth < 2 && node.localName === 'div' && !node.hasAttribute('role')) collect(node, depth + 1);
        }
      };
      collect(owner, 0);
      if (buttons.length !== 2 || buttons[0].parentElement !== buttons[1].parentElement || !buttons.every(button) ||
          !['1', '-1'].every(d => buttons.some(n => n.getAttribute(direction) === d))) continue;
      for (const b of buttons) b.addEventListener('click', event => {
        event.stopPropagation();
        lists[0].scrollBy({ left: Number(b.getAttribute(direction)) * lists[0].clientWidth, behavior: 'smooth' });
      });
    }
  }
}

export function buildStaticDisplayDocument({ document: doc, html, css: authorCss = '', nonce, token, isDocument = false, themeMode = 'light', authorSource = html + '\n' + authorCss }) {
  const { safe, parts } = staticDisplayLayer(html);
  if (parts) {
    const bodyDocument = buildStaticDisplayDocument({ document: doc, html: parts.body, css: [safe.css, authorCss].filter(Boolean).join('\n'), nonce, token, isDocument: true, themeMode, authorSource });
    return bodyDocument.replace('<html', `<html${parts.htmlAttributes}`).replace('</head>', `${parts.head}</head>`)
      .replace('<body>', `<body${parts.bodyAttributes}>`);
  }
  const wsRule = isDocument ? 'normal' : 'pre-wrap';
  const viewportLocked = isViewportTakingSurface(authorSource, authorCss);
  const lockedPx = viewportLocked ? resolveLockedViewportHeightPx(doc) : null;
  const vhPx = viewportLocked ? (lockedPx / 100).toFixed(2) : resolveViewportUnitPx(doc);
  const resolvedMode = resolveAuthorColorScheme(authorSource, themeMode);
  const schemeLock = resolveAuthorColorScheme(authorSource, 'dark') === 'light' ? ' data-color-scheme-lock="light"' : '';
  // Host defaults must lose to author selectors, even a single class or tag.
  const css = `:root{--rph-vh:${vhPx}px}\n${DEFAULT_CARD_CSS}\nbody{padding:0;color:inherit} [data-surface-content]{white-space:${wsRule};overflow-wrap:anywhere} :where([data-surface-content] > :is(section,div,table)){white-space:normal} :where([data-surface-content] > [data-rph-prose-lines]){white-space:pre-line}\n${stabilizeIframeViewportUnits(safe.css)}\n${stabilizeIframeViewportUnits(safeDisplayCss(authorCss))}\n${viewportLocked ? viewportLockCss : contentCss}`;
  // Runs in the opaque frame before sizing. Only a prose fragment without
  // structural markup needs a fallback; never rewrite the author's HTML.
  function markProseLines() {
    const root = document.querySelector('[data-surface-content]');
    for (const block of root.querySelectorAll(':scope > :is(div,section)')) {
      if (block.matches('[hidden],[data-display-action]') ||
          block.querySelector(':not(span,b,strong,i,em,u,s,mark,small,q),[hidden],[data-display-action]')) continue;
      // Ignore source indentation between inline elements. An intentional
      // blank line may straddle inline emphasis or dialogue highlights.
      if (/\S[ \t]*\n[ \t]*\n\s*\S/.test(block.textContent) ||
          [...block.childNodes].some(node => node.nodeType === Node.TEXT_NODE && /\S[ \t]*\n[ \t]*\S/.test(node.data))) {
        block.dataset.rphProseLines = '';
      }
    }
  }
  const csp = `default-src 'none'; script-src 'nonce-${nonce}'; script-src-attr 'none'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; base-uri 'none'; form-action 'none'`;
  const interactive = /data-display-(?:action|image-url)=|<img\b/i.test(safe.html);
  const sizeContent = viewportLocked ? observeLockedViewportHeight.toString() : observeContentHeight.toString();
  const proseSetup = !isDocument && /[\r\n]/.test(safe.html) ? `(${markProseLines.toString()})();` : '';
  const runtime = proseSetup + `(${sizeContent})(height=>parent.postMessage({type:'message-display.resize',token:${encoded(token)},height},'*')${viewportLocked ? ',' + lockedPx : ''});(${iframeThemeHotUpdateRuntime.toString()})(${encoded(iframeBaseThemeCss('dark'))},${encoded(iframeBaseThemeCss('light'))});` +
    (safe.html.includes('data-rph-local-view=') ? `(${bindLocalViews.toString()})(${validLocalView.toString()});` : '') +
    (interactive ? `(${staticDisplayInteractionRuntime.toString()})(${encoded(token)});` : '');
  return `<!doctype html><html${schemeLock}${viewportLocked ? ' data-rph-viewport-lock="true"' : ''}><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="${resolvedMode}"><style data-host-theme="${resolvedMode}">${iframeBaseThemeCss(resolvedMode, doc)}</style><style>${css}</style></head><body><div data-surface-content>${safe.html}</div><script nonce="${nonce}">${runtime}</script></body></html>`;
}

export function createSurfaceRegistry({ document: doc, window: win = doc?.defaultView, state, actionBridge, onDiagnostic = () => {},
  card, capabilityGate, bridgeHost, cardApi } = {}) {
  if (!doc || !win || typeof state?.getSnapshot !== 'function' || typeof state?.subscribe !== 'function' || typeof actionBridge?.invoke !== 'function')
    throw uiError('CUSTOM_UI_SURFACE_BINDING', '须提供 DOM、真实状态订阅与受控动作桥');
  if (memoryV2ScopeKey(state.getSnapshot().scope) !== memoryV2ScopeKey(actionBridge.scope))
    throw uiError('CUSTOM_UI_SCOPE_MISMATCH', '状态订阅与动作桥必须属于同一五维');
  const declarations = new Map(), mounts = new Set(); let retired = false, retirement;
  const styles = doc.createElement('style'); styles.dataset.customUiHost = ''; styles.textContent = hostCss; doc.head.append(styles);
  const report = error => { try { onDiagnostic(error); } catch { /* A diagnostic is not surface ownership. */ } };
  const active = () => { if (retired) throw uiError('CUSTOM_UI_RETIRED', '表面注册器已撤销'); };
  const registry = {
    register(input) {
      active(); fields(input, ['id','kind','title','html','css','script','defaultCard','actions','height','cardIframe']); required(input.id, 'id'); required(input.title, 'title');
      if (!SURFACE_KINDS.includes(input.kind) || declarations.has(input.id)) throw uiError('CUSTOM_UI_SURFACE_INPUT', '表面类型无效或 ID 已注册');
      if (input.defaultCard !== undefined && !DEFAULT_CARD_TYPES.includes(input.defaultCard)) throw uiError('CUSTOM_UI_SURFACE_INPUT', '默认卡片类型未开放');
      for (const key of ['html','css','script']) if (input[key] !== undefined && typeof input[key] !== 'string') throw uiError('CUSTOM_UI_SURFACE_INPUT', '作品 HTML／CSS／script 须为文本');
      if (input.cardIframe !== undefined && typeof input.cardIframe !== 'boolean') throw uiError('CUSTOM_UI_SURFACE_INPUT', '卡内 iframe 必须由作品明确声明');
      const actions = input.actions ?? [];
      if (!Array.isArray(actions) || new Set(actions).size !== actions.length || actions.some(id => !actionBridge.hasAction(id))) throw uiError('CUSTOM_UI_ACTION_UNDECLARED', '表面引用了宿主未声明的动作');
      if (input.height !== undefined && (!Number.isSafeInteger(input.height) || input.height < 80 || input.height > 2048)) throw uiError('CUSTOM_UI_SURFACE_INPUT', '表面高度须在80–2048px内，全屏舞台按窗口自适应');
      const declaration = freeze({ ...input, actions: [...actions] }); declarations.set(input.id, declaration); return declaration;
    },
    mount(id, target, options = {}) {
      active(); fields(options, ['collapsed','fullscreen','onClose','themeMode']); const declaration = declarations.get(id);
      if (options.onClose !== undefined && typeof options.onClose !== 'function') throw uiError('CUSTOM_UI_SURFACE_INPUT', 'onClose须为宿主关闭观察函数');
      if (!declaration || !target?.append) throw uiError('CUSTOM_UI_SURFACE_INPUT', '须选择已注册表面及真实挂载插槽');
      if (declaration.cardIframe) {
        const scope = state.getSnapshot().scope;
        if (!card || ['workspaceId','runtimeId','workId'].some(key => card[key] !== scope[key]) || !card.cardRevision ||
          typeof capabilityGate?.assertGranted !== 'function' || typeof capabilityGate?.bindScript !== 'function' || typeof bridgeHost?.provision !== 'function')
          throw uiError('CUSTOM_UI_CAPABILITY_BINDING', '卡内 iframe 须绑定卡身份、逐卡能力门与独立 bridge origin');
        capabilityGate.assertGranted(card, 'card_iframe');
      }
      if (typeof win.MessageChannel !== 'function') throw uiError('CUSTOM_UI_CHANNEL_UNAVAILABLE', '浏览器未提供隔离 MessageChannel');
      const wrapper = doc.createElement(declaration.kind === 'hud' ? 'details' : declaration.kind === 'panel_stage' ? 'dialog' : 'section');
      wrapper.className = 'cu-surface'; wrapper.dataset.kind = declaration.kind; wrapper.dataset.surfaceId = id;
      const header = doc.createElement(declaration.kind === 'hud' ? 'summary' : 'header'); header.className = 'cu-surface-header';
      const title = doc.createElement('h3'); title.textContent = declaration.title; header.append(title); wrapper.append(header);
      if (declaration.kind === 'hud') wrapper.open = options.collapsed !== true;
      const iframe = doc.createElement('iframe'); iframe.setAttribute('title', declaration.title); iframe.setAttribute('sandbox', declaration.cardIframe ? 'allow-scripts allow-same-origin' : 'allow-scripts');
      iframe.setAttribute('referrerpolicy', 'no-referrer'); iframe.setAttribute('allow', "camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'");
      const viewportLocked = !declaration.cardIframe && isViewportTakingSurface(declaration.html, declaration.css);
      iframe.style.height = `${viewportLocked ? resolveLockedViewportHeightPx(doc) : declaration.height ?? 320}px`;
      iframe.style.colorScheme = resolveAuthorColorScheme(`${declaration.html ?? ''}\n${declaration.css ?? ''}`, options.themeMode);
      if (resolveAuthorColorScheme(`${declaration.html ?? ''}\n${declaration.css ?? ''}`, 'dark') === 'light') iframe.dataset.colorSchemeLock = 'light';
      wrapper.append(iframe);
      const themeMode = resolveAuthorColorScheme((declaration.html ?? '') + '\n' + (declaration.css ?? ''), options.themeMode);
      const sessionId = random(win), token = random(win), nonce = random(win), abort = new AbortController(), tasks = new Set();
      let bridgeResource, bridgeLease;
      const source = declaration.cardIframe ? null : buildSandboxDocument({ document: doc, declaration, nonce, sessionId, token, themeMode, themeTarget: target });
      if (declaration.cardIframe) {
        bridgeResource = bridgeHost.provision({ sessionId, token, nonce, html: declaration.html ?? '', css: declaration.css ?? '',
          script: declaration.script ?? '', snapshot: state.getSnapshot(), actions: declaration.actions, stDomAliases: cardApi?.stDomAliases,
          dispatch: (method, args) => { capabilityGate.assertGranted(card, 'card_iframe'); if (typeof cardApi?.dispatch !== 'function') throw uiError('CUSTOM_UI_ACTION_UNDECLARED', '卡片 API 未由宿主声明'); return cardApi.dispatch(method, args); } });
        const url = new URL(bridgeResource.url), hostOrigin = new URL(win.location.href).origin;
        if (url.origin === hostOrigin || url.origin !== bridgeResource.origin || url.hostname !== '127.0.0.1' || url.protocol !== 'http:') {
          bridgeResource.release(); throw uiError('CUSTOM_UI_BRIDGE_ORIGIN', '卡片 bridge 必须是与壳不同的本机独立 origin');
        }
      }
      let mounted = true, port, generation = 0, ready = false, cleanup, established = false, revoked = false, loads = 0, expand;
      const focused = doc.activeElement;
      const post = data => { if (mounted && port && ready) port.postMessage(data); };
      const connect = event => {
        if (!mounted || revoked || established || event.source !== iframe.contentWindow || bridgeResource && event.origin !== bridgeResource.origin || event.data?.type !== 'rph.custom-ui.connect' ||
          event.data.sessionId !== sessionId || event.data.token !== token || !event.ports[0]) return;
        established = true; generation++; ready = false;
        const currentGeneration = generation; port = event.ports[0];
        port.onmessage = event => {
          if (!mounted || generation !== currentGeneration) return;
          const data = event.data;
          if (data?.type === 'ready' || data?.type === 'state-request') { ready = true; post({ type: 'state', snapshot: state.getSnapshot() }); return; }
          if (viewportLocked && data?.type === 'resize') return;
          if (data?.type === 'resize' && Number.isSafeInteger(data.height) && data.height > 0) { iframe.style.height = `${Math.max(80, Math.min(24000, data.height))}px`; return; }
          if (data?.type !== 'action') return;
          const task = (async () => {
            try {
              if (declaration.cardIframe) capabilityGate.assertGranted(card, 'card_iframe');
              fields(data, ['type','actionId','payload','requestId','expectedRevision']);
              if (!declaration.actions.includes(data.actionId)) throw uiError('CUSTOM_UI_ACTION_UNDECLARED', '此表面未声明该动作');
              const result = await actionBridge.invoke({ actionId: data.actionId, payload: data.payload, requestId: data.requestId,
                expectedRevision: data.expectedRevision, signal: abort.signal });
              if (generation === currentGeneration) post({ type: 'action-result', requestId: data.requestId, ok: true, result });
            } catch (error) {
              report(error);
              if (generation === currentGeneration) post({ type: 'action-result', requestId: data?.requestId, ok: false, error: {
                code: /^CUSTOM_UI_[A-Z_]+$/.test(error?.code ?? '') ? error.code : 'CUSTOM_UI_ACTION_FAILED',
                message: '操作未完成，请在主界面核对结果', unknown: error?.unknown === true,
              } });
            }
          })();
          tasks.add(task); void task.then(() => tasks.delete(task), () => tasks.delete(task));
        };
        port.start();
      };
      const onLoad = () => {
        if (++loads <= 1 && !established) return;
        revoked = true; generation++; ready = false; abort.abort(); port?.close(); port = undefined;
      };
      win.addEventListener('message', connect); iframe.addEventListener('load', onLoad);
      const onWindowResize = viewportLocked ? () => {
        if (!mounted) return;
        const nextPx = resolveLockedViewportHeightPx(doc);
        iframe.style.height = `${nextPx}px`;
        iframe.contentWindow?.postMessage?.({ type: 'rph:viewport-vh', vhPx: (nextPx / 100).toFixed(2) }, '*');
      } : null;
      if (onWindowResize) win.addEventListener('resize', onWindowResize);
      const themes = !bridgeResource && watchPanelTheme(iframe);
      const unsubscribe = state.subscribe((snapshot, update) => post({ type: 'state-update', update }));
      const unsubscribeEvents = declaration.cardIframe && typeof cardApi?.subscribeEvents === 'function' ? cardApi.subscribeEvents(event => {
        if (!mounted || abort.signal.aborted) return;
        capabilityGate.assertGranted(card, 'card_iframe');
        post({ type: 'host-event', ...event });
      }) : () => {};
      const unmount = () => {
        if (cleanup) return cleanup;
        if (themes) themes.close();
        mounted = false; abort.abort(); unsubscribe(); unsubscribeEvents(); iframe.removeEventListener('load', onLoad); win.removeEventListener('message', connect); if (onWindowResize) win.removeEventListener('resize', onWindowResize); port?.close(); port = undefined;
        if (wrapper.localName === 'dialog' && wrapper.open) wrapper.close();
        const restoreFocus = wrapper.contains(doc.activeElement); iframe.removeAttribute('srcdoc'); wrapper.remove(); mounts.delete(handle);
        bridgeResource?.release(); void bridgeLease?.close();
        if (restoreFocus && focused?.isConnected) focused.focus();
        cleanup = Promise.allSettled([...tasks]).then(() => undefined); return cleanup;
      };
      const setFullscreen = value => {
        if (!mounted) throw uiError('CUSTOM_UI_RETIRED', '表面已卸载');
        if (declaration.kind !== 'panel_stage') throw uiError('CUSTOM_UI_SURFACE_INPUT', '仅舞台表面可全屏');
        if (typeof wrapper.showModal !== 'function' || typeof wrapper.show !== 'function' || typeof wrapper.close !== 'function') throw uiError('CUSTOM_UI_MODAL_UNAVAILABLE', '浏览器未提供原生 dialog 模式');
        if (wrapper.open) wrapper.close(); wrapper.dataset.fullscreen = String(value); value ? wrapper.showModal() : wrapper.show();
        if (expand) expand.textContent = value ? '退出全屏' : '全屏';
      };
      const handle = Object.freeze({ element: wrapper, iframe, unmount, setFullscreen });
      if (declaration.kind === 'panel_stage') {
        expand = doc.createElement('button'); expand.type = 'button'; expand.textContent = '全屏';
        expand.addEventListener('click', () => { setFullscreen(wrapper.dataset.fullscreen !== 'true'); });
        const userClose = () => { const tail = unmount(); options.onClose?.(); void tail.catch(report); };
        const close = doc.createElement('button'); close.type = 'button'; close.textContent = '关闭'; close.addEventListener('click', userClose); header.append(expand, close);
        wrapper.addEventListener('cancel', event => { event.preventDefault(); userClose(); });
      }
      if (bridgeResource) {
        iframe.src = bridgeResource.url;
        bridgeLease = capabilityGate.bindScript({ card, handlers: { card_iframe: ({ signal }) => new Promise(resolve => {
          const revoked = () => { void unmount(); resolve({ status: 'retired' }); };
          signal.addEventListener('abort', revoked, { once: true }); if (signal.aborted) revoked();
        }) } });
        void bridgeLease.request({ capability: 'card_iframe', payload: {}, signal: abort.signal }).catch(error => { report(error); void unmount(); });
      } else iframe.srcdoc = source;
      target.append(wrapper); mounts.add(handle);
      if (declaration.kind === 'panel_stage') { try { setFullscreen(options.fullscreen === true); } catch (error) { void unmount(); throw error; } }
      return handle;
    },
    async unregister(id) { const current = [...mounts].filter(row => row.element.dataset.surfaceId === id); await Promise.all(current.map(row => row.unmount())); declarations.delete(id); },
    dispose() { if (retirement) return retirement; retired = true; retirement = Promise.all([...mounts].map(row => row.unmount())).then(() => { declarations.clear(); styles.remove(); }); return retirement; },
  };
  return Object.freeze(registry);
}

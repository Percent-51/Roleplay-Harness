import { boundAtHudSource } from '../runtime-shell/agent-tavern-presentation.mjs';

// Shared declarative-card static panel lifecycle controller for Desktop v17 & Mobile v27 (A3-247).
// Consumes ONLY authorized, pre-projected read-only static HTML/CSS panels from the backend/compiler;
// never expands script permissions, never interpolates template variables in client code,
// and never mounts author panels onto user message floors.

function normalizePlacement(raw) {
  const value = String(raw || '').trim().toLowerCase();
  return value === 'top' ? 'top' : 'bottom';
}

export function shouldSuppressUserFloorPanel(message) {
  if (!message || typeof message !== 'object') return false;
  const role = String(message.role || '').trim().toLowerCase();
  return role === 'user' || message.isUser === true;
}

export function extractDeclarativeStaticPanels(playSnapshot, { cardIframeAllowed = false } = {}) {
  if (!cardIframeAllowed || !playSnapshot || typeof playSnapshot !== 'object') return [];
  const candidates = [];
  const add = (panel, fallbackIndex) => {
    if (!panel || typeof panel !== 'object') return;
    if (panel.mode === 'passive-state/v1') return;
    if (panel.source === 'verified-top/v1') return;
    if (panel.scripted === true || panel.external === true || panel.requiresNetwork === true) return;
    const html = typeof panel.html === 'string' ? panel.html.trim() : '';
    if (!html) return;
    // Do not mount un-rendered raw template shells when backend already flagged raw placeholders without values.
    const id = String(panel.id || panel.templateId || `panel-${fallbackIndex}`).trim();
    const css = typeof panel.css === 'string' ? panel.css : '';
    const placement = normalizePlacement(panel.placement || panel.position);
    candidates.push({ id, html, css, placement });
  };

  const stPanels = playSnapshot.stShellState?.declarativePanels
    || playSnapshot.stShellState?.staticPanels
    || playSnapshot.declarativePanels;
  if (Array.isArray(stPanels)) {
    stPanels.forEach((p, idx) => add(p, idx));
  }

  // AT native/declared static HUD surfaces (contract: boundAtHudSource from aa9ba2e).
  // Strictly delegates 5-field scope, top-level identity, and revision checks to the shared
  // runtime-shell helper; never sniff HTML tags, classes, or template counts to infer origin.
  if (Array.isArray(playSnapshot.visualUi?.surfaces)) {
    const hudSource = boundAtHudSource(playSnapshot);
    const hasOriginalTemplates = Array.isArray(playSnapshot.originalUi?.templates) && playSnapshot.originalUi.templates.length > 0;
    const allowHud = hudSource === 'declared' || (
      hudSource === 'state' && playSnapshot.cardSourceFamily === 'native' && !hasOriginalTemplates
    );
    if (allowHud) {
      const hud = playSnapshot.visualUi.surfaces.find(
        (s) => s && typeof s === 'object' && s.kind === 'hud' && typeof s.html === 'string' && s.html.trim()
      );
      if (hud) {
        add({
          id: hud.id || 'agent-tavern-hud',
          html: hud.html.trim(),
          css: typeof hud.css === 'string' ? hud.css : '',
          placement: 'bottom'
        }, candidates.length);
      }
    }
  }
  return candidates;
}

export function createDeclarativePanelController({
  mountStaticHtmlFrame,
  onDiagnostic,
  onDraftFilled
} = {}) {
  const liveBySlot = new Map();
  let lastScopeKey = '';

  function destroySlot(slotKey) {
    const existing = liveBySlot.get(slotKey);
    if (!existing) return;
    liveBySlot.delete(slotKey);
    try {
      existing.handle?.unmount?.();
      existing.handle?.close?.();
    } catch { /* ignore teardown error */ }
    if (existing.wrapper?.isConnected) {
      existing.wrapper.remove();
    }
  }

  function destroyAll() {
    for (const key of [...liveBySlot.keys()]) {
      destroySlot(key);
    }
    lastScopeKey = '';
  }

  function sync({
    playSnapshot,
    cardIframeAllowed = false,
    themeMode = 'light',
    topContainer = null,
    bottomContainer = null
  } = {}) {
    if (!cardIframeAllowed || !playSnapshot || typeof mountStaticHtmlFrame !== 'function') {
      destroyAll();
      return { mounted: 0 };
    }
    const scopeKey = [
      playSnapshot.runtimeId || '',
      playSnapshot.workId || '',
      playSnapshot.sessionId || '',
      playSnapshot.branchId || playSnapshot.memoryScope?.branchId || 'main',
      playSnapshot.trial?.id || 'formal'
    ].join('::');

    if (lastScopeKey && lastScopeKey !== scopeKey) {
      destroyAll();
    }
    lastScopeKey = scopeKey;

    const panels = extractDeclarativeStaticPanels(playSnapshot, { cardIframeAllowed });
    const wantedKeys = new Set();
    const revision = String(playSnapshot.revision ?? '');

    for (const panel of panels) {
      const container = panel.placement === 'top' ? topContainer : bottomContainer;
      if (!container) continue;
      const slotKey = `${scopeKey}::${panel.placement}::${panel.id}`;
      wantedKeys.add(slotKey);
      const signature = `${panel.html.length}::${panel.css.length}::${themeMode}::${panel.html}::${panel.css}`;
      const existing = liveBySlot.get(slotKey);
      if (existing && existing.signature === signature && existing.wrapper?.isConnected) {
        if (existing.wrapper.dataset) existing.wrapper.dataset.declarativeRevision = revision;
        continue;
      }
      destroySlot(slotKey);
      const doc = container.ownerDocument || globalThis.document;
      const wrapper = doc.createElement('div');
      wrapper.className = 'rph-declarative-panel-slot';
      wrapper.dataset.declarativePanelId = panel.id;
      wrapper.dataset.declarativePlacement = panel.placement;
      wrapper.dataset.declarativeRevision = revision;
      container.appendChild(wrapper);
      try {
        const handle = mountStaticHtmlFrame({
          container: wrapper,
          html: panel.html,
          css: panel.css,
          themeMode,
          onDraftFilled
        });
        liveBySlot.set(slotKey, { handle, wrapper, signature });
      } catch (error) {
        wrapper.remove();
        onDiagnostic?.(error);
      }
    }

    for (const key of [...liveBySlot.keys()]) {
      if (!wantedKeys.has(key)) destroySlot(key);
    }
    return { mounted: liveBySlot.size };
  }

  return {
    sync,
    destroyAll,
    getMountedCount: () => liveBySlot.size
  };
}

// ==================== ECO-20: passive-state/v1 Static Renderer ====================

const PASSIVE_FORBIDDEN_TAG_BLOCKS = /<(script|iframe|object|embed|form|style|svg|math|noscript|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi;
const PASSIVE_FORBIDDEN_VOID_TAGS = /<(script|iframe|object|embed|form|link|meta|base|style|applet|frame|frameset)\b[^>]*\/?>/gi;
const PASSIVE_UNSAFE_ATTR_RE = /\s+(on[a-z0-9_-]*|action|formaction|data-action|data-command|data-cmd|data-fill-draft|data-display-action|data-display-fill-text|data-rpc)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+)/gi;
const PASSIVE_UNSAFE_BOOL_ATTR_RE = /\s+(on[a-z0-9_-]*|data-action|data-command|data-cmd|data-fill-draft|data-rpc)(?=[\s>/])/gi;
const PASSIVE_URL_ATTR_RE = /\s+(href|src|srcset|poster|xlink:href)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi;
const PASSIVE_STYLE_ATTR_RE = /\s+style\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;

export function sanitizePassiveCss(rawCss) {
  if (typeof rawCss !== 'string' || !rawCss) return '';
  return rawCss
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/@(?:import|charset|namespace)\b[^;]*;/gi, '')
    .replace(/expression\s*\([^)]*\)/gi, 'none')
    .replace(/(?:behavior|-moz-binding)\s*:[^;{}]+;?/gi, '')
    .replace(/url\s*\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/gi, (full, q1, q2, q3) => {
      const target = String(q1 ?? q2 ?? q3 ?? '').trim();
      if (!target || target.startsWith('#')) return full;
      return 'none';
    })
    .trim();
}

export function sanitizePassiveHtml(rawHtml) {
  if (typeof rawHtml !== 'string' || !rawHtml) return '';
  let out = rawHtml;
  // Remove comments and dangerous element blocks/tags completely.
  out = out.replace(/<!--[\s\S]*?-->/g, '');
  let prev;
  do {
    prev = out;
    out = out.replace(PASSIVE_FORBIDDEN_TAG_BLOCKS, '');
    out = out.replace(PASSIVE_FORBIDDEN_VOID_TAGS, '');
  } while (out !== prev);

  // Strip event handlers, command/action/RPC/draft-fill attributes, and unsafe URLs/styles.
  out = out.replace(/<([a-zA-Z][a-zA-Z0-9:-]*)(\s[^<>]*?)?(\/?)>/g, (_match, tag, rawAttrs = '', selfClose = '') => {
    const lowerTag = tag.toLowerCase();
    if (!rawAttrs && lowerTag !== 'button') return `<${tag}${selfClose}>`;
    let attrs = rawAttrs ? rawAttrs
      .replace(PASSIVE_UNSAFE_ATTR_RE, '')
      .replace(PASSIVE_UNSAFE_BOOL_ATTR_RE, '')
      .replace(PASSIVE_URL_ATTR_RE, (_m, name, q1, q2, q3) => {
        const val = String(q1 ?? q2 ?? q3 ?? '').trim();
        if (!val || val.startsWith('#')) return ` ${name}="${val}"`;
        return '';
      })
      .replace(PASSIVE_STYLE_ATTR_RE, (_m, q1, q2) => {
        const styleVal = String(q1 ?? q2 ?? '');
        if (/url\s*\(|@import|expression\s*\(|javascript:|behavior:|binding:/i.test(styleVal)) {
          return '';
        }
        return _m;
      }) : '';
    // Ensure native radio/checkbox inputs stay pure view controls without form submit semantics.
    if (lowerTag === 'button') {
      if (!/\bdisabled\b/i.test(attrs)) attrs += ' disabled';
      if (!/\btype\s*=/i.test(attrs)) attrs += ' type="button"';
    }
    return `<${tag}${attrs}${selfClose}>`;
  });
  return out;
}

function parseNonNegativeRev(value) {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value >= 0 ? value : null;
  }
  if (typeof value === 'string' && /^\d+$/.test(value)) {
    const n = Number(value);
    return Number.isSafeInteger(n) && n >= 0 ? n : null;
  }
  return null;
}

export function selectPassiveDeclarativePanel(inputOrSnapshot, maybeOpts = undefined) {
  // Support both new single-object contract ({ response, expectedScope, ... })
  // and legacy two-arg call style (response, opts) while enforcing identical strict rules.
  const isSingleObj = maybeOpts === undefined
    && inputOrSnapshot
    && typeof inputOrSnapshot === 'object'
    && Object.hasOwn(inputOrSnapshot, 'response');
  const playSnapshot = isSingleObj ? inputOrSnapshot.response : inputOrSnapshot;
  const opts = isSingleObj ? inputOrSnapshot : (maybeOpts || {});
  const {
    expectedScope = null,
    expectedRevision = undefined,
    expectedCardIdentity = undefined,
    expectedCardRevision = undefined,
    requestGeneration = undefined,
    activeGeneration = undefined,
    enhancedUiEnabled = false,
    interactiveDisplayEnabled = undefined,
    plainTextMode = false,
    hidden = false,
    liveCardCapabilities = undefined,
    liveCardGrants = undefined
  } = opts;

  if (!playSnapshot || typeof playSnapshot !== 'object') return null;
  if (enhancedUiEnabled !== true || plainTextMode === true || hidden === true) return null;
  if (requestGeneration !== undefined || activeGeneration !== undefined) {
    if (requestGeneration === undefined || activeGeneration === undefined || requestGeneration !== activeGeneration) {
      return null;
    }
  }
  if (playSnapshot.archiveKind !== 'st-shell') return null;
  if (playSnapshot.runtimeId !== 'sillytavern') return null;
  const stShellState = playSnapshot.stShellState;
  if (!stShellState || typeof stShellState !== 'object') return null;

  // Validate all 5 real scope keys: workspaceId, runtimeId, workId, sessionId, branchId.
  // Host spreads ...row.scope onto playSnapshot itself, so check outer playSnapshot too.
  const scopeKeys = ['workspaceId', 'runtimeId', 'workId', 'sessionId', 'branchId'];
  const stateScope = stShellState.scope;
  if (!stateScope || typeof stateScope !== 'object') return null;
  if (!expectedScope || typeof expectedScope !== 'object') return null;
  for (const field of scopeKeys) {
    if (typeof expectedScope[field] !== 'string' || !expectedScope[field]) return null;
    if (playSnapshot[field] !== expectedScope[field]) return null;
    if (stateScope[field] !== expectedScope[field]) return null;
  }
  if (stateScope.runtimeId !== 'sillytavern') return null;
  if (playSnapshot.scope && typeof playSnapshot.scope === 'object') {
    for (const field of scopeKeys) {
      if (playSnapshot.scope[field] !== expectedScope[field]) return null;
    }
  }
  if (playSnapshot.memoryScope && typeof playSnapshot.memoryScope === 'object') {
    for (const field of scopeKeys) {
      if (playSnapshot.memoryScope[field] !== expectedScope[field]) return null;
    }
  }
  if (playSnapshot.archiveBinding?.scope && typeof playSnapshot.archiveBinding.scope === 'object') {
    for (const field of scopeKeys) {
      if (playSnapshot.archiveBinding.scope[field] !== expectedScope[field]) return null;
    }
  }

  // Require exact integer match across stShellState.snapshot.revision, response.revision, and expectedRevision,
  // and require stShellState.snapshot.state to be a non-null plain object.
  const expectedRevNum = parseNonNegativeRev(expectedRevision);
  const responseRevNum = parseNonNegativeRev(playSnapshot.revision);
  const snapshotRevNum = parseNonNegativeRev(stShellState.snapshot?.revision);
  if (expectedRevNum === null || responseRevNum === null || snapshotRevNum === null) return null;
  if (expectedRevNum !== responseRevNum || snapshotRevNum !== responseRevNum) return null;
  const snapState = stShellState.snapshot?.state;
  if (!snapState || typeof snapState !== 'object' || Array.isArray(snapState)) return null;

  // NEVER accept an external compiled override — read strictly from trusted stShellState.compiled.
  const compiled = stShellState.compiled;
  if (!compiled || typeof compiled !== 'object') return null;
  if (compiled.sessionTemplate !== undefined && compiled.sessionTemplate !== null && compiled.sessionTemplate !== '') return null;
  const allThreeFalse = compiled.cardUi?.iframe === false
    && compiled.authorScripts?.enabled === false
    && compiled.ejsTemplates?.enabled === false;
  const allThreeTrue = compiled.cardUi?.iframe === true
    && compiled.authorScripts?.enabled === true
    && compiled.ejsTemplates?.enabled === true;
  if (!allThreeFalse && !allThreeTrue) return null;

  const list = stShellState.declarativePanels;
  if (!Array.isArray(list) || list.length === 0) return null;
  const matches = list.filter((p) => {
    if (!p || typeof p !== 'object') return false;
    if (p.mode !== 'passive-state/v1') return false;
    if (typeof p.id !== 'string' || p.id.trim().length === 0) return false;
    if (typeof p.html !== 'string' || typeof p.css !== 'string') return false;
    if (p.scripted === true || p.external === true || p.requiresNetwork === true) return false;
    if (p.source === 'verified-top/v1') {
      return p.placement === 'top' && p.html.trim().length > 0 && allThreeTrue;
    }
    if (normalizePlacement(p.placement || p.position) !== 'bottom') return false;
    if (p.source === undefined) return allThreeFalse;
    if (p.source === 'verified-controls/v1') return allThreeTrue;
    return false;
  });
  if (matches.length !== 1) return null;
  const panel = matches[0];
  if (panel.source === 'verified-top/v1') {
    if (list.length !== 1) return null;
    if (interactiveDisplayEnabled === false) return null;
    const stateCardId = stShellState.cardIdentity;
    if (!isValidCardIdentity(stateCardId)) return null;
    if (
      stateCardId.workspaceId !== expectedScope.workspaceId
      || stateCardId.runtimeId !== expectedScope.runtimeId
      || stateCardId.workId !== expectedScope.workId
    ) {
      return null;
    }
    if (playSnapshot.cardUiIdentity !== undefined) {
      if (!isValidCardIdentity(playSnapshot.cardUiIdentity)) return null;
      if (!cardIdentitiesEqual(playSnapshot.cardUiIdentity, stateCardId)) return null;
    }
    if (playSnapshot.cardRevision !== undefined) {
      if (typeof playSnapshot.cardRevision !== 'string' || !playSnapshot.cardRevision) return null;
      if (playSnapshot.cardRevision !== stateCardId.cardRevision) return null;
    }
    if (expectedCardIdentity === false) return null;
    if (expectedCardIdentity !== undefined && expectedCardIdentity !== null) {
      if (!isValidCardIdentity(expectedCardIdentity)) return null;
      if (!cardIdentitiesEqual(expectedCardIdentity, stateCardId)) return null;
    }
    if (expectedCardRevision !== undefined && expectedCardRevision !== null) {
      if (typeof expectedCardRevision !== 'string' || !expectedCardRevision) return null;
      if (expectedCardRevision !== stateCardId.cardRevision) return null;
    }
    const caps = playSnapshot.cardCapabilities;
    if (!caps || typeof caps !== 'object' || Array.isArray(caps)) return null;
    if (caps.defaultSandbox !== true) return null;
    if (caps.sessionId !== expectedScope.sessionId) return null;
    if (caps.branchId !== expectedScope.branchId) return null;
    if (caps.states?.card_iframe !== 'allowed') return null;
    if (caps.states?.panel_dynamic_code !== 'allowed') return null;
    if (liveCardCapabilities && typeof liveCardCapabilities === 'object' && !Array.isArray(liveCardCapabilities)) {
      if (liveCardCapabilities.defaultSandbox !== true) return null;
      if (liveCardCapabilities.states?.card_iframe !== 'allowed') return null;
      if (liveCardCapabilities.states?.panel_dynamic_code !== 'allowed') return null;
      if (liveCardCapabilities.sessionId !== undefined && liveCardCapabilities.sessionId !== expectedScope.sessionId) return null;
      if (liveCardCapabilities.branchId !== undefined && liveCardCapabilities.branchId !== expectedScope.branchId) return null;
    }
    if (liveCardGrants && typeof liveCardGrants === 'object' && !Array.isArray(liveCardGrants)) {
      if (liveCardGrants.card_iframe === false || liveCardGrants.panel_dynamic_code === false) return null;
    }
  }
  return {
    id: panel.id.trim(),
    placement: panel.source === 'verified-top/v1' ? 'top' : 'bottom',
    mode: 'passive-state/v1',
    html: panel.html,
    css: panel.css,
    ...(panel.source !== undefined ? { source: panel.source } : {})
  };
}

function captureCheckedRadios(rootEl) {
  const byId = new Set();
  const byNameIndex = new Map();
  const nameCounts = new Map();
  if (!rootEl || typeof rootEl.querySelectorAll !== 'function') return { byId, byNameIndex };
  for (const input of rootEl.querySelectorAll('input[type="radio"]')) {
    const name = String(input.name || '');
    const idx = nameCounts.get(name) || 0;
    nameCounts.set(name, idx + 1);
    if (input.checked) {
      if (input.id) byId.add(String(input.id));
      else byNameIndex.set(name, idx);
    }
  }
  return { byId, byNameIndex };
}

function restoreCheckedRadios(rootEl, saved) {
  if (!rootEl || !saved || (saved.byId.size === 0 && saved.byNameIndex.size === 0) || typeof rootEl.querySelectorAll !== 'function') return;
  const nameCounts = new Map();
  for (const input of rootEl.querySelectorAll('input[type="radio"]')) {
    const name = String(input.name || '');
    const idx = nameCounts.get(name) || 0;
    nameCounts.set(name, idx + 1);
    if (input.id && saved.byId.has(String(input.id))) {
      input.checked = true;
    } else if (!input.id && saved.byNameIndex.has(name)) {
      input.checked = saved.byNameIndex.get(name) === idx;
    }
  }
}

function captureOpenDetails(rootEl) {
  const byId = new Set();
  const byIndex = new Set();
  if (!rootEl || typeof rootEl.querySelectorAll !== 'function') return { byId, byIndex };
  const list = Array.from(rootEl.querySelectorAll('details') || []);
  list.forEach((el, idx) => {
    if (el && el.open) {
      if (el.id) byId.add(String(el.id));
      else byIndex.add(idx);
    }
  });
  return { byId, byIndex };
}

function restoreOpenDetails(rootEl, saved) {
  if (!rootEl || !saved || (saved.byId.size === 0 && saved.byIndex.size === 0) || typeof rootEl.querySelectorAll !== 'function') return;
  const list = Array.from(rootEl.querySelectorAll('details') || []);
  list.forEach((el, idx) => {
    if (!el) return;
    if (el.id && saved.byId.has(String(el.id))) {
      el.open = true;
    } else if (!el.id && saved.byIndex.has(idx)) {
      el.open = true;
    }
  });
}

export function createPassiveDeclarativePanelController() {
  let active = null; // { scopeKey, panelId, signature, snapshotToken, wrapper, shadowRoot, styleEl, bodyEl, cleanupOfferListeners, clearPendingCb }
  let syncSeq = 0;

  function clearPending(entry = active) {
    const cb = entry?.clearPendingCb;
    if (typeof cb === 'function') {
      try { cb(); } catch { /* ignore */ }
    }
  }

  function cleanupListeners(entry = active) {
    const fn = entry?.cleanupOfferListeners;
    if (entry) entry.cleanupOfferListeners = null;
    if (typeof fn === 'function') {
      try { fn(); } catch { /* ignore */ }
    }
  }

  function clearCompletedMarks(entry = active) {
    const marks = entry?.completedMarks;
    if (!marks || marks.size === 0) return;
    for (const [btn, classes] of marks.entries()) {
      for (const cls of classes) {
        try { btn.classList?.remove?.(cls); } catch { /* ignore */ }
      }
    }
    marks.clear();
  }

  function unmount() {
    if (!active) return;
    const prev = active;
    active = null;
    cleanupListeners(prev);
    clearCompletedMarks(prev);
    clearPending(prev);
    prev.clearPendingCb = null;
    try {
      if (prev.shadowRoot) prev.shadowRoot.innerHTML = '';
      prev.wrapper?.remove?.();
    } catch { /* ignore */ }
    if (typeof prev.onUnmount === 'function') {
      try { prev.onUnmount({ placement: prev.placement || null, panelId: prev.panelId || null, container: prev.container || null }); } catch { /* ignore */ }
    }
  }

  function isInsideContainer(node, root) {
    if (!node || !root) return false;
    if (typeof root.contains === 'function') return root.contains(node);
    let cur = node;
    while (cur) {
      if (cur === root) return true;
      cur = cur.parentNode || null;
    }
    return false;
  }

  function safeMatches(el, selector) {
    if (!el || typeof el.matches !== 'function' || !selector) return false;
    try { return el.matches(selector); } catch { return false; }
  }

  function safeQuery(el, selector) {
    if (!el || typeof el.querySelector !== 'function' || !selector) return false;
    try { return Boolean(el.querySelector(selector)); } catch { return false; }
  }

  function splitTopLevelSelectors(prelude) {
    const parts = [];
    let start = 0;
    let parenDepth = 0;
    let bracketDepth = 0;
    for (let i = 0; i < prelude.length; i += 1) {
      const ch = prelude[i];
      if (ch === '(') parenDepth += 1;
      else if (ch === ')' && parenDepth > 0) parenDepth -= 1;
      else if (ch === '[') bracketDepth += 1;
      else if (ch === ']' && bracketDepth > 0) bracketDepth -= 1;
      else if (ch === ',' && parenDepth === 0 && bracketDepth === 0) {
        const part = prelude.slice(start, i).trim();
        if (part) parts.push(part);
        start = i + 1;
      }
    }
    const tail = prelude.slice(start).trim();
    if (tail) parts.push(tail);
    return parts;
  }

  function parseHasSelector(selector) {
    const lower = selector.toLowerCase();
    const idx = lower.indexOf(':has(');
    if (idx === -1) return null;
    const containerSel = selector.slice(0, idx).trim();
    const innerStart = idx + 5;
    let depth = 1;
    let i = innerStart;
    while (i < selector.length && depth > 0) {
      if (selector[i] === '(') depth += 1;
      else if (selector[i] === ')') depth -= 1;
      i += 1;
    }
    if (depth !== 0) return null;
    const innerSel = selector.slice(innerStart, i - 1).trim();
    const targetSel = selector.slice(i).trim();
    if (!containerSel || !innerSel) return null;
    return { containerSel, innerSel, targetSel };
  }

  function isHiddenByHasRule(btn, entry) {
    const css = String(entry?.styleEl?.textContent || '');
    if (!css || !css.toLowerCase().includes(':has(')) return false;
    const ruleRe = /([^{}]+)\{([^}]*)\}/g;
    let match;
    while ((match = ruleRe.exec(css)) !== null) {
      const decl = String(match[2] || '');
      if (!/(?:display\s*:\s*none|visibility\s*:\s*hidden)/i.test(decl)) continue;
      const selectors = splitTopLevelSelectors(String(match[1] || ''));
      for (const selector of selectors) {
        const parsed = parseHasSelector(selector);
        if (!parsed) continue;
        const { containerSel, innerSel, targetSel } = parsed;
        let ancestor = btn;
        while (ancestor) {
          if (safeMatches(ancestor, containerSel) && safeQuery(ancestor, innerSel)) {
            if (!targetSel) return true;
            let probe = btn;
            while (probe && probe !== ancestor) {
              if (safeMatches(probe, targetSel)) return true;
              probe = probe.parentNode || null;
            }
          }
          if (ancestor === entry.bodyEl) break;
          ancestor = ancestor.parentNode || null;
        }
      }
    }
    return false;
  }

  function isPassiveOfferButtonVisible(btn, entry) {
    const bodyEl = entry?.bodyEl;
    if (!btn || !bodyEl || btn.isConnected === false || !isInsideContainer(btn, bodyEl)) return false;
    const win = bodyEl.ownerDocument?.defaultView || globalThis;
    let cur = btn;
    while (cur) {
      if (!isPassiveButtonVisible(cur)) return false;
      if (typeof win?.getComputedStyle === 'function') {
        try {
          const cs = win.getComputedStyle(cur);
          if (cs && (cs.display === 'none' || cs.visibility === 'hidden')) return false;
        } catch { /* ignore */ }
      }
      if (cur === bodyEl) break;
      cur = cur.parentNode || null;
    }
    if (isHiddenByHasRule(btn, entry)) return false;
    return true;
  }

  function bindDraftOffers(entry, draftOffers, { scope, revision, requestGeneration, activeGeneration, onDraftOfferRequest }) {
    cleanupListeners(entry);
    if (!draftOffers || typeof onDraftOfferRequest !== 'function') return;
    const bodyEl = entry.bodyEl;
    if (!bodyEl || typeof bodyEl.querySelectorAll !== 'function') return;
    const buttons = Array.from(bodyEl.querySelectorAll('[role="button"]') || []);
    const disposers = [];
    const invalidateInteraction = () => {
      entry.interactionEpoch = (entry.interactionEpoch || 0) + 1;
      clearPending(entry);
    };

    const onChange = () => invalidateInteraction();
    bodyEl.addEventListener?.('change', onChange);
    disposers.push(() => bodyEl.removeEventListener?.('change', onChange));

    for (const offer of draftOffers.offers) {
      const btn = buttons[offer.index];
      // Do NOT skip buttons on currently hidden radio tabs — bind all valid matching targets
      // and verify dynamic visibility at trigger time AND confirmation time!
      if (!btn || !matchesOfferDirectChildren(btn, offer)) continue;
      const prevDisabledProp = btn.disabled;
      const prevDisabledAttr = typeof btn.getAttribute === 'function' ? btn.getAttribute('disabled') : null;
      const prevHadDisabledAttr = typeof btn.hasAttribute === 'function'
        ? btn.hasAttribute('disabled')
        : prevDisabledAttr !== null && prevDisabledAttr !== undefined;
      const prevAriaDisabled = typeof btn.getAttribute === 'function' ? btn.getAttribute('aria-disabled') : null;
      const prevTitle = typeof btn.getAttribute === 'function' ? btn.getAttribute('title') : null;
      const prevTabIndex = btn.tabIndex;

      btn.disabled = false;
      btn.removeAttribute?.('disabled');
      btn.removeAttribute?.('aria-disabled');
      btn.tabIndex = 0;
      btn.setAttribute?.('data-rph-draft-offer-index', String(offer.index));
      if (typeof prevTitle === 'string' && prevTitle.includes('不支持的控件')) {
        btn.setAttribute?.('title', '点击或按 Enter 确认追加到草稿');
      }
      let suppressClick = false;
      let suppressTimer = null;
      const clearSuppress = () => {
        suppressClick = false;
        if (suppressTimer !== null) {
          clearTimeout(suppressTimer);
          suppressTimer = null;
        }
      };
      const makeVerifyTarget = (reqToken, reqEpoch) => () => {
        if (active !== entry || entry.snapshotToken !== reqToken || (entry.interactionEpoch || 0) !== reqEpoch) {
          return false;
        }
        if (entry.panelId !== draftOffers.panelId) return false;
        const livePanel = selectPassiveDeclarativePanel(entry.mountedSnapshot, entry.mountedOptions);
        if (
          !livePanel
          || (livePanel.source ?? null) !== entry.mountedPanelSource
          || livePanel.id !== entry.mountedPanelId
          || livePanel.html !== entry.mountedPanelHtml
          || livePanel.css !== entry.mountedPanelCss
        ) {
          return false;
        }
        const liveOffers = selectPassiveDraftOffers(entry.mountedSnapshot, entry.mountedOptions);
        if (
          !liveOffers
          || liveOffers.panelId !== entry.mountedPanelId
          || !liveOffers.offers.some(o => (
            o.index === offer.index
            && o.label === offer.label
            && o.text === offer.text
            && (o.completedClass || null) === (offer.completedClass || null)
          ))
        ) {
          return false;
        }
        const liveButtons = Array.from(entry.bodyEl?.querySelectorAll?.('[role="button"]') || []);
        if (liveButtons[offer.index] !== btn) return false;
        if (!isPassiveOfferButtonVisible(btn, entry)) return false;
        if (!matchesOfferDirectChildren(btn, offer)) return false;
        return true;
      };
      const makeMarkCompleted = (reqToken, reqEpoch, verifyTarget) => () => {
        if (!verifyTarget()) return false;
        if (typeof offer.completedClass !== 'string' || !COMPLETED_CLASS_RE.test(offer.completedClass)) {
          return false;
        }
        if (active !== entry || entry.snapshotToken !== reqToken || (entry.interactionEpoch || 0) !== reqEpoch) {
          return false;
        }
        const cls = offer.completedClass;
        const alreadyHad = btn.classList?.contains?.(cls) === true;
        btn.classList?.add?.(cls);
        if (!alreadyHad) {
          if (!entry.completedMarks) entry.completedMarks = new Map();
          let set = entry.completedMarks.get(btn);
          if (!set) {
            set = new Set();
            entry.completedMarks.set(btn, set);
          }
          set.add(cls);
        }
        return true;
      };
      const emit = () => {
        if (active !== entry || entry.snapshotToken !== entry.boundToken) return;
        const reqToken = entry.snapshotToken;
        const reqEpoch = entry.interactionEpoch || 0;
        const verifyTarget = makeVerifyTarget(reqToken, reqEpoch);
        if (!verifyTarget()) return;
        const markCompleted = makeMarkCompleted(reqToken, reqEpoch, verifyTarget);
        onDraftOfferRequest({
          offer,
          panelId: draftOffers.panelId,
          scope: { ...scope },
          revision,
          requestGeneration,
          activeGeneration,
          snapshotToken: reqToken,
          interactionEpoch: reqEpoch,
          verifyTarget,
          markCompleted
        });
      };
      const onKeydown = ev => {
        if (!ev || ev.isTrusted !== true) return;
        if (ev.key !== 'Enter' || ev.repeat) return;
        if (ev.altKey || ev.ctrlKey || ev.metaKey || ev.shiftKey || ev.defaultPrevented) return;
        ev.preventDefault?.();
        ev.stopPropagation?.();
        suppressClick = true;
        if (suppressTimer !== null) clearTimeout(suppressTimer);
        suppressTimer = setTimeout(clearSuppress, 400);
        emit();
      };
      const onKeyup = ev => {
        if (ev?.key === 'Enter') clearSuppress();
      };
      const onClick = ev => {
        if (!ev || ev.isTrusted !== true) return;
        if (suppressClick) {
          clearSuppress();
          ev.preventDefault?.();
          return;
        }
        emit();
      };
      btn.addEventListener?.('keydown', onKeydown);
      btn.addEventListener?.('keyup', onKeyup);
      btn.addEventListener?.('click', onClick);
      disposers.push(() => {
        clearSuppress();
        btn.removeEventListener?.('keydown', onKeydown);
        btn.removeEventListener?.('keyup', onKeyup);
        btn.removeEventListener?.('click', onClick);
        btn.removeAttribute?.('data-rph-draft-offer-index');
        btn.disabled = prevDisabledProp;
        if (prevHadDisabledAttr) btn.setAttribute?.('disabled', prevDisabledAttr ?? '');
        else btn.removeAttribute?.('disabled');
        if (prevAriaDisabled !== null && prevAriaDisabled !== undefined) btn.setAttribute?.('aria-disabled', prevAriaDisabled);
        else btn.removeAttribute?.('aria-disabled');
        if (prevTitle !== null && prevTitle !== undefined) btn.setAttribute?.('title', prevTitle);
        else btn.removeAttribute?.('title');
        btn.tabIndex = prevTabIndex;
      });
    }

    const win = bodyEl.ownerDocument?.defaultView || globalThis;
    if (typeof win?.MutationObserver === 'function') {
      try {
        const observer = new win.MutationObserver(mutations => {
          const relevant = Array.from(mutations || []).some(m => (
            !(m.type === 'attributes' && (m.attributeName === 'data-rph-draft-offer-index' || m.attributeName === 'tabindex'))
          ));
          if (relevant) invalidateInteraction();
        });
        observer.observe(bodyEl, { subtree: true, childList: true, characterData: true, attributes: true });
        disposers.push(() => observer.disconnect());
      } catch { /* ignore */ }
    }
    entry.boundToken = entry.snapshotToken;
    entry.cleanupOfferListeners = () => {
      for (const dispose of disposers) dispose();
    };
  }

  function sync({ container = null, getContainer = null, playSnapshot = null, response = null, options = {}, onDraftOfferRequest = null, onClearPendingOffer = null, onUnmount = null } = {}) {
    const snap = response ?? playSnapshot;
    const panel = selectPassiveDeclarativePanel(snap, options);
    if (!panel) {
      const hadActive = Boolean(active);
      unmount();
      if (!hadActive && typeof onUnmount === 'function') {
        try { onUnmount({ placement: null, panelId: null, container: null }); } catch { /* ignore */ }
      }
      if (typeof onClearPendingOffer === 'function') {
        try { onClearPendingOffer(); } catch { /* ignore */ }
      }
      return { mounted: false, panelId: null };
    }
    const draftOffers = selectPassiveDraftOffers(snap, options);
    const scope = snap.stShellState.scope;
    const scopeKey = [
      scope.workspaceId,
      scope.runtimeId,
      scope.workId,
      scope.sessionId,
      scope.branchId
    ].join('::');
    const canPotentiallyReuse = Boolean(
      active
      && active.scopeKey === scopeKey
      && active.panelId === panel.id
      && active.placement === panel.placement
      && active.wrapper?.isConnected !== false
      && active.container?.isConnected !== false
    );
    if (active && !canPotentiallyReuse) {
      unmount();
    }
    let targetContainer = typeof getContainer === 'function' ? getContainer(panel.placement, panel) : container;
    if (!targetContainer || targetContainer.isConnected === false) {
      const hadActive = Boolean(active);
      unmount();
      if (!hadActive && typeof onUnmount === 'function') {
        try { onUnmount({ placement: panel.placement, panelId: panel.id, container: targetContainer || null }); } catch { /* ignore */ }
      }
      if (typeof onClearPendingOffer === 'function') {
        try { onClearPendingOffer(); } catch { /* ignore */ }
      }
      return { mounted: false, panelId: null };
    }
    const revision = String(snap.revision ?? '');
    const stateCardId = snap.stShellState?.cardIdentity;
    const cardIdentityKey = stateCardId && typeof stateCardId === 'object'
      ? [
          stateCardId.workspaceId || '',
          stateCardId.runtimeId || '',
          stateCardId.workId || '',
          stateCardId.cardRevision || ''
        ].join('::')
      : '';
    const generationKey = `${options.requestGeneration ?? ''}::${options.activeGeneration ?? ''}`;
    const signature = `${panel.placement}::${panel.source || ''}::${panel.id}::${panel.html.length}::${panel.css.length}::${panel.html}::${panel.css}`;
    const nextToken = ++syncSeq;

    if (
      active
      && active.scopeKey === scopeKey
      && active.panelId === panel.id
      && active.placement === panel.placement
      && active.wrapper?.isConnected !== false
      && active.wrapper?.parentNode === targetContainer
      && active.signature === signature
    ) {
      clearPending(active);
      if (
        active.revision !== revision
        || active.cardIdentityKey !== cardIdentityKey
        || active.generationKey !== generationKey
      ) {
        clearCompletedMarks(active);
      }
      active.revision = revision;
      active.cardIdentityKey = cardIdentityKey;
      active.generationKey = generationKey;
      active.mountedSnapshot = snap;
      active.mountedOptions = options;
      active.mountedPanelSource = panel.source ?? null;
      active.mountedPanelId = panel.id;
      active.mountedPanelHtml = panel.html;
      active.mountedPanelCss = panel.css;
      active.snapshotToken = nextToken;
      if (typeof onClearPendingOffer === 'function') active.clearPendingCb = onClearPendingOffer;
      if (typeof onUnmount === 'function') active.onUnmount = onUnmount;
      if (active.wrapper.dataset) active.wrapper.dataset.passivePanelRevision = revision;
      bindDraftOffers(active, draftOffers, {
        scope,
        revision,
        requestGeneration: options.requestGeneration,
        activeGeneration: options.activeGeneration,
        onDraftOfferRequest
      });
      return {
        mounted: true,
        reused: true,
        panelId: panel.id,
        placement: panel.placement,
        ...(panel.source ? { source: panel.source } : {}),
        snapshotToken: nextToken
      };
    }

    const safeCss = sanitizePassiveCss(panel.css);
    const safeHtml = sanitizePassiveHtml(panel.html);

    if (
      active
      && active.scopeKey === scopeKey
      && active.panelId === panel.id
      && active.placement === panel.placement
      && active.wrapper?.isConnected !== false
      && active.wrapper?.parentNode === targetContainer
    ) {
      clearPending(active);
      clearCompletedMarks(active);
      cleanupListeners(active);
      const checkedRadios = captureCheckedRadios(active.bodyEl);
      const openDetails = captureOpenDetails(active.bodyEl);
      active.styleEl.textContent = safeCss;
      active.bodyEl.innerHTML = safeHtml;
      restoreCheckedRadios(active.bodyEl, checkedRadios);
      restoreOpenDetails(active.bodyEl, openDetails);
      active.signature = signature;
      active.revision = revision;
      active.cardIdentityKey = cardIdentityKey;
      active.generationKey = generationKey;
      active.mountedSnapshot = snap;
      active.mountedOptions = options;
      active.mountedPanelSource = panel.source ?? null;
      active.mountedPanelId = panel.id;
      active.mountedPanelHtml = panel.html;
      active.mountedPanelCss = panel.css;
      active.snapshotToken = nextToken;
      if (typeof onClearPendingOffer === 'function') active.clearPendingCb = onClearPendingOffer;
      if (typeof onUnmount === 'function') active.onUnmount = onUnmount;
      if (active.wrapper.dataset) active.wrapper.dataset.passivePanelRevision = revision;
      bindDraftOffers(active, draftOffers, {
        scope,
        revision,
        requestGeneration: options.requestGeneration,
        activeGeneration: options.activeGeneration,
        onDraftOfferRequest
      });
      return {
        mounted: true,
        reused: false,
        updated: true,
        panelId: panel.id,
        placement: panel.placement,
        ...(panel.source ? { source: panel.source } : {}),
        snapshotToken: nextToken
      };
    }

    if (active) {
      unmount();
      if (targetContainer.isConnected === false && typeof getContainer === 'function') {
        targetContainer = getContainer(panel.placement, panel);
      }
      if (!targetContainer || targetContainer.isConnected === false) {
        if (typeof onClearPendingOffer === 'function') {
          try { onClearPendingOffer(); } catch { /* ignore */ }
        }
        return { mounted: false, panelId: null };
      }
    }
    const doc = targetContainer.ownerDocument || globalThis.document;
    const wrapper = doc.createElement('div');
    wrapper.className = 'rph-passive-declarative-panel';
    if (wrapper.dataset) {
      wrapper.dataset.passivePanelId = panel.id;
      wrapper.dataset.passivePanelMode = 'passive-state/v1';
      wrapper.dataset.passivePanelPlacement = panel.placement;
      if (panel.source) wrapper.dataset.passivePanelSource = panel.source;
      wrapper.dataset.passivePanelRevision = revision;
    }
    let shadowRoot = null;
    if (typeof wrapper.attachShadow === 'function') {
      try {
        shadowRoot = wrapper.shadowRoot || wrapper.attachShadow({ mode: 'open' });
      } catch {
        shadowRoot = null;
      }
    }
    if (!shadowRoot) {
      if (typeof onUnmount === 'function') {
        try { onUnmount({ placement: panel.placement, panelId: panel.id, container: targetContainer }); } catch { /* ignore */ }
      }
      if (typeof onClearPendingOffer === 'function') {
        try { onClearPendingOffer(); } catch { /* ignore */ }
      }
      return { mounted: false, panelId: null, isolated: false };
    }
    const styleEl = doc.createElement('style');
    styleEl.setAttribute('data-passive-panel-style', panel.id);
    styleEl.textContent = safeCss;
    const bodyEl = doc.createElement('div');
    bodyEl.className = 'rph-passive-declarative-body';
    bodyEl.innerHTML = safeHtml;
    shadowRoot.appendChild(styleEl);
    shadowRoot.appendChild(bodyEl);
    targetContainer.appendChild(wrapper);
    active = {
      scopeKey,
      panelId: panel.id,
      placement: panel.placement,
      container: targetContainer,
      signature,
      revision,
      cardIdentityKey,
      generationKey,
      mountedSnapshot: snap,
      mountedOptions: options,
      mountedPanelSource: panel.source ?? null,
      mountedPanelId: panel.id,
      mountedPanelHtml: panel.html,
      mountedPanelCss: panel.css,
      snapshotToken: nextToken,
      boundToken: nextToken,
      wrapper,
      shadowRoot,
      styleEl,
      bodyEl,
      completedMarks: new Map(),
      cleanupOfferListeners: null,
      clearPendingCb: typeof onClearPendingOffer === 'function' ? onClearPendingOffer : null,
      onUnmount: typeof onUnmount === 'function' ? onUnmount : null
    };
    bindDraftOffers(active, draftOffers, {
      scope,
      revision,
      requestGeneration: options.requestGeneration,
      activeGeneration: options.activeGeneration,
      onDraftOfferRequest
    });
    return {
      mounted: true,
      reused: false,
      panelId: panel.id,
      placement: panel.placement,
      ...(panel.source ? { source: panel.source } : {}),
      isolated: true,
      snapshotToken: nextToken
    };
  }

  return {
    sync,
    unmount,
    isMounted: () => Boolean(active),
    getActivePanelId: () => active?.panelId || null,
    getActivePlacement: () => active?.placement || null,
    getActivePanelSource: () => active?.mountedPanelSource ?? null,
    getSnapshotToken: () => active?.snapshotToken || 0
  };
}

// ==================== ECO-23: append-draft/v1 Pure Contracts ====================

function isPassiveButtonVisible(el) {
  if (!el || el.hidden === true) return false;
  if (typeof el.getAttribute === 'function') {
    if (el.getAttribute('hidden') !== null && el.getAttribute('hidden') !== undefined) return false;
    if (el.getAttribute('aria-hidden') === 'true') return false;
  }
  const style = el.style;
  if (style) {
    if (String(style.display || '').trim().toLowerCase() === 'none') return false;
    if (String(style.visibility || '').trim().toLowerCase() === 'hidden') return false;
  }
  return true;
}

function matchesOfferDirectChildren(el, offer) {
  const children = Array.isArray(el?.children)
    ? el.children
    : Array.from(el?.children || []);
  if (children.length !== 2) return false;
  const labelText = String(children[0]?.textContent ?? '').trim();
  const cmdText = String(children[1]?.textContent ?? '').trim();
  return labelText === offer.label && cmdText === offer.text;
}

function isValidCardIdentity(id) {
  if (!id || typeof id !== 'object' || Array.isArray(id)) return false;
  for (const field of ['workspaceId', 'runtimeId', 'workId', 'cardRevision']) {
    if (typeof id[field] !== 'string' || !id[field]) return false;
  }
  return true;
}

function cardIdentitiesEqual(a, b) {
  return (
    a.workspaceId === b.workspaceId
    && a.runtimeId === b.runtimeId
    && a.workId === b.workId
    && a.cardRevision === b.cardRevision
  );
}

const COMPLETED_CLASS_RE = /^[A-Za-z_][A-Za-z0-9_-]*$/;

export function selectPassiveDraftOffers(inputOrSnapshot, maybeOpts = undefined) {
  const panel = selectPassiveDeclarativePanel(inputOrSnapshot, maybeOpts);
  if (!panel) return null;
  if (panel.placement !== 'bottom' || panel.source === 'verified-top/v1') return null;
  const isSingleObj = maybeOpts === undefined
    && inputOrSnapshot
    && typeof inputOrSnapshot === 'object'
    && Object.hasOwn(inputOrSnapshot, 'response');
  const playSnapshot = isSingleObj ? inputOrSnapshot.response : inputOrSnapshot;
  const opts = isSingleObj ? inputOrSnapshot : (maybeOpts || {});
  const expectedScope = opts.expectedScope;
  if (!expectedScope || typeof expectedScope !== 'object') return null;

  const stateCardId = playSnapshot?.stShellState?.cardIdentity;
  if (!isValidCardIdentity(stateCardId)) return null;
  if (
    stateCardId.workspaceId !== expectedScope.workspaceId
    || stateCardId.runtimeId !== expectedScope.runtimeId
    || stateCardId.workId !== expectedScope.workId
  ) {
    return null;
  }
  if (!isValidCardIdentity(playSnapshot.cardUiIdentity)) return null;
  if (!cardIdentitiesEqual(playSnapshot.cardUiIdentity, stateCardId)) return null;
  if (playSnapshot.cardRevision !== undefined) {
    if (typeof playSnapshot.cardRevision !== 'string' || !playSnapshot.cardRevision) return null;
    if (playSnapshot.cardRevision !== stateCardId.cardRevision) return null;
  }
  if (opts.expectedCardIdentity !== undefined && opts.expectedCardIdentity !== null) {
    if (!isValidCardIdentity(opts.expectedCardIdentity)) return null;
    if (!cardIdentitiesEqual(opts.expectedCardIdentity, stateCardId)) return null;
  }
  if (opts.expectedCardRevision !== undefined && opts.expectedCardRevision !== null) {
    if (typeof opts.expectedCardRevision !== 'string' || !opts.expectedCardRevision) return null;
    if (stateCardId.cardRevision !== opts.expectedCardRevision) return null;
  }

  const raw = playSnapshot?.stShellState?.passiveDraftOffers;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  if (raw.mode !== 'append-draft/v1') return null;
  if (raw.panelId !== panel.id) return null;
  if (!Array.isArray(raw.offers) || raw.offers.length === 0) return null;

  const seen = new Set();
  const normalized = [];
  for (const item of raw.offers) {
    if (!item || typeof item !== 'object') return null;
    if (!Number.isSafeInteger(item.index) || item.index < 0) return null;
    if (seen.has(item.index)) return null;
    if (typeof item.label !== 'string' || typeof item.text !== 'string') return null;
    const label = item.label.trim();
    const text = item.text.trim();
    if (!label || !text) return null;
    let completedClass;
    if (panel.source === 'verified-controls/v1') {
      if (typeof item.completedClass !== 'string' || !COMPLETED_CLASS_RE.test(item.completedClass)) {
        return null;
      }
      completedClass = item.completedClass;
    } else if (item.completedClass !== undefined) {
      if (typeof item.completedClass !== 'string' || !COMPLETED_CLASS_RE.test(item.completedClass)) {
        return null;
      }
      completedClass = item.completedClass;
    }
    seen.add(item.index);
    normalized.push(Object.freeze({
      index: item.index,
      label,
      text,
      ...(completedClass !== undefined ? { completedClass } : {})
    }));
  }
  return Object.freeze({
    mode: 'append-draft/v1',
    panelId: panel.id,
    offers: Object.freeze(normalized)
  });
}

export function appendPassiveDraftText(draft, text) {
  if (typeof text !== 'string') return null;
  const cleanText = text.trim();
  if (!cleanText) return null;
  const current = typeof draft === 'string' ? draft : '';
  if (current === '') return cleanText;
  return `${current.trimEnd()}\n${cleanText}`;
}

export function applyConfirmedPassiveDraftToInput(inputEl, text, { expectedDraft = '', hasEdited = false } = {}) {
  if (!inputEl || inputEl.isConnected === false) return { applied: false, reason: 'INPUT_MISSING' };
  if (inputEl.disabled || inputEl.readOnly) return { applied: false, reason: 'INPUT_READONLY' };
  if (hasEdited === true) return { applied: false, reason: 'DRAFT_EDITED' };
  if (typeof expectedDraft !== 'string' || inputEl.value !== expectedDraft) {
    return { applied: false, reason: 'DRAFT_CHANGED' };
  }
  const next = appendPassiveDraftText(expectedDraft, text);
  if (next === null) return { applied: false, reason: 'TEXT_EMPTY' };
  inputEl.value = next;
  const EventCtor = inputEl.ownerDocument?.defaultView?.Event || globalThis.Event;
  if (typeof EventCtor === 'function' && typeof inputEl.dispatchEvent === 'function') {
    inputEl.dispatchEvent(new EventCtor('input', { bubbles: true }));
  }
  inputEl.focus?.();
  if (typeof inputEl.setSelectionRange === 'function') {
    inputEl.setSelectionRange(next.length, next.length);
  }
  return { applied: true, value: next };
}

/** Position the sheet above the measured bottom navigation, including wrapped footer text. */
export function observeMobileNavigationDrawer(host) {
  const sidebar = host.querySelector('.app-sidebar'), win = host.ownerDocument.defaultView;
  if (!sidebar || !win) return () => {};
  const measure = () => host.style.setProperty('--mobile-navigation-height', `${Math.ceil(sidebar.getBoundingClientRect().height)}px`);
  const observer = typeof win.ResizeObserver === 'function' ? new win.ResizeObserver(measure) : null;
  observer?.observe(sidebar); win.addEventListener('resize', measure); measure();
  return () => { observer?.disconnect(); win.removeEventListener('resize', measure); host.style.removeProperty('--mobile-navigation-height'); };
}

// Phone layout only: the same rules as dsh-tavern's mobile shell.
// Never treat a touch laptop as a phone — the breakpoint is width only.
const MOBILE_QUERY = '(max-width: 767px)';
// Visual viewport shorter than the layout viewport by this much means the keyboard is up.
const KEYBOARD_INSET_MIN = 8;
// Android IME animation is ~250ms; keep re-measuring for 450ms after focus change.
const KEYBOARD_SETTLE_MS = 450;
// One-line → multi-line collapse needs 20px margin, or the composer flickers at the boundary.
const COMPOSER_HYSTERESIS_PX = 20;
const COMPOSER_INPUT_SELECTOR = '#island-textarea';
const COMPOSER_CARD_SELECTOR = '.input-island';

function setAttr(el, name, on) {
  if (!el || typeof el.setAttribute !== 'function') return;
  if (on) el.setAttribute(name, 'true');
  else el.removeAttribute(name);
}

function measureText(win, doc, text, style, fontSize) {
  if (!text) return 0;
  try {
    const canvas = doc.createElement('canvas');
    const ctx = canvas && typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
    if (ctx) {
      ctx.font = `${(style && style.fontWeight) || '400'} ${fontSize}px ${(style && style.fontFamily) || 'sans-serif'}`;
      return ctx.measureText(text).width;
    }
  } catch (_) {}
  return text.length * fontSize;
}

/**
 * Keyboard-safe mobile shell + composer hysteresis.
 *
 * - `--rph-shell-height`: the phone shell is pinned to the visual viewport while
 *   the keyboard is up, so the bottom input island sits above it instead of under it.
 * - `--rph-keyboard-inset`: how much of the raw layout viewport the keyboard covers;
 *   fixed-position overlays (the card drawer) lift by this amount.
 * - The island textarea expands only when the draft actually wraps, and collapses
 *   only once it is 20px narrower than the compact column, so it never oscillates.
 *
 * Returns a disposer. Does nothing outside the ≤767px breakpoint.
 */
export function installMobileViewport(host) {
  const win = host && host.ownerDocument ? host.ownerDocument.defaultView : null;
  const doc = host && host.ownerDocument;
  if (!host || !doc || !win) return () => {};
  const query = typeof win.matchMedia === 'function' ? win.matchMedia(MOBILE_QUERY) : null;
  const vv = win.visualViewport;
  const keyboard = win.navigator && win.navigator.virtualKeyboard;
  let frame = 0, chaseFrame = 0, chaseUntil = 0, composerFrame = 0, disposed = false;
  let multiline = false, compactWidth = 0;

  function clearShell() {
    for (const name of ['--rph-shell-height', '--rph-keyboard-inset', '--rph-vv-top']) host.style.removeProperty(name);
  }

  function syncShell() {
    frame = 0;
    if (disposed) return;
    if (!query || !query.matches) { clearShell(); resetComposer(); return; }
    // Pinch-zoom keeps the current layout for panning; do not read it as a keyboard.
    if (vv && Math.abs((vv.scale || 1) - 1) > 0.02) return;
    const layoutH = Number(win.innerHeight) || 0;
    const visualH = vv && Number(vv.height) > 0 ? Number(vv.height) : layoutH;
    if (!(layoutH > 0) || !(visualH > 0)) return;
    const diff = Math.round(layoutH - visualH);
    const keyboardUp = diff >= KEYBOARD_INSET_MIN;
    host.style.setProperty('--rph-shell-height', keyboardUp ? `${Math.round(visualH)}px` : '100dvh');
    host.style.setProperty('--rph-keyboard-inset', `${keyboardUp ? diff : 0}px`);
    host.style.setProperty('--rph-vv-top', `${vv ? Math.round(Number(vv.offsetTop) || 0) : 0}px`);
  }

  function schedule() {
    if (!disposed && !frame) frame = win.requestAnimationFrame(syncShell);
  }

  function chase() {
    chaseFrame = 0;
    if (disposed) return;
    syncShell();
    if (Date.now() < chaseUntil) chaseFrame = win.requestAnimationFrame(chase);
  }

  function chaseFor(ms) {
    if (disposed) return;
    chaseUntil = Math.max(chaseUntil, Date.now() + ms);
    if (!chaseFrame) chaseFrame = win.requestAnimationFrame(chase);
  }

  function immediate() {
    syncShell();
    chaseFor(KEYBOARD_SETTLE_MS);
    scheduleComposer();
  }

  function onViewportChange() {
    syncShell();
    chaseFor(KEYBOARD_SETTLE_MS);
  }

  function isKeyboardTarget(target) {
    if (!target || target.nodeType !== 1) return false;
    if (target.isContentEditable) return true;
    const tag = String(target.tagName || '').toUpperCase();
    if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
    if (tag === 'INPUT') {
      const type = String(target.type || 'text').toLowerCase();
      return !/^(button|checkbox|color|file|hidden|image|radio|range|reset|submit)$/.test(type);
    }
    const ce = typeof target.getAttribute === 'function' ? target.getAttribute('contenteditable') : null;
    return ce === '' || ce === 'true' || ce === 'plaintext-only';
  }

  function onFocusChange(event) {
    if (isKeyboardTarget(event && event.target)) immediate();
  }

  function evaluateComposer() {
    composerFrame = 0;
    if (disposed) return;
    if (!query || !query.matches) return;
    const input = host.querySelector(COMPOSER_INPUT_SELECTOR);
    if (!input) return;
    const card = input.closest(COMPOSER_CARD_SELECTOR) || input.parentElement;
    const value = String(input.value || '').replace(/\r\n?/g, '\n').replace(/[​﻿]/g, '');
    const style = win.getComputedStyle(input);
    const fontSize = parseFloat(style.fontSize) || 16;
    const parsedLine = parseFloat(style.lineHeight);
    const lineHeight = Number.isFinite(parsedLine) && parsedLine > 0 ? parsedLine : fontSize * 1.45;
    const padX = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
    const padY = (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0);
    const compactHeight = Math.max(28, Math.round(lineHeight + padY + 4));
    const maxHeight = parseFloat(style.maxHeight) || 108;
    const clientWidth = Number(input.clientWidth) || 0;
    if (clientWidth > 0) compactWidth = Math.max(48, clientWidth - padX);
    const trimmed = value.trim();
    const explicitMulti = value.replace(/\n+$/, '').includes('\n');

    let next = multiline;
    if (!trimmed.length) next = false;
    else if (explicitMulti) next = true;
    else if (!multiline) next = compactWidth > 0 && measureText(win, doc, trimmed, style, fontSize) > compactWidth;
    else next = compactWidth <= 0 || measureText(win, doc, trimmed, style, fontSize) > compactWidth - COMPOSER_HYSTERESIS_PX;

    multiline = next;
    setAttr(card, 'data-mobile-multiline', next);
    // Reset before measuring so scrollHeight reports the real draft height.
    input.style.height = '';
    if (!next) {
      input.style.height = `${compactHeight}px`;
      return;
    }
    input.style.height = 'auto';
    const contentHeight = Number(input.scrollHeight) || 0;
    input.style.height = `${Math.min(maxHeight, Math.max(compactHeight, contentHeight))}px`;
  }

  function scheduleComposer() {
    if (disposed || composerFrame) return;
    composerFrame = win.requestAnimationFrame(evaluateComposer);
  }

  function resetComposer() {
    multiline = false;
    const input = host.querySelector(COMPOSER_INPUT_SELECTOR);
    if (input) {
      input.style.height = '';
      setAttr(input.closest(COMPOSER_CARD_SELECTOR) || input.parentElement, 'data-mobile-multiline', false);
    }
  }

  // Textarea is static frozen HTML; bind once and re-resolve after host remounts.
  const input = host.querySelector(COMPOSER_INPUT_SELECTOR);
  input?.addEventListener('input', scheduleComposer);
  input?.addEventListener('change', scheduleComposer);
  input?.addEventListener('compositionend', scheduleComposer);
  input?.addEventListener('focus', scheduleComposer);
  const resizeObserver = typeof win.ResizeObserver === 'function' && input ? new win.ResizeObserver(scheduleComposer) : null;
  resizeObserver?.observe(input);

  win.addEventListener('resize', onViewportChange);
  win.addEventListener('orientationchange', immediate);
  doc.addEventListener('focusin', onFocusChange);
  doc.addEventListener('focusout', onFocusChange);
  vv?.addEventListener('resize', onViewportChange);
  vv?.addEventListener('scroll', onViewportChange);
  if (keyboard && typeof keyboard.addEventListener === 'function') keyboard.addEventListener('geometrychange', onViewportChange);
  query?.addEventListener?.('change', immediate);
  syncShell();
  evaluateComposer();

  return () => {
    disposed = true;
    if (frame) win.cancelAnimationFrame(frame);
    if (chaseFrame) win.cancelAnimationFrame(chaseFrame);
    if (composerFrame) win.cancelAnimationFrame(composerFrame);
    resizeObserver?.disconnect();
    input?.removeEventListener('input', scheduleComposer);
    input?.removeEventListener('change', scheduleComposer);
    input?.removeEventListener('compositionend', scheduleComposer);
    input?.removeEventListener('focus', scheduleComposer);
    win.removeEventListener('resize', onViewportChange);
    win.removeEventListener('orientationchange', immediate);
    doc.removeEventListener('focusin', onFocusChange);
    doc.removeEventListener('focusout', onFocusChange);
    vv?.removeEventListener('resize', onViewportChange);
    vv?.removeEventListener('scroll', onViewportChange);
    if (keyboard && typeof keyboard.removeEventListener === 'function') keyboard.removeEventListener('geometrychange', onViewportChange);
    query?.removeEventListener?.('change', immediate);
    resetComposer();
    clearShell();
  };
}

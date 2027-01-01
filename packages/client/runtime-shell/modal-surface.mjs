// Unified thin modal surface & ordered interaction stack shared by v17 desktop and v27 mobile.
// Preserves each dialog's own cancel lock, internal back history, and DOM selectors.

const STYLE_ID = 'rph-modal-surface-styles';
const stack = [];

const SURFACE_CSS = `
dialog.rph-modal-surface {
  box-sizing: border-box;
  margin: auto;
  color: var(--text-primary, CanvasText);
  background: var(--bg-elevated, var(--bg-surface, Canvas));
  border: 1px solid var(--border-subtle, rgba(128, 140, 160, 0.24));
  border-radius: var(--radius-lg, 18px);
  box-shadow: 0 18px 60px rgba(10, 32, 38, 0.19), 0 2px 8px rgba(10, 32, 38, 0.06);
  font-family: var(--font-ui, system-ui, -apple-system, "Segoe UI", sans-serif);
  font-size: 14.5px;
  line-height: 1.6;
  max-width: 94vw;
  max-height: 90dvh;
  overscroll-behavior: contain;
  color-scheme: light;
}
:root[data-theme-mode="dark"] dialog.rph-modal-surface {
  color-scheme: dark;
  box-shadow: 0 26px 76px rgba(0, 0, 0, 0.54), 0 0 0 1px rgba(255, 255, 255, 0.05);
}
dialog.rph-modal-surface::backdrop {
  background: var(--scrim, rgba(12, 20, 36, 0.48));
  animation: rph-scrim-in 160ms ease-out;
}
@keyframes rph-scrim-in { from { opacity: 0; } }
dialog.rph-modal-surface[open] {
  animation: rph-modal-fade-in 210ms cubic-bezier(0.18, 0.76, 0.22, 1);
}
@keyframes rph-modal-fade-in {
  from { opacity: 0; transform: translateY(8px) scale(0.982); }
  to { opacity: 1; transform: translateY(0) scale(1); }
}
@keyframes rph-sheet-slide-up {
  from { transform: translateY(100%); }
  to { transform: none; }
}

dialog.rph-modal-surface :is(input, select, textarea) {
  background: var(--bg-base, var(--bg-surface, transparent));
  color: var(--text-primary, inherit);
  border-color: var(--border-strong, var(--border-subtle, rgba(128, 140, 160, 0.32)));
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
}
dialog.rph-modal-surface :is(input, select, textarea):focus-visible {
  outline: none;
  border-color: var(--accent, #2864b7);
  box-shadow: 0 0 0 3px var(--accent-soft, rgba(40, 100, 183, 0.16));
}
dialog.rph-modal-surface :is(option, optgroup) {
  background: var(--bg-elevated, var(--bg-surface, #ffffff));
  color: var(--text-primary, #182438);
}
dialog.rph-modal-surface button {
  transition: background-color 0.14s ease, border-color 0.14s ease, opacity 0.14s ease, transform 0.1s ease;
}
dialog.rph-modal-surface button:active:not(:disabled) {
  transform: scale(0.985);
}
dialog.rph-modal-surface pre,
dialog.rph-modal-surface code {
  font-family: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace);
}
dialog.rph-modal-surface pre {
  background: var(--bg-base, var(--bg-surface, rgba(128, 140, 160, 0.08)));
  border: 1px solid var(--border-subtle, rgba(128, 140, 160, 0.16));
}

/* Variant: reader (desktop generous modal -> mobile full-screen subpage) */
dialog.rph-modal-surface[data-surface-variant="reader"] {
  width: min(820px, 94vw);
  height: min(820px, 90dvh);
}

/* Variant: sheet (desktop clean modal -> mobile native bottom sheet) */
dialog.rph-modal-surface[data-surface-variant="sheet"] {
  width: min(560px, 94vw);
}

/* Variant: confirm (desktop & mobile compact centered dialog) */
dialog.rph-modal-surface[data-surface-variant="confirm"] {
  width: min(560px, 92vw);
}

@media (max-width: 560px) {
  dialog.rph-modal-surface[data-surface-variant="reader"] {
    width: 100vw !important;
    max-width: 100vw !important;
    height: 100dvh !important;
    max-height: 100dvh !important;
    margin: 0 !important;
    border: 0 !important;
    border-radius: 0 !important;
    box-shadow: none !important;
    padding-top: max(12px, var(--rph-safe-top, env(safe-area-inset-top, 0px))) !important;
    padding-bottom: max(14px, var(--rph-safe-bottom, env(safe-area-inset-bottom, 0px)), var(--rph-ime-offset, var(--rph-ime-bottom, 0px))) !important;
  }
  dialog.rph-modal-surface[data-surface-variant="sheet"] {
    width: 100vw !important;
    max-width: 100vw !important;
    max-height: min(88dvh, calc(100dvh - max(24px, var(--rph-safe-top, env(safe-area-inset-top, 0px))))) !important;
    margin: auto 0 0 0 !important;
    border-left: 0 !important;
    border-right: 0 !important;
    border-bottom: 0 !important;
    border-radius: 20px 20px 0 0 !important;
    padding-bottom: max(16px, var(--rph-safe-bottom, env(safe-area-inset-bottom, 0px)), var(--rph-ime-offset, var(--rph-ime-bottom, 0px))) !important;
  }
  dialog.rph-modal-surface[data-surface-variant="sheet"][open] {
    animation: rph-sheet-slide-up 300ms var(--rph-spring, cubic-bezier(.2,.84,.22,1.04));
  }
  dialog.rph-modal-surface :is(button,select,input:not([type="radio"],[type="checkbox"],[type="hidden"])) { min-height: 44px; }
  dialog.rph-modal-surface button { min-width: 44px; }
  dialog.rph-modal-surface[data-surface-variant="confirm"] {
    width: min(520px, calc(100vw - 24px)) !important;
    max-width: calc(100vw - 24px) !important;
    max-height: min(84dvh, calc(100dvh - max(40px, var(--rph-safe-top, env(safe-area-inset-top, 0px))) - max(20px, var(--rph-safe-bottom, env(safe-area-inset-bottom, 0px)), var(--rph-ime-offset, var(--rph-ime-bottom, 0px))))) !important;
    border-radius: 18px !important;
  }
}
@media (prefers-reduced-motion: reduce) {
  dialog.rph-modal-surface::backdrop,
  dialog.rph-modal-surface[open],
  dialog.rph-modal-surface[data-surface-variant="sheet"][open] {
    animation: none !important;
  }
  dialog.rph-modal-surface :is(input,select,textarea,button) { transition: none; }
  dialog.rph-modal-surface button:active:not(:disabled) { transform: none; }
}
`;

export function ensureModalSurfaceStyles(doc = document) {
  if (!doc?.head) return;
  let style = doc.getElementById(STYLE_ID);
  if (!style) {
    style = doc.createElement('style');
    style.id = STYLE_ID;
    doc.head.append(style);
  }
  if (style.textContent !== SURFACE_CSS) style.textContent = SURFACE_CSS;
}

function pruneClosed() {
  for (let i = stack.length - 1; i >= 0; i--) {
    const entry = stack[i];
    if (!entry.dialog?.isConnected || !entry.dialog.open) stack.splice(i, 1);
  }
}

/**
 * Decorate a native <dialog> with unified themed styling and register it on the
 * ordered top-layer interaction stack (preserving internal back and cancel locks).
 */
export function registerModalSurface(dialog, {
  doc = dialog?.ownerDocument || document,
  variant = 'confirm',
  canClose = () => true,
  onBack = null,
  restoreFocus = true,
} = {}) {
  if (!dialog) return () => {};
  ensureModalSurfaceStyles(doc);
  dialog.classList.add('rph-modal-surface');
  dialog.dataset.surfaceVariant = variant;

  const previousFocus = restoreFocus && doc?.activeElement instanceof HTMLElement ? doc.activeElement : null;
  const entry = { dialog, canClose, onBack };
  const idx = stack.findIndex(item => item.dialog === dialog);
  if (idx >= 0) stack.splice(idx, 1);
  stack.push(entry);

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    const pos = stack.indexOf(entry);
    if (pos >= 0) stack.splice(pos, 1);
    if (previousFocus && previousFocus.isConnected && typeof previousFocus.focus === 'function') {
      try { previousFocus.focus({ preventScroll: true }); } catch {}
    }
  };
  dialog.addEventListener('close', cleanup, { once: true });
  return cleanup;
}

/**
 * Handle hardware/system back gesture for the topmost registered open modal surface.
 * Returns true when an open surface consumed or locked the back event; false when stack is empty.
 */
export function handleModalSurfaceBack() {
  pruneClosed();
  const top = stack.at(-1);
  if (!top) return false;
  if (typeof top.onBack === 'function' && top.onBack()) return true;
  if (typeof top.canClose === 'function' && !top.canClose()) return true;
  if (top.dialog.open) top.dialog.close();
  return true;
}

export function hasOpenModalSurface() {
  pruneClosed();
  return stack.length > 0;
}

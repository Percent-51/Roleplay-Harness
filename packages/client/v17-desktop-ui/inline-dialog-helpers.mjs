// Shared pure keyboard, one-shot submission, receipt verification, and async target
// validity helpers for inline dialogs across v17 desktop and v27 mobile UIs.

export function isImeComposingKeyEvent(ev) {
  return Boolean(ev?.isComposing || ev?.keyCode === 229 || ev?.which === 229);
}

/**
 * Resolve keyboard action inside an inline dialog:
 * - Ignore all keys while IME composing (isComposing or keyCode/which === 229).
 * - Escape cancels.
 * - Enter NEVER overrides focused buttons, links, selects, or [role="button"].
 * - Inside a textarea or multiline dialog, only Ctrl/Cmd+Enter confirms.
 * - Inside a text input, Enter confirms.
 */
export function resolveInlineDialogKeyAction(ev, { multiline = false } = {}) {
  if (!ev || isImeComposingKeyEvent(ev)) return 'ignore';
  if (ev.key === 'Escape') return 'cancel';
  if (ev.key !== 'Enter') return 'ignore';
  const target = ev.target;
  const tag = String(target?.tagName || '').toUpperCase();
  if (tag === 'BUTTON' || tag === 'A' || tag === 'SELECT' || tag === 'OPTION') return 'ignore';
  if (typeof target?.closest === 'function' && target.closest('button, a, select, [role="button"]')) return 'ignore';
  if (tag === 'TEXTAREA' || multiline) {
    return (ev.ctrlKey || ev.metaKey) ? 'confirm' : 'ignore';
  }
  return 'confirm';
}

/**
 * One-shot guard preventing duplicate confirm/cancel execution and locking
 * submission while an async save is in flight.
 */
export function createOneShotDialogGuard() {
  let busy = false;
  let closed = false;
  return {
    isBusy: () => busy,
    isClosed: () => closed,
    beginCancel() {
      if (busy || closed) return false;
      closed = true;
      return true;
    },
    beginConfirm() {
      if (busy || closed) return false;
      busy = true;
      return true;
    },
    endConfirmFailed() {
      if (!closed) busy = false;
    },
    markClosed() {
      busy = false;
      closed = true;
    }
  };
}

export function isVerifiedSaveRegexReceipt(res) {
  return Boolean(res && typeof res === 'object' && typeof res.revision === 'number' && res.entry && typeof res.entry === 'object');
}

export function isVerifiedDeleteRegexReceipt(res, expectedId) {
  if (!res || typeof res !== 'object' || typeof res.revision !== 'number') return false;
  if (expectedId) return res.id === expectedId;
  return typeof res.id === 'string' && res.id.length > 0;
}

/**
 * Re-check captured play target before submitting an async guided-regen dialog.
 */
export function isGuidedRegenTargetStillValid(captured, live) {
  if (!captured || !live) return false;
  return !live.disposed
    && live.nav === 'play'
    && live.mountEpoch === captured.mountEpoch
    && !live.isStreaming
    && !live.hasActivePlayAttempt
    && !live.trialRunning
    && live.cardId === captured.cardId
    && live.sessionId === captured.sessionId
    && live.branchId === captured.branchId
    && live.messageExists === true
    && live.canMutate !== false;
}

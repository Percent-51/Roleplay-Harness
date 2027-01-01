// Serialized before author scripts in an opaque document. These are browser
// globals only: an application's own dialogs and later assignments stay local.
export function installAuthorNotices(notify) {
  const show = (kind, message = '') => notify({ kind, text: String(message) });
  window.alert = function alert(message) { show('alert', message); };
  // A Promise here would be truthy in an ordinary if (confirm(...)). Preserve
  // the sandbox's synchronous non-acceptance, not a simulated player decision.
  window.confirm = function confirm(message) { show('confirm', message); return false; };
  window.prompt = function prompt(message) { show('prompt', message); return null; };
}

// The mount has already checked its private port or lease. Project text only;
// it is neither a host diagnostic nor an instruction to open a system dialog.
export function publishAuthorNotice(element, notice) {
  if (!element?.isConnected || !['alert', 'confirm', 'prompt'].includes(notice?.kind) || typeof notice.text !== 'string') return;
  const { CustomEvent } = element.ownerDocument.defaultView;
  element.dispatchEvent(new CustomEvent('rph:author-notice', {
    bubbles: true, detail: { kind: notice.kind, text: notice.text },
  }));
}

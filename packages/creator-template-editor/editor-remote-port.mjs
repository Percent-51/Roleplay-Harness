import { EditorRemoteInput, parseEditorRemoteResult, EDITOR_PUBLIC_ERRORS, WRITE_OPERATIONS } from './editor-remote-contract.mjs';
const copy = value => JSON.parse(JSON.stringify(value));
const error = (code, message) => Object.assign(new Error(message ?? EDITOR_PUBLIC_ERRORS[code]), { code });
// remoteQuery is the existing mounted query, with its same single service method added.
export async function openRemoteEditorPort({ query, projectId, expected, requestId = () => globalThis.crypto.randomUUID() }) {
  let grantId = null; let released = false; let uncertain = false; let lastState = null;
  async function invoke(operation, input) {
    if (released) throw error('EDITOR_FORBIDDEN');
    if (uncertain && WRITE_OPERATIONS.includes(operation)) throw error('EDITOR_WRITE_UNKNOWN');
    const request = EditorRemoteInput.parse({ operation, projectId, requestId: requestId(),
      ...(operation === 'open' ? { expected } : { grantId }),
      ...(['read', 'propose', 'revise', 'reject', 'confirm'].includes(operation) ? { input } : {}) });
    let result;
    try {
      const envelope = await query.templateEditor(request);
      if (envelope?.ok !== true) {
        // Existing transport envelopes do not prove whether the host had already dispatched.
        if (WRITE_OPERATIONS.includes(operation)) uncertain = true;
        throw error(uncertain ? 'EDITOR_WRITE_UNKNOWN' : envelope?.error?.code === 'CREATOR_PANEL_HOST_UNAVAILABLE' ? 'EDITOR_UNAVAILABLE' : 'EDITOR_ACTION_FAILED');
      }
      result = parseEditorRemoteResult(envelope.value, request);
    } catch (cause) {
      if (cause?.code === 'EDITOR_UNAVAILABLE' || cause?.code === 'EDITOR_WRITE_UNKNOWN') throw cause;
      if (WRITE_OPERATIONS.includes(operation)) uncertain = true;
      throw error(uncertain ? 'EDITOR_WRITE_UNKNOWN' : 'EDITOR_ACTION_FAILED');
    }
    if (result.status === 'error') {
      if (result.outcome === 'unknown') uncertain = true;
      const cause = error(result.error.code, result.error.message);
      if (result.error.location) cause.detail = { location: result.error.location };
      throw cause;
    }
    if (operation === 'open') grantId = result.grantId;
    if (operation === 'open' || operation === 'state' || operation === 'reject') lastState = result.value;
    if (operation === 'confirm' || operation === 'reconcile') lastState = result.value.state;
    if (operation === 'reconcile') uncertain = false;
    return result.value;
  }
  await invoke('open');
  return Object.freeze({
    async getState() {
      // Transport uncertainty is local until explicit reconcile, even if a subsequent read sees a committed version.
      let state;
      try { state = await invoke('state'); }
      catch (cause) { if (!uncertain || !lastState) throw cause; state = copy(lastState); }
      return uncertain ? { ...state, status: 'commit_unknown', uncertainty: { pending: true } } : state;
    },
    describe: () => invoke('describe'), read: input => invoke('read', input), propose: input => invoke('propose', input),
    revise: (binding, operations) => invoke('revise', { binding, operations }),
    reject: (binding, reason) => invoke('reject', { binding, reason }), confirm: binding => invoke('confirm', binding),
    reconcile: () => invoke('reconcile'),
    async release() {
      if (released) return;
      // Do not discard the only recovery handle for an uncertain write.
      if (uncertain || lastState?.status === 'commit_unknown') throw error('EDITOR_WRITE_UNKNOWN');
      await invoke('release'); released = true; lastState = null;
    }
  });
}

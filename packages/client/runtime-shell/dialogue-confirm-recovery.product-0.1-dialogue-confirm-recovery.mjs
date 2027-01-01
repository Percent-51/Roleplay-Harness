import { parseExactBinding, parseExactCheckpoint } from './creator-workbench-remote.mjs';
const bindingKeys = ['projectId','sessionId','requestId','proposalId','baseVersion','baseCandidateSha256','profileSha256','sourceArchiveDigest','changesDigest','digest'];
export function sameConfirmationBinding(left, right) {
  try { const a = parseExactBinding(left), b = parseExactBinding(right); return bindingKeys.every(key => a[key] === b[key]); }
  catch { return false; }
}
export function matchedConfirmationRecord(state, binding) {
  if (!binding || binding.projectId !== state?.projectId) return null;
  return state?.authorRecords?.confirmed?.findLast(row => sameConfirmationBinding(row.binding, binding)) ?? null;
}
// A confirmed record has no ledger head. Only the authoritative idle state can
// supply its current five-key application checkpoint.
export function currentConfirmationCheckpoint(state, binding = null) {
  try {
    const checkpoint = parseExactCheckpoint(state?.checkpoint);
    if (state.status !== 'idle' || state.proposal || state.uncertainty || state.projectId !== checkpoint.projectId
      || !Number.isInteger(state.version) || state.version < 1 || state.version !== checkpoint.version
      || state.candidate?.sha256 !== checkpoint.candidateSha256) return null;
    const row = state.authorRecords?.confirmed?.findLast(item => item.version === state.version
      && item.candidate?.sha256 === state.candidate.sha256 && item.candidate?.bytes === state.candidate.bytes
      && item.binding?.projectId === state.projectId && (!binding || sameConfirmationBinding(item.binding, binding)));
    return row ? checkpoint : null;
  } catch { return null; }
}
export function confirmationReceiptFromState(state, binding, commit = null, confirmationId = undefined) {
  if (!binding) return null; // No captured click: do not invent an attempt identity.
  const confirmed = matchedConfirmationRecord(state, binding)
    || (commit && sameConfirmationBinding(commit.binding, binding) ? commit : null);
  if (confirmed) return { status: 'committed', kind: 'attempt', binding, ...(confirmationId && { confirmationId }),
    checkpoint: currentConfirmationCheckpoint(state, binding) };
  return state?.uncertainty ? { status: 'unknown', kind: 'attempt', binding, ...(confirmationId && { confirmationId }) } : null;
}

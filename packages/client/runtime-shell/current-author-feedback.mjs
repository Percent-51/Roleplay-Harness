const queryKeys = ['id', 'projectId', 'projectDescriptionId', 'sessionId'];
const unknownProposal = error => error?.code === 'UNKNOWN_ERROR' && error.unknown === true && error.commitStatus === 'unknown';
const sameScope = (row, scope) => row.service === scope.service && row.projectId === scope.projectId && row.view === scope.view;

/** Local visible feedback ownership; the original request, Error and terminal stay intact. */
export function createCurrentAuthorFeedback() {
  const requests = new WeakMap();
  return Object.freeze({
    capture(scope, pending) {
      const request = pending?.request;
      if (!scope.service || !scope.view || pending?.projectId !== scope.projectId || !request || typeof request !== 'object') return null;
      const previous = requests.get(request);
      if (previous) return sameScope(previous, scope) ? previous : null;
      const row = { ...scope, request, error: null, stopped: false };
      requests.set(request, row);
      return row;
    },
    visibleFailure(row, error) {
      if (!row || requests.get(row.request) !== row) return error;
      row.error = error;
      // A late public projection remains in the private row, not in the current alert.
      return row.stopped && unknownProposal(error) ? null : error;
    },
    confirmStopped(scope, request, result) {
      const row = request && requests.get(request), query = request?.query;
      if (!row || !sameScope(row, scope) || !result?.ok || !query || Object.keys(query).length !== 4 ||
          query.projectId !== row.projectId || !queryKeys.every(key => typeof query[key] === 'string' && query[key] && result.value?.[key] === query[key])) return null;
      const value = result.value, receipt = value.receipt;
      if (value.state !== 'terminal' || value.status !== 'cancelled' || receipt?.agentDisposed !== true ||
          receipt.ownerRevoked !== true || receipt.leaseReleased !== true || receipt.nativeOutcome?.cancelled !== true ||
          receipt.nativeOutcome.cancelReason !== 'user') return null;
      row.stopped = true;
      // The caller clears only if its visible Error is still this exact object.
      return unknownProposal(row.error) ? row.error : null;
    },
  });
}
import { isDeepStrictEqual } from 'node:util';

/** Owns only captured current-card controls; original USER/Agent/terminal keep their owners. */
export function createCurrentCardAuthorControl({ consumer, dispatch }) {
  const rows = new Map();
  const fail = code => { throw Object.assign(new Error(code), { code }); };
  const queryOf = action => ({ id: action.id, projectId: action.projectId,
    projectDescriptionId: action.descriptionId, sessionId: action.sessionId });
  function locate(query) {
    consumer.userAuthor.assertQuery(query);
    const row = rows.get(query.id);
    if (!row || !isDeepStrictEqual(query, queryOf(row.action))) fail('CURRENT_AUTHOR_STOP_SCOPE');
    return row;
  }
  function readRow(row) {
    const outcome = dispatch.readUserOutcome(queryOf(row.action));
    const receipt = outcome.receipt;
    const status = outcome.state === 'terminal'
      ? receipt.agentDisposed === true && receipt.ownerRevoked === true && receipt.leaseReleased === true
        ? row.sent && !row.cancelError && receipt.nativeOutcome?.cancelled === true && receipt.nativeOutcome.cancelReason === 'user'
          ? 'cancelled' : receipt.status
        : 'cleanup-unknown'
      : outcome.state === 'cleanup-pending' ? 'cleanup-unknown'
        : row.cancelError ? 'cancel-failed' : row.requested ? 'requested' : outcome.state;
    return { ...outcome, operation: row.action.operation, origin: structuredClone(row.action.origin),
      cancelRequested: row.requested, status };
  }
  function send(row) {
    if (row.cancelError) throw row.cancelError;
    if (!row.control || row.sent) return;
    row.sent = true;
    try {
      if (row.control.cancel()?.requested !== true) fail('CURRENT_AUTHOR_STOP_NOT_ACKNOWLEDGED');
    } catch (error) { row.cancelError = error; throw error; }
  }
  return Object.freeze({
    begin() {
      const action = consumer.userAuthor.readAction();
      if (!['current-proposal', 'current-diagnosis'].includes(action.operation) || !action.origin || rows.has(action.id))
        fail('CURRENT_AUTHOR_STOP_SCOPE');
      const row = { action: structuredClone(action), requested: false, sent: false, control: null, cancelError: null };
      rows.set(action.id, row);
      return Object.freeze({ query: Object.freeze(queryOf(action)),
        attachReservation(reservation) {
          if (row.reservation || reservation?.sessionId !== action.sessionId) fail('CURRENT_AUTHOR_STOP_SCOPE');
          dispatch.assertReservation(reservation);
          row.reservation = reservation;
        },
        bind(reservation, control) {
          if (row.control || row.reservation !== reservation) fail('CURRENT_AUTHOR_STOP_SCOPE');
          row.control = reservation.bindAgent(control);
          if (row.requested) send(row);
        } });
    },
    pending({ projectId, projectDescriptionId }) {
      const found = [...rows.values()].filter(row => row.action.projectId === projectId && row.action.descriptionId === projectDescriptionId);
      if (found.length > 1) fail('CURRENT_AUTHOR_STOP_SCOPE');
      return found.length ? Object.freeze(queryOf(found[0].action)) : null;
    },
    stop(query) {
      const row = locate(query), prior = readRow(row);
      if (row.cancelError) throw row.cancelError;
      if (['terminal', 'cleanup-pending'].includes(prior.state)) return prior;
      row.requested = true;
      send(row);
      return readRow(row);
    },
    read(query) { return readRow(locate(query)); },
  });
}

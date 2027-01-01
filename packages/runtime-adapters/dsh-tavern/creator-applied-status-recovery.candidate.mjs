import { isDeepStrictEqual } from 'node:util';
import { check, equalCheckpoint } from '../../../scripts/creator-project-store.mjs';

// Same safe IPC error shape: no arbitrary properties or raw native payloads.
function decodeStatusError(wire) {
  const message = wire?.message || '原生作者失败';
  const error = Array.isArray(wire?.errors)
    ? new AggregateError(wire.errors.map(decodeStatusError), message) : new Error(message);
  error.code = wire?.code || 'DSHT_CREATOR_OWNER';
  if (wire?.cause) error.cause = decodeStatusError(wire.cause);
  if (Object.hasOwn(wire ?? {}, 'candidateWorkId')) error.candidateWorkId = wire.candidateWorkId;
  if (wire?.coldLeaseReleased === true) error.coldLeaseReleased = true;
  return error;
}

/** Only the successful apply getter's explicitly marked status request. No
 * browser ID, generic pending recovery, preview or author continuation. */
export function createAppliedStatusRecovery({ state, getOwner, usable }) {
  let attempt;
  return Object.freeze({
    capture(owner, input, context, isCurrent, origin, checkpoint) {
      if (checkpoint === undefined) return null;
      check(input.operation === 'status' && typeof input.descriptionId === 'string' && input.descriptionId &&
        checkpoint?.projectId === input.projectId, 'CREATOR_APPLIED_STATUS_SCOPE', '状态请求须属于本次应用回执读取');
      equalCheckpoint(checkpoint, checkpoint);
      check(!attempt, 'CREATOR_OWNER_BUSY', '原应用状态读取尚未收束');
      const captured = attempt = { owner, context, isCurrent,
        scope: structuredClone({ projectId: input.projectId, descriptionId: input.descriptionId, origin, checkpoint }) };
      return captured;
    },
    settled(captured, terminal) {
      // The IPC sink must stay synchronous and never throw, including drift.
      if (captured && captured === attempt) captured.terminal = terminal;
    },
    completed(captured) { if (captured && captured === attempt) attempt = undefined; },
    failed(captured, error) {
      if (!captured || captured !== attempt) return;
      if (error?.code === 'DSHT_CREATOR_OWNER_UNKNOWN') { captured.pending = true; captured.error = error; }
      else attempt = undefined;
    },
    async read(scope) {
      const captured = attempt;
      if (!captured?.pending) return null;
      const owner = getOwner();
      const current = () => {
        check(attempt === captured && usable() && getOwner() === captured.owner && captured.isCurrent(),
          'CREATOR_OWNER_CHANGED', '原应用状态请求owner或上下文已变');
        check(state.creatorOpenEpoch === captured.context.openEpoch && state.closeEpoch === captured.context.closeEpoch,
          'CREATOR_OWNER_CHANGED', '原应用状态请求所属开关代已变');
        const origin = captured.scope.origin;
        check(origin === null || state.binding?.confirmed && state.binding.workId === origin.workId && state.binding.sessionId === origin.sessionId,
          'CREATOR_ORIGIN_CHANGED', '原应用状态请求所属原档已变');
        check(isDeepStrictEqual(scope, captured.scope), 'CREATOR_APPLIED_STATUS_SCOPE', '核对不是原应用状态请求');
      };
      current();
      check(!state.creatorLease && !state.creatorMutations && !state.creatorStopping,
        'CREATOR_OWNER_BUSY', '原工坊仍有其他操作');
      check(owner.pendingCount <= 1, 'CREATOR_OWNER_BUSY', '另有原生请求在途，不能收束他人请求');
      const lease = state.creatorLease = {};
      try {
        let terminal = captured.terminal;
        if (!terminal && owner.pendingCount === 1) {
          terminal = await owner.recoverPending();
          current();
        }
        terminal ??= captured.terminal;
        current();
        if (!terminal) throw captured.error;
        check(terminal.operation === 'status' && typeof terminal.requestId === 'string' && typeof terminal.ok === 'boolean' &&
          captured.terminal?.requestId === terminal.requestId,
        'CREATOR_APPLIED_STATUS_SCOPE', '原终态不是本笔状态请求');
        // A settled request may not clear a separate pending owner request.
        check(owner.pendingCount === 0, 'CREATOR_OWNER_BUSY', '原状态终态后仍有其他原生请求');
        attempt = undefined;
        return terminal.ok ? { ok: true, value: terminal.value } : { ok: false, error: decodeStatusError(terminal.error) };
      } finally { if (state.creatorLease === lease) state.creatorLease = null; }
    },
  });
}

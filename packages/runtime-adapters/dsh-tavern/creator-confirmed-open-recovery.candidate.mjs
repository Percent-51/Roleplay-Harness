import { isDeepStrictEqual } from 'node:util';
import { check } from '../../../scripts/creator-project-store.mjs';

/** A recovery reader on the existing binding/owner, never a second requester. */
export function createConfirmedOpenRecovery({ state, getOwner, usable }) {
  let attempt;
  return Object.freeze({
    captureScope() {
      const owner = getOwner();
      check(usable() && owner?.capabilities?.confirmedProjectOpen === true,
        'CREATOR_OWNER_UNAVAILABLE', '本代原确认项目owner未就绪');
      return Object.freeze({ assertCurrent() {
        check(usable() && getOwner() === owner, 'CREATOR_OWNER_CHANGED', '确认项目绑定的原生owner已更换');
      } });
    },
    capture(owner, input, context, isCurrent) {
      if (!['open-confirmed-guided','read-confirmed-guided','read-applied-copy'].includes(input.operation)) return null;
      attempt = { owner, input: structuredClone(input), context, isCurrent, pending: false };
      return attempt;
    },
    completed(captured) { if (captured && attempt === captured) attempt = undefined; },
    settled(captured, terminal) {
      if (captured && attempt === captured && captured.owner === getOwner() && captured.isCurrent()) captured.terminal = terminal;
    },
    failed(captured, error) {
      if (!captured || attempt !== captured) return;
      if (error?.code === 'DSHT_CREATOR_OWNER_UNKNOWN') captured.pending = true;
      else attempt = undefined;
    },
    async read(claim) {
      const captured = attempt, owner = getOwner();
      check(captured?.pending && owner === captured.owner && usable() && captured.isCurrent() &&
        isDeepStrictEqual(claim, { projectId: captured.input.projectId,
          ...(captured.input.operation === 'read-applied-copy' ? {} : { descriptionId: captured.input.descriptionId }),
          checkpoint: captured.input.checkpoint }), 'CREATOR_COLD_OPEN_SCOPE', '核对不属于本代未确认的项目打开');
      check(!state.creatorLease && !state.creatorMutations && !state.creatorStopping,
        'CREATOR_OWNER_BUSY', '原工坊仍有其他操作');
      const lease = state.creatorLease = {};
      const current = () => check(state.creatorLease === lease && getOwner() === owner && usable() &&
        attempt === captured && captured.isCurrent(), 'CREATOR_OWNER_CHANGED', '原打开owner已更换');
      try {
        current();
        let terminal = captured.terminal;
        if (!terminal && owner.pendingCount) {
          try { terminal = await owner.recoverPending(); }
          catch (error) {
            current();
            // The ordinary late ACK can settle between these two observations.
            if (error.code !== 'DSHT_CREATOR_OWNER_RECOVERY_NOT_NEEDED' || owner.pendingCount) throw error;
          }
        }
        current();
        terminal ??= captured.terminal;
        check(terminal && typeof terminal.requestId === 'string', 'CREATOR_COLD_OPEN_TERMINAL_UNAVAILABLE', '本次原请求尚无可消费终态；保留项目，不重派');
        check(terminal.operation === captured.input.operation, 'CREATOR_COLD_OPEN_SCOPE', '原终态不是本次项目操作');
        if (terminal.ok && terminal.operation === 'read-confirmed-guided') terminal = {...terminal,
          value:{...terminal.value,descriptionId:captured.input.descriptionId}};
        if (terminal.ok) check(terminal.value?.projectId === claim.projectId &&
          (terminal.operation === 'read-applied-copy' || terminal.value.descriptionId === claim.descriptionId) && isDeepStrictEqual(terminal.value.checkpoint, claim.checkpoint),
        'CREATOR_COLD_OPEN_SCOPE', '原终态的项目或描述不匹配');
        attempt = undefined;
        return terminal;
      } finally { state.creatorLease = null; }
    },
  });
}

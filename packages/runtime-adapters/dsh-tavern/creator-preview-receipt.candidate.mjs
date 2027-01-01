const text = value => typeof value === 'string' && value.length > 0;
const same = (left, right) => Boolean(left && right && left.runtimeId === 'dsh-tavern' &&
  right.runtimeId === left.runtimeId && right.workId === left.workId && right.sessionId === left.sessionId);
const failure = (code, message) => Object.assign(new Error(message), { code });
const changed = () => failure('CREATOR_ORIGIN_CHANGED', '请回到原存档再核对试玩结果。');
const notFound = () => failure('CREATOR_PREVIEW_RECEIPT_NOT_FOUND', '未核对到可以继续的试玩档。不会重新开局。');

/** A claim belongs to the exact private success result or unknown Error from
 * the binding's sole IPC lease. The browser never receives either object. */
export function createCreatorPreviewReceiptRecovery({ refreshOrigin, listSessions }) {
  const claims = new WeakMap();
  const enabled = owner => typeof refreshOrigin === 'function' && typeof listSessions === 'function' &&
    owner?.capabilities?.recoverPending === true && typeof owner.recoverPending === 'function';

  function remember(error, owner, origin, { operation, projectId, descriptionId }, context) {
    if (error?.code === 'DSHT_CREATOR_OWNER_UNKNOWN' && operation === 'preview' &&
        (origin === null || origin?.runtimeId === 'dsh-tavern') && enabled(owner)) {
      claims.set(error, { owner, origin, projectId, descriptionId, context, pendingOperation: 'preview', nativeFailure: null });
    }
  }

  function rememberConfirmed(result, owner, origin, { operation, projectId, descriptionId }, context) {
    const target = result?.target;
    if (operation !== 'preview' || origin !== null && origin?.runtimeId !== 'dsh-tavern' || !enabled(owner) ||
        target?.runtimeId !== 'dsh-tavern' || target.intent !== 'resume' || !text(target.workId) || !text(target.sessionId) ||
        (origin === null ? result.returnTarget !== null : target.workId === origin.workId || target.sessionId === origin.sessionId ||
          !same(result.returnTarget, origin) || result.returnTarget.intent !== 'resume')) return;
    claims.set(result, { owner, origin, projectId, descriptionId, context, pendingOperation: null, nativeFailure: null,
      confirmedTarget: { runtimeId: target.runtimeId, workId: target.workId, sessionId: target.sessionId } });
  }

  function requireClaim(owner, origin, receipt) {
    const claim = claims.get(receipt);
    if (!enabled(owner) || claim?.owner !== owner || (origin === null ? claim.origin !== null : !same(origin, claim.origin))) {
      throw failure('CREATOR_PREVIEW_RECEIPT_SCOPE', '这次核对不属于当前原档与原制作请求。');
    }
    return claim;
  }

  async function read(owner, origin, receipt, assertCurrent) {
    const claim = requireClaim(owner, origin, receipt);
    assertCurrent();
    if (owner.pendingCount > 1 || owner.pendingCount && !claim.pendingOperation) {
      throw failure('CREATOR_OWNER_BUSY', '另有原生制作回执在途，请等待原操作结束。');
    }
    let status, statusRecovered = false;
    if (owner.pendingCount === 1) {
      const terminal = await owner.recoverPending();
      assertCurrent();
      if (terminal?.operation !== claim.pendingOperation || !text(terminal.requestId) || typeof terminal.ok !== 'boolean') {
        throw failure('CREATOR_PREVIEW_RECEIPT_SCOPE', '原生终态不属于本次核对。');
      }
      claim.pendingOperation = null;
      if (terminal.operation === 'preview' && !terminal.ok) claim.nativeFailure = terminal.error;
      if (terminal.operation === 'status') {
        if (!terminal.ok) throw Object.assign(failure('CREATOR_PREVIEW_STATUS_FAILED', '原状态读取失败，可再次核对；不会重开试玩。'),
          { cause: terminal.error });
        status = terminal.value;
        statusRecovered = true;
      }
    }
    // Zero pending under the original owner means its old reply arrived, or
    // the transport closed. A closed owner cannot answer the status read.
    claim.pendingOperation = null;
    if (origin !== null) {
      const live = await refreshOrigin(origin);
      assertCurrent();
      if (!same(live, origin) || live.readiness !== 'ready') throw changed();
    }
    if (!statusRecovered) {
      try {
        status = await owner.request({ operation: 'status', projectId: claim.projectId, descriptionId: claim.descriptionId });
      } catch (cause) {
        if (cause?.code === 'DSHT_CREATOR_OWNER_UNKNOWN') claim.pendingOperation = 'status';
        throw cause;
      }
      assertCurrent();
    }
    if (status?.revoked === true) throw failure('CREATOR_PROJECT_FORBIDDEN', '原制作授权已撤销。');
    const target = status?.preview?.target;
    if (status?.revoked !== false || status?.applied?.applied !== true || target?.runtimeId !== 'dsh-tavern' ||
        target?.intent !== 'resume' || !text(target.workId) || status.applied.workId !== target.workId || !text(target.sessionId) ||
        status.previewSessionId !== target.sessionId ||
        (origin === null ? status.preview.returnTarget !== null : target.workId === origin.workId || target.sessionId === origin.sessionId ||
          !same(status.preview.returnTarget, origin) || status.preview.returnTarget.intent !== 'resume') ||
        (claim.confirmedTarget && !same(target, claim.confirmedTarget))) throw notFound();
    const sessions = await listSessions({ workId: target.workId });
    assertCurrent();
    if (!sessions.some(row => row.workId === target.workId && row.sessionId === target.sessionId)) throw notFound();
    return { target: { runtimeId: 'dsh-tavern', workId: target.workId, sessionId: target.sessionId, intent: 'resume' },
      nativeFailure: claim.nativeFailure };
  }

  return { enabled, remember, rememberConfirmed, requireClaim, read };
}

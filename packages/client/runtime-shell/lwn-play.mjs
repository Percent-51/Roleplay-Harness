const identity = ['runtimeId', 'workId', 'sessionId', 'branchId'];
const validId = value => typeof value === 'string' && value.trim().length > 0;

function invalid() {
  throw Object.assign(new Error('LWN 存档或分支已变化，请重新读取原档。'), { code: 'PLAY_SCOPE_INVALID' });
}

// 只从发起操作时的快照取值，避免切档后拿到新分支。
function hasScope(snapshot) {
  return snapshot?.protocol === 'lwn/v1' && snapshot.runtimeId === 'cooperative-rp-runtime'
    && identity.every(key => validId(snapshot[key]) && snapshot.memoryScope?.[key] === snapshot[key]);
}

export function lwnScope(snapshot) {
  if (!hasScope(snapshot)) invalid();
  return Object.freeze(Object.fromEntries(identity.map(key => [key, snapshot[key]])));
}

export function hasLwnInterruptedDraft(snapshot) {
  const pending = snapshot?.interruptedRequest;
  return hasScope(snapshot) && snapshot.generation?.state === 'idle' && validId(pending?.requestId) && validId(pending.text)
    && Number.isSafeInteger(pending.turnNumber) && pending.turnNumber >= 0 && pending.turnNumber === snapshot.turnCount;
}

export function lwnRecoveryFork(snapshot) {
  if (!hasLwnInterruptedDraft(snapshot)) invalid();
  const pending = snapshot.interruptedRequest;
  return { ...lwnScope(snapshot), turnNumber: pending.turnNumber, interruptedRequestId: pending.requestId };
}

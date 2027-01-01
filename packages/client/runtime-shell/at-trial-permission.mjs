import { syncInteractionGrants } from './at-panel-dispatch.mjs';

function trialPermissionKey(card, play) {
  const identity = play?.cardUiIdentity, scope = play?.memoryScope;
  if (!play?.trial?.isolated || play.trial.id !== card.workId || !play.sessionId || scope?.sessionId !== play.sessionId ||
      !identity?.workspaceId || !identity.cardRevision || identity.workspaceId !== scope.workspaceId ||
      !['runtimeId', 'workId'].every(key => card[key] === play[key] && card[key] === identity[key] && card[key] === scope[key])) return null;
  return JSON.stringify([play.sessionId, identity.workspaceId, identity.runtimeId, identity.workId, identity.cardRevision]);
}

// Trial grants belong to one opening, never to the library or a subsequent opening with the same ID.
export function createAtTrialPermissionReader({ service, currentSnapshot, render, showToast }) {
  const readOnly = { read: input => service.read(input),
    ...(service?.readBoundWorldbook && { readBoundWorldbook: input => service.readBoundWorldbook(input) }) };
  function refresh(trial, snapshot) {
    const { card } = trial, key = trialPermissionKey(card, snapshot);
    if (key && trial.permission?.key === key) return;
    trial.permission = null;
    if (!key) return;
    const permission = trial.permission = { key };
    const { workspaceId, runtimeId, workId, cardRevision } = snapshot.cardUiIdentity;
    // Keep the safely projected text available while the read is pending.
    const current = () => trial.permission === permission && trialPermissionKey(card, currentSnapshot(trial)) === key;
    void syncInteractionGrants({ service: readOnly, card: { workspaceId, runtimeId, workId, cardRevision }, defaults: false, current,
      publish(grants) { permission.grants = grants; if (!trial.closing) render(); }
    }).catch(error => { if (current() && !trial.closing) showToast(`无法确认试玩权限，已切换为纯文字：${error.message}`); });
  }
  return { readOnly, refresh };
}

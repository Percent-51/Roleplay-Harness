// A display choice is not a grant. In particular, changing it never calls cardUi.decide.
// The client presents one current trial. Keep only its key, never a snapshot
// or a durable preference. A new opening gets a fresh archive binding.
let localTrial;

function preferenceKey(play) {
  const card = play?.cardUiIdentity;
  if (card?.runtimeId === 'sillytavern' && play.stShellState?.compiled?.sessionTemplate?.displaySource !== undefined) return;
  if (!(card?.runtimeId === 'agent-tavern' && play.originalUi?.templates?.length ||
      card?.runtimeId === 'sillytavern' && play.stShellState?.compiled?.sessionTemplate)) return;
  if (play.trial?.isolated) {
    const { archiveBinding: binding, memoryScope: scope } = play;
    if (!binding?.bindingId || !card.cardRevision || play.trial.id !== card.workId ||
        !['workspaceId', 'runtimeId', 'workId', 'sessionId', 'branchId'].every(key => scope?.[key] && scope[key] === binding.scope?.[key]) ||
        !['workspaceId', 'runtimeId', 'workId'].every(key => scope[key] === card[key]) ||
        !['runtimeId', 'workId', 'sessionId'].every(key => scope[key] === play[key])) return;
    return JSON.stringify([binding.bindingId, card.workspaceId, card.runtimeId, card.workId, card.cardRevision,
      play.trial.sourceRevision, play.sessionId, scope.branchId]);
  }
  return `rph:local-templates:${JSON.stringify([card.workspaceId, card.runtimeId, card.workId, card.cardRevision])}`;
}

export function localTemplates(play) {
  const key = preferenceKey(play);
  if (!key) return false;
  if (play.trial?.isolated) return localTrial === key;
  try { return localStorage.getItem(key) === '1'; }
  catch { return false; }
}

const TEMPLATE_SOURCE_KEYS = ['displaySource', 'id', 'title', 'html', 'css', 'script', 'placement', 'order'];

export function sameTemplateSource(mounted, current) {
  const aTpl = mounted?.stShellState?.compiled?.sessionTemplate;
  const bTpl = current?.stShellState?.compiled?.sessionTemplate;
  if (aTpl?.displaySource !== undefined || bTpl?.displaySource !== undefined) {
    if (!aTpl || !bTpl || !mounted?.cardUiIdentity || !current?.cardUiIdentity) return false;
    const mc = mounted.cardUiIdentity, cc = current.cardUiIdentity;
    if (!['workspaceId', 'runtimeId', 'workId', 'cardRevision'].every(k => mc[k] && mc[k] === cc[k])) return false;
    if (mounted.sessionId !== current.sessionId || mounted.memoryScope?.branchId !== current.memoryScope?.branchId) return false;
    if (Boolean(mounted.trial?.isolated) !== Boolean(current.trial?.isolated)) return false;
    if (mounted.trial?.isolated && (mounted.archiveBinding?.bindingId !== current.archiveBinding?.bindingId ||
        mounted.trial.sourceRevision !== current.trial.sourceRevision)) return false;
    return TEMPLATE_SOURCE_KEYS.every(key => aTpl[key] === bTpl[key]);
  }
  const key = preferenceKey(mounted);
  return Boolean(key && current && current.sessionId === mounted.sessionId &&
    current.memoryScope?.branchId === mounted.memoryScope?.branchId && preferenceKey(current) === key);
}

export function chooseLocalTemplates(play, enabled, notify) {
  const key = preferenceKey(play);
  if (!key) return false;
  if (play.trial?.isolated) {
    if (enabled) localTrial = key;
    else if (localTrial === key) localTrial = undefined;
    return true;
  }
  try {
    if (enabled) localStorage.setItem(key, '1');
    else localStorage.removeItem(key);
  } catch {
    notify('无法保存本卡的界面偏好，请检查本地存储。');
    return false;
  }
  return true;
}

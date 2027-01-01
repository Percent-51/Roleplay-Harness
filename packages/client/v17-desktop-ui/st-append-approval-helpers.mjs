// Pure shared helper for ST author-panel append-approval prompts (A3-329-APPEND / 46eab98).
// Never fabricates grants, never auto-replays clicks, and never writes decisions on error or stale mounts.

const CARD_KEYS = ['workspaceId', 'runtimeId', 'workId', 'cardRevision'];

export function isValidAppendApprovalRequest(req) {
  if (!req || typeof req !== 'object') return false;
  if (req.capability !== 'auto_send_message' || req.state !== 'needsApproval') return false;
  if (!req.card || typeof req.card !== 'object') return false;
  for (const key of CARD_KEYS) {
    if (typeof req.card[key] !== 'string' || !req.card[key].trim()) return false;
  }
  if (req.messageId === undefined || req.messageId === null || String(req.messageId).trim() === '') return false;
  return true;
}

export function sameAppendApprovalCardIdentity(a, b) {
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  return CARD_KEYS.every(key => typeof a[key] === 'string' && a[key] === b[key]);
}

export function buildAppendApprovalBannerKey(scope, req) {
  if (!scope || !isValidAppendApprovalRequest(req)) return '';
  return JSON.stringify([
    scope.isTrial ? 'trial' : 'formal',
    scope.workspaceId || req.card.workspaceId || '',
    scope.runtimeId || req.card.runtimeId || '',
    scope.workId || req.card.workId || '',
    scope.sessionId || '',
    scope.branchId || '',
    req.card.cardRevision,
    String(req.messageId)
  ]);
}

export function verifyAppendApprovalStillActive({ capturedReq, capturedScope, freshReq, currentScope }) {
  if (!isValidAppendApprovalRequest(capturedReq) || !isValidAppendApprovalRequest(freshReq)) {
    return { ok: false, reason: 'invalid-request' };
  }
  if (!sameAppendApprovalCardIdentity(capturedReq.card, freshReq.card)) {
    return { ok: false, reason: 'card-identity-changed' };
  }
  if (String(capturedReq.messageId) !== String(freshReq.messageId)) {
    return { ok: false, reason: 'message-changed' };
  }
  if (capturedReq.panelIndex !== undefined && freshReq.panelIndex !== undefined && capturedReq.panelIndex !== freshReq.panelIndex) {
    return { ok: false, reason: 'panel-index-changed' };
  }
  if (!capturedScope || !currentScope) {
    return { ok: false, reason: 'scope-missing' };
  }
  if (
    Boolean(capturedScope.isTrial) !== Boolean(currentScope.isTrial)
    || capturedScope.runtimeId !== currentScope.runtimeId
    || capturedScope.workId !== currentScope.workId
    || capturedScope.sessionId !== currentScope.sessionId
    || (capturedScope.branchId || '') !== (currentScope.branchId || '')
  ) {
    return { ok: false, reason: 'scope-changed' };
  }
  if (currentScope.cardUiIdentity && !sameAppendApprovalCardIdentity(capturedReq.card, currentScope.cardUiIdentity)) {
    return { ok: false, reason: 'live-card-identity-changed' };
  }
  return { ok: true, reason: '' };
}

export function createAppendApprovalBannerElement({ doc, key, req, mobile = false, onDecide, onLater }) {
  const bar = doc.createElement('div');
  bar.className = mobile ? 'm-perm-notice' : 'play-author-panel-notice';
  bar.dataset.stAppendApproval = key;
  bar.dataset.messageId = String(req.messageId);
  bar.setAttribute('role', 'region');
  bar.setAttribute('aria-label', '代发消息权限提示');
  bar.style.cssText = 'display:flex;flex-direction:column;gap:8px;margin-bottom:8px;padding:10px 12px;border-radius:10px;border:1px solid var(--border-subtle, var(--border));background:var(--bg-surface, var(--surface));font-size:12.5px;line-height:1.45;';

  const text = doc.createElement('div');
  text.textContent = '此面板按钮可能会向对话写入玩家消息并触发模型生成（可能产生费用）。未授权时即使面板显示“完成”，消息也未写入存档。';

  const actions = doc.createElement('div');
  actions.style.cssText = 'display:flex;flex-wrap:wrap;gap:6px;align-items:center;';

  const allowBtn = doc.createElement('button');
  allowBtn.type = 'button';
  allowBtn.className = mobile ? 'm-pill-btn is-primary' : 'btn-primary';
  allowBtn.dataset.action = 'st-append-decide';
  allowBtn.dataset.allow = 'true';
  allowBtn.textContent = '允许代发消息';

  const laterBtn = doc.createElement('button');
  laterBtn.type = 'button';
  laterBtn.className = mobile ? 'm-pill-btn' : 'btn-secondary';
  laterBtn.dataset.action = 'st-append-later';
  laterBtn.textContent = '暂缓';

  const denyBtn = doc.createElement('button');
  denyBtn.type = 'button';
  denyBtn.className = mobile ? 'm-pill-btn' : 'btn-secondary';
  denyBtn.dataset.action = 'st-append-decide';
  denyBtn.dataset.allow = 'false';
  denyBtn.textContent = '拒绝';

  const setBusy = busy => {
    allowBtn.disabled = busy;
    laterBtn.disabled = busy;
    denyBtn.disabled = busy;
  };

  let decided = false;
  allowBtn.addEventListener('click', async ev => {
    ev.stopPropagation();
    if (decided) return;
    decided = true;
    setBusy(true);
    try { await onDecide(true); } finally { setBusy(false); decided = false; }
  });
  denyBtn.addEventListener('click', async ev => {
    ev.stopPropagation();
    if (decided) return;
    decided = true;
    setBusy(true);
    try { await onDecide(false); } finally { setBusy(false); decided = false; }
  });
  laterBtn.addEventListener('click', ev => {
    ev.stopPropagation();
    if (decided) return;
    onLater?.();
    bar.remove();
  });

  actions.append(allowBtn, laterBtn, denyBtn);
  bar.append(text, actions);
  return bar;
}

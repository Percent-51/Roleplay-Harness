// Shared pure helper for rendering isolated ST/AT author-triggered notices (`rph:author-notice`).
// Contract: packages/client/runtime-shell/st-panel-contract.md ("作者点按后的提示").
// - Accepts only detail: { kind: 'alert' | 'confirm' | 'prompt', text: string } (empty text preserved).
// - Renders strictly as plain text via textContent (never innerHTML, never links).
// - Never writes to diagnostics, message history, or model context.
// - Never implies platform receipt or authorization.

const VALID_KINDS = new Set(['alert', 'confirm', 'prompt']);

export function normalizeAuthorNoticeDetail(detail) {
  if (!detail || typeof detail !== 'object' || Array.isArray(detail)) return null;
  const kind = typeof detail.kind === 'string' ? detail.kind : '';
  if (!VALID_KINDS.has(kind)) return null;
  const text = typeof detail.text === 'string'
    ? detail.text
    : (detail.text === undefined || detail.text === null ? '' : String(detail.text));
  return { kind, text };
}

export function formatAuthorNotice(notice) {
  const normalized = normalizeAuthorNoticeDetail(notice);
  if (!normalized) return null;
  const sourceLabel = '作品提示（非平台回执）';
  let statusText = '来自当前作品页面的提示（不代表操作已保存或平台已执行）';
  if (normalized.kind === 'confirm') {
    statusText = '作品请求确认：本次未确认（已返回取消 / false），未执行原生确认弹窗';
  } else if (normalized.kind === 'prompt') {
    statusText = '作品请求输入：本次未输入（已返回取消 / null），未执行原生输入框';
  }
  return {
    kind: normalized.kind,
    sourceLabel,
    statusText,
    bodyText: normalized.text,
  };
}

export function createAuthorNoticeBanner(doc, notice, options = {}) {
  if (!doc || typeof doc.createElement !== 'function') return null;
  const formatted = formatAuthorNotice(notice);
  if (!formatted) return null;
  const onDismiss = typeof options.onDismiss === 'function' ? options.onDismiss : null;

  const banner = doc.createElement('div');
  banner.className = 'rph-author-notice-banner';
  banner.setAttribute('role', 'status');
  banner.setAttribute('aria-live', 'polite');
  banner.setAttribute('data-rph-author-notice', '');
  banner.setAttribute('data-rph-author-notice-kind', formatted.kind);

  const head = doc.createElement('div');
  head.className = 'rph-author-notice-head';

  const source = doc.createElement('strong');
  source.className = 'rph-author-notice-source';
  source.textContent = formatted.sourceLabel;

  const closeBtn = doc.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'rph-author-notice-dismiss';
  closeBtn.setAttribute('data-rph-author-notice-dismiss', '');
  closeBtn.setAttribute('aria-label', '关闭作品提示');
  closeBtn.textContent = '关闭';
  closeBtn.addEventListener('click', () => {
    if (banner.parentNode) banner.parentNode.removeChild(banner);
    if (onDismiss) onDismiss(banner);
  });

  head.appendChild(source);
  head.appendChild(closeBtn);
  banner.appendChild(head);

  const status = doc.createElement('div');
  status.className = 'rph-author-notice-status';
  status.textContent = formatted.statusText;
  banner.appendChild(status);

  if (formatted.bodyText !== '') {
    const body = doc.createElement('div');
    body.className = 'rph-author-notice-body';
    body.textContent = formatted.bodyText;
    banner.appendChild(body);
  }

  return banner;
}

export function attachAuthorNoticeListener(container, options = {}) {
  if (!container || typeof container.addEventListener !== 'function') {
    return () => {};
  }
  const onNotice = typeof options.onNotice === 'function' ? options.onNotice : null;
  const handler = (event) => {
    if (!event) return;
    const target = event.target;
    if (!target || (typeof container.contains === 'function' && !container.contains(target))) return;
    if (target.isConnected === false) return;
    const notice = normalizeAuthorNoticeDetail(event.detail);
    if (!notice) return;
    if (onNotice) onNotice(notice, event);
  };
  container.addEventListener('rph:author-notice', handler);
  return () => {
    if (typeof container.removeEventListener === 'function') {
      container.removeEventListener('rph:author-notice', handler);
    }
  };
}

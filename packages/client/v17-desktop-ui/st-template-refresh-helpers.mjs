// Shared passive refresh-offer banner for ST character footers (`onTemplateRefreshAvailable`).
// Contract: packages/client/runtime-shell/st-panel-contract.md (A3-353-REFRESH / A3-389-RELOAD).
// Never steals focus, never auto-reloads, never clears main composer draft, and cleans up on abort/invalidation.

export function mountTemplateRefreshOffer({
  container,
  revision,
  isCurrent,
  signal,
  reload,
  buttonClass = 'btn-secondary',
  onError,
} = {}) {
  const checkCurrent = () => (typeof isCurrent === 'function' ? Boolean(isCurrent()) : true);
  if (!container || !container.isConnected || signal?.aborted || !checkCurrent() || typeof reload !== 'function') {
    return { banner: null, cleanup() {} };
  }
  const doc = container.ownerDocument || (typeof document !== 'undefined' ? document : null);
  if (!doc || typeof doc.createElement !== 'function') {
    return { banner: null, cleanup() {} };
  }

  container.querySelectorAll?.('[data-st-template-refresh-banner]').forEach((node) => node.remove());

  const banner = doc.createElement('div');
  banner.setAttribute('data-st-template-refresh-banner', 'true');
  banner.setAttribute('data-revision', String(revision ?? ''));
  banner.setAttribute('role', 'status');
  banner.style.cssText = 'margin:6px 0;padding:8px 10px;border-radius:10px;border:1px solid var(--border-subtle,rgba(128,128,128,0.35));background:var(--surface-1,var(--bg-surface,transparent));color:inherit;font-size:12px;line-height:1.45;display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;';

  const text = doc.createElement('span');
  text.setAttribute('data-st-template-refresh-text', 'true');
  text.textContent = '当前存档状态已变化，如需让底栏重新读取最新状态，请先保留页内未提交改动后再主动重读。';

  const btn = doc.createElement('button');
  btn.type = 'button';
  if (buttonClass) btn.className = buttonClass;
  btn.setAttribute('data-st-template-refresh-reload', 'true');
  btn.style.cssText = 'flex:none;min-height:28px;padding:0 10px;font-size:12px;';
  btn.textContent = '主动重读底栏';

  let cleaned = false;
  let busy = false;
  const onAbort = () => cleanup();
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    if (signal && typeof signal.removeEventListener === 'function') {
      signal.removeEventListener('abort', onAbort);
    }
    if (typeof banner.remove === 'function') banner.remove();
  };

  if (signal && typeof signal.addEventListener === 'function') {
    signal.addEventListener('abort', onAbort, { once: true });
  }

  btn.addEventListener('click', async () => {
    if (cleaned || busy) return;
    if (signal?.aborted || !checkCurrent() || !banner.isConnected) {
      cleanup();
      return;
    }
    busy = true;
    btn.disabled = true;
    btn.textContent = '正在重读…';
    try {
      const ok = await reload();
      if (ok === true || signal?.aborted || !checkCurrent()) {
        cleanup();
        return;
      }
      busy = false;
      if (!cleaned && banner.isConnected) {
        btn.disabled = false;
        btn.textContent = '重试重读底栏';
        text.textContent = '底栏重读未完成，未改动主输入框草稿；请核对后重试或保留草稿退出重进。';
      }
    } catch (err) {
      if (signal?.aborted || !checkCurrent()) {
        cleanup();
        return;
      }
      busy = false;
      if (!cleaned && banner.isConnected) {
        btn.disabled = false;
        btn.textContent = '重试重读底栏';
        text.textContent = '底栏重读未完成，未改动主输入框草稿；请核对后重试或保留草稿退出重进。';
      }
      if (typeof onError === 'function') onError(err);
    }
  });

  banner.append(text, btn);
  container.prepend(banner);
  return { banner, cleanup };
}

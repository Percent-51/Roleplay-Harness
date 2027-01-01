// 双端外观契约：无显式偏好才用海风；已有主题和字号以用户偏好为准。
// 阅读标尺仅用于平台正文，作者面板保持原位、原比例和原有配色。
export const DEFAULT_READING_THEME = 'tide-breeze';

/** 主题切换柔和扩散（支持 View Transitions API 时启用，自动尊重减弱动画设置）。 */
export function runThemeTransition(applyFn, origin) {
  const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduced || typeof document === 'undefined' || typeof document.startViewTransition !== 'function') {
    applyFn();
    return;
  }
  const root = document.documentElement;
  if (origin && Number.isFinite(origin.x) && Number.isFinite(origin.y)) {
    root.style.setProperty('--rph-vt-x', `${Math.round(origin.x)}px`);
    root.style.setProperty('--rph-vt-y', `${Math.round(origin.y)}px`);
  } else {
    root.style.setProperty('--rph-vt-x', '50%');
    root.style.setProperty('--rph-vt-y', '12%');
  }
  let transition;
  try { transition = document.startViewTransition(() => { applyFn(); }); }
  catch { applyFn(); return; }
  // Skipping an animation does not cancel its update callback. Never reapply it.
  const skipped = error => {
    if (error?.name !== 'AbortError' && error?.name !== 'TimeoutError') globalThis.reportError?.(error);
  };
  transition?.ready?.catch(skipped);
  transition?.updateCallbackDone?.catch(skipped);
  transition?.finished?.catch(skipped);
}

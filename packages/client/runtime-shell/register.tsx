import { useEffect, useLayoutEffect, useState } from 'react';
import { RuntimeShell } from './RuntimeShell';

export const RUNTIME_PANEL_ID = 'runtime-library';

function RuntimeLibraryIcon({ size = 18 }: { size?: number }) {
  // SidebarRoot拥有行label与可访问名称；图标槽只输出装饰图形。
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true" focusable="false">
    <path d="M4 4h6v16H4zM13 4h6v16h-6zM4 8h6m3 0h6" />
  </svg>;
}

export function RuntimePanelAnchor() {
  return <div data-runtime-panel-anchor="runtime-library" aria-label="作品库运行区域" style={{ flex: 1, minHeight: 0, width: '100%' }} />;
}

/** root-scope overlay不会随main key切换销毁。只隐藏，不移动/重建原生iframe。 */
export function PersistentRuntimeSurface({ usePanelInfo, ...props }: any) {
  const panelId = usePanelInfo(info => info.activePanelId);
  const visible = panelId === RUNTIME_PANEL_ID;
  const [started, setStarted] = useState(visible);
  const [rect, setRect] = useState<any>(null);
  const [inert, setInert] = useState(false);
  useEffect(() => { if (visible) setStarted(true); }, [visible]);
  useLayoutEffect(() => {
    if (!visible) return;
    let frame;
    let observer;
    let interactionObserver;
    let disposed = false;
    const measure = () => {
      if (disposed) return;
      const anchor = document.querySelector('[data-runtime-panel-anchor="runtime-library"]');
      if (!anchor) { frame = requestAnimationFrame(measure); return; }
      const update = () => {
        const box = anchor.getBoundingClientRect();
        setRect({ left: box.left, top: box.top, width: box.width, height: box.height });
      };
      update();
      observer = new ResizeObserver(update); observer.observe(anchor);
      const updateInteraction = () => setInert(Boolean(anchor.closest('[inert]')));
      updateInteraction();
      interactionObserver = new MutationObserver(updateInteraction);
      for (let parent: Element | null = anchor; parent; parent = parent.parentElement) {
        interactionObserver.observe(parent, { attributes: true, attributeFilter: ['inert'] });
      }
    };
    measure();
    return () => { disposed = true; if (frame) cancelAnimationFrame(frame); observer?.disconnect(); interactionObserver?.disconnect(); };
  }, [visible]);
  if (!started) return null;
  return <div data-runtime-persistent-surface="runtime-library" aria-hidden={!visible}
    {...{ inert: inert ? '' : undefined }}
    style={{ position: 'fixed', ...rect, '--mrs-surface-height': rect ? `${rect.height}px` : '100dvh', display: visible && rect ? 'block' : 'none', overflow: 'auto', pointerEvents: visible ? 'auto' : 'none' } as any}>
    <RuntimeShell {...props} />
  </div>;
}

/** 与现有creator面板并列注册；不替换其controller、输入或高级编辑器。 */
export function installRuntimeShellClient(ctx: any, { service, onDiagnostic, runtimeIds }: any = {}) {
  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist', id: RUNTIME_PANEL_ID, order: 45, label: () => '作品库',
  }, RuntimeLibraryIcon));
  ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main', key: RUNTIME_PANEL_ID,
  }, RuntimePanelAnchor));
  ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay', id: 'runtime-library-persistent', order: 0,
    inject: () => ({ service, onDiagnostic, runtimeIds }),
  }, PersistentRuntimeSurface));
}

import { useEffect, useLayoutEffect, useState } from 'react';
import { createConfiguredYunyangResourceOptions } from './yunyang-resource-boot.product-0.1-resource-boot.mjs';
import { createConfiguredAuthorProgramUiOptions } from './author-program-ui-page.mjs';
import { bindModelSettingsPort } from './model-settings-port.mjs';
import { bindCreatorWorkbenchPort } from './creator-workbench-port.mjs';
import { createConfiguredCooperativeAuthorService } from './cooperative-author-service.mjs';
import { OpenDesignSourceRoot } from './OpenDesignSourceRoot.tsx';
import { UnifiedRuntimeShell } from './UnifiedRuntimeShell';
import { RUNTIME_PANEL_ID, RuntimePanelAnchor } from './register';

/** 冷采用的根级overlay；保持现有panel身份和隐藏不卸载语义，不注册第二个作品库。 */
export function PersistentUnifiedRuntimeSurface({ usePanelInfo, ...props }: any) {
  const visible = usePanelInfo(info => info.activePanelId) === RUNTIME_PANEL_ID;
  const [started, setStarted] = useState(visible);
  const [rect, setRect] = useState<any>(null);
  const [inert, setInert] = useState(false);
  useEffect(() => { if (visible) setStarted(true); }, [visible]);
  useLayoutEffect(() => {
    if (!visible) return;
    let frame, observer, interactionObserver;
    let disposed = false;
    const measure = () => {
      if (disposed) return;
      const anchor = document.querySelector('[data-runtime-panel-anchor="runtime-library"]');
      if (!anchor) { frame = requestAnimationFrame(measure); return; }
      const update = () => {
        const box = anchor.getBoundingClientRect();
        setRect({ left: box.left, top: box.top, width: box.width, height: box.height });
      };
      update(); observer = new ResizeObserver(update); observer.observe(anchor);
      const updateInteraction = () => setInert(Boolean(anchor.closest('[inert]')));
      updateInteraction(); interactionObserver = new MutationObserver(updateInteraction);
      for (let parent: Element | null = anchor; parent; parent = parent.parentElement) {
        interactionObserver.observe(parent, { attributes: true, attributeFilter: ['inert'] });
      }
    };
    measure();
    return () => { disposed = true; if (frame) cancelAnimationFrame(frame); observer?.disconnect(); interactionObserver?.disconnect(); };
  }, [visible]);
  if (!started) return null;
  return <div data-runtime-persistent-surface="runtime-library" aria-hidden={!visible} {...{ inert: inert ? '' : undefined }}
    style={{ position: 'fixed', ...rect, '--mrs-surface-height': rect ? `${rect.height}px` : '100dvh', display: visible && rect ? 'block' : 'none', overflow: 'auto', pointerEvents: visible ? 'auto' : 'none' } as any}>
    <UnifiedRuntimeShell {...props} visible={visible} />
  </div>;
}

function LibraryIcon({ size = 18 }: any) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true" focusable="false"><path d="M4 4h6v16H4zM13 4h6v16h-6zM4 8h6m3 0h6" /></svg>;
}

function OpenDesignClientRoot(props: any) {
  return <OpenDesignSourceRoot {...props} visible />;
}

export function installUnifiedRuntimeShellClient(ctx: any, props: any = {}) {
  if ((globalThis as any).__RPH_CLIENT_ROOT__ === 'opendesign-v1') {
    const resourceOptions = { ...createConfiguredYunyangResourceOptions(), ...createConfiguredAuthorProgramUiOptions() };
    const modelSettingsPort = bindModelSettingsPort(ctx);
    const creatorWorkbenchPort = bindCreatorWorkbenchPort(ctx);
    const cooperativeAuthorService = createConfiguredCooperativeAuthorService((globalThis as any).__RPH_COOPERATIVE_AUTHOR_WORKSHOP__);
    ctx.slots.inject('root', () => ctx.slots.register({ name: 'root', priority: -10, inject: () => ({ ...resourceOptions, ...props, modelSettingsPort, creatorWorkbenchPort, cooperativeAuthorService }) }, OpenDesignClientRoot));
    return;
  }
  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({ name: 'sidebar.panellist', id: RUNTIME_PANEL_ID, order: 45, label: () => '作品库' }, LibraryIcon));
  ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: RUNTIME_PANEL_ID }, RuntimePanelAnchor));
  ctx.slots.inject('shell.overlay', () => ctx.slots.register({ name: 'shell.overlay', id: 'runtime-library-persistent', order: 0, inject: () => props }, PersistentUnifiedRuntimeSurface));
}

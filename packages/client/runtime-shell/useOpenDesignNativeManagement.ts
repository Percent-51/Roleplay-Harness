import { useLayoutEffect, useRef, useState, type RefObject } from 'react';

type EntryScope = 'works' | 'workshop';
type Failure = { scope: EntryScope; runtimeId: string; issue: any };

/** 管理呈现协调；原controller独占manager、请求、恢复URL与保存回执。 */
export function useOpenDesignNativeManagement({ controller, state, nav, hostRef, frozenMounted, workshopBusyRef,
  canOpen, onEntered, onFinished }: {
  controller: any;
  state: any;
  nav: string;
  hostRef: RefObject<HTMLDivElement | null>;
  frozenMounted: boolean;
  workshopBusyRef: RefObject<boolean>;
  canOpen(snapshot: any, runtimeId: string): boolean;
  onEntered(runtimeId: string, from?: EntryScope): void;
  onFinished(from: EntryScope): void;
}) {
  const managerEntry = useRef<{ from: EntryScope; trigger: HTMLElement | null } | null>(null);
  const managerRequest = useRef(false);
  const focusedManager = useRef<any>(null);
  const [opening, setOpening] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const manager = state.manager;
  const busy = Boolean(state.operation || state.playOperation || opening);

  const open = async (runtimeId: string, from: EntryScope, trigger: HTMLElement | null) => {
    if (managerRequest.current || workshopBusyRef.current || !canOpen(controller.getSnapshot(), runtimeId)) return;
    managerRequest.current = true;
    setOpening(true);
    setFailure(null);
    try {
      await controller.openManager(runtimeId);
      const snapshot = controller.getSnapshot();
      if (snapshot.manager?.runtimeId !== runtimeId) {
        const issue = snapshot.playError ?? snapshot.error;
        if (issue) setFailure({ scope: from, runtimeId, issue });
        return;
      }
      managerEntry.current = { from, trigger };
      onEntered(runtimeId, from);
    } finally {
      managerRequest.current = false;
      setOpening(false);
    }
  };

  const recover = async () => {
    if (managerRequest.current || !manager || controller.getSnapshot().manager !== manager) return;
    managerRequest.current = true;
    try {
      if (!await controller.library.recoverManager()) return;
      onEntered(manager.runtimeId);
    } finally { managerRequest.current = false; }
  };

  const finish = async () => {
    if (managerRequest.current || !manager || controller.getSnapshot().manager !== manager) return;
    managerRequest.current = true;
    const entry = managerEntry.current;
    try {
      if (!await controller.library.finishManager()) return;
      managerEntry.current = null;
      if (entry) onFinished(entry.from);
      const trigger = entry?.trigger;
      if (trigger) requestAnimationFrame(() => {
        if (trigger.isConnected && !trigger.closest('[hidden], [inert]') && !controller.getSnapshot().manager) trigger.focus({ preventScroll: true });
      });
    } finally { managerRequest.current = false; }
  };

  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host || !frozenMounted) return;
    // 主导航与全局退出条仍可用；其它页面只读展示，不让 React 内部按钮绕过静态点击保护。
    const siblings = host.querySelectorAll('#workshop-subtabs, #workshop-card-rail, #sidebar-recent-works, #view-play, #view-memory, #view-works, #view-extensions, #view-settings');
    siblings.forEach(node => node.toggleAttribute('inert', Boolean(manager)));
    return () => siblings.forEach(node => node.removeAttribute('inert'));
  }, [manager, nav, frozenMounted]);

  useLayoutEffect(() => {
    if (!manager) { focusedManager.current = null; return; }
    if (busy || focusedManager.current === manager) return;
    const button = hostRef.current?.querySelector<HTMLButtonElement>('[data-workshop-action="finish-native-manager"]');
    if (button && !button.disabled) { focusedManager.current = manager; button.focus({ preventScroll: true }); }
  }, [manager, busy, nav, frozenMounted]);

  return { manager, busy, opening, failure, clearFailure: () => setFailure(null), open, recover, finish };
}

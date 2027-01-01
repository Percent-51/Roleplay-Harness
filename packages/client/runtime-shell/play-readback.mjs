/** 原controller快照读回的视图生命周期；不创建会话/存档，不自动重发动作。 */
export function bindUnifiedPlayReadback(controller, {
  setInterval: schedule = (callback, delay) => globalThis.setInterval(callback, delay),
  clearInterval: clear = handle => globalThis.clearInterval(handle),
} = {}) {
  let key = null, timer = null, version = 0, stopped = false;
  const binding = state => state.play && !state.stale
    ? JSON.stringify([state.play.runtimeId, state.play.workId, state.play.sessionId]) : null;
  const sync = () => {
    if (stopped) return;
    const next = binding(controller.getSnapshot());
    if (next === key) return;
    ++version;
    if (timer !== null) clear(timer);
    timer = null; key = next;
    if (key === null) return;
    const scheduledVersion = version;
    timer = schedule(() => {
      // 已清除的旧callback不能在同身份恢复后复活，也不偷读新的绑定。
      if (stopped || scheduledVersion !== version) return;
      if (binding(controller.getSnapshot()) !== key) { sync(); return; }
      void controller.read({ background: true });
    }, 750);
  };
  const unsubscribe = controller.subscribe(sync);
  sync();
  return () => {
    stopped = true; ++version; unsubscribe();
    if (timer !== null) clear(timer);
    timer = null; key = null;
  };
}

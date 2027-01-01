const keys = ['runtimeId', 'workId', 'sessionId'];
const keyFor = target => keys.every(key => typeof target?.[key] === 'string' && target[key].length > 0)
  ? JSON.stringify(keys.map(key => target[key])) : null;
export const workUiTarget = binding => binding && ({ runtimeId: 'cooperative-rp-runtime', workId: binding.workId, sessionId: binding.instanceId });
export const hasWorkUiTarget = target => keyFor(target) !== null;

/** 仅诊断呈现的原目标归属；不持有资源、请求、会话或保存状态。 */
export function createWorkUiDiagnostics({ getRequestSequence } = {}) {
  const neutral = Object.freeze({ error: null, notice: null }), targets = new Map(), listeners = new Set();
  let latest = neutral;
  return {
    captureRequestSequence: newRequest => getRequestSequence?.(newRequest),
    getSnapshot: () => latest,
    getSnapshotFor: target => targets.get(keyFor(target)) ?? neutral,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    publish(target, patch, requestSequence) {
      const key = keyFor(target), prior = targets.get(key) ?? neutral;
      if (patch.error && requestSequence !== undefined) patch = { ...patch, error: { ...patch.error,
        code: patch.error.code, message: patch.error.message, requestSequence } };
      latest = { ...prior, ...patch };
      if (key !== null) targets.set(key, latest);
      for (const listener of listeners) listener();
    },
  };
}

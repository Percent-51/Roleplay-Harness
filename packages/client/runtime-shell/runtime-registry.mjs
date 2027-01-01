// 已批准系统的小型注册表；不从作品内容或运行时端口扫描扩展。
import { resolveRuntimeIds as resolveThreeRuntimes } from './three-runtime-policy.mjs';
import { officialRuntimeLabel } from './official-runtime-names.mjs';
export const RUNTIME_LABELS = Object.freeze({
  rph: '旧卡兼容',
  sillytavern: 'SillyTavern',
  'dsh-tavern': 'Agent-Tavern',
  'agent-tavern': 'Agent-Tavern',
});
export const SUPPORTED_RUNTIME_IDS = Object.freeze(Object.keys(RUNTIME_LABELS));
export const DEFAULT_RUNTIME_IDS = Object.freeze(['rph', 'sillytavern']);

export function runtimeLabel(runtimeId) {
  return RUNTIME_LABELS[runtimeId] ?? officialRuntimeLabel(runtimeId);
}

export function resolveRuntimeIds(runtimeIds = DEFAULT_RUNTIME_IDS, runtimeProfile) {
  if (runtimeProfile === 'three-runtime-02') return resolveThreeRuntimes(runtimeIds, runtimeProfile);
  if (runtimeProfile !== undefined && runtimeProfile !== 'cooperative-fixed') throw new TypeError('Unknown runtime profile');
  const allowed = runtimeProfile === 'cooperative-fixed' ? [...SUPPORTED_RUNTIME_IDS, 'cooperative-rp-runtime'] : SUPPORTED_RUNTIME_IDS;
  if (!Array.isArray(runtimeIds) || runtimeIds.length === 0
    || runtimeIds.some(id => !allowed.includes(id))
    || new Set(runtimeIds).size !== runtimeIds.length) {
    throw new TypeError('runtimeIds must be a non-empty unique list of approved runtime IDs');
  }
  return Object.freeze([...runtimeIds]);
}

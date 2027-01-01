/** Explicit 0.2 distribution. Identity is never converted between native stores. */
import { OFFICIAL_RUNTIME_NAMES, officialRuntimeLabel } from './official-runtime-names.mjs';
export const RUNTIME_LABELS = Object.freeze({
  ...OFFICIAL_RUNTIME_NAMES,
  'dsh-tavern': officialRuntimeLabel('dsh-tavern'),
  'agent-tavern-runtime': officialRuntimeLabel('agent-tavern-runtime'),
});
export const SUPPORTED_RUNTIME_IDS = Object.freeze(Object.keys(RUNTIME_LABELS));
export const DEFAULT_RUNTIME_IDS = Object.freeze(['sillytavern', 'dsh-tavern', 'cooperative-rp-runtime']);
export const THREE_RUNTIME_PROFILE = 'three-runtime-02';
export function runtimeLabel(id) { return RUNTIME_LABELS[id] ?? '未部署的运行系统'; }
export function assertDistributionRuntime(id) {
  if (!SUPPORTED_RUNTIME_IDS.includes(id)) throw Object.assign(new TypeError('本发行版未部署此运行系统；请先导入通用角色卡'), { code: 'RPH_02_RUNTIME_UNSUPPORTED' });
  return id;
}
export function resolveRuntimeIds(ids = DEFAULT_RUNTIME_IDS, profile = THREE_RUNTIME_PROFILE) {
  if (profile !== THREE_RUNTIME_PROFILE || !Array.isArray(ids) || ![3,4].includes(ids.length)
    || new Set(ids).size !== ids.length || !ids.includes('sillytavern') || !ids.includes('cooperative-rp-runtime')
    || ids.filter(id => ['dsh-tavern','agent-tavern','agent-tavern-runtime'].includes(id)).length !== 1
    || ids.some(id => !SUPPORTED_RUNTIME_IDS.includes(id)) || ids.length === 4 && !ids.includes('social-chat-runtime')) {
    throw Object.assign(new TypeError('运行系统公告需要经典酒馆、Agent酒馆与活世界；群聊为可选第四槽'), { code: 'RPH_02_RUNTIME_UNSUPPORTED' });
  }
  if (ids.length === 3 && ids.includes('dsh-tavern')) return DEFAULT_RUNTIME_IDS;
  return Object.freeze(['sillytavern', ids.find(id => ['agent-tavern','agent-tavern-runtime','dsh-tavern'].includes(id)),
    'cooperative-rp-runtime', ...(ids.includes('social-chat-runtime') ? ['social-chat-runtime'] : [])]);
}

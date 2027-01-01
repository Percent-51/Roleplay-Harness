import { resolveRuntimeIds, assertDistributionRuntime, THREE_RUNTIME_PROFILE } from '../client/runtime-shell/three-runtime-policy.mjs';
export const RUNTIME_IDS_02 = Object.freeze(['sillytavern', 'dsh-tavern', 'cooperative-rp-runtime']);
export const OFFICIAL_RUNTIME_IDS_02 = Object.freeze(['sillytavern', 'agent-tavern', 'cooperative-rp-runtime', 'social-chat-runtime']);
export function resolveHostRuntimeIds02(ids, profile = THREE_RUNTIME_PROFILE) {
  if (!ids?.includes('agent-tavern')) return resolveRuntimeIds(ids, profile);
  if (profile !== THREE_RUNTIME_PROFILE || ids.length !== OFFICIAL_RUNTIME_IDS_02.length || new Set(ids).size !== ids.length
    || OFFICIAL_RUNTIME_IDS_02.some(id => !ids.includes(id))) throw Object.assign(new TypeError('本宿主须公告四个完整正式运行系统'), { code: 'RPH_02_RUNTIME_UNSUPPORTED' });
  return OFFICIAL_RUNTIME_IDS_02;
}
export function assertHostRuntime02(id) { return id === 'agent-tavern' ? id : assertDistributionRuntime(id); }
export const OPEN_RUNTIME_SLOT_02 = Object.freeze({ id: 'social-group-chat', enabled: false });
export const AGENT_PERMISSION_MODES = Object.freeze(['ask_all', 'tiered', 'auto_draft']);
export const PLAY_METHODS = Object.freeze(['playStatus', 'playOpen', 'playRead', 'playSubmit', 'playCancel', 'playAction', 'playClose', 'playCloseOutcome', 'playFork', 'playExport', 'playDiagnostics']);
const fail = (code, message) => Object.assign(new Error(message), { code });
export function agentDraftDecision(mode, proposal, before = {}) {
  if (!AGENT_PERMISSION_MODES.includes(mode)) throw fail('AGENT_PERMISSION_INVALID', '改卡许可无效');
  if (proposal?.target === 'original' || proposal?.overwriteOriginal === true) throw fail('AGENT_ORIGINAL_WRITE_FORBIDDEN', 'Agent 不可直接覆写原卡');
  if (!proposal?.summary?.trim() || !Array.isArray(proposal.changes) || !proposal.changes.length) throw fail('AGENT_PROPOSAL_INVALID', '提案须说明改动并提供字段差额');
  const ids = new Set();
  const highImpact = proposal.changes.map(change => {
    if (!change || typeof change.id !== 'string' || ids.has(change.id) || !(change.delete === true || Object.hasOwn(change, 'value'))) throw fail('AGENT_PROPOSAL_INVALID', '字段差额无效或重复');
    ids.add(change.id); const old = before[change.id];
    const rows = value => Array.isArray(value) ? value : Array.isArray(value?.entries) ? value.entries : null;
    const previous = rows(old), next = rows(change.value);
    const changed = previous?.filter((row, index) => JSON.stringify(row) !== JSON.stringify(next?.[index])).length;
    const priorRegex = old?.regex_scripts, nextRegex = change.value?.regex_scripts;
    const regexChanged = priorRegex?.filter((row, index) => JSON.stringify(row) !== JSON.stringify(nextRegex?.[index])).length;
    return change.id === 'extensions' && priorRegex?.length > 0 && (!nextRegex?.length || regexChanged >= 2 && regexChanged >= Math.ceil(priorRegex.length / 2)) ||
      change.delete === true || ['worldbook', 'regex', 'character_book'].includes(change.id) && previous?.length > 0 &&
      (!next?.length || changed >= 2 && changed >= Math.ceil(previous.length / 2)) || typeof old === 'string' && old.length >= 200 && typeof change.value === 'string' && change.value.length < old.length / 2;
  }).some(Boolean);
  return Object.freeze({ highImpact, confirm: mode === 'ask_all' || mode === 'tiered' && highImpact });
}
export function validatePlayMemoryScope(value, snapshot) {
  const keys = ['workspaceId', 'runtimeId', 'workId', 'sessionId', 'branchId'];
  if (!value || Object.keys(value).length !== keys.length || !keys.every(key => typeof value[key] === 'string' && value[key].trim()) ||
    !['runtimeId', 'workId', 'sessionId'].every(key => value[key] === snapshot?.[key])) throw fail('INVALID_RUNTIME_REPLY', '运行系统快照与当前作品或会话不一致');
  return Object.fromEntries(keys.map(key => [key, value[key]]));
}

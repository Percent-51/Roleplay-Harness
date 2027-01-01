import { createWorkPrograms } from '../../../work-programs.mjs';
import { createCooperativeWorkPrograms } from '../../../cooperative-work-programs.mjs';

// 本作已经解锁的个人资料额度：不签完成新任务、不改变人物或物理世界。
// 改初值/规则/投影后使用新程序版本和新实例，旧存档继续原组合。
export function createQuotaPrograms({ programId, playerId, version = '1', initialQuota = 1 }) {
  if (!Number.isSafeInteger(initialQuota) || initialQuota < 0 || initialQuota > 20) throw new Error('资料额度须为0到20的整数。');
  const programs = createWorkPrograms({ id: programId, version,
    actions: [{ id: 'quota.claim', title: '领取已解锁的资料额度', interaction: 'program-only',
      description: '只领取已经解锁的一笔个人额度，不完成新任务、不替人物同意或操作设备。',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false } }],
    views: [{ id: 'quota' }], implementations: {
      actions: { 'quota.claim': state => state.claimed ? { status: 'rejected', code: 'ALREADY_CLAIMED', result: { delta: 0, claimed: false } } :
        { status: 'candidate', state: { ...state, quota: Math.min(20, state.quota + 2), claimed: true },
          result: { delta: Math.min(20, state.quota + 2) - state.quota, claimed: true } } },
      views: { quota: state => state },
    } });
  return createCooperativeWorkPrograms({ programs, initialState: { quota: initialQuota, claimed: false },
    surfaces: [{ id: 'quota-panel', actions: ['quota.claim'], views: ['quota'] }],
    projectReceipt: receipt => [{ text: !receipt.result.claimed ? '这笔资料额度已经领取，数值不变。' :
      receipt.result.delta ? `你领取了${receipt.result.delta}份资料额度。` : '这笔额度已领取，数值已到上限。',
      entityIds: [playerId], knownBy: [playerId], readerVisible: true }],
  });
}

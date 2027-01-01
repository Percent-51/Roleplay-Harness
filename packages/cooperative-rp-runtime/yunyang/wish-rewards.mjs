import { realpath } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { copy, fail, keys } from '../protocol.mjs';
import { validateYunyangContent } from './import-content.mjs';

const FORMAT = 'yunyang-independent-wish-rewards@1';
const dims = ['德', '智', '体', '美', '劳'];
export function validateWishRewardMaterial(value, content) {
  const bundle = validateYunyangContent(content);
  keys(value, ['format', 'source', 'rewards'], 'wishRewards');
  if (value.format !== FORMAT) fail('YUNYANG_WISH_INVALID', '不是原心愿奖励素材');
  for (const { heroine, wishes } of bundle.characters) {
    for (const wish of wishes.wishes) for (const stage of [1, 2, 3]) {
      const reward = value.rewards?.[heroine.id]?.[wish.id]?.[stage];
      if (!reward) fail('YUNYANG_WISH_INVALID', '缺人物/心愿/阶段奖励');
      keys(reward, ['wealth', 'actionPoints', 'affinity', 'trust', 'dims'], 'wishReward');
      if (['wealth', 'actionPoints', 'affinity', 'trust'].some(key => !Number.isSafeInteger(reward[key]) || reward[key] < 0))
        fail('YUNYANG_WISH_INVALID', '心愿奖励数值无效');
      keys(reward.dims, dims, 'wishReward.dims');
      if (Object.values(reward.dims).some(n => !Number.isSafeInteger(n) || n < 0)) fail('YUNYANG_WISH_INVALID', '五维奖励数值无效');
    }
  }
  return copy(value);
}

export async function importYunyangWishRewards({ gameRoot, content, loadModule = url => import(url.href) }) {
  const bundle = validateYunyangContent(content), root = await realpath(gameRoot);
  if (basename(root) !== 'game' || basename(dirname(root)) !== '云养独立版') fail('YUNYANG_SOURCE_MISMATCH', '只接受云养独立版/game');
  const { stageReward } = await loadModule(pathToFileURL(join(root, 'engine/wishes.js')));
  const rewards = Object.fromEntries(bundle.characters.map(({ heroine, wishes }) => [heroine.id,
    Object.fromEntries(wishes.wishes.map(wish => [wish.id, Object.fromEntries([1, 2, 3].map(stage => [stage, stageReward(wish, stage)]))]))]));
  return validateWishRewardMaterial({ format: FORMAT, source: { kind: 'yunyang-independent', module: 'engine/wishes.js', export: 'stageReward' }, rewards }, bundle);
}

export function claimOriginalWishReward(state, { wishId, stage }) {
  const record = state.wishes[wishId];
  if (!record || !record.claimable.includes(stage) || record.claimed.includes(stage))
    return { status: 'rejected', code: 'WISH_REWARD_NOT_UNLOCKED', result: { wishId, stage, claimed: false } };
  const reward = state.wishRewardMaterial.rewards[state.heroineId][wishId][stage];
  const next = { ...state, wealth: Math.min(999, state.wealth + reward.wealth), actionPoints: Math.min(12, state.actionPoints + reward.actionPoints),
    affinity: Math.min(100, state.affinity + reward.affinity), trust: Math.min(100, state.trust + reward.trust),
    dims: Object.fromEntries(Object.entries(state.dims).map(([key, current]) => [key, Math.min(100, current + (reward.dims[key] ?? 0))])),
    wishes: { ...state.wishes, [wishId]: { ...record, claimable: record.claimable.filter(n => n !== stage), claimed: [...record.claimed, stage] } } };
  const actual = { wealth: next.wealth - state.wealth, actionPoints: next.actionPoints - state.actionPoints,
    affinity: next.affinity - state.affinity, trust: next.trust - state.trust,
    dims: Object.fromEntries(Object.keys(reward.dims).map(key => [key, next.dims[key] - state.dims[key]])) };
  return { status: 'candidate', state: next, result: { wishId, stage, claimed: true, reward, actual } };
}

export function claimedRewardText(result) {
  if (!result.claimed) return '这份心愿奖励尚未解锁或已经领取，手机数据没有改变。';
  const labels = { wealth: '财富', actionPoints: '行动点', affinity: '好感', trust: '信任' }, entries = [];
  for (const [key, label] of Object.entries(labels)) if (result.actual[key]) entries.push(`${label}+${result.actual[key]}`);
  for (const [key, delta] of Object.entries(result.actual.dims)) if (delta) entries.push(`${key}+${delta}`);
  return entries.length ? `你领取了已解锁的心愿奖励，手机中的${entries.join('、')}。` : '奖励已经领取，手机数值已到上限，没有额外增加。';
}

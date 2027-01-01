import { keys, text, fail } from '../protocol.mjs';
import { validateYunyangContent, createYunyangWork } from './import-content.mjs';
import { createYunyangGiftPrograms } from './gift-programs.mjs';
import { DAILY_CONTROL_RULE } from './task-control.mjs';
import { ITINERARY_RULE } from './itinerary-progress.mjs';

// One static composition; host still owns backend, runtime, authentication and UI resources.
export function createYunyangPlayableEntry({ content, heroineId, version, opening, playerOpening, programs }) {
  text(heroineId, 'yunyang.heroineId');text(version, 'yunyang.version');
  keys(programs, ['giftMaterial', 'giftMaterialScope', 'withResponses', 'withWishClaims', 'wishRewardMaterial', 'wishProgress', 'dailyTasksMaterial',
    'withDailyControl', 'withStoryClock', 'dailyGeneration', 'withRest', 'itinerary', 'withWishGuidance', 'relationshipMaterial', 'truth', 'wardrobeMaterial', 'touch'], 'yunyang.programs');
  const bundle = validateYunyangContent(content), row = bundle.characters.find(entry => entry.heroine.id === heroineId);
  if (!row) fail('YUNYANG_HEROINE_UNKNOWN', '无此原独立版人物');
  const workPrograms = createYunyangGiftPrograms({ ...programs, content: bundle, heroineId });
  const work = createYunyangWork(bundle, { heroineId, version, opening, playerOpening });
  text(row.heroine.gifts?.rule, 'yunyang.gift.rule');
  work.characters[0].profile += `\n\n原礼物边界：${row.heroine.gifts.rule}。正合心意/合适不证明接受；谨慎/禁区可拒绝、退回或警觉。App礼物出现是现实超自然现象，不默认知道玩家就是幕后。`;
  const actions = workPrograms.binding.declaration.actions;
  if (actions.some(action => action.id === 'daily.order')) work.characters[0].profile += `\n\n原任务第二层边界：${DAILY_CONTROL_RULE}`;
  if (actions.some(action => action.id === 'itinerary.queue')) {
    text(row.canon.ops?.['行程'], 'yunyang.itinerary.rule');
    work.characters[0].profile += `\n\n原行程边界：${row.canon.ops['行程']}\n${ITINERARY_RULE}`;
  }
  workPrograms.validateWork(work);
  return { work, workPrograms };
}

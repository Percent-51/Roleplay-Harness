import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { importYunyangIndependent } from './import-content.mjs';
import { importYunyangGiftMaterial } from './gift-programs.mjs';
import { importYunyangWishRewards } from './wish-rewards.mjs';
import { importWishProgressMaterial } from './wish-progress.mjs';
import { importDailyTaskMaterial } from './daily-tasks.mjs';
import { importRelationshipMaterial } from './relationship-progress.mjs';
import { importTruthMaterial } from './truth-progress.mjs';
import { importWardrobeMaterial } from './wardrobe-programs.mjs';
import { importTouchMaterial } from './touch-programs.mjs';
import { createYunyangPlayableEntry } from './playable-entry.mjs';
import { fail } from '../protocol.mjs';

// Static trusted composition only; the existing host owns runtime, connection and UI.
export async function importYunyangPlayableEntry({ gameRoot, heroineId, version, date, opening, playerOpening,
  taskSelection, rawTasks, giftMaterialScope, optionalPrograms = [], loadModule = url => import(url.href) }) {
  if (!Array.isArray(optionalPrograms) || Array.from(optionalPrograms).some(id => !['wardrobe', 'touch'].includes(id)) || new Set(optionalPrograms).size !== optionalPrograms.length)
    fail('YUNYANG_OPTIONAL_PROGRAMS_INVALID', 'optionalPrograms须为不重复的wardrobe/touch能力数组');
  const selected = new Set(optionalPrograms);
  const modules = new Map();
  const load = url => {
    if (!modules.has(url.href)) modules.set(url.href, Promise.resolve().then(() => loadModule(url)));
    return modules.get(url.href);
  };
  const content = await importYunyangIndependent({ gameRoot, loadModule: load });
  const root = content.source.gameRoot;
  const common = { gameRoot: root, content, loadModule: load };
  const [giftMaterial, wishRewardMaterial, wishProgressMaterial, dailyTasksMaterial, relationshipMaterial, truthMaterial, daily, gameplay] =
    await Promise.all([
      importYunyangGiftMaterial(common), importYunyangWishRewards(common), importWishProgressMaterial(common),
      importDailyTaskMaterial({ ...common, heroineId, date, selection: taskSelection, rawTasks }),
      importRelationshipMaterial(common), importTruthMaterial(common),
      load(pathToFileURL(join(root, 'engine/daily.js'))), load(pathToFileURL(join(root, 'ui/data/gameplay.js'))),
    ]);
  const [wardrobeMaterial, touchMaterial] = await Promise.all([
    selected.has('wardrobe') ? importWardrobeMaterial(common) : undefined,
    selected.has('touch') ? importTouchMaterial({ ...common, heroineId }) : undefined,
  ]);
  return createYunyangPlayableEntry({ content, heroineId, version, opening, playerOpening, programs: {
    giftMaterial, ...(giftMaterialScope === undefined ? {} : { giftMaterialScope }),
    withResponses: true, withWishClaims: true, wishRewardMaterial,
    wishProgress: { material: wishProgressMaterial, date, truthProgress: 0, truthRevealed: false },
    dailyTasksMaterial, withDailyControl: true, withStoryClock: true,
    dailyGeneration: { normalizeTasks: daily.normalizeTasks }, withRest: true,
    itinerary: { normalizePool: daily.normalizePool, effectiveEvent: daily.effectiveEvent, slots: gameplay.SCHEDULE_SLOTS },
    withWishGuidance: true, relationshipMaterial,
    truth: { material: truthMaterial, date, truthProgress: 0, truthRevealed: false },
    ...(wardrobeMaterial === undefined ? {} : { wardrobeMaterial }),
    ...(touchMaterial === undefined ? {} : { touch: { material: touchMaterial, date } }),
  } });
}

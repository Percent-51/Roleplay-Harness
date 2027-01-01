import { realpath } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import * as heroines from '../works/yunyang-source/云养独立版/game/data/heroines/index.js';
import * as wishes from '../works/yunyang-source/云养独立版/game/data/wishes/index.js';
import * as tendencies from '../works/yunyang-source/云养独立版/game/data/tendencies/index.js';
import * as canon from '../works/yunyang-source/云养独立版/game/data/canon/index.js';
import * as stateCanon from '../works/yunyang-source/云养独立版/game/data/canon/state.js';
import * as truth from '../works/yunyang-source/云养独立版/game/data/truth/index.js';
import * as openings from '../works/yunyang-source/云养独立版/game/data/openings.js';
import * as match from '../works/yunyang-source/云养独立版/game/data/match.js';
import * as matchEngine from '../works/yunyang-source/云养独立版/game/engine/match.js';
import * as gameplay from '../works/yunyang-source/云养独立版/game/ui/data/gameplay.js';
import * as gifts from '../works/yunyang-source/云养独立版/game/engine/gifts.js';
import * as wishEngine from '../works/yunyang-source/云养独立版/game/engine/wishes.js';
import * as daily from '../works/yunyang-source/云养独立版/game/engine/daily.js';
import * as relationship from '../works/yunyang-source/云养独立版/game/engine/relationship.js';
import * as state from '../works/yunyang-source/云养独立版/game/engine/state.js';
import * as truthEngine from '../works/yunyang-source/云养独立版/game/engine/truth.js';
import * as touch from '../works/yunyang-source/云养独立版/game/engine/touch.js';
import * as ops from '../works/yunyang-source/云养独立版/game/engine/ops.js';
import * as world from '../works/yunyang-source/云养独立版/game/ui/data/world.js';
import * as voices from '../works/yunyang-source/云养独立版/game/data/voices.js';
import * as npcs from '../works/yunyang-source/云养独立版/game/data/npcs.js';
import * as generalCanon from '../works/yunyang-source/云养独立版/game/data/canon/general.js';
import * as npcEngine from '../works/yunyang-source/云养独立版/game/engine/npcs.js';

const namespaces = Object.freeze({
  'data/heroines/index.js': heroines, 'data/wishes/index.js': wishes,
  'data/tendencies/index.js': tendencies, 'data/canon/index.js': canon,
  'data/canon/state.js': stateCanon, 'data/truth/index.js': truth,
  'data/openings.js': openings, 'data/match.js': match, 'engine/match.js': matchEngine,
  'ui/data/gameplay.js': gameplay, 'engine/gifts.js': gifts, 'engine/wishes.js': wishEngine,
  'engine/daily.js': daily, 'engine/relationship.js': relationship, 'engine/state.js': state,
  'engine/truth.js': truthEngine, 'engine/touch.js': touch, 'engine/ops.js': ops,
  'ui/data/world.js': world, 'data/voices.js': voices, 'data/npcs.js': npcs,
  'data/canon/general.js': generalCanon, 'engine/npcs.js': npcEngine,
});
export const FIXED_YUNYANG_MODULES = Object.freeze(Object.keys(namespaces));
const fail = (code, message) => { throw Object.assign(new Error(message), { code }); };

/** Runtime routing is finite; namespace code is already statically bound at build time. */
export async function createFixedYunyangModuleLoader({ gameRoot }) {
  const root = await realpath(gameRoot);
  if (basename(root) !== 'game' || basename(dirname(root)) !== '云养独立版')
    fail('YUNYANG_SOURCE_MISMATCH', '只接受云养独立版/game');
  const byUrl = new Map(FIXED_YUNYANG_MODULES.map(file => [pathToFileURL(join(root, file)).href, namespaces[file]]));
  return { gameRoot: root, loadModule(url) {
    if (!(url instanceof URL) || url.protocol !== 'file:' || url.search || url.hash || !byUrl.has(url.href))
      fail('YUNYANG_FIXED_MODULE_UNKNOWN', '请求不属于固定云养素材入口。');
    return byUrl.get(url.href);
  } };
}

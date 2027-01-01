import * as bootstrap from '../native-plugin/index-memory-native-consent-bootstrap.candidate.mjs';
import { apply as applyPlay } from './native-plugin-bootstrap-player-memory-final-r3.candidate.mjs';

export const inject = [...new Set([...bootstrap.inject, 'tavernSessionSignals'])];

/** One native installer owns both the original memory host and the R3 route. */
export async function apply(ctx, config = {}) {
  if (config.memory?.enabled !== true)
    throw Object.assign(Error('R3 增强冷入口需要显式安装原记忆能力；档授权仍默认关闭'), { code: 'DSHT_R3_PLAYER_MEMORY_INSTALL_REQUIRED' });
  await bootstrap.apply(ctx, config);
  await applyPlay(ctx, config);
}

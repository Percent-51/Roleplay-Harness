import * as bootstrap from '../native-plugin/index-memory-native-consent-bootstrap.candidate.mjs';
import { apply as applyPlay } from './native-plugin-memory-control.candidate.mjs';

// The original native readiness port precedes this one installer. Its output
// host must not be an injection prerequisite of the installer itself.
export const inject = [...new Set([...bootstrap.inject, 'tavernSessionSignals'])];

/** Explicit controlled capability installation. Player consent still defaults
 * off in original profileData; existing ordinary plugins are unchanged. */
export async function apply(ctx, config = {}) {
  if (config.memory?.enabled !== true)
    throw Object.assign(Error('新玩家冷入口需要显式安装原可控记忆能力；玩家授权仍默认关闭'), { code: 'DSHT_PLAYER_MEMORY_INSTALL_REQUIRED' });
  await bootstrap.apply(ctx, config);
  await applyPlay(ctx, config);
}

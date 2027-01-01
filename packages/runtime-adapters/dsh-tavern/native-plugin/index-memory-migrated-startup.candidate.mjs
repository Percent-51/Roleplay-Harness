import { apply as applyOriginal } from './index-memory-final-r8.candidate.mjs';
import { installMigratedNativeMemoryHost } from './memory-host-migrated-startup.candidate.mjs';

export { inject } from './index-memory-final-r8.candidate.mjs';

/** Explicit cold migrated-root selection. Default/off keeps the original
 * apply and its synchronous registration; no live source is changed. */
export function apply(ctx, config = {}, dependencies = {}) {
  if (config.memoryTimelineMigration === undefined) return applyOriginal(ctx, config, dependencies);
  if (config.memory?.enabled !== true)
    throw Object.assign(Error('显式旧档迁移必须保持增强记忆启用'), { code: 'DSHT_MEMORY_CONFIG' });
  return applyOriginal(ctx, config, { ...dependencies, async installMemory(same, originalConfig) {
    const migrated = await (dependencies.installMigrated || installMigratedNativeMemoryHost)(same, originalConfig,
      config.memoryTimelineMigration, dependencies);
    return migrated.host;
  } });
}

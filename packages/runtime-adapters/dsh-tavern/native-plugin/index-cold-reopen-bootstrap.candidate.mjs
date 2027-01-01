import { apply as applyOriginal } from './index-memory-final-r8.candidate.mjs';
import { createColdMigrationCoordinator } from './cold-migration-coordinator-r2.candidate.mjs';
import { createPersistedBranchReopenCoordinator } from './persisted-branch-reopen.candidate.mjs';
import { installMigratedNativeMemoryHost } from './memory-host-migrated-startup.candidate.mjs';

export { inject } from './index-memory-final-r8.candidate.mjs';
/** Dedicated cold migration epoch only; install before native Tavern and any Agent. */
export function apply(ctx, config = {}, dependencies = {}) {
  if (process.env.DSH_TAVERN_COLD_MIGRATION_REQUIRED !== '1' || !config.memoryTimelineMigration || config.memory?.enabled !== true)
    throw Object.assign(Error('冷恢复bootstrap须明确原增强意图和准确迁移请求'), { code: 'DSHT_MEMORY_CONFIG' });
  let migrated, cleanupRequired;
  const createCoordinator = config.memoryTimelineMigration.mode === 'reopen-persisted-native-branch'
    ? createPersistedBranchReopenCoordinator : createColdMigrationCoordinator;
  const coordinator = createCoordinator({ transition: config.memoryTimelineMigration,
    async initialize(transition) {
      if (cleanupRequired) throw cleanupRequired;
      // A bridge registration failure does not invalidate an already completed
      // old-scope retirement and new-host installation. Reuse that same host.
      migrated ??= await (dependencies.installMigrated || installMigratedNativeMemoryHost)(ctx, config, transition, dependencies);
      let bridgeError;
      const bridgeScope = ctx.plugin({ async apply(child) {
        try { await applyOriginal(child, config, { ...dependencies, installMemory: async () => migrated.host }); }
        catch (error) { bridgeError = error; }
      } });
      try { await bridgeScope; } catch (error) { bridgeError ??= error; }
      if (bridgeError) {
        try { await bridgeScope.dispose(); }
        catch (cleanup) {
          cleanupRequired = bridgeError;
          bridgeError.nativeMemoryMigrationCleanupError = cleanup;
          bridgeError.retryNativeMemoryMigrationCleanup = async () => {
            await bridgeScope.dispose();
            cleanupRequired = undefined;
          };
        }
        throw bridgeError;
      }
      return migrated.host;
    } });
  ctx.provide('roleplayHarnessLegacyColdStart', coordinator);
}

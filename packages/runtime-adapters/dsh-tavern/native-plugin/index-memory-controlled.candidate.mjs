import { apply as applyFinalBridge, inject } from './index-memory-final-r8.candidate.mjs';
import { installControlledNativeMemoryHost } from './memory-host-controlled.candidate.mjs';

export { inject };
/** The native installer captures store/runtime dependencies here. Cordis and
 * JSON still pass only (ctx, config) to the resulting plugin. */
export function createControlledNativeBridge(dependencies) {
  return { inject, apply: (ctx, config) => apply(ctx, config, dependencies) };
}
export function apply(ctx, config = {}, dependencies = {}) {
  // The ordinary entry never evaluates controlled dependencies.
  if (config.memory?.enabled !== true) return applyFinalBridge(ctx, config);
  return applyFinalBridge(ctx, config, {
    installMemory: (nativeCtx, nativeConfig) => installControlledNativeMemoryHost(nativeCtx, nativeConfig, dependencies),
  });
}

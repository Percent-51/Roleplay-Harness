import { apply as applyControlledBridge, inject } from './index-memory-controlled.candidate.mjs';
import { createNativeProfileMemoryConsentStore } from './native-profile-consent-store.candidate.mjs';
import { NATIVE_CONSENT_SERVICE } from './native-profile-consent-projection.candidate.mjs';
import { createNativeProfileScopeCoverageStore } from './native-profile-scope-coverage.candidate.mjs';

export { inject };
/** Native code captures runtime/source visibility dependencies. JSON and
 * Cordis keep their original (ctx, config) call, never supplying permission. */
export function createNativeConsentBridge(dependencies) {
  // This explicit enhanced factory waits for the original native plugin's
  // successful readiness port; ordinary/off callers retain their old entry.
  return { inject: [...inject, NATIVE_CONSENT_SERVICE], apply: (ctx, config) => apply(ctx, config, dependencies) };
}
export function apply(ctx, config = {}, dependencies = {}) {
  if (config.memory?.enabled !== true) return applyControlledBridge(ctx, config);
  const port = ctx.get(NATIVE_CONSENT_SERVICE);
  const consent = createNativeProfileMemoryConsentStore(port, config.memory.dataRoot);
  const options = { ...dependencies, ...consent,
    withCurrentChat: typeof port.withCurrentChat === 'function' ? (chatId, action) => port.withCurrentChat(chatId, action) : undefined,
  };
  // Older ready ports and roots without a paired cold record retain their
  // original contract. A published record is never inferred or initialized.
  if (typeof port.readScopeCoverage !== 'function') return applyControlledBridge(ctx, config, options);
  const coverage = createNativeProfileScopeCoverageStore(port, { dataRoot: config.memory.dataRoot, path: config.memory.path });
  return coverage.readCoverage().then(value => applyControlledBridge(ctx, config,
    value === undefined ? options : { ...options, memoryScopeCoverage: value }));
}

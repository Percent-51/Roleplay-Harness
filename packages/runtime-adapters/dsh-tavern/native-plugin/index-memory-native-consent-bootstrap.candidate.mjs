import { dirname, isAbsolute, join, resolve } from 'node:path';
import { createNativeConsentBridge, apply as applyNativeConsent, inject as originalInject } from './index-memory-native-consent.candidate.mjs';
import { NATIVE_CONSENT_SERVICE } from './native-profile-consent-projection.candidate.mjs';

export const inject = [...originalInject, NATIVE_CONSENT_SERVICE];
const fail = () => Object.assign(Error('受控原生入口需要原managed service的准确DSH依赖锚'), { code: 'DSHT_MEMORY_CONFIG' });

/** Only the managed native process supplies this anchor. No JSON/config path
 * or provider credential is consulted to obtain runtime dependencies. */
export function resolveNativeConsentRuntimeRoot(environment = process.env) {
  const anchor = environment.DSH_TAVERN_HOST_DEPENDENCY_ANCHOR;
  if (typeof anchor !== 'string' || !isAbsolute(anchor)) throw fail();
  const root = resolve(dirname(anchor), '../../..');
  if (resolve(anchor) !== join(root, 'node_modules', '@deepseek-ai', 'dsh', 'package.json')) throw fail();
  return root;
}

/** Original Cordis module entry. Enhanced use waits for the original native
 * ready port before this apply; old entries are not replaced by this module. */
export function createHistoryNativeConsentBootstrap(dependencies) {
  // A trusted original child captures functions here. Cordis/YAML still calls
  // only (ctx, config); no global registry or serialized function grants use.
  return { inject, apply: (ctx, config) => apply(ctx, config, dependencies) };
}

export async function apply(ctx, config = {}, dependencies) {
  if (config.memory?.enabled !== true) return applyNativeConsent(ctx, config);
  if (dependencies !== undefined && dependencies.historyMode !== true) throw fail();
  const runtimeRoot = resolveNativeConsentRuntimeRoot();
  return createNativeConsentBridge({ ...dependencies, runtimeRoot }).apply(ctx, config);
}

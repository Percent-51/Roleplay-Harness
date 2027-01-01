// SPDX-License-Identifier: AGPL-3.0
import { createStUnifiedHostCandidate } from './unified-host-candidate.mjs';
import { createStFixedExecutionServiceFactory } from './fixed-execution-service.mjs';
import { PUBLIC_EDITION, checkPublicExtensionRoots, requirePublic } from './public-execution-source.mjs';
import { validateNativeContentOptions } from './native-content-options.mjs';

export { validateNativeContentOptions };

export async function createFixedNativeAdapter(options) {
  if (options.fixedExecutionSource?.edition === PUBLIC_EDITION) {
    await checkPublicExtensionRoots(options.distributionRoot, options.dataRoot);
  }
  const {executionServiceFactory,groupResume,manifest}=await createStFixedExecutionServiceFactory(options);
  const forkEnabled=!groupResume&&manifest.nativeForkRevision==='st-native-fork-merge@1'&&manifest.inventory.some(item=>item.url==='/__managed/unified-execution/unified-native-fork.mjs');
  return createStUnifiedHostCandidate({nativeOptions:groupResume?{...options,groupResume}:options,executionServiceFactory,unifiedPlayEnabled:true,forkEnabled,exportEnabled:forkEnabled});
}

/** Installed public entry: no development factory, legacy overlay or plugin discovery. */
export async function createPublicNativeAdapter(options) {
  requirePublic(options?.fixedExecutionSource?.edition === PUBLIC_EDITION);
  await validateNativeContentOptions(options);
  return createFixedNativeAdapter(options);
}

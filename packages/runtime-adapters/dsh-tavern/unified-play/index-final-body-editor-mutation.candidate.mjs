import { createManagedDshTavernService } from '../managed-service-mutation-cold-r2.candidate.mjs';
import { createFinalWriterPermanentStoryDshTavernAdapter } from './index-final-body-editor-writer.candidate.mjs';

/** Explicit cold composition. The old r2 entry still supports caller-owned
 * services; this entry creates the one graph-aware service itself. Creating
 * the facade does not load a descriptor, start the CLI or certify a save. */
export function createFinalMutationPermanentStoryDshTavernAdapter(options = {}, {
  createService = createManagedDshTavernService,
  createAdapter = createFinalWriterPermanentStoryDshTavernAdapter,
} = {}) {
  if (options.unifiedNativeReady !== true || options.nativeFinalWriterReady !== true ||
      options.service !== undefined ||
      ['nativeFinalAgentLoopOverride', 'nativeMutationGraphOverride', 'nativeBridgeModule']
        .some(key => typeof options[key] !== 'string' || !options[key].trim()))
    throw new TypeError('DSHT_FINAL_MUTATION_COLD_INPUT');
  const service = createService(options);
  return createAdapter({ ...options, service });
}

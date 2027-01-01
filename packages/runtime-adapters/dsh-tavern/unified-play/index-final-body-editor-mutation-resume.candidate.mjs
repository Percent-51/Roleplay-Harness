import { createManagedDshTavernService } from '../managed-service-mutation-cold-r3.candidate.mjs';
import { createFinalWriterPermanentStoryDshTavernAdapter } from './index-final-body-editor-resume.candidate.mjs';
import { resolvePermanentStorySelection } from './permanent-story-selection.candidate.mjs';

/** Cold composition only. The actual r3 CLI validates both descriptors; the
 * existing final/resume facade owns identity, save recovery and shutdown. */
export function createFinalMutationPermanentStoryDshTavernAdapter(options = {}, {
  createService = createManagedDshTavernService,
  createAdapter = createFinalWriterPermanentStoryDshTavernAdapter,
} = {}) {
  if (options.unifiedNativeReady !== true || options.nativeFinalWriterReady !== true ||
      options.service !== undefined ||
      ['nativeFinalAgentLoopOverride', 'nativeMutationGraphOverride', 'nativeBridgeModule']
        .some(key => typeof options[key] !== 'string' || !options[key].trim()))
    throw new TypeError('DSHT_FINAL_MUTATION_RESUME_COLD_INPUT');
  const service = createService(options);
  return createAdapter({ ...options, service });
}

/** One explicit enhanced pair. No old/default-off factory is upgraded, and
 * selecting assets neither starts a native service nor declares memory v1. */
export async function resolveFinalMutationStoryResumeSelection(options, dependencies) {
  const selected = await resolvePermanentStorySelection(options, dependencies);
  if (selected.kind !== 'story-body-editor') throw new TypeError('DSHT_FINAL_MUTATION_RESUME_EDITOR_REQUIRED');
  return Object.freeze({ ...selected, kind: 'story-body-editor-mutation-resume',
    factoryExport: 'createFinalMutationPermanentStoryDshTavernAdapter',
    factoryModuleUrl: import.meta.url,
    nativePluginModuleUrl: new URL('./native-plugin-body-editor-drain-r2.candidate.mjs', import.meta.url).href });
}

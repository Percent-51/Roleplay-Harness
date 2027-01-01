import { createFinalMutationPermanentStoryDshTavernAdapter, resolveFinalMutationStoryResumeSelection } from './index-final-body-editor-mutation-resume.candidate.mjs';
import { createFinalWriterPermanentStoryDshTavernAdapter } from './index-final-memory-control.candidate.mjs';

/** Explicit enhanced pair only; ordinary/default-off entries are unchanged. */
export function createPlayerMemoryPermanentStoryDshTavernAdapter(options = {}, dependencies = {}) {
  if (options.nativeMemoryControlReady !== true) throw new TypeError('DSHT_PLAYER_MEMORY_COLD_REQUIRED');
  return createFinalMutationPermanentStoryDshTavernAdapter(options, { ...dependencies,
    createAdapter: dependencies.createAdapter ?? createFinalWriterPermanentStoryDshTavernAdapter });
}
export async function resolvePlayerMemoryStorySelection(options, dependencies) {
  const selected = await resolveFinalMutationStoryResumeSelection(options, dependencies);
  return Object.freeze({ ...selected, kind: 'story-player-memory-control',
    factoryModuleUrl: import.meta.url, factoryExport: 'createPlayerMemoryPermanentStoryDshTavernAdapter',
    nativePluginModuleUrl: new URL('./native-plugin-memory-control.candidate.mjs', import.meta.url).href });
}

import { resolveR3PlayerMemoryStorySelection } from './permanent-story-bootstrap-player-memory-r3-selection.candidate.mjs';

export async function resolveR3PlayerMemoryColdStorySelection(options) {
  const selected = await resolveR3PlayerMemoryStorySelection(options);
  return Object.freeze({ ...selected, kind: 'story-body-editor-bootstrap-player-memory-cold-r3',
    factoryExport: 'createR3PlayerMemoryColdDshTavernAdapter',
    factoryModuleUrl: new URL('./index-bootstrap-player-memory-cold-r3.candidate.mjs', import.meta.url).href,
    nativePluginModuleUrl: new URL('./native-plugin-bootstrap-player-memory-cold-r3.candidate.mjs', import.meta.url).href });
}

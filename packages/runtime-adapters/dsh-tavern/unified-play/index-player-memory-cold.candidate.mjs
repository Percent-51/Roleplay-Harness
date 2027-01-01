import { createPlayerMemoryPermanentStoryDshTavernAdapter, resolvePlayerMemoryStorySelection }
  from './index-player-memory-control.candidate.mjs';

const nativePluginModuleUrl = new URL('./native-plugin-player-memory-cold.candidate.mjs', import.meta.url).href;

/** New explicit pair only. Same managed service and final shutdown facade. */
export function createPlayerMemoryColdDshTavernAdapter(options = {}, dependencies = {}) {
  if (options.nativeBridgeModule !== nativePluginModuleUrl)
    throw new TypeError('DSHT_PLAYER_MEMORY_NATIVE_PAIR');
  return createPlayerMemoryPermanentStoryDshTavernAdapter(options, dependencies);
}

export async function resolvePlayerMemoryColdStorySelection(options, dependencies) {
  const selected = await resolvePlayerMemoryStorySelection(options, dependencies);
  return Object.freeze({ ...selected, kind: 'story-player-memory-cold',
    factoryModuleUrl: import.meta.url, factoryExport: 'createPlayerMemoryColdDshTavernAdapter', nativePluginModuleUrl });
}

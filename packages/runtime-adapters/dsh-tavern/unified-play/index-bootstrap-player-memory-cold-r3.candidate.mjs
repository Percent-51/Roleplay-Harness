import { createR3PlayerMemoryDshTavernAdapter } from './index-bootstrap-player-memory-r3.candidate.mjs';
import { createManagedDshTavernService } from '../managed-service.mjs';
import { createNativeApi } from '../native-api.mjs';
import { withFinalNativeShutdown } from '../final-shutdown-startup-service.candidate.mjs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

const nativePluginModuleUrl = new URL('./native-plugin-bootstrap-player-memory-cold-r3.candidate.mjs', import.meta.url).href;

/** Explicit complete R3 pair. Ordinary R3 and its shutdown contract stay unchanged. */
export function createR3PlayerMemoryColdDshTavernAdapter(options = {}) {
  if (options.nativeBridgeModule !== nativePluginModuleUrl) throw new TypeError('DSHT_R3_PLAYER_MEMORY_NATIVE_PAIR');
  if (options.unifiedNativeReady !== true || options.nativeMemoryControlReady !== true || options.nativeFinalWriterReady !== true)
    throw new TypeError('DSHT_R3_PLAYER_MEMORY_COLD_INPUT');
  const nativeService = options.service ?? createManagedDshTavernService(options);
  const service = withFinalNativeShutdown(nativeService, {
    api: options.shutdownApi ?? createNativeApi({ service: nativeService, request: options.request }),
    receipt: saved => writeFile(join(options.instanceRoot, 'control', `native-final-save-${randomUUID()}.json`),
      JSON.stringify({ at: new Date().toISOString(), ...saved }, null, 2) + '\n', { flag: 'wx' }),
  });
  return createR3PlayerMemoryDshTavernAdapter({ ...options, service });
}

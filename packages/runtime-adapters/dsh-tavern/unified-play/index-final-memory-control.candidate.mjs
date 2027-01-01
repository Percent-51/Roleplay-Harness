import { createUnifiedDshTavernAdapter } from './index-unified-memory-control.candidate.mjs';
import { createPlayTransport } from './transport-explicit-resume.candidate.mjs';
import { createOfficialFrameRenderer } from './renderer-memory-control.candidate.mjs';
import { createManagedDshTavernService } from '../managed-service.mjs';
import { createNativeApi } from '../native-api.mjs';
import { withFinalNativeShutdown } from '../final-shutdown-startup-service.candidate.mjs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

/** Isolated cold entry; the loaded 185-asset plugin and original entries stay unchanged. */
export function createFinalWriterPermanentStoryDshTavernAdapter(options = {}) {
  if (options.nativeMemoryControlReady !== true) throw new TypeError('DSHT_PLAYER_MEMORY_COLD_REQUIRED');
  if (options.nativeFinalWriterReady !== true) throw new TypeError('DSHT_FINAL_WRITER_COLD_REQUIRED');
  if (options.unifiedNativeReady !== true) throw new TypeError('DSHT_STORY_COLD_INPUT');
  const nativeService = options.service ?? createManagedDshTavernService(options);
  const service = withFinalNativeShutdown(nativeService, {
    api: options.shutdownApi ?? createNativeApi({ service: nativeService, request: options.request }),
    receipt: saved => writeFile(join(options.instanceRoot, 'control', `native-final-save-${randomUUID()}.json`),
      JSON.stringify({ at: new Date().toISOString(), ...saved }, null, 2) + '\n', { flag: 'wx' }),
  });
  const runtime = options.runtime ?? createPlayTransport({ service, sourceRoot: options.sourceRoot, request: options.request });
  return createUnifiedDshTavernAdapter({ ...options, service, runtime,
    renderer: createOfficialFrameRenderer({ transport: runtime, service, nativeStory: true }) });
}

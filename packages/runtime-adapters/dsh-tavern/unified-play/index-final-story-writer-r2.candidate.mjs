import { createPermanentStoryDshTavernAdapter } from './index-complete-story-presentation.candidate.mjs';
import { createManagedDshTavernService } from '../managed-service.mjs';
import { createNativeApi } from '../native-api.mjs';
import { withFinalNativeShutdown } from '../final-shutdown-startup-service.candidate.mjs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

/** Explicit enhanced cold entry with the original no-URL startup recovery. */
export function createFinalWriterPermanentStoryDshTavernAdapter(options = {}) {
  if (options.nativeFinalWriterReady !== true) throw new TypeError('DSHT_FINAL_WRITER_COLD_REQUIRED');
  const nativeService = options.service ?? createManagedDshTavernService(options);
  const service = withFinalNativeShutdown(nativeService, { api: options.shutdownApi ?? createNativeApi({ service: nativeService, request: options.request }),
    receipt: saved => writeFile(join(options.instanceRoot, 'control', `native-final-save-${randomUUID()}.json`),
      JSON.stringify({ at: new Date().toISOString(), ...saved }, null, 2) + '\n', { flag: 'wx' }) });
  return createPermanentStoryDshTavernAdapter({ ...options, service });
}

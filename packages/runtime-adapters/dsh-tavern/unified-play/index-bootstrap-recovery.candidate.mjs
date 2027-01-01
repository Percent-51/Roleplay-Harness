import { createUnifiedDshTavernAdapter } from './index-unified-explicit-resume.candidate.mjs';
import { createManagedDshTavernService } from '../managed-service.mjs';
import { createPlayTransport } from './transport-explicit-resume.candidate.mjs';
import { createOfficialFrameRenderer } from './renderer-bootstrap-recovery.candidate.mjs';

/** Ordinary cold Story entry. Editor/resume does not require memory bindings,
 * final-writer declarations or native mutation/AgentLoop descriptors. */
export function createPermanentStoryDshTavernAdapter(options = {}) {
  if (options.unifiedNativeReady !== true) throw new TypeError('DSHT_STORY_COLD_INPUT');
  const service = options.service ?? createManagedDshTavernService(options);
  const runtime = options.runtime ?? createPlayTransport({ service, sourceRoot: options.sourceRoot, request: options.request });
  return createUnifiedDshTavernAdapter({ ...options, service, runtime,
    renderer: createOfficialFrameRenderer({ transport: runtime, service, nativeStory: true }) });
}

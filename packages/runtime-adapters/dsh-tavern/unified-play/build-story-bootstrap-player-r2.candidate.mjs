import assert from 'node:assert/strict';
import { collectFrozenStoryPresentationAssets as collectBase } from './build-story-presentation.candidate.mjs';
export async function collectFrozenStoryPresentationAssets(options) {
  const result = await collectBase(options); assert.equal(result.manifest.bootstrapRecovery?.protocol,2);assert.equal(result.manifest.playerRecovery?.protocol,1);return result;
}

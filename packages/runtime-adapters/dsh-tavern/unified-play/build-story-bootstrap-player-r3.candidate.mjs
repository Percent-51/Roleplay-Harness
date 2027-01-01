import assert from 'node:assert/strict';
import { collectFrozenStoryPresentationAssets as collectBase } from './build-story-presentation.candidate.mjs';

export function assertStoryHandoffManifest(manifest) {
  assert.equal(manifest.bootstrapRecovery?.protocol, 2, 'DSHT_STORY_BOOTSTRAP_GRAPH');
  assert.equal(manifest.playerRecovery?.protocol, 2, 'DSHT_STORY_PLAYER_R3_GRAPH');
  assert.equal(manifest.storyHandoff?.protocol, 1, 'DSHT_STORY_HANDOFF_GRAPH');
}

export async function collectFrozenStoryPresentationAssets(options) {
  const result = await collectBase(options);
  assertStoryHandoffManifest(result.manifest);
  return result;
}

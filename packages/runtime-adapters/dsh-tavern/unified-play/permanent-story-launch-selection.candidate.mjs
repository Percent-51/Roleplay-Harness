import { readFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { resolveBootstrapPlayerStorySelection } from './permanent-story-bootstrap-player-r2-selection.candidate.mjs';

/** Use the same frozen manifest to identify a new pair from launcher and host. */
export async function resolvePermanentStoryLaunchSelection({ frozenGalRoot } = {}, { readManifest = readFile } = {}) {
  if (typeof frozenGalRoot !== 'string' || !isAbsolute(frozenGalRoot)) throw new TypeError('DSHT_STORY_SELECTION_ROOT');
  const text = await readManifest(join(frozenGalRoot, 'BUILD.json'), 'utf8');
  const manifest = JSON.parse(text);
  if (Object.hasOwn(manifest, 'storyHandoff') || manifest.playerRecovery?.protocol === 2) {
    const { resolveBootstrapPlayerStoryHandoffSelection } = await import('./permanent-story-bootstrap-player-r3-selection.candidate.mjs');
    return resolveBootstrapPlayerStoryHandoffSelection({ frozenGalRoot, manifest });
  }
  return resolveBootstrapPlayerStorySelection({ frozenGalRoot }, { readManifest: async () => text });
}

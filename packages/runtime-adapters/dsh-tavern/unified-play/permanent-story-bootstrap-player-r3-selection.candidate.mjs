import { readFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { assertStoryHandoffManifest } from './build-story-bootstrap-player-r3.candidate.mjs';

/** Explicit cold consumer seam. The R2 renderer and public play schema are unchanged. */
export async function resolveBootstrapPlayerStoryHandoffSelection({ frozenGalRoot, manifest: suppliedManifest } = {}) {
  if (typeof frozenGalRoot !== 'string' || !isAbsolute(frozenGalRoot)) throw new TypeError('DSHT_STORY_SELECTION_ROOT');
  const manifest = suppliedManifest ?? JSON.parse(await readFile(join(frozenGalRoot, 'BUILD.json'), 'utf8'));
  assertStoryHandoffManifest(manifest);
  return Object.freeze({ kind: 'story-body-editor-bootstrap-player-r3', frozenGalRoot,
    factoryExport: 'createPermanentStoryDshTavernAdapter',
    factoryModuleUrl: new URL('./index-bootstrap-player-r2.candidate.mjs', import.meta.url).href,
    nativePluginModuleUrl: new URL('./native-plugin-bootstrap-player-r3.candidate.mjs', import.meta.url).href });
}

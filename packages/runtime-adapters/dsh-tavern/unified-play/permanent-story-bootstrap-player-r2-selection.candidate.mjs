import { readFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { resolvePermanentStorySelection } from './permanent-story-selection.candidate.mjs';

/** Explicit cold adopter seam. No change to the old selector or active hosts. */
export async function resolveBootstrapPlayerStorySelection({ frozenGalRoot } = {}, { readManifest = readFile } = {}) {
  if (typeof frozenGalRoot !== 'string' || !isAbsolute(frozenGalRoot)) throw new TypeError('DSHT_STORY_SELECTION_ROOT');
  const text = await readManifest(join(frozenGalRoot, 'BUILD.json'), 'utf8'), manifest = JSON.parse(text);
  if (manifest.bootstrapRecovery === undefined) return resolvePermanentStorySelection({ frozenGalRoot }, { readManifest: async () => text });
  const expected = ['story-surface-client.candidate.mjs', 'execution-story-editor.candidate.mjs',
    'gal-execution-work-story.candidate.mjs', 'gal-work-owner.mjs', 'gal-pack-lifetime.mjs', 'permanent-story-presentation.candidate.mjs'];
  const names = new Set(manifest.assets?.map(row => row.name));
  if (manifest.bootstrapRecovery?.protocol !== 2 || manifest.playerRecovery?.protocol !== 1 || manifest.editor?.factoryCount !== 1 ||
      JSON.stringify(manifest.bootstrapRecovery.replacements) !== JSON.stringify(expected) ||
      expected.concat('bootstrap-surface-call.candidate.mjs').some(name => !names.has(name)))
    throw new TypeError('DSHT_STORY_BOOTSTRAP_GRAPH');
  return Object.freeze({ kind: 'story-body-editor-bootstrap-player', frozenGalRoot,
    factoryExport: 'createPermanentStoryDshTavernAdapter',
    factoryModuleUrl: new URL('./index-bootstrap-player-r2.candidate.mjs', import.meta.url).href,
    nativePluginModuleUrl: new URL('./native-plugin-bootstrap-player-r2.candidate.mjs', import.meta.url).href });
}

import { readFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { resolveBootstrapPlayerStoryHandoffSelection } from './permanent-story-bootstrap-player-r3-selection.candidate.mjs';

/** One fixed module pair for both existing async preparation seams. Selecting
 * an editor graph never upgrades the old graph's factory or its prerequisites. */
export async function resolvePermanentStorySelection({ frozenGalRoot } = {}, { readManifest = readFile } = {}) {
  if (typeof frozenGalRoot !== 'string' || !frozenGalRoot.trim() || !isAbsolute(frozenGalRoot))
    throw new TypeError('DSHT_STORY_SELECTION_ROOT');
  const manifest = JSON.parse(await readManifest(join(frozenGalRoot, 'BUILD.json'), 'utf8'));
  // The long-lived unified host already resolves this selector. Route the
  // exact handoff graph there so it cannot keep selecting the R2 bridge after
  // the R3 frozen manifest is configured; malformed partial R3 declarations
  // are rejected by the paired selector, never treated as an older graph.
  if (Object.hasOwn(manifest, 'storyHandoff') || manifest.playerRecovery?.protocol === 2) {
    return resolveBootstrapPlayerStoryHandoffSelection({ frozenGalRoot, manifest });
  }
  const editor = manifest.editorActions !== undefined;
  if (editor) {
    const names = new Set(manifest.assets?.map(row => row.name));
    if (!manifest.editorActions || manifest.editor?.factoryCount !== 1 ||
        JSON.stringify(manifest.editorActions.changed) !== JSON.stringify(['execution-story-editor.candidate.mjs']) ||
        ['permanent-story-presentation.candidate.mjs', 'execution-story-editor.candidate.mjs',
          'body-editor-client.candidate.mjs', 'body-editor-rpc.candidate.mjs',
          'body-editor-work.candidate.mjs', 'body-editor-presentation.candidate.mjs']
          .some(name => !names.has(name))) throw new TypeError('DSHT_STORY_EDITOR_GRAPH');
  }
  return Object.freeze({
    kind: editor ? 'story-body-editor' : 'story', frozenGalRoot,
    factoryExport: 'createPermanentStoryDshTavernAdapter',
    factoryModuleUrl: new URL(editor ? './index-complete-body-editor.candidate.mjs'
      : './index-complete-story-presentation.candidate.mjs', import.meta.url).href,
    nativePluginModuleUrl: new URL(editor ? './native-plugin-body-editor.candidate.mjs'
      : './native-plugin-story-presentation.candidate.mjs', import.meta.url).href,
  });
}

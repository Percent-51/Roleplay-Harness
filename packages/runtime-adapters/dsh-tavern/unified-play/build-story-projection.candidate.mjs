import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { extractStoryProjectionRuntime } from './extract-story-projection.candidate.mjs';

/** Preserve the frozen caller as input; the story extension is a distinct
 * uninstalled artifact with its own admission, never a rewrite of r2. */
export async function collectStoryProjectionAssets({ baseline, sourceRoot }) {
  const base = resolve(baseline), manifest = JSON.parse(await readFile(join(base, 'BUILD.json'), 'utf8'));
  const assets = new Map();
  for (const { name } of manifest.assets) assets.set(name, await readFile(join(base, name)));
  const runtime = await extractStoryProjectionRuntime({ sourceRoot, galRoots: manifest.roots });
  assets.set('official-gal-runtime.mjs', runtime.source);
  assets.set('story-projection-client.candidate.mjs', await readFile(new URL('./story-projection-client.candidate.mjs', import.meta.url)));
  return { assets, runtime, manifest: { ...manifest, roots: runtime.roots, declarations: runtime.declarations,
    bindings: runtime.bindings, originalRequireBranches: runtime.modules,
    storyProjection: { entry: 'story-projection-client.candidate.mjs', roots: ['UnifiedStoryProjection', 'storyProjectionOptions', 'storyMarkdownProps'],
      sourcePath: runtime.storyProjection.path, media: 'original subscription, anchor placement and trailing media',
      voiceAuto: 'original StoryTranscript options omit it', activeSurfaceInstalled: false, parentCallerFrozen: base },
    assets: [...assets].map(([name, bytes]) => ({ name, bytes: Buffer.byteLength(bytes) })) } };
}
export async function buildStoryProjectionAssets({ outputRoot, ...input }) {
  const collected = await collectStoryProjectionAssets(input), output = resolve(outputRoot);
  await mkdir(output, { recursive: false });
  for (const [name, bytes] of collected.assets) {
    await mkdir(join(output, name, '..'), { recursive: true });
    await writeFile(join(output, name), bytes, { flag: 'wx' });
  }
  await writeFile(join(output, 'BUILD.json'), JSON.stringify(collected.manifest, null, 2), { flag: 'wx' });
  return collected;
}

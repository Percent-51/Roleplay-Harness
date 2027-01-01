import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { collectNativeGalPublicationAssets } from './build-gal-publication.mjs';
import { extractSingleGalScriptRuntime } from './extract-gal-script-runtime.candidate.mjs';

/** Cold candidate only. Preserve the original package/asset graph while one
 * original factory supplies Gal, Script and shared FrameStorage. */
export async function collectGalScriptPublicationAssets(input) {
  const base = await collectNativeGalPublicationAssets(input);
  const combined = await extractSingleGalScriptRuntime({ sourceRoot: input.sourceRoot, galRoots: base.manifest.roots });
  const assets = new Map(base.assets);
  assets.set('official-gal-runtime.mjs', combined.source);
  assets.set('gal-work-owner.mjs', await readFile(new URL('./gal-work-owner-publication-r2.candidate.mjs', import.meta.url)));
  assets.set('gal-publication-owner.mjs', await readFile(new URL('./gal-publication-owner.mjs', import.meta.url)));
  return { ...base, assets, manifest: { ...base.manifest,
    roots: combined.roots, declarations: combined.declarations, bindings: combined.bindings,
    originalRequireBranches: combined.modules,
    singleExecutionFactory: { entry: 'official-gal-runtime.mjs', storage: 'one original forkFrameStorage/bridge',
      frameRoots: combined.frameRoots, originalInitializers: combined.initializers,
      adaptedDeclarations: combined.adaptedDeclarations, reversedOriginalExact: combined.reversedOriginalExact,
      activeSurfaceInstalled: false },
    publicationOwner: { entry: 'gal-publication-owner.mjs', saveOwner: 'gal-work-owner.mjs',
      peers: 'exact native-approved ticket/Session/surface/version/document and caller-supplied original props',
      prepare: 'original message unmount before original resources + pack IO drain',
      nativeSave: 'caller-owned; local prepared is not saved:true' },
    assets: [...assets].map(([name, bytes]) => ({ name, bytes: Buffer.byteLength(bytes) })),
  } };
}

export async function buildGalScriptPublicationAssets({ outputRoot, ...input }) {
  const { assets, manifest } = await collectGalScriptPublicationAssets(input), output = resolve(outputRoot);
  await mkdir(output, { recursive: false });
  for (const [name, bytes] of assets) {
    await mkdir(join(output, name, '..'), { recursive: true });
    await writeFile(join(output, name), bytes, { flag: 'wx' });
  }
  await writeFile(join(output, 'BUILD.json'), JSON.stringify(manifest, null, 2), { flag: 'wx' });
  return manifest;
}

import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { collectNativeGalPackAssets } from './build-gal-pack.mjs';
import { extractNativeGalPackLifetime } from './extract-gal-pack-lifetime.mjs';

/** Independent uninstalled addition. All r3/r1 asset names and bytes remain. */
export async function collectNativeGalPackLifetimeAssets(input) {
  const original = await collectNativeGalPackAssets(input);
  const observed = await extractNativeGalPackLifetime(input), assets = new Map(original.assets);
  assets.set('official-gal-pack-lifetime.mjs', observed.source);
  assets.set('gal-pack-lifetime.mjs', await readFile(new URL('./gal-pack-lifetime.mjs', import.meta.url)));
  return { ...original, assets, manifest: { ...original.manifest,
    packLifetime: { entry: 'gal-pack-lifetime.mjs', original: 'official-gal-pack-transport.mjs',
      seams: observed.lifetimeSeams, scope: 'one original pack port; local IO/feed drain, not native persistence',
      activeSurfaceInstalled: false },
    assets: [...assets].map(([name, bytes]) => ({ name, bytes: Buffer.byteLength(bytes) })) } };
}
export async function buildNativeGalPackLifetimeAssets({ outputRoot, ...input }) {
  const result = await collectNativeGalPackLifetimeAssets(input), output = resolve(outputRoot);
  await mkdir(output, { recursive: false });
  for (const [name, bytes] of result.assets) {
    await mkdir(join(output, name, '..'), { recursive: true });
    await writeFile(join(output, name), bytes, { flag: 'wx' });
  }
  await writeFile(join(output, 'BUILD.json'), JSON.stringify(result.manifest, null, 2), { flag: 'wx' });
  return result.manifest;
}

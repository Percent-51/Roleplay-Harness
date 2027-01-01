import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { collectNativeGalSessionAssets } from './build-gal-session.mjs';
import { collectNativeRemoteAssets } from './extract-remote-runtime.mjs';

export async function collectNativeGalRemoteAssets(input) {
  const [gal, remote] = await Promise.all([collectNativeGalSessionAssets(input), collectNativeRemoteAssets(input)]);
  const assets = new Map(gal.assets);
  for (const [name, bytes] of remote.assets) assets.set(`remote/${name}`, bytes);
  for (const name of ['gal-remote-runtime.mjs', 'gal-remote-client.mjs']) assets.set(name, await readFile(new URL(`./${name}`, import.meta.url)));
  return { assets, nativeRoutes: gal.nativeRoutes, manifest: { ...gal.manifest,
    nativeRemote: { descriptors: remote.descriptors.map(({ source, ...metadata }) => metadata), packages: remote.metadata,
      runtimeEntry: 'gal-remote-runtime.mjs', clientEntry: 'gal-remote-client.mjs', interactions: 'answer',
      activeSurfaceInstalled: false }, assets: [...assets].map(([name, bytes]) => ({ name, bytes: Buffer.byteLength(bytes) })) } };
}
export async function buildNativeGalRemoteAssets({ outputRoot, ...input }) {
  const result = await collectNativeGalRemoteAssets(input), output = resolve(outputRoot);
  await mkdir(output, { recursive: false });
  for (const [name, bytes] of result.assets) { await mkdir(join(output, name, '..'), { recursive: true }); await writeFile(join(output, name), bytes, { flag: 'wx' }); }
  await writeFile(join(output, 'BUILD.json'), JSON.stringify(result.manifest, null, 2), { flag: 'wx' });
  return result.manifest;
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [,, sourceRoot, outputRoot, dependencyAnchor] = process.argv;
  if (!sourceRoot || !outputRoot || !dependencyAnchor) throw new Error('Usage: node build-gal-remote.mjs <fixed-source-root> <new-output-directory> <fixed-runtime-package-anchor>');
  const manifest = await buildNativeGalRemoteAssets({ sourceRoot, outputRoot, dependencyAnchor });
  console.log(JSON.stringify({ assets: manifest.assets.length, bytes: manifest.assets.reduce((sum, item) => sum + item.bytes, 0), nativeRemote: manifest.nativeRemote }));
}

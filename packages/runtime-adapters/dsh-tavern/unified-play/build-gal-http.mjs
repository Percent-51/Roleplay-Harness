import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { collectNativeGalWorkAssets } from './build-gal-work.mjs';
import { extractGalHttp } from './extract-gal-http.mjs';

/** Independent candidate: no changes to the current work-owner-r2 or loader. */
export async function collectNativeGalHttpAssets(input) {
  const original = await collectNativeGalWorkAssets(input), http = await extractGalHttp(input);
  const assets = new Map(original.assets);
  assets.set('official-gal-http.mjs', http.source);
  for (const name of ['gal-work-rpc.mjs', 'gal-http-runtime.mjs'])
    assets.set(name, await readFile(new URL(`./${name}`, import.meta.url)));
  return { ...original, assets, manifest: { ...original.manifest,
    http: { entry: 'gal-http-runtime.mjs', originals: http.originals.map(({ path, name }) => ({ path, name })),
      admission: 'same attached Session/document; explicit read/storage/timer methods only',
      requires: ['caller original Session patch handshake', 'work owner single RPC/save channel'],
      activeSurfaceInstalled: false },
    assets: [...assets].map(([name, bytes]) => ({ name, bytes: Buffer.byteLength(bytes) })) } };
}
export async function buildNativeGalHttpAssets({ outputRoot, ...input }) {
  const result = await collectNativeGalHttpAssets(input), output = resolve(outputRoot);
  await mkdir(output, { recursive: false });
  for (const [name, bytes] of result.assets) {
    await mkdir(join(output, name, '..'), { recursive: true });
    await writeFile(join(output, name), bytes, { flag: 'wx' });
  }
  await writeFile(join(output, 'BUILD.json'), JSON.stringify(result.manifest, null, 2), { flag: 'wx' });
  return result.manifest;
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [,, sourceRoot, outputRoot, dependencyAnchor] = process.argv;
  if (!sourceRoot || !outputRoot || !dependencyAnchor)
    throw new Error('Usage: node build-gal-http.mjs <fixed-source-root> <new-output-directory> <fixed-runtime-package-anchor>');
  const result = await buildNativeGalHttpAssets({ sourceRoot, outputRoot, dependencyAnchor });
  console.log(JSON.stringify({ assets: result.assets.length,
    bytes: result.assets.reduce((sum, item) => sum + item.bytes, 0), http: result.http }));
}

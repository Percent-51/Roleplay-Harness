import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { collectNativeGalRemoteAssets } from './build-gal-remote.mjs';
import { extractNativeGalRuntime } from './extract-gal-runtime.mjs';
import { galHostBindings } from './build-gal.mjs';

/** New cold candidate, not a change to the loaded base/Helper or Remote r1. */
export async function collectNativeGalWorkAssets(input) {
  const original = await collectNativeGalRemoteAssets(input);
  const roots = [...original.manifest.roots, 'forkFrameStorage', 'installFrameStorageBridge',
    'flushTavernSessionFramesBeforeGenerate'];
  const runtime = await extractNativeGalRuntime({ ...input, roots, bindings: galHostBindings });
  // Only expose the original queue's size. Its receive/queue/grant/flush and
  // ACK logic stay untouched; document.inert cannot stop script messages.
  const storageExports = 'return { load, flush, snapshot, capability, register, receive, start, stop, readZoom, writeZoom, zoomLoaded: () => loaded, loaded: () => loaded, seen, markSeen };';
  if (runtime.source.split(storageExports).length !== 2)
    throw new Error('DSHT_GAL_STORAGE_INSPECTION_SEAM');
  const inspected = runtime.source.replace(storageExports,
    storageExports.replace('seen, markSeen };', 'seen, markSeen, pendingWrites: () => pending.length };'));
  const assets = new Map(original.assets);
  assets.set('official-gal-runtime.mjs', inspected);
  for (const name of ['gal-work-owner.mjs', 'gal-work-runtime.mjs'])
    assets.set(name, await readFile(new URL(`./${name}`, import.meta.url)));
  return { assets, nativeRoutes: original.nativeRoutes, manifest: { ...original.manifest,
    roots: runtime.roots, declarations: runtime.declarations, bindings: runtime.bindings,
    workOwner: { entry: 'gal-work-owner.mjs', runtimeEntry: 'gal-work-runtime.mjs',
      storage: 'same original Gal factory forkFrameStorage',
      saveCut: 'original pendingWrites read-only inspection; flush/drain until empty before prepared',
      requires: ['caller already-attached native Session', 'caller method-authorizing native RPC/readNative',
        'real native settings/card/pack readiness', 'caller native save/flush/detach'], activeSurfaceInstalled: false },
    assets: [...assets].map(([name, bytes]) => ({ name, bytes: Buffer.byteLength(bytes) })) } };
}
export async function buildNativeGalWorkAssets({ outputRoot, ...input }) {
  const result = await collectNativeGalWorkAssets(input), output = resolve(outputRoot);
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
    throw new Error('Usage: node build-gal-work.mjs <fixed-source-root> <new-output-directory> <fixed-runtime-package-anchor>');
  const manifest = await buildNativeGalWorkAssets({ sourceRoot, outputRoot, dependencyAnchor });
  console.log(JSON.stringify({ assets: manifest.assets.length,
    bytes: manifest.assets.reduce((sum, item) => sum + item.bytes, 0), workOwner: manifest.workOwner }));
}

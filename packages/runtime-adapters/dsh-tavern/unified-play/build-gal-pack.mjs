import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { collectNativeGalHttpAssets } from './build-gal-http.mjs';
import { extractNativeGalRuntime } from './extract-gal-runtime.mjs';
import { galHostBindings } from './build-gal.mjs';

/** Original asset carrier and UI bindings in a new uninstalled candidate. */
export async function collectNativeGalPackAssets(input) {
  const original = await collectNativeGalHttpAssets(input);
  const [transport, ui] = await Promise.all([
    extractNativeGalRuntime({ ...input, roots: ['createPackTransport'] }),
    extractNativeGalRuntime({ ...input, roots: ['packUi', 'stageGlobalSettingsOptions'],
      bindings: galHostBindings.filter(name => !['packUi', 'stageGlobalSettingsOptions'].includes(name)) }),
  ]);
  const assets = new Map(original.assets);
  assets.set('official-gal-pack-transport.mjs', transport.source);
  assets.set('official-gal-pack-ui.mjs', ui.source);
  assets.set('gal-pack-runtime.mjs', await readFile(new URL('./gal-pack-runtime.mjs', import.meta.url)));
  return { ...original, assets, manifest: { ...original.manifest,
    pack: { entry: 'gal-pack-runtime.mjs', transport: { roots: transport.roots, declarations: transport.declarations },
      ui: { roots: ui.roots, bindings: ui.bindings, declarations: ui.declarations, originalRequireBranches: ui.modules },
      requires: ['original authenticated asset-library v2 carrier', 'caller method-authorizing native RPC',
        'same original React/ReactDOM and native Session input', 'caller transport/SSE/save lifetime'],
      activeSurfaceInstalled: false },
    assets: [...assets].map(([name, bytes]) => ({ name, bytes: Buffer.byteLength(bytes) })) } };
}
export async function buildNativeGalPackAssets({ outputRoot, ...input }) {
  const result = await collectNativeGalPackAssets(input), output = resolve(outputRoot);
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
    throw new Error('Usage: node build-gal-pack.mjs <fixed-source-root> <new-output-directory> <fixed-runtime-package-anchor>');
  const result = await buildNativeGalPackAssets({ sourceRoot, outputRoot, dependencyAnchor });
  console.log(JSON.stringify({ assets: result.assets.length,
    bytes: result.assets.reduce((sum, item) => sum + item.bytes, 0), pack: result.pack }));
}

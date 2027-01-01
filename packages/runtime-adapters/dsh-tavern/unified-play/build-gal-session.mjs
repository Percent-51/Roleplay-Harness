import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { collectNativeGalAssets } from './build-gal.mjs';
import { extractNativeGalServices } from './extract-gal-services.mjs';
import { extractOfficialConversation } from './extract-conversation-runtime.mjs';

/** Complete independent Gal input candidate. The base/Helper collector and
 * active service are untouched. Every native module comes from fixed sources. */
export async function collectNativeGalSessionAssets({ sourceRoot, dependencyAnchor }) {
  const [gal, services, conversation] = await Promise.all([
    collectNativeGalAssets({ sourceRoot, dependencyAnchor }), extractNativeGalServices({ sourceRoot }),
    extractOfficialConversation({ sourceRoot, dependencyAnchor }),
  ]);
  const assets = new Map(gal.assets);
  assets.set('official-gal-services.mjs', services.source);
  for (const name of ['primitives', 'conversation', 'chat', 'stream']) assets.set(`conversation/${name}.mjs`, conversation[name].source);
  for (const name of ['gal-conversation-runtime.mjs', 'native-conversation-client.mjs', 'gal-session-services.mjs'])
    assets.set(name, await readFile(new URL(`./${name}`, import.meta.url)));
  const installed = createRequire(dependencyAnchor), streamPath = installed.resolve('@deepseek-ai/dsh-api-session-controller/package.json'),
    streamPackage = JSON.parse(await readFile(streamPath, 'utf8'));
  if (streamPackage.version !== '0.2.1-rc.2') throw new Error(`DSHT_GAL_STREAM_VERSION:${streamPackage.version}`);
  const metadata = [...conversation.metadata, { name: streamPackage.name, version: streamPackage.version,
    license: streamPackage.license, path: streamPath }];
  for (const pkg of metadata) assets.set(`conversation/licenses/${pkg.name.slice('@deepseek-ai/'.length)}.txt`,
    await readFile(join(dirname(pkg.path), 'LICENSE')));
  return { assets, nativeRoutes: gal.nativeRoutes, manifest: { ...gal.manifest,
    sessionInputs: { roots: services.roots, declarations: services.declarations, bindings: services.bindings,
      originalRequireBranches: services.modules, conversationMetadata: metadata,
      runtimeEntry: 'gal-session-services.mjs', conversationEntry: 'gal-conversation-runtime.mjs',
      dependencies: ['caller authenticated same-Session rpc/readNative', 'original caller-owned tavernSessionSignals'],
      activeSurfaceInstalled: false },
    assets: [...assets].map(([name, bytes]) => ({ name, bytes: Buffer.byteLength(bytes) })) } };
}

export async function buildNativeGalSessionAssets({ sourceRoot, dependencyAnchor, outputRoot }) {
  const result = await collectNativeGalSessionAssets({ sourceRoot, dependencyAnchor });
  const output = resolve(outputRoot); await mkdir(output, { recursive: false });
  for (const [name, bytes] of result.assets) {
    await mkdir(join(output, name, '..'), { recursive: true });
    await writeFile(join(output, name), bytes, { flag: 'wx' });
  }
  await writeFile(join(output, 'BUILD.json'), JSON.stringify(result.manifest, null, 2), { flag: 'wx' });
  return result.manifest;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [,, sourceRoot, outputRoot, dependencyAnchor] = process.argv;
  if (!sourceRoot || !outputRoot || !dependencyAnchor) throw new Error('Usage: node build-gal-session.mjs <fixed-source-root> <new-output-directory> <fixed-runtime-package-anchor>');
  const manifest = await buildNativeGalSessionAssets({ sourceRoot, outputRoot, dependencyAnchor });
  console.log(JSON.stringify({ assets: manifest.assets.length, bytes: manifest.assets.reduce((sum, item) => sum + item.bytes, 0),
    source: manifest.source, sessionInputs: manifest.sessionInputs }));
}

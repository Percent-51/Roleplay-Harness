import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { collectOfficialMarkdownAssets } from './extract-markdown-runtime.mjs';
import { extractNativeGalRuntime } from './extract-gal-runtime.mjs';

export const galHostBindings = ['React', 'ReactDOM', 'DshUi', 'rpc', 'liveTavernView', 'tavernSessionSignals',
  'tavernCoordination', 'bubbleStore', 'packTransport', 'packUi', 'stageGlobalSettingsOptions'];

/** Separate, uninstalled Gal candidate. Never mutates the frozen base/Helper
 * asset collector, original package or dependency tree. */
export async function collectNativeGalAssets({ sourceRoot, dependencyAnchor }) {
  const source = resolve(sourceRoot);
  const metadata = JSON.parse(await readFile(join(source, 'package.json'), 'utf8'));
  if (metadata.version !== '3.3.0') throw new Error(`DSHT_GAL_SOURCE_VERSION:${metadata.version}`);
  const [host, markdown] = await Promise.all([
    extractNativeGalRuntime({ sourceRoot: source, bindings: galHostBindings }),
    collectOfficialMarkdownAssets({ sourceRoot: source, dependencyAnchor }),
  ]);
  const assets = new Map();
  for (const [name, bytes] of markdown.assets) assets.set(`markdown/${name}`, bytes);
  const entry = `markdown/${markdown.entryName}`, text = assets.get(entry).toString();
  // These are the actual React and DOM factory already selected together by
  // the fixed published Markdown extractor, not a second React distribution.
  const reactPattern = /root\.render\((\w+)\.createElement\(/g;
  const domPattern = /const dom = (\w+)\(\), root = dom\.createRoot\(container\)/g;
  const react = [...text.matchAll(reactPattern)], dom = [...text.matchAll(domPattern)];
  if (react.length !== 1 || dom.length !== 1) throw new Error('DSHT_GAL_PRIMITIVES_SEAM_CHANGED');
  assets.set(entry, `${text}\nexport {${react[0][1]} as React};\nexport const ReactDOM=${dom[0][1]}();\n`);
  assets.set('official-gal-runtime.mjs', host.source);
  const setupText = await readFile(join(source, 'tavern-plugin/src/client/asset-pack-setup-ui.js'), 'utf8');
  const setupReady = /const stageSetupReady=binding=>[^\n]+;/.exec(setupText)?.[0];
  const setupStart = setupText.indexOf('const stageSetup=(()=>{');
  const setupEnd = setupText.indexOf('\nfunction useStageSetupAutoOpen', setupStart);
  if (!setupReady || setupStart < 0 || setupEnd < 0) throw new Error('DSHT_GAL_SETUP_SOURCE_SEAM_CHANGED');
  assets.set('official-gal-setup.mjs', `// AGPL-3.0; unchanged native stage setup gate.\nexport function createNativeStageSetup(){\n${setupReady}\n${setupText.slice(setupStart, setupEnd)}\nreturn stageSetup;\n}\n`);
  const plugin = await readFile(join(source, 'tavern-plugin/packages/dsh-tavern-stage/lib/client.js'), 'utf8');
  const errorSeam = "console.error('[dsh-tavern-stage] activation failed',failure,...(failure.errors || []));";
  if (plugin.split(errorSeam).length !== 2) throw new Error('DSHT_GAL_ACTIVATION_REPORT_SEAM_CHANGED');
  assets.set('official-gal-plugin.mjs', plugin.replace(errorSeam, `host.report?.(failure);${errorSeam}`));
  assets.set('gal-client.mjs', await readFile(new URL('./gal-client.mjs', import.meta.url)));
  assets.set('gal-rpc-channel.mjs', await readFile(new URL('./gal-rpc-channel.mjs', import.meta.url)));
  // Original stage-owned lazy endpoints and the host's cues retain their URLs.
  // The live native service already owns those endpoints; an isolated consumer
  // can serve these exact bytes instead, without rewriting the original plugin.
  const nativeRoutes = {};
  for (const name of ['skin-overlay.mjs', 'live2d-client.mjs']) {
    const key = `native/client-assets/${name}`;
    assets.set(key, await readFile(join(source, 'tavern-plugin/packages/dsh-tavern-stage/lib/client', name)));
    nativeRoutes[`/api/dsh-tavern/client-assets/${name}`] = key;
  }
  for (const name of ['open.ogg', 'close.ogg', 'move.ogg', 'confirm.ogg', 'cancel.ogg', 'toggle.ogg', 'choice.ogg', 'CREDITS.md']) {
    const key = `native/client-assets/ui-sfx/${name}`;
    assets.set(key, await readFile(join(source, 'tavern-plugin/lib/client-assets/ui-sfx', name)));
    nativeRoutes[`/api/dsh-tavern/client-assets/ui-sfx/${name}`] = key;
  }
  const cornerKey = 'native/vendor/runtime-assets/gal-stage/corner.webp';
  assets.set(cornerKey, await readFile(join(source, 'tavern-plugin/lib/vendor/runtime-assets/gal-stage/corner.webp')));
  nativeRoutes['/api/dsh-tavern/vendor/runtime-assets/gal-stage/corner.webp'] = cornerKey;
  for (const name of ['pixi.min.js', 'pixi-filters.js', 'LICENSE-pixi.js', 'LICENSE-pixi-filters']) {
    const key = `native/vendor/runtime-assets/pixi/${name}`;
    assets.set(key, await readFile(join(source, 'tavern-plugin/lib/vendor/runtime-assets/pixi', name)));
    nativeRoutes[`/api/dsh-tavern/vendor/runtime-assets/pixi/${name}`] = key;
  }
  assets.set('LICENSE', await readFile(join(source, 'LICENSE')));
  return { assets, nativeRoutes, manifest: {
    source: { version: metadata.version, commit: 'c8f31d62689092646517cb05955101e0bad2fb69', license: 'AGPL-3.0' },
    frontend: { version: markdown.version, license: markdown.license, entry,
      styles: markdown.styles.map(name => `markdown/${name}`) },
    roots: host.roots, bindings: host.bindings, declarations: host.declarations, originalRequireBranches: host.modules, nativeRoutes,
    patches: ['fixed native Markdown slice: export its existing React/ReactDOM pair for stage views',
      'original optional stage activation catch: report original failure to the native host as well as original console.error'],
    assets: [...assets].map(([name, bytes]) => ({ name, bytes: Buffer.byteLength(bytes) })),
  } };
}

/** Write a separate candidate directory; never replace source or an active build. */
export async function buildNativeGalAssets({sourceRoot,dependencyAnchor,outputRoot}) {
  const {assets,manifest}=await collectNativeGalAssets({sourceRoot,dependencyAnchor});
  const output=resolve(outputRoot);
  await mkdir(output,{recursive:false});
  for(const [name,bytes]of assets){
    await mkdir(join(output,name,'..'),{recursive:true});
    await writeFile(join(output,name),bytes,{flag:'wx'});
  }
  await writeFile(join(output,'BUILD.json'),JSON.stringify(manifest,null,2),{flag:'wx'});
  return manifest;
}

if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  const [,,sourceRoot,outputRoot,dependencyAnchor]=process.argv;
  if(!sourceRoot||!outputRoot||!dependencyAnchor)throw new Error('Usage: node build-gal.mjs <fixed-source-root> <new-output-directory> <fixed-runtime-package-anchor>');
  const manifest=await buildNativeGalAssets({sourceRoot,outputRoot,dependencyAnchor});
  console.log(JSON.stringify({offline:true,source:manifest.source,assets:manifest.assets.length,
    bytes:manifest.assets.reduce((n,a)=>n+a.bytes,0),nativeRoutes:manifest.nativeRoutes,frontend:manifest.frontend}));
}

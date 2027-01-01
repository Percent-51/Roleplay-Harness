import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { collectNativeGalWorkbenchAssets } from './build-gal-workbench.mjs';
import { extractNativeGalRuntime } from './extract-gal-runtime.mjs';
import { galHostBindings } from './build-gal.mjs';

/** One original factory, with its existing prose/bubble publication exported.
 * Never instantiate a second Gal closure for each message. The live owner
 * supplies this factory's runtime to the message mount. Cold candidate only. */
export async function collectNativeGalPublicationAssets(input) {
  const original=await collectNativeGalWorkbenchAssets(input);
  const native=await extractNativeGalRuntime({...input,
    roots:[...original.manifest.roots,'bubblePublicationType'],bindings:galHostBindings});
  const before='return { load, flush, snapshot, capability, register, receive, start, stop, readZoom, writeZoom, zoomLoaded: () => loaded, loaded: () => loaded, seen, markSeen };';
  if(native.source.split(before).length!==2)throw new Error('DSHT_GAL_PUBLICATION_STORAGE_SEAM');
  const source=native.source.replace(before,before.replace('seen, markSeen };','seen, markSeen, pendingWrites: () => pending.length };'));
  const assets=new Map(original.assets);
  assets.set('official-gal-runtime.mjs',source);
  assets.set('gal-publication-client.mjs',await readFile(new URL('./gal-publication-client.mjs',import.meta.url)));
  return {...original,assets,manifest:{...original.manifest,roots:native.roots,declarations:native.declarations,
    bindings:native.bindings,originalRequireBranches:native.modules,
    publication:{entry:'gal-publication-client.mjs',root:'bubblePublicationType',
      factory:'same original Gal runtime, never a second message-owned Gal state',activeSurfaceInstalled:false},
    assets:[...assets].map(([name,bytes])=>({name,bytes:Buffer.byteLength(bytes)}))}};
}
export async function buildNativeGalPublicationAssets({outputRoot,...input}) {
  const collected=await collectNativeGalPublicationAssets(input),output=resolve(outputRoot);
  await mkdir(output,{recursive:false});
  for(const [name,bytes] of collected.assets){await mkdir(join(output,name,'..'),{recursive:true});await writeFile(join(output,name),bytes,{flag:'wx'});}
  await writeFile(join(output,'BUILD.json'),JSON.stringify(collected.manifest,null,2),{flag:'wx'});
  return collected.manifest;
}

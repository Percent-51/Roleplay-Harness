import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

/** Compose the already-admitted frozen Gal graph with the actual execution
 * caller. No extraction rerun, duplicate owner, new entry or installation. */
export async function buildGalExecutionCompositionAssets({ baseline, outputRoot }) {
  const base=resolve(baseline),output=resolve(outputRoot);
  const previous=JSON.parse(await readFile(join(base,'BUILD.json'),'utf8'));
  const assets=new Map();
  for(const row of previous.assets)assets.set(row.name,await readFile(join(base,row.name)));
  const added=['execution-gal-client-r2.candidate.mjs','gal-execution-work.candidate.mjs','script-host.mjs','work-dom.mjs'];
  for(const name of added){
    if(assets.has(name))throw new Error(`DSHT_GAL_EXECUTION_BASE_CONFLICT:${name}`);
    assets.set(name,await readFile(new URL(name,import.meta.url)));
  }
  const manifest={...previous,executionComposition:{baseline:base,added,oneFactory:true,oneStorageBridge:true,
    scriptErrors:'original execution control receipt/query recovery',galErrors:'original Gal RPC + cancelled read + pack owner',
    nativeFlush:'original adapter-owned after all prepared',retireAck:'actual Script disposal + Gal retire before new caller ACK',
    activeSurfaceInstalled:false,entryInstalled:false},
    assets:[...assets].map(([name,bytes])=>({name,bytes:Buffer.byteLength(bytes)}))};
  await mkdir(output,{recursive:false});
  for(const [name,bytes] of assets){await mkdir(join(output,name,'..'),{recursive:true});await writeFile(join(output,name),bytes,{flag:'wx'});}
  await writeFile(join(output,'BUILD.json'),JSON.stringify(manifest,null,2),{flag:'wx'});
  return manifest;
}

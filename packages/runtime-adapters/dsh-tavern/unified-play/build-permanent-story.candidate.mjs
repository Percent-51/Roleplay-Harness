import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {collectUnifiedPlayAssets} from './build.mjs';

/** Cold composition of the fixed unified base with a frozen Gal/Story graph.
 * All collisions are exact, except the existing published React export seam. */
export async function collectPermanentStoryAssets({sourceRoot,dependencyAnchor,frozenGalRoot}){
  if(!frozenGalRoot)throw new TypeError('DSHT_STORY_FROZEN_GRAPH_REQUIRED');
  const frozen=resolve(frozenGalRoot),gal=JSON.parse(await readFile(join(frozen,'BUILD.json'),'utf8'));
  assert.equal(gal.source.commit,'c8f31d62689092646517cb05955101e0bad2fb69');
  const base=await collectUnifiedPlayAssets({sourceRoot,dependencyAnchor});
  const assets=new Map(base.assets),collisions=[];
  for(const row of gal.assets){
    const bytes=await readFile(join(frozen,row.name));assert.equal(bytes.length,row.bytes,row.name);
    if(assets.has(row.name)){
      const old=Buffer.from(assets.get(row.name));let seam;
      if(!old.equals(bytes)){
        assert.equal(row.name,'markdown/official-markdown-runtime.mjs','Unexpected asset collision');
        const suffix='\nexport {C as React};\nexport const ReactDOM=hC();\n';
        assert.equal(bytes.toString(),old.toString()+suffix,'React exports must be the only Markdown difference');
        seam={before:'',after:suffix,reverseEqualsUnified:true};
      }
      collisions.push({name:row.name,equal:old.equals(bytes),...(seam?{seam}:{})});
    }
    assets.set(row.name,bytes);
  }
  // New caller source is bound to the final cold artifact, not overwritten
  // into the earlier frozen 159-piece candidate.
  const additions=['execution-story-client.candidate.mjs','permanent-story-execution.candidate.mjs',
    'gal-card-page-rpc.mjs','native-stage-menu-rpc.mjs','execution-story-entry.candidate.mjs','story-surface-entry.candidate.mjs'];
  for(const name of additions)assets.set(name,await readFile(new URL(name,import.meta.url)));
  const styles=[...new Set([...base.styles,...gal.frontend.styles])];
  for(const name of styles)assert.ok(assets.has(name),name);
  return {assets,styles,manifest:{source:base.manifest.source,base:base.manifest,gal,
    frozenGalRoot:frozen,collisions,styles,additions,
    storageLease:{deliveryId:'dsh-story-peer-storage-r5',limitedAdmission:'memory/dsh-story-peer-storage-review-0951/READBACK.json'},
    entry:'execution-story-entry.candidate.mjs',sameExecutionFactory:true,installed:false,
    assets:[...assets].map(([name,bytes])=>({name,bytes:Buffer.byteLength(bytes)}))}};
}

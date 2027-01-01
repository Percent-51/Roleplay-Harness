import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolve,join,relative,isAbsolute} from 'node:path';
import {peerFrameStorageLeaseSource} from './peer-frame-storage-lease.candidate.mjs';

/** Load the exact cold presentation artifact. No installation, re-extraction,
 * overwrite collision or current-source substitution during native startup. */
export async function collectFrozenStoryPresentationAssets({sourceRoot,frozenGalRoot}){
  if(!sourceRoot||!frozenGalRoot)throw new TypeError('DSHT_STORY_COLD_GRAPH_REQUIRED');
  assert.equal(JSON.parse(await readFile(join(resolve(sourceRoot),'package.json'),'utf8')).version,'3.3.0');
  const root=resolve(frozenGalRoot),manifest=JSON.parse(await readFile(join(root,'BUILD.json'),'utf8'));
  assert.equal(manifest.source.commit,'c8f31d62689092646517cb05955101e0bad2fb69');
  assert.equal(manifest.presentation.entry,'execution-story-presentation-entry.candidate.mjs');
  const assets=new Map();for(const row of manifest.assets){
    const target=resolve(root,row.name),child=relative(root,target);assert.ok(child&&!child.startsWith('..')&&!isAbsolute(child));
    const bytes=await readFile(target);assert.equal(bytes.length,row.bytes,row.name);assets.set(row.name,bytes);
  }
  const runtime=assets.get('official-gal-runtime.mjs').toString();assert.equal(runtime.split(peerFrameStorageLeaseSource).length,2);
  for(const name of manifest.styles)assert.ok(assets.has(name),name);
  return{assets,manifest,styles:manifest.styles};
}

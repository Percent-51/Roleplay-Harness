import {supplyPackExport} from './pack-export-installation.mjs';
import {supplyCardPackExport} from './pack-export-card-installation.mjs';
const root='product/runtime/dsh-tavern/story-assets/';
const bytes=value=>Buffer.isBuffer(value)?value:typeof value==='string'?Buffer.from(value):null;
const fail=target=>Object.assign(new Error('素材导出累计供件不一致：'+target),{code:'DSHT_PACK_EXPORT_RESOURCE_SEAM',target});
/** Dynamic target-keyed supply. Never replace a newer complete resource list
 * with the producer's historical frozen inventory. Binary objects stay shared. */
export async function supplyCompletePackExport({currentBodies,currentResources,parse,card=true}={}){
  if(!(currentBodies instanceof Map)||!(currentResources instanceof Map))throw new TypeError('Current complete body/resource Maps required');
  const aligned=new Map(currentBodies);
  for(const[target,value]of currentResources){if(!target.startsWith(root))continue;const old=bytes(aligned.get(target)),resource=bytes(value);if(!resource)throw fail(target);if(old&&!old.equals(resource))throw fail(target);if(!old&&/\.(mjs|js|json)$/.test(target))aligned.set(target,resource.toString('utf8'));}
  // A cumulative caller can already contain the card successor. Reverse only
  // its exact declared seams, then replay both owners; never skip global gates
  // or replace a whole later body with this producer's historical before.
  const native='product/packages/runtime-adapters/dsh-tavern/unified-play/native-plugin.mjs';
  if(aligned.get(native)?.includes("import {createCardPackExportOwner}")){
    const projected=await supplyCardPackExport({currentBodies:aligned,parse});
    for(const seam of [...projected.projectionSeams].reverse()){
      const body=aligned.get(seam.target)?.toString();
      if(typeof body!=='string'||body.split(seam.to).length!==2)throw fail(seam.target);
      aligned.set(seam.target,body.replace(seam.to,seam.from));
    }
  }
  const global=await supplyPackExport({currentBodies:aligned,parse}),result=card?await supplyCardPackExport({currentBodies:global.currentBodies,parse}):global;
  const changes=new Map();for(const row of [...global.targets,...(card?result.targets:[])]){const previous=changes.get(row.target);changes.set(row.target,previous?{...row,before:previous.before}:row);}
  for(const row of changes.values())row.before=currentBodies.has(row.target)?currentBodies.get(row.target).toString():currentResources.has(row.target)?bytes(currentResources.get(row.target)).toString():null;
  const resources=new Map(currentResources);for(const row of changes.values())if(row.kind==='resource')resources.set(row.target,Buffer.from(row.after));
  const build=JSON.parse(result.currentBodies.get(root+'BUILD.json')),names=new Set(),resourceRows=[];
  for(const row of build.assets){if(names.has(row.name))throw fail(root+row.name);names.add(row.name);const target=root+row.name,source=resources.get(target),value=bytes(source);if(!value||value.length!==row.bytes)throw fail(target);resourceRows.push({target,name:row.name,bytes:value.length,source});}
  const manifest=resources.get(root+'BUILD.json');if(!bytes(manifest)?.equals(Buffer.from(result.currentBodies.get(root+'BUILD.json'))))throw fail(root+'BUILD.json');resourceRows.push({target:root+'BUILD.json',name:'BUILD.json',bytes:bytes(manifest).length,source:manifest});
  return {contract:'native-pack-export-complete@1',complete:true,activeWrites:0,currentBodies:result.currentBodies,currentResources:resources,targets:[...changes.values()],resourceRows,moduleSources:[...changes.values()].filter(row=>row.kind==='module'),inventory:{assets:names.size,resources:resourceRows.length},compileCalls:0,modelCalls:0,hostStarts:0,actualInstalled:false};
}

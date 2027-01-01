import {supplyCompletePackExport} from './pack-export-complete-supplier.mjs';
import {supplyDispatchClose} from './pack-export-dispatch-installation.mjs';
const root='product/runtime/dsh-tavern/story-assets/';
const fail=target=>Object.assign(new Error('素材导出完整后继接头不匹配：'+target),{code:'DSHT_PACK_EXPORT_DISPATCH_COMPLETE_SEAM',target});
const asBytes=value=>Buffer.isBuffer(value)?value:typeof value==='string'?Buffer.from(value):null;
/** Replay only exact successor hunks through the original complete supplier.
 * Caller bodies/resources remain owned by the caller; no historical inventory
 * or whole older body can overwrite newer unrelated content. */
export async function supplyCompletePackExportWithDispatch({currentBodies,currentResources,parse,card=true}={}){
 if(!(currentBodies instanceof Map)||!(currentResources instanceof Map)||typeof parse!=='function')throw new TypeError('Current complete Maps and original parser required');
 let bodies=new Map(currentBodies),resources=new Map(currentResources);
 // Preserve the original complete supplier's input alignment gate before any
 // inverse projection can replace a conflicting resource with its body.
 for(const[target,value]of resources){if(!target.startsWith(root))continue;const resource=asBytes(value),old=bodies.has(target)?asBytes(bodies.get(target)):null;if(!resource||bodies.has(target)&&(!old||!old.equals(resource)))throw fail(target);if(!bodies.has(target)&&/\.(mjs|js|json)$/.test(target))bodies.set(target,resource.toString('utf8'));}
 const control=root+'pack-export-control.mjs',lifetime=root+'gal-pack-bootstrap-lifetime.mjs';
 const hasSuccessor=bodies.get(lifetime)?.toString().includes('exportDispatchFailures')||bodies.get(control)?.toString().includes('record.failureKind');
 if(hasSuccessor){
  const checked=supplyDispatchClose({currentBodies:bodies,currentResources:resources,parse});
  for(const seam of [...checked.projectionSeams].reverse()){
   const body=bodies.get(seam.target)?.toString();if(typeof body!=='string'||body.split(seam.to).length!==2)throw fail(seam.target);
   const restored=body.replace(seam.to,seam.from);bodies.set(seam.target,restored);resources.set(seam.target,Buffer.from(restored));
  }
  const buildTarget=root+'BUILD.json',previous=bodies.get(buildTarget)?.toString(),build=JSON.parse(previous);
  for(const target of[control,lifetime]){const row=build.assets.find(value=>root+value.name===target);if(!row)throw fail(target);row.bytes=Buffer.byteLength(bodies.get(target));}
  const updated=JSON.stringify(build,null,2);bodies.set(buildTarget,updated);resources.set(buildTarget,Buffer.from(updated));
  const fixed='product/packages/runtime-adapters/dsh-tavern/installation/fixed-story-asset-source.mjs',source=bodies.get(fixed)?.toString(),ast=parse(source,{ecmaVersion:'latest',sourceType:'module'}),literal=ast.body.flatMap(node=>node.declarations??[]).find(row=>row.id.name==='manifestSource')?.init;
  if(literal?.type!=='Literal'||literal.value!==previous)throw fail(fixed);
  bodies.set(fixed,source.slice(0,literal.start)+JSON.stringify(updated)+source.slice(literal.end));
 }
 const original=await supplyCompletePackExport({currentBodies:bodies,currentResources:resources,parse,card});
 const result=supplyDispatchClose({currentBodies:original.currentBodies,currentResources:original.currentResources,parse});
 const changes=new Map();for(const row of[...original.targets,...result.targets])changes.set(row.target,{...row,before:currentBodies.has(row.target)?currentBodies.get(row.target).toString():currentResources.has(row.target)?asBytes(currentResources.get(row.target)).toString():null});
 return{...original,...result,contract:'native-pack-export-complete-with-dispatch@1',complete:true,activeWrites:0,targets:[...changes.values()],moduleSources:[...changes.values()].filter(row=>row.kind==='module'),resourceTargets:[...changes.values()].filter(row=>row.kind==='resource'),inventory:{assets:result.resourceRows.length-1,resources:result.resourceRows.length},actualInstalled:false};
}

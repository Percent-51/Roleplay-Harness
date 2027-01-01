const root='product/runtime/dsh-tavern/story-assets/';
const fail=target=>Object.assign(new Error('便携包下载尾关闭接头不匹配：'+target),{code:'DSHT_PACK_EXPORT_DISPATCH_SEAM',target});
const seams=[
 ['gal-pack-bootstrap-lifetime.mjs','const exportHttpFailures=new WeakMap(),exportInputFailures=new WeakMap(),exportUnknownKeys=new Set();','const exportHttpFailures=new WeakMap(),exportInputFailures=new WeakMap(),exportUnknownKeys=new Set(),exportDispatchFailures=new WeakMap();'],
 ['gal-pack-bootstrap-lifetime.mjs',"download: (...args) => admit('browser-download-dispatch', args, () => native.download(...args)),","download: (...args) => admit('browser-download-dispatch', args, async () => {try{return await native.download(...args);}catch(error){if(args[0]!==null&&['object','function'].includes(typeof args[0]))exportDispatchFailures.set(args[0],{error});throw error;}}),"],
 ['gal-pack-bootstrap-lifetime.mjs','const exportDiagnostics={classify(','const exportDiagnostics={isDispatchSettled({error,archive}){return exportDispatchFailures.has(archive)&&Object.is(exportDispatchFailures.get(archive).error,error);},classify('],
 ['pack-export-control.mjs',"row.error=error;row.failed=true;row.phase='failed';","row.error=error;row.failed=true;row.failureKind=kind;row.phase='failed';"],
 ['pack-export-control.mjs','await binding.download(archives[index]);row.delivered=index+1;','row.dispatchArchive=archives[index];await binding.download(archives[index]);row.delivered=index+1;'],
 ['pack-export-control.mjs','if(tail?.settle?.({error:record.error,input:record.input})!==true)throw record.error;',"const dispatchSettled=record.failureKind==='download'&&tail?.connected===true&&tail.settled===true&&binding.exportDiagnostics?.isDispatchSettled({error:record.error,archive:record.dispatchArchive})===true;if(!dispatchSettled&&tail?.settle?.({error:record.error,input:record.input})!==true)throw record.error;"],
];
/** Build-only sparse successor. No existing admitted supplier is changed.
 * Settled browser dispatch is not an export/download success or a retry grant. */
export function supplyDispatchClose({currentBodies,currentResources,parse}){
 if(!(currentBodies instanceof Map)||!(currentResources instanceof Map)||typeof parse!=='function')throw new TypeError('Current complete Maps and original parser required');
 const bodies=new Map(currentBodies),resources=new Map(currentResources),targets=new Map();
 const take=target=>{const body=bodies.get(target);if(typeof body!=='string'&&!Buffer.isBuffer(body))throw fail(target);return body.toString();};
 const put=(target,after,kind)=>{const original=targets.get(target)?.before??take(target);targets.set(target,{target,before:original,after,kind});bodies.set(target,after);if(kind==='resource')resources.set(target,Buffer.from(after));};
 for(const[name,from,to]of seams){const target=root+name,body=take(target);if(body.split(to).length===2)continue;if(body.split(from).length!==2)throw fail(target);put(target,body.replace(from,to),'resource');}
 for(const name of ['gal-pack-bootstrap-lifetime.mjs','pack-export-control.mjs'])parse(take(root+name),{ecmaVersion:'latest',sourceType:'module'});
 const buildTarget=root+'BUILD.json',before=take(buildTarget),build=JSON.parse(before);
 for(const name of ['gal-pack-bootstrap-lifetime.mjs','pack-export-control.mjs']){const row=build.assets.find(value=>value.name===name);if(!row)throw fail(root+name);row.bytes=Buffer.byteLength(take(root+name));}
 const after=JSON.stringify(build,null,2);put(buildTarget,after,'resource');
 const fixed='product/packages/runtime-adapters/dsh-tavern/installation/fixed-story-asset-source.mjs',body=take(fixed),ast=parse(body,{ecmaVersion:'latest',sourceType:'module'}),literal=ast.body.flatMap(node=>node.declarations??[]).find(row=>row.id.name==='manifestSource')?.init;
 if(literal?.type!=='Literal'||literal.value!==before)throw fail(fixed);
 put(fixed,body.slice(0,literal.start)+JSON.stringify(after)+body.slice(literal.end),'module');
 const names=new Set(),resourceRows=[];
 for(const row of build.assets){const target=root+row.name,value=resources.get(target),bytes=Buffer.isBuffer(value)?value:typeof value==='string'?Buffer.from(value):null;if(names.has(row.name)||!bytes||bytes.length!==row.bytes)throw fail(target);names.add(row.name);resourceRows.push({target,name:row.name,bytes:bytes.length,source:value});}
 resourceRows.push({target:buildTarget,name:'BUILD.json',bytes:Buffer.byteLength(after),source:resources.get(buildTarget)});
 return{contract:'native-pack-export-dispatch-close@1',candidateOnly:false,sourceFrozen:true,complete:true,targets:[...targets.values()],currentBodies:bodies,currentResources:resources,resourceRows,projectionSeams:seams.map(([name,from,to])=>({target:root+name,from,to})),compileCalls:0,hostStarts:0,modelCalls:0};
}

const fail=(target,seam)=>Object.assign(new Error('便携包服务端原接头不匹配：'+target),{code:'DSHT_PACK_EXPORT_SOURCE_SEAM',target,seam});
const replace=(body,from,to,target)=>{if(body.includes(to))return body;if(body.split(from).length!==2)throw fail(target,from);return body.replace(from,to);};
/** Optional original pack-v2 constructor and owner/plugin projections; all
 * source/lib targets must be supplied by the frozen installation caller. */
export function projectPackExportNative({currentBodies}={}){
 const targets=[],take=target=>{const body=currentBodies.get(target);if(typeof body!=='string'&&!Buffer.isBuffer(body))throw fail(target,'missing');return body.toString();},put=(target,after)=>targets.push({target,before:take(target),after,kind:'module'});
 const packRoot='native/dsh-source/tavern-plugin/packages/dsh-asset-library/';
 for(const directory of ['src','lib']){
  let target=packRoot+directory+'/pack-v2/transport.js',body=take(target);
  body=replace(body,"const consumed = new Set()","const exportRequestOwner=options.exportRequestOwner?.();const exportContext=exportRequestOwner?.assertMethod(request,input.method);\n      const consumed = new Set()",target);
  body=replace(body,'try {\n        if (Object.hasOwn(args,\'bytes\'))',"const execute=async()=>{try {\n        if (Object.hasOwn(args,'bytes'))",target);
  body=replace(body,'} finally { for (const ticket of consumed) drop(uploads,ticket) }','} finally { for (const ticket of consumed) drop(uploads,ticket) }};return execute();',target);
  body=replace(body,'return route.fetch(new Request(request,{signal:AbortSignal.any([request.signal,signal])}))',"const exported=options.exportRequestOwner?.();let context;try{context=exported?.context(request,carrier);}catch(error){return errorResponse(error);}const cloned=new Request(request,{signal:AbortSignal.any([request.signal,signal])});if(context){exported.associate(cloned,context);return exported.observe(context,()=>route.fetch(cloned));}return route.fetch(cloned)",target);put(target,body);
  target=packRoot+directory+'/pack-v2/plugin.js';body=take(target);body=replace(body,'createAssetPackTransport({...config, mediaStore,','createAssetPackTransport({...config, exportRequestOwner:()=>ctx.get(\'nativePackExportRequestOwner\',false), mediaStore,',target);put(target,body);
 }
 let target='product/packages/runtime-adapters/dsh-tavern/native-assets/native-asset-workbench-owner.mjs',body=take(target);
 body=replace(body,'authorizeCard, report = () => {}','authorizeCard, exportTail, report = () => {}',target);
 body=replace(body,"row.state='closing';row.closeAttempt++;row.documentError=null;","row.state='closing';exportTail?.beginRetire(id);row.closeAttempt++;row.documentError=null;",target);
 body=replace(body,'while(row.pending.size) await Promise.allSettled([...row.pending]);','await exportTail?.drain(id);while(row.pending.size) await Promise.allSettled([...row.pending]);',target);put(target,body);
 target='product/packages/runtime-adapters/dsh-tavern/native-assets/native-asset-workbench-plugin.mjs';body=take(target);
 const imported="import {createPackExportServerTail,PACK_EXPORT_CAP_HEADER} from './pack-export-server-tail.mjs';\n";if(!body.includes(imported))body=imported+body;
 body=replace(body,"const owner=createNativeAssetWorkbenchOwner({...config,getAssetLibrary:()=>ctx.get('assetLibrary'),report:error=>ctx.logger?.error?.(error)});","let owner;const exportTail=createPackExportServerTail({...config,descriptor:id=>owner.descriptor(id),report:error=>ctx.logger?.error?.(error)});owner=createNativeAssetWorkbenchOwner({...config,exportTail,getAssetLibrary:()=>ctx.get('assetLibrary'),report:error=>ctx.logger?.error?.(error)});ctx.provide('nativePackExportRequestOwner',exportTail);",target);
 body=replace(body,'value=await dispatchNativeAssetWorkbench(owner,input,{origin:authorityOrigin});',"if(input.action==='attach'&&request.headers[PACK_EXPORT_CAP_HEADER])exportTail.attach({id:input.id,documentId:input.input?.documentId,connection,token:request.headers[PACK_EXPORT_CAP_HEADER]});if(input.action==='poll'&&request.headers[PACK_EXPORT_CAP_HEADER]){exportTail.validateDocument({id:input.id,documentId:input.input?.documentId,connection,token:request.headers[PACK_EXPORT_CAP_HEADER]});if(request.headers['x-rph-pack-export-drain']==='1')await exportTail.drain(input.id);value={...owner.poll(input.id,input.input),exportTail:exportTail.readSettled(input.id,input.input?.documentId)};}else{if(input.action==='prepared'&&!input.input?.error)await exportTail.drain(input.id);value=await dispatchNativeAssetWorkbench(owner,input,{origin:authorityOrigin});}",target);
 body=replace(body,"const links=styles.map(name=>", "const exportPage=exportTail.issuePage({id:descriptor.id,connection:ctx.get('connection')});\n    const links=styles.map(name=>",target);
 body=replace(body,'${links}<main id="work"></main>','${links}<script id="pack-export-cap" type="application/json">${JSON.stringify(exportPage).replace(/</g,\'\\u003c\')}</script><main id="work"></main>',target);
 body=replace(body,'return async()=>{await owner.closeAll();','return async()=>{await owner.closeAll();await exportTail.retire();',target);put(target,body);
 return{targets};
}

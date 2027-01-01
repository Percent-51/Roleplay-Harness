/** Browser receives one explicit native assets capability from the parent.
 * It cannot select a child URL, instance root, service, file or ledger. */
export function createNativeAssetWorkbenchHttpService({endpoint='/api/native-assets',fetchImpl=globalThis.fetch,ownCardAssetsEnabled=false}={}){
 if(endpoint!=='/api/native-assets'||typeof fetchImpl!=='function')throw new TypeError('Invalid native asset workbench capability');
 const call=async(action,input)=>{const response=await fetchImpl(endpoint,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,...(input===undefined?{}:{input})})});const reply=await response.json();if(!response.ok||reply?.ok!==true)throw Object.assign(new Error(reply?.error?.message||'素材工作台动作未完成'),{code:reply?.error?.code||'DSHT_ASSET_REMOTE'});return reply.value;};
 const service={open:input=>call('open',input),close:input=>call('close',input)};
 if(ownCardAssetsEnabled===true)Object.defineProperty(service,'ownCardAssetsEnabled',{value:true,enumerable:true});
 return service;
}
export function createConfiguredNativeAssetWorkbench({boot,fetchImpl}={}){
 if(boot===undefined)return {};
 if(boot?.enabled!==true||boot.endpoint!=='/api/native-assets')throw new TypeError('Invalid native asset workbench boot');
 return {nativeAssetWorkbench:createNativeAssetWorkbenchHttpService({endpoint:boot.endpoint,fetchImpl,ownCardAssetsEnabled:boot.ownCardAssetsEnabled===true})};
}

/** Fixed browser consumer; no fetch override, source projector or hidden UI. */
export function createStNativeEditingClient({fetchImpl=fetch,getHeaders,scope}){
  if(typeof getHeaders!=='function')throw new TypeError('original request headers required');
  const request=async(method,payload)=>{
    const response=await fetchImpl('/api/native-editing/'+method,{method:'POST',headers:{...getHeaders(),'Content-Type':'application/json'},body:JSON.stringify(payload)});
    const result=await response.json();
    if(!response.ok||result.ok!==true)throw Object.assign(new Error(result.error?.message||'原生编辑失败'),{code:result.error?.code,...(result.error?.committed?{committed:true}:{})});
    return result.value;
  };
  return Object.freeze({read:()=>request('read',{scope}),save:({revision,changes})=>request('save',{scope,revision,changes})});
}

/** Call only from an approved same-document original preset consumer. */
export async function applyOriginalStPreset({getPresetManager,apiId,name,saveAndReadBack}){
  if(typeof getPresetManager!=='function'||typeof saveAndReadBack!=='function')throw new TypeError('original preset/save owner required');
  const manager=getPresetManager(apiId),value=manager?.findPreset(name);
  if(!manager||value===undefined||value===null)throw Object.assign(new Error('原预设不存在'),{code:'ST_NATIVE_PRESET_NOT_FOUND'});
  await manager.selectPreset(value);
  return saveAndReadBack();
}

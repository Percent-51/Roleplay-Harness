/** Browser-only additive operation remote. Existing field read/save remote is unchanged. */
const IDs = ['selectPreset','setPresetEnabled','setPresetOrder','setRegexEnabled','setWorldbookEnabled','grantScopedRegex','reloadPreview'];
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const exact = (value, keys) => object(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value,key));
const text = value => typeof value === 'string' && value.length > 0;
const error = (code,message,flags={}) => Object.assign(new Error(message),{code,...flags});
const scopeKeys=['instanceId','runtimeId','kind','workId','sessionId'];
function scopeOf(value,instanceId) {
  if (!exact(value,scopeKeys) || value.instanceId!==instanceId || !['rph','sillytavern'].includes(value.runtimeId)
    || !['card','settings'].includes(value.kind) || (value.kind==='settings' ? value.workId!==null || value.sessionId!==null
      : !text(value.workId) || value.sessionId!==null && !text(value.sessionId))) throw error('NATIVE_OPERATION_SCOPE','操作范围不属于当前实例');
  return Object.fromEntries(scopeKeys.map(key=>[key,value[key]]));
}
const sameScope=(a,b)=>scopeKeys.every(key=>a?.[key]===b[key]);
function operationOf(value) {
  const keys=value?.id==='reloadPreview'?['id']:value?.id==='grantScopedRegex'?['id','enabled']:value?.id==='setPresetOrder'?['id','targetIds']
    :value?.id==='selectPreset'?['id','targetId']:['id','targetId','enabled'];
  if (!IDs.includes(value?.id)||!exact(value,keys)||keys.includes('enabled')&&typeof value.enabled!=='boolean'
    ||keys.includes('targetId')&&!text(value.targetId)||keys.includes('targetIds')&&(!Array.isArray(value.targetIds)
      ||value.targetIds.some(id=>!text(id))||new Set(value.targetIds).size!==value.targetIds.length)) throw error('NATIVE_OPERATION_INPUT','操作须有准确目标与明确值');
  return structuredClone(value);
}
function catalogOf(value,scope) {
  if(!exact(value,['contract','scope','revision','operations','targets'])||value.contract!=='native-operation-catalog@1'
    ||!sameScope(value.scope,scope)||!text(value.revision)||!exact(value.operations,IDs)||Object.values(value.operations).some(flag=>typeof flag!=='boolean')
    ||!Array.isArray(value.targets))throw error('NATIVE_OPERATION_RECEIPT','原操作目录回执无效');
  const ids=new Set();
  for(const row of value.targets){const keys=['targetId','kind','label',...['storedEnabled','effectiveEnabled'].filter(key=>Object.hasOwn(row??{},key))];
    if(!exact(row,keys)||!text(row.targetId)||ids.has(row.targetId)||!text(row.kind)||typeof row.label!=='string'
      ||keys.filter(key=>key.endsWith('Enabled')).some(key=>typeof row[key]!=='boolean'))throw error('NATIVE_OPERATION_RECEIPT','原操作目标回执无效');ids.add(row.targetId);}
  return value;
}
export function createNativeOperationsRemote({endpoint='/api/native-editing',instanceId,editingRemote,fetchImpl=globalThis.fetch}={}) {
  if(endpoint!=='/api/native-editing'||!text(instanceId)||typeof fetchImpl!=='function'||typeof editingRemote?.read!=='function')throw error('NATIVE_OPERATION_CONFIG','需要当前宿主端点、实例与原字段remote');
  async function request(action,input){const writing=action==='operate',scope=writing?input.scope:input;
    const body=JSON.stringify({action,...(writing?input:{scope:input})});
    let response,reply;
    try{response=await fetchImpl(endpoint,{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json'},body});}
    catch{throw error('NATIVE_OPERATION_TRANSPORT',writing?'操作回执未收到，请读取当前实值，不会自动再操作。':'原操作目录未能读取。',writing?{unknown:true}:{});}
    try{reply=await response.json();}catch{throw error('NATIVE_OPERATION_REPLY','操作回执无法读取。',writing?{unknown:true}:{});}
    if(reply?.ok===false&&object(reply.error)&&text(reply.error.code)&&text(reply.error.message)){
      const flags={};for(const key of ['committed','applied','unknown'])if(reply.error[key]===true)flags[key]=true;
      if(text(reply.error.operationId))flags.operationId=reply.error.operationId;
      throw error(reply.error.code,reply.error.message,flags);
    }
    if(response.ok!==true||!exact(reply,['ok','value'])||reply.ok!==true)throw error('NATIVE_OPERATION_REPLY','操作没有有效宿主回执。',writing?{unknown:true}:{});
    if(!writing)return catalogOf(reply.value,scope);
    const value=reply.value;
    if(!exact(value,['contract','scope','operationId','operation','committed','applied','requiresReopen','current'])
      ||value.contract!=='native-operation@1'||!sameScope(value.scope,scope)||value.operation!==input.operation.id||!text(value.operationId)
      ||['committed','applied','requiresReopen'].some(key=>typeof value[key]!=='boolean')||value.current?.contract!=='native-editing@1'
      ||!sameScope(value.current.scope,scope)||!text(value.current.revision)||!Array.isArray(value.current.fields))throw error('NATIVE_OPERATION_REPLY','操作回执身份或结果无效。',{unknown:true});
    return value;
  }
  return Object.freeze({contract:'native-operations-remote@1',
    readOperations:input=>request('readOperations',scopeOf(input,instanceId)),
    operate(input){if(!exact(input,['scope','revision','operation'])||!text(input.revision))throw error('NATIVE_OPERATION_INPUT','需要原操作目录revision');
      return request('operate',{scope:scopeOf(input.scope,instanceId),revision:input.revision,operation:operationOf(input.operation)});},
    read:scope=>editingRemote.read(scope),save:input=>editingRemote.save(input),
  });
}

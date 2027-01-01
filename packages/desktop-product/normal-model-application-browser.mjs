import { MODEL_DEFAULT_ENDPOINT, MODEL_DEFAULT_BOOTSTRAP, validateModelDefaultRequest, projectModelDefaultState } from './normal-model-application-wire.mjs';
const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const valid=value=>object(value)&&Object.keys(value).length===2&&value.endpoint===MODEL_DEFAULT_ENDPOINT&&typeof value.instanceId==='string'&&value.instanceId.length>0;
export function readNormalModelApplicationBootstrap(scope=globalThis){const value=scope?.[MODEL_DEFAULT_BOOTSTRAP];return valid(value)?{endpoint:value.endpoint,instanceId:value.instanceId}:null;}
/** Browser-only adapter, no automatic read/save/apply/retry or provider lookup. */
export function createNormalModelApplicationBrowser(config,{fetch:fetchImpl=globalThis.fetch}={}){
  if(config==null)return null;if(!valid(config)||typeof fetchImpl!=='function')throw new TypeError('MODEL_DEFAULT_BOOTSTRAP_REQUIRED');
  const {endpoint,instanceId}=config;
  const unknown=action=>({ok:false,error:{code:'MODEL_DEFAULT_NO_RECEIPT',message:'未收到模型默认操作的完整回执，请重读实际状态，勿重复提交。'},unknown:action!=='readDefault'});
  async function invoke(action,request={},controls={}){
    const keys=action==='readDefault'?[]:action==='saveDefault'?['selection','expectedRevision']:['expectedRevision'];
    if(!object(request)||Object.keys(request).length!==keys.length||keys.some(key=>!Object.hasOwn(request,key)))return{ok:false,error:{code:'MODEL_DEFAULT_INPUT',message:'模型默认请求格式无效。'}};
    const envelope={action,instanceId,...request};
    try{validateModelDefaultRequest(envelope,instanceId);}catch{return{ok:false,error:{code:'MODEL_DEFAULT_INPUT',message:'模型默认请求格式无效。'}};}
    let response,body;
    try{response=await fetchImpl(endpoint,{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify(envelope),
      ...(controls.signal===undefined?{}:{signal:controls.signal})});body=await response.json();}catch{return unknown(action);}
    try{
      if(body?.ok===true&&response.ok===true&&Object.keys(body).length===2)return{ok:true,value:projectModelDefaultState(body.value)};
      if(body?.ok===false&&object(body.error)&&typeof body.error.code==='string'&&/^[A-Z][A-Z0-9_]{0,63}$/.test(body.error.code)&&typeof body.error.message==='string'){
        return{ok:false,error:{code:body.error.code,message:body.error.message},...(body.state===undefined?{}:{state:projectModelDefaultState(body.state)})};
      }
    }catch{}
    return unknown(action);
  }
  return Object.freeze({readDefault:controls=>invoke('readDefault',{},controls),saveDefault:(request,controls)=>invoke('saveDefault',request,controls),
    applyDefault:(request,controls)=>invoke('applyDefault',request,controls)});
}

import { isDeepStrictEqual } from 'node:util';
import { validateEditingScope,editingError } from '../fields.mjs';
import { createNativeEditingFailureOutcome } from '../failure-outcome.mjs';

/** Host-only adapter to the configured same-child DTO endpoint, not a second CAS owner. */
export function createStNativeEditingProvider({api,instanceId,assertAuthorized}) {
  if(typeof api?.init!=='function'||typeof api?.fetch!=='function'||typeof api.baseUrl!=='string'
    ||typeof instanceId!=='string'||!instanceId.trim()||typeof assertAuthorized!=='function')throw new TypeError('current NativeApi and explicit native authorization required');
  const outcomes=createNativeEditingFailureOutcome();
  const nativeFailures=new WeakSet();
  const current=(scope,action)=>{
    if(scope.instanceId!==instanceId||scope.runtimeId!=='sillytavern')throw editingError('NATIVE_EDIT_SCOPE','不属于当前ST原生实例');
    if(assertAuthorized(scope,action)!==true)throw editingError('NATIVE_EDIT_PERMISSION','原编辑权限未批准');
  };
  const invoke=async(action,input)=>{
    const scope=validateEditingScope(action==='read'?input:input.scope);current(scope,action);
    let body,serializationFailed=false,serializationError;
    try { body=JSON.stringify(action==='read'?{scope}:{...input,scope}); }
    catch(error){serializationFailed=true;serializationError=error;}
    if(!api.token)await api.init();current(scope,action);
    let submitted=false,received=false,verifiedSuccess=false,confirmedCommit=false;
    try{
      if(serializationFailed)throw serializationError;
      const expectedRevision=action==='save'?JSON.parse(body).revision:undefined;
      submitted=true;
      const response=await api.fetch(`${api.baseUrl}/api/native-editing/${action}`,{
        method:'POST',headers:{Cookie:api.cookie,'X-CSRF-Token':api.token,'Content-Type':'application/json'},
        body,signal:AbortSignal.timeout(30000),
      });
      const receipt=await response.json();
      received=true;
      if(!response.ok||receipt?.ok!==true){
        const error=editingError(typeof receipt?.error?.code==='string'?receipt.error.code:'ST_NATIVE_EDIT_RESPONSE',
          typeof receipt?.error?.message==='string'?receipt.error.message:'原ST编辑请求失败');
        if(receipt?.error?.committed===true)outcomes.markCommitted(error);
        if(receipt?.error?.unknown===true)outcomes.markUnknown(error);
        nativeFailures.add(error);error.nativeReceipt=true;throw error;
      }
      const value=receipt.value;
      if(value?.contract!=='native-editing@1'||!isDeepStrictEqual(value.scope,scope)||typeof value.revision!=='string'
        ||!Array.isArray(value.fields)||!value.capabilities||typeof value.capabilities!=='object'
        ||Object.keys(value).some(key=>!['contract','scope','revision','fields','capabilities'].includes(key))) {
        throw editingError('ST_NATIVE_EDIT_RECEIPT','原ST编辑读回身份或公开格式不一致');
      }
      verifiedSuccess=true;
      confirmedCommit=action==='save'&&value.revision!==expectedRevision;
      current(scope,action);
      return value;
    }catch(error){
      if(confirmedCommit)outcomes.markCommitted(error);
      else if(action==='save'&&submitted&&!verifiedSuccess&&(!received||!nativeFailures.has(error)))outcomes.markUnknown(error);
      throw error;
    }
  };
  return Object.freeze({contract:'st-native-editing-provider@1',instanceId,
    read:scope=>invoke('read',scope),save:input=>invoke('save',input),
    isCommittedFailure:outcomes.isCommittedFailure,isUnknownFailure:outcomes.isUnknownFailure});
}

/** Stable Node accessor to the current private API; failure metadata survives service restart. */
export function createStNativeEditingAccessor({getApi,instanceId,assertAuthorized}) {
  if(typeof getApi!=='function')throw new TypeError('current private NativeApi getter required');
  const outcomes=createNativeEditingFailureOutcome();
  const invoke=(action,input)=>{
    const provider=createStNativeEditingProvider({api:getApi(),instanceId,assertAuthorized});
    return provider[action](input).catch(error=>{
      if(provider.isCommittedFailure(error))outcomes.markCommitted(error);
      if(provider.isUnknownFailure(error))outcomes.markUnknown(error);
      throw error;
    });
  };
  return Object.freeze({contract:'st-native-editing-provider@1',instanceId,read:scope=>invoke('read',scope),save:input=>invoke('save',input),
    isCommittedFailure:outcomes.isCommittedFailure,isUnknownFailure:outcomes.isUnknownFailure});
}

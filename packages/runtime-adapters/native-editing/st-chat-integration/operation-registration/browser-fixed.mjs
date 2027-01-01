import {createStBrowserOperationOwner} from './commit-owner.mjs';
import {initializeStOriginalOperationBrowser} from './original-consumer.mjs';
const fail=(code,message)=>Object.assign(new Error(message),{code});
const same=(a,b)=>['instanceId','generation','documentId','branchId'].every(key=>a?.[key]===b?.[key])&&['instanceId','runtimeId','kind','workId','sessionId'].every(key=>a?.scope?.[key]===b?.scope?.[key]);
const readMethods=['readScopedActionState','readRegexContext','readWorldbookBindingState'];
const operations=['executePreset','grantScopedRegex','setWorldbookEnabled','reloadPreview','setRegexEnabled'];
const keyable=value=>value!==null&&['object','function'].includes(typeof value);
const terminalContract='st-original-operation-terminal@1';
/** Fixed source literal entry. Capability is provided by real guest preload, not JSON. */
export function createStFixedAuthenticatedDocument({binding,capability,initialize=initializeStOriginalOperationBrowser,createOwner=createStBrowserOperationOwner}={}){
 if(!binding||['assertCurrent','assertExclusive','assertAuthorized','commit'].some(key=>typeof capability?.[key]!=='function'))throw new TypeError('真实原frame preload函数能力必需');
 let state='open';const pending=new Set(),committed=new WeakSet(),applied=new WeakSet(),unknown=new WeakSet();const identity=structuredClone(binding);
 const check=value=>{if(!same(value,identity))throw fail('ST_OPERATION_FIXED_IDENTITY','固定原执行文档不同');};
 const track=value=>{pending.add(value);value.then(()=>pending.delete(value),()=>pending.delete(value));return value;};
 const owner=createOwner({initialize,trusted:{assertCurrent:scope=>capability.assertCurrent(identity,scope),assertExclusive:scope=>capability.assertExclusive(identity,scope),assertAuthorized:(scope,operation)=>capability.assertAuthorized(identity,scope,operation),
  isCommittedFailure:error=>capability.isCommittedFailure?.(error)===true,isUnknownFailure:error=>capability.isUnknownFailure?.(error)===true}});
 return Object.freeze({
  read(input){if(state!=='open')throw fail('ST_OPERATION_FIXED_RETIRED','固定原文档已关新');check(input.binding);if(!readMethods.includes(input.method))throw fail('ST_OPERATION_FIXED_METHOD','未知固定读取');return track(Promise.resolve().then(()=>owner[input.method](input.input.scope)));},
  runTransaction(input){if(state!=='open')throw fail('ST_OPERATION_FIXED_RETIRED','固定原文档已关新');check(input.binding);if(!operations.includes(input.method)||typeof input.operationId!=='string')throw fail('ST_OPERATION_FIXED_METHOD','未知固定事务');
   const context={scope:input.input.scope,operationId:input.operationId};
   for(const method of ['saveAndReadBack','commitWorldbookAndReadBack','commitCardAndReadBack','commitPresetAndReadBack'])context[method]=value=>capability.commit({binding:identity,operationId:input.operationId,phase:'commit',method,input:value});
   const envelope={contract:terminalContract,binding:identity,operationId:input.operationId,phase:'terminal'};
   return track(Promise.resolve().then(()=>{
    const expected=input.input.expectedWitness;
    if(expected){
     if(expected.scoped)owner.assertScopedActionCurrent({scope:input.input.scope,descriptor:expected.scoped});
     if(expected.regex)owner.assertRegexCurrent({scope:input.input.scope,descriptor:expected.regex});
     if(expected.worldbook)owner.assertWorldbookBindingCurrent({scope:input.input.scope,descriptor:expected.worldbook});
    }
    if(input.method==='setRegexEnabled'&&input.input.target?.type===0){
     const current=owner.readRegexContext(input.input.scope);
     if(current?.character?.group===true||expected?.regex&&current.pluginEnabled!==expected.regex.pluginEnabled)throw fail('ST_OPERATION_FIXED_WITNESS','原GLOBAL执行资格已变化');
    }
    return owner.withCommitOwner(context,runtime=>runtime[input.method](input.input));
   }).then(value=>({...envelope,ok:true,value}),error=>{
    const outcome={committed:owner.isCommittedFailure(error)===true,applied:owner.isAppliedFailure(error)===true,unknown:owner.isUnknownFailure(error)===true};
    if(keyable(error)){if(outcome.committed)committed.add(error);if(outcome.applied)applied.add(error);if(outcome.unknown)unknown.add(error);}
    // Only public outcome/code/message cross the source transport. Keep the
    // original local Error untouched, including frozen objects and causes.
    const code=keyable(error)?Object.getOwnPropertyDescriptor(error,'code')?.value:undefined;
    const message=keyable(error)?Object.getOwnPropertyDescriptor(error,'message')?.value:undefined;
    return {...envelope,ok:false,error:{code:typeof code==='string'?code:'ST_ORIGINAL_OPERATION_FAILED',message:typeof message==='string'?message:'原ST操作失败',...outcome}};
   }));
  },
  beginRetire(){state='retiring';},async flush(){const results=await Promise.allSettled([...pending]);const failure=results.find(item=>item.status==='rejected');if(failure)throw failure.reason;},
  async dispose(){this.beginRetire();await this.flush();owner.beginRetire();state='closed';},inspect:()=>({state,pending:pending.size}),
  isCommittedFailure:error=>keyable(error)&&committed.has(error),isAppliedFailure:error=>keyable(error)&&applied.has(error),isUnknownFailure:error=>keyable(error)&&unknown.has(error),
 });
}
let fixed=null;
export function initialize(binding){if(fixed)throw fail('ST_OPERATION_FIXED_CONFIGURED','原固定文档已初始化');fixed=createStFixedAuthenticatedDocument({binding,capability:globalThis.roleplayStOriginalOperations});return {initialized:true};}
export const read=input=>{if(!fixed)throw fail('ST_OPERATION_FIXED_UNREGISTERED','原文档尚未可信注册');return fixed.read(input);};
export const runTransaction=input=>{if(!fixed)throw fail('ST_OPERATION_FIXED_UNREGISTERED','原文档尚未可信注册');return fixed.runTransaction(input);};
export const beginRetire=()=>fixed?.beginRetire();
export const flush=()=>fixed?.flush();
export const dispose=()=>fixed?.dispose();

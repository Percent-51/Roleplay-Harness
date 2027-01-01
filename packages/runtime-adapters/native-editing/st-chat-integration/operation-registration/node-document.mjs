const fail=(code,message)=>Object.assign(new Error(message),{code});
const fields=['instanceId','generation','documentId','branchId'];
const scopes=['instanceId','runtimeId','kind','workId','sessionId'];
const equal=(a,b)=>scopes.every(key=>a?.[key]===b?.[key]);
const synchronous=(fn,...args)=>{const value=fn(...args);if(value?.then){void Promise.resolve(value).catch(()=>{});throw fail('ST_OPERATION_SYNCHRONOUS_OWNER','真实原文档末门须同步');}if(value!==true)throw fail('ST_OPERATION_DOCUMENT_REVOKED','原文档/权限已撤');return true;};
const commits=['saveAndReadBack','commitWorldbookAndReadBack','commitCardAndReadBack','commitPresetAndReadBack'];
const methods=['executePreset','grantScopedRegex','setWorldbookEnabled','reloadPreview','setRegexEnabled'];
const keyable=value=>value!==null&&['object','function'].includes(typeof value);
const terminalContract='st-original-operation-terminal@1';

/** One existing authenticated document facade. No registration/HTTP/URL grant. */
export function createStAuthenticatedOperationDocument({binding,source,channel,remoteOperationTransactions=false}={}){
 if(!binding||fields.some(key=>typeof binding[key]!=='string'||!binding[key])||binding.scope?.runtimeId!=='sillytavern'||binding.scope.kind!=='card'||scopes.some(key=>typeof binding.scope[key]!=='string'||!binding.scope[key])
  ||['assertCurrent','assertExclusive','assertAuthorized'].some(key=>typeof source?.[key]!=='function')
  ||['readFixed','runFixedTransaction','beginRetireFixed','flushFixed','disposeFixed'].some(key=>typeof channel?.[key]!=='function'))throw new TypeError('真实同文档同步owner与固定双向事务通道必需');
 const identity=Object.freeze({...Object.fromEntries(fields.map(key=>[key,binding[key]])),scope:Object.freeze({...binding.scope})});
 let state='open',active=null;const pending=new Set(),committedFailures=new WeakSet(),appliedFailures=new WeakSet(),unknownFailures=new WeakSet();
 const outcome=(error,value)=>{if(!keyable(error))return;if(value.committed===true)committedFailures.add(error);if(value.applied===true)appliedFailures.add(error);if(value.unknown===true)unknownFailures.add(error);};
 const scopeMatches=scope=>equal(scope,identity.scope)||remoteOperationTransactions===true&&scope?.instanceId===identity.instanceId&&scope.runtimeId==='sillytavern'&&scope.kind==='settings'&&scope.workId===null&&scope.sessionId===null;
 const check=(scope,request,operation)=>{if(!scopeMatches(scope))throw fail('ST_OPERATION_DOCUMENT_SCOPE','原文档work/session/分支不匹配');synchronous(source.assertCurrent,identity,request);synchronous(source.assertExclusive,identity);if(request)synchronous(source.assertAuthorized,{binding:identity,request,scope,operation});return true;};
 const track=operation=>{pending.add(operation);operation.then(()=>pending.delete(operation),()=>pending.delete(operation));return operation;};
 const read=(method,scope,request)=>{if(state!=='open')throw fail('ST_OPERATION_DOCUMENT_RETIRED','原操作文档已关新');check(scope,request,'readOperations');return track(Promise.resolve().then(()=>channel.readFixed({binding:identity,method,input:{scope}})).then(value=>{check(scope,request,'readOperations');return value;}));};
 const available=remoteOperationTransactions===true&&channel.contract==='st-original-operations-source-request@1'&&channel.initialized===true;
 const supported=available?channel.capabilities??{}:{};
 const facade=request=>Object.freeze({
  contract:available?'st-remote-operation-document@1':'st-authenticated-operation-document-candidate@1',remoteOperationTransactions:available,
  capabilities:Object.freeze(Object.fromEntries(['grantScopedRegex','reloadPreview','setRegexEnabled','worldbookGlobalBinding','setWorldbookEnabled','selectPreset'].map(key=>[key,supported[key]===true]))),
  assertCurrent:scope=>check(scope,request,'readOperations'),
  readScopedActionState:scope=>read('readScopedActionState',scope,request),readRegexContext:scope=>read('readRegexContext',scope,request),readWorldbookBindingState:scope=>read('readWorldbookBindingState',scope,request),
  isCommittedFailure:error=>keyable(error)&&committedFailures.has(error),isAppliedFailure:error=>keyable(error)&&appliedFailures.has(error),isUnknownFailure:error=>keyable(error)&&unknownFailures.has(error),
  withCommitOwner(context,callback){
   if(state!=='open')throw fail('ST_OPERATION_DOCUMENT_RETIRED','原操作文档已关新');if(active)throw fail('ST_OPERATION_DOCUMENT_BUSY','原文档当笔事务尚未完成');
   if(!context?.operationId||typeof callback!=='function')throw new TypeError('原事务identity/callback必需');check(context.scope,request,'operate');
   const marker={context,commitAttempted:false,committed:false,commitFailed:false,commitError:undefined,runtimeAttempted:false,commits:[],runtimes:[]};active=marker;
   const commit=({binding:received,operationId,phase,method,input})=>{
    if(active!==marker||fields.some(key=>received?.[key]!==identity[key])||!equal(received?.scope,identity.scope)||operationId!==context.operationId||phase!=='commit'||!commits.includes(method)||typeof context[method]!=='function'||!equal(input?.scope,context.scope))throw fail('ST_OPERATION_COMMIT_ASSOCIATION','原同笔提交关联无效');
    if(marker.commitAttempted)throw fail('ST_OPERATION_COMMIT_REUSE','原提交不可重复');check(context.scope,request,method);marker.commitAttempted=true;
    const operation=Promise.resolve().then(()=>{check(context.scope,request,method);return context[method](input);}).then(value=>{if(value?.committed===true)marker.committed=true;return value;},error=>{
     marker.commitFailed=true;marker.commitError=error;
     const committed=context.isCommittedFailure?.(error)===true;if(committed)marker.committed=true;
     outcome(error,{committed,applied:context.isAppliedFailure?.(error)===true,unknown:context.isUnknownFailure?.(error)===true});throw error;
    });marker.commits.push(operation);return track(operation);
   };
   const runtime=Object.freeze(Object.fromEntries(methods.map(method=>[method,input=>{
    if(marker.runtimeAttempted)throw fail('ST_OPERATION_RUNTIME_REUSE','原事务只执行一笔动作');check(context.scope,request,method);marker.runtimeAttempted=true;
    // Own the entire runtime before invoking the transport: a callback may
    // deliberately not await it, and a late commit still belongs to this marker.
    let resolve,reject;const response=new Promise((yes,no)=>{resolve=yes;reject=no;});
    const operation=response.then(value=>{
     if(value?.contract!==terminalContract){
      if(remoteOperationTransactions===true)throw fail('ST_OPERATION_TERMINAL_IDENTITY','原固定terminal关联缺失');
      return value; // Omitted usage retains the old local candidate contract.
     }
     if(fields.some(key=>value.binding?.[key]!==identity[key])||!equal(value.binding?.scope,identity.scope)||value.operationId!==context.operationId||value.phase!=='terminal'||typeof value.ok!=='boolean')throw fail('ST_OPERATION_TERMINAL_IDENTITY','原固定terminal关联无效');
     if(value.ok)return value.value;
     if(typeof value.error?.code!=='string'||typeof value.error?.message!=='string')throw fail('ST_OPERATION_TERMINAL_ERROR','原固定terminal错误缺失');
     // The terminal may reflect this exact private commit's rejection. Keep
     // its original Node object/cause; never associate by message or code.
     const error=marker.commitFailed?marker.commitError:Object.assign(new Error(value.error.message),{code:value.error.code});outcome(error,value.error);throw error;
    },error=>{outcome(error,{committed:marker.committed,applied:channel.isAppliedFailure?.(error)===true,unknown:channel.isUnknownFailure?.(error)===true});throw error;});
    marker.runtimes.push(operation);track(operation);
    try{resolve(channel.runFixedTransaction({binding:identity,operationId:context.operationId,method,input},{commit}));}
    catch(error){reject(error);throw error;}
    return operation;
   }])));
   return track((async()=>{let result,original,callbackFailed=false;try{result=await Promise.resolve().then(()=>callback(runtime));}catch(error){callbackFailed=true;original=error;}
    const runtimes=await Promise.allSettled(marker.runtimes);
    const settled=await Promise.allSettled(marker.commits);if(active===marker)active=null;
    if(callbackFailed){outcome(original,{committed:marker.committed});throw original;}const failed=[...runtimes,...settled].find(item=>item.status==='rejected');if(failed){outcome(failed.reason,{committed:marker.committed});throw failed.reason;}return result;
   })());
  },
 });
 return Object.freeze({contract:'st-authenticated-operation-source@1',binding:identity,
  // Current synchronous controller witnesses cannot be replaced by remote
  // observations. Never advertise this candidate as its browser owner.
  getBrowserOwner({scope,request}={}){if(!available||state!=='open')return null;check(scope,request,'readOperations');return facade(request);},
  createCandidateBrowserFacade({scope,request}){if(state!=='open')throw fail('ST_OPERATION_DOCUMENT_RETIRED','原操作文档已关新');check(scope,request,'readOperations');return facade(request);},
  beginRetire(){if(state==='open')state='retiring';},
  async flush(){const all=await Promise.allSettled([...pending]);if(state!=='open')while(pending.size)all.push(...await Promise.allSettled([...pending]));const failed=all.find(item=>item.status==='rejected');if(failed)throw failed.reason;},
  async retire(){this.beginRetire();await this.flush();await channel.beginRetireFixed({binding:identity});await channel.flushFixed({binding:identity});await channel.disposeFixed({binding:identity});state='closed';},inspect:()=>Object.freeze({state,pending:pending.size,active:!!active}),
  actualBrowserConnected:false,userCapabilityGranted:false,
  isCommittedFailure:error=>keyable(error)&&committedFailures.has(error),isAppliedFailure:error=>keyable(error)&&appliedFailures.has(error),isUnknownFailure:error=>keyable(error)&&unknownFailures.has(error),
 });
}

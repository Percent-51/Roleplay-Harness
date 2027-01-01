import {isDeepStrictEqual as same} from 'node:util';
import {editingError} from '../../fields.mjs';
import {createNativeOperationOutcome} from '../../operations/outcome.mjs';
import {NATIVE_OPERATION_IDS} from '../../operations/service.mjs';
const fail=message=>editingError('ST_REMOTE_OPERATION_CAPTURE',message);
const settingsScope=scope=>({...scope,kind:'settings',workId:null,sessionId:null});
const permittedList=value=>value===undefined||Array.isArray(value)&&value.every(item=>typeof item==='string');
const selection=native=>native?.world_info_settings?.world_info?.globalSelect;
const scripts=native=>native?.extension_settings?.regex??[];
/** New explicit remote mode. Existing sameproc controllers remain unchanged. */
export function createStRemoteNativeOperationOwner({account,editor,readApprovedResources,getBrowserOwner,assertAuthorized}={}){
 if(typeof account?.captureResource!=='function'||typeof account?.commitResource!=='function'||typeof assertAuthorized!=='function'||typeof readApprovedResources!=='function')throw new TypeError('原account/权限/批准资源必需');
 const outcomes=createNativeOperationOutcome(),editorFor=context=>typeof editor==='function'?editor(context.request):editor;
 const current=(scope,context,operation,resource)=>{if(!context?.request||assertAuthorized({request:context.request,scope,operation,resource,phase:'remote-native-current'})!==true)throw editingError('NATIVE_OPERATION_PERMISSION','原ST当笔权限未批准');context.assertAuthorized?.('remote-native-current');return true;};
 return Object.freeze({contract:'st-remote-operation-owner@1',
  async captureOperations(scope,context){
   current(scope,context,'readOperations');const savedScope=settingsScope(scope),settings=await account.captureResource(context.request,{scope:savedScope,resource:{kind:'settings'}});
   const approved=await readApprovedResources(context.request,scope);if(!Array.isArray(approved))throw fail('原批准资源必须完整数组');
   const resources=[];for(const resource of approved)resources.push({resource,capture:await account.captureResource(context.request,{scope:savedScope,resource})});
   const browser=await getBrowserOwner?.({scope,request:context.request});const operations=Object.fromEntries(NATIVE_OPERATION_IDS.map(id=>[id,false])),targets=[];
   const captures=[{scope:savedScope,capture:settings},...resources.map(row=>({scope:savedScope,capture:row.capture}))];let scoped=null,regex=null,worldbook=null,preview=null;
   if(browser?.remoteOperationTransactions===true){
    browser.assertCurrent(scope);
    if(scope.kind==='card'&&browser.capabilities.grantScopedRegex===true&&account.supportsResource('card')&&['grantScopedRegex','settings','card'].every(operation=>assertAuthorized({request:context.request,scope,operation,phase:'remote-catalog'})===true)){
     const card=await account.captureResource(context.request,{scope,resource:{kind:'card',workId:scope.workId}});captures.push({scope,capture:card});scoped=await browser.readScopedActionState(scope);
     const allowed=settings.native?.extension_settings?.character_allowed_regex;
     if(!permittedList(allowed)||scoped?.avatar!==scope.workId||scoped.sessionId!==scope.sessionId||scoped.group!==false||scoped.allowed!==(allowed?.includes(scope.workId)===true)||!same(scoped.allowlist,allowed))throw fail('原scoped完整状态与保存源不同');
     operations.grantScopedRegex=true;
    }
    operations.reloadPreview=scope.kind==='card'&&browser.capabilities.reloadPreview===true;
    if(operations.reloadPreview&&!scoped){preview=await browser.readScopedActionState(scope);if(preview.avatar!==scope.workId||preview.sessionId!==scope.sessionId||preview.group!==false)throw fail('原preview文档身份不同');}
    if(scope.kind==='settings'&&browser.capabilities.setRegexEnabled===true){
     regex=await browser.readRegexContext(scope);if(typeof regex?.pluginEnabled!=='boolean'||!Array.isArray(scripts(settings.native))||!same(regex.scripts?.[0],scripts(settings.native)))throw fail('原GLOBAL regex完整源不同');
     for(const[index,script]of scripts(settings.native).entries())targets.push({kind:'st-regex-global',label:script.scriptName??`Regex #${index+1}`,storedEnabled:!script.disabled,effectiveEnabled:regex.pluginEnabled&&!script.disabled,key:{globalRegex:true,index,scriptId:script.id}});
     operations.setRegexEnabled=targets.length>0;
    }
    if(scope.kind==='settings'&&browser.capabilities.worldbookGlobalBinding===true&&assertAuthorized({request:context.request,scope,operation:'setWorldbookEnabled',resource:{kind:'worldbook-global-binding'},phase:'remote-catalog'})===true){
     worldbook=await browser.readWorldbookBindingState(scope);const stored=selection(settings.native);
     if(Array.isArray(stored)){if(stored.some(value=>typeof value!=='string')||new Set(stored).size!==stored.length||worldbook.pending!==false||!same(worldbook.selected,stored)||!same(worldbook.persisted,stored)||!Array.isArray(worldbook.names)||worldbook.names.some(value=>typeof value!=='string'))throw fail('原全局worldbook绑定与完整保存源不同');
      for(const row of resources.filter(row=>row.resource.kind==='worldbook'&&worldbook.names.includes(row.resource.name)))targets.push({kind:'worldbook-global-binding',label:row.resource.name,storedEnabled:stored.includes(row.resource.name),effectiveEnabled:stored.includes(row.resource.name),key:{worldbookBinding:true,name:row.resource.name}});
      operations.setWorldbookEnabled=targets.some(target=>target.key.worldbookBinding);
     }else worldbook=null;
    }
   }
   const witness={assertCurrent(next=context){current(scope,next,'readOperations');if(context.principal!==undefined&&context.principal!==next.principal)throw editingError('NATIVE_OPERATION_PERMISSION','原主体已变化');for(const row of captures)account.assertResourceCurrent(next.request,row);browser?.assertCurrent(scope);return true;}};
   witness.assertCurrent();return{witness,operations,targets,context:{settings,savedScope,captures,browser,scoped,regex,worldbook,preview}};
  },
  async operate({scope,operationId,operation,targets,capture,assertCurrent},context){
   current(scope,context,operation.id);assertCurrent();const c=capture.context,browser=c.browser;if(browser?.remoteOperationTransactions!==true)throw editingError('NATIVE_OPERATION_UNAVAILABLE','原remote文档未接');
   const expectedWitness=operation.id==='grantScopedRegex'?{scoped:c.scoped}:operation.id==='reloadPreview'?{scoped:c.scoped??c.preview}:operation.id==='setRegexEnabled'?{regex:c.regex}:{worldbook:c.worldbook};
   let method,input,slot,next,committed=false;
   if(operation.id==='reloadPreview'){method='reloadPreview';input={scope,expectedWitness};}
   else if(operation.id==='grantScopedRegex'){
    method='grantScopedRegex';const before=c.settings.native?.extension_settings?.character_allowed_regex,was=before?.includes(scope.workId)===true;
    if(was===operation.enabled)return{committed:false,applied:false,requiresReopen:false,current:await editorFor(context).read(scope)};
    next=operation.enabled?[...(before??[]),scope.workId]:before.filter(value=>value!==scope.workId);slot='scoped';input={scope,enabled:operation.enabled,expectedWitness};
   }else if(operation.id==='setRegexEnabled'&&targets.length===1&&targets[0].key.globalRegex){
    const key=targets[0].key,original=scripts(c.settings.native);next=structuredClone(original);if(!next[key.index]||(key.scriptId!==undefined&&next[key.index].id!==key.scriptId))throw fail('GLOBAL准确index/id不同');
    if(!next[key.index].disabled===operation.enabled)return{committed:false,applied:false,requiresReopen:false,current:await editorFor(context).read(scope)};
    next[key.index].disabled=!operation.enabled;slot='globalRegex';method='setRegexEnabled';input={scope,enabled:operation.enabled,expectedWitness,target:{type:0,index:key.index,...(key.scriptId?{scriptId:key.scriptId}:{}),expectedScripts:structuredClone(original)}};
   }else if(operation.id==='setWorldbookEnabled'&&targets.length===1&&targets[0].key.worldbookBinding){
    const name=targets[0].key.name,before=selection(c.settings.native);next=operation.enabled?before.includes(name)?before:[...before,name]:before.filter(value=>value!==name);
    if(same(before,next))return{committed:false,applied:false,requiresReopen:false,current:await editorFor(context).read(scope)};
    slot='worldbook';method='setWorldbookEnabled';input={scope,enabled:operation.enabled,expectedWitness,target:{kind:'worldbook-global-binding',name,expectedSelection:structuredClone(before)}};
   }else throw editingError('NATIVE_OPERATION_UNAVAILABLE','原remote目标尚未支持');
   const verify=()=>{current(scope,context,operation.id,slot==='worldbook'?{kind:'worldbook-global-binding'}:undefined);if(slot==='scoped'){current(scope,context,'settings');current(scope,context,'card');}for(const row of c.captures)account.assertResourceCurrent(context.request,row);browser.assertCurrent(scope);return true;};
   const saveAndReadBack=async payload=>{
    const supplied=slot==='scoped'?payload.native?.extension_settings?.character_allowed_regex:slot==='globalRegex'?scripts(payload.native):selection(payload.native);
    if(!same(supplied,next))throw fail('原browser提交不是本次准确槽位差额');verify();const native=structuredClone(c.settings.native);
    if(slot==='worldbook')native.world_info_settings.world_info.globalSelect=structuredClone(next);else{native.extension_settings??={};native.extension_settings[slot==='scoped'?'character_allowed_regex':'regex']=structuredClone(next);}
    try{const receipt=await account.commitResource(context.request,{scope:c.savedScope,capture:c.settings,native,assertBeforeWrite:verify});committed=receipt.committed===true;if(!committed)throw fail('原writer没有真实commit回执');return{committed,current:await editorFor(context).read(scope)};}
    catch(error){outcomes.inherit(error,account);if(committed)outcomes.markCommitted(error);throw error;}
   };
   try{const result=await browser.withCommitOwner({scope,operationId,saveAndReadBack,commitWorldbookAndReadBack(){throw editingError('NATIVE_OPERATION_TARGET','本事务不可写worldbook文件');},isCommittedFailure:error=>outcomes.isCommittedFailure(error)||account.isCommittedFailure(error),isAppliedFailure:outcomes.isAppliedFailure,isUnknownFailure:outcomes.isUnknownFailure},runtime=>runtime[method](input));
    return{committed:result?.committed===true,applied:result?.applied===true,requiresReopen:result?.requiresReopen===true,current:result?.current??await editorFor(context).read(scope)};
   }catch(error){outcomes.inherit(error,browser);outcomes.inherit(error,account);if(committed)outcomes.markCommitted(error);throw error;}
  },isCommittedFailure:outcomes.isCommittedFailure,isAppliedFailure:outcomes.isAppliedFailure,isUnknownFailure:outcomes.isUnknownFailure,
 });
}

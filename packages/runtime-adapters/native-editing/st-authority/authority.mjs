import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import path from 'node:path';

const fail=(code,message)=>Object.assign(new Error(message),{code});
const filename=value=>{
  if(typeof value!=='string'||!value||path.basename(value)!==value||/[\\/\x00-\x1f<>:"|?*]/.test(value)||value==='.'||value==='..')throw fail('NATIVE_EDIT_SCOPE','原角色身份无效');
  return value;
};
const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const weakKey=value=>value!==null&&['object','function'].includes(typeof value);

/** One native-child lifetime, one queue per authenticated resource family. */
export function createStEditingAuthority({instanceId,generation,assertAuthorized,stockCas=false}){
  if(typeof instanceId!=='string'||!instanceId||typeof generation!=='string'||!generation||typeof assertAuthorized!=='function')throw new TypeError('trusted instance/generation/authorization required');
  const pathTokens=new Map(),subtreeTokens=new Map();
  const epoch=randomUUID(),queues=new Map(),revisions=new Map(),context=new AsyncLocalStorage(),accountRevisions=new Map(),resourceAccounts=new Map(),committedFailures=new WeakSet();
  const markCommittedFailure=error=>{
    if(!weakKey(error))return;
    committedFailures.add(error);
    // This optional legacy appearance is never the authority. Define only
    // safe own data; accessors and immutable failures stay untouched.
    try{
      const descriptor=Object.getOwnPropertyDescriptor(error,'committed');
      if(descriptor&&Object.hasOwn(descriptor,'value')&&descriptor.writable)Object.defineProperty(error,'committed',{...descriptor,value:true});
      else if(!descriptor&&Object.isExtensible(error))Object.defineProperty(error,'committed',{value:true,writable:true,enumerable:true,configurable:true});
    }catch{/* Preserve the original failure; private metadata already exists. */}
  };
  const roots=request=>{
    const dirs=request?.user?.directories;
    if(!dirs||typeof dirs.root!=='string'||!path.isAbsolute(dirs.root)||typeof dirs.characters!=='string'||!path.isAbsolute(dirs.characters))throw fail('NATIVE_EDIT_PERMISSION','原认证用户资源缺失');
    return {root:path.resolve(dirs.root),characters:path.resolve(dirs.characters)};
  };
  const resource=(request,kind,workId=null)=>{
    const dirs=roots(request);
    const key=JSON.stringify(kind==='settings'?[dirs.root,'settings']:[dirs.characters,'card',filename(workId)]);
    resourceAccounts.set(key,dirs.root);return key;
  };
  const revision=key=>`${epoch}:${accountRevisions.get(resourceAccounts.get(key))||0}:${revisions.get(key)||0}`;
  const identity=(request,scope)=>{
    roots(request);
    if(!object(scope)||scope.instanceId!==instanceId||scope.runtimeId!=='sillytavern'||!['settings','card'].includes(scope.kind)
      ||(scope.kind==='settings'?(scope.workId!==null||scope.sessionId!==null):typeof scope.workId!=='string'||(scope.sessionId!==null&&typeof scope.sessionId!=='string')))
      throw fail('NATIVE_EDIT_SCOPE','编辑范围不属于当前原生实例');
    if(scope.kind==='card')filename(scope.workId);
    if(assertAuthorized(request,scope)!==true)throw fail('NATIVE_EDIT_PERMISSION','原编辑权限未批准');
    return resource(request,scope.kind,scope.workId);
  };
  const enqueue=(request,kind,callback)=>{
    // Account-level serialization also covers the original all-user reset.
    // Separate users remain independent; no reset can interleave with a card
    // or settings await and recreate deleted data from an old DTO.
    const dirs=roots(request),key=JSON.stringify([dirs.root,'account']);
    const active=context.getStore();
    if(active?.lifetime?.live===true&&active.accountRoot===dirs.root)return context.run({...active,request,kind},callback);
    const previous=queues.get(key)||Promise.resolve();
    const operation=previous.then(()=>{const active={request,kind,accountRoot:dirs.root,lifetime:{live:true},commits:[],errors:[]};return context.run(active,async()=>{try{return await callback();}finally{active.lifetime.live=false;}});});
    const settled=operation.then(()=>{},()=>{});queues.set(key,settled);
    settled.then(()=>{if(queues.get(key)===settled)queues.delete(key);});
    return operation;
  };
  const requireContext=request=>{
    const active=context.getStore();
    if(!active||active.lifetime?.live!==true||active.request!==request)throw fail('ST_EDIT_AUTHORITY_CONTEXT','原写入没有共享资源owner');
    return active;
  };
  return Object.freeze({
    instanceId,generation,stockCas,
    // Private same-child resource extension; original settings/card contract stays intact.
    accountRoot(request){return roots(request).root;},
    runAccount(request,operation){return enqueue(request,'chat',operation);},
    currentAccountOperation(){const active=context.getStore();return active?.lifetime?.live===true?Object.freeze({request:active.request,root:active.accountRoot}):null;},
    captureAccountContext(request){const active=requireContext(request);return operation=>{if(active.lifetime?.live!==true)throw fail('ST_CHAT_AUTHORITY_CONTEXT','原account操作已排空');return context.run(active,operation);};},
    capturePathWitness(request,target){
      requireContext(request);const root=roots(request).root,file=path.resolve(target),relative=path.relative(root,file);
      if(relative===''||relative.startsWith('..'+path.sep)||relative==='..'||path.isAbsolute(relative))throw fail('ST_CHAT_SCOPE','聊天资源不属于认证账号');
      const key=JSON.stringify([root,file]);if(!pathTokens.has(key))pathTokens.set(key,randomUUID());
      const token=pathTokens.get(key),account=accountRevisions.get(root)||0;
      const ancestors=[];for(let parent=path.dirname(file);;parent=path.dirname(parent)){const k=JSON.stringify([root,parent]);ancestors.push([k,subtreeTokens.get(k)]);if(parent===root)break;}
      return Object.freeze({revision:epoch+':'+token+':'+account,assertCurrent(){
        if(roots(request).root!==root||pathTokens.get(key)!==token||(accountRevisions.get(root)||0)!==account||ancestors.some(([k,v])=>subtreeTokens.get(k)!==v))throw fail('ST_CHAT_SOURCE_STALE','原聊天来源已变化');return true;
      }});
    },
    invalidatePathWitness(request,target,{subtree=false}={}){
      requireContext(request);const root=roots(request).root,file=path.resolve(target),relative=path.relative(root,file);
      if(relative.startsWith('..'+path.sep)||relative==='..'||path.isAbsolute(relative))throw fail('ST_CHAT_SCOPE','聊天资源不属于认证账号');
      (subtree?subtreeTokens:pathTokens).set(JSON.stringify([root,file]),randomUUID());
    },
    recordPathCommitted(request,target){requireContext(request).commits.push({kind:'chat',path:path.resolve(target)});},
    readAccountCommitOutcome(request){return Object.freeze(requireContext(request).commits.map(value=>Object.freeze({...value})));},

    isCommittedFailure:error=>weakKey(error)&&committedFailures.has(error),
    validateScope:identity,
    assertWriteCurrent(request,kind,workId=null){
      const active=requireContext(request);
      // Stock callers retain their original authorization contract. Only a
      // DTO commit carries this precise additional scope witness.
      if(!active.dtoScope)return;
      const scope=active.dtoScope;
      if(kind!==scope.kind||workId!==scope.workId||identity(request,scope)!==active.dtoResource)throw fail('NATIVE_EDIT_SCOPE','本笔写入范围已变化');
    },
    recordCommitted(request,kind,workId=null){
      const active=requireContext(request),key=resource(request,kind,workId);
      revisions.set(key,(revisions.get(key)||0)+1);active.commits.push({kind,workId,revision:revision(key)});
    },
    recordFailure(request,error){requireContext(request).errors.push(error);},
    invalidateAccountWitness(request){
      requireContext(request);
      const root=roots(request).root;
      // A rejected recursive removal has an unknown partial outcome. Expire
      // old witnesses without recording a successful native commit.
      accountRevisions.set(root,(accountRevisions.get(root)||0)+1);
    },
    recordAccountReset(request){
      const active=requireContext(request),root=roots(request).root;
      accountRevisions.set(root,(accountRevisions.get(root)||0)+1);active.commits.push({kind:'account',workId:null});
    },
    recordSeededSettings(directories){
      const active=context.getStore();
      if(!active||!['settings','account'].includes(active.kind)||path.resolve(directories.root)!==roots(active.request).root)return;
      const key=resource(active.request,'settings');revisions.set(key,(revisions.get(key)||0)+1);active.commits.push({kind:'settings',workId:null,revision:revision(key)});
    },
    async readNative(request,scope,reader){
      scope=Object.freeze({...scope});
      const key=identity(request,scope);
      return enqueue(request,scope.kind,async()=>{if(identity(request,scope)!==key)throw fail('NATIVE_EDIT_SCOPE','读取资源已变化');const native=await reader();if(identity(request,scope)!==key)throw fail('NATIVE_EDIT_SCOPE','读取资源已变化');return {revision:revision(key),native};});
    },
    async commitNative(request,{scope,expectedRevision,native},writer,reader){
      scope=Object.freeze({...scope});
      const key=identity(request,scope);
      return enqueue(request,scope.kind,async()=>{
        if(identity(request,scope)!==key)throw fail('NATIVE_EDIT_SCOPE','提交资源已变化');if(revision(key)!==expectedRevision)throw fail('NATIVE_EDIT_CONFLICT','原数据已变化，请先读回');
        const active=context.getStore();
        active.dtoScope=scope;active.dtoResource=key;
        try{
          const result=await writer(native);
          if(active.errors.length)throw active.errors[0];
          if(result===false||!active.commits.some(commit=>commit.kind===scope.kind&&commit.workId===scope.workId))throw fail('ST_NATIVE_EDIT_UNCOMMITTED','原保存没有真实提交回执');
          if(identity(request,scope)!==key)throw fail('NATIVE_EDIT_SCOPE','提交资源已变化');
          const readBack=await reader();
          if(identity(request,scope)!==key)throw fail('NATIVE_EDIT_SCOPE','重读资源已变化');
          return {revision:revision(key),native:readBack};
        }catch(error){
          if(active.commits.some(commit=>commit.kind===scope.kind&&commit.workId===scope.workId))markCommittedFailure(error);
          throw error;
        }
      });
    },
    async runRoute(request,response,{kind,route,mutation},operation){
      return enqueue(request,kind,async()=>{
        const workId=kind==='card'?(request.body?.avatar_url??request.body?.avatar??null):null;
        const key=(kind==='settings'||typeof workId==='string')?resource(request,kind,workId):null;
        const expected=request.headers?.['x-st-native-revision'];
        // Legacy calls stay legal. Explicit normal stock-CAS is a new usage.
        if(mutation&&key&&(expected!==undefined||stockCas)){
          if(expected!==revision(key))throw fail('NATIVE_EDIT_CONFLICT','原编辑版本已变化，请重新读取');
        }
        if(!mutation&&key){response.setHeader('X-ST-Native-Revision',revision(key));response.setHeader('X-ST-Native-Editing',stockCas?'stock-cas':'legacy-compatible');}
        return operation();
      });
    },
    inspectRevision(request,kind,workId=null){return revision(resource(request,kind,workId));},
  });
}

let current=null;
/** Trusted Node bootstrap only; never called from an HTTP payload. */
export function configureStEditingAuthority(configuration){
  if(current)throw fail('ST_EDIT_AUTHORITY_CONFIGURED','当前native child权威已配置');
  current=createStEditingAuthority(configuration);return current;
}
export const getStEditingAuthority=()=>current;
export const isStCommittedFailure=error=>current?.isCommittedFailure(error)===true;
export function assertStWriteCurrent(request,kind,workId=null){current?.assertWriteCurrent(request,kind,workId);}
export function recordStCommitted(request,kind,workId=null){current?.recordCommitted(request,kind,workId);}
export function recordStFailure(request,error){current?.recordFailure(request,error);}
export function recordStAccountReset(request){current?.recordAccountReset(request);}
export function invalidateStAccountWitness(request){current?.invalidateAccountWitness(request);}
/** Content seeding may also run at startup. Observe only a currently owned
 * reset for this exact authenticated root; ordinary startup stays original. */
export function recordStSeededSettings(directories){current?.recordSeededSettings(directories);}
export function stAuthorityRoute(kind,route,mutation,handler){
  return async function(request,response,next){
    if(!current)return handler(request,response,next);
    try{return await current.runRoute(request,response,{kind,route,mutation},()=>handler(request,response,next));}
    catch(error){
      // Only new authority errors are serialized here; original handlers keep
      // their own exact catch/response behavior and are never retried.
      if(error.code==='NATIVE_EDIT_CONFLICT')return response.status(409).send({error:{code:error.code,message:error.message}});
      return next(error);
    }
  };
}

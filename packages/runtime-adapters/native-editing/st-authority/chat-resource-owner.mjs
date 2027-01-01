import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export const ST_CHAT_WRITER_CONTRACT='st-chat-writers@1';
export const ST_CHAT_COMPLETION_FIELD='__rph_native_completed_v2';
const fail=(code,message)=>Object.assign(new Error(message),{code});
const clone=value=>JSON.parse(JSON.stringify(value));
const below=(root,file)=>{const rel=path.relative(root,file);return rel!==''&&!rel.startsWith('..'+path.sep)&&rel!=='..'&&!path.isAbsolute(rel);};
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const safeName=value=>{if(typeof value!=='string'||!value||path.basename(value)!==value||/[\\/\x00-\x1f<>:"|?*]/.test(value)||value==='.'||value==='..')throw fail('ST_CHAT_SCOPE','原聊天文件身份无效');return value;};
const rowIdentity=(row)=>{const rowId=row?.extra?.world_runtime_message_id;const swipe=row?.swipe_id??0;return typeof rowId==='string'&&rowId&&Number.isSafeInteger(swipe)&&swipe>=0?{rowId,swipe}:null;};
const parse=raw=>raw.split('\n').filter(line=>line.trim()).map(line=>JSON.parse(line));
const stampScope=scope=>({instanceId:scope.instanceId,workspaceId:scope.workspaceId,runtimeId:scope.runtimeId,workId:scope.workId,sessionId:scope.sessionId,branchId:scope.branchId});

/** Trusted Node-only owner. No HTTP payload can configure directories or terminal evidence. */
export function createStChatResourceOwner({authority,instanceId,generation,assertAuthorized,resolveChatIdentity,coverage,
  readTrustedNativeTerminal=null,writeAtomic=null}){
  if(!authority||authority.instanceId!==instanceId||authority.generation!==generation||typeof assertAuthorized!=='function'||typeof resolveChatIdentity!=='function'||coverage!==ST_CHAT_WRITER_CONTRACT)throw new TypeError('complete same-child chat authority and trusted identity required');
  const roots=new Map(),failures=new WeakMap();let retired=false;const epoch=randomUUID();
  const register=request=>{
    const dirs=request?.user?.directories;const root=authority.accountRoot(request);
    if(!dirs||!['chats','groupChats'].every(key=>typeof dirs[key]==='string'&&path.isAbsolute(dirs[key])&&below(root,path.resolve(dirs[key]))))throw fail('ST_CHAT_PERMISSION','原认证chat目录缺失');
    const entry={root,chats:path.resolve(dirs.chats),groupChats:path.resolve(dirs.groupChats)};roots.set(root,entry);return entry;
  };
  const locate=(request,scope)=>{
    if(retired)throw fail('ST_CHAT_RETIRED','原chat owner已退休');
    if(!scope||scope.instanceId!==instanceId||scope.runtimeId!=='sillytavern'||!['workspaceId','workId','sessionId','branchId'].every(key=>typeof scope[key]==='string'&&scope[key]))throw fail('ST_CHAT_SCOPE','完整原聊天scope缺失');
    if(assertAuthorized(request,scope)!==true)throw fail('ST_CHAT_PERMISSION','原聊天来源权限未批准');
    const dirs=register(request),identity=resolveChatIdentity(request,Object.freeze({...scope}));
    if(!identity||!['single','group'].includes(identity.kind)||identity.branchId!==scope.branchId)throw fail('ST_CHAT_SCOPE','原聊天绑定不匹配');
    const fileName=safeName(identity.fileName);if(!fileName.endsWith('.jsonl'))throw fail('ST_CHAT_SCOPE','原聊天不是JSONL');
    const file=identity.kind==='group'?path.join(dirs.groupChats,fileName):path.join(dirs.chats,safeName(identity.character),fileName);
    return {file,root:dirs.root,scope:Object.freeze(stampScope(scope))};
  };
  const classify=target=>{if(typeof target!=='string'||!path.isAbsolute(target))return null;const file=path.resolve(target);for(const entry of roots.values())if(file===entry.root||file===entry.chats||file===entry.groupChats||below(entry.chats,file)||below(entry.groupChats,file))return {file,entry};return null;};
  const activeFor=entry=>{const active=authority.currentAccountOperation();if(!active||active.root!==entry.root)throw fail('ST_CHAT_AUTHORITY_CONTEXT','原chat写入没有同account owner');return active.request;};
  const journal=(records,scope)=>{
    const value=records?.[0]?.[ST_CHAT_COMPLETION_FIELD];
    return value?.contract==='st-chat-completed@1'&&same(value.scope,scope)&&Array.isArray(value.entries)?value.entries:[];
  };
  const eligible=(records,entry)=>{const rows=records.filter(value=>{const id=rowIdentity(value);return id&&id.rowId===entry.rowId&&id.swipe===entry.swipe;});const row=rows.length===1?rows[0]:null;return row&&!row.is_user&&!row.is_system&&row.mes===entry.text&&typeof entry.requestId==='string'&&typeof entry.runId==='string';};
  const capture=async(request,scope)=>{
    const identity=locate(request,scope),raw=await fs.promises.readFile(identity.file,'utf8'),records=parse(raw);
    if(records?.[0]?.chat_metadata?.integrity!==scope.branchId)throw fail('ST_CHAT_BRANCH','原JSONL分支身份不匹配');
    const witness=authority.capturePathWitness(request,identity.file),originalIdentity=JSON.stringify(identity),capturedEpoch=epoch;let invalidated=false;
    const assertCurrent=()=>{
      if(invalidated)throw fail('ST_CHAT_SOURCE_STALE','原来源已撤销，不复活旧proof');
      try{
      if(retired||capturedEpoch!==epoch)throw fail('ST_CHAT_RETIRED','原chat owner已退休');
      if(JSON.stringify(locate(request,scope))!==originalIdentity)throw fail('ST_CHAT_SCOPE','原chat身份已变化');
      witness.assertCurrent();if(fs.readFileSync(identity.file,'utf8')!==raw)throw fail('ST_CHAT_SOURCE_STALE','原JSONL完整稿已变化');return true;
      }catch(error){invalidated=true;throw error;}
    };
    assertCurrent();
    const entries=journal(records,identity.scope).filter(entry=>eligible(records,entry));
    const completedTexts=records.map(row=>{const id=rowIdentity(row);const entry=id&&entries.find(value=>value.rowId===id.rowId&&value.swipe===id.swipe&&row.mes===value.text);return entry?{revision:witness.revision,text:entry.text}:null;});
    const publicRecords=clone(records);if(publicRecords[0])delete publicRecords[0][ST_CHAT_COMPLETION_FIELD];
    return Object.freeze({scope:identity.scope,records:publicRecords,revision:witness.revision,nativeReceipt:null,completedTexts,assertCurrent});
  };
  const mutation=(targets,operation,{subtree=false,dropCompletion=false}={})=>{
    const selected=[...new Set(targets)].map(classify).filter(Boolean);
    if(!selected.length)return operation();
    if(retired)throw fail('ST_CHAT_RETIRED','原chat owner已退休');
    for(const {entry,file}of selected){const request=activeFor(entry);if(file===entry.root)authority.invalidateAccountWitness(request);else authority.invalidatePathWitness(request,file,{subtree});}
    const succeeded=result=>{if(result!==false)for(const {entry,file}of selected)authority.recordPathCommitted(activeFor(entry),file);return result;};
    const rejected=error=>{if(error&&(typeof error==='object'||typeof error==='function'))failures.set(error,Object.freeze({unknown:true,committed:selected.some(({entry})=>authority.readAccountCommitOutcome(activeFor(entry)).some(commit=>commit.kind==='chat'))}));throw error;};
    try{const result=operation();return result&&typeof result.then==='function'?result.then(succeeded,rejected):succeeded(result);}catch(error){return rejected(error);}
  };
  return Object.freeze({instanceId,generation,coverage,capabilities:Object.freeze({resourceProof:true,completionAdmission:typeof readTrustedNativeTerminal==='function'&&typeof writeAtomic==='function',providerFinalStart:false}),
    runAccount(request,operation){register(request);if(retired)throw fail('ST_CHAT_RETIRED','原chat owner已退休');return authority.runAccount(request,operation);},
    runDirectories(directories,operation){return this.runAccount({user:{directories}},operation);},
    mutation,
    currentOperation:()=>authority.currentAccountOperation(),
    captureFence:request=>authority.captureAccountContext(request),
    captureInOperation:capture,
    readWithProof(request,scope){return this.runAccount(request,()=>capture(request,scope));},
    captureHistoryRead(request,scope){return this.readWithProof(request,scope);},
    failureOutcome:error=>failures.get(error)||null,
    prepareRecords(file,records){
      const selected=classify(file);if(!selected)return records;activeFor(selected.entry);
      const next=clone(records);if(!next[0])return next;delete next[0][ST_CHAT_COMPLETION_FIELD];
      let previous=[];try{previous=parse(fs.readFileSync(file,'utf8'));}catch(error){if(error.code!=='ENOENT')throw error;}
      const saved=previous?.[0]?.[ST_CHAT_COMPLETION_FIELD];
      if(saved?.contract==='st-chat-completed@1'&&next[0]?.chat_metadata?.integrity===saved.scope?.branchId){
        const entries=(saved.entries||[]).filter(entry=>eligible(next,entry));if(entries.length)next[0][ST_CHAT_COMPLETION_FIELD]={...saved,entries};
      }
      return next;
    },
    prepareSerialized(file,body){const selected=classify(file);if(!selected)return body;activeFor(selected.entry);const records=parse(body);if(records[0])delete records[0][ST_CHAT_COMPLETION_FIELD];return records.map(row=>JSON.stringify(row)).join('\n');},
    copy(file,operation){
      const selected=classify(file);if(!selected)return operation();
      return mutation([file],()=>{const result=operation();
        // Imported/copied headers cannot transport terminal grants. Existing
        // stock copy executes first; scrub is an additional private-journal IO.
        const scrub=()=>{const raw=parse(fs.readFileSync(file,'utf8'));if(raw[0]&&Object.hasOwn(raw[0],ST_CHAT_COMPLETION_FIELD)){delete raw[0][ST_CHAT_COMPLETION_FIELD];if(typeof writeAtomic!=='function')throw fail('ST_CHAT_ATOMIC_UNAVAILABLE','原chat atomic写接口未供应');return writeAtomic(file,raw.map(row=>JSON.stringify(row)).join('\n'));}};
        if(result&&typeof result.then==='function')return result.then(async value=>{authority.recordPathCommitted(activeFor(selected.entry),file);await scrub();return value;});authority.recordPathCommitted(activeFor(selected.entry),file);const pending=scrub();return pending&&typeof pending.then==='function'?pending.then(()=>result):result;
      });
    },
    copyTree(directory,operation){
      const selected=classify(directory);if(!selected)return operation();
      return mutation([directory],()=>{const result=operation();if(result&&typeof result.then==='function')throw fail('ST_CHAT_COPY_CONTRACT','原cpSync必须同步');authority.recordPathCommitted(activeFor(selected.entry),directory);
        const scrub=target=>{for(const item of fs.readdirSync(target,{withFileTypes:true})){const file=path.join(target,item.name);if(item.isDirectory())scrub(file);else if(item.isFile()&&item.name.endsWith('.jsonl')){const records=parse(fs.readFileSync(file,'utf8'));if(records[0]&&Object.hasOwn(records[0],ST_CHAT_COMPLETION_FIELD)){delete records[0][ST_CHAT_COMPLETION_FIELD];if(typeof writeAtomic!=='function')throw fail('ST_CHAT_ATOMIC_UNAVAILABLE','原chat atomic写接口未供应');const saved=writeAtomic(file,records.map(row=>JSON.stringify(row)).join('\n'));if(saved&&typeof saved.then==='function')throw fail('ST_CHAT_ATOMIC_CONTRACT','原复制atomic必须同步');}}}};
        scrub(directory);return result;
      },{subtree:true});
    },
    stripPublic(records){const next=clone(records);if(next[0])delete next[0][ST_CHAT_COMPLETION_FIELD];return next;},
    async admitCompleted(request,scope,terminal){
      if(typeof readTrustedNativeTerminal!=='function'||typeof writeAtomic!=='function')throw fail('ST_CHAT_TERMINAL_UNAVAILABLE','原完整terminal/atomic提交接口未供应');
      return this.runAccount(request,async()=>{
        const identity=locate(request,scope),trusted=await readTrustedNativeTerminal(request,terminal);
        if(!trusted||!same(stampScope(trusted.scope),identity.scope)||!same(trusted,{...terminal,scope:trusted.scope})||!['requestId','runId','rowId','completedText'].every(key=>typeof trusted[key]==='string'&&trusted[key])||!Number.isSafeInteger(trusted.swipe)||trusted.swipe<0)throw fail('ST_CHAT_TERMINAL_MISMATCH','原完成稿terminal不匹配');
        const proof=await capture(request,scope),raw=parse(await fs.promises.readFile(identity.file,'utf8'));proof.assertCurrent();
        const entry={requestId:trusted.requestId,runId:trusted.runId,rowId:trusted.rowId,swipe:trusted.swipe,text:trusted.completedText};
        if(!eligible(raw,entry))throw fail('ST_CHAT_TERMINAL_MISMATCH','原row/swipe完整稿不匹配');
        const entries=journal(raw,identity.scope).filter(value=>eligible(raw,value)&&!(value.rowId===entry.rowId&&value.swipe===entry.swipe));entries.push(entry);
        raw[0][ST_CHAT_COMPLETION_FIELD]={contract:'st-chat-completed@1',scope:identity.scope,entries};
        const body=raw.map(row=>JSON.stringify(row)).join('\n');
        await mutation([identity.file],()=>writeAtomic(identity.file,body));return capture(request,scope);
      });
    },
    beginRetire(){retired=true;},
  });
}
let current=null;
export function configureStChatResourceOwner(configuration){if(current)throw fail('ST_CHAT_CONFIGURED','原chat owner已配置');current=createStChatResourceOwner(configuration);return current;}
export const getStChatResourceOwner=()=>current;
export function stChatRoute(handler){return function(request,response,next){return current?current.runAccount(request,()=>handler(request,response,next)):handler(request,response,next);};}
export function stChatAccountDirectories(directories,operation){return current?current.runDirectories(directories,operation):operation();}
export function stChatMutation(targets,operation,options){return current?current.mutation(targets,operation,options):operation();}
export function stChatPrepareRecords(file,records){return current?current.prepareRecords(file,records):records;}
export function stChatStripPublic(records){return current?current.stripPublic(records):records;}

export function stChatPrepareSerialized(file,body){return current?current.prepareSerialized(file,body):body;}
export function stChatCopy(file,operation){return current?current.copy(file,operation):operation();}

export function stChatAdminRoute(resolveDirectories,handler){return function(request,response,next){if(!current||typeof request.body?.handle!=="string"||!request.body.handle)return handler(request,response,next);return current.runDirectories(resolveDirectories(request.body.handle),()=>handler(request,response,next));};}
export function stChatExportSerialized(body){if(!current)return body;const records=parse(body);if(!records[0]||!Object.hasOwn(records[0],ST_CHAT_COMPLETION_FIELD))return body;return current.stripPublic(records).map(row=>JSON.stringify(row)).join("\n");}

export function stChatCopyTree(directory,operation){return current?current.copyTree(directory,operation):operation();}

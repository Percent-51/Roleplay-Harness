import {assertOriginalAbandonedRecoveryCapabilities} from './abandoned-generation-capabilities.mjs';
import {assertOriginalFailedRecoveryCapabilities} from './failed-generation-recovery-capabilities.mjs';
import * as nativeFs from 'node:fs';
import {join,isAbsolute} from 'node:path';
import {randomUUID} from 'node:crypto';
import {isDeepStrictEqual as equal} from 'node:util';
const clone=v=>structuredClone(v),fail=(code,message)=>Object.assign(new Error(message),{code});
const truth=(v,c,m)=>{if(v!==true)throw fail(c,m);};
function processId(v){if(!v||!Number.isSafeInteger(v.pid)||v.pid<1||typeof v.creationTime!=='string'||!v.creationTime||!isAbsolute(v.executable??''))throw fail('NORMAL_PROCESS_IDENTITY','exact original process identity required');return clone(v);}
const id=v=>JSON.stringify(processId(v));
const scope=v=>{if(!v||Object.keys(v).length!==4||['instanceId','runtimeId','workId','sessionId'].some(k=>typeof v[k]!=='string'||!v[k]))throw fail('NORMAL_SCOPE','complete original scope required');return clone(v);};
const secondary=(e,s)=>{if(Object.isExtensible(e))e.lifecycleDiagnosticErrors=[...(e.lifecycleDiagnosticErrors??[]),s];};
function write(fs,file,value){let fd,error;try{fd=fs.openSync(file,'wx',0o600);fs.writeFileSync(fd,JSON.stringify(value,null,2)+'\n');fs.fsyncSync(fd);}catch(e){error=e;throw e;}finally{if(fd!==undefined)try{fs.closeSync(fd);}catch(e){if(!error)throw e;}}}
const read=(fs,p)=>JSON.parse(fs.readFileSync(p,'utf8'));
function replace(fs,p,v){const temp=p+'.pending-'+randomUUID();write(fs,temp,v);fs.renameSync(temp,p);}
/** Private original lifecycle owner. One ordinary-file lock, existing ACTIVE record, no daemon or database. */
export function createNormalLifecycleCheckpointAuthority({lifecycleRoot,activeEnvironmentFile,assertTrustedOwner,fileSystem=nativeFs,failedRecoveryCapabilities,abandonedRecoveryCapabilities,readFileFencedDisposition,readOriginalPreSpawnFailure}){
 if(!isAbsolute(lifecycleRoot??'')||!isAbsolute(activeEnvironmentFile??'')||typeof assertTrustedOwner!=='function')throw new TypeError('private original owner and absolute paths required');
 const recovery=failedRecoveryCapabilities===undefined?undefined:assertOriginalFailedRecoveryCapabilities(failedRecoveryCapabilities);let recoveryPending;
 const abandoned=abandonedRecoveryCapabilities===undefined?undefined:assertOriginalAbandonedRecoveryCapabilities(abandonedRecoveryCapabilities);let abandonedPending;const abandonedReserved=new WeakSet();
 if(readFileFencedDisposition!==undefined&&typeof readFileFencedDisposition!=='function')throw new TypeError('private exact-main disposition reader required');
 if(readOriginalPreSpawnFailure!==undefined&&typeof readOriginalPreSpawnFailure!=='function')throw new TypeError('private original failed-spawn reader required');
 const validateDisposition=(d,g,attempt)=>{if(d?.contract!=='normal-exact-main-disposition/v1'||d.forcedStop!==true||d.normalStopProven!==false||d.terminationCalls!==1||d.exitCode!==1||!equal(d.identity,g.main)||!equal(d.attempt,attempt))throw fail('ABANDONED_DISPOSITION','same original main/attempt one nonzero disposition required');return clone(d);};
 const fs=fileSystem;fs.mkdirSync(lifecycleRoot,{recursive:true,mode:0o700});const root=fs.realpathSync(lifecycleRoot),lockFile=join(root,'lifecycle.lock');
 const trusted=()=>truth(assertTrustedOwner(),'NORMAL_OWNER_RETIRED','original lifecycle owner retired');
 const failureResults=new WeakMap(),primitiveFailureResults=new Map();
 const resultStore=error=>(error!==null&&(typeof error==='object'||typeof error==='function'))?failureResults:primitiveFailureResults;
 const retain=(primary,error,stage)=>{const store=resultStore(primary);let r=store.get(primary);if(!r){r={primary,secondary:[],lockRetained:false};store.set(primary,r);}r.secondary.push({error,stage});r.lockRetained=fs.existsSync(lockFile);secondary(primary,error);};
 const readFailureResult=error=>{trusted();const r=resultStore(error).get(error);return r?Object.freeze({primary:r.primary,secondary:Object.freeze(r.secondary.map(v=>Object.freeze({...v}))),lockRetained:r.lockRetained}):null;};
 function lock(kind){trusted();const value={contract:'rph-normal-lifecycle-lock/v1',kind,token:randomUUID()};write(fs,lockFile,value);let released=false;
  const assert=()=>{trusted();if(released||!equal(read(fs,lockFile),value))throw fail('NORMAL_EXCLUSIVE_LOST','original exclusive changed');return true;};
  return{value,assert,release(){assert();fs.unlinkSync(lockFile);released=true;}};
 }
 const active=()=>read(fs,activeEnvironmentFile);
 const stateFile=t=>join(root,t.intentId,'STATE.json');
 const state=t=>read(fs,stateFile(t));
 const current=t=>{trusted();const a=active(),l=read(fs,lockFile);if(a.lifecycle?.intentId!==t.intentId||a.lifecycle.lockToken!==t.lockToken||l.token!==t.lockToken||l.kind!=='managed-running')throw fail('NORMAL_GENERATION_RETIRED','original ACTIVE/lifetime replaced');return a;};
 const change=(t,work)=>{current(t);const mutation=stateFile(t)+'.mutation';write(fs,mutation,{intentId:t.intentId});let error;try{const s=state(t);work(s);replace(fs,stateFile(t),s);return s;}catch(e){error=e;throw e;}finally{try{fs.unlinkSync(mutation);}catch(e){if(error)retain(error,e,'state-mutation-unlock');else throw e;}}};
 function attachOriginalLifecycle(t){current(t);
  const admission=()=>{current(t);if(state(t).admissionClosed)throw fail('NORMAL_ADMISSION_CLOSED','managed start/Session admission closed');return true;};
  const checkAttempt=(s,attempt)=>{if(!attempt||!equal(s.attempt,attempt)||attempt.intentId!==t.intentId)throw fail('NORMAL_STOP_ATTEMPT','callback not this current original Stop attempt');};
  const failed=(error,attempt)=>{try{change(t,s=>{if(attempt)checkAttempt(s,attempt);s.admissionClosed=true;s.status='retiring-unknown';s.lastFailure={name:error?.name??'Error',code:error?.code??null,message:String(error?.message??error)};});}catch(e){retain(error,e,'stop-failure-state');}return error;};
  const observedProcesses=new Set();let assertOriginalOwnedProcess;
  const register=(identity,handle,startToken,observed)=>{const p=processId(identity);if(handle?.pid!==p.pid||typeof handle.once!=='function')throw fail('NORMAL_ORIGINAL_HANDLE','original owned process exit emitter required');
   change(t,s=>{if(startToken){if(!s.starts.some(r=>r.token===startToken&&r.status==='accepted'))throw fail('NORMAL_START_TOKEN','original accepted start retired');}else if(observed){if(!observedProcesses.has(observed)||observed.handle!==handle||!equal(observed.identity,p)||!s.generation||observed.productId!==s.generation.productId||!equal(observed.main,s.generation.main))throw fail('NORMAL_PROCESS_OBSERVATION','original observation not this owner/generation/handle');}else if(s.admissionClosed)throw fail('NORMAL_ADMISSION_CLOSED','new original registration closed');if(s.sealed||s.owned.some(r=>id(r.identity)===id(p)))throw fail('NORMAL_PROCESS_SET','sealed/duplicate owned identity');s.owned.push({identity:p,exit:null,startToken:startToken??null});if(s.generation&&!equal(s.generation.main,p)&&!s.generation.children.some(r=>equal(r,p)))s.generation.children.push(p);});
   if(observed)observedProcesses.delete(observed);
   handle.once('exit',(code,signal)=>{try{change(t,s=>{const row=s.owned.find(r=>id(r.identity)===id(p));row.exit={code,signal:signal??null,originalEvent:true};if(code!==0||signal!=null)s.status='retiring-unknown';});}catch(e){failed(e);}});
  };
  const acceptStart=()=>{const token=randomUUID();change(t,s=>{if(s.admissionClosed||s.sealed)throw fail('NORMAL_ADMISSION_CLOSED','new managed start closed');s.starts.push({token,status:'accepted'});});let completed=false;return Object.freeze({registerOriginalProcess:(p,h)=>register(p,h,token),complete(){change(t,s=>{const r=s.starts.find(r=>r.token===token);if(completed||r?.status!=='accepted')throw fail('NORMAL_START_TOKEN','original accepted start retired');if(!s.owned.some(r=>r.startToken===token))throw fail('NORMAL_START_OBSERVER_REQUIRED','accepted start lacks original registered process');r.status='drained';});completed=true;},unknown(error){change(t,s=>{const r=s.starts.find(r=>r.token===token);if(r?.status==='accepted')r.status='unknown';});if(error)failed(error);}});};
  return Object.freeze({ticket:t,assertManagedAdmission:admission,
   bindOriginalOwnedProcessObserver(assertOwned){admission();if(assertOriginalOwnedProcess||typeof assertOwned!=='function')throw fail('NORMAL_PROCESS_OBSERVER','one original owned Job observer required');assertOriginalOwnedProcess=assertOwned;},
   bindGeneration(g){admission();if(!g?.productId||!Array.isArray(g.children))throw fail('NORMAL_GENERATION','original complete generation required');processId(g.main);g.children.forEach(processId);change(t,s=>{if(s.generation)throw fail('NORMAL_GENERATION_BOUND','generation already bound');s.generation=clone(g);});const a=current(t);replace(fs,activeEnvironmentFile,{...a,lifecycle:{...a.lifecycle,generation:clone(g)}});},
   trackOriginalProcess:(identity,handle)=>register(identity,handle),
   observeOriginalProcess(identity,handle){current(t);const p=processId(identity),s=state(t);if(s.sealed)throw fail('NORMAL_PROCESS_SET','sealed owned process set');if(!s.generation||handle?.pid!==p.pid||typeof handle.once!=='function')throw fail('NORMAL_PROCESS_OBSERVATION','current original generation/retained handle required at observation');if(assertOriginalOwnedProcess)truth(assertOriginalOwnedProcess(p,handle),'NORMAL_PROCESS_OBSERVATION','process is not retained by this original owned Job');else if(s.admissionClosed)throw fail('NORMAL_ADMISSION_CLOSED','unbound process observation admission closed');const observed={identity:p,handle,productId:s.generation.productId,main:clone(s.generation.main)};observedProcesses.add(observed);return Object.freeze({register(){register(p,handle,undefined,observed);}});},
   acceptOriginalManagedStart:acceptStart,
   sealOriginalOwnedProcessSet({identities,assertComplete}){current(t);const all=identities.map(processId);change(t,s=>{if(!s.admissionClosed)throw fail('NORMAL_STOP_ORDER','close managed start admission before sealing');if(s.starts.some(r=>r.status!=='drained'))throw fail('NORMAL_START_DRAIN_PENDING','accepted start registration has not drained');truth(assertComplete(),'NORMAL_PROCESS_SET_INCOMPLETE','original inventory cannot prove full owned set');if(!s.generation||!equal(s.owned.map(r=>id(r.identity)).sort(),all.map(id).sort())||!equal(all.map(id).sort(),[s.generation.main,...s.generation.children].map(id).sort()))throw fail('NORMAL_PROCESS_SET_INCOMPLETE','full exact generation identities differ');s.sealed=true;});},
   beginNormalStop(){const attempt=Object.freeze({intentId:t.intentId,attemptId:randomUUID()});change(t,s=>{s.admissionClosed=true;s.status='retiring';s.attempt=attempt;s.prepare=null;s.control=null;s.productAck=null;s.shutdown=null;});return attempt;},
   resumeNormalStop({attempt}){change(t,s=>{checkAttempt(s,attempt);if(s.status!=='retiring-unknown')throw fail('NORMAL_STOP_ATTEMPT','explicit same-attempt retry requires failed state');s.status='retiring';});return attempt;},
   checkpointPrepared({attempt,facts,associations}){if(['admissionClosed','drained','sourcesRetired','guestsDestroyed'].some(k=>facts?.[k]!==true)||!Array.isArray(associations)||!associations.length)throw fail('NORMAL_PREPARE','original checkpoint prepare/committed associations required');const rows=associations.map(r=>{if(!Number.isSafeInteger(r.nativeRevision)||r.nativeRevision<0)throw fail('NORMAL_NATIVE_REVISION','original scalar required');return{scope:scope(r.scope),nativeRevision:r.nativeRevision};});change(t,s=>{checkAttempt(s,attempt);if(!s.admissionClosed||s.prepare)throw fail('NORMAL_STOP_ORDER','prepare once per closed admission attempt');s.prepare={attempt:clone(attempt),facts:clone(facts),associations:rows};});},
   bindOriginalProductStopRequest({attempt,requestId,childIdentity}){const p=processId(childIdentity);if(!Number.isSafeInteger(requestId)||requestId<1)throw fail('NORMAL_PRODUCT_ACK','original request identity required');change(t,s=>{checkAttempt(s,attempt);if(!s.prepare||s.control||!s.generation.children.some(r=>equal(r,p))||s.usedControlRequests.some(r=>r.requestId===requestId&&equal(r.childIdentity,p)))throw fail('NORMAL_PRODUCT_ACK_IDENTITY','control request not current unused prepared child');s.control={attempt:clone(attempt),requestId,childIdentity:p};s.usedControlRequests.push({requestId,childIdentity:p});});},
   productStopAcknowledged({attempt,requestId,childIdentity,response}){const p=processId(childIdentity);change(t,s=>{checkAttempt(s,attempt);if(!Number.isSafeInteger(requestId)||requestId<1||response?.type!=='product-stop'||response.requestId!==requestId||response.error!==undefined||response.failure!==undefined)throw fail('NORMAL_PRODUCT_ACK','original successful correlated product Stop response required');if(!s.prepare||!s.control||s.control.requestId!==requestId||!equal(s.control.childIdentity,p))throw fail('NORMAL_PRODUCT_ACK_IDENTITY','ACK not current original control request');s.productAck={attempt:clone(attempt),requestId,childIdentity:p};});},
   unscopedResourcesPrepared({attempt,preparation}){change(t,s=>{checkAttempt(s,attempt);const n=preparation?.native,p=preparation?.allocation,b=preparation?.browser,g=preparation?.generation;if(preparation?.contract!=='normal-unscoped-resources-prepared/v1'||!g||g.productId!==s.generation.productId||!equal(g.main,s.generation.main)||n?.contract!=='normal-original-native-drain/v1'||!equal(n.generation?.main,g.main)||n.generation.productId!==g.productId||n.admissionClosed!==true||!['never-created','created-retired'].includes(n.mode)||!Number.isSafeInteger(n.accepted)||n.accepted<0||n.accepted!==n.retired||(n.mode==='never-created')!==(n.accepted===0)||!Array.isArray(n.failures)||p?.contract!=='normal-original-partition-drain/v1'||p.admissionClosed!==true||!Number.isSafeInteger(p.accepted)||p.accepted<0||p.accepted!==p.flushed||b?.contract!=='normal-original-browser-drain/v1'||b.admissionClosed!==true||!['acceptedIntegrations','acceptedRegistrations','retiredSources','acceptedLeases','releasedLeases','acceptedGuests','destroyedGuests'].every(k=>Number.isSafeInteger(b[k])&&b[k]>=0)||b.acceptedRegistrations!==b.retiredSources||b.acceptedLeases!==b.releasedLeases||b.acceptedGuests!==b.destroyedGuests||!Array.isArray(b.failures)||!s.admissionClosed||s.prepare||s.control||s.productAck||s.resourcePreparation)throw fail('NORMAL_RESOURCE_PREPARE','original unscoped resource owner terminal proof required');s.resourcePreparation={attempt:clone(attempt),preparation:clone(preparation)};});},
   hostShutdownAcknowledged({attempt,childIdentity,shutdownCompleted,graceful,forcedStop}){const p=processId(childIdentity);change(t,s=>{checkAttempt(s,attempt);if(shutdownCompleted!==true||graceful!==true||forcedStop!==false)throw fail('NORMAL_HOST_SHUTDOWN','original graceful shutdown-complete/no forced stop required');if(s.resourcePreparation){if(!s.generation.children.some(row=>equal(row,p)))throw fail('NORMAL_HOST_IDENTITY','shutdown not original owned Host child');}else if(!s.productAck||!equal(s.productAck.childIdentity,p))throw fail('NORMAL_HOST_IDENTITY','shutdown not original ACK child');s.shutdown={attempt:clone(attempt),childIdentity:p,shutdownCompleted,graceful,forcedStop};});},
   stopFailed:failed,
   wrapOriginalSession(session,allocation){if(typeof session?.fromPartition!=='function'||typeof allocation?.trackedSession?.fromPartition!=='function')throw new TypeError('original tracked partition allocator required');return new Proxy(session,{get(target,key){if(key==='fromPartition')return(...args)=>{admission();return allocation.trackedSession.fromPartition(...args);};const v=target[key];return typeof v==='function'?v.bind(target):v;}});},
   wrapOriginalHostStart(start,{runAcceptedStart}={}){if(typeof start!=='function'||(runAcceptedStart!==undefined&&typeof runAcceptedStart!=='function'))throw new TypeError('original start required');return function(...args){const accepted=acceptStart();const original=()=>start.apply(this,args);let result;try{result=runAcceptedStart?runAcceptedStart(accepted,original):original();}catch(error){accepted.unknown(error);throw error;}const complete=value=>{if(runAcceptedStart)accepted.complete();else accepted.unknown();return value;};if(result&&typeof result.then==='function')return Promise.resolve(result).then(complete,error=>{accepted.unknown(error);throw error;});return complete(result);};},
   readPrivateState(){current(t);return clone(state(t));},
  });
 }

 function recoveryReceiptFile(t){return join(root,t.intentId,'FAILED-START-RECOVERY.json');}
 function assertRecoveredActive(a){
  if(a.status!=='FAILED_RECOVERY_CLEARED'||a.normalStopProven!==false||a.forcedStop!==true)throw fail('FAILED_RECOVERY_RECEIPT','cleared failed state required');
  const ref=a.lifecycle?.failedRecovery;if(!ref||ref.path!==recoveryReceiptFile(a.lifecycle))throw fail('FAILED_RECOVERY_RECEIPT','exact original recovery receipt required');
  const receipt=read(fs,ref.path),operation=read(fs,join(root,a.lifecycle.intentId,'FAILED-START-RECOVERY-OPERATION.json'));
  if(operation.contract!=='normal-failed-start-recovery-operation/v1'||receipt.contract!=='normal-failed-start-recovery/v1'||!equal(receipt.attempt,operation.attempt)||!equal(receipt.originalFailure,operation.beforeState.lastFailure)||!equal(receipt.ticket,operation.ticket)||!equal(receipt.generation,operation.generation)||!equal(receipt.snapshot,operation.snapshot)||!equal(receipt.terminal,operation.terminal)||receipt.normalStopProven!==false||receipt.forcedStop!==true||!equal(state(receipt.ticket),operation.beforeState)||!equal(a,operation.afterActive))throw fail('FAILED_RECOVERY_RECEIPT','recovery receipt/state/ACTIVE drift');
  return receipt;
 }
 function writeRecoveryFile(file,value){
  let fd,primary,hasFailure=false;
  try{fd=fs.openSync(file,'wx',0o600);fs.writeFileSync(fd,JSON.stringify(value,null,2)+'\n');fs.fsyncSync(fd);}catch(error){primary=error;hasFailure=true;}
  if(fd!==undefined)try{fs.closeSync(fd);}catch(error){if(hasFailure)retain(primary,error,'failed-recovery-close');else{primary=error;hasFailure=true;}}
  if(hasFailure)throw primary;
 }
 function persistRecoveryStage(file,value){
  if(fs.existsSync(file)){if(!equal(read(fs,file),value))throw fail('FAILED_RECOVERY_STAGE_DRIFT','existing stage differs');return;}
  const pending=file+'.pending-'+randomUUID();
  try {writeRecoveryFile(pending,value);fs.renameSync(pending,file);}
  catch(error){try{error.failedRecoveryPending=pending;}catch{}throw error;}
  if(!equal(read(fs,file),value))throw fail('FAILED_RECOVERY_STAGE_READBACK','stage readback differs');
 }
 const preSpawnPaths=t=>({operationFile:join(root,t.intentId,'PRESPAWN-RECOVERY-OPERATION.json'),receiptFile:join(root,t.intentId,'PRESPAWN-RECOVERY.json')});
 function assertPreSpawnOperation(o){
  const s=o?.beforeState,p=o?.proof;
  if(o?.contract!=='normal-pre-spawn-recovery-operation/v1'||s?.intentId!==o.ticket?.intentId||s?.status!=='retiring-unknown'||s.admissionClosed!==true||s.sealed!==false||s.generation!==null||s.attempt!==null||s.owned?.length!==0||s.starts?.length!==0||s.prepare!==null||s.control!==null||s.productAck!==null||s.shutdown!==null||s.resourcePreparation!==undefined||s.usedControlRequests?.length!==0||p?.contract!=='normal-original-pre-spawn-failure/v1'||!equal(p.ticket,o.ticket)||p.terminal!==true||p.helperSpawned!==false||p.productSpawned!==false||p.helperPid!==null||p.productPid!==null||typeof p.sourceRef!=='string'||!p.sourceRef||p.error?.code!=='ENOENT'||p.error?.syscall!=='spawn pwsh.exe'||p.error?.path!=='pwsh.exe'||!equal(s.lastFailure,{name:p.error.name,code:p.error.code,message:p.error.message}))throw fail('PRESPAWN_RECOVERY_PROOF','only original ENOENT before any helper/product spawn is recoverable');
  const a=o.beforeActive,l=o.originalLock;
  if(a?.status!=='STARTING'||a.lifecycle?.intentId!==o.ticket.intentId||a.lifecycle.lockToken!==o.ticket.lockToken||l?.kind!=='managed-running'||l.token!==o.ticket.lockToken||!equal(o.afterActive,{...a,status:'PRESPAWN_RECOVERY_CLEARED',normalStopProven:false,forcedStop:false,lifecycle:{...a.lifecycle,preSpawnRecovery:{path:preSpawnPaths(o.ticket).receiptFile}}}))throw fail('PRESPAWN_RECOVERY_PROOF','same intent/token failed-start retirement required');
 }
 function assertPreSpawnRecoveryCurrent(){
  trusted();const a=active(),p=preSpawnPaths(a.lifecycle),o=read(fs,p.operationFile),r=read(fs,p.receiptFile);assertPreSpawnOperation(o);
  if(!equal(a,o.afterActive)||!equal(state(o.ticket),o.beforeState)||!equal(r,{contract:'normal-pre-spawn-recovery/v1',ticket:o.ticket,originalFailure:o.beforeState.lastFailure,proof:o.proof,normalStopProven:false,forcedStop:false,productNeverStarted:true,operationFile:p.operationFile}))throw fail('PRESPAWN_RECOVERY_DRIFT','durable original pre-spawn receipt/preimage differs');
  return Object.freeze({recovered:true,productNeverStarted:true,normalStopProven:false,forcedStop:false,receiptFile:p.receiptFile,ticket:clone(o.ticket)});
 }
 function resolvePreSpawnManagedStart({ticket}={}){
  trusted();if(!readOriginalPreSpawnFailure)throw fail('PRESPAWN_RECOVERY_READER','original private spawn-error reader required');
  if(recoveryPending||abandonedPending)throw fail('PRESPAWN_RECOVERY_BUSY','another recovery is active');
  const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if(!uuid.test(ticket?.intentId??'')||!uuid.test(ticket?.lockToken??''))throw fail('PRESPAWN_RECOVERY_TICKET','same original intent/token required');
  const a=active(),s=state(ticket),p=preSpawnPaths(ticket);let o;
  if(fs.existsSync(p.operationFile)){o=read(fs,p.operationFile);assertPreSpawnOperation(o);if(!equal(ticket,o.ticket)||!equal(s,o.beforeState)||(!equal(a,o.beforeActive)&&!equal(a,o.afterActive)))throw fail('PRESPAWN_RECOVERY_DRIFT','same failed preimage required');}
  else{const originalLock=read(fs,lockFile),proof=clone(readOriginalPreSpawnFailure({ticket:clone(ticket),state:clone(s)}));trusted();
   o={contract:'normal-pre-spawn-recovery-operation/v1',ticket:clone(ticket),beforeActive:a,beforeState:s,originalLock,proof,afterActive:{...a,status:'PRESPAWN_RECOVERY_CLEARED',normalStopProven:false,forcedStop:false,lifecycle:{...a.lifecycle,preSpawnRecovery:{path:p.receiptFile}}}};assertPreSpawnOperation(o);
   if(!equal(active(),a)||!equal(state(ticket),s)||!equal(read(fs,lockFile),originalLock))throw fail('PRESPAWN_RECOVERY_DRIFT','pre-spawn proof changed during read');persistRecoveryStage(p.operationFile,o);
  }
  if(fs.existsSync(lockFile)){if(!equal(read(fs,lockFile),o.originalLock))throw fail('PRESPAWN_RECOVERY_LOCK','original token changed');}else if(!equal(a,o.afterActive)||!fs.existsSync(p.receiptFile))throw fail('PRESPAWN_RECOVERY_LOCK','lock missing before committed retirement');
  persistRecoveryStage(p.receiptFile,{contract:'normal-pre-spawn-recovery/v1',ticket:o.ticket,originalFailure:o.beforeState.lastFailure,proof:o.proof,normalStopProven:false,forcedStop:false,productNeverStarted:true,operationFile:p.operationFile});
  trusted();if(!equal(state(ticket),o.beforeState))throw fail('PRESPAWN_RECOVERY_DRIFT','failed state changed before commit');
  const now=active();if(equal(now,o.beforeActive)){const pending=activeEnvironmentFile+'.pre-spawn-pending-'+randomUUID();writeRecoveryFile(pending,o.afterActive);fs.renameSync(pending,activeEnvironmentFile);}else if(!equal(now,o.afterActive))throw fail('PRESPAWN_RECOVERY_DRIFT','ACTIVE changed before commit');
  const result=assertPreSpawnRecoveryCurrent();if(fs.existsSync(lockFile)){if(!equal(read(fs,lockFile),o.originalLock))throw fail('PRESPAWN_RECOVERY_LOCK','unlock requires original token');fs.unlinkSync(lockFile);}return result;
 }
 async function resolveFailedManagedGeneration(request={}) {
  if(request.confirmed!==true)throw fail('FAILED_RECOVERY_CONFIRM_REQUIRED','explicit abnormal-stop/data-risk confirmation required');
  trusted();if(!recovery)throw fail('FAILED_RECOVERY_CAPABILITIES','original Node recovery capability not supplied');
  if(recoveryPending||abandonedPending)throw fail('FAILED_RECOVERY_BUSY','failed-generation recovery already running');
  const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if(!uuid.test(request.ticket?.intentId??'')||!uuid.test(request.ticket?.lockToken??''))throw fail('FAILED_RECOVERY_TICKET','same original opaque UUID ticket required');
  const task=recovery.withStopped(request,async({terminal,snapshot})=>{
   trusted();const t=request.ticket;if(!t||typeof t.intentId!=='string'||typeof t.lockToken!=='string')throw fail('FAILED_RECOVERY_TICKET','same original ticket required');
   const a=active(),s=state(t),operationFile=join(root,t.intentId,'FAILED-START-RECOVERY-OPERATION.json'),receiptFile=recoveryReceiptFile(t);
   if(!equal(s.generation,request.generation)||!equal(s.attempt,request.attempt)||s.status!=='retiring-unknown'||s.admissionClosed!==true||!s.lastFailure||a.lifecycle?.intentId!==t.intentId||a.lifecycle.lockToken!==t.lockToken)throw fail('FAILED_RECOVERY_GENERATION','original failed ticket/generation/attempt required');
   const sorted=rows=>rows.map(row=>({identity:row.identity,exit:row.exit})).sort((x,y)=>id(x.identity).localeCompare(id(y.identity)));
   if(terminal.contract!=='normal-original-failed-terminal/v1'||terminal.activeZero!==true||!terminal.jobIdentity||!terminal.members.length||terminal.helperClose?.code!==0||terminal.helperClose.signal!==null||!['fulfilled','rejected'].includes(terminal.launcherTerminal?.kind)||!equal(sorted(terminal.members),sorted(s.owned))||terminal.members.some(row=>!row.exit?.originalEvent||!Number.isInteger(row.exit.code))||!terminal.members.some(row=>row.exit.code!==0||row.exit.signal!==null))throw fail('FAILED_RECOVERY_TERMINAL','complete retained original exits/Job zero/helper/launcher required');
   if(snapshot.snapshotId!==request.snapshotId||snapshot.consistentStopped!==true||!isAbsolute(snapshot.dataRoot??'')||!isAbsolute(snapshot.shellRoot??'')||!Number.isSafeInteger(snapshot.files)||!Number.isSafeInteger(snapshot.bytes))throw fail('FAILED_RECOVERY_SNAPSHOT','complete original stopped snapshot required');
   let operation;
   if(fs.existsSync(operationFile)) {
    operation=read(fs,operationFile);
    if(operation.contract!=='normal-failed-start-recovery-operation/v1'||!equal(operation.ticket,t)||!equal(operation.generation,request.generation)||!equal(operation.attempt,request.attempt)||!equal(operation.beforeState,s)||!equal(operation.snapshot,snapshot)||!equal(operation.terminal,terminal)||!equal(a,operation.beforeActive)&&!equal(a,operation.afterActive))throw fail('FAILED_RECOVERY_STAGE_DRIFT','retry scope or preimage differs');
   }else{
    const originalLock=read(fs,lockFile);if(originalLock.token!==t.lockToken||originalLock.kind!=='managed-running'||a.status==='FAILED_RECOVERY_CLEARED')throw fail('FAILED_RECOVERY_LOCK','same original lock required');
    const afterActive={...clone(a),status:'FAILED_RECOVERY_CLEARED',normalStopProven:false,forcedStop:true,lifecycle:{...clone(a.lifecycle),failedRecovery:{path:receiptFile,snapshotId:snapshot.snapshotId}}};
    operation={contract:'normal-failed-start-recovery-operation/v1',ticket:clone(t),generation:clone(request.generation),attempt:clone(request.attempt),beforeState:clone(s),beforeActive:clone(a),originalLock:clone(originalLock),snapshot:clone(snapshot),terminal:clone(terminal),afterActive};
    persistRecoveryStage(operationFile,operation);
   }
   if(fs.existsSync(lockFile)){if(!equal(read(fs,lockFile),operation.originalLock))throw fail('FAILED_RECOVERY_LOCK','original lock drift');}
   else if(!equal(a,operation.afterActive)||!fs.existsSync(receiptFile))throw fail('FAILED_RECOVERY_LOCK','missing lock before committed recovery');
   const receipt={contract:'normal-failed-start-recovery/v1',ticket:operation.ticket,generation:operation.generation,attempt:operation.attempt,snapshot:operation.snapshot,terminal:operation.terminal,originalFailure:operation.beforeState.lastFailure,normalStopProven:false,forcedStop:true};
   persistRecoveryStage(receiptFile,receipt);
   const live=active();if(equal(live,operation.beforeActive)){const pending=activeEnvironmentFile+'.failed-recovery-pending-'+randomUUID();writeRecoveryFile(pending,operation.afterActive);fs.renameSync(pending,activeEnvironmentFile);}else if(!equal(live,operation.afterActive))throw fail('FAILED_RECOVERY_ACTIVE_DRIFT','ACTIVE replaced by another generation');
   if(!equal(active(),operation.afterActive)||!equal(state(t),operation.beforeState))throw fail('FAILED_RECOVERY_ACTIVE_READBACK','committed recovery readback differs');
   if(fs.existsSync(lockFile)){if(!equal(read(fs,lockFile),operation.originalLock))throw fail('FAILED_RECOVERY_LOCK','unlock not same token');fs.unlinkSync(lockFile);}
   if(fs.existsSync(lockFile))throw fail('FAILED_RECOVERY_UNLOCK','original lock remains');
   return Object.freeze({recovered:true,normalStopProven:false,forcedStop:true,ticket:clone(t),generation:clone(operation.generation),snapshotId:snapshot.snapshotId,receiptFile});
  });
  recoveryPending=task;try{return await task;}finally{if(recoveryPending===task)recoveryPending=undefined;}
 }

 function abandonedPaths(t){return {operationFile:join(root,t.intentId,'ABANDONED-RECOVERY-OPERATION.json'),receiptFile:join(root,t.intentId,'ABANDONED-RECOVERY.json')};}
 function assertAbandonedActive(a){
  const ref=a.lifecycle?.abandonedRecovery,p=abandonedPaths(a.lifecycle);
  if(a.status!=='ABANDONED_RECOVERY_CLEARED'||a.normalStopProven!==false||ref?.path!==p.receiptFile)throw fail('ABANDONED_RECEIPT','exact abandoned recovery required');
  const o=read(fs,p.operationFile),r=read(fs,p.receiptFile);
  if(a.forcedStop!==r.forcedStop||r.forcedStop!==false&&r.forcedStop!==true)throw fail('ABANDONED_RECEIPT','disposition effect differs receipt');if(r.forcedStop===true){if(o.mode!=='file-fenced-crash-retirement')throw fail('ABANDONED_DISPOSITION','forced main receipt only explicit file-fenced mode');validateDisposition(r.disposition,o.generation,o.attempt);}
  if(o.contract!=='normal-abandoned-recovery-operation/v1'||(o.mode!==undefined&&(o.mode!=='file-fenced-crash-retirement'||r.evidence?.mode!==o.mode||r.evidence?.contract!=='normal-current-file-fenced-data/v1'||r.snapshot?.consistencyKind!=='file-fenced-complete-preimage'||r.snapshot?.consistentStopped!==false))||r.contract!=='normal-abandoned-generation-recovery/v1'||!equal(r,o.receipt)||!equal(a,o.afterActive)||!equal(state(o.ticket),o.beforeState))throw fail('ABANDONED_RECEIPT','durable abandoned receipt/state drift');return o;
 }
 async function resolveAbandonedManagedGeneration(request={}){
  trusted();if(request.mode!==undefined&&request.mode!=='file-fenced-crash-retirement')throw fail('ABANDONED_FENCE_MODE','supported recovery guarantee required');const fileFenced=request.mode==='file-fenced-crash-retirement';if(request.confirmed!==true)throw fail('ABANDONED_CONFIRM_REQUIRED','explicit crash-after data risk confirmation required');
  if(!abandoned)throw fail('ABANDONED_CAPABILITIES','original current stopped-data capability required');
  if(abandonedPending||recoveryPending)throw fail('ABANDONED_BUSY','recovery already accepted');
  const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if(!uuid.test(request.ticket?.intentId??'')||!uuid.test(request.ticket?.lockToken??'')||!uuid.test(request.snapshotId??''))throw fail('ABANDONED_TICKET','exact ticket and snapshot UUID required');
  const task=abandoned.withStopped(request,async({snapshot,evidence,assertStopped})=>{
   const t=request.ticket,p=abandonedPaths(t);await assertStopped();trusted();
   const a=active(),s=state(t);
   if(!equal(s.generation,request.generation)||!equal(s.attempt,request.attempt)||s.status!=='retiring-unknown'||s.admissionClosed!==true||!s.lastFailure||a.lifecycle?.intentId!==t.intentId||a.lifecycle.lockToken!==t.lockToken)throw fail('ABANDONED_GENERATION','original failed generation/attempt required');
   if(evidence.contract!==(fileFenced?'normal-current-file-fenced-data/v1':'normal-current-stopped-data/v1')||(fileFenced&&(evidence.mode!==request.mode||evidence.evidenceKind!=='normal-file-fenced-crash-retirement/v1'||evidence.normalStopProven!==false||evidence.allWritersAbsentProven!==false||snapshot.consistencyKind!=='file-fenced-complete-preimage'||snapshot.normalStopProven!==false))||!equal(evidence.generation,request.generation)||snapshot.snapshotId!==request.snapshotId||snapshot.consistentStopped!==(fileFenced?false:true)||snapshot.dataRoot!==evidence.roots.dataRoot||snapshot.shellRoot!==evidence.roots.shellRoot||!Number.isSafeInteger(snapshot.files)||!Number.isSafeInteger(snapshot.bytes)||snapshot.sqliteRecoveryVerified!==true)throw fail('ABANDONED_SNAPSHOT','verified current stopped raw snapshot required');
   const disposition=readFileFencedDisposition===undefined?undefined:validateDisposition(readFileFencedDisposition({generation:clone(request.generation),attempt:clone(request.attempt)}),request.generation,request.attempt);if(disposition&&!fileFenced)throw fail('ABANDONED_DISPOSITION','disposition only explicit file-fenced mode');
   let operation;
   if(fs.existsSync(p.operationFile)){
    operation=read(fs,p.operationFile);
    if(operation.contract!=='normal-abandoned-recovery-operation/v1'||operation.mode!==request.mode||!equal(operation.ticket,t)||!equal(operation.generation,request.generation)||!equal(operation.attempt,request.attempt)||!equal(operation.beforeState,s)||!equal(operation.snapshot,snapshot)||!equal(operation.receipt.disposition,disposition)||!equal(a,operation.beforeActive)&&!equal(a,operation.afterActive))throw fail('ABANDONED_STAGE_DRIFT','same recovery stage/snapshot/preimage required');
   }else{
    const originalLock=read(fs,lockFile);if(originalLock.token!==t.lockToken||originalLock.kind!=='managed-running'||a.status!=='STARTING')throw fail('ABANDONED_LOCK','original managed-running lock and STARTING required');
    const receipt={contract:'normal-abandoned-generation-recovery/v1',ticket:clone(t),generation:clone(request.generation),attempt:clone(request.attempt),snapshot:clone(snapshot),evidence:clone(evidence),originalFailure:clone(s.lastFailure),normalStopProven:false,forcedStop:!!disposition,terminationKind:disposition?'exact-owned-main-handle-termination':'unobserved-process-disappearance',...(disposition?{disposition}:{}),originalJobTerminal:'unknown',riskAccepted:true};
    const afterActive={...clone(a),status:'ABANDONED_RECOVERY_CLEARED',normalStopProven:false,forcedStop:!!disposition,lifecycle:{...clone(a.lifecycle),abandonedRecovery:{path:p.receiptFile,snapshotId:snapshot.snapshotId}}};
    operation={contract:'normal-abandoned-recovery-operation/v1',...(fileFenced?{mode:request.mode}:{}),ticket:clone(t),generation:clone(request.generation),attempt:clone(request.attempt),beforeState:clone(s),beforeActive:clone(a),originalLock,snapshot:clone(snapshot),receipt,afterActive};
    persistRecoveryStage(p.operationFile,operation);
   }
   await assertStopped();trusted();
   if(!equal(state(t),operation.beforeState))throw fail('ABANDONED_STATE_DRIFT','STATE changed before commit');
   if(fs.existsSync(lockFile)){if(!equal(read(fs,lockFile),operation.originalLock))throw fail('ABANDONED_LOCK','original lock drift');}
   else if(!equal(active(),operation.afterActive)||!fs.existsSync(p.receiptFile))throw fail('ABANDONED_LOCK','missing original lock without receipt');
   persistRecoveryStage(p.receiptFile,operation.receipt);
   const live=active();if(equal(live,operation.beforeActive)){const pending=activeEnvironmentFile+'.abandoned-pending-'+randomUUID();writeRecoveryFile(pending,operation.afterActive);fs.renameSync(pending,activeEnvironmentFile);}else if(!equal(live,operation.afterActive))throw fail('ABANDONED_ACTIVE_DRIFT','ACTIVE changed');
   await assertStopped();trusted();
   if(!equal(active(),operation.afterActive)||!equal(state(t),operation.beforeState))throw fail('ABANDONED_READBACK','abandoned readback drift');
   if(fs.existsSync(lockFile)){if(!equal(read(fs,lockFile),operation.originalLock))throw fail('ABANDONED_LOCK','wrong lock');fs.unlinkSync(lockFile);}
   return Object.freeze({recovered:true,normalStopProven:false,forcedStop:!!disposition,terminationKind:disposition?'exact-owned-main-handle-termination':'unobserved-process-disappearance',originalJobTerminal:'unknown',snapshotId:snapshot.snapshotId,receiptFile:p.receiptFile,...(fileFenced?{mode:request.mode,evidenceKind:evidence.evidenceKind,allWritersAbsentProven:false,snapshotConsistency:'file-fenced-complete-preimage'}:{})});
  });abandonedPending=task;try{return await task;}finally{if(abandonedPending===task)abandonedPending=undefined;}
 }

 function reserveManagedStart(activeRecord){trusted();if(typeof activeRecord?.id!=='string'||!activeRecord.id)throw fail('NORMAL_START_INPUT','original ACTIVE id required');const lease=lock('managed-running');let begun=false,abandonedStart=false,abandonedOperation;
  try{if(fs.existsSync(activeEnvironmentFile)&&active().status!=='NORMAL_EXIT_COMPLETE'){if(active().status==='PRESPAWN_RECOVERY_CLEARED'){assertPreSpawnRecoveryCurrent();}else if(active().status==='ABANDONED_RECOVERY_CLEARED'){abandonedOperation=assertAbandonedActive(active());if(!abandoned)throw fail('ABANDONED_CAPABILITIES','abandoned next start requires current capability');abandoned.assertStoppedFence({...abandonedOperation,snapshotId:abandonedOperation.snapshot.snapshotId});abandonedStart=true;}else{if(active().status!=='FAILED_RECOVERY_CLEARED')throw fail('NORMAL_ACTIVE_UNKNOWN','prior ACTIVE not complete normal exit');assertRecoveredActive(active());if(!recovery)throw fail('FAILED_RECOVERY_CAPABILITIES','cleared failed start requires original capability');recovery.assertStoppedFence();}}const intentId=randomUUID();fs.mkdirSync(join(root,intentId),{mode:0o700});const t=Object.freeze({intentId,lockToken:lease.value.token});write(fs,stateFile(t),{contract:'rph-normal-lifecycle-state/v1',intentId,status:'starting',generation:null,admissionClosed:false,sealed:false,starts:[],owned:[],attempt:null,prepare:null,control:null,usedControlRequests:[],productAck:null,shutdown:null});begun=true;const a={...clone(activeRecord),status:'STARTING',normalStopProven:false,lifecycle:{...t}};if(fs.existsSync(activeEnvironmentFile))replace(fs,activeEnvironmentFile,a);else write(fs,activeEnvironmentFile,a);begun=true;
   const reserved=Object.freeze({...attachOriginalLifecycle(t),finishNormalExit(){current(t);const s=state(t);validateComplete(s);const a=current(t);replace(fs,activeEnvironmentFile,{...a,status:'NORMAL_EXIT_COMPLETE',normalStopProven:true,lifecycle:{...a.lifecycle,normalFacts:clone(s)}});lease.release();return clone(s);}});if(abandonedStart){abandoned.bindOriginalReservedStart(reserved,{...abandonedOperation,snapshotId:abandonedOperation.snapshot.snapshotId});abandonedReserved.add(reserved);}return reserved;
  }catch(error){if(!begun){try{lease.release();}catch(e){secondary(error,e);}}throw error;}
 }
 function validateComplete(s){const unscoped=!!s.resourcePreparation; if(unscoped&&(s.prepare||s.control||s.productAck||!equal(s.resourcePreparation.attempt,s.attempt)))throw fail('NORMAL_EXIT_UNKNOWN','unscoped exit cannot inherit checkpoint/ACK');if(!s.generation||!s.sealed||!s.admissionClosed||!s.attempt||(!unscoped&&(!s.prepare||!s.control||!s.productAck||!equal(s.prepare.attempt,s.attempt)||!equal(s.control.attempt,s.attempt)||!equal(s.productAck.attempt,s.attempt)))||!s.shutdown||!equal(s.shutdown.attempt,s.attempt)||s.starts.some(r=>r.status!=='drained')||s.status!=='retiring'||!s.owned.length||s.owned.some(r=>!r.exit||r.exit.code!==0||r.exit.signal!==null||!r.exit.originalEvent))throw fail('NORMAL_EXIT_UNKNOWN','full original normal exit facts missing');}
 let offline;
 const externalLifecycle=Object.freeze({
  async withExclusiveProductOperation(input,work){const lease=lock('offline-checkpoint');let error;try{offline={lease,input};return await work();}catch(e){error=e;throw e;}finally{offline=undefined;try{lease.release();}catch(e){if(error)retain(error,e,'offline-unlock');else throw e;}}},
  async readNormalExitProof({generation,scope:binding,nativeRevision}){if(!offline)throw fail('NORMAL_EXCLUSIVE_REQUIRED','copy must hold original lifecycle lock');offline.lease.assert();const a=active(),s=a.lifecycle?.normalFacts;validateComplete(s??{});if(a.status!=='NORMAL_EXIT_COMPLETE'||a.normalStopProven!==true||s.resourcePreparation||!equal(s.generation,generation)||!s.prepare.associations.some(r=>equal(r.scope,scope(binding))&&r.nativeRevision===nativeRevision))throw fail('NORMAL_PROOF_SCOPE','normal facts not this exact generation and committed scope');return{contract:'rph-normal-product-exit/v1',generation:clone(generation),scope:scope(binding),nativeRevision,normalStopProven:true,ownedProcessesExited:true,admissionClosed:true,drained:true,sourcesRetired:true,guestsDestroyed:true,forcedStop:false};},
  assertStillOffline({generation}){if(!offline)return false;offline.lease.assert();const a=active();return a.status==='NORMAL_EXIT_COMPLETE'&&a.normalStopProven===true&&equal(a.lifecycle?.normalFacts?.generation,generation);},
 });
 return Object.freeze({reserveManagedStart,attachOriginalLifecycle,externalLifecycle,readFailureResult,lockFile,activeEnvironmentFile,assertPreSpawnRecoveryCurrent,...(readOriginalPreSpawnFailure?{resolvePreSpawnManagedStart}:{}),...(recovery?{resolveFailedManagedGeneration}: {}),...(abandoned?{resolveAbandonedManagedGeneration,ownsAbandonedReservedStart:owner=>abandonedReserved.has(owner)}: {})});
}

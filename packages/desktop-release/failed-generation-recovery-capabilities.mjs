import {AsyncLocalStorage} from 'node:async_hooks';
import {captureOriginalProcessExit} from './original-handle-registration.mjs';
const issued=new WeakSet();
const fail=(code,message)=>Object.assign(new Error(message),{code});
/** Construct only beside the original newly-created job. No generic event/JSON proof input. */
export function createOriginalFailedGenerationRecoveryCapabilities({job,launcherCompletion,dataRecovery,withDataStopped,roots,assertTrustedOwner}) {
 if(!job||typeof job.subscribe!=='function'||!job.helper||typeof job.helper.once!=='function'||!launcherCompletion?.then||typeof dataRecovery?.readVerifiedSnapshot!=='function'||typeof withDataStopped!=='function'||typeof assertTrustedOwner!=='function')throw new TypeError('original Job/helper/completion/recovery capabilities required');
 const rows=new Map(),stoppedActions=new AsyncLocalStorage();let zero=false,unknown,helperClose,launcherTerminal;
 const trusted=()=>{if(assertTrustedOwner()!==true)throw fail('FAILED_RECOVERY_OWNER','original recovery owner retired');};
 job.subscribe(event=>{
  if(event.jobIdentity!==job.jobIdentity){unknown=fail('FAILED_RECOVERY_JOB','wrong original Job event');return;}
  if(event.type==='observer-error'){unknown=event.error;return;}
  if(event.type==='new-process'){
   if(zero||rows.has(event.identity?.pid)||event.originalHandle?.pid!==event.identity?.pid){unknown=fail('FAILED_RECOVERY_MEMBER','ambiguous or late original member');return;}
   const observation=captureOriginalProcessExit(event.originalHandle),row={identity:structuredClone(event.identity),observation};rows.set(event.identity.pid,row);
  }else if(event.type==='active-process-zero')zero=true;
 });
 job.helper.once('close',(code,signal)=>{helperClose={code,signal:signal??null};});
 void Promise.resolve(launcherCompletion).then(value=>{launcherTerminal={kind:'fulfilled',value};},error=>{launcherTerminal={kind:'rejected',error};});
 const read=()=>{
  trusted();if(unknown)throw unknown;
  if(!zero||!helperClose||helperClose.code!==0||helperClose.signal!==null||!launcherTerminal||!rows.size)throw fail('FAILED_RECOVERY_TERMINAL_PENDING','original Jobzero/helper/launcher terminal missing');
  const members=[...rows.values()].map(row=>{const exit=row.observation.readOriginalExit();if(!exit||!Number.isInteger(exit[0]))throw fail('FAILED_RECOVERY_EXIT_PENDING','retained original exit missing');return{identity:structuredClone(row.identity),exit:{code:exit[0],signal:exit[1]??null,originalEvent:true}};});
  return {contract:'normal-original-failed-terminal/v1',jobIdentity:job.jobIdentity,activeZero:true,members,helperClose:structuredClone(helperClose),launcherTerminal:{kind:launcherTerminal.kind,...(launcherTerminal.error?{error:{name:launcherTerminal.error.name,code:launcherTerminal.error.code??null,message:launcherTerminal.error.message}}:{})}};
 };
 const capability=Object.freeze({assertStoppedFence(){trusted();read();if(stoppedActions.getStore()?.active!==true)throw fail('FAILED_RECOVERY_STOPPED_FENCE','new start from failed recovery requires the original stopped exclusive fence');return true;},async withStopped(request,action){trusted();read();return withDataStopped({dataRoot:roots.dataRoot,shellRoot:roots.shellRoot,operation:'resolve-failed-generation'},async()=>{trusted();const terminal=read();const snapshot=structuredClone(await dataRecovery.readVerifiedSnapshot({snapshotId:request.snapshotId}));trusted();read();if(snapshot.dataRoot!==roots.dataRoot||snapshot.shellRoot!==roots.shellRoot||snapshot.snapshotId!==request.snapshotId||snapshot.consistentStopped!==true)throw fail('FAILED_RECOVERY_SNAPSHOT','original snapshot scope mismatch');const execution={active:true};return stoppedActions.run(execution,async()=>{try{return await action({terminal,snapshot});}finally{execution.active=false;}});});}});
 issued.add(capability);return capability;
}
export function assertOriginalFailedRecoveryCapabilities(capability){if(!issued.has(capability))throw fail('FAILED_RECOVERY_CAPABILITIES','only original Node-issued recovery capability accepted');return capability;}

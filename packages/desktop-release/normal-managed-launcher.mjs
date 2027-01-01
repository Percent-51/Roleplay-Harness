import {createNormalLifecycleCheckpointAuthority} from './normal-lifecycle-authority.mjs';
import {createLifecycleJobPrivateTransport} from './private-job-transport-v2.mjs';
import {createOriginalJobPrivateTransport} from './private-job-transport.mjs';
import {writeFileSync,mkdirSync} from 'node:fs';
import {join} from 'node:path';

/** Node-owner-only recovery; the reader must hold the original OS spawn failure, not a JSON grant. */
export function recoverOriginalPreSpawnFailure({lifecycleRoot,activeEnvironmentFile,assertTrustedOwner,readOriginalPreSpawnFailure,ticket}) {
 const authority=createNormalLifecycleCheckpointAuthority({lifecycleRoot,activeEnvironmentFile,assertTrustedOwner,readOriginalPreSpawnFailure});
 const receipt=authority.resolvePreSpawnManagedStart({ticket});
 return Object.freeze({receipt,assertCurrent:()=>authority.assertPreSpawnRecoveryCurrent()});
}

/** Original suspended-main Job launcher; keep failed/abandoned recovery authority and handover intact. */
export async function launchOriginalNormalProduct({lifecycleRoot,activeEnvironmentFile,activeRecord,install,assertTrustedOwner,originalWindowsJob,subscribeOwnedJob,acceptCommittedGeneration,normalRoots,originalRecoveryAuthority,afterOriginalRecoveryReserve}){
 if(normalRoots!==undefined&&!originalRecoveryAuthority){mkdirSync(normalRoots.browserStorageRoot,{recursive:true});mkdirSync(normalRoots.registryRoot,{recursive:true});}
 const authority=originalRecoveryAuthority??createNormalLifecycleCheckpointAuthority({lifecycleRoot,activeEnvironmentFile,assertTrustedOwner});
 const owner=authority.reserveManagedStart(activeRecord);let job;
 try{
  if(originalRecoveryAuthority&&afterOriginalRecoveryReserve)await afterOriginalRecoveryReserve(owner);
  if(normalRoots!==undefined&&originalRecoveryAuthority){mkdirSync(normalRoots.browserStorageRoot,{recursive:true});mkdirSync(normalRoots.registryRoot,{recursive:true});}
  const intent={contract:'rph-normal-launch-intent/v1',lifecycleRoot,activeEnvironmentFile,ticket:owner.ticket};
  const intentFile=join(lifecycleRoot,owner.ticket.intentId,'MAIN-INTENT.json');writeFileSync(intentFile,JSON.stringify(intent)+'\n',{flag:'wx',mode:0o600});
  job=await originalWindowsJob.createSuspendedOwnedProduct({executable:install.executable,cwd:install.directory,arguments:install.arguments,environment:{...install.environment,RPH_NORMAL_LIFECYCLE_INTENT:intentFile},killOnClose:false});
  const channel=subscribeOwnedJob(job);channel.bindOwner(owner);
  const mainIdentity=channel.registerLauncherProcess(job.main);
  const generation={productId:activeRecord.id,main:mainIdentity,children:[]};owner.bindGeneration(generation);
  const privateTransport=normalRoots===undefined?await createOriginalJobPrivateTransport(channel):await createLifecycleJobPrivateTransport({owner,channel,generation,roots:normalRoots});
  writeFileSync(intentFile,JSON.stringify({...intent,...(normalRoots===undefined?{}:{generation,roots:normalRoots}),privateTransport:{address:privateTransport.address,capability:privateTransport.capability,...(normalRoots===undefined?{}:{protocol:'rph-private-lifecycle/v2'})}})+'\n');
  await acceptCommittedGeneration({owner,generation,channel,privateTransport});
  await job.resumeOriginalMain();
  const completion=(async()=>{await channel.waitOriginalCompletion();await channel.closeProcessAdmissionAndDrain();owner.sealOriginalOwnedProcessSet({identities:channel.readOriginalSet(),assertComplete:()=>channel.assertCompleteOwnedProcessSet()});const facts=owner.finishNormalExit();await privateTransport.close();return facts;})();
  completion.catch(error=>owner.stopFailed(error));
  return Object.freeze({owner,job,channel,completion,externalLifecycle:authority.externalLifecycle,readFailureResult:authority.readFailureResult});
 }catch(error){owner.stopFailed(error);throw error;}
}

const fail=(code,message)=>Object.assign(new Error(message),{code});
/** Node-only explicit capability supplier. No global/JSON fallback and no proof synthesis. */
export function createOriginalNativeLifecycleBindings({checkpointMain,channel,readOriginalJobIdentity,assertTrustedOwner}={}){
 if(!checkpointMain||typeof checkpointMain.beforeProductStop!=='function'||typeof checkpointMain.readCommittedAssociations!=='function'||typeof checkpointMain.partitions?.trackedSession?.fromPartition!=='function')throw fail('NORMAL_NATIVE_SCALAR_UNCONNECTED','same original Store/main/tracked Session capability required');
 if(!channel||['acceptOwnedStart','drainOriginalRegistrations','closeProcessAdmissionAndDrain','assertCompleteOwnedProcessSet'].some(k=>typeof channel[k]!=='function')||typeof readOriginalJobIdentity!=='function'||typeof assertTrustedOwner!=='function')throw fail('NORMAL_PRIVATE_JOB_UNCONNECTED','same-generation original Job channel and trusted owner required');
 return Object.freeze({assertTrustedOwner,readOriginalJobIdentity,
  connectCheckpoint({owner}){if(assertTrustedOwner(owner)!==true)throw fail('NORMAL_OWNER_REJECTED','original private lifecycle owner rejected');return Object.freeze({partitions:checkpointMain.partitions,beforeProductStop:()=>checkpointMain.beforeProductStop(),readCommittedAssociations:async()=>{if(assertTrustedOwner(owner)!==true)throw fail('NORMAL_OWNER_REJECTED','original private lifecycle owner rejected');const result=await checkpointMain.readCommittedAssociations(owner);if(assertTrustedOwner(owner)!==true)throw fail('NORMAL_OWNER_REJECTED','original private lifecycle owner rejected');return result;}});},
  acceptOwnedStart:input=>channel.acceptOwnedStart(input),
  drainOriginalRegistrations:input=>channel.drainOriginalRegistrations(input),closeProcessAdmissionAndDrain:input=>channel.closeProcessAdmissionAndDrain(input),assertCompleteOwnedProcessSet:input=>channel.assertCompleteOwnedProcessSet(input)});
}
export function installRphOriginalNativeLifecycleBindings({installOriginalNormalLifecycleUsage,checkpointMain,channel,readOriginalJobIdentity,assertTrustedOwner}={}){
 if(typeof installOriginalNormalLifecycleUsage!=='function')throw new TypeError('original private main lifecycle installer required');const usage=createOriginalNativeLifecycleBindings({checkpointMain,channel,readOriginalJobIdentity,assertTrustedOwner});installOriginalNormalLifecycleUsage(usage);return usage;
}

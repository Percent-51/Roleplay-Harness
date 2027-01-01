import {isDeepStrictEqual} from 'node:util';
const fail=(code,message)=>Object.assign(new Error(message),{code});
const trueSync=(read,code)=>{const value=read();if(value?.then){void Promise.resolve(value).catch(()=>{});throw fail(code,'original synchronous owner witness required');}if(value!==true)throw fail(code,'original private owner rejected');};
/** Original Node owner port. No renderer/global setter and no revision/proof synthesis. */
export function createDeferredOriginalNormalCheckpoint({lifecycleOwner,generation,externalLifecycle,partitions,assertLifecycleOwner,drainOriginalNativeResources}){
 if(!lifecycleOwner||!generation||typeof partitions?.trackedSession?.fromPartition!=='function'||typeof assertLifecycleOwner!=='function')throw new TypeError('same original lifecycle generation and tracked Session required');
 const expected=structuredClone(generation);let realmRecord,primary,candidate,pending,connected,closing=false,lastFailure,nativeStopCompleted=false,unscopedPreparation,stopPending;const realmCreations=[];
 const owned=()=>{trueSync(()=>assertLifecycleOwner(lifecycleOwner,expected),'NORMAL_OWNER_REJECTED');const actual=lifecycleOwner.readPrivateState().generation;if(actual?.productId!==expected.productId||!isDeepStrictEqual(actual.main,expected.main))throw fail('NORMAL_GENERATION','early original creation generation changed');};
 owned();
 const fenceRealm=realm=>{if(typeof realm?.closeProductAdmission!=='function')throw fail('NORMAL_REALM_ADMISSION_UNCONNECTED','actual Realm synchronous admission fence missing');realm.closeProductAdmission();};
 const closeAdmission=()=>{owned();closing=true;if(realmRecord)fenceRealm(realmRecord.realm);for(const row of realmCreations)if(row.integration)fenceRealm(row.integration.realm);};
 const activeOwners=()=>{owned();if(!realmRecord||!primary||realmRecord.primaryOwner()!==primary)throw fail('NORMAL_PRIMARY_RETIRED','original primary identity no longer current');};
 const assertCandidateIssuer=()=>trueSync(()=>candidate.assertOriginalNativeIssuer({lifecycleOwner,generation:candidate.generation,realm:realmRecord.realm,primaryOwner:primary,nativeInstance:candidate.nativeInstance}),'NORMAL_NATIVE_ISSUER');
 const assertConnectedIssuer=()=>{activeOwners();if(!nativeStopCompleted)assertCandidateIssuer();};
 const sameCandidate=input=>candidate&&['lifecycleOwner','realm','primaryOwner','nativeInstance','assertOriginalNativeIssuer','connectScopedBindings'].every(k=>input[k]===candidate[k])&&input.instanceId===candidate.instanceId&&isDeepStrictEqual(input.generation,candidate.generation)&&isDeepStrictEqual(input.mainOptions,candidate.mainOptions);
 function attachRealm({realm,instanceId,primaryOwner}){owned();if(closing)throw fail('NORMAL_CHECKPOINT_CLOSING','new Realm binding closed');if(!realm||typeof instanceId!=='string'||!instanceId||typeof primaryOwner!=='function')throw new TypeError('original actual Realm and primary accessor required');if(realmRecord){if(realmRecord.realm===realm&&realmRecord.instanceId===instanceId&&realmRecord.primaryOwner===primaryOwner)return;throw fail('NORMAL_REALM_DUPLICATE','another Realm cannot replace the early channel');}realmRecord={realm,instanceId,primaryOwner};}
 function originalPrimaryAvailable(owner){owned();if(closing)throw fail('NORMAL_CHECKPOINT_CLOSING','new primary binding closed');if(!realmRecord||!owner||realmRecord.primaryOwner()!==owner)throw fail('NORMAL_PRIMARY_REJECTED','actual original primary witness missing');if(primary&&primary!==owner)throw fail('NORMAL_PRIMARY_DUPLICATE','new primary cannot inherit the old native capability');primary=owner;}
 function bindNative(input){
  activeOwners();if(!input||input.lifecycleOwner!==lifecycleOwner||input.realm!==realmRecord.realm||input.instanceId!==realmRecord.instanceId||input.primaryOwner!==primary||!isDeepStrictEqual(input.generation,lifecycleOwner.readPrivateState().generation)||typeof input.nativeInstance?.attachMain!=='function'||typeof input.assertOriginalNativeIssuer!=='function'||typeof input.connectScopedBindings!=='function'||!input.mainOptions)throw fail('NORMAL_LATE_BINDING','complete same-generation original NativeStore/Realm/private issuer required');
  if(candidate&&!sameCandidate(input))throw fail('NORMAL_NATIVE_REPLACEMENT','another original Store/issuer cannot replace this accepted binding');
  if(connected){assertConnectedIssuer();if(input.retry===true)throw fail('NORMAL_NATIVE_ALREADY_BOUND','successful original binding is not a retry');return Promise.resolve(connected);}
  if(pending)return pending;
  if(lastFailure&&input.retry!==true)throw lastFailure;
  if(closing&&!(candidate&&sameCandidate(input)&&input.retry===true))throw fail('NORMAL_CHECKPOINT_CLOSING','new native binding admission closed');
  trueSync(()=>input.assertOriginalNativeIssuer({lifecycleOwner,generation:input.generation,realm:realmRecord.realm,primaryOwner:primary,nativeInstance:input.nativeInstance}),'NORMAL_NATIVE_ISSUER');
  if(!candidate)candidate={...input,generation:structuredClone(input.generation),mainOptions:structuredClone(input.mainOptions)};
  const task=Promise.resolve().then(async()=>{
   activeOwners();trueSync(()=>candidate.assertOriginalNativeIssuer({lifecycleOwner,generation:candidate.generation,realm:realmRecord.realm,primaryOwner:primary,nativeInstance:candidate.nativeInstance}),'NORMAL_NATIVE_ISSUER');
   const selected=await candidate.nativeInstance.attachMain({...candidate.mainOptions,realm:realmRecord.realm,instanceId:realmRecord.instanceId,partitions,externalLifecycle,generation:candidate.generation,primaryOwner:realmRecord.primaryOwner});
   activeOwners();assertCandidateIssuer();
   const scoped=await candidate.connectScopedBindings({checkpointMain:selected,lifecycleOwner,primaryOwner:primary,generation:candidate.generation,realm:realmRecord.realm});
   activeOwners();assertCandidateIssuer();if(!scoped||typeof scoped.beforeProductStop!=='function'||typeof scoped.readCommittedAssociations!=='function'||scoped.partitions!==partitions)throw fail('NORMAL_LATE_SCOPED_BINDING','actual same-partition scoped original checkpoint required');
   connected=scoped;lastFailure=undefined;return scoped;
  });
  pending=task;task.then(()=>{if(pending===task)pending=undefined;},error=>{lastFailure=error;if(pending===task)pending=undefined;});return task;
 }
 async function requireConnected({close=false}={}){owned();if(close)closeAdmission();const admitted=pending;if(admitted)await admitted;if(lastFailure)throw lastFailure;if(!connected)throw fail('NORMAL_NATIVE_SCALAR_UNCONNECTED','original late native binding has not been supplied');assertConnectedIssuer();return connected;}
 const checkpoint=Object.freeze({  createOriginalBrowserStorageIntegration(createIntegration,input){
   owned();if(closing)throw fail('NORMAL_CHECKPOINT_CLOSING','new original Realm creation closed');
   if(typeof createIntegration!=='function')throw new TypeError('original integration constructor required');
   const row={};realmCreations.push(row);
   const task=Promise.resolve().then(()=>createIntegration(input)).then(integration=>{row.integration=integration;if(closing)fenceRealm(integration?.realm);return integration;});row.pending=task;
   task.then(()=>{},error=>{row.error=error;});return task;
  },
partitions,attachRealm,originalPrimaryAvailable,assertManagedAdmission(){owned();if(closing)throw fail('NORMAL_CHECKPOINT_CLOSING','new Session/Host admission closed');lifecycleOwner.assertManagedAdmission();},
  async beforeProductStop(){if(typeof drainOriginalNativeResources!=='function'){const scoped=await requireConnected({close:true});const result=await scoped.beforeProductStop();activeOwners();nativeStopCompleted=true;return result;}closeAdmission();if(stopPending)return stopPending;const task=(async()=>{const admitted=pending;if(admitted){try{await admitted;}catch(error){lastFailure=error;}}owned();if(connected){const rows=await connected.readCommittedAssociations();owned();if(rows.length){const result=await connected.beforeProductStop();activeOwners();nativeStopCompleted=true;return result;}}await Promise.allSettled(realmCreations.map(row=>row.pending));owned();
 const browserRows=[];for(const row of realmCreations){if(row.error)throw row.error;if(!row.integration||typeof row.integration.beforeProductStop!=='function')throw fail('NORMAL_REALM_DRAIN_UNCONNECTED','accepted original Realm has no retained owner');browserRows.push(await row.integration.beforeProductStop());}
 if(!realmCreations.length && realmRecord) {if(typeof realmRecord.realm.prepareProductStop!=='function')throw fail('NORMAL_REALM_DRAIN_UNCONNECTED','original published Realm has no stop owner');browserRows.push(await realmRecord.realm.prepareProductStop());}
 const browser={contract:'normal-original-browser-drain/v1',admissionClosed:true,acceptedIntegrations:realmCreations.length,
 ...Object.fromEntries(['acceptedRegistrations','retiredSources','acceptedLeases','releasedLeases','acceptedGuests','destroyedGuests'].map(key=>[key,browserRows.reduce((sum,row)=>sum+row[key],0)])),failures:browserRows.flatMap(row=>row.failures)};
 for(const row of browserRows){if(row?.contract!==browser.contract||row.admissionClosed!==true||row.acceptedRegistrations!==row.retiredSources||row.acceptedLeases!==row.releasedLeases||row.acceptedGuests!==row.destroyedGuests)throw fail('NORMAL_BROWSER_DRAIN','original browser owner is not terminal');}
 const native=await drainOriginalNativeResources();owned();const allocation=await partitions.closeAdmissionAndDrain();owned();if(native.contract!=='normal-original-native-drain/v1'||native.admissionClosed!==true||native.accepted!==native.retired||!isDeepStrictEqual(native.generation.main,expected.main)||native.generation.productId!==expected.productId||allocation.contract!=='normal-original-partition-drain/v1'||allocation.admissionClosed!==true||allocation.accepted!==allocation.flushed)throw fail('NORMAL_RESOURCE_DRAIN','original owned resources not terminal');unscopedPreparation=Object.freeze({contract:'normal-unscoped-resources-prepared/v1',generation:structuredClone(expected),native,allocation,browser});return unscopedPreparation;})();stopPending=task;try{return await task;}finally{if(stopPending===task)stopPending=undefined;}},
  async readCommittedAssociations(){if(unscopedPreparation)throw fail('NORMAL_UNSCOPED_NO_REVISION','unscoped exit has no native association proof');const scoped=await requireConnected();assertConnectedIssuer();const rows=await scoped.readCommittedAssociations();assertConnectedIssuer();return rows;},
  closeAdmissionAndDrain:()=>{if(typeof drainOriginalNativeResources!=='function')return requireConnected({close:true});closeAdmission();return Promise.resolve();},
  readPrivateBindingState:()=>Object.freeze({realmPublished:!!realmRecord,primaryPublished:!!primary,pending:!!pending,bound:!!connected,closing,lastFailure,actualWindows:false})});
 return Object.freeze({checkpoint,bindingPort:Object.freeze({bindNative})});
}

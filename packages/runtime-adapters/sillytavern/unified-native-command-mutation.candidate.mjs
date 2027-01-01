export const ST_NATIVE_COMMAND_MUTATION_REVISION = 'native-original-command-mutations-r1';
const fail = message => { throw Object.assign(new Error(message), { code: 'ST_UNIFIED_SOURCE_DRIFT' }); };
function once(source, before, after) {
  if (typeof source !== 'string' || source.split(before).length !== 2) fail('Fixed native command mutation anchor missing or repeated');
  return source.replace(before, after);
}

export function projectStNativeCommandMutationChatSourceCandidate(source) {
  if (!source?.includes('reconcileOriginalMutation') || source.includes('reconcileCurrentNativeMutation')) fail('Command mutation requires the frozen editor observer');
  return once(source, '    reconcileOriginalMutation(event) {', `    reconcileCurrentNativeMutation() {
        return worldRuntimeNativeDirectGate?.reconcileCurrentNativeMutation();
    },
    reconcileOriginalMutation(event) {`);
}

export function projectStNativeCommandMutationScriptSourceCandidate(source) {
  if (!source?.includes('worldRuntimeDeleteEvent = null') || source.includes('worldRuntimeCurrentViewTask')) fail('Command mutation requires the frozen complete native deleteMessage');
  return once(source,
    '    if (worldRuntimeDeleteEvent) await worldRuntimeWorkEvents.reconcileOriginalMutation(worldRuntimeDeleteEvent);',
    `    if (worldRuntimeDeleteEvent) await worldRuntimeWorkEvents.reconcileOriginalMutation(worldRuntimeDeleteEvent);
    else {
        const worldRuntimeCurrentViewTask = worldRuntimeWorkEvents.reconcileCurrentNativeMutation();
        if (worldRuntimeCurrentViewTask) await worldRuntimeCurrentViewTask;
    }`);
}

export function projectStNativeCommandMutationGateSourceCandidate(source) {
  if (!source?.includes('native-original-message-editor-r1') || source.includes(ST_NATIVE_COMMAND_MUTATION_REVISION)) fail('Command mutation requires the frozen editor gate');
  let projected = once(source, 'native-original-message-editor-r1', ST_NATIVE_COMMAND_MUTATION_REVISION);
  projected = once(projected, 'onNativeEditSettled=null,\n  uuid=', 'onNativeEditSettled=null,hasNativeSelection=null,\n  uuid=');
  return once(projected, '    reconcileOriginalMutation(event){', `    reconcileCurrentNativeMutation(){
      if(!hasNativeSelection?.())return;
      return onNativeEditSettled?.();
    },
    reconcileOriginalMutation(event){`);
}

export function projectStNativeCommandMutationPresentationSourceCandidate(source) {
  if (!source?.includes('async reconcileNativeSelection()') || source.includes('hasNativeSelection()')) fail('Command mutation requires the frozen original presentation selection');
  return once(source, '    async reconcileNativeSelection(){', '    hasNativeSelection(){return presentation!==null;},\n    async reconcileNativeSelection(){');
}

export function projectStNativeCommandMutationBootstrapSourceCandidate(source) {
  if (!source?.includes('onNativeEditSettled:()=>renderer.reconcileNativeSelection()') || source.includes('hasNativeSelection:')) fail('Command mutation requires the single frozen editor bootstrap');
  return once(source, 'onNativeEditSettled:()=>renderer.reconcileNativeSelection(),onError:',
    'onNativeEditSettled:()=>renderer.reconcileNativeSelection(),hasNativeSelection:()=>renderer.hasNativeSelection(),onError:');
}

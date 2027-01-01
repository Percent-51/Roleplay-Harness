import {createStUnifiedHostCandidate} from './unified-host-candidate.mjs';
import {createFixedNativeAdapter,validateNativeContentOptions} from './fixed-native-adapter.mjs';
export {ST_NATIVE_CONTENT_EXECUTION_REVISION} from './unified-native-image-zoom.candidate.mjs';

/** Normal uses immutable fixed execution bytes; absence retains the old dev factory. */
export async function createStUnifiedNativeContentAdapterCandidate(options){
  await validateNativeContentOptions(options);
  if(options.fixedExecutionSource!==undefined){
    return createFixedNativeAdapter(options);
  }
  const {executionServiceFactory,groupResume}=await createStUnifiedNativeContentExecutionFactoryCandidate(options);
  return createStUnifiedHostCandidate({nativeOptions:groupResume?{...options,groupResume}:options,executionServiceFactory,unifiedPlayEnabled:true,forkEnabled:!groupResume});
}
/** Build-time supplier reuses the complete cumulative factory without a native lease. */
export async function createStUnifiedNativeContentExecutionFactoryCandidate(options){
  const distributionRoot=await validateNativeContentOptions(options);
  if(options.helperEventStop?.enabled===true){
    const {legacyHelperUnavailable}=await import('./helper-compiled-service.mjs');
    throw legacyHelperUnavailable();
  }
  const {createSt119NativeContentCommandMutationExecutionServiceFactoryCandidate:createContentFactory}=await import('./unified-native-command-mutation-service.candidate.mjs');
  const {createNativeContentBase}=await import('./native-content-base.mjs');
  async function wrapQuickReply(factory,readStock){
    const {wrapSt119ManualQuickReplyExecutionFactoryCandidate}=await import('./unified-native-quick-reply-service.candidate.mjs');
    return wrapSt119ManualQuickReplyExecutionFactoryCandidate(factory,{
      quickReplySetSource:await readStock('scripts/extensions/quick-reply/src/QuickReplySet.js'),
      quickReplyIndexSource:await readStock('scripts/extensions/quick-reply/index.js')});
  }
  let {factory,group}=await createNativeContentBase(options,distributionRoot,createContentFactory,{wrapQuickReply});
  if(group)factory=group.wrap(factory);
  return {executionServiceFactory:factory,groupResume:group?.groupResume};
}

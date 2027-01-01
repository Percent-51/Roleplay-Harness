// SPDX-License-Identifier: AGPL-3.0
import path from 'node:path';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';

// Common native projections, before extension supply or group wrapping.
export async function createNativeContentBase(options, distributionRoot, createContentFactory, { helperIntegration = null, wrapQuickReply } = {}) {
  const {projectStNativeCommandOutcomeScriptSourceCandidate}=await import('./unified-native-command-outcome.candidate.mjs');
  const {wrapStNativeCommandOutcomeExecutionServiceFactoryCandidate}=await import('./unified-native-command-outcome-service.candidate.mjs');
  const {projectSt119NativeRowIdentitySourceCandidate}=await import('./unified-native-row-identity.candidate.mjs');
  const {projectStNativeImageZoomModuleSourcesCandidate}=await import('./unified-native-image-zoom.candidate.mjs');
  const {projectStNativeCommandCancelModuleSourcesCandidate}=await import('./unified-native-command-cancel.candidate.mjs');
  const {projectStDeferredRegenerationScript,projectStDeferredPlayerSlash}=await import('./native-command-settlement.mjs');
  const {projectUnconfiguredHordeStartup}=await import('./native-api-startup.mjs');
  const {createStGroupProductComposition}=await import('./group-composition.mjs');
  const {buildStNativeContentBootstrapCandidate}=await import('./unified-native-content-service.candidate.mjs');
  const readStock=name=>readFile(path.join(distributionRoot,'public',name),'utf8');
  const readLocal=name=>readFile(new URL('./'+name,import.meta.url),'utf8');
  const names=['unified-browser-runtime','unified-play','unified-native-binding','unified-save-verifier','unified-rpc','unified-work-renderer','message-identity','group-product-cumulative-identity','helper-write-settlement','unified-message-actions','unified-native-fork'];
  const moduleSources=Object.fromEntries(await Promise.all(names.map(async name=>[name+'.mjs',await readLocal(name+'.mjs')])));
  for(const name of ['unified-native-content-portal','unified-native-content-assets','unified-native-direct-action-gate','unified-native-content-presentation'])moduleSources[name+'.mjs']=await readLocal(name+'.candidate.mjs');
  if(options.quickReply?.enabled===true){
    moduleSources['unified-native-quick-reply-player.mjs']=(await readLocal('unified-native-quick-reply-player.candidate.mjs')).replace("'./unified-native-quick-reply.candidate.mjs'","'./unified-native-quick-reply.mjs'");
    moduleSources['unified-native-quick-reply.mjs']=await readLocal('unified-native-quick-reply.candidate.mjs');
  }
  const group=await createStGroupProductComposition(options,{readStock,moduleBaseUrl:import.meta.url});
  let scriptSource=projectSt119NativeRowIdentitySourceCandidate(await readStock('script.js'));
  scriptSource=projectUnconfiguredHordeStartup(projectStDeferredRegenerationScript(projectStNativeCommandOutcomeScriptSourceCandidate(scriptSource)));
  // Existing Helper display compatibility is still opt-in on its original flags.
  if(options.helperMarkdown?.enabled===true) {
    const {projectSt119HelperMarkdownSourceCandidate}=await import('./unified-native-helper-markdown.candidate.mjs');
    scriptSource=projectSt119HelperMarkdownSourceCandidate(scriptSource);
  }
  if(options.helperEntities?.enabled===true) {
    const {projectSt119HelperEntitySourceCandidate}=await import('./unified-native-helper-entities.candidate.mjs');
    scriptSource=projectSt119HelperEntitySourceCandidate(scriptSource);
  }
  let factory=createContentFactory({indexHtml:await readStock('index.html'),scriptSource,
    chatSource:await readStock('scripts/chats.js'),reasoningSource:await readStock('scripts/reasoning.js'),openaiSource:await readStock('scripts/openai.js'),
    captionSource:options.caption?.enabled===true?await readStock('scripts/extensions/caption/index.js'):null,
    documentModuleSource:await readLocal('unified-execution-document.mjs'),nativeContent:options.nativeContent,caption:options.caption,memory:options.memory,
    htmlParser:createRequire(path.join(distributionRoot,'package.json'))('parse5'),
    unifiedRuntime:{moduleSources:projectStNativeImageZoomModuleSourcesCandidate(projectStNativeCommandCancelModuleSourcesCandidate(moduleSources)),
      bootstrapSource:buildStNativeContentBootstrapCandidate({quickReply:options.quickReply?.enabled===true,helperIntegration,messageActions:true,nativeFork:!group}),
      nativeBridgeSource:await readLocal('unified-native-bridge.mjs'),nativeBridgeIsUnified:true,helperIntegration,
      ...(group&&{extendCloseBridge:group.extendCloseBridge})},...(options.serviceFactory&&{serviceFactory:options.serviceFactory})});
  factory=wrapStNativeCommandOutcomeExecutionServiceFactoryCandidate(factory,projectStDeferredPlayerSlash(await readStock('scripts/slash-commands.js')));
  if(options.quickReply?.enabled===true)factory=await wrapQuickReply(factory,readStock);
  return { factory, group };
}

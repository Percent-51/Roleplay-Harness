import { projectStOpenAiSseErrorCandidate } from './openai-sse-error-projection.candidate.mjs';
import {createSt119ExecutionServiceFactory} from './unified-service-candidate.mjs';
import {createSt119CaptionExecutionServiceFactory} from './unified-caption-service.candidate.mjs';
import {projectSt119ChatWorkSource} from './unified-work-event-projection.mjs';
import {addStCaptionErrorCapture} from './unified-caption-projection.candidate.mjs';
import {projectStNativeDirectEventSourceCandidate} from './unified-native-direct-event-projection.candidate.mjs';
import {projectStNativeContentSnapshotSourcesCandidate} from './unified-native-content-snapshot-projection.candidate.mjs';
import {projectStNativeHiddenPromptPreviewSourceCandidate} from './unified-native-hidden-prompt-preview.candidate.mjs';

export const ST_NATIVE_CONTENT_EXECUTION_REVISION='native-content-execution-r1';
const fail=message=>Object.assign(new Error(message),{code:'ST_PLAY_BINDING_REQUIRED'});
const required={
  'unified-native-content-portal.mjs':'createSt119NativeContentPortalCandidate',
  'unified-native-content-assets.mjs':'withStNativeContentIconAssetsCandidate',
  'unified-native-direct-action-gate.mjs':'createStNativeDirectActionGateCandidate',
  'unified-native-content-presentation.mjs':'createStNativeContentPresentationRendererCandidate',
};
export function buildStNativeContentBootstrapCandidate({quickReply=false,helperIntegration=null,messageActions=false,nativeFork=false}={}){return `
${quickReply?"import {wrapSt119QuickReplyPlayerRendererCandidate} from '/__managed/unified-execution/unified-native-quick-reply-player.mjs';":''}
import * as st from '/script.js';
import {getContext} from '/scripts/st-context.js';
import {worldRuntimeWorkEvents} from '/scripts/chats.js';
import {createStNativeWorkRenderer} from '/__managed/unified-execution/unified-work-renderer.mjs';
import {installStUnifiedBrowserRuntime} from '/__managed/unified-execution/unified-browser-runtime.mjs';
import {createSt119NativeContentPortalCandidate} from '/__managed/unified-execution/unified-native-content-portal.mjs';
import {withStNativeContentIconAssetsCandidate} from '/__managed/unified-execution/unified-native-content-assets.mjs';
import {createStNativeDirectActionGateCandidate} from '/__managed/unified-execution/unified-native-direct-action-gate.mjs';
import {createStNativeContentPresentationRendererCandidate} from '/__managed/unified-execution/unified-native-content-presentation.mjs';
${messageActions?"import {wrapSt119UnifiedMessageActions} from '/__managed/unified-execution/unified-message-actions.mjs';":''}
${nativeFork?"import {createBranch} from '/scripts/bookmarks.js';\nimport {createSt119NativeFork} from '/__managed/unified-execution/unified-native-fork.mjs';":''}
const portal=withStNativeContentIconAssetsCandidate({document,portal:createSt119NativeContentPortalCandidate({window,document,getContext})});
const base=createStNativeWorkRenderer({window,document,getContext,reasoningActionsEnabled:true,
  dispatchNativeEvent:(target,event)=>worldRuntimeWorkEvents.dispatch(target,event),loadHistory:count=>st.showMoreMessages(count)});
let runtime;
const gate=createStNativeDirectActionGateCandidate({document,getContext,workEvents:worldRuntimeWorkEvents,renderer:base,getPlay:()=>runtime.play,
  isNativeTarget:target=>portal.element?.contains(target)===true,onError:error=>console.error('Original ST native work failed:',error)});
const renderer=createStNativeContentPresentationRendererCandidate({renderer:gate.renderer,portal,getContext});
${messageActions?'const messageRenderer=wrapSt119UnifiedMessageActions({renderer,st,getContext,document,dispatchNativeEvent:(target,event)=>worldRuntimeWorkEvents.dispatch(target,event)});':''}
${quickReply?`const quickReplyRenderer=wrapSt119QuickReplyPlayerRendererCandidate({renderer${messageActions?':messageRenderer':''},st,document,getContext,getQuickReplyApi:()=>window.quickReplyApi});`:''}
runtime=installStUnifiedBrowserRuntime({st,getContext,renderer${quickReply?':quickReplyRenderer':messageActions?':messageRenderer':''},document,managed:window.__managedDocument${nativeFork?',fork:createSt119NativeFork({getContext,createBranch,syncSwipeToMes:st.syncSwipeToMes})':''}${helperIntegration?',helperIntegration:'+JSON.stringify(helperIntegration):''}});
runtime.startPolling().catch(error=>{document.documentElement.dataset.stExecutionError=error.code||'ST_PLAY_RPC_HTTP';console.error(error);});
`;}
function serve(response,source){
  response.writeHead(200,{'Content-Type':'text/javascript; charset=utf-8','Cache-Control':'no-store',
    'Content-Security-Policy':"frame-ancestors 'self' http://127.0.0.1:* http://localhost:*",'Referrer-Policy':'no-referrer'});
  response.end(source);
}
/** Complete explicit-content assembly. No service, source write or new play is
 * created during construction. Authorize first; serve only canonical modules. */
export function createSt119NativeContentExecutionServiceFactoryCandidate(options){
  if(options?.nativeContent?.enabled!==true)throw fail('Native content execution requires explicit nativeContent.enabled:true');
  if(options.memory?.enabled===true)throw fail('Native content candidate has no optional-memory composition');
  const supplied=options.unifiedRuntime?.moduleSources;
  for(const[name,symbol]of Object.entries(required))if(typeof supplied?.[name]!=='string'||!supplied[name].includes(symbol))throw fail('Native content source missing: '+name);
  const projected=projectStNativeContentSnapshotSourcesCandidate({bindingSource:supplied['unified-native-binding.mjs'],playSource:supplied['unified-play.mjs'],rendererSource:supplied['unified-work-renderer.mjs']});
  const moduleSources={...supplied,'unified-native-binding.mjs':projected.bindingSource,'unified-play.mjs':projected.playSource,'unified-work-renderer.mjs':projected.rendererSource};
  let chats=projectSt119ChatWorkSource(options.chatSource);
  if(options.caption?.enabled===true)chats=addStCaptionErrorCapture(chats);
  chats=projectStNativeDirectEventSourceCandidate(chats);
  const preview=projectStOpenAiSseErrorCandidate(projectStNativeHiddenPromptPreviewSourceCandidate(options.openaiSource));
  const createBase=options.caption?.enabled===true?createSt119CaptionExecutionServiceFactory:createSt119ExecutionServiceFactory;
  const base=createBase({...options,unifiedRuntime:{...options.unifiedRuntime,moduleSources,
    bootstrapSource:options.unifiedRuntime.bootstrapSource??buildStNativeContentBootstrapCandidate()}});
  return nativeOptions=>{
    let unified=false;
    return base({...nativeOptions,onViewRequest(request,response,url){
      const accepted=nativeOptions.onViewRequest(request,response,url);
      if(accepted)unified=url.searchParams.get('unifiedExecution')==='1';return accepted;
    },async beforeProxy(request,response,url){
      if(!await nativeOptions.beforeProxy(request,response,url))return false;
      if(unified&&request.method==='GET'){
        if(url.pathname==='/scripts/chats.js'){serve(response,chats);return false;}
        if(url.pathname==='/scripts/openai.js'){serve(response,preview);return false;}
      }
      return true;
    }});
  };
}

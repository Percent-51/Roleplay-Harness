import {mountWorkExecution} from './execution-story-client.mjs';
import {createStoryGalWork} from './story-gal-work.mjs';
import {createGalWorkModules} from './gal-work-runtime.mjs';
import {createNativeGalPackLifetime} from './gal-pack-bootstrap-lifetime.mjs';
import {createGalWorkRpc} from './gal-work-rpc.mjs';
import {createGalCardPageRpc} from './gal-card-page-rpc.mjs';
import {createNativeStageMenuRpc} from './native-stage-menu-rpc.mjs';
import {createNativeStageModsReader} from './native-stage-mods-client.mjs';
import * as nativeHttp from './official-gal-http.mjs';
import {mountGalWorkbench} from './gal-workbench-client.mjs';

/** Permanent caller, over the already authenticated execution document. The
 * workbench's external navigation, when mounted, is supplied by its consumer;
 * the two native library/bubbles pages remain inside the original workbench. */
export function createPermanentStoryWork({window:host,workbench,modules=createGalWorkModules(),
  packOptions={fetch:host.fetch.bind(host)},transport,readStageMods}={}) {
  if(workbench&&(workbench.root?.ownerDocument!==host.document||typeof workbench.openTab!=='function'))
    throw new TypeError('DSHT_STORY_WORKBENCH_INPUT');
  return {async mount(input){
    const {identity,bridge,call}=input;
    // The authenticated poll binds work/card identity. No URL decoding, second
    // attach, copied card path or synthetic Session input.
    const polled=await bridge('poll');
    const cardPath=polled.value?.content?.view?.card?.path;
    if(polled.sessionId!==identity.sessionId||polled.value?.kind!=='execution'||
      polled.value.content.sessionId!==identity.sessionId||typeof cardPath!=='string'||!cardPath||polled.workId!==cardPath)
      throw new Error('DSHT_STORY_EXECUTION_IDENTITY');
    const startupRequest=request=>(url,options={})=>request(url,call.bootstrapSignal ? {...options,
      signal:options.signal ? AbortSignal.any([options.signal,call.bootstrapSignal]) : call.bootstrapSignal} : options);
    const packLifetime=createNativeGalPackLifetime(call.bootstrapSignal ? {...packOptions,
      fetch:startupRequest(packOptions.fetch ?? host.fetch.bind(host))} : packOptions);
    try{
      packLifetime.packTransport.start();
      const request=startupRequest(host.fetch.bind(host));
      const sessionRpc=createGalWorkRpc({window:host,sessionId:identity.sessionId,nativeHttp,stageReads:true,request,
        storyStage:{cardPath},
        ...(workbench?{workbench:{cardPath}}:{})});
      const cardPageRpc=createGalCardPageRpc({window:host,sessionId:identity.sessionId,rpc:sessionRpc,nativeHttp,request});
      const rpc=createNativeStageMenuRpc({sessionId:identity.sessionId,rpc:cardPageRpc,
        readStageMods:readStageMods ?? createNativeStageModsReader({request:host.fetch.bind(host),nativeHttp})});
      const galWork=createStoryGalWork({modules,packLifetime,rpc,transport,bindings:{DshUi:{MarkdownText:modules.MarkdownText}},
        readNative:request=>call('render:readNative',{...identity,...request}),
        ...(workbench?{workbench:{mount:args=>{
          if(args.inputs.cardPath!==cardPath)throw new Error('DSHT_STORY_EXECUTION_IDENTITY');
          return mountGalWorkbench({...args,root:workbench.root,cardPath,openTab:workbench.openTab});
        }}}:{})});
      return await galWork.mount({...input,beforeRuntime:async()=>{await packLifetime.waitForBootstrap();await input.beforeRuntime();packLifetime.sealBootstrap();}});
    }catch(error){
      // Startup failure has no native save to acknowledge. Drain the actual
      // started port and retain its original Error, plus any cleanup failure.
      if(packLifetime.getSnapshot().state!=='retired'){
        try{await packLifetime.abortBootstrap();}
        catch(cleanupError){error.cleanupError=cleanupError;}
      }
      throw error;
    }
  }};
}

export function mountPermanentStoryExecution({window:host,root,identity,call,workbench,...options}){
  return mountWorkExecution({window:host,root,identity,call,runtime:null,
    galWork:createPermanentStoryWork({window:host,workbench,...options})});
}

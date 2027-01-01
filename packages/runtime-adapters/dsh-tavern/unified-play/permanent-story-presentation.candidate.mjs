import {mountWorkExecution} from './execution-story-presentation.candidate.mjs';
import {createStoryGalWork} from './story-gal-work.candidate.mjs';
import {createGalWorkModules} from './gal-work-runtime.mjs';
import {createNativeGalPackLifetime} from './gal-pack-lifetime.mjs';
import {createGalWorkRpc} from './gal-work-rpc.mjs';
import {createNativeStageMenuRpc} from './native-stage-menu-rpc.mjs';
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
    const packLifetime=createNativeGalPackLifetime(packOptions);
    try{
      packLifetime.packTransport.start();
      const sessionRpc=createGalWorkRpc({window:host,sessionId:identity.sessionId,nativeHttp,stageReads:true,
        ...(workbench?{workbench:{cardPath}}:{})});
      const rpc=createNativeStageMenuRpc({sessionId:identity.sessionId,rpc:sessionRpc,readStageMods});
      const galWork=createStoryGalWork({modules,packLifetime,rpc,transport,bindings:{DshUi:{MarkdownText:modules.MarkdownText}},
        readNative:request=>call('render:readNative',{...identity,...request}),
        ...(workbench?{workbench:{mount:args=>{
          if(args.inputs.cardPath!==cardPath)throw new Error('DSHT_STORY_EXECUTION_IDENTITY');
          return mountGalWorkbench({...args,root:workbench.root,cardPath,openTab:workbench.openTab});
        }}}:{})});
      return await galWork.mount(input);
    }catch(error){
      // Startup failure has no native save to acknowledge. Drain the actual
      // started port and retain its original Error, plus any cleanup failure.
      if(packLifetime.getSnapshot().state!=='retired'){
        try{const result=await packLifetime.quiesce();if(result.failures.length)throw result.failures[0].error;packLifetime.retire();}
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

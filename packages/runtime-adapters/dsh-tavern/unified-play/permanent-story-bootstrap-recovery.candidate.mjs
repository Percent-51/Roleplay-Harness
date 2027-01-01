import {mountWorkExecution} from './execution-story-editor.candidate.mjs';
import {createStoryGalWork} from './story-gal-work.candidate.mjs';
import {createGalWorkModules} from './gal-work-runtime.mjs';
import {createNativeGalPackLifetime} from './gal-pack-lifetime.mjs';
import {createGalWorkRpc} from './gal-work-rpc.mjs';
import * as nativeHttp from './official-gal-http.mjs';
import {mountGalWorkbench} from './gal-workbench-client.mjs';
import {createStoryBodyEditorWork} from './body-editor-work.candidate.mjs';
import {createBodyEditorRpc} from './body-editor-rpc.candidate.mjs';

/** Permanent caller, over the already authenticated execution document. The
 * workbench's external navigation, when mounted, is supplied by its consumer;
 * the two native library/bubbles pages remain inside the original workbench. */
export function createPermanentStoryWork({window:host,workbench,modules=createGalWorkModules(),
  packOptions={fetch:host.fetch.bind(host)},transport}={}) {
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
      const rpc=createGalWorkRpc({window:host,sessionId:identity.sessionId,nativeHttp,stageReads:true,
        ...(workbench?{workbench:{cardPath}}:{})});
      const editRpc=createBodyEditorRpc({window:host,sessionId:identity.sessionId,nativeHttp});
      const editor=createStoryBodyEditorWork({window:host,root:input.root,sessionId:identity.sessionId,modules,bridge,report:input.report,
        ...(workbench?{workbench:{mount:args=>mountGalWorkbench({...args,root:workbench.root,cardPath,openTab:workbench.openTab})}}:{})});
      const send=(method,...args)=>['getBodyEdit','saveBodyEdit','getStoryTranscript'].includes(method)?editRpc(method,...args):rpc(method,...args);
      const galWork=createStoryGalWork({modules:editor.modules,packLifetime,rpc:send,transport,bindings:{DshUi:{MarkdownText:modules.MarkdownText}},
        readNative:request=>call('render:readNative',{...identity,...request}),
        workbench:editor.workbench});
      const owner=await galWork.mount({...input,beforeRuntime:async()=>{await packLifetime.waitForBootstrap();await input.beforeRuntime();packLifetime.sealBootstrap();}});
      return {...owner,openBodyEditor:editor.open,getBodyEditor:()=>editor,
        getError:()=>editor.getError()||owner.getError()};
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

import {mountGalExecutionWork} from './gal-execution-work-story.candidate.mjs';
import {createStoryPeerOwner} from './story-peer-owner.candidate.mjs';

/** Original execution caller -> original Gal owner -> Story publication. All
 * native IO, port start and workbench navigation remain explicit caller inputs. */
export function createStoryGalWork(options){
  return {async mount(input){
    const {window,identity,bridge,report}=input;
    let manifest=await bridge('storyPeers'),publication,scriptHost,refreshError;
    const publications={mount({native,modules,report}){
      publication=createStoryPeerOwner({window,identity,runtime:native,modules,report,readManifest:()=>manifest,nativeStageEntry:true,
        readCommand:async()=> (await bridge('poll')).command,
        executeSlash:(line,id)=>{if(!scriptHost)throw new Error('DSHT_SCRIPT_HOST_NOT_READY');return scriptHost.execute(line,id);},
        frameOwner:identity.documentId,...(options.peerWindows?{windows:options.peerWindows}:{})});
      return publication;
    }};
    const owner=await mountGalExecutionWork({...input,...options,publications});
    return {...owner,
      bindScriptHost(value){if(scriptHost&&scriptHost!==value)throw new Error('DSHT_SCRIPT_HOST_ALREADY_BOUND');scriptHost=value;},
      async refreshPublications(){
        manifest=await bridge('storyPeers');
        try{const result=owner.refreshPublications();refreshError=undefined;return result;}
        catch(error){refreshError=error;throw error;}
      },
      async resume(){manifest=await bridge('storyPeers');return owner.resume();},
      getSnapshot(){const state=owner.getSnapshot(),peers=publication.getSnapshot();return {...state,publicationsReady:peers.ready,storyPublication:peers};},
      getError:()=>refreshError||owner.getError()||publication.getSnapshot().errors[0]||null,
      async retire(){const result=await owner.retire();scriptHost=undefined;return result;},
    };
  }};
}

import {createUnifiedDshTavernAdapter} from './index-unified-story-presentation.candidate.mjs';
import {createManagedDshTavernService} from '../managed-service.mjs';
import {createPlayTransport} from './transport.mjs';
import {createOfficialFrameRenderer} from './renderer-story-presentation.candidate.mjs';

/** Explicit cold use only. Keep the original legacy entry, journal, mutation
 * locks, native busy/flush/detach and failure recovery around the new renderer. */
export function createPermanentStoryDshTavernAdapter(options={}){
  if(options.unifiedNativeReady!==true)throw new TypeError('DSHT_STORY_COLD_INPUT');
  const service=options.service??createManagedDshTavernService(options);
  const runtime=options.runtime??createPlayTransport({service,sourceRoot:options.sourceRoot,request:options.request});
  return createUnifiedDshTavernAdapter({...options,service,runtime,
    renderer:createOfficialFrameRenderer({transport:runtime,service,nativeStory:true})});
}

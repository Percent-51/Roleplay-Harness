import {mountPermanentStoryExecution} from './permanent-story-presentation.mjs';
import {createBootstrapSurfaceCall as createWorkSurfaceCall} from './bootstrap-surface-call.mjs';
import {parse} from './acorn.mjs';
import {createSessionPatchReader} from './session-patch-client.mjs';

const root=document.getElementById('work');
const identity={...JSON.parse(document.getElementById('identity').textContent),documentId:crypto.randomUUID()};
const call=createWorkSurfaceCall({sessionPatch:{window,install:createSessionPatchReader({window,parse})}});
mountPermanentStoryExecution({window,root,identity,call}).catch(async error=>{
  root.textContent=`${error.code||'DSHT_STORY'}: ${error.message}`;
  try{await call('render:fail',{...identity,error:{code:error.code||'DSHT_STORY',message:error.message}});}catch(_){}
});

import { createWorkSurfaceCall } from './surface-client.mjs';
import { mountStorySurface } from './story-surface-client.candidate.mjs';
import { parse } from './acorn.mjs';
import { createSessionPatchReader } from './session-patch-client.mjs';
const root=document.getElementById('work'),identity=JSON.parse(document.getElementById('identity').textContent);
const call=createWorkSurfaceCall({sessionPatch:{window,install:createSessionPatchReader({window,parse})}});
const documentIdentity={...identity,documentId:crypto.randomUUID()};
mountStorySurface({window,root,call,identity:documentIdentity}).catch(async error=>{
  root.textContent=`${error.code||'DSHT_STORY'}: ${error.message}`;
  try{await call('render:fail',{...documentIdentity,error:{code:error.code||'DSHT_STORY',message:error.message}});}catch{}
});

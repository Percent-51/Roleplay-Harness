import {mountPermanentStoryExecution} from './permanent-story-presentation.candidate.mjs';
import {createWorkSurfaceCall} from './surface-client.mjs';
import {parse} from './acorn.mjs';
import {createSessionPatchReader} from './session-patch-client.mjs';

const root=document.getElementById('work');
const identity={...JSON.parse(document.getElementById('identity').textContent),documentId:crypto.randomUUID()};
const call=createWorkSurfaceCall({sessionPatch:{window,install:createSessionPatchReader({window,parse})}});
// Keep the existing owner mounted when collapsed: its actual write jobs,
// subscriptions and media leases remain in the same prepare/retire boundary.
const details=document.createElement('details');
const summary=document.createElement('summary');
summary.textContent='舞台与素材';
const settings=document.createElement('section');
settings.setAttribute('aria-label','舞台与素材');
details.append(summary,settings);
root.after(details);
mountPermanentStoryExecution({window,root,identity,call,workbench:{root:settings,
  async openTab({type}) {
    throw Object.assign(new Error(`此入口尚未接入原设置页：${type}`),{code:'DSHT_WORKBENCH_EXTERNAL_NAVIGATION'});
  },
}}).catch(async error=>{
  root.textContent=`${error.code||'DSHT_STORY'}: ${error.message}`;
  try{await call('render:fail',{...identity,error:{code:error.code||'DSHT_STORY',message:error.message}});}catch(_){}
});

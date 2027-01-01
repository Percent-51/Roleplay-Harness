import {readFile} from 'node:fs/promises';
const root='product/runtime/dsh-tavern/story-assets/';
const replace=(body,before,after,target)=>{if(body.split(before).length!==2)throw Object.assign(new Error('工坊完整关闭同版接点已漂移'),{code:'DSHT_WORKBENCH_CLOSE_SOURCE_SEAM',target,seam:before});return body.replace(before,after);};
export async function supplyWorkbenchCompleteClose({currentBodies,parse}){
  const targets=[],take=target=>{const body=currentBodies.get(target);if(typeof body!=='string'&&!Buffer.isBuffer(body))throw Object.assign(new Error('缺少工坊完整关闭同版源'),{code:'DSHT_WORKBENCH_CLOSE_SOURCE_MISSING',target});return body.toString();};
  const put=(target,after)=>targets.push({target,before:currentBodies.has(target)?take(target):null,after,kind:target.startsWith(root)?'resource':'module'});
  let target=root+'asset-workbench-client.mjs',body="import {createWorkbenchCloseDrain} from './workbench-close-drain.mjs';\n"+take(target);
  body=replace(body,'const extra=new Set(),jobs=createGalWorkbenchJobs({report}),imports=new Map();','const extra=new Set(),jobs=createGalWorkbenchJobs({report}),imports=new Map(),closeDrain=createWorkbenchCloseDrain();',target);
  body=replace(body,"state='closing';binding.imagePreview.beginRetire();binding.genericPackImport.beginRetire();mediaHealth.beginRetire();root.inert=true;", "state='closing';if(!closeDrain.settled('image'))binding.imagePreview.beginRetire();if(!closeDrain.settled('import'))binding.genericPackImport.beginRetire();if(!closeDrain.settled('health'))mediaHealth.beginRetire();root.inert=true;",target);
  body=replace(body,`for(const id of retry)await lifetime.retryCleanup(id);
        await binding.imagePreview.quiesce();await binding.genericPackImport.quiesce();await mediaHealth.quiesce();binding.dispose();unbind();
        while(extra.size)await Promise.allSettled([...extra]);await jobs.quiesce();`, `let firstError;
        const remember=error=>{firstError??=error;};
        await closeDrain.settle([
          ['image',()=>binding.imagePreview.quiesce()],['import',()=>binding.genericPackImport.quiesce()],
          ['health',()=>mediaHealth.quiesce()],['jobs',()=>jobs.quiesce()]
        ]).catch(remember);
        // Existing native cleanup IDs may appear while another held consumer
        // settles. They are retried only on the next explicit close gesture.
        const cleanup=await Promise.allSettled(retry.map(id=>lifetime.retryCleanup(id)));
        const cleanupError=cleanup.find(row=>row.status==='rejected');if(cleanupError)remember(cleanupError.reason);
        // Do not dispose media/ports while a failed consumer still owns them.
        if(!firstError){binding.dispose();unbind();}
        while(extra.size)await Promise.allSettled([...extra]);`,target);
  body=replace(body,"if(result.failures.length)throw result.failures[0].error;\n        await prepareDocument();", "if(result.failures.length)firstError??=result.failures[0].error;\n        if(firstError)throw firstError;\n        await prepareDocument();",target);put(target,body);
  target=root+'gal-workbench-client.mjs';body="import {createWorkbenchCloseDrain} from './workbench-close-drain.mjs';\n"+take(target);
  body=replace(body,'const auxiliary = new Set();','const closeDrain=createWorkbenchCloseDrain();\n  const auxiliary = new Set();',target);
  body=replace(body,"state = 'draining';binding?.imagePreview.beginRetire();binding?.genericPackImport.beginRetire();binding?.mediaHealth.beginRetire();", "state = 'draining';if(!closeDrain.settled('image'))binding?.imagePreview.beginRetire();if(!closeDrain.settled('import'))binding?.genericPackImport.beginRetire();if(!closeDrain.settled('health'))binding?.mediaHealth.beginRetire();",target);
  body=replace(body,`await binding?.imagePreview.quiesce();await binding?.genericPackImport.quiesce();await jobs.quiesce();`, `await closeDrain.settle([
          ['image',()=>binding?.imagePreview.quiesce()],['import',()=>binding?.genericPackImport.quiesce()],
          ['health',()=>binding?.mediaHealth.quiesce()],['jobs',()=>jobs.quiesce()],['auxiliary',()=>settleAuxiliary()]
        ]);`,target);
  body=replace(body,'await binding?.mediaHealth.quiesce();binding?.dispose(); binding = undefined;','binding?.dispose(); binding = undefined;',target);
  body=replace(body,"await binding?.mediaHealth.quiesce();await settleAuxiliary(); state = 'frozen';","await settleAuxiliary(); state = 'frozen';",target);
  body=replace(body,'jobs.resume(); state =','jobs.resume();closeDrain.reset(); state =',target);put(target,body);
  put(root+'workbench-close-drain.mjs',await readFile(new URL('workbench-close-drain.mjs',import.meta.url),'utf8'));
  target=root+'BUILD.json';const before=take(target),build=JSON.parse(before);for(const row of targets){const name=row.target.slice(root.length),entry=build.assets.find(value=>value.name===name);if(entry)entry.bytes=Buffer.byteLength(row.after);else build.assets.push({name,bytes:Buffer.byteLength(row.after)});}const after=JSON.stringify(build,null,2);put(target,after);
  target='product/packages/runtime-adapters/dsh-tavern/installation/fixed-story-asset-source.mjs';body=take(target);const ast=parse(body,{ecmaVersion:'latest',sourceType:'module'}),literal=ast.body.flatMap(node=>node.declarations??[]).find(row=>row.id.name==='manifestSource')?.init;
  if(literal?.type!=='Literal'||literal.value!==before)throw Object.assign(new Error('完整关闭fixed manifest不等同版BUILD'),{code:'DSHT_WORKBENCH_CLOSE_MANIFEST'});
  put(target,body.slice(0,literal.start)+JSON.stringify(after)+body.slice(literal.end));
  return{contract:'native-workbench-complete-close@1',complete:true,targets,resourceTargets:targets.filter(row=>row.kind==='resource'),moduleSources:targets.filter(row=>row.kind==='module'),sourceFrozen:false};
}

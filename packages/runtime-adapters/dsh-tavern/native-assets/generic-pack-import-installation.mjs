import {readFile} from 'node:fs/promises';
const root='product/runtime/dsh-tavern/story-assets/';
const replace=(body,from,to,target)=>{if(body.split(from).length!==2)throw Object.assign(new Error('泛素材导入同版接头已漂移'),{code:'DSHT_GENERIC_IMPORT_SOURCE_SEAM',target,seam:from});return body.replace(from,to);};
export async function supplyGenericPackImport({currentBodies,parse}){
  const targets=[],take=target=>{const value=currentBodies.get(target);if(typeof value!=='string'&&!Buffer.isBuffer(value))throw Object.assign(new Error('缺少泛素材导入同版源'),{code:'DSHT_GENERIC_IMPORT_SOURCE_MISSING',target});return value.toString();};
  const put=(target,after)=>targets.push({target,before:currentBodies.has(target)?take(target):null,after,kind:target.startsWith(root)?'resource':'module'});
  let target=root+'official-gal-pack-ui.mjs',body=take(target);
  body=replace(body,'assetPreview:{useAudioPreview,entryView},','assetPreview:{useAudioPreview,entryView},importTools:{fillImportedFigureColors},',target);put(target,body);
  target=root+'unified-asset-panel.mjs';body=take(target);
  body="import {createGenericPackImportPanel} from './generic-pack-import-panel.mjs';\n"+body;
  body=replace(body,'const h=React.createElement, Health=createPackMediaHealthView(React);','const h=React.createElement, Health=createPackMediaHealthView(React), GenericImport=createGenericPackImportPanel(React);',target);
  body=replace(body,'h(FixedAudio,{binding,onImported:refresh}),','h(FixedAudio,{binding,onImported:refresh}),h(GenericImport,{binding,onImported:refresh}),',target);put(target,body);
  target=root+'asset-workbench-client.mjs';body=take(target);
  body="import {createGenericPackImport} from './generic-pack-import.mjs';\n"+body;
  body=replace(body,'binding.writeJobs=jobs;','binding.writeJobs=jobs;binding.packInspectionRecovery=lifetime.inspectionRecovery;binding.genericPackImport=createGenericPackImport({binding,tools:packed.packUi.importTools,report});',target);
  body=replace(body,"state='closing';mediaHealth.beginRetire();root.inert=true;","state='closing';binding.genericPackImport.beginRetire();mediaHealth.beginRetire();root.inert=true;",target);
  body=replace(body,'await mediaHealth.quiesce();binding.dispose();unbind();','await binding.genericPackImport.quiesce();await mediaHealth.quiesce();binding.dispose();unbind();',target);put(target,body);
  target=root+'gal-workbench-client.mjs';body=take(target);
  body="import {createGenericPackImport} from './generic-pack-import.mjs';\n"+body;
  body=replace(body,'next.writeJobs = jobs;','next.writeJobs = jobs;next.packInspectionRecovery=packLifetime.inspectionRecovery;next.genericPackImport=createGenericPackImport({binding:next,tools:packUi.importTools,report});',target);
  body=replace(body,"state = 'draining';binding?.mediaHealth.beginRetire();","state = 'draining';binding?.genericPackImport.beginRetire();binding?.mediaHealth.beginRetire();",target);
  body=replace(body,'await jobs.quiesce();','await binding?.genericPackImport.quiesce();await jobs.quiesce();',target);put(target,body);
  body=replace(body,'resume() { binding?.mediaHealth.resume();jobs.resume(); state', 'resume() { binding?.genericPackImport.resume();binding?.mediaHealth.resume();jobs.resume(); state',target);targets[targets.length-1].after=body;
  target=root+'gal-pack-bootstrap-lifetime.mjs';body=take(target);
  body=replace(body,'const service = { ...native.service };','const inspectionWitnesses=new WeakMap(),successfulInspections=new WeakSet();\n  const service = { ...native.service };',target);
  body=replace(body,"service[name] = (...args) => admit(`service:${name}`, args, () => value.apply(native.service, args));", "service[name] = (...args) => admit(`service:${name}`, args, () => value.apply(native.service, args)).then(result=>{if(name==='inspectImport'&&result&&typeof result==='object')successfulInspections.add(result);return result;});",target);
  const recovery=`const inspectionRecovery={
    issue(error){
      if(state!=='open'||error?.code!=='INVALID_INPUT')return null;
      const records=[...unresolved].filter(([,row])=>{let input;try{input=JSON.parse(row.args?.[1]?.body);}catch{}return row.kind==='send'&&row.args?.[0]==='control'&&input?.method==='inspectImport'&&row.error===error;});
      if(!records.length)return null;const witness={};inspectionWitnesses.set(witness,{records,error});return witness;
    },
    async settle(witness,preview){
      const row=inspectionWitnesses.get(witness);if(!row||!successfulInspections.has(preview)||state==='retired')throw failure('DSHT_INSPECTION_RECOVERY_WITNESS');
      // Original inspect call finally issues discardUpload. Wait its real IO,
      // and reject any failed cleanup instead of declaring a clean check.
      for(;;){const cleanup=[...pending.values()].filter(item=>item.kind==='send').map(item=>item.task);if(!cleanup.length)break;await Promise.allSettled(cleanup);}
      if([...unresolved.values()].some(item=>{let input;try{input=JSON.parse(item.args?.[1]?.body);}catch{}return item.kind==='upload'||input?.method==='discardUpload';}))throw failure('DSHT_INSPECTION_CLEANUP_PENDING');
      if(state==='retired')throw failure('DSHT_CLOSING');
      for(const [key,record]of row.records)if(unresolved.get(key)!==record||record.error!==row.error)throw failure('DSHT_INSPECTION_RECOVERY_WITNESS');
      for(const [key]of row.records)unresolved.delete(key);inspectionWitnesses.delete(witness);return{rechecked:true};
    }
  };
  `;
  body=replace(body,'return { waitForBootstrap, abortBootstrap, sealBootstrap()',recovery+'return { inspectionRecovery, waitForBootstrap, abortBootstrap, sealBootstrap()',target);
  const settle="if (key !== undefined && (unresolved.get(key)?.id ?? Infinity) < id) unresolved.delete(key);";
  body=replace(body,settle,settle+`
      // Only an actual successful cancel of this exact inspection can settle
      // its explicitly rejected CAS apply. Unknown writes never gain this path.
      if(kind==='send'&&args[0]==='control'&&value?.status==='cancelled'){
        let cancelled;try{cancelled=JSON.parse(args[1]?.body);}catch{}
        if(cancelled?.method==='applyImport'&&cancelled.args?.decision==='cancel')for(const [heldKey,row]of unresolved){
          let original;try{original=JSON.parse(row.args?.[1]?.body);}catch{}
          if(row.kind==='send'&&row.args[0]==='control'&&row.error?.code==='REVISION_CONFLICT'&&original?.method==='applyImport'&&original.args?.decision!=='cancel'&&original.args?.inspectionId===cancelled.args.inspectionId&&original.args?.expectedRevision===cancelled.args.expectedRevision)unresolved.delete(heldKey);
        }
      }`,target);put(target,body);
  for(const name of ['generic-pack-import.mjs','generic-pack-import-panel.mjs','generic-pack-import-panel.css'])put(root+name,await readFile(new URL(name,import.meta.url),'utf8'));
  target=root+'BUILD.json';const before=take(target),build=JSON.parse(before);for(const row of targets){const name=row.target.slice(root.length),entry=build.assets.find(value=>value.name===name);if(entry)entry.bytes=Buffer.byteLength(row.after);else build.assets.push({name,bytes:Buffer.byteLength(row.after)});}
  if(!build.styles.includes('generic-pack-import-panel.css'))build.styles.push('generic-pack-import-panel.css');build.assetWorkbench={...build.assetWorkbench,genericImport:'original public upload/inspect/apply + receipt/readback/colour, own panel'};const after=JSON.stringify(build,null,2);put(target,after);
  target='product/packages/runtime-adapters/dsh-tavern/installation/fixed-story-asset-source.mjs';const fixed=take(target),ast=parse(fixed,{ecmaVersion:'latest',sourceType:'module'}),literal=ast.body.flatMap(node=>node.declarations??[]).find(row=>row.id.name==='manifestSource')?.init;
  if(literal?.type!=='Literal'||literal.value!==before)throw Object.assign(new Error('泛包fixed manifest不等同版BUILD'),{code:'DSHT_GENERIC_IMPORT_MANIFEST'});put(target,fixed.slice(0,literal.start)+JSON.stringify(after)+fixed.slice(literal.end));
  return{contract:'native-generic-pack-import@1',complete:true,targets,resourceTargets:targets.filter(row=>row.kind==='resource'),moduleSources:targets.filter(row=>row.kind==='module'),fixedUuidImportUnchanged:true,authority:'original authenticated assetLibrary transport only',sourceFrozen:false};
}

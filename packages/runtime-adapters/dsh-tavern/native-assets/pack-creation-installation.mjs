import {readFile} from 'node:fs/promises';
const root='product/runtime/dsh-tavern/story-assets/';
const error=(target,seam)=>Object.assign(new Error('原素材制作供应接头不匹配：'+target),{code:'DSHT_PACK_CREATION_SOURCE_SEAM',target,seam});
const replace=(body,from,to,target)=>{if(body.includes(to))return body;if(body.split(from).length!==2)throw error(target,from);return body.replace(from,to);};
/** Sparse projection on the caller's current complete native resources.
 * Does not edit canonical clients, image preview source, vendor or library. */
export async function supplyPackCreation({currentBodies,parse}={}){
  if(!(currentBodies instanceof Map)||typeof parse!=='function')throw new TypeError('current complete Map and original parser required');
  const targets=[],take=target=>{const body=currentBodies.get(target);if(typeof body!=='string'&&!Buffer.isBuffer(body))throw error(target,'missing');return body.toString();};
  const put=(target,after)=>targets.push({target,before:currentBodies.has(target)?take(target):null,after,kind:target.startsWith(root)?'resource':'module'});
  let target=root+'official-gal-pack-ui.mjs',body=take(target);
  body=replace(body,'importTools:{fillImportedFigureColors},','importTools:{fillImportedFigureColors},creationTools:{prepareImage,closure:assetImagePublication.closure,publish:assetImagePublication.publish,newFileEntry,newEntryId,fileStem,prepareCgFiles},',target);put(target,body);
  target=root+'official-gal-workbench-ports.mjs';body=take(target);
  body=replace(body,'onUnavailable(listener){const stop=onUnavailable?.',`async previewCreationMedia({packId,hash}){alive();const lease=await service.leaseMedia({packId,hash,origin,scope});const release=()=>service.releaseMediaHealthLease(lease.ticket);if(!active){await release();throw new Error('素材插件已卸载');}return{url:lease.url,release};},
            onUnavailable(listener){const stop=onUnavailable?.`,target);put(target,body);
  target=root+'gal-pack-bootstrap-lifetime.mjs';body=take(target);
  body=replace(body,'const inspectionWitnesses=new WeakMap(),successfulInspections=new WeakSet();','const patchFailures=new WeakMap(),patchWitnesses=new WeakMap();\n  const inspectionWitnesses=new WeakMap(),successfulInspections=new WeakSet();',target);
  body=replace(body,"if(name==='inspectImport'&&result&&typeof result==='object')successfulInspections.add(result);return result;});","if(name==='inspectImport'&&result&&typeof result==='object')successfulInspections.add(result);return result;}).catch(error=>{if(name==='patchPack'&&error?.code==='REVISION_CONFLICT')patchFailures.set(error,{input:args[0]});throw error;});",target);
  const patch=`const patchRejection={
    issue({owner,error,input}){
      if(state!=='open'||!owner||patchFailures.get(error)?.input!==input)return null;
      const records=[...unresolved].filter(([,row])=>{let payload;try{payload=JSON.parse(row.args?.[1]?.body);}catch{}return row.kind==='send'&&row.error===error&&payload?.method==='patchPack'&&payload.args?.packId===input.packId&&payload.args?.expectedRevision===input.expectedRevision;});
      if(records.length!==1)return null;const witness={};patchWitnesses.set(witness,{owner,error,input,records});return witness;
    },async wait(witness){if(!patchWitnesses.has(witness))throw failure('DSHT_PATCH_RECOVERY_WITNESS');for(;;){const tasks=[...pending.values()].filter(row=>row.kind==='send'||row.kind==='upload').map(row=>row.task);if(!tasks.length)break;await Promise.allSettled(tasks);}},
    assert(witness){const row=patchWitnesses.get(witness);if(state!=='open'||!row||patchFailures.get(row.error)?.input!==row.input)throw failure('DSHT_PATCH_RECOVERY_WITNESS');
      if([...unresolved.values()].some(item=>{let payload;try{payload=JSON.parse(item.args?.[1]?.body);}catch{}return item.kind==='upload'||['discardUpload','releaseLease'].includes(payload?.method);}))throw failure('DSHT_PATCH_RECOVERY_CLEANUP_PENDING');
      for(const [key,record]of row.records)if(unresolved.get(key)!==record||record.error!==row.error)throw failure('DSHT_PATCH_RECOVERY_WITNESS');
    },commit(witness){this.assert(witness);const row=patchWitnesses.get(witness);for(const [key]of row.records)unresolved.delete(key);patchWitnesses.delete(witness);patchFailures.delete(row.error);return{rejected:true};}
  };
  `;
  body=replace(body,'return { inspectionRecovery, waitForBootstrap,',patch+'return { patchRejection, inspectionRecovery, waitForBootstrap,',target);put(target,body);
  target=root+'gal-workbench-jobs.mjs';body=take(target);
  body=replace(body,'let state = \'open\', nextId = 0, current, barrier;','const patchWitnesses=new WeakMap();\n  let state = \'open\', nextId = 0, current, barrier;',target);
  const jobs=`patchRejection:{
      issue({owner,error,jobId}){const row=failed.get(jobId);if(state!=='open'||!owner||row?.owner!==owner||error?.code!=='REVISION_CONFLICT'||row?.error!==error||running.has(jobId))return null;const witness={};patchWitnesses.set(witness,{owner,error,jobId,row});return witness;},
      assert(witness){const row=patchWitnesses.get(witness);if(state!=='open'||!row||failed.get(row.jobId)!==row.row||row.row.error!==row.error||running.has(row.jobId))throw Object.assign(new Error('原保存冲突任务身份不匹配'),{code:'DSHT_PATCH_RECOVERY_WITNESS'});},
      commit(witness){this.assert(witness);const row=patchWitnesses.get(witness);failed.delete(row.jobId);patchWitnesses.delete(witness);return{rejected:true};}
    },
    `;
  body=replace(body,'getSnapshot: () => ({ state, pending:',jobs+'getSnapshot: () => ({ state, pending:',target);put(target,body);
  body=replace(body,'admit(submit) {','admit(submit, owner) {',target);body=replace(body,'token: {}, submit });','token: {}, submit, ...(owner===undefined?{}:{owner}) });',target);targets[targets.length-1].after=body;
  for(const name of ['asset-workbench-client.mjs','gal-workbench-client.mjs']){
    target=root+name;body=take(target);const global=name==='asset-workbench-client.mjs';
    const imports="import {createPackCreation} from './pack-creation-control.mjs';\nimport {createPackPatchRecovery} from './pack-creation-recovery.mjs';\n";if(!body.includes(imports))body=imports+body;
    const from=global?'binding.genericPackImport=createGenericPackImport({binding,tools:packed.packUi.importTools,report});':'next.genericPackImport=createGenericPackImport({binding:next,tools:packUi.importTools,report});';
    body=replace(body,from,from+(global?'binding.packPatchRecovery=createPackPatchRecovery({lifetime,jobs});binding.packCreation=createPackCreation({binding,tools:packed.packUi.creationTools,report});':'next.packPatchRecovery=createPackPatchRecovery({lifetime:packLifetime,jobs});next.packCreation=createPackCreation({binding:next,tools:packUi.creationTools,report});'),target);
    if(body.includes('closeDrain.settle([')){
      const begin=global?"if(!closeDrain.settled('import'))binding.genericPackImport.beginRetire();":"if(!closeDrain.settled('import'))binding?.genericPackImport.beginRetire();";
      body=replace(body,begin,begin+(global?"if(!closeDrain.settled('creation'))binding.packCreation.beginRetire();":"if(!closeDrain.settled('creation'))binding?.packCreation.beginRetire();"),target);
      const entry=global?"['import',()=>binding.genericPackImport.quiesce()],":"['import',()=>binding?.genericPackImport.quiesce()],";
      body=replace(body,entry,entry+(global?"['creation',()=>binding.packCreation.quiesce()],":"['creation',()=>binding?.packCreation.quiesce()],"),target);
    }else{
      // Test fixtures and original development callers retain their old graph.
      body=replace(body,global?'binding.genericPackImport.beginRetire();':'binding?.genericPackImport.beginRetire();',global?'binding.genericPackImport.beginRetire();binding.packCreation.beginRetire();':'binding?.genericPackImport.beginRetire();binding?.packCreation.beginRetire();',target);
      const drain=global?'const creationDrain=await Promise.allSettled([binding.genericPackImport.quiesce(),binding.packCreation.quiesce()]);for(const row of creationDrain)if(row.status===\'rejected\')throw row.reason;':'const creationDrain=await Promise.allSettled([binding?.genericPackImport.quiesce(),binding?.packCreation.quiesce()]);for(const row of creationDrain)if(row.status===\'rejected\')throw row.reason;';
      body=replace(body,global?'await binding.genericPackImport.quiesce();':'await binding?.genericPackImport.quiesce();',drain,target);
    }
    if(!global)body=replace(body,'binding?.genericPackImport.resume();','binding?.genericPackImport.resume();binding?.packCreation.resume();',target);put(target,body);
  }
  target=root+'unified-asset-panel.mjs';body=take(target);const importPanel="import {createPackCreationPanel} from './pack-creation-panel.mjs';\n";if(!body.includes(importPanel))body=importPanel+body;
  if(body.includes('Creation=createPackCreationPanel(React);')){}
  else if(body.includes('GenericImport=createGenericPackImportPanel(React), Images=createStaticImagePreviewPanel(React);'))body=replace(body,'GenericImport=createGenericPackImportPanel(React), Images=createStaticImagePreviewPanel(React);','GenericImport=createGenericPackImportPanel(React), Images=createStaticImagePreviewPanel(React), Creation=createPackCreationPanel(React);',target);
  else body=replace(body,'GenericImport=createGenericPackImportPanel(React);','GenericImport=createGenericPackImportPanel(React), Creation=createPackCreationPanel(React);',target);
  body=replace(body,"[reload,setReload]=React.useState(0),[advanced,setAdvanced]=React.useState(false);","[reload,setReload]=React.useState(0),[advanced,setAdvanced]=React.useState(false),[creating,setCreating]=React.useState(false),[creationError,setCreationError]=React.useState(null);",target);
  body=replace(body,'if(advanced)return','if(creating)return h(Creation,{binding,onSaved:refresh,onClose:()=>setCreating(false)});\n    if(advanced)return',target);
  body=replace(body,'h(FixedAudio,{binding,onImported:refresh}),h(GenericImport,{binding,onImported:refresh}),',"h('div',{className:'ua-create-actions'},creationError&&h('p',{role:'alert'},creationError.message),h('button',{type:'button',disabled:!binding.packCreation,onClick:()=>{setCreationError(null);try{void binding.packCreation.openNew().then(()=>setCreating(true),setCreationError);}catch(error){setCreationError(error);}}},'新建素材包'),row&&h('button',{type:'button',disabled:!binding.packCreation,onClick:()=>{setCreationError(null);try{void binding.packCreation.edit(row.packId).then(()=>setCreating(true),setCreationError);}catch(error){setCreationError(error);}}},'制作此包')),h(FixedAudio,{binding,onImported:refresh}),h(GenericImport,{binding,onImported:refresh}),",target);put(target,body);
  for(const name of ['pack-creation-control.mjs','pack-creation-recovery.mjs','pack-creation-panel.mjs','pack-creation-panel.css'])put(root+name,await readFile(new URL(name,import.meta.url),'utf8'));
  target=root+'BUILD.json';const before=take(target),build=JSON.parse(before);for(const row of targets){const name=row.target.slice(root.length),entry=build.assets.find(value=>value.name===name);if(entry)entry.bytes=Buffer.byteLength(row.after);else build.assets.push({name,bytes:Buffer.byteLength(row.after)});}
  if(!build.styles.includes('pack-creation-panel.css'))build.styles.push('pack-creation-panel.css');build.assetWorkbench={...build.assetWorkbench,creation:'own pack creation + original image intake/atomic CAS/receipt/readback/lease and complete close'};const after=JSON.stringify(build,null,2);put(target,after);
  target='product/packages/runtime-adapters/dsh-tavern/installation/fixed-story-asset-source.mjs';const fixed=take(target),ast=parse(fixed,{ecmaVersion:'latest',sourceType:'module'}),literal=ast.body.flatMap(node=>node.declarations??[]).find(row=>row.id.name==='manifestSource')?.init;
  if(literal?.type!=='Literal'||literal.value!==before)throw error(target,'manifest != BUILD');put(target,fixed.slice(0,literal.start)+JSON.stringify(after)+fixed.slice(literal.end));
  const next=new Map(currentBodies);for(const row of targets)next.set(row.target,row.after);
  return{contract:'native-pack-creation@1',complete:true,targets,currentBodies:next,resourceTargets:targets.filter(row=>row.kind==='resource'),moduleSources:targets.filter(row=>row.kind==='module'),authority:'original authenticated pack service',sourceFrozen:false,compileCalls:0};
}

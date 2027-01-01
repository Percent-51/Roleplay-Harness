const failure=(code,message)=>Object.assign(new Error(message),{code});
/** A local authoring draft over the existing authenticated service, jobs and
 * native image publication tools. No storage, transport, UUID or media writer. */
export function createPackCreation({binding,tools,report=()=>{},urls=globalThis.URL}){
  if(!binding?.writeJobs||typeof binding.previewCreationMedia!=='function'||!['createPack','patchPack','getPackSnapshot'].every(name=>typeof binding.service?.[name]==='function')||!['prepareImage','closure','publish','newFileEntry','newEntryId','fileStem','prepareCgFiles'].every(name=>typeof tools?.[name]==='function'))throw failure('DSHT_PACK_CREATION_MISSING','本实例未供齐原素材制作接口');
  const listeners=new Set(),pending=new Set(),history=[],draftImages=[],leases=new Set(),failedReleases=new Map();
  let state='open',base=null,draft={name:'',description:''},error=null,record=null,reading=false,selected=null,sequence=0,closing,comparison=null,recoveryWitness=null,notice='';
  const notify=()=>{for(const fn of listeners)fn();};
  const open=()=>{if(state!=='open'||!binding.writeJobs.isOpen())throw failure('DSHT_CLOSING','素材制作正在结清，不能开始新的动作');};
  const busy=()=>pending.size>0;
  function track(run,local=false){let result;try{result=run();}catch(e){result=Promise.reject(e);}const task=Promise.resolve(result);pending.add(task);if(local)binding.writeJobs.observeRecovery(task);void task.then(()=>{pending.delete(task);notify();},()=>{pending.delete(task);notify();});return task;}
  function revoke(row){if(row.url){urls?.revokeObjectURL?.(row.url);row.url=null;}}
  const snapshot=()=>({state,base,draft:{...draft},error,reading,busy:busy(),hasReleaseError:failedReleases.size>0,releaseError:failedReleases.values().next().value,record:record&&{id:record.id,kind:record.kind,submitted:record.submitted,receipt:record.receipt,readback:record.readback,error:record.error,done:record.done,rejected:record.rejected},images:draftImages.map(row=>({key:row.key,kind:row.kind,assetId:row.assetId,variantId:row.variantId,variantName:row.variantName,name:row.name,prepared:!!row.prepared,url:row.url,error:row.error})),preview:selected&&{hash:selected.hash,url:selected.url},comparison,notice,history:[...history]});
  const cleanDraft=()=>{for(const row of draftImages)revoke(row);draftImages.length=0;};
  function retirePreview(){const old=selected;if(old?.lease){old.url=null;const task=track(async()=>{const previous=failedReleases.get(old.lease);try{await release(old.lease);if(selected===old)selected=null;if(error===previous)error=null;notify();}catch(e){error=e;notify();throw e;}},true);notify();return task;}return Promise.resolve();}
  function openNew(){open();if(busy()||record&&!record.done)throw failure('DSHT_PACK_CREATION_PENDING','先结清当前制作');cleanDraft();base=null;draft={name:'',description:''};record=null;error=null;comparison=null;notice='';const task=retirePreview();notify();return task;}
  function acceptBase(pack){base=pack;draft={name:pack.manifest.name,description:pack.manifest.description??''};cleanDraft();}
  async function readTail(row){const pack=await binding.service.getPackSnapshot({packId:row.receipt.snapshot.manifest.id});if(!pack||pack.manifest.id!==row.receipt.snapshot.manifest.id||pack.revision!==row.receipt.snapshot.revision)throw failure('DSHT_PACK_CREATION_READBACK','已收到保存回执，但同版本素材包未读回；只继续核读，不再次保存');row.readback=pack;row.done=true;row.error=null;error=null;acceptBase(pack);notify();return row.receipt;}
  function mutation(kind,run){open();if(record&&!record.done)throw record.error||failure('DSHT_PACK_CREATION_PENDING','原保存尚未结清');
    const row={id:++sequence,kind,submitted:false,receipt:null,readback:null,error:null,done:false};record=row;notice='';notify();
    const task=binding.writeJobs.admit(token=>binding.writeJobs.execute(token,async()=>{try{if(!row.receipt){row.receipt=await run(row);}return await readTail(row);}catch(e){row.error=e;error=e;history.push({id:row.id,kind,error:e});try{report(e);}catch{}throw e;}}),ownerKey);
    return track(()=>task);
  }
  function create(name,description=''){open();if(busy()||!String(name).trim())throw failure('INVALID_INPUT','请填写素材包名称并先结清当前动作');return mutation('create',row=>{row.submitted=true;return binding.service.createPack({name,description,expectedRevision:null});});}
  function edit(packId){open();if(busy()||record&&!record.done)throw failure('DSHT_PACK_CREATION_PENDING','先结清当前制作动作');reading=true;cleanDraft();base=null;draft={name:'',description:''};record=null;error=null;comparison=null;notice='';const retired=retirePreview();notify();return track(async()=>{try{await retired;const pack=await binding.service.getPackSnapshot({packId});if(!pack||pack.manifest.id!==packId)throw failure('ASSET_UNAVAILABLE','当前包已不在素材库');if(state==='open'){acceptBase(pack);record=null;error=null;notice='';notify();}return pack;}catch(e){error=e;throw e;}finally{reading=false;notify();}},true);}
  function metadata(values){open();if(!base||record&&!record.done||busy())throw failure('DSHT_PACK_CREATION_PENDING','先打开素材包并结清当前动作');for(const key of ['name','description'])if(Object.hasOwn(values,key))draft[key]=String(values[key]);notify();}
  function select(kind,file,assetId,variantId){open();if(!base||record&&!record.done||!['backgrounds','cg'].includes(kind)||!file||typeof file.arrayBuffer!=='function')throw failure('INVALID_INPUT','先打开包，再选择背景或静态 CG 图片');
    const existing=assetId&&base.manifest.assets.find(row=>row.kind===kind&&row.id===assetId);
    if(assetId&&!existing)throw failure('ASSET_UNAVAILABLE','待替换条目已不在当前版本');
    if(variantId!==undefined&&(!existing?.variants||typeof variantId!=='string'||!variantId))throw failure('DSHT_PACK_CREATION_VARIANTS','只能替换当前条目中已存在的准确差分');
    const selectedVariantId=existing?.variants?(variantId??existing.variants.default):undefined;
    const variant=existing?.variants?.entries.find(item=>item.id===selectedVariantId);
    if(existing?.variants&&!variant)throw failure('DSHT_PACK_CREATION_VARIANTS','所选差分已不在当前版本，请重新读取素材包');
    const old=draftImages.find(row=>row.kind===kind&&row.assetId===assetId&&assetId&&row.variantId===selectedVariantId);if(old){if(!old.prepared)throw failure('DSHT_PACK_CREATION_PENDING','原图片正在读取');revoke(old);draftImages.splice(draftImages.indexOf(old),1);}
    const row={key:++sequence,kind,assetId,variantId:selectedVariantId,variantName:variant?.name,file,name:file.name,prepared:null,url:null,error:null};draftImages.push(row);notify();
    row.task=track(async()=>{try{if(kind==='cg'){row.prepared=await tools.prepareCgFiles([file]);const variant=row.prepared.variants[0],descriptor=row.prepared.blobs[variant.content.media];row.bytes=row.prepared.updates.get('media/'+variant.content.media+'.'+descriptor.ext);row.mime=descriptor.mime;}else{const image=await tools.prepareImage(file,'background',false);if(image.bytes.length>4*1024**2)throw failure('LIMIT_EXCEEDED','背景图片超过原 4 MiB 限制，请缩小图片后重新选择');row.prepared=await tools.closure(image);row.bytes=image.bytes;row.mime=image.descriptor.mime;}
      if(state==='open'&&urls?.createObjectURL)row.url=urls.createObjectURL(new Blob([row.bytes],{type:row.mime}));return row;
    }catch(e){row.error=e;error=e;throw e;}finally{notify();}},true);return row.task;
  }
  function removeDraft(key){open();if(record&&!record.done&&!(record.kind==='patch'&&!record.receipt&&record.error?.code==='REVISION_CONFLICT'))throw failure('DSHT_PACK_CREATION_PENDING','已提交保存，不能撤掉原文件');const row=draftImages.find(value=>value.key===key);if(!row||!row.prepared&& !row.error)throw failure('DSHT_PACK_CREATION_PENDING','图片仍在读取');revoke(row);draftImages.splice(draftImages.indexOf(row),1);if(error===row.error)error=null;notify();}
  async function makePatch(captured,metadataDraft,images){await Promise.all(images.map(row=>row.task));const assets=captured.manifest.assets.map(row=>({...row})),files=new Map(),blobs={};
    for(const row of images){if(row.error)throw row.error;let content;if(row.kind==='backgrounds'){Object.assign(blobs,row.prepared.blobs);for(const entry of row.prepared.files)files.set(...entry);content={media:row.prepared.hash};}
      else{Object.assign(blobs,row.prepared.blobs);for(const entry of row.prepared.updates)files.set(...entry);content={variants:{default:row.prepared.variants[0].id,entries:row.prepared.variants}};}
      if(row.assetId){const index=assets.findIndex(value=>value.kind===row.kind&&value.id===row.assetId),existing=assets[index];
        if(existing.variants){const hash=row.kind==='cg'?row.prepared.variants[0].content.media:row.prepared.hash;if(!row.variantId||!existing.variants.entries.some(variant=>variant.id===row.variantId))throw failure('DSHT_PACK_CREATION_VARIANTS','原选中差分身份已变化，不能替换另一幅图');content={variants:{...existing.variants,entries:existing.variants.entries.map(variant=>{if(variant.id!==row.variantId)return variant;const next={...variant.content,media:hash};delete next.pendingMedia;return{...variant,content:next};})}};}
        const next={...existing,...content};delete next.pendingMedia;if(row.kind==='cg')delete next.media;assets[index]=next;
      }else{const context={...captured,manifest:{...captured.manifest,assets}},id=tools.newEntryId(context,row.kind),name=tools.fileStem(row.file.name);assets.push(tools.newFileEntry(row.kind,id,name,content));}
    }
    return tools.publish(captured,{blobs,files},{...metadataDraft,assets});
  }
  function save(){open();if(reading||!base||!draft.name.trim())throw failure('INVALID_INPUT','先打开素材包并填写名称');const invalid=draftImages.find(row=>row.error);if(invalid)throw invalid.error;const captured=base,metadataDraft={...draft},images=[...draftImages];return mutation('patch',async row=>{row.input=await makePatch(captured,metadataDraft,images);row.submitted=true;return binding.service.patchPack(row.input);});}
  function continueReadback(){open();if(!record?.receipt||record.done||busy())throw failure('DSHT_PACK_CREATION_RECEIPT','只有已收到成功回执的原读尾可以继续');const failed=binding.writeJobs.getSnapshot().failures.find(value=>value.error===record.error);if(!failed)throw record.error||failure('DSHT_PACK_CREATION_PENDING','原任务未结清');return track(()=>binding.writeJobs.retryWrite(failed.id));}
  function recompare(){open();if(busy()||record?.kind!=='patch'||record.receipt||!record.submitted||record.error?.code!=='REVISION_CONFLICT')throw record?.error||failure('DSHT_PACK_CREATION_CONFLICT','只有原明确版本冲突可以重新比较');
    const row=record,failed=binding.writeJobs.getSnapshot().failures.find(value=>value.error===row.error);if(!failed)throw row.error;
    recoveryWitness??=binding.packPatchRecovery?.issue({owner:ownerKey,error:row.error,input:row.input,jobId:failed.id});if(!recoveryWitness)throw row.error;
    return track(async()=>{const fresh=await binding.service.getPackSnapshot({packId:base.manifest.id});if(!fresh||fresh.manifest.id!==base.manifest.id)throw failure('ASSET_UNAVAILABLE','原冲突包没有读回');comparison={before:base,current:fresh,draft:{...draft},jobId:failed.id};notify();return comparison;},true);
  }
  function adoptCurrent(){open();if(busy()||!comparison||record?.receipt||!recoveryWitness)throw failure('DSHT_PACK_CREATION_CONFLICT','先明确重读并比较本次版本冲突');
    const row=record,fresh=comparison.current,before=comparison.before;
    // No old whole-manifest merge: only fields actually edited by this user
    // survive; images are rebuilt against current exact asset/variant IDs.
    const nextDraft={name:draft.name!==before.manifest.name?draft.name:fresh.manifest.name,description:draft.description!==(before.manifest.description??'')?draft.description:fresh.manifest.description??''};
    for(const image of draftImages)if(image.assetId){const target=fresh.manifest.assets.find(asset=>asset.kind===image.kind&&asset.id===image.assetId);if(!target||image.variantId&&!target.variants?.entries.some(variant=>variant.id===image.variantId))throw failure('DSHT_PACK_CREATION_TARGET_GONE','当前版本已删除待替换图片或差分；先撤掉该文件再继续');}
    return track(async()=>{await binding.packPatchRecovery.settle(recoveryWitness,{owner:ownerKey,error:row.error,input:row.input,jobId:comparison.jobId});record={...row,done:true,rejected:true};base=fresh;draft=nextDraft;error=null;comparison=null;recoveryWitness=null;notice='旧保存被版本冲突拒绝；已按当前版本重新比较，尚未保存';notify();return snapshot();},true);
  }
  async function release(lease){try{await lease.release();leases.delete(lease);failedReleases.delete(lease);}catch(e){failedReleases.set(lease,e);throw e;}}
  function preview(hash){open();if(failedReleases.size)throw failedReleases.values().next().value;if(reading||!base)throw failure('ASSET_UNAVAILABLE','没有已存图片');const packId=base.manifest.id;const task=track(async()=>{const lease=await binding.previewCreationMedia({packId,hash});leases.add(lease);if(state!=='open'){await release(lease);return;}if(selected?.lease)await release(selected.lease);selected={hash,url:lease.url,lease};notify();return selected;},true);notify();return task;}
  function beginRetire(){state='closing';notify();}
  function quiesce(){if(closing)return closing;beginRetire();const retry=new Set(failedReleases.keys());const task=(async()=>{while(pending.size)await Promise.allSettled([...pending]);for(const row of draftImages)revoke(row);for(const lease of [...leases])try{if(!failedReleases.has(lease)||retry.has(lease))await release(lease);}catch{}selected=null;if(failedReleases.size)throw failedReleases.values().next().value;if(record?.error&&!record.done)throw record.error;state='prepared';notify();return{drained:true};})();closing=task;void task.then(()=>{closing=null;},()=>{closing=null;});return task;}
  function resume(){if(state!=='prepared'||pending.size||failedReleases.size)throw failure('DSHT_PACK_CREATION_NOT_PREPARED','原制作和媒体尚未结清');state='open';for(const row of draftImages)if(row.prepared&&!row.url&&urls?.createObjectURL)row.url=urls.createObjectURL(new Blob([row.bytes],{type:row.mime}));notify();}
  const ownerKey={};
  const control={snapshot,openNew,create,edit,metadata,select,removeDraft,save,continueReadback,recompare,adoptCurrent,preview,retirePreview,beginRetire,quiesce,resume,subscribe(fn){listeners.add(fn);return()=>listeners.delete(fn);}};return control;
}

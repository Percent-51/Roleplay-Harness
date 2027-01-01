const failure=(code,message)=>Object.assign(new Error(message),{code});
const types=new Set(['image/png','image/jpeg','image/webp']);

/** Exact native service is injected by the original workbench binding. */
export function createStaticImagePreview({service,collect,read=async url=>{
  const response=await fetch(url,{credentials:'same-origin'});
  if(!response.ok)throw failure('DSHT_IMAGE_HTTP','图片读取失败（HTTP '+response.status+'）。');
  return new Uint8Array(await response.arrayBuffer());
},createUrl=(bytes,mime)=>URL.createObjectURL(new Blob([bytes],{type:mime})),revokeUrl=url=>URL.revokeObjectURL(url),report=()=>{}}){
  let state='open',unknown=null,hasUnknown=false;const rows=new Set(),pending=new Set(),listeners=new Set();
  const notify=()=>{for(const fn of listeners)fn();};
  const observe=task=>{pending.add(task);void task.then(()=>{pending.delete(task);notify();},()=>{pending.delete(task);notify();});return task;};
  const emitError=error=>{try{report(error);}catch{}};
  const revoke=row=>{if(row.url){revokeUrl(row.url);row.url=null;}notify();};
  const rememberUnknown=error=>{if(!hasUnknown){hasUnknown=true;unknown=error;}};
  const gate=()=>{if(state!=='open')throw failure('DSHT_CLOSING','素材工作台正在关闭，不能预览新图片。');if(hasUnknown)throw unknown;const failed=[...rows].find(row=>row.hasReleaseError);if(failed)throw failed.releaseError;};
  async function release(row){
    if(row.releaseTask)return row.releaseTask;if(!row.ticket)return;
    const task=Promise.resolve().then(()=>service.releaseLease(row.ticket)).then(()=>{row.ticket=null;row.releaseError=null;row.hasReleaseError=false;rows.delete(row);},error=>{row.releaseError=error;row.hasReleaseError=true;emitError(error);throw error;});
    row.releaseTask=task;try{await task;}finally{row.releaseTask=null;notify();}
  }
  function retire(row){
    row.retired=true;revoke(row);
    // Initial cleanup is observed even when React unmount cannot await it.
    if(row.ticket&&!row.reading&&!row.releaseTask&&!row.hasReleaseError){const task=observe(release(row));void task.catch(()=>{});}
  }
  function select(pack,entryId){
    gate();for(const row of rows)retire(row);
    const row={packId:pack.manifest.id,revision:pack.revision,entryId,retired:false,reading:false,url:null,ticket:null,error:null,hasError:false,releaseError:null,hasReleaseError:false,task:null,releaseTask:null};rows.add(row);
    const selection={retire:()=>retire(row),snapshot:()=>({url:row.url,error:row.error,hasError:row.hasError,retired:row.retired}),decodeFailed(){
      if(row.retired)return;row.hasError=true;row.error=failure('DSHT_IMAGE_DECODE','浏览器无法显示这张图片；可在释放完成后明确重新预览。');emitError(row.error);retire(row);
    },run(){
      gate();if(row.retired)throw failure('DSHT_IMAGE_RETIRED','已经离开这张图片。');if(row.task)return row.task;
      row.task=observe((async()=>{try{
        // A new selection waits the preceding exact cleanup, never another lease.
        const prior=[...rows].filter(other=>other!==row).flatMap(other=>[other.task,other.releaseTask].filter(Boolean));
        if(prior.length)await Promise.allSettled(prior);
        gate();if(row.retired)return;
        const latest=await service.getPackSnapshot({packId:row.packId});
        if(row.retired||state!=='open')return;
        if(latest?.manifest.id!==row.packId||latest.revision!==row.revision)throw failure('DSHT_IMAGE_REVISION','素材包版本已变化，请重新载入列表后预览。');
        const entry=collect(latest).entries.find(value=>value.id===entryId);
        if(!entry)throw failure('DSHT_IMAGE_REFERENCE','这张图片不在原包声明的图像清单。');
        const blob=latest.manifest.blobs?.[entry.hash];
        if(!Object.hasOwn(latest.manifest.blobs||{},entry.hash))throw failure('DSHT_IMAGE_REFERENCE','图片媒体未在原包声明，未申请租约。');
        if(!types.has(blob?.mime))throw failure('DSHT_IMAGE_TYPE','这项媒体不属于支持的静态图片。');
        let lease;try{lease=await service.leaseMedia({packId:row.packId,hash:entry.hash});}catch(error){rememberUnknown(error);throw error;}
        if(typeof lease?.ticket!=='string'||!lease.ticket){rememberUnknown(failure('DSHT_IMAGE_LEASE_UNKNOWN','图片租约回执缺少 ticket，不能确认释放。'));throw unknown;}
        row.ticket=lease.ticket;
        if(row.retired||state!=='open')return;
        if(typeof lease.url!=='string'||!lease.url)throw failure('DSHT_IMAGE_LEASE_URL','图片租约没有读取地址。');
        row.reading=true;let bytes;try{bytes=await read(lease.url);}finally{row.reading=false;}
        if(row.retired||state!=='open')return;
        // Original media.js import validation already excludes animated PNG /
        // WebP. Do not create a second validator or re-check the installed pack.
        row.url=createUrl(bytes,blob.mime);notify();return {url:row.url,entry};
      }catch(error){row.error=error;row.hasError=true;emitError(error);throw error;}
      finally{
        if(row.retired||row.hasError||state!=='open'){revoke(row);if(row.ticket)try{await release(row);}catch(error){if(!row.hasError)throw error;}else if(!hasUnknown)rows.delete(row);}
      }})());return row.task;
    }};
    return selection;
  }
  return {collect,select,subscribe(fn){listeners.add(fn);return()=>listeners.delete(fn);},snapshot:()=>({state,pending:pending.size,unknown,hasUnknown,releaseError:[...rows].find(row=>row.hasReleaseError)?.releaseError,hasReleaseError:[...rows].some(row=>row.hasReleaseError),leases:[...rows].filter(row=>row.ticket).length}),
    async retryRelease(){gateForRelease();for(const row of [...rows].filter(value=>value.hasReleaseError))await release(row);},
    beginRetire(){state='closing';for(const row of rows)retire(row);notify();},
    async quiesce(){
      // Capture failures present before this explicit retry, not failures just made.
      const retries=[...rows].filter(row=>row.hasReleaseError&&!row.releaseTask);state='closing';for(const row of rows){row.retired=true;revoke(row);}
      while(pending.size)await Promise.allSettled([...pending]);
      for(const row of retries)if(row.ticket)try{await release(row);}catch{}
      for(const row of rows)if(row.ticket&&!row.hasReleaseError)try{await release(row);}catch{}
      const failed=[...rows].find(row=>row.hasReleaseError);if(failed)throw failed.releaseError;if(hasUnknown)throw unknown;
    },resume(){if(pending.size||[...rows].some(row=>row.ticket)||hasUnknown)throw failure('DSHT_IMAGE_DRAIN','图片读取或租约释放仍未结清。');state='open';notify();}
  };
  function gateForRelease(){if(state!=='open')throw failure('DSHT_CLOSING','关闭未完成，请明确重试关闭释放原租约。');if(hasUnknown)throw unknown;}
}

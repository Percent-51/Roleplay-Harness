// Same native assetLibrary lease owner; read-only, no import/patch/binding path.
const failure=(code,message)=>Object.assign(new Error(message),{code});

/** Original assetContentMedia/figure closure fields, with each actual ref kept
 * visible. Bundle resources are not public blob refs and stay untested. */
export function collectPackMediaReferences(pack){
  const rows=[],unsupported=[];
  const add=(hash,label)=>{if(typeof hash==='string'&&hash)rows.push({hash,label});};
  const textures=(value,label)=>{if(value&&typeof value==='object')for(const [key,item]of Object.entries(value)){
    if(key==='lut'||key==='texture')add(item,label+' / '+key);else textures(item,label+' / '+key);
  }};
  for(const asset of pack.manifest.assets||[]){
    const contents=asset.variants?asset.variants.entries.map(row=>({value:row.content,label:asset.name+' / '+row.name})): [{value:asset,label:asset.name}];
    for(const {value,label}of contents){add(value.media,label);if(asset.kind==='looks')textures(value.params,label);
      if(value.bundleKey)unsupported.push({label,kind:asset.kind,message:'Bundle 媒体由原预览检查，本次不执行或生成。'});
    }
  }
  for(const row of pack.manifest.tagIcons||[])add(row.media,'标签图标 / '+row.tag);
  for(const hash of pack.manifest.backgroundStyle?.references||[])add(hash,'背景参考图');
  for(const voice of Object.values(pack.manifest.voiceLibrary?.voices||{}))for(const source of Object.values(voice.sources||{}))
    if(source.kind==='reference-list')for(const ref of source.references||[])add(ref.media,'声音参考 / '+voice.name);
  for(const figure of Object.values(pack.figures||{})){
    add(figure.identitySettei?.board,figure.name+' / 人物设定图');
    const image=figure.extensions?.['dsh.image-character'];add(image?.referenceImage?.media,figure.name+' / 外貌参考图');
    for(const outfit of image?.outfits||[])add(outfit.characterOutfitImage?.media,figure.name+' / 服装参考图');
    for(const outfit of figure.outfits||[]){const label=figure.name+' / '+outfit.label;
      add(outfit.settei,label+' / 服装设定图');
      for(const [key,hash]of Object.entries(outfit.avatars||{}))add(hash,label+' / 头像 '+key);
      for(const [path,hash]of Object.entries(outfit.sprite?.assets||{}))add(hash,label+' / 立绘 '+path);
      for(const kind of ['live2d','spine'])if(outfit[kind])unsupported.push({label,kind,message:'模型由原预览检查，本次不加载模型 Bundle。'});
    }
  }
  return {rows,unsupported};
}

export function createPackMediaHealth({service,readMedia=async url=>{
  const response=await fetch(url,{credentials:'same-origin'});
  if(!response.ok)throw failure('DSHT_ASSET_MEDIA_HTTP','媒体读取失败（HTTP '+response.status+'）');
  // Read the actual payload without decoding, analysing or digesting it.
  if(response.body?.getReader){const reader=response.body.getReader();try{while(!(await reader.read()).done){}}finally{reader.releaseLock();}}
  else await response.arrayBuffer();
},report=()=>{}}){
  let state='open',unknownLease=null,hasUnknownLease=false;const tasks=new Set(),failedReleases=new Map();
  const observe=task=>{tasks.add(task);void task.then(()=>tasks.delete(task),()=>tasks.delete(task));return task;};
  const rememberUnknown=error=>{if(!hasUnknownLease){hasUnknownLease=true;unknownLease=error;}};
  const current=()=>{if(state!=='open')throw failure('DSHT_CLOSING','素材工作台正在关闭，不能开始核对。');if(hasUnknownLease)throw unknownLease;if(failedReleases.size)throw failedReleases.values().next().value;};
  function select({packId,revision}){
    current();let retired=false,task=null;
    const selection={retire(){retired=true;},run(){current();if(retired)throw failure('DSHT_ASSET_HEALTH_RETIRED','已离开这份素材包。');if(task)return task;
      task=observe(Promise.resolve().then(async()=>{
        const pack=await service.getPackSnapshot({packId});
        if(retired)return {retired:true};
        if(pack.manifest.id!==packId||pack.revision!==revision)throw failure('DSHT_ASSET_HEALTH_REVISION','素材包版本已变化，请重新打开后核对。');
        const refs=collectPackMediaReferences(pack),results=[],cache=new Map();
        for(const ref of refs.rows){if(retired||state!=='open'||hasUnknownLease)break;
          let outcome=cache.get(ref.hash);
          if(!outcome){let lease,ticket;
            try{if(!Object.hasOwn(pack.manifest.blobs||{},ref.hash))throw failure('DSHT_ASSET_MEDIA_REFERENCE_MISSING','素材包引用的媒体未声明，未申请租约。');
              try{lease=await service.leaseMedia({packId,hash:ref.hash});}catch(error){rememberUnknown(error);throw error;}
              if(typeof lease?.ticket!=='string'||!lease.ticket){
                const error=failure('DSHT_ASSET_MEDIA_LEASE_RECEIPT','未取得有效媒体租约回执，不能确认释放。');rememberUnknown(error);throw error;
              }
              ticket=lease.ticket;
              if(typeof lease.url!=='string'||!lease.url)throw failure('DSHT_ASSET_MEDIA_LEASE_RECEIPT','媒体租约缺少有效读取地址。');
              if(!retired&&state==='open')await readMedia(lease.url);
              outcome={status:retired||state!=='open'?'retired':'readable'};
            }catch(error){outcome={status:'failed',error,...(hasUnknownLease&&Object.is(error,unknownLease)?{leaseUnknown:true}:{})};}
            if(ticket){try{await service.releaseLease(ticket);}catch(error){
              failedReleases.set(ticket,error);report(error);
              outcome={...outcome,status:'failed',...(Object.hasOwn(outcome,'error')?{cleanupError:error}:{error})};
            }}
            cache.set(ref.hash,outcome);
          }
          results.push({...ref,...outcome});
        }
        if(retired||state!=='open')return {retired:true};
        if(!hasUnknownLease){const latest=await service.getPackSnapshot({packId});
          if(latest.manifest.id!==packId||latest.revision!==revision)throw failure('DSHT_ASSET_HEALTH_REVISION','核对期间素材包版本已变化，请重新打开后核对。');}
        return {packId,revision,rows:results,unsupported:refs.unsupported,leaseUnknown:hasUnknownLease,releasePending:failedReleases.size>0};
      }));
      const active=task;void active.then(()=>{if(task===active)task=null;},()=>{if(task===active)task=null;});return active;
    }};return selection;
  }
  return {select,beginRetire(){state='closing';},resume(){
    if(hasUnknownLease)throw unknownLease;if(tasks.size||failedReleases.size)throw failure('DSHT_ASSET_HEALTH_DRAIN','媒体核对或释放仍未结清。');state='open';
  },async quiesce(){
    state='closing';const retry=[...failedReleases.keys()];
    while(tasks.size)await Promise.allSettled([...tasks]);
    // Newly failed release is surfaced on this close, not silently retried.
    for(const ticket of retry){try{await service.releaseLease(ticket);failedReleases.delete(ticket);}catch(error){failedReleases.set(ticket,error);}}
    if(failedReleases.size)throw failedReleases.values().next().value;if(hasUnknownLease)throw unknownLease;
  },snapshot:()=>({state,pending:tasks.size,failedReleases:failedReleases.size,unknownLease,hasUnknownLease})};
}

/** A selection is retired synchronously on render, so old async results cannot
 * flash in the next pack even before React's effect cleanup. */
export function createPackMediaHealthView(React){
  const h=React.createElement;
  return function PackMediaHealth({binding,pack}){
    const ref=React.useRef(null),[,update]=React.useState(0);
    const old=ref.current;
    if(!old||old.binding!==binding||old.packId!==pack?.manifest.id||old.revision!==pack?.revision){
      old?.selection?.retire();ref.current={binding,packId:pack?.manifest.id,revision:pack?.revision,selection:null,busy:false,result:null,error:null,hasError:false,active:true};
    }
    const row=ref.current;
    React.useEffect(()=>{row.active=true;return()=>{row.active=false;row.selection?.retire();};},[row]);
    if(!pack||!binding.mediaHealth)return null;
    const lifecycle=binding.mediaHealth.snapshot(),unknown=lifecycle.hasUnknownLease===true||!!lifecycle.unknownLease;
    const message=error=>typeof error?.message==='string'&&error.message?error.message:'媒体核对失败；原读取或释放没有成功。';
    const run=()=>{if(row.busy)return;row.error=null;row.hasError=false;let task;
      try{row.selection??=binding.mediaHealth.select({packId:row.packId,revision:row.revision});task=row.selection.run();}catch(error){row.error=error;row.hasError=true;update(n=>n+1);return;}
      row.busy=true;update(n=>n+1);
      task.then(result=>{if(row.active&&ref.current===row&&!result.retired)row.result=result;},error=>{if(row.active&&ref.current===row){row.error=error;row.hasError=true;}}).finally(()=>{row.busy=false;if(row.active&&ref.current===row)update(n=>n+1);});
    };
    return h('section',{'aria-label':'媒体核对',className:'ap-hint-line','data-pack-health':row.packId},
      h('button',{type:'button',className:'ap-manage',disabled:row.busy||unknown||lifecycle.failedReleases>0,onClick:run},row.busy?'正在核对媒体…':row.result||row.hasError?'重新核对媒体':'核对媒体'),
      row.hasError&&h('p',{role:'alert'},message(row.error)),
      row.result&&h(React.Fragment,null,
        row.result.leaseUnknown&&h('p',{role:'alert'},'未取得租约回执，不能再次核对或确认关闭；请保留现场。'),
        row.result.releasePending&&h('p',{role:'alert'},'临时租约尚未释放，请明确重试关闭。'),
        !row.result.rows.length&&h('p',{role:'status'},'这份素材包没有图像或音频引用。'),
        h('ul',null,...row.result.rows.map((item,index)=>{const failed=item.status==='failed'||!!item.error;return h('li',{key:index,role:failed?'alert':undefined,'data-media-ref':item.hash},item.label+'：'+(failed?message(item.error):'可读取'),Object.hasOwn(item,'cleanupError')&&h('span',null,'；释放失败：'+message(item.cleanupError)));})),
        ...row.result.unsupported.map((item,index)=>h('p',{key:index,role:'status'},item.label+'：'+item.message))));
  };
}

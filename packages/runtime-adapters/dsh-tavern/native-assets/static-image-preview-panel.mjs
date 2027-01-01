/** A quiet image contact list; all effects belong to the injected lease owner. */
export function createStaticImagePreviewPanel(React){
  const h=React.createElement;
  return function StaticImagePanel({binding,pack}){
    const previous=React.useRef(null),[,update]=React.useState(0);
    if(!previous.current||previous.current.binding!==binding||previous.current.pack!==pack){
      previous.current?.selection?.retire();previous.current={binding,pack,selection:null,key:null,busy:false,error:null,hasError:false,active:true};
    }
    const row=previous.current,owner=binding.imagePreview,inventory=owner?.collect(pack);
    React.useEffect(()=>{row.active=true;const stop=owner?.subscribe(()=>{if(row.active)update(n=>n+1);});return()=>{row.active=false;stop?.();row.selection?.retire();};},[row,owner]);
    if(!owner)return null;
    const lifecycle=owner.snapshot(),selected=inventory.entries.find(entry=>entry.id===row.key),selection=row.selection,current=selection?.snapshot();
    const hasUnknown=lifecycle.hasUnknown===true||!!lifecycle.unknown,hasReleaseError=lifecycle.hasReleaseError===true||!!lifecycle.releaseError;
    const blocked=row.busy||lifecycle.state!=='open'||hasUnknown||hasReleaseError;
    const hasError=row.hasError||current?.hasError===true||!!current?.error,error=row.hasError?row.error:current?.error;
    const message=value=>typeof value?.message==='string'&&value.message?value.message:'图片读取或释放失败；请保留现场，按当前释放状态处理。';
    const repaint=()=>{if(row.active&&previous.current===row)update(n=>n+1);};
    function choose(entry){
      if(blocked)return;row.selection?.retire();row.error=null;row.hasError=false;row.key=entry.id;row.busy=true;
      try{row.selection=owner.select(pack,entry.id);const task=row.selection.run();
        void task.catch(error=>{row.error=error;row.hasError=true;}).finally(()=>{row.busy=false;repaint();});
      }catch(error){row.error=error;row.hasError=true;row.busy=false;}repaint();
    }
    async function retryRelease(){if(row.busy)return;const originalReleaseError=owner.snapshot().releaseError;row.busy=true;try{await owner.retryRelease();if(row.hasError&&Object.is(row.error,originalReleaseError)){row.error=null;row.hasError=false;}}catch(error){row.error=error;row.hasError=true;}finally{row.busy=false;repaint();}}
    return h('section',{'aria-label':'静态图像',className:'ua-image-workbench','data-static-image-pack':pack.manifest.id},
      h('h4',null,'图像'),
      !inventory.entries.length&&h('p',{role:'status'},'这份包没有可直接查看的静态图像引用。'),
      inventory.entries.length>0&&h('div',{className:'ua-image-columns'},
        h('ul',{className:'ua-image-list'},inventory.entries.map(entry=>h('li',{key:entry.id},
          h('button',{type:'button','aria-pressed':row.key===entry.id,disabled:blocked,onClick:()=>choose(entry),'data-image-entry':entry.id},entry.label),
          h('span',{className:'ua-meta'},entry.keys.join(' / '))))),
        h('figure',{className:'ua-image-preview','aria-busy':row.busy},
          current?.url&&!current.retired?h('img',{key:current.url,src:current.url,alt:selected?.label||'原素材图片',onLoad:repaint,onError:()=>{if(row.selection!==selection)return;selection.decodeFailed();repaint();},'data-static-image':selected?.id}):
            h('p',{role:'status'},row.busy?'正在读取原图片…':selected?'图片已撤下；可明确重新预览。':'选择一张图片查看原图。'),
          selected&&h('figcaption',null,selected.label,h('span',{className:'ua-meta'},selected.keys.join(' / '))),
          selected&&!row.busy&&h('button',{type:'button',disabled:blocked,onClick:()=>choose(selected)},'重新预览这张图片'))),
      hasError&&h('p',{role:'alert'},message(error)),
      hasReleaseError&&h('div',null,h('p',{role:'alert'},'图片租约释放失败：'+message(lifecycle.releaseError)),
        lifecycle.state==='open'?h('button',{type:'button',disabled:row.busy,onClick:retryRelease},'重试释放这张图片'):h('p',{role:'status'},'请明确重试关闭，只释放原图片租约。')),
      hasUnknown&&h('p',{role:'alert'},'原图片租约回执未确认；保留现场，不再次申请或冒称已释放。'),
      inventory.unsupported.map((item,index)=>h('p',{key:index,role:'status'},item.label+'：'+item.message)));
  };
}

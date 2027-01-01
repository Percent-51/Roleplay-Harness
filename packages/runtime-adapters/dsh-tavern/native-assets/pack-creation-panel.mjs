export function createPackCreationPanel(React){
  const h=React.createElement;
  function ExistingImage({asset,control,disabled,previewBlocked,invoke}){
    const [variantId,setVariantId]=React.useState(asset.variants?.default),mounted=React.useRef(false),current=React.useRef(null);
    current.current={asset,control,variantId,disabled,previewBlocked};
    React.useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
    const valid=()=>mounted.current&&current.current.asset===asset&&current.current.control===control&&current.current.variantId===variantId&&!current.current.disabled;
    const variant=asset.variants?.entries.find(row=>row.id===variantId),media=asset.variants?variant?.content.media:asset.media;
    const selectVariant=event=>{if(!valid()||current.current.previewBlocked)return;const next=event.target.value;if(!asset.variants.entries.some(row=>row.id===next))return;setVariantId(next);invoke(()=>control.retirePreview());};
    return h('li',{'data-creation-asset':asset.kind+'/'+asset.id},h('span',null,asset.name),
      asset.variants&&h('label',null,'差分',h('select',{'aria-label':'选择差分 · '+asset.name,value:variantId,disabled:disabled||previewBlocked,onChange:selectVariant,style:{font:'inherit',color:'inherit',minHeight:44,padding:'8px 10px',maxWidth:'100%',background:'var(--bg-elevated,#fff)',border:'1px solid var(--border-strong,#b4c9e4)',borderRadius:'var(--radius-sm,10px)'}},...asset.variants.entries.map(row=>h('option',{key:row.id,value:row.id},(row.name||row.id)+' · '+row.id+(row.id===asset.variants.default?'（原默认）':''))))),
      h('button',{type:'button',disabled:disabled||previewBlocked||!media,onClick:()=>{if(valid()&&!current.current.previewBlocked)invoke(()=>control.preview(media));}},asset.variants?'预览所选差分':'预览已存图片'),
      h('label',null,asset.variants?'替换所选差分':'替换默认图片',h('input',{type:'file',accept:'.png,.webp,.jpg,.jpeg,.gif,.bmp,.avif',disabled:disabled||!!asset.variants&&!variant,onChange:event=>{const file=event.target.files?.[0];event.target.value='';if(file&&valid())invoke(()=>control.select(asset.kind,file,asset.id,asset.variants?variantId:undefined));}})));
  }
  return function PackCreationPanel({binding,onSaved,onClose}){
    const control=binding.packCreation,[view,setView]=React.useState(()=>control.snapshot()),[newName,setNewName]=React.useState(''),[newDescription,setNewDescription]=React.useState(''),[actionError,setActionError]=React.useState(null);
    React.useEffect(()=>{setView(control.snapshot());return control.subscribe(()=>setView(control.snapshot()));},[control]);
    const invoke=run=>{setActionError(null);let task;try{task=run();}catch(error){setActionError(error);return;}void Promise.resolve(task).catch(error=>setActionError(error));},disabled=view.state!=='open'||view.reading||!!view.record&&!view.record.done;
    const runSave=()=>invoke(()=>control.save().then(()=>onSaved?.()));
    const original=view.base?.manifest;
    return h('section',{'data-pack-creation':true,className:'ua-create'},
      h('header',{className:'ua-create-head'},h('div',null,h('h3',null,original?'制作 '+original.name:'新建素材包'),h('p',null,'背景与静态 CG · 选择图片先预览，明确保存才写入')),h('button',{type:'button',disabled:view.busy||!!view.record&&!view.record.done,onClick:()=>invoke(()=>control.retirePreview().then(()=>onClose?.()))},'返回素材列表')),
      view.reading?h('p',{role:'status'},'正在读取所选素材包…'):!original?h('form',{onSubmit:event=>{event.preventDefault();invoke(()=>control.create(newName,newDescription).then(()=>onSaved?.()));}},
        h('label',null,'素材包名称',h('input',{value:newName,disabled:disabled||view.busy,onChange:event=>setNewName(event.target.value),required:true})),
        h('label',null,'说明',h('textarea',{value:newDescription,disabled:disabled||view.busy,onChange:event=>setNewDescription(event.target.value)})),
        h('button',{type:'submit',disabled:disabled||view.busy||!newName.trim()},'明确新建素材包')):
      h(React.Fragment,null,
        h('div',{className:'ua-create-metadata'},h('label',null,'素材包名称',h('input',{value:view.draft.name,disabled:disabled||view.busy,onChange:event=>control.metadata({name:event.target.value})})),h('label',null,'说明',h('textarea',{value:view.draft.description,disabled:disabled||view.busy,onChange:event=>control.metadata({description:event.target.value})}))),
        h('section',{'aria-label':'添加图片'},h('h4',null,'添加图片'),h('div',{className:'ua-create-pickers'},...['backgrounds','cg'].map(kind=>h('label',{key:kind},kind==='backgrounds'?'添加背景':'添加静态 CG',h('input',{type:'file',accept:'.png,.webp,.jpg,.jpeg,.gif,.bmp,.avif',disabled,onChange:event=>{const file=event.target.files?.[0];event.target.value='';if(file)invoke(()=>control.select(kind,file));}}))))),
        h('section',{'aria-label':'当前图片'},h('h4',null,'当前图片'),h('ul',null,...original.assets.filter(asset=>['backgrounds','cg'].includes(asset.kind)).map(asset=>h(ExistingImage,{key:original.id+'/'+view.base.revision+'/'+asset.kind+'/'+asset.id,asset,control,disabled:disabled||view.busy,previewBlocked:view.hasReleaseError,invoke})))),
        view.preview?.url&&h('figure',{className:'ua-create-preview'},h('img',{src:view.preview.url,alt:'已保存图片预览'})),
        view.hasReleaseError&&h('div',null,h('p',{role:'alert'},'原图片租约尚未释放，先重试释放再预览。'),h('button',{type:'button',disabled:view.state!=='open'||view.busy,onClick:()=>invoke(()=>control.retirePreview())},'重试释放原图片')),
        h('section',{'aria-label':'本次差额'},h('h4',null,'本次差额'),
          original.name!==view.draft.name&&h('p',null,'包名称：',original.name,' → ',view.draft.name),
          (original.description??'')!==view.draft.description&&h('div',null,h('p',null,'说明：'),h('del',null,original.description||'空'),h('ins',null,view.draft.description||'空')),
          ...view.images.map(row=>h('article',{key:row.key,className:'ua-create-draft'},h('p',null,(row.assetId?'替换':'新增')+' '+(row.kind==='cg'?'CG':'背景')+' · '+row.name+(row.variantId?' → '+(row.variantName||row.variantId)+' · '+row.variantId:'')),row.url&&h('img',{src:row.url,alt:'尚未保存的 '+row.name}),!row.prepared&&!row.error&&h('p',{role:'status'},'正在读取图片…'),row.error&&h('p',{role:'alert'},row.error.message),h('button',{type:'button',disabled:view.state!=='open'||disabled&&view.record?.error?.code!=='REVISION_CONFLICT'||!row.prepared&&!row.error,onClick:()=>invoke(()=>control.removeDraft(row.key))},'撤掉本次图片')))),
        h('button',{type:'button',className:'ua-create-save',disabled:disabled||!view.draft.name.trim()||view.images.some(row=>row.error),onClick:runSave},view.busy?'保存前正在结清…':'明确保存本次差额')),
      view.record?.receipt&&h('p',{role:'status'},'已收到原保存回执：'+view.record.receipt.status),
      view.record?.done&&!view.record.rejected&&h('p',{role:'status'},'原保存与同版本核读已完成'),
      view.notice&&h('p',{role:'status'},view.notice),
      view.error&&h('div',{role:'alert'},h('p',null,view.error.message),view.error.code&&h('details',null,h('summary',null,'技术详情'),h('code',null,view.error.code))),
      actionError&&actionError!==view.error&&h('p',{role:'alert'},actionError.message),
      view.record?.receipt&&!view.record.done&&h('button',{type:'button',disabled:view.busy||view.state!=='open',onClick:()=>invoke(()=>control.continueReadback().then(()=>onSaved?.()))},'只继续原核读'),
      view.record?.error?.code==='REVISION_CONFLICT'&&!view.record.receipt&&h('button',{type:'button',disabled:view.busy||view.state!=='open',onClick:()=>invoke(()=>control.recompare())},'重读当前版本并重新比较'),
      view.comparison&&h('section',{'aria-label':'版本冲突比较'},h('h4',null,'版本冲突：原基线、当前版本、本次稿'),h('pre',null,JSON.stringify({before:view.comparison.before.manifest,current:view.comparison.current.manifest,draft:view.comparison.draft,images:view.images.map(row=>({kind:row.kind,assetId:row.assetId,variantId:row.variantId,variantName:row.variantName,name:row.name}))},null,2)),h('button',{type:'button',disabled:view.busy||view.state!=='open',onClick:()=>invoke(()=>control.adoptCurrent())},'以当前版本继续编辑')));
  };
}

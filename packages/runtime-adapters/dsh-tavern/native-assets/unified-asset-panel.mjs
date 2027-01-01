import {createPackMediaHealthView} from './pack-media-health.mjs';

const audioKinds = new Set(['music','sfx','ambience']);
const kindLabels = {music:'音乐',sfx:'音效',ambience:'环境音',backgrounds:'背景',cg:'CG',props:'物品',figures:'人物',looks:'滤镜',widgets:'模组',videos:'视频'};
const fixedPacks = [['41818b6c-9c54-4b73-8f3a-0e6ea5ba9e36','通用 BGM'],['2f3f4666-0098-4a45-9d07-9ff0cc42d1b2','通用音效']];
const fail=(code,message)=>Object.assign(new Error(message),{code});

/** Own UI over the original installed catalogue. No card write or new player. */
export function createUnifiedAssetPanel(React,{preview,App}) {
  if(typeof preview?.useAudioPreview!=='function'||typeof preview?.entryView!=='function')
    throw fail('DSHT_ASSET_PREVIEW_MISSING','本版原素材试听接口尚未供齐');
  const h=React.createElement, Health=createPackMediaHealthView(React);

  function AudioEntries({binding,pack}) {
    const audio=preview.useAudioPreview(binding,pack.manifest.id);
    const entries=(pack.manifest.assets||[]).filter(asset=>audioKinds.has(asset.kind));
    return h('section',{'aria-label':'音频清单'},h('h4',null,'音频'),
      !entries.length&&h('p',{role:'status'},'这份包没有音乐、音效或环境音。'),
      h('ul',{className:'ua-media-list'},entries.map(asset=>{
        const value=preview.entryView(asset),id=asset.kind+'/'+asset.id;
        const current=audio.state?.id===id?audio.state:null,on=current?.status==='playing'||current?.status==='loading';
        return h('li',{key:id,'data-unified-media':id},h('div',null,h('strong',null,asset.name||asset.id),h('p',null,kindLabels[asset.kind],value.directorNote?' · '+value.directorNote:'')),
          h('button',{type:'button',disabled:!value.media,'aria-pressed':!!on,'aria-label':(on?'停止试听 ':'试听 ')+(asset.name||asset.id),onClick:()=>audio.toggle(asset)},on?'停止试听':'试听'),
          current?.status==='loading'&&h('p',{role:'status'},'正在准备原音频…'),
          current?.status==='playing'&&h('p',{role:'status'},'正在试听'),
          current?.status==='error'&&h('p',{role:'alert'},current.error));
      })));
  }

  function Detail({binding,row}) {
    const [state,setState]=React.useState({loading:true,pack:null,error:null});
    React.useEffect(()=>{
      let active=true;
      Promise.resolve().then(()=>binding.service.getPackSnapshot({packId:row.packId})).then(pack=>{
        if(!pack)throw fail('DSHT_ASSET_PACK_MISSING','这份素材包已不在当前库，请重新载入列表。');
        if(pack.manifest.id!==row.packId||pack.revision!==row.revision)
          throw fail('DSHT_ASSET_DETAIL_REVISION','素材包版本已变化，请重新载入列表后打开。');
        if(active)setState({loading:false,pack,error:null});
      },error=>{if(active)setState({loading:false,pack:null,error});}).catch(error=>{
        if(active)setState({loading:false,pack:null,error});
      });
      return()=>{active=false;};
    },[binding,row.packId,row.revision]);
    if(state.loading)return h('p',{role:'status'},'正在读取素材包详情…');
    if(state.error)return h('p',{role:'alert'},state.error.message);
    const pack=state.pack,manifest=pack.manifest;
    const other=(manifest.assets||[]).filter(asset=>!audioKinds.has(asset.kind));
    return h('article',{'data-unified-pack-detail':manifest.id},h('h3',null,manifest.name),
      manifest.description&&h('p',null,manifest.description),h('p',{className:'ua-meta'},'版本：',pack.revision),
      (pack.diagnostics||[]).map((item,index)=>h('p',{key:index,role:'alert'},item.message||item.code)),
      h(Health,{binding,pack}),h(AudioEntries,{binding,pack}),
      h('section',{'aria-label':'其它素材清单'},h('h4',null,'其它素材'),
        !other.length&&h('p',null,'没有其它素材条目。'),
        h('ul',null,other.map(asset=>h('li',{key:asset.kind+'/'+asset.id},(kindLabels[asset.kind]||asset.kind)+' · '+(asset.name||asset.id))))),
      h('section',{'aria-label':'许可与来源'},h('h4',null,'许可与来源'),
        h('p',null,'包内声明如下；未声明时请向来源确认使用许可。'),
        h('pre',{className:'ua-credits'},JSON.stringify({license:manifest.license??null,credits:manifest.credits??null},null,2))));
  }

  function FixedAudio({binding,onImported}) {
    const [rows,setRows]=React.useState({}),live=React.useRef(true),pending=React.useRef(new Set());
    React.useEffect(()=>{live.current=true;return()=>{live.current=false;};},[binding]);
    const update=(id,value)=>{if(live.current)setRows(previous=>({...previous,[id]:{...previous[id],...value}}));};
    async function run(id,importing) {
      if(pending.current.has(id))return;
      pending.current.add(id);update(id,{busy:true});
      try {
        if(importing){
          // Read first. Unknown/committed-but-unconfirmed is never a second install.
          const status=await binding.readBoundAudioImportStatus(id);update(id,{status});
          if(status.state!=='missing'&&status.state!=='failed')return;
          // A failed status read is not permission to write.
          if(status.state==='failed')return;
          await binding.importBoundAudio(id);
          const confirmed=await binding.readBoundAudioImportStatus(id);
          update(id,{status:confirmed,error:null});onImported();
        }else update(id,{status:await binding.readBoundAudioImportStatus(id)});
      }catch(error){update(id,{error});}
      finally{pending.current.delete(id);update(id,{busy:false});}
    }
    if(typeof binding.importBoundAudio!=='function'||typeof binding.readBoundAudioImportStatus!=='function')
      return h('p',{role:'status'},'本实例未配置固定绑定音频导入；已有素材仍可查看和试听。');
    return h('section',{'aria-label':'固定绑定音频'},h('h3',null,'绑定音频包'),h('p',null,'明确选择才导入。核对未知回执不会再次安装。'),fixedPacks.map(([id,name])=>{
      const row=rows[id]||{},blocked=row.status&&row.status.state!=='missing';
      return h('div',{key:id,'data-fixed-audio-pack':id,className:'ua-fixed-pack'},h('strong',null,name),
        h('button',{type:'button',disabled:row.busy,onClick:()=>run(id,false)},row.busy?'正在结清…':'核对 '+name+' 状态'),
        h('button',{type:'button',disabled:row.busy||blocked,onClick:()=>run(id,true)},'明确导入 '+name),
        row.status&&h('p',{role:'status','data-bound-audio-state':row.status.state},row.status.message),
        row.status?.error&&h('p',{role:'alert','data-bound-audio-error':row.status.error.code},row.status.error.message),
        row.error&&h('p',{role:'alert'},row.error.message));
    }));
  }

  return function UnifiedAssetPanel({binding}) {
    const [list,setList]=React.useState({loading:true,rows:[],error:null}),[selected,setSelected]=React.useState(null),[query,setQuery]=React.useState(''),[reload,setReload]=React.useState(0),[advanced,setAdvanced]=React.useState(false);
    const currentSelection=React.useRef(null);
    currentSelection.current=selected&&list.rows.find(value=>value.packId===selected);
    const refresh=()=>setReload(value=>value+1);
    React.useEffect(()=>{
      let active=true;
      setList(previous=>({...previous,loading:true}));
      Promise.resolve().then(()=>binding.service.listPackSummaries()).then(rows=>{if(active)setList({loading:false,rows,error:null});},error=>{if(active)setList(previous=>({...previous,loading:false,error}));});
      const stop=binding.service.subscribe?.(event=>{if(!active)return;
        const selectedRow=currentSelection.current;
        if(event?.type==='reset'||event?.type==='unavailable'||selectedRow&&event?.packId===selectedRow.packId&&event.revision!==selectedRow.revision)setSelected(null);
        refresh();
      });
      return()=>{active=false;stop?.();};
    },[binding,reload]);
    const row=selected&&list.rows.find(value=>value.packId===selected);
    const shown=list.rows.filter(value=>!query||(value.name||value.packId).toLocaleLowerCase().includes(query.toLocaleLowerCase()));
    if(advanced)return h('section',{'data-unified-assets-advanced':true},h('button',{type:'button',onClick:()=>setAdvanced(false)},'返回自家素材面板'),h(App,{enabled:true,binding}));
    return h('section',{'data-unified-assets':true,className:'ua-workbench'},
      h('header',{className:'ua-head'},h('div',null,h('h2',null,'素材与音频'),h('p',null,'已装素材 · 原库与原试听。当前是全局管理，不写本卡绑定。')),
        h('button',{type:'button',onClick:()=>setAdvanced(true)},'高级原生管理（兼容）')),
      h(FixedAudio,{binding,onImported:refresh}),
      h('div',{className:'ua-columns'},h('section',{'aria-label':'已装素材包',className:'ua-pack-list'},
        h('h3',null,'已装素材包'),h('label',null,'查找素材包',h('input',{type:'search',value:query,onChange:event=>setQuery(event.target.value)})),
        h('button',{type:'button',disabled:list.loading,onClick:refresh},'重新载入列表'),
        list.loading&&h('p',{role:'status'},'正在读取已装素材包…'),list.error&&h('p',{role:'alert'},list.error.message),
        !list.loading&&!shown.length&&h('p',{role:'status'},query?'没有匹配的素材包。':'当前库没有已装素材包。'),
        h('ul',null,shown.map(value=>h('li',{key:value.packId},value.error?h('p',{role:'alert'},value.packId+'：'+value.error.message):
          h('button',{type:'button','aria-pressed':selected===value.packId,onClick:()=>setSelected(value.packId)},
            h('strong',null,value.name||value.packId),h('span',{className:'ua-meta'},Object.entries(value.counts||{}).map(([kind,count])=>(kindLabels[kind]||kind)+' '+count).join(' · '))))))),
      h('section',{className:'ua-detail','aria-label':'选中素材包'},row&&!row.error?h(Detail,{key:row.packId+'@'+row.revision,binding,row}):h('p',{role:'status'},'选择一份已装素材包查看详情与试听。'))));
  };
}

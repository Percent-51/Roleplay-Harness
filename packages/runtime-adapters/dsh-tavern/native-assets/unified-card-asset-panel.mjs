import {createUnifiedAssetPanel} from './unified-asset-panel.mjs';
import {createCardAssetViewBinding} from './card-asset-view-binding.mjs';
const states=[['card','本卡使用'],['global','全局使用'],['off','关闭']];

/** Same execution document, same original Stage writer and workbench binding. */
export function createUnifiedCardAssetPanel(React,{packUi,report=()=>{}}){
  const h=React.createElement,Panel=createUnifiedAssetPanel(React,{preview:packUi.assetPreview,App:packUi.App});
  function ScopePanel({row,nav}){
    const {binding,cardPath,sessionId}=row,[,update]=React.useState(0);
    React.useEffect(()=>{row.active=true;return()=>{row.active=false;};},[row]);
    const original=packUi.cardAssets;
    if(!cardPath||!sessionId||!original?.useStageWriter)throw Object.assign(new Error('本卡素材需要同作品的真实存档和原舞台服务'),{code:'DSHT_CARD_ASSET_SCOPE'});
    const cardState=original.useLoad(row.viewBinding,async()=>{
      await row.viewBinding.loadSettings();
      return {card:await row.viewBinding.rpc('getCardAssetBindings',{path:cardPath,metadataOnly:true}),packs:await original.loadPackRows(row.viewBinding)};
    },[cardPath,sessionId]);
    const writer=original.useStageWriter(row.viewBinding,cardPath,cardState,sessionId),extension=writer.extension;
    const packs=cardState.value?.packs?.filter(value=>!value.error)||[];
    const context=cardState.value?{binding:row.viewBinding,ext:extension||{schemaVersion:1,assetBindings:{boundPackIds:[]}},fresh:!extension,writer,packs,path:cardPath,sessionId}:null;
    const scope=original.usePackScope({binding:row.viewBinding,ctx:context,packs});
    React.useEffect(()=>binding.service.subscribe?.(()=>{if(row.active&&!row.busy)void cardState.reload();}),[row]);
    const jobState=()=>binding.writeJobs?.getSnapshot();
    React.useEffect(()=>{
      if(!row.previousTask)return;
      void row.previousTask.then(()=>{if(row.active)update(value=>value+1);},()=>{if(row.active)update(value=>value+1);});
    },[row]);
    const otherPending=!!jobState()?.pending&&!row.busy;
    const blocked=()=>!context||row.busy||!!row.error||!binding.writeJobs?.isOpen()||!!jobState()?.pending||!!jobState()?.failures.length;
    function choose(id,next){
      if(!row.active||blocked())return;
      row.busy=true;row.lastFailure=null;update(value=>value+1);
      const task=(async()=>{try{
        await scope.set(id,next);
        // scope.set preserves the original UI catch. Its original job ledger
        // remains authoritative; a successful unrelated read cannot clear it.
        const failure=binding.writeJobs.getSnapshot().failures[0]?.error;
        if(failure||row.lastFailure){
          // A conflict recovered by original writer has no failed job and a
          // saved revision, so it remains a normal successful action.
          if(!failure&&row.lastFailure?.code==='REVISION_CONFLICT')row.lastFailure=null;
          else throw failure||row.lastFailure;
        }
      }catch(error){row.error=error;try{report(error);}catch{}}
      finally{row.busy=false;if(row.active)update(value=>value+1);}})();
      row.task=task;return task;
    }
    const renderActions=summary=>h('div',{className:'ua-card-actions','data-card-pack':summary.packId},
      h('p',{className:'ua-meta'},context?'当前：'+(states.find(([value])=>value===scope.stateOf(summary.packId))?.[1]||'关闭'):'正在核对本卡绑定…'),
      h('div',{role:'group','aria-label':(summary.name||summary.packId)+' 使用范围'},states.map(([value,label])=>h('button',{key:value,type:'button','aria-pressed':!!context&&scope.stateOf(summary.packId)===value,disabled:blocked(),onClick:()=>choose(summary.packId,value)},label))));
    return h('section',{'data-unified-card-assets':true},
      h('header',{className:'ua-card-head'},h('h2',null,'本卡素材'),h('p',null,'对当前作品使用素材；切换范围沿原卡片保存，原存档不重建。')),
      cardState.error&&h('p',{role:'alert'},cardState.error),
      row.busy&&h('p',{role:'status'},'正在保存使用范围…'),
      otherPending&&h('p',{role:'status'},'同实例上一笔素材保存尚未结清，等待原保存结束。'),
      !row.error&&!!jobState()?.failures.length&&h('p',{role:'status'},'同实例仍有未结清的素材保存，请先处理原保存结果。'),
      row.error&&h('p',{role:'alert','data-card-save-error':row.error.code||''},row.error.message+'；本次保存未确认，保留现场，不再次派送。'),
      h(Panel,{binding:row.viewBinding,renderPackActions:renderActions,heading:'可用素材',contextLabel:'本卡使用只影响当前作品；全局使用影响所有卡。',advancedProps:{sessionId,cardPath,nav}}));
  }
  return function CardAssetPanel({binding,cardPath,sessionId,nav}){
    const identity=React.useRef(null),sequence=React.useRef(0),[,refresh]=React.useState(0),mounted=React.useRef(true);
    React.useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
    const previous=identity.current;
    if(!previous||previous.binding!==binding||previous.cardPath!==cardPath||previous.sessionId!==sessionId){
      if(previous)previous.active=false;
      const row={binding,cardPath,sessionId,key:++sequence.current,active:true,busy:false,error:null,previousTask:previous?.task};
      row.viewBinding=createCardAssetViewBinding({binding,onRecoverySettled:()=>{if(mounted.current)refresh(value=>value+1);},onFailure:error=>{
        // Failed CAS conflicts may be recovered once by the original writer.
        // Preserve this Error for the final action outcome, not as a new ledger.
        row.lastFailure=error;
      }});identity.current=row;
    }
    return h(ScopePanel,{key:identity.current.key,row:identity.current,nav});
  };
}

const fail=target=>Object.assign(new Error('历史工坊接头不唯一或已漂移：'+target),{code:'DSHT_WORKSHOP_HISTORY_SOURCE',target});
export function historyOnce(source,before,after,target){if(typeof source!=='string'||source.split(before).length!==2)throw fail(target);return source.replace(before,()=>after);}
/** Add observability to the original client's sole actions Map. No facade
 * action ledger, generation token, retry policy or model path is introduced. */
export function projectHistoricalDirectorObservation(source,target){
 const once=(before,after)=>source=historyOnce(source,before,after,target);
 once('const actions = new Map(); let closing = false;',`const actions = new Map(); let closing = false;
  const listeners=new Set();let snapshot=Object.freeze({closing:false,actions:Object.freeze([])});
  function publish(row,patch){if(row&&patch)Object.assign(row,patch);snapshot=Object.freeze({closing,actions:Object.freeze([...actions.values()].map(value=>Object.freeze({turn:value.turn,requestId:value.requestId??null,stopId:value.stopId??null,status:value.status??'accepted',leaseReleased:value.leaseReleased,error:value.error??null,isCurrent:()=>actions.get(key(identity.sessionId,value.turn))===value})))});for(const fn of listeners){try{fn();}catch{}}}
  function accept(row,result){if(result?.requestId!==row.requestId||result?.stopId!==row.stopId||result?.turn!==row.turn||result?.sessionId!==identity.sessionId||typeof result?.leaseReleased!=='boolean')throw fail('DSHT_DIRECTOR_ACTION_REPLY');publish(row,{status:result.status,leaseReleased:result.leaseReleased,error:result.error??null});return result;}`);
 once('const row={turn:args.turn,leaseReleased:false};',"const row={turn:args.turn,leaseReleased:false,status:'accepted'};");
 once("row.accepted=call('render:historicalDirectorRetry'", "row.accepted=Promise.resolve().then(()=>call('render:historicalDirectorRetry'");
 once('guidance:args.guidance??\'\'}).then(accepted=>',"guidance:args.guidance??''})).then(accepted=>");
 once('Object.assign(row,{requestId:accepted.requestId,stopId:accepted.stopId,leaseReleased:accepted.leaseReleased});','Object.assign(row,{requestId:accepted?.requestId,stopId:accepted?.stopId});');
 once("if(!row.requestId||!row.stopId)throw fail('DSHT_DIRECTOR_ACTION_REPLY');return accepted;});", "if(!row.requestId||!row.stopId)throw fail('DSHT_DIRECTOR_ACTION_REPLY');return accept(row,accepted);}).catch(error=>{publish(row,{status:'unknown',error});throw error;});");
 once('actions.set(id,row);','actions.set(id,row);publish(row);');
 once('result = await read(row);',"try{result = accept(row,await read(row));}catch(error){publish(row,{status:'unknown',error});throw error;}");
 once('if (actions.get(id) === row) row.leaseReleased = true;','if (actions.get(id) === row) publish(row,{leaseReleased:true});');
 once('row.leaseReleased = true; return result;', 'accept(row,result); return result;');
 once("return Object.freeze({ retry, stop, async close() { closing = true; return call('render:historicalDirectorClose', identity); },",`return Object.freeze({ retry, stop, subscribe(fn){listeners.add(fn);return()=>listeners.delete(fn);},getSnapshot:()=>snapshot,
    async inspect(args,sessionId){check(sessionId);const row=actions.get(key(sessionId,args?.turn));if(!row||!row.requestId||!row.stopId||args.requestId!==row.requestId||args.stopId!==row.stopId)throw fail('DSHT_DIRECTOR_ACTION_NOT_FOUND');try{return accept(row,await read(row));}catch(error){publish(row,{status:'unknown',error});throw error;}},
    async close() { closing = true;publish(); return call('render:historicalDirectorClose', identity); },`);
 return source;
}

export function projectWorkshopHistoryPermanent(source,target){
 const once=(before,after)=>source=historyOnce(source,before,after,target);
 source="import {mountWorkshopHistoryDirector} from './workshop-history-director-panel.mjs';\n"+source;
 once('return await galWork.mount({...input,historicalDirector,beforeRuntime:', 'const mounted=await galWork.mount({...input,historicalDirector,beforeRuntime:');
 const seam='await input.beforeRuntime();packLifetime.sealBootstrap();}});';
 once(seam,seam+`
      if(!historicalDirector)return mounted;
      let historyPanel;
      try{historyPanel=mountWorkshopHistoryDirector({React:modules.React,ReactDOM:modules.ReactDOM,root:input.root,client:historicalDirector,sessionId:identity.sessionId,readCue:(args,id)=>originalSessionRpc('getStageDirection',args,id)});}
      catch(error){try{await mounted.prepare('prepareClose');await mounted.retire();}catch(cleanupError){error.cleanupError=cleanupError;}throw error;}
      return {...mounted,openHistoryDirector:()=>historyPanel.open(),
        async prepare(kind){if(kind!=='beforeSubmit')historyPanel.beginRetire();const task=mounted.prepare(kind);if(kind!=='beforeSubmit'){const results=await Promise.allSettled([task,historyPanel.quiesce()]);const rejected=results.find(value=>value.status==='rejected');if(rejected)throw rejected.reason;return results[0].value;}return task;},
        async retire(){const result=await mounted.retire();historyPanel.dispose();return result;}};`);
 return source;
}

export function projectWorkshopHistoryExecution(source,target){
 return historyOnce(source,'  async function command(command) {',`  async function command(command) {
    if(command.kind==='openHistoryDirector'){if(prepared||frozen||!galOwner?.openHistoryDirector)throw Object.assign(new Error('历史演出面板尚未连接'),{code:'DSHT_DIRECTOR_CAPABILITY_MISSING'});return galOwner.openHistoryDirector();}`,target);
}

export function projectWorkshopHistoryRender(source,target){
 const seam='    beforeSubmit: ({ ticket }) => command(ticket, \'beforeSubmit\'),';
 return historyOnce(source,seam,`    openHistoryDirector({ticket}){const entry=current(ticket);const surface=entry.surfaces.get('@native-execution');if(!surface?.documentId||!surface.ready||surface.value.kind!=='execution'||entry.prepared)throw runtimeError('DSHT_DIRECTOR_DOCUMENT_STALE','请先从同作品存档进入原执行文档');this.authorizeSubmission({ticket,surfaceId:'@native-execution',documentId:surface.documentId,surfaceVersion:surface.version});return command(ticket,'openHistoryDirector',new Set(['@native-execution']));},
`+seam,target);
}

/** Root supplies only the already-selected work/session. The child performs
 * the native ticket lookup and the original execution command owns its ACK. */
export function projectWorkshopHistoryRoot(source,target){
 const once=(before,after)=>source=historyOnce(source,before,after,target);
 once('  nativeAssetWorkbench,','  nativeAssetWorkbench,\n  workshopHistoryNavigation,');
 once('  const assetWorkbenchReady=',`  const historyNavigationPending=useRef(false),[historyNavigationError,setHistoryNavigationError]=useState<any>(null);
  const historyNavigationReady=typeof workshopHistoryNavigation?.open==='function';
  const readHistoryNavigationScope=()=>historyNavigationReady&&play?.runtimeId==='dsh-tavern'&&workshopSelectedWork?.runtimeId===play.runtimeId&&workshopSelectedWork.workId===play.workId&&play.sessionId?{workId:play.workId,sessionId:play.sessionId}:null;
  const openHistoryDirector=async()=>{
    const selected=readHistoryNavigationScope();if(historyNavigationPending.current||!selected)return;
    const service=workshopHistoryNavigation;
    historyNavigationPending.current=true;setHistoryNavigationError(null);
    try{const snapshot=controller.getSnapshot(),current=snapshot.play;
      if(storyCapturePendingRef.current||snapshot.operation||snapshot.playOperation||snapshot.manager||snapshot.stale||workshopLoopBusyRef.current||creatorWorkbench?.hasPendingCurrentAuthor?.()
        ||current?.runtimeId!=='dsh-tavern'||current.workId!==selected.workId||current.sessionId!==selected.sessionId)return;
      await service.open(selected);
      const after=controller.getSnapshot().play;
      if(after?.runtimeId==='dsh-tavern'&&after.workId===selected.workId&&after.sessionId===selected.sessionId)setNav('play');
    }catch(error){setHistoryNavigationError(error);}finally{historyNavigationPending.current=false;}
  };
  const assetWorkbenchReady=`);
 once('            storyCapture: storyCaptureReady',`            historyDirector: readHistoryNavigationScope()?{disabled:operating||workshopLoopBusy||currentAuthorPending||assetWorkbenchOpen,onClick:()=>void openHistoryDirector()}:null,
            storyCapture: storyCaptureReady`);
 once('          assetError={assetWorkbenchFailure?',`          historyError={historyNavigationError?<p role="alert">{historyNavigationError.code}：{historyNavigationError.message}</p>:null}
          assetError={assetWorkbenchFailure?`);
 return source;
}

export function projectWorkshopHistoryWorkshop(source,target){
 const once=(before,after)=>source=historyOnce(source,before,after,target);
 once('    storyCapture?: {disabled:boolean;onClick:()=>void;label:string}|null;','    storyCapture?: {disabled:boolean;onClick:()=>void;label:string}|null;\n    historyDirector?: {disabled:boolean;onClick:()=>void}|null;');
 once('  assetWorkbench?:ReactNode;assetError?:ReactNode;storyCapture?:ReactNode;','  assetWorkbench?:ReactNode;assetError?:ReactNode;storyCapture?:ReactNode;historyError?:ReactNode;');
 once('manager, assetWorkbench, assetError, storyCapture }: WorkshopViewProps)','manager, assetWorkbench, assetError, storyCapture, historyError }: WorkshopViewProps)');
 once('            {context.storyCapture&&',`            {context.historyDirector&&<button type="button" className="btn-secondary" data-workshop-action="history-director" disabled={context.historyDirector.disabled} onClick={context.historyDirector.onClick}>历史演出</button>}
            {context.storyCapture&&`);
 once('        {assetError}','        {assetError}\n        {historyError}');
 return source;
}

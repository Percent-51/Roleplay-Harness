const fail=(code,message=code)=>Object.assign(new Error(message),{code});
/** Presentation state only. All action identities and execution tasks stay in
 * the original historical client; this view holds only its own cue read tail. */
export function createWorkshopHistoryDirectorView({client,sessionId,readCue}={}){
  if(!client||typeof client.subscribe!=='function'||typeof client.getSnapshot!=='function'||typeof client.inspect!=='function'||typeof readCue!=='function'||!sessionId)throw new TypeError('Original observable historical client required');
  const listeners=new Set(),reads=new Set();let live=true,retiring=false,seq=0;
  let state=Object.freeze({turn:'',guidance:'',cue:null,reading:false,controlBusy:false,error:null,action:null,retiring:false});
  const emit=patch=>{if(!live)return;state=Object.freeze({...state,...patch});for(const fn of listeners)fn();};
  const updateAction=()=>emit({action:client.getSnapshot().actions.find(row=>row.turn===Number(state.turn))??null});
  const unsubscribe=client.subscribe(updateAction);
  const turn=()=>{const value=Number(state.turn);if(!Number.isSafeInteger(value)||value<=0){const error=fail('DSHT_DIRECTOR_ACTION_SCOPE','请选择准确历史轮次');emit({error});throw error;}return value;};
  const busy=()=>state.reading||state.action&&!state.action.leaseReleased;
  function run(work){if(retiring||!live)return Promise.reject(fail('DSHT_DIRECTOR_DOCUMENT_CLOSING'));let task;try{task=work();}catch(error){task=Promise.reject(error);}const own=client.getSnapshot().actions.find(row=>row.turn===Number(state.turn));return Promise.resolve(task).catch(error=>{if(!retiring&&own?.isCurrent?.()===true&&state.action?.turn===own.turn)emit({error});throw error;});}
  function control(work){if(state.controlBusy)return Promise.resolve(false);const prior=state.error,requestId=state.action?.requestId;emit({controlBusy:true});return run(work).then(value=>{if(prior&&state.error===prior&&state.action?.requestId===requestId&&value?.requestId===requestId&&!value.error)emit({error:null});return value;}).finally(()=>emit({controlBusy:false}));}
  return Object.freeze({subscribe(fn){listeners.add(fn);return()=>listeners.delete(fn);},getSnapshot:()=>state,
    edit(name,value){if(retiring||busy()||!['turn','guidance'].includes(name))return false;seq++;emit({[name]:value,...(name==='turn'?{cue:null,error:null}:{} )});updateAction();return true;},
    async readCue(){if(retiring||busy())return false;const at=turn(),own=++seq;emit({reading:true,error:null});const task=Promise.resolve().then(()=>readCue({turn:at,readOnly:true},sessionId));reads.add(task);try{const cue=await task;if(live&&!retiring&&seq===own)emit({cue});return cue;}catch(error){if(live&&!retiring&&seq===own)emit({error});throw error;}finally{reads.delete(task);if(live&&seq===own)emit({reading:false});}},
    retry(){if(busy()||!state.cue||state.cue.status==='off'||state.cue.target===null||retiring)return Promise.resolve(false);const at=turn(),guidance=state.guidance;return run(()=>client.retry({turn:at,guidance},sessionId));},
    inspect(){const row=state.action;if(!row||!row.requestId||!row.stopId)return Promise.resolve(false);return control(()=>client.inspect({turn:row.turn,requestId:row.requestId,stopId:row.stopId},sessionId));},
    stop(){const row=state.action;if(!row||row.leaseReleased||!row.requestId||!row.stopId)return Promise.resolve(false);return control(()=>client.stop({turn:row.turn,requestId:row.requestId,stopId:row.stopId},sessionId));},
    beginRetire(){retiring=true;seq++;emit({retiring:true});},
    async quiesce(){retiring=true;seq++;emit({retiring:true});const results=await Promise.allSettled([...reads]);const failed=results.find(row=>row.status==='rejected');if(failed)throw failed.reason;},
    dispose(){if(!live)return;live=false;retiring=true;seq++;unsubscribe();listeners.clear();}
  });
}

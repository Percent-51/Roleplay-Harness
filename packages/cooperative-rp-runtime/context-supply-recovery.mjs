import { copy, checkAbort } from './protocol.mjs';
import { AsyncLocalStorage } from 'node:async_hooks';

const boundaryCodes=new Set(['WORK_UI_VIEW_DENIED','WORK_UI_ACTION_DENIED',
  'COOPERATIVE_KNOWLEDGE_REQUEST','COOPERATIVE_KNOWLEDGE_CYCLE','CALL_ROLE_MISMATCH']);
export function recoveryError(error) {
  return {code:error?.code??error?.name??'ERROR',message:error?.message??String(error),
    ...(error?.details===undefined?{}:{details:copy(error.details)}),
    ...(error?.cause?{cause:recoveryError(error.cause)}:{})};
}

export function locateDependencyFailure(error,decision) {
  if(error?.code!=='DEPENDENCY_INVALID'||error.details?.field)return error;
  const details=error.details??{},rows=decision?.tasks??[];
  const index=rows.findIndex(row=>row.id===details.taskId);
  const row=rows[index],id=details.id??details.dependencyId;
  const proposal=row?.proposalTaskIds?.indexOf(id)??-1,dependency=row?.dependencies?.indexOf(id)??-1;
  const field=proposal>=0?`tasks[${index}].proposalTaskIds[${proposal}]`:
    dependency>=0?`tasks[${index}].dependencies[${dependency}]`:undefined;
  if(field)error.details={...details,field,dependencyId:id,actualStatus:'missing'};
  return error;
}

// 单 request 的一次性模式切换；关闭的作品没有恢复分支或新报文字段。
export function createContextSupplyRecovery({enabled=false,signal,onFallback=()=>{}}={}) {
  let active=enabled,reason;const calls=new AsyncLocalStorage();
  return {
    get active(){return active;},get reason(){return reason;},
    withFullPacket(factory,callback){return calls.run({factory},callback);},
    fullPacket(){return calls.getStore()?.factory();},
    bindPrepared(factory){const call=calls.getStore();if(call)call.prepared=factory;},
    hasPrepared(){return typeof calls.getStore()?.prepared==='function';},
    fullPrepared(){return calls.getStore()?.prepared?.();},
    canRecover(error){checkAbort(signal);return enabled&&!boundaryCodes.has(error?.code)&&
      !/access_denied|permission|unauthorized/i.test(error?.code??'');},
    disable(error,{stage,role}={}) {
      if(!active||!this.canRecover(error))return false;
      active=false;reason={stage, ...(role?{role}:{}),from:'slim',to:'full',error:recoveryError(error)};
      onFallback(copy(reason));return true;
    },
  };
}

export function fullContextSupply(packet,{work,modelWork=work,materials}) {
  const p=copy(packet.payload),receiver=packet.role==='actor'?{role:'actor',actorId:p.actor.id}:{role:packet.role};
  const full=materials.visible(receiver);
  if(packet.role==='host') {
    p.work={...copy(modelWork),characters:copy(work.characters)};
    p.current=copy(materials.state.actors);p.entityStates=copy(materials.state.entities);
    p.actorSourceIds=Object.fromEntries(work.characters.map(actor=>[actor.id,materials.visibleSourceIds({role:'actor',actorId:actor.id})]));
    p.narrativeSourceIds=materials.visibleSourceIds({role:'narrate'});
  }
  if(packet.role==='actor')p.actor.materials=full;
  else p.materials=full;
  delete p.materialIndex;
  p.materialReadPolicy='恢复完整原供给；以材料的原读权、时点和来源为准，未完成任务不是已发生事实。';
  return {...packet,payload:p};
}

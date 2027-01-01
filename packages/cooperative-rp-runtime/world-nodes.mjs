import { fail } from './protocol.mjs';

export function validateWorldNodes(work, {fields,array,string,entity,invalid}) {
  if (!Object.hasOwn(work,'worldNodes')) return;
  const ids=new Set(), subjects=new Set();
  for(const [index,node] of array(work.worldNodes,'work.worldNodes').entries()){
    const path=`work.worldNodes[${index}]`;
    fields(node,['id','at','changes'],path);
    string(node.id,`${path}.id`);
    if(ids.has(node.id))invalid(`${path}.id`,'世界节点ID不得重复');
    ids.add(node.id);
    if(!Number.isSafeInteger(node.at)||node.at<=work.initial.time)invalid(`${path}.at`,'须为晚于开局时刻的安全整数分钟');
    if(!array(node.changes,`${path}.changes`).length)invalid(`${path}.changes`,'须有实际状态变化');
    for(const [i,change] of node.changes.entries()){
      const key=`${path}.changes[${i}]`;
      fields(change,['actorId','transition','observation','onArrival'],key);
      entity(change.actorId,'person',`${key}.actorId`);
      if(change.actorId===work.play.playerEntityId||subjects.has(change.actorId))invalid(`${key}.actorId`,'退出活人状态只支持非玩家人物且不可重复');
      subjects.add(change.actorId);
      if(change.transition!=='ceaseLiving')invalid(`${key}.transition`,'只支持ceaseLiving');
      string(change.observation,`${key}.observation`);
      if(Object.hasOwn(change,'onArrival')){
        const arrival=`${key}.onArrival`;
        fields(change.onArrival,['locationId','observation','requiresSight'],arrival);
        entity(change.onArrival.locationId,'place',`${arrival}.locationId`);
        if(!work.movement)invalid(arrival,'实际抵达观察依赖作品的路线约束');
        string(change.onArrival.observation,`${arrival}.observation`);
        if(Object.hasOwn(change.onArrival,'requiresSight')&&change.onArrival.requiresSight!==true)
          invalid(`${arrival}.requiresSight`,'仅支持true；不启用时省略');
      }
    }
  }
}

export function actorNonliving(state,id) {
  return state.actors[id]?.alive===false || (state.worldChanges??[]).some(row=>row.subjects.some(subject=>subject.actorId===id));
}

export function dueWorldNodes(work,state,time) {
  return (work.worldNodes??[]).filter(node=>node.at<=time&&!state.worldChanges.some(row=>row.id===node.id)).sort((a,b)=>a.at-b.at);
}

export function checkWorldClock(work,state,baseTime,result) {
  const boundary=dueWorldNodes(work,state,baseTime+result.advanceMinutes)[0];
  if(boundary&&baseTime+result.advanceMinutes>boundary.at)
    fail('RULING_INVALID','这份候选不能一次跨过待核的时钟边界；只处理到该分钟，不预写边界后的成功或见闻',
      {kind:'world_clock_boundary',latestEnd:boundary.at,maxMinutes:Math.max(0,boundary.at-baseTime)});
}

export function worldRulingConflict(state,playerId,task,result,changedIds) {
  if(!changedIds.length)return false;
  const changed=new Set(changedIds);
  const player=state.actors[playerId];
  // 只给同地仍可观察的玩家新的可见风险；不为异地节点伪造主观中断。
  if(task.includePlayerAction && player?.locationId && player.alive!==false &&
    changedIds.some(id=>state.actors[id]?.locationId===player.locationId))return true;
  return task.actingEntityIds.some(id=>changed.has(id)) || result.stateChanges.some(row=>changed.has(row.entityId)) ||
    result.effects.some(row=>row.channel==='told'&&(changed.has(row.speakerId)||row.observers.some(id=>changed.has(id))));
}

export function advanceWorldNodes(materials,requestId,nextTime) {
  const {work,state}=materials, playerId=work.play.playerEntityId;
  const nodes=dueWorldNodes(work,state,nextTime);
  const visibleSourceIds=[],changedIds=[];
  for(const node of nodes){
    const subjects=[];
    state.time=node.at;
    for(const change of node.changes){
      const actor=state.actors[change.actorId],player=state.actors[playerId];
      const locationId=actor?.locationId??null;
      const subject={actorId:change.actorId,locationId,outcome:actor?.alive===false?'already_nonliving':'ceased_living'};
      subjects.push(subject);
      if(actor?.alive===false)continue;
      changedIds.push(change.actorId);
      if(actor){
        actor.alive=false;
        actor.condition='已退出活人状态，不能按原人物身份正常交谈或行动';
      }
      const needsSight=change.onArrival?.requiresSight===true&&change.onArrival.locationId===locationId;
      if(locationId&&player?.locationId===locationId&&player.alive!==false&&!needsSight){
        const observation=materials.add({kind:'event',text:change.observation,
          entityIds:[change.actorId,locationId],sourceIds:[],knownBy:[playerId],public:false,readerVisible:true});
        subject.observationSourceId=observation.id;
        visibleSourceIds.push(observation.id);
      }
    }
    state.worldChanges.push({id:node.id,at:node.at,requestId,subjects});
  }
  return {visibleSourceIds,changedIds};
}

// 离屏发生的变化与后来抵达看到的现象是两条事实；前者的回执不进入角色材料。
export function arrivalWorldObservations(work,state,locationId,{sight=false}={}) {
  if(!locationId||state.actors[work.play.playerEntityId]?.alive===false)return [];
  const rows=[];
  for(const node of work.worldNodes??[]){
    const receipt=state.worldChanges.find(row=>row.id===node.id);
    if(!receipt)continue;
    for(const {actorId,onArrival} of node.changes){
      if(onArrival?.locationId!==locationId||state.actors[actorId]?.locationId!==locationId||
        (onArrival.requiresSight===true)!==sight)continue;
      const subject=receipt.subjects.find(row=>row.actorId===actorId&&row.outcome==='ceased_living');
      if(subject&&!subject.observationSourceId&&!subject.arrivalObservationSourceId)
        rows.push({subject,actorId,locationId,text:onArrival.observation});
    }
  }
  return rows;
}

export function prepareWorldSight(work,state,task,result,code='RULING_INVALID'){
  if(result.worldSight===undefined)return;
  const {worldSight:witness}=result,playerId=work.play.playerEntityId;
  const reject=details=>fail(code,'本世变化仅可引用本地点当前原地观察中玩家实际认出该主体的后果',
    {kind:'world_sight',taskId:task.id,...details});
  if(!witness||typeof witness!=='object'||Array.isArray(witness)||Object.keys(witness).length!==2||
    typeof witness.actorId!=='string'||!Number.isSafeInteger(witness.effectIndex))
    reject({reason:'shape',expectedWorldSight:{actorId:'string',effectIndex:'integer'}});
  if(task.phase!=='observe_now'||
    !task.includePlayerAction||task.baseTime!==state.time||result.advanceMinutes!==0)reject();
  const target=arrivalWorldObservations(work,state,state.locationId,{sight:true}).find(row=>row.actorId===witness.actorId);
  const effect=result.effects[witness.effectIndex];
  if(!target||effect?.channel!=='observed'||!effect.readerVisible||effect.observers.length!==1||effect.observers[0]!==playerId||
    !effect.entityIds.includes(witness.actorId)||!effect.entityIds.includes(state.locationId))reject();
  return target;
}

export function assertArrivalRuling(task,arrival,playerId,code) {
  const {result}=task, effect=result.effects[arrival.effectIndex];
  if(result.effects.length!==1||result.stateChanges.length!==1||result.completedScheduleIds.length||
    task.actingEntityIds.length!==1||task.actingEntityIds[0]!==playerId||task.proposalTaskIds.length||
    effect?.channel!=='observed'||!effect.readerVisible||effect.observers.length!==1||effect.observers[0]!==playerId)
    fail(code,'该候选必须只裁玩家实际抵达；不夹带后续动作、送达或其他状态变化',{kind:'world_arrival',taskId:task.id});
}

export function publishWorldArrival(materials,observations,arrivalRecord) {
  const playerId=materials.work.play.playerEntityId;
  return observations.map(({subject,actorId,locationId,text})=>{
    const seen=materials.add({kind:'event',text,entityIds:[playerId,actorId,locationId],sourceIds:[arrivalRecord.id],
      knownBy:[playerId],public:false,readerVisible:true});
    subject.arrivalObservationSourceId=seen.id;
    return seen.id;
  });
}

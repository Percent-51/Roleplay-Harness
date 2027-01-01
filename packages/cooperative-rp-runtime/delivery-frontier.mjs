import { copy, fail } from './protocol.mjs';

// 预检不写任务；只有通过全部原守卫并成功应用的计划才登记未来发表意向。
const futurePublications = new WeakMap();

export function preparePublicationPlan(plan, tasks, published, playerId, work, materials) {
  const next = copy(plan), future = [], fresh = new Map(next.tasks.map(row => [row.id,row]));
  // 省略的重复声明从已列实际行动者取值；NPC名单不创造玩家窗口。
  for(const task of next.tasks)if(task.kind==='adjudicate'&&task.includePlayerAction===undefined)
    task.includePlayerAction=task.actingEntityIds.includes(playerId);
  // 听者不是行动者；没有本人提案时只接纳已明确授权的玩家行动。
  for(const task of next.tasks)if(task.kind==='adjudicate'&&task.includePlayerAction===true&&
    !task.proposalTaskIds.length&&task.actingEntityIds.includes(playerId)&&
    task.actingEntityIds.every(id=>work.entities.some(row=>row.id===id&&row.kind==='person')))
    task.actingEntityIds=[playerId];
  // 完整DAG里的host规划依据不自动变成正文读权；正文只接实际可读来源。
  if(materials&&next.tasks.some(task=>task.kind!=='narrate'))for(const task of next.tasks)
    if(task.kind==='narrate'&&task.closeTurn===true&&task.dependencies.length)task.sourceIds=task.sourceIds.filter(id=>{
      const record=materials.state.records.find(row=>row.id===id);
      return !record||materials.canRead({role:'narrate'},record);
    });
  next.publish=next.publish.filter(row=>{
    const task=fresh.get(row.taskId);
    if(!task||tasks.has(row.taskId))return true;
    if(task.kind==='narrate'||task.kind==='actor'&&row.effectIndex!==undefined||
      task.kind==='adjudicate'&&(!Number.isSafeInteger(row.effectIndex)||row.effectIndex<0)||row.dangerCue!==undefined)
      fail('PUBLICATION_INVALID','未来发表须引用新人物任务或新裁决的非负后果索引',{taskId:row.taskId});
    if(future.some(prior=>prior.taskId===row.taskId&&prior.effectIndex===row.effectIndex))return false;
    future.push(row);return false;
  });
  const superseded=new Set(next.supersede.map(row=>typeof row==='string'?row:row.taskId));
  for(const task of tasks.values())if(task.plannedPublications?.length&&task.status==='resolved'&&!superseded.has(task.id)){
    if(task.kind==='adjudicate'&&task.plannedPublications.some(row=>!task.result.effects[row.effectIndex]))
      fail('PUBLICATION_INVALID','未来后果索引未在实际裁决中产生',{taskId:task.id});
    const actual=task.kind==='actor'?[{taskId:task.id}]:task.result.effects.map((_,effectIndex)=>({taskId:task.id,effectIndex}));
    for(const row of actual)if(!published.has(`${row.taskId}:${row.effectIndex??'speech'}`)&&
      !next.publish.some(prior=>prior.taskId===row.taskId&&prior.effectIndex===row.effectIndex))next.publish.push(row);
  }
  // 同一段本人台词的两条交付路径汇合：采用裁决的待投递told也走真实校验，不能靠省略漏交。
  const direct=new Set(next.publish.filter(row=>tasks.get(row.taskId)?.kind==='actor'&&row.effectIndex===undefined).map(row=>row.taskId));
  const selected=new Set(next.publish.filter(row=>tasks.get(row.taskId)?.kind==='adjudicate').map(row=>row.taskId));
  for(const id of selected){
    const task=tasks.get(id);
    if(task.status!=='resolved')continue;
    for(const [effectIndex,effect]of task.result.effects.entries())if(effect.channel==='told'&&
      task.proposalTaskIds.some(proposalId=>direct.has(proposalId)&&tasks.get(proposalId)?.actorId===effect.speakerId))
      next.publish.push({taskId:id,effectIndex});
  }
  const unique=new Map();
  next.publish=next.publish.filter(row=>{
    const key=`${row.taskId}:${row.effectIndex??'speech'}`;
    if(published.has(key))return false;
    if(unique.has(key)){
      if(JSON.stringify(unique.get(key).dangerCue)!==JSON.stringify(row.dangerCue))
        fail('PUBLICATION_INVALID','同一后果的重复引用不能改变危险线索',{taskId:row.taskId});
      return false;
    }
    unique.set(key,row);return true;
  });
  futurePublications.set(next,future);
  return next;
}

export function rememberPublicationPlan(plan, tasks) {
  for(const row of futurePublications.get(plan)??[]){
    const task=tasks.get(row.taskId);
    (task.plannedPublications??=[]).push(copy(row));
  }
  futurePublications.delete(plan);
}

export function deliveryFrontier(tasks) {
  return [...tasks].filter(task => task.kind === 'narrate' && task.closeTurn === true &&
    ['pending', 'waiting', 'running', 'resolved'].includes(task.status))
    .map(task => ({ taskId: task.id, status: task.status, version: task.version }));
}

// 这是主持自己选择的图边，不判断原玩家请求的语义是否已完成。
export function preflightDelivery(plan, tasks, {nearbyReplyActorId}={}) {
  const existing=[...tasks];
  const newWork = plan.tasks.filter(task => task.kind !== 'narrate' && task.id!==nearbyReplyActorId).map(task => task.id);
  const newlyClosing = plan.tasks.filter(task => task.kind === 'narrate' && task.closeTurn === true).map(task => task.id);
  if (!newWork.length&&!newlyClosing.length) return;
  const superseded = new Set(plan.supersede.map(row => typeof row === 'string' ? row : row.taskId));
  const closed = deliveryFrontier(existing).filter(row => !superseded.has(row.taskId)).map(row => row.taskId);
  if (newWork.length&&closed.length) fail('PLAN_INVALID',
    '已有交付任务仍进行中；插入新世界工作须先取代原交付任务',
    { kind: 'delivery_frontier', narrativeTaskIds: closed, newWorkTaskIds: newWork });
  const byId=new Map([...existing,...plan.tasks].map(task=>[task.id,task]));
  const required=[...newWork,...existing.filter(task=>task.kind!=='narrate'&&task.id!==nearbyReplyActorId&&
    task.status!=='superseded'&&!superseded.has(task.id)&&
    (task.status!=='resolved'||!task.publishedIds?.length&&!plan.publish.some(row=>row.taskId===task.id))).map(task=>task.id)];
  for(const id of newlyClosing){
    const ancestors=new Set();
    function visit(taskId){if(ancestors.has(taskId))return;ancestors.add(taskId);
      const task=byId.get(taskId);for(const dep of [...(task?.dependencies??[]),...(task?.proposalTaskIds??[])])visit(dep);}
    const task=byId.get(id);for(const dep of task.dependencies)visit(dep);
    const missing=required.filter(taskId=>!ancestors.has(taskId));
    if(missing.length)fail('PLAN_INVALID','closeTurn须依赖全部前置世界工作，不能抢先执行',
      {kind:'delivery_frontier',narrativeTaskIds:[id],newWorkTaskIds:newWork,missingDependencyTaskIds:missing});
  }
}

export const DELIVERY_RULE = '可在同一plan排前置世界工作和依赖它们的closeTurn正文；实际结果通过原守卫后才发表，正文不抢跑。已有交付任务后需插新工作，先supersede原正文；coordinate按原协调接续。';

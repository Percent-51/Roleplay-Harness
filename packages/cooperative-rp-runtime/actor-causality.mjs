import { isDeepStrictEqual } from 'node:util';
import { copy, fail } from './protocol.mjs';

// 私有接续依据，不向人物扩展读权，不用全局版本或他人的秘密解锁本人决定。
export function actorDecisionBasis(materials,actorId) {
  const context=materials.actorContext(actorId);
  return {time:materials.state.time,current:context.current,
    sources:context.materials.filter(row=>!(row.kind==='told'&&row.speakerId===actorId)&&
      !(row.kind==='belief'&&row.holderId===actorId)).map(row=>row.id)};
}

export function unchangedActorDecision(materials,decisionBases,actorId) {
  const prior=[...decisionBases.values()].findLast(row=>row.actorId===actorId);
  return prior&&isDeepStrictEqual(prior.basis,actorDecisionBasis(materials,actorId))?prior:undefined;
}

// 只分开呈现被拒计划中的台词和本人观察候选，不替主持判定观察的语义独立性。
export function speechRepairAlternatives(details, plan, tasks, adoptionReviews) {
  if (!['direct_speech_unreachable', 'direct_speech_contact_not_published'].includes(details?.kind)) return;
  const { taskId, actorId } = details;
  const privateObservationTaskIds = [...new Set(plan.publish.map(row => row.taskId))].filter(id => {
    const ruling = tasks.get(id);
    const review = adoptionReviews.get(id);
    return review && ruling.actingEntityIds.length === 1 && ruling.actingEntityIds[0] === actorId &&
      ruling.proposalTaskIds.includes(taskId) && ruling.result.effects.length > 0 &&
      ruling.result.effects.every(effect => effect.channel === 'observed' && !effect.readerVisible &&
        effect.observers.length === 1 && effect.observers[0] === actorId) &&
      review.effects.every(effect => effect.attemptRefs.some(ref => ref.taskId === taskId));
  });
  if (privateObservationTaskIds.length) return { privateObservationTaskIds };
}

export const SPEECH_REPAIR_ALTERNATIVES_RULE = 'repair.details.taskId的台词尚未送达，不能补写或倒填接触。repair.unpublishedSpeechAlternatives列被拒计划里另有核对的本人私密观察候选。逐项区分该台词和本人实际attempt：不发表无接触的台词；只要观察不依赖那次传话且资源、起止时点、原窗口与实际观察者仍成立，可保留本人提案作裁决依据并明确重交原候选的采用核对。不要因台词未送达自动撤掉独立观察，也不把私密观察给玩家。';

function outOfContact(actorId, recipients, states) {
  const location = states[actorId]?.locationId;
  return recipients.filter(id => location && states[id]?.locationId && states[id].locationId !== location);
}

export function hostDirectSpeechContactBlocks(tasks, { actors, published }) {
  const blocks = [];
  for (const task of tasks) {
    if (task.kind !== 'actor' || task.status !== 'resolved' || published.has(`${task.id}:speech`)) continue;
    const recipientIds = [...new Set(task.result.speech.flatMap(speech => outOfContact(task.actorId, speech.recipients, actors)))];
    if (recipientIds.length) blocks.push({ taskId: task.id, actorId: task.actorId, recipientIds });
  }
  return blocks;
}

export const DIRECT_SPEECH_CONTACT_BLOCKS_RULE = 'directSpeechContactBlocks列按本计划开始时的实际位置仍异地的本人台词及接收者，不能先发表这些台词。若确有合法接触前置，先发表实际到场，再核本人提案仍有效且在当前阶段确实可送达；候选终点不算到场。不为送话改玩家动作或撤掉无关的独立尝试。未列出不等于已具备接触。';

function predeclaredObservationReactions(rows) {
  const byId=new Map(rows.map(row=>[row.id,row])), byActor=new Map(), reactions=new Map();
  for(const row of rows)if(row.kind==='actor'){
    const group=byActor.get(row.actorId)??[];
    group.push(row);byActor.set(row.actorId,group);
  }
  for(const [actorId,group] of byActor){
    if(group.length===1)continue;
    const attempt=group.find(row=>row.mode==='act'), reaction=group.find(row=>row.mode==='react');
    const [source]=reaction?.dependencies??[], ruling=byId.get(source);
    if(group.length!==2||!attempt||reaction?.dependencies.length!==1||!reaction.sourceIds.includes(source)||
      ruling?.kind!=='adjudicate'||!ruling.actingEntityIds.includes(actorId)||!ruling.proposalTaskIds.includes(attempt.id))
      fail('ACTOR_REINFERENCE_UNCHANGED','同批不能重复采样同一人物决定',
        {kind:'duplicate_actor_decision',actorId,taskId:group[1].id});
    reactions.set(reaction.id,source);
  }
  return reactions;
}

export function preflightActorCausality(plan,{tasks,materials,applied,published,decisionBases,playerRecipients=[],reviewed=new Set(),speechRevisionTaskId}) {
  const states=copy(materials.state.actors),newInput=new Set(playerRecipients.map(row=>row.actorId));
  const projectedApplied=new Set(applied);
  for(const row of plan.publish){
    const task=tasks.get(row.taskId);
    // 影响核对在发布前执行，合法恢复的提案也必须经过送达和知情预检。
    if(task?.status!=='resolved'&&!reviewed.has(row.taskId))continue;
    if(task.kind==='actor'){
      for(const speech of task.result.speech){
        const unreachable=outOfContact(task.actorId,speech.recipients,states);
        if(unreachable.length)fail('SPEECH_DELIVERY_REQUIRED','人物异地台词须先有实际传递，不能把recipients当已听见',
          {kind:'direct_speech_unreachable',taskId:task.id,actorId:task.actorId,recipientIds:unreachable});
        if(!published.has(`${task.id}:speech`))for(const id of speech.recipients)if(id!==task.actorId)newInput.add(id);
      }
    }else if(task.kind==='adjudicate'){
      if(!projectedApplied.has(task.id)){
        projectedApplied.add(task.id);
        for(const change of task.result.stateChanges){
          const state=states[change.entityId];
          if(state)for(const field of ['locationId','condition'])if(change[field]!==undefined){
            if(state[field]!==change[field])newInput.add(change.entityId);
            state[field]=change[field];
          }
        }
        if(task.baseTime+task.result.advanceMinutes>materials.state.time)
          for(const id of Object.keys(states))newInput.add(id);
      }
      const effect=task.result.effects[row.effectIndex];
      if(effect&&!published.has(`${task.id}:${row.effectIndex}`))for(const id of effect.observers)
        if(!(effect.channel==='told'&&effect.speakerId===id))newInput.add(id);
    }
  }
  const observationReactions=predeclaredObservationReactions(plan.tasks);
  for(const row of plan.tasks){
    if(row.kind!=='actor')continue;
    // 原身份校验保留；此处不以未知actor调用资料层。
    // 同一计划预声明的后段，此时依据还不存在；派发前再按实际已发表观察核对。
    if(observationReactions.has(row.id)||!materials.work.characters.some(actor=>actor.id===row.actorId))continue;
    // 仅宿主已验证的定点台词修订，不能提出新的立场、行动或信念。
    const prior=row.id!==speechRevisionTaskId&&!newInput.has(row.actorId)&&unchangedActorDecision(materials,decisionBases,row.actorId);
    if(prior)
      fail('ACTOR_REINFERENCE_UNCHANGED','本人没有新知情或真实阶段进展，沿原提案处理，不重抽意愿',
        {kind:'actor_decision_unchanged',actorId:row.actorId,taskId:row.id,priorTaskId:prior.taskId});
  }
  return {actors:states,observationReactions};
}

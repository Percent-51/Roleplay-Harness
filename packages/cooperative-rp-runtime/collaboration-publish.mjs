// 唯一发表路径：实际采用、来源记录和同批投递后的本人推演失效。
import { recordHandoff } from './npc-batch-handoff.mjs';
import { sceneSupplyReceipts } from './scene-supplies.mjs';
import { interruptedReply } from './interrupted-reply.mjs';
import { copy, keys, fail } from './protocol.mjs';
import { adoptEncounterDevelopment, adoptEncounter, encounterContactReceipt } from './encounters.mjs';
import {
  prepareSceneDanger, checkSceneDangerCuePublication, applySceneDeath, applySceneDanger,
  recordSceneDangerObservation
} from './scene-danger.mjs';
import { prepareWorldSight, worldRulingConflict, advanceWorldNodes, publishWorldArrival, arrivalWorldObservations } from './world-nodes.mjs';
import { communicationPublication } from './communication-receipts.mjs';
import { checkDeparture, advanceJourneyClock, departJourney } from './actor-journeys.mjs';
import { checkLookupAdoption, applyLookupDeviceChange, recordLookup } from './information-access.mjs';
import { checkResourceObjectIdentity, recordPlacement, recordConsumption, recordPurchase } from './resource-purchases.mjs';
import { projectedPlayerWait } from './player-scope.mjs';
import { sceneSupplyScope } from './scene-supplies.mjs';
import { prepareScene, adoptScene, recordScene } from './scene-generation.mjs';
import { guardLivingText } from './publication.mjs';

export function stopFutureWorldTasks({ tasks, applied }) {
    for(const pending of tasks.values())if(pending.kind!=='narrate'&&!applied.has(pending.id)&&
      ['pending','waiting','needs_coordination','awaiting_review'].includes(pending.status))pending.status='superseded';
  }

export function invalidateActor({ publicationBatch, affectedActorProposals, event, groundPlayerActions, replyContext, actorDecisionBases, interruptedReplies }, actorId, sourceId, speakerId, channel = 'observed') {
    if (actorId === speakerId) return;
    if (publicationBatch.pending) { publicationBatch.pending.push({actorId,sourceId,speakerId,channel}); return; }
    for (const task of affectedActorProposals(actorId, speakerId)) {
      if (channel === 'told') {
        task.status = 'awaiting_review'; task.pendingSpeechIds ??= [];
        if (!task.pendingSpeechIds.includes(sourceId)) task.pendingSpeechIds.push(sourceId);
        event('cooperative.review.required', {taskId:task.id});
      } else {
        if(groundPlayerActions){
          const interruption=interruptedReply(task,sourceId,replyContext(),actorDecisionBases.get(task.id)?.basis);
          if(interruption)interruptedReplies.set(actorId,interruption);
        }
        task.status = 'superseded'; task.invalidatedBy = sourceId;
        event('cooperative.superseded', { taskId: task.id, reason: 'new-observation' });
      }
    }
  }

export function sourceMarker({ materials }, task, body) {
    if (task.sourceMarker) return task.sourceMarker;
    task.sourceMarker = materials.add({ kind: 'event', text: body, entityIds: [], sourceIds: task.sourceIds,
      knownBy: [], public: false, readerVisible: false }).id;
    return task.sourceMarker;
  }

export function rememberActorAdoption({ actorResultOrder, actorAdoptions, actorActionAdoptions }, task) {
    const order = actorResultOrder.get(task.id), prior = actorAdoptions.get(task.actorId);
    if (!prior || order > prior.order) actorAdoptions.set(task.actorId, {taskId:task.id, order, result:copy(task.result)});
    const priorAction=actorActionAdoptions.get(task.actorId);
    if(task.result.attempts.length&&(!priorAction||order>priorAction.order))
      actorActionAdoptions.set(task.actorId,{taskId:task.id,order,result:copy(task.result)});
  }

export function publish({
  interruptedWorldTasks, activeTask, published, rememberActorAdoption, sourceMarker, materials, work,
  dossierCandidates, invalidateActor, trace, encounterOrders, lookupOrders, journeyOrders, applied,
  resourceOrders, checkResource, adoptedResourceScopes, needsAdoptionReview, turnReviewState,
  worldNodes, journeys, requestId, stateWrites, tasks, stopFutureWorldTasks, worldHandoffState, event,
  input, adoptedPlayerWaits, sceneOrders, modelWork, applyResource, strictSpeech, groundPlayerActions,
  arrivalObservations, before
}, row) {
    keys(row, ['taskId','effectIndex','dangerCue'], 'publish');
    if(interruptedWorldTasks.has(row.taskId))return;
    const task = activeTask(row.taskId), result = task.result;
    const key = `${task.id}:${row.effectIndex ?? 'speech'}`;
    if (published.has(key)) fail('PUBLICATION_DUPLICATE', '同一后果不能重复发布');
    if (task.kind === 'actor') {
      if (row.effectIndex !== undefined) fail('PUBLICATION_INVALID', '人物任务只能发布明确台词');
      if(work.publicationGuard)result.speech=result.speech.map((speech,index)=>{
        const checked=guardLivingText({work,state:materials.state,before,input,text:speech.text,actorId:task.actorId,surfaceId:`${task.id}:speech:${index}`});
        (trace.publicationAudit??=[]).push(...checked.audit);(materials.state.publicationAudit??=[]).push(...checked.audit);
        return {...speech,text:checked.text};
      }).filter(speech=>speech.text.trim());
      rememberActorAdoption(task);
      const marker = sourceMarker(task, `人物 ${task.actorId} 的实际发言来源`);
      for (const speech of result.speech) {
        const record = materials.add({ kind: 'told', text: speech.text, entityIds: [task.actorId],
          sourceIds: [marker], knownBy: [...new Set([task.actorId, ...speech.recipients])], public: false,
          readerVisible: speech.recipients.includes(work.play.playerEntityId), speakerId: task.actorId });
        task.publishedIds.push(record.id);
        const dossier=dossierCandidates.get(task.id);
        if(dossier)adoptEncounterDevelopment(materials.state,task.actorId,dossier,record.id);
        for (const actorId of speech.recipients) invalidateActor(actorId, record.id, task.actorId, 'told');
        trace.publications.push({ taskId: task.id, sourceId: record.id, recipients: copy(speech.recipients), channel: 'told' });
      }
    } else if (task.kind === 'adjudicate') {
      if (!Number.isSafeInteger(row.effectIndex) || !result.effects[row.effectIndex]) fail('PUBLICATION_INVALID', '后果索引无效');
      const beforeTime=materials.state.time;
      const encounter=encounterOrders.get(task.id);
      const lookup=lookupOrders.get(task.id);
      const journey=journeyOrders.get(task.id);
      const danger=applied.has(task.id)?undefined:prepareSceneDanger(work,materials.state,task,result);
      checkSceneDangerCuePublication(task,danger,row);
      const nextTime = Math.max(beforeTime, danger?.at??(task.baseTime + result.advanceMinutes));
      const resource=resourceOrders.get(task.id);
      const playerId=work.play.playerEntityId;
      const departure=materials.state.locationId;
      const sight=result.worldSight?.effectIndex===row.effectIndex&&prepareWorldSight(work,materials.state,task,result,'PLAN_INVALID');
      if (!applied.has(task.id)) {
        if(journey)checkDeparture(work,materials.state,journey,beforeTime,'PLAN_INVALID');
        if(lookup)checkLookupAdoption(work,materials.state,task,lookup);
        checkResourceObjectIdentity(work,materials.state,task,result,{code:'PLAN_INVALID'});
        if(resource)checkResource(resource,materials.state.resources,task,beforeTime,materials.state.locationId,adoptedResourceScopes);
        if (needsAdoptionReview(task) && !turnReviewState.adoption.has(task.id)) fail('RULING_REVIEW_REQUIRED','NPC动作裁决采用前须有完整核对');
        if(!task.includePlayerAction || !task.actingEntityIds.includes(work.play.playerEntityId)) {
          if(task.baseTime+result.advanceMinutes>materials.state.time)fail('PLAYER_TIME_WINDOW_EXCEEDED','NPC/环境未来完成不能替玩家授权等待',{taskId:task.id,endsAt:task.baseTime+result.advanceMinutes,playerWindowEndsAt:materials.state.time});
        }
      }
      if (!applied.has(task.id)) {
        if (!Number.isSafeInteger(nextTime)) fail('RULING_INVALID', '时间超出安全整数范围');
        if(worldNodes||journeys){
          const advanced=journeys?advanceJourneyClock(materials,requestId,nextTime,ids=>
            worldRulingConflict(materials.state,playerId,task,result,ids)):advanceWorldNodes(materials,requestId,nextTime);
          const {visibleSourceIds,changedIds}=advanced;
          for(const {actorId,sourceId,version} of advanced.arrivals??[]){
            for(const field of ['condition','locationId'])
              stateWrites.set(`${actorId}:${field}`,{version,value:materials.state.actors[actorId][field],taskId:task.id});
            invalidateActor(actorId,sourceId);
          }
          const interrupted=journeys?advanced.interrupted:worldRulingConflict(materials.state,playerId,task,result,changedIds);
          for(const id of changedIds)for(const pending of tasks.values())if(pending.kind==='actor'&&pending.actorId===id&&
            !published.has(`${pending.id}:speech`)&&!['superseded','failed','cancelled'].includes(pending.status))pending.status='superseded';
          if(interrupted){
            let waitStop;
            if(!visibleSourceIds.length&&task.includePlayerAction){
              const playerLocation=materials.state.actors[playerId].locationId;
              const elapsedMinutes=materials.state.time-beforeTime;
              const place=work.entities.find(row=>row.id===playerLocation&&row.kind==='place');
              if(task.playerScope?.kind==='wait'&&place&&elapsedMinutes>0&&
                changedIds.some(id=>materials.state.actors[id]?.locationId===playerLocation))
                waitStop={elapsedMinutes,locationId:playerLocation};
              const record=materials.add({kind:'event',text:waitStop?
                `已经过去 ${waitStop.elapsedMinutes} 分钟。你仍在${place.name}。这一步先停在这里。`:'这一步没能完成。',
                entityIds:waitStop?[playerId,waitStop.locationId]:[playerId],sourceIds:[],
                knownBy:[work.play.playerEntityId],public:false,readerVisible:true});
              visibleSourceIds.push(record.id);
            }
            task.status='superseded';
            stopFutureWorldTasks();
            interruptedWorldTasks.add(task.id);
            const at=journeys?materials.state.time:nextTime;
            worldHandoffState.current={taskId:task.id,at,sourceIds:visibleSourceIds,...(waitStop?{waitStop}: {})};
            event('cooperative.world_clock.interrupted',{taskId:task.id,at,sourceIds:visibleSourceIds});
            return;
          }
        }
        if(danger?.at!=null){
          const terminal=danger.kind==='death';
          const sourceId=(terminal?applySceneDeath:applySceneDanger)(materials,task,danger,requestId);
          trace.publications.push({taskId:task.id,sourceId,recipients:[playerId],channel:'observed'});
          task.status='superseded';
          stopFutureWorldTasks();
          interruptedWorldTasks.add(task.id);
          worldHandoffState.current={kind:danger.kind,taskId:task.id,at:danger.at,sourceIds:[sourceId]};
          event(terminal?'cooperative.lifecycle.ended':'cooperative.scene_danger.resolved',worldHandoffState.current);
          return;
        }
      }
      const marker = sourceMarker(task, `已采用裁决：${result.outcome}。依据：${result.rationale}`);
      if (!applied.has(task.id)) {
        for (const id of result.completedScheduleIds) {
          const schedule = work.schedule.find(entry => entry.id === id);
          if (materials.state.completedSchedules.includes(id) || schedule.at > nextTime || !task.proposalTaskIds.some(id => tasks.get(id)?.actorId === schedule.actorId)) {
            fail('SCHEDULE_INVALID', '日程未到时、重复完成或缺少本人行动提案');
          }
        }
        for(const change of result.stateChanges)for(const field of ['condition','locationId'])if(change[field]!==undefined){
          const prior=stateWrites.get(`${change.entityId}:${field}`);
          if(prior&&prior.version>task.baseVersion&&prior.value!==change[field])fail('RULING_STATE_CONFLICT','基于旧状态的并行裁决不能对同一实体字段最后写入胜出',{entityId:change.entityId,field,taskIds:[prior.taskId,task.id]});
        }
        for (const id of task.proposalTaskIds) rememberActorAdoption(tasks.get(id));
        const wait = projectedPlayerWait(task,{input,adopted:adoptedPlayerWaits,windowEndsAt:beforeTime,endsAt:nextTime});
        if(wait)adoptedPlayerWaits.push(wait);
        if(encounter)adoptEncounter(work,materials.state,task,encounter);
        const scene=sceneOrders.get(task.id);
        if(scene){
          const scope=sceneSupplyScope(task,input.text,beforeTime,adoptedResourceScopes);
                    const currentScene=prepareScene(work,materials.state,task,result,'PLAN_INVALID',task.proposalTaskIds.map(id=>tasks.get(id)));
                    sceneSupplyReceipts(result,currentScene.supplies,scene.supplies);
          sceneOrders.set(task.id,currentScene);
          adoptScene(work,materials.state,currentScene);
          if(scope)adoptedResourceScopes.push(scope);
          modelWork.entities=work.entities;
          modelWork.characters=work.characters;
          if(work.movement)modelWork.movement=work.movement;
        }
        materials.state.time = nextTime;
        if(resource){
          applyResource(materials.state.resources,resource);
          adoptedResourceScopes.push(resource);
        }
        task.createdStates = [];
        for (const change of result.stateChanges) {
          const { entityId, passive, effectIndex, deviceAccess, ...changes } = change;
          const person=work.entities.find(entity=>entity.id===entityId).kind==='person';
          const states=person?materials.state.actors:materials.state.entities;
          Object.assign(states[entityId], copy(changes));
          applyLookupDeviceChange(materials.state,entityId);
          if (entityId === work.play.playerEntityId && changes.locationId) materials.state.locationId = changes.locationId;
          const physical={locationId:states[entityId].locationId,condition:states[entityId].condition};
          const record = materials.add({ kind: 'state', text: `${entityId}：${JSON.stringify(physical)}`,
            entityIds: [entityId], sourceIds: [marker,...task.sourceIds], knownBy: person?[entityId]:[], public: false, readerVisible: false });
          for(const field of ['condition','locationId'])if(changes[field]!==undefined)stateWrites.set(`${entityId}:${field}`,{version:record.version,value:changes[field],taskId:task.id});
          if(materials.state.informationAccess&&Object.hasOwn(materials.state.informationAccess.devices,entityId))
            stateWrites.set(`${entityId}:deviceWrite`,{version:record.version,confirmed:!!deviceAccess});
          if(effectIndex!==undefined)task.createdStates.push({sourceId:record.id,effectIndex});
          task.publishedIds.push(record.id);
          if(person)invalidateActor(entityId, record.id);
        }
        materials.state.completedSchedules.push(...result.completedScheduleIds);
        applied.add(task.id);
        if (turnReviewState.adoption.has(task.id)) {
          task.adoptionReview = copy(turnReviewState.adoption.get(task.id));
          trace.adoptionReviews.push(copy(task.adoptionReview));
        }
      }
      const effect = result.effects[row.effectIndex];
      const contactReceipt=encounter&&encounterContactReceipt(work,materials.state,encounter);
      const deliverySources=effect.delivery ? [
        trace.publications.find(item=>item.taskId===task.id&&item.effectIndex===effect.delivery.effectIndex).sourceId,
        ...effect.delivery.sourceIds,
      ] : [];
      const endsAt = task.baseTime + result.advanceMinutes;
      const privateNpcWorkObservation = strictSpeech && !task.includePlayerAction && result.advanceMinutes > 0 &&
        !effect.readerVisible && effect.observers.length === 1 && effect.observers[0] !== work.play.playerEntityId &&
        task.actingEntityIds.includes(effect.observers[0]);
      const activityWindow = groundPlayerActions && effect.channel === 'observed' && (endsAt < materials.state.time || privateNpcWorkObservation)
        ? { startTime:task.baseTime, endTime:endsAt } : undefined;
      const communication=communicationPublication(effect);
      const record = materials.add({ kind: effect.channel === 'told' ? 'told' : 'event', text: effect.text,
        entityIds: effect.entityIds, sourceIds: [marker,...deliverySources,...communication.sourceIds,...(lookup?.factIds??[]),...(contactReceipt?[contactReceipt.recordId]:[])], knownBy: [...new Set([...effect.observers,...(effect.speakerId ? [effect.speakerId] : [])])], public: false,
        readerVisible: effect.readerVisible, ...(effect.speakerId ? { speakerId: effect.speakerId } : {}),
        ...(activityWindow ? { activityWindow } : {}), ...communication.fields });
      if(journey){
        departJourney(materials.state,journey,record.id);
        stateWrites.set(`${journey.actorId}:locationId`,{version:record.version,value:null,taskId:task.id});
        stateWrites.set(`${journey.actorId}:condition`,{version:record.version,value:'在途中',taskId:task.id});
      }
      if(resource)(resource.kind==='npc-batch-handoff'?recordHandoff:resource.operation?recordPlacement:resource.rule?recordConsumption:recordPurchase)(materials.state.resources,resource,
        {requestId,time:materials.state.time,sourceId:record.id});
      if(lookup)recordLookup(materials.state,lookup,record);
      const scene=sceneOrders.get(task.id);
      if(scene)recordScene(materials.state,scene,row.effectIndex,record);
      for(const change of result.stateChanges)if(change.deviceAccess&&change.effectIndex===row.effectIndex)
        applyLookupDeviceChange(materials.state,change.entityId,change.deviceAccess,record.id);
      task.publishedIds.push(record.id);
      for(const stateRef of task.createdStates??[])if(stateRef.effectIndex===row.effectIndex){
        const stateRecord=materials.state.records.find(item=>item.id===stateRef.sourceId);
        stateRecord.knownBy=[...new Set([...stateRecord.knownBy,...effect.observers])];stateRecord.readerVisible=effect.readerVisible;
        stateRecord.sourceIds.push(record.id);
      }
      materials._rebuild();
      for (const actorId of effect.observers) invalidateActor(actorId, record.id, effect.speakerId, effect.channel);
      trace.publications.push({ taskId: task.id, effectIndex: row.effectIndex, sourceId: record.id,
        recipients: copy(effect.observers), channel: effect.channel });
      if(sight){
        const sourceIds=publishWorldArrival(materials,[sight],record);
        task.publishedIds.push(...sourceIds);
        for(const sourceId of sourceIds)trace.publications.push({taskId:task.id,sourceId,recipients:[playerId],channel:'observed'});
        stopFutureWorldTasks();
        worldHandoffState.current={kind:'sight',taskId:task.id,at:nextTime,sourceIds:[record.id,...sourceIds]};
        event('cooperative.world_sight.observed',worldHandoffState.current);
      }
      recordSceneDangerObservation(work,materials.state,task,effect,record.id);
      if(arrivalObservations&&departure!==materials.state.locationId&&result.stateChanges.some(change=>
        change.entityId===playerId&&change.locationId===materials.state.locationId&&change.effectIndex===row.effectIndex)){
        const observations=arrivalWorldObservations(work,materials.state,materials.state.locationId);
        if(observations.length){
          const sourceIds=publishWorldArrival(materials,observations,record);
          task.publishedIds.push(...sourceIds);
          for(const sourceId of sourceIds)trace.publications.push({taskId:task.id,sourceId,recipients:[playerId],channel:'observed'});
          stopFutureWorldTasks();
          worldHandoffState.current={kind:'arrival',taskId:task.id,at:nextTime,sourceIds:[record.id,...sourceIds]};
          event('cooperative.world_arrival.observed',worldHandoffState.current);
        }
      }
    } else fail('PUBLICATION_INVALID', '正文不能创造世界事件');
    published.add(key);
  }

export function publishBatch({ publicationBatch, invalidateActor }, action) {
  publicationBatch.pending = [];
  try { return action(); }
  finally {
    const invalidations = publicationBatch.pending;
    publicationBatch.pending = null;
    for (const { actorId, sourceId, speakerId, channel } of invalidations)
      invalidateActor(actorId, sourceId, speakerId, channel);
  }
}

// 通用预检职责：temporal-projection；原函数、检查顺序、Error与副本语义保持。
import { fail, copy } from '../../protocol.mjs';
import { checkLookupAdoption } from '../../information-access.mjs';
import { advanceJourneyClock, activeJourney, checkDeparture, departJourney } from '../../actor-journeys.mjs';
import { playerDecisionBoundary, assertPlayerDecisionTime, assertPendingPlayerDecision } from '../../player-decision.mjs';
import { sceneDangerView, checkSceneDangerCuePublication, prepareSceneDanger } from '../../scene-danger.mjs';
import { worldRulingConflict, dueWorldNodes, actorNonliving, prepareWorldSight, checkWorldClock, arrivalWorldObservations, assertArrivalRuling } from '../../world-nodes.mjs';
import { undeliveredEffects } from '../../closure-delivery.mjs';
import { checkResourceObjectIdentity } from '../../resource-purchases.mjs';
import { checkSceneAdoption, adoptScene } from '../../scene-generation.mjs';
import { sceneSupplyScope } from '../../scene-supplies.mjs';
import { movementChanges } from '../../movement.mjs';
import { validateExplicitWaitLimit, projectedPlayerWait } from '../../player-scope.mjs';

export function validateSameLocationSpeechState({ strictSpeech, isSoloPlayerAct, work, rulingDecisionBases }, task, ruling) {
    if(!strictSpeech||!isSoloPlayerAct(task)||ruling.advanceMinutes!==0)return;
    const playerId=work.play.playerEntityId;
    const {locationId,condition}=rulingDecisionBases.get(task.id).actorStates[playerId];
    const stateChangeIndices=ruling.stateChanges.flatMap((row,index)=>row.entityId===playerId&&
      (row.locationId===undefined||row.locationId===locationId)&&row.condition!==undefined&&row.condition!==condition?[index]:[]);
    if(!stateChangeIndices.length)return;
    const speechEffectIndices=ruling.effects.flatMap((row,index)=>row.channel==='told'&&row.speakerId===playerId?[index]:[]);
    if(speechEffectIndices.length)fail('RULING_INVALID',
      '同地零分钟候选不能同时改写玩家持续状态并认定话已送达。若未授权改变站位或持续姿态，从原处重新核观察和是否听见，不能只删状态保留原送达；确需先做原话授权的实际操作，交 coordinate/scope_change，先采用操作再核发言。',
      {kind:'same_location_speech_state',locationId,condition,stateChangeIndices,speechEffectIndices});
  }

export function preflightDangerScopeGaps({ dangerScopeGaps, work, materials, isSoloPlayerAct, matchesDangerScopeGap }, plan) {
    if(!dangerScopeGaps.size)return;
    const current=sceneDangerView(work,materials.state);
    if(!current?.source)return;
    for(const task of plan.tasks){
      if(!isSoloPlayerAct(task))continue;
      for(const [priorTaskId,gap] of dangerScopeGaps){
        if(!matchesDangerScopeGap(gap,current)||!task.playerScope.quote.includes(gap.quote))continue;
        fail('PLAN_INVALID','该动作已明确缺当前危险依据。换任务号或扩大同一引句不能重新裁决；须先实际发表不同的危险来源，或用当前有据所见核 blocked 交回未完成动作。',
          {kind:'danger_scope_unchanged',taskId:task.id,priorTaskId,actorId:gap.actorId,locationId:gap.locationId,sourceId:gap.sourceId});
      }
    }
  }

export function projectRulingClock({ journeys, work, requestId }, state,task,end) {
    if(journeys){
      let sequence=0;
      const view={work,state,add:()=>({id:`clock-preview-${++sequence}`})};
      const {interrupted}=advanceJourneyClock(view,requestId,end,ids=>
        worldRulingConflict(state,work.play.playerEntityId,task,task.result,ids));
      return {conflict:interrupted};
    }
    const due=dueWorldNodes(work,state,end);
    const affected=due.flatMap(node=>node.changes.map(change=>change.actorId)).filter(id=>!actorNonliving(state,id));
    return {due,affected,conflict:worldRulingConflict(state,work.play.playerEntityId,task,task.result,affected)};
  }

export function offsiteRouteCrossing({ work, strictSpeech }, state,task,time,end,danger){
    const playerId=work.play.playerEntityId, result=task.result;
    if(!strictSpeech||!work.movement||!task.includePlayerAction||task.playerScope?.kind!=='act'||task.phase!==undefined||
      task.baseTime!==time||task.actingEntityIds.length!==1||task.actingEntityIds[0]!==playerId||task.proposalTaskIds.length||
      danger?.view||danger?.at!=null||result.effects.length!==1||result.stateChanges.length!==1||
      result.completedScheduleIds.length||result.playerDecision!==undefined)return false;
    const [move]=result.stateChanges, [effect]=result.effects;
    const from=state.actors[playerId].locationId, to=move.locationId;
    if(move.entityId!==playerId||move.passive||!to||from===to||move.effectIndex!==0||
      effect.channel!=='observed'||!effect.readerVisible||effect.observers.length!==1||effect.observers[0]!==playerId||
      !effect.entityIds.includes(to)||effect.entityIds.some(id=>id!==from&&id!==to&&id!==playerId))return false;
    const due=dueWorldNodes(work,state,end);
    return due.some(node=>node.at<end)&&due.every(node=>node.changes.every(({actorId,onArrival})=>
      actorNonliving(state,actorId)||![from,to].includes(state.actors[actorId]?.locationId)&&
        ![from,to].includes(onArrival?.locationId)));
  }

export function preflightPublicationTime({
  tasks, published, applied, publications, materials, adoptedPlayerWaits, sceneOrders, work,
  resourcePurchases, adoptedResourceScopes, worldNodes, journeys, input, encounterOrders,
  lookupOrders, resourceOrders, checkResource, offsiteCrossings, offsiteRouteCrossing,
  projectRulingClock, journeyOrders, arrivalObservations, applyResource, movementOrigins, stateWrites,
  waitLimits, groundPlayerActions
}, plan) {
    for (const row of plan.publish) {
      const task=tasks.get(row.taskId);
      if(task?.kind==='narrate'&&task.status==='resolved')fail('PUBLICATION_INVALID','正文不能创造世界事件',{kind:'narrative_publication',taskId:task.id});
      if(task?.kind==='actor'&&task.status==='resolved'&&row.effectIndex!==undefined)fail('PUBLICATION_INVALID','人物任务只能发布明确台词',{kind:'actor_publication_shape',taskId:task.id});
      if(task?.kind==='adjudicate'&&task.status==='resolved'&&
        (!Number.isSafeInteger(row.effectIndex)||!task.result.effects[row.effectIndex]))fail('PUBLICATION_INVALID','后果索引无效',{
          kind:'ruling_publication_index',taskId:task.id,effectIndex:row.effectIndex??null,
          validEffectIndices:task.result.effects.map((_,index)=>index),
          publishedEffectIndices:task.result.effects.flatMap((_,index)=>published.has(`${task.id}:${index}`)?[index]:[]),
        });
    }
    const boundary = playerDecisionBoundary(tasks.values(), { applied, publications,
      selectedTaskIds: plan.publish.map(row => row.taskId) });
    let windowEndsAt = materials.state.time;
    const prospectiveWaits = [...adoptedPlayerWaits];
    const adopting = new Set(applied);
    const hasScene=plan.publish.some(row=>sceneOrders.has(row.taskId)&&!applied.has(row.taskId));
    const sceneProjection=hasScene?{...work,entities:[...work.entities],characters:[...work.characters],...(work.movement?{
      movement:{...work.movement,routes:[...work.movement.routes]}}:{})}:undefined;
    const sceneState=hasScene?{work:materials.state.work,actors:copy(materials.state.actors),entities:copy(materials.state.entities),
      ...(materials.state.encounterBook?{encounterBook:copy(materials.state.encounterBook)}:{}),
            ...(materials.state.scene?{scene:copy(materials.state.scene)}:{}),
      ...(materials.state.workProgram?{workProgram:copy(materials.state.workProgram),records:copy(materials.state.records),acquisitions:copy(materials.state.acquisitions)}:{}),
      worldChanges:materials.state.worldChanges,actorJourneys:materials.state.actorJourneys}:undefined;
    const projectedDeviceWrites = new Map();
    const incomingLocations = work.movement||resourcePurchases||sceneOrders.size ? Object.fromEntries(Object.entries(materials.state.actors)
      .map(([id,{locationId}])=>[id,{locationId}])) : undefined;
    let projectedResources;
    const prospectiveResourceScopes=[...adoptedResourceScopes];
    const worldProjection=worldNodes||journeys?{actors:copy(materials.state.actors),worldChanges:copy(materials.state.worldChanges??[]),
      ...(journeys?{time:materials.state.time,actorJourneys:copy(materials.state.actorJourneys),scene:materials.state.scene,
        records:materials.state.records,acquisitions:materials.state.acquisitions}:{})}:undefined;
    const dangerProjection=work.sceneDanger?{locationId:materials.state.locationId,time:materials.state.time,
      sceneDanger:materials.state.sceneDanger,records:materials.state.records}:undefined;
    const isToldToOrByNonliving=(effect,view)=>effect?.channel==='told'&&
      (actorNonliving(view,effect.speakerId)||effect.observers.some(id=>actorNonliving(view,id)));
    for (const [publishIndex, row] of plan.publish.entries()) {
      const task = tasks.get(row.taskId);
      if(journeys&&task){
        const travels=id=>activeJourney(worldProjection,id);
        const effect=task.kind==='adjudicate'?task.result?.effects?.[row.effectIndex]:undefined;
        if(task.kind==='actor'&&(travels(task.actorId)||task.result?.speech.some(item=>item.recipients.some(travels)))||
          task.kind==='adjudicate'&&(task.actingEntityIds.some(travels)||task.result?.stateChanges.some(item=>travels(item.entityId))||
            effect&&(travels(effect.speakerId)||effect.observers.some(travels))))
          fail('PLAN_INVALID','在途人物未能在场行动、接收或发表当面见闻',{taskId:task.id});
      }
      if(worldProjection&&(task?.kind==='actor'&&(actorNonliving(worldProjection,task.actorId)||
        task.result?.speech.some(speech=>speech.recipients.some(id=>actorNonliving(worldProjection,id))))||
        task?.kind==='adjudicate'&&isToldToOrByNonliving(task.result?.effects?.[row.effectIndex],worldProjection)))
        fail('PLAN_INVALID','不能发表已退出活人状态的发言或投递给其本人',{taskId:task.id});
      if(task?.kind==='adjudicate'&&task.status==='resolved'&&task.result.worldSight){
        const locationId=worldProjection.actors[work.play.playerEntityId].locationId;
        prepareWorldSight(work,{...worldProjection,locationId,time:windowEndsAt},task,task.result,'PLAN_INVALID');
        if(plan.tasks.length||plan.publish.some(item=>item.taskId!==task.id)||plan.convey||plan.finish||
          task.result.effects.some((_,index)=>!published.has(`${task.id}:${index}`)&&
            !plan.publish.some(item=>item.taskId===task.id&&item.effectIndex===index)))
          fail('PLAN_INVALID','先完整发表本次实际观察，待可见来源生效再安排交付', {kind:'world_sight',taskId:task.id});
        const missing=undeliveredEffects(tasks,{applied,published}).filter(item=>item.taskId!==task.id);
        if(missing.length)fail('PLAN_INVALID','目击前先发表此前已采用的后果',{kind:'delivery_effects_unpublished',missing});
      }
      // 非时间错误沿原校验路径处理，不将来源/身份/状态错误归为可修订时间计划。
      if (task?.kind !== 'adjudicate' || task.status !== 'resolved' ||
        !Number.isSafeInteger(row.effectIndex) || !task.result.effects[row.effectIndex] || adopting.has(task.id)) {
        if(row.dangerCue!==undefined)checkSceneDangerCuePublication(task,undefined,row);
        continue;
      }
      checkResourceObjectIdentity(work,materials.state,task,task.result,
        {time:windowEndsAt,actors:incomingLocations,code:'PLAN_INVALID'});
      const danger=dangerProjection&&prepareSceneDanger(work,{...worldProjection,...dangerProjection},task,task.result,'PLAN_INVALID');
      if(work.sceneDanger&&(danger?.view||danger?.at!=null)&&
        (windowEndsAt!==materials.state.time||plan.publish.some(item=>item.taskId!==task.id)||plan.tasks.length||plan.convey||plan.finish))
        fail('PLAN_INVALID','现场危险或本世终点须先单独采用，再按真实结果组织后续',{taskId:task.id,kind:'scene_danger'});
      checkSceneDangerCuePublication(task,danger,row);
      const endsAt = danger?.at??(task.baseTime + task.result.advanceMinutes);
      if(sceneOrders.get(task.id)?.supplies.length)sceneState.resources=projectedResources??=copy(materials.state.resources);
      const scene=sceneOrders.has(task.id)?checkSceneAdoption(sceneProjection,sceneState,task,plan.publish,task.proposalTaskIds.map(id=>tasks.get(id))):undefined;
      if(scene){
        const scope=sceneSupplyScope(task,input.text,windowEndsAt,prospectiveResourceScopes);
        adoptScene(sceneProjection,sceneState,scene);
        if(scope)prospectiveResourceScopes.push(scope);
      }
      if(encounterOrders.has(task.id)&&(plan.publish.length!==1||plan.tasks.length||plan.convey||plan.finish||
        task.baseTime!==materials.state.time||materials.state.locationId!==encounterOrders.get(task.id).locationId))
        fail('PLAN_INVALID','先采用实际相遇，再从已登记的本世人物安排交谈');
      const lookup=lookupOrders.get(task.id);
      if(lookup){
        if(plan.publish.length!==1||plan.tasks.length||plan.convey||plan.finish)
          fail('PLAN_INVALID','先单独发表查阅的实际结果，不能同时派后续或交回',{kind:'information_lookup',taskId:task.id});
        checkLookupAdoption(work,materials.state,task,lookup);
      }
      const resource=resourceOrders.get(task.id);
      if(resource){
        if(resource.offer&&!resource.operation&&projectedDeviceWrites.has(work.resourcePurchases.paymentDeviceId))
          fail('PLAN_INVALID','先发表付款设备状态，再重新核购买候选',{kind:'purchase_stale',taskId:task.id});
        projectedResources??=copy(materials.state.resources);
        checkResource(resource,projectedResources,task,windowEndsAt,
          incomingLocations[work.play.playerEntityId].locationId,prospectiveResourceScopes,{...materials.state,...worldProjection,actors:Object.fromEntries(Object.entries(incomingLocations).map(([id,row])=>[id,{...materials.state.actors[id],...worldProjection?.actors[id],...row}]))});
      }
      let interrupted=false;
      if(worldProjection){
        if(offsiteCrossings.has(task.id)&&!offsiteRouteCrossing(worldProjection,task,windowEndsAt,endsAt,danger))
          checkWorldClock(work,worldProjection,task.baseTime,{advanceMinutes:endsAt-task.baseTime});
        if(task.actingEntityIds.some(id=>actorNonliving(worldProjection,id)) || task.result.effects.some(effect=>isToldToOrByNonliving(effect,worldProjection)))
          fail('PLAN_INVALID','该结果的行动或送达条件已随实际局面失效，请取代旧候选',{taskId:task.id});
        const {due,affected,conflict}=projectRulingClock(worldProjection,task,Math.max(windowEndsAt,endsAt));
        interrupted=danger?.at!=null||conflict;
        if(interrupted){
          if(plan.tasks.length||plan.publish.some(item=>item.taskId!==task.id)||plan.convey||plan.finish)
            fail('PLAN_INVALID','先单独采用这一时钟步骤，再按现场实际后果安排交付；不能先派后续',{taskId:task.id});
          const missing=undeliveredEffects(tasks,{applied,published});
          if(missing.length)fail('PLAN_INVALID','过时钟边界前先发表此前已采用的后果',
            {kind:'delivery_effects_unpublished',missing});
        }
        for(const node of due??[])worldProjection.worldChanges.push({id:node.id,subjects:node.changes.map(({actorId})=>({actorId,
          outcome:affected.includes(actorId)?'ceased_living':'already_nonliving'}))});
        const journey=journeyOrders.get(task.id);
        if(journey&&!interrupted){
          if(plan.publish.length!==1||plan.tasks.length||plan.convey||plan.finish)
            fail('PLAN_INVALID','先单独采用实际出发，再安排用时、接触或交付',{taskId:task.id});
          const superseded=new Set(plan.supersede.map(row=>typeof row==='string'?row:row.taskId));
          if(![...tasks.values()].some(row=>row.kind==='adjudicate'&&row.status==='resolved'&&!adopting.has(row.id)&&!superseded.has(row.id)&&
            row.includePlayerAction&&row.actingEntityIds.includes(work.play.playerEntityId)&&row.baseTime===windowEndsAt&&row.result.advanceMinutes>0))
            fail('PLAN_INVALID','只有本轮有同一起点的玩家正耗时候选，才可核实离屏出发',{taskId:task.id});
          checkDeparture(work,worldProjection,journey,windowEndsAt,'PLAN_INVALID');
          departJourney(worldProjection,journey,`clock-departure-${task.id}`);
        }
        const playerId=work.play.playerEntityId;
        const arrival=arrivalObservations&&!interrupted&&task.result.stateChanges.find(change=>change.entityId===playerId&&
          change.locationId!==undefined&&change.locationId!==worldProjection.actors[playerId].locationId);
        if(arrival&&arrivalWorldObservations(work,worldProjection,arrival.locationId).length){
          if(plan.tasks.length||plan.publish.length!==1||plan.convey||plan.finish)
            fail('PLAN_INVALID','抵达有待交回的现场变化，先单独采用实际到达；不得连跑后段',{kind:'world_arrival',taskId:task.id});
          const missing=undeliveredEffects(tasks,{applied,published});
          if(missing.length)fail('PLAN_INVALID','抵达前先发表此前已采用的后果',{kind:'delivery_effects_unpublished',missing});
          assertArrivalRuling(task,arrival,playerId,'PLAN_INVALID');
        }
        for(const change of interrupted?[]:task.result.stateChanges)if(change.locationId!==undefined&&Object.hasOwn(worldProjection.actors,change.entityId)){
          worldProjection.actors[change.entityId].locationId=change.locationId;
          if(dangerProjection&&change.entityId===work.play.playerEntityId)dangerProjection.locationId=change.locationId;
        }
      }
      if(resource&&!interrupted){
        applyResource(projectedResources,resource);
        prospectiveResourceScopes.push(resource);
      }
      if(work.movement||scene?.routes.length){
        const moves=movementChanges(scene?scene.work:work,incomingLocations,task,task.result,movementOrigins.get(task.id));
        if(moves.some(({actorId})=>actorId===work.play.playerEntityId)&&task.baseTime!==windowEndsAt)
          fail('RULING_INVALID','玩家移动必须从当前已采用时刻开始，不能叠用已消耗的时间',{taskId:task.id});
        if(moves.some(({effectIndex})=>!plan.publish.some(item=>item.taskId===task.id&&item.effectIndex===effectIndex)))
          fail('RULING_INVALID','采用移动裁决时须同时发表实际到达后果',{taskId:task.id});
      }
      if(incomingLocations&&!interrupted)
        for(const change of task.result.stateChanges)if(change.locationId!==undefined&&Object.hasOwn(incomingLocations,change.entityId))
          incomingLocations[change.entityId].locationId=change.locationId;
      if(incomingLocations&&!interrupted&&scene)for(const appearance of scene.appearances)
        incomingLocations[appearance.actorId].locationId=appearance.locationId;
      if(worldProjection&&!interrupted&&scene)for(const appearance of scene.appearances)
        Object.assign(worldProjection.actors[appearance.actorId],{locationId:appearance.locationId,condition:appearance.condition});
      if(!interrupted&&sceneState)for(const change of task.result.stateChanges)if(Object.hasOwn(sceneState.actors,change.entityId))
        Object.assign(sceneState.actors[change.entityId],copy(change));
      if(journeys)for(const [id,actor] of Object.entries(worldProjection.actors)){
        if(Object.hasOwn(incomingLocations,id))incomingLocations[id].locationId=actor.locationId;
      }
      if(!interrupted)for(const change of task.result.stateChanges){
        const {entityId,deviceAccess,effectIndex}=change;
        if(!materials.state.informationAccess||!Object.hasOwn(materials.state.informationAccess.devices,entityId))continue;
        const prior=stateWrites.get(`${entityId}:deviceWrite`), projected=projectedDeviceWrites.get(entityId);
        if(prior?.version>task.baseVersion&&(deviceAccess||prior.confirmed)||
          projected&&projected.taskId!==task.id&&(deviceAccess||projected.confirmed))
          fail('PLAN_INVALID','媒介已有先行状态变更，须依据其实际发表结果再核新状态',{kind:'information_device',taskId:task.id,entityId});
        if(deviceAccess&&!plan.publish.some(item=>item.taskId===task.id&&item.effectIndex===effectIndex))
          fail('PLAN_INVALID','采用媒介状态确认须同批发表对应观察',{kind:'information_device',taskId:task.id,entityId});
        projectedDeviceWrites.set(entityId,{taskId:task.id,confirmed:!!deviceAccess});
      }
      assertPlayerDecisionTime(boundary, { taskId: task.id, endsAt, currentTime: materials.state.time });
      if(waitLimits.length&&task.playerScope?.kind==='wait')
        validateExplicitWaitLimit(task,task.result,{input,limits:waitLimits,prior:[...adopting].map(id=>tasks.get(id))});
      if (!(task.includePlayerAction && task.actingEntityIds.includes(work.play.playerEntityId)) && endsAt > windowEndsAt) {
        const availablePlayerWindows = [], seen = new Set();
        for (let index = publishIndex + 1; index < plan.publish.length; index++) {
          const later = plan.publish[index], candidate = tasks.get(later.taskId);
          if (candidate?.kind !== 'adjudicate' || candidate.status !== 'resolved' || adopting.has(candidate.id) || seen.has(candidate.id) ||
            !candidate.includePlayerAction || !candidate.actingEntityIds.includes(work.play.playerEntityId) ||
            !Number.isSafeInteger(later.effectIndex) || !candidate.result.effects[later.effectIndex]) continue;
          const candidateEndsAt = candidate.baseTime + candidate.result.advanceMinutes;
          if (candidateEndsAt < endsAt) continue;
          seen.add(candidate.id);
          availablePlayerWindows.push({taskId:candidate.id,endsAt:candidateEndsAt,publishIndex:index});
        }
        fail('PLAYER_TIME_WINDOW_EXCEEDED','NPC/环境未来完成不能替玩家授权等待',
          {taskId:task.id,endsAt,playerWindowEndsAt:windowEndsAt,...(availablePlayerWindows.length ? {availablePlayerWindows} : {})});
      }
      const wait = projectedPlayerWait(task,{input,adopted:prospectiveWaits,windowEndsAt,endsAt});
      if(wait)prospectiveWaits.push(wait);
      windowEndsAt = Math.max(windowEndsAt, endsAt);
      if(dangerProjection)dangerProjection.time=windowEndsAt;
      adopting.add(task.id);
    }
    if (groundPlayerActions) {
      const handoff = plan.finish?.accepted === true || plan.tasks.some(task => task.kind === 'narrate' && task.closeTurn === true);
      const superseded = new Set(plan.supersede.map(row => typeof row === 'string' ? row : row.taskId));
      assertPendingPlayerDecision(tasks.values(), { adopting, superseded, currentTime: materials.state.time, endsAt: windowEndsAt, handoff });
    }
  }

import { buildHostPhasePacket } from './host-phase-packet.mjs';
// 通用引擎：主持请求组装。原阶段、指导、字段优先级与Error保持。
import { hostRequestPhase, activeHostRequestRule } from './host-request-phase.mjs';
import { copy } from '../protocol.mjs';
import { REQUEST_CHECKPOINT_RULE, WAIT_SCOPE_CORRECTION_RULE, sameStartSpeechWindow, SAME_START_SPEECH_WINDOW_RULE, retiredReplyCoordinationIds, isSettledJointWaitCheckpoint, isWorldSightDelivery } from '../host-phase-context.mjs';
import { encounterContactOptions } from '../encounters.mjs';
import { needsSceneDangerCueReview } from '../scene-danger.mjs';
import { retailInspectionView } from '../resource-purchases.mjs';

import { hostCurrentDecisionMaterials, isTimedObservationAdoptionRuling, isPlainTimedObservationAdoptionRuling } from '../host-material-view.mjs';


import { isTimedActionDeliveryFrontier, isLocalActionDeliveryFrontier, isLocalActionDeliveryCheckpoint, isTimedSoloActionCheckpoint, LOCAL_ACTION_DELIVERY_INSTRUCTIONS, TIMED_ACTION_DELIVERY_INSTRUCTIONS } from '../host-player-frontier.mjs';
import { NARRATIVE_REVIEW_RULE } from '../host-narrative-review.mjs';
import { isObservationReportCheckpoint, OBSERVATION_REPORT_CHECKPOINT_INSTRUCTIONS } from '../actor-observation-view.mjs';
import { independentWorkWindow, INDEPENDENT_WORK_WINDOW_RULE, currentIndependentWorkWindow, CURRENT_INDEPENDENT_WORK_WINDOW_RULE } from '../independent-work-window.mjs';
import { dueWorldNodes } from '../world-nodes.mjs';
import { informationAccessView } from '../information-access.mjs';
import { observationTaskRule } from '../observe-now.mjs';

export function buildHostRequest({
  hostPayload, groundPlayerActions, requireGroundedSpeech, tasks, strictSpeech, timeFrontier,
  rejectAndDeliver, playerFrontierPhase, currentWork, proposalPhase, hostRule, openingRule,
  nearbyReplyFrontier, speechPhase, adoptionClosure, waitContinuation, adoptionPhase,
  speechDeliveryFrontier, requestId, openingInstructions, hostVisibleMaterials, narrativeSourceSet,
  applied, trace, work, mixedAdoption, pendingReplies, published, hostBackgroundCatalog, checkpoint,
  immediateObservationAdoption, waitScopeCorrection, boundary, materials, turnStartTime,
  timingCorrection, worldHandoffState, state, singleObservationAdoption, reportTargets,
  turnReviewState, input, frontier, speechReviewQueue, resourceOrders, worldNodes, projectRulingClock,
  journeys, playerSpeechDelivered, matchesDangerScopeGap, dangerScopeGaps, resourcePurchases,
  rulingDecisionBases, lookupEnabled, lookupDelivery, isSoloPlayerAct, lookupOrders, encounterOrders
}) {
const {
  revisionTarget, repairOpeningDependency, openingError, repairOpeningTaskFields,
  repairOpeningSpeechDeclaration, repairOpeningClosure, repairOpeningObservation,
  repairOpeningPlayerActor, repairOpeningActorProposal, repairOpening, repairTimedDelivery,
  repairTimedSupersede, repairTimed, repairFrontierAdopt, singleProposal, rejectedTasks,
  repairProposalReaction, repairProposalScope, reviewShapeTarget, closedNarrativeRepair,
  rule, plansWorld, opening, indexPacket,
} = hostRequestPhase({
  hostPayload, groundPlayerActions, requireGroundedSpeech, tasks, strictSpeech, timeFrontier,
  rejectAndDeliver, playerFrontierPhase, currentWork, proposalPhase, hostRule, openingRule,
  nearbyReplyFrontier, speechPhase, adoptionClosure, waitContinuation, adoptionPhase,
  speechDeliveryFrontier,
});
      const { packet, reviewQueryCharacters, timedReplyCheckpoint } = buildHostPhasePacket({
  indexPacket, hostPayload, opening, requireGroundedSpeech, requestId, repairOpeningDependency, openingInstructions, repairOpeningTaskFields, repairOpeningSpeechDeclaration, repairOpeningClosure, repairOpeningObservation, repairOpeningPlayerActor, repairOpeningActorProposal, groundPlayerActions, work, rule, closedNarrativeRepair, hostVisibleMaterials, narrativeSourceSet, strictSpeech, trace, repairFrontierAdopt, reviewShapeTarget, repairTimedDelivery, repairTimedSupersede, mixedAdoption, hostRule, pendingReplies, currentWork, repairProposalReaction, repairProposalScope, rejectedTasks, singleProposal, hostBackgroundCatalog, checkpoint, immediateObservationAdoption, speechDeliveryFrontier, tasks, applied, published
});
      const scopedPacket=rule===hostRule&&waitScopeCorrection?{...packet,waitScopeCorrection,
        instructions:WAIT_SCOPE_CORRECTION_RULE+'\n'+packet.instructions}:packet;
      if(groundPlayerActions&&requireGroundedSpeech&&!boundary&&!pendingReplies.length&&!hostPayload.repair){
        const playerId=work.play.playerEntityId;
        const window=sameStartSpeechWindow({tasks,applied,playerId,playerLocationId:materials.state.actors[playerId].locationId,startTime:turnStartTime});
        if(window){
          scopedPacket.sameStartSpeechWindow=window;
          scopedPacket.instructions=SAME_START_SPEECH_WINDOW_RULE+'\n'+scopedPacket.instructions;
          scopedPacket.materials=hostCurrentDecisionMaterials(hostVisibleMaterials,scopedPacket,requestId);
          delete scopedPacket.materialIndex;
          scopedPacket.materialReadPolicy='默认带本轮、前轮、实体近况、实际接触和候选所引原文。缺会改变实际先后或安全条件的旧依据，沿原query按准确来源ID或实体补查；不从省略推断不存在。';
        }
        const windowContext={work,tasks,applied,time:materials.state.time,startTime:turnStartTime};
        const independent=independentWorkWindow({...windowContext,current:materials.state.actors});
        if(independent){scopedPacket.independentWorkWindow=independent;scopedPacket.instructions=INDEPENDENT_WORK_WINDOW_RULE+'\n'+scopedPacket.instructions;}
        const currentIndependent=currentIndependentWorkWindow(windowContext);
        if(currentIndependent){scopedPacket.currentIndependentWorkWindow=currentIndependent;scopedPacket.instructions=CURRENT_INDEPENDENT_WORK_WINDOW_RULE+'\n'+scopedPacket.instructions;}
      }
      const speechOrderOnly=rule===hostRule&&scopedPacket.sameStartSpeechWindow&&!waitScopeCorrection&&!timingCorrection&&
        !scopedPacket.independentWorkWindow&&!scopedPacket.currentIndependentWorkWindow;
      if(speechOrderOnly)scopedPacket.instructions=SAME_START_SPEECH_WINDOW_RULE;
      const currentIndependentOnly=rule===hostRule&&scopedPacket.currentIndependentWorkWindow&&!waitScopeCorrection&&!timingCorrection&&
        !scopedPacket.sameStartSpeechWindow&&!scopedPacket.independentWorkWindow;
      if(currentIndependentOnly){
        scopedPacket.instructions=CURRENT_INDEPENDENT_WORK_WINDOW_RULE;
        scopedPacket.materials=hostCurrentDecisionMaterials(hostVisibleMaterials,scopedPacket,requestId);
        delete scopedPacket.materialIndex;
        scopedPacket.materialReadPolicy='默认带本轮、前轮、设定、实体近况和任务所引全文。旧依据用原 query 按准确来源ID或作品实体ID补查；不从省略断言不存在。';
      }
      const actionDeliveryWorkset=strictSpeech&&rule===hostRule&&!pendingReplies.length&&!nearbyReplyFrontier&&!waitScopeCorrection&&!timingCorrection&&
        !scopedPacket.sameStartSpeechWindow&&!scopedPacket.independentWorkWindow&&!scopedPacket.currentIndependentWorkWindow;
      const retiredReplyTasks=actionDeliveryWorkset&&!worldHandoffState.current&&!hostPayload.sceneDanger&&!hostPayload.repair
        ?retiredReplyCoordinationIds(tasks,applied):undefined;
      const timedActionDelivery=actionDeliveryWorkset&&isTimedActionDeliveryFrontier(retiredReplyTasks?.size
        ?{...scopedPacket,tasks:scopedPacket.tasks.filter(task=>!retiredReplyTasks.has(task.id))}:scopedPacket);
      const localActionDelivery=actionDeliveryWorkset&&isLocalActionDeliveryFrontier(scopedPacket);
      const actionCheckpointContext={tasks,applied,published,playerId:work.play.playerEntityId,
        startLocation:state.actors[work.play.playerEntityId].locationId};
      const actionCheckpointWorkset=actionDeliveryWorkset&&!scopedPacket.directSpeechContactBlocks?.length;
      const localActionCheckpoint=actionCheckpointWorkset&&isLocalActionDeliveryCheckpoint(scopedPacket,actionCheckpointContext);
      const timedSoloActionCheckpoint=actionCheckpointWorkset&&isTimedSoloActionCheckpoint(scopedPacket,actionCheckpointContext);
      const settledJointWaitCheckpoint=actionCheckpointWorkset&&isSettledJointWaitCheckpoint(scopedPacket,actionCheckpointContext);
      const worldSightDelivery=actionCheckpointWorkset&&isWorldSightDelivery(scopedPacket,actionCheckpointContext);
      if(localActionCheckpoint||timedSoloActionCheckpoint||settledJointWaitCheckpoint){
        scopedPacket.materials=hostCurrentDecisionMaterials(hostVisibleMaterials,scopedPacket,requestId);
        delete scopedPacket.materialIndex;
        scopedPacket.instructions=REQUEST_CHECKPOINT_RULE;
        scopedPacket.materialReadPolicy='默认带本轮实际发表、前轮、近况及引用；旧依据沿原query按准确来源或实体ID补查。';
      }
      if(timedActionDelivery||localActionDelivery){
        scopedPacket.instructions=localActionDelivery?LOCAL_ACTION_DELIVERY_INSTRUCTIONS:TIMED_ACTION_DELIVERY_INSTRUCTIONS;
        scopedPacket.materials=hostCurrentDecisionMaterials(hostVisibleMaterials,scopedPacket,requestId);
        delete scopedPacket.materialIndex;
        scopedPacket.materialReadPolicy='默认带原话、候选、现态、本轮、前轮及明确引用；旧路段或接触证据用原query按准确来源ID或实体ID查。不从省略推不存在。';
      }
      const timedObservationAdoption=rule===hostRule&&!hostPayload.repair&&!waitScopeCorrection&&!timingCorrection&&
        !scopedPacket.sameStartSpeechWindow&&!scopedPacket.independentWorkWindow&&!scopedPacket.currentIndependentWorkWindow&&
        (isTimedObservationAdoptionRuling(singleObservationAdoption,work.play.playerEntityId,turnStartTime)||
          isPlainTimedObservationAdoptionRuling(singleObservationAdoption,work.play.playerEntityId,turnStartTime));
      if(timedObservationAdoption){
        scopedPacket.materials=hostCurrentDecisionMaterials(hostVisibleMaterials,scopedPacket,requestId);
        delete scopedPacket.materialIndex;
        scopedPacket.instructions='本步只核唯一有用时的玩家观察候选。逐条核完整原话、当前前置、实际时间、可见内容与尚未看清的部分。候选未发表；若已有依据且覆盖原意，可在原plan以publish逐项发表全部taskId/effectIndex并同批排closeTurn正文，后续独立终审。若漏原授权、时间不符、确有更早新风险或新选择，先纠正或接续，不替玩家决定。';
        scopedPacket.materialReadPolicy='默认带原话、候选、现态、本轮、前轮及明确引用；缺影响判断的旧原文沿原query按准确来源或实体ID取，不从省略推不存在。';
      }
      const timedReplyOnly=timedReplyCheckpoint&&!scopedPacket.directSpeechContactBlocks?.length&&!waitScopeCorrection&&!timingCorrection&&
        !scopedPacket.sameStartSpeechWindow&&!scopedPacket.independentWorkWindow&&!scopedPacket.currentIndependentWorkWindow;
      const observationReportOnly=rule===hostRule&&!waitScopeCorrection&&!timingCorrection&&
        !scopedPacket.sameStartSpeechWindow&&!scopedPacket.independentWorkWindow&&!scopedPacket.currentIndependentWorkWindow&&
        isObservationReportCheckpoint(scopedPacket,work.play.playerEntityId);
      const replySceneOnly=observationReportOnly&&reportTargets[0]?.kind==='delivered_reply_scene'&&
        !hostPayload.repair&&!hostPayload.sceneDanger&&!worldHandoffState.current&&!hostPayload.adoptionReviewTaskIds.length&&
        !hostPayload.adoptedPlayerWaits?.length;
      if(observationReportOnly&&!replySceneOnly){
        scopedPacket.materials=hostCurrentDecisionMaterials(hostVisibleMaterials,scopedPacket,requestId);
        delete scopedPacket.materialIndex;
        scopedPacket.instructions=OBSERVATION_REPORT_CHECKPOINT_INSTRUCTIONS;
        scopedPacket.materialReadPolicy='仅默认给当轮、前轮、现态和明确引用的原文，按 access 区分本人可读与叙事可见。旧证据循原 query 按准确 ID 或实体查；不从省略推不存在。';
      }
      const checkoutTask=actionDeliveryWorkset&&!worldHandoffState.current&&!boundary&&!hostPayload.repair&&!turnReviewState.request&&!hostPayload.sceneDanger&&
        !input.communications.length&&!frontier.length&&!speechReviewQueue.length&&!hostPayload.adoptionReviewTaskIds.length&&
        !currentWork.narrativeTaskIds.length&&!currentWork.unpublishedSpeechTaskIds.length&&!currentWork.actorProposalTaskIds.length&&
        !['unresolvedTaskIds','incompleteAdoptedRulings','conflictingActors'].some(key=>hostPayload.handoffState[key].length)&&
        currentWork.unadoptedRulingIds.length===1?tasks.get(currentWork.unadoptedRulingIds[0]):undefined;
      const checkout=checkoutTask&&resourceOrders.get(checkoutTask.id);
      const checkoutEnd=checkoutTask&&checkoutTask.baseTime+checkoutTask.result.advanceMinutes;
      const checkoutCheckpoint=checkout?.offer&&!checkout.operation&&checkoutTask.baseTime===materials.state.time&&checkoutTask.version===materials.version&&
        checkout.offer.locationId===materials.state.locationId&&
        !(materials.state.sceneDanger?.exposure?.deadline<=checkoutEnd)&&!dueWorldNodes(work,materials.state,checkoutEnd).length;
      if(checkoutCheckpoint){
        const taskId=checkoutTask.id;
        scopedPacket.checkoutCheckpoint={locationId:checkout.offer.locationId,item:checkout.offer.name,quantity:checkout.quantity,
          endsAt:checkoutEnd,planIfComplete:{kind:'plan',publish:[{taskId,effectIndex:0}],supersede:[],
            tasks:[{id:hostPayload.nextTaskId,kind:'narrate',dependencies:[taskId],sourceIds:[],closeTurn:true}]}};
        scopedPacket.instructions='核购买候选与完整原话；候选不是收据，按真实发表后的依赖安排交付。';
        scopedPacket.materials=hostCurrentDecisionMaterials(hostVisibleMaterials,scopedPacket,requestId);
        delete scopedPacket.materialIndex;
        scopedPacket.materialReadPolicy='默认给本轮、前轮、当前状态与任务所引原文。需旧来源时用原 query，不从省略推不存在。';
      }
      const clockTask=strictSpeech&&worldNodes&&!worldHandoffState.current&&!hostPayload.sceneDanger&&!hostPayload.repair&&
        !input.communications.length&&tasks.size===1&&!hostPayload.adoptionReviewTaskIds.length&&
        currentWork.unadoptedRulingIds.length===1?tasks.get(currentWork.unadoptedRulingIds[0]):undefined;
      const clockAdoption=clockTask?.playerScope?.kind==='wait'&&clockTask.includePlayerAction&&
        clockTask.actingEntityIds.includes(work.play.playerEntityId)&&clockTask.baseTime===materials.state.time&&
        clockTask.version===materials.version&&clockTask.result.advanceMinutes>0&&clockTask.result.effects.length&&
        projectRulingClock(journeys?copy(materials.state):materials.state,clockTask,clockTask.baseTime+clockTask.result.advanceMinutes).conflict;
      if(clockAdoption){
        scopedPacket.clockAdoption={taskId:clockTask.id};
        scopedPacket.instructions='核当前候选与完整原话；采用时先单独发表。';
      }
      const waitStopTask=actionCheckpointWorkset&&!boundary&&!worldHandoffState.current&&!hostPayload.sceneDanger&&!hostPayload.repair&&
        !turnReviewState.request&&!input.communications.length&&!frontier.length&&!speechReviewQueue.length&&
        !hostPayload.adoptionReviewTaskIds.length&&tasks.size===1&&currentWork.unadoptedRulingIds.length===1
        ?tasks.get(currentWork.unadoptedRulingIds[0]):undefined;
      const waitStopPlayer=work.play.playerEntityId;
      const waitStopLocation=materials.state.actors[waitStopPlayer].locationId;
      const waitStopResult=waitStopTask?.result;
      const waitStopEffect=waitStopResult?.effects[0];
      const soloWaitStopReview=waitStopTask?.playerScope?.kind==='wait'&&waitStopTask.phase===undefined&&
        waitStopTask.includePlayerAction&&waitStopTask.actingEntityIds.length===1&&waitStopTask.actingEntityIds[0]===waitStopPlayer&&
        waitStopTask.baseTime===materials.state.time&&waitStopTask.version===materials.version&&waitStopResult.advanceMinutes>0&&
        waitStopResult.playerDecision&&waitStopResult.effects.length===1&&waitStopEffect.channel==='observed'&&
        waitStopEffect.readerVisible&&waitStopEffect.observers.length===1&&waitStopEffect.observers[0]===waitStopPlayer&&
        waitStopEffect.entityIds.every(id=>id===waitStopPlayer||id===waitStopLocation)&&!waitStopResult.completedScheduleIds.length&&
        waitStopResult.stateChanges.every(row=>row.entityId===waitStopPlayer&&(row.locationId===undefined||row.locationId===waitStopLocation))&&
        (!worldNodes||!dueWorldNodes(work,materials.state,waitStopTask.baseTime+waitStopResult.advanceMinutes).length);
      if(soloWaitStopReview){
        scopedPacket.instructions='对完整原话复核这份候选是否真有要求截停的具体新条件；候选还不是已发生的选择。';
        scopedPacket.materials=hostCurrentDecisionMaterials(hostVisibleMaterials,scopedPacket,requestId);
        delete scopedPacket.materialIndex;
        scopedPacket.materialReadPolicy='默认带本轮、前轮、实体近况和任务所引原文；缺旧依据按原 query 补查，不从省略推不存在。';
      }
      if(worldSightDelivery){
        const sourceIds=new Set(scopedPacket.requestCheckpoint.publicResultSourceIds);
        scopedPacket.materials=hostVisibleMaterials.filter(row=>sourceIds.has(row.id));
        delete scopedPacket.materialIndex;
        scopedPacket.instructions='只核已发表的原地观察和实际选择点；正文另行验读。';
        scopedPacket.materialReadPolicy='默认仅带本轮玩家可读结果；旧来源沿原 query 补查。';
      }
      const clockStopPlanning=strictSpeech&&worldHandoffState.current?.waitStop&&!packet.narrativeReview&&!hostPayload.repair;
      if(clockStopPlanning){
        const example={kind:'plan',tasks:[{id:scopedPacket.nextTaskId,kind:'narrate',dependencies:[],
          sourceIds:worldHandoffState.current.sourceIds,closeTurn:true}],publish:[],supersede:[]};
        scopedPacket.instructions=`按停点交回。只派正文，下一步独立验读；完整计划形状：${JSON.stringify(example)}。不派裁决、不再推进时间、不在此步finish。`;
      }
      const transferId=strictSpeech&&!worldHandoffState.current&&!boundary&&!hostPayload.sceneDanger&&!packet.narrativeReview&&
        !input.communications.length&&tasks.size===2&&currentWork.unadoptedRulingIds.length===1
        ?currentWork.unadoptedRulingIds[0]:undefined;
      const queuedSpeech=transferId&&resourceOrders.get(transferId)?.operation&&[...tasks.values()].find(task=>
        task.kind==='adjudicate'&&task.playerScope?.kind==='speech'&&['pending','waiting'].includes(task.status)&&
        task.dependencies.length===1&&task.dependencies[0]===transferId);
      if(queuedSpeech){
        const example={kind:'plan',tasks:[],publish:[{taskId:transferId,effectIndex:0}],supersede:[]};
        scopedPacket.instructions+=`\n保留待派发言 ${queuedSpeech.id}：它已在 tasks 中等待 ${transferId}。若原意与条件未变且核准取放，只需 ${JSON.stringify(example)}，实际发表后原发言自行就绪。不把 ${queuedSpeech.id} 再写入新增 tasks。若要同时安排等这句实送的本人 react，用新 ID ${scopedPacket.nextTaskId}，dependencies 和 sourceIds 都列 ${queuedSpeech.id}；未实送不启动本人。若取放不能采用，按原依赖处理，不预签发言。`;
      }
      const plainTimedObservationReview=timedObservationAdoption&&!worldHandoffState.current&&!hostPayload.sceneDanger&&
        !input.communications.length&&isPlainTimedObservationAdoptionRuling(singleObservationAdoption,work.play.playerEntityId,turnStartTime);
      const activeRule=activeHostRequestRule({
  clockStopRequestReviewRule:'requestReview可省；如填写，用非空核对数组，逐字覆盖本轮原话，各项用evidence:[{sourceId,quote}]引已发表的停点原文。明确已等到的部分才记handled；中断的后段按实际停点交回，不重裁、不预签成功。',
  rule, clockAdoption, soloWaitStopReview, clockStopPlanning, worldSightDelivery,
  checkoutCheckpoint, speechOrderOnly, currentIndependentOnly, timedActionDelivery,
  plainTimedObservationReview, localActionDelivery, localActionCheckpoint,
  timedSoloActionCheckpoint, settledJointWaitCheckpoint, timedReplyOnly, observationReportOnly,
});
      const encounterContacts=!worldHandoffState.current&&!packet.narrativeReview?encounterContactOptions(work,materials.state):[];
      if(encounterContacts.length)scopedPacket.encounterContacts=encounterContacts;
      const encounterDecision=!worldHandoffState.current&&!packet.narrativeReview&&(opening||encounterContacts.length||scopedPacket.tasks.some(({encounterHandoff:handoff})=>
        handoff?.status==='candidate'||handoff?.status==='adopted'&&!playerSpeechDelivered.has(handoff.actorId)));
      const dangerCoordinations=hostPayload.sceneDanger?scopedPacket.tasks.filter(row=>
        row.kind==='adjudicate'&&row.status==='needs_coordination'&&row.playerScope?.kind==='act'&&
        ['scope_change','source_gap'].includes(row.result?.reasonCode)&&row.result.entityIds.includes(hostPayload.sceneDanger.actorId)):[];
      const currentDangerSource=hostPayload.sceneDanger?.source?.id;
      const dangerCueReviewTaskIds=currentDangerSource&&!packet.narrativeReview?scopedPacket.tasks.filter(row=>
        row.kind==='adjudicate'&&row.status==='resolved'&&!applied.has(row.id)&&needsSceneDangerCueReview(row)).map(row=>row.id):[];
      if(dangerCueReviewTaskIds.length)scopedPacket.sceneDangerCueReviewTaskIds=dangerCueReviewTaskIds;
      const currentDangerGap=dangerCoordinations.some(row=>matchesDangerScopeGap(dangerScopeGaps.get(row.id),hostPayload.sceneDanger));
      const pendingSceneObservation=groundPlayerActions&&scopedPacket.tasks.some(row=>row.phase==='observe_now'&&
        (row.status==='resolved'&&!applied.has(row.id)||row.status==='needs_coordination'&&row.result?.reasonCode==='scope_change'));
      const reviewingObservation=rule===NARRATIVE_REVIEW_RULE&&trace.publications.some(row=>
        tasks.get(row.taskId)?.phase==='observe_now'&&narrativeSourceSet.has(row.sourceId));
      if(strictSpeech&&resourcePurchases&&!worldHandoffState.current&&scopedPacket.tasks.some(row=>row.phase==='observe_now'&&
        row.status==='resolved'&&(!applied.has(row.id)||rule===NARRATIVE_REVIEW_RULE)&&
        tasks.get(row.id).baseTime===materials.state.time&&
        rulingDecisionBases.get(row.id)?.actorStates[work.play.playerEntityId].locationId===materials.state.locationId)){
        const retail=retailInspectionView(work,materials.state);
        if(retail)scopedPacket.retailInspection=retail;
      }
      const lookupDecision=lookupEnabled&&!worldHandoffState.current&&!packet.narrativeReview;
      if(lookupDecision)scopedPacket.informationAccess=informationAccessView(work,materials.state);
      const lookupReview=lookupEnabled&&scopedPacket.tasks.some(row=>row.playerScope?.kind==='act');
      const lookupCandidate=scopedPacket.tasks.find(row=>row.lookupHandoff?.status==='candidate');
      const lookupRead=packet.narrativeReview?lookupDelivery():[];
      if(lookupRead.length)scopedPacket.lookupDelivery=lookupRead;
      const arrivalCandidate=actionDeliveryWorkset&&(activeRule===hostRule||plainTimedObservationReview)&&!boundary&&!worldHandoffState.current&&!hostPayload.sceneDanger&&
        !input.communications.length&&tasks.size===1&&currentWork.unadoptedRulingIds.length===1
        ?tasks.get(currentWork.unadoptedRulingIds[0]):undefined;
      const playerId=work.play.playerEntityId;
      const arrivalChange=arrivalCandidate&&isSoloPlayerAct(arrivalCandidate)&&!arrivalCandidate.result.playerDecision&&
        !arrivalCandidate.result.worldSight&&!resourceOrders.has(arrivalCandidate.id)&&!lookupOrders.has(arrivalCandidate.id)&&
        !encounterOrders.has(arrivalCandidate.id)&&arrivalCandidate.result.stateChanges.length===1&&
        arrivalCandidate.result.stateChanges[0];
      const arrivalEffect=arrivalChange&&arrivalCandidate.result.effects[arrivalChange.effectIndex];
      if(arrivalChange?.entityId===playerId&&arrivalChange.locationId&&arrivalChange.locationId!==materials.state.locationId&&
        arrivalEffect?.channel==='observed'&&arrivalEffect.readerVisible&&arrivalEffect.observers.includes(playerId)&&
        arrivalCandidate.result.effects.length===1&&(!hostPayload.repair||openingError?.kind==='observe_now')){
        const id=arrivalCandidate.id;
        scopedPacket.instructions+=`\n${hostPayload.repair?'被拒计划未发表抵达、未执行观察。':''}若核准 ${id} 的实际抵达，且原话还需要从新位置看或听，可在同一 plan 用 publish:[${JSON.stringify({taskId:id,effectIndex:arrivalChange.effectIndex})}] 发表抵达，再安排依赖 ${id} 的零分钟观察：${observationTaskRule(playerId,[id])} 观察不是进入、开口或确认听众；现场改变须交回时不排后段，不为已有充分证据额外派观察。`;
      }
      const reviewedDeliveryCheckpoint=groundPlayerActions&&requireGroundedSpeech&&activeRule===hostRule&&
        !hostPayload.repair&&!scopedPacket.narrativeReview&&!worldHandoffState.current&&!hostPayload.sceneDanger&&
        !boundary&&!pendingReplies.length&&!nearbyReplyFrontier&&checkpoint?.reviewState==='reviewed'&&
        checkpoint.publicResultSourceIds.length>0&&Object.values(currentWork).every(rows=>rows.length===0)&&
        Object.values(scopedPacket.handoffState).every(rows=>rows.length===0)&&tasks.size>0&&
        [...tasks.values()].every(task=>task.status==='superseded'||task.kind!=='narrate'&&task.status==='resolved');
      if(reviewedDeliveryCheckpoint){
        scopedPacket.instructions='当前本版原请求核对已完成，已登记任务没有待办，尚未安排正文。完整原意确有实际结果或真实阻断时，下一步用原 {"kind":"deliver","publish":[],"supersede":[]} 安排正文并独立验读；不再只重复相同 requestReview 和空 plan，也不直接 finish。核对完成不等于所有原意已实现；确仍欠实际步骤，就用原 plan 只派该必要步骤，保已采用结果，不重裁、不补知情或未来行动。\n'+scopedPacket.instructions;
      }
return {
  revisionTarget, singleProposal, reviewShapeTarget, rule, plansWorld, opening, packet,
  reviewQueryCharacters, scopedPacket, worldSightDelivery, replySceneOnly, clockStopPlanning,
  activeRule, encounterDecision, dangerCoordinations, dangerCueReviewTaskIds, currentDangerGap,
  pendingSceneObservation, reviewingObservation, lookupDecision, lookupReview, lookupCandidate,
  lookupRead
};
}

// 通用主持职责：保原预检、错误与返工合同，不装载具体作品数据。
import { copy, fail } from '../protocol.mjs';
import { expandNarrativeRevisionRepair, preflightNarrativeRevisionRepair } from '../host-narrative-review.mjs';
import { preflightGroundedSpeech, preflightPlayerSpeech } from '../player-speech.mjs';
import { retryNearbyReply, expandHostDecision, declareNearbyReply } from '../delivery-command.mjs';
import { retryObservationReport } from '../actor-observation-view.mjs';
import { preflightDelivery } from '../delivery-frontier.mjs';
import { preflightMixedAdoption, preflightObservationContinuation } from '../host-adoption-phase.mjs';
import { preflightPlayerScope } from '../player-scope.mjs';
import { actorNonliving } from '../world-nodes.mjs';
import { activeJourney } from '../actor-journeys.mjs';
import { preflightSpeechReplyDeclaration } from '../host-player-frontier.mjs';
import { validateRequestReview, assertRequestReviewFinish } from '../request-review.mjs';
import { assertPlayerDecisionReview } from '../player-decision.mjs';
import { preflightClosureDelivery } from '../closure-delivery.mjs';
import { preflightRulingDeliveries } from '../ruling-speech-delivery.mjs';
import { preflightActorCausality } from '../actor-causality.mjs';
import { preflightInterruptedReplies } from '../interrupted-reply.mjs';

export async function preflightHostDecision({
  workPrograms, hostDecision, tasks, materials, trace, event, requestId, revisionTarget, hostPayload,
  requireGroundedSpeech, published, applied, reportTargets, groundPlayerActions, validatePlanShape,
  work, lookupEnabled, preflightSupersede, revisionRepairCause, reviewShapeTarget, mixedAdoption,
  currentWork, decisionClosure, waitContinuation, localContinuation, input, preflightDangerScopeGaps,
  worldHandoffState, worldNodes, journeys, playerSpeechDelivered, dangerBlockReview, turnReviewState,
  boundary, preflightTaskGraph, preflightPublicationReferences, strictSpeech,
  preflightRulingSpeechReservations, preflightReviews, repairAttempt, preflightNarrativeReferences,
  preflightUnknownReferences, preflightPublicationTime, preflightNarrativeRevisions,
  preflightFinishMutation, preflightAdoptionReviews, actorDecisionBases, repair, limits,
  preflightPublicationDependencies, interruptedReplies, replyContext
}) {
let plan, supersededTasks, nearbyDeclaration, reportRevision, nextRequestReview, nextRulingSpeechBases, closesAfterDecision, observationReactions;
if(workPrograms&&hostDecision.kind==='work_program'){
          if(tasks.size)fail('WORK_PROGRAM_PHASE_INVALID','本接头只在新轮初始规划处理一个程序动作');
          const outcome=await workPrograms.handle(hostDecision,materials);
          (trace.workPrograms??=[]).push(outcome);
          event('cooperative.work_program.adopted',{requestId,...copy(outcome)});
          return { programStep:true };
        }
        const decision=expandNarrativeRevisionRepair(hostDecision,revisionTarget,hostPayload.nextTaskId);
        if(requireGroundedSpeech)preflightGroundedSpeech(decision);
        const nearbyRetry=retryNearbyReply(decision,{nextTaskId:hostPayload.nextTaskId,nearbyReply:hostPayload.nearbyReply,tasks,published,applied});
        reportRevision=retryObservationReport(decision,{nextTaskId:hostPayload.nextTaskId,pending:reportTargets,tasks});
        plan=nearbyRetry?.plan??reportRevision?.plan??expandHostDecision(decision,{nextTaskId:hostPayload.nextTaskId,tasks:tasks.values(),allowNearbyAsk:groundPlayerActions});
        repairAttempt.plan=plan;
        validatePlanShape(plan,work.play.playerEntityId,lookupEnabled);
        if(plan.finish!==undefined){
          const target=tasks.get(plan.finish.narrativeTaskId);
          if(plan.finish.accepted!==true||!target||target.kind!=='narrate'||target.status!=='resolved'||target.version!==materials.version){
            repairAttempt.finishTargetDetails={kind:'finish_target',narrativeTaskId:plan.finish.narrativeTaskId,
              accepted:plan.finish.accepted,version:materials.version,
              target:target?{id:target.id,kind:target.kind,status:target.status,version:target.version??null}:null,
              acceptableNarrativeTaskIds:[...tasks.values()].filter(row=>row.kind==='narrate'&&row.status==='resolved'&&row.version===materials.version).map(row=>row.id)};
            fail('FINISH_INVALID','finish须引用本轮已完成且当前版本的正文，并明确accepted:true',copy(repairAttempt.finishTargetDetails));
          }
        }
        supersededTasks=preflightSupersede(plan);
        if(revisionTarget)preflightNarrativeRevisionRepair(plan,revisionTarget,revisionRepairCause);
        if(reviewShapeTarget){
          preflightNarrativeRevisionRepair(plan,reviewShapeTarget);
          if(plan.review?.length||plan.adoptionReviews?.length)
            fail('REVISION_INVALID','只修原正文替换和原话核对，不能增加人物影响或裁决采用审核');
        }
        // A convey+react plan may only be the first step of a larger player request.
        nearbyDeclaration=nearbyRetry?.declaration??declareNearbyReply(plan,{enabled:groundPlayerActions&&hostDecision.kind==='ask_nearby',hasExistingTasks:tasks.size>0});
        preflightDelivery(plan,tasks.values(),nearbyDeclaration?{nearbyReplyActorId:nearbyDeclaration.actorTaskId}:undefined);
        closesAfterDecision=mixedAdoption&&preflightMixedAdoption(plan,currentWork.unadoptedRulingIds,decisionClosure);
        // A repair changes the prompt, not the delivery prerequisite of this phase.
        if(waitContinuation&&plan.publish.some(row=>row.taskId===waitContinuation.taskId))
          preflightObservationContinuation(plan,waitContinuation);
        if(localContinuation&&plan.tasks.some(row=>row.kind==='actor')&&plan.publish.some(row=>row.taskId===localContinuation.taskId))
          preflightObservationContinuation(plan,localContinuation);
        for(const task of plan.tasks)preflightPlayerScope(task,{input,playerId:work.play.playerEntityId,required:groundPlayerActions});
        preflightDangerScopeGaps(plan);
        if(worldHandoffState.current&&(plan.tasks.some(row=>row.kind!=='narrate')||plan.publish.length||plan.convey))
          fail('PLAN_INVALID',['arrival','sight'].includes(worldHandoffState.current.kind)?'已见到新情况，先按实际观察交回玩家':'时钟变化已打断原步骤，先按实际可读后果交回玩家；不沿原输入替玩家继续行动',{taskId:worldHandoffState.current.taskId});
        if(worldNodes&&plan.tasks.some(row=>row.kind==='actor'&&actorNonliving(materials.state,row.actorId)||
          row.kind==='adjudicate'&&row.actingEntityIds.some(id=>actorNonliving(materials.state,id))))
          fail('PLAN_INVALID','已退出活人状态的角色不能再派正常本人任务');
        if(journeys&&plan.tasks.some(row=>row.kind==='actor'&&activeJourney(materials.state,row.actorId)||
          row.kind==='adjudicate'&&row.actingEntityIds.some(id=>activeJourney(materials.state,id))))
          fail('PLAN_INVALID','在途人物须实际到达后才能接续本人任务或当面发言');
        preflightSpeechReplyDeclaration(plan,{enabled:groundPlayerActions&&requireGroundedSpeech,hasTasks:tasks.size>0,
          work,current:materials.state.actors,input});
        const playerRecipients=preflightPlayerSpeech(plan,{materials,input,delivered:playerSpeechDelivered,tasks});
        nextRequestReview=validateRequestReview(plan.requestReview,{input,requestId,records:materials.state.records,
          canReadSource:record=>materials.canRead({role:'narrate'},record),version:materials.version,
          blockedDangerReview:plan.requestReview?dangerBlockReview(plan,supersededTasks):undefined});
        if(plan.finish?.accepted===true){
          if(journeys&&materials.state.actorJourneys.some(trip=>trip.startedAt===materials.state.time))
            fail('PLAN_INVALID','离屏出发仍须随本轮玩家实际推进一起提交，不能在原时点签收正文');
          assertRequestReviewFinish(nextRequestReview??turnReviewState.request,materials.version,turnReviewState.required);
          assertPlayerDecisionReview(boundary,nextRequestReview??turnReviewState.request);
        }
        preflightTaskGraph(plan);preflightPublicationReferences(plan);
        if(strictSpeech)preflightRulingSpeechReservations(plan);
        const reviewed=preflightReviews(plan);
        repairAttempt.narrativeReferenceDetails=preflightNarrativeReferences(plan);if(repairAttempt.narrativeReferenceDetails)fail('SOURCE_UNAVAILABLE','任务来源不可用');preflightUnknownReferences(plan);preflightPublicationTime(plan);preflightNarrativeRevisions(plan);repairAttempt.finishMutationDetails=preflightFinishMutation(plan);if(repairAttempt.finishMutationDetails)fail('FINISH_INVALID','正文后局面已变化或仍有新任务');turnReviewState.adoption=preflightAdoptionReviews(plan);
        if(groundPlayerActions)preflightClosureDelivery(plan,tasks,{applied,published});
        if(groundPlayerActions&&plan.publish.length)nextRulingSpeechBases=preflightRulingDeliveries(plan,
          {tasks,actors:materials.state.actors,applied,published,bases:turnReviewState.speechBases,reviewed,playerId:work.play.playerEntityId,
            findSource:(id,actorId)=>materials.state.records.find(record=>record.id===id&&materials.canRead({role:'actor',actorId},record))});
        const actorPreflight=preflightActorCausality(plan,{tasks,materials,applied,published,decisionBases:actorDecisionBases,playerRecipients,reviewed,
          speechRevisionTaskId:nearbyRetry?.declaration.actorTaskId??reportRevision?.taskId});
        // 无剩余同一步修订时，合法发表沿原路径推进；就绪判定仍禁止过期依赖起跑。
        if (groundPlayerActions && repair < (limits.maxRepairs ?? 1)) preflightPublicationDependencies(plan);
        preflightInterruptedReplies(plan,interruptedReplies,tasks,{...replyContext(),actors:actorPreflight.actors});
        observationReactions=actorPreflight.observationReactions;
return { plan, supersededTasks, nearbyDeclaration, reportRevision, nextRequestReview, nextRulingSpeechBases, closesAfterDecision, observationReactions };
}

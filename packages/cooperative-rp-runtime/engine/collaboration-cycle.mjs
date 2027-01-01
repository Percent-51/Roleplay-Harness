// 通用引擎职责模块；不装载具体作品数据，保原调用合同。
import { checkAbort, fail } from '../protocol.mjs';

export async function runCollaborationLoop({
  limits, signal, trace, buildHostStepView, buildHostRequest, requestHostModel, preflightHostDecision,
  describeHostRepair, applyHostPlan, finishCollaboration, dispatchReadyTasks, recoverHostStep
}) {
for (let step = 0; step < limits.maxHostSteps; step++) {
    checkAbort(signal); trace.hostSteps++;
    const {
  currentWork, narrativeSourceSet, hostVisibleMaterials, hostPayload, timingCorrection, boundary,
  frontier, checkpoint, speechReviewQueue, speechPhase, proposalPhase, adoptionPhase,
  playerFrontierPhase, mixedAdoption, decisionClosure, nearbyReplyFrontier, pendingReplies,
  singleObservationAdoption, immediateObservationAdoption, speechDeliveryFrontier, timeFrontier,
  adoptionClosure, waitContinuation, localContinuation, rejectAndDeliver, speechReplyPlan,
  waitScopeCorrection, reportTargets, dangerAdoption
} = buildHostStepView({  });
    let plan, hostDecision, nextRequestReview, nearbyDeclaration, reportRevision, revisionRepairCause, nextRulingSpeechBases, closesAfterDecision, observationReactions, supersededTasks,programStep=false;
    for(let repair=0;;repair++){
      const repairAttempt = { narrativeReferenceDetails:undefined, finishMutationDetails:undefined, plan:undefined };
      const {
  revisionTarget, singleProposal, reviewShapeTarget, rule, plansWorld, opening, packet,
  reviewQueryCharacters, scopedPacket, worldSightDelivery, replySceneOnly, clockStopPlanning,
  activeRule, encounterDecision, dangerCoordinations, dangerCueReviewTaskIds, currentDangerGap,
  pendingSceneObservation, reviewingObservation, lookupDecision, lookupReview, lookupCandidate,
  lookupRead
} = buildHostRequest({
  hostPayload, timeFrontier, rejectAndDeliver, playerFrontierPhase, currentWork, proposalPhase,
  nearbyReplyFrontier, speechPhase, adoptionClosure, waitContinuation, adoptionPhase,
  speechDeliveryFrontier, hostVisibleMaterials, narrativeSourceSet, mixedAdoption, pendingReplies,
  checkpoint, immediateObservationAdoption, waitScopeCorrection, boundary, timingCorrection,
  singleObservationAdoption, reportTargets, frontier, speechReviewQueue
});
      try{hostDecision=await requestHostModel({
  speechReplyPlan, dangerAdoption, scopedPacket, hostPayload, dangerCueReviewTaskIds,
  hostVisibleMaterials, replySceneOnly, lookupDecision, activeRule, currentWork, packet,
  pendingSceneObservation, reviewingObservation, worldSightDelivery, clockStopPlanning,
  currentDangerGap, dangerCoordinations, rule, opening, reportTargets, singleProposal,
  encounterDecision, lookupReview, lookupCandidate, lookupRead, localContinuation, rejectAndDeliver,
  boundary, plansWorld, timingCorrection, reviewQueryCharacters
});
        const acceptedStep = await preflightHostDecision({
  hostDecision, revisionTarget, hostPayload, reportTargets, revisionRepairCause, reviewShapeTarget,
  mixedAdoption, currentWork, decisionClosure, waitContinuation, localContinuation, boundary,
  repairAttempt, repair
});
({ plan, supersededTasks, nearbyDeclaration, reportRevision, nextRequestReview, nextRulingSpeechBases, closesAfterDecision, observationReactions } = acceptedStep);
if(acceptedStep.programStep)programStep=true;
break;}
      catch(error){
        if(recoverHostStep?.({error,hostPayload,hostDecision}))continue;
        ({ revisionRepairCause } = describeHostRepair({
  speechReplyPlan, error, repairAttempt, repair, plan, revisionTarget, hostPayload, hostDecision,
  revisionRepairCause, currentWork, mixedAdoption, nearbyReplyFrontier, decisionClosure
}));}
    }
    if(programStep)continue;
    const { requestReviewProgress=false } = applyHostPlan({ plan, supersededTasks, nextRulingSpeechBases, observationReactions, closesAfterDecision, speechReplyPlan, nearbyDeclaration, reportRevision, nextRequestReview }) ?? {};
    const finished = await finishCollaboration({ plan });
if(finished)return finished;
    await dispatchReadyTasks({ plan, requestReviewProgress });
  }
fail('HOST_BUDGET_EXHAUSTED', '主持协作预算耗尽，本轮不提交');
}

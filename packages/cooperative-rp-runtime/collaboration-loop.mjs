import { hostCapabilityGuidance } from './engine/host-capability-guidance.mjs';
import { combinedNarrativeFinish } from './engine/host-compact-context.mjs';
// 主持步骤：视图、请求、预检、修订、发表、交付和就绪任务调度。


import { selectHandoffAdoptionRule } from './collaboration-rules.mjs';





import { SCENE_DANGER_SINGLE_ADOPTION_RULE } from './scene-danger.mjs';




import { hostCurrentDecisionMaterials } from './host-material-view.mjs';







import { NARRATIVE_REVIEW_RULE } from './host-narrative-review.mjs';


import { replySceneCheckpoint, REPLY_SCENE_CHECKPOINT_RULE } from './actor-observation-view.mjs';



import { observationTaskRule } from './observe-now.mjs';











import { QUERY_RULE } from './collaboration-rules.mjs';

export { buildHostStepView } from './engine/host-step-view.mjs';

export { buildHostRequest } from './engine/host-request-assembly.mjs';

export async function requestHostModel({
  speechReplyPlan, dangerAdoption, ask: modelRequest, input, scopedPacket, hostPayload, dangerCueReviewTaskIds,
  work, hostVisibleMaterials, requestId, turnReviewState, replySceneOnly, lookupDecision, activeRule,
  currentWork, strictSpeech, worldHandoffState, packet, applied, pendingSceneObservation,
  reviewingObservation, worldSightDelivery, clockStopPlanning, currentDangerGap, dangerCoordinations,
  resourcePurchases, rule, consumption, journeys, opening, placement, reportTargets, singleProposal,
  requireGroundedSpeech, encounterDecision, materials, lookupReview, lookupCandidate, lookupRead,
  localContinuation, rejectAndDeliver, tasks, boundary, groundPlayerActions, plansWorld,
  timingCorrection, reviewQueryCharacters, reasoningMode
}) {
  const closing=combinedNarrativeFinish(hostPayload,{mode:reasoningMode,requiredReview:turnReviewState.required});
  if(closing)return closing;
  const openScenePlacement=work.resourcePurchases?.placement?.openScene===true;
  const ask = (role, receiver, payload, rule, options = {}) => modelRequest(role, receiver, payload, rule, {
    ...options, selectPacketRule: packet => selectHandoffAdoptionRule(packet, applied),
  });

return speechReplyPlan??(dangerAdoption?
        await ask('host',{role:'host'}, {
          input, nextTaskId:scopedPacket.nextTaskId, dangerAdoption, sceneDanger:hostPayload.sceneDanger,
          sceneDangerCueReviewTaskIds:dangerCueReviewTaskIds, tasks:scopedPacket.tasks, publicationLedger:hostPayload.publicationLedger,
          currentPlayer:hostPayload.current[work.play.playerEntityId],
          materials:hostCurrentDecisionMaterials(hostVisibleMaterials,scopedPacket,requestId),
          ...(turnReviewState.request?{requestReview:turnReviewState.request}:{}),...(hostPayload.repair?{repair:hostPayload.repair}:{}),
        },SCENE_DANGER_SINGLE_ADOPTION_RULE+'\n'+
          `真需新现场时只排该观察：${observationTaskRule(work.play.playerEntityId)}`+
          '\n'+QUERY_RULE):replySceneOnly?
        await ask('host',{role:'host'},replySceneCheckpoint(scopedPacket,hostVisibleMaterials),REPLY_SCENE_CHECKPOINT_RULE+'\n'+QUERY_RULE):
        await ask('host',{role:'host'},scopedPacket,hostCapabilityGuidance({
          openScenePlacement, lookupDecision, activeRule, hostPayload, currentWork, strictSpeech,
          worldHandoffState, packet, scopedPacket, applied, pendingSceneObservation, reviewingObservation,
          worldSightDelivery, clockStopPlanning, dangerCueReviewTaskIds, work, currentDangerGap, dangerCoordinations,
          resourcePurchases, rule, consumption, journeys, opening, placement, reportTargets, singleProposal,
          requireGroundedSpeech, encounterDecision, materials, lookupReview, lookupCandidate, lookupRead,
          localContinuation, rejectAndDeliver, tasks, boundary, groundPlayerActions, plansWorld, timingCorrection,
        }),
        {reviewReadableMaterials:rule===NARRATIVE_REVIEW_RULE?hostVisibleMaterials:undefined,reviewQueryCharacters}));

}

export { preflightHostDecision } from './engine/decision-preflight.mjs';

export { describeHostRepair } from './engine/host-repair.mjs';

export { applyHostPlan } from './engine/plan-application.mjs';

export { finishCollaboration } from './engine/turn-finalization.mjs';

export { dispatchReadyTasks } from './engine/task-dispatch.mjs';

export { runCollaborationLoop } from './engine/collaboration-cycle.mjs';

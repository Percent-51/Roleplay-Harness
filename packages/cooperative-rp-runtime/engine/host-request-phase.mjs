// 只选主持请求阶段；工作集、instructions、执行与校验仍由原调用者负责。
import {
  isClosedNarrativeReplacementRepair, NARRATIVE_REVISION_REPAIR_RULE, NARRATIVE_REVIEW_RULE,
} from '../host-narrative-review.mjs';
import { QUERY_RULE, CLOCK_ADOPTION_RULE, SOLO_WAIT_STOP_REVIEW_RULE, CLOCK_DELIVERY_RULE,
  CLOCK_UNSEEN_STOP_RULE, PLAYER_KNOWLEDGE_REVIEW_RULE } from '../collaboration-rules.mjs';
import { PROPOSAL_PLANNING_RULE } from '../host-proposal-phase.mjs';
import { SPEECH_REVIEW_RULE } from '../host-speech-phase.mjs';
import { NEARBY_REPLY_RULE } from '../delivery-command.mjs';
import { ADOPTION_CLOSURE_RULE, WAIT_OBSERVATION_ADOPTION_RULE, ADOPTION_REVIEW_RULE,
  TIME_FRONTIER_RULE } from '../host-adoption-phase.mjs';
import { SPEECH_DELIVERY_FRONTIER_RULE, PLAYER_FRONTIER_RULE, TIMED_ACTION_DELIVERY_RULE,
  LOCAL_ACTION_DELIVERY_RULE, LOCAL_ACTION_CHECKPOINT_RULE, TIMED_SOLO_ACTION_CHECKPOINT_RULE,
} from '../host-player-frontier.mjs';
import { WORLD_SIGHT_CHECKPOINT_RULE, SAME_START_SPEECH_ORDER_RULE, SETTLED_JOINT_WAIT_CHECKPOINT_RULE,
  TIMED_REPLY_DECISION_RULE } from '../host-phase-context.mjs';
import { PURCHASE_CHECKPOINT_RULE } from '../resource-purchases.mjs';
import { CURRENT_INDEPENDENT_HOST_RULE } from '../independent-work-window.mjs';

export function hostRequestPhase({
  hostPayload, groundPlayerActions, requireGroundedSpeech, tasks, strictSpeech, timeFrontier,
  rejectAndDeliver, playerFrontierPhase, currentWork, proposalPhase, hostRule, openingRule,
  nearbyReplyFrontier, speechPhase, adoptionClosure, waitContinuation, adoptionPhase,
  speechDeliveryFrontier,
}) {
  const revisionTarget=hostPayload.repair?.revisionTaskId;
  const repairOpeningDependency=groundPlayerActions&&requireGroundedSpeech&&!tasks.size&&
    hostPayload.repair?.code==='DEPENDENCY_INVALID'&&hostPayload.repair.details?.missingProposals?.length;
  const openingError=hostPayload.repair?.details;
  const repairOpeningTaskFields=groundPlayerActions&&requireGroundedSpeech&&!tasks.size&&hostPayload.repair?.code==='MESSAGE_INVALID'&&
    openingError?.kind==='unknown_field'&&openingError.where==='task';
  const repairOpeningSpeechDeclaration=groundPlayerActions&&requireGroundedSpeech&&!tasks.size&&
    hostPayload.repair?.code==='PLAN_INVALID'&&openingError?.kind==='speech_reply_declaration';
  const repairOpeningClosure=hostPayload.repair?.code==='PLAN_INVALID'&&openingError?.kind==='delivery_frontier';
  const repairOpeningObservation=hostPayload.repair?.code==='PLAYER_SCOPE_INVALID'&&openingError?.kind==='observation_scope_conflict';
  const repairOpeningPlayerActor=hostPayload.repair?.code==='PLAYER_SCOPE_INVALID'&&openingError?.kind==='missing_player_actor';
  const repairOpeningActorProposal=strictSpeech&&!tasks.size&&hostPayload.repair?.code==='ACTOR_PROPOSAL_REQUIRED';
  const repairOpening=repairOpeningDependency||repairOpeningTaskFields||repairOpeningSpeechDeclaration||
    repairOpeningActorProposal||(groundPlayerActions&&requireGroundedSpeech&&!tasks.size&&(repairOpeningClosure||repairOpeningObservation||repairOpeningPlayerActor));
  const rejectedDelivery=hostPayload.repair?.rejectedOutput;
  const repairTimedClosure=timeFrontier&&hostPayload.repair?.code==='MESSAGE_INVALID'&&openingError?.kind==='unknown_field'&&
    rejectedDelivery?.kind==='plan'&&rejectedDelivery.tasks?.length===1&&
    rejectedDelivery.tasks[0]?.kind==='narrate'&&rejectedDelivery.tasks[0].closeTurn===true;
  const repairTimedDelivery=repairTimedClosure&&rejectAndDeliver&&openingError.where==='task'&&openingError.field==='instruction';
  const repairTimedSupersede=repairTimedClosure&&openingError.where==='supersede'&&openingError.field==='reason';
  const repairTimed=repairTimedDelivery||repairTimedSupersede;
  const repairFrontierAdopt=strictSpeech&&playerFrontierPhase&&currentWork.unadoptedRulingIds.length>0&&
    currentWork.unpublishedSpeechTaskIds.length>0&&hostPayload.repair?.code==='MESSAGE_INVALID'&&
    openingError?.kind==='unknown_field'&&openingError.where==='plan'&&openingError.field==='adopt'&&rejectedDelivery?.kind==='plan';
  const singleProposal=strictSpeech&&proposalPhase&&currentWork.actorProposalTaskIds.length===1;
  const priorProposalId=currentWork.actorProposalTaskIds[0];
  const rejectedTasks=Array.isArray(rejectedDelivery?.tasks)?rejectedDelivery.tasks:[];
  const rejectedReaction=rejectedTasks.find(row=>row?.id===openingError?.taskId);
  const repairProposalReaction=singleProposal&&hostPayload.repair?.code==='ACTOR_REINFERENCE_UNCHANGED'&&
    openingError?.kind==='actor_decision_unchanged'&&openingError.priorTaskId===priorProposalId&&rejectedReaction?.mode==='react'&&
    rejectedTasks.some(row=>row.kind==='adjudicate'&&row.proposalTaskIds.includes(priorProposalId)&&
      rejectedReaction.dependencies.includes(row.id)&&rejectedReaction.sourceIds.includes(row.id));
  const replyOnlyPublication=rejectedDelivery?.publish?.[0];
  const repairProposalScope=singleProposal&&hostPayload.repair?.code==='PLAYER_SCOPE_INVALID'&&
    ['quoted_wait_scope','quoted_act_scope'].includes(openingError?.kind)&&rejectedDelivery?.kind==='plan'&&
    rejectedTasks.length===1&&rejectedTasks[0].id===openingError.taskId&&
    rejectedDelivery.publish?.length===1&&replyOnlyPublication.taskId===priorProposalId&&replyOnlyPublication.effectIndex===undefined&&
    !rejectedDelivery.supersede?.length&&!rejectedDelivery.review?.length&&!rejectedDelivery.adoptionReviews?.length&&
    rejectedDelivery.finish===undefined&&rejectedDelivery.convey===undefined&&rejectedDelivery.requestReview===undefined;
  const draftId=hostPayload.handoffState.finishCandidateIds.length===1?hostPayload.handoffState.finishCandidateIds[0]:undefined;
  const replacement=rejectedDelivery?.tasks?.[0];
  const rejectedTarget=rejectedDelivery?.supersede?.[0];
  const rejectedReview=rejectedDelivery?.requestReview;
  const reviewShapeTarget=strictSpeech&&draftId&&hostPayload.repair?.code==='REQUEST_REVIEW_INVALID'&&
    openingError?.kind==='request_review'&&openingError.reason==='invalid_shape'&&openingError.expectedShape==='array_of_review_items'&&
    rejectedReview&&Array.isArray(rejectedReview.items)&&Number.isSafeInteger(rejectedReview.version)&&
    rejectedDelivery.kind==='plan'&&rejectedDelivery.tasks?.length===1&&replacement?.kind==='narrate'&&
    replacement.revisionOf===draftId&&rejectedDelivery.supersede?.length===1&&(rejectedTarget?.taskId??rejectedTarget)===draftId&&
    rejectedDelivery.publish?.length===0&&rejectedDelivery.finish===undefined&&rejectedDelivery.convey===undefined&&
    !rejectedDelivery.review?.length&&!rejectedDelivery.adoptionReviews?.length?draftId:undefined;
  const closedNarrativeRepair=strictSpeech&&isClosedNarrativeReplacementRepair(hostPayload);

  // 顺序即原优先级：专用 repair 在普通 repair 与任何普通阶段之前。
  let rule;
  if (revisionTarget) rule=NARRATIVE_REVISION_REPAIR_RULE;
  else if (closedNarrativeRepair) rule=NARRATIVE_REVIEW_RULE;
  else if (reviewShapeTarget) rule=hostPayload.narrativeReview?NARRATIVE_REVIEW_RULE:QUERY_RULE;
  else if (repairProposalReaction||repairProposalScope) rule=PROPOSAL_PLANNING_RULE;
  else if (hostPayload.repair&&!repairOpening&&!repairTimed&&!repairFrontierAdopt) rule=hostRule;
  else if (groundPlayerActions&&!tasks.size) rule=openingRule;
  else if (hostPayload.narrativeReview) rule=NARRATIVE_REVIEW_RULE;
  else if (nearbyReplyFrontier) rule=NEARBY_REPLY_RULE;
  else if (speechPhase) rule=SPEECH_REVIEW_RULE;
  else if (proposalPhase) rule=PROPOSAL_PLANNING_RULE;
  else if (adoptionClosure) rule=ADOPTION_CLOSURE_RULE;
  else if (waitContinuation) rule=WAIT_OBSERVATION_ADOPTION_RULE;
  else if (adoptionPhase) rule=ADOPTION_REVIEW_RULE;
  else if (timeFrontier) rule=TIME_FRONTIER_RULE;
  else if (speechDeliveryFrontier) rule=SPEECH_DELIVERY_FRONTIER_RULE+'\n'+QUERY_RULE;
  else if (playerFrontierPhase) rule=PLAYER_FRONTIER_RULE+'\n'+QUERY_RULE;
  else rule=hostRule;
  const plansWorld=rule===hostRule||rule===PROPOSAL_PLANNING_RULE||rule===TIME_FRONTIER_RULE||playerFrontierPhase;
  const opening=rule===openingRule;
  const indexPacket=(groundPlayerActions&&!hostPayload.repair)||revisionTarget||closedNarrativeRepair||repairOpening||repairTimed||repairFrontierAdopt||repairProposalReaction||repairProposalScope||reviewShapeTarget;
  return {
    revisionTarget, repairOpeningDependency, openingError, repairOpeningTaskFields,
    repairOpeningSpeechDeclaration, repairOpeningClosure, repairOpeningObservation,
    repairOpeningPlayerActor, repairOpeningActorProposal, repairOpening, repairTimedDelivery,
    repairTimedSupersede, repairTimed, repairFrontierAdopt, singleProposal, rejectedTasks,
    repairProposalReaction, repairProposalScope, reviewShapeTarget, closedNarrativeRepair,
    rule, plansWorld, opening, indexPacket,
  };
}

export function activeHostRequestRule({
  rule, clockAdoption, soloWaitStopReview, clockStopPlanning, worldSightDelivery,
  checkoutCheckpoint, speechOrderOnly, currentIndependentOnly, timedActionDelivery,
  plainTimedObservationReview, localActionDelivery, localActionCheckpoint,
  timedSoloActionCheckpoint, settledJointWaitCheckpoint, timedReplyOnly, observationReportOnly,
  clockStopRequestReviewRule,
}) {
  if (clockAdoption) return CLOCK_ADOPTION_RULE+'\n'+QUERY_RULE;
  if (soloWaitStopReview) return SOLO_WAIT_STOP_REVIEW_RULE+'\n'+QUERY_RULE;
  if (clockStopPlanning) return [CLOCK_DELIVERY_RULE,CLOCK_UNSEEN_STOP_RULE,
    clockStopRequestReviewRule,QUERY_RULE].join('\n');
  if (worldSightDelivery) return WORLD_SIGHT_CHECKPOINT_RULE+'\n'+QUERY_RULE;
  if (checkoutCheckpoint) return PURCHASE_CHECKPOINT_RULE+'\n'+QUERY_RULE;
  if (speechOrderOnly) return SAME_START_SPEECH_ORDER_RULE+'\n'+QUERY_RULE;
  if (currentIndependentOnly) return CURRENT_INDEPENDENT_HOST_RULE+'\n'+QUERY_RULE;
  if (timedActionDelivery||plainTimedObservationReview) return TIMED_ACTION_DELIVERY_RULE+'\n'+QUERY_RULE+
    (plainTimedObservationReview?'\n'+PLAYER_KNOWLEDGE_REVIEW_RULE:'');
  if (localActionDelivery) return LOCAL_ACTION_DELIVERY_RULE+'\n'+QUERY_RULE;
  if (localActionCheckpoint) return LOCAL_ACTION_CHECKPOINT_RULE+'\n'+QUERY_RULE;
  if (timedSoloActionCheckpoint) return TIMED_SOLO_ACTION_CHECKPOINT_RULE+'\n'+QUERY_RULE;
  if (settledJointWaitCheckpoint) return SETTLED_JOINT_WAIT_CHECKPOINT_RULE+'\n'+QUERY_RULE;
  if (timedReplyOnly||observationReportOnly) return TIMED_REPLY_DECISION_RULE+'\n'+QUERY_RULE;
  return rule;
}

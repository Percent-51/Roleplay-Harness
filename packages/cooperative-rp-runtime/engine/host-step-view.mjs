// 通用主持视图：沿原任务、Materials读权与阶段时序，不装载作品数据。
import { copy } from '../protocol.mjs';
import { currentHostWork, phaseInstructions, requestCheckpoint, REQUEST_CHECKPOINT_RULE, hostSpeechReviews, pendingWaitScopeCorrection } from '../host-phase-context.mjs';
import { hostTaskView } from '../host-task-view.mjs';
import { encounterHandoff } from '../encounters.mjs';
import { directSpeechTargets } from '../player-speech.mjs';
import { sceneDangerView, needsSceneDangerCueReview, sceneDangerAdoptionView } from '../scene-danger.mjs';
import { survivalView, placementView, placementEvidenceView, resourceIdentityView, carriedSupplyDeliveryView } from '../resource-purchases.mjs';
import { RULING_DELIVERY_PLAN_RULE, DELIVERY_COMMAND_RULE, NEARBY_ASK_RULE } from '../delivery-command.mjs';
import { hostAdoptionTargets, adoptionTargetsInstructions } from '../host-adoption-view.mjs';
import { deliveryFrontier, DELIVERY_RULE } from '../delivery-frontier.mjs';
import { hostMaterialView, isImmediateObservationRuling } from '../host-material-view.mjs';
import { isSpeechReviewPhase, SPEECH_REVIEW_INSTRUCTIONS } from '../host-speech-phase.mjs';
import { isProposalPlanningPhase, PROPOSAL_PLANNING_INSTRUCTIONS } from '../host-proposal-phase.mjs';
import { isAdoptionReviewPhase, mixedDecisionClosure, ADOPTION_REVIEW_INSTRUCTIONS, MIXED_DECISION_CLOSURE_RULE, MIXED_ADOPTION_INSTRUCTIONS, canOfferAdoptionClosure, waitObservationContinuation, localObservationContinuation, ADOPTION_CLOSURE_INSTRUCTIONS } from '../host-adoption-phase.mjs';
import { isPlayerFrontierPhase, PLAYER_FRONTIER_INSTRUCTIONS, isSpeechDeliveryFrontier, speechReplyContinuationPlan } from '../host-player-frontier.mjs';
import { REPORT_INSPECTION_HOST_RULE } from '../report-observation.mjs';
import { PLAYER_SCOPE_HOST_RULE } from '../player-scope.mjs';
import { pendingInterruptedReplies, INTERRUPTED_REPLY_RULE } from '../interrupted-reply.mjs';
import { narrativeReviewView, NARRATIVE_REVIEW_INSTRUCTIONS } from '../host-narrative-review.mjs';
import { revisionHistory } from '../revision-checks.mjs';
import { hostDirectSpeechContactBlocks, DIRECT_SPEECH_CONTACT_BLOCKS_RULE } from '../actor-causality.mjs';
import { pendingObservationReports } from '../actor-observation-view.mjs';
import { HOST_RESULT_RULES } from '../collaboration-rules.mjs';

export function buildHostStepView({
  tasks, applied, published, materials, modelWork, input, turnTiming, worldHandoffState, work,
  encounterOrders, sceneOrders, lookupOrders, rulingTimingOrigins, groundPlayerActions,
  publicationProposalImpact, playerSpeechDelivered, requestId, handoffState, needsAdoptionReview,
  openingInstructions, consumption, placement, adoptedPlayerWaits, turnReviewState, decisionBoundary,
  requireGroundedSpeech, turnStartTime, allowMixedAdoption, strictSpeech, nearbyReplyWaits,
  interruptedReplies, replyContext, trace, currentReplies, currentActionReply, currentOrderedAction,
  currentSpokenReplyBeforeWait, timedObservationContext, currentBoundedWait, currentNpcActionSequence,
  currentObservation, arrivalObservation, currentIndependentSpeech, observationReports,
  isSoloPlayerAct, resourceOrders
}) {
const currentWork=currentHostWork(tasks.values(),{applied,published});
    const narrativeSourceIds=materials.visibleSourceIds({role:'narrate'});
    const narrativeSourceSet=new Set(narrativeSourceIds);
    const hostVisibleMaterials=materials.visible({role:'host'});
    const hostPayload = { work:{...modelWork,characters:materials.characterCatalog()}, input, version:materials.version, time: materials.state.time, turnTiming:turnTiming(), current: copy(materials.state.actors), entityStates: copy(materials.state.entities),
      ...(worldHandoffState.current?{worldHandoff:copy(worldHandoffState.current)}:{}),
      materials: hostVisibleMaterials, tasks: [...tasks.values()].map(task=>{
        const row=hostTaskView(task,{applied,published,time:materials.state.time,playerEntityId:work.play.playerEntityId,
          narrativeSourceIds:narrativeSourceSet,retainSupersededRulings:!(worldHandoffState.current&&!worldHandoffState.current.kind&&worldHandoffState.current.taskId===task.id)});
        const handoff=encounterHandoff(task,encounterOrders.get(task.id),materials.state,{applied,published});
        if(handoff)row.encounterHandoff=handoff;
        if(sceneOrders.has(task.id)&&row.status==='resolved')row.sceneHandoff={status:applied.has(task.id)?'adopted':'candidate'};
        const lookup=lookupOrders.get(task.id);
        if(lookup&&row.status==='resolved')row.lookupHandoff=published.has(`${task.id}:0`)
          ? {status:lookup.blocked?'unavailable':'acquired',sourceId:lookup.source.id,recordId:task.publishedIds.at(-1)}
          : {status:'candidate',sourceId:lookup.source.id,publish:{taskId:task.id,effectIndex:0}};
        if(row.status==='resolved'&&!applied.has(row.id)&&rulingTimingOrigins.has(row.id))row.timingCorrectionOf=rulingTimingOrigins.get(row.id);
        const impact = groundPlayerActions && publicationProposalImpact(task);
        if (impact) row.proposalInvalidation = impact;
        if (groundPlayerActions && ['pending', 'waiting'].includes(task.status)) {
          const invalidated = task.dependencies.flatMap(taskId => {
            const prior = tasks.get(taskId);
            return prior?.kind === 'actor' && prior.status === 'superseded' && prior.invalidatedBy
              ? [{ taskId, sourceId: prior.invalidatedBy }] : [];
          });
          if (invalidated.length) row.invalidatedProposalDependencies = invalidated;
        }
        return row;
      }),
      actorSourceIds:Object.fromEntries(work.characters.map(actor=>[actor.id,materials.visibleSourceIds({role:'actor',actorId:actor.id})])),
      narrativeSourceIds,directSpeechTargets:directSpeechTargets(materials).filter(row=>!playerSpeechDelivered.has(row.actorId)&&
        !input.communications.some(speech=>speech.text===input.text&&speech.recipients.includes(row.actorId))),
      ...(currentWork.narrativeTaskIds.length ? {narrativeEvidence:materials.narrativeEvidence()} : {}),
      currentTurnSourceIds:hostVisibleMaterials.filter(row=>row.id.startsWith(`${requestId}:material:`)).map(row=>row.id),
      nextTaskId:`t${[...tasks.keys()].reduce((max,id)=>{const value=BigInt(id.slice(1));return value>max?value:max;},0n)+1n}`,
      handoffState:handoffState(),currentWork,
      publicationLedger:[...published],
      adoptionReviewTaskIds:[...tasks.values()].filter(task => task.status === 'resolved' && !applied.has(task.id) && needsAdoptionReview(task)).map(task => task.id),
      completedSchedules: copy(materials.state.completedSchedules),
      instructions: tasks.size ? HOST_RESULT_RULES : openingInstructions + "\n本轮有明确本人实际动作或有终点的等待，就选择现在确可开始的原合法任务，不以空plan代已推进。较长普通生活按原授权、既有条件与最早真实风险分阶段；条件未成立只先核必要现场，不代做后段。仅查询已知状态沿原正文入口，确无可行工作不造行动；不要求玩家重写原已选阶段或报分钟。" };
    if(!worldHandoffState.current){
      const danger=sceneDangerView(work,materials.state);
      if(danger)hostPayload.sceneDanger=danger;
      if(consumption)Object.assign(hostPayload,survivalView(work,materials.state));
      const store=placement&&placementView(work,materials.state);
      if(store)hostPayload.placement=store;
      const placementEvidence=placement&&placementEvidenceView(work,materials.state,requestId);
      if(placementEvidence)hostPayload.placementEvidence=placementEvidence;
      const identity=resourceIdentityView(work,materials.state);
      if(identity)hostPayload.resourceIdentity=identity;
    }
    if (hostPayload.tasks.some(task => task.proposalInvalidation)) {
      hostPayload.proposalInvalidationRule = 'proposalInvalidation.onAdoption是在首次发表时过期的本人提案，byEffect按实际发表的后果索引列过期提案。新任务不硬依赖它们：若只需本计划实际送达的台词，用sourceIds引产生台词的任务ID（仍核接收者读权）；若需实际动作，等本人凭新知情给出当前尝试。';
    }
    const timingCorrection=hostPayload.tasks.some(task=>task.status==='resolved'&&task.timingCorrectionOf&&!applied.has(task.id));
    if(adoptedPlayerWaits.length)hostPayload.adoptedPlayerWaits=copy(adoptedPlayerWaits);
    if(turnReviewState.request)hostPayload.requestReview=copy(turnReviewState.request);
    const boundary = decisionBoundary();
    if(boundary)hostPayload.playerDecisionBoundary=boundary;
    if(tasks.size){
      const deliveryRule=groundPlayerActions&&requireGroundedSpeech&&currentWork.unadoptedRulingIds.length
        ?RULING_DELIVERY_PLAN_RULE:DELIVERY_COMMAND_RULE;
      hostPayload.instructions=deliveryRule+'\n'+phaseInstructions(HOST_RESULT_RULES,currentWork,{includeAdoptionFormat:hostPayload.adoptionReviewTaskIds.length>0});
    }
    if(hostPayload.adoptionReviewTaskIds.length){
      hostPayload.adoptionReviewTargets=hostAdoptionTargets(tasks.values(),hostPayload.adoptionReviewTaskIds,materials.version);
      hostPayload.instructions=adoptionTargetsInstructions(materials.version)+'\n'+hostPayload.instructions;
    }
    const frontier = deliveryFrontier(tasks.values());
    if (frontier.length) {
      hostPayload.deliveryFrontier = frontier;
      hostPayload.instructions = DELIVERY_RULE + '\n' + hostPayload.instructions;
    }
    const checkpoint = requestCheckpoint({ tasks: tasks.values(), handoff: hostPayload.handoffState, currentWork,
      startTime: turnStartTime, time: materials.state.time, version: materials.version, review: turnReviewState.request,
      hasAdoptedPlayerAction: [...applied].some(id => tasks.get(id).includePlayerAction && tasks.get(id).actingEntityIds.includes(work.play.playerEntityId)),
      visible: materials.visible({ role: 'narrate' }), requestId });
    if (checkpoint) {
      hostPayload.requestCheckpoint = checkpoint;
      hostPayload.instructions = REQUEST_CHECKPOINT_RULE + '\n' + hostPayload.instructions;
    }
    const speechReviewQueue = hostSpeechReviews(tasks.values());
    if (speechReviewQueue.length) {
      hostPayload.speechReviewQueue = speechReviewQueue;
      hostPayload.instructions = '当前speechReviewQueue列本人已收到新台词后待你验读的任务及准确pendingSpeechIds，不是无影响结论。逐项对照本人原提案：未改变意愿/行动范围/条件时沿原review给全部pendingSpeechIds与unchanged/no_action_change；有影响则supersede并让本人按实际知情续接，不能代其同意或用旧提案绕过。可在同一plan核多个人物，不重复发表已说台词。既有waiting叙事待真实依赖解决后沿原任务执行，不必重建正文任务。\n' + hostPayload.instructions;
    }
    Object.assign(hostPayload,hostMaterialView(hostPayload.materials,{requestId,tasks:tasks.values(),compactIndex:true}));
    hostPayload.materialReadPolicy='materials是当前默认全文，materialIndex是较早材料索引。沿query.sourceIds读旧原文和来源，不从索引猜事实。activityWindow若有，区分实际作业区间与time入账，不改既有记录。';
    const speechPhase = isSpeechReviewPhase(hostPayload);
    const proposalPhase = !speechPhase && isProposalPlanningPhase(hostPayload);
    const adoptionPhase = !speechPhase && !proposalPhase && isAdoptionReviewPhase(hostPayload,{allowMixed:allowMixedAdoption});
    const playerFrontierPhase = groundPlayerActions && !speechPhase && !proposalPhase && !adoptionPhase && isPlayerFrontierPhase(hostPayload);
    const mixedAdoption=adoptionPhase&&currentWork.unpublishedSpeechTaskIds.length>0;
    const decisionClosure=strictSpeech&&mixedAdoption?mixedDecisionClosure(hostPayload):undefined;
    if(speechPhase)hostPayload.instructions=SPEECH_REVIEW_INSTRUCTIONS;
    if(proposalPhase)hostPayload.instructions=PROPOSAL_PLANNING_INSTRUCTIONS;
    if(adoptionPhase)hostPayload.instructions=adoptionTargetsInstructions(materials.version)+'\n'+ADOPTION_REVIEW_INSTRUCTIONS+
      (mixedAdoption?'\n'+(decisionClosure?MIXED_DECISION_CLOSURE_RULE:MIXED_ADOPTION_INSTRUCTIONS):'');
    if(decisionClosure)hostPayload.mixedDecisionClosure=decisionClosure;
    if(playerFrontierPhase)hostPayload.instructions=PLAYER_FRONTIER_INSTRUCTIONS;
    if(groundPlayerActions&&requireGroundedSpeech&&!adoptionPhase&&!speechPhase&&!hostPayload.narrativeReview&&tasks.size)hostPayload.instructions+='\n'+REPORT_INSPECTION_HOST_RULE;
    if(groundPlayerActions&&!adoptionPhase&&!speechPhase&&(!strictSpeech||tasks.size))hostPayload.instructions+='\n'+PLAYER_SCOPE_HOST_RULE;
    if(groundPlayerActions&&!requireGroundedSpeech&&!tasks.size&&hostPayload.directSpeechTargets.length)hostPayload.instructions=NEARBY_ASK_RULE+'\n'+hostPayload.instructions;
    const nearbyReplyFrontier=frontier.find(row=>nearbyReplyWaits.has(row.taskId)&&!published.has(`${nearbyReplyWaits.get(row.taskId)}:speech`));
    if(nearbyReplyFrontier){
      hostPayload.nearbyReply={narrativeTaskId:nearbyReplyFrontier.taskId,actorTaskId:nearbyReplyWaits.get(nearbyReplyFrontier.taskId)};
      hostPayload.instructions='用materials和materialIndex逐项核本人答复：kind区分转述与事件，access.knownBy列本人可读依据；public不等于本人已经查阅。旧索引的原文沿query.sourceIds补查。';
    }
    const pendingReplies=pendingInterruptedReplies(interruptedReplies,tasks,replyContext());
    const singleObservationAdoption=strictSpeech&&!boundary&&!turnReviewState.request&&
      !pendingReplies.length&&!nearbyReplyFrontier&&tasks.size===1&&trace.publications.length===0&&
      currentWork.unadoptedRulingIds.length===1?tasks.get(currentWork.unadoptedRulingIds[0]):undefined;
    const immediateObservationAdoption=isImmediateObservationRuling(singleObservationAdoption,work.play.playerEntityId)&&
      (singleObservationAdoption.phase!=='observe_now'||!worldHandoffState.current&&!input.communications.length);
    const speechDeliveryFrontier=groundPlayerActions&&requireGroundedSpeech&&!pendingReplies.length&&!nearbyReplyFrontier&&
      !speechPhase&&!proposalPhase&&!adoptionPhase&&!playerFrontierPhase&&isSpeechDeliveryFrontier(hostPayload);
    const timeFrontier=groundPlayerActions&&requireGroundedSpeech&&!speechPhase&&!proposalPhase&&!adoptionPhase&&
      !pendingReplies.length&&!nearbyReplyFrontier&&isAdoptionReviewPhase(hostPayload,{outsideWindowOnly:true});
    const adoptionClosure=groundPlayerActions&&requireGroundedSpeech&&adoptionPhase&&!pendingReplies.length&&!nearbyReplyFrontier&&
      canOfferAdoptionClosure(hostPayload);
    const waitContinuation=groundPlayerActions&&requireGroundedSpeech&&adoptionPhase&&!adoptionClosure&&!mixedAdoption&&
      !pendingReplies.length&&!nearbyReplyFrontier?waitObservationContinuation(hostPayload):undefined;
    if(waitContinuation)hostPayload.waitObservationContinuation=waitContinuation;
    const localContinuation=adoptionClosure?localObservationContinuation(hostPayload):undefined;
    if(localContinuation)hostPayload.localObservationContinuation=localContinuation;
    const rejectAndDeliver=groundPlayerActions&&requireGroundedSpeech&&(adoptionPhase||timeFrontier)&&!mixedAdoption&&!localContinuation&&!waitContinuation&&
      !pendingReplies.length&&!nearbyReplyFrontier&&currentWork.unadoptedRulingIds.length===1&&
      tasks.get(currentWork.unadoptedRulingIds[0]).includePlayerAction===false&&trace.publications.some(row=>
        row.channel==='told'&&row.recipients.includes(work.play.playerEntityId)&&narrativeSourceSet.has(row.sourceId)&&
        tasks.get(row.taskId)?.kind==='actor');
    if(adoptionClosure)hostPayload.instructions=adoptionTargetsInstructions(materials.version)+'\n'+ADOPTION_CLOSURE_INSTRUCTIONS;
    if(groundPlayerActions&&!pendingReplies.length&&!nearbyReplyFrontier&&!speechPhase&&!proposalPhase&&!adoptionPhase){
      const review=narrativeReviewView(requireGroundedSpeech?{...hostPayload,materials:hostVisibleMaterials}:hostPayload,
        {labelSourceTurn:requireGroundedSpeech,requireRequestReview:turnReviewState.required,allowUnpublishedClose:strictSpeech});
      if (review) {
        const history = revisionHistory(tasks.get(review.taskId), id => tasks.get(id), id => narrativeSourceSet.has(id));
        if (history.length) review.revisionHistory = history;
        hostPayload.narrativeReview = review;
        if(strictSpeech&&tasks.get(review.taskId).closeTurn===true&&!worldHandoffState.current){
          const supplies=carriedSupplyDeliveryView(work,materials.state);
          if(supplies){
            hostPayload.carriedSupplies=supplies;
            const {hunger,thirst}=hostPayload.survival;
            hostPayload.survival={hunger,thirst};
          }
        }
        const replies = currentReplies(tasks.get(review.taskId), boundary, narrativeSourceSet);
        if (replies) hostPayload.currentReplies = replies;
        if(requireGroundedSpeech){
          const actionReply=currentActionReply(tasks.get(review.taskId),boundary,narrativeSourceSet);
          if(actionReply)hostPayload.currentActionReply=actionReply;
          if(!actionReply&&!replies){
            const ordered=currentOrderedAction(tasks.get(review.taskId),boundary,narrativeSourceSet);
            if(ordered)hostPayload.orderedActionEvidence=ordered;
          }
          if(strictSpeech&&tasks.get(review.taskId).closeTurn===true){
            const task=tasks.get(review.taskId);
            const spokenReplyBeforeWait=currentSpokenReplyBeforeWait(timedObservationContext(task,boundary,narrativeSourceSet));
            if(spokenReplyBeforeWait)hostPayload.spokenReplyBeforeWait=spokenReplyBeforeWait;
            const wait=currentBoundedWait(task,boundary,narrativeSourceSet);
            if(wait)hostPayload.boundedWaitDelivery=wait;
            const sequence=currentNpcActionSequence(task,boundary,narrativeSourceSet);
            if(sequence)hostPayload.npcActionSequence=sequence;
            const observation=currentObservation(task,boundary,narrativeSourceSet)??
              arrivalObservation(timedObservationContext(task,boundary,narrativeSourceSet));
            if(observation)hostPayload.currentObservation={sourceIds:observation.sourceIds};
          }
          if(tasks.get(review.taskId).closeTurn===true){
            const speech=currentIndependentSpeech(narrativeSourceSet,new Set(review.citations.map(row=>row.sourceId)));
            if(speech)hostPayload.independentSpeech=speech;
          }
        }
        hostPayload.instructions = NARRATIVE_REVIEW_INSTRUCTIONS;
      }
    }
    if(pendingReplies.length){
      hostPayload.interruptedReplies=pendingReplies;
      hostPayload.instructions=INTERRUPTED_REPLY_RULE+'\n'+hostPayload.instructions;
    }
    if(requireGroundedSpeech&&groundPlayerActions&&currentWork.unpublishedSpeechTaskIds.length){
      const blocks=hostDirectSpeechContactBlocks(tasks.values(),{actors:materials.state.actors,published});
      if(blocks.length){
        hostPayload.directSpeechContactBlocks=blocks;
        hostPayload.instructions=DIRECT_SPEECH_CONTACT_BLOCKS_RULE+'\n'+hostPayload.instructions;
      }
    }
    const speechReplyPlan=speechDeliveryFrontier?speechReplyContinuationPlan(hostPayload):undefined;
    const waitScopeCorrection=groundPlayerActions&&requireGroundedSpeech&&!boundary&&!pendingReplies.length
      ?pendingWaitScopeCorrection(hostPayload.tasks,work.play.playerEntityId):undefined;
    const reportTargets=strictSpeech&&observationReports.size&&!frontier.length&&!nearbyReplyFrontier&&!pendingReplies.length&&
      !hostPayload.narrativeReview&&!currentWork.unadoptedRulingIds.length&&!speechPhase
      ?pendingObservationReports({tasks,targets:currentWork.unpublishedSpeechTaskIds,observations:observationReports,
        applied,time:materials.state.time,published}):[];
    if(reportTargets.length)hostPayload.pendingObservationReports=reportTargets;
    const dangerCandidate=strictSpeech&&hostPayload.sceneDanger?.source&&!boundary&&!frontier.length&&
      !input.communications.length&&currentWork.unadoptedRulingIds.length===1
      ?tasks.get(currentWork.unadoptedRulingIds[0]):undefined;
    const dangerAdoption=dangerCandidate&&isSoloPlayerAct(dangerCandidate)&&needsSceneDangerCueReview(dangerCandidate)&&
      dangerCandidate.baseTime===hostPayload.sceneDanger.at&&!resourceOrders.has(dangerCandidate.id)&&
      !lookupOrders.has(dangerCandidate.id)&&!encounterOrders.has(dangerCandidate.id)&&
      [...tasks.values()].every(row=>row===dangerCandidate||applied.has(row.id)||row.status==='superseded')
      ?sceneDangerAdoptionView(dangerCandidate):undefined;
return {
  currentWork, narrativeSourceSet, hostVisibleMaterials, hostPayload, timingCorrection, boundary,
  frontier, checkpoint, speechReviewQueue, speechPhase, proposalPhase, adoptionPhase,
  playerFrontierPhase, mixedAdoption, decisionClosure, nearbyReplyFrontier, pendingReplies,
  singleObservationAdoption, immediateObservationAdoption, speechDeliveryFrontier, timeFrontier,
  adoptionClosure, waitContinuation, localContinuation, rejectAndDeliver, speechReplyPlan,
  waitScopeCorrection, reportTargets, dangerAdoption
};
}

// 通用岗位报文：只消费原显式依赖；任务执行、返工和结果采用仍由 execute owner 负责。
import { sceneDangerView } from "../scene-danger.mjs";
import { actorNonliving, arrivalWorldObservations } from "../world-nodes.mjs";
import { fail, copy } from "../protocol.mjs";
import { journeyActorContext } from "../actor-journeys.mjs";
import { unchangedActorDecision } from "../actor-causality.mjs";
import { actorObservationView, deliveredReplyView } from "../actor-observation-view.mjs";
import { encounterDevelopmentOptions, ENCOUNTER_PHASE, encounterOptions } from "../encounters.mjs";
import { retailInspectionView, resourceIdentityView, checkoutView, intakeView, placementView, placementEvidenceView, carriedSupplyDeliveryView } from "../resource-purchases.mjs";
import { LOOKUP_PHASE, lookupTaskEligible, informationAccessView } from "../information-access.mjs";
import { sceneSupplyView } from "../scene-supplies.mjs";
import { movementView, locationRosterView } from "../movement.mjs";
import { candidateWorkWindow } from "../independent-work-window.mjs";
import { taskSchedules } from "../task-schedule.mjs";
import { rulingDecisionBasis, priorRulingContext, priorTimingContext } from "../ruling-continuity.mjs";
import { boundedWaitMaterials, BOUNDED_WAIT_FOCUS } from "../bounded-wait-packet.mjs";
import { hostMaterialView, immediateActionView, IMMEDIATE_OBSERVATION_RULE, CURRENT_OBSERVATION_SCOPE_RULE, TIMED_PLAYER_REPLY_RULE, spokenReplyBeforeWaitSources, SPOKEN_REPLY_BEFORE_WAIT_RULE, timedPlayerObservationView, isTimedPlayerObservation, settledPlayerWaitView, currentDialogueSources, currentTurnMaterialIds, narrativeWorkingSet } from "../host-material-view.mjs";
import { narrativePatchSpans, revisionHistory } from "../revision-checks.mjs";
import { communicationSourceView } from "../communication-receipts.mjs";

export function buildActorPayload({
  strictSpeech, speechRevision, materials, actorDecisionBases, task, settleCoordination, receiver,
  payload, work, priorProposal, tasks, requestId, applied, trace, input, turnStartTime,
  observationReports, state
}) {
let observationView;

      // A previously queued task can outlive the basis check in its original host plan.
      const prior=strictSpeech&&!speechRevision&&unchangedActorDecision(materials,actorDecisionBases,task.actorId);
      if(prior)return { coordinated: settleCoordination(task,{kind:'coordinate',reasonCode:'scope_change',
        question:`本人依据未变，不重抽已存在的决定。核原提案 ${prior.taskId}，取代本任务和受影响的待定下游，按原意决定是否使用原提案。`,
        entityIds:[task.actorId],sourceIds:[]},receiver,{code:'ACTOR_REINFERENCE_UNCHANGED',priorTaskId:prior.taskId},'program') }; 
      payload.actor = journeyActorContext(work,materials.state,task,materials.actorContext(task.actorId));
      if(speechRevision){
        const quote=({priorQuote,speechIndex})=>({priorQuote,priorSpeech:priorProposal.speech[speechIndex].text});
        payload[speechRevision.observation?'observationReportCorrection':'nearbyReplyCorrection']=speechRevision.spans?
          {spans:speechRevision.spans.map(quote)}:quote(speechRevision);
      }
      if(strictSpeech&&(!speechRevision||speechRevision.observation)){
        const activeReply=speechRevision?.sceneReply?new Map([...task.dependencies.map(id=>[id,tasks.get(id)]),[task.id,task]]):tasks;
        const context={task,actor:payload.actor,requestId,time:materials.state.time,tasks:activeReply,applied,publications:trace.publications};
        observationView=actorObservationView(context)??deliveredReplyView({...context,input,startTime:turnStartTime,playerId:work.play.playerEntityId});
        if(!speechRevision&&observationView?.observationReport)observationReports.set(task.id,observationView.observationReport);
        if(speechRevision?.observation&&!(speechRevision.sceneReply?observationView?.deliveredReply?.sceneEvidence:observationView?.observationReport))
          fail('PLAN_INVALID','本人报告定点修订缺少原实际观察');
      }
      if(!speechRevision&&observationView?.deliveredReply&&Object.hasOwn(state.actors,task.actorId)){
        const options=encounterDevelopmentOptions(work,materials.state,task.actorId,observationView.deliveredReply.sourceId);
        if(options)payload.dossierDevelopment=options;
      }
    
return { observationView };
}

export function prepareRulingTiming({ task, activeTask, tasks }) {

      const actors=task.proposalTaskIds.map(activeTask).filter(proposal=>task.actingEntityIds.includes(proposal.actorId));
      if(actors.length){
        const causes=task.dependencies.map(id=>tasks.get(id)).filter(dependency=>dependency?.kind==='adjudicate'&&dependency.status==='resolved');
        task.baseTime=Math.max(...actors.map(proposal=>proposal.baseTime),...causes.map(dependency=>dependency.baseTime+dependency.result.advanceMinutes));
      }
    
}

export function buildNarrativePayload({
  payload, input, strictSpeech, task, worldHandoffState, work, materials, lookupDelivery,
  decisionBoundary, requestReview, turnTiming, receiver, requestId, currentReplies, tasks,
  groundPlayerActions, requireGroundedSpeech, currentBoundedWait, currentNpcActionSequence,
  currentActionReply, applied, trace, currentObservation, timedObservationContext,
  currentSpokenReplyBeforeWait, arrivalObservation, currentOrderedAction, currentIndependentSpeech
}) {
let patchSpans, narrativePacket, immediateView, timedObservation, observationStop;

      payload.playerRequest = copy(input);
      if(strictSpeech&&task.closeTurn===true&&!worldHandoffState.current){
        const supplies=carriedSupplyDeliveryView(work,materials.state);
        if(supplies)payload.carriedSupplies=supplies;
      }
      const directory=lookupDelivery();
      if(directory.length)payload.lookupDelivery=directory;
      if(worldHandoffState.current)payload.worldHandoff=copy(worldHandoffState.current);
      const boundary = decisionBoundary();
      if (boundary && (!strictSpeech || boundary.sourceId)) payload.playerDecisionBoundary = boundary;
      const reviewedRequest = requestReview();
      if(reviewedRequest)payload.requestReview=copy(reviewedRequest);
      payload.turnTiming = turnTiming();
      payload.materials = materials.visible(receiver);
      payload.currentTurnSourceIds = payload.materials.filter(row => row.id.startsWith(`${requestId}:material:`)).map(row => row.id);
      const replies = currentReplies(task, boundary, new Set(payload.currentTurnSourceIds));
      if (replies) payload.currentReplies = replies;
      payload.narrativeEvidence = materials.narrativeEvidence();
      payload.entities = materials.narrativeEntities();
      payload.presentation = copy(work.narrative);
      payload.playerEntityId = work.play.playerEntityId;
      if (task.revisionOf) {
        const prior = tasks.get(task.revisionOf);
        payload.priorText = prior.result.text;
        if (groundPlayerActions && requireGroundedSpeech) patchSpans=narrativePatchSpans(task,payload.priorText);
        if (groundPlayerActions && prior.revisionOf) {
          const readable = new Set(payload.materials.map(row => row.id));
          const history = revisionHistory(prior, id => tasks.get(id), id => readable.has(id));
          if (history.length) payload.revisionHistory = history;
        }
      }
      if (groundPlayerActions && requireGroundedSpeech && task.closeTurn === true) {
        const wait=currentBoundedWait(task,boundary,new Set(payload.currentTurnSourceIds));
        if(wait)payload.boundedWaitDelivery=wait;
        const sequence=currentNpcActionSequence(task,boundary,new Set(payload.currentTurnSourceIds));
        if(sequence)payload.npcActionSequence=sequence;
        const actionReply=currentActionReply(task,boundary,new Set(payload.currentTurnSourceIds));
        immediateView=immediateActionView({task,boundary,elapsedMinutes:payload.turnTiming.elapsedMinutes,
          playerId:work.play.playerEntityId,tasks,applied,publications:trace.publications,readable:new Set(payload.currentTurnSourceIds)});
        const observation=!task.revisionOf&&currentObservation(task,boundary,new Set(payload.currentTurnSourceIds));
        if(observation)immediateView={sourceIds:observation.sourceIds,rule:IMMEDIATE_OBSERVATION_RULE+'\n'+CURRENT_OBSERVATION_SCOPE_RULE};
        observationStop=Boolean(observation&&boundary);
        if(actionReply){
          payload.currentActionReply=actionReply;
          immediateView={sourceIds:[...actionReply.observedSourceIds,...actionReply.toldSourceIds],rule:TIMED_PLAYER_REPLY_RULE};
        }
        const timedContext=timedObservationContext(task,boundary,new Set(payload.currentTurnSourceIds));
        const spokenReplyBeforeWait=currentSpokenReplyBeforeWait(timedContext);
        if(spokenReplyBeforeWait){
          payload.spokenReplyBeforeWait=spokenReplyBeforeWait;
          immediateView={sourceIds:spokenReplyBeforeWaitSources(spokenReplyBeforeWait),rule:SPOKEN_REPLY_BEFORE_WAIT_RULE};
        }
        const timedSight=timedPlayerObservationView(timedContext)??(!task.revisionOf?arrivalObservation(timedContext):undefined);
        if(timedSight?.playerOnlyObservationSourceIds)payload.playerOnlyObservationSourceIds=timedSight.playerOnlyObservationSourceIds;
        // Actual dialogue keeps its original broader working set and JSON guidance.
        timedObservation=Boolean(timedSight)||isTimedPlayerObservation(timedContext);
        immediateView??=timedSight??settledPlayerWaitView(timedContext);
        const ordered=!replies&&!immediateView?currentOrderedAction(task,boundary,new Set(payload.currentTurnSourceIds)):undefined;
        if(ordered)payload.orderedActionEvidence=ordered;
        const deliverySources=(payload.worldHandoff?.waitStop||wait&&!task.revisionOf)?payload.currentTurnSourceIds:replies?currentDialogueSources(payload.materials,requestId):ordered?
          currentTurnMaterialIds(payload.materials,requestId):immediateView?.sourceIds;
        narrativePacket=narrativeWorkingSet(payload,requestId,tasks.get(task.revisionOf)?.result?.sourceIds,deliverySources);
        const speech=currentIndependentSpeech(new Set([...narrativePacket.materials,...payload.sources].map(row=>row.id)));
        if(speech)payload.independentSpeech=speech;
      }
    
return { patchSpans, narrativePacket, immediateView, timedObservation, observationStop };
}

export function buildRulingPayload({
  work, strictSpeech, resourcePurchases, materials, worldSightEnabled, consumption, placement,
  requestId, movementOrigins, activeTask, published, input, lookupEnabled, groundPlayerActions,
  requireGroundedSpeech, tasks, applied, turnStartTime, adoptedPlayerWaits, worldNodes,
  rulingDecisionBases, rulingTimingOrigins, decisionBoundary, task, receiver, payload
}) {
  let rulingMaterialPacket, waitMaterials;

      payload.principles = copy(work.principles);
      if(strictSpeech&&resourcePurchases&&task.phase==='observe_now'){
        const retail=retailInspectionView(work,materials.state);
        if(retail)payload.retailInspection=retail;
      }
      if(task.includePlayerAction){
        const danger=sceneDangerView(work,materials.state);
        if(danger&&task.phase==='observe_now')payload.sceneDangerObservation={actorId:danger.actorId,locationId:danger.locationId};
        else if(danger)payload.sceneDanger=danger;
        if(worldSightEnabled&&task.phase==='observe_now'){
          const actors=arrivalWorldObservations(work,materials.state,materials.state.locationId,{sight:true});
          if(actors.length)payload.worldSightActors=actors.map(({actorId})=>actorId);
        }
      }
      const contactOrLookupOnly=strictSpeech&&(task.phase===LOOKUP_PHASE||task.phase===ENCOUNTER_PHASE);
      if(!contactOrLookupOnly&&resourcePurchases&&task.includePlayerAction&&task.phase!=='observe_now'&&task.playerScope?.kind!=='speech'&&
        (task.playerScope?.kind!=='wait'||materials.state.resources.carried.length)){
        const identity=resourceIdentityView(work,materials.state,task.actingEntityIds);
        if(identity)payload.resourceIdentity=identity;
      }
      if(!contactOrLookupOnly&&resourcePurchases&&task.includePlayerAction&&task.playerScope?.kind==='act'){
        const checkout=checkoutView(work,materials.state);
        if(checkout)payload.checkout=checkout;
        if(consumption)payload.intake=intakeView(work,materials.state);
        const store=placement&&placementView(work,materials.state);
        if(store)payload.placement=store;
      }
      if(consumption&&task.includePlayerAction&&(task.playerScope?.kind==='act'||task.phase==='observe_now'))
        payload.sceneSupplies=sceneSupplyView(work,materials.state);
      else if(consumption&&!task.includePlayerAction&&task.actingEntityIds.length===1&&
        work.characters.some(actor=>actor.id===task.actingEntityIds[0]))
        payload.sceneSupplies=sceneSupplyView(work,materials.state,materials.actorContext(task.actingEntityIds[0]));
      if(!contactOrLookupOnly&&placement&&task.includePlayerAction&&(task.playerScope?.kind==='act'||strictSpeech&&task.phase==='observe_now')){
        const evidence=placementEvidenceView(work,materials.state,requestId);
        if(evidence)payload.placementEvidence=evidence;
      }
      if(work.movement){
        payload.movement=movementView(work,materials.state.actors,task.actingEntityIds);
        movementOrigins.set(task.id,payload.movement);
        if(task.includePlayerAction&&(task.playerScope?.kind==='act'||task.phase==='observe_now')){
          const roster=locationRosterView(payload.movement,materials.state.actors,work.play.playerEntityId);
          if(roster)payload.locationRoster=roster;
        }
      }
      payload.proposals = task.proposalTaskIds.map(id => {
        const proposal = activeTask(id);
        if (proposal.kind !== 'actor') fail('DEPENDENCY_INVALID', '裁决须消费人物提案');
        return { actorId: proposal.actorId, ...copy(proposal.result) };
      });
      payload.publishedSpeechTaskIds=task.proposalTaskIds.filter(id=>published.has(`${id}:speech`));
      if (task.includePlayerAction) payload.playerInput = copy(input);
      if(work.encounters&&task.includePlayerAction&&task.playerScope?.kind==='act'){
        const options=encounterOptions(work,materials.state);
        if(options)payload.encounterOptions=options;
      }
      if(task.phase===ENCOUNTER_PHASE&&!payload.encounterOptions)
        fail('TASK_INVALID','当前位置没有作品许可的普通相遇');
      if(lookupEnabled&&[undefined,LOOKUP_PHASE].includes(task.phase)&&lookupTaskEligible(task,work.play.playerEntityId))
        payload.informationAccess=informationAccessView(work,materials.state);
      if (groundPlayerActions && requireGroundedSpeech) {
        const window=candidateWorkWindow({task,work,tasks,applied,published,time:payload.currentTime,startTime:turnStartTime,
          playerLocationId:materials.state.actors[work.play.playerEntityId].locationId});
        if(window)payload.candidateWorkWindow=window;
      }
      if (task.playerScope?.kind==='wait' && adoptedPlayerWaits.length) payload.adoptedPlayerWaits=copy(adoptedPlayerWaits);
      payload.materials = materials.visible(receiver);
      payload.entityStates = copy(materials.state.entities);
      if(groundPlayerActions){
        const sources=communicationSourceView(task,payload,materials);
        if(sources.length)payload.communicationSources=sources;
      }
      payload.entityCatalog = { entities:work.entities.map(({id,name,kind})=>({id,name,kind})),
        locationIds:work.entities.filter(entity=>entity.kind==='place').map(entity=>entity.id) };
      if(strictSpeech&&(task.playerScope?.kind==='act'||payload.proposals.some(row=>row.attempts?.length)))
        payload.entityCatalog.actorIds=work.characters.map(({id})=>id).filter(id=>!worldNodes||!actorNonliving(materials.state,id));
      payload.schedule = taskSchedules(work.schedule,task,payload.proposals);
      payload.completedSchedules = copy(materials.state.completedSchedules);
      const basis=rulingDecisionBasis(payload,materials.state.actors);
      const priorRulings=priorRulingContext(tasks.values(),{basis,decisionBases:rulingDecisionBases,applied});
      if(priorRulings.length)payload.priorRulings=priorRulings;
      if(groundPlayerActions){
        const timing=priorTimingContext(tasks.values(),{basis,decisionBases:rulingDecisionBases,applied});
        if(timing.length){
          payload.priorTimingRulings=timing;
          rulingTimingOrigins.set(task.id,timing[0].taskId);
        }
      }
      rulingDecisionBases.set(task.id,basis);
      if(groundPlayerActions&&requireGroundedSpeech)waitMaterials=boundedWaitMaterials(payload,
        {requestId,playerId:work.play.playerEntityId,decisionBoundary:decisionBoundary()});
      if(waitMaterials)rulingMaterialPacket={materials:waitMaterials,materialReadPolicy:BOUNDED_WAIT_FOCUS};
      else if(groundPlayerActions){
        // 只裁剪送入模型的默认原文，不拿投影比较重裁条件，也不缩 query 的可读资料。
        const related = new Set([task]);
        for(const row of related)for(const id of row.dependencies)related.add(tasks.get(id));
        const view=hostMaterialView(payload.materials,{requestId,tasks:related,compactIndex:true});
        if (view.materialIndex.length) {
          if (requireGroundedSpeech && task.playerScope?.kind === 'speech') {
            rulingMaterialPacket = { materials: view.materials,
              speechLocations: Object.fromEntries(Object.entries(materials.state.actors).map(([id, state]) => [id, state.locationId])),
              materialReadPolicy: 'speechLocations是当前所在地点，不证明听见。旧原文不列全索引，缺实际接触或渠道证据时沿原query按sourceIds或entityIds补查；不要猜测或补写NPC决定。' };
          } else rulingMaterialPacket = { ...view,
            materialReadPolicy: 'materials是默认原文，materialIndex是较早历史索引。判断关键资源、时点或知情需要旧原文时，以query.sourceIds查准确ID；查未预列来源可用entityIds。用当前payload.version，不从索引推断事实或把public当本人已阅。' };
        }
      }
    
  return { rulingMaterialPacket, waitMaterials };
}

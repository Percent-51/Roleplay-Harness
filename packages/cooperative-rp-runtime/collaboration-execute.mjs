// 任务执行、逐角色报文和结果验收；候选只入本轮订单，发表另行采用。
import { prepareHandoff } from './npc-batch-handoff.mjs';
import {
  sceneDangerView, SCENE_DANGER_RULE, SCENE_DANGER_NO_SOURCE_RULE, SCENE_DANGER_EVIDENCE_REPAIR_RULE,
  SCENE_DANGER_OBSERVATION_RULE, prepareSceneDanger
} from './scene-danger.mjs';
import { actorNonliving, arrivalWorldObservations, checkWorldClock, assertArrivalRuling, prepareWorldSight } from './world-nodes.mjs';
import { fail, copy, keys, text } from './protocol.mjs';
import { activeJourney, JOURNEY_ACTOR_RULE, JOURNEY_RULING_RULE, prepareJourney } from "./actor-journeys.mjs";
import { actorDecisionBasis } from "./actor-causality.mjs";
import { REPLY_SCENE_BATCH_CORRECTION_RULE, OBSERVATION_REPORT_CORRECTION_RULE, DELIVERED_REPLY_RULE, OBSERVATION_REPORT_RULE, reviseObservationReport } from "./actor-observation-view.mjs";
import { ENCOUNTER_PHASE, encounterOptions, ENCOUNTER_DEVELOPMENT_RULE, ENCOUNTER_RULING_RULE, CONTACT_RULING_RULE, ENCOUNTER_PHASE_RULE, prepareEncounterDevelopment, validateEncounterFailure, prepareEncounter } from "./encounters.mjs";
import { PLACEMENT_EVIDENCE_RULE, RETAIL_INSPECTION_RULE, PURCHASE_RULING_RULE, PURCHASE_DELIVERY_RULE, CONSUMPTION_RULING_RULE, CONSUMPTION_DELIVERY_RULE, CARRIED_SUPPLY_DELIVERY_RULE, PLACEMENT_RULING_RULE, NO_PLACEMENT_RULING_RULE, OPEN_SCENE_PLACEMENT_RULE, OPEN_SCENE_PLACEMENT_EVIDENCE_RULE, PLACEMENT_DELIVERY_RULE, RESOURCE_IDENTITY_RULE, RESOURCE_IDENTITY_DELIVERY_RULE, checkResourceObjectIdentity, prepareConsumption, preparePlacement, preparePurchase } from "./resource-purchases.mjs";
import { LOOKUP_RULING_RULE, LOOKUP_DEVICE_RULING_RULE, LOOKUP_DELIVERY_RULE, prepareLookup } from "./information-access.mjs";
import { sceneSupplyReceipts } from "./scene-supplies.mjs";
import { movementView, MOVEMENT_RULING_RULE, LOCATION_ROSTER_RULING_RULE, movementChanges } from "./movement.mjs";
import { candidateWorkWindow, CANDIDATE_WORK_WINDOW_RULE } from './independent-work-window.mjs';

import { RULING_CONTINUITY_RULE, RULING_TIMING_CONTINUITY_RULE } from "./ruling-continuity.mjs";
import { isSingleActorWait, BOUNDED_WAIT_RULING_RULE, BOUNDED_WAIT_DELIVERY_RULE } from "./bounded-wait-packet.mjs";
import { TIMED_OBSERVATION_JSON_RULE, ORDERED_ACTION_NARRATIVE_RULE, NARRATIVE_WORKING_SET_RULE, NPC_ACTION_SEQUENCE_RULE, NARRATIVE_LENGTH_GUIDANCE } from "./host-material-view.mjs";
import { NARRATIVE_PATCH_RULE, expandNarrativePatch } from "./revision-checks.mjs";
import {
  isNpcActionPhase, NPC_ACTION_INDEXED_RULE, NPC_ACTION_RULE, NPC_SPEECH_RECIPIENT_REPAIR_RULE,
  NPC_SPEECH_RECIPIENT_RULE
} from './npc-action-phase.mjs';
import { NEARBY_REPLY_CORRECTION_RULE, reviseNearbySpeech } from './delivery-command.mjs';
import { RULING_SPEECH_DELIVERY_RULE, RULING_SPEAKER_RULE } from './ruling-speech-delivery.mjs';
import { validateRulingCommunications } from "./communication-receipts.mjs";
import { SPEECH_REPLY_RULING_RULE } from './host-player-frontier.mjs';
import { REPORT_INSPECTION_PHASE, REPORT_INSPECTION_RULING_RULE, validateReportInspectionRuling } from './report-observation.mjs';
import {
  STRICT_SPEECH_SCOPE_RULING_RULE, PLAYER_SCOPE_RULING_RULE, PLAYER_SPEECH_AUDIBILITY_RULE,
  validateSpeechScopeResult, validateExplicitWaitLimit, validateMixedPlayerDelivery
} from './player-scope.mjs';
import { OBSERVATION_TERMS_RULE, validateObservationRuling } from './observe-now.mjs';
import { NARRATIVE_SOURCE_TIME_RULE, NARRATIVE_CURRENT_REPLY_RULE } from './host-narrative-review.mjs';
import { PLAYER_OFFER_RULE, NARRATIVE_DECISION_RULE, assertNarrativeDecisionCitation } from './player-decision.mjs';
import { INDEPENDENT_SPEECH_RULE } from './independent-speech.mjs';
import { prepareScene } from './scene-generation.mjs';
import {
  DIRECT_REPLY_DRAFT_RULE, QUERY_RULE, COORDINATION_RULE, ROLE_RULES, ATTEMPT_CONTACT_RULING_RULE,
  ATTEMPT_INFORMATION_RESULT_RULE, SUPPORT_PREREQUISITE_RULING_RULE,
  CONDITIONAL_OBSERVATION_RULING_RULE, WORLD_SIGHT_RULE, WORLD_SIGHT_DELIVERY_RULE,
  CLOCK_DELIVERY_RULE, CLOCK_UNSEEN_STOP_RULE
} from './collaboration-rules.mjs';

export function settleCoordination({ validateCoordination, materials, work, isSoloPlayerAct, dangerScopeGaps, event }, task, value, receiver, details={}, execution='model') {
    task.result=validateCoordination(value,receiver);
    task.status='needs_coordination';task.version=materials.version;
    if(work.sceneDanger&&['scope_change','source_gap'].includes(value.reasonCode)&&isSoloPlayerAct(task)){
      const current=sceneDangerView(work,materials.state);
      if(current?.source&&task.baseTime===current.at&&value.entityIds.includes(current.actorId)&&value.sourceIds.includes(current.source.id))
        dangerScopeGaps.set(task.id,{at:current.at,locationId:current.locationId,actorId:current.actorId,sourceId:current.source.id,quote:task.playerScope.quote});
    }
    event('cooperative.coordination.requested',{taskId:task.id,kind:task.kind,reasonCode:value.reasonCode,...details});
    return {callId:`task:${task.id}`,text:JSON.stringify(task.result),execution};
  }

export async function execute({
  materials, worldNodes, journeys, buildRulingPayload, observationReactionWaits, applied, trace,
  expandSources, speechCorrections, tasks, buildActorPayload, work, strictSpeech,
  buildNarrativePayload, requestTaskModel, settleCoordination, event, callFailures, limits, callCount,
  rejectedTexts, rejectedQueries, actorResultOrder, actorDecisionBases, signal, prepareRulingTiming,
  acceptActorResult, acceptRulingResult, acceptNarrativeResult
}, task) {
    task.status = 'running'; task.version = materials.version; task.baseVersion = materials.version; task.baseTime = materials.state.time;
    try {
    if(worldNodes&&((task.kind==='actor'&&actorNonliving(materials.state,task.actorId))||
      (task.kind==='adjudicate'&&task.actingEntityIds.some(id=>actorNonliving(materials.state,id)))))
      fail('ACTOR_INVALID','已退出活人状态的本人任务不能派发',{taskId:task.id});
    if(journeys&&(task.kind==='actor'&&activeJourney(materials.state,task.actorId)||
      task.kind==='adjudicate'&&task.actingEntityIds.some(id=>activeJourney(materials.state,id))))
      fail('ACTOR_INVALID','人物仍在途中，不能派发当面任务',{taskId:task.id});
    if(task.kind==='adjudicate')prepareRulingTiming({ task });
    const receiver = { role: task.kind, ...(task.kind === 'actor' ? { actorId: task.actorId } : {}) };
    const observationTask=observationReactionWaits.get(task.id);
    if(observationTask&&(!applied.has(observationTask)||!trace.publications.some(row=>
      row.taskId===observationTask&&row.channel==='observed'&&row.recipients.includes(task.actorId))))
      fail('SOURCE_UNAVAILABLE','本人接续须等待该裁决的实际观察送达');
    task.sourceIds = expandSources(receiver, task.sourceIds);
    const sources = materials.requireSources(receiver, task.sourceIds);
    const payload = { task: copy(task), time: task.baseTime, currentTime: materials.state.time, sources };
    // task结果不通过自由messages旁路传给人物。
    delete payload.task.result;
    const speechRevision=speechCorrections.get(task.id);
    const priorProposal=speechRevision?tasks.get(speechRevision.priorTaskId).result:undefined;
    let rulingMaterialPacket,waitMaterials,patchSpans,narrativePacket,immediateView,observationView,timedObservation,observationStop;
    if (task.kind === 'actor') {const actorPayload = buildActorPayload({ speechRevision, task, receiver, payload, priorProposal });
if(actorPayload.coordinated)return actorPayload.coordinated;
({ observationView } = actorPayload);}
    if (task.kind === 'adjudicate') { ({ rulingMaterialPacket, waitMaterials } = buildRulingPayload({ task, receiver, payload })); }
    if (task.kind === 'narrate') {({ patchSpans, narrativePacket, immediateView, timedObservation, observationStop } = buildNarrativePayload({ payload, task, receiver }));}
      const reportReplies = observationView?.observationReport ? [] : undefined;
      const draftReplies = narrativePacket && !task.revisionOf ? [] : undefined;
      const replyDraft = narrativePacket && payload.currentReplies && !task.revisionOf;
      const deliveredReply = observationView?.deliveredReply;
      const handoffReplies = deliveredReply || replyDraft ? [] : undefined;
      const npcActionPhase=task.kind==='adjudicate'&&isNpcActionPhase(payload,work.play.playerEntityId);
      const boundedWaitPhase=waitMaterials&&isSingleActorWait(payload,work.play.playerEntityId);
      for (let repair = 0; ; repair++) {
      let value;
      const acceptanceErrors = { beliefSourceError:undefined, narrativeSourceError:undefined };
      try {
      const requested = await requestTaskModel({
  payload, timedObservation, observationStop, narrativePacket, replyDraft, draftReplies,
  deliveredReply, rulingMaterialPacket, observationView, speechRevision, boundedWaitPhase,
  npcActionPhase, task, patchSpans, receiver, immediateView, handoffReplies, reportReplies
});
value=requested.value;
const {scoped,packet}=requested;
      if(value?.kind==='coordinate'&&!speechRevision){
        return settleCoordination(task,value,receiver);
      }
      if (task.kind === 'actor') {
        const coordinated = acceptActorResult({ task, value, payload, receiver, speechRevision, priorProposal, scoped, packet, handoffReplies, acceptanceErrors });
        if (coordinated) return coordinated;
      }
      if (task.kind === 'adjudicate') {
        const coordinated = acceptRulingResult({ task, value, payload, receiver, npcActionPhase });
        if (coordinated) return coordinated;
      }
      if (task.kind === 'narrate') {
        const coordinated = acceptNarrativeResult({ task, value, payload, receiver, patchSpans, acceptanceErrors });
        if (coordinated) return coordinated;
      }
      break;
      } catch (error) {
        if (callFailures.has(error)) throw error; // 未收到输出，不能按同名校验码要求重写。
        if (strictSpeech && task.kind==='adjudicate' && error.code==='RULING_INVALID' &&
          error.details?.kind==='resource_object_identity' && error.details.taskId===task.id &&
          Array.isArray(error.details.availableSourceIds) && error.details.availableSourceIds.length>0 &&
          typeof error.details.entityId==='string' &&
          work.entities.some(row=>row.id===error.details.entityId)) {
          // The adjudicator cannot change its already registered task sources. No ruling effects are adopted.
          const value={kind:'coordinate',reasonCode:'source_gap',
            question:'任务未链接当前独立物件的实际目击来源；主持核原resourceIdentity目录及读权后修任务前置，保原scope/本人提案，不以裁决重写来源或代人物决定。',
            entityIds:[error.details.entityId],sourceIds:[...task.sourceIds]};
          return settleCoordination(task,value,receiver,{cause:{code:error.code,message:error.message,details:copy(error.details)}},'program');
        }
        const repairable = ['MODEL_JSON_INVALID','MESSAGE_INVALID','PROPOSAL_INVALID','RULING_INVALID','NARRATIVE_INVALID','NPC_SPEECH_UNPROPOSED','READER_BOUNDARY','ENTITY_INVALID','RECIPIENT_INVALID','PLAYER_SCOPE_INVALID'];
        const unproposedActorState = task.kind==='adjudicate' && error.code==='ACTOR_PROPOSAL_REQUIRED' &&
          error.details?.kind==='unproposed_actor_state' && error.details.taskId===task.id;
        const effectReference = task.kind==='adjudicate' && error.code==='PASSIVE_CAUSE_INVALID' && error.details?.kind==='state_effect_reference';
        const mixedPlayerSpeech = task.kind==='adjudicate' && error.code==='RULING_INVALID' && error.details?.kind==='mixed_player_speech';
        const rulingSpeaker = task.kind==='adjudicate' && error.code==='RECIPIENT_INVALID' && error.details?.kind==='ruling_speaker';
        const npcRecipients = task.kind==='adjudicate' && error.code==='NPC_SPEECH_UNPROPOSED' && error.details?.kind==='npc_speech_recipients';
        const rulingObserver = strictSpeech&&task.kind==='adjudicate'&&task.playerScope?.kind==='act'&&
          error.code==='READER_BOUNDARY'&&error.details?.kind==='ruling_observer_boundary';
        const explicitWaitLimit = task.kind==='adjudicate' && error.code==='PLAYER_SCOPE_INVALID' && error.details?.kind==='explicit_wait_limit';
        const invalidDangerEvidence=task.kind==='adjudicate'&&error.code==='RULING_INVALID'&&
          error.details?.kind==='scene_danger'&&error.details.field;
        const narrativeEvidence = task.kind==='narrate' && error.code==='NARRATIVE_INVALID' &&
          ['player_decision_citation','narrative_patch_boundary'].includes(error.details?.kind);
        const beliefSource = task.kind === 'actor' && acceptanceErrors.beliefSourceError === error;
        const narrativeSource = task.kind === 'narrate' && acceptanceErrors.narrativeSourceError === error;
        const historicalUpdateSource = task.kind === 'actor' && error.code === 'WORK_UPDATE_SOURCE_INVALID' &&
          error.details?.kind === 'work_update_historical_source';
        if (repair >= (limits.maxRepairs ?? 1) || error.code==='MODEL_JSON_INVALID' && callCount()>=limits.maxCalls || !(repairable.includes(error.code) || unproposedActorState || effectReference || beliefSource || narrativeSource || historicalUpdateSource)) throw error;
        task.result = null;
        payload.repair = { code: error.code, message: error.message,
          ...(error.code === 'MODEL_JSON_INVALID' ? {rejectedText:rejectedTexts.get(error)} : {rejectedOutput:copy(rejectedQueries.get(error)??value)}), remaining: (limits.maxRepairs ?? 1) - repair,
          ...(unproposedActorState || effectReference || mixedPlayerSpeech || rulingSpeaker || npcRecipients || rulingObserver || narrativeEvidence || explicitWaitLimit || invalidDangerEvidence || historicalUpdateSource ||
             ['world_clock_boundary','world_arrival','world_sight','resource_object_identity','same_location_speech_state'].includes(error.details?.kind) ? {details:copy(error.details)} : {}),
          ...(beliefSource || narrativeSource ? {allowedSourceIds:materials.visibleSourceIds(receiver)} : {}),
          ...(task.kind === 'actor' ? {allowedEntities:payload.actor.entities} : {}) };
        event('cooperative.repair.requested', {taskId:task.id,kind:task.kind,code:error.code});
      }
      }
      if (task.kind === 'actor') {
        actorResultOrder.set(task.id,actorResultOrder.size+1);
        actorDecisionBases.set(task.id,{taskId:task.id,actorId:task.actorId,basis:actorDecisionBasis(materials,task.actorId)});
      }
      task.status = 'resolved'; task.version = materials.version;
      event('cooperative.resolved', { taskId: task.id, kind: task.kind });
      return { callId: `task:${task.id}`, text: JSON.stringify(task.result), execution: 'model' };
    } catch (error) { task.status = signal?.aborted ? 'cancelled' : 'failed'; throw error; }
  }

export async function requestTaskModel({
  payload, timedObservation, observationStop, narrativePacket, replyDraft, draftReplies,
  deliveredReply, rulingMaterialPacket, observationView, speechRevision, boundedWaitPhase,
  npcActionPhase, task, patchSpans, strictSpeech, groundPlayerActions, stableRolePrefix, ask,
  receiver, isSoloPlayerAct, resourcePurchases, consumption, placement, work, immediateView,
  handoffReplies, reportReplies
}) {
  const openScenePlacement=work.resourcePurchases?.placement?.openScene===true;
const recipientRepair=payload.repair?.details?.kind==='npc_speech_recipients';
      const observerRepair=payload.repair?.details?.kind==='ruling_observer_boundary';
      const unproposedActorStateRepair=task.kind==='adjudicate'&&payload.repair?.code==='ACTOR_PROPOSAL_REQUIRED'&&
        payload.repair.details?.kind==='unproposed_actor_state'&&payload.repair.details.taskId===task.id;
      const dangerEvidenceRepair=payload.repair?.details?.kind==='scene_danger'&&payload.repair.details.field;
      const observationFormat=(timedObservation||observationStop||Boolean(narrativePacket&&payload.worldHandoff?.waitStop))&&
        (!payload.repair||payload.repair.code==='MODEL_JSON_INVALID');
      const replyDraftFormat=replyDraft&&(!payload.repair||payload.repair.code==='MODEL_JSON_INVALID');
      const narrativeDraftFormat=draftReplies&&!observationFormat&&!replyDraftFormat&&
        (!payload.repair||payload.repair.code==='MODEL_JSON_INVALID');
      const rejected=payload.repair?.rejectedOutput;
      const deliveredReplyFormat=deliveredReply&&(!payload.repair||(
        payload.repair.code==='MESSAGE_INVALID'&&payload.repair.message==='proposal.attempts 必须是数组'&&
        rejected?.kind==='proposal'&&!Object.hasOwn(rejected,'attempts')));
      const scoped = recipientRepair||observerRepair ? { materials:rulingMaterialPacket?.materials??payload.materials,
        materialReadPolicy:observerRepair?'用首裁默认原文核实际观察和接触；较早依据沿原query按准确sourceIds或entityIds补查。不从省略推断没有。':
          '先用首裁默认原文核实际接触；较早原文沿原query按准确sourceIds或entityIds补查。不从默认省略推断没有。' }
        : dangerEvidenceRepair?rulingMaterialPacket:
        payload.repair ? (observationFormat||replyDraftFormat||narrativeDraftFormat?narrativePacket:
          observationView?.observationReport||deliveredReplyFormat||speechRevision?.sceneReply?observationView:undefined)
        : (rulingMaterialPacket ?? narrativePacket ?? observationView);
      const packet = scoped ? {...payload,...scoped} : payload;
      const baseRule=replyDraftFormat?DIRECT_REPLY_DRAFT_RULE:speechRevision?(speechRevision.spans?REPLY_SCENE_BATCH_CORRECTION_RULE:
        speechRevision.observation?OBSERVATION_REPORT_CORRECTION_RULE:NEARBY_REPLY_CORRECTION_RULE):
        boundedWaitPhase&&!payload.repair?BOUNDED_WAIT_RULING_RULE+'\n'+QUERY_RULE+'\n'+COORDINATION_RULE:
        npcActionPhase&&!payload.repair
          ? (packet.materialIndex ? NPC_ACTION_INDEXED_RULE : NPC_ACTION_RULE) : ROLE_RULES[task.kind];
      const rule=patchSpans?baseRule.replace('已可完整交付时返回JSON', '已可完整交付时按后附规则提交局部补丁，或返回完整JSON')+'\n'+NARRATIVE_PATCH_RULE:baseRule;
      const deliveryOnly=task.replyAfterDelivery&&!payload.repair;
      const preamble=(observationFormat?TIMED_OBSERVATION_JSON_RULE+'\n':replyDraftFormat?
          '只交一个 JSON 对象，例如 {"kind":"narrative","text":"本轮实际收到的答复","sourceIds":["实际所引来源ID"]}。玩家正文放在 text 内，不直接输出散文或照抄示例。修订按同一实际材料重写，不把拒稿原样包进 JSON。仍可按原规则 query 或 coordinate。\n':
          narrativeDraftFormat?'岗位输出只交一个 JSON 对象。正常正文形状：{"kind":"narrative","text":"本轮可交付的正文","sourceIds":["实际所引可读来源ID"]}。自然正文只写在 text 内，不直接输出散文或照抄示例。格式修订按同一可读依据重新核写，不照包拒稿；缺资料或需主持补齐原授权仍可 query 或 coordinate。\n':
          deliveredReplyFormat&&!speechRevision?'返回 proposal 时，attempts 必须存在；没有本轮新尝试才填 attempts:[]，有实际新尝试就逐项保留。只交原完整 JSON，不因修订清空真实尝试。\n':'')+
        (payload.placementEvidence?(openScenePlacement?OPEN_SCENE_PLACEMENT_EVIDENCE_RULE:PLACEMENT_EVIDENCE_RULE)+'\n':'')+
        (payload.informationAccess?LOOKUP_RULING_RULE+(task.phase===undefined&&strictSpeech?'\n'+LOOKUP_DEVICE_RULING_RULE:'')+'\n':'');
      const commonRulingRules=(groundPlayerActions&&task.kind==='adjudicate'?'\n'+RULING_SPEECH_DELIVERY_RULE:'')+
        (strictSpeech&&task.kind==='adjudicate'?'\n'+RULING_SPEAKER_RULE:'')+
        (payload.movement?'\n'+MOVEMENT_RULING_RULE:'');
      const stableRuling=stableRolePrefix&&task.kind==='adjudicate'&&baseRule===ROLE_RULES.adjudicate;
      const core=stableRuling?rule+commonRulingRules:rule;
      // Keep the exact bytes: place invariant rules before task-specific additions only for the full adjudicator.
      const orderedRule=stableRolePrefix&&preamble?core+'\n'+preamble.slice(0,-1):preamble+core;
      const value = await ask(task.kind, receiver, packet,deliveryOnly?SPEECH_REPLY_RULING_RULE+'\n'+COORDINATION_RULE+
        '\n缺职责内资料可返回 {kind:"query",queries:[{question,purpose,version,entityIds?,sourceIds?}]}。\n'+QUERY_RULE:
        orderedRule+(task.phase===REPORT_INSPECTION_PHASE?'\n'+REPORT_INSPECTION_RULING_RULE:'')+
        (payload.dossierDevelopment?'\n'+ENCOUNTER_DEVELOPMENT_RULE:payload.actor?.dossier?
          '\nactor.dossier 是本人已有处事倾向，不是对外已经说过的事实；按适用条件自然表现，不在对白中照念条目。':'')+
        (recipientRepair?'\n'+NPC_SPEECH_RECIPIENT_REPAIR_RULE:
          strictSpeech&&npcActionPhase&&!payload.repair&&payload.proposals.some(row=>row.speech.length)?'\n'+NPC_SPEECH_RECIPIENT_RULE:'')+
        (observerRepair?'\n修订 repair.details.effectIndex：该 observed 声称玩家可见却未列玩家。核实玩家实际亲见才将 repair.details.playerId 列入 observers；若未亲见，保真实观察者并改实际可见性，不凭报错发明观察。提交完整裁决，保其他有据后果、原话与耗时；若授权或前置不成立，沿原 coordinate。':'')+
        (unproposedActorStateRepair?'\n只修同一任务 repair.details 指出的无本人提案 NPC stateChanges：保原 playerScope、玩家已授权移动、实际耗时与其余有据后果。旧可见 NPC 现况仅作有来源的 observed，不重写其 condition/location/意愿；question 提到旁观者不授它新行动权。若确需新 NPC 自主动作，沿原 coordinate 交主持安排本人提案后再裁，不假填 proposal、不把自主行为标 passive。重交完整裁决；宿主不会删状态或采用拒稿。':'')+
        (strictSpeech&&payload.proposals?.some(row=>row.attempts?.length)?'\n'+ATTEMPT_CONTACT_RULING_RULE+'\n'+ATTEMPT_INFORMATION_RESULT_RULE:'')+
        (strictSpeech&&task.playerScope?.kind==='act'?'\n'+SUPPORT_PREREQUISITE_RULING_RULE+'\n'+CONDITIONAL_OBSERVATION_RULING_RULE:'')+
        (payload.candidateWorkWindow?'\n'+CANDIDATE_WORK_WINDOW_RULE:'')+
        (payload.lookupDelivery?'\n'+LOOKUP_DELIVERY_RULE:'')+
        (task.playerScope?'\n'+(strictSpeech&&task.playerScope.kind==='speech'?STRICT_SPEECH_SCOPE_RULING_RULE:PLAYER_SCOPE_RULING_RULE):'')+
        (strictSpeech&&task.phase===undefined&&['act','speech'].includes(task.playerScope?.kind)?'\n'+PLAYER_SPEECH_AUDIBILITY_RULE:'')+
        (strictSpeech&&isSoloPlayerAct(task)?'\n同地零分钟不合写新持续站位／姿态与已送达发言。只观察或说话不回写状态；发言前确须先做的实际操作交回分段，沿已采用落点核听见。':'')+
        (stableRuling?'':commonRulingRules)+
        (payload.actor?.journeyOptions?'\n'+JOURNEY_ACTOR_RULE:'')+
        (payload.proposals?.some(row=>row.attempts?.some(a=>a.journeyTo))?'\n'+JOURNEY_RULING_RULE:'')+
        (payload.locationRoster?'\n'+LOCATION_ROSTER_RULING_RULE:'')+
        (payload.worldSightActors?'\n'+WORLD_SIGHT_RULE:'')+
        (payload.repair?.details?.kind==='world_arrival'?'\n只修实际抵达：stateChanges 只保玩家本人的一次到达，effects 只保与之关联的单条本人可见 observed。不搬动任何非玩家实体；玩家携带的购得批次由原持有账保留。不裁后续听声、查看、发言或取物。':'')+
        (payload.encounterOptions?'\n'+ENCOUNTER_RULING_RULE:'')+
        (payload.encounterOptions?.contacts?'\n'+CONTACT_RULING_RULE:'')+
        (task.phase===ENCOUNTER_PHASE?'\n'+ENCOUNTER_PHASE_RULE:'')+
        (payload.sceneDanger?'\n'+(payload.sceneDanger.source?SCENE_DANGER_RULE:SCENE_DANGER_NO_SOURCE_RULE):'')+
        (dangerEvidenceRepair&&payload.sceneDanger?.source?'\n'+SCENE_DANGER_EVIDENCE_REPAIR_RULE:'')+
        (payload.sceneDangerObservation?'\n'+SCENE_DANGER_OBSERVATION_RULE:'')+
        (strictSpeech&&task.phase==='observe_now'?'\n'+OBSERVATION_TERMS_RULE:'')+
        (payload.retailInspection?'\n'+RETAIL_INSPECTION_RULE:'')+
        (resourcePurchases&&task.kind==='adjudicate'&&task.includePlayerAction?'\n'+PURCHASE_RULING_RULE:'')+
        (resourcePurchases&&task.kind==='narrate'?'\n'+PURCHASE_DELIVERY_RULE:'')+
        (payload.intake?'\n'+CONSUMPTION_RULING_RULE:'')+
        (consumption&&task.kind==='narrate'?'\n'+CONSUMPTION_DELIVERY_RULE:'')+
        (payload.carriedSupplies?'\n'+CARRIED_SUPPLY_DELIVERY_RULE:'')+
        (openScenePlacement?(task.kind==='adjudicate'&&task.includePlayerAction&&task.phase!=='observe_now'?'\n'+OPEN_SCENE_PLACEMENT_RULE:''):
          payload.placement?'\n'+PLACEMENT_RULING_RULE:
          placement&&task.kind==='adjudicate'&&task.includePlayerAction?'\n'+NO_PLACEMENT_RULING_RULE:'')+
        (placement&&task.kind==='narrate'?'\n'+PLACEMENT_DELIVERY_RULE:'')+
        (payload.resourceIdentity?'\n'+RESOURCE_IDENTITY_RULE:
          task.kind==='narrate'&&work.resourcePurchases?.independentObjectIds?'\n'+RESOURCE_IDENTITY_DELIVERY_RULE:'')+
        (task.replyAfterDelivery?'\n'+SPEECH_REPLY_RULING_RULE:'')+
        (scoped&&narrativePacket&&!payload.currentReplies&&!payload.boundedWaitDelivery&&!payload.worldHandoff?.waitStop?'\n'+(immediateView?.rule??(packet.orderedActionEvidence?
          ORDERED_ACTION_NARRATIVE_RULE:NARRATIVE_WORKING_SET_RULE)):'')+
        (payload.npcActionSequence?'\n'+NPC_ACTION_SEQUENCE_RULE:'')+
        (narrativePacket?'\n'+NARRATIVE_SOURCE_TIME_RULE:'')+
        (narrativePacket?'\n'+PLAYER_OFFER_RULE:'')+
        (payload.independentSpeech?'\n'+INDEPENDENT_SPEECH_RULE:'')+
        (task.kind==='narrate'&&strictSpeech&&payload.playerDecisionBoundary?.sourceId?'\n'+NARRATIVE_DECISION_RULE:'')+
        (payload.boundedWaitDelivery?'\n'+BOUNDED_WAIT_DELIVERY_RULE:'')+
        (task.kind==='narrate'&&payload.worldHandoff?(payload.worldHandoff.kind==='arrival'?
          '\nworldHandoff 是实际抵达后亲见的新情况。抵达已完成，引用 sourceIds，同地异状在此刻才看到；不要重演其发生，不替玩家处理此后的行动。':
          payload.worldHandoff.kind==='sight'?'\n'+WORLD_SIGHT_DELIVERY_RULE:
          payload.worldHandoff.kind==='death'?'\nworldHandoff 是已发生的本世终点。只写可感知的意识中断，不预写下一世，不把内部期限作为知情。':
          payload.worldHandoff.kind?'\nworldHandoff 是程序已核的当前中断。只写 sourceIds 中玩家有权看到的新情况，原步骤未完成，到此交还决定，不替玩家继续行动。':
          '\n'+CLOCK_DELIVERY_RULE+(payload.worldHandoff.waitStop?'\n'+CLOCK_UNSEEN_STOP_RULE:'')):'')+
        (narrativePacket&&!immediateView&&!payload.currentReplies&&!task.revisionOf?'\n'+NARRATIVE_LENGTH_GUIDANCE:'')+
        (payload.currentReplies&&!replyDraftFormat?'\n'+NARRATIVE_CURRENT_REPLY_RULE:'')+
        (scoped&&observationView?'\n'+(scoped.deliveredReply?DELIVERED_REPLY_RULE:OBSERVATION_REPORT_RULE):'')+
        (payload.priorRulings?'\n'+RULING_CONTINUITY_RULE:'')+(payload.priorTimingRulings?'\n'+RULING_TIMING_CONTINUITY_RULE:''),
        {replies:deliveredReplyFormat||scoped?.deliveredReply?.sceneEvidence||replyDraftFormat?handoffReplies:narrativeDraftFormat?draftReplies:reportReplies});
return {value,scoped,packet};
}

export function acceptActorResult({
  validateProposal, work, workPrograms, materials, dossierCandidates, observationReports, task, value,
  payload, receiver, speechRevision, priorProposal, scoped, packet, handoffReplies, acceptanceErrors
}) {

        const proposal=speechRevision?(speechRevision.observation?reviseObservationReport(value,priorProposal,speechRevision):
          reviseNearbySpeech(value,priorProposal,speechRevision.speechIndex)):value;
        const actorContext=payload.actor;
        if(payload.dossierDevelopment&&proposal&&Object.hasOwn(proposal,'dossierElementId')){
          const {dossierElementId,...answer}=proposal;
          task.result=validateProposal(answer,work,actorContext,workPrograms,materials);
          dossierCandidates.set(task.id,prepareEncounterDevelopment(payload.dossierDevelopment,dossierElementId,task.result,work.play.playerEntityId));
        }else task.result=validateProposal(proposal,work,actorContext,workPrograms,materials);
        try { materials.validateBeliefs(task.actorId,task.result.beliefs??[]); }
        catch (error) { dossierCandidates.delete(task.id); if (error.code === 'SOURCE_UNAVAILABLE') acceptanceErrors.beliefSourceError = error; throw error; }
        if(scoped?.deliveredReply?.sceneEvidence&&!dossierCandidates.has(task.id)){
          const {sourceId,sceneEvidence,lastPhysicalSnapshot}=scoped.deliveredReply;
          const priorBasis=speechRevision?.sceneReply?observationReports.get(speechRevision.priorTaskId):undefined;
          observationReports.set(task.id,{kind:'delivered_reply_scene',deliverySourceId:sourceId,sceneEvidence,
            ...(lastPhysicalSnapshot?{lastPhysicalSnapshot}:{}),sourceIds:[...new Set([...(priorBasis?.sourceIds??[]),
              ...packet.actor.materials.map(row=>row.id),...packet.sources.map(row=>row.id),
              ...handoffReplies.flatMap(reply=>reply.result.items.map(row=>row.id))])]});
        }
      
}

export function acceptRulingResult({
  offsiteCrossings, resourceOrders, encounterOrders, lookupOrders, journeyOrders, sceneOrders,
  needsAdoptionReview, work, materials, validateRuling, groundPlayerActions, strictSpeech,
  worldSightEnabled, movementOrigins, validateSameLocationSpeechState, tasks, settleCoordination,
  input, worldNodes, offsiteRouteCrossing, journeys, arrivalObservations, waitLimits, applied,
  requireGroundedSpeech, trace, event, task, value, payload, receiver, npcActionPhase
}) {

        offsiteCrossings.delete(task.id);
        resourceOrders.delete(task.id);
        encounterOrders.delete(task.id);
        lookupOrders.delete(task.id);
        journeyOrders.delete(task.id);
        sceneOrders.delete(task.id);
        if(value.scene!==undefined&&task.playerScope?.kind==='wait'&&!needsAdoptionReview(task))
          fail('SCENE_INVALID','玩家等待中的场景发现须来自实际工作人物本轮有效尝试，不能只凭派工或拒绝答话生成');
                const scene=prepareScene(work,materials.state,task,value,'SCENE_INVALID',task.proposalTaskIds.map(id=>tasks.get(id)));
        if(scene)sceneSupplyReceipts(value,scene.supplies);
        const rulingWork=scene?.work??work;
        task.result = validateRuling(value, rulingWork, groundPlayerActions, strictSpeech, worldSightEnabled, task);
        if(scene){
          sceneOrders.set(task.id,scene);
          movementOrigins.set(task.id,movementView(rulingWork,materials.state.actors,task.actingEntityIds));
        }
        validateSameLocationSpeechState(task,task.result);
        const journey=prepareJourney(work,materials.state,task,task.result,tasks.get(task.proposalTaskIds[0]));
        if(journey)journeyOrders.set(task.id,journey);
        if(task.phase===ENCOUNTER_PHASE&&payload.encounterOptions?.contacts&&task.result.stateChanges.some(change=>
          change.entityId===work.play.playerEntityId&&(change.locationId!==undefined||change.condition!==undefined)))
          return settleCoordination(task,{kind:'coordinate',reasonCode:'scope_change',
            question:'相遇候选含尚未采用的玩家站位变化。先用普通 act 裁原话已授权的实际移动并单独采用；不换地点 ID 也写站位 condition。之后才按新位置核可接触，不删状态而沿用已移动的描述。',
            entityIds:[work.play.playerEntityId,materials.state.locationId],sourceIds:[]},receiver,{reason:'encounter_requires_adopted_approach'},'program');
        const lookup=prepareLookup(work,materials.state,task,task.result,input);
        if(lookup)lookupOrders.set(task.id,lookup);
        if(task.phase===ENCOUNTER_PHASE&&task.result.encounter===undefined)
          validateEncounterFailure(task.result,work.play.playerEntityId);
        checkResourceObjectIdentity(work,materials.state,task,task.result);
        if(task.result.encounter!==undefined){
          const candidate=prepareEncounter(work,materials.state,task,task.result);
          encounterOrders.set(task.id,candidate);
          task.result.outcome='实际接触了一位现场的人物';
          task.result.rationale='按当前地点、已授权接触及本世在场规则登记；不代表对方已有回应。';
          const returning=materials.state.encounterBook.some(row=>row.id===candidate.id);
          task.result.effects.push({text:candidate.contactId?task.result.encounter.observation:
            returning?'你认出眼前是先前见过的那个人。':'你在这里遇见了一个人。',channel:'observed',
            readerVisible:true,entityIds:[work.play.playerEntityId,candidate.locationId,candidate.id],observers:[work.play.playerEntityId,candidate.id]});
        }else if(task.result.handoff!==undefined)
          resourceOrders.set(task.id,prepareHandoff(work,materials.state,task,task.result,input.text,task.proposalTaskIds.map(id=>tasks.get(id))));
        else if(task.result.consume!==undefined)
          resourceOrders.set(task.id,prepareConsumption(work,materials.state,task,task.result,input.text));
        else if(task.result.transfer!==undefined)
          resourceOrders.set(task.id,preparePlacement(work,materials.state,task,task.result,input.text));
        else if(task.result.purchase!==undefined)
          resourceOrders.set(task.id,preparePurchase(work,materials.state,task,task.result,input.text));
        const danger=prepareSceneDanger(work,materials.state,task,task.result);
        if(worldNodes){
          const end=danger?.at??(task.baseTime+task.result.advanceMinutes);
          if(offsiteRouteCrossing(materials.state,task,materials.state.time,end,danger))offsiteCrossings.add(task.id);
          else checkWorldClock(work,materials.state,task.baseTime,{advanceMinutes:end-task.baseTime});
        }
        if(payload.movement||scene?.routes.length)movementChanges(rulingWork,materials.state.actors,task,task.result,
          scene?movementOrigins.get(task.id):payload.movement);
        if(journeys&&!journey&&task.result.stateChanges.some(change=>change.locationId!==undefined&&payload.proposals.some(
          proposal=>proposal.actorId===change.entityId&&proposal.attempts.some(attempt=>attempt.journeyTo))))
          fail('RULING_INVALID','本人选择的离屏行程必须用出发回执承接，不能直接写到达');
        if(arrivalObservations){
          const playerId=work.play.playerEntityId;
          const arrival=task.result.stateChanges.find(change=>change.entityId===playerId&&change.locationId!==undefined&&
            change.locationId!==materials.state.locationId);
          if(arrival&&arrivalWorldObservations(work,materials.state,arrival.locationId).length)
            assertArrivalRuling(task,arrival,playerId,'RULING_INVALID');
        }
        validateObservationRuling(task,task.result,work.play.playerEntityId);
        prepareWorldSight(work,materials.state,task,task.result);
        if(task.phase===REPORT_INSPECTION_PHASE)validateReportInspectionRuling(task,task.result,payload.proposals);
        validateSpeechScopeResult(task,task.result,work.play.playerEntityId,{strict:strictSpeech});
        if(waitLimits.length&&task.playerScope?.kind==='wait')
          validateExplicitWaitLimit(task,task.result,{input,limits:waitLimits,prior:[...applied].map(id=>tasks.get(id))});
        const playerId = work.play.playerEntityId;
        if (requireGroundedSpeech && (!task.includePlayerAction || !task.actingEntityIds.includes(playerId)) &&
          task.result.effects.some(effect => effect.channel === 'told' && effect.speakerId === playerId)) {
          fail('RULING_INVALID', '现有任务没有玩家行动授权，不能发表玩家的新发言');
        }
        if (strictSpeech) validateMixedPlayerDelivery(task,task.result,{input,playerId});
        if (groundPlayerActions) validateRulingCommunications(task.result,{work,materials,task,payload,input,tasks});
        for (const [stateChangeIndex,change] of task.result.stateChanges.entries()) if (rulingWork.entities.find(entity=>entity.id===change.entityId).kind==='person' && change.entityId !== work.play.playerEntityId) {
          if (change.passive === true) {
            if (!task.actingEntityIds.some(id => id !== change.entityId)) fail('PASSIVE_CAUSE_INVALID','被动物理后果缺少另外的实际行动者');
          } else {
            const proposal = payload.proposals.find(row => row.actorId === change.entityId);
            if (!task.actingEntityIds.includes(change.entityId) || !proposal?.attempts.length) {
              const code='ACTOR_PROPOSAL_REQUIRED',message='不能把NPC自主工作写成未提出的已发生状态';
              const scope=task.playerScope;
              if(groundPlayerActions&&requireGroundedSpeech&&scope?.kind==='wait'&&scope.untilQuote&&
                task.actingEntityIds.length===1&&task.actingEntityIds[0]===playerId&&work.characters.some(row=>row.id===change.entityId)){
                return settleCoordination(task,{kind:'coordinate',reasonCode:'actor_proposal_required',
                  question:`候选把 ${change.entityId} 无本人提案的动作写成已发生。核它是否确为原等待终点「${scope.untilQuote}」所需；若需要，先由本人决定当前尝试。原结果未采用，已获授权的等待保留。`,
                  entityIds:[change.entityId],sourceIds:[]},receiver,{code,message});
              }
              fail(code,message,{kind:'unproposed_actor_state',taskId:task.id,entityId:change.entityId,
                stateChangeIndex,...(change.effectIndex===undefined?{}:{effectIndex:change.effectIndex})});
            }
          }
        }
        for (const id of task.result.completedScheduleIds) {
          const schedule = work.schedule.find(row => row.id === id);
          if (!task.actingEntityIds.includes(schedule.actorId) || !payload.proposals.some(row => row.actorId === schedule.actorId && row.attempts.length)) fail('ACTOR_PROPOSAL_REQUIRED','到期离屏活动仍须本人当前行动尝试');
        }
        for (const [effectIndex,effect] of task.result.effects.entries()) if (effect.channel === 'told' && effect.speakerId !== work.play.playerEntityId) {
          const proposal = payload.proposals.find(row => row.actorId === effect.speakerId);
          const matching=proposal?.speech.filter(speech=>speech.text===effect.text)??[];
          const alreadySpoken=payload.publishedSpeechTaskIds.some(id=>tasks.get(id).actorId===effect.speakerId);
          if (!matching.some(speech=>effect.observers.every(id=>speech.recipients.includes(id)))) {
            const details=strictSpeech&&npcActionPhase&&!alreadySpoken&&!effect.delivery&&matching.length===1?{
              kind:'npc_speech_recipients',effectIndex,speakerId:effect.speakerId,proposedRecipients:matching[0].recipients,
              extraRecipients:effect.observers.filter(id=>!matching[0].recipients.includes(id)),
            }:undefined;
            fail('NPC_SPEECH_UNPROPOSED', '裁决不能创造或改写NPC自己的台词与受众',details);
          }
          if(alreadySpoken)
            fail('RULING_INVALID','本任务人物台词已发表，不能再复制为同一句新told后果');
        }
        for(let effectIndex=0;effectIndex<value.effects.length;effectIndex++)if(value.effects[effectIndex].channel!==task.result.effects[effectIndex].channel){
          const normalization={taskId:task.id,effectIndex,from:value.effects[effectIndex].channel,to:task.result.effects[effectIndex].channel};
          trace.normalizations.push(normalization);event('cooperative.normalized',normalization);
        }
      
}

export function acceptNarrativeResult({ materials, worldHandoffState, strictSpeech, event, task, value, payload, receiver, patchSpans, acceptanceErrors }) {

        const narrative = expandNarrativePatch(value,payload.priorText,patchSpans);
        keys(narrative, ['kind','text','sourceIds'], 'narrative');
        if (narrative.kind !== 'narrative') fail('NARRATIVE_INVALID', '叙事结果类型错误');
        text(narrative.text, 'narrative.text');
        try { materials.requireSources(receiver, narrative.sourceIds); }
        catch(error){if(error.code==='SOURCE_UNAVAILABLE')acceptanceErrors.narrativeSourceError=error;throw error;}
        if(worldHandoffState.current?.sourceIds.some(id=>!narrative.sourceIds.includes(id)))
          fail('NARRATIVE_INVALID',worldHandoffState.current.kind==='arrival'?'正文须引用真实抵达与本次现场新观察':
            worldHandoffState.current.kind==='sight'?'正文须引用实际观察与本次已发表的目击':'正文须引用本次实际可见的时钟变化后果，不把未完成写成成功');
        if(strictSpeech)assertNarrativeDecisionCitation(payload.playerDecisionBoundary,narrative);
        task.result = copy(narrative);
        if(value.kind==='narrative_patch')event('cooperative.narrative.patch_applied',{taskId:task.id,revisionOf:task.revisionOf});
      
}
export { buildActorPayload, prepareRulingTiming, buildNarrativePayload, buildRulingPayload } from "./engine/task-role-payload.mjs";

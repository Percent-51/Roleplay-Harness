// 通用主持职责：保原预检、错误与返工合同，不装载具体作品数据。
import { copy } from '../protocol.mjs';
import { phaseInstructions } from '../host-phase-context.mjs';
import { deliveryFrontier } from '../delivery-frontier.mjs';
import { speechRepairAlternatives, SPEECH_REPAIR_ALTERNATIVES_RULE } from '../actor-causality.mjs';
import { narrativeRevisionRepairTarget, NARRATIVE_REVIEW_INSTRUCTIONS } from '../host-narrative-review.mjs';
import { PLAYER_SCOPE_HOST_RULE } from '../player-scope.mjs';
import { NEARBY_REPLY_RULE } from '../delivery-command.mjs';
import { MIXED_DECISION_CLOSURE_RULE, MIXED_ADOPTION_INSTRUCTIONS } from '../host-adoption-phase.mjs';
import { adoptionTargetsInstructions } from '../host-adoption-view.mjs';
import { DELIVERY_EFFECTS_REPAIR_RULE } from '../closure-delivery.mjs';
import { INTERRUPTED_REPLY_RULE } from '../interrupted-reply.mjs';
import { HOST_RESULT_RULES, CORRECTIONS } from '../collaboration-rules.mjs';

export function describeHostRepair({
  speechReplyPlan, callFailures, error, repairAttempt, strictSpeech, tasks, callCount, limits, repair,
  reviewErrors, groundPlayerActions, plan, turnReviewState, revisionTarget, hostPayload, hostDecision,
  revisionRepairCause, currentWork, mixedAdoption, nearbyReplyFrontier, decisionClosure, materials,
  rejectedTexts, rejectedQueries, event
}) {

        if(speechReplyPlan||callFailures.has(error))throw error; // 只有实主持消息才进入模型修订。
        const narrativePublication=error.code==='PUBLICATION_INVALID'&&error.details?.kind==='narrative_publication';
        const actorPublication=error.code==='PUBLICATION_INVALID'&&error.details?.kind==='actor_publication_shape';
        const rulingPublication=error.code==='PUBLICATION_INVALID'&&error.details?.kind==='ruling_publication_index';
        const narrativeReference=error.code==='SOURCE_UNAVAILABLE'&&repairAttempt.narrativeReferenceDetails!==undefined;
        const unknownReference=error.code==='SOURCE_UNAVAILABLE'&&error.details?.kind==='unknown_source_reference';
        const finishMutation=error.code==='FINISH_INVALID'&&repairAttempt.finishMutationDetails!==undefined;
        const finishTarget=error.code==='FINISH_INVALID'&&repairAttempt.finishTargetDetails!==undefined;
        const reviewSources=error.code==='REVIEW_INVALID'&&error.details?.kind==='review_source_set';
        const openingActorProposal=strictSpeech&&!tasks.size&&error.code==='ACTOR_PROPOSAL_REQUIRED'&&callCount()<limits.maxCalls;
        if(repair>=(limits.maxRepairs??1)||error.code==='MODEL_JSON_INVALID'&&callCount()>=limits.maxCalls||!(['MODEL_JSON_INVALID','MESSAGE_INVALID','PLAN_INVALID','TASK_INVALID','TASK_ID_DUPLICATE','DEPENDENCY_INVALID','DEPENDENCY_CYCLE','PUBLICATION_DUPLICATE','REVISION_INVALID','REQUEST_REVIEW_INVALID','PLAYER_TIME_WINDOW_EXCEEDED','PLAYER_DECISION_REQUIRED','PLAYER_SCOPE_INVALID','PLAYER_SPEECH_INVALID','RULING_REVIEW_REQUIRED','RULING_REVIEW_INVALID','SPEECH_DELIVERY_REQUIRED','ACTOR_REINFERENCE_UNCHANGED'].includes(error.code)||narrativePublication||actorPublication||rulingPublication||narrativeReference||unknownReference||finishMutation||finishTarget||reviewSources||openingActorProposal))throw error;
        if(error.code==='MESSAGE_INVALID'&&error.details?.kind==='unknown_field'&&error.details.where==='plan'&&error.details.field==='resourceEvidence')
          error.details={...error.details,expectedPath:'adoptionReviews[].effects[].resourceEvidence',itemFields:['name','sourceId','quote']};
        const originalDetails=error.details??repairAttempt.narrativeReferenceDetails??repairAttempt.finishMutationDetails??repairAttempt.finishTargetDetails??reviewErrors.get(error);
        const details=originalDetails?.kind==='delivery_frontier'?{...originalDetails,
          registeredDeliveryTaskIds:deliveryFrontier(tasks.values()).map(row=>row.taskId),
          rejectedNewTaskIds:(repairAttempt.plan?.tasks??[]).filter(row=>!tasks.has(row.id)).map(row=>row.id)}:originalDetails;
        const unpublishedSpeechAlternatives=groundPlayerActions&&error.code==='SPEECH_DELIVERY_REQUIRED'
          ? speechRepairAlternatives(details,repairAttempt.plan,tasks,turnReviewState.adoption) : undefined;
        const repairTarget=revisionTarget??narrativeRevisionRepairTarget(hostPayload.narrativeReview,hostDecision,error);
        if(repairTarget)revisionRepairCause??=error;
        hostPayload.instructions=phaseInstructions(HOST_RESULT_RULES,currentWork,{repair:true,includeAdoptionFormat:hostPayload.adoptionReviewTaskIds.length>0});
        if(groundPlayerActions&&!mixedAdoption)hostPayload.instructions+='\n'+PLAYER_SCOPE_HOST_RULE;
        if(nearbyReplyFrontier)hostPayload.instructions=NEARBY_REPLY_RULE+'\n'+hostPayload.instructions;
        if(mixedAdoption)hostPayload.instructions=(decisionClosure?MIXED_DECISION_CLOSURE_RULE:MIXED_ADOPTION_INSTRUCTIONS)+'\n'+hostPayload.instructions;
        if(details?.reason==='incomplete_coverage')hostPayload.instructions='requestQuote 的逐字范围必须覆盖原 input.text 与 communications.text 每个非空白字符，逗号、句号、引号及条件连接词也须纳入，不能只列去掉标点的语义分句。保原实际来源与未执行部分；按完整原话核一项或逐字相邻片段核多项，不自动把完整原话判 handled。只修被拒核对及原必要任务，不重裁已 resolved 结果。\n'+hostPayload.instructions;
        if(details?.reason==='missing_review')hostPayload.instructions='本次 finish 前须附 requestReview，用实际已发表证据核完整原话。\n'+hostPayload.instructions;
        if(hostPayload.adoptionReviewTargets)hostPayload.instructions=adoptionTargetsInstructions(materials.version)+'\n'+hostPayload.instructions;
        if(details?.kind==='delivery_effects_unpublished')hostPayload.instructions=DELIVERY_EFFECTS_REPAIR_RULE+'\n'+hostPayload.instructions;
        if(details?.kind==='ruling_speech_duplicate')hostPayload.instructions='repair.details指出同一本人台词被多次分给同一听众，整个被拒计划未生效。已采用裁决的待发后果仍须实际投递；未采用的重叠裁决应明确取代，若有独立行动则只重裁未被采用的部分。不自动删台词或反复让本人重说。\n'+hostPayload.instructions;
        if(details?.kind==='supersede_target')hostPayload.instructions='被拒计划尚未发表或取代任何任务。只用 repair.details.availableTaskIds 中确需取代的目标；nextTaskId 仅用于新增。按实际对象重交完整计划。\n'+hostPayload.instructions;
        if(error.code==='TASK_ID_DUPLICATE')hostPayload.instructions='只修被拒的增量计划；payload.tasks 中已有 task/result/status/playerScope 保持，只在依赖、来源或 publish 中引用，不重复放入 tasks，不改 ID 重裁已 resolved 候选。新任务用 nextTaskId；review 仅检查人物影响，requestReview 才核完整原请求。尚未发表 t1 或旧 setting 不能证明本轮发生。\n'+hostPayload.instructions;
        if(details?.kind==='delivery_frontier')hostPayload.instructions='整个被拒增量尚未新增、发表或取代。registeredDeliveryTaskIds 是当前已登记交付任务，只有确需回到必要工作时才按原门显式 supersede；rejectedNewTaskIds 尚未登记，重交时省略，不可 supersede。保已有 tasks/result/status/playerScope 和合法候选，不重复登记或重裁；必要 NPC 工作与 closeTurn 分步，新任务用 nextTaskId。\n'+hostPayload.instructions;
        if(error.code==='REQUEST_REVIEW_INVALID'&&details?.kind==='request_review'&&details.reason==='evidence_source'&&
          Array.isArray(details.allowedSourceIds)&&details.allowedSourceIds.length===0&&
          repairAttempt.plan?.publish?.some(row=>tasks.get(row.taskId)?.status==='resolved'))
          hostPayload.instructions='本轮尚无可核对的已发表材料，被拒 plan 没有发生副作用。保已有任务、原 scope 与 resolved 候选，不重新登记或重裁。先按原发表门处理候选；requestReview 可省略，填写时用完整原话 pending 且 evidence:[]。下一主持调用才用本 request 实际新材料 ID 与逐字原文核对；t1、旧 setting 或同 plan 未发表结果不能作发生证据。不能自动发表或把未知送达预签 handled。\n'+hostPayload.instructions;
        if(details?.kind==='finish_target')hostPayload.instructions='被拒 plan 未生效。finish 只能独立接受 acceptableNarrativeTaskIds 中实际已登记、resolved 且 version 等于当前材料版本的 narrate，accepted 必须 true。nextTaskId 不是结果，同 plan 新建正文、未知/待完/过期/非正文目标均不可 finish；有必要工作先保原任务和 scope 完成，真实正文产生后下一主持再核原请求并独立接受。不自动建正文或增预算。\n'+hostPayload.instructions;
        if(details?.kind==='unknown_publication_task')hostPayload.instructions='被拒计划没有发表。publish.taskId 必须引用本轮已完成的任务，不是人物、材料或同一步才新增的任务。没有结果时先派适当任务；有结果再按原发表门核对。重交完整计划。\n'+hostPayload.instructions;
        if(unpublishedSpeechAlternatives)hostPayload.instructions=SPEECH_REPAIR_ALTERNATIVES_RULE+'\n'+hostPayload.instructions;
        if(hostPayload.interruptedReplies)hostPayload.instructions=INTERRUPTED_REPLY_RULE+'\n'+hostPayload.instructions;
        if(repairTarget)hostPayload.instructions=NARRATIVE_REVIEW_INSTRUCTIONS+'\n保留替换目标，只修提交结构，不接受原正文。';
        if(!repairTarget)hostPayload.instructions+= "\n本次仍重交完整普通增量对象：{\"kind\":\"plan\",\"tasks\":[],\"publish\":[],\"supersede\":[]}，三个数组即使空也显式给。保已登记task/result/status/scope，仅修被拒增量，不改号重裁已resolved结果。原请求确可交付却尚无真实正文时，由你按现有条件选择原deliver命令或narrate链；不能引用虚构正文finish、自动略过未完工作或预签handled。先真实发表，下一调用才以本request原始材料核requestReview；原专门repair与权限门仍生效。";
        hostPayload.repair={code:error.code,message:error.message,...(details?{details:copy(details)}:{}),
          ...(unpublishedSpeechAlternatives?{unpublishedSpeechAlternatives}:{}),
          ...(repairTarget?{revisionTaskId:repairTarget}:{}),
          ...(repairTarget?{}:error.code === 'MODEL_JSON_INVALID' ? {rejectedText:rejectedTexts.get(error)} : {rejectedOutput:copy(rejectedQueries.get(error)??hostDecision)}),
          allowedCorrections:copy(CORRECTIONS),remaining:(limits.maxRepairs??1)-repair};
        event('cooperative.repair.requested',{kind:'host',code:error.code});
      
return { revisionRepairCause };
}

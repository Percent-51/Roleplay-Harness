// 通用引擎职责模块；不装载具体作品数据，保原调用合同。
import { isDeepStrictEqual } from 'node:util';
import { copy, fail, keys, list, ids } from '../protocol.mjs';

export function applyHostPlan({
  plan, supersededTasks, tasks, materials, trace, event, publishBatch, publish, nextRulingSpeechBases,
  turnReviewState, work, playerSpeechDelivered, invalidateActor, addTasks, observationReactions,
  observationReactionWaits, closesAfterDecision, speechReplyPlan, nearbyDeclaration, nearbyReplyWaits,
  speechCorrections, reportRevision, nextRequestReview
}) {
keys(plan, ['kind','tasks','publish','supersede','review','adoptionReviews','requestReview','convey','finish'], 'plan');
    if (plan.kind !== 'plan') fail('PLAN_INVALID', '主持须返回增量计划');
    for (const task of supersededTasks) task.status = 'superseded';
    for (const row of list(plan.review ?? [], 'plan.review')) {
      keys(row,['taskId','sourceIds','decision','reasonCode'],'review');
      const task=tasks.get(row.taskId);
      if (!task || task.kind!=='actor' || task.status!=='awaiting_review' || row.decision!=='unchanged' || row.reasonCode!=='no_action_change') fail('REVIEW_INVALID','只能明确审核等待检查的人物提案');
      ids(row.sourceIds,'review.sourceIds');
      materials.requireSources({role:'actor',actorId:task.actorId},row.sourceIds);
      if (row.sourceIds.length!==task.pendingSpeechIds.length || row.sourceIds.some(id=>!task.pendingSpeechIds.includes(id))) fail('REVIEW_INVALID','影响检查须覆盖且仅使用本人待检查台词');
      trace.reviews.push({...copy(row),actorId:task.actorId,version:materials.version});
      task.status='resolved'; task.pendingSpeechIds=[];
      event('cooperative.review.unchanged',{taskId:task.id});
    }
    // 同一增量中已选择的独立台词/后果先共同投递，再使受新观察影响的旧推演过期。
    // 不允许第一条投递在同一批中偷偷阻止第二个已经选择的实际发言。
    publishBatch(() => {
      for (const publication of list(plan.publish, 'plan.publish')) publish(publication);
      if(nextRulingSpeechBases&&plan.publish.length)turnReviewState.speechBases=nextRulingSpeechBases;
      if(plan.convey){
        const playerId=work.play.playerEntityId;
        const record=materials.add({kind:'told',text:plan.convey.quote,entityIds:[playerId],
          sourceIds:[],knownBy:[playerId,...plan.convey.recipients.map(row=>row.actorId)],
          public:false,readerVisible:true,speakerId:playerId});
        for(const row of plan.convey.recipients){
          playerSpeechDelivered.add(row.actorId);
          (trace.playerCommunications??=[]).push({...copy(row),quote:plan.convey.quote,sourceId:record.id});
          invalidateActor(row.actorId,record.id,playerId,'told');
        }
      }
    });
    addTasks(plan.tasks);
    for(const [reaction,source] of observationReactions)observationReactionWaits.set(reaction,source);
    if(closesAfterDecision)turnReviewState.required=true;
    if(speechReplyPlan){
      const continuation={taskId:plan.publish[0].taskId,actorTaskId:plan.tasks[0].id,actorId:plan.tasks[0].actorId};
      (trace.speechReplyContinuations??=[]).push(continuation);
      event('cooperative.speech_reply.continued',continuation);
    }
    if(nearbyDeclaration){
      nearbyReplyWaits.set(nearbyDeclaration.narrativeTaskId,nearbyDeclaration.actorTaskId);
      if(nearbyDeclaration.correction)speechCorrections.set(nearbyDeclaration.actorTaskId,nearbyDeclaration.correction);
    }
    if(reportRevision)speechCorrections.set(reportRevision.taskId,reportRevision.correction);
    const requestReviewProgress = nextRequestReview !== undefined && !isDeepStrictEqual(turnReviewState.request, nextRequestReview);
    if(nextRequestReview){turnReviewState.request=nextRequestReview;trace.requestReviews.push(copy(turnReviewState.request));}
    return { requestReviewProgress };

}

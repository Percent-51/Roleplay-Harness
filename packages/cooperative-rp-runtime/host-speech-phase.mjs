// 与原任务图共享同一现场；只缩小这一步的决策说明，不裁剪材料或代判影响。
export function isSpeechReviewPhase(payload) {
  const { speechReviewQueue: queue, tasks, currentWork: current, handoffState: handoff } = payload;
  if (payload.repair || !Array.isArray(queue) || !queue.length || queue.length > 2 || !Array.isArray(tasks) ||
    !current || !Array.isArray(current.actorProposalTaskIds) || ['unpublishedSpeechTaskIds', 'unadoptedRulingIds', 'narrativeTaskIds'].some(key => current[key]?.length !== 0) ||
    handoff?.incompleteAdoptedRulings?.length !== 0 || handoff.conflictingActors?.length !== 0 || !Array.isArray(handoff.unresolvedTaskIds)) return false;
  const byId = new Map(tasks.map(task => [task.id, task]));
  // 另一本人已发表的有效提案是既有现场，不是本次台词核对之外的在途决定。
  if (current.actorProposalTaskIds.some(id => byId.get(id)?.kind !== 'actor' || byId.get(id)?.status !== 'resolved' ||
    !payload.publicationLedger?.includes(`${id}:speech`))) return false;
  const pending = new Set(queue.map(row => row.taskId));
  if (pending.size !== queue.length || queue.some(row => !row.pendingSpeechIds?.length ||
    byId.get(row.taskId)?.kind !== 'actor' || byId.get(row.taskId)?.actorId !== row.actorId || byId.get(row.taskId)?.status !== 'awaiting_review' ||
    !handoff.unresolvedTaskIds.includes(row.taskId))) return false;
  function blockedByReview(id, path = new Set()) {
    if (pending.has(id)) return true;
    if (path.has(id)) return false;
    const task = byId.get(id);
    if (task?.status !== 'waiting' || !task.dependencies?.length) return false;
    const unresolved = task.dependencies.filter(id => byId.get(id)?.status !== 'resolved');
    return unresolved.length > 0 && unresolved.every(id => blockedByReview(id, new Set([...path, task.id])));
  }
  return handoff.unresolvedTaskIds.every(id => blockedByReview(id));
}

export const SPEECH_REVIEW_RULE = `你是唯一主持，本次只核已经收到的新台词对现有人物提案的影响，不预写后续执行。独立判断，不能替本人答应；尚未完成的原等待仍保原授权，未到新风险不问玩家重选。
返回JSON plan：{kind:"plan",tasks:[],publish:[],supersede:[],review?:[]}。资料不足可返回原query，version取payload.version，sourceIds用实际资料ID。不要自由说明或复抄整个现场。
对speechReviewQueue逐项比较tasks中该人物原result的speech/attempts/条件和pendingSpeechIds对应的真实材料。若新话没有改变意愿、行动范围或条件，给review:[{taskId,sourceIds:全部pendingSpeechIds,decision:"unchanged",reasonCode:"no_action_change"}]。不要把收到授权自动等同无影响，须自己比较。
若有实质变化，supersede本人旧任务及依赖它且尚未执行的下游，建立该人物react任务：{id:payload.nextTaskId,kind:"actor",actorId:真实人物ID,mode:"react",dependencies:[],sourceIds:[]}，由本人按实际知情接续，不替其决定新attempt。不需要替已发生历史补做。不要在这一核对里新建世界裁决、叙事、完成等待或发表已说台词。核对后原waiting依赖由原任务图接续，主持下一阶段仍可按原完整input组织后段。`;
export const SPEECH_REVIEW_INSTRUCTIONS = '当前只有新台词影响核对阻挡既有依赖接续；请按岗位说明完成这一步，不同时规划尚未发生的整趟去程、检查和返场。完整原input、任务、来源和人物独立意愿仍保持。';

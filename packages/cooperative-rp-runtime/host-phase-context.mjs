const ADOPTION_FORMAT=['关键资源核对：','adoptionReviewTaskIds列'];

export function requestCheckpoint({ tasks, handoff, currentWork, startTime, time, version, review, visible, requestId, hasAdoptedPlayerAction = false }) {
  const publicResultSourceIds = visible.filter(row => row.id.startsWith(`${requestId}:material:`) &&
    ['event', 'told', 'state'].includes(row.kind)).map(row => row.id);
  if ((time <= startTime && !(hasAdoptedPlayerAction && publicResultSourceIds.length)) ||
    handoff.incompleteAdoptedRulings.length || handoff.conflictingActors.length) return undefined;
  const byId = new Map([...tasks].map(task => [task.id, task]));
  if (handoff.unresolvedTaskIds.some(id => byId.get(id)?.kind !== 'narrate')) return undefined;
  return { version, reviewState: !review ? 'missing' : review.version !== version ? 'stale' :
    review.items.some(row => row.status === 'pending') ? 'pending' : 'reviewed',
    publicResultSourceIds,
    unpublishedSpeechTaskIds: [...currentWork.unpublishedSpeechTaskIds] };
}

export const REQUEST_CHECKPOINT_RULE = 'requestCheckpoint是玩家阶段实际采用后、无非叙事机械阻断的原请求检查点，阶段可能零分钟，不是完成判定。先逐段对照完整input和已发生证据，在本plan用原requestReview核仍pending、已handled或具体新条件blocked，再决定tasks。若原等待条件已兑现且问答已有结果，先发表unpublishedSpeechTaskIds中的必要本人报告，再沿原narrate/独立验读交回；新attempt、NPC相互邀请及未采用候选不自动成为原请求的新后段，不为排空它们再开一批。若原已授权的等待/共同动作仍确未发生，继续该部分，不把检查点当提前结束许可。仅发言被听见不能证明同句等待已兑现。证据只用publicResultSourceIds中原文；本plan刚发表报告尚不能作本次核对证据，沿下一次原调用更新，不预签。';

export function isWorldSightDelivery(payload,{tasks,applied,playerId}) {
  const {worldHandoff:sight,requestCheckpoint:checkpoint,currentWork,handoffState:handoff,playerDecisionBoundary:boundary}=payload;
  if(sight?.kind!=='sight'||sight.at!==payload.time||payload.input.communications.length||payload.repair||
    payload.narrativeReview||checkpoint?.reviewState!=='missing'||checkpoint.unpublishedSpeechTaskIds.length||
    !sight.sourceIds.every(id=>checkpoint.publicResultSourceIds.includes(id))||
    (boundary&&(boundary.taskId!==sight.taskId||!checkpoint.publicResultSourceIds.includes(boundary.sourceId)))||
    handoff.unresolvedTaskIds.length||handoff.incompleteAdoptedRulings.length||handoff.conflictingActors.length||
    Object.values(currentWork).some(ids=>ids.length)||applied.size!==1||!applied.has(sight.taskId))return false;
  const task=tasks.get(sight.taskId);
  return task?.phase==='observe_now'&&task.actingEntityIds[0]===playerId&&
    [...tasks.values()].every(row=>row.id===task.id||row.status==='superseded');
}

export const WORLD_SIGHT_CHECKPOINT_RULE = `你是主持。原地观察和此次认出主体已经采用，不能重裁或再发表。用完整 input 和本轮已发表的材料核实际结果。worldHandoff.sourceIds 分别支持眼前实际观察和认出的变化；分清此刻所见和早前经过，不补距、站位、动作、伤势或未见细节。若已有 playerDecisionBoundary，交出其实际新条件与选择，不代玩家行动。
用 {"kind":"deliver","publish":[],"supersede":[],"requestReview":[{"requestQuote":"原话逐字片段","status":"handled","evidence":[{"sourceId":"本轮实际发表的可读来源ID","quote":"该来源逐字原文"}]}]} 安排正文。核对覆盖整条原话；新条件阻断后段时按上述证据格式用 blocked，保真实未完成部分。也可用原 plan 排一项 closeTurn:true 的 narrate；不重派其他工作、不 finish，正文另有独立验读。需要旧依据只用原 {"kind":"query","queries":[{"question":"缺什么依据","purpose":"本轮核对用途","version":当前资料版本,"sourceIds":["准确来源ID"]}]}；不知来源才用 entityIds，不从省略推不存在。`;

export function isSettledJointWaitCheckpoint(payload,{tasks,applied,published,playerId}) {
  const {adoptedPlayerWaits:waits,requestCheckpoint:checkpoint,currentWork,handoffState:handoff}=payload;
  if(waits?.length!==1||checkpoint?.reviewState!=='missing'||!checkpoint.publicResultSourceIds.length||
    checkpoint.unpublishedSpeechTaskIds.length||payload.repair||payload.worldHandoff||payload.sceneDanger||
    payload.playerDecisionBoundary||payload.speechReviewQueue?.length||payload.adoptionReviewTaskIds?.length||
    payload.deliveryFrontier?.length||handoff.unresolvedTaskIds.length||handoff.incompleteAdoptedRulings.length||
    handoff.conflictingActors.length||Object.values(currentWork).some(ids=>ids.length))return false;
  const [wait]=waits;
  const task=tasks.get(wait.taskId);
  return !!(wait.untilQuote&&wait.windowEnd===payload.time&&wait.windowEnd>wait.windowStart&&
    task?.kind==='adjudicate'&&task.status==='resolved'&&applied.has(task.id)&&task.includePlayerAction&&
    task.actingEntityIds.includes(playerId)&&task.proposalTaskIds.length&&
    task.result.effects.length&&task.result.effects.every((_,index)=>published.has(`${task.id}:${index}`)));
}

export const SETTLED_JOINT_WAIT_CHECKPOINT_RULE = `你是主持。等待窗和人物本人行动已采用，后果已经发表。本步核完整 input、adoptedPlayerWaits 的实际止点和时段、requestCheckpoint.publicResultSourceIds 的原文。等待用了多少时间不证明所等事件已经发生；区分玩家可见结果、人物私见和待办意向。逐段核原话，只有实际发表且玩家可读的结果才能证明已处理，人物私见和旧计划都不能当作玩家其实看到或事情已办完。
原意仍欠实际步骤就按原 plan 派眼前必要任务，不把已发表内容重裁或重发。确能交回才用原 plan 排 closeTurn:true 的 narrate，或用 {"kind":"deliver","publish":[],"supersede":[],"requestReview":[{"requestQuote":"原话逐字段","status":"handled","evidence":[{"sourceId":"本轮实际发表的可读来源ID","quote":"该来源逐字原文"}]}]}。被新条件阻断按原核对规则引实际证据；不预签、不在本步 finish，正文仍独立验读。旧依据不足时用原 query 按准确来源或实体补查，不从精简材料推不存在。`;

export function timedReplyDecisionInstructions(replyId) {
  return `当前只有一个已到位的玩家阶段和一个实际听众的待发表答复 ${replyId}。先逐段核完整input、已发表效果和待发表本人speech，再从下面两种选择：
1. 原意到此只欠对方就现有信息回答、表态或给办法，答复已经足够（包括拒绝、不知道或有条件），用 {"kind":"deliver","publish":[{"taskId":"${replyId}"}],"supersede":[]} 直接进正文和独立验读。只发表实际能送达的答复。原话问有没有、能不能、怎么办，不自动授权等待对方查完；本人附带说「我再去找」是提议，不补做、不裁越窗的未来搜寻、不改报为已开始。不要只发表再开一轮空交接，也不要在本人没有新证据时换ID重推同一问题。
2. 原话还明确要求实际查看、已授权等待、共同动作或另一段实际结果：按原plan继续真正未完成的一段，核该阶段的时间和因果；不把收到问话或暂时答复当作事情已经办完。旧依据不足用原query按准确ID或实体补查。`;
}

export const TIMED_REPLY_DECISION_RULE = `你是主持。裁决已经发表，只判断眼前应答和剩余原意；读完整input（含communications）、已完成的玩家行动与实际送达、本人当前speech和attempts。对方「不知道」也可能已经回答；想再查不是已查，不替玩家等或行动。人物发言只给实际能收到的听众；若须先返场或另有传递步骤就不提前发表。
仅输出一个JSON。能交回时用instructions里的deliver；它只发表已就绪的speech并安排闭合正文，不执行attempt、不finish。还欠玩家已授权的工作就用{"kind":"plan","tasks":[],"publish":[],"supersede":[]}安排眼前一步，实际发表人物只用{taskId}，不重复publicationLedger。NPC动作须本人当前proposal及实际attempts，仅在玩家真正授权的窗口里裁，不预签报告或跳过更早的玩家选择。新任务从nextTaskId起。actor用id、kind、actorId、mode、dependencies、sourceIds；adjudicate用id、kind、question、actingEntityIds、proposalTaskIds、includePlayerAction、dependencies、sourceIds；只取真实因果前置，不复制只读状态字段。
requestReview可留到原独立验读；这步若给，逐字覆盖input和communications，并用evidence:[{sourceId,quote}]引用已发表且叙事可读的本轮实际材料，pending的evidence为空。未发表的答话不能在同计划先签。缺旧依据走原query。`;

// Only retire a coordination item that produced no world result. Keep the row in the ledger.
export function retiredReplyCoordinationIds(tasks,applied) {
  return new Set([...tasks.values()].filter(task=>task.kind==='adjudicate'&&task.status==='superseded'&&
    task.result?.kind==='coordinate'&&task.result.reasonCode==='actor_proposal_required'&&
    !applied.has(task.id)&&!task.publishedIds?.length).map(task=>task.id));
}

// A delivered question and a pending answer do not satisfy the request.
export function isTimedReplyCheckpoint(payload,{tasks,applied,published,playerId}) {
  const {requestCheckpoint,turnTiming,currentWork,handoffState}=payload;
  const retired=payload.worldHandoff||payload.sceneDanger||payload.repair?0:retiredReplyCoordinationIds(tasks,applied).size;
  if(!requestCheckpoint||payload.playerDecisionBoundary||payload.adoptedPlayerWaits?.length||
    turnTiming.elapsedMinutes<=0||tasks.size-retired!==2||applied.size!==1||
    currentWork.actorProposalTaskIds.length!==1||requestCheckpoint.unpublishedSpeechTaskIds.length!==1||
    handoffState.unresolvedTaskIds.length||currentWork.unadoptedRulingIds.length||currentWork.narrativeTaskIds.length)return false;
  const ruling=tasks.get(applied.values().next().value),result=ruling?.result;
  if(ruling?.includePlayerAction!==true||ruling.playerScope?.kind!=='act'||ruling.actingEntityIds.length!==1||
    ruling.actingEntityIds[0]!==playerId||ruling.proposalTaskIds.length||result?.kind!=='ruling'||
    ruling.baseTime!==turnTiming.startTime||result.advanceMinutes!==turnTiming.elapsedMinutes||
    result.playerDecision||result.completedScheduleIds.length||result.stateChanges.some(change=>change.entityId!==playerId)||
    !result.effects.every((_,i)=>published.has(`${ruling.id}:${i}`)))return false;
  const [replyId]=requestCheckpoint.unpublishedSpeechTaskIds;
  const reply=tasks.get(replyId);
  return reply?.mode==='react'&&reply.baseTime===turnTiming.currentTime&&reply.dependencies.includes(ruling.id)&&
    reply.result.speech.some(row=>row.recipients.includes(playerId))&&result.effects.some(effect=>
      effect.channel==='told'&&effect.speakerId===playerId&&effect.observers.includes(reply.actorId));
}

export function sameStartSpeechWindow({tasks,applied,playerId,playerLocationId,startTime}) {
  if(applied.size)return undefined;
  const rows=[...tasks.values()];
  const rulings=rows.filter(t=>t.kind==='adjudicate'&&t.status==='resolved');
  const replies=rows.filter(t=>t.kind==='actor'&&['pending','waiting'].includes(t.status));
  if(rulings.length!==2||replies.length!==1)return undefined;
  if(!rulings.every(t=>t.includePlayerAction===true&&t.actingEntityIds.length===1&&t.actingEntityIds[0]===playerId&&
    t.baseTime===startTime&&!t.dependencies.length&&!t.proposalTaskIds.length&&t.result?.kind==='ruling'&&
    !t.result.playerDecision&&!t.result.completedScheduleIds.length))return undefined;
  const speech=rulings.find(t=>t.playerScope?.kind==='speech'&&t.result.advanceMinutes===0);
  const action=rulings.find(t=>t.playerScope?.kind==='act'&&t.result.advanceMinutes>0);
  const [reply]=replies;
  if(!speech||!action||reply.mode!=='react'||reply.dependencies.length!==1||reply.dependencies[0]!==speech.id||
    reply.sourceIds.length||
    rows.some(t=>!rulings.includes(t)&&t!==reply&&!(t.kind==='adjudicate'&&!t.includePlayerAction&&
      ['pending','waiting'].includes(t.status)&&t.dependencies.length===1&&t.dependencies[0]===reply.id))||
    !speech.result.effects.some(effect=>effect.channel==='told'&&effect.speakerId===playerId&&effect.observers.includes(reply.actorId))||
    action.result.stateChanges.some(change=>change.entityId!==playerId||
      change.locationId!==undefined&&change.locationId!==playerLocationId))return undefined;
  return {speechTaskId:speech.id,actionTaskId:action.id,replyTaskId:reply.id};
}

export const SAME_START_SPEECH_WINDOW_RULE = 'sameStartSpeechWindow 是尚未采用的同地零时送达、未跨地点的玩家动作与待响应本人，不判定二者独立。若完整原话要求双方同一起点行动、本人无需等玩家做完，先只发表 speechTaskId 的实际送达，让 replyTaskId 在起点本人决定；保留 actionTaskId 候选，按真实时间和原采用门汇合。不把玩家查到的私有结果提前给听者，不另加等待、不重抽已取得的本人尝试。不满足同窗原意，玩家即使同一地点也需先走近，或前段新风险/新选择要先处理时，沿原实际先后。';

export const SAME_START_SPEECH_ORDER_RULE = `你是主持，现在只确定这两份未采用候选的首次发表顺序，不规划整轮后续。逐段读完整input；对照tasks中的原话授权、实际speakerId、各effect的observers、近旁接触与必要前置。候选不是既成事实：同地不等于已听到，先看完再叫人也不等于同时开始。若候选缺前置、越授权或漏了更早的新风险/选择，不签坏候选；沿原plan取代并组织确实缺的步骤，不预写查找或报告。
仅输出原JSON计划 {"kind":"plan","tasks":[],"publish":[],"supersede":[]}，裁决逐项写实际taskId和effectIndex，不重复已发表项。本人依赖已在tasks里，不需要再派；合法候选只确定发表顺序时，保tasks和supersede为空，不排正文、不finish。需要修正任务时才填写实际的新任务与需取代项。依据不足先沿原query查。`;

export function pendingWaitScopeCorrection(tasks,playerId) {
  const waiting=tasks.filter(t=>t.kind==='adjudicate'&&t.status==='needs_coordination'&&t.result?.kind==='coordinate'&&
    t.result.reasonCode==='scope_change'&&t.includePlayerAction===true&&t.playerScope?.kind==='wait'&&
    t.actingEntityIds.length===2&&t.actingEntityIds.includes(playerId)&&t.proposalTaskIds.length===1);
  if(waiting.length!==1)return undefined;
  const [task]=waiting;
  const actorId=task.actingEntityIds.find(id=>id!==playerId);
  const [proposalTaskId]=task.proposalTaskIds;
  const proposal=tasks.find(t=>t.id===proposalTaskId);
  if(!actorId||proposal?.kind!=='actor'||proposal.actorId!==actorId||proposal.status!=='resolved'||
    proposal.result?.kind!=='proposal'||!proposal.result.attempts.length)return undefined;
  return {taskId:task.id,actorId,proposalTaskId,playerScope:{...task.playerScope}};
}

export const WAIT_SCOPE_CORRECTION_RULE = '先看waitScopeCorrection所指的共同问题result.question、原等待引句和当前本人attempt。若缺口是观察后尚未形成的实际报告，取代原任务：本人实际可裁步骤与玩家明确等候可共同裁时，同项引用该proposalTaskId及原话，限定在原等候终点或更早实际风险；若中途需本人选择，止于可裁部分。别重排脱离实际行动的空等，也别要求裁决代写未来报告。观察及实际返抵按原权限实际发表后再由本人作答；本次不能预排依赖这些尚未产生、未送达观察的同一本人重新推演。其他缺口、真实选择及独立工作照原规则处理。';

export function hostSpeechReviews(tasks) {
  return [...tasks].filter(task => task.kind === 'actor' && task.status === 'awaiting_review')
    .map(task => ({ taskId: task.id, actorId: task.actorId, pendingSpeechIds: [...(task.pendingSpeechIds ?? [])] }));
}

export function currentHostWork(tasks,{applied,published}) {
  const rows=[...tasks];
  return {
    actorProposalTaskIds:rows.filter(t=>t.kind==='actor'&&t.status==='resolved').map(t=>t.id),
    unpublishedSpeechTaskIds:rows.filter(t=>t.kind==='actor'&&t.status==='resolved'&&t.result?.speech?.length&&!published.has(`${t.id}:speech`)).map(t=>t.id),
    unadoptedRulingIds:rows.filter(t=>t.kind==='adjudicate'&&t.status==='resolved'&&!applied.has(t.id)).map(t=>t.id),
    narrativeTaskIds:rows.filter(t=>t.kind==='narrate'&&t.status==='resolved').map(t=>t.id),
  };
}

export function phaseInstructions(fullRules,currentWork,{repair=false,includeAdoptionFormat=false}={}) {
  return fullRules.split('\n').filter(line=>
    (includeAdoptionFormat||!ADOPTION_FORMAT.some(prefix=>line.startsWith(prefix)))&&
    (repair||!line.startsWith('接受：')||currentWork.narrativeTaskIds.length>0)
  ).join('\n');
}

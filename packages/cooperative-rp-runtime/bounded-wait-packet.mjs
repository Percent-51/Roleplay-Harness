import { hostOpeningMaterials } from './host-material-view.mjs';

export const BOUNDED_WAIT_FOCUS='只裁playerScope.quote实际上授权、在本轮尚未完成的等待及当前本人已提出的同窗动作。按当前时点和实际持续时间，遇最早可感知新风险或新选择就停止；不追加等待、不补操作。附近看得见的动作与只有本人看到的细节分开，未经本人实际报告的读数不要写成听到。默认材料未列齐旧历史；有必要沿原query按准确sourceIds或实体补查。';

export const BOUNDED_WAIT_RULING_RULE=`你裁的是玩家这段实际授权等待和一位人物本轮当前尝试，不写正文或整趟故事。对照完整playerInput、playerScope及proposals.attempts，先找从payload.time真正可开始的节点。等待终点是授权边界，不证明人物回来了或取得答案。旧承诺、question、作者计划都不是本人新的attempt。当且仅当同一尝试、条件已知且不缺新决定时，才连续裁可证的步骤；若question要跳过新观察、未获回应或另一次本人决定，用原scope_change交回当前可实际裁的阶段，不预报成功或代答。
按实际起点写真实耗时，不倒填起步、不为塞进窗口写零、不重复已发生阶段。到最早由玩家可感知、确需新决定的风险或条件就停并给playerDecision，引用该玩家可见后果的逐字引句；仅尚未完成不是新风险。别用人物的作业扩玩家授权。
把玩家可观察的后果、离屏本人确实感知的内容和真正送达的原话分开。只有本人取得的具体内容只投本人，未取得就保未知；位置接近、返场或听到意向不证明见过全程。日程只认当前本人实际尝试，不代无关人物行动。工具和位置以真实材料为据；确需旧原文沿原query补查。
只返回一个完整 JSON：{"kind":"ruling","outcome":"本阶段结果","rationale":"证据及耗时依据","effects":[{"text":"实际后果","entityIds":[],"observers":[],"readerVisible":false,"channel":"observed"}],"stateChanges":[],"advanceMinutes":0,"completedScheduleIds":[]}。effect只列实际知情者；stateChanges使用真实entityId、可选locationId/condition/passive/effectIndex，位置只能是entityCatalog.locationIds的地点；物理变更指向相应observed效果，保持未改变字段。playerDecision可用{effectIndex,reasonCode:"new_risk"或"new_choice",evidenceQuote}。不能裁则走原coordinate或query，不添加自由说明。`;

// Called only when boundedWaitMaterials established the original narrow scope.
export function isSingleActorWait(payload,playerId) {
  const {task,proposals}=payload;
  return task.actingEntityIds.length===2&&proposals.length===1&&proposals[0].actorId!==playerId&&
    task.actingEntityIds.includes(proposals[0].actorId)&&proposals[0].attempts?.length>0;
}

export function boundedWaitMaterials(payload,{requestId,playerId,decisionBoundary}) {
  const task=payload.task;
  if(task.phase!==undefined||task.playerScope?.kind!=='wait'||!task.includePlayerAction||!task.actingEntityIds.includes(playerId)||
    decisionBoundary||payload.repair||payload.priorRulings?.length||payload.priorTimingRulings?.length||payload.adoptedPlayerWaits?.length)return undefined;
  const quote=task.playerScope.quote;
  if(!quote||!payload.playerInput?.text.includes(quote))return undefined;
  const ids=new Set(hostOpeningMaterials(payload.materials,requestId).map(row=>row.id));
  for(const source of payload.sources)ids.add(source.id);
  for(const proposal of payload.proposals)for(const belief of proposal.beliefs??[])for(const id of belief.sourceIds)ids.add(id);
  return payload.materials.filter(row=>ids.has(row.id));
}

// The publication minute is the handoff, not the observation time of every activity in the window.
export function boundedWaitDeliveryView({task,boundary,worldHandoff,adoptedWaits,tasks,publications,readable,playerId}) {
  if(task?.closeTurn!==true||!boundary?.sourceId||worldHandoff)return;
  const wait=adoptedWaits.find(row=>row.taskId===boundary.taskId&&row.windowEnd===boundary.time);
  const ruling=tasks.get(boundary.taskId);
  if(!wait||ruling?.actingEntityIds.length!==2||!ruling.actingEntityIds.includes(playerId)||ruling.proposalTaskIds.length!==1)return;
  const proposal=tasks.get(ruling.proposalTaskIds[0]);
  if(!ruling.actingEntityIds.includes(proposal?.actorId)||proposal.actorId===playerId||!proposal.result?.attempts?.length)return;
  const effects=publications.filter(row=>row.taskId===wait.taskId);
  if(effects.length!==ruling.result.effects.length)return;
  const observedSourceIds=effects.filter(row=>row.channel==='observed'&&row.recipients.includes(playerId)&&readable.has(row.sourceId))
    .map(row=>row.sourceId);
  if(observedSourceIds.includes(boundary.sourceId))return {windowStart:wait.windowStart,windowEnd:wait.windowEnd,observedSourceIds};
}

export const BOUNDED_WAIT_DELIVERY_RULE='boundedWaitDelivery 标明实际等待始末及已发表的玩家观察。分清等待期间见过什么、到停点能确认什么。期间见人物在查，不证明到限时仍在那里、已返回或尚未返回。本人意向、旧站位、未收到报告不能补当前站位或可听范围。若有已发表的当前观察或实际送达的报告，按其时点和归属交付；缺证据就保未知，不替玩家延时或续动作。只默认给本轮可读材料和实际引用；有用的旧原文按现有 query 查。';

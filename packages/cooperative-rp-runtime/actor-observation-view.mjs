import { hostOpeningMaterials } from './host-material-view.mjs';
import { fail, keys, text } from './protocol.mjs';

// Use only the actor's authorized projection; publication metadata is not a source of knowledge.
export function actorObservationView({task,actor,requestId,time,tasks,applied,publications}) {
  if(task.mode!=='react'||task.dependencies.length!==1)return;
  const id=task.dependencies[0],ruling=tasks.get(id);
  if(ruling?.kind!=='adjudicate'||ruling.status!=='resolved'||!applied.has(id)||
    !ruling.actingEntityIds.includes(actor.id))return;
  const startTime=ruling.baseTime,endTime=startTime+ruling.result.advanceMinutes;
  if(endTime>time)return;
  const appliedEffects=publications.filter(row=>row.taskId===id);
  const readable=new Map(actor.materials.map(row=>[row.id,row]));
  const observed=appliedEffects.filter(row=>{
    if(row.channel!=='observed'||!row.recipients.includes(actor.id))return false;
    const source=readable.get(row.sourceId);
    if(!source)return false;
    if(endTime===time)return true;
    if(!source.id.startsWith(`${requestId}:material:`)||!(source.time>=endTime&&source.time<=time))return false;
    // The clock may advance after a real on-time publication but before the actor reacts.
    return source.activityWindow ? source.activityWindow.startTime===startTime&&source.activityWindow.endTime===endTime
      : source.time===endTime;
  });
  // Adoption may be published in slices. Require the actor's whole readable observation set,
  // not publication of unrelated effects that cannot establish the actor's knowledge.
  if(appliedEffects.length!==ruling.result.effects.length&&ruling.result.effects.some((effect,index)=>
    effect.channel==='observed'&&effect.observers.includes(actor.id)&&!observed.some(row=>row.effectIndex===index)))return;
  if(!observed.some(row=>row.recipients.length===1&&!ruling.result.effects[row.effectIndex].readerVisible))return;
  const sourceIds=observed.map(row=>row.sourceId), keep=new Set([...sourceIds,...task.sourceIds]);
  return {actor:{...actor,materials:actor.materials.filter(row=>keep.has(row.id)||row.id.startsWith(`${requestId}:material:`)||
    row.kind==='setting'||row.kind==='belief'&&!row.replacedBy)},
  observationReport:{sourceIds,startTime,endTime}};
}

export const OBSERVATION_REPORT_RULE='observationReport 的来源是本次工作里你确实获得的观察，不是周围所有情况。按 startTime/endTime 把握实际作业范围，不把入账时间当成观察发生的时刻，也不拿较早所见断定现在。先按这些所见及本轮本人实际收到的话判断能否答、要不要答。只把观察所及的部分说成亲见；其他人负责的观察若没有新告知，不说成现在知道。确需旧动态依据可沿原 query 按来源 ID 或实体查，保原时点和归属。可以如实说不清楚或独立决定下一步，不补一段旁支近况。';

export function pendingObservationReports({tasks, targets, observations, applied, time, published}) {
  const inUse=new Set([...tasks.values()].filter(task=>!['failed','cancelled','superseded'].includes(task.status))
    .flatMap(task=>[...task.dependencies,...task.sourceIds,...(task.proposalTaskIds??[])]));
  return targets.flatMap(taskId=>{
    const task=tasks.get(taskId), basis=observations.get(taskId);
    if(!basis||task.baseTime!==time||published.has(`${taskId}:speech`)||inUse.has(taskId)||
      [...applied].some(id=>tasks.get(id).proposalTaskIds.includes(taskId)))return [];
    if(basis.kind==='delivered_reply_scene'){
      const [deliveryTaskId]=task.dependencies;
      if(applied.size!==1||!applied.has(deliveryTaskId)||[...published].some(key=>!key.startsWith(`${deliveryTaskId}:`)))return [];
    }
    return [{taskId,actorId:task.actorId,...basis}];
  });
}

export function retryObservationReport(value,{nextTaskId,pending,tasks}) {
  if(value?.kind!=='retry_observation_report')return;
  const candidate=pending?.find(row=>row.taskId===value.taskId);
  const task=candidate&&tasks.get(candidate.taskId);
  const sceneReply=candidate?.kind==='delivered_reply_scene';
  keys(value,['kind','taskId','priorQuote',...(sceneReply?['priorQuotes']:[])],'retry_observation_report');
  const invalid=()=>fail('PLAN_INVALID',sceneReply?'只可更正当前未发表、未采用、无下游的本人报告；每条台词至多选一个唯一片段':
    '只可定点更正当前未发表、未采用、无未决下游的本人观察报告中的唯一原句');
  const speech=task?.result?.speech??[];
  const batch=Object.hasOwn(value,'priorQuotes');
  if(batch&&(Object.hasOwn(value,'priorQuote')||!Array.isArray(value.priorQuotes)||value.priorQuotes.length<2||value.priorQuotes.length>speech.length))invalid();
  const spans=(batch?value.priorQuotes:[value.priorQuote]).map(raw=>{
    const priorQuote=text(raw,'retry_observation_report.priorQuote');
    let match;
    for(const [speechIndex,{text:line}] of speech.entries()){
      const offset=line.indexOf(priorQuote);
      if(offset<0)continue;
      if(match||line.indexOf(priorQuote,offset+1)>=0)invalid();
      match={speechIndex,offset,priorQuote};
    }
    return match??invalid();
  });
  if(new Set(spans.map(row=>row.speechIndex)).size!==spans.length)invalid();
  return {taskId:nextTaskId,correction:{observation:true,...(sceneReply?{sceneReply:true}:{}),
    priorTaskId:task.id,...(batch?{spans}:spans[0])},
    plan:{kind:'plan',publish:[],supersede:[task.id],tasks:[{id:nextTaskId,kind:'actor',actorId:task.actorId,
      mode:'react',dependencies:task.dependencies,sourceIds:task.sourceIds}]}};
}

export function reviseObservationReport(value,proposal,{spans,speechIndex,offset,priorQuote}) {
  keys(value,['kind',spans?'texts':'text'],'report_revision');
  const replacements=spans?value.texts:[value.text];
  const targets=spans??[{speechIndex,offset,priorQuote}];
  if(value.kind!=='report_revision'||!Array.isArray(replacements)||replacements.length!==targets.length||replacements.some(value=>typeof value!=='string'))
    fail('PROPOSAL_INVALID','报告修订只返回替换片段');
  const speech=[...proposal.speech];
  targets.forEach(({speechIndex,offset,priorQuote},index)=>{
    const row=speech[speechIndex], original=row.text;
    speech[speechIndex]={...row,text:text(original.slice(0,offset)+replacements[index]+original.slice(offset+priorQuote.length),'report_revision 完整报告')};
  });
  return {...proposal,speech};
}

export const PENDING_OBSERVATION_REPORT_RULE='pendingObservationReports 只列已观察并尚未发表的本人报告候选。对照 tasks 中该人的原话及 sourceIds 所列作业范围：只可把本人实际观察范围说成亲见，部分可及面不能扩作整件，较早见闻不冒当前，别人私下的发现不冒本人所见。正常则沿原发表与交付。若有一段需更正，可交 {"kind":"retry_observation_report","taskId":"当前本人任务ID","priorQuote":"唯一出错原句或相邻连续片段"}，由原本人改这段而不重裁或重抽决定。你不代写。';

export const REPLY_SCENE_REVIEW_RULE='kind:"delivered_reply_scene" 是尚未发表的本人答话，sourceIds 是本次答话读到的材料，sceneEvidence 是当下确实可读的目击。逐段核「现在／刚才」的断言：收到问话不证明问题的内容；旧场面、角色目标及未采用的 attempts 不证明活动还在持续或已完成。证据不支持就交 {"kind":"retry_observation_report","taskId":"本人任务ID","priorQuote":"唯一出错原文"}；不同台词各有错处，可用 priorQuotes:["第一段错处","第二段错处"] 代替 priorQuote，一条台词最多选一个连续片段。人的去留意愿、带时点的真旧闻和下一步建议可发表；同一场景不重送问话。';

export function isObservationReportCheckpoint(payload,playerId) {
  const {pendingObservationReports:reports,requestCheckpoint,currentWork,handoffState}=payload;
  if(reports?.length!==1||!requestCheckpoint||payload.playerDecisionBoundary||payload.directSpeechContactBlocks?.length||
    currentWork.actorProposalTaskIds.length!==1||currentWork.unpublishedSpeechTaskIds.length!==1||
    currentWork.unadoptedRulingIds.length||currentWork.narrativeTaskIds.length||handoffState.unresolvedTaskIds.length||
    handoffState.incompleteAdoptedRulings.length||handoffState.conflictingActors.length)return false;
  const [{taskId,actorId}]=reports;
  const task=payload.tasks.find(row=>row.id===taskId);
  return currentWork.actorProposalTaskIds[0]===taskId&&currentWork.unpublishedSpeechTaskIds[0]===taskId&&
    payload.current[actorId].locationId===payload.current[playerId].locationId&&task.result.speech.every(row=>
      row.recipients.length===1&&row.recipients[0]===playerId);
}

export const OBSERVATION_REPORT_CHECKPOINT_INSTRUCTIONS='只核完整input还欠什么、已实际发生的阶段、本人报告内容和能否实际送达。「问清/查清」的过程不代替具体答案；本人所据材料没有答案，就不能宣称已经得到，也不要补猜。能如实交回则用 {"kind":"deliver","publish":[{"taskId":"待发本人任务ID"}],"supersede":[]}；只改有问题的一段用原 retry_observation_report；原话仍有未完成且已授权的实际阶段，就用原plan推进，不先发表缺依据或尚不能送达的报告。若有repair，只修本步原错误；被拒输出没有生效。';

export function replySceneCheckpoint(payload,materials) {
  const {pendingObservationReports:[basis],requestCheckpoint,input,time,turnTiming,publicationLedger,nextTaskId,version}=payload;
  const {id,actorId,dependencies,result:{speech,attempts}}=payload.tasks.find(row=>row.id===basis.taskId);
  const ids=new Set([...requestCheckpoint.publicResultSourceIds,...basis.sourceIds,...basis.sceneEvidence.observedSourceIds,
    basis.deliverySourceId,basis.lastPhysicalSnapshot?.sourceId]);
  return {input,time,turnTiming,requestCheckpoint,publicationLedger,nextTaskId,version,pendingObservationReports:[basis],
    tasks:[{id,actorId,dependencies,result:{speech,attempts}}],materials:materials.filter(row=>ids.has(row.id))};
}

export const REPLY_SCENE_CHECKPOINT_RULE='你是主持，只做当前这份未发表本人答话的时效核对与下一步交接。'+REPLY_SCENE_REVIEW_RULE+
  'materials 也包括玩家实际收到的结果；只有本人实际来源才证明本人知情。先决定是否须修订答话，有错只交上述 retry_observation_report，不在本步规划其后流程。答话成立且原意只需问答，用 {"kind":"deliver","publish":[{"taskId":"本人任务ID"}],"supersede":[]}，正文另行独立验读。确有未完成且已获玩家授权的步骤才用原 plan，保原时序；attempts 不等于已执行或玩家授权继续等。此步不用 finish 或预签 requestReview。依据不足按原 query 查。仅输出一个 JSON。';

export const OBSERVATION_REPORT_CORRECTION_RULE='你只更正自己尚未发表的报告中 observationReportCorrection.priorQuote 这一段，原段在 priorSpeech 内。按实际观察范围、时点及本人实际收到的信息更正，不把旧见闻或别人没有告诉你的发现说成现在亲见，不把部分可查范围扩成整件。只输出 {"kind":"report_revision","text":"替换片段"}；保留需留下的正确内容，确需删除该段可用空串。宿主保留片段之外及原听众、意愿与行动。缺必要资料用原 query。';
export const REPLY_SCENE_BATCH_CORRECTION_RULE='只改自己尚未发表的台词。observationReportCorrection.spans 依次列 priorQuote 和所属 priorSpeech。按时点和自己实际可读资料更正每个片段，不拿旧闻补当前见闻。只输出 {"kind":"report_revision","texts":["依次对应各片段的改文"]}；确需删除片段用空串，不改片段外内容、听众、意愿或尝试。确需原文仍可 query。';

function timedLocalDelivery({ruling,input,time,startTime,publications,playerId}) {
  const {result,playerScope}=ruling;
  if(time<=startTime||ruling.baseTime!==startTime||result.advanceMinutes!==time-startTime||
    playerScope?.kind!=='act'||ruling.includePlayerAction!==true||ruling.actingEntityIds.length!==1||
    ruling.actingEntityIds[0]!==playerId||ruling.proposalTaskIds.length||result.playerDecision||
    result.completedScheduleIds.length||result.stateChanges.some(row=>row.entityId!==playerId)||
    publications.length!==result.effects.length||publications.some(row=>row.taskId!==ruling.id))return;
  const delivered=publications.filter(row=>row.channel==='told');
  if(delivered.length!==1||publications.some(row=>!['told','observed'].includes(row.channel)))return;
  const [delivery]=delivered, before=publications.slice(0,publications.indexOf(delivery));
  if(!before.some(row=>row.channel==='observed'&&row.recipients.includes(playerId)&&result.stateChanges.some(change=>
    (change.locationId!==undefined||change.condition!==undefined)&&change.effectIndex===row.effectIndex)))return;
  // Only the explicit utterance enters this handoff, not movement or other player-side prose.
  const quote=/^[^「」『』“”"\r\n]+(「([^「」\r\n]+)」|『([^『』\r\n]+)』|“([^“”\r\n]+)”|"([^"\r\n]+)")[^「」『』“”"\r\n]*$/u.exec(input.text.trim());
  const utterance=quote?.slice(2).find(value=>value!==undefined);
  if(!utterance||!playerScope.quote.includes(utterance))return;
  return {delivery,utterance,quotedUtterance:quote[1]};
}

const MINUTES_PER_DAY = 24 * 60;

export function deliveredReplyView({task,actor,input,requestId,time,startTime,tasks,applied,publications,playerId}) {
  if(task.mode!=='react'||task.dependencies.length!==1||applied.size!==1||input.communications.length)return;
  if(tasks.size!==2&&[...tasks.values()].some(row=>row.id!==task.id&&row.id!==task.dependencies[0]&&row.status!=='superseded'))return;
  const ruling=tasks.get(task.dependencies[0]);
  if(ruling?.kind!=='adjudicate'||!applied.has(ruling.id)||ruling.result.outcome!=='success')return;
  let receipt;
  const direct=time===startTime;
  if(direct){
    if(ruling.replyAfterDelivery!==actor.id||ruling.playerScope?.kind!=='speech'||ruling.playerScope.quote!==input.text||
      ruling.result.effects.length!==1||publications.length!==1)return;
    receipt={delivery:publications[0],utterance:input.text};
  }else receipt=timedLocalDelivery({ruling,input,time,startTime,publications,playerId});
  if(!receipt)return;
  const {delivery,utterance,quotedUtterance}=receipt;
  const effect=ruling.result.effects[delivery.effectIndex];
  const exactUtterance=effect?.text===utterance||quotedUtterance!==undefined&&effect?.text===quotedUtterance;
  if(delivery.taskId!==ruling.id||delivery.channel!=='told'||!delivery.recipients.includes(actor.id)||
    (!direct&&delivery.recipients.some(id=>id!==playerId&&id!==actor.id))||!effect?.readerVisible||effect.delivery||effect.speakerId!==playerId||
    !exactUtterance||!actor.materials.some(row=>row.id===delivery.sourceId))return;
  const previousResults=actor.current.lastActionProposal?.results??[];
  const keep=new Set([delivery.sourceId,...task.sourceIds,...previousResults.flatMap(row=>[...row.sourceIds,...(row.communicationSourceIds??[])])]);
  const named=actor.entities.filter(row=>row.kind==='person'&&row.id!==actor.id&&row.id!==playerId&&utterance.includes(row.name));
  const priorTellingSourceIds=named.length===1?actor.materials.filter(row=>row.kind==='told'&&row.speakerId===named[0].id&&
    row.knowledge.some(entry=>entry.kind==='told')).slice(-4).map(row=>row.id):[];
  for(const id of priorTellingSourceIds)keep.add(id);
  const historyIndex=[];
  for(const row of hostOpeningMaterials(actor.materials,requestId)){
    const at=row.activityWindow?.endTime??row.time;
    const openingOnly=row.temporalScope==='opening'&&at<time;
    if(!keep.has(row.id)&&(openingOnly||['event','state','told'].includes(row.kind)&&time-at>=MINUTES_PER_DAY)){
      historyIndex.push({id:row.id,kind:row.kind,at,...(openingOnly?{temporalScope:'opening'}:{})});
    }else keep.add(row.id);
  }
  const snapshot=actor.materials.findLast(row=>row.kind==='state'&&
    (row.id===`state:${actor.id}:0`||row.entityIds.length===1&&row.entityIds[0]===actor.id));
  const snapshotAt=snapshot?.activityWindow?.endTime??snapshot?.time;
  const oldSnapshot=time-snapshotAt>=MINUTES_PER_DAY;
  const materials=actor.materials.filter(row=>keep.has(row.id)||row.kind==='belief'&&!row.replacedBy);
  const current={...actor.current};
  if(oldSnapshot)delete current.condition;
  const sceneEvidence=historyIndex.length||oldSnapshot?{at:time,observedSourceIds:materials.filter(row=>
    row.kind==='event'&&(row.activityWindow?.endTime??row.time)===time&&row.knowledge?.some(entry=>entry.kind==='observed')).map(row=>row.id)}:undefined;
  return {actor:{...actor,current,materials},
    deliveredReply:{sourceId:delivery.sourceId,...(historyIndex.length?{historyIndex}:{}),
      ...(oldSnapshot?{lastPhysicalSnapshot:{sourceId:snapshot.id,at:snapshotAt}}:{}),
      ...(sceneEvidence?{sceneEvidence}:{}),
      ...(priorTellingSourceIds.length?{priorTellingSourceIds,
      priorTellingPolicy:'所点名人物较早实际说给你的原话；保原说话者与时点，不当成自己亲见、此人现在说话或眼下状态。'}:{})}};
}

export const DELIVERED_REPLY_RULE='deliveredReply.sourceId 是本人刚实际听到的原话。依本人见闻和意愿回应。sceneEvidence 如有，列当下真正可读的现场证据；为空且未查得实际相关见闻时，问当下就如实说没有把握，可提出下一步，不假称自己一直在场、看见、听见或完成旧尝试。historyIndex 与 lastPhysicalSnapshot 是带时点的历史；开场动作即使写在设定，也只证明当时，不能拿旧见闻顶替现在。人物目标可以影响现在愿不愿意做，不证明活动或环境仍在延续。可以回忆旧事，缺原文沿 query 按来源或实体查，保时点与读权。';

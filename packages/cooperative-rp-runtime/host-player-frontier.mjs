import { fail } from './protocol.mjs';

export function isPlayerFrontierPhase(payload) {
  const { currentWork: work, handoffState: handoff, tasks } = payload;
  if (payload.repair || payload.playerDecisionBoundary || payload.requestCheckpoint || payload.requestReview ||
      payload.adoptionReviewTaskIds?.length !== 0 || payload.speechReviewQueue?.length || payload.deliveryFrontier?.length ||
      work?.unadoptedRulingIds?.length !== 1 || work.narrativeTaskIds?.length !== 0 || !Array.isArray(tasks) ||
      ['unresolvedTaskIds', 'incompleteAdoptedRulings', 'conflictingActors'].some(key => handoff?.[key]?.length !== 0)) return false;
  const task = tasks.find(row => row.id === work.unadoptedRulingIds[0]);
  const player = payload.work?.play?.playerEntityId;
  if (!player || task?.kind !== 'adjudicate' || task.status !== 'resolved' || task.result?.kind !== 'ruling' ||
      task.includePlayerAction !== true || !task.playerScope || task.actingEntityIds?.length !== 1 || task.actingEntityIds[0] !== player ||
      task.result.playerDecision || !work.unpublishedSpeechTaskIds?.length || !Array.isArray(work.actorProposalTaskIds)) return false;
  return work.unpublishedSpeechTaskIds.every(id => work.actorProposalTaskIds.includes(id) && tasks.some(row =>
    row.id === id && row.kind === 'actor' && row.status === 'resolved' && row.result?.kind === 'proposal' && row.result.speech?.length));
}

export function isSpeechDeliveryFrontier(payload) {
  const { currentWork, handoffState, tasks }=payload;
  if(payload.repair||payload.playerDecisionBoundary||payload.requestCheckpoint||payload.requestReview||
    payload.speechReviewQueue?.length||payload.deliveryFrontier?.length||tasks?.length!==1||
    currentWork?.unadoptedRulingIds?.length!==1||payload.adoptionReviewTaskIds?.length!==0||
    ['unresolvedTaskIds','incompleteAdoptedRulings','conflictingActors'].some(key=>handoffState?.[key]?.length!==0))return false;
  const [task]=tasks,player=payload.work?.play?.playerEntityId;
  const {result}=task;
  const actors=new Set(payload.work?.characters?.map(row=>row.id));
  return Boolean(player&&task.id===currentWork.unadoptedRulingIds[0]&&task.kind==='adjudicate'&&task.status==='resolved'&&
    task.includePlayerAction===true&&task.playerScope?.kind==='speech'&&task.actingEntityIds?.length===1&&task.actingEntityIds[0]===player&&
    result?.kind==='ruling'&&result.advanceMinutes===0&&!result.playerDecision&&!result.stateChanges.length&&!result.completedScheduleIds.length&&
    result.effects.length&&result.effects.every(effect=>effect.channel==='told'&&effect.speakerId===player&&effect.observers.some(id=>actors.has(id))));
}

function playerActionDeliveryCandidate(payload) {
  const { currentWork, handoffState, tasks }=payload;
  if(payload.repair||payload.playerDecisionBoundary||payload.requestCheckpoint||payload.requestReview||
    payload.speechReviewQueue?.length||payload.deliveryFrontier?.length||payload.publicationLedger?.length||tasks?.length!==1||
    currentWork?.unadoptedRulingIds?.length!==1||payload.adoptionReviewTaskIds?.length!==0||
    ['unresolvedTaskIds','incompleteAdoptedRulings','conflictingActors'].some(key=>handoffState?.[key]?.length!==0))return;
  const [task]=tasks,player=payload.work?.play?.playerEntityId;
  const {result}=task;
  if(player&&task.id===currentWork.unadoptedRulingIds[0]&&task.kind==='adjudicate'&&task.status==='resolved'&&
    task.includePlayerAction===true&&task.playerScope?.kind==='act'&&task.actingEntityIds?.length===1&&task.actingEntityIds[0]===player&&
    result?.kind==='ruling'&&!result.playerDecision&&!result.completedScheduleIds.length&&
    result.stateChanges.every(change=>change.entityId===player))
    return {task,player,actors:new Set(payload.work?.characters?.map(row=>row.id))};
}

// One timed player action carrying a candidate in-person delivery. The host still uses the full plan contract.
export function isTimedActionDeliveryFrontier(payload) {
  const candidate=playerActionDeliveryCandidate(payload);
  if(!candidate)return false;
  const {task:{result},player,actors}=candidate;
  return Boolean(result.advanceMinutes>0&&
    result.effects.some(effect=>effect.channel==='observed'&&effect.observers.includes(player))&&
    result.effects.some(effect=>effect.channel==='told'&&effect.speakerId===player)&&
    result.effects.filter(effect=>effect.channel==='told').every(effect=>effect.speakerId===player&&!effect.delivery&&
      effect.observers.some(id=>actors.has(id))));
}

export function isLocalActionDeliveryFrontier(payload) {
  const candidate=playerActionDeliveryCandidate(payload);
  if(!candidate)return false;
  const {task,player,actors}=candidate,{result}=task;
  const location=payload.current?.[player]?.locationId;
  if(!location||task.baseTime!==payload.time||payload.input?.communications?.length!==0||result.advanceMinutes!==0||
    result.outcome!=='success')return false;
  return hasLocalActionAndSpeech(task,player,location,payload.input, id=>actors.has(id)&&payload.current[id]?.locationId===location);
}

function hasLocalActionAndSpeech({result},player,location,input,localRecipient) {
  if(result.effects.length!==2||result.stateChanges.length>1)return false;
  const [action,speech]=result.effects,[change]=result.stateChanges;
  const recipients=speech.observers.filter(id=>id!==player);
  return Boolean((!change||change.entityId===player&&change.locationId===location&&change.effectIndex===0)&&action.channel==='observed'&&action.readerVisible&&
    action.entityIds.includes(player)&&action.observers.includes(player)&&speech.channel==='told'&&speech.speakerId===player&&
    speech.readerVisible&&!speech.delivery&&input.text.includes(speech.text)&&recipients.length&&recipients.every(localRecipient));
}

export function isLocalActionDeliveryCheckpoint(payload,{tasks,applied,published,playerId,startLocation}) {
  const {requestCheckpoint:checkpoint,currentWork,handoffState,turnTiming,input,publicationLedger}=payload;
  if(!startLocation||payload.repair||payload.playerDecisionBoundary||payload.requestReview||payload.adoptedPlayerWaits?.length||
    payload.deliveryFrontier?.length||payload.speechReviewQueue?.length||payload.adoptionReviewTaskIds?.length||
    !checkpoint||checkpoint.reviewState!=='missing'||checkpoint.unpublishedSpeechTaskIds.length||turnTiming.elapsedMinutes!==0||
    tasks.size!==1||applied.size!==1||published.size!==2||
    ['unresolvedTaskIds','incompleteAdoptedRulings','conflictingActors'].some(key=>handoffState[key].length)||
    ['unadoptedRulingIds','actorProposalTaskIds','narrativeTaskIds'].some(key=>currentWork[key].length)||input.communications.length)return false;
  const task=tasks.get(applied.values().next().value),result=task?.result;
  if(task?.kind!=='adjudicate'||task.status!=='resolved'||task.includePlayerAction!==true||task.playerScope?.kind!=='act'||
    task.actingEntityIds.length!==1||task.actingEntityIds[0]!==playerId||task.proposalTaskIds.length||
    task.baseTime!==turnTiming.startTime||result?.kind!=='ruling'||result.outcome!=='success'||result.advanceMinutes!==0||
    result.playerDecision||result.completedScheduleIds.length||payload.current[playerId]?.locationId!==startLocation||
    publicationLedger?.length!==2||publicationLedger[0]!==`${task.id}:0`||publicationLedger[1]!==`${task.id}:1`)return false;
  return hasLocalActionAndSpeech(task,playerId,startLocation,input,id=>payload.current[id]?.locationId===startLocation);
}

export const LOCAL_ACTION_CHECKPOINT_RULE=`你是主持，现在核已经采用并按序发表的唯一玩家即时动作与原话。读完整 input，对照 requestCheckpoint.publicResultSourceIds 的实际原文逐段核对，不重裁、重发或补写没发生的动作。亲见和说出去的内容分开：听到不是亲见，发话不是等到或代替别人行动。原话有尚未兑现的真实动作、等待、回应或更早选择，就用原 plan 继续眼前必要阶段；不因已经说话就结束。
确能交回时用 {"kind":"deliver","publish":[],"supersede":[],"requestReview":[{"requestQuote":"完整原话的逐字片段","status":"handled","evidence":[{"sourceId":"实际已发表来源ID","quote":"该来源的逐字原文"}]}]}，逐字覆盖原话，不凭假设签已处理；沿原正文任务与独立验读，不 finish。缺关键信息仍用原 query 按准确来源或实体补查。`;

export function isTimedSoloActionCheckpoint(payload,{tasks,applied,published,playerId,startLocation}) {
  const {requestCheckpoint:checkpoint,currentWork,handoffState,turnTiming,input,publicationLedger}=payload;
  if(!startLocation||payload.repair||payload.worldHandoff||payload.sceneDanger||payload.playerDecisionBoundary||
    payload.requestReview||payload.adoptedPlayerWaits?.length||payload.deliveryFrontier?.length||payload.speechReviewQueue?.length||
    payload.adoptionReviewTaskIds?.length||input.communications.length||!checkpoint||checkpoint.reviewState!=='missing'||
    !checkpoint.publicResultSourceIds.length||checkpoint.unpublishedSpeechTaskIds.length||turnTiming.elapsedMinutes<=0||
    tasks.size!==1||applied.size!==1||payload.current[playerId]?.locationId!==startLocation||
    ['unresolvedTaskIds','incompleteAdoptedRulings','conflictingActors'].some(key=>handoffState[key].length)||
    ['unadoptedRulingIds','actorProposalTaskIds','narrativeTaskIds'].some(key=>currentWork[key].length))return false;
  const task=tasks.get(applied.values().next().value),result=task?.result;
  return task?.kind==='adjudicate'&&task.status==='resolved'&&task.includePlayerAction===true&&task.playerScope?.kind==='act'&&
    task.actingEntityIds.length===1&&task.actingEntityIds[0]===playerId&&!task.proposalTaskIds.length&&
    task.baseTime===turnTiming.startTime&&result?.kind==='ruling'&&result.advanceMinutes===turnTiming.elapsedMinutes&&
    !['playerDecision','purchase','consume','transfer','dangerAssessment','encounter','worldSight'].some(key=>result[key]!==undefined)&&
    !result.completedScheduleIds.length&&result.stateChanges.every(change=>change.entityId===playerId&&
      (change.locationId===undefined||change.locationId===startLocation))&&
    result.effects.some(effect=>effect.channel==='observed'&&effect.readerVisible&&effect.observers.includes(playerId))&&
    result.effects.every((effect,index)=>published.has(`${task.id}:${index}`)&&
      (effect.channel!=='told'||effect.speakerId===playerId&&!effect.delivery))&&
    published.size===result.effects.length&&publicationLedger?.length===result.effects.length;
}

export const TIMED_SOLO_ACTION_CHECKPOINT_RULE=`你是主持。唯一玩家原地用时行动已经实际采用和发表；本步只核完整 input 与 requestCheckpoint.publicResultSourceIds 的逐字原文。实际用时不等于玩家要求的时长或终点已经达成；逐段核原话中明确的止点、条件中断（例如有人叫则先醒）、发言以及是否还有动作或本人回应。不从没记录推断世界没发生，也不把已交付的部分重裁或重发。原授权确实还欠一段时，沿原 plan 组织必要的下一步，不为未来意向添作业。
确能交回才用 {"kind":"deliver","publish":[],"supersede":[],"requestReview":[{"requestQuote":"原话逐字段","status":"handled","evidence":[{"sourceId":"本轮实际发表来源ID","quote":"该来源逐字原文"}]}]}，核对覆盖全部原话。具体新条件阻断时引可读实际证据；待处理不预签。仍走原正文和独立验读，不 finish；需旧依据用原 query 按准确来源ID或实体补查。`;

export const LOCAL_ACTION_DELIVERY_INSTRUCTIONS='本步只核完整玩家原话中先做的即时动作和随后的当面发言。条件未被实际后果证实就不发表发言，不先派答复。';

export const LOCAL_ACTION_DELIVERY_RULE=`你是主持，只核唯一未采用的玩家原地即时动作候选。读完整 input（不能只看 playerScope.quote）、现态和按序候选。先核动作在当前接触下实际做成了什么；若完整原话确实授权随后的逐字发言，还要确认该发言的条件已经由实际后果满足。只做出动作不等于已达成所要求的结果，旧承诺、同地或候选列了 told 都不是证明。若条件缺证、动作失败或已有更早的新风险或选择，不发表有问题的发言、不派答复；按原 plan 取代纠正整份候选或交回最早选择，需旧依据可用原 query。
候选与原话相符才用原 plan 依次 publish 动作、话语的真实 {taskId,effectIndex}。实际听众依裁决与接触核实，不猜。只给有必要答复的实际收到者建 actor，mode:"react"、dependencies 指向该裁决；不替对方答应、动作或等待。未有下一作业不预派裁决；无须回应且原意已全交付，按原规则 closeTurn 后独立验读。本步不 finish，不把候选写成玩家正文。
形状：{"kind":"plan","tasks":[],"publish":[],"supersede":[]}。使用实际任务和索引；坏候选用 supersede，不重发同一发言。`;

export const TIMED_ACTION_DELIVERY_INSTRUCTIONS='核唯一的玩家行动候选和实际接触。若原意是先走近再问，先回到实际能交谈的位置，随后才可送话；若原话要求先说再走则保真实先后。按原任务效果逐项核授权、实际耗时和speakerId／observers；任务结果未发表，不把拟接触当已听见。候选与原话相符才采用并在实际送达后组织必要的本人应答，不预写回复、未完成的等待或其他作业。候选错序、缺依据或漏新选择则不签，沿原计划核实或修正。';

export const TIMED_ACTION_DELIVERY_RULE=`你是主持，本步决策是采用唯一玩家行动候选、安排已确认送达后的必要接续，或纠正候选。读完整input及约束、候选和当前材料。逐项核动作条件和实际耗时、接触时点、逐字原话和实际听者observers、玩家此刻能观察什么。先说再走与先到再问不同；如果动作取决于本人答复，不能把两段合起来越过该决定。遇到未被处理的新风险或选择、无据后果、授权范围或实际先后不符，不能发布坏候选；用原计划纠正，缺旧证据按原query补查。
候选尚未采用，不能当已发生。合法时用publish按真实先后列各{taskId,effectIndex}，不猜编号或额外听众。确需本人回应的，在同计划以该裁决为实际发表依赖给已确认听者建actor/react。本人决定说不说、答应还是拒绝、是否另有尝试；在本人有具体尝试前不把玩家托付或人物旧意向写成新作业，不为未知后续预排裁决。若已有明确而真实的后续前置，保原计划的因果依赖。玩家的将来打算不等于本轮已回去或已等候；仍有实际授权阶段留待接续，不能用发话冒充完成。本人只得实际知情来源，不给仅玩家所见。
使用原完整plan。示例形状（按实际索引增补发表项）：{"kind":"plan","tasks":[{"id":"实际nextTaskId","kind":"actor","actorId":"实际听者ID","mode":"react","dependencies":["实际裁决ID"],"sourceIds":[]}],"publish":[{"taskId":"实际裁决ID","effectIndex":0}],"supersede":[]}。不需要本人接续时不硬排；原完整请求确可交回才用原闭合narrate，再独立验读，不在本步finish。要取代错误候选，supersede列任务ID；不复制只读任务状态，不先写玩家正文。`;

export function preflightSpeechReplyDeclaration(plan,{enabled,hasTasks,work,current,input}) {
  for(const task of plan.tasks){
    const recipient=task.replyAfterDelivery;
    if(recipient===undefined)continue;
    const player=work.play.playerEntityId,location=current[player]?.locationId;
    if(!enabled||hasTasks||plan.tasks.length!==1||plan.publish.length||plan.supersede.length||
      plan.finish!==undefined||plan.convey!==undefined||plan.requestReview!==undefined||plan.review?.length||
      plan.adoptionReviews?.length||task.kind!=='adjudicate'||task.phase!==undefined||
      task.includePlayerAction!==true||task.playerScope?.kind!=='speech'||task.actingEntityIds.length!==1||
      task.actingEntityIds[0]!==player||task.proposalTaskIds.length||task.dependencies.length||
      typeof recipient!=='string'||!work.characters.some(row=>row.id===recipient)||!location||
      current[recipient]?.locationId!==location||input.communications.some(row=>
        row.text===task.playerScope.quote&&row.recipients.includes(recipient)))
      fail('PLAN_INVALID','replyAfterDelivery 仅用于严格入口首批唯一的、尚未送达的同地发言裁决',
        {kind:'speech_reply_declaration',taskId:task.id});
  }
}

export function speechReplyContinuationPlan(payload) {
  if(!isSpeechDeliveryFrontier(payload))return;
  const [task]=payload.tasks;
  const player=payload.work.play.playerEntityId,recipient=task.replyAfterDelivery;
  const location=payload.current[player]?.locationId;
  if(!recipient||!location||payload.current[recipient]?.locationId!==location||task.baseTime!==payload.time||
    task.result.outcome!=='success'||task.result.effects.length!==1)return;
  const [effect]=task.result.effects;
  if(effect.delivery||!effect.readerVisible||effect.text!==task.playerScope.quote||
    !effect.observers.includes(recipient)||effect.observers.some(id=>id!==player&&id!==recipient)||
    !effect.entityIds.includes(player)||!effect.entityIds.includes(recipient)||
    effect.entityIds.some(id=>id!==player&&id!==recipient))return;
  return {kind:'plan',tasks:[{id:payload.nextTaskId,kind:'actor',actorId:recipient,mode:'react',
    dependencies:[task.id],sourceIds:[]}],publish:[{taskId:task.id,effectIndex:0}],supersede:[]};
}

export const SPEECH_REPLY_OPENING_RULE='仅首批唯一同地零分钟发言裁决、playerScope.kind:"speech" 时可填 replyAfterDelivery:"实际拟问的人物ID"；实际送达后才由本人应答。原话若先保持、扶持、操作或移动再问（即使零分钟），保持实际 act，不填 replyAfterDelivery，由主持在实际发表后安排应答。不肯定接触，不把动作当台词，不预排或代答。';
export const SPEECH_REPLY_RULING_RULE=`你是发言送达裁决。本步只核玩家这句是否被实际听见，还不到人物回答或动手的时候。task.replyAfterDelivery 指需要在听到后独立决定的拟听者，不是已听见的证据。先核完整 playerInput、task.playerScope.quote、实际位置与接触，结合声量、距离、遮挡、噪声和已知注意状态判断；同地不等于听清。task.question 若还提到「让对方回应／查看」，那是后续工作，不在这步裁，不以尚未发生的本人回应为前提。若要玩家先走近、发出信号或完成其他尚未发生的动作才可能送达，不能替他完成或假定已经听见，原样交还主持协调。
只返回一个 JSON。确认某人当面听见，用 {kind:"ruling",outcome:"success",rationale,effects:[{text,entityIds,observers,readerVisible:true,channel:"told",speakerId}],stateChanges:[],advanceMinutes:0,completedScheduleIds:[]}；text 严格等于 task.playerScope.quote，speakerId 是玩家实际 ID，observers 列实际听者，entityIds 取相关真实身份。只有指定听者一人时 entityIds 只列两人；实际有其他听者则照实记，不收窄给快捷接续。玩家确实当场发声但没确认任何人收到时，用玩家可见的 observed、无 speakerId、observers 仅玩家，照样零分钟且无状态或日程变化。若没有发声依据、前置不成立或待主持改变范围，用原 coordinate/scope_change；缺可查证据用原 query。确有已被玩家感知的新风险或新选择，沿原 playerDecision 交回，不将它写成已被解决。`;

export const SPEECH_DELIVERY_FRONTIER_RULE=`你是主持，唯一候选只裁了本轮玩家零分钟发言的实际听众。先核完整input、裁决实际speakerId、逐项observers与话语范围：这份候选尚未发表，不是已经听到，更没有执行原话的等待或共同动作。若成立，在同一个完整plan先用publish的准确taskId/effectIndex发表，再用tasks给需要回答的实际NPC听众各安排一个本人react；新ID从nextTaskId起，dependencies引这份裁决，sourceIds通常空，本人只按真实可读所见所闻独立答复或拒绝。不给同地但不在observers的人，不重发原话、不造convey。
本步不裁后续等待、不替人物选后续动作、不拟回答或正文；还未处理的原话留到下一阶段。候选不成立则取代后按真实接触/授权重裁；资料不足用原query按ID或实体补查。不在本步finish。
发表并让一个实际听众回答时的完整JSON形状：{"kind":"plan","tasks":[{"id":"新任务ID","kind":"actor","actorId":"实际答话人ID","mode":"react","dependencies":["裁决任务ID"],"sourceIds":[]}],"publish":[{"taskId":"裁决任务ID","effectIndex":0}],"supersede":[]}。替换为真实ID和效果索引；react是mode，不是kind。不要将人物的任务框架写成裁决，也不要复制baseTime、baseVersion或status。`;

export const PLAYER_FRONTIER_INSTRUCTIONS = '核已就绪的玩家本人裁决和当前人物台词，按实际因果发表并接续；结果候选、台词与已发生事实分开，未处理的原话和条件保留。';

export const PLAYER_FRONTIER_RULE = `你是主持，只核本步已有玩家动作或发言的裁决，以及人物本人现在可说的台词。读完整input（含communications）、任务结果、现态与原材料；核原话的条件、所授权的动作与耗时、哪些后果真实可观察或可听见。不能把办法/意愿问答改成实际参与、不能为人物补玩家等待。无依据的额外操作、无渠道的传话、越过最早新风险或玩家选择的候选不采用，沿原授权纠正。独立工作只在玩家实际窗口内裁，不把耗时压成零。
只输出一个JSON，如{"kind":"plan","tasks":[],"publish":[],"supersede":[]}。合法裁决逐后果给{taskId,effectIndex}，按真实发生顺序；人物只给{taskId}发表当下可传递的全部speech。两路不复说、不重复publicationLedger；说了不等于做完，不代人答应。若某段话只有先接触才说得上，先满足实际前置；若已有面前的答复发生在离开前，按这个顺序发表。
在同一plan可以创建下一必要任务：实际发表以后才让接收者基于新知情回应，预声明依赖仅限真实因果。新id从nextTaskId起：actor{id,kind:"actor",actorId,mode:"act"或"react",dependencies,sourceIds}；adjudicate{id,kind:"adjudicate",question,actingEntityIds,proposalTaskIds,includePlayerAction,dependencies,sourceIds}，当前位置只读观察可添phase:"observe_now"。NPC工作先有本人尝试；不要预排未知后段。sourceIds通常空，明确引用仅限各接收者已有可读来源，不从任务结果旁路透露。新台词影响旧提案仍按原失效和review规则。
玩家候选确实建立时间窗口且当前本人proposal有attempts时，在交回前核是否有与当前局面相关、可在其本人时点独立开始的工作。若有，可同这次发表创建独立裁决，只依赖本人提案与实际前置，不把同时发生的玩家工作列作因果依赖。采用时仍须正式核对窗口、资源与观察者。在场、打算和实际工作不是一回事；若未裁或超窗，不当本轮已做，不为排空尝试拖过最早选择。
如果已有结果足以覆盖完整原意，可同plan发表结果并建narrate{id,kind:"narrate",dependencies,sourceIds,closeTurn:true}，不与后续世界任务同建，完整正文仍由后续主持验读。仍有实际授权阶段或要听的本人答案就先接续，不能用听见请求证明愿意或完成。requestReview可等下一交付步，不引用本plan尚未发表材料。坏候选用supersede整份取代，改实际范围或证据，不靠重抽或把未采用内容冒作事实。资料缺口可用原query。`;

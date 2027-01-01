import { fail } from './protocol.mjs';
import { REPORT_INSPECTION_PHASE } from './report-observation.mjs';

// 只选择当前就绪候选的验读工作面；原完整payload和采用校验不变。
export function isAdoptionReviewPhase(payload,{allowMixed=false,outsideWindowOnly=false}={}) {
  const current=payload.currentWork,handoff=payload.handoffState;
  if(payload.repair||payload.playerDecisionBoundary||!current||!handoff||!Array.isArray(payload.tasks)||
    !current.unadoptedRulingIds?.length||!payload.adoptionReviewTaskIds?.length||
    !Array.isArray(current.unpublishedSpeechTaskIds)||!allowMixed&&current.unpublishedSpeechTaskIds.length!==0||current.narrativeTaskIds?.length!==0||
    ['unresolvedTaskIds','incompleteAdoptedRulings','conflictingActors'].some(key=>handoff[key]?.length!==0)||
    payload.speechReviewQueue?.length||payload.deliveryFrontier?.length) return false;
  const expected=new Set(current.unadoptedRulingIds);
  const reviewed=new Set(payload.adoptionReviewTaskIds);
  if(expected.size!==current.unadoptedRulingIds.length||reviewed.size!==payload.adoptionReviewTaskIds.length||
    payload.adoptionReviewTaskIds.some(id=>!expected.has(id))) return false;
  const targets=payload.adoptionReviewTargets;
  if(targets?.version!==payload.version||!Array.isArray(targets.tasks)||targets.tasks.length!==reviewed.size||
    new Set(targets.tasks.map(row=>row.taskId)).size!==reviewed.size||targets.tasks.some(row=>!reviewed.has(row.taskId))) return false;
  const byId=new Map(payload.tasks.map(task=>[task.id,task]));
  if(current.unpublishedSpeechTaskIds.some(id=>{
    const task=byId.get(id);
    return task?.kind!=='actor'||task.status!=='resolved'||task.result?.kind!=='proposal'||!task.result.speech?.length||
      payload.publicationLedger?.includes(`${id}:speech`);
  }))return false;
  if(outsideWindowOnly){
    if(current.unpublishedSpeechTaskIds.length||![...expected].every(id=>{
      const task=byId.get(id);
      return task?.withinPlayerWindow===false&&task.advancesPlayerTime===false&&task.endsAt>payload.time;
    }))return false;
  }else if(![...expected].some(id=>byId.get(id)?.withinPlayerWindow===true||byId.get(id)?.advancesPlayerTime===true)) return false;
  return [...expected].every(id=>{
    const task=byId.get(id);
    return task?.kind==='adjudicate'&&task.status==='resolved'&&task.result?.kind==='ruling';
  });
}

export const TIME_FRONTIER_RULE=`你是主持：当前所有待采用裁决都结束于已采用的玩家时间窗口之外。输入time是已实际到达的时点，任务endsAt是各真实候选结束时点，候选此刻不能发表。先只决定如何处理这个时间边界，不重跑已核事件。
完整input若确实授权时间推进且仍未用完，沿原格式排一项玩家时间裁决，保对应NPC候选等真实窗口先采用；只等到原话明确允许的最早终点／更早真实新选择，不把拟议时长当实际时长。玩家只要一个答复、要求查看或未明确等待，不凭NPC耗时增加授权。
没有足够授权时，沿原plan取代不能发表的候选，按已发表可见事实交回；仍有必要且确实不同、在现窗口可完成的工作才另排，不能改编号重裁相同动作或为过门将一分钟写成零。不能把尚未发生的检查、私人结果或还未说出口的答复写进交付。以后实际采用私密查看，仍由本人收到后再报告。
除另有明确的deliver交付出口，输出完整plan：{"kind":"plan","tasks":[],"publish":[],"supersede":[]}。要取代时用实际任务ID，如"supersede":["t3"]，不填reason。用nextTaskId，adjudicate按原任务形状；切换到交回时可排{"kind":"narrate","id":"实际nextTaskId","dependencies":[],"sourceIds":[],"closeTurn":true}，不写instruction，不在本步finish。需要更旧事实时沿原query用当前version及准确sourceIds／entityIds补查。`;

export const TIMED_DELIVERY_FIELD_REPAIR = '上次没有启动叙事或采用候选。repair.details.field 是不能给叙事任务的字段；若已有实际答复足以交回，走本步既有 deliver，显式取代越窗候选，或按 allowedFields 重交合法计划。不要把自由撰稿说明转入其他字段，不改变已发表答复、玩家时间、原话限制或独立终审。';
export const TIMED_SUPERSEDE_FIELD_REPAIR = '上次没有启动叙事或采用候选。只用实际任务ID列原取代决定，如"supersede":["t3"]，不带reason。重交合法计划，保当前时间、已发表事实和独立终审；不能发表越窗候选。';

// 本步不让无关台词抢在眼前世界后果之前形成新历史。纯采用旧入口不改。
export function preflightMixedAdoption(plan,candidateIds,decisionClosure) {
  const candidates=new Set(candidateIds);
  const superseded=plan.supersede.map(row=>typeof row==='string'?row:row.taskId);
  const [draft]=plan.tasks;
  const closes=decisionClosure&&plan.tasks.length===1&&draft.kind==='narrate'&&draft.closeTurn===true&&
    draft.revisionOf===undefined&&draft.dependencies.length===1&&draft.dependencies[0]===decisionClosure.taskId&&
    draft.sourceIds.length===0&&superseded.length===0&&plan.requestReview===undefined&&
    plan.publish.length===decisionClosure.effectCount;
  if((plan.tasks.length&&!closes)||plan.finish!==undefined||plan.convey!==undefined||plan.review?.length||
    (!plan.publish.length&&!superseded.length)||plan.publish.some(row=>!candidates.has(row.taskId))||
    superseded.some(id=>!candidates.has(id)))
    fail('PLAN_INVALID','混合采用步只处理已给出的世界候选：发表合法后果或取代坏候选；不发表尚未核对的本人台词或新建任务',
      {kind:'mixed_adoption_frontier',candidateIds:[...candidates]});
  return closes === true;
}

// A world ruling may itself deliver the actor's exact pending text. This is not a second publication.
export function mixedDecisionClosure(payload) {
  const {unadoptedRulingIds,unpublishedSpeechTaskIds}=payload.currentWork;
  if(unadoptedRulingIds.length!==1||unpublishedSpeechTaskIds.length!==1)return;
  const task=payload.tasks.find(row=>row.id===unadoptedRulingIds[0]);
  const proposal=payload.tasks.find(row=>row.id===unpublishedSpeechTaskIds[0]);
  const decision=task.result.playerDecision;
  const choice=decision&&task.result.effects[decision.effectIndex];
  const playerId=payload.work.play.playerEntityId;
  const invalidated=[...(task.proposalInvalidation?.onAdoption??[]),...Object.values(task.proposalInvalidation?.byEffect??{}).flat()];
  if(choice?.channel!=='observed'||!choice.readerVisible||!choice.observers.includes(playerId)||
    !task.proposalTaskIds.includes(proposal.id)||!invalidated.includes(proposal.id))return;
  const speech=proposal.result.speech;
  const told=task.result.effects.filter(row=>row.channel==='told');
  if(told.length!==speech.length||new Set(speech.map(row=>row.text)).size!==speech.length||
    new Set(told.map(row=>row.text)).size!==told.length||!speech.every(row=>row.recipients.length===1&&row.recipients[0]===playerId)||
    !told.every(row=>row.speakerId===proposal.actorId&&row.readerVisible&&row.observers.length===1&&row.observers[0]===playerId&&
      speech.some(line=>line.text===row.text)))return;
  return {taskId:task.id,decisionEffectIndex:decision.effectIndex,effectCount:task.result.effects.length};
}

// Only used after entering the adoption frontier; a mobility or temporal result still needs its own continuation decision.
export function canOfferAdoptionClosure(payload) {
  const { unadoptedRulingIds, unpublishedSpeechTaskIds } = payload.currentWork;
  if (unadoptedRulingIds.length !== 1 || unpublishedSpeechTaskIds.length) return false;
  const { result, phase } = payload.tasks.find(task => task.id === unadoptedRulingIds[0]);
  if (phase===REPORT_INSPECTION_PHASE) return false;
  if (result.advanceMinutes !== 0 || result.completedScheduleIds.length) return false;
  if (!result.stateChanges.length) return true;
  if (result.playerDecision) return false;
  const playerId = payload.work.play.playerEntityId;
  return result.stateChanges.every(({ entityId, locationId, effectIndex }) => {
    if (entityId === playerId) return false;
    const actor = payload.current[entityId];
    const before = actor ?? payload.entityStates[entityId];
    if (!before) return false;
    if (locationId === undefined || locationId === before.locationId) return true;
    if (actor || before.locationId !== undefined || locationId !== payload.current[playerId].locationId) return false;
    const effect = result.effects[effectIndex];
    return effect?.channel === 'observed' && effect.readerVisible && effect.observers.includes(playerId) &&
      effect.entityIds.includes(entityId);
  });
}

// Same-location wait only: a return trip or a new player choice still needs its own stage.
export function waitObservationContinuation(payload) {
  const {unadoptedRulingIds,unpublishedSpeechTaskIds}=payload.currentWork;
  if(unadoptedRulingIds.length!==1||unpublishedSpeechTaskIds.length)return undefined;
  const task=payload.tasks.find(row=>row.id===unadoptedRulingIds[0]);
  const playerId=payload.work.play.playerEntityId;
  if(task.playerScope?.kind!=='wait'||!task.advancesPlayerTime||task.result.advanceMinutes<=0||task.result.playerDecision||
    task.result.completedScheduleIds.length||task.actingEntityIds.length!==2||!task.actingEntityIds.includes(playerId))return undefined;
  const actorId=task.actingEntityIds.find(id=>id!==playerId);
  const location=payload.current[actorId]?.locationId;
  if(!location||location!==payload.current[playerId]?.locationId||task.result.stateChanges.some(change=>
    change.locationId!==undefined&&change.locationId!==(payload.current[change.entityId]??payload.entityStates[change.entityId])?.locationId))return undefined;
  const privateEffects=task.result.effects.flatMap((effect,index)=>!effect.readerVisible&&effect.channel==='observed'&&
    effect.observers.length===1&&effect.observers[0]===actorId?[index]:[]);
  if(!privateEffects.length)return undefined;
  return {taskId:task.id,actorId,privateEffects,effectCount:task.result.effects.length};
}

export function localObservationContinuation(payload) {
  const {unadoptedRulingIds,unpublishedSpeechTaskIds,actorProposalTaskIds}=payload.currentWork;
  if(unadoptedRulingIds.length!==1||unpublishedSpeechTaskIds.length||!canOfferAdoptionClosure(payload))return;
  const task=payload.tasks.find(row=>row.id===unadoptedRulingIds[0]);
  const playerId=payload.work.play.playerEntityId;
  const [actorId]=task.actingEntityIds;
  const location=payload.current[actorId]?.locationId;
  const result=task.result;
  if(task.includePlayerAction||task.actingEntityIds.length!==1||actorId===playerId||!location||
    location!==payload.current[playerId]?.locationId||task.baseTime!==payload.time||result.advanceMinutes!==0||
    result.playerDecision||result.completedScheduleIds.length||task.proposalTaskIds.length!==1||
    !actorProposalTaskIds.includes(task.proposalTaskIds[0])||!payload.tasks.some(row=>row.id===task.proposalTaskIds[0]&&
      row.kind==='actor'&&row.actorId===actorId&&row.status==='resolved'&&row.result?.kind==='proposal'&&row.result.attempts.length))return;
  const privateEffects=[],visibleEffects=[];
  for(const [index,effect] of result.effects.entries()){
    if(effect.channel!=='observed')return;
    if(effect.readerVisible&&effect.observers.includes(playerId))visibleEffects.push(index);
    else if(!effect.readerVisible&&effect.observers.length===1&&effect.observers[0]===actorId)privateEffects.push(index);
    else return;
  }
  if(!privateEffects.length||!visibleEffects.length)return;
  return {taskId:task.id,actorId,privateEffects,visibleEffects,effectCount:result.effects.length};
}

export function preflightObservationContinuation(plan,option) {
  if(!plan.tasks.length)return;
  const [actor]=plan.tasks;
  const effects=new Set(plan.publish.filter(row=>row.taskId===option.taskId).map(row=>row.effectIndex));
  if(plan.tasks.length!==1||actor.kind!=='actor'||actor.actorId!==option.actorId||actor.mode!=='react'||
    actor.dependencies.length!==1||actor.dependencies[0]!==option.taskId||effects.size!==option.effectCount||
    plan.supersede.some(row=>(typeof row==='string'?row:row.taskId)===option.taskId))
    fail('PLAN_INVALID',option.visibleEffects?'同地观察的同批本人接续须完整发表该裁决，再由实际观察者依赖它回应':
      '等待观察的同批本人接续须完整发表该裁决，再由实际观察者依赖它回应');
}

const adoptionRule = (mayClose,mayReact=false) => `你是唯一主持，本步${mayClose ? '先验读单项即时候选，选择合法采用或取代。只有采用并发表后即可兑现完整的玩家请求，才可在同plan排交付正文。' : `只验读已收到的世界候选并选择合法采用或取代，不同时规划尚未发生的返场或正文；只有inspect_for_report${mayReact?'或明确列出的waitObservationContinuation':''}可同次排采用后的本人接续任务，不先写报告。`}原完整input/资料/任务/版本/人物自主意愿保持。
只返回一个完整JSON对象：{"kind":"plan","tasks":[],"publish":[],"supersede":[],"adoptionReviews":[]}。资料不足仍可用原query；version取payload.version，sourceIds是要读的实际来源。没有自由说明，不复抄全场或规划以后步骤。
adoptionReviewTaskIds只是可核候选，不是全部必须通过的清单；不是已发生。对你选择首次采用的每份裁决，先核本人具体attempt索引、关键资源实际已有依据、baseTime/advanceMinutes/endsAt、玩家当前窗口和各effect真实观察者。本人attempt授权可做什么，具体起点/耗时取任务及ruling，不把裁决耗时写成本人曾承诺的分钟数。别人的请求、本人speech/intention、作者日程不增加attempt；台词/belief/计划不证明取得工具；亲见途中过程与返回时附近人看到抵达须分开。未实际报告不给远处人物新知情。没有新风险且原等待仍未兑现，保后段待下一实际观察/本人接续；尚未返场本身不是新条件结束理由。
较早玩家可感知新风险/选择先按原input组织到该点，不用较长任务先扩窗；不能忽略已有playerDecisionBoundary。若已有resolved且原input确实授权的玩家动作/等待候选，可在同plan先发表该玩家候选建立实际窗口，再核落在其内的NPC结果；只说过要等、未采用窗口或尚未创建的新等待都不是当前窗口，不自动加等、改短耗时或倒填起点。没有新条件的独立同窗候选可同plan核多份，不强制逐人串行。错误/越范围候选在首次发表前明确supersede，不签后再修已发生历史。有效旧本人决定不重抽。
取代前先定位原候选的具体错误或范围差异；没有新材料/本人尝试/真实条件时，不用supersede再抽取相反结果。开放搜索可发现作者未预先枚举的普通物件，搜索所得不是搜索前就必须持有的工具；发现不等于已经使用或测量。原被取代结果仍可读用于比较，不能发表为已发生历史。
publish裁决用{"taskId":"t4","effectIndex":0}，每个后果按准确索引、不能重复publicationLedger；首次采用后所有后果最终都要投递，隐藏后果也不省。一个plan可完整发表多份独立候选。${mayClose ? '若本步采用并完整发表全部后果后即可交回选择，tasks可只排一个{"id":"下一任务ID","kind":"narrate","dependencies":["已采用裁决ID"],"sourceIds":[],"closeTurn":true}，依赖只列该裁决，不把发表后可能过期的本人提案列成依赖；先前台词可引已发表可读ID，当次新发表的叙事来源用裁决任务ID或留空，不猜材料编号。由叙事另写、主持另次验读。若还需本人接续或处理原话后段，保持tasks:[]。不在本步给finish。' : '本步不发表新建任务、不给narrate或finish，不机械把所有候选排空才结束原请求。采用inspect_for_report时可同批排对应人物actor，dependencies及sourceIds引该裁决任务ID，私密观察只发给本人，不发给报告接收人；本人接续后才发表真实报告。'}
首次采用含NPC尝试的候选，同plan给adoptionReviews每份：{taskId,version:当前payload.version,timeBasis:"具体实际起点/耗时/玩家窗口依据",effects:[{effectIndex,attemptRefs:[{taskId:本人proposal任务ID,attemptIndex:实际attempt索引}],resourceSourceIds:[],resourceEvidence:[{name:"具体物件",sourceId:"同一资源来源ID",quote:"该来源含name的逐字原文"}],stateChangeIndices:[],basis:"该后果具体对应何本人尝试/资源/观察渠道"}]}。逐一覆盖该裁决全部effects和stateChanges，不能只核本次发表的一项。主动NPC状态须同effect中关联该本人真实attempt；stateChangeIndices与change.effectIndex准确一致。资源来源只用已有setting/event/state，每个非空资源来源须同effect逐字引句；无需新工具可资源两数组空并给具体依据。不把资源证据放plan顶层，不由宿主代签。
${mayClose ? '如不交付，下一原主持根据实际发表的新观察和原话组织接续。' : '选择采用或取代后，下一原主持根据实际发表的新观察/原等待继续组织本人接续，'}不在本plan预排未来发言或自动新增行动。输出仍过全部原副作用前校验，错误不自动删改。`;

export const ADOPTION_REVIEW_RULE = adoptionRule(false);
export const WAIT_OBSERVATION_ADOPTION_RULE = adoptionRule(false,true) + `
waitObservationContinuation是本步额外允许的同批接续，并非要求报告。若原input确实要听刚才查看的结果，可在同一plan完成采用核对、publish该taskId全部后果，再排一个{"id":"下一任务ID","kind":"actor","actorId":"waitObservationContinuation.actorId所指人物","mode":"react","dependencies":["本裁决taskId"],"sourceIds":[]}。依赖只列这份裁决，不依赖会因观察而过期的旧提案；只让观察者本人收到其新知情，本步不写台词或正文。如无需本人报告，原采用或取代照常，不加任务。`;
export const ADOPTION_CLOSURE_RULE = adoptionRule(true);
export const LOCAL_OBSERVATION_ADOPTION_RULE=`localObservationContinuation列单一本人裁决的已就绪候选。若完整原话还需要此人报告其刚才的私密观察，不能用可见伴随动作或过去的玩家见闻替代。此时不排正文。这是本采用步允许本人接续的例外：在同一plan保原adoptionReviews和全部publish，另排一个{"id":"下一任务ID","kind":"actor","actorId":"实际观察者ID","mode":"react","dependencies":["本裁决taskId"],"sourceIds":[]}。新任务只依赖本裁决、不依赖将过期的旧提案。保留可见伴随动作及原状态效果，不把只给本人的观察转成公开，不先写其答话。若原话并不需要报告，仍按原采用、取代或交付规则处理。`;
export const REJECT_AND_DELIVER_RULE = '如果该唯一 NPC 候选不成立，而已经实际发表给玩家的本人答复足以交回完整原话，可以只输出{"kind":"deliver","publish":[],"supersede":["应取代的裁决ID"]}。宿主使用现有交付命令补闭合正文的 ID 和字段；不接受或发表该候选，不自动完成原意。不必补 requestReview；若原核对已启用，仍在终审按原契约核对，不把 version 写进核对项。仍需玩家授权阶段或本人观察后的报告时不用这个出口。';
export const ADOPTION_REVIEW_INSTRUCTIONS='只验当前真实候选的采用/取代；不混排未来返场/报告/正文。完整原等待仍保留，采用不是整轮完成。';
export const ADOPTION_CLOSURE_INSTRUCTIONS='先核即时候选能否采用。对照完整原话；只有采用并实际发表全部后果就兑现原请求时才同批排交付正文。采用并不等于整轮完成，不略过必要的动作、观察或本人答复。';
export const MIXED_ADOPTION_INSTRUCTIONS='已有世界候选必须先作一次采用/取代选择，publish和supersede只列这些候选；不要发表另列的本人台词，或新建任务、finish。请至少选择一个真实候选。候选台词中的“已经做了”不是实际世界状态；本步处理真实观察后再决定是否让本人接续。';
export const MIXED_DECISION_CLOSURE_RULE='mixedDecisionClosure 是仅此采用步的交付例外：候选有玩家实际亲见的新选择，且其 told 已逐字承载全部待发本人答话；仍须核对候选、实质选择、真实接触、合法时间及全部后果，不能预签。若合法采用并完整发表即可把选择交回，用同一普通 plan 列全部 publish、adoptionReviews，tasks 仅排一个 {"id":"nextTaskId的实际值","kind":"narrate","dependencies":["该裁决taskId"],"sourceIds":[],"closeTurn":true}。不单独再发本人台词，不给 requestReview 或 finish。真正发表后才写正文，独立终审使用已发表来源逐段核原请求。还欠实际送达、本人接续、或候选不成立时，不排正文，按原采用或取代路径。';

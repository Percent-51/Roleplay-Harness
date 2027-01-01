import { copy } from './protocol.mjs';
import { isDeepStrictEqual } from 'node:util';

function referencedIds(value,selected) {
  if(!value||typeof value!=='object')return;
  if(Array.isArray(value)){for(const item of value)referencedIds(item,selected);return;}
  for(const [key,item] of Object.entries(value)){
    if(key==='sourceIds'&&Array.isArray(item))for(const id of item)selected.add(id);
    else if(key==='sourceId'&&typeof item==='string')selected.add(item);
    else referencedIds(item,selected);
  }
}

const INDEX_FIELDS=['id','kind','entityIds','version','time','activityWindow','temporalScope','access','knownBy','public','readerVisible',
  'speakerId','holderId','stance','truthStatus','replacedBy'];

function previousRequestPrefix(all,requestId) {
  const previous=[...all].reverse().find(row=>row.id.includes(':material:')&&!row.id.startsWith(`${requestId}:material:`));
  return previous?.id.slice(0,previous.id.lastIndexOf(':material:'));
}

// The first planning step uses the current facts, not the transitive provenance graph.
export function hostOpeningMaterials(all,requestId) {
  const previous=previousRequestPrefix(all,requestId);
  const latestState=new Map();
  for (const row of all) if (row.kind==='state') for (const id of row.entityIds) latestState.set(id,row.id);
  const states=new Set(latestState.values());
  return all.filter(row=>row.kind==='setting'||row.id==='scene:initial'||states.has(row.id)||
    row.id.startsWith(`${requestId}:material:`)||previous&&row.id.startsWith(`${previous}:material:`));
}

// First planning sees authored text once, through the cited and time-stamped material.
export function hostOpeningWorkView(work,materials) {
  const byId=new Map(materials.map(row=>[row.id,row]));
  const facts=work.facts.filter(fact=>{
    const source=byId.get(`fact:${fact.id}`);
    return source?.kind!=='setting'||source.text!==fact.text||source.time!==work.initial.time||
      source.temporalScope!==fact.temporalScope;
  });
  const {summary,...initial}=work.initial;
  const scene=byId.get('scene:initial');
  return {...work,facts,initial:scene?.kind==='event'&&scene.text===summary&&scene.time===initial.time?initial:work.initial};
}

// Deduplicate only against full original text actually present in this host packet.
// An index, a newer state or a source with changed ACL cannot replace authored content.
export function hostSourcedWorkView(payload) {
  const work=payload.work;
  const sources=[...payload.materials,...(payload.queryReplies??[]).flatMap(reply=>reply.result?.items??[])];
  const byId=new Map(sources.map(row=>[row.id,row]));
  const facts=work.facts.filter(fact=>{
    const source=byId.get(`fact:${fact.id}`);
    return source?.kind!=='setting'||source.text!==fact.text||source.time!==work.initial.time||
      source.temporalScope!==fact.temporalScope||!isDeepStrictEqual(source.entityIds,fact.entityIds)||
      source.access?.public!==(fact.visibility==='public')||source.access.readerVisible!==fact.readerVisible||
      !isDeepStrictEqual(source.access.knownBy,fact.knownBy);
  });
  const {summary,...initial}=work.initial,scene=byId.get('scene:initial');
  const sceneEntities=[...new Set([initial.locationId,work.play.playerEntityId,...initial.present,...(initial.visibleEntityIds??[])])];
  const fullOpening=typeof summary==='string'&&scene?.kind==='event'&&scene.text===summary&&scene.time===initial.time&&scene.temporalScope===undefined&&
    isDeepStrictEqual(scene.entityIds,sceneEntities)&&scene.access?.public===false&&scene.access.readerVisible===true&&
    isDeepStrictEqual(scene.access.knownBy,[work.play.playerEntityId,...initial.present]);
  return {...payload,work:{...work,facts,initial:fullOpening?initial:work.initial}};
}

// Only authored private background changes presentation; the actual material and ACL remain intact.
export function hostBackgroundPacketView(work,payload,{allMaterials,queriedSourceIds=[]}) {
  if(!Array.isArray(payload.work?.facts)||!Array.isArray(payload.materials))return payload;
  const npcIds=new Set(work.characters.map(actor=>actor.id));
  const intentions=new Set((work.schedule??[]).map(row=>row.intentFactId));
  const byId=new Map(allMaterials.map(row=>[row.id,row]));
  const backgrounds=work.facts.flatMap(fact=>{
    if(fact.visibility!=='restricted'||fact.readerVisible||fact.temporalScope!==undefined||
      intentions.has(fact.id)||!fact.knownBy.some(id=>npcIds.has(id)))return [];
    const source=byId.get(`fact:${fact.id}`);
    if(source?.kind!=='setting'||source.text!==fact.text||source.time!==work.initial.time||
      source.temporalScope!==fact.temporalScope||source.access?.public!==false||source.access.readerVisible!==false||
      !isDeepStrictEqual(source.entityIds,fact.entityIds)||!isDeepStrictEqual(source.access.knownBy,fact.knownBy))return [];
    return [source];
  });
  if(!backgrounds.length)return hostSourcedWorkView(payload);
  const current=new Set(queriedSourceIds);
  // Read receipts and current references keep needed original text, not every authored biography.
  for(const [key,value] of Object.entries(payload))
    if(!['work','materials','materialIndex','queryReplies'].includes(key))referencedIds(value,current);
  const materialIds=new Set(payload.materials.map(row=>row.id));
  const ids=new Set(backgrounds.map(row=>row.id));
  const indexed=backgrounds.filter(row=>!current.has(row.id));
  const indexIds=new Set(indexed.map(row=>row.id));
  const materialIndex=indexed.map(row=>({...Object.fromEntries(INDEX_FIELDS.filter(key=>row[key]!==undefined)
    .map(key=>[key,copy(row[key])])),backgroundCatalog:true}));
  for(const row of payload.materialIndex??[])if(!ids.has(row.id))materialIndex.push(row);
  const replyIds=new Set((payload.queryReplies??[]).flatMap(reply=>(reply.result?.items??[])
    .filter(row=>ids.has(row.id)&&row.kind==='setting'&&row.text===byId.get(row.id).text).map(row=>row.id)));
  const materials=payload.materials.filter(row=>!ids.has(row.id)||!indexIds.has(row.id)&&!replyIds.has(row.id));
  // A queried source remains available in later host phases without a compulsory second lookup.
  for(const row of backgrounds)if(current.has(row.id)&&!materialIds.has(row.id)&&!replyIds.has(row.id))materials.push(copy(row));
  const factIds=new Set(backgrounds.map(row=>row.id.slice('fact:'.length)));
  return hostSourcedWorkView({...payload,work:{...payload.work,facts:payload.work.facts.filter(fact=>!factIds.has(fact.id))},
    materials,materialIndex});
}

export function hostNarrativeReviewMaterials(all,payload,requestId,readable,repairPlan) {
  const reply=payload.currentActionReply;
  const selected=new Set(payload.worldHandoff?.waitStop?currentTurnMaterialIds(all.filter(row=>readable.has(row.id)),requestId):
    payload.spokenReplyBeforeWait?spokenReplyBeforeWaitSources(payload.spokenReplyBeforeWait):
    payload.boundedWaitDelivery?currentTurnMaterialIds(all.filter(row=>readable.has(row.id)),requestId):
    reply?[...reply.observedSourceIds,...reply.toldSourceIds]:payload.currentReplies?
    currentDialogueSources(all,requestId):payload.currentObservation?payload.currentObservation.sourceIds:payload.orderedActionEvidence?
      currentTurnMaterialIds(all.filter(row=>row.access.readerVisible),requestId):
      hostOpeningMaterials(all,requestId).map(row=>row.id));
  referencedIds(payload.tasks.find(row=>row.id===payload.narrativeReview.taskId),selected);
  referencedIds(payload.narrativeReview,selected);
  referencedIds(payload.requestReview,selected);
  referencedIds(repairPlan,selected);
  if(payload.worldHandoff?.waitStop)referencedIds(payload.worldHandoff,selected);
  for(const ids of Object.values(payload.npcActionSequence??{}))for(const id of ids)selected.add(id);
  return all.filter(row=>selected.has(row.id));
}

export function currentTurnMaterialIds(all,requestId) {
  return all.filter(row=>row.id.startsWith(`${requestId}:material:`)).map(row=>row.id);
}

// The player's actual action followed a visible NPC prerequisite; dependencies alone do not prove occurrence.
export function orderedActionEvidence({task,boundary,playerId,tasks,applied,publications,readable}) {
  if(task?.closeTurn!==true||boundary)return;
  const found=[];
  for(const actionId of applied){
    const action=tasks.get(actionId);
    if(action?.playerScope?.kind!=='act'||action.includePlayerAction!==true||
      action.actingEntityIds.length!==1||action.actingEntityIds[0]!==playerId||
      action.result?.kind!=='ruling'||action.result.advanceMinutes<=0)continue;
    for(const id of action.dependencies){
      const earlier=tasks.get(id);
      if(!applied.has(id)||earlier?.kind!=='adjudicate'||earlier.includePlayerAction!==false||
        earlier.actingEntityIds.length!==1||earlier.actingEntityIds[0]===playerId||earlier.result?.advanceMinutes!==0||
        !earlier.proposalTaskIds.length||!earlier.result?.stateChanges.length)continue;
      const indices=taskId=>publications.flatMap((row,index)=>row.taskId===taskId&&row.channel==='observed'&&
        readable.has(row.sourceId)&&row.recipients.includes(playerId)?[index]:[]);
      const prerequisite=indices(id), following=indices(actionId);
      if(prerequisite.length&&following.length&&prerequisite.at(-1)<following[0])found.push({
        prerequisiteSourceIds:prerequisite.map(i=>publications[i].sourceId),
        followingSourceIds:following.map(i=>publications[i].sourceId),
      });
    }
  }
  return found.length===1?found[0]:undefined;
}

export const ORDERED_ACTION_NARRATIVE_RULE='orderedActionEvidence 是本轮已发表的实际先后：prerequisiteSourceIds 是玩家亲见的前置，followingSourceIds 是随后玩家实际行动与亲见。依发表顺序交事和当下停点；人物的台词按实际说出的时点和归属。移动或受阻只写已知结果，不补围观人物动作；无法判断故障／原因，不能写成确定出了某类故障但不知道细节。条件式折返不写成已承诺折返。只在旧事实仍影响眼前行动或判断时按准确来源补查，不再重播场景或旧记忆。';

export function npcActionSequence({task,boundary,playerId,tasks,applied,publications,readable}) {
  if(task?.closeTurn!==true||boundary)return;
  const visible=publications.filter(row=>readable.has(row.sourceId)&&row.recipients.includes(playerId));
  const sequences=[];
  for(const id of applied){
    const ruling=tasks.get(id), result=ruling?.result;
    if(ruling?.kind!=='adjudicate'||ruling.includePlayerAction!==false||ruling.actingEntityIds.length!==1||
      ruling.proposalTaskIds.length!==1||result?.kind!=='ruling'||result.advanceMinutes!==0||result.playerDecision)continue;
    const [actorId]=ruling.actingEntityIds;
    const prior=tasks.get(ruling.proposalTaskIds[0]);
    if(actorId===playerId||prior?.kind!=='actor'||prior.actorId!==actorId||!prior.result?.attempts?.length)continue;
    const actions=visible.flatMap((row,index)=>row.taskId===id&&row.channel==='observed'?[index]:[]);
    if(!actions.length||!actions.some(i=>result.stateChanges.some(row=>row.entityId===actorId&&row.effectIndex===visible[i].effectIndex)))continue;
    const before=visible.slice(0,actions[0]).filter(row=>row.taskId===prior.id&&row.channel==='told');
    const after=visible.slice(actions.at(-1)+1).filter(row=>{
      const speaker=tasks.get(row.taskId);
      return row.channel==='told'&&speaker?.kind==='actor'&&speaker.mode==='react'&&speaker.actorId===actorId&&
        speaker.id!==prior.id&&speaker.dependencies.includes(id);
    });
    if(before.length&&after.length)sequences.push({beforeSpeechSourceIds:before.map(row=>row.sourceId),
      actionSourceIds:actions.map(i=>visible[i].sourceId),afterSpeechSourceIds:after.map(row=>row.sourceId)});
  }
  return sequences.length===1?sequences[0]:undefined;
}

export const NPC_ACTION_SEQUENCE_RULE='npcActionSequence 是同一人物已经交付给玩家的先后：beforeSpeechSourceIds 是行动前实际说出的话，保仍影响玩家决定的承诺或条件；actionSourceIds 是接着实际被玩家观察到的动作及后果；afterSpeechSourceIds 是本人随后实际送达的报告。即使都在同一分钟也按此因果写、按此验读。先前承诺不能省成直接做了；后报告不能提前，也不能据报告补出未发表的动作或仅本人知道的感受。保完整玩家原话和仍实际相关的其他可见结果。';

export function currentDialogueSources(all,requestId) {
  const prefix=`${requestId}:material:`;
  return all.filter(row=>row.kind==='told'&&row.id.startsWith(prefix)).map(row=>row.id);
}

export function isImmediateObservationRuling(ruling,playerId) {
  const result=ruling?.result;
  if(ruling?.phase==='observe_now')return isCurrentObservationOnly(ruling,playerId)&&!result.playerDecision;
  return ruling?.includePlayerAction===true&&ruling.playerScope?.kind==='act'&&
    ruling.actingEntityIds.length===1&&ruling.actingEntityIds[0]===playerId&&result?.kind==='ruling'&&
    result.advanceMinutes===0&&!result.playerDecision&&!result.completedScheduleIds.length&&
    result.stateChanges.every(change=>change.entityId===playerId)&&
    result.effects.some(effect=>effect.channel==='observed'&&effect.readerVisible&&effect.observers.includes(playerId));
}

function isCurrentObservationOnly(ruling,playerId) {
  const result=ruling?.result;
  return ruling?.phase==='observe_now'&&ruling.includePlayerAction===true&&!ruling.playerScope&&
    ruling.actingEntityIds.length===1&&ruling.actingEntityIds[0]===playerId&&!ruling.proposalTaskIds.length&&
    result?.kind==='ruling'&&result.advanceMinutes===0&&!result.stateChanges.length&&
    !result.completedScheduleIds.length&&!['worldSight','dangerAssessment','encounter','purchase','consume','transfer','lookup']
      .some(key=>result[key]!==undefined)&&result.effects.length>0&&result.effects.every(effect=>effect.channel==='observed'&&
      effect.readerVisible&&effect.observers.length===1&&effect.observers[0]===playerId);
}

export function currentObservationEvidence({task,boundary,worldHandoff,elapsedMinutes,playerId,tasks,applied,publications,readable,hasCommunications}) {
  if(task?.closeTurn!==true||worldHandoff||hasCommunications||elapsedMinutes!==0||applied.size!==1)return;
  const id=applied.values().next().value,ruling=tasks.get(id);
  if(!isCurrentObservationOnly(ruling,playerId)||[...tasks.values()].some(row=>row.id!==task.id&&row.id!==id&&row.status!=='superseded'))return;
  const decision=ruling.result.playerDecision;
  if(decision||boundary){
    if(!decision||boundary?.taskId!==id||boundary.effectIndex!==decision.effectIndex||!boundary.sourceId||
      !publications.some(row=>row.taskId===id&&row.effectIndex===decision.effectIndex&&row.sourceId===boundary.sourceId))return;
  }
  if(publications.length===ruling.result.effects.length&&publications.every(row=>row.taskId===id&&
    row.channel==='observed'&&row.recipients.length===1&&row.recipients[0]===playerId&&readable.has(row.sourceId)))
    return {sourceIds:publications.map(row=>row.sourceId)};
}

function timedObservationAdoptionRuling(ruling,playerId,time,allowPassiveObservers=false) {
  const result=ruling?.result;
  return ruling?.status==='resolved'&&ruling.baseTime===time&&ruling.includePlayerAction===true&&ruling.playerScope?.kind==='act'&&
    ruling.actingEntityIds.length===1&&ruling.actingEntityIds[0]===playerId&&!ruling.proposalTaskIds.length&&
    result?.kind==='ruling'&&result.advanceMinutes>0&&!result.playerDecision&&!result.completedScheduleIds.length&&
    result.stateChanges.every(change=>change.entityId===playerId)&&result.effects.length>0&&
    result.effects.every(effect=>effect.channel==='observed'&&effect.readerVisible&&effect.observers.includes(playerId)&&
      (allowPassiveObservers||effect.observers.length===1));
}

// Preserve the original three-argument entry point for all existing usages.
export function isTimedObservationAdoptionRuling(ruling,playerId,time) {
  return timedObservationAdoptionRuling(ruling,playerId,time);
}

// Reuse the existing single-action review role only for a plain ruling.
// Resource, scene and other mechanism payloads retain their original review path.
export function isPlainTimedObservationAdoptionRuling(ruling,playerId,time) {
  return timedObservationAdoptionRuling(ruling,playerId,time,true)&&
    Object.keys(ruling.result).every(key=>['kind','outcome','rationale','effects','stateChanges',
      'advanceMinutes','completedScheduleIds'].includes(key));
}

// Start from the narrator's own access-filtered view, never the host's broader table.
export function immediateActionView({task,boundary,elapsedMinutes,playerId,tasks,applied,publications,readable}) {
  if(task.closeTurn!==true||task.revisionOf||boundary||elapsedMinutes!==0||applied.size!==1)return;
  const rulingId=applied.values().next().value,ruling=tasks.get(rulingId);
  if(ruling?.playerScope?.kind!=='act'||ruling.actingEntityIds.length!==1||ruling.actingEntityIds[0]!==playerId)return;
  const delivered=publications.filter(row=>readable.has(row.sourceId));
  if(!delivered.some(row=>row.taskId===rulingId&&row.channel==='observed'&&row.recipients.includes(playerId)))return;
  const sourceIds=delivered.map(row=>row.sourceId);
  if(delivered.some(row=>row.channel==='told'&&row.recipients.includes(playerId)&&tasks.get(row.taskId)?.kind==='actor'))
    return {sourceIds,rule:IMMEDIATE_ACTION_REPLY_RULE};
  if(publications.every(row=>row.taskId===rulingId)&&isImmediateObservationRuling(ruling,playerId))
    return {sourceIds,rule:IMMEDIATE_OBSERVATION_RULE};
}

function timedPlayerAction({task,boundary,turnTiming,playerId,tasks,applied,publications,readable},scope='act',acceptOtherChange=()=>false) {
  if(task.closeTurn!==true||boundary||turnTiming.elapsedMinutes<=0||applied.size!==1)return;
  const ruling=tasks.get(applied.values().next().value),result=ruling?.result;
  if(ruling?.includePlayerAction!==true||ruling.playerScope?.kind!==scope||ruling.actingEntityIds.length!==1||
    ruling.actingEntityIds[0]!==playerId||ruling.proposalTaskIds.length||result?.kind!=='ruling'||
    ruling.baseTime!==turnTiming.startTime||result.advanceMinutes!==turnTiming.elapsedMinutes||
    result.playerDecision||result.completedScheduleIds.length||
    result.stateChanges.some(change=>change.entityId!==playerId&&!acceptOtherChange(change,result)))return;

  const effects=publications.filter(row=>row.taskId===ruling.id);
  if(effects.length!==result.effects.length||effects.some(row=>!readable.has(row.sourceId)))return;
  const observedSourceIds=effects.filter(row=>row.channel==='observed'&&row.recipients.includes(playerId)).map(row=>row.sourceId);
  if(!observedSourceIds.length)return;
  const other=publications.filter(row=>row.taskId!==ruling.id);
  return {ruling,effects,observedSourceIds,other};
}

export function settledPlayerWaitView(context) {
  const {task,tasks,playerId}=context;
  if(task.revisionOf||context.worldHandoff||context.hasCommunications)return;
  const action=timedPlayerAction(context,'wait');
  if(!action||action.ruling.result.outcome!=='success'||action.other.length||
    action.effects.some(row=>row.channel!=='observed'||row.recipients.length!==1||row.recipients[0]!==playerId))return;
  if([...tasks.values()].some(row=>row.id!==task.id&&row.id!==action.ruling.id&&
    (row.kind!=='adjudicate'||row.status!=='superseded')))return;
  return {sourceIds:action.observedSourceIds,rule:SETTLED_PLAYER_WAIT_RULE};
}

export function spokenReplyBeforeWaitView(context) {
  const {task,turnTiming,tasks,applied,publications,readable,playerId,speechReplyContinuations}=context;
  if(context.worldHandoff||context.hasCommunications||applied.size!==2||speechReplyContinuations?.length!==1)return;
  const [{taskId,actorTaskId,actorId}]=speechReplyContinuations;
  if(!applied.has(taskId))return;
  const action=timedPlayerAction({...context,applied:new Set([...applied].filter(id=>id!==taskId))},'wait');
  if(!action||action.ruling.result.dangerAssessment||action.ruling.result.stateChanges.some(row=>row.locationId!==undefined)||
    action.effects.some(row=>row.channel!=='observed'||row.recipients.length!==1||row.recipients[0]!==playerId))return;
  const [ask,...replies]=publications.slice(0,-action.effects.length);
  if(ask?.taskId!==taskId||ask.channel!=='told'||!ask.recipients.includes(actorId)||!readable.has(ask.sourceId)||
    !replies.length||replies.some(row=>row.taskId!==actorTaskId||row.channel!=='told'||!readable.has(row.sourceId)||
      row.recipients.length!==1||row.recipients[0]!==playerId)||
    publications.slice(-action.effects.length).some(row=>row.taskId!==action.ruling.id)||
    tasks.get(actorTaskId)?.baseTime!==turnTiming.startTime)return;
  if([...tasks.values()].some(row=>![task.id,taskId,actorTaskId,action.ruling.id].includes(row.id)&&
    !(row.kind==='narrate'&&row.status==='superseded')))return;
  return {askedSourceId:ask.sourceId,replySourceIds:replies.map(row=>row.sourceId),waitSourceIds:action.observedSourceIds};
}

export const spokenReplyBeforeWaitSources=({askedSourceId,replySourceIds,waitSourceIds})=>
  [askedSourceId,...replySourceIds,...waitSourceIds];
export const SPOKEN_REPLY_BEFORE_WAIT_RULE='spokenReplyBeforeWait 按实际发表顺序列当面问话、本人答复和后续原地等待。只写当面说和听到，不写发消息、打电话或另一次传递。交关键本人答复及实际等待止点；约定是话，不是已经碰头、出发或行动，等待不能证明别的事发生或未发生。不重抄未影响选择的旧清单。必要旧来源沿原 query 核原时点；首稿引用和修订依据仍可用。';

export function isTimedPlayerObservation(context) {
  const {task,tasks,playerId}=context;
  if(task.revisionOf||tasks.size!==2)return false;
  const action=timedPlayerAction(context);
  return Boolean(action&&!action.other.length&&action.effects.every(row=>row.channel==='observed'||
    row.channel==='told'&&action.ruling.result.effects[row.effectIndex].speakerId===playerId));
}

export function timedPlayerObservationView(context) {
  if(context.task.revisionOf)return;
  return timedObservationProjection(context,timedPlayerAction(context));
}

function timedObservationProjection(context,action,canOmitTask=row=>row.kind==='actor'&&
  ['resolved','superseded'].includes(row.status)&&row.result?.kind==='proposal') {
  const {task,tasks,playerId}=context;
  if(context.worldHandoff||context.hasCommunications)return;
  if(!action||action.other.length||action.effects.some(row=>row.channel!=='observed'||!row.recipients.includes(playerId)))return;
  // A returned proposal with no actual publication or adopted ruling cannot widen the player's view.
  if([...tasks.values()].some(row=>row.id!==task.id&&row.id!==action.ruling.id&&!canOmitTask(row)))return;
  const playerOnlyObservationSourceIds=action.effects.filter(row=>row.recipients.length===1).map(row=>row.sourceId);
  const mixedVisibility=playerOnlyObservationSourceIds.length!==action.effects.length;
  return {sourceIds:action.observedSourceIds,...(mixedVisibility?{playerOnlyObservationSourceIds}:{}),
    rule:IMMEDIATE_OBSERVATION_RULE+(mixedVisibility?'\nplayerOnlyObservationSourceIds 中是玩家独见，不写其他人也看见或据此行动。人在现场不等于知道检查细节；其余观察也不因有人在场就推定谁看到。':'')};
}

// The world already adopted both arrival and the destination's observed condition.
// Only project their published sources; a state field alone is not an observation.
export function timedArrivalObservationView(context,{from,to}) {
  const {playerId}=context;
  if(!from||!to||from===to)return;
  const witnessed=(change,result)=>{
    const effect=result.effects[change.effectIndex];
    return effect?.channel==='observed'&&effect.readerVisible&&effect.observers.includes(playerId)&&effect.entityIds.includes(to);
  };
  const action=timedPlayerAction(context,'act',(change,result)=>change.entityId===to&&
    change.locationId===undefined&&change.condition!==undefined&&witnessed(change,result));
  const result=action?.ruling.result;
  if(result?.outcome!=='success'||!result.stateChanges.some(row=>row.entityId===to)||
    !result.stateChanges.some(row=>row.entityId===playerId&&row.locationId===to&&witnessed(row,result))||
    ['worldSight','dangerAssessment','encounter','purchase','consume','transfer','lookup'].some(key=>result[key]!==undefined))return;
  const observation=timedObservationProjection(context,action,row=>row.status==='superseded');
  if(!observation)return;
  return {...observation,rule:observation.rule+'\n这次只交实际抵达与现场范围，未发表的出发地声响、灯光或人物活动不补成刚发生。'};
}

export const TIMED_OBSERVATION_JSON_RULE='本岗位的玩家正文必须是一个 JSON 对象的 text 字段，不直接输出散文。例如 {"kind":"narrative","text":"有依据的动作结果与当前选择","sourceIds":["实际所引来源ID"]}，不要照抄占位内容。缺关键依据仍可用原 query；原动作尚未兑现则按原 coordinate。格式修订先核被拒原稿和同一份材料，把无据的动作或旧景删掉，不能只把错误原文包回 JSON。';

// The story clock may advance in a local branch; distinguish player travel from NPC work or a wait.
export function timedPlayerReplyView(context) {
  // Content revisions still use the live publication ledger, not the superseded draft's account.
  const {task,turnTiming,playerId,tasks,readable}=context;
  const action=timedPlayerAction(context);
  if(!action)return;
  const {ruling,effects,observedSourceIds,other}=action, {result}=ruling;
  if(!other.length)return;
  const responder=tasks.get(other[0].taskId);
  const replySourceIds=other.filter(row=>readable.has(row.sourceId)&&row.recipients.includes(playerId)).map(row=>row.sourceId);
  if(responder?.kind!=='actor'||responder.mode!=='react'||responder.baseTime!==turnTiming.currentTime||
    !responder.dependencies.includes(ruling.id)||other.some(row=>row.taskId!==responder.id||row.channel!=='told')||
    !replySourceIds.length||
    !effects.some(row=>row.channel==='told'&&row.recipients.includes(responder.actorId)&&result.effects[row.effectIndex].speakerId===playerId))return;
  if([...tasks.values()].some(row=>row.id!==task.id&&row.id!==ruling.id&&row.id!==responder.id&&row.status!=='superseded'))return;
  const toldSourceIds=effects.filter(row=>row.channel==='told'&&result.effects[row.effectIndex].speakerId===playerId).map(row=>row.sourceId);
  return {observedSourceIds,toldSourceIds:[...toldSourceIds,...replySourceIds],replySourceIds};
}

export function narrativeWorkingSet(payload,requestId,priorSourceIds=[],immediateSourceIds) {
  const selected=new Set(immediateSourceIds??hostOpeningMaterials(payload.materials,requestId).map(row=>row.id));
  for(const id of priorSourceIds)selected.add(id);
  for(const field of ['task','requestReview','playerDecisionBoundary','revisionHistory'])referencedIds(payload[field],selected);
  for(const ids of Object.values(payload.npcActionSequence??{}))for(const id of ids)selected.add(id);
  for(const source of payload.sources)selected.add(source.id);
  const materials=payload.materials.filter(row=>selected.has(row.id));
  const included=new Set(materials.map(row=>row.id));
  const narrativeEvidence=Object.fromEntries(Object.entries(payload.narrativeEvidence).map(([key,value])=>
    [key,Array.isArray(value)?value.filter(id=>included.has(id)):value]));
  return {materials,narrativeEvidence};
}

export const NARRATIVE_WORKING_SET_RULE='materials 和 narrativeEvidence 只给本轮、紧邻前轮、可读设定、最新可读状态和实际已引原文。省略的历史不代表不存在；缺少会改变正文的既往依据时沿原 query 按准确来源ID或实体ID查，queryReplies.items 的原文可引用，照该条 kind、时点、speakerId及playerKnowledge判断，不能扩大知情。不要用旧设定或口头承诺补写本轮动作。';
export const IMMEDIATE_ACTION_REPLY_RULE='materials 默认只给本轮实际发表的玩家行动、本人答复以及任务已引的原文。写动作结果和答复，未实际发表的伴随动作不补写。若旧事实确会改变回答或选择，沿原 query 按来源ID或实体查，保原时点和归属；不要补一段现场背景才收尾。';
export const IMMEDIATE_OBSERVATION_RULE='先交付玩家这一动作实际观察到的结果，以及已发表的原话。materials 默认只给这些已发表原文和明确引用。旧事实确实影响所见或选择时可用原 query 按来源ID或实体补查；不复述无关旧事，不把此刻所见写成继续发生的变化。写清即止。';
export const CURRENT_OBSERVATION_SCOPE_RULE='只写实际观察的位置、时点与感官范围。没看见或听清不等于视野外无人、声源不存在或路已畅通；没有本轮复查，不写别处旧姿态或活动仍在眼前。确实必要的旧依据保原时点，不混入当前所见。';
export const SETTLED_PLAYER_WAIT_RULE='从本轮实际发表的等待条件、过程与截止写起；若本轮先入场，再写等待结果。materials 默认只给实际发表的观察和任务明确引用；前一轮路线已结束，不把它写成又走一遍。旧事实确实改变当前选择才按原 query 取用，保原时点。用实际截止与站位交回玩家，不补未见的打扰、睡眠恢复或后续行动。';
export const TIMED_PLAYER_REPLY_RULE='currentActionReply.observedSourceIds 是本轮已实际发表的行动结果；toldSourceIds 是实际说过的话，不是动作已开始或完成的证据。replySourceIds 是已采用玩家行动之后、在 turnTiming.currentTime 实际送达玩家的本人答复。保玩家发言与行动的实际前后（先开口再离开就照此写），再交付事后答复，不倒写成玩家离开前已听到，也不补猜传递方式或具体等候时间。人物说要再看、再做，且没有发表支持执行的行动结果，就仍写成提议或打算；以旧见闻作答保说话者、原时点和不确定性。只在需要承接当前答复时引用旧事实，可用原 query 补查。';
export const REVIEW_TIMED_PLAYER_REPLY_RULE='独立核玩家行动的已发表顺序与 replySourceIds：若正文把行动之后的本人应答倒写成行动前（如先听见答话、后来才从原排离开），不得验收；用对应实际来源要求定点修订，保玩家真正说话的原先后。若原话确要求先取得答复才离开，不能靠重排正文伪造先后，按原请求核对处理。';
export const NARRATIVE_LENGTH_GUIDANCE='没有明确篇幅偏好时，按实际回合内容定篇幅：有场面推进、多个因果阶段或重要选择的完整中文剧情，可自然写到1200–2500字。单句问答、简单动作或很快需交回决定时，几段写清即可。先写关键答复和实质变化，再展开有依据的细节；不要为了字数复述前情、新增动作、跳过已到的决定或拖长场面。';

export function hostCurrentDecisionMaterials(all,payload,requestId) {
  const selected=new Set(hostOpeningMaterials(all,requestId).map(row=>row.id));
  referencedIds(payload.tasks,selected);
  referencedIds(payload.adoptionReviewTargets,selected);
  referencedIds(payload.requestCheckpoint,selected);
  referencedIds(payload.requestReview,selected);
  referencedIds(payload.pendingObservationReports,selected);
  for(const target of payload.directSpeechTargets??[])selected.add(target.contactSourceId);
  return all.filter(row=>selected.has(row.id));
}

export function hostMaterialView(all,{requestId,tasks,compactIndex=false}) {
  const previousPrefix=previousRequestPrefix(all,requestId);
  const selected=new Set(),latestState=new Map();
  for(const row of all){
    if(row.kind==='setting'||row.id==='scene:initial'||row.kind==='belief'&&!row.replacedBy||
      row.id.startsWith(`${requestId}:material:`)||previousPrefix&&row.id.startsWith(`${previousPrefix}:material:`))selected.add(row.id);
    if(row.kind==='state')for(const id of row.entityIds)latestState.set(id,row.id);
  }
  for(const id of latestState.values())selected.add(id);
  for(const task of tasks){
    for(const id of task.sourceIds??[])selected.add(id);
    if(task.status!=='superseded')referencedIds(task.result,selected);
  }
  const byId=new Map(all.map(row=>[row.id,row]));
  const queue=[...selected];
  for(let i=0;i<queue.length;i++)for(const id of byId.get(queue[i])?.sourceIds??[]){
    if(!selected.has(id)){selected.add(id);queue.push(id);}
  }
  return {materials:all.filter(row=>selected.has(row.id)).map(copy),
    materialIndex:all.filter(row=>!selected.has(row.id)).map(row=>{
      if(compactIndex===true)return Object.fromEntries(INDEX_FIELDS.filter(key=>row[key]!==undefined).map(key=>[key,copy(row[key])]));
      const {text,...metadata}=row;return copy(metadata);
    })};
}

// 范围已知的主持工作面用同一材料类型和读权，不逐角色复制历史来源 ID。
export function hostIndexedPacket(payload) {
  const { actorSourceIds, narrativeSourceIds, narrativeEvidence, ...packet } = payload;
  return packet;
}

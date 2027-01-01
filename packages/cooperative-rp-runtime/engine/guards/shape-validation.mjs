// 通用预检职责：shape-validation；原函数、检查顺序、Error与副本语义保持。
import { validateHandoffExclusivity } from '../../npc-batch-handoff.mjs';
import { keys, fail, list, text, ids, copy } from '../../protocol.mjs';
import { ENCOUNTER_PHASE, validateEncounterTask } from '../../encounters.mjs';
import { REPORT_INSPECTION_PHASE, validateReportInspectionTask } from '../../report-observation.mjs';
import { LOOKUP_PHASE, validateLookupTask, validateLookupDeviceChange } from '../../information-access.mjs';
import { validateObservationTask } from '../../observe-now.mjs';
import { journeysEnabled } from '../../actor-journeys.mjs';
import { validateSpeechDeliveryShape } from '../../ruling-speech-delivery.mjs';
import { validateCommunicationShape } from '../../communication-receipts.mjs';
import { validatePlayerDecision } from '../../player-decision.mjs';
import { CORRECTIONS, COORDINATION_REASONS } from '../../collaboration-rules.mjs';

export function validatePlanShape(plan, playerEntityId, lookupEnabled) {
  keys(plan,['kind','tasks','publish','supersede','review','adoptionReviews','requestReview','convey','finish'],'plan');
  if(plan.kind!=='plan')fail('PLAN_INVALID','主持须返回增量计划');
  for(const row of list(plan.tasks,'plan.tasks')){
    const fields=['id','kind','dependencies','sourceIds'];
    if(row?.kind==='actor')fields.push('actorId','mode');
    else if(row?.kind==='adjudicate')fields.push('question','actingEntityIds','proposalTaskIds','includePlayerAction','phase','playerScope','replyAfterDelivery');
    else if(row?.kind==='narrate')fields.push('revisionOf','corrections','revisionChecks','closeTurn');
    else fail('TASK_INVALID','任务类型无效');
    keys(row,fields,'task');text(row.id,'task.id');ids(row.dependencies,'task.dependencies');ids(row.sourceIds,'task.sourceIds');
    if(row.closeTurn!==undefined&&typeof row.closeTurn!=='boolean')fail('TASK_INVALID','closeTurn须为boolean');
    if(row.kind==='adjudicate'){
      text(row.question,'task.question');ids(row.actingEntityIds,'task.actingEntityIds');ids(row.proposalTaskIds,'task.proposalTaskIds');
      if(row.phase===ENCOUNTER_PHASE)validateEncounterTask(row,playerEntityId);
      else if(row.phase===REPORT_INSPECTION_PHASE)validateReportInspectionTask(row,playerEntityId);
      else if(row.phase===LOOKUP_PHASE&&lookupEnabled)validateLookupTask(row,playerEntityId);
      else validateObservationTask(row,playerEntityId);
    }
    if(row.kind==='narrate'&&row.revisionOf!==undefined&&row.dependencies.includes(row.revisionOf))
      fail('REVISION_INVALID','revisionOf原正文将被取代，不能同时作为等待resolved的依赖',
        {kind:'revision_dependency',taskId:row.id,revisionOf:row.revisionOf});
    if(row.corrections!==undefined){ids(row.corrections,'task.corrections');if(row.corrections.some(code=>!CORRECTIONS.includes(code)))fail('REVISION_INVALID','corrections只能用固定原因码字符串数组');}
  }
  for(const row of list(plan.publish,'plan.publish')){keys(row,['taskId','effectIndex','dangerCue'],'publish');text(row.taskId,'publish.taskId');}
  for(const row of list(plan.supersede,'plan.supersede')){if(typeof row==='string')text(row,'supersede');else{keys(row,['taskId'],'supersede');text(row.taskId,'supersede.taskId');}}
  for(const row of list(plan.review??[],'plan.review')){keys(row,['taskId','sourceIds','decision','reasonCode'],'review');text(row.taskId,'review.taskId');ids(row.sourceIds,'review.sourceIds');}
  if(plan.finish!==undefined){keys(plan.finish,['narrativeTaskId','accepted'],'finish');text(plan.finish.narrativeTaskId,'finish.narrativeTaskId');}
}

export function validateProposal(value, work, actorContext, programTurn, materials) {
  keys(value, ['kind', 'stance', 'intention', 'speech', 'attempts', 'goals', 'beliefs',
    ...(programTurn?.hasResponses ? ['workProgramResponses'] : []),
    ...(programTurn?.hasUpdates ? ['workProgramUpdates'] : [])], 'proposal');
  if (value.kind !== 'proposal' || !['accept','refuse','undecided'].includes(value.stance)) fail('PROPOSAL_INVALID', '人物结果须明确意愿');
  text(value.intention, 'proposal.intention');
  const entities = actorContext.entities;
  const persons = new Set(entities.filter(e => e.kind === 'person').map(e => e.id));
  for (const row of list(value.speech, 'proposal.speech')) {
    keys(row, ['text','recipients'], 'speech'); text(row.text, 'speech.text'); ids(row.recipients, 'speech.recipients');
    if (!row.recipients.length || row.recipients.some(id => !persons.has(id))) fail('RECIPIENT_INVALID', '人物台词接收者无效');
  }
  for (const row of list(value.attempts, 'proposal.attempts')) {
    keys(row, ['description','targetIds',...(actorContext.journeyOptions?['journeyTo']:[])], 'attempt'); text(row.description, 'attempt.description'); ids(row.targetIds, 'attempt.targetIds');
    if (row.targetIds.some(id => !entities.some(e => e.id === id))) fail('ENTITY_INVALID', '动作目标不在本人已识别实体中');
    if (row.journeyTo!==undefined && (row.targetIds.length!==1 || row.targetIds[0]!==row.journeyTo ||
      !actorContext.journeyOptions?.some(row2=>row2.to===row.journeyTo))) fail('PROPOSAL_INVALID','离屏目的地须是本人当前可选的一条公共路线');
  }
  if(value.attempts.filter(row=>row.journeyTo!==undefined).length>1)fail('PROPOSAL_INVALID','同时只能选择一条出发行程');
  for (const goal of list(value.goals, 'proposal.goals')) text(goal, 'goal');
  if (!value.goals.length) fail('PROPOSAL_INVALID', '人物须保留自主目标');
  if (Object.hasOwn(value, 'workProgramResponses')) programTurn.validateResponses(actorContext.id, value.workProgramResponses, materials);
  if (Object.hasOwn(value, 'workProgramUpdates')) programTurn.validateUpdates(actorContext.id, value.workProgramUpdates, value, materials);
  return copy(value);
}

export function validateRuling(value, work, groundPlayerActions, strictSpeech, worldSightEnabled, task) {
  validateHandoffExclusivity(value);
  keys(value, ['kind','outcome','rationale','effects','stateChanges','advanceMinutes','completedScheduleIds','playerDecision',
    ...(work.resourcePurchases?['purchase']:[]),...(work.resourcePurchases?.consumption?['consume','handoff']:[]),
    ...(work.resourcePurchases?.placement?['transfer']:[]),
    ...(work.sceneDanger?['dangerAssessment']:[]),...(work.encounters?['encounter']:[]),...(worldSightEnabled?['worldSight']:[]),
    ...(work.informationAccess?['lookup']:[]),...(journeysEnabled(work)?['journey']:[]),'scene'], 'ruling');
  if (value.kind !== 'ruling') fail('RULING_INVALID', '裁决结果类型错误');
  if(Object.hasOwn(value,'transfer')&&['purchase','consume','encounter','dangerAssessment'].some(key=>Object.hasOwn(value,key)))
    fail('RULING_INVALID','物资位置转移须单独裁决');
  text(value.outcome, 'ruling.outcome'); text(value.rationale, 'ruling.rationale');
  if (!Number.isSafeInteger(value.advanceMinutes) || value.advanceMinutes < 0) fail('RULING_INVALID', '时间推进须为非负分钟');
  const persons = new Set(work.entities.filter(e => e.kind === 'person').map(e => e.id));
  const normalized=copy(value);
  for (const [effectIndex,effect] of list(normalized.effects, 'ruling.effects').entries()) {
    keys(effect, ['text','entityIds','observers','readerVisible','channel','speakerId',...(groundPlayerActions?['delivery','communication']:[])], 'effect');
    text(effect.text, 'effect.text'); ids(effect.entityIds, 'effect.entityIds'); ids(effect.observers, 'effect.observers');
    if (effect.entityIds.some(id => !work.entities.some(e => e.id === id)) || effect.observers.some(id => !persons.has(id))) fail('ENTITY_INVALID', '后果实体或观察者无效');
    if (typeof effect.readerVisible !== 'boolean' || !['observed','told'].includes(effect.channel)) fail('RULING_INVALID', '后果须明确知情渠道和读者可见性');
    if(strictSpeech&&(effect.channel==='told'||effect.speakerId!==undefined)&&!persons.has(effect.speakerId)){
      fail('RECIPIENT_INVALID','告知须有实际讲述人物',{kind:'ruling_speaker',effectIndex,field:'speakerId'});
    }
    if (groundPlayerActions) validateCommunicationShape(effect);
    // speakerId明示讲述者；兼容可闻发言的observed别名，不从自然语言猜测或补字段。
    if(effect.channel==='observed'&&effect.speakerId!==undefined){
      if(!persons.has(effect.speakerId))fail('RECIPIENT_INVALID','告知须有实际讲述人物');
      effect.channel='told';
    }
    if (effect.readerVisible && !effect.observers.includes(work.play.playerEntityId) && !(effect.channel === 'told' && effect.speakerId === work.play.playerEntityId)) {
      const details=strictSpeech&&effect.channel==='observed'?{kind:'ruling_observer_boundary',effectIndex,playerId:work.play.playerEntityId}:undefined;
      fail('READER_BOUNDARY','player视角不能公开其未知离屏后果',details);
    }
    if (effect.channel === 'told' && !persons.has(effect.speakerId)) fail('RECIPIENT_INVALID', '告知须有实际讲述人物');
    if (groundPlayerActions) validateSpeechDeliveryShape(effect);
  }
  validatePlayerDecision(normalized, work.play.playerEntityId);
  for (const [stateChangeIndex, change] of list(value.stateChanges, 'ruling.stateChanges').entries()) {
    keys(change, ['entityId','actorId','locationId','condition','passive','effectIndex',
      ...(strictSpeech&&work.informationAccess?['deviceAccess']:[])], 'stateChange');
    if ((change.entityId!==undefined)===(change.actorId!==undefined)) fail('RULING_INVALID','状态目标须只提供entityId或actorId一种身份字段');
    const entityId=change.entityId??change.actorId;
    const entity=work.entities.find(row=>row.id===entityId);
    if (!entity || entity.kind==='person' && entityId!==work.play.playerEntityId && !work.characters.some(actor=>actor.id===entityId)) fail('ENTITY_INVALID','状态目标无效');
    if (change.locationId !== undefined && !work.entities.some(e => e.id === change.locationId && e.kind === 'place')) fail('ENTITY_INVALID', '状态位置无效');
    if (change.condition !== undefined) text(change.condition, 'condition');
    if (change.passive !== undefined && typeof change.passive !== 'boolean') fail('RULING_INVALID','被动状态标签须为boolean');
    if (change.passive === true || entity.kind!=='person' || change.effectIndex!==undefined) {
      const effect = normalized.effects[change.effectIndex];
      if (!Number.isSafeInteger(change.effectIndex) || !effect || effect.channel !== 'observed' || !effect.entityIds.includes(entityId)) {
        const candidateEffectIndices = normalized.effects.flatMap((row,index) => row.channel==='observed' && row.entityIds.includes(entityId) ? [index] : []);
        fail('PASSIVE_CAUSE_INVALID','物理实体变更须关联针对本实体的实际观察后果',candidateEffectIndices.length ? {
          kind:'state_effect_reference',stateChangeIndex,entityId,candidateEffectIndices,
        } : undefined);
      }
    }
    if (change.locationId === undefined && change.condition === undefined) fail('RULING_INVALID', '空状态变更');
    validateLookupDeviceChange(change,entityId,work,task,normalized);
  }
  ids(value.completedScheduleIds, 'ruling.completedScheduleIds');
  if (value.completedScheduleIds.some(id => !work.schedule.some(schedule => schedule.id === id))) fail('SCHEDULE_INVALID', '不存在的日程');
  for(const change of normalized.stateChanges){change.entityId=change.entityId??change.actorId;delete change.actorId;}
  return normalized;
}

export function validateCoordination({ materials, work }, value, receiver) {
    keys(value,['kind','reasonCode','question','entityIds','sourceIds'],'coordinate');
    if(!COORDINATION_REASONS.includes(value.reasonCode))fail('COORDINATION_INVALID','共同问题须固定原因码');
    text(value.question,'coordinate.question');ids(value.entityIds,'coordinate.entityIds');ids(value.sourceIds,'coordinate.sourceIds');
    materials.requireSources(receiver,value.sourceIds);
    const allowed=receiver.role==='actor'?materials.actorContext(receiver.actorId).entities:work.entities;
    if(value.entityIds.some(id=>!allowed.some(entity=>entity.id===id)))fail('ENTITY_INVALID','协调请求实体须在接收者已识别范围');
    return copy(value);
  }

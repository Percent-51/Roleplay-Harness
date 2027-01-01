import {fail} from './protocol.mjs';

export const REPORT_INSPECTION_PHASE='inspect_for_report';
export const REPORT_INSPECTION_HOST_RULE='本人须先取得别人不能直接感知的新结果，再报告给真实接收者时：用单NPC的adjudicate phase:"inspect_for_report"，includePlayerAction:false、actingEntityIds只列观察者、proposalTaskIds只列其当前查看提案。就地私密观察先采用并发表给本人，同一采用计划可排本人接续actor，依赖和sourceIds都引该裁决任务ID；不要依赖将因新知情失效的旧提案。本人确知后才发表给实际听众的台词，不用未报告结果排正文。其他人物亲见、移动、已有台词按原入口分别处理。';
export const REPORT_INSPECTION_RULING_RULE='当前是仅给本人取得报告所需新结果的就地查看。effects只给唯一观察者本人、observed、readerVisible:false；不在裁决里说话、让别人听见或取得其尚不能直接感知的结果。不改变状态或完成日程。沿实际起点给真实耗时，不等其他工作，不替玩家扩窗。若尝试不支持独立查看，原coordinate/scope_change退回主持，不虚构读数。';

export function validateReportInspectionTask(task,playerId) {
  if (task.includePlayerAction!==false || task.actingEntityIds.length!==1 || task.actingEntityIds[0]===playerId || task.proposalTaskIds.length!==1)
    fail('TASK_INVALID','inspect_for_report只裁一个非玩家人物已提议的就地查看', {kind:REPORT_INSPECTION_PHASE,taskId:task.id});
}

export function validateReportInspectionRuling(task,ruling,proposals) {
  const observer=task.actingEntityIds[0];
  const invalid=(message)=>fail('RULING_INVALID',message,{kind:REPORT_INSPECTION_PHASE,taskId:task.id,observer});
  if (!proposals.some(p=>p.actorId===observer&&p.attempts.length)) invalid('必须先有本人实际查看尝试');
  if (!ruling.effects.length || ruling.stateChanges.length || ruling.completedScheduleIds.length || ruling.playerDecision ||
    ruling.effects.some(e=>e.channel!=='observed'||e.readerVisible||e.speakerId!==undefined||
      e.observers.length!==1||e.observers[0]!==observer))
    invalid('先只裁本人私密观察，不在本阶段移动、给他人见闻、代作报告或完成日程');
}
import { copy } from './protocol.mjs';

// schedule是本人行动意图而非环境自动事件；全局调度权仍留主持。
export function taskSchedules(schedule,task,proposals){
  const participants=new Set(proposals.filter(row=>task.actingEntityIds.includes(row.actorId)&&row.attempts?.length).map(row=>row.actorId));
  return copy(schedule.filter(row=>participants.has(row.actorId)));
}

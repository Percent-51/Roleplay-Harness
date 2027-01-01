import { copy } from './protocol.mjs';

const sameIds=(a,b)=>a.length===b.length&&a.every(id=>b.includes(id));

// 只给本轮同一批尝试的已弃候选，不把它升级为世界材料或跨轮答案缓存。
export function supersededCandidates(tasks,current,{applied}){
  return [...tasks].filter(task=>task.kind==='adjudicate'&&task.status==='superseded'&&task.result?.kind==='ruling'&&
    !applied.has(task.id)&&
    task.includePlayerAction===current.includePlayerAction&&sameIds(task.proposalTaskIds,current.proposalTaskIds)&&
    sameIds(task.actingEntityIds,current.actingEntityIds)).map(task=>({taskId:task.id,question:task.question,
      baseTime:task.baseTime,ruling:copy(task.result)}));
}

import { fail } from './protocol.mjs';

const playerSpeech = (task, playerId) => task.result?.speech?.filter(row=>row.recipients.includes(playerId)) ?? [];

function communicated(task,{playerId,records,tasks,publications}) {
  return publications.some(row=>row.channel==='told'&&row.recipients.includes(playerId)&&
    (row.taskId===task.id||tasks.get(row.taskId)?.proposalTaskIds?.includes(task.id))&&
    records.find(record=>record.id===row.sourceId)?.speakerId===task.actorId);
}

export function interruptedReply(task,observationSourceId,context,decisionBasis) {
  const {playerId,records,requestId}=context;
  if(task.mode!=='react'||!playerSpeech(task,playerId).length||communicated(task,context))return;
  const heard=records.findLast(row=>row.kind==='told'&&row.speakerId===playerId&&
    row.id.startsWith(`${requestId}:material:`)&&decisionBasis?.sources.includes(row.id));
  if(heard)return {actorId:task.actorId,actorTaskId:task.id,requestSourceId:heard.id,observationSourceId};
}

export function pendingInterruptedReplies(interrupted,tasks,context,{publish=[],supersede=[]}={}) {
  if(!interrupted.size)return [];
  const {playerId,actors}=context;
  const active=new Set(publish.filter(row=>row.effectIndex===undefined).map(row=>row.taskId));
  const dropped=new Set(supersede.map(row=>typeof row==='string'?row:row.taskId));
  const ordered=[...tasks.values()];
  return [...interrupted.values()].flatMap(row=>{
    if(!actors[playerId]?.locationId||actors[row.actorId]?.locationId!==actors[playerId].locationId)return [];
    const next=ordered.slice(ordered.findIndex(task=>task.id===row.actorTaskId)+1).findLast(task=>
      task.kind==='actor'&&task.mode==='react'&&task.actorId===row.actorId&&task.status==='resolved'&&!dropped.has(task.id));
    if(next&&(!playerSpeech(next,playerId).length||communicated(next,context)||active.has(next.id)))return [];
    return [{...row,...(next?{replyTaskId:next.id}:{})}];
  });
}

export function preflightInterruptedReplies(plan,interrupted,tasks,context) {
  if(plan.finish?.accepted!==true&&!plan.tasks.some(row=>row.kind==='narrate'&&row.closeTurn===true))return;
  const pending=pendingInterruptedReplies(interrupted,tasks,context,plan);
  if(pending.length)fail('PLAN_INVALID','已听到原话的近旁本人答复因新观察过期；先让本人接续，实际发表仍可说的答复或保其沉默，不替玩家等待',
    {kind:'interrupted_direct_reply',pending});
}

export const INTERRUPTED_REPLY_RULE='interruptedReplies列因实际新观察过期、仍可当面接续的未交付答复。没有replyTaskId时让同一本人react，引用已收到原话和新观察的sourceId；已有等待的闭合正文先supersede，不复投原话或采用旧台词。有replyTaskId则核新答复并发表；本人新提案若沉默就如实交代。回应不执行尝试，不延长玩家时间或抹掉已采用的风险。';

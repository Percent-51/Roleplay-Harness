import {copy} from './protocol.mjs';

// 只记已采用的本人输出与本人原读权内的实际后果，不从候选推断完成状态。
export function rememberActorAction({materials,actorId,adoption,requestId,tasks,publications,separateCommunication=false}) {
  if(!adoption.result.attempts.length)return;
  const proposal=tasks.get(adoption.taskId);
  const results=adoption.result.attempts.map((_,attemptIndex)=>{
    const sourceIds=new Set(),communicationSourceIds=new Set();
    for(const ruling of tasks.values())for(const effect of ruling.adoptionReview?.effects??[]){
      if(!effect.attemptRefs.some(ref=>ref.taskId===adoption.taskId&&ref.attemptIndex===attemptIndex))continue;
      for(const publication of publications){
        if(publication.taskId!==ruling.id||publication.effectIndex!==effect.effectIndex)continue;
        const record=materials.state.records.find(row=>row.id===publication.sourceId);
        if(record&&materials.canRead({role:'actor',actorId},record)){
          (separateCommunication&&record.kind==='told'?communicationSourceIds:sourceIds).add(record.id);
        }
      }
    }
    return{attemptIndex,sourceIds:[...sourceIds],...(communicationSourceIds.size?{communicationSourceIds:[...communicationSourceIds]}:{})};
  });
  materials.state.actors[actorId].lastActionProposal={requestId,taskId:adoption.taskId,
    proposedAt:proposal.baseTime,attempts:copy(adoption.result.attempts),results};
}

export const ACTOR_ACTION_MEMORY_RULE='current.lastActionProposal保存本人上一次明确的attempts及本人可读的已发表后果。results.communicationSourceIds（旧档可能仍在sourceIds）是实际发出的台词；可证明告知，不能用“我去看”证明检查。按材料渠道和原文判断局部进展，不把历史尝试当仍有效的命令或完成证明。纯答话不撤旧尝试；按新知情、现状和时间决定继续、修正或停止。实际工作仍须当前本人attempt、裁决和真实时间窗口，不补写未采用的旧候选。';

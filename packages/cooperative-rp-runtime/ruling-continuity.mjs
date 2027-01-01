import {isDeepStrictEqual} from 'node:util';
import {copy} from './protocol.mjs';

// 仅内部比较真实因果输入；question/任务编号/依赖拓扑不是新世界事实。
export function rulingDecisionBasis(payload,actorStates) {
  const {task}=payload;
  return copy({time:payload.time,currentTime:payload.currentTime,actorStates,
    actingEntityIds:task.actingEntityIds,proposalTaskIds:task.proposalTaskIds,
    includePlayerAction:task.includePlayerAction,phase:task.phase??null,
    ...(task.playerScope?{playerScope:task.playerScope}:{}),
    sources:payload.sources,materials:payload.materials,proposals:payload.proposals,
    publishedSpeechTaskIds:payload.publishedSpeechTaskIds,playerInput:payload.playerInput??null,
    entityStates:payload.entityStates,entityCatalog:payload.entityCatalog,
    principles:payload.principles,schedule:payload.schedule,completedSchedules:payload.completedSchedules});
}

export function priorRulingContext(tasks,{basis,decisionBases,applied}) {
  return [...tasks].filter(task=>task.kind==='adjudicate'&&task.status==='superseded'&&
    task.result?.kind==='ruling'&&!applied.has(task.id)&&
    isDeepStrictEqual(decisionBases.get(task.id),basis)).map(task=>({taskId:task.id,
      question:task.question,baseTime:task.baseTime,sameCausalInputs:true,result:copy(task.result)}));
}

export function priorTimingContext(tasks,{basis,decisionBases,applied}) {
  if(basis.includePlayerAction!==false||!basis.proposals.some(proposal=>proposal.attempts?.length))return [];
  const candidate=[...tasks].findLast(task=>{
    const prior=decisionBases.get(task.id);
    return task.kind==='adjudicate'&&task.status==='superseded'&&!applied.has(task.id)&&task.result?.kind==='ruling'&&
      task.result.advanceMinutes>0&&prior?.time>basis.time&&isDeepStrictEqual({...prior,time:basis.time},basis);
  });
  return candidate?[{taskId:candidate.id,previousStart:candidate.baseTime,previousDuration:candidate.result.advanceMinutes,
    previousQuestion:candidate.question,previousRationale:candidate.result.rationale,
    previousEffects:copy(candidate.result.effects??[])}]:[];
}

export const RULING_TIMING_CONTINUITY_RULE='priorTimingRulings是同一窗口和资料下晚起的未采用候选，仅供对照。核本次实际动作和前置，从payload.time计算实际耗时；不能因修正起点就把原有实际耗时压成零。effects里若写本次操作时段，以payload.time至payload.time+advanceMinutes为边界，不用currentTime作起点；无精确分段依据就只写实际顺序。逐项对照previousEffects的观察范围与当前场景：看到某人在检查和亲眼看到其检查细节是不同后果，按真实观察者拆开；修正起点不自动让原私密结果公开。依据确有变化再改变结果，旧候选不是历史。';

export const HOST_TIMING_CORRECTION_RULE='timingCorrectionOf连接同一工作窗口内纠正起点的候选与旧未采用任务。首次发表前逐条核effects的实际发生时段与本次baseTime、endsAt；时长正确但原文仍写到窗口外也须取代。对照两份后果和人物实际活动：旁人看见执行不等于亲见执行者的细节，位置相同不能代亲见或报告。没有依据的新增观察者或错时段须取代整份候选，不签后再修。';

export const RULING_CONTINUITY_RULE=`priorRulings是本request内已被取代但未采用的原裁决，其sameCausalInputs:true表示实际材料、时间、人物状态、本人提案与原玩家输入完全相同。原结果不是已发生历史，也不是强制正确答案。比较当前question与原question/result，具体指出原裁决哪里越本人尝试、渠道/状态/时间或已有事实，确有错误才纠正该处并保不受影响的结果。若只是同义改写、改编号或没有可定位的错误，不重新抽取相反结果，在rationale说明沿用的依据；不能把相同搜索重新随机裁成找到/没找到。开放查找可发现未预先枚举的普通物件，未列入作者物品表本身不是原结果错误；搜索前假定已经持有工具、发现后无据使用或测出温度则须纠正。若问题确实改变行动范围，仍先核原玩家授权/本人attempt，不以question追加行动。所有原ruling输出与采用门保持。`;

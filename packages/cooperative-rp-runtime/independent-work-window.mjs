function playerWindowCandidate(task, work, time) {
  const player = work.play.playerEntityId;
  const result = task.result;
  if (task.kind !== 'adjudicate' || task.status !== 'resolved' || task.includePlayerAction !== true ||
      !['act','wait'].includes(task.playerScope?.kind) || task.actingEntityIds.length !== 1 ||
      task.actingEntityIds[0] !== player || task.proposalTaskIds.length || task.baseTime !== time ||
      result?.kind !== 'ruling' || result.advanceMinutes <= 0 || result.playerDecision ||
      result.completedScheduleIds.length || result.effects.some(effect => effect.channel === 'told')) return;
  const concrete = new Set(work.entities.filter(entity => entity.kind !== 'place' && entity.id !== player).map(entity => entity.id));
  const targets = new Set(result.effects.flatMap(effect => effect.entityIds).filter(id => concrete.has(id)));
  if (targets.size) return {playerTaskId:task.id,startTime:time,candidateEndTime:time+result.advanceMinutes,targets};
}

// 仅为采用前的主持工作面定位既有本人尝试，不派任务、不推时间、不改材料读权。
export function independentWorkWindow({work, tasks, applied, current, time, startTime}) {
  if (tasks.size !== 1 || applied.size || time !== startTime) return;
  const candidate = playerWindowCandidate(tasks.values().next().value,work,time);
  if (!candidate) return;
  const {targets,...window} = candidate;
  const relevantAttempts = work.characters.flatMap(({id:actorId}) => {
    const prior = current[actorId]?.lastActionProposal;
    if (!prior) return [];
    const matchedTargetIds = [...new Set(prior.attempts.flatMap(attempt => attempt.targetIds).filter(id => targets.has(id)))];
    return matchedTargetIds.length ? [{actorId, proposedAt:prior.proposedAt, matchedTargetIds}] : [];
  });
  if (relevantAttempts.length) return {...window,relevantAttempts};
}

export const INDEPENDENT_WORK_WINDOW_RULE = 'independentWorkWindow 是还没采用的玩家时间候选。先核 relevantAttempts 中哪些旧本人目标仍相关、目前有真实机会，而且无需知道玩家这份候选的任何新发现。共用对象不是授权或未完成证明；核 current 的原尝试与已有后果，不从空结果断言没做。若有值得现在做的独立工作，先只用普通plan安排相关本人 actor（mode:"act"、dependencies:[]、sourceIds:[]），暂不发表时间候选、不建正文；让本人在 startTime 独立继续、改方向或拒绝。否则照原计划采用和交回。新裁决须使用本人当前attempt并落在实际玩家窗口，最多到更早新风险/选择；没有结果不补写工作，不延长玩家时间。';

export function currentIndependentWorkWindow({work,tasks,applied,time,startTime}) {
  if (applied.size || time !== startTime || tasks.size < 2) return;
  const rows=[...tasks.values()];
  const rulings=rows.filter(task=>task.kind==='adjudicate');
  const proposals=rows.filter(task=>task.kind==='actor'&&task.status==='resolved'&&task.mode==='act'&&
    task.baseTime===startTime&&task.dependencies.length===0&&task.result?.kind==='proposal'&&!task.result.speech.length);
  if (rulings.length!==1 || proposals.length!==rows.length-1) return;
  const candidate=playerWindowCandidate(rulings[0],work,time);
  if (!candidate) return;
  const {targets,...window}=candidate;
  // 拒绝某事仍可有本人选择的其他尝试；只列 attempts，不从 stance 或 intention 补动作。
  const attempts=proposals.flatMap(task=>task.result.attempts.flatMap((attempt,attemptIndex)=>{
    const matchedTargetIds=attempt.targetIds.filter(id=>targets.has(id));
    return matchedTargetIds.length?[{actorId:task.actorId,proposalTaskId:task.id,attemptIndex,matchedTargetIds}]:[];
  }));
  if (attempts.length) return {...window,attempts};
}

export const CURRENT_INDEPENDENT_WORK_WINDOW_RULE = 'currentIndependentWorkWindow 列与未采用玩家窗口相关的本轮实际本人尝试，不是任务必须完成的清单。先判断是否有不依赖玩家新发现、可在原起止内裁的相关进展；有则用普通plan安排 adjudicate，actingEntityIds 与 proposalTaskIds 对准本人、includePlayerAction:false。不再派本人重新决定，也不依赖未采用的玩家候选。人物拒绝的事不裁；若本人另有实际替代尝试，只裁该尝试。无因果或资源冲突的尝试可在同一plan分派，彼此影响的先核实际因果。question限定已提出的有限工作及该窗口；不预定完成、修好或报告。先保留玩家候选；等结果后只按实际窗口、观察者和最早新选择核采用。无值得裁的工作则照常采用和交回，不加等候。';

export const CURRENT_INDEPENDENT_HOST_RULE = `你是唯一主持，本步只决定怎样处理这一个同窗。不替人物决定，不裁动作结果，不写正文。先核完整 input、待采用的玩家裁决和各本人已经作出的尝试；对象相同不等于工作独立，不把旧听感或旧意向冒作当前结果。
需要组织的独立工作，用原 adjudicate 任务：id 从 nextTaskId 起，kind、question、actingEntityIds、proposalTaskIds、includePlayerAction:false、dependencies、sourceIds 按原接口填写；proposalTaskIds 会建本人提案依赖，真正需等待的前置才另列。被听见或观察的对象不是行动者。能同窗就保玩家候选，等各裁决返回再核采用；不复制任务的结果、状态、时刻或版本。
没有可裁的相关进展，且玩家候选已覆盖原请求，按原 plan 逐项 publish [{"taskId":"实际裁决ID","effectIndex":0}]；确可交付时可同批用原 narrate 任务（id、kind、dependencies、sourceIds、closeTurn:true），仍交下一次独立验读。尚欠授权步骤或候选有错，才取代或组织该真实步骤；不为结束当前任务省掉它。采用前别把候选称为已发生，不跳过较早的新风险或选择。已有的 requestReview 须保原证据语义，不编造还未发表的材料ID。
只输出一个完整 JSON {"kind":"plan","tasks":[],"publish":[],"supersede":[]}，按实际填写；确需旧材料可先输出原 query，不从默认工作集的省略判不存在。`;

function speechStartedWorkWindow({task,work,tasks,applied,published,time,playerLocationId}) {
  if (applied.size!==1 || task.proposalTaskIds.length!==1 || task.actingEntityIds.length!==1) return;
  const player=work.play.playerEntityId;
  const speech=tasks.get(applied.values().next().value);
  const proposal=tasks.get(task.proposalTaskIds[0]);
  const [actorId]=task.actingEntityIds;
  if (speech?.kind!=='adjudicate'||speech.status!=='resolved'||speech.playerScope?.kind!=='speech'||
    speech.baseTime!==time||speech.includePlayerAction!==true||speech.actingEntityIds.length!==1||speech.actingEntityIds[0]!==player||
    proposal?.kind!=='actor'||proposal.status!=='resolved'||proposal.mode!=='react'||proposal.actorId!==actorId||
    proposal.baseTime!==time||proposal.dependencies.length!==1||proposal.dependencies[0]!==speech.id||
    proposal.result?.kind!=='proposal'||!proposal.result.attempts.length) return;
  const result=speech.result;
  if (result?.kind!=='ruling'||result.advanceMinutes!==0||result.stateChanges.length||result.completedScheduleIds.length||
    result.playerDecision||!result.effects.length||!result.effects.every((effect,index)=>effect.channel==='told'&&
      effect.speakerId===player&&published?.has(`${speech.id}:${index}`))||
    !result.effects.some(effect=>effect.observers.includes(actorId))) return;
  const candidates=[...tasks.values()].filter(row=>row.kind==='adjudicate'&&row.includePlayerAction&&row.id!==speech.id&&row.status!=='superseded');
  if (candidates.length!==1) return;
  const [playerAction]=candidates;
  const window=playerWindowCandidate(playerAction,work,time);
  if (!window||playerAction.playerScope.kind!=='act'||playerAction.dependencies.length||
    playerAction.result.stateChanges.some(change=>change.entityId!==player||
      change.locationId!==undefined&&change.locationId!==playerLocationId)||
    !proposal.result.attempts.some(attempt=>attempt.targetIds.some(id=>window.targets.has(id)))) return;
  return {startTime:window.startTime,candidateEndTime:window.candidateEndTime};
}

export function candidateWorkWindow({task,work,tasks,applied,published,time,startTime,playerLocationId}) {
  if (task.includePlayerAction!==false || task.baseTime!==time || !task.proposalTaskIds.length ||
      task.dependencies.some(id=>!task.proposalTaskIds.includes(id))) return;
  if (time===startTime && applied.size) return speechStartedWorkWindow({task,work,tasks,applied,published,time,playerLocationId});
  // 同批的 NPC 裁决可能已起跑或先返回；它们不是玩家窗口，也不改变同批的起点。
  const frontier=new Map([...tasks].filter(([,row])=>row.kind!=='adjudicate'||row.includePlayerAction));
  const window=currentIndependentWorkWindow({work,tasks:frontier,applied,time,startTime});
  if (!window) return;
  const related=new Map(window.attempts.map(row=>[row.proposalTaskId,row.actorId]));
  const actors=task.proposalTaskIds.map(id=>related.get(id));
  if (actors.some(id=>!task.actingEntityIds.includes(id)) || task.actingEntityIds.some(id=>!actors.includes(id))) return;
  return {startTime:window.startTime,candidateEndTime:window.candidateEndTime};
}

export const CANDIDATE_WORK_WINDOW_RULE='candidateWorkWindow 仅是未采用的同窗范围，不是玩家已等待或已做完的证据。只裁本人当前尝试截至该候选终点可实际发生、可独立成立的部分，以及对应观察者；不加速、不预写完成或未来报告。若没有可独立裁定的中间结果，按真实耗时或原协调路径处理；最早能被玩家感知的新条件仍照实标出，由主持核实际采用窗口。';

// 只列原候选中已经明确的数组关系，不作尝试/资源/时间采用判断。
export function hostAdoptionTargets(tasks, taskIds, version) {
  const byId=new Map([...tasks].map(task=>[task.id,task]));
  return {version,tasks:taskIds.map(taskId=>{
    const task=byId.get(taskId),ruling=task.result;
    return {taskId,effects:ruling.effects.map((_,effectIndex)=>({effectIndex,
      stateChangeIndices:ruling.stateChanges.flatMap((change,index)=>change.effectIndex===effectIndex?[index]:[])})),
      unassignedStateChangeIndices:ruling.stateChanges.flatMap((change,index)=>change.effectIndex===undefined?[index]:[])};
  })};
}

export const ADOPTION_TARGETS_RULE='adoptionReviewTargets只读导航：version是本次材料数值版本，不是work.version作品身份字符串。effects[].effectIndex是后果数组索引，stateChangeIndices是原stateChanges数组索引，两者不能互换；例如唯一第0项状态可关联第2项后果，须在effect2核stateChangeIndices:[0]，不是[2]。unassignedStateChangeIndices未给明确effectIndex，仍由你按原后果实际含义分配并完整核对。导航不证明attempt/资源/时间/观察者合法、不签采用，原候选全文与原门保持。';

export function adoptionTargetsInstructions(version) {
  if(!Number.isSafeInteger(version)||version<0)throw new TypeError('当前材料版本须为非负整数');
  return ADOPTION_TARGETS_RULE+`\n本次adoptionReviews[].version必须填整数${version}（JSON数字，不加引号），不是字符串或作品身份版本。`;
}

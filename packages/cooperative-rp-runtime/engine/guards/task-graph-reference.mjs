// 通用预检职责：task-graph-reference；原函数、检查顺序、Error与副本语义保持。
import { fail, ids } from '../../protocol.mjs';

export function taskDependencies(row) {
  return [...new Set([...row.dependencies, ...(row.kind === 'adjudicate' ? row.proposalTaskIds : [])])];
}

export function preflightTaskGraph({ tasks, taskDependencies, work }, plan) {
    const pending = new Map();
    const byId = new Map(tasks);
    for (const row of plan.tasks) {
      if (tasks.has(row.id) || pending.has(row.id)) fail('TASK_ID_DUPLICATE', '任务ID不得复用', { taskId: row.id, existingTaskIds: [...tasks.keys()] });
      pending.set(row.id, taskDependencies(row));
      byId.set(row.id, row);
    }
    // 已登记任务的依赖不会改变；同一批中的后置节点可以被引用。
    const visiting = new Set(), visited = new Set();
    function visit(taskId) {
      if (visiting.has(taskId)) fail('DEPENDENCY_CYCLE', '协作依赖成环', { taskId });
      if (visited.has(taskId) || tasks.has(taskId)) return;
      visiting.add(taskId);
      for (const id of pending.get(taskId)) {
        if (!tasks.has(id) && !pending.has(id)) {
          const missingProposals=plan.tasks.flatMap(row=>row.kind==='adjudicate'?row.proposalTaskIds.filter(
            ref=>!tasks.has(ref)&&!pending.has(ref)).map(ref=>({taskId:row.id,proposalTaskId:ref})):[]);
          fail('DEPENDENCY_INVALID', '依赖任务不存在', { id, taskId,...(missingProposals.length?{missingProposals}:{}) });
        }
        visit(id);
      }
      visiting.delete(taskId); visited.add(taskId);
    }
    for (const taskId of pending.keys()) visit(taskId);
    for (const task of plan.tasks) if (task.kind === 'adjudicate') {
      for (const actorId of task.actingEntityIds) if (actorId !== work.play.playerEntityId &&
          !task.proposalTaskIds.some(id => byId.get(id)?.kind === 'actor' && byId.get(id).actorId === actorId)) {
        fail('ACTOR_PROPOSAL_REQUIRED','NPC当前动作必须先由本人推演，作者日程或玩家请求不是本人行动提案',{taskId:task.id,actorId});
      }
    }
  }

export function preflightSupersede({ tasks }, plan) {
    const requested = ids(plan.supersede.map(row=>typeof row==='string'?row:row.taskId), 'plan.supersede');
    const canSupersede = task=>task&&['resolved','awaiting_review','needs_coordination','pending','waiting'].includes(task.status);
    return requested.map(taskId=>{
      const task = tasks.get(taskId);
      if(!canSupersede(task))fail('TASK_INVALID','不能取代不存在或非稳定任务',{
        kind:'supersede_target',taskId,status:task?.status??null,
        availableTaskIds:[...tasks.values()].filter(canSupersede).map(row=>row.id)});
      return task;
    });
  }

export function preflightUnknownReferences({ materials, taskDependencies, tasks }, plan) {
    const known=new Set(materials.state.records.map(row=>row.id));
    for(const row of plan.tasks){
      const dependencies=taskDependencies(row);
      for(const sourceId of row.sourceIds){
        if(known.has(sourceId)||tasks.has(sourceId)||dependencies.includes(sourceId))continue;
        fail('SOURCE_UNAVAILABLE','新任务引用了不存在的材料ID，不猜序号或补造来源',
          {kind:'unknown_source_reference',taskId:row.id,sourceId});
      }
    }
  }

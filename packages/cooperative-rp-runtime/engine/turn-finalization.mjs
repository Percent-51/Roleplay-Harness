// 通用引擎职责模块；不装载具体作品数据，保原调用合同。
import { copy, fail, keys } from '../protocol.mjs';
import { rememberActorAction } from '../actor-action-memory.mjs';

export async function finishCollaboration({
  plan, workPrograms, activeTask, materials, tasks, applied, published, actorAdoptions, trace, event,
  requestId, actorActionAdoptions, groundPlayerActions
}) {
if (plan.finish !== undefined) {
      workPrograms?.assertComplete();
      keys(plan.finish, ['narrativeTaskId','accepted'], 'finish');
      const narrative = activeTask(plan.finish.narrativeTaskId);
      if (plan.finish.accepted !== true || narrative.kind !== 'narrate') fail('FINISH_INVALID', '须独立接受有效正文后交回');
      if (plan.tasks.length || plan.publish.length || plan.supersede.length || plan.convey || narrative.version !== materials.version) fail('FINISH_INVALID', '正文后局面已变化或仍有新任务');
      if ([...tasks.values()].some(task => ['pending','waiting','running','awaiting_review','needs_coordination'].includes(task.status))) fail('FINISH_INVALID', '未解决依赖、共同问题或台词影响检查不能交回');
      for (const taskId of applied) if (tasks.get(taskId).result.effects.some((_,index)=>!published.has(`${taskId}:${index}`))) fail('RULING_EFFECTS_INCOMPLETE','已采用裁决的全部已发生后果必须投递并记录');
      const adoptedActors=new Set();
      for (const task of tasks.values()) if (task.kind === 'actor' && task.status === 'resolved' &&
        (published.has(`${task.id}:speech`) || [...applied].some(id => tasks.get(id).proposalTaskIds.includes(task.id)))) {
        if(adoptedActors.has(task.actorId))fail('ACTOR_ADOPTION_CONFLICT','同一人物不能提交两套当前决定');
        adoptedActors.add(task.actorId);
      }
      for (const [actorId, adoption] of actorAdoptions) {
        materials.adoptBeliefs(actorId,adoption.result.beliefs??[]);
        materials.state.actors[actorId].goals = copy(adoption.result.goals);
        materials.state.actors[actorId].lastIntention = adoption.result.intention;
        materials.state.actors[actorId].lastStance = adoption.result.stance;
        trace.actorAdoptions.push({actorId,taskId:adoption.taskId});
      }
      if(workPrograms?.hasResponses || workPrograms?.hasUpdates){
        const valid=[...actorAdoptions].filter(([actorId,adoption])=>{
          const task=tasks.get(adoption.taskId);
          return task.status==='resolved' && task.actorId===actorId &&
            (published.has(`${task.id}:speech`) || [...applied].some(id=>tasks.get(id).proposalTaskIds.includes(task.id)));
        }).map(([actorId,adoption])=>({actorId,taskId:adoption.taskId,result:adoption.result}));
        if(workPrograms.hasResponses){
          const settlements=await workPrograms.settleResponses(valid,materials);
          if(settlements.length){trace.workProgramResponses=settlements;event('cooperative.work_program.responses_settled',{requestId,settlements});}
        }
        if(workPrograms.hasUpdates){
          const adoptedStates=[...applied].flatMap(taskId=>(tasks.get(taskId).createdStates??[])
            .filter(row=>published.has(`${taskId}:${row.effectIndex}`)).map(row=>row.sourceId));
          const settlements=await workPrograms.settleUpdates(valid,materials,trace.publications,adoptedStates);
          if(settlements.length){trace.workProgramUpdates=settlements;event('cooperative.work_program.updates_settled',{requestId,settlements});}
        }
      }
      for(const [actorId,adoption] of actorActionAdoptions)
        rememberActorAction({materials,actorId,adoption,requestId,tasks,publications:trace.publications,separateCommunication:groundPlayerActions});
      trace.tasks = [...tasks.values()].map(copy);
      return { text: narrative.result.text, state: materials.complete(), trace: copy(trace) };
    }

}

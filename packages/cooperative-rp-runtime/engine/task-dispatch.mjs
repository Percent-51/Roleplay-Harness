// 通用引擎职责模块；不装载具体作品数据，保原调用合同。
import { checkAbort, fail } from '../protocol.mjs';
import { pendingInterruptedReplies } from '../interrupted-reply.mjs';
import { dispatchActors } from '../../harness-v1/agent-study/actor-dispatch.mjs';

export async function dispatchReadyTasks({
  signal, interruptedReplies, tasks, replyContext, nearbyReplyWaits, published,
  awaitsOwnRulingObservations, applied, execute, limits, event, trace, plan, requestReviewProgress=false
}) {
let executed = false;
    for (;;) {
      checkAbort(signal);
      const replyBlocksHandoff=pendingInterruptedReplies(interruptedReplies,tasks,replyContext()).length>0;
      const ready = [...tasks.values()].filter(task => ['pending','waiting'].includes(task.status) &&
        !(replyBlocksHandoff&&task.kind==='narrate'&&task.closeTurn===true)&&
        (!nearbyReplyWaits.has(task.id)||published.has(`${nearbyReplyWaits.get(task.id)}:speech`))&&
        !awaitsOwnRulingObservations(task)&&task.dependencies.every(id => {
        const dependency = tasks.get(id);
        if (dependency?.status !== 'resolved') return false;
        if(dependency.plannedPublications?.length&&(dependency.kind==='actor'
          ? !published.has(`${id}:speech`)
          : dependency.result.effects.some((_,index)=>!published.has(`${id}:${index}`))))return false;
        // 裁决resolved只是候选；未显式绑定来源的因果后继须等实际采用。
        // 显式任务来源仍走原expandSources权限/未发表拒绝，不拖延该错误。
        return dependency.kind !== 'adjudicate' || applied.has(id) || task.sourceIds.includes(id);
      }));
      for (const task of tasks.values()) if (task.status === 'pending' && !ready.includes(task)) task.status = 'waiting';
      if (!ready.length) break;
      // 叙事不能与尚在产生的新决定抢跑。保留原任务，先回主持消费实际结果。
      const deferredNarrative = ready.some(task=>task.kind==='narrate') && ready.some(task=>task.kind!=='narrate');
      // 只阻挡依赖未来发表的任务，不耽误同批只消费本人提案的裁决。
      // 主持复入后仍走原来源检查，不自动送达，也不让正文越过待发表的决定。
      const batch = ready.filter(task => !(deferredNarrative && task.kind==='narrate') &&
        !(executed && task.sourceIds.some(id => tasks.has(id) && !tasks.get(id).publishedIds.length)));
      if (!batch.length) break;
      const activeActors = new Set();
      for (const task of batch) if (task.kind === 'actor') {
        if (activeActors.has(task.actorId)) fail('ACTOR_CONCURRENT_CONFLICT', '同一人物不能同时使用两套当前上下文');
        activeActors.add(task.actorId);
      }
      const cast = batch.map(task => ({ actorId: task.id, messages: [] }));
      const started = batch.length > 1 ? new Map() : null;
      const enqueuedAt = started ? performance.now() : null;
      await dispatchActors({ cast, call: id => {
        if (started) started.set(id, performance.now() - enqueuedAt);
        return execute(tasks.get(id));
      }, concurrency: limits.concurrency,
        isCurrent: () => !signal?.aborted });
      if (started) event('cooperative.dispatch.batch', {
        hostStep: trace.hostSteps, concurrency: limits.concurrency, durationMs: performance.now() - enqueuedAt,
        tasks: batch.map(({id,kind}, index) => ({ taskId: id, kind, startDelayMs: started.get(id),
          beyondInitialSlots: index >= limits.concurrency })),
      });
      executed = true;
      // 候选世界结果、正文及共同问题必须回主持，不无条件排空整个任务图。
      if (deferredNarrative || batch.some(task => task.kind !== 'actor' || task.status !== 'resolved')) break;
    }
    if (!executed && !plan.publish.length && !plan.supersede.length && !(plan.review ?? []).length && !requestReviewProgress) {
      fail('COLLABORATION_STALLED', '没有可推进任务、后果或交回玩家结果');
    }

}

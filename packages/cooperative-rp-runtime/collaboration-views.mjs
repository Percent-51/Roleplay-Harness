// 本轮任务与来源的纯读取辅助；不持有全局活动实例。
import { fail, ids } from './protocol.mjs';
import { sceneDangerView, needsSceneDangerCueReview } from './scene-danger.mjs';
import { undeliveredEffects } from './closure-delivery.mjs';

export function activeTask({ tasks }, id) {
    const task = tasks.get(id);
    if (!task || task.status !== 'resolved') fail('DEPENDENCY_INVALID', '任务结果未解决或已过期', { id });
    return task;
  }

export function isSoloPlayerAct({ work }, task) {
    return task.kind==='adjudicate'&&task.phase===undefined&&task.includePlayerAction===true&&
      task.playerScope?.kind==='act'&&task.actingEntityIds.length===1&&task.actingEntityIds[0]===work.play.playerEntityId&&
      !task.proposalTaskIds.length;
  }

export function matchesDangerScopeGap(gap, current) {
    return gap&&current?.source&&gap.at===current.at&&gap.locationId===current.locationId&&
      gap.actorId===current.actorId&&gap.sourceId===current.source.id;
  }

export function dangerBlockReview({ input, applied, isSoloPlayerAct, work, materials, matchesDangerScopeGap, dangerScopeGaps, tasks }, plan, superseding) {
    if (input.communications.length||plan.publish.length||plan.convey||plan.tasks.some(task=>task.kind!=='narrate')||superseding.length!==1) return;
    const task=superseding[0];
    if(applied.has(task.id)||!isSoloPlayerAct(task))return;
    const view=sceneDangerView(work,materials.state);
    if(!view?.source||task.baseTime!==view.at)return;
    const candidate=task.status==='resolved'&&needsSceneDangerCueReview(task)&&task.result.dangerAssessment.sourceId===view.source.id;
    const gap=task.status==='needs_coordination'&&matchesDangerScopeGap(dangerScopeGaps.get(task.id),view);
    if(!candidate&&!gap)return;
    const sourceIds=[view.source,...(view.companionSources??[])].map(row=>row.id);
    const wholeRequest=[...tasks.values()].every(row=>row===task||row.kind!=='adjudicate'||row.phase==='observe_now'||
      row.status==='superseded'||!row.includePlayerAction);
    return {scope:task.playerScope.quote,sourceIds,wholeRequest};
  }

export function expandSources({ tasks, materials }, receiver, references) {
    ids(references, 'sourceIds');
    const selected = [];
    for (const reference of references) {
      const sourceTask = tasks.get(reference);
      if (!sourceTask) {
        materials.requireSources(receiver, [reference]); selected.push(reference); continue;
      }
      const readable = (sourceTask.publishedIds ?? []).filter(id => {
        const record = materials.state.records.find(row => row.id === id);
        return record && materials.canRead(receiver, record);
      });
      if (!readable.length) fail('SOURCE_UNAVAILABLE', '任务来源不可用');
      selected.push(...readable);
    }
    return [...new Set(selected)];
  }

export function awaitsOwnRulingObservations({ observationReactionWaits, applied, tasks, published }, task) {
    const source = observationReactionWaits.get(task.id);
    // 只延后已采用裁决的部分发表；未采用或本就没有本人观察仍走原来源错误。
    if (!source || !applied.has(source)) return false;
    return tasks.get(source).result.effects.some((effect, index) => effect.channel === 'observed' &&
      effect.observers.includes(task.actorId) && !published.has(`${source}:${index}`));
  }

export function affectedActorProposals({ tasks }, actorId, speakerId) {
    if (actorId === speakerId) return [];
    return [...tasks.values()].filter(task => task.kind === 'actor' && task.actorId === actorId &&
      ['resolved', 'awaiting_review'].includes(task.status));
  }

export function publicationProposalImpact({ affectedActorProposals, applied, published }, task) {
    if (task.kind !== 'adjudicate' || task.status !== 'resolved') return;
    const affected = (actorIds, speakerId) => [...new Set(actorIds.flatMap(actorId =>
      affectedActorProposals(actorId, speakerId).map(proposal => proposal.id)))];
    // 首次采用时更新人物状态；每个后果只在实际发表时改变其观察者的依据。
    const onAdoption = applied.has(task.id) ? [] : affected(task.result.stateChanges.map(change => change.entityId));
    const byEffect = Object.fromEntries(task.result.effects.flatMap((effect, index) => {
      if (effect.channel === 'told' || published.has(`${task.id}:${index}`)) return [];
      const ids = affected(effect.observers, effect.speakerId);
      return ids.length ? [[index, ids]] : [];
    }));
    if (onAdoption.length || Object.keys(byEffect).length) {
      return { ...(onAdoption.length ? { onAdoption } : {}), ...(Object.keys(byEffect).length ? { byEffect } : {}) };
    }
  }

export function handoffState({ tasks, applied, published, materials }) {
    const rows=[...tasks.values()];
    const unresolvedTaskIds=rows.filter(task=>['pending','waiting','running','awaiting_review','needs_coordination'].includes(task.status)).map(task=>task.id);
    const incompleteAdoptedRulings=undeliveredEffects(tasks,{applied,published});
    const byActor=new Map();
    for(const task of rows)if(task.kind==='actor'&&task.status==='resolved'&&
      (published.has(`${task.id}:speech`)||[...applied].some(id=>tasks.get(id).proposalTaskIds.includes(task.id)))){
      const ids=byActor.get(task.actorId)??[];ids.push(task.id);byActor.set(task.actorId,ids);
    }
    const conflictingActors=[...byActor].filter(([,ids])=>ids.length>1).map(([actorId,taskIds])=>({actorId,taskIds}));
    return {finishCandidateIds:unresolvedTaskIds.length||incompleteAdoptedRulings.length||conflictingActors.length?[]:
      rows.filter(task=>task.kind==='narrate'&&task.status==='resolved'&&task.version===materials.version).map(task=>task.id),
      unresolvedTaskIds,incompleteAdoptedRulings,conflictingActors,
      unadoptedRulingIds:rows.filter(task=>task.kind==='adjudicate'&&task.status==='resolved'&&!applied.has(task.id)).map(task=>task.id)};
  }

export function needsAdoptionReview({ tasks }, task) {
    return task?.kind === 'adjudicate' && task.proposalTaskIds.some(id => {
      const proposal = tasks.get(id);
      return task.actingEntityIds.includes(proposal?.actorId) && proposal.result?.attempts?.length > 0;
    });
  }

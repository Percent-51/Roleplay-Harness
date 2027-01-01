// 通用预检职责：narrative-revision；原函数、检查顺序、Error与副本语义保持。
import { fail } from '../../protocol.mjs';
import { validateRevisionChecks } from '../../revision-checks.mjs';

export function preflightFinishMutation({ tasks, materials }, plan) {
    if (plan.finish?.accepted !== true || !(plan.tasks.length || plan.publish.length || plan.supersede.length || plan.convey)) return;
    const narrative = tasks.get(plan.finish.narrativeTaskId);
    if (narrative?.kind !== 'narrate' || narrative.status !== 'resolved' || narrative.version !== materials.version) return;
    return { kind: 'finish_plan_mutation', narrativeTaskId: narrative.id };
  }

export function preflightNarrativeReferences({ materials }, plan) {
    for (const row of plan.tasks) {
      if (row.kind !== 'narrate') continue;
      for (const id of row.sourceIds) {
        const record = materials.state.records.find(item => item.id === id);
        if (record && !materials.canRead({ role: 'narrate' }, record)) {
          return {
            kind: 'known_private_narrative_reference', taskId: row.id, sourceId: id,
            narrativeSourceIds: materials.visibleSourceIds({ role: 'narrate' }),
          };
        }
      }
    }
  }

export function preflightNarrativeRevisions({ tasks, input, materials }, plan) {
    const superseded = new Set(plan.supersede.map(row => typeof row === 'string' ? row : row.taskId));
    for (const row of plan.tasks) {
      if(row.kind==='narrate')validateRevisionChecks(row,{prior:tasks.get(row.revisionOf),input,
        canReadSource:id=>{const record=materials.state.records.find(record=>record.id===id);return !!record&&materials.canRead({role:'narrate'},record);}});
      if (row.kind !== 'narrate' || row.revisionOf === undefined) continue;
      const prior = tasks.get(row.revisionOf);
      if (prior?.kind === 'narrate' && prior.status === 'resolved' && !superseded.has(prior.id)) {
        fail('REVISION_INVALID','修订必须指向已取代的正文',
          {kind:'narrative_revision_missing_supersede',taskId:row.id,revisionOf:prior.id});
      }
    }
  }

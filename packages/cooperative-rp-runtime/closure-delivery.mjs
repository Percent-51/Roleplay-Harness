import { fail } from './protocol.mjs';

// Project only the existing publication ledger; this check never adopts a result.
export function undeliveredEffects(tasks, { applied, published, planned = [] }) {
  const candidates = new Set(applied), deliveries = new Set(published);
  for (const { taskId, effectIndex } of planned) {
    const task = tasks.get(taskId);
    if (task?.kind !== 'adjudicate' || task.status !== 'resolved' || !Number.isSafeInteger(effectIndex) || !task.result?.effects[effectIndex]) continue;
    candidates.add(taskId);
    deliveries.add(`${taskId}:${effectIndex}`);
  }
  return [...candidates].flatMap(taskId => {
    const effectIndices = tasks.get(taskId).result.effects.flatMap((_, i) => deliveries.has(`${taskId}:${i}`) ? [] : [i]);
    return effectIndices.length ? [{ taskId, effectIndices }] : [];
  });
}

export function preflightClosureDelivery(plan, tasks, ledger) {
  if (!plan.tasks.some(task => task.kind === 'narrate' && task.closeTurn === true)) return;
  const missing = undeliveredEffects(tasks, { ...ledger, planned: plan.publish });
  if (missing.length) fail('PLAN_INVALID', '新建交付正文前，须显式发表已采用裁决的全部后果；已听见与已采纳前段不是一回事',
    { kind: 'delivery_effects_unpublished', missing });
}

export const DELIVERY_EFFECTS_REPAIR_RULE = 'repair.details.missing是被拒计划中本来会遗漏的裁决后果，整份被拒计划尚未生效。若仍采用并交付，按索引显式发表全部后果并安排必要的本人回应，再写正文；不让正文代投递。不适合采用的整份未采用候选可明确取代，不能省略实际后果。';

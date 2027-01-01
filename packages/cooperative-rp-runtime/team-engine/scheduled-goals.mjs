// 到岗由排班决定，留不留货由本人决定。演员只选择，不提供行动事实或进度。
export function collectScheduledGoals(library, before, candidate, { minute, nextLocationId, moved, dueFor }) {
  const day = Math.floor(minute / 1440);
  const jobs = [];
  for (const ch of library.characters.fixed) {
    const actor = candidate.actors[ch.id];
    if (!actor || !ch.schedule.some(s => s.goal)) continue;
    const pending = actor.pendingGoal;
    delete actor.pendingGoal;
    const due = dueFor(ch, before.actors[ch.id], before.time, minute);
    if (moved.has(ch.id)) {
      // 明确位移优先，过掉本次机会；下楼不能被漏掉的早班拉回去。
      for (const { key, slot } of due) if (slot.goal && !actor.scheduleDone.includes(key)) actor.scheduleDone.push(key);
      continue;
    }
    const latest = due.at(-1);
    const slot = latest?.slot ?? ch.schedule.find(s => s.goal && `${s.id}@d${day}` === pending?.key);
    if (!slot?.goal) continue;
    const key = `${slot.id}@d${day}`;
    const expiresAt = Math.min((day + 1) * 1440, day * 1440 + slot.atMinute + 60);
    if ((latest && latest.key !== key) || !actor.scheduleDone.includes(key) || minute >= expiresAt
      || actor.locationId !== slot.locationId || before.present.includes(ch.id)
      || slot.locationId === before.locationId || slot.locationId === nextLocationId) continue;
    const def = library.index.clocksById.get(slot.goal.clockId);
    const clock = candidate.clocks[slot.goal.clockId] ?? { current: def.initial };
    if (clock.completedOnce || clock.completed || clock.current >= def.segments) continue;
    if (pending?.key === key && minute < pending.retryAt) {
      actor.pendingGoal = pending;
      continue;
    }
    jobs.push({ actorId: ch.id, key, ...slot.goal, expiresAt,
      retry: pending?.key === key && !pending.unasked, queued: pending?.queuedAt });
  }
  return jobs.sort((a, b) => (a.queued ?? Infinity) - (b.queued ?? Infinity));
}

export function settleScheduledGoal(actor, job, response, minute) {
  const { actorId, key, clockId, action, expiresAt } = job;
  let reason;
  if (!response) reason = 'invalid-object';
  else if (Object.hasOwn(response, 'key') && response.key !== key) reason = 'wrong-instance';
  else if (!['act', 'decline', 'defer'].includes(response.decision)) reason = 'invalid-decision';
  else if (Object.keys(response).some(k => !['key', 'decision', 'motive'].includes(k))) reason = 'unexpected-field';
  else if (response.motive != null && typeof response.motive !== 'string') reason = 'invalid-motive';
  const decision = reason ? 'invalid' : response.decision;
  const result = { actorId, key, clockId, decision };
  if (reason) result.reason = reason;
  if (decision === 'act') {
    // 只在本人状态留一句缘由；对外的时钟证据始终来自作品定义。
    const motive = Array.from(response.motive?.trim() ?? '').slice(0, 160).join('');
    actor.lastGoal = { key, action, ...(motive && { motive }) };
    result.action = action;
  } else if (decision !== 'decline' && !job.retry && minute + 10 < expiresAt) {
    actor.pendingGoal = { key, retryAt: minute + 10, expiresAt };
  }
  return result;
}

import { publicStatement } from './turn-evidence.mjs';

// 只传公开表态的地址。条件对象里的理由、演员私心和整段判词均不是授权。
export function choicesFor(actors) {
  return actors.flatMap(actor => {
    const reply = publicStatement(actor);
    const counter = reply.counterOffer || actor.hasCounterOffer;
    if (!counter && !actor.choiceQuote) return [];
    if (!reply.spoken && !reply.counterOffer) return [];
    const quote = actor.choiceQuote && reply.spoken?.includes(actor.choiceQuote) ? actor.choiceQuote : undefined;
    if (!counter && !quote) return [];
    return [{ actorId: actor.actorId, phase: actor.scenePart ?? 'current', kind: counter ? 'counterOffer' : 'question',
      ...(quote && { quote }) }];
  });
}

// 主持先于演员识别玩家明确给出的裁量空间。判官看到实际条件后，必须能指回同一份授权。
export function priorPermission(host, responses) {
  const { actorId, excerpt } = host.preAuthorized ?? {};
  if (typeof excerpt !== 'string' || !excerpt.trim()) return;
  const actor = responses.find(a => a.actorId === actorId);
  if (actor?.perceptions.some(p => p.kind === 'addressed' && p.needsCooperation && p.excerpt.includes(excerpt))) {
    return { actorId, excerpt };
  }
}

// 只约束依赖这次答复的续行，不因一个反问冻结整个世界。没有移动的普通楼仍由演员接戏。
export function resolveContinuation(parsed, { host, responses, locationId, inputText, uiAction }) {
  const permission = priorPermission(host, responses);
  const choices = choicesFor(responses);
  const authorized = permission && choices.some(c => c.actorId === permission.actorId) && parsed.acceptedUnder?.actorId === permission.actorId
    && parsed.acceptedUnder.excerpt === permission.excerpt ? permission : undefined;
  const pending = choices.filter(c => c.actorId !== authorized?.actorId);
  const move = parsed.nextLocationId && parsed.nextLocationId !== locationId;
  const independentlyMoving = move && host.proposedMoveTargetId === parsed.nextLocationId
    && typeof host.independentMove === 'string' && host.independentMove.trim() && inputText.includes(host.independentMove)
    && !responses.some(a => a.perceptions.some(p => p.needsCooperation && p.excerpt.includes(host.independentMove)));
  const held = pending.filter(choice => parsed.continuationFor === choice.actorId ||
    (move && !independentlyMoving && responses.some(a => a.actorId === choice.actorId && a.perceptions.some(p => p.needsCooperation)
      // 同一人既有独立报价又有受托事项，不能仅凭报价认定玩家自己的移动也要等他同意。
      && (!a.perceptions.some(p => p.tradeOffer) || parsed.movedActors?.[a.actorId] === parsed.nextLocationId))));
  if (!held.length) return { ...parsed, heldFor: undefined, acceptedUnder: authorized };

  // continuationFor 也会标在“话问完、等玩家回答”的当场判词上。
  // 没有附带位移或执行效果时，本楼耗时属于已经发生的对话，选择仍由 openChoices 交回。
  // 当场见闻的披露申请交给原有来源与可见性校验，本身不代表玩家已续行。
  const hasEffects = move || parsed.approveAction === true || [
    parsed.movedActors, parsed.joinedActorIds, parsed.departedActorIds, parsed.forcedMovedActorIds,
    parsed.ledgerChanges, parsed.ledgerDelta, parsed.ledgerSet, parsed.aiStateUpdates,
    parsed.worldEvents, parsed.clockDeltas, parsed.sceneTraces,
  ].some(value => value && Object.keys(value).length);
  const independent = typeof parsed.independentRuling === 'string' ? parsed.independentRuling : '';
  if (!hasEffects && (parsed.outcome !== 'succeed' || independent)) {
    return { ...parsed, ruling: independent || parsed.ruling,
      heldFor: undefined, acceptedUnder: authorized };
  }

  // 整份续行尚未发生，不能只撤地点却留下旅途耗时、到场见闻和目的地痕迹。
  // 原场独立表态、已提交的 UI 回执和玩家直接触发的作品动作仍走原管道。
  return { outcome: 'partial', ruling: independent, independentRuling: independent, advanceMinutes: 0,
    approveAction: Boolean(uiAction?.actionId && parsed.approveAction !== false && ['partial', 'succeed'].includes(parsed.outcome)),
    recordingNeed: 'change', heldFor: held.map(row => row.actorId), acceptedUnder: authorized };
}

export function sceneDeliveryPacket(actors, transition, acceptedUnder) {
  const parts = [];
  const add = (phase, rows) => parts.push({ phase, performances: rows.map(a => ({ ...publicStatement(a),
    heard: (a.perceptions ?? []).map(p => p.excerpt) })) });
  if (transition) {
    add('beforeMove', actors.filter(a => a.scenePart !== 'afterMove'));
    parts.push({ phase: 'move', ...transition });
    add('afterMove', actors.filter(a => a.scenePart === 'afterMove'));
  } else add('current', actors);
  const openChoices = choicesFor(actors).filter(c => c.phase === 'afterMove' || c.actorId !== acceptedUnder?.actorId);
  return { sceneParts: parts, openChoices, ...(acceptedUnder && { acceptedUnder }) };
}

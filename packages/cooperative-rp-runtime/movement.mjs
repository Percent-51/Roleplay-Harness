import { fail } from './protocol.mjs';

export const MOVEMENT_HOST_RULE = '明确移动时，从已采用的实际起点派一段；已知路线沿 work.movement.routes，未列出的普通去处交现场动作裁决，不默认无路或强制先观察。按原话保途经先后，采用实际到达再接下一段。不合并多段；遇新阻碍或新选择才停，不要求重说原授权。';
export const MOVEMENT_RULING_RULE = 'movement 列从当前起点已登记、有权走的有向路段和分钟。本任务只核一段，已有路线照原条件；允许 scene 的普通动作可同次发现新路并实际走完，不以新路绕过限制。抵达在 stateChanges 写 locationId 与本人实际到达的 effectIndex，耗时用该段分钟。只看见路、没走完或遇危险中断都不是抵达；不可无路跳达。进入不附带许可、物品或他人行动。';

export const LOCATION_ROSTER_RULING_RULE = 'locationRoster 是眼前和玩家可一步抵达地点的当前人物账。用准确地点ID，不把同ID再猜成其他房间或靠历史位置推断其缺席。人在该地不等于玩家已看到、听到或能接触；实际观察按本次行动与现场条件，只发表能确定的事。不发名单或未经观察的位置。';

function permitted(route, movement, playerId, actorId) {
  if (route.to === movement.playerResidence) return actorId === playerId;
  return route.access === 'public';
}

export function movementView(work, actors, actingEntityIds) {
  if (!work.movement) return undefined;
  const { movement, play:{playerEntityId} } = work;
  return actingEntityIds.filter(id=>Object.hasOwn(actors,id)).map(actorId=>{
    const from = actors[actorId].locationId;
    const routes = movement.routes.filter(route=>route.from===from&&permitted(route,movement,playerEntityId,actorId));
    return { actorId, from, routes: routes.map(({to,minutes})=>({to,minutes})) };
  });
}

export function locationRosterView(movement, actors, playerId) {
  const player = movement?.find(row => row.actorId === playerId);
  if (!player?.from) return;
  const locations = new Set([player.from, ...player.routes.map(row => row.to)]);
  return [...locations].map(locationId => ({ locationId, occupants: Object.entries(actors)
    .filter(([actorId, state]) => actorId !== playerId && state.locationId === locationId)
    .map(([actorId, state]) => ({ actorId, living: state.alive !== false })) }));
}

// 只检查实际会落账的换地，不把自然输入按名字或关键词分类。
export function movementChanges(work, actors, task, result, view) {
  if (!work.movement) return [];
  const seen = new Set();
  const moves = [];
  for (const change of result.stateChanges) {
    const {entityId:actorId, locationId:to, passive, effectIndex} = change;
    if (to === undefined || !Object.hasOwn(actors,actorId)) continue;
    const from = actors[actorId].locationId;
    const origin = view.find(row=>row.actorId===actorId);
    if (seen.has(actorId)) fail('RULING_INVALID', '同一裁决不能对同一人物给出多次位置写入', {actorId});
    seen.add(actorId);
    // 仍要在采用时对照原起点，不能让先前的换地候选覆盖新位置。
    if (origin && origin.from !== from) fail('RULING_INVALID', '移动候选的原起点已经改变', {actorId,from});
    if (from === to) continue;
    if (passive || !origin || (actorId === work.play.playerEntityId && !task.includePlayerAction))
      fail('RULING_INVALID', '位置变化须由本次有授权的实际行动者完成', {actorId,from,to});
    const route = origin.routes.find(row=>row.to===to);
    if (!route || result.advanceMinutes !== route.minutes)
      fail('RULING_INVALID', '移动目标或分钟不符合从当前地点可用的有向路线', {actorId,from,to,routes:origin.routes});
    const effect = result.effects[effectIndex];
    if (effect?.channel !== 'observed' || !effect.entityIds.includes(actorId) || !effect.observers.includes(actorId))
      fail('RULING_INVALID', '移动须引用行动者本人实际观察到的到达后果', {actorId,from,to});
    moves.push({actorId,effectIndex});
  }
  return moves;
}

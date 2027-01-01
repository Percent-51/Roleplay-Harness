import { fail, keys } from './protocol.mjs';
import { actorNonliving, advanceWorldNodes, dueWorldNodes } from './world-nodes.mjs';

export const JOURNEY_ACTOR_RULE = 'journeyOptions 只列你当前可走的公共去向。可留下，不必移动；若你本人决定现在出发，在一个 attempt 写 journeyTo:目的地ID，targetIds 只列它。不要用台词、旧打算或玩家请求代替自己的行动。';
export const JOURNEY_RULING_RULE = '已选的独立离屏旅程若眼下可出发，用 journey:{attemptIndex:本人attempt索引}，advanceMinutes:0，effects、stateChanges、completedScheduleIds 均为空，不带其他动作。宿主按当前路线登记实际出发，不立即抵达；若此刻不能出发，正常裁没有开始，不填 journey。';
export const JOURNEY_HOST_RULE = '有实际理由核离屏人物去留时，只派相关本人 act，不遍历全员；本人可留下。其明确 journeyTo 尝试可派单人非玩家裁决。有同起点正耗时的玩家候选时，先单独核并发表 journey 的私有出发，adoptionReviews.effects[0].attemptRefs 指同一本人尝试，再采用玩家自己的时段；只观察或问话不启动旅程。不等 NPC 完成、不向玩家播行程；到期后的实际位置仍须按现场另核能否感知或接触。';

export const journeysEnabled = work => work.movement?.offscreenJourneys === true;
export const activeJourney = (state, actorId) => state.actorJourneys?.find(row => row.actorId === actorId && !row.end);

export function journeyOptions(work, state, actorId) {
  if (!journeysEnabled(work) || actorId === work.play.playerEntityId || actorNonliving(state, actorId) || activeJourney(state, actorId)) return [];
  const from = state.actors[actorId]?.locationId;
  if (!from || from === state.actors[work.play.playerEntityId].locationId) return [];
  const discoveries = new Map((state.scene?.routes ?? []).filter(row => row.from === from).map(row => [row.to,row.sourceId]));
  return work.movement.routes.filter(row => row.from === from && row.access === 'public' && row.to !== work.movement.playerResidence &&
    (!discoveries.has(row.to) || knowsDiscoveredRoute(state, actorId, discoveries.get(row.to))));
}

function knowsDiscoveredRoute(state, actorId, sourceId) {
  if (!sourceId) return false;
  const source = state.records.find(record => record.id === sourceId);
  return !!source && (source.knownBy.includes(actorId) || state.acquisitions?.some(row => row.actorId === actorId && row.sourceId === sourceId));
}

export function journeyActorContext(work, state, task, context) {
  const routes = task.mode === 'act' ? journeyOptions(work, state, task.actorId) : [];
  if (!routes.length) return context;
  const destinationIds = new Set(routes.map(row => row.to));
  const destinations = work.entities.filter(row => destinationIds.has(row.id));
  return { ...context,
    entities: [...context.entities, ...destinations.filter(row => !context.entities.some(known => known.id === row.id))],
    journeyOptions: routes.map(({to,minutes}) => ({to,minutes,name:destinations.find(row => row.id === to).name})) };
}

export function prepareJourney(work, state, task, result, proposal) {
  if (result.journey === undefined) return;
  keys(result.journey, ['attemptIndex'], 'journey');
  const { attemptIndex } = result.journey;
  const [actorId] = task.actingEntityIds;
  const to = proposal?.result.attempts?.[attemptIndex]?.journeyTo;
  const route = journeyOptions(work, state, actorId).find(row => row.to === to);
  if (result.advanceMinutes !== 0 || result.effects.length || result.stateChanges.length || result.completedScheduleIds.length ||
    Object.keys(result).some(key => !['kind','outcome','rationale','effects','stateChanges','advanceMinutes','completedScheduleIds','journey'].includes(key)) ||
    task.includePlayerAction || task.phase !== undefined || task.actingEntityIds.length !== 1 || task.proposalTaskIds.length !== 1 ||
    proposal?.actorId !== actorId || proposal.mode !== 'act' || !Number.isSafeInteger(attemptIndex) || attemptIndex < 0 || !route || task.baseTime !== state.time)
    fail('RULING_INVALID', '离屏出发须引用当前唯一本人明确选择的公共路线，只登记出发，不预报结果或推进玩家时间');
  const dueAt = task.baseTime + route.minutes;
  if (!Number.isSafeInteger(dueAt)) fail('RULING_INVALID', '行程到期分钟越界');
  const { from } = route;
  const place = work.entities.find(row => row.id === to).name;
  result.outcome='本人已经动身，尚未到达';
  result.rationale='本人的当前尝试与实际起点允许沿该公共路线出发';
  result.effects.push({text:`你已动身前往${place}，仍在途中。`,channel:'observed',entityIds:[actorId,from,to],observers:[actorId],readerVisible:false});
  return { actorId, from, to, startedAt: task.baseTime, dueAt, attemptIndex, proposalTaskId: proposal.id };
}

export function checkDeparture(work, state, order, time, code) {
  if (order.startedAt !== time || !journeyOptions(work, state, order.actorId).some(row =>
    row.from === order.from && row.to === order.to && time + row.minutes === order.dueAt))
    fail(code, '离屏出发须从本人当前起点、时点和可用已知路线核对，不能回填行程');
}

export function departJourney(state, {actorId,from,to,startedAt,dueAt}, sourceId) {
  state.actors[actorId].locationId = null;
  state.actors[actorId].condition = '在途中';
  state.actorJourneys.push({actorId,from,to,startedAt,dueAt,sourceId});
}

// 同一条时间线供采用预检与实际发表共用；先过同刻的原世界节点，再决定能否抵达。
export function advanceJourneyClock(materials, requestId, target, stop) {
  const { work, state } = materials;
  const active = state.actorJourneys.filter(row => !row.end);
  const moments = [...new Set([target, ...active.filter(row => row.dueAt <= target).map(row => row.dueAt),
    ...dueWorldNodes(work,state,target).map(row => row.at)])].sort((a,b) => a-b);
  const visibleSourceIds = [], changedIds = [], arrivals = [];
  let interrupted = false;
  for (const at of moments) {
    const world = advanceWorldNodes(materials,requestId,at);
    visibleSourceIds.push(...world.visibleSourceIds);
    changedIds.push(...world.changedIds);
    for (const trip of active) {
      if (trip.end) continue;
      const { actorId, to } = trip;
      const actor = state.actors[actorId];
      if (actorNonliving(state,actorId)) {
        trip.end = { at, status:'interrupted' };
        continue;
      }
      if (trip.dueAt !== at) continue;
      actor.locationId = to;
      actor.condition = '已到达，未确认进一步行动';
      const place = work.entities.find(row => row.id === to).name;
      // 回执是到期时的材料；不能抢先消耗相遇等动作仍要核验的原基点时钟。
      const adoptionClock = state.time;
      state.time = at;
      const record = materials.add({kind:'event',text:`你已抵达${place}。`,entityIds:[actorId,to],sourceIds:[trip.sourceId],
        knownBy:[actorId],public:false,readerVisible:false});
      state.time = adoptionClock;
      trip.end = {at,status:'arrived',sourceId:record.id};
      arrivals.push({actorId,sourceId:record.id,version:record.version});
    }
    if (stop(world.changedIds)) { interrupted = true; break; }
  }
  return {visibleSourceIds,changedIds,arrivals,interrupted};
}

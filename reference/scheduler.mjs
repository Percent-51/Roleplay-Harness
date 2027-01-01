import {
  applyScheduledMove, applyDoorAction, blockedResult, emitWorldEvent,
  isDoorAdjacentTo, planMoveRoute
} from './engine.mjs';
import { applyNpcDecision } from './keeper.mjs';
import { ContractError } from '../src/validate.mjs';

const MINUTE_LIMIT = 24 * 60;

function scheduleOf(state, npcId) {
  const schedule = state.world.npcs?.[npcId]?.schedule;
  if (schedule === undefined) return [];
  if (!Array.isArray(schedule)) throw new ContractError('seed_schedule_invalid', npcId);
  for (const entry of schedule) {
    if (!entry || typeof entry !== 'object') throw new ContractError('seed_schedule_invalid', npcId);
    const validWindow = Number.isInteger(entry.from) && Number.isInteger(entry.to)
      && entry.from >= 0 && entry.to <= MINUTE_LIMIT && entry.from < entry.to;
    if (!validWindow || !state.world.places?.[entry.place]) {
      throw new ContractError('seed_schedule_invalid', npcId);
    }
  }
  const sorted = [...schedule].sort((left, right) => left.from - right.from || left.to - right.to);
  for (let index = 1; index < sorted.length; index += 1) {
    if (sorted[index].from < sorted[index - 1].to) {
      throw new ContractError('seed_schedule_overlap', npcId);
    }
  }
  return schedule;
}

function scheduledPlaceAt(state, npcId, clock) {
  const entry = scheduleOf(state, npcId).find((item) => clock >= item.from && clock < item.to);
  return entry ? entry.place : null;
}

function autonomyOf(state, npcId) {
  const list = state.world.npcs?.[npcId]?.autonomy;
  if (list === undefined) return [];
  if (!Array.isArray(list)) throw new ContractError('seed_autonomy_invalid', npcId);
  for (const entry of list) {
    const validAt = entry && Number.isInteger(entry.at) && entry.at >= 0 && entry.at <= MINUTE_LIMIT;
    const validDecision = entry?.decision === 'check' || entry?.decision === 'ignore';
    if (!validAt || !validDecision) throw new ContractError('seed_autonomy_invalid', npcId);
  }
  return list;
}

function scheduledWorldEvents(state) {
  const list = state.world.scheduledEvents;
  if (list === undefined) return [];
  if (!Array.isArray(list)) throw new ContractError('seed_scheduled_events_invalid');
  for (const entry of list) {
    const validAt = entry && Number.isInteger(entry.at) && entry.at >= 0 && entry.at <= MINUTE_LIMIT;
    const validPlace = entry && state.world.places?.[entry.placeId];
    const validNoise = entry?.noise === undefined
      || (Number.isInteger(entry.noise) && entry.noise >= 0 && entry.noise <= 5);
    const validLight = entry?.light === undefined
      || (Number.isInteger(entry.light) && entry.light >= 1 && entry.light <= 3);
    if (!validAt || !validPlace || !validNoise || !validLight) {
      throw new ContractError('seed_scheduled_events_invalid');
    }
  }
  return list;
}

/** 推进前先把所有配置校验一遍：配置错误绝不改动时钟、版本、事件。 */
function validateWorld(state) {
  for (const npcId of Object.keys(state.run.npcs || {})) {
    scheduleOf(state, npcId);
    autonomyOf(state, npcId);
  }
  scheduledWorldEvents(state);
}

function blockedScheduledMove(state, actorId, to, reason) {
  const blocked = blockedResult(state, {
    action: { type: 'move', actorId, to },
    reason,
    tool: 'move'
  });
  return {
    kind: 'schedule_move', actorId,
    resolution: blocked.resolution, toolResult: blocked.toolResult,
    receipt: null, event: null, observations: [], beliefs: []
  };
}

/**
 * 安排某 NPC 从当前时刻出发前往目标地点。
 * 若唯一的障碍是未锁的关门且本人就在门边，则先花 1 分钟开门：
 * 开门事件记在 departAt（出发时刻），行程从 departAt 起算，开门耗时不再漏算。
 * 若开门会越过本次推进的终点，则本次不动作，下次推进从起点对账重试，避免留下“未来事件”。
 */
function scheduleTravel(state, { npcId, target, moment, toClock, results, openedDoors }) {
  let plan = planMoveRoute(state, npcId, target);
  let departAt = moment;
  if (plan.blocked === 'door_closed' && plan.doorId && isDoorAdjacentTo(state, plan.doorId, npcId)) {
    if (moment + 1 > toClock) return false;
    // 同一时刻多个 NPC 开门时，每次都从同一时刻起算，事件统一落在 moment+1。
    state.run.clock = moment;
    const opened = applyDoorAction(state, { action: 'open', actorId: npcId, objectId: plan.doorId });
    results.push({ kind: 'door_open', actorId: npcId, objectId: plan.doorId, ...opened });
    if (opened.toolResult.goal !== 'completed') {
      results.push(blockedScheduledMove(state, npcId, target, opened.toolResult.reason));
      return false;
    }
    openedDoors.add(plan.doorId);
    plan = planMoveRoute(state, npcId, target);
    departAt = moment + 1;
  }
  if (plan.blocked) {
    results.push(blockedScheduledMove(state, npcId, target, plan.blocked));
    return false;
  }
  // 借用同一时刻刚被他人打开的门：门在 moment+1 才完成，出发也必须顺延。
  if (plan.route.some((step) => step.doorId && openedDoors.has(step.doorId))) {
    departAt = Math.max(departAt, moment + 1);
  }
  state.run.npcs[npcId].travel = { to: target, arriveAt: departAt + plan.minutes };
  return true;
}

function nextMoment(state, after, limit) {
  let next = null;
  const consider = (time) => {
    if (time > after && time <= limit && (next === null || time < next)) next = time;
  };
  for (const entry of scheduledWorldEvents(state)) consider(entry.at);
  for (const npcId of Object.keys(state.run.npcs || {})) {
    for (const entry of scheduleOf(state, npcId)) consider(entry.from);
    for (const entry of autonomyOf(state, npcId)) consider(entry.at);
  }
  for (const npc of Object.values(state.run.npcs || {})) {
    if (npc.travel && Number.isInteger(npc.travel.arriveAt)) consider(npc.travel.arriveAt);
  }
  return next;
}

/**
 * 推进世界时间。
 * 语义（reference profile）：
 * - 先校验全部配置，再在克隆上按时间点推进；成功才提交 run，任何错误都不推进时钟、不留事件；
 * - 每个时刻的处理顺序：世界事件 → 行程到达 → 到点自主 → 作息出发；
 * - 作息移动按路线 minutes（正整数）计算到达时刻，未到达前位置不变；行程存 run.npcs[id].travel；
 * - NPC 遇未锁的关门先开门：开门占 1 分钟，事件记在出发时刻，到达时刻包含这 1 分钟；
 *   若开门会越过本次推进终点则本次不动作，等下次推进重试；
 * - 途中死亡不再到达，行程清除；同一时刻多人到达互不残留旧行程；
 * - 同一 NPC 的作息窗口不允许重叠（seed_schedule_overlap）；
 * - 世界事件递增 stateVersion、不生成凭据；
 * - 全部确定性，不消耗 randomState。
 */
export function advanceWorld(state, { minutes = 1 } = {}) {
  if (!Number.isInteger(minutes) || minutes <= 0 || minutes > MINUTE_LIMIT) {
    throw new ContractError('seed_advance_minutes_invalid', String(minutes));
  }
  validateWorld(state);
  const fromClock = state.run.clock;
  const toClock = fromClock + minutes;
  const working = structuredClone(state);
  const results = [];

  // 起点对账：窗口早已开始但位置没跟上、且没有在途行程的 NPC，从当前时刻重新出发。
  const reconcileDoors = new Set();
  for (const [npcId, npc] of Object.entries(working.run.npcs || {})) {
    if (npc.alive === false || npc.asleep === true || npc.travel) continue;
    const target = scheduledPlaceAt(working, npcId, fromClock);
    if (!target || npc.location === target) continue;
    scheduleTravel(working, {
      npcId, target, moment: fromClock, toClock, results,
      openedDoors: reconcileDoors
    });
  }

  let cursor = fromClock;
  let guard = 0;
  while (true) {
    const moment = nextMoment(working, cursor, toClock);
    if (moment === null) break;
    guard += 1;
    if (guard > 10000) throw new ContractError('seed_advance_loop');

    // 1) 世界定时事件
    working.run.clock = moment;
    for (const entry of scheduledWorldEvents(working)) {
      if (entry.at !== moment) continue;
      const world = emitWorldEvent(working, {
        placeId: entry.placeId,
        noise: entry.noise || 0,
        light: entry.light || 0
      });
      results.push({
        kind: 'world_event', actorId: 'world', placeId: entry.placeId,
        event: world.event, observations: world.observations, receipt: null
      });
    }

    // 2) 行程到达（同一时刻多人到达：逐人从当前 run 重取，避免残留旧行程）
    const arriving = Object.keys(working.run.npcs || {}).filter((npcId) => {
      const npc = working.run.npcs[npcId];
      return npc.travel && npc.travel.arriveAt === moment;
    });
    for (const npcId of arriving) {
      const npc = working.run.npcs[npcId];
      const destination = npc.travel.to;
      if (npc.alive === false) {
        working.run.npcs[npcId].travel = null;
        results.push(blockedScheduledMove(working, npcId, destination, 'npc_unavailable'));
        continue;
      }
      if (npc.asleep === true) {
        working.run.npcs[npcId].travel = null;
        results.push(blockedScheduledMove(working, npcId, destination, 'npc_asleep'));
        continue;
      }
      working.run.clock = moment;
      working.run.npcs[npcId].travel = null;
      const move = applyScheduledMove(working, { actorId: npcId, to: destination });
      results.push({ kind: 'schedule_move', actorId: npcId, ...move });
    }

    // 3) 到点自主行动
    for (const npcId of Object.keys(working.run.npcs || {})) {
      for (const entry of autonomyOf(working, npcId)) {
        if (entry.at !== moment) continue;
        working.run.clock = moment;
        const decision = applyNpcDecision(working, {
          decision: entry.decision,
          actorId: npcId,
          minutes: 0,
          ...(entry.objectId !== undefined ? { objectId: entry.objectId } : {}),
          ...(entry.itemId !== undefined ? { itemId: entry.itemId } : {}),
          ...(entry.reaction !== undefined ? { reaction: entry.reaction } : {})
        });
        results.push({ kind: 'autonomy', actorId: npcId, ...decision });
      }
    }

    // 4) 作息出发（可能先开门；开门占 1 分钟，出发时刻相应顺延）
    const openedThisMoment = new Set();
    for (const [npcId, npc] of Object.entries(working.run.npcs || {})) {
      const entry = scheduleOf(working, npcId).find((item) => item.from === moment);
      if (!entry) continue;
      working.run.npcs[npcId].travel = null;
      if (npc.alive === false || npc.asleep === true || npc.location === entry.place) continue;
      scheduleTravel(working, {
        npcId, target: entry.place, moment, toClock, results,
        openedDoors: openedThisMoment
      });
    }

    cursor = moment;
  }

  working.run.clock = toClock;
  state.run = working.run;
  return {
    clock: toClock,
    results: results.map(({ state: _state, ...rest }) => rest)
  };
}
